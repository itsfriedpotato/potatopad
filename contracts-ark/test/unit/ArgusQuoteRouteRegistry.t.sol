// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

import {ArgusQuoteRouteRegistry} from "../../src/ArgusQuoteRouteRegistry.sol";
import {ArgusKeeperForwarder} from "../../src/ArgusKeeperForwarder.sol";
import {QuoteRoute, QuoteVenue} from "../../src/interfaces/IArgusQuoteRoutes.sol";
import {ArgusErrors} from "../../src/types/ArgusTypes.sol";

import {P7Token, P7SurchargeQuote, P7V3Factory, P7V2Factory, P7V4Manager} from "../utils/Portal7Mocks.sol";

/*//////////////////////////////////////////////////////////////////////////
    THE KEEP-LIST AND ROUTE BOOK

    A  the admin: an immutable Safe, every write gated, nothing to transfer
    K  keep is instant and USDC is never a quote here; the keeper is the
       registry's own forwarder, and nothing can replace it (D9)
    Q  the route queue: four hours, a hash on execute, cancel, overwrite
    V  validation per venue (qa-11 §4.3), each refusal beside its control
    T  the tier list: seeded with (v3, 1%) at 5,000 ppm and nothing else,
       every change behind the route queue, a disabled tier freezing into
       no launch, and BARC's v4 fee 2500 refused until enabled
    S  the surcharge buffer against the quote's own reported tax
    R  the views Portal #7 and its splitter read
//////////////////////////////////////////////////////////////////////////*/

contract QuoteRouteRegistryTest is Test {
    ArgusQuoteRouteRegistry internal reg;
    P7Token internal usdc;
    P7Token internal quote;
    P7V3Factory internal v3f;
    P7V2Factory internal v2f;
    P7V4Manager internal sv;

    address internal constant SAFE = address(0x5AFE);
    address internal constant STRANGER = address(0x57AA);
    address internal constant V3POOL = address(0x3333);
    address internal constant V2PAIR = address(0x2222);

    function setUp() public {
        usdc = new P7Token("USDC", 6);
        quote = new P7Token("ARGUS", 18);
        v3f = new P7V3Factory();
        v2f = new P7V2Factory();
        sv = new P7V4Manager();
        reg = new ArgusQuoteRouteRegistry(SAFE, address(usdc), address(v3f), address(v2f), address(sv));
        // A supply to size a ceiling against: the registry refuses a ceiling
        // above the quote's whole supply (review B, N-6).
        quote.mint(address(this), 1e27);
        v3f.set(address(quote), address(usdc), 10_000, V3POOL);
        v3f.set(address(quote), address(usdc), 3_000, address(0x3000));
        v2f.set(address(quote), address(usdc), V2PAIR);
    }

    function _v3() internal view returns (QuoteRoute memory r) {
        r = QuoteRoute({
            venue: QuoteVenue.V3,
            quote: address(quote),
            pool: V3POOL,
            usdc: address(usdc),
            fee: 10_000,
            tickSpacing: 0,
            surchargeBps: 100,
            maxPerWindow: 1_000_000e18
        });
    }

    function _v4(address u) internal view returns (QuoteRoute memory r) {
        r = QuoteRoute({
            venue: QuoteVenue.V4,
            quote: address(quote),
            pool: address(0),
            usdc: u,
            fee: 10_000,
            tickSpacing: 200,
            surchargeBps: 0,
            maxPerWindow: 1e24
        });
    }

    function _queue(QuoteRoute memory r) internal returns (uint64 eta) {
        vm.prank(SAFE);
        eta = reg.queueRoute(r.quote, r);
    }

    function _install(QuoteRoute memory r) internal {
        _queue(r);
        vm.warp(block.timestamp + reg.ROUTE_DELAY());
        vm.prank(SAFE);
        reg.executeRoute(r.quote, keccak256(abi.encode(r)));
    }

    function _expectQueueRevert(QuoteRoute memory r, bytes4 sel) internal {
        vm.expectRevert(sel);
        vm.prank(SAFE);
        reg.queueRoute(r.quote, r);
    }

    function _queueTier(QuoteVenue v, uint24 fee, uint32 cap) internal returns (uint64 eta) {
        vm.prank(SAFE);
        eta = reg.queueTier(v, fee, cap);
    }

    function _setTier(QuoteVenue v, uint24 fee, uint32 cap) internal {
        _queueTier(v, fee, cap);
        vm.warp(block.timestamp + reg.ROUTE_DELAY());
        vm.prank(SAFE);
        reg.executeTier(v, fee, cap);
    }

    function _expectTierRevert(QuoteVenue v, uint24 fee, uint32 cap, bytes4 sel) internal {
        vm.expectRevert(sel);
        vm.prank(SAFE);
        reg.queueTier(v, fee, cap);
    }

    /*//////////////////////////////////////////////////////////////
        A - THE ADMIN
    //////////////////////////////////////////////////////////////*/

    /// @notice A1. Every write is the Safe's and nobody else's, and the Safe
    ///     can make each of them (the control).
    function test_A1_everyWriteIsGatedToTheSafe() public {
        QuoteRoute memory r = _v3();
        bytes[8] memory calls = [
            abi.encodeCall(ArgusQuoteRouteRegistry.setKeep, (address(quote), true)),
            abi.encodeCall(ArgusQuoteRouteRegistry.setKeeperOffline, (true)),
            abi.encodeCall(ArgusQuoteRouteRegistry.queueRoute, (address(quote), r)),
            abi.encodeCall(ArgusQuoteRouteRegistry.cancelRoute, (address(quote))),
            abi.encodeCall(ArgusQuoteRouteRegistry.executeRoute, (address(quote), bytes32(0))),
            abi.encodeCall(ArgusQuoteRouteRegistry.queueTier, (QuoteVenue.V3, 3_000, 1_000)),
            abi.encodeCall(ArgusQuoteRouteRegistry.cancelTier, (QuoteVenue.V3, 3_000)),
            abi.encodeCall(ArgusQuoteRouteRegistry.executeTier, (QuoteVenue.V3, 3_000, 1_000))
        ];
        for (uint256 i; i < calls.length; ++i) {
            vm.prank(STRANGER);
            (bool ok, bytes memory ret) = address(reg).call(calls[i]);
            assertFalse(ok, "a stranger wrote");
            assertEq(bytes4(ret), ArgusQuoteRouteRegistry.NotAdmin.selector, "refused for another reason");
        }
        vm.startPrank(SAFE);
        reg.setKeep(address(quote), true);
        reg.setKeeperOffline(true);
        reg.queueRoute(address(quote), r);
        reg.cancelRoute(address(quote));
        reg.queueTier(QuoteVenue.V3, 3_000, 1_000);
        reg.cancelTier(QuoteVenue.V3, 3_000);
        vm.stopPrank();
        assertTrue(reg.keep(address(quote)), "CONTROL: the Safe could not write");
    }

    /// @notice A2. No function can move the admin: the compiled ABI has no
    ///     transfer, renounce or setter for it, and it is immutable.
    function test_A2_theAdminCannotBeMoved() public view {
        string[] memory fns = vm.parseJsonKeys(
            vm.readFile("out/ArgusQuoteRouteRegistry.sol/ArgusQuoteRouteRegistry.json"), ".methodIdentifiers"
        );
        assertGt(fns.length, 10, "CONTROL DEAD: the method list is nearly empty");
        for (uint256 i; i < fns.length; ++i) {
            bytes memory f = bytes(fns[i]);
            assertFalse(_startsWith(f, "transfer"), "a transfer function exists");
            assertFalse(_startsWith(f, "renounce"), "a renounce function exists");
            assertFalse(_startsWith(f, "setAdmin"), "an admin setter exists");
            assertFalse(_startsWith(f, "upgrade"), "an upgrade function exists");
        }
        assertEq(reg.admin(), SAFE, "admin");
    }

    function test_A3_theConstructorRefusesEachZero() public {
        address a = address(1);
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        new ArgusQuoteRouteRegistry(address(0), a, a, a, a);
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        new ArgusQuoteRouteRegistry(a, address(0), a, a, a);
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        new ArgusQuoteRouteRegistry(a, a, address(0), a, a);
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        new ArgusQuoteRouteRegistry(a, a, a, address(0), a);
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        new ArgusQuoteRouteRegistry(a, a, a, a, address(0));
    }

    /*//////////////////////////////////////////////////////////////
        K - KEEP AND KEEPER
    //////////////////////////////////////////////////////////////*/

    /// @notice K1. A keep flip is INSTANT: read back in the same block, no warp.
    function test_K1_keepIsInstantAndOnlyFlips() public {
        vm.prank(SAFE);
        reg.setKeep(address(quote), true);
        assertTrue(reg.keep(address(quote)), "not instant");
        assertEq(reg.payoutAssetFor(address(quote)), address(quote), "keep does not pay in kind");

        vm.expectRevert(ArgusQuoteRouteRegistry.Unchanged.selector);
        vm.prank(SAFE);
        reg.setKeep(address(quote), true);

        vm.prank(SAFE);
        reg.setKeep(address(quote), false);
        assertEq(reg.payoutAssetFor(address(quote)), address(usdc), "unkept does not pay USDC");
    }

    /// @notice K2. USDC and zero are not quotes here, for keep and for routes.
    function test_K2_usdcAndZeroAreNotQuotes() public {
        address[2] memory bad = [address(usdc), address(0)];
        for (uint256 i; i < 2; ++i) {
            vm.expectRevert(ArgusQuoteRouteRegistry.NotAQuote.selector);
            vm.prank(SAFE);
            reg.setKeep(bad[i], true);

            QuoteRoute memory r = _v3();
            r.quote = bad[i];
            vm.expectRevert(ArgusQuoteRouteRegistry.NotAQuote.selector);
            vm.prank(SAFE);
            reg.queueRoute(bad[i], r);
        }
    }

    /// @notice K3. THE KEEPER IS THE REGISTRY'S OWN FORWARDER AND NOTHING CAN
    ///     REPLACE IT (SPEC_PORTAL7.md D9). It sits at this registry's CREATE
    ///     nonce 1 with the Safe as its admin; the compiled ABI carries no
    ///     keeper setter; and a call to the old `setKeeper(address)` selector,
    ///     from the Safe itself, reverts for a plain EOA, for an unrelated
    ///     contract, and for a GENUINE `ArgusKeeperForwarder` deployed
    ///     elsewhere, the case that shows the guarantee is identity, not type.
    function test_K3_theKeeperIsTheRegistrysOwnForwarderAndCannotBeSet() public {
        address f = reg.keeper();
        assertEq(f, vm.computeCreateAddress(address(reg), 1), "the keeper is not the registry's own CREATE");
        assertGt(f.code.length, 0, "the keeper has no code");
        assertEq(ArgusKeeperForwarder(f).admin(), SAFE, "the forwarder's admin is not the registry's");

        string[] memory fns = vm.parseJsonKeys(
            vm.readFile("out/ArgusQuoteRouteRegistry.sol/ArgusQuoteRouteRegistry.json"), ".methodIdentifiers"
        );
        assertGt(fns.length, 10, "CONTROL DEAD: the method list is nearly empty");
        for (uint256 i; i < fns.length; ++i) {
            // The exact signature: `setKeeperOffline(bool)` is the "or zero"
            // switch (K4) and sets no address.
            assertFalse(_startsWith(bytes(fns[i]), "setKeeper(address)"), "a keeper setter exists");
        }

        address[3] memory candidates =
            [address(0xBEEF), address(new P7Token("OTHER", 18)), address(new ArgusKeeperForwarder(SAFE))];
        for (uint256 i; i < candidates.length; ++i) {
            vm.prank(SAFE);
            (bool ok,) = address(reg).call(abi.encodeWithSignature("setKeeper(address)", candidates[i]));
            assertFalse(ok, "the Safe set a keeper");
            assertEq(reg.keeper(), f, "the keeper moved");
        }
    }

    /// @notice K4. THE KEEPER IS THE FORWARDER OR ZERO (review B, L-2). The
    ///     Safe can withhold it from FUTURE launches: `statusFor` then answers
    ///     a zero keeper while `keeper()` still names the forwarder this
    ///     registry created. Instant, the Safe's alone, and not idempotent.
    function test_K4_theKeeperCanBeTakenOfflineForFutureLaunchesOnly() public {
        (,, address k,) = reg.statusFor(address(quote));
        assertEq(k, reg.keeper(), "the keeper is not the registry's forwarder");

        vm.prank(SAFE);
        reg.setKeeperOffline(true);
        (,, k,) = reg.statusFor(address(quote));
        assertEq(k, address(0), "offline did not answer a zero keeper");
        assertEq(
            reg.keeper(), vm.computeCreateAddress(address(reg), 1), "keeper() moved: it is supposed to be immutable"
        );

        vm.expectRevert(ArgusQuoteRouteRegistry.Unchanged.selector);
        vm.prank(SAFE);
        reg.setKeeperOffline(true);

        vm.prank(SAFE);
        reg.setKeeperOffline(false);
        (,, k,) = reg.statusFor(address(quote));
        assertEq(k, reg.keeper(), "the keeper did not come back");
    }

    /*//////////////////////////////////////////////////////////////
        Q - THE ROUTE QUEUE
    //////////////////////////////////////////////////////////////*/

    /// @notice Q1. A route waits exactly ROUTE_DELAY: refused one second early,
    ///     installed on the second, and the route read back is the one queued.
    function test_Q1_aRouteWaitsFourHours() public {
        QuoteRoute memory r = _v3();
        uint64 eta = _queue(r);
        assertEq(uint256(eta), block.timestamp + 4 hours, "eta");
        assertEq(uint8(reg.routeOf(address(quote)).venue), uint8(QuoteVenue.NONE), "installed at queue");

        vm.warp(eta - 1);
        vm.expectRevert(abi.encodeWithSelector(ArgusQuoteRouteRegistry.TimelockNotElapsed.selector, eta));
        vm.prank(SAFE);
        reg.executeRoute(address(quote), keccak256(abi.encode(r)));

        vm.warp(eta);
        vm.prank(SAFE);
        reg.executeRoute(address(quote), keccak256(abi.encode(r)));
        QuoteRoute memory got = reg.routeOf(address(quote));
        assertEq(keccak256(abi.encode(got)), keccak256(abi.encode(r)), "installed another route");
        assertEq(reg.pendingEta(address(quote)), 0, "the queue entry survived");
    }

    /// @notice Q2. Execute names the hash, so a racing overwrite is refused; the
    ///     overwrite restarts the clock; cancel empties the queue.
    function test_Q2_theHashOverwriteAndCancel() public {
        QuoteRoute memory a = _v3();
        QuoteRoute memory b = _v3();
        b.maxPerWindow = 7;
        _queue(a);
        vm.warp(block.timestamp + 2 hours);
        uint64 eta2 = _queue(b);
        assertEq(uint256(eta2), block.timestamp + 4 hours, "the overwrite did not restart the clock");

        vm.warp(eta2);
        vm.expectRevert(ArgusQuoteRouteRegistry.RouteHashMismatch.selector);
        vm.prank(SAFE);
        reg.executeRoute(address(quote), keccak256(abi.encode(a)));

        vm.prank(SAFE);
        reg.cancelRoute(address(quote));
        vm.expectRevert(ArgusQuoteRouteRegistry.NotQueued.selector);
        vm.prank(SAFE);
        reg.executeRoute(address(quote), keccak256(abi.encode(b)));
    }

    /// @notice Q3. A NONE route removes the quote's route behind the same delay.
    function test_Q3_aRemovalIsQueuedToo() public {
        _install(_v3());
        QuoteRoute memory none;
        none.quote = address(quote);
        _install(none);
        assertEq(uint8(reg.routeOf(address(quote)).venue), uint8(QuoteVenue.NONE), "not removed");
    }

    /// @notice Q4. The route must name the quote it is queued under.
    function test_Q4_theRouteMustNameItsQuote() public {
        QuoteRoute memory r = _v3();
        vm.expectRevert(ArgusQuoteRouteRegistry.RouteQuoteMismatch.selector);
        vm.prank(SAFE);
        reg.queueRoute(address(0xABCD), r);
    }

    /// @notice Q5. Execute re-validates: a quote that raises its reported tax
    ///     above the buffer during the delay is refused at execute.
    function test_Q5_executeRevalidates() public {
        P7SurchargeQuote sq = new P7SurchargeQuote(100);
        sq.mint(address(this), 1e27);
        v3f.set(address(sq), address(usdc), 10_000, V3POOL);
        QuoteRoute memory r = _v3();
        r.quote = address(sq);
        _queue(r);
        sq.setSellTax(200);
        vm.warp(block.timestamp + 4 hours);
        vm.expectRevert(abi.encodeWithSelector(ArgusQuoteRouteRegistry.RouteSurchargeBelowTax.selector, uint16(200)));
        vm.prank(SAFE);
        reg.executeRoute(address(sq), keccak256(abi.encode(r)));
    }

    /*//////////////////////////////////////////////////////////////
        V - VALIDATION, VENUE BY VENUE
    //////////////////////////////////////////////////////////////*/

    /// @notice V1. v3: the canonical pool at 1% is accepted; another pool, a
    ///     zero pool, and the canonical pool of a tier that is not enabled are
    ///     refused, and that last one is accepted once the tier is.
    function test_V1_v3() public {
        _queue(_v3());

        QuoteRoute memory r = _v3();
        r.pool = address(0xBAD);
        _expectQueueRevert(r, ArgusQuoteRouteRegistry.RoutePoolNotCanonical.selector);
        r.pool = address(0);
        _expectQueueRevert(r, ArgusQuoteRouteRegistry.RoutePoolNotCanonical.selector);

        // THE TIER RULE: this pool IS canonical for 0.3%, and 0.3% is not enabled.
        r.pool = address(0x3000);
        r.fee = 3_000;
        _expectQueueRevert(r, ArgusQuoteRouteRegistry.RouteTierDisabled.selector);
        _setTier(QuoteVenue.V3, 3_000, 2_000);
        _queue(r);

        r = _v3();
        r.usdc = address(0xDEAD);
        _expectQueueRevert(r, ArgusQuoteRouteRegistry.RouteUsdcMismatch.selector);
    }

    /// @notice V2. A v2 ROUTE IS REFUSED UNTIL THE SAFE ENABLES (v2, 3000): the
    ///     canonical pair passes the pair check and fails as a disabled tier.
    ///     A fee field other than the pair's fixed 3000 is its own error, a
    ///     wrong pair still fails as a wrong pair, and after the tier is
    ///     enabled the canonical pair is accepted (the control).
    function test_V2_aV2RouteWaitsForItsTier() public {
        QuoteRoute memory r = _v3();
        r.venue = QuoteVenue.V2;
        r.pool = V2PAIR;
        r.fee = 3_000;
        _expectQueueRevert(r, ArgusQuoteRouteRegistry.RouteTierDisabled.selector);

        r.fee = 10_000;
        _expectQueueRevert(r, ArgusQuoteRouteRegistry.RouteV2FeeMismatch.selector);

        r.fee = 3_000;
        r.pool = address(0xBAD);
        _expectQueueRevert(r, ArgusQuoteRouteRegistry.RoutePoolNotCanonical.selector);

        _setTier(QuoteVenue.V2, 3_000, 1_000);
        r.pool = V2PAIR;
        _queue(r);
    }

    /// @notice V3. v4: a hookless, static-fee, initialized key is accepted with
    ///     the ERC-20 USDC and with native once its tier is enabled; a dynamic
    ///     fee, a named pool, a foreign currency and an uninitialized key are
    ///     refused.
    function test_V3_v4() public {
        _expectQueueRevert(_v4(address(usdc)), ArgusQuoteRouteRegistry.RouteTierDisabled.selector);
        _setTier(QuoteVenue.V4, 10_000, 5_000);
        _queue(_v4(address(usdc)));
        _queue(_v4(address(0)));

        QuoteRoute memory r = _v4(address(usdc));
        r.fee = 10_000 | 0x800000;
        _expectQueueRevert(r, ArgusQuoteRouteRegistry.RouteDynamicFee.selector);

        r = _v4(address(usdc));
        r.pool = address(0x4444);
        _expectQueueRevert(r, ArgusQuoteRouteRegistry.RouteHooked.selector);

        r = _v4(address(0xDEAD));
        _expectQueueRevert(r, ArgusQuoteRouteRegistry.RouteUsdcMismatch.selector);

        sv.setDepth(0, 0);
        _expectQueueRevert(_v4(address(usdc)), ArgusQuoteRouteRegistry.RoutePoolNotInitialized.selector);
    }

    /// @notice V4. A route with no ceiling could never convert; refused.
    function test_V4_aZeroCeilingIsRefused() public {
        QuoteRoute memory r = _v3();
        r.maxPerWindow = 0;
        _expectQueueRevert(r, ArgusQuoteRouteRegistry.RouteCeilingZero.selector);
    }

    /// @notice V5. A CEILING ABOVE THE QUOTE'S WHOLE SUPPLY IS A TYPO, NOT A
    ///     RATE LIMIT (review B, N-6): refused on queue, with the supply itself
    ///     as the control. A quote that does not answer `totalSupply()` is not
    ///     refused, the posture `currentTaxes()` already had.
    function test_V5_aCeilingAboveTheQuotesSupplyIsRefused() public {
        uint256 supply = quote.totalSupply();
        assertGt(supply, 0, "fixture: the quote has no supply");

        QuoteRoute memory r = _v3();
        r.maxPerWindow = supply + 1;
        _expectQueueRevert(r, ArgusQuoteRouteRegistry.RouteCeilingAboveSupply.selector);

        r.maxPerWindow = supply;
        _queue(r);
    }

    /*//////////////////////////////////////////////////////////////
        T - THE TIER LIST
    //////////////////////////////////////////////////////////////*/

    /// @notice T1. THE SEED: (v3, 10000) at 5,000 ppm, from constants, and not
    ///     one other tier. Every tier a route might plausibly name is probed.
    function test_T1_theSeedIsV3OnePercentAndNothingElse() public view {
        assertEq(reg.SEEDED_TIER_FEE(), 10_000, "seeded fee");
        assertEq(reg.SEEDED_TIER_CAP_PPM(), 5_000, "seeded cap");
        assertEq(reg.tierCapPpm(QuoteVenue.V3, 10_000), 5_000, "the seed is not installed");

        uint24[6] memory fees = [uint24(100), 500, 2_500, 3_000, 10_000, 30_000];
        QuoteVenue[3] memory venues = [QuoteVenue.V2, QuoteVenue.V3, QuoteVenue.V4];
        for (uint256 v; v < 3; ++v) {
            for (uint256 f; f < fees.length; ++f) {
                if (venues[v] == QuoteVenue.V3 && fees[f] == 10_000) continue;
                assertEq(reg.tierCapPpm(venues[v], fees[f]), 0, "a tier other than the seed is enabled");
            }
        }
        assertEq(reg.tierCapPpm(QuoteVenue.NONE, 0), 0, "NONE carries a cap");
    }

    /// @notice T2. THE TIER QUEUE: four hours to the second, execute names the
    ///     cap, an overwrite restarts the clock, cancel empties it, and a write
    ///     that changes nothing is refused.
    function test_T2_aTierWaitsFourHours() public {
        uint64 eta = _queueTier(QuoteVenue.V3, 3_000, 2_000);
        assertEq(uint256(eta), block.timestamp + 4 hours, "eta");
        assertEq(reg.tierCapPpm(QuoteVenue.V3, 3_000), 0, "installed at queue");

        vm.warp(eta - 1);
        vm.expectRevert(abi.encodeWithSelector(ArgusQuoteRouteRegistry.TimelockNotElapsed.selector, eta));
        vm.prank(SAFE);
        reg.executeTier(QuoteVenue.V3, 3_000, 2_000);

        vm.warp(eta);
        vm.expectRevert(ArgusQuoteRouteRegistry.TierCapMismatch.selector);
        vm.prank(SAFE);
        reg.executeTier(QuoteVenue.V3, 3_000, 2_001);

        uint64 eta2 = _queueTier(QuoteVenue.V3, 3_000, 1_500);
        assertEq(uint256(eta2), block.timestamp + 4 hours, "the overwrite did not restart the clock");
        vm.warp(eta2);
        vm.prank(SAFE);
        reg.executeTier(QuoteVenue.V3, 3_000, 1_500);
        assertEq(reg.tierCapPpm(QuoteVenue.V3, 3_000), 1_500, "installed another cap");
        (, uint64 left) = reg.pendingTier(QuoteVenue.V3, 3_000);
        assertEq(left, 0, "the queue entry survived");

        _expectTierRevert(QuoteVenue.V3, 3_000, 1_500, ArgusQuoteRouteRegistry.Unchanged.selector);

        _queueTier(QuoteVenue.V3, 500, 1_000);
        vm.prank(SAFE);
        reg.cancelTier(QuoteVenue.V3, 500);
        vm.expectRevert(ArgusQuoteRouteRegistry.NotQueued.selector);
        vm.prank(SAFE);
        reg.executeTier(QuoteVenue.V3, 500, 1_000);
    }

    /// @notice T3. WHAT A TIER MAY BE: v2 only at the pair's 3000, v3 only at a
    ///     fee the canonical factory has enabled, v4 only at a static fee, never
    ///     NONE, and never above all of the depth. Each refusal beside its
    ///     control.
    function test_T3_whatATierMayBe() public {
        _expectTierRevert(QuoteVenue.NONE, 10_000, 5_000, ArgusQuoteRouteRegistry.TierInvalid.selector);
        _expectTierRevert(QuoteVenue.V2, 10_000, 5_000, ArgusQuoteRouteRegistry.TierInvalid.selector);
        _queueTier(QuoteVenue.V2, 3_000, 5_000);
        _expectTierRevert(QuoteVenue.V3, 2_500, 5_000, ArgusQuoteRouteRegistry.TierInvalid.selector);
        _queueTier(QuoteVenue.V3, 500, 5_000);
        _expectTierRevert(QuoteVenue.V4, 1_000_000, 5_000, ArgusQuoteRouteRegistry.TierInvalid.selector);
        _expectTierRevert(QuoteVenue.V4, 0x800000, 5_000, ArgusQuoteRouteRegistry.TierInvalid.selector);
        _queueTier(QuoteVenue.V4, 999_999, 5_000);
        _expectTierRevert(QuoteVenue.V4, 2_500, 1_000_001, ArgusQuoteRouteRegistry.TierCapTooHigh.selector);
        _queueTier(QuoteVenue.V4, 2_500, 1_000_000);
        // A disable of a tier that is not enabled changes nothing.
        _expectTierRevert(QuoteVenue.V4, 500, 0, ArgusQuoteRouteRegistry.Unchanged.selector);
    }

    /// @notice T4. A TIER DISABLED UNDER AN INSTALLED ROUTE: the route stays in
    ///     the book, `statusFor` reports a zero cap (the splitter then refuses
    ///     `TierDisabled`), and a route queued before the disable is refused at
    ///     execute. Re-enabling brings the cap back.
    function test_T4_aDisabledTierFreezesIntoNoLaunch() public {
        _install(_v3());
        (,,, uint32 cap) = reg.statusFor(address(quote));
        assertEq(cap, 5_000, "fixture: the seeded cap");

        QuoteRoute memory b = _v3();
        b.maxPerWindow = 7;
        _queue(b);
        _setTier(QuoteVenue.V3, 10_000, 0);

        (, QuoteRoute memory r,, uint32 after_) = reg.statusFor(address(quote));
        assertEq(after_, 0, "a disabled tier still reports a cap");
        assertEq(r.pool, V3POOL, "the disable removed the installed route");

        vm.expectRevert(ArgusQuoteRouteRegistry.RouteTierDisabled.selector);
        vm.prank(SAFE);
        reg.executeRoute(address(quote), keccak256(abi.encode(b)));

        _setTier(QuoteVenue.V3, 10_000, 4_000);
        (,,, uint32 back) = reg.statusFor(address(quote));
        assertEq(back, 4_000, "the re-enabled cap is not reported");
    }

    /// @notice T5. BARC'S POOL IS v4 AT FEE 2500. A route on it is refused as a
    ///     disabled tier, and accepted, with that tier's own cap reported,
    ///     once the Safe has measured and enabled (v4, 2500).
    function test_T5_barcsV4Fee2500WaitsForItsTier() public {
        QuoteRoute memory r = _v4(address(usdc));
        r.fee = 2_500;
        r.tickSpacing = 50;
        _expectQueueRevert(r, ArgusQuoteRouteRegistry.RouteTierDisabled.selector);

        _setTier(QuoteVenue.V4, 2_500, 1_200);
        _install(r);
        (,,, uint32 cap) = reg.statusFor(address(quote));
        assertEq(cap, 1_200, "the v4 2500 tier's own cap is not the one reported");
    }

    /*//////////////////////////////////////////////////////////////
        S - THE SURCHARGE BUFFER
    //////////////////////////////////////////////////////////////*/

    /// @notice S1. The buffer is bounded above by MAX_SURCHARGE_BPS and below by
    ///     the quote's own reported sell tax. A quote that reports no taxes is
    ///     not refused (control: `quote` has no `currentTaxes`).
    function test_S1_theBufferAgainstTheReportedTax() public {
        QuoteRoute memory r = _v3();
        r.surchargeBps = 1_001;
        _expectQueueRevert(r, ArgusQuoteRouteRegistry.RouteSurchargeTooHigh.selector);

        P7SurchargeQuote sq = new P7SurchargeQuote(100);
        sq.mint(address(this), 1e27);
        v3f.set(address(sq), address(usdc), 10_000, V3POOL);
        r = _v3();
        r.quote = address(sq);
        r.surchargeBps = 99;
        vm.expectRevert(abi.encodeWithSelector(ArgusQuoteRouteRegistry.RouteSurchargeBelowTax.selector, uint16(100)));
        vm.prank(SAFE);
        reg.queueRoute(address(sq), r);

        r.surchargeBps = 100;
        vm.prank(SAFE);
        reg.queueRoute(address(sq), r);

        r = _v3();
        r.surchargeBps = 0;
        _queue(r);
    }

    /*//////////////////////////////////////////////////////////////
        R - WHAT PORTAL #7 AND ITS SPLITTER READ
    //////////////////////////////////////////////////////////////*/

    /// @notice R1. statusFor and payoutAssetFor, for USDC, a kept quote and a
    ///     converted quote, with the installed route, its tier cap and keeper.
    function test_R1_theViews() public {
        _install(_v3());

        (bool k, QuoteRoute memory r, address kp, uint32 cap) = reg.statusFor(address(usdc));
        assertTrue(k, "USDC reported as converting");
        assertEq(uint8(r.venue), uint8(QuoteVenue.NONE), "USDC has a route");
        assertEq(cap, 0, "USDC has a cap");
        assertEq(reg.payoutAssetFor(address(usdc)), address(usdc), "USDC payout");

        (k, r, kp, cap) = reg.statusFor(address(quote));
        assertFalse(k, "an unlisted quote reported kept");
        assertEq(uint8(r.venue), uint8(QuoteVenue.V3), "route");
        assertEq(r.pool, V3POOL, "pool");
        assertEq(kp, reg.keeper(), "keeper");
        assertEq(kp, vm.computeCreateAddress(address(reg), 1), "the keeper is not the registry's own forwarder");
        assertEq(cap, 5_000, "the route's tier cap");
        assertEq(reg.payoutAssetFor(address(quote)), address(usdc), "converted payout");

        vm.prank(SAFE);
        reg.setKeep(address(quote), true);
        (k,,,) = reg.statusFor(address(quote));
        assertTrue(k, "kept");
        assertEq(reg.payoutAssetFor(address(quote)), address(quote), "kept payout");
    }

    function _startsWith(bytes memory s, bytes memory p) internal pure returns (bool) {
        if (s.length < p.length) return false;
        for (uint256 i; i < p.length; ++i) {
            if (s[i] != p[i]) return false;
        }
        return true;
    }
}
