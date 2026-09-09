// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test, Vm} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {ArgusV4HookedSplitter, SplitterConfig} from "../../src/ArgusV4HookedSplitter.sol";
import {ArgusConstants} from "../../src/types/ArgusTypes.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";

/*//////////////////////////////////////////////////////////////////////////
    THE CREATOR IS CLAIM-ONLY, AND WHAT THAT DID AND DID NOT CHANGE

    `_allocate` used to end its quote branch with `_pushQuote(creator, …)`.
    It now ends with `_accrueQuote(creator, …)`, which sends nothing and
    credits `claimableQuote6`. `claim(address)` is the only way out.

    ⚠️ WRITTEN AGAINST `claim()`, WHICH PAID `msg.sender`. That function was
    REPLACED by `claim(address account)` - permissionless, full gas - because
    a creator that can receive but cannot ORIGINATE a call was stranded by it
    forever. Every case below is updated in place rather than rewritten, and
    the two whose CLAIM changed say so at their own definitions: {test_C2}
    (a stranger used to be refused outright; it may now pay the creator, and
    still cannot pay ITSELF) and {test_C5} (the stranding it measured is
    closed; it now measures that the CUSTODY change survived the fix).
    `test/unit/ArgusV4HookedSplitterClaimFor.t.sol` is where the new
    behaviour is tested; this file keeps measuring what claim-only did to the
    ALLOCATION, which the fix did not touch.

    🔴 THIS IS NOT A SECURITY FIX AND NO TEST HERE CLAIMS IT IS. `_pushQuote`
    already PARKED on failure, on a 100,000 gas stipend, so a creator that
    reverts on receipt could never jam the crank. There is no brick vector to
    remove and this file does not pretend to remove one.

    EVERY CASE HERE IS CONSTRUCTED SO THE NETTING SWAP DOES NOT RUN, and that
    is a property of the fixtures rather than a limitation admitted late.
    `_net` sets `amountIn = qn - needQuote` when it is not selling, and
    `needQuote = value * wQuote / BPS`. So:

      - seed ONLY the quote leg and put the price ABOVE the range, so
        `quoteShareBps == BPS`, and pick an allocation with no burn and no
        token-paid dividend. Then `wQuote == BPS`, `needQuote == qn`,
        `amountIn == 0`.
      - or seed ONLY the token leg with `wQuote == 0` AND `treasuryBps == 0`.
        Then `needQuote == 0` and `amountIn == qn == 0`.

    🔴 THAT SECOND CONSTRUCTION CARRIED NO `treasuryBps` CONDITION WHEN IT
    WAS WRITTEN, AND IT NEEDED ONE FROM THE MOMENT `daaa586` LANDED. The
    treasury became a quote-side claimant, so `_quoteSideWeight` is
    `t + (BPS - t) * wQuote / BPS` and `wQuoteAll >= t` even where every named
    claimant is token-paid. At `t = 1000` the netting must SELL to fund the
    cut, the fake `StateView` cannot serve that swap, and `_capPlan` bails the
    ENTIRE crank - measured: nothing moved, and the token leg sat untouched on
    the splitter. A case built on the old wording would have been asserting
    against a crank that never ran. See {test_C3b}.

    `_capPlan` returns `(false, 0)` on `amountIn == 0` before it touches
    depth, so no PoolManager is reached, nothing is faked about a swap, and
    what is measured is the allocation and the payout - which is the whole of
    what this change touches. What the netting does with these numbers is a
    fork question and is measured by `ReworkV4Splitter3` on a real pool.
//////////////////////////////////////////////////////////////////////////*/

/// @dev Arc's `0x3600` ERC-20 view: the balance it reports IS the native
///      balance, 1e12 apart. Modelled rather than mocked, because
///      `_pushQuote` sends native and `distribute` reads the ERC-20 view, and
///      a fake that let those two disagree would make every number here
///      meaningless.
contract QuoteView {
    function balanceOf(address a) external view returns (uint256) {
        return a.balance / 1e12;
    }

    function approve(address, uint256) external pure returns (bool) {
        return true;
    }

    function transfer(address, uint256) external pure returns (bool) {
        return true;
    }
}

contract FakeToken {
    mapping(address => uint256) public balanceOf;
    address public rewardTracker;

    function setTracker(address t) external {
        rewardTracker = t;
    }

    function mint(address to, uint256 a) external {
        balanceOf[to] += a;
    }

    function transfer(address to, uint256 a) external returns (bool) {
        if (balanceOf[msg.sender] < a) return false;
        balanceOf[msg.sender] -= a;
        balanceOf[to] += a;
        return true;
    }

    function approve(address, uint256) external pure returns (bool) {
        return true;
    }
}

contract FakeTracker {
    address public payoutAsset;
    uint256 public synced;

    constructor(address asset) {
        payoutAsset = asset;
    }

    function syncDeposit() external returns (uint256) {
        synced++;
        return 0;
    }
}

contract FakeStateView {
    uint160 public sqrtPriceX96;

    function set(uint160 p) external {
        sqrtPriceX96 = p;
    }

    function getSlot0(bytes32) external view returns (uint160, int24, uint24, uint24) {
        return (sqrtPriceX96, int24(0), uint24(0), uint24(0));
    }

    function getLiquidity(bytes32) external pure returns (uint128) {
        return 1e18;
    }
}

/// @dev Takes nothing and hands the whole offer back, so the liquidity bucket
///      lands in `pendingPrincipal*` where it can be read exactly.
contract FakeLocker {
    function addLiquidity(uint256 q, uint256 t, uint256)
        external
        pure
        returns (uint128, uint256, uint256)
    {
        return (0, q, t);
    }
}

/// @dev CAN RECEIVE, CANNOT ORIGINATE. No fallback that calls out, no owner,
///      no function that forwards a call anywhere. This is the address class
///      the change strands, and it is a real class: the Portal writes
///      `creator = msg.sender` and does not require an EOA.
contract ReceiveOnly {
    receive() external payable {}
}

contract HookedSplitterCreatorClaimTest is Test {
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

    bytes32 internal constant PAID = keccak256("Paid(address,address,uint256)");
    bytes32 internal constant PAY_FAILED = keccak256("PayFailed(address,address,uint256)");
    bytes32 internal constant ACCRUED = keccak256("Accrued(address,address,uint256)");
    bytes32 internal constant CLAIMED = keccak256("Claimed(address,address,uint256)");

    function setUp() public {
        impl = new ArgusV4HookedSplitter();
        quote = new QuoteView();
        tok = new FakeToken();
        sv = new FakeStateView();
        locker = new FakeLocker();
    }

    function _mk(uint16 treasuryBps, uint16[4] memory alloc, address creator)
        internal
        returns (ArgusV4HookedSplitter s)
    {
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
                treasuryBps: treasuryBps,
                allocation: alloc
            })
        );
        s.bindRange(LO, HI);
    }

    /// @dev Above the range: `quoteShareBps == BPS`, so the liquidity bucket is
    ///      entirely quote-paid and `wQuote + creatorBps` can reach BPS.
    function _priceAbove() internal {
        sv.set(TickMath.getSqrtRatioAtTick(1000));
    }

    /// @dev Below the range: `quoteShareBps == 0`, so `wQuote` is the named
    ///      quote claimants alone and can be driven to zero.
    function _priceBelow() internal {
        sv.set(TickMath.getSqrtRatioAtTick(-1000));
    }

    function _count(Vm.Log[] memory logs, bytes32 topic0, address who)
        internal
        pure
        returns (uint256 n, uint256 amount)
    {
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].topics.length < 3) continue;
            if (logs[i].topics[0] != topic0) continue;
            if (address(uint160(uint256(logs[i].topics[1]))) != who) continue;
            n++;
            amount = abi.decode(logs[i].data, (uint256));
        }
    }

    /*//////////////////////////////////////////////////////////////
        1 - THE PUSH IS GONE, AND THE BRANCH TAKEN IS THE ACCRUAL
    //////////////////////////////////////////////////////////////*/

    /// @notice The creator's share reaches `claimableQuote6` and NOTHING is
    ///         sent to the creator.
    ///
    /// @dev THREE ASSERTIONS AND NOT ONE. "The call did not revert" is not
    ///      evidence: `_pushQuote` does not revert either, on either branch.
    ///      So this asserts (a) the creator's native balance did not move,
    ///      (b) a NON-ZERO amount landed in `claimableQuote6` and in
    ///      `accountedQuote6`, and (c) the log carries `Accrued` and carries
    ///      neither `Paid` nor `PayFailed` for the creator.
    ///
    ///      🔴 THE POSITIVE CONTROL IS IN THE SAME RUN AND ON THE SAME
    ///      INSTRUMENTS. The TREASURY is still pushed, through the same
    ///      `_pushQuote` this test says the creator no longer reaches. Its
    ///      balance moves and its `Paid` is in the same log array. So the
    ///      balance read and the log filter are both shown able to SEE a push
    ///      in the run that reports the creator's absence.
    function test_C1_theCreatorAccruesAndTheTreasuryIsStillPushed() public {
        _priceAbove();
        ArgusV4HookedSplitter s = _mk(1000, [uint16(10_000), 0, 0, 0], CREATOR);
        vm.deal(address(s), 1000e18);

        vm.recordLogs();
        s.distribute();
        Vm.Log[] memory logs = vm.getRecordedLogs();

        // (a) nothing was sent to the creator
        assertEq(CREATOR.balance, 0, "creator was sent quote: the push is still there");

        // (b) a non-zero amount was credited, and both counters moved together
        assertEq(s.claimableQuote6(CREATOR), 900e6, "creator's claimable is not the 90% pot");
        assertEq(s.accountedQuote6(), 900e6, "accountedQuote6 did not track the credit");

        // (c) the branch taken, read off the log rather than inferred
        (uint256 nAcc, uint256 accAmt) = _count(logs, ACCRUED, CREATOR);
        assertEq(nAcc, 1, "no Accrued for the creator");
        assertEq(accAmt, 900e6, "Accrued carried the wrong amount");
        (uint256 nPaid,) = _count(logs, PAID, CREATOR);
        assertEq(nPaid, 0, "the creator was Paid: the push branch still runs");
        (uint256 nFail,) = _count(logs, PAY_FAILED, CREATOR);
        assertEq(nFail, 0, "the creator hit PayFailed: a send was still attempted");

        // POSITIVE CONTROL, same run, same instruments: the treasury IS pushed.
        assertEq(TREASURY.balance, 100e18, "treasury was not pushed its in-kind 10%");
        (uint256 nT, uint256 tAmt) = _count(logs, PAID, TREASURY);
        assertEq(nT, 1, "no Paid for the treasury: the log filter cannot see a push");
        assertEq(tAmt, 100e6, "treasury Paid carried the wrong amount");
    }

    /*//////////////////////////////////////////////////////////////
        2 - claim() PAYS EXACTLY WHAT WAS PARKED, TO NOBODY ELSE
    //////////////////////////////////////////////////////////////*/

    function test_C2_claimPaysExactlyTheParkedAmountAndOnlyTheCreator() public {
        _priceAbove();
        ArgusV4HookedSplitter s = _mk(1000, [uint16(10_000), 0, 0, 0], CREATOR);
        vm.deal(address(s), 1000e18);
        s.distribute();

        uint256 parked = s.claimableQuote6(CREATOR);
        assertEq(parked, 900e6, "fixture drifted");

        // ⚠️ THIS ASSERTION CHANGED WITH `claim(address)` AND THE CHANGE IS
        // NARROWER THAN IT LOOKS. It used to read "A STRANGER GETS NOTHING.
        // Not 'less' - refused", against `claim()`. A stranger can now pay
        // the CREATOR - that is the fix - but it still cannot pay ITSELF, and
        // that is the property this line was always defending. What a
        // permissionless claim gives away is WHO SCHEDULES the payout, never
        // WHO RECEIVES it.
        vm.prank(STRANGER);
        vm.expectRevert(ArgusV4HookedSplitter.NothingToClaim.selector);
        s.claim(STRANGER);
        assertEq(s.claimableQuote6(CREATOR), parked, "a stranger's claim moved the creator's balance");

        uint256 before = CREATOR.balance;
        vm.recordLogs();
        vm.prank(CREATOR);
        (uint256 gotQuote, uint256 gotToken) = s.claim(CREATOR);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(gotQuote, parked, "claim returned the wrong quote figure");
        assertEq(gotToken, 0, "claim returned a token leg the creator never had");
        assertEq(CREATOR.balance - before, 900e18, "claim did not pay 1e12x the 6dp figure");
        assertEq(s.claimableQuote6(CREATOR), 0, "claim did not zero the credit");
        assertEq(s.accountedQuote6(), 0, "claim did not release the accounting");

        (uint256 nC, uint256 cAmt) = _count(logs, CLAIMED, CREATOR);
        assertEq(nC, 1, "no Claimed emitted");
        assertEq(cAmt, parked, "Claimed carried the wrong amount");

        // AND IT IS NOT REPEATABLE.
        vm.prank(CREATOR);
        vm.expectRevert(ArgusV4HookedSplitter.NothingToClaim.selector);
        s.claim(CREATOR);
    }

    /*//////////////////////////////////////////////////////////////
        3 - THE OTHER FOUR BUCKETS ARE UNTOUCHED
    //////////////////////////////////////////////////////////////*/

    /// @notice TREASURY and LIQUIDITY, in the same crank as the creator.
    /// @dev Positive control: the same fixture at a different `treasuryBps`
    ///      moves the treasury's number and the creator's with it, so the
    ///      assertions above are shown to be reading a live quantity rather
    ///      than a constant that would hold whatever the code did.
    function test_C3a_treasuryAndLiquidityAreUnchangedBesideTheAccrual() public {
        _priceAbove();
        ArgusV4HookedSplitter s = _mk(1000, [uint16(4000), 0, 0, 6000], CREATOR);
        vm.deal(address(s), 1000e18);
        s.distribute();

        // treasury: 10% of the arrival, in kind, off the top - unchanged.
        assertEq(TREASURY.balance, 100e18, "treasury cut moved");
        // creator: 40% of the 900e6 pot, accrued.
        assertEq(s.claimableQuote6(CREATOR), 360e6, "creator share moved");
        // liquidity: the remainder, offered to the locker, handed back, parked.
        assertEq(s.pendingPrincipalQuote6(), 540e6, "liquidity remainder moved");
        // conservation: everything owed is accounted, and nothing else is.
        assertEq(s.accountedQuote6(), 900e6, "accounting does not sum to the pot");

        // POSITIVE CONTROL: move the treasury share and every number moves.
        ArgusV4HookedSplitter s2 = _mk(2000, [uint16(4000), 0, 0, 6000], CREATOR);
        vm.deal(address(s2), 1000e18);
        uint256 tBefore = TREASURY.balance;
        s2.distribute();
        assertEq(TREASURY.balance - tBefore, 200e18, "control did not move the treasury cut");
        assertEq(s2.claimableQuote6(CREATOR), 320e6, "control did not move the creator share");
        assertEq(s2.pendingPrincipalQuote6(), 480e6, "control did not move the liquidity share");
    }

    /// @notice BURN and DIVIDEND, on a crank the creator is not part of.
    /// @dev `wQuote == 0` here, so this is the token branch of `_allocate`
    ///      alone - the half of the function the change does not touch.
    ///      Positive control: moving `burnBps` moves the burn and the
    ///      remainder.
    ///
    ///      🔴 `treasuryBps` IS 0 HERE, AND THAT IS LOAD-BEARING RATHER THAN
    ///      TIDY. It was 1000, and the case asserted a 100e18 in-kind treasury
    ///      cut off the token leg. `daaa586` (arc-chain) made the treasury a
    ///      QUOTE-SIDE claimant and deleted `_pushToken(treasury, ...)`, so
    ///      `_quoteSideWeight` is now `t + (BPS - t) * wQuote / BPS` and a
    ///      NON-ZERO `t` makes `wQuoteAll >= t` even when every named claimant
    ///      is token-paid. `needQuote6` is then non-zero on a token-only leg,
    ///      the netting has to SELL to fund it, and the header's second
    ///      construction - "seed ONLY the token leg with `wQuote == 0`, then
    ///      `amountIn == qn == 0`" - stops holding.
    ///
    ///      MEASURED at `t = 1000` after the rebase: `distribute()` moved
    ///      NOTHING AT ALL - treasury 0, DEAD 0, tracker 0, `synced` 0,
    ///      pending 0, and all 1000e18 still on the splitter - because the
    ///      fake `StateView` cannot serve a swap and `_capPlan` bails the whole
    ///      crank. Every assertion below would then have been passing or
    ///      failing against a crank that never ran, which is the silently-green
    ///      shape this branch exists to remove.
    ///
    ///      Setting `t = 0` restores `wQuoteAll == 0` and with it the isolation
    ///      this case is named for. The treasury's own behaviour is not dropped:
    ///      it is measured in {test_C3a} on a quote leg, where the crank runs
    ///      and its positive control fires. What a token-only leg with a live
    ///      treasury really does needs a pool, and belongs to the fork suite.
    function test_C3b_burnAndDividendAreUnchanged() public {
        FakeTracker tr = new FakeTracker(address(tok));
        tok.setTracker(address(tr));
        _priceBelow();

        ArgusV4HookedSplitter s = _mk(0, [uint16(0), 3000, 3000, 4000], CREATOR);
        tok.mint(address(s), 1000e18);
        s.distribute();

        // THE TREASURY IS NEVER PAID IN THE LAUNCHED TOKEN. Not vacuous by
        // `t == 0` alone - `_pushToken(treasury, ...)` no longer exists at any
        // `t`, and {test_C3a} shows the treasury being paid, in quote, at 1000.
        assertEq(tok.balanceOf(TREASURY), 0, "THE TREASURY WAS PAID IN THE LAUNCHED TOKEN");
        // burn: 30% of the whole 1000e18 leg, to DEAD, for real
        assertEq(tok.balanceOf(ArgusConstants.DEAD), 300e18, "burn moved");
        // dividend: 30%, delivered to the tracker and synced
        assertEq(tok.balanceOf(address(tr)), 300e18, "dividend moved");
        assertEq(tr.synced(), 1, "the tracker was not synced");
        // liquidity: the remainder, parked
        assertEq(s.pendingPrincipalToken18(), 400e18, "liquidity remainder moved");
        // the creator is not a claimant on this launch at all
        assertEq(s.claimableQuote6(CREATOR), 0, "the creator accrued on a 0-bps allocation");
        assertEq(s.claimableToken18(CREATOR), 0, "the creator accrued a token leg");
        // AND THE CRANK ACTUALLY RAN. Without this the three zeros above pass
        // just as well against the bailed crank described in the docstring.
        assertEq(tok.balanceOf(address(s)), 400e18, "the crank did not consume the token leg");

        // POSITIVE CONTROL: move the burn share.
        ArgusV4HookedSplitter s2 = _mk(0, [uint16(0), 5000, 3000, 2000], CREATOR);
        tok.mint(address(s2), 1000e18);
        uint256 deadBefore = tok.balanceOf(ArgusConstants.DEAD);
        s2.distribute();
        assertEq(
            tok.balanceOf(ArgusConstants.DEAD) - deadBefore, 500e18, "control did not move the burn"
        );
        assertEq(s2.pendingPrincipalToken18(), 200e18, "control did not move the remainder");
    }

    /*//////////////////////////////////////////////////////////////
        4 - A CREATOR WHO NEVER CLAIMS LOSES NOTHING
    //////////////////////////////////////////////////////////////*/

    function test_C4_threeCranksAccumulateAndOneClaimPaysTheSum() public {
        _priceAbove();
        ArgusV4HookedSplitter s = _mk(1000, [uint16(10_000), 0, 0, 0], CREATOR);

        uint256 expected;
        for (uint256 i; i < 3; i++) {
            vm.deal(address(s), address(s).balance + 1000e18);
            s.distribute();
            expected += 900e6;
            assertEq(s.claimableQuote6(CREATOR), expected, "a crank did not add to the credit");
            assertEq(CREATOR.balance, 0, "a crank paid the creator");
        }

        // 🔴 THE CREDIT IS EXCLUDED FROM THE NEXT CRANK'S REVENUE. A fourth
        // crank with no new arrival must find nothing to do, or the parked
        // credit is being re-split as though it were revenue.
        vm.recordLogs();
        (uint256 q, uint256 t) = s.distribute();
        assertEq(q, 0, "a crank with no new arrival processed the parked credit as revenue");
        assertEq(t, 0, "a crank with no new arrival processed a token leg");
        assertEq(s.claimableQuote6(CREATOR), expected, "an empty crank moved the credit");

        vm.prank(CREATOR);
        s.claim(CREATOR);
        assertEq(CREATOR.balance, 2700e18, "the claim did not pay all three cranks");
        assertEq(s.accountedQuote6(), 0, "accounting left over after a full claim");
    }

    /*//////////////////////////////////////////////////////////////
        5 - THE COST THAT REMAINS: CUSTODY, NOT REACHABILITY
    //////////////////////////////////////////////////////////////*/

    /// @notice A creator that can accept a transfer but cannot originate a call
    ///         is NOT paid by the crank - and is paid by anybody's
    ///         `claim(address)`. The SAME contract in the treasury slot is
    ///         still pushed.
    ///
    /// @dev ⚠️ THIS TEST MEASURED THE STRANDING AND NOW MEASURES ITS ABSENCE.
    ///      IT IS UPDATED IN PLACE, WITH ITS OLD CLAIM WRITTEN OUT, BECAUSE
    ///      THE OLD CLAIM IS THE DEFECT AND A DELETED TEST LEAVES NO RECORD OF
    ///      WHAT WAS FIXED. It used to read: "a creator that can accept a
    ///      transfer but cannot originate a call is now permanently unpaid …
    ///      there is no caller anywhere that can move it: `claim()` pays
    ///      `msg.sender` only, `creator` is written once in `initialize` with
    ///      no setter, and this contract has no owner and no rescue path."
    ///
    ///      🔴 EVERY CLAUSE OF THAT IS STILL TRUE EXCEPT "THERE IS NO CALLER
    ///      ANYWHERE THAT CAN MOVE IT". `creator` is still unchangeable, there
    ///      is still no owner and still no rescue; what changed is that
    ///      `claim` names its beneficiary, so the caller is EVERYBODY.
    ///
    ///      WHAT THIS FILE STILL MEASURES, AND IT IS THE PART THE FIX DID NOT
    ///      TOUCH: the CRANK does not pay the creator. That is the custody
    ///      property claim-only bought and the reason `_accrueQuote` exists;
    ///      only the WITHDRAWAL became reachable. So the three assertions
    ///      below are the same three, with the fourth one inverted.
    ///
    ///      THE CONTROL IS UNCHANGED AND STILL EARNS ITS PLACE. One contract,
    ///      two slots, one run: as TREASURY it is pushed by the same crank, so
    ///      "the creator's balance did not move" is a fact about the creator
    ///      path and not about a fixture that cannot pay anybody.
    function test_C5_aReceiveOnlyCreatorIsNotCrankPaidButIsClaimableByAnybody() public {
        ReceiveOnly ro = new ReceiveOnly();
        _priceAbove();

        ArgusV4HookedSplitter s = _mk(1000, [uint16(10_000), 0, 0, 0], address(ro));
        vm.deal(address(s), 1000e18);
        s.distribute();

        assertEq(address(ro).balance, 0, "the receive-only creator was paid");
        assertEq(s.claimableQuote6(address(ro)), 900e6, "the credit is not there either");

        // A STRANGER CANNOT TAKE IT - the account is named, so claiming
        // "as" the stranger reads the stranger's own empty credit.
        vm.prank(STRANGER);
        vm.expectRevert(ArgusV4HookedSplitter.NothingToClaim.selector);
        s.claim(STRANGER);
        assertEq(s.claimableQuote6(address(ro)), 900e6, "a stranger drained a credit that is not its own");

        // AND A STRANGER CAN SETTLE IT, WHICH IS THE INVERSION. Under
        // `claim()` this line could not exist: no caller reached the money.
        vm.prank(STRANGER);
        s.claim(address(ro));
        assertEq(address(ro).balance, 900e18, "the receive-only creator is still stranded");
        assertEq(s.claimableQuote6(address(ro)), 0, "the credit survived the claim");
        assertEq(STRANGER.balance, 0, "the caller was paid the creator's money");

        // POSITIVE CONTROL: the SAME contract, in the treasury slot, is PUSHED
        // by the crank. So "the crank did not pay the creator" is a property
        // of the creator path, not of an address that cannot receive value.
        //
        // A DELTA, NOT A BALANCE - and that is not pedantry here. This
        // contract now holds the 900e18 it just claimed, so the absolute
        // assertion this line used to carry would read 1000e18 and a reader
        // would have to work out which half was which.
        uint256 roBeforeControl = address(ro).balance;
        ArgusV4HookedSplitter s2 = ArgusV4HookedSplitter(payable(Clones.clone(address(impl))));
        s2.initialize(
            SplitterConfig({
                token: address(tok),
                hook: address(sv),
                locker: address(locker),
                poolManager: address(sv),
                stateView: address(sv),
                quoteAsset: address(quote),
                treasury: address(ro),
                creator: CREATOR,
                poolFee: 10_000,
                tickSpacing: 200,
                quoteIsToken0: false,
                treasuryBps: 1000,
                allocation: [uint16(10_000), 0, 0, 0]
            })
        );
        s2.bindRange(LO, HI);
        vm.deal(address(s2), 1000e18);
        s2.distribute();
        assertEq(
            address(ro).balance - roBeforeControl,
            100e18,
            "the control did not pay a receive-only treasury"
        );
    }
}
