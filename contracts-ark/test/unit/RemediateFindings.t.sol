// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {ArgusV4RewardTracker} from "../../src/ArgusV4RewardTracker.sol";
import {ArgusV4LaunchConfig, RewardConfig, RewardMode} from "../../src/ArgusV4LaunchConfig.sol";

/// @dev Quote mock. Independent copy, same reason the auditor gave.
contract FindingsQuote {
    uint8 public immutable decimals;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    constructor(uint8 d) { decimals = d; }
    function mint(address to, uint256 a) external { balanceOf[to] += a; }
    function approve(address s, uint256 a) external returns (bool) { allowance[msg.sender][s] = a; return true; }
    function transfer(address to, uint256 a) external returns (bool) {
        require(balanceOf[msg.sender] >= a, "bal");
        unchecked { balanceOf[msg.sender] -= a; balanceOf[to] += a; }
        return true;
    }
    function transferFrom(address f, address t, uint256 a) external returns (bool) {
        uint256 al = allowance[f][msg.sender];
        if (al != type(uint256).max) { require(al >= a, "allow"); allowance[f][msg.sender] = al - a; }
        require(balanceOf[f] >= a, "bal");
        unchecked { balanceOf[f] -= a; balanceOf[t] += a; }
        return true;
    }
}

abstract contract FindingsBase is Test {
    address internal constant VENUE = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    uint256 internal constant SUPPLY = 1e27;

    ArgusV4LaunchConfig internal cfgReg;
    ArgusV4RewardTracker internal trackerImpl;
    FindingsQuote internal quote;

    address internal portal = address(0xF0777A1);
    address internal creator = address(0xC4EA702);
    address internal locker = address(0x10CC6E);

    function _setUpParts() internal {
        cfgReg = new ArgusV4LaunchConfig();
        trackerImpl = new ArgusV4RewardTracker();
        quote = new FindingsQuote(6);
    }

    function _launch(RewardMode m) internal returns (ArgusV4LaunchToken t) {
        vm.prank(creator);
        cfgReg.setConfig(RewardConfig({mode: m, minimumShareBalance: 0}));
        ArgusV4LaunchToken impl =
            new ArgusV4LaunchToken(address(trackerImpl), VENUE, address(quote), cfgReg);
        address[] memory exempt = new address[](1);
        exempt[0] = locker;
        t = ArgusV4LaunchToken(Clones.clone(address(impl)));
        vm.prank(portal);
        t.initialize("Argus", "ARG", "ipfs://logo", SUPPLY, portal, creator, portal, exempt);
    }

    function _tracker(ArgusV4LaunchToken t) internal view returns (ArgusV4RewardTracker) {
        return ArgusV4RewardTracker(payable(t.rewardTracker()));
    }
}

/*//////////////////////////////////////////////////////////////////////////
    F-2 - THE PERMISSIONLESS SNAPSHOT: WHO CAN DILUTE WHOM, AT WHAT COST,
          AND WHAT BOUNDS IT.

    The audit reproduced the mechanism and named the profitability model as
    UNMEASURED (its H.4 item 7). That is the number the client needs before
    choosing a funding path, so it is measured here.
//////////////////////////////////////////////////////////////////////////*/

contract RemediateF2Timing is FindingsBase {
    function setUp() public { _setUpParts(); }

    /// @notice F-2a. THE GAIN, MEASURED ACROSS THE WHOLE RANGE rather than at
    ///     the single 50% point the audit used. The raider's take is exactly
    ///     its share fraction times the pre-positioned deposit, for every
    ///     fraction - which is what lets the cost side be reasoned about in
    ///     closed form below.
    function test_F2a_theRaidersTakeIsExactlyItsShareFractionOfTheDeposit() public {
        uint256 D = 1_000e6;
        uint16[7] memory pctBps = [uint16(100), 500, 1000, 2500, 5000, 7500, 9000];

        console2.log("deposit pre-positioned (6dp):", D);
        console2.log("  raider share%   raider takes   honest takes");
        for (uint256 i; i < pctBps.length; ++i) {
            ArgusV4LaunchToken t = _launch(RewardMode.QUOTE);
            ArgusV4RewardTracker tr = _tracker(t);
            address honest = address(0x40011);
            address raider = address(0xBAD01);

            uint256 raiderAmt = (SUPPLY * pctBps[i]) / 10_000;
            vm.prank(portal);
            t.transfer(honest, SUPPLY - raiderAmt);

            // A router forwards the deposit and does not sync - the state both
            // funding options in the report's section 5 actually produce.
            quote.mint(address(tr), D);
            assertEq(tr.accountedBalance(), 0, "premise: value is unaccounted");

            vm.prank(portal);
            t.transfer(raider, raiderAmt);
            vm.prank(raider);
            tr.syncDeposit();

            uint256 got = tr.withdrawableOf(raider);
            uint256 expected = (D * pctBps[i]) / 10_000;
            console2.log(pctBps[i], got, tr.withdrawableOf(honest));
            assertApproxEqAbs(got, expected, 2, "the take is not proportional to the share fraction");
        }
    }

    /// @notice F-2b. 🔴 THE ANSWER TO "AT WHAT COST", AND IT IS THE ONE THAT
    ///     DECIDES THE CLIENT'S FUNDING CHOICE.
    ///
    ///     From F-2a the gain is `f * D` for share fraction `f`. Acquiring and
    ///     later disposing of `f` of the supply costs the round trip on a
    ///     position worth `f * V`, where V is fully-diluted value: two pool
    ///     fees plus price impact, so at least `c * f * V` with `c` the
    ///     round-trip cost rate. The raid pays when
    ///
    ///         f * D  >  c * f * V     <=>     D  >  c * V
    ///
    ///     and THE SHARE FRACTION CANCELS. The threshold does not depend on how
    ///     much the raider buys - only on the deposit measured against the
    ///     token's fully-diluted value. The Argus v4 line pools at fee 10000
    ///     (1%), so a round trip is 2% before impact, and the raid pays whenever
    ///     a pre-positioned deposit exceeds roughly 2% of FDV.
    ///
    ///     This test measures the half that is measurable on this harness - that
    ///     gain/deposit equals share fraction, exactly, so the cancellation is
    ///     not an approximation. The cost rate `c` is a POOL parameter and is
    ///     NOT measured here; it is stated as a model, and the 1% fee tier is
    ///     read from the Portal's own pool parameters rather than assumed.
    function test_F2b_theProfitabilityThresholdIsIndependentOfPositionSize() public {
        uint256 D = 1_000e6;
        uint16[3] memory pctBps = [uint16(500), 2500, 7500];
        // gainRatioBps[i] = 10000 * gain / D, which must equal pctBps[i].
        for (uint256 i; i < pctBps.length; ++i) {
            ArgusV4LaunchToken t = _launch(RewardMode.QUOTE);
            ArgusV4RewardTracker tr = _tracker(t);
            address raider = address(0xBAD01);
            uint256 raiderAmt = (SUPPLY * pctBps[i]) / 10_000;

            vm.prank(portal);
            t.transfer(address(0x40011), SUPPLY - raiderAmt);
            quote.mint(address(tr), D);
            vm.prank(portal);
            t.transfer(raider, raiderAmt);
            vm.prank(raider);
            tr.syncDeposit();

            // The accumulator truncates toward the contract (see the audit's
            // B.3), so a raider entitled to exactly 500 bps is paid
            // 49,999,999 of 1,000,000,000 and this ratio reads 499, not 500.
            // One bps of tolerance, in the direction that costs the raider -
            // asserted one-sided so a gain ABOVE the fraction would still fail.
            uint256 gainRatioBps = (tr.withdrawableOf(raider) * 10_000) / D;
            console2.log("share bps / gain-per-deposit bps:", pctBps[i], gainRatioBps);
            assertLe(gainRatioBps, pctBps[i], "the raider took MORE than its share fraction");
            assertGe(gainRatioBps + 1, pctBps[i], "gain/D != f, so the cancellation does not hold");
        }
    }

    /// @notice F-2c. 🔴 WHAT IT COSTS TO "SNAPSHOT AT DEPOSIT TIME": NOTHING,
    ///     BECAUSE `deposit()` ALREADY DOES - AND THE REASON `syncDeposit`
    ///     EXISTS AT ALL IS A CHAIN FACT, NOT A DESIGN CHOICE.
    ///
    ///     `deposit()` pulls with `transferFrom` and distributes in the SAME
    ///     call, so there is no window. A raider that positions afterwards takes
    ///     zero. The fix for both funding options is therefore not new
    ///     machinery: it is to fund through `deposit()` and never by a plain
    ///     transfer followed by a sync.
    ///
    ///     `syncDeposit` cannot be deleted, and this is the part that answers
    ///     "what would snapshotting cost". On Arc an ERC-20 transfer of the
    ///     quote asset moves the balance BELOW THE EVM with no call to the
    ///     recipient, so the tracker CANNOT observe arrival and cannot snapshot
    ///     at it. Measured below: a plain transfer changes the tracker's balance
    ///     while leaving `accountedBalance` untouched - no code ran.
    function test_F2c_depositSnapshotsAtArrivalAndAPlainTransferCannot() public {
        ArgusV4LaunchToken t = _launch(RewardMode.QUOTE);
        ArgusV4RewardTracker tr = _tracker(t);
        address honest = address(0x40011);
        address raider = address(0xBAD01);

        vm.prank(portal);
        t.transfer(honest, SUPPLY / 2);

        // (1) A PLAIN TRANSFER RUNS NO CODE IN THE TRACKER.
        quote.mint(address(this), 1_000e6);
        quote.transfer(address(tr), 1_000e6);
        assertEq(quote.balanceOf(address(tr)), 1_000e6, "the value did arrive");
        assertEq(tr.accountedBalance(), 0, "a plain transfer somehow accounted itself");
        assertEq(tr.totalDeposited(), 0, "a plain transfer somehow distributed itself");
        tr.syncDeposit(); // clear it so (2) measures only its own deposit

        // (2) `deposit()` SNAPSHOTS AT ARRIVAL: the raider positions AFTER and
        //     takes nothing from that deposit.
        uint256 honestBefore = tr.withdrawableOf(honest);
        quote.mint(address(this), 1_000e6);
        quote.approve(address(tr), 1_000e6);
        tr.deposit(1_000e6);

        vm.prank(portal);
        t.transfer(raider, SUPPLY / 2);

        console2.log("after deposit(): raider takes :", tr.withdrawableOf(raider));
        console2.log("after deposit(): honest gains :", tr.withdrawableOf(honest) - honestBefore);
        assertEq(tr.withdrawableOf(raider), 0, "deposit() is exposed to the same timing attack");
        assertApproxEqAbs(
            tr.withdrawableOf(honest) - honestBefore, 1_000e6, 2, "the honest holder did not take it all"
        );
    }
}

/*//////////////////////////////////////////////////////////////////////////
    F-3 - AN UNFUNDED REWARDS LAUNCH TAXES EVERY TRANSFER FOREVER.
          Should it be inert instead? Measured both ways.
//////////////////////////////////////////////////////////////////////////*/

contract RemediateF3Unfunded is FindingsBase {
    function setUp() public { _setUpParts(); }

    /// @notice F-3a. The surcharge, re-measured on an independent harness.
    function test_F3a_theSurchargeReproduces() public {
        address a = address(0xA1);
        address b = address(0xB1);

        ArgusV4LaunchToken withT = _launch(RewardMode.QUOTE);
        vm.prank(portal);
        withT.transfer(a, 1e24);
        vm.prank(a);
        uint256 g0 = gasleft();
        withT.transfer(b, 1e18);
        uint256 gWith = g0 - gasleft();

        ArgusV4LaunchToken noT = _launch(RewardMode.NONE);
        vm.prank(portal);
        noT.transfer(a, 1e24);
        vm.prank(a);
        g0 = gasleft();
        noT.transfer(b, 1e18);
        uint256 gWithout = g0 - gasleft();

        console2.log("transfer WITH a tracker    :", gWith);
        console2.log("transfer WITHOUT a tracker :", gWithout);
        console2.log("permanent surcharge        :", gWith - gWithout);
        console2.log("ratio x100                 :", (gWith * 100) / gWithout);

        // NOT merely `gWith > gWithout`: with the share sync disabled the
        // wired token still pays one SLOAD for `rewardTracker`, so a bare
        // inequality stays green while the finding has evaporated. The
        // surcharge is the measured quantity, so the surcharge is what is
        // pinned - loosely, because it is a gas number and gas numbers move.
        assertGt(gWith - gWithout, 10_000, "the surcharge collapsed - re-derive F-3 before trusting it");
        assertEq(noT.rewardTracker(), address(0), "control: RewardMode.NONE still wired a tracker");
    }

    /// @notice F-4. 🔴 A GAP NOTHING ELSE COVERS, FOUND BY TRYING TO MUTATE
    ///     `_settle` AND WATCHING NOTHING GO RED. `withdrawableOf` does not call
    ///     `_settle`; being a `view`, it RE-IMPLEMENTS the same arithmetic on
    ///     its own line. So the amount the contract advertises and the amount it
    ///     actually pays are computed in two places, and no test asserted they
    ///     agree - a mutation to one of them was invisible to every test that
    ///     read the other.
    ///
    ///     This asserts the view against what `claim()` really transfers, for a
    ///     holder with UNSETTLED accrual, which is the only state in which the
    ///     two can differ.
    function test_F4_theAdvertisedAmountEqualsTheAmountActuallyPaid() public {
        ArgusV4LaunchToken t = _launch(RewardMode.QUOTE);
        ArgusV4RewardTracker tr = _tracker(t);
        address holder = address(0x40011);

        // TWO eligible holders, a quarter of supply each. The claimant is then
        // entitled to HALF of `accountedBalance`, which leaves headroom for a
        // doubling mutation to show up as a WRONG NUMBER rather than as an
        // `accountedBalance` underflow. With a sole holder the mutant reverts
        // and the assertion below never runs - red, but for the wrong reason.
        vm.prank(portal);
        t.transfer(holder, SUPPLY / 4);
        vm.prank(portal);
        t.transfer(address(0x40022), SUPPLY / 4);
        quote.mint(address(this), 777_777_777);
        quote.approve(address(tr), 777_777_777);
        tr.deposit(777_777_777);

        // PREMISE: the accrual is UNSETTLED - `pending` is still zero while the
        // view already reports a number. Without this the two arithmetics are
        // not both exercised.
        assertEq(tr.pending(holder), 0, "premise: the accrual was already settled");
        uint256 advertised = tr.withdrawableOf(holder);
        assertGt(advertised, 0, "premise: nothing accrued");

        uint256 before = quote.balanceOf(holder);
        vm.prank(holder);
        uint256 claimed = tr.claim();
        uint256 moved = quote.balanceOf(holder) - before;

        console2.log("withdrawableOf advertised :", advertised);
        console2.log("claim() returned          :", claimed);
        console2.log("quote actually received   :", moved);

        assertEq(claimed, advertised, "the view and the settle disagree");
        assertEq(moved, advertised, "the advertised amount is not what arrived");
    }

    /// @notice F-3b. 🔴 WHY "MAKE IT INERT UNTIL FUNDED" IS THE WRONG FIX, AND
    ///     THE MEASUREMENT THAT SETTLES IT.
    ///
    ///     The obvious saving is to skip `_trySetShare` while the tracker holds
    ///     nothing and switch it on at the first deposit. That would be a
    ///     rewards-distribution bug, not an optimisation, and the reason is
    ///     measured here: A HOLDER'S SHARE IS ESTABLISHED ONLY BY A TRANSFER.
    ///     `setShare` is reachable only from `_update`. So a holder that
    ///     acquired its tokens during the unfunded period and does not trade
    ///     again would carry share 0 forever, `totalShares` would omit it, and
    ///     the first deposit would be divided among whoever happened to move
    ///     tokens after activation. There is no on-chain way to backfill: the
    ///     contract cannot enumerate holders.
    ///
    ///     Below: a holder that has NEVER been the subject of a transfer has
    ///     share 0 and earns nothing from a deposit, while one that has, earns.
    ///     Both in the same run, so the zero is a measurement.
    function test_F3b_aShareExistsOnlyBecauseATransferCreatedIt() public {
        ArgusV4LaunchToken t = _launch(RewardMode.QUOTE);
        ArgusV4RewardTracker tr = _tracker(t);

        address moved = address(0x40011);
        address neverMoved = address(0x40022);

        vm.prank(portal);
        t.transfer(moved, SUPPLY / 2);

        // `neverMoved` holds nothing and has never been touched by `_update`.
        assertEq(t.balanceOf(neverMoved), 0, "premise");
        assertEq(tr.shareOf(neverMoved), 0, "premise: no share without a transfer");
        assertGt(tr.shareOf(moved), 0, "CONTROL: a transfer DOES create a share");
        assertEq(tr.shareOf(moved), t.balanceOf(moved), "the share is the balance, exactly");

        quote.mint(address(this), 1_000e6);
        quote.approve(address(tr), 1_000e6);
        tr.deposit(1_000e6);

        console2.log("earned by the holder a transfer created :", tr.withdrawableOf(moved));
        console2.log("earned by the address it never touched  :", tr.withdrawableOf(neverMoved));

        assertEq(tr.withdrawableOf(neverMoved), 0, "an address with no share earned something");
        assertApproxEqAbs(tr.withdrawableOf(moved), 1_000e6, 2, "CONTROL: the deposit went nowhere");
    }
}
