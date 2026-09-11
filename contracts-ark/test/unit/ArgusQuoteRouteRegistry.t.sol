// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

import {ArgusQuoteRouteRegistry} from "../../src/ArgusQuoteRouteRegistry.sol";
import {QuoteRoute, QuoteVenue} from "../../src/interfaces/IArgusQuoteRoutes.sol";
import {ArgusErrors} from "../../src/types/ArgusTypes.sol";

import {P7Token, P7SurchargeQuote, P7V3Factory, P7V2Factory, P7V4Manager} from "../utils/Portal7Mocks.sol";

/*//////////////////////////////////////////////////////////////////////////
    THE KEEP-LIST AND ROUTE BOOK

    A  the admin: an immutable Safe, every write gated, nothing to transfer
    K  keep and keeper: instant, and USDC is never a quote here
    Q  the route queue: four hours, a hash on execute, cancel, overwrite
    V  validation per venue (qa-11 §4.3), each refusal beside its control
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

    /*//////////////////////////////////////////////////////////////
        A - THE ADMIN
    //////////////////////////////////////////////////////////////*/

    /// @notice A1. Every write is the Safe's and nobody else's, and the Safe
    ///     can make each of them (the control).
    function test_A1_everyWriteIsGatedToTheSafe() public {
        QuoteRoute memory r = _v3();
        bytes[5] memory calls = [
            abi.encodeCall(ArgusQuoteRouteRegistry.setKeep, (address(quote), true)),
            abi.encodeCall(ArgusQuoteRouteRegistry.setKeeper, (address(0xBEEF))),
            abi.encodeCall(ArgusQuoteRouteRegistry.queueRoute, (address(quote), r)),
            abi.encodeCall(ArgusQuoteRouteRegistry.cancelRoute, (address(quote))),
            abi.encodeCall(ArgusQuoteRouteRegistry.executeRoute, (address(quote), bytes32(0)))
        ];
        for (uint256 i; i < calls.length; ++i) {
            vm.prank(STRANGER);
            (bool ok, bytes memory ret) = address(reg).call(calls[i]);
            assertFalse(ok, "a stranger wrote");
            assertEq(bytes4(ret), ArgusQuoteRouteRegistry.NotAdmin.selector, "refused for another reason");
        }
        vm.startPrank(SAFE);
        reg.setKeep(address(quote), true);
        reg.setKeeper(address(0xBEEF));
        reg.queueRoute(address(quote), r);
        reg.cancelRoute(address(quote));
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

    /// @notice K3. The keeper is instant, may be zero (every future non-keep
    ///     launch then refuses), and an unchanged write is refused.
    function test_K3_theKeeperIsInstant() public {
        vm.prank(SAFE);
        reg.setKeeper(address(0xBEEF));
        assertEq(reg.keeper(), address(0xBEEF), "not instant");
        vm.expectRevert(ArgusQuoteRouteRegistry.Unchanged.selector);
        vm.prank(SAFE);
        reg.setKeeper(address(0xBEEF));
        vm.prank(SAFE);
        reg.setKeeper(address(0));
        assertEq(reg.keeper(), address(0), "zero refused");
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
    ///     zero pool, and the canonical pool of another tier are refused.
    function test_V1_v3() public {
        _queue(_v3());

        QuoteRoute memory r = _v3();
        r.pool = address(0xBAD);
        _expectQueueRevert(r, ArgusQuoteRouteRegistry.RoutePoolNotCanonical.selector);
        r.pool = address(0);
        _expectQueueRevert(r, ArgusQuoteRouteRegistry.RoutePoolNotCanonical.selector);

        // THE TIER RULE: this pool IS canonical for 0.3%, and 0.3% is not measured.
        r.pool = address(0x3000);
        r.fee = 3_000;
        _expectQueueRevert(r, ArgusQuoteRouteRegistry.RouteFeeTierNotMeasured.selector);

        r = _v3();
        r.usdc = address(0xDEAD);
        _expectQueueRevert(r, ArgusQuoteRouteRegistry.RouteUsdcMismatch.selector);
    }

    /// @notice V2. EVERY v2 ROUTE IS REFUSED, and by the tier rule: the
    ///     canonical pair passes the pair check and fails as an unmeasured
    ///     tier. A wrong pair still fails as a wrong pair. See the header.
    function test_V2_everyV2RouteIsRefusedByTheTierRule() public {
        QuoteRoute memory r = _v3();
        r.venue = QuoteVenue.V2;
        r.pool = V2PAIR;
        r.fee = 3_000;
        _expectQueueRevert(r, ArgusQuoteRouteRegistry.RouteFeeTierNotMeasured.selector);

        r.fee = 10_000;
        _expectQueueRevert(r, ArgusQuoteRouteRegistry.RouteFeeTierNotMeasured.selector);

        r.fee = 3_000;
        r.pool = address(0xBAD);
        _expectQueueRevert(r, ArgusQuoteRouteRegistry.RoutePoolNotCanonical.selector);
    }

    /// @notice V3. v4: a hookless, static-fee, initialized key is accepted with
    ///     the ERC-20 USDC and with native; a dynamic fee, a named pool, a
    ///     foreign currency and an uninitialized key are refused.
    function test_V3_v4() public {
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
    ///     converted quote, with the installed route and keeper.
    function test_R1_theViews() public {
        _install(_v3());
        vm.prank(SAFE);
        reg.setKeeper(address(0xBEEF));

        (bool k, QuoteRoute memory r, address kp) = reg.statusFor(address(usdc));
        assertTrue(k, "USDC reported as converting");
        assertEq(uint8(r.venue), uint8(QuoteVenue.NONE), "USDC has a route");
        assertEq(reg.payoutAssetFor(address(usdc)), address(usdc), "USDC payout");

        (k, r, kp) = reg.statusFor(address(quote));
        assertFalse(k, "an unlisted quote reported kept");
        assertEq(uint8(r.venue), uint8(QuoteVenue.V3), "route");
        assertEq(r.pool, V3POOL, "pool");
        assertEq(kp, address(0xBEEF), "keeper");
        assertEq(reg.payoutAssetFor(address(quote)), address(usdc), "converted payout");

        vm.prank(SAFE);
        reg.setKeep(address(quote), true);
        (k,,) = reg.statusFor(address(quote));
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
