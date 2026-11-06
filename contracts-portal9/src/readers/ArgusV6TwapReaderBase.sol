// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {TickMath} from "v4-core/libraries/TickMath.sol";
import {IArgusV6PriceReader} from "../interfaces/IArgusV6PriceReader.sol";
import {ITwapPoolLike} from "../interfaces/external/IPriceVenues.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PriceRead, PricePoolSpec} from "../types/ArgusV6Types.sol";
import {ArgusV6PriceMath} from "../libraries/ArgusV6PriceMath.sol";

/// @title ArgusV6TwapReaderBase - `observe` TWAP read shared by the Uniswap v3 and Aero Lite readers (R-QR-3, R-QR-4)
/// @notice One read = one `observe([twapWindow, 0])`. Checked on EVERY read, not only at registration (R-QR-3):
///         - observation cardinality >= `twapWindow` + 1;
///         - harmonic-mean liquidity over the window >= `minLiquidity`.
///         The price is the arithmetic-mean tick over the window (rounded toward negative infinity, as Uniswap's
///         `OracleLibrary.consult`), converted to USD per whole token, 1e18. Stateless; no owner.
///         ROUNDING (v2.24, IA1-004): flooring the mean tick lowers the token1-per-token0 price. When the quote is
///         token0 that lowers (rounds down) the quote's USD price; when the quote is token1 its USD price is the
///         INVERSE, so it rises by under one tick (< 1 bp, < 0.01%). `ArgusV6PriceMath.usdPerWholeToken` itself then
///         truncates. Consumers that must round against the user (the seed, R-POR-6; the start tick, R-MCAP-2) treat
///         this sub-tick bias as within their rounding; no requirement depends on a closer bound.
///         `confirm` (v2.10) refuses a v4 key or a zero window and asks the factory by the lookup the kind fixes.
/// @dev The two venues differ only in slot0's shape (7 vs 6 fields) and the factory lookup, so the subclass supplies
///      the cardinality read and the lookup.
abstract contract ArgusV6TwapReaderBase is IArgusV6PriceReader {
    /// @notice A TWAP kind is not current-price-only: it may be primary and may price alone (R-QR-3).
    function currentPriceOnly() external pure returns (bool) {
        return false;
    }

    function confirm(address factory, PricePoolSpec calldata s)
        external
        view
        returns (address pool, bytes32 poolId, address token0, address token1)
    {
        if (
            s.pool == address(0) || s.twapWindow == 0 || Currency.unwrap(s.v4Key.currency0) != address(0)
                || Currency.unwrap(s.v4Key.currency1) != address(0) || s.v4Key.fee != 0 || s.v4Key.tickSpacing != 0
                || address(s.v4Key.hooks) != address(0)
        ) revert BadPoolSpec();
        pool = s.pool;
        token0 = ITwapPoolLike(pool).token0();
        token1 = ITwapPoolLike(pool).token1();
        if (_factoryLookup(factory, pool, token0, token1) != pool) revert PoolNotConfirmed();
        poolId = bytes32(0);
    }

    function read(PriceRead calldata r) external view returns (uint256 price) {
        if (r.twapWindow == 0) revert BadWindow();
        uint256 required = uint256(r.twapWindow) + 1;
        uint256 cardinality = _cardinality(r.pool);
        if (cardinality < required) revert CardinalityTooLow(cardinality, required);

        uint32[] memory secondsAgos = new uint32[](2);
        secondsAgos[0] = r.twapWindow;
        (int56[] memory tickCumulatives, uint160[] memory splCumulatives) =
            ITwapPoolLike(r.pool).observe(secondsAgos);

        int56 tickDelta;
        uint160 splDelta;
        unchecked {
            // Cumulatives are designed to wrap (Uniswap v3 Oracle); the deltas are the meaningful quantities.
            tickDelta = tickCumulatives[1] - tickCumulatives[0];
            splDelta = splCumulatives[1] - splCumulatives[0];
        }

        // Harmonic-mean liquidity over the window (OracleLibrary.consult), compared without truncating to uint128.
        uint256 liquidity = splDelta == 0
            ? type(uint256).max
            : (uint256(r.twapWindow) * type(uint160).max) / (uint256(splDelta) << 32);
        if (liquidity < r.minLiquidity) revert LiquidityTooLow(liquidity, r.minLiquidity);

        int56 window = int56(uint56(r.twapWindow));
        // casting is safe: |tickDelta / window| is a mean tick, bounded by the pool's tick range (|t| <= 887,272).
        // forge-lint: disable-next-line(unsafe-typecast)
        int24 meanTick = int24(tickDelta / window);
        if (tickDelta < 0 && (tickDelta % window != 0)) meanTick--;

        price = ArgusV6PriceMath.usdPerWholeToken(
            TickMath.getSqrtPriceAtTick(meanTick), r.quoteIsToken0, r.quoteDecimals, r.usdDecimals
        );
        if (price == 0) revert NoPrice();
    }

    function _cardinality(address pool) internal view virtual returns (uint256);

    /// @dev The factory's answer for (token0, token1, the pool's own fee or tick spacing).
    function _factoryLookup(address factory, address pool, address token0, address token1)
        internal
        view
        virtual
        returns (address);
}
