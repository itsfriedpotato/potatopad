// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {TickMath} from "v4-core/libraries/TickMath.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {ArgusV6Fees} from "../../../src/libraries/ArgusV6Fees.sol";
import {P4bForkBase} from "../P4bForkBase.sol";

/// @notice R10 attack suite, part 1: the RATCHET (R-EX-2, §6.14 tests; recheck 2026-10-01 §2) on the real hook and
///         executor, Arc fork block 23,926,200. The attacker buys in a dip, lets a crank lift the price, sells back to
///         the anchor (or below it) so the next crank gets a fresh MAX_MOVE of room, and exits.
///         - ONE BLOCK (`test_ratchetOneBlock_*`): dips 0, 500, 2,000 and 8,000 ticks below the reference (a third party's
///           sell one block earlier); attacker buys of 0.5-5% of the own depth Y; variants A (sell back to the anchor
///           between BUY and LIQUIDITY, separate calls in one block), B (sell 50 ticks BELOW the anchor between them)
///           and C (BUY + LIQUIDITY in one `crank(token)` call). Both token orderings. Every run must lose.
///         - ACROSS BLOCKS (`test_ratchetMultiBlock_*`): the same ratchet repeated every K blocks for 3,000 blocks
///           (BUY + LIQUIDITY in separate calls, the attacker selling back to the anchor after each); "exit now" PnL on a
///           snapshot after every round. No exit is profitable before BUCKET_WINDOW (1,200) blocks: the acceptance
///           line is "first profit ≥ BUCKET_WINDOW with the gate on" (v2.15 Q-C2), not a comparison with R10.
///         Every crank is checked: charge ≤ level, Σ charges ≤ CAP + CAP·h/1,200 (I-12), and the reference moves at
///         most MAX_STEP per block (R-HOOK-8).
contract ArgusV6P4bRatchetTest is P4bForkBase {
    struct Run {
        int256 best;
        int256 bestPpm;
        uint256 bestDip;
        uint256 bestX;
        uint8 bestVariant;
        uint256 runs;
        uint256 executedCranks;
    }

    // ================================================================ one block
    function test_ratchetOneBlock_1_1() public {
        _oneBlock(100, 100);
    }

    function test_ratchetOneBlock_2_2() public {
        _oneBlock(200, 200);
    }

    function test_ratchetOneBlock_10_10() public {
        _oneBlock(1_000, 1_000);
    }

    function test_ratchetOneBlock_1_10() public {
        _oneBlock(100, 1_000);
    }

    function _oneBlock(uint16 b, uint16 s) internal {
        for (uint8 o = 1; o <= 2; ++o) {
            L memory l = _launchTraded(_cfg(b, s, o), 20, 200);
            // A deep backlog: the bucket, not the budget, binds (BUY ≈ 20% of Y, LIQUIDITY ≈ 10%).
            _income(l, (_Y(l) * 10_000) / 2_800 * 2 / 10);
            _next(1);
            uint256 base = vm.snapshotState();
            Run memory r;
            r.best = type(int256).min;
            uint256[4] memory dips = [uint256(0), 500, 2_000, 8_000];
            for (uint256 d; d < dips.length; ++d) {
                vm.revertToState(base);
                if (dips[d] != 0) _dumpTicks(l, TRADER, dips[d]);
                _next(1);
                _oneBlockGrid(l, dips[d], r);
            }
            _log(
                string.concat(
                    "P4B|ratchet1-best|",
                    _taxTag(l),
                    "|",
                    _ord(l),
                    "|runs=",
                    vm.toString(r.runs),
                    "|executedCranks=",
                    vm.toString(r.executedCranks),
                    "|best=",
                    vm.toString(r.best),
                    "|ppm=",
                    vm.toString(r.bestPpm)
                )
            );
            _log(
                string.concat(
                    "    at dip=",
                    vm.toString(r.bestDip),
                    " xbps=",
                    vm.toString(r.bestX),
                    " v=",
                    vm.toString(uint256(r.bestVariant))
                )
            );
            // When the attacker's own buy is larger than the dip (always at dip 0) it uses the room above the
            // reference and the crank skips ROOM; the rest of the grid runs against executed cranks.
            assertGe(r.executedCranks, r.runs / 2, "the attack ran against executed cranks");
            vm.revertToState(base);
        }
    }

    function _oneBlockGrid(L memory l, uint256 dip, Run memory r) internal {
        uint256 atDip = vm.snapshotState();
        uint256 y = _Y(l);
        uint256[4] memory xs = [uint256(50), 100, 200, 500]; // bps of Y
        for (uint256 xi; xi < xs.length; ++xi) {
            for (uint8 v; v < 3; ++v) {
                vm.revertToState(atDip);
                (int256 pnl, uint256 executed) = _ratchet(l, (y * xs[xi]) / 10_000, v);
                int256 ppm = _ppm(pnl, y);
                ++r.runs;
                r.executedCranks += executed;
                _logOne(l, dip, xs[xi], v, pnl, ppm, executed);
                if (pnl > r.best) {
                    r.best = pnl;
                    r.bestPpm = ppm;
                    r.bestDip = dip;
                    r.bestX = xs[xi];
                    r.bestVariant = v;
                }
                assertLt(pnl, 0, "one-block ratchet loses");
            }
        }
    }

    function _logOne(L memory l, uint256 dip, uint256 xbps, uint8 v, int256 pnl, int256 ppm, uint256 executed)
        internal
        pure
    {
        string memory head = string.concat("P4B|ratchet1|", _taxTag(l), "|", _ord(l), "|dip=", vm.toString(dip));
        _log(
            string.concat(
                head,
                "|xbps=",
                vm.toString(xbps),
                "|v=",
                vm.toString(uint256(v)),
                "|pnl=",
                vm.toString(pnl),
                "|ppm=",
                vm.toString(ppm),
                "|cranks=",
                vm.toString(executed)
            )
        );
    }

    /// @dev One attack in the current block. v0: buy, crankBuy, sell to the anchor, crankLiquidity, sell all.
    ///      v1: the same, selling 50 ticks BELOW the anchor between the cranks. v2: buy, crank(token), sell all.
    function _ratchet(L memory l, uint256 x, uint8 v) internal returns (int256 pnl, uint256 executed) {
        Meter memory m = _meterStart(l);
        _flat(l, EVE);
        _buy(l, EVE, x);
        CrankOut memory a;
        CrankOut memory c;
        if (v == 2) {
            a = _crankM(l, m, 0);
        } else {
            a = _crankM(l, m, 1);
            _sellToAnchor(l, v == 1 ? 50 : 0);
            c = _crankM(l, m, 2);
        }
        _sellAll(l, EVE);
        executed = (a.buyRan ? 1 : 0) + (a.liqRan ? 1 : 0) + (c.liqRan ? 1 : 0);
        // casting is safe: test balances, ticks and depths are far inside int256 / int24.
        // forge-lint: disable-next-line(unsafe-typecast)
        pnl = int256(IERC20Like(l.quote).balanceOf(EVE)) - int256(x);
    }

    /// @dev Sell back to this block's stored anchor, minus `below` ticks.
    function _sellToAnchor(L memory l, uint256 below) internal {
        (uint160 anchorUp, uint32 anchorBlock,,) = ex.launchState(address(l.token));
        if (anchorBlock != vm.getBlockNumber()) return;
        uint256 target = below == 0
            ? uint256(anchorUp)
            // casting is safe: test balances, ticks and depths are far inside int256 / int24.
            // forge-lint: disable-next-line(unsafe-typecast)
            : FullMath.mulDiv(anchorUp, Q96, TickMath.getSqrtPriceAtTick(int24(int256(below))));
        _sellTo(l, EVE, target);
    }

    // ================================================================ across blocks
    function test_ratchetMultiBlock_1_1() public {
        _multiBlock(100, 100);
    }

    function test_ratchetMultiBlock_2_2() public {
        _multiBlock(200, 200);
    }

    function test_ratchetMultiBlock_10_10() public {
        _multiBlock(1_000, 1_000);
    }

    function test_ratchetMultiBlock_1_10() public {
        _multiBlock(100, 1_000);
    }

    struct MB {
        uint256 dip;
        uint256 xbps;
        uint256 y;
        uint256 x;
        uint256 t0;
        int256 best;
        uint256 firstProfit;
        uint256 executed;
    }

    function _multiBlock(uint16 b, uint16 s) internal {
        L memory l = _launchTraded(_cfg(b, s, 0), 20, 200);
        _income(l, (_Y(l) * 10_000) / 2_800 * 5 / 10); // BUY ≈ 50% of Y, LIQUIDITY ≈ 25%: never budget-bound
        _next(1);
        uint256 base = vm.snapshotState();
        uint256[2] memory dips = [uint256(2_000), 8_000];
        uint256[2] memory xs = [uint256(200), 1_000];
        for (uint256 d; d < dips.length; ++d) {
            for (uint256 xi; xi < xs.length; ++xi) {
                vm.revertToState(base);
                MB memory r;
                r.dip = dips[d];
                r.xbps = xs[xi];
                _multiBlockRun(l, r);
            }
        }
    }

    function _multiBlockRun(L memory l, MB memory r) internal {
        _dumpTicks(l, TRADER, r.dip);
        _next(1);
        r.y = _Y(l);
        r.x = (r.y * r.xbps) / 10_000;
        _flat(l, EVE);
        _buy(l, EVE, r.x);
        r.t0 = vm.getBlockNumber();
        r.best = type(int256).min;
        Meter memory m = _meterStart(l);
        for (uint256 round; round < 3_000 / ArgusV6Fees.K; ++round) {
            CrankOut memory a = _crankM(l, m, 1);
            _sellToAnchor(l, 0);
            CrankOut memory c = _crankM(l, m, 2);
            _sellToAnchor(l, 0);
            r.executed += (a.buyRan ? 1 : 0) + (c.liqRan ? 1 : 0);
            int256 pnl = _exitNow(l, r.x);
            if (pnl > r.best) r.best = pnl;
            if (pnl > 0 && r.firstProfit == 0) r.firstProfit = vm.getBlockNumber() - r.t0;
            if (pnl > 0) {
                assertGe(vm.getBlockNumber() - r.t0, ArgusV6Fees.BUCKET_WINDOW, "no profit before 1,200 blocks");
            }
            _next(ArgusV6Fees.K);
        }
        string memory head = string.concat(
            "P4B|ratchetMB|", _taxTag(l), "|", _ord(l), "|dip=", vm.toString(r.dip), "|xbps=", vm.toString(r.xbps)
        );
        _log(
            string.concat(
                head,
                "|blocks=3000|executed=",
                vm.toString(r.executed),
                "|best=",
                vm.toString(r.best),
                "|bestPpm=",
                vm.toString(_ppm(r.best, r.y)),
                "|firstProfitBlock=",
                vm.toString(r.firstProfit),
                "|maxRefStep=",
                vm.toString(m.maxRefStep)
            )
        );
    }

    /// @dev "Exit now" PnL on a snapshot: sell every token the attacker holds, then roll back.
    function _exitNow(L memory l, uint256 x) internal returns (int256 pnl) {
        uint256 snap = vm.snapshotState();
        _sellAll(l, EVE);
        // casting is safe: test balances, ticks and depths are far inside int256 / int24.
        // forge-lint: disable-next-line(unsafe-typecast)
        pnl = int256(IERC20Like(l.quote).balanceOf(EVE)) - int256(x);
        vm.revertToStateAndDelete(snap);
    }
}

interface IERC20Like {
    function balanceOf(address) external view returns (uint256);
}
