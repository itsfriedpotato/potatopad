// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {IUniswapV3Pool} from "./interfaces/IUniswapV3.sol";
import {IArgusUsdcConverter, QuoteRoute, QuoteVenue} from "./interfaces/IArgusQuoteRoutes.sol";
import {V4PoolKey} from "./ArgusV4FeeLocker.sol";
import {V4SwapParams} from "./ArgusV4TaxHook.sol";
import {ArgusV4Liquidity} from "./libraries/ArgusV4Liquidity.sol";
import {TickMath} from "./libraries/TickMath.sol";
import {ArgusErrors} from "./types/ArgusTypes.sol";

/// @notice The three v2 pair functions a conversion needs.
interface IUniswapV2PairMin {
    function getReserves() external view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast);
    function swap(uint256 amount0Out, uint256 amount1Out, address to, bytes calldata data) external;
}

/// @notice The v4 PoolManager surface a conversion needs: {IV4PoolManagerSwap}
///         in `ArgusV4HookedSplitter6.sol`, redeclared so this file does not
///         import a splitter.
interface IV4PoolManagerConvert {
    function unlock(bytes calldata data) external returns (bytes memory);
    function swap(V4PoolKey memory key, V4SwapParams memory params, bytes calldata hookData)
        external
        returns (int256 delta);
    function sync(address currency) external;
    function settle() external payable returns (uint256 paid);
    function take(address currency, address to, uint256 amount) external;
}

/// @notice The two v4 reads the depth needs.
interface IV4StateViewDepth {
    function getSlot0(bytes32 poolId)
        external
        view
        returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee);
    function getLiquidity(bytes32 poolId) external view returns (uint128 liquidity);
}

/// @title ArgusUsdcConverter
/// @notice Sells a Portal #7 launch's non-keep quote for USDC on the launch's
///         frozen route, on behalf of whoever calls, and holds nothing between
///         calls.
///
/// @dev ------------------------------------------------------------------
///      WHY THIS IS A SEPARATE CONTRACT: THE SPLITTER'S ACCOUNTING
///      ------------------------------------------------------------------
///      qa-11 §3.3. `ArgusTaxToken` (ARGUS, the only live non-keep quote)
///      charges a SELLER a surcharge on every transfer into its pool, clamped to
///      the seller's remaining balance. A splitter that sold from its own
///      balance would pay that surcharge out of money it already owes - parked
///      claims, pending principal, other members' entitlements - and
///      `balanceOf < accountedQuote6` underflows `distribute()` on its first line
///      with no owner to fix it.
///
///      So the seller is THIS contract. It pulls from the caller, and every
///      transfer quirk of the quote lands on a balance nobody else is owed. The
///      caller's side is bounded by two checks: this contract reverts if the
///      caller's balance fell by more than `amountIn`, and the splitter debits
///      only what its OWN balance shows it lost.
///
///      ------------------------------------------------------------------
///      🔴 IT PAYS THE QUOTE'S OWN SELL TAX, BY THE OWNER'S RULING
///      ------------------------------------------------------------------
///      SPEC_QUOTE_AUTO_ADMISSION.md §5b: "the converter pays ARGUS's 1% sell tax
///      like any seller". A seller holding exactly what it sells pays ZERO,
///      because of the clamp (`ArgusTaxToken.sol:385-397`). So this contract
///      pulls `amountIn`, sells only
///
///          sell = (received - 1) * BPS / (BPS + route.surchargeBps)
///
///      and keeps the rest as a buffer the surcharge is charged against. What
///      the buffer does not cover comes back to the caller. The caller's net
///      loss is therefore exactly `sell + surcharge`, which is "pulls exactly
///      what it needs" under a quote whose need is only known after the sale.
///
///      🔴 AND IT REFUSES TO CALL THE TAX PAID UNLESS IT CAN SHOW IT. The clamp
///      shape is `surcharge = min(value * t, remaining)`. If the surcharge was
///      clamped, `remaining` reaches zero; if it was not, some of this call's
///      buffer is left. So "part of the buffer is left" PROVES the clamp did not
///      reduce the surcharge, and an exhausted buffer reverts
///      {SurchargeNotCovered} instead of silently selling tax-free. The `- 1` in
///      the formula is what makes that proof hold when the buffer is sized
///      exactly to the tax. WHAT IT DOES NOT PROVE: that the tax equals the
///      route's headroom, or that a token with a different surcharge shape
///      charged anything. It is a statement about the clamp.
///
///      ------------------------------------------------------------------
///      STATELESS, AND THE ONE PIECE OF STATE IT HAS IS TRANSIENT
///      ------------------------------------------------------------------
///      No storage. One transient slot holds the address a callback may come
///      from while a swap is in flight - the v3 pool, or the v4 PoolManager -
///      and `1` otherwise inside a call, so it doubles as the reentrancy lock.
///      The rest of the repository uses OpenZeppelin's STORAGE guard (see
///      `foundry.toml`); a contract with no storage has nothing to put one in.
///
///      Anyone may call {convert} with any route. It moves only the caller's
///      own tokens, holds nothing afterwards, and trusts the route only to the
///      extent of the caller's own money: a caller naming a fake pool pays that
///      pool. The splitter calls it only with the route it froze at launch, which
///      the registry validated against the canonical factories.
///
///      ------------------------------------------------------------------
///      NATIVE USDC ON v4
///      ------------------------------------------------------------------
///      A v4 key may pair the quote against `address(0)`, Arc's native USDC.
///      `take` then sends native value here, so this contract has a {receive},
///      gated to the PoolManager while a v4 swap is in flight. It pays the caller
///      through the `0x3600` ERC-20 view of the same balance, so the SPLITTER
///      never receives native and keeps having no `receive()` (qa-11 §3.4). The
///      view truncates below 1e12 wei; that dust stays here and is swept into a
///      later caller's measured output, which is harmless.
contract ArgusUsdcConverter is IArgusUsdcConverter {
    uint256 private constant BPS = 10_000;

    /// @dev A transient slot, so it cannot collide with storage whatever its
    ///      value; hashed from a name only so it reads as deliberate in a trace.
    bytes32 private constant INFLIGHT_SLOT = keccak256("argus.usdc-converter.inflight");

    /// @dev The value the in-flight slot holds while a call is running and no
    ///      swap is: non-zero, so it locks, and an address nothing can call from.
    address private constant BUSY = address(1);

    // forge-lint: disable-start(screaming-snake-case-immutable)

    /// @notice Arc's `0x3600`. Every venue's output is measured and paid through
    ///         it, native included.
    address public immutable usdc;

    /// @notice The v4 PoolManager, the one address {receive} and
    ///         {unlockCallback} answer.
    address public immutable poolManager;

    /// @notice v4's read-only mirror, for {quoteDepth}.
    address public immutable stateView;

    // forge-lint: disable-end(screaming-snake-case-immutable)

    error Reentrant();
    error UnexpectedCallback();
    error NativeRefused();
    error UnknownVenue();
    error AmountTooSmall();
    error TransferFailed();
    error SurchargeNotCovered();
    error BelowMinOut(uint256 got, uint256 minOut);
    error SenderOverdrawn(uint256 lost, uint256 amountIn);

    constructor(address usdc_, address poolManager_, address stateView_) {
        if (usdc_ == address(0) || poolManager_ == address(0) || stateView_ == address(0)) {
            revert ArgusErrors.ZeroAddress();
        }
        usdc = usdc_;
        poolManager = poolManager_;
        stateView = stateView_;
    }

    // -------------------------------------------------------------- convert --

    /// @notice Sell `route.quote` for USDC. See the contract note.
    /// @param amountIn what to pull from the caller: the sale plus its buffer
    /// @param minOut the least USDC the caller accepts, in `0x3600` units
    /// @return usdcOut USDC sent to the caller, MEASURED here as a balance delta
    /// @return quoteUsed what the caller's quote balance actually fell by
    function convert(QuoteRoute calldata route, uint256 amountIn, uint256 minOut)
        external
        returns (uint256 usdcOut, uint256 quoteUsed)
    {
        if (_inflight() != address(0)) revert Reentrant();
        _setInflight(BUSY);

        address quote = route.quote;
        uint256 senderBefore = IERC20(quote).balanceOf(msg.sender);
        uint256 q0 = IERC20(quote).balanceOf(address(this));
        uint256 u0 = IERC20(usdc).balanceOf(address(this));

        _pull(quote, msg.sender, amountIn);
        uint256 received = IERC20(quote).balanceOf(address(this)) - q0;
        if (received < 2) revert AmountTooSmall();
        uint256 sell = ((received - 1) * BPS) / (BPS + route.surchargeBps);
        if (sell == 0) revert AmountTooSmall();

        if (route.venue == QuoteVenue.V3) {
            _sellV3(route, sell);
        } else if (route.venue == QuoteVenue.V2) {
            _sellV2(route, sell);
        } else if (route.venue == QuoteVenue.V4) {
            _setInflight(poolManager);
            IV4PoolManagerConvert(poolManager).unlock(abi.encode(route, sell));
            _setInflight(BUSY);
        } else {
            revert UnknownVenue();
        }

        // 🔴 THE CLAMP CHECK, and it is against THIS CALL's buffer: a balance
        // left over from somebody else's donation would otherwise stand in for
        // a buffer this call exhausted.
        uint256 q2 = IERC20(quote).balanceOf(address(this));
        if (q2 <= q0) revert SurchargeNotCovered();

        usdcOut = IERC20(usdc).balanceOf(address(this)) - u0;
        if (usdcOut < minOut) revert BelowMinOut(usdcOut, minOut);

        _send(quote, msg.sender, q2 - q0);
        if (usdcOut != 0) _send(usdc, msg.sender, usdcOut);

        uint256 senderAfter = IERC20(quote).balanceOf(msg.sender);
        quoteUsed = senderBefore > senderAfter ? senderBefore - senderAfter : 0;
        if (quoteUsed > amountIn) revert SenderOverdrawn(quoteUsed, amountIn);

        _setInflight(address(0));
    }

    // ---------------------------------------------------------------- depth --

    /// @inheritdoc IArgusUsdcConverter
    /// @dev The quantity {ArgusV4Liquidity-depth0}/{-depth1} define for the
    ///      netting cap, so one ppm number means the same thing on both: a sale
    ///      of `x * depth` moves the sqrt price by about `x`. On v2 it is the
    ///      quote's reserve, which is the same quantity for a constant-product
    ///      curve. SPOT on every venue; see the interface note.
    function quoteDepth(QuoteRoute calldata route) external view returns (uint256) {
        bool quoteIs0 = uint160(route.quote) < uint160(route.usdc);
        if (route.venue == QuoteVenue.V2) {
            (uint112 r0, uint112 r1,) = IUniswapV2PairMin(route.pool).getReserves();
            return quoteIs0 ? r0 : r1;
        }
        uint160 sqrtP;
        uint128 liq;
        if (route.venue == QuoteVenue.V3) {
            (sqrtP,,,,,,) = IUniswapV3Pool(route.pool).slot0();
            liq = IUniswapV3Pool(route.pool).liquidity();
        } else if (route.venue == QuoteVenue.V4) {
            bytes32 id = keccak256(abi.encode(_keyOf(route)));
            (sqrtP,,,) = IV4StateViewDepth(stateView).getSlot0(id);
            liq = IV4StateViewDepth(stateView).getLiquidity(id);
        } else {
            revert UnknownVenue();
        }
        return quoteIs0 ? ArgusV4Liquidity.depth0(liq, sqrtP) : ArgusV4Liquidity.depth1(liq, sqrtP);
    }

    // ------------------------------------------------------------------- v3 --

    /// @dev A direct `pool.swap`, paid in the callback, exact-input and with no
    ///      price limit: the caller's `minOut` is the guard, checked on the
    ///      measured output above.
    function _sellV3(QuoteRoute calldata route, uint256 sell) private {
        bool zeroForOne = uint160(route.quote) < uint160(route.usdc);
        _setInflight(route.pool);
        IUniswapV3Pool(route.pool).swap(
            address(this),
            zeroForOne,
            // `sell` is at most `received`, a token balance, far below 2**255.
            // forge-lint: disable-next-line(unsafe-typecast)
            int256(sell),
            zeroForOne ? TickMath.MIN_SQRT_RATIO + 1 : TickMath.MAX_SQRT_RATIO - 1,
            abi.encode(route.quote)
        );
        _setInflight(BUSY);
    }

    /// @notice v3's swap callback. Reachable only from the pool a {convert} is
    ///         swapping on, while it is.
    /// @dev Pays the positive delta, which on a sale is the quote. The transfer
    ///      INTO the pool is where `ArgusTaxToken` charges its surcharge, from
    ///      this contract's remaining balance - the buffer.
    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external {
        address pool = _inflight();
        if (msg.sender != pool || pool == BUSY || pool == address(0)) revert UnexpectedCallback();
        address quote = abi.decode(data, (address));
        int256 owed = amount0Delta > 0 ? amount0Delta : amount1Delta;
        // forge-lint: disable-next-line(unsafe-typecast)
        if (owed > 0) _send(quote, pool, uint256(owed));
    }

    // ------------------------------------------------------------------- v2 --

    /// @dev Transfer in, then size the output from the reserves and the pair's
    ///      MEASURED receipt, so a fee-on-transfer quote is priced on what
    ///      arrived. The reserves are spot and flash-movable; `minOut` is the
    ///      guard (qa-11 §3.4).
    function _sellV2(QuoteRoute calldata route, uint256 sell) private {
        bool quoteIs0 = uint160(route.quote) < uint160(route.usdc);
        (uint112 r0, uint112 r1,) = IUniswapV2PairMin(route.pool).getReserves();
        (uint256 reserveIn, uint256 reserveOut) = quoteIs0 ? (uint256(r0), uint256(r1)) : (uint256(r1), uint256(r0));

        _send(route.quote, route.pool, sell);
        uint256 arrived = IERC20(route.quote).balanceOf(route.pool) - reserveIn;
        uint256 withFee = arrived * 997;
        uint256 out = (withFee * reserveOut) / (reserveIn * 1000 + withFee);

        (uint256 out0, uint256 out1) = quoteIs0 ? (uint256(0), out) : (out, uint256(0));
        IUniswapV2PairMin(route.pool).swap(out0, out1, address(this), "");
    }

    // ------------------------------------------------------------------- v4 --

    /// @notice v4's unlock callback. Reachable only from the PoolManager, while a
    ///         {convert} holds its lock.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != poolManager || _inflight() != poolManager) revert UnexpectedCallback();
        (QuoteRoute memory route, uint256 sell) = abi.decode(data, (QuoteRoute, uint256));
        V4PoolKey memory key = _keyOf(route);
        bool zeroForOne = key.currency0 == route.quote;

        int256 delta = IV4PoolManagerConvert(poolManager).swap(
            key,
            V4SwapParams({
                zeroForOne: zeroForOne,
                // forge-lint: disable-next-line(unsafe-typecast)
                amountSpecified: -int256(sell),
                sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_RATIO + 1 : TickMath.MAX_SQRT_RATIO - 1
            }),
            ""
        );
        (int128 d0, int128 d1) = (_amount0(delta), _amount1(delta));
        _resolve(key.currency0, d0, route.quote);
        _resolve(key.currency1, d1, route.quote);
        return "";
    }

    /// @dev Settle the quote debt as an ERC-20 (sync, transfer, settle) and take
    ///      the USDC credit - as native when the key pairs `address(0)`.
    function _resolve(address currency, int128 delta, address quote) private {
        if (delta < 0) {
            // forge-lint: disable-next-line(unsafe-typecast)
            uint256 owed = uint256(uint128(-delta));
            IV4PoolManagerConvert(poolManager).sync(currency);
            _send(quote, poolManager, owed);
            IV4PoolManagerConvert(poolManager).settle();
        } else if (delta > 0) {
            // forge-lint: disable-next-line(unsafe-typecast)
            IV4PoolManagerConvert(poolManager).take(currency, address(this), uint256(uint128(delta)));
        }
    }

    /// @notice Native USDC from a v4 `take`, and from nowhere else.
    receive() external payable {
        if (msg.sender != poolManager || _inflight() != poolManager) revert NativeRefused();
    }

    // ------------------------------------------------------------- internal --

    function _keyOf(QuoteRoute memory route) private pure returns (V4PoolKey memory k) {
        (k.currency0, k.currency1) =
            uint160(route.quote) < uint160(route.usdc) ? (route.quote, route.usdc) : (route.usdc, route.quote);
        k.fee = route.fee;
        k.tickSpacing = route.tickSpacing;
    }

    /// @dev Tolerates the no-return shape, refuses `false` and reverts, like the
    ///      splitter's `_transfer` - but REVERTS rather than returning false,
    ///      because nothing here parks: the whole conversion fails and the
    ///      splitter keeps its entitlements.
    function _send(address asset, address to, uint256 amount) private {
        (bool ok, bytes memory ret) = asset.call(abi.encodeCall(IERC20.transfer, (to, amount)));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }

    function _pull(address asset, address from, uint256 amount) private {
        (bool ok, bytes memory ret) =
            asset.call(abi.encodeCall(IERC20.transferFrom, (from, address(this), amount)));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }

    function _inflight() private view returns (address who) {
        bytes32 slot = INFLIGHT_SLOT;
        assembly ("memory-safe") {
            who := tload(slot)
        }
    }

    function _setInflight(address who) private {
        bytes32 slot = INFLIGHT_SLOT;
        assembly ("memory-safe") {
            tstore(slot, who)
        }
    }

    function _amount0(int256 delta) private pure returns (int128 a0) {
        assembly ("memory-safe") {
            a0 := sar(128, delta)
        }
    }

    function _amount1(int256 delta) private pure returns (int128 a1) {
        assembly ("memory-safe") {
            a1 := signextend(15, delta)
        }
    }
}
