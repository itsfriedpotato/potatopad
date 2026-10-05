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
import {VenueKind} from "../../src/types/ArgusV6Types.sol";
import {FullLineUnitBase} from "../fullline/FullLineUnitBase.sol";
import {IA2FlashTrader} from "./IA2Findings.t.sol";
import {IAVAPosmHop} from "./IAVAPosmSweep.t.sol";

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

/// @notice IA-R2b: a Uniswap-v3-shaped pool for `markPool` (`factory`, `token0`, `token1`, `fee`) that lends what it
///         holds through v3's `flash(recipient, amount0, amount1, data)` and checks repayment. A UNIT MOCK: the Arc
///         fork has no v3 pool holding a launch token (launch tokens exist only after a launch on this line). The flash
///         fee is 0 here; a real v3 fee only adds to the borrower's cost, not to what it captures.
contract IA2R2bV3FlashPool {
    address public immutable factory;
    address public immutable token0;
    address public immutable token1;
    uint24 public constant fee = 3_000;

    constructor(address factory_, address a, address b) {
        factory = factory_;
        (token0, token1) = a < b ? (a, b) : (b, a);
    }

    function flash(address recipient, uint256 amount0, uint256 amount1, bytes calldata data) external {
        uint256 b0 = IERC20(token0).balanceOf(address(this));
        uint256 b1 = IERC20(token1).balanceOf(address(this));
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        if (amount0 != 0) IERC20(token0).transfer(recipient, amount0);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        if (amount1 != 0) IERC20(token1).transfer(recipient, amount1);
        IA2R2bV3FlashBorrower(msg.sender).uniswapV3FlashCallback(0, 0, data);
        require(IERC20(token0).balanceOf(address(this)) >= b0, "flash: token0 not repaid");
        require(IERC20(token1).balanceOf(address(this)) >= b1, "flash: token1 not repaid");
    }
}

/// @notice The v3 factory's `getPool(a, b, fee)` lookup that `markPool` confirms a `V3_FEE` pool by.
contract IA2R2bV3Factory {
    mapping(address => mapping(address => mapping(uint24 => address))) public getPool;

    function register(IA2R2bV3FlashPool p) external {
        getPool[p.token0()][p.token1()][p.fee()] = address(p);
        getPool[p.token1()][p.token0()][p.fee()] = address(p);
    }
}

/// @notice IA-R2b attacker (M's Q2): flash-borrows `y` launch tokens from a MARKED v3 pool, makes a taxed v4 swap while
///         holding them (the hook accrues the swap's dividend slice in `afterSwap`), and repays the pool. Before IA-R2b
///         the loan was an eligible balance at once and captured `y / (S + y)` of the slice.
contract IA2R2bV3FlashBorrower is IA2FlashTrader {
    constructor(IPoolManager pm_) IA2FlashTrader(pm_) {}

    function attack(
        IA2R2bV3FlashPool pool,
        uint256 y,
        PoolKey calldata key,
        address token,
        bool zeroForOne,
        uint256 amt
    ) external {
        bool t0 = pool.token0() == token;
        pool.flash(address(this), t0 ? y : 0, t0 ? 0 : y, abi.encode(pool, y, key, token, zeroForOne, amt));
    }

    function uniswapV3FlashCallback(uint256, uint256, bytes calldata data) external {
        (address pool, uint256 y, PoolKey memory key, address token, bool zeroForOne, uint256 amt) =
            abi.decode(data, (address, uint256, PoolKey, address, bool, uint256));
        require(msg.sender == pool, "callback: not the pool");
        this.trade(key, token, zeroForOne, amt, 0); // the taxed v4 swap, while this contract holds the v3 loan
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        IERC20(token).transfer(pool, y); // repay
    }
}

/// @notice IA-V-A A3 op (b): in ONE transaction, a buy whose output goes to a not-yet-marked pool (an eligible
///         account: the tokens are its inflow), `markPool` on it (its inflow leaves the total, `dropInflow`), then a
///         second taxed buy that accrues, with this contract as the recipient.
contract IAVAMarkMidTx is IUnlockCallback {
    IPoolManager public immutable pm;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    function run(address pool, PoolKey calldata key, address token, bool q0, uint256 a1, uint256 a2) external {
        pm.unlock(abi.encode(key, q0, a1, pool)); // the pool's inflow
        ArgusV6Token(token).markPool(pool); // mid-transaction: its inflow is dropped from the total
        pm.unlock(abi.encode(key, q0, a2, address(this))); // an accrual after the mark
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (PoolKey memory key, bool q0, uint256 amt, address to) = abi.decode(data, (PoolKey, bool, uint256, address));
        SwapParams memory sp;
        sp.zeroForOne = q0;
        // forge-lint: disable-next-line(unsafe-typecast)
        sp.amountSpecified = -int256(amt);
        sp.sqrtPriceLimitX96 = q0 ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        BalanceDelta d = pm.swap(key, sp, "");
        (int128 dq, int128 dt) = q0 ? (d.amount0(), d.amount1()) : (d.amount1(), d.amount0());
        (Currency cq, Currency ct) = q0 ? (key.currency0, key.currency1) : (key.currency1, key.currency0);
        pm.sync(cq);
        // forge-lint: disable-next-line(erc20-unchecked-transfer, unsafe-typecast)
        IERC20(Currency.unwrap(cq)).transfer(address(pm), uint256(uint128(-dq)));
        pm.settle();
        // forge-lint: disable-next-line(unsafe-typecast)
        pm.take(ct, to, uint256(uint128(dt)));
        return "";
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

    // ================================================================ IA-R2b: marked pools lend too (M's Q2)
    /// @notice IA-R2b (M's answer to IA-R2 Q2): a pool flagged by `markPool` that offers flash loans (v3 `flash`, v2
    ///         flash swaps) lends exactly as the PoolManager did in IA2-003. A whale's tokens sit in a marked v3 pool
    ///         (excluded, so outside S); the attacker borrows them (`y`), makes a taxed v4 buy while holding them, and
    ///         repays. Before IA-R2b the loan entered the eligible supply at once and the attacker captured
    ///         `y / (S + y)` of its own buy's dividend slice. Now tokens out of a marked pool are this transaction's
    ///         inflow: the attacker earns nothing and TRADER's share is the same as without the loan.
    function test_IA2R2b_flashFromAMarkedV3PoolCapturesNothing() public {
        IA2R2bV3Factory f = new IA2R2bV3Factory();
        IA2R2bV3FlashPool v3 = new IA2R2bV3FlashPool(address(f), token, USDC);
        f.register(v3);
        vm.prank(SAFE);
        lineControl.addDexFactory(address(f), VenueKind.V3_FEE);
        // The pool's liquidity: a whale's launch tokens (here ~72% of the supply), then the pool is marked.
        _swap(A2, token, true, 200_000e6);
        uint256 y = tk.balanceOf(A2);
        vm.prank(A2);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        tk.transfer(address(v3), y);
        tk.markPool(address(v3));
        assertTrue(tk.isExcluded(address(v3)));
        _next(1);
        _settleRef(token);

        IA2R2bV3FlashBorrower atk = new IA2R2bV3FlashBorrower(pm);
        _give(USDC, address(atk), 10_000e6);
        holders.push(address(atk));
        uint256 s = tk.eligibleSupply();
        uint256 trader0 = tk.balanceOf(TRADER);
        emit log_named_uint("eligible supply S (1e18)", s / 1e18);
        emit log_named_uint("borrowed from the marked v3 pool, y (1e18)", y / 1e18);

        uint256 snap = vm.snapshotState();
        (uint256 sliceA, uint256 capA, uint256 trA) = _v3FlashBuy(atk, v3, 1, 1_000e6); // control: a 1-wei loan
        uint256 boughtA = tk.balanceOf(address(atk));
        vm.revertToState(snap);
        (uint256 sliceB, uint256 capB, uint256 trB) = _v3FlashBuy(atk, v3, y, 1_000e6);
        emit log_named_uint("dividend slice of the buy", sliceB);
        emit log_named_uint("y / (S + y) of the slice (the IA2-003 capture)", sliceB * y / (s + y));
        emit log_named_uint("kept by the attacker, 1-wei loan", capA);
        emit log_named_uint("kept by the attacker, loan y", capB);
        emit log_named_uint("to TRADER, 1-wei loan", trA);
        emit log_named_uint("to TRADER, loan y", trB);
        assertEq(sliceA, sliceB, "the same buy books the same slice");
        assertGt(sliceB, 0);
        assertEq(capA, 0, "a buyer never earns on its own buy");
        assertEq(capB, 0, "IA-R2b: the marked pool's loan earns nothing in its transaction");
        assertApproxEqAbs(trB, trA, 2, "IA-R2b: TRADER gets its full share, loan or not");
        assertApproxEqAbs(trB, sliceB * trader0 / s, 2, "TRADER's pro-rata share of the whole slice");
        assertEq(tk.balanceOf(address(v3)), y, "the loan was repaid");
        assertEq(tk.balanceOf(address(atk)), boughtA, "only the bought tokens remain");
        _checkLedger("after the v3 flash");

        // Next transaction: tokens bought out of the marked pool earn like any others (nothing survives the transaction).
        uint256 bal = tk.balanceOf(address(atk));
        s = tk.eligibleSupply();
        uint256 acc0 = tk.totalAccruedRaw();
        _swap(A1, token, true, 300e6);
        assertApproxEqAbs(tk.pendingOf(address(atk)), (tk.totalAccruedRaw() - acc0) * bal / s, 1);
        _checkLedger("next transaction");
    }

    function _v3FlashBuy(IA2R2bV3FlashBorrower atk, IA2R2bV3FlashPool v3, uint256 y, uint256 amt)
        internal
        returns (uint256 slice, uint256 cap, uint256 tr)
    {
        uint256 acc0 = tk.totalAccruedRaw();
        uint256 a0 = tk.pendingOf(address(atk));
        uint256 t0 = tk.pendingOf(TRADER);
        atk.attack(v3, y, key, token, q0, amt);
        slice = tk.totalAccruedRaw() - acc0;
        cap = tk.pendingOf(address(atk)) - a0;
        tr = tk.pendingOf(TRADER) - t0;
    }

    // ================================================================ I-3 and ledger exactness, fuzzed
    /// @notice Random sequences of whole transactions - buys, sells, transfers, flash buys and sells, relays, two buys
    ///         in one transaction, claims, and (IA-V-A A3) a flash from a marked v3 pool, `markPool` on an account that
    ///         holds inflow mid-transaction followed by an accrual, and a PoolManager loan hopped through the
    ///         PositionManager (V-A-01) - and after EVERY one: no inflow survives; the tracked holders are the whole
    ///         eligible cohort; the ledger is exact (`rawLiability >= Σ pendingOf`, and the difference is only flooring
    ///         dust: < one wei per holder plus the two carries); I-3 (escrow holdings cover every owed lane plus
    ///         `rawLiability`, the full-line suite's formula). CAPTURE (IA-V-A A3): after every loan op, the borrower's
    ///         pending rises by at most its pro-rata share of the transaction's slices on the balance it held before
    ///         the transaction (outside the loans). Without this property the fuzz could not fail on V-A-01.
    function testFuzz_IA2R2_ledgerExactAndSolventUnderInflow(uint256 seed) public {
        _fuzzLenders();
        for (uint256 step; step < 10; ++step) {
            uint256 r = uint256(keccak256(abi.encode(seed, step)));
            uint256 op = r % 11;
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
                Cap memory c = _capBefore(address(ft));
                ft.trade(key, token, q0, 1e6 + x % 1_000e6, tk.balanceOf(address(pm)) * (1 + x % 99) / 100);
                _capAfter(c, "flash buy");
            } else if (op == 4) {
                uint256 b = tk.balanceOf(address(ft));
                if (b > 1) {
                    Cap memory c = _capBefore(address(ft));
                    ft.trade(key, token, !q0, 1 + x % (b / 2), tk.balanceOf(address(pm)) * (1 + (x >> 4) % 99) / 100);
                    _capAfter(c, "flash sell");
                }
            } else if (op == 5) {
                relay.run(key, token, q0, 1e6 + x % 1_000e6, 1 + tk.balanceOf(address(pm)) * (x % 50) / 100);
            } else if (op == 6) {
                batch.twice(ft, key, token, q0, 1e6 + x % 500e6, 1e6 + (x >> 32) % 500e6);
            } else if (op == 7) {
                address c = holders[(x >> 2) % holders.length];
                vm.prank(c);
                esc.claimDividends();
            } else if (op == 8) {
                // (a) a flash from the marked v3 pool (W2's IA-R2b Q4: yes).
                Cap memory c = _capBefore(address(fAtk));
                _v3FlashBuy(
                    fAtk, fPool, 1 + tk.balanceOf(address(fPool)) * (1 + x % 99) / 100, 1e6 + (x >> 8) % 1_000e6
                );
                _capAfter(c, "marked v3 flash");
            } else if (op == 9) {
                // (b) markPool on an account holding inflow, mid-transaction, then an accrual.
                IA2R2bV3FlashPool p = new IA2R2bV3FlashPool(address(fFactory), token, USDC);
                fFactory.register(p);
                mid.run(address(p), key, token, q0, 1e6 + x % 1_000e6, 1e6 + (x >> 32) % 1_000e6);
                assertTrue(tk.isExcluded(address(p)));
                assertEq(tk.pendingOf(address(p)), 0, "a marked pool keeps no claim");
            } else {
                // (c) the PositionManager hop (V-A-01): a PoolManager loan swept out of the PositionManager.
                uint256 b = tk.balanceOf(address(hop));
                bool sell = (x & 4) != 0 && b > 1;
                Cap memory c = _capBefore(address(hop));
                hop.viaPoolManager(
                    key,
                    token,
                    sell ? !q0 : q0,
                    sell ? 1 + (x >> 3) % (b / 2) : 1e6 + (x >> 3) % 1_000e6,
                    1 + tk.balanceOf(address(pm)) * (1 + (x >> 40) % 98) / 100
                );
                _capAfter(c, "PositionManager hop");
            }
            _checkLedger(vm.toString(step));
        }
    }

    IA2R2bV3Factory fFactory;
    IA2R2bV3FlashPool fPool;
    IA2R2bV3FlashBorrower fAtk;
    IAVAPosmHop hop;
    IAVAMarkMidTx mid;

    /// @dev The fuzz's lenders: a marked v3 pool holding a whale's tokens (A2 buys them and deposits them, then the pool
    ///      is marked; A2 stays a tracked holder at a zero balance), its borrower, the PositionManager hop and the
    ///      mid-transaction marker.
    function _fuzzLenders() internal {
        fFactory = new IA2R2bV3Factory();
        fPool = new IA2R2bV3FlashPool(address(fFactory), token, USDC);
        fFactory.register(fPool);
        vm.prank(SAFE);
        lineControl.addDexFactory(address(fFactory), VenueKind.V3_FEE);
        _swap(A2, token, true, 50_000e6);
        uint256 y = tk.balanceOf(A2);
        vm.prank(A2);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        tk.transfer(address(fPool), y);
        tk.markPool(address(fPool));
        fAtk = new IA2R2bV3FlashBorrower(pm);
        hop = new IAVAPosmHop(pm, posm);
        mid = new IAVAMarkMidTx(pm);
        _give(USDC, address(fAtk), 1_000_000e6);
        _give(USDC, address(hop), 1_000_000e6);
        _give(USDC, address(mid), 1_000_000e6);
        holders.push(address(fAtk));
        holders.push(address(hop));
        holders.push(address(mid));
        _checkLedger("lenders");
    }

    struct Cap {
        address who;
        uint256 pending;
        uint256 balance;
        uint256 supply;
        uint256 accrued;
    }

    function _capBefore(address who) internal view returns (Cap memory c) {
        c = Cap(who, tk.pendingOf(who), tk.balanceOf(who), tk.eligibleSupply(), tk.totalAccruedRaw());
    }

    /// @dev The borrower's own trades only: a buy accrues over the supply before it (its output is inflow); a sell of
    ///      `x` over `S - x` with `b - x` earning, and `(b - x) / (S - x) <= b / S`. So `slices * b / S` bounds it.
    function _capAfter(Cap memory c, string memory what) internal view {
        uint256 rise = tk.pendingOf(c.who) - c.pending;
        uint256 slices = tk.totalAccruedRaw() - c.accrued;
        uint256 bound = c.supply == 0 ? 0 : slices * c.balance / c.supply;
        assertLe(rise, bound + 2, string.concat(what, ": the borrower earned more than its own balance's share"));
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
