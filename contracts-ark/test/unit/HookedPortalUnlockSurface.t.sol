// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {console2} from "forge-std/console2.sol";

import {ArgusV4HookedPortal, V4HookedLaunchParams} from "../../src/ArgusV4HookedPortal.sol";
import {
    IV4PoolManager,
    IV4PositionManagerPad,
    IV4StateView,
    V4SwapParams,
    V4TokenMeta
} from "../../src/ArgusV4Portal.sol";
import {V4PoolKey} from "../../src/ArgusV4FeeLocker.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/*//////////////////////////////////////////////////////////////////////////

    THE PORTAL'S SIDE OF C-7.

    C-7 is the constraint that `ArgusV4TaxHook` must never become `msg.sender`
    to the PoolManager, because `Hooks.beforeSwap`, `afterSwap` and
    `afterModifyLiquidity` each open with

        if (msg.sender == address(self)) return (..., ZERO_DELTA);

    so anything that lets a caller route a swap through the exempt address is a
    permanent, public fee exemption. `test/fork/ArgusV4HookedSurface.t.sol`
    pins that for the HOOK: a 19-signature ABI pin and a probe that no entry
    point on the hook reaches the PoolManager.

    🔴 C-7 IS A CLAIM ABOUT THE HOOK AND IT EXPLICITLY EXCLUDES THE PORTAL,
    AND THE PORTAL HAS SINCE GROWN THE EXACT SHAPE C-7 EXISTS TO POLICE.

      - `ArgusV4TaxHook.afterSwap` exempts `portal` and `splitter` from an
        opening tax that reaches 9,900 bps (`ArgusV4TaxHook.sol`, the
        `sender != portal && sender != splitter` branch).
      - `ArgusV4HookedPortal` now carries `unlockCallback(bytes)`, which
        delegatecalls `ArgusV4DevBuy.unlockBody`, which calls
        `poolManager.swap`. Under delegatecall the `sender` the hook sees IS
        THE PORTAL.

    The exempt address and the swap path are therefore the same address, and
    the only thing standing between a third party and a swap made AS that
    address is the two-condition guard on {ArgusV4HookedPortal-unlockCallback}.

    THE SAME PATTERN WAS LIVE AND EXPLOITABLE ONCE ALREADY, on the OTHER exempt
    sender: the splitter has a `receive()`, counts donated quote as revenue and
    has a permissionless `distribute()`, so a donated-quote crank bought token
    through the exempt splitter at the untaxed price. Nothing reverted and no
    accounting was wrong; it was found by a paired in-window / out-of-window
    control. That is the control shape used below, for the same reason.

    WHAT THIS FILE MEASURED BEFORE IT WAS WRITTEN, and it is the reason it is a
    UNIT test rather than a fork one:

      mutant                                    unit(579)  fork(885)
      the `msg.sender == poolManager` half      SURVIVED   SURVIVED
      the `_reentrancyGuardEntered()` half      SURVIVED   killed by 1

    The sender half was tested by NOTHING, on either side. The flag half was
    killed by exactly one test - `test_D2_control_evenThePoolManagerIsRefused-
    OutsideALaunch` in `test/fork/ArgusV4HookedDevBuy.t.sol` - which is a FORK
    test, and `make verify` runs `forge test --no-match-path 'test/fork/*'`.
    So under the command a reviewer is told to run, BOTH halves survived.

    AND THAT ONE KILL WAS BORROWED. It fails on `ManagerLocked()` (0x54e3ca0d),
    which is Arc's real PoolManager refusing a swap outside a lock - not the
    Portal refusing anything. The guard's own refusal was never the thing under
    test.

//////////////////////////////////////////////////////////////////////////*/

// -------------------------------------------------------------- the doubles --

/// @notice A PoolManager that answers instead of reverting, so the IN-WINDOW
///         arm of every paired control below completes rather than dying for a
///         reason unrelated to the guard.
///
/// @dev IT IS NOT A v4 SIMULATOR - it keeps no pool, no price and no curve, and
///      hands back the delta it was told to hand back. Nothing here is a claim
///      about pricing; that is what the fork suites are for. What it has to be
///      is REACHABLE, because a probe whose positive case cannot happen proves
///      nothing.
contract AnsweringPoolManager is IV4PoolManager {
    /// @dev amount0 in the HIGH 128 bits, amount1 in the LOW. Set so the quote
    ///      leg is a debt and the token leg a credit, which is what
    ///      `unlockBody`'s single-sided check requires of a purchase.
    int256 public delta;

    function setDelta(int128 amount0, int128 amount1) external {
        delta = (int256(amount0) << 128) | int256(uint256(uint128(amount1)));
    }

    function initialize(V4PoolKey memory, uint160) external pure returns (int24) {
        return 0;
    }

    function unlock(bytes calldata data) external returns (bytes memory) {
        return ArgusV4HookedPortal(payable(msg.sender)).unlockCallback(data);
    }

    function swap(V4PoolKey memory, V4SwapParams memory, bytes calldata) external view returns (int256) {
        return delta;
    }

    function sync(address) external {}

    function settle() external payable returns (uint256) {
        return 0;
    }

    function take(address, address, uint256) external {}
}

/// @notice A StateView pointed at one PoolManager, which is what the Portal's
///         constructor requires them to agree on.
contract PointedView is IV4StateView {
    address public immutable pm;

    constructor(address pm_) {
        pm = pm_;
    }

    function poolManager() external view returns (address) {
        return pm;
    }

    /// @dev Tick zero and the sqrt price that goes with it. The dev buy reads
    ///      this only to derive a price ceiling; any point well inside the
    ///      domain does, because no price is under test here.
    function getSlot0(bytes32) external pure returns (uint160, int24, uint24, uint24) {
        return (79_228_162_514_264_337_593_543_950_336, 0, 0, 0);
    }
}

/// @notice Arc's `0x3600` ERC-20 view onto the native balance, reduced to the
///         two calls `unlockBody` makes of it. Etched at the real address so the
///         settle leg does not die on empty code.
contract QuoteViewStub {
    function transfer(address, uint256) external pure returns (bool) {
        return true;
    }

    function balanceOf(address) external pure returns (uint256) {
        return type(uint128).max;
    }
}

/// @notice A clone target that satisfies the Portal constructor's two reads:
///         it has code, and it reports the quote asset the Portal is pinned to.
contract ImplStub {
    function quoteAsset() external pure returns (address) {
        return ArgusUnits.USDC;
    }
}

/// @notice 🔴 THE POSITIVE CONTROL FOR THE PROBE, and it is a Portal rather
///         than a hook because the probe is aimed at a Portal.
///
/// @dev It carries the same guarded `unlockCallback` the real Portal does AND
///      one extra, ordinary-looking entry point that reaches
///      `poolManager.unlock`. That is the whole of the defect being hunted:
///      "a second function that could reach `unlock`". If the sweep below
///      cannot see THIS, its clean result on the real Portal means nothing.
/// @notice HP2b's POSITIVE CONTROL, and the only reason its five greens mean
///         anything.
///
/// @dev The instrument HP2b uses is `vm.record` plus `vm.accesses`, and a
///      recorder that sees nothing looks identical to a function that writes
///      nothing. This contract carries the SAME OpenZeppelin `nonReentrant`
///      modifier the Portal's `launch` carries, on a function that does nothing
///      else at all, so the guard write is the only write there is. If the
///      recorder cannot see it here it cannot see it on the Portal either, and
///      HP2b's five assertions are vacuous.
///
///      NOT A SUBCLASS OF THE PORTAL, on purpose: subclassing would put
///      `launch`'s whole body behind the control and the write being detected
///      could be any of a dozen. One modifier, one write.
contract GuardedProbe is ReentrancyGuard {
    uint256 public touched;

    function ping() external nonReentrant {
        // Deliberately empty of state writes. The ONLY storage this function
        // touches is the guard slot, so `writes` is exactly what the modifier
        // did.
    }

    function pingUnguarded() external {
        touched = 0;
    }
}

contract LeakyPortal {
    IV4PoolManager public immutable poolManager;

    error UnexpectedCallback();

    constructor(IV4PoolManager pm) {
        poolManager = pm;
    }

    /// The extra entry point. Permissionless, and it looks like housekeeping.
    function sweepDust(address token) external returns (bytes memory) {
        return poolManager.unlock(abi.encode(token, address(0), uint256(1)));
    }

    function unlockCallback(bytes calldata) external view returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert UnexpectedCallback();
        return "";
    }
}

/*//////////////////////////////////////////////////////////////////////////
    PART A - THE SURFACE, PINNED AGAINST THE COMPILED ARTIFACT

    Read from `methodIdentifiers`, never from the source, so a function added
    by inheritance, behind a modifier, or through a differently-spelled
    declaration still appears - because solc computed it. This is the Portal's
    counterpart to the hook's 19-signature pin.
//////////////////////////////////////////////////////////////////////////*/
contract HookedPortalSurfacePin is Test {
    function _keys(string memory name) internal view returns (string[] memory) {
        return vm.parseJsonKeys(
            vm.readFile(string.concat("out/", name, ".sol/", name, ".json")), ".methodIdentifiers"
        );
    }

    function _eq(string memory a, string memory b) internal pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }

    function _has(string[] memory hay, string memory needle) internal pure returns (bool) {
        for (uint256 i; i < hay.length; ++i) {
            if (_eq(hay[i], needle)) return true;
        }
        return false;
    }

    /// @dev Set equality both ways, returning the first discrepancy by NAME so a
    ///      failure says which function appeared or vanished.
    function _diff(string[] memory actual, string[] memory expected)
        internal
        pure
        returns (string memory added, string memory removed)
    {
        for (uint256 i; i < actual.length; ++i) {
            if (!_has(expected, actual[i])) return (actual[i], "");
        }
        for (uint256 i; i < expected.length; ++i) {
            if (!_has(actual, expected[i])) return ("", expected[i]);
        }
        return ("", "");
    }

    /// @notice 🔴 IN-RUN POSITIVE CONTROL. An absence is only a finding if the
    ///         measurement could have detected a presence, so the comparator is
    ///         shown to fire in BOTH directions before three green pins below
    ///         are believed.
    function test_HP0_control_theComparatorDetectsBothDirections() public view {
        string[] memory actual = _keys("ArgusV4HookedPortal");

        string[] memory tooSmall = new string[](1);
        tooSmall[0] = "treasury()";
        (string memory a1,) = _diff(actual, tooSmall);
        assertTrue(bytes(a1).length != 0, "CONTROL FAILED: an added function was not seen");

        string[] memory tooBig = new string[](actual.length + 1);
        for (uint256 i; i < actual.length; ++i) {
            tooBig[i] = actual[i];
        }
        tooBig[actual.length] = "sweepTo(address,address)";
        (string memory a2, string memory r2) = _diff(actual, tooBig);
        assertEq(bytes(a2).length, 0, "control: spurious addition");
        assertEq(r2, "sweepTo(address,address)", "CONTROL FAILED: a removed function was not seen");
    }

    /// @notice THE HOOKED PORTAL'S ENTIRE EXTERNAL SURFACE, PINNED.
    ///
    /// @dev THE PROPERTY, NAMED: `ArgusV4HookedPortal` exposes forty-two
    ///      signatures, and adding a forty-third fails here. That is the
    ///      counterpart to the hook's C-1 pin, and it exists because the
    ///      Portal is now the OTHER address `ArgusV4TaxHook.afterSwap` exempts.
    ///
    ///      🔴 IT WAS THIRTY-TWO AND THE SETTABLE-POINTER CHANGE MADE IT FORTY-TWO.
    ///      THE NUMBER IS APPROVED AS A NUMBER, WHICH IS THE ONLY WAY THIS PIN
    ///      MEANS ANYTHING. The ten that arrived, and why each is on the surface
    ///      rather than internal:
    ///
    ///        admin()                        the role, readable so a watcher can
    ///                                       confirm which key holds it
    ///        timelockDelay()                the live delay; a ratchet, so this
    ///                                       is also its historical minimum
    ///        MAX_TIMELOCK_DELAY()           the ceiling the ratchet cannot pass,
    ///                                       published for the same reason
    ///                                       `MAX_TAX_BPS` is
    ///        pointerEta(bytes32)            when a queued change becomes
    ///                                       executable; 0 is "not queued"
    ///        pointerOp(uint8,address)       the key the mapping is under, so a
    ///                                       watcher does not have to rebuild the
    ///                                       preimage off chain and read zero by
    ///                                       accident - `hookCreate2Salt`'s
    ///                                       argument, one level down
    ///        queuePointer(uint8,address)    }
    ///        queueHookCode(bytes)           }  the five admin entry points.
    ///        cancelPointer(uint8,address)   }  Every one is `onlyAdmin` and NOT
    ///        executePointer(uint8,address)  }  ONE is `nonReentrant` - which is
    ///        raiseTimelockDelay(uint32)     }  measured, per function, by
    ///                                          {HookedPortalCallbackGuard}'s
    ///                                          HP2b rather than inferred here.
    ///
    ///      TEN, NOT ELEVEN OR TWELVE. A `currentPointer(uint8)` getter and a
    ///      public `INITIAL_TIMELOCK_DELAY()` were both written and both removed:
    ///      `lockerImpl()` and `splitterImpl()` already answer the first for the
    ///      two pointers anyone can read, and {hookInitCodeHash} answers the
    ///      only question worth asking about the third - which is the same
    ///      argument that keeps `hookStore` private. A selector that restates
    ///      something the surface already answers is not free here.
    function test_HP1_theHookedPortalsExternalSurfaceIsExactlyThis() public view {
        string[42] memory e = [
            "DEV_BUY_MAX_TICK_MOVE()",
            "MAX_TAX_BPS()",
            "MAX_USABLE_TICK()",
            "MIN_USABLE_TICK()",
            "PERMIT2()",
            "POOL_FEE()",
            "TICK_SPACING()",
            "TOTAL_FEE_FLOOR_BPS()",
            "allTokens(uint256)",
            "devBuyMaxBps()",
            "getTokens(uint256,uint256)",
            // THE AUTHORITY SURFACE. Ten entries, and the header above says what
            // each is for and which two were deliberately not added.
            "MAX_TIMELOCK_DELAY()",
            "admin()",
            "timelockDelay()",
            "pointerEta(bytes32)",
            "pointerOp(uint8,address)",
            "queuePointer(uint8,address)",
            "queueHookCode(bytes)",
            "cancelPointer(uint8,address)",
            "executePointer(uint8,address)",
            "raiseTimelockDelay(uint32)",
            // THE STRUCT-WIDTH DISCRIMINATOR. A `view`, so it does not disturb
            // HP2's count - see the note there. The bond MILESTONE adds no
            // entry point at all: the latch lives on `ArgusV4TaxHook`.
            "LAUNCH_STRUCT_WORDS()",
            "hookCreate2Salt(address,bytes32)",
            "hookInitCodeHash(address,uint16,uint16)",
            // THE ONLY TWO THAT CAN CHANGE STATE. See HP2.
            "launch((string,string,uint256,uint256,uint256,uint16,uint16,uint16,uint16,uint16,uint16),(string,string,string,string,string),bytes32,bytes32)",
            "unlockCallback(bytes)",
            "launches(address)",
            "lockerImpl()",
            "poolIdFor(address,address)",
            "poolManager()",
            "positionManager()",
            "predictHook(address,bytes32,bytes32,uint16,uint16)",
            "predictSplitter(address,bytes32)",
            "predictToken(address,bytes32,address)",
            "quoteAsset()",
            "splitterImpl()",
            "stateView()",
            "tokenCount()",
            "tokenImpl()",
            "totalFeeBpsOf(address)",
            "treasury()",
            "treasuryBps()"
        ];
        string[] memory expected = new string[](42);
        for (uint256 i; i < 42; ++i) {
            expected[i] = e[i];
        }

        string[] memory actual = _keys("ArgusV4HookedPortal");
        (string memory added, string memory removed) = _diff(actual, expected);
        if (bytes(added).length != 0) console2.log("ADDED to the hooked Portal's surface:", added);
        if (bytes(removed).length != 0) console2.log("REMOVED from the hooked Portal's surface:", removed);
        assertEq(bytes(added).length, 0, "the hooked Portal's external surface WIDENED");
        assertEq(bytes(removed).length, 0, "the hooked Portal's external surface NARROWED");
        assertEq(actual.length, 42, "the hooked Portal's external surface CHANGED - count");
    }

    /// @notice THE PROPERTY THE GUARD'S SAFETY ACTUALLY RESTS ON:
    ///         `launch` IS THE ONLY `nonReentrant` FUNCTION, SO IT IS THE ONLY
    ///         WAY THE FLAG `unlockCallback` READS CAN EVER BE SET.
    ///
    /// @dev `unlockCallback` is reachable only when `_reentrancyGuardEntered()`
    ///      is true, and OpenZeppelin sets that flag in exactly one place: the
    ///      `nonReentrant` modifier. So "a second `nonReentrant` function that
    ///      could reach `unlock`" is the defect, and it is invisible to a
    ///      source review because the modifier is one word.
    ///
    ///      IT IS MEASURED HERE AS AN ARITHMETIC FACT ABOUT THE ABI rather than
    ///      as a grep: a `nonReentrant` function is necessarily non-`view` and
    ///      non-`pure`, so the count of state-changing signatures BOUNDS the
    ///      count of `nonReentrant` ones. A new state-changing function fails
    ///      this test whatever it is called and whatever modifier it carries.
    ///
    ///      ------------------------------------------------------------------
    ///      🔴 THE BOUND WENT TO THREE FOR A DAY AND CAME BACK, AND THE REASON
    ///      IS WORTH KEEPING
    ///      ------------------------------------------------------------------
    ///      An earlier shape of the bond milestone put a permissionless
    ///      `bond(address)` crank on this contract. That made THREE
    ///      state-changing signatures, and this test could no longer tell
    ///      whether the third carried the modifier, so the count was raised and
    ///      a separate behavioural test (`HP7`) was added to measure what the
    ///      count had stopped bounding.
    ///
    ///      Moving the latch into {ArgusV4TaxHook-afterSwap} removed the crank,
    ///      and with it the slack: the milestone added no state-changing entry
    ///      point to this Portal at all, and `HP7` was deleted because there was
    ///      nothing left for it to measure.
    ///
    ///      ------------------------------------------------------------------
    ///      🔴 AND THEN FIVE MORE ARRIVED AT ONCE, SO THIS NUMBER IS A TALLY
    ///      AGAIN AND THE TEST THAT MEASURES THE MODIFIER IS `HP2b`
    ///      ------------------------------------------------------------------
    ///      The settable-pointer change adds `queuePointer`, `queueHookCode`,
    ///      `cancelPointer`, `executePointer` and `raiseTimelockDelay`. Seven
    ///      state-changing signatures is therefore the count, and the paragraph
    ///      above says in its own words what to do about it: "if a third one ever
    ///      arrives, raising this line is not the fix - the fix is a test that
    ///      measures the modifier." That test is
    ///      {HookedPortalCallbackGuard-test_HP2b_noAdminEntryPointTouchesTheGuardSlot},
    ///      which RECORDS STORAGE WRITES during each of the five and requires the
    ///      ERC-7201 guard slot to be absent from them, with a control proving the
    ///      recorder can see a `nonReentrant` modifier write it.
    ///
    ///      RAISING THIS LINE IS STILL NOT THE FIX for the NEXT one. What this
    ///      number does now is force a new state-changing entry point to be
    ///      declared here AND added to HP2b's list; the bound moved, the
    ///      obligation did not.
    ///
    ///      AND NO `receive`, NO `fallback`. That is the other half of the
    ///      splitter's shape: the splitter has a `receive()`, counts donated
    ///      quote as revenue, and that is what made the crank exploitable. This
    ///      Portal has neither, so there is no plain-send donation route, and
    ///      the day one is added this goes red.
    function test_HP2_exactlySevenOfTheFortyTwoCanChangeState() public view {
        string memory json = vm.readFile("out/ArgusV4HookedPortal.sol/ArgusV4HookedPortal.json");

        uint256 stateChanging;
        uint256 payables;
        uint256 receiveOrFallback;
        bool sawLaunch;
        bool sawUnlockCallback;

        // Walked by INDEX rather than with a `[*]` filter, which this cheatcode
        // refuses. `stateMutability` and `name` are absent on some entry kinds,
        // so both are probed before they are read - a missing key here would
        // otherwise be a revert that looks like a defect in the contract.
        for (uint256 i;; ++i) {
            string memory at = string.concat(".abi[", vm.toString(i), "]");
            if (!vm.keyExistsJson(json, at)) break;
            string memory kind = vm.parseJsonString(json, string.concat(at, ".type"));
            if (_eq(kind, "receive") || _eq(kind, "fallback")) {
                receiveOrFallback++;
                continue;
            }
            if (!_eq(kind, "function")) continue;
            string memory mut = vm.parseJsonString(json, string.concat(at, ".stateMutability"));
            if (_eq(mut, "view") || _eq(mut, "pure")) continue;
            stateChanging++;
            if (_eq(mut, "payable")) payables++;
            string memory nm = vm.parseJsonString(json, string.concat(at, ".name"));
            if (_eq(nm, "launch")) sawLaunch = true;
            if (_eq(nm, "unlockCallback")) sawUnlockCallback = true;
        }

        assertTrue(sawLaunch, "launch() is no longer state-changing");
        assertTrue(sawUnlockCallback, "unlockCallback() is no longer state-changing");
        // The pointed assertion FIRST, so a widened surface fails on the
        // sentence that says what happened rather than on an arithmetic one.
        assertEq(
            stateChanging,
            7,
            "an EIGHTH state-changing entry point appeared on the hooked Portal - declare it in HP1, and add it to HP2b, which is what proves it is not `nonReentrant`"
        );
        assertEq(payables, 1, "a second payable entry point appeared");
        assertEq(receiveOrFallback, 0, "the hooked Portal grew a receive() or fallback() - see the splitter");

        // CONTROL: the walk is not simply finding nothing. It must have seen the
        // whole ABI, which for this contract is 42 functions plus a constructor
        // plus its events and errors.
        assertEq(_keys("ArgusV4HookedPortal").length, 42, "the ABI walk and the selector list disagree");
    }

    /// @notice The four names that must never appear, by the same rule C-7
    ///         applies to the hook. The Portal legitimately HAS an
    ///         `unlockCallback`, so that one is excluded by name and guarded by
    ///         everything else in this file instead.
    function test_HP3_theForbiddenNamesAreAbsent() public view {
        string[] memory sigs = _keys("ArgusV4HookedPortal");
        assertFalse(_anyContains(sigs, "swap("), "the Portal grew a swap entry point");
        assertFalse(_anyContains(sigs, "swapFor"), "the Portal grew a swapFor");
        assertFalse(_anyContains(sigs, "modifyLiquidit"), "the Portal grew a liquidity entry point");
        assertFalse(_anyContains(sigs, "donate"), "the Portal grew a donate");
        assertFalse(_anyContains(sigs, "rescue"), "the Portal grew a rescue");
        assertFalse(_anyContains(sigs, "withdraw"), "the Portal grew a withdraw");
        assertFalse(_anyContains(sigs, "sweep"), "the Portal grew a sweep");
        assertFalse(_anyContains(sigs, "Owner"), "the Portal grew an owner");

        // 🔴 SIX NAMES ADDED WITH THE ADMIN, AND THEY ARE THE SHAPE OF EVERY WAY
        // THAT ROLE COULD GROW INTO AN OWNER. The header's promise is that
        // {admin} decides what FUTURE launches are BUILT FROM and nothing else;
        // each of these is one specific way that promise could quietly stop being
        // true, so each is refused by name rather than by review.
        assertFalse(_anyContains(sigs, "pause"), "the Portal grew a pause");
        assertFalse(_anyContains(sigs, "Pause"), "the Portal grew a pause");
        assertFalse(_anyContains(sigs, "upgrade"), "the Portal grew an upgrade path");
        assertFalse(_anyContains(sigs, "renounce"), "the Portal grew a renounce - see admin's declaration");
        assertFalse(_anyContains(sigs, "transferAdmin"), "the admin became transferable");
        assertFalse(_anyContains(sigs, "setAdmin"), "the admin became settable");
        // `queuePointer`/`executePointer` are the only writers on this contract
        // and they reach three values. A `set`-prefixed entry point would be a
        // fourth, without the timelock.
        assertFalse(_startsWithAny(sigs, "set"), "the Portal grew a direct setter, bypassing the queue");

        // THE CONTROL. The same matcher over the leaky double FINDS what it is
        // looking for, so the clean result above is a clean contract rather than
        // a blind matcher.
        string[] memory bad = _keys2("HookedPortalUnlockSurface.t", "LeakyPortal");
        assertTrue(_anyContains(bad, "sweep"), "CONTROL FAILED: the matcher cannot see a sweep");
    }

    function _keys2(string memory file, string memory name) internal view returns (string[] memory) {
        return vm.parseJsonKeys(
            vm.readFile(string.concat("out/", file, ".sol/", name, ".json")), ".methodIdentifiers"
        );
    }

    /// @dev PREFIX rather than substring, because `stateView()` contains "set"
    ///      backwards and `offset` would contain it forwards. The condition HP3
    ///      is aimed at is a function NAMED `setSomething`, which is a prefix
    ///      question.
    function _startsWithAny(string[] memory hay, string memory needle) internal pure returns (bool) {
        bytes memory n = bytes(needle);
        for (uint256 i; i < hay.length; ++i) {
            bytes memory h = bytes(hay[i]);
            if (h.length < n.length) continue;
            bool hit = true;
            for (uint256 k; k < n.length; ++k) {
                if (h[k] != n[k]) {
                    hit = false;
                    break;
                }
            }
            if (hit) return true;
        }
        return false;
    }

    function _anyContains(string[] memory hay, string memory needle) internal pure returns (bool) {
        bytes memory n = bytes(needle);
        for (uint256 i; i < hay.length; ++i) {
            bytes memory h = bytes(hay[i]);
            if (h.length < n.length) continue;
            for (uint256 s; s + n.length <= h.length; ++s) {
                bool hit = true;
                for (uint256 k; k < n.length; ++k) {
                    if (h[s + k] != n[k]) {
                        hit = false;
                        break;
                    }
                }
                if (hit) return true;
            }
        }
        return false;
    }
}

/*//////////////////////////////////////////////////////////////////////////
    PART B - THE GUARD, DRIVEN, WITH EACH HALF SEPARATED FROM THE OTHER

    `unlockCallback` refuses unless BOTH of

        msg.sender == address(poolManager)   AND   _reentrancyGuardEntered()

    hold. Every test that existed before this file called in with NEITHER
    holding, which is a case both halves refuse - so neither was ever shown to
    do anything on its own, and deleting either left the suite green.

    THE FOUR CELLS ARE ENUMERATED HERE, and the two that matter are the
    off-diagonal ones. `(stranger, in-window)` is what a contract reached during
    a launch can attempt; `(poolManager, out-of-window)` is what a stranded
    unlock can. The `(poolManager, in-window)` cell is the CONTROL: it must NOT
    be refused, because a test that refuses everything says nothing about a
    guard.
//////////////////////////////////////////////////////////////////////////*/
abstract contract HookedPortalGuardBase is Test {
    ArgusV4HookedPortal internal portal;
    AnsweringPoolManager internal pm;

    address internal stranger = address(0x5747A6E);
    address internal treasury = address(0x7EA5);

    /// @dev A token address BELOW the quote's, so `tokenIsToken0` is true and
    ///      the delta below is oriented the way `unlockBody` requires.
    address internal constant TOKEN = 0x1111111111111111111111111111111111111111;

    bytes internal payload = abi.encode(TOKEN, address(0xBEEF), uint256(100));

    /// @dev OpenZeppelin 5.x keeps the reentrancy flag in an ERC-7201 namespaced
    ///      slot, NOT in slot 0 - `launches` is slot 0 on this contract, which is
    ///      exactly the mistake this derivation exists to avoid. Derived rather
    ///      than pasted so it tracks the library, and PROVEN to be the right slot
    ///      by {test_HP4_control_theSlotWeWriteIsReallyTheGuard} before any test
    ///      here relies on it.
    function _guardSlot() internal pure returns (bytes32) {
        return keccak256(abi.encode(uint256(keccak256("openzeppelin.storage.ReentrancyGuard")) - 1))
            & ~bytes32(uint256(0xff));
    }

    uint256 internal constant ENTERED = 2;
    uint256 internal constant NOT_ENTERED = 1;

    function _enterGuard() internal {
        vm.store(address(portal), _guardSlot(), bytes32(ENTERED));
    }

    function setUp() public {
        pm = new AnsweringPoolManager();
        // Quote leg a DEBT, token leg a CREDIT: a purchase, which is the only
        // shape `unlockBody` accepts. amount0 is the token (it sorts first).
        pm.setDelta(int128(1000), int128(-100));

        vm.etch(ArgusUnits.USDC, address(new QuoteViewStub()).code);
        vm.label(ArgusUnits.USDC, "QuoteView(0x3600)");

        address impl = address(new ImplStub());
        portal = new ArgusV4HookedPortal(
            IV4PoolManager(address(pm)),
            IV4PositionManagerPad(address(0xB0DE)),
            IV4StateView(address(new PointedView(address(pm)))),
            impl,
            impl,
            impl,
            ArgusUnits.USDC,
            treasury,
            1_000,
            10_000,
            0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
        );
        vm.label(address(portal), "ArgusV4HookedPortal");
        vm.label(address(pm), "AnsweringPoolManager");
    }

    /// @dev The four-byte error the callback returned, or `0x00000000` if it did
    ///      not revert at all. A low-level call rather than `expectRevert`,
    ///      because the CONTROL below has to assert "reverted for some OTHER
    ///      reason, or not at all", which `expectRevert` cannot express.
    function _callAs(address who) internal returns (bytes4 err, bool ok) {
        vm.prank(who);
        bytes memory ret;
        // solhint-disable-next-line avoid-low-level-calls
        (ok, ret) = address(portal).call(abi.encodeCall(ArgusV4HookedPortal.unlockCallback, (payload)));
        if (ok || ret.length < 4) return (bytes4(0), ok);
        err = bytes4(ret);
    }
}

contract HookedPortalCallbackGuard is HookedPortalGuardBase {
    /// @notice 🔴 THE CONTROL THAT MAKES EVERY TEST BELOW MEAN ANYTHING.
    ///
    /// @dev If `_guardSlot()` were wrong, `vm.store` would write a dead word,
    ///      the flag would stay clear, and `test_HP5` would pass BECAUSE THE
    ///      SECOND CONDITION REFUSED IT - reporting a working sender check that
    ///      had never been exercised. That is this repository's recurring
    ///      instrument defect, so the slot is falsified before it is used: with
    ///      the word written, a `nonReentrant` function must refuse for the
    ///      reentrancy reason and no other.
    function test_HP4_control_theSlotWeWriteIsReallyTheGuard() public {
        V4HookedLaunchParams memory p;
        V4TokenMeta memory m;

        // BEFORE: `launch` gets past the guard and dies on its own first
        // argument check, which is a DIFFERENT error. Without this half, a
        // contract that always reverted `ReentrancyGuardReentrantCall` would
        // pass the half below.
        vm.expectRevert(ArgusV4HookedPortal.InvalidConfig.selector);
        portal.launch(p, m, bytes32(0), bytes32(0));

        // AFTER: the same call, with the word written, is refused BY THE GUARD.
        _enterGuard();
        vm.expectRevert(bytes4(keccak256("ReentrancyGuardReentrantCall()")));
        portal.launch(p, m, bytes32(0), bytes32(0));
    }

    /// @notice THE SENDER CHECK, ON ITS OWN. A launch is genuinely in flight -
    ///         the flag is set, so the second condition is SATISFIED - and a
    ///         stranger calls `unlockCallback` anyway. Only the sender is
    ///         wrong, and it is refused.
    ///
    /// @dev THIS CELL HAD NO TEST ANYWHERE. Measured before it was written:
    ///      deleting `msg.sender != address(poolManager)` from the guard
    ///      survived all 579 unit tests AND all 885 fork tests.
    ///
    ///      IT IS NOT A HYPOTHETICAL SENDER. `launch` hands control to contracts
    ///      it does not own twice while the flag is set - `safeTransfer` of the
    ///      bought token to the creator, and the native refund `call` to the
    ///      creator - so "a stranger, in-window" is a shape the launch itself
    ///      produces.
    function test_HP5_aStrangerIsRefusedWITHTheGuardENTERED() public {
        _enterGuard();
        (bytes4 err, bool ok) = _callAs(stranger);
        assertFalse(ok, "a stranger drove the callback to completion");
        assertEq(
            err,
            ArgusV4HookedPortal.UnexpectedCallback.selector,
            "the stranger was refused, but not by the callback guard"
        );
    }

    /// @notice THE FLAG CHECK, ON ITS OWN. The PoolManager itself is refused
    ///         when no launch is in flight, which is the second condition doing
    ///         the work with the first satisfied.
    ///
    /// @dev The fork suite has this case, and the fork suite does not run under
    ///      `make verify`. Its kill there is also BORROWED: it fails on Arc's
    ///      `ManagerLocked()`, i.e. the real venue refusing a swap outside a
    ///      lock, not the Portal refusing a caller. Here the venue ANSWERS, so
    ///      the only thing that can produce a refusal is the guard.
    function test_HP6_thePoolManagerIsRefusedWITHTheGuardCLEAR() public {
        (bytes4 err, bool ok) = _callAs(address(pm));
        assertFalse(ok, "the callback ran with no launch in flight");
        assertEq(
            err,
            ArgusV4HookedPortal.UnexpectedCallback.selector,
            "the PoolManager was refused, but not by the callback guard"
        );
    }

    /// @notice 🔴 THE PAIRED IN-WINDOW ARM. Same caller, same payload, same
    ///         Portal - flag SET instead of clear - and it is NOT refused.
    ///
    /// @dev This is what separates "the guard refuses the wrong caller" from
    ///      "this contract refuses everything", and it is the control shape that
    ///      found the splitter's donated-quote crank, where nothing reverted and
    ///      no accounting was wrong. Without it, both tests above are satisfied
    ///      by a `unlockCallback` that is simply broken.
    function test_HP7_control_thePoolManagerINWindowIsNOTRefused() public {
        _enterGuard();
        (bytes4 err, bool ok) = _callAs(address(pm));
        assertTrue(ok, "CONTROL FAILED: the legitimate in-window call was refused");
        assertEq(err, bytes4(0), "control: an error was returned by a successful call");
    }

    /// @notice The cell every previous test occupied: neither condition holds.
    ///         Kept because it is the one an ordinary caller can actually reach,
    ///         and recorded as what it is - a case BOTH halves refuse, which is
    ///         why it never told anyone which half was load-bearing.
    function test_HP8_aStrangerIsRefusedWithTheGuardCLEARToo() public {
        (bytes4 err, bool ok) = _callAs(stranger);
        assertFalse(ok, "a stranger drove the callback with no launch in flight");
        assertEq(err, ArgusV4HookedPortal.UnexpectedCallback.selector, "wrong refusal");
    }

    /*//////////////////////////////////////////////////////////////
        HP2b - THE MODIFIER, MEASURED PER FUNCTION

        🔴 THIS TEST EXISTS BECAUSE `HP2`'s COUNT STOPPED BEING A BOUND. Until
        the settable-pointer change, "exactly two state-changing signatures"
        bounded "at most two `nonReentrant` functions" for free, because a
        `nonReentrant` function is necessarily non-`view`. Five admin entry
        points arrived at once, so the count is now a tally and this is what
        replaced the bound - which is what HP2's own note asked for, in those
        words, before any of these functions existed.

        WHY IT MATTERS AT ALL. `unlockCallback` is reachable only while
        OpenZeppelin's guard flag reads ENTERED, and the modifier is the only
        thing in this codebase that sets it. An admin function carrying
        `nonReentrant` would therefore be a SECOND way to open the callback -
        from an address the Portal trusts, at a moment of that address's
        choosing. The modifier is one word and a source review that missed it
        would leave every other test in this file green.

        THE INSTRUMENT: `vm.record` + `vm.accesses`, which returns the slots an
        account actually READ and WROTE. It is a measurement of the compiled
        function rather than of its source text, so a modifier reintroduced by
        any route - directly, through an inherited helper, through a diamond of
        modifiers - is caught the same way.
    //////////////////////////////////////////////////////////////*/

    /// @notice 🔴 THE CONTROL FIRST. The recorder can see a `nonReentrant`
    ///         modifier write the guard slot, and can tell it from a function
    ///         that does not carry one.
    ///
    /// @dev Both arms are required. Without the first, HP2b's five greens are a
    ///      recorder that sees nothing. Without the second, they are a recorder
    ///      that reports the guard slot for everything.
    function test_HP2b_control_theRecorderSeesTheModifierAndOnlyTheModifier() public {
        GuardedProbe probe = new GuardedProbe();

        vm.record();
        probe.ping();
        (, bytes32[] memory guardedWrites) = vm.accesses(address(probe));
        assertTrue(
            _wrote(guardedWrites, _guardSlot()),
            "CONTROL FAILED: the recorder cannot see a nonReentrant modifier write the guard slot"
        );

        vm.record();
        probe.pingUnguarded();
        (, bytes32[] memory plainWrites) = vm.accesses(address(probe));
        assertTrue(plainWrites.length > 0, "CONTROL FAILED: the recorder saw no writes at all");
        assertFalse(
            _wrote(plainWrites, _guardSlot()),
            "CONTROL FAILED: the recorder reports the guard slot for a function that does not carry the modifier"
        );
    }

    /// @notice NOT ONE of the five admin entry points is `nonReentrant`, so not
    ///         one of them can open `unlockCallback`.
    ///
    /// @dev EVERY CALL BELOW SUCCEEDS. A reverting call writes nothing, so it
    ///      would pass this test for the wrong reason - the second assertion in
    ///      each block is what refuses that: each function must have written
    ///      SOMETHING, or have been shown to write nothing by design.
    ///
    ///      THE ONE THAT WRITES NOTHING is `queueHookCode`'s own frame: it
    ///      CREATEs the store and writes the queue, so it does write. All five
    ///      write. The list is exhaustive against HP2's count of seven: `launch`
    ///      and `unlockCallback` are the other two and `launch` IS
    ///      `nonReentrant`, which is the point.
    function test_HP2b_noAdminEntryPointTouchesTheGuardSlot() public {
        address admin = portal.admin();
        address candidate = address(new ImplStub());
        ArgusV4HookedPortal.Pointer kind = ArgusV4HookedPortal.Pointer.LOCKER_IMPL;

        // 1. raiseTimelockDelay
        vm.prank(admin);
        vm.record();
        portal.raiseTimelockDelay(13 hours);
        _assertNoGuardWrite("raiseTimelockDelay");

        // 2. queuePointer
        vm.prank(admin);
        vm.record();
        portal.queuePointer(kind, candidate);
        _assertNoGuardWrite("queuePointer");

        // 3. cancelPointer
        vm.prank(admin);
        vm.record();
        portal.cancelPointer(kind, candidate);
        _assertNoGuardWrite("cancelPointer");

        // 4. queueHookCode. Re-queued because 3 cancelled the pointer above;
        //    this one is a different kind and stands on its own.
        vm.prank(admin);
        vm.record();
        portal.queueHookCode(hex"600160005260206000f3");
        _assertNoGuardWrite("queueHookCode");

        // 5. executePointer. Needs a live queue and an elapsed delay.
        vm.prank(admin);
        portal.queuePointer(kind, candidate);
        vm.warp(block.timestamp + 13 hours + 1);
        vm.prank(admin);
        vm.record();
        portal.executePointer(kind, candidate);
        _assertNoGuardWrite("executePointer");
        assertEq(portal.lockerImpl(), candidate, "the executed call did not actually do anything");
    }

    /// @dev Two assertions, and the second is what stops a reverting or inert
    ///      call passing: the function must have written SOMETHING to the Portal,
    ///      so "no guard write" is a fact about a function that ran rather than
    ///      about one that did not.
    function _assertNoGuardWrite(string memory what) internal view {
        (, bytes32[] memory writes) = vm.accesses(address(portal));
        assertTrue(
            writes.length > 0,
            string.concat(
                what, " wrote nothing - the recorder is aimed at the wrong account, or the call reverted"
            )
        );
        assertFalse(
            _wrote(writes, _guardSlot()),
            string.concat(
                what, " wrote the ReentrancyGuard slot - it is `nonReentrant` and can open unlockCallback"
            )
        );
    }

    function _wrote(bytes32[] memory slots, bytes32 slot) internal pure returns (bool) {
        for (uint256 i; i < slots.length; ++i) {
            if (slots[i] == slot) return true;
        }
        return false;
    }
}

/*//////////////////////////////////////////////////////////////////////////
    PART C - C-7's PROBE, AIMED AT THE PORTAL

    The hook's C-2 calls every selector on the hook as two senders with four
    calldata shapes and records every account access in the frame - including
    accesses inside REVERTED frames, which is what stops a probe that only saw
    successful calls from reporting a clean absence for the wrong reason.

    Aimed at the Portal the question becomes: which entry points can reach the
    PoolManager? The answer must be `launch` and nothing else, and
    `unlockCallback` must reach it ONLY when the PoolManager is the caller and a
    launch is in flight.
//////////////////////////////////////////////////////////////////////////*/
contract HookedPortalPoolManagerReach is HookedPortalGuardBase {
    /// @dev The four that make a caller a SWAPPER or an LP. `sync`, `settle`,
    ///      `take` and `initialize` are settlement and pool creation, which C-7's
    ///      own text classifies as legitimate, so they are not counted.
    ///
    ///      🔴 THE FILTER IS NOT TRUSTED ON ARITHMETIC. `test_HP10` requires it
    ///      to match a REAL Portal-to-PoolManager swap in the same run, so a
    ///      mistyped signature fails loudly rather than making the sweep clean.
    /// @dev The two v4 entry points the Portal's own `IV4PoolManager` does not
    ///      declare, so they cannot be taken off it. Written as literals, as the
    ///      hook's C-7 suite writes them, and PINNED against their signatures in
    ///      `test_HP12` so a wrong byte fails rather than blinding the sweep.
    bytes4 internal constant SEL_MODIFY_LIQUIDITY = 0x5a6bcfda;
    bytes4 internal constant SEL_DONATE = 0x234266d7;

    function _forbidden(bytes4 sel) internal pure returns (bool) {
        return sel == IV4PoolManager.unlock.selector || sel == IV4PoolManager.swap.selector
            || sel == SEL_MODIFY_LIQUIDITY || sel == SEL_DONATE;
    }

    /// @notice The two hardcoded selectors are what they claim to be.
    /// @dev A filter is only as good as its constants, and a mistyped one is
    ///      invisible: the sweep just stops matching and reports a clean absence.
    function test_HP12_theHardcodedSelectorsAreTheRealOnes() public pure {
        assertEq(
            SEL_MODIFY_LIQUIDITY,
            bytes4(
                keccak256(
                    "modifyLiquidity((address,address,uint24,int24,address),(int24,int24,int256,bytes32),bytes)"
                )
            ),
            "modifyLiquidity selector is wrong - the sweep is partly blind"
        );
        assertEq(
            SEL_DONATE,
            bytes4(keccak256("donate((address,address,uint24,int24,address),uint256,uint256,bytes)")),
            "donate selector is wrong - the sweep is partly blind"
        );
    }

    /// @dev 🔴 THE FIFTH SHAPE IS THE ONE THAT MATTERS AND IT WAS MISSING FROM
    ///      THE FIRST DRAFT. `unlockCallback` takes a `bytes`, so its calldata
    ///      is an OFFSET, a LENGTH and then the payload. The first four shapes
    ///      are raw words: fed to `unlockCallback` they are read as an offset
    ///      into hyperspace and the call dies in the decoder, BEFORE the guard,
    ///      so the sweep could never have reached the PoolManager however the
    ///      guard was written.
    ///
    ///      That is not a hypothetical: with only the four, the sweep stayed
    ///      GREEN against a Portal whose guard had been DELETED ENTIRELY. It was
    ///      caught by `tools/v4-portal/prove-hooked-portal-surface.mjs` case S3,
    ///      which is the whole reason that harness exists.
    function _shapes() internal view returns (bytes[] memory shapes) {
        shapes = new bytes[](5);
        shapes[0] = "";
        shapes[1] = abi.encode(uint256(0));
        shapes[2] = abi.encode(TOKEN, uint256(1e18));
        shapes[3] = payload;
        shapes[4] = abi.encode(payload);
    }

    /// @dev Every selector on the subject, called as every sender with every
    ///      calldata shape, counting only PoolManager accesses whose ACCESSOR is
    ///      the subject. Reverts are expected and are not filtered out: the
    ///      recorder still saw the frame, which is the entire point.
    function _reachesFrom(address subject, string memory artifact) internal returns (uint256 hits) {
        string[] memory sigs = vm.parseJsonKeys(vm.readFile(artifact), ".methodIdentifiers");
        bytes[] memory shapes = _shapes();

        address[] memory senders = new address[](3);
        senders[0] = stranger;
        senders[1] = address(pm); // the permissive case
        senders[2] = treasury;

        vm.startStateDiffRecording();
        for (uint256 i; i < sigs.length; ++i) {
            bytes4 sel = bytes4(keccak256(bytes(sigs[i])));
            for (uint256 j; j < shapes.length; ++j) {
                for (uint256 s; s < senders.length; ++s) {
                    vm.prank(senders[s]);
                    // solhint-disable-next-line avoid-low-level-calls
                    (bool ok,) = subject.call(abi.encodePacked(sel, shapes[j]));
                    ok; // a revert is fine; the recorder still saw the frame
                }
            }
        }
        hits = _countReach(subject);
    }

    function _countReach(address subject) internal returns (uint256 hits) {
        Vm.AccountAccess[] memory acc = vm.stopAndReturnStateDiff();
        for (uint256 i; i < acc.length; ++i) {
            if (acc[i].account != address(pm)) continue;
            if (acc[i].accessor != subject) continue;
            if (acc[i].data.length < 4) continue;
            if (_forbidden(bytes4(acc[i].data))) hits++;
        }
    }

    /// @notice THE PROPERTY, NAMED: WITH NO LAUNCH IN FLIGHT, NO ENTRY POINT ON
    ///         `ArgusV4HookedPortal` REACHES THE POOLMANAGER AS A SWAPPER OR AN
    ///         LP - FROM ANY CALLER.
    ///
    /// @dev `launch` is swept too and contributes nothing, because it cannot get
    ///      past its own argument checks on synthetic calldata. That is not the
    ///      claim being made about it: `launch` legitimately reaches the
    ///      PoolManager, and the fork suites are what exercise it. The claim
    ///      here is about the OTHER thirty.
    function test_HP9_nothingOnThePortalReachesThePoolManagerOutOfWindow() public {
        uint256 hits = _reachesFrom(address(portal), "out/ArgusV4HookedPortal.sol/ArgusV4HookedPortal.json");
        assertEq(hits, 0, "an entry point on the Portal reached the PoolManager with no launch in flight");
    }

    /// @notice 🔴 THE PAIRED IN-WINDOW CONTROL, ON THE REAL PORTAL.
    ///
    /// @dev The same probe, the same contract, the same selector - with the
    ///      guard flag set and the PoolManager as the caller - DOES record a
    ///      `swap`. So the clean sweep above is a statement about reachability
    ///      rather than a statement about a recorder that sees nothing, and the
    ///      selector filter is proven against a real call rather than against
    ///      arithmetic.
    function test_HP10_control_theSameProbeSEESTheInWindowSwap() public {
        _enterGuard();
        vm.startStateDiffRecording();
        vm.prank(address(pm));
        // solhint-disable-next-line avoid-low-level-calls
        (bool ok,) = address(portal).call(abi.encodeCall(ArgusV4HookedPortal.unlockCallback, (payload)));
        assertTrue(ok, "CONTROL FAILED: the in-window call did not complete");
        assertGt(_countReach(address(portal)), 0, "CONTROL FAILED: the probe cannot see a Portal swap");
    }

    /// @notice 🔴 THE SECOND CONTROL: THE DEFECT THIS SWEEP IS HUNTING, BUILT.
    ///
    /// @dev `LeakyPortal` is the real Portal's shape plus one ordinary-looking
    ///      permissionless function that reaches `poolManager.unlock`. The sweep
    ///      must find it. If it cannot, a clean result on the real Portal means
    ///      only that the sweep is blind.
    function test_HP11_control_theSameSweepFIRESOnALeakyPortal() public {
        LeakyPortal leaky = new LeakyPortal(IV4PoolManager(address(pm)));
        uint256 hits = _reachesFrom(address(leaky), "out/HookedPortalUnlockSurface.t.sol/LeakyPortal.json");
        assertGt(hits, 0, "CONTROL FAILED: the sweep cannot see a second unlock entry point");
    }
}
