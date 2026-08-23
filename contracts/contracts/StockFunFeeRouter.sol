// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {HigherFeeRouter, IUpSwapRouter} from "./HigherFeeRouter.sol";

/// @notice HyperSwap keys pools by `fee` (uint24), the Uniswap way. up. keys
///         them by `tickSpacing` (int24). Same struct otherwise, same position
///         in the argument list, and both hold 10000 for a 1% pool — which is
///         exactly why this is worth writing down rather than trusting: the two
///         are indistinguishable at a glance and mean different things.
interface IHyperSwapRouter {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 deadline;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    function exactInputSingle(ExactInputSingleParams calldata params)
        external
        payable
        returns (uint256 amountOut);
}

/// @title StockFunFeeRouter — stock.fun's buy-side protocol fee.
///
/// @notice {HigherFeeRouter} with the swap re-shaped for HyperSwap. Everything
///         that makes the fee safe is inherited unchanged and deliberately not
///         re-implemented: the fee is taken AFTER the swap so an arbitrary fee
///         recipient never gets a hook inside the buyer's transaction, a
///         partially-filled buy refunds the buyer and is billed only on what
///         actually traded, a rejecting recipient parks the fee rather than
///         bricking the buy, and the rate is bounded by a constant the owner
///         cannot raise.
///
///         ## What this fee is, and what it is not
///
///         This is the launchpad's own cut, charged on the ETH going in. It is
///         NOT the pool's 1% swap fee — that one belongs to the pool, accrues to
///         the locked position on every trade anywhere, and is split with
///         holders by the locker. Nothing here touches it.
///
///         The consequence worth being honest about: this only earns on buys
///         routed through it. A buy made directly on HyperSwap, or through an
///         aggregator, reaches the pool without passing this contract and pays
///         it nothing. It is a fee on our own order flow.
contract StockFunFeeRouter is HigherFeeRouter {
    constructor(
        address swapRouter_,
        address weth_,
        address feeRecipient_,
        uint16 buyFeeBps_,
        address owner_
    ) HigherFeeRouter(IUpSwapRouter(swapRouter_), weth_, feeRecipient_, buyFeeBps_, owner_) {}

    /// @inheritdoc HigherFeeRouter
    /// @dev `poolKey` is the FEE here (10000 = 1%), not a tick spacing.
    function _routeSwap(
        address token,
        int24 poolKey,
        address recipient,
        uint256 deadline,
        uint256 swapIn,
        uint256 amountOutMinimum
    ) internal override returns (uint256) {
        return IHyperSwapRouter(address(upRouter)).exactInputSingle{value: swapIn}(
            IHyperSwapRouter.ExactInputSingleParams({
                tokenIn: weth,
                tokenOut: token,
                fee: uint24(int24(poolKey)),
                recipient: recipient,
                deadline: deadline,
                amountIn: swapIn,
                amountOutMinimum: amountOutMinimum,
                sqrtPriceLimitX96: 0
            })
        );
    }
}
