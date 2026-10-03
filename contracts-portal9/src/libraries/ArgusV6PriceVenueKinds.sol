// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title ArgusV6PriceVenueKinds - the ids of the three day-1 price venue kinds (R-QR-3, R-QR-4, v2.10)
/// @notice v2.10: price venue kinds are open. The Safe registers a kind in the QuoteRegistry together with its audited
///         reader, and the reader declares the kind it serves (`IArgusV6PriceReader.venueKind`). These three are just
///         the first registered. The registry never imports this file: it knows no kind by name.
/// @dev Ids are the ASCII name, left-aligned in a `bytes32`, so they read as text in events and explorers.
library ArgusV6PriceVenueKinds {
    /// @notice Uniswap v3: `observe` TWAP (slot0 has 7 fields); factory lookup `getPool(a, b, uint24 fee)`.
    bytes32 internal constant UNI_V3_TWAP = "UNI_V3_TWAP";
    /// @notice Aero Lite (concentrated liquidity): `observe` TWAP (slot0 has 6 fields); `getPool(a, b, int24 spacing)`.
    bytes32 internal constant AERO_LITE_TWAP = "AERO_LITE_TWAP";
    /// @notice Uniswap v4 PoolManager: CURRENT price via `extsload`, current-price-only (cross-check), full PoolKey.
    bytes32 internal constant UNI_V4_SPOT = "UNI_V4_SPOT";
}
