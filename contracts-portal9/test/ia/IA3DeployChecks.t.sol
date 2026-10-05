// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Portal9DeployBase, Portal9Cfg} from "../../script/Portal9DeployBase.sol";

/// @notice Exposes the deploy scripts' fail-closed gate (`_requireReady`, v2.18 Q6; IA3-005) and its Safe checks.
contract IA3DeployHarness is Portal9DeployBase {
    function requireReady(Portal9Cfg memory c) external view {
        _requireReady(c);
    }

    function requireNonNull(Portal9Cfg memory c) external pure {
        _requireNonNull(c);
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

/// @notice OFFLINE stand-in with a Safe v1.4.1 / v1.5.0 proxy's observable shape: the singleton in slot 0 (as
///         `SafeProxy` stores it), the four views the gate reads, each configurable, and the guard (and v1.5.0 module
///         guard) slots written by the test. The fork tests (test/deploy/fork) use real Safe v1.4.1 and v1.5.0 proxies
///         from Arc's SafeProxyFactory contracts instead.
contract IA3MockSafe {
    address internal singleton; // slot 0, as in SafeProxy
    address[] internal owners;
    uint256 internal threshold;
    address internal module;
    string internal version = "1.4.1";
    bool internal ownersRevert;
    bool internal modulesRevert;

    constructor(address singleton_, address[] memory owners_, uint256 threshold_) {
        singleton = singleton_;
        owners = owners_;
        threshold = threshold_;
    }

    function set(address module_, string memory version_, bool ownersRevert_, bool modulesRevert_) external {
        module = module_;
        version = version_;
        ownersRevert = ownersRevert_;
        modulesRevert = modulesRevert_;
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

/// @title IA3DeployChecks - IA3-005 regression tests on the deploy path (were the IA-3 PoCs; IA_SCOPE §9.2). OFFLINE.
/// @notice v2.24 §0.16: `_requireReady` (every deploy, bundle-on-chain and canary entry point, and the checker's run)
///         refuses unless the Safe is a Safe proxy: `getOwners` answers (no silent skip), the deploy key is not an
///         owner, threshold >= 2, no module, no guard, slot 0 is a singleton from the config's `safeChecks`, and
///         `VERSION()` is that singleton's recorded version. IA-R3b (M's Q1 answer): the versions are 1.4.1 and 1.5.0
///         only (compiled in), and a v1.5.0 proxy has no module guard. IA-R3c: the singleton's and a non-zero
///         handler's code hash equal the config's, the module-guard slot is empty on every version, and no
///         `addresses.hotKeys` entry (nor, IA-R3d, a non-null canaryTrader or keeper) is an owner. One test per refusal, one control per version that passes, and the
///         two flipped PoCs.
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

    function setUp() public {
        h = new IA3DeployHarness();
    }

    /// @dev A config whose every required address is non-null and has code where `_requireReady` wants code.
    function _cfg(address safe) internal returns (Portal9Cfg memory c) {
        address code = address(new IA3NotASafe());
        c.chainId = block.chainid;
        c.safe = safe;
        c.pauser = address(0x9A05);
        c.deployer = DEPLOYER;
        c.buybackWallet = address(0xB0B0);
        c.teamWallet = address(0x7EA0);
        c.lockVault = code;
        c.create2Deployer = code;
        c.poolManager = code;
        c.positionManager = code;
        c.universalRouter = address(0x4F);
        c.argusFeeOnTransferException = address(0xA4);
        c.usdc = address(0x3600000000000000000000000000000000000000);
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
        c.safeSingletonCodeHashes[0] = _code(SINGLETON, hex"60016000f3");
        c.safeSingletonCodeHashes[1] = _code(SINGLETON_150, hex"60026000f3");
        c.safeFallbackHandlerCodeHashes = new bytes32[](2);
        c.safeFallbackHandlerCodeHashes[0] = _code(HANDLER_141, hex"60036000f3");
        c.safeFallbackHandlerCodeHashes[1] = _code(HANDLER_150, hex"60046000f3");
    }

    function _code(address a, bytes memory code) internal returns (bytes32) {
        vm.etch(a, code);
        return a.codehash;
    }

    function _setHandler(IA3MockSafe s, address handler) internal {
        vm.store(address(s), HANDLER_SLOT, bytes32(uint256(uint160(handler))));
    }

    /// @dev 2-of-3, no module, no guard, singleton from the config, VERSION 1.4.1: the shape §7 / §10 step 1 ask for.
    function _goodSafe() internal returns (IA3MockSafe s) {
        s = new IA3MockSafe(SINGLETON, _owners(), 2);
    }

    /// @dev The same shape on the v1.5.0 singleton, answering VERSION() "1.5.0".
    function _goodSafe150() internal returns (IA3MockSafe s) {
        s = new IA3MockSafe(SINGLETON_150, _owners(), 2);
        s.set(address(0), "1.5.0", false, false);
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

    // ================================================================ control
    function test_IA3_005_requireReadyAcceptsASafeV141Shape() public {
        _passes(_cfg(address(_goodSafe())));
    }

    /// @notice IA-R3b Q1: a v1.5.0 proxy (v1.5.0 singleton, VERSION() 1.5.0, no module guard) passes.
    function test_IA_R3b_requireReadyAcceptsASafeV150Shape() public {
        _passes(_cfg(address(_goodSafe150())));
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
        IA3MockSafe s = _goodSafe();
        s.set(address(0), "1.4.1", true, false);
        _refuses(_cfg(address(s)), 0);
    }

    function test_IA3_005_refusesNoOwners() public {
        IA3MockSafe s = new IA3MockSafe(SINGLETON, new address[](0), 2);
        _refuses(_cfg(address(s)), 0);
    }

    function test_IA3_005_refusesTheDeployKeyAsAnOwner() public {
        address[] memory o = new address[](3);
        o[0] = address(0x0A11CE);
        o[1] = DEPLOYER;
        o[2] = address(0x0C0C);
        _refuses(_cfg(address(new IA3MockSafe(SINGLETON, o, 2))), 1);
    }

    /// @notice IA-R3b Q3: the deploy gate (not only the checker) refuses a pauser that is a Safe owner.
    function test_IA_R3b_refusesThePauserAsAnOwner() public {
        address[] memory o = _owners();
        o[2] = address(0x9A05); // _cfg's pauser
        _refuses(_cfg(address(new IA3MockSafe(SINGLETON, o, 2))), 9);
        IA3MockSafe s = new IA3MockSafe(SINGLETON_150, o, 2);
        s.set(address(0), "1.5.0", false, false);
        _refuses(_cfg(address(s)), 9);
    }

    function test_IA3_005_refusesThresholdOne() public {
        address[] memory o = new address[](3);
        o[0] = address(0x0A11CE);
        o[1] = address(0x0B0B);
        o[2] = address(0x0C0C);
        _refuses(_cfg(address(new IA3MockSafe(SINGLETON, o, 1))), 2);
    }

    function test_IA3_005_refusesAModule() public {
        IA3MockSafe s = _goodSafe();
        s.set(address(0xBAD0), "1.4.1", false, false);
        _refuses(_cfg(address(s)), 3);
    }

    function test_IA3_005_refusesGetModulesPaginatedReverting() public {
        IA3MockSafe s = _goodSafe();
        s.set(address(0), "1.4.1", false, true);
        _refuses(_cfg(address(s)), 3);
    }

    function test_IA3_005_refusesAGuard() public {
        IA3MockSafe s = _goodSafe();
        vm.store(address(s), GUARD_SLOT, bytes32(uint256(uint160(address(0x6A2D)))));
        _refuses(_cfg(address(s)), 4);
    }

    function test_IA3_005_refusesASingletonNotInTheConfig() public {
        address[] memory o = new address[](3);
        o[0] = address(0x0A11CE);
        o[1] = address(0x0B0B);
        o[2] = address(0x0C0C);
        _refuses(_cfg(address(new IA3MockSafe(address(0xBEEF), o, 2))), 5);
    }

    /// @notice A proxy of the v1.4.1 singleton that answers a version other than 1.4.1 ("1.3.0", or "1.5.0", which
    ///         is admitted but not this singleton's).
    function test_IA3_005_refusesAnotherVersion() public {
        IA3MockSafe s = _goodSafe();
        s.set(address(0), "1.3.0", false, false);
        _refuses(_cfg(address(s)), 6);
        s.set(address(0), "1.5.0", false, false);
        _refuses(_cfg(address(s)), 6);
    }

    /// @notice IA-R3b Q1: a proxy of the v1.5.0 singleton that answers another version.
    function test_IA_R3b_refusesAV150SingletonAnsweringAnotherVersion() public {
        IA3MockSafe s = _goodSafe150();
        s.set(address(0), "1.4.1", false, false);
        _refuses(_cfg(address(s)), 6);
        s.set(address(0), "1.5.1", false, false);
        _refuses(_cfg(address(s)), 6);
    }

    /// @notice IA-R3b Q1: a v1.5.0 proxy with a module guard (ModuleManager's MODULE_GUARD_STORAGE_SLOT) is refused.
    function test_IA_R3b_refusesAV150ModuleGuard() public {
        IA3MockSafe s = _goodSafe150();
        vm.store(address(s), MODULE_GUARD_SLOT, bytes32(uint256(uint160(address(0x6A2E)))));
        _refuses(_cfg(address(s)), 7);
    }

    /// @notice IA-R3c 2 (M's answer to IA-R3b Q5): the module-guard slot must be empty on a v1.4.1 Safe too.
    function test_IA_R3c_refusesAModuleGuardSlotOnV141() public {
        IA3MockSafe s = _goodSafe();
        Portal9Cfg memory c = _cfg(address(s));
        _passes(c);
        vm.store(address(s), MODULE_GUARD_SLOT, bytes32(uint256(uint160(address(0x6A2E)))));
        _refuses(c, 7);
    }

    /// @notice IA-R3c 1 (M's answer to IA-R3b Q2): the singleton at a listed address runs other code. Every other
    ///         check passes (the mock answers the views), so only the code hash refuses.
    function test_IA_R3c_refusesOtherCodeAtTheSingleton() public {
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        vm.etch(SINGLETON, hex"60ff6000f3");
        _refuses(c, 10);
        c = _cfg(address(_goodSafe150())); // re-etches SINGLETON's recorded code
        vm.etch(SINGLETON_150, hex"60ff6000f3");
        _refuses(c, 10);
        vm.etch(SINGLETON_150, ""); // no code at all
        _refuses(c, 10);
    }

    /// @notice IA-R3c 1: a listed fallback handler of the Safe's version that runs other code; zero needs no hash.
    function test_IA_R3c_refusesOtherCodeAtTheFallbackHandler() public {
        IA3MockSafe s = _goodSafe();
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
        _passes(c); // no handler: no code to compare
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
        _passes(c);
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

    /// @notice IA-R3b Q2: no handler (the mocks' default) passes, and so does each version's own handler.
    function test_IA_R3b_acceptsEachVersionsOwnFallbackHandler() public {
        IA3MockSafe s = _goodSafe();
        _setHandler(s, HANDLER_141);
        _passes(_cfg(address(s)));
        s = _goodSafe150();
        _setHandler(s, HANDLER_150);
        _passes(_cfg(address(s)));
    }

    /// @notice IA-R3b Q2: a handler the config does not list is refused.
    function test_IA_R3b_refusesAnUnlistedFallbackHandler() public {
        IA3MockSafe s = _goodSafe();
        _setHandler(s, address(0xBAD1));
        _refuses(_cfg(address(s)), 8);
        s = _goodSafe150();
        _setHandler(s, address(0xBAD1));
        _refuses(_cfg(address(s)), 8);
    }

    /// @notice IA-R3b Q2: the other version's handler is refused.
    function test_IA_R3b_refusesTheOtherVersionsFallbackHandler() public {
        IA3MockSafe s = _goodSafe();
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
        IA3MockSafe s = new IA3MockSafe(address(0x5161E130), _owners(), 2);
        s.set(address(0), "1.3.0", false, false);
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

    function test_IA3_005_refusesAnEmptySingletonList() public {
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        c.safeSingletons = new address[](0);
        vm.expectRevert(bytes("Portal9: config safeChecks.singletons is empty (IA3-005)"));
        h.requireNonNull(c);
        vm.expectRevert(bytes("Portal9: config safeChecks.singletons is empty (IA3-005)"));
        h.requireReady(c);
    }
}
