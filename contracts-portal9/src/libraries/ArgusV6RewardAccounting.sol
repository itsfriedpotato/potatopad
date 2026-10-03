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
library ArgusV6RewardAccounting {
    uint256 internal constant SCALE = 1 << 128;
    uint256 internal constant MAX_ELIGIBLE_SUPPLY = 1e27;
    uint256 internal constant MAX_LIFETIME_QUOTE = type(uint112).max;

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

    /// @return reclassifiedRaw what could not be divided: whole retired carry, the whole amount when nobody is
    ///         eligible, and (v2.10) any part past the lifetime bound. The hook sends it to the router (R-HOOK-6).
    function accrue(State storage self, uint256 quoteAmount) internal returns (uint256 reclassifiedRaw) {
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

        uint256 supply = self.eligibleSupply;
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
