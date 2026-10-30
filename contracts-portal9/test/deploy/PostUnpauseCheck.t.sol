// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Portal9Line} from "../../script/Portal9DeployBase.sol";
import {CheckPortal9} from "../../script/CheckPortal9.s.sol";
import {VenueKind} from "../../src/types/ArgusV6Types.sol";

/// @dev The three views the post-unpause stage reads, settable: LineControl's `launchesPaused` and `dexFactories`,
///      QuoteRegistry's `priceVenues` (one contract stands in for both).
contract PostUnpauseLineStandIn {
    bool public launchesPaused = true;
    mapping(address => bool) internal _listed;
    mapping(address => VenueKind) internal _kind;
    mapping(address => bool) internal _approved;
    mapping(address => bytes32) internal _venueKind;

    function setPaused(bool p) external {
        launchesPaused = p;
    }

    function setDex(address f, VenueKind k) external {
        _listed[f] = true;
        _kind[f] = k;
    }

    function setVenue(address f, bytes32 k) external {
        _approved[f] = true;
        _venueKind[f] = k;
    }

    function dexFactories(address f) external view returns (bool, VenueKind) {
        return (_listed[f], _kind[f]);
    }

    function priceVenues(address f) external view returns (bool, bytes32) {
        return (_approved[f], _venueKind[f]);
    }
}

contract PostUnpauseHarness is CheckPortal9 {
    function check(Portal9Line memory l, uint8 post, string memory manifestJson) external returns (uint256) {
        _fails = 0;
        _checks = 0;
        _checkPostUnpause(l, post, manifestJson);
        return _fails;
    }

    function step(string memory stage, string memory after_) external pure returns (uint8) {
        return _stepOf(stage, after_);
    }
}

/// @notice Run A21 (T6, Andrew's round 7): CheckPortal9's post-unpause stage. After 12.11 launches are unpaused; the
///         canary manifest's 12.11a factory (the generated post-deploy venue, 0x7F83) is a DEX factory of its kind from
///         12.11a and an approved AERO_LITE_TWAP price venue from 12.11b, and neither before.
contract PostUnpauseCheckTest is Test {
    address internal constant F7 = 0x7F83235643181E440433400a027618Cd50879751;
    // forge-lint: disable-next-line(unsafe-typecast)
    bytes32 internal constant AERO_LITE = bytes32("AERO_LITE_TWAP");
    string internal constant MANIFEST = '{"dexFactory":{"step":"12.11a","factory":"0x7F83235643181E440433400a027618Cd50879751",'
        '"kind":2},"priceVenue":{"step":"12.11b","factory":"0x7F83235643181E440433400a027618Cd50879751",'
        '"venueKind":"AERO_LITE_TWAP"}}';

    PostUnpauseHarness internal h;
    PostUnpauseLineStandIn internal s;
    Portal9Line internal l;

    function setUp() public {
        h = new PostUnpauseHarness();
        s = new PostUnpauseLineStandIn();
        l.lineControl = address(s);
        l.quoteRegistry = address(s);
    }

    function test_T6_each_post_unpause_step_passes_on_its_state_only() public {
        assertEq(h.check(l, 1, MANIFEST), 1, "12.11: still paused");
        s.setPaused(false);
        assertEq(h.check(l, 1, MANIFEST), 0, "12.11: unpaused, nothing listed");
        assertEq(h.check(l, 2, MANIFEST), 1, "12.11a expected, not executed");
        s.setDex(F7, VenueKind.CL_TICKSPACING);
        assertEq(h.check(l, 1, MANIFEST), 1, "12.11a executed, not expected");
        assertEq(h.check(l, 2, MANIFEST), 0, "12.11a");
        assertEq(h.check(l, 3, MANIFEST), 1, "12.11b expected, not executed");
        s.setVenue(F7, AERO_LITE);
        assertEq(h.check(l, 2, MANIFEST), 1, "12.11b executed, not expected");
        assertEq(h.check(l, 3, MANIFEST), 0, "12.11b");
        s.setPaused(true);
        assertEq(h.check(l, 3, MANIFEST), 1, "paused again");
    }

    function test_T6_the_kinds_and_the_factory_are_bound() public {
        s.setPaused(false);
        s.setDex(F7, VenueKind.V3_FEE); // the wrong kind (1 makes every markPool through it revert)
        // forge-lint: disable-next-line(unsafe-typecast)
        s.setVenue(F7, bytes32("UNI_V3_TWAP"));
        assertEq(h.check(l, 3, MANIFEST), 2, "both kinds wrong");
        string memory other = '{"dexFactory":{"factory":"0x0000000000000000000000000000000000000077","kind":2},'
            '"priceVenue":{"factory":"0x0000000000000000000000000000000000000077","venueKind":"AERO_LITE_TWAP"}}';
        assertEq(h.check(l, 1, other), 1, "a manifest naming another factory than the generated post-deploy venue");
    }

    function test_T6_the_linked_half_checks_the_pause_only() public {
        assertEq(h.check(l, 3, ""), 1, "paused");
        s.setPaused(false);
        assertEq(h.check(l, 3, ""), 0, "unpaused; the venue and factory are the plain half's");
    }

    /// @dev `_stepOf` is what `_postUnpauseStep` applies to PORTAL9_CHECK_STAGE / PORTAL9_CHECK_AFTER (read without
    ///      vm.setEnv here: the environment is the process's, shared with suites running in parallel).
    function test_T6_the_stage_and_step() public {
        assertEq(h.step("deploy", ""), 0, "deploy by default");
        assertEq(h.step("deploy", "12.11b"), 0);
        assertEq(h.step("post-unpause", "12.11"), 1);
        assertEq(h.step("post-unpause", "12.11a"), 2);
        assertEq(h.step("post-unpause", "12.11b"), 3);
        vm.expectRevert(bytes("Portal9: PORTAL9_CHECK_AFTER is 12.11, 12.11a or 12.11b"));
        h.step("post-unpause", "12.12");
        vm.expectRevert(bytes("Portal9: PORTAL9_CHECK_AFTER is 12.11, 12.11a or 12.11b"));
        h.step("post-unpause", "");
        vm.expectRevert(bytes("Portal9: PORTAL9_CHECK_STAGE is deploy or post-unpause"));
        h.step("final", "12.11a");
    }
}
