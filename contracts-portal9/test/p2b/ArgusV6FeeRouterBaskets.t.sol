// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {ArgusV6FeeRouter} from "../../src/ArgusV6FeeRouter.sol";
import {ArgusV6Basket} from "../../src/ArgusV6Basket.sol";
import {IArgusV6FeeRouter} from "../../src/interfaces/IArgusV6FeeRouter.sol";
import {ArgusV6SafeOwned} from "../../src/base/ArgusV6SafeOwned.sol";
import {QuoteKind, RouterLeg} from "../../src/types/ArgusV6Types.sol";
import {MockERC20D} from "../p1a/mocks/MockTokens.sol";
import {P2bBasketsBase} from "./P2bBasketsBase.sol";

/// @notice Books basket-token fees as ERC-6909 claims to a recipient, the way the hook books quote fees.
contract BasketClaims is IUnlockCallback {
    IPoolManager immutable pm;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    function book(address token, address to, uint256 amount) external {
        pm.unlock(abi.encode(token, to, amount));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (address token, address to, uint256 amount) = abi.decode(data, (address, address, uint256));
        Currency c = Currency.wrap(token);
        pm.sync(c);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        IERC20(token).transfer(address(pm), amount);
        pm.settle();
        pm.mint(to, c.toId(), amount);
        return "";
    }
}

/// @notice R-BSK-6 (BSK-4): the FeeRouter redeems basket tokens into their constituents before the 80/20 split; each
///         constituent is split and withdrawn independently; a redeem that fails (R-BSK-7) stalls only that basket.
contract ArgusV6FeeRouterBasketsTest is P2bBasketsBase {
    address constant BUYBACK = address(0xB0B);
    address constant TEAM = address(0x7EA);
    address constant ALICE = address(0xA11CE);

    PoolManager pm;
    ArgusV6FeeRouter router;
    BasketClaims claims;
    ArgusV6Basket basket;

    function setUp() public override {
        super.setUp();
        pm = new PoolManager(address(this));
        router = new ArgusV6FeeRouter(SAFE, pm, BUYBACK, TEAM);
        claims = new BasketClaims(pm);
        vm.prank(SAFE);
        router.setBasketFactory(address(factory));
        basket = _usdcA(); // 0.5 USDC + 0.00025 A18 per basket
    }

    function _send(uint256 amount) internal {
        _mintTo(basket, ALICE, amount);
        vm.prank(ALICE);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        basket.transfer(address(router), amount);
    }

    /// @notice R-BSK-6: `distribute(basket)` redeems the whole unallocated basket balance and splits EACH constituent
    ///         80/20 (USDC and A18 owed, never the basket); both legs withdraw constituents.
    function test_R_BSK_6_unwrapThenSplitEachConstituent() public {
        _send(10e18);
        vm.expectEmit(true, false, false, true, address(router));
        emit IArgusV6FeeRouter.BasketUnwrapped(address(basket), 10e18);
        router.distribute(address(basket));
        assertEq(basket.balanceOf(address(router)), 0);
        assertEq(basket.totalSupply(), 0);
        assertEq(router.pending(RouterLeg.BUYBACK, address(basket)), 0);
        assertEq(router.pending(RouterLeg.BUYBACK, USDC), 4e6);
        assertEq(router.pending(RouterLeg.TEAM, USDC), 1e6);
        assertEq(router.pending(RouterLeg.BUYBACK, address(a18)), 0.002e18);
        assertEq(router.pending(RouterLeg.TEAM, address(a18)), 0.0005e18);
        router.withdraw(RouterLeg.BUYBACK, USDC);
        router.withdraw(RouterLeg.TEAM, address(a18));
        assertEq(IERC20(USDC).balanceOf(BUYBACK), 4e6);
        assertEq(IERC20(address(a18)).balanceOf(TEAM), 0.0005e18);
    }

    /// @notice R-BSK-4 + R-BSK-6: fees booked in the basket as 6909 claims (the hook's path) -> `redeem` -> `distribute`.
    function test_R_BSK_6_from6909Claims() public {
        _mintTo(basket, address(this), 2e18);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        IERC20(address(basket)).transfer(address(claims), 2e18);
        claims.book(address(basket), address(router), 2e18);
        router.redeem(address(basket));
        router.distribute(address(basket));
        assertEq(router.pending(RouterLeg.BUYBACK, USDC) + router.pending(RouterLeg.TEAM, USDC), 1e6);
        assertEq(router.pending(RouterLeg.BUYBACK, address(a18)) + router.pending(RouterLeg.TEAM, address(a18)), 0.0005e18);
    }

    /// @notice R-BSK-6 independence: a wallet blocklisted by one constituent stalls only that (leg, constituent)
    ///         withdraw; every other withdraw goes through.
    function test_R_BSK_6_blockedWalletStallsOnlyItsConstituent() public {
        deployCodeTo("MockTokens.sol:MockBlocklistToken", "", address(0xB10C));
        vm.prank(SAFE);
        reg.admitQuote(address(0xB10C), QuoteKind.TOKEN, true, 1, 0);
        (address[] memory cs, uint256[] memory us) = _two(address(0xB10C), 1e6, address(a18), 1e15);
        ArgusV6Basket b = _create(cs, us);
        _mintTo(b, ALICE, 5e18);
        vm.prank(ALICE);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        b.transfer(address(router), 5e18);
        router.distribute(address(b));
        (bool ok,) = address(0xB10C).call(abi.encodeWithSignature("setBlocked(address,bool)", TEAM, true));
        assertTrue(ok);
        vm.expectRevert(bytes("blocklisted"));
        router.withdraw(RouterLeg.TEAM, address(0xB10C));
        router.withdraw(RouterLeg.TEAM, address(a18));
        router.withdraw(RouterLeg.BUYBACK, address(0xB10C));
        router.withdraw(RouterLeg.BUYBACK, address(a18));
        assertEq(IERC20(address(a18)).balanceOf(TEAM), 0.001e18);
        assertEq(IERC20(address(0xB10C)).balanceOf(BUYBACK), 4e6);
        assertEq(router.pending(RouterLeg.TEAM, address(0xB10C)), 1e6, "still owed, pull later");
    }

    /// @notice R-BSK-6 / R-BSK-7: the issuer blocklists the BASKET (or the router): the redeem reverts inside the basket,
    ///         the router catches it (`BasketUnwrapFailed`), keeps the basket tokens unallocated and moves nothing; other
    ///         tokens distribute normally; once unblocked, `distribute` retries and succeeds.
    function test_R_BSK_6_failedRedeemStallsOnlyThatBasket() public {
        deployCodeTo("MockTokens.sol:MockBlocklistToken", "", address(0xB10C));
        vm.prank(SAFE);
        reg.admitQuote(address(0xB10C), QuoteKind.TOKEN, true, 1, 0);
        (address[] memory cs, uint256[] memory us) = _two(address(0xB10C), 1e6, address(a18), 1e15);
        ArgusV6Basket b = _create(cs, us);
        _mintTo(b, ALICE, 5e18);
        vm.prank(ALICE);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        b.transfer(address(router), 5e18);
        a18.mint(address(router), 7);
        for (uint256 k; k < 2; ++k) {
            address blocked = k == 0 ? address(b) : address(router);
            (bool ok,) = address(0xB10C).call(abi.encodeWithSignature("setBlocked(address,bool)", blocked, true));
            assertTrue(ok);
            vm.expectEmit(true, false, false, true, address(router));
            emit IArgusV6FeeRouter.BasketUnwrapFailed(address(b), 5e18);
            router.distribute(address(b));
            assertEq(b.balanceOf(address(router)), 5e18);
            assertEq(router.allocated(address(b)), 0);
            (ok,) = address(0xB10C).call(abi.encodeWithSignature("setBlocked(address,bool)", blocked, false));
        }
        router.distribute(address(a18));
        assertEq(router.allocated(address(a18)), 7, "other tokens unaffected");
        router.distribute(address(b));
        assertEq(b.balanceOf(address(router)), 0);
        assertEq(router.allocated(address(0xB10C)), 5e6);
        assertEq(router.allocated(address(a18)), 7 + 0.005e18);
    }

    /// @notice R-BSK-6: before the factory is wired, a basket is an ordinary token to the router; what was allocated
    ///         then stays owed as basket after wiring (only the unallocated balance is ever redeemed).
    function test_R_BSK_6_onlyUnallocatedIsRedeemed() public {
        ArgusV6FeeRouter r2 = new ArgusV6FeeRouter(SAFE, pm, BUYBACK, TEAM);
        _mintTo(basket, ALICE, 3e18);
        vm.prank(ALICE);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        basket.transfer(address(r2), 1e18);
        r2.distribute(address(basket));
        assertEq(r2.pending(RouterLeg.BUYBACK, address(basket)), 0.8e18);
        vm.prank(SAFE);
        r2.setBasketFactory(address(factory));
        vm.prank(ALICE);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        basket.transfer(address(r2), 2e18);
        r2.distribute(address(basket));
        assertEq(basket.balanceOf(address(r2)), 1e18, "the allocated 1e18 stays");
        assertEq(r2.pending(RouterLeg.BUYBACK, USDC) + r2.pending(RouterLeg.TEAM, USDC), 1e6);
        r2.withdraw(RouterLeg.TEAM, address(basket));
        assertEq(basket.balanceOf(TEAM), 0.2e18);
    }

    /// @notice P2b admin: `setBasketFactory` is Safe-only, one-shot, non-zero, with an event.
    function test_R_BSK_6_setBasketFactoryOneShot() public {
        ArgusV6FeeRouter r2 = new ArgusV6FeeRouter(SAFE, pm, BUYBACK, TEAM);
        vm.prank(address(0xE7E));
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        r2.setBasketFactory(address(factory));
        vm.startPrank(SAFE);
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        r2.setBasketFactory(address(0));
        vm.expectEmit(false, false, false, true, address(r2));
        emit IArgusV6FeeRouter.BasketFactorySet(address(0), address(factory));
        r2.setBasketFactory(address(factory));
        vm.expectRevert(IArgusV6FeeRouter.BasketFactoryAlreadySet.selector);
        r2.setBasketFactory(address(factory));
        vm.stopPrank();
        assertEq(r2.basketFactory(), address(factory));
    }

    /// @notice Gas, for the report: router unwrap (redeem + both constituents split) at 2 and 3 constituents (mocks).
    function test_R_BSK_6_unwrapGas() public {
        _send(1e18);
        uint256 g = gasleft();
        router.distribute(address(basket));
        emit log_named_uint("router unwrap gas, 2 constituents (mock tokens)", g - gasleft());
        (address[] memory cs, uint256[] memory us) = _three(USDC, 1e6, address(a18), 1e15, address(b8), 1_000);
        ArgusV6Basket b3 = _create(cs, us);
        _mintTo(b3, ALICE, 1e18);
        vm.prank(ALICE);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        b3.transfer(address(router), 1e18);
        g = gasleft();
        router.distribute(address(b3));
        emit log_named_uint("router unwrap gas, 3 constituents (mock tokens)", g - gasleft());
    }
}
