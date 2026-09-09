// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test, Vm} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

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

/// @dev Re-enters FROM THE PAYOUT CALLBACK, and reports rather than reverting,
///      so the claim completes and the verdict is readable afterwards. Two
///      modes because two properties are at stake: re-entering {distribute} is
///      the price-window question, re-entering {claim} is the double-drain one.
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
    }

    receive() external payable {
        if (mode == Mode.NONE) return;
        attempted = true;
        bytes memory data = mode == Mode.DISTRIBUTE
            ? abi.encodeWithSelector(ArgusV4HookedSplitter.distribute.selector)
            : abi.encodeWithSelector(ArgusV4HookedSplitter.claim.selector, address(this));
        (bool ok,) = splitter.call(data);
        succeeded = ok;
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
    ///         closed.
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
    ///      🔴 TWO POSITIVE CONTROLS, BOTH REQUIRED, BOTH IN THIS RUN:
    ///        - the callback ATTEMPTED the call (`attempted`), so a `false`
    ///          verdict is the guard refusing and not the fixture sleeping;
    ///        - the SAME contract calls {distribute} from OUTSIDE a callback in
    ///          the same test and it SUCCEEDS, so `distribute` is reachable by
    ///          this address in general and the refusal is about reentrancy.
    function test_N6_thePayoutCallbackCannotReenterDistribute() public {
        Reenterer re = new Reenterer();
        ArgusV4HookedSplitter s = _cranked(address(re));

        // CONTROL A: this contract CAN crank from outside a callback.
        re.arm(address(s), Reenterer.Mode.NONE);
        vm.deal(address(s), address(s).balance + 1000e18);
        re.exec_distribute(address(s));

        uint256 parked = s.claimableQuote6(address(re));
        assertGt(parked, 0, "nothing accrued");

        re.arm(address(s), Reenterer.Mode.DISTRIBUTE);
        vm.prank(STRANGER);
        s.claim(address(re));

        assertTrue(re.attempted(), "INSTRUMENT DEAD: the callback never tried to re-enter");
        assertFalse(re.succeeded(), "the payout callback re-entered distribute: the window is open again");
        assertEq(address(re).balance, parked * 1e12, "the claim did not pay");
        assertEq(s.claimableQuote6(address(re)), 0, "the credit survived");
    }

    /// @notice The payout callback cannot re-enter {claim} either, so a
    ///         recursive account cannot be paid twice out of one credit.
    /// @dev The mapping is zeroed before the send, so even without the guard
    ///      the second read would be zero - which is why this asserts the
    ///      BALANCE as well as the flag. Two independent defences, one test
    ///      that can see either of them removed.
    function test_N7_thePayoutCallbackCannotReenterClaim() public {
        Reenterer re = new Reenterer();
        ArgusV4HookedSplitter s = _cranked(address(re));
        uint256 parked = s.claimableQuote6(address(re));
        assertGt(parked, 0, "nothing accrued");

        re.arm(address(s), Reenterer.Mode.CLAIM);
        vm.prank(STRANGER);
        s.claim(address(re));

        assertTrue(re.attempted(), "INSTRUMENT DEAD: the callback never tried to re-enter");
        assertFalse(re.succeeded(), "the payout callback re-entered claim");
        assertEq(address(re).balance, parked * 1e12, "the account was paid more or less than once");
        assertEq(s.accountedQuote6(), 0, "the accounting was not released exactly once");
    }
}
