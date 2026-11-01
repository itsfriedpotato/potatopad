// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {AddonDeployBase} from "./AddonDeployBase.sol";

/// @title PredictAddon - offline: the four CREATE2 addresses, checked against the line's 18, written to a JSON file.
/// @notice `tools/portal9-addon-deploy predict`. Reads the config and the line's predicted file; no RPC.
contract PredictAddon is AddonDeployBase {
    function run() external {
        AddonConfig memory c = _loadConfig();
        Item[] memory its = _items(c);
        _checkAgainstLine(c, its);
        string memory root = "addon";
        vm.serializeString(
            root,
            "_comment",
            "Run D2: the add-on's predicted CREATE2 addresses. Written by tools/portal9-addon-deploy predict; a test compares it with the build (test/unit/DeployAddon.t.sol). Nothing is deployed."
        );
        vm.serializeUint(root, "chainId", c.chainId);
        vm.serializeAddress(root, "create2Deployer", CREATE2_DEPLOYER);
        vm.serializeAddress(root, "safe", c.safe);
        vm.serializeAddress(root, "portal", c.portal);
        string memory contracts;
        for (uint256 i; i < its.length; ++i) {
            string memory k = its[i].name;
            vm.serializeAddress(k, "address", its[i].predicted);
            vm.serializeBytes32(k, "salt", its[i].salt);
            vm.serializeBytes32(k, "initCodeHash", keccak256(its[i].initCode));
            string memory one = vm.serializeBytes(k, "constructorArgs", its[i].args);
            contracts = vm.serializeString("contracts", k, one);
            console2.log(its[i].predicted, its[i].name);
        }
        string memory out = vm.serializeString(root, "contracts", contracts);
        vm.writeJson(
            out, vm.envOr("ADDON_PREDICTED", string("../docs/portal9/addon/addon-predicted-addresses.anvil.json"))
        );
    }
}

/// @title DeployAddon - run D2's SIMULATE path: deploys the four through the CREATE2 deployer inside `forge script`'s own
///        simulation, then reads every value back.
/// @notice There is NO broadcast in this run: the script holds no `vm.broadcast`, so `forge script --broadcast` has nothing
///         to send, and it refuses that context outright. A later run adds the broadcast deliberately. The Safe's
///         registration (`setPriceReader`, `setPriceVenue`, `setKeeper`, `addFeed`, ...) is not here: it is a Safe batch
///         (ADDON_CONTRACTS.md), after 12.11b and never on deploy day.
contract DeployAddon is AddonDeployBase {
    function run() external {
        require(
            !vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) && !vm.isContext(VmSafe.ForgeContext.ScriptResume),
            "addon: no broadcast path in run D2"
        );
        AddonConfig memory c = _loadConfig();
        require(block.chainid == c.chainId, "addon: wrong chain");
        Item[] memory its = _items(c);
        _checkAgainstLine(c, its);
        require(CREATE2_DEPLOYER.code.length != 0, "addon: no CREATE2 deployer on this chain");
        _deployAll(its);
        _checkDeployed(c, its);
        for (uint256 i; i < its.length; ++i) {
            console2.log(its[i].predicted, its[i].name, its[i].predicted.code.length);
        }
        console2.log("addon simulate: 4 contracts at their predictions, values read back, nothing broadcast");
    }
}
