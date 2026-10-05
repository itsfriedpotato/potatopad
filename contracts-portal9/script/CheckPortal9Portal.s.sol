// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/Script.sol";
import {Portal9Cfg, Portal9Line} from "./Portal9DeployBase.sol";
import {Portal9Checker} from "./CheckPortal9.s.sol";
import {Portal9LinkedBuild} from "./DeployPortal9Portal.s.sol";

/// @title CheckPortal9Portal - the checker's LINKED-build half (IA3-006, v2.24 §0.16). READ-ONLY: no sender, no key.
/// @notice Re-derives the Portal's CREATE2 address from the linked build (the init code stage B deploys) and the
///         predicted line, and checks it against the predicted file and the chain; reads the Portal's immutables, the
///         Safe (IA3-005) and the pause. The line itself is re-predicted by `CheckPortal9` (plain build). Compile with
///         the library's address, as stage B:
///         forge script script/CheckPortal9Portal.s.sol:CheckPortal9Portal --libraries \
///             src/libraries/ArgusV6LaunchMath.sol:ArgusV6LaunchMath:<line.LaunchMath> --out out/linked \
///             --cache-path cache/linked --rpc-url $ARC_RPC_URL           (or: tools/portal9-deploy check --rpc-url)
contract CheckPortal9Portal is Portal9Checker, Portal9LinkedBuild {
    function run() external {
        Portal9Cfg memory c = _loadConfig(_configPath());
        _requireReady(c);
        (Portal9Line memory l, string memory pj) = _loadLine(c);
        uint256 f = _checkParts(c, l, _addr(pj, ".portal.address"), false, true);
        require(f == 0, string.concat("Portal9 check FAILED: ", vm.toString(f), " mismatch(es) (logged above)"));
        console2.log("Portal9 check passed (linked build: the Portal re-derived)");
    }
}
