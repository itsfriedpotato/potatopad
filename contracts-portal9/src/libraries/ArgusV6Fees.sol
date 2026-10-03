// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title ArgusV6Fees - the one definition of the fee bounds and the crank constants (PRD §4.1 v2.9, R-HOOK-2b, R-EX-2)
/// @notice R-HOOK-2b: `MIN_FEE_BPS` and `MAX_FEE_BPS` are defined ONCE, here. Portal launch validation, the hook
///         constructor check, the fee math (`pips = legBps * 100`, bounds 10,000-100,000 derived from these), the terms
///         hash and the Portal's `feeBounds()` view import them; nothing redefines them. There is no other fee constant
///         anywhere in the line: no base fee, no pool/LP fee (overridden to 0 on every swap), no "composite".
///         R-EX-2: the crank constants are immutable and live here alongside the fee bounds. The hook imports
///         `MAX_STEP`; the lane executor imports the rest.
library ArgusV6Fees {
    // ---------------------------------------------------------------- fee bounds (R-HOOK-2, R-HOOK-2b), DECIDED
    /// @notice Minimum tax per leg: 1%. TOTAL fee per side is the creator's tax, 1-10%, on both buy and sell.
    uint16 internal constant MIN_FEE_BPS = 100;
    /// @notice Maximum tax per leg: 10%. The 3-second anti-snipe surcharge (R-HOOK-5) is separate and not a fee.
    uint16 internal constant MAX_FEE_BPS = 1_000;

    // ---------------------------------------------------------------- crank constants (R-EX-2, R-HOOK-8)
    // Every value below is PROVISIONAL until P4 reproduces the fork results on the real contracts (PRD §0 item 12,
    // DEC-1 option C decided; E1a / E1b / E1f / E1i open). A P4 change is a constant change and a recompile, before
    // deploy (§12 P4).

    /// @notice Reference-tick rate limit, ticks per block (R-HOOK-8). PROVISIONAL until P4 (E1a, DEC-1).
    int24 internal constant MAX_STEP = 10;
    /// @notice Max crank move, ticks. Must be <= the smallest CAP (100.5 at 1%/1%); CI asserts it
    ///         (test/p1a/ArgusV6Fees.t.sol). PROVISIONAL until P4 (E1b).
    int24 internal constant MAX_MOVE = 100;
    /// @notice Blocks between executed cranks per group per launch: MAX_MOVE / MAX_STEP. PROVISIONAL until P4 (E1b).
    // casting is safe: a positive compile-time constant (100 / 10 = 10).
    // forge-lint: disable-next-line(unsafe-typecast)
    uint32 internal constant K = uint32(uint24(MAX_MOVE / MAX_STEP));
    /// @notice A crank runs at >= 50% of its full size or not at all. PROVISIONAL until P4 (E1f).
    uint16 internal constant MIN_FILL_BPS = 5_000;
    /// @notice Buyback-bucket refill window, in BLOCKS (DEC-3 decided: blocks). PROVISIONAL until P4 (E1i).
    uint32 internal constant BUCKET_WINDOW = 1_200;
}
