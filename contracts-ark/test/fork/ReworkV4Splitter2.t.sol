// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Vm} from "forge-std/Vm.sol";

import {ArgusV4HookedSplitter} from "../../src/ArgusV4HookedSplitter.sol";
import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {HookedLineBase, HookedSwapper} from "./ArgusV4HookedLine.t.sol";
import {ArcV4, IPoolManagerMin, PoolKey} from "../utils/ArcV4.sol";

/*//////////////////////////////////////////////////////////////////////////
    REWORK 2 - THE ACCEPTANCE TESTS.

    One per finding in `AUDIT_V4_HOOKED_SPLIT_LOCKER.md` that the audit could
    not drive, plus asserting replacements for the two instruments F-4 and F-5
    showed could not fail. Every test here goes RED on the pre-fix contract or
    under its mutant; `tools/hooked-line/mutants.json` names which.
//////////////////////////////////////////////////////////////////////////*/

/// @notice Calls `distribute()` from inside its OWN PoolManager unlock, so the
///         splitter's netting swap cannot nest. The audit's `LockJammer`.
contract Jammer {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    function jam(address splitter) external {
        PM.unlock(abi.encode(splitter));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(PM), "not pm");
        ArgusV4HookedSplitter(payable(abi.decode(data, (address)))).distribute();
        return "";
    }
}

contract ReworkSplitter2Test is HookedLineBase {
    uint256 private constant Q96 = 1 << 96;

    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    function _trade(Launched memory L) internal {
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 400_000_000, 0);
        s.swap(_key(L), z, -int256(300_000_000), _limit(z));
        uint256 bal = IERC20(L.token).balanceOf(address(s));
        s.swap(_key(L), !z, -int256(bal / 3), _limit(!z));
    }

    function _depthTokenSide(Launched memory L) internal view returns (uint256) {
        (uint160 sp,,,) = SV.getSlot0(_poolId(L));
        uint128 liq = SV.getLiquidity(_poolId(L));
        return L.tokenIsToken0 ? Math.mulDiv(liq, Q96, sp) : Math.mulDiv(liq, sp, Q96);
    }

    /*//////////////////////////////////////////////////////////////
        F-1 - NOTHING IS TAKEN FROM A DISTRIBUTION THAT DID NOT COMPLETE
    //////////////////////////////////////////////////////////////*/

    /// @notice 🔴 THE F-1 INVARIANT, AS A PROPERTY RATHER THAN AS A CAMPAIGN.
    ///         A crank whose netting swap fails moves NOTHING: not to the
    ///         treasury, not to the creator, not to the burn address, and not
    ///         out of the block's swap budget. Everything that arrived is still
    ///         unaccounted afterwards, which is what makes it next crank's
    ///         revenue rather than a stranding.
    function test_R1_aFailedNettingTakesNothingAtAll() public {
        Launched memory L = _launchWith(500, [uint16(2500), 2500, 2500, 2500], true);
        _trade(L);
        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));

        uint256 arrivedQ = IERC20(ArgusUnits.USDC).balanceOf(L.splitter) - sp.accountedQuote6();
        uint256 arrivedT = IERC20(L.token).balanceOf(L.splitter) - sp.accountedToken18();
        assertGt(arrivedT, 0, "CONTROL: nothing arrived, so a jammed crank cannot take it");

        uint256 tQ = treasury.balance;
        uint256 tT = IERC20(L.token).balanceOf(treasury);
        uint256 cQ = creator.balance;
        uint256 dead = IERC20(L.token).balanceOf(address(0xdEaD));

        new Jammer().jam(L.splitter);

        assertEq(treasury.balance, tQ, "the treasury was paid by a failed crank");
        assertEq(IERC20(L.token).balanceOf(treasury), tT, "the treasury took token from a failed crank");
        assertEq(creator.balance, cQ, "the creator was paid by a failed crank");
        assertEq(IERC20(L.token).balanceOf(address(0xdEaD)), dead, "a failed crank burned");
        assertEq(sp.swapBudgetRemainingPpm(), 5_000, "a failed crank spent the swap budget");

        // AND EVERYTHING IS STILL THERE, UNACCOUNTED, TO THE WEI.
        assertEq(
            IERC20(ArgusUnits.USDC).balanceOf(L.splitter) - sp.accountedQuote6(),
            arrivedQ,
            "the quote arrivals were not carried intact"
        );
        assertEq(
            IERC20(L.token).balanceOf(L.splitter) - sp.accountedToken18(),
            arrivedT,
            "the token arrivals were not carried intact"
        );
    }

    /// @notice 🔴 THE SECOND, SEPARABLE HALF OF F-1: A LEG WITH NO CLAIMANT IS
    ///         NEVER TAXED INTO A POT NOBODY CAN BE PAID OUT OF.
    ///
    /// @dev `[10000, 0, 0, 0]` is a legal launch and yields `wToken == 0`. The
    ///      netting is meant to sell the WHOLE token leg; when it sells less -
    ///      a bound price limit, a capped crank - the remainder used to be taxed
    ///      on arrival and then stranded, and taxed AGAIN next crank. Here the
    ///      launch is cranked to quiescence and the treasury's total token take
    ///      is compared against 10% of what it actually SOLD. Under the old
    ///      behaviour it exceeds it, and keeps growing with every extra crank.
    function test_R2_anUnclaimedLegIsNeverTaxedTwice() public {
        Launched memory L = _launchWith(500, [uint16(10_000), 0, 0, 0], true);
        _trade(L);
        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));

        uint256 arrived = IERC20(L.token).balanceOf(L.splitter);
        uint256 tT0 = IERC20(L.token).balanceOf(treasury);

        bytes32 nSig = keccak256("Netted(bool,uint256,uint256,uint160,bool)");
        uint256 sold;
        for (uint256 i; i < 40; ++i) {
            vm.roll(block.number + 8);
            uint256 tBefore = IERC20(L.token).balanceOf(treasury);
            vm.recordLogs();
            sp.distribute();
            Vm.Log[] memory logs = vm.getRecordedLogs();
            uint256 crankSold;
            bool sawSell;
            for (uint256 x; x < logs.length; ++x) {
                if (logs[x].emitter != L.splitter || logs[x].topics[0] != nSig) continue;
                (bool selling, uint256 amtIn,,,) =
                    abi.decode(logs[x].data, (bool, uint256, uint256, uint160, bool));
                if (selling) { sold += amtIn; crankSold = amtIn; sawSell = true; }
            }
            uint256 tookNow = IERC20(L.token).balanceOf(treasury) - tBefore;
            if (i < 6 || (tookNow > crankSold / 9 + 2)) {
                emit log_named_string(
                    "  crank",
                    string.concat(
                        vm.toString(i),
                        "  sell? ", sawSell ? "y" : "n",
                        "  spent ", vm.toString(crankSold),
                        "  treasuryTook ", vm.toString(tookNow),
                        "  spent/9 ", vm.toString(crankSold / 9)
                    )
                );
            }
        }
        uint256 took = IERC20(L.token).balanceOf(treasury) - tT0;

        emit log_named_uint("token arrived      ", arrived);
        emit log_named_uint("token SOLD by netting", sold);
        emit log_named_uint("treasury token take", took);
        assertGt(sold, 0, "CONTROL: the netting never sold, so nothing is being measured");

        // THE PROPERTY: the treasury's in-kind take on a no-claimant leg is 10%
        // of what the netting ENGAGED - i.e. `sold / 9` - and never more. One
        // wei per crank of integer rounding is allowed for, 40 cranks.
        assertLe(took, sold / 9 + 40, "the treasury took more than 10% of what it sold");

        // AND THE LEG WAS NOT CONSUMED BY THE TAX. Everything that arrived is
        // either sold, taken as the cut on what was sold, or still here.
        uint256 left = IERC20(L.token).balanceOf(L.splitter) - sp.accountedToken18();
        assertApproxEqAbs(sold + took + left, arrived, 40, "the token leg does not reconcile");
    }

    /*//////////////////////////////////////////////////////////////
        F-2 - THE CUMULATIVE BOUND, ASSERTED (F-5's CLASS, FIXED)
    //////////////////////////////////////////////////////////////*/

    /// @notice 🔴 THE F-2 BOUND, ASSERTED RATHER THAN PRINTED.
    ///
    /// @dev F-5 of the audit is that `HookedSandwichLadderTest` - the ladder
    ///      that CHOSE the shipped `SWAP_CAP_PPM` - has zero assertions, so
    ///      nothing goes red if the break-even moves. This is the asserting
    ///      instrument for the bound that replaced it: across a run of blocks
    ///      with a pot far larger than any window can convert, the netting's
    ///      CUMULATIVE volume must never exceed one cap per window. That is the
    ///      axis F-2 showed the per-block cap does not bound.
    function test_R3_cumulativeSwapVolumeIsBoundedPerWindowNotPerBlock() public {
        Launched memory L = _launchWith(0, [uint16(10_000), 0, 0, 0], true);
        HookedSwapper p = _newSwapper(L, 400_000_000, 0);
        p.swap(_key(L), _buyIsZeroForOne(L), -int256(300_000_000), _limit(_buyIsZeroForOne(L)));

        uint256 depth = _depthTokenSide(L);
        deal(L.token, L.splitter, depth / 2); // fuel for far more than the cap
        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));

        // 24 consecutive blocks, cranked EVERY block - the campaign's cadence.
        uint256 blocks_ = 24;
        uint256 start = block.number;
        bytes32 nSig = keccak256("Netted(bool,uint256,uint256,uint160,bool)");
        uint256 cumIn;
        uint256 swaps;
        for (uint256 i; i < blocks_; ++i) {
            vm.roll(block.number + 1);
            vm.recordLogs();
            try sp.distribute() {} catch {}
            Vm.Log[] memory logs = vm.getRecordedLogs();
            for (uint256 x; x < logs.length; ++x) {
                if (logs[x].emitter != L.splitter || logs[x].topics[0] != nSig) continue;
                (, uint256 amtIn,,,) =
                    abi.decode(logs[x].data, (bool, uint256, uint256, uint160, bool));
                cumIn += amtIn;
                swaps++;
            }
        }
        uint256 cumPpm = cumIn * 1_000_000 / depth;
        emit log_named_uint("blocks cranked        ", blocks_);
        emit log_named_uint("netting swaps that ran", swaps);
        emit log_named_uint("cumulative volume, ppm", cumPpm);

        assertGt(swaps, 0, "CONTROL: nothing swapped at all, so no bound is being measured");

        // ONE CAP PER WINDOW. 24 blocks spans at most ceil(24/8) + 1 windows;
        // the +1 is the window already open when the run started.
        uint256 windows = (blocks_ + 8 - 1) / 8 + 1;
        assertLe(cumPpm, 5_000 * windows, "cumulative volume exceeded one cap per window");

        // AND THE PER-BLOCK CAP ALONE WOULD HAVE ALLOWED FAR MORE - otherwise
        // this passes on the pre-fix contract too and measures nothing.
        assertLt(
            cumPpm,
            5_000 * blocks_ / 2,
            "CONTROL: cumulative volume is not materially below the per-block allowance"
        );
        assertLe(uint256(block.number) - start, blocks_, "block accounting");
    }

    /// @notice 🔴 THE CAMPAIGN ITSELF MUST NOT PAY AT THE RUNG THE AUDIT
    ///         MEASURED. F-2's crossover was k=2 on the pre-fix contract. This
    ///         asserts the same campaign at k=4 - twice the crossover - still
    ///         loses money. It is the ladder with a verdict attached.
    function test_R4_theMultiBlockCampaignLosesAtTwiceTheOldCrossover() public {
        Launched memory L = _launchWith(0, [uint16(10_000), 0, 0, 0], true);
        HookedSwapper p = _newSwapper(L, 400_000_000, 0);
        p.swap(_key(L), _buyIsZeroForOne(L), -int256(300_000_000), _limit(_buyIsZeroForOne(L)));

        uint256 depth = _depthTokenSide(L);
        int256 pnl = this.campaign(L, depth * 10_000 / 1_000_000, 4, depth / 2);
        int256 ppm = pnl * int256(1_000_000) / int256(depth);
        emit log_named_int("attacker P&L at k=4, ppm of depth", ppm);
        assertLt(ppm, 0, "the k=4 campaign is profitable");
    }

    /// @dev The audit's campaign, one crank per block, P&L in tokens.
    function campaign(Launched memory L, uint256 front18, uint256 k, uint256 pot18)
        external
        returns (int256)
    {
        deal(L.token, L.splitter, pot18);
        PoolKey memory kk = _key(L);
        bool buyZ = _buyIsZeroForOne(L);
        HookedSwapper a = _newSwapper(L, 0, front18);
        a.swap(kk, !buyZ, -int256(front18), _limit(!buyZ));
        uint256 quoteGot = IERC20(ArgusUnits.USDC).balanceOf(address(a));
        for (uint256 i; i < k; ++i) {
            vm.roll(block.number + 1);
            try ArgusV4HookedSplitter(payable(L.splitter)).distribute() {} catch {}
        }
        if (quoteGot != 0) a.swap(kk, buyZ, -int256(quoteGot), _limit(buyZ));
        return int256(IERC20(L.token).balanceOf(address(a))) - int256(front18);
    }

    /*//////////////////////////////////////////////////////////////
        F-6 / F-8 / F-9
    //////////////////////////////////////////////////////////////*/

    /// @notice 🔴 F-6. NO DEPTH MEANS NO SWAP, NOT AN UNCAPPED ONE.
    ///
    /// @dev The cap's denominator is the pool's in-range liquidity. With none,
    ///      the previous code returned "not capped, full size" and swapped an
    ///      amount nothing bounded - so "the manipulation bound is
    ///      SWAP_CAP_PPM and nothing else" had an unstated precondition. The
    ///      swap is now refused. The crank must still succeed and still pay out.
    function test_R5_zeroInRangeLiquidityRefusesTheSwapRatherThanUncappingIt() public {
        Launched memory L = _launchWith(500, [uint16(10_000), 0, 0, 0], true);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 400_000_000, 0);
        s.swap(_key(L), z, -int256(300_000_000), _limit(z));

        // Run the price out through the bottom of the single-sided range.
        uint256 bal = IERC20(L.token).balanceOf(address(s));
        deal(L.token, address(s), bal * 50);
        try s.swap(_key(L), !z, -int256(bal * 50), _limit(!z)) {} catch {}
        uint128 liq = SV.getLiquidity(_poolId(L));
        emit log_named_uint("in-range liquidity", liq);
        if (liq != 0) return; // the state was not reached; nothing to assert

        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        uint256 pending = IERC20(L.token).balanceOf(L.splitter) - sp.accountedToken18();
        assertGt(pending, 0, "CONTROL: nothing to distribute, so liveness is not being measured");

        vm.roll(block.number + 8);
        vm.recordLogs();
        (uint256 q, uint256 t) = sp.distribute(); // MUST NOT REVERT
        Vm.Log[] memory logs = vm.getRecordedLogs();

        bytes32 nSig = keccak256("Netted(bool,uint256,uint256,uint160,bool)");
        bytes32 fSig = keccak256("NettingSwapFailed(bool,uint256)");
        bool netted;
        bool attemptedAndFailed;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != L.splitter) continue;
            if (logs[i].topics[0] == nSig) netted = true;
            if (logs[i].topics[0] == fSig) attemptedAndFailed = true;
        }
        assertFalse(netted, "an UNCAPPED netting swap ran with no in-range liquidity to bound it");
        assertEq(sp.swapBudgetRemainingPpm(), 5_000, "budget spent on a swap that must not run");

        // 🔴 THE OBSERVABLE THAT SEPARATES "REFUSED" FROM "ATTEMPTED AND
        // FAILED", AND IT IS WHY F-6 MATTERS ONCE F-1 IS FIXED. A swap the cap
        // cannot bound is not merely unbounded - if it is attempted it FAILS in
        // this pool state, and a failed netting now processes NOTHING. So an
        // uncapped attempt turns every crank into a permanent no-op here,
        // which is a freeze rather than a bound. Refusing the swap up front
        // lets the crank pay out at the un-netted ratio instead.
        assertFalse(attemptedAndFailed, "the crank ATTEMPTED an unbounded swap and was frozen by its failure");
        assertGt(q + t, 0, "the crank distributed nothing at all - the fee stream is frozen here");
    }

    /// @notice 🔴 F-8. THE LOCKER'S REPORTED RESIDUE IS NOT A RECEIPT.
    ///
    /// @dev C-2 is the repo's standing rule - a delta is an instruction, only a
    ///      balance is a receipt - and `_deliverPrincipal` was parking the
    ///      locker's RETURNED residue. The audit could not reach it, so it is
    ///      reached here with `vm.mockCall`: the locker is made to claim it
    ///      returned far more than it was ever given. If the splitter believed
    ///      it, it would account for money it does not hold, and
    ///      `accounted > balance` underflows `distribute()`'s first line and
    ///      freezes the fee stream permanently with no owner to unstick it.
    function test_R6_aLockerThatOverReportsItsResidueCannotBreakSolvency() public {
        Launched memory L = _launchWith(500, [uint16(0), 0, 0, 10_000], true);
        _trade(L);
        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));

        // The locker consumes normally but REPORTS a residue 1000x the offer.
        vm.mockCall(
            L.locker,
            abi.encodeWithSelector(bytes4(keccak256("addLiquidity(uint256,uint256,uint256)"))),
            abi.encode(uint128(0), type(uint128).max, type(uint128).max)
        );

        sp.distribute();
        vm.clearMockedCalls();

        // SOLVENT ON BOTH LEGS. This is the assertion that would have failed.
        assertGe(
            IERC20(ArgusUnits.USDC).balanceOf(L.splitter),
            sp.accountedQuote6(),
            "INSOLVENT on the quote leg after a lying locker"
        );
        assertGe(
            IERC20(L.token).balanceOf(L.splitter),
            sp.accountedToken18(),
            "INSOLVENT on the token leg after a lying locker"
        );

        // AND THE FEE STREAM IS NOT FROZEN: the next crank still runs.
        vm.roll(block.number + 8);
        sp.distribute();
    }

    /// @notice 🔴 F-9. AN EVENT THAT ANNOUNCES A SUCCESS ON THE FAILURE PATH.
    ///
    /// @dev `_fundTracker` emitted `DividendFunded` from its `catch`, i.e. it
    ///      told every indexer the accumulator had moved when `syncDeposit`
    ///      reverted and it had not. The money IS delivered - the transfer
    ///      landed and `syncDeposit` is permissionless and idempotent - so the
    ///      return value is unchanged and nothing is rerouted. Only the event
    ///      is now honest about which of the two happened.
    function test_R7_aRevertingTrackerSyncIsNotReportedAsFunded() public {
        _setMode(RewardMode.QUOTE, 0);
        Launched memory L = _launchWith(500, [uint16(3000), 2000, 3000, 2000], true);
        _trade(L);
        address tracker = ArgusV4LaunchToken(L.token).rewardTracker();
        assertTrue(tracker != address(0), "CONTROL: no tracker on a QUOTE launch");

        vm.mockCallRevert(
            tracker,
            abi.encodeWithSelector(bytes4(keccak256("syncDeposit()"))),
            "nope"
        );

        uint256 before = IERC20(ArgusUnits.USDC).balanceOf(tracker);
        vm.recordLogs();
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        vm.clearMockedCalls();

        bytes32 fundedSig = keccak256("DividendFunded(address,uint256)");
        bytes32 unsyncedSig = keccak256("DividendDeliveredUnsynced(address,uint256)");
        bool funded;
        bool unsynced;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != L.splitter) continue;
            if (logs[i].topics[0] == fundedSig) funded = true;
            if (logs[i].topics[0] == unsyncedSig) unsynced = true;
        }

        // CONTROL: the money really did reach the tracker, so this is the
        // sync-failed path and not the transfer-failed one.
        assertGt(
            IERC20(ArgusUnits.USDC).balanceOf(tracker),
            before,
            "CONTROL: the dividend never reached the tracker, so F-9's branch was not taken"
        );
        assertTrue(unsynced, "the unsynced delivery was not disclosed");
        assertFalse(funded, "a reverting syncDeposit was still reported as DividendFunded");
    }
}
