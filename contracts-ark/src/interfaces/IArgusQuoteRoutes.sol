// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice The venue a conversion route swaps on.
/// @dev An enum rather than a `uint8`, so the ABI decoder refuses a fifth value
///      before any code runs, the same reasoning as Portal #6's `Pointer`.
enum QuoteVenue {
    NONE,
    V2,
    V3,
    V4
}

/// @notice One quote's route to USDC, as the registry validated it and as a
///         Portal #7 launch froze it (SPEC_PORTAL7.md §3).
///
/// @dev SELF-CONTAINED, so `ArgusUsdcConverter.convert(route, amountIn, minOut)`
///      needs no other argument: the route names its own quote. qa-11 §4.3's
///      tagged struct, with `quote` and `surchargeBps` added. `quote` because
///      the converter is stateless and cannot look it up; `surchargeBps` because
///      the owner ruled that the converter pays the quote's own sell tax
///      (SPEC_QUOTE_AUTO_ADMISSION.md §5b), which needs a buffer sized to it.
///
///      The v4 `PoolKey` is not stored whole. `hooks` is always zero (a hooked
///      key is refused on write), and the two currencies are `quote` and `usdc`
///      sorted, so `fee` and `tickSpacing` are the only fields left to carry.
struct QuoteRoute {
    QuoteVenue venue;
    /// @dev The launch quote this route sells.
    address quote;
    /// @dev The v2 pair or the v3 pool. Zero on v4, where the pool is a key.
    address pool;
    /// @dev USDC as this venue names it: Arc's `0x3600` ERC-20 view on every
    ///      venue, or `address(0)` on a v4 key paired against native.
    address usdc;
    /// @dev The venue's fee in hundredths of a bip. `(venue, fee)` must be a
    ///      tier the registry has enabled; at deploy only (V3, 10000) is, the
    ///      one tier the sandwich ladder was measured on.
    uint24 fee;
    /// @dev v4 only. Zero on v2 and v3.
    int24 tickSpacing;
    /// @dev Headroom for a sell surcharge charged to the seller AFTER the sale,
    ///      in bps of the amount sold. `ArgusTaxToken` charges one, clamped to
    ///      the seller's remaining balance. Zero for a quote that charges none.
    uint16 surchargeBps;
    /// @dev The absolute ceiling on quote sold per convert window, in the
    ///      quote's own units. The bound on a stolen keeper that does not depend
    ///      on a depth an attacker can inflate (qa-11 §3.5).
    uint256 maxPerWindow;
}

/// @notice The registry reads Portal #7 and its splitter make, and nothing else.
interface IArgusQuoteRouteRegistry {
    /// @dev Arc's `0x3600`. What a non-keep quote converts into.
    function usdc() external view returns (address);

    /// @dev Everything a launch freezes, in one call: whether `quote` is paid in
    ///      kind, its current route (venue NONE when there is none), the keeper
    ///      that may convert (the Safe points it at an `ArgusKeeperForwarder`),
    ///      and the conversion cap of the route's `(venue, fee)` tier in ppm of
    ///      depth, zero when that tier is not enabled.
    function statusFor(address quote)
        external
        view
        returns (bool keep, QuoteRoute memory route, address keeper, uint32 capPpm);

    /// @dev `quote` when it is USDC or keep-listed, USDC otherwise. What Portal
    ///      #7 hands its token as the tenth `initialize` argument.
    function payoutAssetFor(address quote) external view returns (address);
}

/// @notice The two converter entry points the splitter calls.
interface IArgusUsdcConverter {
    /// @dev Pulls `amountIn` of `route.quote` from the caller, sells what the
    ///      surcharge buffer leaves, returns the rest, sends the USDC it
    ///      realised, and reverts below `minOut`. See {ArgusUsdcConverter-convert}.
    function convert(QuoteRoute calldata route, uint256 amountIn, uint256 minOut)
        external
        returns (uint256 usdcOut, uint256 quoteUsed);

    /// @dev The route's depth on the QUOTE side, in quote units: the
    ///      denominator of the splitter's ppm cap. Spot, and therefore
    ///      inflatable, which is why the cap also carries an absolute ceiling.
    function quoteDepth(QuoteRoute calldata route) external view returns (uint256);
}
