// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {Actions} from "v4-periphery/src/libraries/Actions.sol";
import {ActionConstants} from "v4-periphery/src/libraries/ActionConstants.sol";
import {LiquidityAmounts} from "v4-periphery/src/libraries/LiquidityAmounts.sol";
import {ArgusV6Fees} from "../../../src/libraries/ArgusV6Fees.sol";
import {DirectLocker} from "../../p1c/P1cBase.sol";
import {P4bForkBase} from "../P4bForkBase.sol";

/// @notice R10 attack suite, part 2, on the real hook and executor at Arc fork block 23,926,200 (§6.14 tests):
///         - JIT (`test_jit_*`): with the liquidity gate ON every outside add is refused (R-HOOK-12), during the attack
///           too. With the gate OFF (simulated: the attacker's add goes through Arc's PositionManager with the LOCKER
///           as its `msgSender()`, the one thing the gate checks; removals are not gated) the attacker buys, parks the
///           tokens as a single-sided range just above spot, lets the keeper's cranks buy through it, and exits with
///           no sell tax. That run DOCUMENTS why the gate is a deployment condition; since the 10-08 backlog window it
///           also asserts the recorded profit shape (a profit within 3,000 blocks; after 1,200 blocks except at 1%/10%).
///         - PUMP AND HOLD (`test_pumpAndHold_*`): B/Y 1-30%, pump 25% / 100% of Y, keeper `crank()` every K blocks,
///           "exit now" every round for 3,000 blocks. No profit before BUCKET_WINDOW (1,200) blocks: the acceptance
///           line is "first profit ≥ BUCKET_WINDOW with the gate on" (v2.15 Q-C2), not a comparison with R10.
///         - SANDWICH WITH A THIRD-PARTY SELL (`test_sandwichThirdPartySell_*`): buy → crank → third-party sell → crank
///           → sell is a loss.
///         - GRIEFER (`test_griefOneTick_*`): a griefer buys ~1 tick before every keeper crank: it delays nothing.
///         - FAIRNESS AND LIVENESS (`test_fairness_*`): 6,000 blocks, deep backlog, the default allocation, a seller
///           giving room. (a) keeper `crank()` every K blocks; (b) an attacker forcing `crankBuy` first every K blocks.
///           Executions per group logged (the Q-3 re-measure); both groups must execute under (a); under (b) BUY must
///           never exceed its share. Since the 10-08 review's reconciliation (it names "only as 'LIQUIDITY ran at least
///           once'" as the weakness) every crank call also checks Q-B2's `cap_g = CAP × share_g` exactly, each group's
///           charges stay within its own level's refill, and the starting `cap_g` split is the allocation's.
///         Every crank is checked by the fixture: charge ≤ level, Σ charges ≤ CAP + CAP·h/1,200 (I-12), and the hook's
///         reference moves at most MAX_STEP per block (R-HOOK-8).
contract ArgusV6P4bAttacksTest is P4bForkBase {
    using StateLibrary for IPoolManager;

    // ================================================================ JIT, gate on: refused (R-HOOK-12)
    function test_jit_gateOnRefusesEveryOutsideAdd() public {
        uint16[2][4] memory t = _taxes();
        for (uint256 i; i < 4; ++i) {
            L memory l = _launchTraded(_cfg(t[i][0], t[i][1], 0), 20, 200);
            _income(l, _Y(l));
            _next(1);
            _flat(l, EVE);
            uint256 tokens = _buy(l, EVE, _Y(l) / 20) / 10; // one tenth per round
            Meter memory m = _meterStart(l);
            for (uint256 r; r < 5; ++r) {
                (int24 tl, int24 tu) = _rangeAbove(l, 1);
                uint256 liq = _liqFor(l, tl, tu, tokens);
                uint256 nft = POSM.nextTokenId();
                uint256 posL = POSM.getPositionLiquidity(l.positionId);
                // Through the canonical PositionManager, with the attacker as msgSender().
                vm.startPrank(EVE);
                l.token.transfer(address(POSM), tokens);
                vm.expectRevert();
                POSM.modifyLiquidities(_mintCalldata(l, tl, tu, liq), vm.getBlockTimestamp());
                vm.stopPrank();
                // Directly on the PoolManager, from the attacker's own contract.
                DirectLocker d = new DirectLocker(PM);
                vm.expectRevert();
                d.add(l.key, tl, tu, liq);
                assertEq(POSM.nextTokenId(), nft, "no outside position");
                assertEq(
                    PM.getLiquidity(l.key.toId()),
                    POSM.getPositionLiquidity(l.positionId),
                    "the pool is the own position"
                );
                assertEq(POSM.getPositionLiquidity(l.positionId), posL);
                _crankM(l, m, 0); // the keeper cranks in between: the gate holds at every step
                _next(ArgusV6Fees.K);
            }
            _log(string.concat("P4B|jitGateOn|", _taxTag(l), "|refused=10|maxRefStep=", vm.toString(m.maxRefStep)));
        }
    }

    // ================================================================ JIT, gate off (documents why the gate is required)
    /// 10-08 implementation review, item 5: the gate-off runs now ASSERT what P4B §3.2 / P4C §5 record, per tax
    /// setting over its four runs (2% / 10% of Y, width 1 / 2): every run cranked with the JIT position in place; the
    /// attack profits within 3,000 blocks (the gate is what stops it); and the first profit comes after
    /// BUCKET_WINDOW (1,200) blocks at 1/1, 2/2 and 10/10, but before it at 1%/10%: the documented reason the liquidity
    /// gate is a deployment condition (R-HOOK-12). Re-measured at this head (2026-10-12): earliest first profit 1,270
    /// (1/1), 1,530 (2/2), 1,320 (10/10), 70 (1/10) blocks, as recorded.
    function test_jit_gateOffDocumentsProfit_1_1() public {
        _jitOff(100, 100, false);
    }

    function test_jit_gateOffDocumentsProfit_2_2() public {
        _jitOff(200, 200, false);
    }

    function test_jit_gateOffDocumentsProfit_10_10() public {
        _jitOff(1_000, 1_000, false);
    }

    function test_jit_gateOffDocumentsProfit_1_10() public {
        _jitOff(100, 1_000, true);
    }

    struct Jit {
        uint256 xbps;
        uint256 width;
        uint256 y;
        uint256 x;
        uint256 nft;
        uint256 t0;
        int256 best;
        uint256 bestBlock;
        uint256 firstProfit;
        int256 at1200;
        uint256 executed;
    }

    /// @param earlyProfit true where a gate-off profit before BUCKET_WINDOW is the recorded result (1%/10% only).
    function _jitOff(uint16 b, uint16 s, bool earlyProfit) internal {
        L memory l = _launchTraded(_cfg(b, s, 0), 20, 200);
        _income(l, (_Y(l) * 10_000) / 2_800 * 5 / 10); // a deep backlog (BUY ≈ 50% of Y)
        _next(1);
        uint256 base = vm.snapshotState();
        uint256[2] memory xs = [uint256(200), 1_000];
        int256 best = type(int256).min;
        uint256 firstProfit = type(uint256).max; // the earliest over the four runs
        for (uint256 xi; xi < 2; ++xi) {
            for (uint256 w = 1; w <= 2; ++w) {
                vm.revertToState(base);
                Jit memory j;
                j.xbps = xs[xi];
                j.width = w;
                _jitRun(l, j);
                assertGt(j.executed, 0, "gate off: the keeper's cranks ran with the JIT position in place");
                if (j.best > best) best = j.best;
                if (j.firstProfit != 0 && j.firstProfit < firstProfit) firstProfit = j.firstProfit;
            }
        }
        assertGt(best, 0, "gate off: the JIT attack profits within 3,000 blocks (what the gate prevents)");
        if (earlyProfit) {
            assertLe(firstProfit, ArgusV6Fees.BUCKET_WINDOW, "gate off at 1%/10%: profit before BUCKET_WINDOW (recorded)");
        } else {
            assertGt(firstProfit, ArgusV6Fees.BUCKET_WINDOW, "gate off: no profit before BUCKET_WINDOW at this tax");
        }
    }

    function _jitRun(L memory l, Jit memory j) internal {
        j.y = _Y(l);
        j.x = (j.y * j.xbps) / 10_000;
        _flat(l, EVE);
        uint256 tokens = _buy(l, EVE, j.x);
        (int24 tl, int24 tu) = _rangeAbove(l, j.width);
        uint256 liq = _liqFor(l, tl, tu, tokens);
        j.nft = POSM.nextTokenId();
        vm.prank(EVE);
        l.token.transfer(address(POSM), tokens);
        // GATE OFF: the locker as the PositionManager's msgSender() is exactly what the gate allows.
        vm.prank(address(l.locker));
        POSM.modifyLiquidities(_mintCalldata(l, tl, tu, liq), vm.getBlockTimestamp());
        assertEq(IERC20(address(POSM)).balanceOf(EVE), 1, "the attacker owns the JIT position");
        j.t0 = vm.getBlockNumber();
        j.best = type(int256).min;
        Meter memory m = _meterStart(l);
        for (uint256 r; r < 3_000 / ArgusV6Fees.K; ++r) {
            CrankOut memory o = _crankM(l, m, 0);
            j.executed += (o.buyRan ? 1 : 0) + (o.liqRan ? 1 : 0);
            int256 pnl = _jitExitNow(l, j);
            if (pnl > j.best) (j.best, j.bestBlock) = (pnl, vm.getBlockNumber() - j.t0);
            if (pnl > 0 && j.firstProfit == 0) j.firstProfit = vm.getBlockNumber() - j.t0;
            if (vm.getBlockNumber() - j.t0 <= ArgusV6Fees.BUCKET_WINDOW) j.at1200 = pnl;
            _next(ArgusV6Fees.K);
        }
        string memory head = string.concat(
            "P4B|jitGateOff|", _taxTag(l), "|", _ord(l), "|xbps=", vm.toString(j.xbps), "|width=", vm.toString(j.width)
        );
        _log(
            string.concat(
                head,
                "|executed=",
                vm.toString(j.executed),
                "|pnlAt1200=",
                vm.toString(j.at1200),
                "|best=",
                vm.toString(j.best),
                "|bestPpm=",
                vm.toString(_ppm(j.best, j.y)),
                "|bestBlock=",
                vm.toString(j.bestBlock),
                "|firstProfitBlock=",
                vm.toString(j.firstProfit)
            )
        );
    }

    /// @dev Exit now, on a snapshot: remove the JIT position (no sell tax on an LP exit), sell the leftover tokens.
    function _jitExitNow(L memory l, Jit memory j) internal returns (int256 pnl) {
        uint256 snap = vm.snapshotState();
        uint256 liq = POSM.getPositionLiquidity(j.nft);
        bytes memory actions = abi.encodePacked(uint8(Actions.DECREASE_LIQUIDITY), uint8(Actions.TAKE_PAIR));
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(j.nft, liq, uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(l.key.currency0, l.key.currency1, EVE);
        vm.prank(EVE);
        POSM.modifyLiquidities(abi.encode(actions, params), vm.getBlockTimestamp());
        if (l.token.balanceOf(EVE) != 0) _sellAll(l, EVE);
        pnl = int256(IERC20(l.quote).balanceOf(EVE)) - int256(j.x);
        vm.revertToStateAndDelete(snap);
    }

    /// @dev A range of `w` tick spacings just above spot in the buy direction: it holds launch tokens only.
    function _rangeAbove(L memory l, uint256 w) internal view returns (int24 tl, int24 tu) {
        int24 t = _tick(l);
        // forge-lint: disable-next-line(unsafe-typecast)
        int24 span = int24(int256(w)) * 200;
        if (!l.q0) {
            // buy = tick up; the first spacing boundary strictly above spot
            // test arithmetic: snapping a tick to the 200 spacing is intended.
            // forge-lint: disable-next-line(divide-before-multiply)
            tl = t >= 0 ? (t / 200 + 1) * 200 : (t / 200) * 200;
            if (tl <= t) tl += 200;
            tu = tl + span;
        } else {
            // buy = tick down; the first spacing boundary at or below spot (in range iff tl <= t < tu)
            // test arithmetic: snapping a tick to the 200 spacing is intended.
            // forge-lint: disable-next-line(divide-before-multiply)
            tu = t >= 0 ? (t / 200) * 200 : ((t - 199) / 200) * 200;
            tl = tu - span;
        }
    }

    function _liqFor(L memory l, int24 tl, int24 tu, uint256 tokens) internal pure returns (uint256) {
        uint160 a = TickMath.getSqrtPriceAtTick(tl);
        uint160 b = TickMath.getSqrtPriceAtTick(tu);
        return l.q0
            ? LiquidityAmounts.getLiquidityForAmount1(a, b, tokens)
            : LiquidityAmounts.getLiquidityForAmount0(a, b, tokens);
    }

    function _mintCalldata(L memory l, int24 tl, int24 tu, uint256 liq) internal pure returns (bytes memory) {
        Currency tok = Currency.wrap(address(l.token));
        bytes memory actions =
            abi.encodePacked(uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE), uint8(Actions.SWEEP));
        bytes[] memory params = new bytes[](3);
        params[0] = abi.encode(l.key, tl, tu, liq, type(uint128).max, type(uint128).max, EVE, bytes(""));
        params[1] = abi.encode(tok, ActionConstants.OPEN_DELTA, false);
        params[2] = abi.encode(tok, EVE);
        return abi.encode(actions, params);
    }

    // ================================================================ pump and hold
    function test_pumpAndHold_1_1_pump25() public {
        _pumpAndHold(100, 100, 2_500);
    }

    function test_pumpAndHold_1_1_pump100() public {
        _pumpAndHold(100, 100, 10_000);
    }

    function test_pumpAndHold_2_2_pump25() public {
        _pumpAndHold(200, 200, 2_500);
    }

    function test_pumpAndHold_2_2_pump100() public {
        _pumpAndHold(200, 200, 10_000);
    }

    function test_pumpAndHold_10_10_pump25() public {
        _pumpAndHold(1_000, 1_000, 2_500);
    }

    function test_pumpAndHold_10_10_pump100() public {
        _pumpAndHold(1_000, 1_000, 10_000);
    }

    function test_pumpAndHold_1_10_pump25() public {
        _pumpAndHold(100, 1_000, 2_500);
    }

    function test_pumpAndHold_1_10_pump100() public {
        _pumpAndHold(100, 1_000, 10_000);
    }

    struct PH {
        uint256 byBps;
        uint256 pumpBps;
        uint256 y;
        uint256 x;
        uint256 t0;
        int256 best;
        uint256 firstProfit;
        int256 at1200;
        int256 at3000;
        uint256 executed;
    }

    // ---------------------------------------------------------------- EXEC-01 at other BUY:LIQUIDITY splits
    /// 10-08 implementation review, items 3-4: the EXEC-01 cross-block PoC (pump, hold, let the cranks lift, sell;
    /// P4B §127) at BUY:LIQUIDITY 60:40, 70:30 and 90:10 (creator and dividends 20% each, as the default; the burn and
    /// liquidity lanes still take 60% of the shares, so the run's budget sizing holds), at 1%/1% with the 100% pump.
    /// The same assertion as the default allocation's: no profit before 1,200 blocks, at every B/Y.
    function test_pumpAndHold_buyLiq_60_40_pump100() public {
        _pumpAndHoldCfg(_cfgSplit(100, 100, 3_600, 2_400), 10_000);
    }

    function test_pumpAndHold_buyLiq_70_30_pump100() public {
        _pumpAndHoldCfg(_cfgSplit(100, 100, 4_200, 1_800), 10_000);
    }

    function test_pumpAndHold_buyLiq_90_10_pump100() public {
        _pumpAndHoldCfg(_cfgSplit(100, 100, 5_400, 600), 10_000);
    }

    /// @dev One pump size per test (each test stays well under Foundry's per-test gas ceiling).
    function _pumpAndHold(uint16 b, uint16 s, uint256 pumpBps) internal {
        _pumpAndHoldCfg(_cfg(b, s, 0), pumpBps);
    }

    function _pumpAndHoldCfg(Cfg memory c, uint256 pumpBps) internal {
        _logAlloc(c);
        L memory l = _launchTraded(c, 20, 200);
        uint256 base = vm.snapshotState();
        uint256[4] memory bys = [uint256(100), 500, 1_611, 3_000];
        for (uint256 bi; bi < 4; ++bi) {
            vm.revertToState(base);
            PH memory r;
            r.byBps = bys[bi];
            r.pumpBps = pumpBps;
            _pumpAndHoldRun(l, r);
        }
    }

    function _pumpAndHoldRun(L memory l, PH memory r) internal {
        r.y = _Y(l);
        // Lane budgets (burn + liquidity = 42% of income at the default allocation) of B = byBps of Y.
        _income(l, (r.y * r.byBps * 100) / (10_000 * 42));
        _next(1);
        r.x = (r.y * r.pumpBps) / 10_000;
        _flat(l, EVE);
        _buy(l, EVE, r.x);
        r.t0 = vm.getBlockNumber();
        r.best = type(int256).min;
        Meter memory m = _meterStart(l);
        for (uint256 i; i < 3_000 / ArgusV6Fees.K; ++i) {
            _next(ArgusV6Fees.K);
            CrankOut memory o = _crankM(l, m, 0);
            r.executed += (o.buyRan ? 1 : 0) + (o.liqRan ? 1 : 0);
            int256 pnl = _exitNow(l, r.x);
            uint256 h = vm.getBlockNumber() - r.t0;
            if (pnl > r.best) r.best = pnl;
            if (pnl > 0 && r.firstProfit == 0) r.firstProfit = h;
            if (h <= ArgusV6Fees.BUCKET_WINDOW) {
                r.at1200 = pnl;
                assertLe(pnl, 0, "pump and hold: no profit before 1,200 blocks");
            }
            r.at3000 = pnl;
        }
        string memory head = string.concat(
            "P4B|pumpHold|",
            _taxTag(l),
            "|",
            _ord(l),
            "|byBps=",
            vm.toString(r.byBps),
            "|pumpBps=",
            vm.toString(r.pumpBps)
        );
        _log(
            string.concat(
                head,
                "|executed=",
                vm.toString(r.executed),
                "|pnlAt1200=",
                vm.toString(r.at1200),
                "|pnlAt3000=",
                vm.toString(r.at3000),
                "|best=",
                vm.toString(r.best),
                "|bestPpm=",
                vm.toString(_ppm(r.best, r.y)),
                "|firstProfitBlock=",
                vm.toString(r.firstProfit)
            )
        );
    }

    function _exitNow(L memory l, uint256 x) internal returns (int256 pnl) {
        uint256 snap = vm.snapshotState();
        _sellAll(l, EVE);
        // casting is safe: test balances, ticks and depths are far inside int256 / int24.
        // forge-lint: disable-next-line(unsafe-typecast)
        pnl = int256(IERC20(l.quote).balanceOf(EVE)) - int256(x);
        vm.revertToStateAndDelete(snap);
    }

    // ================================================================ buy → crank → third-party sell → crank → sell
    function test_sandwichThirdPartySell() public {
        uint16[2][4] memory t = _taxes();
        for (uint256 i; i < 4; ++i) {
            for (uint8 o = 1; o <= 2; ++o) {
                L memory l = _launchTraded(_cfg(t[i][0], t[i][1], o), 20, 200);
                _income(l, _Y(l));
                _next(1);
                _dumpTicks(l, TRADER, 2_000); // a dip one block earlier, so the cranks have room
                _next(1);
                uint256 base = vm.snapshotState();
                int256 best = type(int256).min;
                uint256[3] memory xs = [uint256(50), 200, 500];
                for (uint256 xi; xi < 3; ++xi) {
                    vm.revertToState(base);
                    int256 pnl = _sandwich(l, (_Y(l) * xs[xi]) / 10_000);
                    if (pnl > best) best = pnl;
                    assertLt(pnl, 0, "buy, crank, third-party sell, crank, sell loses");
                }
                _log(
                    string.concat(
                        "P4B|sandwich3p|",
                        _taxTag(l),
                        "|",
                        _ord(l),
                        "|best=",
                        vm.toString(best),
                        "|ppm=",
                        vm.toString(_ppm(best, _Y(l)))
                    )
                );
            }
        }
    }

    function _sandwich(L memory l, uint256 x) internal returns (int256) {
        Meter memory m = _meterStart(l);
        _flat(l, EVE);
        _buy(l, EVE, x);
        _crankM(l, m, 1);
        // A third party sells into the lift (the attacker's dip for the next crank).
        _swapL(l, TRADER, false, l.token.balanceOf(TRADER) / 50, 0);
        _crankM(l, m, 2);
        _sellAll(l, EVE);
        // casting is safe: test balances, ticks and depths are far inside int256 / int24.
        // forge-lint: disable-next-line(unsafe-typecast)
        return int256(IERC20(l.quote).balanceOf(EVE)) - int256(x);
    }

    // ================================================================ griefer: 1 tick before each crank
    /// @notice THE TRACKER, EXPECTED-FAIL with its measured numbers (v2.15 §0.7 Q-C1, option (a): keep the per-group
    ///         levels; R10b measurement, PORTAL9_P4C_REPORT.md §3). §6.14 v2.15 states the property as measured: "a
    ///         1-tick griefer delays at most that one crank, except that near `minCrankRaw` the order of cranks can cut
    ///         the other group's level to its (then zero) `cap_g` (measured once: 6 of 65 cranks over 1,200 blocks at
    ///         10%/10%; 0 at the other taxes; a 2-tick griefer, a sell or income alone lose nothing). Liveness only;
    ///         never funds or the I-12 bound." The test below is unchanged from R10 and is run AS WRITTEN through an
    ///         external call. It passes at 1/1 (4/4) and 2/2 (6/6) and fails at 10/10: 65 executed cranks baseline, 59
    ///         griefed (BUY 36 → 35, LIQUIDITY 29 → 24), so 1/10 is never reached inside it (19/19, checked by
    ///         `test_griefOneTick_1_10`). Cause: the LIQUIDITY budget sits near `minCrankRaw`; in the griefed path a BUY
    ///         crank commits while LIQUIDITY is under the floor (`cap_g` = 0), so the cut stores LIQUIDITY's level as 0
    ///         and it refills from 0 against a rising `cap_g`. D2 (freezing a sub-floor group's level) is not adopted
    ///         (Q-C1). This wrapper fails if the failure changes in any way, including if the test starts to pass: then
    ///         drop the wrapper and update the report.
    function test_griefOneTick_expectedFail() public {
        try this.griefOneTickAsWritten() {
            fail("the 1-tick griefer test now passes as written: remove the expected-fail and update the report");
        } catch (bytes memory err) {
            assertEq(
                err,
                // forge-std assertions revert with the cheatcode's `CheatcodeError(string)` (selector 0xeeaa9e6f).
                abi.encodeWithSignature("CheatcodeError(string)", "a 1-tick griefer delays at most one crank: 60 < 65"),
                "fails exactly as measured (10/10: 65 baseline, 59 griefed)"
            );
        }
    }

    /// @notice The 1%/10% case the as-written loop never reaches (it stops at 10/10): the claim holds there.
    function test_griefOneTick_1_10() public {
        uint256[2] memory runs = _griefRuns(100, 1_000);
        assertGe(runs[1] + 1, runs[0], "a 1-tick griefer delays at most one crank");
    }

    /// @dev The R10 test body, unchanged (only `test_griefOneTick` → this external name, and the per-tax runs moved to
    ///      `_griefRuns`). External so the expected-fail wrapper can run it and read its revert.
    function griefOneTickAsWritten() external {
        uint16[2][4] memory t = _taxes();
        for (uint256 i; i < 4; ++i) {
            uint256[2] memory runs = _griefRuns(t[i][0], t[i][1]);
            assertGe(runs[1] + 1, runs[0], "a 1-tick griefer delays at most one crank");
        }
    }

    function _griefRuns(uint16 b, uint16 s) internal returns (uint256[2] memory runs) {
        {
            L memory l = _launchTraded(_cfg(b, s, 0), 20, 200);
            _income(l, _Y(l) / 10);
            _next(1);
            uint256 base = vm.snapshotState();
            for (uint256 g; g < 2; ++g) {
                vm.revertToState(base);
                Meter memory m = _meterStart(l);
                for (uint256 r; r < 1_200 / ArgusV6Fees.K; ++r) {
                    // A seller keeps giving room, so the keeper's cranks have something to do.
                    _swapL(l, TRADER, false, l.token.balanceOf(TRADER) / 200, 0);
                    _next(ArgusV6Fees.K);
                    if (g == 1) _pumpTicks(l, SELLER, 1); // the griefer, same block, before the crank
                    CrankOut memory o = _crankM(l, m, 0);
                    runs[g] += (o.buyRan ? 1 : 0) + (o.liqRan ? 1 : 0);
                }
            }
            _log(
                string.concat(
                    "P4B|grief1tick|",
                    _taxTag(l),
                    "|executedBaseline=",
                    vm.toString(runs[0]),
                    "|executedGriefed=",
                    vm.toString(runs[1])
                )
            );
        }
    }

    // ================================================================ fairness and liveness
    struct Fair {
        uint256 nb;
        uint256 nq;
        uint256 firstLiq;
        uint256 maxGapBuy;
        uint256 lastBuy;
        uint256 t0;
        uint256 sumB; // Σ BUY charges (1e-6 ticks)
        uint256 sumL; // Σ LIQUIDITY charges
        uint256 maxCapB; // the largest cap_BUY seen at a crank call's start
        uint256 maxCapL;
    }

    function test_fairness_1_1_quiet() public {
        _fairness(100, 100, 0);
    }

    function test_fairness_1_1_lightSeller() public {
        _fairness(100, 100, 1);
    }

    function test_fairness_1_1_heavySeller() public {
        _fairness(100, 100, 2);
    }

    function test_fairness_2_2_quiet() public {
        _fairness(200, 200, 0);
    }

    function test_fairness_2_2_lightSeller() public {
        _fairness(200, 200, 1);
    }

    function test_fairness_2_2_heavySeller() public {
        _fairness(200, 200, 2);
    }

    function test_fairness_10_10_quiet() public {
        _fairness(1_000, 1_000, 0);
    }

    function test_fairness_10_10_lightSeller() public {
        _fairness(1_000, 1_000, 1);
    }

    function test_fairness_10_10_heavySeller() public {
        _fairness(1_000, 1_000, 2);
    }

    function test_fairness_1_10_quiet() public {
        _fairness(100, 1_000, 0);
    }

    function test_fairness_1_10_lightSeller() public {
        _fairness(100, 1_000, 1);
    }

    function test_fairness_1_10_heavySeller() public {
        _fairness(100, 1_000, 2);
    }

    /// 10-08 implementation review, item 3: fairness and liveness at BUY:LIQUIDITY 60:40, 70:30 and 90:10 (the default
    /// is 40:20, i.e. 2:1; creator and dividends stay 20% each), at 1%/1% in every room regime: the same acceptance as
    /// v2.14 Q-B2 (both groups execute under the keeper's `crank()` and under forced `crankBuy`-first, and BUY-first
    /// never spends LIQUIDITY's level).
    function test_fairness_buyLiq_60_40_quiet() public {
        _fairnessCfg(_cfgSplit(100, 100, 3_600, 2_400), 0);
    }

    function test_fairness_buyLiq_60_40_lightSeller() public {
        _fairnessCfg(_cfgSplit(100, 100, 3_600, 2_400), 1);
    }

    function test_fairness_buyLiq_60_40_heavySeller() public {
        _fairnessCfg(_cfgSplit(100, 100, 3_600, 2_400), 2);
    }

    function test_fairness_buyLiq_70_30_quiet() public {
        _fairnessCfg(_cfgSplit(100, 100, 4_200, 1_800), 0);
    }

    function test_fairness_buyLiq_70_30_lightSeller() public {
        _fairnessCfg(_cfgSplit(100, 100, 4_200, 1_800), 1);
    }

    function test_fairness_buyLiq_70_30_heavySeller() public {
        _fairnessCfg(_cfgSplit(100, 100, 4_200, 1_800), 2);
    }

    function test_fairness_buyLiq_90_10_quiet() public {
        _fairnessCfg(_cfgSplit(100, 100, 5_400, 600), 0);
    }

    function test_fairness_buyLiq_90_10_lightSeller() public {
        _fairnessCfg(_cfgSplit(100, 100, 5_400, 600), 1);
    }

    function test_fairness_buyLiq_90_10_heavySeller() public {
        _fairnessCfg(_cfgSplit(100, 100, 5_400, 600), 2);
    }

    /// AF-43 (P9 audit final changes; `R2 J7`): the grid's mirror case, BUY:LIQUIDITY 10:90 (LIQUIDITY-heavy; the
    /// round-1 review's 10:90 fairness case), with the same acceptance in every room regime: BUY gets its 1,000 bps
    /// share of CAP and LIQUIDITY executes under both crank orders.
    function test_fairness_buyLiq_10_90_quiet() public {
        _fairnessCfg(_cfgSplit(100, 100, 600, 5_400), 0);
    }

    function test_fairness_buyLiq_10_90_lightSeller() public {
        _fairnessCfg(_cfgSplit(100, 100, 600, 5_400), 1);
    }

    function test_fairness_buyLiq_10_90_heavySeller() public {
        _fairnessCfg(_cfgSplit(100, 100, 600, 5_400), 2);
    }

    /// @dev `_cfg(b, s, 0)` with the burn (BUY) and liquidity shares replaced; creator and dividends stay 2,000 each.
    function _cfgSplit(uint16 b, uint16 s, uint16 burn, uint16 liq) internal pure returns (Cfg memory c) {
        c = _cfg(b, s, 0);
        c.alloc = [uint16(2_000), burn, 2_000, liq];
    }

    function _logAlloc(Cfg memory c) internal pure {
        _log(string.concat("P4B|alloc|buy=", vm.toString(uint256(c.alloc[1])), "|liq=", vm.toString(uint256(c.alloc[3]))));
    }

    /// @dev Room regimes: 0 = quiet (no other trading; the reference catches up K·MAX_STEP = MAX_MOVE between keeper
    ///      cranks), 1 = a light seller (1/1,500 of a holder's bag per round), 2 = a heavy seller (1/150 per round).
    ///      v2.14 (P4b F-1, Q-B2) acceptance: with a deep backlog (the bucket binds) and the default allocation, BOTH
    ///      groups execute at 1/1, 2/2, 10/10 and 1/10, under the keeper's `crank()` AND under forced `crankBuy`-first,
    ///      in every room regime. (v2.13's shared level ran LIQUIDITY at 1%/1% only: PORTAL9_P4B_REPORT.md §8.)
    function _fairness(uint16 b, uint16 s, uint8 room) internal {
        _fairnessCfg(_cfg(b, s, 0), room);
    }

    function _fairnessCfg(Cfg memory c, uint8 room) internal {
        _logAlloc(c);
        L memory l = _launchTraded(c, 20, 200);
        _income(l, _Y(l) * 2); // a deep backlog for 6,000 blocks: the bucket binds
        _next(1);
        uint256 base = vm.snapshotState();
        _assertStartShare(l, c);
        Fair memory k = _fairRun(l, room, 0);
        vm.revertToState(base);
        Fair memory f = _fairRun(l, room, 1);
        assertGt(k.nq, 0, "Q-B2: LIQUIDITY executes under the keeper's crank()");
        assertGt(f.nq, 0, "Q-B2: LIQUIDITY executes under forced crankBuy-first");
    }

    /// @dev Q-B2 (spec v2.30 §0.6): `cap_g = CAP × share_g` from the start-of-call budget shares. Before any crank the
    ///      lane budgets hold the launch's income split by allocation, so BUY's share of CAP is the allocation's
    ///      BUY / (BUY + LIQUIDITY) (6,000 / 7,000 / 9,000 / 1,000 bps at 60:40 / 70:30 / 90:10 / 10:90; 6,666 at the
    ///      default 40:20),
    ///      to rounding (±1 bp). This is what tells the splits apart: the crank COUNTS do not (at 1%/1% every split ran
    ///      10 / 10 per group, session log (ab)), because each level refills at its own `cap_g` (the 10-08 review's
    ///      "only as 'LIQUIDITY ran at least once'").
    function _assertStartShare(L memory l, Cfg memory c) internal view {
        (,, uint256 cB, uint256 cL) = ex.bucketLevelsNow(address(l.token));
        uint256 want = (uint256(c.alloc[1]) * 10_000) / (uint256(c.alloc[1]) + c.alloc[3]);
        uint256 got = (cB * 10_000) / (cB + cL);
        _log(string.concat("P4B|fairShare|", _taxTag(l), "|wantBuyBps=", vm.toString(want), "|capBuyBps=", vm.toString(got)));
        assertApproxEqAbs(got, want, 1, "Q-B2: cap_BUY / CAP = the allocation's BUY share");
    }

    /// @dev Q-B2, at a crank call's start: each `cap_g` is exactly `CAP × budget_g / (budget_BUY + budget_LIQ)`, rounded
    ///      down, a budget under `minCrankRaw` counting 0 (`_groupCaps`). Records the largest of each for the
    ///      per-group bound at the run's end.
    function _checkCapShares(L memory l, Fair memory f) internal view {
        (,, uint256 cB, uint256 cL) = ex.bucketLevelsNow(address(l.token));
        uint256 floor_ = l.escrow.minCrankRaw();
        uint256 bB = _budgetBuy(l);
        uint256 bL = _budgetLiq(l);
        if (bB < floor_) bB = 0;
        if (bL < floor_) bL = 0;
        uint256 total = bB + bL;
        assertEq(cB, total == 0 ? 0 : FullMath.mulDiv(l.cap, bB, total), "Q-B2: cap_BUY = CAP x BUY's budget share");
        assertEq(cL, total == 0 ? 0 : FullMath.mulDiv(l.cap, bL, total), "Q-B2: cap_LIQ = CAP x LIQUIDITY's budget share");
        if (cB > f.maxCapB) f.maxCapB = cB;
        if (cL > f.maxCapL) f.maxCapL = cL;
    }

    function _addCharges(Fair memory f, CrankOut memory o) internal pure {
        f.sumB += o.chargeBuy;
        f.sumL += o.chargeLiq;
    }

    function _fairRun(L memory l, uint8 room, uint8 mode) internal returns (Fair memory f) {
        f.t0 = vm.getBlockNumber();
        f.lastBuy = vm.getBlockNumber();
        Meter memory m = _meterStart(l);
        uint256 lot = room == 0 ? 0 : l.token.balanceOf(TRADER) / (room == 1 ? 1_500 : 150);
        for (uint256 r; r < 6_000 / ArgusV6Fees.K; ++r) {
            if (lot != 0 && l.token.balanceOf(TRADER) >= lot) _swapL(l, TRADER, false, lot, 0);
            _next(ArgusV6Fees.K);
            if (mode == 1) {
                (, uint256 lvL,,) = ex.bucketLevelsNow(address(l.token));
                _checkCapShares(l, f);
                CrankOut memory a = _crankM(l, m, 1); // an attacker forces crankBuy first (own-level check inside)
                _addCharges(f, a);
                if (a.buyRan) {
                    (, uint256 lvL2,,) = ex.bucketLevelsNow(address(l.token));
                    assertEq(lvL2, lvL, "BUY first never spends LIQUIDITY's level");
                    _tally(f, true);
                }
            }
            _checkCapShares(l, f);
            CrankOut memory o = _crankM(l, m, 0); // the keeper
            _addCharges(f, o);
            if (o.buyRan) _tally(f, true);
            if (o.liqRan) _tally(f, false);
        }
        string memory head = string.concat(
            "P4B|fairness|",
            _taxTag(l),
            "|room=",
            room == 0 ? "quiet" : room == 1 ? "lightSeller" : "heavySeller",
            "|mode=",
            mode == 0 ? "keeperCrank" : "forcedBuyFirst"
        );
        _log(
            string.concat(
                head,
                "|blocks=6000|buyExecuted=",
                vm.toString(f.nb),
                "|liqExecuted=",
                vm.toString(f.nq),
                "|firstLiqBlock=",
                vm.toString(f.firstLiq == 0 ? 0 : f.firstLiq - f.t0),
                "|maxBuyGapBlocks=",
                vm.toString(f.maxGapBuy),
                "|chargedBuy=",
                vm.toString(f.sumB),
                "|chargedLiq=",
                vm.toString(f.sumL)
            )
        );
        assertGt(f.nb, 0, "BUY executes");
        // Q-B2: a group's charge comes off its OWN level, which refills at its own cap_g per BUCKET_WINDOW and never
        // holds more than cap_g, so over h blocks each group is charged at most cap_g,max · (1 + h / 1,200): BUY never
        // takes LIQUIDITY's share, even when an attacker forces crankBuy first (the header's "(b)").
        uint256 h = vm.getBlockNumber() - f.t0;
        assertLe(f.sumB, f.maxCapB + (f.maxCapB * h) / ArgusV6Fees.BUCKET_WINDOW, "Q-B2: BUY charged within its own share");
        assertLe(f.sumL, f.maxCapL + (f.maxCapL * h) / ArgusV6Fees.BUCKET_WINDOW, "Q-B2: LIQUIDITY charged within its own share");
    }

    function _tally(Fair memory f, bool buy) internal view {
        if (buy) {
            ++f.nb;
            if (vm.getBlockNumber() - f.lastBuy > f.maxGapBuy) f.maxGapBuy = vm.getBlockNumber() - f.lastBuy;
            f.lastBuy = vm.getBlockNumber();
        } else {
            ++f.nq;
            if (f.firstLiq == 0) f.firstLiq = vm.getBlockNumber();
        }
    }
}
