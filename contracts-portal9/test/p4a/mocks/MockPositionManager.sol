// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {ModifyLiquidityParams} from "v4-core/types/PoolOperation.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {TransientStateLibrary} from "v4-core/libraries/TransientStateLibrary.sol";
import {Position} from "v4-core/libraries/Position.sol";
import {Actions} from "v4-periphery/src/libraries/Actions.sol";
import {DeltaResolver} from "v4-periphery/src/base/DeltaResolver.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {PositionInfo, PositionInfoLibrary} from "v4-periphery/src/libraries/PositionInfoLibrary.sol";

/// @title MockPositionManager - unit-test stand-in for v4-periphery's PositionManager (P4a)
/// @notice Used by the p4a and p4c unit suites only (`P4aBase`). Every other suite runs the real PositionManager:
///         the full line and the IA suites deploy v4-periphery's (`P1dBase`), the fork suites use Arc's
///         `0x6049…f82b`. The line compiles with via-IR (foundry.toml, frozen v2.13), so the real one builds here
///         too; the stand-in is kept for its p4a test knobs (`liquidityBoostBps`, `forceOwner`).
///         It runs the SAME action encoding the locker and the Portal send - `modifyLiquidities` with MINT_POSITION /
///         INCREASE_LIQUIDITY, DECREASE_LIQUIDITY (the locker's 0-liquidity poke, IA-R1) and TAKE_PAIR (its credit,
///         IA-R1), SETTLE (from its own balance, `payerIsUser = false`; `OPEN_DELTA` on a credit reverts
///         `DeltaNotNegative`, IA-F1) and SWEEP - in its own PoolManager unlock, keys each position
///         `(owner = this, range, salt = bytes32(tokenId))` as the real one does, enforces the max-in check, refuses a
///         decrease by a non-owner (`NotApproved`, IA-F1), and answers `msgSender()` with its direct caller, so the
///         hook's outside-liquidity gate (R-HOOK-12) sees exactly what it sees on Arc.
contract MockPositionManager is IUnlockCallback {
    using StateLibrary for IPoolManager;
    using TransientStateLibrary for IPoolManager;

    error NotPoolManager();
    error UnsupportedAction(uint256 action);
    error MaximumAmountExceeded(uint128 maximumAmount, uint128 amountRequested);
    error NotMinted(uint256 tokenId);

    IPoolManager public immutable poolManager;
    uint256 public nextTokenId = 1;
    mapping(uint256 tokenId => address) internal _owner;
    mapping(uint256 tokenId => PoolKey) internal _keys;
    mapping(uint256 tokenId => PositionInfo) internal _infos;
    address internal _locker; // the direct caller of the current `modifyLiquidities` (IMsgSender)
    /// @dev Test knob: `getPositionLiquidity` over-reports by this many bps, so the executor's own-position sizing
    ///      overestimates the depth and its swap stops at the price bound with quote left over (the refund path).
    uint256 public liquidityBoostBps;

    constructor(IPoolManager pm) {
        poolManager = pm;
    }

    // ---------------------------------------------------------------- the PositionManager surface used here
    function modifyLiquidities(bytes calldata unlockData, uint256) external payable {
        _locker = msg.sender;
        poolManager.unlock(unlockData);
        _locker = address(0);
    }

    function msgSender() external view returns (address) {
        return _locker;
    }

    function ownerOf(uint256 id) external view returns (address o) {
        o = _owner[id];
        if (o == address(0)) revert NotMinted(id);
    }

    function getPoolAndPositionInfo(uint256 id) external view returns (PoolKey memory, PositionInfo) {
        return (_keys[id], _infos[id]);
    }

    function getPositionLiquidity(uint256 id) public view returns (uint128) {
        uint128 l = _realLiquidity(id);
        // casting is safe: a test knob of a few bps on a uint128.
        // forge-lint: disable-next-line(unsafe-typecast)
        return liquidityBoostBps == 0 ? l : uint128((uint256(l) * (10_000 + liquidityBoostBps)) / 10_000);
    }

    function realPositionLiquidity(uint256 id) external view returns (uint128) {
        return _realLiquidity(id);
    }

    function _realLiquidity(uint256 id) internal view returns (uint128) {
        PositionInfo info = _infos[id];
        bytes32 k = Position.calculatePositionKey(address(this), info.tickLower(), info.tickUpper(), bytes32(id));
        return poolManager.getPositionLiquidity(_keys[id].toId(), k);
    }

    function setLiquidityBoostBps(uint256 bps) external {
        liquidityBoostBps = bps;
    }

    /// @dev Test hook: hand a position to another owner (the R-EX-1 position-owner check).
    function forceOwner(uint256 id, address o) external {
        _owner[id] = o;
    }

    // ---------------------------------------------------------------- action runner
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        (bytes memory actions, bytes[] memory params) = abi.decode(data, (bytes, bytes[]));
        for (uint256 i; i < actions.length; ++i) {
            uint256 a = uint8(actions[i]);
            if (a == Actions.MINT_POSITION) _mint(params[i]);
            else if (a == Actions.INCREASE_LIQUIDITY) _increase(params[i]);
            else if (a == Actions.DECREASE_LIQUIDITY) _decrease(params[i]);
            else if (a == Actions.TAKE_PAIR) _takePair(params[i]);
            else if (a == Actions.SETTLE) _settle(params[i]);
            else if (a == Actions.SWEEP) _sweep(params[i]);
            else revert UnsupportedAction(a);
        }
        return "";
    }

    function _mint(bytes memory p) internal {
        (PoolKey memory key, int24 tl, int24 tu, uint256 liq, uint128 max0, uint128 max1, address owner,) =
            abi.decode(p, (PoolKey, int24, int24, uint256, uint128, uint128, address, bytes));
        uint256 id = nextTokenId++;
        _owner[id] = owner;
        _keys[id] = key;
        _infos[id] = PositionInfoLibrary.initialize(key, tl, tu);
        _modify(key, tl, tu, liq, id, max0, max1);
    }

    function _increase(bytes memory p) internal {
        (uint256 id, uint256 liq, uint128 max0, uint128 max1,) =
            abi.decode(p, (uint256, uint256, uint128, uint128, bytes));
        PositionInfo info = _infos[id];
        _modify(_keys[id], info.tickLower(), info.tickUpper(), liq, id, max0, max1);
    }

    /// @dev As the real one: `onlyIfApproved(msgSender(), id)` (approvals are not modelled: owner only), then
    ///      `liq = 0` removes nothing and credits the position's accrued fees (no min-out here).
    function _decrease(bytes memory p) internal {
        (uint256 id, uint256 liq,,,) = abi.decode(p, (uint256, uint256, uint128, uint128, bytes));
        if (_owner[id] != _locker) revert IPositionManager.NotApproved(_locker);
        PositionInfo info = _infos[id];
        // casting is safe: test liquidity is far below 2^255.
        // forge-lint: disable-next-line(unsafe-typecast)
        int256 delta = -int256(liq);
        poolManager.modifyLiquidity(
            _keys[id], ModifyLiquidityParams(info.tickLower(), info.tickUpper(), delta, bytes32(id)), ""
        );
    }

    /// @dev As the real one (`_getFullCredit` per currency): a debt reverts, a credit is taken to `to`.
    function _takePair(bytes memory p) internal {
        (Currency c0, Currency c1, address to) = abi.decode(p, (Currency, Currency, address));
        _takeAll(c0, to);
        _takeAll(c1, to);
    }

    function _takeAll(Currency c, address to) internal {
        int256 delta = poolManager.currencyDelta(address(this), c);
        require(delta >= 0, "mock: DeltaNotPositive");
        // casting is safe: a credit is non-negative.
        // forge-lint: disable-next-line(unsafe-typecast)
        if (delta > 0) poolManager.take(c, to, uint256(delta));
    }

    function _modify(PoolKey memory key, int24 tl, int24 tu, uint256 liq, uint256 id, uint128 max0, uint128 max1)
        internal
    {
        // casting is safe: test liquidity is far below 2^255.
        // forge-lint: disable-next-line(unsafe-typecast)
        int256 delta = int256(liq);
        (BalanceDelta d,) = poolManager.modifyLiquidity(key, ModifyLiquidityParams(tl, tu, delta, bytes32(id)), "");
        // forge-lint: disable-start(unsafe-typecast)
        if (d.amount0() < 0 && uint128(-d.amount0()) > max0) revert MaximumAmountExceeded(max0, uint128(-d.amount0()));
        if (d.amount1() < 0 && uint128(-d.amount1()) > max1) revert MaximumAmountExceeded(max1, uint128(-d.amount1()));
        // forge-lint: disable-end(unsafe-typecast)
    }

    /// @dev SETTLE with `payerIsUser = false` only: pays the open debt from this contract's own balance.
    ///      `OPEN_DELTA` (0) is `_getFullDebt`, as in the real one: a credit reverts `DeltaNotNegative`.
    function _settle(bytes memory p) internal {
        (Currency c, uint256 amount, bool payerIsUser) = abi.decode(p, (Currency, uint256, bool));
        require(!payerIsUser, "mock: payerIsUser");
        if (amount == 0) {
            int256 delta = poolManager.currencyDelta(address(this), c);
            if (delta > 0) revert DeltaResolver.DeltaNotNegative(c);
            // casting is safe: a debt is negative.
            // forge-lint: disable-next-line(unsafe-typecast)
            amount = uint256(-delta);
        }
        if (amount == 0) return;
        poolManager.sync(c);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        IERC20(Currency.unwrap(c)).transfer(address(poolManager), amount);
        poolManager.settle();
    }

    function _sweep(bytes memory p) internal {
        (Currency c, address to) = abi.decode(p, (Currency, address));
        uint256 bal = IERC20(Currency.unwrap(c)).balanceOf(address(this));
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        if (bal != 0) IERC20(Currency.unwrap(c)).transfer(to, bal);
    }

    function poolIdOf(uint256 id) external view returns (PoolId) {
        return _keys[id].toId();
    }
}
