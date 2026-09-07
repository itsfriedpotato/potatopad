// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @title ArgusV4Liquidity
/// @notice The four pieces of Uniswap v4 arithmetic the value-model splitter
///         needs, and nothing else.
///
/// @dev EVERY FUNCTION HERE IS `pure` AND EVERY ONE OF THEM IS SIZING, NEVER
///      ALLOCATION. That distinction is the whole safety argument of the
///      currency model and it is worth stating where the arithmetic lives rather
///      than only where it is called:
///
///        - {valueIn1} and {valueIn0} convert one leg into the other's units at
///          SPOT, to decide how big a netting swap has to be.
///        - {quoteShareBps} says what fraction of the liquidity bucket's VALUE
///          the pool will want in the quote currency, at spot.
///        - {liquidityForAmounts} sizes the principal add.
///        - {depth0}/{depth1} size the sandwich cap.
///
///      NOT ONE of them is used to decide what any bucket RECEIVES. The buckets
///      are paid strictly as proportions of the realised post-swap balances, so
///      a manipulated spot can only make the swap slightly the wrong size. If a
///      future edit routes a number from this library into a payout amount, that
///      is the defect the model is built to exclude.
///
///      THE Q96 FIXED POINT IS UNISWAP'S, NOT OURS. `sqrtPriceX96` is
///      `sqrt(amount1/amount0) * 2**96` in RAW token units, so nothing here
///      knows or cares that the quote leg is 6dp and the token leg 18dp - the
///      decimals are already inside the price. `ArgusUnits` is the only place
///      that converts decimals, and it is not used here.
library ArgusV4Liquidity {
    uint256 internal constant Q96 = 1 << 96;

    error PriceZero();
    error RangeInvalid();
    error LiquidityOverflow();

    /// @notice Value `amount0` of currency0, expressed in currency1, at spot.
    /// @dev `amount0 * (sqrtP/Q96)^2`, done as two `mulDiv`s so the intermediate
    ///      never has to fit in 256 bits. One combined `mulDiv(amount0,
    ///      sqrtP*sqrtP, Q96*Q96)` overflows for any realistic price, which is
    ///      why the obvious single-expression form is not used.
    function valueIn1(uint256 amount0, uint160 sqrtPriceX96) internal pure returns (uint256) {
        if (sqrtPriceX96 == 0) revert PriceZero();
        return Math.mulDiv(Math.mulDiv(amount0, sqrtPriceX96, Q96), sqrtPriceX96, Q96);
    }

    /// @notice Value `amount1` of currency1, expressed in currency0, at spot.
    function valueIn0(uint256 amount1, uint160 sqrtPriceX96) internal pure returns (uint256) {
        if (sqrtPriceX96 == 0) revert PriceZero();
        return Math.mulDiv(Math.mulDiv(amount1, Q96, sqrtPriceX96), Q96, sqrtPriceX96);
    }

    /// @notice What share of a principal add's VALUE the pool wants in the quote
    ///         currency, in basis points, at spot.
    ///
    /// @dev The add consumes, per unit of liquidity,
    ///
    ///        amount0 = (sqrtB - sqrtP) * Q96 / (sqrtB * sqrtP)
    ///        amount1 = (sqrtP - sqrtA) / Q96
    ///
    ///      and valuing `amount0` in currency1 collapses BOTH `Q96`s away:
    ///
    ///        value0In1 = (sqrtB - sqrtP) * sqrtP / sqrtB
    ///        value1    = (sqrtP - sqrtA)
    ///
    ///      so the ratio is a function of three sqrt prices and nothing else. No
    ///      liquidity, no decimals, no Q96.
    ///
    ///      OUT OF RANGE IS HANDLED BY CLAMPING RATHER THAN BY A BRANCH. Below
    ///      the range the add is pure currency0 and clamping to `sqrtA` sets the
    ///      currency1 term to zero; above it, clamping to `sqrtB` sets the
    ///      currency0 term to zero. Both are the right answer, and a single-sided
    ///      launch sits below its own range whenever spot falls under the start
    ///      price - which is exactly the state in which `donate` used to fail.
    function quoteShareBps(uint160 sqrtPriceX96, uint160 sqrtA, uint160 sqrtB, bool quoteIsToken0)
        internal
        pure
        returns (uint256)
    {
        if (sqrtA >= sqrtB) revert RangeInvalid();
        if (sqrtPriceX96 == 0) revert PriceZero();

        uint160 p = sqrtPriceX96 < sqrtA ? sqrtA : (sqrtPriceX96 > sqrtB ? sqrtB : sqrtPriceX96);

        uint256 v1 = uint256(p) - sqrtA;
        uint256 v0 = Math.mulDiv(uint256(sqrtB) - p, p, sqrtB);
        uint256 total = v0 + v1;
        if (total == 0) return 0;

        return quoteIsToken0 ? (v0 * 10_000) / total : (v1 * 10_000) / total;
    }

    /// @notice The liquidity an add of `amount0`/`amount1` can support.
    /// @dev Uniswap's `LiquidityAmounts.getLiquidityForAmounts`, written out
    ///      rather than vendored so the file has no dependency outside
    ///      OpenZeppelin. The in-range branch takes the MINIMUM of the two sides,
    ///      which is what leaves a residue on the other one - and that residue is
    ///      why the splitter parks rather than re-splits.
    function liquidityForAmounts(
        uint160 sqrtPriceX96,
        uint160 sqrtA,
        uint160 sqrtB,
        uint256 amount0,
        uint256 amount1
    ) internal pure returns (uint128) {
        if (sqrtA >= sqrtB) revert RangeInvalid();
        if (sqrtPriceX96 == 0) revert PriceZero();

        uint256 liq;
        if (sqrtPriceX96 <= sqrtA) {
            liq = _liquidityFor0(sqrtA, sqrtB, amount0);
        } else if (sqrtPriceX96 < sqrtB) {
            uint256 l0 = _liquidityFor0(sqrtPriceX96, sqrtB, amount0);
            uint256 l1 = _liquidityFor1(sqrtA, sqrtPriceX96, amount1);
            liq = l0 < l1 ? l0 : l1;
        } else {
            liq = _liquidityFor1(sqrtA, sqrtB, amount1);
        }
        if (liq > type(uint128).max) revert LiquidityOverflow();
        return uint128(liq);
    }

    /// @notice The amount of currency1 that moves `sqrtPriceX96` by 100%.
    /// @dev `delta1 = L * dSqrtP`, so a swap of `x * depth1` moves the sqrt price
    ///      by `x`. This is the denominator the sandwich cap is expressed in, and
    ///      it is the reason one ppm number covers pools of any size: the ladder
    ///      in `HookedSandwichLadderTest` returns the SAME ppm figures on a pool
    ///      11x deeper.
    function depth1(uint128 liquidity, uint160 sqrtPriceX96) internal pure returns (uint256) {
        if (sqrtPriceX96 == 0) revert PriceZero();
        return Math.mulDiv(liquidity, sqrtPriceX96, Q96);
    }

    /// @notice The amount of currency0 that halves `sqrtPriceX96`.
    /// @dev `delta0 = L * (1/sqrtP_new - 1/sqrtP_old)`. To FIRST ORDER a swap of
    ///      `x * depth0` moves the sqrt price by `-x`, which is what makes this
    ///      the mirror of {depth1} on one ppm axis. The two are not exactly
    ///      symmetric at large `x`; the cap is 5,000 ppm, where the second-order
    ///      term is 0.5% of the first.
    function depth0(uint128 liquidity, uint160 sqrtPriceX96) internal pure returns (uint256) {
        if (sqrtPriceX96 == 0) revert PriceZero();
        return Math.mulDiv(liquidity, Q96, sqrtPriceX96);
    }

    function _liquidityFor0(uint160 a, uint160 b, uint256 amount0) private pure returns (uint256) {
        if (amount0 == 0) return 0;
        return Math.mulDiv(amount0, Math.mulDiv(a, b, Q96), uint256(b) - a);
    }

    function _liquidityFor1(uint160 a, uint160 b, uint256 amount1) private pure returns (uint256) {
        if (amount1 == 0) return 0;
        return Math.mulDiv(amount1, Q96, uint256(b) - a);
    }
}
