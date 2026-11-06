// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {ArgusV6VestingVault} from "../../src/ArgusV6VestingVault.sol";
import {IArgusV6VestingVault} from "../../src/interfaces/IArgusV6VestingVault.sol";
import {MockERC20D, MockBlocklistToken} from "../p1a/mocks/MockTokens.sol";
import {
    MockFeeOnTransferToken, MockSenderTaxToken, MockReentrantToken, MockExcludingToken
} from "./mocks/VaultMocks.sol";

/// @notice Unit suite for `ArgusV6VestingVault` (VAULT_AND_LANE_REMOVAL_DESIGN.md §C): both schedule types, the
///         remainder rounding, every §C.5 limit edge, the beneficiary rules, permissionless release, `releaseMany`
///         skipping, the sweep bounds and §C.6 re-read, and the fee-on-transfer / reentrant / blocklisting token
///         classes.
contract ArgusV6VestingVaultTest is Test {
    address constant SAFE = address(0x5AFE);
    address constant ALICE = address(0xA11CE);
    address constant BOB = address(0xB0B);
    address constant CAROL = address(0xCA401);

    ArgusV6VestingVault vault;
    MockERC20D token;

    uint256 constant DAY = 1 days;
    /// @dev The suite's start time. Tests use this constant, not a `block.timestamp` read: under via-IR a local
    ///      `t0 = block.timestamp` may be re-read after a `vm.warp` (the optimizer treats TIMESTAMP as constant).
    uint256 constant T0 = 1_000_000;

    function setUp() public {
        vault = new ArgusV6VestingVault(SAFE);
        token = new MockERC20D("Token", "TKN", 18);
        token.mint(ALICE, 1e30);
        vm.prank(ALICE);
        token.approve(address(vault), type(uint256).max);
        // A deterministic, roomy timestamp (block 1 starts at 1 in Foundry).
        vm.warp(T0);
    }

    function _lock(uint256 amount, address beneficiary, uint32 firstAfter, uint32 interval, uint16 count)
        internal
        returns (uint256 id)
    {
        vm.prank(ALICE);
        id = vault.lock(address(token), amount, beneficiary, firstAfter, interval, count);
    }

    // ================================================================ audit round 2 R2-C-3
    /// @notice Audit round 2 R2-C-3: `Released.releasedTotal` is the CUMULATIVE amount paid on the lock, after every
    ///         partial release (one tranche, two skipped tranches at once, a `releaseMany`) and the last one, where it
    ///         equals `amount` (the exact remainder). Before, only one full release asserted it (`amt == releasedTotal`).
    ///         Cites R-VV-6 (spec v2.30 §6.13).
    function test_R2_C_3_releasedTotalAcrossPartialReleases() public {
        uint256 amt = 7_000_003; // not divisible by 7: the last tranche carries the remainder
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 id = _lock(amt, BOB, uint32(DAY), uint32(DAY), 7);
        uint256[4] memory at = [T0 + DAY, T0 + 3 * DAY, T0 + 4 * DAY, T0 + 7 * DAY];
        uint256 total;
        for (uint256 i; i < at.length; ++i) {
            vm.warp(at[i]);
            uint256 want = vault.releasable(id);
            assertGt(want, 0);
            total += want;
            vm.expectEmit(true, true, true, true, address(vault));
            emit IArgusV6VestingVault.Released(id, address(token), BOB, want, total);
            if (i == 2) {
                uint256[] memory ids = new uint256[](1);
                ids[0] = id;
                assertEq(vault.releaseMany(ids), want);
            } else {
                assertEq(vault.release(id), want);
            }
            assertEq(vault.getLock(id).released, total, "released = the running total");
        }
        assertEq(total, amt, "the last releasedTotal is the amount");
        assertEq(token.balanceOf(BOB), amt);
    }

    // ================================================================ constructor
    /// @notice Cites R-VV-1 (spec v2.30 §6.13).
    function test_constructorRefusesZeroSweeper() public {
        vm.expectRevert(IArgusV6VestingVault.ZeroAddress.selector);
        new ArgusV6VestingVault(address(0));
        assertEq(vault.sweeper(), SAFE);
    }

    // ================================================================ type (a): everything at one unlock time
    /// @notice Cites R-VV-4, R-VV-5, R-VV-10 (spec v2.30 §6.13).
    function test_typeA_allAtOneUnlock() public {
        uint256 t0 = T0;
        vm.expectEmit(true, true, true, true);
        emit IArgusV6VestingVault.Locked(
            // forge-lint: disable-next-line(unsafe-typecast)
            1, address(token), BOB, ALICE, 1_000e18, uint64(t0 + 30 * DAY), 0, 1
        );
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 id = _lock(1_000e18, BOB, uint32(30 * DAY), 0, 1);
        assertEq(id, 1);
        assertEq(vault.lockCount(), 1);
        assertEq(vault.lockedTotal(address(token)), 1_000e18);

        IArgusV6VestingVault.Lock memory l = vault.getLock(id);
        assertEq(l.token, address(token));
        assertEq(l.beneficiary, BOB);
        assertEq(l.firstUnlock, t0 + 30 * DAY);
        assertEq(l.interval, 0);
        assertEq(l.count, 1);
        assertEq(l.amount, 1_000e18);
        assertEq(l.released, 0);
        assertEq(l.lockedAt, t0);

        // Nothing before the unlock, everything at it.
        assertEq(vault.releasable(id), 0);
        vm.warp(t0 + 30 * DAY - 1);
        assertEq(vault.releasable(id), 0);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.NothingToRelease.selector, id));
        vault.release(id);
        vm.warp(t0 + 30 * DAY);
        assertEq(vault.releasable(id), 1_000e18);

        vm.expectEmit(true, true, true, true);
        emit IArgusV6VestingVault.Released(id, address(token), BOB, 1_000e18, 1_000e18);
        uint256 paid = vault.release(id);
        assertEq(paid, 1_000e18);
        assertEq(token.balanceOf(BOB), 1_000e18);
        assertEq(vault.lockedTotal(address(token)), 0);
        assertEq(vault.releasable(id), 0);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.NothingToRelease.selector, id));
        vault.release(id);
    }

    // ================================================================ type (b): equal tranches, remainder rounding
    /// @notice Cites R-VV-4 (spec v2.30 §6.13).
    function test_typeB_tranchesAndExactRemainder() public {
        // 1,005 units over 10 weekly tranches after a 30-day first unlock: floor steps of 100.5.
        uint256 t0 = T0;
        uint256 amount = 1_005;
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 id = _lock(amount, BOB, uint32(30 * DAY), uint32(7 * DAY), 10);

        vm.warp(t0 + 30 * DAY - 1);
        assertEq(vault.releasable(id), 0);

        uint256 paidTotal;
        for (uint256 n = 1; n <= 10; ++n) {
            vm.warp(t0 + 30 * DAY + (n - 1) * 7 * DAY);
            uint256 want = n == 10 ? amount : amount * n / 10;
            assertEq(vault.vestedAt(id, block.timestamp), want, "vested at tranche n");
            uint256 paid = vault.release(id);
            paidTotal += paid;
            assertEq(paidTotal, want, "cumulative released");
            // Each earlier tranche is floor or ceil of amount/count (§C.4); the LAST pays the exact remainder.
            if (n < 10) assertTrue(paid == 100 || paid == 101, "tranche step");
        }
        assertEq(paidTotal, amount, "the sum of all releases is exactly the amount");
        assertEq(token.balanceOf(BOB), amount);
        assertEq(vault.lockedTotal(address(token)), 0);
        // Past the end: vested == amount, nothing more to release.
        vm.warp(t0 + 400 * DAY);
        assertEq(vault.vestedAt(id, block.timestamp), amount);
        assertEq(vault.releasable(id), 0);
    }

    /// @notice Cites R-VV-4, R-VV-5 (spec v2.30 §6.13).
    function test_typeB_skippedTranchesPaidInOneRelease() public {
        uint256 t0 = T0;
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 id = _lock(900, BOB, uint32(30 * DAY), uint32(10 * DAY), 9);
        // Jump straight to tranche 4 of 9: one release pays all four.
        vm.warp(t0 + 30 * DAY + 3 * 10 * DAY);
        assertEq(vault.release(id), 900 * 4 / 9);
        // And past the end: the rest arrives in one payment.
        vm.warp(t0 + 30 * DAY + 100 * 10 * DAY);
        assertEq(vault.release(id), 900 - 900 * 4 / 9);
        assertEq(token.balanceOf(BOB), 900);
    }

    /// @notice Cites R-VV-4 (spec v2.30 §6.13).
    function test_remainderRounding_indivisibleAmount() public {
        // amount 7, count 3: tranches pay 2, 2, 3 (floors 2, 4, then the exact remainder).
        uint256 t0 = T0;
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 id = _lock(7, BOB, uint32(8 * DAY), uint32(DAY), 3);
        vm.warp(t0 + 8 * DAY);
        assertEq(vault.release(id), 2);
        vm.warp(t0 + 9 * DAY);
        assertEq(vault.release(id), 2);
        vm.warp(t0 + 10 * DAY);
        assertEq(vault.release(id), 3);
        assertEq(token.balanceOf(BOB), 7);
    }

    // ================================================================ §C.5 limit edges (checkSchedule and lock)
    /// @notice Cites R-VV-3 (spec v2.30 §6.13).
    function test_limits_count() public {
        vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.CountOutOfRange.selector, 0));
        vault.checkSchedule(30 * DAY, 0, 0);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.CountOutOfRange.selector, 261));
        vault.checkSchedule(30 * DAY, DAY, 261);
        // 260 weekly over 5 years fits: 1 day + 259 * 7 days = 1,814 days <= 1,825.
        vault.checkSchedule(DAY, 7 * DAY, 260);
        // forge-lint: disable-next-line(unsafe-typecast)
        _lock(1_000e18, BOB, uint32(DAY), uint32(7 * DAY), 260);
    }

    /// @notice Cites R-VV-3 (spec v2.30 §6.13).
    function test_limits_intervalShapeRule() public {
        // count == 1 <=> interval == 0 (§C.5): no ambiguous "1 tranche with an interval".
        vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.IntervalOutOfRange.selector, DAY));
        vault.checkSchedule(30 * DAY, DAY, 1);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.IntervalOutOfRange.selector, 0));
        vault.checkSchedule(30 * DAY, 0, 2);
    }

    /// @notice Cites R-VV-3 (spec v2.30 §6.13).
    function test_limits_intervalBounds() public {
        vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.IntervalOutOfRange.selector, DAY - 1));
        vault.checkSchedule(30 * DAY, DAY - 1, 2);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.IntervalOutOfRange.selector, 365 * DAY + 1));
        vault.checkSchedule(30 * DAY, 365 * DAY + 1, 2);
        vault.checkSchedule(30 * DAY, DAY, 2); // 1 day: the finest cadence
        vault.checkSchedule(30 * DAY, 365 * DAY, 2); // 365 days: the coarsest
    }

    /// @notice Cites R-VV-3 (spec v2.30 §6.13).
    function test_limits_firstUnlock() public {
        vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.FirstUnlockTooSoon.selector, DAY - 1, DAY));
        vault.checkSchedule(DAY - 1, 0, 1);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.FirstUnlockTooSoon.selector, 0, DAY));
        vault.checkSchedule(0, 7 * DAY, 2);
        // 1 day is allowed as a FIRST tranche; the END rule is separate (below).
        vault.checkSchedule(DAY, 6 * DAY, 2); // end = 1 + 6 = 7 days: ok
    }

    /// @notice Cites R-VV-3 (spec v2.30 §6.13).
    function test_limits_end() public {
        // Last tranche < 7 days from lock time is refused (type a: the one unlock IS the end).
        vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.EndTooSoon.selector, 7 * DAY - 1, 7 * DAY));
        vault.checkSchedule(7 * DAY - 1, 0, 1);
        vault.checkSchedule(7 * DAY, 0, 1); // exactly 7 days: ok
        vm.expectRevert(
            abi.encodeWithSelector(IArgusV6VestingVault.EndTooSoon.selector, 2 * DAY + 4 * DAY, 7 * DAY)
        );
        vault.checkSchedule(2 * DAY, 4 * DAY, 2); // end = 6 days
        // Last tranche > 5 years is refused.
        vault.checkSchedule(1825 * DAY, 0, 1); // exactly 5 years: ok
        vm.expectRevert(
            abi.encodeWithSelector(IArgusV6VestingVault.EndTooFar.selector, 1825 * DAY + 1, 1825 * DAY)
        );
        vault.checkSchedule(1825 * DAY + 1, 0, 1);
        // V4 (mutant VV53): the END rule itself at one second past 5 years, with tranches (for type (a) the
        // `firstUnlockAfter` pre-check answers first, with the same data), and exactly 5 years with tranches.
        vm.expectRevert(
            abi.encodeWithSelector(IArgusV6VestingVault.EndTooFar.selector, 1825 * DAY + 1, 1825 * DAY)
        );
        vault.checkSchedule(1824 * DAY + 1, DAY, 2);
        vault.checkSchedule(1824 * DAY, DAY, 2);
        vm.expectRevert(
            abi.encodeWithSelector(
                IArgusV6VestingVault.EndTooFar.selector, 1800 * DAY + 259 * 365 days, 1825 * DAY
            )
        );
        vault.checkSchedule(1800 * DAY, 365 * DAY, 260);
        // An absurd firstUnlockAfter is refused cleanly (no overflow panic): the pure check is callable with anything.
        vm.expectRevert(
            abi.encodeWithSelector(IArgusV6VestingVault.EndTooFar.selector, type(uint256).max, 1825 * DAY)
        );
        vault.checkSchedule(type(uint256).max, 0, 1);
        // V4 (mutant VV48): with tranches, `firstUnlockAfter + (count - 1) * interval` would overflow; the pre-check
        // refuses first, with the argument itself, not a Panic.
        vm.expectRevert(
            abi.encodeWithSelector(IArgusV6VestingVault.EndTooFar.selector, type(uint256).max, 1825 * DAY)
        );
        vault.checkSchedule(type(uint256).max, DAY, 2);
    }

    /// @notice Cites R-VV-3 (spec v2.30 §6.13).
    function test_limits_amountAtLeastCount() public {
        vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.AmountBelowCount.selector, 9, 10));
        // forge-lint: disable-next-line(unsafe-typecast)
        _lock(9, BOB, uint32(30 * DAY), uint32(DAY), 10);
        // amount == count: every tranche pays exactly 1 unit.
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 id = _lock(10, BOB, uint32(30 * DAY), uint32(DAY), 10);
        vm.warp(block.timestamp + 30 * DAY + 9 * DAY);
        assertEq(vault.release(id), 10);
    }

    /// @notice Cites R-VV-2 (spec v2.30 §6.13).
    function test_lock_zeroAndOversizeAmounts() public {
        vm.expectRevert(IArgusV6VestingVault.NothingReceived.selector);
        // forge-lint: disable-next-line(unsafe-typecast)
        _lock(0, BOB, uint32(30 * DAY), 0, 1);
        vm.expectRevert(IArgusV6VestingVault.ZeroAddress.selector);
        vm.prank(ALICE);
        // forge-lint: disable-next-line(unsafe-typecast)
        vault.lock(address(0), 1, BOB, uint32(30 * DAY), 0, 1);
        // A measured delta above uint128 is refused (§C.1 AmountTooLarge).
        token.mint(ALICE, uint256(type(uint128).max) + 1);
        vm.expectRevert(
            abi.encodeWithSelector(IArgusV6VestingVault.AmountTooLarge.selector, uint256(type(uint128).max) + 1)
        );
        // forge-lint: disable-next-line(unsafe-typecast)
        _lock(uint256(type(uint128).max) + 1, BOB, uint32(30 * DAY), 0, 1);
    }

    /// @notice Cites R-VV-2, R-VV-3 (spec v2.30 §6.13).
    function test_lock_refusesABadScheduleBeforeAnyPull() public {
        // `lock` runs `checkSchedule` itself (the vault is the judge, variant 1c): each refusal reverts whole, nothing
        // is pulled, no id is used.
        uint256 aliceBefore = token.balanceOf(ALICE);
        vm.startPrank(ALICE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.CountOutOfRange.selector, 0));
        // forge-lint: disable-next-line(unsafe-typecast)
        vault.lock(address(token), 100, BOB, uint32(30 * DAY), 0, 0);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.CountOutOfRange.selector, 261));
        // forge-lint: disable-next-line(unsafe-typecast)
        vault.lock(address(token), 1_000, BOB, uint32(DAY), uint32(DAY), 261);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.IntervalOutOfRange.selector, DAY));
        // forge-lint: disable-next-line(unsafe-typecast)
        vault.lock(address(token), 100, BOB, uint32(30 * DAY), uint32(DAY), 1);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.FirstUnlockTooSoon.selector, DAY - 1, DAY));
        // forge-lint: disable-next-line(unsafe-typecast)
        vault.lock(address(token), 100, BOB, uint32(DAY - 1), uint32(7 * DAY), 2);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.EndTooSoon.selector, 7 * DAY - 1, 7 * DAY));
        // forge-lint: disable-next-line(unsafe-typecast)
        vault.lock(address(token), 100, BOB, uint32(7 * DAY - 1), 0, 1);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.EndTooFar.selector, 1825 * DAY + 1, 1825 * DAY));
        // forge-lint: disable-next-line(unsafe-typecast)
        vault.lock(address(token), 100, BOB, uint32(1825 * DAY + 1), 0, 1);
        vm.stopPrank();
        assertEq(token.balanceOf(ALICE), aliceBefore, "nothing pulled");
        assertEq(vault.lockCount(), 0, "no id used");
        assertEq(vault.lockedTotal(address(token)), 0);
        // The accepted edges through `lock` too: 7 days and 5 years (type a), 260 x 1 day after 1 day (type b).
        // forge-lint: disable-next-line(unsafe-typecast)
        _lock(100, BOB, uint32(7 * DAY), 0, 1);
        // forge-lint: disable-next-line(unsafe-typecast)
        _lock(100, BOB, uint32(1825 * DAY), 0, 1);
        // forge-lint: disable-next-line(unsafe-typecast)
        _lock(260, BOB, uint32(DAY), uint32(DAY), 260);
        assertEq(vault.lockCount(), 3);
    }

    /// @notice Cites R-VV-2 (spec v2.30 §6.13).
    function test_lock_uint128MaxIsAccepted() public {
        uint256 max = type(uint128).max;
        token.mint(ALICE, max);
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 id = _lock(max, BOB, uint32(30 * DAY), 0, 1);
        assertEq(vault.getLock(id).amount, max);
        vm.warp(block.timestamp + 30 * DAY);
        assertEq(vault.release(id), max);
    }

    // ================================================================ beneficiary rules (§C.2, decisions 3 and 7)
    /// @notice Cites R-VV-2 (spec v2.30 §6.13).
    function test_beneficiary_zeroDefaultsToSender() public {
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 id = _lock(100, address(0), uint32(30 * DAY), 0, 1);
        assertEq(vault.getLock(id).beneficiary, ALICE);
        assertEq(vault.lockCountOf(ALICE), 1);
    }

    /// @notice Cites R-VV-2 (spec v2.30 §6.13).
    function test_beneficiary_explicitIsFixed() public {
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 id = _lock(100, CAROL, uint32(30 * DAY), 0, 1);
        assertEq(vault.getLock(id).beneficiary, CAROL);
        assertEq(vault.lockCountOf(CAROL), 1);
        assertEq(vault.lockCountOf(ALICE), 0);
    }

    /// @notice Cites R-VV-2 (spec v2.30 §6.13).
    function test_beneficiary_vaultItselfRefused() public {
        vm.expectRevert(IArgusV6VestingVault.BeneficiaryIsVault.selector);
        // forge-lint: disable-next-line(unsafe-typecast)
        _lock(100, address(vault), uint32(30 * DAY), 0, 1);
    }

    /// @notice Cites R-VV-5 (spec v2.30 §6.13).
    function test_release_permissionlessAlwaysPaysTheBeneficiary() public {
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 id = _lock(500, BOB, uint32(30 * DAY), 0, 1);
        vm.warp(block.timestamp + 30 * DAY);
        // A stranger triggers the release; only BOB is paid; the caller gets nothing.
        vm.prank(CAROL);
        uint256 paid = vault.release(id);
        assertEq(paid, 500);
        assertEq(token.balanceOf(BOB), 500);
        assertEq(token.balanceOf(CAROL), 0);
    }

    // ================================================================ releaseMany (skips, never reverts on empties)
    /// @notice Cites R-VV-6 (spec v2.30 §6.13).
    function test_releaseMany_skipsEmptiesAndUnknownIds() public {
        uint256 t0 = T0;
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 a = _lock(300, BOB, uint32(10 * DAY), 0, 1); // vested at t0+10d
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 b = _lock(400, BOB, uint32(100 * DAY), 0, 1); // not vested yet
        vm.warp(t0 + 10 * DAY);
        uint256[] memory ids = new uint256[](4);
        ids[0] = a;
        ids[1] = b; // nothing vested: skipped
        ids[2] = 999; // no such lock: skipped
        ids[3] = a; // already paid in this very batch: skipped
        uint256 total = vault.releaseMany(ids);
        assertEq(total, 300);
        assertEq(token.balanceOf(BOB), 300);
        assertEq(vault.lockedTotal(address(token)), 400);
        // An all-empty batch returns 0 and does not revert.
        assertEq(vault.releaseMany(ids), 0);
        // V4 (mutant VV18): and a skipped id is truly skipped: no zero transfer, no `Released(0)` for indexers.
        vm.recordLogs();
        assertEq(vault.releaseMany(ids), 0);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 0, "an empty batch emits nothing");
    }

    // ================================================================ sweep (the Safe only, surplus only, re-read)
    /// @notice Cites R-VV-7, R-VV-10 (spec v2.30 §6.13).
    function test_sweep_boundsAndAccess() public {
        // forge-lint: disable-next-line(unsafe-typecast)
        _lock(1_000, BOB, uint32(30 * DAY), 0, 1);
        token.mint(address(vault), 250); // surplus: pushed dividends / stray transfer
        assertEq(vault.sweepable(address(token)), 250);

        vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.NotSweeper.selector, ALICE));
        vm.prank(ALICE);
        vault.sweep(address(token), CAROL, 1);

        vm.startPrank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.ExceedsSweepable.selector, 251, 250));
        vault.sweep(address(token), CAROL, 251);
        vm.expectRevert(IArgusV6VestingVault.ZeroAmount.selector);
        vault.sweep(address(token), CAROL, 0);
        vm.expectRevert(IArgusV6VestingVault.ZeroAddress.selector);
        vault.sweep(address(token), address(0), 1);
        vm.expectRevert(IArgusV6VestingVault.ZeroAddress.selector);
        vault.sweep(address(0), CAROL, 1);

        vm.expectEmit(true, true, true, true);
        emit IArgusV6VestingVault.SurplusSwept(address(token), CAROL, 250, 1_000);
        vault.sweep(address(token), CAROL, 250);
        vm.stopPrank();
        assertEq(token.balanceOf(CAROL), 250);
        assertEq(vault.lockedTotal(address(token)), 1_000, "a sweep never moves lockedTotal");
        assertEq(vault.sweepable(address(token)), 0);
        // Nothing above the locks: any further sweep is refused.
        vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.ExceedsSweepable.selector, 1, 0));
        vm.prank(SAFE);
        vault.sweep(address(token), CAROL, 1);
    }

    /// @notice Cites R-VV-7 (spec v2.30 §6.13).
    function test_sweep_reReadCatchesASenderTaxingToken() public {
        // The token taxes the SENDER on top of `amount`: the §C.6 re-read refuses the sweep that would cross the
        // locks, where the pre-transfer bound alone would have let it through.
        MockSenderTaxToken stx = new MockSenderTaxToken(0);
        stx.mint(ALICE, 10_000);
        vm.startPrank(ALICE);
        stx.approve(address(vault), type(uint256).max);
        // forge-lint: disable-next-line(unsafe-typecast)
        vault.lock(address(stx), 1_000, BOB, uint32(30 * DAY), 0, 1);
        vm.stopPrank();
        stx.mint(address(vault), 100); // surplus
        stx.setTaxBps(10_000); // from now on: sending X burns another X from the sender
        vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.BalanceBelowLocked.selector, 900, 1_000));
        vm.prank(SAFE);
        vault.sweep(address(stx), CAROL, 100);
    }

    /// @notice Cites R-VV-5 (spec v2.30 §6.13).
    function test_release_reReadProtectsOtherLocks() public {
        // Two locks of the same sender-taxing token: releasing one would debit the vault twice the amount and eat
        // the other lock's tokens; the re-read reverts the release whole instead (§C.6).
        MockSenderTaxToken stx = new MockSenderTaxToken(0);
        stx.mint(ALICE, 10_000);
        vm.startPrank(ALICE);
        stx.approve(address(vault), type(uint256).max);
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 a = vault.lock(address(stx), 1_000, BOB, uint32(10 * DAY), 0, 1);
        // forge-lint: disable-next-line(unsafe-typecast)
        vault.lock(address(stx), 1_000, CAROL, uint32(100 * DAY), 0, 1);
        vm.stopPrank();
        vm.warp(block.timestamp + 10 * DAY);
        stx.setTaxBps(10_000);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.BalanceBelowLocked.selector, 0, 1_000));
        vault.release(a);
        // The failed release changed nothing.
        assertEq(vault.lockedTotal(address(stx)), 2_000);
        assertEq(vault.getLock(a).released, 0);
    }

    // ================================================================ token classes (§C.6)
    /// @notice Cites R-VV-2 (spec v2.30 §6.13).
    function test_feeOnTransfer_creditsTheMeasuredDelta() public {
        MockFeeOnTransferToken fot = new MockFeeOnTransferToken(1_000); // 10% fee, burned
        fot.mint(ALICE, 10_000);
        vm.startPrank(ALICE);
        fot.approve(address(vault), type(uint256).max);
        vm.expectEmit(true, true, true, true);
        emit IArgusV6VestingVault.Locked(
            // forge-lint: disable-next-line(unsafe-typecast)
            1, address(fot), BOB, ALICE, 900, uint64(block.timestamp + 30 * DAY), 0, 1
        );
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 id = vault.lock(address(fot), 1_000, BOB, uint32(30 * DAY), 0, 1);
        vm.stopPrank();
        // 900 arrived; 900 is credited - never the 1,000 argument.
        assertEq(vault.getLock(id).amount, 900);
        assertEq(vault.lockedTotal(address(fot)), 900);
        vm.warp(block.timestamp + 30 * DAY);
        assertEq(vault.release(id), 900);
        // The outbound transfer pays its own fee out of the 900; the vault's accounting is untouched.
        assertEq(fot.balanceOf(BOB), 810);
        assertEq(vault.lockedTotal(address(fot)), 0);
    }

    /// @notice Cites R-VV-8 (spec v2.30 §6.13).
    function test_reentrantToken_lockInsideLockIsRefused() public {
        MockReentrantToken rnt = new MockReentrantToken();
        rnt.mint(ALICE, 10_000);
        vm.startPrank(ALICE);
        rnt.approve(address(vault), type(uint256).max);
        // The token's transfer hook re-enters `lock` mid-pull (§C.7: the inner deposit would be credited twice).
        rnt.setReenter(
            address(vault),
            // forge-lint: disable-next-line(unsafe-typecast)
            abi.encodeCall(IArgusV6VestingVault.lock, (address(rnt), 500, BOB, uint32(30 * DAY), 0, 1))
        );
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 id = vault.lock(address(rnt), 1_000, BOB, uint32(30 * DAY), 0, 1);
        vm.stopPrank();
        // The inner call was attempted and REFUSED by the guard; exactly one lock exists, credited once.
        assertTrue(rnt.attempted());
        assertFalse(rnt.innerOk());
        _assertGuardRefused(rnt);
        assertEq(vault.lockCount(), 1);
        assertEq(vault.getLock(id).amount, 1_000);
        assertEq(vault.lockedTotal(address(rnt)), 1_000);
        assertLe(vault.lockedTotal(address(rnt)), rnt.balanceOf(address(vault)), "V-2 held");
    }

    /// @notice Cites R-VV-8 (spec v2.30 §6.13).
    function test_reentrantToken_releaseInsideReleaseIsRefused() public {
        MockReentrantToken rnt = new MockReentrantToken();
        rnt.mint(ALICE, 10_000);
        vm.startPrank(ALICE);
        rnt.approve(address(vault), type(uint256).max);
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 id = vault.lock(address(rnt), 1_000, BOB, uint32(10 * DAY), 0, 1);
        vm.stopPrank();
        vm.warp(block.timestamp + 10 * DAY);
        rnt.setReenter(address(vault), abi.encodeCall(IArgusV6VestingVault.release, (id)));
        vault.release(id);
        assertTrue(rnt.attempted());
        assertFalse(rnt.innerOk(), "the guard refused the nested release");
        _assertGuardRefused(rnt);
        assertEq(rnt.balanceOf(BOB), 1_000, "paid exactly once");
        assertEq(vault.lockedTotal(address(rnt)), 0);
    }

    /// @dev V4 (mutants VV55-VV58): the nested call was refused BY THE GUARD. `innerOk == false` alone is not enough:
    ///      without `nonReentrant` a nested `release` still fails (`NothingToRelease`, `released` is already written)
    ///      and a nested `lock` fails on the token's own allowance.
    function _assertGuardRefused(MockReentrantToken rnt) internal view {
        assertEq(
            rnt.innerRevert(),
            abi.encodeWithSelector(ReentrancyGuardTransient.ReentrancyGuardReentrantCall.selector),
            "refused by nonReentrant"
        );
    }

    /// @dev A reentrant token with ALICE's 1,000-unit type (a) lock for BOB, vested.
    function _reentrantVested() internal returns (MockReentrantToken rnt, uint256 id) {
        rnt = new MockReentrantToken();
        rnt.mint(ALICE, 10_000);
        vm.startPrank(ALICE);
        rnt.approve(address(vault), type(uint256).max);
        // forge-lint: disable-next-line(unsafe-typecast)
        id = vault.lock(address(rnt), 1_000, BOB, uint32(10 * DAY), 0, 1);
        vm.stopPrank();
        vm.warp(block.timestamp + 10 * DAY);
    }

    /// @notice V4 (VV57): `releaseMany` re-entered from inside its own transfer is refused by the guard (unguarded, the
    ///         nested batch would succeed and return 0).
    ///         Cites R-VV-8 (spec v2.30 §6.13).
    function test_reentrantToken_releaseManyInsideReleaseManyIsRefused() public {
        (MockReentrantToken rnt, uint256 id) = _reentrantVested();
        uint256[] memory ids = new uint256[](1);
        ids[0] = id;
        rnt.setReenter(address(vault), abi.encodeCall(IArgusV6VestingVault.releaseMany, (ids)));
        assertEq(vault.releaseMany(ids), 1_000);
        assertTrue(rnt.attempted());
        assertFalse(rnt.innerOk());
        _assertGuardRefused(rnt);
        assertEq(rnt.balanceOf(BOB), 1_000, "paid exactly once");
    }

    /// @notice V4 (VV58): `sweep` re-entered from inside its own transfer is refused by the guard, before the sweeper
    ///         check (unguarded, the nested call would fail `NotSweeper` instead).
    ///         Cites R-VV-8 (spec v2.30 §6.13).
    function test_reentrantToken_sweepInsideSweepIsRefused() public {
        (MockReentrantToken rnt,) = _reentrantVested();
        rnt.mint(address(vault), 500); // surplus
        rnt.setReenter(address(vault), abi.encodeCall(IArgusV6VestingVault.sweep, (address(rnt), SAFE, 1)));
        vm.prank(SAFE);
        vault.sweep(address(rnt), SAFE, 100);
        assertTrue(rnt.attempted());
        assertFalse(rnt.innerOk());
        _assertGuardRefused(rnt);
        assertEq(rnt.balanceOf(SAFE), 100);
        assertEq(vault.sweepable(address(rnt)), 400);
    }

    /// @notice V4 (VV11): checks-effects-interactions in `release`, observed from inside the transfer: by the time the
    ///         token moves, `released` and `lockedTotal` are already written (views are not guarded, so a token hook
    ///         sees exactly what is stored).
    ///         Cites R-VV-5 (spec v2.30 §6.13).
    function test_release_effectsAreWrittenBeforeTheTransfer() public {
        MockReentrantToken rnt = new MockReentrantToken();
        rnt.mint(ALICE, 10_000);
        vm.startPrank(ALICE);
        rnt.approve(address(vault), type(uint256).max);
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 id = vault.lock(address(rnt), 1_000, BOB, uint32(DAY), uint32(DAY), 7); // 7 daily tranches
        vm.stopPrank();
        vm.warp(T0 + DAY); // the first tranche: 142
        rnt.setReenter(address(vault), abi.encodeCall(IArgusV6VestingVault.releasable, (id)));
        assertEq(vault.release(id), 142);
        assertTrue(rnt.innerOk());
        assertEq(abi.decode(rnt.innerRevert(), (uint256)), 0, "released was written before the transfer");
        vm.warp(T0 + 7 * DAY); // the rest
        rnt.setReenter(address(vault), abi.encodeCall(vault.lockedTotal, (address(rnt))));
        assertEq(vault.release(id), 858);
        assertTrue(rnt.innerOk());
        assertEq(abi.decode(rnt.innerRevert(), (uint256)), 0, "lockedTotal was written before the transfer");
    }

    /// @notice Cites R-VV-5 (spec v2.30 §6.13).
    function test_blocklistingToken_releaseBlocksAndRecovers() public {
        // A fixed beneficiary a token blocklists can never be paid while blocked (the accepted price of decision 3).
        MockBlocklistToken blk = new MockBlocklistToken();
        blk.mint(ALICE, 10_000);
        vm.startPrank(ALICE);
        blk.approve(address(vault), type(uint256).max);
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 id = vault.lock(address(blk), 1_000, BOB, uint32(10 * DAY), 0, 1);
        vm.stopPrank();
        vm.warp(block.timestamp + 10 * DAY);
        blk.setBlocked(BOB, true);
        vm.expectRevert(bytes("blocklisted"));
        vault.release(id);
        // The lock is intact; nothing moved; un-blocking (the token issuer's act) lets the release through.
        assertEq(vault.lockedTotal(address(blk)), 1_000);
        assertEq(vault.getLock(id).released, 0);
        // `releaseMany` skips only EMPTY ids: a blocked transfer reverts the whole batch (outside the guarantee, §C.6).
        uint256[] memory ids = new uint256[](1);
        ids[0] = id;
        vm.expectRevert(bytes("blocklisted"));
        vault.releaseMany(ids);
        blk.setBlocked(BOB, false);
        assertEq(vault.release(id), 1_000);
        assertEq(blk.balanceOf(BOB), 1_000);
    }

    // ================================================================ views
    /// @notice Cites R-VV-9 (spec v2.30 §6.13).
    function test_locksOf_paginates() public {
        for (uint256 i = 1; i <= 5; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast)
            _lock(i * 100, BOB, uint32(30 * DAY), 0, 1);
        }
        (uint256[] memory ids, IArgusV6VestingVault.Lock[] memory recs, uint256 total) = vault.locksOf(BOB, 0, 3);
        assertEq(total, 5);
        assertEq(ids.length, 3);
        assertEq(recs[2].amount, 300);
        (ids, recs, total) = vault.locksOf(BOB, 3, 3);
        assertEq(ids.length, 2);
        assertEq(recs[1].amount, 500);
        (ids,, total) = vault.locksOf(BOB, 7, 3);
        assertEq(ids.length, 0);
        assertEq(total, 5);
        assertEq(vault.lockCountOf(BOB), 5);
        assertEq(vault.lockCountOf(CAROL), 0);
    }

    /// @notice Cites R-VV-9 (spec v2.30 §6.13).
    function test_views_unknownIdAnswersZeroNotRevert() public view {
        assertEq(vault.releasable(42), 0);
        assertEq(vault.vestedAt(42, block.timestamp + 1_000 * DAY), 0);
        assertEq(vault.getLock(42).beneficiary, address(0));
    }

    /// @notice Cites R-VV-9 (spec v2.30 §6.13).
    function test_exclusionStatus() public {
        (bool excluded, bool known) = vault.exclusionStatus(address(token));
        assertFalse(excluded);
        assertFalse(known, "a token without the surface is unknown");
        MockExcludingToken exc = new MockExcludingToken();
        (excluded, known) = vault.exclusionStatus(address(exc));
        assertFalse(excluded);
        assertTrue(known);
        exc.setExcluded(address(vault), true);
        (excluded, known) = vault.exclusionStatus(address(exc));
        assertTrue(excluded);
        assertTrue(known);
        // Advisory: an address with no code (an EOA, a not-yet-deployed token) answers (false, false), never reverts.
        (excluded, known) = vault.exclusionStatus(address(0xE0A));
        assertFalse(excluded);
        assertFalse(known);
    }

    /// @notice Cites R-VV-3, R-VV-9 (spec v2.30 §6.13).
    function test_constants() public view {
        assertEq(vault.MIN_FIRST_UNLOCK(), 1 days);
        assertEq(vault.MIN_END(), 7 days);
        assertEq(vault.MAX_END(), 1825 days);
        assertEq(vault.MIN_INTERVAL(), 1 days);
        assertEq(vault.MAX_INTERVAL(), 365 days);
        assertEq(vault.MAX_COUNT(), 260);
    }

    // ================================================================ isolation
    /// @notice Cites R-VV-7 (spec v2.30 §6.13).
    function test_surplusNeverDisturbsTheLocks() public {
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 id = _lock(1_000, BOB, uint32(10 * DAY), 0, 1);
        token.mint(address(vault), 123_456); // direct transfer: surplus, owned by no lock
        vm.warp(block.timestamp + 10 * DAY);
        assertEq(vault.release(id), 1_000, "the lock pays its recorded amount, not a share of the balance");
        assertEq(vault.sweepable(address(token)), 123_456);
    }

    /// @notice Cites R-VV-9 (spec v2.30 §6.13).
    function test_twoTokensAreIsolated() public {
        MockERC20D other = new MockERC20D("Other", "OTH", 6);
        other.mint(ALICE, 1e12);
        vm.startPrank(ALICE);
        other.approve(address(vault), type(uint256).max);
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 a = vault.lock(address(token), 1_000, BOB, uint32(10 * DAY), 0, 1);
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 b = vault.lock(address(other), 2_000, BOB, uint32(10 * DAY), 0, 1);
        vm.stopPrank();
        assertEq(vault.lockedTotal(address(token)), 1_000);
        assertEq(vault.lockedTotal(address(other)), 2_000);
        vm.warp(block.timestamp + 10 * DAY);
        vault.release(a);
        assertEq(vault.lockedTotal(address(token)), 0);
        assertEq(vault.lockedTotal(address(other)), 2_000, "another token's locks are untouched");
        vault.release(b);
        assertEq(other.balanceOf(BOB), 2_000);
    }
}
