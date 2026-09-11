// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {IV4PoolManager, IV4PositionManagerPad, IV4StateView, V4TokenMeta} from "../../src/ArgusV4Portal.sol";
import {ArgusV4Portal7, V4HookedLaunchParams7} from "../../src/ArgusV4Portal7.sol";
import {ArgusV4LaunchConfig, RewardConfig, RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusV4LaunchToken7} from "../../src/ArgusV4LaunchToken7.sol";
import {ArgusV4RewardTracker6} from "../../src/ArgusV4RewardTracker6.sol";
import {ArgusV4HookedLocker} from "../../src/ArgusV4HookedLocker.sol";
import {ArgusV4HookedSplitter7} from "../../src/ArgusV4HookedSplitter7.sol";
import {ArgusV4HookedSplitter6} from "../../src/ArgusV4HookedSplitter6.sol";
import {ArgusQuoteRouteRegistry} from "../../src/ArgusQuoteRouteRegistry.sol";
import {ArgusUsdcConverter} from "../../src/ArgusUsdcConverter.sol";
import {ArgusKeeperForwarder} from "../../src/ArgusKeeperForwarder.sol";
import {IArgusQuoteRouteRegistry, QuoteRoute, QuoteVenue} from "../../src/interfaces/IArgusQuoteRoutes.sol";
import {IUniswapV3Pool} from "../../src/interfaces/IUniswapV3.sol";
import {ArgusV4HookFlags, ArgusV4TaxHook} from "../../src/ArgusV4TaxHook.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";
import {ArcPrecompiles} from "../utils/Fixtures.sol";
import {ArcV4, IStateViewMin, PoolKey} from "../utils/ArcV4.sol";
import {P7MockRegistry} from "../utils/Portal7Mocks.sol";
import {HookedSwapper} from "./ArgusV4HookedLine.t.sol";

/*//////////////////////////////////////////////////////////////////////////
        PORTAL #7, END TO END, ON AN ARC MAINNET FORK (qa-11 §6.3, fork half)

    PIN 20,357,000. Pre-flighted with `cast` before this file was written:
    the ARGUS/USDC pool `0x6A3bAcAa…` at tick 341,144 with in-range L
    2.025e18 and 76,531 USDC, ARGUS graduated with taxes 100/100 and
    `mainPool` that pool, the v4 stack and the v2 factory present, and
    BABYARGUS's splitter and tracker reading back ARGUS-paying.

    Every `0x3600` move runs through the `ArcNativeUsdcShim`, so USDC gas is
    shim gas. ARGUS is the REAL `ArgusTaxToken` clone, with its seller
    surcharge and its clamp live. The registry's keeper is a real
    `ArgusKeeperForwarder`, as the Safe will wire it, and every conversion
    below goes through it.

      F1  a Portal #7 launch against real ARGUS on its real v3 route: trade,
          collect, distribute, convert; named recipients receive USDC, the
          surcharge is paid out of the conversion
      F2  the token and tracker tell the truth: quoteAsset() is ARGUS, the
          tracker pays USDC and accepts native, the record's word 10 is ARGUS
      F3  the USDC path unchanged, with a registry that reverts on every call
      F4  BABYARGUS untouched by all of it, and still paying ARGUS
      F5  a dead route parks, then the stale fallback pays in kind
      F6  the keeper key rotated on a live ARGUS launch: the old key refused,
          the new one converting on the real route
//////////////////////////////////////////////////////////////////////////*/

abstract contract Portal7ForkBase is ArcPoolFixture {
    uint256 internal constant PIN = 20_357_000;
    uint256 internal constant SUPPLY = 1e27;

    address internal constant USDC = ArgusUnits.USDC;
    address internal constant ARGUS = 0xeCe5cA8bf9220718E5727754026757512212cb3c;
    address internal constant ARGUS_POOL = 0x6A3bAcAa6493734c1Ac221EBF42CF530A96C1e02;
    address internal constant V2_FACTORY = 0x89e5DB8B5aA49aA85AC63f691524311AEB649eba;

    address internal constant PORTAL6 = 0xA5628A11c412596E1f63b75a2C0284F843C549d6;
    address internal constant BABY = 0xe4894eC09505aB0FCF357005dF4866F1D90Ae489;
    address internal constant BABY_SPLITTER = 0xDA419D518f16Fb2482212156f55277F9EfA891b6;
    address internal constant BABY_TRACKER = 0x93665200AF29268352988Ca7eEa9E4A45bE160CB;
    address internal constant BABY_LOCKER = 0xC5420EA1a0F0F5E0daF9Bc60e9E8E67F952Ea5D6;
    address internal constant SPLITTER6_IMPL = 0x6c8f50b8895d5a22c97E611B8F9678a09d045B16;
    address internal constant TRACKER6_IMPL = 0x3F50eC8966dd9B9C9120A419B6F839f692D83470;

    uint16 internal constant TREASURY_BPS = 1_000;
    uint16 internal constant TAX_BPS = 500;
    uint256 internal constant SNIPE_WINDOW_SECONDS = 3;

    /// @dev ARGUS's seller surcharge, and the route buffer that covers it.
    uint16 internal constant ARGUS_SELL_TAX = 100;

    /// @dev About $3,800 of ARGUS at the pin: well above the depth budget, so
    ///      the ppm cap is the one that binds in F1. A TEST value, not the
    ///      deploy seed: the script's `ARGUS_ROUTE_MAX_PER_WINDOW` is 280,000
    ///      ARGUS by the owner's sizing rule (SPEC_PORTAL7.md §6.3).
    uint256 internal constant ARGUS_CEILING = 5_000_000e18;

    IStateViewMin internal constant SV = IStateViewMin(ArcV4.STATE_VIEW);

    address internal treasury = address(0x7EA5);
    address internal admin = address(0xADA11);
    address internal creator = address(0xC4EA707);
    address internal holder = address(0x401DE7);
    address internal stranger = address(0x57A45E7);
    address internal keeper = address(0x4EE9E7);

    ArgusV4LaunchConfig internal cfgReg;
    ArgusV4LaunchToken7 internal tokenImpl;
    ArgusV4HookedLocker internal lockerImpl;
    ArgusQuoteRouteRegistry internal registry;
    ArgusKeeperForwarder internal forwarder;
    ArgusUsdcConverter internal converter;
    ArgusV4HookedSplitter7 internal splitterImpl;
    ArgusV4Portal7 internal portal;

    uint16[4] internal ALLOC = [uint16(4000), 1000, 3000, 2000];

    struct Launched {
        address token;
        address quote;
        address hook;
        address splitter;
        address locker;
        uint256 positionId;
        bool tokenIsToken0;
    }

    function _fork() internal {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), PIN);
        require(block.chainid == Arc.CHAIN_ID, "not Arc");
        (nativeShim, blocklistShim) = ArcPrecompiles.install();

        cfgReg = new ArgusV4LaunchConfig();
        tokenImpl = new ArgusV4LaunchToken7(ArcV4.POOL_MANAGER, USDC, cfgReg);
        lockerImpl = new ArgusV4HookedLocker();
        registry = new ArgusQuoteRouteRegistry(admin, USDC, Arc.V3_FACTORY, V2_FACTORY, ArcV4.STATE_VIEW);
        forwarder = new ArgusKeeperForwarder(admin);
        converter = new ArgusUsdcConverter(USDC, ArcV4.POOL_MANAGER, ArcV4.STATE_VIEW);
        splitterImpl = new ArgusV4HookedSplitter7(address(registry), address(converter), USDC);
        portal = _portal(address(splitterImpl), IArgusQuoteRouteRegistry(address(registry)));

        vm.startPrank(admin);
        registry.setKeeper(address(forwarder));
        forwarder.setKeeper(keeper, true);
        portal.approveQuote(ARGUS);
        registry.queueRoute(ARGUS, argusRoute());
        vm.stopPrank();
        vm.warp(block.timestamp + registry.ROUTE_DELAY());
        vm.prank(admin);
        registry.executeRoute(ARGUS, keccak256(abi.encode(argusRoute())));

        vm.prank(creator);
        cfgReg.setConfig(RewardConfig({mode: RewardMode.QUOTE, minimumShareBalance: 0}));

        vm.label(address(portal), "Portal7");
        vm.label(USDC, "USDC(0x3600)");
        vm.label(ARGUS, "ARGUS");
        vm.label(ARGUS_POOL, "ARGUS/USDC v3");
    }

    function _portal(address splitter, IArgusQuoteRouteRegistry reg) internal returns (ArgusV4Portal7) {
        return new ArgusV4Portal7(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            address(tokenImpl),
            address(lockerImpl),
            splitter,
            USDC,
            treasury,
            TREASURY_BPS,
            10_000,
            admin,
            reg
        );
    }

    function argusRoute() internal pure returns (QuoteRoute memory) {
        return QuoteRoute({
            venue: QuoteVenue.V3,
            quote: ARGUS,
            pool: ARGUS_POOL,
            usdc: USDC,
            fee: 10_000,
            tickSpacing: 0,
            surchargeBps: ARGUS_SELL_TAX,
            maxPerWindow: ARGUS_CEILING
        });
    }

    // ---------------------------------------------------------- funding --

    function _fund(address q, address who, uint256 amount) internal {
        if (q == USDC) vm.deal(who, who.balance + ArgusUnits.toNative18(amount));
        else deal(q, who, IERC20(q).balanceOf(who) + amount);
    }

    // ---------------------------------------------------------- salts --

    function _saltFor(ArgusV4Portal7 p, address q) internal view returns (bytes32) {
        for (uint256 i; i < 8192; ++i) {
            bytes32 s = bytes32(i);
            try p.predictToken(creator, s, address(0xFFFF), q) returns (address) {
                return s;
            } catch {
                continue;
            }
        }
        revert("no salt");
    }

    function _mineHook(ArgusV4Portal7 p, bytes32 tokenSalt, address q) internal view returns (bytes32) {
        bytes32 initHash = p.hookInitCodeHash(p.predictSplitter(creator, tokenSalt), TAX_BPS, TAX_BPS, q);
        address pa = address(p);
        address who = creator;
        uint256 fmp;
        assembly ("memory-safe") {
            fmp := mload(0x40)
        }
        for (uint256 i = 1; i < 2_000_000; ++i) {
            bytes32 hs = bytes32(i);
            bytes32 c2 = keccak256(abi.encode(who, hs));
            address cand = address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), pa, c2, initHash)))));
            if ((uint160(cand) & ArgusV4HookFlags.ALL_MASK) == ArgusV4HookFlags.REQUIRED) return hs;
            assembly {
                mstore(0x40, fmp)
            }
        }
        revert("no hook salt found");
    }

    // ---------------------------------------------------------- launch --

    function _params(address q, uint256 startFdv, uint256 bondFdv, uint8 expect)
        internal
        view
        returns (V4HookedLaunchParams7 memory)
    {
        return V4HookedLaunchParams7({
            name: "Portal Seven",
            symbol: "SEVEN",
            totalSupply: SUPPLY,
            startFdvUsdc6: startFdv,
            bondFdvUsdc6: bondFdv,
            buyTaxBps: TAX_BPS,
            sellTaxBps: TAX_BPS,
            creatorBps: ALLOC[0],
            burnBps: ALLOC[1],
            dividendBps: ALLOC[2],
            liquidityBps: ALLOC[3],
            devBuyQuote: 0,
            quoteAsset: q,
            expectConvert: expect
        });
    }

    function _launch(ArgusV4Portal7 p, address q, uint256 startFdv, uint256 bondFdv, uint8 expect)
        internal
        returns (Launched memory L)
    {
        bytes32 s = _saltFor(p, q);
        bytes32 hookSalt = _mineHook(p, s, q);
        V4TokenMeta memory m = V4TokenMeta({
            imageURI: "ipfs://portal7-fork", website: "", twitter: "", telegram: "", description: "Portal #7 fork."
        });
        vm.prank(creator);
        L.token = p.launch(_params(q, startFdv, bondFdv, expect), m, s, hookSalt);
        (, , L.tokenIsToken0, L.locker, L.hook, L.splitter,,,,,) = p.launches(L.token);
        (,,,,,,,, L.positionId,, L.quote) = p.launches(L.token);
    }

    function _key(Launched memory L) internal pure returns (PoolKey memory) {
        (address c0, address c1) = L.tokenIsToken0 ? (L.token, L.quote) : (L.quote, L.token);
        return PoolKey({
            currency0: c0, currency1: c1, fee: ArcV4.FEE_1PCT, tickSpacing: ArcV4.SPACING_1PCT, hooks: L.hook
        });
    }

    function _tracker(Launched memory L) internal view returns (ArgusV4RewardTracker6) {
        return ArgusV4RewardTracker6(payable(ArgusV4LaunchToken7(L.token).rewardTracker()));
    }

    /// @dev One buy, a partial sell back, the rest to `holder`, the LP
    ///      harvest, and the crank.
    function _tradeAndCrank(Launched memory L, uint256 buyAmount) internal {
        vm.warp(block.timestamp + SNIPE_WINDOW_SECONDS);
        HookedSwapper s = new HookedSwapper();
        _fund(L.quote, address(s), buyAmount);
        bool z4o = !L.tokenIsToken0;
        s.swap(_key(L), z4o, -int256(buyAmount), _limitFor(z4o));
        uint256 got = IERC20(L.token).balanceOf(address(s));
        require(got > 0, "the buy returned no tokens");
        s.swap(_key(L), !z4o, -int256(got / 4), _limitFor(!z4o));
        uint256 rest = IERC20(L.token).balanceOf(address(s));
        vm.prank(address(s));
        IERC20(L.token).transfer(holder, rest);

        ArgusV4HookedLocker(L.locker).collect();
        ArgusV4HookedSplitter7(L.splitter).distribute();
    }

    function _queued(ArgusV4HookedSplitter7 s) internal view returns (uint256) {
        return s.toConvertTreasury() + s.toConvertCreator() + s.toConvertDividend();
    }

    /// @dev The keeper's conversion, as it will run: its key calls the Safe's
    ///      forwarder, which the launch froze as its keeper.
    function _keeperConvert(ArgusV4HookedSplitter7 s, uint256 amountIn, uint256 minOut)
        internal
        returns (uint256 spent, uint256 got)
    {
        vm.prank(keeper);
        (spent, got) = forwarder.convert(address(s), amountIn, minOut);
    }
}

/*//////////////////////////////////////////////////////////////////////////
        F1, F2 - A REAL ARGUS LAUNCH, CONVERTED ON THE REAL ROUTE
//////////////////////////////////////////////////////////////////////////*/

contract Portal7ForkArgusTest is Portal7ForkBase {
    /// @dev 2,500 and 45,000 USDC in ARGUS at roughly the pin's price (650
    ///      ARGUS a dollar), in ARGUS's own 18-decimal units.
    uint256 internal constant START_FDV = 1_625_000e18;
    uint256 internal constant BOND_FDV = 29_250_000e18;

    function setUp() public {
        _fork();
    }

    /// @notice F1. THE WHOLE PATH. A launch quoted in real ARGUS trades, the
    ///     locker harvests, the splitter queues the three named shares in
    ///     ARGUS, the keeper converts on the real v3 pool, and the treasury,
    ///     the creator and a holder are paid in USDC. No named recipient
    ///     receives ARGUS. ARGUS's 1% sell surcharge is paid, out of the
    ///     conversion, and the splitter is solvent throughout.
    function test_F1_anArgusLaunchConvertsAndPaysNamedRecipientsInUsdc() public {
        Launched memory L = _launch(portal, ARGUS, START_FDV, BOND_FDV, 2);
        ArgusV4HookedSplitter7 s = ArgusV4HookedSplitter7(L.splitter);
        assertTrue(s.converts(), "the ARGUS launch does not convert");
        assertEq(s.keeper(), address(forwarder), "the launch did not freeze the forwarder");
        assertEq(s.convertCapPpm(), 5_000, "the launch did not freeze the seeded tier's cap");
        assertEq(s.route().pool, ARGUS_POOL, "route");

        uint256 argusT0 = IERC20(ARGUS).balanceOf(treasury);
        uint256 argusC0 = IERC20(ARGUS).balanceOf(creator);
        _tradeAndCrank(L, 2_000_000e18);

        Conv memory v = _convertOnTheRoute(s);
        _payAndCheck(L, s, v);

        assertEq(IERC20(ARGUS).balanceOf(treasury), argusT0, "the treasury received ARGUS");
        assertEq(IERC20(ARGUS).balanceOf(creator), argusC0, "the creator received ARGUS");
        assertEq(IERC20(ARGUS).balanceOf(holder), 0, "the holder received ARGUS");
        assertEq(IERC20(USDC).balanceOf(L.splitter), s.accountedUsdc6(), "USDC held is not USDC owed");
        assertGe(IERC20(ARGUS).balanceOf(L.splitter), s.accountedQuote6(), "insolvent after the conversion");

        emit log_named_decimal_uint("  ARGUS queued for conversion", v.queued, 18);
        emit log_named_decimal_uint("  ARGUS spent (sale + surcharge)", v.spent, 18);
        emit log_named_decimal_uint("  of which ARGUS surcharge paid", v.surcharge, 18);
        emit log_named_decimal_uint("  USDC realised", v.got, 6);
        emit log_named_decimal_uint("  treasury USDC", v.toTreasury, 6);
        emit log_named_decimal_uint("  creator USDC", v.claimed, 6);
        emit log_named_decimal_uint("  holder USDC", v.due, 6);
    }

    struct Conv {
        uint256 queued;
        uint256 spent;
        uint256 got;
        uint256 surcharge;
        uint256 toTreasury;
        uint256 claimed;
        uint256 due;
    }

    /// @dev The keeper's conversion of the whole queue, with minOut half of
    ///      spot (a keeper's tolerance; the fork has no other trader to beat).
    ///      The surcharge is read off ARGUS's own tax jar and the pool's own
    ///      balance, never off the splitter.
    function _convertOnTheRoute(ArgusV4HookedSplitter7 s) internal returns (Conv memory v) {
        v.queued = _queued(s);
        assertGt(v.queued, 0, "nothing queued after a crank");
        assertGe(IERC20(ARGUS).balanceOf(address(s)), s.accountedQuote6(), "insolvent after the crank");

        uint256 usdcT0 = IERC20(USDC).balanceOf(treasury);
        uint256 poolArgus0 = IERC20(ARGUS).balanceOf(ARGUS_POOL);
        uint256 taxJar0 = IERC20(ARGUS).balanceOf(ARGUS);

        // Computed BEFORE the prank: `_spotUsdcOut` makes an external call,
        // and a prank arms the next one.
        uint256 minOut = _spotUsdcOut(v.queued) / 2;
        (v.spent, v.got) = _keeperConvert(s, v.queued, minOut);
        assertGt(v.got, 0, "no USDC realised");

        uint256 sold = IERC20(ARGUS).balanceOf(ARGUS_POOL) - poolArgus0;
        v.surcharge = IERC20(ARGUS).balanceOf(ARGUS) - taxJar0;
        assertEq(v.surcharge, sold * ARGUS_SELL_TAX / 10_000, "ARGUS's 1% sell surcharge was not paid in full");
        assertEq(v.spent, sold + v.surcharge, "the splitter was debited other than sale plus surcharge");
        assertEq(v.queued - _queued(s), v.spent, "the surcharge was not debited from the queue");
        v.toTreasury = IERC20(USDC).balanceOf(treasury) - usdcT0;
    }

    /// @dev The three USDC payouts, each a balance delta, summing to what was
    ///      realised less what the tracker still holds for other claims.
    function _payAndCheck(Launched memory L, ArgusV4HookedSplitter7 s, Conv memory v) internal {
        assertGt(v.toTreasury, 0, "the treasury received no USDC");
        assertGt(s.claimableUsdc6(creator), 0, "the creator accrued no USDC");
        vm.prank(stranger);
        (,, v.claimed) = s.claim(creator);
        assertEq(IERC20(USDC).balanceOf(creator), v.claimed, "the creator was not paid USDC");

        ArgusV4RewardTracker6 tr = _tracker(L);
        v.due = tr.withdrawableOf(holder);
        assertGt(v.due, 0, "the holder has no USDC dividend");
        uint256 hol0 = IERC20(USDC).balanceOf(holder);
        vm.prank(holder);
        tr.claim();
        assertEq(IERC20(USDC).balanceOf(holder) - hol0, v.due, "the holder was not paid its USDC");
        assertEq(
            v.toTreasury + v.claimed + v.due, v.got - IERC20(USDC).balanceOf(address(tr)), "USDC not accounted"
        );
    }

    /// @notice F2. The token keeps telling the truth about its pairing while
    ///     its tracker pays USDC: `quoteAsset()` is ARGUS, the record's word
    ///     10 is ARGUS, the tracker's payout is `0x3600` and it accepts native.
    function test_F2_theTokenAndTrackerTellTheTruth() public {
        Launched memory L = _launch(portal, ARGUS, START_FDV, BOND_FDV, 2);
        assertEq(ArgusV4LaunchToken7(L.token).quoteAsset(), ARGUS, "quoteAsset() is not the pairing");
        assertEq(L.quote, ARGUS, "the record's word 10 is not ARGUS");
        assertEq(ArgusV4TaxHook(L.hook).quoteAsset(), ARGUS, "the hook is not paired against ARGUS");
        assertEq(ArgusV4HookedLocker(L.locker).quoteAsset(), ARGUS, "the locker is not paired against ARGUS");

        ArgusV4RewardTracker6 tr = _tracker(L);
        assertEq(tr.payoutAsset(), USDC, "the tracker does not pay USDC");
        assertEq(uint8(tr.mode()), uint8(RewardMode.QUOTE), "mode");
        assertEq(ArgusV4HookedSplitter7(L.splitter).trackerPayoutAsset(), USDC, "the splitter reads another payout");

        vm.deal(stranger, 1 ether);
        vm.prank(stranger);
        (bool ok,) = address(tr).call{value: 1e18}("");
        assertTrue(ok, "a USDC-paying tracker refused native");

        // expectConvert = 1 is refused, naming USDC.
        bytes32 s2 = bytes32(uint256(_saltFor(portal, ARGUS)) + 1);
        V4TokenMeta memory m;
        vm.expectRevert(abi.encodeWithSelector(ArgusV4Portal7.PayoutAssetChanged.selector, USDC));
        vm.prank(creator);
        portal.launch(_params(ARGUS, START_FDV, BOND_FDV, 1), m, s2, bytes32(uint256(1)));
    }

    function _spotUsdcOut(uint256 argusIn) internal view returns (uint256) {
        // token0 is USDC, token1 is ARGUS: price = (sqrtP / 2^96)^2 ARGUS per USDC unit.
        (uint160 sqrtP,,,,,,) = IUniswapV3Pool(ARGUS_POOL).slot0();
        uint256 p = uint256(sqrtP) * uint256(sqrtP) >> 96;
        return argusIn * (1 << 96) / p;
    }
}

/*//////////////////////////////////////////////////////////////////////////
        F3 - THE USDC PATH, UNCHANGED, WITH A REGISTRY THAT REVERTS
//////////////////////////////////////////////////////////////////////////*/

contract Portal7ForkUsdcTest is Portal7ForkBase {
    function setUp() public {
        _fork();
    }

    /// @notice F3. A separate Portal #7 whose registry answers its
    ///     constructor and then reverts on EVERY call. A USDC launch still
    ///     opens, trades, cranks and pays treasury, creator and holder in USDC,
    ///     so nothing on the default path reads the registry.
    function test_F3_aUsdcLaunchIsUnchangedAndNeverReadsTheRegistry() public {
        P7MockRegistry dead = new P7MockRegistry(USDC);
        ArgusV4HookedSplitter7 impl = new ArgusV4HookedSplitter7(address(dead), address(converter), USDC);
        ArgusV4Portal7 p = _portal(address(impl), IArgusQuoteRouteRegistry(address(dead)));
        dead.setReverts(true);

        Launched memory L = _launch(p, USDC, 2_500e6, 45_000e6, 1);
        ArgusV4HookedSplitter7 s = ArgusV4HookedSplitter7(L.splitter);
        assertFalse(s.converts(), "a USDC launch converts");
        assertEq(_tracker(L).payoutAsset(), USDC, "the tracker does not pay USDC");

        uint256 t0 = IERC20(USDC).balanceOf(treasury);
        _tradeAndCrank(L, 500e6);
        assertEq(_queued(s), 0, "a USDC launch queued something");
        assertGt(IERC20(USDC).balanceOf(treasury) - t0, 0, "the treasury was not pushed USDC");

        uint256 owed = s.claimableQuote6(creator);
        assertGt(owed, 0, "the creator accrued no USDC");
        vm.prank(stranger);
        s.claim(creator);
        assertEq(IERC20(USDC).balanceOf(creator), owed, "the creator was not paid USDC");

        ArgusV4RewardTracker6 tr = _tracker(L);
        uint256 due = tr.withdrawableOf(holder);
        assertGt(due, 0, "the holder has no USDC");
        vm.prank(holder);
        tr.claim();
        assertEq(IERC20(USDC).balanceOf(holder), due, "the holder was not paid USDC");
    }
}

/*//////////////////////////////////////////////////////////////////////////
        F4 - BABYARGUS IS UNTOUCHED
//////////////////////////////////////////////////////////////////////////*/

contract Portal7ForkBabyArgusTest is Portal7ForkBase {
    struct Baby {
        bytes32 splitterCode;
        bytes32 trackerCode;
        address splitterQuote;
        address trackerPayout;
        uint16 dividendBps;
        uint256 accounted;
        address trackerAsset;
    }

    function _read() internal view returns (Baby memory b) {
        b.splitterCode = BABY_SPLITTER.codehash;
        b.trackerCode = BABY_TRACKER.codehash;
        ArgusV4HookedSplitter6 s = ArgusV4HookedSplitter6(BABY_SPLITTER);
        b.splitterQuote = s.quoteAsset();
        b.trackerPayout = s.trackerPayoutAsset();
        b.dividendBps = s.dividendBps();
        b.accounted = s.accountedQuote6();
        b.trackerAsset = ArgusV4RewardTracker6(payable(BABY_TRACKER)).payoutAsset();
    }

    /// @notice F4. Read BABYARGUS's clones BEFORE anything of Portal #7 exists,
    ///     build Portal #7, launch against ARGUS, trade, crank and convert -
    ///     which moves the ARGUS price on the pool BABYARGUS is paired
    ///     through - and read them again. Same runtime, same clone targets,
    ///     same payout asset, same config. Then BABYARGUS's own fee path runs
    ///     and still pays ARGUS: nothing Portal #7 did can reach it.
    function test_F4_babyArgusIsUntouchedAndStillPaysArgus() public {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), PIN);
        (nativeShim, blocklistShim) = ArcPrecompiles.install();
        Baby memory before = _read();
        assertEq(before.splitterQuote, ARGUS, "fixture: BABYARGUS is not ARGUS-quoted");
        assertEq(before.trackerAsset, ARGUS, "fixture: BABYARGUS's tracker does not pay ARGUS");
        assertEq(_cloneTarget(BABY_SPLITTER), SPLITTER6_IMPL, "fixture: not a Splitter6 clone");
        assertEq(_cloneTarget(BABY_TRACKER), TRACKER6_IMPL, "fixture: not a Tracker6 clone");

        _fork();
        Launched memory L = _launch(portal, ARGUS, 1_625_000e18, 29_250_000e18, 2);
        _tradeAndCrank(L, 2_000_000e18);
        uint256 q = _queued(ArgusV4HookedSplitter7(L.splitter));
        _keeperConvert(ArgusV4HookedSplitter7(L.splitter), q, 0);

        Baby memory afterAll = _read();
        assertEq(afterAll.splitterCode, before.splitterCode, "BABYARGUS's splitter runtime moved");
        assertEq(afterAll.trackerCode, before.trackerCode, "BABYARGUS's tracker runtime moved");
        assertEq(afterAll.splitterQuote, ARGUS, "BABYARGUS's quote moved");
        assertEq(afterAll.trackerPayout, ARGUS, "BABYARGUS's splitter payout moved");
        assertEq(afterAll.trackerAsset, ARGUS, "BABYARGUS's tracker payout moved");
        assertEq(afterAll.dividendBps, before.dividendBps, "BABYARGUS's allocation moved");
        assertEq(afterAll.accounted, before.accounted, "BABYARGUS's accounting moved");
        assertEq(_cloneTarget(BABY_SPLITTER), SPLITTER6_IMPL, "BABYARGUS's splitter target moved");

        // AND IT STILL PAYS ARGUS: its own harvest and crank, and its treasury
        // (the live one, Portal #6's) is paid in ARGUS and in no USDC.
        address liveTreasury = ArgusV4HookedSplitter6(BABY_SPLITTER).treasury();
        uint256 a0 = IERC20(ARGUS).balanceOf(liveTreasury);
        uint256 u0 = IERC20(USDC).balanceOf(liveTreasury);
        ArgusV4HookedLocker(BABY_LOCKER).collect();
        ArgusV4HookedSplitter6(BABY_SPLITTER).distribute();
        assertGt(IERC20(ARGUS).balanceOf(liveTreasury), a0, "BABYARGUS stopped paying ARGUS");
        assertEq(IERC20(USDC).balanceOf(liveTreasury), u0, "BABYARGUS paid USDC");
    }

    function _cloneTarget(address clone) internal view returns (address impl) {
        bytes memory code = clone.code;
        require(code.length == 45, "not an EIP-1167 clone");
        assembly ("memory-safe") {
            impl := shr(96, mload(add(code, 0x2a)))
        }
    }
}

/*//////////////////////////////////////////////////////////////////////////
        F5 - A DEAD ROUTE PARKS, THEN THE FALLBACK PAYS IN KIND
//////////////////////////////////////////////////////////////////////////*/

contract Portal7ForkDeadRouteTest is Portal7ForkBase {
    function setUp() public {
        _fork();
    }

    /// @notice F5. The route dies after launch - its `swap` reverts, as a
    ///     migrated or drained pool's would - so every conversion parks with
    ///     nothing spent. Before seven days the fallback is refused; after,
    ///     anyone releases it: the treasury and creator in ARGUS, the holders'
    ///     share into liquidity principal. `vm.mockCallRevert` stands in for
    ///     the death: nothing on a fork can drain a third party's position.
    function test_F5_aDeadRouteParksThenFallsBackInKind() public {
        Launched memory L = _launch(portal, ARGUS, 1_625_000e18, 29_250_000e18, 2);
        ArgusV4HookedSplitter7 s = ArgusV4HookedSplitter7(L.splitter);
        _tradeAndCrank(L, 2_000_000e18);
        uint256 t = s.toConvertTreasury();
        uint256 c = s.toConvertCreator();
        uint256 d = s.toConvertDividend();
        assertGt(t + c + d, 0, "nothing queued");

        vm.mockCallRevert(ARGUS_POOL, abi.encodeWithSelector(IUniswapV3Pool.swap.selector), "dead");
        (uint256 spent,) = _keeperConvert(s, t + c + d, 0);
        assertEq(spent, 0, "a dead route spent");
        assertEq(_queued(s), t + c + d, "a dead route moved the queue");

        uint256 at = uint256(s.convertClock()) + 7 days;
        vm.warp(at - 1);
        vm.expectRevert(abi.encodeWithSelector(ArgusV4HookedSplitter7.NotStale.selector, at));
        s.releaseStale();

        vm.warp(at);
        uint256 a0 = IERC20(ARGUS).balanceOf(treasury);
        uint256 pp = s.pendingPrincipalQuote6();
        vm.prank(stranger);
        s.releaseStale();
        assertEq(IERC20(ARGUS).balanceOf(treasury) - a0, t, "the treasury was not paid its ARGUS");
        assertEq(s.claimableQuote6(creator), c, "the creator did not accrue its ARGUS");
        assertEq(s.pendingPrincipalQuote6(), pp + d, "the holders' share did not fold into principal");
        assertEq(IERC20(ARGUS).balanceOf(address(_tracker(L))), 0, "ARGUS reached the USDC tracker");
        assertGe(IERC20(ARGUS).balanceOf(L.splitter), s.accountedQuote6(), "insolvent after the fallback");
    }
}

/*//////////////////////////////////////////////////////////////////////////
        F6 - THE KEEPER KEY ROTATES ON A LIVE LAUNCH
//////////////////////////////////////////////////////////////////////////*/

contract Portal7ForkKeeperRotationTest is Portal7ForkBase {
    address internal successor = address(0x5CCE55);

    function setUp() public {
        _fork();
    }

    /// @notice F6. A live ARGUS launch froze the forwarder. The Safe accepts a
    ///     successor key and refuses the current one; on the SAME launch the
    ///     old key is refused and the successor converts on the real v3 route,
    ///     paying the treasury USDC. Nothing about the launch changed.
    function test_F6_aRotatedKeyOnALiveArgusLaunch() public {
        Launched memory L = _launch(portal, ARGUS, 1_625_000e18, 29_250_000e18, 2);
        ArgusV4HookedSplitter7 s = ArgusV4HookedSplitter7(L.splitter);
        _tradeAndCrank(L, 2_000_000e18);
        uint256 q = _queued(s);
        assertGt(q, 0, "nothing queued");
        bytes32 frozen = keccak256(abi.encode(s.route(), s.keeper(), s.convertCapPpm()));

        vm.startPrank(admin);
        forwarder.setKeeper(successor, true);
        forwarder.setKeeper(keeper, false);
        vm.stopPrank();

        vm.expectRevert(ArgusKeeperForwarder.NotKeeper.selector);
        vm.prank(keeper);
        forwarder.convert(address(s), q, 0);

        uint256 t0 = IERC20(USDC).balanceOf(treasury);
        vm.prank(successor);
        (uint256 spent, uint256 got) = forwarder.convert(address(s), q, 0);
        assertGt(spent, 0, "the successor key did not convert on the live launch");
        assertGt(got, 0, "the successor's conversion realised no USDC");
        assertGt(IERC20(USDC).balanceOf(treasury) - t0, 0, "the treasury was not paid USDC");
        assertEq(keccak256(abi.encode(s.route(), s.keeper(), s.convertCapPpm())), frozen, "the rotation changed the launch");
    }
}
