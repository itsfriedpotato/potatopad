// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {PotatoRewardToken} from "./PotatoRewardToken.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @notice Kittenswap runs **Algebra Integral**, not a Uniswap fork, so its
///         params carry a `deployer` field the Uniswap struct does not have and
///         no `fee` field at all — Algebra pools are keyed by the token pair
///         alone. Selector 0x1679c792, confirmed against the deployed router.
interface IAlgebraSwapRouter {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        address deployer;
        address recipient;
        uint256 deadline;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 limitSqrtPrice;
    }

    function exactInputSingle(ExactInputSingleParams calldata params)
        external
        payable
        returns (uint256 amountOut);
}

/// @title StockFunToken — a launch whose holders are paid in a real-world asset.
///
/// @notice {PotatoRewardToken} with one thing changed: instead of handing a
///         claimer the swap fees it accrued, this buys the token's REFLECTED
///         asset with them and sends that. Hold the coin, get paid in tokenized
///         NVIDIA.
///
///         ## Accrual is still denominated in the fee currency
///
///         Only the payout changes. A holder's share is still settled against
///         the pool's fee growth at the instant it happens, which is what makes
///         attribution exact — you earn for the swaps that occur while you hold,
///         second by second, and selling never forfeits what you already earned.
///
///         Converting at COLLECT time instead would break that: what a holder is
///         owed would depend on the price at some unrelated future moment, and
///         two people who held identically would be paid differently based on
///         when a crank happened to run. Converting at CLAIM keeps the ledger in
///         one unit and makes the swap a delivery detail.
///
///         ## Slippage is the claimer's, by construction
///
///         The reflected asset is likely to be thin — wNVDAx has a few thousand
///         dollars of paired liquidity, on a different DEX from the one this
///         token launches into. So the swap runs inside the claimer's own
///         transaction with their own `minOut`, and a bad fill costs only them.
///         It cannot block anyone else's claim and it never touches the accrued
///         balances of holders who have not claimed.
///
///         {claim} takes the trade at whatever the pool offers, which is the
///         "just pay me" path. {claimMin} is the same thing with a floor, and is
///         what a frontend should call. If the reflected market is unusable, a
///         holder can always {claimRaw} and take the fee currency instead —
///         their earnings are never stranded behind a broken pool.
contract StockFunToken is PotatoRewardToken {
    using SafeERC20 for IERC20;

    /// @notice What holders are paid in. Immutable: the deal a buyer saw at
    ///         launch cannot be changed afterwards.
    address public immutable reflected;

    /// @notice The router that can trade {reflected}. Not necessarily the DEX
    ///         this token launched on — wNVDAx trades on Kittenswap, not HyperSwap.
    address public immutable reflectedRouter;

    /// @dev Set for the duration of one claim so {_payout} knows the floor the
    ///      caller asked for, and cleared before the call returns. Plain storage
    ///      rather than transient because this compiles for Paris, not Cancun.
    uint256 private _minOut;

    /// @dev Set for one call by {claimRaw}.
    bool private _rawPayout;

    event ReflectedPaid(address indexed account, uint256 feeCurrencyIn, uint256 reflectedOut);

    error ReflectedSwapFailed();

    constructor(
        string memory name_,
        string memory symbol_,
        uint256 supply_,
        address pad_,
        address positionManager_,
        address locker_,
        uint256 maxWallet_,
        uint256 antiSnipeBlocks_,
        address weth_,
        address reflected_,
        address reflectedRouter_
    )
        PotatoRewardToken(
            name_, symbol_, supply_, pad_, positionManager_, locker_, maxWallet_, antiSnipeBlocks_, weth_
        )
    {
        reflected = reflected_;
        reflectedRouter = reflectedRouter_;
    }

    /// @notice Claim, with a floor on the reflected asset received.
    /// @dev The floor is the only protection against a thin pool, and a frontend
    ///      should always quote and pass one. Plain {claim} accepts any fill.
    function claimMin(uint256 minReflectedOut) external nonReentrant returns (uint256 amount) {
        _minOut = minReflectedOut;
        // Cleared unconditionally, including on the revert path, so a failed
        // claim can never leave a floor set for somebody else's.
        amount = _claim();
        _minOut = 0;
    }

    /// @notice Claim in the fee currency instead, ignoring the reflected asset.
    /// @dev The escape hatch. If the reflected market is illiquid, paused, or
    ///      simply gone, a holder's earnings must not be stranded behind it.
    function claimRaw() external nonReentrant returns (uint256 amount) {
        _rawPayout = true;
        amount = _claim();
        _rawPayout = false;
    }

    /// @dev Buys {reflected} with the claimer's accrued fees and forwards it.
    ///      Falls back to nothing clever: if the swap cannot fill, the whole
    ///      claim reverts and the holder keeps their claimable balance intact.
    function _payout(address to, uint256 amount) internal override {
        if (_rawPayout || reflected == address(0) || reflectedRouter == address(0)) {
            return super._payout(to, amount);
        }

        IERC20(address(weth)).forceApprove(reflectedRouter, amount);
        uint256 out = IAlgebraSwapRouter(reflectedRouter).exactInputSingle(
            IAlgebraSwapRouter.ExactInputSingleParams({
                tokenIn: address(weth),
                tokenOut: reflected,
                // address(0) selects Algebra's default pool deployer.
                deployer: address(0),
                recipient: to,
                deadline: block.timestamp,
                amountIn: amount,
                amountOutMinimum: _minOut,
                limitSqrtPrice: 0
            })
        );
        if (out == 0) revert ReflectedSwapFailed();
        emit ReflectedPaid(to, amount, out);
    }
}
