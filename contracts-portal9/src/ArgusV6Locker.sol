// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {Actions} from "v4-periphery/src/libraries/Actions.sol";
import {ActionConstants} from "v4-periphery/src/libraries/ActionConstants.sol";
import {PositionInfo, PositionInfoLibrary} from "v4-periphery/src/libraries/PositionInfoLibrary.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {LPFeeLibrary} from "v4-core/libraries/LPFeeLibrary.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {IArgusV6Locker} from "./interfaces/IArgusV6Locker.sol";

/// @title ArgusV6Locker - one launch's LP position NFT, add-only (PRD §6.5)
/// @notice R-LCK-1: holds the launch's position NFT forever. The ONLY thing that can happen to the position is growth:
///         the lane executor's liquidity group delivers both legs here and calls `increaseLiquidity`, which adds to the
///         SAME `positionId` (R-EX-4) - never a new position. There is no withdraw, no decrease of liquidity, no burn,
///         no NFT transfer and no fee collection to anyone in this bytecode: the pool's LP fee is 0 (dynamic fee
///         overridden to 0 on every swap, R-HOOK-1) and the hook refuses donations (v2.24), so the position should
///         never accrue a fee.
///         CREDITS (v2.24, IA1-001 = IA3-001): if a fee ever does accrue (a donation on ia-base did), the add resolves
///         BOTH signs instead of reverting `DeltaNotNegative`: every add first pokes the position (a 0-liquidity
///         decrease, which removes nothing) and takes any accrued fee to this contract, so the increase that follows
///         can only owe, and its debt is settled exactly. The credit is then handed to the lane executor in the same
///         call, which returns it to the escrow's LIQUIDITY lane (quote) or offers it to the next add (launch tokens,
///         R-EX-4). Nothing is kept here.
///         R-LCK-2: `bindPosition` stores the range (`tickLower`, `tickUpper` and their sqrt prices), checked against
///         the range the position ACTUALLY carries, so the liquidity group sizes against the real range (EXEC-02).
///         The locker itself calls the PositionManager for every add, which is what the outside-liquidity gate allows
///         (R-HOOK-12: `IMsgSender(posm).msgSender() == locker`). Serves I-17.
/// @dev Adds settle from the PositionManager's own balance (`SETTLE` with `payerIsUser = false`), so no Permit2
///      approval is ever granted: the locker transfers both legs to the PositionManager, the add settles exactly its
///      debt, and `SWEEP` returns the rest straight to the lane executor (nothing sits here between transactions).
contract ArgusV6Locker is IArgusV6Locker {
    using SafeERC20 for IERC20;
    using PositionInfoLibrary for PositionInfo;

    // forge-lint: disable-start(screaming-snake-case-immutable)
    address public immutable portal;
    IPositionManager public immutable positionManager;
    address public immutable laneExecutor;
    // forge-lint: disable-end(screaming-snake-case-immutable)

    uint256 public positionId;
    int24 public tickLower;
    int24 public tickUpper;
    /// @notice R-LCK-2: the range's sqrt prices (Q64.96).
    uint160 public sqrtPriceLowerX96;
    uint160 public sqrtPriceUpperX96;
    address public currency0;
    address public currency1;
    address public hook;

    event PositionBound(uint256 indexed positionId, bytes32 indexed poolId, int24 tickLower, int24 tickUpper);
    event LiquidityIncreased(
        uint256 indexed positionId, uint128 liquidityBefore, uint128 liquidityAfter, uint256 amount0, uint256 amount1
    );
    /// @notice v2.24: fees the position had accrued (a credit), taken by an add and handed to the lane executor.
    event CreditReturned(uint256 indexed positionId, uint256 amount0, uint256 amount1);

    error NotPortal();
    error NotLaneExecutor();
    error AlreadyBound();
    error NotBound();
    error ZeroAddress();
    error NotPositionOwner();
    error RangeMismatch();
    error NotDynamicFee();
    error PositionHasNoLiquidity();
    error NothingToAdd();
    error LiquidityDecreased(uint128 before, uint128 after_);

    constructor(address portal_, IPositionManager positionManager_, address laneExecutor_) {
        if (portal_ == address(0) || address(positionManager_) == address(0) || laneExecutor_ == address(0)) {
            revert ZeroAddress();
        }
        portal = portal_;
        positionManager = positionManager_;
        laneExecutor = laneExecutor_;
    }

    /// @notice R-LCK-2: one-shot, Portal-only (§5 step 8). The position must be owned here, carry the stated range,
    ///         sit on a dynamic-fee pool (LP fee 0 on every swap, so nothing to collect) and hold liquidity.
    function bindPosition(uint256 positionId_, int24 tickLower_, int24 tickUpper_) external {
        if (msg.sender != portal) revert NotPortal();
        if (positionId != 0) revert AlreadyBound();
        IPositionManager posm = positionManager;
        if (IERC721(address(posm)).ownerOf(positionId_) != address(this)) revert NotPositionOwner();
        (PoolKey memory key, PositionInfo info) = posm.getPoolAndPositionInfo(positionId_);
        if (info.tickLower() != tickLower_ || info.tickUpper() != tickUpper_) revert RangeMismatch();
        if (key.fee != LPFeeLibrary.DYNAMIC_FEE_FLAG) revert NotDynamicFee();
        if (posm.getPositionLiquidity(positionId_) == 0) revert PositionHasNoLiquidity();

        positionId = positionId_;
        tickLower = tickLower_;
        tickUpper = tickUpper_;
        sqrtPriceLowerX96 = TickMath.getSqrtPriceAtTick(tickLower_);
        sqrtPriceUpperX96 = TickMath.getSqrtPriceAtTick(tickUpper_);
        currency0 = Currency.unwrap(key.currency0);
        currency1 = Currency.unwrap(key.currency1);
        hook = address(key.hooks);
        emit PositionBound(positionId_, keccak256(abi.encode(key)), tickLower_, tickUpper_);
    }

    /// @notice R-LCK-1 / R-EX-4: the lane executor's liquidity group, only. The executor transfers both legs here
    ///         first; this adds `liquidity` to the SAME position, spending at most what it holds of each, and returns
    ///         the residue to the executor. Add-only: the measured liquidity can only grow.
    ///         v2.24: one PositionManager call, `DECREASE_LIQUIDITY(0)` (poke: credits any accrued fee) ->
    ///         `TAKE_PAIR` (the credit, to here) -> `INCREASE_LIQUIDITY` -> `SETTLE` x2 (`OPEN_DELTA`, from the
    ///         PositionManager's balance: after the poke the delta can only be a debt) -> `SWEEP` x2 (to the executor).
    ///         A credit is then forwarded to the executor and reported by `CreditReturned`.
    /// @return added the MEASURED growth of the position's liquidity.
    /// @return used0 currency0 spent on the add (its principal; a credit is not netted against it).
    /// @return used1 currency1 spent on the add.
    function increaseLiquidity(uint128 liquidity) external returns (uint128 added, uint256 used0, uint256 used1) {
        if (msg.sender != laneExecutor) revert NotLaneExecutor();
        uint256 id = positionId;
        if (id == 0) revert NotBound();
        if (liquidity == 0) revert NothingToAdd();
        address c0 = currency0;
        address c1 = currency1;

        uint128 before = positionManager.getPositionLiquidity(id);
        (used0, used1) = _add(id, liquidity, c0, c1);
        uint128 after_ = positionManager.getPositionLiquidity(id);
        if (after_ <= before) revert LiquidityDecreased(before, after_);
        added = after_ - before;

        // Only a credit lands here (TAKE_PAIR): hand it to the executor.
        uint256 credit0 = IERC20(c0).balanceOf(address(this));
        uint256 credit1 = IERC20(c1).balanceOf(address(this));
        if (credit0 != 0) IERC20(c0).safeTransfer(msg.sender, credit0);
        if (credit1 != 0) IERC20(c1).safeTransfer(msg.sender, credit1);
        if (credit0 != 0 || credit1 != 0) emit CreditReturned(id, credit0, credit1);
        emit LiquidityIncreased(id, before, after_, used0, used1);
    }

    /// @dev Both legs to the PositionManager, the one call, and the principal measured by what SWEEP returned to the
    ///      executor (`msg.sender`). SWEEP returns the PositionManager's whole balance, which could include someone
    ///      else's stray tokens, so each figure saturates at 0.
    function _add(uint256 id, uint128 liquidity, address c0, address c1)
        private
        returns (uint256 used0, uint256 used1)
    {
        IPositionManager posm = positionManager;
        uint256 have0 = IERC20(c0).balanceOf(address(this));
        uint256 have1 = IERC20(c1).balanceOf(address(this));
        if (have0 != 0) IERC20(c0).safeTransfer(address(posm), have0);
        if (have1 != 0) IERC20(c1).safeTransfer(address(posm), have1);
        uint256 x0 = IERC20(c0).balanceOf(msg.sender);
        uint256 x1 = IERC20(c1).balanceOf(msg.sender);
        posm.modifyLiquidities(_unlockData(id, liquidity, c0, c1, have0, have1), block.timestamp);
        uint256 back0 = IERC20(c0).balanceOf(msg.sender) - x0;
        uint256 back1 = IERC20(c1).balanceOf(msg.sender) - x1;
        used0 = have0 > back0 ? have0 - back0 : 0;
        used1 = have1 > back1 ? have1 - back1 : 0;
    }

    /// @dev `DECREASE_LIQUIDITY(0)` (poke: credits any accrued fee, removes nothing) -> `TAKE_PAIR` (the credit, to
    ///      here) -> `INCREASE_LIQUIDITY` -> `SETTLE` x2 (`OPEN_DELTA` from the PositionManager's balance: after the
    ///      poke the delta can only be a debt) -> `SWEEP` x2 (the residue, to the executor).
    function _unlockData(uint256 id, uint128 liquidity, address c0, address c1, uint256 have0, uint256 have1)
        private
        view
        returns (bytes memory)
    {
        bytes memory actions = abi.encodePacked(
            uint8(Actions.DECREASE_LIQUIDITY),
            uint8(Actions.TAKE_PAIR),
            uint8(Actions.INCREASE_LIQUIDITY),
            uint8(Actions.SETTLE),
            uint8(Actions.SETTLE),
            uint8(Actions.SWEEP),
            uint8(Actions.SWEEP)
        );
        bytes[] memory params = new bytes[](7);
        params[0] = abi.encode(id, uint256(0), uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(Currency.wrap(c0), Currency.wrap(c1), address(this));
        params[2] = abi.encode(id, uint256(liquidity), _cap128(have0), _cap128(have1), bytes(""));
        params[3] = abi.encode(Currency.wrap(c0), ActionConstants.OPEN_DELTA, false); // pay from POSM's balance
        params[4] = abi.encode(Currency.wrap(c1), ActionConstants.OPEN_DELTA, false);
        params[5] = abi.encode(Currency.wrap(c0), msg.sender);
        params[6] = abi.encode(Currency.wrap(c1), msg.sender);
        return abi.encode(actions, params);
    }

    function _cap128(uint256 x) private pure returns (uint128) {
        // casting is safe: the value is clamped to type(uint128).max first.
        // forge-lint: disable-next-line(unsafe-typecast)
        return x > type(uint128).max ? type(uint128).max : uint128(x);
    }
}
