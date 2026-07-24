// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

interface IPoolSwap {
    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96, bytes calldata data)
        external
        returns (int256 amount0, int256 amount1);
}

/// @dev Fork-test helper ONLY (scripts/prove-band-fix.ts): buys token1 with
///      token0 (WETH) directly against a V3 pool, paying the callback from its
///      own WETH balance. Never deployed to a live network.
contract BandProofTrader {
    address internal constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;
    address internal pendingPool;

    /// @param recipient fresh wallet per buy — the launch tokens enforce a 5%
    ///        max-wallet during their (long) anti-snipe window, so piling every
    ///        simulated buy into one address would revert on the token, not the pool.
    function buy(address pool, address recipient, int256 wethIn, uint160 limit)
        external
        returns (int256 a0, int256 a1)
    {
        pendingPool = pool;
        (a0, a1) = IPoolSwap(pool).swap(recipient, true, wethIn, limit, "");
        pendingPool = address(0);
    }

    /// @dev Sells `tokenIn` (token1) for WETH — the price-DOWN direction, used to
    ///      prove a round trip back through the wall stays orderly.
    function sell(address pool, address tokenIn, int256 amountIn, uint160 limit)
        external
        returns (int256 a0, int256 a1)
    {
        pendingPool = pool;
        pendingToken1 = tokenIn;
        (a0, a1) = IPoolSwap(pool).swap(address(this), false, amountIn, limit, "");
        pendingPool = address(0);
        pendingToken1 = address(0);
    }

    address internal pendingToken1;

    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata) external {
        require(msg.sender == pendingPool, "bad callback");
        if (amount0Delta > 0) IERC20(WETH).transfer(msg.sender, uint256(amount0Delta));
        if (amount1Delta > 0) IERC20(pendingToken1).transfer(msg.sender, uint256(amount1Delta));
    }
}
