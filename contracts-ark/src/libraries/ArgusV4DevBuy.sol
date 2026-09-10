// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

import {V4PoolKey} from "../ArgusV4FeeLocker.sol";
// 🔴 NOT `../ArgusV4Portal.sol`, which is where these three used to be declared.
// This library is on the HOOKED line and that file is not, so importing from it
// made the hookless Portal a compile-time dependency of the shipping build.
import {IV4PoolManager, IV4StateView, V4SwapParams} from "../types/ArgusV4Types.sol";
import {ArgusUnits} from "./ArgusUnits.sol";
import {TickMath} from "./TickMath.sol";
import {ArgusConstants} from "../types/ArgusTypes.sol";

/// @notice The opening buy, lifted off {ArgusV4HookedPortal} into an EXTERNAL
///         library so it stops counting against the Portal's EIP-170 limit.
///
/// @dev MEASUREMENT ARTEFACT. This exists to price the lever, not to ship.
///
///      EVERY FUNCTION HERE IS `external`, WHICH IS THE WHOLE POINT. Solidity
///      deploys an external library separately and routes calls to it by
///      DELEGATECALL, so its code lives at its own address and the Portal pays
///      only for the call site. An `internal` library would be inlined into the
///      Portal and save exactly nothing.
///
///      DELEGATECALL KEEPS THE FRAME, so the semantics carry over untouched:
///      `msg.value`, `msg.sender` and `address(this)` are still the Portal's,
///      the balances read are the Portal's, and the reentrancy slot is the
///      Portal's. Nothing here needed rewriting for a different caller.
///
///      🔴 WHAT DOES NOT CARRY OVER IS THE IMMUTABLES. A library has no
///      immutables of its own and cannot read the Portal's, because those are
///      baked into the PORTAL's runtime and a delegatecall executes THIS code,
///      not that one. So `poolManager`, `quoteAsset`, `stateView` and
///      `devBuyMaxBps` arrive as arguments on every call, and the Portal is now
///      the only thing asserting they are the right ones.
library ArgusV4DevBuy {
    using SafeERC20 for IERC20;

    /// @dev Redeclared, not imported. Under delegatecall the emitting address is
    ///      the Portal and the topic is the hash of this signature, which is the
    ///      same signature, so an indexer sees no difference.
    event DevBuy(address indexed token, address indexed creator, uint256 quoteIn6, uint256 tokensOut);

    error QuoteConsumed();
    error DevBuyExceedsCap();
    error RefundFailed();
    error NotSingleSided();

    uint24 private constant POOL_FEE = 10_000;
    int24 private constant TICK_SPACING = 200;
    uint160 private constant MIN_SQRT_LIMIT = TickMath.MIN_SQRT_RATIO + 1;
    uint160 private constant MAX_SQRT_LIMIT = TickMath.MAX_SQRT_RATIO - 1;

    /// @notice How far the opening buy may walk the pool from its own opening
    ///         tick. `1.0001 ** 13863` is 4.00x.
    ///
    /// @dev 🔴 `internal` RATHER THAN `private`, AND THAT IS THE WHOLE FIX FOR A
    ///      REAL DEFECT. This is the value the swap is actually bounded by -
    ///      `_priceLimit` reads it, and `_priceLimit` runs under DELEGATECALL
    ///      with the Portal's storage. {ArgusV4HookedPortal} PUBLISHES a
    ///      constant of the same name and used to carry its own literal copy of
    ///      it, which nothing read. Measured: raising the Portal's copy from
    ///      13,863 to 20,000 left `HookedDevBuyPriceCeilingTest` GREEN, because
    ///      that suite bounds the observed move by the number the Portal
    ///      PUBLISHES. Raising this one instead turned it red, "walked past the
    ///      ceiling: 20000 > 13863". So the published number and the binding
    ///      number could drift silently, in the direction that tells an operator
    ///      the ceiling is looser than it is.
    ///
    ///      The Portal now defines its public constant AS THIS ONE. There is no
    ///      second literal to drift from, and
    ///      `HookedDevBuyTickCeilingTest` refuses a re-divorce.
    ///
    ///      🔴 IF YOU CHANGE THIS NUMBER, `DEPLOY_V4.md` §6 CHANGES TOO. It tells
    ///      an operator the ceiling is "`13863` ticks, which is 4.00x" and
    ///      nothing compiles that sentence.
    int24 internal constant DEV_BUY_MAX_TICK_MOVE = 13_863;

    /// @dev The four trailing arguments are the immutables the library cannot
    ///      see. `supply` is the fifth thing it cannot see, and it is a local of
    ///      the launch rather than an immutable, so it was always going to be
    ///      passed.
    function devBuy(
        address token,
        address hook,
        uint256 supply,
        IV4PoolManager poolManager,
        uint16 devBuyMaxBps
    ) external {
        uint256 nativeBefore = address(this).balance;
        uint256 tokenBefore = IERC20(token).balanceOf(address(this));

        uint256 offered6 = ArgusUnits.toUsdc6(msg.value);
        if (offered6 == 0) revert QuoteConsumed();

        bytes memory ret = poolManager.unlock(abi.encode(token, hook, offered6));
        uint256 reportedSpend6 = abi.decode(ret, (uint256));

        if (address(this).balance + ArgusUnits.toNative18(reportedSpend6) != nativeBefore) {
            revert QuoteConsumed();
        }
        if (reportedSpend6 > offered6) revert QuoteConsumed();

        uint256 tokensOut = IERC20(token).balanceOf(address(this)) - tokenBefore;

        if (tokensOut > (supply * devBuyMaxBps) / ArgusConstants.BPS) revert DevBuyExceedsCap();

        emit DevBuy(token, msg.sender, reportedSpend6, tokensOut);
        IERC20(token).safeTransfer(msg.sender, tokensOut);

        uint256 refund = msg.value - ArgusUnits.toNative18(reportedSpend6);
        if (refund != 0) {
            (bool ok,) = msg.sender.call{value: refund}("");
            if (!ok) revert RefundFailed();
        }
    }

    /// @dev The Portal keeps the `unlockCallback` ENTRY POINT, because the
    ///      PoolManager calls back on the address that unlocked and that is the
    ///      Portal. It keeps the two guards too. Only the body is here.
    function unlockBody(
        bytes calldata data,
        IV4PoolManager poolManager,
        IV4StateView stateView,
        address quoteAsset
    ) external returns (bytes memory) {
        (address token, address hook, uint256 offered6) =
            abi.decode(data, (address, address, uint256));

        bool tokenIsToken0 = uint160(token) < uint160(quoteAsset);
        (address c0, address c1) = tokenIsToken0 ? (token, quoteAsset) : (quoteAsset, token);
        V4PoolKey memory key =
            V4PoolKey({currency0: c0, currency1: c1, fee: POOL_FEE, tickSpacing: TICK_SPACING, hooks: hook});

        // SPLIT OUT PURELY FOR THE STACK. The Portal's version read three of
        // these off immutables; here they are arguments, and the four extra
        // slots are exactly what pushed the original body over sixteen.
        int256 delta = _swap(poolManager, stateView, key, !tokenIsToken0, offered6);

        (int128 quoteDelta, int128 tokenDelta) = tokenIsToken0
            ? (int128(delta), int128(delta >> 128))
            : (int128(delta >> 128), int128(delta));
        if (quoteDelta > 0 || tokenDelta < 0) revert NotSingleSided();

        uint256 owed6 = uint256(uint128(-quoteDelta));

        poolManager.sync(quoteAsset);
        IERC20(quoteAsset).safeTransfer(address(poolManager), owed6);
        poolManager.settle();

        poolManager.take(
            tokenIsToken0 ? key.currency0 : key.currency1,
            address(this),
            uint256(uint128(tokenDelta))
        );

        return abi.encode(owed6);
    }

    function _swap(
        IV4PoolManager poolManager,
        IV4StateView stateView,
        V4PoolKey memory key,
        bool zeroForOne,
        uint256 offered6
    ) private returns (int256) {
        return poolManager.swap(
            key,
            V4SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: -int256(offered6),
                sqrtPriceLimitX96: _priceLimit(stateView, zeroForOne, keccak256(abi.encode(key)))
            }),
            ""
        );
    }

    function _priceLimit(IV4StateView stateView, bool zeroForOne, bytes32 poolId)
        private
        view
        returns (uint160)
    {
        (, int24 tickNow,,) = stateView.getSlot0(poolId);

        int24 limitTick =
            zeroForOne ? tickNow - DEV_BUY_MAX_TICK_MOVE : tickNow + DEV_BUY_MAX_TICK_MOVE;
        if (limitTick < TickMath.MIN_TICK) limitTick = TickMath.MIN_TICK;
        if (limitTick > TickMath.MAX_TICK) limitTick = TickMath.MAX_TICK;

        uint160 limit = TickMath.getSqrtRatioAtTick(limitTick);

        if (limit < MIN_SQRT_LIMIT) return MIN_SQRT_LIMIT;
        if (limit > MAX_SQRT_LIMIT) return MAX_SQRT_LIMIT;
        return limit;
    }
}
