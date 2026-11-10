// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/Script.sol";
import {ArgusV6Portal} from "../src/ArgusV6Portal.sol";
import {ArgusV6LaunchMath} from "../src/libraries/ArgusV6LaunchMath.sol";
import {Portal9Cfg, Portal9Line} from "./Portal9DeployBase.sol";
import {Portal9PortalStage} from "./Portal9PortalStage.sol";

/// @notice Stage B scripts MUST be compiled with the library's precomputed CREATE2 address in `settings.libraries`
///         (R8, v2.14 Q-R8-10), so the published standard JSON reproduces the Portal byte for byte:
///         --libraries src/libraries/ArgusV6LaunchMath.sol:ArgusV6LaunchMath:<line.LaunchMath>
///         (`tools/portal9-deploy launchmath` prints the flag). Without it the build's library address differs and
///         every stage-B entry point reverts before doing anything.
abstract contract Portal9LinkedBuild is Portal9PortalStage {
    function _portalCreationCode(address lib) internal pure override returns (bytes memory) {
        require(
            address(ArgusV6LaunchMath) == lib,
            string.concat(
                "Portal9: compile stage B with --libraries src/libraries/ArgusV6LaunchMath.sol:ArgusV6LaunchMath:",
                vm.toString(lib)
            )
        );
        return type(ArgusV6Portal).creationCode;
    }

    function _loadLine(Portal9Cfg memory c) internal view returns (Portal9Line memory l, string memory pj) {
        require(vm.isFile(_predictedPath()), "Portal9: no predicted file - run `tools/portal9-deploy predict` first");
        pj = vm.readFile(_predictedPath());
        _requirePredictedMatches(c, pj);
        l = _readLine(pj);
    }
}

/// @title PredictPortal9Portal - R17 step 3a, stage B: the Portal's CREATE2 address, from the LINKED build.
/// @notice OFFLINE. Reads the stage-A line from the predicted file. Prints `PORTAL9_PREDICTED_PORTAL <json>`.
contract PredictPortal9Portal is Portal9LinkedBuild {
    function run() external returns (address portal) {
        Portal9Cfg memory c = _loadConfig(_configPath());
        _requireNonNull(c);
        _requireArcPins(c); // (j) review round 1 M1: offline entry points pin Arc's values too
        (Portal9Line memory l,) = _loadLine(c);
        portal = _predictPortal(c, l);
        console2.log("  17. Portal (linked to LaunchMath", l.launchMath, ")", portal);
        vm.serializeAddress("p9portal", "address", portal);
        string memory j = vm.serializeBytes("p9portal", "constructorArgs", _portalArgs(c, l));
        console2.log(string.concat("PORTAL9_PREDICTED_PORTAL ", j));
    }
}

/// @title DeployPortal9Portal - R17 step 3b, stage B: the Portal, the one-shot setters and `portal.wire` (R-POR-11).
/// @notice Requires stage A on chain and the predicted file (its Portal address must equal this build's prediction).
///         Simulation: forge script script/DeployPortal9Portal.s.sol:DeployPortal9Portal --libraries <...> \
///             --fork-url $ARC_RPC_URL --sender <deployer>
contract DeployPortal9Portal is Portal9LinkedBuild {
    /// @dev IA-F3b: the Safe has executed nothing before stage B ends (bundle 1 is the Safe's first transaction, runbook
    ///      §5.3 step 6), so its storage is exactly its verified creation's (safe_creation.py).
    function _expectedSafeNonce() internal pure override returns (uint256) {
        return 0;
    }

    /// @dev Round 10: as stage A, the nonce base (`_safeNonceBaseOf`: 0 for a fresh Safe, the pinned Safe's
    ///      `.safePin.reviewedThroughNonce` for it).
    function _expectedSafeNonceOf(Portal9Cfg memory c) internal pure override returns (uint256) {
        return _safeNonceBaseOf(c) + _expectedSafeNonce();
    }

    function run() external returns (address portal) {
        Portal9Cfg memory c = _loadConfig(_configPath());
        _requireReady(c);
        _requireApprovedConfig(c); // Tooling D1 DEPLOY-15
        (Portal9Line memory l, string memory pj) = _loadLine(c);
        _beforeBroadcast(c, l, _addr(pj, ".portal.address"));
        console2.log("stage B: deploying the Portal and wiring as", c.deployer);
        _startBroadcast(c.deployer);
        uint256[N_SETTERS + 2] memory g;
        (portal, g) = _deployPortal(c, l);
        _stopBroadcast();
        uint256 total;
        for (uint256 i; i < g.length; ++i) {
            total += g[i];
        }
        console2.log("stage B gas (execution, simulated):", total);
    }

    /// @dev Stage B's last checks before anything is sent (re-audit RA-T-5: its call site of the vault check, tested):
    ///      the predicted file names a Portal, this build predicts the same one, slot 7's vault is none of the
    ///      PoolManager, PositionManager, FeeRouter or that Portal (AF-61), and it is the Safe's.
    function _beforeBroadcast(Portal9Cfg memory c, Portal9Line memory l, address predicted) internal {
        require(
            predicted != address(0), "Portal9: the predicted file has no Portal - run `tools/portal9-deploy predict`"
        );
        require(_predictPortal(c, l) == predicted, "Portal9: this build's Portal prediction differs from the file");
        _requireVaultDistinct(c, l, predicted); // AF-61: not the PoolManager, PositionManager, FeeRouter or Portal
        _requireVaultBeforeWire(c, l); // audit round 2 R2-T-3: slot 7 before the irreversible wire
    }
}
