// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice Minimal views of the two TWAP venues' pools and factories (R-QR-3 venue table). Shapes measured on Arc
///         mainnet at block 23,926,200: Uniswap v3 slot0 returns 7 words, Aero Lite slot0 returns 6.

/// @notice Shared by both TWAP venues: same `observe` signature and return shape.
interface ITwapPoolLike {
    function token0() external view returns (address);
    function token1() external view returns (address);
    function observe(uint32[] calldata secondsAgos)
        external
        view
        returns (int56[] memory tickCumulatives, uint160[] memory secondsPerLiquidityCumulativeX128s);
}

/// @notice Uniswap v3 pool: slot0 has 7 fields; factory lookup by `uint24 fee`.
interface IUniV3PoolLike is ITwapPoolLike {
    function fee() external view returns (uint24);
    function slot0()
        external
        view
        returns (
            uint160 sqrtPriceX96,
            int24 tick,
            uint16 observationIndex,
            uint16 observationCardinality,
            uint16 observationCardinalityNext,
            uint8 feeProtocol,
            bool unlocked
        );
}

/// @notice Aero Lite (concentrated liquidity) pool: slot0 has 6 fields; factory lookup by `int24 tickSpacing`.
interface IAeroLitePoolLike is ITwapPoolLike {
    function tickSpacing() external view returns (int24);
    function slot0()
        external
        view
        returns (
            uint160 sqrtPriceX96,
            int24 tick,
            uint16 observationIndex,
            uint16 observationCardinality,
            uint16 observationCardinalityNext,
            bool unlocked
        );
}

interface IUniV3FactoryLike {
    function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address);
}

interface IAeroLiteFactoryLike {
    function getPool(address tokenA, address tokenB, int24 tickSpacing) external view returns (address);
}
