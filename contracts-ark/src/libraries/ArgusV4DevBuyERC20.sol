// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

import {V4PoolKey} from "../ArgusV4FeeLocker.sol";
import {IV4PoolManager, IV4StateView, V4SwapParams} from "../types/ArgusV4Types.sol";
import {TickMath} from "./TickMath.sol";
import {ArgusConstants} from "../types/ArgusTypes.sol";

/// @notice The opening buy under an admitted, per-launch quote asset.
///
/// @dev Same shape as {ArgusV4DevBuy} - external library, DELEGATECALL-only,
///      no immutables of its own - with every native-balance site from that
///      library replaced per SPEC_PORTAL6.md §2.2's table: `msg.value`
///      becomes a pulled ERC-20 amount, `address(this).balance` becomes
///      `IERC20(quote).balanceOf(address(this))`, and the refund is a
///      `safeTransfer` rather than a native `call{value}`.
library ArgusV4DevBuyERC20 {
    using SafeERC20 for IERC20;

    event DevBuy(address indexed token, address indexed creator, uint256 quoteIn, uint256 tokensOut);

    error QuoteConsumed();
    error DevBuyExceedsCap();
    error NotSingleSided();

    /// @notice The pull delivered fewer units than declared.
    /// @dev SPEC_PORTAL6.md §1.4 named fee-on-transfer as "only measurable by
    ///      a probe transfer, which needs quote the Portal never holds" and
    ///      accepted it unchecked. That reasoning no longer applies here: this
    ///      library's whole job is to PULL the quote via `safeTransferFrom`
    ///      before it does anything else, which makes the probe free - the
    ///      pull IS the probe. Checked for EVERY approved quote, the default
    ///      included (SPEC_PORTAL6_ADMISSION.md §0): it is a correctness check
    ///      on what actually arrived, which governance approving the token
    ///      says nothing about.
    error FeeOnTransferQuote();

    uint24 private constant POOL_FEE = 10_000;
    int24 private constant TICK_SPACING = 200;
    uint160 private constant MIN_SQRT_LIMIT = TickMath.MIN_SQRT_RATIO + 1;
    uint160 private constant MAX_SQRT_LIMIT = TickMath.MAX_SQRT_RATIO - 1;

    int24 internal constant DEV_BUY_MAX_TICK_MOVE = 13_863;

    /// @dev `msg.sender` under DELEGATECALL is the Portal's own caller - the
    ///      creator - so the pull below is `safeTransferFrom(creator, ...)`
    ///      with no separate "who is paying" argument needed.
    function devBuy(
        address token,
        address hook,
        uint256 supply,
        IV4PoolManager poolManager,
        uint16 devBuyMaxBps,
        address quote,
        uint256 offered
    ) external {
        if (offered == 0) revert QuoteConsumed();

        uint256 quoteBefore = IERC20(quote).balanceOf(address(this));
        uint256 tokenBefore = IERC20(token).balanceOf(address(this));

        IERC20(quote).safeTransferFrom(msg.sender, address(this), offered);
        uint256 received = IERC20(quote).balanceOf(address(this)) - quoteBefore;
        if (received != offered) revert FeeOnTransferQuote();

        bytes memory ret = poolManager.unlock(abi.encode(token, hook, quote, offered));
        uint256 reportedSpend = abi.decode(ret, (uint256));

        if (IERC20(quote).balanceOf(address(this)) + reportedSpend != quoteBefore + offered) {
            revert QuoteConsumed();
        }
        if (reportedSpend > offered) revert QuoteConsumed();

        uint256 tokensOut = IERC20(token).balanceOf(address(this)) - tokenBefore;
        if (tokensOut > (supply * devBuyMaxBps) / ArgusConstants.BPS) revert DevBuyExceedsCap();

        emit DevBuy(token, msg.sender, reportedSpend, tokensOut);
        IERC20(token).safeTransfer(msg.sender, tokensOut);

        uint256 refund = offered - reportedSpend;
        if (refund != 0) IERC20(quote).safeTransfer(msg.sender, refund);
    }

    /// @dev The quote rides the unlock payload - nothing is read from Portal
    ///      storage or immutables, because under a per-launch quote there is
    ///      no single immutable to read.
    function unlockBody(bytes calldata data, IV4PoolManager poolManager, IV4StateView stateView)
        external
        returns (bytes memory)
    {
        (address token, address hook, address quote, uint256 offered) =
            abi.decode(data, (address, address, address, uint256));

        bool tokenIsToken0 = uint160(token) < uint160(quote);
        (address c0, address c1) = tokenIsToken0 ? (token, quote) : (quote, token);
        V4PoolKey memory key =
            V4PoolKey({currency0: c0, currency1: c1, fee: POOL_FEE, tickSpacing: TICK_SPACING, hooks: hook});

        int256 delta = _swap(poolManager, stateView, key, !tokenIsToken0, offered);

        (int128 quoteDelta, int128 tokenDelta) = tokenIsToken0
            ? (int128(delta), int128(delta >> 128))
            : (int128(delta >> 128), int128(delta));
        if (quoteDelta > 0 || tokenDelta < 0) revert NotSingleSided();

        uint256 owed = uint256(uint128(-quoteDelta));

        poolManager.sync(quote);
        IERC20(quote).safeTransfer(address(poolManager), owed);
        poolManager.settle();

        poolManager.take(tokenIsToken0 ? key.currency0 : key.currency1, address(this), uint256(uint128(tokenDelta)));

        return abi.encode(owed);
    }

    function _swap(
        IV4PoolManager poolManager,
        IV4StateView stateView,
        V4PoolKey memory key,
        bool zeroForOne,
        uint256 offered
    ) private returns (int256) {
        return poolManager.swap(
            key,
            V4SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: -int256(offered),
                sqrtPriceLimitX96: _priceLimit(stateView, zeroForOne, keccak256(abi.encode(key)))
            }),
            ""
        );
    }

    function _priceLimit(IV4StateView stateView, bool zeroForOne, bytes32 poolId) private view returns (uint160) {
        (, int24 tickNow,,) = stateView.getSlot0(poolId);
        int24 limitTick = zeroForOne ? tickNow - DEV_BUY_MAX_TICK_MOVE : tickNow + DEV_BUY_MAX_TICK_MOVE;
        if (limitTick < TickMath.MIN_TICK) limitTick = TickMath.MIN_TICK;
        if (limitTick > TickMath.MAX_TICK) limitTick = TickMath.MAX_TICK;
        uint160 limit = TickMath.getSqrtRatioAtTick(limitTick);
        if (limit < MIN_SQRT_LIMIT) return MIN_SQRT_LIMIT;
        if (limit > MAX_SQRT_LIMIT) return MAX_SQRT_LIMIT;
        return limit;
    }
}
