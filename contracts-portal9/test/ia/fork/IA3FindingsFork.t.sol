// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {Hooks} from "v4-core/libraries/Hooks.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {CustomRevert} from "v4-core/libraries/CustomRevert.sol";
import {ArgusV6AeroLiteTwapReader} from "../../../src/readers/ArgusV6AeroLiteTwapReader.sol";
import {ArgusV6UniV4SpotReader} from "../../../src/readers/ArgusV6UniV4SpotReader.sol";
import {ArgusV6PriceVenueKinds as Kinds} from "../../../src/libraries/ArgusV6PriceVenueKinds.sol";
import {ArgusV6Fees} from "../../../src/libraries/ArgusV6Fees.sol";
import {QuoteKind, PricePoolSpec, Lane} from "../../../src/types/ArgusV6Types.sol";
import {ArcUsdc} from "../../arc/ArcUsdcPrecompiles.sol";
import {ArcForkRpc} from "../../arc/ArcForkRpc.sol";
import {P1dTrader} from "../../p1d/P1dBase.sol";
import {FullLineFlow} from "../../fullline/FullLineFlow.sol";
import {IA3Donor} from "../IA3Findings.t.sol";

/// @title IA3FindingsFork - IA3-001 on the Arc mainnet fork (block 23,926,200): Arc's REAL PoolManager and
///        PositionManager, the line deployed through Arc's CREATE2 deployer exactly as the full-line fork suite does
///        (same bring-up, copied: EURC on its R-QR-4 route and the USDC/EURC basket). Reads ARC_RPC_URL through
///        ArcForkRpc only. Flipped by IA-R1: asserts the FIXED behaviour and fails on ia-base.
contract IA3FindingsForkTest is FullLineFlow {
    uint256 constant FORK_BLOCK = 23_926_200;
    IPoolManager constant PM = IPoolManager(0x8366a39CC670B4001A1121B8F6A443A643e40951);
    IPositionManager constant POSM = IPositionManager(0x6049c9a0e26405C0985f9E3685C87d0aE917f82B);
    address constant EURC = 0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1;
    address constant AERO_LITE_FACTORY = 0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03;
    address constant EURC_AERO = 0xbe080aC37ad1305DFCc9521F5e6F68CFDc41B7fa;

    ArgusV6AeroLiteTwapReader aero;
    ArgusV6UniV4SpotReader v4r;
    IA3Donor donor;

    function setUp() public {
        vm.createSelectFork(ArcForkRpc.url(), FORK_BLOCK);
        assertEq(vm.getChainId(), 5042);
        ArcUsdc.install();
        pm = PM;
        posm = POSM;
        trader = new P1dTrader(PM);
        _bringUp();
        donor = new IA3Donor(PM);
    }

    function _deployReaders(Line memory, bytes32 ns) internal override {
        aero = ArgusV6AeroLiteTwapReader(
            _c2(_salt("AeroLiteTwapReader", ns), type(ArgusV6AeroLiteTwapReader).creationCode)
        );
        v4r = ArgusV6UniV4SpotReader(_c2(_salt("UniV4SpotReader", ns), type(ArgusV6UniV4SpotReader).creationCode));
    }

    function _configureQuotes() internal override {
        _configureLine();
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
        (uint256 pe,, bool ok) = reg.priceUsd(EURC);
        assertTrue(ok, "EURC priced on Arc");
        address[] memory cs = new address[](2);
        uint256[] memory us = new uint256[](2);
        (cs[0], us[0], cs[1], us[1]) = (USDC, 0.5e6, EURC, Math.mulDiv(0.5e18, 1e6, pe));
        basket = _createBasket(cs, us, "UEUR");
    }

    function _give(address asset, address who, uint256 amount) internal override {
        if (asset == address(basket) && asset != address(0)) return _giveBasket(who, amount);
        if (asset == USDC) ArcUsdc.deal6(who, IERC20(USDC).balanceOf(who) + amount);
        else deal(asset, who, IERC20(asset).balanceOf(who) + amount);
    }

    /// @notice IA3-001 on Arc (regression since IA-R1). Was: 1 USDC donated through Arc's PoolManager froze
    ///         `crankLiquidity` and `crank` (DeltaNotNegative from Arc's PositionManager) for every later window. Now
    ///         Arc's PoolManager calls the hook's `beforeDonate` (0x28EC) and the donation reverts `DonationRefused`;
    ///         `crank(token)` executes both groups, and none of five later windows' LIQUIDITY cranks reverts (each
    ///         executes or skips; the ia-base PoC saw 5 of 5 revert).
    ///         Fails on ia-base (`4f507edc`).
    function test_IA3_001_fork_donationFreezesLiquidityLane() public {
        address token = _launchOne(USDC, _wallet(W));
        _next(10);
        _tradeRounds(token, 4, 300e6);
        _next(ArgusV6Fees.K);

        uint256 snap = vm.snapshotState();
        vm.prank(KEEPER, KEEPER);
        _ex().crankLiquidity(token);
        (,,, uint32 ll) = _ex().launchState(token);
        assertEq(ll, vm.getBlockNumber(), "control: LIQUIDITY executes on Arc without the donation");
        vm.revertToState(snap);

        (PoolKey memory k, bool q0) = _key(token);
        _give(USDC, address(donor), 1e6);
        try donor.donate(k, q0 ? 1e6 : 0, q0 ? 0 : 1e6) {
            fail("expected the donation to revert");
        } catch (bytes memory err) {
            assertEq(err, _donationRefused(portal.launches(token).hook), "Arc's PoolManager runs beforeDonate: refused");
        }

        vm.prank(KEEPER, KEEPER);
        _ex().crank(token);
        (,, uint32 lb, uint32 ll2) = _ex().launchState(token);
        assertEq(lb, vm.getBlockNumber(), "crank(token): BUY executes on Arc");
        assertEq(ll2, vm.getBlockNumber(), "crank(token): LIQUIDITY executes on Arc");
        uint256 executed;
        uint256 reverts;
        for (uint256 i; i < 5; ++i) {
            _tradeRounds(token, 1, 100e6);
            _next(ArgusV6Fees.BUCKET_WINDOW);
            vm.prank(KEEPER, KEEPER);
            _ex().crankBuy(token);
            _next(ArgusV6Fees.K);
            vm.prank(KEEPER, KEEPER);
            try _ex().crankLiquidity(token) {
                (,,, uint32 l) = _ex().launchState(token);
                if (l == vm.getBlockNumber()) ++executed;
            } catch {
                ++reverts;
            }
        }
        assertEq(reverts, 0, "no later LIQUIDITY crank reverts on Arc (each executes or skips)");
        assertGt(executed, 0, "and they execute");
        emit log_named_uint("later LIQUIDITY cranks executed (of 5; the rest skipped)", executed);
        emit log_named_uint("LIQUIDITY budget after five windows (USDC raw)", _escrow(token).laneBudget(Lane.LIQUIDITY));
    }

    /// @notice IA-R1 fix 1(b) on Arc: the locker's both-sign resolution against Arc's REAL PositionManager
    ///         (`DECREASE_LIQUIDITY(0)` + `TAKE_PAIR` before the add). A quote credit of 1 USDC (the PoC's donation) is
    ///         put on the position WITHOUT a donation (the pool's `feeGrowthGlobal` raised with `vm.store`; Arc's
    ///         PoolManager given the 1 USDC, as the donation's settle would). The LIQUIDITY crank executes, the credit
    ///         returns to the LIQUIDITY lane (`drawn[LIQUIDITY]` falls by it versus the control), and the locker and
    ///         the executor hold no USDC.
    function test_IAR1_fork_creditResolvedByTheLockerOnArc() public {
        address token = _launchOne(USDC, _wallet(W));
        _next(10);
        _tradeRounds(token, 4, 300e6);
        _next(ArgusV6Fees.K);
        uint256 snap = vm.snapshotState();
        vm.prank(KEEPER, KEEPER);
        _ex().crankLiquidity(token);
        uint256 drawnCtl = _escrow(token).drawn(Lane.LIQUIDITY);
        vm.revertToState(snap);

        (, bool q0) = _key(token);
        _raiseFeeGrowth(token, q0 ? 1 : 2, 1e6);
        _give(USDC, address(PM), 1e6);
        vm.prank(KEEPER, KEEPER);
        _ex().crankLiquidity(token);
        (,,, uint32 ll) = _ex().launchState(token);
        assertEq(ll, vm.getBlockNumber(), "LIQUIDITY executes on Arc despite the credit");
        assertEq(_escrow(token).drawn(Lane.LIQUIDITY) + 1e6, drawnCtl, "the credit returns to the LIQUIDITY lane");
        assertEq(IERC20(USDC).balanceOf(portal.launches(token).locker), 0, "the locker holds no USDC");
        assertEq(IERC20(USDC).balanceOf(executor), 0, "the executor holds no USDC");
    }

    function _raiseFeeGrowth(address token, uint256 offset, uint256 f) internal {
        uint256 l = POSM.getPositionLiquidity(portal.launches(token).positionId);
        bytes32 st = keccak256(abi.encodePacked(portal.launches(token).poolId, StateLibrary.POOLS_SLOT));
        bytes32 slot = bytes32(uint256(st) + offset);
        uint256 dg = FullMath.mulDivRoundingUp(f, 1 << 128, l);
        vm.store(address(PM), slot, bytes32(uint256(vm.load(address(PM), slot)) + dg));
    }

    /// @dev The PoolManager's wrapping of the hook's `DonationRefused()` (v4-core `Hooks.callHook`), selector spelled out
    ///      so this file also compiles against ia-base.
    function _donationRefused(address hook) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(
            CustomRevert.WrappedError.selector,
            hook,
            IHooks.beforeDonate.selector,
            abi.encodeWithSelector(bytes4(keccak256("DonationRefused()"))),
            abi.encodeWithSelector(Hooks.HookCallFailed.selector)
        );
    }
}
