// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {IArgusV6Zap, IArgusV6Basket, IArgusV6BasketFactory} from "./interfaces/IArgusV6Baskets.sol";
import {ArgusV6SafeOwned} from "./base/ArgusV6SafeOwned.sol";

/// @dev The Uniswap v3 pool swap, shared by both whitelisted venue kinds (Uniswap v3 and Aero Lite CL): selector
///      0x128acb08 and the `uniswapV3SwapCallback` (0xfa461e33) callback, both found in the deployed pool code on Arc
///      at block 23,926,200 (report, Zap section).
interface IV3SwapPool {
    function token0() external view returns (address);
    function token1() external view returns (address);
    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96, bytes calldata)
        external
        returns (int256 amount0, int256 amount1);
}

/// @title ArgusV6Zap - buy or sell a basket-quoted launch in one transaction (PRD §6.16, R-BSK-5)
/// @notice BUY: pull `payAmount` of USDC (or a constituent) -> buy every other constituent on its Safe-whitelisted
///         pool (per-leg `minOut`) -> mint `basketAmount` -> swap it exact-in on the v4 launch pool -> deliver the
///         launch tokens to `recipient` (`minTokensOut`). SELL: the reverse, optionally ending in USDC or one
///         constituent (per-leg `minOut`, total `minOut`).
///         Stateless: everything left over (pay token, constituents, basket) goes back to `msg.sender` in the same
///         transaction. No standing approvals: the basket is approved for exactly what `mint` pulls and the allowance
///         is cleared after; pools are paid in their own callbacks / settle. No Argus fee. `deadline`.
///         Admin power (§7 "Set the Zap's whitelisted pools"): the Safe's instant `setPoolWhitelisted`. It reaches no
///         existing launch and no funds held between transactions. Within a zap a whitelisted pool is paid whatever its
///         callback asks in the leg's input token, so a bad pool can take up to the call's slack (on a buy, the pay
///         token not yet spent by earlier legs, `payAmount` less what the earlier legs used) and fail the leg's `minOut`
///         or the mint; that is why the whitelist holds standard Uniswap v3 and Aero Lite pools only (AF-103, AF-105).
/// @dev v2.24 §0.16 (IA2-004): in `sell` the seller's launch tokens never sit at the Zap. They are settled to the
///      PoolManager straight from the seller (`transferFrom(seller -> PoolManager)` between `sync` and `settle`) inside
///      the Zap's unlock, AFTER the launch swap, so the seller still holds them when the hook accrues the sell's
///      dividend slice in `afterSwap` and keeps its pro-rata share, exactly as a direct seller does. The Zap is not
///      excluded from dividends (§5 step 6) and never holds a launch token during a zap, so it earns no claim from one.
///      A launch token sent to the Zap outside a zap is §15.24's accepted stray.
///      The launch leg runs on the PoolKey the caller names; the Zap only requires one side to be a basket the
///      BasketFactory created. A pool whose hook misbehaves can only cost the caller who chose it (the Zap holds
///      nothing between calls). Constituent legs are Uniswap-v3-style pools only (both day-1 TWAP venues); a v4
///      constituent leg is not supported in P2b.
contract ArgusV6Zap is IArgusV6Zap, IUnlockCallback, ArgusV6SafeOwned, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    /// @notice The pay / out token besides the constituents (R-BSK-5 "USDC (or any constituent)").
    address public constant USDC = 0x3600000000000000000000000000000000000000;
    /// @dev Transient slots for the v3 callback: the pool being swapped and the token it must be paid in.
    bytes32 internal constant ACTIVE_POOL_SLOT = keccak256("argus.v6.zap.activePool");
    bytes32 internal constant ACTIVE_IN_SLOT = keccak256("argus.v6.zap.activeIn");

    // forge-lint: disable-start(screaming-snake-case-immutable)
    IPoolManager public immutable poolManager;
    IArgusV6BasketFactory public immutable basketFactory;
    // forge-lint: disable-end(screaming-snake-case-immutable)

    mapping(address pool => bool) public isWhitelisted;

    constructor(address safe_, IPoolManager poolManager_, IArgusV6BasketFactory basketFactory_) ArgusV6SafeOwned(safe_) {
        if (address(poolManager_) == address(0) || address(basketFactory_) == address(0)) revert ZeroAddress();
        poolManager = poolManager_;
        basketFactory = basketFactory_;
    }

    /// @notice §7: Safe-only, instant, emits old and new.
    function setPoolWhitelisted(address pool, bool allowed) external onlySafe {
        if (pool == address(0)) revert ZeroAddress();
        emit PoolWhitelistSet(pool, isWhitelisted[pool], allowed);
        isWhitelisted[pool] = allowed;
    }

    // ================================================================ buy
    function buy(BuyParams calldata p) external nonReentrant returns (uint256 tokensOut) {
        // forge-lint: disable-next-line(block-timestamp) -- a user deadline: seconds of validator skew are immaterial
        if (block.timestamp > p.deadline) revert Expired();
        if (p.payAmount == 0 || p.basketAmount == 0) revert ZeroAmount();
        (IArgusV6Basket basket, address token, bool basketIs0) = _sides(p.launchKey);
        address[] memory cs = basket.constituents();
        address pay = p.payToken;
        _checkEnd(pay, cs);
        if (p.legs.length != cs.length) revert BadLeg(cs.length);
        IERC20(pay).safeTransferFrom(msg.sender, address(this), p.payAmount);

        // Buy every constituent other than the pay token on its whitelisted pool.
        for (uint256 i; i < cs.length; ++i) {
            Leg calldata l = p.legs[i];
            if (cs[i] == pay) {
                if (l.pool != address(0) || l.amountIn != 0 || l.minOut != 0) revert BadLeg(i);
                continue;
            }
            uint256 got = _swapLeg(i, l.pool, pay, cs[i], l.amountIn);
            if (got < l.minOut) revert LegSlippage(i, got, l.minOut);
        }

        // Mint: approve exactly what `mint` pulls (rounded up, as the basket computes it), then clear.
        uint256[] memory need = basket.amountsFor(p.basketAmount, true);
        for (uint256 i; i < cs.length; ++i) {
            IERC20(cs[i]).forceApprove(address(basket), need[i]);
        }
        basket.mint(p.basketAmount, address(this));
        for (uint256 i; i < cs.length; ++i) {
            if (IERC20(cs[i]).allowance(address(this), address(basket)) != 0) {
                IERC20(cs[i]).forceApprove(address(basket), 0);
            }
        }

        // The launch leg: basket in, launch tokens straight to the recipient.
        tokensOut = _swapLaunch(p.launchKey, basketIs0, p.basketAmount, address(this), p.recipient);
        if (tokensOut < p.minTokensOut) revert Slippage(tokensOut, p.minTokensOut);

        _refund(pay, msg.sender);
        for (uint256 i; i < cs.length; ++i) {
            if (cs[i] != pay) _refund(cs[i], msg.sender);
        }
        _refund(address(basket), msg.sender);
        _refund(token, msg.sender);
        emit ZapBuy(msg.sender, token, pay, p.payAmount, p.basketAmount, tokensOut);
    }

    // ================================================================ sell
    function sell(SellParams calldata p) external nonReentrant returns (uint256 out) {
        // forge-lint: disable-next-line(block-timestamp) -- a user deadline: seconds of validator skew are immaterial
        if (block.timestamp > p.deadline) revert Expired();
        if (p.tokensIn == 0) revert ZeroAmount();
        (IArgusV6Basket basket, address token, bool basketIs0) = _sides(p.launchKey);
        address[] memory cs = basket.constituents();
        address o = p.outToken;
        if (o != address(0)) {
            _checkEnd(o, cs);
            if (p.legs.length != cs.length) revert BadLeg(cs.length);
        }
        // The launch leg: launch tokens in, paid by the seller itself inside the unlock (IA2-004), basket to the Zap; then
        // redeem all of it.
        uint256 basketOut = _swapLaunch(p.launchKey, !basketIs0, p.tokensIn, msg.sender, address(this));
        if (basketOut < p.minBasketOut) revert Slippage(basketOut, p.minBasketOut);
        basket.redeem(basketOut, address(this));

        if (o == address(0)) {
            // Deliver the constituents themselves.
            for (uint256 i; i < cs.length; ++i) {
                _refund(cs[i], p.recipient);
            }
            out = basketOut;
        } else {
            for (uint256 i; i < cs.length; ++i) {
                Leg calldata l = p.legs[i];
                if (cs[i] == o) {
                    if (l.pool != address(0) || l.minOut != 0) revert BadLeg(i);
                    continue;
                }
                uint256 amt = IERC20(cs[i]).balanceOf(address(this));
                uint256 got = amt == 0 ? 0 : _swapLeg(i, l.pool, cs[i], o, amt);
                if (got < l.minOut) revert LegSlippage(i, got, l.minOut);
            }
            // Every unit of `o` here: the legs' output plus `o`'s own redeemed share when it is a constituent.
            out = IERC20(o).balanceOf(address(this));
            if (out < p.minOut) revert Slippage(out, p.minOut);
            IERC20(o).safeTransfer(p.recipient, out);
            for (uint256 i; i < cs.length; ++i) {
                _refund(cs[i], msg.sender);
            }
        }
        _refund(address(basket), msg.sender);
        _refund(token, msg.sender);
        emit ZapSell(msg.sender, token, p.tokensIn, basketOut, o, out);
    }

    // ================================================================ v4 launch leg
    /// @dev Exact-in on the launch pool; the input is settled from `payer` (the Zap for a buy's basket; the seller for a
    ///      sell's launch tokens, IA2-004), the output taken to `to`.
    function _swapLaunch(PoolKey calldata key, bool zeroForOne, uint256 amountIn, address payer, address to)
        internal
        returns (uint256)
    {
        // v2.32 (AF-103): an amount above int256's maximum reverts `SafeCastOverflowedUintToInt`, not `ZeroAmount`.
        int256 amountSpecified = -SafeCast.toInt256(amountIn);
        return abi.decode(poolManager.unlock(abi.encode(key, zeroForOne, amountSpecified, payer, to)), (uint256));
    }

    /// @dev Only the PoolManager, and it calls back only inside this Zap's own `unlock` (from `buy` / `sell`, both under
    ///      the reentrancy lock), so `payer` is always the Zap or that call's own `msg.sender`.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        (PoolKey memory key, bool zeroForOne, int256 amountSpecified, address payer, address to) =
            abi.decode(data, (PoolKey, bool, int256, address, address));
        BalanceDelta d = poolManager.swap(
            key,
            SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: amountSpecified, // exact-in, checked in `_swapLaunch`
                sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            ""
        );
        (int128 inAmt, int128 outAmt) = zeroForOne ? (d.amount0(), d.amount1()) : (d.amount1(), d.amount0());
        (Currency cin, Currency cout) = zeroForOne ? (key.currency0, key.currency1) : (key.currency1, key.currency0);
        if (inAmt < 0) {
            poolManager.sync(cin);
            // casting is safe: inAmt < 0, so -inAmt fits uint128.
            // forge-lint: disable-next-line(unsafe-typecast)
            uint256 owed = uint256(uint128(-inAmt));
            if (payer == address(this)) IERC20(Currency.unwrap(cin)).safeTransfer(address(poolManager), owed);
            else IERC20(Currency.unwrap(cin)).safeTransferFrom(payer, address(poolManager), owed);
            poolManager.settle();
        }
        uint256 out;
        if (outAmt > 0) {
            // casting is safe: outAmt > 0.
            // forge-lint: disable-next-line(unsafe-typecast)
            out = uint256(uint128(outAmt));
            poolManager.take(cout, to, out);
        }
        return abi.encode(out);
    }

    // ================================================================ constituent legs (v3-style pools)
    function _swapLeg(uint256 i, address pool, address tin, address tout, uint256 amountIn) internal returns (uint256) {
        if (!isWhitelisted[pool]) revert PoolNotWhitelisted(pool);
        address t0 = IV3SwapPool(pool).token0();
        address t1 = IV3SwapPool(pool).token1();
        bool zeroForOne = tin == t0;
        if (!(zeroForOne ? t1 == tout : (t1 == tin && t0 == tout))) revert BadLeg(i);
        if (amountIn == 0 || amountIn > uint256(type(int256).max)) revert BadLeg(i);
        uint256 before = IERC20(tout).balanceOf(address(this));
        bytes32 ps = ACTIVE_POOL_SLOT;
        bytes32 is_ = ACTIVE_IN_SLOT;
        assembly ("memory-safe") {
            tstore(ps, pool)
            tstore(is_, tin)
        }
        IV3SwapPool(pool).swap(
            address(this),
            zeroForOne,
            // casting is safe: bounded above.
            // forge-lint: disable-next-line(unsafe-typecast)
            int256(amountIn),
            zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1,
            ""
        );
        assembly ("memory-safe") {
            tstore(ps, 0)
            tstore(is_, 0)
        }
        return IERC20(tout).balanceOf(address(this)) - before;
    }

    /// @notice Uniswap v3 / Aero Lite swap callback: only the pool this Zap is swapping on right now, paid in the leg's
    ///         input token, exactly the positive delta.
    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata) external {
        bytes32 ps = ACTIVE_POOL_SLOT;
        bytes32 is_ = ACTIVE_IN_SLOT;
        address pool;
        address tin;
        assembly ("memory-safe") {
            pool := tload(ps)
            tin := tload(is_)
        }
        if (pool == address(0) || msg.sender != pool) revert UnexpectedCallback();
        int256 owed = amount0Delta > 0 ? amount0Delta : amount1Delta;
        // casting is safe: owed > 0 is checked first.
        // forge-lint: disable-next-line(unsafe-typecast)
        if (owed > 0) IERC20(tin).safeTransfer(pool, uint256(owed));
    }

    // ================================================================ helpers
    /// @dev One side of the launch key must be a basket the BasketFactory created; the other is the launch token.
    function _sides(PoolKey calldata key) internal view returns (IArgusV6Basket, address, bool) {
        address c0 = Currency.unwrap(key.currency0);
        address c1 = Currency.unwrap(key.currency1);
        if (basketFactory.isBasket(c0)) return (IArgusV6Basket(c0), c1, true);
        if (basketFactory.isBasket(c1)) return (IArgusV6Basket(c1), c0, false);
        revert NotBasketPool();
    }

    /// @dev R-BSK-5: the pay / out token is USDC or a constituent.
    function _checkEnd(address t, address[] memory cs) internal pure {
        if (t == USDC) return;
        for (uint256 i; i < cs.length; ++i) {
            if (cs[i] == t) return;
        }
        revert BadPayToken(t);
    }

    function _refund(address t, address to) internal {
        uint256 b = IERC20(t).balanceOf(address(this));
        if (b != 0) IERC20(t).safeTransfer(to, b);
    }
}
