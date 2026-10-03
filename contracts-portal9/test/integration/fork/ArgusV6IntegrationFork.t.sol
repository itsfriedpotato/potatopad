// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {ArgusV6Escrow} from "../../../src/ArgusV6Escrow.sol";
import {ArgusV6AeroLiteTwapReader} from "../../../src/readers/ArgusV6AeroLiteTwapReader.sol";
import {ArgusV6UniV4SpotReader} from "../../../src/readers/ArgusV6UniV4SpotReader.sol";
import {ArgusV6PriceVenueKinds as Kinds} from "../../../src/libraries/ArgusV6PriceVenueKinds.sol";
import {LaunchParams, PayoutConfig, PayoutMode, QuoteKind, PricePoolSpec} from "../../../src/types/ArgusV6Types.sol";
import {ArcUsdc} from "../../arc/ArcUsdcPrecompiles.sol";
import {P1dTrader} from "../../p1d/P1dBase.sol";
import {IntegrationBase, Create2Deployer} from "../IntegrationBase.sol";
import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {LPFeeLibrary} from "v4-core/libraries/LPFeeLibrary.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {ArgusV6Portal} from "../../../src/ArgusV6Portal.sol";
import {ArgusV6TokenFactory} from "../../../src/factories/ArgusV6TokenFactory.sol";
import {ArgusV6PartsFactory} from "../../../src/factories/ArgusV6PartsFactory.sol";
import {ArgusV6HookFactory} from "../../../src/factories/ArgusV6HookFactory.sol";
import {ArgusV6QuoteRegistry} from "../../../src/ArgusV6QuoteRegistry.sol";
import {ArgusV6LineControl} from "../../../src/ArgusV6LineControl.sol";
import {ArgusV6FeeRouter} from "../../../src/ArgusV6FeeRouter.sol";
import {ArgusV6LaneExecutor} from "../../../src/ArgusV6LaneExecutor.sol";
import {ArgusV6Locker} from "../../../src/ArgusV6Locker.sol";
import {ArgusV6Fees} from "../../../src/libraries/ArgusV6Fees.sol";
import {IArgusV6LaneExecutor} from "../../../src/interfaces/IArgusV6LaneExecutor.sol";
import {IArgusV6Escrow} from "../../../src/interfaces/IArgusV6Escrow.sol";
import {IArgusV6TaxHook} from "../../../src/interfaces/IArgusV6TaxHook.sol";
import {IArgusV6QuoteRegistry} from "../../../src/interfaces/IArgusV6QuoteRegistry.sol";
import {PortalWiring} from "../../../src/interfaces/IArgusV6Portal.sol";
import {
    LaunchParams,
    LaunchRecord,
    PayoutMode,
    QuoteKind,
    PricePoolSpec,
    Lane,
    CrankGroup,
    SkipReason
} from "../../../src/types/ArgusV6Types.sol";
import {HookSaltMiner, HookLine} from "../../../script/HookSaltMiner.sol";
import {MockLockVault} from "../../mocks/MockLockVault.sol";
import {P1dForkTrader} from "../../p1d/fork/ArgusV6P1dFork.t.sol";
import {
    MockP1dCreatorRegistry,
    MockP1dTakeoverDesk,
    MockP1dIdentityClaims,
    MockP1dBasketFactory
} from "../../p1d/mocks/P1dMocks.sol";

/// @notice R11c Arc mainnet fork, block 23,926,200 (the P1a-P1d pin): the REAL line deployed through Arc's REAL CREATE2
///         deployer `0x4e59…956c` in §10 order, cross-checked, on Arc's REAL PoolManager `0x8366…0951` and
///         PositionManager `0x6049…f82b`, EURC priced from Arc's real pools (Aero Lite TWAP + v4 cross-check, R-QR-4).
///         USDC runs through the P1b Arc precompile mocks. Launch (WALLET, SPLIT 10, IDENTITY) -> public trade -> a
///         2-of-3 identity claim on EURC through the REAL IdentityClaims, CreatorRegistry and escrow.
contract ArgusV6IntegrationForkTest is IntegrationBase {
    uint256 constant FORK_BLOCK = 23_926_200;
    IPoolManager constant PM = IPoolManager(0x8366a39CC670B4001A1121B8F6A443A643e40951);
    IPositionManager constant POSM = IPositionManager(0x6049c9a0e26405C0985f9E3685C87d0aE917f82B);
    address constant EURC = 0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1;
    address constant AERO_LITE_FACTORY = 0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03;
    address constant EURC_AERO = 0xbe080aC37ad1305DFCc9521F5e6F68CFDc41B7fa;
    address constant TRADER = address(0x7AADE);
    address constant ID_RECIPIENT = address(0x1D1D);
    uint256 constant SUBJECT = 1_234_567_890;

    function setUp() public {
        vm.createSelectFork(vm.envOr("ARC_RPC_URL", string("https://arc.drpc.org")), FORK_BLOCK);
        assertEq(vm.getChainId(), 5042);
        assertGt(CREATE2_DEPLOYER.code.length, 0, "Arc has the canonical CREATE2 deployer (10 step 2)");
        ArcUsdc.install();
        pm = PM;
        posm = POSM;
        trader = new P1dTrader(PM);
        _bringUp();
    }

    /// @dev §10 step 4 / step 10 on Arc: the Aero Lite TWAP and v4 spot readers and venues; USDC (USD) and EURC with
    ///      its R-QR-4 route (the P1d fork's configuration).
    function _configureQuotes() internal override {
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
    }

    function _give(address asset, address who, uint256 amount) internal override {
        if (asset == USDC) ArcUsdc.deal6(who, amount);
        else deal(asset, who, IERC20(asset).balanceOf(who) + amount);
    }

    /// @notice Launch -> trade -> identity claim on EURC through the real Portal and the real P2/P3 contracts; the three
    ///         payout modes' launch gas on Arc (via-IR) against §9.2; Arc's block gas limit.
    function test_fork_e2e_eurcLaunchTradeIdentityClaim() public {
        assertEq(block.gaslimit, 30_000_000, "Arc block gas limit");
        PayoutConfig[3] memory modes = [_wallet(address(0xC0FFEE)), _split(10, 0), _identity(X, SUBJECT)];
        string[3] memory names = ["WALLET", "SPLIT(10)", "IDENTITY"];
        address idToken;
        for (uint256 m; m < 3; ++m) {
            LaunchParams memory p = _params(CREATOR, EURC, modes[m]);
            (address token, uint256 g) = _launch(p, CREATOR);
            emit log_named_uint(string.concat("fork launch gas, EURC, ", names[m]), g);
            assertLe(g, 12_000_000, "typical launch <= 12M (9.2)");
            assertEq(registry.escrowOf(token), portal.launches(token).escrow);
            assertEq(registry.creatorOfRecord(token), CREATOR);
            assertEq(uint8(registry.configOf(token).mode), uint8(modes[m].mode));
            if (modes[m].mode == PayoutMode.IDENTITY) idToken = token;
        }

        // Public trading after the snipe window books the identity lane in EURC (6909 claims on Arc's PoolManager).
        vm.warp(vm.getBlockTimestamp() + 1 hours);
        _trade(idToken, TRADER, 500e6);
        ArgusV6Escrow esc = _escrow(idToken);
        bytes32 key = ic.identityKey(X, SUBJECT);
        uint256 owed = esc.identityOwed(key);
        assertGt(owed, 0, "the hook booked the creator lane");
        assertEq(IERC20(EURC).balanceOf(address(esc)), 0, "held as 6909 claims, not EURC");

        uint256 g2 = gasleft();
        _claim(X, SUBJECT, ID_RECIPIENT, _one(idToken));
        emit log_named_uint("fork identity claim gas (EURC, 1 token, 2-of-3)", g2 - gasleft());
        assertEq(IERC20(EURC).balanceOf(ID_RECIPIENT), owed, "paid in EURC through one PoolManager unlock");
        assertEq(esc.identityOwed(key), 0);
        assertTrue(ic.claimedFrom(idToken));
        assertEq(registry.lastActive(idToken), vm.getBlockTimestamp(), "an identity claim counts (R-CR-7)");
        assertEq(ic.nonceOf(key), 1);
    }
}

/// @notice R10c on Arc mainnet fork block 23,926,200 (the P1a-P4 pin): the REAL Portal, factories, per-launch contracts
///         and the REAL `ArgusV6LaneExecutor` (through Arc's CREATE2 deployer `0x4e59…956c`, explicit `deployer`) on
///         Arc's PoolManager `0x8366…0951` and PositionManager `0x6049…f82b`, with EURC priced by the real QuoteRegistry
///         from Arc's pools (the P1d fork route). Mocks: CreatorRegistry, TakeoverDesk, IdentityClaims, BasketFactory,
///         lock vault. A real Portal launch on EURC (3%/5%), public trades, then a BUY and a LIQUIDITY crank:
///         - each from the same post-trade state, gas logged beside R10b's (P4a fork, the Portal stood in for);
///         - then in sequence (BUY, K blocks, LIQUIDITY, trades, `crank`), both orderings.
contract ArgusV6LaneExecutorIntegrationForkTest is Test {
    using StateLibrary for IPoolManager;

    uint256 constant FORK_BLOCK = 23_926_200;
    IPoolManager constant PM = IPoolManager(0x8366a39CC670B4001A1121B8F6A443A643e40951);
    IPositionManager constant POSM = IPositionManager(0x6049c9a0e26405C0985f9E3685C87d0aE917f82B);
    address constant UNIVERSAL_ROUTER = 0x4fcA4a51Ab4F23A7447b3284fBd7D73289A89Fb1;
    address constant USDC = 0x3600000000000000000000000000000000000000;
    address constant EURC = 0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1;
    address constant AERO_LITE_FACTORY = 0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03;
    address constant EURC_AERO = 0xbe080aC37ad1305DFCc9521F5e6F68CFDc41B7fa;
    address constant SAFE = address(0x5AFE);
    address constant DEPLOYER = address(0xDE91);
    address constant BUYBACK = address(0xB0B0);
    address constant TEAM = address(0x7EA0);
    address constant DEAD = 0x000000000000000000000000000000000000dEaD;
    address constant CREATOR = address(0xC4EA70);
    address constant TRADER = address(0x7AADE);
    address constant KEEPER = address(0x4EE9E7);

    ArgusV6QuoteRegistry reg;
    ArgusV6LineControl lineControl;
    ArgusV6FeeRouter router;
    ArgusV6TokenFactory tokenFactory;
    ArgusV6PartsFactory partsFactory;
    ArgusV6HookFactory hookFactory;
    ArgusV6Portal portal;
    ArgusV6LaneExecutor ex;
    MockLockVault vault;
    MockP1dCreatorRegistry creatorRegistry;
    P1dForkTrader trader;
    uint256 nonce;

    function setUp() public {
        vm.createSelectFork(vm.envOr("ARC_RPC_URL", string("https://arc.drpc.org")), FORK_BLOCK);
        assertEq(block.chainid, 5042);
        assertGt(Create2Deployer.ADDR.code.length, 0, "Arc has the canonical CREATE2 deployer");
        ArcUsdc.install();
        trader = new P1dForkTrader(PM);

        // §10 step 3, in order.
        lineControl = new ArgusV6LineControl(SAFE, address(0)); // 1
        reg = new ArgusV6QuoteRegistry(SAFE, address(0)); // 2
        router = new ArgusV6FeeRouter(SAFE, PM, BUYBACK, TEAM); // 3
        vault = new MockLockVault(); // 4
        bytes memory init =
            abi.encodePacked(type(ArgusV6LaneExecutor).creationCode, abi.encode(PM, POSM, vault, DEPLOYER));
        bytes32 salt = keccak256("argus.v6.laneExecutor");
        ex = ArgusV6LaneExecutor(Create2Deployer.deploy(salt, init)); // 5
        assertEq(address(ex), Create2Deployer.predict(salt, init));
        MockP1dIdentityClaims identity = new MockP1dIdentityClaims(); // 6
        creatorRegistry = new MockP1dCreatorRegistry(); // 7
        MockP1dTakeoverDesk desk = new MockP1dTakeoverDesk(); // 8
        tokenFactory = new ArgusV6TokenFactory(DEPLOYER); // 9
        partsFactory = new ArgusV6PartsFactory(DEPLOYER, address(PM), address(POSM), address(ex));
        hookFactory = new ArgusV6HookFactory(DEPLOYER);
        ArgusV6AeroLiteTwapReader aero = new ArgusV6AeroLiteTwapReader(); // 10
        ArgusV6UniV4SpotReader v4r = new ArgusV6UniV4SpotReader();
        MockP1dBasketFactory basketFactory = new MockP1dBasketFactory();
        portal = new ArgusV6Portal( // 11
            DEPLOYER,
            PM,
            POSM,
            UNIVERSAL_ROUTER,
            lineControl,
            IArgusV6QuoteRegistry(address(reg)),
            address(router)
        );

        // §10 step 4: the P1d fork's EURC route.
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

        // §10 step 2: the one-shot setters, then the cross-check against the real executor.
        vm.startPrank(DEPLOYER);
        ex.setPortal(address(portal));
        tokenFactory.setPortal(address(portal));
        partsFactory.setPortal(address(portal));
        hookFactory.setPortal(address(portal));
        vm.stopPrank();
        creatorRegistry.setPortal(address(portal));
        creatorRegistry.setWiring(address(desk), address(identity));
        desk.setPortal(address(portal));
        desk.setRegistry(address(creatorRegistry));
        identity.setPortal(address(portal));
        PortalWiring memory w = PortalWiring({
            tokenFactory: address(tokenFactory),
            partsFactory: address(partsFactory),
            hookFactory: address(hookFactory),
            laneExecutor: address(ex),
            creatorRegistry: address(creatorRegistry),
            takeoverDesk: address(desk),
            identityClaims: address(identity),
            lockVault: address(vault),
            basketFactory: address(basketFactory),
            zap: address(0x2A9)
        });
        vm.prank(DEPLOYER);
        portal.wire(w);
        assertTrue(portal.wired());
    }

    // ================================================================ the tests
    /// @notice R-EX-0 / R-EX-1 / R-EX-3 / R-EX-4 / R-EX-5 on Arc through the real Portal: BUY (one swap, burn to dEaD,
    ///         lock to the vault) and LIQUIDITY (the Portal's position, grown in place), each from the same post-trade
    ///         state; gas per crank and per warm skip logged (via-IR, the frozen compiler).
    function test_fork_realPortalLaunch_buyAndLiquidityCrank_EURC() public {
        for (uint256 o; o < 2; ++o) {
            address token = _launch(EURC, o == 0);
            _trade(token, 8, 300e6);
            uint256 snap = vm.snapshotState();
            _buy(token, true);
            vm.revertToState(snap);
            _liquidity(token, true);
        }
    }

    /// @notice The keeper's sequence on Arc: BUY, K blocks, LIQUIDITY, more trades, then `crank` (both groups).
    function test_fork_realPortalLaunch_keeperSequence_EURC() public {
        for (uint256 o; o < 2; ++o) {
            address token = _launch(EURC, o == 0);
            _trade(token, 8, 300e6);
            _buy(token, false);
            _next(ArgusV6Fees.K);
            _liquidity(token, false);
            _trade(token, 4, 300e6);
            vm.recordLogs();
            vm.prank(KEEPER, KEEPER);
            ex.crank(token);
            Vm.Log[] memory logs = vm.getRecordedLogs();
            uint256 ran;
            for (uint256 i; i < logs.length; ++i) {
                if (logs[i].emitter == address(ex) && logs[i].topics[0] == IArgusV6LaneExecutor.Cranked.selector) {
                    ++ran;
                }
            }
            assertGt(ran, 0, "the keeper's crank executes a group");
            emit log_named_uint("R10C fork crank(token): groups executed", ran);
        }
    }

    // ================================================================ BUY and LIQUIDITY
    function _buy(address token, bool logGas) internal {
        LaunchRecord memory r = portal.launches(token);
        IArgusV6Escrow e = IArgusV6Escrow(r.escrow);
        uint256 bBurn = e.laneBudget(Lane.BURN);
        uint256 bLock = e.laneBudget(Lane.LOCK);
        assertGe(bBurn + bLock, e.minCrankRaw(), "trading funded BUY");
        uint256 dead0 = IERC20(token).balanceOf(DEAD);
        vm.recordLogs();
        vm.prank(KEEPER, KEEPER);
        uint256 g = gasleft();
        ex.crankBuy(token);
        g -= gasleft();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        (bool ran,) = _has(logs, IArgusV6LaneExecutor.Cranked.selector);
        assertTrue(ran, "BUY executed");
        assertEq(_swapsBy(logs, address(ex)), 1, "ONE swap for burn + lock");
        (, bytes memory bd) = _has(logs, IArgusV6LaneExecutor.Burned.selector);
        (, bytes memory ld) = _has(logs, IArgusV6LaneExecutor.Locked.selector);
        (uint256 qb, uint256 tb) = abi.decode(bd, (uint256, uint256));
        (uint256 ql, uint256 tl,) = abi.decode(ld, (uint256, uint256, address));
        assertEq(IERC20(token).balanceOf(DEAD) - dead0, tb, "burn share to dEaD");
        assertEq(vault.lockedOf(token), tl, "lock share to the vault");
        assertEq(e.laneBudget(Lane.BURN), bBurn - qb);
        assertEq(e.laneBudget(Lane.LOCK), bLock - ql);
        assertEq(IERC20(r.quote).balanceOf(address(ex)), 0);
        assertEq(IERC20(token).balanceOf(address(ex)), 0);
        if (!logGas) return;
        emit log_named_uint(_ord(token, "R10C fork BUY crank gas, EURC (via-IR, real Portal)"), g);
        // A same-block skip changes nothing; its cost is authentication and the reads.
        vm.recordLogs();
        vm.prank(KEEPER, KEEPER);
        g = gasleft();
        ex.crankBuy(token);
        g -= gasleft();
        (bool skipped, bytes memory why) = _has(vm.getRecordedLogs(), IArgusV6LaneExecutor.CrankSkipped.selector);
        assertTrue(skipped);
        emit log_named_uint(_ord(token, "R10C fork skip gas (warm, same block)"), g);
        emit log_named_uint("  skip reason", uint256(abi.decode(why, (SkipReason))));
    }

    function _liquidity(address token, bool logGas) internal {
        LaunchRecord memory r = portal.launches(token);
        IArgusV6Escrow e = IArgusV6Escrow(r.escrow);
        uint256 b0 = e.laneBudget(Lane.LIQUIDITY);
        uint256 liq0 = POSM.getPositionLiquidity(r.positionId);
        uint256 nft0 = POSM.nextTokenId();
        vm.recordLogs();
        vm.prank(KEEPER, KEEPER);
        uint256 g = gasleft();
        ex.crankLiquidity(token);
        g -= gasleft();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        (bool ran,) = _has(logs, IArgusV6LaneExecutor.Cranked.selector);
        assertTrue(ran, "LIQUIDITY executed");
        (, bytes memory d) = _has(logs, IArgusV6LaneExecutor.LiquidityAdded.selector);
        (uint256 swapped, uint256 bought, uint256 qAdded, uint256 tAdded, uint128 added) =
            abi.decode(d, (uint256, uint256, uint256, uint256, uint128));
        assertGt(added, 0);
        assertEq(POSM.getPositionLiquidity(r.positionId), liq0 + added, "the Portal's position grew");
        assertEq(POSM.nextTokenId(), nft0, "no new position");
        assertEq(IERC721(address(POSM)).ownerOf(r.positionId), r.locker);
        assertEq(ArgusV6Locker(r.locker).positionId(), r.positionId);
        assertEq(b0 - e.laneBudget(Lane.LIQUIDITY), swapped + qAdded, "budget = swapped + added");
        assertEq(IERC20(r.quote).balanceOf(address(ex)), 0);
        assertEq(IERC20(token).balanceOf(r.locker), 0, "nothing left in the locker");
        if (!logGas) return;
        emit log_named_uint(_ord(token, "R10C fork LIQUIDITY crank gas, EURC (via-IR, real Portal)"), g);
        emit log_named_uint("  tokens bought / paired (ppm)", bought == 0 ? 0 : tAdded * 1e6 / bought);
    }

    // ================================================================ launch and trades
    /// @dev A real Portal launch on `quote` at 3%/5% (the P4a fork's taxes), the token on the requested side.
    function _launch(address quote, bool quoteLow) internal returns (address token) {
        ++nonce;
        LaunchParams memory p;
        p.name = "Fork Launch";
        p.symbol = "FRKL";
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
        HookLine memory line = HookLine({
            portal: address(portal),
            hookFactory: address(hookFactory),
            partsFactory: address(partsFactory),
            poolManager: address(PM),
            positionManager: address(POSM),
            feeRouter: address(router),
            laneExecutor: address(ex),
            quoteRegistry: address(reg)
        });
        bytes32 h = HookSaltMiner.hookInitCodeHash(line, CREATOR, p.partsSalt, p.quote, p.buyTaxBps, p.sellTaxBps);
        (p.hookSalt,) = HookSaltMiner.mine(address(hookFactory), h, 0);
        deal(quote, CREATOR, 10_000e6);
        vm.prank(CREATOR);
        IERC20(quote).approve(address(portal), type(uint256).max);
        vm.prank(CREATOR, CREATOR);
        token = portal.launch(p);
        assertEq(quote < token, quoteLow);
    }

    /// @dev `buys` public buys of `each` quote one block apart, past the 3-second window, then quiet blocks until the
    ///      hook's reference has accepted the price (as in the P4a fork test).
    function _trade(address token, uint256 buys, uint256 each) internal {
        _next(10);
        for (uint256 i; i < buys; ++i) {
            _swapBuy(token, each);
            _next(1);
        }
        IArgusV6TaxHook hook = IArgusV6TaxHook(portal.launches(token).hook);
        for (uint256 i; i < 200 && hook.effectiveRefTick() != _tick(token); ++i) {
            _next(250);
        }
        assertEq(hook.effectiveRefTick(), _tick(token), "reference converged");
    }

    function _swapBuy(address token, uint256 amount) internal {
        LaunchRecord memory r = portal.launches(token);
        bool q0 = !r.tokenIsToken0;
        PoolKey memory k = PoolKey(
            Currency.wrap(q0 ? r.quote : token),
            Currency.wrap(q0 ? token : r.quote),
            LPFeeLibrary.DYNAMIC_FEE_FLAG,
            200,
            IHooks(r.hook)
        );
        deal(r.quote, TRADER, IERC20(r.quote).balanceOf(TRADER) + amount);
        vm.startPrank(TRADER, TRADER);
        IERC20(r.quote).approve(address(trader), type(uint256).max);
        SwapParams memory sp;
        sp.zeroForOne = q0;
        // casting is safe: test amounts are far below 2^255.
        // forge-lint: disable-next-line(unsafe-typecast)
        sp.amountSpecified = -int256(amount);
        sp.sqrtPriceLimitX96 = q0 ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        trader.swap(k, sp);
        vm.stopPrank();
    }

    // ================================================================ reads
    function _next(uint256 blocks) internal {
        vm.roll(vm.getBlockNumber() + blocks);
        vm.warp(vm.getBlockTimestamp() + (blocks + 1) / 2);
    }

    function _tick(address token) internal view returns (int24 t) {
        (, t,,) = PM.getSlot0(PoolId.wrap(portal.launches(token).poolId));
    }

    function _has(Vm.Log[] memory logs, bytes32 sel) internal view returns (bool, bytes memory) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(ex) && logs[i].topics[0] == sel) return (true, logs[i].data);
        }
        return (false, "");
    }

    /// @dev PoolManager `Swap` events whose sender is `who` (v4-core: `Swap(id, sender, …)`, sender indexed).
    function _swapsBy(Vm.Log[] memory logs, address who) internal pure returns (uint256 n) {
        bytes32 swapSel = keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)");
        for (uint256 i; i < logs.length; ++i) {
            if (
                logs[i].emitter == address(PM) && logs[i].topics[0] == swapSel
                    && address(uint160(uint256(logs[i].topics[2]))) == who
            ) ++n;
        }
    }

    function _ord(address token, string memory s) internal view returns (string memory) {
        return string.concat(s, portal.launches(token).tokenIsToken0 ? " [quote = currency1]" : " [quote = currency0]");
    }
}
