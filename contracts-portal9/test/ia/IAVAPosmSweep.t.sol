// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ArgusV6Token} from "../../src/ArgusV6Token.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {Actions} from "v4-periphery/src/libraries/Actions.sol";
import {VenueKind} from "../../src/types/ArgusV6Types.sol";
import {FullLineUnitBase} from "../fullline/FullLineUnitBase.sol";
import {IA2R2bV3FlashPool, IA2R2bV3Factory} from "./IA2R2Inflow.t.sol";

/// @notice V-A-01 regression driver: a launch-token loan that reaches the trader through the PositionManager (an
///         excluded address with a permissionless `SWEEP`) instead of straight from its lender. Two lenders:
///         - `viaPoolManager`: inside its own unlock, `take(token, positionManager, y)`, then
///           `positionManager.modifyLiquiditiesWithoutUnlock([SWEEP], [(token, this)])`, then a taxed v4 swap, then
///           the `y` is settled back to the PoolManager;
///         - `viaMarkedPool`: a marked v3 pool's `flash` to the PositionManager, the same `SWEEP`, the taxed v4 swap
///           (its own unlock), then the pool is repaid.
///         With `y == 0` (no loan, no hop) it is the plain trade, the control.
contract IAVAPosmHop is IUnlockCallback {
    IPoolManager public immutable pm;
    IPositionManager public immutable posm;

    constructor(IPoolManager pm_, IPositionManager posm_) {
        pm = pm_;
        posm = posm_;
    }

    function viaPoolManager(PoolKey calldata key, address token, bool zeroForOne, uint256 amountIn, uint256 y)
        external
    {
        pm.unlock(abi.encode(key, token, zeroForOne, amountIn, y));
    }

    function viaMarkedPool(
        IA2R2bV3FlashPool pool,
        PoolKey calldata key,
        address token,
        bool zeroForOne,
        uint256 amountIn,
        uint256 y
    ) external {
        bool t0 = pool.token0() == token;
        pool.flash(address(posm), t0 ? y : 0, t0 ? 0 : y, abi.encode(pool, key, token, zeroForOne, amountIn, y));
    }

    function uniswapV3FlashCallback(uint256, uint256, bytes calldata data) external {
        (address pool, PoolKey memory key, address token, bool zeroForOne, uint256 amountIn, uint256 y) =
            abi.decode(data, (address, PoolKey, address, bool, uint256, uint256));
        require(msg.sender == pool, "callback: not the pool");
        _sweepToSelf(token);
        pm.unlock(abi.encode(key, token, zeroForOne, amountIn, uint256(0)));
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        IERC20(token).transfer(pool, y);
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(pm), "callback: not the PoolManager");
        (PoolKey memory key, address token, bool zeroForOne, uint256 amountIn, uint256 y) =
            abi.decode(data, (PoolKey, address, bool, uint256, uint256));
        if (y != 0) {
            pm.take(Currency.wrap(token), address(posm), y); // PoolManager -> PositionManager
            _sweepToSelf(token); // PositionManager -> this
        }
        SwapParams memory sp;
        sp.zeroForOne = zeroForOne;
        // forge-lint: disable-next-line(unsafe-typecast)
        sp.amountSpecified = -int256(amountIn);
        sp.sqrtPriceLimitX96 = zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        BalanceDelta d = pm.swap(key, sp, ""); // the hook accrues the slice in afterSwap, here
        bool t0 = Currency.unwrap(key.currency0) == token;
        // forge-lint: disable-next-line(unsafe-typecast)
        _settle(key.currency0, int256(d.amount0()) - (t0 ? int256(y) : int256(0)));
        // forge-lint: disable-next-line(unsafe-typecast)
        _settle(key.currency1, int256(d.amount1()) - (t0 ? int256(0) : int256(y)));
        return "";
    }

    /// @dev `SWEEP` sends the PositionManager's whole balance of `token` to `to`; it needs no PoolManager lock.
    function _sweepToSelf(address token) internal {
        bytes[] memory params = new bytes[](1);
        params[0] = abi.encode(Currency.wrap(token), address(this));
        posm.modifyLiquiditiesWithoutUnlock(abi.encodePacked(uint8(Actions.SWEEP)), params);
    }

    function _settle(Currency c, int256 amt) internal {
        if (amt < 0) {
            pm.sync(c);
            // forge-lint: disable-next-line(erc20-unchecked-transfer, unsafe-typecast)
            IERC20(Currency.unwrap(c)).transfer(address(pm), uint256(-amt));
            pm.settle();
        } else if (amt > 0) {
            // forge-lint: disable-next-line(unsafe-typecast)
            pm.take(c, address(this), uint256(amt));
        }
    }
}

/// @notice IA-F2, V-A-01 (High): the IA2-003 rule must hold whichever excluded address the loan passes through last.
///         Before IA-F2 only flags 2 (PoolManager) and 3 (marked pool) were inflow sources, so a loan hopped through
///         the PositionManager (flag 1) entered the earning supply at once and the trader kept ~`y / (S + y)` of its
///         own trade's dividend slice. Since IA-F2 every excluded sender is an inflow source (deny-by-default), and the
///         hop earns nothing in its transaction. Real v4 PoolManager and real v4-periphery PositionManager
///         (`IntegrationUnitBase`), real line; each trade against the same trade without the loan, from one snapshot.
/// forge-config: default.isolate = true
contract IAVAPosmSweepTest is FullLineUnitBase {
    address token;
    ArgusV6Token tk;
    PoolKey key;
    bool q0;
    IAVAPosmHop hop;

    function setUp() public override {
        super.setUp();
        token = _launchOne(USDC, _wallet(W));
        tk = ArgusV6Token(token);
        (key, q0) = _key(token);
        _next(10);
        _tradeRounds(token, 2, 1_000e6); // TRADER and RECIPIENT are the holders
        hop = new IAVAPosmHop(pm, posm);
        _give(USDC, address(hop), 100_000e6);
        assertTrue(tk.isExcluded(address(posm)), "the PositionManager is excluded at launch");
    }

    function test_IAVA_posmSweepLaundersPoolManagerInflow() public {
        uint256 y = tk.balanceOf(address(pm)) * 99 / 100;
        uint256 s = tk.eligibleSupply();
        uint256 trader0 = tk.balanceOf(TRADER);
        emit log_named_uint("eligible supply S (1e18)", s / 1e18);
        emit log_named_uint("PoolManager loan y via the PositionManager (1e18)", y / 1e18);

        // ---- BUY 1,000 USDC.
        uint256 snap = vm.snapshotState();
        (uint256 sliceA, uint256 capA, uint256 trA) = _pmHop(q0, 1_000e6, 0);
        uint256 bought = tk.balanceOf(address(hop));
        vm.revertToState(snap);
        (uint256 sliceB, uint256 capB, uint256 trB) = _pmHop(q0, 1_000e6, y);
        _log("buy", sliceB, sliceB * y / (s + y), capA, capB, trA, trB);
        assertEq(sliceA, sliceB, "the same buy books the same slice");
        assertGt(sliceB, 0);
        assertEq(capA, 0, "a buyer never earns on its own buy");
        assertEq(capB, 0, "V-A-01: the loan swept out of the PositionManager earns nothing in its transaction");
        assertApproxEqAbs(trB, trA, 2, "V-A-01: TRADER's share is the same, loan or not");
        assertApproxEqAbs(trB, sliceB * trader0 / s, 2, "TRADER's pro-rata share of the whole slice");
        assertEq(tk.balanceOf(address(hop)), bought, "the loan was settled: only the bought tokens remain");
        assertEq(tk.balanceOf(address(posm)), 0, "nothing left in the PositionManager");
    }

    /// @notice The sell variant: a seller keeps its pro-rata share of its own sell on what it really holds, and the
    ///         PoolManager loan hopped through the PositionManager adds nothing.
    function test_IAVA_posmSweepLaundersPoolManagerInflowSell() public {
        _pmHop(q0, 1_000e6, 0); // the hop buys in its own transaction, so it holds real tokens to sell
        uint256 bought = tk.balanceOf(address(hop));
        uint256 y = tk.balanceOf(address(pm)) * 99 / 100;
        uint256 s1 = tk.eligibleSupply();
        uint256 snap = vm.snapshotState();
        (uint256 sliceA, uint256 capA, uint256 trA) = _pmHop(!q0, bought / 2, 0);
        vm.revertToState(snap);
        (uint256 sliceB, uint256 capB, uint256 trB) = _pmHop(!q0, bought / 2, y);
        _log("sell", sliceB, sliceB * (bought + y) / (s1 + y), capA, capB, trA, trB);
        assertEq(sliceA, sliceB);
        assertGt(sliceB, 0);
        assertApproxEqAbs(capA, sliceA * bought / s1, 2, "without the loan: the seller's pro-rata share");
        assertApproxEqAbs(capB, capA, 2, "V-A-01: with the loan, the same share and no more");
        assertApproxEqAbs(trB, trA, 2, "V-A-01: TRADER's share is untouched by the loan");
    }

    /// @notice The IA-R2b variant: a marked v3 pool's loan routed through the PositionManager.
    function test_IAVA_posmSweepLaundersMarkedPoolInflow() public {
        IA2R2bV3Factory f = new IA2R2bV3Factory();
        IA2R2bV3FlashPool v3 = new IA2R2bV3FlashPool(address(f), token, USDC);
        f.register(v3);
        vm.prank(SAFE);
        lineControl.addDexFactory(address(f), VenueKind.V3_FEE);
        _swap(A2, token, true, 200_000e6);
        uint256 y = tk.balanceOf(A2);
        vm.prank(A2);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        tk.transfer(address(v3), y);
        tk.markPool(address(v3));
        _next(1);
        _settleRef(token);
        uint256 s = tk.eligibleSupply();
        uint256 trader0 = tk.balanceOf(TRADER);

        uint256 snap = vm.snapshotState();
        (uint256 sliceA, uint256 capA, uint256 trA) = _poolHop(v3, 1);
        vm.revertToState(snap);
        (uint256 sliceB, uint256 capB, uint256 trB) = _poolHop(v3, y);
        _log("marked v3 -> PositionManager, buy", sliceB, sliceB * y / (s + y), capA, capB, trA, trB);
        assertEq(sliceA, sliceB);
        assertGt(sliceB, 0);
        assertEq(capB, 0, "V-A-01: the marked pool's loan swept out of the PositionManager earns nothing");
        assertApproxEqAbs(trB, trA, 2);
        assertApproxEqAbs(trB, sliceB * trader0 / s, 2);
        assertEq(tk.balanceOf(address(v3)), y, "the pool was repaid");
    }

    address constant A2 = address(0xA22);

    function _pmHop(bool zeroForOne, uint256 amt, uint256 y) internal returns (uint256 slice, uint256 cap, uint256 tr) {
        uint256 acc0 = tk.totalAccruedRaw();
        uint256 c0 = tk.pendingOf(address(hop));
        uint256 t0 = tk.pendingOf(TRADER);
        hop.viaPoolManager(key, token, zeroForOne, amt, y);
        slice = tk.totalAccruedRaw() - acc0;
        cap = tk.pendingOf(address(hop)) - c0;
        tr = tk.pendingOf(TRADER) - t0;
    }

    function _poolHop(IA2R2bV3FlashPool v3, uint256 y) internal returns (uint256 slice, uint256 cap, uint256 tr) {
        uint256 acc0 = tk.totalAccruedRaw();
        uint256 c0 = tk.pendingOf(address(hop));
        uint256 t0 = tk.pendingOf(TRADER);
        hop.viaMarkedPool(v3, key, token, q0, 1_000e6, y);
        slice = tk.totalAccruedRaw() - acc0;
        cap = tk.pendingOf(address(hop)) - c0;
        tr = tk.pendingOf(TRADER) - t0;
    }

    function _log(
        string memory w,
        uint256 slice,
        uint256 expectCap,
        uint256 capA,
        uint256 capB,
        uint256 trA,
        uint256 trB
    ) internal {
        emit log_named_string("case", w);
        emit log_named_uint("  slice", slice);
        emit log_named_uint("  y/(S+y) of the slice (pre-fix capture)", expectCap);
        emit log_named_uint("  trader kept, control", capA);
        emit log_named_uint("  trader kept, loan via PositionManager", capB);
        emit log_named_uint("  TRADER got, control", trA);
        emit log_named_uint("  TRADER got, loan via PositionManager", trB);
    }
}
