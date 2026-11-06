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
import {ArgusV6TaxHook} from "../../../src/ArgusV6TaxHook.sol";
import {ArgusV6Token} from "../../../src/ArgusV6Token.sol";
import {ArgusV6Escrow} from "../../../src/ArgusV6Escrow.sol";
import {ArgusV6Locker} from "../../../src/ArgusV6Locker.sol";
import {ArgusV6FeeRouter} from "../../../src/ArgusV6FeeRouter.sol";
import {ArgusV6LineControl} from "../../../src/ArgusV6LineControl.sol";
import {ArgusV6QuoteRegistry} from "../../../src/ArgusV6QuoteRegistry.sol";
import {ArgusV6LaneExecutor} from "../../../src/ArgusV6LaneExecutor.sol";
import {ArgusV6AeroLiteTwapReader} from "../../../src/readers/ArgusV6AeroLiteTwapReader.sol";
import {ArgusV6UniV4SpotReader} from "../../../src/readers/ArgusV6UniV4SpotReader.sol";
import {ArgusV6PriceVenueKinds as Kinds} from "../../../src/libraries/ArgusV6PriceVenueKinds.sol";
import {ArgusV6Fees} from "../../../src/libraries/ArgusV6Fees.sol";
import {IArgusV6LaneExecutor} from "../../../src/interfaces/IArgusV6LaneExecutor.sol";
import {
    EscrowBinding,
    TaxHookConfig,
    QuoteKind,
    PricePoolSpec,
    LaunchRecord,
    Lane,
    CrankGroup,
    SkipReason
} from "../../../src/types/ArgusV6Types.sol";
import {MockLockVault} from "../../mocks/MockLockVault.sol";
import {MockTokenFactory, MockCreatorRegistry, MockIdentityClaims} from "../../p1b/mocks/P1bMocks.sol";
import {ArcUsdc} from "../../arc/ArcUsdcPrecompiles.sol";
import {SwapHelper} from "../../p1c/P1cBase.sol";
import {ArcForkRpc} from "../../arc/ArcForkRpc.sol";

/// @notice Arc mainnet fork, block 23,926,200 (the P1a/P1b/P1c pin): the REAL `ArgusV6LaneExecutor` cranking launches
///         wired from the real P1a/P1b/P1c contracts (token, escrow, locker, hook, QuoteRegistry with Arc's EURC route,
///         LineControl, FeeRouter) on Arc's REAL PoolManager `0x8366…0951` and PositionManager `0x6049…f82b`. The test
///         contract plays the Portal (P1d) and answers `launches(token)`; CreatorRegistry / IdentityClaims / the lock
///         vault are mocks. USDC runs through the P1b Arc precompile mocks, so USDC-path gas is not Arc's; read gas off
///         the EURC runs. Lane budgets come from real taxed trades (fees as 6909 claims, so every draw redeems through
///         the escrow's own unlock before the executor opens its own, R-EX-3).
contract ArgusV6P4aForkTest is Test {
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
    address constant ALICE = address(0xA11CE);
    address constant BOB = address(0xB0B);
    uint256 public constant BOND_MCAP_USD = 45_000e18; // the Portal's constant, read by the hook at bindBond
    uint256 constant START_MCAP_USD = 2_500e18;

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
        bool q0;
        int24 tickStart;
        uint256 positionId;
        int24 tl;
        int24 tu;
        uint256 priceUsd;
    }

    function setUp() public {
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
        reg.setPricePools(EURC, specs, 25); // the R-QR-4 route (Aero Lite TWAP + v4 cross-check, 0.25% band)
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

    /// @dev The Portal stand-in's `launches(token)` (R-EX-1 reads the position from it).
    function launches(address token) external view returns (LaunchRecord memory) {
        return _records[token];
    }

    // ================================================================ the launch (the Portal's §5 steps, P1d stand-in)
    function _launch(address quote, uint16 buyBps, uint16 sellBps) internal returns (L memory l) {
        ++n;
        l.quote = quote;
        l.dec = reg.decimals(quote);
        (l.priceUsd,,) = reg.priceUsd(quote);
        l.token = factory.deploy("Fork", "FRK");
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
            quote: quote,
            buyTaxBps: buyBps,
            sellTaxBps: sellBps
        });
        // casting is safe: test values are bounded by construction.
        // forge-lint: disable-next-line(unsafe-typecast)
        address at = address(uint160(0x5555000000000000000000000000000000000000) | (uint160(n) << 16) | uint160(0x28EC));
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
        b.quote = quote;
        b.router = address(router);
        b.laneExecutor = address(ex);
        b.creatorRegistry = address(creatorRegistry);
        b.identityClaims = address(identity);
        b.treasuryBps = 3_000;
        b.alloc = [uint16(2_000), 2_000, 2_000, 2_000, 2_000];
        b.minCrankRaw = reg.minCrankRaw(quote);
        l.escrow.bind(b);
        creatorRegistry.setWallet(address(l.token), address(0xC0FFEE));
        l.hook.bindSnipeList(new address[](0));
        l.q0 = quote < address(l.token);
        l.key = PoolKey(
            Currency.wrap(l.q0 ? quote : address(l.token)),
            Currency.wrap(l.q0 ? address(l.token) : quote),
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
        r.quote = quote;
        r.poolId = keccak256(abi.encode(l.key));
        r.positionId = l.positionId;
        r.tickStart = l.tickStart;
        r.tokenIsToken0 = !l.q0;
        _records[address(l.token)] = r;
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

    // ================================================================ swaps
    function _fund(address quote, address who, uint256 amount) internal {
        if (quote == USDC) ArcUsdc.deal6(who, amount);
        else deal(quote, who, IERC20(quote).balanceOf(who) + amount);
    }

    function _params(L memory l, bool isBuy, int256 amt) internal pure returns (SwapParams memory p) {
        p.zeroForOne = isBuy == l.q0;
        p.amountSpecified = amt;
        p.sqrtPriceLimitX96 = p.zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
    }

    /// @dev A public exact-input swap.
    function _swap(L memory l, address who, bool isBuy, uint256 amountIn) internal {
        if (isBuy) _fund(l.quote, who, amountIn);
        vm.startPrank(who, who);
        IERC20(l.quote).approve(address(trader), type(uint256).max);
        l.token.approve(address(trader), type(uint256).max);
        // forge-lint: disable-next-line(unsafe-typecast)
        trader.swap(l.key, _params(l, isBuy, -int256(amountIn)), "", who, who);
        vm.stopPrank();
    }

    function _portalSwap(L memory l, int256 amt, bytes32 tag, address to) internal {
        // forge-lint: disable-next-line(unsafe-typecast)
        _fund(l.quote, address(this), uint256(-amt) + 1e6);
        PM.unlock(abi.encode(l.key, _params(l, true, amt), abi.encode(tag), to));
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

    function _next(uint256 blocks) internal {
        vm.roll(vm.getBlockNumber() + blocks);
        vm.warp(vm.getBlockTimestamp() + (blocks + 1) / 2); // ~0.508 s blocks
    }

    /// @dev Real taxed trading: buys (fees as 6909 claims to the escrow), then the reference catches up.
    function _trade(L memory l, uint256 buys, uint256 each) internal {
        _next(10); // past the surcharge window
        for (uint256 i; i < buys; ++i) {
            _swap(l, ALICE, true, each);
            _next(1);
        }
        _swap(l, BOB, true, each);
        _settleRef(l);
    }

    /// @dev Quiet blocks until the reference has accepted the price (it moves MAX_STEP ticks per block, R-HOOK-8).
    function _settleRef(L memory l) internal {
        for (uint256 i; i < 200 && l.hook.effectiveRefTick() != _tick(l); ++i) {
            _next(250);
        }
        assertEq(l.hook.effectiveRefTick(), _tick(l), "reference converged");
        console2.log("  reference converged at block", vm.getBlockNumber());
    }

    function _tick(L memory l) internal view returns (int24 t) {
        (, t,,) = PM.getSlot0(l.key.toId());
    }

    function _swapsBy(Vm.Log[] memory logs, address sender) internal pure returns (uint256 k) {
        for (uint256 i; i < logs.length; ++i) {
            if (
                logs[i].emitter == address(PM) && logs[i].topics[0] == IPoolManager.Swap.selector
                    && logs[i].topics[2] == bytes32(uint256(uint160(sender)))
            ) ++k;
        }
    }

    function _has(Vm.Log[] memory logs, bytes32 topic, CrankGroup g) internal view returns (bool, bytes memory) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(ex) || logs[i].topics[0] != topic) continue;
            if (topic == IArgusV6LaneExecutor.Cranked.selector || topic == IArgusV6LaneExecutor.CrankSkipped.selector) {
                if (uint256(logs[i].topics[2]) != uint256(g)) continue;
            }
            return (true, logs[i].data);
        }
        return (false, "");
    }

    function _logSkip(Vm.Log[] memory logs, CrankGroup g) internal view {
        (bool skipped, bytes memory d) = _has(logs, IArgusV6LaneExecutor.CrankSkipped.selector, g);
        if (skipped) console2.log("  skipped, reason", uint256(abi.decode(d, (SkipReason))));
    }

    // ================================================================ BUY: burn + lock in one swap
    /// @notice R-EX-0, R-EX-1, R-EX-3, R-EX-5 on Arc: one swap buys for both lanes; the burn share goes to dEaD and the
    ///         lock share to the vault; the escrow's 6909 claims are redeemed by the draw (outside the executor's
    ///         unlock); gas per BUY crank logged.
    function test_fork_buyCrankBurnAndLockOneSwap_EURC() public {
        _buyCrank(EURC);
    }

    function test_fork_buyCrankBurnAndLockOneSwap_USDC() public {
        _buyCrank(USDC);
    }

    function _buyCrank(address quote) internal {
        L memory l = _launch(quote, 300, 500);
        _trade(l, 8, 300 * 10 ** l.dec);
        assertEq(IERC20(quote).balanceOf(address(l.escrow)), 0, "lane budgets are 6909 claims");
        uint256[3] memory pre =
            [l.escrow.laneBudget(Lane.BURN), l.escrow.laneBudget(Lane.LOCK), l.token.balanceOf(DEAD)];
        assertGe(pre[0] + pre[1], l.escrow.minCrankRaw());
        vm.recordLogs();
        uint256 g = gasleft();
        ex.crankBuy(address(l.token));
        g -= gasleft();
        _checkBuy(l, vm.getRecordedLogs(), pre);
        console2.log(quote == EURC ? "fork BUY crank gas, EURC" : "fork BUY crank gas, USDC (precompile mocks)", g);
        // A skip in the same block (DUST here: this crank spent the whole budget; RATE otherwise) changes no state; its
        // cost is the authentication and the reads.
        vm.recordLogs();
        g = gasleft();
        ex.crankBuy(address(l.token));
        g -= gasleft();
        (bool skipped, bytes memory why) =
            _has(vm.getRecordedLogs(), IArgusV6LaneExecutor.CrankSkipped.selector, CrankGroup.BUY);
        assertTrue(skipped);
        console2.log("  skip gas (warm), reason", g, uint256(abi.decode(why, (SkipReason))));
    }

    function _checkBuy(L memory l, Vm.Log[] memory logs, uint256[3] memory pre) internal view {
        (bool cranked,) = _has(logs, IArgusV6LaneExecutor.Cranked.selector, CrankGroup.BUY);
        _logSkip(logs, CrankGroup.BUY);
        assertTrue(cranked, "BUY executed");
        assertEq(_swapsBy(logs, address(ex)), 1, "ONE swap for burn + lock");
        (, bytes memory bd) = _has(logs, IArgusV6LaneExecutor.Burned.selector, CrankGroup.BUY);
        (, bytes memory ld) = _has(logs, IArgusV6LaneExecutor.Locked.selector, CrankGroup.BUY);
        (uint256 qb, uint256 tb) = abi.decode(bd, (uint256, uint256));
        (uint256 ql, uint256 tl,) = abi.decode(ld, (uint256, uint256, address));
        assertEq(l.token.balanceOf(DEAD) - pre[2], tb, "burn share to dEaD");
        assertEq(vault.lockedOf(address(l.token)), tl, "lock share to the vault");
        assertEq(tl, FullMath.mulDiv(tb + tl, ql, qb + ql), "pro rata");
        assertEq(l.escrow.laneBudget(Lane.BURN), pre[0] - qb);
        assertEq(l.escrow.laneBudget(Lane.LOCK), pre[1] - ql);
        assertEq(IERC20(l.quote).balanceOf(address(ex)), 0);
        assertEq(l.token.balanceOf(address(ex)), 0);
        console2.log("  quote spent / tokens bought", qb + ql, tb + tl);
    }

    // ================================================================ LIQUIDITY onto the same position
    /// @notice R-EX-4, R-LCK-1 on Arc's PositionManager: the liquidity group grows the SAME position through the
    ///         locker (no new NFT, nothing left in the locker), its budget falls by exactly swapped + added.
    function test_fork_liquidityCrankSamePosition_EURC() public {
        _liquidityCrank(EURC);
    }

    function test_fork_liquidityCrankSamePosition_USDC() public {
        _liquidityCrank(USDC);
    }

    function _liquidityCrank(address quote) internal {
        L memory l = _launch(quote, 300, 500);
        _trade(l, 8, 300 * 10 ** l.dec);
        uint256[3] memory pre =
            [uint256(POSM.getPositionLiquidity(l.positionId)), POSM.nextTokenId(), l.escrow.laneBudget(Lane.LIQUIDITY)];
        vm.recordLogs();
        uint256 g = gasleft();
        ex.crankLiquidity(address(l.token));
        g -= gasleft();
        _checkLiquidity(l, vm.getRecordedLogs(), pre);
        console2.log(
            quote == EURC ? "fork LIQUIDITY crank gas, EURC" : "fork LIQUIDITY crank gas, USDC (precompile mocks)", g
        );
    }

    function _checkLiquidity(L memory l, Vm.Log[] memory logs, uint256[3] memory pre) internal view {
        (bool cranked,) = _has(logs, IArgusV6LaneExecutor.Cranked.selector, CrankGroup.LIQUIDITY);
        _logSkip(logs, CrankGroup.LIQUIDITY);
        assertTrue(cranked, "LIQUIDITY executed");
        assertEq(_swapsBy(logs, address(ex)), 1);
        (, bytes memory d) = _has(logs, IArgusV6LaneExecutor.LiquidityAdded.selector, CrankGroup.LIQUIDITY);
        (uint256 qs, uint256 tbought, uint256 qa, uint256 ta, uint128 added) =
            abi.decode(d, (uint256, uint256, uint256, uint256, uint128));
        assertGt(added, 0);
        assertEq(POSM.getPositionLiquidity(l.positionId) - pre[0], added, "the SAME position grew");
        assertEq(POSM.nextTokenId(), pre[1], "no new position");
        assertEq(IERC20(address(POSM)).balanceOf(address(l.locker)), 1, "the locker still holds its one NFT");
        assertEq(IERC20(l.quote).balanceOf(address(l.locker)), 0);
        assertEq(l.token.balanceOf(address(l.locker)), 0);
        assertEq(l.escrow.laneBudget(Lane.LIQUIDITY), pre[2] - qs - qa, "budget falls by swapped + added");
        assertEq(IERC20(l.quote).balanceOf(address(ex)), 0);
        assertEq(l.token.balanceOf(address(ex)), tbought - ta, "residue (Q-4) kept for the next add");
        console2.log("  swapped / added quote", qs, qa);
        console2.log("  bought / added tokens", tbought, ta);
    }

    /// @notice R-EX-4 v2.13 (P4a Q-4) on Arc: at the opening price (no trading after the SEED buy, the position ~all
    ///         tokens) the swap share is taken at the price the swap is planned to reach, so the first add pairs
    ///         ≥ 90% of the tokens it bought (PROVISIONAL target; v2.12 paired 0.08% here). Budgets from 10 to
    ///         10,000 quote units, each a fresh launch at 1%/1% with the default allocation. Paired % logged in bps.
    function test_fork_liquidityPairsAtOpeningPrice_EURC() public {
        _openingPairs(EURC);
    }

    function test_fork_liquidityPairsAtOpeningPrice_USDC() public {
        _openingPairs(USDC);
    }

    function _openingPairs(address quote) internal {
        uint256[4] memory sizes = [uint256(10), 100, 1_000, 10_000];
        for (uint256 i; i < sizes.length; ++i) {
            L memory l = _launch(quote, 100, 100);
            _fund(quote, address(l.escrow), sizes[i] * 10 ** l.dec); // income, split across the lanes (R-ESC-9)
            _next(20);
            uint256 pos0 = POSM.getPositionLiquidity(l.positionId);
            vm.recordLogs();
            ex.crankLiquidity(address(l.token));
            Vm.Log[] memory logs = vm.getRecordedLogs();
            (bool cranked,) = _has(logs, IArgusV6LaneExecutor.Cranked.selector, CrankGroup.LIQUIDITY);
            _logSkip(logs, CrankGroup.LIQUIDITY);
            assertTrue(cranked, "LIQUIDITY executed at the opening price");
            (, bytes memory d) = _has(logs, IArgusV6LaneExecutor.LiquidityAdded.selector, CrankGroup.LIQUIDITY);
            (uint256 qs, uint256 tb, uint256 qa, uint256 ta, uint128 added) =
                abi.decode(d, (uint256, uint256, uint256, uint256, uint128));
            assertEq(POSM.getPositionLiquidity(l.positionId) - pos0, added, "the SAME position grew");
            assertEq(l.token.balanceOf(address(ex)), tb - ta, "the residue carry");
            uint256 bps = (ta * 10_000) / tb;
            console2.log("  donation (quote units) / paired bps", sizes[i], bps);
            console2.log("    swapped / added quote", qs, qa);
            assertGe(bps, 9_000, "Q-4: >= 90% of bought tokens paired at the opening price");
        }
    }

    // ================================================================ the bucket across blocks
    /// @notice R-EX-2 / E1i on Arc: a run of `crank(token)` calls every K blocks, with a seller giving room, drains
    ///         the bucket; after a quiet BUCKET_WINDOW it is back at CAP. Levels logged (1e-6 tick units).
    function test_fork_bucketDrainsAndRefills_EURC() public {
        _bucketRun(EURC);
    }

    function test_fork_bucketDrainsAndRefills_USDC() public {
        _bucketRun(USDC);
    }

    /// @dev v2.14 (one level per group): each level is full at its `cap_g`, and Σ cap_g = CAP up to rounding.
    function _assertFullAtCapG(L memory l, uint256 cap) internal view returns (uint256 cB) {
        (uint256 lvB, uint256 lvL, uint256 cB_, uint256 cL) = ex.bucketLevelsNow(address(l.token));
        assertEq(lvB, cB_, "BUY's level full at its cap_g");
        assertEq(lvL, cL, "LIQUIDITY's level full at its cap_g");
        assertLe(cB_ + cL, cap);
        assertGe(cB_ + cL + 2, cap, "sum of cap_g = CAP up to rounding");
        return cB_;
    }

    function _levelBuy(L memory l) internal view returns (uint256 lvB) {
        (lvB,,,) = ex.bucketLevelsNow(address(l.token));
    }

    function _bucketRun(address quote) internal {
        L memory l = _launch(quote, 100, 100);
        uint256 cap = (ex.theta(100, 100) * 1e6) / 2;
        _trade(l, 20, 2_000 * 10 ** l.dec);
        // A deep backlog (a donation is income like any receipt, R-ESC-9), so the bucket, not the budget, binds.
        _fund(quote, address(l.escrow), 20_000 * 10 ** l.dec);
        uint256 cB = _assertFullAtCapG(l, cap);
        uint256 lot = l.token.balanceOf(BOB) / 80;
        uint256 minLevel = cB;
        uint256 executed;
        uint256 skippedBucket;
        // 80 rounds of K (800 blocks). v2.14 (P4b F-1): BUY refills only its own cap_g (2/3 of CAP at the default
        // allocation) and no longer borrows LIQUIDITY's unspent level, so after the first crank empties it, the next
        // needs ~½ cap_g back: ~600 blocks (v2.13's shared level: ~200). 60 rounds (600 blocks) ended just short.
        for (uint256 i; i < 80; ++i) {
            uint256 before = _levelBuy(l);
            vm.recordLogs();
            ex.crank(address(l.token));
            Vm.Log[] memory logs = vm.getRecordedLogs();
            (bool cb, bytes memory db) = _has(logs, IArgusV6LaneExecutor.Cranked.selector, CrankGroup.BUY);
            (bool sb, bytes memory sbd) = _has(logs, IArgusV6LaneExecutor.CrankSkipped.selector, CrankGroup.BUY);
            uint256 lvl = _levelBuy(l);
            if (cb) {
                ++executed;
                (,, uint256 charge,) = abi.decode(db, (int24, int24, uint256, uint256));
                assertLe(lvl, before - charge, "a crank drains the bucket");
            }
            if (sb && abi.decode(sbd, (SkipReason)) == SkipReason.BUCKET) ++skippedBucket;
            if (sb && i % 5 == 0) console2.log("  BUY skip reason", uint256(abi.decode(sbd, (SkipReason))));
            if (lvl < minLevel) minLevel = lvl;
            if (i % 5 == 0 || cb) {
                console2.log(cb ? "  block / level (BUY ran)" : "  block / level", vm.getBlockNumber(), lvl);
            }
            _swap(l, BOB, false, lot); // a seller keeps giving room
            _next(ArgusV6Fees.K);
        }
        assertGt(executed, 1);
        assertGt(skippedBucket, 0, "the bucket binds");
        assertLt(minLevel, cB / 2, "drained");
        _next(ArgusV6Fees.BUCKET_WINDOW);
        _assertFullAtCapG(l, cap); // refilled to each cap_g after a quiet window
        console2.log("fork bucket run: executed BUY, BUCKET skips", executed, skippedBucket);
        console2.log("  CAP, BUY cap_g, lowest BUY level", cap, cB, minLevel);
    }
}
