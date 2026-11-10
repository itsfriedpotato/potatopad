// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Portal9DeployBase, Portal9Cfg} from "../../../script/Portal9DeployBase.sol";
import {Portal9ArcConstants as ArcK} from "../../../script/Portal9ArcConstants.sol";
import {ArcForkRpc} from "../../arc/ArcForkRpc.sol";

/// @notice Round 10: the production gate (the real canonical rows, `_safeCanon` not overridden) with its Safe checks
///         exposed, expecting the nonce base as stages A and B do.
contract R10PinnedSafeForkHarness is Portal9DeployBase {
    function _expectedSafeNonceOf(Portal9Cfg memory c) internal pure override returns (uint256) {
        return _safeNonceBaseOf(c);
    }

    function load(string memory path) external view returns (Portal9Cfg memory) {
        return _loadConfig(path);
    }

    function safeChecks(Portal9Cfg memory c) external view returns (bool[] memory ok, string[] memory what) {
        (bool[N_SAFE_CHECKS] memory o, string[N_SAFE_CHECKS] memory w) = _safeChecks(c);
        ok = new bool[](N_SAFE_CHECKS);
        what = new string[](N_SAFE_CHECKS);
        for (uint256 i; i < N_SAFE_CHECKS; ++i) {
            (ok[i], what[i]) = (o[i], w[i]);
        }
    }

    function pinProblem(Portal9Cfg memory c) external view returns (string memory) {
        return _safePinProblem(c);
    }

    function requireNonNull(Portal9Cfg memory c) external pure {
        _requireNonNull(c);
    }

    function verifySafeCreation(Portal9Cfg memory c) external view {
        _verifySafeCreation(c);
    }
}

/// @title R10PinnedSafeFork - round 10, on Arc (read-only): the real ops Safe `PINNED_OPS_SAFE` through the production
///        gate at block 30,475,061, the block its history review covered (p9-opsafe-review's full log scan): nonce()
///        16, both modules enabled, both leaked module keys live. The first case's pin is that reviewed state written
///        out with a key check per module (the data-driven check, proved on the real modules); the second reads the
///        committed config's pin (the owner keeps both modules with their keys: no key check).
contract R10PinnedSafeForkTest is Test {
    string constant CONFIG = "/../docs/portal9/deploy/portal9-deploy-config.json";
    uint256 constant REVIEWED_BLOCK = 30_475_061;
    address constant ATTEST = 0xb4f1f596EBa7014634dE2CD2581175D46f28204b;
    address constant ADMISSION = 0x09F375Ce35614bF91cA89541a3FebBDd4209d7Ca;
    address constant ATTEST_SIGNER = 0xC50503470292657e3ADE6692e5CAe25f980e2968; // leaked (2026-10-21)
    address constant ADMISSION_KEEPER = 0x4e2afb3341A8edc65215cC3028717920D21c2053; // leaked (2026-10-21)

    /// @dev The ops Safe as reviewed at REVIEWED_BLOCK (read on Arc 2026-11-10), on the committed config's other inputs.
    function _reviewed(R10PinnedSafeForkHarness g) internal view returns (Portal9Cfg memory c) {
        c = g.load(string.concat(vm.projectRoot(), CONFIG));
        c.safe = ArcK.PINNED_OPS_SAFE;
        c.safeCreationTx = 0x78ded9455e79e2180483d654122df605167550985578f6a4e172284e3b3cbd17;
        c.buybackWallet = 0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4;
        c.safePinned = true;
        c.pinSafe = ArcK.PINNED_OPS_SAFE;
        c.pinSingleton = 0x29fcB43b46531BcA003ddC8FCB67FFE91900C762;
        c.pinVersion = "1.4.1";
        c.pinOwners = new address[](3);
        (c.pinOwners[0], c.pinOwners[1], c.pinOwners[2]) = (
            0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4,
            0x80e550d91e6b018C8618ac8bF16480859fC25C02,
            0x9d8E7171CEA1B2619859c526B01085FA45B444a7
        );
        c.pinThreshold = 2;
        c.pinFallbackHandler = 0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99;
        c.pinModules = new address[](2);
        (c.pinModules[0], c.pinModules[1]) = (ATTEST, ADMISSION);
        c.pinModuleCodeHashes = new bytes32[](2);
        (c.pinModuleCodeHashes[0], c.pinModuleCodeHashes[1]) = (
            0xe1ae07d1fb3a3d4ebb776f9674618b11b85e384976365081dcbb5b010597888e,
            0x455e0058c048dee69dba411c62ebe954139875f90cf06da3468b3ab28cd896bc
        );
        c.pinKeyGetters = new string[](2);
        (c.pinKeyGetters[0], c.pinKeyGetters[1]) = ("signer()", "keeper()");
        c.pinDeniedKeys = new address[](2);
        (c.pinDeniedKeys[0], c.pinDeniedKeys[1]) = (ATTEST_SIGNER, ADMISSION_KEEPER);
        c.pinOffGetters = new string[](2);
        (c.pinOffGetters[0], c.pinOffGetters[1]) = ("paused()", "halted()");
        c.safeNonceBase = 16;
    }

    function test_R10_theGateOnTheRealOpsSafeAtTheReviewedBlock() public {
        vm.createSelectFork(ArcForkRpc.url(), REVIEWED_BLOCK);
        R10PinnedSafeForkHarness g = new R10PinnedSafeForkHarness();
        Portal9Cfg memory c = _reviewed(g);
        g.requireNonNull(c);
        // Both leaked keys are live and neither module is paused or halted: check 3 refuses; every other check passes.
        (bool[] memory ok, string[] memory what) = g.safeChecks(c);
        for (uint256 i; i < ok.length; ++i) {
            if (i != 3) assertTrue(ok[i], what[i]);
        }
        assertFalse(ok[3], "the leaked module keys are live");
        assertEq(g.pinProblem(c), "");
        // With other denied keys, check 3 passes: the module list, its order and both code hashes are the real Safe's.
        (c.pinDeniedKeys[0], c.pinDeniedKeys[1]) = (address(0xDEAD1), address(0xDEAD2));
        (ok, what) = g.safeChecks(c);
        assertTrue(ok[3], what[3]);
        // One module's code hash wrong: refused.
        c.pinModuleCodeHashes[1] = bytes32(uint256(1));
        (ok,) = g.safeChecks(c);
        assertFalse(ok[3], "a wrong code hash");
        // The creation transaction verifies (Tooling D1 I6); the official host may answer null once: one retry.
        for (uint256 attempt;; ++attempt) {
            try g.verifySafeCreation(c) {
                break;
            } catch (bytes memory err) {
                if (attempt != 0) {
                    assembly ("memory-safe") {
                        revert(add(err, 0x20), mload(err))
                    }
                }
                emit log_named_bytes("creation read failed once (official host); waiting 60 s, then one retry", err);
                vm.sleep(60_000);
            }
        }
        // The same Safe without its pin: the fresh-Safe checks refuse it (its modules, buybackWallet, its nonce).
        c = _reviewed(g);
        c.safePinned = false;
        (ok,) = g.safeChecks(c);
        assertFalse(ok[3], "unpinned: a module");
        assertFalse(ok[12], "unpinned: buybackWallet as an owner");
        assertFalse(ok[14], "unpinned: nonce() is not 0");
    }

    /// @notice The committed config's own pin (owner ruling 2026-11-10: both modules kept with their keys, no key
    ///         check) passes every Safe check and the pinned facts at its own `reviewedThroughBlock`.
    function test_R10_theCommittedPinPassesAtTheReviewedBlock() public {
        string memory json = vm.readFile(string.concat(vm.projectRoot(), CONFIG));
        vm.createSelectFork(ArcForkRpc.url(), vm.parseJsonUint(json, ".safePin.reviewedThroughBlock"));
        R10PinnedSafeForkHarness g = new R10PinnedSafeForkHarness();
        Portal9Cfg memory c = g.load(string.concat(vm.projectRoot(), CONFIG));
        assertTrue(c.safePinned, "the committed config pins the ops Safe");
        assertEq(c.safe, ArcK.PINNED_OPS_SAFE);
        assertEq(c.safeNonceBase, vm.parseJsonUint(json, ".safePin.expectedLiveNonce"));
        g.requireNonNull(c);
        (bool[] memory ok, string[] memory what) = g.safeChecks(c);
        for (uint256 i; i < ok.length; ++i) {
            assertTrue(ok[i], what[i]);
        }
        assertEq(g.pinProblem(c), "");
    }
}
