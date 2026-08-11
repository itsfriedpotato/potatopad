// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @dev Minimal Slipstream ("up." v3) interfaces — only the functions the up. pad
///      touches. Slipstream is Velodrome's concentrated-liquidity engine and is a
///      FORK of Uniswap V3, not a redeploy of it. The differences are small in
///      count and large in consequence, so they are spelled out here rather than
///      left for a reader to diff against {IUniswapV3}:
///
///      1. **Pools are keyed by `tickSpacing`, not `fee`.** On up.'s live factory
///         the spacing that DEFAULTS to 1% is **2000** — NOT 200, which is what
///         1% maps to on Uniswap V3 and which defaults to 0.3% here. Reusing 200
///         silently lands a new pad pool in the 0.3% tier with no error anywhere.
///
///         Be careful about the direction of that claim, though: spacing sets the
///         fee a pool is BORN with, not the fee it keeps. `tickSpacingToFee` is a
///         creation default, and up.'s `swapFeeManager` can retune any individual
///         pool afterward. That is not theoretical: across up.'s 124 live pools,
///         spacing 200 carries fees of 3000, 10000 AND 9500 depending on the pool.
///         Every one of the 53 spacing-2000 pools is at 1% today, which is why
///         2000 is the right choice, but a pad pool's fee can be changed out from
///         under it later. Read `getSwapFee(pool)` for a live rate; never derive
///         one from spacing.
///
///      2. **`createPool` also initializes.** It takes the starting price and
///         reverts if the pool already exists, so the Uniswap "create, read slot0,
///         maybe initialize" dance collapses into one call with no separate
///         `initialize` on the pool.
///
///      3. **`slot0()` returns 6 fields, not 7** — there is no `feeProtocol`.
///         A 7-element destructure reverts on decode.
///
///      4. **`ticks()` returns 10 fields, not 8** — `stakedLiquidityNet` is
///         inserted at index 2 and `rewardGrowthOutsideX128` at index 5, which
///         pushes `feeGrowthOutside0/1X128` from indices 2,3 to **3,4**. This is
///         the one difference that does not announce itself: get the arity right
///         but the indices wrong and the reads return liquidity where fee growth
///         is expected, mispricing holder rewards silently. See
///         {HigherRewardToken._poolFeeGrowthOutside}.
///
///      5. **Swap fees are dynamic.** Pools carry no hardcoded fee; the factory
///         resolves the live rate from a replaceable fee module at the moment of
///         each swap, bounded base <= live <= cap. Nothing on-chain here depends
///         on the fee being constant, but any OFF-chain code that computes an
///         expected output from a fixed 1% is wrong — quote through the quoter.
///
///      The callback names are unchanged from Uniswap V3 (`uniswapV3SwapCallback`,
///      `uniswapV3MintCallback`), so callback-implementing contracts need no edit.
///
///      Verified against the live Robinhood Chain deployment (chainId 4663):
///      CLFactory 0x1ac9dB4a2608ba45D6127B1737949b51Bb54B7F3,
///      CLPool implementation 0x11725976BF1F38c4aB78d1F480bc5883d70D9dc3,
///      NonfungiblePositionManager 0x07F44c47743A2f36414A82b9F558ECFCf0EEdCEf.

interface ICLFactory {
    /// @dev Note the `int24 tickSpacing` key where Uniswap V3 takes `uint24 fee`.
    function getPool(address tokenA, address tokenB, int24 tickSpacing)
        external
        view
        returns (address pool);

    /// @notice Deploys AND initializes a pool at `sqrtPriceX96`.
    /// @dev Reverts if the pool already exists — there is no "create or return
    ///      existing" behavior and no separate `initialize` step. Callers that
    ///      must tolerate a pre-existing pool have to `getPool` first.
    function createPool(address tokenA, address tokenB, int24 tickSpacing, uint160 sqrtPriceX96)
        external
        returns (address pool);

    /// @notice The base (resting) swap fee for a spacing, in hundredths of a bip.
    ///         2000 -> 10000 (1%) on the live deployment.
    function tickSpacingToFee(int24 tickSpacing) external view returns (uint24 fee);

    /// @notice The LIVE swap fee for a pool, resolved through the fee module.
    ///         May exceed `tickSpacingToFee` up to the module's cap.
    function getSwapFee(address pool) external view returns (uint24 fee);

    /// @notice The cut of an UNSTAKED position's fees diverted to the pool's gauge,
    ///         in units of 1e6. Zero on every pad pool today (no gauge exists), which
    ///         is what lets the locker keep 100% of what the curve earns. If a gauge
    ///         is ever created for a pad pool this can become non-zero and skim fees
    ///         from the locked position — see docs/UP_PORT.md.
    function getUnstakedFee(address pool) external view returns (uint24 fee);
}

interface ICLPool {
    /// @dev SIX fields. Uniswap V3 returns a seventh (`feeProtocol`) before
    ///      `unlocked`; decoding this as seven reverts.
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

    function liquidity() external view returns (uint128);

    /// @notice Liquidity currently staked in the pool's gauge. Zero while no gauge
    ///         exists; a pad position is never staked (staking forwards ALL of its
    ///         fees to voters, which is exactly what the locker exists to prevent).
    function stakedLiquidity() external view returns (uint128);

    /// @notice The pool's gauge, or address(0) when none has been created.
    function gauge() external view returns (address);

    /// @dev Cumulative fees earned per unit of liquidity across ALL of the pool's
    ///      history, in Q128.128. Same semantics as Uniswap V3 — grows on every
    ///      swap, never reset — which is what lets {HigherRewardToken} account
    ///      for fees continuously without waiting for anyone to call `collect`.
    function feeGrowthGlobal0X128() external view returns (uint256);

    function feeGrowthGlobal1X128() external view returns (uint256);

    /// @dev TEN fields against Uniswap V3's eight. `stakedLiquidityNet` (index 2)
    ///      and `rewardGrowthOutsideX128` (index 5) are the Slipstream additions;
    ///      they push `feeGrowthOutside0X128` / `feeGrowthOutside1X128` to indices
    ///      3 and 4. Read those two by NAME through this interface rather than by
    ///      position, and never copy a destructure across from the Uniswap path.
    function ticks(int24 tick)
        external
        view
        returns (
            uint128 liquidityGross,
            int128 liquidityNet,
            int128 stakedLiquidityNet,
            uint256 feeGrowthOutside0X128,
            uint256 feeGrowthOutside1X128,
            uint256 rewardGrowthOutsideX128,
            int56 tickCumulativeOutside,
            uint160 secondsPerLiquidityOutsideX128,
            uint32 secondsOutside,
            bool initialized
        );

    /// @notice The pool's base fee. Informational — the fee actually charged is
    ///         resolved per-swap through the factory's fee module.
    function fee() external view returns (uint24);

    function tickSpacing() external view returns (int24);

    /// @dev Identical signature to Uniswap V3, and the callback is still named
    ///      `uniswapV3SwapCallback`.
    function swap(
        address recipient,
        bool zeroForOne,
        int256 amountSpecified,
        uint160 sqrtPriceLimitX96,
        bytes calldata data
    ) external returns (int256 amount0, int256 amount1);
}

interface ISlipstreamPositionManager {
    /// @dev Against Uniswap V3's MintParams: `fee` becomes `tickSpacing`, and a
    ///      trailing `sqrtPriceX96` is appended (non-zero creates the pool if it
    ///      does not exist yet; the pad always creates the pool itself first, so
    ///      it passes 0).
    struct MintParams {
        address token0;
        address token1;
        int24 tickSpacing;
        int24 tickLower;
        int24 tickUpper;
        uint256 amount0Desired;
        uint256 amount1Desired;
        uint256 amount0Min;
        uint256 amount1Min;
        address recipient;
        uint256 deadline;
        uint160 sqrtPriceX96;
    }

    /// @dev Identical to Uniswap V3.
    struct CollectParams {
        uint256 tokenId;
        address recipient;
        uint128 amount0Max;
        uint128 amount1Max;
    }

    /// @dev Identical to Uniswap V3.
    struct DecreaseLiquidityParams {
        uint256 tokenId;
        uint128 liquidity;
        uint256 amount0Min;
        uint256 amount1Min;
        uint256 deadline;
    }

    function mint(MintParams calldata params)
        external
        payable
        returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1);

    function collect(CollectParams calldata params)
        external
        payable
        returns (uint256 amount0, uint256 amount1);

    function decreaseLiquidity(DecreaseLiquidityParams calldata params)
        external
        payable
        returns (uint256 amount0, uint256 amount1);

    /// @dev Twelve fields, same as Uniswap V3, with `tickSpacing` occupying the
    ///      slot Uniswap uses for `fee`. Because the arity and the positions of
    ///      `token0`/`token1` are unchanged, {PotatoFeeLocker} decodes this
    ///      correctly through its Uniswap-typed interface and needs no port.
    function positions(uint256 tokenId)
        external
        view
        returns (
            uint96 nonce,
            address operator,
            address token0,
            address token1,
            int24 tickSpacing,
            int24 tickLower,
            int24 tickUpper,
            uint128 liquidity,
            uint256 feeGrowthInside0LastX128,
            uint256 feeGrowthInside1LastX128,
            uint128 tokensOwed0,
            uint128 tokensOwed1
        );

    function ownerOf(uint256 tokenId) external view returns (address owner);

    function safeTransferFrom(address from, address to, uint256 tokenId) external;
}
