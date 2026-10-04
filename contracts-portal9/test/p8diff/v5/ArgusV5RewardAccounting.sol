// R16b (spec v2.20 §0.11 Q9b): TEST-ONLY copy of Portal 8's `src/libraries/ArgusV5RewardAccounting.sol`, from the byte-matched std-JSON
// portal8-baseline/ArgusV5RewardedToken/ArgusV5RewardedToken.std.json (the deployed ArgusV5RewardedToken's sources).
// ONE change: `pragma solidity 0.8.24;` -> `pragma solidity 0.8.26;` (the project's only compiler, foundry.toml). Nothing
// else differs; tools/p8diff/check_v5_copy.py re-derives this file from the std-JSON and compares it byte for byte.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {FullMath} from "./FullMath.sol";

/// @notice The reward accumulator for the Portal #8 hook line: full-precision
///         cumulative quote-reward accounting for an immutable launch token.
///         Raw liability and scaled conservation are deliberately separate -
///         account fractions remain attached to their holder, while division
///         carry belongs to an eligible-balance cohort and is retired before
///         that cohort changes.
///
/// @dev A 0.8.24 port of Coinbarrel's `AdvancedV5RewardAccounting` (MIT,
///      verified inside `LaunchTokenAdvancedV5` at
///      0xd97195e85A55d74C2428e9f93D85fF077c2c232B on Robinhood Chain,
///      compiler 0.8.26). The bodies are verbatim; what changed is the pragma,
///      the import path, and ONE deliberate omission:
///
///      `setEligibleSupplyBounded` IS NOT PORTED. The reference carries it for
///      exactly one caller class - "the mintable token, whose eligible supply
///      may legitimately reach its immutable `maxSupply`" (its own comment) -
///      and the verification bundle contains NO such token: the
///      `LaunchKind.Mintable` variant (`maxSupply` 1e27-2e27,
///      `AdvancedV5LaunchTypes.sol`) is another contract entirely, not part of
///      this bundle, and `LaunchTokenAdvancedV5` calls `setEligibleSupply`
///      only. Argus launches only the immutable shape, so porting the bounded
///      variant would ship an uncallable second supply-setter whose only
///      possible future use is to RAISE the eligible-supply ceiling past
///      {MAX_ELIGIBLE_SUPPLY} - the bound the whole overflow argument below
///      rests on. It is deliberately absent, not forgotten. (See
///      ARGUS_PORTAL_8_RESEARCH.md and COINBARREL_PORTING_NOTES.md.)
///
///      WHY FULLMATH STAYS (where `ArgusV5FeeMath` inlined a restricted
///      helper): the fee library's domain bounds every product under 2**145,
///      so its 512-bit path was unreachable and plain checked arithmetic was
///      result-identical. Here that argument holds for {accrue} - `quoteAmount
///      <= MAX_LIFETIME_QUOTE < 2**112` and `SCALE = 2**128` keep the product
///      under 2**240 - but NOT for {pending}: the accumulator grows by
///      `quote * SCALE / supply` per accrual, so a cohort that was once tiny
///      (supply of a few wei) can legitimately push `delta` toward 2**240,
///      and a later holder balance near {MAX_ELIGIBLE_SUPPLY} (~2**90) makes
///      `eligibleBalance * delta` overflow uint256 by a wide margin. The
///      512-bit path is REACHABLE inside the library's own domain, so the
///      reference's FullMath is vendored verbatim (src/libraries/FullMath.sol,
///      pragma pinned and whitespace normalized, nothing else) rather than
///      approximated away.
///
///      UNITS, for the tests that recompute this ledger independently:
///      `quote * SCALE = quotient * supply + remainder` exactly, so every
///      accepted quote-wei lands, scaled by 2**128, in exactly one of three
///      places - the accumulator (times the supply of the cohort that earned
///      it), the active carry (`remainder < supply`, i.e. always LESS THAN ONE
///      quote-wei once descaled), or the reclassified total (zero-supply
///      accruals whole, retired carry once it accumulates to whole wei).
///      {rawLiability} is the raw-ledger difference; the scaled ledger is the
///      invariant the unit suite holds to the last scaled unit.
///
///      MAX_ELIGIBLE_SUPPLY = 1e27 is not a round number picked for comfort:
///      it is EXACTLY one billion 18-decimal tokens - `TOTAL_SUPPLY` of the
///      reference token and the shape of every Argus launch. The boundary is
///      admissible (a fully-eligible Argus supply fits), and one wei more
///      reverts.
library ArgusV5RewardAccounting {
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
        uint256 totalReclassifiedRaw;
        uint256 totalWithdrawnRaw;
        mapping(address => Account) accounts;
    }

    error EligibleSupplyBound();
    error LifetimeRewardBound();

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

    function accrue(State storage self, uint256 quoteAmount) internal returns (uint256 reclassifiedRaw) {
        uint256 retiredWhole = self.retiredCarryScaled / SCALE;
        if (retiredWhole != 0) {
            self.retiredCarryScaled %= SCALE;
            self.totalReclassifiedRaw += retiredWhole;
            reclassifiedRaw = retiredWhole;
        }

        if (quoteAmount == 0) return reclassifiedRaw;
        if (quoteAmount > MAX_LIFETIME_QUOTE - self.totalAcceptedRaw) revert LifetimeRewardBound();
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

    function consume(State storage self, address holder, uint256 eligibleBalance)
        internal
        returns (uint256 amount)
    {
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

    function rawLiability(State storage self) internal view returns (uint256) {
        return self.totalAcceptedRaw - self.totalReclassifiedRaw - self.totalWithdrawnRaw;
    }
}
