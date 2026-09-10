// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice The reference market a creator names as proof their chosen quote
///         asset has a live, locked market somewhere. Only consulted for a
///         Class-B (permissionless) admission - see {QuoteClass}.
///
/// @dev `venue` selects which of `v3Pool` / `v4Key*` is read; the other is
///      ignored and not validated to be zero, because a Class-B launch on
///      venue 0 has no legitimate reason to also carry v4 key fields and
///      refusing the combination buys nothing a wrong `venue` value would not
///      also cost.
///
///      `V4PoolKey`'s FIVE FIELDS ARE FLATTENED HERE RATHER THAN NESTED,
///      DELIBERATELY. A nested `V4PoolKey` inside `QuoteRef`, itself nested
///      inside {ArgusV4Portal6-V4HookedLaunchParams} (which already carries
///      two dynamic `string` fields), pushed `launch`'s calldata-decoding
///      stub over the legacy-codegen stack limit - measured by removing the
///      admission call entirely and finding the failure persisted, so the
///      nesting itself, not the admission logic, was the cause. Flattening
///      removes one level of calldata struct nesting; {GuardsLib} rebuilds
///      the `V4PoolKey` it needs from these five fields in memory, where
///      nesting costs nothing.
struct QuoteRef {
    address quoteAsset;
    uint8 venue; // 0 = Uniswap v3, 1 = Uniswap v4
    address v3Pool;
    uint256 positionId;
    address v4KeyCurrency0;
    address v4KeyCurrency1;
    uint24 v4KeyFee;
    int24 v4KeyTickSpacing;
    address v4KeyHooks;
}

/// @notice Which admission path a launch's quote asset takes.
///
/// @dev PERMISSIONLESS is 0 so an issuer nobody has named defaults to the
///      guard battery rather than to trust - `issuerAllowlist` is empty at
///      deploy for exactly this reason (SPEC_PORTAL6_ADMISSION.md §2).
enum QuoteClass {
    PERMISSIONLESS,
    ALLOWLISTED
}

/// @notice The policy adapter a Class-B admission consults for the two
///         questions a market-reference guard cannot answer on its own: is
///         this quote asset (or this lock) one the operator has chosen to
///         trust, and how deep does its reference market have to be.
///
/// @dev `view`-only, reached through STATICCALL from {GuardsLib}, so an
///      adapter can never write, reenter `launch`, or move anything - the
///      same posture SPEC_PORTAL6.md §3.1 specifies. Behind Portal 6's
///      existing settable-pointer machinery (`Pointer.POLICY`), not a new
///      governance surface.
interface IArgusV4QuotePolicy {
    /// @notice Is this (quote asset, reference market) pairing allowed to
    ///         launch on this Portal.
    function permitQuote(address quoteAsset, QuoteRef calldata ref) external view returns (bool);

    /// @notice Is `owner` a locker contract the Portal should treat as
    ///         "locked" for G5's adapter-allowlisted state.
    function isLocker(address owner) external view returns (bool);

    /// @notice The minimum reference-market depth G4 requires, per venue.
    ///
    /// @dev venue 0 (v3): a DECIMALS-NORMALIZED quote-balance floor, scaled to
    ///      18 decimals regardless of the quote's own decimals - see
    ///      {GuardsLib}'s G4 for why raw `liquidity()` was replaced.
    ///      venue 1 (v4): UNCHANGED - still compared against
    ///      `StateView.getLiquidity`, in that call's own units. See the
    ///      G4-v4 note in {GuardsLib} for the limitation this carries
    ///      forward rather than fixes.
    function depthFloor(uint8 venue) external view returns (uint128);
}
