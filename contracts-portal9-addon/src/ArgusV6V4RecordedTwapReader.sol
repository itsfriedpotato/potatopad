// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {TickMath} from "v4-core/libraries/TickMath.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {IArgusV6PriceReader} from "argus-v6/interfaces/IArgusV6PriceReader.sol";
import {PriceRead, PricePoolSpec} from "argus-v6/types/ArgusV6Types.sol";
import {ArgusV6PriceMath} from "argus-v6/libraries/ArgusV6PriceMath.sol";
import {ArgusV6V4PriceRecorder} from "./ArgusV6V4PriceRecorder.sol";

/// @title ArgusV6V4RecordedTwapReader - the reader of kind "V4_RECORDED_TWAP" (add-on, run D2, model M3)
/// @notice A time-weighted mean over a recorder's samples of one v4 pool, accepted only inside the Safe's band. Not
///         current-price-only, so the registry lets it be a primary and price alone (band 0, one pool).
///
///         THE SPEC. `factory` = the recorder (the venue), `pool` = the asset (the recorder's feed key), `v4Key` all
///         zero, `twapWindow` >= 600 s, `minLiquidity` > 0 (the registry requires it). The key stays in the recorder
///         because the registry refuses a hooked `v4Key` (`V4PoolHasHook`); the recorder's hook allowlist takes that
///         rule's place (design §6.1; for the auditor's sign-off, AF-350).
///
///         WHAT THE REGISTRY THEN DOES. It stores (reader, kind, recorder, pool id, quoteIsToken0, usdDecimals, window,
///         minLiquidity), requires the quote to be `token0` or `token1` and the other to be an admitted USD quote. The
///         counter returned is always USDC: for a native-counter pool the reader returns (USDC, asset), which keeps the
///         pool's own order (native is always currency0), so `quoteIsToken0` is right for the pool's price.
///
///         THE READ. A pure view over the recorder's storage. It NEVER reads the live pool (design §6.2): the bond path
///         runs inside a TaxHook's `afterSwap`, with the PoolManager unlocked, where a live price may be the swapper's.
///         It reverts, which the registry reads as "left out", when the recorder refuses (short history, too few
///         samples, stale, the latest or the window's harmonic-mean liquidity under the feed's floor) or when: the window
///         is under 600 s; no band is set; the latest or the harmonic-mean liquidity is under the route's `minLiquidity`;
///         the price is outside the band.
///
///         NATIVE COUNTER. Native USDC has 18 decimals, so the read prices it with counter decimals 18 in place of the
///         registry's 6 for USDC: `base` in `usdPerWholeToken` is then 10^12 smaller, which is exactly the rescale.
contract ArgusV6V4RecordedTwapReader is IArgusV6PriceReader {
    bytes32 public constant KIND = "V4_RECORDED_TWAP";
    /// @notice Design §6.5: kept as a floor; for an arbitraged pool a longer window multiplies an attacker's pushes.
    uint32 public constant MIN_WINDOW = 600;
    uint8 internal constant NATIVE_DECIMALS = 18;

    error BandNotSet();
    error OutsideBand(uint256 price, uint128 lo, uint128 hi);

    function venueKind() external pure returns (bytes32) {
        return KIND;
    }

    function currentPriceOnly() external pure returns (bool) {
        return false;
    }

    /// @notice Refuses until the feed can serve the window: `consult` must pass (history, samples, age, floor) and the
    ///         band must be set.
    function confirm(address factory, PricePoolSpec calldata s)
        external
        view
        returns (address pool, bytes32 poolId, address token0, address token1)
    {
        if (
            s.pool == address(0) || s.twapWindow < MIN_WINDOW || Currency.unwrap(s.v4Key.currency0) != address(0)
                || Currency.unwrap(s.v4Key.currency1) != address(0) || s.v4Key.fee != 0 || s.v4Key.tickSpacing != 0
                || address(s.v4Key.hooks) != address(0)
        ) revert BadPoolSpec();
        ArgusV6V4PriceRecorder rec = ArgusV6V4PriceRecorder(factory);
        ArgusV6V4PriceRecorder.Feed memory f = rec.feed(s.pool);
        if (f.poolId == bytes32(0)) revert PoolNotConfirmed();
        (,,,, uint128 hi,) = rec.consult(s.pool, s.twapWindow);
        if (hi == 0) revert BandNotSet();
        PoolKey memory key = rec.keyOf(s.pool);
        token0 = f.nativeCounter ? rec.usdc() : Currency.unwrap(key.currency0);
        return (factory, f.poolId, token0, Currency.unwrap(key.currency1));
    }

    function read(PriceRead calldata r) external view returns (uint256 price) {
        if (r.twapWindow < MIN_WINDOW) revert BadWindow();
        ArgusV6V4PriceRecorder rec = ArgusV6V4PriceRecorder(r.pool);
        address asset = rec.assetOfPool(r.poolId);
        if (asset == address(0)) revert PoolNotConfirmed();
        (int24 meanTick, uint128 harmonicLiq, uint128 latestLiq, uint128 lo, uint128 hi, bool nativeCounter) =
            rec.consult(asset, r.twapWindow);
        if (hi == 0) revert BandNotSet();
        if (latestLiq < r.minLiquidity) revert LiquidityTooLow(latestLiq, r.minLiquidity);
        if (harmonicLiq < r.minLiquidity) revert LiquidityTooLow(harmonicLiq, r.minLiquidity);
        price = ArgusV6PriceMath.usdPerWholeToken(
            TickMath.getSqrtPriceAtTick(meanTick),
            r.quoteIsToken0,
            r.quoteDecimals,
            nativeCounter ? NATIVE_DECIMALS : r.usdDecimals
        );
        if (price == 0) revert NoPrice();
        if (price < lo || price > hi) revert OutsideBand(price, lo, hi);
    }
}
