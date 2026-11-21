// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {StdInvariant} from "forge-std/StdInvariant.sol";
import {Test} from "forge-std/Test.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ArgusMigration} from "../../src/ArgusMigration.sol";
import {MockERC20} from "../mocks/MockERC20.sol";
import {MockSourcePool, MockPoolManager, MockPortal} from "../mocks/MockSwapVenues.sol";
import {MerkleHelper} from "../utils/MerkleHelper.sol";
import {MigrationHandler} from "./MigrationHandler.sol";

/// @notice The invariants of PRD section 2.4 (v2.2: items 1 to 9, 3/7/8 restated for HH5, and HH5-a/b/c). Each test contract is one token configuration; forge runs
///         each invariant_ function as its own campaign of runs x depth handler calls (foundry.toml).
abstract contract InvariantBase is StdInvariant, Test {
    address internal constant DEAD = 0x000000000000000000000000000000000000dEaD;

    ArgusMigration internal mig;
    MockERC20 internal oldT;
    MockERC20 internal newT;
    MockERC20 internal foreignT;
    MockERC20 internal usdc;
    MockSourcePool internal pool;
    MigrationHandler internal handler;
    address internal owner = makeAddr("owner");
    address internal safe = makeAddr("safe");

    function _config()
        internal
        pure
        virtual
        returns (uint8 oldDecimals, uint8 newDecimals, uint256 oldFeeBps, uint256 rateMin, uint256 rateMax);

    function setUp() public {
        (uint8 oldDecimals, uint8 newDecimals, uint256 oldFeeBps, uint256 rateMin, uint256 rateMax) = _config();
        oldT = new MockERC20(oldDecimals, oldFeeBps);
        newT = new MockERC20(newDecimals, 0);
        foreignT = new MockERC20(18, 0);
        usdc = new MockERC20(6, 0);
        // 1 whole old token sells for 0.001 USDC, and 1 net USDC buys 1,000 whole new tokens, at every decimals pair.
        pool = new MockSourcePool(address(oldT), address(usdc), 1e18 * 1e3 / 10 ** uint256(oldDecimals));
        MockPoolManager pm = new MockPoolManager(100, 1e18 * 1e3 * 10 ** uint256(newDecimals) / 1e6);
        MockPortal portal = new MockPortal(address(pm));
        portal.setLaunch(address(newT), address(usdc), address(0x28EC));
        mig = new ArgusMigration(address(oldT), address(usdc), address(pool), address(portal), owner, 14 days, 90 days, 2_500, 30 days);
        oldT.watch(address(mig));
        newT.watch(address(mig));

        uint256 unit = 10 ** uint256(oldDecimals);
        address[] memory actors = new address[](8);
        uint256[] memory snaps = new uint256[](8);
        bytes32[] memory leaves = new bytes32[](8);
        for (uint256 i; i < 8; i++) {
            actors[i] = makeAddr(string.concat("actor", vm.toString(i)));
            // Uneven balances, from dust-scale to whale. Some of the population must be able to overshoot.
            snaps[i] = (i + 1) ** 4 * unit * 100 + i;
            leaves[i] = MerkleHelper.leaf(actors[i], snaps[i]);
        }

        handler = new MigrationHandler(MigrationHandler.Setup(mig, oldT, newT, foreignT, usdc, pool, owner, safe, rateMin, rateMax), actors, snaps);
        for (uint256 i; i < 8; i++) {
            oldT.mint(actors[i], snaps[i] * 4);
            vm.prank(actors[i]);
            oldT.approve(address(mig), type(uint256).max);
        }
        vm.prank(owner);
        mig.openDeposits(MerkleHelper.root(leaves), 1, "ipfs://invariant");

        targetContract(address(handler));
        // Sender is irrelevant to the handler, which pranks; a fixed sender stops pointless discards.
        targetSender(makeAddr("driver"));
    }

    /// Invariant 1. While Open, the old-token balance covers every deposit.
    function invariant_1_openBalanceCoversDeposits() public view {
        if (mig.phase() == ArgusMigration.Phase.Open) {
            assertGe(oldT.balanceOf(address(mig)), mig.totalDeposited());
        }
    }

    /// Invariant 2. While Cancelled, the old-token balance covers every unrefunded deposit. The sum is
    /// recomputed from the per-actor ledger, not read back from the contract's own counter.
    function invariant_2_cancelledBalanceCoversUnrefunded() public view {
        if (mig.phase() != ArgusMigration.Phase.Cancelled) return;
        uint256 unrefunded;
        for (uint256 i; i < handler.actorCount(); i++) {
            address a = handler.actors(i);
            if (!mig.refunded(a)) unrefunded += mig.deposited(a);
        }
        assertGe(oldT.balanceOf(address(mig)), unrefunded);
    }

    /// Invariant 3. While Claiming, the new-token balance covers `outstanding` plus the remaining late reserve, for every sequence
    /// including late claims (HH5). The on-time share is also checked against an independent recomputation of what is really owed.
    function invariant_3_claimingBalanceCoversOutstanding() public view {
        if (mig.phase() != ArgusMigration.Phase.Claiming) return;
        uint256 balance = newT.balanceOf(address(mig));
        assertGe(balance, mig.outstanding() + mig.lateReserve());
        uint256 owedNow;
        for (uint256 i; i < handler.actorCount(); i++) {
            address a = handler.actors(i);
            if (!mig.claimed(a)) owedNow += Math.mulDiv(mig.deposited(a), mig.rateWad(), 1e18);
        }
        assertGe(mig.outstanding(), owedNow, "reserve must never fall below the real unpaid sum");
    }

    /// Invariant 4. For every address, deposited + lateDeposited stays within its snapshot balance. Checked on the
    /// contract's counters and on what the token says really arrived, and the two must agree: a counter that
    /// forgets earlier deposits would otherwise pass this by under-reporting them.
    function invariant_4_perAddressWithinSnapshot() public view {
        for (uint256 i; i < handler.actorCount(); i++) {
            address a = handler.actors(i);
            assertLe(mig.deposited(a) + mig.lateDeposited(a), handler.snapshotBalance(a));
            assertLe(handler.ghostDepositCredited(a) + handler.ghostLateCredited(a), handler.snapshotBalance(a));
            assertEq(mig.deposited(a), handler.ghostDepositCredited(a));
            assertEq(mig.lateDeposited(a), handler.ghostLateCredited(a));
        }
    }

    /// Invariant 5. Sum of on-time claims is at most totalDeposited x rate; each address is paid at most once,
    /// and the amount it got is exactly its floor.
    function invariant_5_onTimeClaimsBoundedAndOnce() public view {
        uint256 rate = mig.rateWad();
        uint256 sumFromActors;
        for (uint256 i; i < handler.actorCount(); i++) {
            address a = handler.actors(i);
            assertLe(handler.ghostClaimCount(a), 1);
            assertLe(handler.ghostRefundCount(a), 1);
            if (handler.ghostClaimCount(a) == 1) {
                assertEq(handler.ghostClaimPaid(a), Math.mulDiv(mig.deposited(a), rate, 1e18));
                assertTrue(mig.claimed(a));
            }
            sumFromActors += handler.ghostClaimPaid(a);
        }
        assertEq(sumFromActors, mig.totalClaimed());
        assertEq(sumFromActors, handler.ghostSumClaims());
        assertLe(sumFromActors, Math.mulDiv(mig.totalDeposited(), rate, 1e18));
    }

    /// Invariant 6. In every state, every address that ever received old or new tokens from the contract is on
    /// the PRD's list and got no more than its path pays. The token records outgoing transfers itself, so this
    /// sees any path out, including one no handler function meant to take.
    function invariant_6_noUnauthorisedExit() public view {
        for (uint256 i; i < oldT.recipientCount(); i++) {
            address r = oldT.recipients(i);
            uint256 got = oldT.grossFromWatched(r);
            if (r == safe) assertEq(got, handler.ghostWithdrawn());
            else if (r == DEAD) assertEq(got, handler.ghostBurnedOld() + handler.ghostLateToDead(), "dEaD: the burn and every late claim");
            else {
                assertGt(handler.snapshotBalance(r), 0, "old token went to an address outside the snapshot");
                assertEq(got, handler.ghostRefundPaid(r));
            }
        }
        assertEq(oldT.grossFromWatched(owner), 0, "owner reaches old tokens only through `to` of withdrawDeposits");

        for (uint256 i; i < newT.recipientCount(); i++) {
            address r = newT.recipients(i);
            uint256 got = newT.grossFromWatched(r);
            if (r == DEAD) assertEq(got, handler.ghostBurnedNew());
            else {
                assertGt(handler.snapshotBalance(r), 0, "new token went to an address outside the snapshot");
                assertEq(got, handler.ghostClaimPaid(r) + handler.ghostLatePaid(r));
            }
        }
        assertEq(newT.grossFromWatched(owner), 0, "owner never takes new tokens back");
        assertEq(newT.grossFromWatched(safe), 0, "owner never takes new tokens back");
    }

    /// Invariant 7. While Claiming, the new-token balance covers outstanding, the remaining reserve and every penalty held, and the
    /// balance is exactly what went in less what was paid out, so a penalty can't quietly leave.
    function invariant_7_claimingBalanceCoversOutstandingAndPenalty() public view {
        if (mig.phase() != ArgusMigration.Phase.Claiming) return;
        uint256 balance = newT.balanceOf(address(mig));
        assertGe(balance, mig.outstanding() + mig.lateReserve() + mig.totalPenaltyHeld());
        uint256 paidOut = handler.ghostSumClaims();
        for (uint256 i; i < handler.actorCount(); i++) {
            paidOut += handler.ghostLatePaid(handler.actors(i));
        }
        assertEq(balance + paidOut, mig.newTokenDeposited() + handler.ghostNewDonations(), "conservation");
        assertEq(mig.totalPenaltyHeld(), handler.ghostPenalty(), "the counter is what really stayed");
    }

    /// Invariant 8. After every late claim the contract holds no more quote and no more old tokens than before, and its reserve
    /// draw is exactly payout plus penalty = floor(credited * rate). The per-call check is in the handler. USDC moves only by
    /// rescue (HH5).
    function invariant_8_lateClaimsLeaveNothingBehind() public view {
        assertEq(handler.ghostInvariant8Violations(), 0);
        assertEq(usdc.balanceOf(address(mig)), handler.ghostQuoteDonations() - handler.ghostQuoteRescued());
    }

    /// HH5-a. On-time claimed + owed is exactly floor(D * rate) while Claiming, and never more.
    function invariant_HH5_onTimeRingFence() public view {
        if (mig.phase() != ArgusMigration.Phase.Claiming) return;
        uint256 dRate = Math.mulDiv(mig.totalDeposited(), mig.rateWad(), 1e18);
        assertEq(mig.totalClaimed() + mig.outstanding(), dRate);
    }

    /// HH5-b. Late paid + penalty + the remaining reserve is exactly floor(L * rate) while Claiming: late claims never draw more.
    function invariant_HH5_lateRingFence() public view {
        if (mig.phase() != ArgusMigration.Phase.Claiming) return;
        uint256 lRate = Math.mulDiv(mig.lateTotal(), mig.rateWad(), 1e18);
        assertEq(mig.lateReserveInitial(), lRate);
        assertEq(mig.totalLatePaid() + mig.totalPenaltyHeld() + mig.lateReserve(), lRate);
        assertEq(handler.ghostLateGross(), mig.totalLatePaid() + mig.totalPenaltyHeld());
    }

    /// HH5-c. No honest late claim (inside its limit) was ever refused for want of reserve, whatever roots were added after launch.
    function invariant_HH5_reserveNeverShort() public view {
        assertEq(handler.ghostReserveShortfalls(), 0);
        ArgusMigration.Phase p = mig.phase();
        if (p == ArgusMigration.Phase.Claiming || p == ArgusMigration.Phase.Burned) assertLe(mig.totalLateDeposited(), mig.lateTotal());
    }

    /// Invariant 9. Burned leaves zero balances of the old and new tokens. Only a direct send after the burn can change that.
    function invariant_9_burnedLeavesNothing() public view {
        if (mig.phase() == ArgusMigration.Phase.Burned) {
            assertEq(oldT.balanceOf(address(mig)), handler.ghostAfterBurnOldDonations());
            assertEq(newT.balanceOf(address(mig)), handler.ghostAfterBurnNewDonations());
            assertEq(mig.totalPenaltyHeld(), 0);
            assertEq(mig.lateReserve(), 0);
        }
    }
}

/// Plain 18-decimal pair.
contract Invariant18to18 is InvariantBase {
    function _config() internal pure override returns (uint8, uint8, uint256, uint256, uint256) {
        return (18, 18, 0, 1e15, 5e18);
    }
}

/// 8-decimal old, 18-decimal new: the rate carries a 1e10 scale.
contract Invariant8to18 is InvariantBase {
    function _config() internal pure override returns (uint8, uint8, uint256, uint256, uint256) {
        return (8, 18, 0, 1e25, 5e28);
    }
}

/// 1% fee-on-transfer 18-decimal old, 6-decimal new: credits are balance deltas and the rate is below one wei
/// per wei of old.
contract InvariantFeeOnTransfer18to6 is InvariantBase {
    function _config() internal pure override returns (uint8, uint8, uint256, uint256, uint256) {
        return (18, 6, 100, 1e3, 5e6);
    }
}
