// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Vm} from "forge-std/Vm.sol";

import {ArgusV4HookedSplitter} from "../../src/ArgusV4HookedSplitter.sol";
import {RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {HookedLineBase, HookedSwapper} from "./ArgusV4HookedLine.t.sol";
import {ArcV4, PoolKey} from "../utils/ArcV4.sol";

/*//////////////////////////////////////////////////////////////////////////
    REWORK 2 - MEASUREMENT ONLY. These tests SIZE the F-2 bound; they do not
    assert it. Every constant that ships is chosen from a number printed here.

    🔴 THIS FILE IS NOT THE ACCEPTANCE TEST. F-5 of the audit is that the
    ladder which chose `SWAP_CAP_PPM` had ZERO assertions, so nothing went red
    if the break-even moved. The asserting instrument lives in
    `ReworkV4Splitter2.t.sol`; this file exists to produce the grid that one is
    written against, and it says so rather than pretending to be a control.
//////////////////////////////////////////////////////////////////////////*/
contract ReworkMeasureTest is HookedLineBase {
    uint256 private constant Q96 = 1 << 96;

    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    function _depthTokenSide(Launched memory L) internal view returns (uint256) {
        (uint160 sp,,,) = SV.getSlot0(_poolId(L));
        uint128 liq = SV.getLiquidity(_poolId(L));
        return L.tokenIsToken0 ? Math.mulDiv(liq, Q96, sp) : Math.mulDiv(liq, sp, Q96);
    }

    /// @notice HOW FAST DOES AN HONEST LAUNCH ACCRUE A TOKEN LEG? This is the
    ///         number that decides how wide a cumulative window can be without
    ///         the crank falling behind its own revenue - i.e. the HONEST cost
    ///         of the F-2 bound, measured rather than assumed.
    function test_M1_honestAccrualRatePerBlockAsPpmOfDepth() public {
        Launched memory L = _launchWith(500, [uint16(10_000), 0, 0, 0], true);
        bool z = _buyIsZeroForOne(L);
        uint256 depth = _depthTokenSide(L);

        // Twenty blocks of ordinary two-way trading, one round trip per block,
        // at a size a real launch would see.
        uint256 arrived0 = IERC20(L.token).balanceOf(L.splitter);
        for (uint256 i; i < 20; ++i) {
            vm.roll(block.number + 1);
            HookedSwapper s = _newSwapper(L, 20_000_000, 0);
            s.swap(_key(L), z, -int256(10_000_000), _limit(z));
            uint256 bal = IERC20(L.token).balanceOf(address(s));
            if (bal != 0) s.swap(_key(L), !z, -int256(bal), _limit(!z));
        }
        uint256 accrued = IERC20(L.token).balanceOf(L.splitter) - arrived0;

        emit log_named_uint("token depth                     ", depth);
        emit log_named_uint("token leg accrued over 20 blocks", accrued);
        emit log_named_uint("  as ppm of depth, TOTAL        ", accrued * 1_000_000 / depth);
        emit log_named_uint("  as ppm of depth, PER BLOCK    ", accrued * 1_000_000 / depth / 20);
        emit log_named_uint("quote per 10 USDC round trip, x1e6", 10_000_000);
        assertGt(accrued, 0, "CONTROL: twenty blocks of trading accrued no token leg at all");
    }

    /// @notice WHAT DOES ONE CAPPED CRANK DO TO THE PRICE, AND WHAT DOES AN
    ///         ATTACKER'S FRONT-RUN DO? The two have to be separable for any
    ///         price-anchored control to be worth building; if they are not,
    ///         a cumulative-volume window is the only mechanism left.
    function test_M2_priceImpactOfOurOwnCrankVersusAFrontRun() public {
        Launched memory L = _launchLegsWith(0, 1, [uint16(10_000), 0, 0, 0], true);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper p = _newSwapper(L, 400_000_000, 0);
        p.swap(_key(L), z, -int256(300_000_000), _limit(z));

        uint256[5] memory fronts = [uint256(500), 2_000, 5_000, 10_000, 40_000];
        for (uint256 i; i < fronts.length; ++i) {
            uint256 snap = vm.snapshotState();
            uint256 depth = _depthTokenSide(L);
            (uint160 before,,,) = SV.getSlot0(_poolId(L));
            HookedSwapper a = _newSwapper(L, 0, depth * fronts[i] / 1_000_000);
            try a.swap(_key(L), !z, -int256(depth * fronts[i] / 1_000_000), _limit(!z)) {} catch {}
            (uint160 after_,,,) = SV.getSlot0(_poolId(L));
            uint256 movePpm = before > after_
                ? (uint256(before - after_) * 1_000_000) / before
                : (uint256(after_ - before) * 1_000_000) / before;
            emit log_named_string(
                "  sell ppm of depth",
                string.concat(
                    vm.toString(fronts[i]), " -> sqrtP move ppm ", vm.toString(movePpm)
                )
            );
            vm.revertToState(snap);
        }
    }

    /// @dev The audit's campaign, re-implemented so this rework owns its own
    ///      instrument, and instrumented to report CUMULATIVE victim volume -
    ///      the axis the attacker actually rides.
    function campaign(Launched memory L, uint256 front18, uint256 k, uint256 pot18, uint256 gapBlocks)
        external
        returns (int256 tokenPnl18, uint256 victimIn18, uint256 swaps)
    {
        deal(L.token, L.splitter, pot18);
        PoolKey memory kk = _key(L);
        bool buyZ = _buyIsZeroForOne(L);
        HookedSwapper a = _newSwapper(L, 0, front18);
        a.swap(kk, !buyZ, -int256(front18), _limit(!buyZ));
        uint256 quoteGot = IERC20(ArgusUnits.USDC).balanceOf(address(a));

        bytes32 nSig = keccak256("Netted(bool,uint256,uint256,uint160,bool)");
        for (uint256 i; i < k; ++i) {
            vm.roll(block.number + gapBlocks);
            vm.recordLogs();
            try ArgusV4HookedSplitter(payable(L.splitter)).distribute() {} catch {}
            Vm.Log[] memory logs = vm.getRecordedLogs();
            for (uint256 x; x < logs.length; ++x) {
                if (logs[x].emitter != L.splitter || logs[x].topics[0] != nSig) continue;
                (, uint256 amtIn,,,) =
                    abi.decode(logs[x].data, (bool, uint256, uint256, uint160, bool));
                victimIn18 += amtIn;
                swaps++;
            }
        }
        if (quoteGot != 0) a.swap(kk, buyZ, -int256(quoteGot), _limit(buyZ));
        tokenPnl18 = int256(IERC20(L.token).balanceOf(address(a))) - int256(front18);
    }

    /// @notice 🔴 MY OWN CROSSOVER LADDER. Independent of the audit's - same
    ///         shape, my code - so the bound this rework ships is sized against
    ///         a number this branch produced.
    function test_M3_myOwnCrossoverLadder() public {
        Launched memory L = _launchLegsWith(0, 1, [uint16(10_000), 0, 0, 0], true);
        HookedSwapper p = _newSwapper(L, 400_000_000, 0);
        p.swap(_key(L), _buyIsZeroForOne(L), -int256(300_000_000), _limit(_buyIsZeroForOne(L)));
        uint256 pot = _depthTokenSide(L) / 2;

        uint256[9] memory ks = [uint256(0), 1, 2, 3, 4, 6, 8, 12, 24];
        for (uint256 i; i < ks.length; ++i) {
            uint256 snap = vm.snapshotState();
            uint256 depth = _depthTokenSide(L);
            (int256 pnl, uint256 victim, uint256 n) =
                this.campaign(L, depth * 10_000 / 1_000_000, ks[i], pot, 1);
            emit log_named_string(
                "  k",
                string.concat(
                    vm.toString(ks[i]),
                    "  swaps ", vm.toString(n),
                    "  cumulative victim ppm ", vm.toString(victim * 1_000_000 / depth),
                    "  attacker ppm ", vm.toString(pnl * int256(1_000_000) / int256(depth))
                )
            );
            vm.revertToState(snap);
        }
    }

    /// @notice 🔴 THE SAME CAMPAIGN, BUT THE ATTACKER MUST WAIT `gap` BLOCKS
    ///         BETWEEN CRANKS. This is what a cumulative-volume WINDOW does to
    ///         them, simulated by spacing rather than by code, so the mechanism
    ///         can be sized before it is written. The number that matters is
    ///         how many BLOCKS of holding a displacement it takes to reach the
    ///         crossover.
    function test_M4_theCostOfSpacingTheCranks() public {
        Launched memory L = _launchLegsWith(0, 1, [uint16(10_000), 0, 0, 0], true);
        HookedSwapper p = _newSwapper(L, 400_000_000, 0);
        p.swap(_key(L), _buyIsZeroForOne(L), -int256(300_000_000), _limit(_buyIsZeroForOne(L)));
        uint256 pot = _depthTokenSide(L) / 2;

        uint256[4] memory gaps = [uint256(1), 32, 256, 1024];
        for (uint256 i; i < gaps.length; ++i) {
            uint256 snap = vm.snapshotState();
            uint256 depth = _depthTokenSide(L);
            (int256 pnl, uint256 victim, uint256 n) =
                this.campaign(L, depth * 10_000 / 1_000_000, 4, pot, gaps[i]);
            emit log_named_string(
                "  gap blocks",
                string.concat(
                    vm.toString(gaps[i]),
                    "  k=4  swaps ", vm.toString(n),
                    "  blocks held ", vm.toString(gaps[i] * 4),
                    "  cumulative victim ppm ", vm.toString(victim * 1_000_000 / depth),
                    "  attacker ppm ", vm.toString(pnl * int256(1_000_000) / int256(depth))
                )
            );
            vm.revertToState(snap);
        }
    }

    /// @dev The campaign again, but with a MARKET between the cranks: an
    ///      arbitrageur who buys back `arbBps` of the attacker's displacement
    ///      each block. This is the assumption every time-based control rests
    ///      on, made explicit and measurable instead of asserted.
    function campaignArb(
        Launched memory L,
        uint256 front18,
        uint256 k,
        uint256 pot18,
        uint256 arbBps
    ) external returns (int256 tokenPnl18, uint256 victimIn18) {
        deal(L.token, L.splitter, pot18);
        PoolKey memory kk = _key(L);
        bool buyZ = _buyIsZeroForOne(L);
        HookedSwapper a = _newSwapper(L, 0, front18);
        a.swap(kk, !buyZ, -int256(front18), _limit(!buyZ));
        uint256 quoteGot = IERC20(ArgusUnits.USDC).balanceOf(address(a));

        bytes32 nSig = keccak256("Netted(bool,uint256,uint256,uint160,bool)");
        for (uint256 i; i < k; ++i) {
            vm.roll(block.number + 1);
            vm.recordLogs();
            try ArgusV4HookedSplitter(payable(L.splitter)).distribute() {} catch {}
            Vm.Log[] memory logs = vm.getRecordedLogs();
            for (uint256 x; x < logs.length; ++x) {
                if (logs[x].emitter != L.splitter || logs[x].topics[0] != nSig) continue;
                (, uint256 amtIn,,,) =
                    abi.decode(logs[x].data, (bool, uint256, uint256, uint160, bool));
                victimIn18 += amtIn;
            }
            // THE MARKET. An independent actor buys the dip, restoring part of
            // the displacement before the next crank can be exploited by it.
            if (arbBps != 0) _arbBuy(L, arbBps);
        }
        if (quoteGot != 0) a.swap(kk, buyZ, -int256(quoteGot), _limit(buyZ));
        tokenPnl18 = int256(IERC20(L.token).balanceOf(address(a))) - int256(front18);
    }

    uint256 internal arbMoves;
    uint256 internal arbAttempts;

    function _arbBuy(Launched memory L, uint256 arbBps) private {
        bool buyZ = _buyIsZeroForOne(L);
        // Sized as a share of quote-side depth, so it is a real market buy.
        (uint160 sp,,,) = SV.getSlot0(_poolId(L));
        uint128 liq = SV.getLiquidity(_poolId(L));
        uint256 quoteDepth =
            L.tokenIsToken0 ? Math.mulDiv(liq, sp, Q96) : Math.mulDiv(liq, Q96, sp);
        // 🔴 quoteDepth IS ALREADY THE 6dp `0x3600` VIEW - the quote currency of
        // this pool is the 6dp token, not the 18dp native one. The first version
        // of this helper divided by `ArgusUnits.SCALE` on the way in and made
        // `amt` ZERO on every rung, so `test_M5` printed a byte-identical
        // attacker P&L for arb = 0 and arb = 400 bps and read as "a market
        // changes nothing". It was measuring an arb that never happened. The
        // control below - "did the price move" - is what caught it.
        uint256 amt = quoteDepth * arbBps / 10_000;
        arbAttempts++;
        if (amt == 0) return;
        HookedSwapper m = _newSwapper(L, amt, 0);
        try m.swap(_key(L), buyZ, -int256(amt), _limit(buyZ)) {} catch {}
        (uint160 after_,,,) = SV.getSlot0(_poolId(L));
        // CONTROL: an arb that does not move the price is not a market.
        if (after_ != sp) arbMoves++;
    }

    /// @notice 🔴 DOES A MARKET CHANGE THE ANSWER? `test_M4` showed that spacing
    ///         the cranks over 1,024 blocks costs the attacker NOTHING, because
    ///         a fork has no arbitrage: the displacement they paid for once is
    ///         still there a thousand blocks later. Every time-based control -
    ///         a longer window, a cumulative budget, a TWAP - is worth exactly
    ///         what that assumption is worth, so it is measured here rather
    ///         than assumed.
    function test_M5_theCampaignAgainstAMarketThatArbsTheDisplacement() public {
        Launched memory L = _launchLegsWith(0, 1, [uint16(10_000), 0, 0, 0], true);
        HookedSwapper p = _newSwapper(L, 400_000_000, 0);
        p.swap(_key(L), _buyIsZeroForOne(L), -int256(300_000_000), _limit(_buyIsZeroForOne(L)));
        uint256 pot = _depthTokenSide(L) / 2;

        uint256[5] memory arbs = [uint256(0), 5, 25, 100, 400];
        for (uint256 i; i < arbs.length; ++i) {
            uint256 snap = vm.snapshotState();
            uint256 depth = _depthTokenSide(L);
            arbMoves = 0;
            arbAttempts = 0;
            (int256 pnl, uint256 victim) =
                this.campaignArb(L, depth * 10_000 / 1_000_000, 12, pot, arbs[i]);
            emit log_named_string(
                "    CONTROL arb fired",
                string.concat(vm.toString(arbMoves), " of ", vm.toString(arbAttempts))
            );
            emit log_named_string(
                "  arb bps of quote depth per block",
                string.concat(
                    vm.toString(arbs[i]),
                    "  k=12  cumulative victim ppm ", vm.toString(victim * 1_000_000 / depth),
                    "  attacker ppm ", vm.toString(pnl * int256(1_000_000) / int256(depth))
                )
            );
            vm.revertToState(snap);
        }
    }

    /// @dev The campaign with BOTH knobs: `gap` blocks between cranks (what a
    ///      cumulative-volume WINDOW imposes) and `arbBps` of the displacement
    ///      restored each block (what a market does). Every block that passes
    ///      between two cranks is a block of arbitrage the attacker must
    ///      out-run, so the two knobs multiply.
    function campaignBoth(
        Launched memory L,
        uint256 front18,
        uint256 k,
        uint256 pot18,
        uint256 gap,
        uint256 arbBps
    ) external returns (int256 tokenPnl18, uint256 victimIn18) {
        deal(L.token, L.splitter, pot18);
        PoolKey memory kk = _key(L);
        bool buyZ = _buyIsZeroForOne(L);
        HookedSwapper a = _newSwapper(L, 0, front18);
        a.swap(kk, !buyZ, -int256(front18), _limit(!buyZ));
        uint256 quoteGot = IERC20(ArgusUnits.USDC).balanceOf(address(a));

        bytes32 nSig = keccak256("Netted(bool,uint256,uint256,uint160,bool)");
        for (uint256 i; i < k; ++i) {
            // `gap` blocks pass, and the market arbs in EVERY one of them.
            for (uint256 g; g < gap; ++g) {
                vm.roll(block.number + 1);
                if (arbBps != 0) _arbBuy(L, arbBps);
            }
            vm.recordLogs();
            try ArgusV4HookedSplitter(payable(L.splitter)).distribute() {} catch {}
            Vm.Log[] memory logs = vm.getRecordedLogs();
            for (uint256 x; x < logs.length; ++x) {
                if (logs[x].emitter != L.splitter || logs[x].topics[0] != nSig) continue;
                (, uint256 amtIn,,,) =
                    abi.decode(logs[x].data, (bool, uint256, uint256, uint160, bool));
                victimIn18 += amtIn;
            }
        }
        if (quoteGot != 0) a.swap(kk, buyZ, -int256(quoteGot), _limit(buyZ));
        tokenPnl18 = int256(IERC20(L.token).balanceOf(address(a))) - int256(front18);
    }

    /// @notice 🔴 THE LADDER THAT SIZES THE F-2 BOUND. Rows are the crank gap a
    ///         cumulative window would impose; columns are how hard the market
    ///         arbs. The bound this rework ships is chosen off this grid, and
    ///         the MARGIN is reported beside the score.
    function test_M6_theWindowAgainstAMarket() public {
        Launched memory L = _launchLegsWith(0, 1, [uint16(10_000), 0, 0, 0], true);
        HookedSwapper p = _newSwapper(L, 400_000_000, 0);
        p.swap(_key(L), _buyIsZeroForOne(L), -int256(300_000_000), _limit(_buyIsZeroForOne(L)));
        uint256 pot = _depthTokenSide(L) / 2;

        uint256[5] memory gaps = [uint256(1), 2, 4, 8, 16];
        uint256[3] memory arbs = [uint256(5), 15, 25];
        for (uint256 g; g < gaps.length; ++g) {
            for (uint256 j; j < arbs.length; ++j) {
                uint256 snap = vm.snapshotState();
                uint256 depth = _depthTokenSide(L);
                arbMoves = 0;
                arbAttempts = 0;
                (int256 pnl,) = this.campaignBoth(
                    L, depth * 10_000 / 1_000_000, 4, pot, gaps[g], arbs[j]
                );
                emit log_named_string(
                    "  row",
                    string.concat(
                        "gap ", vm.toString(gaps[g]),
                        "  arb bps ", vm.toString(arbs[j]),
                        "  arb fired ", vm.toString(arbMoves), "/", vm.toString(arbAttempts),
                        "  attacker ppm ", vm.toString(pnl * int256(1_000_000) / int256(depth))
                    )
                );
                vm.revertToState(snap);
            }
        }
    }

    /// @notice WHERE EXACTLY DOES THE MARKET ALONE KILL IT? The crossover in
    ///         arb rate, at the shipped per-block cadence, so the window's
    ///         contribution can be stated against a baseline.
    function test_M7_theArbRateThatKillsItAtOneCrankPerBlock() public {
        Launched memory L = _launchLegsWith(0, 1, [uint16(10_000), 0, 0, 0], true);
        HookedSwapper p = _newSwapper(L, 400_000_000, 0);
        p.swap(_key(L), _buyIsZeroForOne(L), -int256(300_000_000), _limit(_buyIsZeroForOne(L)));
        uint256 pot = _depthTokenSide(L) / 2;

        uint256[6] memory arbs = [uint256(30), 40, 50, 60, 75, 90];
        for (uint256 i; i < arbs.length; ++i) {
            uint256 snap = vm.snapshotState();
            uint256 depth = _depthTokenSide(L);
            arbMoves = 0;
            arbAttempts = 0;
            (int256 pnl,) =
                this.campaignArb(L, depth * 10_000 / 1_000_000, 12, pot, arbs[i]);
            emit log_named_string(
                "  arb bps/block",
                string.concat(
                    vm.toString(arbs[i]),
                    "  fired ", vm.toString(arbMoves), "/", vm.toString(arbAttempts),
                    "  attacker ppm ", vm.toString(pnl * int256(1_000_000) / int256(depth))
                )
            );
            vm.revertToState(snap);
        }
    }

    /// @notice 🔴 F-3, QUANTIFIED FOR THE CLIENT DECISION. A manipulated spot
    ///         cannot move value BETWEEN buckets - that property holds and is
    ///         asserted in `test_V4` - but it moves HOW MUCH each bucket gets,
    ///         because the netting converts the whole token leg at a price the
    ///         attacker chose. This sweeps the displacement in BOTH directions
    ///         and reports the creator's absolute payout against the same crank
    ///         run clean, so the exposure is a curve rather than one anecdote.
    ///
    ///         The harmful direction is a SELL before the crank: the token leg
    ///         converts low and the creator is paid less. A buy before the crank
    ///         pays them MORE, at the attacker's expense, which is why a single
    ///         measurement of "35%" does not describe the risk on its own.
    function test_M8_f3_theCreatorsAbsolutePayoutAgainstAChosenSpot() public {
        // 🔴 taxBps = 0, AND A POT PLACED BY HAND. THE FIRST VERSION OF THIS
        // MEASUREMENT WAS CONFOUNDED AND SAID THE OPPOSITE. At `taxBps = 500`
        // the attacker's own displacing trade is TAXED, and that tax arrives at
        // the splitter as fresh revenue before the crank - so every rung, in
        // BOTH directions, showed the creator being paid MORE (a 120,000 ppm
        // dump read as +142%). That is the pot growing, not the price moving.
        // With no tax and a fixed pot, the only thing varying across the rungs
        // below is the price the netting swap converts at, which is what F-3 is
        // about.
        // Dividend folded into liquidity EXPLICITLY: this fixture runs under
        // `RewardMode.NONE`, where the splitter folded it anyway, so the effective
        // weights are unchanged and the Portal's F-1 refusal is not tripped.
        Launched memory L = _launchLegsWith(0, 1, [uint16(3000), 2000, 0, 5000], true);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper p = _newSwapper(L, 400_000_000, 0);
        p.swap(_key(L), z, -int256(300_000_000), _limit(z));

        // An identical pot on every rung, so the only variable is the spot.
        uint256 pot = _depthTokenSide(L) * 2_000 / 1_000_000;
        deal(L.token, L.splitter, pot);
        fundUsdc6(L.splitter, 2_000_000);
        emit log_named_uint("fixed token pot (ppm of depth)", 2_000);

        uint256 snap = vm.snapshotState();
        uint256 clean = _crankCreator(L);
        emit log_named_uint("clean creator quote6", clean);
        vm.revertToState(snap);

        // 🔴 HOISTED, AND THAT IS THE REAL FIX HERE. This control used to sit at
        // the END of this function, AFTER the seven rungs below - every one of
        // which divides by `clean` inside {_f3Row}. So a zero baseline never
        // reached the control at all: it reached the division and came out as
        // `panic: division or modulo by zero (0x12)`, a hard revert carrying no
        // name, no bucket and no hint that the creator's payout was the missing
        // quantity. A control that runs after the thing it controls is not a
        // control. Moved here, the same zero reports itself.
        assertGt(clean, 0, "CONTROL: the clean crank paid the creator nothing");

        uint256[4] memory sells = [uint256(2_000), 10_000, 40_000, 120_000];
        for (uint256 i; i < sells.length; ++i) {
            _f3Row(L, clean, sells[i], true);
        }
        uint256[3] memory buys = [uint256(50_000_000), 200_000_000, 400_000_000];
        for (uint256 i; i < buys.length; ++i) {
            _f3Row(L, clean, buys[i], false);
        }
    }

    /// @dev CLAIM-ONLY. The creator's share no longer leaves on the crank, so
    ///      this cranks and then lets the creator collect. It still returns a
    ///      BALANCE DELTA rather than the mapping, so every rung below is still
    ///      measuring money that moved - see {HookedLineBase-_claimed6}.
    function _crankCreator(Launched memory L) internal returns (uint256) {
        return _crankAndClaim6(L.splitter);
    }

    /// @dev One F-3 rung. Split out for the 0.8.24 stack limit; `via_ir` is off
    ///      repo-wide and turning it on would move ten frozen contracts.
    ///      `sell` picks the direction: a dump sized in ppm of token depth, or a
    ///      buy sized in quote units.
    function _f3Row(Launched memory L, uint256 clean, uint256 size, bool sell) internal {
        uint256 snap = vm.snapshotState();
        bool z = _buyIsZeroForOne(L);
        if (sell) {
            uint256 amt = _depthTokenSide(L) * size / 1_000_000;
            HookedSwapper a = _newSwapper(L, 0, amt);
            try a.swap(_key(L), !z, -int256(amt), _limit(!z)) {} catch {}
        } else {
            HookedSwapper a = _newSwapper(L, size + 50_000_000, 0);
            try a.swap(_key(L), z, -int256(size), _limit(z)) {} catch {}
        }
        uint256 got = _crankCreator(L);
        emit log_named_string(
            sell ? "  attacker SELLS ppm of depth" : "  attacker BUYS quote6",
            string.concat(
                vm.toString(size),
                "  creator quote6 ", vm.toString(got),
                "  vs clean, ppm ",
                vm.toString(
                    got < clean
                        ? -int256((clean - got) * 1_000_000 / clean)
                        : int256((got - clean) * 1_000_000 / clean)
                )
            )
        );
        vm.revertToState(snap);
    }
}
