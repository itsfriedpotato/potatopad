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
///         v2.24 §0.16 (IA2-003, IA-R2) adds a second INTENDED difference, D-DIV-4: V6 tokens transferred out of the
///         PoolManager (here `POOL`) earn nothing on accruals in their own transaction. Every other D-DIV test ends each
///         transaction with `v6.endTx()` where Portal 8's sequence spans transactions, and stays exact: across
///         transactions the two ledgers are identical.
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
        assertEq(v6.inflowTotal(), 0, string.concat(where, ": no inflow between transactions"));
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
    ///         IA-R2: each step is its own transaction (`v6.endTx()`), as on chain; buys from `POOL` are V6 inflow inside
    ///         their step and nothing after it, so the ledgers stay identical.
    function testFuzz_DDIV1_sameLedgerEveryStep(uint256 seed) public {
        _assertSame("start");
        for (uint256 step; step < 96; ++step) {
            _step(seed, step);
            v6.endTx();
            _assertSame(vm.toString(step));
        }
    }

    /// @dev One random D-DIV-1 step on both ledgers (no transaction end).
    function _step(uint256 seed, uint256 step) internal {
        {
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
        }
    }

    /// @notice D-DIV-1 on a launch-transaction exclusion of an address that already holds (`exclude` with a balance:
    ///         checkpoint, retire, shrink), followed by accruals and its claim: the same on both ledgers.
    function test_DDIV1_excludeWithBalance() public {
        v5.transfer(POOL, holders[0], 1e24);
        v6.transfer(POOL, holders[0], 1e24);
        v5.transfer(POOL, holders[1], 3e24 + 7);
        v6.transfer(POOL, holders[1], 3e24 + 7);
        v6.endTx(); // the buys' transaction ends (IA-R2)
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
            v6.endTx(); // the buy's transaction ends (IA-R2)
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

    // ================================================================ D-DIV-4 (intended difference, IA2-003)
    address constant X = address(0xDA4CE); // an eligible bystander used only to retire Portal 8's carry

    /// @notice D-DIV-4 (v2.24 §0.16, IA2-003): inside ONE transaction, tokens taken out of the PoolManager earn nothing
    ///         on that transaction's accruals. A buy of `y` then an accrual: Portal 8 credits the buyer `y / (S + y)`
    ///         of it; V6 credits the buyer nothing and the other holders exactly `q / S`, and from the next transaction
    ///         on the buyer's whole balance earns, exactly as in Portal 8.
    function test_DDIV4_poolInflowEarnsNothingInItsTransaction() public {
        v5.transfer(POOL, holders[1], 3e24);
        v6.transfer(POOL, holders[1], 3e24);
        v6.endTx();
        _assertSame("one holder");
        // One transaction: holders[0] buys 1e24, then a swap accrues 1e12.
        v5.transfer(POOL, holders[0], 1e24);
        v6.transfer(POOL, holders[0], 1e24);
        assertEq(v6.inflowOf(holders[0]), 1e24, "the buy is inflow for the rest of its transaction");
        assertEq(v6.inflowTotal(), 1e24);
        v5.accrue(1e12);
        v6.accrue(1e12);
        assertApproxEqAbs(v5.pendingOf(holders[0]), 1e12 / 4, 1, "Portal 8: the same-transaction buyer earns its share");
        assertEq(v6.pendingOf(holders[0]), 0, "V6: nothing in its own transaction");
        assertApproxEqAbs(v6.pendingOf(holders[1]), 1e12, 1, "V6: the holder of record gets the whole slice");
        v6.endTx();
        assertEq(v6.pendingOf(holders[0]), 0, "still nothing after the transaction ends: nothing was owed");
        assertApproxEqAbs(v6.pendingOf(holders[1]), 1e12, 1);
        // Next transaction: both earn pro rata, exactly as Portal 8 from here on.
        uint256 a5 = v5.pendingOf(holders[0]);
        uint256 b5 = v5.pendingOf(holders[1]);
        v5.accrue(4e12);
        v6.accrue(4e12);
        assertApproxEqAbs(v5.pendingOf(holders[0]) - a5, 1e12, 2);
        assertApproxEqAbs(v6.pendingOf(holders[0]), 1e12, 2, "V6: the full balance earns from the next transaction");
        assertApproxEqAbs(v5.pendingOf(holders[1]) - b5, 3e12, 2);
        assertApproxEqAbs(v6.pendingOf(holders[1]), 1e12 + 3e12, 2);
    }

    /// @notice D-DIV-4 with TWO accounts holding inflow across one accrual (each must be re-checkpointed after it, so
    ///         the transient list must keep both): V6 equals Portal 8 with the accrual first and both buys after.
    function testFuzz_DDIV4_twoInflowHoldersOneAccrual(uint256 y1, uint256 y2, uint256 q) public {
        v5.transfer(POOL, holders[2], 2e24);
        v6.transfer(POOL, holders[2], 2e24);
        v6.endTx();
        y1 = bound(y1, 1, 1e25);
        y2 = bound(y2, 1, 1e25);
        q = bound(q, 1, 1e30);
        v6.transfer(POOL, holders[0], y1);
        v6.transfer(POOL, holders[1], y2);
        uint256 r6 = v6.accrue(q);
        v6.endTx();
        v5.transfer(POOL, X, y1 + y2);
        v5.transfer(X, POOL, y1 + y2);
        uint256 r5 = v5.accrue(q);
        v5.transfer(POOL, holders[0], y1);
        v5.transfer(POOL, holders[1], y2);
        assertEq(r6, r5);
        for (uint256 i; i < N; ++i) {
            (uint256 raw5, uint256 f5) = v5.pendingFull(holders[i]);
            (uint256 raw6, uint256 f6) = v6.pendingFull(holders[i]);
            assertEq(raw6, raw5, "pending raw");
            assertEq(f6, f5, "pending fraction");
        }
        assertEq(v6.rawLiability(), v5.rawLiability());
        assertEq(v6.inflowOf(holders[0]) + v6.inflowOf(holders[1]) + v6.inflowTotal(), 0, "all cleared");
    }

    /// @notice D-DIV-4, fuzzed: after a random history of whole transactions (identical on both ledgers), one
    ///         transaction either (a) buys `y` for holder A, accrues `q`, relays up to `y` of it to holder B, accrues
    ///         `q2`; or (b) flash-takes `y` to A, accrues `q`, and returns `y` to the pool. V6 then equals Portal 8 run
    ///         with the transaction's accruals FIRST and its pool flows after (Portal 8's carry retired up front by a
    ///         bystander's round trip, as V6's take retires it): every holder's pending (raw and scaled fraction), the
    ///         accumulator, rawLiability, accepted / reclassified / withdrawn totals and the eligible supply are equal,
    ///         and the carry is conserved (`active + retired` equal; only where it sits differs).
    function testFuzz_DDIV4_inflowIsTheTransactionsAccrualsFirst(
        uint256 seed,
        uint8 prefix,
        uint256 y,
        uint256 q,
        uint256 q2,
        uint256 relay,
        bool flash
    ) public {
        for (uint256 step; step < prefix % 24; ++step) {
            _step(seed, step);
            v6.endTx();
        }
        _assertSame("history");
        address a = holders[0];
        address b = holders[1];
        y = bound(y, 1, v5.balanceOf(POOL) / 10);
        q = bound(q, 0, 1e30);
        q2 = bound(q2, 0, 1e30);
        relay = bound(relay, 0, y);

        // V6: the transaction as it happens.
        v6.transfer(POOL, a, y);
        uint256 r6 = v6.accrue(q);
        if (flash) {
            v6.transfer(a, POOL, y);
            assertEq(v6.inflowTotal(), 0, "the returned loan took its inflow back with it");
        } else {
            v6.transfer(a, b, relay);
            assertEq(v6.inflowOf(b), relay, "a relay moves the inflow first");
            assertEq(v6.inflowOf(a), y - relay);
            r6 += v6.accrue(q2);
        }
        v6.endTx();

        // Portal 8: the bystander's round trip retires the carry, then the accruals, then the pool flows.
        v5.transfer(POOL, X, y);
        v5.transfer(X, POOL, y);
        uint256 r5 = v5.accrue(q);
        if (!flash) {
            r5 += v5.accrue(q2);
            v5.transfer(POOL, a, y);
            v5.transfer(a, b, relay);
        }
        assertEq(r6, r5, "the same reclassification");

        for (uint256 i; i < N; ++i) {
            (uint256 raw5, uint256 f5) = v5.pendingFull(holders[i]);
            (uint256 raw6, uint256 f6) = v6.pendingFull(holders[i]);
            assertEq(raw6, raw5, "pending raw");
            assertEq(f6, f5, "pending fraction");
            assertEq(v6.balanceOf(holders[i]), v5.balanceOf(holders[i]), "balances");
        }
        assertEq(v6.rawLiability(), v5.rawLiability(), "rawLiability");
        (uint256 acc5, uint256 rec5, uint256 wd5,, uint256 cum5) = v5.totals();
        (uint256 acc6, uint256 rec6, uint256 wd6,, uint256 cum6) = v6.totals();
        assertEq(acc6, acc5, "accepted");
        assertEq(rec6, rec5, "reclassified");
        assertEq(wd6, wd5, "withdrawn");
        assertEq(cum6, cum5, "accumulator");
        assertEq(v6.eligibleSupply(), v5.eligibleSupply(), "eligible supply");
        (uint256 act5, uint256 ret5) = v5.carryScaled();
        (uint256 act6, uint256 ret6) = v6.carryScaled();
        assertEq(act6 + ret6, act5 + ret5, "carry conserved");
        assertEq(v6.inflowTotal(), 0);
    }
}
