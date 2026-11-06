// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {ArgusV6VestingVault} from "../../src/ArgusV6VestingVault.sol";
import {IArgusV6VestingVault} from "../../src/interfaces/IArgusV6VestingVault.sol";
import {MockERC20D} from "../p1a/mocks/MockTokens.sol";

/// @notice Fuzz suite for the §C.4 schedule math, against a per-tranche REFERENCE: tranche i (1..count) unlocks at
///         `firstUnlock + (i-1) * interval` and pays `floor(amount*i/count) - floor(amount*(i-1)/count)`, except the
///         last, which pays the exact remainder. The vault's O(1) formula must agree everywhere, be monotone, and
///         pay out exactly `amount` in total under any release pattern.
contract ArgusV6VestingVaultFuzzTest is Test {
    address constant SAFE = address(0x5AFE);
    address constant ALICE = address(0xA11CE);
    address constant BOB = address(0xB0B);

    ArgusV6VestingVault vault;
    MockERC20D token;

    function setUp() public {
        vault = new ArgusV6VestingVault(SAFE);
        token = new MockERC20D("Token", "TKN", 18);
        token.mint(ALICE, type(uint128).max);
        vm.prank(ALICE);
        token.approve(address(vault), type(uint256).max);
        vm.warp(1_000_000);
    }

    /// @dev A valid §C.5 schedule from fuzz seeds: count in [1, 260]; interval 0 (count 1) or [1, 365] days;
    ///      firstUnlockAfter in [1 day, MAX], so that the end lands in [7 days, 1825 days].
    function _schedule(uint256 countSeed, uint256 intervalSeed, uint256 firstSeed)
        internal
        pure
        returns (uint32 firstAfter, uint32 interval, uint16 count)
    {
        count = uint16(bound(countSeed, 1, 260));
        interval = count == 1 ? 0 : uint32(bound(intervalSeed, 1 days, 365 days));
        uint256 span = uint256(count - 1) * interval;
        // The end must fit in [7 days, 1825 days]; a span above 1824 days leaves no room for a 1-day first unlock.
        if (span > 1824 days) {
            interval = uint32(1824 days / (count - 1));
            span = uint256(count - 1) * interval;
        }
        uint256 minFirst = span + 1 days >= 7 days ? 1 days : 7 days - span;
        firstAfter = uint32(bound(firstSeed, minFirst, 1825 days - span));
    }

    /// @dev The reference: vested at `t` summed tranche by tranche (O(count), the thing §C.4 avoids on chain).
    function _refVested(uint256 amount, uint64 firstUnlock, uint32 interval, uint16 count, uint256 t)
        internal
        pure
        returns (uint256 vested)
    {
        for (uint256 i = 1; i <= count; ++i) {
            uint256 at = firstUnlock + (i - 1) * uint256(interval);
            if (t < at) break;
            vested = i == count ? amount : amount * i / count;
        }
    }

    /// @notice Cites R-VV-4 (spec v2.30 §6.13).
    function testFuzz_vestedMatchesTheTrancheReference(
        uint256 amountSeed,
        uint256 countSeed,
        uint256 intervalSeed,
        uint256 firstSeed,
        uint256 tSeed
    ) public {
        (uint32 firstAfter, uint32 interval, uint16 count) = _schedule(countSeed, intervalSeed, firstSeed);
        uint256 amount = bound(amountSeed, count, type(uint128).max);
        vm.prank(ALICE);
        uint256 id = vault.lock(address(token), amount, BOB, firstAfter, interval, count);
        uint64 firstUnlock = vault.getLock(id).firstUnlock;

        uint256 t = bound(tSeed, block.timestamp, block.timestamp + 4_000 days);
        assertEq(
            vault.vestedAt(id, t),
            _refVested(amount, firstUnlock, interval, count, t),
            "O(1) formula == tranche reference"
        );
        // The edges, exactly: one second before and at the first unlock, and at the end.
        assertEq(vault.vestedAt(id, firstUnlock - 1), 0);
        assertEq(vault.vestedAt(id, firstUnlock), count == 1 ? amount : amount / count);
        assertEq(vault.vestedAt(id, firstUnlock + uint256(count - 1) * interval), amount, "the end pays everything");
    }

    /// @notice Cites R-VV-4 (spec v2.30 §6.13).
    function testFuzz_vestedIsMonotone(
        uint256 amountSeed,
        uint256 countSeed,
        uint256 intervalSeed,
        uint256 firstSeed,
        uint256 t1Seed,
        uint256 t2Seed
    ) public {
        (uint32 firstAfter, uint32 interval, uint16 count) = _schedule(countSeed, intervalSeed, firstSeed);
        uint256 amount = bound(amountSeed, count, type(uint128).max);
        vm.prank(ALICE);
        uint256 id = vault.lock(address(token), amount, BOB, firstAfter, interval, count);

        uint256 t1 = bound(t1Seed, block.timestamp, block.timestamp + 4_000 days);
        uint256 t2 = bound(t2Seed, t1, block.timestamp + 4_000 days);
        assertLe(vault.vestedAt(id, t1), vault.vestedAt(id, t2), "vested never decreases");
        assertLe(vault.vestedAt(id, t2), amount, "vested never exceeds amount");
    }

    /// @dev Any release pattern pays exactly `amount` in total, every payment to the beneficiary, and `released`
    ///      never outruns `vested` (V-3 shape, single lock).
    ///         Cites R-VV-4, R-VV-5 (spec v2.30 §6.13).
    function testFuzz_releaseSequencePaysExactlyTheAmount(
        uint256 amountSeed,
        uint256 countSeed,
        uint256 intervalSeed,
        uint256 firstSeed,
        uint256[8] memory hops
    ) public {
        (uint32 firstAfter, uint32 interval, uint16 count) = _schedule(countSeed, intervalSeed, firstSeed);
        uint256 amount = bound(amountSeed, count, 1e30);
        vm.prank(ALICE);
        uint256 id = vault.lock(address(token), amount, BOB, firstAfter, interval, count);

        uint256 paidTotal;
        for (uint256 i; i < hops.length; ++i) {
            vm.warp(block.timestamp + bound(hops[i], 0, 400 days));
            uint256 want = vault.releasable(id);
            assertEq(want, vault.vestedAt(id, block.timestamp) - vault.getLock(id).released);
            if (want == 0) {
                vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.NothingToRelease.selector, id));
                vault.release(id);
            } else {
                assertEq(vault.release(id), want);
                paidTotal += want;
            }
            assertEq(token.balanceOf(BOB), paidTotal, "every payment reached the beneficiary");
            assertLe(vault.getLock(id).released, amount);
        }
        // Then far past the end: whatever is left arrives; the total is exactly the amount.
        vm.warp(block.timestamp + 4_000 days);
        uint256 rest = vault.releasable(id);
        if (rest != 0) paidTotal += vault.release(id);
        assertEq(paidTotal, amount, "the sum of all releases is exactly the amount");
        assertEq(vault.lockedTotal(address(token)), 0);
        assertEq(uint256(vault.getLock(id).released), amount);
    }

    /// @notice Cites R-VV-3 (spec v2.30 §6.13).
    function testFuzz_checkScheduleAcceptsExactlyTheLimits(uint256 firstSeed, uint256 intervalSeed, uint256 countSeed)
        public
        view
    {
        // Any schedule the generator builds is accepted; the unit suite covers each refusal edge.
        (uint32 firstAfter, uint32 interval, uint16 count) = _schedule(countSeed, intervalSeed, firstSeed);
        vault.checkSchedule(firstAfter, interval, count);
    }
}
