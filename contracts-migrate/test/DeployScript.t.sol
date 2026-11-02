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

    function test_deployScript_allScenarios() public {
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
        // Ruling V3, on the local chain and on Arc: no chain is exempt.
        _resetEnv();
        _v3_bothSidesOfEveryBound(31337, eoaOwner);
        _resetEnv();
        vm.chainId(ARC_CHAIN_ID);
        _v3_bothSidesOfEveryBound(ARC_CHAIN_ID, address(new MockWallet()));
        _resetEnv();
        _v3_prdDefaultsDeploy();
    }

    function _localChain_acceptsOwnerWithoutCode_andAppliesEveryParameter() internal {
        vm.setEnv("MIGRATE_DEPOSIT_DURATION", "86411");
        vm.setEnv("MIGRATE_CLAIM_DURATION", "2592022");
        vm.setEnv("MIGRATE_LATE_PENALTY_BPS", "333");
        vm.setEnv("MIGRATE_CANCEL_GRACE", "604844");
        assertEq(block.chainid, 31337);
        ArgusMigration m = script.run();
        assertEq(address(m.oldToken()), address(token));
        assertEq(m.owner(), eoaOwner);
        assertEq(m.depositDuration(), 86411);
        assertEq(m.claimDuration(), 2592022);
        assertEq(m.latePenaltyBps(), 333);
        assertEq(m.cancelGrace(), 604844);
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

    /// Six bounds, each tested one second outside (refused, with the exact error) and exactly on it (deployed).
    /// Zero and a value above uint64 are refused too, so nothing truncates its way past a bound.
    function _v3_bothSidesOfEveryBound(uint256 chainId, address owner) internal {
        assertEq(block.chainid, chainId);
        _v3_oneParameter("MIGRATE_DEPOSIT_DURATION", 1 days, 60 days, owner);
        _v3_oneParameter("MIGRATE_CLAIM_DURATION", 30 days, 365 days, owner);
        _v3_oneParameter("MIGRATE_CANCEL_GRACE", 7 days, 90 days, owner);
    }

    function _v3_oneParameter(string memory name, uint256 min, uint256 max, address owner) internal {
        vm.setEnv("MIGRATE_OWNER", vm.toString(owner));
        uint256 tooBig = uint256(type(uint64).max) + 1;
        uint256[4] memory refused = [min - 1, max + 1, 0, tooBig];
        for (uint256 i; i < refused.length; i++) {
            vm.setEnv(name, vm.toString(refused[i]));
            vm.expectRevert(abi.encodeWithSelector(DeployArgusMigration.DurationOutOfBounds.selector, name, refused[i], min, max));
            script.run();
        }
        uint256[2] memory allowed = [min, max];
        for (uint256 i; i < allowed.length; i++) {
            vm.setEnv(name, vm.toString(allowed[i]));
            ArgusMigration m = script.run();
            uint256 applied = keccak256(bytes(name)) == keccak256("MIGRATE_DEPOSIT_DURATION")
                ? m.depositDuration()
                : keccak256(bytes(name)) == keccak256("MIGRATE_CLAIM_DURATION") ? m.claimDuration() : m.cancelGrace();
            assertEq(applied, allowed[i]);
        }
        // Back to a value inside the bounds, so the next parameter's refusals are its own.
        vm.setEnv(name, vm.toString(min));
    }

    /// _resetEnv sets the PRD defaults (14 days, 90 days, 30 days), so this deploys them through the real bounds.
    function _v3_prdDefaultsDeploy() internal {
        ArgusMigration m = script.run();
        assertEq(m.depositDuration(), 14 days);
        assertEq(m.claimDuration(), 90 days);
        assertEq(m.cancelGrace(), 30 days);
    }

    function _refusesValuesThatWouldTruncate() internal {
        vm.setEnv("MIGRATE_LATE_PENALTY_BPS", "65536");
        vm.expectRevert(abi.encodeWithSelector(DeployArgusMigration.ValueTooLarge.selector, "MIGRATE_LATE_PENALTY_BPS", 65536));
        script.run();
    }
}
