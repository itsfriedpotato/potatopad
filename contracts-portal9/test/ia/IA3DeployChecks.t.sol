// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {Portal9DeployBase, Portal9Cfg, Portal9Line, Portal9SafeCanon} from "../../script/Portal9DeployBase.sol";
import {Portal9ArcConstants as ArcK} from "../../script/Portal9ArcConstants.sol";
import {ArgusV6VestingVault} from "../../src/ArgusV6VestingVault.sol";
import {DeployPortal9Line, PredictPortal9Line} from "../../script/DeployPortal9Line.s.sol";
import {DeployPortal9Portal, PredictPortal9Portal} from "../../script/DeployPortal9Portal.s.sol";
import {Portal9SafeBundle} from "../../script/Portal9SafeBundle.s.sol";
import {CheckPortal9} from "../../script/CheckPortal9.s.sol";
import {CheckPortal9Portal} from "../../script/CheckPortal9Portal.s.sol";
import {
    CanaryPortal9SafeBundles,
    CanaryPortal9Trade,
    CanaryPortal9Status,
    CanaryPortal9Crank,
    CanaryPortal9Claim
} from "../../script/CanaryPortal9.s.sol";

/// @notice Exposes the deploy scripts' fail-closed gate (`_requireReady`, v2.18 Q6; IA3-005) and its Safe checks.
contract IA3DeployHarness is Portal9DeployBase {
    /// @dev TEST-ONLY (Tooling D1 I6): this suite's Safes are created in-process, so the RPC has no creation receipt
    ///      for them; ToolingD1GateFork tests the creation check itself. No script overrides it.
    function _verifySafeCreation(Portal9Cfg memory) internal view override {}

    /// @dev IA-F3b: the `nonce()` check 14 expects; 0 (the stages') unless a test sets it.
    uint256 public expectedSafeNonce;

    function setExpectedSafeNonce(uint256 n) external {
        expectedSafeNonce = n;
    }

    function _expectedSafeNonce() internal view override returns (uint256) {
        return expectedSafeNonce;
    }

    function requireReady(Portal9Cfg memory c) external view {
        _requireReady(c);
    }

    /// @dev (j) r2 verify: the bundle's predicted-line check.
    function requireLineIsPredicted(Portal9Cfg memory c, Portal9Line memory l) external pure {
        _requireLineIsPredicted(c, l);
    }

    function lineSpec(Portal9Cfg memory c) external pure returns (Portal9Line memory l) {
        (,,, l) = _lineSpec(c);
    }

    /// @dev (j) review round 2: the measured values the Safe bundles send.
    function requireMeasuredPins(Portal9Cfg memory c) external view {
        _requireMeasuredPins(c);
    }

    /// @dev (j): the Arc pins alone (chain id, infrastructure addresses, canonical safeChecks rows).
    function requireArcPins(Portal9Cfg memory c) external view {
        _requireArcPins(c);
    }

    /// @dev (j): the canonical safeChecks rows `_requireCanonicalSafeRows` admits. Default: the offline stand-in
    ///      singletons and handlers the tests' configs list (so every Safe check runs over them), with Arc's real proxy
    ///      rows (the tests etch Arc's real SafeProxy runtimes). `useArcCanon(true)`: the production rows, unchanged.
    bool public arcCanon;
    address[2] internal standInSingletons;
    address[2] internal standInHandlers;
    bytes32[4] internal standInHashes; // singleton 1.4.1, singleton 1.5.0, handler 1.4.1, handler 1.5.0

    function setStandIns(address[2] memory singletons, address[2] memory handlers, bytes32[4] memory hashes) external {
        (standInSingletons, standInHandlers, standInHashes) = (singletons, handlers, hashes);
    }

    function useArcCanon(bool b) external {
        arcCanon = b;
    }

    function _safeCanon() internal view override returns (Portal9SafeCanon memory k) {
        k = super._safeCanon();
        if (arcCanon) return k;
        k.singletons = new address[](2);
        k.singletonVersions = new string[](2);
        k.singletonCodeHashes = new bytes32[](2);
        k.handlers = new address[](2);
        k.handlerVersions = new string[](2);
        k.handlerCodeHashes = new bytes32[](2);
        for (uint256 i; i < 2; ++i) {
            string memory v = i == 0 ? "1.4.1" : "1.5.0";
            (k.singletons[i], k.singletonVersions[i], k.singletonCodeHashes[i]) =
                (standInSingletons[i], v, standInHashes[i]);
            (k.handlers[i], k.handlerVersions[i], k.handlerCodeHashes[i]) = (standInHandlers[i], v, standInHashes[2 + i]);
        }
    }

    function requireNonNull(Portal9Cfg memory c) external pure {
        _requireNonNull(c);
    }

    /// @dev IA-M2: the loader's `addresses.safeCreationTx` decoder.
    function hash(string memory json, string memory key) external pure returns (bytes32) {
        return _hash(json, key);
    }

    /// @dev Round 8 (T2): the creation rule over given logs (`_verifySafeCreation` reads them from the RPC; this suite is
    ///      offline, so only the refusals that come before any code comparison are testable here).
    function safeCreationProblem(address safe, bytes32 bh, Vm.EthGetLogs[] memory f, Vm.EthGetLogs[] memory s)
        external
        view
        returns (string memory)
    {
        return _safeCreationProblem(safe, bh, f, s);
    }

    /// @dev PH-3: the loader's address decoder.
    function addr(string memory json, string memory key) external pure returns (address) {
        return _addr(json, key);
    }

    function load(string memory path) external view returns (Portal9Cfg memory) {
        return _loadConfig(path);
    }

    /// @dev Vesting vault V5: the predicted file's ownership check.
    function requirePredictedMatches(Portal9Cfg memory c, string memory pj) external view {
        _requirePredictedMatches(c, pj);
    }

    /// @dev Dynamic arrays, so the tests do not hard-code N_SAFE_CHECKS.
    function safeChecks(Portal9Cfg memory c) external view returns (bool[] memory ok, string[] memory what) {
        (bool[N_SAFE_CHECKS] memory o, string[N_SAFE_CHECKS] memory w) = _safeChecks(c);
        ok = new bool[](N_SAFE_CHECKS);
        what = new string[](N_SAFE_CHECKS);
        for (uint256 i; i < N_SAFE_CHECKS; ++i) {
            (ok[i], what[i]) = (o[i], w[i]);
        }
    }
}

/// @notice IA-F3b: the gate's DEFAULT expected nonce (`PORTAL9_SAFE_NONCE`, the checker's and the canary's).
contract IA3bEnvNonceHarness is Portal9DeployBase {
    /// @dev TEST-ONLY (Tooling D1 I6): this suite's Safes are created in-process, so the RPC has no creation receipt
    ///      for them; ToolingD1GateFork tests the creation check itself. No script overrides it.
    function _verifySafeCreation(Portal9Cfg memory) internal view override {}

    function expected() external view returns (uint256) {
        return _expectedSafeNonce();
    }

    function nonceOk(Portal9Cfg memory c) external view returns (bool) {
        (bool[N_SAFE_CHECKS] memory ok,) = _safeChecks(c);
        return ok[14];
    }
}

/// @notice IA-F3b: stage A's and stage B's expected nonce (the production scripts' own override).
contract IA3bStageANonce is DeployPortal9Line {
    /// @dev TEST-ONLY (Tooling D1 I6): this suite's Safes are created in-process, so the RPC has no creation receipt
    ///      for them; ToolingD1GateFork tests the creation check itself. No script overrides it.
    function _verifySafeCreation(Portal9Cfg memory) internal view override {}

    function expected() external pure returns (uint256) {
        return _expectedSafeNonce();
    }
}

contract IA3bStageBNonce is DeployPortal9Portal {
    /// @dev TEST-ONLY (Tooling D1 I6): this suite's Safes are created in-process, so the RPC has no creation receipt
    ///      for them; ToolingD1GateFork tests the creation check itself. No script overrides it.
    function _verifySafeCreation(Portal9Cfg memory) internal view override {}

    function expected() external pure returns (uint256) {
        return _expectedSafeNonce();
    }
}

/// @notice (j): reads the canary trade's compiled-in PERMIT2.
contract IA3CanaryPermit2Probe is CanaryPortal9Trade {
    /// @dev TEST-ONLY (Tooling D1 I6): this suite's Safes are created in-process, so the RPC has no creation receipt
    ///      for them; ToolingD1GateFork tests the creation check itself. No script overrides it.
    function _verifySafeCreation(Portal9Cfg memory) internal view override {}

    function permit2() external pure returns (address) {
        return PERMIT2;
    }

    /// @dev Round 8 (T2): the MultiSendCallOnly the canary's Safe batches use (verify_batch.py reads the same constant).
    function multisend() external pure returns (address) {
        return MULTISEND_CALL_ONLY;
    }
}

/// @notice A contract with code that is not a Safe at all (no `getOwners`).
contract IA3NotASafe {
    function hello() external pure returns (uint256) {
        return 1;
    }
}

/// @notice A Safe-shaped contract that breaks §7 / §10 step 1: one owner, threshold 1, a module enabled (the shape of a
///         reused Safe with an attest module, cf. GOV-04 and Portal 8's O1 module, §14).
contract IA3ModuleSafe {
    address internal immutable owner;
    address internal immutable module;

    constructor(address owner_, address module_) {
        owner = owner_;
        module = module_;
    }

    function getOwners() external view returns (address[] memory o) {
        o = new address[](1);
        o[0] = owner;
    }

    function getThreshold() external pure returns (uint256) {
        return 1;
    }

    function getModulesPaginated(address, uint256) external view returns (address[] memory m, address next) {
        m = new address[](1);
        m[0] = module;
        next = address(0x1);
    }
}

/// @notice IA-F3 (IA-V-A V-A-02): an OFFLINE stand-in SINGLETON. It only ever runs behind the REAL SafeProxy runtime
///         (Arc's v1.4.1 or v1.5.0 proxy code, etched by the test; `_proxy`), as a Safe singleton does: the proxy's
///         slot 0 points at it and every call is delegated, so the state below is the proxy's. It answers the four
///         views the gate reads, each configurable; the guard (and v1.5.0 module-guard) slots are written by the test.
///         The proxy is real; the singleton is a stand-in (the config's `safeChecks` lists it, with its code hash), so
///         these tests prove the gate's logic, not that a real Safe passes. That is proved on Arc's real Safe
///         contracts: test/deploy/fork/SafeVersionsFork.t.sol (`test_R8_T2_gateAdmitsV141RefusesV150Proxies`).
contract IA3MockSafeSingleton {
    address internal singleton; // slot 0: SafeProxy's (never written here)
    address[] internal owners;
    uint256 internal threshold;
    address internal module;
    string internal version;
    bool internal ownersRevert;
    bool internal modulesRevert;
    uint256 internal safeNonce; // IA-F3b: Safe's `nonce`, 0 at creation
    bool internal nonceRevert;

    /// @dev Called through the proxy once, like Safe's `setup`.
    function init(address[] memory owners_, uint256 threshold_, string memory version_) external {
        require(threshold == 0 && bytes(version).length == 0, "already initialised");
        owners = owners_;
        threshold = threshold_;
        version = version_;
    }

    function set(address module_, string memory version_, bool ownersRevert_, bool modulesRevert_) external {
        module = module_;
        version = version_;
        ownersRevert = ownersRevert_;
        modulesRevert = modulesRevert_;
    }

    /// @dev IA-F3b: the executed-transaction count `nonce()` answers (or a revert).
    function setNonce(uint256 nonce_, bool nonceRevert_) external {
        safeNonce = nonce_;
        nonceRevert = nonceRevert_;
    }

    function nonce() external view returns (uint256) {
        require(!nonceRevert, "GS000");
        return safeNonce;
    }

    function getOwners() external view returns (address[] memory) {
        require(!ownersRevert, "GS000");
        return owners;
    }

    function getThreshold() external view returns (uint256) {
        return threshold;
    }

    function getModulesPaginated(address, uint256) external view returns (address[] memory m, address next) {
        require(!modulesRevert, "GS000");
        m = new address[](module == address(0) ? 0 : 1);
        if (module != address(0)) m[0] = module;
        next = address(0x1);
    }

    // forge-lint: disable-next-line(mixed-case-function)
    function VERSION() external view returns (string memory) {
        return version;
    }
}

/// @notice The same stand-in singleton with other code (one more function): the "other code at the singleton" of
///         IA-R3c 1, which still answers every view the same, so only the code-hash check can fail.
contract IA3MockSafeSingletonSibling is IA3MockSafeSingleton {
    function sibling() external pure returns (bool) {
        return true;
    }
}

/// @notice IA-V-A V-A-02, OFFLINE: NOT a Safe. It stores a listed singleton in slot 0 (as SafeProxy does) and answers
///         the four views itself, so it satisfies every check that reads only what the address answers or stores:
///         this is the contract the IA-R3 controls used to pass (`IA3MockSafe`). Only its own code tells it apart.
contract IA3SafeShapedNonProxy {
    address internal singleton; // slot 0, as in SafeProxy
    address[] internal owners;
    string internal version;

    constructor(address singleton_, address[] memory owners_, string memory version_) {
        singleton = singleton_;
        owners = owners_;
        version = version_;
    }

    function getOwners() external view returns (address[] memory) {
        return owners;
    }

    function getThreshold() external pure returns (uint256) {
        return 2;
    }

    function nonce() external pure returns (uint256) {
        return 0;
    }

    function getModulesPaginated(address, uint256) external pure returns (address[] memory m, address next) {
        m = new address[](0);
        next = address(0x1);
    }

    // forge-lint: disable-next-line(mixed-case-function)
    function VERSION() external view returns (string memory) {
        return version;
    }
}

/// @title IA3DeployChecks - IA3-005 regression tests on the deploy path (were the IA-3 PoCs; IA_SCOPE §9.2). OFFLINE.
/// @notice v2.24 §0.16: `_requireReady` (every deploy, bundle-on-chain and canary entry point, and the checker's run)
///         refuses unless the Safe is a Safe proxy: `getOwners` answers (no silent skip), the deploy key is not an
///         owner, threshold >= 2, no module, no guard, slot 0 is a singleton from the config's `safeChecks`, and
///         `VERSION()` is that singleton's recorded version. IA-R3b (M's Q1 answer): the versions are 1.4.1 and 1.5.0
///         only (compiled in), and a v1.5.0 proxy has no module guard. IA-R3c: the singleton's and a non-zero
///         handler's code hash equal the config's, the module-guard slot is empty on every version, and no
///         `addresses.hotKeys` entry (nor, IA-R3d, a non-null canaryTrader or keeper) is an owner. IA-F3 (IA-V-A
///         V-A-02): the Safe's own code is the SafeProxy runtime of its singleton's version. Every "Safe" here is
///         therefore Arc's REAL SafeProxy runtime (v1.4.1 or v1.5.0, measured by measure.py) over a stand-in singleton
///         (`IA3MockSafeSingleton`); no test asserts that a contract which is not a SafeProxy passes. One test per
///         refusal, one control per version that passes, and the two flipped PoCs. Round 8 (T2): check 15 admits the
///         deploy's version only, v1.4.1; the v1.5.0 shapes pass checks 0-14 and are refused by check 15 alone.
contract IA3DeployChecksTest is Test {
    IA3DeployHarness internal h;
    address internal constant SINGLETON = address(0x5161E70); // offline stand-in for a config safeChecks.singletons entry
    address internal constant SINGLETON_150 = address(0x5161E150); // ... and for a v1.5.0 entry
    address internal constant DEPLOYER = address(0xDE91);
    bytes32 internal constant GUARD_SLOT = 0x4a204f620c8c5ccdca3fd54d003badd85ba500436a431f0cbda4f558c93c34c8;
    /// @dev keccak256("module_manager.module_guard.address"): Safe v1.5.0 ModuleManager.sol line 65.
    bytes32 internal constant MODULE_GUARD_SLOT = 0xb104e0b93118902c651344349b610029d694cfdec91c589c91ebafbcd0289947;
    /// @dev keccak256("fallback_manager.handler.address"): FallbackManager.sol (v1.4.1 line 14, v1.5.0 line 13).
    bytes32 internal constant HANDLER_SLOT = 0x6c9a6c4a39284e37ed1cf53d337577d14212a4870fb976a4366c693b939918d5;
    address internal constant HANDLER_141 = address(0xFB141); // offline stand-ins for the config's two handlers
    address internal constant HANDLER_150 = address(0xFB150);
    bytes internal constant HANDLER_141_CODE = hex"60036000f3";
    bytes internal constant HANDLER_150_CODE = hex"60046000f3";
    /// @dev IA-F3: Arc's SafeProxy runtime code, v1.4.1 (171 bytes) and v1.5.0 (123 bytes), read on Arc from proxies of
    ///      each version's canonical SafeProxyFactory (0x8798245d…b59c, 0x83c0608f…3a73; measure.py, `proxyCodeHashes`
    ///      0xd7d408eb…fb4c / 0x4e381985…a46f, asserted in setUp).
    bytes internal constant PROXY_141 =
        hex"608060405273ffffffffffffffffffffffffffffffffffffffff600054167fa619486e0000000000000000000000000000000000000000000000000000000060003514156050578060005260206000f35b3660008037600080366000845af43d6000803e60008114156070573d6000fd5b3d6000f3fea264697066735822122003d1488ee65e08fa41e58e888a9865554c535f2c77126a82cb4c0f917f31441364736f6c63430007060033";
    bytes internal constant PROXY_150 =
        hex"608060405260005463a619486e60003560e01c14156024578060601b606c5260206060f35b3660008037600080366000845af43d6000803e806040573d6000fd5b3d6000f3fea2646970667358221220e61834ebd2d8cd909d362bf67c47ef58fd665df38e6dd036ce65611101d072e964736f6c63430007060033";
    string internal constant PROXY_ERR =
        "Portal9: the Safe's own code is not the config proxyCodeHashes entry of its singleton's version - not a SafeProxy (V-A-02)";
    bytes internal singletonCode; // IA3MockSafeSingleton's runtime, etched at every stand-in singleton address
    uint256 internal nProxies;
    /// @dev The committed config's JSON: every `_cfg` config carries it as `c.json`, as `_loadConfig` would. The gate
    ///      reads the JSON itself after the address checks (Tooling D1 I9b `_requireFresh`: `.measuredAtBlock`;
    ///      DEPLOY-12 `_requireProductionRun`: `._standIns`), so an in-memory config without it reverted in
    ///      `vm.parseJsonUint("")` before any Safe check could pass (16 tests, since d6027722).
    string internal committedJson;

    function setUp() public {
        vm.chainId(ArcK.CHAIN_ID); // (j): the gate pins Arc mainnet's chain id
        committedJson = vm.readFile(string.concat(vm.projectRoot(), DEPLOY_DIR, "portal9-deploy-config.json"));
        // Tooling D1 I9b: the gate refuses a stale config; these offline tests sit at its measuredAtBlock (read, so a
        // re-measured config needs no edit here).
        vm.roll(vm.parseJsonUint(committedJson, ".measuredAtBlock"));
        h = new IA3DeployHarness();
        assertEq(
            keccak256(PROXY_141), 0xd7d408ebcd99b2b70be43e20253d6d92a8ea8fab29bd3be7f55b10032331fb4c, "v1.4.1 proxy"
        );
        assertEq(
            keccak256(PROXY_150), 0x4e381985ca68b3e5d27b4425fa581c19cf33146d3f887a3cfca96f55528ea46f, "v1.5.0 proxy"
        );
        singletonCode = address(new IA3MockSafeSingleton()).code;
        vm.etch(SINGLETON, singletonCode);
        vm.etch(SINGLETON_150, singletonCode);
        // (j): the stand-in singletons and handlers are the harness's canonical rows (see `_cfg` for the handler code).
        h.setStandIns(
            [SINGLETON, SINGLETON_150],
            [HANDLER_141, HANDLER_150],
            [keccak256(singletonCode), keccak256(singletonCode), keccak256(HANDLER_141_CODE), keccak256(HANDLER_150_CODE)]
        );
    }

    /// @dev A proxy with `runtime` (Arc's real SafeProxy code) whose slot 0 is `singleton`, initialised through it.
    function _proxy(
        bytes memory runtime,
        address singleton,
        address[] memory owners,
        uint256 threshold,
        string memory v
    ) internal returns (IA3MockSafeSingleton s) {
        s = IA3MockSafeSingleton(address(uint160(uint256(keccak256(abi.encode("IA3 proxy", ++nProxies))))));
        vm.etch(address(s), runtime);
        vm.store(address(s), bytes32(0), bytes32(uint256(uint160(singleton))));
        s.init(owners, threshold, v);
    }

    function _safe141(address[] memory owners, uint256 threshold) internal returns (IA3MockSafeSingleton) {
        return _proxy(PROXY_141, SINGLETON, owners, threshold, "1.4.1");
    }

    /// @dev A config whose every required address is non-null and has code where `_requireReady` wants code. (j): the
    ///      infrastructure addresses are Arc's (`Portal9ArcConstants`), with stand-in code etched where code is wanted.
    function _cfg(address safe) internal returns (Portal9Cfg memory c) {
        address code = address(new IA3NotASafe());
        c.json = committedJson; // the gate's JSON reads (setUp); every address below overrides the file's nulls
        vm.etch(ArcK.CREATE2_DEPLOYER, code.code);
        vm.etch(ArcK.POOL_MANAGER, code.code);
        vm.etch(ArcK.POSITION_MANAGER, code.code);
        c.chainId = block.chainid;
        c.safe = safe;
        c.safeCreationTx = bytes32(uint256(0x5AFEC4EA7E)); // IA-M2: TEST-ONLY stand-in (forge never fetches it)
        c.pauser = address(0x9A05);
        c.deployer = DEPLOYER;
        c.buybackWallet = address(0xB0B0);
        c.teamWallet = address(0x7EA0);
        c.create2Deployer = ArcK.CREATE2_DEPLOYER;
        c.poolManager = ArcK.POOL_MANAGER;
        c.positionManager = ArcK.POSITION_MANAGER;
        c.universalRouter = ArcK.UNIVERSAL_ROUTER;
        c.argusFeeOnTransferException = ArcK.ARGUS_TOKEN;
        c.usdc = ArcK.USDC;
        c.quoteUsdc = ArcK.USDC;
        c.safeSingletons = new address[](2);
        c.safeSingletons[0] = SINGLETON;
        c.safeSingletons[1] = SINGLETON_150;
        c.safeSingletonVersions = new string[](2);
        c.safeSingletonVersions[0] = "1.4.1";
        c.safeSingletonVersions[1] = "1.5.0";
        c.safeFallbackHandlers = new address[](2);
        c.safeFallbackHandlers[0] = HANDLER_141;
        c.safeFallbackHandlers[1] = HANDLER_150;
        c.safeFallbackHandlerVersions = new string[](2);
        c.safeFallbackHandlerVersions[0] = "1.4.1";
        c.safeFallbackHandlerVersions[1] = "1.5.0";
        // IA-R3c 1: the stand-in singletons and handlers get code, and the config records its hash.
        c.safeSingletonCodeHashes = new bytes32[](2);
        c.safeSingletonCodeHashes[0] = _code(SINGLETON, singletonCode);
        c.safeSingletonCodeHashes[1] = _code(SINGLETON_150, singletonCode);
        c.safeFallbackHandlerCodeHashes = new bytes32[](2);
        c.safeFallbackHandlerCodeHashes[0] = _code(HANDLER_141, HANDLER_141_CODE);
        c.safeFallbackHandlerCodeHashes[1] = _code(HANDLER_150, HANDLER_150_CODE);
        // IA-F3 (V-A-02): the SafeProxy runtime code hash per version.
        c.safeProxyVersions = new string[](2);
        c.safeProxyVersions[0] = "1.4.1";
        c.safeProxyVersions[1] = "1.5.0";
        c.safeProxyCodeHashes = new bytes32[](2);
        c.safeProxyCodeHashes[0] = keccak256(PROXY_141);
        c.safeProxyCodeHashes[1] = keccak256(PROXY_150);
    }

    function _code(address a, bytes memory code) internal returns (bytes32) {
        vm.etch(a, code);
        return a.codehash;
    }

    function _setHandler(IA3MockSafeSingleton s, address handler) internal {
        vm.store(address(s), HANDLER_SLOT, bytes32(uint256(uint160(handler))));
    }

    /// @dev 2-of-3, no module, no guard, singleton from the config, VERSION 1.4.1, the v1.4.1 SafeProxy runtime: the
    ///      shape §7 / §10 step 1 ask for.
    function _goodSafe() internal returns (IA3MockSafeSingleton s) {
        s = _safe141(_owners(), 2);
    }

    /// @dev The same shape on the v1.5.0 singleton, answering VERSION() "1.5.0", the v1.5.0 SafeProxy runtime.
    function _goodSafe150() internal returns (IA3MockSafeSingleton s) {
        s = _proxy(PROXY_150, SINGLETON_150, _owners(), 2, "1.5.0");
    }

    function _owners() internal pure returns (address[] memory o) {
        o = new address[](3);
        o[0] = address(0x0A11CE);
        o[1] = address(0x0B0B);
        o[2] = address(0x0C0C);
    }

    function _refuses(Portal9Cfg memory c, uint256 check) internal {
        (bool[] memory ok, string[] memory what) = h.safeChecks(c);
        assertFalse(ok[check], what[check]);
        vm.expectRevert(bytes(what[check]));
        h.requireReady(c);
    }

    function _passes(Portal9Cfg memory c) internal view {
        (bool[] memory ok, string[] memory what) = h.safeChecks(c);
        for (uint256 i; i < ok.length; ++i) {
            assertTrue(ok[i], what[i]);
        }
        h.requireReady(c); // does not revert
    }

    /// @dev Round 8 (T2): check 15's message, pinned here (it names v1.4.1's MultiSendCallOnly).
    string internal constant VERSION_ERR =
        "Portal9: the Safe is not v1.4.1 (its singleton's config version, VERSION() and SafeProxy code): the deploy takes a v1.4.1 Safe only: verify_batch.py accepts only v1.4.1's MultiSendCallOnly 0x9641d764fc13c8B624c04430C7356C1C7C8102e2, so a v1.5.0 Safe would stop the deploy at bundle 1, after the line is bound to it. Create a new v1.4.1 Safe (runbook row 1; round 8 T2)";

    /// @dev Round 8 (T2): a Safe that would pass on v1.4.1 (checks 0-14 all pass) is refused by check 15 alone.
    function _onlyTheVersionRefuses(Portal9Cfg memory c) internal {
        (bool[] memory ok, string[] memory what) = h.safeChecks(c);
        assertEq(ok.length, 16);
        for (uint256 i; i < 15; ++i) {
            assertTrue(ok[i], what[i]);
        }
        assertEq(what[15], VERSION_ERR);
        _refuses(c, 15);
    }

    // ================================================================ control
    /// @notice IA-F3 (IA-V-A A8: re-scoped, name kept for the audit index): Arc's REAL v1.4.1 SafeProxy runtime over the
    ///         stand-in v1.4.1 singleton passes all 16 checks (IA-F3b: nonce 0; round 8 T2: v1.4.1). Until IA-F3 this passed `IA3MockSafe`, a contract that is
    ///         not a Safe (V-A-02); that contract is now refused (`test_IAF3_refusesASafeShapedContractThatIsNotAProxy`).
    function test_IA3_005_requireReadyAcceptsASafeV141Shape() public {
        IA3MockSafeSingleton s = _goodSafe();
        assertEq(keccak256(address(s).code), keccak256(PROXY_141), "the real v1.4.1 SafeProxy runtime");
        (bool[] memory ok,) = h.safeChecks(_cfg(address(s)));
        assertEq(ok.length, 16);
        _passes(_cfg(address(s)));
    }

    /// @notice Round 8 (T2). Was `test_IA_R3b_requireReadyAcceptsASafeV150Shape` (IA-R3b Q1's v1.5.0 control): a
    ///         v1.5.0 proxy (v1.5.0 singleton, VERSION() 1.5.0, no module guard, Arc's real v1.5.0 SafeProxy runtime)
    ///         passes checks 0-14 and is refused by check 15 alone, whose message names v1.4.1's MultiSendCallOnly.
    function test_R8_T2_requireReadyRefusesASafeV150Shape() public {
        IA3MockSafeSingleton s = _goodSafe150();
        assertEq(keccak256(address(s).code), keccak256(PROXY_150), "the real v1.5.0 SafeProxy runtime");
        _onlyTheVersionRefuses(_cfg(address(s)));
    }

    /// @notice Round 8 (T2): check 15 reads the version three ways, and each alone refuses: the singleton's config
    ///         version (the v1.4.1 SafeProxy runtime over the v1.5.0 singleton answering "1.5.0"; check 13 refuses it
    ///         too), VERSION() (a v1.4.1 proxy answering "1.5.0"; check 6 refuses it too), and the Safe's own code (the
    ///         v1.5.0 SafeProxy runtime over the v1.4.1 singleton; check 13 refuses it too). The v1.4.1 control passes.
    function test_R8_T2_checkFifteenReadsEachVersionFacet() public {
        (bool[] memory ok,) = h.safeChecks(_cfg(address(_goodSafe())));
        assertTrue(ok[15], "v1.4.1: passes");
        ok = _okOf(_cfg(address(_goodSafe150())));
        assertFalse(ok[15], "the v1.5.0 shape");
        ok = _okOf(_cfg(address(_proxy(PROXY_141, SINGLETON_150, _owners(), 2, "1.5.0"))));
        assertTrue(ok[6], "VERSION() is its singleton's config version");
        assertFalse(ok[13], "the v1.4.1 proxy code over the v1.5.0 singleton: check 13");
        assertFalse(ok[15], "the v1.5.0 singleton under the v1.4.1 proxy code: check 15");
        IA3MockSafeSingleton s = _goodSafe();
        s.set(address(0), "1.5.0", false, false);
        ok = _okOf(_cfg(address(s)));
        assertFalse(ok[6], "VERSION() 1.5.0 on the v1.4.1 singleton: check 6");
        assertFalse(ok[15], "VERSION() 1.5.0 on the v1.4.1 singleton: check 15");
        Portal9Cfg memory c = _cfg(address(_proxy(PROXY_150, SINGLETON, _owners(), 2, "1.4.1")));
        ok = _okOf(c);
        assertFalse(ok[13], "the v1.5.0 proxy code: check 13");
        assertFalse(ok[15], "the v1.5.0 proxy code: check 15");
        assertTrue(ok[5] && ok[6], "that Safe's singleton and VERSION() are v1.4.1");
        // The v1.4.1 SafeProxy code check 15 wants is compiled in (`_safeCanon`), never the config's: a config that
        // labels the v1.5.0 runtime "1.4.1" gets that Safe past check 13, and check 15 alone refuses it.
        c.safeProxyCodeHashes[0] = keccak256(PROXY_150);
        _onlyTheVersionRefuses(c);
    }

    function _okOf(Portal9Cfg memory c) internal view returns (bool[] memory ok) {
        (ok,) = h.safeChecks(c);
    }

    /// @notice Round 8 (T2): check 15's message names the canary's MultiSendCallOnly (the one verify_batch.py reads).
    function test_R8_T2_theVersionMessageNamesTheCanarysMultiSend() public {
        address ms = new IA3CanaryPermit2Probe().multisend();
        assertEq(ms, 0x9641d764fc13c8B624c04430C7356C1C7C8102e2);
        assertTrue(vm.indexOf(VERSION_ERR, vm.toString(ms)) != type(uint256).max, "names the MultiSendCallOnly");
        (, string[] memory what) = h.safeChecks(_cfg(address(_goodSafe150())));
        assertEq(what[15], VERSION_ERR);
    }

    /// @notice Round 8 (T2): the creation check refuses a Safe created by the v1.5.0 SafeProxyFactory, by its address,
    ///         before any code comparison (as safe_creation.py `verify_config` does), with the reason. Offline, the
    ///         v1.4.1 factory has no code here, so the same log from it gets the code refusal instead: the version
    ///         refusal is the v1.5.0 factory's alone. (On Arc: ToolingD1GateFork `test_R8_T2_gateRefusesAV150Creation`.)
    function test_R8_T2_creationByTheV150FactoryIsRefused() public view {
        (address[] memory fs, string[] memory fv,) = ArcK.safeProxyFactories();
        assertEq(fv[1], "1.5.0");
        assertEq(fv[0], "1.4.1");
        (address[] memory singletons,,) = ArcK.safeSingletons();
        address safe = address(0x5AFE150);
        bytes32 bh = keccak256("block");
        Vm.EthGetLogs[] memory f = new Vm.EthGetLogs[](1);
        f[0].emitter = fs[1];
        f[0].topics = new bytes32[](2);
        (f[0].topics[0], f[0].topics[1]) =
            (keccak256("ProxyCreation(address,address)"), bytes32(uint256(uint160(safe))));
        f[0].data = abi.encode(singletons[3]); // the v1.5.0 SafeL2 singleton
        f[0].blockHash = bh;
        assertEq(fs[1].code.length, 0, "offline: the v1.5.0 factory's code is never read");
        assertEq(
            h.safeCreationProblem(safe, bh, f, new Vm.EthGetLogs[](0)),
            "the Safe was created by the v1.5.0 SafeProxyFactory: the deploy takes a v1.4.1 Safe only: verify_batch.py accepts only v1.4.1's MultiSendCallOnly 0x9641d764fc13c8B624c04430C7356C1C7C8102e2, so a v1.5.0 Safe would stop the deploy at bundle 1, after the line is bound to it. Create a new v1.4.1 Safe (runbook row 1; round 8 T2)"
        );
        f[0].emitter = fs[0];
        assertEq(
            h.safeCreationProblem(safe, bh, f, new Vm.EthGetLogs[](0)),
            "the factory is not a canonical SafeProxyFactory with its pinned code hash"
        );
    }

    // ================================================================ IA-F3 (IA-V-A V-A-02): the Safe's own code
    /// @notice V-A-02 offline: the IA-R3 controls' old mock, a contract that is not a SafeProxy but stores a listed
    ///         singleton in slot 0 and answers every view like a 2-of-3, passes checks 0-12 (and IA-F3b's 14) and is
    ///         refused by check 13 alone, on each version. (On Arc, with a real singleton it delegates to:
    ///         SafeProxyCodeFork.t.sol.)
    function test_IAF3_refusesASafeShapedContractThatIsNotAProxy() public {
        address[2] memory singletons = [SINGLETON, SINGLETON_150];
        string[2] memory versions = ["1.4.1", "1.5.0"];
        for (uint256 i; i < 2; ++i) {
            Portal9Cfg memory c = _cfg(address(new IA3SafeShapedNonProxy(singletons[i], _owners(), versions[i])));
            (bool[] memory ok, string[] memory what) = h.safeChecks(c);
            assertEq(ok.length, 16); // round 8 T2: + the deploy version (it fails too: not the v1.4.1 SafeProxy code)
            assertFalse(ok[15], what[15]);
            for (uint256 j; j < 13; ++j) {
                assertTrue(ok[j], what[j]);
            }
            assertTrue(ok[14], what[14]);
            assertEq(what[13], PROXY_ERR);
            _refuses(c, 13);
        }
    }

    /// @notice Check 13 compares with the proxy code of the singleton's OWN version: a v1.5.0 SafeProxy over the v1.4.1
    ///         singleton is refused, and so is a v1.4.1 SafeProxy over the v1.5.0 singleton.
    function test_IAF3_refusesTheOtherVersionsProxyCode() public {
        _refuses(_cfg(address(_proxy(PROXY_150, SINGLETON, _owners(), 2, "1.4.1"))), 13);
        _refuses(_cfg(address(_proxy(PROXY_141, SINGLETON_150, _owners(), 2, "1.5.0"))), 13);
    }

    /// @notice One byte of other code at the Safe address (the v1.4.1 runtime with its CBOR tail cut) is refused; the
    ///         real runtime restored, it passes.
    function test_IAF3_refusesOtherCodeAtTheSafe() public {
        IA3MockSafeSingleton s = _goodSafe();
        Portal9Cfg memory c = _cfg(address(s));
        _passes(c);
        bytes memory cut = new bytes(PROXY_141.length - 1);
        for (uint256 i; i < cut.length; ++i) {
            cut[i] = PROXY_141[i];
        }
        vm.etch(address(s), cut);
        _refuses(c, 13);
        vm.etch(address(s), PROXY_141);
        _passes(c);
    }

    /// @notice The config gives at least one proxy code hash, one per listed version, none zero, each for 1.4.1 / 1.5.0;
    ///         and a version without a proxy hash fails check 13 (fail closed).
    function test_IAF3_refusesABadProxyCodeHashConfig() public {
        bytes memory len = bytes(
            "Portal9: config safeChecks.proxyVersions / proxyCodeHashes is empty or does not give one hash per version (V-A-02)"
        );
        bytes memory bad = bytes(
            "Portal9: config safeChecks.proxyVersions lists a version other than 1.4.1 / 1.5.0, or a zero proxy code hash (V-A-02)"
        );
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        c.safeProxyVersions = new string[](0);
        c.safeProxyCodeHashes = new bytes32[](0);
        vm.expectRevert(len);
        h.requireNonNull(c);
        c = _cfg(address(_goodSafe()));
        c.safeProxyCodeHashes = new bytes32[](1);
        vm.expectRevert(len);
        h.requireReady(c);
        c = _cfg(address(_goodSafe()));
        c.safeProxyCodeHashes[1] = bytes32(0);
        vm.expectRevert(bad);
        h.requireNonNull(c);
        c = _cfg(address(_goodSafe()));
        c.safeProxyVersions[1] = "1.3.0";
        vm.expectRevert(bad);
        h.requireNonNull(c);
        // Only the v1.5.0 hash recorded: a v1.4.1 Safe has no proxy hash to match.
        c = _cfg(address(_goodSafe()));
        c.safeProxyVersions = new string[](1);
        c.safeProxyVersions[0] = "1.5.0";
        c.safeProxyCodeHashes = new bytes32[](1);
        c.safeProxyCodeHashes[0] = keccak256(PROXY_150);
        h.requireNonNull(c);
        _refuses(c, 13);
    }

    // ================================================================ the IA-3 PoCs, flipped
    /// @notice Was `test_IA3_005_requireReadyAcceptsANonSafe`: a plain contract as `safe`. Now refused: `getOwners()`
    ///         fails (no try/catch fallthrough), and so do the singleton and VERSION checks.
    function test_IA3_005_requireReadyRefusesANonSafe() public {
        Portal9Cfg memory c = _cfg(address(new IA3NotASafe()));
        (bool[] memory ok,) = h.safeChecks(c);
        assertFalse(ok[0], "getOwners");
        assertFalse(ok[2], "threshold");
        assertFalse(ok[3], "modules");
        assertFalse(ok[5], "singleton");
        assertFalse(ok[6], "VERSION");
        assertTrue(ok[7], "module guard slot empty (IA-R3c: read on every version)");
        assertFalse(ok[8], "fallback handler (version unknown)");
        assertFalse(ok[9], "pauser not an owner (getOwners fails)");
        assertFalse(ok[10], "singleton code hash (no listed singleton)");
        assertFalse(ok[11], "fallback handler code hash (version unknown)");
        assertFalse(ok[12], "hot keys not owners (getOwners fails)");
        assertFalse(ok[13], "its own code is not a SafeProxy (no listed singleton either)");
        _refuses(c, 0);
    }

    /// @notice Was `test_IA3_005_requireReadyAcceptsASafeWithAModuleAndThresholdOne`: now refused (threshold first, the
    ///         module too). The deploy key as an owner is still refused, as before.
    function test_IA3_005_requireReadyRefusesASafeWithAModuleAndThresholdOne() public {
        IA3ModuleSafe s = new IA3ModuleSafe(address(0x0A11CE), address(0xBAD0));
        Portal9Cfg memory c = _cfg(address(s));
        (bool[] memory ok,) = h.safeChecks(c);
        assertFalse(ok[3], "a module is enabled");
        _refuses(c, 2);

        IA3ModuleSafe owned = new IA3ModuleSafe(DEPLOYER, address(0));
        _refuses(_cfg(address(owned)), 1);
    }

    // ================================================================ one test per refusal
    function test_IA3_005_refusesGetOwnersReverting() public {
        IA3MockSafeSingleton s = _goodSafe();
        s.set(address(0), "1.4.1", true, false);
        _refuses(_cfg(address(s)), 0);
    }

    function test_IA3_005_refusesNoOwners() public {
        IA3MockSafeSingleton s = _safe141(new address[](0), 2);
        _refuses(_cfg(address(s)), 0);
    }

    function test_IA3_005_refusesTheDeployKeyAsAnOwner() public {
        address[] memory o = new address[](3);
        o[0] = address(0x0A11CE);
        o[1] = DEPLOYER;
        o[2] = address(0x0C0C);
        _refuses(_cfg(address(_safe141(o, 2))), 1);
    }

    /// @notice IA-R3b Q3: the deploy gate (not only the checker) refuses a pauser that is a Safe owner.
    function test_IA_R3b_refusesThePauserAsAnOwner() public {
        address[] memory o = _owners();
        o[2] = address(0x9A05); // _cfg's pauser
        _refuses(_cfg(address(_safe141(o, 2))), 9);
        _refuses(_cfg(address(_proxy(PROXY_150, SINGLETON_150, o, 2, "1.5.0"))), 9);
    }

    function test_IA3_005_refusesThresholdOne() public {
        address[] memory o = new address[](3);
        o[0] = address(0x0A11CE);
        o[1] = address(0x0B0B);
        o[2] = address(0x0C0C);
        _refuses(_cfg(address(_safe141(o, 1))), 2);
    }

    function test_IA3_005_refusesAModule() public {
        IA3MockSafeSingleton s = _goodSafe();
        s.set(address(0xBAD0), "1.4.1", false, false);
        _refuses(_cfg(address(s)), 3);
    }

    function test_IA3_005_refusesGetModulesPaginatedReverting() public {
        IA3MockSafeSingleton s = _goodSafe();
        s.set(address(0), "1.4.1", false, true);
        _refuses(_cfg(address(s)), 3);
    }

    function test_IA3_005_refusesAGuard() public {
        IA3MockSafeSingleton s = _goodSafe();
        vm.store(address(s), GUARD_SLOT, bytes32(uint256(uint160(address(0x6A2D)))));
        _refuses(_cfg(address(s)), 4);
    }

    function test_IA3_005_refusesASingletonNotInTheConfig() public {
        address[] memory o = new address[](3);
        o[0] = address(0x0A11CE);
        o[1] = address(0x0B0B);
        o[2] = address(0x0C0C);
        vm.etch(address(0xBEEF), singletonCode); // a singleton with the stand-in's code, not listed in the config
        _refuses(_cfg(address(_proxy(PROXY_141, address(0xBEEF), o, 2, "1.4.1"))), 5);
    }

    /// @notice A proxy of the v1.4.1 singleton that answers a version other than 1.4.1 ("1.3.0", or "1.5.0", which
    ///         is admitted but not this singleton's).
    function test_IA3_005_refusesAnotherVersion() public {
        IA3MockSafeSingleton s = _goodSafe();
        s.set(address(0), "1.3.0", false, false);
        _refuses(_cfg(address(s)), 6);
        s.set(address(0), "1.5.0", false, false);
        _refuses(_cfg(address(s)), 6);
    }

    /// @notice IA-R3b Q1: a proxy of the v1.5.0 singleton that answers another version.
    function test_IA_R3b_refusesAV150SingletonAnsweringAnotherVersion() public {
        IA3MockSafeSingleton s = _goodSafe150();
        s.set(address(0), "1.4.1", false, false);
        _refuses(_cfg(address(s)), 6);
        s.set(address(0), "1.5.1", false, false);
        _refuses(_cfg(address(s)), 6);
    }

    /// @notice IA-R3b Q1: a v1.5.0 proxy with a module guard (ModuleManager's MODULE_GUARD_STORAGE_SLOT) is refused.
    function test_IA_R3b_refusesAV150ModuleGuard() public {
        IA3MockSafeSingleton s = _goodSafe150();
        vm.store(address(s), MODULE_GUARD_SLOT, bytes32(uint256(uint160(address(0x6A2E)))));
        _refuses(_cfg(address(s)), 7);
    }

    /// @notice IA-R3c 2 (M's answer to IA-R3b Q5): the module-guard slot must be empty on a v1.4.1 Safe too.
    function test_IA_R3c_refusesAModuleGuardSlotOnV141() public {
        IA3MockSafeSingleton s = _goodSafe();
        Portal9Cfg memory c = _cfg(address(s));
        _passes(c);
        vm.store(address(s), MODULE_GUARD_SLOT, bytes32(uint256(uint160(address(0x6A2E)))));
        _refuses(c, 7);
    }

    /// @notice IA-R3c 1 (M's answer to IA-R3b Q2): the singleton at a listed address runs other code. The other code is
    ///         the stand-in's sibling, which answers every view the same (through the proxy), so only the code hash
    ///         refuses. No code at all: the views fail too (the proxy delegates to nothing), and so does check 10.
    function test_IA_R3c_refusesOtherCodeAtTheSingleton() public {
        bytes memory sibling = address(new IA3MockSafeSingletonSibling()).code;
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        vm.etch(SINGLETON, sibling);
        _refuses(c, 10);
        c = _cfg(address(_goodSafe150())); // re-etches SINGLETON's recorded code
        vm.etch(SINGLETON_150, sibling);
        _refuses(c, 10);
        vm.etch(SINGLETON_150, ""); // no code at all
        (bool[] memory ok,) = h.safeChecks(c);
        assertFalse(ok[10], "no code: not the recorded code");
        assertFalse(ok[0], "no code: the proxy's views answer nothing");
        vm.expectRevert();
        h.requireReady(c);
    }

    /// @notice IA-R3c 1: a listed fallback handler of the Safe's version that runs other code; zero needs no hash.
    function test_IA_R3c_refusesOtherCodeAtTheFallbackHandler() public {
        IA3MockSafeSingleton s = _goodSafe();
        _setHandler(s, HANDLER_141);
        Portal9Cfg memory c = _cfg(address(s));
        vm.etch(HANDLER_141, hex"60ff6000f3");
        _refuses(c, 11);
        s = _goodSafe150();
        _setHandler(s, HANDLER_150);
        c = _cfg(address(s));
        vm.etch(HANDLER_150, "");
        _refuses(c, 11);
        _setHandler(s, address(0));
        _onlyTheVersionRefuses(c); // no handler: no code to compare (round 8 T2: a v1.5.0 Safe, refused by check 15 alone)
    }

    /// @notice IA-R3c 1: the config gives one non-zero hash per singleton and per handler.
    function test_IA_R3c_refusesABadCodeHashConfig() public {
        bytes memory len = bytes(
            "Portal9: config safeChecks.singletonCodeHashes / fallbackHandlerCodeHashes does not give one hash per entry (IA-R3c)"
        );
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        c.safeSingletonCodeHashes = new bytes32[](1);
        vm.expectRevert(len);
        h.requireNonNull(c);
        c = _cfg(address(_goodSafe()));
        c.safeFallbackHandlerCodeHashes = new bytes32[](3);
        vm.expectRevert(len);
        h.requireReady(c);
        c = _cfg(address(_goodSafe()));
        c.safeFallbackHandlerCodeHashes[1] = bytes32(0);
        vm.expectRevert(bytes("Portal9: config safeChecks lists a zero code hash (IA-R3c)"));
        h.requireNonNull(c);
    }

    /// @notice IA-R3c 3 (M's answer to IA-R3b Q3): a config hotKeys entry that is a Safe owner is refused, on each
    ///         version; hot keys that are not owners pass.
    function test_IA_R3c_refusesAHotKeyAsAnOwner() public {
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        c.hotKeys = new address[](2);
        c.hotKeys[0] = address(0xC4EA7); // canary trader stand-in
        c.hotKeys[1] = address(0x4EE9E7); // keeper stand-in
        _passes(c);
        c.hotKeys[1] = address(0x0B0B); // an owner
        _refuses(c, 12);
        c.safe = address(_goodSafe150());
        _refuses(c, 12);
    }

    /// @notice IA-R3d 1 (M's answer to IA-R3c Q1): a non-null keeper or canaryTrader is a hot key without being listed:
    ///         with hotKeys empty, a keeper that is an owner is refused (each version), and so is a canaryTrader; null
    ///         ones are not checked here (the canary refuses them).
    function test_IA_R3d_refusesAKeeperOwnerWithHotKeysEmpty() public {
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        assertEq(c.hotKeys.length, 0);
        assertEq(c.keeper, address(0));
        assertEq(c.canaryTrader, address(0));
        _passes(c); // null keeper and canaryTrader: nothing to compare
        c.keeper = address(0x4EE9E7); // not an owner
        c.canaryTrader = address(0xC4EA7); // not an owner
        _passes(c);
        c.keeper = address(0x0B0B); // an owner
        _refuses(c, 12);
        c.safe = address(_goodSafe150());
        _refuses(c, 12);
        c.keeper = address(0x4EE9E7);
        c.canaryTrader = address(0x0A11CE); // an owner
        _refuses(c, 12);
        c.hotKeys = new address[](1);
        c.hotKeys[0] = address(0x0A11CE); // the same key listed twice over: harmless
        _refuses(c, 12);
        c.canaryTrader = address(0xC4EA7);
        c.hotKeys[0] = address(0xC4EA7); // a duplicate that is not an owner
        _onlyTheVersionRefuses(c); // round 8 T2: check 12 passes; the v1.5.0 Safe is refused by check 15 alone
        c.safe = address(_goodSafe());
        _passes(c);
    }

    /// @notice Pre-handoff gate mutation run (G14, G16, G20 survived): the `_requireReady` / `_requireNonNull` lines that
    ///         no test reached directly. Each refusal is asserted by its own message.
    function test_PH_gateRefusesWrongChainSafeRolesAndCodelessSafe() public {
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        _passes(c); // control
        c.chainId = block.chainid + 1;
        vm.expectRevert(bytes("Portal9: block.chainid differs from the config's chainId"));
        h.requireReady(c);
        c = _cfg(address(_goodSafe()));
        c.deployer = c.safe;
        vm.expectRevert(bytes("Portal9: deployer / pauser must not be the Safe"));
        h.requireNonNull(c);
        c = _cfg(address(_goodSafe()));
        c.pauser = c.safe;
        vm.expectRevert(bytes("Portal9: deployer / pauser must not be the Safe"));
        h.requireNonNull(c);
        c = _cfg(address(0x5aFe0000000000000000000000000000000c0De0)); // no code here
        vm.expectRevert(bytes("Portal9: config address safe has no code on this chain"));
        h.requireReady(c);
    }

    /// @notice PH-6 (pre-handoff review 2026-10-06 (h)): the buybackWallet (the hot ARGUS dev wallet, R-FR-3) is never
    ///         an owner of the Safe (spec §7; runbook §1 row 2), like the other operational keys (check 12).
    function test_PH6_refusesABuybackWalletOwner() public {
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        _passes(c); // control: buybackWallet 0xB0B0 is not an owner
        c.buybackWallet = address(0x0B0B); // an owner
        _refuses(c, 12);
        c.safe = address(_goodSafe150());
        _refuses(c, 12);
        c.buybackWallet = address(0xB0B0);
        _onlyTheVersionRefuses(c); // round 8 T2: not an owner; the v1.5.0 Safe is refused by check 15 alone
    }

    /// @notice PH-3 (pre-handoff review 2026-10-06 (h)): a config address that is not exactly null or a 0x-prefixed
    ///         40-hex-digit string is refused at load; before, each decoded silently to some other non-null address.
    function test_PH3_addrRefusesMalformedAddresses() public {
        // control: null, a checksummed and a lower-case address decode as before
        assertEq(h.addr('{"a":null}', ".a"), address(0));
        address w = address(uint160(uint256(keccak256("PH-3 team wallet"))));
        assertEq(h.addr(string.concat('{"a":"', vm.toString(w), '"}'), ".a"), w); // EIP-55 checksummed
        assertEq(h.addr(string.concat('{"a":"', vm.toLowercase(vm.toString(w)), '"}'), ".a"), w); // lower-case
        string[7] memory bad = [
            string('{"a":{"x":0,"y":1}}'), // an object: a 64-byte tuple whose first word is 0 (only the length check)
            string('{"a":true}'), // a JSON bool: one word, 1
            string('{"a":"0x7ea0000000000000000000000000000000007ea00"}'), // 41 hex digits (one extra)
            string('{"a":"0x7ea0000000000000000000000000000000007ea"}'), // 39 hex digits (one missing)
            string('{"a":"TBD"}'), // a placeholder string
            string('{"a":1}'), // a JSON number
            string('{"a":"7ea0000000000000000000000000000000007ea0aa"}') // no 0x prefix
        ];
        for (uint256 i; i < bad.length; ++i) {
            (bool ok,) = address(h).call(abi.encodeCall(h.addr, (bad[i], ".a")));
            assertFalse(ok, bad[i]);
        }
    }

    /// @notice IA-R3c 3: a hot key is never null or the Safe.
    function test_IA_R3c_refusesABadHotKeyConfig() public {
        bytes memory err = bytes("Portal9: config addresses.hotKeys lists a null address or the Safe (IA-R3c)");
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        c.hotKeys = new address[](1);
        vm.expectRevert(err);
        h.requireNonNull(c);
        c.hotKeys[0] = c.safe;
        vm.expectRevert(err);
        h.requireReady(c);
    }

    /// @notice IA-R3b Q2: no handler (the mocks' default) passes, and so does each version's own handler. Round 8 (T2):
    ///         the v1.5.0 Safe's own handler passes the handler checks (8, 11), and check 15 alone refuses that Safe.
    function test_IA_R3b_acceptsEachVersionsOwnFallbackHandler() public {
        IA3MockSafeSingleton s = _goodSafe();
        _setHandler(s, HANDLER_141);
        _passes(_cfg(address(s)));
        s = _goodSafe150();
        _setHandler(s, HANDLER_150);
        _onlyTheVersionRefuses(_cfg(address(s)));
    }

    /// @notice IA-R3b Q2: a handler the config does not list is refused.
    function test_IA_R3b_refusesAnUnlistedFallbackHandler() public {
        IA3MockSafeSingleton s = _goodSafe();
        _setHandler(s, address(0xBAD1));
        _refuses(_cfg(address(s)), 8);
        s = _goodSafe150();
        _setHandler(s, address(0xBAD1));
        _refuses(_cfg(address(s)), 8);
    }

    /// @notice IA-R3b Q2: the other version's handler is refused.
    function test_IA_R3b_refusesTheOtherVersionsFallbackHandler() public {
        IA3MockSafeSingleton s = _goodSafe();
        _setHandler(s, HANDLER_150);
        _refuses(_cfg(address(s)), 8);
        s = _goodSafe150();
        _setHandler(s, HANDLER_141);
        _refuses(_cfg(address(s)), 8);
    }

    /// @notice IA-R3b Q2: the config's handler list must give one admitted version per non-null handler.
    function test_IA_R3b_refusesABadFallbackHandlerConfig() public {
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        c.safeFallbackHandlerVersions[1] = "1.3.0";
        bytes memory err = bytes(
            "Portal9: config safeChecks.fallbackHandlers lists a null handler or a version other than 1.4.1 / 1.5.0 (IA-R3b)"
        );
        vm.expectRevert(err);
        h.requireReady(c);
        c = _cfg(address(_goodSafe()));
        c.safeFallbackHandlers[0] = address(0);
        vm.expectRevert(err);
        h.requireNonNull(c);
        c = _cfg(address(_goodSafe()));
        c.safeFallbackHandlerVersions = new string[](1);
        c.safeFallbackHandlerVersions[0] = "1.4.1";
        vm.expectRevert(
            bytes("Portal9: config safeChecks.fallbackHandlerVersions does not give one version per handler (IA-R3b)")
        );
        h.requireNonNull(c);
    }

    /// @notice IA-R3b Q1, fail closed on any other version: a config that records a singleton as another version (here
    ///         a v1.3.0 singleton, with a proxy answering "1.3.0") is refused before any chain read, and so is a config
    ///         without one version per singleton. The gate's version set is compiled in; the config cannot widen it.
    function test_IA_R3b_refusesAConfigVersionOtherThan141Or150() public {
        vm.etch(address(0x5161E130), singletonCode);
        IA3MockSafeSingleton s = _proxy(PROXY_141, address(0x5161E130), _owners(), 2, "1.3.0");
        Portal9Cfg memory c = _cfg(address(s));
        c.safeSingletons[1] = address(0x5161E130);
        c.safeSingletonVersions[1] = "1.3.0";
        bytes memory err =
            bytes("Portal9: config safeChecks.singletonVersions lists a version other than 1.4.1 / 1.5.0 (IA-R3b)");
        vm.expectRevert(err);
        h.requireNonNull(c);
        vm.expectRevert(err);
        h.requireReady(c);
        // Even past the config check, the proxy fails the version check: "1.3.0" is not admitted.
        (bool[] memory ok,) = h.safeChecks(c);
        assertTrue(ok[5], "its singleton is listed");
        assertFalse(ok[6], "1.3.0 is not admitted");

        c = _cfg(address(_goodSafe()));
        c.safeSingletonVersions = new string[](1);
        c.safeSingletonVersions[0] = "1.4.1";
        err = bytes("Portal9: config safeChecks.singletonVersions does not give one version per singleton (IA-R3b)");
        vm.expectRevert(err);
        h.requireNonNull(c);
    }

    // ================================================================ IA-F3b: the Safe's nonce (check 14, the 15th)
    string internal constant NONCE_ERR =
        "Portal9: the Safe's nonce() is not the expected number of executed Safe transactions (0 at stages A and B; PORTAL9_SAFE_NONCE for the checker and the canary) (IA-F3b)";

    /// @notice IA-F3b, stages A and B (expected 0): a Safe that has executed one transaction passes checks 0-13 and is
    ///         refused by check 14 alone; at nonce 0 it passes. A Safe transaction after creation could have planted the
    ///         same unlisted module the creation check guards against (a delegatecall), so the stages admit none.
    function test_IAF3b_refusesASafeThatHasExecutedATransaction() public {
        address[2] memory safes = [address(_goodSafe()), address(_goodSafe150())];
        for (uint256 i; i < 2; ++i) {
            Portal9Cfg memory c = _cfg(safes[i]);
            if (i == 0) _passes(c);
            else _onlyTheVersionRefuses(c); // round 8 T2: v1.5.0 passes checks 0-14 at nonce 0, and check 15 refuses it
            IA3MockSafeSingleton(safes[i]).setNonce(1, false);
            (bool[] memory ok, string[] memory what) = h.safeChecks(c);
            assertEq(ok.length, 16);
            for (uint256 j; j < 14; ++j) {
                assertTrue(ok[j], what[j]);
            }
            assertEq(what[14], NONCE_ERR);
            _refuses(c, 14);
        }
    }

    /// @notice IA-F3b, the checker and the canary: the nonce must equal the expected count EXACTLY (runbook §5.3: 3 at
    ///         step 10), neither fewer (a bundle not executed) nor more (an unexpected Safe transaction). Round 8 (T2):
    ///         on a v1.4.1 Safe (it was the v1.5.0 shape, which check 15 now refuses at any nonce).
    function test_IAF3b_requiresExactlyTheExpectedCount() public {
        IA3MockSafeSingleton s = _goodSafe();
        Portal9Cfg memory c = _cfg(address(s));
        h.setExpectedSafeNonce(3);
        _refuses(c, 14); // nonce 0
        s.setNonce(2, false);
        _refuses(c, 14);
        s.setNonce(4, false);
        _refuses(c, 14);
        s.setNonce(3, false);
        _passes(c);
    }

    /// @notice IA-F3b: a `nonce()` that reverts fails check 14 (nothing is skipped).
    function test_IAF3b_refusesANonceViewThatReverts() public {
        IA3MockSafeSingleton s = _goodSafe();
        s.setNonce(0, true);
        _refuses(_cfg(address(s)), 14);
    }

    /// @notice IA-F3b: `DeployPortal9Line` (stage A) and `DeployPortal9Portal` (stage B) expect 0 whatever the
    ///         environment says; every other entry point reads `PORTAL9_SAFE_NONCE`, and unset it expects
    ///         type(uint256).max, which no Safe's nonce reaches (fails closed).
    function test_IAF3b_stagesExpectZeroOthersReadPortal9SafeNonce() public {
        IA3bEnvNonceHarness e = new IA3bEnvNonceHarness();
        IA3MockSafeSingleton s = _goodSafe();
        Portal9Cfg memory c = _cfg(address(s));
        if (!vm.envExists("PORTAL9_SAFE_NONCE")) {
            assertEq(e.expected(), type(uint256).max, "unset: no Safe's nonce matches");
            assertFalse(e.nonceOk(c), "unset: check 14 fails");
        }
        vm.setEnv("PORTAL9_SAFE_NONCE", "7");
        assertEq(e.expected(), 7);
        assertEq(new IA3bStageANonce().expected(), 0, "stage A");
        assertEq(new IA3bStageBNonce().expected(), 0, "stage B");
        s.setNonce(7, false);
        assertTrue(e.nonceOk(c), "nonce 7 = PORTAL9_SAFE_NONCE");
        s.setNonce(6, false);
        assertFalse(e.nonceOk(c), "nonce 6 != PORTAL9_SAFE_NONCE");
    }

    function test_IA3_005_refusesAnEmptySingletonList() public {
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        c.safeSingletons = new address[](0);
        vm.expectRevert(bytes("Portal9: config safeChecks.singletons is empty (IA3-005)"));
        h.requireNonNull(c);
        vm.expectRevert(bytes("Portal9: config safeChecks.singletons is empty (IA3-005)"));
        h.requireReady(c);
    }

    // ================================================================ (j) M's ruling 1: the gate pins Arc's known values
    function _pinErr(string memory key, address got, address want) internal pure returns (bytes memory) {
        return bytes(
            string.concat(
                "Portal9: config ", key, " is ", vm.toString(got), ", not Arc's ", vm.toString(want), " (Portal9ArcConstants, (j))"
            )
        );
    }

    /// @dev Another address with code (so only the pin can refuse it).
    function _other(uint256 salt) internal returns (address a) {
        a = address(uint160(uint256(keccak256(abi.encode("(j) other", salt)))));
        vm.etch(a, address(new IA3NotASafe()).code);
    }

    /// @notice (j) M's ruling 1: a config chain id other than Arc mainnet's is refused, even when the node agrees.
    function test_J_gateRefusesAnotherChainId() public {
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        _passes(c); // control: chain 5042
        vm.chainId(5042002);
        c.chainId = 5042002;
        vm.expectRevert(bytes("Portal9: config chainId is not Arc mainnet's 5042 (Portal9ArcConstants, (j))"));
        h.requireReady(c);
    }

    /// @notice (j): `addresses.poolManager` other than Arc's (spec v2.26 header) is refused.
    function test_J_gateRefusesAnotherPoolManager() public {
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        c.poolManager = _other(1);
        vm.expectRevert(_pinErr("addresses.poolManager", c.poolManager, ArcK.POOL_MANAGER));
        h.requireReady(c);
    }

    /// @notice (j): `addresses.positionManager` other than Arc's (spec v2.26 header) is refused.
    function test_J_gateRefusesAnotherPositionManager() public {
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        c.positionManager = _other(2);
        vm.expectRevert(_pinErr("addresses.positionManager", c.positionManager, ArcK.POSITION_MANAGER));
        h.requireReady(c);
    }

    /// @notice (j): `addresses.universalRouter` other than Arc's (spec v2.26 header) is refused.
    function test_J_gateRefusesAnotherUniversalRouter() public {
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        c.universalRouter = _other(3);
        vm.expectRevert(_pinErr("addresses.universalRouter", c.universalRouter, ArcK.UNIVERSAL_ROUTER));
        h.requireReady(c);
    }

    /// @notice (j): `deploy.usdc` other than Arc's USDC (spec §3) is refused.
    function test_J_gateRefusesAnotherUsdc() public {
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        c.usdc = _other(4);
        vm.expectRevert(_pinErr("deploy.usdc", c.usdc, ArcK.USDC));
        h.requireReady(c);
    }

    /// @notice (j) review round 1 M2: `quotes.USDC.address` (the USDC the configure bundle admits, isUsd) other than
    ///         Arc's USDC is refused, though `deploy.usdc` is right.
    function test_J_gateRefusesAnotherQuoteUsdc() public {
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        c.quoteUsdc = _other(7);
        vm.expectRevert(_pinErr("quotes.USDC.address", c.quoteUsdc, ArcK.USDC));
        h.requireReady(c);
    }

    /// @notice (j): `addresses.create2Deployer` other than the canonical CREATE2 deployer (spec §10) is refused.
    function test_J_gateRefusesAnotherCreate2Deployer() public {
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        c.create2Deployer = _other(5);
        vm.expectRevert(_pinErr("addresses.create2Deployer", c.create2Deployer, ArcK.CREATE2_DEPLOYER));
        h.requireReady(c);
    }

    /// @notice (j): `addresses.argusFeeOnTransferException` other than the ARGUS token (measure.py) is refused.
    function test_J_gateRefusesAnotherArgusFeeOnTransferException() public {
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        c.argusFeeOnTransferException = _other(6);
        vm.expectRevert(
            _pinErr("addresses.argusFeeOnTransferException", c.argusFeeOnTransferException, ArcK.ARGUS_TOKEN)
        );
        h.requireReady(c);
    }

    string internal constant J_SINGLETON_ERR =
        "Portal9: config safeChecks lists a singleton (address, version, code hash) that is not a canonical Safe deployment (PH-7, (j))";
    string internal constant J_HANDLER_ERR =
        "Portal9: config safeChecks lists a fallback handler (address, version, code hash) that is not a canonical Safe deployment (PH-7, (j))";
    string internal constant J_PROXY_ERR =
        "Portal9: config safeChecks lists a proxy (version, code hash) that is not a canonical SafeProxy runtime (PH-7, (j))";

    /// @notice (j): a safeChecks singleton row that is not canonical is refused, even unused by this Safe (every Safe
    ///         check still passes), and a canonical address with another version or code hash is not canonical.
    function test_J_gateRefusesANonCanonicalSingletonRow() public {
        IA3MockSafeSingleton s = _goodSafe();
        Portal9Cfg memory c = _cfg(address(s));
        _passes(c); // control
        address[] memory a = new address[](3);
        string[] memory v = new string[](3);
        bytes32[] memory hs = new bytes32[](3);
        for (uint256 i; i < 2; ++i) {
            (a[i], v[i], hs[i]) = (c.safeSingletons[i], c.safeSingletonVersions[i], c.safeSingletonCodeHashes[i]);
        }
        (a[2], v[2], hs[2]) = (address(0xBEEF), "1.4.1", _code(address(0xBEEF), singletonCode)); // not canonical
        (c.safeSingletons, c.safeSingletonVersions, c.safeSingletonCodeHashes) = (a, v, hs);
        (bool[] memory ok,) = h.safeChecks(c);
        for (uint256 i; i < ok.length; ++i) {
            assertTrue(ok[i], "every Safe check still passes");
        }
        vm.expectRevert(bytes(J_SINGLETON_ERR));
        h.requireReady(c);
        a[2] = SINGLETON_150; // a canonical address, listed as 1.4.1 (it is 1.5.0)
        vm.expectRevert(bytes(J_SINGLETON_ERR));
        h.requireReady(c);
        (v[2], hs[2]) = ("1.5.0", bytes32(uint256(1))); // the right version, another code hash
        vm.expectRevert(bytes(J_SINGLETON_ERR));
        h.requireReady(c);
        hs[2] = c.safeSingletonCodeHashes[1]; // the whole canonical row again: a duplicate, admitted
        h.requireReady(c);
    }

    /// @notice (j): a safeChecks fallback-handler row that is not canonical is refused, even unused by this Safe.
    function test_J_gateRefusesANonCanonicalHandlerRow() public {
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        address[] memory a = new address[](3);
        string[] memory v = new string[](3);
        bytes32[] memory hs = new bytes32[](3);
        for (uint256 i; i < 2; ++i) {
            (a[i], v[i], hs[i]) =
                (c.safeFallbackHandlers[i], c.safeFallbackHandlerVersions[i], c.safeFallbackHandlerCodeHashes[i]);
        }
        (a[2], v[2], hs[2]) = (address(0xFB999), "1.4.1", _code(address(0xFB999), hex"60056000f3"));
        (c.safeFallbackHandlers, c.safeFallbackHandlerVersions, c.safeFallbackHandlerCodeHashes) = (a, v, hs);
        (bool[] memory ok,) = h.safeChecks(c);
        for (uint256 i; i < ok.length; ++i) {
            assertTrue(ok[i], "every Safe check still passes");
        }
        vm.expectRevert(bytes(J_HANDLER_ERR));
        h.requireReady(c);
        (a[2], hs[2]) = (HANDLER_141, keccak256(HANDLER_150_CODE)); // a canonical address with another code hash
        vm.expectRevert(bytes(J_HANDLER_ERR));
        h.requireReady(c);
    }

    /// @notice (j): a safeChecks proxy row that is not a canonical SafeProxy runtime is refused, even unused.
    function test_J_gateRefusesANonCanonicalProxyRow() public {
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        string[] memory v = new string[](3);
        bytes32[] memory hs = new bytes32[](3);
        (v[0], hs[0]) = (c.safeProxyVersions[0], c.safeProxyCodeHashes[0]);
        (v[1], hs[1]) = (c.safeProxyVersions[1], c.safeProxyCodeHashes[1]);
        (v[2], hs[2]) = ("1.4.1", keccak256("another proxy runtime"));
        (c.safeProxyVersions, c.safeProxyCodeHashes) = (v, hs);
        (bool[] memory ok,) = h.safeChecks(c);
        for (uint256 i; i < ok.length; ++i) {
            assertTrue(ok[i], "every Safe check still passes");
        }
        vm.expectRevert(bytes(J_PROXY_ERR));
        h.requireReady(c);
        hs[2] = c.safeProxyCodeHashes[1]; // the v1.5.0 runtime, labelled 1.4.1
        vm.expectRevert(bytes(J_PROXY_ERR));
        h.requireReady(c);
    }

    /// @notice (j): with the PRODUCTION canonical rows (`Portal9ArcConstants`, no test override), the committed config
    ///         passes every Arc pin, each pinned field changed alone is refused, and the offline stand-in singletons
    ///         and handlers the other tests use are refused (so they pass only through the harness's stand-in rows).
    function test_J_productionPinsAdmitTheCommittedConfigOnly() public {
        h.useArcCanon(true);
        Portal9Cfg memory k = h.load(string.concat(vm.projectRoot(), DEPLOY_DIR, "portal9-deploy-config.json"));
        h.requireArcPins(k); // control
        assertEq(k.safeSingletons.length, 4, "the committed config lists all four canonical singletons");
        Portal9Cfg memory c = h.load(string.concat(vm.projectRoot(), DEPLOY_DIR, "portal9-deploy-config.json"));
        c.chainId = 1;
        vm.expectRevert(bytes("Portal9: config chainId is not Arc mainnet's 5042 (Portal9ArcConstants, (j))"));
        h.requireArcPins(c);
        c.chainId = k.chainId;
        c.poolManager = address(0x8366);
        vm.expectRevert(_pinErr("addresses.poolManager", c.poolManager, ArcK.POOL_MANAGER));
        h.requireArcPins(c);
        c.poolManager = k.poolManager;
        c.safeSingletonCodeHashes[3] = c.safeSingletonCodeHashes[2]; // SafeL2 1.5.0 with Safe 1.5.0's code hash
        vm.expectRevert(bytes(J_SINGLETON_ERR));
        h.requireArcPins(c);
        c.safeSingletonCodeHashes[3] = k.safeSingletonCodeHashes[3];
        c.safeFallbackHandlerVersions[0] = "1.5.0"; // the v1.4.1 handler labelled 1.5.0
        vm.expectRevert(bytes(J_HANDLER_ERR));
        h.requireArcPins(c);
        c.safeFallbackHandlerVersions[0] = "1.4.1";
        c.safeProxyCodeHashes[0] = c.safeProxyCodeHashes[1];
        vm.expectRevert(bytes(J_PROXY_ERR));
        h.requireArcPins(c);
        c.safeProxyCodeHashes[0] = k.safeProxyCodeHashes[0];
        h.requireArcPins(c); // restored: passes again
        Portal9Cfg memory s = _cfg(address(_goodSafe()));
        vm.expectRevert(bytes(J_SINGLETON_ERR));
        h.requireReady(s);
    }

    /// @notice (j) M's ruling 2: `teamWallet` may be the Safe. The gate admits it (only the deployer and the pauser
    ///         must not be the Safe), and the FeeRouter's constructor and `setWallets` take any non-zero address.
    function test_J_gateAdmitsTheSafeAsTeamWallet() public {
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        c.teamWallet = c.safe;
        h.requireNonNull(c);
        _passes(c);
        c.safe = address(_goodSafe150());
        c.teamWallet = c.safe;
        _onlyTheVersionRefuses(c); // round 8 T2: the Safe as team wallet passes; the v1.5.0 Safe is refused by check 15
    }

    /// @notice (j): the canary trade's PERMIT2 is the generated constant, Arc's canonical Permit2 (spec v2.26 header).
    function test_J_canaryPermit2IsArcs() public {
        IA3CanaryPermit2Probe p = new IA3CanaryPermit2Probe();
        assertEq(p.permit2(), ArcK.PERMIT2);
        assertEq(ArcK.PERMIT2, 0x000000000022D473030F116dDEE9F6B43aC78BA3);
    }

    // ================================================================ (j) offline entry points (env: run from IAM2)
    function _fixture(string memory name) internal view returns (string memory) {
        return string.concat(vm.projectRoot(), "/test/ia/fixtures/", name);
    }

    function _runRefuses(address[] memory scripts, string memory config, bytes memory err) internal {
        string memory prev =
            vm.envOr("PORTAL9_CONFIG", string.concat(vm.projectRoot(), DEPLOY_DIR, "portal9-deploy-config.json"));
        vm.setEnv("PORTAL9_CONFIG", config);
        for (uint256 i; i < scripts.length; ++i) {
            (bool ok, bytes memory r) = scripts[i].call(abi.encodeWithSignature("run()"));
            assertFalse(ok, vm.toString(i));
            assertEq(r, abi.encodeWithSignature("Error(string)", string(err)), vm.toString(i));
        }
        vm.setEnv("PORTAL9_CONFIG", prev);
    }

    /// @notice (j) review rounds 1 (M1) and 2: the offline entry points (both predictions and the Safe bundle) refuse
    ///         a config not pinned to Arc, before reading the predicted file; the Safe bundle also refuses one whose
    ///         measured values differ. Fixtures: the committed config with stand-in inputs (so `_requireNonNull`
    ///         passes) and ONE value changed (test/ia/fixtures/j-*.json). Called from
    ///         `test_IAM2_refusesANullSafeCreationTxWhereverTheSafeIsSet` (the env is process-wide).
    function _offlineEntryPointsRefuseUnpinnedConfigs() internal {
        Portal9Cfg memory k = h.load(_fixture("j-unpinned-config.json"));
        h.requireNonNull(k); // the inputs alone pass
        address[] memory s3 = new address[](3);
        (s3[0], s3[1], s3[2]) =
            (address(new PredictPortal9Line()), address(new PredictPortal9Portal()), address(new Portal9SafeBundle()));
        _runRefuses(s3, _fixture("j-unpinned-config.json"), _pinErr("addresses.poolManager", k.poolManager, ArcK.POOL_MANAGER));
        // round 2 L-a: `quotes.USDC.address` is loaded from its own key (deploy.usdc is right in this fixture)
        k = h.load(_fixture("j-quoteusdc-config.json"));
        assertEq(k.usdc, ArcK.USDC);
        _runRefuses(s3, _fixture("j-quoteusdc-config.json"), _pinErr("quotes.USDC.address", k.quoteUsdc, ArcK.USDC));
        // round 2: the bundle pins what it sends on chain; the predictions do not read it
        k = h.load(_fixture("j-unmeasured-config.json"));
        h.useArcCanon(true); // the production safeChecks rows (the fixture's are the committed, canonical ones)
        h.requireArcPins(k); // every Arc pin passes: only the measured value differs
        h.useArcCanon(false);
        address[] memory s1 = new address[](1);
        s1[0] = address(new Portal9SafeBundle());
        _runRefuses(s1, _fixture("j-unmeasured-config.json"), bytes(_measuredErr(".zapPoolWhitelist")));
    }

    function _measuredErr(string memory path) internal pure returns (string memory) {
        return string.concat("Portal9: config ", path, " is not Arc's measured value (Portal9ArcConstants, (j))");
    }

    /// @notice (j) review round 2: `_requireMeasuredPins` admits the committed config, and refuses each measured value
    ///         the Safe bundles send, changed alone: a quote's address, isUsd, admitAtDeploy, flags, band, the quote
    ///         order, a price pool's factory, pool and v4 key, a venue, a DEX factory and its kind id, a basket
    ///         constituent, and the Zap whitelist.
    function test_J_measuredPinsRefuseEachChangedValue() public {
        Portal9Cfg memory k = h.load(string.concat(vm.projectRoot(), DEPLOY_DIR, "portal9-deploy-config.json"));
        h.requireMeasuredPins(k); // control
        string memory j = k.json;
        string[23] memory from = [
            string('"address": "0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1"'),
            '"isUsd": false',
            '"admitAtDeploy": true',
            '"flags": 2',
            '"maxDeviationBps": 25',
            '"quoteOrder": [\n    "USDC",\n    "EURC"',
            '"pool": "0x6F302dECb49fB30B2D2c609BDD16e04e7Dd096FC"',
            '"fee": 0,',
            '"tickSpacing": 0,',
            '"factory": "0x89e5db8b5aa49aa85ac63f691524311aeb649eba"',
            '"kindId": 0',
            '"kind": "UNI_V4_SPOT"',
            '"0x6A3bAcAa6493734c1Ac221EBF42CF530A96C1e02"\n  ]',
            '"constituentAddresses": [\n        "0x3600000000000000000000000000000000000000",\n        "0xeCe5cA8bf9220718E5727754026757512212cb3c"',
            '"factory": "0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03"',
            '"currency1": "0x0000000000000000000000000000000000000000"',
            '"hooks": "0x0000000000000000000000000000000000000000"',
            '"kind": "UNI_V3_TWAP",\n      "factory": "0xf0db7b58379503491d857dB50AC9ece64c653918"',
            '"symbol": "bUSDC-ARGUS"',
            '"name": "USDC/ARGUS 50/50"',
            '"launchFee": 0',
            '"treasuryBps": 3000',
            ',\n    "GBPA"\n  ]'
        ];
        string[23] memory to = [
            string('"address": "0xbef5f6d51cb62b58e6a8f77868681825c6fe21c2"'),
            '"isUsd": true',
            '"admitAtDeploy": false',
            '"flags": 0',
            '"maxDeviationBps": 2500',
            '"quoteOrder": [\n    "EURC",\n    "USDC"',
            '"pool": "0x6f302decb49fb30b2d2c609bdd16e04e7dd096fd"',
            '"fee": 1,',
            '"tickSpacing": 1,',
            '"factory": "0x89e5db8b5aa49aa85ac63f691524311aeb649ebb"',
            '"kindId": 1',
            '"kind": "UNI_V3_TWAP"',
            '"0x6a3bacaa6493734c1ac221ebf42cf530a96c1e03"\n  ]',
            '"constituentAddresses": [\n        "0x3600000000000000000000000000000000000000",\n        "0xece5ca8bf9220718e5727754026757512212cb3d"',
            '"factory": "0xb89df768af2cfe637ceb352c587fe8edaf491d04"',
            '"currency1": "0x0000000000000000000000000000000000000001"',
            '"hooks": "0x0000000000000000000000000000000000000001"',
            '"kind": "UNI_V3_TWAP",\n      "factory": "0xf0db7b58379503491d857db50ac9ece64c653919"',
            '"symbol": "bUSDC-ARGUZ"',
            '"name": "USDC/ARGUS 60/40"',
            '"launchFee": 1',
            '"treasuryBps": 3001',
            ' ]'
        ];
        string[23] memory at = [
            string(".quotes.EURC.address"),
            ".quotes.EURC.isUsd",
            ".quotes.USDC.admitAtDeploy",
            ".quotes.ARGUS.flags",
            ".quotes.cirBTC.maxDeviationBps", // run A17: EURC's band is 0 again, so cirBTC's 25 is the first
            ".quoteOrder[0]",
            ".quotes.WETH.pricePools[0]",
            ".quotes.EURC.pricePools[0]",
            ".quotes.EURC.pricePools[0]",
            ".line.dexFactories[2]",
            ".line.dexFactories[2]",
            ".priceVenues[2]",
            ".zapPoolWhitelist",
            ".baskets[1].constituentAddresses",
            ".quotes.cirBTC.pricePools[1]", // run A17: the first Aero Lite pool (EURC's route is its v3 pool alone)
            ".quotes.EURC.pricePools[0]",
            ".quotes.EURC.pricePools[0]",
            ".priceVenues[0]",
            ".baskets[1].symbol",
            ".baskets[1].name",
            ".line.launchFee",
            ".line.treasuryBps",
            ".quoteOrder"
        ];
        for (uint256 i; i < from.length; ++i) {
            string memory bad = vm.replace(j, from[i], to[i]);
            assertTrue(keccak256(bytes(bad)) != keccak256(bytes(j)), string.concat("case did not apply: ", vm.toString(i)));
            k.json = bad;
            (bool ok, bytes memory r) = address(h).call(abi.encodeCall(h.requireMeasuredPins, (k)));
            assertFalse(ok, vm.toString(i));
            assertEq(r, abi.encodeWithSignature("Error(string)", _measuredErr(at[i])), vm.toString(i));
        }
        k.json = j;
        h.requireMeasuredPins(k); // restored
    }

    /// @notice Run A18 item 2 (M's run-A18 brief, 2026-10-27): Aero's full-launch CL factory 0x7F83 is a KNOWN venue of
    ///         the AERO_LITE_TWAP kind, but a POST-DEPLOY one (`Portal9ArcConstants.postDeployVenues()`): the deploy gate
    ///         keeps refusing it in bundle 1's `priceVenues` (in place of Aero Lite, or as a fourth venue) and in any
    ///         route pool; the Safe approves it after the deploy by its own batch (runbook 6.7).
    function test_A18_measuredPinsRefuseThePostDeployVenue() public {
        Portal9Cfg memory k = h.load(string.concat(vm.projectRoot(), DEPLOY_DIR, "portal9-deploy-config.json"));
        h.requireMeasuredPins(k); // control
        string memory j = k.json;
        ArcK.KnownVenue[] memory post = ArcK.postDeployVenues();
        assertEq(post.length, 1);
        assertEq(post[0].factory, 0x7F83235643181E440433400a027618Cd50879751);
        assertEq(post[0].kind, "AERO_LITE_TWAP");
        ArcK.Venue[] memory dep = ArcK.priceVenues();
        for (uint256 i; i < dep.length; ++i) {
            assertTrue(dep[i].factory != post[0].factory, "a post-deploy venue is never a deploy venue");
        }
        string[3] memory from = [
            string('"kind": "AERO_LITE_TWAP",\n      "factory": "0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03"'),
            '"venue": "AERO_LITE_TWAP",\n          "factory": "0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03"',
            '"reader": "ArgusV6UniV4SpotReader"\n    }'
        ];
        string[3] memory to = [
            string('"kind": "AERO_LITE_TWAP",\n      "factory": "0x7F83235643181E440433400a027618Cd50879751"'),
            '"venue": "AERO_LITE_TWAP",\n          "factory": "0x7F83235643181E440433400a027618Cd50879751"',
            '"reader": "ArgusV6UniV4SpotReader"\n    },\n    {\n      "kind": "AERO_LITE_TWAP",\n      "factory": '
            '"0x7F83235643181E440433400a027618Cd50879751",\n      "reader": "ArgusV6AeroLiteTwapReader"\n    }'
        ];
        string[3] memory at = [string(".priceVenues[1]"), ".quotes.cirBTC.pricePools[1]", ".priceVenues"];
        for (uint256 i; i < from.length; ++i) {
            string memory bad = vm.replace(j, from[i], to[i]);
            assertTrue(keccak256(bytes(bad)) != keccak256(bytes(j)), string.concat("case did not apply: ", vm.toString(i)));
            k.json = bad;
            (bool ok, bytes memory r) = address(h).call(abi.encodeCall(h.requireMeasuredPins, (k)));
            assertFalse(ok, vm.toString(i));
            assertEq(r, abi.encodeWithSignature("Error(string)", _measuredErr(at[i])), vm.toString(i));
        }
    }

    /// @notice Run D3 (T2): the v4 quote add-on's kinds are refused at deploy as 0x7F83 is: in bundle 1's `priceVenues`, as
    ///         a fourth venue, and in any route pool. `addonKinds` is generated; the addresses depend on the Safe.
    function test_D3_measuredPinsRefuseTheAddonKinds() public {
        Portal9Cfg memory k = h.load(string.concat(vm.projectRoot(), DEPLOY_DIR, "portal9-deploy-config.json"));
        h.requireMeasuredPins(k); // control
        string memory j = k.json;
        string[] memory kinds = ArcK.addonKinds();
        assertEq(kinds.length, 2);
        assertEq(kinds[0], "V4_RECORDED_TWAP");
        assertEq(kinds[1], "SAFE_SET_PRICE");
        ArcK.Venue[] memory dep = ArcK.priceVenues();
        for (uint256 x; x < kinds.length; ++x) {
            for (uint256 i; i < dep.length; ++i) {
                assertTrue(keccak256(bytes(dep[i].kind)) != keccak256(bytes(kinds[x])), "an add-on kind is never a deploy venue");
            }
            string[3] memory from = [
                string('"kind": "AERO_LITE_TWAP",\n      "factory": "0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03"'),
                '"reader": "ArgusV6UniV4SpotReader"\n    }',
                '"venue": "AERO_LITE_TWAP",\n          "factory": "0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03"'
            ];
            string[3] memory to = [
                string.concat('"kind": "', kinds[x], '",\n      "factory": "0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03"'),
                string.concat(
                    '"reader": "ArgusV6UniV4SpotReader"\n    },\n    {\n      "kind": "',
                    kinds[x],
                    '",\n      "factory": "0x0000000000000000000000000000000000000abc",\n      "reader": "R"\n    }'
                ),
                string.concat('"venue": "', kinds[x], '",\n          "factory": "0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03"')
            ];
            for (uint256 i; i < from.length; ++i) {
                string memory bad = vm.replace(j, from[i], to[i]);
                assertTrue(keccak256(bytes(bad)) != keccak256(bytes(j)), string.concat("case did not apply: ", vm.toString(i)));
                k.json = bad;
                (bool ok,) = address(h).call(abi.encodeCall(h.requireMeasuredPins, (k)));
                assertFalse(ok, string.concat(kinds[x], " case ", vm.toString(i)));
            }
        }
    }

    /// @notice (j) r2 verify: the Safe bundle refuses a predicted line that is not this config's CREATE2 predictions,
    ///         so a wallet (or any constructor argument) edited after the predictions cannot reach `setWallets`.
    function test_J_bundleRequiresThePredictedLineOfThisConfig() public {
        Portal9Cfg memory k = h.load(_fixture("j-unmeasured-config.json")); // filled inputs, Arc's infrastructure
        Portal9Line memory l = h.lineSpec(k);
        h.requireLineIsPredicted(k, l); // control
        bytes memory err = bytes(
            "Portal9: the predicted file's line is not this config's CREATE2 predictions (a constructor argument changed?) ((j))"
        );
        k.buybackWallet = address(0xB0B1); // edited after the predictions: FeeRouter's constructor args differ
        vm.expectRevert(err);
        h.requireLineIsPredicted(k, l);
        k = h.load(_fixture("j-unmeasured-config.json"));
        l.zap = address(0x2A9); // a predicted file edited by hand
        vm.expectRevert(err);
        h.requireLineIsPredicted(k, l);
    }

    /// @notice Vesting vault V5 (design E15): the vault is a stage-A contract, so the loader refuses a config that
    ///         still names the old `addresses.lockVault` input (even null: the key itself is stale; the fixture is a
    ///         pre-V5 config's head, all the loader reads before the key), and a V5 config (no such key) loads. The stage-A line spec puts the vault fourth, built from `(Safe)`.
    function test_V5_loaderRefusesALockVaultInput() public {
        vm.expectRevert(
            bytes(
                "Portal9: config addresses.lockVault is gone since Vesting vault V5 (the vault is deployed at stage A, constructor (Safe)): remove the key"
            )
        );
        h.load(_fixture("v5-lockvault-config.json"));
        Portal9Cfg memory k = h.load(_fixture("j-unmeasured-config.json")); // control: filled inputs, no lockVault
        Portal9Line memory l = h.lineSpec(k);
        bytes memory init = bytes.concat(type(ArgusV6VestingVault).creationCode, abi.encode(k.safe));
        bytes32 salt = vm.parseJsonBytes32(k.json, ".deploy.salts.VestingVault");
        assertEq(
            l.vestingVault,
            address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), k.create2Deployer, salt, keccak256(init)))))),
            "the vault: CREATE2 of ArgusV6VestingVault(Safe) with deploy.salts.VestingVault"
        );
    }

    /// @notice Vesting vault V5: a predicted file that names a `lockVault` input predates V5 and is refused.
    function test_V5_predictedFileWithALockVaultInputIsRefused() public {
        Portal9Cfg memory k = h.load(_fixture("j-unmeasured-config.json"));
        string memory head = string.concat(
            '{"chainId":5042,"deployer":"', vm.toString(k.deployer), '","safe":"', vm.toString(k.safe), '"'
        );
        h.requirePredictedMatches(k, string.concat(head, "}")); // control
        vm.expectRevert(bytes("Portal9: the predicted file names a lockVault input: it predates Vesting vault V5 (re-run predict)"));
        h.requirePredictedMatches(k, string.concat(head, ',"lockVault":"0x000000000000000000000000000000000000a005"}'));
    }

    string internal constant SAFE_CREATION_TX_NULL =
        "Portal9: config addresses.safeCreationTx is null - record the Safe's creation transaction and verify it (tools/portal9-deploy safe-creation) before running (IA-F3b)";
    string internal constant DEPLOY_DIR = "/../docs/portal9/deploy/";

    /// @notice IA-F3b Q1 (M's answer, IA-M2): wherever `addresses.safe` is set, a null `addresses.safeCreationTx` is
    ///         refused, at every entry point. (1) In memory: `_requireNonNull` and `_requireReady` refuse it; a null
    ///         Safe is still refused first. (2) At load: the anvil rehearsal config has a nonzero placeholder Safe and no creation
    ///         transaction; each of the 12 script entry points (both stages and their predictions, the Safe bundle, both
    ///         checkers, the five canary scripts) refuses it. (3) The committed config (Safe and creation transaction both set, or both null) loads. (4) The
    ///         decoder: null is 0, a hash is itself, anything else refuses.
    function test_IAM2_refusesANullSafeCreationTxWhereverTheSafeIsSet() public {
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        h.requireReady(c);
        c.safeCreationTx = bytes32(0);
        vm.expectRevert(bytes(SAFE_CREATION_TX_NULL));
        h.requireNonNull(c);
        vm.expectRevert(bytes(SAFE_CREATION_TX_NULL));
        h.requireReady(c);
        c.safe = address(0);
        vm.expectRevert(bytes("Portal9: config address safe is null - fill it before running"));
        h.requireNonNull(c);

        string memory anvil = string.concat(vm.projectRoot(), DEPLOY_DIR, "portal9-deploy-config.anvil.json");
        string memory json = vm.readFile(anvil);
        assertTrue(abi.decode(vm.parseJson(json, ".addresses.safe"), (address)) != address(0), "anvil: a nonzero placeholder");
        assertEq(h.hash(json, ".addresses.safeCreationTx"), bytes32(0), "anvil: no creation transaction");
        vm.expectRevert(bytes(SAFE_CREATION_TX_NULL));
        h.load(anvil);

        string memory committed = string.concat(vm.projectRoot(), DEPLOY_DIR, "portal9-deploy-config.json");
        Portal9Cfg memory k = h.load(committed);
        // Round 10: the committed config is filled (3624e381), so it loads with both set; unfilled, with neither.
        assertEq(k.safe == address(0), k.safeCreationTx == bytes32(0), "committed: a Safe and its creation transaction go together, and it loads");

        address[12] memory scripts = [
            address(new PredictPortal9Line()),
            address(new DeployPortal9Line()),
            address(new PredictPortal9Portal()),
            address(new DeployPortal9Portal()),
            address(new Portal9SafeBundle()),
            address(new CheckPortal9()),
            address(new CheckPortal9Portal()),
            address(new CanaryPortal9SafeBundles()),
            address(new CanaryPortal9Trade()),
            address(new CanaryPortal9Status()),
            address(new CanaryPortal9Crank()),
            address(new CanaryPortal9Claim())
        ];
        string memory prev = vm.envOr("PORTAL9_CONFIG", committed);
        vm.setEnv("PORTAL9_CONFIG", anvil);
        for (uint256 i; i < scripts.length; ++i) {
            (bool ok, bytes memory r) = scripts[i].call(abi.encodeWithSignature("run()"));
            assertFalse(ok, vm.toString(i));
            assertEq(r, abi.encodeWithSignature("Error(string)", SAFE_CREATION_TX_NULL), vm.toString(i));
        }
        vm.setEnv("PORTAL9_CONFIG", prev);
        // (j) review round 2 M-a: the only other test that sets PORTAL9_CONFIG runs here, in sequence (forge runs a
        // contract's tests in parallel threads and the environment is process-wide).
        _offlineEntryPointsRefuseUnpinnedConfigs();

        bytes32 tx_ = 0x4c636e7c00000000000000000000000000000000000000000000000000000001;
        assertEq(h.hash('{"t":null}', ".t"), bytes32(0));
        assertEq(h.hash('{"t":"0x4c636e7c00000000000000000000000000000000000000000000000000000001"}', ".t"), tx_);
        vm.expectRevert(bytes("Portal9: config .t is not null or a 32-byte hash"));
        h.hash('{"t":"0x4c636e7c"}', ".t");
    }
}
