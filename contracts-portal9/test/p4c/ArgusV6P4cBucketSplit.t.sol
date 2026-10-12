// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Test.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {ArgusV6Fees} from "../../src/libraries/ArgusV6Fees.sol";
import {Lane, CrankGroup, SkipReason} from "../../src/types/ArgusV6Types.sol";
import {P4aBase} from "../p4a/P4aBase.sol";

/// @notice R10b (P4c) unit tests for v2.14's one bucket level per group (R-EX-2, P4b F-1, Q-B2), on the P4a fixture
///         (the real P1a/P1b/P1c contracts and the real executor on a fresh PoolManager):
///         - `cap_g = CAP × share_g` from the call's start budgets, a group under `minCrankRaw` counting 0;
///         - each level refills at `cap_g / BUCKET_WINDOW` per block, never above `cap_g`; a level above a new, smaller
///           `cap_g` is cut to it, never raised;
///         - a group's allowance is its own level and its charge comes off its own level;
///         - Σ cap_g ≤ CAP, so the metered-spend bound I-12 is unchanged (fuzzed over random budgets, share shifts and
///           crank orders).
contract ArgusV6P4cBucketSplitTest is P4aBase {
    // ================================================================ storage bound
    /// R-EX-0 slot 2 (v2.14): a u32 level at 1e-6 ticks holds the largest CAP the fee bounds allow (10%/10%).
    function test_R_EX_0_perGroupLevelFitsU32() public view {
        uint256 maxCap = (ex.theta(ArgusV6Fees.MAX_FEE_BPS, ArgusV6Fees.MAX_FEE_BPS) * UNIT) / 2;
        assertEq(maxCap, 1_053_500_000);
        assertLt(maxCap, uint256(type(uint32).max));
        // θ grows with either tax, so the corner is the maximum.
        assertGe(ex.theta(ArgusV6Fees.MAX_FEE_BPS, ArgusV6Fees.MAX_FEE_BPS), ex.theta(ArgusV6Fees.MAX_FEE_BPS, 999));
    }

    // ================================================================ cap_g and the share-shift cut
    /// R-EX-2 v2.14: `cap_g = CAP × share_g` (each rounded down, Σ ≤ CAP); a never-cranked launch is full at each.
    function test_R_EX_2_capGIsCapTimesShare() public {
        L memory l = _launch(_cfgTax(6, false, 1_000, 1_000, [uint16(2_000), 4_000, 2_000, 2_000]));
        _fund(l, 1_000e6);
        uint256 cap = (ex.theta(1_000, 1_000) * UNIT) / 2;
        uint256 bBuy = _budget(l, Lane.BURN);
        uint256 bLiq = _budget(l, Lane.LIQUIDITY);
        (uint256 lvB, uint256 lvL, uint256 cB, uint256 cL) = _levels(l);
        assertEq(cB, FullMath.mulDiv(cap, bBuy, bBuy + bLiq), "cap_BUY = CAP x share");
        assertEq(cL, FullMath.mulDiv(cap, bLiq, bBuy + bLiq), "cap_LIQ = CAP x share");
        assertLe(cB + cL, cap);
        assertEq(lvB, cB, "full at cap_g");
        assertEq(lvL, cL, "full at cap_g");
    }

    /// R-EX-2 v2.14: when the shares move, a level above its new, smaller `cap_g` is cut to it and stored cut; a level
    /// below a new, larger `cap_g` is never raised (only the per-block refill adds to it).
    function test_R_EX_2_shareShiftCutsNeverRaises() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_cfgTax(6, o == 0, 1_000, 1_000, [uint16(2_000), 4_000, 2_000, 2_000]));
            _pumpTicks(l, ALICE, 3_000);
            _fund(l, 2_000e6);
            _next(400);
            uint256 cap = (ex.theta(1_000, 1_000) * UNIT) / 2;
            (,, uint256 cB, uint256 cL) = _levels(l);
            // Stored levels as if the shares had been the other way round: LIQUIDITY above its cap_g, BUY at 80 ticks
            // (over half its 100-tick move-fit).
            _storeBucket(l, 80 * UNIT, cap - 1, vm.getBlockNumber(), cap);
            (uint256 lvB, uint256 lvL,,) = _levels(l);
            assertEq(lvB, 80 * UNIT);
            assertEq(lvL, cL, "read cut to the new, smaller cap_g");
            CrankLog memory b = _crankBuy(l);
            assertTrue(b.cranked, "BUY ran");
            (uint256 sB, uint256 sL,,) = _bucketTuple(l);
            assertEq(sB, 80 * UNIT - b.charge, "BUY charged off its own level");
            assertEq(sL, cL, "LIQUIDITY's level stored cut to its cap_g (start shares of this call)");
            // BUY's draw moved the shares towards LIQUIDITY: its cap_g grew, its level did not.
            (, uint256 lvL2, uint256 cB2, uint256 cL2) = _levels(l);
            assertLt(cB2, cB, "BUY's share fell");
            assertGt(cL2, cL, "LIQUIDITY's cap_g grew");
            assertEq(lvL2, cL, "never raised by a share shift");
            _next(12);
            (, lvL2,, cL2) = _levels(l);
            assertEq(lvL2, Math.min(cL2, cL + (cL2 * 12) / ArgusV6Fees.BUCKET_WINDOW), "only the refill adds");
        }
    }

    /// R-EX-2 v2.14: a group under `minCrankRaw` counts 0, so the other group gets all of CAP and refills to it; the
    /// sub-floor group's level is cut to 0 by the other group's crank, and once it is funded again it refills from 0 at
    /// its new `cap_g` (never restored).
    function test_R_EX_2_subFloorGroupCutToZeroThenRefillsFromZero() public {
        // Liquidity lane 1 bps: 10,000 USD of income leaves it at ~0.7 USD, under the ~1 USD floor.
        L memory l = _launch(_cfgTax(6, false, 100, 100, [uint16(3_000), 3_999, 3_000, 1]));
        _fund(l, 10_000e6);
        _next(20);
        uint256 cap = (ex.theta(100, 100) * UNIT) / 2;
        assertLt(_budget(l, Lane.LIQUIDITY), l.minCrank, "LIQUIDITY under the floor");
        (,, uint256 cB, uint256 cL) = _levels(l);
        assertEq(cB, cap, "the other group gets all of CAP");
        assertEq(cL, 0, "the sub-floor group counts 0");
        _storeBucket(l, 70 * UNIT, 40 * UNIT, vm.getBlockNumber(), cap);
        (, uint256 lvL,,) = _levels(l);
        assertEq(lvL, 0, "read cut to cap_g 0");
        assertTrue(_crankLiq(l).reason == SkipReason.DUST, "the sub-floor group cannot crank");
        CrankLog memory b = _crankBuy(l);
        assertTrue(b.cranked);
        (, uint256 sL,,) = _bucketTuple(l);
        assertEq(sL, 0, "stored cut to 0 by BUY's crank");
        // BUY alone refills to the whole CAP.
        _next(ArgusV6Fees.BUCKET_WINDOW);
        (uint256 lvB,,,) = _levels(l);
        assertEq(lvB, cap, "a sole group refills to CAP");
        // LIQUIDITY funded again: it refills from 0 at its new cap_g, not from its old 40 ticks.
        _fund(l, 10_000e6);
        assertGe(_budget(l, Lane.LIQUIDITY), l.minCrank, "LIQUIDITY over the floor");
        uint256 blocks = ArgusV6Fees.BUCKET_WINDOW + 20; // since BUY's commit, the last write of slot 2
        (lvB, lvL, cB, cL) = _levels(l);
        assertGt(cL, 0);
        assertLe(cB + cL, cap);
        assertEq(lvL, Math.min(cL, (cL * blocks) / ArgusV6Fees.BUCKET_WINDOW), "refilled from 0 at cap_g / window");
        assertEq(lvB, cB, "BUY's level cut to its new cap_g on read");
    }

    /// R-EX-2 v2.14, the BUY side (R16a, mutant X18): a BUY group budget one wei under `minCrankRaw` counts 0, so
    /// LIQUIDITY's `cap_g` is all of CAP, and BUY skips DUST.
    function test_R_EX_2_subFloorBuyGroupCountsZero() public {
        L memory l = _launch(_cfgTax(6, true, 100, 100, [uint16(2_000), 4_000, 2_000, 2_000]));
        _fund(l, 1_000e6);
        _next(20);
        uint256 cap = (ex.theta(100, 100) * UNIT) / 2;
        vm.mockCall(
            address(l.escrow), abi.encodeCall(ArgusV6Escrow.laneBudget, (Lane.BURN)), abi.encode(l.minCrank - 1)
        );
        vm.mockCall(
            address(l.escrow), abi.encodeCall(ArgusV6Escrow.laneBudget, (Lane.LIQUIDITY)), abi.encode(l.minCrank)
        );
        (,, uint256 cB, uint256 cL) = _levels(l);
        assertEq(cB, 0, "the sub-floor BUY group counts 0");
        assertEq(cL, cap, "LIQUIDITY gets all of CAP");
        assertTrue(_crankBuy(l).reason == SkipReason.DUST, "the sub-floor BUY group cannot crank");
    }

    /// R-EX-2 v2.14: "under `minCrankRaw`" is strict, as for DUST: a group budget AT the floor counts, gets its share
    /// of CAP and executes.
    function test_R_EX_2_groupAtFloorCounts() public {
        L memory l = _launch(_cfgTax(6, true, 100, 100, [uint16(2_000), 4_000, 2_000, 2_000]));
        _fund(l, 1_000e6);
        _next(20);
        uint256 cap = (ex.theta(100, 100) * UNIT) / 2;
        vm.mockCall(address(l.escrow), abi.encodeCall(ArgusV6Escrow.laneBudget, (Lane.BURN)), abi.encode(l.minCrank));
        vm.mockCall(
            address(l.escrow), abi.encodeCall(ArgusV6Escrow.laneBudget, (Lane.LIQUIDITY)), abi.encode(l.minCrank)
        );
        (,, uint256 cB, uint256 cL) = _levels(l);
        assertEq(cB, cap / 2, "BUY at the floor counts: half of CAP");
        assertEq(cL, cap / 2, "LIQUIDITY at the floor counts: half of CAP");
        assertTrue(_crankBuy(l).cranked, "a group at the floor executes");
        vm.clearMockedCalls();
    }

    /// R-EX-2 (no-op never reverts): a group whose `cap_g` rounds to 0 (a tiny share, or under the floor at the call's
    /// start) has `bucketQ = 0` and `fairQ = 0`. `bucketQ < MIN_FILL × min(full, 0)` is false, so without the explicit
    /// `bucketQ == 0` skip it would run a zero-size swap, which the PoolManager reverts (`SwapAmountCannotBeZero`).
    function test_R_EX_2_zeroAllowanceSkipsBucketNeverReverts() public {
        L memory l = _launch(_cfgTax(6, false, 100, 100, [uint16(2_000), 4_000, 2_000, 2_000]));
        _fund(l, 1_000e6);
        _next(20);
        // BUY exactly at the floor, LIQUIDITY 1e9 times larger: cap_BUY = 100.5e6 × 1e6 / (1e6 + 1e15) = 0.
        vm.mockCall(address(l.escrow), abi.encodeCall(ArgusV6Escrow.laneBudget, (Lane.BURN)), abi.encode(l.minCrank));
        vm.mockCall(address(l.escrow), abi.encodeCall(ArgusV6Escrow.laneBudget, (Lane.LIQUIDITY)), abi.encode(1e15));
        (,, uint256 cB,) = _levels(l);
        assertEq(cB, 0, "cap_BUY rounds to 0");
        bytes memory before = abi.encode(_bucketTuple4(l), l.escrow.drawn(Lane.BURN));
        CrankLog memory r = _crankBuy(l);
        assertTrue(r.skipped && r.reason == SkipReason.BUCKET, "skips BUCKET, never reverts");
        assertEq(abi.encode(_bucketTuple4(l), l.escrow.drawn(Lane.BURN)), before, "no state change");
        vm.clearMockedCalls();
    }

    // ================================================================ I-12 under random budgets, shifts and orders
    /// I-12 (R-EX-2 safety statement) with one level per group: over random group budgets (including 0, just under and
    /// at the floor, and up to ~1M USD), share shifts between every step, random entry points (`crank`, `crankBuy`,
    /// `crankLiquidity`) and random gaps (0-199 blocks, so several cranks can share a block), at all four tax settings
    /// and both orderings: Σ cap_g ≤ CAP, each level ≤ its cap_g, each group's charge ≤ its own level, and
    /// Σ charges ≤ CAP + CAP·h/1,200 from the first crank.
    /// The budgets are what the executor READS (mocked `laneBudget`), always below the real lane budgets, so every
    /// draw is real and succeeds. Runs: the profile defaults (512; `ci` 5,000), restored in R16a (v2.20 §0.11 Q8).
    function testFuzz_I_12_perGroupLevels(uint256 seed) public {
        uint16[2][4] memory t = [[uint16(100), 100], [uint16(200), 200], [uint16(1_000), 1_000], [uint16(100), 1_000]];
        uint256 ti = seed % 4;
        L memory l =
            _launch(_cfgTax(6, (seed >> 2) & 1 == 0, t[ti][0], t[ti][1], [uint16(2_000), 4_000, 2_000, 2_000]));
        uint256 cap = (ex.theta(t[ti][0], t[ti][1]) * UNIT) / 2;
        _pumpTicks(l, ALICE, 3_000); // depth, and ALICE holds tokens to sell for room
        _fund(l, 1e15); // real lane budgets 1.4e14 each, far above anything mocked
        _next(1_300);
        uint256 start = vm.getBlockNumber();
        uint256 sum;
        uint256 executed;
        for (uint256 i; i < 24; ++i) {
            uint256 r = uint256(keccak256(abi.encode(seed, i)));
            _mockBudgets(l, r);
            sum += _stepCharges(l, cap, r);
            vm.clearMockedCalls();
            assertLe(sum, cap + (cap * (vm.getBlockNumber() - start)) / ArgusV6Fees.BUCKET_WINDOW, "I-12");
            if (sum != 0) ++executed;
            if ((r >> 210) & 1 == 0) _swap(l, ALICE, false, l.token.balanceOf(ALICE) / 50); // room
            _next((r >> 220) % 200);
        }
        assertGt(executed, 0, "the run cranked");
    }

    /// One random entry point; returns both groups' charges after checking them against their own levels.
    function _stepCharges(L memory l, uint256 cap, uint256 r) internal returns (uint256) {
        (uint256 lvB, uint256 lvL, uint256 cB, uint256 cL) = _levels(l);
        assertLe(cB + cL, cap, "sum of cap_g <= CAP");
        assertLe(lvB, cB, "BUY level <= its cap_g");
        assertLe(lvL, cL, "LIQUIDITY level <= its cap_g");
        uint256 which = (r >> 200) % 3;
        vm.recordLogs();
        if (which == 0) ex.crank(address(l.token));
        else if (which == 1) ex.crankBuy(address(l.token));
        else ex.crankLiquidity(address(l.token));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        CrankLog memory b = _parse(logs, CrankGroup.BUY);
        CrankLog memory q = _parse(logs, CrankGroup.LIQUIDITY);
        assertLe(b.charge, lvB, "BUY charged off its own level");
        assertLe(q.charge, lvL, "LIQUIDITY charged off its own level");
        if (b.cranked) assertEq(b.levelAfter, lvB - b.charge);
        if (q.cranked) assertEq(q.levelAfter, lvL - q.charge);
        return b.charge + q.charge;
    }

    // ================================================================ I-12 with two cranks in every block
    /// I-12 with TWO cranks in every block (10-08 implementation review, item 7). `testFuzz_I_12_perGroupLevels` lets
    /// cranks share a block only when its random gap is 0 (1 in 200 per step); here every step is two cranks in the
    /// same block, the first from a random entry point, the second aimed at the other group when the first was a
    /// single-group entry (`crankBuy` then `crankLiquidity`, or the reverse), else random; the budgets (so the shares)
    /// are optionally shifted between them; then a gap of 1-199 blocks. Per step: each crank's charge comes off its own group's level (`_stepCharges`); a group
    /// executes at most once in the block (RATE: one crank per group per K blocks); between the two cranks the levels
    /// read now are exactly the stored ones, cut to the current `cap_g` and never raised (no refill inside a block,
    /// because the refill counts blocks since the shared `bucketBlock`); and Σ charges ≤ CAP + CAP·h/1,200 from the
    /// first crank. Four tax settings, both orderings, 12 steps (24 cranks).
    function testFuzz_I_12_twoCranksPerBlock(uint256 seed) public {
        uint16[2][4] memory t = [[uint16(100), 100], [uint16(200), 200], [uint16(1_000), 1_000], [uint16(100), 1_000]];
        uint256 ti = seed % 4;
        L memory l =
            _launch(_cfgTax(6, (seed >> 2) & 1 == 0, t[ti][0], t[ti][1], [uint16(2_000), 4_000, 2_000, 2_000]));
        uint256 cap = (ex.theta(t[ti][0], t[ti][1]) * UNIT) / 2;
        _pumpTicks(l, ALICE, 3_000);
        _fund(l, 1e15);
        _next(1_300);
        uint256 start = vm.getBlockNumber();
        uint256 sum;
        uint256 sameBlockPairs;
        uint256 e1;
        uint256 e2;
        for (uint256 i; i < 12; ++i) {
            uint256 r = uint256(keccak256(abi.encode(seed, i)));
            _mockBudgets(l, r);
            uint256 w1 = (r >> 200) % 3;
            (uint256 c1B, uint256 c1L, bool b1, bool q1) = _stepChargesByGroup(l, cap, w1);
            (uint256 sB, uint256 sL, uint256 blk,) = _bucketTuple(l);
            if (r >> 230 & 1 == 1) {
                vm.clearMockedCalls();
                _mockBudgets(l, uint256(keccak256(abi.encode(r)))); // a share shift inside the block
            }
            if (blk == vm.getBlockNumber()) {
                (uint256 nB, uint256 nL, uint256 capB, uint256 capL) = _levels(l);
                assertEq(nB, Math.min(sB, capB), "no BUY refill inside a block (cut to cap_g only)");
                assertEq(nL, Math.min(sL, capL), "no LIQUIDITY refill inside a block (cut to cap_g only)");
            }
            uint256 w2 = w1 == 1 ? 2 : w1 == 2 ? 1 : (r >> 240) % 3; // the other group, after a single-group entry
            (uint256 c2B, uint256 c2L, bool b2, bool q2) = _stepChargesByGroup(l, cap, w2);
            vm.clearMockedCalls();
            assertFalse(b1 && b2, "BUY executes at most once per block (RATE)");
            assertFalse(q1 && q2, "LIQUIDITY executes at most once per block (RATE)");
            if ((b1 || q1) && (b2 || q2)) ++sameBlockPairs;
            if (b1 || q1) ++e1;
            if (b2 || q2) ++e2;
            sum += c1B + c1L + c2B + c2L;
            assertLe(sum, cap + (cap * (vm.getBlockNumber() - start)) / ArgusV6Fees.BUCKET_WINDOW, "I-12");
            if ((r >> 210) & 1 == 0) _swap(l, ALICE, false, l.token.balanceOf(ALICE) / 50); // room
            _next(1 + (r >> 220) % 199);
        }
        assertGt(sum, 0, "the run cranked");
        // How often each crank executed is fuzz-dependent: logged, not asserted. Measured over 32 seeds (12 steps
        // each, 2026-10-12): the first crank executed in 171 steps, the second in 69, both in 16. After a single-group
        // crank executes, the other group mostly skips in the same block; the no-refill check runs after every
        // executed first crank.
        emit log_named_uint("P4C|twoCranksPerBlock|first crank executed", e1);
        emit log_named_uint("P4C|twoCranksPerBlock|second crank executed", e2);
        emit log_named_uint("P4C|twoCranksPerBlock|both executed", sameBlockPairs);
    }

    /// `_stepCharges` for entry point `which` (0 `crank`, 1 `crankBuy`, 2 `crankLiquidity`), with each group's charge
    /// and whether it executed.
    function _stepChargesByGroup(L memory l, uint256 cap, uint256 which)
        internal
        returns (uint256 chargeB, uint256 chargeL, bool ranB, bool ranL)
    {
        (uint256 lvB, uint256 lvL, uint256 cB, uint256 cL) = _levels(l);
        assertLe(cB + cL, cap, "sum of cap_g <= CAP");
        assertLe(lvB, cB, "BUY level <= its cap_g");
        assertLe(lvL, cL, "LIQUIDITY level <= its cap_g");
        vm.recordLogs();
        if (which == 0) ex.crank(address(l.token));
        else if (which == 1) ex.crankBuy(address(l.token));
        else ex.crankLiquidity(address(l.token));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        CrankLog memory b = _parse(logs, CrankGroup.BUY);
        CrankLog memory q = _parse(logs, CrankGroup.LIQUIDITY);
        assertLe(b.charge, lvB, "BUY charged off its own level");
        assertLe(q.charge, lvL, "LIQUIDITY charged off its own level");
        if (b.cranked) assertEq(b.levelAfter, lvB - b.charge);
        if (q.cranked) assertEq(q.levelAfter, lvL - q.charge);
        return (b.charge, q.charge, b.cranked, q.cranked);
    }

    /// Budgets the executor reads: per lane 0, just under the floor, the floor, or up to ~1M USD.
    function _mockBudgets(L memory l, uint256 r) internal {
        Lane[2] memory lanes = [Lane.BURN, Lane.LIQUIDITY];
        for (uint256 k; k < 2; ++k) {
            uint256 x = r >> (k * 40);
            uint256 pick = x % 8;
            uint256 v = pick == 0 ? 0 : pick == 1 ? l.minCrank - 1 : pick == 2 ? l.minCrank : (x >> 3) % 1e12;
            vm.mockCall(address(l.escrow), abi.encodeCall(ArgusV6Escrow.laneBudget, (lanes[k])), abi.encode(v));
        }
    }

    // ================================================================ helpers
    function _bucketTuple4(L memory l) internal view returns (bytes memory) {
        (uint256 a, uint256 b, uint256 c, uint256 d) = _bucketTuple(l);
        return abi.encode(a, b, c, d);
    }
}
