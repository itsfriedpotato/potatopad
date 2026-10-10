// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Portal9DeployBase, Portal9Cfg} from "../../../script/Portal9DeployBase.sol";

/// @notice Tooling D1 (2026-10-10): the forge gate's owner-ruled checks, over the committed deploy config.
contract ToolingD1GateHarness is Portal9DeployBase {
    function load(string memory path) external view returns (Portal9Cfg memory) {
        return _loadConfig(path);
    }

    function requireMeasuredPins(Portal9Cfg memory c) external view {
        _requireMeasuredPins(c);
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
}
