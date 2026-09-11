// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

import {ArgusKeeperForwarder} from "../../src/ArgusKeeperForwarder.sol";
import {QuoteRoute, QuoteVenue} from "../../src/interfaces/IArgusQuoteRoutes.sol";
import {ArgusErrors} from "../../src/types/ArgusTypes.sol";

/// @dev A crank that records who called it with what, answers a route the
///      forwarder can key a window by, and can refuse with a custom error so
///      the forwarder's bubbling is observable. It reports the whole offer as
///      spent, so the window maths in these tests is exact.
contract RecordingSplitter {
    address public lastCaller;
    uint256 public lastIn;
    uint256 public lastMin;
    bool public refuse;
    QuoteRoute internal _route;

    error Refused(uint256 code);

    constructor(address pool, uint256 ceiling) {
        _route.venue = QuoteVenue.V3;
        _route.quote = address(0xA9C5);
        _route.pool = pool;
        _route.usdc = address(0x3600);
        _route.fee = 10_000;
        _route.maxPerWindow = ceiling;
    }

    function setRefuse(bool r) external {
        refuse = r;
    }

    function setCeiling(uint256 ceiling) external {
        _route.maxPerWindow = ceiling;
    }

    function route() external view returns (QuoteRoute memory) {
        return _route;
    }

    function convert(uint256 amountIn, uint256 minOut) external returns (uint256, uint256) {
        if (refuse) revert Refused(7);
        lastCaller = msg.sender;
        lastIn = amountIn;
        lastMin = minOut;
        return (amountIn, minOut + 2);
    }
}

/*//////////////////////////////////////////////////////////////////////////
    THE KEEPER FORWARDER (SPEC_PORTAL7.md §3.5)

    The rotation cases that matter, and the per-route window against REAL
    splitters, run in `ArgusV4HookedSplitter7.t.sol` K5, K6 and K7. These are
    the forwarder's own: who may write, who may call, that a call is passed
    through intact, that one route's window is shared by every splitter on it
    (review B, M-1), and the Safe's ceiling controls (review B, L-1).
//////////////////////////////////////////////////////////////////////////*/

contract ArgusKeeperForwarderTest is Test {
    ArgusKeeperForwarder internal fwd;
    RecordingSplitter internal sp;

    address internal constant SAFE = address(0x5AFE);
    address internal constant KEY = address(0x4EE9);
    address internal constant STRANGER = address(0x57AA);

    event KeeperSet(address indexed key, bool allowed);

    function setUp() public {
        fwd = new ArgusKeeperForwarder(SAFE);
        sp = new RecordingSplitter(POOL, 100e18);
    }

    address internal constant POOL = address(0x9001);

    function _accept(address key) internal {
        vm.prank(SAFE);
        fwd.setKeeper(key, true);
    }

    /// @notice W1. The admin is the Safe, fixed: the constructor refuses zero,
    ///     and the compiled ABI has no transfer, renounce, admin setter or
    ///     upgrade, nor a payable entry point.
    function test_W1_theAdminIsFixedAndNothingIsPayable() public {
        assertEq(fwd.admin(), SAFE, "admin");
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        new ArgusKeeperForwarder(address(0));

        string memory json = vm.readFile("out/ArgusKeeperForwarder.sol/ArgusKeeperForwarder.json");
        string[] memory fns = vm.parseJsonKeys(json, ".methodIdentifiers");
        assertGt(fns.length, 8, "CONTROL DEAD: the method list is nearly empty");
        for (uint256 i; i < fns.length; ++i) {
            bytes memory f = bytes(fns[i]);
            assertFalse(_startsWith(f, "transfer"), "a transfer function exists");
            assertFalse(_startsWith(f, "renounce"), "a renounce function exists");
            assertFalse(_startsWith(f, "setAdmin"), "an admin setter exists");
            assertFalse(_startsWith(f, "upgrade"), "an upgrade function exists");
        }
        vm.deal(address(this), 1 ether);
        (bool sent,) = address(fwd).call{value: 1}("");
        assertFalse(sent, "the forwarder accepted ether");
    }

    /// @notice W2. Only the Safe sets keys; a key is never zero; a write that
    ///     changes nothing is refused; more than one key may be accepted at
    ///     once, so a rotation never leaves a gap.
    function test_W2_onlyTheSafeSetsKeys() public {
        vm.expectRevert(ArgusKeeperForwarder.NotAdmin.selector);
        vm.prank(STRANGER);
        fwd.setKeeper(KEY, true);
        vm.expectRevert(ArgusKeeperForwarder.NotAdmin.selector);
        vm.prank(KEY);
        fwd.setKeeper(KEY, true);

        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        vm.prank(SAFE);
        fwd.setKeeper(address(0), true);

        vm.expectEmit(address(fwd));
        emit KeeperSet(KEY, true);
        vm.prank(SAFE);
        fwd.setKeeper(KEY, true);
        assertTrue(fwd.isKeeper(KEY), "not instant");

        vm.expectRevert(ArgusKeeperForwarder.Unchanged.selector);
        vm.prank(SAFE);
        fwd.setKeeper(KEY, true);

        vm.prank(SAFE);
        fwd.setKeeper(STRANGER, true);
        assertTrue(fwd.isKeeper(KEY) && fwd.isKeeper(STRANGER), "two keys cannot be accepted at once");

        vm.prank(SAFE);
        fwd.setKeeper(KEY, false);
        assertFalse(fwd.isKeeper(KEY), "the refusal did not land");
        assertTrue(fwd.isKeeper(STRANGER), "refusing one key refused another");
    }

    /// @notice W3. Only an accepted key may call through, and the Safe is not
    ///     one unless it accepts itself.
    function test_W3_onlyAnAcceptedKeyCalls() public {
        vm.expectRevert(ArgusKeeperForwarder.NotKeeper.selector);
        vm.prank(STRANGER);
        fwd.convert(address(sp), 1, 0);
        vm.expectRevert(ArgusKeeperForwarder.NotKeeper.selector);
        vm.prank(SAFE);
        fwd.convert(address(sp), 1, 0);
        assertEq(sp.lastCaller(), address(0), "a refused call reached the splitter");
    }

    /// @notice W4. A call is passed through intact: the splitter sees the
    ///     FORWARDER as its caller (the address it froze), the arguments
    ///     unchanged, its return values come back, and its revert comes back
    ///     byte for byte.
    function test_W4_aCallIsPassedThroughIntact() public {
        vm.prank(SAFE);
        fwd.setKeeper(KEY, true);

        vm.prank(KEY);
        (uint256 a, uint256 b) = fwd.convert(address(sp), 123, 456);
        assertEq(sp.lastCaller(), address(fwd), "the splitter did not see the forwarder");
        assertEq(sp.lastIn(), 123, "amountIn changed");
        assertEq(sp.lastMin(), 456, "minOut changed");
        assertEq(a, 123, "quoteSpent did not come back");
        assertEq(b, 458, "usdcOut did not come back");

        sp.setRefuse(true);
        vm.expectRevert(abi.encodeWithSelector(RecordingSplitter.Refused.selector, uint256(7)));
        vm.prank(KEY);
        fwd.convert(address(sp), 1, 0);
    }

    /// @notice W5. ONE ROUTE, ONE WINDOW (review B, M-1). Two splitters whose
    ///     frozen routes name the same pool share one budget: the first spends
    ///     most of it, the second is CLAMPED to what is left, a third call is
    ///     refused, and the hour rolling refills it. A splitter on another pool
    ///     is untouched throughout (the control).
    function test_W5_twoSplittersOnOneRouteShareOneWindow() public {
        RecordingSplitter twin = new RecordingSplitter(POOL, 100e18);
        RecordingSplitter elsewhere = new RecordingSplitter(address(0x9002), 100e18);
        _accept(KEY);
        bytes32 key = fwd.routeKeyOfSplitter(address(sp));
        assertEq(key, fwd.routeKeyOfSplitter(address(twin)), "fixture: one pool, two keys");
        assertTrue(key != fwd.routeKeyOfSplitter(address(elsewhere)), "fixture: two pools, one key");

        vm.prank(KEY);
        (uint256 first,) = fwd.convert(address(sp), 60e18, 0);
        assertEq(first, 60e18, "the first crank was clamped");

        vm.prank(KEY);
        (uint256 second,) = fwd.convert(address(twin), 60e18, 0);
        assertEq(second, 40e18, "the second splitter was not clamped to the route's window");
        (, uint256 spent) = fwd.windowOf(key);
        assertEq(spent, 100e18, "the window did not meter both splitters");

        vm.expectRevert(ArgusKeeperForwarder.RouteWindowExhausted.selector);
        vm.prank(KEY);
        fwd.convert(address(twin), 1e18, 0);

        // The other pool's window is its own.
        vm.prank(KEY);
        (uint256 other,) = fwd.convert(address(elsewhere), 60e18, 0);
        assertEq(other, 60e18, "another route's window was spent");

        vm.warp(block.timestamp + fwd.WINDOW());
        (uint64 openedAt, uint256 rolled) = fwd.windowOf(key);
        assertEq(openedAt, 0, "the rolled window still reports an open one");
        assertEq(rolled, 0, "the rolled window still reports a spend");
        vm.prank(KEY);
        (uint256 refilled,) = fwd.convert(address(sp), 60e18, 0);
        assertEq(refilled, 60e18, "the window did not refill after the hour");
    }

    /// @notice W6. THE SAFE'S CEILING (review B, L-1): a cut is instant and can
    ///     only narrow, every other change waits {RAISE_DELAY} and is named on
    ///     execute, and the cap never raises what a launch froze.
    function test_W6_theCeilingCutsInstantlyAndRaisesOnTheQueue() public {
        bytes32 key = fwd.routeKeyOfSplitter(address(sp));
        assertEq(fwd.ceilingFor(address(sp)), 100e18, "the frozen ceiling is not the default");

        bytes[4] memory calls = [
            abi.encodeCall(ArgusKeeperForwarder.lowerRouteCeiling, (key, 1e18)),
            abi.encodeCall(ArgusKeeperForwarder.queueRouteCeiling, (key, 1e18)),
            abi.encodeCall(ArgusKeeperForwarder.cancelRouteCeiling, (key)),
            abi.encodeCall(ArgusKeeperForwarder.executeRouteCeiling, (key, 1e18))
        ];
        for (uint256 i; i < calls.length; ++i) {
            vm.prank(STRANGER);
            (bool ok, bytes memory ret) = address(fwd).call(calls[i]);
            assertFalse(ok, "a stranger wrote");
            assertEq(bytes4(ret), ArgusKeeperForwarder.NotAdmin.selector, "refused for another reason");
        }

        vm.prank(SAFE);
        fwd.lowerRouteCeiling(key, 40e18);
        assertEq(fwd.ceilingFor(address(sp)), 40e18, "the cut did not land");

        // A cut must cut, and zero is not a cut.
        vm.expectRevert(ArgusKeeperForwarder.CeilingNotLower.selector);
        vm.prank(SAFE);
        fwd.lowerRouteCeiling(key, 40e18);
        vm.expectRevert(ArgusKeeperForwarder.CeilingNotLower.selector);
        vm.prank(SAFE);
        fwd.lowerRouteCeiling(key, 0);

        // Raising waits four hours and names the value.
        vm.prank(SAFE);
        uint64 eta = fwd.queueRouteCeiling(key, 80e18);
        assertEq(uint256(eta), block.timestamp + fwd.RAISE_DELAY(), "eta");
        assertEq(fwd.ceilingFor(address(sp)), 40e18, "the queue raised it early");
        vm.expectRevert(abi.encodeWithSelector(ArgusKeeperForwarder.TimelockNotElapsed.selector, eta));
        vm.prank(SAFE);
        fwd.executeRouteCeiling(key, 80e18);

        vm.warp(eta);
        vm.expectRevert(ArgusKeeperForwarder.CeilingMismatch.selector);
        vm.prank(SAFE);
        fwd.executeRouteCeiling(key, 90e18);
        vm.prank(SAFE);
        fwd.executeRouteCeiling(key, 80e18);
        assertEq(fwd.ceilingFor(address(sp)), 80e18, "the raise did not land");

        // A cap can never RAISE what the launch froze.
        vm.prank(SAFE);
        eta = fwd.queueRouteCeiling(key, 500e18);
        vm.warp(eta);
        vm.prank(SAFE);
        fwd.executeRouteCeiling(key, 500e18);
        assertEq(fwd.ceilingFor(address(sp)), 100e18, "a cap raised the frozen ceiling");

        // Cancel, and an unchanged queue.
        vm.prank(SAFE);
        fwd.queueRouteCeiling(key, 10e18);
        vm.prank(SAFE);
        fwd.cancelRouteCeiling(key);
        vm.expectRevert(ArgusKeeperForwarder.NotQueued.selector);
        vm.prank(SAFE);
        fwd.executeRouteCeiling(key, 10e18);
        vm.expectRevert(ArgusKeeperForwarder.Unchanged.selector);
        vm.prank(SAFE);
        fwd.queueRouteCeiling(key, 500e18);
    }

    function _startsWith(bytes memory s, bytes memory p) internal pure returns (bool) {
        if (s.length < p.length) return false;
        for (uint256 i; i < p.length; ++i) {
            if (s[i] != p[i]) return false;
        }
        return true;
    }
}
