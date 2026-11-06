// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Portal9DeployBase, Portal9Cfg} from "../../../script/Portal9DeployBase.sol";
import {ArcForkRpc} from "../../arc/ArcForkRpc.sol";
import {SafeV141Fixture, ISafeV141} from "./SafeV141.sol";

/// @notice The deploy gate (`_requireReady`) and its Safe checks, over the committed config.
contract SafeVersionsHarness is Portal9DeployBase {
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

    function load() external view returns (Portal9Cfg memory) {
        return _loadConfig(_configPath());
    }

    function requireReady(Portal9Cfg memory c) external view {
        _requireReady(c);
    }

    function requireNonNull(Portal9Cfg memory c) external pure {
        _requireNonNull(c);
    }
}

/// @notice A v1.5.0 module guard: answers ERC-165 for IModuleGuard (0x58401ed8), which `setModuleGuard` requires (GS301).
contract IAR3bModuleGuard {
    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x58401ed8 || id == 0x01ffc9a7;
    }
}

/// @title SafeVersionsFork - IA-R3b (M's IA_R3_REPORT answers Q1 / Q2 / Q3) and IA-R3c (his IA-R3b answers Q2 / Q3 /
///        Q5) on Arc's REAL Safe contracts, read-only fork
/// @notice The deploy gate admits Safe v1.4.1 and v1.5.0 proxies (plain and L2 singletons, from the committed config's
///         `safeChecks`), refuses a v1.5.0 proxy with a module guard, refuses any other version (a real v1.3.0 proxy),
///         admits only no fallback handler or the Safe's own version's CompatibilityFallbackHandler, and refuses a
///         pauser that is a Safe owner. Every Safe is created through its version's SafeProxyFactory on Arc; every change to one is a Safe
///         transaction with two owners' approvals (`_safeExec`). The offline one-per-refusal tests: test/ia/IA3DeployChecks.
contract SafeVersionsForkTest is SafeV141Fixture {
    uint256 constant PIN = 23_926_200;
    /// @dev keccak256("module_manager.module_guard.address"): Safe v1.5.0 ModuleManager.sol line 65.
    bytes32 constant MODULE_GUARD_SLOT = 0xb104e0b93118902c651344349b610029d694cfdec91c589c91ebafbcd0289947;
    /// @dev keccak256("fallback_manager.handler.address"): FallbackManager.sol (v1.4.1 line 14, v1.5.0 line 13).
    bytes32 constant HANDLER_SLOT = 0x6c9a6c4a39284e37ed1cf53d337577d14212a4870fb976a4366c693b939918d5;

    string constant HOT_KEY_ERR =
        "Portal9: a config hotKeys entry, the canaryTrader, the keeper or the buybackWallet is an owner of the Safe (7, IA-R3c, PH-6)";
    string constant MODULE_GUARD_ERR =
        "Portal9: the Safe has a module guard set (v1.5.0's slot, checked on every version; IA-R3c)";

    SafeVersionsHarness h;
    Portal9Cfg cfg; // the committed config, its null addresses filled with TEST-ONLY stand-ins

    function setUp() public {
        vm.createSelectFork(ArcForkRpc.url(), PIN);
        h = new SafeVersionsHarness();
        cfg = h.load();
        cfg.pauser = address(0x9A05E00000000000000000000000000000009A05);
        cfg.deployer = address(0xDe91000000000000000000000000000000000DE9);
        cfg.buybackWallet = address(0xb0B0000000000000000000000000000000000B0B);
        cfg.teamWallet = address(0x7Ea000000000000000000000000000000000007e);
        cfg.lockVault = SAFE_PROXY_FACTORY; // any contract: the gate only needs code here
        cfg.safeCreationTx = bytes32(uint256(0x5AFEC4EA7E)); // IA-M2: TEST-ONLY stand-in (forge never fetches it)
    }

    function _with(address safe) internal view returns (Portal9Cfg memory c) {
        c = cfg;
        c.safe = safe;
    }

    /// @notice The committed config lists the four singletons with the versions measured on Arc.
    function test_IA_R3b_configListsV141AndV150Singletons() public view {
        assertEq(cfg.safeSingletons.length, 4);
        assertEq(cfg.safeSingletons[0], SAFE_SINGLETON);
        assertEq(cfg.safeSingletons[1], SAFE_SINGLETON_L2);
        assertEq(cfg.safeSingletons[2], SAFE150_SINGLETON);
        assertEq(cfg.safeSingletons[3], SAFE150_SINGLETON_L2);
        string[4] memory v = ["1.4.1", "1.4.1", "1.5.0", "1.5.0"];
        for (uint256 i; i < 4; ++i) {
            assertEq(cfg.safeSingletonVersions[i], v[i]);
        }
    }

    /// @notice A 2-of-3 on each of the four admitted singletons passes the gate.
    function test_IA_R3b_gateAdmitsV141AndV150Proxies() public {
        address[4] memory singletons = [SAFE_SINGLETON, SAFE_SINGLETON_L2, SAFE150_SINGLETON, SAFE150_SINGLETON_L2];
        for (uint256 i; i < 4; ++i) {
            h.requireReady(_with(_newSafe(singletons[i], 2, 0x30 + i)));
        }
    }

    /// @notice A real v1.5.0 proxy that set a module guard by a Safe transaction: the guard lands in the slot the gate
    ///         reads (so the cited slot is the one v1.5.0 writes), and the gate refuses. Cleared again, it passes.
    function test_IA_R3b_gateRefusesAV150ModuleGuard() public {
        address guard = address(new IAR3bModuleGuard());
        address[2] memory singletons = [SAFE150_SINGLETON, SAFE150_SINGLETON_L2];
        for (uint256 i; i < 2; ++i) {
            address safe = _newSafe(singletons[i], 2, 0x40 + i);
            h.setExpectedSafeNonce(0);
            _safeExec(safe, safe, 0, abi.encodeCall(ISafeV141.setModuleGuard, (guard)), 0);
            assertEq(vm.load(safe, MODULE_GUARD_SLOT), bytes32(uint256(uint160(guard))), "v1.5.0 writes this slot");
            vm.expectRevert(bytes(MODULE_GUARD_ERR));
            h.requireReady(_with(safe));
            _safeExec(safe, safe, 0, abi.encodeCall(ISafeV141.setModuleGuard, (address(0))), 0);
            h.setExpectedSafeNonce(2); // IA-F3b: check 14 counts the two Safe transactions
            h.requireReady(_with(safe));
        }
    }

    /// @notice Fail closed on any other version, with a real v1.3.0 proxy: (1) the committed config does not list its
    ///         singleton; (2) a config recording it as "1.3.0" is refused before any chain read; (3) a config that
    ///         mislabels it "1.5.0" gets past the config check, and the proxy's own VERSION() ("1.3.0") is refused.
    function test_IA_R3b_gateRefusesAV130Proxy() public {
        address safe = _newSafe(SAFE130_SINGLETON, 2, 0x50);
        Portal9Cfg memory c = _with(safe);
        vm.expectRevert(
            bytes("Portal9: the Safe proxy's singleton (slot 0) is not a config safeChecks.singletons entry (IA3-005)")
        );
        h.requireReady(c);

        c.safeSingletons[2] = SAFE130_SINGLETON;
        c.safeSingletonVersions[2] = "1.3.0";
        vm.expectRevert(
            bytes("Portal9: config safeChecks.singletonVersions lists a version other than 1.4.1 / 1.5.0 (IA-R3b)")
        );
        h.requireReady(c);

        c.safeSingletonVersions[2] = "1.5.0";
        h.requireNonNull(c); // the config check passes
        vm.expectRevert(
            bytes("Portal9: the Safe's VERSION() is not its singleton's config version, or not 1.4.1 / 1.5.0 (IA-R3b)")
        );
        h.requireReady(c);
    }

    /// @notice IA-R3b Q2 on real proxies: each version's own CompatibilityFallbackHandler (as created) and no handler
    ///         pass; the other version's handler, or any other contract, set by a Safe transaction, is refused.
    function test_IA_R3b_gateChecksTheFallbackHandler() public {
        address[2] memory singletons = [SAFE_SINGLETON_L2, SAFE150_SINGLETON_L2];
        address[2] memory own = [SAFE_FALLBACK_HANDLER, SAFE150_FALLBACK_HANDLER];
        address[2] memory other = [SAFE150_FALLBACK_HANDLER, SAFE_FALLBACK_HANDLER];
        assertEq(cfg.safeFallbackHandlers.length, 2, "config safeChecks.fallbackHandlers: v1.4.1 and v1.5.0");
        assertEq(cfg.safeFallbackHandlers[0], SAFE_FALLBACK_HANDLER);
        assertEq(cfg.safeFallbackHandlers[1], SAFE150_FALLBACK_HANDLER);
        assertEq(cfg.safeFallbackHandlerVersions[0], "1.4.1");
        assertEq(cfg.safeFallbackHandlerVersions[1], "1.5.0");
        string memory err =
            "Portal9: the Safe's fallback handler is neither zero nor its version's config fallbackHandlers entry (IA-R3b)";
        for (uint256 i; i < 2; ++i) {
            address safe = _newSafe(singletons[i], 2, 0x60 + i);
            h.setExpectedSafeNonce(0);
            assertEq(vm.load(safe, HANDLER_SLOT), bytes32(uint256(uint160(own[i]))), "created with its own handler");
            h.requireReady(_with(safe));
            _safeExec(safe, safe, 0, abi.encodeCall(ISafeV141.setFallbackHandler, (other[i])), 0);
            assertEq(vm.load(safe, HANDLER_SLOT), bytes32(uint256(uint160(other[i]))), "the slot the gate reads");
            vm.expectRevert(bytes(err));
            h.requireReady(_with(safe));
            _safeExec(safe, safe, 0, abi.encodeCall(ISafeV141.setFallbackHandler, (SAFE_PROXY_FACTORY)), 0);
            vm.expectRevert(bytes(err));
            h.requireReady(_with(safe));
            _safeExec(safe, safe, 0, abi.encodeCall(ISafeV141.setFallbackHandler, (address(0))), 0);
            h.setExpectedSafeNonce(3); // IA-F3b: check 14 counts the three Safe transactions
            h.requireReady(_with(safe));
        }
    }

    /// @notice IA-R3b Q3 on real proxies: the deploy gate refuses a pauser that a Safe transaction made an owner, on
    ///         each version, and passes again once it is removed.
    function test_IA_R3b_gateRefusesThePauserAsAnOwner() public {
        address[2] memory singletons = [SAFE_SINGLETON_L2, SAFE150_SINGLETON_L2];
        for (uint256 i; i < 2; ++i) {
            address safe = _newSafe(singletons[i], 2, 0x70 + i);
            h.setExpectedSafeNonce(0);
            h.requireReady(_with(safe));
            _safeExec(safe, safe, 0, abi.encodeCall(ISafeV141.addOwnerWithThreshold, (cfg.pauser, 2)), 0);
            assertEq(ISafeV141(safe).getOwners()[0], cfg.pauser);
            vm.expectRevert(bytes("Portal9: the pauser is an owner of the Safe (7, IA-R3b)"));
            h.requireReady(_with(safe));
            _safeExec(safe, safe, 0, abi.encodeCall(ISafeV141.removeOwner, (address(0x1), cfg.pauser, 2)), 0);
            h.setExpectedSafeNonce(2); // IA-F3b: check 14 counts the two Safe transactions
            h.requireReady(_with(safe));
        }
    }

    /// @notice IA-R3c 1 (M's answer to IA-R3b Q2): the committed config's code hashes are the live code's at the pin.
    function test_IA_R3c_configCodeHashesAreTheLiveCode() public view {
        for (uint256 i; i < cfg.safeSingletons.length; ++i) {
            assertEq(cfg.safeSingletons[i].codehash, cfg.safeSingletonCodeHashes[i], "singleton code hash");
        }
        for (uint256 i; i < cfg.safeFallbackHandlers.length; ++i) {
            assertEq(cfg.safeFallbackHandlers[i].codehash, cfg.safeFallbackHandlerCodeHashes[i], "handler code hash");
        }
    }

    /// @notice IA-R3c 1: other code etched at each real singleton refuses its Safe. The other code is the same
    ///         version's sibling (Safe <-> SafeL2), which answers every view the same, so only the code hash check
    ///         can fail; restored, the Safe passes again.
    function test_IA_R3c_gateRefusesOtherCodeAtTheSingleton() public {
        address[4] memory singletons = [SAFE_SINGLETON, SAFE_SINGLETON_L2, SAFE150_SINGLETON, SAFE150_SINGLETON_L2];
        address[4] memory sibling = [SAFE_SINGLETON_L2, SAFE_SINGLETON, SAFE150_SINGLETON_L2, SAFE150_SINGLETON];
        for (uint256 i; i < 4; ++i) {
            address safe = _newSafe(singletons[i], 2, 0x80 + i);
            h.requireReady(_with(safe));
            bytes memory code = singletons[i].code;
            vm.etch(singletons[i], sibling[i].code);
            vm.expectRevert(
                bytes("Portal9: the Safe's singleton's code hash is not its config singletonCodeHashes entry (IA-R3c)")
            );
            h.requireReady(_with(safe));
            vm.etch(singletons[i], code);
            h.requireReady(_with(safe));
        }
    }

    /// @notice IA-R3c 1: other code etched at the Safe's own (listed, same-version) fallback handler refuses it: the
    ///         other version's handler code, then a factory's. Restored, it passes.
    function test_IA_R3c_gateRefusesOtherCodeAtTheFallbackHandler() public {
        address[2] memory singletons = [SAFE_SINGLETON_L2, SAFE150_SINGLETON_L2];
        address[2] memory own = [SAFE_FALLBACK_HANDLER, SAFE150_FALLBACK_HANDLER];
        address[2] memory other = [SAFE150_FALLBACK_HANDLER, SAFE_FALLBACK_HANDLER];
        bytes memory err = bytes(
            "Portal9: the Safe's fallback handler's code hash is not its config fallbackHandlerCodeHashes entry (IA-R3c)"
        );
        for (uint256 i; i < 2; ++i) {
            address safe = _newSafe(singletons[i], 2, 0x90 + i);
            h.requireReady(_with(safe));
            bytes memory code = own[i].code;
            vm.etch(own[i], other[i].code);
            vm.expectRevert(err);
            h.requireReady(_with(safe));
            vm.etch(own[i], SAFE_PROXY_FACTORY.code);
            vm.expectRevert(err);
            h.requireReady(_with(safe));
            vm.etch(own[i], code);
            h.requireReady(_with(safe));
        }
    }

    /// @notice IA-R3c 2 (M's answer to IA-R3b Q5): a real v1.4.1 Safe (plain and L2) with a value in the v1.5.0
    ///         module-guard slot (v1.4.1 has no setter for it, so vm.store) is refused; cleared, it passes.
    function test_IA_R3c_gateRefusesTheModuleGuardSlotOnV141() public {
        address[2] memory singletons = [SAFE_SINGLETON, SAFE_SINGLETON_L2];
        for (uint256 i; i < 2; ++i) {
            address safe = _newSafe(singletons[i], 2, 0xA0 + i);
            h.requireReady(_with(safe));
            vm.store(safe, MODULE_GUARD_SLOT, bytes32(uint256(uint160(address(0x6A2E)))));
            vm.expectRevert(bytes(MODULE_GUARD_ERR));
            h.requireReady(_with(safe));
            vm.store(safe, MODULE_GUARD_SLOT, bytes32(0));
            h.requireReady(_with(safe));
        }
    }

    /// @notice IA-R3c 3 (M's answer to IA-R3b Q3): the committed config's hotKeys is empty (M fills it); a hot key the
    ///         Safe makes an owner by a Safe transaction is refused on each version, and passes once removed.
    function test_IA_R3c_gateRefusesAHotKeyAsAnOwner() public {
        assertEq(cfg.hotKeys.length, 0, "committed addresses.hotKeys is empty");
        address hot = address(0xC4ea7000000000000000000000000000000C4Ea7); // TEST-ONLY canary-trader stand-in
        address[2] memory singletons = [SAFE_SINGLETON_L2, SAFE150_SINGLETON_L2];
        for (uint256 i; i < 2; ++i) {
            address safe = _newSafe(singletons[i], 2, 0xB0 + i);
            Portal9Cfg memory c = _with(safe);
            c.hotKeys = new address[](2);
            c.hotKeys[0] = address(0x4EE9E7); // keeper stand-in, not an owner
            c.hotKeys[1] = hot;
            h.setExpectedSafeNonce(0);
            h.requireReady(c);
            _safeExec(safe, safe, 0, abi.encodeCall(ISafeV141.addOwnerWithThreshold, (hot, 2)), 0);
            vm.expectRevert(bytes(HOT_KEY_ERR));
            h.requireReady(c);
            _safeExec(safe, safe, 0, abi.encodeCall(ISafeV141.removeOwner, (address(0x1), hot, 2)), 0);
            h.setExpectedSafeNonce(2); // IA-F3b: check 14 counts the two Safe transactions
            h.requireReady(c);
        }
    }

    /// @notice IA-R3d 1 (M's answer to IA-R3c Q1) on a real SafeL2 v1.4.1 proxy: with hotKeys empty, a non-null keeper
    ///         that a Safe transaction made an owner is refused; removed, it passes again.
    function test_IA_R3d_gateRefusesAKeeperOwnerWithHotKeysEmpty() public {
        assertEq(cfg.hotKeys.length, 0, "committed addresses.hotKeys is empty");
        assertEq(cfg.keeper, address(0), "committed addresses.keeper is null");
        address keeper = address(0x4EE9E700000000000000000000000000004eE9e7); // TEST-ONLY keeper stand-in
        address safe = _newSafe(SAFE_SINGLETON_L2, 2, 0xD0);
        Portal9Cfg memory c = _with(safe);
        c.keeper = keeper;
        h.requireReady(c);
        _safeExec(safe, safe, 0, abi.encodeCall(ISafeV141.addOwnerWithThreshold, (keeper, 2)), 0);
        assertEq(ISafeV141(safe).getOwners()[0], keeper);
        vm.expectRevert(bytes(HOT_KEY_ERR));
        h.requireReady(c);
        h.setExpectedSafeNonce(1); // IA-F3b: check 14 counts the Safe transaction
        h.requireReady(_with(safe)); // null keeper: the gate does not compare it (the canary refuses it)
        _safeExec(safe, safe, 0, abi.encodeCall(ISafeV141.removeOwner, (address(0x1), keeper, 2)), 0);
        h.setExpectedSafeNonce(2);
        h.requireReady(c);
    }

    /// @notice A real v1.5.0 proxy under a config that records its singleton as v1.4.1: refused (VERSION() "1.5.0").
    function test_IA_R3b_gateRefusesAVersionMismatch() public {
        Portal9Cfg memory c = _with(_newSafe(SAFE150_SINGLETON_L2, 2, 0x51));
        c.safeSingletonVersions[3] = "1.4.1";
        vm.expectRevert(
            bytes("Portal9: the Safe's VERSION() is not its singleton's config version, or not 1.4.1 / 1.5.0 (IA-R3b)")
        );
        h.requireReady(c);
    }
}
