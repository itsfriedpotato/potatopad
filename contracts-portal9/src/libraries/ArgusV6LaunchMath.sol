// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {LiquidityAmounts} from "v4-periphery/src/libraries/LiquidityAmounts.sol";

/// @title ArgusV6LaunchMath - the Portal's pure launch arithmetic, held OUTSIDE the Portal's runtime (R-POR-12)
/// @notice §5 step 7b (R-MCAP-2: USD start and bond ticks) and step 8 (the single-sided range holding the whole supply).
/// @dev PUBLIC, NOT INTERNAL, on purpose: an internal library function is inlined into the Portal and saves nothing; a
///      public one is reached by DELEGATECALL from this separately deployed library, which takes the bytes out of the
///      Portal (measured: ~2.4 KB of TickMath / FullMath / sqrt / LiquidityAmounts). The functions are pure: they touch
///      no storage and read neither `msg.sender` nor `address(this)`, so crossing the DELEGATECALL cannot change them.
///      Portal 8 did the same with `ArgusV4Curve`, for the same reason. The library has no owner, no state and no
///      upgrade path; the Portal's bytecode is linked to its (CREATE2-deterministic) address.
library ArgusV6LaunchMath {
    /// @dev The opening price would land outside v4's representable range.
    error PriceUnavailable();

    int24 internal constant TICK_SPACING = 200;
    uint256 internal constant TOKEN_SUPPLY = 1e27;

    /// @notice R-MCAP-2: the pool ticks of `startMcapUsd` and `bondMcapUsd` at `priceUsd` (USD per whole quote, 1e18)
    ///         for a quote of `decimals`, snapped to spacing 200. The start never opens BELOW `startMcapUsd` (it rounds
    ///         toward the bond); the bond tick is at or BELOW `bondMcapUsd` (it rounds toward the start), so "at or
    ///         past the bond" is never late. Both are within one tick-spacing of their USD targets.
    /// @param q0 the quote is currency0 (the token's price rises as the pool tick falls).
    function anchorTicks(uint256 startMcapUsd, uint256 bondMcapUsd, uint256 priceUsd, uint8 decimals, bool q0)
        public
        pure
        returns (int24 tickStart, int24 tickBond)
    {
        // T = the floor tick of `quote per token` (raw); the pool tick is T (quote = currency1) or -T (quote = currency0).
        int24 up = _tickOf(startMcapUsd, priceUsd, decimals, true); // >= floor(true tick)
        int24 down = _tickOf(bondMcapUsd, priceUsd, decimals, false); // <= true tick
        if (q0) {
            tickStart = _floorSpacing(-(up + 1));
            tickBond = _ceilSpacing(-down);
        } else {
            tickStart = _ceilSpacing(up + 1);
            tickBond = _floorSpacing(down);
        }
    }

    /// @notice §5 step 8: the single-sided range and liquidity holding the WHOLE supply from the start tick: above the
    ///         price when the token is currency0, below it when the token is currency1.
    function seedRange(bool q0, int24 tickStart)
        public
        pure
        returns (uint160 sqrtStart, int24 tickLower, int24 tickUpper, uint128 liquidity)
    {
        sqrtStart = TickMath.getSqrtPriceAtTick(tickStart);
        if (q0) {
            (tickLower, tickUpper) = (TickMath.minUsableTick(TICK_SPACING), tickStart);
            liquidity = LiquidityAmounts.getLiquidityForAmount1(
                TickMath.getSqrtPriceAtTick(tickLower), sqrtStart, TOKEN_SUPPLY
            );
        } else {
            (tickLower, tickUpper) = (tickStart, TickMath.maxUsableTick(TICK_SPACING));
            liquidity = LiquidityAmounts.getLiquidityForAmount0(
                sqrtStart, TickMath.getSqrtPriceAtTick(tickUpper), TOKEN_SUPPLY
            );
        }
    }

    /// @dev The floor tick of `quote per token` (raw) = mcap * 10^dec / (1e27 * price), from a sqrt price rounded UP
    ///      (`up`: the result is >= the true tick's floor) or DOWN (the result is <= the true tick).
    function _tickOf(uint256 mcap, uint256 price, uint8 dec, bool up) private pure returns (int24) {
        uint256 ratioX128 = up
            ? FullMath.mulDivRoundingUp(mcap * 10 ** dec, 1 << 128, TOKEN_SUPPLY * price)
            : FullMath.mulDiv(mcap * 10 ** dec, 1 << 128, TOKEN_SUPPLY * price);
        uint256 root = Math.sqrt(ratioX128);
        if (up && root * root < ratioX128) ++root;
        uint256 sq = root << 32;
        if (sq < TickMath.MIN_SQRT_PRICE || sq >= TickMath.MAX_SQRT_PRICE) revert PriceUnavailable();
        // casting is safe: MIN_SQRT_PRICE <= sq < MAX_SQRT_PRICE < 2^160, checked above.
        // forge-lint: disable-next-line(unsafe-typecast)
        return TickMath.getTickAtSqrtPrice(uint160(sq));
    }

    function _floorSpacing(int24 t) private pure returns (int24) {
        int24 q = t / TICK_SPACING;
        if (t % TICK_SPACING < 0) --q;
        return q * TICK_SPACING;
    }

    function _ceilSpacing(int24 t) private pure returns (int24) {
        int24 q = t / TICK_SPACING;
        if (t % TICK_SPACING > 0) ++q;
        return q * TICK_SPACING;
    }
}
