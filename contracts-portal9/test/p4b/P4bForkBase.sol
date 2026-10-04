// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test, Vm} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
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
import {ArgusV6LineControl} from "../../src/ArgusV6LineControl.sol";
import {ArgusV6QuoteRegistry} from "../../src/ArgusV6QuoteRegistry.sol";
import {ArgusV6LaneExecutor} from "../../src/ArgusV6LaneExecutor.sol";
import {ArgusV6AeroLiteTwapReader} from "../../src/readers/ArgusV6AeroLiteTwapReader.sol";
import {ArgusV6UniV4SpotReader} from "../../src/readers/ArgusV6UniV4SpotReader.sol";
import {ArgusV6PriceVenueKinds as Kinds} from "../../src/libraries/ArgusV6PriceVenueKinds.sol";
import {ArgusV6Fees} from "../../src/libraries/ArgusV6Fees.sol";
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
import {MockLockVault} from "../mocks/MockLockVault.sol";
import {MockTokenFactory, MockCreatorRegistry, MockIdentityClaims} from "../p1b/mocks/P1bMocks.sol";
import {ArcUsdc} from "../arc/ArcUsdcPrecompiles.sol";
import {SwapHelper} from "../p1c/P1cBase.sol";
import {ArcForkRpc} from "../arc/ArcForkRpc.sol";

/// @notice R10 (P4 part 2) Arc fork fixture, block 23,926,200 (the P1a/P1b/P1c/P4a pin): the REAL `ArgusV6TaxHook` and
///         the REAL `ArgusV6LaneExecutor` on Arc's REAL PoolManager `0x8366…0951` and PositionManager `0x6049…f82b`,
///         with the REAL P1a/P1b contracts (QuoteRegistry with Arc's EURC route, LineControl, FeeRouter, token, escrow,
///         locker). The test contract plays the Portal (P1d) and answers `launches(token)`; CreatorRegistry,
///         IdentityClaims and the lock vault are mocks. Quote = EURC (a real Arc token with a real price route) unless
///         a test says otherwise.
///         Adds to the P4a fork fixture: per-launch taxes and allocation, the token ORDERING chosen (the token is
///         redeployed until it sorts the wanted side of the quote), an attacker that trades with price limits (sell
///         back to the anchor), the own-position depth `Y`, snapshots for "exit now" PnL, and a per-crank check of
///         the bucket (charge ≤ level, the metered-spend bound I-12) and of the hook's reference (R-HOOK-8: at most
///         MAX_STEP per block).
///         Machine-readable lines start `P4B|` (the report's tables are built from them).
abstract contract P4bForkBase is Test {
    using StateLibrary for IPoolManager;

    uint256 constant FORK_BLOCK = 23_926_200;
    IPoolManager constant PM = IPoolManager(0x8366a39CC670B4001A1121B8F6A443A643e40951);
    IPositionManager constant POSM = IPositionManager(0x6049c9a0e26405C0985f9E3685C87d0aE917f82B);
    address constant USDC = 0x3600000000000000000000000000000000000000;
    address constant EURC = 0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1;
    address constant AERO_LITE_FACTORY = 0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03;
    address constant EURC_AERO = 0xbe080aC37ad1305DFCc9521F5e6F68CFDc41B7fa;
    address constant SAFE = address(0x5AFE);
    address constant BUYBACK = address(0xB0B0);
    address constant TEAM = address(0x7EA0);
    address constant DEAD = 0x000000000000000000000000000000000000dEaD;
    address constant TRADER = address(0x7AADE);
    address constant SELLER = address(0x5E11E);
    address constant EVE = address(0xEEE); // the attacker
    uint256 public constant BOND_MCAP_USD = 45_000e18; // the Portal's constant, read by the hook at bindBond
    uint256 constant START_MCAP_USD = 2_500e18;
    uint256 constant Q96 = 1 << 96;
    uint256 constant Q192 = 1 << 192;
    uint256 constant UNIT = 1e6; // bucket units per tick

    ArgusV6QuoteRegistry reg;
    ArgusV6FeeRouter router;
    ArgusV6LineControl lineControl;
    MockTokenFactory factory;
    MockCreatorRegistry creatorRegistry;
    MockIdentityClaims identity;
    MockLockVault vault;
    ArgusV6LaneExecutor ex;
    SwapHelper trader;
    uint256 n;
    mapping(address token => LaunchRecord) internal _records;

    struct L {
        ArgusV6TaxHook hook;
        ArgusV6Token token;
        ArgusV6Escrow escrow;
        ArgusV6Locker locker;
        address quote;
        uint8 dec;
        PoolKey key;
        bool q0; // quote is currency0
        int24 tickStart;
        uint256 positionId;
        int24 tl;
        int24 tu;
        uint256 priceUsd;
        uint16 buyBps;
        uint16 sellBps;
        uint256 cap; // CAP in 1e-6 tick units
    }

    struct Cfg {
        address quote;
        uint16 buyBps;
        uint16 sellBps;
        uint16[5] alloc; // creator, burn, dividends, liquidity, lock
        uint8 ordering; // 0: any, 1: quote = token0, 2: quote = token1
    }

    /// @dev The four tax settings R10 reports: 1/1, 2/2, 10/10 and 1/10 % (buy/sell).
    function _taxes() internal pure returns (uint16[2][4] memory t) {
        t = [[uint16(100), 100], [uint16(200), 200], [uint16(1_000), 1_000], [uint16(100), 1_000]];
    }

    function _cfg(uint16 b, uint16 s, uint8 ordering) internal pure returns (Cfg memory c) {
        c.quote = EURC;
        c.buyBps = b;
        c.sellBps = s;
        c.alloc = [uint16(2_000), 2_000, 2_000, 2_000, 2_000]; // the default allocation (five equal lanes)
        c.ordering = ordering;
    }

    function setUp() public virtual {
        vm.createSelectFork(ArcForkRpc.url(), FORK_BLOCK);
        assertEq(block.chainid, 5042);
        assertEq(vm.getBlockNumber(), FORK_BLOCK);
        ArcUsdc.install();
        reg = new ArgusV6QuoteRegistry(SAFE, address(0));
        ArgusV6AeroLiteTwapReader aero = new ArgusV6AeroLiteTwapReader();
        ArgusV6UniV4SpotReader v4r = new ArgusV6UniV4SpotReader();
        vm.startPrank(SAFE);
        reg.setPriceReader(Kinds.AERO_LITE_TWAP, address(aero));
        reg.setPriceReader(Kinds.UNI_V4_SPOT, address(v4r));
        reg.setPriceVenue(AERO_LITE_FACTORY, Kinds.AERO_LITE_TWAP, true);
        reg.setPriceVenue(address(PM), Kinds.UNI_V4_SPOT, true);
        reg.admitQuote(USDC, QuoteKind.TOKEN, true, 1e6, 0);
        reg.admitQuote(EURC, QuoteKind.TOKEN, false, 0.85e6, 0);
        PricePoolSpec[] memory specs = new PricePoolSpec[](2);
        specs[0].factory = AERO_LITE_FACTORY;
        specs[0].pool = EURC_AERO;
        specs[0].twapWindow = 600;
        specs[0].minLiquidity = 1;
        specs[1].factory = address(PM);
        specs[1].v4Key = PoolKey(Currency.wrap(USDC), Currency.wrap(EURC), 500, 10, IHooks(address(0)));
        specs[1].minLiquidity = 1;
        reg.setPricePools(EURC, specs, 25);
        vm.stopPrank();
        router = new ArgusV6FeeRouter(SAFE, PM, BUYBACK, TEAM);
        lineControl = new ArgusV6LineControl(SAFE, address(0));
        factory = new MockTokenFactory(address(this));
        creatorRegistry = new MockCreatorRegistry();
        identity = new MockIdentityClaims(PM);
        vault = new MockLockVault();
        ex = new ArgusV6LaneExecutor(PM, POSM, address(vault), address(this));
        ex.setPortal(address(this));
        trader = new SwapHelper(PM);
    }

    function launches(address token) external view returns (LaunchRecord memory) {
        return _records[token];
    }

    // ================================================================ the launch (the Portal's §5 steps, P1d stand-in)
    function _launch(Cfg memory c) internal returns (L memory l) {
        ++n;
        l.quote = c.quote;
        l.dec = reg.decimals(c.quote);
        (l.priceUsd,,) = reg.priceUsd(c.quote);
        l.buyBps = c.buyBps;
        l.sellBps = c.sellBps;
        // The ordering: redeploy until the token sorts on the wanted side of the quote (each try is a new address).
        for (uint256 i;; ++i) {
            require(i < 64, "ordering");
            l.token = factory.deploy("Attack", "ATK");
            bool q0 = c.quote < address(l.token);
            if (c.ordering == 0 || (c.ordering == 1) == q0) break;
        }
        l.escrow = new ArgusV6Escrow(address(this), PM);
        l.locker = new ArgusV6Locker(address(this), POSM, address(ex));
        TaxHookConfig memory hc = TaxHookConfig({
            poolManager: address(PM),
            portal: address(this),
            escrow: address(l.escrow),
            locker: address(l.locker),
            positionManager: address(POSM),
            router: address(router),
            laneExecutor: address(ex),
            quoteRegistry: address(reg),
            quote: c.quote,
            buyTaxBps: c.buyBps,
            sellTaxBps: c.sellBps
        });
        // casting is safe: test values are bounded by construction.
        // forge-lint: disable-next-line(unsafe-typecast)
        address at = address(uint160(0x6666000000000000000000000000000000000000) | (uint160(n) << 16) | uint160(0x28CC));
        deployCodeTo("ArgusV6TaxHook.sol:ArgusV6TaxHook", abi.encode(hc), at);
        l.hook = ArgusV6TaxHook(at);
        address[9] memory exl = [
            address(PM),
            address(POSM),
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
        b.quote = c.quote;
        b.router = address(router);
        b.laneExecutor = address(ex);
        b.creatorRegistry = address(creatorRegistry);
        b.identityClaims = address(identity);
        b.treasuryBps = 3_000;
        b.alloc = c.alloc;
        b.minCrankRaw = reg.minCrankRaw(c.quote);
        l.escrow.bind(b);
        creatorRegistry.setWallet(address(l.token), address(0xC0FFEE));
        l.hook.bindSnipeList(new address[](0));
        l.q0 = c.quote < address(l.token);
        l.key = PoolKey(
            Currency.wrap(l.q0 ? c.quote : address(l.token)),
            Currency.wrap(l.q0 ? address(l.token) : c.quote),
            LPFeeLibrary.DYNAMIC_FEE_FLAG,
            200,
            IHooks(address(l.hook))
        );
        l.tickStart = _startTick(l);
        PM.initialize(l.key, TickMath.getSqrtPriceAtTick(l.tickStart));
        _seed(l);
        l.locker.bindPosition(l.positionId, l.tl, l.tu);
        l.hook.bindBond(_tickForMcap(BOND_MCAP_USD, l.priceUsd, l.dec, l.q0));
        _portalSwap(l, -int256(10 ** l.dec / 100 + 1), l.hook.SEED(), DEAD);
        LaunchRecord memory r;
        r.hook = address(l.hook);
        r.escrow = address(l.escrow);
        r.locker = address(l.locker);
        r.quote = c.quote;
        r.poolId = keccak256(abi.encode(l.key));
        r.positionId = l.positionId;
        r.tickStart = l.tickStart;
        r.tokenIsToken0 = !l.q0;
        _records[address(l.token)] = r;
        l.cap = (ex.theta(c.buyBps, c.sellBps) * UNIT) / 2;
        _next(10); // past the 3-second surcharge window
    }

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
        l.token.transfer(address(POSM), 1e27);
        Currency tok = Currency.wrap(address(l.token));
        bytes memory actions =
            abi.encodePacked(uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE), uint8(Actions.SWEEP));
        bytes[] memory params = new bytes[](3);
        params[0] =
            abi.encode(l.key, l.tl, l.tu, liq, type(uint128).max, type(uint128).max, address(l.locker), bytes(""));
        params[1] = abi.encode(tok, ActionConstants.OPEN_DELTA, false);
        params[2] = abi.encode(tok, address(this));
        l.positionId = POSM.nextTokenId();
        POSM.modifyLiquidities(abi.encode(actions, params), vm.getBlockTimestamp());
    }

    function _tickForMcap(uint256 mcapUsd, uint256 priceUsd, uint8 dec, bool q0) internal pure returns (int24) {
        uint256 ratioX128 = FullMath.mulDiv(mcapUsd * 10 ** dec, 1 << 128, 1e27 * priceUsd);
        // forge-lint: disable-next-line(unsafe-typecast)
        int24 t = TickMath.getTickAtSqrtPrice(uint160(Math.sqrt(ratioX128) << 32));
        return q0 ? -t : t;
    }

    function _startTick(L memory l) internal pure returns (int24) {
        int24 t = _tickForMcap(START_MCAP_USD, l.priceUsd, l.dec, l.q0);
        // test arithmetic: the order is intended (it mirrors the Portal's snap to spacing 200).
        // forge-lint: disable-next-line(divide-before-multiply)
        int24 down = (t / 200) * 200;
        if (down > t) down -= 200;
        if (!l.q0) return down == t ? t : down + 200;
        return down;
    }

    function _portalSwap(L memory l, int256 amt, bytes32 tag, address to) internal {
        // forge-lint: disable-next-line(unsafe-typecast)
        _deal(l.quote, address(this), uint256(-amt) + 1e6);
        PM.unlock(abi.encode(l.key, _params(l, true, amt, 0), abi.encode(tag), to));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (PoolKey memory key, SwapParams memory params, bytes memory hookData, address to) =
            abi.decode(data, (PoolKey, SwapParams, bytes, address));
        BalanceDelta d = PM.swap(key, params, hookData);
        _settle(key.currency0, d.amount0(), to);
        _settle(key.currency1, d.amount1(), to);
        return "";
    }

    function _settle(Currency c, int128 amt, address to) internal {
        if (amt < 0) {
            PM.sync(c);
            // forge-lint: disable-next-line(erc20-unchecked-transfer, unsafe-typecast)
            IERC20(Currency.unwrap(c)).transfer(address(PM), uint256(uint128(-amt)));
            PM.settle();
        } else if (amt > 0) {
            // forge-lint: disable-next-line(unsafe-typecast)
            PM.take(c, to, uint256(uint128(amt)));
        }
    }

    // ================================================================ trading (public, taxed)
    function _deal(address quote, address who, uint256 amount) internal {
        if (quote == USDC) ArcUsdc.deal6(who, amount);
        else deal(quote, who, IERC20(quote).balanceOf(who) + amount);
    }

    /// @dev `limitUp` in buy-direction "up" units (0 = no limit).
    function _params(L memory l, bool isBuy, int256 amt, uint256 limitUp) internal pure returns (SwapParams memory p) {
        p.zeroForOne = isBuy == l.q0;
        p.amountSpecified = amt;
        if (limitUp == 0) {
            p.sqrtPriceLimitX96 = p.zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        } else {
            uint256 s = l.q0 ? Q192 / limitUp : limitUp;
            if (s <= TickMath.MIN_SQRT_PRICE) s = TickMath.MIN_SQRT_PRICE + 1;
            if (s >= TickMath.MAX_SQRT_PRICE) s = TickMath.MAX_SQRT_PRICE - 1;
            // forge-lint: disable-next-line(unsafe-typecast)
            p.sqrtPriceLimitX96 = uint160(s);
        }
    }

    /// @dev A public exact-input swap by `who`, stopped at `limitUp` (0 = none). Returns what it paid and got.
    function _swapL(L memory l, address who, bool isBuy, uint256 amountIn, uint256 limitUp)
        internal
        returns (uint256 paid, uint256 got)
    {
        if (amountIn == 0) return (0, 0);
        IERC20 qin = IERC20(isBuy ? l.quote : address(l.token));
        IERC20 qout = IERC20(isBuy ? address(l.token) : l.quote);
        uint256 in0 = qin.balanceOf(who);
        uint256 out0 = qout.balanceOf(who);
        vm.startPrank(who, who);
        IERC20(l.quote).approve(address(trader), type(uint256).max);
        l.token.approve(address(trader), type(uint256).max);
        // forge-lint: disable-next-line(unsafe-typecast)
        trader.swap(l.key, _params(l, isBuy, -int256(amountIn), limitUp), "", who, who);
        vm.stopPrank();
        paid = in0 - qin.balanceOf(who);
        got = qout.balanceOf(who) - out0;
    }

    function _buy(L memory l, address who, uint256 quoteIn) internal returns (uint256 tokens) {
        _deal(l.quote, who, quoteIn);
        (, tokens) = _swapL(l, who, true, quoteIn, 0);
    }

    /// @dev Sell every token `who` holds. A remainder worth under 0.01 quote is left (the hook refuses dust sells).
    function _sellAll(L memory l, address who) internal returns (uint256 quoteOut) {
        uint256 bal = l.token.balanceOf(who);
        uint256 u = _spotUp(l);
        if (FullMath.mulDiv(FullMath.mulDiv(bal, u, Q96), u, Q96) < 10 ** l.dec / 100) return 0;
        (, quoteOut) = _swapL(l, who, false, bal, 0);
    }

    /// @dev The attacker starts every attack flat: no quote, no launch tokens (they go to 0x…dEaD). PnL is then the
    ///      quote balance at the end minus what was dealt.
    function _flat(L memory l, address who) internal {
        deal(l.quote, who, 0);
        uint256 t = l.token.balanceOf(who);
        if (t != 0) {
            vm.prank(who);
            l.token.transfer(DEAD, t);
        }
    }

    /// @dev Sell `who`'s tokens until spot falls to `targetUp` (or the tokens run out). The hook refuses public partial
    ///      fills (R-HOOK-11), so a price limit cannot stop the sell: the attacker sizes it exactly, as a real one would,
    ///      from the pool's liquidity: tokens = L·2^96·(1/U' − 1/U) in buy-direction units (the sell tax is taken on the
    ///      quote side, so every token sold reaches the pool).
    function _sellTo(L memory l, address who, uint256 targetUp) internal returns (uint256 quoteOut) {
        uint256 u = _spotUp(l);
        if (u <= targetUp) return 0;
        uint256 liq = PM.getLiquidity(l.key.toId());
        // A sell worth under 0.01 quote is skipped: the hook refuses dust sells (`InvalidAmount`, R-HOOK-11).
        if (FullMath.mulDiv(liq, u - targetUp, Q96) < 10 ** l.dec / 100) return 0;
        uint256 amt = FullMath.mulDiv(liq, Q96, targetUp) - FullMath.mulDiv(liq, Q96, u);
        uint256 bal = l.token.balanceOf(who);
        (, quoteOut) = _swapL(l, who, false, amt < bal ? amt : bal, 0);
    }

    /// @dev Move spot about `ticks` up (buy) by a third party, over the own position (the gate keeps it the pool).
    function _pumpTicks(L memory l, address who, uint256 ticks) internal {
        _buy(l, who, _quoteToTicks(l, ticks));
    }

    /// @dev Move spot `ticks` down: a holder (`who`, who bought earlier) sells until spot is there. Asserts it got
    ///      within 2 ticks, so a dip is never silently smaller than asked.
    function _dumpTicks(L memory l, address who, uint256 ticks) internal {
        int256 t0 = _tickUp(l);
        // casting is safe: test balances, ticks and depths are far inside int256 / int24.
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 target = FullMath.mulDiv(_spotUp(l), Q96, TickMath.getSqrtPriceAtTick(int24(int256(ticks))));
        _sellTo(l, who, target);
        // casting is safe: test balances, ticks and depths are far inside int256 / int24.
        // forge-lint: disable-next-line(unsafe-typecast)
        assertLe(_tickUp(l), t0 - int256(ticks) + 2, "the dip was reached (the holder had enough tokens)");
    }

    /// @dev Quote that moves spot `ticks` up over the pool's liquidity (no tax).
    function _quoteToTicks(L memory l, uint256 ticks) internal view returns (uint256) {
        uint256 u = _spotUp(l);
        // casting is safe: test balances, ticks and depths are far inside int256 / int24.
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 u2 = FullMath.mulDiv(u, TickMath.getSqrtPriceAtTick(int24(int256(ticks))), Q96);
        return FullMath.mulDiv(PM.getLiquidity(l.key.toId()), u2 - u, Q96);
    }

    /// @dev Income for the lanes: a donation is income like any receipt (R-ESC-9); the escrow splits it by allocation.
    function _income(L memory l, uint256 amount) internal {
        _deal(l.quote, address(l.escrow), amount);
    }

    // ================================================================ reads (buy-direction "up" units)
    function _sqrtPool(L memory l) internal view returns (uint160 s) {
        (s,,,) = PM.getSlot0(l.key.toId());
    }

    function _spotUp(L memory l) internal view returns (uint256) {
        uint160 s = _sqrtPool(l);
        return l.q0 ? Q192 / s : s;
    }

    function _tick(L memory l) internal view returns (int24 t) {
        (, t,,) = PM.getSlot0(l.key.toId());
    }

    function _tickUp(L memory l) internal view returns (int256) {
        int24 t = _tick(l);
        return l.q0 ? -int256(t) : int256(t);
    }

    function _effUp(L memory l) internal view returns (int256) {
        int24 t = l.hook.effectiveRefTick();
        return l.q0 ? -int256(t) : int256(t);
    }

    /// @dev The own position's virtual quote depth at spot, `Y = L·U/2^96` (quote raw units).
    function _Y(L memory l) internal view returns (uint256) {
        return FullMath.mulDiv(POSM.getPositionLiquidity(l.positionId), _spotUp(l), Q96);
    }

    function _budgetBuy(L memory l) internal view returns (uint256) {
        return l.escrow.laneBudget(Lane.BURN) + l.escrow.laneBudget(Lane.LOCK);
    }

    function _budgetLiq(L memory l) internal view returns (uint256) {
        return l.escrow.laneBudget(Lane.LIQUIDITY);
    }

    function _next(uint256 blocks) internal {
        vm.roll(vm.getBlockNumber() + blocks);
        vm.warp(vm.getBlockTimestamp() + (blocks + 1) / 2); // ~0.508 s blocks
    }

    /// @dev Quiet blocks until the reference has accepted the price (it moves MAX_STEP ticks per block, R-HOOK-8).
    function _settleRef(L memory l) internal {
        for (uint256 i; i < 400 && l.hook.effectiveRefTick() != _tick(l); ++i) {
            _next(100);
        }
        assertEq(l.hook.effectiveRefTick(), _tick(l), "reference converged");
    }

    /// @dev A launch with real taxed trading behind it (so the pool has quote depth), the reference converged and
    ///      the bucket full. `buys` public buys of `each` quote units by TRADER.
    function _launchTraded(Cfg memory c, uint256 buys, uint256 each) internal returns (L memory l) {
        l = _launch(c);
        for (uint256 i; i < buys; ++i) {
            _buy(l, TRADER, each * 10 ** l.dec);
            _next(1);
        }
        _settleRef(l);
        _next(ArgusV6Fees.BUCKET_WINDOW);
    }

    // ================================================================ cranks, events and the per-crank checks
    struct CrankOut {
        bool buyRan;
        bool liqRan;
        uint8 buySkip; // 255 = no skip event
        uint8 liqSkip;
        uint256 chargeBuy;
        uint256 chargeLiq;
        uint256 spentBuy; // quote swapped by BUY (burn + lock)
        uint256 spentLiq; // quote swapped by LIQUIDITY (excludes the quote added as LP)
    }

    /// @dev Window accounting for the metered-spend bound (I-12 / §6.14 safety statement): Σ charges over any h blocks
    ///      ≤ CAP + CAP·h/1,200, checked from the first crank of the run.
    struct Meter {
        uint256 startBlock;
        uint256 charged;
        uint256 cranks;
        uint256 maxRefStep; // the largest |Δ effectiveRefTick| per block seen (R-HOOK-8)
        int256 lastEff;
        uint256 lastEffBlock;
    }

    function _meterStart(L memory l) internal view returns (Meter memory m) {
        m.startBlock = vm.getBlockNumber();
        m.lastEff = _effUp(l);
        m.lastEffBlock = vm.getBlockNumber();
    }

    /// @dev R-HOOK-8 under attack: the reference moves at most MAX_STEP per block, whatever the attacker does.
    function _meterRef(L memory l, Meter memory m) internal view {
        int256 e = _effUp(l);
        // casting is safe: test balances, ticks and depths are far inside int256 / int24.
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 d = e > m.lastEff ? uint256(e - m.lastEff) : uint256(m.lastEff - e);
        uint256 blocks = vm.getBlockNumber() - m.lastEffBlock;
        if (blocks != 0) {
            uint256 perBlock = Math.ceilDiv(d, blocks);
            if (perBlock > m.maxRefStep) m.maxRefStep = perBlock;
            assertLe(
                d, uint256(uint24(ArgusV6Fees.MAX_STEP)) * blocks, "R-HOOK-8: the reference moves <= MAX_STEP/block"
            );
        } else {
            assertEq(e, m.lastEff, "R-HOOK-8: the reference is fixed within a block");
        }
        m.lastEff = e;
        m.lastEffBlock = vm.getBlockNumber();
    }

    function _crankLogs(Vm.Log[] memory logs) internal view returns (CrankOut memory o) {
        o.buySkip = 255;
        o.liqSkip = 255;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(ex)) continue;
            bytes32 t0 = logs[i].topics[0];
            if (t0 == IArgusV6LaneExecutor.Cranked.selector) {
                (,, uint256 charge,) = abi.decode(logs[i].data, (int24, int24, uint256, uint256));
                if (uint256(logs[i].topics[2]) == uint256(CrankGroup.BUY)) {
                    o.buyRan = true;
                    o.chargeBuy = charge;
                } else {
                    o.liqRan = true;
                    o.chargeLiq = charge;
                }
            } else if (t0 == IArgusV6LaneExecutor.CrankSkipped.selector) {
                uint8 why = uint8(abi.decode(logs[i].data, (SkipReason)));
                if (uint256(logs[i].topics[2]) == uint256(CrankGroup.BUY)) o.buySkip = why;
                else o.liqSkip = why;
            } else if (t0 == IArgusV6LaneExecutor.Burned.selector || t0 == IArgusV6LaneExecutor.Locked.selector) {
                (uint256 q,) = abi.decode(logs[i].data, (uint256, uint256));
                o.spentBuy += q;
            } else if (t0 == IArgusV6LaneExecutor.LockDeferred.selector) {
                (uint256 q,,) = abi.decode(logs[i].data, (uint256, uint256, uint256));
                o.spentBuy += q;
            } else if (t0 == IArgusV6LaneExecutor.LiquidityAdded.selector) {
                (uint256 q,,,,) = abi.decode(logs[i].data, (uint256, uint256, uint256, uint256, uint128));
                o.spentLiq = q;
            }
        }
    }

    /// @dev One crank call (`which`: 0 = crank, 1 = crankBuy, 2 = crankLiquidity), with the bucket checks (v2.14, one
    ///      level per group): each group's charge ≤ its OWN level before it, the two `cap_g` sum to at most CAP, and
    ///      Σ charges (both groups) ≤ CAP + CAP·h/1,200 since the meter started (I-12).
    function _crankM(L memory l, Meter memory m, uint8 which) internal returns (CrankOut memory o) {
        _meterRef(l, m);
        (uint256 lvB, uint256 lvL, uint256 cB, uint256 cL) = ex.bucketLevelsNow(address(l.token));
        assertLe(cB + cL, l.cap, "sum of cap_g <= CAP");
        vm.recordLogs();
        if (which == 0) ex.crank(address(l.token));
        else if (which == 1) ex.crankBuy(address(l.token));
        else ex.crankLiquidity(address(l.token));
        o = _crankLogs(vm.getRecordedLogs());
        uint256 ch = o.chargeBuy + o.chargeLiq;
        assertLe(o.chargeBuy, lvB, "BUY charge <= BUY's own level");
        assertLe(o.chargeLiq, lvL, "LIQUIDITY charge <= LIQUIDITY's own level");
        m.charged += ch;
        if (o.buyRan) ++m.cranks;
        if (o.liqRan) ++m.cranks;
        uint256 h = vm.getBlockNumber() - m.startBlock;
        assertLe(m.charged, l.cap + (l.cap * h) / ArgusV6Fees.BUCKET_WINDOW, "I-12: metered spend <= CAP + CAP*h/1200");
        _meterRef(l, m);
    }

    // ================================================================ reporting
    /// @dev PnL in ppm of the own depth Y at the attack's start (signed).
    function _ppm(int256 pnl, uint256 y) internal pure returns (int256) {
        // casting is safe: test balances, ticks and depths are far inside int256 / int24.
        // forge-lint: disable-next-line(unsafe-typecast)
        return (pnl * 1e6) / int256(y);
    }

    function _taxTag(L memory l) internal pure returns (string memory) {
        return string.concat(vm.toString(uint256(l.buyBps) / 100), "/", vm.toString(uint256(l.sellBps) / 100));
    }

    function _ord(L memory l) internal pure returns (string memory) {
        return l.q0 ? "q0" : "q1";
    }

    function _log(string memory s) internal pure {
        console2.log(s);
    }
}
