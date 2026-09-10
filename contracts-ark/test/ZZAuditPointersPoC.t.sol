// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";
import {ArgusV4HookedPortal} from "../src/ArgusV4HookedPortal.sol";
import {IV4PoolManager, IV4PositionManagerPad, IV4StateView} from "../src/ArgusV4Portal.sol";
import {ArgusUnits} from "../src/libraries/ArgusUnits.sol";
import {ArgusErrors} from "../src/types/ArgusTypes.sol";

contract CtorStub2 {
    address public poolManager;
    constructor(address pm) { poolManager = pm; }
    function quoteAsset() external pure returns (address) { return ArgusUnits.USDC; }
}

/// A candidate implementation that can delete its own code, but ONLY in the
/// transaction that created it (EIP-6780).
contract Suicidal {
    function alive() external pure returns (uint256) { return 1; }
    function kill() external { selfdestruct(payable(msg.sender)); }
}

/// Models a Safe executing one `execTransaction` with operation = DELEGATECALL
/// into a deploy helper: several operations, ONE transaction, msg.sender == admin.
contract SafeBatch {
    function batchCreateQueueDestroy(ArgusV4HookedPortal portal) external returns (address candidate) {
        Suicidal s = new Suicidal();
        candidate = address(s);
        // The F-5 check passes here: the account has code inside this transaction.
        portal.queuePointer(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, candidate);
        // EIP-6780: created in THIS transaction, so the account is deleted at its end.
        s.kill();
    }

    function batchCreateQueueDestroySplitter(ArgusV4HookedPortal portal) external returns (address candidate) {
        Suicidal s = new Suicidal();
        candidate = address(s);
        portal.queuePointer(ArgusV4HookedPortal.Pointer.SPLITTER_IMPL, candidate);
        s.kill();
    }
}

/// 🔴 THIS WAS THE AUDIT'S PROOF THAT THE EXPLOIT WORKED. It is kept as the
///      regression test that it does not, which is why the assertions are
///      inverted rather than the file deleted: the exploit is the only evidence
///      that the guard is reachable, and a repair whose proof was thrown away is
///      a repair nobody can re-check.
///
///      A-1: create a candidate, queue it, and selfdestruct it ALL INSIDE THE
///      QUEUEING TRANSACTION. EIP-6780 deletes it at that transaction's end.
///      `queuePointer` saw code and passed; twelve hours later `executePointer`
///      installed an address with no code, because the guard had been removed
///      from execute on the argument that it could not fire.
///
///      Restoring `_assertCandidate(kind, value)` in `executePointer` closes it.
///      Revert this line in the Portal and both tests below go green again,
///      which is the mutation that proves they are not decoration.
contract ZZAuditPointersPoC is Test {
    ArgusV4HookedPortal internal portal;
    SafeBatch internal adminSafe;
    address internal stub;
    address internal constant PM = address(0xA11CE);
    address internal constant POSM = address(0xB0DE);
    address internal constant TREASURY = address(0x7EA5);

    address internal poc1Candidate;
    address internal poc1bCandidate;

    function setUp() public {
        stub = address(new CtorStub2(PM));
        adminSafe = new SafeBatch();
        portal = new ArgusV4HookedPortal(
            IV4PoolManager(PM), IV4PositionManagerPad(POSM), IV4StateView(stub),
            stub, stub, stub, ArgusUnits.USDC, TREASURY, 1_000, 10_000, address(adminSafe)
        );
        // THE BATCH RUNS HERE, in setUp, because SELFDESTRUCT's account deletion
        // is applied at the END of the transaction - so the queueing transaction
        // and the observing transaction have to be different ones. A Safe
        // MultiSend is exactly one transaction.
        poc1Candidate = adminSafe.batchCreateQueueDestroy(portal);
        poc1bCandidate = adminSafe.batchCreateQueueDestroySplitter(portal);
    }

    /// A-1: the removed re-validation WAS reachable.
    function test_POC1_codelessLockerImplInstalledThroughAValidQueue() public {
        address candidate = poc1Candidate;
        assertEq(candidate.code.length, 0, "EIP-6780 did not delete the account");

        // The build's own guard would refuse this address today...
        vm.prank(address(adminSafe));
        vm.expectRevert(ArgusV4HookedPortal.InvalidConfig.selector);
        portal.queuePointer(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, candidate);

        // ...but the operation queued while it still had code is still live.
        bytes32 op = portal.pointerOp(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, candidate);
        uint64 eta = portal.pointerEta(op);
        assertGt(eta, 0, "the operation was not queued");

        // 🔴 AND EXECUTE NOW REFUSES IT TOO. This is the repair. The refusal
        // that exists at queue is the refusal that was missing at execute, and
        // it is the SAME function reached from both, so they cannot drift.
        address before = portal.lockerImpl();
        vm.warp(eta);
        vm.prank(address(adminSafe));
        vm.expectRevert(ArgusV4HookedPortal.InvalidConfig.selector);
        portal.executePointer(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, candidate);

        assertEq(portal.lockerImpl(), before, "the codeless candidate was installed anyway");
        assertGt(portal.lockerImpl().code.length, 0, "lockerImpl is codeless: F-5 is reachable");
    }

    /// A-2: the same route reached SPLITTER_IMPL, and is refused there too.
    ///
    /// 🔴 BOTH POINTERS, NOT ONE, because the guard is per-call rather than per
    /// pointer and a repair that covered only the pointer the PoC happened to
    /// name would leave the other open with no test to say so.
    function test_POC1b_sameRouteReachesSplitterImpl() public {
        Suicidal s = Suicidal(poc1bCandidate);
        assertEq(address(s).code.length, 0, "not deleted");
        bytes32 op = portal.pointerOp(ArgusV4HookedPortal.Pointer.SPLITTER_IMPL, address(s));
        address before = portal.splitterImpl();

        vm.warp(portal.pointerEta(op));
        vm.prank(address(adminSafe));
        vm.expectRevert(ArgusV4HookedPortal.InvalidConfig.selector);
        portal.executePointer(ArgusV4HookedPortal.Pointer.SPLITTER_IMPL, address(s));

        assertEq(portal.splitterImpl(), before, "the codeless candidate was installed anyway");
        assertGt(portal.splitterImpl().code.length, 0, "splitterImpl is codeless");
    }

    /// F-1: the ratchet reaches its ceiling in ONE transaction, no delay, irreversible.
    function test_POC2_thirtyDaysInOneCallNoDelay() public {
        uint256 t0 = block.timestamp;
        vm.prank(address(adminSafe));
        portal.raiseTimelockDelay(30 days);
        assertEq(portal.timelockDelay(), 30 days);
        assertEq(block.timestamp, t0, "time passed");

        address impl = address(new Suicidal());
        vm.prank(address(adminSafe));
        uint64 eta = portal.queuePointer(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, impl);
        assertEq(uint256(eta), t0 + 30 days, "remediation is not floored at 30 days");

        vm.prank(address(adminSafe));
        vm.expectRevert(ArgusV4HookedPortal.DelayNotRaised.selector);
        portal.raiseTimelockDelay(12 hours);
    }

    /// C-3a: a queued operation never expires.
    function test_POC3_queuedOpNeverExpires() public {
        address impl = address(new Suicidal());
        vm.prank(address(adminSafe));
        uint64 eta = portal.queuePointer(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, impl);
        vm.warp(eta + 730 days);
        vm.prank(address(adminSafe));
        portal.executePointer(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, impl);
        assertEq(portal.lockerImpl(), impl, "a two-year-old queue did not execute");
    }

    /// C-3b: the queue is not enumerable. A wrong guess reads zero, which is
    ///       indistinguishable from "nothing is queued".
    function test_POC4_queueIsNotEnumerable() public {
        address a = address(new Suicidal());
        vm.prank(address(adminSafe));
        portal.queuePointer(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, a);
        assertEq(portal.pointerEta(
            portal.pointerOp(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, address(0xdead))), 0);
        assertGt(portal.pointerEta(
            portal.pointerOp(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, a)), 0);
    }
}

/// A "hook" that is not the audited hook. Its constructor takes no arguments,
/// so `abi.encode(nine args)` is trailing data it ignores - which is what makes
/// arbitrary bytes installable.
contract NotAHook {
    address public immutable owner;
    constructor() { owner = tx.origin; }
    function drain(address to) external { payable(to).transfer(address(this).balance); }
}

contract ZZAuditHookBlobPoC is Test {
    ArgusV4HookedPortal internal portal;
    address internal stub;
    address internal constant PM = address(0xA11CE);
    address internal constant POSM = address(0xB0DE);
    address internal constant TREASURY = address(0x7EA5);
    address internal constant ADMIN = 0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB;

    function setUp() public {
        stub = address(new CtorStub2(PM));
        portal = new ArgusV4HookedPortal(
            IV4PoolManager(PM), IV4PositionManagerPad(POSM), IV4StateView(stub),
            stub, stub, stub, ArgusUnits.USDC, TREASURY, 1_000, 10_000, ADMIN
        );
    }

    function _install(bytes memory blob) internal returns (address store) {
        vm.prank(ADMIN);
        uint64 eta;
        (store, eta) = portal.queueHookCode(blob);
        vm.warp(eta);
        vm.prank(ADMIN);
        portal.executePointer(ArgusV4HookedPortal.Pointer.HOOK_STORE, store);
    }

    /// B-1: the two guards accept ARBITRARY bytes. Nothing checks what they are.
    function test_POC5_arbitraryBytesPassBothStoreGuards() public {
        bytes32 before_ = portal.hookInitCodeHash(address(0xBEEF), 100, 100);
        bytes memory blob = type(NotAHook).creationCode;
        address store = _install(blob);

        assertEq(store.code.length, blob.length + 1, "store does not hold the blob");
        assertEq(store.code[0], bytes1(0x00), "no STOP prefix");

        bytes32 after_ = portal.hookInitCodeHash(address(0xBEEF), 100, 100);
        assertTrue(before_ != after_, "the hook the Portal builds did not change");

        // EXACTLY the admin's bytes plus the nine arguments, rebuilt independently.
        bytes32 expected = keccak256(
            abi.encodePacked(blob, abi.encode(
                PM, address(portal), address(0xBEEF), TREASURY, ArgusUnits.USDC,
                portal.POOL_FEE(), portal.TICK_SPACING(), uint16(100), uint16(100)
            ))
        );
        assertEq(after_, expected, "the init code is not the admin's bytes plus the nine arguments");
    }

    /// B-3: the empty-blob refusal is ONE BYTE DEEP.
    function test_POC6_oneByteStopBlobIsAccepted() public {
        vm.prank(ADMIN);
        vm.expectRevert(ArgusV4HookedPortal.InvalidConfig.selector);
        portal.queueHookCode("");

        address store = _install(hex"00");
        assertEq(store.code.length, 2, "store is not two bytes");
        bytes32 h = portal.hookInitCodeHash(address(0xBEEF), 100, 100);
        assertGt(uint256(h), 0);
    }

    /// B-4: two stores holding IDENTICAL bytes are two addresses, so
    ///      PointerUnchanged never fires for the hook blob.
    function test_POC7_identicalBytesReinstallableForever() public {
        bytes memory blob = type(NotAHook).creationCode;
        address s1 = _install(blob);
        bytes32 h1 = portal.hookInitCodeHash(address(0xBEEF), 100, 100);
        address s2 = _install(blob);
        assertTrue(s1 != s2, "two submissions produced one store");
        assertEq(h1, portal.hookInitCodeHash(address(0xBEEF), 100, 100),
                 "identical bytes produced a different hook");
    }
}
