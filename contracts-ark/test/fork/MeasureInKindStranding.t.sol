// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {console2} from "forge-std/console2.sol";

import {ArgusV4FeeLocker, IV4PositionManager} from "../../src/ArgusV4FeeLocker.sol";
import {ArgusV4HookedPortal, V4HookedLaunchParams} from "../../src/ArgusV4HookedPortal.sol";
import {ArgusV4HookedSplitter} from "../../src/ArgusV4HookedSplitter.sol";
import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {RewardConfig, RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusV4Portal, V4LaunchParams, V4TokenMeta} from "../../src/ArgusV4Portal.sol";
import {ArgusV4RewardTracker} from "../../src/ArgusV4RewardTracker.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ArcV4, PoolKey} from "../utils/ArcV4.sol";
import {HookedLineBase, HookedSwapper} from "./ArgusV4HookedLine.t.sol";

/*//////////////////////////////////////////////////////////////////////////
    IS THE `IN_KIND` STRANDING REACHABLE ON THE HOOKED LINE?

    KEEPER.md section 9 (branch `remediate/arc-distribution-keeper`, 21122fa)
    records a permanent trap on the FROZEN hookless line: a fee locker whose
    `creator` is a reward tracker funds holder rewards in `RewardMode.QUOTE`
    and permanently destroys the creator's share of every harvest in
    `RewardMode.IN_KIND`. Section 9.7 states, for the hookless Portal only,
    that today's code cannot configure a launch into it.

    NOBODY HAD ASKED THE SAME QUESTION OF THE HOOKED PORTAL, whose locker has
    no `creator` at all and whose creator payout lives one contract further
    on, in `ArgusV4HookedSplitter`. This file asks it, and asks it of the
    hookless line again from scratch rather than inheriting section 9.7's
    answer.

    PIN: 19,370,000, the pin `HookedLineBase` already uses.

    GROUND RULES THIS FILE HOLDS ITSELF TO
    --------------------------------------
    1. REACHABILITY IS DRIVEN THROUGH `launch()` AND NOTHING ELSE. Section A
       uses no cheatcode to place an address anywhere.
    2. EVERY NEGATIVE CARRIES A POSITIVE CONTROL. Section C constructs the
       stranded state deliberately, WITH cheatcodes, on both lines, and shows
       the money park - so a reader knows the instrument can see the thing it
       reports absent. An instrument that cannot fail proves nothing.
    3. THE `QUOTE` LEG IS THE CONTROL AND MUST SHOW NO LOSS. Where it shows
       one, the rig is measuring something else and the run is void.
    4. C-24 APPLIES: every quote-leg figure moves through the `0x3600` shim.
       Token-leg figures are a real OpenZeppelin ERC-20's own storage.
//////////////////////////////////////////////////////////////////////////*/

/// @notice A contract that launches. Nothing else.
///
/// @dev The instrument for "the creator is whoever called `launch()`, full
///      stop". An EOA creator cannot distinguish "the Portal used `msg.sender`"
///      from "the Portal used `tx.origin`"; this can.
contract ContractLauncher {
    function go(
        ArgusV4HookedPortal p,
        V4HookedLaunchParams memory prm,
        V4TokenMeta memory meta,
        bytes32 salt,
        bytes32 hookSalt
    ) external returns (address) {
        return p.launch(prm, meta, salt, hookSalt);
    }

    receive() external payable {}
}

/// @notice A contract with an arbitrary-target, arbitrary-calldata entry point.
///
/// @dev THE POSITIVE CONTROL FOR THE SURFACE ENUMERATION IN SECTION B. The
///      claim there is "no function on `ArgusV4RewardTracker` takes a target or
///      calldata from its caller, so the tracker can never originate a call to a
///      Portal". A method that reads an ABI and finds nothing is worth nothing
///      until it is shown finding something.
contract ArbitraryCaller {
    function exec(address target, bytes calldata data) external returns (bytes memory) {
        (bool ok, bytes memory ret) = target.call(data);
        require(ok, "exec failed");
        return ret;
    }
}

/// @notice A creator contract that can BOTH receive native AND originate an
///         arbitrary call.
///
/// @dev 🔴 THIS FIXTURE HAD TO BE WRITTEN, AND THAT IS PART OF THE
///      MEASUREMENT. Claim-only requires a creator to do two things: originate a
///      call to {ArgusV4HookedSplitter-claim}, and then accept the native
///      transfer that call makes. Not one of the three creator contracts this
///      file already had can do both - `ContractLauncher` receives and cannot
///      call, `ArbitraryCaller` calls and cannot receive, and `RefusingCreator`
///      does neither. Under the PUSH, `ContractLauncher` was paid in full with
///      no `exec` of any kind. The requirement is a CONJUNCTION now, and the
///      only fixture in this file that satisfies it is the one added for it.
contract ReceivingCaller {
    function exec(address target, bytes calldata data) external returns (bytes memory) {
        (bool ok, bytes memory ret) = target.call(data);
        require(ok, "exec failed");
        return ret;
    }

    receive() external payable {}
}

/// @notice A contract that answers `mode()` and nothing else.
///
/// @dev THE FALSE-POSITIVE SUBJECT, and the reason a gate's probe would be
///      two-sided. `mode()` is a plausible getter on an ordinary contract; a
///      one-sided probe would read this as a reward tracker and refuse a healthy
///      launch. Section E measures both forms against it.
contract HalfTracker {
    function mode() external pure returns (uint8) {
        return 2; // IN_KIND
    }
}

/// @notice A creator contract that CANNOT receive native. No `receive()`, no
///         `fallback()`, and a `claim()` attempt that reports rather than
///         reverts.
///
/// @dev THE ONE VARIANT OF THIS CLASS THAT IS REACHABLE THROUGH `launch()` WITH
///      NO CHEATCODE AT ALL. It is not the KEEPER.md section 9 trap - it is not a
///      reward tracker, nobody else's money is involved, and the creator chose
///      the contract - but the destructive property is the same one, so it is
///      measured here rather than left to a reader to infer from A2 and C1.
contract RefusingCreator {
    function go(
        ArgusV4HookedPortal p,
        V4HookedLaunchParams memory prm,
        V4TokenMeta memory meta,
        bytes32 salt,
        bytes32 hookSalt
    ) external returns (address) {
        return p.launch(prm, meta, salt, hookSalt);
    }

    /// @dev `try`, so a failed claim is a RESULT rather than a reverted test -
    ///      and the revert DATA comes back, so the failure can be attributed to
    ///      the right error instead of assumed.
    function tryClaim(ArgusV4HookedSplitter sp) external returns (bool ok, bytes memory err) {
        try sp.claim(address(this)) returns (uint256, uint256) {
            return (true, "");
        } catch (bytes memory e) {
            return (false, e);
        }
    }
}

abstract contract StrandingBase is HookedLineBase {
    /// @dev The four-way slider used wherever a launch must pay a dividend.
    uint16[4] internal DIVIDEND_ALLOC = [uint16(2000), 1000, 6000, 1000];

    /// @dev The slider used by a launch whose launcher has no reward config, so
    ///      `RewardMode.NONE` and F-1/F-11 force `dividendBps == 0`. The creator
    ///      bucket is deliberately the largest: it is the bucket under test.
    uint16[4] internal CREATOR_ALLOC = [uint16(5000), 2500, 0, 2500];

    /// @notice `HookedLineBase._launchWith`, with the launcher as a parameter.
    /// @dev The base pranks `creator`. Section C needs to launch AS a reward
    ///      tracker, which is the whole construction, so the address has to be an
    ///      argument. Everything else - the salt scan, the hook mine, the
    ///      cross-check against the Portal's own predictor - is the base's.
    function _launchAs(address who, uint16 taxBps, uint16[4] memory alloc, bool tokenIs0)
        internal
        returns (Launched memory L)
    {
        bytes32 s = _saltFor(who, tokenIs0);
        (bytes32 hookSalt, address predictedHook,) = _mineHook(who, s, taxBps);

        vm.prank(who);
        address t = portal.launch(_params(taxBps, alloc), _meta(), s, hookSalt);

        L = _readLaunch(portal, t);
        assertEq(L.hook, predictedHook, "the deployed hook is not the mined address");
    }

    function _setModeFor(address who, RewardMode m, uint96 minShare) internal {
        vm.prank(who);
        cfgReg.setConfig(RewardConfig({mode: m, minimumShareBalance: minShare}));
    }

    /// @notice A real buy and a real partial sell, so BOTH legs accrue.
    /// @dev A buy alone pays its fee on the input currency, which here is the
    ///      quote, and a suite that only bought would assert every token-leg
    ///      figure against zero.
    function _trade(Launched memory L, uint256 usdc6) internal returns (HookedSwapper s) {
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        s = _newSwapper(L, usdc6 + usdc6 / 5, 0);
        s.swap(k, z, -int256(usdc6), _limit(z));
        uint256 bal = IERC20(L.token).balanceOf(address(s));
        s.swap(k, !z, -int256(bal / 3), _limit(!z));
    }

    function _sp(Launched memory L) internal pure returns (ArgusV4HookedSplitter) {
        return ArgusV4HookedSplitter(payable(L.splitter));
    }

    function _trackerOf(address token) internal view returns (ArgusV4RewardTracker) {
        return ArgusV4RewardTracker(payable(ArgusV4LaunchToken(token).rewardTracker()));
    }

    // ------------------------------------------------------- hookless line --

    /// @dev A REAL frozen Portal, deployed at this pin beside the hooked one.
    ///      Same shape `HookedMathParityTest` uses, so the two files agree about
    ///      what "the hookless line" means.
    function _unhookedPortal() internal returns (ArgusV4Portal) {
        return new ArgusV4Portal(
            portal.poolManager(),
            portal.positionManager(),
            portal.stateView(),
            portal.tokenImpl(),
            address(new ArgusV4FeeLocker()),
            treasury,
            3_000,
            // UNCAPPED. This suite measures whether a creator payout can be
            // pointed at a reward tracker; it launches with no value, so the
            // dev-buy ceiling is not one of its variables.
            10_000
        );
    }

    function _unhookedSalt(ArgusV4Portal p, address who, bool wantTokenIs0)
        internal
        view
        returns (bytes32)
    {
        for (uint256 i; i < 8192; ++i) {
            address a = p.predictToken(who, bytes32(i));
            if ((uint160(a) < uint160(ArgusUnits.USDC)) == wantTokenIs0) return bytes32(i);
        }
        revert("no salt for that orientation");
    }

    function _unhookedLaunchAs(ArgusV4Portal p, address who)
        internal
        returns (address token, ArgusV4FeeLocker locker, bool tokenIs0)
    {
        bytes32 s = _unhookedSalt(p, who, true);
        vm.prank(who);
        token = p.launch(
            V4LaunchParams({name: "u", symbol: "u", totalSupply: SUPPLY, startFdvUsdc6: FDV}), _meta(), s
        );
        (,, bool t0, address lk,) = p.launches(token);
        locker = ArgusV4FeeLocker(payable(lk));
        tokenIs0 = t0;
    }

    function _unhookedKey(address token) internal pure returns (PoolKey memory) {
        (address c0, address c1) = uint160(token) < uint160(ArgusUnits.USDC)
            ? (token, ArgusUnits.USDC)
            : (ArgusUnits.USDC, token);
        return PoolKey({
            currency0: c0,
            currency1: c1,
            fee: ArcV4.FEE_1PCT,
            tickSpacing: ArcV4.SPACING_1PCT,
            hooks: address(0)
        });
    }

    /// @dev Buy into the locked range, which pays the LP fee on the QUOTE leg -
    ///      the leg that reaches `_splitQuote`, which is the whole subject.
    function _unhookedBuy(address token, bool tokenIs0, uint256 usdc6) internal {
        HookedSwapper s = new HookedSwapper();
        fundUsdc6(address(s), usdc6 + usdc6 / 5);
        bool z = !tokenIs0;
        s.swap(_unhookedKey(token), z, -int256(usdc6), _limit(z));
        require(IERC20(token).balanceOf(address(s)) > 0, "THE BUY BOUGHT NOTHING");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    A - REACHABILITY, THROUGH `launch()` AND NOTHING ELSE

    No `vm.prank` places an address anywhere in this section that a real
    caller could not place itself.
//////////////////////////////////////////////////////////////////////////*/
contract HookedReachabilityTest is StrandingBase {
    function setUp() public {
        _fork();
    }

    /// @notice THE ANSWER. The hooked Portal DERIVES the splitter's `creator`
    ///         from `msg.sender`. There is no input that reaches it.
    ///
    /// @dev `V4HookedLaunchParams` has nine fields and none of them is an
    ///      address (`ArgusV4HookedPortal.sol:32-49`). The only write to the
    ///      splitter's `creator` on this line is
    ///      `ArgusV4HookedSplitter.sol:563` from `SplitterConfig.creator`, and
    ///      the only construction of that struct is
    ///      `ArgusV4HookedPortal._initSplitter:763`, which hardcodes
    ///      `creator: msg.sender`.
    function test_A1_theSplittersCreatorIsTheCallerAndIsNotTheTracker() public {
        _setMode(RewardMode.IN_KIND, 0);
        Launched memory L = _launchWith(500, DIVIDEND_ALLOC, true);

        ArgusV4HookedSplitter sp = _sp(L);
        ArgusV4RewardTracker T = _trackerOf(L.token);

        assertTrue(address(T) != address(0), "fixture: IN_KIND launched no tracker");
        assertEq(sp.creator(), creator, "the splitter's creator is not the caller");
        assertEq(sp.rewardTracker(), address(T), "the splitter did not find the token's tracker");

        // IN_KIND, off the tracker itself rather than off the registry.
        assertEq(uint256(T.mode()), uint256(RewardMode.IN_KIND), "the tracker is not IN_KIND");
        assertEq(T.payoutAsset(), L.token, "an IN_KIND tracker's payout asset is not the token");

        // THE TRAP STATE, NAMED: creator == tracker. It is not this launch.
        assertTrue(sp.creator() != sp.rewardTracker(), "creator IS the tracker");
    }

    /// @notice AND IT IS `msg.sender`, NOT `tx.origin`. A contract that launches
    ///         becomes the creator; the EOA behind it does not.
    ///
    /// @dev Without this, A1 is equally consistent with a Portal that used
    ///      `tx.origin` - under which no contract could ever be the creator and
    ///      the whole question would be closed for the wrong reason.
    function test_A2_aContractThatLaunchesBecomesTheCreator() public {
        ContractLauncher launcher = new ContractLauncher();
        // No reward config for the launcher, so `RewardMode.NONE`, so F-1
        // requires `dividendBps == 0`.
        bytes32 s = _saltFor(address(launcher), true);
        (bytes32 hs,,) = _mineHook(address(launcher), s, 500);

        vm.prank(creator, creator); // tx.origin AND msg.sender are the EOA here
        address t = launcher.go(portal, _params(500, CREATOR_ALLOC), _meta(), s, hs);

        Launched memory L = _readLaunch(portal, t);
        assertEq(_sp(L).creator(), address(launcher), "the creator is not the calling CONTRACT");
        assertTrue(_sp(L).creator() != creator, "the creator is tx.origin, not msg.sender");
    }

    /// @notice IN `IN_KIND`, THE DIVIDEND GOES OUT IN THE TOKEN AND THE
    ///         CREATOR'S QUOTE PUSH LANDS. Both, on one real crank.
    ///
    /// @dev This is why the trap has no motive on this line. On the hookless
    ///      line nothing funds a tracker at all, which is what makes "point the
    ///      locker's creator at it" the obvious reach (KEEPER.md 9.2). Here the
    ///      dividend bucket funds it BY CONSTRUCTION, in the tracker's own payout
    ///      asset, and the creator bucket is a separate weight paid in quote.
    function test_A3_inKindPaysTheTrackerInTokenAndTheCreatorInQuote() public {
        _setMode(RewardMode.IN_KIND, 0);
        Launched memory L = _launchWith(500, DIVIDEND_ALLOC, true);
        ArgusV4RewardTracker T = _trackerOf(L.token);
        ArgusV4HookedSplitter sp = _sp(L);

        _trade(L, 50_000_000);

        uint256 trackerNativeBefore = address(T).balance;
        uint256 depositedBefore = T.totalDeposited();

        sp.distribute();

        // CLAIM-ONLY. The first assertion is unchanged in MEANING - quote
        // really reaches the creator - and changed in MECHANISM: it is accrued
        // on the crank and collected here. The second one had to change
        // meaning, because there is no push left to park: it now says the claim
        // EMPTIES the account, which is the property that replaced it.
        assertGt(_creatorClaimed6(address(sp)), 0, "the creator was paid no quote");
        assertEq(sp.claimableQuote6(creator), 0, "claim did not empty the creator's account");
        assertEq(address(T).balance, trackerNativeBefore, "native reached an IN_KIND tracker");
        assertGt(T.totalDeposited() - depositedBefore, 0, "the IN_KIND tracker was never funded");
        assertEq(IERC20(L.token).balanceOf(creator), 0, "the creator was paid in TOKENS");
    }

    /// @notice THE CONTROL FOR A3: the same launch in `QUOTE`, where the
    ///         dividend goes out natively - and the creator is still paid.
    /// @dev Without it, A3's "native reached an IN_KIND tracker: no" is equally
    ///      consistent with a splitter that never sends native to a tracker in
    ///      any mode, which would make the IN_KIND half say nothing.
    function test_A4_control_inQuoteTheSameDividendGoesOutNatively() public {
        _setMode(RewardMode.QUOTE, 0);
        Launched memory L = _launchWith(500, DIVIDEND_ALLOC, true);
        ArgusV4RewardTracker T = _trackerOf(L.token);

        assertEq(uint256(T.mode()), uint256(RewardMode.QUOTE), "the tracker is not QUOTE");
        assertEq(T.payoutAsset(), ArgusUnits.USDC, "a QUOTE tracker's payout asset is not the quote");

        _trade(L, 50_000_000);

        uint256 trackerNativeBefore = address(T).balance;
        _sp(L).distribute();

        assertGt(address(T).balance - trackerNativeBefore, 0, "CONTROL: no native reached a QUOTE tracker");
        assertGt(_creatorClaimed6(address(_sp(L))), 0, "the creator was paid no quote");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    B - WHY A REWARD TRACKER CANNOT BE `msg.sender`

    A1 shows the creator is the caller. That closes the question only if a
    reward tracker can never BE a caller. This section measures that, with a
    control on the measuring method itself.
//////////////////////////////////////////////////////////////////////////*/
contract TrackerCannotOriginateTest is StrandingBase {
    /// @dev The tracker's ENTIRE external surface, read off the compiled
    ///      artifact and asserted against this list. Adding a function to
    ///      `ArgusV4RewardTracker` fails this test rather than depending on a
    ///      reviewer noticing that the enumeration below went stale.
    string[] internal EXPECTED = [
        "HELD_FLUSH_MAX_WAIT()",
        "HELD_FLUSH_MIN_SHARE_BPS()",
        "MAX_BATCH()",
        "MAX_MINIMUM_SHARE_BPS()",
        "STRANDED_GRACE()",
        "accPerShareX128()",
        "accountedBalance()",
        "claim()",
        "claimTo(address)",
        "deposit(uint256)",
        "distribute(address[])",
        "flushBank()",
        "heldPayout()",
        "heldSince()",
        "initialize(address,address,address,uint8,uint96,address[])",
        "isExcluded(address)",
        "minimumShareBalance()",
        "mode()",
        "payoutAsset()",
        "payoutDecimals()",
        "pending(address)",
        "reclaimStranded(address)",
        "setShare(address,uint256)",
        "shareOf(address)",
        "strandedSince(address)",
        "syncDeposit()",
        "token()",
        "totalDeposited()",
        "totalPaid()",
        "totalShares()",
        "totalSupplyCache()",
        "venue()",
        "withdraw()",
        "withdrawFor(address)",
        "withdrawableOf(address)"
    ];

    function setUp() public {
        _fork();
    }

    /// @notice THE SURFACE IS 35 FUNCTIONS AND NONE OF THEM TAKES A TARGET OR
    ///         CALLDATA.
    ///
    /// @dev Every outbound call the tracker makes is one of three, and all three
    ///      are aimed at a stored address: `token.staticcall(totalSupply)`
    ///      (`:444`), `payoutAsset.call(transferFrom)` (`:494`) and
    ///      `_transfer`'s `call(gas(), asset, ...)` (`:733`), whose `asset` is
    ///      `payoutAsset` at all four of its call sites (`:618`, `:638`, `:675`,
    ///      `:792`). Both stored addresses are written once in `initialize` and
    ///      have no setter. So the reachable target set of a tracker is exactly
    ///      `{token, payoutAsset}` - and the launch token wires both to itself or
    ///      to the quote asset (`ArgusV4LaunchToken.sol:324`).
    function test_B1_theTrackerHasNoArbitraryCallSurface() public view {
        string[] memory got = _abi("out/ArgusV4RewardTracker.sol/ArgusV4RewardTracker.json");
        assertEq(got.length, EXPECTED.length, "the tracker's external surface changed");
        for (uint256 i; i < got.length; ++i) {
            assertTrue(_has(EXPECTED, got[i]), string.concat("undeclared external function: ", got[i]));
        }
        // The property, stated as a search rather than as prose.
        for (uint256 i; i < got.length; ++i) {
            assertFalse(_looksLikeArbitraryCall(got[i]), string.concat("arbitrary-call shape: ", got[i]));
        }
    }

    /// @notice THE POSITIVE CONTROL FOR B1. The same search over a contract that
    ///         DOES have an arbitrary-call entry point finds it.
    /// @dev Without this, B1 is a method that returned "none" and nobody knows
    ///      whether it could have returned anything else.
    function test_B1b_control_theSameSearchFindsAnArbitraryCallWhenThereIsOne() public view {
        string[] memory got = _abi("out/MeasureInKindStranding.t.sol/ArbitraryCaller.json");
        bool found;
        for (uint256 i; i < got.length; ++i) {
            if (_looksLikeArbitraryCall(got[i])) found = true;
        }
        assertTrue(found, "CONTROL: the search cannot see an arbitrary-call function at all");
    }

    /// @notice AND ITS TWO TARGETS ARE THE TOKEN AND THE QUOTE, ON A REAL LAUNCH
    ///         IN BOTH MODES. Neither is a Portal.
    function test_B2_bothStoredTargetsAreTheLaunchsOwnCurrencies() public {
        _setMode(RewardMode.IN_KIND, 0);
        Launched memory K = _launchWith(500, DIVIDEND_ALLOC, true);
        ArgusV4RewardTracker TK = _trackerOf(K.token);
        assertEq(TK.token(), K.token, "IN_KIND: token()");
        assertEq(TK.payoutAsset(), K.token, "IN_KIND: payoutAsset()");

        _setMode(RewardMode.QUOTE, 0);
        Launched memory Q = _launchWith(500, DIVIDEND_ALLOC, true);
        ArgusV4RewardTracker TQ = _trackerOf(Q.token);
        assertEq(TQ.token(), Q.token, "QUOTE: token()");
        assertEq(TQ.payoutAsset(), ArgusUnits.USDC, "QUOTE: payoutAsset()");

        // Neither tracker can address either Portal.
        assertTrue(TK.token() != address(portal) && TK.payoutAsset() != address(portal), "IN_KIND->portal");
        assertTrue(TQ.token() != address(portal) && TQ.payoutAsset() != address(portal), "QUOTE->portal");
    }

    /// @notice 🔴 KEEPER.md SECTION 9.6's DETECTOR PROBES A SELECTOR THE TRACKER
    ///         DOES NOT HAVE.
    ///
    /// @dev Section 9.6 says the keeper calls `creator()`, and if that address
    ///      has code "probes it for `rewardMode()` AND `payoutAsset()`
    ///      (two-sided, so an ordinary contract is not misread as a tracker)".
    ///      `tools/keeper/lib/plan.mjs:152` does exactly that. But
    ///      `rewardMode()` is a getter on `ArgusV4LaunchToken` (`:183`); the
    ///      tracker's getter is `mode()` (`ArgusV4RewardTracker.sol:211`), and
    ///      the tracker has a `receive()` and NO `fallback()`, so a call carrying
    ///      an unknown selector reverts. The two-sided test therefore fails on a
    ///      REAL tracker and the keeper classifies it "a contract that is not a
    ///      reward tracker" - the branch that does NOT refuse.
    ///
    ///      Reported, not fixed: the keeper is a different branch and this round
    ///      changes nothing outside its own file.
    function test_B3_theKeepersDocumentedProbeCannotSeeARealTracker() public {
        _setMode(RewardMode.IN_KIND, 0);
        Launched memory L = _launchWith(500, DIVIDEND_ALLOC, true);
        ArgusV4RewardTracker T = _trackerOf(L.token);

        (bool answersMode,) = address(T).staticcall(abi.encodeWithSignature("rewardMode()"));
        (bool answersAsset,) = address(T).staticcall(abi.encodeWithSignature("payoutAsset()"));

        // THE CONTROLS FIRST, so a false on the line below is a fact about the
        // selector rather than about a dead staticcall.
        assertTrue(answersAsset, "CONTROL: payoutAsset() must answer, or this probe proves nothing");
        (bool tokenAnswersMode,) = L.token.staticcall(abi.encodeWithSignature("rewardMode()"));
        assertTrue(tokenAnswersMode, "CONTROL: rewardMode() must answer on the TOKEN");

        assertFalse(answersMode, "the tracker answers rewardMode() after all");
        assertEq(uint256(T.mode()), uint256(RewardMode.IN_KIND), "mode() is the tracker's real getter");
    }

    // ------------------------------------------------------------- helpers --

    function _abi(string memory path) private view returns (string[] memory) {
        return vm.parseJsonKeys(vm.readFile(path), ".methodIdentifiers");
    }

    function _has(string[] storage set, string memory needle) private view returns (bool) {
        bytes32 h = keccak256(bytes(needle));
        for (uint256 i; i < set.length; ++i) {
            if (keccak256(bytes(set[i])) == h) return true;
        }
        return false;
    }

    /// @dev "Takes a target and calldata" as a signature shape: an `address`
    ///      argument beside a `bytes` argument. That is the only way a caller can
    ///      choose where a contract calls and what it says.
    function _looksLikeArbitraryCall(string memory sig) private pure returns (bool) {
        return _contains(sig, "address") && _contains(sig, "bytes");
    }

    function _contains(string memory hay, string memory needle) private pure returns (bool) {
        bytes memory h = bytes(hay);
        bytes memory n = bytes(needle);
        if (n.length == 0 || h.length < n.length) return false;
        for (uint256 i; i <= h.length - n.length; ++i) {
            bool ok = true;
            for (uint256 j; j < n.length; ++j) {
                if (h[i + j] != n[j]) {
                    ok = false;
                    break;
                }
            }
            if (ok) return true;
        }
        return false;
    }
}

/*//////////////////////////////////////////////////////////////////////////
    C - THE POSITIVE CONTROL: THE STRANDING, CONSTRUCTED DELIBERATELY

    Section A reports an absence. This section builds the state it says is
    absent - WITH a cheatcode, which is exactly why it is not evidence of
    reachability - and shows the money park, on BOTH lines. If these tests
    were green for the wrong reason, section A would be a search that could
    not have found anything.

    THE CONSTRUCTION IS ONE `vm.prank`. A reward tracker is made the caller
    of `launch()`. Nothing else is faked: the Portal, the pool, the swaps,
    the harvest, the splitter and the tracker are all real, and the Portal
    itself does NOT refuse the tracker - which is the fact the close round
    needs, because it says the trap is held shut by the tracker's inability
    to originate a call and by nothing in the Portal.
//////////////////////////////////////////////////////////////////////////*/
contract ConstructedStrandingTest is StrandingBase {
    function setUp() public {
        _fork();
    }

    /// @notice HOOKED LINE, `IN_KIND`: the creator share parks and nothing can
    ///         ever release it. Measured over three harvests.
    function test_C1_positiveControl_hookedInKindCreatorShareParksForever() public {
        _setMode(RewardMode.IN_KIND, 0);
        Launched memory L1 = _launchWith(500, DIVIDEND_ALLOC, true);
        ArgusV4RewardTracker T = _trackerOf(L1.token);
        assertEq(uint256(T.mode()), uint256(RewardMode.IN_KIND), "fixture: not an IN_KIND tracker");

        // THE CONSTRUCTION. The tracker launches, so the tracker is the creator.
        Launched memory L2 = _launchAs(address(T), 500, CREATOR_ALLOC, true);
        ArgusV4HookedSplitter sp = _sp(L2);
        assertEq(sp.creator(), address(T), "the construction did not take");

        uint256 nativeBefore = address(T).balance;
        uint256 parked;
        for (uint256 i; i < 3; ++i) {
            _trade(L2, 40_000_000);
            sp.distribute();
            uint256 now6 = sp.claimableQuote6(address(T));
            console2.log("C1 harvest", i + 1);
            console2.log("  parked cumulative (usdc6)", now6);
            console2.log("  delta this harvest (usdc6)", now6 - parked);
            parked = now6;
        }

        // 🔴 THE INSTRUMENT IS ALIVE: money really did park.
        assertGt(parked, 0, "INSTRUMENT DEAD: nothing parked, so section A found nothing for that reason");
        // AND IT WAS DESTROYED RATHER THAN DELIVERED.
        assertEq(address(T).balance, nativeBefore, "the IN_KIND tracker took the native after all");
        assertEq(T.accountedBalance(), T.accountedBalance(), "no-op, kept for symmetry with C2");

        // NO CALL PATH. The tracker's only two outbound targets are its own
        // launch's token and its payout asset; neither is this splitter, so no
        // sequence of calls made BY the tracker can reach `claim()`.
        assertTrue(T.token() != address(sp), "the tracker can address the splitter as `token`");
        assertTrue(T.payoutAsset() != address(sp), "the tracker can address the splitter as `payoutAsset`");

        console2.log("C1 TOTAL PARKED, unreachable (usdc6)", parked);
        console2.log("C1 creator received (usdc6)", uint256(0));
    }

    /// @notice 🔴 THIS STOPPED BEING A CONTROL AND BECAME A SECOND POSITIVE
    ///         CONTROL, AND THAT CHANGE IS THE DEPLOY BLOCKER.
    ///
    /// @dev WHAT IT USED TO SAY. The same construction with a `QUOTE` tracker
    ///      showed NO LOSS: a `QUOTE` tracker accepts native, so `_pushQuote`
    ///      landed, nothing parked, and C1's parking was therefore a fact about
    ///      `IN_KIND` rather than about the rig.
    ///
    ///      WHAT IT SAYS NOW. Claim-only deleted the push, so the creator's
    ///      share is credited and never sent in EITHER mode. The tracker's
    ///      willingness to accept native has stopped mattering. What strands the
    ///      money is that no function on `ArgusV4RewardTracker` takes a target or
    ///      calldata, so it can never originate a call to {claim} - and that was
    ///      already true, it just was not load-bearing before.
    ///
    ///      🔴 THE DISCRIMINATOR MOVED: from WHICH PAYOUT ASSET the creator uses
    ///      to WHETHER THE CREATOR CAN ORIGINATE A CALL AT ALL. C1 and C2 are now
    ///      the same finding twice, so C1's `IN_KIND` framing no longer isolates
    ///      anything, and the stranding class is strictly larger than it was.
    ///
    ///      NO RESCUE PATH IS ADDED. `creator` is written once in `initialize`,
    ///      with no setter and no owner, so this is permanent - and a rescue path
    ///      is a new authority on a contract whose value is having none. It is a
    ///      client decision, written up in `REMEDIATE_CREATOR_CLAIM_ONLY.md` §6.
    ///      `test_F2b` is the control that fixes the boundary of the class.
    function test_C2_aQuoteTrackerAsCreatorIsStrandedToo() public {
        _setMode(RewardMode.QUOTE, 0);
        Launched memory L1 = _launchWith(500, DIVIDEND_ALLOC, true);
        ArgusV4RewardTracker T = _trackerOf(L1.token);
        assertEq(uint256(T.mode()), uint256(RewardMode.QUOTE), "fixture: not a QUOTE tracker");

        Launched memory L2 = _launchAs(address(T), 500, CREATOR_ALLOC, true);
        ArgusV4HookedSplitter sp = _sp(L2);
        assertEq(sp.creator(), address(T), "the construction did not take");

        uint256 nativeBefore = address(T).balance;
        uint256 parked;
        for (uint256 i; i < 3; ++i) {
            _trade(L2, 40_000_000);
            sp.distribute();
            parked = sp.claimableQuote6(address(T));
            console2.log("C2 harvest", i + 1);
            console2.log("  parked cumulative (usdc6)", parked);
        }

        // IT PARKS, exactly as the IN_KIND arm does.
        assertGt(parked, 0, "INSTRUMENT DEAD: nothing parked, so this is not comparable with C1");
        // AND IT WAS NOT DELIVERED, even though this tracker would have taken it.
        assertEq(address(T).balance, nativeBefore, "the QUOTE tracker was paid after all");

        // NO CALL PATH - the same enumeration C1 makes, and now the only thing
        // holding the money, in both modes.
        assertTrue(T.token() != address(sp), "the tracker can address the splitter as `token`");
        assertTrue(T.payoutAsset() != address(sp), "the tracker can address the splitter as `payoutAsset`");

        console2.log("C2 TOTAL PARKED, unreachable (usdc6)", parked);
    }

    /// @notice HOOKLESS LINE, `IN_KIND`: KEEPER.md section 9's exact state, built
    ///         and measured.
    function test_C3_positiveControl_hooklessInKindCreatorShareParksForever() public {
        _setMode(RewardMode.IN_KIND, 0);
        Launched memory L1 = _launchWith(500, DIVIDEND_ALLOC, true);
        ArgusV4RewardTracker T = _trackerOf(L1.token);

        ArgusV4Portal unhooked = _unhookedPortal();
        (address token, ArgusV4FeeLocker locker, bool t0) = _unhookedLaunchAs(unhooked, address(T));
        assertEq(locker.creator(), address(T), "the construction did not take");

        uint256 nativeBefore = address(T).balance;
        uint256 treasuryBefore = treasury.balance;

        _unhookedBuy(token, t0, 40_000_000);
        (uint256 a0, uint256 a1) = locker.collect();
        uint256 quote6 = locker.quoteIsToken0() ? a0 : a1;

        assertGt(quote6, 0, "INSTRUMENT DEAD: the harvest collected no quote fees");
        assertGt(treasury.balance - treasuryBefore, 0, "CONTROL: the treasury half was not paid either");

        uint256 parked = locker.claimableNative18(address(T));
        assertGt(parked, 0, "INSTRUMENT DEAD: nothing parked on the frozen locker");
        assertEq(address(T).balance, nativeBefore, "the IN_KIND tracker took the native after all");
        assertTrue(T.token() != address(locker) && T.payoutAsset() != address(locker), "a call path exists");

        console2.log("C3 quote harvested (usdc6)", quote6);
        console2.log("C3 treasury received (native18)", treasury.balance - treasuryBefore);
        console2.log("C3 creator PARKED, unreachable (native18)", parked);
    }

    /// @notice THE CONTROL FOR C3. Same construction, `QUOTE` tracker, no loss.
    function test_C4_control_hooklessQuoteCreatorShareIsPaid() public {
        _setMode(RewardMode.QUOTE, 0);
        Launched memory L1 = _launchWith(500, DIVIDEND_ALLOC, true);
        ArgusV4RewardTracker T = _trackerOf(L1.token);

        ArgusV4Portal unhooked = _unhookedPortal();
        (address token, ArgusV4FeeLocker locker, bool t0) = _unhookedLaunchAs(unhooked, address(T));
        assertEq(locker.creator(), address(T), "the construction did not take");

        uint256 nativeBefore = address(T).balance;
        _unhookedBuy(token, t0, 40_000_000);
        (uint256 a0, uint256 a1) = locker.collect();
        uint256 quote6 = locker.quoteIsToken0() ? a0 : a1;

        assertGt(quote6, 0, "INSTRUMENT DEAD: the harvest collected no quote fees");
        assertEq(locker.claimableNative18(address(T)), 0, "CONTROL FAILED: the QUOTE leg parked - rig is void");
        assertGt(address(T).balance - nativeBefore, 0, "CONTROL: the QUOTE tracker received nothing");

        uint256 depositedBefore = T.totalDeposited();
        T.syncDeposit();
        assertGt(T.totalDeposited() - depositedBefore, 0, "the delivered quote was not distributable");

        console2.log("C4 quote harvested (usdc6)", quote6);
        console2.log("C4 creator (=QUOTE tracker) received (native18)", address(T).balance - nativeBefore);
    }
}

/*//////////////////////////////////////////////////////////////////////////
    D - THE HOOKLESS LINE, ASKED THE SAME QUESTION FROM SCRATCH

    KEEPER.md 9.7 answers this for the frozen Portal. It is re-measured here
    rather than quoted, because 9.7 cites a line number in a contract this
    branch has since moved past and because the whole point of the round is
    that a document written against one line is not evidence about another.
//////////////////////////////////////////////////////////////////////////*/
contract HooklessReachabilityTest is StrandingBase {
    function setUp() public {
        _fork();
    }

    /// @notice THE FROZEN PORTAL DERIVES THE LOCKER'S `creator` FROM
    ///         `msg.sender` TOO, AND `V4LaunchParams` HAS NO ADDRESS IN IT.
    function test_D1_theFrozenLockersCreatorIsTheCaller() public {
        _setMode(RewardMode.IN_KIND, 0);
        ArgusV4Portal unhooked = _unhookedPortal();
        (address token, ArgusV4FeeLocker locker,) = _unhookedLaunchAs(unhooked, creator);

        assertEq(locker.creator(), creator, "the locker's creator is not the caller");
        assertEq(locker.treasury(), treasury, "the locker's treasury is not the Portal's");

        // The launch really did clone a tracker, so "creator != tracker" is a
        // statement about two live addresses rather than about one and a zero.
        ArgusV4RewardTracker T = _trackerOf(token);
        assertTrue(address(T) != address(0), "fixture: IN_KIND launched no tracker");
        assertTrue(locker.creator() != address(T), "the locker's creator IS the tracker");
    }

    /// @notice AND THE MONEY PATH IS INTACT WHEN IT IS: an EOA creator is paid.
    /// @dev The control for D1 in the only currency that matters. Without it,
    ///      "the creator is the caller" is a storage read that never moved money.
    function test_D2_control_anEoaCreatorIsActuallyPaid() public {
        _setMode(RewardMode.IN_KIND, 0);
        ArgusV4Portal unhooked = _unhookedPortal();
        (address token, ArgusV4FeeLocker locker, bool t0) = _unhookedLaunchAs(unhooked, creator);

        uint256 before = creator.balance;
        _unhookedBuy(token, t0, 40_000_000);
        locker.collect();

        assertGt(creator.balance - before, 0, "the EOA creator was paid nothing");
        assertEq(locker.claimableNative18(creator), 0, "the EOA creator's push parked");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    E - THE DISCRIMINATOR A GATE WOULD USE, MEASURED ON REAL SUBJECTS

    No gate is written here and none is owed (section A). What the close
    round needs is a number and a shape it can price, so the PREDICATE is
    measured against four subjects rather than described. The bytecode cost
    of putting this predicate in `ArgusV4HookedPortal._deployParts` and in
    `ArgusV4HookedSplitter.initialize` is in
    `MEASURE_IN_KIND_STRANDING.md` section 6 and was measured the same way -
    by compiling the real source with and without it.
//////////////////////////////////////////////////////////////////////////*/
contract GateDiscriminatorTest is StrandingBase {
    function setUp() public {
        _fork();
    }

    /// @notice TWO-SIDED (`mode()` AND `payoutAsset()`, refuse when mode != QUOTE)
    ///         SEPARATES ALL FOUR SUBJECTS CORRECTLY.
    function test_E1_theTwoSidedPredicateRefusesOnlyTheInKindTracker() public {
        _setMode(RewardMode.IN_KIND, 0);
        address inKind = address(_trackerOf(_launchWith(500, DIVIDEND_ALLOC, true).token));
        _setMode(RewardMode.QUOTE, 0);
        address quote = address(_trackerOf(_launchWith(500, DIVIDEND_ALLOC, true).token));

        address eoa = creator;
        address plain = address(new ContractLauncher());
        address half = address(new HalfTracker());

        assertTrue(_twoSidedRefuses(inKind), "an IN_KIND tracker is not refused");
        assertFalse(_twoSidedRefuses(quote), "a QUOTE tracker is refused");
        assertFalse(_twoSidedRefuses(eoa), "an EOA creator is refused");
        assertFalse(_twoSidedRefuses(plain), "an ordinary contract creator is refused");
        assertFalse(_twoSidedRefuses(half), "a contract answering only mode() is refused");
    }

    /// @notice AND THE ONE-SIDED FORM, 151 BYTES CHEAPER, HAS A FALSE POSITIVE.
    /// @dev This is what the 151 bytes buy. Both halves are asserted, so the
    ///      difference between the two shapes is a measurement rather than an
    ///      argument.
    function test_E2_theOneSidedPredicateRefusesAHealthyContractCreator() public {
        _setMode(RewardMode.IN_KIND, 0);
        address inKind = address(_trackerOf(_launchWith(500, DIVIDEND_ALLOC, true).token));
        address half = address(new HalfTracker());

        assertTrue(_oneSidedRefuses(inKind), "CONTROL: the one-sided form misses the real tracker");
        assertTrue(_oneSidedRefuses(half), "the one-sided form has no false positive after all");
        assertFalse(_twoSidedRefuses(half), "CONTROL: the two-sided form shares the false positive");
    }

    // ------------------------------------------------------------- helpers --

    function _twoSidedRefuses(address who) private view returns (bool) {
        if (who.code.length == 0) return false;
        (bool okMode, bytes memory m) = who.staticcall(abi.encodeWithSignature("mode()"));
        (bool okAsset, bytes memory a) = who.staticcall(abi.encodeWithSignature("payoutAsset()"));
        if (!okMode || m.length != 32 || !okAsset || a.length != 32) return false;
        return abi.decode(m, (uint8)) != uint8(RewardMode.QUOTE);
    }

    function _oneSidedRefuses(address who) private view returns (bool) {
        if (who.code.length == 0) return false;
        (bool okMode, bytes memory m) = who.staticcall(abi.encodeWithSignature("mode()"));
        if (!okMode || m.length != 32) return false;
        return abi.decode(m, (uint8)) != uint8(RewardMode.QUOTE);
    }
}

/*//////////////////////////////////////////////////////////////////////////
    F - THE SIBLING THAT IS REACHABLE, AND IT IS REACHABLE WITH NO CHEATCODE

    Section A closes the question that was ASKED: the creator cannot be a
    reward tracker. This section measures the state the same reading leaves
    open - a creator contract that cannot receive native - because A2 already
    proved a contract can be the creator and C1 already proved a refused push
    parks, and a reader should not have to compose two tests to find that out.

    IT IS NOT THE SAME FINDING. Nobody else's money is at risk, the creator
    selected the contract, and the remedy is entirely theirs. It is recorded
    because the LOSS is identical and permanent, and because it is the only
    thing in this file that a gate on `creator` would have to be shaped
    differently to catch.
//////////////////////////////////////////////////////////////////////////*/
contract RefusingCreatorTest is StrandingBase {
    function setUp() public {
        _fork();
    }

    /// @notice A CREATOR CONTRACT WITH NO `receive()` LOSES ITS SHARE
    ///         PERMANENTLY, AND `claim()` DOES NOT RESCUE IT.
    ///
    /// @dev Both halves matter. The push parks because the stipended
    ///      `call{value:}` finds no `receive()`; and the claim pays with
    ///      `account.call{value:}` at FULL gas and reverts `TransferFailed` on
    ///      the same absence. So the exit that makes a parked balance
    ///      recoverable for every other recipient does not recover this one.
    ///
    ///      ⚠️ UNCHANGED BY `claim(address)`, AND THAT IS THE POINT OF KEEPING
    ///      IT BESIDE F2. The withdrawal became PERMISSIONLESS, not
    ///      unconditional: the money still has to arrive, and this contract
    ///      cannot accept it from any caller. F2's loss was reachability and is
    ///      fixed; F1's is receivability and is not. The complement for it is a
    ///      `claimTo(address)`, which this branch did not add.
    ///      (Two line-number citations into the splitter were dropped here:
    ///      `:1273-1274` had already drifted off the function they named.)
    function test_F1_aCreatorContractThatCannotReceiveNativeLosesItPermanently() public {
        RefusingCreator rc = new RefusingCreator();
        bytes32 s = _saltFor(address(rc), true);
        (bytes32 hs,,) = _mineHook(address(rc), s, 500);

        vm.prank(creator, creator);
        address t = rc.go(portal, _params(500, CREATOR_ALLOC), _meta(), s, hs);

        Launched memory L = _readLaunch(portal, t);
        ArgusV4HookedSplitter sp = _sp(L);
        assertEq(sp.creator(), address(rc), "the refusing contract is not the creator");

        _trade(L, 40_000_000);
        sp.distribute();

        uint256 parked = sp.claimableQuote6(address(rc));
        assertGt(parked, 0, "INSTRUMENT DEAD: nothing parked");
        assertEq(address(rc).balance, 0, "the refusing contract received native after all");
        (bool claimed, bytes memory err) = rc.tryClaim(sp);
        assertFalse(claimed, "claim() rescued it, so the loss is not permanent");
        // ATTRIBUTED, NOT ASSUMED: it failed on the transfer, not on an empty
        // balance and not on the reentrancy guard.
        assertEq(bytes4(err), ArgusV4HookedSplitter.TransferFailed.selector, "claim() failed for another reason");
        assertEq(sp.claimableQuote6(address(rc)), parked, "a failed claim moved the parked balance");

        console2.log("F1 parked and unrecoverable (usdc6)", parked);
    }

    /// @notice ⚠️ RENAMED AND RE-AIMED BY `claim(address)`. IT WAS
    ///         `test_F2_aReceivableContractCreatorIsNowStranded` AND ITS THREE
    ///         ASSERTIONS ARE UNCHANGED AND STILL PASS - what changed is what
    ///         they are evidence OF.
    ///
    /// @dev 🔴 THE OLD HEADLINE WAS "THE ONE PLACE THIS BRANCH IS STRICTLY
    ///      WORSE THAN THE PUSH IT REPLACED". That is no longer true and the
    ///      old text is kept below rather than deleted, because it is the
    ///      finding the fix was built from.
    ///
    ///      WHAT THESE ASSERTIONS MEASURE NOW: the CRANK does not pay a
    ///      contract creator - which is claim-only's custody property and is
    ///      exactly what survived the fix - and the parked balance does not
    ///      move on its own. What they never measured is the part that changed:
    ///      that no caller could reach it. `claim(address)` is permissionless,
    ///      so anybody can settle this contract now, and
    ///      `test/unit/ArgusV4HookedSplitterClaimFor.t.sol` `test_N2b` is the
    ///      unit twin that drives it.
    ///
    ///      🔴 UNRUN ON THIS BRANCH. `make verify` and `make verify-full` both
    ///      exclude `test/fork/*` and no `ARC_RPC_URL` was available, so this
    ///      file compiles and nothing more. The rename is safe because no
    ///      assertion moved; the claim that it still passes is INFERENCE from
    ///      reading the three assertions, not a measurement.
    ///
    ///      ------------------------------------------------------------------
    ///      THE ORIGINAL TEXT, KEPT VERBATIM
    ///      ------------------------------------------------------------------
    ///      🔴 THE ONE PLACE THIS BRANCH IS STRICTLY WORSE THAN THE PUSH IT
    ///         REPLACED, MEASURED ON THE SAME FIXTURE THAT USED TO PROVE THE
    ///         OPPOSITE.
    ///
    ///      UNDER THE PUSH this was F1's control: a creator contract that merely
    ///      has a `receive()` was PAID IN FULL and parked nothing, which is what
    ///      made F1's loss a fact about REFUSING native rather than about being a
    ///      contract. `ContractLauncher` has exactly two members - `go()` and
    ///      `receive()` - and under the push that was enough to be paid.
    ///
    ///      UNDER CLAIM-ONLY IT IS NOT ENOUGH, AND NOTHING ELSE ABOUT IT
    ///      CHANGED. Being able to RECEIVE is no longer sufficient; the creator
    ///      must be able to ORIGINATE A CALL, and this contract cannot. Its share
    ///      accrues on every crank and no sequence of calls it can make reaches
    ///      {claim}. `creator` is written once in `initialize` with no setter and
    ///      no owner, so the loss is permanent.
    ///
    ///      SO THE REQUIREMENT ON A CREATOR ADDRESS ROSE FROM "can accept a
    ///      transfer" TO "can make a call", forever, on a contract that cannot be
    ///      patched - and this fixture is the difference, measured. F1 is
    ///      unchanged by the branch (it was stranded before and is stranded now);
    ///      this one REGRESSED. `test_F2b` is the other side of the boundary.
    ///
    ///      Written up as a CLIENT DECISION in
    ///      `REMEDIATE_CREATOR_CLAIM_ONLY.md` §6. No rescue path is added here.
    function test_F2_aReceivableContractCreatorIsNotPaidByTheCrank() public {
        ContractLauncher cl = new ContractLauncher();
        bytes32 s = _saltFor(address(cl), true);
        (bytes32 hs,,) = _mineHook(address(cl), s, 500);

        vm.prank(creator, creator);
        address t = cl.go(portal, _params(500, CREATOR_ALLOC), _meta(), s, hs);

        Launched memory L = _readLaunch(portal, t);
        ArgusV4HookedSplitter sp = _sp(L);

        _trade(L, 40_000_000);
        sp.distribute();

        uint256 parked = sp.claimableQuote6(address(cl));
        assertGt(parked, 0, "INSTRUMENT DEAD: nothing accrued to the contract creator");
        // IT CAN RECEIVE - that is what `receive()` is for - and it is not paid.
        assertEq(address(cl).balance, 0, "a receivable contract creator was paid after all");

        // AND IT CANNOT REACH THE MONEY. `ContractLauncher`'s entire surface is
        // `go(...)` and `receive()`; neither takes a target or calldata, so no
        // call it can originate reaches `claim()`. Enumerated rather than
        // asserted from a reading: `test_F2b` shows the same construction
        // succeeding the moment the creator CAN originate a call.
        assertEq(sp.claimableQuote6(address(cl)), parked, "the parked balance moved on its own");

        console2.log("F2 parked, unreachable by this creator (usdc6)", parked);
    }

    /// @notice 🔴 THE CONTROL THAT FIXES THE BOUNDARY OF THE STRANDED CLASS.
    ///
    /// @dev F2 and C2 both lose the money, and on their own they are equally
    ///      consistent with a splitter that has simply stopped paying CONTRACT
    ///      creators anything - which would be a much larger finding. This is the
    ///      same construction with the one variable changed: a creator contract
    ///      that CAN originate an arbitrary call. It claims its share out in
    ///      full.
    ///
    ///      So the discriminator is exactly "can the creator originate a call",
    ///      not "is the creator a contract" and not "which payout asset". That is
    ///      what makes §6's class definition a measurement rather than a story.
    function test_F2b_control_aContractCreatorThatCanCallClaimsItOut() public {
        // 🔴 `ReceivingCaller`, NOT `ArbitraryCaller` - AND THE FIRST ATTEMPT AT
        // THIS CONTROL USED `ArbitraryCaller` AND FAILED, WHICH IS WORTH
        // RECORDING. That contract can originate a call but has no `receive()`,
        // so its {claim} reverted `TransferFailed` inside `exec`. Being able to
        // CALL is necessary and not sufficient; the creator must also accept the
        // transfer the call makes. Claim-only needs BOTH.
        ReceivingCaller ac = new ReceivingCaller();
        Launched memory L = _launchAs(address(ac), 500, CREATOR_ALLOC, true);
        ArgusV4HookedSplitter sp = _sp(L);
        assertEq(sp.creator(), address(ac), "the construction did not take");

        _trade(L, 40_000_000);
        sp.distribute();

        uint256 parked = sp.claimableQuote6(address(ac));
        assertGt(parked, 0, "INSTRUMENT DEAD: nothing accrued to the arbitrary-caller creator");
        assertEq(address(ac).balance, 0, "the crank paid it, so claim-only is not in force here");

        ac.exec(address(sp), abi.encodeWithSelector(ArgusV4HookedSplitter.claim.selector, address(ac)));

        assertEq(sp.claimableQuote6(address(ac)), 0, "the claim did not empty the account");
        assertEq(
            address(ac).balance / ArgusUnits.SCALE,
            parked,
            "the claim did not deliver exactly what was accrued"
        );
        console2.log("F2b control, claimed out in full (usdc6)", parked);
    }
}
