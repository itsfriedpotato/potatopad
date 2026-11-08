// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Portal9DeployBase, Portal9Cfg} from "../../../script/Portal9DeployBase.sol";
import {ArcForkRpc} from "../../arc/ArcForkRpc.sol";
import {SafeV141Fixture, ISafeV141} from "./SafeV141.sol";

/// @notice The deploy gate (`_requireReady`) and each of its Safe checks, over the committed config.
contract SafeProxyCodeHarness is Portal9DeployBase {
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

    /// @dev Dynamic arrays, so the test does not hard-code N_SAFE_CHECKS.
    function safeChecks(Portal9Cfg memory c) external view returns (bool[] memory ok, string[] memory what) {
        (bool[N_SAFE_CHECKS] memory o, string[N_SAFE_CHECKS] memory w) = _safeChecks(c);
        ok = new bool[](N_SAFE_CHECKS);
        what = new string[](N_SAFE_CHECKS);
        for (uint256 i; i < N_SAFE_CHECKS; ++i) {
            (ok[i], what[i]) = (o[i], w[i]);
        }
    }
}

/// @notice IA-V-A V-A-02: NOT A SAFE. Slot 0 holds a real Safe singleton and every other call is delegated to it, so
///         every view the gate reads (getOwners, getThreshold, getModulesPaginated, VERSION) and every slot it loads
///         (singleton, guard, module guard, fallback handler) is a real Safe's, set up by the singleton's own `setup`.
///         But `exec` lets ONE key make any call as this address, with no owner signature at all.
contract IAVASafeImpostor {
    address internal singleton; // slot 0, where SafeProxy keeps it
    address internal immutable key;

    constructor(address singleton_, bytes memory setup, address key_) {
        singleton = singleton_;
        key = key_;
        (bool ok,) = singleton_.delegatecall(setup);
        require(ok, "setup");
    }

    /// @notice The one-key entry point: any call, as this address.
    function exec(address to, uint256 value, bytes calldata data) external returns (bytes memory r) {
        require(msg.sender == key, "not the key");
        bool ok;
        (ok, r) = to.call{value: value}(data);
        require(ok, "exec");
    }

    fallback() external payable {
        address s = singleton;
        assembly {
            calldatacopy(0, 0, calldatasize())
            let ok := delegatecall(gas(), s, 0, calldatasize(), 0, 0)
            returndatacopy(0, 0, returndatasize())
            if iszero(ok) { revert(0, returndatasize()) }
            return(0, returndatasize())
        }
    }

    receive() external payable {}
}

/// @notice Records who called it: stands for any §7 power the Safe address holds.
contract IAVAOnlySafeTarget {
    address public lastCaller;

    function poke() external {
        lastCaller = msg.sender;
    }
}

/// @title SafeProxyCodeFork - IA-V-A V-A-02 (IA3-005 "is a Safe"), on Arc's REAL Safe contracts, read-only fork
/// @notice V-A-02: the 13 IA3-005 / IA-R3b / IA-R3c / IA-R3d checks read only what the address answers and stores, so a
///         contract that keeps a listed singleton in slot 0 and delegates to it passes them all while one key controls
///         it. IA-F3 adds a 14th check: `extcodehash(safe)` equals the SafeProxy runtime code hash the config records
///         for the version of its singleton (`safeChecks.proxyCodeHashes`, measured on Arc by measure.py from proxies
///         each version's canonical SafeProxyFactory created).
contract SafeProxyCodeForkTest is SafeV141Fixture {
    uint256 constant PIN = 23_926_200;
    address constant KEY = address(0xbaD0BAd0bAD0BAd0BAd0BAD0BaD0BaD0Bad0baD0); // TEST-ONLY: the one key
    uint256 constant OLD_CHECKS = 13; // the gate's checks at 75feed18 (IA3-005 + IA-R3b + IA-R3c + IA-R3d)
    string constant PROXY_ERR =
        "Portal9: the Safe's own code is not the config proxyCodeHashes entry of its singleton's version - not a SafeProxy (V-A-02)";

    SafeProxyCodeHarness h;
    Portal9Cfg cfg; // the committed config, its null addresses filled with TEST-ONLY stand-ins

    function setUp() public {
        vm.createSelectFork(ArcForkRpc.url(), PIN);
        h = new SafeProxyCodeHarness();
        cfg = h.load();
        cfg.pauser = address(0x9A05E00000000000000000000000000000009A05);
        cfg.deployer = address(0xDe91000000000000000000000000000000000DE9);
        cfg.buybackWallet = address(0xb0B0000000000000000000000000000000000B0B);
        cfg.teamWallet = address(0x7Ea000000000000000000000000000000000007e);
        cfg.safeCreationTx = bytes32(uint256(0x5AFEC4EA7E)); // IA-M2: TEST-ONLY stand-in (forge never fetches it)
    }

    function _with(address safe) internal view returns (Portal9Cfg memory c) {
        c = cfg;
        c.safe = safe;
    }

    function _impostor(address singleton, address handler) internal returns (IAVASafeImpostor) {
        address[] memory owners = new address[](3);
        owners[0] = SAFE_OWNER_A;
        owners[1] = SAFE_OWNER_B;
        owners[2] = SAFE_OWNER_C;
        bytes memory setup =
            abi.encodeCall(ISafeV141.setup, (owners, 2, address(0), "", handler, address(0), 0, payable(address(0))));
        return new IAVASafeImpostor(singleton, setup, KEY);
    }

    /// @notice IA-V-A test A8, named as IA-V-A named it. A contract with slot 0 = Arc's SafeL2 v1.4.1 singleton,
    ///         delegating to it, plus a one-key `exec`, PASSES ALL 13 of the 75feed18 checks (asserted below, and it
    ///         still does: none of them reads the address's own code). It controls a §7-style power with ONE key. The
    ///         gate must refuse it: red on 75feed18 (`requireReady` does not revert), green once check 14 compares
    ///         `extcodehash(safe)` with the recorded SafeProxy code. The other three admitted singletons, too.
    function test_IAVA_fork_gateAcceptsANonSafeWithSingletonInSlot0() public {
        address[4] memory singletons = [SAFE_SINGLETON_L2, SAFE_SINGLETON, SAFE150_SINGLETON, SAFE150_SINGLETON_L2];
        address[4] memory handlers =
            [SAFE_FALLBACK_HANDLER, SAFE_FALLBACK_HANDLER, SAFE150_FALLBACK_HANDLER, SAFE150_FALLBACK_HANDLER];
        IAVAOnlySafeTarget target = new IAVAOnlySafeTarget();
        for (uint256 i; i < 4; ++i) {
            IAVASafeImpostor fake = _impostor(singletons[i], handlers[i]);
            Portal9Cfg memory c = _with(address(fake));

            // It answers like a 2-of-3 Safe of that singleton (the views are the singleton's own code)...
            assertEq(ISafeV141(address(fake)).getOwners().length, 3, "3 owners");
            assertEq(address(uint160(uint256(vm.load(address(fake), 0)))), singletons[i], "slot 0 = the singleton");

            // ... and passes every one of the 13 checks the gate had at 75feed18.
            (bool[] memory ok, string[] memory what) = h.safeChecks(c);
            assertGe(ok.length, OLD_CHECKS);
            for (uint256 j; j < OLD_CHECKS; ++j) {
                assertTrue(ok[j], what[j]);
            }

            // One key, no owner signature, acts as the "Safe".
            vm.prank(KEY);
            fake.exec(address(target), 0, abi.encodeCall(IAVAOnlySafeTarget.poke, ()));
            assertEq(target.lastCaller(), address(fake), "one key acted as the Safe address");

            // V-A-02: the gate refuses it, on its own code.
            vm.expectRevert(bytes(PROXY_ERR));
            h.requireReady(c);
        }
    }

    /// @notice IA-F3: the committed config's `proxyCodeHashes` are the code of the proxies each version's canonical
    ///         factory creates here at the pin (on all four singletons), and each such proxy passes checks 0-14. Round 8
    ///         (T2): check 15 passes the v1.4.1 proxies and refuses the v1.5.0 ones (the deploy takes v1.4.1 only).
    function test_IAF3_fork_configProxyCodeHashesAreTheFactoriesProxies() public {
        assertEq(cfg.safeProxyVersions.length, 2);
        assertEq(cfg.safeProxyVersions[0], "1.4.1");
        assertEq(cfg.safeProxyVersions[1], "1.5.0");
        address[4] memory singletons = [SAFE_SINGLETON, SAFE_SINGLETON_L2, SAFE150_SINGLETON, SAFE150_SINGLETON_L2];
        for (uint256 i; i < 4; ++i) {
            address safe = _newSafe(singletons[i], 2, 0xF3 + i);
            assertEq(safe.codehash, cfg.safeProxyCodeHashes[i / 2], "the factory's proxy code = the config's");
            (bool[] memory ok, string[] memory what) = h.safeChecks(_with(safe));
            assertEq(ok.length, 16); // IA-F3b: + the nonce (0: a fresh Safe); round 8 T2: + the deploy version
            for (uint256 j; j < 15; ++j) {
                assertTrue(ok[j], what[j]);
            }
            assertEq(ok[15], i < 2, what[15]);
        }
    }

    /// @notice IA-F3: a real Safe on an admitted singleton, but created by the v1.3.0 SafeProxyFactory (a different
    ///         proxy runtime), is refused by check 13 alone: the proxy must be its singleton's own version's.
    function test_IAF3_fork_gateRefusesAV130FactoryProxyOfAV141Singleton() public {
        address safe = _newSafeWith(SAFE130_PROXY_FACTORY, SAFE_SINGLETON_L2, SAFE_FALLBACK_HANDLER, 2, 0xF8);
        assertTrue(safe.codehash != cfg.safeProxyCodeHashes[0], "the v1.3.0 proxy runtime differs");
        (bool[] memory ok, string[] memory what) = h.safeChecks(_with(safe));
        for (uint256 j; j < OLD_CHECKS; ++j) {
            assertTrue(ok[j], what[j]);
        }
        vm.expectRevert(bytes(PROXY_ERR));
        h.requireReady(_with(safe));
    }
}
