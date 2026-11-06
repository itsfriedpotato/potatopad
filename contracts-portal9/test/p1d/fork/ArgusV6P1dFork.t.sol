// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IProtocolFees} from "v4-core/interfaces/IProtocolFees.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {LPFeeLibrary} from "v4-core/libraries/LPFeeLibrary.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {ArgusV6Portal} from "../../../src/ArgusV6Portal.sol";
import {ArgusV6TokenFactory} from "../../../src/factories/ArgusV6TokenFactory.sol";
import {ArgusV6PartsFactory} from "../../../src/factories/ArgusV6PartsFactory.sol";
import {ArgusV6HookFactory} from "../../../src/factories/ArgusV6HookFactory.sol";
import {ArgusV6QuoteRegistry} from "../../../src/ArgusV6QuoteRegistry.sol";
import {ArgusV6LineControl} from "../../../src/ArgusV6LineControl.sol";
import {ArgusV6FeeRouter} from "../../../src/ArgusV6FeeRouter.sol";
import {ArgusV6TaxHook} from "../../../src/ArgusV6TaxHook.sol";
import {ArgusV6Token} from "../../../src/ArgusV6Token.sol";
import {ArgusV6AeroLiteTwapReader} from "../../../src/readers/ArgusV6AeroLiteTwapReader.sol";
import {ArgusV6UniV4SpotReader} from "../../../src/readers/ArgusV6UniV4SpotReader.sol";
import {ArgusV6PriceVenueKinds as Kinds} from "../../../src/libraries/ArgusV6PriceVenueKinds.sol";
import {ArgusV6PriceMath} from "../../../src/libraries/ArgusV6PriceMath.sol";
import {IArgusV6Portal, PortalWiring} from "../../../src/interfaces/IArgusV6Portal.sol";
import {IArgusV6FactoryWiring} from "../../../src/interfaces/IArgusV6Factories.sol";
import {IArgusV6QuoteRegistry} from "../../../src/interfaces/IArgusV6QuoteRegistry.sol";
import {IArgusV6TaxHook} from "../../../src/interfaces/IArgusV6TaxHook.sol";
import {
    LaunchParams, LaunchRecord, PayoutMode, QuoteKind, PricePoolSpec, PermitData, SplitLeg, DevLock
} from "../../../src/types/ArgusV6Types.sol";
import {IArgusV6VestingVault} from "../../../src/interfaces/IArgusV6VestingVault.sol";
import {ArgusV6LaunchMath} from "../../../src/libraries/ArgusV6LaunchMath.sol";
import {HookSaltMiner, HookLine} from "../../../script/HookSaltMiner.sol";
import {PermitSigning} from "../PermitSigning.sol";
import {ArgusV6VestingVault} from "../../../src/ArgusV6VestingVault.sol";
import {ArcUsdc} from "../../arc/ArcUsdcPrecompiles.sol";
import {
    MockP1dCreatorRegistry, MockP1dTakeoverDesk, MockP1dLaneExecutor, MockP1dIdentityClaims,
    MockP1dBasketFactory
} from "../mocks/P1dMocks.sol";
import {ArcForkRpc} from "../../arc/ArcForkRpc.sol";

/// @notice A public router for the fork (tx.origin = msg.sender = the trader).
contract P1dForkTrader is IUnlockCallback {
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

/// @notice Arc mainnet fork, block 23,926,200 (the P1a/P1b/P1c pin): the REAL Portal, factories and launch contracts on
///         Arc's REAL PoolManager `0x8366…0951` and PositionManager `0x6049…f82b`, with the real QuoteRegistry pricing
///         EURC from Arc's real pools (Aero Lite TWAP + v4 cross-check, the R-QR-4 route). USDC runs through the P1b
///         Arc precompile mocks. CreatorRegistry / TakeoverDesk / IdentityClaims / lane executor are mocks; the vesting vault is the real one.
///         Full launches on USDC and EURC: the launch fee to the router, the 1-cent seed, the opening buy, the first
///         public swaps (surcharge in the window, exact tax after it), USD anchoring at the real EURC price, and a
///         squatted CREATE2 target refused.
contract ArgusV6P1dForkTest is Test, PermitSigning {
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
    address constant RECIPIENT = address(0xB1B1);
    address constant TRADER = address(0x7AADE);

    ArgusV6QuoteRegistry reg;
    ArgusV6LineControl lineControl;
    ArgusV6FeeRouter router;
    ArgusV6TokenFactory tokenFactory;
    ArgusV6PartsFactory partsFactory;
    ArgusV6HookFactory hookFactory;
    ArgusV6Portal portal;
    MockP1dCreatorRegistry creatorRegistry;
    MockP1dTakeoverDesk desk;
    MockP1dLaneExecutor executor;
    MockP1dIdentityClaims identity;
    ArgusV6VestingVault vault;
    P1dForkTrader trader;
    uint256 nonce;

    function setUp() public {
        vm.createSelectFork(ArcForkRpc.url(), FORK_BLOCK);
        assertEq(block.chainid, 5042);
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
        lineControl = new ArgusV6LineControl(SAFE, address(0));
        // Delta D1 (I9): a new LineControl starts paused; the Safe opens launches (this fixture's §10 step 4).
        vm.prank(SAFE);
        lineControl.unpause();
        router = new ArgusV6FeeRouter(SAFE, PM, BUYBACK, TEAM);
        creatorRegistry = new MockP1dCreatorRegistry();
        desk = new MockP1dTakeoverDesk();
        executor = new MockP1dLaneExecutor();
        identity = new MockP1dIdentityClaims();
        vault = new ArgusV6VestingVault(SAFE);
        trader = new P1dForkTrader(PM);

        // §10 steps 9-11 and step 2.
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
        identity.setPortal(address(portal));
        PortalWiring memory w = PortalWiring({
            tokenFactory: address(tokenFactory),
            partsFactory: address(partsFactory),
            hookFactory: address(hookFactory),
            laneExecutor: address(executor),
            creatorRegistry: address(creatorRegistry),
            takeoverDesk: address(desk),
            identityClaims: address(identity),
            vestingVault: address(vault),
            basketFactory: address(new MockP1dBasketFactory()),
            zap: address(0x2A9)
        });
        vm.prank(DEPLOYER);
        portal.wire(w);
    }

    // ================================================================ helpers
    function _fund(address quote, address who, uint256 amount) internal {
        if (quote == USDC) ArcUsdc.give6(who, amount);
        else deal(quote, who, IERC20(quote).balanceOf(who) + amount);
        vm.prank(who);
        IERC20(quote).approve(address(portal), type(uint256).max);
    }

    function _params(address quote, bool quoteLow) internal returns (LaunchParams memory p) {
        return _paramsFor(CREATOR, quote, quoteLow);
    }

    /// @dev A valid launch for `creator` (the launcher, or the permit signer), quote on the requested side.
    function _paramsFor(address creator, address quote, bool quoteLow) internal returns (LaunchParams memory p) {
        ++nonce;
        p.name = "Fork Launch";
        p.symbol = "FRKL";
        p.partsSalt = keccak256(abi.encode("parts", nonce));
        p.buyTaxBps = 300;
        p.sellTaxBps = 500;
        p.alloc = [uint16(2_000), 4_000, 2_000, 2_000];
        p.quote = quote;
        p.payout.mode = PayoutMode.WALLET;
        p.payout.wallet = address(0xC0FFEE);
        p.maxSeedQuote = type(uint256).max;
        p.maxLaunchFee = type(uint256).max;
        p.deadline = vm.getBlockTimestamp() + 1 hours;
        for (uint256 i;; ++i) {
            bytes32 s = keccak256(abi.encode("token", nonce, i));
            if ((quote < portal.predictToken(creator, s, p.name, p.symbol)) == quoteLow) {
                p.tokenSalt = s;
                break;
            }
        }
        (p.expectedTermsHash,,,,) = portal.previewTerms(quote, p.buyTaxBps, p.sellTaxBps, p.alloc);
        p.hookSalt = _mine(creator, p);
    }

    function _line() internal view returns (HookLine memory) {
        return HookLine({
            portal: address(portal),
            hookFactory: address(hookFactory),
            partsFactory: address(partsFactory),
            poolManager: address(PM),
            positionManager: address(POSM),
            feeRouter: address(router),
            laneExecutor: address(executor),
            quoteRegistry: address(reg)
        });
    }

    /// @dev B2 (P1d-2): every fork launch's hook salt comes from the front end's OFFLINE miner (`HookSaltMiner`, behind
    ///      `tools/mine-hook-salt`): the init-code hash from this build's creation codes and the line's addresses only,
    ///      checked against the Portal's view, then the same search the tool runs.
    function _mine(address creator, LaunchParams memory p) internal view returns (bytes32 salt) {
        bytes32 h = HookSaltMiner.hookInitCodeHash(_line(), creator, p.partsSalt, p.quote, p.buyTaxBps, p.sellTaxBps);
        assertEq(h, portal.hookInitCodeHash(creator, p.partsSalt, p.quote, p.buyTaxBps, p.sellTaxBps), "offline miner");
        (salt,) = HookSaltMiner.mine(address(hookFactory), h, 0);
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

    function _swap(address token, bool isBuy, int256 amount) internal returns (BalanceDelta d) {
        (PoolKey memory k, bool q0) = _key(token);
        address q = portal.launches(token).quote;
        if (q == USDC) ArcUsdc.give6(TRADER, 1_000_000e6);
        else deal(q, TRADER, 1_000_000e6);
        vm.startPrank(TRADER, TRADER);
        IERC20(q).approve(address(trader), type(uint256).max);
        IERC20(token).approve(address(trader), type(uint256).max);
        SwapParams memory sp;
        sp.zeroForOne = isBuy == q0;
        sp.amountSpecified = amount;
        sp.sqrtPriceLimitX96 = sp.zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        d = trader.swap(k, sp);
        vm.stopPrank();
    }

    function _mcap(int24 t, bool q0, uint8 dec, uint256 priceUsd) internal pure returns (uint256) {
        uint256 tokenPrice = ArgusV6PriceMath.usdPerWholeToken(TickMath.getSqrtPriceAtTick(t), !q0, 18, dec);
        return tokenPrice * 1e9 * priceUsd / 1e18;
    }

    function _feeBooked(Vm.Log[] memory logs, address hook) internal pure returns (uint256 fee, uint256 surcharge) {
        for (uint256 k; k < logs.length; ++k) {
            if (logs[k].emitter == hook && logs[k].topics[0] == IArgusV6TaxHook.FeeBooked.selector) {
                (,, fee,,,, surcharge) =
                    abi.decode(logs[k].data, (bool, bool, uint256, uint256, uint256, uint256, uint256));
                return (fee, surcharge);
            }
        }
        revert("no FeeBooked");
    }

    // ================================================================ R-POR-13 on Arc (P1d-2)
    uint256 constant SIGNER_PK = 0xA11CE5161;
    address constant RELAYER = address(0x4E1A7E4);

    /// @notice R-POR-13 on Arc, EIP-3009 against the REAL USDC `0x3600` (FiatTokenV2_2 behind Arc's proxy; only the
    ///         P1b native-balance precompile mock underneath). Both orderings, launch fee 2 USDC: the signer has NO
    ///         approval anywhere; a relayer who swaps in its own payout wallet is refused by USDC itself ("FiatTokenV2:
    ///         invalid signature"); the exact submission launches for the signer, who pays exactly seed + opening buy +
    ///         fee; the authorization (nonce = launchDigest) is spent on the real token.
    function test_fork_launchWithPermit_USDC_EIP3009() public {
        vm.prank(SAFE);
        lineControl.setLaunchFee(2e6);
        address signer = vm.addr(SIGNER_PK);
        ArcUsdc.give6(signer, 1_000e6);
        for (uint256 o; o < 2; ++o) {
            LaunchParams memory p = _forkPermitParams(signer, USDC, o == 0);
            (bytes32 dg, uint256 total) = _forkDigest(p, signer);
            assertEq(total, 10_000 + p.openingBuyQuote + 2e6);
            PermitData memory d = PermitData(signer, 0, _sign3009(SIGNER_PK, USDC, address(portal), total, p.deadline, dg));
            LaunchParams memory q = _copy(p);
            q.payout.wallet = RELAYER;
            vm.prank(RELAYER, RELAYER);
            vm.expectRevert(bytes("FiatTokenV2: invalid signature"));
            portal.launchWithPermit(q, d);

            uint256 s0 = IERC20(USDC).balanceOf(signer);
            uint256 r0 = IERC20(USDC).balanceOf(address(router));
            vm.prank(RELAYER, RELAYER);
            uint256 g = gasleft();
            address token = portal.launchWithPermit(p, d);
            g -= gasleft();
            emit log_named_uint("fork launchWithPermit gas (USDC, EIP-3009, opening buy, fee)", g);
            assertEq(creatorRegistry.creatorOfRecord(token), signer);
            assertEq(s0 - IERC20(USDC).balanceOf(signer), total, "exactly the signed value");
            assertEq(IERC20(USDC).balanceOf(address(router)) - r0, 2e6, "fee to the FeeRouter");
            assertEq(IERC20(USDC).balanceOf(address(portal)), 0, "the Portal holds nothing");
            (bool ok, bytes memory ret) =
                USDC.staticcall(abi.encodeWithSignature("authorizationState(address,bytes32)", signer, dg));
            assertTrue(ok && abi.decode(ret, (bool)), "the real token marks the nonce used");
        }
    }

    /// @notice R-POR-13 on Arc, the Permit2 witness path against the REAL Permit2 `0x0000…8BA3` and the real EURC, launch
    ///         fee 2 USDC (the batch form). The wallet's only approvals are to Permit2. A relayer adding itself to the
    ///         snipe list is refused (`InvalidSigner`); the exact submission launches for the signer, who pays exactly
    ///         seed + opening buy in EURC and the fee in USDC.
    function test_fork_launchWithPermit_EURC_Permit2() public {
        vm.prank(SAFE);
        lineControl.setLaunchFee(2e6);
        address signer = vm.addr(SIGNER_PK);
        deal(EURC, signer, 1_000e6);
        ArcUsdc.give6(signer, 100e6);
        vm.startPrank(signer);
        IERC20(EURC).approve(PERMIT2_ADDR, type(uint256).max);
        IERC20(USDC).approve(PERMIT2_ADDR, type(uint256).max);
        vm.stopPrank();
        for (uint256 o; o < 2; ++o) {
            LaunchParams memory p = _forkPermitParams(signer, EURC, o == 0);
            PermitData memory d = _forkPermit2(p, signer, 100 + o);
            LaunchParams memory q = _copy(p);
            q.snipeList = new address[](1);
            q.snipeList[0] = RELAYER;
            vm.prank(RELAYER, RELAYER);
            vm.expectRevert(P2_INVALID_SIGNER);
            portal.launchWithPermit(q, d);

            (, uint256 seed,,,) = portal.previewTerms(EURC, p.buyTaxBps, p.sellTaxBps, p.alloc);
            uint256 e0 = IERC20(EURC).balanceOf(signer);
            uint256 u0 = IERC20(USDC).balanceOf(signer);
            vm.prank(RELAYER, RELAYER);
            uint256 g = gasleft();
            address token = portal.launchWithPermit(p, d);
            g -= gasleft();
            emit log_named_uint("fork launchWithPermit gas (EURC, Permit2 batch, opening buy, fee)", g);
            assertEq(creatorRegistry.creatorOfRecord(token), signer);
            assertEq(e0 - IERC20(EURC).balanceOf(signer), seed + p.openingBuyQuote, "exactly seed + opening buy");
            assertEq(u0 - IERC20(USDC).balanceOf(signer), 2e6, "exactly the fee");
            assertEq(IERC20(EURC).balanceOf(address(portal)), 0, "the Portal holds nothing");
        }
    }

    /// @notice B2 on Arc (P1d-2): salts from the OFFLINE miner launch (USDC and EURC, both orderings: every fork launch
    ///         in this file uses `_mine`, which is `HookSaltMiner`); a salt with the wrong bits is `HookMismatch`.
    function test_fork_offlineMinedSaltsLaunch_wrongBitsRefused() public {
        address[2] memory qs = [USDC, EURC];
        _fund(USDC, CREATOR, 10_000e6);
        _fund(EURC, CREATOR, 10_000e6);
        for (uint256 i; i < 4; ++i) {
            LaunchParams memory p = _params(qs[i / 2], i % 2 == 0);
            bytes32 h = portal.hookInitCodeHash(CREATOR, p.partsSalt, p.quote, p.buyTaxBps, p.sellTaxBps);
            address mined = _create2(address(hookFactory), p.hookSalt, h);
            assertTrue(HookSaltMiner.hasFlags(mined));
            LaunchParams memory w = _copy(p);
            w.hookSalt = bytes32(uint256(p.hookSalt) + 1);
            assertFalse(HookSaltMiner.hasFlags(_create2(address(hookFactory), w.hookSalt, h)));
            vm.prank(CREATOR, CREATOR);
            vm.expectRevert(IArgusV6Portal.HookMismatch.selector);
            portal.launch(w);
            vm.prank(CREATOR, CREATOR);
            address token = portal.launch(p);
            assertEq(portal.launches(token).hook, mined);
        }
    }

    /// @notice §9.2 v2.13 (Q-D7) on Arc: `block.gaslimit` at the fork block, and the worst case the Portal allows - a
    ///         64-byte name, a 16-byte symbol, 25 snipe entries, a 10-leg split, an opening buy and a launch fee - through
    ///         plain `launch` and through `launchWithPermit` (EURC, the Permit2 batch path). Each must be <= 15M and
    ///         <= 50% of the block gas limit.
    function test_fork_launchGasWorstCase() public {
        emit log_named_uint("Arc block.gaslimit at the fork block", block.gaslimit);
        assertEq(block.gaslimit, 30_000_000, "Arc mainnet block gas limit (also read by RPC: 30,000,000)");
        uint256 ceiling = block.gaslimit / 2 < 15_000_000 ? block.gaslimit / 2 : 15_000_000;
        vm.prank(SAFE);
        lineControl.setLaunchFee(2e6);
        // Plain launch.
        LaunchParams memory p = _worst(_params(EURC, true));
        _fund(EURC, CREATOR, 10_000e6);
        _fund(USDC, CREATOR, 10e6);
        vm.prank(CREATOR, CREATOR);
        uint256 g = gasleft();
        portal.launch(p);
        g -= gasleft();
        emit log_named_uint("fork worst-case launch gas (plain launch)", g);
        assertLe(g, ceiling);
        // launchWithPermit, Permit2 batch.
        address signer = vm.addr(SIGNER_PK);
        deal(EURC, signer, 1_000e6);
        ArcUsdc.give6(signer, 100e6);
        vm.startPrank(signer);
        IERC20(EURC).approve(PERMIT2_ADDR, type(uint256).max);
        IERC20(USDC).approve(PERMIT2_ADDR, type(uint256).max);
        vm.stopPrank();
        LaunchParams memory w = _worst(_forkPermitParams(signer, EURC, false));
        PermitData memory d = _forkPermit2(w, signer, 7);
        vm.prank(RELAYER, RELAYER);
        g = gasleft();
        portal.launchWithPermit(w, d);
        g -= gasleft();
        emit log_named_uint("fork worst-case launch gas (launchWithPermit, Permit2 batch)", g);
        assertLe(g, ceiling);
    }

    /// @notice Vesting vault V2 on Arc: the dev lock through every path against the REAL tokens and the REAL Permit2,
    ///         with the real `ArgusV6VestingVault` in slot 7 - plain `launch` (EURC, 50%), EIP-3009 (USDC, 100%,
    ///         type a), Permit2 batch (EURC, lockBps 1). Each: the exact floor split between the vault and the
    ///         recipient, the vault's `Locked` naming the Portal and the recipient, the Portal left with no token and no
    ///         allowance. Then the worst case (`_worst`) with a 100% lock through `launchWithPermit`: <= the ceiling.
    ///         Cites R-VV-13 (spec v2.30 §6.13).
    function test_fork_devLock_allPathsAndWorstCaseGas() public {
        vm.prank(SAFE);
        lineControl.setLaunchFee(2e6);
        // Plain launch, EURC, 50%.
        LaunchParams memory p = _params(EURC, true);
        p.openingBuyQuote = 100e6;
        p.openingBuyRecipient = RECIPIENT;
        p.devLock = DevLock(5_000, 30 days, 7 days, 10);
        _fund(EURC, CREATOR, 10_000e6);
        _fund(USDC, CREATOR, 10e6);
        vm.recordLogs();
        vm.prank(CREATOR, CREATOR);
        address token = portal.launch(p);
        _assertForkLock(token, p, vm.getRecordedLogs());

        address signer = vm.addr(SIGNER_PK);
        // EIP-3009, USDC, 100%, type (a).
        ArcUsdc.give6(signer, 1_000e6);
        LaunchParams memory u = _forkPermitParams(signer, USDC, false);
        u.devLock = DevLock(10_000, 90 days, 0, 1);
        (bytes32 dg, uint256 total) = _forkDigest(u, signer);
        PermitData memory du = PermitData(signer, 0, _sign3009(SIGNER_PK, USDC, address(portal), total, u.deadline, dg));
        vm.recordLogs();
        vm.prank(RELAYER, RELAYER);
        token = portal.launchWithPermit(u, du);
        _assertForkLock(token, u, vm.getRecordedLogs());

        // Permit2 batch, EURC, lockBps 1.
        deal(EURC, signer, 1_000e6);
        vm.startPrank(signer);
        IERC20(EURC).approve(PERMIT2_ADDR, type(uint256).max);
        IERC20(USDC).approve(PERMIT2_ADDR, type(uint256).max);
        vm.stopPrank();
        LaunchParams memory e = _forkPermitParams(signer, EURC, true);
        e.devLock = DevLock(1, 1 days, 1 days, 7);
        PermitData memory de = _forkPermit2(e, signer, 300);
        vm.recordLogs();
        vm.prank(RELAYER, RELAYER);
        token = portal.launchWithPermit(e, de);
        _assertForkLock(token, e, vm.getRecordedLogs());

        // The worst case with a 100% lock (260 weekly tranches), Permit2 batch.
        uint256 ceiling = block.gaslimit / 2 < 15_000_000 ? block.gaslimit / 2 : 15_000_000;
        LaunchParams memory w = _worst(_forkPermitParams(signer, EURC, false));
        w.devLock = DevLock(10_000, 1 days, 7 days, 260);
        PermitData memory dw = _forkPermit2(w, signer, 301);
        vm.prank(RELAYER, RELAYER);
        uint256 g = gasleft();
        portal.launchWithPermit(w, dw);
        g -= gasleft();
        emit log_named_uint("fork worst-case launch gas + 100% dev lock (launchWithPermit, Permit2 batch)", g);
        assertLe(g, ceiling);
    }

    function _assertForkLock(address token, LaunchParams memory p, Vm.Log[] memory logs) internal view {
        uint256 out;
        uint256 id;
        address depositor;
        uint256 amount;
        for (uint256 k; k < logs.length; ++k) {
            if (logs[k].emitter == address(portal) && logs[k].topics[0] == IArgusV6Portal.OpeningBuy.selector) {
                assertEq(address(uint160(uint256(logs[k].topics[2]))), RECIPIENT, "OpeningBuy.recipient unchanged");
                (, out) = abi.decode(logs[k].data, (uint256, uint256));
            }
            if (logs[k].emitter == address(vault) && logs[k].topics[0] == IArgusV6VestingVault.Locked.selector) {
                id = uint256(logs[k].topics[1]);
                assertEq(address(uint160(uint256(logs[k].topics[2]))), token);
                assertEq(address(uint160(uint256(logs[k].topics[3]))), RECIPIENT, "beneficiary");
                (depositor, amount,,,) = abi.decode(logs[k].data, (address, uint256, uint64, uint32, uint16));
            }
        }
        uint256 locked = out * p.devLock.lockBps / 10_000;
        assertGt(id, 0, "Locked logged");
        assertEq(depositor, address(portal));
        assertEq(amount, locked);
        assertEq(IERC20(token).balanceOf(address(vault)), locked);
        assertEq(IERC20(token).balanceOf(RECIPIENT), out - locked);
        assertEq(IERC20(token).balanceOf(address(portal)), 0);
        assertEq(IERC20(token).allowance(address(portal), address(vault)), 0);
        assertEq(vault.getLock(id).count, p.devLock.count);
    }

    /// @dev The worst case §5 step 3 allows (the name and symbol change the token address, not the hook's init code).
    function _worst(LaunchParams memory p) internal pure returns (LaunchParams memory) {
        p.name = "0123456789012345678901234567890123456789012345678901234567890123";
        p.symbol = "0123456789ABCDEF";
        p.openingBuyQuote = 100e6;
        p.openingBuyRecipient = RECIPIENT;
        p.snipeList = new address[](25);
        for (uint256 i; i < 25; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast)
            p.snipeList[i] = address(uint160(0x5100 + i));
        }
        p.payout.wallet = address(0);
        p.payout.mode = PayoutMode.SPLIT;
        p.payout.split = new SplitLeg[](10);
        for (uint256 i; i < 10; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast)
            p.payout.split[i] = SplitLeg(address(uint160(0xA000 + i)), 1_000);
        }
        return p;
    }

    function _forkPermitParams(address signer, address quote, bool quoteLow) internal returns (LaunchParams memory p) {
        p = _paramsFor(signer, quote, quoteLow);
        (, uint256 seed,,,) = portal.previewTerms(quote, p.buyTaxBps, p.sellTaxBps, p.alloc);
        p.maxSeedQuote = seed * 2;
        p.maxLaunchFee = 2e6;
        p.openingBuyQuote = 100e6;
        p.openingBuyRecipient = RECIPIENT;
    }

    function _forkDigest(LaunchParams memory p, address signer) internal view returns (bytes32 dg, uint256 total) {
        (, uint256 seed,, uint256 fee,) = portal.previewTerms(p.quote, p.buyTaxBps, p.sellTaxBps, p.alloc);
        (dg, total) = ArgusV6LaunchMath.launchDigest(p, address(portal), signer, seed, fee);
        assertEq(dg, _digestOf(p, address(portal), signer, total), "the R-POR-13 formula");
    }

    /// @dev The batch Permit2 signature (a launch fee is due).
    function _forkPermit2(LaunchParams memory p, address signer, uint256 n) internal view returns (PermitData memory) {
        (bytes32 dg, uint256 total) = _forkDigest(p, signer);
        address[] memory t = new address[](2);
        uint256[] memory a = new uint256[](2);
        (t[0], a[0], t[1], a[1]) = (p.quote, total, USDC, p.maxLaunchFee);
        return PermitData(
            signer, n, _signPermit2(SIGNER_PK, address(portal), t, a, n, p.deadline, _witness(dg), WITNESS_TYPE_STRING)
        );
    }

    function _create2(address f, bytes32 salt, bytes32 h) internal pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), f, salt, h)))));
    }

    // ================================================================ full launches
    /// @notice A full launch on USDC (both orderings) on Arc's real v4 stack: launch fee 2 USDC to the router; the seed
    ///         is exactly 10,000 (0.01 USDC) and burned to dEaD; a 250 USDC opening buy to the recipient; the start is
    ///         at or above $2,500 (within one spacing) and the bond tick at or below $45,000; the whole supply is the
    ///         locker's position on the real PositionManager; the first public buy inside the window pays the surcharge
    ///         to the router, and after 3 s a buy and a sell pay exactly the 3% / 5% tax.
    function test_fork_fullLaunch_USDC() public {
        for (uint256 o; o < 2; ++o) {
            _fullLaunch(USDC, o == 0);
        }
    }

    /// @notice The same on EURC, priced from Arc's real pools at the fork block: the seed is $0.01 of EURC at that price
    ///         (rounded up), the launch fee is still paid in USDC, and the start / bond market caps are anchored in USD.
    function test_fork_fullLaunch_EURC() public {
        for (uint256 o; o < 2; ++o) {
            _fullLaunch(EURC, o == 0);
        }
    }

    function _fullLaunch(address q, bool quoteLow) internal {
        vm.prank(SAFE);
        lineControl.setLaunchFee(2e6);
        LaunchParams memory p = _params(q, quoteLow);
        p.openingBuyQuote = 250e6;
        p.openingBuyRecipient = RECIPIENT;
        p.minTokensOut = 1;
        (p.expectedTermsHash,,,,) = portal.previewTerms(q, p.buyTaxBps, p.sellTaxBps, p.alloc);
        (, uint256 seed,,, uint256 price) = portal.previewTerms(q, p.buyTaxBps, p.sellTaxBps, p.alloc);
        if (q == USDC) assertEq(seed, 10_000);
        else assertEq(seed, FullMath.mulDivRoundingUp(1e16, 1e6, price));
        emit log_named_uint(q == USDC ? "USDC price used (1e18)" : "EURC price used (1e18)", price);
        emit log_named_uint("seed (raw quote)", seed);
        _fund(q, CREATOR, 10_000e6);
        if (q != USDC) _fund(USDC, CREATOR, 10e6);
        uint256 router0 = IERC20(USDC).balanceOf(address(router));
        uint256 creatorQ0 = IERC20(q).balanceOf(CREATOR);

        vm.prank(CREATOR, CREATOR);
        uint256 g = gasleft();
        address token = portal.launch(p);
        g -= gasleft();
        emit log_named_uint("launch gas on the fork (WALLET, opening buy)", g);

        LaunchRecord memory r = portal.launches(token);
        (PoolKey memory k, bool q0) = _key(token);
        assertEq(q0, quoteLow);
        assertEq(r.poolId, PoolId.unwrap(k.toId()));
        // Launch fee, seed, opening buy.
        assertEq(IERC20(USDC).balanceOf(address(router)) - router0, 2e6, "launch fee to the router");
        uint256 paid = creatorQ0 - IERC20(q).balanceOf(CREATOR);
        assertEq(paid, seed + 250e6 + (q == USDC ? 2e6 : 0), "seed + opening buy (+ fee on USDC)");
        assertGt(IERC20(token).balanceOf(RECIPIENT), 0);
        assertGt(IERC20(token).balanceOf(DEAD), 0, "seed tokens burned");
        // The position on the real PositionManager.
        assertEq(IERC721(address(POSM)).ownerOf(r.positionId), r.locker);
        assertEq(
            IERC20(token).balanceOf(address(PM)) + IERC20(token).balanceOf(DEAD) + IERC20(token).balanceOf(RECIPIENT),
            1e27
        );
        // USD anchoring at the real price (R-MCAP-2).
        uint256 ms = _mcap(r.tickStart, q0, 6, price);
        uint256 mb = _mcap(r.tickBond, q0, 6, price);
        emit log_named_uint("start mcap (USD, 1e18)", ms);
        emit log_named_uint("bond-tick mcap (USD, 1e18)", mb);
        assertGe(ms, 2_500e18);
        assertLe(ms, 2_500e18 * 1_020_310 / 1_000_000);
        assertLe(mb, 45_000e18);
        assertGe(mb, 45_000e18 * 980_190 / 1_000_000);

        // First public swaps. Inside the window (same second as the launch, next block): surcharge to the router.
        address hook = r.hook;
        vm.roll(vm.getBlockNumber() + 1);
        vm.recordLogs();
        _swap(token, true, -int256(10e6));
        (uint256 fee, uint256 sur) = _feeBooked(vm.getRecordedLogs(), hook);
        assertEq(fee, uint256(10e6 * 300 + 9_999) / 10_000, "3% buy tax");
        assertGt(sur, 0, "anti-snipe surcharge in second 0");
        // After 3 s: exact tax both ways.
        vm.warp(vm.getBlockTimestamp() + 3);
        vm.roll(vm.getBlockNumber() + 1);
        vm.recordLogs();
        BalanceDelta d = _swap(token, true, -int256(100e6));
        (fee, sur) = _feeBooked(vm.getRecordedLogs(), hook);
        assertEq(fee, uint256(100e6 * 300 + 9_999) / 10_000, "exactly 3%");
        assertEq(sur, 0);
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 bought = uint256(uint128(q0 ? d.amount1() : d.amount0()));
        vm.recordLogs();
        // forge-lint: disable-next-line(unsafe-typecast)
        d = _swap(token, false, -int256(bought));
        (fee,) = _feeBooked(vm.getRecordedLogs(), hook);
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 net = uint256(uint128(q0 ? d.amount0() : d.amount1()));
        assertEq(fee, ((net + fee) * 500 + 9_999) / 10_000, "exactly 5% of the gross on the sell");
        assertFalse(ArgusV6TaxHook(hook).bonded());
        vm.prank(SAFE);
        lineControl.setLaunchFee(0);
    }

    // ================================================================ PORTAL-11 on the fork
    /// @notice R-FAC-2 / PORTAL-11 on Arc: a squatted CREATE2 target (code placed at the predicted token, escrow, locker
    ///         or hook) is refused by the Portal before any deploy, and by the factory itself.
    // ================================================================ Uniswap v4 protocol fee (spec §15)
    /// @notice Spec §15 "Uniswap v4 protocol fee" (10-08 implementation review, item 9: "v4 protocol fee = 0"), on an
    ///         EURC launch (both orderings) on Arc's real PoolManager:
    ///         - at the pinned block (23,926,200) the PoolManager has NO protocol-fee controller, and the Portal 9 pool
    ///           has `protocolFee` 0 and LP fee 0; a buy and a sell accrue no protocol fee on either currency;
    ///         - the controller is not Argus's: read live on 2026-10-12, Arc's PoolManager owner set one at block
    ///           24,430,314 (2026-10-05; `0x2f2b…3782`), which has since set protocol fees of up to 1,000 pips (0.1%) per
    ///           direction on Arc pools. Simulated here with the owner installing a controller that sets 1,000 / 1,000
    ///           on the Portal 9 pool: the same buy and sell (from one snapshot) still succeed, the LP fee stays 0, and
    ///           the PoolManager accrues the protocol fee on each swap's input currency. Measured against the fee-free
    ///           run (100 EURC buy at 3%, then a sell of half at 5%): the buy's tax is unchanged (3,000,000) and the
    ///           buyer gets ~0.096% fewer tokens (97,000 raw EURC accrued); the sell's tax drops 2,476,288 -> 2,471,340
    ///           and the seller gets 147,049,466 -> 146,955,454. So a protocol fee is paid on top of the tax on buys and
    ///           shrinks the creator's tax base on sells.
    function test_fork_v4ProtocolFee() public {
        for (uint256 o; o < 2; ++o) {
            _protocolFeeRun(o == 0);
        }
    }

    function _protocolFeeRun(bool quoteLow) internal {
        assertEq(IProtocolFees(address(PM)).protocolFeeController(), address(0), "no controller at the pinned block");
        LaunchParams memory p = _params(EURC, quoteLow);
        _fund(EURC, CREATOR, 10_000e6);
        vm.prank(CREATOR, CREATOR);
        address token = portal.launch(p);
        (PoolKey memory k,) = _key(token);
        (,, uint24 protocolFee, uint24 lpFee) = PM.getSlot0(k.toId());
        assertEq(protocolFee, 0, "a Portal 9 pool starts with no protocol fee");
        assertEq(lpFee, 0, "LP fee 0 (R-HOOK-1)");
        vm.warp(vm.getBlockTimestamp() + 1 hours); // past the surcharge window
        uint256 snap = vm.snapshotState();
        uint256[2] memory accrued0 = _accrued(k);
        (int256 buyFree, int256 sellFree, uint256 taxBuyFree, uint256 taxSellFree) = _buySell(token);
        uint256[2] memory accrued1 = _accrued(k);
        assertEq(accrued1[0], accrued0[0], "no protocol fee accrued (currency0)");
        assertEq(accrued1[1], accrued0[1], "no protocol fee accrued (currency1)");
        vm.revertToState(snap);
        // A controller sets the v4 maximum on the Portal 9 pool.
        address ctl = address(0x9C7);
        vm.prank(_pmOwner());
        IProtocolFees(address(PM)).setProtocolFeeController(ctl);
        vm.prank(ctl);
        IProtocolFees(address(PM)).setProtocolFee(k, uint24(1_000 << 12 | 1_000));
        (,, protocolFee, lpFee) = PM.getSlot0(k.toId());
        assertEq(protocolFee, 1_000 << 12 | 1_000);
        assertEq(lpFee, 0, "the hook still owns the LP fee: 0");
        accrued0 = _accrued(k);
        (int256 buyFee, int256 sellFee, uint256 taxBuyFee, uint256 taxSellFee) = _buySell(token);
        accrued1 = _accrued(k);
        assertGt(accrued1[0] + accrued1[1], accrued0[0] + accrued0[1], "the PoolManager accrued a protocol fee");
        // Measured (2026-10-12): on the buy the protocol fee comes on top of the creator's tax (the tax is unchanged,
        // the buyer gets fewer tokens); on the sell it is taken in the launch token, so the quote leg, and with it the
        // creator's tax, is smaller.
        assertEq(taxBuyFee, taxBuyFree, "buy: the hook's tax is unchanged by a protocol fee");
        assertLt(buyFee, buyFree, "buy: the buyer pays the protocol fee (fewer tokens)");
        assertLt(taxSellFee, taxSellFree, "sell: the creator's tax base shrinks by the protocol fee");
        assertLt(sellFee, sellFree, "sell: the seller receives less quote");
        string memory tag = quoteLow ? "quote=token0" : "quote=token1";
        emit log_named_string("P1D|v4ProtocolFee|ordering", tag);
        emit log_named_int("  buy: tokens out, fee-free", buyFree);
        emit log_named_int("  buy: tokens out, 0.1% protocol fee", buyFee);
        emit log_named_int("  sell: quote out, fee-free", sellFree);
        emit log_named_int("  sell: quote out, 0.1% protocol fee", sellFee);
        emit log_named_uint("  hook tax booked on the buy, fee-free", taxBuyFree);
        emit log_named_uint("  hook tax booked on the buy, 0.1% protocol fee", taxBuyFee);
        emit log_named_uint("  hook tax booked on the sell, fee-free", taxSellFree);
        emit log_named_uint("  hook tax booked on the sell, 0.1% protocol fee", taxSellFee);
        emit log_named_uint("  protocol fee accrued, currency0", accrued1[0] - accrued0[0]);
        emit log_named_uint("  protocol fee accrued, currency1", accrued1[1] - accrued0[1]);
        vm.revertToState(snap);
    }

    /// @dev A 100 EURC exact-input buy, then an exact-input sell of half the tokens bought; returns what the trader
    ///      received on each, and the hook's booked tax on each.
    function _buySell(address token) internal returns (int256 tokensOut, int256 quoteOut, uint256 taxBuy, uint256 taxSell) {
        address hook = portal.launches(token).hook;
        uint256 t0 = IERC20(token).balanceOf(TRADER);
        vm.recordLogs();
        _swap(token, true, -int256(100e6));
        (taxBuy,) = _feeBooked(vm.getRecordedLogs(), hook);
        // forge-lint: disable-next-line(unsafe-typecast)
        tokensOut = int256(IERC20(token).balanceOf(TRADER) - t0);
        uint256 q0 = IERC20(EURC).balanceOf(TRADER);
        vm.recordLogs();
        _swap(token, false, -(tokensOut / 2));
        (taxSell,) = _feeBooked(vm.getRecordedLogs(), hook);
        // forge-lint: disable-next-line(unsafe-typecast)
        quoteOut = int256(IERC20(EURC).balanceOf(TRADER) - q0);
    }

    function _accrued(PoolKey memory k) internal view returns (uint256[2] memory a) {
        a[0] = IProtocolFees(address(PM)).protocolFeesAccrued(k.currency0);
        a[1] = IProtocolFees(address(PM)).protocolFeesAccrued(k.currency1);
    }

    function _pmOwner() internal view returns (address o) {
        (bool ok, bytes memory r) = address(PM).staticcall(abi.encodeWithSignature("owner()"));
        require(ok && r.length == 32, "PoolManager.owner()");
        o = abi.decode(r, (address));
    }

    function test_fork_squattedCreate2TargetRefused() public {
        _fund(USDC, CREATOR, 1_000e6);
        for (uint256 i; i < 4; ++i) {
            LaunchParams memory p = _params(USDC, i % 2 == 0);
            address target;
            bytes4 err;
            if (i == 0) {
                target = portal.predictToken(CREATOR, p.tokenSalt, p.name, p.symbol);
                err = IArgusV6Portal.TokenSaltUsed.selector;
            } else if (i == 1) {
                target = portal.predictEscrow(CREATOR, p.partsSalt);
                err = IArgusV6Portal.PartsSaltUsed.selector;
            } else if (i == 2) {
                target = partsFactory.predictLocker(CREATOR, p.partsSalt);
                err = IArgusV6Portal.PartsSaltUsed.selector;
            } else {
                target = address(
                    uint160(
                        uint256(
                            keccak256(
                                abi.encodePacked(
                                    bytes1(0xff),
                                    address(hookFactory),
                                    p.hookSalt,
                                    portal.hookInitCodeHash(CREATOR, p.partsSalt, p.quote, p.buyTaxBps, p.sellTaxBps)
                                )
                            )
                        )
                    )
                );
                err = IArgusV6Portal.HookMismatch.selector;
            }
            vm.etch(target, hex"00");
            vm.prank(CREATOR, CREATOR);
            vm.expectRevert(err);
            portal.launch(p);
        }
        LaunchParams memory q = _params(USDC, true);
        address e = portal.predictEscrow(CREATOR, q.partsSalt);
        vm.etch(e, hex"00");
        vm.prank(address(portal));
        vm.expectRevert(abi.encodeWithSelector(IArgusV6FactoryWiring.TargetHasCode.selector, e));
        partsFactory.deployEscrow(CREATOR, q.partsSalt);
    }
}
