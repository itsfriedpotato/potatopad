// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Portal9Canary} from "../../script/CanaryPortal9.s.sol";

/// @dev The canary script's manifest and skip-list readers, exposed (run A12).
contract CanaryManifestHarness is Portal9Canary {
    string internal _path;

    function setPath(string memory p) external {
        _path = p;
    }

    function _manifestPath() internal view override returns (string memory) {
        return _path;
    }

    function manifestExcluded() external view returns (string[] memory) {
        return _manifestExcluded();
    }

    function skipUnpriced() external view returns (string[] memory) {
        return _skipUnpriced();
    }

    function named(string[] memory list, string memory name) external pure returns (bool) {
        return _named(list, name);
    }
}

/// @title CanaryManifestTest - run A12 (M, 2026-10-25): the canary set every later script reads is the manifest's
///        (`skipped` at the build, `dropped` after it), and the build's skip list is `PORTAL9_CANARY_SKIP_UNPRICED`,
///        comma-separated; no file, no exclusion.
contract CanaryManifestTest is Test {
    CanaryManifestHarness h;

    function setUp() public {
        h = new CanaryManifestHarness();
    }

    function test_A12_manifest_skipped_and_dropped_are_excluded() public {
        h.setPath(string.concat(vm.projectRoot(), "/test/deploy/fixtures/a12-manifest/portal9-canary-manifest.json"));
        string[] memory out = h.manifestExcluded();
        assertEq(out.length, 2);
        assertEq(out[0], "XAUM");
        assertEq(out[1], "bUSDC-ARGUS");
        assertTrue(h.named(out, "XAUM"));
        assertTrue(h.named(out, "bUSDC-ARGUS"));
        assertFalse(h.named(out, "USDC"));
        assertFalse(h.named(out, "bUSDC-EURC"));
    }

    function test_A12_no_manifest_file_excludes_nothing() public {
        h.setPath("");
        assertEq(h.manifestExcluded().length, 0);
        h.setPath(string.concat(vm.projectRoot(), "/test/deploy/fixtures/a12-manifest/does-not-exist.json"));
        assertEq(h.manifestExcluded().length, 0);
    }

    function test_A12_skip_list_is_the_env_split_on_commas() public {
        vm.setEnv("PORTAL9_CANARY_SKIP_UNPRICED", "");
        assertEq(h.skipUnpriced().length, 0);
        vm.setEnv("PORTAL9_CANARY_SKIP_UNPRICED", "WETH");
        string[] memory one = h.skipUnpriced();
        assertEq(one.length, 1);
        assertEq(one[0], "WETH");
        vm.setEnv("PORTAL9_CANARY_SKIP_UNPRICED", "WETH,bUSDC-EURC");
        string[] memory two = h.skipUnpriced();
        assertEq(two.length, 2);
        assertEq(two[1], "bUSDC-EURC");
        assertTrue(h.named(two, "bUSDC-EURC"));
        assertFalse(h.named(two, "EURC"));
        vm.setEnv("PORTAL9_CANARY_SKIP_UNPRICED", "");
    }
}
