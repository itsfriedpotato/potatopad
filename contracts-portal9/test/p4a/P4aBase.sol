// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test, Vm} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {LPFeeLibrary} from "v4-core/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {Actions} from "v4-periphery/src/libraries/Actions.sol";
import {ActionConstants} from "v4-periphery/src/libraries/ActionConstants.sol";
import {LiquidityAmounts} from "v4-periphery/src/libraries/LiquidityAmounts.sol";
import {ArgusV6TaxHook} from "../../src/ArgusV6TaxHook.sol";
import {ArgusV6Token} from "../../src/ArgusV6Token.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {ArgusV6Locker} from "../../src/ArgusV6Locker.sol";
import {ArgusV6FeeRouter} from "../../src/ArgusV6FeeRouter.sol";
import {ArgusV6QuoteRegistry} from "../../src/ArgusV6QuoteRegistry.sol";
import {ArgusV6LineControl} from "../../src/ArgusV6LineControl.sol";
import {ArgusV6LaneExecutor} from "../../src/ArgusV6LaneExecutor.sol";
import {IArgusV6LaneExecutor} from "../../src/interfaces/IArgusV6LaneExecutor.sol";
import {
    EscrowBinding,
    TaxHookConfig,
    QuoteKind,
    PricePoolSpec,
    LaunchRecord,
    Lane,
    CrankGroup,
    SkipReason
} from "../../src/types/ArgusV6Types.sol";
import {MockERC20D} from "../p1a/mocks/MockTokens.sol";
import {MockKindReader, MockUniV3Pool} from "../p1a/mocks/PriceVenueMocks.sol";
import {MockLockVault} from "../mocks/MockLockVault.sol";
import {MockTokenFactory, MockCreatorRegistry, MockIdentityClaims} from "../p1b/mocks/P1bMocks.sol";
import {SwapHelper} from "../p1c/P1cBase.sol";
import {MockPositionManager} from "./mocks/MockPositionManager.sol";

/// @notice P4a unit fixture: the REAL P1a/P1b/P1c contracts (QuoteRegistry, LineControl, FeeRouter, token, escrow,
///         locker, hook) and the REAL `ArgusV6LaneExecutor`, on a fresh v4-core PoolManager. The test contract plays the
///         Portal (P1d stand-in, as in P1c): it initialises the pool, mints the whole supply single-sided to the locker
///         through the PositionManager stand-in (so `msgSender() == portal` passes the gate, R-HOOK-12), binds
///         everything, makes the SEED buy and answers `launches(token)` (R-EX-1 reads the position from it).
///         Mocks: the Portal (this contract), CreatorRegistry, IdentityClaims, the lock vault (`MockLockVault`, with
///         its fail modes) and the PositionManager (`MockPositionManager`; Arc's real one is in the fork test).
abstract contract P4aBase is Test, IUnlockCallback {
    using StateLibrary for IPoolManager;

    address constant SAFE = address(0x5AFE);
    address constant DEAD = 0x000000000000000000000000000000000000dEaD;
    address constant BUYBACK = address(0xB0B0);
    address constant TEAM = address(0x7EA0);
    address constant USDC = address(0x0000000000000000000000000000000000005000);
    address constant ALICE = address(0xA11CE);
    address constant BOB = address(0xB0B);
    // casting is safe: a short ASCII literal.
    // forge-lint: disable-next-line(unsafe-typecast)
    bytes32 constant MOCK_TWAP = bytes32("MOCK_TWAP");
    uint256 constant START_MCAP_USD = 2_500e18;
    uint256 public constant BOND_MCAP_USD = 45_000e18; // read by the hook at bindBond (the Portal's constant)
    uint160 constant MIN_P = TickMath.MIN_SQRT_PRICE + 1;
    uint160 constant MAX_P = TickMath.MAX_SQRT_PRICE - 1;
    uint256 constant UNIT = 1e6; // bucket units per tick

    PoolManager pm;
    MockPositionManager posm;
    ArgusV6QuoteRegistry reg;
    ArgusV6FeeRouter router;
    ArgusV6LineControl lineControl;
    MockKindReader reader;
    address readerFactory = address(0xFAC7);
    MockTokenFactory factory;
    MockCreatorRegistry creatorRegistry;
    MockIdentityClaims identity;
    MockLockVault vault;
    ArgusV6LaneExecutor ex;
    SwapHelper trader;
    uint256 nLaunches;
    mapping(address token => LaunchRecord) internal _records;

    struct L {
        ArgusV6TaxHook hook;
        ArgusV6Token token;
        ArgusV6Escrow escrow;
        ArgusV6Locker locker;
        MockERC20D quote;
        PoolKey key;
        bool q0; // quote is currency0
        uint8 dec;
        uint256 positionId;
        int24 tl;
        int24 tu;
        int24 tickStart;
        uint256 minCrank;
    }

    struct Cfg {
        uint8 dec;
        bool quoteLow; // quote address below the token's -> quote = currency0
        uint16 buyBps;
        uint16 sellBps;
        uint16[5] alloc; // creator, burn, dividends, liquidity, lock
        address escrowExecutor; // the lane executor the escrow binds (default: `ex`)
    }

    function setUp() public virtual {
        pm = new PoolManager(address(this));
        posm = new MockPositionManager(IPoolManager(address(pm)));
        reg = new ArgusV6QuoteRegistry(SAFE, address(0));
        router = new ArgusV6FeeRouter(SAFE, IPoolManager(address(pm)), BUYBACK, TEAM);
        lineControl = new ArgusV6LineControl(SAFE, address(0));
        reader = new MockKindReader(MOCK_TWAP, false);
        factory = new MockTokenFactory(address(this));
        creatorRegistry = new MockCreatorRegistry();
        identity = new MockIdentityClaims(IPoolManager(address(pm)));
        vault = new MockLockVault();
        trader = new SwapHelper(IPoolManager(address(pm)));
        ex = new ArgusV6LaneExecutor(
            IPoolManager(address(pm)), IPositionManager(address(posm)), address(vault), address(this)
        );
        ex.setPortal(address(this));
        deployCodeTo("MockTokens.sol:MockERC20D", abi.encode("USD Coin", "USDC", uint8(6)), USDC);
        vm.startPrank(SAFE);
        reg.setPriceReader(MOCK_TWAP, address(reader));
        reg.setPriceVenue(readerFactory, MOCK_TWAP, true);
        reg.admitQuote(USDC, QuoteKind.TOKEN, true, 1e6, 0);
        vm.stopPrank();
        vm.roll(1_000_000);
        vm.warp(1_800_000_000);
    }

    // ================================================================ the Portal stand-in (R-EX-1 reads this)
    function launches(address token) external view returns (LaunchRecord memory) {
        return _records[token];
    }

    function _setRecord(address token, LaunchRecord memory r) internal {
        _records[token] = r;
    }

    function _cfg(uint8 dec, bool quoteLow) internal pure returns (Cfg memory c) {
        c.dec = dec;
        c.quoteLow = quoteLow;
        c.buyBps = 100;
        c.sellBps = 100;
        c.alloc = [uint16(2_000), 2_000, 2_000, 2_000, 2_000];
    }

    function _cfgTax(uint8 dec, bool quoteLow, uint16 b, uint16 s, uint16[5] memory alloc)
        internal
        pure
        returns (Cfg memory c)
    {
        c = _cfg(dec, quoteLow);
        c.buyBps = b;
        c.sellBps = s;
        c.alloc = alloc;
    }

    // ================================================================ launch (§5 steps, P1d stand-in)
    function _launch(Cfg memory c) internal returns (L memory l) {
        ++nLaunches;
        l.dec = c.dec;
        l.token = factory.deploy("Launch", "LCH");
        address qa = c.quoteLow
            // casting is safe: test values are bounded by construction.
            // forge-lint: disable-next-line(unsafe-typecast)
            ? address(uint160(0x1000_0000 + nLaunches))
            // forge-lint: disable-next-line(unsafe-typecast)
            : address(uint160(type(uint160).max - uint160(nLaunches) * 0x100000));
        require(c.quoteLow ? qa < address(l.token) : qa > address(l.token), "ordering");
        deployCodeTo("MockTokens.sol:MockERC20D", abi.encode("Quote", "QT", c.dec), qa);
        l.quote = MockERC20D(qa);
        l.minCrank = 10 ** c.dec; // ~$1 at the fixture's $1 quote
        vm.startPrank(SAFE);
        reg.admitQuote(qa, QuoteKind.TOKEN, true, l.minCrank, 0); // priced at $1 (isUsd): no reader needed
        vm.stopPrank();

        l.escrow = new ArgusV6Escrow(address(this), IPoolManager(address(pm)));
        l.locker = new ArgusV6Locker(address(this), IPositionManager(address(posm)), address(ex));
        l.hook = _deployHook(l, c);

        address[9] memory exl = [
            address(pm),
            address(posm),
            address(l.escrow),
            address(l.locker),
            address(l.hook),
            address(ex),
            address(vault),
            address(router),
            address(identity)
        ];
        for (uint256 i; i < exl.length; ++i) {
            l.token.exclude(exl[i]);
        }
        l.token.bindHook(address(l.hook), address(l.escrow), address(l.locker), address(vault), address(lineControl));
        EscrowBinding memory b;
        b.token = address(l.token);
        b.quote = qa;
        b.router = address(router);
        b.laneExecutor = c.escrowExecutor == address(0) ? address(ex) : c.escrowExecutor;
        b.creatorRegistry = address(creatorRegistry);
        b.identityClaims = address(identity);
        b.treasuryBps = 3_000;
        b.alloc = c.alloc;
        b.minCrankRaw = l.minCrank;
        l.escrow.bind(b);
        creatorRegistry.setWallet(address(l.token), address(0xC0FFEE));
        l.hook.bindSnipeList(new address[](0));

        l.q0 = qa < address(l.token);
        l.key = PoolKey(
            Currency.wrap(l.q0 ? qa : address(l.token)),
            Currency.wrap(l.q0 ? address(l.token) : qa),
            LPFeeLibrary.DYNAMIC_FEE_FLAG,
            200,
            IHooks(address(l.hook))
        );
        l.tickStart = _startTick(START_MCAP_USD, 1e18, c.dec, l.q0);
        pm.initialize(l.key, TickMath.getSqrtPriceAtTick(l.tickStart));
        _seed(l);
        l.locker.bindPosition(l.positionId, l.tl, l.tu);
        l.hook.bindBond(_tickForMcap(BOND_MCAP_USD, 1e18, c.dec, l.q0));
        _portalSwap(l, -int256(10 ** c.dec / 100 + 1), l.hook.SEED(), DEAD);

        LaunchRecord memory r;
        r.hook = address(l.hook);
        r.escrow = address(l.escrow);
        r.locker = address(l.locker);
        r.quote = qa;
        r.poolId = keccak256(abi.encode(l.key));
        r.positionId = l.positionId;
        r.tickStart = l.tickStart;
        r.tokenIsToken0 = !l.q0;
        _records[address(l.token)] = r;
    }

    function _deployHook(L memory l, Cfg memory c) internal returns (ArgusV6TaxHook) {
        TaxHookConfig memory hc = TaxHookConfig({
            poolManager: address(pm),
            portal: address(this),
            escrow: address(l.escrow),
            locker: address(l.locker),
            positionManager: address(posm),
            router: address(router),
            laneExecutor: address(ex),
            quoteRegistry: address(reg),
            quote: address(l.quote),
            buyTaxBps: c.buyBps,
            sellTaxBps: c.sellBps
        });
        // An address whose low 14 bits are exactly 0x28CC (R-HOOK-1; salt mining is P1d).
        // casting is safe: test values are bounded by construction.
        // forge-lint: disable-next-line(unsafe-typecast)
        address at = address(uint160(0x4444000000000000000000000000000000000000) | (uint160(nLaunches) << 16) | 0x28CC);
        deployCodeTo("ArgusV6TaxHook.sol:ArgusV6TaxHook", abi.encode(hc), at);
        return ArgusV6TaxHook(at);
    }

    /// @dev §5 step 8: the whole supply single-sided to the locker through the PositionManager (msgSender = portal).
    function _seed(L memory l) internal {
        uint160 s0 = TickMath.getSqrtPriceAtTick(l.tickStart);
        uint256 liq;
        if (!l.q0) {
            (l.tl, l.tu) = (l.tickStart, TickMath.maxUsableTick(200));
            liq = LiquidityAmounts.getLiquidityForAmount0(s0, TickMath.getSqrtPriceAtTick(l.tu), 1e27);
        } else {
            (l.tl, l.tu) = (TickMath.minUsableTick(200), l.tickStart);
            liq = LiquidityAmounts.getLiquidityForAmount1(TickMath.getSqrtPriceAtTick(l.tl), s0, 1e27);
        }
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        l.token.transfer(address(posm), 1e27);
        Currency tok = Currency.wrap(address(l.token));
        bytes memory actions =
            abi.encodePacked(uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE), uint8(Actions.SWEEP));
        bytes[] memory params = new bytes[](3);
        params[0] =
            abi.encode(l.key, l.tl, l.tu, liq, type(uint128).max, type(uint128).max, address(l.locker), bytes(""));
        params[1] = abi.encode(tok, ActionConstants.OPEN_DELTA, false);
        params[2] = abi.encode(tok, address(this));
        l.positionId = posm.nextTokenId();
        posm.modifyLiquidities(abi.encode(actions, params), vm.getBlockTimestamp());
    }

    function _tickForMcap(uint256 mcapUsd, uint256 priceUsd, uint8 dec, bool q0) internal pure returns (int24) {
        uint256 ratioX128 = FullMath.mulDiv(mcapUsd * 10 ** dec, 1 << 128, 1e27 * priceUsd);
        // forge-lint: disable-next-line(unsafe-typecast)
        int24 t = TickMath.getTickAtSqrtPrice(uint160(Math.sqrt(ratioX128) << 32));
        return q0 ? -t : t;
    }

    function _startTick(uint256 mcapUsd, uint256 priceUsd, uint8 dec, bool q0) internal pure returns (int24) {
        int24 t = _tickForMcap(mcapUsd, priceUsd, dec, q0);
        // test arithmetic: the order is intended (it mirrors the Portal's snap to spacing 200).
        // forge-lint: disable-next-line(divide-before-multiply)
        int24 down = (t / 200) * 200;
        if (down > t) down -= 200;
        if (!q0) return down == t ? t : down + 200;
        return down;
    }

    // ================================================================ swaps
    function _portalSwap(L memory l, int256 amountSpecified, bytes32 tag, address to) internal {
        l.quote.mint(address(this), 1e40);
        pm.unlock(abi.encode(l.key, _params(l, true, amountSpecified), abi.encode(tag), to));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (PoolKey memory key, SwapParams memory params, bytes memory hookData, address to) =
            abi.decode(data, (PoolKey, SwapParams, bytes, address));
        BalanceDelta d = pm.swap(key, params, hookData);
        _settleSelf(key.currency0, d.amount0(), to);
        _settleSelf(key.currency1, d.amount1(), to);
        return "";
    }

    function _settleSelf(Currency c, int128 amt, address to) internal {
        if (amt < 0) {
            pm.sync(c);
            // forge-lint: disable-next-line(erc20-unchecked-transfer, unsafe-typecast)
            IERC20(Currency.unwrap(c)).transfer(address(pm), uint256(uint128(-amt)));
            pm.settle();
        } else if (amt > 0) {
            // forge-lint: disable-next-line(unsafe-typecast)
            pm.take(c, to, uint256(uint128(amt)));
        }
    }

    function _params(L memory l, bool isBuy, int256 amountSpecified) internal pure returns (SwapParams memory p) {
        p.zeroForOne = isBuy == l.q0;
        p.amountSpecified = amountSpecified;
        p.sqrtPriceLimitX96 = p.zeroForOne ? MIN_P : MAX_P;
    }

    /// @dev A public exact-input swap by `who` of `amountIn` (quote on a buy, tokens on a sell).
    function _swap(L memory l, address who, bool isBuy, uint256 amountIn) internal {
        l.quote.mint(who, 1e40);
        vm.startPrank(who, who);
        l.quote.approve(address(trader), type(uint256).max);
        l.token.approve(address(trader), type(uint256).max);
        // casting is safe: test amounts are far below 2^255.
        // forge-lint: disable-next-line(unsafe-typecast)
        trader.swap(l.key, _params(l, isBuy, -int256(amountIn)), "", who, who);
        vm.stopPrank();
    }

    /// @dev A public buy sized to move the pool about `ticksUp` in the buy direction (the tax shaves ~1%).
    function _pumpTicks(L memory l, address who, int24 ticksUp) internal {
        _swap(l, who, true, _quoteForTicks(l, ticksUp));
    }

    /// @dev Quote that moves the pool `ticks` up over the whole pool liquidity (own position only, by the gate).
    function _quoteForTicks(L memory l, int24 ticks) internal view returns (uint256) {
        (uint160 s,,,) = IPoolManager(address(pm)).getSlot0(l.key.toId());
        uint128 liq = IPoolManager(address(pm)).getLiquidity(l.key.toId());
        uint256 u = l.q0 ? (uint256(1) << 192) / s : uint256(s);
        uint256 u2 = FullMath.mulDiv(u, TickMath.getSqrtPriceAtTick(ticks), 1 << 96);
        return FullMath.mulDiv(liq, u2 - u, 1 << 96);
    }

    /// @dev Donate quote to the escrow: income split across the lanes like any receipt (R-ESC-9).
    function _fund(L memory l, uint256 amount) internal {
        l.quote.mint(address(l.escrow), amount);
    }

    function _next(uint256 blocks) internal {
        vm.roll(vm.getBlockNumber() + blocks);
        vm.warp(vm.getBlockTimestamp() + (blocks + 1) / 2);
    }

    // ================================================================ reads
    function _tick(L memory l) internal view returns (int24 t) {
        (, t,,) = IPoolManager(address(pm)).getSlot0(l.key.toId());
    }

    function _sqrtPool(L memory l) internal view returns (uint160 s) {
        (s,,,) = IPoolManager(address(pm)).getSlot0(l.key.toId());
    }

    function _up(L memory l, uint160 s) internal pure returns (uint256) {
        return l.q0 ? (uint256(1) << 192) / s : uint256(s);
    }

    function _budget(L memory l, Lane lane) internal view returns (uint256) {
        return l.escrow.laneBudget(lane);
    }

    /// @dev Slot 2 as stored (v2.14, P4b F-1: one level per group).
    function _bucketTuple(L memory l)
        internal
        view
        returns (uint256 lvBuy, uint256 lvLiq, uint256 blk, uint256 cap, uint256 pend)
    {
        (uint32 a, uint32 a2, uint32 b, uint64 c, uint96 d) = ex.bucketState(address(l.token));
        return (a, a2, b, c, d);
    }

    /// @dev Both group levels now and their `cap_g` (current budgets), as a single-group crank would see them.
    function _levels(L memory l) internal view returns (uint256 lvBuy, uint256 lvLiq, uint256 capBuy, uint256 capLiq) {
        return ex.bucketLevelsNow(address(l.token));
    }

    function _stateTuple(L memory l) internal view returns (uint256 a, uint256 ab, uint256 lb, uint256 ll) {
        (uint160 x, uint32 y, uint32 z, uint32 w) = ex.launchState(address(l.token));
        return (x, y, z, w);
    }

    /// @dev Overwrite a launch's bucket slot (slot 2 mapping) - a test-only way to pin the levels. Layout (v2.14):
    ///      levelBuy bits 0-31, levelLiq 32-63, bucketBlock 64-95, cap 96-159, lockPending 160-255 (cleared).
    function _storeBucket(L memory l, uint256 levelBuy, uint256 levelLiq, uint256 blk, uint256 cap) internal {
        require(levelBuy < 1 << 32 && levelLiq < 1 << 32, "u32 levels");
        bytes32 slot = keccak256(abi.encode(address(l.token), uint256(2)));
        vm.store(address(ex), slot, bytes32(levelBuy | (levelLiq << 32) | (blk << 64) | (cap << 96)));
    }

    // ================================================================ event helpers
    struct CrankLog {
        bool cranked;
        bool skipped;
        SkipReason reason;
        int24 refTick;
        int24 anchorTickUp;
        uint256 charge;
        uint256 levelAfter;
        bool burned;
        uint256 burnQuote;
        uint256 burnTokens;
        bool locked;
        uint256 lockQuote;
        uint256 lockTokens;
        bool deferred;
        bool liqAdded;
        uint256 liqQuoteSwapped;
        uint256 liqTokensBought;
        uint256 liqQuoteAdded;
        uint256 liqTokensAdded;
        uint128 liqAdded_;
    }

    /// @dev Parse the executor's events for `group` from recorded logs.
    function _parse(Vm.Log[] memory logs, CrankGroup g) internal view returns (CrankLog memory r) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(ex)) continue;
            bytes32 t0 = logs[i].topics[0];
            if (t0 == IArgusV6LaneExecutor.Cranked.selector && uint256(logs[i].topics[2]) == uint256(g)) {
                r.cranked = true;
                (r.refTick, r.anchorTickUp, r.charge, r.levelAfter) =
                    abi.decode(logs[i].data, (int24, int24, uint256, uint256));
            } else if (t0 == IArgusV6LaneExecutor.CrankSkipped.selector && uint256(logs[i].topics[2]) == uint256(g)) {
                r.skipped = true;
                r.reason = abi.decode(logs[i].data, (SkipReason));
            } else if (g == CrankGroup.BUY && t0 == IArgusV6LaneExecutor.Burned.selector) {
                r.burned = true;
                (r.burnQuote, r.burnTokens) = abi.decode(logs[i].data, (uint256, uint256));
            } else if (g == CrankGroup.BUY && t0 == IArgusV6LaneExecutor.Locked.selector) {
                r.locked = true;
                (r.lockQuote, r.lockTokens,) = abi.decode(logs[i].data, (uint256, uint256, address));
            } else if (g == CrankGroup.BUY && t0 == IArgusV6LaneExecutor.LockDeferred.selector) {
                r.deferred = true;
            } else if (g == CrankGroup.LIQUIDITY && t0 == IArgusV6LaneExecutor.LiquidityAdded.selector) {
                r.liqAdded = true;
                (r.liqQuoteSwapped, r.liqTokensBought, r.liqQuoteAdded, r.liqTokensAdded, r.liqAdded_) =
                    abi.decode(logs[i].data, (uint256, uint256, uint256, uint256, uint128));
            }
        }
    }

    function _crankBuy(L memory l) internal returns (CrankLog memory) {
        vm.recordLogs();
        ex.crankBuy(address(l.token));
        return _parse(vm.getRecordedLogs(), CrankGroup.BUY);
    }

    function _crankLiq(L memory l) internal returns (CrankLog memory) {
        vm.recordLogs();
        ex.crankLiquidity(address(l.token));
        return _parse(vm.getRecordedLogs(), CrankGroup.LIQUIDITY);
    }
}
