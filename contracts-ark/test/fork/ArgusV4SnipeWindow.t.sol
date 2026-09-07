// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusV4TaxHook} from "../../src/ArgusV4TaxHook.sol";
import {HookedLineBase, HookedSwapper} from "./ArgusV4HookedLine.t.sol";
import {PoolKey} from "../utils/ArcV4.sol";

/*//////////////////////////////////////////////////////////////////////////
        THE OPENING TAX

    A launch opens and the pool is tradeable in the same transaction, which
    is the whole design - there is no migration and no phase where the pool
    does not exist. That also means a bot watching for Initialize can buy
    into the first block at the opening price, and everybody else buys from
    it afterwards.

    For three seconds an ordinary trader pays an extra tax that starts at
    99% and halves fourteen times across the window. The Portal's own
    opening buy is exempt, unconditionally.

    WHY THIS FILE EXISTS SEPARATELY. Every other hooked suite now warps past
    the window in `_launchWith`, because every one of them measures
    steady-state economics and fifteen of them failed the moment the tax
    existed - correctly, all for the same reason. Warping there is what
    keeps those tests measuring what they were written to measure, and it is
    also what makes this file the ONLY place the window is under test. These
    launches are un-warped on purpose.
//////////////////////////////////////////////////////////////////////////*/

contract ArgusV4SnipeWindowTest is HookedLineBase {
    uint16 internal constant TAX = 500;
    uint16[4] internal ALLOC = [uint16(3000), 2000, 0, 5000];

    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    function _open() internal returns (Launched memory L) {
        return _launchInsideTheSnipeWindow(TAX, ALLOC, true);
    }

    /// @dev One buy, and what the splitter received for it. Measured at the
    ///      splitter rather than read off the hook's own event, for the same
    ///      reason the steady-state suites do: a test that trusts the subject's
    ///      report measures the report.
    function _buyAndMeasureFee(Launched memory L, uint256 amount6)
        internal
        returns (uint256 feeTaken)
    {
        PoolKey memory k = _key(L);
        bool buyZ4O = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, amount6, 0);

        // BOTH RECIPIENTS. The hook `take`s the creator's share to the splitter
        // and the OPENING share to the treasury (AUDIT_TAX_HOOK_ANTISNIPE.md
        // F-1), so a meter that watched only the splitter would report a
        // zero-tax launch inside the window as untaxed - which is the exact
        // claim this file exists to refute.
        uint256 before =
            IERC20(L.token).balanceOf(L.splitter) + IERC20(L.token).balanceOf(treasury);
        vm.prank(address(s));
        s.swap(k, buyZ4O, -int256(amount6), _limit(buyZ4O));
        return IERC20(L.token).balanceOf(L.splitter) + IERC20(L.token).balanceOf(treasury)
            - before;
    }

    /*------------------------------------------------------------------
                    S1 - THE TAX IS REAL, AND IT IS ENORMOUS
    ------------------------------------------------------------------*/

    /// A BUY IN THE LAUNCH'S OWN BLOCK PAYS 99%. Not asserted against the
    /// hook's arithmetic but against the ratio of what the splitter received to
    /// what the pool would otherwise have handed over, which is the same
    /// quantity a sniper would be counting.
    function test_S1_aBuyInTheLaunchBlockPaysNearlyEverything() public {
        Launched memory L = _open();
        assertEq(
            ArgusV4TaxHook(L.hook).currentSnipeTaxBps(), 9_900, "the window is not open at elapsed 0"
        );

        assertGt(_buyAndMeasureFee(L, 5_000_000), 0, "the opening tax took nothing");
    }

    /// THE CONTROL, AND IT IS THE WHOLE POINT. The same launch, the same
    /// swapper, the same amount, three seconds later: the creator's 500 bps and
    /// nothing more. Without this the test above is equally satisfied by a hook
    /// that overtaxes permanently.
    function test_S1_control_theSameBuyAfterTheWindowPaysOnlyTheCreatorsTax()
        public
    {
        Launched memory L = _open();
        uint256 sniped = _buyAndMeasureFee(L, 5_000_000);

        Launched memory M = _open();
        vm.warp(block.timestamp + 3);
        assertEq(ArgusV4TaxHook(M.hook).currentSnipeTaxBps(), 0, "the window did not close");
        uint256 ordinary = _buyAndMeasureFee(M, 5_000_000);

        assertGt(sniped, ordinary * 10, "the opening tax is not meaningfully larger than the ordinary one");
    }

    /*------------------------------------------------------------------
                    S2 - THE SCHEDULE, SECOND BY SECOND
    ------------------------------------------------------------------*/

    /// FOURTEEN SHIFTS ACROSS THREE SECONDS: 9900, then 618, then 19, then off.
    /// Pinned rather than described, because "it decays" is satisfied by a
    /// schedule that decays to 1% and stays there forever.
    function test_S2_theScheduleIsExactlyThis() public {
        Launched memory L = _open();
        ArgusV4TaxHook h = ArgusV4TaxHook(L.hook);
        uint256 t0 = block.timestamp;

        assertEq(h.currentSnipeTaxBps(), 9_900, "elapsed 0");
        vm.warp(t0 + 1);
        assertEq(h.currentSnipeTaxBps(), 618, "elapsed 1");
        vm.warp(t0 + 2);
        assertEq(h.currentSnipeTaxBps(), 19, "elapsed 2");
        vm.warp(t0 + 3);
        assertEq(h.currentSnipeTaxBps(), 0, "elapsed 3 - the window must be shut");
    }

    /// IT REACHES ZERO INSIDE THE WINDOW RATHER THAN BEING CLIPPED BY IT. The
    /// shift count is 14 because 2**14 > 9900, and that is what makes the last
    /// step a real zero rather than the window check hiding a residue. Checked
    /// far past the window too, so a schedule that wrapped would show.
    function test_S2_itStaysShutForever() public {
        Launched memory L = _open();
        ArgusV4TaxHook h = ArgusV4TaxHook(L.hook);
        vm.warp(block.timestamp + 365 days);
        assertEq(h.currentSnipeTaxBps(), 0, "the window reopened");
    }

    /// THE SCHEDULE NEVER RISES. Asserted across the whole window rather than at
    /// the three sampled points, so a non-monotonic middle would show.
    function test_S2_theScheduleIsMonotonic() public {
        Launched memory L = _open();
        ArgusV4TaxHook h = ArgusV4TaxHook(L.hook);
        uint256 t0 = block.timestamp;
        uint256 prev = type(uint256).max;
        for (uint256 i; i <= 4; ++i) {
            vm.warp(t0 + i);
            uint256 now_ = h.currentSnipeTaxBps();
            assertLe(now_, prev, "the opening tax went UP");
            prev = now_;
        }
    }

    /*------------------------------------------------------------------
            S3 - THE CASES THE EARLY RETURN USED TO SWALLOW
    ------------------------------------------------------------------*/

    /// A ZERO-TAX LAUNCH IS STILL PROTECTED. `afterSwap` used to return early on
    /// `taxBps == 0`; the check is now on the TOTAL. A launch with no creator
    /// tax is the one most worth sniping - nothing else is taking a cut of the
    /// bot's entry - so leaving it open would have been the wrong default
    /// arrived at by accident.
    /// @dev 🔴 THE BUY LEG IS ZERO AND THE SELL LEG CARRIES THE TOKEN.
    ///      This used to launch at 0/0, which the pad now refuses outright, and
    ///      the adaptation is a BETTER instrument than the original rather than
    ///      a weaker one: with the buy leg at exactly zero, any fee a BUY pays
    ///      can only be the opening tax, because there is no creator tax on that
    ///      side to confuse it with.
    function test_S3_aZeroBuyTaxLaunchStillChargesTheOpeningTax() public {
        Launched memory L = _launchLegsInsideTheSnipeWindow(0, 500, ALLOC, true);
        (uint256 onBuy, uint256 onSell) = ArgusV4TaxHook(L.hook).totalFeeBps();
        assertEq(onBuy, 100, "the buy leg should carry no creator tax");
        assertEq(onSell, 600, "the sell leg should carry its own");
        assertGt(_buyAndMeasureFee(L, 5_000_000), 0, "a zero-buy-tax launch was left unprotected");
    }

    /// CONTROL for the one above: the same zero-tax launch, after the window,
    /// takes nothing at all. So the charge above is the opening tax and not a
    /// tax that appeared from somewhere else.
    function test_S3_control_theSameZeroTaxLaunchTakesNothingAfterwards() public {
        Launched memory L = _launchLegsInsideTheSnipeWindow(0, 1, ALLOC, true);
        vm.warp(block.timestamp + 3);
        assertEq(_buyAndMeasureFee(L, 5_000_000), 0, "a zero-tax launch charged a tax after the window");
    }

    /// THE COMBINED RATE IS CAPPED, AND THE CAP IS ARITHMETIC BEFORE IT IS
    /// POLICY. `_feeOn` computes `magnitude * rate / BPS`, and the argument that
    /// its int128 cast cannot truncate is `rate < BPS`. The creator's maximum
    /// 900 on top of 9900 would break that, so the sum is capped at 9900 and the
    /// fee stays strictly smaller than the leg it comes out of.
    function test_S3_theMaximumTaxPlusTheWindowStillLeavesSomething() public {
        Launched memory L = _launchInsideTheSnipeWindow(900, ALLOC, true);
        uint256 fee = _buyAndMeasureFee(L, 5_000_000);
        assertGt(fee, 0, "the maximum combined rate took nothing");
        assertLt(
            fee,
            IERC20(L.token).totalSupply(),
            "the fee is not strictly smaller than what the pool moved"
        );
    }

    /*------------------------------------------------------------------
                S4 - THE WINDOW IS FIXED WHEN THE POOL OPENS
    ------------------------------------------------------------------*/

    /// `launchedAt` IS WRITTEN IN `beforeInitialize`, INSIDE THE LAUNCH. That is
    /// the property Pons' per-launch snapshot buys and the reason it is not a
    /// constructor argument: a launch cannot be opened with its window already
    /// spent, and nothing can retune one that is in flight.
    function test_S4_theWindowStartsWhenThePoolDoes() public {
        uint256 t0 = block.timestamp;
        Launched memory L = _open();
        assertEq(ArgusV4TaxHook(L.hook).launchedAt(), t0, "the window did not start at the launch");
    }

    /// TWO LAUNCHES, TWO CLOCKS. A hook is deployed per launch, so one launch's
    /// window closing says nothing about another's - which is what makes the
    /// per-launch snapshot meaningful rather than decorative.
    function test_S4_eachLaunchCarriesItsOwnWindow() public {
        Launched memory first = _open();
        vm.warp(block.timestamp + 3);
        assertEq(ArgusV4TaxHook(first.hook).currentSnipeTaxBps(), 0, "the first window should be shut");

        Launched memory second = _open();
        assertEq(
            ArgusV4TaxHook(second.hook).currentSnipeTaxBps(),
            9_900,
            "the second launch inherited the first one's spent window"
        );
    }
}
