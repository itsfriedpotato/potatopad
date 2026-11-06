// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {MockLockVault} from "../mocks/MockLockVault.sol";

contract P0Token is ERC20 {
    constructor() ERC20("P0", "P0") {
        _mint(msg.sender, 1e24);
    }
}

/// @notice P0 sanity checks of the PLACEHOLDER lock-vault mock. Deliberately cites NO requirement ID: the mock is
///         scaffolding for the lock-vault placeholder, not an implementation of it, so it must not count toward
///         requirement coverage (tools/check-reqs counts any ID written in a .t.sol file).
contract MockLockVaultTest is Test {
    MockLockVault vault;
    P0Token token;

    function setUp() public {
        vault = new MockLockVault();
        token = new P0Token();
    }

    function test_notify_accountsTransferredTokens() public {
        assertTrue(token.transfer(address(vault), 100));
        vault.notify(address(token), 100);
        assertEq(vault.lockedOf(address(token)), 100);
        assertEq(vault.notifyCalls(), 1);
    }

    function test_notify_refusesMoreThanReceived() public {
        assertTrue(token.transfer(address(vault), 50));
        vm.expectRevert(abi.encodeWithSelector(MockLockVault.NotifiedMoreThanReceived.selector, 100, 50));
        vault.notify(address(token), 100);
    }

    function test_deposit_pulls() public {
        token.approve(address(vault), 70);
        vault.deposit(address(token), 70, "");
        assertEq(token.balanceOf(address(vault)), 70);
        assertEq(vault.lockedOf(address(token)), 70);
    }

    function test_failMode_revert() public {
        vault.setFailMode(MockLockVault.FailMode.REVERT);
        vm.expectRevert(MockLockVault.MockVaultReverted.selector);
        vault.notify(address(token), 0);
    }

    function test_failMode_outOfGas_isCatchableByCaller() public {
        vault.setFailMode(MockLockVault.FailMode.OUT_OF_GAS);
        (bool ok,) = address(vault).call{gas: 100_000}(abi.encodeCall(vault.notify, (address(token), 0)));
        assertFalse(ok);
    }
}
