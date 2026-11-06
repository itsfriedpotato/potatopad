// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ArcUsdc} from "../ArcUsdcPrecompiles.sol";
import {ArcForkRpc} from "../ArcForkRpc.sol";

/// @notice Run A15 (2026-10-26; Andrew's round-6 R8): the fork fixtures' USDC funding. `ArcUsdc.deal6` SETS the
///         native balance (one balance on Arc: `balanceOf == balance / 1e12`), as its comment always said. Before run
///         A15 it ADDED, and every fixture's `_give` passed `balanceOf(who) + amount` into it, so funding an address
///         twice doubled what it already held (100, then 100 + (100 + 100) = 300 instead of 200). No assertion depended
///         on it (the fork suites pass unchanged, run A15's checks). `give6` is the additive form the plain-amount
///         callers took in the same change, so their behaviour did not move.
contract ArcUsdcDeal6ForkTest is Test {
    uint256 constant PIN = 23_926_200;
    address constant USDC = 0x3600000000000000000000000000000000000000;
    address constant WHO = address(0xD3A1);
    address constant OTHER = address(0xD3A2);

    function setUp() public {
        vm.createSelectFork(ArcForkRpc.url(), PIN);
        ArcUsdc.install();
    }

    /// @notice `deal6` sets (a repeat of the same amount changes nothing; a lower amount lowers); `give6` adds.
    function test_fork_A15_R8_deal6SetsAndGive6Adds() public {
        ArcUsdc.deal6(WHO, 100e6);
        assertEq(IERC20(USDC).balanceOf(WHO), 100e6, "deal6 sets");
        ArcUsdc.deal6(WHO, 100e6);
        assertEq(IERC20(USDC).balanceOf(WHO), 100e6, "a second deal6 of the same amount changes nothing (set, not add)");
        ArcUsdc.deal6(WHO, 40e6);
        assertEq(IERC20(USDC).balanceOf(WHO), 40e6, "deal6 lowers too");
        ArcUsdc.give6(WHO, 10e6);
        ArcUsdc.give6(WHO, 10e6);
        assertEq(IERC20(USDC).balanceOf(WHO), 60e6, "give6 adds, twice");
        assertEq(WHO.balance, 60e18, "one balance on Arc: the 6-decimal view is native / 1e12");
    }

    /// @notice The fixtures' pattern, `deal6(who, balanceOf(who) + amount)`, funds twice to exactly the sum, and the
    ///         funded balance moves through the precompile mock like any other USDC.
    function test_fork_A15_R8_theFixturePatternFundsTwiceToTheSum() public {
        _give(WHO, 100e6);
        _give(WHO, 100e6);
        assertEq(IERC20(USDC).balanceOf(WHO), 200e6, "funded twice: the sum, not a doubled balance");
        vm.prank(WHO);
        assertTrue(IERC20(USDC).transfer(OTHER, 150e6), "the transfer returns true");
        assertEq(IERC20(USDC).balanceOf(WHO), 50e6);
        assertEq(IERC20(USDC).balanceOf(OTHER), 150e6);
    }

    function _give(address who, uint256 amount) internal {
        ArcUsdc.deal6(who, IERC20(USDC).balanceOf(who) + amount);
    }
}
