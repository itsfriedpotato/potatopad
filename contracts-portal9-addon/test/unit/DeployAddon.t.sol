// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

// Test code: casts of bounded test values throughout.
// forge-lint: disable-start(unsafe-typecast)

import {Test} from "forge-std/Test.sol";
import {AddonDeployBase} from "../../script/AddonDeployBase.sol";
import {DeployAddon} from "../../script/DeployAddon.s.sol";

contract DeployHarness is AddonDeployBase {
    function config() external view returns (AddonConfig memory) {
        return _loadConfig();
    }

    function items(AddonConfig memory c) external pure returns (Item[] memory) {
        return _items(c);
    }

    function line() external view returns (address[] memory all, address safe, address portal) {
        return _lineAddresses();
    }

    function check(AddonConfig memory c, Item[] memory its) external view {
        _checkAgainstLine(c, its);
    }

    function deployAll(Item[] memory its) external {
        _deployAll(its);
    }

    function checkDeployed(AddonConfig memory c, Item[] memory its) external view {
        _checkDeployed(c, its);
    }
}

/// @notice The deploy script's maths and gates: salts, predictions, collisions, the committed JSON, the simulate path.
contract DeployAddonTest is Test {
    address constant CREATE2 = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    bytes constant CREATE2_RUNTIME =
        hex"7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3";
    DeployHarness h;

    function setUp() public {
        h = new DeployHarness();
        vm.etch(CREATE2, CREATE2_RUNTIME);
    }

    function test_salts_areTheSpecsFormula() public view {
        AddonDeployBase.Item[] memory its = h.items(h.config());
        assertEq(its[0].salt, keccak256("argus.portal9.addon.v1:ArgusV6V4PriceRecorder"));
        assertEq(its[1].salt, keccak256("argus.portal9.addon.v1:ArgusV6V4RecordedTwapReader"));
        assertEq(its[2].salt, keccak256("argus.portal9.addon.v1:ArgusV6SafePriceFeed"));
        assertEq(its[3].salt, keccak256("argus.portal9.addon.v1:ArgusV6SafePriceReader"));
    }

    function test_noCollisionWithTheLinesEighteen() public view {
        AddonDeployBase.AddonConfig memory c = h.config();
        AddonDeployBase.Item[] memory its = h.items(c);
        h.check(c, its);
        (address[] memory line,, address portal) = h.line();
        assertEq(line.length, 18);
        assertEq(line[17], portal, "the Portal is one of the 18");
        assertEq(portal, h.config().portal);
        for (uint256 i; i < its.length; ++i) {
            for (uint256 k; k < line.length; ++k) {
                assertTrue(its[i].predicted != line[k]);
            }
        }
    }

    function test_check_refusesACollision() public {
        AddonDeployBase.AddonConfig memory c = h.config();
        AddonDeployBase.Item[] memory its = h.items(c);
        (address[] memory line,,) = h.line();
        its[2].predicted = line[5];
        vm.expectRevert("addon: a predicted address collides with the line");
        h.check(c, its);
    }

    function test_check_refusesASelfCollision() public {
        AddonDeployBase.AddonConfig memory c = h.config();
        AddonDeployBase.Item[] memory its = h.items(c);
        its[3].predicted = its[0].predicted;
        vm.expectRevert("addon: two add-on addresses collide");
        h.check(c, its);
    }

    function test_check_refusesAnotherSafeOrPortalOrZeroExpiry() public {
        AddonDeployBase.AddonConfig memory c = h.config();
        AddonDeployBase.Item[] memory its = h.items(c);
        c.safe = address(1);
        vm.expectRevert("addon: config.safe is not the line's Safe");
        h.check(c, its);
        c = h.config();
        c.portal = address(1);
        vm.expectRevert("addon: config.portal is not the line's Portal");
        h.check(c, its);
        c = h.config();
        c.maxExpirySpan = 0;
        vm.expectRevert("addon: config.maxExpirySpan is 0");
        h.check(c, its);
    }

    function test_deployAll_landsAtThePredictions_idempotent_valuesReadBack() public {
        AddonDeployBase.AddonConfig memory c = h.config();
        AddonDeployBase.Item[] memory its = h.items(c);
        h.deployAll(its);
        for (uint256 i; i < its.length; ++i) {
            assertGt(its[i].predicted.code.length, 0, its[i].name);
        }
        h.checkDeployed(c, its);
        h.deployAll(its); // a second run changes nothing and does not revert
        c.maxExpirySpan = 1;
        vm.expectRevert("addon: feed.maxExpirySpan");
        h.checkDeployed(c, its);
    }

    /// @dev The committed predicted file is this build's: a contract edit that forgets `predict` fails here.
    function test_committedPredictedFile_matchesThisBuild() public view {
        string memory j = vm.readFile("../docs/portal9/addon/addon-predicted-addresses.anvil.json");
        AddonDeployBase.Item[] memory its = h.items(h.config());
        for (uint256 i; i < its.length; ++i) {
            string memory p = string.concat(".contracts.", its[i].name);
            assertEq(vm.parseJsonAddress(j, string.concat(p, ".address")), its[i].predicted, its[i].name);
            assertEq(vm.parseJsonBytes32(j, string.concat(p, ".salt")), its[i].salt);
            assertEq(vm.parseJsonBytes32(j, string.concat(p, ".initCodeHash")), keccak256(its[i].initCode));
        }
    }

    function test_simulatePath_run() public {
        vm.chainId(5042);
        new DeployAddon().run();
    }
}
