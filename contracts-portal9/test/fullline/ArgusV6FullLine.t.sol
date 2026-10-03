// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {ArgusV6Locker} from "../../src/ArgusV6Locker.sol";
import {ArgusV6BasketFactory} from "../../src/factories/ArgusV6BasketFactory.sol";
import {ArgusV6Zap} from "../../src/ArgusV6Zap.sol";
import {ArgusV6FeeRouter} from "../../src/ArgusV6FeeRouter.sol";
import {IArgusV6Portal, PortalWiring} from "../../src/interfaces/IArgusV6Portal.sol";
import {IArgusV6FeeRouter} from "../../src/interfaces/IArgusV6FeeRouter.sol";
import {IArgusV6QuoteRegistry} from "../../src/interfaces/IArgusV6QuoteRegistry.sol";
import {IArgusV6LaneExecutor} from "../../src/interfaces/IArgusV6LaneExecutor.sol";
import {
    LaunchParams,
    LaunchRecord,
    PayoutConfig,
    PayoutMode,
    QuoteKind,
    RouterLeg
} from "../../src/types/ArgusV6Types.sol";
import {FullLineUnitBase} from "./FullLineUnitBase.sol";

/// @notice R14 (P5a): the full line end to end, unit environment. Every contract is real except the lock vault.
contract ArgusV6FullLineTest is FullLineUnitBase {
    // ================================================================ R-POR-11 on the full line
    /// @notice §10 step 2-4 on the real line: every address is its CREATE2 prediction (asserted in `_c2`), the Portal is
    ///         wired, and every counterpart answers the cross-check. The REAL BasketFactory answers `isBasket(0) = false`
    ///         and knows the line's basket; the QuoteRegistry and the FeeRouter name it (one-shot, locked); the Zap is
    ///         bound to it; the executor names the deploy key, the Portal and the vault.
    function test_fullLine_R_POR_11_wiredAgainstTheRealLine() public {
        assertTrue(portal.wired());
        ArgusV6BasketFactory bf = ArgusV6BasketFactory(basketFactory);
        assertFalse(bf.isBasket(address(0)), "isBasket(0) = false on the real factory");
        assertTrue(bf.isBasket(address(basket)));
        assertEq(address(bf.quoteRegistry()), address(reg));
        assertEq(reg.basketFactory(), basketFactory);
        assertEq(router.basketFactory(), basketFactory);
        assertEq(address(ArgusV6Zap(zap).basketFactory()), basketFactory);
        assertEq(uint8(reg.kind(address(basket))), uint8(QuoteKind.BASKET));
        (uint256 bp,, bool ok) = reg.priceUsd(address(basket));
        assertTrue(ok);
        assertApproxEqRel(bp, 1e18, 1e14, "USDC 0.5 + Q18 0.25 at ~$2: a ~$1 basket");
        assertEq(
            reg.minCrankRaw(address(basket)), Math.mulDiv(1e36, 1, bp, Math.Rounding.Ceil), "minCrankRaw = $1 of basket"
        );
        assertEq(_ex().deployer(), DEPLOYER);
        assertEq(_ex().portal(), address(portal));
        assertEq(_ex().lockVault(), address(vault));
        assertEq(partsFactory.laneExecutor(), executor);
        // One-shot setters are locked.
        vm.startPrank(SAFE);
        vm.expectRevert();
        reg.setBasketFactory(address(0xBAD));
        vm.expectRevert(IArgusV6FeeRouter.BasketFactoryAlreadySet.selector);
        router.setBasketFactory(address(0xBAD));
        vm.stopPrank();
        vm.prank(DEPLOYER);
        vm.expectRevert(IArgusV6LaneExecutor.PortalAlreadySet.selector);
        _ex().setPortal(address(0xBAD));
        // Every launch-reserved address of the line includes the real Zap and the basket.
        address t = _launchOne(USDC, _wallet(W));
        assertTrue(portal.isReserved(t, zap));
        assertTrue(portal.isReserved(t, address(basket)));
    }

    /// @notice R-POR-11 negative on a second full line: a BasketFactory slot holding a contract that does not answer
    ///         `isBasket` (here the line's QuoteRegistry) is refused, naming it; with the real factory the same line
    ///         wires.
    function test_fullLine_R_POR_11_basketFactoryMustAnswerIsBasket() public {
        Line memory l2 = _deployLine(Miswire.NONE, keccak256("second line"));
        PortalWiring memory w = _wiringOf(l2);
        w.basketFactory = address(l2.reg);
        vm.prank(DEPLOYER);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6Portal.WiringMismatch.selector, address(l2.reg)));
        l2.portal.wire(w);
        vm.prank(DEPLOYER);
        l2.portal.wire(_wiringOf(l2));
        assertTrue(l2.portal.wired());
    }

    // ================================================================ end to end
    /// @notice The whole line on USDC (plain quote): six launches (WALLET, SPLIT(10), IDENTITY x `launch`,
    ///         `launchWithPermit`) -> trades -> both crank groups -> dividends -> creator payouts -> CTO approve ->
    ///         identity claim -> router distribute and withdraw. Typical launch gas <= 12M each.
    function test_fullLine_e2e_plainQuote() public {
        _flow(USDC, 1e6);
    }

    /// @notice The same on the basket quote (USDC 0.5 + Q18 0.25 = $1, 18 decimals; launchWithPermit = Permit2): the
    ///         router's `distribute(basket)` unwraps it into USDC and Q18 and splits each (R-BSK-6).
    function test_fullLine_e2e_basketQuote() public {
        _flow(address(basket), 1e18);
    }

    /// @notice §9.2 worst case the Portal allows (64/16-byte name/symbol, 25 snipes, 10-leg SPLIT, opening buy, the
    ///         50 USDC maximum launch fee) through both entry points on both quote kinds: <= 15M each.
    function test_fullLine_gas_worstCase() public {
        _worstCase(USDC);
        _worstCase(address(basket));
    }
}
