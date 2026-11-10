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

/// @title R10PinnedSafeFork - round 10, on Arc (read-only): the committed config's pinned Safe, the real ops Safe
///        `PINNED_OPS_SAFE`, at the chain's head: the forge gate's Safe checks pass with the pin, but check 3 passes
///        exactly when every kept module's denied (leaked) key is off, read here directly; its pinned facts and its
///        creation transaction (Tooling D1 I6) verify. It fails on any drift on chain (a module removed, a Safe
///        transaction executed): then the pin is read again and moved, never this test loosened. Without the pin,
///        checks 3, 12 (buybackWallet) and 14 (nonce 0) refuse it: the last part shows that.
contract R10PinnedSafeForkTest is Test {
    string constant CONFIG = "/../docs/portal9/deploy/portal9-deploy-config.json";

    function test_R10_theGateAdmitsTheRealPinnedSafeAtTheHead() public {
        vm.createSelectFork(ArcForkRpc.url());
        R10PinnedSafeForkHarness g = new R10PinnedSafeForkHarness();
        Portal9Cfg memory c = g.load(string.concat(vm.projectRoot(), CONFIG));
        if (!c.safePinned) {
            vm.skip(true);
            return;
        }
        assertEq(c.safe, ArcK.PINNED_OPS_SAFE);
        g.requireNonNull(c);
        (bool[] memory ok, string[] memory what) = g.safeChecks(c);
        for (uint256 i; i < ok.length; ++i) {
            if (i != 3) assertTrue(ok[i], what[i]);
        }
        // Check 3: the pinned modules exactly (asserted by their own tests) and each kept module's denied key off,
        // read here directly: while a leaked key is live and not switched off, the gate must refuse.
        assertEq(ok[3], _keysOff(c), "check 3 is exactly: every kept module's denied key is off");
        assertEq(g.pinProblem(c), "");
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
        c.safePinned = false;
        (ok,) = g.safeChecks(c);
        assertFalse(ok[12], "unpinned: buybackWallet as an owner");
        assertFalse(ok[14], "unpinned: nonce() is not 0");
        if (c.pinModules.length != 0) assertFalse(ok[3], "unpinned: a module");
    }

    /// @dev Each pinned module's key, read directly: not the denied key, or its off getter true.
    function _keysOff(Portal9Cfg memory c) internal view returns (bool) {
        for (uint256 i; i < c.pinModules.length; ++i) {
            (bool s, bytes memory r) =
                c.pinModules[i].staticcall(abi.encodeWithSignature(c.pinKeyGetters[i]));
            bool keyOk = s && r.length == 32 && abi.decode(r, (address)) != c.pinDeniedKeys[i];
            bool off;
            if (bytes(c.pinOffGetters[i]).length != 0) {
                (s, r) = c.pinModules[i].staticcall(abi.encodeWithSignature(c.pinOffGetters[i]));
                off = s && r.length == 32 && abi.decode(r, (bool));
            }
            if (!keyOk && !off) return false;
        }
        return true;
    }
}
