// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ArgusV6Basket} from "../../src/ArgusV6Basket.sol";
import {MockERC20D} from "../p1a/mocks/MockTokens.sol";

/// @notice Random mints, redeems and transfers by three actors on a 3-constituent basket with awkward unit amounts.
contract BasketHandler is Test {
    ArgusV6Basket public immutable basket;
    address[3] public actors = [address(0xA1), address(0xA2), address(0xA3)];
    uint256 public ghostMinted;
    uint256 public ghostRedeemed;

    constructor(ArgusV6Basket b) {
        basket = b;
    }

    function mint(uint256 who, uint256 amount, uint256 to) external {
        address a = actors[who % 3];
        amount = bound(amount, 1, 1e24);
        uint256[] memory need = basket.amountsFor(amount, true);
        address[] memory cs = basket.constituents();
        for (uint256 i; i < cs.length; ++i) {
            MockERC20D(cs[i]).mint(a, need[i]);
            vm.prank(a);
            IERC20(cs[i]).approve(address(basket), need[i]);
        }
        vm.prank(a);
        basket.mint(amount, actors[to % 3]);
        ghostMinted += amount;
    }

    function redeem(uint256 who, uint256 amount, uint256 to) external {
        address a = actors[who % 3];
        uint256 bal = basket.balanceOf(a);
        if (bal == 0) return;
        amount = bound(amount, 1, bal);
        vm.prank(a);
        basket.redeem(amount, actors[to % 3]);
        ghostRedeemed += amount;
    }

    function transfer(uint256 who, uint256 amount, uint256 to) external {
        address a = actors[who % 3];
        uint256 bal = basket.balanceOf(a);
        amount = bound(amount, 0, bal);
        vm.prank(a);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        basket.transfer(actors[to % 3], amount);
    }
}

/// @notice R-BSK-1 / I-14 as a Foundry invariant: `balanceOf(constituent_i) >= unitAmounts_i * totalSupply / 1e18` at all
///         times, and supply = mints - redeems.
contract ArgusV6BasketInvariantTest is Test {
    ArgusV6Basket basket;
    BasketHandler handler;

    function setUp() public {
        address[] memory cs = new address[](3);
        uint256[] memory us = new uint256[](3);
        cs[0] = address(new MockERC20D("Six", "S6", 6));
        cs[1] = address(new MockERC20D("Eight", "E8", 8));
        cs[2] = address(new MockERC20D("Eighteen", "E18", 18));
        (us[0], us[1], us[2]) = (333_333, 7, 1e15 + 1);
        basket = new ArgusV6Basket(cs, us, "Inv", "INV");
        handler = new BasketHandler(basket);
        targetContract(address(handler));
    }

    function invariant_R_BSK_1_backing() public view {
        address[] memory cs = basket.constituents();
        uint256[] memory us = basket.unitAmounts();
        uint256 supply = basket.totalSupply();
        for (uint256 i; i < cs.length; ++i) {
            assertGe(IERC20(cs[i]).balanceOf(address(basket)), Math.mulDiv(us[i], supply, 1e18));
        }
    }

    function invariant_R_BSK_1_supplyIsMintsMinusRedeems() public view {
        assertEq(basket.totalSupply(), handler.ghostMinted() - handler.ghostRedeemed());
    }
}
