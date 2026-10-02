// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {IArgusV6PriceReader} from "../interfaces/IArgusV6PriceReader.sol";
import {PriceRead, PriceVenue} from "../types/ArgusV6Types.sol";
import {ArgusV6PriceMath} from "../libraries/ArgusV6PriceMath.sol";

/// @title ArgusV6UniV4SpotReader - Uniswap v4 CURRENT price via `extsload`, cross-check only (R-QR-3, R-QR-4)
/// @notice A v4 current price can be moved and restored inside one transaction, so the registry never lets it price
///         alone, as a primary or as a fallback (R-QR-3). It only enters the median of three or the two-pool band.
///         Per-read check: current in-range liquidity >= `minLiquidity` (v4 keeps no observations, so there is no
///         harmonic mean and no cardinality to check). `r.pool` is the PoolManager; `r.poolId` the derived id.
contract ArgusV6UniV4SpotReader is IArgusV6PriceReader {
    using StateLibrary for IPoolManager;

    function venue() external pure returns (PriceVenue) {
        return PriceVenue.UNI_V4_SPOT;
    }

    function read(PriceRead calldata r) external view returns (uint256 price) {
        if (r.twapWindow != 0) revert BadWindow();
        IPoolManager manager = IPoolManager(r.pool);
        PoolId id = PoolId.wrap(r.poolId);
        (uint160 sqrtPriceX96,,,) = manager.getSlot0(id);
        if (sqrtPriceX96 == 0) revert NoPrice();
        uint128 liquidity = manager.getLiquidity(id);
        if (liquidity < r.minLiquidity) revert LiquidityTooLow(liquidity, r.minLiquidity);
        price = ArgusV6PriceMath.usdPerWholeToken(sqrtPriceX96, r.quoteIsToken0, r.quoteDecimals, r.usdDecimals);
        if (price == 0) revert NoPrice();
    }
}
