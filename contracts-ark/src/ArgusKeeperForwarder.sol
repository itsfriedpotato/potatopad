// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {QuoteRoute} from "./interfaces/IArgusQuoteRoutes.sol";
import {ArgusErrors} from "./types/ArgusTypes.sol";

/// @notice The two calls the forwarder makes on a Portal #7 splitter: the crank
///         it is the keeper for, and the route that crank is frozen to.
interface IArgusConvertingSplitter {
    function convert(uint256 amountIn, uint256 minOut) external returns (uint256 quoteSpent, uint256 usdcOut);
    function route() external view returns (QuoteRoute memory);
}

/// @title ArgusKeeperForwarder
/// @notice The keeper every Portal #7 launch freezes, and the place a route's
///         conversions are rate limited. The Safe decides which keys may call
///         through it, and can change that at any time, so a keeper key rotates
///         on launches that are already live.
///
/// @dev ------------------------------------------------------------------
///      WHY A FORWARDER
///      ------------------------------------------------------------------
///      `ArgusV4HookedSplitter7` copies its keeper out of the route registry
///      in `initialize` and never reads the registry again (qa-11 §4.2). A key
///      frozen there could never be rotated: a stolen one would convert up to
///      the cap every hour for as long as the thief kept going, and a lost one
///      would stop conversion until the seven-day fallback. The route registry
///      creates THIS contract in its own constructor and names it as the
///      keeper, with no setter, so what every launch freezes is this address
///      and can be nothing else, and the keys behind it are the Safe's to
///      change (SPEC_PORTAL7.md §3.5).
///
///      ------------------------------------------------------------------
///      🔴 THE WINDOW IS METERED PER ROUTE, HERE, NOT PER LAUNCH (review B, M-1)
///      ------------------------------------------------------------------
///      A route's ceiling is a property of the POOL: the sandwich ladder prices
///      one victim trade per route per window (SPEC_PORTAL7.md §6.1, §6.3). Each
///      splitter meters its own window in its own storage, so N live launches on
///      one route allowed N ceilings an hour on that pool, and the ladder's
///      premise does not compose: three launches were measured selling 14,999
///      ppm of one route's depth in a single block against a 5,000 ppm ceiling,
///      which is past the zero-tax break-even.
///
///      Every key's only path to any launch is {convert} here, so this is where
///      the route's budget lives: {routeWindow} accumulates what was actually
///      spent, keyed by the route the splitter froze, and an offer is clamped to
///      what the window leaves. The splitter's own per-launch ppm cap and
///      ceiling are KEPT as a second bound, because they are a different bound:
///      ppm is relative to the depth read at the moment of the call, which is
///      what limits one launch on a route whose depth has fallen, while this one
///      is absolute and shared.
///
///      🔴 THE METER ONLY EVER RISES, AND THAT TOOK A GUARD (review C, M-1r).
///      `quoteSpent` is what the named splitter REPORTS, and the window is read
///      before that call and written after it. Without a guard an accepted key
///      that is a CONTRACT (or a 7702-delegated EOA) could name a splitter of
///      its own, re-enter through the key to crank a real launch, and then
///      report one wei: the outer write, built from the total taken BEFORE the
///      call, erased the inner crank's. The reviewer measured 299.99 sold
///      against a ceiling of 100 with 3 wei metered, in one block, unbounded by
///      repetition. {convert} is `nonReentrant` now, so no call can run inside
///      another, and the write re-reads the window after the call rather than
///      trusting the local taken before it. Both, because the clamp is computed
///      from that same local.
///
///      WHAT A LIE CAN STILL DO. A real Portal #7 splitter reports its own
///      measured balance delta, and it is the only kind of contract that trusts
///      this forwarder, so a lie moves no money. A key that names a contract of
///      its own can BURN a real route's window by reporting a spend it did not
///      make: a denial of conversions by a key the Safe accepted, which key
///      rotation ends and the seven-day fallback outlives. It can no longer
///      erase one.
///
///      ------------------------------------------------------------------
///      WHAT THE SAFE GAINS, AND WHAT IT DOES NOT
///      ------------------------------------------------------------------
///      {setKeeper} is INSTANT, with no queue, because it only decides who may
///      call a crank each launch already bounds: `convert` is capped per window
///      by this contract's route budget and by the launch's own frozen tier cap
///      and ceiling, it pays only the launch's frozen treasury, creator and
///      tracker, and it runs only on the launch's frozen route. No key can send
///      a launch's money anywhere else.
///
///      🔴 BUT THE SAFE DOES DECIDE WHETHER CONVERSIONS HAPPEN AT ALL, AND THAT
///      REACHES HOLDERS' MONEY (review B, L-3). Accepting no key stops every
///      live launch's conversions; after {ArgusV4HookedSplitter7-STALE_AFTER}
///      seven days each launch's permissionless `releaseStale` pays the treasury
///      and the creator IN KIND and folds the holders' dividend share into
///      liquidity principal, which the locker mostly cannot add. The owner chose
///      that fallback (SPEC_PORTAL7.md §9, decision 3); the Safe choosing when
///      it fires is the power that comes with it, and it is stated rather than
///      removed. A ceiling raise is queued for the same reason a route change
///      is; a cut is instant because it can only narrow.
///
///      IT HOLDS NOTHING: no token, no allowance, no ether. It has no other
///      entry point and no upgrade path, and {admin} is an immutable with no
///      transfer and no renounce, the registry's and Portal #6's reasons
///      verbatim: a Safe rotates its owners without changing its address.
contract ArgusKeeperForwarder is ReentrancyGuard {
    // ------------------------------------------------------------ constants --

    /// @notice How long a route's budget is a budget for. One hour, the
    ///         splitter's `CONVERT_WINDOW`, so the two bounds measure the same
    ///         span; anchored on the first spend, as that one is.
    uint32 public constant WINDOW = 1 hours;

    /// @notice How long a ceiling RAISE waits. Four hours, the registry's
    ///         `ROUTE_DELAY`: raising a rate limit is the direction that needs
    ///         review. {lowerRouteCeiling} is instant.
    uint32 public constant RAISE_DELAY = 4 hours;

    // ----------------------------------------------------------- immutables --

    // forge-lint: disable-next-line(screaming-snake-case-immutable)
    address public immutable admin;

    // -------------------------------------------------------------- storage --

    /// @notice Whether `key` may {convert} through this forwarder now.
    mapping(address key => bool) public isKeeper;

    /// @notice What a route has spent inside the window that is open for it.
    /// @dev `openedAt` is the first spend of the window, not a clock grid.
    struct RouteWindow {
        uint64 openedAt;
        uint256 spent;
    }

    mapping(bytes32 routeKey => RouteWindow) public routeWindow;

    /// @notice The Safe's cap for a route, in the quote's own units. Zero means
    ///         no cap of its own.
    /// @dev 🔴 IT CAN ONLY NARROW. The effective ceiling is the MINIMUM of this
    ///      and the ceiling the launch froze from the registry, so setting one
    ///      can never raise what a launch was built with, and {lowerRouteCeiling}
    ///      is safe to make instant. Raising this cap again, up to the frozen
    ///      ceiling, waits {RAISE_DELAY}.
    mapping(bytes32 routeKey => uint256) public routeCeiling;

    /// @dev One pending raise per route. `eta` zero means nothing is queued.
    struct PendingCeiling {
        uint256 ceiling;
        uint64 eta;
    }

    mapping(bytes32 routeKey => PendingCeiling) public pendingCeiling;

    // --------------------------------------------------------------- events --

    event KeeperSet(address indexed key, bool allowed);
    event RouteCeilingLowered(bytes32 indexed routeKey, uint256 ceiling);
    event RouteCeilingQueued(bytes32 indexed routeKey, uint256 ceiling, uint64 eta);
    event RouteCeilingCancelled(bytes32 indexed routeKey, uint256 ceiling);
    event RouteCeilingSet(bytes32 indexed routeKey, uint256 ceiling);

    /// @notice One conversion, with what the route's window holds after it.
    event Converted(
        bytes32 indexed routeKey, address indexed splitter, uint256 quoteSpent, uint256 usdcOut, uint256 windowSpent
    );

    // --------------------------------------------------------------- errors --

    error NotAdmin();
    error NotKeeper();
    error Unchanged();
    error NotQueued();
    error TimelockNotElapsed(uint64 eta);
    error CeilingMismatch();

    /// @dev A cut that does not cut. Raising goes through the queue.
    error CeilingNotLower();

    /// @dev The route's window has nothing left, or the launch's own ceiling is
    ///      zero (a splitter that does not convert).
    error RouteWindowExhausted();

    // ---------------------------------------------------------- constructor --

    constructor(address admin_) {
        if (admin_ == address(0)) revert ArgusErrors.ZeroAddress();
        admin = admin_;
    }

    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

    // ----------------------------------------------------------- the keeper --

    /// @notice Accept (`true`) or refuse (`false`) `key`. Instant; reaches every
    ///         launch that froze this forwarder, live ones included.
    /// @dev More than one key may be accepted at once, so a rotation can add
    ///      the new key before it refuses the old one and never leave a gap.
    function setKeeper(address key, bool allowed) external onlyAdmin {
        if (key == address(0)) revert ArgusErrors.ZeroAddress();
        if (isKeeper[key] == allowed) revert Unchanged();
        isKeeper[key] = allowed;
        emit KeeperSet(key, allowed);
    }

    // --------------------------------------------------------- the ceilings --

    /// @notice Cut a route's ceiling. INSTANT, and it reaches every live launch
    ///         on that route.
    /// @dev Instant because it can only narrow: the effective ceiling is the
    ///      minimum of this and what each launch froze. The case it exists for
    ///      is a route whose depth has fallen, where the frozen ceiling is now
    ///      a larger share of the pool than it was measured to be
    ///      (SPEC_PORTAL7.md §6.3).
    function lowerRouteCeiling(bytes32 routeKey, uint256 ceiling) external onlyAdmin {
        uint256 current = routeCeiling[routeKey];
        if (ceiling == 0 || (current != 0 && ceiling >= current)) revert CeilingNotLower();
        routeCeiling[routeKey] = ceiling;
        emit RouteCeilingLowered(routeKey, ceiling);
    }

    /// @notice Queue any other ceiling change for a route, including removing
    ///         the cap (`0`). Executable {RAISE_DELAY} later.
    function queueRouteCeiling(bytes32 routeKey, uint256 ceiling) external onlyAdmin returns (uint64 eta) {
        if (routeCeiling[routeKey] == ceiling) revert Unchanged();
        // `uint64` is safe: a timestamp plus four hours is far below 2**64.
        // forge-lint: disable-next-line(unsafe-typecast)
        eta = uint64(block.timestamp + RAISE_DELAY);
        pendingCeiling[routeKey] = PendingCeiling({ceiling: ceiling, eta: eta});
        emit RouteCeilingQueued(routeKey, ceiling, eta);
    }

    /// @notice Withdraw the queued change for a route.
    function cancelRouteCeiling(bytes32 routeKey) external onlyAdmin {
        PendingCeiling memory p = pendingCeiling[routeKey];
        if (p.eta == 0) revert NotQueued();
        delete pendingCeiling[routeKey];
        emit RouteCeilingCancelled(routeKey, p.ceiling);
    }

    /// @notice Install the queued ceiling, naming it so a racing overwrite is
    ///         refused rather than installed.
    function executeRouteCeiling(bytes32 routeKey, uint256 ceiling) external onlyAdmin {
        PendingCeiling memory p = pendingCeiling[routeKey];
        if (p.eta == 0) revert NotQueued();
        if (block.timestamp < p.eta) revert TimelockNotElapsed(p.eta);
        if (p.ceiling != ceiling) revert CeilingMismatch();
        delete pendingCeiling[routeKey];
        routeCeiling[routeKey] = ceiling;
        emit RouteCeilingSet(routeKey, ceiling);
    }

    // ---------------------------------------------------------- the forward --

    /// @notice Run `splitter`'s crank as its frozen keeper, inside its ROUTE's
    ///         window. Accepted keys only.
    ///
    /// @dev The offer is clamped to what the route's window leaves, so a key
    ///      cranking N launches on one route in one block spends at most one
    ///      route ceiling between them. The splitter's own result and its own
    ///      reverts come back unchanged; only what it reports as spent is
    ///      metered, so a conversion that parked (`quoteSpent == 0`) costs the
    ///      window nothing, exactly as it costs the launch's own budget nothing.
    ///
    ///      🔴 `nonReentrant`, AND THE WRITE RE-READS THE WINDOW (review C,
    ///      M-1r). The honest path never re-enters: a keeper cranking N launches
    ///      makes N top-level calls, and a real conversion reaches a pool, token
    ///      transfers and `syncDeposit`, none of which call a keeper. See the
    ///      header for what re-entry did before the guard.
    ///
    ///      `minOut` IS PASSED THROUGH UNCHANGED while `amountIn` may be
    ///      clamped here, so a caller that sized `minOut` for the full offer
    ///      gets `BelowMinOut` inside the converter, which the splitter catches
    ///      and parks: nothing is spent and nothing is metered. That is
    ///      fail-closed, and it is the CALLER's job to size `minOut` for what
    ///      will actually be sold: read {ceilingFor} and {windowOf} first (and
    ///      the launch's own `convertWindow`, which clamps again).
    function convert(address splitter, uint256 amountIn, uint256 minOut)
        external
        nonReentrant
        returns (uint256 quoteSpent, uint256 usdcOut)
    {
        if (!isKeeper[msg.sender]) revert NotKeeper();

        // ONE `route()` read, used for both the key and the ceiling (review C,
        // N-5): a splitter that answered two different routes in one call
        // cannot make the clamp and the meter disagree.
        QuoteRoute memory r = IArgusConvertingSplitter(splitter).route();
        bytes32 key = routeKeyOf(r);
        uint256 ceiling = _ceilingOf(r, key);
        uint256 spentInWindow = _spentInWindow(key);
        if (spentInWindow >= ceiling) revert RouteWindowExhausted();

        uint256 left = ceiling - spentInWindow;
        if (amountIn > left) amountIn = left;
        (quoteSpent, usdcOut) = IArgusConvertingSplitter(splitter).convert(amountIn, minOut);

        if (quoteSpent != 0) {
            // RE-READ, never the local taken before the call above.
            uint256 spentNow = _spentInWindow(key);
            if (spentNow == 0) {
                // A new window, anchored HERE, on the spend.
                // forge-lint: disable-next-line(unsafe-typecast)
                routeWindow[key].openedAt = uint64(block.timestamp);
            }
            uint256 spent = spentNow + quoteSpent;
            routeWindow[key].spent = spent;
            emit Converted(key, splitter, quoteSpent, usdcOut, spent);
        }
    }

    /// @dev What `routeKey` has spent inside the window that is open for it,
    ///      and zero once that window has rolled. Read on both sides of the
    ///      crank, so no total outlives the call it was taken before.
    function _spentInWindow(bytes32 routeKey) private view returns (uint256) {
        RouteWindow memory w = routeWindow[routeKey];
        return (w.openedAt != 0 && block.timestamp - w.openedAt < WINDOW) ? w.spent : 0;
    }

    // ---------------------------------------------------------------- views --

    /// @notice The window key for a route: the POOL it sells into, not the
    ///         launch that froze it. Two launches on one route share one window.
    /// @dev The ceiling and the surcharge buffer are deliberately not in the
    ///      key: a re-registered route with a different ceiling is the same pool
    ///      and must share the same budget.
    function routeKeyOf(QuoteRoute memory route) public pure returns (bytes32) {
        return keccak256(abi.encode(route.venue, route.quote, route.pool, route.usdc, route.fee, route.tickSpacing));
    }

    /// @notice The route key a splitter's frozen route produces.
    function routeKeyOfSplitter(address splitter) public view returns (bytes32) {
        return routeKeyOf(IArgusConvertingSplitter(splitter).route());
    }

    /// @notice What this splitter's route may spend per window: the smaller of
    ///         the ceiling it froze and the Safe's cap for that route.
    /// @dev 🔴 SO THE ROUTE'S BUDGET IS THE LARGEST CEILING ANY LIVE LAUNCH ON
    ///      IT FROZE, not a single number (review C, N-1). {routeKeyOf} leaves
    ///      `maxPerWindow` out of the key on purpose, so one pool has one
    ///      window, but the ceiling that window is measured against is the
    ///      CALLING launch's. If the Safe re-registers a route with a bigger
    ///      ceiling, a launch built after that can spend the larger figure on
    ///      the shared window. It is bounded and monotonic in the Safe's own
    ///      choices, and {lowerRouteCeiling} caps every launch on the route at
    ///      once, instantly, which is the lever for exactly this.
    function ceilingFor(address splitter) public view returns (uint256) {
        QuoteRoute memory r = IArgusConvertingSplitter(splitter).route();
        return _ceilingOf(r, routeKeyOf(r));
    }

    /// @notice What `splitter`'s ROUTE may still spend in the window open for it
    ///         NOW, the ceiling that is measured against, what the window has
    ///         already metered, and when it opened. Zeros for a window whose
    ///         hour has passed, because that is what the next {convert} will
    ///         treat it as.
    ///
    /// @dev 🔴 A PLAIN VIEW, DELIBERATELY: no `nonReentrant`, no read of the
    ///      guard's lock, no state written. It therefore answers the SAME
    ///      inside a {convert} frame as outside one - the spend that call is
    ///      making is metered only after the crank returns - which is what lets
    ///      a keeper read a route's budget once per pass and plan against it
    ///      instead of summing each launch's own frozen window and under-using
    ///      the route. One `route()` read, so it is cheap enough to call per
    ///      launch per pass. `test_W8` pins it against what the next crank
    ///      actually gets, rollover included; `test_W9` pins the two frames.
    function remainingFor(address splitter)
        external
        view
        returns (uint256 remaining, uint256 ceiling, uint256 spent, uint64 openedAt)
    {
        QuoteRoute memory r = IArgusConvertingSplitter(splitter).route();
        bytes32 key = routeKeyOf(r);
        ceiling = _ceilingOf(r, key);

        RouteWindow memory w = routeWindow[key];
        if (w.openedAt != 0 && block.timestamp - w.openedAt < WINDOW) {
            spent = w.spent;
            openedAt = w.openedAt;
        }
        remaining = spent >= ceiling ? 0 : ceiling - spent;
    }

    /// @dev The effective ceiling for a route already read: the smaller of the
    ///      Safe's cap and the ceiling the calling launch froze.
    function _ceilingOf(QuoteRoute memory r, bytes32 routeKey) private view returns (uint256) {
        uint256 cap = routeCeiling[routeKey];
        return (cap != 0 && cap < r.maxPerWindow) ? cap : r.maxPerWindow;
    }

    /// @notice What a route's current window has spent, and when it opened.
    ///         Zeros once the window has rolled.
    function windowOf(bytes32 routeKey) external view returns (uint64 openedAt, uint256 spent) {
        RouteWindow memory w = routeWindow[routeKey];
        if (w.openedAt == 0 || block.timestamp - w.openedAt >= WINDOW) return (0, 0);
        return (w.openedAt, w.spent);
    }
}
