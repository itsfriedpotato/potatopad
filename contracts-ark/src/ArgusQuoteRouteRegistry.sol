// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IUniswapV3Factory} from "./interfaces/IUniswapV3.sol";
import {IArgusQuoteRouteRegistry, QuoteRoute, QuoteVenue} from "./interfaces/IArgusQuoteRoutes.sol";
import {V4PoolKey} from "./ArgusV4FeeLocker.sol";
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

/// @title ArgusQuoteRouteRegistry
/// @notice Which Portal #7 quotes are paid out in kind, how every other quote
///         reaches USDC, and who may convert. Read by a launch ONCE, when it is
///         built, and never again.
///
/// @dev ------------------------------------------------------------------
///      WHAT IT DECIDES, AND WHEN IT STOPS DECIDING
///      ------------------------------------------------------------------
///      SPEC_QUOTE_AUTO_ADMISSION.md §5b: a launch pays treasury, creator and
///      holders in USDC unless its quote is on a keep-list. This contract is the
///      keep-list, the route book for the quotes that are not on it, and the
///      keeper address that may run their conversions.
///
///      {ArgusV4HookedSplitter7} copies `keep`, the route and the keeper into its
///      own clone storage in `initialize`, and {ArgusV4Portal7} reads the payout
///      asset in the same transaction. After that transaction NOTHING a launch
///      deployed reads this contract again. That is Portal #6's headline bound
///      ("a launch that has returned never reads this contract again",
///      `ArgusV4Portal6.sol:208-221`) extended to a second contract, and it is
///      why every write below reaches FUTURE launches only (qa-11 §4.2).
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
///        {setKeeper}    INSTANT. Future launches freeze the keeper, so a change
///                       reaches only them. See {keeper} for what that costs.
///        {queueRoute}   FOUR HOURS, then {executeRoute}. A route is frozen into
///                       every launch built while it is current, so it is "what
///                       future launches are built from", the same reach as
///                       Portal #6's `splitterImpl`, and it gets that pointer's
///                       delay (qa-11 §4.3).
///
///      IT CANNOT: move any token, touch a launch that has returned, change a
///      frozen route or keeper, or pause anything.
///
///      ------------------------------------------------------------------
///      🔴 ROUTE VALIDATION, AND THE ONE RULE THAT IS PERMANENT
///      ------------------------------------------------------------------
///      Every route is checked on queue and again on execute (qa-11 §4.3):
///
///        v3   the canonical factory's `getPool(quote, USDC, fee)` is the pool
///        v2   the canonical factory's `getPair(quote, USDC)` is the pair
///        v4   hookless, a static fee, the currencies exactly {quote, USDC or
///             native}, and the pool initialized
///        all  `fee == MEASURED_FEE_TIER` (10000), a surcharge buffer no larger
///             than {MAX_SURCHARGE_BPS} and no smaller than the quote's own
///             reported sell tax, and a non-zero ceiling
///
///      THE FEE RULE REFUSES EVERY v2 ROUTE. A v2 pair's fee is fixed at 0.3%,
///      and the 5,000 ppm cap was reasoned for a 1% pool and "does not transfer
///      below 1%" (qa-11 §3.5). The v2 branch is validated in full and then
///      refused by the tier rule, so the error a caller sees names the tier.
///
///      🔴 THIS CONTRACT IS AN IMMUTABLE OF THE SPLITTER IMPLEMENTATION AND OF
///      PORTAL #7, so "until other tiers are measured" means a new registry,
///      which means a new splitter implementation and a new Portal. Admitting a
///      second fee tier or any v2 route is Portal #8. Stated here because it is
///      the cost of the rule being enforced rather than advisory.
contract ArgusQuoteRouteRegistry is IArgusQuoteRouteRegistry {
    // ------------------------------------------------------------ constants --

    /// @notice The only fee tier a route may carry: 1%, in hundredths of a bip.
    /// @dev The tier the sandwich ladder measured its cap on
    ///      (`ArgusV4HookedSandwich.t.sol` S1-S3) and the ARGUS route's tier.
    uint24 public constant MEASURED_FEE_TIER = 10_000;

    /// @dev A v2 pair's fee, fixed by the protocol at 0.3%. A v2 route must name
    ///      it, and {MEASURED_FEE_TIER} then refuses it. See the header.
    uint24 internal constant V2_FEE = 3_000;

    /// @notice How long a queued route waits. Four hours, Portal #6's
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

    // forge-lint: disable-end(screaming-snake-case-immutable)

    // -------------------------------------------------------------- storage --

    /// @notice Whether `quote` is paid out in kind. Default false: a quote nobody
    ///         listed converts.
    mapping(address quote => bool) public keep;

    /// @notice The only address a FUTURE launch will let convert.
    /// @dev 🔴 FROZEN PER LAUNCH, SO THIS IS NOT A ROTATION PATH. The splitter
    ///      copies it at `initialize` and never reads it here again, so a new
    ///      value reaches only launches built after the write. For a live launch
    ///      a stolen keeper key is bounded by that launch's per-window cap for
    ///      as long as the thief keeps using it, and a lost key stops conversion
    ///      until the splitter's seven-day stale fallback releases the backlog in
    ///      kind. Pointing this at a forwarder whose operator the Safe can rotate
    ///      would restore rotation and would also give the Safe reach into every
    ///      live launch's conversions; that trade is the owner's (SPEC_PORTAL7.md
    ///      §7).
    address public keeper;

    mapping(address quote => QuoteRoute) private _route;
    mapping(address quote => QuoteRoute) private _pending;

    /// @notice When the queued route for `quote` becomes executable. Zero means
    ///         nothing is queued.
    mapping(address quote => uint64 eta) public pendingEta;

    // --------------------------------------------------------------- events --

    event KeepSet(address indexed quote, bool keep);
    event KeeperSet(address indexed previous, address indexed keeper);
    event RouteQueued(address indexed quote, QuoteVenue venue, address pool, bytes32 routeHash, uint64 eta);
    event RouteCancelled(address indexed quote, bytes32 routeHash);
    event RouteSet(address indexed quote, QuoteVenue venue, address pool, bytes32 routeHash);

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
    error RouteFeeTierNotMeasured();
    error RouteCeilingZero();
    error RouteSurchargeTooHigh();
    error RouteSurchargeBelowTax(uint16 sellTaxBps);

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

    /// @notice The keeper FUTURE launches freeze. Instant. See {keeper}.
    /// @dev Zero is accepted: it makes every future non-keep launch refuse at
    ///      the splitter's `initialize`, which is a fail-closed state rather
    ///      than a hazard.
    function setKeeper(address keeper_) external onlyAdmin {
        address previous = keeper;
        if (keeper_ == previous) revert Unchanged();
        keeper = keeper_;
        emit KeeperSet(previous, keeper_);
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

    // ---------------------------------------------------------------- views --

    /// @inheritdoc IArgusQuoteRouteRegistry
    /// @dev USDC itself is reported as keep-listed with no route: it is never
    ///      converted, and a Portal or splitter that asked would get the answer
    ///      that is true.
    function statusFor(address quote) external view returns (bool keep_, QuoteRoute memory route_, address keeper_) {
        keep_ = quote == usdc || keep[quote];
        route_ = _route[quote];
        keeper_ = keeper;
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
    ///      fee tier is checked LAST, so a v2 route with the wrong pair fails as
    ///      a wrong pair and only a correct one fails as an unmeasured tier.
    function _validate(QuoteRoute memory r) private view {
        if (r.maxPerWindow == 0) revert RouteCeilingZero();
        if (r.surchargeBps > MAX_SURCHARGE_BPS) revert RouteSurchargeTooHigh();

        if (r.venue == QuoteVenue.V3) {
            if (r.usdc != usdc || r.tickSpacing != 0) revert RouteUsdcMismatch();
            if (r.pool == address(0) || IUniswapV3Factory(v3Factory).getPool(r.quote, usdc, r.fee) != r.pool) {
                revert RoutePoolNotCanonical();
            }
        } else if (r.venue == QuoteVenue.V2) {
            if (r.usdc != usdc || r.tickSpacing != 0) revert RouteUsdcMismatch();
            if (r.fee != V2_FEE) revert RouteFeeTierNotMeasured();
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

        if (r.fee != MEASURED_FEE_TIER) revert RouteFeeTierNotMeasured();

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

    /// @dev The key a v4 route names: `quote` and `usdc` sorted, hooks zero.
    function _keyOf(QuoteRoute memory r) private pure returns (V4PoolKey memory k) {
        (k.currency0, k.currency1) = uint160(r.quote) < uint160(r.usdc) ? (r.quote, r.usdc) : (r.usdc, r.quote);
        k.fee = r.fee;
        k.tickSpacing = r.tickSpacing;
    }
}
