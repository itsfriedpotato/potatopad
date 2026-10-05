// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {FullMath} from "v4-core/libraries/FullMath.sol";

/// @title ArgusV6PriceMath - pool price to USD per whole token, 1e18 (R-QR-3)
/// @notice The pool's other currency is a $1 quote (USDC), so the quote's USD price is the pool price, scaled for both
///         tokens' decimals and the token0/token1 ordering. Each `mulDiv` truncates. ROUNDING (v2.24, IA1-004): that
///         does not make the result a lower bound on the venue's price. A TWAP reader's floored mean tick lowers the
///         token1-per-token0 price, so a token1 quote's USD price (the INVERSE) rises by under one tick (< 1 bp,
///         < 0.01%) before this library truncates; see `ArgusV6TwapReaderBase`. Consumers round against the user.
library ArgusV6PriceMath {
    /// @notice The decimals combination cannot be scaled (decimals above 18 are refused at admission).
    error DecimalsOutOfRange();

    /// @notice USD per whole quote token, 1e18, from `sqrtPriceX96` (token1 per token0, raw units, Q64.96).
    /// @dev Computes the USD raw amount paid for `base = 10^(quoteDecimals + 18 - usdDecimals)` raw quote units, which
    ///      is exactly price-per-whole-token x 1e18. `base` <= 1e36 < 2^128. Same branch structure as Uniswap's
    ///      `OracleLibrary.getQuoteAtTick`, so it never overflows an intermediate for any valid sqrt price.
    function usdPerWholeToken(uint160 sqrtPriceX96, bool quoteIsToken0, uint8 quoteDecimals, uint8 usdDecimals)
        internal
        pure
        returns (uint256)
    {
        if (quoteDecimals > 18 || usdDecimals > 18) revert DecimalsOutOfRange();
        uint256 base = 10 ** (uint256(quoteDecimals) + 18 - usdDecimals);
        if (sqrtPriceX96 <= type(uint128).max) {
            uint256 ratioX192 = uint256(sqrtPriceX96) * sqrtPriceX96;
            return quoteIsToken0
                ? FullMath.mulDiv(ratioX192, base, 1 << 192)
                : FullMath.mulDiv(1 << 192, base, ratioX192);
        }
        uint256 ratioX128 = FullMath.mulDiv(sqrtPriceX96, sqrtPriceX96, 1 << 64);
        return quoteIsToken0 ? FullMath.mulDiv(ratioX128, base, 1 << 128) : FullMath.mulDiv(1 << 128, base, ratioX128);
    }
}
