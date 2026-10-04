// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Portal9DeployBase, Portal9Cfg} from "../../script/Portal9DeployBase.sol";

/// @notice Exposes the deploy scripts' fail-closed gate (`_requireReady`, v2.18 Q6) unchanged.
contract IA3DeployHarness is Portal9DeployBase {
    function requireReady(Portal9Cfg memory c) external view {
        _requireReady(c);
    }
}

/// @notice A contract with code that is not a Safe at all (no `getOwners`).
contract IA3NotASafe {
    function hello() external pure returns (uint256) {
        return 1;
    }
}

/// @notice A Safe-shaped contract that breaks §7 / §10 step 1: one owner, threshold 1, a module enabled (the shape of a
///         reused Safe with an attest module, cf. GOV-04 and Portal 8's O1 module, §14).
contract IA3ModuleSafe {
    address internal immutable owner;
    address internal immutable module;

    constructor(address owner_, address module_) {
        owner = owner_;
        module = module_;
    }

    function getOwners() external view returns (address[] memory o) {
        o = new address[](1);
        o[0] = owner;
    }

    function getThreshold() external pure returns (uint256) {
        return 1;
    }

    function getModulesPaginated(address, uint256) external view returns (address[] memory m, address next) {
        m = new address[](1);
        m[0] = module;
        next = address(0x1);
    }
}

/// @title IA3DeployChecks - IA-3 PoCs on the deploy path (IA_SCOPE §9.2). Offline, no RPC.
contract IA3DeployChecksTest is Test {
    IA3DeployHarness internal h;

    function setUp() public {
        h = new IA3DeployHarness();
    }

    /// @dev A config whose every required address is non-null and has code where `_requireReady` wants code.
    function _cfg(address safe) internal returns (Portal9Cfg memory c) {
        address code = address(new IA3NotASafe());
        c.chainId = block.chainid;
        c.safe = safe;
        c.pauser = address(0x9A05);
        c.deployer = address(0xDE91);
        c.buybackWallet = address(0xB0B0);
        c.teamWallet = address(0x7EA0);
        c.lockVault = code;
        c.create2Deployer = code;
        c.poolManager = code;
        c.positionManager = code;
        c.universalRouter = address(0x4F);
        c.argusFeeOnTransferException = address(0xA4);
        c.usdc = address(0x3600000000000000000000000000000000000000);
    }

    // ================================================================ IA3-005
    /// @notice IA3-005 (a). `safe` = any contract that is not a Safe: `getOwners()` reverts, the try/catch swallows it,
    ///         and the gate passes. Every Safe-owned singleton would take this address as its immutable `safe`.
    function test_IA3_005_requireReadyAcceptsANonSafe() public {
        Portal9Cfg memory c = _cfg(address(new IA3NotASafe()));
        h.requireReady(c); // does not revert
    }

    /// @notice IA3-005 (b). `safe` = a Safe with a module enabled and threshold 1 (GOV-04's recommended check, §3.6 of
    ///         AUDIT_REGRESSION_MAP: no modules, threshold >= 2): the gate passes. Only "the deployer is not an owner"
    ///         is checked; the deployer is indeed refused, as a control.
    function test_IA3_005_requireReadyAcceptsASafeWithAModuleAndThresholdOne() public {
        IA3ModuleSafe s = new IA3ModuleSafe(address(0x0A11CE), address(0xBAD0));
        Portal9Cfg memory c = _cfg(address(s));
        assertEq(s.getThreshold(), 1);
        (address[] memory mods,) = s.getModulesPaginated(address(0x1), 10);
        assertEq(mods.length, 1, "a module is enabled");
        h.requireReady(c); // does not revert

        // Control: the one Safe property the gate does check.
        IA3ModuleSafe owned = new IA3ModuleSafe(address(0xDE91), address(0));
        Portal9Cfg memory bad = _cfg(address(owned));
        vm.expectRevert(bytes("Portal9: the deploy key is an owner of the Safe (10 step 1)"));
        h.requireReady(bad);
    }
}
