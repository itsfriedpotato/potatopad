// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {DeployArgusMigration} from "../script/DeployArgusMigration.s.sol";
import {ArgusMigration} from "../src/ArgusMigration.sol";
import {MockERC20} from "./mocks/MockERC20.sol";
import {MockWallet} from "./mocks/MockWallet.sol";

/// @dev One test function on purpose. vm.setEnv is process-wide and forge runs test functions in parallel, so
///      separate functions overwrite each other's environment (measured: 3 of 6 failed on each other's values).
contract DeployScriptTest is Test {
    uint256 internal constant ARC_CHAIN_ID = 5042;
    address internal constant LOOKALIKE = 0xB09fBCe91FcC0F493207F4EC7BF5317c75902C43;

    DeployArgusMigration internal script;
    MockERC20 internal token;
    address internal eoaOwner = makeAddr("eoaOwner");

    function _resetEnv() internal {
        vm.chainId(31337);
        vm.setEnv("MIGRATE_OLD_TOKEN", vm.toString(address(token)));
        vm.setEnv("MIGRATE_OWNER", vm.toString(eoaOwner));
        vm.setEnv("MIGRATE_DEPOSIT_DURATION", "1209600");
        vm.setEnv("MIGRATE_CLAIM_DURATION", "7776000");
        vm.setEnv("MIGRATE_LATE_PENALTY_BPS", "2500");
        vm.setEnv("MIGRATE_CANCEL_GRACE", "2592000");
        vm.setEnv("MIGRATE_DEPLOYER", vm.toString(makeAddr("deployer")));
    }

    function test_deployScript_allSixScenarios() public {
        script = new DeployArgusMigration();
        token = new MockERC20(18, 0);

        _resetEnv();
        _localChain_acceptsOwnerWithoutCode_andAppliesEveryParameter();
        _resetEnv();
        _arc_refusesOwnerWithoutCode();
        _resetEnv();
        _arc_acceptsOwnerWithCode();
        _resetEnv();
        _refusesTheLookalike_evenLocally();
        _resetEnv();
        _refusesOldTokenWithoutCode();
        _resetEnv();
        _refusesValuesThatWouldTruncate();
    }

    function _localChain_acceptsOwnerWithoutCode_andAppliesEveryParameter() internal {
        vm.setEnv("MIGRATE_DEPOSIT_DURATION", "111");
        vm.setEnv("MIGRATE_CLAIM_DURATION", "222");
        vm.setEnv("MIGRATE_LATE_PENALTY_BPS", "333");
        vm.setEnv("MIGRATE_CANCEL_GRACE", "444");
        assertEq(block.chainid, 31337);
        ArgusMigration m = script.run();
        assertEq(address(m.oldToken()), address(token));
        assertEq(m.owner(), eoaOwner);
        assertEq(m.depositDuration(), 111);
        assertEq(m.claimDuration(), 222);
        assertEq(m.latePenaltyBps(), 333);
        assertEq(m.cancelGrace(), 444);
    }

    function _arc_refusesOwnerWithoutCode() internal {
        vm.chainId(ARC_CHAIN_ID);
        vm.expectRevert(abi.encodeWithSelector(DeployArgusMigration.OwnerHasNoCode.selector, eoaOwner, ARC_CHAIN_ID));
        script.run();
    }

    function _arc_acceptsOwnerWithCode() internal {
        vm.chainId(ARC_CHAIN_ID);
        MockWallet safe = new MockWallet();
        vm.setEnv("MIGRATE_OWNER", vm.toString(address(safe)));
        assertEq(script.run().owner(), address(safe));
    }

    function _refusesTheLookalike_evenLocally() internal {
        vm.etch(LOOKALIKE, hex"00");
        vm.setEnv("MIGRATE_OLD_TOKEN", vm.toString(LOOKALIKE));
        vm.expectRevert(abi.encodeWithSelector(DeployArgusMigration.LookalikeToken.selector, LOOKALIKE));
        script.run();
    }

    function _refusesOldTokenWithoutCode() internal {
        address nothing = makeAddr("nothing");
        vm.setEnv("MIGRATE_OLD_TOKEN", vm.toString(nothing));
        vm.expectRevert(abi.encodeWithSelector(DeployArgusMigration.OldTokenHasNoCode.selector, nothing));
        script.run();
    }

    function _refusesValuesThatWouldTruncate() internal {
        vm.setEnv("MIGRATE_LATE_PENALTY_BPS", "65536");
        vm.expectRevert(abi.encodeWithSelector(DeployArgusMigration.ValueTooLarge.selector, "MIGRATE_LATE_PENALTY_BPS", 65536));
        script.run();
    }
}
