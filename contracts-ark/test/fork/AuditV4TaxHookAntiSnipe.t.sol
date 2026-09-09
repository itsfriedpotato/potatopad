// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {ArgusV4RewardTracker} from "../../src/ArgusV4RewardTracker.sol";
import {ArgusV4HookedSplitter} from "../../src/ArgusV4HookedSplitter.sol";
import {ArgusV4TaxHook, V4SwapParams} from "../../src/ArgusV4TaxHook.sol";
import {V4PoolKey} from "../../src/ArgusV4FeeLocker.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {HookedLineBase, HookedSwapper} from "./ArgusV4HookedLine.t.sol";
import {ArcV4, PoolKey} from "../utils/ArcV4.sol";

/*//////////////////////////////////////////////////////////////////////////
        AN ADVERSARIAL RE-AUDIT OF THE OPENING TAX

    `ArgusV4SnipeWindow.t.sol` establishes that the window exists, that the
    schedule is 9900/618/19/off, and that the Portal is exempt. This file
    asks a different question: whether a sniper who PAYS the opening tax can
    get it back, whether the exemption can be borrowed, whether the one-shot
    bind is really one-shot, and whether the splitter's own crank survives a
    99% rate.

    Every measurement carries a control, because a refusal is equally
    satisfied by a double that is merely broken.
//////////////////////////////////////////////////////////////////////////*/

contract AuditV4TaxHookAntiSnipeTest is HookedLineBase {
    /// @dev 5 USDC. Large enough that 1% of the output is far above dust at
    ///      this launch's opening FDV, small enough not to walk the price.
    uint256 internal constant SPEND6 = 5_000_000;

    /// @dev Everything to the dividend bucket. LEGAL: the Portal's only
    ///      allocation check is that the four sum to BPS.
    uint16[4] internal ALL_DIVIDEND = [uint16(0), 0, 10_000, 0];

    /// @dev Everything burned - the same shape with an UNRECOVERABLE bucket,
    ///      which is what makes the recovery measurement mean something.
    uint16[4] internal ALL_BURN = [uint16(0), 10_000, 0, 0];

    /// @dev Everything to the creator, who is paid in QUOTE.
    uint16[4] internal ALL_CREATOR = [uint16(10_000), 0, 0, 0];

    /// @dev The line's own default, for tests that are not about allocation.
    uint16[4] internal ALLOC = [uint16(3000), 2000, 0, 5000];

    function setUp() public {
        _fork();
    }

    /*------------------------------------------------------------------
                    HELPERS
    ------------------------------------------------------------------*/

    /// @dev One exact-input buy by a fresh swapper. Returns the swapper and
    ///      what it was left holding after the hook took its cut.
    function _snipe(Launched memory L, uint256 spend6)
        internal
        returns (HookedSwapper s, uint256 kept)
    {
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        s = _newSwapper(L, spend6, 0);
        vm.prank(address(s));
        s.swap(k, z, -int256(spend6), _limit(z));
        kept = IERC20(L.token).balanceOf(address(s));
    }

    /// @dev The whole unspecified leg the pool paid out, which is what the
    ///      sniper is really buying: what they kept plus what the hook took.
    ///      THREE TERMS SINCE F-1 WAS CLOSED. The hook now `take`s twice, the
    ///      creator's share to the splitter and the opening share to the
    ///      treasury, so a two-term version of this would under-report the leg by
    ///      the whole opening tax and every ratio below would be wrong in the
    ///      direction that flatters the fix.
    function _grossOut(Launched memory L, HookedSwapper s) internal view returns (uint256) {
        return IERC20(L.token).balanceOf(address(s)) + IERC20(L.token).balanceOf(L.splitter)
            + IERC20(L.token).balanceOf(treasury);
    }

    /// @dev What the opening tax paid the treasury on this launch.
    function _toTreasury(Launched memory L) internal view returns (uint256) {
        return IERC20(L.token).balanceOf(treasury);
    }

    function _tracker(Launched memory L) internal view returns (ArgusV4RewardTracker) {
        return ArgusV4RewardTracker(payable(ArgusV4LaunchToken(L.token).rewardTracker()));
    }

    function _v4key(Launched memory L) internal pure returns (V4PoolKey memory) {
        PoolKey memory k = _key(L);
        return V4PoolKey({
            currency0: k.currency0,
            currency1: k.currency1,
            fee: k.fee,
            tickSpacing: k.tickSpacing,
            hooks: k.hooks
        });
    }

    /*==================================================================
        A - F-1, AND THE PROOF THAT IT IS SHUT

        THE DEFECT. The hook used to `take` the opening tax to the SPLITTER,
        which divides what it holds between four buckets. Two of those pay
        out in the launched token: burn, and an IN_KIND dividend. Burn is
        gone forever. The dividend is paid pro rata to whoever holds shares
        AT THE MOMENT OF THE DEPOSIT, and `distribute()` is permissionless -
        so the person who PAID the opening tax chose when it was divided,
        and by waiting until they dominated the float they got it back.

        Measured before the fix: 8,989 bps returned on an all-dividend
        IN_KIND launch, 2,696 bps at the line's default allocation, and
        RewardMode.QUOTE handing back MORE quote than the sniped buy spent.

        THE MECHANISM, which is what a later round can check and what a bare
        decision cannot: ROUTING THE OPENING TAX BACK INTO THE LAUNCH IS
        REFUNDABLE TO THE PAYER WHENEVER ANY BUCKET PAYS TOKEN HOLDERS,
        BECAUSE A SNIPER IS A TOKEN HOLDER. Pons routes its snipe tax back
        into the launch safely because Pons has no holder-dividend bucket -
        protocol, buyback and creator, none of them claimable by a sniper.
        Ours has `dividendBps`. The citation was sound; the analogy was not.

        THE FIX. The opening share now goes to the treasury, which has no
        buckets, no claimants and no crank.

        🔴 THE TWO CONTROLS BELOW ARE THE LOAD-BEARING PART OF THIS FILE and
        they are named here so they are not deleted as redundant. They are
        what turn "snipers could probably recover this" into a measurement,
        and they are the first thing that would go quiet if a later change
        reopened the hole:

          - `test_A4_control_theSameSequenceWithTheTaxBurned`, 0 bps. Rules
            out "the tax was never taken in the first place".
          - `test_A1_...` cranked IMMEDIATELY, 917 bps rather than 8,989.
            Isolates the mechanism as the payer's freedom to choose the
            block, since cranked at once they are diluted by the treasury's
            own in-kind cut, which is ten times their holding.

        Each test carries the number it used to produce, so a regression is
        legible rather than merely red.
    ==================================================================*/

    /// A1. The sniper buys inside the window, pays 99%, cranks the splitter and
    /// claims, all in one transaction, and gets NOTHING back. The splitter never
    /// saw the money.
    function test_A1_theOpeningTaxNoLongerReachesTheDividendBucket()
        public
    {
        _setMode(RewardMode.IN_KIND, 0);
        Launched memory L = _launchLegsInsideTheSnipeWindow(0, 1, ALL_DIVIDEND, true);
        assertEq(ArgusV4TaxHook(L.hook).currentSnipeTaxBps(), 9_900, "the window is not open");

        (HookedSwapper s, uint256 kept) = _snipe(L, SPEND6);
        uint256 gross = _grossOut(L, s);
        assertGt(gross, 0, "the pool paid nothing out");
        assertLt(kept, gross / 50, "the opening tax was not actually charged");

        // Both of these are the sniper's to call, in the same block.
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();

        ArgusV4RewardTracker tr = _tracker(L);
        emit log_named_address("tracker", address(tr));
        emit log_named_address("payoutAsset", tr.payoutAsset());
        emit log_named_uint("tracker token balance", IERC20(L.token).balanceOf(address(tr)));
        emit log_named_uint("totalShares", tr.totalShares());
        emit log_named_uint("shareOf(sniper)", tr.shareOf(address(s)));
        emit log_named_uint("isExcluded(sniper)", tr.isExcluded(address(s)) ? 1 : 0);
        emit log_named_uint("heldPayout", tr.heldPayout());
        emit log_named_uint("withdrawableOf(sniper)", tr.withdrawableOf(address(s)));

        vm.prank(address(s));
        try tr.claim() {} catch {}

        uint256 recovered = IERC20(L.token).balanceOf(address(s));
        emit log_named_uint("gross leg the pool paid", gross);
        emit log_named_uint("kept after the 99% tax", kept);
        emit log_named_uint("held after crank + claim", recovered);
        emit log_named_uint("recovered, bps of gross", (recovered * 10_000) / gross);

        // CLOSED. The opening tax went to the treasury, which has no buckets,
        // no claimants and no crank, so `distribute()` had nothing of it to
        // divide and the sniper is left with the 1% the pool paid them.
        //
        // Before the fix this measured 917 bps.
        uint256 bps = (recovered * 10_000) / gross;
        emit log_named_uint("treasury received", _toTreasury(L));
        assertEq(recovered, kept, "the crank returned something to the sniper");
        assertLt(bps, 150, "the sniper recovered more than the leg they kept");
        assertEq(
            IERC20(L.token).balanceOf(L.splitter), 0, "a zero-tax launch fed the splitter"
        );
        assertGt(_toTreasury(L), 0, "the treasury did not receive the opening tax");
    }

    /// A1, CONTROL 1 - THE DENOMINATOR. The identical launch and buy with the
    /// window already shut. Without this, A1 is equally satisfied by a pool
    /// that simply paid less out.
    function test_A1_control_theSameBuyWithTheWindowShut() public {
        _setMode(RewardMode.IN_KIND, 0);
        Launched memory L = _launchLegsInsideTheSnipeWindow(0, 1, ALL_DIVIDEND, true);
        vm.warp(block.timestamp + SNIPE_WINDOW_SECONDS);
        assertEq(ArgusV4TaxHook(L.hook).currentSnipeTaxBps(), 0, "the window did not close");

        (HookedSwapper s, uint256 kept) = _snipe(L, SPEND6);
        assertEq(kept, _grossOut(L, s), "a zero-tax launch outside the window must take nothing");
    }

    /// A1, CONTROL 2 - THE DISARMED BUCKET, and this is the control that makes
    /// the measurement mean something. Same window, same 99%, same crank, with
    /// the allocation pointed at BURN. If A1's number came from the tax never
    /// having been taken, this would come back high too.
    function test_A1_control_theSameSnipeWithAnUnrecoverableBucket() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchLegsInsideTheSnipeWindow(0, 1, ALL_BURN, true);
        assertEq(ArgusV4TaxHook(L.hook).currentSnipeTaxBps(), 9_900, "the window is not open");

        (HookedSwapper s, uint256 kept) = _snipe(L, SPEND6);
        uint256 gross = _grossOut(L, s);
        assertLt(kept, gross / 50, "the opening tax was not actually charged");

        ArgusV4HookedSplitter(payable(L.splitter)).distribute();

        uint256 recovered = IERC20(L.token).balanceOf(address(s));
        emit log_named_uint("burn bucket: recovered, bps of gross", (recovered * 10_000) / gross);
        assertLt(
            (recovered * 10_000) / gross,
            500,
            "a burned opening tax must not come back to the payer"
        );
    }

    /// A2. THE CREATOR CANNOT SNIPE THEIR OWN LAUNCH BACK EITHER, and this shape
    /// is worth its own test because the creator is the one party who can choose
    /// the allocation to suit themselves. `creatorBps = 10000` is legal.
    ///
    /// Before the fix this returned the creator their money (4,367,370 units of
    /// quote against a 5,000,000 spend) though never their position, because the
    /// splitter had to sell the token pot to pay a quote bucket. Now the splitter
    /// never receives the opening tax at all, so the whole of it stops at the
    /// treasury and the creator's own bucket has nothing to pay out of.
    function test_A2_theCreatorCannotSnipeTheirOwnLaunchBack() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchLegsInsideTheSnipeWindow(0, 1, ALL_CREATOR, true);

        (HookedSwapper s, uint256 kept) = _snipe(L, SPEND6);
        uint256 gross = _grossOut(L, s);
        assertLt(kept, gross / 50, "the opening tax was not actually charged");

        ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        // 🔴 THROUGH {claim}, AND WITHOUT THAT THIS TEST HAD STOPPED PROBING.
        // The old reading was a balance delta after a push. Under claim-only the
        // creator's balance never moves on ANY path, so `assertEq(gained, 0)`
        // below became true by construction - it would have passed against a
        // splitter that credited the creator the entire opening tax. Going
        // through the accrual makes the zero a measurement again.
        uint256 gained = _creatorClaimed6(L.splitter);

        emit log_named_uint("creator quote returned (6dp)", gained);
        emit log_named_uint("treasury received (token)", _toTreasury(L));

        assertEq(IERC20(L.token).balanceOf(address(s)), kept, "the sniper's position grew");
        assertEq(gained, 0, "the creator bucket still returns the opening tax as cash");
        assertEq(IERC20(L.token).balanceOf(L.splitter), 0, "the splitter received the opening tax");
        assertGt(_toTreasury(L), 0, "the treasury did not receive the opening tax");
    }

    /// A2, CONTROL. The creator bucket is not simply broken: at `taxBps = 900`
    /// outside the window it pays the creator in quote exactly as it always did.
    /// Without this, A2's zero is equally satisfied by a splitter that has
    /// stopped paying creators at all.
    function test_A2_control_theCreatorBucketStillPaysTheCreatorsTax() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchInsideTheSnipeWindow(900, ALL_CREATOR, true);
        vm.warp(block.timestamp + SNIPE_WINDOW_SECONDS);

        _snipe(L, SPEND6);
        assertEq(_toTreasury(L), 0, "the treasury took a cut outside the window");
        assertGt(IERC20(L.token).balanceOf(L.splitter), 0, "the creator's tax did not arrive");

        ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        uint256 gained = _creatorClaimed6(L.splitter);

        emit log_named_uint("creator quote from the 900 bps tax (6dp)", gained);
        assertGt(gained, 0, "the creator bucket pays nothing even in steady state");
    }

    /// A4. THE ONE THAT ACTUALLY BITES. The opening tax is not destroyed, it is
    /// BANKED in the splitter, and `distribute()` is permissionless - so the
    /// payer chooses WHEN it is divided. A sniper who waits for the window to
    /// shut, buys the position they wanted anyway at the ordinary rate, and
    /// only THEN cranks, is the dominant claimant of the dividend they
    /// themselves funded.
    ///
    /// Same launch, same opening buy, same 99% as A1. The ONLY difference is
    /// the order of two calls the sniper already controls.
    function test_A4_crankingLastNoLongerRecoversTheOpeningTax() public {
        _setMode(RewardMode.IN_KIND, 0);
        Launched memory L = _launchLegsInsideTheSnipeWindow(0, 1, ALL_DIVIDEND, true);

        // The snipe, at elapsed 0, at 99%.
        (HookedSwapper s, uint256 kept) = _snipe(L, SPEND6);
        uint256 gross = _grossOut(L, s);
        uint256 taxPaid = gross - kept;
        assertLt(kept, gross / 50, "the opening tax was not actually charged");

        // The window shuts. NOTHING has been cranked, so the tax is still sat
        // in the splitter waiting to be divided.
        vm.warp(block.timestamp + SNIPE_WINDOW_SECONDS);
        assertEq(ArgusV4TaxHook(L.hook).currentSnipeTaxBps(), 0, "the window did not close");

        // The position they were buying anyway, at the ordinary rate.
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        fundUsdc6(address(s), 100 * SPEND6);
        vm.prank(address(s));
        s.swap(k, z, -int256(100 * SPEND6), _limit(z));

        uint256 beforeCrank = IERC20(L.token).balanceOf(address(s));
        emit log_named_uint("splitter token before crank", IERC20(L.token).balanceOf(L.splitter));
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();

        ArgusV4RewardTracker tr = _tracker(L);
        emit log_named_uint("tracker token balance", IERC20(L.token).balanceOf(address(tr)));
        emit log_named_uint("totalShares", tr.totalShares());
        emit log_named_uint("shareOf(sniper)", tr.shareOf(address(s)));
        emit log_named_uint("heldPayout", tr.heldPayout());
        emit log_named_uint("withdrawableOf(sniper)", tr.withdrawableOf(address(s)));

        vm.prank(address(s));
        try tr.claim() {} catch {}
        uint256 refund = IERC20(L.token).balanceOf(address(s)) - beforeCrank;

        emit log_named_uint("opening tax paid", taxPaid);
        emit log_named_uint("refunded by the dividend bucket", refund);
        emit log_named_uint("recovered, bps of the tax paid", (refund * 10_000) / taxPaid);

        // CLOSED. Before the fix this measured 8,989 bps.
        emit log_named_uint("treasury received", _toTreasury(L));
        assertLt(
            (refund * 10_000) / taxPaid,
            100,
            "cranking last still returns the opening tax"
        );
        assertGt(_toTreasury(L), 0, "the treasury did not receive the opening tax");
    }

    /// A4, CONTROL. The identical sequence with the DIVIDEND bucket replaced by
    /// BURN. Everything else is the same - same snipe, same wait, same large
    /// buy, same crank - so if A4's refund came from anywhere other than the
    /// dividend bucket it would show up here too.
    function test_A4_control_theSameSequenceWithTheTaxBurned() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchLegsInsideTheSnipeWindow(0, 1, ALL_BURN, true);

        (HookedSwapper s, uint256 kept) = _snipe(L, SPEND6);
        uint256 taxPaid = _grossOut(L, s) - kept;

        vm.warp(block.timestamp + SNIPE_WINDOW_SECONDS);

        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        fundUsdc6(address(s), 100 * SPEND6);
        vm.prank(address(s));
        s.swap(k, z, -int256(100 * SPEND6), _limit(z));

        uint256 beforeCrank = IERC20(L.token).balanceOf(address(s));
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        uint256 refund = IERC20(L.token).balanceOf(address(s)) - beforeCrank;

        emit log_named_uint("burn control: recovered, bps of the tax paid", (refund * 10_000) / taxPaid);
        assertLt((refund * 10_000) / taxPaid, 500, "a burned tax came back");
    }

    /// @dev A4's sequence, factored out so the three allocation shapes below
    ///      differ in NOTHING but the launch config: snipe at elapsed 0, let the
    ///      window shut, buy the position at the ordinary rate, crank last.
    ///      Returns the tax paid and the token the crank handed back.
    function _crankLast(Launched memory L)
        internal
        returns (HookedSwapper s, uint256 taxPaid, uint256 refundToken)
    {
        uint256 kept;
        (s, kept) = _snipe(L, SPEND6);
        taxPaid = _grossOut(L, s) - kept;

        vm.warp(block.timestamp + SNIPE_WINDOW_SECONDS);

        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        fundUsdc6(address(s), 100 * SPEND6);
        vm.prank(address(s));
        s.swap(k, z, -int256(100 * SPEND6), _limit(z));

        uint256 beforeCrank = IERC20(L.token).balanceOf(address(s));
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();

        address tr = ArgusV4LaunchToken(L.token).rewardTracker();
        if (tr != address(0)) {
            vm.prank(address(s));
            try ArgusV4RewardTracker(payable(tr)).claim() {} catch {}
        }
        refundToken = IERC20(L.token).balanceOf(address(s)) - beforeCrank;
    }

    /// A5. THE SAME TIMING ATTACK UNDER A `QUOTE` TRACKER. The mechanism is
    /// about SHARES, not about payout currency, so the sniper is still the
    /// dominant claimant. What changes is that the splitter must sell the token
    /// pot to pay a quote-denominated bucket, so the refund arrives as CASH and
    /// the sniper eats the slippage of dumping their own tax back into the pool.
    ///
    /// Measured rather than asserted, because "QUOTE mode does not have this
    /// shape" was the obvious thing to say and it is not true.
    function test_A5_theSameAttackUnderAQuoteTrackerReturnsCash() public {
        _setMode(RewardMode.QUOTE, 0);
        Launched memory L = _launchLegsInsideTheSnipeWindow(0, 1, ALL_DIVIDEND, true);

        uint256 quoteBefore;
        HookedSwapper s;
        uint256 taxPaid;
        {
            uint256 kept;
            (s, kept) = _snipe(L, SPEND6);
            taxPaid = _grossOut(L, s) - kept;
            vm.warp(block.timestamp + SNIPE_WINDOW_SECONDS);

            PoolKey memory k = _key(L);
            bool z = _buyIsZeroForOne(L);
            fundUsdc6(address(s), 100 * SPEND6);
            vm.prank(address(s));
            s.swap(k, z, -int256(100 * SPEND6), _limit(z));
            quoteBefore = IERC20(ArgusUnits.USDC).balanceOf(address(s));
        }

        ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        address tr = ArgusV4LaunchToken(L.token).rewardTracker();
        vm.prank(address(s));
        try ArgusV4RewardTracker(payable(tr)).claim() {} catch {}

        uint256 refundQuote = IERC20(ArgusUnits.USDC).balanceOf(address(s)) - quoteBefore;
        emit log_named_uint("QUOTE mode: tax paid, in token", taxPaid);
        emit log_named_uint("QUOTE mode: quote refunded (6dp)", refundQuote);
        emit log_named_uint("QUOTE mode: refund as bps of the sniped spend", (refundQuote * 10_000) / SPEND6);
    }

    /// A6. THE EXPOSURE AT A REALISTIC ALLOCATION. The line's own default
    /// dividend share is 3000 bps, not 10000. Same attack, same sequence, so
    /// the only variable is how much of the pot the dividend bucket claims.
    function test_A6_theExposureAtTheLinesTypicalDividendShare() public {
        _setMode(RewardMode.IN_KIND, 0);
        Launched memory L =
            _launchLegsInsideTheSnipeWindow(0, 1, [uint16(3000), 2000, 3000, 2000], true);

        (, uint256 taxPaid, uint256 refund) = _crankLast(L);
        emit log_named_uint("dividendBps 3000: recovered, bps of the tax paid", (refund * 10_000) / taxPaid);
        // CLOSED. Before the fix this measured 2,696 bps.
        assertLt((refund * 10_000) / taxPaid, 100, "the dividend share still returns the opening tax");
    }

    /// A3. THE SPLITTER'S OWN CRANK SURVIVES A 99% RATE. Its netting swap is
    /// `sender == splitter`, not the Portal, so inside the window it is charged
    /// 99% like anyone else - and the hook `take`s that 99% straight back to
    /// the splitter, which measures its output by BALANCE rather than by the
    /// delta. The claim is that this is exactly neutral.
    ///
    /// Measured against its own control: an identical arrival, cranked outside
    /// the window, on an identical launch.
    function test_A3_theCrankIsTaxNeutralInsideTheWindow() public {
        // A LAUNCH POOL IS SINGLE-SIDED, so there is nothing to sell token INTO
        // until somebody has bought. Both arms take the identical opening buy
        // first, which puts the identical quote into both pools - the hook's
        // cut comes out of the OUTPUT leg, so the pool state after the buy does
        // not depend on the rate - and only then is the arrival set, to the same
        // number on both, by overwriting whatever the buy left behind.
        uint256 arrival = 1e24;

        _setMode(RewardMode.NONE, 0);
        Launched memory A = _launchLegsInsideTheSnipeWindow(0, 1, ALL_CREATOR, true);
        _snipe(A, SPEND6);
        deal(A.token, A.splitter, arrival);
        assertEq(ArgusV4TaxHook(A.hook).currentSnipeTaxBps(), 9_900, "the window is not open");
        vm.recordLogs();
        (, uint256 processedIn) = ArgusV4HookedSplitter(payable(A.splitter)).distribute();
        (bool nettedIn, bool sellIn,, uint256 inside) = _readNetted(vm.getRecordedLogs(), A.splitter);
        uint256 creatorIn = _creatorClaimed6(A.splitter);

        Launched memory B = _launchLegsInsideTheSnipeWindow(0, 1, ALL_CREATOR, true);
        vm.warp(block.timestamp + SNIPE_WINDOW_SECONDS);
        _snipe(B, SPEND6);
        deal(B.token, B.splitter, arrival);
        assertEq(ArgusV4TaxHook(B.hook).currentSnipeTaxBps(), 0, "the control window is open");
        vm.recordLogs();
        (, uint256 processedOut) = ArgusV4HookedSplitter(payable(B.splitter)).distribute();
        (bool nettedOut, bool sellOut,, uint256 outside) = _readNetted(vm.getRecordedLogs(), B.splitter);
        uint256 creatorOut = _creatorClaimed6(B.splitter);

        emit log_named_uint("token processed INSIDE", processedIn);
        emit log_named_uint("token processed OUTSIDE", processedOut);
        assertGt(processedIn, 0, "the crank inside the window processed nothing");

        // 🔴 THE SIGNAL IS THE NETTING SWAP'S OWN OUTPUT, NOT THE CREATOR'S
        // PAYOUT, AND THAT IS A REBUILD RATHER THAN AN UPDATED EXPECTATION.
        //
        // This test is named for one property: the splitter's netting swap is
        // charged 99% inside the window and the hook `take`s that 99% straight
        // back, so the crank converts at the same rate either side of the
        // window. The quantity that property is ABOUT is the swap's realised
        // output - `Netted.amountOut`. It used to be read three layers
        // downstream, as the creator's balance delta, which worked only because
        // `ALL_CREATOR` makes the creator the sole claimant of the quote pot.
        //
        // Under claim-only that delta is zero on every arm, and the naive repair
        // - point the same subtraction at `claimableQuote6` - would keep the
        // test green while measuring the allocation rather than the swap. The
        // event is upstream of every bucket, so it cannot be satisfied by an
        // accounting change and it cannot be confounded by one either.
        //
        // Controls first, because two zeroes satisfy an approximate-equality
        // assertion perfectly: both arms must actually have swapped, in the
        // SELL direction, and the control arm's output must be non-zero.
        assertTrue(nettedIn, "the crank inside the window never netted");
        assertTrue(nettedOut, "the control crank never netted");
        assertTrue(sellIn && sellOut, "an arm netted in the wrong direction");
        assertGt(outside, 0, "the control crank's netting swap produced nothing");

        emit log_named_uint("netting output, crank INSIDE the window ", inside);
        emit log_named_uint("netting output, crank OUTSIDE the window", outside);
        assertApproxEqRel(inside, outside, 0.01e18, "the crank is not tax-neutral at 99%");

        // AND THE MONEY STILL ARRIVES. Separate from the property above and
        // deliberately kept: neutrality of the swap is worth nothing if the
        // proceeds never reach the bucket they were swapped for. Claimed, so
        // this is a balance delta and not a mapping read.
        emit log_named_uint("creator claimed, INSIDE ", creatorIn);
        emit log_named_uint("creator claimed, OUTSIDE", creatorOut);
        assertGt(creatorIn, 0, "the in-window crank credited the creator nothing");
        assertApproxEqRel(creatorIn, creatorOut, 0.01e18, "the creator's share is not tax-neutral");
    }

    /// A7. THE INSTRUMENT IS STILL LIVE, AND WITHOUT THIS THE ZEROES ABOVE ARE
    /// WORTHLESS. Every one of them is equally satisfied by a harness that has
    /// stopped being able to see a refund at all.
    ///
    /// Same apparatus, same crank, same claim, pointed at the CREATOR'S tax
    /// instead of the opening one: a `taxBps = 900` launch bought OUTSIDE the
    /// window, so the 900 bps reaches the splitter exactly as it always did. The
    /// dividend bucket still returns a share of it to a dominant holder, which is
    /// a pre-existing property of any tax-to-holders design and is a rebate at
    /// 900 bps rather than a defeated control at 9,900.
    ///
    /// So the harness can still detect recovery. The zeroes above are the fix,
    /// not the measurement going quiet.
    function test_A7_control_theInstrumentStillSeesARefundOfTheCreatorsTax()
        public
    {
        _setMode(RewardMode.IN_KIND, 0);
        Launched memory L = _launchInsideTheSnipeWindow(900, ALL_DIVIDEND, true);
        vm.warp(block.timestamp + SNIPE_WINDOW_SECONDS);
        assertEq(ArgusV4TaxHook(L.hook).currentSnipeTaxBps(), 0, "the window is still open");

        (HookedSwapper s, uint256 kept) = _snipe(L, SPEND6);
        uint256 taxPaid = _grossOut(L, s) - kept;
        assertGt(taxPaid, 0, "the creator's tax was not charged");
        assertEq(_toTreasury(L), 0, "the treasury took a cut outside the window");

        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        fundUsdc6(address(s), 100 * SPEND6);
        vm.prank(address(s));
        s.swap(k, z, -int256(100 * SPEND6), _limit(z));

        uint256 beforeCrank = IERC20(L.token).balanceOf(address(s));
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        // HOISTED DELIBERATELY. `_tracker(L)` makes an external call, so leaving
        // it inside the prank spends the prank on the view and calls `claim()`
        // as the test contract, which holds no shares.
        ArgusV4RewardTracker tr = _tracker(L);
        vm.prank(address(s));
        try tr.claim() {} catch {}
        uint256 refund = IERC20(L.token).balanceOf(address(s)) - beforeCrank;

        emit log_named_uint("creator tax paid", taxPaid);
        emit log_named_uint("refunded, bps of the creator tax", (refund * 10_000) / taxPaid);
        assertGt(
            (refund * 10_000) / taxPaid,
            5_000,
            "the harness can no longer see a refund even where one exists"
        );
    }

    /// A8. THE SPLITTER AS AN UNTAXED BUY PROXY, which is the path the phrase
    /// "no path by which the payer sees it again" does NOT cover and which I
    /// therefore have to measure rather than assert.
    ///
    /// The splitter has a `receive()` and its own natspec says anyone may send
    /// it the quote leg natively. `distribute()` counts that as arrival revenue.
    /// On a token-weighted allocation the crank then BUYS token with it, and
    /// that buy is `sender == splitter`, which is now exempt. Under `IN_KIND`
    /// the tokens land in the dividend bucket and a dominant holder claims them.
    ///
    /// Measured OPEN at 10,000 bps: the same donation acquired the same tokens
    /// whether the opening tax was running or not, so the window priced this
    /// path at exactly nothing. The splitter now REFUSES a netting buy while
    /// `currentSnipeTaxBps() != 0` and carries the arrivals whole.
    ///
    /// THIS WAS NOT A TAX REFUND AND NOT A REGRESSION. Before the F-1 fix the
    /// splitter's buy paid 99% and the 99% came straight back to it, so the pot
    /// was the same size and this path worked identically.
    function test_A8_donatedQuoteNoLongerBuysInsideTheWindow() public {
        uint256 donated6 = 2_000_000;

        _setMode(RewardMode.IN_KIND, 0);

        // IN the window.
        Launched memory L = _launchLegsInsideTheSnipeWindow(0, 1, ALL_DIVIDEND, true);
        assertEq(ArgusV4TaxHook(L.hook).currentSnipeTaxBps(), 9_900, "the window is not open");
        fundUsdc6(L.splitter, donated6);
        (uint256 qIn, uint256 tIn) = ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        uint256 boughtIn = IERC20(L.token).balanceOf(_trackerOf(L)) + IERC20(L.token).balanceOf(treasury);

        // OUT of it, everything else identical.
        Launched memory M = _launchLegsInsideTheSnipeWindow(0, 1, ALL_DIVIDEND, true);
        vm.warp(block.timestamp + SNIPE_WINDOW_SECONDS);
        assertEq(ArgusV4TaxHook(M.hook).currentSnipeTaxBps(), 0, "the control window is open");
        uint256 treasuryBefore = IERC20(M.token).balanceOf(treasury);
        fundUsdc6(M.splitter, donated6);
        (uint256 qOut,) = ArgusV4HookedSplitter(payable(M.splitter)).distribute();
        uint256 boughtOut =
            IERC20(M.token).balanceOf(_trackerOf(M)) + IERC20(M.token).balanceOf(treasury) - treasuryBefore;

        emit log_named_uint("IN  window: quote processed", qIn);
        emit log_named_uint("IN  window: token delivered", tIn);
        emit log_named_uint("IN  window: tokens acquired", boughtIn);
        emit log_named_uint("OUT window: quote processed", qOut);
        emit log_named_uint("OUT window: tokens acquired", boughtOut);

        // CLOSED. Before the guard both arms acquired
        // 717,817,238,572,306,171,938,894 and the ratio was 10,000 bps.
        assertEq(boughtIn, 0, "donated quote still buys inside the window");
        assertEq(qIn, 0, "the deferred crank processed quote");
        assertEq(tIn, 0, "the deferred crank processed token");

        // THE OTHER ARM IS THE CONTROL, and it is what makes this a WINDOW RULE
        // rather than a broken crank. Same donation, same allocation, same
        // everything but the clock: outside the window it still buys.
        assertGt(boughtOut, 0, "the control crank bought nothing either");
        assertEq(qOut, donated6, "the control crank did not process the donation");

        // AND NOTHING WAS LOST. The deferred arm still holds the donation, so
        // the next crank after the window is the one that spends it.
        assertEq(
            IERC20(ArgusUnits.USDC).balanceOf(L.splitter),
            donated6,
            "the deferred crank did not keep the donation"
        );
        vm.warp(block.timestamp + SNIPE_WINDOW_SECONDS);
        (uint256 qLater,) = ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        assertEq(qLater, donated6, "the carried donation never got processed");
        assertGt(
            IERC20(L.token).balanceOf(_trackerOf(L)), 0, "the carried donation reached nobody"
        );
    }

    function _trackerOf(Launched memory L) internal view returns (address) {
        return ArgusV4LaunchToken(L.token).rewardTracker();
    }

    /// A9. THE ROUND TRIP ON A8'S PATH, because "the window does not price it"
    /// and "the payer gets the tokens" are two claims and only the first is
    /// measured above.
    ///
    /// The beneficiary here is the CREATOR, and that is the realistic shape
    /// rather than a convenient one: they hold the dev buy, which is exempt, so
    /// they are the dominant tracker shareholder without having to buy in-window
    /// and hand the treasury 99% of it first. They donate quote to the splitter
    /// at `elapsed 0`, crank, and claim.
    function test_A9_theDonatedQuotePathIsDeferredNotDelivered() public {
        uint256 donated6 = 2_000_000;
        _setMode(RewardMode.IN_KIND, 0);

        bytes32 salt = _saltFor(creator, true);
        (bytes32 hookSalt,,) = _mineHook(creator, salt, 0);
        vm.deal(creator, 1_000e18);
        vm.prank(creator);
        address token = portal.launch{value: 20e18}(_params(0, ALL_DIVIDEND), _meta(), salt, hookSalt);
        Launched memory L = _readLaunch(portal, token);

        assertEq(ArgusV4TaxHook(L.hook).currentSnipeTaxBps(), 9_900, "the window is not open");
        uint256 held = IERC20(token).balanceOf(creator);
        assertGt(held, 0, "the dev buy bought nothing");

        fundUsdc6(L.splitter, donated6);
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();

        address tr = _trackerOf(L);
        vm.prank(creator);
        try ArgusV4RewardTracker(payable(tr)).claim() {} catch {}

        uint256 gained = IERC20(token).balanceOf(creator) - held;
        emit log_named_uint("quote donated (6dp)", donated6);
        emit log_named_uint("tokens delivered to the payer", gained);

        // CLOSED. This measured 706,498,509,551,800,658,857,568 tokens against
        // 7,838,191,095,793,450,026,740 for an ordinary in-window buy of the
        // same size, which is 90x, and it walked around `devBuyMaxBps` as well
        // as the tax. The creator is the realistic beneficiary because the dev
        // buy is exempt, so they are the dominant tracker shareholder without
        // first handing the treasury 99% of an in-window buy.
        assertEq(gained, 0, "the donated-quote path still delivers to its payer");

        // THE CONTROL: the same donation, the same claim, after the window. The
        // path is closed BY THE CLOCK, not by having been broken.
        vm.warp(block.timestamp + SNIPE_WINDOW_SECONDS);
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        vm.prank(creator);
        try ArgusV4RewardTracker(payable(tr)).claim() {} catch {}
        uint256 gainedAfter = IERC20(token).balanceOf(creator) - held;
        emit log_named_uint("tokens delivered once the window shuts", gainedAfter);
        assertGt(gainedAfter, 0, "the path is broken rather than deferred");
    }



    /*==================================================================
        F - THE SPLIT ITSELF
    ==================================================================*/

    /// F1. THE TWO SHARES ARE EXACT AND THEY SUM TO THE WHOLE FEE. At
    /// `taxBps = 900` inside the window the rate clamps to 9,900, so the
    /// creator's share is 900 of 9,900 and the treasury's is 9,000 of 9,900.
    /// Pinned as equalities, because "the treasury got most of it" is equally
    /// satisfied by a split that quietly shorts the creator.
    function test_F1_theSplitIsExactAndSumsToTheFee() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchInsideTheSnipeWindow(900, ALLOC, true);

        (HookedSwapper s, uint256 kept) = _snipe(L, SPEND6);
        uint256 gross = _grossOut(L, s);
        uint256 fee = gross - kept;
        uint256 toTreasury = _toTreasury(L);
        uint256 toSplitter = IERC20(L.token).balanceOf(L.splitter);

        emit log_named_uint("fee", fee);
        emit log_named_uint("to splitter", toSplitter);
        emit log_named_uint("to treasury", toTreasury);

        assertEq(fee, (gross * 9_900) / 10_000, "the capped rate is not 9900 bps of the leg");
        assertEq(toSplitter + toTreasury, fee, "the two shares do not sum to the fee");
        assertEq(toTreasury, (fee * 9_000) / 9_900, "the treasury's share is not 9000 of 9900");
        assertEq(toSplitter, fee - (fee * 9_000) / 9_900, "the splitter did not take the remainder");
    }

    /// F2. ROUNDING FAVOURS THE SPLITTER, ASSERTED AT THE BOUNDARY RATHER THAN
    /// ON AVERAGE. The treasury's share is floored and the splitter takes the
    /// remainder, so the creator's stream is never a unit short of its exact
    /// entitlement. Swept across swap sizes so that fees which do and do not
    /// divide evenly by 9,900 are both covered.
    function test_F2_roundingNeverShortsTheSplitter() public {
        _setMode(RewardMode.NONE, 0);

        for (uint256 i; i < 6; ++i) {
            Launched memory L = _launchInsideTheSnipeWindow(900, ALLOC, true);
            (HookedSwapper s, uint256 kept) = _snipe(L, 1_000_000 + i * 7_919);
            uint256 fee = _grossOut(L, s) - kept;
            uint256 toTreasury = IERC20(L.token).balanceOf(treasury);
            uint256 toSplitter = IERC20(L.token).balanceOf(L.splitter);

            assertEq(toSplitter + toTreasury, fee, "the split lost a unit");
            assertGe(toSplitter, (fee * 900) / 9_900, "rounding shorted the splitter");
            assertLe(toTreasury, (fee * 9_000) / 9_900, "rounding overpaid the treasury");

            // The treasury persists across the loop, so clear it rather than let
            // one iteration's balance leak into the next.
            deal(L.token, treasury, 0);
        }
    }

    /// F3. STEADY STATE IS UNTOUCHED, which is the other half of the fix's
    /// claim. Outside the window the treasury receives NOTHING and the whole
    /// creator tax reaches the splitter, exactly as before the opening tax
    /// existed.
    function test_F3_outsideTheWindowTheTreasuryTakesNothing() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchInsideTheSnipeWindow(900, ALLOC, true);
        vm.warp(block.timestamp + SNIPE_WINDOW_SECONDS);

        (HookedSwapper s, uint256 kept) = _snipe(L, SPEND6);
        uint256 gross = _grossOut(L, s);
        uint256 fee = gross - kept;

        assertEq(_toTreasury(L), 0, "the treasury took a cut outside the window");
        assertEq(
            IERC20(L.token).balanceOf(L.splitter), fee, "the splitter did not get the whole tax"
        );
        assertEq(fee, (gross * 900) / 10_000, "the steady-state rate moved");
    }

    /// F4. THE HOOK DELTA COVERS BOTH TAKES. If the returned delta named only
    /// the splitter's share, the PoolManager's currency accounting would close
    /// short by the treasury's and the whole unlock would revert. That the
    /// in-window swap SETTLES AT ALL is the assertion; the balances confirm
    /// where the two halves went.
    function test_F4_theHookDeltaCoversBothTakes() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchInsideTheSnipeWindow(900, ALLOC, true);

        (, uint256 kept) = _snipe(L, SPEND6);

        assertGt(kept, 0, "the swap did not settle");
        assertGt(IERC20(L.token).balanceOf(L.splitter), 0, "the splitter leg did not land");
        assertGt(_toTreasury(L), 0, "the treasury leg did not land");
    }

    /// F5. A ZERO TREASURY CANNOT EXIST. The Portal already refuses one, so the
    /// hook's own check is unreachable on the shipped path; it is asserted here
    /// against a directly deployed hook, which is the only way to reach it.
    function test_F5_theHookRefusesAZeroTreasury() public {
        vm.expectRevert(ArgusV4TaxHook.ZeroAddress.selector);
        new ArgusV4TaxHook(
            ArcV4.POOL_MANAGER,
            address(portal),
            address(0xBEEF),
            address(0),
            ArgusUnits.USDC,
            ArcV4.FEE_1PCT,
            ArcV4.SPACING_1PCT,
            uint16(500),
            uint16(500)
        );
    }

    /*==================================================================
        B - THE EXEMPTION
    ==================================================================*/

    /// B1. A stranger cannot present as the Portal by driving the Portal's own
    /// callback. BOTH guards are exercised: the second call satisfies
    /// `msg.sender == poolManager` and is STILL refused, so the refusal is the
    /// reentrancy flag rather than only the sender check.
    function test_B1_thePortalsCallbackCannotBeDrivenFromOutsideALaunch() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchLegsInsideTheSnipeWindow(0, 1, ALLOC, true);
        bytes memory payload = abi.encode(L.token, L.hook, uint256(1_000_000));

        vm.expectRevert();
        portal.unlockCallback(payload);

        vm.prank(ArcV4.POOL_MANAGER);
        vm.expectRevert();
        portal.unlockCallback(payload);
    }

    /// B1, CONTROL. The same payload IS built and accepted on the launch path,
    /// so the refusals above are about the FRAME and not about a payload the
    /// Portal would never make. The dev buy runs inside the window and is
    /// charged the creator's 500 bps and none of the opening tax.
    function test_B1_control_thePortalsOwnBuyIsAcceptedAndExempt() public {
        _setMode(RewardMode.NONE, 0);

        bytes32 salt = _saltFor(creator, true);
        (bytes32 hookSalt,,) = _mineHook(creator, salt, 500);
        vm.deal(creator, 1_000e18);
        vm.prank(creator);
        address token = portal.launch{value: 10e18}(_params(500, ALLOC), _meta(), salt, hookSalt);

        Launched memory L = _readLaunch(portal, token);
        assertEq(
            ArgusV4TaxHook(L.hook).currentSnipeTaxBps(), 9_900, "the dev buy ran outside the window"
        );

        uint256 devTokens = IERC20(token).balanceOf(creator);
        uint256 taxTaken = IERC20(token).balanceOf(L.splitter);
        emit log_named_uint("dev buy tokens", devTokens);
        emit log_named_uint("tax taken on the dev buy", taxTaken);
        assertGt(devTokens, 0, "the dev buy bought nothing");

        uint256 leg = devTokens + taxTaken;
        assertEq(
            taxTaken,
            (leg * 500) / 10_000,
            "the Portal was charged something other than the creator's tax"
        );
    }

    /// B2. The exemption is POOL-SCOPED as well as sender-scoped, because the
    /// pool-id check runs FIRST. A pool this hook did not bind is refused
    /// outright rather than served exempt.
    function test_B2_theHookRefusesAPoolItDidNotBind() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory A = _launchLegsInsideTheSnipeWindow(0, 1, ALLOC, true);
        Launched memory B = _launchLegsInsideTheSnipeWindow(0, 1, ALLOC, true);
        assertTrue(A.hook != B.hook, "two launches shared a hook");

        V4SwapParams memory p =
            V4SwapParams({zeroForOne: true, amountSpecified: -int256(1), sqrtPriceLimitX96: 0});

        vm.prank(ArcV4.POOL_MANAGER);
        vm.expectRevert();
        ArgusV4TaxHook(A.hook).afterSwap(address(portal), _v4key(B), p, int256(0), "");
    }

    /// B2, CONTROL. A's OWN key through the same entry point is not refused for
    /// the pool-id reason - it gets as far as the fee arithmetic. Without this,
    /// B2 is equally satisfied by an `afterSwap` that reverts on everything.
    function test_B2_control_theHookAcceptsItsOwnPool() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory A = _launchLegsInsideTheSnipeWindow(0, 1, ALLOC, true);

        V4SwapParams memory p =
            V4SwapParams({zeroForOne: true, amountSpecified: -int256(1), sqrtPriceLimitX96: 0});

        vm.prank(ArcV4.POOL_MANAGER);
        (bytes4 sel, int128 hookDelta) =
            ArgusV4TaxHook(A.hook).afterSwap(address(portal), _v4key(A), p, int256(0), "");
        assertEq(sel, ArgusV4TaxHook.afterSwap.selector, "the hook refused its own pool");
        assertEq(hookDelta, int128(0), "a zero delta produced a fee");
    }

    /*==================================================================
        C - THE BIND
    ==================================================================*/

    /// C1. `launchedAt` is written once. The control is the launch itself: the
    /// identical call, from the identical caller, naming the identical sender,
    /// SUCCEEDED moments ago. The only thing that changed is that the hook is
    /// now bound.
    function test_C1_theWindowCannotBeRestarted() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchLegsInsideTheSnipeWindow(0, 1, ALLOC, true);

        uint40 t0 = ArgusV4TaxHook(L.hook).launchedAt();
        assertGt(t0, 0, "the window never started on a live pool");
        assertEq(uint256(t0), block.timestamp, "the window did not start when the pool did");

        vm.warp(block.timestamp + 10_000);

        vm.prank(ArcV4.POOL_MANAGER);
        vm.expectRevert(ArgusV4TaxHook.AlreadyBound.selector);
        ArgusV4TaxHook(L.hook).beforeInitialize(address(portal), _v4key(L), uint160(1));

        assertEq(ArgusV4TaxHook(L.hook).launchedAt(), t0, "launchedAt moved");
        assertEq(ArgusV4TaxHook(L.hook).currentSnipeTaxBps(), 0, "the window reopened");
    }

    /// C2. THE SCHEDULE IS A FUNCTION OF THE CLOCK AND NOTHING ELSE, and a
    /// clock that jumps must close the window rather than revert on the hot
    /// path. A revert here would brick the pool for the length of the jump.
    function test_C2_aHugeTimestampJumpClosesTheWindowRatherThanRevert() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchLegsInsideTheSnipeWindow(0, 1, ALLOC, true);

        vm.warp(uint256(type(uint40).max) - 1);
        assertEq(ArgusV4TaxHook(L.hook).currentSnipeTaxBps(), 0, "the window survived a huge jump");

        (HookedSwapper s, uint256 kept) = _snipe(L, SPEND6);
        assertEq(kept, _grossOut(L, s), "a swap far in the future was taxed");
    }

    /*==================================================================
        D - THE ARITHMETIC AT THE CAP
    ==================================================================*/

    /// D1. THE MAXIMUM TAX PLUS THE OPENING ONE IS EXACTLY 9900, NOT 10800.
    /// Asserted as an EQUALITY against the leg the pool paid, so a cap that
    /// bound at the wrong number is visible rather than merely "it still leaves
    /// something".
    function test_D1_theCapBindsAtExactly9900() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchInsideTheSnipeWindow(900, ALLOC, true);

        (HookedSwapper s, uint256 kept) = _snipe(L, SPEND6);
        uint256 gross = _grossOut(L, s);
        uint256 fee = gross - kept;

        emit log_named_uint("gross", gross);
        emit log_named_uint("fee", fee);
        assertEq(fee, (gross * 9_900) / 10_000, "the capped rate is not 9900 bps of the leg");
        assertGt(kept, 0, "the trader was left with nothing");
    }

    /// D1, CONTROL. The same launch outside the window pays 900 and not 9900,
    /// so the equality above pins the CAP rather than a hook that always
    /// charges 99%.
    function test_D1_control_theSameLaunchOutsideTheWindowPays900() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchInsideTheSnipeWindow(900, ALLOC, true);
        vm.warp(block.timestamp + SNIPE_WINDOW_SECONDS);

        (HookedSwapper s, uint256 kept) = _snipe(L, SPEND6);
        uint256 gross = _grossOut(L, s);
        assertEq(gross - kept, (gross * 900) / 10_000, "the steady-state rate moved");
    }

    /// D2. AN EXACT-OUTPUT BUY INSIDE THE WINDOW. The unspecified leg is the
    /// INPUT, so the opening tax lands on what the trader PAYS rather than on
    /// what they receive: they settle the pool's price plus 99% of it again.
    /// Measured rather than reasoned about, because the two shapes settle
    /// differently and only one of them was in the original proof.
    function test_D2_exactOutputInsideTheWindowTaxesTheInputLeg() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchLegsInsideTheSnipeWindow(0, 1, ALLOC, true);

        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 500_000_000, 0);

        uint256 quoteBefore = IERC20(ArgusUnits.USDC).balanceOf(address(s));
        vm.prank(address(s));
        s.swap(k, z, int256(1e24), _limit(z));

        uint256 paid = quoteBefore - IERC20(ArgusUnits.USDC).balanceOf(address(s));
        // A ZERO-TAX LAUNCH INSIDE THE WINDOW: the whole fee is the opening tax,
        // so it is all at the TREASURY and the splitter sees none of it.
        uint256 taken = IERC20(ArgusUnits.USDC).balanceOf(treasury);
        uint256 toPool = paid - taken;
        assertEq(IERC20(ArgusUnits.USDC).balanceOf(L.splitter), 0, "the splitter took quote");

        emit log_named_uint("exact-output: total quote paid (6dp)", paid);
        emit log_named_uint("exact-output: quote to the pool", toPool);
        emit log_named_uint("exact-output: quote taken by the hook", taken);

        assertEq(IERC20(L.token).balanceOf(address(s)), 1e24, "the exact output was not delivered");
        assertEq(taken, (toPool * 9_900) / 10_000, "the input tax is not 9900 bps of the pool leg");
    }

    /*==================================================================
        E - THE SHIFT
    ==================================================================*/

    /// E1. THE WINDOW CHECK IS REDUNDANT WITH THE SCHEDULE, AND THE SHIFT IS
    /// SAFE AT EVERY REACHABLE ELAPSED.
    ///
    /// Mutating `elapsed >= SNIPE_WINDOW` to `elapsed > SNIPE_WINDOW` SURVIVES
    /// the whole suite. That is not a test gap: at `elapsed == 3` the schedule
    /// already returns `9900 >> 14`, and 2**14 > 9900, so it is zero anyway.
    /// This pins the arithmetic the survival rests on, including the two
    /// regimes the guard hides - a shift past 255, which the EVM defines as
    /// zero rather than as undefined, and the multiply, which cannot overflow.
    function test_E1_theScheduleIsZeroPastTheWindowWithOrWithoutTheGuard()
        public
        pure
    {
        uint256 start = 9_900;
        uint256 shifts = 14;
        uint256 window = 3;

        // Inside the window: the three published steps, and nothing else.
        assertEq(start >> ((0 * shifts) / window), 9_900, "elapsed 0");
        assertEq(start >> ((1 * shifts) / window), 618, "elapsed 1");
        assertEq(start >> ((2 * shifts) / window), 19, "elapsed 2");

        // The boundary, and every elapsed past it, WITHOUT the window check.
        assertEq(start >> ((3 * shifts) / window), 0, "elapsed 3 is zero unguarded");
        assertEq(start >> ((4 * shifts) / window), 0, "elapsed 4 is zero unguarded");
        assertEq(start >> ((1_000 * shifts) / window), 0, "elapsed 1000 is zero unguarded");

        // A shift far past 255. `shr` is defined to return zero, not to revert
        // and not to wrap, so an unguarded schedule degrades to OFF rather than
        // to a full-rate tax.
        uint256 huge = uint256(type(uint40).max);
        assertGt((huge * shifts) / window, 255, "the shift did not exceed 255");
        assertEq(start >> ((huge * shifts) / window), 0, "a shift past 255 is not zero");

        // The multiply cannot overflow: the largest `elapsed` the storage slot
        // can express, times 14, is nowhere near 2**256.
        assertLt(huge * shifts, type(uint256).max, "the shift numerator overflowed");
    }

    /// D2, CONTROL. The same exact-output swap outside the window costs the
    /// pool leg and nothing else.
    function test_D2_control_exactOutputOutsideTheWindowIsUntaxed() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchLegsInsideTheSnipeWindow(0, 1, ALLOC, true);
        vm.warp(block.timestamp + SNIPE_WINDOW_SECONDS);

        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 500_000_000, 0);

        vm.prank(address(s));
        s.swap(k, z, int256(1e24), _limit(z));

        assertEq(IERC20(ArgusUnits.USDC).balanceOf(L.splitter), 0, "a zero-tax launch took quote");
        assertEq(IERC20(ArgusUnits.USDC).balanceOf(treasury), 0, "the treasury took quote outside the window");
    }
}
