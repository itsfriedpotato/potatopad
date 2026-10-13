// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Hooks} from "v4-core/libraries/Hooks.sol";
import {LPFeeLibrary} from "v4-core/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {BeforeSwapDelta, toBeforeSwapDelta} from "v4-core/types/BeforeSwapDelta.sol";
import {SwapParams, ModifyLiquidityParams} from "v4-core/types/PoolOperation.sol";
import {IMsgSender} from "v4-periphery/src/interfaces/IMsgSender.sol";
import {IArgusV6TaxHook} from "./interfaces/IArgusV6TaxHook.sol";
import {IArgusV6Token} from "./interfaces/IArgusV6Token.sol";
import {IArgusV6Escrow} from "./interfaces/IArgusV6Escrow.sol";
import {IArgusV6QuoteRegistry} from "./interfaces/IArgusV6QuoteRegistry.sol";
import {IArgusV6Portal} from "./interfaces/IArgusV6Portal.sol";
import {ArgusV6Fees} from "./libraries/ArgusV6Fees.sol";
import {ArgusV6PriceMath} from "./libraries/ArgusV6PriceMath.sol";
import {ArgusV6SwapCases} from "./libraries/ArgusV6SwapCases.sol";
import {ArgusV6SwapHandshake} from "./libraries/ArgusV6SwapHandshake.sol";
import {TaxHookConfig} from "./types/ArgusV6Types.sol";

/// @title ArgusV6TaxHook - one launch's immutable, quote-only fee machine (PRD §6.2, §6.15)
/// @notice Every fee is taken in the quote, on whichever side of the swap the quote is (R-HOOK-1, Portal 8's design):
///         `beforeSwap` when the quote is the specified side, `afterSwap` otherwise; exactly one callback carries it.
///         The pool is dynamic-fee and its LP fee is overridden to 0 on every swap. The fee per leg is the creator's
///         tax exactly (`pips = legBps * 100`, R-HOOK-2); the 3-second anti-snipe surcharge is a separate lane to the
///         router (R-HOOK-5). Fees are booked by ERC-6909 MINT, never `take` (R-HOOK-3):
///           mint(escrow, id(quote), fee - reclassified)   and   mint(router, id(quote), surcharge + reclassified)
///         so nothing is ever transferred inside a swap and no recipient's state can revert one (G2, I-2).
///         The dividend slice `fee * dividendShareBps / 10,000` is accrued on the token's ledger (R-HOOK-6); there is
///         no accrual on a zero fee or a dust fee whose slice floors to 0 (v2.11).
///
///         EXEMPTION CLASSES (R-HOOK-4): FULL (escrow, lane executor, FeeRouter, the Portal with `SEED`); SURCHARGE-ONLY
///         (the Portal with `OPENING`, and a `tx.origin` on the snipe list from `launchBlock + 1` WHILE the 3-second
///         surcharge window is live; after it, v2.12 Q-C1, a snipe-listed origin is an ordinary public trader); everyone
///         else is public and pays tax plus surcharge. `hookData` is honoured only when `sender == portal` (R-POR-7).
///
///         REFERENCE TICK (R-HOOK-8): on the first swap of block `b`, BEFORE the pool moves, the hook computes
///         `eff(b) = clamp(openTick(b), refTick +/- MAX_STEP * (b - refBlock))` with the STORED `tickBlock` as refBlock,
///         and only then writes `(openTick, refTick = eff, tickBlock = b)` in one slot. Each Portal swap's afterSwap
///         sets `refTick` to the post-swap tick, so the reference starts after the launch's own buys.
///
///         LIVE-USD BOND (R-MCAP-7, R-HOOK-7): public-class swaps only. One comparison of the BLOCK-OPENING tick against
///         the cached `bondTickLive`; a refresh from the QuoteRegistry's shared bond price (R-QR-7) when the interval
///         (~120 blocks near the bond, ~1,200 far) has passed; a latch only after a confirming read shows
///         `1B x tokenPrice(openTick) x quoteUsd >= BOND_MCAP_USD`. Permanent. A failed read keeps the level, skips the
///         latch, never resets the interval and never reverts the swap (I-16). USD quotes never read an oracle.
///
///         OUTSIDE-LIQUIDITY GATE (R-HOOK-12): `beforeAddLiquidity` allows only the locker, or the PositionManager when
///         its `msgSender()` is the Portal or the locker. DONATIONS (v2.24, IA1-001): `beforeDonate` refuses every one.
///
///         INTEGRATOR NOTES (R-HOOK-11, HOOK-09): `PartialFill`, `InvalidAmount` (dust sells) and
///         `ExactOutputInSnipeWindow`, as documented in `ArgusV6SwapCases`.
/// @dev Ported from Portal 8's byte-matched `ArgusV5TaxHook` (portal8-baseline): the four-shape fee table, the transient
///      handshake, the surcharge schedule and the snipe list are kept. Changed: the hidden 1% is gone (R-HOOK-2), fees
///      are 6909 mints (R-HOOK-3), the bond is USD-live (R-MCAP-7), KOTH is gone (R-HOOK-7), and the reference tick,
///      the gate, the donation refusal and `currentSurchargeBps` are new.
contract ArgusV6TaxHook is IArgusV6TaxHook {
    using StateLibrary for IPoolManager;

    // ---------------------------------------------------------------- constants
    /// @notice R-HOOK-1: Portal 8's 0x20CC plus BEFORE_ADD_LIQUIDITY (R-HOOK-12) plus BEFORE_DONATE (v2.24, IA1-001 =
    ///         IA3-001: `beforeDonate` refuses every donation) = 0x28EC.
    uint160 public constant HOOK_FLAGS = Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_ADD_LIQUIDITY_FLAG
        | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG | Hooks.BEFORE_DONATE_FLAG
        | Hooks.BEFORE_SWAP_RETURNS_DELTA_FLAG | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG;
    /// @notice §5 step 8: dynamic-fee key, tick spacing 200.
    int24 public constant TICK_SPACING = 200;
    /// @notice R-POR-7: the Portal's swap tags, honoured only when `sender == portal`.
    bytes32 public constant SEED = keccak256("argus.v6.hook.SEED");
    bytes32 public constant OPENING = keccak256("argus.v6.hook.OPENING");
    /// @notice R-TOK-1: every launch's fixed supply, raw (1,000,000,000e18).
    uint256 internal constant TOKEN_SUPPLY = 1e27;
    uint256 internal constant BPS = 10_000;
    /// @dev R-HOOK-5, Portal 8's schedule, unchanged and immutable: `9,900 >> ((elapsed * 14) / 3)` bps.
    uint256 internal constant SNIPE_WINDOW = 3;
    uint256 internal constant SNIPE_START_BPS = 9_900;
    uint256 internal constant SNIPE_SHIFTS = 14;
    /// @dev R-HOOK-5: tax + surcharge <= 9,900 bps of the gross.
    uint256 internal constant MAX_RATE_BPS = 9_900;
    /// @notice R-MCAP-7 / DEC-3: bond refresh intervals in BLOCKS (~1 min / ~10 min at ~0.508 s blocks).
    uint256 public constant BOND_REFRESH_NEAR_BLOCKS = 120;
    uint256 public constant BOND_REFRESH_FAR_BLOCKS = 1_200;
    /// @notice R-MCAP-7: "within 4x of the bond level" = ln(4) / ln(1.0001) = 13,862.9 ticks.
    int256 public constant BOND_NEAR_TICKS = 13_863;
    /// @notice I-16: the most gas one shared-bond-price call is given. The registry's own guard needs
    ///         `cap * 64/63 + 10,000` with `cap <= 500,000` (R-QR-3, v2.11), plus its own loads: ~535,000.
    uint256 public constant BOND_READ_GAS = 600_000;
    /// @dev Kept back from a bond read so the swap always finishes after it, even if the registry uses its whole stipend
    ///      (I-16). Delta D1 (I14): 60,000 did not cover the tail (the hook's writes and events, the PoolManager, then the
    ///      router's settle and take). Measured on the Arc fork through the Universal Router (BondLatchGasSweep): worst
    ///      tail after a real read 154,884 (an EURC sell; a buy to a fresh holder 140,932); +20% = 185,861 → 186,000.
    ///      C10 (M, 2026-10-12): over 24 CREATE2 layouts the worst is 155,214 (the token as currency1; 154,884 as
    ///      currency0), +20% = 186,257 → 187,000. R2-C-2 (M, 2026-10-13): covers single-hop and two-hop Universal
    ///      Router routes through a Portal 9 pool (it first or last, both token orderings); worst two-hop tail 169,752
    ///      (it first, a sell), +20% = 203,703 → 204,000. Three or more hops are not covered (accepted limit).
    uint256 internal constant BOND_READ_RESERVE = 204_000;
    /// @dev Caps `b - refBlock` in the reference clamp; MAX_STEP * 2^20 already exceeds the whole tick range.
    uint256 internal constant MAX_REF_BLOCKS = 1 << 20;

    // ---------------------------------------------------------------- immutables (the init code, R-FAC-2)
    // forge-lint: disable-start(screaming-snake-case-immutable)
    IPoolManager public immutable poolManager;
    address public immutable portal;
    address public immutable escrow;
    address public immutable locker;
    address public immutable positionManager;
    address public immutable router;
    address public immutable laneExecutor;
    IArgusV6QuoteRegistry public immutable quoteRegistry;
    address public immutable quote;
    uint16 public immutable buyTaxBps;
    uint16 public immutable sellTaxBps;
    // forge-lint: disable-end(screaming-snake-case-immutable)

    // ---------------------------------------------------------------- storage
    bytes32 public poolId;

    address public token;
    bool public quoteIsToken0;
    uint40 public launchedAt;
    /// @notice R-HOOK-6: the dividend lane's share of every fee, bps, read once from the escrow at `bindBond`.
    uint16 public dividendShareBps;
    bool public snipeListBound;

    /// @dev R-HOOK-8: one slot, written once per block by the first swap.
    struct Checkpoint {
        int24 openTick; // the block-opening tick of `tickBlock`
        int24 refTick;
        uint48 tickBlock; // = refBlock
        uint48 launchBlock;
    }

    Checkpoint internal _cp;

    /// @dev R-MCAP-7: the cached bond level and the latch.
    struct Bond {
        int24 tickLive;
        uint48 tickBlock; // block of the last successful refresh
        uint8 quoteDecimals;
        bool usdQuote;
        bool bound;
        bool bonded;
        uint128 mcapUsd; // BOND_MCAP_USD, 1e18
    }

    Bond internal _bond;

    /// @notice R-HOOK-4: `tx.origin`s spared the surcharge from `launchBlock + 1` (AR-2). Fixed at launch.
    mapping(address origin => bool) public snipeListed;

    constructor(TaxHookConfig memory c) {
        if ((uint160(address(this)) & Hooks.ALL_HOOK_MASK) != HOOK_FLAGS) revert HookAddressNotValid(address(this));
        if (
            c.poolManager == address(0) || c.portal == address(0) || c.escrow == address(0) || c.locker == address(0)
                || c.positionManager == address(0) || c.router == address(0) || c.laneExecutor == address(0)
                || c.quoteRegistry == address(0) || c.quote == address(0)
        ) revert ZeroAddress();
        // R-HOOK-2b: the bounds come only from ArgusV6Fees.
        if (
            c.buyTaxBps < ArgusV6Fees.MIN_FEE_BPS || c.buyTaxBps > ArgusV6Fees.MAX_FEE_BPS
                || c.sellTaxBps < ArgusV6Fees.MIN_FEE_BPS || c.sellTaxBps > ArgusV6Fees.MAX_FEE_BPS
        ) revert TaxOutOfBounds(c.buyTaxBps, c.sellTaxBps);
        poolManager = IPoolManager(c.poolManager);
        portal = c.portal;
        escrow = c.escrow;
        locker = c.locker;
        positionManager = c.positionManager;
        router = c.router;
        laneExecutor = c.laneExecutor;
        quoteRegistry = IArgusV6QuoteRegistry(c.quoteRegistry);
        quote = c.quote;
        buyTaxBps = c.buyTaxBps;
        sellTaxBps = c.sellTaxBps;
    }

    // ================================================================ binds (Portal-only, one-shot)
    /// @notice §5 step 8: binds this hook to the ONE pool it will ever serve: dynamic fee, tick spacing 200, the quote
    ///         in the pair, initialised by the Portal.
    function beforeInitialize(address sender, PoolKey calldata key, uint160) external returns (bytes4) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        if (sender != portal) revert NotPortal();
        if (poolId != bytes32(0)) revert AlreadyBound();
        if (key.fee != LPFeeLibrary.DYNAMIC_FEE_FLAG || key.tickSpacing != TICK_SPACING) revert PoolShapeRejected();
        bool q0 = Currency.unwrap(key.currency0) == quote;
        if (!q0 && Currency.unwrap(key.currency1) != quote) revert QuoteNotInPair();
        bytes32 id = PoolId.unwrap(key.toId());
        poolId = id;
        token = Currency.unwrap(q0 ? key.currency1 : key.currency0);
        quoteIsToken0 = q0;
        launchedAt = uint40(block.timestamp);
        _cp.launchBlock = uint48(block.number);
        emit PoolBound(id, token, q0);
        return IHooks.beforeInitialize.selector;
    }

    /// @inheritdoc IArgusV6TaxHook
    function bindSnipeList(address[] calldata origins) external {
        if (msg.sender != portal) revert NotPortal();
        if (snipeListBound) revert AlreadyBound();
        snipeListBound = true;
        for (uint256 i; i < origins.length; ++i) {
            snipeListed[origins[i]] = true;
        }
        emit SnipeListBound(origins.length);
    }

    /// @inheritdoc IArgusV6TaxHook
    function bindBond(int24 bondTick) external {
        if (msg.sender != portal) revert NotPortal();
        if (poolId == bytes32(0)) revert NotBound();
        if (_bond.bound) revert AlreadyBound();
        uint256 mcap = IArgusV6Portal(portal).BOND_MCAP_USD();
        if (mcap == 0 || mcap > type(uint128).max) revert BondMcapOutOfRange(mcap);
        uint16 dsb = IArgusV6Escrow(escrow).dividendShareBps();
        bool usd = quoteRegistry.isUsd(quote);
        dividendShareBps = dsb;
        _bond = Bond({
            tickLive: bondTick,
            tickBlock: uint48(block.number),
            quoteDecimals: quoteRegistry.decimals(quote),
            usdQuote: usd,
            bound: true,
            bonded: false,
            // casting is safe: mcap <= type(uint128).max, checked above.
            // forge-lint: disable-next-line(unsafe-typecast)
            mcapUsd: uint128(mcap)
        });
        emit BondBound(bondTick, mcap, dsb, usd);
    }

    // ================================================================ R-HOOK-12 outside-liquidity gate
    /// @notice Only the launch's own position may add: the locker directly, or the canonical PositionManager when its
    ///         `msgSender()` (the direct caller of the PositionManager) is the Portal (at launch) or the locker.
    function beforeAddLiquidity(address sender, PoolKey calldata, ModifyLiquidityParams calldata, bytes calldata)
        external
        view
        returns (bytes4)
    {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        if (sender == locker) return IHooks.beforeAddLiquidity.selector;
        if (sender == positionManager) {
            address ms = IMsgSender(positionManager).msgSender();
            if (ms == portal || ms == locker) return IHooks.beforeAddLiquidity.selector;
            revert OutsideLiquidity(sender, ms);
        }
        revert OutsideLiquidity(sender, address(0));
    }

    // ================================================================ donations (v2.24, IA1-001 = IA3-001)
    /// @notice Refuses every `PoolManager.donate` to the pool, from anyone. The LP fee is 0 by design (R-HOOK-1), so a
    ///         donation has no legitimate use; it would accrue as fees to the launch's own locked position (the pool's
    ///         only liquidity, R-HOOK-12) and, above an add's principal, freeze the LIQUIDITY crank. The locker also
    ///         resolves a credit if one ever reaches it (R-LCK-1, v2.24); this closes the cause.
    function beforeDonate(address, PoolKey calldata, uint256, uint256, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        revert DonationRefused();
    }

    // ================================================================ beforeSwap
    /// @notice The block checkpoint and reference tick (R-HOOK-8), the class (R-HOOK-4), the surcharge (R-HOOK-5) and
    ///         the specified-side fee (R-HOOK-1, R-HOOK-2). The LP fee is overridden to 0 on every swap.
    function beforeSwap(address sender, PoolKey calldata key, SwapParams calldata params, bytes calldata hookData)
        external
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        bytes32 id = poolId;
        bytes32 got = PoolId.unwrap(key.toId());
        if (got != id) revert WrongPool(got, id);
        _checkpoint(id);
        uint256 owedSpecified = _prepare(sender, params, hookData);
        return (
            IHooks.beforeSwap.selector,
            // casting is safe: owedSpecified <= the specified amount <= type(int128).max (`_magnitude`).
            // forge-lint: disable-next-line(unsafe-typecast)
            toBeforeSwapDelta(int128(int256(owedSpecified)), 0),
            LPFeeLibrary.OVERRIDE_FEE_FLAG // | 0: the LP fee is 0 on every swap (R-HOOK-1)
        );
    }

    /// @dev beforeSwap's body: the class (R-HOOK-4), the surcharge and its exact-output refusal (R-HOOK-5), the
    ///      specified-side fee (R-HOOK-1, R-HOOK-2), and the handshake for afterSwap.
    function _prepare(address sender, SwapParams calldata params, bytes calldata hookData)
        internal
        returns (uint256 owedSpecified)
    {
        ArgusV6SwapCases.Shape memory s =
            ArgusV6SwapCases.classify(params.zeroForOne, params.amountSpecified, quoteIsToken0);
        uint128 specified = _magnitude(params.amountSpecified);
        ArgusV6SwapHandshake.PendingSwap memory p;
        {
            (bool full, bool surchargeOnly, bool portalSwap) = _class(sender, hookData);
            uint256 snipeBps = full || surchargeOnly ? 0 : _snipeTaxBps();
            // The snipe list: read only while the surcharge is live (after 3 s it costs nothing). A listed origin is
            // SURCHARGE-ONLY from `launchBlock + 1` only while the window is live; after it, it is public (v2.12 Q-C1).
            if (snipeBps != 0 && block.number > _cp.launchBlock && snipeListed[tx.origin]) {
                snipeBps = 0;
                surchargeOnly = true;
            }
            if (snipeBps != 0 && !s.exactInput) revert ExactOutputInSnipeWindow();
            p = ArgusV6SwapCases.prepare(s, specified, _legPips(s.isBuy), full);
            p.portalSwap = portalSwap;
            p.publicClass = !full && !surchargeOnly;
            // casting is safe: snipeBps <= SNIPE_START_BPS = 9,900 < 2^14.
            // forge-lint: disable-next-line(unsafe-typecast)
            p.snipeBps = uint16(snipeBps);
        }
        p.checkFill = sender != laneExecutor;
        // The specified-side fee, plus the surcharge when the specified side is the quote (an exact-in buy: the
        // exact-out cells were refused above in-window). It comes out of the core the pool will see.
        owedSpecified = p.specifiedFee;
        if (p.snipeBps != 0 && s.feeOnSpecified) {
            uint256 sur = _surcharge(specified, p.snipeBps, s.isBuy);
            owedSpecified += sur;
            // casting is safe: fee + surcharge <= specified (tax + surcharge <= 9,900 bps of the gross).
            // forge-lint: disable-next-line(unsafe-typecast)
            p.specifiedCoreAmount = uint128(uint256(p.specifiedCoreAmount) - sur);
        }
        ArgusV6SwapHandshake.store(p);
    }

    // ================================================================ afterSwap
    /// @notice Verify the fill (R-HOOK-11), book the fee and surcharge by 6909 mint (R-HOOK-3) with the dividend
    ///         accrual (R-HOOK-6), set the initial reference after a Portal swap (R-HOOK-8), then the bond (R-HOOK-7).
    function afterSwap(address, PoolKey calldata, SwapParams calldata params, BalanceDelta delta, bytes calldata)
        external
        returns (bytes4, int128)
    {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        ArgusV6SwapHandshake.PendingSwap memory p = ArgusV6SwapHandshake.load();
        ArgusV6SwapHandshake.clear();

        (uint128 coreIn, uint128 coreOut) = _coreAmounts(delta, params.zeroForOne);
        ArgusV6SwapCases.Accounting memory a =
            ArgusV6SwapCases.complete(p, _magnitude(params.amountSpecified), coreIn, coreOut, p.checkFill);
        uint256 surcharge = p.snipeBps != 0 ? _surcharge(a.grossQuote, p.snipeBps, p.isBuy) : 0;
        if (a.fee != 0 || surcharge != 0) _book(a.fee, surcharge, p.isBuy, p.exactInput);

        if (p.portalSwap) {
            // R-HOOK-8 initial value: after each Portal swap the reference is the post-swap tick; the last write stands.
            (, int24 nowTick,,) = poolManager.getSlot0(PoolId.wrap(poolId));
            _cp.refTick = nowTick;
        }
        if (p.publicClass) _bondCheck();

        if (a.feeTakenBefore) return (IHooks.afterSwap.selector, 0);
        // casting is safe: fee + surcharge <= the gross quote, a uint128 below type(int128).max (`ArgusV6FeeMath`).
        // forge-lint: disable-next-line(unsafe-typecast)
        return (IHooks.afterSwap.selector, int128(int256(uint256(a.fee) + surcharge)));
    }

    // ================================================================ bond (R-MCAP-7)
    /// @inheritdoc IArgusV6TaxHook
    function refreshBond() external {
        Bond memory b = _bond;
        if (!b.bound) revert NotBound();
        if (b.bonded || b.usdQuote) return;
        int24 open = _openTick();
        uint256 interval = _refreshInterval(open, b.tickLive);
        if (block.number - b.tickBlock < interval) return;
        _refresh(b, interval);
    }

    /// @dev Public-class swaps only (R-HOOK-7). Nothing to do once bonded. A snipe-listed origin inside the surcharge
    ///      window is SURCHARGE-ONLY (`_prepare`) and never gets here; after the window it is public (v2.12 Q-C1).
    function _bondCheck() internal {
        Bond memory b = _bond;
        if (!b.bound || b.bonded) return;
        int24 open = _cp.openTick; // this block's (beforeSwap wrote the checkpoint)
        uint256 interval;
        bool due;
        if (!b.usdQuote) {
            interval = _refreshInterval(open, b.tickLive);
            due = block.number - b.tickBlock >= interval;
        }
        bool past = _atOrPast(open, b.tickLive);
        if (!due && !past) return;
        if (due) {
            int24 lvl;
            bool refreshed;
            (refreshed, lvl) = _refresh(b, interval);
            if (refreshed) past = _atOrPast(open, lvl);
        }
        if (!past) return;
        // The confirming read: the shared price, refreshed first if older than the near-bond interval (v2.6), with the
        // refresh's `interval - 1` maxAge (v2.13 Q-D9): a stored price is reused only while younger than 120 blocks.
        (bool ok, uint256 price) = b.usdQuote ? (true, 1e18) : _sharedBondPrice(BOND_REFRESH_NEAR_BLOCKS - 1);
        if (!ok) return;
        uint256 mcap = _mcapUsd(open, price, b.quoteDecimals);
        if (mcap < b.mcapUsd) return;
        _bond.bonded = true;
        emit Bonded(poolId, open, mcap, price);
    }

    /// @dev Reads the shared bond price (R-QR-7) and recomputes `bondTickLive`. A failed read writes nothing, so it
    ///      never resets the refresh interval (R-MCAP-7). `maxAge = interval - 1` (v2.12 Q-C3): a stored shared price
    ///      is reused only while it is younger than one interval, so the level never lags by more than one interval.
    function _refresh(Bond memory b, uint256 interval) internal returns (bool, int24) {
        (bool ok, uint256 price) = _sharedBondPrice(interval - 1);
        if (!ok) return (false, b.tickLive);
        int24 lvl = _bondTickFor(price, b.quoteDecimals, b.mcapUsd);
        _bond.tickLive = lvl;
        _bond.tickBlock = uint48(block.number);
        emit BondLevelUpdated(lvl, price);
        return (true, lvl);
    }

    /// @dev I-16: a bounded low-level call; a revert, bad data, `ok = false`, a zero price or too little gas all read as
    ///      "no price" and never revert the swap.
    function _sharedBondPrice(uint256 maxAge) internal returns (bool ok, uint256 price) {
        uint256 g = gasleft();
        if (g <= BOND_READ_RESERVE) return (false, 0);
        g -= BOND_READ_RESERVE;
        if (g > BOND_READ_GAS) g = BOND_READ_GAS;
        bytes memory data = abi.encodeCall(IArgusV6QuoteRegistry.bondPriceUsd, (quote, maxAge));
        address reg = address(quoteRegistry);
        bool success;
        uint256 p;
        uint256 flag;
        assembly ("memory-safe") {
            success := call(g, reg, 0, add(data, 0x20), mload(data), 0x00, 0x40)
            if and(success, eq(returndatasize(), 0x40)) {
                p := mload(0x00)
                flag := mload(0x20)
            }
        }
        if (!success || flag != 1 || p == 0) return (false, 0);
        return (true, p);
    }

    /// @dev The pool tick at which market cap = `mcapUsd` at `price` (USD per whole quote, 1e18). Computed as the tick
    ///      T of `quote per token` (raw) = mcapUsd * 10^dec / (1e27 * price), rounded DOWN, then `-T` when the quote is
    ///      token0. Both orientations err on the side of "at or past" by under one tick, so the comparison is a
    ///      pre-filter and the confirming read decides (R-MCAP-7: never falsely).
    function _bondTickFor(uint256 price, uint8 dec, uint256 mcapUsd) internal view returns (int24) {
        int24 t;
        if (price > type(uint256).max / TOKEN_SUPPLY) {
            t = TickMath.MIN_TICK;
        } else {
            uint256 ratioX128 = FullMath.mulDiv(mcapUsd * 10 ** dec, 1 << 128, TOKEN_SUPPLY * price);
            uint256 sq = Math.sqrt(ratioX128) << 32; // sqrt(ratio) in Q64.96; ratioX128 < 2^227, so sq < 2^146
            if (sq < TickMath.MIN_SQRT_PRICE) t = TickMath.MIN_TICK;
            // casting is safe: MIN_SQRT_PRICE <= sq < 2^146 < MAX_SQRT_PRICE.
            // forge-lint: disable-next-line(unsafe-typecast)
            else t = TickMath.getTickAtSqrtPrice(uint160(sq));
        }
        return quoteIsToken0 ? -t : t;
    }

    /// @dev Market cap in USD (1e18) at pool tick `tick`: 1B tokens x the token's price in whole quote (rounded down)
    ///      x the quote's USD price. Saturates instead of overflowing.
    function _mcapUsd(int24 tick, uint256 price, uint8 dec) internal view returns (uint256) {
        uint256 tokenPrice =
            ArgusV6PriceMath.usdPerWholeToken(TickMath.getSqrtPriceAtTick(tick), !quoteIsToken0, 18, dec);
        if (tokenPrice == 0) return 0;
        uint256 m = 1e9;
        if (price > type(uint256).max / m) return type(uint256).max;
        m *= price;
        if (m > type(uint256).max / tokenPrice) return type(uint256).max;
        return (tokenPrice * m) / 1e18;
    }

    function _atOrPast(int24 open, int24 level) internal view returns (bool) {
        return quoteIsToken0 ? open <= level : open >= level;
    }

    /// @dev ~120 blocks while the price is within 4x of the bond level (or past it), ~1,200 further away (R-MCAP-7).
    function _refreshInterval(int24 open, int24 level) internal view returns (uint256) {
        int256 distance = quoteIsToken0 ? int256(open) - level : int256(level) - open;
        return distance <= BOND_NEAR_TICKS ? BOND_REFRESH_NEAR_BLOCKS : BOND_REFRESH_FAR_BLOCKS;
    }

    // ================================================================ reference tick (R-HOOK-8)
    /// @dev The first swap of block `b`: compute `eff(b)` from the STORED `(refTick, tickBlock)` FIRST, then write
    ///      `(openTick, refTick = eff, tickBlock = b)` together (the write order the spec requires; the other order gives
    ///      `b - refBlock = 0` and freezes the reference). `internal virtual` so a test harness can measure its gas.
    function _checkpoint(bytes32 id) internal virtual {
        Checkpoint memory c = _cp;
        if (c.tickBlock == block.number) return;
        (, int24 open,,) = poolManager.getSlot0(PoolId.wrap(id));
        int24 eff = _clampRef(open, c.refTick, block.number - c.tickBlock);
        _cp = Checkpoint({openTick: open, refTick: eff, tickBlock: uint48(block.number), launchBlock: c.launchBlock});
    }

    /// @inheritdoc IArgusV6TaxHook
    function effectiveRefTick() external view returns (int24) {
        if (poolId == bytes32(0)) revert NotBound();
        Checkpoint memory c = _cp;
        if (c.tickBlock == block.number) return c.refTick;
        (, int24 open,,) = poolManager.getSlot0(PoolId.wrap(poolId));
        return _clampRef(open, c.refTick, block.number - c.tickBlock);
    }

    function _clampRef(int24 open, int24 ref, uint256 blocks) internal pure returns (int24) {
        if (blocks > MAX_REF_BLOCKS) blocks = MAX_REF_BLOCKS;
        // casting is safe: blocks <= 2^20.
        // forge-lint: disable-next-line(unsafe-typecast)
        int256 w = int256(ArgusV6Fees.MAX_STEP) * int256(blocks);
        int256 lo = int256(ref) - w;
        int256 hi = int256(ref) + w;
        // casting is safe: when `open` is outside [lo, hi], the bound it is clamped to lies between `open` and `ref`,
        // both valid ticks.
        // forge-lint: disable-next-line(unsafe-typecast)
        if (open < lo) return int24(lo);
        // forge-lint: disable-next-line(unsafe-typecast)
        if (open > hi) return int24(hi);
        return open;
    }

    // ================================================================ views
    /// @inheritdoc IArgusV6TaxHook
    function totalFeeBps() external view returns (uint16, uint16) {
        return (buyTaxBps, sellTaxBps);
    }

    /// @inheritdoc IArgusV6TaxHook
    function currentSurchargeBps(address origin, bool isBuy) external view returns (uint256) {
        uint256 s = _snipeTaxBps();
        if (s == 0) return 0;
        if (block.number > _cp.launchBlock && snipeListed[origin]) return 0;
        uint256 leg = isBuy ? buyTaxBps : sellTaxBps;
        return leg + s > MAX_RATE_BPS ? MAX_RATE_BPS - leg : s;
    }

    /// @inheritdoc IArgusV6TaxHook
    function bonded() external view returns (bool) {
        return _bond.bonded;
    }

    /// @notice The cached bond level (pool tick) and the block of its last successful refresh (R-MCAP-7).
    function bondTickLive() external view returns (int24 tick, uint256 refreshedAt) {
        return (_bond.tickLive, _bond.tickBlock);
    }

    /// @notice The R-HOOK-8 checkpoint: the block-opening tick, `refTick`, `tickBlock` (= refBlock), and the launch block.
    function checkpoint() external view returns (int24 openTick, int24 refTick, uint256 tickBlock, uint256 launchBlock) {
        Checkpoint memory c = _cp;
        return (c.openTick, c.refTick, c.tickBlock, c.launchBlock);
    }

    /// @notice The pool tick at which market cap = `BOND_MCAP_USD` at `quoteUsdPrice` (R-MCAP-7), for the Portal and
    ///         indexers. Requires `bindBond`.
    function bondTickForPrice(uint256 quoteUsdPrice) external view returns (int24) {
        Bond memory b = _bond;
        if (!b.bound) revert NotBound();
        return _bondTickFor(quoteUsdPrice, b.quoteDecimals, b.mcapUsd);
    }

    // ================================================================ internals
    /// @dev R-HOOK-4 / R-POR-7. FULL: escrow, lane executor, router, Portal+SEED. SURCHARGE-ONLY: Portal+OPENING (the
    ///      snipe list is applied by the caller, lazily). `hookData` counts only when `sender == portal`.
    function _class(address sender, bytes calldata hookData)
        internal
        view
        returns (bool full, bool surchargeOnly, bool portalSwap)
    {
        if (sender == escrow || sender == laneExecutor || sender == router) return (true, false, false);
        if (sender == portal) {
            portalSwap = true;
            if (hookData.length == 32) {
                // casting is safe: exactly 32 bytes, checked above.
                // forge-lint: disable-next-line(unsafe-typecast)
                bytes32 tag = bytes32(hookData);
                if (tag == SEED) full = true;
                else if (tag == OPENING) surchargeOnly = true;
            }
        }
    }

    /// @dev R-HOOK-3 / R-HOOK-6 / R-HOOK-9. The dividend slice is accrued only when it is non-zero (v2.11: never on a
    ///      zero or dust fee); `reclassified = min(reclassified, fee)` (HOOK-02/03/11). Two 6909 mints, no transfer.
    function _book(uint256 fee, uint256 surcharge, bool isBuy, bool exactInput) internal {
        uint256 reclassified;
        if (fee != 0) {
            uint256 slice = (fee * dividendShareBps) / BPS;
            if (slice != 0) {
                reclassified = IArgusV6Token(token).accrueQuoteReward(slice);
                if (reclassified > fee) reclassified = fee;
            }
        }
        uint256 toEscrow = fee - reclassified;
        uint256 toRouter = surcharge + reclassified;
        uint256 id = uint256(uint160(quote));
        if (toEscrow != 0) poolManager.mint(escrow, id, toEscrow);
        if (toRouter != 0) poolManager.mint(router, id, toRouter);
        emit FeeBooked(poolId, isBuy, exactInput, fee, toEscrow, toRouter, reclassified, surcharge);
    }

    /// @dev R-HOOK-2: `pips = legBps * 100`; nothing added.
    function _legPips(bool isBuy) internal view returns (uint24) {
        return uint24(isBuy ? buyTaxBps : sellTaxBps) * 100;
    }

    /// @dev R-HOOK-5: on the GROSS quote, capped so tax + surcharge <= 9,900 bps; floored (the trader keeps the dust).
    function _surcharge(uint256 gross, uint256 snipeBps, bool isBuy) internal view returns (uint256) {
        uint256 leg = isBuy ? buyTaxBps : sellTaxBps;
        if (leg + snipeBps > MAX_RATE_BPS) snipeBps = MAX_RATE_BPS - leg;
        return (gross * snipeBps) / BPS;
    }

    function _snipeTaxBps() internal view returns (uint256) {
        uint256 startedAt = launchedAt;
        if (startedAt == 0) return 0;
        uint256 elapsed = block.timestamp - startedAt;
        if (elapsed >= SNIPE_WINDOW) return 0;
        return SNIPE_START_BPS >> ((elapsed * SNIPE_SHIFTS) / SNIPE_WINDOW);
    }

    /// @dev `openTick(b)`: the recorded block-opening tick if a swap already ran this block, else the current tick.
    function _openTick() internal view returns (int24) {
        Checkpoint memory c = _cp;
        if (c.tickBlock == block.number) return c.openTick;
        (, int24 t,,) = poolManager.getSlot0(PoolId.wrap(poolId));
        return t;
    }

    function _magnitude(int256 amountSpecified) internal pure returns (uint128) {
        // casting is safe: both branches are non-negative (negating type(int256).min reverts in checked math).
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 mag = amountSpecified < 0 ? uint256(-amountSpecified) : uint256(amountSpecified);
        if (mag > uint256(uint128(type(int128).max))) revert AmountOverflow();
        // casting is safe: mag <= type(int128).max, checked above.
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint128(mag);
    }

    /// @dev The trader-facing input and output magnitudes of the pool's own delta (Portal 8's decode).
    function _coreAmounts(BalanceDelta delta, bool zeroForOne) internal pure returns (uint128 coreIn, uint128 coreOut) {
        (int128 inD, int128 outD) = zeroForOne ? (delta.amount0(), delta.amount1()) : (delta.amount1(), delta.amount0());
        // casting is safe: each branch negates or keeps a non-positive / non-negative int128.
        // forge-lint: disable-next-line(unsafe-typecast)
        coreIn = inD >= 0 ? 0 : uint128(uint256(-int256(inD)));
        // forge-lint: disable-next-line(unsafe-typecast)
        coreOut = outD <= 0 ? 0 : uint128(uint256(int256(outD)));
    }
}
