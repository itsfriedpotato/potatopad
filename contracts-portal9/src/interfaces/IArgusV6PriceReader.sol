// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PriceRead, PricePoolSpec} from "../types/ArgusV6Types.sol";

/// @title IArgusV6PriceReader - the audited reader of one price venue kind (PRD §4.1, R-QR-3, R-QR-4; v2.10)
/// @notice v2.10: price venue kinds are open. The Safe registers a kind together with its reader, and the reader does
///         both jobs for its kind: it CONFIRMS a pool against the kind's approved factory (`confirm`) and READS the
///         price (`read`). It also declares whether its kind is current-price-only (`currentPriceOnly`); the registry
///         enforces "never primary, never alone" from that declaration. Readers are stateless singletons, reserved
///         per R-POR-8. Day 1: Uniswap v3 TWAP, Aero Lite TWAP, Uniswap v4 current price.
/// @dev `confirm` and `read` either succeed or REVERT. The registry calls `read` with a gas cap and treats any revert
///      (a failed per-read check, out-of-gas) as "this pool is left out" (R-QR-3); a `confirm` revert refuses the
///      registration. Names the PRD does not give (builder names, P1a + P1a fixes): this interface, `venueKind`,
///      `currentPriceOnly`, `confirm`, `read`, `PriceRead`, and the errors below.
interface IArgusV6PriceReader {
    /// @notice R-QR-3 per-read check: liquidity below the pool's `minLiquidity` ("drained").
    error LiquidityTooLow(uint256 liquidity, uint256 minLiquidity);
    /// @notice R-QR-3 per-read check: observation cardinality < `twapWindow` + 1.
    error CardinalityTooLow(uint256 cardinality, uint256 required);
    /// @notice The pool is not initialised / has no price.
    error NoPrice();
    /// @notice A TWAP read was asked for a zero window, or a current-price read for a non-zero one.
    error BadWindow();
    /// @notice Fields that do not belong to the kind are set (e.g. a v4 key on a TWAP pool, a window on a v4 pool).
    error BadPoolSpec();
    /// @notice R-QR-3: the kind's factory does not confirm the pool (TWAP: `getPool`; v4: not initialised).
    error PoolNotConfirmed();
    /// @notice R-QR-4 (v2.9): a v4 cross-check pool must have a zero hook address.
    error V4PoolHasHook(address hooks);

    /// @notice The venue kind this reader serves (R-QR-3, v2.10).
    function venueKind() external view returns (bytes32);

    /// @notice True for a current-price-only kind (v4-style): it can be moved and restored inside one transaction, so
    ///         the registry never lets it be primary and never lets it price alone (R-QR-3, v2.10).
    function currentPriceOnly() external view returns (bool);

    /// @notice R-QR-3 (v2.10): confirm `spec` against `factory` by the lookup this kind fixes, and return what the
    ///         registry stores: the address the read targets (`pool`; for v4 the PoolManager), the pool id (v4: derived
    ///         from the key; otherwise 0) and the pool's two tokens. Reverts if the factory does not confirm it.
    function confirm(address factory, PricePoolSpec calldata spec)
        external
        view
        returns (address pool, bytes32 poolId, address token0, address token1);

    /// @notice USD per whole quote token, 1e18 (R-QR-3), from one pool whose other currency is a $1 quote (USDC).
    ///         TWAP readers: the arithmetic-mean tick over `twapWindow` seconds. v4: the current sqrt price.
    function read(PriceRead calldata r) external view returns (uint256 price1e18PerWholeToken);
}
