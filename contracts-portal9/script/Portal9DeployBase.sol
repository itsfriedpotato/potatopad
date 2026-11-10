// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {Vm} from "forge-std/Vm.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {ArgusV6LineControl} from "../src/ArgusV6LineControl.sol";
import {ArgusV6QuoteRegistry} from "../src/ArgusV6QuoteRegistry.sol";
import {ArgusV6FeeRouter} from "../src/ArgusV6FeeRouter.sol";
import {ArgusV6VestingVault} from "../src/ArgusV6VestingVault.sol";
import {ArgusV6LaneExecutor} from "../src/ArgusV6LaneExecutor.sol";
import {ArgusV6IdentityClaims} from "../src/ArgusV6IdentityClaims.sol";
import {ArgusV6CreatorRegistry} from "../src/ArgusV6CreatorRegistry.sol";
import {ArgusV6TakeoverDesk} from "../src/ArgusV6TakeoverDesk.sol";
import {ArgusV6TokenFactory} from "../src/factories/ArgusV6TokenFactory.sol";
import {ArgusV6PartsFactory} from "../src/factories/ArgusV6PartsFactory.sol";
import {ArgusV6HookFactory} from "../src/factories/ArgusV6HookFactory.sol";
import {ArgusV6BasketFactory} from "../src/factories/ArgusV6BasketFactory.sol";
import {ArgusV6Zap} from "../src/ArgusV6Zap.sol";
import {ArgusV6UniV3TwapReader} from "../src/readers/ArgusV6UniV3TwapReader.sol";
import {ArgusV6AeroLiteTwapReader} from "../src/readers/ArgusV6AeroLiteTwapReader.sol";
import {ArgusV6UniV4SpotReader} from "../src/readers/ArgusV6UniV4SpotReader.sol";
import {ArgusV6LaunchMath} from "../src/libraries/ArgusV6LaunchMath.sol";
import {IArgusV6QuoteRegistry} from "../src/interfaces/IArgusV6QuoteRegistry.sol";
import {IArgusV6BasketFactory} from "../src/interfaces/IArgusV6Baskets.sol";
import {Portal9ArcConstants as ArcK} from "./Portal9ArcConstants.sol";

/// @notice The deployed singletons except the Portal, in §10 step 3's order. Vesting vault V5 (design E15): the vault
///         is deployed at stage A like the rest (CREATE2, constructor `(Safe)`), in the place the lock vault input
///         had (§10 step 3 item 4); it fills the Portal's wiring slot 7.
struct Portal9Line {
    address lineControl;
    address quoteRegistry;
    address feeRouter;
    address vestingVault; // ArgusV6VestingVault: PortalWiring.vestingVault (slot 7), the tokens' excluded `vault`
    address laneExecutor;
    address identityClaims;
    address creatorRegistry;
    address takeoverDesk;
    address tokenFactory;
    address partsFactory;
    address hookFactory;
    address v3Reader;
    address aeroReader;
    address v4Reader;
    address basketFactory;
    address zap;
    address launchMath;
}

/// @notice Everything the scripts read from `docs/portal9/deploy/portal9-deploy-config.json`.
struct Portal9Cfg {
    string json;
    uint256 chainId;
    address safe;
    bytes32 safeCreationTx; // IA-F3b Q1 (IA-M2): `.addresses.safeCreationTx`, the Safe's creation transaction (safe_creation.py)
    address pauser;
    address deployer;
    address buybackWallet;
    address teamWallet;
    address create2Deployer;
    address poolManager;
    address positionManager;
    address universalRouter;
    address argusFeeOnTransferException;
    address usdc;
    address quoteUsdc; // (j) review round 1 M2: `.quotes.USDC.address` (that it is the only isUsd quote: `_requireMeasuredPins`)
    address canaryTrader; // v2.22 R17c Q5: the canary's buys (a team wallet M names); only the canary needs it
    address keeper; // v2.22 R17c Q5: the canary's cranks (the production keeper wallet); only the canary needs it
    address[] safeSingletons; // IA3-005 (v2.24 §0.16): `.safeChecks.singletons`, the Safe singletons (from Arc)
    string[] safeSingletonVersions; // IA-R3b Q1: `.safeChecks.singletonVersions`, each singleton's VERSION() (from Arc)
    address[] safeFallbackHandlers; // IA-R3b Q2: `.safeChecks.fallbackHandlers`, CompatibilityFallbackHandlers (Arc)
    string[] safeFallbackHandlerVersions; // IA-R3b Q2: `.safeChecks.fallbackHandlerVersions`, each one's Safe version
    bytes32[] safeSingletonCodeHashes; // IA-R3c 1: `.safeChecks.singletonCodeHashes`, each singleton's runtime code hash
    bytes32[] safeFallbackHandlerCodeHashes; // IA-R3c 1: `.safeChecks.fallbackHandlerCodeHashes`, each handler's
    string[] safeProxyVersions; // IA-F3 (V-A-02): `.safeChecks.proxyVersions`, the Safe version of each proxy code hash
    bytes32[] safeProxyCodeHashes; // IA-F3 (V-A-02): `.safeChecks.proxyCodeHashes`, that version's SafeProxy runtime
    address[] hotKeys; // IA-R3c 3: `.addresses.hotKeys`, every EOA that signs operationally (may be empty; M fills it);
    //                    IA-R3d 1: the gate also treats a non-null canaryTrader and keeper as hot keys
    address[] identitySigners; // IA3-006: `.line.identitySigners.signers` (3, ascending; empty until M fills it)
    // Round 10 (owner ruling 2026-11-09; tools/deploy-config/safe_pin.py): `.safePin`, the owner's existing Safe pinned
    // as reviewed. No `.safePin` key: `safePinned` false, every field below zero, and every check is a fresh Safe's.
    bool safePinned;
    address pinSafe; // `.safePin.safe`: must be `.addresses.safe` and `Portal9ArcConstants.PINNED_OPS_SAFE`
    address pinSingleton; // `.safePin.singleton`: slot 0, a canonical v1.4.1 singleton
    string pinVersion; // `.safePin.version`: "1.4.1"
    address[] pinOwners; // `.safePin.owners`: getOwners() exactly, as a set
    uint256 pinThreshold; // `.safePin.threshold`: getThreshold() exactly
    address pinFallbackHandler; // `.safePin.fallbackHandler`: the handler slot exactly
    address[] pinModules; // `.safePin.modules`: getModulesPaginated exactly, in order ([] = no module, as a fresh Safe)
    bytes32[] pinModuleCodeHashes; // `.safePin.moduleCodeHashes`: each module's EXTCODEHASH
    // Optional, the three together, one entry per module ([] when absent: no key check). A module whose getter is ""
    // (denied key zero, off getter "") has no key check either.
    string[] pinKeyGetters; // `.safePin.moduleKeyGetters`: each module's key getter, e.g. "signer()"
    address[] pinDeniedKeys; // `.safePin.moduleDeniedKeys`: the key it must not answer (a leaked key) ...
    string[] pinOffGetters; // `.safePin.moduleOffGetters`: ... unless this bool getter answers true ("" for none)
    uint256 safeNonceBase; // `.safePin.expectedLiveNonce` (0 with no pin): nonce() before bundle 1, history 0 .. base - 1
    //                        reviewed; the deploy's Safe tx k (k = 0 is bundle 1) signs at base + k
}

/// @notice (j) M's ruling 1: the canonical safeChecks rows the gate admits (`_safeCanon`; production: the generated
///         `Portal9ArcConstants`, measure.py SAFE_SINGLETONS / SAFE_FALLBACK_HANDLERS and safe_creation.py
///         CANONICAL_PROXY_CODE_HASHES). Each config row must be one of these, (address, version, code hash) together.
struct Portal9SafeCanon {
    address[] singletons;
    string[] singletonVersions;
    bytes32[] singletonCodeHashes;
    address[] handlers;
    string[] handlerVersions;
    bytes32[] handlerCodeHashes;
    string[] proxyVersions;
    bytes32[] proxyCodeHashes;
}

/// @notice The Safe v1.4.1 / v1.5.0 views the deploy gate reads (IA3-005; identical in both versions). Every one is called with a low-level staticcall, so a
///         contract without it fails the check instead of being skipped.
interface ISafe141 {
    function getOwners() external view returns (address[] memory);
    function getThreshold() external view returns (uint256);
    function getModulesPaginated(address start, uint256 pageSize) external view returns (address[] memory, address);
    // forge-lint: disable-next-line(mixed-case-function)
    function VERSION() external view returns (string memory);
    function nonce() external view returns (uint256);
}

/// @title Portal9DeployBase - shared core of the Portal 9 deploy scripts (spec v2.18 §10, R17)
/// @notice NO KEYS: the scripts take addresses only. `vm.startBroadcast(deployer)` names the sender; nothing is signed
///         unless the operator runs `forge script` with `--broadcast` and a wallet flag, which these scripts never
///         require for a simulation. Every input comes from the deploy config JSON (`PORTAL9_CONFIG` may point at another
///         file under docs/portal9, e.g. the anvil rehearsal config; since (j) it must still be chain 5042 with Arc's
///         known infrastructure addresses, so a testnet config is refused).
///         FAIL CLOSED (v2.18 Q6): every entry point that reads the chain calls `_requireReady`; the offline ones (both
///         predictions, Portal9SafeBundle) call `_requireNonNull` and, since (j), `_requireArcPins`. `_requireReady`
///         reverts while any required address is
///         null, or has no code where code is required (the Safe), or the chain id differs, or (IA3-005,
///         v2.24 §0.16; IA-R3b; IA-R3c) the Safe is not a Safe v1.4.1 or v1.5.0 proxy with the §7 shape (round 8 T2:
///         or is not v1.4.1, check 15; and `_verifySafeCreation` refuses a creation by the v1.5.0 factory), its
///         singleton's (or non-zero fallback handler's) code is not the recorded code, or the pauser or a hot key
///         (`hotKeys` ∪ a non-null `canaryTrader` / `keeper`, IA-R3d) is one of its owners, or (IA-F3, V-A-02) the
///         Safe's own code is not the recorded SafeProxy code of its version, or (IA-F3b) its `nonce()` is not the
///         number of Safe transactions expected by then (`_expectedSafeNonce`: 0 at stages A and B) (`_safeChecks`),
///         or ((j), M's ruling 1) the config's chain id, PoolManager, PositionManager, Universal Router, USDC (deploy.usdc
///         and quotes.USDC.address), CREATE2
///         deployer, ARGUS fee-on-transfer exception or any safeChecks row is not Arc's known value
///         (`_requireArcPins`, against `Portal9ArcConstants`, generated from tools/deploy-config/arc_constants.py).
///         TWO BUILDS (measured, R17): compiling with `--libraries` changes EVERY contract's CBOR metadata hash, the
///         library's own included. So everything except the Portal is deployed from the plain build (stage A,
///         `DeployPortal9Line`), and the Portal from the build linked to the library's precomputed CREATE2 address
///         (stage B, `DeployPortal9Portal`, R8 / v2.14 Q-R8-10). Nothing in this base references the Portal's creation
///         code, so a plain-build script never needs (or auto-deploys) the library.
abstract contract Portal9DeployBase is Script {
    string internal constant DEFAULT_CONFIG = "/../docs/portal9/deploy/portal9-deploy-config.json";
    string internal constant DEFAULT_PREDICTED = "/../docs/portal9/deploy/portal9-predicted-addresses.json";
    uint256 internal constant N_LINE = 17; // CREATE2 deploys in stage A (V5: the vesting vault is the 4th)

    // IA3-005 (v2.24 §0.16, GOV-04): the Safe that binds every §7 power must be a Safe proxy, threshold >= 2, no module,
    // no guard, the deploy key not an owner. IA-R3b (M's Q1 answer): Safe v1.4.1 AND v1.5.0, plain and L2, and nothing
    // else. IA-R3c (M's answers to IA-R3b Q2 / Q3 / Q5): the singleton's and a non-zero fallback handler's code hash
    // equal the config's; the v1.5.0 module-guard slot is empty on every version; no hot key is an owner. Slots and
    // sentinel from safe-smart-account (GuardManager, ModuleManager; the guard slot and the sentinel are the same in
    // both versions). IA-F3 (IA-V-A V-A-02): every other check reads what the address answers or stores, which a
    // contract that is not a Safe can copy (slot 0 = a listed singleton, delegating to it, plus its own entry point);
    // check 13 requires the address's own runtime code to be the SafeProxy of its singleton's version, as measured on
    // Arc from proxies of that version's canonical SafeProxyFactory. SafeProxy's runtime only delegates to slot 0, so
    // the views the other checks read are then the singleton's own answers. IA-F3b (IA-F3 question 1): setup's (to,
    // data) delegatecall can write a module or owner entry no view lists, and no check here can see it
    // (test/deploy/fork/SafeSetupDelegatecallFork.t.sol). tools/deploy-config/safe_creation.py verifies the creation
    // transaction off chain; check 14 (`nonce()`, the 15th) proves that nothing executed after it at stages A and B,
    // and that exactly the runbook's Safe transactions did by the checker and the canary. Round 8 (T2, 2026-11-08):
    // check 15 (the 16th) admits a v1.4.1 Safe only, as tools/deploy-config/safe_creation.py `version_problem` and
    // preflight.py do. v1.5.0 stays a version the config's rows may name and the checks above read (the Python decoder
    // reads it too), but the deploy's own Safe is refused: every Safe batch goes through v1.4.1's MultiSendCallOnly.
    uint256 internal constant N_SAFE_CHECKS = 16;
    uint256 internal constant MIN_SAFE_THRESHOLD = 2;
    string internal constant SAFE_V141 = "1.4.1";
    string internal constant SAFE_V150 = "1.5.0";
    /// @dev Round 8 (T2): the one Safe version the deploy takes (safe_creation.py DEPLOY_SAFE_VERSION; test_safe_creation
    ///      R8T2OnlyV141 holds the two equal).
    string internal constant SAFE_DEPLOY_VERSION = SAFE_V141;
    /// @dev Round 8 (T2): why (safe_creation.py `version_problem`). The address is v1.4.1's MultiSendCallOnly, the
    ///      canary's MULTISEND_CALL_ONLY and verify_batch.py's (IA3DeployChecks and test_safe_creation hold them equal).
    string internal constant SAFE_DEPLOY_VERSION_WHY =
        "the deploy takes a v1.4.1 Safe only: verify_batch.py accepts only v1.4.1's MultiSendCallOnly 0x9641d764fc13c8B624c04430C7356C1C7C8102e2, so a v1.5.0 Safe would stop the deploy at bundle 1, after the line is bound to it. Create a new v1.4.1 Safe (runbook row 1; round 8 T2)";
    address internal constant SAFE_MODULES_SENTINEL = address(0x1);
    /// @dev keccak256("guard_manager.guard.address"), `GuardManager.GUARD_STORAGE_SLOT` (v1.4.1 and v1.5.0).
    bytes32 internal constant SAFE_GUARD_SLOT = 0x4a204f620c8c5ccdca3fd54d003badd85ba500436a431f0cbda4f558c93c34c8;
    /// @dev keccak256("module_manager.module_guard.address"), Safe v1.5.0 `ModuleManager.MODULE_GUARD_STORAGE_SLOT`
    ///      (safe-smart-account tag v1.5.0, contracts/base/ModuleManager.sol line 65; written by `setModuleGuard`,
    ///      line 258). v1.4.1 has no module guard and never reads it; IA-R3c 2 requires it empty there too.
    bytes32 internal constant SAFE_MODULE_GUARD_SLOT =
        0xb104e0b93118902c651344349b610029d694cfdec91c589c91ebafbcd0289947;
    /// @dev keccak256("fallback_manager.handler.address"), `FallbackManager.FALLBACK_HANDLER_STORAGE_SLOT` (v1.4.1
    ///      contracts/base/FallbackManager.sol line 14; v1.5.0 line 13).
    bytes32 internal constant SAFE_FALLBACK_HANDLER_SLOT =
        0x6c9a6c4a39284e37ed1cf53d337577d14212a4870fb976a4366c693b939918d5;
    /// @dev IA-F3b: the Safe's expected `nonce()` for the checker and the canary (runbook §5.3: 3 at step 10 and 12.2,
    ///      11 at steps 12.5-12.7, 12 at step 12.11, plus each rejection executed). Unset: no nonce matches, check 14
    ///      fails. Stages A and B override `_expectedSafeNonce` with 0 and do not read it.
    string internal constant SAFE_NONCE_ENV = "PORTAL9_SAFE_NONCE";
    uint256 internal constant SAFE_NONCE_UNSET = type(uint256).max;
    // Round 10 (owner ruling 2026-11-09, runbook §5.1): the pinned Safe's refusals (`.safePin`, safe_pin.py).
    string internal constant PIN_MODULES_WHY =
        "Portal9: the Safe's modules are not exactly safePin.modules, in list order, each with its safePin.moduleCodeHashes entry and its denied key off (round 10, owner ruling)";
    string internal constant PIN_HOT_OWNER_WHY =
        "Portal9: a config hotKeys entry, the canaryTrader, the keeper, or the buybackWallet while the Safe's owners are not exactly safePin.owners, is an owner of the Safe (7, IA-R3c, PH-6; round 10)";
    string internal constant PIN_NONCE_WHY =
        "Portal9: the Safe's nonce() is not the expected number (safePin.expectedLiveNonce + the deploy's Safe transactions so far: the base at stages A and B; PORTAL9_SAFE_NONCE for the checker and the canary) (IA-F3b; round 10)";
    string internal constant PIN_NOT_RULED =
        "Portal9: config safePin pins addresses.safe, which is not Portal9ArcConstants.PINNED_OPS_SAFE (round 10: only the owner-ruled Safe can be pinned)";
    string internal constant PIN_BAD_SHAPE =
        "Portal9: config safePin is not a v1.4.1 canonical singleton, distinct owners with a threshold in [2, owners], a zero or canonical v1.4.1 fallback handler, and per distinct module one non-zero code hash and, when key checks are pinned, a getter with a non-zero denied key or none at all (round 10)";
    string internal constant PIN_OWNERS_WHY =
        "Portal9: the Safe's owners are not exactly safePin.owners (round 10, owner ruling)";
    string internal constant PIN_THRESHOLD_WHY =
        "Portal9: the Safe's threshold is not safePin.threshold (round 10, owner ruling)";
    string internal constant PIN_SINGLETON_WHY =
        "Portal9: the Safe's singleton (slot 0) is not safePin.singleton (round 10, owner ruling)";
    string internal constant PIN_HANDLER_WHY =
        "Portal9: the Safe's fallback handler is not safePin.fallbackHandler (round 10, owner ruling)";
    string internal constant LOCK_VAULT_INPUT_GONE =
        "Portal9: config addresses.lockVault is gone since Vesting vault V5 (the vault is deployed at stage A, constructor (Safe)): remove the key";
    string internal constant SAFE_CREATION_TX_NULL =
        "Portal9: config addresses.safeCreationTx is null - record the Safe's creation transaction and verify it (tools/portal9-deploy safe-creation) before running (IA-F3b)";

    // ================================================================ config
    function _configPath() internal view returns (string memory) {
        return vm.envOr("PORTAL9_CONFIG", string.concat(vm.projectRoot(), DEFAULT_CONFIG));
    }

    function _predictedPath() internal view returns (string memory) {
        return vm.envOr("PORTAL9_PREDICTED", string.concat(vm.projectRoot(), DEFAULT_PREDICTED));
    }

    /// @dev JSON `null` decodes to address(0) through `parseJson` (measured); `parseJsonAddress` would revert instead.
    ///      PH-3 (pre-handoff review 2026-10-06 (h)): anything else must be exactly a 0x-prefixed 40-hex-digit string
    ///      naming that address. Without this, a typo decoded silently to a different non-null address (41 hex digits,
    ///      or a non-hex string, as dynamic bytes: its 0x20 offset word; 39 digits, zero-padded; a JSON number), and
    ///      no gate caught it for the addresses that need no code (pauser, the two router wallets, ...).
    function _addr(string memory json, string memory key) internal pure returns (address a) {
        bytes memory raw = vm.parseJson(json, key);
        require(raw.length == 32, string.concat("Portal9: config ", key, " is not null or a 20-byte hex address"));
        a = abi.decode(raw, (address));
        if (a == address(0)) return a; // null: refused later by _nonNull wherever the address is required
        string memory s = vm.parseJsonString(json, key);
        require(
            bytes(s).length == 42 && bytes(s)[0] == "0" && (bytes(s)[1] == "x" || bytes(s)[1] == "X")
                && vm.parseAddress(s) == a,
            string.concat("Portal9: config ", key, " is not null or a 0x-prefixed 40-hex-digit address")
        );
    }

    /// @dev IA-F3b Q1 (IA-M2): JSON `null` decodes to bytes32(0) (measured); a 32-byte hex string to itself. Anything
    ///      else (a shorter hex string decodes as dynamic bytes, > 32 bytes) refuses; an absent key reverts.
    function _hash(string memory json, string memory key) internal pure returns (bytes32) {
        bytes memory raw = vm.parseJson(json, key);
        require(raw.length == 32, string.concat("Portal9: config ", key, " is not null or a 32-byte hash"));
        return abi.decode(raw, (bytes32));
    }

    function _loadConfig(string memory path) internal view returns (Portal9Cfg memory c) {
        c.json = vm.readFile(path);
        c.chainId = vm.parseJsonUint(c.json, ".chainId");
        c.safe = _addr(c.json, ".addresses.safe");
        c.safeCreationTx = _hash(c.json, ".addresses.safeCreationTx"); // absent key: reverts
        // IA-F3b Q1 (IA-M2): a config that names a Safe names its creation transaction. Checked here, at load, so every
        // entry point that reads a config refuses it; `_requireNonNull` repeats it for configs built in memory.
        require(c.safe == address(0) || c.safeCreationTx != bytes32(0), SAFE_CREATION_TX_NULL);
        c.pauser = _addr(c.json, ".addresses.pauser");
        c.deployer = _addr(c.json, ".addresses.deployer");
        c.buybackWallet = _addr(c.json, ".addresses.buybackWallet");
        c.teamWallet = _addr(c.json, ".addresses.teamWallet");
        // V5: the vault is deployed at stage A; a config that still carries the old input is stale (a reader of it
        // could take that address for the line's vault), so it is refused rather than ignored.
        require(!vm.keyExistsJson(c.json, ".addresses.lockVault"), LOCK_VAULT_INPUT_GONE);
        c.create2Deployer = _addr(c.json, ".addresses.create2Deployer");
        c.poolManager = _addr(c.json, ".addresses.poolManager");
        c.positionManager = _addr(c.json, ".addresses.positionManager");
        c.universalRouter = _addr(c.json, ".addresses.universalRouter");
        c.argusFeeOnTransferException = _addr(c.json, ".addresses.argusFeeOnTransferException");
        c.usdc = _addr(c.json, ".deploy.usdc");
        c.quoteUsdc = _addr(c.json, ".quotes.USDC.address"); // absent key: reverts
        c.canaryTrader = _addr(c.json, ".addresses.canaryTrader");
        c.keeper = _addr(c.json, ".addresses.keeper");
        c.safeSingletons = vm.parseJsonAddressArray(c.json, ".safeChecks.singletons"); // absent key: reverts
        c.safeSingletonVersions = vm.parseJsonStringArray(c.json, ".safeChecks.singletonVersions"); // absent: reverts
        c.safeFallbackHandlers = vm.parseJsonAddressArray(c.json, ".safeChecks.fallbackHandlers"); // absent: reverts
        c.safeFallbackHandlerVersions = vm.parseJsonStringArray(c.json, ".safeChecks.fallbackHandlerVersions");
        c.safeSingletonCodeHashes = vm.parseJsonBytes32Array(c.json, ".safeChecks.singletonCodeHashes"); // absent: reverts
        c.safeFallbackHandlerCodeHashes = vm.parseJsonBytes32Array(c.json, ".safeChecks.fallbackHandlerCodeHashes");
        c.safeProxyVersions = vm.parseJsonStringArray(c.json, ".safeChecks.proxyVersions"); // absent key: reverts
        c.safeProxyCodeHashes = vm.parseJsonBytes32Array(c.json, ".safeChecks.proxyCodeHashes"); // absent key: reverts
        c.hotKeys = vm.parseJsonAddressArray(c.json, ".addresses.hotKeys"); // absent key: reverts; [] is allowed
        c.identitySigners = vm.parseJsonAddressArray(c.json, ".line.identitySigners.signers");
        _loadSafePin(c);
    }

    /// @notice Round 10 (owner ruling 2026-11-09): the config's optional `.safePin` (tools/deploy-config/safe_pin.py).
    ///         Absent: nothing is read and `safePinned` stays false. Present: every field is read (an absent one
    ///         reverts), and `_requireNonNull` then refuses any pin that is not the owner-ruled Safe's.
    function _loadSafePin(Portal9Cfg memory c) internal view {
        if (!vm.keyExistsJson(c.json, ".safePin")) return;
        c.safePinned = true;
        c.pinSafe = _addr(c.json, ".safePin.safe");
        c.pinSingleton = _addr(c.json, ".safePin.singleton");
        c.pinVersion = vm.parseJsonString(c.json, ".safePin.version");
        c.pinOwners = vm.parseJsonAddressArray(c.json, ".safePin.owners");
        c.pinThreshold = vm.parseJsonUint(c.json, ".safePin.threshold");
        c.pinFallbackHandler = _addr(c.json, ".safePin.fallbackHandler");
        c.pinModules = vm.parseJsonAddressArray(c.json, ".safePin.modules"); // [] is allowed: no module
        c.pinModuleCodeHashes = vm.parseJsonBytes32Array(c.json, ".safePin.moduleCodeHashes");
        // Optional, the three together (an absent one of them reverts here): absent, no module's key is checked.
        if (vm.keyExistsJson(c.json, ".safePin.moduleKeyGetters")) {
            c.pinKeyGetters = vm.parseJsonStringArray(c.json, ".safePin.moduleKeyGetters");
            c.pinDeniedKeys = vm.parseJsonAddressArray(c.json, ".safePin.moduleDeniedKeys");
            c.pinOffGetters = vm.parseJsonStringArray(c.json, ".safePin.moduleOffGetters");
        }
        c.safeNonceBase = vm.parseJsonUint(c.json, ".safePin.expectedLiveNonce");
    }

    /// @notice v2.18 Q6: refuse to run while any required address is null or has no code where code is required.
    /// @dev Virtual for the pre-wire run's tests only (re-audit RA-T-5); no script overrides it.
    function _requireReady(Portal9Cfg memory c) internal view virtual {
        _requireNonNull(c);
        require(block.chainid == c.chainId, "Portal9: block.chainid differs from the config's chainId");
        _hasCode(c.safe, "safe");
        _hasCode(c.create2Deployer, "create2Deployer");
        _hasCode(c.poolManager, "poolManager");
        _hasCode(c.positionManager, "positionManager");
        _requireSafe(c);
        _requireArcPins(c); // after the checks above, so every earlier refusal keeps its message
        _requireFresh(c);
        _verifySafeCreation(c); // Tooling D1 I6: reads the chain's receipt and logs
        _requireProductionRun(c); // Tooling D1 DEPLOY-12
    }

    // ================================================================ Tooling D1 DEPLOY-10..15: broadcasting
    /// @notice DEPLOY-10: every broadcast call carries an explicit gas limit (forge sends `{gas: N}` as the transaction's
    ///         gas limit, measured 2026-10-10 on Foundry 1.7.1): the same call dry-run as the sender on the current state
    ///         (execution, plus an upper bound of the intrinsic gas: 21,000 + 40 per non-zero and 10 per zero calldata
    ///         byte, the EIP-7623 floor's rates) x 130% + 25,000. The dry run is reverted; a reverting dry run refuses.
    uint256 internal constant GAS_HEADROOM_PCT = 130;
    uint256 internal constant GAS_HEADROOM_FLAT = 25_000;
    /// @notice DEPLOY-15: the approved config's sha256, recorded after M approves the config diff (null until then).
    string internal constant APPROVAL_FILE = "/../docs/portal9/deploy/portal9-deploy-config.approval.json";
    string internal constant APPROVAL_NULL =
        "Portal9: no approved config hash (docs/portal9/deploy/portal9-deploy-config.approval.json sha256 is null): M approves the config, then its sha256 is recorded (Tooling D1 DEPLOY-15)";
    string internal constant APPROVAL_DIFFERS =
        "Portal9: the config is not the approved one (its sha256 differs from portal9-deploy-config.approval.json): a changed config never broadcasts (Tooling D1 DEPLOY-15)";

    /// @dev The broadcasting sender while `_startBroadcast` is active, else zero (tests and read-only runs).
    address internal _broadcaster;

    function _startBroadcast(address sender) internal {
        _broadcaster = sender;
        vm.startBroadcast(sender);
    }

    function _stopBroadcast() internal {
        vm.stopBroadcast();
        _broadcaster = address(0);
    }

    /// @notice One call: while broadcasting, with its explicit gas limit (DEPLOY-10); otherwise a plain call.
    function _send(address to, bytes memory data) internal returns (bool ok, bytes memory ret) {
        if (_broadcaster == address(0)) return to.call(data);
        uint256 limit = _gasLimitFor(to, data);
        (ok, ret) = to.call{gas: limit}(data);
    }

    /// @notice `_send` that bubbles a revert.
    function _sendOk(address to, bytes memory data) internal returns (bytes memory ret) {
        bool ok;
        (ok, ret) = _send(to, data);
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(ret, 0x20), mload(ret))
            }
        }
    }

    function _gasLimitFor(address to, bytes memory data) internal returns (uint256) {
        address s = _broadcaster;
        vm.stopBroadcast();
        uint256 snap = vm.snapshotState();
        vm.prank(s);
        uint256 g = gasleft();
        (bool ok,) = to.call(data);
        uint256 used = g - gasleft();
        vm.revertToState(snap);
        vm.startBroadcast(s);
        require(ok, "Portal9: a broadcast call reverts in its gas dry run (Tooling D1 DEPLOY-10)");
        return _gasLimitFrom(used, data);
    }

    function _gasLimitFrom(uint256 used, bytes memory data) internal pure returns (uint256) {
        uint256 intrinsic = 21_000;
        for (uint256 i; i < data.length; ++i) {
            intrinsic += data[i] == 0 ? 10 : 40;
        }
        return (used + intrinsic) * GAS_HEADROOM_PCT / 100 + GAS_HEADROOM_FLAT;
    }

    /// @notice DEPLOY-11: the canary buy's slippage bound, 1% (as the §6.1 sell-back's), applied to the buy's quote
    ///         (`Portal9Canary._quoteBuy`: the same buy dry-run as the trader, reverted).
    uint256 internal constant CANARY_SLIPPAGE_BPS = 100;

    /// @notice DEPLOY-11: the minimum out from a quote, `CANARY_SLIPPAGE_BPS` below it; never zero.
    function _minOut(uint256 quoted) internal pure returns (uint256 m) {
        m = quoted * (10_000 - CANARY_SLIPPAGE_BPS) / 10_000;
        require(m > 0, "Portal9 canary: the buy quotes zero tokens out; refusing a zero minimum (Tooling D1 DEPLOY-11)");
    }

    /// @notice DEPLOY-12: a production config (no `_standIns`) takes no `CANARY_*` override, and `CANARY_CREATOR`, when
    ///         set, is the Safe; a rehearsal config (`_standIns`) runs only on a verified local anvil node
    ///         (`_requireLocalRehearsal`, audit round 2 R2-T-8).
    function _requireProductionRun(Portal9Cfg memory c) internal view {
        if (vm.keyExistsJson(c.json, "._standIns")) {
            _requireLocalRehearsal();
            return;
        }
        string[3] memory overrides = ["CANARY_SEED_TOLERANCE_BPS", "CANARY_BUY_USD", "CANARY_DEADLINE_SECONDS"];
        for (uint256 i; i < 3; ++i) {
            require(
                bytes(vm.envOr(overrides[i], string(""))).length == 0, // set and non-empty
                string.concat("Portal9: ", overrides[i], " is set: the production config takes no CANARY_* override (Tooling D1 DEPLOY-12)")
            );
        }
        string memory creator = vm.envOr("CANARY_CREATOR", string(""));
        require(
            bytes(creator).length == 0 || vm.parseAddress(creator) == c.safe,
            "Portal9: CANARY_CREATOR is not addresses.safe (Tooling D1 DEPLOY-12)"
        );
    }

    string internal constant NOT_LOCAL_REHEARSAL =
        "Portal9: a rehearsal config (_standIns) runs only on a local anvil fork, never on Arc (Tooling D1 DEPLOY-12; R2-T-8: ";

    /// @notice Audit round 2 R2-T-8: a rehearsal config (`_standIns`) skips DEPLOY-15 and DEPLOY-12's production rules
    ///         only when `REHEARSAL_RPC` is `http://127.0.0.1:<port>[/]` (no DNS name, no `localhost`), that endpoint
    ///         answers `web3_clientVersion` `anvil/...`, and the hash of `block.number - 1` read through the fork equals
    ///         the one that endpoint computes (`_blockhashProbe`, an `eth_call`). The block-hash tie proves only that
    ///         both endpoints see the SAME CHAIN, not that the chain is a local fork (re-audit RA-T-1): a loopback proxy
    ///         that answers `anvil/` and relays everything else to Arc passes all three (Arc's hashes on both sides),
    ///         and so does an anvil fork with no local blocks. ACCEPTED (M, 2026-10-13): that proxy needs an attacker
    ///         already on the deploying machine, where any local proxy can fake any check; `tools/portal9-broadcast`
    ///         refuses `_standIns` configs and `_requireArcPins` still forces Arc's addresses. Without `REHEARSAL_RPC`
    ///         no `--rpc-url` reaches the skip.
    function _requireLocalRehearsal() internal view {
        string memory problem = _localRehearsalProblem(vm.envOr("REHEARSAL_RPC", string("")));
        require(bytes(problem).length == 0, string.concat(NOT_LOCAL_REHEARSAL, problem, ")"));
    }

    /// @notice R2-T-8's fetch through `url` (the version, then the block-hash probe) and the rule on what it read; ""
    ///         = accepted. Split from `_requireLocalRehearsal` for re-audit RA-T-5's tests (no environment variable).
    function _localRehearsalProblem(string memory url) internal view returns (string memory) {
        string memory version;
        bytes32 nodeHash;
        bytes32 forkHash = block.number > 1 ? blockhash(block.number - 1) : bytes32(0);
        if (_isLoopbackRpc(url) && block.number > 1) {
            bytes memory v = _rpcAt(url, "web3_clientVersion", "[]");
            version = v.length >= 64 ? abi.decode(v, (string)) : "";
            bytes memory h = _rpcAt(
                url,
                "eth_call",
                string.concat('[{"data":"', vm.toString(_blockhashProbe(block.number - 1)), '"},"latest"]')
            );
            // AF-136: the probe answers a zero byte, then the hash (33 bytes); anything else ties nothing
            if (h.length == 33 && h[0] == 0x00) {
                assembly ("memory-safe") {
                    nodeHash := mload(add(h, 33))
                }
            }
        }
        return _rehearsalNodeProblem(url, version, nodeHash, forkHash);
    }

    /// @notice R2-T-8, the rule (testable without a node). "" = a verified local rehearsal node.
    function _rehearsalNodeProblem(string memory url, string memory version, bytes32 nodeHash, bytes32 forkHash)
        internal
        pure
        returns (string memory)
    {
        if (!_isLoopbackRpc(url)) return "REHEARSAL_RPC is not http://127.0.0.1:<port>";
        if (bytes(version).length < 6 || keccak256(bytes(_prefix(version, 6))) != keccak256("anvil/")) {
            return "the REHEARSAL_RPC node is not anvil";
        }
        if (forkHash == bytes32(0) || nodeHash != forkHash) {
            return "the REHEARSAL_RPC endpoint does not see the chain this script runs against";
        }
        return "";
    }

    /// @notice tools/portal9-rehearsal's rule, `^http://127\.0\.0\.1:[0-9]+/?$`.
    function _isLoopbackRpc(string memory url) internal pure returns (bool) {
        bytes memory b = bytes(url);
        bytes memory p = bytes("http://127.0.0.1:");
        if (b.length <= p.length) return false;
        for (uint256 i; i < p.length; ++i) {
            if (b[i] != p[i]) return false;
        }
        uint256 end = b[b.length - 1] == "/" ? b.length - 1 : b.length;
        if (end == p.length) return false;
        for (uint256 i = p.length; i < end; ++i) {
            if (b[i] < "0" || b[i] > "9") return false;
        }
        return true;
    }

    /// @notice R2-T-8: init code that returns `blockhash(n)` when run by `eth_call` (no `to`), after a zero byte: PUSH32
    ///         n, BLOCKHASH, PUSH1 1, MSTORE, PUSH1 33, PUSH0, RETURN. AF-136: the returned bytes are "deployed" code,
    ///         and EIP-3541 refuses code starting with 0xEF, so the bare 32-byte hash failed 1 time in 256.
    function _blockhashProbe(uint256 n) internal pure returns (bytes memory) {
        return abi.encodePacked(hex"7f", n, hex"4060015260215ff3");
    }

    /// @dev `vm.rpc(url, method, params)` as a view (as `_rpcView`); "" on any failure (a refusal, never a skip).
    ///      Virtual for the fetch path's tests (re-audit RA-T-5: a harness answers in place of a node).
    function _rpcAt(string memory url, string memory method, string memory params)
        internal
        view
        virtual
        returns (bytes memory)
    {
        (bool ok, bytes memory ret) =
            address(vm).staticcall(abi.encodeWithSignature("rpc(string,string,string)", url, method, params));
        if (!ok || ret.length < 64) return "";
        return abi.decode(ret, (bytes));
    }

    function _prefix(string memory s, uint256 n) internal pure returns (string memory p) {
        bytes memory b = bytes(s);
        bytes memory o = new bytes(n);
        for (uint256 i; i < n; ++i) {
            o[i] = b[i];
        }
        p = string(o);
    }

    /// @notice DEPLOY-15: a production config broadcasts only when its sha256 is the approved one (the rehearsal's
    ///         `_standIns` config is exempt, on a verified local anvil node only: audit round 2 R2-T-8). Called by every
    ///         broadcasting entry point after `_requireReady`.
    function _requireApprovedConfig(Portal9Cfg memory c) internal view {
        if (vm.keyExistsJson(c.json, "._standIns")) {
            _requireLocalRehearsal(); // R2-T-8: `_standIns` alone never skips the approval
            return;
        }
        _requireNoStandIns(c); // AF-93: before the approval, so a stand-in is named, not just "not approved"
        bytes32 approved = _hash(vm.readFile(_approvalPath()), ".sha256");
        _requireApproved(approved, c.json);
    }

    /// @dev The approval file `_requireApprovedConfig` reads (always the committed one in a script). AF-86 item 1:
    ///      virtual so a test can point it at an approval written by tools/deploy-config/remeasure.py approve.
    function _approvalPath() internal view virtual returns (string memory) {
        return string.concat(vm.projectRoot(), APPROVAL_FILE);
    }

    /// @notice AF-93 (P9 audit final changes, CONFIRMED 2026-10-16; DR-D-24, PRE_HANDOFF_DELTA_2026-10-06 §3 Low 3): a
    ///         production config (no `_standIns`) never broadcasts with a stand-in role address: the Safe, the deployer,
    ///         the pauser, the buyback and team wallets, the canary trader and the keeper (each when set) and every
    ///         hotKeys entry are refused when they are an anvil default account, a known rehearsal stand-in, a low
    ///         placeholder (below 2^32) or a placeholder pattern (16 zero hex digits in a row): preflight.py's
    ///         `stand_in_reason`, the same rules, now in the gate itself (it was the preflight alone).
    function _requireNoStandIns(Portal9Cfg memory c) internal pure {
        address[7] memory a = [c.safe, c.deployer, c.pauser, c.buybackWallet, c.teamWallet, c.canaryTrader, c.keeper];
        string[7] memory n = ["safe", "deployer", "pauser", "buybackWallet", "teamWallet", "canaryTrader", "keeper"];
        for (uint256 i; i < 7; ++i) {
            if (a[i] != address(0)) _requireNotStandIn(a[i], n[i]);
        }
        for (uint256 i; i < c.hotKeys.length; ++i) {
            _requireNotStandIn(c.hotKeys[i], "hotKeys entry");
        }
    }

    function _requireNotStandIn(address a, string memory name) internal pure {
        string memory why = _standInReason(a);
        require(
            bytes(why).length == 0,
            string.concat("Portal9: config address ", name, " is ", why, ": a production config never broadcasts with a stand-in (AF-93)")
        );
    }

    /// @dev preflight.py `stand_in_reason`, in order (the zero address is `_nonNull`'s): "" for a real address.
    function _standInReason(address a) internal pure returns (string memory) {
        address[10] memory anvil = [
            0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266,
            0x70997970C51812dc3A010C7d01b50e0d17dc79C8,
            0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC,
            0x90F79bf6EB2c4f870365E785982E1f101E93b906,
            0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65,
            0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc,
            0x976EA74026E726554dB657fA54763abd0C3a0aa9,
            0x14dC79964da2C08b23698B3D3cc7Ca32193d9955,
            0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f,
            0xa0Ee7A142d267C1f36714E4a8F75612F20a79720
        ];
        address[8] memory standIns = [
            0xb0B0000000000000000000000000000000000B0B,
            0x7Ea000000000000000000000000000000000007e,
            0xDe91000000000000000000000000000000000DE9,
            0x9A05E00000000000000000000000000000009A05,
            0xc4eA700000000000000000000000000000C4ea70,
            0x00000000000000000000000000000000000A11cE,
            0x00000000000000000000000000000000000B0b01,
            0x1818000000000000000000000000000000001818
        ];
        for (uint256 i; i < 10; ++i) {
            if (a == anvil[i]) return "an anvil default account";
        }
        for (uint256 i; i < 8; ++i) {
            if (a == standIns[i]) return "a rehearsal / test stand-in";
        }
        uint160 v = uint160(a);
        if (v < 2 ** 32) return "a low placeholder address";
        uint256 run;
        for (uint256 i; i < 40; ++i) {
            run = (v >> (4 * i)) & 0xf == 0 ? run + 1 : 0;
            if (run >= 16) return "a placeholder pattern (16 zero hex digits in a row)";
        }
        return "";
    }

    function _requireApproved(bytes32 approved, string memory json) internal pure {
        require(approved != bytes32(0), APPROVAL_NULL);
        require(sha256(bytes(json)) == approved, APPROVAL_DIFFERS);
    }

    // ================================================================ Tooling D1 I6: the Safe's creation, in the gate
    bytes32 internal constant T_PROXY_CREATION = keccak256("ProxyCreation(address,address)");
    bytes32 internal constant T_SAFE_SETUP = keccak256("SafeSetup(address,address[],uint256,address,address)");
    bytes32 internal constant T_CHANGED_MASTER_COPY = keccak256("ChangedMasterCopy(address)");

    /// @notice Tooling D1 I6 (M 2026-10-08/10): the gate verifies the Safe's creation itself. It reads the creation
    ///         receipt (`vm.rpc`) and that block's logs (`vm.eth_getLogs`) from the fork's RPC, and refuses unless the
    ///         transaction holds exactly one log from a canonical SafeProxyFactory (its pinned code hash), and that log
    ///         is ProxyCreation(addresses.safe, a canonical singleton of the factory's version); and the Safe's own logs
    ///         in it are exactly one SafeSetup (initiator the factory) whose `to` (setup's delegatecall target) is
    ///         zero, or that version's canonical SafeToL2Setup at its pinned address with its pinned code hash (then
    ///         exactly one ChangedMasterCopy to a canonical singleton of the version), and nothing else. Round 8 (T2):
    ///         the factory must be the v1.4.1 one; a creation by the v1.5.0 factory is refused, with the reason.
    ///         safe_creation.py applies the same rule to the full transaction off chain.
    ///         Virtual ONLY so test harnesses whose Safes are created in-process (no receipt on the RPC) can skip it;
    ///         no script overrides it.
    function _verifySafeCreation(Portal9Cfg memory c) internal view virtual {
        (bytes32 bh, uint256 bn) = _creationReceiptHead(c.safeCreationTx);
        Vm.EthGetLogs[] memory fl = _factoryLogsIn(bn, c.safeCreationTx);
        Vm.EthGetLogs[] memory sl = _txLogs(vm.eth_getLogs(bn, bn, c.safe, new bytes32[](0)), c.safeCreationTx);
        string memory problem = _safeCreationProblem(c.safe, bh, fl, sl);
        require(
            bytes(problem).length == 0,
            string.concat("Portal9: the Safe's creation transaction does not verify: ", problem, " (Tooling D1 I6)")
        );
    }

    /// @notice The rule itself, over the logs of the creation transaction (testable without an RPC). "" = verified.
    function _safeCreationProblem(
        address safe,
        bytes32 blockHash,
        Vm.EthGetLogs[] memory factoryLogs,
        Vm.EthGetLogs[] memory safeLogs
    ) internal view returns (string memory) {
        if (factoryLogs.length != 1) return "not exactly one log from a canonical SafeProxyFactory";
        (string memory problem, string memory version) = _factoryLogProblem(safe, blockHash, factoryLogs[0]);
        if (bytes(problem).length != 0) return problem;
        return _safeLogsProblem(blockHash, factoryLogs[0].emitter, version, safeLogs);
    }

    /// @dev The factory half: a canonical factory (pinned code hash) logged ProxyCreation(safe, a singleton of its
    ///      version) in the receipt's block. Returns (problem, the factory's version).
    function _factoryLogProblem(address safe, bytes32 blockHash, Vm.EthGetLogs memory f)
        internal
        view
        returns (string memory, string memory version)
    {
        (address[] memory fs, string[] memory fv, bytes32[] memory fh) = ArcK.safeProxyFactories();
        bool canonical;
        for (uint256 i; i < fs.length; ++i) {
            if (f.emitter == fs[i]) (canonical, version) = (f.emitter.codehash == fh[i], fv[i]);
        }
        // Round 8 (T2): a canonical factory of another version (v1.5.0) is refused by its address, before its code is
        // compared, as safe_creation.py `verify_config` refuses it before any code read.
        if (bytes(version).length != 0 && !_strEq(version, SAFE_DEPLOY_VERSION)) {
            return (
                string.concat("the Safe was created by the v", version, " SafeProxyFactory: ", SAFE_DEPLOY_VERSION_WHY),
                version
            );
        }
        if (!canonical) return ("the factory is not a canonical SafeProxyFactory with its pinned code hash", version);
        if (
            f.blockHash != blockHash || f.topics.length != 2 || f.topics[0] != T_PROXY_CREATION
                || f.topics[1] != bytes32(uint256(uint160(safe))) || f.data.length != 32
        ) return ("the factory's log is not ProxyCreation(addresses.safe, singleton) in the receipt's block", version);
        if (!_isSingletonOf(abi.decode(f.data, (address)), version)) {
            return ("ProxyCreation's singleton is not a canonical singleton of the factory's version", version);
        }
        return ("", version);
    }

    /// @dev The Safe half: exactly one SafeSetup (initiator the factory) whose `to` is zero (no ChangedMasterCopy) or
    ///      the version's canonical SafeToL2Setup (then exactly one ChangedMasterCopy to a singleton of the version),
    ///      and no other log.
    function _safeLogsProblem(bytes32 blockHash, address factory, string memory version, Vm.EthGetLogs[] memory logs)
        internal
        view
        returns (string memory)
    {
        uint256 setups;
        uint256 cmcs;
        address to;
        address cmcTarget;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].blockHash != blockHash || logs[i].topics.length == 0) {
                return "a log of the Safe is not in the receipt's block";
            }
            bytes32 t0 = logs[i].topics[0];
            if (t0 == T_SAFE_SETUP && logs[i].topics.length == 2) {
                ++setups;
                if (logs[i].topics[1] != bytes32(uint256(uint160(factory)))) return "SafeSetup's initiator is not the factory";
                (,, to,) = abi.decode(logs[i].data, (address[], uint256, address, address));
            } else if (t0 == T_CHANGED_MASTER_COPY && logs[i].topics.length == 1 && logs[i].data.length == 32) {
                ++cmcs;
                cmcTarget = abi.decode(logs[i].data, (address));
            } else {
                return "the Safe emitted a log other than SafeSetup / ChangedMasterCopy in its creation";
            }
        }
        if (setups != 1) return "not exactly one SafeSetup from the Safe";
        if (to == address(0)) return cmcs == 0 ? "" : "a ChangedMasterCopy without SafeToL2Setup";
        if (!_isToL2SetupOf(to, version)) {
            return "setup's `to` is neither zero nor the version's canonical SafeToL2Setup (pinned address and code hash)";
        }
        if (cmcs != 1 || !_isSingletonOf(cmcTarget, version)) {
            return "SafeToL2Setup ran without exactly one ChangedMasterCopy to a canonical singleton";
        }
        return "";
    }

    function _isToL2SetupOf(address to, string memory version) internal view returns (bool) {
        (address[] memory ts, string[] memory tv, bytes32[] memory th) = ArcK.safeToL2Setups();
        for (uint256 i; i < ts.length; ++i) {
            if (to == ts[i] && _strEq(tv[i], version) && to.codehash == th[i]) return true;
        }
        return false;
    }

    function _isSingletonOf(address s, string memory version) internal pure returns (bool) {
        (address[] memory a, string[] memory v,) = ArcK.safeSingletons();
        for (uint256 i; i < a.length; ++i) {
            if (a[i] == s && _strEq(v[i], version)) return true;
        }
        return false;
    }

    /// @dev Every log the canonical factories emitted in transaction `txHash` (block `bn`).
    function _factoryLogsIn(uint256 bn, bytes32 txHash) internal view returns (Vm.EthGetLogs[] memory fl) {
        (address[] memory fs,,) = ArcK.safeProxyFactories();
        fl = new Vm.EthGetLogs[](4);
        uint256 n;
        for (uint256 i; i < fs.length; ++i) {
            Vm.EthGetLogs[] memory mine = _txLogs(vm.eth_getLogs(bn, bn, fs[i], new bytes32[](0)), txHash);
            for (uint256 j; j < mine.length; ++j) {
                require(n < fl.length, "Portal9: the Safe's creation transaction has too many factory logs (Tooling D1 I6)");
                fl[n++] = mine[j];
            }
        }
        assembly ("memory-safe") {
            mstore(fl, n)
        }
    }

    function _txLogs(Vm.EthGetLogs[] memory all, bytes32 txHash) internal pure returns (Vm.EthGetLogs[] memory out) {
        out = new Vm.EthGetLogs[](all.length);
        uint256 n;
        for (uint256 i; i < all.length; ++i) {
            if (all[i].transactionHash == txHash) out[n++] = all[i];
        }
        assembly ("memory-safe") {
            mstore(out, n)
        }
    }

    /// @notice `eth_getTransactionReceipt` through `vm.rpc` (a staticcall, so the gate stays `view`): the block hash and
    ///         number. A missing receipt (no such transaction on this chain) refuses. `vm.rpc` returns the JSON object
    ///         ABI-encoded as a tuple, keys in sorted order: `blockHash` a bytes32, `blockNumber` a minimal big-endian
    ///         byte string. Only these two are read; the logs' own blockHash must equal it, so a node that answers
    ///         another shape fails closed.
    function _creationReceiptHead(bytes32 txHash) internal view returns (bytes32 bh, uint256 bn) {
        // Regeneration window (2026-10-12), ToolingD1GateFork's I6 flake: rpc.mainnet.arc.io rate-limits bursts of fork
        // reads (Cloudflare HTTP 429, "rate limit exceeded"), and once answered an existing receipt with HTTP 200 and
        // `"result": null` (1 in 435 reads); `_rpcView` turns either into "no receipt". Re-read up to RECEIPT_READS
        // times while the answer is not a receipt; the first receipt is decoded exactly as before, and a transaction
        // the chain does not have still refuses (null every time).
        bytes memory r;
        for (uint256 i; i < RECEIPT_READS && !_isReceipt(r); ++i) {
            r = _rpcView("eth_getTransactionReceipt", _hashParam(txHash));
        }
        return _receiptHead(r);
    }

    /// @dev How many times `_creationReceiptHead` reads before it treats "no receipt" as the chain's answer.
    uint256 internal constant RECEIPT_READS = 5;

    /// @dev `vm.rpc`'s answer is a receipt (an ABI tuple, first word its offset 0x20), not null / empty / an error.
    function _isReceipt(bytes memory r) internal pure returns (bool) {
        // forge-lint: disable-next-line(unsafe-typecast)
        return r.length > 96 && uint256(bytes32(r)) == 0x20;
    }

    /// @dev `_creationReceiptHead`'s decode of the `vm.rpc` answer `r` (pure, so tests can feed it any node's shape).
    function _receiptHead(bytes memory r) internal pure returns (bytes32 bh, uint256 bn) {
        // A receipt is an ABI-encoded tuple (first word: its offset, 0x20); a null receipt comes back as one zero word.
        require(
            _isReceipt(r),
            "Portal9: the Safe's creation receipt could not be read from the RPC (addresses.safeCreationTx on this chain?) (Tooling D1 I6)"
        );
        // V5 regeneration (2026-10-12): the only receipt keys that sort before `blockHash` are EIP-4844's
        // `blobGasPrice` / `blobGasUsed`, each a hex quantity, so a dynamic field (its head word an offset into the
        // tuple). Arc's official RPCs send neither (measured 2026-10-12); anvil 1.7.1 under Prague sends
        // `blobGasPrice`, which made a fixed (blockHash, blockNumber) decode read an offset as the block hash and
        // refuse the rehearsal. Skip at most two such leading words; a wrong pick still fails closed (the logs'
        // blockHash must equal `bh`, in block `bn`).
        uint256 tupleLen = r.length - 32;
        uint256 k;
        while (k < 2 && _isTupleOffset(_wordAt(r, 32 + 32 * k), tupleLen)) {
            ++k;
        }
        require(r.length >= 32 + 32 * (k + 2), "Portal9: the creation receipt is malformed (Tooling D1 I6)");
        bh = bytes32(_wordAt(r, 32 + 32 * k));
        uint256 off = _wordAt(r, 32 + 32 * (k + 1));
        require(
            _isTupleOffset(off, tupleLen) && off + 64 <= tupleLen,
            "Portal9: the creation receipt's blockNumber is malformed (Tooling D1 I6)"
        );
        uint256 n = _wordAt(r, 32 + off);
        require(
            n > 0 && n <= 8 && off + 32 + n <= tupleLen,
            "Portal9: the creation receipt's blockNumber is malformed (Tooling D1 I6)"
        );
        for (uint256 i; i < n; ++i) {
            bn = (bn << 8) | uint8(r[64 + off + i]);
        }
    }

    /// @dev The 32-byte word of `b` at byte `pos` (the caller checked the bounds).
    function _wordAt(bytes memory b, uint256 pos) internal pure returns (uint256 w) {
        assembly ("memory-safe") {
            w := mload(add(add(b, 0x20), pos))
        }
    }

    /// @dev A head word that is an offset into an ABI tuple of `len` bytes: word-aligned, past a two-word head, inside.
    ///      A block hash is one with probability ~len / 2^256.
    function _isTupleOffset(uint256 w, uint256 len) internal pure returns (bool) {
        return w % 32 == 0 && w >= 64 && w < len;
    }

    function _hashParam(bytes32 txHash) internal pure returns (string memory) {
        return string.concat('["', vm.toString(txHash), '"]');
    }

    /// @dev `vm.rpc(method, params)` as a staticcall (the cheatcode reads only), so view functions can use it. A failed
    ///      call returns empty bytes.
    function _rpcView(string memory method, string memory params) internal view returns (bytes memory) {
        (bool ok, bytes memory ret) = address(vm).staticcall(abi.encodeWithSignature("rpc(string,string)", method, params));
        if (!ok || ret.length < 64) return "";
        return abi.decode(ret, (bytes));
    }

    /// @notice Tooling D1 I9b ((j) M's ruling 3, in the gate): `measuredAtBlock` is not above the head and at most
    ///         170,000 blocks (~24 h at ~0.508 s) below it, or below the config's own lower `measuredAtBlockMaxAge`
    ///         (1 to 170,000; any other value refuses). The preflight checks the same against its RPC's head.
    function _requireFresh(Portal9Cfg memory c) internal view {
        uint256 mab = vm.parseJsonUint(c.json, ".measuredAtBlock");
        uint256 limit = ArcK.MAX_MEASURE_AGE_BLOCKS;
        if (vm.keyExistsJson(c.json, ".measuredAtBlockMaxAge")) {
            uint256 own = vm.parseJsonUint(c.json, ".measuredAtBlockMaxAge");
            require(
                own >= 1 && own <= limit,
                "Portal9: config measuredAtBlockMaxAge is not 1 to 170,000 (it may only lower the limit) (Tooling D1 I9b)"
            );
            limit = own;
        }
        require(mab <= block.number, "Portal9: config measuredAtBlock is above the chain's head (Tooling D1 I9b)");
        require(
            block.number - mab <= limit,
            string.concat(
                "Portal9: config measuredAtBlock ",
                vm.toString(mab),
                " is ",
                vm.toString(block.number - mab),
                " blocks below the head, more than ",
                vm.toString(limit),
                ": re-measure at the head (Tooling D1 I9b)"
            )
        );
    }

    // ================================================================ (j) Arc's known values
    /// @notice (j) M's ruling 1: the same pins as tools/deploy-config/arc_constants.py, in the gate. Before (j) the gate
    ///         read these from the config only, so a config edited to another PoolManager, router, USDC or Safe
    ///         singleton deployed and checked green against itself (pre-handoff Low 11). ONE source of truth: every
    ///         constant comes from `Portal9ArcConstants`, which arc_constants.py generates (`--write-sol`) and whose
    ///         drift fails test_arc_constants.py. Permit2 is not a config key: the canary trade compiles in
    ///         `Portal9ArcConstants.PERMIT2` itself. The measured values the Safe bundles send (quotes, pools, factories,
    ///         baskets, Zap whitelist) are `_requireMeasuredPins` (review round 2).
    ///         (j) review round 1: the offline entry points (both predictions, Portal9SafeBundle) call it too, after
    ///         `_requireNonNull`; it reads no chain state.
    function _requireArcPins(Portal9Cfg memory c) internal view {
        require(
            c.chainId == ArcK.CHAIN_ID,
            string.concat(
                "Portal9: config chainId is not Arc mainnet's ", vm.toString(ArcK.CHAIN_ID), " (Portal9ArcConstants, (j))"
            )
        );
        _requirePinned(c.poolManager, ArcK.POOL_MANAGER, "addresses.poolManager");
        _requirePinned(c.positionManager, ArcK.POSITION_MANAGER, "addresses.positionManager");
        _requirePinned(c.universalRouter, ArcK.UNIVERSAL_ROUTER, "addresses.universalRouter");
        _requirePinned(c.usdc, ArcK.USDC, "deploy.usdc");
        _requirePinned(c.quoteUsdc, ArcK.USDC, "quotes.USDC.address");
        _requirePinned(c.create2Deployer, ArcK.CREATE2_DEPLOYER, "addresses.create2Deployer");
        _requirePinned(c.argusFeeOnTransferException, ArcK.ARGUS_TOKEN, "addresses.argusFeeOnTransferException");
        _requireCanonicalSafeRows(c);
    }

    /// @notice (j) review round 2: the MEASURED values the Safe bundles send on chain (Portal9SafeBundle reads them
    ///         from the config: the admitted quotes and their admission fields, each quote's price pools and full v4
    ///         keys, the price venues' and DEX factories' addresses and kind ids, the standard baskets' constituents
    ///         and the Zap whitelist) equal `Portal9ArcConstants` (measure.py's constants, generated by
    ///         arc_constants.py). Exact order, as measure.py writes the file. Before, only the Python tool checked them,
    ///         and a config edited after its check (or `forge script` run directly) reached the bundle unchecked. The
    ///         measured-at-block numbers (TWAP windows, liquidity floors, minCrankRaw, unit amounts, the price-read gas
    ///         cap) are not pinned, but (Tooling D1 I5 / DEPLOY-17) every pool must be a TWAP with a window >= 600 s
    ///         and the gas cap >= 150,000. Also run by the canary scripts (`_ctx`).
    function _requireMeasuredPins(Portal9Cfg memory c) internal view {
        string memory j = c.json;
        ArcK.Quote[] memory q = ArcK.quotes();
        string[] memory order = vm.parseJsonStringArray(j, ".quoteOrder");
        _requireMeasured(order.length == q.length, ".quoteOrder");
        for (uint256 i; i < q.length; ++i) {
            _requireMeasured(_strEq(order[i], q[i].symbol), string.concat(".quoteOrder[", vm.toString(i), "]"));
            string memory p = string.concat(".quotes.", q[i].symbol);
            _requireMeasured(vm.parseJsonAddress(j, string.concat(p, ".address")) == q[i].token, string.concat(p, ".address"));
            _requireMeasured(vm.parseJsonBool(j, string.concat(p, ".isUsd")) == q[i].isUsd, string.concat(p, ".isUsd"));
            _requireMeasured(
                vm.parseJsonBool(j, string.concat(p, ".admitAtDeploy")) == q[i].admitAtDeploy,
                string.concat(p, ".admitAtDeploy")
            );
            _requireMeasured(vm.parseJsonUint(j, string.concat(p, ".flags")) == q[i].flags, string.concat(p, ".flags"));
            _requireMeasured(
                vm.parseJsonUint(j, string.concat(p, ".maxDeviationBps")) == q[i].maxDeviationBps,
                string.concat(p, ".maxDeviationBps")
            );
        }
        ArcK.PricePool[] memory pp = ArcK.pricePools();
        uint256 k;
        for (uint256 i; i < q.length; ++i) {
            string memory base = string.concat(".quotes.", q[i].symbol, ".pricePools");
            uint256 n = _jsonLen(j, base);
            uint256 want;
            for (uint256 x; x < pp.length; ++x) {
                if (pp[x].quote == i) ++want;
            }
            _requireMeasured(n == want, base);
            for (uint256 x; x < n; ++x) {
                string memory p = string.concat(base, "[", vm.toString(x), "]");
                ArcK.PricePool memory e = pp[k++];
                _requireMeasured(
                    vm.parseJsonAddress(j, string.concat(p, ".factory")) == e.factory
                        && vm.parseJsonAddress(j, string.concat(p, ".pool")) == e.pool
                        && vm.parseJsonAddress(j, string.concat(p, ".v4Key.currency0")) == e.currency0
                        && vm.parseJsonAddress(j, string.concat(p, ".v4Key.currency1")) == e.currency1
                        && vm.parseJsonUint(j, string.concat(p, ".v4Key.fee")) == e.fee
                        && vm.parseJsonInt(j, string.concat(p, ".v4Key.tickSpacing")) == e.tickSpacing
                        && vm.parseJsonAddress(j, string.concat(p, ".v4Key.hooks")) == address(0),
                    p
                );
                // Tooling D1 I5 / DEPLOY-17: every price pool is a TWAP with a window of at least 600 s.
                string memory venue = vm.parseJsonString(j, string.concat(p, ".venue"));
                require(
                    (_strEq(venue, "UNI_V3_TWAP") || _strEq(venue, "AERO_LITE_TWAP"))
                        && vm.parseJsonUint(j, string.concat(p, ".twapWindow")) >= ArcK.MIN_TWAP_WINDOW_S,
                    string.concat("Portal9: config ", p, " is not a TWAP with twapWindow >= 600 s (Tooling D1 I5 / DEPLOY-17)")
                );
            }
        }
        ArcK.Venue[] memory v = ArcK.priceVenues();
        _requireMeasured(_jsonLen(j, ".priceVenues") == v.length, ".priceVenues");
        for (uint256 i; i < v.length; ++i) {
            string memory p = string.concat(".priceVenues[", vm.toString(i), "]");
            _requireMeasured(
                _strEq(vm.parseJsonString(j, string.concat(p, ".kind")), v[i].kind)
                    && vm.parseJsonAddress(j, string.concat(p, ".factory")) == v[i].factory,
                p
            );
        }
        ArcK.DexFactory[] memory d = ArcK.dexFactories();
        _requireMeasured(_jsonLen(j, ".line.dexFactories") == d.length, ".line.dexFactories");
        for (uint256 i; i < d.length; ++i) {
            string memory p = string.concat(".line.dexFactories[", vm.toString(i), "]");
            _requireMeasured(
                _strEq(vm.parseJsonString(j, string.concat(p, ".kind")), d[i].kind)
                    && vm.parseJsonAddress(j, string.concat(p, ".factory")) == d[i].factory
                    && vm.parseJsonUint(j, string.concat(p, ".kindId")) == d[i].kindId,
                p
            );
        }
        ArcK.Basket[] memory b = ArcK.baskets();
        _requireMeasured(_jsonLen(j, ".baskets") == b.length, ".baskets");
        for (uint256 i; i < b.length; ++i) {
            string memory p = string.concat(".baskets[", vm.toString(i), "]");
            _requireMeasured(_strEq(vm.parseJsonString(j, string.concat(p, ".name")), b[i].name), string.concat(p, ".name"));
            _requireMeasured(_strEq(vm.parseJsonString(j, string.concat(p, ".symbol")), b[i].symbol), string.concat(p, ".symbol"));
            _requireMeasured(
                keccak256(abi.encode(vm.parseJsonAddressArray(j, string.concat(p, ".constituentAddresses"))))
                    == keccak256(abi.encode(b[i].constituents)),
                string.concat(p, ".constituentAddresses")
            );
        }
        _requireMeasured(
            keccak256(abi.encode(vm.parseJsonAddressArray(j, ".zapPoolWhitelist")))
                == keccak256(abi.encode(ArcK.zapPoolWhitelist())),
            ".zapPoolWhitelist"
        );
        // (j) r2 verify: the two spec §10 step 4 values the configure bundle sets
        _requireMeasured(vm.parseJsonUint(j, ".line.launchFee") == ArcK.LAUNCH_FEE, ".line.launchFee");
        _requireMeasured(vm.parseJsonUint(j, ".line.treasuryBps") == ArcK.TREASURY_BPS, ".line.treasuryBps");
        // Tooling D1 I5 / DEPLOY-17: the price-read gas cap the configure bundle sets.
        require(
            vm.parseJsonUint(j, ".priceReadGasCap") >= ArcK.MIN_PRICE_READ_GAS_CAP,
            "Portal9: config .priceReadGasCap is below 150,000 (Tooling D1 I5 / DEPLOY-17)"
        );
    }

    /// @notice (j) r2 verify: the predicted file's line is exactly this config's CREATE2 predictions (plain build), so
    ///         every constructor argument (the Safe, the pauser, the wallets, the ARGUS exception, ...) and every `to` the
    ///         bundle uses is the config's. Before, a config edited after deploy (e.g. `buybackWallet`) went into the
    ///         bundle's `setWallets` with only the Python tool to stop it.
    function _requireLineIsPredicted(Portal9Cfg memory c, Portal9Line memory l) internal pure {
        (,,, Portal9Line memory want) = _lineSpec(c);
        for (uint256 i; i < N_LINE; ++i) {
            require(
                _lineAt(l, i) == _lineAt(want, i),
                "Portal9: the predicted file's line is not this config's CREATE2 predictions (a constructor argument changed?) ((j))"
            );
        }
    }

    function _requireMeasured(bool ok, string memory path) internal pure {
        require(ok, string.concat("Portal9: config ", path, " is not Arc's measured value (Portal9ArcConstants, (j))"));
    }

    /// @dev The length of the JSON array at `path` (0 if absent).
    function _jsonLen(string memory json, string memory path) internal view returns (uint256 n) {
        while (vm.keyExistsJson(json, string.concat(path, "[", vm.toString(n), "]"))) {
            ++n;
        }
    }

    function _requirePinned(address got, address want, string memory key) internal pure {
        require(
            got == want,
            string.concat(
                "Portal9: config ", key, " is ", vm.toString(got), ", not Arc's ", vm.toString(want), " (Portal9ArcConstants, (j))"
            )
        );
    }

    /// @notice The canonical safeChecks rows. Virtual only so the offline gate tests (IA3DeployChecks) can run every
    ///         Safe check over stand-in singletons; no script overrides it.
    function _safeCanon() internal view virtual returns (Portal9SafeCanon memory k) {
        (k.singletons, k.singletonVersions, k.singletonCodeHashes) = ArcK.safeSingletons();
        (k.handlers, k.handlerVersions, k.handlerCodeHashes) = ArcK.safeFallbackHandlers();
        (k.proxyVersions, k.proxyCodeHashes) = ArcK.safeProxyCodeHashes();
    }

    /// @notice PH-7 in the gate ((j)): every safeChecks row the Safe checks trust (singletons, fallback handlers, proxy
    ///         code hashes) is a canonical one, as a whole row. `_requireNonNull` (run first) gives equal lengths.
    function _requireCanonicalSafeRows(Portal9Cfg memory c) internal view {
        Portal9SafeCanon memory k = _safeCanon();
        for (uint256 i; i < c.safeSingletons.length; ++i) {
            require(
                _isRow(
                    c.safeSingletons[i],
                    c.safeSingletonVersions[i],
                    c.safeSingletonCodeHashes[i],
                    k.singletons,
                    k.singletonVersions,
                    k.singletonCodeHashes
                ),
                "Portal9: config safeChecks lists a singleton (address, version, code hash) that is not a canonical Safe deployment (PH-7, (j))"
            );
        }
        for (uint256 i; i < c.safeFallbackHandlers.length; ++i) {
            require(
                _isRow(
                    c.safeFallbackHandlers[i],
                    c.safeFallbackHandlerVersions[i],
                    c.safeFallbackHandlerCodeHashes[i],
                    k.handlers,
                    k.handlerVersions,
                    k.handlerCodeHashes
                ),
                "Portal9: config safeChecks lists a fallback handler (address, version, code hash) that is not a canonical Safe deployment (PH-7, (j))"
            );
        }
        for (uint256 i; i < c.safeProxyVersions.length; ++i) {
            bool found;
            for (uint256 j; j < k.proxyVersions.length; ++j) {
                if (_strEq(c.safeProxyVersions[i], k.proxyVersions[j]) && c.safeProxyCodeHashes[i] == k.proxyCodeHashes[j]) {
                    found = true;
                }
            }
            require(
                found,
                "Portal9: config safeChecks lists a proxy (version, code hash) that is not a canonical SafeProxy runtime (PH-7, (j))"
            );
        }
    }

    function _isRow(
        address a,
        string memory v,
        bytes32 h,
        address[] memory as_,
        string[] memory vs,
        bytes32[] memory hs
    ) internal pure returns (bool) {
        for (uint256 j; j < as_.length; ++j) {
            if (a == as_[j] && _strEq(v, vs[j]) && h == hs[j]) return true;
        }
        return false;
    }

    /// @notice IA-F3b: the number of Safe transactions the Safe must have executed (its `nonce()`) at this entry point.
    ///         Default: `PORTAL9_SAFE_NONCE` (the checker, the canary); unset, `SAFE_NONCE_UNSET`, which no Safe reaches,
    ///         so check 14 fails closed. `DeployPortal9Line` and `DeployPortal9Portal` return 0: a fresh Safe, so its
    ///         storage is exactly what its creation transaction (verified by safe_creation.py) wrote.
    function _expectedSafeNonce() internal view virtual returns (uint256) {
        return vm.envOr(SAFE_NONCE_ENV, SAFE_NONCE_UNSET);
    }

    /// @notice Round 10: the expected `nonce()` check 14 compares, for config `c`. Default: `_expectedSafeNonce()` (an
    ///         absolute nonce: `PORTAL9_SAFE_NONCE`, which the tools pass as base + k). Stages A and B override it with
    ///         the nonce base (`_safeNonceBaseOf`: 0 for a fresh Safe, the pinned Safe's expectedLiveNonce for it), as
    ///         does the pre-wire check when no `PORTAL9_SAFE_NONCE` is set.
    function _expectedSafeNonceOf(Portal9Cfg memory) internal view virtual returns (uint256) {
        return _expectedSafeNonce();
    }

    /// @notice Round 10: a pin applies to the Safe it names only (`.safePin.safe` is `.addresses.safe`, as safe_pin.py
    ///         `applies`). A pin of another Safe is INERT: the config's Safe gets every fresh-Safe check.
    function _pinApplies(Portal9Cfg memory c) internal pure returns (bool) {
        return c.safePinned && c.pinSafe == c.safe;
    }

    /// @notice Round 10: the deploy's Safe nonce base: the applying pin's `.safePin.expectedLiveNonce`, else 0.
    function _safeNonceBaseOf(Portal9Cfg memory c) internal pure returns (uint256) {
        return _pinApplies(c) ? c.safeNonceBase : 0;
    }

    /// @notice AF-93 (the checker's basket count), round 10: bundle 2 is the deploy's Safe tx base + 1, so it can have
    ///         run once the expected nonce `n` is at least base + 2 (2 for a fresh Safe, as before).
    function _bundle2Ran(Portal9Cfg memory c, uint256 n) internal pure returns (bool) {
        return n != SAFE_NONCE_UNSET && n >= _safeNonceBaseOf(c) + 2;
    }

    /// @notice Round 10: buybackWallet may be an owner of the owner-ruled Safe only: the pin applies, names
    ///         `Portal9ArcConstants.PINNED_OPS_SAFE`, lists buybackWallet among its owners, and the Safe's live owners
    ///         are exactly the pin's. Every other Safe, and every other operational key, unchanged.
    function _buybackOwnerExempt(Portal9Cfg memory c, address[] memory owners) internal pure returns (bool) {
        if (!_pinApplies(c) || c.safe != ArcK.PINNED_OPS_SAFE) return false;
        bool listed;
        for (uint256 i; i < c.pinOwners.length; ++i) {
            if (c.buybackWallet != address(0) && c.pinOwners[i] == c.buybackWallet) listed = true;
        }
        return listed && _sameSet(owners, c.pinOwners);
    }

    /// @notice Round 10: `getModulesPaginated(SENTINEL, n + 1)` answers exactly the pin's n modules, in list order, then
    ///         the sentinel (one more module, or a longer list, fails), each one's EXTCODEHASH is its pinned hash, and
    ///         each one's key is off (`_moduleKeyOff`).
    function _pinnedModulesOk(Portal9Cfg memory c) internal view returns (bool) {
        uint256 n = c.pinModules.length;
        if (c.pinModuleCodeHashes.length != n || !_keyChecksShaped(c)) return false;
        (bool s, bytes memory r) =
            c.safe.staticcall(abi.encodeCall(ISafe141.getModulesPaginated, (SAFE_MODULES_SENTINEL, n + 1)));
        if (!s || r.length < 96) return false;
        (address[] memory m, address next) = abi.decode(r, (address[], address));
        if (m.length != n || next != SAFE_MODULES_SENTINEL) return false;
        for (uint256 i; i < n; ++i) {
            if (m[i] != c.pinModules[i] || m[i].codehash != c.pinModuleCodeHashes[i]) return false;
            if (c.pinKeyGetters.length != 0 && bytes(c.pinKeyGetters[i]).length != 0) {
                if (!_moduleKeyOff(m[i], c.pinKeyGetters[i], c.pinDeniedKeys[i], c.pinOffGetters[i])) return false;
            }
        }
        return true;
    }

    /// @notice Round 10: the optional key checks are absent (all three arrays empty) or one entry each per module.
    function _keyChecksShaped(Portal9Cfg memory c) internal pure returns (bool) {
        uint256 k = c.pinKeyGetters.length;
        if (k == 0) return c.pinDeniedKeys.length == 0 && c.pinOffGetters.length == 0;
        return k == c.pinModules.length && c.pinDeniedKeys.length == k && c.pinOffGetters.length == k;
    }

    /// @notice Round 10: a kept module's key is off. A code hash pins the code, not the key in its storage: `getter`
    ///         (a no-argument view answering an address) must answer an address other than `denied` (a leaked key),
    ///         unless `offGetter` (a no-argument bool view; "" for none) answers true. A revert or a malformed answer
    ///         is not off (fail closed).
    function _moduleKeyOff(address module, string memory getter, address denied, string memory offGetter)
        internal
        view
        returns (bool)
    {
        (bool s, bytes memory r) = module.staticcall(abi.encodeWithSelector(bytes4(keccak256(bytes(getter)))));
        if (s && r.length == 32 && abi.decode(r, (uint256)) >> 160 == 0) {
            if (abi.decode(r, (address)) != denied) return true; // a clean address word (checked above)
        }
        if (bytes(offGetter).length == 0) return false;
        (s, r) = module.staticcall(abi.encodeWithSelector(bytes4(keccak256(bytes(offGetter)))));
        return s && r.length == 32 && abi.decode(r, (uint256)) == 1;
    }

    /// @dev Equal as sets with no duplicate: the same length and every `a` entry in `b` (and `b` has no duplicate,
    ///      `_requirePinShape`).
    function _sameSet(address[] memory a, address[] memory b) internal pure returns (bool) {
        if (a.length != b.length) return false;
        for (uint256 i; i < a.length; ++i) {
            bool found;
            for (uint256 j; j < b.length; ++j) {
                if (a[i] == b[j]) found = true;
            }
            if (!found) return false;
            for (uint256 k; k < i; ++k) {
                if (a[k] == a[i]) return false;
            }
        }
        return true;
    }

    /// @notice Round 10 (offline, every entry point through `_requireNonNull`): a pin that applies (`_pinApplies`) names
    ///         the owner-ruled Safe, a canonical v1.4.1 singleton, distinct owners with a threshold in [2, owners], a
    ///         zero or canonical v1.4.1 handler, and distinct modules (none zero or the sentinel) with one non-zero,
    ///         non-empty-code hash each. No pin, or an inert one: nothing to check (every fresh-Safe check applies).
    function _requirePinShape(Portal9Cfg memory c) internal pure {
        if (!_pinApplies(c)) return;
        require(c.pinSafe == ArcK.PINNED_OPS_SAFE, PIN_NOT_RULED);
        bool ok = _strEq(c.pinVersion, SAFE_DEPLOY_VERSION) && _isSingletonOf(c.pinSingleton, SAFE_DEPLOY_VERSION);
        ok = ok && c.pinOwners.length != 0 && c.pinThreshold >= MIN_SAFE_THRESHOLD
            && c.pinThreshold <= c.pinOwners.length && _sameSet(c.pinOwners, c.pinOwners);
        for (uint256 i; i < c.pinOwners.length; ++i) {
            ok = ok && c.pinOwners[i] != address(0);
        }
        bool handlerOk = c.pinFallbackHandler == address(0);
        (address[] memory ha, string[] memory hv,) = ArcK.safeFallbackHandlers();
        for (uint256 i; i < ha.length; ++i) {
            if (c.pinFallbackHandler == ha[i] && _strEq(hv[i], SAFE_DEPLOY_VERSION)) handlerOk = true;
        }
        ok = ok && handlerOk && c.pinModuleCodeHashes.length == c.pinModules.length
            && _sameSet(c.pinModules, c.pinModules);
        ok = ok && _keyChecksShaped(c);
        for (uint256 i; i < c.pinModules.length && ok; ++i) {
            ok = c.pinModules[i] != address(0) && c.pinModules[i] != SAFE_MODULES_SENTINEL
                && c.pinModuleCodeHashes[i] != bytes32(0) && c.pinModuleCodeHashes[i] != keccak256("");
            if (ok && c.pinKeyGetters.length != 0) {
                // a key check: a getter and a non-zero denied key; none: getter "", denied key zero, off getter ""
                ok = bytes(c.pinKeyGetters[i]).length != 0
                    ? c.pinDeniedKeys[i] != address(0)
                    : c.pinDeniedKeys[i] == address(0) && bytes(c.pinOffGetters[i]).length == 0;
            }
        }
        require(ok, PIN_BAD_SHAPE);
    }

    /// @notice Round 10 (live): the pinned Safe's owners exactly the pin's (as a set), its threshold, its singleton (slot
    ///         0) and its fallback handler exactly the pin's. "" when they hold, or with no pin. Its modules are check 3,
    ///         its nonce check 14, its guard and module guard checks 4 and 7, unchanged.
    function _safePinProblem(Portal9Cfg memory c) internal view returns (string memory) {
        if (!_pinApplies(c)) return "";
        (bool s, bytes memory r) = c.safe.staticcall(abi.encodeCall(ISafe141.getOwners, ()));
        address[] memory owners;
        if (s && r.length >= 64) owners = abi.decode(r, (address[]));
        if (owners.length == 0 || !_sameSet(owners, c.pinOwners)) return PIN_OWNERS_WHY;
        (s, r) = c.safe.staticcall(abi.encodeCall(ISafe141.getThreshold, ()));
        if (!s || r.length != 32 || abi.decode(r, (uint256)) != c.pinThreshold) return PIN_THRESHOLD_WHY;
        if (address(uint160(uint256(vm.load(c.safe, bytes32(0))))) != c.pinSingleton) return PIN_SINGLETON_WHY;
        if (address(uint160(uint256(vm.load(c.safe, SAFE_FALLBACK_HANDLER_SLOT)))) != c.pinFallbackHandler) {
            return PIN_HANDLER_WHY;
        }
        return "";
    }

    /// @notice IA-R3b Q1: the Safe versions the gate admits, compiled in (a config cannot widen it). Round 8 (T2): the
    ///         versions the config's safeChecks rows may name and checks 0-14 read; the deploy's own Safe must also be
    ///         `SAFE_DEPLOY_VERSION` (check 15).
    function _safeVersionAdmitted(string memory v) internal pure returns (bool) {
        return _strEq(v, SAFE_V141) || _strEq(v, SAFE_V150);
    }

    /// @notice Round 8 (T2): the canonical SafeProxy runtime code hash of version `v` (`_safeCanon`, compiled in; never
    ///         the config's), or zero if it lists none.
    function _canonProxyCodeHash(string memory v) internal view returns (bytes32 h) {
        Portal9SafeCanon memory k = _safeCanon();
        for (uint256 i; i < k.proxyVersions.length; ++i) {
            if (_strEq(k.proxyVersions[i], v)) h = k.proxyCodeHashes[i];
        }
    }

    function _strEq(string memory a, string memory b) internal pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }

    /// @notice IA3-005 (v2.24 §0.16; §7, §10 step 1, GOV-04) and IA-R3b: every Safe check, fail closed. A view that
    ///         reverts or answers malformed data FAILS its check (nothing is skipped). The checker logs each; the gate
    ///         reverts on the first that fails, with its message. The proxy's version is the one the config records for
    ///         its singleton (slot 0); the checks that depend on the version (the fallback handler) fail while it is not
    ///         established. Code hashes are `extcodehash` of the live address (IA-R3c 1): an address whose code was
    ///         replaced, or that has none, fails. Check 13 (IA-F3, V-A-02) is the Safe's OWN code: without it, every
    ///         other check is satisfiable by a contract that is not a Safe. Check 14 (IA-F3b) is its `nonce()` against
    ///         `_expectedSafeNonce()`: storage written by a delegatecall is invisible to checks 0-13, so the creation
    ///         transaction is verified off chain, and the nonce shows that only the expected Safe transactions ran after it.
    ///         Check 15 (round 8 T2) is the deploy's version: v1.4.1 on all three readings (its singleton's config
    ///         version, its `VERSION()`, its own code the canonical v1.4.1 SafeProxy runtime). A v1.5.0 Safe that passes
    ///         checks 0-14 is refused here alone, with the reason (v1.4.1's MultiSendCallOnly).
    function _safeChecks(Portal9Cfg memory c)
        internal
        view
        returns (bool[N_SAFE_CHECKS] memory ok, string[N_SAFE_CHECKS] memory what)
    {
        what[0] = "Portal9: the Safe's getOwners() fails or lists no owner - not a Safe (IA3-005)";
        what[1] = "Portal9: the deploy key is an owner of the Safe (10 step 1)";
        what[2] = "Portal9: the Safe's threshold is below 2 (7, IA3-005)";
        what[3] = "Portal9: the Safe has a module enabled, or getModulesPaginated() fails (7, IA3-005)";
        what[4] = "Portal9: the Safe has a guard set (IA3-005)";
        what[5] = "Portal9: the Safe proxy's singleton (slot 0) is not a config safeChecks.singletons entry (IA3-005)";
        what[6] = "Portal9: the Safe's VERSION() is not its singleton's config version, or not 1.4.1 / 1.5.0 (IA-R3b)";
        what[7] = "Portal9: the Safe has a module guard set (v1.5.0's slot, checked on every version; IA-R3c)";
        what[8] =
            "Portal9: the Safe's fallback handler is neither zero nor its version's config fallbackHandlers entry (IA-R3b)";
        what[9] = "Portal9: the pauser is an owner of the Safe (7, IA-R3b)";
        what[10] = "Portal9: the Safe's singleton's code hash is not its config singletonCodeHashes entry (IA-R3c)";
        what[11] =
            "Portal9: the Safe's fallback handler's code hash is not its config fallbackHandlerCodeHashes entry (IA-R3c)";
        what[12] =
            "Portal9: a config hotKeys entry, the canaryTrader, the keeper or the buybackWallet is an owner of the Safe (7, IA-R3c, PH-6)";
        what[13] =
            "Portal9: the Safe's own code is not the config proxyCodeHashes entry of its singleton's version - not a SafeProxy (V-A-02)";
        what[14] =
            "Portal9: the Safe's nonce() is not the expected number of executed Safe transactions (0 at stages A and B; PORTAL9_SAFE_NONCE for the checker and the canary) (IA-F3b)";
        what[15] = string.concat(
            "Portal9: the Safe is not v1.4.1 (its singleton's config version, VERSION() and SafeProxy code): ",
            SAFE_DEPLOY_VERSION_WHY
        );
        if (_pinApplies(c)) {
            // Round 10 (owner ruling 2026-11-09): the pinned Safe's own refusals name the pin.
            if (c.pinModules.length != 0) what[3] = PIN_MODULES_WHY;
            what[12] = PIN_HOT_OWNER_WHY;
            what[14] = PIN_NONCE_WHY;
        }

        (bool s, bytes memory r) = c.safe.staticcall(abi.encodeCall(ISafe141.getOwners, ()));
        address[] memory owners;
        if (s && r.length >= 64) owners = abi.decode(r, (address[]));
        // Round 10: buybackWallet may own the owner-ruled Safe only (`_buybackOwnerExempt`: pinned, listed by the pin,
        // and the live owners exactly the pin's). Never another Safe, never another operational key.
        bool buybackExempt = _buybackOwnerExempt(c, owners);
        ok[0] = owners.length > 0;
        ok[1] = ok[0];
        ok[9] = ok[0]; // IA-R3b Q3 (IA3-006's list, now the gate's too): the pauser is a separate key (§7)
        ok[12] = ok[0]; // IA-R3c 3: no operational signer (canary trader, keeper or crank key, desk ops) is an owner
        for (uint256 i; i < owners.length; ++i) {
            if (owners[i] == c.deployer) ok[1] = false;
            if (owners[i] == c.pauser) ok[9] = false;
            for (uint256 j; j < c.hotKeys.length; ++j) {
                if (owners[i] == c.hotKeys[j]) ok[12] = false;
            }
            // IA-R3d 1: hotKeys ∪ {canaryTrader, keeper}, each when non-null (null still refuses only at the canary).
            if (c.canaryTrader != address(0) && owners[i] == c.canaryTrader) ok[12] = false;
            if (c.keeper != address(0) && owners[i] == c.keeper) ok[12] = false;
            // PH-6 (pre-handoff review 2026-10-06 (h)): buybackWallet is the hot ARGUS dev wallet (R-FR-3, spec §7: the
            // hot EOA is not an owner); runbook §1 row 2 listed this as checked, and nothing checked it.
            if (c.buybackWallet != address(0) && owners[i] == c.buybackWallet && !buybackExempt) ok[12] = false;
        }

        (s, r) = c.safe.staticcall(abi.encodeCall(ISafe141.getThreshold, ()));
        ok[2] = s && r.length == 32 && abi.decode(r, (uint256)) >= MIN_SAFE_THRESHOLD;

        // Page size 1 from the sentinel: an empty page means no module at all.
        (s, r) = c.safe.staticcall(abi.encodeCall(ISafe141.getModulesPaginated, (SAFE_MODULES_SENTINEL, 1)));
        if (s && r.length >= 96) {
            (address[] memory modules,) = abi.decode(r, (address[], address));
            ok[3] = modules.length == 0;
        }
        // Round 10: the pinned Safe's modules are exactly the pin's, in order, each with its code hash. An EMPTY pinned
        // set keeps the check above as it is (no module at all, as for a fresh Safe).
        if (_pinApplies(c) && c.pinModules.length != 0) ok[3] = _pinnedModulesOk(c);

        ok[4] = vm.load(c.safe, SAFE_GUARD_SLOT) == bytes32(0);

        address singleton = address(uint160(uint256(vm.load(c.safe, bytes32(0)))));
        string memory version; // the config's version for the proxy's singleton ("" if it lists none)
        for (uint256 i; i < c.safeSingletons.length; ++i) {
            if (singleton != address(0) && singleton == c.safeSingletons[i]) {
                ok[5] = true;
                if (i < c.safeSingletonVersions.length) version = c.safeSingletonVersions[i];
                // IA-R3c 1: the singleton runs the code the config recorded (measure.py: = safe-deployments).
                ok[10] = i < c.safeSingletonCodeHashes.length && singleton.codehash == c.safeSingletonCodeHashes[i];
            }
        }

        // IA-F3 (V-A-02): the address runs exactly the SafeProxy runtime of its singleton's version (measure.py: read on
        // Arc from proxies that version's canonical SafeProxyFactory created). No listed singleton: no version, fails.
        if (ok[5] && _safeVersionAdmitted(version)) {
            for (uint256 i; i < c.safeProxyVersions.length && i < c.safeProxyCodeHashes.length; ++i) {
                if (_strEq(c.safeProxyVersions[i], version) && c.safe.codehash == c.safeProxyCodeHashes[i]) {
                    ok[13] = true;
                }
            }
        }

        (s, r) = c.safe.staticcall(abi.encodeCall(ISafe141.VERSION, ()));
        if (s && r.length >= 64 && ok[5] && _safeVersionAdmitted(version)) {
            ok[6] = _strEq(abi.decode(r, (string)), version);
        }

        // Round 8 (T2): the deploy takes a v1.4.1 Safe only. Its singleton's config version is v1.4.1, its VERSION()
        // answered that (check 6), and its own code is the canonical v1.4.1 SafeProxy (compiled in, not the config's).
        bytes32 deployProxy = _canonProxyCodeHash(SAFE_DEPLOY_VERSION);
        ok[15] = ok[6] && _strEq(version, SAFE_DEPLOY_VERSION) && deployProxy != bytes32(0)
            && c.safe.codehash == deployProxy;

        // IA-F3b: nothing but the expected Safe transactions ran since the (off-chain verified) creation.
        (s, r) = c.safe.staticcall(abi.encodeCall(ISafe141.nonce, ()));
        ok[14] = s && r.length == 32 && abi.decode(r, (uint256)) == _expectedSafeNonceOf(c);

        // v1.5.0's ModuleManager adds a module guard. IA-R3c 2: its slot must be empty on every version (v1.4.1 never
        // reads it, so a value there is inert today; empty costs a real Safe nothing).
        ok[7] = vm.load(c.safe, SAFE_MODULE_GUARD_SLOT) == bytes32(0);

        // IA-R3b Q2: no fallback handler, or the CompatibilityFallbackHandler of the Safe's own version; IA-R3c 1: a
        // non-zero one runs the code the config recorded for it.
        if (ok[6]) {
            address handler = address(uint160(uint256(vm.load(c.safe, SAFE_FALLBACK_HANDLER_SLOT))));
            ok[8] = handler == address(0);
            ok[11] = ok[8];
            for (uint256 i; i < c.safeFallbackHandlers.length && i < c.safeFallbackHandlerVersions.length; ++i) {
                if (handler == c.safeFallbackHandlers[i] && _strEq(c.safeFallbackHandlerVersions[i], version)) {
                    ok[8] = true;
                    ok[11] = i < c.safeFallbackHandlerCodeHashes.length
                        && handler.codehash == c.safeFallbackHandlerCodeHashes[i];
                }
            }
        }
    }

    function _requireSafe(Portal9Cfg memory c) internal view {
        (bool[N_SAFE_CHECKS] memory ok, string[N_SAFE_CHECKS] memory what) = _safeChecks(c);
        for (uint256 i; i < N_SAFE_CHECKS; ++i) {
            require(ok[i], what[i]);
        }
        // Round 10: the pinned Safe's owners, threshold, singleton and handler, exactly ("" with no pin).
        string memory pin = _safePinProblem(c);
        require(bytes(pin).length == 0, pin);
    }

    /// @notice The offline half (prediction touches no chain): every required address is non-null.
    function _requireNonNull(Portal9Cfg memory c) internal pure {
        _nonNull(c.safe, "safe");
        // IA-F3b Q1 (IA-M2): wherever the Safe is set, its creation transaction is recorded, at every entry point (both
        // stages, their predictions, the bundles, the checkers, the canary). Forge cannot fetch it; safe_creation.py
        // verifies it (runbook §5.3 step 4). This makes a forgotten hash a refusal, not a runbook slip.
        require(c.safeCreationTx != bytes32(0), SAFE_CREATION_TX_NULL);
        _nonNull(c.pauser, "pauser");
        _nonNull(c.deployer, "deployer");
        _nonNull(c.buybackWallet, "buybackWallet");
        _nonNull(c.teamWallet, "teamWallet");
        _nonNull(c.create2Deployer, "create2Deployer");
        _nonNull(c.poolManager, "poolManager");
        _nonNull(c.positionManager, "positionManager");
        _nonNull(c.universalRouter, "universalRouter");
        _nonNull(c.argusFeeOnTransferException, "argusFeeOnTransferException");
        _nonNull(c.usdc, "deploy.usdc");
        require(c.deployer != c.safe && c.pauser != c.safe, "Portal9: deployer / pauser must not be the Safe");
        _requirePinShape(c); // round 10: a pin is the owner-ruled Safe's, well formed (no pin: nothing)
        // Tooling D1 DEPLOY-5..8 (M 2026-10-08): the Portal 8 treasury Safe is never Portal 9's team or buyback wallet.
        require(
            c.teamWallet != ArcK.PORTAL8_TREASURY_SAFE && c.buybackWallet != ArcK.PORTAL8_TREASURY_SAFE,
            "Portal9: teamWallet / buybackWallet is the Portal 8 treasury Safe 0x1D79...767f (Tooling D1 DEPLOY-5..8)"
        );
        require(c.safeSingletons.length > 0, "Portal9: config safeChecks.singletons is empty (IA3-005)");
        require(
            c.safeSingletonVersions.length == c.safeSingletons.length,
            "Portal9: config safeChecks.singletonVersions does not give one version per singleton (IA-R3b)"
        );
        for (uint256 i; i < c.safeSingletonVersions.length; ++i) {
            require(
                _safeVersionAdmitted(c.safeSingletonVersions[i]),
                "Portal9: config safeChecks.singletonVersions lists a version other than 1.4.1 / 1.5.0 (IA-R3b)"
            );
        }
        require(
            c.safeFallbackHandlerVersions.length == c.safeFallbackHandlers.length,
            "Portal9: config safeChecks.fallbackHandlerVersions does not give one version per handler (IA-R3b)"
        );
        for (uint256 i; i < c.safeFallbackHandlers.length; ++i) {
            require(
                c.safeFallbackHandlers[i] != address(0) && _safeVersionAdmitted(c.safeFallbackHandlerVersions[i]),
                "Portal9: config safeChecks.fallbackHandlers lists a null handler or a version other than 1.4.1 / 1.5.0 (IA-R3b)"
            );
        }
        // IA-R3c 1: one recorded code hash per singleton and per handler, none zero.
        require(
            c.safeSingletonCodeHashes.length == c.safeSingletons.length
                && c.safeFallbackHandlerCodeHashes.length == c.safeFallbackHandlers.length,
            "Portal9: config safeChecks.singletonCodeHashes / fallbackHandlerCodeHashes does not give one hash per entry (IA-R3c)"
        );
        for (uint256 i; i < c.safeSingletonCodeHashes.length; ++i) {
            require(
                c.safeSingletonCodeHashes[i] != bytes32(0), "Portal9: config safeChecks lists a zero code hash (IA-R3c)"
            );
        }
        for (uint256 i; i < c.safeFallbackHandlerCodeHashes.length; ++i) {
            require(
                c.safeFallbackHandlerCodeHashes[i] != bytes32(0),
                "Portal9: config safeChecks lists a zero code hash (IA-R3c)"
            );
        }
        // IA-F3 (V-A-02): one non-zero SafeProxy code hash per entry, each for an admitted version.
        require(
            c.safeProxyVersions.length > 0 && c.safeProxyCodeHashes.length == c.safeProxyVersions.length,
            "Portal9: config safeChecks.proxyVersions / proxyCodeHashes is empty or does not give one hash per version (V-A-02)"
        );
        for (uint256 i; i < c.safeProxyVersions.length; ++i) {
            require(
                _safeVersionAdmitted(c.safeProxyVersions[i]) && c.safeProxyCodeHashes[i] != bytes32(0),
                "Portal9: config safeChecks.proxyVersions lists a version other than 1.4.1 / 1.5.0, or a zero proxy code hash (V-A-02)"
            );
        }
        // IA-R3c 3: a hot key is a real operational EOA, never null and never the Safe.
        for (uint256 i; i < c.hotKeys.length; ++i) {
            require(
                c.hotKeys[i] != address(0) && c.hotKeys[i] != c.safe,
                "Portal9: config addresses.hotKeys lists a null address or the Safe (IA-R3c)"
            );
        }
    }

    /// @notice v2.22 R17c Q5: the canary (its scripts and its Safe bundles) also needs the canary trader and the keeper.
    ///         Null refuses, as for every other address; the deploy stages and bundles 1 and 2 do not need them.
    function _requireCanaryReady(Portal9Cfg memory c) internal pure {
        _nonNull(c.canaryTrader, "canaryTrader");
        _nonNull(c.keeper, "keeper");
        require(c.canaryTrader != c.safe && c.keeper != c.safe, "Portal9: canaryTrader / keeper must not be the Safe");
    }

    function _nonNull(address a, string memory name) internal pure {
        require(a != address(0), string.concat("Portal9: config address ", name, " is null - fill it before running"));
    }

    function _hasCode(address a, string memory name) internal view {
        require(a.code.length > 0, string.concat("Portal9: config address ", name, " has no code on this chain"));
    }

    function _salt(Portal9Cfg memory c, string memory name) internal pure returns (bytes32) {
        return vm.parseJsonBytes32(c.json, string.concat(".deploy.salts.", name));
    }

    // ================================================================ CREATE2 (§10 step 2)
    function _c2Address(address create2, bytes32 salt, bytes memory initCode) internal pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), create2, salt, keccak256(initCode))))));
    }

    /// @dev `create2Deployer(salt ‖ initcode)` (the 0x4e59 convention, raw 20-byte return). Asserts the address equals
    ///      the prediction. Already deployed at the prediction (a re-run after a partial broadcast): skipped.
    function _c2Deploy(address create2, bytes32 salt, bytes memory initCode, address expected, string memory name)
        internal
        returns (uint256 gasUsed)
    {
        if (expected.code.length > 0) {
            console2.log("  already deployed, skipped:", name, expected);
            return 0;
        }
        uint256 g = gasleft();
        (bool ok, bytes memory ret) = _send(create2, abi.encodePacked(salt, initCode)); // DEPLOY-10: explicit gas
        gasUsed = g - gasleft();
        require(ok && ret.length == 20, string.concat("Portal9: CREATE2 deploy failed: ", name));
        // forge-lint: disable-next-line(unsafe-typecast)
        address a = address(bytes20(ret)); // exactly 20 bytes, checked above
        require(a == expected, string.concat("Portal9: deployed address != prediction: ", name));
        require(a.code.length > 0, string.concat("Portal9: no code after deploy: ", name));
    }

    // ================================================================ stage A: the line (§10 step 3, items 1-11a)
    /// @notice Names, init codes (creation code ‖ constructor args), constructor args and predicted addresses, in
    ///         §10 step 3's order. Dependent constructor arguments use the earlier predictions.
    function _lineSpec(Portal9Cfg memory c)
        internal
        pure
        returns (
            string[N_LINE] memory names,
            bytes[N_LINE] memory args,
            bytes[N_LINE] memory codes,
            Portal9Line memory l
        )
    {
        names = [
            "LineControl",
            "QuoteRegistry",
            "FeeRouter",
            "VestingVault",
            "LaneExecutor",
            "IdentityClaims",
            "CreatorRegistry",
            "TakeoverDesk",
            "TokenFactory",
            "PartsFactory",
            "HookFactory",
            "UniV3TwapReader",
            "AeroLiteTwapReader",
            "UniV4SpotReader",
            "BasketFactory",
            "Zap",
            "LaunchMath"
        ];
        address[N_LINE] memory a;
        bytes[N_LINE] memory cc;
        cc[0] = type(ArgusV6LineControl).creationCode;
        args[0] = abi.encode(c.safe, c.pauser);
        cc[1] = type(ArgusV6QuoteRegistry).creationCode;
        args[1] = abi.encode(c.safe, c.argusFeeOnTransferException);
        cc[2] = type(ArgusV6FeeRouter).creationCode;
        args[2] = abi.encode(c.safe, IPoolManager(c.poolManager), c.buybackWallet, c.teamWallet);
        // V5 (design E15): the sweeper is the Safe, immutable; the vault takes no Portal address (§C.11).
        cc[3] = type(ArgusV6VestingVault).creationCode;
        args[3] = abi.encode(c.safe);
        cc[4] = type(ArgusV6LaneExecutor).creationCode;
        args[4] = abi.encode(IPoolManager(c.poolManager), IPositionManager(c.positionManager), c.deployer);
        cc[5] = type(ArgusV6IdentityClaims).creationCode;
        args[5] = abi.encode(c.safe, c.deployer, IPoolManager(c.poolManager));
        cc[6] = type(ArgusV6CreatorRegistry).creationCode;
        args[6] = abi.encode(c.safe, c.deployer);
        for (uint256 i; i < 7; ++i) {
            codes[i] = bytes.concat(cc[i], args[i]);
            a[i] = _c2Address(c.create2Deployer, _salt(c, names[i]), codes[i]);
        }
        cc[7] = type(ArgusV6TakeoverDesk).creationCode;
        args[7] = abi.encode(c.safe, c.deployer, c.usdc, a[6], a[2]); // registry = CreatorRegistry, router = FeeRouter
        cc[8] = type(ArgusV6TokenFactory).creationCode;
        args[8] = abi.encode(c.deployer);
        cc[9] = type(ArgusV6PartsFactory).creationCode;
        args[9] = abi.encode(c.deployer, c.poolManager, c.positionManager, a[4]); // the lane executor
        cc[10] = type(ArgusV6HookFactory).creationCode;
        args[10] = abi.encode(c.deployer);
        cc[11] = type(ArgusV6UniV3TwapReader).creationCode;
        cc[12] = type(ArgusV6AeroLiteTwapReader).creationCode;
        cc[13] = type(ArgusV6UniV4SpotReader).creationCode;
        cc[14] = type(ArgusV6BasketFactory).creationCode;
        args[14] = abi.encode(c.safe, IArgusV6QuoteRegistry(a[1]));
        for (uint256 i = 7; i < 15; ++i) {
            codes[i] = bytes.concat(cc[i], args[i]);
            a[i] = _c2Address(c.create2Deployer, _salt(c, names[i]), codes[i]);
        }
        cc[15] = type(ArgusV6Zap).creationCode;
        args[15] = abi.encode(c.safe, IPoolManager(c.poolManager), IArgusV6BasketFactory(a[14]));
        cc[16] = type(ArgusV6LaunchMath).creationCode; // no constructor, no links: the plain build's bytecode
        for (uint256 i = 15; i < N_LINE; ++i) {
            codes[i] = bytes.concat(cc[i], args[i]);
            a[i] = _c2Address(c.create2Deployer, _salt(c, names[i]), codes[i]);
        }
        l = Portal9Line({
            lineControl: a[0],
            quoteRegistry: a[1],
            feeRouter: a[2],
            vestingVault: a[3],
            laneExecutor: a[4],
            identityClaims: a[5],
            creatorRegistry: a[6],
            takeoverDesk: a[7],
            tokenFactory: a[8],
            partsFactory: a[9],
            hookFactory: a[10],
            v3Reader: a[11],
            aeroReader: a[12],
            v4Reader: a[13],
            basketFactory: a[14],
            zap: a[15],
            launchMath: a[16]
        });
    }

    function _lineAt(Portal9Line memory l, uint256 i) internal pure returns (address) {
        address[N_LINE] memory a = [
            l.lineControl,
            l.quoteRegistry,
            l.feeRouter,
            l.vestingVault,
            l.laneExecutor,
            l.identityClaims,
            l.creatorRegistry,
            l.takeoverDesk,
            l.tokenFactory,
            l.partsFactory,
            l.hookFactory,
            l.v3Reader,
            l.aeroReader,
            l.v4Reader,
            l.basketFactory,
            l.zap,
            l.launchMath
        ];
        return a[i];
    }

    /// @notice Stage A: the 17 CREATE2 deploys, in order, each asserted equal to its prediction. Returns the line and
    ///         the gas of each deploy (0 if it was already there).
    function _deployLine(Portal9Cfg memory c) internal returns (Portal9Line memory l, uint256[N_LINE] memory gasUsed) {
        string[N_LINE] memory names;
        bytes[N_LINE] memory codes;
        (names,, codes, l) = _lineSpec(c);
        for (uint256 i; i < N_LINE; ++i) {
            gasUsed[i] = _c2Deploy(c.create2Deployer, _salt(c, names[i]), codes[i], _lineAt(l, i), names[i]);
            console2.log(string.concat("  ", vm.toString(i + 1), ". ", names[i]), _lineAt(l, i), gasUsed[i]);
        }
    }

    // ================================================================ predicted-addresses file
    /// @notice The line as written by `tools/portal9-deploy` from stage A's prediction (the Portal is in `.portal`).
    function _readLine(string memory json) internal pure returns (Portal9Line memory l) {
        l.lineControl = _addr(json, ".line.LineControl");
        l.quoteRegistry = _addr(json, ".line.QuoteRegistry");
        l.feeRouter = _addr(json, ".line.FeeRouter");
        l.vestingVault = _addr(json, ".line.VestingVault");
        l.laneExecutor = _addr(json, ".line.LaneExecutor");
        l.identityClaims = _addr(json, ".line.IdentityClaims");
        l.creatorRegistry = _addr(json, ".line.CreatorRegistry");
        l.takeoverDesk = _addr(json, ".line.TakeoverDesk");
        l.tokenFactory = _addr(json, ".line.TokenFactory");
        l.partsFactory = _addr(json, ".line.PartsFactory");
        l.hookFactory = _addr(json, ".line.HookFactory");
        l.v3Reader = _addr(json, ".line.UniV3TwapReader");
        l.aeroReader = _addr(json, ".line.AeroLiteTwapReader");
        l.v4Reader = _addr(json, ".line.UniV4SpotReader");
        l.basketFactory = _addr(json, ".line.BasketFactory");
        l.zap = _addr(json, ".line.Zap");
        l.launchMath = _addr(json, ".line.LaunchMath");
    }

    /// @notice The predicted file must belong to this config: same chain, deployer and Safe. (V5: the vault is a line
    ///         contract, re-predicted with the rest; a predicted file that still names the old `lockVault` input is
    ///         from before V5 and is refused.)
    function _requirePredictedMatches(Portal9Cfg memory c, string memory pj) internal view {
        require(vm.parseJsonUint(pj, ".chainId") == c.chainId, "Portal9: predicted file is for another chain");
        require(_addr(pj, ".deployer") == c.deployer, "Portal9: predicted file is for another deployer");
        require(_addr(pj, ".safe") == c.safe, "Portal9: predicted file is for another Safe");
        require(
            !vm.keyExistsJson(pj, ".lockVault"),
            "Portal9: the predicted file names a lockVault input: it predates Vesting vault V5 (re-run predict)"
        );
    }

    /// @notice A line JSON object for the predicted file: name -> address, plus each contract's constructor args (the
    ///         Etherscan input, R17 step 3e).
    function _lineJson(Portal9Cfg memory c) internal returns (string memory out) {
        (string[N_LINE] memory names, bytes[N_LINE] memory args,, Portal9Line memory l) = _lineSpec(c);
        string memory lineObj;
        string memory argsObj;
        for (uint256 i; i < N_LINE; ++i) {
            lineObj = vm.serializeAddress("p9line", names[i], _lineAt(l, i));
            argsObj = vm.serializeBytes("p9args", names[i], args[i]);
        }
        vm.serializeUint("p9pred", "chainId", c.chainId);
        vm.serializeAddress("p9pred", "create2Deployer", c.create2Deployer);
        vm.serializeAddress("p9pred", "deployer", c.deployer);
        vm.serializeAddress("p9pred", "safe", c.safe);
        vm.serializeString("p9pred", "line", lineObj);
        out = vm.serializeString("p9pred", "constructorArgs", argsObj);
    }
}
