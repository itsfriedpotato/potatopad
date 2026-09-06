// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {console2} from "forge-std/console2.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {ArgusV4RewardTracker} from "../../src/ArgusV4RewardTracker.sol";
import {ArgusV4LaunchConfig, RewardConfig, RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusConstants, ArgusErrors} from "../../src/types/ArgusTypes.sol";

/// @dev Independent copy of the subject's quote mock. Copied rather than imported
///     so this file's measurements do not depend on the subject's test file
///     staying as it is.
contract AuditQuote {
    string public name = "Audit USDC";
    string public symbol = "aUSDC";
    uint8 public immutable decimals;
    mapping(address => bool) public blocked;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    uint256 public totalSupply;

    event Transfer(address indexed from, address indexed to, uint256 value);

    constructor(uint8 d) {
        decimals = d;
    }

    function setBlocked(address a, bool v) external {
        blocked[a] = v;
    }

    function mint(address to, uint256 a) external {
        balanceOf[to] += a;
        totalSupply += a;
        emit Transfer(address(0), to, a);
    }

    function approve(address s, uint256 a) external returns (bool) {
        allowance[msg.sender][s] = a;
        return true;
    }

    /// @dev A blocked recipient makes `transfer` return FALSE without reverting -
    ///     the shape Arc's below-the-EVM blocklist produces.
    function transfer(address to, uint256 a) external returns (bool) {
        if (blocked[to]) return false;
        require(balanceOf[msg.sender] >= a, "bal");
        unchecked {
            balanceOf[msg.sender] -= a;
            balanceOf[to] += a;
        }
        emit Transfer(msg.sender, to, a);
        return true;
    }

    function transferFrom(address f, address t, uint256 a) external returns (bool) {
        uint256 al = allowance[f][msg.sender];
        if (al != type(uint256).max) {
            require(al >= a, "allow");
            allowance[f][msg.sender] = al - a;
        }
        require(balanceOf[f] >= a, "bal");
        unchecked {
            balanceOf[f] -= a;
            balanceOf[t] += a;
        }
        emit Transfer(f, t, a);
        return true;
    }
}

contract AuditStubHolder {
    uint256 private _filler;
}

abstract contract AuditBase is Test {
    address internal constant VENUE = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    uint256 internal constant SUPPLY = 1e27;

    ArgusV4LaunchConfig internal cfgReg;
    ArgusV4RewardTracker internal trackerImpl;
    AuditQuote internal quote;

    address internal portal = address(0xF0777A1);
    address internal creator = address(0xC4EA702);
    address internal locker = address(0x10CC6E);
    address internal alice = address(0xA11CE);
    address internal keeper = address(0xCAFE01);

    function _setUpParts() internal {
        cfgReg = new ArgusV4LaunchConfig();
        trackerImpl = new ArgusV4RewardTracker();
        quote = new AuditQuote(6);
    }

    function _impl() internal returns (ArgusV4LaunchToken) {
        return new ArgusV4LaunchToken(address(trackerImpl), VENUE, address(quote), cfgReg);
    }

    function _extraExempt() internal view returns (address[] memory e) {
        e = new address[](1);
        e[0] = locker;
    }

    function _launch(ArgusV4LaunchToken impl, uint256 supply) internal returns (ArgusV4LaunchToken t) {
        t = ArgusV4LaunchToken(Clones.clone(address(impl)));
        vm.prank(portal);
        t.initialize("Argus", "ARG", "ipfs://logo", supply, portal, creator, portal, _extraExempt());
    }

    function _setMode(RewardMode m, uint96 minShare) internal {
        vm.prank(creator);
        cfgReg.setConfig(RewardConfig({mode: m, minimumShareBalance: minShare}));
    }

    function _tracker(ArgusV4LaunchToken t) internal view returns (ArgusV4RewardTracker) {
        return ArgusV4RewardTracker(payable(t.rewardTracker()));
    }

    function _fund(ArgusV4RewardTracker tr, uint256 amount) internal {
        quote.mint(address(this), amount);
        quote.approve(address(tr), amount);
        tr.deposit(amount);
    }
}

/*//////////////////////////////////////////////////////////////////////////
    SECTION A - P-4: IS THE MARKER CLEARED ONLY WHERE VALUE MOVED?
//////////////////////////////////////////////////////////////////////////*/

contract AuditP4 is AuditBase {
    function setUp() public {
        _setUpParts();
    }

    function _stranded() internal returns (ArgusV4RewardTracker tr, AuditStubHolder holder) {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        tr = _tracker(t);
        holder = new AuditStubHolder();
        vm.startPrank(portal);
        t.transfer(address(holder), SUPPLY / 2);
        t.transfer(alice, SUPPLY / 2);
        vm.stopPrank();
        _fund(tr, 100e6);
        quote.setBlocked(address(holder), true);
        tr.reclaimStranded(address(holder));
    }

    /// @notice A-1, FLIPPED. The audit's A-1 asserted that a FAILED payout - one
    ///     that moved no value at all - erased the stranded marker, because
    ///     `_payOrPark` cleared BEFORE the transfer and its park branch restored
    ///     `pending`, `totalPaid` and `accountedBalance` but NOT `strandedSince`.
    ///
    ///     The clear now sits INSIDE the success branch, after the send, so a
    ///     payout that moves nothing writes nothing. The assertion is inverted;
    ///     the two controls are the auditor's, unchanged, and they are what make
    ///     this a statement about a payout that demonstrably did not happen.
    ///
    ///     Red on the pre-fix source: `node tools/remediate-v4-token/mutate.mjs`
    ///     mutant `M1-payOrPark-clears-before-the-send` restores the shipped
    ///     ordering and this test fails on the line naming the marker.
    function test_A1_aFailedPayoutLeavesTheStrandedMarkerAlone() public {
        (ArgusV4RewardTracker tr, AuditStubHolder holder) = _stranded();

        uint64 mark = tr.strandedSince(address(holder));
        assertGt(mark, 0, "precondition: the marker was not set");

        uint256 pendingBefore = tr.pending(address(holder));

        // A permissionless call. Anyone may make it. The holder is still blocked,
        // so it CANNOT succeed - no value moves.
        uint256 paid = tr.withdrawFor(address(holder));

        assertEq(paid, 0, "control: the payout must have failed");
        assertEq(tr.pending(address(holder)), pendingBefore, "control: the park did not restore pending");

        console2.log("strandedSince before the failed payout :", mark);
        console2.log("strandedSince after  the failed payout :", tr.strandedSince(address(holder)));

        assertEq(
            tr.strandedSince(address(holder)),
            mark,
            "REGRESSION: a payout that moved nothing changed the marker"
        );
    }

    /// @notice A-2, FLIPPED. The audit's A-2 held `reclaimStranded` off forever
    ///     with one permissionless, always-failing call per grace window: 122
    ///     calls, ten simulated years, `redistributed == 0`.
    ///
    ///     The same 122 calls now change nothing. The grace window that started
    ///     with the first probe runs to completion and the fold happens.
    function test_A2_theGraceWindowCompletesDespiteTheSameGriefing() public {
        (ArgusV4RewardTracker tr, AuditStubHolder holder) = _stranded();

        uint256 grace = tr.STRANDED_GRACE();
        uint64 mark = tr.strandedSince(address(holder));

        // The auditor's ten years of griefing, unchanged, by an address with no role.
        for (uint256 i; i < 122; ++i) {
            vm.warp(block.timestamp + grace - 1);
            vm.prank(keeper);
            tr.withdrawFor(address(holder)); // fails, parks, and now leaves the marker
            assertEq(tr.strandedSince(address(holder)), mark, "the marker moved in round");
        }

        vm.warp(block.timestamp + grace + 1);
        (uint256 paid, uint256 redistributed) = tr.reclaimStranded(address(holder));

        console2.log("years of griefing            :", (122 * (grace - 1)) / 365 days);
        console2.log("redistributed after all that :", redistributed);

        assertEq(paid, 0, "the blocked holder still cannot be paid");
        assertGt(redistributed, 0, "REGRESSION: the griefing still blocks the fold");
        assertEq(tr.pending(address(holder)), 0, "the parked value was not folded out");
    }

    /// @notice A-3. POSITIVE CONTROL, the auditor's, UNCHANGED. Identical setup
    ///     and identical elapsed time with the griefing calls REMOVED. It passed
    ///     before the fix and passes after it, which is what makes A-2's flip a
    ///     statement about the griefing rather than about the harness.
    function test_A3_control_withoutTheGriefingCallsItDoesRedistribute() public {
        (ArgusV4RewardTracker tr, AuditStubHolder holder) = _stranded();

        uint256 grace = tr.STRANDED_GRACE();
        vm.warp(block.timestamp + 122 * (grace - 1) + grace + 1);

        (uint256 paid, uint256 redistributed) = tr.reclaimStranded(address(holder));

        console2.log("control redistributed :", redistributed);
        assertEq(paid, 0, "the blocked holder cannot be paid");
        assertGt(redistributed, 0, "CONTROL FAILED: the instrument cannot see a redistribution at all");
    }

    /// @notice A-4, FLIPPED. The audit's A-4 showed the cheapest griefer is an
    ///     HONEST KEEPER: `distribute([blockedHolder, alice])`, a batch it would
    ///     run anyway, reset the window as a side effect. It no longer does, and
    ///     `paidCount == 1` still holds - the batch does the job it was for.
    function test_A4_anHonestKeeperNoLongerResetsTheWindow() public {
        (ArgusV4RewardTracker tr, AuditStubHolder holder) = _stranded();

        uint64 mark = tr.strandedSince(address(holder));
        assertGt(mark, 0, "precondition");

        address[] memory batch = new address[](2);
        batch[0] = address(holder);
        batch[1] = alice;

        vm.prank(keeper);
        uint256 paidCount = tr.distribute(batch);

        assertEq(paidCount, 1, "control: alice was paid, the holder was not");
        assertEq(
            tr.strandedSince(address(holder)),
            mark,
            "REGRESSION: a routine batch still wiped the marker"
        );
    }

    /// @notice A-6. 🔴 THE SECOND-ORDER HARM, WHICH IS LARGER THAN THE PARKED
    ///     VALUE. `_exclude` is reachable from `reclaimStranded` and NOWHERE
    ///     ELSE - measured as a PROPERTY rather than a line: `_exclude(` occurs
    ///     exactly twice in the tracker, once as the definition and once as a
    ///     call, and that one call is inside `reclaimStranded`. So while the
    ///     fold can be held off the unpayable holder stays in `totalShares`
    ///     forever and takes a slice of EVERY future deposit that nobody can
    ///     ever claim.
    ///
    ///     🔴 THIS SENTENCE USED TO CITE `:765` AND CALL IT MEASURED. At the
    ///     shipped commit `:765` is a COMMENT; the call site is `:822` and the
    ///     definition is `:455`. The numbers were right when they were written
    ///     and drifted as the natspec around them grew in the commits that
    ///     followed - inside a file this branch owns and kept editing. F-4 case
    ///     1 established the rule for a file you do NOT own; this is the same
    ///     rule for one you do, and `RemediateNatspec.test_R4` is what enforces
    ///     it now, because nothing on the branch could see this.
    ///
    ///     This drives the whole chain on the fixed code: grief for ten years,
    ///     fold, and then show that a NEW deposit lands entirely on the honest
    ///     holder. The premise - that before the fold the holder really was
    ///     diluting alice - is asserted first, so the "after" number is a
    ///     change and not a constant.
    function test_A6_afterTheFoldTheUnpayableHolderStopsDilutingEveryoneElse() public {
        (ArgusV4RewardTracker tr, AuditStubHolder holder) = _stranded();

        // PREMISE: the unpayable holder is in the denominator and takes a real
        // slice of a deposit. Without this the "after" measurement is vacuous.
        assertFalse(tr.isExcluded(address(holder)), "premise: holder already excluded");
        assertGt(tr.shareOf(address(holder)), 0, "premise: holder holds no share");

        uint256 aliceBefore = tr.withdrawableOf(alice);
        _fund(tr, 100e6);
        uint256 aliceGotWhileDiluted = tr.withdrawableOf(alice) - aliceBefore;
        console2.log("alice's cut of 100e6 WHILE the holder dilutes :", aliceGotWhileDiluted);
        assertLt(aliceGotWhileDiluted, 100e6, "premise: the holder was not actually diluting alice");

        // The auditor's griefing, then the fold.
        uint256 grace = tr.STRANDED_GRACE();
        for (uint256 i; i < 122; ++i) {
            vm.warp(block.timestamp + grace - 1);
            vm.prank(keeper);
            tr.withdrawFor(address(holder));
        }
        vm.warp(block.timestamp + grace + 1);
        tr.reclaimStranded(address(holder));

        assertTrue(tr.isExcluded(address(holder)), "the only post-launch exclusion path still cannot complete");
        assertEq(tr.shareOf(address(holder)), 0, "the excluded holder is still in the denominator");

        // AND THE POINT: a deposit AFTER the fold is not diluted at all.
        uint256 aliceMid = tr.withdrawableOf(alice);
        _fund(tr, 100e6);
        uint256 aliceGotAfter = tr.withdrawableOf(alice) - aliceMid;
        console2.log("alice's cut of 100e6 AFTER  the fold          :", aliceGotAfter);

        assertGt(aliceGotAfter, aliceGotWhileDiluted, "the dilution did not end");
        assertApproxEqAbs(aliceGotAfter, 100e6, 1, "alice should now take the whole deposit");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    SECTION A (cont.) - IS THERE AN INSTRUMENT BEHIND P-4 AT ALL?

    The sibling's census (`test_fix_docstring_everyValueBearingCallSiteAlsoClears`,
    on arc-chain) is `vm.readFile("src/ArgusDividendTracker.sol")` - hardcoded to
    the other file. The question is not only whether it is pointed here, but
    whether it COULD see this defect if it were. Both are measured below.
//////////////////////////////////////////////////////////////////////////*/

contract AuditP4Instrument is Test {
    string internal constant SUBJECT = "src/ArgusV4RewardTracker.sol";

    function _isCommentLine(string memory line) private pure returns (bool) {
        bytes memory b = bytes(line);
        uint256 i;
        while (i < b.length && (b[i] == 0x20 || b[i] == 0x09)) ++i;
        if (i + 1 >= b.length) return false;
        if (b[i] == "/" && (b[i + 1] == "/" || b[i + 1] == "*")) return true;
        if (b[i] == "*") return true;
        return false;
    }

    function _functionName(string memory line) private view returns (string memory) {
        uint256 start = vm.indexOf(line, "function ") + 9;
        bytes memory b = bytes(line);
        uint256 end = start;
        while (end < b.length && b[end] != "(") ++end;
        bytes memory out = new bytes(end - start);
        for (uint256 i; i < out.length; ++i) out[i] = b[start + i];
        return string(out);
    }

    function _eq(string memory a, string memory b) private pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }

    function _has(string[] memory hay, string memory needle) private pure returns (bool) {
        for (uint256 i; i < hay.length; ++i) if (_eq(hay[i], needle)) return true;
        return false;
    }

    function _hasOpcodeToken(string memory line, string memory op) private pure returns (bool) {
        bytes memory b = bytes(line);
        bytes memory n = bytes(op);
        if (n.length == 0 || b.length < n.length) return false;
        for (uint256 i; i + n.length <= b.length; ++i) {
            bool hit = true;
            for (uint256 j; j < n.length; ++j) {
                if (b[i + j] != n[j]) {
                    hit = false;
                    break;
                }
            }
            if (!hit) continue;
            if (i == 0) return true;
            bytes1 p = b[i - 1];
            bool ident = (p >= 0x30 && p <= 0x39) || (p >= 0x41 && p <= 0x5A) || (p >= 0x61 && p <= 0x7A)
                || p == 0x5F || p == 0x24 || p == 0x2E;
            if (!ident) return true;
        }
        return false;
    }

    /// @notice A-5, REPAIRED BY THE arc-chain MERGE. The auditor asserted the
    ///     OPPOSITE of this: on the subject branch `foundry.toml:29` was
    ///     `fs_permissions = [{access="read", path="./out"}]`, so a
    ///     source-reading P-4 census could not RUN here even if somebody pointed
    ///     it at this file. `arc-chain` widened that permission to include
    ///     `./src` as part of the very merge (`9e803d8`) that shipped the
    ///     sibling's scan, and this branch has now taken that merge - so the
    ///     auditor's assertion went red the moment it landed. That is the merge
    ///     doing its job, not a regression.
    ///
    ///     What is pinned now is the PRECONDITION the ordering instrument needs:
    ///     `src/` is readable from inside a test, so
    ///     `tools/remediate-v4-token/ordering-census.mjs` has a Solidity-side
    ///     counterpart that runs in the same `forge test` CI everything else
    ///     runs in. If a future `foundry.toml` narrows the permission back, this
    ///     goes red rather than the census silently measuring nothing.
    function test_A5_theSourceIsReadableSoTheOrderingCensusCanRunInCI() public view {
        // CONTROL: a path that was permitted before the merge too. If this were
        // the thing that broke, the assertion below would be about the cheatcode
        // rather than about the permission.
        string memory allowed = vm.readFile("out/ArgusV4RewardTracker.sol/ArgusV4RewardTracker.json");
        assertGt(bytes(allowed).length, 0, "control: the permitted read returned nothing");

        string memory src = vm.readFile(SUBJECT);
        assertGt(bytes(src).length, 0, "src/ is not readable - foundry.toml narrowed fs_permissions");
        assertTrue(
            vm.indexOf(src, "function _payOrPark") != type(uint256).max,
            "read the wrong file: _payOrPark is not in it"
        );
    }
}

/*//////////////////////////////////////////////////////////////////////////
    SECTION B - THE ACCUMULATOR: A STATEFUL SOLVENCY INVARIANT

    The subject ships no invariant or fuzz coverage over the tracker at all -
    `SolvencyHandler` belongs to ArgusV4FeeLocker. This is the missing one. The
    question is the brief's: can the sum of what holders may claim ever exceed
    what the contract holds?
//////////////////////////////////////////////////////////////////////////*/

contract SolvencyActor {
    ArgusV4RewardTracker public immutable tr;
    ArgusV4LaunchToken public immutable tok;
    AuditQuote public immutable q;
    address[] public holders;
    uint256 public depositedTotal;

    constructor(ArgusV4RewardTracker tr_, ArgusV4LaunchToken tok_, AuditQuote q_, address[] memory h) {
        tr = tr_;
        tok = tok_;
        q = q_;
        holders = h;
    }

    function _h(uint256 i) internal view returns (address) {
        return holders[i % holders.length];
    }

    function doDeposit(uint256 amt) external {
        amt = bound(amt, 1, 1_000_000e6);
        q.mint(address(this), amt);
        q.approve(address(tr), amt);
        try tr.deposit(amt) {
            depositedTotal += amt;
        } catch {}
    }

    /// @dev A bare native-style credit: mint straight to the tracker so it
    ///     arrives with no ERC-20 call, then sync. The Arc shape.
    function doSyncDeposit(uint256 amt) external {
        amt = bound(amt, 1, 1_000_000e6);
        q.mint(address(tr), amt);
        try tr.syncDeposit() {
            depositedTotal += amt;
        } catch {}
    }

    function doTransfer(uint256 from, uint256 to, uint256 amt) external {
        address f = _h(from);
        address t = _h(to);
        uint256 bal = tok.balanceOf(f);
        if (bal == 0) return;
        amt = bound(amt, 0, bal);
        vm.prank(f);
        try tok.transfer(t, amt) {} catch {}
    }

    function doWithdraw(uint256 i) external {
        try tr.withdrawFor(_h(i)) {} catch {}
    }

    function doClaim(uint256 i) external {
        address h = _h(i);
        vm.prank(h);
        try tr.claim() {} catch {}
    }

    function doDistribute(uint256 a, uint256 b) external {
        address[] memory batch = new address[](2);
        batch[0] = _h(a);
        batch[1] = _h(b);
        try tr.distribute(batch) {} catch {}
    }

    function doFlush() external {
        try tr.flushBank() {} catch {}
    }

    function doBlock(uint256 i, bool v) external {
        q.setBlocked(_h(i), v);
    }

    function doWarp(uint256 dt) external {
        vm.warp(block.timestamp + bound(dt, 1, 40 days));
    }

    function bound(uint256 x, uint256 lo, uint256 hi) internal pure returns (uint256) {
        if (hi <= lo) return lo;
        return lo + (x % (hi - lo + 1));
    }

    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
}

contract AuditSolvency is AuditBase {
    ArgusV4RewardTracker internal tr;
    ArgusV4LaunchToken internal tok;
    SolvencyActor internal actor;
    address[] internal holders;

    function setUp() public {
        _setUpParts();
        _setMode(RewardMode.QUOTE, 0);
        tok = _launch(_impl(), SUPPLY);
        tr = _tracker(tok);

        for (uint256 i; i < 5; ++i) holders.push(address(uint160(0x1000 + i)));
        vm.startPrank(portal);
        for (uint256 i; i < holders.length; ++i) tok.transfer(holders[i], SUPPLY / 10);
        vm.stopPrank();

        actor = new SolvencyActor(tr, tok, quote, holders);
        targetContract(address(actor));
    }

    /// @notice B-INV1. What the contract believes it holds is what it holds.
    function invariant_accountingMatchesTheRealBalance() public view {
        assertEq(tr.accountedBalance(), quote.balanceOf(address(tr)), "accounting drifted from the balance");
    }

    /// @notice B-INV2. 🔴 THE OVERCLAIM INVARIANT. Everything every holder could
    ///     withdraw right now, plus the bank, must be covered by what is held.
    function invariant_noOverclaim() public view {
        uint256 owed = tr.heldPayout();
        for (uint256 i; i < holders.length; ++i) owed += tr.withdrawableOf(holders[i]);
        // The portal still holds supply and is not excluded; count it too.
        owed += tr.withdrawableOf(portal);
        assertLe(owed, tr.accountedBalance(), "OVERCLAIM: holders may claim more than is held");
    }

    /// @notice B-INV3. The denominator is the sum of its parts.
    function invariant_totalSharesIsTheSumOfShares() public view {
        uint256 sum;
        for (uint256 i; i < holders.length; ++i) sum += tr.shareOf(holders[i]);
        sum += tr.shareOf(portal);
        assertEq(sum, tr.totalShares(), "totalShares drifted from the sum of shares");
    }

    /// @notice B-INV4. Value is conserved: what went in equals what is still
    ///     owed plus what was paid out.
    function invariant_depositsAreConserved() public view {
        assertEq(
            tr.totalDeposited(),
            tr.totalPaid() + tr.accountedBalance(),
            "deposited != paid + held"
        );
    }
}

/*//////////////////////////////////////////////////////////////////////////
    SECTION B (cont.) - CAN THE GAS-CAPPED SHARE SYNC BE STARVED ON PURPOSE?

    `_trySetShare` swallows a failed `setShare`. A sender whose OWN sync fails
    while the recipient's succeeds keeps a stale, too-high share and earns on
    tokens it no longer holds. The token's natspec names the swallow as a cost;
    nothing measures whether it is REACHABLE ON DEMAND.
//////////////////////////////////////////////////////////////////////////*/

contract AuditShareStarvation is AuditBase {
    function setUp() public {
        _setUpParts();
    }

    /// @notice B-1. Sweep the outer gas limit across the whole band in which the
    ///     two capped sub-calls could resolve differently, and look for ANY limit
    ///     that leaves the transfer SUCCESSFUL with `totalShares` above the real
    ///     eligible supply. That is the inflation condition.
    function test_B1_shareSyncStarvationSweep() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        vm.prank(portal);
        t.transfer(alice, SUPPLY / 2);

        uint256 inflatedHits;
        uint256 successes;
        uint256 syncFailuresSeen;
        uint256 bestExcess;

        // 60 rungs across 20k..500k of outer gas: below the band the transfer
        // cannot complete, above it both syncs are fully funded.
        for (uint256 g = 20_000; g <= 500_000; g += 8_000) {
            uint256 snap = vm.snapshotState();

            vm.prank(alice);
            (bool ok,) = address(t).call{gas: g}(
                abi.encodeWithSignature("transfer(address,uint256)", address(0xBEEF01), SUPPLY / 4)
            );

            if (ok) {
                ++successes;
                uint256 real = t.balanceOf(alice) + t.balanceOf(address(0xBEEF01)) + t.balanceOf(portal);
                uint256 counted = tr.totalShares();
                if (counted > real) {
                    ++inflatedHits;
                    if (counted - real > bestExcess) bestExcess = counted - real;
                }
                if (tr.shareOf(alice) != t.balanceOf(alice)) ++syncFailuresSeen;
            }
            vm.revertToState(snap);
        }

        console2.log("gas rungs tried            :", uint256(61));
        console2.log("transfers that SUCCEEDED   :", successes);
        console2.log("rungs with a stale share   :", syncFailuresSeen);
        console2.log("rungs with totalShares>real:", inflatedHits);
        console2.log("largest excess (wei)       :", bestExcess);

        // POSITIVE CONTROL, same run: at full gas the sync demonstrably DOES
        // happen, so a zero above is an absence and not a dead probe.
        vm.prank(alice);
        t.transfer(address(0xBEEF02), SUPPLY / 4);
        assertEq(tr.shareOf(address(0xBEEF02)), SUPPLY / 4, "control: the share sync never ran at all");

        assertEq(inflatedHits, 0, "B-1: totalShares can be inflated by starving the share sync");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    SECTION B (cont.) - THE DELETED PAYOUT_GAS_STIPEND
//////////////////////////////////////////////////////////////////////////*/

contract AuditStipend is AuditBase {
    function setUp() public {
        _setUpParts();
    }

    function _run(RewardMode m) internal returns (uint256 perHolder) {
        _setMode(m, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        address[] memory batch = new address[](20);
        vm.startPrank(portal);
        for (uint256 i; i < 20; ++i) {
            batch[i] = address(uint160(0x7000 + i));
            t.transfer(batch[i], SUPPLY / 100);
        }
        vm.stopPrank();

        if (m == RewardMode.IN_KIND) {
            vm.prank(portal);
            t.transfer(address(tr), SUPPLY / 50);
            tr.syncDeposit();
        } else {
            _fund(tr, 1_000e6);
        }

        uint256 g0 = gasleft();
        uint256 paid = tr.distribute(batch);
        perHolder = (g0 - gasleft()) / 20;
        assertEq(paid, 20, "control: not everyone was paid, so the cost is not a payout cost");
    }

    /// @notice B-2. The deleted stipend's second reason, re-measured: was 60,000
    ///     really below the cost of an in-kind payout?
    function test_B2_theStipendWasBelowAnInKindPayout() public {
        uint256 inKind = _run(RewardMode.IN_KIND);
        console2.log("IN_KIND gas per holder :", inKind);
        assertGt(inKind, 60_000, "the deleted stipend of 60,000 would NOT have failed an in-kind payout");
    }

    function test_B2b_quoteModeCost() public {
        uint256 q = _run(RewardMode.QUOTE);
        console2.log("QUOTE   gas per holder :", q);
    }

    /// @notice B-3. The deleted stipend's FIRST reason: an ERC-20 payout runs no
    ///     recipient code. Re-derived by construction rather than by reading
    ///     `test_P8` - the payout asset is one of exactly two addresses, both
    ///     fixed at initialize, and neither calls the recipient.
    function test_B3_thePayoutAssetIsOneOfExactlyTwoFixedAddresses() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken tq = _launch(_impl(), SUPPLY);
        assertEq(_tracker(tq).payoutAsset(), address(quote), "QUOTE does not pay the quote asset");

        _setMode(RewardMode.IN_KIND, 0);
        ArgusV4LaunchToken tk = _launch(_impl(), SUPPLY);
        assertEq(_tracker(tk).payoutAsset(), address(tk), "IN_KIND does not pay the token");

        // And there is no way to change it afterwards: probe every plausible
        // setter from every plausible caller, with a positive control.
        string[4] memory sigs = [
            "setPayoutAsset(address)",
            "setMode(uint8)",
            "setPayout(address)",
            "initialize(address,address,address,uint8,uint96,address[])"
        ];
        address[3] memory callers = [creator, portal, address(this)];
        uint256 hits;
        for (uint256 i; i < sigs.length; ++i) {
            for (uint256 j; j < callers.length; ++j) {
                vm.prank(callers[j]);
                (bool ok,) = address(_tracker(tk)).call(abi.encodeWithSignature(sigs[i], address(this)));
                if (ok) {
                    ++hits;
                    console2.log("REACHABLE:", sigs[i]);
                }
            }
        }
        // Control: a function that IS on the surface answers.
        assertEq(_tracker(tk).mode() == RewardMode.IN_KIND, true, "control: the tracker does not answer at all");
        assertEq(hits, 0, "the payout asset is mutable after initialize");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    SECTION C - R1: IS `_settle` REALLY WHAT CLOSES THE IN-KIND REENTRANCY?

    The report withdrew its own natspec claim (that zeroing `pending` first
    closes it) and replaced it with "the `_settle` at the top of `_payOrPark` is
    what does the work". A replacement claim is a claim. This is a CONSERVATION
    assertion, strong enough to catch a double credit however it arises, run
    against the shipped source and then against each layer removed in turn.
//////////////////////////////////////////////////////////////////////////*/

contract AuditInKindReentrancy is AuditBase {
    function setUp() public {
        _setUpParts();
    }

    /// @notice C-1. IN_KIND conservation. A holder with UNSETTLED accrual is paid
    ///     in kind; the payout is a transfer of the token itself, so the token
    ///     calls `setShare` back into the tracker from inside the payout. Assert
    ///     that no more value leaves than was deposited, and that the holder
    ///     cannot then withdraw the same accrual a second time.
    ///
    ///     THE SHAPE THAT MATTERS: `accPerShareX128` is advanced and NOT settled
    ///     for the holder before the payout, so a reentrant `_settle` with a
    ///     stale `_debtX128` would credit the same window twice.
    function test_C1_inKindPayoutConservesValue() public {
        _setMode(RewardMode.IN_KIND, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        address h1 = address(0xD00D01);
        address h2 = address(0xD00D02);
        vm.startPrank(portal);
        t.transfer(h1, SUPPLY / 4);
        t.transfer(h2, SUPPLY / 4);
        // The reward pot, in kind.
        t.transfer(address(tr), SUPPLY / 10);
        vm.stopPrank();

        uint256 pot = SUPPLY / 10;
        tr.syncDeposit(); // advances accPerShareX128; nobody is settled yet

        assertGt(tr.withdrawableOf(h1), 0, "premise: h1 has unsettled accrual");
        assertEq(tr.pending(h1), 0, "premise: the accrual is UNSETTLED, not banked");

        uint256 before1 = t.balanceOf(h1);
        uint256 before2 = t.balanceOf(h2);

        // Pay h1 in kind. The transfer re-enters setShare for h1.
        tr.withdrawFor(h1);
        // Then drain everything either holder can still take, repeatedly, so a
        // second credit anywhere would show up as extra tokens leaving.
        for (uint256 i; i < 4; ++i) {
            tr.withdrawFor(h1);
            tr.withdrawFor(h2);
        }

        uint256 out1 = t.balanceOf(h1) - before1;
        uint256 out2 = t.balanceOf(h2) - before2;

        console2.log("pot deposited     :", pot);
        console2.log("h1 received       :", out1);
        console2.log("h2 received       :", out2);
        console2.log("total out         :", out1 + out2);
        console2.log("tracker still owed:", tr.withdrawableOf(h1) + tr.withdrawableOf(h2));

        // C-1a. THE CONSERVATION LAW. Not one token more than the pot may leave.
        assertLe(out1 + out2, pot, "DOUBLE CREDIT: more left the tracker than was deposited");
        // C-1b. And the tracker is never insolvent against what it still promises.
        assertLe(
            tr.withdrawableOf(h1) + tr.withdrawableOf(h2) + tr.heldPayout(),
            t.balanceOf(address(tr)),
            "INSOLVENT: promises exceed the balance"
        );
        // C-1c. POSITIVE CONTROL - the payout actually happened, so a pass is not
        // a pass over a system that moved nothing.
        assertGt(out1, 0, "control: h1 was never paid at all");
        assertGt(out2, 0, "control: h2 was never paid at all");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    SECTION E - PERMISSIONLESS FUNDING AS AN ATTACK SURFACE

    The report proves two funding paths and calls the permissionless one
    "path (a) - accept discretionary funding". `deposit` and `syncDeposit` are
    both unrestricted, and `syncDeposit` decides WHEN a balance that is already
    sitting in the contract becomes a distribution. That timing is the whole
    distribution key, and anyone may choose it.
//////////////////////////////////////////////////////////////////////////*/

contract AuditFundingSurface is AuditBase {
    function setUp() public {
        _setUpParts();
    }

    /// @notice E-1. 🔴 THE SNAPSHOT IS PERMISSIONLESS AND THE TIMING IS THE
    ///     DISTRIBUTION. Value forwarded to the tracker sits VISIBLE and
    ///     unaccounted until somebody calls `syncDeposit()`. An address that was
    ///     not a holder when the money arrived can become one first, sync, take
    ///     its pro-rata slice, and leave.
    ///
    ///     This is not a race against one transaction: an unsynced balance can
    ///     sit for blocks or days, so the attacker positions at leisure. That is
    ///     what makes it different from sandwiching an ordinary `deposit`.
    function test_E1_anyoneCanChooseTheSnapshotAndBuyInFirst() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        address honest = address(0x40011);
        address raider = address(0xBAD01);

        // The honest holder is the only shareholder when the money arrives.
        vm.prank(portal);
        t.transfer(honest, SUPPLY / 2);

        // A creator-side router forwards 1,000e6 of quote. It is in the contract
        // and NOT yet accounted - exactly the state path (b) produces.
        quote.mint(address(tr), 1_000e6);
        assertEq(tr.accountedBalance(), 0, "premise: the value is unaccounted");
        assertEq(tr.withdrawableOf(honest), 0, "premise: nothing is distributable yet");

        // The raider sees the unaccounted balance, acquires an equal share, and
        // ONLY THEN syncs. Nothing here is privileged.
        vm.prank(portal);
        t.transfer(raider, SUPPLY / 2);

        vm.prank(raider);
        tr.syncDeposit();

        uint256 toRaider = tr.withdrawableOf(raider);
        uint256 toHonest = tr.withdrawableOf(honest);

        console2.log("deposit forwarded      :", uint256(1_000e6));
        console2.log("to the honest holder   :", toHonest);
        console2.log("to the late raider     :", toRaider);

        assertGt(toRaider, 0, "E-1 DID NOT REPRODUCE: the late entrant took nothing");
        assertApproxEqAbs(toRaider, 500e6, 2, "the raider did not take half");
    }

    /// @notice E-2. POSITIVE CONTROL for E-1: had the sync happened when the
    ///     money arrived, the raider would have taken NOTHING. The difference
    ///     between the two runs is one permissionless call's position in time.
    function test_E2_control_syncingOnArrivalGivesTheRaiderNothing() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        address honest = address(0x40011);
        address raider = address(0xBAD01);

        vm.prank(portal);
        t.transfer(honest, SUPPLY / 2);
        quote.mint(address(tr), 1_000e6);

        tr.syncDeposit(); // synced ON ARRIVAL

        vm.prank(portal);
        t.transfer(raider, SUPPLY / 2);

        console2.log("control: to honest     :", tr.withdrawableOf(honest));
        console2.log("control: to raider     :", tr.withdrawableOf(raider));
        assertEq(tr.withdrawableOf(raider), 0, "control failed: a late entrant earned on an earlier deposit");
        assertApproxEqAbs(tr.withdrawableOf(honest), 1_000e6, 2, "control: the honest holder was not paid in full");
    }

    /// @notice E-3. Can an adversary DILUTE a holder by depositing? Measured, and
    ///     the answer is no: a deposit is strictly a gift to the denominator, and
    ///     the depositor's own share is the only slice they get back.
    function test_E3_adepositCannotDiluteAnyone() public {
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken t = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(t);

        address honest = address(0x40011);
        vm.prank(portal);
        t.transfer(honest, SUPPLY / 2);

        uint256 before = tr.withdrawableOf(honest);
        // A stranger with no share deposits.
        quote.mint(address(this), 500e6);
        quote.approve(address(tr), 500e6);
        tr.deposit(500e6);

        assertGt(tr.withdrawableOf(honest), before, "a deposit reduced an existing holder's claim");
        assertEq(tr.withdrawableOf(address(this)), 0, "the depositor, holding nothing, took a share");
    }

    /// @notice E-4. A launch configured for rewards and NEVER funded: what
    ///     breaks? Nothing parks, nothing leaks - but it is not free either.
    ///     Every transfer of the token pays for two `setShare` calls forever.
    function test_E4_anUnfundedLaunchIsInertButNotFree() public {
        // With rewards.
        _setMode(RewardMode.QUOTE, 0);
        ArgusV4LaunchToken withT = _launch(_impl(), SUPPLY);
        ArgusV4RewardTracker tr = _tracker(withT);
        vm.prank(portal);
        withT.transfer(alice, SUPPLY / 2);
        vm.prank(alice);
        uint256 g0 = gasleft();
        withT.transfer(address(0xE1), 1e18);
        uint256 costWith = g0 - gasleft();

        // Without.
        _setMode(RewardMode.NONE, 0);
        ArgusV4LaunchToken noT = _launch(_impl(), SUPPLY);
        assertEq(noT.rewardTracker(), address(0), "premise: a tracker was wired anyway");
        vm.prank(portal);
        noT.transfer(alice, SUPPLY / 2);
        vm.prank(alice);
        uint256 g1 = gasleft();
        noT.transfer(address(0xE2), 1e18);
        uint256 costWithout = g1 - gasleft();

        console2.log("transfer gas WITH a tracker   :", costWith);
        console2.log("transfer gas WITHOUT a tracker:", costWithout);
        console2.log("permanent surcharge per transfer:", costWith - costWithout);

        // Inert: nothing is claimable, nothing reverts, nothing is parked.
        assertEq(tr.withdrawableOf(alice), 0, "an unfunded tracker owes something");
        assertEq(tr.heldPayout(), 0, "an unfunded tracker parked something");
        vm.prank(alice);
        assertEq(tr.withdraw(), 0, "withdraw on an unfunded tracker did not return 0");
        vm.prank(alice);
        vm.expectRevert(ArgusV4RewardTracker.NothingToClaim.selector);
        tr.claim();

        assertGt(costWith, costWithout, "control: the tracker cost nothing at all, so this measures nothing");
    }
}
