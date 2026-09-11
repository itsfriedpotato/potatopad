// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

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

/// @dev Review C's PoC in miniature: an accepted key that is a CONTRACT, and a
///      "splitter" of its own that answers a real route and re-enters the
///      forwarder through that key mid-crank, then reports one wei.
contract ReentrantKey {
    ArgusKeeperForwarder public immutable fwd;
    bool public reentered;
    bytes public innerError;

    constructor(ArgusKeeperForwarder f) {
        fwd = f;
    }

    function attack(address evil, uint256 amountIn) external returns (uint256 spent) {
        (spent,) = fwd.convert(evil, amountIn, 0);
    }

    /// @dev Called by the evil splitter, from inside the outer `convert`.
    function reenter(address realSplitter, uint256 amountIn) external returns (bool ok) {
        reentered = true;
        try fwd.convert(realSplitter, amountIn, 0) returns (uint256, uint256) {
            return true;
        } catch (bytes memory err) {
            innerError = err;
            return false;
        }
    }
}

/// @dev The key's own "splitter": a real route, a re-entrant crank, one wei
///      reported as spent.
contract EvilSplitter {
    ReentrantKey internal immutable key;
    address internal immutable real;
    QuoteRoute internal _route;

    constructor(ReentrantKey k, address realSplitter, QuoteRoute memory r) {
        key = k;
        real = realSplitter;
        _route = r;
    }

    function route() external view returns (QuoteRoute memory) {
        return _route;
    }

    function convert(uint256, uint256) external returns (uint256, uint256) {
        key.reenter(real, type(uint128).max);
        return (1, 0);
    }
}

/// @dev Reads the forwarder's budget view from INSIDE its own crank, so a test
///      can compare the two frames.
contract PeekingSplitter {
    ArgusKeeperForwarder public immutable fwd;
    QuoteRoute internal _route;
    uint256 public seenRemaining;
    uint256 public seenCeiling;
    uint256 public seenSpent;

    constructor(ArgusKeeperForwarder f, QuoteRoute memory r) {
        fwd = f;
        _route = r;
    }

    function route() external view returns (QuoteRoute memory) {
        return _route;
    }

    function convert(uint256 amountIn, uint256) external returns (uint256, uint256) {
        (seenRemaining, seenCeiling, seenSpent,) = fwd.remainingFor(address(this));
        return (amountIn, 0);
    }
}

/*//////////////////////////////////////////////////////////////////////////
    THE KEEPER FORWARDER (SPEC_PORTAL7.md §3.5)

    The rotation cases that matter, and the per-route window against REAL
    splitters, run in `ArgusV4HookedSplitter7.t.sol` K5, K6 and K7. These are
    the forwarder's own: who may write, who may call, that a call is passed
    through intact, that one route's window is shared by every splitter on it
    (review B, M-1), the Safe's ceiling controls (review B, L-1), and that
    re-entry cannot erase the meter (review C, M-1r).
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

    /// @notice W7. RE-ENTRY CANNOT ERASE THE METER (review C, M-1r). An
    ///     accepted key that is a CONTRACT names a splitter of its own, which
    ///     answers the REAL route and re-enters the forwarder through that key
    ///     to crank a real splitter, then reports one wei. Before the guard the
    ///     outer write, built from the total read before the call, erased the
    ///     inner crank's spend, without bound by repetition: the reviewer
    ///     measured 299.99 sold against a ceiling of 100 with 3 wei metered.
    ///     Now the inner call is refused, the real splitter is never cranked,
    ///     and the meter rises by the wei that was fabricated.
    function test_W7_aReentrantKeyCannotEraseTheWindow() public {
        ReentrantKey key = new ReentrantKey(fwd);
        EvilSplitter evil = new EvilSplitter(key, address(sp), sp.route());
        _accept(address(key));
        bytes32 routeKey = fwd.routeKeyOfSplitter(address(sp));
        assertEq(routeKey, fwd.routeKeyOfSplitter(address(evil)), "fixture: the evil route is not the real one");

        uint256 spent = key.attack(address(evil), 100e18);

        assertTrue(key.reentered(), "fixture: the evil splitter never re-entered");
        assertEq(
            bytes4(key.innerError()),
            ReentrancyGuard.ReentrancyGuardReentrantCall.selector,
            "the re-entrant crank was not refused by the guard"
        );
        assertEq(sp.lastIn(), 0, "a real splitter was cranked from inside another convert");
        assertEq(spent, 1, "the outer call did not report the wei it fabricated");

        (, uint256 metered) = fwd.windowOf(routeKey);
        assertEq(metered, 1, "the window was erased rather than raised");

        // And the route's budget is intact: an honest top-level crank still has
        // the rest of the ceiling, not a refilled one.
        _accept(KEY);
        vm.prank(KEY);
        (uint256 honest,) = fwd.convert(address(sp), type(uint256).max, 0);
        assertEq(honest, 100e18 - 1, "the honest crank did not get exactly the rest of the ceiling");
    }

    /// @notice W8. THE BUDGET VIEW IS WHAT THE NEXT CRANK WILL ALLOW. An
    ///     untouched route reads as its whole ceiling; a crank takes exactly
    ///     what the view promised; a partly spent window reads as the rest; an
    ///     exhausted one reads zero; and IMMEDIATELY AFTER THE HOUR ROLLS it
    ///     reads full again, which is what the next crank then gets.
    function test_W8_theBudgetViewAgreesWithTheNextCrank() public {
        _accept(KEY);
        (uint256 remaining, uint256 ceiling, uint256 spent, uint64 openedAt) = fwd.remainingFor(address(sp));
        assertEq(ceiling, 100e18, "the ceiling in force");
        assertEq(remaining, 100e18, "an untouched route does not read as its whole ceiling");
        assertEq(spent, 0, "an untouched window reports a spend");
        assertEq(openedAt, 0, "an unopened window reports a start");

        vm.prank(KEY);
        (uint256 first,) = fwd.convert(address(sp), 60e18, 0);
        assertEq(first, 60e18, "fixture: the first crank was clamped");
        (remaining, ceiling, spent, openedAt) = fwd.remainingFor(address(sp));
        assertEq(remaining, 40e18, "the view does not report the rest of the window");
        assertEq(spent, 60e18, "the view does not report what was metered");
        assertEq(openedAt, uint64(block.timestamp), "the view does not report the window start");

        vm.prank(KEY);
        (uint256 second,) = fwd.convert(address(sp), type(uint256).max, 0);
        assertEq(second, 40e18, "the crank did not take exactly what the view promised");
        (remaining,,,) = fwd.remainingFor(address(sp));
        assertEq(remaining, 0, "an exhausted window does not read as empty");

        vm.warp(block.timestamp + fwd.WINDOW());
        (remaining, ceiling, spent, openedAt) = fwd.remainingFor(address(sp));
        assertEq(remaining, 100e18, "a rolled window does not read as full");
        assertEq(spent, 0, "a rolled window still reports a spend");
        assertEq(openedAt, 0, "a rolled window still reports a start");
        vm.prank(KEY);
        (uint256 third,) = fwd.convert(address(sp), type(uint256).max, 0);
        assertEq(third, 100e18, "the crank after the roll did not get the whole ceiling");
    }

    /// @notice W9. THE BUDGET VIEW CARRIES NO GUARD (the keeper author's
    ///     constraint): read from inside a `convert` frame it answers exactly
    ///     what it answers outside one, apart from the spend that call has not
    ///     metered yet. A view sharing the reentrancy guard, or reading its
    ///     lock, would answer differently in the two frames and break the
    ///     planner's arithmetic.
    function test_W9_theBudgetViewAgreesInsideAndOutsideAConvert() public {
        PeekingSplitter peek = new PeekingSplitter(fwd, sp.route());
        _accept(KEY);
        assertEq(
            fwd.routeKeyOfSplitter(address(peek)),
            fwd.routeKeyOfSplitter(address(sp)),
            "fixture: the peeking splitter is on another route"
        );

        vm.prank(KEY);
        fwd.convert(address(sp), 30e18, 0);
        (uint256 outRemaining, uint256 outCeiling, uint256 outSpent,) = fwd.remainingFor(address(peek));
        assertEq(outSpent, 30e18, "fixture: the first crank was not metered");

        vm.prank(KEY);
        fwd.convert(address(peek), 10e18, 0);

        assertEq(peek.seenRemaining(), outRemaining, "the view answered a different remaining inside a convert");
        assertEq(peek.seenCeiling(), outCeiling, "the view answered a different ceiling inside a convert");
        assertEq(peek.seenSpent(), outSpent, "the view metered the in-flight crank before it returned");

        // And the in-flight crank IS metered once it returns.
        (, , uint256 afterSpent,) = fwd.remainingFor(address(peek));
        assertEq(afterSpent, 40e18, "the crank was not metered after it returned");
    }

    function _startsWith(bytes memory s, bytes memory p) internal pure returns (bool) {
        if (s.length < p.length) return false;
        for (uint256 i; i < p.length; ++i) {
            if (s[i] != p[i]) return false;
        }
        return true;
    }
}
