// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {LPFeeLibrary} from "v4-core/libraries/LPFeeLibrary.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {ArgusV6Portal} from "../../../src/ArgusV6Portal.sol";
import {ArgusV6TokenFactory} from "../../../src/factories/ArgusV6TokenFactory.sol";
import {ArgusV6PartsFactory} from "../../../src/factories/ArgusV6PartsFactory.sol";
import {ArgusV6HookFactory} from "../../../src/factories/ArgusV6HookFactory.sol";
import {ArgusV6BasketFactory} from "../../../src/factories/ArgusV6BasketFactory.sol";
import {ArgusV6Basket} from "../../../src/ArgusV6Basket.sol";
import {ArgusV6Zap} from "../../../src/ArgusV6Zap.sol";
import {ArgusV6QuoteRegistry} from "../../../src/ArgusV6QuoteRegistry.sol";
import {ArgusV6LineControl} from "../../../src/ArgusV6LineControl.sol";
import {ArgusV6FeeRouter} from "../../../src/ArgusV6FeeRouter.sol";
import {ArgusV6TaxHook} from "../../../src/ArgusV6TaxHook.sol";
import {ArgusV6UniV3TwapReader} from "../../../src/readers/ArgusV6UniV3TwapReader.sol";
import {ArgusV6AeroLiteTwapReader} from "../../../src/readers/ArgusV6AeroLiteTwapReader.sol";
import {ArgusV6UniV4SpotReader} from "../../../src/readers/ArgusV6UniV4SpotReader.sol";
import {ArgusV6PriceVenueKinds as Kinds} from "../../../src/libraries/ArgusV6PriceVenueKinds.sol";
import {ArgusV6PriceMath} from "../../../src/libraries/ArgusV6PriceMath.sol";
import {IArgusV6Portal, PortalWiring} from "../../../src/interfaces/IArgusV6Portal.sol";
import {IArgusV6QuoteRegistry} from "../../../src/interfaces/IArgusV6QuoteRegistry.sol";
import {IArgusV6Zap, IArgusV6BasketFactory} from "../../../src/interfaces/IArgusV6Baskets.sol";
import {IArgusV6TaxHook} from "../../../src/interfaces/IArgusV6TaxHook.sol";
import {LaunchParams, LaunchRecord, PayoutMode, QuoteKind, PricePoolSpec, RouterLeg} from "../../../src/types/ArgusV6Types.sol";
import {HookSaltMiner, HookLine} from "../../../script/HookSaltMiner.sol";
import {MockLockVault} from "../../mocks/MockLockVault.sol";
import {ArcUsdc} from "../../arc/ArcUsdcPrecompiles.sol";
import {
    MockP1dCreatorRegistry,
    MockP1dTakeoverDesk,
    MockP1dLaneExecutor,
    MockP1dIdentityClaims
} from "../../p1d/mocks/P1dMocks.sol";
import {ArcForkRpc} from "../../arc/ArcForkRpc.sol";

/// @notice A public router for the fork (tx.origin = msg.sender = the trader).
contract P2bForkTrader is IUnlockCallback {
    IPoolManager public immutable pm;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    function swap(PoolKey calldata key, SwapParams calldata params) external returns (BalanceDelta) {
        return abi.decode(pm.unlock(abi.encode(key, params, msg.sender)), (BalanceDelta));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (PoolKey memory key, SwapParams memory params, address who) = abi.decode(data, (PoolKey, SwapParams, address));
        BalanceDelta d = pm.swap(key, params, "");
        _settle(key.currency0, d.amount0(), who);
        _settle(key.currency1, d.amount1(), who);
        return abi.encode(d);
    }

    function _settle(Currency c, int128 amt, address who) internal {
        if (amt < 0) {
            pm.sync(c);
            // forge-lint: disable-next-line(erc20-unchecked-transfer, unsafe-typecast)
            IERC20(Currency.unwrap(c)).transferFrom(who, address(pm), uint256(uint128(-amt)));
            pm.settle();
        } else if (amt > 0) {
            // forge-lint: disable-next-line(unsafe-typecast)
            pm.take(c, who, uint256(uint128(amt)));
        }
    }
}

/// @notice P2b on an Arc mainnet fork, block 23,926,200 (the line's pin): the REAL QuoteRegistry pricing every
///         constituent from Arc's real pools (the R-QR-4 routes), the REAL BasketFactory / Basket / Zap / FeeRouter /
///         Portal / factories / hook / escrow / locker on Arc's REAL PoolManager and PositionManager. USDC runs through
///         the P1b Arc precompile mocks. CreatorRegistry / TakeoverDesk / IdentityClaims / lane executor / lock vault
///         are the P1d mocks (other windows own them).
///         Baskets: USDC/EURC (50/50 at the pin), USDC/ARGUS (ARGUS's route is admitted: v3 TWAP + v4 cross-check,
///         by-name fee-on-transfer exception), and EURC/WETH(/cirBTC/XAUM) for the constituent-cap measurements.
contract ArgusV6P2bForkTest is Test {
    uint256 constant FORK_BLOCK = 23_926_200;
    IPoolManager constant PM = IPoolManager(0x8366a39CC670B4001A1121B8F6A443A643e40951);
    IPositionManager constant POSM = IPositionManager(0x6049c9a0e26405C0985f9E3685C87d0aE917f82B);
    address constant UNIVERSAL_ROUTER = 0x4fcA4a51Ab4F23A7447b3284fBd7D73289A89Fb1;
    address constant UNI_V3_FACTORY = 0xf0db7b58379503491d857dB50AC9ece64c653918;
    address constant AERO_LITE_FACTORY = 0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03;
    address constant USDC = 0x3600000000000000000000000000000000000000;
    address constant EURC = 0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1;
    address constant CIRBTC = 0x171A4217b86A807A64eB94757Db6849fb4bDbAA0;
    address constant XAUM = 0x178b01f61CBeA1D2a5581Fe1621Be607835EC349;
    address constant WETH = 0x128cC466B61f542da60c70e3aA11c10e19B84EDB;
    address constant ARGUS = 0xeCe5cA8bf9220718E5727754026757512212cb3c;
    address constant WETH_AERO = 0x6F302dECb49fB30B2D2c609BDD16e04e7Dd096FC;
    address constant EURC_AERO = 0xbe080aC37ad1305DFCc9521F5e6F68CFDc41B7fa;
    address constant CIRBTC_V3 = 0x82916bee18fCEF517B26C72d7Cb5F13694E1dB41;
    address constant CIRBTC_AERO = 0xd945cAEe4635BcD7FB8A9fA74dC1D0c4C1472782;
    address constant ARGUS_V3 = 0x6A3bAcAa6493734c1Ac221EBF42CF530A96C1e02;
    address constant XAUM_V3 = 0x5E82892d361A6C680027A97da2280064B8FC8A52;
    address constant SAFE = address(0x5AFE);
    address constant DEPLOYER = address(0xDE91);
    address constant BUYBACK = address(0xB0B0);
    address constant TEAM = address(0x7EA0);
    address constant DEAD = 0x000000000000000000000000000000000000dEaD;
    address constant CREATOR = address(0xC4EA70);
    address constant RECIPIENT = address(0xB1B1);
    address constant TRADER = address(0x7AADE);
    address constant USER = address(0x05E7);

    ArgusV6QuoteRegistry reg;
    ArgusV6LineControl lineControl;
    ArgusV6FeeRouter router;
    ArgusV6TokenFactory tokenFactory;
    ArgusV6PartsFactory partsFactory;
    ArgusV6HookFactory hookFactory;
    ArgusV6BasketFactory basketFactory;
    ArgusV6Zap zap;
    ArgusV6Portal portal;
    MockP1dLaneExecutor executor;
    P2bForkTrader trader;
    uint256 nonce;

    function setUp() public {
        vm.createSelectFork(ArcForkRpc.url(), FORK_BLOCK);
        assertEq(block.chainid, 5042);
        ArcUsdc.install();
        reg = new ArgusV6QuoteRegistry(SAFE, ARGUS);
        _registerRoutes();
        router = new ArgusV6FeeRouter(SAFE, PM, BUYBACK, TEAM);
        basketFactory = new ArgusV6BasketFactory(SAFE, IArgusV6QuoteRegistry(address(reg)));
        zap = new ArgusV6Zap(SAFE, PM, IArgusV6BasketFactory(address(basketFactory)));
        vm.startPrank(SAFE);
        reg.setBasketFactory(address(basketFactory));
        router.setBasketFactory(address(basketFactory));
        address[5] memory legs = [EURC_AERO, WETH_AERO, CIRBTC_V3, XAUM_V3, ARGUS_V3];
        for (uint256 i; i < 5; ++i) {
            zap.setPoolWhitelisted(legs[i], true);
        }
        vm.stopPrank();
        trader = new P2bForkTrader(PM);
        _deployLine();
    }

    function _registerRoutes() internal {
        ArgusV6UniV3TwapReader v3r = new ArgusV6UniV3TwapReader();
        ArgusV6AeroLiteTwapReader aero = new ArgusV6AeroLiteTwapReader();
        ArgusV6UniV4SpotReader v4r = new ArgusV6UniV4SpotReader();
        vm.startPrank(SAFE);
        reg.setPriceReader(Kinds.UNI_V3_TWAP, address(v3r));
        reg.setPriceReader(Kinds.AERO_LITE_TWAP, address(aero));
        reg.setPriceReader(Kinds.UNI_V4_SPOT, address(v4r));
        reg.setPriceVenue(UNI_V3_FACTORY, Kinds.UNI_V3_TWAP, true);
        reg.setPriceVenue(AERO_LITE_FACTORY, Kinds.AERO_LITE_TWAP, true);
        reg.setPriceVenue(address(PM), Kinds.UNI_V4_SPOT, true);
        reg.admitQuote(USDC, QuoteKind.TOKEN, true, 1e6, 0);
        reg.admitQuote(EURC, QuoteKind.TOKEN, false, 0.85e6, 0);
        reg.admitQuote(CIRBTC, QuoteKind.TOKEN, false, 1_000, 0);
        reg.admitQuote(XAUM, QuoteKind.TOKEN, false, 3e14, 0);
        reg.admitQuote(WETH, QuoteKind.TOKEN, false, 3e14, 0);
        reg.admitQuote(ARGUS, QuoteKind.TOKEN, false, 1e18, reg.FLAG_FEE_ON_TRANSFER());
        reg.setPricePools(WETH, _one(_twap(AERO_LITE_FACTORY, WETH_AERO)), 0);
        reg.setPricePools(
            EURC, _two(_twap(AERO_LITE_FACTORY, EURC_AERO), _v4(PoolKey(Currency.wrap(USDC), Currency.wrap(EURC), 500, 10, IHooks(address(0))))), 25
        );
        reg.setPricePools(CIRBTC, _two(_twap(UNI_V3_FACTORY, CIRBTC_V3), _twap(AERO_LITE_FACTORY, CIRBTC_AERO)), 25);
        reg.setPricePools(
            ARGUS, _two(_twap(UNI_V3_FACTORY, ARGUS_V3), _v4(PoolKey(Currency.wrap(USDC), Currency.wrap(ARGUS), 9_850, 99, IHooks(address(0))))), 500
        );
        reg.setPricePools(XAUM, _one(_twap(UNI_V3_FACTORY, XAUM_V3)), 0);
        vm.stopPrank();
    }

    function _deployLine() internal {
        lineControl = new ArgusV6LineControl(SAFE, address(0));
        // Delta D1 (I9): a new LineControl starts paused; the Safe opens launches (this fixture's §10 step 4).
        vm.prank(SAFE);
        lineControl.unpause();
        MockP1dCreatorRegistry creatorRegistry = new MockP1dCreatorRegistry();
        MockP1dTakeoverDesk desk = new MockP1dTakeoverDesk();
        executor = new MockP1dLaneExecutor();
        MockP1dIdentityClaims identity = new MockP1dIdentityClaims();
        MockLockVault vault = new MockLockVault();
        tokenFactory = new ArgusV6TokenFactory(DEPLOYER);
        partsFactory = new ArgusV6PartsFactory(DEPLOYER, address(PM), address(POSM), address(executor));
        hookFactory = new ArgusV6HookFactory(DEPLOYER);
        portal = new ArgusV6Portal(
            DEPLOYER, PM, POSM, UNIVERSAL_ROUTER, lineControl, IArgusV6QuoteRegistry(address(reg)), address(router)
        );
        vm.startPrank(DEPLOYER);
        tokenFactory.setPortal(address(portal));
        partsFactory.setPortal(address(portal));
        hookFactory.setPortal(address(portal));
        vm.stopPrank();
        creatorRegistry.setPortal(address(portal));
        creatorRegistry.setWiring(address(desk), address(identity));
        desk.setPortal(address(portal));
        desk.setRegistry(address(creatorRegistry));
        executor.setPortal(address(portal));
        executor.setLockVault(address(vault));
        identity.setPortal(address(portal));
        PortalWiring memory w = PortalWiring({
            tokenFactory: address(tokenFactory),
            partsFactory: address(partsFactory),
            hookFactory: address(hookFactory),
            laneExecutor: address(executor),
            creatorRegistry: address(creatorRegistry),
            takeoverDesk: address(desk),
            identityClaims: address(identity),
            lockVault: address(vault),
            basketFactory: address(basketFactory), // the REAL BasketFactory (P2b)
            zap: address(zap) // the REAL Zap (P2b)
        });
        vm.prank(DEPLOYER);
        portal.wire(w);
    }

    // ================================================================ helpers: routes
    function _twap(address factory, address pool) internal pure returns (PricePoolSpec memory s) {
        (s.factory, s.pool, s.twapWindow, s.minLiquidity) = (factory, pool, 600, 1);
    }

    function _v4(PoolKey memory key) internal pure returns (PricePoolSpec memory s) {
        (s.factory, s.v4Key, s.minLiquidity) = (address(PM), key, 1);
    }

    function _one(PricePoolSpec memory a) internal pure returns (PricePoolSpec[] memory s) {
        s = new PricePoolSpec[](1);
        s[0] = a;
    }

    function _two(PricePoolSpec memory a, PricePoolSpec memory b) internal pure returns (PricePoolSpec[] memory s) {
        s = new PricePoolSpec[](2);
        (s[0], s[1]) = (a, b);
    }

    // ================================================================ helpers: tokens and baskets
    function _deal(address t, address who, uint256 amount) internal {
        if (t == USDC) ArcUsdc.deal6(who, IERC20(USDC).balanceOf(who) + amount);
        else deal(t, who, IERC20(t).balanceOf(who) + amount);
    }

    /// @dev `usdEach` dollars (1e18) of each constituent per whole basket, at the registry's live price.
    function _units(address[] memory cs, uint256 usdEach) internal view returns (uint256[] memory us) {
        us = new uint256[](cs.length);
        for (uint256 i; i < cs.length; ++i) {
            (uint256 p,, bool ok) = reg.priceUsd(cs[i]);
            assertTrue(ok);
            us[i] = Math.mulDiv(usdEach, 10 ** reg.decimals(cs[i]), p);
        }
    }

    /// @dev R-BSK-2 through the real factory: the Safe holds and approves one basket's worth for the test transfer.
    function _create(address[] memory cs, uint256[] memory us, string memory sym) internal returns (ArgusV6Basket) {
        vm.startPrank(SAFE);
        for (uint256 i; i < cs.length; ++i) {
            vm.stopPrank();
            _deal(cs[i], SAFE, us[i]);
            vm.startPrank(SAFE);
            IERC20(cs[i]).approve(address(basketFactory), us[i]);
        }
        address b = basketFactory.create(cs, us, sym, sym);
        vm.stopPrank();
        return ArgusV6Basket(b);
    }

    function _pair(address x, address y) internal pure returns (address[] memory cs) {
        cs = new address[](2);
        (cs[0], cs[1]) = (x, y);
    }

    /// @dev Real mints only (never `deal` a basket: that would break its backing).
    function _mintBasket(ArgusV6Basket b, address who, uint256 amount) internal {
        uint256[] memory need = b.amountsFor(amount, true);
        address[] memory cs = b.constituents();
        for (uint256 i; i < cs.length; ++i) {
            _deal(cs[i], who, need[i]);
            vm.prank(who);
            IERC20(cs[i]).approve(address(b), need[i]);
        }
        vm.prank(who);
        b.mint(amount, who);
    }

    // ================================================================ helpers: launches
    function _params(address quote, bool quoteLow) internal returns (LaunchParams memory p) {
        ++nonce;
        p.name = "Basket Launch";
        p.symbol = "BSKL";
        p.partsSalt = keccak256(abi.encode("parts", nonce));
        p.buyTaxBps = 300;
        p.sellTaxBps = 500;
        p.alloc = [uint16(2_000), 2_000, 2_000, 2_000, 2_000];
        p.quote = quote;
        p.payout.mode = PayoutMode.WALLET;
        p.payout.wallet = address(0xC0FFEE);
        p.maxSeedQuote = type(uint256).max;
        p.maxLaunchFee = type(uint256).max;
        p.deadline = vm.getBlockTimestamp() + 1 hours;
        for (uint256 i;; ++i) {
            bytes32 s = keccak256(abi.encode("token", nonce, i));
            if ((quote < portal.predictToken(CREATOR, s, p.name, p.symbol)) == quoteLow) {
                p.tokenSalt = s;
                break;
            }
        }
        (p.expectedTermsHash,,,,) = portal.previewTerms(quote, p.buyTaxBps, p.sellTaxBps, p.alloc);
        HookLine memory l = HookLine({
            portal: address(portal),
            hookFactory: address(hookFactory),
            partsFactory: address(partsFactory),
            poolManager: address(PM),
            positionManager: address(POSM),
            feeRouter: address(router),
            laneExecutor: address(executor),
            quoteRegistry: address(reg)
        });
        bytes32 h = HookSaltMiner.hookInitCodeHash(l, CREATOR, p.partsSalt, quote, p.buyTaxBps, p.sellTaxBps);
        (p.hookSalt,) = HookSaltMiner.mine(address(hookFactory), h, 0);
    }

    /// @dev The site zaps first (R-BSK-6 seed note): the creator mints the basket it launches with.
    function _launch(ArgusV6Basket b, bool quoteLow, uint256 openingBuy) internal returns (address token) {
        LaunchParams memory p = _params(address(b), quoteLow);
        if (openingBuy != 0) {
            p.openingBuyQuote = openingBuy;
            p.openingBuyRecipient = RECIPIENT;
            p.minTokensOut = 1;
        }
        _mintBasket(b, CREATOR, openingBuy + 1e18);
        vm.prank(CREATOR);
        IERC20(address(b)).approve(address(portal), type(uint256).max);
        vm.prank(CREATOR, CREATOR);
        token = portal.launch(p);
    }

    function _key(address token) internal view returns (PoolKey memory k, bool q0) {
        LaunchRecord memory r = portal.launches(token);
        q0 = !r.tokenIsToken0;
        k = PoolKey(
            Currency.wrap(q0 ? r.quote : token),
            Currency.wrap(q0 ? token : r.quote),
            LPFeeLibrary.DYNAMIC_FEE_FLAG,
            200,
            IHooks(r.hook)
        );
    }

    /// @dev A public swap through the trader; basket input is minted for real first.
    function _swap(address token, bool isBuy, int256 amount) internal returns (BalanceDelta d, uint256 gasUsed) {
        (PoolKey memory k, bool q0) = _key(token);
        ArgusV6Basket b = ArgusV6Basket(portal.launches(token).quote);
        // forge-lint: disable-next-line(unsafe-typecast)
        if (isBuy) _mintBasket(b, TRADER, uint256(-amount));
        vm.startPrank(TRADER, TRADER);
        IERC20(address(b)).approve(address(trader), type(uint256).max);
        IERC20(token).approve(address(trader), type(uint256).max);
        SwapParams memory sp;
        sp.zeroForOne = isBuy == q0;
        sp.amountSpecified = amount;
        sp.sqrtPriceLimitX96 = sp.zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        uint256 g = gasleft();
        d = trader.swap(k, sp);
        gasUsed = g - gasleft();
        vm.stopPrank();
    }

    function _mcap(int24 t, bool q0, uint256 priceUsd) internal pure returns (uint256) {
        uint256 tokenPrice = ArgusV6PriceMath.usdPerWholeToken(TickMath.getSqrtPriceAtTick(t), !q0, 18, 18);
        return tokenPrice * 1e9 * priceUsd / 1e18;
    }

    // ================================================================ create, launch, trade (R-BSK-2, R-BSK-4, R-POR-4)
    /// @notice R-BSK-2 / R-BSK-3 / R-BSK-4 / R-POR-4 / R-POR-6 / R-MCAP-6 on Arc, USDC/EURC 50/50 ($0.50 each at the pin),
    ///         both token orderings: the Safe creates the basket (test transfers on the real USDC and EURC), it is
    ///         admitted as BASKET; `previewTerms` hashes `basketCompositionHash` and the live basket price source; the
    ///         seed is $0.01 of basket at `priceUsd(basket)` rounded up and is burned; the start / bond market caps are
    ///         anchored at the basket price within one tick spacing; public buys and sells pay their tax in the basket.
    function test_fork_R_BSK_4_usdcEurcCreateLaunchTrade() public {
        address[] memory cs = _pair(USDC, EURC);
        ArgusV6Basket b = _create(cs, _units(cs, 0.5e18), "UE50");
        assertTrue(basketFactory.isBasket(address(b)));
        assertEq(uint8(reg.kind(address(b))), uint8(QuoteKind.BASKET));
        // R-POR-8 with the REAL BasketFactory and Zap wired: every basket and the Zap are reserved.
        assertTrue(portal.isReserved(address(0x1), address(b)));
        assertTrue(portal.isReserved(address(0x1), address(zap)));
        assertTrue(portal.isReserved(address(0x1), address(basketFactory)));
        (uint256 price,, bool ok) = reg.priceUsd(address(b));
        assertTrue(ok);
        emit log_named_uint("USDC/EURC basket priceUsd (1e18)", price);
        assertApproxEqRel(price, 1e18, 0.001e18);
        for (uint256 o; o < 2; ++o) {
            (bytes32 h, uint256 seed, uint16 tb, uint256 fee, uint256 used) =
                portal.previewTerms(address(b), 300, 500, _alloc());
            assertEq(used, price);
            assertEq(seed, FullMath.mulDivRoundingUp(1e16, 1e18, price), "R-POR-6: $0.01 of basket, rounded up");
            assertEq(
                h,
                keccak256(
                    abi.encode(
                        uint256(9), tb, fee, address(b), uint8(18), reg.priceSourceHash(address(b)),
                        reg.minCrankRaw(address(b)), uint256(2_500e18), uint256(45_000e18),
                        reg.basketCompositionHash(address(b)), uint256(1), uint16(300), uint16(500), _alloc()
                    )
                ),
                "R-POR-4 with basketCompositionHash"
            );
            address token = _launch(b, o == 0, 100e18);
            LaunchRecord memory r = portal.launches(token);
            (, bool q0) = _key(token);
            assertEq(q0, o == 0);
            assertEq(r.quote, address(b));
            assertGt(IERC20(token).balanceOf(DEAD), 0, "seed tokens burned");
            assertGt(IERC20(token).balanceOf(RECIPIENT), 0, "opening buy delivered");
            assertEq(IERC20(address(b)).balanceOf(address(portal)), 0);
            uint256 ms = _mcap(r.tickStart, q0, price);
            uint256 mb = _mcap(r.tickBond, q0, price);
            emit log_named_uint("basket launch start mcap (USD 1e18)", ms);
            emit log_named_uint("basket launch bond-tick mcap (USD 1e18)", mb);
            assertGe(ms, 2_500e18);
            assertLe(ms, 2_500e18 * 1_020_310 / 1_000_000);
            assertLe(mb, 45_000e18);
            assertGe(mb, 45_000e18 * 980_190 / 1_000_000);
            // Public trades after the surcharge window: exact tax, booked in the basket.
            vm.warp(vm.getBlockTimestamp() + 3);
            vm.roll(vm.getBlockNumber() + 1);
            vm.recordLogs();
            (BalanceDelta d,) = _swap(token, true, -int256(50e18));
            (uint256 fee1,) = _feeBooked(vm.getRecordedLogs(), r.hook);
            assertEq(fee1, (uint256(50e18) * 300 + 9_999) / 10_000, "3% of the basket in");
            // forge-lint: disable-next-line(unsafe-typecast)
            uint256 bought = uint256(uint128(q0 ? d.amount1() : d.amount0()));
            // forge-lint: disable-next-line(unsafe-typecast)
            _swap(token, false, -int256(bought));
            assertGt(PM.balanceOf(address(router), Currency.wrap(address(b)).toId()), 0, "fees as basket 6909");
        }
    }

    /// @notice R-MCAP-6 / R-MCAP-7 on a basket: a buy that takes the price past $45,000 of market cap at the basket's
    ///         composed shared bond price latches `bonded` on the next block's public swap; the latch reads the
    ///         constituents' shared prices (R-QR-7) and the `Bonded` mcap is at least $45,000.
    function test_fork_R_MCAP_6_basketBonds() public {
        address[] memory cs = _pair(USDC, EURC);
        ArgusV6Basket b = _create(cs, _units(cs, 0.5e18), "UE50");
        for (uint256 o; o < 2; ++o) {
            address token = _launch(b, o == 0, 0);
            address hook = portal.launches(token).hook;
            vm.warp(vm.getBlockTimestamp() + 3);
            vm.roll(vm.getBlockNumber() + 1);
            _swap(token, true, -int256(60_000e18));
            assertFalse(ArgusV6TaxHook(hook).bonded(), "the block-opening tick decides");
            vm.roll(vm.getBlockNumber() + 1);
            vm.warp(vm.getBlockTimestamp() + 1);
            vm.recordLogs();
            _swap(token, true, -int256(1e18));
            assertTrue(ArgusV6TaxHook(hook).bonded());
            Vm.Log[] memory logs = vm.getRecordedLogs();
            bool seen;
            for (uint256 i; i < logs.length; ++i) {
                if (logs[i].emitter == hook && logs[i].topics[0] == IArgusV6TaxHook.Bonded.selector) {
                    (, uint256 mcap, uint256 qp) = abi.decode(logs[i].data, (int24, uint256, uint256));
                    emit log_named_uint("Bonded mcap (USD 1e18)", mcap);
                    emit log_named_uint("Bonded basket price (USD 1e18)", qp);
                    assertGe(mcap, 45_000e18);
                    seen = true;
                }
            }
            assertTrue(seen);
        }
    }

    // ================================================================ router unwrap (R-BSK-6)
    /// @notice R-BSK-6 on Arc: the launch's basket fees (6909 at the router) are redeemed into REAL USDC and EURC and
    ///         split 80/20; both wallets withdraw constituents, never basket tokens.
    function test_fork_R_BSK_6_routerUnwrap() public {
        address[] memory cs = _pair(USDC, EURC);
        ArgusV6Basket b = _create(cs, _units(cs, 0.5e18), "UE50");
        address token = _launch(b, true, 0);
        vm.warp(vm.getBlockTimestamp() + 3);
        vm.roll(vm.getBlockNumber() + 1);
        _swap(token, true, -int256(1_000e18));
        router.redeem(address(b));
        uint256 held = IERC20(address(b)).balanceOf(address(router));
        assertGt(held, 0);
        uint256 g = gasleft();
        router.distribute(address(b));
        emit log_named_uint("router unwrap gas (USDC/EURC, real tokens)", g - gasleft());
        assertEq(IERC20(address(b)).balanceOf(address(router)), 0);
        uint256 usdcOwed = router.pending(RouterLeg.BUYBACK, USDC) + router.pending(RouterLeg.TEAM, USDC);
        uint256 eurcOwed = router.pending(RouterLeg.BUYBACK, EURC) + router.pending(RouterLeg.TEAM, EURC);
        uint256[] memory out = b.amountsFor(held, false);
        assertEq(usdcOwed, out[0]);
        assertEq(eurcOwed, out[1]);
        router.withdraw(RouterLeg.BUYBACK, USDC);
        router.withdraw(RouterLeg.TEAM, EURC);
        assertGt(IERC20(USDC).balanceOf(BUYBACK), 0);
        assertGt(IERC20(EURC).balanceOf(TEAM), 0);
        assertEq(IERC20(address(b)).balanceOf(BUYBACK) + IERC20(address(b)).balanceOf(TEAM), 0);
    }

    // ================================================================ zap (R-BSK-5)
    /// @notice R-BSK-5 on Arc, USDC/EURC basket, both orderings: BUY with USDC (the EURC leg on the real Aero Lite pool,
    ///         per-leg minOut) and with EURC (the USDC leg on the same pool); SELL back to USDC. Every leftover returns to
    ///         the user in the same tx; the Zap ends holding nothing and with no allowance; no Argus fee.
    function test_fork_R_BSK_5_zapBuySellUsdcEurc() public {
        address[] memory cs = _pair(USDC, EURC);
        ArgusV6Basket b = _create(cs, _units(cs, 0.5e18), "UE50");
        for (uint256 o; o < 2; ++o) {
            address token = _launch(b, o == 0, 0);
            vm.warp(vm.getBlockTimestamp() + 3);
            vm.roll(vm.getBlockNumber() + 1);
            (PoolKey memory k,) = _key(token);
            // BUY with USDC: 100 baskets.
            uint256 tokensOut = _zapBuy(b, k, USDC, 100e18);
            assertGt(tokensOut, 0);
            // BUY with EURC.
            tokensOut += _zapBuy(b, k, EURC, 10e18);
            _assertZapEmpty(b, token);
            // SELL everything back to USDC.
            uint256 u0 = IERC20(USDC).balanceOf(USER);
            IArgusV6Zap.SellParams memory s;
            s.launchKey = k;
            s.tokensIn = IERC20(token).balanceOf(USER);
            s.minBasketOut = 1;
            s.outToken = USDC;
            s.legs = new IArgusV6Zap.Leg[](2);
            s.legs[1] = IArgusV6Zap.Leg(EURC_AERO, 0, 1);
            s.minOut = 1;
            s.recipient = USER;
            s.deadline = vm.getBlockTimestamp();
            vm.startPrank(USER, USER);
            IERC20(token).approve(address(zap), s.tokensIn);
            uint256 g = gasleft();
            uint256 out = zap.sell(s);
            emit log_named_uint("zap sell gas (USDC/EURC -> USDC)", g - gasleft());
            vm.stopPrank();
            assertEq(IERC20(USDC).balanceOf(USER) - u0, out);
            assertGt(out, 0);
            assertEq(IERC20(token).balanceOf(USER), 0);
            _assertZapEmpty(b, token);
        }
    }

    /// @notice R-BSK-5 / I-14 on Arc (R16a, mutants Z6 and Z9): a launch token sent to the Zap outside a zap is swept
    ///         back to the next buyer, so the Zap still ends the buy holding nothing; a sell with no out token delivers
    ///         every redeemed constituent to the named recipient, not to the caller.
    function test_fork_R_BSK_5_zapSweepsStrayAndPaysTheRecipient() public {
        address[] memory cs = _pair(USDC, EURC);
        ArgusV6Basket b = _create(cs, _units(cs, 0.5e18), "UE50");
        address token = _launch(b, true, 0);
        vm.warp(vm.getBlockTimestamp() + 3);
        vm.roll(vm.getBlockNumber() + 1);
        (PoolKey memory k,) = _key(token);
        _zapBuy(b, k, USDC, 10e18);
        // A stray launch token at the Zap; the next buy returns it to its caller.
        vm.prank(USER);
        assertTrue(IERC20(token).transfer(address(zap), 1e18));
        uint256 held = IERC20(token).balanceOf(USER);
        uint256 got = _zapBuy(b, k, USDC, 10e18);
        assertEq(IERC20(token).balanceOf(USER), held + got + 1e18, "the stray comes back with the buy");
        _assertZapEmpty(b, token);
        // SELL to the constituents themselves, for another recipient.
        address recipient = address(0xBEEF5);
        uint256 u0 = IERC20(USDC).balanceOf(USER);
        uint256 e0 = IERC20(EURC).balanceOf(USER);
        IArgusV6Zap.SellParams memory s;
        s.launchKey = k;
        s.tokensIn = IERC20(token).balanceOf(USER);
        s.minBasketOut = 1;
        s.recipient = recipient;
        s.deadline = vm.getBlockTimestamp();
        vm.startPrank(USER, USER);
        IERC20(token).approve(address(zap), s.tokensIn);
        uint256 baskets = zap.sell(s);
        vm.stopPrank();
        uint256[] memory out = b.amountsFor(baskets, false);
        assertEq(IERC20(cs[0]).balanceOf(recipient), out[0], "constituent 0 to the recipient");
        assertEq(IERC20(cs[1]).balanceOf(recipient), out[1], "constituent 1 to the recipient");
        assertEq(IERC20(USDC).balanceOf(USER), u0, "nothing to the caller");
        assertEq(IERC20(EURC).balanceOf(USER), e0, "nothing to the caller");
        _assertZapEmpty(b, token);
    }

    /// @notice R-BSK-5 per-leg `minOut`, the buy's `minTokensOut` and the sell's `minOut` on Arc's real pools: each is
    ///         enforced, and a refused zap moves nothing.
    function test_fork_R_BSK_5_zapSlippageBounds() public {
        address[] memory cs = _pair(USDC, EURC);
        ArgusV6Basket b = _create(cs, _units(cs, 0.5e18), "UE50");
        address token = _launch(b, true, 0);
        vm.warp(vm.getBlockTimestamp() + 3);
        vm.roll(vm.getBlockNumber() + 1);
        (PoolKey memory k,) = _key(token);
        uint256[] memory need = b.amountsFor(10e18, true);
        IArgusV6Zap.BuyParams memory p;
        p.launchKey = k;
        p.payToken = USDC;
        p.basketAmount = 10e18;
        p.legs = new IArgusV6Zap.Leg[](2);
        p.legs[1] = IArgusV6Zap.Leg(EURC_AERO, 6e6, need[1] * 10);
        p.payAmount = need[0] + 6e6;
        p.minTokensOut = 1;
        p.recipient = USER;
        p.deadline = vm.getBlockTimestamp();
        _deal(USDC, USER, p.payAmount);
        vm.startPrank(USER, USER);
        IERC20(USDC).approve(address(zap), type(uint256).max);
        vm.expectPartialRevert(IArgusV6Zap.LegSlippage.selector);
        zap.buy(p);
        p.legs[1].minOut = need[1];
        p.minTokensOut = type(uint256).max;
        // The P1b Arc USDC mock moves native balances by cheatcode, which a revert does not undo: re-fund each try.
        vm.stopPrank();
        ArcUsdc.deal6(USER, p.payAmount);
        vm.startPrank(USER, USER);
        vm.expectPartialRevert(IArgusV6Zap.Slippage.selector);
        zap.buy(p);
        p.minTokensOut = 1;
        vm.stopPrank();
        ArcUsdc.deal6(USER, p.payAmount);
        vm.startPrank(USER, USER);
        zap.buy(p);
        IArgusV6Zap.SellParams memory s;
        s.launchKey = k;
        s.tokensIn = IERC20(token).balanceOf(USER);
        s.minBasketOut = 1;
        s.outToken = USDC;
        s.legs = new IArgusV6Zap.Leg[](2);
        s.legs[1] = IArgusV6Zap.Leg(EURC_AERO, 0, 1);
        s.minOut = type(uint256).max;
        s.recipient = USER;
        s.deadline = vm.getBlockTimestamp();
        IERC20(token).approve(address(zap), type(uint256).max);
        vm.expectPartialRevert(IArgusV6Zap.Slippage.selector);
        zap.sell(s);
        s.minOut = 1;
        s.minBasketOut = type(uint256).max;
        vm.expectPartialRevert(IArgusV6Zap.Slippage.selector);
        zap.sell(s);
        s.minBasketOut = 1;
        s.legs[1].minOut = type(uint256).max;
        vm.expectPartialRevert(IArgusV6Zap.LegSlippage.selector);
        zap.sell(s);
        vm.stopPrank();
        // USDC is excluded only because the mock's cheatcode moves survive the reverts above (the reverted pulls look
        // "held"); the other three are real tokens and must be empty. `test_fork_R_BSK_5_zapBuySellUsdcEurc` checks USDC.
        assertEq(IERC20(EURC).balanceOf(address(zap)), 0);
        assertEq(IERC20(address(b)).balanceOf(address(zap)), 0);
        assertEq(IERC20(token).balanceOf(address(zap)), 0);
    }

    /// @dev Zap buy of `amount` baskets paying `pay`; the other constituent's leg on its whitelisted pool sized from the
    ///      registry price + 3%, minOut = exactly what the mint needs.
    function _zapBuy(ArgusV6Basket b, PoolKey memory k, address pay, uint256 amount) internal returns (uint256 out) {
        address[] memory cs = b.constituents();
        uint256[] memory need = b.amountsFor(amount, true);
        IArgusV6Zap.BuyParams memory p;
        p.launchKey = k;
        p.payToken = pay;
        p.basketAmount = amount;
        p.legs = new IArgusV6Zap.Leg[](cs.length);
        (uint256 payPrice,,) = reg.priceUsd(pay);
        uint8 payDec = reg.decimals(pay);
        for (uint256 i; i < cs.length; ++i) {
            if (cs[i] == pay) {
                p.payAmount += need[i];
                continue;
            }
            (uint256 cp,,) = reg.priceUsd(cs[i]);
            uint256 usd = Math.mulDiv(need[i], cp, 10 ** reg.decimals(cs[i]));
            uint256 amountIn = Math.mulDiv(usd * 103 / 100, 10 ** payDec, payPrice);
            p.legs[i] = IArgusV6Zap.Leg(_legPool(cs[i], pay), amountIn, need[i]);
            p.payAmount += amountIn;
        }
        p.minTokensOut = 1;
        p.recipient = USER;
        p.deadline = vm.getBlockTimestamp();
        // Surplus pay token the legs and the mint never use: it must come back in the same tx.
        uint256 surplus = 10 ** payDec;
        p.payAmount += surplus;
        _deal(pay, USER, p.payAmount);
        uint256 before = IERC20(pay).balanceOf(USER);
        vm.startPrank(USER, USER);
        IERC20(pay).approve(address(zap), p.payAmount);
        uint256 g = gasleft();
        out = zap.buy(p);
        emit log_named_uint(string.concat("zap buy gas, constituents: ", vm.toString(cs.length)), g - gasleft());
        vm.stopPrank();
        uint256 spent = before - IERC20(pay).balanceOf(USER);
        assertLe(spent, p.payAmount - surplus, "leftover pay token refunded");
        assertGt(spent, 0);
    }

    function _legPool(address c, address pay) internal pure returns (address) {
        address other = c == USDC ? pay : c;
        if (other == EURC) return EURC_AERO;
        if (other == WETH) return WETH_AERO;
        if (other == CIRBTC) return CIRBTC_V3;
        if (other == XAUM) return XAUM_V3;
        return ARGUS_V3;
    }

    function _assertZapEmpty(ArgusV6Basket b, address token) internal view {
        address[] memory cs = b.constituents();
        for (uint256 i; i < cs.length; ++i) {
            assertEq(IERC20(cs[i]).balanceOf(address(zap)), 0, "no constituent left in the Zap");
            assertEq(IERC20(cs[i]).allowance(address(zap), address(b)), 0, "no standing approval");
        }
        assertEq(IERC20(address(b)).balanceOf(address(zap)), 0);
        assertEq(IERC20(token).balanceOf(address(zap)), 0);
    }

    // ================================================================ USDC/ARGUS (ARGUS's route is admitted)
    /// @notice USDC/ARGUS 50/50 on Arc: ARGUS (fee-on-transfer only to and from its own v3 pool, R-QR-6 by name) passes
    ///         the factory's test transfer; the basket launches and trades; the Zap buys ARGUS on its v3 pool (the pool's
    ///         transfer tax comes off what the Zap receives; the leg's `minOut` sees the net). The router unwraps the
    ///         fees into USDC and ARGUS.
    function test_fork_usdcArgusBasket() public {
        address[] memory cs = _pair(USDC, ARGUS);
        ArgusV6Basket b = _create(cs, _units(cs, 0.5e18), "UA50");
        (uint256 price,, bool ok) = reg.priceUsd(address(b));
        assertTrue(ok);
        emit log_named_uint("USDC/ARGUS basket priceUsd (1e18)", price);
        address token = _launch(b, true, 10e18);
        vm.warp(vm.getBlockTimestamp() + 3);
        vm.roll(vm.getBlockNumber() + 1);
        _swap(token, true, -int256(100e18));
        router.redeem(address(b));
        router.distribute(address(b));
        assertGt(router.pending(RouterLeg.BUYBACK, ARGUS), 0, "router unwrap into ARGUS");
        (PoolKey memory k,) = _key(token);
        uint256 out = _zapBuyArgus(b, k);
        assertGt(out, 0);
        _assertZapEmpty(b, token);
    }

    /// @dev ARGUS is taxed when it leaves its v3 pool, so the leg is sized with 15% headroom.
    function _zapBuyArgus(ArgusV6Basket b, PoolKey memory k) internal returns (uint256 out) {
        uint256[] memory need = b.amountsFor(10e18, true);
        (uint256 ap,,) = reg.priceUsd(ARGUS);
        uint256 legIn = Math.mulDiv(Math.mulDiv(need[1], ap, 1e18) * 115 / 100, 1e6, 1e18);
        IArgusV6Zap.BuyParams memory p;
        p.launchKey = k;
        p.payToken = USDC;
        p.basketAmount = 10e18;
        p.legs = new IArgusV6Zap.Leg[](2);
        p.legs[1] = IArgusV6Zap.Leg(ARGUS_V3, legIn, need[1]);
        p.payAmount = need[0] + legIn;
        p.minTokensOut = 1;
        p.recipient = USER;
        p.deadline = vm.getBlockTimestamp();
        _deal(USDC, USER, p.payAmount);
        vm.startPrank(USER, USER);
        IERC20(USDC).approve(address(zap), p.payAmount);
        out = zap.buy(p);
        vm.stopPrank();
    }

    // ================================================================ BSK-3 engineering cap: measurements
    /// @notice R-BSK-1 gas note / BSK-3: at 2, 3 and 4 constituents (EURC, WETH, cirBTC, XAUM: every one a real pool
    ///         read), the WORST bond-refresh swap on a basket-quoted pool (the hook's refresh is due AND every
    ///         constituent's shared price is stale), against the same swap with fresh constituent prices and with no
    ///         refresh due; plus mint, redeem, router unwrap, zap buy and zap sell. The 4-constituent basket is built
    ///         directly (the factory's cap refuses it) and admitted by pranking the factory: a measurement-only bypass.
    function test_fork_BSK_3_constituentCapGasTable() public {
        address[4] memory all = [EURC, WETH, CIRBTC, XAUM];
        for (uint256 n = 2; n <= 4; ++n) {
            address[] memory cs = new address[](n);
            for (uint256 i; i < n; ++i) {
                cs[i] = all[i];
            }
            uint256 snap = vm.snapshotState();
            _measure(cs);
            vm.revertToState(snap);
        }
    }

    function _measure(address[] memory cs) internal {
        uint256 n = cs.length;
        uint256[] memory us = _units(cs, 1e18);
        ArgusV6Basket b;
        if (n <= basketFactory.MAX_CONSTITUENTS()) {
            b = _create(cs, us, "CAP");
        } else {
            b = new ArgusV6Basket(cs, us, "CAP4", "CAP4");
            vm.prank(address(basketFactory));
            reg.admitBasket(address(b));
            vm.mockCall(
                address(basketFactory), abi.encodeCall(IArgusV6BasketFactory.isBasket, (address(b))), abi.encode(true)
            );
        }
        string memory tag = string.concat(" [", vm.toString(n), " constituents]");
        // mint / redeem with real tokens.
        uint256[] memory need = b.amountsFor(10e18, true);
        for (uint256 i; i < n; ++i) {
            _deal(cs[i], USER, need[i]);
            vm.prank(USER);
            IERC20(cs[i]).approve(address(b), need[i]);
        }
        vm.prank(USER);
        uint256 g = gasleft();
        b.mint(10e18, USER);
        emit log_named_uint(string.concat("mint gas", tag), g - gasleft());
        vm.prank(USER);
        g = gasleft();
        b.redeem(5e18, USER);
        emit log_named_uint(string.concat("redeem gas", tag), g - gasleft());

        address token = _launch(b, true, 0);
        address hook = portal.launches(token).hook;
        vm.warp(vm.getBlockTimestamp() + 3);
        vm.roll(vm.getBlockNumber() + 1);
        _swap(token, true, -int256(100e18));

        // Far from the bond: the refresh interval is 1,200 blocks. Make it due and every shared price stale.
        vm.roll(vm.getBlockNumber() + 1_201);
        vm.warp(vm.getBlockTimestamp() + 610);
        // Each measured swap runs as in a fresh transaction: every account it can touch is cooled first (the earlier
        // reads in this test would otherwise leave the pools and readers warm and understate the refresh).
        _mintBasket(b, TRADER, 3e18);
        uint256 s = vm.snapshotState();
        _cool(b, token);
        (, uint256 worst) = _swapCold(token, 1e18);
        (, uint256 refreshedAt) = ArgusV6TaxHook(hook).bondTickLive();
        assertEq(refreshedAt, vm.getBlockNumber(), "the worst swap refreshed the level");
        vm.revertToState(s);
        for (uint256 i; i < n; ++i) {
            reg.refreshBondPrice(cs[i]);
        }
        _cool(b, token);
        (, uint256 freshPrices) = _swapCold(token, 1e18);
        vm.revertToState(s);
        ArgusV6TaxHook(hook).refreshBond();
        _cool(b, token);
        (, uint256 noRefresh) = _swapCold(token, 1e18);
        emit log_named_uint(string.concat("swap gas, refresh due + every constituent stale", tag), worst);
        emit log_named_uint(string.concat("swap gas, refresh due + fresh constituent prices", tag), freshPrices);
        emit log_named_uint(string.concat("swap gas, no refresh due", tag), noRefresh);
        emit log_named_uint(string.concat("WORST REFRESH ADDS (stale - no refresh)", tag), worst - noRefresh);
        if (n <= basketFactory.MAX_CONSTITUENTS()) assertLe(worst - noRefresh, 400_000, "BSK-3 cap rule");

        // Router unwrap with real tokens.
        router.redeem(address(b));
        g = gasleft();
        router.distribute(address(b));
        emit log_named_uint(string.concat("router unwrap gas", tag), g - gasleft());

        // Zap buy (USDC in, one leg per constituent) and sell (back to USDC).
        (PoolKey memory k,) = _key(token);
        _zapBuy(b, k, USDC, 10e18);
        IArgusV6Zap.SellParams memory sp;
        sp.launchKey = k;
        sp.tokensIn = IERC20(token).balanceOf(USER);
        sp.minBasketOut = 1;
        sp.outToken = USDC;
        sp.legs = new IArgusV6Zap.Leg[](n);
        for (uint256 i; i < n; ++i) {
            sp.legs[i] = IArgusV6Zap.Leg(_legPool(cs[i], USDC), 0, 1);
        }
        sp.minOut = 1;
        sp.recipient = USER;
        sp.deadline = vm.getBlockTimestamp();
        vm.startPrank(USER, USER);
        IERC20(token).approve(address(zap), sp.tokensIn);
        g = gasleft();
        zap.sell(sp);
        emit log_named_uint(string.concat("zap sell gas", tag), g - gasleft());
        vm.stopPrank();
        _assertZapEmpty(b, token);
    }

    /// @dev A buy of `amount` basket the TRADER already holds (no mint inside the measured window).
    function _swapCold(address token, uint256 amount) internal returns (BalanceDelta d, uint256 gasUsed) {
        (PoolKey memory k, bool q0) = _key(token);
        SwapParams memory sp;
        sp.zeroForOne = q0;
        // forge-lint: disable-next-line(unsafe-typecast)
        sp.amountSpecified = -int256(amount);
        sp.sqrtPriceLimitX96 = q0 ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        vm.startPrank(TRADER, TRADER);
        uint256 g = gasleft();
        d = trader.swap(k, sp);
        gasUsed = g - gasleft();
        vm.stopPrank();
    }

    /// @dev Cold-start every account a basket-pool swap can reach: the v4 stack, the launch's contracts, the registry,
    ///      the readers, every route pool and every constituent.
    function _cool(ArgusV6Basket b, address token) internal {
        LaunchRecord memory r = portal.launches(token);
        address[22] memory a = [
            address(PM), address(trader), r.hook, r.escrow, r.locker, token, address(b), address(reg), address(router),
            reg.priceReader(Kinds.UNI_V3_TWAP), reg.priceReader(Kinds.AERO_LITE_TWAP),
            reg.priceReader(Kinds.UNI_V4_SPOT), EURC_AERO, WETH_AERO, CIRBTC_V3, CIRBTC_AERO, XAUM_V3, ARGUS_V3,
            EURC, WETH, CIRBTC, XAUM
        ];
        for (uint256 i; i < a.length; ++i) {
            vm.cool(a[i]);
        }
        vm.cool(USDC);
        vm.cool(ARGUS);
        vm.cool(address(executor));
    }

    // ================================================================ helpers
    function _alloc() internal pure returns (uint16[5] memory) {
        return [uint16(2_000), 2_000, 2_000, 2_000, 2_000];
    }

    function _feeBooked(Vm.Log[] memory logs, address hook) internal pure returns (uint256 fee, uint256 surcharge) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == hook && logs[i].topics[0] == IArgusV6TaxHook.FeeBooked.selector) {
                (,, fee,,,, surcharge) =
                    abi.decode(logs[i].data, (bool, bool, uint256, uint256, uint256, uint256, uint256));
                return (fee, surcharge);
            }
        }
        revert("no FeeBooked");
    }
}
