// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/Script.sol";
import {ArgusV6LineControl} from "../src/ArgusV6LineControl.sol";
import {ArgusV6QuoteRegistry} from "../src/ArgusV6QuoteRegistry.sol";
import {ArgusV6FeeRouter} from "../src/ArgusV6FeeRouter.sol";
import {ArgusV6LaneExecutor} from "../src/ArgusV6LaneExecutor.sol";
import {ArgusV6IdentityClaims} from "../src/ArgusV6IdentityClaims.sol";
import {ArgusV6CreatorRegistry} from "../src/ArgusV6CreatorRegistry.sol";
import {ArgusV6TakeoverDesk} from "../src/ArgusV6TakeoverDesk.sol";
import {ArgusV6PartsFactory} from "../src/factories/ArgusV6PartsFactory.sol";
import {ArgusV6BasketFactory} from "../src/factories/ArgusV6BasketFactory.sol";
import {ArgusV6Basket} from "../src/ArgusV6Basket.sol";
import {ArgusV6Zap} from "../src/ArgusV6Zap.sol";
import {ArgusV6VestingVault} from "../src/ArgusV6VestingVault.sol";
import {IArgusV6TakeoverDesk} from "../src/interfaces/IArgusV6TakeoverDesk.sol";
import {IArgusV6BasketFactory} from "../src/interfaces/IArgusV6Baskets.sol";
import {ArgusV6PriceVenueKinds as Kinds} from "../src/libraries/ArgusV6PriceVenueKinds.sol";
import {QuoteKind, PricePool, PricePoolSpec, VenueKind} from "../src/types/ArgusV6Types.sol";
import {Portal9Cfg, Portal9Line} from "./Portal9DeployBase.sol";
import {Portal9Bundles} from "./Portal9SafeBundle.s.sol";
import {Portal9PortalStage} from "./Portal9PortalStage.sol";
import {Portal9ArcConstants} from "./Portal9ArcConstants.sol";

/// @notice The Portal's views the checker reads: the wiring flag and its constructor immutables (IA3-006).
interface IPortal9View {
    function wired() external view returns (bool);
    function deployer() external view returns (address);
    function poolManager() external view returns (address);
    function positionManager() external view returns (address);
    function universalRouter() external view returns (address);
    function lineControl() external view returns (address);
    function quoteRegistry() external view returns (address);
    function feeRouter() external view returns (address);
}

interface IPortalBound9 {
    function portal() external view returns (address);
}

interface ISafeOwned9 {
    function safe() external view returns (address);
}

/// @title Portal9Checker - the read-only post-deploy check (R17 step 3d; IA3-005, IA3-006, IA2-002)
/// @notice After stage A, stage B, Safe bundle 1 (bundle 2 optional) and the Safe's signer set: every address has code
///         and equals the prediction (the line is re-predicted from the PLAIN build, the Portal re-derived from the
///         LINKED build); the Portal's immutables; every wiring link and one-shot is locked; the R-POR-11 cross-check
///         passed; the router's basket factory answers `isBasket(0) == false`; every config value on chain equals the
///         file (every price-pool field, the desk settings, the signer set: 3 signers, threshold 2); every
///         `admitAtDeploy: false` quote is not admitted (WETH since run A12, M 2026-10-25; GBPA since run A17, M
///         2026-10-27; the count comes from the config, never a constant); launches are paused; the Safe is a Safe v1.4.1 or
///         v1.5.0 proxy with the §7 shape, and v1.4.1 (round 8 T2, check 15: v1.5.0 is refused), its own code the
///         recorded SafeProxy code of its version (IA-F3, V-A-02),
///         running the recorded singleton and handler code, its `nonce()` exactly `PORTAL9_SAFE_NONCE` (IA-F3b: the
///         Safe transactions the runbook expects by then; unset fails), with no pauser or hot key
///         (`hotKeys` ∪ a non-null `canaryTrader` / `keeper`) among its owners (`_safeChecks`, IA-R3b, IA-R3c, IA-R3d). Each mismatch is logged; any mismatch reverts at the end
///         (non-zero exit).
///         TWO ENTRY POINTS, because the two builds cannot meet in one compilation (v2.20 R17 Q5: `--libraries` changes
///         every contract's metadata): `CheckPortal9` (plain build: everything but the Portal's re-derivation) and
///         `CheckPortal9Portal` (linked build: the Portal's re-derivation, its immutables, the Safe, paused).
///         `tools/portal9-deploy check --rpc-url` runs both; the runbook requires both to pass before the final
///         `unpause` (PORTAL9_DEPLOY_SCRIPTS_REPORT.md §5.3).
abstract contract Portal9Checker is Portal9Bundles, Portal9PortalStage {
    /// @dev §10 step 4: the identity signer set is 3 signers, threshold 2 (v2.14; IA3-006, v2.24 §0.16).
    uint256 internal constant SIGNER_COUNT = 3;
    uint256 internal constant SIGNER_THRESHOLD = 2;

    uint256 internal _fails;
    uint256 internal _checks;

    function _ok(bool cond, string memory what) internal {
        ++_checks;
        if (!cond) {
            ++_fails;
            console2.log("  MISMATCH:", what);
        }
    }

    function _eqA(address got, address want, string memory what) internal {
        _ok(got == want, string.concat(what, ": got ", vm.toString(got), ", want ", vm.toString(want)));
    }

    function _eqU(uint256 got, uint256 want, string memory what) internal {
        _ok(got == want, string.concat(what, ": got ", vm.toString(got), ", want ", vm.toString(want)));
    }

    /// @dev `portal()` through a staticcall, so a contract without it is a mismatch, not a revert.
    function _portalOf(address a) internal view returns (address p) {
        (bool ok, bytes memory r) = a.staticcall(abi.encodeCall(IPortalBound9.portal, ()));
        if (ok && r.length == 32) p = abi.decode(r, (address));
    }

    /// @notice Runs every check (one build that can produce both the line's and the Portal's init code: the fork
    ///         test's harness); returns the number of mismatches (logged). `expected` = the predicted line;
    ///         `portal` = the predicted Portal.
    function _check(Portal9Cfg memory c, Portal9Line memory expected, address portal) internal returns (uint256) {
        return _checkParts(c, expected, portal, true, true);
    }

    /// @param linePart   the checks that need the PLAIN build (the 17 line addresses re-predicted) and the config.
    /// @param portalPart the Portal's CREATE2 address re-derived (IA3-006), which needs the LINKED build.
    ///        Both parts read the Portal's immutables, the Safe and the pause.
    function _checkParts(
        Portal9Cfg memory c,
        Portal9Line memory expected,
        address portal,
        bool linePart,
        bool portalPart
    ) internal returns (uint256) {
        _fails = 0;
        _checks = 0;
        if (linePart) _checkAddresses(c, expected, portal);
        if (portalPart) {
            _eqA(_predictPortal(c, expected), portal, "Portal re-derived (CREATE2, linked build) vs expected");
            _ok(portal.code.length > 0, "Portal has code");
        }
        if (_fails != 0) return _fails; // nothing further is meaningful against the wrong contracts
        _checkSafe(c);
        _checkPortal(c, expected, portal);
        if (linePart) {
            _checkVault(c, expected, portal);
            _checkWiring(c, expected, portal);
            _checkConfig(c, expected);
            _checkBaskets(c, expected);
        }
        uint8 post = _postUnpauseStep();
        if (post == 0) {
            _ok(ArgusV6LineControl(expected.lineControl).launchesPaused(), "launches are paused (LineControl)");
        } else {
            _checkPostUnpause(expected, post, linePart ? vm.readFile(_manifestFile()) : "");
            if (post == ADDON_STEP && linePart) _checkAddon(c.safe, expected, vm.readFile(vm.envString(ADDON_PREDICTED_ENV)));
        }
        console2.log("checks:", _checks, "mismatches:", _fails);
        return _fails;
    }

    /// @notice Run A21 (T6, Andrew's round 7: the checker "fail[s] after the unpause and do[es] not see 12.11a's
    ///         factory"). `PORTAL9_CHECK_STAGE` unset or `deploy`: every check up to the final unpause (launches paused;
    ///         0). `post-unpause` with `PORTAL9_CHECK_AFTER` `12.11` (1), `12.11a` (2) or `12.11b` (3): launches unpaused,
    ///         and the canary manifest's 12.11a / 12.11b (`dexFactory`, `priceVenue`) as executed by then. Run D3 (T6):
    ///         `addon` (4): 12.11b's set, and the v4 quote add-on's readers and venues (`_checkAddon`). Anything else
    ///         reverts (`tools/portal9-deploy check --stage post-unpause --after <step>` sets both).
    string internal constant CHECK_STAGE_ENV = "PORTAL9_CHECK_STAGE";
    string internal constant CHECK_AFTER_ENV = "PORTAL9_CHECK_AFTER";
    uint8 internal constant ADDON_STEP = 4;
    string internal constant ADDON_PREDICTED_ENV = "PORTAL9_ADDON_PREDICTED";

    function _postUnpauseStep() internal view virtual returns (uint8) {
        return _stepOf(vm.envOr(CHECK_STAGE_ENV, string("deploy")), vm.envOr(CHECK_AFTER_ENV, string("")));
    }

    function _stepOf(string memory stage_, string memory after_) internal pure returns (uint8) {
        bytes32 stage = keccak256(bytes(stage_));
        if (stage == keccak256("deploy")) return 0;
        require(stage == keccak256("post-unpause"), "Portal9: PORTAL9_CHECK_STAGE is deploy or post-unpause");
        bytes32 a = keccak256(bytes(after_));
        if (a == keccak256("12.11")) return 1;
        if (a == keccak256("12.11a")) return 2;
        if (a == keccak256("addon")) return ADDON_STEP;
        require(a == keccak256("12.11b"), "Portal9: PORTAL9_CHECK_AFTER is 12.11, 12.11a, 12.11b or addon");
        return 3;
    }

    /// @dev Run D3 (T6): a quote not admitted at deploy stays so through 12.11b. After the add-on's steps the Safe may have
    ///      admitted it onto a recorded or Safe-set route; the event scan's `--after addon` holds it to the config's plan.
    function _notAdmittedHolds(uint8 post, bool admitted_) internal pure returns (bool) {
        return post == ADDON_STEP || !admitted_;
    }

    /// @notice Run D3 (T6): after the add-on's steps. From its predicted file (`PORTAL9_ADDON_PREDICTED`, which `tools/
    ///         portal9-deploy check` sets for this kind of config): each kind's reader registered, each venue approved with
    ///         its kind, every contract's code hash the file's pin, each venue's Safe this config's. An asset's feed and
    ///         route are per-asset and the event scan's (`--after addon`).
    function _checkAddon(address safe, Portal9Line memory l, string memory j) internal {
        ArgusV6QuoteRegistry reg = ArgusV6QuoteRegistry(l.quoteRegistry);
        string[4] memory names = [
            string("ArgusV6V4PriceRecorder"),
            "ArgusV6V4RecordedTwapReader",
            "ArgusV6SafePriceFeed",
            "ArgusV6SafePriceReader"
        ];
        string[2] memory kinds = [string("V4_RECORDED_TWAP"), "SAFE_SET_PRICE"];
        for (uint256 i; i < 4; ++i) {
            string memory p = string.concat(".contracts.", names[i]);
            address a = vm.parseJsonAddress(j, string.concat(p, ".address"));
            _ok(a.code.length != 0, string.concat("add-on: ", names[i], " has code"));
            _ok(
                keccak256(a.code) == vm.parseJsonBytes32(j, string.concat(p, ".runtimeCodeHash")),
                string.concat("add-on: ", names[i], " runs the predicted file's code")
            );
        }
        for (uint256 i; i < 2; ++i) {
            address venue = vm.parseJsonAddress(j, string.concat(".contracts.", names[i * 2], ".address"));
            address reader = vm.parseJsonAddress(j, string.concat(".contracts.", names[i * 2 + 1], ".address"));
            bytes32 kind = _bytes32(kinds[i]);
            _ok(reg.priceReader(kind) == reader, string.concat("add-on: priceReader(", kinds[i], ") is its reader"));
            _ok(reg.isPriceReader(reader), string.concat("add-on: isPriceReader(", kinds[i], "'s reader)"));
            _ok(!reg.isCurrentPriceOnly(kind), string.concat("add-on: ", kinds[i], " is not current-price-only"));
            (bool approved, bytes32 vk) = reg.priceVenues(venue);
            _ok(approved && vk == kind, string.concat("add-on: priceVenues(its venue) = (true, ", kinds[i], ")"));
            (bool ok, bytes memory r) = venue.staticcall(abi.encodeWithSignature("safe()"));
            _ok(ok && r.length == 32 && abi.decode(r, (address)) == safe, string.concat("add-on: the ", kinds[i], " venue's Safe"));
        }
    }

    /// @notice The canary manifest (`PORTAL9_CANARY_MANIFEST`, else the production file), as the canary scripts read it.
    function _manifestFile() internal view virtual returns (string memory) {
        return vm.envOr(
            "PORTAL9_CANARY_MANIFEST",
            string.concat(vm.projectRoot(), "/../docs/portal9/deploy/portal9-canary-manifest.json")
        );
    }

    /// @notice Run A21 (T6): after 12.11 launches are unpaused; the manifest's 12.11a factory is the generated
    ///         post-deploy venue (`Portal9ArcConstants.postDeployVenues`), listed in `LineControl.dexFactories` with the
    ///         manifest's kind from 12.11a on and not before; approved in `QuoteRegistry.priceVenues` with the venue's
    ///         kind from 12.11b on and not before. `manifestJson` empty (the linked build's half): the pause only.
    function _checkPostUnpause(Portal9Line memory l, uint8 post, string memory manifestJson) internal {
        ArgusV6LineControl lc = ArgusV6LineControl(l.lineControl);
        _ok(!lc.launchesPaused(), "launches are unpaused (post-unpause stage: 12.11 executed)");
        if (bytes(manifestJson).length == 0) return;
        address f = vm.parseJsonAddress(manifestJson, ".dexFactory.factory");
        uint256 dexKind = vm.parseJsonUint(manifestJson, ".dexFactory.kind");
        bytes32 venueKind = _bytes32(vm.parseJsonString(manifestJson, ".priceVenue.venueKind"));
        Portal9ArcConstants.KnownVenue[] memory v = Portal9ArcConstants.postDeployVenues();
        _ok(
            v.length == 1 && v[0].factory == f && vm.parseJsonAddress(manifestJson, ".priceVenue.factory") == f
                && _bytes32(v[0].kind) == venueKind,
            "the manifest's 12.11a / 12.11b factory and kind are the generated post-deploy venue's"
        );
        (bool listed, VenueKind k) = lc.dexFactories(f);
        if (post >= 2) {
            _ok(
                listed && uint256(uint8(k)) == dexKind,
                "12.11a: dexFactories(the post-deploy factory) = (true, its kind)"
            );
        } else {
            _ok(!listed, "before 12.11a: the post-deploy factory is not a DEX factory");
        }
        (bool approved, bytes32 vk) = ArgusV6QuoteRegistry(l.quoteRegistry).priceVenues(f);
        if (post >= 3) {
            _ok(approved && vk == venueKind, "12.11b: priceVenues(the post-deploy factory) = (true, its kind)");
        } else {
            _ok(!approved, "before 12.11b: the post-deploy factory is not an approved price venue");
        }
    }

    /// @notice IA3-006: the Portal's constructor immutables against the config and the line, and its wiring flag.
    function _checkPortal(Portal9Cfg memory c, Portal9Line memory l, address portal) internal {
        IPortal9View pv = IPortal9View(portal);
        _ok(pv.wired(), "Portal wired: the R-POR-11 cross-check passed");
        _eqA(pv.deployer(), c.deployer, "Portal.deployer()");
        _eqA(pv.poolManager(), c.poolManager, "Portal.poolManager()");
        _eqA(pv.positionManager(), c.positionManager, "Portal.positionManager()");
        _eqA(pv.universalRouter(), c.universalRouter, "Portal.universalRouter()");
        _eqA(pv.lineControl(), l.lineControl, "Portal.lineControl()");
        _eqA(pv.quoteRegistry(), l.quoteRegistry, "Portal.quoteRegistry()");
        _eqA(pv.feeRouter(), l.feeRouter, "Portal.feeRouter()");
    }

    function _checkAddresses(Portal9Cfg memory c, Portal9Line memory e, address portal) internal {
        (string[N_LINE] memory names,,, Portal9Line memory p) = _lineSpec(c);
        for (uint256 i; i < N_LINE; ++i) {
            _eqA(_lineAt(p, i), _lineAt(e, i), string.concat(names[i], " prediction (this build) vs expected"));
            _ok(_lineAt(e, i).code.length > 0, string.concat(names[i], " has code"));
        }
        // V5: the vesting vault is one of the 17 above (re-predicted from (Safe), has code); its pins: `_checkVault`.
        _ok(portal.code.length > 0, "Portal has code");
    }

    /// @notice Vesting vault V5 (design C.13, E14; Tooling D1 DEPLOY-16): the Portal does not check the vault on chain
    ///         (it cannot know the Safe), so the checker pins it:
    ///         - DEPLOY-16, its runtime code hash: `extcodehash` of the deployed vault equals the runtime this build's
    ///           `ArgusV6VestingVault` creation code produces with `(Safe)` (deployed in a reverted snapshot: the
    ///           runtime embeds the immutable sweeper, so no Safe-independent constant exists);
    ///         - `sweeper() == addresses.safe` (the only privileged address, §C.11);
    ///         - the E8 limits, as the owner ruled them (literals, not read from the build: a build with other limits
    ///           fails here): first tranche >= 1 day, last tranche 7 days to 5 years, interval 1 to 365 days, count <= 260;
    ///         - the Portal's wiring slot 7 (`PortalWiring.vestingVault`, storage slot 7 of `_w`; ToolingD1GateFork
    ///           checks the layout) holds exactly this vault, so a Portal wired to any other vault fails the check.
    function _checkVault(Portal9Cfg memory c, Portal9Line memory l, address portal) internal {
        address v = l.vestingVault;
        _checkVaultCode(c, v);
        ArgusV6VestingVault vv = ArgusV6VestingVault(v);
        _eqU(vv.MIN_FIRST_UNLOCK(), 1 days, "VestingVault.MIN_FIRST_UNLOCK = 1 day (E8)");
        _eqU(vv.MIN_END(), 7 days, "VestingVault.MIN_END = 7 days (E8)");
        _eqU(vv.MAX_END(), 1825 days, "VestingVault.MAX_END = 5 years, 1,825 days (E8)");
        _eqU(vv.MIN_INTERVAL(), 1 days, "VestingVault.MIN_INTERVAL = 1 day (E8)");
        _eqU(vv.MAX_INTERVAL(), 365 days, "VestingVault.MAX_INTERVAL = 365 days (E8)");
        _eqU(vv.MAX_COUNT(), 260, "VestingVault.MAX_COUNT = 260 (E8)");
        _eqA(
            address(uint160(uint256(vm.load(portal, bytes32(uint256(7)))))),
            v,
            "Portal wiring slot 7 (vestingVault) = the stage-A VestingVault"
        );
    }

    /// @notice DEPLOY-16's two pins, shared by `_checkVault` (after the wire) and `_preWire` (before it, audit round 2
    ///         R2-T-3): the runtime code hash, and `sweeper() == addresses.safe` (a staticcall: no code is a mismatch).
    function _checkVaultCode(Portal9Cfg memory c, address v) internal {
        uint256 snap = vm.snapshotState();
        bytes32 want = address(new ArgusV6VestingVault(c.safe)).codehash;
        vm.revertToState(snap);
        _ok(v.codehash == want, "VestingVault runtime code hash = this build's ArgusV6VestingVault(Safe) (DEPLOY-16)");
        (bool ok, bytes memory r) = v.staticcall(abi.encodeWithSignature("sweeper()"));
        _eqA(ok && r.length == 32 ? abi.decode(r, (address)) : address(0), c.safe, "VestingVault.sweeper() = addresses.safe");
    }

    /// @notice Audit round 2 R2-T-3, PLAIN build, after stage A and before stage B: stage B's `Portal.wire` binds every
    ///         wiring slot (slot 7, the vesting vault, included) and spends the one-shot setters irreversibly, from the
    ///         predicted file, and stage B cannot re-derive the line (its linked build's init code differs, R17 Q5). So
    ///         before it: each of the 17 line addresses the file names equals this build's prediction from the config
    ///         and has code, and the vault is this build's `ArgusV6VestingVault(Safe)` (DEPLOY-16's code hash and
    ///         sweeper, before the wire as well as after it). Returns the mismatches (logged).
    function _preWire(Portal9Cfg memory c, Portal9Line memory file) internal virtual returns (uint256) {
        _fails = 0;
        _checks = 0;
        (string[N_LINE] memory names,,, Portal9Line memory p) = _lineSpec(c);
        for (uint256 i; i < N_LINE; ++i) {
            _eqA(_lineAt(file, i), _lineAt(p, i), string.concat(names[i], ": predicted file vs this build's prediction"));
            _ok(_lineAt(file, i).code.length > 0, string.concat(names[i], " has code"));
        }
        _checkVaultCode(c, file.vestingVault);
        return _fails;
    }

    /// @notice IA3-005: each of `_safeChecks` (the deploy gate's) as one logged check.
    function _checkSafe(Portal9Cfg memory c) internal {
        (bool[N_SAFE_CHECKS] memory ok, string[N_SAFE_CHECKS] memory what) = _safeChecks(c);
        for (uint256 i; i < N_SAFE_CHECKS; ++i) {
            _ok(ok[i], what[i]);
        }
        // Round 10: the pinned Safe's owners, threshold, singleton and handler (one more check, pinned configs only).
        if (_pinApplies(c)) {
            string memory pin = _safePinProblem(c);
            _ok(bytes(pin).length == 0, bytes(pin).length == 0 ? "Portal9: the Safe is exactly safePin (round 10)" : pin);
        }
    }

    function _checkWiring(Portal9Cfg memory c, Portal9Line memory l, address portal) internal {
        address[7] memory bound = [
            l.tokenFactory,
            l.partsFactory,
            l.hookFactory,
            l.laneExecutor,
            l.creatorRegistry,
            l.takeoverDesk,
            l.identityClaims
        ];
        string[7] memory bn = [
            "TokenFactory",
            "PartsFactory",
            "HookFactory",
            "LaneExecutor",
            "CreatorRegistry",
            "TakeoverDesk",
            "IdentityClaims"
        ];
        for (uint256 i; i < 7; ++i) {
            _eqA(_portalOf(bound[i]), portal, string.concat(bn[i], ".portal() (one-shot, locked)"));
        }
        ArgusV6LaneExecutor ex = ArgusV6LaneExecutor(l.laneExecutor);
        _eqA(ex.deployer(), c.deployer, "LaneExecutor.deployer()");
        ArgusV6PartsFactory pf = ArgusV6PartsFactory(l.partsFactory);
        _eqA(pf.laneExecutor(), l.laneExecutor, "PartsFactory.laneExecutor()");
        _eqA(pf.poolManager(), c.poolManager, "PartsFactory.poolManager()");
        _eqA(pf.positionManager(), c.positionManager, "PartsFactory.positionManager()");
        ArgusV6CreatorRegistry cr = ArgusV6CreatorRegistry(l.creatorRegistry);
        _eqA(cr.takeoverDesk(), l.takeoverDesk, "CreatorRegistry.takeoverDesk()");
        _eqA(cr.identityClaims(), l.identityClaims, "CreatorRegistry.identityClaims()");
        ArgusV6TakeoverDesk dk = ArgusV6TakeoverDesk(l.takeoverDesk);
        _eqA(dk.registry(), l.creatorRegistry, "TakeoverDesk.registry()");
        _eqA(dk.router(), l.feeRouter, "TakeoverDesk.router()");
        _eqA(ArgusV6IdentityClaims(l.identityClaims).registry(), l.creatorRegistry, "IdentityClaims.registry()");
        _eqA(
            ArgusV6QuoteRegistry(l.quoteRegistry).basketFactory(),
            l.basketFactory,
            "QuoteRegistry.basketFactory() (one-shot)"
        );
        _eqA(
            ArgusV6FeeRouter(payable(l.feeRouter)).basketFactory(),
            l.basketFactory,
            "FeeRouter.basketFactory() (one-shot)"
        );
        // IA2-002 (v2.24 §0.16, checker side): the router's basket factory answers the Portal's wiring probe. A wrong
        // or code-less value would make every `distribute` revert, forever (the setter is one-shot).
        (bool probed, bytes memory isB) = ArgusV6FeeRouter(payable(l.feeRouter)).basketFactory()
            .staticcall(abi.encodeCall(IArgusV6BasketFactory.isBasket, (address(0))));
        _ok(
            probed && isB.length == 32 && !abi.decode(isB, (bool)),
            "FeeRouter.basketFactory() answers isBasket(address(0)) == false (IA2-002)"
        );
        _eqA(address(ArgusV6Zap(l.zap).basketFactory()), l.basketFactory, "Zap.basketFactory()");
        _eqA(
            address(ArgusV6BasketFactory(l.basketFactory).quoteRegistry()),
            l.quoteRegistry,
            "BasketFactory.quoteRegistry()"
        );
        address[9] memory owned = [
            l.lineControl,
            l.quoteRegistry,
            l.feeRouter,
            l.identityClaims,
            l.creatorRegistry,
            l.takeoverDesk,
            l.basketFactory,
            l.zap,
            address(0)
        ];
        for (uint256 i; i < 8; ++i) {
            _eqA(ISafeOwned9(owned[i]).safe(), c.safe, "safe() of a Safe-owned singleton");
        }
        _eqA(ArgusV6LineControl(l.lineControl).pauser(), c.pauser, "LineControl.pauser()");
        // IA3-006: the pauser is a separate key (§7): not the Safe (also refused by the gate) and not a Safe owner
        // (IA-R3b Q3: now one of `_safeChecks`, so the gate refuses it too and `_checkSafe` reports it).
        _ok(c.pauser != c.safe, "the pauser is not the Safe");
    }

    function _checkConfig(Portal9Cfg memory c, Portal9Line memory l) internal {
        ArgusV6LineControl lc = ArgusV6LineControl(l.lineControl);
        ArgusV6QuoteRegistry reg = ArgusV6QuoteRegistry(l.quoteRegistry);
        ArgusV6FeeRouter fr = ArgusV6FeeRouter(payable(l.feeRouter));
        _eqU(lc.launchFee(), vm.parseJsonUint(c.json, ".line.launchFee"), "launchFee");
        _eqU(lc.treasuryBps(), vm.parseJsonUint(c.json, ".line.treasuryBps"), "treasuryBps");
        uint256 nd = _len(c.json, ".line.dexFactories");
        for (uint256 i; i < nd; ++i) {
            string memory p = string.concat(".line.dexFactories[", vm.toString(i), "]");
            (bool ok, VenueKind k) = lc.dexFactories(vm.parseJsonAddress(c.json, string.concat(p, ".factory")));
            _ok(
                ok && uint8(k) == vm.parseJsonUint(c.json, string.concat(p, ".kindId")),
                string.concat("DEX factory ", p)
            );
        }
        _eqU(reg.priceReadGasCap(), vm.parseJsonUint(c.json, ".priceReadGasCap"), "priceReadGasCap");
        uint256 nv = _len(c.json, ".priceVenues");
        for (uint256 i; i < nv; ++i) {
            string memory p = string.concat(".priceVenues[", vm.toString(i), "]");
            bytes32 kind = _bytes32(vm.parseJsonString(c.json, string.concat(p, ".kind")));
            _eqA(reg.priceReader(kind), _readerFor(l, kind), string.concat("price reader ", p));
            (bool ok, bytes32 k) = reg.priceVenues(vm.parseJsonAddress(c.json, string.concat(p, ".factory")));
            _ok(ok && k == kind, string.concat("price venue ", p));
        }
        string[] memory qs = _quoteOrder(c);
        uint256 admittedCount;
        uint256 expectedAdmitted;
        for (uint256 i; i < qs.length; ++i) {
            string memory q = string.concat(".quotes.", qs[i]);
            address a = vm.parseJsonAddress(c.json, string.concat(q, ".address"));
            if (!_atDeploy(c, qs[i])) {
                // Run A12: WETH is such a quote at deploy (M, 2026-10-25), and since run A17 GBPA (M, 2026-10-27); the
                // Safe admits each later (runbook 6.4), after which this deploy-time check no longer applies to it.
                _ok(
                    _notAdmittedHolds(_postUnpauseStep(), reg.admitted(a)),
                    string.concat(qs[i], " NOT admitted at deploy (v2.18 0.10; run A12: WETH; run A17: GBPA)")
                );
                continue;
            }
            ++expectedAdmitted;
            if (reg.admitted(a)) ++admittedCount;
            _ok(reg.admitted(a) && !reg.revoked(a), string.concat(qs[i], " admitted, not revoked"));
            _ok(reg.kind(a) == QuoteKind.TOKEN, string.concat(qs[i], " kind TOKEN"));
            _ok(reg.isUsd(a) == vm.parseJsonBool(c.json, string.concat(q, ".isUsd")), string.concat(qs[i], " isUsd"));
            _eqU(
                reg.minCrankRaw(a),
                vm.parseJsonUint(c.json, string.concat(q, ".minCrankRaw")),
                string.concat(qs[i], " minCrankRaw")
            );
            _eqU(reg.flags(a), vm.parseJsonUint(c.json, string.concat(q, ".flags")), string.concat(qs[i], " flags"));
            _eqU(
                reg.decimals(a),
                vm.parseJsonUint(c.json, string.concat(q, ".decimals")),
                string.concat(qs[i], " decimals")
            );
            // IA3-006: the registry hashed the token's own symbol at admission; the config names each quote by it.
            _ok(reg.symbolHash(a) == keccak256(bytes(qs[i])), string.concat(qs[i], " symbolHash = keccak(config name)"));
            (PricePool[] memory pools, uint16 band) = reg.pricePools(a);
            PricePoolSpec[] memory s = reg.isUsd(a) ? new PricePoolSpec[](0) : _specs(c, qs[i]);
            _eqU(pools.length, s.length, string.concat(qs[i], " price pool count"));
            if (pools.length != s.length) continue;
            _eqU(
                band,
                vm.parseJsonUint(c.json, string.concat(q, ".maxDeviationBps")),
                string.concat(qs[i], " maxDeviationBps")
            );
            for (uint256 j; j < s.length; ++j) {
                _checkPool(c, l, qs[i], a, j, pools[j], s[j]);
            }
        }
        // Run A12: the count is the config's (`admitAtDeploy` true: five since run A17, WETH and GBPA are admitted
        // later), never a constant.
        _eqU(admittedCount, expectedAdmitted, "every admitAtDeploy quote admitted (the config's count; run A12)");
        _eqU(fr.buybackBps(), vm.parseJsonUint(c.json, ".line.buybackBps"), "FeeRouter.buybackBps");
        _eqA(fr.buybackWallet(), c.buybackWallet, "FeeRouter.buybackWallet");
        _eqA(fr.teamWallet(), c.teamWallet, "FeeRouter.teamWallet");
        address[] memory wl = vm.parseJsonAddressArray(c.json, ".zapPoolWhitelist");
        for (uint256 i; i < wl.length; ++i) {
            _ok(ArgusV6Zap(l.zap).isWhitelisted(wl[i]), string.concat("Zap whitelist ", vm.toString(wl[i])));
        }
        ArgusV6IdentityClaims ic = ArgusV6IdentityClaims(l.identityClaims);
        string[] memory provs = vm.parseJsonStringArray(c.json, ".line.identityProviders");
        for (uint256 i; i < provs.length; ++i) {
            _ok(ic.isProvider(_bytes32(provs[i])), string.concat("identity provider ", provs[i], " (DEC-5)"));
        }
        _checkSigners(c, l);
        _checkDesk(c, l);
    }

    /// @notice IA3-006: every stored field of one price pool against the config. The registry derives `reader`,
    ///         `kind` and `currentPriceOnly` from the venue, and `quoteIsToken0` / `usdDecimals` from the pool's other
    ///         currency (USDC, `deploy.usdc`); the config fixes each of them: the pool's `venue`, the line's reader
    ///         for that kind, the quote's address against USDC's, and USDC's decimals.
    function _checkPool(
        Portal9Cfg memory c,
        Portal9Line memory l,
        string memory q,
        address quote,
        uint256 j,
        PricePool memory got,
        PricePoolSpec memory want
    ) internal {
        string memory w = string.concat(q, " pool ", vm.toString(j));
        string memory p = string.concat(".quotes.", q, ".pricePools[", vm.toString(j), "]");
        bytes32 kind = _bytes32(vm.parseJsonString(c.json, string.concat(p, ".venue")));
        _ok(got.kind == kind, string.concat(w, " kind"));
        _eqA(got.reader, _readerFor(l, kind), string.concat(w, " reader"));
        _ok(got.currentPriceOnly == (kind == Kinds.UNI_V4_SPOT), string.concat(w, " currentPriceOnly"));
        _ok(got.quoteIsToken0 == (quote < c.usdc), string.concat(w, " quoteIsToken0"));
        _eqU(got.usdDecimals, vm.parseJsonUint(c.json, ".quotes.USDC.decimals"), string.concat(w, " usdDecimals"));
        _eqU(got.twapWindow, want.twapWindow, string.concat(w, " twapWindow"));
        _eqU(got.minLiquidity, want.minLiquidity, string.concat(w, " minLiquidity"));
        if (want.pool != address(0)) {
            _eqA(got.pool, want.pool, string.concat(w, " pool"));
            _ok(got.poolId == bytes32(0), string.concat(w, " poolId 0 (a TWAP pool)"));
        } else {
            _eqA(got.pool, c.poolManager, string.concat(w, " pool = the PoolManager (v4)"));
            _ok(got.poolId == keccak256(abi.encode(want.v4Key)), string.concat(w, " v4 pool id"));
        }
    }

    /// @notice IA3-006 (v2.24 §0.16): the identity signer set, 3 signers, threshold 2, equal to the config's list
    ///         (ascending, as `setSignerSet` requires), and signing not paused. Empty at deploy (v2.14): the Safe sets
    ///         it before this check can pass, and this check must pass before the final `unpause` (runbook §5.3).
    function _checkSigners(Portal9Cfg memory c, Portal9Line memory l) internal {
        ArgusV6IdentityClaims ic = ArgusV6IdentityClaims(l.identityClaims);
        _eqU(vm.parseJsonUint(c.json, ".line.identitySigners.count"), SIGNER_COUNT, "config identitySigners.count");
        _eqU(
            vm.parseJsonUint(c.json, ".line.identitySigners.threshold"),
            SIGNER_THRESHOLD,
            "config identitySigners.threshold"
        );
        _eqU(c.identitySigners.length, SIGNER_COUNT, "config identitySigners.signers: 3 addresses");
        _ok(
            keccak256(abi.encode(ic.signers())) == keccak256(abi.encode(c.identitySigners)),
            "IdentityClaims.signers() = config identitySigners.signers (ascending)"
        );
        _eqU(ic.threshold(), SIGNER_THRESHOLD, "IdentityClaims.threshold()");
        _ok(!ic.paused(), "IdentityClaims signing not paused");
    }

    /// @notice IA3-006: the TakeoverDesk's R-CTO-2 parameters against the config's `line.takeoverDesk` (the
    ///         constructor's defaults; no bundle sets them).
    function _checkDesk(Portal9Cfg memory c, Portal9Line memory l) internal {
        IArgusV6TakeoverDesk.Params memory p = ArgusV6TakeoverDesk(l.takeoverDesk).params();
        _eqU(p.holdBps, vm.parseJsonUint(c.json, ".line.takeoverDesk.holdBps"), "TakeoverDesk holdBps");
        _eqU(p.burnBps, vm.parseJsonUint(c.json, ".line.takeoverDesk.burnBps"), "TakeoverDesk burnBps");
        _eqU(p.lapse, vm.parseJsonUint(c.json, ".line.takeoverDesk.lapse"), "TakeoverDesk lapse");
        _eqU(p.minAge, vm.parseJsonUint(c.json, ".line.takeoverDesk.minAge"), "TakeoverDesk minAge");
        _eqU(
            p.inactivityWindow,
            vm.parseJsonUint(c.json, ".line.takeoverDesk.inactivityWindow"),
            "TakeoverDesk inactivityWindow"
        );
        _eqU(p.fee, vm.parseJsonUint(c.json, ".line.takeoverDesk.fee"), "TakeoverDesk fee");
    }

    /// @dev Bundle 2 is optional at check time only before it can have run: with an expected Safe nonce of 2 or more
    ///      (bundle 2 is the Safe's nonce-1 transaction; the runbook checks at 3 and 14) the factory must hold exactly
    ///      the file's baskets, in order, and zero is refused (AF-93; PRE_HANDOFF_DELTA_2026-10-06 §3 Low 9). An
    ///      extra registry entry is a count mismatch too. Round 10: "2" is above the nonce base (`_safeNonceBaseOf`, 0
    ///      for a fresh Safe; the pinned Safe's bundle 2 is its Safe tx base + 1).
    function _checkBaskets(Portal9Cfg memory c, Portal9Line memory l) internal {
        ArgusV6BasketFactory bf = ArgusV6BasketFactory(l.basketFactory);
        uint256 nb = _len(c.json, ".baskets");
        uint256 have = bf.basketCount();
        if (_bundle2Ran(c, _expectedSafeNonceOf(c))) {
            _ok(have == nb, "basket count: the file's (bundle 2 has run: zero refused, AF-93)");
        } else {
            _ok(have == 0 || have == nb, "basket count: 0 (bundle 2 not run) or the file's");
        }
        if (have != nb) return;
        for (uint256 i; i < nb; ++i) {
            string memory b = string.concat(".baskets[", vm.toString(i), "]");
            address bk = bf.basketAt(i);
            address[] memory cs = vm.parseJsonAddressArray(c.json, string.concat(b, ".constituentAddresses"));
            uint256[] memory us = vm.parseJsonUintArray(c.json, string.concat(b, ".unitAmounts"));
            (address[] memory gc, uint256[] memory gu) = ArgusV6QuoteRegistry(l.quoteRegistry).basketParts(bk);
            _ok(
                keccak256(abi.encode(gc, gu)) == keccak256(abi.encode(cs, us)),
                string.concat("basket ", b, " composition")
            );
            _ok(ArgusV6QuoteRegistry(l.quoteRegistry).admitted(bk), string.concat("basket ", b, " admitted"));
            _ok(
                keccak256(bytes(ArgusV6Basket(bk).symbol()))
                    == keccak256(bytes(vm.parseJsonString(c.json, string.concat(b, ".symbol")))),
                string.concat("basket ", b, " symbol")
            );
        }
    }
}

/// @title CheckPortal9 - R17 step 3d entry point, PLAIN build. READ-ONLY: view calls only; no sender, no key.
/// @notice forge script script/CheckPortal9.s.sol:CheckPortal9 --fork-url $ARC_RPC_URL   (non-zero exit on a mismatch)
///         Everything except the Portal's re-derivation, which `CheckPortal9Portal` does from the linked build
///         (`tools/portal9-deploy check --rpc-url` runs both).
contract CheckPortal9 is Portal9Checker {
    /// @dev The plain build has no linked Portal (v2.20 R17 Q5); `_checkParts(..., portalPart = false)` never asks.
    ///      Reverts for every real library address. (Written as a branch, not a bare `revert`, because a function
    ///      that always reverts makes solc flag the inherited stage-B code unreachable, which `-D warnings` refuses.)
    function _portalCreationCode(address lib) internal pure override returns (bytes memory) {
        if (lib != address(0)) {
            revert("Portal9: the plain build cannot re-derive the Portal - run CheckPortal9Portal (linked build)");
        }
        return "";
    }

    function run() external {
        Portal9Cfg memory c = _loadConfig(_configPath());
        _requireReady(c);
        require(vm.isFile(_predictedPath()), "Portal9: no predicted file");
        string memory pj = vm.readFile(_predictedPath());
        _requirePredictedMatches(c, pj);
        uint256 f = _checkParts(c, _readLine(pj), _addr(pj, ".portal.address"), true, false);
        require(f == 0, string.concat("Portal9 check FAILED: ", vm.toString(f), " mismatch(es) (logged above)"));
        console2.log("Portal9 check passed (plain build: the line, the config, the Safe)");
    }
}

/// @title CheckPortal9PreWire - audit round 2 R2-T-3, PLAIN build. READ-ONLY: view calls only; no sender, no key.
/// @notice After stage A, BEFORE stage B (`_preWire`). `tools/portal9-deploy prewire --rpc-url` runs it, and
///         `tools/portal9-broadcast stage-b` and tools/portal9-rehearsal's stage B run that first. Non-zero exit on a
///         mismatch.
contract CheckPortal9PreWire is Portal9Checker {
    /// @dev As `CheckPortal9`: the plain build never re-derives the Portal.
    function _portalCreationCode(address lib) internal pure override returns (bytes memory) {
        if (lib != address(0)) {
            revert("Portal9: the plain build cannot re-derive the Portal - run CheckPortal9Portal (linked build)");
        }
        return "";
    }

    /// @dev Before stage B the Safe has executed nothing (as for stage B itself): 0, unless `tools/portal9-deploy prewire
    ///      --safe-nonce N` passes another expected nonce (re-audit RA-T-11, as `check` does: `PORTAL9_SAFE_NONCE`).
    function _expectedSafeNonce() internal view override returns (uint256) {
        return vm.envOr(SAFE_NONCE_ENV, uint256(0));
    }

    /// @dev Round 10: with no `PORTAL9_SAFE_NONCE`, the nonce base (`_safeNonceBaseOf`: 0 for a fresh Safe, as above;
    ///      the pinned Safe's `.safePin.reviewedThroughNonce` for it). Set, it is the absolute nonce, as before.
    function _expectedSafeNonceOf(Portal9Cfg memory c) internal view override returns (uint256) {
        return vm.envOr(SAFE_NONCE_ENV, _safeNonceBaseOf(c));
    }

    function run() external {
        Portal9Cfg memory c = _loadConfig(_configPath());
        require(vm.isFile(_predictedPath()), "Portal9: no predicted file");
        uint256 f = _runPreWire(c, vm.readFile(_predictedPath()));
        console2.log("checks:", _checks, "mismatches:", f);
        require(f == 0, string.concat("Portal9 pre-wire check FAILED: ", vm.toString(f), " mismatch(es) (logged above)"));
        console2.log("Portal9 pre-wire check passed (plain build: the predicted line and the vault, before stage B)");
    }

    /// @dev `run`'s checks on a loaded config and predicted file (re-audit RA-T-5: tested without the files): the
    ///      config ready (the chain, the Safe, its creation), the predicted file this config's, its vault none of the
    ///      PoolManager, PositionManager, FeeRouter or predicted Portal (AF-61), then the pre-wire check.
    function _runPreWire(Portal9Cfg memory c, string memory pj) internal returns (uint256) {
        _requireReady(c);
        _requirePredictedMatches(c, pj);
        Portal9Line memory file = _readLine(pj);
        _requireVaultDistinct(c, file, _addr(pj, ".portal.address")); // AF-61, before any read of the chain
        return _preWire(c, file);
    }
}
