// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {TickMath} from "v4-core/libraries/TickMath.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {IArgusV6PriceReader} from "../../src/interfaces/IArgusV6PriceReader.sol";
import {PriceRead, PricePoolSpec} from "../../src/types/ArgusV6Types.sol";
import {ArgusV6PriceMath} from "../../src/libraries/ArgusV6PriceMath.sol";
import {ProtoV4PriceRecorder} from "./ProtoV4PriceRecorder.sol";

/// @title ProtoV4RecordedTwapReader - TEST-ONLY PROTOTYPE (run D1, models M2 / M3). NOT AUDITED. NOT FOR DEPLOYMENT.
/// @notice The reader of kind "V4_RECORDED_TWAP": a TWAP over a ProtoV4PriceRecorder's samples of one v4 pool. Not
///         current-price-only, so the registry lets it be a primary and price alone (band 0).
///         Spec shape (no QuoteRegistry change): `factory` = the recorder (the venue), `pool` = the quote asset (the
///         recorder's feed key), `v4Key` all zero (the registry refuses a key with a hook, `V4PoolHasHook`, and would
///         derive and compare a key's id; the recorder holds the full key instead), `twapWindow` >= 600 s,
///         `minLiquidity` > 0. `confirm` returns pool = the recorder, poolId = the v4 pool id, and the pool's two
///         currencies, then the registry checks the quote is one and the other is an admitted $1 quote.
///         Per read: the window's history exists; at least the feed's `minSamples` samples inside it; the latest sample
///         no older than the feed's `maxAge`; the latest sampled liquidity >= `minLiquidity`; and (M3) the price
///         inside the feed's Safe-set band when one is set. Any failure reverts, which the registry reads as "this
///         pool is left out" (Portal path: priceUsd ok = false; bond path: no write, ok = false).
contract ProtoV4RecordedTwapReader is IArgusV6PriceReader {
    bytes32 public constant KIND = "V4_RECORDED_TWAP";
    uint32 public constant MIN_WINDOW = 600;

    error TooFewSamples(uint32 samples, uint32 required);
    error Stale(uint32 age, uint32 maxAge);
    error OutsideBand(uint256 price, uint128 lo, uint128 hi);

    function venueKind() external pure returns (bytes32) {
        return KIND;
    }

    function currentPriceOnly() external pure returns (bool) {
        return false;
    }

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
        ProtoV4PriceRecorder rec = ProtoV4PriceRecorder(factory);
        poolId = rec.feedOfAsset(s.pool);
        if (poolId == bytes32(0)) revert PoolNotConfirmed();
        (Currency c0, Currency c1,,,) = rec.keyOf(poolId);
        // Registration needs a readable history now (the Safe sets a route only after the feed has a full window).
        rec.consult(poolId, s.twapWindow);
        return (factory, poolId, Currency.unwrap(c0), Currency.unwrap(c1));
    }

    function read(PriceRead calldata r) external view returns (uint256 price) {
        if (r.twapWindow < MIN_WINDOW) revert BadWindow();
        (int24 meanTick, uint32 samples, uint32 age, uint128 liq, ProtoV4PriceRecorder.Feed memory f) =
            ProtoV4PriceRecorder(r.pool).consult(r.poolId, r.twapWindow);
        if (samples < f.minSamples) revert TooFewSamples(samples, f.minSamples);
        if (age > f.maxAge) revert Stale(age, f.maxAge);
        if (liq < r.minLiquidity) revert LiquidityTooLow(liq, r.minLiquidity);
        price = ArgusV6PriceMath.usdPerWholeToken(
            TickMath.getSqrtPriceAtTick(meanTick), r.quoteIsToken0, r.quoteDecimals, r.usdDecimals
        );
        if (price == 0) revert NoPrice();
        if (f.bandHi != 0 && (price < f.bandLo || price > f.bandHi)) revert OutsideBand(price, f.bandLo, f.bandHi);
    }
}
