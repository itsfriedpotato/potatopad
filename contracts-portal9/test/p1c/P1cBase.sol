// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {SwapParams, ModifyLiquidityParams} from "v4-core/types/PoolOperation.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {LPFeeLibrary} from "v4-core/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {LiquidityAmounts} from "v4-periphery/src/libraries/LiquidityAmounts.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {ArgusV6TaxHook} from "../../src/ArgusV6TaxHook.sol";
import {ArgusV6Token} from "../../src/ArgusV6Token.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {ArgusV6FeeRouter} from "../../src/ArgusV6FeeRouter.sol";
import {ArgusV6QuoteRegistry} from "../../src/ArgusV6QuoteRegistry.sol";
import {ArgusV6LineControl} from "../../src/ArgusV6LineControl.sol";
import {IArgusV6Token} from "../../src/interfaces/IArgusV6Token.sol";
import {EscrowBinding, TaxHookConfig, QuoteKind, PricePoolSpec} from "../../src/types/ArgusV6Types.sol";
import {MockERC20D} from "../p1a/mocks/MockTokens.sol";
import {MockKindReader, MockUniV3Pool} from "../p1a/mocks/PriceVenueMocks.sol";
import {MockVestingVault} from "../mocks/MockVestingVault.sol";
import {MockTokenFactory, MockCreatorRegistry, MockIdentityClaims} from "../p1b/mocks/P1bMocks.sol";

/// @notice A stateless swap router: any caller swaps for `payer` (who approved THIS address) and `recipient`.
///         Stateless so it can be etched onto an exempt address (escrow, router) to swap AS that sender (R-HOOK-4).
contract SwapHelper is IUnlockCallback {
    IPoolManager public immutable pm;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    function swap(PoolKey calldata key, SwapParams calldata params, bytes calldata hookData, address payer, address to)
        external
        returns (BalanceDelta delta)
    {
        return abi.decode(pm.unlock(abi.encode(key, params, hookData, payer, to)), (BalanceDelta));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(pm), "pm");
        (PoolKey memory key, SwapParams memory params, bytes memory hookData, address payer, address to) =
            abi.decode(data, (PoolKey, SwapParams, bytes, address, address));
        BalanceDelta d = pm.swap(key, params, hookData);
        _settle(key.currency0, d.amount0(), payer, to);
        _settle(key.currency1, d.amount1(), payer, to);
        return abi.encode(d);
    }

    function _settle(Currency c, int128 amt, address payer, address to) internal {
        if (amt < 0) {
            pm.sync(c);
            // forge-lint: disable-next-line(erc20-unchecked-transfer, unsafe-typecast)
            IERC20(Currency.unwrap(c)).transferFrom(payer, address(pm), uint256(uint128(-amt)));
            pm.settle();
        } else if (amt > 0) {
            // forge-lint: disable-next-line(unsafe-typecast)
            pm.take(c, to, uint256(uint128(amt)));
        }
    }
}

/// @notice Unit-test stand-in for the locker's position (the real `ArgusV6Locker` needs a PositionManager: fork tests).
///         It adds liquidity to the PoolManager DIRECTLY, so `sender == locker` (R-HOOK-12's first allow rule).
contract DirectLocker is IUnlockCallback {
    IPoolManager public immutable pm;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    function add(PoolKey calldata key, int24 tl, int24 tu, uint256 liquidity) external {
        pm.unlock(abi.encode(key, tl, tu, liquidity));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (PoolKey memory key, int24 tl, int24 tu, uint256 liquidity) = abi.decode(data, (PoolKey, int24, int24, uint256));
        // forge-lint: disable-next-line(unsafe-typecast)
        (BalanceDelta d,) = pm.modifyLiquidity(key, ModifyLiquidityParams(tl, tu, int256(liquidity), bytes32(0)), "");
        _pay(key.currency0, d.amount0());
        _pay(key.currency1, d.amount1());
        return "";
    }

    function _pay(Currency c, int128 amt) internal {
        if (amt >= 0) return;
        pm.sync(c);
        // forge-lint: disable-next-line(erc20-unchecked-transfer, unsafe-typecast)
        IERC20(Currency.unwrap(c)).transfer(address(pm), uint256(uint128(-amt)));
        pm.settle();
    }
}

/// @notice An outside LP: adds through the PoolManager directly (not the locker): refused by the gate (R-HOOK-12).
contract OutsideLp is IUnlockCallback {
    IPoolManager public immutable pm;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    function add(PoolKey calldata key, int24 tl, int24 tu) external {
        pm.unlock(abi.encode(key, tl, tu));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (PoolKey memory key, int24 tl, int24 tu) = abi.decode(data, (PoolKey, int24, int24));
        pm.modifyLiquidity(key, ModifyLiquidityParams(tl, tu, 1e12, bytes32(0)), "");
        return "";
    }
}

/// @notice Unit fixture for P1c: a fresh v4-core PoolManager, a real QuoteRegistry (USDC `isUsd`; other quotes priced
///         through a registered reader the test controls), the real FeeRouter, LineControl, token and escrow, and the
///         hook deployed at an address carrying exactly 0x28EC (R-HOOK-1; salt mining is P1d). The test contract plays
///         the Portal (P1d): it initialises the pool, seeds the whole supply single-sided through the locker stand-in,
///         binds the hook and makes the SEED / OPENING swaps. Later-phase contracts are mocks (v2.9 §12).
abstract contract P1cBase is Test, IUnlockCallback {
    using StateLibrary for IPoolManager;

    address constant SAFE = address(0x5AFE);
    address constant DEAD = 0x000000000000000000000000000000000000dEaD;
    address constant BUYBACK = address(0xB0B0);
    address constant TEAM = address(0x7EA0);
    address constant USDC = address(0x0000000000000000000000000000000000005000);
    // casting is safe: test values are bounded by construction.
    // forge-lint: disable-next-line(unsafe-typecast)
    bytes32 constant MOCK_TWAP = bytes32("MOCK_TWAP");
    uint256 constant START_MCAP_USD = 2_500e18;
    uint256 public constant BOND_MCAP_USD = 45_000e18; // read by the hook at bindBond (the Portal's constant, R-MCAP-1)
    uint160 constant MIN_P = TickMath.MIN_SQRT_PRICE + 1;
    uint160 constant MAX_P = TickMath.MAX_SQRT_PRICE - 1;

    PoolManager pm;
    ArgusV6QuoteRegistry reg;
    ArgusV6FeeRouter router;
    ArgusV6LineControl lineControl;
    MockKindReader reader;
    address readerFactory = address(0xFAC7);
    MockTokenFactory factory;
    MockCreatorRegistry creatorRegistry;
    MockIdentityClaims identity;
    MockVestingVault vault;
    SwapHelper trader; // the public's router
    SwapHelper executor; // the lane executor (FULL-exempt, R-HOOK-4; exempt from PartialFill, R-HOOK-11)
    uint256 launches;
    mapping(address quote => address) quotePool;
    /// @dev The artifact `_launch` deploys as the hook (a measurement harness can replace it).
    string hookArtifact = "ArgusV6TaxHook.sol:ArgusV6TaxHook";
    /// @dev When set, `_launch` reuses this already-admitted quote (a second launch on one quote, R-QR-7).
    address quoteOverride;

    struct L {
        ArgusV6TaxHook hook;
        ArgusV6Token token;
        ArgusV6Escrow escrow;
        DirectLocker locker;
        MockERC20D quote;
        PoolKey key;
        bool q0; // quote is currency0
        uint8 dec;
        int24 tickStart;
        int24 tickBond;
        uint256 priceUsd; // USD per whole quote, 1e18
    }

    struct Cfg {
        uint8 dec;
        bool quoteLow; // quote address below the token's -> quote = currency0
        uint16 buyBps;
        uint16 sellBps;
        bool usd;
        uint256 priceUsd;
        address[] snipe;
        bool seed;
        bool blocklist; // deploy the quote as a blocklistable token (6 decimals only)
        // R15b (HOOK-11): a per-test escrow split. Unset (`split == false`) keeps the default: treasuryBps 3,000 and
        // creator/burn/dividends/liquidity 20/40/20/20% (the four-lane default).
        bool split;
        uint16 treasuryBps;
        uint16[4] alloc; // creator, burn, dividends, liquidity
    }

    function setUp() public virtual {
        pm = new PoolManager(address(this));
        reg = new ArgusV6QuoteRegistry(SAFE, address(0));
        router = new ArgusV6FeeRouter(SAFE, IPoolManager(address(pm)), BUYBACK, TEAM);
        lineControl = new ArgusV6LineControl(SAFE, address(0));
        reader = new MockKindReader(MOCK_TWAP, false);
        factory = new MockTokenFactory(address(this));
        creatorRegistry = new MockCreatorRegistry();
        identity = new MockIdentityClaims(IPoolManager(address(pm)));
        vault = new MockVestingVault();
        trader = new SwapHelper(IPoolManager(address(pm)));
        executor = new SwapHelper(IPoolManager(address(pm)));
        deployCodeTo("MockTokens.sol:MockERC20D", abi.encode("USD Coin", "USDC", uint8(6)), USDC);
        vm.startPrank(SAFE);
        reg.setPriceReader(MOCK_TWAP, address(reader));
        reg.setPriceVenue(readerFactory, MOCK_TWAP, true);
        reg.admitQuote(USDC, QuoteKind.TOKEN, true, 1e6, 0);
        vm.stopPrank();
    }

    function _cfg(uint8 dec, bool quoteLow, uint16 b, uint16 s) internal pure returns (Cfg memory c) {
        c.dec = dec;
        c.quoteLow = quoteLow;
        c.buyBps = b;
        c.sellBps = s;
        c.priceUsd = 2e18; // $2 per whole quote
        c.seed = true;
    }

    // ================================================================ launch (the Portal's §5 steps, P1d stand-in)
    function _launch(Cfg memory c) internal returns (L memory l) {
        ++launches;
        l.dec = c.dec;
        l.priceUsd = c.usd ? 1e18 : c.priceUsd;
        l.token = factory.deploy("Launch", "LCH");
        // Quote placed below or above the token's address to fix the ordering.
        address qa = c.quoteLow
            // casting is safe: test values are bounded by construction.
            // forge-lint: disable-next-line(unsafe-typecast)
            ? address(uint160(0x1000_0000 + launches))
            // casting is safe: test values are bounded by construction.
            // forge-lint: disable-next-line(unsafe-typecast)
            : address(uint160(type(uint160).max - uint160(launches) * 0x100000));
        if (quoteOverride != address(0)) {
            qa = quoteOverride;
        } else {
            require(c.quoteLow ? qa < address(l.token) : qa > address(l.token), "ordering");
            if (c.blocklist) deployCodeTo("MockTokens.sol:MockBlocklistToken", "", qa);
            else deployCodeTo("MockTokens.sol:MockERC20D", abi.encode("Quote", "QT", c.dec), qa);
            _admit(qa, c.usd, l.priceUsd);
        }
        l.quote = MockERC20D(qa);

        l.escrow = new ArgusV6Escrow(address(this), IPoolManager(address(pm)));
        l.locker = new DirectLocker(IPoolManager(address(pm)));
        l.hook = _deployHook(l, c);

        // §5 step 6 / 7: exclusions, the token bind, the escrow bind, the snipe list.
        address[8] memory ex = [
            address(pm),
            address(l.escrow),
            address(l.locker),
            address(l.hook),
            address(executor),
            address(vault),
            address(router),
            address(identity)
        ];
        for (uint256 i; i < ex.length; ++i) {
            l.token.exclude(ex[i]);
        }
        l.token.bindHook(address(l.hook), address(l.escrow), address(l.locker), address(vault), address(lineControl));
        EscrowBinding memory b;
        b.token = address(l.token);
        b.quote = qa;
        b.router = address(router);
        b.laneExecutor = address(executor);
        b.creatorRegistry = address(creatorRegistry);
        b.identityClaims = address(identity);
        b.treasuryBps = c.split ? c.treasuryBps : 3_000;
        b.alloc = c.split ? c.alloc : [uint16(2_000), 4_000, 2_000, 2_000];
        b.minCrankRaw = 1;
        l.escrow.bind(b);
        creatorRegistry.setWallet(address(l.token), address(0xC0FFEE));
        l.hook.bindSnipeList(c.snipe);

        // §5 step 7b / 8: USD-anchored ticks, the pool, the whole supply single-sided into the locker.
        l.q0 = qa < address(l.token);
        l.key = PoolKey(
            Currency.wrap(l.q0 ? qa : address(l.token)),
            Currency.wrap(l.q0 ? address(l.token) : qa),
            LPFeeLibrary.DYNAMIC_FEE_FLAG,
            200,
            IHooks(address(l.hook))
        );
        l.tickStart = _startTick(START_MCAP_USD, l.priceUsd, c.dec, l.q0);
        l.tickBond = _tickForMcap(BOND_MCAP_USD, l.priceUsd, c.dec, l.q0);
        pm.initialize(l.key, TickMath.getSqrtPriceAtTick(l.tickStart));
        _seedSupply(l);
        // §5 step 10.
        l.hook.bindBond(l.tickBond);
        // §5 step 11: the seed buy (FULL-exempt), tokens to dEaD.
        if (c.seed) _portalSwap(l, true, -int256(10 ** c.dec / 100 + 1), l.hook.SEED(), DEAD);
    }

    function _deployHook(L memory l, Cfg memory c) internal returns (ArgusV6TaxHook) {
        TaxHookConfig memory hc = TaxHookConfig({
            poolManager: address(pm),
            portal: address(this),
            escrow: address(l.escrow),
            locker: address(l.locker),
            positionManager: address(0x9050),
            router: address(router),
            laneExecutor: address(executor),
            quoteRegistry: address(reg),
            quote: address(l.quote),
            buyTaxBps: c.buyBps,
            sellTaxBps: c.sellBps
        });
        address at = _hookAddr(launches);
        deployCodeTo(hookArtifact, abi.encode(hc), at);
        return ArgusV6TaxHook(at);
    }

    /// @dev An address whose low 14 bits are exactly 0x28EC (R-HOOK-1).
    function _hookAddr(uint256 n) internal pure returns (address) {
        // casting is safe: test values are bounded by construction.
        // forge-lint: disable-next-line(unsafe-typecast)
        return address(uint160(0x4444000000000000000000000000000000000000) | (uint160(n) << 16) | uint160(0x28EC));
    }

    function _admit(address q, bool usd, uint256 priceUsd) internal {
        vm.startPrank(SAFE);
        reg.admitQuote(q, QuoteKind.TOKEN, usd, 1, 0);
        vm.stopPrank();
        if (usd) return;
        MockUniV3Pool p = new MockUniV3Pool(USDC, q, 500);
        reader.setConfirmed(readerFactory, address(p), true);
        reader.setPrice(address(p), priceUsd);
        quotePool[q] = address(p);
        PricePoolSpec[] memory specs = new PricePoolSpec[](1);
        specs[0].factory = readerFactory;
        specs[0].pool = address(p);
        specs[0].twapWindow = 600;
        specs[0].minLiquidity = 1;
        vm.prank(SAFE);
        reg.setPricePools(q, specs, 0);
    }

    /// @dev Test control of a non-USD quote's registry price (the reader's set price for its one pool).
    function _setQuotePrice(L memory l, uint256 priceUsd) internal {
        reader.setPrice(quotePool[address(l.quote)], priceUsd);
    }

    /// @dev §5 step 8: the whole 1B supply, single-sided, from the start tick to the far end of the range.
    function _seedSupply(L memory l) internal {
        int24 tl;
        int24 tu;
        uint128 liq;
        uint160 sqrtStart = TickMath.getSqrtPriceAtTick(l.tickStart);
        if (!l.q0) {
            tl = l.tickStart; // token = currency0: above the price
            tu = TickMath.maxUsableTick(200);
            liq = LiquidityAmounts.getLiquidityForAmount0(sqrtStart, TickMath.getSqrtPriceAtTick(tu), 1e27);
        } else {
            tl = TickMath.minUsableTick(200);
            tu = l.tickStart; // token = currency1: below the price
            liq = LiquidityAmounts.getLiquidityForAmount1(TickMath.getSqrtPriceAtTick(tl), sqrtStart, 1e27);
        }
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        l.token.transfer(address(l.locker), 1e27);
        l.locker.add(l.key, tl, tu, liq);
    }

    // ================================================================ tick math helpers (Portal-side, P1d stand-ins)
    /// @dev The pool tick at which mcap = `mcapUsd` (exact, floor in the quote=token1 orientation).
    function _tickForMcap(uint256 mcapUsd, uint256 priceUsd, uint8 dec, bool q0) internal pure returns (int24) {
        uint256 ratioX128 = FullMath.mulDiv(mcapUsd * 10 ** dec, 1 << 128, 1e27 * priceUsd);
        // forge-lint: disable-next-line(unsafe-typecast)
        int24 t = TickMath.getTickAtSqrtPrice(uint160(Math.sqrt(ratioX128) << 32));
        return q0 ? -t : t;
    }

    /// @dev R-MCAP-2: the start tick, snapped to 200 so the launch never opens BELOW the USD start.
    function _startTick(uint256 mcapUsd, uint256 priceUsd, uint8 dec, bool q0) internal pure returns (int24) {
        int24 t = _tickForMcap(mcapUsd, priceUsd, dec, q0);
        // test arithmetic: the order is intended (it mirrors the code under test).
        // forge-lint: disable-next-line(divide-before-multiply)
        int24 down = (t / 200) * 200;
        if (down > t) down -= 200; // floor for negatives
        if (!q0) return down == t ? t : down + 200; // token price rises with the tick: round up
        return down; // quote = token0: token price rises as the tick falls: round down
    }

    // ================================================================ swaps
    /// @dev A Portal swap (sender == portal), quote paid by this contract (it holds the supply and mints quote).
    function _portalSwap(L memory l, bool isBuy, int256 amountSpecified, bytes32 tag, address to)
        internal
        returns (BalanceDelta)
    {
        l.quote.mint(address(this), 1e40);
        return abi.decode(
            pm.unlock(abi.encode(l.key, _params(l, isBuy, amountSpecified), abi.encode(tag), to)), (BalanceDelta)
        );
    }

    function unlockCallback(bytes calldata data) external virtual returns (bytes memory) {
        (PoolKey memory key, SwapParams memory params, bytes memory hookData, address to) =
            abi.decode(data, (PoolKey, SwapParams, bytes, address));
        BalanceDelta d = pm.swap(key, params, hookData);
        _settleSelf(key.currency0, d.amount0(), to);
        _settleSelf(key.currency1, d.amount1(), to);
        return abi.encode(d);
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
        p.zeroForOne = isBuy == l.q0; // a buy pays quote in
        p.amountSpecified = amountSpecified;
        p.sqrtPriceLimitX96 = p.zeroForOne ? MIN_P : MAX_P;
    }

    /// @dev A public swap by `who` (tx.origin = msg.sender = who) through `trader`.
    function _swap(L memory l, address who, bool isBuy, int256 amountSpecified) internal returns (BalanceDelta d) {
        return _swapVia(trader, l, who, isBuy, amountSpecified, "");
    }

    function _swapVia(SwapHelper via, L memory l, address who, bool isBuy, int256 amountSpecified, bytes memory hd)
        internal
        returns (BalanceDelta d)
    {
        l.quote.mint(who, 1e40);
        vm.startPrank(who, who);
        l.quote.approve(address(via), type(uint256).max);
        l.token.approve(address(via), type(uint256).max);
        d = via.swap(l.key, _params(l, isBuy, amountSpecified), hd, who, who);
        vm.stopPrank();
    }

    // ================================================================ reads
    function _claims(L memory l, address who) internal view returns (uint256) {
        return pm.balanceOf(who, uint256(uint160(address(l.quote))));
    }

    function _tick(L memory l) internal view returns (int24 t) {
        (, t,,) = IPoolManager(address(pm)).getSlot0(l.key.toId());
    }

    function _ceilDiv(uint256 a, uint256 b) internal pure returns (uint256) {
        return a == 0 ? 0 : (a - 1) / b + 1;
    }
}
