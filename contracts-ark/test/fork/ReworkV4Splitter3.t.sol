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
    REWORK 3 - THE ASSERTING INSTRUMENT FOR F-2.

    `ReworkV4Splitter3Measure.t.sol` produces the grid; this file is what goes
    red when the bound moves. Every test here is proved RED on the rework-2
    contract by `tools/hooked-splitter/prove-f2-credit-bound.sh` - an assertion
    that passes on the design it replaced is a decoration.
//////////////////////////////////////////////////////////////////////////*/
contract Rework3AcceptanceTest is HookedLineBase {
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


    // ------------------------------------------------------------- helpers --
    //
    // Copied verbatim from `HookedNettingTest` rather than promoted onto
    // `HookedLineBase`: the shared file already carries one edit from this
    // rework and a second, purely mechanical one would enlarge the merge
    // surface for nothing.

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

    function _readNetted(Vm.Log[] memory logs, address splitter)
        internal
        pure
        returns (bool found)
    {
        bytes32 sig = keccak256("Netted(bool,uint256,uint256,uint160,bool)");
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == splitter && logs[i].topics[0] == sig) return true;
        }
    }

    /// @dev The F-2 campaign: one displacement, then `k` cranks `gap` blocks
    ///      apart, P&L in tokens. Same shape as rework 2's, re-implemented here
    ///      so this file owns its instrument.
    function campaign(Launched memory L, uint256 front18, uint256 k, uint256 pot18, uint256 gap)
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
            vm.roll(block.number + gap);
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

    // ------------------------------------------------------------------ S1 --

    /// @notice 🔴 TIME MINTS NOTHING. The budget does not come back because
    ///         blocks passed; it comes back because FEES ARRIVED.
    ///
    /// @dev This is the assertion the whole rework turns on, and it is the one
    ///      the rework-2 contract fails: there the budget refills every
    ///      `SWAP_WINDOW_BLOCKS`, so a crank 1,024 blocks later nets 128 times
    ///      over. Both halves are asserted, because asserting only the second
    ///      would pass on a contract with no bound at all.
    function test_S1_theBudgetIsMintedByFeesAndNotByTheClock() public {
        Launched memory L = _launchWith(500, [uint16(10_000), 0, 0, 0], true);
        _prime(L);
        _tradeBothWays(L);
        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));

        assertEq(sp.swapBudgetRemainingPpm(), 5_000, "the budget did not start at one allowance");

        vm.recordLogs();
        sp.distribute();
        bool nettedFirst = _readNetted(vm.getRecordedLogs(), L.splitter);
        assertTrue(nettedFirst, "CONTROL: the first crank did not net, so nothing was spent");
        assertEq(sp.swapBudgetRemainingPpm(), 0, "CONTROL: the first crank did not spend the budget");

        // 1 - A THOUSAND BLOCKS BUY NOTHING. 128 of rework 2's windows.
        vm.roll(block.number + 1024);
        assertEq(sp.swapBudgetRemainingPpm(), 0, "the budget refilled with the passage of time");
        vm.recordLogs();
        sp.distribute();
        bool nettedLater = _readNetted(vm.getRecordedLogs(), L.splitter);
        assertFalse(nettedLater, "a crank 1,024 blocks later swapped on a budget nobody paid for");

        // 2 - AND A FEE ARRIVAL DOES. Same block, no roll at all: the ONLY
        //     thing that changed is that value arrived.
        _tradeBothWays(L);
        ArgusV4HookedLocker(L.locker).collect();
        // ⚠️ NOT asserted through `swapBudgetRemainingPpm()`: that view reports
        // the BANKED credit, and an arrival's mint is applied inside the crank
        // that spends it, so the view reads 0 here on a correct contract. The
        // first version of this line asserted it anyway and went red against
        // working code - an instrument defect, caught by its own run.
        vm.recordLogs();
        sp.distribute();
        bool nettedAfterFee = _readNetted(vm.getRecordedLogs(), L.splitter);
        assertTrue(nettedAfterFee, "the crank after a fee arrival did not net");
    }

    // ------------------------------------------------------------------ S2 --

    /// @notice 🔴 THE CAMPAIGN LOSES AT EVERY k AND EVERY SPACING. Rework 2
    ///         bounded the RATE, so the campaign became profitable again as
    ///         soon as the attacker was willing to wait out the window
    ///         (`test_M4`: +194 ppm at a gap of 32). This asserts the thing
    ///         that replaced it - one displacement, one fill, whatever the
    ///         attacker does with the clock.
    function test_S2_theCampaignLosesAtEveryKAndEverySpacing() public {
        Launched memory L = _launchWith(0, [uint16(10_000), 0, 0, 0], true);
        HookedSwapper p = _newSwapper(L, 400_000_000, 0);
        p.swap(_key(L), _buyIsZeroForOne(L), -int256(300_000_000), _limit(_buyIsZeroForOne(L)));
        uint256 depth = _depthTokenSide(L);
        uint256 pot = depth / 2;
        uint256 front = depth * 10_000 / 1_000_000;

        // The two rungs rework 2 is profitable at, and the deepest one it was
        // ever measured on.
        uint256 s1 = vm.snapshotState();
        (int256 p1,, uint256 n1) = this.campaign(L, front, 4, pot, 32);
        int256 ppm1 = p1 * int256(1_000_000) / int256(depth);
        emit log_named_int("k=4  gap=32   attacker ppm", ppm1);
        assertGt(n1, 0, "CONTROL: nothing swapped, so no bound is being measured");
        assertEq(n1, 1, "one displacement bought more than one capped fill");
        assertLt(ppm1, 0, "the k=4 gap=32 campaign is profitable");
        vm.revertToState(s1);

        uint256 s2 = vm.snapshotState();
        (int256 p2,, uint256 n2) = this.campaign(L, front, 24, pot, 256);
        int256 ppm2 = p2 * int256(1_000_000) / int256(depth);
        emit log_named_int("k=24 gap=256  attacker ppm", ppm2);
        assertEq(n2, 1, "one displacement bought more than one capped fill");
        assertLt(ppm2, 0, "the k=24 gap=256 campaign is profitable");
        vm.revertToState(s2);
    }

    // ------------------------------------------------------------------ S3 --

    /// @notice 🔴 THE INVARIANT ITSELF, OVER A LONG MIXED RUN:
    ///
    ///             cumulative swapped <= MULTIPLE x cumulative escrowed
    ///                                   + one SWAP_CAP_PPM allowance
    ///
    ///         measured in ppm of depth on both sides, against a run that
    ///         trades, cranks, waits, and cranks again.
    ///
    /// @dev The control is the half that matters: the bound must be measured
    ///      against a run where a MATERIAL amount was actually swapped, or it
    ///      is satisfied by a contract that swaps nothing.
    function test_S3_cumulativeVolumeIsBoundedByCumulativeEscrow() public {
        Launched memory L = _launchWith(500, [uint16(10_000), 0, 0, 0], true);
        _prime(L);
        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));

        uint256 depth = _depthTokenSide(L);
        uint256 cumSwapped;
        uint256 cumEscrowed;
        uint256 residueToken18;
        bytes32 nSig = keccak256("Netted(bool,uint256,uint256,uint160,bool)");

        for (uint256 r; r < 10; ++r) {
            // Some volume, harvested - this is what mints.
            _tradeBothWays(L);
            ArgusV4HookedLocker(L.locker).collect();

            // ESCROW IS MEASURED AS THE ARRIVAL THIS HARVEST CAUSED, read off
            // the balances rather than off the contract's own `escrowMark()`.
            // A bound must not be checked with the number it is derived from -
            // and it also keeps this file compilable against the rework-2
            // contract, which is what lets the prover run it there.
            uint256 aq = IERC20(ArgusUnits.USDC).balanceOf(L.splitter) - sp.accountedQuote6();
            uint256 at = IERC20(L.token).balanceOf(L.splitter) - sp.accountedToken18();
            // The token leg is the swap's input in this allocation, so the
            // escrow is counted on the same axis the volume is.
            cumEscrowed += at > residueToken18 ? at - residueToken18 : 0;
            aq;

            // Then crank REPEATEDLY, and let time pass - neither of which mints.
            for (uint256 i; i < 4; ++i) {
                vm.roll(block.number + 64);
                vm.recordLogs();
                try sp.distribute() {} catch {}
                Vm.Log[] memory logs = vm.getRecordedLogs();
                for (uint256 x; x < logs.length; ++x) {
                    if (logs[x].emitter != L.splitter || logs[x].topics[0] != nSig) continue;
                    (, uint256 amtIn,,,) =
                        abi.decode(logs[x].data, (bool, uint256, uint256, uint160, bool));
                    cumSwapped += amtIn;
                }
            }
            // What this round could not process is next round's starting point,
            // and it must not be counted as escrow twice.
            residueToken18 = IERC20(L.token).balanceOf(L.splitter) - sp.accountedToken18();
        }

        uint256 swappedPpm = cumSwapped * 1_000_000 / depth;
        uint256 escrowedPpm = cumEscrowed * 1_000_000 / depth;
        uint256 bound = 4 * escrowedPpm + 5_000;
        emit log_named_uint("cumulative swapped, ppm ", swappedPpm);
        emit log_named_uint("cumulative escrowed, ppm", escrowedPpm);
        emit log_named_uint("bound 4*escrow + one cap", bound);

        assertGt(swappedPpm, 5_000, "CONTROL: the run swapped no more than one cap, so the bound is untested");
        assertLe(swappedPpm, bound, "cumulative volume exceeded 4x escrow plus one allowance");
    }
}
