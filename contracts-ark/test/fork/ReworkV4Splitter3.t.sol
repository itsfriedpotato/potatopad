// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Vm} from "forge-std/Vm.sol";

import {ArgusV4HookedSplitter} from "../../src/ArgusV4HookedSplitter.sol";
import {ArgusV4HookedLocker} from "../../src/ArgusV4HookedLocker.sol";
import {RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {HookedLineBase, HookedSwapper} from "./ArgusV4HookedLine.t.sol";
import {ArcV4, PoolKey} from "../utils/ArcV4.sol";

/*//////////////////////////////////////////////////////////////////////////
    REWORK 3 - THE ASSERTING INSTRUMENT FOR THE IMMUTABLE-TICK ANCHOR.

    `ReworkV4Splitter3Measure.t.sol` produces the grid; this file is what goes
    red when the bound moves. Both tests here are proved RED on the rework-2
    contract by `tools/hooked-splitter/prove-immutable-anchor.sh` - an
    assertion that passes on the design it replaced is a decoration, and this
    program has shipped twelve instruments that could not fail.
//////////////////////////////////////////////////////////////////////////*/
contract Rework3AcceptanceTest is HookedLineBase {
    uint256 private constant Q96 = 1 << 96;

    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    function _quoteDepth(Launched memory L) internal view returns (uint256) {
        (uint160 sp,,,) = SV.getSlot0(_poolId(L));
        uint128 liq = SV.getLiquidity(_poolId(L));
        return L.tokenIsToken0 ? Math.mulDiv(liq, sp, Q96) : Math.mulDiv(liq, Q96, sp);
    }

    /// @dev One crank, reporting what the netting swap actually CONSUMED. With
    ///      a pot far larger than the cap, that figure IS the cap in absolute
    ///      input units.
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


    function _prime(Launched memory L) internal {
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 400_000_000, 0);
        s.swap(k, z, -int256(300_000_000), _limit(z));
    }

    function _tradeBothWays(Launched memory L) internal {
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 60_000_000, 0);
        s.swap(k, z, -int256(50_000_000), _limit(z));
        uint256 bal = IERC20(L.token).balanceOf(address(s));
        s.swap(k, !z, -int256(bal / 3), _limit(!z));
    }

    // ------------------------------------------------------------------ S1 --

    uint256 internal baseSpent;

    /// @notice 🔴 THE BUY-SIDE CAP DOES NOT MOVE WHEN THE PRICE DOES.
    ///
    /// @dev The cap is a proportion OF DEPTH and quote-side depth is
    ///      `L x sqrtP / Q96`, so on the rework-2 contract a front-run that
    ///      pushes the price UP enlarges the very quantity that is supposed to
    ///      bound the crank - and that side of a single-sided launch range runs
    ///      to `MAX_USABLE_TICK`, so nothing stops it. Measured there:
    ///      1.057x / 1.228x / 1.912x at 16x / 64x / 256x of an honest trade,
    ///      still climbing.
    ///
    ///      Pricing the denominator at the position's own immutable range bound
    ///      removes the axis. THIS ASSERTS THE ABSOLUTE CAP, IN TOKEN UNITS,
    ///      IS THE SAME NUMBER AT EVERY RUNG - not that it is smaller, which a
    ///      contract that simply refused everything would also satisfy.
    ///
    ///      CONTROLS: the front-run must move the price at every rung, and the
    ///      baseline crank must have netted, or the equality is between two
    ///      numbers that mean nothing.
    function test_S1_theBuySideCapIsPricedAtAnImmutableTickAndDoesNotInflate() public {
        // burn-heavy => wToken is the whole weight => the crank BUYS, which is
        // what puts the QUOTE leg on the input side.
        Launched memory L = _launchLegsWith(0, 1, [uint16(0), 10_000, 0, 0], true);
        bool buyZ = _buyIsZeroForOne(L);
        HookedSwapper p = _newSwapper(L, 400_000_000, 0);
        p.swap(_key(L), buyZ, -int256(300_000_000), _limit(buyZ));

        uint256 pot6 = _quoteDepth(L) / 2;
        {
            uint256 s0 = vm.snapshotState();
            fundUsdc6(L.splitter, pot6);
            (uint256 sp0, uint256 n0) = this.crankAndReadSpent(L);
            assertGt(n0, 0, "CONTROL: the baseline crank did not net, so there is no cap to compare");
            assertGt(sp0, 0, "CONTROL: the baseline cap is zero");
            vm.revertToState(s0);
            baseSpent = sp0; // after the revert, or the revert wipes it
        }

        uint256 moved;
        uint256[3] memory rungs = [uint256(16), 64, 256];
        for (uint256 i; i < rungs.length; ++i) {
            uint256 snap = vm.snapshotState();
            bool m = _rung(L, rungs[i], pot6);
            vm.revertToState(snap);
            if (m) moved++;
        }
        assertEq(moved, 3, "CONTROL: a front-run rung did not move the price");
    }

    function _rung(Launched memory L, uint256 mult, uint256 pot6) private returns (bool moved) {
        bool buyZ = _buyIsZeroForOne(L);
        (uint160 before,,,) = SV.getSlot0(_poolId(L));
        uint256 front = mult * 10_000_000;
        HookedSwapper a = _newSwapper(L, front * 2, 0);
        try a.swap(_key(L), buyZ, -int256(front), _limit(buyZ)) {} catch {}
        (uint160 after_,,,) = SV.getSlot0(_poolId(L));
        moved = after_ != before;

        fundUsdc6(L.splitter, pot6);
        (uint256 spent,) = this.crankAndReadSpent(L);
        emit log_named_string(
            "  buy-side front-run x honest",
            string.concat(vm.toString(mult), "  cap absolute ", vm.toString(spent))
        );
        assertEq(spent, baseSpent, "the buy-side cap moved when the attacker moved the price");
    }

    // ------------------------------------------------------------------ S2 --

    /// @notice 🔴 THE ANCHOR IS ACTUALLY IMMUTABLE. The whole construction rests
    ///         on the range being unwritable after the launch transaction, so
    ///         that is asserted rather than read off a comment.
    function test_S2_theRangeCannotBeMovedByAnyone() public {
        Launched memory L = _launchLegsWith(0, 1, [uint16(10_000), 0, 0, 0], true);
        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));

        int24 lo = sp.tickLower();
        int24 hi = sp.tickUpper();
        assertTrue(sp.rangeBound(), "CONTROL: the range was never bound, so nothing below is tested");
        assertTrue(lo < hi, "CONTROL: the bound range is degenerate");

        // The Portal itself cannot rebind it - one shot, and it has been taken.
        vm.prank(sp.portal());
        vm.expectRevert();
        sp.bindRange(lo + 200, hi);

        // And nobody else can call it at all.
        vm.prank(stranger);
        vm.expectRevert();
        sp.bindRange(lo + 200, hi);

        vm.prank(creator);
        vm.expectRevert();
        sp.bindRange(lo + 200, hi);

        assertEq(sp.tickLower(), lo, "tickLower moved");
        assertEq(sp.tickUpper(), hi, "tickUpper moved");
    }

    // ------------------------------------------------------------------ A1 --

    /// @dev The locker forwards TWICE per `addLiquidity` and the two forwards
    ///      mean different things: the first is its HARVEST (revenue), the
    ///      second is the unused PRINCIPAL (residue). They are the only thing
    ///      on chain that can tell them apart, because both are plain transfers
    ///      to the splitter and a balance delta sums them.
    function _forwards(Vm.Log[] memory logs, address locker, address currency)
        private
        pure
        returns (uint256 harvest, uint256 residue, uint256 n)
    {
        bytes32 sig = keccak256("Forwarded(address,uint256)");
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != locker || logs[i].topics[0] != sig) continue;
            if (address(uint160(uint256(logs[i].topics[1]))) != currency) continue;
            uint256 amt = abi.decode(logs[i].data, (uint256));
            if (n == 0) harvest = amt;
            else if (n == 1) residue = amt;
            n++;
        }
    }

    function _delivered(Vm.Log[] memory logs, address splitter)
        private
        pure
        returns (uint256 quote6, uint256 token18, bool found)
    {
        bytes32 sig = keccak256("PrincipalDelivered(uint256,uint256,uint128)");
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != splitter || logs[i].topics[0] != sig) continue;
            (quote6, token18,) = abi.decode(logs[i].data, (uint256, uint256, uint128));
            found = true;
        }
    }

    function _parked(Vm.Log[] memory logs, address splitter)
        private
        pure
        returns (uint256 quote6, uint256 token18, bool found)
    {
        bytes32 sig = keccak256("PrincipalParked(uint256,uint256)");
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != splitter || logs[i].topics[0] != sig) continue;
            (quote6, token18) = abi.decode(logs[i].data, (uint256, uint256));
            found = true;
        }
    }

    /// @notice 🔴🔴 A-1, CRITICAL. THE HARVEST IS REVENUE AND MUST NOT BE
    ///         PARKED AS PRINCIPAL.
    ///
    /// @dev {ArgusV4HookedLocker-addLiquidity} calls `_forward()` twice: STEP 1
    ///      pushes its HARVEST to the splitter before the pull, STEP 3 pushes
    ///      back the unused PRINCIPAL. Rework 2 measured consumption as
    ///      `balanceBefore - balanceAfter`, which sums both forwards, so the
    ///      harvest was subtracted from measured consumption and the derived
    ///      residue came out as `residue + harvest` - parking REVENUE as
    ///      PRINCIPAL, which by design never re-enters the revenue stream.
    ///
    ///      THIS ASSERTS THE PARKED FIGURE AGAINST THE SECOND FORWARD ALONE.
    ///      The locker's own events are the separating instrument; the balance
    ///      cannot be, which is the whole finding.
    ///
    ///      TWO CONTROLS, AND WITHOUT THEM THE EQUALITY IS BETWEEN TWO ZEROS:
    ///      the locker must have forwarded TWICE, and the harvest must be
    ///      non-zero - otherwise there is nothing for a balance delta to have
    ///      confused and the run proves nothing.
    struct A1 {
        uint256 hQuote;
        uint256 rQuote;
        uint256 nQuote;
        uint256 hToken;
        uint256 rToken;
        uint256 nToken;
        uint256 pQuote;
        uint256 pToken;
        bool parkedFound;
        uint256 dQuote;
        uint256 dToken;
    }

    A1 internal a1;

    /// @dev Decode and report. Its own function for the 0.8.24 stack limit -
    ///      `via_ir` is off repo-wide.
    function _decodeA1(Vm.Log[] memory logs, Launched memory L) private {
        (a1.hQuote, a1.rQuote, a1.nQuote) = _forwards(logs, L.locker, ArgusUnits.USDC);
        (a1.hToken, a1.rToken, a1.nToken) = _forwards(logs, L.locker, L.token);
        (a1.pQuote, a1.pToken, a1.parkedFound) = _parked(logs, L.splitter);
        (a1.dQuote, a1.dToken,) = _delivered(logs, L.splitter);

        bytes32 failSig = keccak256("PrincipalAddFailed(uint256,uint256)");
        bytes32 addSig = keccak256("PrincipalAdded(uint128,uint128,uint256,uint256)");
        bool addFailed;
        bool addOk;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != L.locker) continue;
            if (logs[i].topics[0] == failSig) addFailed = true;
            if (logs[i].topics[0] == addSig) addOk = true;
        }
        emit log_named_string(
            "  add outcome",
            string.concat("PrincipalAdded ", addOk ? "yes" : "no", "  PrincipalAddFailed ", addFailed ? "yes" : "no")
        );

        emit log_named_string(
            "  token leg",
            string.concat(
                "forwards ", vm.toString(a1.nToken),
                "  harvest ", vm.toString(a1.hToken),
                "  residue ", vm.toString(a1.rToken),
                "  PARKED ", vm.toString(a1.pToken),
                "  used ", vm.toString(a1.dToken),
                "  offered ", vm.toString(a1.dToken + a1.pToken)
            )
        );
        emit log_named_string(
            "  quote leg",
            string.concat(
                "forwards ", vm.toString(a1.nQuote),
                "  harvest ", vm.toString(a1.hQuote),
                "  residue ", vm.toString(a1.rQuote),
                "  PARKED ", vm.toString(a1.pQuote),
                "  used ", vm.toString(a1.dQuote),
                "  offered ", vm.toString(a1.dQuote + a1.pQuote)
            )
        );
    }

    function test_A1_theLockersHarvestIsNotParkedAsPrincipal() public {
        // A liquidity allocation, so principal is actually delivered, and a tax
        // so the position has fees to harvest.
        // The allocation and priming `test_Q1` uses, because that is the one
        // measured to produce a SUCCEEDING principal add on this pool. At
        // [5000,0,0,5000] the add reverts (`PrincipalAddFailed`), the whole
        // offer comes back, and `parked == residue` holds for the degenerate
        // reason that nothing was consumed - which is true on BOTH trees and
        // therefore distinguishes nothing. The `used > 0` control below is what
        // caught that, on this test's first run.
        Launched memory L = _launchWith(500, [uint16(2_000), 0, 0, 8_000], true);
        _prime(L);
        _tradeBothWays(L);

        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));

        // A first crank delivers principal; the trades after it give the
        // position fees so the SECOND crank's `addLiquidity` has a real harvest
        // to forward at step 1 - which is the state the defect needs.
        sp.distribute();
        _tradeBothWays(L);

        vm.recordLogs();
        sp.distribute();
        _decodeA1(vm.getRecordedLogs(), L);

        // CONTROLS. A run where the locker forwarded once, or harvested
        // nothing, cannot distinguish the two designs at all.
        assertEq(a1.nToken, 2, "CONTROL: the locker did not forward twice on the token leg");
        assertGt(a1.hToken, 0, "CONTROL: the harvest was zero, so nothing could have been confused with it");
        assertTrue(a1.parkedFound, "CONTROL: no principal was parked, so the parked figure is untested");
        assertGt(a1.dToken, 0, "CONTROL: the add consumed no token, so a parked==offered run proves nothing");

        // THE ASSERTION. Parked principal is the SECOND forward - the residue -
        // and not the sum of the two.
        assertEq(a1.pToken, a1.rToken, "the parked token principal is not the residue the locker returned");
        if (a1.nQuote == 2) {
            assertEq(a1.pQuote, a1.rQuote, "the parked quote principal is not the residue the locker returned");
        }
    }
}
