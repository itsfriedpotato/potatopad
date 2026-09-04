// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {ArgusDividendTracker} from "../../src/ArgusDividendTracker.sol";
import {ArgusTaxProcessor} from "../../src/ArgusTaxProcessor.sol";
import {ArgusTaxToken, InitParams} from "../../src/ArgusTaxToken.sol";
import {IUniswapV3Pool} from "../../src/interfaces/IUniswapV3.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ArgusConstants, TaxConfig} from "../../src/types/ArgusTypes.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";

/// @notice The section 11 integration test: all three contracts wired together
///         against the real Uniswap v3 on a forked Arc mainnet.
///
/// @dev Each unit suite mocks its collaborators, so until this file existed
///      nothing proved the three contracts agree with each other. What is
///      exercised here and nowhere else:
///
///        - the clone-then-initialize dance and its circular dependency. Each
///          contract needs the other two's addresses, so all three are cloned
///          before any is initialized. That is exactly what the factory must do,
///          and it must do it atomically or the clones are front-runnable.
///        - tax accruing from real swaps against a real pool, not a mock
///        - swapBack() selling into that pool, proceeds arriving as native
///        - dispatch() splitting and paying out
///        - a holder who never traded being paid with someone else's gas
///
///      The curve phase (Portal, processBondingCurveTax) is milestone 3 and is
///      deliberately absent.
contract ArgusLifecycleTest is ArcPoolFixture {
    ArgusTaxToken internal tokenImpl;
    ArgusTaxProcessor internal processorImpl;
    ArgusDividendTracker internal trackerImpl;

    address internal portal;
    address internal treasury;
    address internal creator;
    address internal alice;
    address internal bob;
    address internal carol;
    address internal keeper;
    address internal anyone;

    uint256 internal constant SUPPLY = 1_000_000_000e18;
    uint16 internal constant ARK_FEE_BPS = 500; // 5%

    /// @dev Pool seeded at roughly 0.00004 USDC per token.
    uint256 internal constant SEED_TOKENS = 200_000_000e18;
    uint256 internal constant SEED_USDC = 8_000e6;

    struct Launch {
        ArgusTaxToken token;
        ArgusTaxProcessor processor;
        ArgusDividendTracker tracker;
        address pool;
    }

    function setUp() public {
        setUpArcFork();
        tokenImpl = new ArgusTaxToken();
        processorImpl = new ArgusTaxProcessor();
        trackerImpl = new ArgusDividendTracker();

        portal = makeAddr("portal");
        treasury = makeAddr("treasury");
        creator = makeAddr("creator");
        alice = makeAddr("alice");
        bob = makeAddr("bob");
        carol = makeAddr("carol");
        keeper = makeAddr("keeper");
        anyone = makeAddr("anyone");
    }

    /*//////////////////////////////////////////////////////////////
                                 LAUNCH
    //////////////////////////////////////////////////////////////*/

    /// @dev `wantUsdcToken0` picks which side of the pair our token lands on.
    ///      Both orderings are reachable in production because a clone's address
    ///      depends on the salt, and swapBack() reads swap deltas by side, so a
    ///      bug that only bites on one ordering is entirely plausible.
    function _launch(uint16 buyBps, uint16 sellBps, bool wantUsdcToken0) internal returns (Launch memory L) {
        L.token = ArgusTaxToken(payable(_grindClone(address(tokenImpl), wantUsdcToken0)));
        L.processor = ArgusTaxProcessor(payable(Clones.clone(address(processorImpl))));
        L.tracker = ArgusDividendTracker(payable(Clones.clone(address(trackerImpl))));

        TaxConfig memory cfg = TaxConfig({
            buyTaxBps: buyBps,
            sellTaxBps: sellBps,
            creatorBps: 3_000,
            burnBps: 2_000,
            dividendBps: 5_000,
            creatorWallet: creator,
            taxDuration: 0,
            minimumShareBalance: 0
        });

        L.tracker.initialize(address(L.token), address(L.processor), cfg.minimumShareBalance);
        L.processor.initialize(address(L.token), address(L.tracker), treasury, ARK_FEE_BPS, cfg);

        // This test contract stands in for the graduation LP executor, and the
        // NPM moves the tokens on its behalf. Both must be untaxed or seeding the
        // pool would pay the sell surcharge.
        address[] memory exempt = new address[](2);
        exempt[0] = address(this);
        exempt[1] = Arc.NPM;

        L.token
            .initialize(
                InitParams({
                    name: "Argus Test",
                    symbol: "ARKT",
                    logoURI: "",
                    totalSupply: SUPPLY,
                    supplyRecipient: address(this),
                    owner: creator,
                    portal: portal,
                    taxProcessor: address(L.processor),
                    dividendTracker: address(L.tracker),
                    extraExempt: exempt,
                    config: cfg
                })
            );

        L.pool = createAndInitPool(address(L.token), SEED_TOKENS, SEED_USDC);

        vm.prank(portal);
        L.token.setMainPool(L.pool);
        vm.prank(portal);
        L.token.graduate();

        fundUsdc6(address(this), SEED_USDC);
        mintFullRange(address(L.token), SEED_TOKENS, SEED_USDC, address(this));

        assertEq(usdcIsToken0(address(L.token)), wantUsdcToken0, "ordering grind failed");
    }

    /// @dev Salt-grind a clone onto the chosen side of 0x3600. Cheap, because the
    ///      address is a pure function of implementation, salt and deployer.
    function _grindClone(address impl, bool wantUsdcToken0) internal returns (address) {
        for (uint256 i = 0; i < 4096; i++) {
            bytes32 salt = bytes32(i);
            address predicted = Clones.predictDeterministicAddress(impl, salt, address(this));
            bool usdc0 = uint160(Arc.USDC) < uint160(predicted);
            if (usdc0 == wantUsdcToken0) return Clones.cloneDeterministic(impl, salt);
        }
        revert("no salt produced the requested ordering");
    }

    /*//////////////////////////////////////////////////////////////
                            THE FULL LIFECYCLE
    //////////////////////////////////////////////////////////////*/

    function test_fullLifecycle_buySellSwapBackDispatchPayDividends() public {
        Launch memory L = _launch(500, 500, true); // 5% buy / 5% sell

        // Trading accrues tax inside the token itself.
        fundUsdc6(alice, 500e6);
        uint256 aliceTokens = buyViaRouter02(address(L.token), alice, 500e6, 0);
        assertGt(aliceTokens, 0, "alice bought nothing");
        assertGt(L.token.accumulatedTax(), 0, "buy tax did not accrue");

        fundUsdc6(bob, 500e6);
        buyViaRouter02(address(L.token), bob, 500e6, 0);

        // Bob sells PART of his balance, so the surcharge is actually payable.
        // A max-sell would deliberately pay nothing; see the README.
        sellViaRouter02(address(L.token), bob, L.token.balanceOf(bob) / 2, 0);
        assertGt(L.token.accumulatedTax(), 0, "no tax accumulated");

        // Carol holds without ever trading. She must still earn.
        vm.prank(alice);
        L.token.transfer(carol, aliceTokens / 4);
        assertGt(L.tracker.shareOf(carol), 0, "carol has no dividend share");

        // Swap back: tax tokens become native USDC, and swapBack now DISPATCHES
        // at the end of the same call. That is deliberate - it caps the
        // just-in-time prize at one swap-back of accrual - and it means every
        // downstream snapshot has to be taken BEFORE this call, not between it
        // and the explicit dispatch below. Taking them after would measure a
        // second dispatch that has nothing left to pay out, and the test would
        // read as a regression when the flow is working.
        uint256 keeperBefore = keeper.balance;
        uint256 creatorBefore = creator.balance;
        uint256 treasuryBefore = treasury.balance;
        uint256 deadBefore = L.token.balanceOf(ArgusConstants.DEAD);

        vm.prank(keeper);
        uint256 proceeds = L.token.swapBack();

        assertGt(proceeds, 0, "swap-back returned nothing");
        assertEq(L.token.accumulatedTax(), 0, "accumulator not drained");
        assertGt(keeper.balance, keeperBefore, "keeper bounty not paid");

        // Gross proceeds came through the 6dp view, so they must be an exact
        // 1e12 multiple.
        assertTrue(ArgusUnits.isRepresentable(proceeds), "gross proceeds are not 1e12-clean");

        // The processor's BALANCE, by contrast, legitimately is not: the 0.5%
        // bounty is a division that leaves a remainder. That is harmless and
        // asserting otherwise would be wrong. Native sends have wei granularity,
        // so every payout path can move it, and the single place value crosses
        // back into an ERC-20 call (the burn bucket's buyback) floors through
        // ArgusUnits.splitDust and carries the remainder forward. The invariant
        // that actually matters is the bucket sum below, not 1e12-cleanliness.

        // Buckets PLUS parked payouts. The creator's slice leaves its bucket at
        // dispatch and lands in `claimable`, where it is still the processor's
        // balance and still fully accounted for - just under a different name.
        // Omitting the parked term does not weaken this invariant, it breaks it:
        // the sum would understate the balance by exactly what the creator has
        // not yet claimed, which is precisely the money this check exists to
        // keep track of.
        (uint256 c, uint256 b, uint256 d, uint256 t) = L.processor.buckets();
        assertEq(
            c + b + d + t + L.processor.totalClaimable(),
            address(L.processor).balance,
            "buckets plus parked payouts do not sum to balance"
        );

        // Called again on purpose. It is a no-op when swapBack's internal
        // dispatch already cleared the buckets, and it must stay safe to call
        // regardless, because it is permissionless and a keeper will call it
        // blind. Asserting AFTER it, against snapshots taken before swapBack,
        // proves the payouts happened somewhere in the flow without pinning
        // which of the two calls delivered them.
        L.processor.dispatch();

        // Parked, then claimed. The full-cycle test asserts the money reaches a
        // wallet rather than stopping at `claimable`, because "no value is
        // created or destroyed" is only interesting if the value is reachable.
        assertGt(L.processor.claimable(creator), 0, "creator's slice never parked");
        L.processor.claim(creator);
        assertGt(creator.balance, creatorBefore, "creator unpaid");
        assertGt(treasury.balance, treasuryBefore, "treasury unpaid");

        // The buyback either burned tokens or parked its bucket. It must never
        // have silently consumed the money without doing one of the two.
        (, uint256 burnLeft,,) = L.processor.buckets();
        assertTrue(
            L.token.balanceOf(ArgusConstants.DEAD) > deadBefore || burnLeft > 0,
            "burn bucket vanished without burning or parking"
        );

        // Dividends land, and a third party pays the gas.
        uint256 owed = L.tracker.withdrawableDividendOf(carol);
        assertGt(owed, 0, "carol earned no dividends");

        uint256 carolBefore = carol.balance;
        vm.prank(anyone);
        L.tracker.withdrawDividendsFor(carol);
        assertEq(carol.balance, carolBefore + owed, "carol was not paid what she was owed");
    }

    /// @dev The same flow with the token on the other side of the pair.
    ///      swapBack() reads swap deltas by side, so this is the branch a
    ///      one-sided sign error hides in.
    function test_fullLifecycle_withTokenAsToken0() public {
        Launch memory L = _launch(500, 500, false);
        assertFalse(usdcIsToken0(address(L.token)), "wanted our token as token0");

        fundUsdc6(alice, 500e6);
        buyViaRouter02(address(L.token), alice, 500e6, 0);
        assertGt(L.token.accumulatedTax(), 0, "buy tax did not accrue");

        vm.prank(keeper);
        uint256 proceeds = L.token.swapBack();
        assertGt(proceeds, 0, "swap-back returned nothing on the inverted ordering");
        assertGt(address(L.processor).balance, 0, "processor unfunded on inverted ordering");
    }

    /*//////////////////////////////////////////////////////////////
                              CONSERVATION
    //////////////////////////////////////////////////////////////*/

    /// @dev Nothing may be created or destroyed. Everything the processor takes
    ///      in must end up paid out, spent on the buyback, or still sitting in a
    ///      bucket. This is the invariant that catches a wrong 1e12 crossing,
    ///      which no single-contract test can see.
    function test_noValueIsCreatedOrDestroyedAcrossAFullCycle() public {
        Launch memory L = _launch(1_000, 1_000, true); // 10/10, maximum stress

        fundUsdc6(alice, 400e6);
        buyViaRouter02(address(L.token), alice, 400e6, 0);
        fundUsdc6(bob, 400e6);
        buyViaRouter02(address(L.token), bob, 400e6, 0);
        sellViaRouter02(address(L.token), bob, L.token.balanceOf(bob) / 2, 0);

        vm.prank(keeper);
        L.token.swapBack();

        uint256 intake = address(L.processor).balance;
        assertGt(intake, 0, "nothing to conserve");

        uint256 creatorBefore = creator.balance;
        uint256 treasuryBefore = treasury.balance;
        uint256 trackerBefore = address(L.tracker).balance;

        L.processor.dispatch();

        uint256 paidOut = (creator.balance - creatorBefore) + (treasury.balance - treasuryBefore)
            + (address(L.tracker).balance - trackerBefore);
        uint256 stillHeld = address(L.processor).balance;

        // The burn bucket leaves as a swap rather than a transfer, so it is not
        // counted in paidOut. The books must still never show more out than in.
        assertLe(paidOut + stillHeld, intake, "processor paid out more than it took in");

        (uint256 c, uint256 b, uint256 d, uint256 t) = L.processor.buckets();
        assertEq(
            c + b + d + t + L.processor.totalClaimable(),
            stillHeld,
            "bucket accounting plus parked payouts drifted from real balance"
        );
    }

    /// @dev The tracker must never promise more than it holds. If rounding ever
    ///      credits a fraction too much, the LAST claimer is the one who reverts,
    ///      long after the bug was introduced, so claim all of them in order.
    function test_everyHolderCanActuallyBePaid() public {
        Launch memory L = _launch(500, 500, true);

        fundUsdc6(alice, 300e6);
        buyViaRouter02(address(L.token), alice, 300e6, 0);
        fundUsdc6(bob, 300e6);
        buyViaRouter02(address(L.token), bob, 300e6, 0);

        vm.prank(alice);
        L.token.transfer(carol, L.token.balanceOf(alice) / 3);

        vm.prank(keeper);
        L.token.swapBack();
        L.processor.dispatch();

        address[] memory holders = new address[](3);
        holders[0] = alice;
        holders[1] = bob;
        holders[2] = carol;

        uint256 totalOwed;
        for (uint256 i = 0; i < holders.length; i++) {
            totalOwed += L.tracker.withdrawableDividendOf(holders[i]);
        }
        assertGt(totalOwed, 0, "nobody earned anything");
        assertLe(totalOwed, address(L.tracker).balance, "tracker owes more than it holds");

        for (uint256 i = 0; i < holders.length; i++) {
            uint256 owed = L.tracker.withdrawableDividendOf(holders[i]);
            uint256 balBefore = holders[i].balance;
            L.tracker.withdrawDividendsFor(holders[i]);
            assertEq(holders[i].balance, balBefore + owed, "holder underpaid");
        }
    }

    /*//////////////////////////////////////////////////////////////
                          SHARED-CAP DRIFT GUARD
    //////////////////////////////////////////////////////////////*/

    uint256 internal constant Q96 = 1 << 96;

    /// @dev Five percent of the pool's in-range virtual reserve of one side,
    ///      derived here INDEPENDENTLY of the contracts under test.
    ///
    ///      DO NOT "FIX" THIS TO READ ArgusConstants. The 500 and 10_000 are
    ///      literals on purpose. Reading the constant would make this test agree
    ///      with whatever value someone puts there, including a wrong one, and
    ///      the whole point is to fail when the shared cap moves and nobody
    ///      re-derives the 3x margin it is supposed to keep over the 85% floor.
    ///      Changing MAX_PRICE_IMPACT_BPS deliberately should require updating
    ///      this literal too: that second, conscious edit is the evidence it was
    ///      meant.
    ///
    ///      This looks like a duplicate of the cap assertions in
    ///      ArgusTaxProcessor.t.sol and is not. They are complements and BOTH must
    ///      stay:
    ///
    ///        - those derive from ArgusConstants, so they fail when a CALL SITE
    ///          stops tracking the constant (a local copy creeping back in)
    ///        - this hardcodes the value, so it fails when the CONSTANT ITSELF
    ///          moves and the derivation behind it is not revisited
    ///
    ///      Delete either and the corresponding failure becomes silent.
    function _fivePercentOfReserve(address pool, bool wantToken0) internal view returns (uint256) {
        (uint160 sqrtP,,,,,,) = IUniswapV3Pool(pool).slot0();
        uint256 budget = (uint256(IUniswapV3Pool(pool).liquidity()) * 500) / 10_000;
        // token0 reserve is L/sqrtP, token1 reserve is L*sqrtP.
        return wantToken0 ? Math.mulDiv(budget, Q96, sqrtP) : Math.mulDiv(budget, sqrtP, Q96);
    }

    /// @dev ArgusTaxToken._safeSellCap and ArgusTaxProcessor._safeSpendCap are the
    ///      same function against the same pool, differing only in which side
    ///      they spend. They grew the same deadlock independently and were fixed
    ///      independently, and the constant was hoisted into ArgusConstants so they
    ///      cannot drift apart. But a shared constant only prevents drift if
    ///      something fails when a local copy comes back, and nothing did.
    ///
    ///      This is that something. It is deliberately BEHAVIOURAL rather than a
    ///      unit test of either helper: _safeSellCap is private and unreachable
    ///      even from a derived harness, so the only honest check is what each
    ///      contract actually swaps when its cap binds.
    ///
    ///      Note the branch keys on the INPUT token, which differs between the
    ///      two: the token spends ARK, the processor spends USDC. A processor
    ///      that copied the token's token0/token1 branches verbatim would be off
    ///      by the price squared, look correct, and pass a test written against
    ///      the same mistake. Hence two separate assertions, one per side.
    function test_bothSwapPathsCapAtTheSameFractionOfTheirOwnReserve() public {
        Launch memory L = _launch(500, 500, true); // USDC is token0, ARK is token1

        // --- sell side: the token swapping back ARK ---
        // Overfill the accumulator so the cap binds rather than the balance.
        // The deployer is exempt, so this transfer is itself untaxed.
        uint256 hugeTax = 50_000_000e18;
        L.token.transfer(address(L.token), hugeTax);
        assertEq(L.token.accumulatedTax(), hugeTax, "accumulator not primed");

        uint256 expectedSell = _fivePercentOfReserve(L.pool, false); // ARK is token1
        assertLt(expectedSell, hugeTax, "cap must bind, not the balance");

        uint256 tokenBefore = L.token.balanceOf(address(L.token));
        vm.prank(keeper);
        L.token.swapBack();
        uint256 sold = tokenBefore - L.token.balanceOf(address(L.token));

        assertApproxEqRel(sold, expectedSell, 0.001e18, "sell cap is not 5% of the ARK reserve");

        // --- buy side: the processor spending USDC on the buyback ---
        // Fund the burn bucket far past the cap. Only 19% of gross reaches it
        // (2000bps of the post-fee remainder after the 500bps protocol fee), so
        // clearing a ~380 USDC cap needs roughly 2000 USDC in.
        uint256 fundNative = 3_000e6 * ArgusUnits.SCALE;
        vm.deal(address(this), fundNative);
        L.processor.processTax{value: fundNative}();
        (, uint256 burnBucket,,) = L.processor.buckets();
        assertGt(burnBucket, 0, "burn bucket not primed");

        uint256 expectedSpend6 = _fivePercentOfReserve(L.pool, true); // USDC is token0
        assertLt(ArgusUnits.toNative18(expectedSpend6), burnBucket, "cap must bind, not the bucket");

        uint256 procBefore = address(L.processor).balance;
        // 0 for the caller's own floor: this test measures what the SHARED cap
        // lets through, so a second, tighter bound would be measuring itself.
        // The processor's spot-derived 85% floor still applies underneath.
        L.processor.burnSlice(type(uint256).max, 0);
        uint256 spent6 = ArgusUnits.toUsdc6(procBefore - address(L.processor).balance);

        assertApproxEqRel(spent6, expectedSpend6, 0.001e18, "burn cap is not 5% of the USDC reserve");
    }
}
