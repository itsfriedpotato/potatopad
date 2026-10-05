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

    function safeChecks(Portal9Cfg memory c) external view returns (bool[7] memory ok, string[7] memory what) {
        return _safeChecks(c);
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

/// @notice OFFLINE stand-in with a Safe v1.4.1 proxy's observable shape: the singleton in slot 0 (as `SafeProxy`
///         stores it), the four views the gate reads, each configurable, and the guard slot written by the test. The
///         fork tests (test/deploy/fork) use a real Safe v1.4.1 proxy from Arc's SafeProxyFactory instead.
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
///         refuses unless the Safe is a Safe v1.4.1 proxy: `getOwners` answers (no silent skip), the deploy key is not
///         an owner, threshold >= 2, no module, no guard, slot 0 is a singleton from the config's `safeChecks`, and
///         `VERSION()` is 1.4.1. One test per refusal, one control that passes, and the two flipped PoCs.
contract IA3DeployChecksTest is Test {
    IA3DeployHarness internal h;
    address internal constant SINGLETON = address(0x5161E70); // offline stand-in for a config safeChecks.singletons entry
    address internal constant DEPLOYER = address(0xDE91);
    bytes32 internal constant GUARD_SLOT = 0x4a204f620c8c5ccdca3fd54d003badd85ba500436a431f0cbda4f558c93c34c8;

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
        c.safeSingletons = new address[](1);
        c.safeSingletons[0] = SINGLETON;
    }

    /// @dev 2-of-3, no module, no guard, singleton from the config, VERSION 1.4.1: the shape §7 / §10 step 1 ask for.
    function _goodSafe() internal returns (IA3MockSafe s) {
        address[] memory o = new address[](3);
        o[0] = address(0x0A11CE);
        o[1] = address(0x0B0B);
        o[2] = address(0x0C0C);
        s = new IA3MockSafe(SINGLETON, o, 2);
    }

    function _refuses(Portal9Cfg memory c, uint256 check) internal {
        (bool[7] memory ok, string[7] memory what) = h.safeChecks(c);
        assertFalse(ok[check], what[check]);
        vm.expectRevert(bytes(what[check]));
        h.requireReady(c);
    }

    // ================================================================ control
    function test_IA3_005_requireReadyAcceptsASafeV141Shape() public {
        Portal9Cfg memory c = _cfg(address(_goodSafe()));
        (bool[7] memory ok,) = h.safeChecks(c);
        for (uint256 i; i < 7; ++i) {
            assertTrue(ok[i]);
        }
        h.requireReady(c); // does not revert
    }

    // ================================================================ the IA-3 PoCs, flipped
    /// @notice Was `test_IA3_005_requireReadyAcceptsANonSafe`: a plain contract as `safe`. Now refused: `getOwners()`
    ///         fails (no try/catch fallthrough), and so do the singleton and VERSION checks.
    function test_IA3_005_requireReadyRefusesANonSafe() public {
        Portal9Cfg memory c = _cfg(address(new IA3NotASafe()));
        (bool[7] memory ok,) = h.safeChecks(c);
        assertFalse(ok[0], "getOwners");
        assertFalse(ok[2], "threshold");
        assertFalse(ok[3], "modules");
        assertFalse(ok[5], "singleton");
        assertFalse(ok[6], "VERSION");
        _refuses(c, 0);
    }

    /// @notice Was `test_IA3_005_requireReadyAcceptsASafeWithAModuleAndThresholdOne`: now refused (threshold first, the
    ///         module too). The deploy key as an owner is still refused, as before.
    function test_IA3_005_requireReadyRefusesASafeWithAModuleAndThresholdOne() public {
        IA3ModuleSafe s = new IA3ModuleSafe(address(0x0A11CE), address(0xBAD0));
        Portal9Cfg memory c = _cfg(address(s));
        (bool[7] memory ok,) = h.safeChecks(c);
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

    function test_IA3_005_refusesAnotherVersion() public {
        IA3MockSafe s = _goodSafe();
        s.set(address(0), "1.5.0", false, false);
        _refuses(_cfg(address(s)), 6);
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
