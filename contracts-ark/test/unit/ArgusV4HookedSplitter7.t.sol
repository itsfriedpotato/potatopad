// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test, Vm} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusV4HookedSplitter, SplitterConfig} from "../../src/ArgusV4HookedSplitter.sol";
import {ArgusV4HookedSplitter6} from "../../src/ArgusV4HookedSplitter6.sol";
import {ArgusV4HookedSplitter7} from "../../src/ArgusV4HookedSplitter7.sol";
import {ArgusUsdcConverter} from "../../src/ArgusUsdcConverter.sol";
import {ArgusKeeperForwarder} from "../../src/ArgusKeeperForwarder.sol";
import {QuoteRoute, QuoteVenue} from "../../src/interfaces/IArgusQuoteRoutes.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {ArgusConstants, ArgusErrors} from "../../src/types/ArgusTypes.sol";

import {FakeToken, FakeTracker, FakeLocker} from "./ArgusV4HookedSplitterCreatorClaim.t.sol";
import {MockQuote} from "./ArgusV4HookedSplitter6.t.sol";
import {
    P7Token,
    P7SurchargeQuote,
    P7FeeOnTransferQuote,
    P7V3Pool,
    P7V2Pair,
    P7V4Manager,
    P7MockRegistry
} from "../utils/Portal7Mocks.sol";

/*//////////////////////////////////////////////////////////////////////////
    PORTAL #7's SPLITTER: #6 PLUS THE SECOND HOP (qa-11 §6.3, unit half)

    X  the default quote is EXACTLY #6: balances and log streams compared,
       with a registry that reverts on every call; and a keep-listed quote
       is #6 in kind
    N  a non-keep quote: treasury, creator and holders paid in USDC, zero
       quote to a named recipient, liquidity still quote principal
    R  the refusal grid at `initialize`, a disabled tier included
    F  the freeze: mutating the registry after launch changes nothing, the
       tier cap included
    C  a failed conversion parks, `distribute` still runs, a retry pays
    A  allocation from realised output under a hard price move
    K  the cap: depth budget, absolute ceiling, a stolen keeper at minOut 0;
       and through the Safe's keeper forwarder, a key rotated on a live
       launch and a stolen key bounded by the ceiling, then rotated out
    S  a surcharge quote and a fee-on-transfer quote cannot push
       `balanceOf` below `accountedQuote6`
    T  the stale fallback
    L  claim pays USDC
    Z  conservation, fuzzed

    FIXTURE. The launch pool's PoolManager and StateView are one
    `P7V4Manager` at a constant price, so the NETTING swap runs for real in
    X. The route is a `P7V3Pool` at a constant price the test sets, and the
    converter is the real `ArgusUsdcConverter`. USDC is #6's `MockQuote`, so
    a push can be made to fail. Above the range the liquidity bucket is
    quote-only and a quote-only arrival needs no netting swap.
//////////////////////////////////////////////////////////////////////////*/

abstract contract Splitter7Base is Test {
    ArgusV4HookedSplitter6 internal impl6;
    ArgusV4HookedSplitter7 internal impl7;
    ArgusUsdcConverter internal conv;
    P7MockRegistry internal reg;
    MockQuote internal usdc;
    FakeToken internal tok;
    P7V4Manager internal pm;
    FakeLocker internal locker;

    address internal constant TREASURY = address(0x7EA5);
    address internal constant CREATOR = address(0xC0DE);
    address internal constant KEEPER = address(0x4EE9);
    address internal constant STRANGER = address(0x57AA);
    address internal constant HOOK = address(0x400C);

    int24 internal constant LO = -200;
    int24 internal constant HI = 200;
    uint16 internal constant T_BPS = 1_000;

    uint16[4] internal CREATOR_ONLY = [uint16(10_000), 0, 0, 0];
    uint16[4] internal MIXED = [uint16(4_000), 1_000, 3_000, 2_000];
    /// @dev No burn, so a quote-only arrival above the range needs no netting
    ///      swap at all and every figure below is exact arithmetic.
    uint16[4] internal NO_BURN = [uint16(4_000), 0, 3_000, 3_000];

    function setUp() public virtual {
        usdc = new MockQuote(6);
        tok = new FakeToken();
        pm = new P7V4Manager();
        locker = new FakeLocker();
        reg = new P7MockRegistry(address(usdc));
        conv = new ArgusUsdcConverter(address(usdc), address(pm), address(pm));
        impl7 = new ArgusV4HookedSplitter7(address(reg), address(conv), address(usdc));
        impl6 = new ArgusV4HookedSplitter6();
        reg.setKeeper(KEEPER);
        _priceAbove();
    }

    function _priceAbove() internal {
        pm.setDepth(TickMath.getSqrtRatioAtTick(1000), 1e24);
    }

    function _cfg(address quote, uint16[4] memory alloc) internal view returns (SplitterConfig memory) {
        return SplitterConfig({
            token: address(tok),
            hook: HOOK,
            locker: address(locker),
            poolManager: address(pm),
            stateView: address(pm),
            quoteAsset: quote,
            treasury: TREASURY,
            creator: CREATOR,
            poolFee: 10_000,
            tickSpacing: 200,
            // FALSE, as in #6's suites: the constant-price venue does not care
            // about ordering, and it makes "above the range" mean the
            // liquidity bucket is QUOTE-only whatever the two addresses are.
            quoteIsToken0: false,
            treasuryBps: T_BPS,
            allocation: alloc
        });
    }

    /// @dev Portal #7's call path: through #5's type and #5's struct.
    function _mk(address impl, address quote, uint16[4] memory alloc) internal returns (ArgusV4HookedSplitter7) {
        address clone = Clones.clone(impl);
        ArgusV4HookedSplitter(payable(clone)).initialize(_cfg(quote, alloc));
        ArgusV4HookedSplitter(payable(clone)).bindRange(LO, HI);
        return ArgusV4HookedSplitter7(clone);
    }

    /// @dev A quote with a v3 route to USDC at `num/den` USDC per quote unit.
    function _routed(P7Token q, uint256 num, uint256 den, uint16 surcharge, uint256 ceiling)
        internal
        returns (P7V3Pool pool)
    {
        pool = new P7V3Pool(address(q), address(usdc));
        pool.setPrice(num, den);
        usdc.mint(address(pool), 1e30);
        reg.setRoute(
            address(q),
            QuoteRoute({
                venue: QuoteVenue.V3,
                quote: address(q),
                pool: address(pool),
                usdc: address(usdc),
                fee: 10_000,
                tickSpacing: 0,
                surchargeBps: surcharge,
                maxPerWindow: ceiling
            })
        );
    }

    function _queued(ArgusV4HookedSplitter7 s) internal view returns (uint256) {
        return s.toConvertTreasury() + s.toConvertCreator() + s.toConvertDividend();
    }

    function _convert(ArgusV4HookedSplitter7 s, uint256 amountIn, uint256 minOut)
        internal
        returns (uint256 spent, uint256 got)
    {
        vm.prank(KEEPER);
        (spent, got) = s.convert(amountIn, minOut);
    }

    /// @dev The invariant every S and Z case checks, in both currencies.
    function _solvent(ArgusV4HookedSplitter7 s, address quote) internal view {
        assertGe(IERC20(quote).balanceOf(address(s)), s.accountedQuote6(), "INSOLVENT: quote below accountedQuote6");
        assertEq(usdc.balanceOf(address(s)), s.accountedUsdc6(), "USDC held is not exactly USDC owed");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    X - THE DEFAULT QUOTE IS #6, BYTE FOR BYTE IN BALANCES AND LOGS
//////////////////////////////////////////////////////////////////////////*/

contract Splitter7DifferentialTest is Splitter7Base {
    struct Run {
        bytes32 state;
        bytes32[] logs;
        uint256 netted;
        uint256 nettingFailed;
    }

    bytes32 internal constant NETTED = keccak256("Netted(bool,uint256,uint256,uint160,bool)");
    bytes32 internal constant NETTING_FAILED = keccak256("NettingSwapFailed(bool,uint256)");

    uint256 internal _nettedSeen;
    uint256 internal _failedSeen;

    function setUp() public override {
        super.setUp();
        // THE REGISTRY REVERTS ON EVERY CALL. A default-quote launch that
        // touched it would fail `initialize` with RegistryUnreadable.
        reg.setReverts(true);
        // The netting swap's venue: a constant price, stocked both ways.
        pm.setPrice(3, 2);
        usdc.mint(address(pm), 1e30);
        tok.mint(address(pm), 1e40);
    }

    /// @notice X1. Five scenarios - quote-only, token-only netted by a SELL,
    ///     quote-heavy netted by a BUY, a failed netting swap, and a
    ///     three-crank run with parked principal and a claim - each run once
    ///     through a #6 clone and once through a #7 clone at the SAME address
    ///     (state reverted between the two), and compared on every balance,
    ///     every splitter getter and the whole log stream.
    function test_X1_theDefaultQuoteIsExactlySix() public {
        _compare(CREATOR_ONLY, 1_000e6 + 7, 0, false, 1);
        _compare(CREATOR_ONLY, 0, 5_000e18, false, 1);
        _compare([uint16(0), 10_000, 0, 0], 2_000e6, 0, false, 1);
        _compare(MIXED, 700e6, 900e18, true, 1);
        _compare(MIXED, 1_234e6, 777e18, false, 3);

        // THE COMPARISON IS NOT VACUOUS: the netting swap really ran (a sell
        // and a buy) and really failed (the refused venue), on both sides.
        assertGe(_nettedSeen, 3, "INSTRUMENT DEAD: the netting swap never ran");
        assertGe(_failedSeen, 1, "INSTRUMENT DEAD: the failed-swap path never ran");
    }

    /// @notice X1b. The same comparison fuzzed over the allocation, both
    ///     arrivals and the price side of the range.
    function testFuzz_X1b_theDefaultQuoteIsExactlySix(uint16 a, uint16 b, uint16 c, uint96 q6, uint96 t18, bool below)
        public
    {
        a = uint16(bound(a, 0, 10_000));
        b = uint16(bound(b, 0, 10_000 - a));
        c = uint16(bound(c, 0, 10_000 - a - b));
        uint16[4] memory alloc = [a, b, c, uint16(10_000 - a - b - c)];
        if (below) pm.setDepth(TickMath.getSqrtRatioAtTick(-1000), 1e24);
        _compare(alloc, uint256(q6) % 1e15, uint256(t18) % 1e27, false, 2);
    }

    function _compare(uint16[4] memory alloc, uint256 q6, uint256 t18, bool refuseSwap, uint256 cranks) internal {
        uint256 snap = vm.snapshotState();
        Run memory six = _run(address(impl6), alloc, q6, t18, refuseSwap, cranks);
        vm.revertToState(snap);
        Run memory seven = _run(address(impl7), alloc, q6, t18, refuseSwap, cranks);
        vm.revertToState(snap);

        assertEq(seven.state, six.state, "a balance or a getter differs from #6");
        assertEq(seven.netted, six.netted, "#7 netted a different number of times");
        _nettedSeen += six.netted;
        _failedSeen += six.nettingFailed;
        assertEq(seven.logs.length, six.logs.length, "#7 emitted a different number of logs");
        for (uint256 i; i < six.logs.length; ++i) {
            assertEq(seven.logs[i], six.logs[i], "a log differs from #6");
        }
        assertGt(six.logs.length, 0, "CONTROL DEAD: nothing was logged, so the comparison is vacuous");
    }

    function _run(address impl, uint16[4] memory alloc, uint256 q6, uint256 t18, bool refuseSwap, uint256 cranks)
        internal
        returns (Run memory r)
    {
        FakeTracker tr = new FakeTracker(address(usdc));
        tok.setTracker(alloc[2] != 0 ? address(tr) : address(0));
        pm.setRefuse(refuseSwap);

        vm.recordLogs();
        ArgusV4HookedSplitter7 s = _mk(impl, address(usdc), alloc);
        for (uint256 i; i < cranks; ++i) {
            usdc.mint(address(s), q6);
            tok.mint(address(s), t18);
            vm.roll(block.number + 10);
            s.distribute();
        }
        if (s.claimableQuote6(CREATOR) != 0) {
            vm.prank(STRANGER);
            ArgusV4HookedSplitter6(address(s)).claim(CREATOR);
        }
        Vm.Log[] memory logs = vm.getRecordedLogs();

        r.logs = new bytes32[](logs.length);
        for (uint256 i; i < logs.length; ++i) {
            r.logs[i] = keccak256(abi.encode(logs[i].emitter, logs[i].topics, logs[i].data));
            if (logs[i].topics.length != 0 && logs[i].topics[0] == NETTED) r.netted++;
            if (logs[i].topics.length != 0 && logs[i].topics[0] == NETTING_FAILED) r.nettingFailed++;
        }
        r.state = _digest(s, address(tr));
    }

    function _digest(ArgusV4HookedSplitter7 s, address tr) internal view returns (bytes32) {
        address[6] memory who = [address(s), TREASURY, CREATOR, tr, address(locker), address(pm)];
        bytes memory acc;
        for (uint256 i; i < who.length; ++i) {
            acc = abi.encodePacked(acc, usdc.balanceOf(who[i]), tok.balanceOf(who[i]));
        }
        acc = abi.encodePacked(acc, tok.balanceOf(ArgusConstants.DEAD));
        acc = abi.encodePacked(
            acc,
            s.accountedQuote6(),
            s.accountedToken18(),
            s.pendingPrincipalQuote6(),
            s.pendingPrincipalToken18(),
            s.claimableQuote6(TREASURY),
            s.claimableQuote6(CREATOR),
            s.claimableToken18(CREATOR)
        );
        (uint64 w, uint32 u) = s.swapWindow();
        return keccak256(abi.encodePacked(acc, w, u, s.trackerPayoutAsset(), s.rewardTracker()));
    }

    /// @notice X2. A KEEP-LISTED quote is #6 in kind: the same comparison for
    ///     an 18-decimal quote the registry keeps, over the crank and the claim.
    ///     #7 emits one extra log at `initialize` (PayoutFrozen), so the streams
    ///     are compared from the first crank on.
    function test_X2_aKeepListedQuoteIsSixInKind() public {
        reg.setReverts(false);
        P7Token q = new P7Token("KEPT", 18);
        reg.setKeep(address(q), true);
        FakeTracker tr = new FakeTracker(address(q));
        tok.setTracker(address(tr));

        uint256 snap = vm.snapshotState();
        (bytes32 st6, bytes32 lg6) = _runKeep(address(impl6), q, address(tr));
        vm.revertToState(snap);
        (bytes32 st7, bytes32 lg7) = _runKeep(address(impl7), q, address(tr));

        assertEq(st7, st6, "a kept quote's balances differ from #6");
        assertEq(lg7, lg6, "a kept quote's crank logs differ from #6");
        assertEq(q.balanceOf(TREASURY) > 0, true, "the treasury was not paid in kind");
    }

    function _runKeep(address impl, P7Token q, address tr) internal returns (bytes32 st, bytes32 lg) {
        ArgusV4HookedSplitter7 s = _mk(impl, address(q), MIXED);
        if (impl == address(impl7)) assertFalse(s.converts(), "a kept quote converts");
        vm.recordLogs();
        q.mint(address(s), 1_000e18 + 3);
        s.distribute();
        vm.prank(STRANGER);
        ArgusV4HookedSplitter6(address(s)).claim(CREATOR);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bytes memory acc;
        for (uint256 i; i < logs.length; ++i) {
            acc = abi.encodePacked(acc, keccak256(abi.encode(logs[i].emitter, logs[i].topics, logs[i].data)));
        }
        lg = keccak256(acc);
        st = keccak256(
            abi.encodePacked(
                q.balanceOf(address(s)),
                q.balanceOf(TREASURY),
                q.balanceOf(CREATOR),
                q.balanceOf(tr),
                s.accountedQuote6(),
                s.pendingPrincipalQuote6(),
                usdc.balanceOf(TREASURY)
            )
        );
    }

    /// @notice X3. #7 has every #6 external signature, and the calls Portal #7
    ///     makes keep their selectors.
    function test_X3_everySixSignatureIsHere() public view {
        string[] memory k7 = vm.parseJsonKeys(
            vm.readFile("out/ArgusV4HookedSplitter7.sol/ArgusV4HookedSplitter7.json"), ".methodIdentifiers"
        );
        string[] memory k6 = vm.parseJsonKeys(
            vm.readFile("out/ArgusV4HookedSplitter6.sol/ArgusV4HookedSplitter6.json"), ".methodIdentifiers"
        );
        assertGt(k6.length, 20, "CONTROL DEAD: #6's method list is nearly empty");
        for (uint256 i; i < k6.length; ++i) {
            bool found;
            for (uint256 j; j < k7.length; ++j) {
                if (keccak256(bytes(k7[j])) == keccak256(bytes(k6[i]))) found = true;
            }
            assertTrue(found, string.concat("#7 dropped ", k6[i]));
        }
        assertEq(ArgusV4HookedSplitter7.initialize.selector, ArgusV4HookedSplitter.initialize.selector, "initialize");
        assertEq(ArgusV4HookedSplitter7.bindRange.selector, ArgusV4HookedSplitter.bindRange.selector, "bindRange");
        assertEq(ArgusV4HookedSplitter7.claim.selector, ArgusV4HookedSplitter6.claim.selector, "claim");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    N - A NON-KEEP QUOTE IS PAID IN USDC
//////////////////////////////////////////////////////////////////////////*/

contract Splitter7NonKeepTest is Splitter7Base {
    P7Token internal q;
    P7V3Pool internal pool;

    function setUp() public override {
        super.setUp();
        q = new P7Token("ARGUS", 18);
        // 1 whole quote = 0.5 USDC.
        pool = _routed(q, 1, 2e12, 0, type(uint256).max);
    }

    /// @notice N1. Treasury pushed USDC, creator accrues USDC and claims it, a
    ///     USDC tracker funded and synced; ZERO quote to any named recipient;
    ///     the liquidity share stays quote principal.
    function test_N1_namedRecipientsArePaidUsdcAndLiquidityStaysQuote() public {
        FakeTracker tr = new FakeTracker(address(usdc));
        tok.setTracker(address(tr));
        ArgusV4HookedSplitter7 s = _mk(address(impl7), address(q), NO_BURN);
        assertTrue(s.converts(), "does not convert");
        assertEq(s.keeper(), KEEPER, "keeper not frozen");

        q.mint(address(s), 1_000e18);
        s.distribute();

        // Queued, not paid: the three quote-side shares of the 1,000.
        assertEq(q.balanceOf(TREASURY), 0, "the treasury was paid in the quote");
        assertEq(s.claimableQuote6(CREATOR), 0, "the creator accrued the quote");
        assertEq(q.balanceOf(address(tr)), 0, "the tracker was funded in the quote");
        uint256 queued = _queued(s);
        assertGt(queued, 0, "nothing queued");
        assertEq(s.toConvertTreasury(), 100e18, "the treasury's tenth is not queued");
        assertEq(s.toConvertCreator(), 360e18, "the creator's 40% of the 900 is not queued");
        assertEq(s.toConvertDividend(), 270e18, "the holders' 30% of the 900 is not queued");
        // Liquidity is 3,000 of 10,000 of the 900 left: 270 of quote principal.
        assertEq(s.pendingPrincipalQuote6(), 270e18, "the liquidity share did not stay quote principal");
        assertEq(s.accountedQuote6(), queued + 270e18, "queue and principal are not exactly what is owed");
        _solvent(s, address(q));

        (uint256 spent, uint256 got) = _convert(s, type(uint256).max, 0);
        // The converter holds one unit back; it stays queued for the next.
        assertEq(spent, queued - 1, "the whole queue less the keep-back did not convert");
        assertEq(_queued(s), 1, "more than the keep-back stayed queued");

        uint256 toTreasury = usdc.balanceOf(TREASURY);
        uint256 toCreator = s.claimableUsdc6(CREATOR);
        uint256 toHolders = usdc.balanceOf(address(tr));
        assertEq(toTreasury + toCreator + toHolders, got, "realised USDC not fully allocated");
        assertGt(toTreasury, 0, "the treasury got no USDC");
        assertGt(toHolders, 0, "the holders got no USDC");
        assertEq(tr.synced(), 1, "the tracker was not synced");
        assertEq(q.balanceOf(TREASURY) + q.balanceOf(CREATOR) + q.balanceOf(address(tr)), 0, "quote reached a name");

        vm.prank(STRANGER);
        (,, uint256 paid) = s.claim(CREATOR);
        assertEq(paid, toCreator, "claim did not pay the creator's USDC");
        assertEq(usdc.balanceOf(CREATOR), toCreator, "the creator was not paid in USDC");
        _solvent(s, address(q));
    }

    /// @notice N2. IN_KIND holders on a converting launch: the dividend is a
    ///     TOKEN bucket and conversion does not touch it; treasury and creator
    ///     still convert.
    function test_N2_inKindHoldersAreUntouchedByConversion() public {
        FakeTracker tr = new FakeTracker(address(tok));
        tok.setTracker(address(tr));
        pm.setPrice(1, 1);
        tok.mint(address(pm), 1e40);
        q.mint(address(pm), 1e40);
        ArgusV4HookedSplitter7 s = _mk(address(impl7), address(q), [uint16(5_000), 0, 5_000, 0]);

        q.mint(address(s), 1_000e18);
        tok.mint(address(s), 1_000e18);
        vm.roll(block.number + 10);
        s.distribute();
        assertEq(s.toConvertDividend(), 0, "an IN_KIND dividend was queued for USDC");
        assertGt(s.toConvertCreator(), 0, "the creator was not queued");
        assertGt(tok.balanceOf(address(tr)), 0, "the IN_KIND tracker was not funded in the token");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    R - THE REFUSAL GRID AT initialize
//////////////////////////////////////////////////////////////////////////*/

contract Splitter7RefusalTest is Splitter7Base {
    P7Token internal q;

    function setUp() public override {
        super.setUp();
        q = new P7Token("ARGUS", 18);
        _routed(q, 1, 1e12, 0, type(uint256).max);
    }

    function _init(address quote, uint16[4] memory alloc) internal returns (bool ok, bytes4 sel) {
        address clone = Clones.clone(address(impl7));
        bytes memory ret;
        (ok, ret) = clone.call(abi.encodeCall(ArgusV4HookedSplitter.initialize, (_cfg(quote, alloc))));
        if (ret.length >= 4) sel = bytes4(ret);
    }

    function _expect(address quote, uint16[4] memory alloc, bytes4 want, string memory why) internal {
        (bool ok, bytes4 sel) = _init(quote, alloc);
        assertFalse(ok, string.concat("launched: ", why));
        assertEq(sel, want, string.concat("refused for another reason: ", why));
    }

    function _launches(address quote, uint16[4] memory alloc, string memory why) internal {
        (bool ok,) = _init(quote, alloc);
        assertTrue(ok, string.concat("refused: ", why));
    }

    /// @notice R1. An unreadable registry refuses a non-default launch and
    ///     cannot touch a default one.
    function test_R1_anUnreadableRegistryFailsClosed() public {
        tok.setTracker(address(0));
        reg.setReverts(true);
        _expect(address(q), CREATOR_ONLY, ArgusV4HookedSplitter7.RegistryUnreadable.selector, "unreadable");
        _launches(address(usdc), CREATOR_ONLY, "the default quote read the registry");
    }

    /// @notice R2. No route, or a route written for another quote.
    function test_R2_noRoute() public {
        tok.setTracker(address(0));
        P7Token other = new P7Token("OTHER", 18);
        _expect(address(other), CREATOR_ONLY, ArgusV4HookedSplitter7.NoRoute.selector, "no route");

        QuoteRoute memory r;
        r.venue = QuoteVenue.V3;
        r.quote = address(q);
        reg.setRoute(address(other), r);
        _expect(address(other), CREATOR_ONLY, ArgusV4HookedSplitter7.NoRoute.selector, "a route for another quote");
    }

    /// @notice R3. No keeper: nothing could ever convert.
    function test_R3_noKeeper() public {
        tok.setTracker(address(0));
        reg.setKeeper(address(0));
        _expect(address(q), CREATOR_ONLY, ArgusV4HookedSplitter7.NoKeeper.selector, "no keeper");
    }

    /// @notice R4. THE GRID: converts x tracker {none, quote, USDC, token} x
    ///     dividend {0, >0}. Two cells refuse; the rest launch.
    function test_R4_theConvertingRow() public {
        uint16[4] memory noDiv = CREATOR_ONLY;
        uint16[4] memory div = [uint16(5_000), 0, 5_000, 0];

        tok.setTracker(address(0));
        _launches(address(q), noDiv, "converts, no tracker, no dividend");
        _launches(address(q), div, "converts, no tracker, dividend (folds, as #6)");

        tok.setTracker(address(new FakeTracker(address(q))));
        _launches(address(q), noDiv, "converts, quote tracker, no dividend");
        _expect(address(q), div, ArgusV4HookedSplitter7.QuoteDividendCannotConvert.selector, "converts, quote tracker");

        tok.setTracker(address(new FakeTracker(address(usdc))));
        _launches(address(q), noDiv, "converts, USDC tracker, no dividend");
        _launches(address(q), div, "converts, USDC tracker, dividend");

        tok.setTracker(address(new FakeTracker(address(tok))));
        _launches(address(q), noDiv, "converts, token tracker, no dividend");
        _launches(address(q), div, "converts, token tracker, dividend");
    }

    /// @notice R5. THE KEEP ROW. A kept quote whose tracker pays USDC with a
    ///     dividend is the fourth refusal the grid finds: reachable only if the
    ///     Portal and this implementation disagree about the keep-list.
    function test_R5_theKeepRow() public {
        reg.setKeep(address(q), true);
        uint16[4] memory noDiv = CREATOR_ONLY;
        uint16[4] memory div = [uint16(5_000), 0, 5_000, 0];

        tok.setTracker(address(0));
        _launches(address(q), div, "keep, no tracker");
        tok.setTracker(address(new FakeTracker(address(q))));
        _launches(address(q), div, "keep, quote tracker");
        tok.setTracker(address(new FakeTracker(address(tok))));
        _launches(address(q), div, "keep, token tracker");
        tok.setTracker(address(new FakeTracker(address(usdc))));
        _launches(address(q), noDiv, "keep, USDC tracker, no dividend");
        _expect(address(q), div, ArgusV4HookedSplitter7.PayoutAssetMismatch.selector, "keep, USDC tracker");
    }

    /// @notice R7. A route on a tier the registry has not enabled: no cap to
    ///     freeze, so the launch is refused. Checked after the route itself, so
    ///     a quote with no route is still `NoRoute`; re-enabling the tier is
    ///     the control.
    function test_R7_aDisabledTierIsRefused() public {
        tok.setTracker(address(0));
        reg.setTierCap(QuoteVenue.V3, 10_000, 0);
        _expect(address(q), CREATOR_ONLY, ArgusV4HookedSplitter7.TierDisabled.selector, "disabled tier");
        P7Token other = new P7Token("OTHER", 18);
        _expect(address(other), CREATOR_ONLY, ArgusV4HookedSplitter7.NoRoute.selector, "no route, tier disabled");
        reg.setTierCap(QuoteVenue.V3, 10_000, 5_000);
        _launches(address(q), CREATOR_ONLY, "the re-enabled tier");
    }

    /// @notice R6. The implementation is locked; the constructor refuses zeros.
    function test_R6_theImplementationIsLocked() public {
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        ArgusV4HookedSplitter(payable(address(impl7))).initialize(_cfg(address(q), CREATOR_ONLY));
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        new ArgusV4HookedSplitter7(address(0), address(conv), address(usdc));
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        new ArgusV4HookedSplitter7(address(reg), address(0), address(usdc));
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        new ArgusV4HookedSplitter7(address(reg), address(conv), address(0));
    }
}

/*//////////////////////////////////////////////////////////////////////////
    F, C, A, K, T, L - THE CONVERSION ITSELF
//////////////////////////////////////////////////////////////////////////*/

contract Splitter7ConvertTest is Splitter7Base {
    P7Token internal q;
    P7V3Pool internal pool;
    FakeTracker internal tr;

    function setUp() public override {
        super.setUp();
        q = new P7Token("ARGUS", 18);
        pool = _routed(q, 1, 1e12, 0, type(uint256).max);
        tr = new FakeTracker(address(usdc));
        tok.setTracker(address(tr));
    }

    function _launchAndQueue(uint256 arrival) internal returns (ArgusV4HookedSplitter7 s) {
        s = _mk(address(impl7), address(q), NO_BURN);
        q.mint(address(s), arrival);
        s.distribute();
    }

    // ------------------------------------------------------------- F: freeze

    /// @notice F1. After launch, EVERY registry value is changed and the
    ///     registry is made to revert. The launch converts on its frozen
    ///     route, with its frozen keeper; the new keeper is refused.
    function test_F1_mutatingTheRegistryAfterLaunchChangesNothing() public {
        ArgusV4HookedSplitter7 s = _launchAndQueue(1_000e18);
        bytes32 frozen = keccak256(abi.encode(s.route()));

        P7V3Pool other = new P7V3Pool(address(q), address(usdc));
        other.setPrice(1, 1e15);
        usdc.mint(address(other), 1e30);
        QuoteRoute memory hostile = s.route();
        hostile.pool = address(other);
        reg.setRoute(address(q), hostile);
        reg.setKeep(address(q), true);
        reg.setKeeper(STRANGER);
        reg.setTierCap(QuoteVenue.V3, 10_000, 1_000_000);
        reg.setReverts(true);

        vm.expectRevert(ArgusV4HookedSplitter7.NotKeeper.selector);
        vm.prank(STRANGER);
        s.convert(1e18, 0);

        (uint256 spent, uint256 got) = _convert(s, type(uint256).max, 0);
        assertEq(got, spent / 1e12, "not converted at the frozen route's price");
        assertEq(keccak256(abi.encode(s.route())), frozen, "the route moved");
        assertEq(s.keeper(), KEEPER, "the keeper moved");
        assertEq(s.convertCapPpm(), 5_000, "the tier cap moved");
        assertTrue(s.converts(), "the keep flip reached a live launch");
        assertEq(usdc.balanceOf(address(other)), 1e30, "the hostile pool was used");

        q.mint(address(s), 10e18);
        s.distribute();
        assertGt(_queued(s), 0, "distribute stopped queueing after the registry changed");
    }

    /// @notice F2. THE TIER CAP IS FROZEN PER LAUNCH. A launch built at the
    ///     seeded 5,000 ppm keeps it after the tier is cut to 100 ppm, and a
    ///     launch built after the cut budgets at 100 ppm: same route, same
    ///     depth, each at its own frozen cap.
    function test_F2_aTierChangeNeverReachesALiveLaunch() public {
        pool.setDepth(uint160(1 << 96), 20_000e18);
        ArgusV4HookedSplitter7 live = _launchAndQueue(1_000e18);
        reg.setTierCap(QuoteVenue.V3, 10_000, 100);
        ArgusV4HookedSplitter7 later = _launchAndQueue(1_000e18);
        assertEq(live.convertCapPpm(), 5_000, "the live launch took the new cap");
        assertEq(later.convertCapPpm(), 100, "the later launch did not take the new cap");

        (uint256 liveSpent,) = _convert(live, type(uint256).max, 0);
        (uint256 laterSpent,) = _convert(later, type(uint256).max, 0);
        // 5,000 ppm and 100 ppm of 20,000e18 are 100e18 and 2e18.
        assertLe(liveSpent, 100e18, "the live launch exceeded its frozen cap");
        assertGt(liveSpent, 99e18, "the live launch was held to the new, lower cap");
        assertLe(laterSpent, 2e18, "the later launch exceeded the new cap");
        assertGt(laterSpent, 19e17, "the later launch did not use the new cap");
    }

    // ------------------------------------------------------------ C: failure

    /// @notice C1. A route that refuses, then `minOut` missed, then an
    ///     unreadable depth: each parks with the queue untouched and the
    ///     contract solvent, `distribute` still runs, and a retry pays.
    function test_C1_aFailedConversionParksAndARetryPays() public {
        ArgusV4HookedSplitter7 s = _launchAndQueue(1_000e18);
        uint256 queued = _queued(s);
        uint256 accounted = s.accountedQuote6();

        pool.setRefuse(true);
        vm.expectEmit(address(s));
        emit ArgusV4HookedSplitter7.ConversionFailed(queued, 0);
        (uint256 spent,) = _convert(s, type(uint256).max, 0);
        assertEq(spent, 0, "a refused route spent");
        pool.setRefuse(false);

        (spent,) = _convert(s, type(uint256).max, type(uint256).max);
        assertEq(spent, 0, "a minOut miss spent");

        pool.setDepth(0, 0);
        (spent,) = _convert(s, type(uint256).max, 0);
        assertEq(spent, 0, "an unreadable depth spent");
        pool.setDepth(uint160(1 << 96), 1e24);

        assertEq(_queued(s), queued, "a failure moved the queue");
        assertEq(s.accountedQuote6(), accounted, "a failure moved the accounting");
        (uint64 at,,) = s.convertWindow();
        assertEq(at, 0, "a failure spent the window's budget");
        _solvent(s, address(q));

        q.mint(address(s), 50e18);
        s.distribute();
        assertGt(_queued(s), queued, "distribute stopped after a failed conversion");

        uint256 retryQueue = _queued(s);
        (spent,) = _convert(s, type(uint256).max, 0);
        assertEq(spent, retryQueue - 1, "the retry did not convert the queue less the keep-back");
        assertEq(_queued(s), 1, "the retry left more than the keep-back");
        _solvent(s, address(q));
    }

    // ------------------------------------------------- A: realised allocation

    /// @notice A1. The route's price is moved 1,000x against the launch just
    ///     before the conversion. Every member still receives EXACTLY its
    ///     pro-rata share of what was realised, and the parts sum to it.
    ///     Mirrors #6's `HookedNettingTest` V4.
    function test_A1_aHardPriceMoveStillPaysEveryMemberAnExactShare() public {
        ArgusV4HookedSplitter7 s = _launchAndQueue(1_000e18 + 13);
        uint256 t = s.toConvertTreasury();
        uint256 c = s.toConvertCreator();
        uint256 d = s.toConvertDividend();
        uint256 total = t + c + d;

        pool.setPrice(1, 1e15);
        (, uint256 got) = _convert(s, type(uint256).max, 0);
        assertGt(got, 0, "fixture: nothing realised");

        uint256 ut = got * t / total;
        uint256 uc = got * (t + c) / total - ut;
        assertEq(usdc.balanceOf(TREASURY), ut, "the treasury's share is not exact");
        assertEq(s.claimableUsdc6(CREATOR), uc, "the creator's share is not exact");
        assertEq(usdc.balanceOf(address(tr)), got - ut - uc, "the holders' share is not the remainder");
    }

    /// @notice A2. A PARTIAL conversion debits each member pro rata and the
    ///     queue keeps the same proportions within a unit.
    function test_A2_aPartialConversionDebitsProRata() public {
        ArgusV4HookedSplitter7 s = _launchAndQueue(1_000e18);
        uint256 t = s.toConvertTreasury();
        uint256 c = s.toConvertCreator();
        uint256 total = _queued(s);

        (uint256 spent,) = _convert(s, total / 3, 0);
        assertApproxEqAbs(s.toConvertTreasury(), t - spent * t / total, 1, "treasury debit");
        assertApproxEqAbs(s.toConvertCreator(), c - (spent * (t + c) / total - spent * t / total), 1, "creator");
        assertEq(total - _queued(s), spent, "the debits do not sum to what was spent");
    }

    // ------------------------------------------------------------------ K: cap

    /// @notice K1. THE DEPTH BUDGET: 5,000 ppm of the route's quote-side depth
    ///     per hour, anchored on the first spend, refilled after the hour.
    function test_K1_theDepthBudgetBindsAndRefills() public {
        ArgusV4HookedSplitter7 s = _launchAndQueue(1_000e18);
        // Depth: L * 2^96 / sqrtP = 20,000e18 at sqrtP = 2^96 (quote side,
        // either orientation). 5,000 ppm of it is 100e18.
        pool.setDepth(uint160(1 << 96), 20_000e18);
        uint256 cap = 20_000e18 * 5_000 / 1_000_000;

        (uint256 spent,) = _convert(s, type(uint256).max, 0);
        assertLe(spent, cap, "the first conversion exceeded the depth budget");
        assertGt(spent, cap * 99 / 100, "the first conversion did not use the budget");

        vm.expectRevert(ArgusV4HookedSplitter7.ConvertCapExhausted.selector);
        _convert(s, type(uint256).max, 0);

        vm.warp(block.timestamp + 1 hours);
        (uint256 again,) = _convert(s, type(uint256).max, 0);
        assertGt(again, 0, "the budget did not refill after the window");
    }

    /// @notice K2. THE ABSOLUTE CEILING binds when the depth would allow more.
    function test_K2_theAbsoluteCeilingBinds() public {
        pool = _routed(q, 1, 1e12, 0, 25e18);
        ArgusV4HookedSplitter7 s = _launchAndQueue(1_000e18);

        (uint256 spent,) = _convert(s, type(uint256).max, 0);
        assertLe(spent, 25e18, "the ceiling did not bind");
        assertGt(spent, 24e18, "the ceiling was not used");

        // A unit or two of ceiling is left (the converter keeps one back), which
        // is below one ppm of the route's depth, so the next crank is REFUSED
        // rather than spending a whole ppm on dust (review B, N-2).
        uint256 queued = _queued(s);
        vm.expectRevert(ArgusV4HookedSplitter7.ConversionTooSmall.selector);
        _convert(s, 1e18, 0);
        assertEq(_queued(s), queued, "a refused conversion moved the queue");
    }

    /// @notice K3. A STOLEN KEEPER, minOut 0, at a price 1,000,000x against the
    ///     launch, trying as hard as it can inside one window. What it can
    ///     convert at the bad price is bounded by the cap - the min of the
    ///     depth budget and the ceiling - and nothing more.
    function test_K3_aStolenKeeperAtMinOutZeroIsBoundedByTheCap() public {
        pool = _routed(q, 1, 1e18, 0, 40e18);
        ArgusV4HookedSplitter7 s = _launchAndQueue(10_000e18);
        pool.setDepth(uint160(1 << 96), 20_000e18); // depth budget 100e18 > ceiling 40e18
        uint256 before = _queued(s);

        uint256 total;
        for (uint256 i; i < 20; ++i) {
            vm.prank(KEEPER);
            try s.convert(type(uint256).max, 0) returns (uint256 spent, uint256) {
                total += spent;
            } catch {}
        }
        assertLe(total, 40e18, "a stolen keeper converted more than the ceiling in one window");
        assertEq(before - _queued(s), total, "the queue fell by other than what was converted");
        assertGt(_queued(s), 0, "the whole queue was reachable in one window");
    }

    /// @notice K4. Only the keeper; and a launch that does not convert has none.
    function test_K4_onlyTheKeeperConverts() public {
        ArgusV4HookedSplitter7 s = _launchAndQueue(1_000e18);
        vm.expectRevert(ArgusV4HookedSplitter7.NotKeeper.selector);
        vm.prank(STRANGER);
        s.convert(1, 0);

        ArgusV4HookedSplitter7 d = _mk(address(impl7), address(usdc), CREATOR_ONLY);
        vm.expectRevert(ArgusV4HookedSplitter7.NotKeeper.selector);
        vm.prank(KEEPER);
        d.convert(1, 0);
    }

    // ----------------------------------------------------------- T: stale

    /// @notice T1. Refused until STALE_AFTER (seven days) with no successful
    ///     conversion; then anyone releases it: treasury and creator in the
    ///     QUOTE, the dividend share into liquidity principal.
    function test_T1_theStaleFallbackAfterSevenDays() public {
        ArgusV4HookedSplitter7 s = _launchAndQueue(1_000e18);
        uint256 t = s.toConvertTreasury();
        uint256 c = s.toConvertCreator();
        uint256 d = s.toConvertDividend();
        uint256 pp = s.pendingPrincipalQuote6();
        uint256 at = uint256(s.convertClock()) + 7 days;
        assertEq(s.STALE_AFTER(), 7 days, "N is not seven days");

        vm.warp(at - 1);
        vm.expectRevert(abi.encodeWithSelector(ArgusV4HookedSplitter7.NotStale.selector, at));
        vm.prank(STRANGER);
        s.releaseStale();

        vm.warp(at);
        vm.prank(STRANGER);
        s.releaseStale();

        assertEq(q.balanceOf(TREASURY), t, "the treasury was not paid in the quote");
        assertEq(s.claimableQuote6(CREATOR), c, "the creator did not accrue the quote");
        assertEq(s.pendingPrincipalQuote6(), pp + d, "the dividend share did not fold into principal");
        assertEq(_queued(s), 0, "the queue survived");
        assertEq(q.balanceOf(address(tr)), 0, "the USDC tracker was sent the quote");
        _solvent(s, address(q));

        vm.expectRevert(ArgusV4HookedSplitter7.NothingToConvert.selector);
        s.releaseStale();
    }

    /// @notice T2. A successful conversion restarts the clock, so a live route
    ///     never reaches the fallback.
    function test_T2_aConversionRestartsTheClock() public {
        ArgusV4HookedSplitter7 s = _launchAndQueue(1_000e18);
        vm.warp(block.timestamp + 6 days);
        _convert(s, _queued(s) / 2, 0);
        vm.warp(block.timestamp + 6 days);
        vm.expectRevert();
        s.releaseStale();
        vm.warp(block.timestamp + 1 days);
        s.releaseStale();
    }

    /// @notice T3. THE CASE THE CLOCK IS KEYED FOR. A full conversion leaves
    ///     the keep-back queued; the launch then idles past STALE_AFTER; new
    ///     revenue arrives. That revenue gets a FULL seven days to convert - it
    ///     is not releasable in kind on arrival.
    function test_T3_newRevenueAfterAnIdleWeekGetsItsOwnSevenDays() public {
        ArgusV4HookedSplitter7 s = _launchAndQueue(1_000e18);
        _convert(s, type(uint256).max, 0);
        assertGt(_queued(s), 0, "fixture: no keep-back left queued");

        vm.warp(block.timestamp + 8 days);
        q.mint(address(s), 500e18);
        s.distribute();
        uint256 at = uint256(s.convertClock()) + 7 days;
        assertEq(at, block.timestamp + 7 days, "the clock did not restart at the new revenue");
        vm.expectRevert(abi.encodeWithSelector(ArgusV4HookedSplitter7.NotStale.selector, at));
        s.releaseStale();

        // CONTROL: the keep-back alone WAS releasable before the revenue came.
        ArgusV4HookedSplitter7 t = _launchAndQueue(1_000e18);
        _convert(t, type(uint256).max, 0);
        vm.warp(block.timestamp + 7 days);
        t.releaseStale();
        assertEq(_queued(t), 0, "CONTROL: the idle keep-back was not releasable");
    }

    /// @notice T4. THE CLOCK IS THE QUEUE'S, NOT EACH ARRIVAL'S (review B,
    ///     N-1). A conversion restarts it and the first arrival after one
    ///     starts it, but revenue that lands while that queue is still waiting
    ///     INHERITS the running clock: a share queued an hour before the seven
    ///     days elapse is released in kind an hour later, not seven days later.
    ///     The alternative, restarting on every arrival, would let a trickle of
    ///     revenue hold a dead route's backlog past the fallback for ever.
    function test_T4_aLaterArrivalInheritsTheRunningClock() public {
        ArgusV4HookedSplitter7 s = _launchAndQueue(1_000e18);
        _convert(s, type(uint256).max, 0);
        uint256 converted = s.convertClock();

        vm.warp(block.timestamp + 1 days);
        q.mint(address(s), 10e18);
        s.distribute();
        uint256 started = s.convertClock();
        assertEq(started, block.timestamp, "the first arrival after a conversion did not start the clock");
        assertGt(started, converted, "the clock did not move");

        vm.warp(started + 7 days - 1 hours);
        q.mint(address(s), 500e18);
        s.distribute();
        assertEq(s.convertClock(), started, "a later arrival restarted the clock");
        assertGt(_queued(s), 0, "nothing queued");

        vm.warp(started + 7 days);
        s.releaseStale();
        assertEq(_queued(s), 0, "the fallback did not release the queue the later arrival joined");
    }

    // ------------------------------------------------------------- L: claim

    /// @notice L1. A treasury the USDC refuses (blacklisted) parks to
    ///     claimableUsdc6, and anyone's claim pays it once the block lifts.
    function test_L1_aRefusedTreasuryUsdcPushParksAndIsClaimable() public {
        ArgusV4HookedSplitter7 s = _launchAndQueue(1_000e18);
        usdc.setBlacklisted(TREASURY, true);
        _convert(s, type(uint256).max, 0);
        uint256 parked = s.claimableUsdc6(TREASURY);
        assertGt(parked, 0, "the refused push did not park");
        assertEq(usdc.balanceOf(TREASURY), 0, "the refused push moved money");
        _solvent(s, address(q));

        usdc.setBlacklisted(TREASURY, false);
        vm.prank(STRANGER);
        (,, uint256 paid) = s.claim(TREASURY);
        assertEq(paid, parked, "claim paid other than the parked USDC");
        assertEq(usdc.balanceOf(TREASURY), parked, "the treasury was not paid");
        _solvent(s, address(q));

        vm.expectRevert(ArgusV4HookedSplitter7.NothingToClaim.selector);
        s.claim(TREASURY);
    }
}

/*//////////////////////////////////////////////////////////////////////////
    S - SURCHARGE AND FEE-ON-TRANSFER QUOTES CANNOT MAKE IT INSOLVENT
//////////////////////////////////////////////////////////////////////////*/

/*//////////////////////////////////////////////////////////////////////////
    K - THE KEEPER FORWARDER: ROTATION ON LIVE LAUNCHES
//////////////////////////////////////////////////////////////////////////*/

contract Splitter7KeeperForwarderTest is Splitter7Base {
    ArgusKeeperForwarder internal fwd;
    P7Token internal q;
    P7V3Pool internal pool;

    address internal constant SAFE = address(0x5AFE);
    address internal constant KEY_A = address(0xA11CE);
    address internal constant KEY_B = address(0xB0B);
    address internal constant THIEF = address(0x7E1F);

    function setUp() public override {
        super.setUp();
        // What the real registry does: its keeper is the forwarder it
        // created, so every launch below freezes the forwarder, never a key.
        fwd = new ArgusKeeperForwarder(SAFE);
        reg.setKeeper(address(fwd));
        q = new P7Token("ARGUS", 18);
        pool = _routed(q, 1, 1e12, 0, type(uint256).max);
        tok.setTracker(address(new FakeTracker(address(usdc))));
    }

    function _launchAndQueue(uint256 arrival) internal returns (ArgusV4HookedSplitter7 s) {
        s = _mk(address(impl7), address(q), NO_BURN);
        q.mint(address(s), arrival);
        s.distribute();
    }

    /// @notice K5. ROTATION ON A LIVE LAUNCH. The launch froze the forwarder.
    ///     The Safe accepts key A and A converts; the Safe adds B and refuses
    ///     A; on the SAME launch A is refused and B converts. No key can call
    ///     the splitter directly, the rotated one included.
    function test_K5_aRotatedKeyIsRefusedAndItsSuccessorAcceptedOnALiveLaunch() public {
        ArgusV4HookedSplitter7 s = _launchAndQueue(1_000e18);
        assertEq(s.keeper(), address(fwd), "the launch did not freeze the forwarder");

        vm.prank(SAFE);
        fwd.setKeeper(KEY_A, true);
        vm.prank(KEY_A);
        (uint256 spentA,) = fwd.convert(address(s), 100e18, 0);
        assertGt(spentA, 0, "CONTROL: key A could not convert");

        vm.startPrank(SAFE);
        fwd.setKeeper(KEY_B, true);
        fwd.setKeeper(KEY_A, false);
        vm.stopPrank();

        vm.expectRevert(ArgusKeeperForwarder.NotKeeper.selector);
        vm.prank(KEY_A);
        fwd.convert(address(s), 100e18, 0);

        vm.prank(KEY_B);
        (uint256 spentB, uint256 gotB) = fwd.convert(address(s), 100e18, 0);
        assertGt(spentB, 0, "the new key could not convert on the live launch");
        assertEq(gotB, spentB / 1e12, "the new key's conversion was not at the route's price");

        address[2] memory keys = [KEY_A, KEY_B];
        for (uint256 i; i < 2; ++i) {
            vm.expectRevert(ArgusV4HookedSplitter7.NotKeeper.selector);
            vm.prank(keys[i]);
            s.convert(1e18, 0);
        }
    }

    /// @notice K6. A STOLEN KEY, THROUGH THE FORWARDER, minOut 0, at a price
    ///     1,000,000x against the launch: bounded by the route's ceiling inside
    ///     one window exactly as K3's keeper is. Once the Safe rotates it out
    ///     it converts nothing more, in that window or the next, while the
    ///     launch's frozen state is untouched.
    function test_K6_aStolenKeyIsBoundedByTheCeilingThenRotatedOut() public {
        pool = _routed(q, 1, 1e18, 0, 40e18);
        ArgusV4HookedSplitter7 s = _launchAndQueue(10_000e18);
        pool.setDepth(uint160(1 << 96), 20_000e18); // depth budget 100e18 > ceiling 40e18
        vm.prank(SAFE);
        fwd.setKeeper(THIEF, true);
        uint256 before = _queued(s);

        uint256 total;
        for (uint256 i; i < 20; ++i) {
            vm.prank(THIEF);
            try fwd.convert(address(s), type(uint256).max, 0) returns (uint256 spent, uint256) {
                total += spent;
            } catch {}
        }
        assertLe(total, 40e18, "a stolen key converted more than the ceiling in one window");
        assertGt(total, 39e18, "fixture: the thief did not reach the ceiling");
        assertEq(before - _queued(s), total, "the queue fell by other than what was converted");

        vm.prank(SAFE);
        fwd.setKeeper(THIEF, false);
        uint256 afterRotation = _queued(s);
        vm.warp(block.timestamp + 1 hours);
        vm.expectRevert(ArgusKeeperForwarder.NotKeeper.selector);
        vm.prank(THIEF);
        fwd.convert(address(s), type(uint256).max, 0);
        assertEq(_queued(s), afterRotation, "the rotated-out key moved the queue");
        assertEq(s.keeper(), address(fwd), "the rotation changed the launch");
    }

    /// @notice K7. THE WINDOW IS THE ROUTE'S, NOT THE LAUNCH'S (review B, M-1).
    ///     Three launches on ONE route, cranked in one block by one key at
    ///     minOut 0: TOGETHER they sell at most the route's ceiling, where
    ///     per-launch metering allowed three of them (the review measured
    ///     14,999 ppm of one route's depth against a 5,000 ppm ceiling). A
    ///     fourth crank in the same window moves nothing, and after the hour
    ///     the route may spend a ceiling again (the control).
    function test_K7_threeLaunchesOnOneRouteShareOneRouteCeiling() public {
        pool = _routed(q, 1, 1e12, 0, 40e18);
        ArgusV4HookedSplitter7[3] memory all =
            [_launchAndQueue(1_000e18), _launchAndQueue(1_000e18), _launchAndQueue(1_000e18)];
        // Per launch the ppm budget is 100e18, well above the route's 40e18
        // ceiling, so only the route's own window can bind here.
        pool.setDepth(uint160(1 << 96), 20_000e18);
        vm.prank(SAFE);
        fwd.setKeeper(KEY_A, true);

        uint256 queuedBefore;
        uint256 total;
        for (uint256 i; i < 3; ++i) {
            queuedBefore += _queued(all[i]);
            vm.prank(KEY_A);
            try fwd.convert(address(all[i]), type(uint256).max, 0) returns (uint256 spent, uint256) {
                total += spent;
            } catch {}
        }
        assertLe(total, 40e18, "three launches on one route sold more than the route's ceiling");
        assertGt(total, 39e18, "fixture: the route's window went unused");

        uint256 queuedAfter = _queued(all[0]) + _queued(all[1]) + _queued(all[2]);
        assertEq(queuedBefore - queuedAfter, total, "the queues fell by other than what was sold");

        vm.prank(KEY_A);
        try fwd.convert(address(all[0]), type(uint256).max, 0) returns (uint256 more, uint256) {
            assertEq(more, 0, "a fourth crank in the same window spent more");
        } catch {}
        assertEq(
            _queued(all[0]) + _queued(all[1]) + _queued(all[2]), queuedAfter, "a fourth crank moved a queue"
        );

        vm.warp(block.timestamp + 1 hours);
        vm.prank(KEY_A);
        (uint256 again,) = fwd.convert(address(all[1]), type(uint256).max, 0);
        assertGt(again, 0, "the route's window did not refill after the hour");
    }
}

contract Splitter7QuoteQuirksTest is Splitter7Base {
    /// @notice S1. An ArgusTaxToken-shaped quote at 1%, route buffer 1%: every
    ///     conversion pays the full surcharge, it is debited from the queue
    ///     and from nothing else, and after every step `balanceOf >=
    ///     accountedQuote6` - with parked principal and a parked claim both
    ///     present to be stolen from.
    function test_S1_aSurchargeQuoteCannotPushBalanceBelowAccounted() public {
        P7SurchargeQuote q = new P7SurchargeQuote(100);
        P7V3Pool pool = _routed(P7Token(address(q)), 1, 1e12, 100, type(uint256).max);
        q.setMainPool(address(pool));
        tok.setTracker(address(new FakeTracker(address(usdc))));
        ArgusV4HookedSplitter7 s = _mk(address(impl7), address(q), NO_BURN);

        q.mint(address(s), 1_000e18);
        s.distribute();
        uint256 principal = s.pendingPrincipalQuote6();
        assertGt(principal, 0, "fixture: no parked principal to protect");
        _solvent(s, address(q));

        for (uint256 i; i < 3; ++i) {
            uint256 queuedBefore = _queued(s);
            uint256 taxBefore = q.surchargeTaken();
            (uint256 spent,) = _convert(s, queuedBefore / 3 + 1, 0);
            uint256 tax = q.surchargeTaken() - taxBefore;
            assertGt(tax, 0, "the surcharge was not paid");
            assertEq(queuedBefore - _queued(s), spent, "the surcharge was not debited from the queue");
            assertEq(s.pendingPrincipalQuote6(), principal, "the surcharge touched parked principal");
            _solvent(s, address(q));
        }
        s.distribute();
        _solvent(s, address(q));
    }

    /// @notice S2. A fee-on-transfer quote: the pull into the converter loses
    ///     the fee, the splitter debits what its own balance lost, and stays
    ///     solvent.
    function test_S2_aFeeOnTransferQuoteStaysSolvent() public {
        P7FeeOnTransferQuote q = new P7FeeOnTransferQuote(50);
        // v2, because a v3 pool refuses a fee-on-transfer payment outright
        // (its balance check runs after the callback). The real registry
        // refuses this route until the Safe enables (v2, 3000); the mock
        // enables it here because the converter supports v2.
        reg.setTierCap(QuoteVenue.V2, 3_000, 5_000);
        P7V2Pair pair = new P7V2Pair(address(q), address(usdc));
        q.mint(address(pair), 1_000_000e18);
        usdc.mint(address(pair), 1_000_000e6);
        pair.sync();
        reg.setRoute(
            address(q),
            QuoteRoute({
                venue: QuoteVenue.V2,
                quote: address(q),
                pool: address(pair),
                usdc: address(usdc),
                fee: 3_000,
                tickSpacing: 0,
                surchargeBps: 0,
                maxPerWindow: type(uint256).max
            })
        );
        tok.setTracker(address(0));
        ArgusV4HookedSplitter7 s = _mk(address(impl7), address(q), CREATOR_ONLY);

        q.mint(address(s), 1_000e18);
        s.distribute();
        _solvent(s, address(q));
        uint256 queued = _queued(s);
        (uint256 spent, uint256 got) = _convert(s, queued, 0);
        assertGt(got, 0, "nothing realised");
        assertEq(queued - _queued(s), spent, "the debit is not the measured loss");
        _solvent(s, address(q));
    }
}

/*//////////////////////////////////////////////////////////////////////////
    Z - CONSERVATION, FUZZED
//////////////////////////////////////////////////////////////////////////*/

contract Splitter7ConservationTest is Splitter7Base {
    /// @notice Z1. Any allocation, any arrivals, any sequence of conversion
    ///     sizes and prices, a surcharge quote: the queue is exactly what was
    ///     queued minus what was spent, realised USDC is fully allocated, and
    ///     the contract is solvent in both currencies after every step.
    function testFuzz_Z1_conservation(uint16 a, uint16 c, uint96 arrival, uint96[3] memory sizes, uint16 pxSeed)
        public
    {
        a = uint16(bound(a, 0, 10_000));
        c = uint16(bound(c, 0, 10_000 - a));
        uint16[4] memory alloc = [a, 0, c, uint16(10_000 - a - c)];
        uint256 arr = bound(uint256(arrival), 1e6, 1e27);

        P7SurchargeQuote q = new P7SurchargeQuote(100);
        P7V3Pool pool = _routed(P7Token(address(q)), 1, 1e12, 100, type(uint256).max);
        q.setMainPool(address(pool));
        FakeTracker tr = new FakeTracker(address(usdc));
        tok.setTracker(c != 0 ? address(tr) : address(0));
        ArgusV4HookedSplitter7 s = _mk(address(impl7), address(q), alloc);

        q.mint(address(s), arr);
        s.distribute();
        uint256 queuedIn = _queued(s);
        _solvent(s, address(q));

        uint256 spentTotal;
        uint256 realised;
        for (uint256 i; i < 3; ++i) {
            pool.setPrice(1, 1e9 + uint256(pxSeed) * 1e6 * (i + 1));
            uint256 want = bound(uint256(sizes[i]), 0, 1e27);
            if (_queued(s) < 2) break;
            vm.prank(KEEPER);
            try s.convert(want, 0) returns (uint256 spent, uint256 got) {
                spentTotal += spent;
                realised += got;
            } catch {}
            assertEq(_queued(s), queuedIn - spentTotal, "the queue is not queued minus spent");
            _solvent(s, address(q));
        }

        uint256 paid = usdc.balanceOf(TREASURY) + usdc.balanceOf(address(tr)) + s.accountedUsdc6();
        assertEq(paid, realised, "realised USDC is not fully allocated");
    }
}
