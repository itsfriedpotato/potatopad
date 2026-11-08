// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {DeployArgusMigration} from "../script/DeployArgusMigration.s.sol";
import {ArgusMigration} from "../src/ArgusMigration.sol";
import {MockERC20} from "./mocks/MockERC20.sol";
import {MockWallet} from "./mocks/MockWallet.sol";
import {MockSourcePool, MockPoolManager, MockPortal} from "./mocks/MockSwapVenues.sol";

/// The real script with Portal 9's Arc address filled in, which is all it lacks until Portal 9 is live.
contract DeployWithPinnedPortal is DeployArgusMigration {
    address internal immutable _portal;

    constructor(address portal_) {
        _portal = portal_;
    }

    function _arcPortal() internal view override returns (address) {
        return _portal;
    }
}

/// The real script, unmodified, with one read-only accessor for the Portal it pins. The pin is a constant in the script
/// (`ARC_PORTAL`), not an environment value, so this is the only way a test can know which case applies today.
contract ReadArcPin is DeployArgusMigration {
    function arcPin() external view returns (address) {
        return _arcPortal();
    }
}

/// @dev One test function on purpose. vm.setEnv is process-wide and forge runs test functions in parallel, so
///      separate functions overwrite each other's environment (measured: 3 of 6 failed on each other's values).
contract DeployScriptTest is Test {
    uint256 internal constant ARC_CHAIN_ID = 5042;
    address internal constant LOOKALIKE = 0xB09fBCe91FcC0F493207F4EC7BF5317c75902C43;

    address internal constant KAIRO = 0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA;
    address internal constant KAIRO_POOL = 0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db;
    address internal constant ARC_USDC = 0x3600000000000000000000000000000000000000;
    address internal constant ARC_PM = 0x8366a39CC670B4001A1121B8F6A443A643e40951;

    DeployArgusMigration internal script;
    MockERC20 internal token;
    MockERC20 internal usdc;
    MockSourcePool internal pool;
    MockPortal internal portal;
    MockPortal internal arcPortal;
    DeployWithPinnedPortal internal arcScript;
    address internal safe;
    address internal eoaOwner = makeAddr("eoaOwner");

    function _resetEnv() internal {
        vm.chainId(31337);
        vm.setEnv("MIGRATE_OLD_TOKEN", vm.toString(address(token)));
        vm.setEnv("MIGRATE_OWNER", vm.toString(safe));
        vm.setEnv("MIGRATE_OWNER_SAFE", vm.toString(safe));
        vm.setEnv("MIGRATE_QUOTE_TOKEN", vm.toString(address(usdc)));
        vm.setEnv("MIGRATE_SOURCE_POOL", vm.toString(address(pool)));
        vm.setEnv("MIGRATE_PORTAL", vm.toString(address(portal)));
        vm.setEnv("MIGRATE_EXPECTED_QUOTE_TOKEN", vm.toString(address(usdc)));
        vm.setEnv("MIGRATE_EXPECTED_SOURCE_POOL", vm.toString(address(pool)));
        vm.setEnv("MIGRATE_EXPECTED_PORTAL", vm.toString(address(portal)));
        vm.setEnv("MIGRATE_DEPOSIT_DURATION", "1209600");
        vm.setEnv("MIGRATE_CLAIM_DURATION", "7776000");
        vm.setEnv("MIGRATE_LATE_PENALTY_BPS", "2500");
        vm.setEnv("MIGRATE_CANCEL_GRACE", "2592000");
        vm.setEnv("MIGRATE_DEPLOYER", vm.toString(makeAddr("deployer")));
    }

    /// Arc, as far as the script can see: real addresses, mock code. Sets the env to the Arc values.
    function _resetArc() internal {
        _resetEnv();
        vm.chainId(ARC_CHAIN_ID);
        vm.setEnv("MIGRATE_OLD_TOKEN", vm.toString(KAIRO));
        vm.setEnv("MIGRATE_QUOTE_TOKEN", vm.toString(ARC_USDC));
        vm.setEnv("MIGRATE_SOURCE_POOL", vm.toString(KAIRO_POOL));
        vm.setEnv("MIGRATE_PORTAL", vm.toString(address(arcPortal)));
    }

    function test_deployScript_allScenarios() public {
        script = new DeployArgusMigration();
        token = new MockERC20(18, 0);
        usdc = new MockERC20(6, 0);
        pool = new MockSourcePool(address(token), address(usdc), 1e18);
        portal = new MockPortal(address(new MockPoolManager(100, 1e18)));
        safe = address(new MockWallet());
        vm.etch(KAIRO, address(token).code);
        vm.etch(ARC_USDC, address(usdc).code);
        vm.etch(KAIRO_POOL, address(new MockSourcePool(KAIRO, ARC_USDC, 1e18)).code);
        vm.etch(ARC_PM, hex"00");
        arcPortal = new MockPortal(ARC_PM);
        arcScript = new DeployWithPinnedPortal(address(arcPortal));

        _resetEnv();
        _localChain_appliesEveryParameter();
        _resetEnv();
        _r13_ownerMustBeTheSafe();
        _resetEnv();
        _r13_safeMustHaveCode_onEveryChain();
        _resetEnv();
        _r13_expectedAddresses_local();
        _resetEnv();
        _r13_otherChainsAreRefused();
        _resetArc();
        _r13_arc_refusesUntilThePortalIsPinned();
        _resetArc();
        _r13_arc_expectedAddresses();
        _resetArc();
        _r13_arc_acceptsTheRealConfiguration();
        _resetEnv();
        _refusesTheLookalike_evenLocally();
        _resetEnv();
        _refusesOldTokenWithoutCode();
        _resetEnv();
        _refusesValuesThatWouldTruncate();
        // Ruling V3, on the local chain and on Arc: no chain is exempt.
        _resetEnv();
        _v3_bothSidesOfEveryBound(script, 31337);
        _resetArc();
        _v3_bothSidesOfEveryBound(arcScript, ARC_CHAIN_ID);
        _resetEnv();
        _v3_prdDefaultsDeploy();
        // Audit round 2, M-1 and L-3.
        _resetEnv();
        _malformedValuesAreRefused();
        _resetEnv();
        _unsetValuesTakeThePrdDefaults();
    }

    function _localChain_appliesEveryParameter() internal {
        vm.setEnv("MIGRATE_DEPOSIT_DURATION", "86411");
        vm.setEnv("MIGRATE_CLAIM_DURATION", "2592022");
        vm.setEnv("MIGRATE_LATE_PENALTY_BPS", "333");
        vm.setEnv("MIGRATE_CANCEL_GRACE", "604844");
        assertEq(block.chainid, 31337);
        ArgusMigration m = script.run();
        assertEq(address(m.oldToken()), address(token));
        assertEq(address(m.quoteToken()), address(usdc));
        assertEq(m.sourcePool(), address(pool));
        assertEq(m.portal(), address(portal));
        assertEq(m.poolManager(), portal.poolManager());
        assertEq(m.owner(), safe);
        assertEq(m.depositDuration(), 86411);
        assertEq(m.claimDuration(), 2592022);
        assertEq(m.latePenaltyBps(), 333);
        assertEq(m.cancelGrace(), 604844);
    }

    /// Y7: any address but the configured Safe, on either side of the comparison.
    function _r13_ownerMustBeTheSafe() internal {
        address other = address(new MockWallet());
        vm.setEnv("MIGRATE_OWNER", vm.toString(other));
        vm.expectRevert(abi.encodeWithSelector(DeployArgusMigration.OwnerIsNotTheSafe.selector, other, safe));
        script.run();
        _resetEnv();
        vm.setEnv("MIGRATE_OWNER_SAFE", vm.toString(other));
        vm.expectRevert(abi.encodeWithSelector(DeployArgusMigration.OwnerIsNotTheSafe.selector, safe, other));
        script.run();
        _resetEnv();
        vm.setEnv("MIGRATE_OWNER_SAFE", "");
        vm.expectRevert();
        script.run();
    }

    /// v1.4 has no local-chain exemption from R-13, so M1's is gone.
    function _r13_safeMustHaveCode_onEveryChain() internal {
        vm.setEnv("MIGRATE_OWNER", vm.toString(eoaOwner));
        vm.setEnv("MIGRATE_OWNER_SAFE", vm.toString(eoaOwner));
        vm.expectRevert(abi.encodeWithSelector(DeployArgusMigration.OwnerHasNoCode.selector, eoaOwner, 31337));
        script.run();
        _resetArc();
        vm.setEnv("MIGRATE_OWNER", vm.toString(eoaOwner));
        vm.setEnv("MIGRATE_OWNER_SAFE", vm.toString(eoaOwner));
        vm.expectRevert(abi.encodeWithSelector(DeployArgusMigration.OwnerHasNoCode.selector, eoaOwner, ARC_CHAIN_ID));
        arcScript.run();
    }

    function _r13_expectedAddresses_local() internal {
        address wrong = makeAddr("wrong");
        string[3] memory names = ["MIGRATE_QUOTE_TOKEN", "MIGRATE_SOURCE_POOL", "MIGRATE_PORTAL"];
        address[3] memory want = [address(usdc), address(pool), address(portal)];
        for (uint256 i; i < names.length; i++) {
            vm.setEnv(names[i], vm.toString(wrong));
            vm.expectRevert(abi.encodeWithSelector(DeployArgusMigration.UnexpectedAddress.selector, names[i], wrong, want[i]));
            script.run();
            _resetEnv();
        }
    }

    function _r13_otherChainsAreRefused() internal {
        vm.chainId(1);
        vm.expectRevert(abi.encodeWithSelector(DeployArgusMigration.UnsupportedChain.selector, 1));
        script.run();
    }

    /// Round 8 T18: this used to assume `ARC_PORTAL` is zero, so pinning it (AA1, a launch gate) failed the whole test.
    /// Now both cases hold whatever the constant is: an unpinned script refuses Arc, and the real script either refuses
    /// (unpinned today) or accepts only its own pin.
    function _r13_arc_refusesUntilThePortalIsPinned() internal {
        DeployWithPinnedPortal unpinned = new DeployWithPinnedPortal(address(0));
        vm.expectRevert(abi.encodeWithSelector(DeployArgusMigration.ExpectedAddressNotPinned.selector, "portal", ARC_CHAIN_ID));
        unpinned.run();

        address pin = new ReadArcPin().arcPin();
        if (pin == address(0)) {
            vm.expectRevert(abi.encodeWithSelector(DeployArgusMigration.ExpectedAddressNotPinned.selector, "portal", ARC_CHAIN_ID));
            script.run();
            return;
        }
        // Pinned: any other Portal is refused by name, even one wired to Arc's PoolManager.
        vm.expectRevert(abi.encodeWithSelector(DeployArgusMigration.UnexpectedAddress.selector, "MIGRATE_PORTAL", address(arcPortal), pin));
        script.run();
        // And the pin itself deploys, once it answers Arc's PoolManager (MockPortal's is an immutable, so its code carries it).
        vm.etch(pin, address(arcPortal).code);
        vm.setEnv("MIGRATE_PORTAL", vm.toString(pin));
        ArgusMigration m = script.run();
        assertEq(m.portal(), pin);
        assertEq(m.poolManager(), ARC_PM);
    }

    function _r13_arc_expectedAddresses() internal {
        address wrong = makeAddr("wrong");
        string[3] memory names = ["MIGRATE_QUOTE_TOKEN", "MIGRATE_SOURCE_POOL", "MIGRATE_PORTAL"];
        address[3] memory want = [ARC_USDC, KAIRO_POOL, address(arcPortal)];
        for (uint256 i; i < names.length; i++) {
            vm.setEnv(names[i], vm.toString(wrong));
            vm.expectRevert(abi.encodeWithSelector(DeployArgusMigration.UnexpectedAddress.selector, names[i], wrong, want[i]));
            arcScript.run();
            _resetArc();
        }
        // The EXPECTED_ variables are for chain 31337 only. On Arc they change nothing.
        vm.setEnv("MIGRATE_EXPECTED_SOURCE_POOL", vm.toString(wrong));
        vm.setEnv("MIGRATE_SOURCE_POOL", vm.toString(wrong));
        vm.expectRevert(abi.encodeWithSelector(DeployArgusMigration.UnexpectedAddress.selector, "MIGRATE_SOURCE_POOL", wrong, KAIRO_POOL));
        arcScript.run();
        _resetArc();
        // Any old token but KAIRO has no pinned pool.
        vm.setEnv("MIGRATE_OLD_TOKEN", vm.toString(address(token)));
        vm.expectRevert(abi.encodeWithSelector(DeployArgusMigration.NoSourcePoolForOldToken.selector, address(token), ARC_CHAIN_ID));
        arcScript.run();
        _resetArc();
        // A Portal wired to another PoolManager is not Portal 9 on Arc.
        MockPoolManager otherManager = new MockPoolManager(100, 1e18);
        address wrongPortal = address(new MockPortal(address(otherManager)));
        DeployWithPinnedPortal wrongLine = new DeployWithPinnedPortal(wrongPortal);
        vm.setEnv("MIGRATE_PORTAL", vm.toString(wrongPortal));
        vm.expectRevert(abi.encodeWithSelector(DeployArgusMigration.WrongPoolManager.selector, address(otherManager), ARC_PM));
        wrongLine.run();
    }

    function _r13_arc_acceptsTheRealConfiguration() internal {
        ArgusMigration m = arcScript.run();
        assertEq(address(m.oldToken()), KAIRO);
        assertEq(address(m.quoteToken()), ARC_USDC);
        assertEq(m.sourcePool(), KAIRO_POOL);
        assertEq(m.portal(), address(arcPortal));
        assertEq(m.poolManager(), ARC_PM);
        assertEq(m.owner(), safe);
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
    function _v3_bothSidesOfEveryBound(DeployArgusMigration s, uint256 chainId) internal {
        assertEq(block.chainid, chainId);
        _v3_oneParameter(s, "MIGRATE_DEPOSIT_DURATION", 1 days, 60 days);
        _v3_oneParameter(s, "MIGRATE_CLAIM_DURATION", 30 days, 365 days);
        _v3_oneParameter(s, "MIGRATE_CANCEL_GRACE", 7 days, 90 days);
    }

    function _v3_oneParameter(DeployArgusMigration s, string memory name, uint256 min, uint256 max) internal {
        uint256 tooBig = uint256(type(uint64).max) + 1;
        uint256[4] memory refused = [min - 1, max + 1, 0, tooBig];
        for (uint256 i; i < refused.length; i++) {
            vm.setEnv(name, vm.toString(refused[i]));
            vm.expectRevert(abi.encodeWithSelector(DeployArgusMigration.DurationOutOfBounds.selector, name, refused[i], min, max));
            s.run();
        }
        uint256[2] memory allowed = [min, max];
        for (uint256 i; i < allowed.length; i++) {
            vm.setEnv(name, vm.toString(allowed[i]));
            ArgusMigration m = s.run();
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

    /// vm.envOr falls back to its default on a value it cannot parse, so `180d` used to deploy 90 days, irreversibly.
    function _malformedValuesAreRefused() internal {
        string[4] memory names = ["MIGRATE_DEPOSIT_DURATION", "MIGRATE_CLAIM_DURATION", "MIGRATE_LATE_PENALTY_BPS", "MIGRATE_CANCEL_GRACE"];
        string[5] memory bad = ["180d", "400 days", "-1", "7776000.9", "115792089237316195423570985008687907853269984665640564039457584007913129639936"];
        for (uint256 n; n < names.length; n++) {
            for (uint256 b; b < bad.length; b++) {
                vm.setEnv(names[n], bad[b]);
                vm.expectRevert();
                script.run();
            }
            _resetEnv();
        }
        vm.setEnv("MIGRATE_DEPLOYER", "not-an-address");
        vm.expectRevert();
        script.run();
    }

    /// An empty variable counts as unset, which is the only way to clear one in-process, so this reaches the real defaults.
    function _unsetValuesTakeThePrdDefaults() internal {
        vm.setEnv("MIGRATE_DEPOSIT_DURATION", "");
        vm.setEnv("MIGRATE_CLAIM_DURATION", "");
        vm.setEnv("MIGRATE_LATE_PENALTY_BPS", "");
        vm.setEnv("MIGRATE_CANCEL_GRACE", "");
        // And the deployer's default branch: the script sender, which here is this test contract.
        vm.setEnv("MIGRATE_DEPLOYER", "");
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)));
        ArgusMigration m = script.run();
        assertEq(address(m), predicted, "with no MIGRATE_DEPLOYER, the deployer is the script's sender");
        assertEq(m.depositDuration(), 14 days);
        assertEq(m.claimDuration(), 90 days);
        assertEq(m.latePenaltyBps(), 2_500);
        assertEq(m.cancelGrace(), 30 days);
    }

    function _refusesValuesThatWouldTruncate() internal {
        vm.setEnv("MIGRATE_LATE_PENALTY_BPS", "65536");
        vm.expectRevert(abi.encodeWithSelector(DeployArgusMigration.ValueTooLarge.selector, "MIGRATE_LATE_PENALTY_BPS", 65536));
        script.run();
    }
}
