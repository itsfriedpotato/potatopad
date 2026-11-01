// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

// Test code: casts of bounded test values throughout.
// forge-lint: disable-start(unsafe-typecast)

import {ArgusV6V4PriceRecorder as R} from "../../src/ArgusV6V4PriceRecorder.sol";
import {QuoteKind} from "argus-v6/types/ArgusV6Types.sol";
import {AddonUnitBase} from "../helpers/AddonUnitBase.sol";

/// @notice Run D2b: the feed's floor over the window. Each expected mean below is worked by hand, or from exact rationals
///         with no Q128 in them, so the tests do not repeat the contract's arithmetic.
contract WindowLiquidityTest is AddonUnitBase {
    uint256 constant Q128 = 1 << 128;
    int24 constant T = TICK_ONE_USD;

    function setUp() public override {
        super.setUp();
    }

    function _at(uint128 liq) internal {
        vm.warp(vm.getBlockTimestamp() + SPACING);
        assertTrue(_poke(address(asset), poolId, T, liq));
    }

    function _run(uint256 n, uint128 liq) internal {
        for (uint256 i; i < n; ++i) {
            _at(liq);
        }
    }

    function _hm(uint32 w) internal view returns (uint128 h) {
        (, h,,,,) = rec.consult(address(asset), w);
    }

    function _floorTo(uint128 f) internal {
        vm.prank(SAFE);
        rec.setFeedParams(address(asset), SPACING, MAX_AGE, MIN_SAMPLES, f);
    }

    // ---------------------------------------------------------------- the cumulative as stored
    function test_poke_advancesWithThePreviousSamplesLiquidity() public {
        _addFeed(T); // liquidity 1e6
        assertEq(rec.observation(address(asset), 0).secPerLiqCum, 0, "starts at 0");
        _at(42);
        assertEq(
            rec.observation(address(asset), 1).secPerLiqCum, (uint256(30) << 128) / 1e6, "1e6 held, not the new 42"
        );
        _at(7);
        assertEq(
            rec.observation(address(asset), 2).secPerLiqCum,
            (uint256(30) << 128) / 1e6 + (uint256(30) << 128) / 42,
            "42 held for the next interval"
        );
    }

    function test_poke_insideSpacing_leavesTheCumulative() public {
        _addFeed(T);
        _at(42);
        uint256 before = rec.observation(address(asset), 1).secPerLiqCum;
        vm.warp(vm.getBlockTimestamp() + 1);
        assertFalse(_poke(address(asset), poolId, T, 9));
        assertEq(rec.observation(address(asset), 1).secPerLiqCum, before);
    }

    function test_reAddedFeed_startsItsCumulativeAgain_andReadsNoOldTerm() public {
        _addFeed(T);
        _run(25, 500); // under the floor
        vm.prank(SAFE);
        rec.removeFeed(address(asset));
        _addFeed(T); // steady 1e6 from here
        assertEq(rec.observation(address(asset), 0).secPerLiqCum, 0);
        _run(21, 1e6);
        assertEq(_hm(WINDOW), 1e6, "no term from the removed feed's samples");
    }

    // ---------------------------------------------------------------- a spike in a thin window
    function test_oneSampleSpike_asTheLatestSample_isRefused() public {
        _addFeed(T);
        _run(25, 500); // half the floor, for the whole window
        _at(1e12); // the spike: D2's latest-sample check passes
        assertEq(rec.observation(address(asset), 26).liq, 1e12);
        vm.expectRevert(abi.encodeWithSelector(R.WindowLiquidityBelowFloor.selector, uint128(500), FLOOR));
        rec.consult(address(asset), WINDOW);
    }

    function test_oneSampleSpike_stillRefused_whileItsSampleIsHeld() public {
        _addFeed(T);
        _run(25, 500);
        _at(1e12);
        // 29 s at the spike's sample and 571 s at 500: 600 / (571 / 500 + 29 / 1e12) = 525.39...
        vm.warp(vm.getBlockTimestamp() + 29);
        vm.expectRevert(abi.encodeWithSelector(R.WindowLiquidityBelowFloor.selector, uint128(525), FLOOR));
        rec.consult(address(asset), WINDOW);
    }

    function test_oneSampleSpike_midWindow_isRefused_withAFineLatestSample() public {
        _addFeed(T);
        _run(25, 500);
        _at(1e12); // spike, held 30 s
        _run(9, 500);
        _at(1e12); // spike again as the latest, held 0 s
        // Inside the 600-s window: 30 s at 1e12 and 570 s at 500: 600 / (570 / 500 + 30 / 1e12) = 526.31...
        vm.expectRevert(abi.encodeWithSelector(R.WindowLiquidityBelowFloor.selector, uint128(526), FLOOR));
        rec.consult(address(asset), WINDOW);
    }

    function test_spikesOnEverySample_pass_theKnownLimit() public {
        _addFeed(T);
        _run(25, 500);
        _run(21, 1e12); // all 20 intervals in the window held it: the recorder sees sampled liquidity only
        assertEq(_hm(WINDOW), 1e12);
    }

    /// @dev The NatSpec's share: at 500 between spikes and a floor of 1,000, half the window's time must be spiked. With
    ///      10 spiked intervals of 20 the exact mean is 600 / (300 / 1e30 + 300 / 500), a sliver under 1,000: refused.
    function test_spikedShare_boundaryFromTheNatSpec() public {
        _addFeed(T);
        _run(25, 1e6);
        _floorTo(1);
        for (uint256 i; i < 20; ++i) {
            _at(i < 10 ? 1e30 : 500); // the older 10 intervals spiked
        }
        _at(1e30); // the latest passes, held 0 s
        _floorTo(FLOOR);
        vm.expectRevert(abi.encodeWithSelector(R.WindowLiquidityBelowFloor.selector, FLOOR - 1, FLOOR));
        rec.consult(address(asset), WINDOW);
        _floorTo(FLOOR - 1);
        assertEq(_hm(WINDOW), FLOOR - 1, "a sliver under 1,000 floors to 999");
    }

    // ---------------------------------------------------------------- steady, and the exact boundary
    function test_steadyAboveTheFloor_passes_meanIsThatLiquidity() public {
        _addFeed(T);
        _run(25, 1e6);
        (int24 m, uint128 h, uint128 l,,,) = rec.consult(address(asset), WINDOW);
        assertEq(m, T);
        assertEq(h, 1e6);
        assertEq(l, 1e6);
    }

    function test_returns_meanThenLatest_notSwapped() public {
        _addFeed(T);
        _run(25, 1e6);
        _at(4e6); // held 0 s: the window is all 1e6
        (, uint128 h, uint128 l,,,) = rec.consult(address(asset), WINDOW);
        assertEq(h, 1e6);
        assertEq(l, 4e6);
    }

    /// @dev Exactly at the floor passes, for floors whose terms all round, at every offset of the window's start inside
    ///      an interval. The case that needs each term floored: interpolating a's cumulative could refuse it by one.
    function test_exactlyAtTheFloor_passes_everyWindowOffset() public {
        uint128[6] memory floors = [uint128(3), 7, 1_000, 999_999_999_989, 1e18 + 9, (1 << 64) + 13];
        for (uint256 k; k < floors.length; ++k) {
            setUp();
            _setPool(poolId, T, floors[k]);
            vm.prank(SAFE);
            rec.addFeed(key, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, floors[k]);
            _run(25, floors[k]);
            for (uint32 off; off < 61; ++off) {
                assertGe(_hm(WINDOW - off), floors[k], "at the floor is not under it");
            }
            vm.warp(vm.getBlockTimestamp() + 7); // and with a tail after the latest sample
            for (uint32 off; off < 61; ++off) {
                assertGe(_hm(WINDOW - off), floors[k], "at the floor is not under it, with a tail");
            }
        }
    }

    function test_oneBelowTheFloor_isRefused_atThatValue() public {
        _addFeed(T);
        _run(25, FLOOR - 1);
        _at(FLOOR); // the latest passes, held 0 s; the window is all FLOOR - 1
        vm.expectRevert(abi.encodeWithSelector(R.WindowLiquidityBelowFloor.selector, FLOOR - 1, FLOOR));
        rec.consult(address(asset), WINDOW);
    }

    function test_latestUnderTheFloor_stillRefused_firstAndWithItsOwnError() public {
        _addFeed(T);
        _run(25, 1e6);
        _at(FLOOR - 1);
        vm.expectRevert(abi.encodeWithSelector(R.LiquidityBelowFloor.selector, FLOOR - 1, FLOOR));
        rec.consult(address(asset), WINDOW);
    }

    function test_meanAndFloor_equal_passes_oneMore_refuses() public {
        _addFeed(T);
        _run(25, 1e6);
        _floorTo(1e6);
        assertEq(_hm(WINDOW), 1e6);
        _floorTo(1e6 + 1);
        vm.expectRevert(abi.encodeWithSelector(R.LiquidityBelowFloor.selector, uint128(1e6), uint128(1e6 + 1)));
        rec.consult(address(asset), WINDOW);
    }

    // ---------------------------------------------------------------- the mean's arithmetic
    function test_twoLevels_handWorked() public {
        _addFeed(T);
        _run(15, 1_000_000);
        _run(10, 4_000_000);
        // The last 600 s: 300 s at 1e6 is not it yet: 10 samples at 4e6 hold 270 s (the newest holds 0), 330 s at 1e6.
        // 600 / (330 / 1e6 + 270 / 4e6) = 600 / 3.975e-4 = 1,509,433.96...
        assertEq(_hm(WINDOW), 1_509_433);
    }

    /// @dev The window's first interval is cut, at its OWN (older) liquidity.
    function test_cutFirstInterval_usesTheOlderSamplesLiquidity() public {
        _addFeed(T);
        _run(10, 2_000_000); // ... s2 holds 2e6
        _run(1, 1_000_000); // this sample holds 1e6 for 30 s
        _run(9, 8_000_000);
        // 415 s back from the latest sample lands inside an interval. 9 samples at 8e6 hold 8 x 30 = 240 s; then 30 s
        // at 1e6 (the single sample); then 145 s at 2e6. 415 / (240 / 8e6 + 30 / 1e6 + 145 / 2e6)
        // = 415 / 1.325e-4 = 3,132,075.47...
        assertEq(_hm(415), 3_132_075);
    }

    function test_tailAfterTheLatestSample_counts_atTheLatestLiquidity() public {
        _addFeed(T);
        _run(25, 1_000_000);
        _at(2_000_000);
        vm.warp(vm.getBlockTimestamp() + 20);
        // 20 s at 2e6 and 580 s at 1e6: 600 / (20 / 2e6 + 580 / 1e6) = 600 / 5.9e-4 = 1,016,949.15...
        assertEq(_hm(WINDOW), 1_016_949);
    }

    function test_afterARingWrap_theMeanIsStillExact() public {
        _addFeed(T);
        _run(300, 1_000_000);
        _run(10, 4_000_000);
        // As test_twoLevels_handWorked, 290 samples later: slot numbers have wrapped.
        assertEq(rec.feed(address(asset)).card, 256);
        assertEq(_hm(WINDOW), 1_509_433);
    }

    function test_theWholeRing_harmonicOverItsSpan() public {
        _addFeed(T);
        vm.prank(SAFE);
        rec.setFeedParams(address(asset), SPACING, MAX_AGE, 200, FLOOR);
        _run(300, 1e6);
        assertEq(_hm(7_650), 1e6);
    }

    // ---------------------------------------------------------------- liquidity 0
    function test_zeroSample_insideThickWindow_refusedAtMeanZero() public {
        _addFeed(T);
        _run(25, 1e6);
        _at(0);
        _run(5, 1e6);
        vm.expectRevert(abi.encodeWithSelector(R.WindowLiquidityBelowFloor.selector, uint128(0), FLOOR));
        rec.consult(address(asset), WINDOW);
    }

    /// @dev "Below any floor": the lowest floor allowed is 1. v3's max(L, 1) would give a mean of 20 here and pass.
    function test_zeroSample_isBelowEvenAFloorOfOne() public {
        _addFeed(T);
        _floorTo(1);
        _run(25, type(uint128).max);
        _at(0);
        _run(5, type(uint128).max);
        vm.expectRevert(abi.encodeWithSelector(R.WindowLiquidityBelowFloor.selector, uint128(0), uint128(1)));
        rec.consult(address(asset), WINDOW);
    }

    function test_zeroSample_oneSecondInsideTheWindow_refused_exactlyOut_passes() public {
        _addFeed(T);
        _run(25, 1e6);
        _at(0); // holds 0 for 30 s
        _at(1e6); // the zero interval ends here
        uint32 endOfZero = uint32(vm.getBlockTimestamp());
        _run(18, 1e6);
        vm.warp(vm.getBlockTimestamp() + 1);
        uint32 nowTs = uint32(vm.getBlockTimestamp());
        uint32 wOut = nowTs - endOfZero; // the window starts exactly at the zero interval's end
        assertEq(_hm(wOut), 1e6, "0 seconds of it inside");
        vm.expectRevert(abi.encodeWithSelector(R.WindowLiquidityBelowFloor.selector, uint128(0), FLOOR));
        rec.consult(address(asset), wOut + 1);
    }

    function test_zeroLatestSample_refusedByTheLatestCheck() public {
        _addFeed(T);
        _run(25, 1e6);
        _at(0);
        vm.expectRevert(abi.encodeWithSelector(R.LiquidityBelowFloor.selector, uint128(0), FLOOR));
        rec.consult(address(asset), WINDOW);
    }

    function test_zeroFirstSample_noDivisionByZero_thenRecovers() public {
        _setPool(poolId, T, 0);
        vm.prank(SAFE);
        rec.addFeed(key, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        _at(1e6);
        assertEq(rec.observation(address(asset), 1).secPerLiqCum, uint256(30) << 192, "liquidity 0 for 30 s");
        _run(20, 1e6);
        assertEq(_hm(WINDOW), 1e6, "the zero interval has left the window");
    }

    /// @dev A pool at zero for the longest time a feed can live: the cumulative stays in range and differences hold.
    function test_extremes_zeroForTheWholeTimestampRange_noOverflow() public {
        vm.warp(1);
        _setPool(poolId, T, 0);
        vm.prank(SAFE);
        rec.addFeed(key, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        vm.warp(type(uint32).max);
        assertTrue(_poke(address(asset), poolId, T, 1));
        uint256 cum = rec.observation(address(asset), 1).secPerLiqCum;
        assertEq(cum, (uint256(type(uint32).max) - 1) << 192);
        assertLt(cum, 1 << 224, "the review's bound");
    }

    function test_extremes_liquidityOneForTheWholeRange_noOverflow() public {
        vm.warp(1);
        _setPool(poolId, T, 1);
        vm.prank(SAFE);
        rec.addFeed(key, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, 1);
        vm.warp(type(uint32).max);
        assertTrue(_poke(address(asset), poolId, T, 1));
        assertEq(rec.observation(address(asset), 1).secPerLiqCum, (uint256(type(uint32).max) - 1) << 128);
    }

    /// @dev uint128's maximum for a whole window computes to 2^128, one past uint128: capped, not truncated to 0.
    function test_maxLiquidity_meanIsCapped_notTruncated() public {
        _setPool(poolId, T, type(uint128).max);
        vm.prank(SAFE);
        rec.addFeed(key, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, type(uint128).max);
        _run(25, type(uint128).max);
        assertEq(_hm(WINDOW), type(uint128).max);
    }

    // ---------------------------------------------------------------- a decision from exact rationals, no Q128 in them
    /// @dev t1 s at l1 then t2 s at l2. The exact mean passes `floor` iff w * l1 * l2 >= floor * (t1 * l2 + t2 * l1).
    function testFuzz_floorDecision_matchesExactRationals(uint64 l1Seed, uint64 l2Seed, uint64 floorSeed, uint8 nSeed)
        public
    {
        uint128 l1 = uint128(bound(l1Seed, 1, type(uint64).max));
        uint128 l2 = uint128(bound(l2Seed, 1, type(uint64).max));
        uint128 f = uint128(bound(floorSeed, 1, type(uint64).max));
        uint256 n2 = bound(nSeed, 1, 19); // samples at l2 inside the 20-interval window
        _setPool(poolId, T, l1);
        vm.prank(SAFE);
        rec.addFeed(key, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, 1);
        _run(25, l1);
        _run(n2, l2);
        _at(type(uint64).max); // the latest passes every floor here, held 0 s
        // The window's 20 intervals: n2 + 1 after the switch would be l2, less the newest: exactly n2 at l2.
        uint256 t2 = n2 * 30;
        uint256 t1 = 600 - t2;
        vm.prank(SAFE);
        rec.setFeedParams(address(asset), SPACING, MAX_AGE, MIN_SAMPLES, f);
        bool exactPass = uint256(600) * l1 * l2 >= uint256(f) * (t1 * l2 + t2 * l1);
        try rec.consult(address(asset), WINDOW) returns (int24, uint128, uint128, uint128, uint128, bool) {
            // The review's bound below 2^64: the only mean wrongly passed is one within 1 wei under the floor.
            assertTrue(
                uint256(600) * l1 * l2 >= uint256(f - 1) * (t1 * l2 + t2 * l1),
                "passed although the exact mean is more than 1 wei under the floor"
            );
        } catch (bytes memory e) {
            assertEq(bytes4(e), R.WindowLiquidityBelowFloor.selector);
            assertFalse(exactPass, "refused although the exact mean is at or over the floor");
        }
    }

    /// @dev Never refused by rounding, at any depth: steady liquidity anywhere in uint128, cut at any offset.
    function testFuzz_steady_neverUnderItself(uint128 liqSeed, uint32 offSeed, uint32 tailSeed) public {
        uint128 l = uint128(bound(liqSeed, 1, type(uint128).max));
        _setPool(poolId, T, l);
        vm.prank(SAFE);
        rec.addFeed(key, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, l);
        _run(25, l);
        vm.warp(vm.getBlockTimestamp() + bound(tailSeed, 0, 120));
        uint128 h = _hm(uint32(bound(offSeed, 450, WINDOW)));
        assertGe(h, l, "rounding never refuses");
        // Above: the review's factor 1 / (1 - L / 2^128). Written as (h - l) * 2^128 <= l * h, rounded generously.
        if (l < 1 << 96) {
            assertLe(uint256(h - l), (uint256(l) >> 32) + 1, "the excess, at most 2^-32 of it below 2^96");
        }
        if (l < 1 << 64) assertEq(h, l, "exact below 2^64");
    }

    function test_admittedQuoteRoute_leftOutWhileThin() public {
        _addFeed(address(asset) < address(usdc) ? T : -T);
        _runRoute();
        (,, bool ok) = reg.priceUsd(address(asset));
        assertTrue(ok, "priced while deep");
        int24 t = address(asset) < address(usdc) ? T : -T;
        for (uint256 i; i < 20; ++i) {
            vm.warp(vm.getBlockTimestamp() + SPACING);
            _poke(address(asset), poolId, t, 500);
        }
        vm.warp(vm.getBlockTimestamp() + SPACING);
        _poke(address(asset), poolId, t, 1e9);
        (,, ok) = reg.priceUsd(address(asset));
        assertFalse(ok, "left out: the window was thin though the latest sample is not");
    }

    function _runRoute() internal {
        int24 t = address(asset) < address(usdc) ? T : -T;
        for (uint256 i; i < 25; ++i) {
            vm.warp(vm.getBlockTimestamp() + SPACING);
            _poke(address(asset), poolId, t, 1e6);
        }
        vm.startPrank(SAFE);
        rec.setBand(address(asset), 1, type(uint128).max);
        reg.admitQuote(address(asset), QuoteKind.TOKEN, false, 1, 0);
        reg.setPricePools(address(asset), _spec(address(rec), address(asset), WINDOW, 1), 0);
        vm.stopPrank();
    }
}
