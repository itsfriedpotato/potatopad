// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IUniswapV3Factory} from "./interfaces/IUniswapV3.sol";
import {IArgusQuoteRouteRegistry, QuoteRoute, QuoteVenue} from "./interfaces/IArgusQuoteRoutes.sol";
import {V4PoolKey} from "./ArgusV4FeeLocker.sol";
import {ArgusKeeperForwarder} from "./ArgusKeeperForwarder.sol";
import {ArgusErrors} from "./types/ArgusTypes.sol";

/// @notice The one v2 factory read the registry makes.
interface IUniswapV2FactoryMin {
    function getPair(address tokenA, address tokenB) external view returns (address pair);
}

/// @notice The one v4 read the registry makes: whether a key's pool exists.
interface IV4StateViewSlot0 {
    function getSlot0(bytes32 poolId)
        external
        view
        returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee);
}

/// @notice `ArgusTaxToken`'s tax getter. Asked of a quote on route write so a
///         surcharge buffer smaller than the tax it must cover is refused.
interface IArgusTaxesMin {
    function currentTaxes() external view returns (uint16 buyTaxBps, uint16 sellTaxBps);
}

/// @notice The one ERC-20 read the registry makes: a per-window ceiling above a
///         quote's entire supply is a typo, not a rate limit (review B, N-6).
interface IERC20SupplyMin {
    function totalSupply() external view returns (uint256);
}

/// @title ArgusQuoteRouteRegistry
/// @notice Which Portal #7 quotes are paid out in kind, how every other quote
///         reaches USDC, which pool tiers a route may use and at what cap, and
///         who may convert. Read by a launch ONCE, when it is built, and never
///         again.
///
/// @dev ------------------------------------------------------------------
///      WHAT IT DECIDES, AND WHEN IT STOPS DECIDING
///      ------------------------------------------------------------------
///      SPEC_QUOTE_AUTO_ADMISSION.md §5b: a launch pays treasury, creator and
///      holders in USDC unless its quote is on a keep-list. This contract is the
///      keep-list, the route book for the quotes that are not on it, the tier
///      list those routes must sit on, and the creator of the one keeper that
///      may run their conversions.
///
///      {ArgusV4HookedSplitter7} copies `keep`, the route, the route's tier cap
///      and the keeper into its own clone storage in `initialize`, and
///      {ArgusV4Portal7} reads the payout asset in the same transaction. After
///      that transaction NOTHING a launch deployed reads this contract again.
///      That is Portal #6's headline bound ("a launch that has returned never
///      reads this contract again", `ArgusV4Portal6.sol:208-221`) extended to a
///      second contract, and it is why every write below reaches FUTURE
///      launches only (qa-11 §4.2).
///
///      ------------------------------------------------------------------
///      THE ADMIN
///      ------------------------------------------------------------------
///      {admin} is the 2-of-3 Safe, an immutable with no transfer and no
///      renounce, for Portal #6's `admin` reasons verbatim: a Safe rotates its
///      owners without changing its address. The contract has no upgrade path.
///
///        {setKeep}      INSTANT, like `approveQuote`. A flip changes only the
///                       next launch, and Portal #7's `expectConvert` lets a
///                       creator refuse a flip that lands between page load and
///                       transaction.
///        {keeper}       NO SETTER. The `ArgusKeeperForwarder` this contract
///                       creates in its constructor. The Safe rotates the keys
///                       it accepts, on the forwarder; never the keeper itself.
///        {setKeeperOffline}
///                       INSTANT. Makes {statusFor} answer a zero keeper, so a
///                       FUTURE non-keep launch refuses (`NoKeeper`). The other
///                       half of "the forwarder or zero" (review B, L-2). It
///                       cannot reach a launch that already exists.
///        {queueRoute}   FOUR HOURS, then {executeRoute}. A route is frozen into
///                       every launch built while it is current, so it is "what
///                       future launches are built from", the same reach as
///                       Portal #6's `splitterImpl`, and it gets that pointer's
///                       delay (qa-11 §4.3).
///        {queueTier}    FOUR HOURS, then {executeTier}. The same reach as a
///                       route, one level up: a tier's cap is frozen into every
///                       launch built on it while it is current.
///
///      IT CANNOT: move any token, touch a launch that has returned, change a
///      frozen route, tier cap or keeper, or name any keeper but its own
///      forwarder.
///
///      🔴 WHAT THE SAFE DOES DECIDE, STATED BECAUSE IT REACHES HOLDERS'
///      MONEY (review B, L-3). It cannot move a launch's money, but it does
///      decide whether conversions happen at all: with no key accepted on the
///      forwarder, every live launch's queue sits until the splitter's
///      seven-day fallback pays the treasury and the creator IN KIND and folds
///      the holders' dividend share into liquidity principal, which the locker
///      mostly cannot add. The owner chose that fallback (SPEC_PORTAL7.md §9,
///      decision 3); this is the power that comes with it.
///
///      ------------------------------------------------------------------
///      🔴 THE TIER LIST: WHICH POOLS A ROUTE MAY USE, AND AT WHAT CAP
///      ------------------------------------------------------------------
///      A tier is a `(venue, fee)` pair with a conversion cap in ppm of the
///      route's quote-side depth. Zero is disabled. The constructor enables
///      exactly one, {SEEDED_TIER_FEE} on v3 at {SEEDED_TIER_CAP_PPM}: the 1%
///      tier the sandwich ladder measured (`ArgusV4HookedSandwich.t.sol` S1-S3
///      on the launch curve, `Portal7RouteSandwich.t.sol` S1-S3 on the real
///      ARGUS v3 route). Every other tier, every v2 pair and every v4 fee
///      included, is disabled until the Safe measures it the same way and
///      enables it (SPEC_PORTAL7.md §4.3). A cap is not a property of a fee
///      in general: the ladder's break-even moves with the fee an attacker pays
///      twice, so a lower fee needs its own measurement and, as a rule, a lower
///      cap.
///
///      ------------------------------------------------------------------
///      🔴 ROUTE VALIDATION
///      ------------------------------------------------------------------
///      Every route is checked on queue and again on execute (qa-11 §4.3):
///
///        v3   the canonical factory's `getPool(quote, USDC, fee)` is the pool
///        v2   the canonical factory's `getPair(quote, USDC)` is the pair, and
///             the fee field is the pair's fixed 3000
///        v4   hookless, a static fee, the currencies exactly {quote, USDC or
///             native}, and the pool initialized
///        all  the route's `(venue, fee)` tier is enabled, a surcharge buffer no
///             larger than {MAX_SURCHARGE_BPS} and no smaller than the quote's
///             own reported sell tax, and a non-zero ceiling
///
///      The tier is checked AFTER the venue shape, so a route naming the wrong
///      pool fails as a wrong pool and only a correct one fails as a disabled
///      tier. A route whose tier is disabled after it was installed stays in
///      the book but freezes into no launch: {statusFor} reports a zero cap and
///      the splitter refuses `TierDisabled`.
contract ArgusQuoteRouteRegistry is IArgusQuoteRouteRegistry {
    // ------------------------------------------------------------ constants --

    /// @notice The one tier the constructor enables: v3 at 1%, in hundredths
    ///         of a bip.
    uint24 public constant SEEDED_TIER_FEE = 10_000;

    /// @notice Its cap: 5,000 ppm of the route's quote-side depth per window,
    ///         the figure the route ladder measured (SPEC_PORTAL7.md §6).
    uint32 public constant SEEDED_TIER_CAP_PPM = 5_000;

    /// @notice The largest cap a tier may carry: all of the depth. The unit's
    ///         own bound, not a policy; the policy is the measurement.
    uint32 public constant MAX_TIER_CAP_PPM = 1_000_000;

    /// @dev A v2 pair's fee, fixed by the protocol at 0.3%. A v2 route must name
    ///      it, and a v2 tier can only be this.
    uint24 internal constant V2_FEE = 3_000;

    /// @dev v4's `LPFeeLibrary.MAX_LP_FEE`. A static v4 fee is below it; the
    ///      dynamic flag (0x800000) is above it, so one comparison refuses both.
    uint24 internal constant V4_MAX_LP_FEE = 1_000_000;

    /// @notice How long a queued route or tier waits. Four hours, Portal #6's
    ///         `INITIAL_TIMELOCK_DELAY`, as a constant: this contract has no
    ///         ratchet to raise it with.
    uint32 public constant ROUTE_DELAY = 4 hours;

    /// @notice The largest surcharge buffer a route may reserve, in bps. Equal to
    ///         `ArgusConstants.MAX_TAX_BPS`, the ceiling on an `ArgusTaxToken` tax.
    uint16 public constant MAX_SURCHARGE_BPS = 1_000;

    /// @dev v4's dynamic-fee flag in `PoolKey.fee`.
    uint24 internal constant DYNAMIC_FEE_FLAG = 0x800000;

    // ----------------------------------------------------------- immutables --

    // forge-lint: disable-start(screaming-snake-case-immutable)

    /// @notice The 2-of-3 Safe. No transfer, no renounce.
    address public immutable admin;

    /// @notice Arc's `0x3600` ERC-20 view of USDC. Never a quote here: it is
    ///         what the others convert into.
    address public immutable usdc;

    address public immutable v3Factory;
    address public immutable v2Factory;

    /// @notice v4's read-only mirror, for "does this key's pool exist".
    address public immutable stateView;

    /// @notice The only address any launch will let convert: the
    ///         `ArgusKeeperForwarder` this contract created in its constructor.
    /// @dev 🔴 CREATED HERE, WITH NO SETTER, SO NO LAUNCH CAN FREEZE ANYTHING
    ///      ELSE (SPEC_PORTAL7.md §3.5, D9). `new ArgusKeeperForwarder(admin_)`
    ///      puts the forwarder's creation code inside this contract's own, so
    ///      verifying this contract's bytecode verifies the forwarder's, and
    ///      its admin is this contract's admin by construction: nothing is
    ///      passed in, so nothing can be passed in wrong. A setter guarded by a
    ///      code hash would have to be TOLD the hash (the forwarder's admin is
    ///      an immutable, so its runtime hash depends on it), which is the
    ///      configuration trust this removes. Every launch freezes this
    ///      address; the KEYS behind it are the Safe's to rotate on the
    ///      forwarder, instantly, on every live launch. It sits at this
    ///      contract's CREATE nonce 1.
    address public immutable keeper;

    // forge-lint: disable-end(screaming-snake-case-immutable)

    // -------------------------------------------------------------- storage --

    /// @notice Whether `quote` is paid out in kind. Default false: a quote nobody
    ///         listed converts.
    mapping(address quote => bool) public keep;

    /// @notice Whether {keeper} is withheld from FUTURE launches. See
    ///         {setKeeperOffline}.
    bool public keeperOffline;

    mapping(address quote => QuoteRoute) private _route;
    mapping(address quote => QuoteRoute) private _pending;

    /// @notice When the queued route for `quote` becomes executable. Zero means
    ///         nothing is queued.
    mapping(address quote => uint64 eta) public pendingEta;

    /// @notice The cap of each `(venue, fee)` tier, in ppm of depth. Zero is
    ///         disabled. See the header.
    mapping(QuoteVenue venue => mapping(uint24 fee => uint32 capPpm)) public tierCapPpm;

    /// @dev One pending change per tier. `eta` zero means nothing is queued.
    struct PendingTier {
        uint32 capPpm;
        uint64 eta;
    }

    /// @notice The queued change for a tier, if any.
    mapping(QuoteVenue venue => mapping(uint24 fee => PendingTier)) public pendingTier;

    // --------------------------------------------------------------- events --

    event KeepSet(address indexed quote, bool keep);
    event KeeperOfflineSet(bool offline);
    event RouteQueued(address indexed quote, QuoteVenue venue, address pool, bytes32 routeHash, uint64 eta);
    event RouteCancelled(address indexed quote, bytes32 routeHash);
    event RouteSet(address indexed quote, QuoteVenue venue, address pool, bytes32 routeHash);
    event TierQueued(QuoteVenue indexed venue, uint24 indexed fee, uint32 capPpm, uint64 eta);
    event TierCancelled(QuoteVenue indexed venue, uint24 indexed fee, uint32 capPpm);
    event TierSet(QuoteVenue indexed venue, uint24 indexed fee, uint32 capPpm);

    // --------------------------------------------------------------- errors --

    error NotAdmin();
    error NotAQuote();
    error Unchanged();
    error NotQueued();
    error TimelockNotElapsed(uint64 eta);
    error RouteHashMismatch();
    error RouteQuoteMismatch();
    error RouteUsdcMismatch();
    error RoutePoolNotCanonical();
    error RouteHooked();
    error RouteDynamicFee();
    error RoutePoolNotInitialized();
    error RouteV2FeeMismatch();
    error RouteTierDisabled();
    error RouteCeilingZero();
    error RouteCeilingAboveSupply();
    error RouteSurchargeTooHigh();
    error RouteSurchargeBelowTax(uint16 sellTaxBps);
    error TierInvalid();
    error TierCapTooHigh();
    error TierCapMismatch();

    // ---------------------------------------------------------- constructor --

    constructor(address admin_, address usdc_, address v3Factory_, address v2Factory_, address stateView_) {
        if (
            admin_ == address(0) || usdc_ == address(0) || v3Factory_ == address(0) || v2Factory_ == address(0)
                || stateView_ == address(0)
        ) revert ArgusErrors.ZeroAddress();
        admin = admin_;
        usdc = usdc_;
        v3Factory = v3Factory_;
        v2Factory = v2Factory_;
        stateView = stateView_;
        // The keeper: this contract's own CREATE, nonce 1. See {keeper}.
        keeper = address(new ArgusKeeperForwarder(admin_));

        // The one measured tier, from constants a reviewer reads in this file
        // rather than from constructor calldata.
        tierCapPpm[QuoteVenue.V3][SEEDED_TIER_FEE] = SEEDED_TIER_CAP_PPM;
        emit TierSet(QuoteVenue.V3, SEEDED_TIER_FEE, SEEDED_TIER_CAP_PPM);
    }

    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

    // ------------------------------------------------------------ keep-list --

    /// @notice Pay `quote` launches in kind (`true`) or convert them (`false`).
    ///         Instant; the next launch sees it, no launch that exists does.
    /// @dev Keep-listing is not admission (qa-11 §4.4): Portal #7's allowlist
    ///      still decides whether a quote may launch at all.
    function setKeep(address quote, bool keep_) external onlyAdmin {
        _assertQuote(quote);
        if (keep[quote] == keep_) revert Unchanged();
        keep[quote] = keep_;
        emit KeepSet(quote, keep_);
    }

    /// @notice Withhold {keeper} from FUTURE launches (`true`), or offer it
    ///         again (`false`). Instant.
    /// @dev The other half of "the forwarder or zero" (review B, L-2): the only
    ///      two values any launch can freeze are this contract's own forwarder
    ///      and nothing. Zero makes a future non-keep launch refuse at the
    ///      splitter's `initialize` (`NoKeeper`), which is fail-closed rather
    ///      than a hazard. IT CANNOT REACH A LIVE LAUNCH: that one froze the
    ///      forwarder's address, and only the forwarder's key set stops it.
    function setKeeperOffline(bool offline) external onlyAdmin {
        if (keeperOffline == offline) revert Unchanged();
        keeperOffline = offline;
        emit KeeperOfflineSet(offline);
    }

    // --------------------------------------------------------------- routes --

    /// @notice Queue `route` for `quote`. It can be executed {ROUTE_DELAY} later.
    /// @dev ONE PENDING ROUTE PER QUOTE; a re-queue overwrites it and restarts
    ///      the clock. A route with venue NONE is a REMOVAL and skips validation,
    ///      so a quote can be taken off conversion behind the same delay.
    function queueRoute(address quote, QuoteRoute calldata route) external onlyAdmin returns (uint64 eta) {
        _assertQuote(quote);
        if (route.quote != quote) revert RouteQuoteMismatch();
        if (route.venue != QuoteVenue.NONE) _validate(route);

        // `uint64` is safe: a timestamp plus four hours is far below 2**64.
        // forge-lint: disable-next-line(unsafe-typecast)
        eta = uint64(block.timestamp + ROUTE_DELAY);
        _pending[quote] = route;
        pendingEta[quote] = eta;
        emit RouteQueued(quote, route.venue, route.pool, keccak256(abi.encode(route)), eta);
    }

    /// @notice Withdraw the queued route for `quote`.
    function cancelRoute(address quote) external onlyAdmin {
        if (pendingEta[quote] == 0) revert NotQueued();
        bytes32 h = keccak256(abi.encode(_pending[quote]));
        delete _pending[quote];
        delete pendingEta[quote];
        emit RouteCancelled(quote, h);
    }

    /// @notice Install the queued route for `quote`, naming its hash so a racing
    ///         overwrite is refused rather than installed.
    /// @dev ADMIN-ONLY, as Portal #6's `executePointer` is: the admin chose the
    ///      change and chooses the moment. RE-VALIDATED, because two of the facts
    ///      it checks are read from other contracts and can move in four hours:
    ///      a quote can report a different tax, and a factory answer is re-read
    ///      rather than remembered. The check is cheap.
    function executeRoute(address quote, bytes32 routeHash) external onlyAdmin {
        uint64 eta = pendingEta[quote];
        if (eta == 0) revert NotQueued();
        if (block.timestamp < eta) revert TimelockNotElapsed(eta);
        QuoteRoute memory r = _pending[quote];
        if (keccak256(abi.encode(r)) != routeHash) revert RouteHashMismatch();
        if (r.venue != QuoteVenue.NONE) _validate(r);

        delete _pending[quote];
        delete pendingEta[quote];
        _route[quote] = r;
        emit RouteSet(quote, r.venue, r.pool, routeHash);
    }

    // ---------------------------------------------------------------- tiers --

    /// @notice Queue `capPpm` for the `(venue, fee)` tier; zero disables it.
    ///         It can be executed {ROUTE_DELAY} later.
    /// @dev ONE PENDING CHANGE PER TIER; a re-queue overwrites it and restarts
    ///      the clock. A DISABLE IS QUEUED TOO, because it changes what future
    ///      launches are built from, as a route removal does. A quote that must
    ///      stop launching at once has the Portal's instant `revokeQuote`.
    function queueTier(QuoteVenue venue, uint24 fee, uint32 capPpm) external onlyAdmin returns (uint64 eta) {
        if (capPpm > MAX_TIER_CAP_PPM) revert TierCapTooHigh();
        if (capPpm != 0) _validateTier(venue, fee);
        if (tierCapPpm[venue][fee] == capPpm) revert Unchanged();

        // `uint64` is safe: a timestamp plus four hours is far below 2**64.
        // forge-lint: disable-next-line(unsafe-typecast)
        eta = uint64(block.timestamp + ROUTE_DELAY);
        pendingTier[venue][fee] = PendingTier({capPpm: capPpm, eta: eta});
        emit TierQueued(venue, fee, capPpm, eta);
    }

    /// @notice Withdraw the queued change for a tier.
    function cancelTier(QuoteVenue venue, uint24 fee) external onlyAdmin {
        PendingTier memory p = pendingTier[venue][fee];
        if (p.eta == 0) revert NotQueued();
        delete pendingTier[venue][fee];
        emit TierCancelled(venue, fee, p.capPpm);
    }

    /// @notice Install the queued change for a tier, naming its cap so a racing
    ///         overwrite is refused rather than installed.
    /// @dev Admin-only and re-validated, as {executeRoute} is. Routes already in
    ///      the book are not touched: a route on a tier that is now disabled
    ///      stays, and freezes into no launch until the tier is enabled again.
    function executeTier(QuoteVenue venue, uint24 fee, uint32 capPpm) external onlyAdmin {
        PendingTier memory p = pendingTier[venue][fee];
        if (p.eta == 0) revert NotQueued();
        if (block.timestamp < p.eta) revert TimelockNotElapsed(p.eta);
        if (p.capPpm != capPpm) revert TierCapMismatch();
        if (capPpm != 0) _validateTier(venue, fee);

        delete pendingTier[venue][fee];
        tierCapPpm[venue][fee] = capPpm;
        emit TierSet(venue, fee, capPpm);
    }

    // ---------------------------------------------------------------- views --

    /// @inheritdoc IArgusQuoteRouteRegistry
    /// @dev USDC itself is reported as keep-listed with no route: it is never
    ///      converted, and a Portal or splitter that asked would get the answer
    ///      that is true. The cap is read from the tier the route sits on NOW,
    ///      so a tier disabled after its route was installed answers zero.
    function statusFor(address quote)
        external
        view
        returns (bool keep_, QuoteRoute memory route_, address keeper_, uint32 capPpm_)
    {
        keep_ = quote == usdc || keep[quote];
        route_ = _route[quote];
        keeper_ = keeperOffline ? address(0) : keeper;
        capPpm_ = tierCapPpm[route_.venue][route_.fee];
    }

    /// @inheritdoc IArgusQuoteRouteRegistry
    function payoutAssetFor(address quote) external view returns (address) {
        return quote == usdc || keep[quote] ? quote : usdc;
    }

    function routeOf(address quote) external view returns (QuoteRoute memory) {
        return _route[quote];
    }

    function pendingRouteOf(address quote) external view returns (QuoteRoute memory route, uint64 eta) {
        return (_pending[quote], pendingEta[quote]);
    }

    // ------------------------------------------------------------- internal --

    function _assertQuote(address quote) private view {
        if (quote == address(0) || quote == usdc) revert NotAQuote();
    }

    /// @dev qa-11 §4.3, venue by venue, then the rules every venue shares. The
    ///      tier is checked after the venue shape, so a route naming the wrong
    ///      pool fails as a wrong pool and only a correct one fails as a
    ///      disabled tier.
    function _validate(QuoteRoute memory r) private view {
        if (r.maxPerWindow == 0) revert RouteCeilingZero();
        if (r.surchargeBps > MAX_SURCHARGE_BPS) revert RouteSurchargeTooHigh();

        // REVIEW B, N-6. The ceiling is frozen into every launch built while
        // this route is current, and the forwarder's route window is capped by
        // it; above it only the JIT-inflatable ppm cap is left. One above the
        // quote's WHOLE SUPPLY is a fat finger, not a rate limit. A quote that
        // does not answer `totalSupply()` is not refused, the same posture as
        // `currentTaxes()` below.
        (bool okSupply, bytes memory supply) = r.quote.staticcall(abi.encodeCall(IERC20SupplyMin.totalSupply, ()));
        if (okSupply && supply.length >= 32 && r.maxPerWindow > abi.decode(supply, (uint256))) {
            revert RouteCeilingAboveSupply();
        }

        if (r.venue == QuoteVenue.V3) {
            if (r.usdc != usdc || r.tickSpacing != 0) revert RouteUsdcMismatch();
            if (r.pool == address(0) || IUniswapV3Factory(v3Factory).getPool(r.quote, usdc, r.fee) != r.pool) {
                revert RoutePoolNotCanonical();
            }
        } else if (r.venue == QuoteVenue.V2) {
            if (r.usdc != usdc || r.tickSpacing != 0) revert RouteUsdcMismatch();
            if (r.fee != V2_FEE) revert RouteV2FeeMismatch();
            if (r.pool == address(0) || IUniswapV2FactoryMin(v2Factory).getPair(r.quote, usdc) != r.pool) {
                revert RoutePoolNotCanonical();
            }
        } else {
            // V4. `hooks` is not a field: the key is built with zero, so a
            // hooked pool cannot be named at all, and `RouteHooked` is the
            // answer to a `pool` field that tries to smuggle one in.
            if (r.pool != address(0)) revert RouteHooked();
            if (r.usdc != usdc && r.usdc != address(0)) revert RouteUsdcMismatch();
            if (r.fee & DYNAMIC_FEE_FLAG != 0) revert RouteDynamicFee();
            (uint160 sqrtP,,,) = IV4StateViewSlot0(stateView).getSlot0(keccak256(abi.encode(_keyOf(r))));
            if (sqrtP == 0) revert RoutePoolNotInitialized();
        }

        if (tierCapPpm[r.venue][r.fee] == 0) revert RouteTierDisabled();

        // A quote that reports its own sell tax must be given a buffer at least
        // that large, or the converter's clamp check would refuse every
        // conversion on this route and the backlog would only ever leave through
        // the stale fallback. A quote that does not answer is not refused: most
        // tokens have no such getter and charge nothing.
        (bool ok, bytes memory ret) = r.quote.staticcall(abi.encodeCall(IArgusTaxesMin.currentTaxes, ()));
        if (ok && ret.length >= 64) {
            (, uint16 sellTax) = abi.decode(ret, (uint16, uint16));
            if (sellTax > r.surchargeBps) revert RouteSurchargeBelowTax(sellTax);
        }
    }

    /// @dev What a `(venue, fee)` pair must be before it can carry a cap. v2 is
    ///      the pair's fixed fee; v3 is a fee the canonical factory has enabled
    ///      (it can enable more, never disable one); v4 is any static fee. The
    ///      pool a route names is checked on the route, not here.
    function _validateTier(QuoteVenue venue, uint24 fee) private view {
        if (venue == QuoteVenue.V2) {
            if (fee != V2_FEE) revert TierInvalid();
        } else if (venue == QuoteVenue.V3) {
            if (IUniswapV3Factory(v3Factory).feeAmountTickSpacing(fee) == 0) revert TierInvalid();
        } else if (venue == QuoteVenue.V4) {
            if (fee >= V4_MAX_LP_FEE) revert TierInvalid();
        } else {
            revert TierInvalid();
        }
    }

    /// @dev The key a v4 route names: `quote` and `usdc` sorted, hooks zero.
    function _keyOf(QuoteRoute memory r) private pure returns (V4PoolKey memory k) {
        (k.currency0, k.currency1) = uint160(r.quote) < uint160(r.usdc) ? (r.quote, r.usdc) : (r.usdc, r.quote);
        k.fee = r.fee;
        k.tickSpacing = r.tickSpacing;
    }
}
