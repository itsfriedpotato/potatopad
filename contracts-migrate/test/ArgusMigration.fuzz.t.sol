// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ArgusMigration} from "../src/ArgusMigration.sol";
import {MigrationTestBase} from "./utils/MigrationTestBase.sol";

/// @dev The lifecycle body runs once per decimals pair and per old-token fee, so each public test below is a
///      separate fuzz campaign over amounts, rates and penalties.
contract ArgusMigrationFuzzTest is MigrationTestBase {
    uint256 internal constant FEE_BPS = 100;

    function _unit(uint8 decimals) internal pure returns (uint256) {
        return 10 ** uint256(decimals);
    }

    /// Picks a rate that targets 0.001 .. 1000 whole new tokens per whole old token, whatever the decimals.
    function _boundRate(uint256 seed, uint8 oldDecimals, uint8 newDecimals) internal pure returns (uint256) {
        uint256 oneToOne = Math.mulDiv(1e18, _unit(newDecimals), _unit(oldDecimals));
        return bound(seed, Math.max(oneToOne / 1_000, 1), oneToOne * 1_000);
    }

    struct Case {
        uint8 oldDecimals;
        uint8 newDecimals;
        uint256 oldFeeBps;
        uint256 aliceSeed;
        uint256 bobSeed;
        uint256 lateSeed;
        uint256 rateSeed;
        uint256 surplusSeed;
        uint16 penaltySeed;
    }

    function _credit(uint256 gross, uint256 feeBps) internal pure returns (uint256) {
        return gross - gross * feeBps / 10_000;
    }

    function _depositPhase(Case memory c, uint256 unit, uint256 cap) internal returns (uint256 aliceCredit, uint256 bobCredit) {
        address[] memory hs = new address[](3);
        uint256[] memory bs = new uint256[](3);
        (hs[0], bs[0]) = (alice, cap);
        (hs[1], bs[1]) = (bob, cap);
        (hs[2], bs[2]) = (carol, cap);
        _setTree(hs, bs);
        _fund(alice, cap);
        _fund(bob, cap);
        _fund(carol, cap);
        _open();

        uint256 aliceIn = bound(c.aliceSeed, unit, cap);
        uint256 bobIn = bound(c.bobSeed, unit, cap);
        _deposit(alice, aliceIn);
        _deposit(bob, bobIn);

        aliceCredit = _credit(aliceIn, c.oldFeeBps);
        bobCredit = _credit(bobIn, c.oldFeeBps);
        assertEq(mig.deposited(alice), aliceCredit, "balance delta credited, not amount");
        assertEq(mig.deposited(bob), bobCredit);
        assertEq(mig.totalDeposited(), aliceCredit + bobCredit);
        assertGe(oldT.balanceOf(address(mig)), mig.totalDeposited());
    }

    /// HH5: the neutral root (every snapshot balance) gives L = the sum of what wasn't deposited; C is the amount that makes the
    /// target rate, plus up to one rate's worth of extra base units, so the contract's own floor decides the final rate.
    function _depositNewPhase(Case memory c) internal returns (uint256 rate) {
        uint256 target = _boundRate(c.rateSeed, c.oldDecimals, c.newDecimals);
        _addNeutralRoot(mig);
        uint256 total = mig.totalDeposited();
        uint256 late = mig.latestLateTotal();
        uint256 amount = Math.mulDiv(target, total + late, 1e18, Math.Rounding.Ceil) + bound(c.surplusSeed, 0, (total + late) / 1e18);
        autoNeutralRoot = false;
        rate = _depositNew(amount);
        assertEq(rate, Math.mulDiv(amount, 1e18, total + late), "rate = floor(C * 1e18 / (D + L))");
        assertEq(mig.outstanding(), Math.mulDiv(total, rate, 1e18));
        assertEq(mig.lateReserve(), Math.mulDiv(late, rate, 1e18));
        assertLe(amount - mig.outstanding() - mig.lateReserve(), (total + late) / 1e18 + 2, "only rounding dust is unreserved");
    }

    /// HH5: a late deposit at any size pays floor(floor(credited * rate) * (1 - penalty)) from the reserve, or refuses an amount too
    /// small to pay anything. A fee-on-transfer old token is credited what arrived.
    function _latePhase(Case memory c, uint256 unit, uint256 cap) internal {
        uint256 penalty = mig.latePenaltyBps();
        uint256 lateIn = bound(c.lateSeed, unit, cap);
        uint256 lateCredit = _credit(lateIn, c.oldFeeBps);
        (uint256 gross, uint256 payout, uint256 penaltyPart) = _expectLate(lateCredit, penalty);
        uint256 reserveBefore = mig.lateReserve();
        uint256 outstandingBefore = mig.outstanding();
        bytes32[] memory p = _proofOf(carol);
        ArgusMigration.EligibilityProof[] memory e = _elig(carol);
        vm.prank(carol);
        if (payout == 0) vm.expectRevert(ArgusMigration.ZeroPayout.selector);
        mig.lateDepositAndClaim(lateIn, cap, p, e);
        if (payout != 0) {
            assertEq(newT.balanceOf(carol), payout);
            assertEq(mig.totalPenaltyHeld(), penaltyPart);
            assertEq(mig.lateReserve(), reserveBefore - gross, "the reserve lost the full draw");
            assertEq(mig.outstanding(), outstandingBefore, "on-time untouched");
            assertEq(oldT.balanceOf(address(mig)), 0, "the late old tokens went to 0x...dEaD");
            assertEq(usdc.balanceOf(address(mig)), 0);
        }
    }

    function _lifecycle(Case memory c) internal {
        _deployBase(c.oldDecimals, c.oldFeeBps, c.newDecimals, uint16(bound(c.penaltySeed, 0, 5_000)));
        uint256 unit = _unit(c.oldDecimals);
        uint256 cap = 1_000_000_000 * unit;

        (uint256 aliceCredit, uint256 bobCredit) = _depositPhase(c, unit, cap);
        _warpToDepositEnd();
        _withdraw();
        uint256 rate = _depositNewPhase(c);

        uint256 aliceOwed = Math.mulDiv(aliceCredit, rate, 1e18);
        uint256 bobOwed = Math.mulDiv(bobCredit, rate, 1e18);
        assertLe(aliceOwed + bobOwed, mig.outstanding(), "sum of floors never exceeds the reserve");

        _latePhase(c, unit, cap);

        // On-time claims are whole whatever the late path did. The zero case is a rate below dust.
        assertGe(newT.balanceOf(address(mig)), mig.outstanding() + mig.lateReserve() + mig.totalPenaltyHeld());
        _claimOrZero(alice, aliceOwed);
        _claimOrZero(bob, bobOwed);
        assertGe(newT.balanceOf(address(mig)), mig.outstanding() + mig.lateReserve() + mig.totalPenaltyHeld());

        vm.warp(mig.burnAt());
        mig.burnAll();
        assertEq(oldT.balanceOf(address(mig)), 0);
        assertEq(newT.balanceOf(address(mig)), 0);
    }

    function _claimOrZero(address holder, uint256 owed) internal {
        vm.prank(holder);
        if (owed == 0) vm.expectRevert(ArgusMigration.NothingToClaim.selector);
        mig.claim();
        assertEq(newT.balanceOf(holder), owed);
    }

    function testFuzz_lifecycle_18to18(uint256 a, uint256 b, uint256 l, uint256 r, uint256 s, uint16 p) public {
        _lifecycle(Case(18, 18, 0, a, b, l, r, s, p));
    }

    function testFuzz_lifecycle_18to6(uint256 a, uint256 b, uint256 l, uint256 r, uint256 s, uint16 p) public {
        _lifecycle(Case(18, 6, 0, a, b, l, r, s, p));
    }

    function testFuzz_lifecycle_6to18(uint256 a, uint256 b, uint256 l, uint256 r, uint256 s, uint16 p) public {
        _lifecycle(Case(6, 18, 0, a, b, l, r, s, p));
    }

    function testFuzz_lifecycle_8to18(uint256 a, uint256 b, uint256 l, uint256 r, uint256 s, uint16 p) public {
        _lifecycle(Case(8, 18, 0, a, b, l, r, s, p));
    }

    function testFuzz_lifecycle_6to8(uint256 a, uint256 b, uint256 l, uint256 r, uint256 s, uint16 p) public {
        _lifecycle(Case(6, 8, 0, a, b, l, r, s, p));
    }

    function testFuzz_lifecycle_feeOnTransfer18to18(uint256 a, uint256 b, uint256 l, uint256 r, uint256 s, uint16 p)
        public
    {
        _lifecycle(Case(18, 18, FEE_BPS, a, b, l, r, s, p));
    }

    function testFuzz_lifecycle_feeOnTransfer6to18(uint256 a, uint256 b, uint256 l, uint256 r, uint256 s, uint16 p)
        public
    {
        _lifecycle(Case(6, 18, FEE_BPS, a, b, l, r, s, p));
    }

    function testFuzz_lifecycle_feeOnTransfer8to6(uint256 a, uint256 b, uint256 l, uint256 r, uint256 s, uint16 p)
        public
    {
        _lifecycle(Case(8, 6, FEE_BPS, a, b, l, r, s, p));
    }

    /// HH5: the rate boundary at every decimals scale and any D and L. The contract's rate is floor(C * 1e18 / (D + L)); one above or
    /// below it is refused (RateMismatch); the two ring-fences and the dust add up to C exactly.
    function testFuzz_rateBoundary(uint256 depositSeed, uint256 lateSeed, uint256 amountSeed, uint8 decimalsSeed) public {
        uint8 oldDecimals = [6, 8, 18][decimalsSeed % 3];
        uint8 newDecimals = [18, 6, 8][(decimalsSeed / 3) % 3];
        _deployBase(oldDecimals, 0, newDecimals, PENALTY);
        uint256 cap = 1e12 * _unit(oldDecimals);
        uint256 d = bound(depositSeed, 0, cap);
        uint256 l = bound(lateSeed, d == 0 ? 1 : 0, cap);
        address[] memory hs = new address[](2);
        uint256[] memory bs = new uint256[](2);
        (hs[0], bs[0]) = (alice, cap);
        (hs[1], bs[1]) = (bob, cap);
        _setTree(hs, bs);
        _fund(alice, cap);
        _open();
        if (d != 0) _deposit(alice, d);
        _warpToDepositEnd();
        _withdraw();
        _addRootWithLate(mig, holders, snaps, l);
        uint256 amount = bound(amountSeed, Math.mulDiv(d + l, 1, 1e18) + 1, 1e30);
        uint256 rate = Math.mulDiv(amount, 1e18, d + l);
        newT.mint(owner, amount);
        vm.startPrank(owner);
        newT.approve(address(mig), amount);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.RateMismatch.selector, rate + 1, rate));
        mig.depositNewToken(address(newT), amount, rate + 1);
        if (rate > 1) {
            vm.expectRevert(abi.encodeWithSelector(ArgusMigration.RateMismatch.selector, rate - 1, rate));
            mig.depositNewToken(address(newT), amount, rate - 1);
        }
        mig.depositNewToken(address(newT), amount, rate);
        vm.stopPrank();
        assertEq(uint8(mig.phase()), uint8(ArgusMigration.Phase.Claiming));
        uint256 dust = amount - mig.outstanding() - mig.lateReserve();
        assertEq(mig.outstanding(), Math.mulDiv(d, rate, 1e18));
        assertEq(mig.lateReserve(), Math.mulDiv(l, rate, 1e18));
        assertLe(dust, (d + l) / 1e18 + 2);
        assertEq(newT.balanceOf(address(mig)), mig.outstanding() + mig.lateReserve() + dust);
    }

    /// Fee-on-transfer: the snapshot cap is on what was credited, so a holder can reach it exactly and no further.
    function testFuzz_feeOnTransfer_capIsOnCredited(uint256 firstSeed) public {
        _deployBase(18, FEE_BPS, 18, PENALTY);
        _defaultTree();
        _fund(alice, 10_000e18);
        _open();
        uint256 first = bound(firstSeed, 1e18, ALICE_SNAP);
        _deposit(alice, first);
        uint256 credited = mig.deposited(alice);
        assertLe(credited, ALICE_SNAP);
        assertEq(credited, first - first * FEE_BPS / 10_000);

        // Whatever would overshoot by one credited wei reverts.
        uint256 remaining = ALICE_SNAP - credited;
        uint256 gross = (remaining + 1) * 10_000 / (10_000 - FEE_BPS) + 2;
        bytes32[] memory p = _proofOf(alice);
        vm.prank(alice);
        vm.expectPartialRevert(ArgusMigration.ExceedsSnapshotBalance.selector);
        mig.deposit(gross, ALICE_SNAP, p);
    }

    /// Refund returns exactly what was credited, for every participant, in any order.
    function testFuzz_refund_exactAndOnce(uint256 aSeed, uint256 bSeed, bool bobFirst) public {
        _deployBase(18, 0, 18, PENALTY);
        _defaultTree();
        _fund(alice, ALICE_SNAP);
        _fund(bob, BOB_SNAP);
        _open();
        uint256 a = bound(aSeed, 1, ALICE_SNAP);
        uint256 b = bound(bSeed, 1, BOB_SNAP);
        _deposit(alice, a);
        _deposit(bob, b);
        vm.prank(owner);
        mig.cancel();
        (address x, address y) = bobFirst ? (bob, alice) : (alice, bob);
        vm.prank(x);
        mig.refund();
        vm.prank(y);
        mig.refund();
        assertEq(oldT.balanceOf(alice), ALICE_SNAP);
        assertEq(oldT.balanceOf(bob), BOB_SNAP);
        assertEq(oldT.balanceOf(address(mig)), 0);
        vm.prank(x);
        vm.expectRevert(ArgusMigration.AlreadyRefunded.selector);
        mig.refund();
    }

    /// The constructor's domain, at every point of its boundary.
    function testFuzz_constructor_penaltyDomain(uint16 penalty) public {
        _deployBase(18, 0, 18, 0);
        if (penalty > 5_000) {
            vm.expectRevert(abi.encodeWithSelector(ArgusMigration.PenaltyTooHigh.selector, penalty));
        }
        new ArgusMigration(address(oldT), address(usdc), address(pool), address(portal), owner, 1, 1, penalty, 1);
    }

    /// Any address not in the tree, with any balance claim, is refused.
    function testFuzz_outsider_cannotDeposit(address outsider, uint256 claimedBalance) public {
        vm.assume(outsider != alice && outsider != bob && outsider != carol && outsider != address(0));
        _deployBase(18, 0, 18, PENALTY);
        _defaultTree();
        _open();
        bytes32[] memory p = _proofOf(alice);
        vm.prank(outsider);
        vm.expectRevert(ArgusMigration.InvalidProof.selector);
        mig.deposit(1, claimedBalance, p);
    }
}
