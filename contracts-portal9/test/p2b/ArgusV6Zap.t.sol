// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {ArgusV6Zap} from "../../src/ArgusV6Zap.sol";
import {ArgusV6Basket} from "../../src/ArgusV6Basket.sol";
import {ArgusV6SafeOwned} from "../../src/base/ArgusV6SafeOwned.sol";
import {IArgusV6Zap, IArgusV6BasketFactory} from "../../src/interfaces/IArgusV6Baskets.sol";
import {MockERC20D} from "../p1a/mocks/MockTokens.sol";
import {ProbeV3Pool} from "./mocks/ProbeV3Pool.sol";
import {P2bBasketsBase} from "./P2bBasketsBase.sol";

/// @notice R-BSK-5 unit checks of the Zap's guards and its §7 admin power. The buy / sell flows themselves run through
///         Arc's real pools and a real basket launch in test/p2b/fork (both orderings, USDC and constituent pay, sell to
///         USDC, 2-4 constituents).
contract ArgusV6ZapTest is P2bBasketsBase {
    address constant USER = address(0x05E7);

    PoolManager pm;
    ArgusV6Zap zap;
    ArgusV6Basket basket;
    MockERC20D launchToken;
    PoolKey key;

    function setUp() public override {
        super.setUp();
        pm = new PoolManager(address(this));
        zap = new ArgusV6Zap(SAFE, pm, IArgusV6BasketFactory(address(factory)));
        basket = _usdcA();
        launchToken = new MockERC20D("Launch", "L", 18);
        (address c0, address c1) = address(basket) < address(launchToken)
            ? (address(basket), address(launchToken))
            : (address(launchToken), address(basket));
        key = PoolKey(Currency.wrap(c0), Currency.wrap(c1), 0x800000, 200, IHooks(address(0x28CC)));
    }

    function _buy() internal view returns (IArgusV6Zap.BuyParams memory p) {
        p.launchKey = key;
        p.payToken = USDC;
        p.payAmount = 1e6;
        p.basketAmount = 1e18;
        p.legs = new IArgusV6Zap.Leg[](2);
        p.legs[1] = IArgusV6Zap.Leg(address(0xAAA), 1, 1);
        p.recipient = USER;
        p.deadline = block.timestamp;
    }

    /// @notice §7 "Set the Zap's whitelisted pools": Safe-only, instant, old/new event, non-zero.
    function test_R_BSK_5_whitelistIsSafeOnlyWithEvent() public {
        vm.prank(EVE);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        zap.setPoolWhitelisted(address(0xAAA), true);
        vm.startPrank(SAFE);
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        zap.setPoolWhitelisted(address(0), true);
        vm.expectEmit(true, false, false, true, address(zap));
        emit IArgusV6Zap.PoolWhitelistSet(address(0xAAA), false, true);
        zap.setPoolWhitelisted(address(0xAAA), true);
        vm.expectEmit(true, false, false, true, address(zap));
        emit IArgusV6Zap.PoolWhitelistSet(address(0xAAA), true, false);
        zap.setPoolWhitelisted(address(0xAAA), false);
        vm.stopPrank();
        assertFalse(zap.isWhitelisted(address(0xAAA)));
    }

    /// @notice R-BSK-5 guards, all before any funds move: deadline, zero amounts, a launch key with no basket side, a
    ///         pay token that is neither USDC nor a constituent, a leg count that does not match, a filled leg in the
    ///         pay token's own slot, a non-whitelisted leg pool.
    function test_R_BSK_5_guards() public {
        IArgusV6Zap.BuyParams memory p = _buy();
        p.deadline = block.timestamp - 1;
        vm.expectRevert(IArgusV6Zap.Expired.selector);
        zap.buy(p);
        p = _buy();
        p.basketAmount = 0;
        vm.expectRevert(IArgusV6Zap.ZeroAmount.selector);
        zap.buy(p);
        p = _buy();
        p.launchKey.currency0 = Currency.wrap(address(0x1));
        p.launchKey.currency1 = Currency.wrap(address(0x2));
        vm.expectRevert(IArgusV6Zap.NotBasketPool.selector);
        zap.buy(p);
        p = _buy();
        p.payToken = address(b8);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6Zap.BadPayToken.selector, address(b8)));
        zap.buy(p);
        p = _buy();
        p.legs = new IArgusV6Zap.Leg[](3);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6Zap.BadLeg.selector, 2));
        zap.buy(p);

        MockERC20D(USDC).mint(USER, 10e6);
        vm.prank(USER);
        IERC20(USDC).approve(address(zap), type(uint256).max);
        p = _buy();
        p.legs[0] = IArgusV6Zap.Leg(address(0xBBB), 0, 0);
        vm.prank(USER);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6Zap.BadLeg.selector, 0));
        zap.buy(p);
        p = _buy();
        vm.prank(USER);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6Zap.PoolNotWhitelisted.selector, address(0xAAA)));
        zap.buy(p);
        assertEq(IERC20(USDC).balanceOf(USER), 10e6, "all-or-nothing");

        IArgusV6Zap.SellParams memory s;
        s.launchKey = key;
        s.deadline = block.timestamp;
        vm.expectRevert(IArgusV6Zap.ZeroAmount.selector);
        zap.sell(s);
        s.tokensIn = 1;
        s.outToken = address(c6);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6Zap.BadPayToken.selector, address(c6)));
        zap.sell(s);
    }

    /// @notice AF-103 (R3, cosmetic): a launch-leg amount above int256's maximum reverts with the checked cast's own
    ///         error, `SafeCastOverflowedUintToInt(amount)` (before v2.32 it reverted `ZeroAmount`, the wrong error),
    ///         before the PoolManager is unlocked; the largest castable amount gets past the cast. Shown on `sell`,
    ///         whose launch leg comes first (a buy cannot mint 2^255 basket units).
    ///         Cites R-BSK-5 (spec v2.32 §0.24, AF-103).
    function test_AF103_launchLegAboveInt256MaxIsSafeCastError() public {
        IArgusV6Zap.SellParams memory s;
        s.launchKey = key;
        s.deadline = block.timestamp;
        uint256[2] memory huge = [uint256(type(int256).max) + 1, type(uint256).max];
        for (uint256 i; i < 2; ++i) {
            s.tokensIn = huge[i];
            vm.prank(USER);
            vm.expectRevert(abi.encodeWithSelector(SafeCast.SafeCastOverflowedUintToInt.selector, huge[i]));
            zap.sell(s);
        }
        // int256's maximum itself casts: the call gets as far as the PoolManager (this fixture's pool is not
        // initialised, so the swap reverts there, with a different error).
        s.tokensIn = uint256(type(int256).max);
        vm.prank(USER);
        (bool ok, bytes memory err) = address(zap).call(abi.encodeCall(zap.sell, (s)));
        assertFalse(ok);
        // casting to 'bytes4' is safe: it reads the revert data's selector (its first four bytes)
        // forge-lint: disable-next-line(unsafe-typecast)
        assertTrue(bytes4(err) != SafeCast.SafeCastOverflowedUintToInt.selector, "past the cast");
        // forge-lint: disable-next-line(unsafe-typecast)
        assertTrue(bytes4(err) != IArgusV6Zap.ZeroAmount.selector);
    }

    /// @notice R-BSK-5: the v3 callback pays only the pool the Zap is swapping on right now; a direct call (or any other
    ///         pool) is refused, so nobody can pull the Zap's in-flight tokens. Only the PoolManager may call back.
    function test_R_BSK_5_callbacksRefuseStrangers() public {
        vm.expectRevert(IArgusV6Zap.UnexpectedCallback.selector);
        zap.uniswapV3SwapCallback(1, 0, "");
        vm.expectRevert(IArgusV6Zap.NotPoolManager.selector);
        zap.unlockCallback("");
    }

    /// @notice R-BSK-5: while a leg is active, only that leg's pool can be paid by the callback. A probe pool has an
    ///         outside address call `uniswapV3SwapCallback` from inside its `swap` (as a hostile constituent token's
    ///         transfer hook could); the call is refused (R16a, mutant Z2).
    function test_R_BSK_5_strangerCannotCallBackDuringALeg() public {
        ProbeV3Pool pool = new ProbeV3Pool(USDC, address(a18), address(this));
        vm.prank(SAFE);
        zap.setPoolWhitelisted(address(pool), true);
        MockERC20D(USDC).mint(USER, 10e6);
        vm.prank(USER);
        IERC20(USDC).approve(address(zap), type(uint256).max);
        IArgusV6Zap.BuyParams memory p = _buy();
        p.legs[1] = IArgusV6Zap.Leg(address(pool), 0.5e6, 0);
        vm.prank(USER);
        vm.expectRevert(abi.encodeWithSelector(ProbeV3Pool.Probe.selector, false));
        zap.buy(p);
    }

    /// @notice R-BSK-5: a whitelisted leg pool must trade exactly the leg's pair (pay token in, constituent out); a pool
    ///         on another pair is refused before any swap (R16a, mutant Z12: without the check the probe pool's `swap`
    ///         is reached and reverts `Probe`).
    function test_R_BSK_5_legPoolMustTradeTheLegsPair() public {
        ProbeV3Pool pool = new ProbeV3Pool(USDC, address(b8), address(this)); // USDC/B8, but the leg buys A18
        vm.prank(SAFE);
        zap.setPoolWhitelisted(address(pool), true);
        MockERC20D(USDC).mint(USER, 10e6);
        vm.prank(USER);
        IERC20(USDC).approve(address(zap), type(uint256).max);
        IArgusV6Zap.BuyParams memory p = _buy();
        p.legs[1] = IArgusV6Zap.Leg(address(pool), 0.5e6, 0);
        vm.prank(USER);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6Zap.BadLeg.selector, 1));
        zap.buy(p);
    }

    /// @dev The probe's outside caller: the Zap's v3 callback, called by this test contract, not by the active pool.
    function poke(address zap_) external returns (bool ok) {
        (ok,) = zap_.call(abi.encodeCall(ArgusV6Zap.uniswapV3SwapCallback, (int256(1), int256(0), bytes(""))));
    }

    /// @notice R-BSK-5 "no approvals held between transactions" / "no Argus fee": the Zap has no fee or owner surface
    ///         beyond the Safe's whitelist, and holds nothing at rest.
    function test_R_BSK_5_noFeeSurface() public view {
        assertEq(zap.safe(), SAFE);
        assertEq(IERC20(USDC).allowance(address(zap), address(basket)), 0);
        assertEq(IERC20(address(a18)).allowance(address(zap), address(basket)), 0);
    }
}
