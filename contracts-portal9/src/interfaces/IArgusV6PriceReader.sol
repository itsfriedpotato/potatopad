// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PriceVenue, PriceRead} from "../types/ArgusV6Types.sol";

/// @title IArgusV6PriceReader - one pool reader per price venue kind (PRD §4.1 v2.9, R-QR-3, R-QR-4)
/// @notice P1 ships three: Uniswap v3 TWAP, Aero Lite TWAP, Uniswap v4 current price (cross-check only). Each is a
///         stateless singleton, reserved per R-POR-8. A venue whose pools do not expose `observe` in a known form needs
///         a new audited reader, registered by the Safe with its venue kind (R-QR-4).
/// @dev `read` either returns a positive price or REVERTS. The registry calls it with a gas cap and treats any revert
///      (including a failed per-read check or out-of-gas) as "this pool is left out" (R-QR-3). Names the PRD does not
///      give (P1a builder names): this interface, `venue`, `read`, `PriceRead` and the errors below.
interface IArgusV6PriceReader {
    /// @notice R-QR-3 per-read check: liquidity below the pool's `minLiquidity` ("drained").
    error LiquidityTooLow(uint256 liquidity, uint256 minLiquidity);
    /// @notice R-QR-3 per-read check: observation cardinality < `twapWindow` + 1.
    error CardinalityTooLow(uint256 cardinality, uint256 required);
    /// @notice The pool is not initialised / has no price.
    error NoPrice();
    /// @notice A TWAP read was asked for a zero window, or a spot read for a non-zero one.
    error BadWindow();

    /// @notice The venue kind this reader serves.
    function venue() external view returns (PriceVenue);

    /// @notice USD per whole quote token, 1e18 (R-QR-3), from one pool whose other currency is a $1 quote (USDC).
    ///         TWAP readers: the arithmetic-mean tick over `twapWindow` seconds. v4: the current sqrt price.
    function read(PriceRead calldata r) external view returns (uint256 price1e18PerWholeToken);
}
