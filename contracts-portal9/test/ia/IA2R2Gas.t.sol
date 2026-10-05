// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {FullLineUnitBase} from "../fullline/FullLineUnitBase.sol";

/// @notice IA-R2 gas evidence for IA2-003 (v2.24 §0.16 asks for the gas per transfer and per swap). Each measured call
///         is one whole transaction (ISOLATED), so the numbers include the 21,000 intrinsic gas and cold storage, as on
///         chain. The file uses only APIs that also exist on `portal9/ia-base`, so the identical file measures both
///         sides; the delta is reported in docs/portal9/audit/IA_R2_REPORT.md. It asserts nothing about the numbers.
/// forge-config: default.isolate = true
contract IA2R2GasTest is FullLineUnitBase {
    address constant A1 = address(0xA11);

    function test_IA2R2_gas_transferAndSwap() public {
        address token = _launchOne(USDC, _wallet(W));
        _next(10);
        _tradeRounds(token, 1, 1_000e6); // TRADER holds; dividends have accrued
        (PoolKey memory key, bool q0) = _key(token);
        _give(USDC, A1, 10_000e6);
        vm.startPrank(A1, A1);
        IERC20(USDC).approve(address(trader), type(uint256).max);
        IERC20(token).approve(address(trader), type(uint256).max);
        vm.stopPrank();
        vm.startPrank(TRADER, TRADER);
        IERC20(USDC).approve(address(trader), type(uint256).max);
        IERC20(token).approve(address(trader), type(uint256).max);
        vm.stopPrank();
        uint256 x = IERC20(token).balanceOf(TRADER) / 10;

        // Transfers between two eligible holders (both checkpointed): to a new holder, then to an existing one.
        vm.prank(TRADER);
        uint256 g0 = gasleft();
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        IERC20(token).transfer(A1, x);
        emit log_named_uint("tx gas: transfer, holder -> new holder", g0 - gasleft());
        vm.prank(TRADER);
        g0 = gasleft();
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        IERC20(token).transfer(A1, x);
        emit log_named_uint("tx gas: transfer, holder -> holder", g0 - gasleft());

        // Swaps through the stateless router (the hook books and accrues; the buy's tokens come out of the PoolManager).
        emit log_named_uint("tx gas: buy 500 USDC (exact in)", _swapGas(A1, key, q0, true, 500e6));
        emit log_named_uint("tx gas: buy 500 USDC, again", _swapGas(A1, key, q0, true, 500e6));
        emit log_named_uint("tx gas: sell 1/4 of balance", _swapGas(A1, key, q0, false, IERC20(token).balanceOf(A1) / 4));
        emit log_named_uint("tx gas: sell 1/4 of balance, again", _swapGas(A1, key, q0, false, IERC20(token).balanceOf(A1) / 4));
    }

    function _swapGas(address who, PoolKey memory key, bool q0, bool isBuy, uint256 amountIn) internal returns (uint256) {
        SwapParams memory sp;
        sp.zeroForOne = isBuy == q0;
        // forge-lint: disable-next-line(unsafe-typecast)
        sp.amountSpecified = -int256(amountIn);
        sp.sqrtPriceLimitX96 = sp.zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        vm.prank(who, who);
        uint256 g0 = gasleft();
        trader.swap(key, sp);
        return g0 - gasleft();
    }
}
