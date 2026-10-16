// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {ArgusV6LineControl} from "../../src/ArgusV6LineControl.sol";
import {IArgusV6LineControl} from "../../src/interfaces/IArgusV6LineControl.sol";
import {ArgusV6SafeOwned} from "../../src/base/ArgusV6SafeOwned.sol";
import {VenueKind} from "../../src/types/ArgusV6Types.sol";

/// @notice R-LC-1 ... R-LC-5 (PRD §6.7) and the LineControl rows of §7.
contract ArgusV6LineControlTest is Test {
    address constant SAFE = address(0x5AFE);
    address constant PAUSER = address(0xBA05E);
    address constant EVE = address(0xE7E);
    // R-LC-3 initial set (Arc mainnet).
    address constant UNI_V3 = 0xf0db7b58379503491d857dB50AC9ece64c653918;
    address constant AERO_LITE = 0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03;
    address constant UNI_V2 = 0x89e5DB8B5aA49aA85AC63f691524311AEB649eba;

    ArgusV6LineControl lc;

    function setUp() public {
        lc = new ArgusV6LineControl(SAFE, PAUSER);
        // Delta D1 (I9): it starts paused (test_DeltaD1_I9_constructorStartsPaused); the R-LC-1 cases below start from
        // an open line, so the Safe unpauses first.
        vm.prank(SAFE);
        lc.unpause();
    }

    /// @notice Delta D1 (I9, owner ruling 2026-10-08): a fresh LineControl has launches PAUSED and says so in the
    ///         constructor's `LaunchesPausedSet(false, true, deployer)` (the setters' old -> new semantics, R-LC-4). A
    ///         Portal wired to it refuses every launch until the Safe unpauses (ArgusV6PortalTest.test_DeltaD1_I9_*);
    ///         the pauser cannot unpause.
    ///         Cites R-LC-1 as amended in spec v2.29 (the constructor starts the line paused).
    function test_DeltaD1_I9_constructorStartsPaused() public {
        vm.recordLogs();
        ArgusV6LineControl fresh = new ArgusV6LineControl(SAFE, PAUSER);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertTrue(fresh.launchesPaused(), "starts paused");
        bool seen;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == IArgusV6LineControl.LaunchesPausedSet.selector) {
                (bool o, bool n) = abi.decode(logs[i].data, (bool, bool));
                assertFalse(o, "old: the zero default");
                assertTrue(n, "new: paused");
                assertEq(address(uint160(uint256(logs[i].topics[1]))), address(this), "by: the deployer");
                seen = true;
            }
        }
        assertTrue(seen, "the constructor emits LaunchesPausedSet");
        vm.prank(PAUSER);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        fresh.unpause();
        vm.prank(SAFE);
        fresh.unpause();
        assertFalse(fresh.launchesPaused());
    }

    function test_constructor_rejectsZeroSafe() public {
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        new ArgusV6LineControl(address(0), PAUSER);
    }

    // ---------------------------------------------------------------- R-LC-1
    /// @notice R-LC-1: `pause()` by the Safe or the pauser; event carries old/new values (R-LC-4).
    function test_R_LC_1_pauseBySafeOrPauser() public {
        assertFalse(lc.launchesPaused());
        vm.expectEmit(address(lc));
        emit IArgusV6LineControl.LaunchesPausedSet(false, true, PAUSER);
        vm.prank(PAUSER);
        lc.pause();
        assertTrue(lc.launchesPaused());

        vm.prank(SAFE);
        lc.unpause();
        vm.expectEmit(address(lc));
        emit IArgusV6LineControl.LaunchesPausedSet(false, true, SAFE);
        vm.prank(SAFE);
        lc.pause();
        assertTrue(lc.launchesPaused());
    }

    /// @notice R-LC-1: anyone else is refused.
    function test_R_LC_1_pauseByOtherReverts() public {
        vm.expectRevert(IArgusV6LineControl.NotSafeOrPauser.selector);
        vm.prank(EVE);
        lc.pause();
    }

    /// @notice R-LC-1: `unpause()` by the Safe only; the pauser cannot unpause.
    function test_R_LC_1_unpauseSafeOnly() public {
        vm.prank(PAUSER);
        lc.pause();
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        vm.prank(PAUSER);
        lc.unpause();
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        vm.prank(EVE);
        lc.unpause();
        vm.expectEmit(address(lc));
        emit IArgusV6LineControl.LaunchesPausedSet(true, false, SAFE);
        vm.prank(SAFE);
        lc.unpause();
        assertFalse(lc.launchesPaused());
    }

    /// @notice R-LC-1 / §7 "Set the pauser key": Safe-only, event old/new; the old key loses the power.
    function test_R_LC_1_setPauser() public {
        address next = address(0xBEEF);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        vm.prank(PAUSER);
        lc.setPauser(next);

        vm.expectEmit(address(lc));
        emit IArgusV6LineControl.PauserSet(PAUSER, next);
        vm.prank(SAFE);
        lc.setPauser(next);
        assertEq(lc.pauser(), next);

        vm.expectRevert(IArgusV6LineControl.NotSafeOrPauser.selector);
        vm.prank(PAUSER);
        lc.pause();
        vm.prank(next);
        lc.pause();
        assertTrue(lc.launchesPaused());

        // A zero pauser leaves only the Safe able to pause; address(0) cannot call.
        vm.prank(SAFE);
        lc.setPauser(address(0));
        vm.expectRevert(IArgusV6LineControl.NotSafeOrPauser.selector);
        vm.prank(next);
        lc.pause();
    }

    // ---------------------------------------------------------------- R-LC-2
    /// @notice R-LC-2: default 3,000; Safe-only, instant, 0 and 7,000 accepted; event old/new (R-LC-4).
    function test_R_LC_2_treasuryBps() public {
        assertEq(lc.treasuryBps(), 3_000);
        vm.expectEmit(address(lc));
        emit IArgusV6LineControl.TreasuryBpsSet(3_000, 0);
        vm.prank(SAFE);
        lc.setTreasuryBps(0);
        assertEq(lc.treasuryBps(), 0);
        vm.expectEmit(address(lc));
        emit IArgusV6LineControl.TreasuryBpsSet(0, 7_000);
        vm.prank(SAFE);
        lc.setTreasuryBps(7_000);
        assertEq(lc.treasuryBps(), 7_000);
        assertEq(lc.MAX_TREASURY_BPS(), 7_000);
    }

    /// @notice R-LC-2: above 7,000 reverts; non-Safe reverts.
    function test_R_LC_2_treasuryBpsBoundsAndAuth() public {
        vm.expectRevert(abi.encodeWithSelector(IArgusV6LineControl.TreasuryBpsAboveMax.selector, uint16(7_001)));
        vm.prank(SAFE);
        lc.setTreasuryBps(7_001);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        vm.prank(PAUSER);
        lc.setTreasuryBps(1);
    }

    /// @notice R-LC-2 fuzz: accepted iff x <= 7,000.
    function testFuzz_R_LC_2_treasuryBps(uint16 x) public {
        vm.prank(SAFE);
        if (x > 7_000) {
            vm.expectRevert(abi.encodeWithSelector(IArgusV6LineControl.TreasuryBpsAboveMax.selector, x));
            lc.setTreasuryBps(x);
        } else {
            lc.setTreasuryBps(x);
            assertEq(lc.treasuryBps(), x);
        }
    }

    // ---------------------------------------------------------------- R-LC-3
    /// @notice R-LC-3: the initial set with stored kinds, read back exactly; events (R-LC-4).
    function test_R_LC_3_initialDexFactories() public {
        vm.startPrank(SAFE);
        vm.expectEmit(address(lc));
        emit IArgusV6LineControl.DexFactoryAdded(UNI_V3, VenueKind.V3_FEE);
        lc.addDexFactory(UNI_V3, VenueKind.V3_FEE);
        lc.addDexFactory(AERO_LITE, VenueKind.CL_TICKSPACING);
        lc.addDexFactory(UNI_V2, VenueKind.V2);
        vm.stopPrank();

        (bool ok, VenueKind k) = lc.dexFactories(UNI_V3);
        assertTrue(ok);
        assertEq(uint8(k), uint8(VenueKind.V3_FEE));
        (ok, k) = lc.dexFactories(AERO_LITE);
        assertTrue(ok);
        assertEq(uint8(k), uint8(VenueKind.CL_TICKSPACING));
        (ok, k) = lc.dexFactories(UNI_V2);
        assertTrue(ok);
        assertEq(uint8(k), uint8(VenueKind.V2));
        (ok,) = lc.dexFactories(address(0x8366a39CC670B4001A1121B8F6A443A643e40951)); // v4 is not listed
        assertFalse(ok);
    }

    /// @notice R-LC-3: add-only - a factory cannot be re-added (its kind changes only through the one Safe correction,
    ///         Delta D1 I8d) and there is no remove.
    function test_R_LC_3_addOnly() public {
        vm.startPrank(SAFE);
        lc.addDexFactory(UNI_V3, VenueKind.V3_FEE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6LineControl.DexFactoryAlreadyAdded.selector, UNI_V3));
        lc.addDexFactory(UNI_V3, VenueKind.V2);
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        lc.addDexFactory(address(0), VenueKind.V2);
        vm.stopPrank();
        (, VenueKind k) = lc.dexFactories(UNI_V3);
        assertEq(uint8(k), uint8(VenueKind.V3_FEE));
        // No remove/replace function exists on the interface (checked by selector).
        (bool success,) = address(lc).call(abi.encodeWithSignature("removeDexFactory(address)", UNI_V3));
        assertFalse(success);
    }

    /// @notice R-LC-3: Safe-only.
    function test_R_LC_3_safeOnly() public {
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        vm.prank(PAUSER);
        lc.addDexFactory(UNI_V3, VenueKind.V3_FEE);
    }

    /// @notice Delta D1 (I8d, owner ruling 2026-10-08, option E): `correctDexFactoryKind` is Safe-only, for an added
    ///         factory only, to a DIFFERENT kind only, and once per factory; it emits the old and new kind. Other
    ///         factories keep their own one correction.
    ///         Cites R-LC-3 (spec v2.30 §0.21 item 1e: `correctDexFactoryKind`, option E; AF-44 / AF-74).
    function test_DeltaD1_I8d_correctDexFactoryKindOnce() public {
        vm.prank(SAFE);
        lc.addDexFactory(AERO_LITE, VenueKind.V3_FEE); // the wrong kind
        assertFalse(lc.dexFactoryCorrected(AERO_LITE));

        // A non-Safe caller (the pauser too).
        address[2] memory others = [PAUSER, EVE];
        for (uint256 i; i < 2; ++i) {
            vm.prank(others[i]);
            vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
            lc.correctDexFactoryKind(AERO_LITE, VenueKind.CL_TICKSPACING);
        }
        vm.startPrank(SAFE);
        // A factory that was never added.
        vm.expectRevert(abi.encodeWithSelector(IArgusV6LineControl.DexFactoryNotAdded.selector, UNI_V3));
        lc.correctDexFactoryKind(UNI_V3, VenueKind.V3_FEE);
        // The kind it already has.
        vm.expectRevert(
            abi.encodeWithSelector(IArgusV6LineControl.DexFactoryKindUnchanged.selector, AERO_LITE, VenueKind.V3_FEE)
        );
        lc.correctDexFactoryKind(AERO_LITE, VenueKind.V3_FEE);

        // The correction: once, old and new in the event.
        vm.expectEmit(address(lc));
        emit IArgusV6LineControl.DexFactoryKindCorrected(AERO_LITE, VenueKind.V3_FEE, VenueKind.CL_TICKSPACING);
        lc.correctDexFactoryKind(AERO_LITE, VenueKind.CL_TICKSPACING);
        (bool ok, VenueKind k) = lc.dexFactories(AERO_LITE);
        assertTrue(ok);
        assertEq(uint8(k), uint8(VenueKind.CL_TICKSPACING));
        assertTrue(lc.dexFactoryCorrected(AERO_LITE));

        // A second correction reverts, to any kind (the original included).
        VenueKind[4] memory all = [VenueKind.V2, VenueKind.V3_FEE, VenueKind.CL_TICKSPACING, VenueKind.ALGEBRA];
        for (uint256 i; i < 4; ++i) {
            vm.expectRevert(abi.encodeWithSelector(IArgusV6LineControl.DexFactoryAlreadyCorrected.selector, AERO_LITE));
            lc.correctDexFactoryKind(AERO_LITE, all[i]);
        }
        (, k) = lc.dexFactories(AERO_LITE);
        assertEq(uint8(k), uint8(VenueKind.CL_TICKSPACING), "unchanged by the refused calls");
        // Still add-only: no re-add.
        vm.expectRevert(abi.encodeWithSelector(IArgusV6LineControl.DexFactoryAlreadyAdded.selector, AERO_LITE));
        lc.addDexFactory(AERO_LITE, VenueKind.ALGEBRA);

        // Another factory has its own one correction.
        lc.addDexFactory(UNI_V2, VenueKind.ALGEBRA);
        lc.correctDexFactoryKind(UNI_V2, VenueKind.V2);
        (, k) = lc.dexFactories(UNI_V2);
        assertEq(uint8(k), uint8(VenueKind.V2));
        vm.stopPrank();
    }

    // ---------------------------------------------------------------- R-LC-5
    /// @notice R-LC-5: default 0; Safe-set up to the 50 USDC hard cap; event old/new (R-LC-4).
    function test_R_LC_5_launchFee() public {
        assertEq(lc.launchFee(), 0);
        assertEq(lc.MAX_LAUNCH_FEE(), 50e6);
        vm.expectEmit(address(lc));
        emit IArgusV6LineControl.LaunchFeeSet(0, 50e6);
        vm.prank(SAFE);
        lc.setLaunchFee(50e6);
        assertEq(lc.launchFee(), 50e6);
        vm.expectEmit(address(lc));
        emit IArgusV6LineControl.LaunchFeeSet(50e6, 0);
        vm.prank(SAFE);
        lc.setLaunchFee(0);
    }

    /// @notice R-LC-5: above the cap reverts; non-Safe reverts.
    function test_R_LC_5_capAndAuth() public {
        vm.expectRevert(abi.encodeWithSelector(IArgusV6LineControl.LaunchFeeAboveCap.selector, uint256(50e6 + 1)));
        vm.prank(SAFE);
        lc.setLaunchFee(50e6 + 1);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        vm.prank(EVE);
        lc.setLaunchFee(1);
    }

    // ---------------------------------------------------------------- R-LC-4
    /// @notice R-LC-4: every setter emits exactly one event carrying the old and the new value.
    function test_R_LC_4_everySetterEmitsOldAndNew() public {
        vm.startPrank(SAFE);
        vm.recordLogs();
        lc.setTreasuryBps(1_234);
        lc.setTreasuryBps(2_345);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 2);
        (uint16 o, uint16 n) = abi.decode(logs[1].data, (uint16, uint16));
        assertEq(o, 1_234);
        assertEq(n, 2_345);

        vm.recordLogs();
        lc.setLaunchFee(7e6);
        lc.setLaunchFee(9e6);
        logs = vm.getRecordedLogs();
        assertEq(logs.length, 2);
        (uint256 oldFee, uint256 newFee) = abi.decode(logs[1].data, (uint256, uint256));
        assertEq(oldFee, 7e6);
        assertEq(newFee, 9e6);

        vm.recordLogs();
        lc.pause();
        lc.pause(); // idempotent, still emits old = new = true
        lc.unpause();
        logs = vm.getRecordedLogs();
        assertEq(logs.length, 3);
        (bool op, bool np) = abi.decode(logs[1].data, (bool, bool));
        assertTrue(op && np);

        vm.recordLogs();
        lc.setPauser(EVE);
        logs = vm.getRecordedLogs();
        assertEq(logs.length, 1);
        assertEq(address(uint160(uint256(logs[0].topics[1]))), PAUSER);
        assertEq(address(uint160(uint256(logs[0].topics[2]))), EVE);
        vm.stopPrank();
    }
}
