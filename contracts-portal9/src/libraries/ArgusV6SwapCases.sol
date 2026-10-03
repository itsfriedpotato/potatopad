// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ArgusV6FeeMath} from "./ArgusV6FeeMath.sol";
import {ArgusV6SwapHandshake} from "./ArgusV6SwapHandshake.sol";

/// @title ArgusV6SwapCases - which callback carries the fee, and the fill asserts (PRD R-HOOK-1, R-HOOK-11)
/// @notice The table (R-HOOK-1, Portal 8 kept):
///
///           trade            quote side              fee taken by
///           exact-in  BUY    specified (input)       beforeSwap
///           exact-in  SELL   unspecified (output)    afterSwap
///           exact-out BUY    unspecified (input)     afterSwap
///           exact-out SELL   specified (output)      beforeSwap
///
///         Exactly ONE callback carries the fee: `feeOnSpecified == (exactInput == isBuy)`.
///
///         INTEGRATOR NOTES (R-HOOK-11, HOOK-09):
///         - `PartialFill`: an exact-input swap stopped early by its own price limit reverts in all four orientations
///           (a partial fill under a pre-taken fee would silently under- or over-pay). Use the price limit as a true
///           limit, not a slippage dial; express slippage as a minimum output at the router. The lane executor is
///           exempt (v2.5): its swaps stop at their price limit by design.
///         - `InvalidAmount`: a swap whose quote side rounds to an amount that cannot pay its own fee (a dust sell) is
///           refused rather than mispriced.
///         - `ExactOutputInSnipeWindow`: exact-output swaps are refused for the 3-second opening window, except for
///           senders the surcharge does not apply to (R-HOOK-5).
/// @dev A port of Portal 8's `ArgusV5SwapCases` (byte-matched baseline). One change (R-HOOK-11, v2.5): `complete` takes
///      `checkFill`, false only for the lane executor, which skips the fill asserts and settles on the pool's actual
///      amounts (the executor is FULL-exempt, so there is no fee to under- or over-pay).
library ArgusV6SwapCases {
    struct Shape {
        bool exactInput;
        bool isBuy;
        bool feeOnSpecified;
    }

    /// @dev afterSwap's settled view of one swap; every amount is quote-side.
    struct Accounting {
        uint128 grossQuote; // the trader's quote side, fee included
        uint128 netQuote; // what enters or leaves the pool's quote side net of fee
        uint128 fee; // the whole fee, quote
        bool feeTakenBefore; // true when beforeSwap's returned delta already holds it
    }

    error PartialFill();

    /// @notice v4: negative `amountSpecified` is exact-input. A buy pays quote in: `zeroForOne == quoteIsToken0`.
    function classify(bool zeroForOne, int256 amountSpecified, bool quoteIsToken0)
        internal
        pure
        returns (Shape memory s)
    {
        s.exactInput = amountSpecified < 0;
        s.isBuy = zeroForOne == quoteIsToken0;
        s.feeOnSpecified = s.exactInput == s.isBuy;
    }

    /// @notice beforeSwap's half: when the fee rides the specified side, compute it now and record the core amount the
    ///         pool must see.
    function prepare(Shape memory s, uint128 specifiedAmount, uint24 pips, bool fullFeeExempt)
        internal
        pure
        returns (ArgusV6SwapHandshake.PendingSwap memory p)
    {
        p.exactInput = s.exactInput;
        p.isBuy = s.isBuy;
        p.fullFeeExempt = fullFeeExempt;
        p.pips = pips;
        if (fullFeeExempt || !s.feeOnSpecified) {
            p.specifiedCoreAmount = specifiedAmount;
        } else if (s.exactInput) {
            (p.specifiedFee, p.specifiedCoreAmount) = ArgusV6FeeMath.quoteFeeFromGross(specifiedAmount, pips);
        } else {
            (p.specifiedFee, p.specifiedCoreAmount) = ArgusV6FeeMath.quoteFeeFromNet(specifiedAmount, pips);
        }
    }

    /// @notice afterSwap's half: verify the pool honoured the prepared core amounts (unless `checkFill` is false: the
    ///         lane executor), then settle the fee on whichever side the shape put it. `coreInput` / `coreOutput` are the
    ///         pool's own deltas as the trader faces them.
    function complete(
        ArgusV6SwapHandshake.PendingSwap memory p,
        uint128 specifiedAmount,
        uint128 coreInput,
        uint128 coreOutput,
        bool checkFill
    ) internal pure returns (Accounting memory a) {
        if (p.exactInput && p.isBuy) {
            // exact-in BUY: fee already out of the trader's quote; the pool must have swapped exactly the remainder.
            if (checkFill && coreInput != p.specifiedCoreAmount) revert PartialFill();
            a.grossQuote = checkFill ? specifiedAmount : coreInput + p.specifiedFee;
            a.netQuote = checkFill ? p.specifiedCoreAmount : coreInput;
            a.fee = p.specifiedFee;
            a.feeTakenBefore = true;
        } else if (p.exactInput) {
            // exact-in SELL: the pool's quote OUTPUT is the gross; the fee comes out of it now.
            if (checkFill && coreInput != specifiedAmount) revert PartialFill();
            a.grossQuote = coreOutput;
            if (p.fullFeeExempt) a.netQuote = coreOutput;
            else (a.fee, a.netQuote) = ArgusV6FeeMath.quoteFeeFromGross(coreOutput, p.pips);
        } else if (p.isBuy) {
            // exact-out BUY: the pool's quote INPUT is the net; the trader's debt is grossed up now.
            if (checkFill && coreOutput != specifiedAmount) revert PartialFill();
            a.netQuote = coreInput;
            if (p.fullFeeExempt) a.grossQuote = coreInput;
            else (a.fee, a.grossQuote) = ArgusV6FeeMath.quoteFeeFromNet(coreInput, p.pips);
        } else {
            // exact-out SELL: beforeSwap grossed the pool's target output up; the pool must have produced exactly it.
            if (checkFill && coreOutput != p.specifiedCoreAmount) revert PartialFill();
            a.grossQuote = checkFill ? p.specifiedCoreAmount : coreOutput;
            a.netQuote = checkFill ? specifiedAmount : coreOutput;
            a.fee = p.specifiedFee;
            a.feeTakenBefore = true;
        }
    }
}
