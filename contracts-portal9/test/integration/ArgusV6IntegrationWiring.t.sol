// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ArgusV6Portal} from "../../src/ArgusV6Portal.sol";
import {ArgusV6CreatorRegistry} from "../../src/ArgusV6CreatorRegistry.sol";
import {ArgusV6TakeoverDesk} from "../../src/ArgusV6TakeoverDesk.sol";
import {ArgusV6IdentityClaims} from "../../src/ArgusV6IdentityClaims.sol";
import {ArgusV6LaunchMath} from "../../src/libraries/ArgusV6LaunchMath.sol";
import {IArgusV6IdentityClaims} from "../../src/interfaces/IArgusV6IdentityClaims.sol";
import {IArgusV6TakeoverDesk} from "../../src/interfaces/IArgusV6TakeoverDesk.sol";
import {IArgusV6Portal, PortalWiring} from "../../src/interfaces/IArgusV6Portal.sol";
import {LaunchParams} from "../../src/types/ArgusV6Types.sol";
import {IntegrationUnitBase} from "./IntegrationUnitBase.sol";

/// @notice R11c, R-POR-11 / §10 steps 2-3 against the REAL counterparts: the line deployed in dependency order, the
///         deploy key an explicit argument everywhere (Q-D1), IdentityClaims / CreatorRegistry / TakeoverDesk /
///         `ArgusV6LaunchMath` / the Portal through the CREATE2 deployer, every one-shot setter, then the Portal's
///         cross-check (it passes), and one negative per real counterpart (it names that counterpart).
contract ArgusV6IntegrationWiringTest is IntegrationUnitBase {
    /// @notice The cross-check passed against the REAL registry, desk and IdentityClaims; every one-shot setter is
    ///         locked; the CREATE2 deployer is never the wiring party; the Portal runs the step-11 library.
    function test_R_POR_11_realCrossCheckPasses() public view {
        assertTrue(portal.wired());
        // The triangle and the Portal, as the cross-check read them.
        assertEq(registry.portal(), address(portal));
        assertEq(registry.takeoverDesk(), address(desk));
        assertEq(registry.identityClaims(), address(ic));
        assertEq(desk.portal(), address(portal));
        assertEq(desk.registry(), address(registry));
        assertEq(ic.portal(), address(portal));
        assertEq(ic.registry(), address(registry));
        // Q-D1: the explicit deploy key, not the CREATE2 deployer (which was `msg.sender` at construction).
        assertEq(registry.deployer(), DEPLOYER);
        assertEq(desk.deployer(), DEPLOYER);
        assertEq(ic.deployer(), DEPLOYER);
        assertEq(portal.deployer(), DEPLOYER);
        // §10 step 2: deployed through 0x4e59 at their CREATE2 addresses (checked in `_c2`), so they are not plain
        // `new` children of this test.
        assertEq(
            address(registry),
            _c2Address(
                _salt("CreatorRegistry", bytes32(0)),
                abi.encodePacked(type(ArgusV6CreatorRegistry).creationCode, abi.encode(SAFE, DEPLOYER))
            )
        );
        // §10 step 3.11: the Portal is linked to the library deployed at that step, not forge's auto-deployed copy.
        assertTrue(launchMath != address(ArgusV6LaunchMath));
        // Same library: a library's runtime embeds its own address (the delegatecall guard), so compare with it masked.
        assertEq(
            keccak256(_mask(launchMath.code, launchMath)),
            keccak256(_mask(address(ArgusV6LaunchMath).code, address(ArgusV6LaunchMath))),
            "same library runtime"
        );
        assertTrue(_contains(address(portal).code, launchMath), "Portal calls the step-11 library");
        assertFalse(_contains(address(portal).code, address(ArgusV6LaunchMath)), "not forge's copy");
        // v2.14 Q-P3-6 / §10 step 4: the Safe set the signer set 2-of-3 after deploy; providers x and github (DEC-5).
        assertEq(ic.threshold(), 2);
        assertEq(ic.signers().length, 3);
        assertTrue(ic.isProvider(X) && ic.isProvider(GITHUB));
    }

    /// @notice Every one-shot setter is locked after the bring-up (§10 step 2).
    function test_R_POR_11_settersLocked() public {
        vm.startPrank(DEPLOYER);
        vm.expectRevert(ArgusV6CreatorRegistry.AlreadyWired.selector);
        registry.wire(address(portal), address(desk), address(ic));
        vm.expectRevert(IArgusV6TakeoverDesk.AlreadyWired.selector);
        desk.wire(address(portal));
        vm.expectRevert(IArgusV6IdentityClaims.AlreadyWired.selector);
        ic.wire(address(registry), address(portal));
        vm.expectRevert(IArgusV6Portal.AlreadyWired.selector);
        portal.wire(_wiringOf(_current()));
        vm.stopPrank();
    }

    /// @notice §10 / R-POR-11: a line whose cross-check has not run refuses every launch.
    function test_R_POR_11_unwiredLineRefusesLaunches() public {
        Line memory l = _deployLine(Miswire.NONE, keccak256("unwired"));
        vm.prank(SAFE);
        l.lineControl.unpause();
        LaunchParams memory p = _params(CREATOR, USDC, _wallet(address(0xC0FFEE)));
        vm.prank(CREATOR, CREATOR);
        vm.expectRevert(IArgusV6Portal.LaunchesPaused.selector);
        l.portal.launch(p);
    }

    // ================================================================ one negative per real counterpart
    /// @notice The REAL CreatorRegistry names another TakeoverDesk: the cross-check names the registry.
    function test_R_POR_11_negative_registry() public {
        _expectMiswire(Miswire.REGISTRY, keccak256("bad-registry"));
    }

    /// @notice The REAL TakeoverDesk was built against another registry: the cross-check names the desk.
    function test_R_POR_11_negative_desk() public {
        _expectMiswire(Miswire.DESK, keccak256("bad-desk"));
    }

    /// @notice The REAL IdentityClaims names another Portal: the cross-check names IdentityClaims.
    function test_R_POR_11_negative_identityClaims() public {
        _expectMiswire(Miswire.IDENTITY, keccak256("bad-ic"));
    }

    /// @notice A real counterpart that was never wired (`portal() == 0`) fails the cross-check too (the registry's
    ///         `wire` is the last setter skipped here).
    function test_R_POR_11_negative_registryNotWired() public {
        Line memory l = _deployLineSkippingRegistryWire(keccak256("unwired-registry"));
        vm.prank(DEPLOYER);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6Portal.WiringMismatch.selector, address(l.registry)));
        l.portal.wire(_wiringOf(l));
    }

    // ================================================================ helpers
    function _expectMiswire(Miswire m, bytes32 ns) internal {
        Line memory l = _deployLine(m, ns);
        address named =
            m == Miswire.REGISTRY ? address(l.registry) : m == Miswire.DESK ? address(l.desk) : address(l.ic);
        PortalWiring memory w = _wiringOf(l);
        vm.prank(DEPLOYER);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6Portal.WiringMismatch.selector, named));
        l.portal.wire(w);
        assertFalse(l.portal.wired());
    }

    /// @dev A full line whose wiring names a registry that was deployed but never wired (its `portal()` is zero). The
    ///      Portal checks `portal()` on the registry before the desk's `registry()`, so the registry is named.
    function _deployLineSkippingRegistryWire(bytes32 ns) internal returns (Line memory l) {
        l = _deployLine(Miswire.NONE, ns);
        ArgusV6CreatorRegistry fresh = ArgusV6CreatorRegistry(
            _c2(
                _salt("CreatorRegistry-unwired", ns),
                abi.encodePacked(type(ArgusV6CreatorRegistry).creationCode, abi.encode(SAFE, DEPLOYER))
            )
        );
        l.registry = fresh;
    }

    function _current() internal view returns (Line memory l) {
        l.lineControl = lineControl;
        l.reg = reg;
        l.router = router;
        l.vault = vault;
        l.executor = executor;
        l.ic = ic;
        l.registry = registry;
        l.desk = desk;
        l.tokenFactory = tokenFactory;
        l.partsFactory = partsFactory;
        l.hookFactory = hookFactory;
        l.basketFactory = basketFactory;
        l.launchMath = launchMath;
        l.portal = portal;
    }

    /// @dev `code` with every occurrence of `a` zeroed.
    function _mask(bytes memory code, address a) internal pure returns (bytes memory) {
        bytes20 b = bytes20(a);
        for (uint256 i; i + 20 <= code.length; ++i) {
            bool same = true;
            for (uint256 j; j < 20; ++j) {
                if (code[i + j] != b[j]) {
                    same = false;
                    break;
                }
            }
            if (!same) continue;
            for (uint256 j; j < 20; ++j) {
                code[i + j] = 0;
            }
        }
        return code;
    }

    function _contains(bytes memory code, address a) internal pure returns (bool) {
        bytes20 b = bytes20(a);
        for (uint256 i; i + 20 <= code.length; ++i) {
            bool same = true;
            for (uint256 j; j < 20; ++j) {
                if (code[i + j] != b[j]) {
                    same = false;
                    break;
                }
            }
            if (same) return true;
        }
        return false;
    }
}
