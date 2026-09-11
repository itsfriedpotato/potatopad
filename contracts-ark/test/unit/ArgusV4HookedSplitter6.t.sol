// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test, Vm} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {ArgusV4HookedSplitter, SplitterConfig} from "../../src/ArgusV4HookedSplitter.sol";
import {ArgusV4HookedSplitter6} from "../../src/ArgusV4HookedSplitter6.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {ArgusErrors} from "../../src/types/ArgusTypes.sol";

// Imported, not copied, for `ArgusV4HookedSplitterClaimFor.t.sol`'s reason: two
// copies of a fixture can drift, and then two files measure two different
// splitters while appearing to agree.
import {FakeToken, FakeStateView, FakeLocker} from "./ArgusV4HookedSplitterCreatorClaim.t.sol";
import {RefusingReceiver} from "./ArgusV4HookedSplitterClaimFor.t.sol";

/*//////////////////////////////////////////////////////////////////////////
    PORTAL #6'S SPLITTER PAYS THE QUOTE LEG AS AN ERC-20

    `ArgusV4HookedSplitter6` is Portal #5's splitter with SPEC_PORTAL6.md
    §2.3 applied: `_pushQuote` and `claim` pay through `_transfer`, and there
    is no `receive()`. #5 paid the quote natively at 1e12 the size, which is
    only correct for Arc's `0x3600`.

    🔴 NO CASE HERE USES `QuoteView`. Its `transfer` returns true and moves
    nothing - right for a splitter that pays natively, and exactly wrong for
    this one: a delivery test built on it passes while delivering zero. The
    quotes here keep a real balance sheet (`MockQuote`) or move the real
    native balance (`Usdc3600Mirror`), and every delivery is asserted as a
    balance that moved, never as a call that returned.

    Every case uses the sibling files' no-swap construction: price above the
    range, a quote-only arrival, 10% treasury, 100% creator. `_net`'s
    `amountIn` is then zero, no PoolManager is reached, and what is measured
    is the payout. Arrivals carry an odd tail (`ODD`) so a cut that rounded
    or scaled anywhere would show.

    🔴 EVERY #6 CLONE IS INITIALIZED THROUGH #5'S TYPE AND #5'S STRUCT
    (`_mk6`), because that is the call Portal #6 makes:
    `ArgusV4HookedSplitter(payable(b.splitter)).initialize(SplitterConfig(..))`
    against whatever `splitterImpl` points at. A struct that drifted in the
    copy fails every case in this file, not only the one that names it.
//////////////////////////////////////////////////////////////////////////*/

interface IQuoteReceiver {
    function onQuoteReceived(address from, uint256 amount) external;
}

/// @dev An ERC-20 with a real balance sheet and every failure shape §2.3 has
///      to survive: a `false` return, a revert, a blacklisted recipient, the
///      USDT shape that returns nothing, and a transfer hook that runs the
///      recipient's code.
contract MockQuote {
    enum Mode {
        OK,
        RETURN_FALSE,
        REVERT,
        NO_RETURN,
        CALLBACK
    }

    uint8 public immutable decimals;
    Mode public mode;
    mapping(address => uint256) public balanceOf;
    mapping(address => bool) public blacklisted;

    constructor(uint8 decimals_) {
        decimals = decimals_;
    }

    function setMode(Mode m) external {
        mode = m;
    }

    function setBlacklisted(address a, bool b) external {
        blacklisted[a] = b;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address, uint256) external pure returns (bool) {
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        Mode m = mode;
        if (m == Mode.REVERT) revert("MockQuote: paused");
        // Circle's `Blacklistable` shape: it REVERTS, it does not return false.
        if (blacklisted[to]) revert("Blacklistable: account is blacklisted");
        // Nothing moves on a `false`. A token that returned false AND moved the
        // money would turn "parked" into a double payment, and that is a
        // different defect from the one under test.
        if (m == Mode.RETURN_FALSE) return false;

        require(balanceOf[msg.sender] >= amount, "MockQuote: balance");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;

        if (m == Mode.CALLBACK && to.code.length != 0) IQuoteReceiver(to).onQuoteReceived(msg.sender, amount);
        if (m == Mode.NO_RETURN) {
            assembly ("memory-safe") {
                return(0, 0)
            }
        }
        return true;
    }
}

/// @dev Arc's `0x3600`, etched at its real address and modelling BOTH halves:
///      `balanceOf` IS the native balance 1e12 apart, and `transfer` MOVES the
///      native balance without running the recipient's code - which is what
///      C-19 measured on the PoolManager, a contract with no `receive()` that
///      takes `0x3600` credits in successful transactions. The move is made
///      with `deal` because a contract cannot debit another account's native
///      balance any other way; on Arc the two views are one ledger, so the
///      bookkeeping is the same.
contract Usdc3600Mirror {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function balanceOf(address a) external view returns (uint256) {
        return a.balance / 1e12;
    }

    function approve(address, uint256) external pure returns (bool) {
        return true;
    }

    function transfer(address to, uint256 amount6) external returns (bool) {
        uint256 wei18 = amount6 * 1e12;
        require(msg.sender.balance >= wei18, "Usdc3600Mirror: balance");
        VM.deal(msg.sender, msg.sender.balance - wei18);
        VM.deal(to, to.balance + wei18);
        return true;
    }
}

/// @dev A recipient behind a token transfer hook. ClaimFor's `Reenterer`
///      shape moved from `receive()` to the hook, because #6 has no native
///      send to hang it on: it re-enters {claim} from inside the payout,
///      reports instead of reverting, and reads the splitter from inside the
///      callback, the only moment the zero-before-send ordering is visible.
///      Unarmed, it only counts that its code ran.
contract HookedRecipient is IQuoteReceiver {
    address public splitter;
    uint256 public calls;
    bool public attempted;
    bool public succeeded;
    bytes public refusal;
    uint256 public creditSeenInCallback = type(uint256).max;

    function arm(address s) external {
        splitter = s;
    }

    function onQuoteReceived(address, uint256) external {
        calls++;
        if (splitter == address(0) || calls > 1) return;
        creditSeenInCallback = ArgusV4HookedSplitter6(splitter).claimableQuote6(address(this));
        attempted = true;
        (bool ok, bytes memory ret) =
            splitter.call(abi.encodeCall(ArgusV4HookedSplitter6.claim, (address(this))));
        succeeded = ok;
        refusal = ret;
    }
}

contract HookedSplitter6Test is Test {
    ArgusV4HookedSplitter6 internal impl6;
    ArgusV4HookedSplitter internal impl5;
    FakeToken internal tok;
    FakeStateView internal sv;
    FakeLocker internal locker;

    address internal constant TREASURY = address(0x7EA5);
    address internal constant CREATOR = address(0xC0DE);
    address internal constant STRANGER = address(0x57AA);

    int24 internal constant LO = -200;
    int24 internal constant HI = 200;

    /// @dev The tail on every arrival. Not a multiple of ten, so the treasury's
    ///      floored 10% and the creator's remainder both carry it visibly.
    uint256 internal constant ODD = 7;

    bytes32 internal constant PAID = keccak256("Paid(address,address,uint256)");
    bytes32 internal constant PAY_FAILED = keccak256("PayFailed(address,address,uint256)");
    bytes32 internal constant CLAIMED = keccak256("Claimed(address,address,uint256)");

    enum Failure {
        RETURN_FALSE,
        REVERT,
        BLACKLIST
    }

    function setUp() public {
        impl6 = new ArgusV4HookedSplitter6();
        impl5 = new ArgusV4HookedSplitter();
        tok = new FakeToken();
        sv = new FakeStateView();
        locker = new FakeLocker();
        // Above the range: the liquidity bucket is quote-only, so with a
        // quote-only arrival the netting swap's `amountIn` is zero.
        sv.set(TickMath.getSqrtRatioAtTick(1000));
    }

    // ------------------------------------------------------------ fixtures --

    function _cfg(address quote, address treasury, address creator) internal view returns (SplitterConfig memory) {
        return SplitterConfig({
            token: address(tok),
            hook: address(sv),
            locker: address(locker),
            poolManager: address(sv),
            stateView: address(sv),
            quoteAsset: quote,
            treasury: treasury,
            creator: creator,
            poolFee: 10_000,
            tickSpacing: 200,
            quoteIsToken0: false,
            treasuryBps: 1000,
            allocation: [uint16(10_000), 0, 0, 0]
        });
    }

    /// @dev Portal #6's call path. See the header.
    function _mk6(address quote, address treasury, address creator) internal returns (ArgusV4HookedSplitter6) {
        address clone = Clones.clone(address(impl6));
        ArgusV4HookedSplitter(payable(clone)).initialize(_cfg(quote, treasury, creator));
        ArgusV4HookedSplitter(payable(clone)).bindRange(LO, HI);
        return ArgusV4HookedSplitter6(clone);
    }

    function _mk5(address quote, address treasury, address creator) internal returns (ArgusV4HookedSplitter s) {
        s = ArgusV4HookedSplitter(payable(Clones.clone(address(impl5))));
        s.initialize(_cfg(quote, treasury, creator));
        s.bindRange(LO, HI);
    }

    function _cut(uint256 arrival) internal pure returns (uint256) {
        return arrival * 1000 / 10_000;
    }

    function _arm(MockQuote q, Failure f, address victim) internal {
        if (f == Failure.RETURN_FALSE) q.setMode(MockQuote.Mode.RETURN_FALSE);
        else if (f == Failure.REVERT) q.setMode(MockQuote.Mode.REVERT);
        else q.setBlacklisted(victim, true);
    }

    function _disarm(MockQuote q, address victim) internal {
        q.setMode(MockQuote.Mode.OK);
        q.setBlacklisted(victim, false);
    }

    function _logged(Vm.Log[] memory logs, bytes32 topic0, address to, address currency)
        internal
        pure
        returns (uint256 n, uint256 amount)
    {
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].topics.length < 3 || logs[i].topics[0] != topic0) continue;
            if (address(uint160(uint256(logs[i].topics[1]))) != to) continue;
            if (address(uint160(uint256(logs[i].topics[2]))) != currency) continue;
            n++;
            amount = abi.decode(logs[i].data, (uint256));
        }
    }

    function _eq(string memory a, string memory b) internal pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }

    /*//////////////////////////////////////////////////////////////
        D - _pushQuote DELIVERS THE EXACT AMOUNT, AT 6 AND 18 DECIMALS
    //////////////////////////////////////////////////////////////*/

    /// @dev Delivery is a BALANCE THAT MOVED, by the exact cut, in the quote's
    ///      own units - no 1e12 anywhere. Conservation is asserted to the unit
    ///      beside it: delivered plus still-owed is the whole arrival.
    function _deliversExactly(uint8 dec) internal {
        uint256 arrival = 1000 * 10 ** dec + ODD;
        uint256 cut = _cut(arrival);
        MockQuote q = new MockQuote(dec);
        ArgusV4HookedSplitter6 s = _mk6(address(q), TREASURY, CREATOR);
        q.mint(address(s), arrival);

        vm.recordLogs();
        (uint256 processed,) = s.distribute();
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(processed, arrival, "the crank did not process the whole arrival");
        assertEq(q.balanceOf(TREASURY), cut, "the treasury did not receive exactly its cut in the quote's units");
        (uint256 n, uint256 logged) = _logged(logs, PAID, TREASURY, address(q));
        assertEq(n, 1, "no Paid for the treasury in the quote");
        assertEq(logged, cut, "Paid names a different amount from the one delivered");
        (n,) = _logged(logs, PAY_FAILED, TREASURY, address(q));
        assertEq(n, 0, "PayFailed on a push that delivered");
        assertEq(s.claimableQuote6(TREASURY), 0, "a delivered push was also parked");

        assertEq(s.claimableQuote6(CREATOR), arrival - cut, "the creator did not accrue the remainder");
        assertEq(s.accountedQuote6(), arrival - cut, "the accounting is not exactly what is still owed");
        assertEq(q.balanceOf(address(s)), arrival - cut, "the splitter holds more or less than it owes");
        assertEq(address(s).balance, 0, "native moved on an ERC-20 payout");
    }

    function test_D1_pushQuoteDeliversTheExactAmountAt6Decimals() public {
        _deliversExactly(6);
    }

    function test_D2_pushQuoteDeliversTheExactAmountAt18Decimals() public {
        _deliversExactly(18);
    }

    /// @notice The USDT shape - `transfer` returns no data - is a payment, not
    ///         a failure. `_transfer` has always read empty returndata as
    ///         success; this pins that it still reaches the quote leg.
    function test_D3_aQuoteThatReturnsNothingIsPaidNotParked() public {
        MockQuote q = new MockQuote(6);
        q.setMode(MockQuote.Mode.NO_RETURN);
        ArgusV4HookedSplitter6 s = _mk6(address(q), TREASURY, CREATOR);
        q.mint(address(s), 1000e6);

        s.distribute();
        assertEq(q.balanceOf(TREASURY), 100e6, "a no-return transfer was not delivered");
        assertEq(s.claimableQuote6(TREASURY), 0, "a no-return transfer was parked as a failure");

        vm.prank(STRANGER);
        s.claim(CREATOR);
        assertEq(q.balanceOf(CREATOR), 900e6, "a no-return transfer did not pay the claim");
    }

    /*//////////////////////////////////////////////////////////////
        P - A FAILING TRANSFER PARKS; THE DISTRIBUTION DOES NOT REVERT
    //////////////////////////////////////////////////////////////*/

    /// @dev One quote transfer happens in this crank - the treasury's - and it
    ///      fails. The crank must still return, the amount must land in
    ///      `claimableQuote6` and `accountedQuote6` exactly as #5's failed send
    ///      parked it, the creator's bucket must be untouched by the failure,
    ///      and the next crank must not split the parked money again.
    ///
    ///      RECOVERY IS THE POSITIVE CONTROL: once the quote will move, `claim`
    ///      pays the parked amount to the unit, so "parked" is shown to be money
    ///      that can leave and not money that vanished.
    function _parks(uint8 dec, Failure f) internal {
        uint256 arrival = 1000 * 10 ** dec + ODD;
        uint256 cut = _cut(arrival);
        MockQuote q = new MockQuote(dec);
        ArgusV4HookedSplitter6 s = _mk6(address(q), TREASURY, CREATOR);
        q.mint(address(s), arrival);
        _arm(q, f, TREASURY);

        // A LOW-LEVEL CALL, so "the crank reverted" fails on its own sentence.
        vm.recordLogs();
        (bool ok,) = address(s).call(abi.encodeCall(ArgusV4HookedSplitter6.distribute, ()));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertTrue(ok, "one failing recipient reverted the whole distribution");

        assertEq(q.balanceOf(TREASURY), 0, "the failed transfer moved money");
        assertEq(s.claimableQuote6(TREASURY), cut, "the failed push was not parked to claimableQuote6");
        (uint256 n, uint256 logged) = _logged(logs, PAY_FAILED, TREASURY, address(q));
        assertEq(n, 1, "no PayFailed for the parked push");
        assertEq(logged, cut, "PayFailed names a different amount from the one parked");
        (n,) = _logged(logs, PAID, TREASURY, address(q));
        assertEq(n, 0, "Paid emitted for a push that failed");

        assertEq(s.claimableQuote6(CREATOR), arrival - cut, "the failure jammed the creator's accrual");
        assertEq(s.accountedQuote6(), arrival, "parked plus accrued is not exactly the arrival");
        assertEq(q.balanceOf(address(s)), arrival, "the splitter does not still hold what it owes");

        (uint256 again,) = s.distribute();
        assertEq(again, 0, "the parked amount was split again as new revenue");

        _disarm(q, TREASURY);
        vm.prank(STRANGER);
        (uint256 got,) = s.claim(TREASURY);
        assertEq(got, cut, "claim returned a different figure from the one parked");
        assertEq(q.balanceOf(TREASURY), cut, "claim did not deliver the parked amount");
        assertEq(s.claimableQuote6(TREASURY), 0, "the parked credit survived its claim");
        assertEq(s.accountedQuote6(), arrival - cut, "claim released more or less than it paid");
    }

    function test_P1_aTransferReturningFalseParks() public {
        _parks(6, Failure.RETURN_FALSE);
        _parks(18, Failure.RETURN_FALSE);
    }

    function test_P2_aRevertingTransferParks() public {
        _parks(6, Failure.REVERT);
        _parks(18, Failure.REVERT);
    }

    function test_P3_aBlacklistedTreasuryParks() public {
        _parks(6, Failure.BLACKLIST);
        _parks(18, Failure.BLACKLIST);
    }

    /*//////////////////////////////////////////////////////////////
        C - claim PAYS THE PARKED AMOUNT, OR REVERTS TransferFailed
    //////////////////////////////////////////////////////////////*/

    function _claimPays(uint8 dec) internal {
        uint256 arrival = 1000 * 10 ** dec + ODD;
        uint256 owed = arrival - _cut(arrival);
        MockQuote q = new MockQuote(dec);
        ArgusV4HookedSplitter6 s = _mk6(address(q), TREASURY, CREATOR);
        q.mint(address(s), arrival);
        s.distribute();
        assertEq(s.claimableQuote6(CREATOR), owed, "fixture drifted");

        vm.recordLogs();
        vm.prank(STRANGER);
        (uint256 gotQuote, uint256 gotToken) = s.claim(CREATOR);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(gotQuote, owed, "claim returned the wrong quote figure");
        assertEq(gotToken, 0, "claim returned a token leg nobody was owed");
        assertEq(q.balanceOf(CREATOR), owed, "the account was not paid exactly its credit");
        assertEq(q.balanceOf(STRANGER), 0, "the caller was paid");
        assertEq(s.claimableQuote6(CREATOR), 0, "the credit was not zeroed");
        assertEq(s.accountedQuote6(), 0, "the accounting was not released");
        assertEq(q.balanceOf(address(s)), 0, "the splitter kept part of a paid credit");
        (uint256 n, uint256 logged) = _logged(logs, CLAIMED, CREATOR, address(q));
        assertEq(n, 1, "no Claimed naming the account and the quote");
        assertEq(logged, owed, "Claimed names a different amount");

        vm.expectRevert(ArgusV4HookedSplitter6.NothingToClaim.selector);
        s.claim(CREATOR);
    }

    function test_C1_claimPaysTheParkedAmountAt6Decimals() public {
        _claimPays(6);
    }

    function test_C2_claimPaysTheParkedAmountAt18Decimals() public {
        _claimPays(18);
    }

    /// @dev REVERTS, DOES NOT RE-PARK, and leaves the credit and the accounting
    ///      exactly where they were. The selector is asserted from a low-level
    ///      call rather than `expectRevert`, #5's `test_N4` shape, so a mutant
    ///      that re-parks fails on "returned success" by name.
    ///
    ///      CONTROL, same run: the same account on the same splitter is paid
    ///      once the quote is restored, so the revert is the transfer's.
    function _claimReverts(uint8 dec, Failure f) internal {
        uint256 arrival = 1000 * 10 ** dec + ODD;
        uint256 owed = arrival - _cut(arrival);
        MockQuote q = new MockQuote(dec);
        ArgusV4HookedSplitter6 s = _mk6(address(q), TREASURY, CREATOR);
        q.mint(address(s), arrival);
        s.distribute();
        _arm(q, f, CREATOR);

        vm.prank(STRANGER);
        (bool ok, bytes memory err) = address(s).call(abi.encodeCall(ArgusV4HookedSplitter6.claim, (CREATOR)));
        assertFalse(ok, "a claim whose transfer failed returned success");
        assertEq(
            bytes4(err),
            ArgusV4HookedSplitter6.TransferFailed.selector,
            "the claim reverted for a reason other than the failed transfer"
        );
        assertEq(s.claimableQuote6(CREATOR), owed, "a failed claim moved the credit");
        assertEq(s.accountedQuote6(), owed, "a failed claim released the accounting");
        assertEq(q.balanceOf(CREATOR), 0, "a failed claim paid something");

        _disarm(q, CREATOR);
        vm.prank(STRANGER);
        s.claim(CREATOR);
        assertEq(q.balanceOf(CREATOR), owed, "the control was not paid, so the revert says nothing");
    }

    function test_C3_claimRevertsTransferFailedWhenTheQuoteReturnsFalse() public {
        _claimReverts(6, Failure.RETURN_FALSE);
        _claimReverts(18, Failure.RETURN_FALSE);
    }

    function test_C4_claimRevertsTransferFailedWhenTheQuoteReverts() public {
        _claimReverts(6, Failure.REVERT);
        _claimReverts(18, Failure.REVERT);
    }

    function test_C5_claimRevertsTransferFailedWhenTheAccountIsBlacklisted() public {
        _claimReverts(6, Failure.BLACKLIST);
        _claimReverts(18, Failure.BLACKLIST);
    }

    /*//////////////////////////////////////////////////////////////
        N - NATIVE VALUE IS REFUSED
    //////////////////////////////////////////////////////////////*/

    /// @notice A plain native send to the clone or the implementation, and
    ///         value attached to a real entry point, all revert.
    /// @dev CONTROL, same sender, same send: #5 accepts it. So the refusal is
    ///      the missing `receive()` and not the shape of the call.
    function test_N1_nativeValueIsRefused() public {
        MockQuote q = new MockQuote(6);
        ArgusV4HookedSplitter6 s = _mk6(address(q), TREASURY, CREATOR);
        vm.deal(address(this), 4 ether);

        (bool plain,) = address(s).call{value: 1 ether}("");
        assertFalse(plain, "the clone accepted a plain native send");
        (bool toImpl,) = address(impl6).call{value: 1 ether}("");
        assertFalse(toImpl, "the implementation accepted a plain native send");
        (bool withCall,) = address(s).call{value: 1 ether}(abi.encodeCall(ArgusV4HookedSplitter6.distribute, ()));
        assertFalse(withCall, "a non-payable entry point accepted value");
        assertEq(address(s).balance, 0, "native reached the splitter");
        assertEq(address(this).balance, 4 ether, "a refused send did not come back");

        ArgusV4HookedSplitter s5 = _mk5(address(q), TREASURY, CREATOR);
        (bool ok5,) = address(s5).call{value: 1 ether}("");
        assertTrue(ok5, "CONTROL DEAD: #5 refused the same send");
        assertEq(address(s5).balance, 1 ether, "CONTROL DEAD: #5 did not keep the send");
    }

    /// @notice The compiled ABI has no `receive`, no `fallback` and no payable
    ///         function. The splitter-side sibling of
    ///         `HookedPortalUnlockSurface.test_HP2`'s `receiveOrFallback == 0`,
    ///         which SPEC_PORTAL6.md §2.3 asks for.
    /// @dev CONTROL: the same walk over #5's artifact finds exactly one
    ///      `receive`, so the walk can see the thing it reports absent.
    function test_N2_theAbiHasNoReceiveNoFallbackAndNothingPayable() public view {
        (uint256 rf6, uint256 payables6, uint256 functions6) =
            _walk("out/ArgusV4HookedSplitter6.sol/ArgusV4HookedSplitter6.json");
        (uint256 rf5, uint256 payables5,) = _walk("out/ArgusV4HookedSplitter.sol/ArgusV4HookedSplitter.json");

        assertEq(rf5, 1, "CONTROL DEAD: the walk did not find #5's receive()");
        assertEq(payables5, 0, "CONTROL DRIFT: #5 has a payable function");
        assertGt(functions6, 20, "CONTROL DEAD: the walk saw almost none of the ABI");

        assertEq(rf6, 0, "the #6 splitter has a receive() or fallback()");
        assertEq(payables6, 0, "the #6 splitter has a payable entry point");
    }

    function _walk(string memory path)
        internal
        view
        returns (uint256 receiveOrFallback, uint256 payables, uint256 functions)
    {
        string memory json = vm.readFile(path);
        // By index: the cheatcode refuses a `[*]` filter. `stateMutability` is
        // read only on functions, where it always exists.
        for (uint256 i;; ++i) {
            string memory at = string.concat(".abi[", vm.toString(i), "]");
            if (!vm.keyExistsJson(json, at)) break;
            string memory kind = vm.parseJsonString(json, string.concat(at, ".type"));
            if (_eq(kind, "receive") || _eq(kind, "fallback")) {
                receiveOrFallback++;
                continue;
            }
            if (!_eq(kind, "function")) continue;
            functions++;
            if (_eq(vm.parseJsonString(json, string.concat(at, ".stateMutability")), "payable")) payables++;
        }
    }

    /*//////////////////////////////////////////////////////////////
        U - UNDER 0x3600 THE AMOUNTS ARE #5'S, TO THE WEI
    //////////////////////////////////////////////////////////////*/

    /// @dev Etches the mirror at `ArgusUnits.USDC` and checks THE MIRROR FIRST:
    ///      one transfer through it must move the native balance 1e12 apart on
    ///      both sides and agree with its own view, or a broken mirror would
    ///      read as a passing differential below.
    function _etchUsdc() internal returns (address usdc) {
        usdc = ArgusUnits.USDC;
        vm.etch(usdc, address(new Usdc3600Mirror()).code);

        address a = address(0xA11CE);
        address b = address(0xB0B);
        vm.deal(a, 5e18);
        vm.prank(a);
        assertTrue(IERC20(usdc).transfer(b, 2e6), "MIRROR DEAD: transfer returned false");
        assertEq(a.balance, 3e18, "MIRROR DEAD: the sender's native balance did not fall 1e12x");
        assertEq(b.balance, 2e18, "MIRROR DEAD: the recipient's native balance did not rise 1e12x");
        assertEq(IERC20(usdc).balanceOf(a), a.balance / 1e12, "MIRROR DEAD: the view disagrees with the sender");
        assertEq(IERC20(usdc).balanceOf(b), b.balance / 1e12, "MIRROR DEAD: the view disagrees with the recipient");
        vm.deal(a, 0);
        vm.deal(b, 0);
    }

    /// @notice The same arrival through #5 (native send) and #6 (ERC-20
    ///         transfer) on a `0x3600` quote pays the treasury and the creator
    ///         the same native wei.
    /// @dev ABSOLUTE FIGURES BESIDE THE COMPARISON, so two equally wrong
    ///      answers cannot pass as agreement. Funded with `deal` because under
    ///      `0x3600` the native balance IS the quote balance.
    function test_U1_underUsdc3600SixPaysExactlyWhatFivePaid() public {
        address usdc = _etchUsdc();
        uint256 arrival18 = 1000e18 + ODD * 1e12;

        ArgusV4HookedSplitter s5 = _mk5(usdc, TREASURY, CREATOR);
        vm.deal(address(s5), arrival18);
        s5.distribute();
        uint256 treasury5 = TREASURY.balance;
        vm.prank(STRANGER);
        s5.claim(CREATOR);
        uint256 creator5 = CREATOR.balance;
        vm.deal(TREASURY, 0);
        vm.deal(CREATOR, 0);

        ArgusV4HookedSplitter6 s6 = _mk6(usdc, TREASURY, CREATOR);
        vm.deal(address(s6), arrival18);
        s6.distribute();
        uint256 treasury6 = TREASURY.balance;
        vm.prank(STRANGER);
        s6.claim(CREATOR);
        uint256 creator6 = CREATOR.balance;

        assertEq(treasury6, treasury5, "the treasury was paid a different amount from #5");
        assertEq(creator6, creator5, "the creator was paid a different amount from #5");
        assertEq(treasury5, 100e18, "#5's treasury figure drifted");
        assertEq(creator5, 900e18 + ODD * 1e12, "#5's creator figure drifted");
        assertEq(address(s5).balance, 0, "#5 kept money it paid out");
        assertEq(address(s6).balance, 0, "#6 kept money it paid out");
    }

    /// @notice A treasury and a creator with NO `receive()` are paid by #6
    ///         under `0x3600`, where #5 parks the one and reverts the other.
    /// @dev The #5 half is the control and #5's own `test_N4`, re-measured in
    ///      this run so the comparison is one run and not two files.
    function test_U2_underUsdc3600ARecipientWithNoReceiveIsPaid() public {
        address usdc = _etchUsdc();
        RefusingReceiver tr = new RefusingReceiver();
        RefusingReceiver cr = new RefusingReceiver();

        ArgusV4HookedSplitter s5 = _mk5(usdc, address(tr), address(cr));
        vm.deal(address(s5), 1000e18);
        s5.distribute();
        assertEq(address(tr).balance, 0, "CONTROL DEAD: #5 paid a treasury with no receive()");
        assertEq(s5.claimableQuote6(address(tr)), 100e6, "CONTROL DEAD: #5 did not park the treasury");
        vm.prank(STRANGER);
        (bool ok5,) = address(s5).call(abi.encodeCall(ArgusV4HookedSplitter.claim, (address(cr))));
        assertFalse(ok5, "CONTROL DEAD: #5 paid a creator with no receive()");

        ArgusV4HookedSplitter6 s6 = _mk6(usdc, address(tr), address(cr));
        vm.deal(address(s6), 1000e18);
        s6.distribute();
        assertEq(address(tr).balance, 100e18, "#6 did not pay a treasury with no receive()");
        assertEq(s6.claimableQuote6(address(tr)), 0, "#6 parked a push the quote could deliver");
        vm.prank(STRANGER);
        s6.claim(address(cr));
        assertEq(address(cr).balance, 900e18, "#6 did not pay a creator with no receive()");
    }

    /*//////////////////////////////////////////////////////////////
        A - THE ABI PORTAL #6 AND THE KEEPER READ IS #5'S
    //////////////////////////////////////////////////////////////*/

    /// @notice Every external signature is #5's, one for one, and the ones the
    ///         keeper and Portal #6 depend on are pinned by name.
    /// @dev The `...Quote6` names stay (SPEC_PORTAL6.md §2.3): the keeper reads
    ///      `claimableQuote6` by selector. A rename shows up here first.
    function test_A1_everyExternalSignatureIsFivesExactly() public view {
        string[] memory k6 = vm.parseJsonKeys(
            vm.readFile("out/ArgusV4HookedSplitter6.sol/ArgusV4HookedSplitter6.json"), ".methodIdentifiers"
        );
        string[] memory k5 = vm.parseJsonKeys(
            vm.readFile("out/ArgusV4HookedSplitter.sol/ArgusV4HookedSplitter.json"), ".methodIdentifiers"
        );
        assertGt(k5.length, 20, "CONTROL DEAD: #5's method list is nearly empty");
        assertEq(k6.length, k5.length, "#6 adds or drops an external function");
        for (uint256 i; i < k5.length; i++) {
            assertEq(k6[i], k5[i], "an external signature differs from #5's");
        }

        assertEq(ArgusV4HookedSplitter6.initialize.selector, ArgusV4HookedSplitter.initialize.selector, "initialize");
        assertEq(ArgusV4HookedSplitter6.bindRange.selector, ArgusV4HookedSplitter.bindRange.selector, "bindRange");
        assertEq(ArgusV4HookedSplitter6.distribute.selector, ArgusV4HookedSplitter.distribute.selector, "distribute");
        assertEq(ArgusV4HookedSplitter6.claim.selector, ArgusV4HookedSplitter.claim.selector, "claim");
        // Getters through an instance: a public variable's selector is not
        // reachable through the contract's type name.
        assertEq(impl6.accountedQuote6.selector, impl5.accountedQuote6.selector, "accountedQuote6");
        assertEq(impl6.claimableQuote6.selector, impl5.claimableQuote6.selector, "claimableQuote6");
        assertEq(
            ArgusV4HookedSplitter6.Distributed.selector, ArgusV4HookedSplitter.Distributed.selector, "Distributed"
        );
        assertEq(ArgusV4HookedSplitter6.Paid.selector, ArgusV4HookedSplitter.Paid.selector, "Paid");
        assertEq(ArgusV4HookedSplitter6.PayFailed.selector, ArgusV4HookedSplitter.PayFailed.selector, "PayFailed");
        assertEq(ArgusV4HookedSplitter6.Claimed.selector, ArgusV4HookedSplitter.Claimed.selector, "Claimed");
        assertEq(ArgusV4HookedSplitter6.Accrued.selector, ArgusV4HookedSplitter.Accrued.selector, "Accrued");
    }

    /// @notice Initialized through #5's type and struct - Portal #6's exact
    ///         call - every field lands in the slot it names.
    /// @dev Every address distinct and every allocation cell distinct, so a
    ///      field that moved in the copied struct reads back as the wrong
    ///      value rather than as an identical neighbour.
    function test_A2_initializedThroughPortalSixsCallEveryFieldLands() public {
        MockQuote q = new MockQuote(18);
        SplitterConfig memory cfg = SplitterConfig({
            token: address(tok),
            hook: address(0x400C),
            locker: address(0x10C4),
            poolManager: address(0x9A11),
            stateView: address(0x57A7),
            quoteAsset: address(q),
            treasury: TREASURY,
            creator: CREATOR,
            poolFee: 10_000,
            tickSpacing: 200,
            quoteIsToken0: true,
            treasuryBps: 700,
            allocation: [uint16(4000), 3000, 2000, 1000]
        });
        address clone = Clones.clone(address(impl6));
        ArgusV4HookedSplitter(payable(clone)).initialize(cfg);
        ArgusV4HookedSplitter6 s = ArgusV4HookedSplitter6(clone);

        assertEq(s.portal(), address(this), "portal");
        assertEq(s.token(), address(tok), "token");
        assertEq(s.hook(), address(0x400C), "hook");
        assertEq(s.locker(), address(0x10C4), "locker");
        assertEq(s.poolManager(), address(0x9A11), "poolManager");
        assertEq(s.stateView(), address(0x57A7), "stateView");
        assertEq(s.quoteAsset(), address(q), "quoteAsset");
        assertEq(s.treasury(), TREASURY, "treasury");
        assertEq(s.creator(), CREATOR, "creator");
        assertEq(uint256(s.poolFee()), 10_000, "poolFee");
        assertEq(int256(s.tickSpacing()), 200, "tickSpacing");
        assertTrue(s.quoteIsToken0(), "quoteIsToken0");
        assertEq(uint256(s.treasuryBps()), 700, "treasuryBps");
        assertEq(uint256(s.creatorBps()), 4000, "creatorBps");
        assertEq(uint256(s.burnBps()), 3000, "burnBps");
        assertEq(uint256(s.dividendBps()), 2000, "dividendBps");
        assertEq(uint256(s.liquidityBps()), 1000, "liquidityBps");
    }

    /// @notice The implementation Portal #6's `splitterImpl` will point at is
    ///         locked, and a clone initializes exactly once.
    /// @dev The constructor came across from #5 unchanged; this is the one
    ///      property of the deployed artifact itself that no other case reads.
    ///      CONTROL: the same call shape initializes a fresh clone, so the
    ///      revert on the implementation is the lock and not the call.
    function test_A3_theImplementationIsLockedAndACloneInitializesOnce() public {
        MockQuote q = new MockQuote(6);
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        ArgusV4HookedSplitter(payable(address(impl6))).initialize(_cfg(address(q), TREASURY, CREATOR));

        ArgusV4HookedSplitter6 s = _mk6(address(q), TREASURY, CREATOR);
        assertEq(s.quoteAsset(), address(q), "CONTROL DEAD: the same call did not initialize a clone");
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        ArgusV4HookedSplitter(payable(address(s))).initialize(_cfg(address(q), STRANGER, STRANGER));
        assertEq(s.treasury(), TREASURY, "a second initialize rewrote the treasury");
    }

    /*//////////////////////////////////////////////////////////////
        Q - A CODELESS QUOTE CANNOT REACH THE EMPTY-RETURN "SUCCESS"
    //////////////////////////////////////////////////////////////*/

    /// @notice `_transfer` reads empty returndata as success, and a call to an
    ///         address with no code returns exactly that - a hazard #5's native
    ///         quote leg never had. It is unreachable: no credit exists before a
    ///         crank, and a crank's first act is `balanceOf(quoteAsset)`, which
    ///         cannot decode nothing.
    /// @dev The hazard is shown live at the call level first, so the revert
    ///      below is not standing in for a hazard that does not exist.
    function test_Q1_aCodelessQuoteCannotReachTheEmptyReturnSuccess() public {
        address codeless = address(0xC0DE1E55);
        assertEq(codeless.code.length, 0, "fixture: the address has code");

        (bool ok, bytes memory ret) = codeless.call(abi.encodeCall(IERC20.transfer, (TREASURY, 1)));
        assertTrue(ok, "CONTROL DEAD: a call to a codeless address failed");
        assertEq(ret.length, 0, "CONTROL DEAD: a codeless address returned data");

        ArgusV4HookedSplitter6 s = _mk6(codeless, TREASURY, CREATOR);
        vm.expectRevert();
        s.distribute();
        vm.expectRevert(ArgusV4HookedSplitter6.NothingToClaim.selector);
        s.claim(TREASURY);
        vm.expectRevert(ArgusV4HookedSplitter6.NothingToClaim.selector);
        s.claim(CREATOR);
    }

    /*//////////////////////////////////////////////////////////////
        R - UNDER A QUOTE WITH TRANSFER HOOKS
    //////////////////////////////////////////////////////////////*/

    /// @notice A recipient re-entering {claim} from a token hook is refused by
    ///         the reentrancy guard, sees its credit already zeroed, and is paid
    ///         exactly once out of a splitter that could have paid it twice.
    /// @dev #5's N6-N8 drive this through `receive()`, which #6 never reaches.
    ///      A hook-bearing quote is the only route left, so it is graded here:
    ///      the guard by its SELECTOR, the ordering from INSIDE the callback,
    ///      and the outcome on an over-funded splitter (ClaimFor's `_overfund`
    ///      lesson - on an exact balance a second send fails for lack of money
    ///      whatever the defences do).
    function test_R1_aHookedReentrantClaimIsRefusedByTheGuardAndPaysOnce() public {
        MockQuote q = new MockQuote(6);
        HookedRecipient re = new HookedRecipient();
        ArgusV4HookedSplitter6 s = _mk6(address(q), TREASURY, address(re));
        q.mint(address(s), 1000e6);
        s.distribute();
        uint256 owed = s.claimableQuote6(address(re));
        assertEq(owed, 900e6, "fixture drifted");

        q.mint(address(s), 2 * owed);
        uint256 before = q.balanceOf(address(s));
        assertGe(before, 2 * owed, "CONTROL DEAD: the splitter could not have paid twice anyway");

        q.setMode(MockQuote.Mode.CALLBACK);
        re.arm(address(s));
        vm.prank(STRANGER);
        s.claim(address(re));

        assertTrue(re.attempted(), "INSTRUMENT DEAD: the token hook never re-entered");
        assertEq(re.creditSeenInCallback(), 0, "the credit was still owed while recipient code ran");
        assertFalse(re.succeeded(), "a re-entrant claim succeeded");
        assertEq(
            bytes4(re.refusal()),
            ReentrancyGuard.ReentrancyGuardReentrantCall.selector,
            "the re-entry was refused, but not by the reentrancy guard"
        );
        assertEq(q.balanceOf(address(re)), owed, "the account was paid more or less than once");
        assertEq(before - q.balanceOf(address(s)), owed, "more than one payout left the splitter");
    }

    /// @notice MEASURES AN ACCEPTED COST, IT DOES NOT FIX ONE. With no gas cap
    ///         on `_pushQuote`, a hook-bearing quote runs the treasury's code
    ///         inside {distribute}; a plain ERC-20 runs none.
    /// @dev This is the window `_pushQuote`'s NatSpec states is not closed. If
    ///      a future edit reintroduces a cap or reorders the push, this is
    ///      where the NatSpec's claim stops being true.
    function test_R2_aHookedQuoteRunsTheTreasurysCodeInsideTheCrank() public {
        MockQuote q = new MockQuote(6);
        HookedRecipient tr = new HookedRecipient();
        ArgusV4HookedSplitter6 s = _mk6(address(q), address(tr), CREATOR);

        q.mint(address(s), 1000e6);
        s.distribute();
        assertEq(tr.calls(), 0, "CONTROL DEAD: recipient code ran under a hook-free quote");
        assertEq(q.balanceOf(address(tr)), 100e6, "CONTROL DEAD: the hook-free push did not deliver");

        q.setMode(MockQuote.Mode.CALLBACK);
        q.mint(address(s), 1000e6);
        s.distribute();
        assertEq(tr.calls(), 1, "the treasury's code did not run inside the crank");
        assertEq(q.balanceOf(address(tr)), 200e6, "the hooked push did not deliver");
    }
}
