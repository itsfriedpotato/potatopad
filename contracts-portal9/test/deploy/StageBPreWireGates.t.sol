// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {ArgusV6VestingVault} from "../../src/ArgusV6VestingVault.sol";
import {ArgusV6LaunchMath} from "../../src/libraries/ArgusV6LaunchMath.sol";
import {Portal9Cfg, Portal9Line} from "../../script/Portal9DeployBase.sol";
import {DeployPortal9Portal} from "../../script/DeployPortal9Portal.s.sol";
import {CheckPortal9PreWire} from "../../script/CheckPortal9.s.sol";

/// @dev Answers `sweeper()` with the Safe, with code that is not the vault's.
contract SweeperStandIn {
    address public immutable sweeper;

    constructor(address s) {
        sweeper = s;
    }
}

/// @notice Stage B's last checks (`DeployPortal9Portal._beforeBroadcast`) and `_withoutMetadata`, without a chain: the
///         config is the committed one with stand-ins, the line linked to this test build's own `ArgusV6LaunchMath` (so `_portalCreationCode`'s
///         `--libraries` rule holds), and the vault is deployed here.
contract StageBGateHarness is DeployPortal9Portal {
    function load(string memory path) external view returns (Portal9Cfg memory) {
        return _loadConfig(path);
    }

    function predict(Portal9Cfg memory c, Portal9Line memory l) external view returns (address) {
        return _predictPortal(c, l);
    }

    function beforeBroadcast(Portal9Cfg memory c, Portal9Line memory l, address predicted) external {
        _beforeBroadcast(c, l, predicted);
    }

    function withoutMetadata(bytes memory code) external pure returns (bytes memory) {
        return _withoutMetadata(code);
    }
}

/// @notice `CheckPortal9PreWire.run()`'s checks (`_runPreWire`) on a loaded config and predicted file: `_requireReady`
///         and `_preWire` stand in (the chain's checks; `_preWire` itself is tested on the fork), so the order and the
///         predicted-file match are tested here.
contract PreWireRunHarness is CheckPortal9PreWire {
    bool public readyRefuses;
    uint256 public constant PRE_WIRE_RESULT = 7;

    function setReadyRefuses(bool r) external {
        readyRefuses = r;
    }

    function _requireReady(Portal9Cfg memory) internal view override {
        require(!readyRefuses, "stand-in: _requireReady refused");
    }

    function _preWire(Portal9Cfg memory, Portal9Line memory) internal pure override returns (uint256) {
        return PRE_WIRE_RESULT;
    }

    function load(string memory path) external view returns (Portal9Cfg memory) {
        return _loadConfig(path);
    }

    function runPreWire(Portal9Cfg memory c, string memory pj) external returns (uint256) {
        return _runPreWire(c, pj);
    }

    function expectedSafeNonce() external view returns (uint256) {
        return _expectedSafeNonce();
    }
}

/// @notice Re-audit RA-T-5 (and RA-T-11): the guards the re-audit found untested.
///         - Stage B's own call of the vault check (`_beforeBroadcast`; the fork test calls the check directly): a
///           predicted file naming a vault of another sweeper, or other code answering the Safe as sweeper, is refused
///           before anything is sent.
///         - `_withoutMetadata` refuses a malformed CBOR tail and a code shorter than its length word.
///         - `CheckPortal9PreWire.run()`: the config's readiness is checked, then the predicted file's match, and the
///           pre-wire result is what `run` reports; the expected Safe nonce is `PORTAL9_SAFE_NONCE` (RA-T-11).
contract StageBPreWireGatesTest is Test {
    /// @dev The committed production config (its Safe and deployer null; filled with stand-ins below).
    string constant CONFIG = "/../docs/portal9/deploy/portal9-deploy-config.json";
    string constant ANVIL_PREDICTED = "/../docs/portal9/deploy/portal9-predicted-addresses.anvil.json";
    string constant NOT_SAFE_VAULT =
        "Portal9: the predicted vesting vault is not a vault of the Safe (no code, or sweeper() is not addresses.safe; R2-T-3)";
    string constant NOT_THIS_VAULT =
        "Portal9: the predicted vesting vault's runtime is not this build's ArgusV6VestingVault(Safe) (R2-T-3)";

    function _line(address vault) internal pure returns (Portal9Line memory l) {
        l.lineControl = address(0x1C);
        l.quoteRegistry = address(0x9E);
        l.feeRouter = address(0xFE);
        l.vestingVault = vault;
        l.launchMath = address(ArgusV6LaunchMath);
    }

    function test_RA_T_5_stageBRefusesAnotherVaultBeforeBroadcasting() public {
        StageBGateHarness h = new StageBGateHarness();
        Portal9Cfg memory c = h.load(string.concat(vm.projectRoot(), CONFIG));
        (c.safe, c.deployer) = (address(0x5AFE), address(0xDE91)); // TEST-ONLY stand-ins
        Portal9Line memory l = _line(address(new ArgusV6VestingVault(c.safe)));
        address predicted = h.predict(c, l);
        h.beforeBroadcast(c, l, predicted); // control: the Safe's vault passes
        vm.expectRevert(bytes("Portal9: the predicted file has no Portal - run `tools/portal9-deploy predict`"));
        h.beforeBroadcast(c, l, address(0));
        vm.expectRevert(bytes("Portal9: this build's Portal prediction differs from the file"));
        h.beforeBroadcast(c, l, address(uint160(predicted) ^ 1));
        l.vestingVault = address(new ArgusV6VestingVault(address(0xBAD5))); // a vault of another sweeper
        assertEq(h.predict(c, l), predicted, "the vault is not in the Portal's prediction: only the check tells");
        vm.expectRevert(bytes(NOT_SAFE_VAULT));
        h.beforeBroadcast(c, l, predicted);
        l.vestingVault = address(new SweeperStandIn(c.safe)); // the Safe as sweeper, not the vault's code
        vm.expectRevert(bytes(NOT_THIS_VAULT));
        h.beforeBroadcast(c, l, predicted);
    }

    function test_RA_T_5_withoutMetadataRefusesAMalformedTail() public {
        StageBGateHarness h = new StageBGateHarness();
        assertEq(h.withoutMetadata(hex"6001_aabb_0002"), hex"6001", "a 2-byte tail and its length word removed");
        vm.expectRevert(bytes("Portal9: malformed metadata tail (R2-T-3)"));
        h.withoutMetadata(hex"6001_0005"); // the length word claims more than the code holds
        vm.expectRevert(bytes("Portal9: malformed metadata tail (R2-T-3)"));
        h.withoutMetadata(hex"ffff");
        vm.expectRevert(bytes("Portal9: no runtime code (R2-T-3)"));
        h.withoutMetadata(hex"60");
    }

    function test_RA_T_5_preWireRunChecksReadinessThenThePredictedFile() public {
        PreWireRunHarness h = new PreWireRunHarness();
        Portal9Cfg memory c = h.load(string.concat(vm.projectRoot(), CONFIG));
        string memory pj = vm.readFile(string.concat(vm.projectRoot(), ANVIL_PREDICTED));
        // TEST-ONLY: the rehearsal's predicted file with the Safe and deployer it was made for
        (c.safe, c.deployer) = (vm.parseJsonAddress(pj, ".safe"), vm.parseJsonAddress(pj, ".deployer"));
        assertEq(h.runPreWire(c, pj), h.PRE_WIRE_RESULT(), "ready, the file this config's: the pre-wire result");
        h.setReadyRefuses(true);
        vm.expectRevert(bytes("stand-in: _requireReady refused"));
        h.runPreWire(c, pj);
        h.setReadyRefuses(false);
        string memory otherSafe = vm.replace(pj, vm.toString(c.safe), vm.toString(address(0x5AFE5AFE)));
        vm.expectRevert(bytes("Portal9: predicted file is for another Safe"));
        h.runPreWire(c, otherSafe);
        string memory otherDeployer = vm.replace(pj, vm.toString(c.deployer), vm.toString(address(0xDE9DE9)));
        vm.expectRevert(bytes("Portal9: predicted file is for another deployer"));
        h.runPreWire(c, otherDeployer);
    }

    /// @notice AF-61 (P9 audit final changes; `R2 J8`): stage B refuses, before anything is sent, a vault at the
    ///         PoolManager, the PositionManager, the FeeRouter or the predicted Portal (`wire` would accept it, and
    ///         every launch would fail). Each excluded address in turn; the Safe's real vault passes.
    function test_AF_61_stageBRefusesAVaultAtAnExcludedAddress() public {
        StageBGateHarness h = new StageBGateHarness();
        Portal9Cfg memory c = h.load(string.concat(vm.projectRoot(), CONFIG));
        (c.safe, c.deployer) = (address(0x5AFE), address(0xDE91)); // TEST-ONLY stand-ins
        Portal9Line memory l = _line(address(new ArgusV6VestingVault(c.safe)));
        address predicted = h.predict(c, l);
        h.beforeBroadcast(c, l, predicted); // control
        address[4] memory at = [c.poolManager, c.positionManager, l.feeRouter, predicted];
        string[4] memory why = [
            "Portal9: the vesting vault is the PoolManager (AF-61)",
            "Portal9: the vesting vault is the PositionManager (AF-61)",
            "Portal9: the vesting vault is the FeeRouter (AF-61)",
            "Portal9: the vesting vault is the Portal (AF-61)"
        ];
        for (uint256 i; i < 4; ++i) {
            l.vestingVault = at[i];
            assertEq(h.predict(c, l), predicted, "the vault is not in the Portal's prediction");
            vm.expectRevert(bytes(why[i]));
            h.beforeBroadcast(c, l, predicted);
        }
    }

    /// @notice AF-61: the pre-wire check (`CheckPortal9PreWire._runPreWire`) refuses a predicted file whose vault is the
    ///         PoolManager, the PositionManager, the FeeRouter or the file's own Portal, before the chain is read.
    function test_AF_61_preWireRefusesAVaultAtAnExcludedAddress() public {
        PreWireRunHarness h = new PreWireRunHarness();
        Portal9Cfg memory c = h.load(string.concat(vm.projectRoot(), CONFIG));
        string memory pj = vm.readFile(string.concat(vm.projectRoot(), ANVIL_PREDICTED));
        // TEST-ONLY: the rehearsal's predicted file with the Safe and deployer it was made for
        (c.safe, c.deployer) = (vm.parseJsonAddress(pj, ".safe"), vm.parseJsonAddress(pj, ".deployer"));
        assertEq(h.runPreWire(c, pj), h.PRE_WIRE_RESULT(), "control: the committed file passes");
        address vault = vm.parseJsonAddress(pj, ".line.VestingVault");
        address[4] memory at = [
            c.poolManager,
            c.positionManager,
            vm.parseJsonAddress(pj, ".line.FeeRouter"),
            vm.parseJsonAddress(pj, ".portal.address")
        ];
        string[4] memory why = [
            "Portal9: the vesting vault is the PoolManager (AF-61)",
            "Portal9: the vesting vault is the PositionManager (AF-61)",
            "Portal9: the vesting vault is the FeeRouter (AF-61)",
            "Portal9: the vesting vault is the Portal (AF-61)"
        ];
        for (uint256 i; i < 4; ++i) {
            string memory bad = vm.replace(
                pj,
                string.concat('"VestingVault": "', vm.toString(vault), '"'),
                string.concat('"VestingVault": "', vm.toString(at[i]), '"')
            );
            assertEq(vm.parseJsonAddress(bad, ".line.VestingVault"), at[i], "the file now names the excluded address");
            vm.expectRevert(bytes(why[i]));
            h.runPreWire(c, bad);
        }
    }

    /// @dev RA-T-11: the pre-wire check expects `PORTAL9_SAFE_NONCE` (`tools/portal9-deploy prewire --safe-nonce`) like
    ///      `check`. "7" is the value IA3DeployChecks sets too, so the process-wide variable never races.
    function test_RA_T_11_preWireTakesTheExpectedSafeNonce() public {
        PreWireRunHarness h = new PreWireRunHarness();
        vm.setEnv("PORTAL9_SAFE_NONCE", "7");
        assertEq(h.expectedSafeNonce(), 7);
    }
}
