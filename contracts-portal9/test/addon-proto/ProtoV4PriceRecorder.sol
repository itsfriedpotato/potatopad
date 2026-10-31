// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IExttload} from "v4-core/interfaces/IExttload.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";

/// @title ProtoV4PriceRecorder - TEST-ONLY PROTOTYPE (run D1, models M2 and M3). NOT AUDITED. NOT FOR DEPLOYMENT.
/// @notice Records a Uniswap v4 pool's price history, which v4 itself (and Portal 9's TaxHook) does not keep. One
///         instance is one price VENUE in the QuoteRegistry (`setPriceVenue(recorder, "V4_RECORDED_TWAP", true)`): the
///         registry keys venues by address with one kind each, and the PoolManager is already the UNI_V4_SPOT venue.
///         A feed is one v4 pool (hooked or hookless; the Safe names the full PoolKey) whose other currency is the
///         USD quote. `poke` takes one sample of the pool's slot0 tick and in-range liquidity and folds it into a
///         tick cumulative (left Riemann: a sample's tick holds until the next sample), at most one stored
///         observation per `minSpacing` seconds, never while the PoolManager is unlocked (a sample cannot be taken
///         inside the unlock that moved the price). `consult` is the view the reader prices from.
///         Who may poke: the Safe's keepers; plus anyone when the feed is `permissionless` (see the design doc §5.2
///         for why that is weaker). A keeper poke can carry its own expectation (`pokeChecked`): it refuses when the
///         live tick is more than `maxDevTicks` from the tick the keeper read off-chain, so a sandwich around the
///         keeper's transaction cannot write a moved price.
///         M3: the Safe may set a USD band per feed; the reader refuses a price outside it.
contract ProtoV4PriceRecorder {
    using StateLibrary for IPoolManager;

    bytes32 internal constant IS_UNLOCKED_SLOT = 0xc090fc4683624cfc3884e9d8de5eca132f2d0ec062aff75d43c0465d5ceeab23;
    uint256 public constant CARDINALITY = 256;

    struct Obs {
        uint32 ts;
        int56 tickCum;
        uint32 n; // samples taken up to and including this observation
        uint128 liq; // the in-range liquidity sampled at this observation
    }

    struct Feed {
        bool exists;
        bool permissionless;
        uint16 index; // the latest observation
        uint16 card; // observations written (<= CARDINALITY)
        int24 lastTick;
        uint32 minSpacing; // seconds between stored observations
        uint32 maxAge; // seconds: the reader refuses when the latest sample is older
        uint32 minSamples; // the reader refuses a window holding fewer samples
        address asset; // the quote this feed prices
        address counter; // the pool's other currency (must be the registry's USD quote)
        uint128 bandLo; // M3: USD per whole asset, 1e18; 0 = no band
        uint128 bandHi;
    }

    IPoolManager public immutable poolManager;
    address public immutable safe;

    mapping(bytes32 id => Feed) internal _feeds;
    mapping(bytes32 id => Obs[CARDINALITY]) internal _obs;
    mapping(bytes32 id => PoolKey) public keyOf;
    mapping(address asset => bytes32 id) public feedOfAsset;
    mapping(address => bool) public isKeeper;

    error NotSafe();
    error NotKeeper();
    error UnknownFeed();
    error FeedExists();
    error BadFeed();
    error PoolManagerUnlocked();
    error NoPrice();
    error Unexpected(int24 tick, int24 expected);
    error ShortHistory(uint32 oldest, uint32 target);

    event FeedAdded(bytes32 indexed id, address indexed asset, address counter, address hooks);
    event Sampled(bytes32 indexed id, int24 tick, uint128 liquidity, bool stored);
    event FeedParams(bytes32 indexed id, uint32 minSpacing, uint32 maxAge, uint32 minSamples, bool permissionless);
    event BandSet(bytes32 indexed id, uint128 lo, uint128 hi);
    event KeeperSet(address keeper, bool on);

    constructor(IPoolManager pm, address safe_) {
        poolManager = pm;
        safe = safe_;
    }

    modifier onlySafe() {
        if (msg.sender != safe) revert NotSafe();
        _;
    }

    // ------------------------------------------------------------ Safe
    function setKeeper(address k, bool on) external onlySafe {
        isKeeper[k] = on;
        emit KeeperSet(k, on);
    }

    /// @notice One feed per asset per recorder (a second pool for the same asset is a second recorder: a second
    ///         venue of the same kind). The first sample is taken here.
    function addFeed(PoolKey calldata key, address asset, uint32 minSpacing, uint32 maxAge, uint32 minSamples)
        external
        onlySafe
        returns (bytes32 id)
    {
        id = PoolId.unwrap(key.toId());
        if (_feeds[id].exists || feedOfAsset[asset] != bytes32(0)) revert FeedExists();
        address c0 = Currency.unwrap(key.currency0);
        address c1 = Currency.unwrap(key.currency1);
        if (asset == address(0) || (asset != c0 && asset != c1) || minSpacing == 0 || maxAge == 0 || minSamples == 0) {
            revert BadFeed();
        }
        (uint160 sqrtP, int24 tick,,) = poolManager.getSlot0(PoolId.wrap(id));
        if (sqrtP == 0) revert NoPrice();
        keyOf[id] = key;
        feedOfAsset[asset] = id;
        Feed storage f = _feeds[id];
        f.exists = true;
        f.asset = asset;
        f.counter = asset == c0 ? c1 : c0;
        f.minSpacing = minSpacing;
        f.maxAge = maxAge;
        f.minSamples = minSamples;
        f.lastTick = tick;
        f.card = 1;
        _obs[id][0] = Obs(uint32(block.timestamp), 0, 1, poolManager.getLiquidity(PoolId.wrap(id)));
        emit FeedAdded(id, asset, f.counter, address(key.hooks));
    }

    function setParams(bytes32 id, uint32 minSpacing, uint32 maxAge, uint32 minSamples, bool permissionless)
        external
        onlySafe
    {
        Feed storage f = _feed(id);
        if (minSpacing == 0 || maxAge == 0 || minSamples == 0) revert BadFeed();
        (f.minSpacing, f.maxAge, f.minSamples, f.permissionless) = (minSpacing, maxAge, minSamples, permissionless);
        emit FeedParams(id, minSpacing, maxAge, minSamples, permissionless);
    }

    /// @notice M3: the USD band (1e18 per whole asset). (0, 0) clears it.
    function setBand(bytes32 id, uint128 lo, uint128 hi) external onlySafe {
        Feed storage f = _feed(id);
        if (hi < lo) revert BadFeed();
        (f.bandLo, f.bandHi) = (lo, hi);
        emit BandSet(id, lo, hi);
    }

    // ------------------------------------------------------------ sampling
    function poke(bytes32 id) external returns (bool stored) {
        Feed storage f = _feed(id);
        if (!f.permissionless && !isKeeper[msg.sender]) revert NotKeeper();
        (int24 tick, uint128 liq) = _live(id);
        return _sample(id, f, tick, liq);
    }

    /// @notice A keeper's poke carrying the tick it read off-chain: refused if the live tick moved more than
    ///         `maxDevTicks` from it (the keeper's transaction was sandwiched, or the market moved: re-read and retry).
    function pokeChecked(bytes32 id, int24 expectedTick, uint24 maxDevTicks) external returns (bool stored) {
        Feed storage f = _feed(id);
        if (!isKeeper[msg.sender]) revert NotKeeper();
        (int24 tick, uint128 liq) = _live(id);
        int256 d = int256(tick) - int256(expectedTick);
        if (d < 0) d = -d;
        // forge-lint: disable-next-line(unsafe-typecast) -- d >= 0 here and |d| < 2^24
        if (uint256(d) > maxDevTicks) revert Unexpected(tick, expectedTick);
        return _sample(id, f, tick, liq);
    }

    function _live(bytes32 id) internal view returns (int24 tick, uint128 liq) {
        // Never sample inside an unlock: the price there can be the caller's own, moved and about to be restored.
        if (IExttload(address(poolManager)).exttload(IS_UNLOCKED_SLOT) != bytes32(0)) revert PoolManagerUnlocked();
        uint160 sqrtP;
        (sqrtP, tick,,) = poolManager.getSlot0(PoolId.wrap(id));
        if (sqrtP == 0) revert NoPrice();
        liq = poolManager.getLiquidity(PoolId.wrap(id));
    }

    /// @dev Folds the elapsed time at the previous sample's tick into the cumulative and stores a new observation, but
    ///      only once `minSpacing` seconds have passed since the last stored one; an earlier poke changes nothing (so
    ///      no sample can re-weight time already elapsed, and one stored sample is worth exactly the time until the
    ///      next stored one).
    function _sample(bytes32 id, Feed storage f, int24 tick, uint128 liq) internal returns (bool stored) {
        Obs[CARDINALITY] storage o = _obs[id];
        Obs memory last = o[f.index];
        uint32 nowTs = uint32(block.timestamp);
        stored = nowTs >= last.ts + f.minSpacing;
        if (stored) {
            // forge-lint: disable-next-line(unsafe-typecast) -- (index + 1) % 256 < 2^16
            uint16 next = uint16((uint256(f.index) + 1) % CARDINALITY);
            o[next] = Obs(nowTs, last.tickCum + int56(f.lastTick) * int56(uint56(nowTs - last.ts)), last.n + 1, liq);
            f.index = next;
            if (f.card < CARDINALITY) f.card++;
            f.lastTick = tick;
        }
        emit Sampled(id, tick, liq, stored);
    }

    // ------------------------------------------------------------ views (the reader's)
    function feed(bytes32 id) external view returns (Feed memory) {
        return _feeds[id];
    }

    /// @notice The arithmetic-mean tick over [now - window, now], the number of samples stored inside the window,
    ///         the latest sample's age and liquidity, and the feed's limits. Reverts if the history is shorter than the
    ///         window or the feed is unknown.
    function consult(bytes32 id, uint32 window)
        external
        view
        returns (int24 meanTick, uint32 samples, uint32 age, uint128 liq, Feed memory f)
    {
        f = _feeds[id];
        if (!f.exists) revert UnknownFeed();
        Obs[CARDINALITY] storage o = _obs[id];
        Obs memory last = o[f.index];
        uint32 nowTs = uint32(block.timestamp);
        uint32 target = nowTs - window;
        int56 cumNow = last.tickCum + int56(f.lastTick) * int56(uint56(nowTs - last.ts));
        int56 cumTarget;
        uint32 nAtTarget;
        if (last.ts <= target) {
            // the whole window lies after the latest sample: one tick held throughout
            cumTarget = last.tickCum + int56(f.lastTick) * int56(uint56(target - last.ts));
            nAtTarget = last.n;
        } else {
            (Obs memory a, Obs memory b) = _bracket(o, f, target);
            // exact: the cumulative between two stored observations grew at one held tick
            int56 tickAB = (b.tickCum - a.tickCum) / int56(uint56(b.ts - a.ts));
            cumTarget = a.tickCum + tickAB * int56(uint56(target - a.ts));
            nAtTarget = a.n;
        }
        int56 delta = cumNow - cumTarget;
        int56 w = int56(uint56(window));
        // forge-lint: disable-next-line(unsafe-typecast) -- a mean tick is bounded by the tick range (|t| <= 887,272)
        meanTick = int24(delta / w);
        if (delta < 0 && delta % w != 0) meanTick--;
        samples = last.n - nAtTarget;
        age = nowTs - last.ts;
        liq = last.liq;
    }

    /// @dev Binary search: `a` = the newest observation at or before `target`, `b` = the one after it. Reverts if the
    ///      oldest stored observation is after `target`.
    function _bracket(Obs[CARDINALITY] storage o, Feed memory f, uint32 target)
        internal
        view
        returns (Obs memory a, Obs memory b)
    {
        uint256 card = f.card;
        uint256 oldestIdx = card < CARDINALITY ? 0 : (uint256(f.index) + 1) % CARDINALITY;
        Obs memory oldest = o[oldestIdx];
        if (oldest.ts > target) revert ShortHistory(oldest.ts, target);
        uint256 lo = 0; // logical index (0 = oldest)
        uint256 hi = card - 1; // the latest, known to be after target
        while (hi - lo > 1) {
            uint256 mid = (lo + hi) / 2;
            if (o[(oldestIdx + mid) % CARDINALITY].ts <= target) lo = mid;
            else hi = mid;
        }
        a = o[(oldestIdx + lo) % CARDINALITY];
        b = o[(oldestIdx + hi) % CARDINALITY];
    }

    function _feed(bytes32 id) internal view returns (Feed storage f) {
        f = _feeds[id];
        if (!f.exists) revert UnknownFeed();
    }
}
