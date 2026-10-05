// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {FullMath} from "v4-core/libraries/FullMath.sol";

/// @title ArgusV6RewardAccounting - the per-swap dividend ledger (PRD R-TOK-3, R-HOOK-6; "as Portal 8")
/// @notice Full-precision cumulative quote-reward accounting for an immutable 1B launch token: O(1) per accrual,
///         per transfer and per claim. Every accepted quote-wei, scaled by 2**128, lands in exactly one of three places:
///         the accumulator (times the supply of the cohort that earned it), the active carry (always less than one
///         quote-wei once descaled), or the reclassified total. Carry is retired before every eligible-cohort change.
/// @dev A port of Portal 8's `ArgusV5RewardAccounting` (byte-matched baseline, portal8-baseline/ArgusV5RewardedToken,
///      itself a verbatim port of Coinbarrel's `AdvancedV5RewardAccounting`). Bodies are kept, with ONE deliberate
///      change required by PRD v2.10 R-HOOK-6 (ESCROW-05):
///
///      ACCRUAL SATURATES, IT NEVER REVERTS. Portal 8 reverted `LifetimeRewardBound` when an accrual would take
///      `totalAcceptedRaw` past `MAX_LIFETIME_QUOTE`. A revert there reverts the SWAP (the hook calls accrual inside
///      it), so a launch at the bound could never trade again. Here the part that fits is accepted and the rest is
///      returned as reclassified and counted in `overflowReclassifiedRaw`. The overflow is NOT accepted, so it stays
///      outside the raw ledger (`rawLiability` = accepted - reclassified-within-accepted - withdrawn is unchanged);
///      the token reports the sum of both reclassified terms as `totalReclassifiedRaw()` (R-TOK-3, ESCROW-01).
///
///      Also unchanged from Portal 8: `setEligibleSupplyBounded` is not ported; the eligible supply is bounded by
///      `MAX_ELIGIBLE_SUPPLY` = 1e27 = exactly one billion 18-decimal tokens, the fixed supply of every launch, so
///      `setEligibleSupply` can never revert for an Argus V6 token. Bounds: `quote <= 2**112` lifetime and
///      `SCALE = 2**128` keep every accrual product under 2**240; `pending` uses FullMath because a once-tiny cohort can
///      push the accumulator delta toward 2**240 (Portal 8's own analysis). FullMath here is v4-core's (Uniswap's
///      `mulDiv`, the same algorithm Portal 8 vendored).
///
///      SECOND DELIBERATE CHANGE (v2.24 §0.16, IA2-003): PoolManager inflow earns nothing in its own transaction.
///      Inside a v4 unlock anyone can `take` launch tokens from the PoolManager for free and return them before the
///      unlock ends, and the hook accrues each swap's dividend slice inside that unlock (`afterSwap`). Portal 8 counted
///      such a flash-held balance at once, so a trader kept up to `Y / (S + Y)` of its own trade's slice. Here every
///      launch token transferred OUT of the PoolManager is "inflow" for the rest of the transaction, tracked in
///      transient storage per account and in total:
///        - an accrual divides by `eligibleSupply - inflowTotal`;
///        - every checkpoint and every settle uses `balance - inflow` (the account's EARNING balance);
///        - a transfer moves the sender's inflow with the tokens first (a relay through other accounts stays inflow);
///        - inflow leaving the eligible cohort (back to the PoolManager, to any excluded address, or by `markPool`)
///          leaves the total;
///        - it is all gone when the transaction ends (EIP-1153).
///      IA-R2b extended it to the pools flagged by `markPool`; IA-F2 (V-A-01) to EVERY excluded sender (deny-by-default:
///      `fromExcluded`). Any excluded address that pays out within a transaction (the PositionManager's permissionless
///      `SWEEP` did) would otherwise launder a loan out of the inflow; the ledger arithmetic below does not depend on
///      which excluded address sent the tokens (an excluded-to-eligible transfer raises the eligible supply and the
///      inflow total by the same value, so the total stays within the supply).
///      Exactness at the transaction end: an account's earning balance rises from `balance - inflow` to `balance` when
///      the transient slots clear, with no code running. That is exact only if the account was checkpointed AFTER the
///      last accrual of the transaction. So every account that receives inflow is appended to a transient list (IA-F2,
///      V-A-03: at most once per transaction, by a transient "listed" marker), and
///      `accrue` re-checkpoints the listed accounts that still hold inflow right after it moves the accumulator. Then
///      at the transaction end every inflow holder's `paidAccumulator` is the final accumulator, and its full balance
///      earns only from the next accrual on. No reward is stranded or counted twice: within the transaction the
///      cohort's earning balances sum to exactly the accrual denominator, and nothing moves across the boundary.
///      The active carry is not retired at the transaction end: it is less than the denominator it was computed with,
///      and any later accrual distributes it over a cohort whose earning balances sum to that accrual's denominator, so
///      it stays exact (the eligible supply itself still changes only under `retireActiveCarry`, as in Portal 8).
///      Consequence (accepted, §0.16): launch tokens bought from the pool do not earn on later accruals in the same
///      transaction. Across transactions nothing changes: a transaction with no accrual after its inflow (every plain
///      buy, sell and transfer) leaves exactly Portal 8's ledger (test/p8diff/P8DiffLedger.t.sol, D-DIV-1 / D-DIV-4).
library ArgusV6RewardAccounting {
    uint256 internal constant SCALE = 1 << 128;
    uint256 internal constant MAX_ELIGIBLE_SUPPLY = 1e27;
    uint256 internal constant MAX_LIFETIME_QUOTE = type(uint112).max;

    /// @dev Transient slots (EIP-1153), in the calling token's own transient storage. Per-account inflow lives at
    ///      `keccak256(abi.encode(account, INFLOW_SLOT))`; the list's entry `i` at `uint256(INFLOW_LIST_SLOT) + 1 + i`,
    ///      its length at `INFLOW_LIST_SLOT`; IA-F2 (V-A-03): an account's "already listed in this transaction" marker at
    ///      `keccak256(abi.encode(account, INFLOW_LISTED_SLOT))`.
    bytes32 internal constant INFLOW_SLOT = keccak256("argus.v6.ledger.inflow");
    bytes32 internal constant INFLOW_TOTAL_SLOT = keccak256("argus.v6.ledger.inflowTotal");
    bytes32 internal constant INFLOW_LIST_SLOT = keccak256("argus.v6.ledger.inflowList");
    bytes32 internal constant INFLOW_LISTED_SLOT = keccak256("argus.v6.ledger.inflowListed");

    struct Account {
        uint256 paidAccumulator;
        uint256 accruedRaw;
        uint256 fractionalScaled;
        uint256 withdrawnRaw;
    }

    struct State {
        uint256 eligibleSupply;
        uint256 cumulativeQuotePerEligibleToken;
        uint256 activeCarryScaled;
        uint256 retiredCarryScaled;
        uint256 totalAcceptedRaw;
        uint256 totalReclassifiedRaw; // within accepted (zero-supply accruals, retired carry)
        uint256 totalWithdrawnRaw;
        uint256 overflowReclassifiedRaw; // v2.10 R-HOOK-6: past the lifetime bound, never accepted
        mapping(address => Account) accounts;
    }

    error EligibleSupplyBound();

    function checkpoint(State storage self, address holder, uint256 eligibleBalance) internal {
        Account storage account = self.accounts[holder];
        (account.accruedRaw, account.fractionalScaled) = pending(self, holder, eligibleBalance);
        account.paidAccumulator = self.cumulativeQuotePerEligibleToken;
    }

    function retireActiveCarry(State storage self) internal {
        self.retiredCarryScaled += self.activeCarryScaled;
        self.activeCarryScaled = 0;
    }

    function setEligibleSupply(State storage self, uint256 newSupply) internal {
        if (newSupply > MAX_ELIGIBLE_SUPPLY) revert EligibleSupplyBound();
        self.eligibleSupply = newSupply;
    }

    /// @notice IA2-003: divide by the EARNING supply (`eligibleSupply - inflowTotal`), then re-checkpoint every account
    ///         that still holds inflow (`balanceOf_` is the token's balance view), so the transaction end is exact.
    function accrue(State storage self, uint256 quoteAmount, function(address) view returns (uint256) balanceOf_)
        internal
        returns (uint256 reclassifiedRaw)
    {
        uint256 ineligible = inflowTotal();
        uint256 cumBefore = self.cumulativeQuotePerEligibleToken;
        reclassifiedRaw = _accrue(self, quoteAmount, ineligible);
        if (ineligible == 0 || self.cumulativeQuotePerEligibleToken == cumBefore) return reclassifiedRaw;
        bytes32 listSlot = INFLOW_LIST_SLOT;
        uint256 n;
        assembly ("memory-safe") {
            n := tload(listSlot)
        }
        for (uint256 i; i < n; ++i) {
            address a;
            assembly ("memory-safe") {
                a := tload(add(add(listSlot, 1), i))
            }
            uint256 f = inflowOf(a);
            if (f != 0) checkpoint(self, a, balanceOf_(a) - f);
        }
    }

    /// @return reclassifiedRaw what could not be divided: whole retired carry, the whole amount when nobody is
    ///         eligible, and (v2.10) any part past the lifetime bound. The hook sends it to the router (R-HOOK-6).
    function accrue(State storage self, uint256 quoteAmount) internal returns (uint256 reclassifiedRaw) {
        return _accrue(self, quoteAmount, 0);
    }

    /// @dev Portal 8's body; `ineligible` (IA2-003's inflow total, never above the eligible supply) leaves the divisor.
    function _accrue(State storage self, uint256 quoteAmount, uint256 ineligible)
        private
        returns (uint256 reclassifiedRaw)
    {
        uint256 retiredWhole = self.retiredCarryScaled / SCALE;
        if (retiredWhole != 0) {
            self.retiredCarryScaled %= SCALE;
            self.totalReclassifiedRaw += retiredWhole;
            reclassifiedRaw = retiredWhole;
        }

        if (quoteAmount == 0) return reclassifiedRaw;
        // v2.10 R-HOOK-6 (ESCROW-05): saturate at the ledger bound and reclassify the overflow; never revert.
        uint256 room = MAX_LIFETIME_QUOTE - self.totalAcceptedRaw;
        if (quoteAmount > room) {
            uint256 overflow = quoteAmount - room;
            // Saturating adds: an amount this large is already unreal (v4 swap amounts are int128), but the accrual
            // must not revert even then.
            self.overflowReclassifiedRaw = _satAdd(self.overflowReclassifiedRaw, overflow);
            reclassifiedRaw = _satAdd(reclassifiedRaw, overflow);
            quoteAmount = room;
            if (quoteAmount == 0) return reclassifiedRaw;
        }
        self.totalAcceptedRaw += quoteAmount;

        uint256 supply = self.eligibleSupply - ineligible;
        if (supply == 0) {
            self.totalReclassifiedRaw += quoteAmount;
            return reclassifiedRaw + quoteAmount;
        }

        uint256 quotient = FullMath.mulDiv(quoteAmount, SCALE, supply);
        uint256 remainder = mulmod(quoteAmount, SCALE, supply);
        uint256 carried = remainder + self.activeCarryScaled;
        self.cumulativeQuotePerEligibleToken += quotient + carried / supply;
        self.activeCarryScaled = carried % supply;
    }

    function consume(State storage self, address holder, uint256 eligibleBalance) internal returns (uint256 amount) {
        checkpoint(self, holder, eligibleBalance);
        Account storage account = self.accounts[holder];
        amount = account.accruedRaw;
        account.accruedRaw = 0;
        account.withdrawnRaw += amount;
        self.totalWithdrawnRaw += amount;
    }

    function pending(State storage self, address holder, uint256 eligibleBalance)
        internal
        view
        returns (uint256 raw, uint256 fraction)
    {
        Account storage account = self.accounts[holder];
        uint256 delta = self.cumulativeQuotePerEligibleToken - account.paidAccumulator;
        uint256 whole = FullMath.mulDiv(eligibleBalance, delta, SCALE);
        uint256 remainder = mulmod(eligibleBalance, delta, SCALE);
        uint256 combinedFraction = account.fractionalScaled + remainder;
        raw = account.accruedRaw + whole + combinedFraction / SCALE;
        fraction = combinedFraction % SCALE;
    }

    // ================================================================ IA2-003 / IA-F2: transient inflow (out of any excluded address)
    /// @notice The part of `account`'s balance that came out of an excluded address in this transaction (IA2-003, IA-F2;
    ///         earns nothing until the transaction ends). Never above the balance: it only rises with tokens received and falls first
    ///         when tokens leave.
    function inflowOf(address account) internal view returns (uint256 f) {
        bytes32 slot = _inflowSlot(account);
        assembly ("memory-safe") {
            f := tload(slot)
        }
    }

    /// @notice Σ inflow of the eligible accounts in this transaction; never above `eligibleSupply`.
    function inflowTotal() internal view returns (uint256 t) {
        bytes32 slot = INFLOW_TOTAL_SLOT;
        assembly ("memory-safe") {
            t := tload(slot)
        }
    }

    /// @notice Book a transfer's inflow, AFTER both parties are checkpointed at their pre-transfer earning balances.
    ///         The sender's inflow moves with the tokens first; tokens out of any excluded address (`fromExcluded`,
    ///         IA-F2) to an eligible account are new inflow; inflow reaching an excluded account leaves the total.
    function moveInflow(address from, address to, uint256 value, bool fromEligible, bool toEligible, bool fromExcluded)
        internal
    {
        if (value == 0 || from == to) return;
        uint256 moved;
        if (fromEligible) {
            uint256 f = inflowOf(from);
            if (f != 0) {
                moved = f < value ? f : value;
                _setInflow(from, f - moved);
            }
        }
        if (toEligible) {
            uint256 add = fromExcluded ? value : moved; // an excluded sender holds no inflow: `moved == 0`
            if (add == 0) return;
            uint256 t = inflowOf(to);
            if (t == 0) _listPush(to);
            _setInflow(to, t + add);
            if (fromExcluded) _setInflowTotal(inflowTotal() + value);
        } else if (moved != 0) {
            _setInflowTotal(inflowTotal() - moved);
        }
    }

    /// @notice `account` leaves the eligible cohort (`markPool`): its inflow leaves the total. Returns it.
    function dropInflow(address account) internal returns (uint256 f) {
        f = inflowOf(account);
        if (f != 0) {
            _setInflow(account, 0);
            _setInflowTotal(inflowTotal() - f);
        }
    }

    function _inflowSlot(address account) private pure returns (bytes32 slot) {
        bytes32 base = INFLOW_SLOT;
        assembly ("memory-safe") {
            mstore(0x00, and(account, 0xffffffffffffffffffffffffffffffffffffffff))
            mstore(0x20, base)
            slot := keccak256(0x00, 0x40)
        }
    }

    function _setInflow(address account, uint256 f) private {
        bytes32 slot = _inflowSlot(account);
        assembly ("memory-safe") {
            tstore(slot, f)
        }
    }

    function _setInflowTotal(uint256 t) private {
        bytes32 slot = INFLOW_TOTAL_SLOT;
        assembly ("memory-safe") {
            tstore(slot, t)
        }
    }

    /// @dev IA-F2 (V-A-03): an account is listed at most once per transaction. Without the marker, every 0 -> non-zero
    ///      inflow transition pushed again (a ping-pong through an excluded address grew the list without bound), and
    ///      every later accrual walked every duplicate.
    function _listPush(address account) private {
        bytes32 slot = INFLOW_LIST_SLOT;
        bytes32 base = INFLOW_LISTED_SLOT;
        assembly ("memory-safe") {
            mstore(0x00, and(account, 0xffffffffffffffffffffffffffffffffffffffff))
            mstore(0x20, base)
            let listed := keccak256(0x00, 0x40)
            if iszero(tload(listed)) {
                tstore(listed, 1)
                let n := tload(slot)
                tstore(add(add(slot, 1), n), account)
                tstore(slot, add(n, 1))
            }
        }
    }

    function _satAdd(uint256 a, uint256 b) private pure returns (uint256 c) {
        unchecked {
            c = a + b;
            if (c < a) c = type(uint256).max;
        }
    }

    function rawLiability(State storage self) internal view returns (uint256) {
        return self.totalAcceptedRaw - self.totalReclassifiedRaw - self.totalWithdrawnRaw;
    }
}
