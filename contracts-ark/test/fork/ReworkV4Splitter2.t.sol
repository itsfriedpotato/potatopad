// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Vm} from "forge-std/Vm.sol";

import {ArgusV4HookedSplitter} from "../../src/ArgusV4HookedSplitter.sol";
import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ArgusConstants} from "../../src/types/ArgusTypes.sol";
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

/// @notice A locker that ACTUALLY TAKES THE MONEY and then reports it gave all
///         of it back. `vm.mockCall` cannot express this - it replaces the call,
///         so nothing is ever consumed and the measured and reported paths agree,
///         which is why the first version of `test_R6` passed under mutant MR8.
contract LyingLocker {
    address private immutable TOKEN;

    constructor(address token_) {
        TOKEN = token_;
    }

    function addLiquidity(uint256 q, uint256 t, uint256)
        external
        returns (uint128, uint256, uint256)
    {
        if (q != 0) IERC20(ArgusUnits.USDC).transferFrom(msg.sender, address(this), q);
        if (t != 0) IERC20(TOKEN).transferFrom(msg.sender, address(this), t);
        // "you can have it all back" - said about money it has just taken.
        return (0, type(uint128).max, type(uint128).max);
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
        // Dividend folded into liquidity EXPLICITLY: this fixture runs under
        // `RewardMode.NONE`, where the splitter folded it anyway, so the effective
        // weights are unchanged and the Portal's F-1 refusal is not tripped.
        Launched memory L = _launchWith(500, [uint16(2500), 2500, 0, 5000], true);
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

        // 🔴 THE PROPERTY IS NOW STRICTLY STRONGER, AND THE OLD ONE HAD GONE
        // VACUOUS. It read `took <= sold / 9 + 40`: the treasury's IN-KIND take
        // on a no-claimant leg is at most a tenth of what the netting engaged.
        // The treasury is no longer paid in the launched token at all, so that
        // assertion passes against zero no matter what the splitter does, and a
        // test that cannot fail is not a test. `assertEq(took, 0)` is what it
        // becomes: across 40 cranks of a launch whose token leg nothing wants,
        // not one unit of it reaches the platform. The bound below is kept
        // underneath it because it is still true and still the thing the audit
        // asked for - it simply no longer carries the weight on its own.
        assertEq(took, 0, "THE TREASURY WAS PAID IN THE LAUNCHED TOKEN");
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
        Launched memory L = _launchLegsWith(0, 1, [uint16(10_000), 0, 0, 0], true);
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
        Launched memory L = _launchLegsWith(0, 1, [uint16(10_000), 0, 0, 0], true);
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

    /// @dev Every balance `test_R5` must find UNCHANGED. Storage, for the
    ///      0.8.24 stack limit.
    struct R5Snap {
        uint256 treasuryQuote;
        uint256 treasuryToken;
        uint256 creatorQuote;
        uint256 dead;
        uint256 splitQuote;
        uint256 splitToken;
        uint256 accQuote;
        uint256 accToken;
    }

    R5Snap internal r5;

    /// @dev The other half of `test_R5`'s verdict, in its own function for the
    ///      0.8.24 stack limit. Every balance the crank must NOT have touched.
    function _assertNothingMoved(Launched memory L, ArgusV4HookedSplitter sp) private view {
        assertEq(treasury.balance, r5.treasuryQuote, "the treasury was paid out of an unnetted pot");
        assertEq(
            IERC20(L.token).balanceOf(treasury),
            r5.treasuryToken,
            "the treasury took a token cut out of an unnetted pot"
        );
        assertEq(creator.balance, r5.creatorQuote, "the creator was paid from an unnetted pot");
        assertEq(
            IERC20(L.token).balanceOf(ArgusConstants.DEAD),
            r5.dead,
            "the burn bucket consumed an unnetted pot"
        );

        // AND IT IS CARRIED, NOT LOST: the pot is still here and still
        // unaccounted, which is by definition the next crank's revenue.
        assertEq(
            IERC20(ArgusUnits.USDC).balanceOf(L.splitter), r5.splitQuote, "quote left the splitter"
        );
        assertEq(IERC20(L.token).balanceOf(L.splitter), r5.splitToken, "token left the splitter");
        assertEq(sp.accountedQuote6(), r5.accQuote, "the carried quote was accounted to somebody");
        assertEq(sp.accountedToken18(), r5.accToken, "the carried token was accounted to somebody");
    }

    function _snapR5(Launched memory L, ArgusV4HookedSplitter sp) private {
        r5 = R5Snap({
            treasuryQuote: treasury.balance,
            treasuryToken: IERC20(L.token).balanceOf(treasury),
            creatorQuote: creator.balance,
            dead: IERC20(L.token).balanceOf(ArgusConstants.DEAD),
            splitQuote: IERC20(ArgusUnits.USDC).balanceOf(L.splitter),
            splitToken: IERC20(L.token).balanceOf(L.splitter),
            accQuote: sp.accountedQuote6(),
            accToken: sp.accountedToken18()
        });
    }


    /// @notice 🔴 F-6. NO DEPTH MEANS NO SWAP, NOT AN UNCAPPED ONE.
    ///
    /// @dev The cap's denominator is the pool's in-range liquidity. With none,
    ///      the previous code returned "not capped, full size" and swapped an
    ///      amount nothing bounded - so "the manipulation bound is
    ///      SWAP_CAP_PPM and nothing else" had an unstated precondition.
    ///
    ///      🔴 IT USES THE AUDIT'S `test_G2` STATE, NOT ITS `test_G1` STATE, AND
    ///      THE DIFFERENCE IS WHETHER ANYTHING IS OBSERVABLE. Running the price
    ///      to `MIN_TICK` reaches zero in-range liquidity, but there the token
    ///      leg's quote value truncates to zero, so `amountIn` comes out 0 with
    ///      or without the cap and the uncapped branch does nothing either way -
    ///      which is exactly what the audit reported, and why the first version
    ///      of this test PASSED under mutant `MR7` with F-6 restored. This parks
    ///      the price BELOW the single-sided range with the pool still alive and
    ///      uses a burn-heavy allocation, so the crank BUYS with a real quote
    ///      leg and `amountIn` is non-zero. Now the branch is reachable.
    ///
    ///      What it asserts, beyond "no unbounded swap": that the crank still
    ///      PAYS OUT. Once F-1 is fixed a failed netting processes nothing, so
    ///      an unbounded swap here is not merely unbounded - it fails, and
    ///      attempting it turns every crank in this pool state into a permanent
    ///      no-op. Refusing it up front is what keeps the fee stream alive.
    function test_R5_zeroInRangeLiquidityRefusesTheSwapRatherThanUncappingIt() public {
        // burn-heavy => wToken is the whole weight => the crank BUYS.
        Launched memory L = _launchWith(500, [uint16(0), 10_000, 0, 0], true);
        {
            bool z = _buyIsZeroForOne(L);
            HookedSwapper s = _newSwapper(L, 400_000_000, 0);
            s.swap(_key(L), z, -int256(300_000_000), _limit(z));

            // Park the price BELOW the range, with the range still above it.
            uint256 bal = IERC20(L.token).balanceOf(address(s));
            deal(L.token, address(s), bal * 20);
            uint160 stop = TickMath.getSqrtRatioAtTick(L.tickStart - 400);
            try s.swap(_key(L), !z, -int256(bal * 20), stop) {} catch {}
        }

        uint128 liq = SV.getLiquidity(_poolId(L));
        emit log_named_uint("in-range liquidity", liq);
        // 🔴 ASSERTED, NOT SKIPPED. This read `if (liq != 0) return;` - a
        // silent pass on any run that failed to reach the state the test
        // exists to examine, which is an instrument that reports success for
        // not having measured anything. If the state stops being reachable
        // this must go RED and be re-derived, not go green.
        assertEq(liq, 0, "the zero-in-range-liquidity state was not reached, so nothing below was tested");

        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        fundUsdc6(L.splitter, 500_000_000); // a real quote leg to spend
        vm.roll(block.number + 8);

        // Packed into storage for the 0.8.24 stack limit - `via_ir` is off
        // repo-wide and this test now watches eight balances rather than one.
        _snapR5(L, sp);
        assertGt(r5.splitQuote, 0, "CONTROL: there is no pot here, so no misallocation could show");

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
        assertFalse(
            attemptedAndFailed,
            "the crank ATTEMPTED an unbounded swap the cap could not size"
        );
        assertEq(sp.swapBudgetRemainingPpm(), 5_000, "budget spent on a swap that must not run");

        // 🔴🔴 THE ASSERTION THIS TEST WAS MISSING, AND THE DEFECT IT CLOSES.
        //
        // It used to end at `assertGt(q + t, 0, "...the fee stream is frozen
        // here")` - i.e. it required the crank to distribute SOMETHING and
        // never once asked WHO GOT IT. On the contract that shipped, this
        // state distributed the ENTIRE pot un-netted: `_capPlan` returned
        // `(true, 0)` BEFORE the arrival-scaling every other capped path
        // performs, so the treasury took its full 10% in kind, the burn bucket
        // took its full share of a pot that had never been converted, and THE
        // CREATOR - payable only in the currency the netting was supposed to
        // produce - WAS PAID ZERO. `assertGt(q + t, 0)` passed on all of it.
        //
        // The rule is F-1's and it is the same one the failed-netting path
        // already obeys: nothing is taken from a distribution that did not
        // complete. So the correct outcome here is that NOTHING MOVES AT ALL,
        // and that is now asserted on every balance rather than inferred from
        // one sum.
        assertEq(q, 0, "the crank processed a quote leg it could not net");
        assertEq(t, 0, "the crank processed a token leg it could not net");
        _assertNothingMoved(L, sp);
    }

    /// @notice 🔴 F-8. THE LOCKER'S REPORTED RESIDUE IS NOT A RECEIPT.
    ///
    /// @dev C-2 is the repo's standing rule - a delta is an instruction, only a
    ///      balance is a receipt - and `_deliverPrincipal` was parking the
    ///      locker's RETURNED residue. The audit could not reach it, so it is
    ///      reached here by installing a locker that TAKES the principal and
    ///      then reports it returned `type(uint128).max` of both legs. If the
    ///      splitter believed the report it would park - and account for - money
    ///      it no longer holds, and `accounted > balance` underflows
    ///      `distribute()`'s first line and freezes the fee stream permanently
    ///      with no owner to unstick it.
    ///
    ///      🔴 INSTALLED BY REPOINTING THE `locker` SLOT, NOT WITH `vm.mockCall`.
    ///      The first version of this test mocked `addLiquidity` to return the
    ///      inflated residue - but a mock REPLACES the call, so nothing was ever
    ///      consumed, parking the whole offer was the CORRECT answer, and the
    ///      test passed under mutant `MR8` with the defect restored. A mock that
    ///      cannot express the hostile behaviour is not a hostile locker. The
    ///      slot is located by scanning rather than assumed, and the scan is
    ///      asserted to have found it.
    function test_R6_aLockerThatOverReportsItsResidueCannotBreakSolvency() public {
        Launched memory L = _launchWith(500, [uint16(0), 0, 0, 10_000], true);
        _trade(L);
        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));

        LyingLocker liar = new LyingLocker(L.token);
        uint256 slot = type(uint256).max;
        for (uint256 i; i < 24; ++i) {
            if (address(uint160(uint256(vm.load(L.splitter, bytes32(i))))) == L.locker) {
                slot = i;
                break;
            }
        }
        assertTrue(slot != type(uint256).max, "could not locate the splitter's locker slot");
        vm.store(L.splitter, bytes32(slot), bytes32(uint256(uint160(address(liar)))));
        assertEq(sp.locker(), address(liar), "CONTROL: the locker was not repointed");

        sp.distribute();

        // SOLVENT ON BOTH LEGS. This is the assertion that fails when the
        // reported residue is trusted: the liar took the principal and claimed
        // it gave it back, so believing it parks money that is gone.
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

        // CONTROL: the liar really did take something, or nothing was at risk.
        assertGt(
            IERC20(ArgusUnits.USDC).balanceOf(address(liar))
                + IERC20(L.token).balanceOf(address(liar)),
            0,
            "CONTROL: the lying locker took nothing, so its lie cost nothing"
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
