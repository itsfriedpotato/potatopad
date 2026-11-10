// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/Script.sol";
import {Portal9DeployBase, Portal9Cfg, Portal9Line} from "./Portal9DeployBase.sol";

/// @title PredictPortal9Line - R17 step 3a, stage A: every CREATE2 address except the Portal's, from the PLAIN build.
/// @notice OFFLINE (touches no chain). Refuses while any required config address is null. Prints the table and one
///         `PORTAL9_PREDICTED_LINE <json>` line that `tools/portal9-deploy predict` writes to
///         docs/portal9/deploy/portal9-predicted-addresses.json.
///         forge script script/DeployPortal9Line.s.sol:PredictPortal9Line
contract PredictPortal9Line is Portal9DeployBase {
    function run() external returns (Portal9Line memory l) {
        Portal9Cfg memory c = _loadConfig(_configPath());
        _requireNonNull(c);
        _requireArcPins(c); // (j) review round 1 M1: offline entry points pin Arc's values too
        string[N_LINE] memory names;
        (names,,, l) = _lineSpec(c);
        console2.log("Portal 9 CREATE2 predictions (stage A, plain build) via", c.create2Deployer);
        console2.log("deployer (explicit constructor argument, v2.13 Q-D1):", c.deployer);
        for (uint256 i; i < N_LINE; ++i) {
            console2.log(string.concat("  ", vm.toString(i + 1), ". ", names[i]), _lineAt(l, i));
        }
        console2.log(string.concat("PORTAL9_PREDICTED_LINE ", _lineJson(c)));
    }
}

/// @title DeployPortal9Line - R17 step 3b, stage A: §10 step 3 items 1-11a through the CREATE2 deployer, PLAIN build.
/// @notice LineControl, QuoteRegistry, FeeRouter, ArgusV6VestingVault (V5: constructor (Safe), the sweeper), lane
///         executor, IdentityClaims, CreatorRegistry, TakeoverDesk, Token/Parts/Hook factories, the three readers,
///         BasketFactory, Zap, ArgusV6LaunchMath. Every address is asserted equal to its prediction; when the predicted file exists it must
///         agree too. Simulation (no `--broadcast`, no key):
///         forge script script/DeployPortal9Line.s.sol:DeployPortal9Line --fork-url $ARC_RPC_URL --sender <deployer>
contract DeployPortal9Line is Portal9DeployBase {
    /// @dev IA-F3b: the Safe has executed nothing before stage B ends (bundle 1 is the Safe's first transaction, runbook
    ///      §5.3 step 6), so its storage is exactly its verified creation's (safe_creation.py).
    function _expectedSafeNonce() internal pure override returns (uint256) {
        return 0;
    }

    /// @dev Round 10: 0 transactions of the deploy's own, above the nonce base (`_safeNonceBaseOf`: 0 for a fresh Safe,
    ///      as before, and the pinned Safe's `.safePin.expectedLiveNonce` for it: its transactions 0 .. base - 1 reviewed).
    function _expectedSafeNonceOf(Portal9Cfg memory c) internal pure override returns (uint256) {
        return _safeNonceBaseOf(c) + _expectedSafeNonce();
    }

    function run() external returns (Portal9Line memory l) {
        Portal9Cfg memory c = _loadConfig(_configPath());
        _requireReady(c);
        _requireApprovedConfig(c); // Tooling D1 DEPLOY-15
        if (vm.isFile(_predictedPath())) {
            string memory pj = vm.readFile(_predictedPath());
            _requirePredictedMatches(c, pj);
            (,,, Portal9Line memory p) = _lineSpec(c);
            Portal9Line memory f = _readLine(pj);
            for (uint256 i; i < N_LINE; ++i) {
                require(_lineAt(p, i) == _lineAt(f, i), "Portal9: prediction differs from the predicted file");
            }
        }
        console2.log("stage A: deploying the line as", c.deployer);
        _startBroadcast(c.deployer);
        uint256[N_LINE] memory g;
        (l, g) = _deployLine(c);
        _stopBroadcast();
        uint256 total;
        for (uint256 i; i < N_LINE; ++i) {
            total += g[i];
        }
        console2.log("stage A gas (execution, simulated):", total);
    }
}
