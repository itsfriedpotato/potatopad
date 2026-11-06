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
import {FullLineUnitBase} from "../fullline/FullLineUnitBase.sol";

/// @notice V-A-03 gas driver. In ONE transaction: a buy whose output is spread 1 wei each over `n` fresh accounts (each
///         becomes an inflow holder and is listed), or `m` take-and-return round trips of the same account (each a
///         0 -> non-zero inflow transition), then `k` more taxed buys; the gas of each later buy is recorded.
contract IAVAFanout is IUnlockCallback {
    IPoolManager public immutable pm;
    uint256[] public swapGas;
    bool public secondCallOk;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    function run(PoolKey calldata key, address token, bool q0, uint256 n, uint256 m, uint256 k) external {
        delete swapGas;
        pm.unlock(abi.encode(uint8(0), key, token, q0, n, m, k));
    }

    /// @notice IA-V-A's two-call case: the first call grows the list (`n` holders); the second is one buy sent with
    ///         `gasForSecond` (a caller's estimate made without the list). Records whether the second call succeeded.
    function twoCalls(PoolKey calldata key, address token, bool q0, uint256 n, uint256 gasForSecond) external {
        pm.unlock(abi.encode(uint8(0), key, token, q0, n, uint256(0), uint256(0)));
        (secondCallOk,) = address(this).call{gas: gasForSecond}(abi.encodeCall(this.buyOnce, (key, q0)));
    }

    function buyOnce(PoolKey calldata key, bool q0) external {
        pm.unlock(abi.encode(uint8(1), key, address(0), q0, uint256(0), uint256(0), uint256(0)));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(pm), "not the PoolManager");
        (uint8 mode, PoolKey memory key, address token, bool q0, uint256 n, uint256 m, uint256 k) =
            abi.decode(data, (uint8, PoolKey, address, bool, uint256, uint256, uint256));
        if (mode == 1) {
            _buy(key, q0, 10e6);
            return "";
        }
        if (n != 0) {
            _buy(key, q0, 100e6); // inflow here, moved 1 wei at a time
            for (uint256 i; i < n; ++i) {
                // casting to 'uint160' is safe because `i < n <= 500`.
                // forge-lint: disable-next-line(erc20-unchecked-transfer, unsafe-typecast)
                IERC20(token).transfer(address(uint160(0xF00000 + i)), 1);
            }
        }
        for (uint256 i; i < m; ++i) {
            pm.take(Currency.wrap(token), address(this), 1e18); // 0 -> non-zero inflow: one list push before IA-F2
            pm.sync(Currency.wrap(token));
            // forge-lint: disable-next-line(erc20-unchecked-transfer)
            IERC20(token).transfer(address(pm), 1e18); // back to an excluded address: inflow 0 again
            pm.settle();
        }
        if (m != 0) _buy(key, q0, 10e6); // ends holding inflow, so every listed entry of this account is re-checkpointed
        for (uint256 i; i < k; ++i) {
            uint256 g = gasleft();
            _buy(key, q0, 10e6);
            swapGas.push(g - gasleft());
        }
        return "";
    }

    function _buy(PoolKey memory key, bool q0, uint256 amountIn) internal {
        SwapParams memory sp;
        sp.zeroForOne = q0;
        // forge-lint: disable-next-line(unsafe-typecast)
        sp.amountSpecified = -int256(amountIn);
        sp.sqrtPriceLimitX96 = q0 ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        BalanceDelta d = pm.swap(key, sp, "");
        _settle(key.currency0, d.amount0());
        _settle(key.currency1, d.amount1());
    }

    function _settle(Currency c, int128 amt) internal {
        if (amt < 0) {
            pm.sync(c);
            // forge-lint: disable-next-line(erc20-unchecked-transfer, unsafe-typecast)
            IERC20(Currency.unwrap(c)).transfer(address(pm), uint256(uint128(-amt)));
            pm.settle();
        } else if (amt > 0) {
            // forge-lint: disable-next-line(unsafe-typecast)
            pm.take(c, address(this), uint256(uint128(amt)));
        }
    }
}

/// @notice IA-F2, V-A-03 (Low): the inflow re-checkpoint list. Measured, not capped (M): the gas of a taxed buy made
///         after `n` inflow holders were created in the same transaction, for n = 0/10/100/500 and the 1st and 5th
///         later accrual; IA-V-A's two-call case; and the IA-F2 dedupe (an account is listed at most once per
///         transaction, so `m` round trips through an excluded address cost the later accruals nothing extra).
/// forge-config: default.isolate = true
contract IAVAInflowGasTest is FullLineUnitBase {
    address token;
    ArgusV6Token tk;
    PoolKey key;
    bool q0;
    IAVAFanout fan;

    function setUp() public override {
        super.setUp();
        token = _launchOne(USDC, _wallet(W));
        tk = ArgusV6Token(token);
        (key, q0) = _key(token);
        _next(10);
        _tradeRounds(token, 2, 1_000e6);
        fan = new IAVAFanout(pm);
        _give(USDC, address(fan), 10_000_000e6);
    }

    function test_IAVA_inflowListGas() public {
        uint256[4] memory ns = [uint256(0), 10, 100, 500];
        uint256[4] memory g1;
        uint256[4] memory g5;
        for (uint256 j; j < 4; ++j) {
            uint256 snap = vm.snapshotState();
            fan.run(key, token, q0, ns[j], 0, 5);
            g1[j] = fan.swapGas(0);
            g5[j] = fan.swapGas(4);
            assertEq(tk.inflowTotal(), 0, "no inflow after the transaction");
            vm.revertToState(snap);
            emit log_named_uint(string.concat("n=", vm.toString(ns[j]), ": gas of the 1st later buy"), g1[j]);
            emit log_named_uint(string.concat("n=", vm.toString(ns[j]), ": gas of the 5th later buy"), g5[j]);
        }
        // Linear in n: each listed holder still holding inflow costs one re-checkpoint per later accrual.
        // (n=0's 1st buy is the transaction's first touch of the pool and ledger slots, so it pays cold access; the 5th
        // is the warm baseline.)
        assertGt(g5[3], g5[2]);
        assertGt(g5[2], g5[1]);
        emit log_named_uint("per listed holder, per later accrual (5th buy, n=500 vs n=0)", (g5[3] - g5[0]) / 500);

        // IA-V-A's two-call case: the second call is sent with 1.5x the gas of a lone buy (an estimate made without
        // the list) after the first call listed 500 holders.
        uint256 snap2 = vm.snapshotState();
        uint256 g0 = gasleft();
        fan.buyOnce(key, q0);
        uint256 lone = g0 - gasleft();
        vm.revertToState(snap2);
        emit log_named_uint("two-call: gas of a lone buy (the estimate)", lone);
        fan.twoCalls(key, token, q0, 0, lone * 3 / 2);
        assertTrue(fan.secondCallOk(), "control: with no list, 1.5x the estimate is enough");
        vm.revertToState(snap2);
        fan.twoCalls(key, token, q0, 500, lone * 3 / 2);
        emit log_named_string(
            "two-call: second call after 500 listed holders, 1.5x estimate",
            fan.secondCallOk() ? "ok" : "reverted (out of gas)"
        );
        assertFalse(fan.secondCallOk(), "V-A-03 (documented, no cap): a grown list can push a swap past its estimate");
    }

    /// @notice IA-F2 dedupe: 200 take-and-return round trips of ONE account in one transaction list it once, so the
    ///         later buy costs what it costs after a single round trip (before IA-F2: 200 entries, 200 re-checkpoints).
    function test_IAVA_inflowListDedupe() public {
        uint256 snap = vm.snapshotState();
        fan.run(key, token, q0, 0, 1, 1);
        uint256 once = fan.swapGas(0);
        vm.revertToState(snap);
        fan.run(key, token, q0, 0, 200, 1);
        uint256 many = fan.swapGas(0);
        emit log_named_uint("later buy after 1 round trip", once);
        emit log_named_uint("later buy after 200 round trips", many);
        assertApproxEqAbs(many, once, 5_000, "IA-F2: the account is listed once per transaction");
        assertEq(tk.inflowTotal(), 0);
    }
}
