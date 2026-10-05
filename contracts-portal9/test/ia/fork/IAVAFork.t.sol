// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {ArgusV6AeroLiteTwapReader} from "../../../src/readers/ArgusV6AeroLiteTwapReader.sol";
import {ArgusV6UniV4SpotReader} from "../../../src/readers/ArgusV6UniV4SpotReader.sol";
import {ArgusV6PriceVenueKinds as Kinds} from "../../../src/libraries/ArgusV6PriceVenueKinds.sol";
import {QuoteKind, PricePoolSpec} from "../../../src/types/ArgusV6Types.sol";
import {ArcUsdc} from "../../arc/ArcUsdcPrecompiles.sol";
import {P1dTrader} from "../../p1d/P1dBase.sol";
import {FullLineFlow} from "../../fullline/FullLineFlow.sol";
import {ArcForkRpc} from "../../arc/ArcForkRpc.sol";
import {ArgusV6Token} from "../../../src/ArgusV6Token.sol";
import {VenueKind} from "../../../src/types/ArgusV6Types.sol";
import {IA2FlashTrader} from "../IA2Findings.t.sol";
import {IAVAPosmHop} from "../IAVAPosmSweep.t.sol";

/// @notice Uniswap v3 core, the calls used here (Arc's deployment at `UNI_V3_FACTORY`).
interface IAVAUniV3Factory {
    function createPool(address a, address b, uint24 fee) external returns (address);
}

interface IAVAUniV3Pool {
    function token0() external view returns (address);
    function initialize(uint160 sqrtPriceX96) external;
    function mint(address recipient, int24 tickLower, int24 tickUpper, uint128 amount, bytes calldata data)
        external
        returns (uint256, uint256);
    function flash(address recipient, uint256 amount0, uint256 amount1, bytes calldata data) external;
}

/// @notice Adds full-range liquidity to a real v3 pool (pays in `uniswapV3MintCallback`).
contract IAVAV3Minter {
    function mint(IAVAUniV3Pool pool, uint128 liq) external {
        pool.mint(address(this), -887_220, 887_220, liq, abi.encode(pool));
    }

    function uniswapV3MintCallback(uint256 owed0, uint256 owed1, bytes calldata data) external {
        address pool = abi.decode(data, (address));
        require(msg.sender == pool, "not the pool");
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        if (owed0 != 0) IERC20(IAVAUniV3Pool(pool).token0()).transfer(pool, owed0);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        if (owed1 != 0) IERC20(_token1(pool)).transfer(pool, owed1);
    }

    function _token1(address pool) internal view returns (address t) {
        (bool ok, bytes memory r) = pool.staticcall(abi.encodeWithSignature("token1()"));
        require(ok, "token1()");
        t = abi.decode(r, (address));
    }
}

/// @notice Borrows launch tokens from a real (marked) v3 pool, makes a taxed v4 buy while holding them, repays with
///         the pool's fee (paid from its own launch-token balance).
contract IAVAV3FeeBorrower is IA2FlashTrader {
    constructor(IPoolManager pm_) IA2FlashTrader(pm_) {}

    function borrowAndBuy(IAVAUniV3Pool pool, address token, uint256 y, PoolKey calldata key, bool q0, uint256 amt)
        external
    {
        bool t0 = pool.token0() == token;
        pool.flash(address(this), t0 ? y : 0, t0 ? 0 : y, abi.encode(pool, token, y, key, q0, amt));
    }

    function uniswapV3FlashCallback(uint256 fee0, uint256 fee1, bytes calldata data) external {
        (address pool, address token, uint256 y, PoolKey memory key, bool q0, uint256 amt) =
            abi.decode(data, (address, address, uint256, PoolKey, bool, uint256));
        require(msg.sender == pool, "not the pool");
        this.trade(key, token, q0, amt, 0);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        IERC20(token).transfer(pool, y + fee0 + fee1); // only the launch-token leg is borrowed
    }
}

/// @notice IA-F2 on the Arc mainnet fork (block 23,926,200): the whole line as `ArgusV6FullLineForkTest` brings it up
///         (Arc's REAL PoolManager and PositionManager), USDC launches.
///         - A2 (V-A-01): a PoolManager loan routed through Arc's real PositionManager (`take` to it, then a lone
///           `SWEEP` via `modifyLiquiditiesWithoutUnlock`) earns nothing in its transaction.
///         - A4 (IA-R2b on a real pool): a REAL Uniswap v3 pool for the launch token, created through Arc's v3 factory,
///           funded with full-range liquidity and marked; a `flash` from it captures nothing.
/// forge-config: default.isolate = true
contract IAVAForkTest is FullLineFlow {
    uint256 constant FORK_BLOCK = 23_926_200;
    IPoolManager constant PM = IPoolManager(0x8366a39CC670B4001A1121B8F6A443A643e40951);
    IPositionManager constant POSM = IPositionManager(0x6049c9a0e26405C0985f9E3685C87d0aE917f82B);
    address constant EURC = 0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1;
    address constant AERO_LITE_FACTORY = 0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03;
    address constant EURC_AERO = 0xbe080aC37ad1305DFCc9521F5e6F68CFDc41B7fa;

    ArgusV6AeroLiteTwapReader aero;
    ArgusV6UniV4SpotReader v4r;

    function setUp() public {
        vm.createSelectFork(ArcForkRpc.url(), FORK_BLOCK);
        assertEq(vm.getChainId(), 5042);
        assertGt(CREATE2_DEPLOYER.code.length, 0, "Arc has the canonical CREATE2 deployer (10 step 2)");
        ArcUsdc.install();
        pm = PM;
        posm = POSM;
        trader = new P1dTrader(PM);
        _bringUp();
    }

    /// @dev §10 step 3 item 10 on Arc: the REAL Aero Lite TWAP and v4 spot readers, through Arc's CREATE2 deployer.
    function _deployReaders(Line memory, bytes32 ns) internal override {
        aero = ArgusV6AeroLiteTwapReader(
            _c2(_salt("AeroLiteTwapReader", ns), type(ArgusV6AeroLiteTwapReader).creationCode)
        );
        v4r = ArgusV6UniV4SpotReader(_c2(_salt("UniV4SpotReader", ns), type(ArgusV6UniV4SpotReader).creationCode));
    }

    /// @dev §10 step 4 on Arc: the line-wide settings, venues and readers, USDC and EURC with EURC's R-QR-4 route
    ///      (`minCrankRaw` 0.85 EURC ~ $1), then the USDC/EURC basket through the REAL factory.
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

    /// @dev Additive credits: USDC through the Arc precompile mock, EURC by `deal`, the basket only by a real mint.
    function _give(address asset, address who, uint256 amount) internal override {
        if (asset == address(basket) && asset != address(0)) return _giveBasket(who, amount);
        if (asset == USDC) ArcUsdc.deal6(who, IERC20(USDC).balanceOf(who) + amount);
        else deal(asset, who, IERC20(asset).balanceOf(who) + amount);
    }

    address constant UNI_V3_FACTORY = 0xf0db7b58379503491d857dB50AC9ece64c653918;
    address constant WHALE = address(0xA22);

    address token;
    ArgusV6Token tk;
    PoolKey key;
    bool q0;

    function _launchUsdc() internal {
        token = _launchOne(USDC, _wallet(W));
        tk = ArgusV6Token(token);
        (key, q0) = _key(token);
        _next(10);
        _tradeRounds(token, 2, 1_000e6);
    }

    function test_IAVA_fork_posmSweepLaundersPoolManagerInflow() public {
        _launchUsdc();
        assertTrue(tk.isExcluded(address(POSM)), "Arc's PositionManager is excluded at launch");
        IAVAPosmHop hop = new IAVAPosmHop(PM, POSM);
        _give(USDC, address(hop), 100_000e6);
        uint256 y = tk.balanceOf(address(PM)) * 99 / 100;
        uint256 s = tk.eligibleSupply();
        uint256 trader0 = tk.balanceOf(TRADER);

        uint256 snap = vm.snapshotState();
        (uint256 sliceA, uint256 capA, uint256 trA) = _hop(hop, 0);
        vm.revertToState(snap);
        (uint256 sliceB, uint256 capB, uint256 trB) = _hop(hop, y);
        emit log_named_uint("fork: slice", sliceB);
        emit log_named_uint("fork: y/(S+y) of the slice (pre-fix capture)", sliceB * y / (s + y));
        emit log_named_uint("fork: kept by the trader, loan via Arc's PositionManager", capB);
        emit log_named_uint("fork: to TRADER, control", trA);
        emit log_named_uint("fork: to TRADER, loan", trB);
        assertEq(sliceA, sliceB);
        assertGt(sliceB, 0);
        assertEq(capA, 0);
        assertEq(capB, 0, "V-A-01: the loan swept out of Arc's PositionManager earns nothing in its transaction");
        assertApproxEqAbs(trB, trA, 2);
        assertApproxEqAbs(trB, sliceB * trader0 / s, 2);
        assertEq(tk.balanceOf(address(POSM)), 0);
        assertEq(tk.inflowTotal(), 0);
    }

    function _hop(IAVAPosmHop hop, uint256 y) internal returns (uint256 slice, uint256 cap, uint256 tr) {
        uint256 acc0 = tk.totalAccruedRaw();
        uint256 c0 = tk.pendingOf(address(hop));
        uint256 t0 = tk.pendingOf(TRADER);
        hop.viaPoolManager(key, token, q0, 1_000e6, y);
        slice = tk.totalAccruedRaw() - acc0;
        cap = tk.pendingOf(address(hop)) - c0;
        tr = tk.pendingOf(TRADER) - t0;
    }

    function test_IAVA_fork_markedV3PoolFlashCapturesNothing() public {
        _launchUsdc();
        // A REAL v3 pool for the launch token, through Arc's v3 factory, full-range liquidity from a whale's tokens.
        IAVAUniV3Pool v3 = IAVAUniV3Pool(IAVAUniV3Factory(UNI_V3_FACTORY).createPool(token, USDC, 3_000));
        assertGt(address(v3).code.length, 0);
        _swap(WHALE, token, true, 200_000e6);
        uint256 a = tk.balanceOf(WHALE); // the launch-token side
        uint256 u = 10_000e6; // the USDC side
        bool t0 = v3.token0() == token;
        (uint256 a0, uint256 a1) = t0 ? (a, u) : (u, a);
        v3.initialize(uint160(Math.sqrt(Math.mulDiv(a1, 1 << 192, a0))));
        IAVAV3Minter minter = new IAVAV3Minter();
        vm.prank(WHALE);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        tk.transfer(address(minter), a);
        _give(USDC, address(minter), 2 * u);
        minter.mint(v3, uint128(Math.sqrt(a0 * a1)) * 99 / 100);
        uint256 y = tk.balanceOf(address(v3)) * 99 / 100;
        assertGt(y, 0);
        vm.prank(SAFE);
        lineControl.addDexFactory(UNI_V3_FACTORY, VenueKind.V3_FEE);
        tk.markPool(address(v3));
        assertTrue(tk.isExcluded(address(v3)), "the real v3 pool is marked");
        _next(1);
        _settleRef(token);

        IAVAV3FeeBorrower atk = new IAVAV3FeeBorrower(PM);
        _give(USDC, address(atk), 10_000e6);
        _swap(address(atk), token, true, 50_000e6); // its own tokens, to pay the 0.3% flash fee (its own transaction)
        uint256 b0 = tk.balanceOf(address(atk));
        uint256 s = tk.eligibleSupply();
        uint256 trader0 = tk.balanceOf(TRADER);
        emit log_named_uint("fork v3: eligible supply S (1e18)", s / 1e18);
        emit log_named_uint("fork v3: borrowed from the marked real v3 pool, y (1e18)", y / 1e18);

        uint256 snap = vm.snapshotState();
        (uint256 sliceA, uint256 capA, uint256 trA) = _v3(atk, v3, 1);
        vm.revertToState(snap);
        (uint256 sliceB, uint256 capB, uint256 trB) = _v3(atk, v3, y);
        emit log_named_uint("fork v3: slice", sliceB);
        emit log_named_uint(
            "fork v3: y/(S+y) of the slice (the capture a non-inflow loan would get)", sliceB * y / (s + y)
        );
        emit log_named_uint("fork v3: borrower's share, 1-wei loan", capA);
        emit log_named_uint("fork v3: borrower's share, loan y", capB);
        assertEq(sliceA, sliceB);
        assertGt(sliceB, 0);
        assertApproxEqAbs(capA, sliceA * b0 / s, 2, "control: the borrower's pro-rata share on its own tokens");
        assertApproxEqAbs(capB, capA, 2, "IA-R2b: the real v3 pool's loan adds nothing");
        assertApproxEqAbs(trB, trA, 2);
        assertApproxEqAbs(trB, sliceB * trader0 / s, 2);
        assertEq(tk.inflowTotal(), 0);
    }

    function _v3(IAVAV3FeeBorrower atk, IAVAUniV3Pool v3, uint256 y)
        internal
        returns (uint256 slice, uint256 cap, uint256 tr)
    {
        uint256 acc0 = tk.totalAccruedRaw();
        uint256 c0 = tk.pendingOf(address(atk));
        uint256 t0 = tk.pendingOf(TRADER);
        atk.borrowAndBuy(v3, token, y, key, q0, 1_000e6);
        slice = tk.totalAccruedRaw() - acc0;
        cap = tk.pendingOf(address(atk)) - c0;
        tr = tk.pendingOf(TRADER) - t0;
    }
}
