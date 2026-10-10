// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Portal9DeployBase, Portal9Cfg} from "../../../script/Portal9DeployBase.sol";
import {Portal9PortalStage} from "../../../script/Portal9PortalStage.sol";
import {PortalWiring} from "../../../src/interfaces/IArgusV6Portal.sol";

/// @notice Tooling D1 (2026-10-10): the forge gate's owner-ruled checks, over the committed deploy config.
contract ToolingD1GateHarness is Portal9DeployBase {
    function load(string memory path) external view returns (Portal9Cfg memory) {
        return _loadConfig(path);
    }

    function requireMeasuredPins(Portal9Cfg memory c) external view {
        _requireMeasuredPins(c);
    }

    function requireFresh(Portal9Cfg memory c) external view {
        _requireFresh(c);
    }
}

/// @notice Tooling D1 I9c: stage B's one-shot helpers, over mock targets.
contract ToolingD1StageHarness is Portal9PortalStage {
    function _portalCreationCode(address) internal pure override returns (bytes memory) {
        return "";
    }

    function setOnce(address target, bytes memory data, bool isSet, bool isExpected, string memory what)
        external
        returns (uint256)
    {
        return _setOnce(target, data, isSet, isExpected, what);
    }

    function portalHoldsWiring(address portal, PortalWiring memory w) external view returns (bool) {
        return _portalHoldsWiring(portal, w);
    }
}

/// @notice A one-shot target: `setPortal` once, then `PortalAlreadySet`.
contract ToolingD1OneShot {
    address public portal;
    uint256 public calls;

    function setPortal(address p) external {
        require(portal == address(0), "PortalAlreadySet");
        portal = p;
        ++calls;
    }
}

/// @notice The Portal's storage prefix: `PortalWiring _w` (slots 0-9), then `bool wired` (slot 10).
contract ToolingD1PortalStorage {
    PortalWiring internal _w;
    bool public wired;

    function set(PortalWiring memory w) external {
        _w = w;
        wired = true;
    }
}

contract ToolingD1GateForkTest is Test {
    string constant DEPLOY_DIR = "/../docs/portal9/deploy/";
    ToolingD1GateHarness h;

    function setUp() public {
        h = new ToolingD1GateHarness();
    }

    function _committed() internal view returns (Portal9Cfg memory) {
        return h.load(string.concat(vm.projectRoot(), DEPLOY_DIR, "portal9-deploy-config.json"));
    }

    function _refuses(Portal9Cfg memory c, string memory err) internal view {
        (bool ok, bytes memory r) = address(h).staticcall(abi.encodeCall(h.requireMeasuredPins, (c)));
        assertFalse(ok, err);
        assertEq(r, abi.encodeWithSignature("Error(string)", err));
    }

    // ================================================================ I5 / DEPLOY-17
    /// @notice `_requireMeasuredPins` refuses a price-read gas cap below 150,000 and a price pool whose window is below
    ///         600 s; the committed config (cap 150,000, every window >= 600 s) passes, and so does exactly 600.
    function test_I5_measuredPinsRefuseLowGasCapAndShortWindow() public view {
        Portal9Cfg memory c = _committed();
        h.requireMeasuredPins(c); // control
        string memory j = c.json;
        c.json = vm.replace(j, '"priceReadGasCap": 150000', '"priceReadGasCap": 149999');
        _refuses(c, "Portal9: config .priceReadGasCap is below 150,000 (Tooling D1 I5 / DEPLOY-17)");
        c.json = vm.replace(j, '"twapWindow": 840,', '"twapWindow": 599,');
        _refuses(
            c,
            "Portal9: config .quotes.GBPA.pricePools[0] is not a TWAP with twapWindow >= 600 s (Tooling D1 I5 / DEPLOY-17)"
        );
        c.json = vm.replace(j, '"twapWindow": 840,', '"twapWindow": 600,');
        h.requireMeasuredPins(c); // the floor itself passes
    }

    // ================================================================ I9c
    /// @notice A one-shot setter is sent when unset, skipped (no call, 0 gas) when the chain holds this config's value,
    ///         and refused when it holds another; a reverting setter's reason is bubbled.
    function test_I9c_setOnceSkipsTheExpectedValueAndRefusesAnother() public {
        ToolingD1StageHarness st = new ToolingD1StageHarness();
        ToolingD1OneShot t = new ToolingD1OneShot();
        address p = address(0xB0B);
        bytes memory data = abi.encodeCall(t.setPortal, (p));
        assertGt(st.setOnce(address(t), data, t.portal() != address(0), t.portal() == p, "T.setPortal"), 0);
        assertEq(t.portal(), p);
        assertEq(t.calls(), 1);
        // re-run: the chain holds p -> skipped, nothing sent
        assertEq(st.setOnce(address(t), data, t.portal() != address(0), t.portal() == p, "T.setPortal"), 0);
        assertEq(t.calls(), 1);
        // the chain holds another value -> refused
        bytes memory other = abi.encodeCall(t.setPortal, (address(0xBAD)));
        bool holdsBad = t.portal() == address(0xBAD); // read before expectRevert (the getter would be the next call)
        vm.expectRevert(
            bytes("Portal9: T.setPortal already holds a value that is not this config's - refusing (Tooling D1 I9c)")
        );
        st.setOnce(address(t), other, true, holdsBad, "T.setPortal");
        // a setter that reverts (here: called although set) bubbles its reason
        vm.expectRevert(bytes("PortalAlreadySet"));
        st.setOnce(address(t), data, false, false, "T.setPortal");
    }

    /// @notice A wired Portal's `_w` is read from slots 0-9 (the layout itself: test_portal9_deploy.py
    ///         test_I9c_portal_storage_layout over the build's storageLayout).
    function test_I9c_portalHoldsWiringReadsTheWiringSlots() public {
        ToolingD1StageHarness st = new ToolingD1StageHarness();
        ToolingD1PortalStorage ps = new ToolingD1PortalStorage();
        PortalWiring memory w = PortalWiring(
            address(0x11), address(0x12), address(0x13), address(0x14), address(0x15), address(0x16), address(0x17),
            address(0x18), address(0x19), address(0x1a)
        );
        assertFalse(st.portalHoldsWiring(address(ps), w), "unwired");
        ps.set(w);
        assertTrue(st.portalHoldsWiring(address(ps), w), "wired as expected");
        w.zap = address(0x1b);
        assertFalse(st.portalHoldsWiring(address(ps), w), "a different zap");
    }

    // ================================================================ I9b
    /// @notice The gate refuses a config whose measuredAtBlock is more than 170,000 blocks below the head (or above
    ///         it), and honours a lower `measuredAtBlockMaxAge` (only 1 to 170,000).
    function test_I9b_gateRefusesAStaleConfig() public {
        Portal9Cfg memory c = _committed();
        uint256 mab = vm.parseJsonUint(c.json, ".measuredAtBlock");
        vm.roll(mab);
        h.requireFresh(c);
        vm.roll(mab + 170_000);
        h.requireFresh(c); // the limit itself passes
        vm.roll(mab + 170_001);
        vm.expectRevert(
            bytes(
                "Portal9: config measuredAtBlock 23926200 is 170001 blocks below the head, more than 170000: re-measure at the head (Tooling D1 I9b)"
            )
        );
        h.requireFresh(c);
        vm.roll(mab - 1);
        vm.expectRevert(bytes("Portal9: config measuredAtBlock is above the chain's head (Tooling D1 I9b)"));
        h.requireFresh(c);
        // a config may only lower the limit
        string memory j = c.json;
        c.json = vm.replace(j, '"measuredAtBlock": 23926200,', '"measuredAtBlock": 23926200,\n  "measuredAtBlockMaxAge": 1000,');
        vm.roll(mab + 1_001);
        vm.expectRevert(
            bytes(
                "Portal9: config measuredAtBlock 23926200 is 1001 blocks below the head, more than 1000: re-measure at the head (Tooling D1 I9b)"
            )
        );
        h.requireFresh(c);
        c.json = vm.replace(j, '"measuredAtBlock": 23926200,', '"measuredAtBlock": 23926200,\n  "measuredAtBlockMaxAge": 170001,');
        vm.expectRevert(
            bytes("Portal9: config measuredAtBlockMaxAge is not 1 to 170,000 (it may only lower the limit) (Tooling D1 I9b)")
        );
        h.requireFresh(c);
    }
}
