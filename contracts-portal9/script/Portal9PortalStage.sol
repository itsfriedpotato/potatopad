// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/Script.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {ArgusV6LaneExecutor} from "../src/ArgusV6LaneExecutor.sol";
import {ArgusV6IdentityClaims} from "../src/ArgusV6IdentityClaims.sol";
import {ArgusV6CreatorRegistry} from "../src/ArgusV6CreatorRegistry.sol";
import {ArgusV6TakeoverDesk} from "../src/ArgusV6TakeoverDesk.sol";
import {ArgusV6TokenFactory} from "../src/factories/ArgusV6TokenFactory.sol";
import {ArgusV6PartsFactory} from "../src/factories/ArgusV6PartsFactory.sol";
import {ArgusV6HookFactory} from "../src/factories/ArgusV6HookFactory.sol";
import {IArgusV6LineControl} from "../src/interfaces/IArgusV6LineControl.sol";
import {IArgusV6QuoteRegistry} from "../src/interfaces/IArgusV6QuoteRegistry.sol";
import {PortalWiring} from "../src/interfaces/IArgusV6Portal.sol";
import {Portal9DeployBase, Portal9Cfg, Portal9Line} from "./Portal9DeployBase.sol";

interface IPortal9Wire {
    function wire(PortalWiring calldata w) external;
    function wired() external view returns (bool);
}

/// @title Portal9PortalStage - stage B of the deploy (§10 step 3 item 11, step 2's one-shot setters, R-POR-11)
/// @notice The Portal, deployed through the CREATE2 deployer with its init code linked to `ArgusV6LaunchMath`'s CREATE2
///         address, then every one-shot setter by the deploy key, then `portal.wire` (the R-POR-11 cross-check).
///         The Portal's creation code comes from `_portalCreationCode`: the production script (`DeployPortal9Portal`)
///         requires the build to be linked to the predicted library address (`--libraries`); the fork test re-links.
abstract contract Portal9PortalStage is Portal9DeployBase {
    uint256 internal constant N_SETTERS = 7; // executor, IdentityClaims, CreatorRegistry, desk, 3 factories

    /// @dev The Portal's creation code, linked to `lib`.
    function _portalCreationCode(address lib) internal view virtual returns (bytes memory);

    function _portalArgs(Portal9Cfg memory c, Portal9Line memory l) internal pure returns (bytes memory) {
        return abi.encode(
            c.deployer,
            IPoolManager(c.poolManager),
            IPositionManager(c.positionManager),
            c.universalRouter,
            IArgusV6LineControl(l.lineControl),
            IArgusV6QuoteRegistry(l.quoteRegistry),
            l.feeRouter
        );
    }

    function _portalInitCode(Portal9Cfg memory c, Portal9Line memory l) internal view returns (bytes memory) {
        return bytes.concat(_portalCreationCode(l.launchMath), _portalArgs(c, l));
    }

    function _predictPortal(Portal9Cfg memory c, Portal9Line memory l) internal view returns (address) {
        return _c2Address(c.create2Deployer, _salt(c, "Portal"), _portalInitCode(c, l));
    }

    function _wiring(Portal9Line memory l) internal pure returns (PortalWiring memory w) {
        w.tokenFactory = l.tokenFactory;
        w.partsFactory = l.partsFactory;
        w.hookFactory = l.hookFactory;
        w.laneExecutor = l.laneExecutor;
        w.creatorRegistry = l.creatorRegistry;
        w.takeoverDesk = l.takeoverDesk;
        w.identityClaims = l.identityClaims;
        w.lockVault = l.lockVault;
        w.basketFactory = l.basketFactory;
        w.zap = l.zap;
    }

    /// @notice Every stage-A contract and the lock vault must already have code (stage A ran on this chain).
    function _requireLineDeployed(Portal9Line memory l) internal view {
        for (uint256 i; i < N_LINE; ++i) {
            require(
                _lineAt(l, i).code.length > 0, "Portal9: a stage-A contract has no code - run DeployPortal9Line first"
            );
        }
        _hasCode(l.lockVault, "lockVault");
    }

    /// @notice Stage B. `gasUsed[0]` = the Portal deploy, `[1..7]` = the one-shot setters, `[8]` = `portal.wire`.
    ///         Must run with the deploy key as the sender (every setter is deployer-only).
    function _deployPortal(Portal9Cfg memory c, Portal9Line memory l)
        internal
        returns (address portal, uint256[N_SETTERS + 2] memory gasUsed)
    {
        _requireLineDeployed(l);
        bytes memory code = _portalInitCode(c, l);
        portal = _c2Address(c.create2Deployer, _salt(c, "Portal"), code);
        gasUsed[0] = _c2Deploy(c.create2Deployer, _salt(c, "Portal"), code, portal, "Portal");
        console2.log("  17. Portal", portal, gasUsed[0]);

        // The one-shot setters (§10 step 2), all by the deploy key, then the cross-check.
        uint256 g = gasleft();
        ArgusV6LaneExecutor(l.laneExecutor).setPortal(portal);
        gasUsed[1] = g - gasleft();
        g = gasleft();
        ArgusV6IdentityClaims(l.identityClaims).wire(l.creatorRegistry, portal);
        gasUsed[2] = g - gasleft();
        g = gasleft();
        ArgusV6CreatorRegistry(l.creatorRegistry).wire(portal, l.takeoverDesk, l.identityClaims);
        gasUsed[3] = g - gasleft();
        g = gasleft();
        ArgusV6TakeoverDesk(l.takeoverDesk).wire(portal);
        gasUsed[4] = g - gasleft();
        g = gasleft();
        ArgusV6TokenFactory(l.tokenFactory).setPortal(portal);
        gasUsed[5] = g - gasleft();
        g = gasleft();
        ArgusV6PartsFactory(l.partsFactory).setPortal(portal);
        gasUsed[6] = g - gasleft();
        g = gasleft();
        ArgusV6HookFactory(l.hookFactory).setPortal(portal);
        gasUsed[7] = g - gasleft();
        g = gasleft();
        IPortal9Wire(portal).wire(_wiring(l));
        gasUsed[8] = g - gasleft();
        require(IPortal9Wire(portal).wired(), "Portal9: the R-POR-11 cross-check did not pass");
        console2.log(
            "  one-shot setters + portal.wire: R-POR-11 cross-check passed. No quote is admitted yet, so no launch"
        );
        console2.log(
            "  can start; LineControl is paused since its constructor (Delta D1), the Safe bundle re-pauses first (idempotent)"
        );
        console2.log("  and nothing unpauses (10 step 4)");
    }
}
