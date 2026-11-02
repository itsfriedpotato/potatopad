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

    // Run D3 (T6): the three more views the add-on's stage reads, and a venue's `safe()`.
    mapping(bytes32 => address) public priceReader;
    mapping(bytes32 => bool) public isCurrentPriceOnly;
    mapping(address => bool) public isPriceReader;
    address public safe;

    function setReader(bytes32 k, address r, bool currentOnly) external {
        priceReader[k] = r;
        isCurrentPriceOnly[k] = currentOnly;
        isPriceReader[r] = true;
    }

    function setSafe(address s) external {
        safe = s;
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

    function checkAddon(address safe, Portal9Line memory l, string memory j) external returns (uint256, uint256) {
        _fails = 0;
        _checks = 0;
        _checkAddon(safe, l, j);
        return (_fails, _checks);
    }

    function notAdmittedHolds(uint8 post, bool admitted_) external pure returns (bool) {
        return _notAdmittedHolds(post, admitted_);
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
        assertEq(h.step("post-unpause", "addon"), 4);
        vm.expectRevert(bytes("Portal9: PORTAL9_CHECK_AFTER is 12.11, 12.11a, 12.11b or addon"));
        h.step("post-unpause", "12.12");
        vm.expectRevert(bytes("Portal9: PORTAL9_CHECK_AFTER is 12.11, 12.11a, 12.11b or addon"));
        h.step("post-unpause", "");
        vm.expectRevert(bytes("Portal9: PORTAL9_CHECK_STAGE is deploy or post-unpause"));
        h.step("final", "12.11a");
    }

    /// @notice Run D3 (T6): the add-on's stage holds 12.11b's checks, then its own, each bound.
    /// @notice A quote not admitted at deploy may be admitted after the add-on's steps, and at no stage before them.
    function test_D3_a_late_admission_only_at_the_addons_stage() public view {
        for (uint8 post; post < 4; ++post) {
            assertTrue(h.notAdmittedHolds(post, false));
            assertFalse(h.notAdmittedHolds(post, true));
        }
        assertTrue(h.notAdmittedHolds(4, true));
    }

    function test_D3_addon_stage_keeps_12_11b() public {
        s.setPaused(false);
        s.setDex(F7, VenueKind.CL_TICKSPACING);
        assertEq(h.check(l, 4, MANIFEST), 1, "12.11b expected at the add-on's stage");
        s.setVenue(F7, AERO_LITE);
        assertEq(h.check(l, 4, MANIFEST), 0, "12.11b executed");
    }

    function _addonFile(address[4] memory a, bytes32 h0) internal view returns (string memory j) {
        string[4] memory names =
            ["ArgusV6V4PriceRecorder", "ArgusV6V4RecordedTwapReader", "ArgusV6SafePriceFeed", "ArgusV6SafePriceReader"];
        j = '{"contracts":{';
        for (uint256 i; i < 4; ++i) {
            j = string.concat(
                j,
                i == 0 ? '"' : ',"',
                names[i],
                '":{"address":"',
                vm.toString(a[i]),
                '","runtimeCodeHash":"',
                vm.toString(i == 0 ? h0 : keccak256(a[i].code)),
                '"}'
            );
        }
        j = string.concat(j, "}}");
    }

    function test_D3_addon_checks_are_each_bound() public {
        // forge-lint: disable-next-line(unsafe-typecast)
        (bytes32 rec, bytes32 safeKind) = (bytes32("V4_RECORDED_TWAP"), bytes32("SAFE_SET_PRICE"));
        PostUnpauseLineStandIn r = new PostUnpauseLineStandIn(); // the recorder, and its `safe()`
        PostUnpauseLineStandIn f = new PostUnpauseLineStandIn(); // the feed
        address rr = address(new PostUnpauseLineStandIn());
        address sr = address(new PostUnpauseLineStandIn());
        address[4] memory a = [address(r), rr, address(f), sr];
        string memory j = _addonFile(a, keccak256(address(r).code));
        address safe = address(0x5AFE);
        (uint256 fails, uint256 checks) = h.checkAddon(safe, l, j);
        assertEq(checks, 18, "four contracts twice, two kinds five times each");
        assertEq(fails, 8, "nothing enabled, no Safe: the readers, the venues, the Safes");
        s.setReader(rec, rr, false);
        s.setReader(safeKind, sr, false);
        s.setVenue(address(r), rec);
        s.setVenue(address(f), safeKind);
        r.setSafe(safe);
        f.setSafe(safe);
        (fails,) = h.checkAddon(safe, l, j);
        assertEq(fails, 0, "enabled");
        (fails,) = h.checkAddon(address(0xBAD), l, j);
        assertEq(fails, 2, "another Safe");
        (fails,) = h.checkAddon(safe, l, _addonFile(a, bytes32(uint256(1))));
        assertEq(fails, 1, "another build's code");
        a[1] = sr;
        (fails,) = h.checkAddon(safe, l, _addonFile(a, keccak256(address(r).code)));
        assertEq(fails, 1, "the file names another reader");
        s.setReader(safeKind, sr, true);
        a[1] = rr;
        (fails,) = h.checkAddon(safe, l, j);
        assertEq(fails, 1, "a current-price-only kind");
        s.setVenue(address(f), rec);
        s.setReader(safeKind, sr, false);
        (fails,) = h.checkAddon(safe, l, j);
        assertEq(fails, 1, "a venue under another kind");
    }
}
