// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {ArgusV5RewardAccounting} from "./v5/ArgusV5RewardAccounting.sol";
import {P8DiffLedgerV5, P8DiffLedgerV6} from "./P8DiffLedgerHarness.sol";

/// @notice R16b, DIFFERENTIAL_PLAN §3 (dividend ledger), no fork: Portal 8's `ArgusV5RewardAccounting` (the
///         byte-matched source at 0.8.26, test/p8diff/v5/) against V6's `ArgusV6RewardAccounting`, through
///         `P8DiffLedgerV5` / `P8DiffLedgerV6` (identical token logic). The plan measured the libraries identical with
///         comments stripped except V6's overflow reclassification (R-HOOK-6 v2.10, ESCROW-05); these tests prove it by
///         execution. The compiler bump (0.8.24 -> 0.8.26) is checked against the deployed tokens by D-DIV-3
///         (`fork/P8DiffLedgerFork.t.sol`).
contract P8DiffLedgerTest is Test {
    uint256 constant MAX_LIFETIME = type(uint112).max;
    address constant POOL = address(0x9001); // excluded, holds the supply (the Portal / PoolManager role)
    address constant SIDE = address(0x9002); // a second excluded address that receives and sends
    uint256 constant N = 5;

    P8DiffLedgerV5 v5;
    P8DiffLedgerV6 v6;
    address[N] holders;

    function setUp() public {
        address[] memory ex = new address[](2);
        ex[0] = POOL;
        ex[1] = SIDE;
        v5 = new P8DiffLedgerV5(ex);
        v6 = new P8DiffLedgerV6(ex);
        for (uint256 i; i < N; ++i) {
            // casting is safe: i < 5.
            // forge-lint: disable-next-line(unsafe-typecast)
            holders[i] = address(uint160(0xA11CE0 + i));
        }
        v5.transfer(address(0), POOL, 1e27); // the whole supply minted to an excluded address (both tokens' shape)
        v6.transfer(address(0), POOL, 1e27);
    }

    // ================================================================ equality
    function _assertSame(string memory where) internal view {
        for (uint256 i; i < N; ++i) {
            (uint256 r5, uint256 f5) = v5.pendingFull(holders[i]);
            (uint256 r6, uint256 f6) = v6.pendingFull(holders[i]);
            assertEq(r6, r5, string.concat(where, ": pending raw"));
            assertEq(f6, f5, string.concat(where, ": pending fraction"));
            assertEq(v6.balanceOf(holders[i]), v5.balanceOf(holders[i]));
        }
        assertEq(v6.pendingOf(SIDE), v5.pendingOf(SIDE), string.concat(where, ": excluded pending"));
        assertEq(v6.rawLiability(), v5.rawLiability(), string.concat(where, ": rawLiability"));
        (uint256 a5, uint256 t5) = v5.carryScaled();
        (uint256 a6, uint256 t6) = v6.carryScaled();
        assertEq(a6, a5, string.concat(where, ": active carry"));
        assertEq(t6, t5, string.concat(where, ": retired carry"));
        (uint256 acc5, uint256 rec5, uint256 wd5,, uint256 cum5) = v5.totals();
        (uint256 acc6, uint256 rec6, uint256 wd6, uint256 ov6, uint256 cum6) = v6.totals();
        assertEq(acc6, acc5, string.concat(where, ": accepted"));
        assertEq(rec6, rec5, string.concat(where, ": reclassified"));
        assertEq(wd6, wd5, string.concat(where, ": withdrawn"));
        assertEq(cum6, cum5, string.concat(where, ": accumulator"));
        assertEq(ov6, 0, string.concat(where, ": no overflow below the bound"));
        assertEq(v6.eligibleSupply(), v5.eligibleSupply());
    }

    // ================================================================ D-DIV-1 (exact, stateful)
    /// @notice D-DIV-1: one random sequence drives both ledgers - accruals (dust to large, including while nobody is
    ///         eligible), buys from the excluded pool, sells back to it, holder-to-holder transfers, an excluded side
    ///         address receiving and sending (each a cohort change), and claims. After EVERY step: equal pending (raw
    ///         and scaled fraction) for every holder, equal excluded pending, rawLiability, active and retired carry,
    ///         accepted / reclassified / withdrawn totals, accumulator and eligible supply; equal return values. Total
    ///         accrual stays below Portal 8's lifetime bound (2^112 - 1): 96 steps of at most 1e30.
    function testFuzz_DDIV1_sameLedgerEveryStep(uint256 seed) public {
        _assertSame("start");
        for (uint256 step; step < 96; ++step) {
            uint256 r = uint256(keccak256(abi.encode(seed, step)));
            uint256 op = r % 7;
            address a = holders[(r >> 8) % N];
            address b = holders[(r >> 16) % N];
            uint256 x = r >> 24;
            if (op == 0 || op == 6) {
                // accrual: dust (carry), mid, or large
                uint256 kind = x % 3;
                uint256 amt = kind == 0 ? x % 1_000 : kind == 1 ? x % 1e12 : x % 1e30;
                assertEq(v6.accrue(amt), v5.accrue(amt), "accrue return");
            } else if (op == 1) {
                uint256 amt = x % (v5.balanceOf(POOL) / 10 + 1);
                v5.transfer(POOL, a, amt);
                v6.transfer(POOL, a, amt);
            } else if (op == 2) {
                uint256 amt = x % (v5.balanceOf(a) + 1);
                v5.transfer(a, POOL, amt);
                v6.transfer(a, POOL, amt);
            } else if (op == 3) {
                uint256 amt = x % (v5.balanceOf(a) + 1);
                v5.transfer(a, b, amt);
                v6.transfer(a, b, amt);
            } else if (op == 4) {
                assertEq(v6.consume(a), v5.consume(a), "consume return");
            } else {
                // the excluded side address: in from a holder, out to another holder
                uint256 amt = x % (v5.balanceOf(a) + 1);
                v5.transfer(a, SIDE, amt);
                v6.transfer(a, SIDE, amt);
                uint256 back = (x >> 8) % (v5.balanceOf(SIDE) + 1);
                v5.transfer(SIDE, b, back);
                v6.transfer(SIDE, b, back);
            }
            _assertSame(vm.toString(step));
        }
    }

    /// @notice D-DIV-1 on a launch-transaction exclusion of an address that already holds (`exclude` with a balance:
    ///         checkpoint, retire, shrink), followed by accruals and its claim: the same on both ledgers.
    function test_DDIV1_excludeWithBalance() public {
        v5.transfer(POOL, holders[0], 1e24);
        v6.transfer(POOL, holders[0], 1e24);
        v5.transfer(POOL, holders[1], 3e24 + 7);
        v6.transfer(POOL, holders[1], 3e24 + 7);
        assertEq(v6.accrue(1e12 + 3), v5.accrue(1e12 + 3));
        v5.exclude(holders[1]);
        v6.exclude(holders[1]);
        assertEq(v6.accrue(999_999), v5.accrue(999_999));
        _assertSame("after exclude");
        assertEq(v6.consume(holders[1]), v5.consume(holders[1]), "the excluded holder keeps what it had earned");
        _assertSame("after its claim");
    }

    // ================================================================ D-DIV-2 (intended difference)
    /// @notice D-DIV-2: past the lifetime bound Portal 8 reverts `LifetimeRewardBound` and V6 reclassifies (R-HOOK-6
    ///         v2.10, ESCROW-05), and NOTHING else differs: V6 after `accrue(q)` with `q > room` is exactly Portal 8
    ///         after `accrue(room)` (every field), plus `overflowReclassifiedRaw == q - room` and a return value larger
    ///         by exactly `q - room`.
    function testFuzz_DDIV2_overflowReclassifiedNotReverted(uint256 room, uint256 excess, uint256 bal, bool nobody)
        public
    {
        room = bound(room, 0, 1e24);
        excess = bound(excess, 1, 1e30);
        if (!nobody) {
            bal = bound(bal, 1, 1e27);
            v5.transfer(POOL, holders[0], bal);
            v6.transfer(POOL, holders[0], bal);
        }
        // Fill the ledger to `room` below the bound, identically.
        uint256 fill = MAX_LIFETIME - room;
        assertEq(v6.accrue(fill), v5.accrue(fill));
        _assertSame("filled");
        uint256 q = room + excess;
        vm.expectRevert(ArgusV5RewardAccounting.LifetimeRewardBound.selector);
        v5.accrue(q);
        uint256 got6 = v6.accrue(q);
        uint256 got5 = v5.accrue(room); // what V6 accepted
        assertEq(got6, got5 + excess, "V6 returns Portal 8's reclassification plus exactly the excess");
        (,,, uint256 ov6,) = v6.totals();
        assertEq(ov6, excess, "overflowReclassifiedRaw == the excess");
        // Everything else is Portal 8's state after accepting `room`.
        (uint256 acc5, uint256 rec5, uint256 wd5,, uint256 cum5) = v5.totals();
        (uint256 acc6, uint256 rec6, uint256 wd6,, uint256 cum6) = v6.totals();
        assertEq(acc6, acc5);
        assertEq(acc6, MAX_LIFETIME, "the ledger is full");
        assertEq(rec6, rec5);
        assertEq(wd6, wd5);
        assertEq(cum6, cum5);
        assertEq(v6.rawLiability(), v5.rawLiability());
        (uint256 r5, uint256 f5) = v5.pendingFull(holders[0]);
        (uint256 r6, uint256 f6) = v6.pendingFull(holders[0]);
        assertEq(r6, r5);
        assertEq(f6, f5);
        // A further accrual: Portal 8 still reverts; V6 reclassifies all of it, and the rest is unchanged.
        vm.expectRevert(ArgusV5RewardAccounting.LifetimeRewardBound.selector);
        v5.accrue(1);
        assertEq(v6.accrue(1), 1);
        (,,, ov6,) = v6.totals();
        assertEq(ov6, excess + 1);
    }
}
