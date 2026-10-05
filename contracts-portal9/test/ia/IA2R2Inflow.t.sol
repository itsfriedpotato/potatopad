// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {ArgusV6Token} from "../../src/ArgusV6Token.sol";
import {IArgusV6Token} from "../../src/interfaces/IArgusV6Token.sol";
import {Lane} from "../../src/types/ArgusV6Types.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {FullLineUnitBase} from "../fullline/FullLineUnitBase.sol";
import {IA2FlashTrader} from "./IA2Findings.t.sol";

/// @notice Swaps exact-in on the pool it is told to and settles its own deltas, from inside SOMEONE ELSE's unlock (any
///         address may swap while the PoolManager is unlocked; its deltas are its own and must net to zero before the
///         unlock ends). IA2-003's relay leg "B".
contract IA2R2Relayee {
    IPoolManager public immutable pm;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    function swapAndSettle(PoolKey calldata key, bool zeroForOne, uint256 amountIn) external {
        SwapParams memory sp;
        sp.zeroForOne = zeroForOne;
        // forge-lint: disable-next-line(unsafe-typecast)
        sp.amountSpecified = -int256(amountIn);
        sp.sqrtPriceLimitX96 = zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        BalanceDelta d = pm.swap(key, sp, ""); // the hook accrues the slice here, while this contract holds the relay
        _settle(key.currency0, d.amount0());
        _settle(key.currency1, d.amount1());
    }

    function give(address token, address to, uint256 amount) external {
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        IERC20(token).transfer(to, amount);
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

/// @notice IA2-003's multi-account relay, leg "A": inside its own unlock it takes `flash` launch tokens from the
///         PoolManager, hands them to B, lets B swap (B holds them during `afterSwap`), takes them back and repays.
contract IA2R2Relay is IUnlockCallback {
    IPoolManager public immutable pm;
    IA2R2Relayee public immutable b;

    constructor(IPoolManager pm_, IA2R2Relayee b_) {
        pm = pm_;
        b = b_;
    }

    function run(PoolKey calldata key, address token, bool zeroForOne, uint256 amountIn, uint256 flash) external {
        pm.unlock(abi.encode(key, token, zeroForOne, amountIn, flash));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (PoolKey memory key, address token, bool zeroForOne, uint256 amountIn, uint256 flash) =
            abi.decode(data, (PoolKey, address, bool, uint256, uint256));
        pm.take(Currency.wrap(token), address(this), flash); // A: inflow
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        IERC20(token).transfer(address(b), flash); // A -> B: the inflow moves with the tokens
        b.swapAndSettle(key, zeroForOne, amountIn);
        b.give(token, address(this), flash); // B -> A
        pm.sync(Currency.wrap(token));
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        IERC20(token).transfer(address(pm), flash); // repay
        pm.settle();
        return "";
    }
}

/// @notice Two trades by the same contract in ONE transaction (two unlocks): IA2-003's documented consequence.
contract IA2R2Batch {
    function twice(IA2FlashTrader ft, PoolKey calldata key, address token, bool zeroForOne, uint256 a1, uint256 a2)
        external
    {
        ft.trade(key, token, zeroForOne, a1, 0);
        ft.trade(key, token, zeroForOne, a2, 0);
    }
}

/// @notice Three different traders buy in ONE transaction: the first two hold inflow while later swaps accrue.
contract IA2R2Batch3 {
    function three(IA2FlashTrader[3] calldata t, PoolKey calldata key, address token, bool zeroForOne, uint256 amt)
        external
    {
        for (uint256 i; i < 3; ++i) {
            t[i].trade(key, token, zeroForOne, amt, 0);
        }
    }
}

/// @notice IA-R2, IA2-003 (v2.24 §0.16): launch tokens transferred out of the PoolManager are ineligible for any accrual
///         in the same transaction. Proven on the full line in the unit environment (`FullLineUnitBase`), ISOLATED:
///         every top-level call is its own transaction, as on chain (a non-isolated Forge test is ONE transaction, in
///         which every buy would stay inflow for the rest of the test). The flash attack itself (buy and sell) is the
///         flipped PoC `test/ia/IA2Findings.t.sol::test_IA2_003_...`; the ledger-level difference from Portal 8 is
///         `test/p8diff/P8DiffLedger.t.sol` D-DIV-4.
/// forge-config: default.isolate = true
contract IA2R2InflowTest is FullLineUnitBase {
    address constant A1 = address(0xA11);
    address constant A2 = address(0xA22);

    address token;
    ArgusV6Token tk;
    ArgusV6Escrow esc;
    PoolKey key;
    bool q0;
    IA2FlashTrader ft;
    IA2R2Relayee relayee;
    IA2R2Relay relay;
    IA2R2Batch batch;
    address[] holders;

    function setUp() public override {
        super.setUp();
        token = _launchOne(USDC, _wallet(W));
        tk = ArgusV6Token(token);
        esc = _escrow(token);
        (key, q0) = _key(token);
        _next(10); // past the snipe window
        _tradeRounds(token, 1, 1_000e6); // TRADER holds
        ft = new IA2FlashTrader(pm);
        relayee = new IA2R2Relayee(pm);
        relay = new IA2R2Relay(pm, relayee);
        batch = new IA2R2Batch();
        _give(USDC, address(ft), 1_000_000e6);
        _give(USDC, address(relayee), 1_000_000e6);
        holders.push(TRADER);
        holders.push(RECIPIENT);
        holders.push(A1);
        holders.push(A2);
        holders.push(address(ft));
        holders.push(address(relayee));
        holders.push(address(relay));
        _checkLedger("setUp");
    }

    // ================================================================ across transactions: unchanged
    /// @notice A normal buy, sell and transfer, each in its own transaction, earn exactly as before IA-R2 (Portal 8):
    ///         the later accrual is split pro rata over every eligible balance, the new buyer's included, and no
    ///         inflow survives a transaction.
    function test_IA2R2_normalBuySellTransferUnchangedAcrossTransactions() public {
        // tx: A1 buys.
        _swap(A1, token, true, 500e6);
        assertEq(tk.inflowOf(A1), 0, "no inflow after its transaction");
        assertEq(tk.inflowTotal(), 0);
        uint256 a1Bal = tk.balanceOf(A1);
        assertGt(a1Bal, 0);

        // tx: TRADER sells; A1's new tokens earn their pro-rata share of that sell's slice (Portal 8 behaviour).
        uint256 s = tk.eligibleSupply();
        uint256 acc0 = tk.totalAccruedRaw();
        uint256 p0 = tk.pendingOf(A1);
        _swap(TRADER, token, false, tk.balanceOf(TRADER) / 4);
        uint256 slice = tk.totalAccruedRaw() - acc0;
        assertGt(slice, 0);
        assertApproxEqAbs(tk.pendingOf(A1) - p0, slice * a1Bal / s, 1, "the earlier buyer earns pro rata");

        // tx: A1 transfers half to A2. tx: a buy by TRADER: both earn on what they hold.
        vm.prank(A1);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        tk.transfer(A2, a1Bal / 2);
        uint256 b1 = tk.balanceOf(A1);
        uint256 b2 = tk.balanceOf(A2);
        s = tk.eligibleSupply();
        acc0 = tk.totalAccruedRaw();
        p0 = tk.pendingOf(A1);
        uint256 p2 = tk.pendingOf(A2);
        _swap(TRADER, token, true, 700e6);
        slice = tk.totalAccruedRaw() - acc0;
        assertApproxEqAbs(tk.pendingOf(A1) - p0, slice * b1 / s, 1, "the sender earns on what it kept");
        assertApproxEqAbs(tk.pendingOf(A2) - p2, slice * b2 / s, 1, "the receiver earns on what it received");
        _checkLedger("after");
    }

    // ================================================================ in the same transaction: the consequence
    /// @notice Documented consequence (accepted, §0.16): launch tokens bought from the pool do not earn on later
    ///         accruals in the SAME transaction. A contract buys twice in one transaction: its first buy's tokens earn
    ///         nothing on the second buy's slice (the holders get all of it); from the next transaction they earn.
    function test_IA2R2_poolBoughtTokensSkipLaterAccrualsInTheSameTransaction() public {
        uint256 trader0 = tk.balanceOf(TRADER);
        uint256 s = tk.eligibleSupply();
        uint256 acc0 = tk.totalAccruedRaw();
        uint256 me0 = tk.pendingOf(address(ft));
        uint256 tr0 = tk.pendingOf(TRADER);
        batch.twice(ft, key, token, q0, 400e6, 600e6); // ONE transaction, two buys
        uint256 slices = tk.totalAccruedRaw() - acc0;
        assertGt(tk.balanceOf(address(ft)), 0);
        assertEq(tk.pendingOf(address(ft)) - me0, 0, "the first buy's tokens earned nothing on the second accrual");
        // RECIPIENT and TRADER are the only other holders: between them they got the whole of both slices.
        assertApproxEqAbs(tk.pendingOf(TRADER) - tr0, slices * trader0 / s, 2, "TRADER: its share of both slices");

        // Next transaction: the buyer's whole balance earns pro rata.
        uint256 bal = tk.balanceOf(address(ft));
        s = tk.eligibleSupply();
        acc0 = tk.totalAccruedRaw();
        me0 = tk.pendingOf(address(ft));
        _swap(A1, token, true, 300e6);
        uint256 slice = tk.totalAccruedRaw() - acc0;
        assertApproxEqAbs(tk.pendingOf(address(ft)) - me0, slice * bal / s, 1, "from the next transaction it earns");
        _checkLedger("after");
    }

    /// @notice Several accounts holding inflow at once: three traders buy in one transaction, so traders 1 and 2 hold
    ///         inflow while traders 2 and 3's swaps accrue. Each must be re-checkpointed after every accrual (the
    ///         transient list keeps them all), or its full balance would be credited from a stale checkpoint once the
    ///         transaction ends: the ledger stays exact and none of them earned on its own transaction's slices.
    function test_IA2R2_severalInflowHoldersInOneTransaction() public {
        IA2FlashTrader[3] memory t;
        for (uint256 i; i < 3; ++i) {
            t[i] = new IA2FlashTrader(pm);
            _give(USDC, address(t[i]), 1_000e6);
            holders.push(address(t[i]));
        }
        IA2R2Batch3 b3 = new IA2R2Batch3();
        b3.three(t, key, token, q0, 500e6);
        for (uint256 i; i < 3; ++i) {
            assertGt(tk.balanceOf(address(t[i])), 0);
            assertEq(tk.pendingOf(address(t[i])), 0, "no trader earned in its own transaction");
        }
        _checkLedger("after three buyers");
        // Next transaction: each earns pro rata on its whole balance.
        uint256 s = tk.eligibleSupply();
        uint256 acc0 = tk.totalAccruedRaw();
        _swap(A1, token, true, 300e6);
        uint256 slice = tk.totalAccruedRaw() - acc0;
        for (uint256 i; i < 3; ++i) {
            assertApproxEqAbs(tk.pendingOf(address(t[i])), slice * tk.balanceOf(address(t[i])) / s, 1);
        }
        _checkLedger("next transaction");
    }

    // ================================================================ multi-account relay
    /// @notice A takes `flash` launch tokens from the PoolManager, moves them to B, B swaps (holding them during
    ///         `afterSwap`), B hands them back, A repays: the inflow moved with the tokens, so B earns only on its real
    ///         balance and the holders' share is exactly what it is without the relay.
    function test_IA2R2_multiAccountRelayIsBlocked() public {
        // Half of what the PoolManager holds: B takes its swap output while A still holds the loan, so the PoolManager
        // must physically hold both.
        uint256 flash = tk.balanceOf(address(pm)) / 2;
        uint256 snap = vm.snapshotState();
        // Control: B makes the same buy alone (through its own unlock, via A with a zero loan is not possible: A
        // always takes; so the control is B's swap inside A's unlock with a 1-wei loan).
        (uint256 sliceA, uint256 bA, uint256 aA, uint256 hA) = _relayBuy(1);
        vm.revertToState(snap);
        (uint256 sliceB, uint256 bB, uint256 aB, uint256 hB) = _relayBuy(flash);
        emit log_named_uint("relay: slice", sliceB);
        emit log_named_uint("relay: B's share, 1-wei loan", bA);
        emit log_named_uint("relay: B's share, full loan", bB);
        assertEq(sliceA, sliceB, "the same trade books the same slice");
        assertEq(bB, 0, "B earns nothing on the relayed loan (and holds no real tokens before its buy)");
        assertEq(bA, 0);
        assertEq(aB, 0, "A earns nothing either");
        assertEq(aA, 0);
        assertApproxEqAbs(hB, hA, 2, "TRADER's share is the same with or without the relayed loan");
        assertEq(tk.balanceOf(address(relay)), 0, "the loan was repaid");
        _checkLedger("after");
    }

    function _relayBuy(uint256 flash) internal returns (uint256 slice, uint256 bGain, uint256 aGain, uint256 hGain) {
        uint256 acc0 = tk.totalAccruedRaw();
        uint256 b0 = tk.pendingOf(address(relayee));
        uint256 a0 = tk.pendingOf(address(relay));
        uint256 h0 = tk.pendingOf(TRADER);
        relay.run(key, token, q0, 1_000e6, flash);
        slice = tk.totalAccruedRaw() - acc0;
        bGain = tk.pendingOf(address(relayee)) - b0;
        aGain = tk.pendingOf(address(relay)) - a0;
        hGain = tk.pendingOf(TRADER) - h0;
    }

    // ================================================================ I-3 and ledger exactness, fuzzed
    /// @notice Random sequences of whole transactions - buys, sells, transfers, flash buys and sells, relays, two buys
    ///         in one transaction, claims - and after EVERY one: no inflow survives; the tracked holders are the whole
    ///         eligible cohort; the ledger is exact (`rawLiability >= Σ pendingOf`, and the difference is only flooring
    ///         dust: < one wei per holder plus the two carries); I-3 (escrow holdings cover every owed lane plus
    ///         `rawLiability`, the full-line suite's formula).
    function testFuzz_IA2R2_ledgerExactAndSolventUnderInflow(uint256 seed) public {
        for (uint256 step; step < 10; ++step) {
            uint256 r = uint256(keccak256(abi.encode(seed, step)));
            uint256 op = r % 8;
            uint256 x = r >> 8;
            address who = (x & 1) == 0 ? A1 : A2;
            if (op == 0) {
                _swap(who, token, true, 1e6 + x % 2_000e6);
            } else if (op == 1) {
                address s = (x & 2) == 0 ? who : TRADER;
                uint256 b = tk.balanceOf(s);
                if (b > 1) _swap(s, token, false, 1 + (x >> 2) % (b / 2));
            } else if (op == 2) {
                address to = holders[(x >> 2) % holders.length];
                uint256 b = tk.balanceOf(who);
                if (b != 0) {
                    vm.prank(who);
                    // forge-lint: disable-next-line(erc20-unchecked-transfer)
                    tk.transfer(to, (x >> 8) % (b + 1));
                }
            } else if (op == 3) {
                ft.trade(key, token, q0, 1e6 + x % 1_000e6, tk.balanceOf(address(pm)) * (1 + x % 99) / 100);
            } else if (op == 4) {
                uint256 b = tk.balanceOf(address(ft));
                if (b > 1) {
                    ft.trade(key, token, !q0, 1 + x % (b / 2), tk.balanceOf(address(pm)) * (1 + (x >> 4) % 99) / 100);
                }
            } else if (op == 5) {
                relay.run(key, token, q0, 1e6 + x % 1_000e6, 1 + tk.balanceOf(address(pm)) * (x % 50) / 100);
            } else if (op == 6) {
                batch.twice(ft, key, token, q0, 1e6 + x % 500e6, 1e6 + (x >> 32) % 500e6);
            } else {
                address c = holders[(x >> 2) % holders.length];
                vm.prank(c);
                esc.claimDividends();
            }
            _checkLedger(vm.toString(step));
        }
    }

    function _checkLedger(string memory where) internal view {
        assertEq(tk.inflowTotal(), 0, string.concat(where, ": no inflow outside a transaction"));
        uint256 sumBal;
        uint256 sumPending;
        for (uint256 i; i < holders.length; ++i) {
            sumBal += tk.balanceOf(holders[i]);
            sumPending += tk.pendingOf(holders[i]);
        }
        assertEq(sumBal, tk.eligibleSupply(), string.concat(where, ": the tracked holders are the whole cohort"));
        uint256 liab = tk.rawLiability();
        assertGe(liab, sumPending, string.concat(where, ": nothing counted twice"));
        assertLe(liab - sumPending, holders.length + 2, string.concat(where, ": nothing stranded beyond flooring dust"));
        uint256 holdings = IERC20(USDC).balanceOf(address(esc)) + esc.claims6909();
        uint256 owed = esc.owedTreasury() + esc.poolForfeitOwed() + esc.dividendSurplusOwed()
            + (esc.creatorAccrued() - esc.creatorDrawn()) + esc.laneBudget(Lane.BURN) + esc.laneBudget(Lane.LIQUIDITY)
            + esc.laneBudget(Lane.LOCK) + IArgusV6Token(token).rawLiability();
        assertGe(holdings, owed, string.concat(where, ": I-3"));
    }
}
