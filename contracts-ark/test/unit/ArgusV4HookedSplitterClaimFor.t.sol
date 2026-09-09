// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test, Vm} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {ArgusV4HookedSplitter, SplitterConfig} from "../../src/ArgusV4HookedSplitter.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";

// THE FIXTURES ARE IMPORTED, NOT COPIED, AND THAT IS THE POINT.
// `ArgusV4HookedSplitterCreatorClaim.t.sol` is the file that MEASURED the
// stranding this one closes, and its `QuoteView` in particular models Arc's
// `0x3600` view as the native balance 1e12 apart rather than mocking it. A
// second copy of that fixture could drift from the first, and then the two
// files would be measuring two different splitters while appearing to agree.
import {
    QuoteView,
    FakeToken,
    FakeStateView,
    FakeLocker,
    ReceiveOnly
} from "./ArgusV4HookedSplitterCreatorClaim.t.sol";

/*//////////////////////////////////////////////////////////////////////////
    `claim(address)` - THE CREATOR NO LONGER HAS TO BE ABLE TO CALL

    Claim-only made `_accrueQuote` the creator's only payout path, and
    `claim()` paid `msg.sender`. `creator` has ONE writer, behind
    `AlreadyInitialized`, no setter, no owner, no rescue, and `splitterImpl`
    is `immutable` on the Portal - so a creator that could receive but could
    not ORIGINATE a call accrued forever with no way out and no patch.

    `claim(address account)` is the estate's own answer, not a new one:
    `ArgusTaxProcessor:396`, `ArgusDividendTracker:804` and
    `ArgusV4RewardTracker.withdrawFor:601` have carried a permissionless,
    full-gas payout naming its beneficiary since before the v4 line existed.

    🔴 IT RETURNS EXACTLY ONE OF CLAIM-ONLY'S TWO PROPERTIES, AND {test_N6}
    IS THE TEST THAT SAYS WHICH. The property given up is that the creator's
    money stops moving on a stranger's crank. The property KEPT is that
    `distribute()` never hands creator code an execution window - the
    79,679-gas window `MeasureStipendWindow.t.sol` measured inside the old
    push stipend, between the `sqrtPriceX96` snapshot and the liquidity add
    sized against it. A withdrawal is its own transaction and shares
    `distribute`'s guard, so the window stays closed. N6 drives that from
    inside a real payout callback rather than asserting it from a reading.

    EVERY CASE HERE USES THE `_priceAbove` / no-burn / no-dividend fixture
    that makes `_net` a no-op (`amountIn == 0`), for the reason the sibling
    file states at length: what is under test is the payout, and a netting
    swap the fake `StateView` cannot serve would bail the whole crank.
//////////////////////////////////////////////////////////////////////////*/

/// @dev SHAPE (b): AUTHORITY LOST AFTER LAUNCH. The case the measurement round
///      called invisible to every check that exists or could be written - it
///      passes every probe at launch time, because the authority is present
///      when it is measured and absent when the money is due.
///
///      Not a contrivance: renouncing ownership is a routine, advertised move
///      in this market, and a lost key or a revoked proposer role reaches the
///      identical state. `exec` is the ONLY way this contract can originate a
///      call, and after `renounceOwnership` there is no `msg.sender` for which
///      it succeeds - the owner is `address(0)`, which cannot send a
///      transaction.
contract RenouncingLauncher {
    address public owner;

    constructor() {
        owner = msg.sender;
    }

    receive() external payable {}

    function renounceOwnership() external {
        require(msg.sender == owner, "not owner");
        owner = address(0);
    }

    function exec(address target, bytes calldata data) external returns (bytes memory) {
        require(msg.sender == owner, "not owner");
        (bool ok, bytes memory ret) = target.call(data);
        require(ok, "call failed");
        return ret;
    }
}

/// @dev A `receive()` that costs MORE than the 100,000-gas stipend the push
///      used to forward. Twelve cold `SSTORE`s from zero is ~22,100 gas each,
///      so this cannot be paid by a stipended call and can be paid by a
///      full-gas one. The class is not exotic: a DAO treasury, a vault or a
///      4337 account does bookkeeping on receipt.
contract ExpensiveReceiver {
    uint256[16] public slots;

    receive() external payable {
        for (uint256 i; i < 12; i++) {
            slots[i] = block.number + i + 1;
        }
    }
}

/// @dev No `receive()`, no `fallback()`. A value call to it cannot succeed.
contract RefusingReceiver {
    uint256 public x;
}

/// @dev A creator that spends its claimer's gas and then refuses the money.
///      `receive()` is full-gas here by design, so there is no stipend to
///      bound this: it spins until nearly nothing is left and then reverts, so
///      the claim fails AND the caller pays for everything it did.
contract GasBurner {
    uint256 public x;

    receive() external payable {
        while (gasleft() > 5_000) {
            unchecked {
                x = x + 1;
            }
        }
        revert("no thanks");
    }
}

/// @dev Re-enters FROM THE PAYOUT CALLBACK, and reports rather than reverting,
///      so the claim completes and the verdict is readable afterwards. Two
///      modes because two properties are at stake: re-entering {distribute} is
///      the price-window question, re-entering {claim} is the double-drain one.
///
///      🔴 IT RECORDS *WHY* IT WAS REFUSED, NOT MERELY THAT IT WAS. The first
///      version of this fixture kept only `succeeded`, and an audit round then
///      showed that a `false` there is satisfied by ANY revert - including an
///      arithmetic panic raised for a reason that has nothing to do with a
///      guard. `refusal` carries the revert data verbatim so the test can
///      assert the SELECTOR, which is the difference between "the reentrancy
///      guard refused this" and "something else happened to fail first".
///
///      🔴 AND IT READS THE SPLITTER'S STATE FROM INSIDE THE CALLBACK. The
///      zero-before-send ordering is not observable from any assertion made
///      after the claim returns: by then the mapping is zero either way. The
///      only moment at which it is observable is while creator code is running,
///      which is exactly where this contract is. `creditSeenInCallback` and
///      `accountedSeenInCallback` are that observation.
///
///      `maxCalls` bounds the recursion so a SUCCESSFUL re-entry terminates on
///      its own rather than on the splitter's balance. That matters: a fixture
///      that terminates on balance reports "refused" for a splitter that simply
///      ran out of money, which is the defect this file was rebuilt to remove.
contract Reenterer {
    enum Mode {
        NONE,
        DISTRIBUTE,
        CLAIM
    }

    Mode public mode;
    address public splitter;
    bool public attempted;
    bool public succeeded;
    bytes public refusal;
    uint256 public creditSeenInCallback;
    uint256 public accountedSeenInCallback;
    uint256 public calls;
    uint256 public maxCalls;

    /// @dev CONTROL A's other half: the same address cranking from OUTSIDE a
    ///      callback. Without it, `succeeded == false` is equally consistent
    ///      with a splitter this contract simply cannot crank at all.
    function exec_distribute(address s) external {
        ArgusV4HookedSplitter(payable(s)).distribute();
    }

    function arm(address s, Mode m) external {
        splitter = s;
        mode = m;
        attempted = false;
        succeeded = false;
        refusal = "";
        creditSeenInCallback = type(uint256).max;
        accountedSeenInCallback = type(uint256).max;
        calls = 0;
        maxCalls = 1;
    }

    /// @notice The first four bytes of whatever the re-entrant call reverted
    ///         with, or `0x00000000` if it did not revert or returned nothing.
    function refusalSelector() external view returns (bytes4 sel) {
        bytes memory r = refusal;
        if (r.length < 4) return bytes4(0);
        return bytes4(r[0]) | (bytes4(r[1]) >> 8) | (bytes4(r[2]) >> 16) | (bytes4(r[3]) >> 24);
    }

    receive() external payable {
        if (mode == Mode.NONE) return;

        // Recorded on the FIRST callback only. A re-entry that SUCCEEDS calls
        // back in again, and a second write here would overwrite the reading
        // the test is about with one taken after the damage was done.
        if (calls == 0) {
            creditSeenInCallback = ArgusV4HookedSplitter(payable(splitter)).claimableQuote6(address(this));
            accountedSeenInCallback = ArgusV4HookedSplitter(payable(splitter)).accountedQuote6();
        }

        calls++;
        if (calls > maxCalls) return;

        attempted = true;
        bytes memory data = mode == Mode.DISTRIBUTE
            ? abi.encodeWithSelector(ArgusV4HookedSplitter.distribute.selector)
            : abi.encodeWithSelector(ArgusV4HookedSplitter.claim.selector, address(this));
        (bool ok, bytes memory ret) = splitter.call(data);
        succeeded = ok;
        refusal = ret;
    }
}

contract HookedSplitterClaimForTest is Test {
    ArgusV4HookedSplitter internal impl;
    QuoteView internal quote;
    FakeToken internal tok;
    FakeStateView internal sv;
    FakeLocker internal locker;

    address internal constant TREASURY = address(0x7EA5);
    address internal constant CREATOR = address(0xC0DE);
    address internal constant STRANGER = address(0x57AA);

    int24 internal constant LO = -200;
    int24 internal constant HI = 200;

    bytes32 internal constant CLAIMED = keccak256("Claimed(address,address,uint256)");

    /// @dev THE VALUE AN AUDIT MEASURED COMING BACK FROM A RE-ENTRANT CALL ON
    ///      THIS SPLITTER. It is written as a literal because Solidity will not
    ///      take an error selector reached through a contract name as a
    ///      compile-time constant - and a literal that agrees with itself is
    ///      worth nothing, so {test_N9_theRefusalSelectorsArePinned} asserts it
    ///      against OpenZeppelin's own declaration in the same run. A dependency
    ///      bump that renames or reshapes that error is then a failing test
    ///      rather than two assertions quietly agreeing about a new value.
    bytes4 internal constant REENTRANCY_GUARD = 0x3ee5aeb5;

    function setUp() public {
        impl = new ArgusV4HookedSplitter();
        quote = new QuoteView();
        tok = new FakeToken();
        sv = new FakeStateView();
        locker = new FakeLocker();
    }

    function _mk(address creator) internal returns (ArgusV4HookedSplitter s) {
        s = ArgusV4HookedSplitter(payable(Clones.clone(address(impl))));
        s.initialize(
            SplitterConfig({
                token: address(tok),
                hook: address(sv),
                locker: address(locker),
                poolManager: address(sv),
                stateView: address(sv),
                quoteAsset: address(quote),
                treasury: TREASURY,
                creator: creator,
                poolFee: 10_000,
                tickSpacing: 200,
                quoteIsToken0: false,
                treasuryBps: 1000,
                allocation: [uint16(10_000), 0, 0, 0]
            })
        );
        s.bindRange(LO, HI);
    }

    /// @dev Above the range, so the liquidity bucket is entirely quote-paid and
    ///      the netting swap's `amountIn` is zero.
    function _cranked(address creator) internal returns (ArgusV4HookedSplitter s) {
        sv.set(TickMath.getSqrtRatioAtTick(1000));
        s = _mk(creator);
        vm.deal(address(s), 1000e18);
        s.distribute();
    }

    /// @dev THE FIXTURE THE REENTRANCY CASES NEED, AND THE MEASURED REASON THEY
    ///      NEED IT.
    ///
    ///      A crank consumes every unaccounted wei by construction, so it always
    ///      leaves the splitter holding EXACTLY what its outstanding credits are
    ///      worth: `_cranked` deals 1,000e18, pushes 100e18 to the treasury and
    ///      accrues 900e6, leaving 900e18 against a 900e6 credit. On that balance
    ///      a SECOND send fails because the contract is empty - whatever the
    ///      guard and whatever the ordering do. `assertFalse(succeeded)` is then
    ///      satisfied by an empty splitter rather than by a defence, and an
    ///      adversarial round measured the consequence: the reentrancy guard
    ///      could be removed from {claim} and the ordering inverted at the same
    ///      time and ALL 643 unit tests stayed green.
    ///
    ///      A PRODUCTION SPLITTER IS NEVER IN THAT STATE. `pendingPrincipalQuote6`,
    ///      the treasury's own parked balance and every wei of revenue arrived
    ///      since the last crank sit in the same native balance. Two extra
    ///      payouts are dealt here, which buys both of the things the
    ///      under-funded fixture was hiding:
    ///
    ///        - a second send is PAYABLE, so a drain is a drain rather than an
    ///          out-of-funds revert;
    ///        - a stale `accountedQuote6` no longer underflows {distribute}'s
    ///          `balanceOf(quoteAsset) - accountedQuote6`, so a re-entrant crank
    ///          is refused by the guard or not at all - and not by a Panic 0x11
    ///          that looks identical to a guard from outside.
    ///
    ///      🔴 BOTH ENDS ARE ASSERTED, NOT ASSUMED. The pre-condition names the
    ///      exact state the audit found, so if a future edit to `_cranked` puts
    ///      the splitter back on one payout this fails HERE, with a sentence,
    ///      instead of silently going back to grading nothing.
    function _overfund(ArgusV4HookedSplitter s, uint256 parked) internal returns (uint256 payout) {
        payout = parked * 1e12;
        assertEq(
            address(s).balance,
            payout,
            "FIXTURE DRIFT: the crank did not leave exactly one payout, so the over-funding below is sized wrong"
        );
        vm.deal(address(s), address(s).balance + 2 * payout);
        assertGt(
            address(s).balance,
            2 * payout,
            "FIXTURE UNDER-FUNDED: a second send would fail on balance rather than on a defence"
        );
    }

    /*//////////////////////////////////////////////////////////////
        N1 - PERMISSIONLESS, AND IT PAYS THE ACCOUNT NAMED
    //////////////////////////////////////////////////////////////*/

    /// @notice A stranger's call pays the CREATOR, and pays the stranger
    ///         nothing.
    ///
    /// @dev THREE ASSERTIONS, BECAUSE "IT DID NOT REVERT" IS NOT EVIDENCE. The
    ///      creator's balance must move by the full 1e12-scaled amount, the
    ///      stranger's must not move at all, and the credit must be zeroed.
    ///
    ///      🔴 POSITIVE CONTROL IN THE SAME RUN, ON THE SAME INSTRUMENTS: the
    ///      stranger's OWN claim reverts `NothingToClaim`. So the balance reads
    ///      and the revert expectation are both shown able to separate an
    ///      account with a credit from one without, in the run that reports the
    ///      stranger got nothing.
    function test_N1_aStrangerCanPayTheCreatorAndCannotPayItself() public {
        ArgusV4HookedSplitter s = _cranked(CREATOR);
        uint256 parked = s.claimableQuote6(CREATOR);
        assertEq(parked, 900e6, "fixture drifted");

        // CONTROL: the stranger has nothing OF ITS OWN.
        vm.prank(STRANGER);
        vm.expectRevert(ArgusV4HookedSplitter.NothingToClaim.selector);
        s.claim(STRANGER);

        uint256 strangerBefore = STRANGER.balance;
        vm.recordLogs();
        vm.prank(STRANGER);
        (uint256 gotQuote, uint256 gotToken) = s.claim(CREATOR);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(gotQuote, parked, "claim returned the wrong quote figure");
        assertEq(gotToken, 0, "claim returned a token leg the creator never had");
        assertEq(CREATOR.balance, 900e18, "the creator was not paid 1e12x the 6dp figure");
        assertEq(STRANGER.balance, strangerBefore, "the caller was paid the creator's money");
        assertEq(s.claimableQuote6(CREATOR), 0, "the credit was not zeroed");
        assertEq(s.accountedQuote6(), 0, "the accounting was not released");

        // The event names the ACCOUNT, not the caller.
        uint256 n;
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].topics.length < 3) continue;
            if (logs[i].topics[0] != CLAIMED) continue;
            assertEq(
                address(uint160(uint256(logs[i].topics[1]))),
                CREATOR,
                "Claimed named somebody other than the account"
            );
            n++;
        }
        assertEq(n, 1, "no Claimed emitted");

        // AND IT IS NOT REPEATABLE.
        vm.prank(STRANGER);
        vm.expectRevert(ArgusV4HookedSplitter.NothingToClaim.selector);
        s.claim(CREATOR);
    }

    /*//////////////////////////////////////////////////////////////
        N2 - THE CASE NO LAUNCH-TIME CHECK CAN SEE
    //////////////////////////////////////////////////////////////*/

    /// @notice SHAPE (b): a creator whose authority is lost AFTER launch is
    ///         paid by `claim(address)` where the self-service `claim()` could
    ///         not have paid it.
    ///
    /// @dev 🔴 THIS IS THE HEADLINE CASE AND THE CONTROL IS WHAT MAKES IT ONE.
    ///      The same contract, the same splitter, in ONE run:
    ///
    ///        (a) BEFORE renouncing it originates its own claim and is paid -
    ///            so the old self-service path worked for it, the fixture is
    ///            not merely broken, and the address is demonstrably payable.
    ///        (b) AFTER renouncing, its only outbound path `exec` REVERTS for
    ///            every caller - asserted, not assumed - so under `claim()`
    ///            there is no transaction in existence that reaches the money.
    ///        (c) A STRANGER pays it in full anyway.
    ///
    ///      Without (a) this measures a contract that never worked; without (b)
    ///      it measures a contract that could still have claimed for itself.
    ///      The pair is the difference between "the new function pays it" and
    ///      "the new function pays it WHERE THE OLD ONE COULD NOT".
    function test_N2_aCreatorThatLosesItsAuthorityAfterLaunchIsStillPaid() public {
        RenouncingLauncher rl = new RenouncingLauncher();
        ArgusV4HookedSplitter s = _cranked(address(rl));

        // (a) WHILE IT STILL HAS AUTHORITY it can originate its own claim.
        assertEq(s.claimableQuote6(address(rl)), 900e6, "nothing accrued to the launcher");
        rl.exec(address(s), abi.encodeWithSelector(ArgusV4HookedSplitter.claim.selector, address(rl)));
        assertEq(address(rl).balance, 900e18, "the launcher could not pay itself even with authority");
        assertEq(s.claimableQuote6(address(rl)), 0, "the self-claim did not empty the account");

        // A SECOND CRANK, so there is money owed at the moment authority goes.
        vm.deal(address(s), address(s).balance + 1000e18);
        s.distribute();
        uint256 parked = s.claimableQuote6(address(rl));
        assertEq(parked, 900e6, "the second crank did not accrue");

        // (b) AUTHORITY GONE. `exec` is its only outbound path and it now
        //     reverts for the previous owner and for a stranger alike, so no
        //     call this contract can originate reaches {claim}.
        rl.renounceOwnership();
        assertEq(rl.owner(), address(0), "renounce did not take");
        vm.expectRevert(bytes("not owner"));
        rl.exec(address(s), abi.encodeWithSelector(ArgusV4HookedSplitter.claim.selector, address(rl)));
        vm.prank(STRANGER);
        vm.expectRevert(bytes("not owner"));
        rl.exec(address(s), abi.encodeWithSelector(ArgusV4HookedSplitter.claim.selector, address(rl)));

        // (c) AND A STRANGER SETTLES IT ANYWAY. This is the whole change.
        uint256 before = address(rl).balance;
        vm.prank(STRANGER);
        s.claim(address(rl));

        assertEq(address(rl).balance - before, 900e18, "the stranded creator was not paid");
        assertEq(s.claimableQuote6(address(rl)), 0, "the credit survived the claim");
        assertEq(s.accountedQuote6(), 0, "the accounting was not released");
    }

    /// @notice The narrow-surface launcher - shape (a) - is paid too.
    /// @dev `ReceiveOnly` is the sibling file's own stranding fixture, imported
    ///      rather than re-declared: `test_C5` there used it to MEASURE the
    ///      stranding, and it is the same contract that is paid here.
    function test_N2b_aReceiveOnlyCreatorIsNoLongerStranded() public {
        ReceiveOnly ro = new ReceiveOnly();
        ArgusV4HookedSplitter s = _cranked(address(ro));

        assertEq(address(ro).balance, 0, "the crank paid it, so claim-only is not in force");
        assertEq(s.claimableQuote6(address(ro)), 900e6, "nothing accrued");

        vm.prank(STRANGER);
        s.claim(address(ro));

        assertEq(address(ro).balance, 900e18, "the receive-only creator is still stranded");
        assertEq(s.claimableQuote6(address(ro)), 0, "the credit survived the claim");
    }

    /*//////////////////////////////////////////////////////////////
        N3 - FULL GAS, WHICH IS HALF THE POINT OF THE HOUSE PATTERN
    //////////////////////////////////////////////////////////////*/

    /// @notice A `receive()` too expensive for the old 100,000-gas push stipend
    ///         is paid at full gas.
    ///
    /// @dev 🔴 THE POSITIVE CONTROL IS THE STIPEND ITSELF, MEASURED IN THE SAME
    ///      RUN RATHER THAN QUOTED. The test makes the identical value call to
    ///      the identical contract with `gas: 100_000` and requires it to FAIL,
    ///      then makes it through {claim} and requires it to succeed. So the
    ///      "full gas" claim is a comparison against the bound it names, not an
    ///      assertion that a payment happened.
    ///
    ///      This is `ArgusTaxProcessor.claim(address)`'s stated purpose in as
    ///      many words: "forwards all gas, so a contract wallet that was too
    ///      expensive for the push still gets paid here."
    function test_N3_aReceiverTooExpensiveForTheOldStipendIsPaidAtFullGas() public {
        ExpensiveReceiver er = new ExpensiveReceiver();
        ArgusV4HookedSplitter s = _cranked(address(er));
        assertEq(s.claimableQuote6(address(er)), 900e6, "nothing accrued");

        // CONTROL: the old stipend cannot pay this contract. Same target, same
        // empty calldata, same value shape - only the gas differs.
        vm.deal(address(this), 1e18);
        (bool stipended,) = address(er).call{value: 1e18, gas: 100_000}("");
        assertFalse(stipended, "INSTRUMENT DEAD: a 100k-gas call paid it, so this is not the expensive class");

        // A cheap receiver under the SAME stipend succeeds - so the control
        // above is measuring the receiver's cost and not a broken call shape.
        ReceiveOnly cheap = new ReceiveOnly();
        (bool cheapOk,) = address(cheap).call{value: 1e18, gas: 100_000}("");
        assertTrue(cheapOk, "INSTRUMENT DEAD: the stipended call fails for everybody");

        uint256 before = address(er).balance;
        vm.prank(STRANGER);
        s.claim(address(er));
        assertEq(address(er).balance - before, 900e18, "full gas did not reach the expensive receiver");
        assertEq(s.claimableQuote6(address(er)), 0, "the credit survived");
    }

    /*//////////////////////////////////////////////////////////////
        N4 - IT REVERTS. IT DOES NOT RE-PARK.
    //////////////////////////////////////////////////////////////*/

    /// @notice A creator that cannot receive at all makes the claim REVERT
    ///         `TransferFailed`, and the credit is left exactly where it was.
    ///
    /// @dev The house pattern's choice, for the house pattern's reason: a
    ///      caller who asked for a specific payout is entitled to learn that it
    ///      did not arrive. Re-parking would return success over a payment that
    ///      never happened.
    ///
    ///      POSITIVE CONTROL, same run: a receivable creator on the same
    ///      fixture claims out, so the revert is a property of the recipient
    ///      and not of the path.
    ///
    ///      NOT FIXED BY THIS CHANGE, AND SAID PLAINLY: this row and the Arc
    ///      native blocklist row both need a `claimTo`, which is a complement
    ///      rather than an alternative - `claimTo` still requires its
    ///      beneficiary to originate a call, so it fixes none of N1-N3.
    function test_N4_aCreatorThatCannotReceiveRevertsAndKeepsTheCredit() public {
        RefusingReceiver rr = new RefusingReceiver();
        ArgusV4HookedSplitter s = _cranked(address(rr));
        uint256 parked = s.claimableQuote6(address(rr));
        assertEq(parked, 900e6, "nothing accrued");

        // A LOW-LEVEL CALL RATHER THAN `vm.expectRevert`, DELIBERATELY. The
        // two failure modes this case has to separate - "it returned success"
        // and "it reverted for some other reason" - both read as one cheatcode
        // message under `expectRevert`, and a mutant that turns the revert into
        // a re-park must be red for the FIRST reason by name. This shape is
        // `RefusingCreator.tryClaim`'s, from the fork stranding suite:
        // attributed, not assumed.
        vm.prank(STRANGER);
        (bool ok, bytes memory err) =
            address(s).call(abi.encodeWithSelector(ArgusV4HookedSplitter.claim.selector, address(rr)));
        assertFalse(ok, "a claim to an account that cannot receive returned success instead of reverting");
        assertEq(
            bytes4(err),
            ArgusV4HookedSplitter.TransferFailed.selector,
            "the claim reverted for a reason other than the failed transfer"
        );

        assertEq(s.claimableQuote6(address(rr)), parked, "a failed claim moved the credit");
        assertEq(s.accountedQuote6(), parked, "a failed claim released the accounting");

        // CONTROL: the same path pays a receivable creator.
        ArgusV4HookedSplitter s2 = _cranked(CREATOR);
        vm.prank(STRANGER);
        s2.claim(CREATOR);
        assertEq(CREATOR.balance, 900e18, "the control was not paid, so the revert says nothing");
    }

    /*//////////////////////////////////////////////////////////////
        N5 - THE EMPTY ACCOUNT, INCLUDING THE ZERO ADDRESS
    //////////////////////////////////////////////////////////////*/

    /// @notice `claim` on an account with no credit reverts `NothingToClaim`,
    ///         and the zero address is exactly such an account.
    ///
    /// @dev THIS IS WHY THERE IS NO ZERO-ADDRESS CHECK, AND IT IS A
    ///      MEASUREMENT RATHER THAN A PREFERENCE. {initialize} rejects a zero
    ///      `creator` and a zero `treasury`, and those two are the only
    ///      addresses either mapping can ever credit, so `claimableQuote6[0]`
    ///      is provably zero and an explicit check would be a branch no state
    ///      can enter. It also costs 39 bytes, measured on this tree:
    ///      17,313 without it, 17,352 with.
    ///      {ArgusTaxProcessor-claim} omits it for the same reason;
    ///      {ArgusDividendTracker-claim} carries one because it writes state
    ///      before reading the balance and there is no such write here.
    ///
    ///      POSITIVE CONTROL: a funded account on the same splitter in the same
    ///      run claims out, so the revert is about the account and not about
    ///      the function being broken.
    function test_N5_anEmptyAccountAndTheZeroAddressBothRevertNothingToClaim() public {
        ArgusV4HookedSplitter s = _cranked(CREATOR);

        vm.prank(STRANGER);
        vm.expectRevert(ArgusV4HookedSplitter.NothingToClaim.selector);
        s.claim(address(0));

        vm.prank(STRANGER);
        vm.expectRevert(ArgusV4HookedSplitter.NothingToClaim.selector);
        s.claim(STRANGER);

        assertEq(s.claimableQuote6(CREATOR), 900e6, "a refused claim moved the funded account");

        // CONTROL: the funded account is payable through the same call.
        vm.prank(STRANGER);
        s.claim(CREATOR);
        assertEq(CREATOR.balance, 900e18, "the control was not paid");
    }

    /*//////////////////////////////////////////////////////////////
        N6 - THE PROPERTY THAT MUST SURVIVE: distribute() IS CLOSED
    //////////////////////////////////////////////////////////////*/

    /// @notice The payout callback CANNOT re-enter {distribute}, so the
    ///         79,679-gas price-manipulation window claim-only closed stays
    ///         closed - and the refusal is the GUARD's, not an accident.
    ///
    /// @dev 🔴 THIS IS THE ONE TEST THAT DECIDES WHETHER THIS CHANGE IS
    ///      ALLOWED TO EXIST. Claim-only bought two properties. This function
    ///      hands one back on purpose - the creator's money can now move on a
    ///      stranger's call - and must hand back NEITHER of the other one: the
    ///      crank must never give creator code an execution window between the
    ///      `sqrtPriceX96` snapshot and the liquidity add sized against it.
    ///
    ///      DRIVEN, NOT REASONED. The creator's `receive()` calls
    ///      {distribute} for real, from inside the value call {claim} makes,
    ///      and reports the outcome instead of reverting - so the claim
    ///      completes and the verdict is a recorded fact rather than an
    ///      inference from a revert.
    ///
    ///      🔴 IT ASSERTS THE SELECTOR, AND THAT IS THE REPAIR. The first
    ///      version asserted only that the re-entrant call did not succeed, and
    ///      an adversarial round showed that "did not succeed" is satisfied by
    ///      an ARITHMETIC PANIC as readily as by the guard: with the zeroing
    ///      moved after the send, `accountedQuote6` is stale against a balance
    ///      that has already fallen, `balanceOf - accountedQuote6` underflows,
    ///      and {distribute} reverts Panic 0x11 for a reason that has nothing to
    ///      do with reentrancy. This test could not tell the two apart, so the
    ///      guard could be deleted and it stayed green. `refusalSelector()`
    ///      makes the refusal say which one it is.
    ///
    ///      🔴 THREE POSITIVE CONTROLS, ALL REQUIRED, ALL IN THIS RUN:
    ///        - the callback ATTEMPTED the call (`attempted`), so a `false`
    ///          verdict is the guard refusing and not the fixture sleeping;
    ///        - the SAME contract calls {distribute} from OUTSIDE a callback in
    ///          the same test and it SUCCEEDS, so `distribute` is reachable by
    ///          this address in general and the refusal is about reentrancy;
    ///        - the splitter is OVER-FUNDED (`_overfund`), so the refusal cannot
    ///          be the splitter having nothing left to move.
    function test_N6_thePayoutCallbackCannotReenterDistribute() public {
        Reenterer re = new Reenterer();
        ArgusV4HookedSplitter s = _cranked(address(re));

        // CONTROL A: this contract CAN crank from outside a callback.
        re.arm(address(s), Reenterer.Mode.NONE);
        vm.deal(address(s), address(s).balance + 1000e18);
        re.exec_distribute(address(s));

        uint256 parked = s.claimableQuote6(address(re));
        assertGt(parked, 0, "nothing accrued");

        // CONTROL C: over-fund AFTER the last crank. A crank spends every
        // unaccounted wei, so over-funding before one is undone by it.
        uint256 payout = _overfund(s, parked);

        re.arm(address(s), Reenterer.Mode.DISTRIBUTE);
        vm.prank(STRANGER);
        try s.claim(address(re)) returns (uint256, uint256) {}
        catch (bytes memory err) {
            emit log_named_bytes("the claim's own revert data", err);
            assertTrue(
                false,
                "the claim itself reverted, so nothing below was measured: the re-entry is not what was refused"
            );
        }

        assertTrue(re.attempted(), "INSTRUMENT DEAD: the callback never tried to re-enter");
        assertFalse(re.succeeded(), "the payout callback re-entered distribute: the window is open again");
        assertEq(
            bytes32(re.refusalSelector()),
            bytes32(REENTRANCY_GUARD),
            "distribute refused the re-entry for the WRONG reason: that is not the reentrancy guard's selector"
        );
        assertEq(address(re).balance, payout, "the claim did not pay");
        assertEq(s.claimableQuote6(address(re)), 0, "the credit survived");
    }

    /*//////////////////////////////////////////////////////////////
        N7 - THE TWO NAMED DEFENCES, EACH VISIBLE ON ITS OWN
    //////////////////////////////////////////////////////////////*/

    /// @notice The payout callback cannot re-enter {claim} either, and BOTH of
    ///         the defences that stop it are observed separately in one run.
    ///
    /// @dev THE VERSION THIS REPLACES COULD SEE NEITHER, AND THAT IS MEASURED
    ///      RATHER THAN SUSPECTED. Its own doc comment claimed "two independent defences,
    ///      one test that can see either of them removed"; an adversarial round
    ///      removed the guard, removed the ordering, and removed both, and the
    ///      test stayed green every time. Two things did that:
    ///
    ///        (a) THE FIXTURE. It held exactly one payout, so the second send
    ///            failed on balance whatever the code did - see {_overfund}.
    ///        (b) THE ASSERTIONS. The ordering is not observable from anything
    ///            asserted AFTER the claim returns: by then the mapping reads
    ///            zero whether it was zeroed before the send or after it. The
    ///            only moment it is observable is while the creator's `receive()`
    ///            is running, and nothing was looking there.
    ///
    ///      So this asserts three separate things, in the order they become
    ///      true, each red under a different mutation:
    ///
    ///        1. THE ORDERING. Read from INSIDE the callback: by the time
    ///           creator code runs, the account's credit is already zero and the
    ///           global `accountedQuote6` has already been released. Red the
    ///           moment either write moves after the send, with the guard fully
    ///           in place.
    ///        2. THE GUARD. The re-entrant {claim} is refused, and refused with
    ///           `ReentrancyGuardReentrantCall` specifically. Red when the guard
    ///           comes off - where the old test stayed green, because with the
    ///           ordering intact the re-entrant read finds zero and the refusal
    ///           becomes `NothingToClaim`. A refusal is not evidence of a guard;
    ///           the SELECTOR is.
    ///        3. THE OUTCOME. Exactly one payout left the splitter, on a balance
    ///           that could have paid two.
    function test_N7_thePayoutCallbackCannotReenterClaim() public {
        Reenterer re = new Reenterer();
        ArgusV4HookedSplitter s = _cranked(address(re));
        uint256 parked = s.claimableQuote6(address(re));
        assertGt(parked, 0, "nothing accrued");

        uint256 accountedBefore = s.accountedQuote6();
        uint256 payout = _overfund(s, parked);

        re.arm(address(s), Reenterer.Mode.CLAIM);
        vm.prank(STRANGER);
        try s.claim(address(re)) returns (uint256, uint256) {}
        catch (bytes memory err) {
            emit log_named_bytes("the claim's own revert data", err);
            assertTrue(
                false,
                "the claim itself reverted, so nothing below was measured: the re-entry is not what was refused"
            );
        }

        assertTrue(re.attempted(), "INSTRUMENT DEAD: the callback never tried to re-enter");

        // 1 - THE ORDERING, seen from inside the send.
        assertEq(
            re.creditSeenInCallback(),
            0,
            "the credit was still owed while creator code ran: the zero-before-send ordering is gone"
        );
        assertEq(
            re.accountedSeenInCallback(),
            accountedBefore - parked,
            "the accounting was not released before the payout callback ran"
        );

        // 2 - THE GUARD, by name.
        assertFalse(re.succeeded(), "the payout callback re-entered claim");
        assertEq(
            bytes32(re.refusalSelector()),
            bytes32(REENTRANCY_GUARD),
            "the re-entrant claim was refused, but NOT by the reentrancy guard: with the guard gone the ordering alone answers NothingToClaim, which is not the same defence"
        );

        // 3 - THE OUTCOME.
        assertEq(address(re).balance, payout, "the account was paid more or less than once");
        assertEq(
            s.accountedQuote6(), accountedBefore - parked, "the accounting was not released exactly once"
        );
    }

    /*//////////////////////////////////////////////////////////////
        N8 - THE THIRD DEFENCE, AND THE ASSERTION NOTHING USED TO MAKE
    //////////////////////////////////////////////////////////////*/

    /// @notice One credit pays exactly once out of a splitter rich enough to
    ///         have paid it twice.
    ///
    /// @dev 🔴 THIS IS THE DRAIN ASSERTION THE TREE DID NOT HAVE. The audit's
    ///      words: "no assertion anywhere in the tree ever observes a double
    ///      payment". {test_N7} does now, but N7 fires on the ordering first, so
    ///      the double payment is never the sentence a reader sees. This case
    ///      exists to BE that sentence: it asserts the outcome and nothing else,
    ///      so when it goes red the message is about money.
    ///
    ///      🔴 AND IT IS WHERE THE THIRD DEFENCE IS GRADED. {claim} carries
    ///      three lines that each independently stop a double payment, and only
    ///      two of them were ever described as defences. The third is
    ///      `accountedQuote6 -= amountUsdc6`, which the natspec and `CF5` both
    ///      describe purely as accounting: with the guard removed AND the
    ///      ordering inverted, a re-entrant claim still cannot drain the
    ///      splitter, because the SECOND decrement of `accountedQuote6`
    ///      underflows and takes the whole transaction with it. Delete that line
    ///      as well and the drain is real - 2x the credit, from an over-funded
    ///      splitter. That is `CF8` in `prove-tests-go-red.mjs`, and this is the
    ///      test it turns red.
    ///
    ///      CONTROL, IN THIS RUN: the splitter's balance before the claim is
    ///      asserted to be at least twice one payout, so "it only paid once" is
    ///      a statement about the contract and not about its wallet.
    function test_N8_oneCreditPaysExactlyOnceOnASplitterThatCouldPayTwice() public {
        Reenterer re = new Reenterer();
        ArgusV4HookedSplitter s = _cranked(address(re));
        uint256 parked = s.claimableQuote6(address(re));
        assertGt(parked, 0, "nothing accrued");

        uint256 payout = _overfund(s, parked);
        uint256 splitterBefore = address(s).balance;
        assertGe(splitterBefore, 2 * payout, "CONTROL DEAD: the splitter could not have paid twice anyway");

        re.arm(address(s), Reenterer.Mode.CLAIM);
        vm.prank(STRANGER);
        try s.claim(address(re)) returns (uint256, uint256) {}
        catch (bytes memory err) {
            emit log_named_bytes("the claim's own revert data", err);
            assertTrue(false, "the claim itself reverted, so no payment was measured at all");
        }

        assertTrue(re.attempted(), "INSTRUMENT DEAD: the callback never tried to re-enter");
        assertEq(address(re).balance, payout, "THE ACCOUNT WAS PAID TWICE OUT OF ONE CREDIT");
        assertEq(
            splitterBefore - address(s).balance,
            payout,
            "MORE THAN ONE PAYOUT LEFT THE SPLITTER FOR ONE CREDIT"
        );
    }

    /*//////////////////////////////////////////////////////////////
        N9 - THE SELECTORS THE TWO CASES ABOVE ARE GRADED ON
    //////////////////////////////////////////////////////////////*/

    /// @notice The refusal selectors N6 and N7 assert against are the ones
    ///         measured on chain.
    ///
    /// @dev {REENTRANCY_GUARD} is a hand-written literal, and a hand-written
    ///      literal asserted against itself proves nothing. This is where it is
    ///      tied to something that can move independently of it: OpenZeppelin's
    ///      own `ReentrancyGuardReentrantCall` declaration, which is the error
    ///      the splitter's `nonReentrant` actually raises. A dependency bump
    ///      that renames or reshapes it fails HERE, in a test whose whole
    ///      subject is the selector, rather than turning N6 and N7 into two
    ///      assertions that agree with each other about the wrong value.
    ///
    ///      `NothingToClaim` is pinned beside it because it is the refusal the
    ///      ordering alone produces once the guard is gone, and N7's whole point
    ///      is that the two are not interchangeable.
    function test_N9_theRefusalSelectorsArePinned() public pure {
        assertEq(
            bytes32(REENTRANCY_GUARD),
            bytes32(ReentrancyGuard.ReentrancyGuardReentrantCall.selector),
            "the reentrancy guard's selector moved: N6 and N7 are grading against a stale literal"
        );
        assertEq(
            bytes32(ArgusV4HookedSplitter.NothingToClaim.selector),
            bytes32(bytes4(0x969bf728)),
            "NothingToClaim's selector moved"
        );
    }

    /*//////////////////////////////////////////////////////////////
        N10 - THE ACCEPTED RISK, MEASURED RATHER THAN ASSERTED AWAY
    //////////////////////////////////////////////////////////////*/

    /// @notice A hostile creator burns its claimer's entire gas budget for
    ///         free, and this test exists to keep that number honest rather
    ///         than to refuse it.
    ///
    /// @dev 🔴 THIS IS A DECISION WRITTEN AS A TEST, NOT A DEFECT UNDER REPAIR.
    ///      Permissionless plus full gas plus reverting compose into a griefing
    ///      vector against whoever volunteers to settle a creator's payout. It
    ///      is accepted, for reasons that are all measurable:
    ///
    ///        - THE CALLER CHOSE TO CALL. Nothing compels a settlement, the
    ///          money can only reach `account`, and the caller was never going
    ///          to be paid either way. The griefer's reachable victim set is
    ///          "parties who choose to settle THIS creator".
    ///        - EVERY ON-CHAIN FIX COSTS THE PROPERTY THE FUNCTION EXISTS FOR.
    ///          A gas stipend here is `CF4`, a mutant that MUST go red - the
    ///          100,000-gas push stipend is precisely what stranded an
    ///          expensive `receive()` and made this function necessary
    ///          ({test_N3}). Capping only when `msg.sender != account` strands
    ///          exactly the class that cannot call, which is the whole
    ///          beneficiary set. There is no bound that is not the old bug.
    ///        - THE FIX THAT WORKS IS OFF CHAIN AND COSTS NOTHING: simulate the
    ///          claim before sending it. A keeper that settles parked balances
    ///          MUST `eth_call` first and skip on failure, or it burns its whole
    ///          per-transaction budget on this creator every cycle, forever.
    ///          That obligation belongs to the keeper action that does not exist
    ///          yet, and this test is where its reason is recorded.
    ///
    ///      🔴 CONTROL IN THE SAME RUN, ON THE SAME INSTRUMENT: an ordinary
    ///      receive-only creator claims out of the same fixture for a tiny
    ///      fraction of the same budget. Without it, a large number here is
    ///      equally consistent with "claims are expensive".
    ///
    ///      The assertion is a wide ratio and not a pinned figure, because the
    ///      exact burn is a property of the EVM's gas schedule and of the
    ///      budget offered, not of this contract. What is being pinned is that
    ///      the burn is unbounded-by-design and enormous next to an honest
    ///      claim - so if a future edit quietly introduces a stipend, this goes
    ///      red beside {test_N3} and says which decision was reversed.
    uint256 internal constant CLAIM_BUDGET = 30_000_000;

    /// @dev One measurement, in its own frame: what a stranger's claim on this
    ///      creator costs the stranger, out of a fixed budget.
    function _claimBurn(address creator) internal returns (uint256 burned, bool ok) {
        ArgusV4HookedSplitter s = _cranked(creator);
        assertGt(s.claimableQuote6(creator), 0, "nothing accrued");
        bytes memory data = abi.encodeWithSelector(ArgusV4HookedSplitter.claim.selector, creator);
        vm.prank(STRANGER);
        uint256 g0 = gasleft();
        (ok,) = address(s).call{gas: CLAIM_BUDGET}(data);
        burned = g0 - gasleft();
    }

    function test_N10_aHostileCreatorBurnsItsClaimersWholeBudgetForFree() public {
        GasBurner burner = new GasBurner();
        (uint256 burned, bool okBurn) = _claimBurn(address(burner));

        ReceiveOnly honest = new ReceiveOnly();
        (uint256 control, bool okHonest) = _claimBurn(address(honest));

        emit log_named_uint("gas burned by the claimer", burned);
        emit log_named_uint("control gas", control);

        assertFalse(okBurn, "the hostile creator's claim SUCCEEDED: it is supposed to revert");
        assertTrue(okHonest, "CONTROL DEAD: the honest creator's claim did not succeed");
        assertEq(address(honest).balance, 900e18, "CONTROL DEAD: the honest creator was not paid");
        assertGt(
            burned, 20 * control, "the grief is no longer unbounded: has a gas stipend been reintroduced?"
        );
        assertGt(burned, CLAIM_BUDGET / 2, "the burner did not consume the budget offered to it");
    }
}
