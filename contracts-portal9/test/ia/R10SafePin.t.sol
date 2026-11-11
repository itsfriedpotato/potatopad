// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Portal9DeployBase, Portal9Cfg, Portal9SafeCanon} from "../../script/Portal9DeployBase.sol";
import {Portal9ArcConstants as ArcK} from "../../script/Portal9ArcConstants.sol";
import {DeployPortal9Line} from "../../script/DeployPortal9Line.s.sol";

/// @notice Round 10: the deploy gate with the pin's internals exposed. As IA3DeployHarness: the creation check is
///         skipped (the Safes here are made in-process), the expected nonce is settable, and the canonical safeChecks
///         rows are the test's stand-in code at the canonical addresses.
contract R10Harness is Portal9DeployBase {
    uint256 public expectedSafeNonce;
    address[2] internal standInSingletons;
    address[2] internal standInHandlers;
    bytes32[4] internal standInHashes;

    /// @dev TEST-ONLY (Tooling D1 I6): these Safes are created in-process, so no RPC has their creation receipt.
    function _verifySafeCreation(Portal9Cfg memory) internal view override {}

    function setExpectedSafeNonce(uint256 n) external {
        expectedSafeNonce = n;
    }

    function _expectedSafeNonce() internal view override returns (uint256) {
        return expectedSafeNonce;
    }

    function setStandIns(address[2] memory singletons, address[2] memory handlers, bytes32[4] memory hashes) external {
        (standInSingletons, standInHandlers, standInHashes) = (singletons, handlers, hashes);
    }

    function _safeCanon() internal view override returns (Portal9SafeCanon memory k) {
        k = super._safeCanon();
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

    function safeChecks(Portal9Cfg memory c) external view returns (bool[] memory ok, string[] memory what) {
        (bool[N_SAFE_CHECKS] memory o, string[N_SAFE_CHECKS] memory w) = _safeChecks(c);
        ok = new bool[](N_SAFE_CHECKS);
        what = new string[](N_SAFE_CHECKS);
        for (uint256 i; i < N_SAFE_CHECKS; ++i) {
            (ok[i], what[i]) = (o[i], w[i]);
        }
    }

    function requireReady(Portal9Cfg memory c) external view {
        _requireReady(c);
    }

    function requireNonNull(Portal9Cfg memory c) external pure {
        _requireNonNull(c);
    }

    function pinProblem(Portal9Cfg memory c) external view returns (string memory) {
        return _safePinProblem(c);
    }

    function pinApplies(Portal9Cfg memory c) external pure returns (bool) {
        return _pinApplies(c);
    }

    function nonceBase(Portal9Cfg memory c) external pure returns (uint256) {
        return _safeNonceBaseOf(c);
    }

    function bundle2Ran(Portal9Cfg memory c, uint256 n) external pure returns (bool) {
        return _bundle2Ran(c, n);
    }

    function load(string memory path) external view returns (Portal9Cfg memory) {
        return _loadConfig(path);
    }

    function constants() external pure returns (string memory, string memory, string memory, string memory) {
        return (PIN_MODULES_WHY, PIN_HOT_OWNER_WHY, PIN_NONCE_WHY, PIN_NOT_RULED);
    }

    function pinWhys() external pure returns (string memory, string memory, string memory, string memory, string memory) {
        return (PIN_BAD_SHAPE, PIN_OWNERS_WHY, PIN_THRESHOLD_WHY, PIN_SINGLETON_WHY, PIN_HANDLER_WHY);
    }
}

/// @notice Stage A's expected nonce for a config (the production script's own override).
contract R10StageA is DeployPortal9Line {
    function _verifySafeCreation(Portal9Cfg memory) internal view override {}

    function expectedOf(Portal9Cfg memory c) external pure returns (uint256) {
        return _expectedSafeNonceOf(c);
    }
}

/// @notice A stand-in Safe SINGLETON that runs behind Arc's real v1.4.1 SafeProxy runtime (etched by the test), as
///         IA3MockSafeSingleton, with a real module LIST: `getModulesPaginated(start, pageSize)` answers as Safe
///         v1.4.1's ModuleManager does (at most pageSize entries; `next` the sentinel at the end, else the last
///         returned), and `setNext` can make it answer another `next`.
contract R10MockSafe {
    address internal singleton; // slot 0: SafeProxy's
    address[] internal owners;
    uint256 internal threshold;
    address[] internal modules;
    uint256 internal safeNonce;
    address internal nextOverride;

    function init(address[] memory owners_, uint256 threshold_) external {
        owners = owners_;
        threshold = threshold_;
    }

    function setOwners(address[] memory owners_, uint256 threshold_) external {
        owners = owners_;
        threshold = threshold_;
    }

    function setModules(address[] memory modules_) external {
        modules = modules_;
    }

    function setNonce(uint256 n) external {
        safeNonce = n;
    }

    function setNext(address n) external {
        nextOverride = n;
    }

    function getOwners() external view returns (address[] memory) {
        return owners;
    }

    function getThreshold() external view returns (uint256) {
        return threshold;
    }

    function nonce() external view returns (uint256) {
        return safeNonce;
    }

    function getModulesPaginated(address start, uint256 pageSize) external view returns (address[] memory m, address next) {
        require(start == address(0x1) && pageSize > 0, "GS105");
        uint256 n = modules.length < pageSize ? modules.length : pageSize;
        m = new address[](n);
        for (uint256 i; i < n; ++i) {
            m[i] = modules[i];
        }
        next = modules.length <= pageSize ? address(0x1) : m[n - 1];
        if (nextOverride != address(0)) next = nextOverride;
    }

    // forge-lint: disable-next-line(mixed-case-function)
    function VERSION() external pure returns (string memory) {
        return "1.4.1";
    }
}

/// @notice A stand-in Safe module with a settable key (`signer()`) and off switch (`paused()`), as the attest module's.
contract R10MockModule {
    address internal key;
    bool internal off;

    function set(address k, bool o) external {
        key = k;
        off = o;
    }

    function signer() external view returns (address) {
        return key;
    }

    function paused() external view returns (bool) {
        return off;
    }
}

/// @notice The same module with other code (one more function): only the code-hash check tells it apart.
contract R10MockModuleSibling is R10MockModule {
    function sibling() external pure returns (bool) {
        return true;
    }
}

/// @title R10SafePin - round 10 (owner ruling 2026-11-09): the deploy gate honours `.safePin` for the owner-ruled Safe
///        only, and only while every pinned fact holds. OFFLINE. The pinned Safe is Arc's real v1.4.1 SafeProxy
///        runtime etched at `Portal9ArcConstants.PINNED_OPS_SAFE`, over a stand-in singleton etched at the canonical
///        v1.4.1 SafeL2 address (the config and the canon list it with the stand-in's code hash), so the gate's logic
///        is tested, not a real Safe (that is `tools/deploy-config/test_safe_pin.py` CommittedPinLive, read-only on Arc).
contract R10SafePinTest is Test {
    R10Harness internal h;
    address internal constant SAFE = ArcK.PINNED_OPS_SAFE;
    address internal constant SINGLETON = 0x29fcB43b46531BcA003ddC8FCB67FFE91900C762; // canonical v1.4.1 SafeL2
    address internal constant SINGLETON_PLAIN = 0x41675C099F32341bf84BFc5382aF534df5C7461a; // canonical v1.4.1 Safe
    address internal constant SINGLETON_150 = address(0x5161E150); // stand-in v1.5.0 row (unused by the pin)
    address internal constant HANDLER = 0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99; // canonical v1.4.1 handler
    address internal constant HANDLER_150 = address(0xFB150);
    bytes internal constant HANDLER_CODE = hex"60036000f3";
    bytes internal constant HANDLER_150_CODE = hex"60046000f3";
    bytes32 internal constant HANDLER_SLOT = 0x6c9a6c4a39284e37ed1cf53d337577d14212a4870fb976a4366c693b939918d5;
    bytes32 internal constant GUARD_SLOT = 0x4a204f620c8c5ccdca3fd54d003badd85ba500436a431f0cbda4f558c93c34c8;
    address internal constant BUYBACK = address(0xB0B0B0);
    address internal constant OWNER2 = address(0x0B0B0B);
    address internal constant OWNER3 = address(0x0C0C0C);
    address internal constant MOD1 = address(0xA0D1);
    address internal constant MOD2 = address(0xA0D2);
    address internal constant MOD3 = address(0xA0D3);
    address internal constant DENIED = address(0xC505); // a leaked key the pin denies
    address internal constant ROTATED = address(0x5AFE); // a key that is not denied
    bytes internal constant PROXY_141 =
        hex"608060405273ffffffffffffffffffffffffffffffffffffffff600054167fa619486e0000000000000000000000000000000000000000000000000000000060003514156050578060005260206000f35b3660008037600080366000845af43d6000803e60008114156070573d6000fd5b3d6000f3fea264697066735822122003d1488ee65e08fa41e58e888a9865554c535f2c77126a82cb4c0f917f31441364736f6c63430007060033";
    string internal constant DEPLOY_DIR = "/../docs/portal9/deploy/";
    bytes internal mockCode;
    bytes internal moduleCode;
    string internal committedJson;

    function setUp() public {
        vm.chainId(ArcK.CHAIN_ID);
        committedJson = vm.readFile(string.concat(vm.projectRoot(), DEPLOY_DIR, "portal9-deploy-config.json"));
        vm.roll(vm.parseJsonUint(committedJson, ".measuredAtBlock"));
        h = new R10Harness();
        mockCode = address(new R10MockSafe()).code;
        vm.etch(SINGLETON, mockCode);
        vm.etch(SINGLETON_PLAIN, mockCode);
        vm.etch(SINGLETON_150, mockCode);
        vm.etch(HANDLER, HANDLER_CODE);
        vm.etch(HANDLER_150, HANDLER_150_CODE);
        moduleCode = address(new R10MockModule()).code;
        address[3] memory mods = [MOD1, MOD2, MOD3];
        for (uint256 i; i < 3; ++i) {
            vm.etch(mods[i], moduleCode);
            R10MockModule(mods[i]).set(ROTATED, false); // a key that is not the denied one, not paused
        }
        h.setStandIns(
            [SINGLETON, SINGLETON_150],
            [HANDLER, HANDLER_150],
            [keccak256(mockCode), keccak256(mockCode), keccak256(HANDLER_CODE), keccak256(HANDLER_150_CODE)]
        );
        assertEq(keccak256(PROXY_141), 0xd7d408ebcd99b2b70be43e20253d6d92a8ea8fab29bd3be7f55b10032331fb4c, "v1.4.1 proxy");
    }

    // ------------------------------------------------------------------------------------------------ fixtures
    function _owners() internal pure returns (address[] memory o) {
        o = new address[](3);
        (o[0], o[1], o[2]) = (BUYBACK, OWNER2, OWNER3);
    }

    function _mods(address a, address b) internal pure returns (address[] memory m) {
        m = new address[](2);
        (m[0], m[1]) = (a, b);
    }

    /// @dev The pinned Safe on chain: Arc's v1.4.1 SafeProxy at `at` over the stand-in at the canonical SafeL2, owners
    ///      buybackWallet + 2, threshold 2, modules MOD1, MOD2, nonce 16, the canonical v1.4.1 handler.
    function _safe(address at) internal returns (R10MockSafe s) {
        s = R10MockSafe(at);
        vm.etch(at, PROXY_141);
        vm.store(at, bytes32(0), bytes32(uint256(uint160(SINGLETON))));
        vm.store(at, HANDLER_SLOT, bytes32(uint256(uint160(HANDLER))));
        s.init(_owners(), 2);
        s.setModules(_mods(MOD1, MOD2));
        s.setNonce(16);
    }

    /// @dev The config the gate reads for that Safe, pinned as reviewed (owners, threshold, singleton, handler, the two
    ///      modules with their code hashes, nonce base 16).
    function _cfg(address safe) internal returns (Portal9Cfg memory c) {
        address code = address(new R10MockSafe());
        c.json = committedJson;
        vm.etch(ArcK.CREATE2_DEPLOYER, code.code);
        vm.etch(ArcK.POOL_MANAGER, code.code);
        vm.etch(ArcK.POSITION_MANAGER, code.code);
        c.chainId = block.chainid;
        c.safe = safe;
        c.safeCreationTx = bytes32(uint256(0x5AFEC4EA7E)); // TEST-ONLY stand-in (forge never fetches it here)
        c.pauser = address(0x9A05);
        c.deployer = address(0xDE91);
        c.buybackWallet = BUYBACK;
        c.teamWallet = address(0x7EA0);
        c.create2Deployer = ArcK.CREATE2_DEPLOYER;
        c.poolManager = ArcK.POOL_MANAGER;
        c.positionManager = ArcK.POSITION_MANAGER;
        c.universalRouter = ArcK.UNIVERSAL_ROUTER;
        c.argusFeeOnTransferException = ArcK.ARGUS_TOKEN;
        c.usdc = ArcK.USDC;
        c.quoteUsdc = ArcK.USDC;
        c.safeSingletons = new address[](2);
        (c.safeSingletons[0], c.safeSingletons[1]) = (SINGLETON, SINGLETON_150);
        c.safeSingletonVersions = new string[](2);
        (c.safeSingletonVersions[0], c.safeSingletonVersions[1]) = ("1.4.1", "1.5.0");
        c.safeSingletonCodeHashes = new bytes32[](2);
        (c.safeSingletonCodeHashes[0], c.safeSingletonCodeHashes[1]) = (keccak256(mockCode), keccak256(mockCode));
        c.safeFallbackHandlers = new address[](2);
        (c.safeFallbackHandlers[0], c.safeFallbackHandlers[1]) = (HANDLER, HANDLER_150);
        c.safeFallbackHandlerVersions = new string[](2);
        (c.safeFallbackHandlerVersions[0], c.safeFallbackHandlerVersions[1]) = ("1.4.1", "1.5.0");
        c.safeFallbackHandlerCodeHashes = new bytes32[](2);
        (c.safeFallbackHandlerCodeHashes[0], c.safeFallbackHandlerCodeHashes[1]) =
            (keccak256(HANDLER_CODE), keccak256(HANDLER_150_CODE));
        c.safeProxyVersions = new string[](1);
        c.safeProxyVersions[0] = "1.4.1";
        c.safeProxyCodeHashes = new bytes32[](1);
        c.safeProxyCodeHashes[0] = keccak256(PROXY_141);
        // the pin
        c.safePinned = true;
        c.pinSafe = safe;
        c.pinSingleton = SINGLETON;
        c.pinVersion = "1.4.1";
        c.pinOwners = _owners();
        c.pinThreshold = 2;
        c.pinFallbackHandler = HANDLER;
        c.pinModules = _mods(MOD1, MOD2);
        c.pinModuleCodeHashes = new bytes32[](2);
        (c.pinModuleCodeHashes[0], c.pinModuleCodeHashes[1]) = (MOD1.codehash, MOD2.codehash);
        _keys(c, 2, "paused()");
        c.safeNonceBase = 16;
        h.setExpectedSafeNonce(16); // the nonce base: stage A and B's expectation for the pinned Safe
    }

    /// @dev n modules' key checks: `signer()` must not be DENIED unless `off` ("" for none) answers true.
    function _keys(Portal9Cfg memory c, uint256 n, string memory off) internal pure {
        c.pinKeyGetters = new string[](n);
        c.pinDeniedKeys = new address[](n);
        c.pinOffGetters = new string[](n);
        for (uint256 i; i < n; ++i) {
            (c.pinKeyGetters[i], c.pinDeniedKeys[i], c.pinOffGetters[i]) = ("signer()", DENIED, off);
        }
    }

    function _passes(Portal9Cfg memory c) internal view {
        (bool[] memory ok, string[] memory what) = h.safeChecks(c);
        assertEq(ok.length, 16);
        for (uint256 i; i < ok.length; ++i) {
            assertTrue(ok[i], what[i]);
        }
        assertEq(h.pinProblem(c), "");
        h.requireReady(c); // does not revert
    }

    function _refuses(Portal9Cfg memory c, uint256 check) internal {
        (bool[] memory ok, string[] memory what) = h.safeChecks(c);
        assertFalse(ok[check], what[check]);
        vm.expectRevert(bytes(what[check]));
        h.requireReady(c);
    }

    function _pinRefuses(Portal9Cfg memory c, string memory why) internal {
        assertEq(h.pinProblem(c), why);
        vm.expectRevert(bytes(why));
        h.requireReady(c);
    }

    // ------------------------------------------------------------------------------------------------ controls
    /// @notice The owner-ruled Safe as reviewed passes all 16 checks and the pin: two modules, nonce 16, buybackWallet
    ///         an owner.
    function test_R10_thePinnedSafePasses() public {
        _safe(SAFE);
        Portal9Cfg memory c = _cfg(SAFE);
        assertTrue(h.pinApplies(c));
        assertEq(h.nonceBase(c), 16);
        _passes(c);
    }

    /// @notice An EMPTY pinned module set keeps check 3 as it is: no module passes; one module is refused with the
    ///         fresh Safe's own message.
    function test_R10_anEmptyPinnedSetIsTodaysNoModuleCheck() public {
        R10MockSafe s = _safe(SAFE);
        Portal9Cfg memory c = _cfg(SAFE);
        c.pinModules = new address[](0);
        c.pinModuleCodeHashes = new bytes32[](0);
        _keys(c, 0, "");
        s.setModules(new address[](0));
        _passes(c);
        address[] memory one = new address[](1);
        one[0] = MOD1;
        s.setModules(one);
        (, string[] memory what) = h.safeChecks(c);
        assertEq(what[3], "Portal9: the Safe has a module enabled, or getModulesPaginated() fails (7, IA3-005)");
        _refuses(c, 3);
    }

    // ------------------------------------------------------------------------------------------------ module drift
    function test_R10_moduleDriftIsRefused() public {
        R10MockSafe s = _safe(SAFE);
        Portal9Cfg memory c = _cfg(SAFE);
        (string memory modulesWhy,,,) = h.constants();
        address[] memory three = new address[](3);
        (three[0], three[1], three[2]) = (MOD1, MOD2, MOD3);
        address[] memory one = new address[](1);
        one[0] = MOD1;
        address[][4] memory drift = [three, one, _mods(MOD2, MOD1), _mods(MOD1, MOD3)];
        for (uint256 i; i < drift.length; ++i) {
            s.setModules(drift[i]);
            (bool[] memory ok, string[] memory what) = h.safeChecks(c);
            assertFalse(ok[3], vm.toString(i));
            assertEq(what[3], modulesWhy);
            _refuses(c, 3);
        }
        s.setModules(new address[](0));
        _refuses(c, 3);
    }

    /// @notice Other code at a pinned module (it still answers its key and off switch the same) is refused, as is no
    ///         code.
    function test_R10_aModulesCodeHashChangeIsRefused() public {
        _safe(SAFE);
        Portal9Cfg memory c = _cfg(SAFE);
        vm.etch(MOD2, address(new R10MockModuleSibling()).code);
        assertEq(R10MockModule(MOD2).signer(), ROTATED, "the sibling answers the same key");
        _refuses(c, 3);
        vm.etch(MOD2, "");
        _refuses(c, 3);
    }

    /// @notice A kept module's code hash does not pin the key in its storage: its denied (leaked) key must be off. The
    ///         denied key, not paused: refused. Paused: admitted. Rotated: admitted. No off switch pinned: refused while
    ///         the key is the denied one. A getter that does not answer: refused unless paused.
    function test_R10_aKeptModulesDeniedKeyMustBeOff() public {
        _safe(SAFE);
        Portal9Cfg memory c = _cfg(SAFE);
        (string memory modulesWhy,,,) = h.constants();
        R10MockModule(MOD2).set(DENIED, false);
        (bool[] memory ok, string[] memory what) = h.safeChecks(c);
        assertFalse(ok[3], "the denied key, not paused");
        assertEq(what[3], modulesWhy);
        _refuses(c, 3);
        R10MockModule(MOD2).set(DENIED, true);
        _passes(c); // paused
        R10MockModule(MOD2).set(ROTATED, false);
        _passes(c); // rotated
        Portal9Cfg memory noOff = _cfg(SAFE);
        _keys(noOff, 2, "");
        _passes(noOff);
        R10MockModule(MOD2).set(DENIED, true);
        _refuses(noOff, 3); // paused, but no off switch is pinned: the denied key alone decides
        Portal9Cfg memory badGetter = _cfg(SAFE);
        badGetter.pinKeyGetters[1] = "keeper()"; // the module has none: no answer
        R10MockModule(MOD2).set(ROTATED, false);
        _refuses(badGetter, 3);
        R10MockModule(MOD2).set(ROTATED, true);
        _passes(badGetter); // unreadable key, but switched off
    }

    /// @notice Owner ruling 2026-11-10: a kept module may have no key check. With the key arrays absent (empty), a
    ///         module answering the denied key, not paused, passes; an entry with getter "" (denied key zero, off "")
    ///         skips that module only, while the other module's entry still refuses its denied key.
    function test_R10_aKeptModuleWithNoKeyCheckIsValid() public {
        _safe(SAFE);
        R10MockModule(MOD1).set(DENIED, false);
        R10MockModule(MOD2).set(DENIED, false);
        Portal9Cfg memory c = _cfg(SAFE);
        _keys(c, 0, "");
        h.requireNonNull(c);
        _passes(c);
        Portal9Cfg memory one = _cfg(SAFE); // MOD1 unchecked, MOD2 checked
        (one.pinKeyGetters[0], one.pinDeniedKeys[0], one.pinOffGetters[0]) = ("", address(0), "");
        h.requireNonNull(one);
        _refuses(one, 3);
        R10MockModule(MOD2).set(ROTATED, false);
        _passes(one);
    }

    /// @notice expectedLiveNonce is nonce() before bundle 1 (transactions 0 .. 15 reviewed at 16), and bundle 1's own
    ///         Safe tx nonce: stage A expects exactly 16, refuses 15 and 17; after bundle 1 the checker's 17 is base + 1.
    function test_R10_expectedLiveNonceIsTheLiveNonceAndBundle1sNonce() public {
        R10MockSafe s = _safe(SAFE);
        Portal9Cfg memory c = _cfg(SAFE);
        R10StageA a = new R10StageA();
        assertEq(a.expectedOf(c), c.safeNonceBase, "stage A expects the pin's expectedLiveNonce");
        h.setExpectedSafeNonce(a.expectedOf(c));
        _passes(c);
        s.setNonce(15);
        _refuses(c, 14);
        s.setNonce(17);
        _refuses(c, 14);
        h.setExpectedSafeNonce(c.safeNonceBase + 1); // bundle 1 (Safe tx nonce 16) executed
        _passes(c);
    }

    function test_R10_aListThatDoesNotEndAtTheSentinelIsRefused() public {
        R10MockSafe s = _safe(SAFE);
        Portal9Cfg memory c = _cfg(SAFE);
        s.setNext(MOD2);
        _refuses(c, 3);
    }

    // ------------------------------------------------------------------------------------------------ owner drift
    /// @notice A wrong, an extra or a missing owner: the pin refuses, and buybackWallet as an owner is refused again by
    ///         check 12 (the exemption needs the live owners to be exactly the pin's).
    function test_R10_ownerDriftIsRefused() public {
        R10MockSafe s = _safe(SAFE);
        Portal9Cfg memory c = _cfg(SAFE);
        (, string memory hotOwner,,) = h.constants();
        (, string memory ownersWhy,,,) = h.pinWhys();
        address[] memory o = _owners();
        address[] memory wrong = _owners();
        wrong[2] = address(0x0D0D);
        address[] memory extra = new address[](4);
        (extra[0], extra[1], extra[2], extra[3]) = (o[0], o[1], o[2], address(0x0D0D));
        address[] memory missing = new address[](2);
        (missing[0], missing[1]) = (o[0], o[1]);
        address[] memory dup = new address[](3);
        (dup[0], dup[1], dup[2]) = (o[0], o[1], o[1]);
        address[][4] memory drift = [wrong, extra, missing, dup];
        for (uint256 i; i < drift.length; ++i) {
            s.setOwners(drift[i], 2);
            assertEq(h.pinProblem(c), ownersWhy, vm.toString(i));
            (bool[] memory ok, string[] memory what) = h.safeChecks(c);
            assertFalse(ok[12], vm.toString(i));
            assertEq(what[12], hotOwner);
            _refuses(c, 12);
        }
    }

    function test_R10_thresholdDriftIsRefused() public {
        R10MockSafe s = _safe(SAFE);
        Portal9Cfg memory c = _cfg(SAFE);
        (,, string memory thresholdWhy,,) = h.pinWhys();
        s.setOwners(_owners(), 3);
        _pinRefuses(c, thresholdWhy);
    }

    function test_R10_singletonAndHandlerDriftAreRefused() public {
        _safe(SAFE);
        Portal9Cfg memory c = _cfg(SAFE);
        (,,, string memory singletonWhy, string memory handlerWhy) = h.pinWhys();
        c.pinSingleton = SINGLETON_PLAIN; // a canonical v1.4.1 singleton, not the Safe's
        _pinRefuses(c, singletonWhy);
        c = _cfg(SAFE);
        vm.store(SAFE, HANDLER_SLOT, bytes32(0)); // no handler: check 8 admits it, the pin does not
        _pinRefuses(c, handlerWhy);
    }

    function test_R10_aGuardIsStillRefused() public {
        _safe(SAFE);
        Portal9Cfg memory c = _cfg(SAFE);
        vm.store(SAFE, GUARD_SLOT, bytes32(uint256(0x6A12D)));
        _refuses(c, 4);
    }

    // ------------------------------------------------------------------------------------------------ the nonce base
    /// @notice Stages A and B expect the base (16): a live nonce above it (an unreviewed transaction) is refused, and
    ///         the checker's absolute nonce is base + k.
    function test_R10_aNonceAboveTheReviewedNonceIsRefused() public {
        R10MockSafe s = _safe(SAFE);
        Portal9Cfg memory c = _cfg(SAFE);
        (,, string memory nonceWhy,) = h.constants();
        R10StageA a = new R10StageA();
        assertEq(a.expectedOf(c), 16, "stage A: the base");
        h.setExpectedSafeNonce(a.expectedOf(c));
        _passes(c);
        s.setNonce(17);
        (, string[] memory what) = h.safeChecks(c);
        assertEq(what[14], nonceWhy);
        _refuses(c, 14);
        h.setExpectedSafeNonce(19); // step 10's check: base + 3
        s.setNonce(19);
        _passes(c);
        // no pin, or an inert one: base 0, as before
        Portal9Cfg memory fresh = _cfg(SAFE);
        fresh.safePinned = false;
        assertEq(a.expectedOf(fresh), 0, "stage A, no pin");
        fresh = _cfg(SAFE);
        fresh.pinSafe = address(0xBEEF);
        assertEq(a.expectedOf(fresh), 0, "stage A, an inert pin");
    }

    function test_R10_bundle2RanIsAboveTheBase() public {
        Portal9Cfg memory c = _cfg(SAFE);
        assertFalse(h.bundle2Ran(c, 17));
        assertTrue(h.bundle2Ran(c, 18));
        assertFalse(h.bundle2Ran(c, type(uint256).max));
        c.safePinned = false;
        assertFalse(h.bundle2Ran(c, 1));
        assertTrue(h.bundle2Ran(c, 2)); // a fresh Safe: as before
    }

    // ------------------------------------------------------------------------------------------------ scope
    /// @notice A pin of the config's Safe is refused unless that Safe is the owner-ruled one, and the exemption never
    ///         reaches another Safe: check 12 refuses buybackWallet as its owner even with a pin that lists it.
    function test_R10_noExemptionForAnyOtherSafe() public {
        address other = address(0x5AFE0757);
        _safe(other);
        Portal9Cfg memory c = _cfg(other);
        (, string memory hotOwner,, string memory notRuled) = h.constants();
        vm.expectRevert(bytes(notRuled));
        h.requireNonNull(c);
        (bool[] memory ok, string[] memory what) = h.safeChecks(c);
        assertFalse(ok[12], "buybackWallet owns another Safe: refused");
        assertEq(what[12], hotOwner);
    }

    /// @notice A pin naming another Safe than addresses.safe is inert: the owner-ruled Safe (or any) gets every
    ///         fresh-Safe check, with their own messages (no module, base 0, buybackWallet refused).
    function test_R10_anInertPinExemptsNothing() public {
        _safe(SAFE);
        Portal9Cfg memory c = _cfg(SAFE);
        c.pinSafe = address(0x5AFE0757);
        assertFalse(h.pinApplies(c));
        assertEq(h.nonceBase(c), 0);
        h.requireNonNull(c); // inert: nothing to check
        assertEq(h.pinProblem(c), "");
        (bool[] memory ok, string[] memory what) = h.safeChecks(c);
        assertFalse(ok[3], "its modules: refused");
        assertEq(what[3], "Portal9: the Safe has a module enabled, or getModulesPaginated() fails (7, IA3-005)");
        assertFalse(ok[12], "buybackWallet: refused");
        assertEq(
            what[12],
            "Portal9: a config hotKeys entry, the canaryTrader, the keeper or the buybackWallet is an owner of the Safe (7, IA-R3c, PH-6)"
        );
    }

    /// @notice Only buybackWallet is exempt: the deployer, the pauser, the keeper, the canary trader or a hot key as an
    ///         owner (listed by the pin too) is still refused.
    function test_R10_onlyBuybackWalletIsExempt() public {
        address[5] memory keys = [address(0xDE91), address(0x9A05), address(0x4EE9), address(0xCA7A), address(0x407)];
        uint256[5] memory check = [uint256(1), 9, 12, 12, 12];
        for (uint256 i; i < keys.length; ++i) {
            R10MockSafe s = _safe(SAFE);
            Portal9Cfg memory c = _cfg(SAFE);
            c.keeper = address(0x4EE9);
            c.canaryTrader = address(0xCA7A);
            c.hotKeys = new address[](1);
            c.hotKeys[0] = address(0x407);
            address[] memory o = _owners();
            o[1] = keys[i];
            c.pinOwners = o;
            s.setOwners(o, 2);
            assertEq(h.pinProblem(c), "", vm.toString(i));
            _refuses(c, check[i]);
        }
    }

    /// @notice `_requireNonNull` refuses a malformed pin of the owner-ruled Safe.
    function test_R10_aMalformedPinIsRefused() public {
        (string memory badShape,,,,) = h.pinWhys();
        for (uint256 i; i < 16; ++i) {
            Portal9Cfg memory c = _cfg(SAFE);
            if (i == 0) c.pinVersion = "1.5.0";
            if (i == 1) c.pinSingleton = SINGLETON_150; // not a canonical v1.4.1 singleton
            if (i == 2) c.pinThreshold = 1;
            if (i == 3) c.pinThreshold = 4;
            if (i == 4) c.pinOwners[2] = c.pinOwners[1]; // a duplicate owner
            if (i == 5) c.pinFallbackHandler = HANDLER_150;
            if (i == 6) c.pinModules[1] = MOD1; // a duplicate module
            if (i == 7) c.pinModules[1] = address(0x1); // the sentinel
            if (i == 8) c.pinModuleCodeHashes[1] = keccak256("");
            if (i == 9) c.pinModuleCodeHashes = new bytes32[](1);
            if (i == 10) c.pinKeyGetters = new string[](1);
            if (i == 11) c.pinDeniedKeys[0] = address(0);
            if (i == 12) c.pinKeyGetters[0] = "";
            if (i == 13) c.pinOffGetters = new string[](3);
            if (i == 14) (c.pinKeyGetters[0], c.pinOffGetters[0]) = ("", "paused()"); // no getter, yet an off getter
            if (i == 15) c.pinDeniedKeys = new address[](0); // the three go together
            vm.expectRevert(bytes(badShape));
            h.requireNonNull(c);
        }
        Portal9Cfg memory ok = _cfg(SAFE);
        ok.pinFallbackHandler = address(0); // no handler is a valid pin
        h.requireNonNull(ok);
    }

    // ------------------------------------------------------------------------------------------------ the loader
    /// @notice The committed config's `.safePin`, when it has one, loads as written; a config without one (the anvil
    ///         rehearsal's) has no pin to read.
    function test_R10_theLoaderReadsThePin() public view {
        Portal9Cfg memory c = h.load(string.concat(vm.projectRoot(), DEPLOY_DIR, "portal9-deploy-config.json"));
        if (vm.keyExistsJson(committedJson, ".safePin")) {
            assertTrue(c.safePinned);
            assertEq(c.pinSafe, ArcK.PINNED_OPS_SAFE);
            assertEq(c.pinSafe, c.safe);
            assertEq(c.safeNonceBase, vm.parseJsonUint(committedJson, ".safePin.expectedLiveNonce"));
            assertEq(c.pinModules.length, c.pinModuleCodeHashes.length);
            assertEq(c.pinOwners.length, vm.parseJsonAddressArray(committedJson, ".addresses.safeOwners").length);
            h.requireNonNull(c);
        }
        // The anvil rehearsal config carries no pin. (It cannot be loaded here: its placeholder Safe has no creation
        // transaction, which the loader refuses, IA-F3b; `test_IAM2_refusesANullSafeCreationTxWhereverTheSafeIsSet`.)
        string memory anvilJson = vm.readFile(string.concat(vm.projectRoot(), DEPLOY_DIR, "portal9-deploy-config.anvil.json"));
        assertFalse(vm.keyExistsJson(anvilJson, ".safePin"));
    }
}
