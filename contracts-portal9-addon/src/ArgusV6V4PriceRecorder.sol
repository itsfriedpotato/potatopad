// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IExttload} from "v4-core/interfaces/IExttload.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {Hooks} from "v4-core/libraries/Hooks.sol";
import {LPFeeLibrary} from "v4-core/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {ArgusV6SafeOwned} from "argus-v6/base/ArgusV6SafeOwned.sol";
import {IArgusV6Portal} from "argus-v6/interfaces/IArgusV6Portal.sol";
import {IArgusV6QuoteRegistry} from "argus-v6/interfaces/IArgusV6QuoteRegistry.sol";
import {PricePool} from "argus-v6/types/ArgusV6Types.sol";

/// @dev The Portal's public immutable; `IArgusV6Portal` does not declare it and the line's interfaces stay frozen.
interface IPortalQuoteRegistry {
    function quoteRegistry() external view returns (IArgusV6QuoteRegistry);
}

/// @title ArgusV6V4PriceRecorder - a recorded price history for Uniswap v4 pools (add-on, run D2, model M3)
/// @notice Uniswap v4 keeps no price history, so this contract keeps one. It is the price VENUE of kind
///         "V4_RECORDED_TWAP" in the QuoteRegistry (`setPriceVenue(recorder, kind, true)`: the registry keys venues by
///         address with one kind each, and the PoolManager is already UNI_V4_SPOT). One feed per asset per recorder;
///         a second pool for the same asset is a second recorder.
///
///         WHO WRITES. Keepers only, through `pokeChecked`. There is no permissionless poke: run D1 showed an attacker
///         who takes every sample slot owns the average for fees alone (+10.3% on WETH for $838, design §3.1).
///         TRUST: a keeper picks when to sample and how much deviation to accept, so a compromised keeper can steer
///         the average, but only inside the Safe's band (the reader refuses outside it).
///         NEVER INSIDE AN UNLOCK. A sample is refused while the PoolManager is unlocked, so no sample holds a price
///         moved and about to be restored in one unlock (design §6.2).
///
///         HOOK ALLOWLIST (design §6.1; the registry's `V4PoolHasHook` never sees this key, see the reader). A feed's
///         key must be: hookless; or the asset's own Portal 9 launch hook (`portal.launches(asset).hook == key.hooks`,
///         whose return-delta flags are the audited tax legs, with the LP fee 0 on the curve); or a hook the Safe
///         named. Naming refuses (round 8 C4): an address carrying BEFORE_SWAP_RETURNS_DELTA or
///         AFTER_SWAP_RETURNS_DELTA (a hook with those can run its own curve, so slot0 need not be the price); one
///         carrying BEFORE_SWAP or AFTER_SWAP (a hook that runs on a swap can refuse one, and so freeze arbitrage at its
///         owner's price); and an address with no code (code deployed later would be trusted unseen). Naming pins the
///         hook's EXTCODEHASH. `addFeed` refuses a named hook whose code is not the pinned code, or on a dynamic-fee key
///         (its owner would set the fee, up to 100%, and so could stop arbitrage too), and copies the pin to the feed.
///         `pokeChecked` refuses to sample once the hook's code is not the feed's pin, so the feed's reads refuse
///         `Stale` within `maxAge`. THE PIN'S LIMIT: under EIP-6780 deployed code cannot change in place, so the pin
///         catches code that was not there at naming and a redeploy at the same address, NOT a proxy upgrade (a
///         delegating proxy keeps its own code hash). Never naming a proxy, or a hook whose logic lives in another
///         contract, is the Safe's check.
///         Un-naming a hook stops new feeds only; a live feed on it goes when the Safe re-points the quote and removes
///         the feed.
///
///         COUNTER. The pool's other currency must be the USDC token, or native (address 0), which on Arc is the same
///         money as USDC (one balance, 18 decimals against 6). `nativeCounter` tells the reader to apply the 10^12
///         rescale, and the reader reports USDC as the counter. Any other counter is refused here.
///
///         THE SAMPLES. A 256-slot ring of (timestamp, tickCumulative, sampleCount, liquidity,
///         secondsPerLiquidityCumulative), two storage slots each, at most one stored
///         observation per `minSpacing` seconds. A poke inside `minSpacing` changes nothing, so no sample can re-weight
///         time already elapsed. The cumulative is a left Riemann sum: a sample's tick holds until the next stored
///         sample. A keeper gap is therefore held at the last tick. THE GAP RULE (round 8 C1): a stored sample that
///         follows the one before it by more than `maxAge` (the feed's value at that poke) records its time as the
///         feed's `gapEndOf`, and `consult` refuses any window that starts before it. So no passing window holds a
///         gap: every interval in it is at most `maxAge`, and one held sample weighs at most `maxAge / window` of it
///         (150 / 600 = 25% at the defaults). After an outage the feed reads again one full window after the keeper's
///         first new sample. Before this rule `minSamples` alone bounded it: a 20-minute outage through a 30% fall
///         left the old tick 55% of the first passing window at `minSamples` 10 (test/unit/OutageGap.t.sol).
///
///         THE LIQUIDITY FLOOR (run D2b). `consult` refuses when the latest sample is under the feed's floor AND when the
///         window's time-weighted harmonic mean is, so liquidity added for one keeper sample and then removed does not
///         pass: a thin pool stays refused unless nearly every sample in the window saw the liquidity. Exactly: with a
///         pool at L_thin between spikes, the spiked samples must hold a share of the window's time of at least
///         1 - L_thin / floor. The recorder sees sampled liquidity only: an attacker who adds liquidity before EVERY
///         sample and removes it after still passes, paying for that each time.
///         A sample's liquidity holds until the next stored sample, as its tick does: `secPerLiqCum` is the same left
///         Riemann sum, as Uniswap v3's oracle keeps it.
///
///         OVERFLOW AND ROUNDING REVIEW (every cumulative):
///         - `tickCum` (int56): |tick| <= 887,272 < 2^20 and the elapsed time of a feed is below 2^32 s (uint32
///           timestamps), so |tickCum| < 2^52 < 2^55. It cannot overflow while timestamps fit uint32.
///         - The product `tick * dt` is the same bound: < 2^52.
///         - The difference `cumNow - cumTarget` (int56): |a - b| < 2^53. Dividing by a positive window returns a
///           magnitude <= 887,272 (it is a time-weighted mean of in-range ticks over exactly `window` seconds), so the
///           cast to int24 is lossless.
///         - Interpolation at the window's start: `b.tickCum - a.tickCum` over `b.ts - a.ts` is EXACT, not rounded,
///           because the cumulative between two neighbouring observations grew at one held tick (a's). `b.ts > a.ts`
///           always: `minSpacing` >= 1.
///         - `meanTick` rounds toward negative infinity, as Uniswap's `OracleLibrary.consult`. A floored tick lowers
///           the token1-per-token0 price by under one tick (< 1 bp); for a token1 asset the USD price (the inverse)
///           rises by under one tick. The same IA1-004 statement as `ArgusV6PriceMath`.
///         - `n` (uint32, stored samples): at most one per second gives 136 years; checked arithmetic reverts past it.
///         - Timestamps (uint32) wrap in 2106. A truncated `now` falls below the last sample, so a poke stores nothing
///           and a read's checked subtraction reverts: they fail closed and never return a wrong value.
///         - `minSpacing` <= 3,600 and `maxAge` <= 36,000, so the additions below stay far from uint32's limit.
///
///         OVERFLOW AND ROUNDING REVIEW (`secPerLiqCum`, seconds per liquidity, Q128 as Uniswap v3's):
///         - An interval of dt seconds at liquidity L adds floor(dt * 2^128 / L). dt < 2^32, so dt * 2^128 < 2^160.
///         - LIQUIDITY 0 adds dt * 2^192 instead (`ZERO_LIQUIDITY_SHIFT`), with no division. v3's max(L, 1) is not enough
///           here: it counts the interval as liquidity 1, and a 30-s interval in a 600-s window would then still give a
///           harmonic mean of 20, passing any floor up to 20. At 2^192 a single zero-liquidity second makes the delta
///           >= 2^192, so the mean (`window * 2^128 / delta`, window < 2^32) floors to 0, which is below every floor
///           (`minLiquidity` > 0). That is the harmonic mean's own answer for a zero term.
///         - The cumulative cannot overflow: at most 2^192 per second for under 2^32 s is under 2^224, and it is uint256.
///           Unlike v3's it never wraps, so differences need no modular reading. It restarts at 0 with a re-added feed.
///         - The delta is never 0: L < 2^128 gives floor(dt * 2^128 / L) >= dt, so a window's delta >= `window` > 0.
///         - The window's delta is exactly the sum of its intervals' floored terms, the first one cut at the window's
///           start. So delta <= the exact value, and the computed mean >= the exact mean M before its own floor: a pool
///           at or above the floor is NEVER refused by rounding, including steady liquidity at exactly the floor.
///         - The other way: each of k <= `window` terms loses under one unit, so the computed mean exceeds M by a factor
///           of at most 1 / (1 - M / 2^128). For M < 2^64 that excess is under 1 wei of liquidity, so the only mean
///           wrongly passed is one within 1 wei under the floor; at M = 2^96 the excess is under 2^-32 of M. Rounding
///           leans toward passing, by an amount negligible at any real depth.
///         - Liquidity 2^128 - 1 for a whole window gives exactly 2^128, one past uint128: `consult` caps it at the
///           maximum.
///
/// @dev Safe-owned (`ArgusV6SafeOwned`): immutable Safe, no transfer, no proxy, no upgrade. Calls out only to the
///      PoolManager's extsload / exttload views and, in `addFeed` and `removeFeed`, to the Portal and the registry.
contract ArgusV6V4PriceRecorder is ArgusV6SafeOwned {
    using StateLibrary for IPoolManager;

    /// @dev v4-core's `Lock.IS_UNLOCKED_SLOT` (internal to the library's file).
    bytes32 internal constant IS_UNLOCKED_SLOT = 0xc090fc4683624cfc3884e9d8de5eca132f2d0ec062aff75d43c0465d5ceeab23;
    uint256 public constant CARDINALITY = 256;
    /// @notice Bounds of `setFeedParams` / `addFeed`. Design §6.5: `maxAge <= 10 x minSpacing`.
    uint32 public constant MAX_MIN_SPACING = 3_600;
    uint32 public constant MAX_AGE_SPACINGS = 10;
    uint160 internal constant RETURN_DELTA_FLAGS =
        Hooks.BEFORE_SWAP_RETURNS_DELTA_FLAG | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG;
    /// @dev The callbacks that run on a swap, and so can refuse one (round 8 C4).
    uint160 internal constant SWAP_FLAGS = Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG;
    /// @dev See the secPerLiqCum review: a zero-liquidity second counts 2^64 times a liquidity-1 second.
    uint256 internal constant ZERO_LIQUIDITY_SHIFT = 192;

    struct Observation {
        uint32 ts;
        int56 tickCum;
        uint32 n; // samples stored up to and including this one
        uint128 liq; // the in-range liquidity sampled here, held until the next sample
        uint256 secPerLiqCum; // Q128 seconds per liquidity up to this sample (the review above)
    }

    struct Feed {
        bytes32 poolId; // 0 = no feed
        uint32 minSpacing; // seconds between stored observations
        uint32 maxAge; // seconds: `consult` refuses when the latest sample is older
        uint32 minSamples; // `consult` refuses a window holding fewer stored samples
        uint16 index; // the latest observation
        uint16 card; // observations written (<= CARDINALITY)
        int24 lastTick; // the latest sample's tick, held until the next one
        bool nativeCounter; // the pool's other currency is native: USDC at 18 decimals
        uint128 minLiquidity; // `consult` refuses when the latest sample or the window's harmonic mean is lower
        uint128 bandLo; // USD 1e18 per whole token; the reader refuses outside [lo, hi] and while hi == 0
        uint128 bandHi;
    }

    IPoolManager public immutable poolManager;
    address public immutable portal;
    address public immutable usdc;

    mapping(address asset => Feed) internal _feeds;
    mapping(address asset => Observation[CARDINALITY]) internal _obs;
    mapping(address asset => PoolKey) internal _keys;
    /// @notice The registry's read carries only (recorder, pool id), so the reader finds the feed from the pool id. A
    ///         pool with USDC on one side holds exactly one asset, so this is one to one.
    mapping(bytes32 poolId => address) public assetOfPool;
    mapping(address => bool) public isKeeper;
    mapping(address hook => bool) public isNamedHook;
    /// @notice The EXTCODEHASH pinned when the hook was named (0 = not named). Round 8 C4.
    mapping(address hook => bytes32) public namedHookCodehash;
    /// @notice A named-hook feed's pin, copied from `namedHookCodehash` at `addFeed`; 0 for a hookless feed or one on
    ///         the asset's own launch hook. `pokeChecked` refuses while the hook's code hash differs.
    mapping(address asset => bytes32) public feedHookCodehash;
    /// @notice The time of the first stored sample after the feed's latest gap (an interval over `maxAge`), 0 = none.
    ///         `consult` refuses a window that starts before it. Round 8 C1.
    mapping(address asset => uint32) public gapEndOf;

    error NotKeeper();
    error UnknownFeed(address asset);
    error FeedExists(address asset);
    error PoolFeedExists(bytes32 poolId);
    error AssetNotInKey(address asset);
    error BadCounter(address counter);
    error BadFeedParams();
    error BadBand(uint128 lo, uint128 hi);
    error HookNotAllowed(address hook);
    error HookHasReturnDelta(address hook);
    error HookGatesSwaps(address hook);
    error HookHasNoCode(address hook);
    error HookCodeChanged(address hook, bytes32 pinned, bytes32 current);
    error NamedHookDynamicFee(address hook);
    error PoolNotInitialized(bytes32 poolId);
    error PoolManagerUnlocked();
    error TickMoved(int24 tick, int24 expected, uint24 maxDevTicks);
    error RouteUsesFeed(address asset);
    error ZeroWindow();
    error ShortHistory(uint32 oldest, uint32 target);
    error TooFewSamples(uint32 samples, uint32 required);
    error Stale(uint32 age, uint32 maxAge);
    error LiquidityBelowFloor(uint128 liquidity, uint128 floor);
    error WindowLiquidityBelowFloor(uint128 harmonicMeanLiquidity, uint128 floor);
    error WindowTooThin(uint32 window, uint32 minSamples, uint32 minSpacing);
    error GapInWindow(uint32 gapEnd, uint32 target);

    event KeeperSet(address indexed keeper, bool oldOn, bool on);
    event NamedHookSet(address indexed hook, bool oldOn, bool on);
    event NamedHookPinned(address indexed hook, bytes32 codehash);
    event FeedAdded(
        address indexed asset,
        bytes32 indexed poolId,
        address hooks,
        bool nativeCounter,
        uint32 minSpacing,
        uint32 maxAge,
        uint32 minSamples,
        uint128 minLiquidity
    );
    event FeedParamsSet(
        address indexed asset,
        uint32 oldMinSpacing,
        uint32 oldMaxAge,
        uint32 oldMinSamples,
        uint128 oldMinLiquidity,
        uint32 minSpacing,
        uint32 maxAge,
        uint32 minSamples,
        uint128 minLiquidity
    );
    event BandSet(address indexed asset, uint128 oldLo, uint128 oldHi, uint128 lo, uint128 hi);
    event FeedRemoved(address indexed asset, bytes32 indexed poolId);
    event Sampled(address indexed asset, int24 tick, uint128 liquidity, uint32 n);
    event GapRecorded(address indexed asset, uint32 lastSample, uint32 gapEnd);

    /// @param portal_ The line's Portal: the source of launch hooks and, read when needed, of the registry.
    /// @param usdc_ The USDC token, the only ERC-20 counter a feed may have.
    constructor(address safe_, address portal_, IPoolManager poolManager_, address usdc_) ArgusV6SafeOwned(safe_) {
        if (portal_ == address(0) || address(poolManager_) == address(0) || usdc_ == address(0)) revert ZeroAddress();
        portal = portal_;
        poolManager = poolManager_;
        usdc = usdc_;
    }

    // ================================================================ Safe
    function setKeeper(address keeper, bool on) external onlySafe {
        if (keeper == address(0)) revert ZeroAddress();
        emit KeeperSet(keeper, isKeeper[keeper], on);
        isKeeper[keeper] = on;
    }

    /// @notice Names a hook a feed's key may carry (Portal 7/8-style hook families are per-launch: one name per hook).
    ///         Refused when the address's permission bits include a swap return-delta flag or a swap callback, or when
    ///         it has no code. Naming pins its code hash (naming again re-pins it, for new feeds only); un-naming clears
    ///         the pin and leaves live feeds' own pins as they were.
    function setNamedHook(address hook, bool on) external onlySafe {
        if (hook == address(0)) revert ZeroAddress();
        if (on && uint160(hook) & RETURN_DELTA_FLAGS != 0) revert HookHasReturnDelta(hook);
        if (on && uint160(hook) & SWAP_FLAGS != 0) revert HookGatesSwaps(hook);
        if (on && hook.code.length == 0) revert HookHasNoCode(hook);
        emit NamedHookSet(hook, isNamedHook[hook], on);
        isNamedHook[hook] = on;
        bytes32 codehash = on ? hook.codehash : bytes32(0);
        namedHookCodehash[hook] = codehash;
        if (on) emit NamedHookPinned(hook, codehash);
    }

    /// @notice One feed per asset, one feed per pool. Takes the first sample. The feed has no band until `setBand`, and
    ///         until then the reader refuses it, so it can gather history (design §7 item 6) but never price.
    /// @param key The full PoolKey, hook included.
    function addFeed(
        PoolKey calldata key,
        address asset,
        uint32 minSpacing,
        uint32 maxAge,
        uint32 minSamples,
        uint128 minLiquidity
    ) external onlySafe returns (bytes32 poolId) {
        if (_feeds[asset].poolId != bytes32(0)) revert FeedExists(asset);
        _checkParams(minSpacing, maxAge, minSamples, minLiquidity);
        bool nativeCounter = _checkCounter(key, asset);
        address hooks = address(key.hooks);
        bytes32 pin;
        if (hooks != address(0) && IArgusV6Portal(portal).launches(asset).hook != hooks) {
            if (!isNamedHook[hooks]) revert HookNotAllowed(hooks);
            if (key.fee == LPFeeLibrary.DYNAMIC_FEE_FLAG) revert NamedHookDynamicFee(hooks);
            pin = namedHookCodehash[hooks];
            if (hooks.codehash != pin) revert HookCodeChanged(hooks, pin, hooks.codehash);
        }
        poolId = PoolId.unwrap(key.toId());
        if (assetOfPool[poolId] != address(0)) revert PoolFeedExists(poolId);
        (int24 tick, uint128 liq) = _live(poolId);

        _keys[asset] = key;
        assetOfPool[poolId] = asset;
        feedHookCodehash[asset] = pin;
        Feed storage f = _feeds[asset];
        f.poolId = poolId;
        f.minSpacing = minSpacing;
        f.maxAge = maxAge;
        f.minSamples = minSamples;
        f.minLiquidity = minLiquidity;
        f.nativeCounter = nativeCounter;
        f.index = 0;
        f.card = 1;
        f.lastTick = tick;
        // A removed feed's ring is not cleared: `card` restarts at 1, and only logical indices below `card` are read.
        _obs[asset][0] = Observation(uint32(block.timestamp), 0, 1, liq, 0);
        emit FeedAdded(asset, poolId, hooks, nativeCounter, minSpacing, maxAge, minSamples, minLiquidity);
        emit Sampled(asset, tick, liq, 1);
    }

    /// @notice Takes effect on the next poke and read. Lowering `minSpacing` shortens the ring's span; a route whose
    ///         window then exceeds it refuses with `ShortHistory` (fail closed).
    function setFeedParams(address asset, uint32 minSpacing, uint32 maxAge, uint32 minSamples, uint128 minLiquidity)
        external
        onlySafe
    {
        Feed storage f = _feed(asset);
        _checkParams(minSpacing, maxAge, minSamples, minLiquidity);
        emit FeedParamsSet(
            asset, f.minSpacing, f.maxAge, f.minSamples, f.minLiquidity, minSpacing, maxAge, minSamples, minLiquidity
        );
        (f.minSpacing, f.maxAge, f.minSamples, f.minLiquidity) = (minSpacing, maxAge, minSamples, minLiquidity);
    }

    /// @notice The USD band, 1e18 per whole token, inclusive. 0 < lo < hi. It can be moved, never cleared: a recorded
    ///         price without a band (model M2) is not offered.
    function setBand(address asset, uint128 lo, uint128 hi) external onlySafe {
        Feed storage f = _feed(asset);
        if (lo == 0 || hi <= lo) revert BadBand(lo, hi);
        emit BandSet(asset, f.bandLo, f.bandHi, lo, hi);
        (f.bandLo, f.bandHi) = (lo, hi);
    }

    /// @notice Removes a feed. Refused while the asset's live route in the registry points at this recorder. That is
    ///         checkable because the registry exposes `pricePools`, and only the asset's own route can use its feed:
    ///         the reader reports the pool as (asset, USDC), and a USD quote takes no pools. Baskets hold no pools of
    ///         their own; they read their constituents' routes, so this one check covers them.
    function removeFeed(address asset) external onlySafe {
        Feed storage f = _feed(asset);
        (PricePool[] memory pools,) = IPortalQuoteRegistry(portal).quoteRegistry().pricePools(asset);
        for (uint256 i; i < pools.length; ++i) {
            if (pools[i].pool == address(this)) revert RouteUsesFeed(asset);
        }
        bytes32 poolId = f.poolId;
        delete _feeds[asset];
        delete _keys[asset];
        delete assetOfPool[poolId];
        delete feedHookCodehash[asset];
        delete gapEndOf[asset];
        emit FeedRemoved(asset, poolId);
    }

    // ================================================================ keepers
    /// @notice Takes a sample, carrying the tick the keeper read off-chain: refused when the live tick is more than
    ///         `maxDevTicks` away, so a sandwich around the keeper's transaction writes nothing. Refused while a
    ///         named hook's code is not the feed's pin. A sample more than `maxAge` after the last one ends a gap.
    /// @return stored False (and no state change, no event) inside `minSpacing` of the last stored sample.
    function pokeChecked(address asset, int24 tickReadOffChain, uint24 maxDevTicks) external returns (bool stored) {
        if (!isKeeper[msg.sender]) revert NotKeeper();
        Feed storage f = _feed(asset);
        bytes32 pin = feedHookCodehash[asset];
        if (pin != bytes32(0)) {
            address h = address(_keys[asset].hooks);
            if (h.codehash != pin) revert HookCodeChanged(h, pin, h.codehash);
        }
        (int24 tick, uint128 liq) = _live(f.poolId);
        int256 d = int256(tick) - int256(tickReadOffChain);
        if (d > int256(uint256(maxDevTicks)) || d < -int256(uint256(maxDevTicks))) {
            revert TickMoved(tick, tickReadOffChain, maxDevTicks);
        }
        uint256 index = f.index;
        Observation memory last = _obs[asset][index];
        uint32 nowTs = uint32(block.timestamp);
        if (uint256(nowTs) < uint256(last.ts) + f.minSpacing) return false;
        // forge-lint: disable-next-line(unsafe-typecast) -- (index + 1) % 256 < 2^16
        uint16 next = uint16((index + 1) % CARDINALITY);
        uint32 n = last.n + 1;
        if (nowTs - last.ts > f.maxAge) {
            gapEndOf[asset] = nowTs;
            emit GapRecorded(asset, last.ts, nowTs);
        }
        _obs[asset][next] = Observation(
            nowTs,
            _cumulative(last, f.lastTick, nowTs),
            n,
            liq,
            last.secPerLiqCum + _secPerLiq(nowTs - last.ts, last.liq)
        );
        f.index = next;
        if (f.card < CARDINALITY) ++f.card;
        f.lastTick = tick;
        emit Sampled(asset, tick, liq, n);
        return true;
    }

    // ================================================================ views
    /// @notice The feed, or an all-zero struct (`poolId` 0) when there is none.
    function feed(address asset) external view returns (Feed memory) {
        return _feeds[asset];
    }

    function keyOf(address asset) external view returns (PoolKey memory) {
        return _keys[asset];
    }

    /// @notice The observation at ring slot `slot` (tooling; a slot at or above the feed's `card` is not live).
    function observation(address asset, uint256 slot) external view returns (Observation memory) {
        return _obs[asset][slot];
    }

    /// @notice The time-weighted mean tick over [now - window, now], for the reader. Reads stored samples only.
    /// @dev Refuses: an unknown feed; a zero window; a window that the feed's own `minSamples` leaves too thinly sampled
    ///      (design §6.5: `minSamples >= window / (2 x minSpacing)`); history shorter than the window; fewer than
    ///      `minSamples` samples stored inside the window; a latest sample older than `maxAge`; a window that starts
    ///      before the feed's latest gap ends (`gapEndOf`: the contract's gap rule); a latest sampled
    ///      liquidity under the feed's `minLiquidity`; a harmonic-mean liquidity over the window under it. The band is the
    ///      reader's check, so tooling can read a feed that has none yet. When this refuses, the latest liquidity is
    ///      `observation(asset, feed(asset).index).liq`, and `WindowLiquidityBelowFloor` carries the mean.
    /// @return meanTick Rounded toward negative infinity (see the contract's review).
    /// @return harmonicMeanLiquidity The window's time-weighted harmonic mean (see the secPerLiqCum review).
    /// @return latestLiquidity The latest sampled in-range liquidity.
    /// @return bandLo The Safe band's lower edge (0 = none set).
    /// @return bandHi The Safe band's upper edge (0 = none set).
    /// @return nativeCounter True: the pool's other currency is native, so the price needs the 10^12 rescale.
    function consult(address asset, uint32 window)
        external
        view
        returns (
            int24 meanTick,
            uint128 harmonicMeanLiquidity,
            uint128 latestLiquidity,
            uint128 bandLo,
            uint128 bandHi,
            bool nativeCounter
        )
    {
        Feed storage f = _feed(asset);
        if (window == 0) revert ZeroWindow();
        (uint32 minSpacing, uint32 maxAge, uint32 minSamples) = (f.minSpacing, f.maxAge, f.minSamples);
        if (uint256(minSamples) * 2 * minSpacing < window) revert WindowTooThin(window, minSamples, minSpacing);

        Observation[CARDINALITY] storage o = _obs[asset];
        uint256 index = f.index;
        Observation memory last = o[index];
        int24 lastTick = f.lastTick;
        uint32 nowTs = uint32(block.timestamp);
        uint32 target = nowTs - window;
        int56 cumNow = _cumulative(last, lastTick, nowTs);
        int56 cumTarget;
        uint32 nAtTarget;
        // Seconds per liquidity over the window: the sum of its intervals' floored terms, newest first.
        uint256 splDelta;
        if (last.ts <= target) {
            // The whole window lies after the latest sample: one tick held throughout, and no sample in it.
            cumTarget = _cumulative(last, lastTick, target);
            nAtTarget = last.n; // so `samples` is 0 and TooFewSamples refuses below, before splDelta is used
        } else {
            (Observation storage a, Observation storage b) = _bracket(o, index, f.card, target);
            (uint32 aTs, int56 aCum, uint32 bTs) = (a.ts, a.tickCum, b.ts);
            // Exact: between two neighbouring observations the cumulative grew at one held tick (the review above).
            int56 tickAB = (b.tickCum - aCum) / int56(uint56(bTs - aTs));
            cumTarget = aCum + tickAB * int56(uint56(target - aTs));
            nAtTarget = a.n;
            // The window's first, cut interval is at a's liquidity. Summing terms, rather than interpolating a's
            // cumulative, keeps every term floored (the review), and reads b's second slot in place of a's.
            splDelta = _secPerLiq(nowTs - last.ts, last.liq) + (last.secPerLiqCum - b.secPerLiqCum)
                + _secPerLiq(bTs - target, a.liq);
        }
        uint32 age = nowTs - last.ts;
        if (age > maxAge) revert Stale(age, maxAge);
        uint32 samples = last.n - nAtTarget;
        if (samples < minSamples) revert TooFewSamples(samples, minSamples);
        uint32 gapEnd = gapEndOf[asset];
        if (gapEnd > target) revert GapInWindow(gapEnd, target);
        uint128 floor = f.minLiquidity;
        if (last.liq < floor) revert LiquidityBelowFloor(last.liq, floor);
        // splDelta >= window > 0, and the quotient is at most 2^128 (the review above).
        uint256 hm = (uint256(window) << 128) / splDelta;
        // forge-lint: disable-next-line(unsafe-typecast) -- capped at uint128's maximum on this line
        harmonicMeanLiquidity = hm > type(uint128).max ? type(uint128).max : uint128(hm);
        if (harmonicMeanLiquidity < floor) revert WindowLiquidityBelowFloor(harmonicMeanLiquidity, floor);

        int56 delta = cumNow - cumTarget;
        int56 w = int56(uint56(window));
        // forge-lint: disable-next-line(unsafe-typecast) -- a mean of in-range ticks: |mean| <= 887,272 (the review above)
        meanTick = int24(delta / w);
        if (delta < 0 && delta % w != 0) --meanTick;
        return (meanTick, harmonicMeanLiquidity, last.liq, f.bandLo, f.bandHi, f.nativeCounter);
    }

    // ================================================================ internals
    function _feed(address asset) internal view returns (Feed storage f) {
        f = _feeds[asset];
        if (f.poolId == bytes32(0)) revert UnknownFeed(asset);
    }

    /// @dev `minSamples` <= 255: the ring holds 256 observations, so at most 255 fall strictly inside any window.
    function _checkParams(uint32 minSpacing, uint32 maxAge, uint32 minSamples, uint128 minLiquidity) internal pure {
        if (
            minSpacing == 0 || minSpacing > MAX_MIN_SPACING || maxAge < minSpacing
                || uint256(maxAge) > uint256(minSpacing) * MAX_AGE_SPACINGS || minSamples == 0
                || minSamples >= CARDINALITY || minLiquidity == 0
        ) revert BadFeedParams();
    }

    function _checkCounter(PoolKey calldata key, address asset) internal view returns (bool nativeCounter) {
        address c0 = Currency.unwrap(key.currency0);
        address c1 = Currency.unwrap(key.currency1);
        if (asset == address(0) || (asset != c0 && asset != c1)) revert AssetNotInKey(asset);
        address counter = asset == c0 ? c1 : c0;
        if (asset == usdc || (counter != usdc && counter != address(0))) revert BadCounter(counter);
        return counter == address(0);
    }

    /// @dev The live tick and liquidity, never inside an unlock (the price there may be the caller's own, moved and
    ///      about to be restored).
    function _live(bytes32 poolId) internal view returns (int24 tick, uint128 liq) {
        if (IExttload(address(poolManager)).exttload(IS_UNLOCKED_SLOT) != bytes32(0)) revert PoolManagerUnlocked();
        uint160 sqrtP;
        (sqrtP, tick,,) = poolManager.getSlot0(PoolId.wrap(poolId));
        if (sqrtP == 0) revert PoolNotInitialized(poolId);
        liq = poolManager.getLiquidity(PoolId.wrap(poolId));
    }

    /// @dev The cumulative at `ts`, with the latest sample's tick held since its observation.
    function _cumulative(Observation memory last, int24 lastTick, uint32 ts) internal pure returns (int56) {
        return last.tickCum + int56(lastTick) * int56(uint56(ts - last.ts));
    }

    /// @dev Q128 seconds per liquidity for `dt` seconds at `liq`; liquidity 0 counts below every floor (the review).
    function _secPerLiq(uint32 dt, uint128 liq) internal pure returns (uint256) {
        return liq == 0 ? uint256(dt) << ZERO_LIQUIDITY_SHIFT : (uint256(dt) << 128) / liq;
    }

    /// @dev Binary search over logical indices (0 = oldest): `a` is the newest observation at or before `target`, `b`
    ///      the one after it. The caller knows the latest observation is after `target`. Reverts if the oldest is too.
    function _bracket(Observation[CARDINALITY] storage o, uint256 index, uint256 card, uint32 target)
        internal
        view
        returns (Observation storage a, Observation storage b)
    {
        uint256 oldestSlot = card < CARDINALITY ? 0 : (index + 1) % CARDINALITY;
        uint32 oldestTs = o[oldestSlot].ts;
        if (oldestTs > target) revert ShortHistory(oldestTs, target);
        uint256 lo;
        uint256 hi = card - 1;
        while (hi - lo > 1) {
            uint256 mid = (lo + hi) / 2;
            if (o[(oldestSlot + mid) % CARDINALITY].ts <= target) lo = mid;
            else hi = mid;
        }
        a = o[(oldestSlot + lo) % CARDINALITY];
        b = o[(oldestSlot + hi) % CARDINALITY];
    }
}
