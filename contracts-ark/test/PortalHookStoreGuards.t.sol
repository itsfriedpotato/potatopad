// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";

import {ArgusV4HookedPortal} from "../src/ArgusV4HookedPortal.sol";
import {ArgusV4TaxHook} from "../src/ArgusV4TaxHook.sol";
import {IV4PoolManager, IV4PositionManagerPad, IV4StateView} from "../src/ArgusV4Portal.sol";
import {ArgusUnits} from "../src/libraries/ArgusUnits.sol";

/*//////////////////////////////////////////////////////////////////////////
    THE DEPLOY-TIME DEFENCE, AND THE FINDING THAT IT WAS DEFENDED BY NOTHING.

    AUDIT F-1 (`AUDIT_HOOK_BLOB_EXTRACTION.md` §3). The extraction's whole
    safety argument is "the store cannot be deployed wrong silently - two
    constructor guards". The audit asked the inverse question and measured the
    answer: DELETE BOTH GUARDS AND ALL 614 TESTS STAY GREEN. Reproduced here
    before this file was written - guard (1) neutered to `if (false)`, full unit
    suite, 614 tests executed, 0 failed. The three errors the change adds occur
    ZERO times under `test/`, against 18, 14 and 11 for comparable pre-existing
    Portal errors.

    🔴 WHY NO ORDINARY TEST CAN CLOSE THIS, STATED AS A MEASUREMENT AND NOT AS
    AN EXCUSE. The guards fire only on a store whose contents are not
    `0x00 ++ type(ArgusV4TaxHook).creationCode`. In a correct build the store is
    produced by `_deployHookStore` from that exact literal, so the condition is
    UNREACHABLE from outside: no constructor argument influences the store's
    bytes, `_deployHookStore` and `_readHookCode` are `private`, and the hook's
    creation code is a compile-time constant. Deleting both guards therefore
    changes NO observable behaviour of a correctly-compiled Portal. That is not
    a coverage gap that a cleverer test closes; it is a property of the code.

    SO THE DEFENCE IS HELD BY THREE INSTRUMENTS THAT COVER EACH OTHER, AND EACH
    ONE'S BLIND SPOT IS NAMED:

      1. THIS FILE, in `make test`. {test_S1} reaches {HookStoreDeployFailed}
         for real, by CREATE address collision - the one refusal here that a
         test CAN provoke. {test_S2} is a SOURCE PIN: it asserts the four
         refusal lines are present, verbatim, in the shipped file.
         BLIND SPOT: a pin over source text says the guard is WRITTEN, never
         that it WORKS, and it rots if the line is legitimately reworded.

      2. `tools/blob-extraction/prove-blob-mutants.mjs`, in `make prove`.
         MB1/MB4/MB5 corrupt the store and require the constructor to refuse BY
         ERROR NAME, so a deleted guard makes them report the wrong name and the
         prover goes red. That is the behavioural half.
         BLIND SPOT: it costs a forge run per case, so it is not in `make
         verify`; and it cannot see an anchor that has stopped matching.

      3. `tools/hooked-line/prove-mutant-anchors.mjs`, in `make verify`. The
         blob manifest is now inside it (audit F-2), so an MA anchor that stops
         matching this file is reported in milliseconds rather than discovered
         by a run nobody makes.
         BLIND SPOT: it proves a mutant is AIMED, never that it is MEANINGFUL.

    A SOURCE PIN IS THE WEAKEST OF THE THREE AND IT IS HERE ANYWAY, because the
    alternative measured on this tree is nothing at all: `MA3` deletes the
    entire deploy-time defence and every committed artefact stays green. The
    same argument `prove-mutant-anchors.mjs` makes for itself in its own header
    applies here - a cheap check inside the gate everyone runs beats an
    expensive one outside it.

    NO RPC AND NO FORK, deliberately: `make verify` does not run fork tests.
//////////////////////////////////////////////////////////////////////////*/

/// @dev `stateView.poolManager()` and `tokenImpl.quoteAsset()` are the only two
///      calls the Portal's constructor makes. One stub answers both. Copied in
///      shape from `PortalHookBlobIdentity.t.sol`'s `CtorStub` rather than
///      imported, so neither file can silently change the other's fixture.
contract GuardStub {
    address public poolManager;

    constructor(address pm) {
        poolManager = pm;
    }

    function quoteAsset() external pure returns (address) {
        return ArgusUnits.USDC;
    }
}

contract PortalHookStoreGuardsTest is Test {
    string internal constant SUBJECT = "src/ArgusV4HookedPortal.sol";

    address internal constant PM = address(0xA11CE);
    address internal constant POSM = address(0xB0DE);
    address internal constant TREASURY = address(0x7EA5);

    /*//////////////////////////////////////////////////////////////
        THE FOUR REFUSAL LINES, VERBATIM.

        These are the anchors `MA1`, `MA2`, `MA4` and `MA5` in
        `tools/blob-extraction/mutants.json` mutate. They are written here as
        the same strings on purpose: `make anchors` now asserts each occurs
        EXACTLY ONCE in the subject, so a reworded guard is reported by the
        cheap check in `make verify` before it is discovered by this pin.
    //////////////////////////////////////////////////////////////*/

    /// @dev Guard (1) - the bytes that were WRITTEN.
    string internal constant GUARD_1 =
        "if (keccak256(store_.code) != keccak256(abi.encodePacked(bytes1(0x00), hookCode))) {";

    /// @dev Guard (2) - the bytes the PRODUCTION READER returns.
    string internal constant GUARD_2 =
        "if (keccak256(_readHookCode(store_, hookCode.length)) != keccak256(hookCode)) {";

    /// @dev The store was created at all.
    string internal constant GUARD_3 = "if (store == address(0)) revert HookStoreDeployFailed();";

    /// @dev The `PUSH2` bound that makes the `uint16` cast below it safe.
    string internal constant GUARD_4 = "if (runtimeLen > 0xFFFF) revert HookStoreDeployFailed();";

    function _portal(address stub) internal returns (ArgusV4HookedPortal) {
        return new ArgusV4HookedPortal(
            IV4PoolManager(PM),
            IV4PositionManagerPad(POSM),
            IV4StateView(stub),
            stub,
            stub,
            stub,
            ArgusUnits.USDC,
            TREASURY,
            1_000,
            10_000,
            0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
        );
    }

    /*//////////////////////////////////////////////////////////////
        S1 - THE ONE REFUSAL A TEST CAN ACTUALLY PROVOKE
    //////////////////////////////////////////////////////////////*/

    /// @notice {HookStoreDeployFailed} fires when the store's slot is occupied.
    ///
    /// @dev 🔴 THE FIRST WITNESS ANY OF THESE THREE ERRORS HAS EVER HAD. Before
    ///      this test `HookStoreDeployFailed` was referenced by nothing outside
    ///      `src/` - not by a test, not by a manifest - a declared refusal with
    ///      no evidence anywhere in the tree that it can be reached.
    ///
    ///      HOW IT IS REACHED, AND WHY IT IS NOT A CONTRIVANCE. `_deployHookStore`
    ///      uses plain `CREATE`, so the store lands at `keccak(rlp(portal, 1))`.
    ///      Under EIP-684 a `CREATE` into an account that already has code fails
    ///      and pushes ZERO rather than reverting, so the guard is the only thing
    ///      between that and a Portal recording `hookStore = address(0)`. The
    ///      Portal's own address is predicted first and ASSERTED in the control
    ///      below, so this is not a test that happens to point somewhere empty.
    ///
    ///      WHAT IT KILLS: MA4 removes this guard, and the constructor then falls
    ///      through to guard (1), which compares `keccak256("")` against the
    ///      hook's - a revert with the WRONG NAME. `expectRevert` by selector is
    ///      what makes that a failure rather than a pass.
    function test_S1_anOccupiedStoreSlotIsRefusedByName() public {
        address stub = address(new GuardStub(PM));

        address portalAddr = vm.computeCreateAddress(address(this), vm.getNonce(address(this)));
        address storeAddr = vm.computeCreateAddress(portalAddr, 1);
        console2.log("predicted portal", portalAddr);
        console2.log("predicted store ", storeAddr);

        // One byte of code is enough: EIP-684 asks whether the account is empty.
        vm.etch(storeAddr, hex"00");
        assertEq(storeAddr.code.length, 1, "FIXTURE: the slot was not occupied");

        vm.expectRevert(ArgusV4HookedPortal.HookStoreDeployFailed.selector);
        _portal(stub);
    }

    /// @notice 🔴 THE CONTROL, AND WITHOUT IT {test_S1} PASSES AGAINST A PORTAL
    ///         THAT CANNOT BE CONSTRUCTED AT ALL.
    ///
    /// @dev Same stub, same arguments, same predicted address - the ONLY
    ///      difference is that nothing was etched. It must construct, it must
    ///      land where {test_S1} predicted, and its store must carry the full
    ///      payload. The address equality is what proves {test_S1} etched the
    ///      slot the constructor was going to use rather than an unrelated one.
    function test_S1_control_withTheSlotFreeTheSamePortalConstructs() public {
        address stub = address(new GuardStub(PM));

        address portalAddr = vm.computeCreateAddress(address(this), vm.getNonce(address(this)));
        ArgusV4HookedPortal p = _portal(stub);

        assertEq(address(p), portalAddr, "CONTROL: the Portal did not land where test_S1 etched against");

        address storeAddr = vm.computeCreateAddress(address(p), 1);
        assertEq(
            storeAddr.code.length,
            type(ArgusV4TaxHook).creationCode.length + 1,
            "CONTROL: the store is not STOP ++ creationCode"
        );
    }

    /*//////////////////////////////////////////////////////////////
        S2 - THE PIN
    //////////////////////////////////////////////////////////////*/

    /// @notice All four deploy-time refusals are present in the shipped source,
    ///         each exactly once.
    ///
    /// @dev WHAT THIS IS AND WHAT IT IS NOT. It is not a claim that the guards
    ///      WORK - `prove-blob-mutants.mjs` MB1/MB4/MB5 are that claim, and they
    ///      pass. It is the claim that they are still THERE, which is the one
    ///      nothing in this repository made before, and which the audit measured
    ///      to be removable with every test staying green.
    ///
    ///      EXACTLY ONCE, not "at least once", for the reason
    ///      `prove-mutant-anchors.mjs` gives at length: a second copy of a guard
    ///      line means a mutation harness lands on whichever comes first, and a
    ///      duplicated guard is a guard whose removal is half-invisible.
    function test_S2_theDeployTimeRefusalsAreStillInTheSource() public view {
        string memory src = vm.readFile(SUBJECT);
        console2.log("subject bytes", bytes(src).length);

        // ALL FOUR COUNTS ARE PRINTED BEFORE ANY OF THEM IS ASSERTED. `assertEq`
        // reverts, so the first failure ends the test - and a mutant that removes
        // TWO guards would then be indistinguishable in the log from one that
        // removed the first. The log carries the whole picture; the assertions
        // decide the verdict.
        uint256 g1 = _count(src, GUARD_1);
        uint256 g2 = _count(src, GUARD_2);
        uint256 g3 = _count(src, GUARD_3);
        uint256 g4 = _count(src, GUARD_4);
        console2.log("guard (1) HookStoreMalformed  occurrences", g1);
        console2.log("guard (2) HookStoreUnreadable occurrences", g2);
        console2.log("zero-store refusal            occurrences", g3);
        console2.log("PUSH2 bound                   occurrences", g4);

        assertEq(g1, 1, "guard (1) HookStoreMalformed is gone, moved or duplicated");
        assertEq(g2, 1, "guard (2) HookStoreUnreadable is gone, moved or duplicated");
        assertEq(g3, 1, "the zero-store refusal is gone, moved or duplicated");
        assertEq(g4, 1, "the PUSH2 bound is gone, moved or duplicated");

        // The revert statements themselves, separately from their conditions: a
        // condition neutered to `if (false)` is caught above, and an error whose
        // `revert` was deleted outright is caught here.
        assertEq(_count(src, "revert HookStoreMalformed();"), 1, "the HookStoreMalformed revert is gone");
        assertEq(_count(src, "revert HookStoreUnreadable();"), 1, "the HookStoreUnreadable revert is gone");
        assertEq(_count(src, "revert HookStoreDeployFailed();"), 2, "the HookStoreDeployFailed reverts moved");
    }

    /// @notice 🔴 IN-RUN POSITIVE AND NEGATIVE CONTROL FOR THE SCANNER ITSELF.
    ///
    /// @dev Four `assertEq(..., 1)` over a file this test also chose is exactly
    ///      the shape that passes when the scanner is broken. So: the counter is
    ///      exercised on a haystack whose answer is known by construction (zero,
    ///      one and two), and it is required to return ZERO for a needle that is
    ///      certainly not in the subject. Without the zero case, a counter that
    ///      returned 1 for everything would pass {test_S2} completely.
    function test_S2_control_theSourceScannerCountsAndCanReturnZero() public view {
        assertEq(_count("xxABCxx", "ABC"), 1, "CONTROL FAILED: cannot count one");
        assertEq(_count("ABCxxABC", "ABC"), 2, "CONTROL FAILED: cannot count two");
        assertEq(_count("xxxxxxx", "ABC"), 0, "CONTROL FAILED: cannot return zero");
        assertEq(_count("AB", "ABC"), 0, "CONTROL FAILED: a needle longer than the haystack");

        string memory src = vm.readFile(SUBJECT);
        assertEq(
            _count(src, "revert HookStoreNeverDeclared();"),
            0,
            "CONTROL FAILED: the scanner finds a refusal this contract does not declare"
        );
        assertGt(bytes(src).length, 50_000, "CONTROL FAILED: the subject did not read as a whole file");
    }

    /*//////////////////////////////////////////////////////////////
        S3 - THE PUSH2 BOUND, AND THE MARGIN RATHER THAN THE VERDICT
    //////////////////////////////////////////////////////////////*/

    /// @notice The `PUSH2` bound is correct, unreachable for this hook, and the
    ///         distance is printed rather than left as a pass.
    ///
    /// @dev AUDIT F-6. `_deployHookStore`'s natspec justified the `0xFFFF` check
    ///      with "that cannot happen with a hook that has to fit EIP-170 itself".
    ///      EIP-170 caps the hook's RUNTIME; what the store holds is the hook's
    ///      CREATION code, which is larger, and the binding limit on the store is
    ///      EIP-170 on the STORE. The bound is right; the stated reason was not.
    ///      The natspec is corrected and this is the number behind it.
    ///
    ///      AUDIT F-4's DISCIPLINE, APPLIED HERE. `assertLt(runtimeLen, 0xFFFF)`
    ///      alone says "pass" whether the margin is 59,000 bytes or 3. The margin
    ///      is asserted as a FRACTION of the bound, so the assertion carries the
    ///      same information the log line does.
    function test_S3_thePush2BoundIsUnreachableAndByHowMuch() public pure {
        uint256 hookCreation = type(ArgusV4TaxHook).creationCode.length;
        uint256 runtimeLen = hookCreation + 1;

        console2.log("hook creation code      ", hookCreation);
        console2.log("store runtime would be  ", runtimeLen);
        console2.log("PUSH2 bound             ", uint256(0xFFFF));
        console2.log("margin to PUSH2 bound   ", uint256(0xFFFF) - runtimeLen);
        console2.log("EIP-170 bound on STORE  ", uint256(24_576));
        console2.log("margin to EIP-170       ", uint256(24_576) - runtimeLen);

        // THE BINDING LIMIT IS EIP-170 ON THE STORE, NOT THE PUSH2 BOUND: a store
        // over 24,576 bytes fails in `create` and surfaces as
        // HookStoreDeployFailed, which is a DIFFERENT error than the natspec used
        // to imply. Both are asserted so the ORDER is pinned, not just the pass.
        assertLt(
            uint256(24_576),
            uint256(0xFFFF),
            "EIP-170 on the store is no longer the tighter of the two bounds"
        );
        assertLt(runtimeLen, 24_576, "the store would not deploy at all");

        // A 3x margin on the tighter bound, stated as a ratio so the assertion
        // moves when the distance does rather than staying green from 6,079
        // bytes all the way to 24,575.
        //
        // 🔴 THE NUMBER IS 3 BECAUSE 3 IS WHAT THE TREE MEASURES, AND THE FIRST
        // DRAFT OF THIS LINE SAID 8 WITHOUT MEASURING IT. The real ratio is
        // 24,576 / 6,079 = 4.04x, so the 8x version was red on the committed
        // source - an assertion about a margin, written without reading the
        // margin, which is F-4's own finding committed one file away from it.
        // At 3x the hook's creation code has to reach 8,191 bytes to trip this,
        // which is seventeen of the +482-byte steps the hook's history records.
        assertLt(
            runtimeLen * 3, 24_576, "the store is within 3x of EIP-170 - report the margin, not the pass"
        );
        console2.log("margin as a ratio (x100)", (24_576 * 100) / runtimeLen);
    }

    /*//////////////////////////////////////////////////////////////
        helpers
    //////////////////////////////////////////////////////////////*/

    /// @dev Non-overlapping occurrences. `vm.indexOf` in a loop rather than a
    ///      regex, because every needle here is Solidity source full of
    ///      characters a regex would read as syntax. Same shape, deliberately, as
    ///      `prove-mutant-anchors.mjs:occurrences`.
    function _count(string memory hay, string memory needle) internal pure returns (uint256 n) {
        bytes memory h = bytes(hay);
        bytes memory nd = bytes(needle);
        if (nd.length == 0 || h.length < nd.length) return 0;

        uint256 i;
        while (i + nd.length <= h.length) {
            bool hit = true;
            for (uint256 j; j < nd.length; ++j) {
                if (h[i + j] != nd[j]) {
                    hit = false;
                    break;
                }
            }
            if (hit) {
                ++n;
                i += nd.length;
            } else {
                ++i;
            }
        }
    }
}
