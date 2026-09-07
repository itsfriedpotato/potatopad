// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Vm} from "forge-std/Vm.sol";

import {ArgusV4HookedSplitter} from "../../src/ArgusV4HookedSplitter.sol";
import {ArgusV4HookedLocker} from "../../src/ArgusV4HookedLocker.sol";
import {RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {HookedLineBase, HookedSwapper} from "./ArgusV4HookedLine.t.sol";
import {ArcV4, PoolKey} from "../utils/ArcV4.sol";

/*//////////////////////////////////////////////////////////////////////////
    REWORK 3 - MEASUREMENT ONLY, and it runs on BOTH sides of the change.

    Every test here reports a number rather than asserting a bound, exactly as
    `ReworkV4Splitter2Measure.t.sol` does and for the same reason (F-5): the
    asserting instrument is a different file. What is NEW is that each one
    carries a "did the thing happen" CONTROL that fails loudly when the
    instrument itself is dead - which is the defect rework 2's own arb ladder
    shipped with on its first run.
//////////////////////////////////////////////////////////////////////////*/
contract Rework3MeasureTest is HookedLineBase {
    uint256 private constant Q96 = 1 << 96;

    /// @dev The honest trade `test_M1` sizes the accrual measurement with: a
    ///      10 USDC round trip, once per block.
    uint256 private constant HONEST_TRADE_6 = 10_000_000;

    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    // ------------------------------------------------------------- helpers --

    function _sqrtP(Launched memory L) internal view returns (uint160 sp) {
        (sp,,,) = SV.getSlot0(_poolId(L));
    }

    function _liq(Launched memory L) internal view returns (uint128) {
        return SV.getLiquidity(_poolId(L));
    }

    /// @dev The depth of the TOKEN side - the input currency of the sale the
    ///      F-2 campaign rides. This is the splitter's own `_capPlan`
    ///      denominator, recomputed here from the same two pool reads.
    function _depthTokenSide(Launched memory L) internal view returns (uint256) {
        uint160 sp = _sqrtP(L);
        uint128 liq = _liq(L);
        return L.tokenIsToken0 ? Math.mulDiv(liq, Q96, sp) : Math.mulDiv(liq, sp, Q96);
    }

    /// @dev The same denominator, priced at an IMMUTABLE tick instead of spot.
    function _depthTokenSideAt(Launched memory L, int24 tick) internal view returns (uint256) {
        uint160 sp = TickMath.getSqrtRatioAtTick(tick);
        uint128 liq = _liq(L);
        return L.tokenIsToken0 ? Math.mulDiv(liq, Q96, sp) : Math.mulDiv(liq, sp, Q96);
    }

    /// @dev Token units whose spot value is `quote6` of the quote currency.
    function _tokenWorth(Launched memory L, uint256 quote6) internal view returns (uint256) {
        uint160 sp = _sqrtP(L);
        return L.tokenIsToken0
            ? Math.mulDiv(Math.mulDiv(quote6, Q96, sp), Q96, sp)
            : Math.mulDiv(Math.mulDiv(quote6, sp, Q96), sp, Q96);
    }

    /// @dev One crank, reporting what the netting swap actually CONSUMED. That
    ///      figure is the cap in absolute input units - the thing this file
    ///      exists to watch inflate or not inflate.
    function crankAndReadSpent(Launched memory L) external returns (uint256 spent, uint256 n) {
        bytes32 nSig = keccak256("Netted(bool,uint256,uint256,uint160,bool)");
        vm.recordLogs();
        try ArgusV4HookedSplitter(payable(L.splitter)).distribute() {} catch {}
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 x; x < logs.length; ++x) {
            if (logs[x].emitter != L.splitter || logs[x].topics[0] != nSig) continue;
            (, uint256 amtIn,,,) = abi.decode(logs[x].data, (bool, uint256, uint256, uint160, bool));
            spent += amtIn;
            n++;
        }
    }

    // ------------------------------------------------------------------ N1 --

    uint256 internal baseDepth;
    uint256 internal baseSpent;

    /// @dev One rung of {test_N1}. Its own function ONLY for the 0.8.24 stack
    ///      limit - `via_ir` is off repo-wide.
    function _rung(Launched memory L, uint256 mult, uint256 pot)
        private
        returns (bool didMove, bool didNet)
    {
        bool buyZ = _buyIsZeroForOne(L);
        uint160 before = _sqrtP(L);
        uint256 front = _tokenWorth(L, mult * HONEST_TRADE_6);
        HookedSwapper a = _newSwapper(L, 0, front);
        try a.swap(_key(L), !buyZ, -int256(front), _limit(!buyZ)) {} catch {}
        uint160 after_ = _sqrtP(L);
        didMove = after_ != before;

        uint256 depth = _depthTokenSide(L);
        deal(L.token, L.splitter, pot);
        (uint256 spent, uint256 n) = this.crankAndReadSpent(L);
        didNet = n != 0;

        emit log_named_string(
            "  front-run x honest trade",
            string.concat(
                vm.toString(mult),
                "  sqrtP ", vm.toString(uint256(before)), " -> ", vm.toString(uint256(after_)),
                "  depth x1000 ", vm.toString(depth * 1000 / baseDepth),
                "  CAP ABSOLUTE ", vm.toString(spent),
                "  cap x1000 ", vm.toString(baseSpent == 0 ? 0 : spent * 1000 / baseSpent)
            )
        );
    }

    /// @notice 🔴 IS THE ARC CAP INFLATABLE? Front-run the pool at 16x, 64x and
    ///         256x of the honest trade size and record what the cap resolves
    ///         to IN ABSOLUTE TOKEN UNITS at each rung, against the
    ///         un-front-run baseline.
    ///
    /// @dev The figure reported is not computed from the cap formula - it is
    ///      the `spent` leg of the splitter's own `Netted` event, i.e. what the
    ///      contract actually let go of. A pot of half the token depth
    ///      guarantees the cap binds at every rung, so `spent` IS the cap.
    ///
    ///      CONTROLS, both of which must fire on every rung: the front-run has
    ///      to move the price, and the crank has to net. A rung where either is
    ///      zero is an instrument that measured nothing.
    function test_N1_isTheCapInflatableByAFrontRun() public {
        Launched memory L = _launchWith(0, [uint16(10_000), 0, 0, 0], true);
        bool buyZ = _buyIsZeroForOne(L);
        HookedSwapper p = _newSwapper(L, 400_000_000, 0);
        p.swap(_key(L), buyZ, -int256(300_000_000), _limit(buyZ));

        uint256 pot = _depthTokenSide(L) / 2;

        // The baseline: no front-run at all.
        baseDepth = _depthTokenSide(L);
        {
            uint256 s0 = vm.snapshotState();
            deal(L.token, L.splitter, pot);
            (uint256 sp0, uint256 n0) = this.crankAndReadSpent(L);
            emit log_named_string(
                "  BASELINE (no front-run)",
                string.concat(
                    "depth ", vm.toString(baseDepth),
                    "  cap absolute ", vm.toString(sp0),
                    "  nets ", vm.toString(n0)
                )
            );
            assertGt(n0, 0, "CONTROL: the baseline crank did not net at all");
            vm.revertToState(s0);
            // AFTER the revert, or the revert wipes it. Same defect as above.
            baseSpent = sp0;
        }

        // 🔴 THE COUNTERS ARE LOCALS AND THE ACCUMULATION HAPPENS AFTER THE
        // REVERT. The first version of this loop incremented storage counters
        // inside `_rung`, and `vm.revertToState` rolled those writes back with
        // everything else - so the control read `0 of 3` on a run where every
        // rung had moved the price. Its own control caught it, which is the
        // only reason it is not still in here.
        uint256 moved;
        uint256 netted;
        uint256[3] memory rungs = [uint256(16), 64, 256];
        for (uint256 i; i < rungs.length; ++i) {
            uint256 snap = vm.snapshotState();
            (bool m, bool nn) = _rung(L, rungs[i], pot);
            vm.revertToState(snap);
            if (m) moved++;
            if (nn) netted++;
        }

        emit log_named_string(
            "    CONTROL front-run moved the price",
            string.concat(vm.toString(moved), " of ", vm.toString(uint256(3)))
        );
        emit log_named_string(
            "    CONTROL crank netted",
            string.concat(vm.toString(netted), " of ", vm.toString(uint256(3)))
        );
        assertEq(moved, 3, "CONTROL: a front-run rung did not move the price");
        // NOT asserted at 3: a front-run large enough to push spot out of the
        // single-sided range leaves no in-range liquidity, and F-6 REFUSES the
        // swap rather than running it unbounded. That is a measurement, not a
        // dead instrument - hence the row above reports it and this asserts
        // only that the in-range rung reached the contract at all.
        assertGt(netted, 0, "CONTROL: no rung's crank netted - the cap was never exercised");
    }

    // ------------------------------------------------------------------ N2 --

    /// @notice 🔴 WHAT IS AT THE IMMUTABLE TICKS? The sibling construction
    ///         prices the cap at the position's immutable UPPER tick. This
    ///         reports what that anchor is worth HERE, against spot, in the
    ///         same denominator `_capPlan` uses.
    ///
    /// @dev Reported, not asserted, and the two rows are the whole answer to
    ///      whether construction (b) is reachable on Arc.
    function test_N2_whatTheImmutableTicksArePricedAt() public {
        Launched memory L = _launchWith(0, [uint16(10_000), 0, 0, 0], true);
        bool buyZ = _buyIsZeroForOne(L);
        HookedSwapper p = _newSwapper(L, 400_000_000, 0);
        p.swap(_key(L), buyZ, -int256(300_000_000), _limit(buyZ));

        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        int24 lo = sp.tickLower();
        int24 hi = sp.tickUpper();

        uint256 dSpot = _depthTokenSide(L);
        uint256 dLo = _depthTokenSideAt(L, lo);
        uint256 dHi = _depthTokenSideAt(L, hi);

        emit log_named_int("  tickStart (launch)     ", L.tickStart);
        emit log_named_int("  tickLower (immutable)  ", lo);
        emit log_named_int("  tickUpper (immutable)  ", hi);
        emit log_named_uint("  token-side depth AT SPOT      ", dSpot);
        emit log_named_uint("  token-side depth AT tickLower ", dLo);
        emit log_named_uint("  token-side depth AT tickUpper ", dHi);
        emit log_named_string(
            "  anchor/spot x1000",
            string.concat(
                "lower ", vm.toString(dSpot == 0 ? 0 : dLo * 1000 / dSpot),
                "  upper ", vm.toString(dSpot == 0 ? 0 : dHi * 1000 / dSpot)
            )
        );

        assertGt(dSpot, 0, "CONTROL: spot depth is zero, the comparison is vacuous");
    }

    // ------------------------------------------------------------------ N3 --

    uint256 internal carryPpmAtRung;

    /// @dev One rung of {test_N3}: `mult` x the honest 10 USDC round trip,
    ///      every block, with a crank every block, for 20 blocks. Reports what
    ///      the crank could NOT keep up with.
    function _honestRung(Launched memory L, uint256 mult) private {
        bool z = _buyIsZeroForOne(L);
        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        uint256 depth = _depthTokenSide(L);
        uint256 size = HONEST_TRADE_6 * mult;

        for (uint256 i; i < 20; ++i) {
            vm.roll(block.number + 1);
            HookedSwapper s = _newSwapper(L, size * 2, 0);
            try s.swap(_key(L), z, -int256(size), _limit(z)) {} catch {}
            uint256 bal = IERC20(L.token).balanceOf(address(s));
            if (bal != 0) try s.swap(_key(L), !z, -int256(bal), _limit(!z)) {} catch {}
            try ArgusV4HookedLocker(L.locker).collect() {} catch {}
            try sp.distribute() {} catch {}
        }

        // What the crank could not process: the unaccounted residue it left.
        uint256 t = IERC20(L.token).balanceOf(L.splitter) - sp.accountedToken18();
        carryPpmAtRung = t * 1_000_000 / depth;
    }

    /// @notice 🔴 THE HONEST SIDE. Rework 2 sized its window against a token leg
    ///         accruing at 197 ppm of depth per block under twenty blocks of
    ///         continuous two-way trading, and reported a 3.17x margin. This is
    ///         the same question asked of the credit construction: how much
    ///         HARDER than honest can a launch trade before the crank stops
    ///         keeping up and starts leaving a backlog?
    ///
    /// @dev The margin is the rung at which a backlog first appears. The
    ///      CONTROL is the far end: at some intensity a backlog MUST appear, or
    ///      this ladder is measuring nothing at all.
    function test_N3_theHonestMarginUnderTheCreditBound() public {
        uint256 firstCarryAt;
        uint256[6] memory mults = [uint256(1), 2, 4, 8, 16, 32];
        for (uint256 i; i < mults.length; ++i) {
            uint256 snap = vm.snapshotState();
            Launched memory L = _launchWith(500, [uint16(10_000), 0, 0, 0], true);
            HookedSwapper p = _newSwapper(L, 400_000_000, 0);
            p.swap(_key(L), _buyIsZeroForOne(L), -int256(300_000_000), _limit(_buyIsZeroForOne(L)));
            carryPpmAtRung = 0;
            _honestRung(L, mults[i]);
            uint256 carry = carryPpmAtRung;
            vm.revertToState(snap);
            emit log_named_string(
                "  trade intensity x honest",
                string.concat(
                    vm.toString(mults[i]),
                    "  backlog left, ppm of depth ", vm.toString(carry)
                )
            );
            if (carry != 0 && firstCarryAt == 0) firstCarryAt = mults[i];
        }
        emit log_named_uint("  HONEST MARGIN (x, first rung that backlogs)", firstCarryAt);
        assertGt(firstCarryAt, 0, "CONTROL: no rung backlogged, so this ladder measured no limit");
    }

    // ------------------------------------------------------------------ N4 --

    /// @notice 🔴 WHAT DOES A SECOND CAPPED FILL COST THE ATTACKER? The credit
    ///         construction lets them buy one - by escrowing fee at this
    ///         contract, which they do not get back. This prices it against
    ///         what the fill yields, which is what says whether
    ///         {SWAP_CREDIT_MULTIPLE} is anywhere near parity.
    ///
    /// @dev The escrow is DONATED to the splitter, which is the cheapest way an
    ///      attacker can mint (trading pays 1% and only the position's share of
    ///      it arrives). So this is their BEST case and therefore the bound.
    ///
    ///      CONTROL: the donation must actually buy a second fill. If it does
    ///      not, the run is measuring a refusal rather than a price.
    function test_N4_whatASecondCappedFillCostsTheAttacker() public {
        Launched memory L = _launchWith(0, [uint16(10_000), 0, 0, 0], true);
        HookedSwapper p = _newSwapper(L, 400_000_000, 0);
        p.swap(_key(L), _buyIsZeroForOne(L), -int256(300_000_000), _limit(_buyIsZeroForOne(L)));
        uint256 depth = _depthTokenSide(L);
        uint256 pot = depth / 2;
        uint256 front = depth * 10_000 / 1_000_000;

        // ONE fill: the campaign as it now stands.
        uint256 s1 = vm.snapshotState();
        (int256 one,, uint256 n1) = this.campaignDonating(L, front, pot, 0);
        int256 onePpm = one * int256(1_000_000) / int256(depth);
        vm.revertToState(s1);

        // TWO fills: the same campaign, plus a donation between the cranks big
        // enough to mint a second cap. SWAP_CAP_PPM / MULTIPLE = 1,250 ppm.
        uint256 donate18 = depth * 1_250 / 1_000_000;
        uint256 s2 = vm.snapshotState();
        (int256 two,, uint256 n2) = this.campaignDonating(L, front, pot, donate18);
        int256 twoPpm = two * int256(1_000_000) / int256(depth);
        vm.revertToState(s2);

        emit log_named_string(
            "  fills",
            string.concat(
                "one: swaps ", vm.toString(n1), " attacker ppm ", vm.toString(onePpm),
                " | two: swaps ", vm.toString(n2), " attacker ppm ", vm.toString(twoPpm)
            )
        );
        emit log_named_uint("  donation needed for a 2nd fill, ppm of depth", 1_250);
        emit log_named_int("  gross gain from the 2nd fill, ppm         ", twoPpm - onePpm);

        assertEq(n1, 1, "CONTROL: the un-donated campaign did not get exactly one fill");
        assertEq(n2, 2, "CONTROL: the donation did not buy a second fill, so no price was measured");
    }

    /// @dev The campaign, with an optional donation to the splitter between the
    ///      first and second crank. The donation is NOT returned to the
    ///      attacker and is charged against their P&L.
    function campaignDonating(Launched memory L, uint256 front18, uint256 pot18, uint256 donate18)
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
        for (uint256 i; i < 4; ++i) {
            vm.roll(block.number + 8);
            // THE DONATION. `HookedSwapper` cannot transfer, so it is made
            // from this contract and charged against the attacker's P&L below -
            // the attacker never gets it back, which is the entire cost being
            // priced.
            if (i == 1 && donate18 != 0) {
                deal(L.token, address(this), donate18);
                IERC20(L.token).transfer(L.splitter, donate18);
            }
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
        // The donation is spent, not recovered: it is charged here by counting
        // it in the attacker's opening position.
        tokenPnl18 =
            int256(IERC20(L.token).balanceOf(address(a))) - int256(front18 + donate18);
    }

    // ------------------------------------------------------------------ N6 --

    uint256 internal thirdPartyRoundTrips;

    /// @dev An INDEPENDENT trader: buys and sells back in the same step, so the
    ///      pool earns two legs of 1% fee and the price ends roughly where it
    ///      started. That is the point - this actor mints fee accrual WITHOUT
    ///      removing the attacker's displacement.
    function _thirdPartyRoundTrip(Launched memory L, uint256 usdc6) private {
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, usdc6 * 2, 0);
        try s.swap(_key(L), z, -int256(usdc6), _limit(z)) {} catch {}
        uint256 bal = IERC20(L.token).balanceOf(address(s));
        if (bal != 0) {
            try s.swap(_key(L), !z, -int256(bal), _limit(!z)) {} catch {}
            thirdPartyRoundTrips++;
        }
    }

    /// @dev The campaign with a third party supplying the fee accrual.
    ///      `attackerCranks` decides who calls `distribute()`; the P&L reported
    ///      is always the ATTACKER's.
    /// @dev Packed into a struct for the 0.8.24 stack limit - `via_ir` is off
    ///      repo-wide.
    struct N6 {
        uint256 front18;
        uint256 k;
        uint256 pot18;
        uint256 tradeUsdc6;
        bool attackerCranks;
    }

    /// @dev The campaign with a third party supplying the fee accrual.
    ///      `attackerCranks` decides who calls `distribute()`; the P&L reported
    ///      is always the ATTACKER's.
    function campaignThirdParty(Launched memory L, N6 memory n)
        external
        returns (int256 tokenPnl18, uint256 victimIn18, uint256 swaps)
    {
        deal(L.token, L.splitter, n.pot18);
        bool buyZ = _buyIsZeroForOne(L);
        HookedSwapper a = _newSwapper(L, 0, n.front18);
        a.swap(_key(L), !buyZ, -int256(n.front18), _limit(!buyZ));
        uint256 quoteGot = IERC20(ArgusUnits.USDC).balanceOf(address(a));

        for (uint256 i; i < n.k; ++i) {
            vm.roll(block.number + 1);
            if (n.tradeUsdc6 != 0) {
                _thirdPartyRoundTrip(L, n.tradeUsdc6);
                try ArgusV4HookedLocker(L.locker).collect() {} catch {}
            }
            if (!n.attackerCranks) continue;
            (uint256 vin, uint256 got) = this.crankAndReadSpent(L);
            victimIn18 += vin;
            swaps += got;
        }
        if (quoteGot != 0) a.swap(_key(L), buyZ, -int256(quoteGot), _limit(buyZ));
        tokenPnl18 = int256(IERC20(L.token).balanceOf(address(a))) - int256(n.front18);
    }

    /// @notice 🔴🔴 THE CONTROL THAT DECIDES WHETHER A FEE-ACCRUAL BUDGET IS A
    ///         BOUND AT ALL: SOMEBODY ELSE PAYS FOR THE UNITS.
    ///
    /// @dev The credit construction rests on "only trading mints budget, and
    ///      trading is the one thing the attacker pays for". THE SECOND HALF IS
    ///      FALSE WHEN THE FEE POOL IS SHARED AND THE CRANK IS PERMISSIONLESS,
    ///      which is exactly this contract: `distribute()` is open to anyone and
    ///      the locked position earns fees from EVERY swap by ANYONE. So an
    ///      independent trader - one who round-trips, pays the 1% twice, and
    ///      leaves the price where he found it - mints the credit the attacker
    ///      then spends against a displacement the attacker alone is holding.
    ///
    ///      THREE ROWS, AND THE COMPARISON BETWEEN THEM IS THE MEASUREMENT:
    ///
    ///        1. HOLD-ONLY. No third party. This is what `test_M4` measures and
    ///           it must stay at one fill.
    ///        2. THIRD PARTY + ATTACKER CRANKS. The attack as it would really
    ///           run.
    ///        3. ATTRIBUTION. Same third party, attacker NEVER cranks - so
    ///           whatever row 2 gains over row 3 is attributable to cranking
    ///           and to nothing else about the market the third party makes.
    ///
    ///      A ladder measured with the attacker as the only trader is
    ///      ANTI-CONSERVATIVE ON CREDIT SUPPLY and will pass a broken bound.
    function test_N6_doesAThirdPartyTraderMintTheAttackersBudget() public {
        Launched memory L = _launchWith(0, [uint16(10_000), 0, 0, 0], true);
        HookedSwapper p = _newSwapper(L, 400_000_000, 0);
        p.swap(_key(L), _buyIsZeroForOne(L), -int256(300_000_000), _limit(_buyIsZeroForOne(L)));
        uint256 depth = _depthTokenSide(L);
        uint256 pot = depth / 2;
        uint256 front = depth * 10_000 / 1_000_000;

        n6cfg = N6({front18: front, k: 0, pot18: pot, tradeUsdc6: 0, attackerCranks: true});
        n6depth = depth;

        uint256[3] memory ks = [uint256(6), 12, 25];
        for (uint256 i; i < ks.length; ++i) {
            _n6Row(L, ks[i]);
        }
    }

    N6 internal n6cfg;
    uint256 internal n6depth;

    /// @dev One arm of a row. Its own function for the 0.8.24 stack limit, and
    ///      it takes its configuration from storage for the same reason.
    function _n6Arm(Launched memory L, uint256 trade, bool cranks)
        private
        returns (int256 ppm, uint256 fills)
    {
        N6 memory n = n6cfg;
        n.tradeUsdc6 = trade;
        n.attackerCranks = cranks;
        uint256 snap = vm.snapshotState();
        thirdPartyRoundTrips = 0;
        (int256 pnl,, uint256 nf) = this.campaignThirdParty(L, n);
        uint256 trips = thirdPartyRoundTrips;
        ppm = pnl * int256(1_000_000) / int256(n6depth);
        fills = nf;
        vm.revertToState(snap);
        thirdPartyRoundTrips = trips;
    }

    function _n6Row(Launched memory L, uint256 k) private {
        n6cfg.k = k;

        // 1 - HOLD ONLY: no third party at all. This is what `test_M4`
        //     measures, and it is the row the bound was sized against.
        (int256 ppmHold, uint256 nHold) = _n6Arm(L, 0, true);

        // 2 - THIRD PARTY TRADES, ATTACKER CRANKS: the attack as it would
        //     really run on a pool that has other users.
        (int256 ppmBoth, uint256 nBoth) = _n6Arm(L, 200_000_000, true);
        uint256 trips = thirdPartyRoundTrips;

        // 3 - ATTRIBUTION: identical market, attacker never cranks. Row 2 minus
        //     row 3 is what CRANKING bought him; without this the row-2 number
        //     cannot be separated from the third party's own price impact.
        (int256 ppmNo, uint256 nNo) = _n6Arm(L, 200_000_000, false);

        emit log_named_string(
            "  k",
            string.concat(
                vm.toString(k),
                " | hold-only fills ", vm.toString(nHold), " ppm ", vm.toString(ppmHold),
                " | +3rd-party fills ", vm.toString(nBoth), " ppm ", vm.toString(ppmBoth),
                " | no-crank ctl fills ", vm.toString(nNo), " ppm ", vm.toString(ppmNo),
                " | CRANK-ATTRIBUTABLE ppm ", vm.toString(ppmBoth - ppmNo),
                " | CONTROL round trips ", vm.toString(trips)
            )
        );
        assertGt(trips, 0, "CONTROL: the third party never traded, so no credit was supplied");
    }

    // ------------------------------------------------------------------ N7 --

    /// @dev The QUOTE-side depth - the input currency when the crank BUYS,
    ///      which a burn-heavy allocation makes it do.
    function _depthQuoteSide(Launched memory L) internal view returns (uint256) {
        uint160 sp = _sqrtP(L);
        uint128 liq = _liq(L);
        return L.tokenIsToken0 ? Math.mulDiv(liq, sp, Q96) : Math.mulDiv(liq, Q96, sp);
    }

    function _depthQuoteSideAt(Launched memory L, int24 tick) internal view returns (uint256) {
        uint160 sp = TickMath.getSqrtRatioAtTick(tick);
        uint128 liq = _liq(L);
        return L.tokenIsToken0 ? Math.mulDiv(liq, sp, Q96) : Math.mulDiv(liq, Q96, sp);
    }

    uint256 internal qBaseDepth;
    uint256 internal qBaseSpent;

    function _buyRung(Launched memory L, uint256 mult, uint256 pot6)
        private
        returns (bool didMove, bool didNet)
    {
        bool buyZ = _buyIsZeroForOne(L);
        uint160 before = _sqrtP(L);
        uint256 front = mult * HONEST_TRADE_6;
        HookedSwapper a = _newSwapper(L, front * 2, 0);
        try a.swap(_key(L), buyZ, -int256(front), _limit(buyZ)) {} catch {}
        uint160 after_ = _sqrtP(L);
        didMove = after_ != before;

        uint256 depth = _depthQuoteSide(L);
        // 🔴 A `vm.deal` SITE, AND IT IS DELIBERATE. Arc's native balance IS the
        // USDC balance, so this OVERWRITES rather than adds - which is exactly
        // the semantics `deal(token, splitter, pot)` has on the other leg, and
        // the splitter is a fresh launch holding no quote here. It is the only
        // way to place a quote pot; the actor is not impersonated and nothing
        // it was about to spend is destroyed.
        fundUsdc6(L.splitter, pot6);
        (uint256 spent, uint256 n) = this.crankAndReadSpent(L);
        didNet = n != 0;

        emit log_named_string(
            "  BUY-side front-run x honest",
            string.concat(
                vm.toString(mult),
                "  sqrtP ", vm.toString(uint256(before)), " -> ", vm.toString(uint256(after_)),
                "  depth x1000 ", vm.toString(depth * 1000 / qBaseDepth),
                "  CAP ABSOLUTE ", vm.toString(spent),
                "  cap x1000 ", vm.toString(qBaseSpent == 0 ? 0 : spent * 1000 / qBaseSpent)
            )
        );
    }

    /// @notice 🔴🔴 THE OTHER LEG, AND THE ONE THAT ACTUALLY INFLATES. `test_N1`
    ///         front-ran the SELL direction and found the cap barely moves,
    ///         because the launch range's lower edge is `tickStart` and a
    ///         front-run big enough to matter pushes spot out of the range
    ///         entirely. THE BUY DIRECTION HAS NO SUCH EDGE: the range runs to
    ///         `MAX_USABLE_TICK`, quote-side depth is `L x sqrtP / Q96`, and a
    ///         front-run that pushes the price UP inflates it with nothing to
    ///         stop it.
    ///
    /// @dev A burn-heavy allocation (`wQuote == 0`) makes the crank BUY, which
    ///      is what puts the quote leg on the input side. Both immutable ticks
    ///      are priced in the same denominator at the end, which is the whole
    ///      answer to whether construction (b) is reachable ON THIS LEG.
    function test_N7_theBuySideCapInflatesAndWhatTheImmutableTicksAreWorthThere() public {
        Launched memory L = _launchWith(0, [uint16(0), 10_000, 0, 0], true);
        bool buyZ = _buyIsZeroForOne(L);
        HookedSwapper p = _newSwapper(L, 400_000_000, 0);
        p.swap(_key(L), buyZ, -int256(300_000_000), _limit(buyZ));

        uint256 pot6 = _depthQuoteSide(L) / 2;
        qBaseDepth = _depthQuoteSide(L);
        {
            uint256 s0 = vm.snapshotState();
            fundUsdc6(L.splitter, pot6);
            (uint256 sp0, uint256 n0) = this.crankAndReadSpent(L);
            emit log_named_string(
                "  BASELINE (no front-run)",
                string.concat(
                    "quote depth ", vm.toString(qBaseDepth),
                    "  cap absolute ", vm.toString(sp0),
                    "  nets ", vm.toString(n0)
                )
            );
            assertGt(n0, 0, "CONTROL: the baseline buy-side crank did not net");
            vm.revertToState(s0);
            qBaseSpent = sp0;
        }

        uint256 moved;
        uint256 netted;
        uint256[3] memory rungs = [uint256(16), 64, 256];
        for (uint256 i; i < rungs.length; ++i) {
            uint256 snap = vm.snapshotState();
            (bool m, bool nn) = _buyRung(L, rungs[i], pot6);
            vm.revertToState(snap);
            if (m) moved++;
            if (nn) netted++;
        }

        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        uint256 dSpot = _depthQuoteSide(L);
        uint256 dLo = _depthQuoteSideAt(L, sp.tickLower());
        uint256 dHi = _depthQuoteSideAt(L, sp.tickUpper());
        emit log_named_uint("  quote-side depth AT SPOT      ", dSpot);
        emit log_named_uint("  quote-side depth AT tickLower ", dLo);
        emit log_named_uint("  quote-side depth AT tickUpper ", dHi);
        emit log_named_string(
            "  anchor/spot x1000",
            string.concat(
                "lower ", vm.toString(dSpot == 0 ? 0 : dLo * 1000 / dSpot),
                "  upper ", vm.toString(dSpot == 0 ? 0 : dHi * 1000 / dSpot)
            )
        );
        emit log_named_string(
            "    CONTROL front-run moved / crank netted",
            string.concat(vm.toString(moved), " of 3  /  ", vm.toString(netted), " of 3")
        );
        assertEq(moved, 3, "CONTROL: a buy-side front-run rung did not move the price");
        assertGt(netted, 0, "CONTROL: no buy-side rung netted, the cap was never exercised");
    }

    // ------------------------------------------------------------------ N8 --

    /// @notice 🔴 THE EXCHANGE RATE OF THE REFUTED BOUND. `test_N6` shows a
    ///         third party mints the attacker's budget. This prices it: how
    ///         much round-trip volume does the market have to supply per extra
    ///         capped fill? It is the analogue of rework 2's "43 bps of arb per
    ///         block" table - the number that says what the bound is worth once
    ///         it is understood not to be a closure.
    ///
    /// @dev CONTROL: the zero rung must yield exactly one fill, or the ladder is
    ///      measuring something other than the credit.
    function test_N8_howMuchThirdPartyVolumeBuysTheAttackerAFill() public {
        Launched memory L = _launchWith(0, [uint16(10_000), 0, 0, 0], true);
        HookedSwapper p = _newSwapper(L, 400_000_000, 0);
        p.swap(_key(L), _buyIsZeroForOne(L), -int256(300_000_000), _limit(_buyIsZeroForOne(L)));
        uint256 depth = _depthTokenSide(L);
        (uint160 sp0,,,) = SV.getSlot0(_poolId(L));
        uint128 liq0 = SV.getLiquidity(_poolId(L));
        uint256 quoteDepth =
            L.tokenIsToken0 ? Math.mulDiv(liq0, sp0, Q96) : Math.mulDiv(liq0, Q96, sp0);

        n6cfg = N6({
            front18: depth * 10_000 / 1_000_000,
            k: 12,
            pot18: depth / 2,
            tradeUsdc6: 0,
            attackerCranks: true
        });
        n6depth = depth;

        emit log_named_uint("  quote depth (6dp)", quoteDepth);
        uint256[5] memory trades = [uint256(0), 5_000_000, 25_000_000, 100_000_000, 200_000_000];
        uint256 zeroFills = type(uint256).max;
        for (uint256 i; i < trades.length; ++i) {
            (int256 ppm, uint256 fills) = _n6Arm(L, trades[i], true);
            if (i == 0) zeroFills = fills;
            emit log_named_string(
                "  third-party round trip, USDC6",
                string.concat(
                    vm.toString(trades[i]),
                    "  = ppm of quote depth ", vm.toString(trades[i] * 1_000_000 / quoteDepth),
                    "  | k=12 fills ", vm.toString(fills),
                    "  attacker ppm ", vm.toString(ppm)
                )
            );
        }
        assertEq(zeroFills, 1, "CONTROL: with no third party the campaign did not get exactly one fill");
    }
}
