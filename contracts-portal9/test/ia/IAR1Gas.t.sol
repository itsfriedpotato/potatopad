// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {ArgusV6Fees} from "../../src/libraries/ArgusV6Fees.sol";
import {FullLineUnitBase} from "../fullline/FullLineUnitBase.sol";

/// @title IAR1Gas - IA-R1 measurement only (docs/portal9/audit/IA_R1_REPORT.md): the gas of one public buy, one public
///        sell and each crank entry point on the full line (unit environment), so the report can state the per-swap and
///        crank gas deltas of the IA-R1 fixes. It asserts only that each crank executed; the numbers are logged.
///        The same file runs unchanged against the pre-fix tree for the "before" column.
///        IA-F1 (IA-V-B N3): ISOLATED, so each measured call is its own transaction (cold storage, intrinsic gas
///        included), as on chain and as W2's ledger needs. IA-R1's figures were warm, single-transaction ones; both
///        are in IA_R1_REPORT.md §IA-F1.
/// forge-config: default.isolate = true
contract IAR1GasTest is FullLineUnitBase {
    /// @dev A USDC launch with lane income and a converged reference, ready for both crank groups.
    function _readyLaunch() internal returns (address token) {
        token = _launchOne(USDC, _wallet(W));
        _next(10);
        _tradeRounds(token, 4, 300e6);
        _next(ArgusV6Fees.K);
    }

    /// @dev The gas of `trader.swap` alone (funding and approvals outside the measurement).
    function _swapGas(address token, bool isBuy, uint256 amountIn) internal returns (uint256 g) {
        (PoolKey memory key, bool q0) = _key(token);
        address q = Currency.unwrap(q0 ? key.currency0 : key.currency1);
        if (isBuy) _give(q, TRADER, amountIn);
        vm.startPrank(TRADER, TRADER);
        IERC20(q).approve(address(trader), type(uint256).max);
        IERC20(token).approve(address(trader), type(uint256).max);
        SwapParams memory sp;
        sp.zeroForOne = isBuy == q0;
        // forge-lint: disable-next-line(unsafe-typecast)
        sp.amountSpecified = -int256(amountIn);
        sp.sqrtPriceLimitX96 = sp.zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        g = gasleft();
        trader.swap(key, sp);
        g -= gasleft();
        vm.stopPrank();
    }

    function test_IAR1_gas_swapAndCranks() public {
        address token = _readyLaunch();
        uint256 snap = vm.snapshotState();

        uint256 gBuy = _swapGas(token, true, 100e6);
        _next(1);
        uint256 gSell = _swapGas(token, false, IERC20(token).balanceOf(TRADER) / 4);
        emit log_named_uint("public buy, 100 USDC exact-in, gas", gBuy);
        emit log_named_uint("public sell, exact-in, gas", gSell);
        vm.revertToState(snap);

        vm.prank(KEEPER, KEEPER);
        uint256 g = gasleft();
        _ex().crankLiquidity(token);
        g -= gasleft();
        (,,, uint32 ll) = _ex().launchState(token);
        assertEq(ll, vm.getBlockNumber(), "crankLiquidity executed");
        emit log_named_uint("crankLiquidity (executed), gas", g);
        vm.revertToState(snap);

        vm.prank(KEEPER, KEEPER);
        g = gasleft();
        _ex().crank(token);
        g -= gasleft();
        (,, uint32 lb, uint32 ll2) = _ex().launchState(token);
        assertEq(lb, vm.getBlockNumber(), "crank: BUY executed");
        assertEq(ll2, vm.getBlockNumber(), "crank: LIQUIDITY executed");
        emit log_named_uint("crank (BUY + LIQUIDITY executed), gas", g);
        vm.revertToState(snap);

        vm.prank(KEEPER, KEEPER);
        g = gasleft();
        _ex().crankBuy(token);
        g -= gasleft();
        emit log_named_uint("crankBuy (executed), gas", g);
    }
}
