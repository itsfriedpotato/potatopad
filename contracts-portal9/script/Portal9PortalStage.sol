// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/Script.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {ArgusV6LaneExecutor} from "../src/ArgusV6LaneExecutor.sol";
import {ArgusV6IdentityClaims} from "../src/ArgusV6IdentityClaims.sol";
import {ArgusV6CreatorRegistry} from "../src/ArgusV6CreatorRegistry.sol";
import {ArgusV6TakeoverDesk} from "../src/ArgusV6TakeoverDesk.sol";
import {IArgusV6FactoryWiring} from "../src/interfaces/IArgusV6Factories.sol";
import {IArgusV6LineControl} from "../src/interfaces/IArgusV6LineControl.sol";
import {IArgusV6QuoteRegistry} from "../src/interfaces/IArgusV6QuoteRegistry.sol";
import {PortalWiring} from "../src/interfaces/IArgusV6Portal.sol";
import {ArgusV6VestingVault} from "../src/ArgusV6VestingVault.sol";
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

    /// @notice Audit round 2 R2-T-3, inside stage B (so a hand-typed run checks it too): the vault that `wire` binds to
    ///         slot 7 has code, answers `sweeper() == addresses.safe`, and its runtime is this build's
    ///         `ArgusV6VestingVault(Safe)` but for the CBOR metadata tail (the linked build's metadata hash differs from
    ///         stage A's plain build, R17 Q5; the vault links no library, so nothing else does). The exact code hash and
    ///         the line re-predicted are the plain build's `CheckPortal9PreWire`, which the tooling runs first.
    function _requireVaultBeforeWire(Portal9Cfg memory c, Portal9Line memory l) internal {
        address v = l.vestingVault;
        (bool ok, bytes memory r) = v.staticcall(abi.encodeWithSignature("sweeper()"));
        require(
            v.code.length > 0 && ok && r.length == 32 && abi.decode(r, (address)) == c.safe,
            "Portal9: the predicted vesting vault is not a vault of the Safe (no code, or sweeper() is not addresses.safe; R2-T-3)"
        );
        uint256 snap = vm.snapshotState();
        bytes memory want = address(new ArgusV6VestingVault(c.safe)).code;
        vm.revertToState(snap);
        require(
            keccak256(_withoutMetadata(v.code)) == keccak256(_withoutMetadata(want)),
            "Portal9: the predicted vesting vault's runtime is not this build's ArgusV6VestingVault(Safe) (R2-T-3)"
        );
    }

    /// @notice AF-61 (P9 audit final changes; `R2 J8`, CONFIRMED 2026-10-16: accept on chain, enforce off chain): the
    ///         vault that `wire` binds to slot 7 is none of the PoolManager, the PositionManager, the FeeRouter or the
    ///         Portal. `wire` checks the vault only as non-zero and distinct from the other nine slots
    ///         (`ArgusV6LaunchMath.checkWiring`); a vault at any of these four makes every launch fail and needs a
    ///         redeploy. Stage B (`_beforeBroadcast`) and the pre-wire check (`CheckPortal9PreWire._runPreWire`) refuse it.
    function _requireVaultDistinct(Portal9Cfg memory c, Portal9Line memory l, address portal) internal pure {
        address v = l.vestingVault;
        require(v != c.poolManager, "Portal9: the vesting vault is the PoolManager (AF-61)");
        require(v != c.positionManager, "Portal9: the vesting vault is the PositionManager (AF-61)");
        require(v != l.feeRouter, "Portal9: the vesting vault is the FeeRouter (AF-61)");
        require(v != portal, "Portal9: the vesting vault is the Portal (AF-61)");
    }

    /// @dev Runtime code without its CBOR metadata (the last two bytes give its length); refuses a malformed tail.
    function _withoutMetadata(bytes memory code) internal pure returns (bytes memory out) {
        require(code.length >= 2, "Portal9: no runtime code (R2-T-3)");
        uint256 n = (uint256(uint8(code[code.length - 2])) << 8) | uint8(code[code.length - 1]);
        require(n + 2 <= code.length, "Portal9: malformed metadata tail (R2-T-3)");
        out = new bytes(code.length - n - 2);
        for (uint256 i; i < out.length; ++i) {
            out[i] = code[i];
        }
    }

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
        w.vestingVault = l.vestingVault; // V5: the stage-A vault
        w.basketFactory = l.basketFactory;
        w.zap = l.zap;
    }

    /// @notice Every stage-A contract (the vesting vault among them since V5) must already have code (stage A ran on
    ///         this chain).
    function _requireLineDeployed(Portal9Line memory l) internal view {
        for (uint256 i; i < N_LINE; ++i) {
            require(
                _lineAt(l, i).code.length > 0, "Portal9: a stage-A contract has no code - run DeployPortal9Line first"
            );
        }
    }

    /// @notice Tooling D1 I9c: one one-shot setter. `isSet`: the chain already holds a value; `isExpected`: it is this
    ///         config's. Set and expected: skipped (0 gas). Set and different: refused. Unset: sent by the deploy key.
    function _setOnce(address target, bytes memory data, bool isSet, bool isExpected, string memory what)
        internal
        returns (uint256 gasUsed)
    {
        if (isSet) {
            require(
                isExpected,
                string.concat("Portal9: ", what, " already holds a value that is not this config's - refusing (Tooling D1 I9c)")
            );
            console2.log("  already set, skipped:", what);
            return 0;
        }
        uint256 g = gasleft();
        (bool ok, bytes memory ret) = _send(target, data); // Tooling D1 DEPLOY-10: explicit gas limit
        gasUsed = g - gasleft();
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(ret, 0x20), mload(ret))
            }
        }
    }

    /// @notice Tooling D1 I9c: the Portal keeps its wiring in `_w` (storage slots 0-9, `PortalWiring`'s field order;
    ///         `wired` is slot 10) with no getter, so a re-run reads the slots. ToolingD1GateFork checks the layout.
    function _portalHoldsWiring(address portal, PortalWiring memory w) internal view returns (bool) {
        address[10] memory want = [
            w.tokenFactory,
            w.partsFactory,
            w.hookFactory,
            w.laneExecutor,
            w.creatorRegistry,
            w.takeoverDesk,
            w.identityClaims,
            w.vestingVault,
            w.basketFactory,
            w.zap
        ];
        for (uint256 i; i < 10; ++i) {
            if (address(uint160(uint256(vm.load(portal, bytes32(i))))) != want[i]) return false;
        }
        return true;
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
        console2.log("  18. Portal", portal, gasUsed[0]); // after the 17 stage-A contracts (V5)

        // The one-shot setters (§10 step 2), all by the deploy key, then the cross-check. Tooling D1 I9c: stage B is
        // re-runnable. Each setter is skipped when the chain already holds this config's value, and refused when it
        // holds another (a one-shot cannot be corrected; stop and tell M).
        address p = portal;
        ArgusV6LaneExecutor ex = ArgusV6LaneExecutor(l.laneExecutor);
        gasUsed[1] = _setOnce(
            address(ex),
            abi.encodeCall(ex.setPortal, (p)),
            ex.portal() != address(0),
            ex.portal() == p,
            "LaneExecutor.setPortal"
        );
        ArgusV6IdentityClaims ic = ArgusV6IdentityClaims(l.identityClaims);
        gasUsed[2] = _setOnce(
            address(ic),
            abi.encodeCall(ic.wire, (l.creatorRegistry, p)),
            ic.registry() != address(0),
            ic.registry() == l.creatorRegistry && ic.portal() == p,
            "IdentityClaims.wire"
        );
        ArgusV6CreatorRegistry cr = ArgusV6CreatorRegistry(l.creatorRegistry);
        gasUsed[3] = _setOnce(
            address(cr),
            abi.encodeCall(cr.wire, (p, l.takeoverDesk, l.identityClaims)),
            cr.portal() != address(0),
            cr.portal() == p && cr.takeoverDesk() == l.takeoverDesk && cr.identityClaims() == l.identityClaims,
            "CreatorRegistry.wire"
        );
        ArgusV6TakeoverDesk td = ArgusV6TakeoverDesk(l.takeoverDesk);
        gasUsed[4] = _setOnce(
            address(td), abi.encodeCall(td.wire, (p)), td.portal() != address(0), td.portal() == p, "TakeoverDesk.wire"
        );
        address[3] memory fs = [l.tokenFactory, l.partsFactory, l.hookFactory];
        string[3] memory fn = ["TokenFactory.setPortal", "PartsFactory.setPortal", "HookFactory.setPortal"];
        for (uint256 i; i < 3; ++i) {
            address fp = IArgusV6FactoryWiring(fs[i]).portal(); // ArgusV6FactoryBase, the same on all three
            gasUsed[5 + i] = _setOnce(
                fs[i], abi.encodeCall(IArgusV6FactoryWiring.setPortal, (p)), fp != address(0), fp == p, fn[i]
            );
        }
        gasUsed[8] = _setOnce(
            p,
            abi.encodeCall(IPortal9Wire.wire, (_wiring(l))),
            IPortal9Wire(p).wired(),
            _portalHoldsWiring(p, _wiring(l)),
            "Portal.wire"
        );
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
