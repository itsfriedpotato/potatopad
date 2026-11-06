// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MockERC20D} from "../p1a/mocks/MockTokens.sol";

interface IV3SwapCallback {
    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external;
}

/// @notice A Uniswap-v3-style pool for the Zap's constituent legs in the full-line campaign (10-08 implementation
///         review, item 2): exact-input only, at a fixed rate, the output MINTED (both sides are P1a mocks with a public
///         `mint`), the input pulled through the caller's `uniswapV3SwapCallback` exactly as a v3 pool does (the
///         positive delta is what the caller owes; the pool checks it arrived). Only the shape the Zap's `_swapLeg`
///         relies on (`token0`, `token1`, `swap` 0x128acb08, the callback 0xfa461e33) is modelled; price impact is not.
///         `amountOut = amountIn × num / den` for token0 → token1, and `amountIn × den / num` the other way, rounded down.
contract FixedRateV3Pool {
    address public immutable token0;
    address public immutable token1;
    uint256 public immutable num;
    uint256 public immutable den;

    error NotExactInput();
    error NotPaid(uint256 got, uint256 owed);

    constructor(address a, address b, uint256 num_, uint256 den_) {
        (token0, token1) = a < b ? (a, b) : (b, a);
        (num, den) = (num_, den_);
    }

    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160, bytes calldata data)
        external
        returns (int256 amount0, int256 amount1)
    {
        if (amountSpecified <= 0) revert NotExactInput();
        // casting is safe: amountSpecified > 0.
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 amountIn = uint256(amountSpecified);
        (address tin, address tout) = zeroForOne ? (token0, token1) : (token1, token0);
        uint256 out = zeroForOne ? amountIn * num / den : amountIn * den / num;
        MockERC20D(tout).mint(recipient, out);
        // forge-lint: disable-next-line(unsafe-typecast)
        (amount0, amount1) = zeroForOne ? (amountSpecified, -int256(out)) : (-int256(out), amountSpecified);
        uint256 before = IERC20(tin).balanceOf(address(this));
        IV3SwapCallback(msg.sender).uniswapV3SwapCallback(amount0, amount1, data);
        uint256 got = IERC20(tin).balanceOf(address(this)) - before;
        if (got < amountIn) revert NotPaid(got, amountIn);
    }
}
