// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ArgusV6Fees} from "./ArgusV6Fees.sol";

/// @title ArgusV6FeeMath - the quote-side fee equations (PRD R-HOOK-2, R-HOOK-2b, R-HOOK-11; "as Portal 8")
/// @notice The fee is a fraction OF THE GROSS QUOTE AMOUNT in all four swap shapes: removed from what the trader sent
///         (exact-input) or grossed up on top of what the pool needs (exact-output), so the trader's named amount is
///         honoured exactly and the fee always lands in the quote. Rounding is UP, toward the protocol.
/// @dev A port of Portal 8's `ArgusV5FeeMath` (byte-matched baseline, portal8-baseline/ArgusV5TaxHook), with ONE
///      deliberate change required by R-HOOK-2 / R-HOOK-2b: the pip bounds are DERIVED from `ArgusV6Fees`
///      (`MIN_FEE_BPS * 100`, `MAX_FEE_BPS * 100`) and this library defines no fee constant of its own. Portal 8's
///      ceiling admitted the creator tax plus a hidden 1% (110,000 pips); that 1% is gone, so the ceiling is the tax
///      ceiling, 100,000 pips. The launch-grid check (`isValidTotalFee`) is not ported: the hook's constructor checks the
///      bounds directly against `ArgusV6Fees` (R-HOOK-2b).
///      Pips are parts per million: `pips = legBps * 100` (R-HOOK-2). The only number defined here is the unit, 1e6.
library ArgusV6FeeMath {
    /// @dev Parts per million. A unit, not a fee: 10,000 pips = 1%.
    uint256 internal constant PIPS = 1_000_000;
    /// @dev v4 hook deltas are int128; anything above cannot be returned through a hook.
    uint256 internal constant MAX_HOOK_DELTA = uint256(uint128(type(int128).max));

    /// @notice A zero amount, an amount past `MAX_HOOK_DELTA`, a rate outside the `ArgusV6Fees` bounds, or a gross so
    ///         small its rounded-up fee consumes it (the R-HOOK-11 dust sell) (Portal 8's name).
    error InvalidAmount();
    error HookDeltaOverflow();

    /// @notice The pip bounds, derived from `ArgusV6Fees` (R-HOOK-2b).
    function pipBounds() internal pure returns (uint256 minPips, uint256 maxPips) {
        return (uint256(ArgusV6Fees.MIN_FEE_BPS) * 100, uint256(ArgusV6Fees.MAX_FEE_BPS) * 100);
    }

    /// @notice Fee removed from a gross quote amount (exact-input buys; exact-input sells settled on the quote output).
    ///         `fee + netQuote == grossQuote` exactly; `fee = ceil(gross * pips / 1e6)`.
    function quoteFeeFromGross(uint128 grossQuote, uint24 pips) internal pure returns (uint128 fee, uint128 netQuote) {
        if (grossQuote == 0 || grossQuote > MAX_HOOK_DELTA || !_inBounds(pips)) revert InvalidAmount();
        fee = _toHookDelta(_mulDivUp(grossQuote, pips, PIPS));
        // A gross so small the rounded-up fee consumes it cannot pay its own tax: refused (dust sells, R-HOOK-11).
        if (fee >= grossQuote) revert InvalidAmount();
        netQuote = grossQuote - fee;
    }

    /// @notice Fee added on top of a core quote amount (exact-output buys and sells): `grossQuote == netQuote + fee`
    ///         and the fee is `pips` of the GROSS (the `PIPS - pips` denominator is the gross-up).
    function quoteFeeFromNet(uint128 netQuote, uint24 pips) internal pure returns (uint128 fee, uint128 grossQuote) {
        if (netQuote == 0 || netQuote > MAX_HOOK_DELTA || !_inBounds(pips)) revert InvalidAmount();
        fee = _toHookDelta(_mulDivUp(netQuote, pips, PIPS - pips));
        uint256 gross = uint256(netQuote) + fee;
        if (gross > MAX_HOOK_DELTA) revert HookDeltaOverflow();
        // casting is safe: gross <= MAX_HOOK_DELTA < 2^127, checked on the line above.
        // forge-lint: disable-next-line(unsafe-typecast)
        grossQuote = uint128(gross);
    }

    function _inBounds(uint24 pips) private pure returns (bool) {
        (uint256 lo, uint256 hi) = pipBounds();
        return pips >= lo && pips <= hi;
    }

    /// @dev `FullMath.mulDivRoundingUp` restricted to this domain: `a < 2^128`, `b <= 1e5 < 2^17`, so `a * b` cannot
    ///      overflow. The `mulmod` remainder test is the reference's rounding step (Portal 8, Coinbarrel).
    function _mulDivUp(uint256 a, uint256 b, uint256 d) private pure returns (uint256 result) {
        result = (a * b) / d;
        if (mulmod(a, b, d) > 0) result++;
    }

    function _toHookDelta(uint256 amount) private pure returns (uint128) {
        if (amount > MAX_HOOK_DELTA) revert HookDeltaOverflow();
        // casting is safe: amount <= MAX_HOOK_DELTA, checked on the line above.
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint128(amount);
    }
}
