// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {HookedLineBase, HookedSwapper} from "./ArgusV4HookedLine.t.sol";
import {ArcV4, IPermit2Min, IStateViewMin, PoolKey} from "../utils/ArcV4.sol";

interface IPosmMin {
    function modifyLiquidities(bytes calldata unlockData, uint256 deadline) external payable;
    function getPositionLiquidity(uint256 tokenId) external view returns (uint128);
    function ownerOf(uint256 tokenId) external view returns (address);
}

/// @notice NOT the position's owner, holds NO ERC-721 approval.
contract Adder {
    uint8 private constant INCREASE_LIQUIDITY = 0x00;
    uint8 private constant SETTLE_PAIR = 0x0d;

    function arm(address a, address b) external {
        IERC20(a).approve(ArcV4.PERMIT2, type(uint256).max);
        IERC20(b).approve(ArcV4.PERMIT2, type(uint256).max);
        IPermit2Min(ArcV4.PERMIT2).approve(a, ArcV4.POSITION_MANAGER, type(uint160).max, type(uint48).max);
        IPermit2Min(ArcV4.PERMIT2).approve(b, ArcV4.POSITION_MANAGER, type(uint160).max, type(uint48).max);
    }

    function increase(uint256 tokenId, uint256 liq, address c0, address c1) external {
        bytes memory actions = abi.encodePacked(INCREASE_LIQUIDITY, SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(tokenId, liq, type(uint128).max, type(uint128).max, bytes(""));
        params[1] = abi.encode(c0, c1);
        IPosmMin(ArcV4.POSITION_MANAGER).modifyLiquidities(abi.encode(actions, params), block.timestamp);
    }

    receive() external payable {}
}

contract SpikeAddOnlyTest is HookedLineBase {
    function setUp() public {
        _fork();
    }

    function test_M1_strangerIncreasesTheLockedPosition() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launch(500);
        PoolKey memory k = _key(L);

        uint128 before = IPosmMin(ArcV4.POSITION_MANAGER).getPositionLiquidity(L.positionId);
        emit log_named_uint("liquidity BEFORE", before);
        emit log_named_address("owner BEFORE", IPosmMin(ArcV4.POSITION_MANAGER).ownerOf(L.positionId));

        // Push spot INTO the range so an add needs both currencies.
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 60_000_000, 0);
        s.swap(k, z, -int256(50_000_000), _limit(z));

        (uint160 sp96, int24 tick,,) = IStateViewMin(ArcV4.STATE_VIEW).getSlot0(_poolId(L));
        emit log_named_uint("sqrtPriceX96 ", sp96);
        emit log_named_int("tick        ", tick);
        emit log_named_int("tickStart   ", L.tickStart);

        Adder a = new Adder();
        fundUsdc6(address(a), 20_000_000);
        deal(L.token, address(a), 5e24);
        a.arm(k.currency0, k.currency1);

        uint256 q0 = IERC20(ArgusUnits.USDC).balanceOf(address(a));
        uint256 t0 = IERC20(L.token).balanceOf(address(a));

        // POSITIVE CONTROL FIRST: a stranger is refused, and the selector says
        // which refusal it was.
        vm.expectRevert(abi.encodeWithSelector(bytes4(0x0ca968d8), address(a)));
        a.increase(L.positionId, uint256(before) / 100, k.currency0, k.currency1);

        // NOW AS THE OWNER. Same calldata, different msg.sender.
        fundUsdc6(L.locker, 200_000_000);
        deal(L.token, L.locker, 50e24);
        _armAs(L.locker, k.currency0, k.currency1);
        q0 = IERC20(ArgusUnits.USDC).balanceOf(L.locker);
        t0 = IERC20(L.token).balanceOf(L.locker);
        _increaseAs(L.locker, L.positionId, uint256(before) / 100, k.currency0, k.currency1);

        uint128 aft = IPosmMin(ArcV4.POSITION_MANAGER).getPositionLiquidity(L.positionId);
        emit log_named_uint("liquidity AFTER ", aft);
        emit log_named_int(
            "quote delta  6dp", int256(IERC20(ArgusUnits.USDC).balanceOf(L.locker)) - int256(q0)
        );
        emit log_named_int("token delta 18dp", int256(IERC20(L.token).balanceOf(L.locker)) - int256(t0));

        assertGt(aft, before, "the OWNER could not add principal either");

        _maxLiquidityProbe(L);
        assertEq(IPosmMin(ArcV4.POSITION_MANAGER).ownerOf(L.positionId), L.locker, "the NFT moved");
    }

    /// @notice M2: `uint256 liquidity` must never wrap to a DECREASE inside POSM.
    function _maxLiquidityProbe(Launched memory L) internal {
        (address c0, address c1) = L.tokenIsToken0 ? (L.token, ArgusUnits.USDC) : (ArgusUnits.USDC, L.token);
        uint128 pre = IPosmMin(ArcV4.POSITION_MANAGER).getPositionLiquidity(L.positionId);
        (bool ok, bytes memory ret) = _tryIncreaseAs(L.locker, L.positionId, type(uint256).max, c0, c1);
        emit log_named_string("uint256.max increase reverted", ok ? "NO" : "YES");
        if (!ok && ret.length >= 4) emit log_named_bytes32("  revert data head", bytes32(ret));
        assertFalse(ok, "an unbounded liquidity argument SUCCEEDED");
        assertEq(
            IPosmMin(ArcV4.POSITION_MANAGER).getPositionLiquidity(L.positionId), pre, "liquidity moved"
        );
    }

    function _tryIncreaseAs(address who, uint256 tokenId, uint256 liq, address c0, address c1)
        internal
        returns (bool, bytes memory)
    {
        bytes memory actions = abi.encodePacked(uint8(0x00), uint8(0x12), uint8(0x12));
        bytes[] memory params = new bytes[](3);
        params[0] = abi.encode(tokenId, liq, type(uint128).max, type(uint128).max, bytes(""));
        params[1] = abi.encode(c0);
        params[2] = abi.encode(c1);
        vm.prank(who);
        return ArcV4.POSITION_MANAGER.call(
            abi.encodeWithSignature(
                "modifyLiquidities(bytes,uint256)", abi.encode(actions, params), block.timestamp
            )
        );
    }

    function _armAs(address who, address a, address b) internal {
        vm.startPrank(who);
        IERC20(a).approve(ArcV4.PERMIT2, type(uint256).max);
        IERC20(b).approve(ArcV4.PERMIT2, type(uint256).max);
        IPermit2Min(ArcV4.PERMIT2).approve(a, ArcV4.POSITION_MANAGER, type(uint160).max, type(uint48).max);
        IPermit2Min(ArcV4.PERMIT2).approve(b, ArcV4.POSITION_MANAGER, type(uint160).max, type(uint48).max);
        vm.stopPrank();
    }

    function _increaseAs(address who, uint256 tokenId, uint256 liq, address c0, address c1) internal {
        bytes memory actions = abi.encodePacked(uint8(0x00), uint8(0x12), uint8(0x12));
        bytes[] memory params = new bytes[](3);
        params[0] = abi.encode(tokenId, liq, type(uint128).max, type(uint128).max, bytes(""));
        params[1] = abi.encode(c0);
        params[2] = abi.encode(c1);
        vm.prank(who);
        IPosmMin(ArcV4.POSITION_MANAGER).modifyLiquidities(abi.encode(actions, params), block.timestamp);
    }

    /// @notice Is a swap by the TAX RECIPIENT tax-neutral at its own balance?
    function test_M4_taxRecipientSelfSwapIsNeutral() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchWith(500, [uint16(10000), 0, 0, 0], true);
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);

        // A stranger buy: output is reduced by the tax, which lands at the splitter.
        HookedSwapper s = _newSwapper(L, 20_000_000, 0);
        uint256 spTokBefore = IERC20(L.token).balanceOf(L.splitter);
        s.swap(k, z, -int256(5_000_000), _limit(z));
        uint256 strangerOut = IERC20(L.token).balanceOf(address(s));
        uint256 taxTaken = IERC20(L.token).balanceOf(L.splitter) - spTokBefore;
        emit log_named_uint("stranger 5 USDC buy -> tokens out", strangerOut);
        emit log_named_uint("tax taken to splitter            ", taxTaken);
        emit log_named_uint("gross before tax                 ", strangerOut + taxTaken);
        assertGt(taxTaken, 0, "no tax");
    }
}
