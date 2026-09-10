// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";
import {Vm} from "forge-std/Vm.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {ArgusV4HookedPortal} from "../src/ArgusV4HookedPortal.sol";
import {ArgusV4TaxHook} from "../src/ArgusV4TaxHook.sol";
import {IV4PoolManager, IV4PositionManagerPad, IV4StateView} from "../src/ArgusV4Portal.sol";
import {ArgusUnits} from "../src/libraries/ArgusUnits.sol";
import {ArgusErrors} from "../src/types/ArgusTypes.sol";

/*//////////////////////////////////////////////////////////////////////////

    THE PORTAL'S AUTHORITY SURFACE.

    `ArgusV4HookedPortal` has an {admin} now, and every audit of this line so
    far has quoted the frozen Portal's "no owner, no pause, no upgrade, no fee
    switch" about it. Three of those four still hold. This file is the evidence
    for the one that does not, and it is organised around the claim the header
    makes rather than around the functions:

      A  THE GATE          - five entry points, five refusals, one control.
      B  THE TIMELOCK      - twelve hours, and the boundary is measured.
      C  THE RATCHET       - raisable, never lowerable, bounded above.
      D  THE CANDIDATE     - zero, codeless, and unchanged.
      E  THE BOUND         - a pointer cannot reach a launch that has returned.
      F  THE HOOK BLOB     - the one pointer whose proof genuinely weakens.

    NO RPC AND NO FORK, deliberately, so it runs inside `make verify`. What
    that costs is stated where it is paid: E cannot perform a real launch, so
    it fabricates a launch RECORD in the real mapping and measures the real
    clone mechanism, and says so rather than implying it drove `launch()`.

//////////////////////////////////////////////////////////////////////////*/

/// @dev The two calls the Portal's constructor makes, on one stub. Copied in
///      shape from `PortalHookStoreGuards.GuardStub` rather than imported, so
///      neither file can silently change the other's fixture.
contract CtorStub {
    address public poolManager;

    constructor(address pm) {
        poolManager = pm;
    }

    function quoteAsset() external pure returns (address) {
        return ArgusUnits.USDC;
    }
}

/// @notice A contract whose only property is having code, for the `code.length`
///         check every candidate faces.
contract HasCode {
    uint256 private constant KEEP = 1;

    function alive() external pure returns (uint256) {
        return KEEP;
    }
}

contract PortalSettablePointersTest is Test {
    ArgusV4HookedPortal internal portal;

    address internal constant PM = address(0xA11CE);
    address internal constant POSM = address(0xB0DE);
    address internal constant TREASURY = address(0x7EA5);

    /// @dev The client's Safe, as the deploy script pins it. Used as the fixture
    ///      admin everywhere so a grep for this address finds the tests as well
    ///      as the deploy.
    address internal constant ADMIN = 0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB;

    address internal stranger = address(0xBAD);

    /// @dev Everything the Portal is constructed with points here, exactly as in
    ///      `PortalHookStoreGuards`.
    address internal stub;

    /// @dev The delay a Portal is deployed with, and therefore the LOWEST it
    ///      can ever be: `raiseTimelockDelay` is one-way. Named for what it is
    ///      rather than for its magnitude, because it was `INITIAL_DELAY` until
    ///      the magnitude changed and a constant named after a number is a
    ///      comment that cannot be compiled.
    uint32 internal constant INITIAL_DELAY = 4 hours;

    ArgusV4HookedPortal.Pointer internal constant LOCKER = ArgusV4HookedPortal.Pointer.LOCKER_IMPL;
    ArgusV4HookedPortal.Pointer internal constant SPLITTER = ArgusV4HookedPortal.Pointer.SPLITTER_IMPL;
    ArgusV4HookedPortal.Pointer internal constant HOOK_STORE = ArgusV4HookedPortal.Pointer.HOOK_STORE;

    function setUp() public {
        stub = address(new CtorStub(PM));
        portal = new ArgusV4HookedPortal(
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
            ADMIN
        );
        vm.label(address(portal), "ArgusV4HookedPortal");
        vm.label(ADMIN, "AdminSafe");
    }

    function _newImpl() internal returns (address) {
        return address(new HasCode());
    }

    /// @dev Queue, wait, execute. The happy path, used as scaffolding by tests
    ///      that are about something else.
    function _install(ArgusV4HookedPortal.Pointer kind, address value) internal {
        vm.prank(ADMIN);
        uint64 eta = portal.queuePointer(kind, value);
        vm.warp(eta);
        vm.prank(ADMIN);
        portal.executePointer(kind, value);
    }

    /*//////////////////////////////////////////////////////////////
        A - THE GATE
    //////////////////////////////////////////////////////////////*/

    /// @notice The admin is the constructor's, and it is not the treasury.
    ///
    /// @dev THE SECOND HALF IS THE POINT. `POINTER_SETTABLE_SET.md` §8 records
    ///      that an earlier round's size variants used `admin = treasury_` as a
    ///      shortcut, "which conflates the admin key with the money destination -
    ///      precisely the confusion §3 exists to prevent". The two are separate
    ///      constructor arguments here and this asserts they landed separately.
    function test_A0_theAdminIsTheEleventhArgumentAndIsNotTheTreasury() public view {
        assertEq(portal.admin(), ADMIN, "admin is not the eleventh constructor argument");
        assertTrue(portal.admin() != portal.treasury(), "admin and treasury are the same address");
        assertEq(portal.timelockDelay(), INITIAL_DELAY, "the deployed delay is not the initial delay");
    }

    /// @notice All five admin entry points refuse a stranger, BY NAME.
    ///
    /// @dev EACH BY SELECTOR, not by a bare `expectRevert`. A bare one passes on
    ///      any revert, and four of these five have an earlier refusal they could
    ///      hit instead - `PointerUnchanged`, `InvalidConfig`, `NotQueued`,
    ///      `DelayNotRaised` - so a gate that had been deleted would still look
    ///      green. The arguments below are all otherwise VALID for that reason:
    ///      the only thing wrong with any of these five calls is who is making
    ///      it.
    function test_A1_everyAdminEntryPointRefusesAStranger() public {
        address candidate = _newImpl();

        // A live queue, so `cancelPointer` and `executePointer` have something
        // real to refuse a stranger for.
        vm.prank(ADMIN);
        uint64 eta = portal.queuePointer(LOCKER, candidate);
        vm.warp(eta);

        vm.prank(stranger);
        vm.expectRevert(ArgusV4HookedPortal.NotAdmin.selector);
        portal.queuePointer(SPLITTER, candidate);

        vm.prank(stranger);
        vm.expectRevert(ArgusV4HookedPortal.NotAdmin.selector);
        portal.queueHookCode(type(ArgusV4TaxHook).creationCode);

        vm.prank(stranger);
        vm.expectRevert(ArgusV4HookedPortal.NotAdmin.selector);
        portal.cancelPointer(LOCKER, candidate);

        vm.prank(stranger);
        vm.expectRevert(ArgusV4HookedPortal.NotAdmin.selector);
        portal.executePointer(LOCKER, candidate);

        vm.prank(stranger);
        vm.expectRevert(ArgusV4HookedPortal.NotAdmin.selector);
        portal.raiseTimelockDelay(13 hours);
    }

    /// @notice 🔴 THE CONTROL FOR A1. Every one of those five calls SUCCEEDS from
    ///         the admin, with the same arguments.
    ///
    /// @dev Without this, A1 is five calls that revert for reasons nobody
    ///      established, and the `expectRevert`-by-selector above is the only
    ///      thing standing between it and a test that would pass against a
    ///      Portal where all five functions had been deleted.
    function test_A1_control_theSameFiveCallsSucceedFromTheAdmin() public {
        address candidate = _newImpl();

        vm.prank(ADMIN);
        uint64 eta = portal.queuePointer(LOCKER, candidate);
        assertEq(eta, uint64(block.timestamp + INITIAL_DELAY), "eta is not now plus the initial delay");

        vm.prank(ADMIN);
        portal.queueHookCode(type(ArgusV4TaxHook).creationCode);

        vm.prank(ADMIN);
        portal.raiseTimelockDelay(13 hours);

        vm.prank(ADMIN);
        portal.cancelPointer(LOCKER, candidate);
        assertEq(portal.pointerEta(portal.pointerOp(LOCKER, candidate)), 0, "cancel did not clear the queue");

        vm.prank(ADMIN);
        eta = portal.queuePointer(LOCKER, candidate);
        vm.warp(eta);
        vm.prank(ADMIN);
        portal.executePointer(LOCKER, candidate);
        assertEq(portal.lockerImpl(), candidate, "execute did not install");
    }

    /// @notice The op key the mapping is under is the one the contract publishes.
    /// @dev {pointerOp} exists so a watcher does not rebuild the preimage off
    ///      chain, read zero and conclude nothing is queued. This asserts the
    ///      published key is the one {queuePointer} actually writes.
    function test_A2_pointerOpIsTheKeyTheQueueIsWrittenUnder() public {
        address candidate = _newImpl();
        vm.prank(ADMIN);
        uint64 eta = portal.queuePointer(LOCKER, candidate);

        assertEq(portal.pointerEta(portal.pointerOp(LOCKER, candidate)), eta, "pointerOp is not the key");
        assertEq(
            portal.pointerOp(LOCKER, candidate),
            keccak256(abi.encode(LOCKER, candidate)),
            "pointerOp is not keccak(abi.encode(kind, value))"
        );
        // CONTROL: a DIFFERENT kind is a different key, so the queue cannot be
        // read across pointers. One entry, one pointer.
        assertEq(portal.pointerEta(portal.pointerOp(SPLITTER, candidate)), 0, "the two kinds share a key");
    }

    /*//////////////////////////////////////////////////////////////
        B - THE TIMELOCK
    //////////////////////////////////////////////////////////////*/

    /// @notice One second before the eta it is refused; AT the eta it lands.
    ///
    /// @dev THE BOUNDARY, NOT A ROUND NUMBER. A test that warps twelve hours and
    ///      one day forward passes against a delay of anything at all. These two
    ///      calls are one second apart, so the assertion is about the delay
    ///      rather than about the warp.
    ///
    ///      THE ERROR CARRIES THE ETA, and it is checked, because a caller who
    ///      learns only "too early" has to guess how long.
    function test_B1_executeIsRefusedOneSecondBeforeTheEtaAndAcceptedAtIt() public {
        address candidate = _newImpl();
        vm.prank(ADMIN);
        uint64 eta = portal.queuePointer(LOCKER, candidate);

        vm.warp(eta - 1);
        vm.prank(ADMIN);
        vm.expectRevert(abi.encodeWithSelector(ArgusV4HookedPortal.TimelockNotElapsed.selector, eta));
        portal.executePointer(LOCKER, candidate);
        assertEq(portal.lockerImpl(), stub, "the pointer moved on a refused execute");

        vm.warp(eta);
        vm.prank(ADMIN);
        portal.executePointer(LOCKER, candidate);
        assertEq(portal.lockerImpl(), candidate, "the pointer did not move at the eta");
    }

    /// @notice Executing something that was never queued is refused.
    function test_B2_executeWithoutAQueueIsRefused() public {
        address candidate = _newImpl();
        vm.warp(block.timestamp + 30 days);
        vm.prank(ADMIN);
        vm.expectRevert(ArgusV4HookedPortal.NotQueued.selector);
        portal.executePointer(LOCKER, candidate);
    }

    /// @notice A change is ONE-SHOT: the second execute finds nothing.
    /// @dev The entry is deleted before the write, so a replay cannot re-emit
    ///      {PointerChanged} over a value that did not move.
    function test_B3_executeIsOneShot() public {
        address candidate = _newImpl();
        _install(LOCKER, candidate);

        vm.prank(ADMIN);
        vm.expectRevert(ArgusV4HookedPortal.NotQueued.selector);
        portal.executePointer(LOCKER, candidate);
    }

    /// @notice Cancel removes the entry, and the delay cannot be walked around by
    ///         re-queueing.
    /// @dev THE SECOND HALF IS THE ONE THAT MATTERS. A cancel-then-requeue that
    ///      preserved the old `eta` would let an admin bank a delay and spend it
    ///      later; this asserts the new `eta` is a fresh twelve hours from the
    ///      re-queue rather than the old one.
    function test_B4_cancelClearsTheQueueAndARequeueRestartsTheClock() public {
        address candidate = _newImpl();
        vm.prank(ADMIN);
        uint64 first = portal.queuePointer(LOCKER, candidate);

        vm.warp(first - 1);
        vm.prank(ADMIN);
        portal.cancelPointer(LOCKER, candidate);

        vm.prank(ADMIN);
        vm.expectRevert(ArgusV4HookedPortal.NotQueued.selector);
        portal.executePointer(LOCKER, candidate);

        vm.prank(ADMIN);
        uint64 second = portal.queuePointer(LOCKER, candidate);
        assertEq(second, uint64(block.timestamp + INITIAL_DELAY), "the re-queue did not restart the clock");
        assertGt(second, first, "the re-queue kept the old eta");

        // CONTROL: cancelling something not queued is itself refused, so the
        // cancel above cleared a real entry rather than being a no-op.
        vm.prank(ADMIN);
        vm.expectRevert(ArgusV4HookedPortal.NotQueued.selector);
        portal.cancelPointer(SPLITTER, candidate);
    }

    /// @notice Two changes to the SAME pointer can be in flight at once, and
    ///         each is cancelled by naming its own value.
    /// @dev The mapping-not-a-slot decision, measured. A pending-slot design
    ///      silently overwrites the first queue, which is a queue that forgets
    ///      what it advertised.
    function test_B5_twoQueuesOnOnePointerAreIndependent() public {
        address a = _newImpl();
        address b = _newImpl();

        vm.prank(ADMIN);
        uint64 etaA = portal.queuePointer(LOCKER, a);
        vm.warp(block.timestamp + 1 hours);
        vm.prank(ADMIN);
        uint64 etaB = portal.queuePointer(LOCKER, b);

        assertGt(etaB, etaA, "the second queue did not get its own eta");

        vm.prank(ADMIN);
        portal.cancelPointer(LOCKER, a);
        assertEq(portal.pointerEta(portal.pointerOp(LOCKER, a)), 0, "A was not cancelled");
        assertEq(portal.pointerEta(portal.pointerOp(LOCKER, b)), etaB, "cancelling A disturbed B");

        vm.warp(etaB);
        vm.prank(ADMIN);
        portal.executePointer(LOCKER, b);
        assertEq(portal.lockerImpl(), b, "B did not land");
    }

    /*//////////////////////////////////////////////////////////////
        C - THE RATCHET
    //////////////////////////////////////////////////////////////*/

    /// @notice The delay cannot be lowered, and cannot be set to itself.
    ///
    /// @dev EQUAL IS REFUSED TOO. A no-op write that emitted
    ///      {TimelockDelayRaised} would tell every watcher something happened
    ///      when nothing did, and this contract's whole admin story is that the
    ///      log is what people read.
    function test_C1_theDelayCannotBeLoweredOrRestated() public {
        vm.prank(ADMIN);
        vm.expectRevert(ArgusV4HookedPortal.DelayNotRaised.selector);
        portal.raiseTimelockDelay(1 hours);

        vm.prank(ADMIN);
        vm.expectRevert(ArgusV4HookedPortal.DelayNotRaised.selector);
        portal.raiseTimelockDelay(INITIAL_DELAY);

        vm.prank(ADMIN);
        vm.expectRevert(ArgusV4HookedPortal.DelayNotRaised.selector);
        portal.raiseTimelockDelay(0);

        assertEq(portal.timelockDelay(), INITIAL_DELAY, "the delay moved on a refused raise");
    }

    /// @notice 🔴 IT IS A RATCHET, NOT A SETTER: after a raise, the OLD value is
    ///         itself refused.
    ///
    /// @dev THE CONTROL AND THE PROPERTY IN ONE TEST. The raise must work (or C1
    ///      is passing against a function that refuses everything), and the value
    ///      that was legal one line earlier must now be illegal.
    function test_C2_aRaiseSticksAndTheOldValueBecomesIllegal() public {
        vm.prank(ADMIN);
        portal.raiseTimelockDelay(2 days);
        assertEq(portal.timelockDelay(), 2 days, "the raise did not land");

        vm.prank(ADMIN);
        vm.expectRevert(ArgusV4HookedPortal.DelayNotRaised.selector);
        portal.raiseTimelockDelay(INITIAL_DELAY);
        assertEq(portal.timelockDelay(), 2 days, "the ratchet went backwards");
    }

    /// @notice The ratchet is bounded above, so it cannot be used as a renounce.
    /// @dev An unbounded raise freezes all three pointers permanently, which is
    ///      the state a renounce would produce - and the renounce was argued and
    ///      withdrawn deliberately. The boundary is measured: the ceiling is
    ///      accepted and one second past it is not.
    function test_C3_theRatchetIsBoundedAtThirtyDays() public {
        // 🔴 READ INTO A LOCAL FIRST. An external call in an argument position is
        // evaluated BEFORE the call under test, so `portal.MAX_TIMELOCK_DELAY()`
        // written inline CONSUMES the `expectRevert` and the assertion fires on a
        // getter that succeeded. Measured, not anticipated: that is exactly how
        // this test failed first, and it is the same class
        // `ArgusV4HookedSurface.test_W4` records against `positionManager()`.
        uint32 ceiling = portal.MAX_TIMELOCK_DELAY();

        vm.prank(ADMIN);
        vm.expectRevert(ArgusV4HookedPortal.DelayAboveCeiling.selector);
        portal.raiseTimelockDelay(ceiling + 1);

        vm.prank(ADMIN);
        portal.raiseTimelockDelay(ceiling);
        assertEq(portal.timelockDelay(), 30 days, "the ceiling itself was refused");
        assertEq(ceiling, 30 days, "the published ceiling is not thirty days");
    }

    /// @notice A raise binds FUTURE queues and does not move one in flight.
    ///
    /// @dev BOTH HALVES ARE THE MEASUREMENT. The in-flight `eta` is published in
    ///      {PointerQueued}, so moving it would make that log a lie; and the new
    ///      delay has to be consumed by the next queue, or `raiseTimelockDelay`
    ///      is a getter that writes a slot nothing reads.
    function test_C4_aRaiseDoesNotMoveAnInFlightEtaAndDoesBindTheNextQueue() public {
        address a = _newImpl();
        address b = _newImpl();

        vm.prank(ADMIN);
        uint64 etaA = portal.queuePointer(LOCKER, a);

        vm.prank(ADMIN);
        portal.raiseTimelockDelay(2 days);

        assertEq(portal.pointerEta(portal.pointerOp(LOCKER, a)), etaA, "the raise moved an in-flight eta");

        vm.prank(ADMIN);
        uint64 etaB = portal.queuePointer(SPLITTER, b);
        assertEq(etaB, uint64(block.timestamp + 2 days), "the next queue did not use the raised delay");

        // AND THE IN-FLIGHT ONE STILL LANDS ON ITS OWN SCHEDULE. Nothing here can
        // make a queued change land SOONER, which is the direction that matters.
        vm.warp(etaA);
        vm.prank(ADMIN);
        portal.executePointer(LOCKER, a);
        assertEq(portal.lockerImpl(), a, "the in-flight change did not land at its published eta");
    }

    /*//////////////////////////////////////////////////////////////
        D - THE CANDIDATE
    //////////////////////////////////////////////////////////////*/

    /// @notice The zero address is refused, for both settable pointers.
    function test_D1_theZeroAddressIsRefused() public {
        vm.prank(ADMIN);
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        portal.queuePointer(LOCKER, address(0));

        vm.prank(ADMIN);
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        portal.queuePointer(SPLITTER, address(0));
    }

    /// @notice 🔴 F-5 AT THE SETTER. A codeless implementation is refused.
    ///
    /// @dev THE MEASURED REASON, from the constructor's own block: a clone of a
    ///      codeless implementation INITIALIZES SUCCESSFULLY and does nothing.
    ///      A Portal with a codeless `lockerImpl` was measured to launch GREEN
    ///      with the entire locked supply permanently unreachable. `extcodesize`
    ///      on the CLONE cannot see it - an EIP-1167 proxy carries 45 bytes of
    ///      its own whatever it points at.
    ///
    ///      CONTROL: the same address with one byte of code is accepted. So the
    ///      refusal is about the code and not about the address.
    function test_D2_aCodelessImplementationIsRefused() public {
        address empty = address(0xE377);
        assertEq(empty.code.length, 0, "FIXTURE: the address already has code");

        vm.prank(ADMIN);
        vm.expectRevert(ArgusV4HookedPortal.InvalidConfig.selector);
        portal.queuePointer(LOCKER, empty);

        vm.etch(empty, hex"00");
        vm.prank(ADMIN);
        portal.queuePointer(LOCKER, empty);
        assertGt(
            portal.pointerEta(portal.pointerOp(LOCKER, empty)), 0, "CONTROL: code did not make it queueable"
        );
    }

    /// @notice Queueing the value a pointer already holds is refused.
    /// @dev A no-op that emitted {PointerChanged} would tell a watcher a pointer
    ///      moved when it did not.
    function test_D3_queueingTheCurrentValueIsRefused() public {
        // Read into locals first - see the note in C3 on why an inline getter
        // consumes the `expectRevert`.
        address currentLocker = portal.lockerImpl();
        address currentSplitter = portal.splitterImpl();

        vm.prank(ADMIN);
        vm.expectRevert(ArgusV4HookedPortal.PointerUnchanged.selector);
        portal.queuePointer(LOCKER, currentLocker);

        vm.prank(ADMIN);
        vm.expectRevert(ArgusV4HookedPortal.PointerUnchanged.selector);
        portal.queuePointer(SPLITTER, currentSplitter);

        // AND AFTER A CHANGE THE REFUSAL FOLLOWS THE POINTER. The old value
        // becomes queueable again and the new one becomes refused, which is what
        // says the check reads live state rather than a constructor argument.
        address candidate = _newImpl();
        _install(LOCKER, candidate);

        vm.prank(ADMIN);
        vm.expectRevert(ArgusV4HookedPortal.PointerUnchanged.selector);
        portal.queuePointer(LOCKER, candidate);

        vm.prank(ADMIN);
        portal.queuePointer(LOCKER, stub);
    }

    /// @notice The two settable pointers are independent: moving one leaves the
    ///         other, and every other constructor value, exactly where it was.
    ///
    /// @dev THE EXCLUSION LIST, ASSERTED RATHER THAN DESCRIBED. `tokenImpl`,
    ///      `treasury`, `treasuryBps`, `devBuyMaxBps`, `quoteAsset`,
    ///      `poolManager`, `positionManager`, `stateView` and `admin` are all
    ///      read back after all three pointers have moved. Nothing on the
    ///      inclusion list is allowed to drag one of them with it.
    function test_D4_movingThePointersMovesNothingElse() public {
        address tokenImplBefore = portal.tokenImpl();
        address treasuryBefore = portal.treasury();
        uint16 bpsBefore = portal.treasuryBps();
        uint16 devBefore = portal.devBuyMaxBps();
        address quoteBefore = portal.quoteAsset();
        address adminBefore = portal.admin();

        _install(LOCKER, _newImpl());
        address newSplitter = _newImpl();
        _install(SPLITTER, newSplitter);
        _installNewHookBlob(hex"600160005260206000f3");

        assertEq(portal.tokenImpl(), tokenImplBefore, "tokenImpl moved");
        assertEq(portal.treasury(), treasuryBefore, "treasury moved");
        assertEq(portal.treasuryBps(), bpsBefore, "treasuryBps moved");
        assertEq(portal.devBuyMaxBps(), devBefore, "devBuyMaxBps moved");
        assertEq(portal.quoteAsset(), quoteBefore, "quoteAsset moved");
        assertEq(portal.admin(), adminBefore, "admin moved");
        assertEq(address(portal.poolManager()), PM, "poolManager moved");
        assertEq(address(portal.positionManager()), POSM, "positionManager moved");
        assertEq(address(portal.stateView()), stub, "stateView moved");
        assertEq(portal.splitterImpl(), newSplitter, "CONTROL: the splitter did not actually move");
    }

    /*//////////////////////////////////////////////////////////////
        E - THE BOUND

        🔴 WHAT THIS SECTION CAN AND CANNOT DO, STATED FIRST. It runs without a
        fork, so it cannot perform a real launch: a hooked launch needs the live
        v4 PoolManager. What it CAN do is measure the two mechanisms the bound
        actually rests on, against real state:

          E1  a launch RECORD, written into the real `launches` mapping at the
              real slots, is byte-identical across every admin operation;
          E2  an EIP-1167 clone carries its implementation address in its own
              runtime, so moving the Portal's pointer cannot move it.

        The third leg - that no launched contract ever calls back into the
        Portal - is a property of four other contracts and is measured in
        `POINTER_SETTABLE_SET.md` §4.2 with a positive control that fires. It is
        cited rather than re-derived weakly here.
    //////////////////////////////////////////////////////////////*/

    /// @dev `launches` is slot 0, so one record starts at
    ///      `keccak256(abi.encode(token, 0))` and occupies six slots. The layout
    ///      is Solidity's, packing from the LSB:
    ///
    ///        p+0  creator (20) | tickStart (3) | tokenIsToken0 (1)
    ///        p+1  locker
    ///        p+2  hook
    ///        p+3  splitter (20) | buyTaxBps (2) | sellTaxBps (2)
    ///        p+4  positionId
    ///        p+5  tickBond (3)
    ///
    ///      🔴 THE SETTABLE POINTERS ARE APPENDED AT SLOTS 2 ONWARD AND THIS
    ///      DERIVATION IS WHY THAT MATTERED. `launches` keeps slot 0, so this
    ///      arithmetic is the same arithmetic it was before the change, and
    ///      anything reading a record out of storage - a fork test's `vm.load`,
    ///      an indexer - is undisturbed.
    function _launchBase(address token) internal pure returns (uint256) {
        return uint256(keccak256(abi.encode(token, uint256(0))));
    }

    address internal constant FAKE_TOKEN = address(0x70CE);
    address internal constant FAKE_CREATOR = address(0xC12EA);
    address internal constant FAKE_LOCKER = address(0x10C4E2);
    address internal constant FAKE_HOOK = address(0x400);
    address internal constant FAKE_SPLITTER = address(0x5911);

    /// @dev Write a launch record into the real mapping at the real slots. Every
    ///      field is non-zero and distinct, so a corrupted read shows up as a
    ///      wrong value rather than as a zero that could be anything.
    function _fabricateLaunch() internal {
        uint256 p = _launchBase(FAKE_TOKEN);
        vm.store(
            address(portal),
            bytes32(p + 0),
            bytes32(
                uint256(uint160(FAKE_CREATOR)) | (uint256(uint24(int24(-4200))) << 160) | (uint256(1) << 184)
            )
        );
        vm.store(address(portal), bytes32(p + 1), bytes32(uint256(uint160(FAKE_LOCKER))));
        vm.store(address(portal), bytes32(p + 2), bytes32(uint256(uint160(FAKE_HOOK))));
        vm.store(
            address(portal),
            bytes32(p + 3),
            bytes32(uint256(uint160(FAKE_SPLITTER)) | (uint256(500) << 160) | (uint256(700) << 176))
        );
        vm.store(address(portal), bytes32(p + 4), bytes32(uint256(777)));
        vm.store(address(portal), bytes32(p + 5), bytes32(uint256(uint24(int24(1234)))));
    }

    /// @dev All ten words of the getter, encoded, so one `assertEq` covers the
    ///      whole record and a failure names the record rather than a field.
    function _readLaunch() internal view returns (bytes memory) {
        (
            address creator,
            int24 tickStart,
            bool tokenIsToken0,
            address locker,
            address hook,
            address splitter,
            uint16 buyTaxBps,
            uint16 sellTaxBps,
            uint256 positionId,
            int24 tickBond
        ) = portal.launches(FAKE_TOKEN);
        return abi.encode(
            creator,
            tickStart,
            tokenIsToken0,
            locker,
            hook,
            splitter,
            buyTaxBps,
            sellTaxBps,
            positionId,
            tickBond
        );
    }

    /// @notice 🔴 THE CONTROL FOR E1, AND IT COMES FIRST. The fabricated record
    ///         is really in the mapping, the getter really reads it, and a
    ///         one-slot change really shows up.
    ///
    /// @dev Without this, E1 compares two reads of a record that might be all
    ///      zeroes, which is trivially unchanged by anything. It also pins the
    ///      slot arithmetic above: if the layout were wrong, `creator` would not
    ///      come back as `FAKE_CREATOR`.
    function test_E0_control_theFabricatedRecordIsLiveAndReadable() public {
        _fabricateLaunch();

        (address creator, int24 tickStart, bool tokenIsToken0, address locker,,,,, uint256 positionId,) =
            portal.launches(FAKE_TOKEN);
        assertEq(creator, FAKE_CREATOR, "CONTROL: the slot arithmetic is wrong - creator");
        assertEq(tickStart, int24(-4200), "CONTROL: the slot arithmetic is wrong - tickStart");
        assertTrue(tokenIsToken0, "CONTROL: the slot arithmetic is wrong - tokenIsToken0");
        assertEq(locker, FAKE_LOCKER, "CONTROL: the slot arithmetic is wrong - locker");
        assertEq(positionId, 777, "CONTROL: the slot arithmetic is wrong - positionId");

        bytes memory before = _readLaunch();
        vm.store(
            address(portal), bytes32(_launchBase(FAKE_TOKEN) + 1), bytes32(uint256(uint160(address(0xDEAD))))
        );
        assertTrue(
            keccak256(before) != keccak256(_readLaunch()),
            "CONTROL: the reader cannot see a change to the record it is watching"
        );
    }

    /// @notice A LAUNCH THAT HAS ALREADY BEEN RECORDED IS UNTOUCHED BY EVERY
    ///         ADMIN OPERATION ON THIS CONTRACT.
    ///
    /// @dev All ten words, across all three pointers moving, a ratchet raise, a
    ///      queue and a cancel. This is the on-contract half of the header's
    ///      bound: whatever an admin does here, the record a launch left behind
    ///      does not move.
    ///
    ///      WHAT IT DOES NOT SHOW is that the CONTRACTS the record names are
    ///      unaffected - that is E2 (the clone's frozen implementation) and
    ///      §4.2's leg 2 (nothing calls back into the Portal).
    function test_E1_aRecordedLaunchSurvivesEveryAdminOperation() public {
        _fabricateLaunch();
        bytes memory before = _readLaunch();

        _install(LOCKER, _newImpl());
        _install(SPLITTER, _newImpl());
        _installNewHookBlob(hex"600160005260206000f3");

        vm.prank(ADMIN);
        portal.raiseTimelockDelay(2 days);

        address pending = _newImpl();
        vm.prank(ADMIN);
        portal.queuePointer(LOCKER, pending);
        vm.prank(ADMIN);
        portal.cancelPointer(LOCKER, pending);

        assertEq(
            keccak256(_readLaunch()), keccak256(before), "a recorded launch changed under an admin operation"
        );
    }

    /// @notice AN EXISTING CLONE CARRIES ITS IMPLEMENTATION IN ITS OWN RUNTIME,
    ///         SO MOVING THE POINTER CANNOT MOVE IT.
    ///
    /// @dev THE MECHANISM, MEASURED. `Clones.clone` writes the implementation
    ///      address INTO the 45 bytes it deploys - bytes 10..29 of
    ///      `3d602d80600a3d3981f3363d3d373d3d3d363d73<impl>5af43d82803e903d91602b57fd5bf3`.
    ///      A clone does not consult anything at call time to find its
    ///      implementation, so there is no value on this Portal that could
    ///      redirect one.
    ///
    ///      ⚠️ WHAT THIS IS NOT. The clone below is made by this test, not by a
    ///      launch: a hooked launch needs the live v4 PoolManager and this file
    ///      does not fork. The Portal's own use is one line,
    ///      `_deployParts`'s `b.locker = Clones.clone(lockerImpl);`, and it is
    ///      the same library call over the same pointer. This measures the
    ///      mechanism the bound rests on; it does not claim to have driven
    ///      `launch()`.
    ///
    ///      THE POSITIVE CONTROL IS THE SECOND CLONE: made AFTER the pointer
    ///      moved, it names the NEW implementation. So "the first one did not
    ///      move" is a fact about clones rather than about a comparison that
    ///      could not have detected a difference.
    function test_E2_anExistingCloneKeepsItsImplementationAcrossAPointerChange() public {
        address implA = portal.lockerImpl();
        address cloneBefore = Clones.clone(implA);
        bytes memory runtimeBefore = cloneBefore.code;
        assertEq(runtimeBefore.length, 45, "FIXTURE: that is not an EIP-1167 clone");
        assertEq(
            _implOf(cloneBefore),
            implA,
            "FIXTURE: the clone does not name the implementation it was made from"
        );

        address implB = _newImpl();
        _install(LOCKER, implB);
        assertEq(portal.lockerImpl(), implB, "the pointer did not move");

        assertEq(
            keccak256(cloneBefore.code),
            keccak256(runtimeBefore),
            "an existing clone's runtime changed when the Portal's pointer moved"
        );
        assertEq(_implOf(cloneBefore), implA, "an existing clone was redirected by the Portal's pointer");

        // CONTROL: a clone made AFTER the change names the new implementation.
        assertEq(
            _implOf(Clones.clone(portal.lockerImpl())),
            implB,
            "CONTROL: a new clone did not follow the pointer"
        );
    }

    /// @dev The 20 bytes an EIP-1167 proxy carries at offset 10.
    function _implOf(address clone) internal view returns (address impl) {
        bytes memory rt = clone.code;
        uint256 acc;
        for (uint256 i; i < 20; ++i) {
            acc = (acc << 8) | uint8(rt[10 + i]);
        }
        // forge-lint: disable-next-line(unsafe-typecast)
        impl = address(uint160(acc));
    }

    /// @notice THE PORTAL'S OWN ADDRESS DOES NOT MOVE, WHICH IS WHAT THE ONE LIVE
    ///         PRIVILEGE IS KEYED ON.
    ///
    /// @dev `ArgusV4TaxHook.sol:898` - `if (sender != portal && sender != splitter)` -
    ///      is the opening-tax exemption and the only privilege on a launched
    ///      contract that is still live after `launch` returns. It compares
    ///      against an `immutable` on the HOOK holding THIS Portal's address, and
    ///      a settable pointer is an alternative to deploying a new Portal
    ///      precisely so that address does not change. It expires after
    ///      `SNIPE_WINDOW = 3` seconds in any case.
    ///
    ///      ⚠️ THE HOOK SIDE OF IT IS NOT MEASURED HERE. That `portal` has no
    ///      setter on `ArgusV4TaxHook` is held by
    ///      `test/fork/ArgusV4HookedSurface.test_W2`, which walks the compiled
    ///      ABI of all three per-launch contracts and asserts no `set`/`update`/
    ///      `reduce`/`renounce` entry point exists, with a control that finds one
    ///      where one exists. Cited rather than duplicated.
    function test_E3_thePortalAddressIsUnchangedAcrossEveryPointerChange() public {
        address before = address(portal);
        _install(LOCKER, _newImpl());
        _install(SPLITTER, _newImpl());
        _installNewHookBlob(hex"600160005260206000f3");
        assertEq(address(portal), before, "the Portal moved");
    }

    /// @notice THE FORWARD EFFECT, WHICH IS THE POSITIVE CONTROL FOR THE WHOLE OF
    ///         E: moving `splitterImpl` MOVES every future prediction.
    ///
    /// @dev If this were unchanged, E1 to E3 would be measuring a pointer that
    ///      does nothing. It is also the mining consequence stated as a
    ///      measurement: `predictSplitter` feeds `hookInitCodeHash`, which feeds
    ///      every mined hook salt, so a `splitterImpl` change invalidates every
    ///      salt mined before it. That is a re-mine, not a loss - the mine is
    ///      8ms of keccak - and the front end reads both values off the Portal
    ///      rather than reconstructing them.
    function test_E4_movingSplitterImplMovesEveryFuturePredictionAndSalt() public {
        address creator = address(0xC0FFEE);
        bytes32 salt = bytes32(uint256(1));

        address splitterBefore = portal.predictSplitter(creator, salt);
        bytes32 hashBefore = portal.hookInitCodeHash(splitterBefore, 500, 700);

        _install(SPLITTER, _newImpl());

        address splitterAfter = portal.predictSplitter(creator, salt);
        assertTrue(splitterBefore != splitterAfter, "the splitter prediction did not follow the pointer");
        assertTrue(
            hashBefore != portal.hookInitCodeHash(splitterAfter, 500, 700),
            "the hook init-code hash did not follow the splitter prediction"
        );
    }

    /*//////////////////////////////////////////////////////////////
        F - THE HOOK BLOB
    //////////////////////////////////////////////////////////////*/

    /// @dev Submit `code`, wait, install. Returns the store the Portal deployed.
    function _installNewHookBlob(bytes memory code) internal returns (address store) {
        vm.prank(ADMIN);
        uint64 eta;
        (store, eta) = portal.queueHookCode(code);
        vm.warp(eta);
        vm.prank(ADMIN);
        portal.executePointer(HOOK_STORE, store);
    }

    /// @notice 🔴 A HOOK STORE CANNOT BE NAMED, ONLY SUBMITTED.
    ///
    /// @dev THE ONE STRUCTURAL GUARANTEE THE BLOB STILL HAS. A store the admin
    ///      merely names is a blob nothing ever checked. Routing it exclusively
    ///      through {queueHookCode} - which DEPLOYS the store and runs both
    ///      deploy-time guards against the submitted bytes - is what keeps "the
    ///      store holds the bytes the admin submitted" true at runtime.
    ///
    ///      CONTROL: the same address IS reachable as a locker or splitter, so
    ///      the refusal is about the KIND and not about the address.
    function test_F1_aHookStoreCannotBeQueuedByAddress() public {
        address anyContract = _newImpl();

        vm.prank(ADMIN);
        vm.expectRevert(ArgusV4HookedPortal.HookCodeMustBeSubmitted.selector);
        portal.queuePointer(HOOK_STORE, anyContract);

        vm.prank(ADMIN);
        portal.queuePointer(LOCKER, anyContract);
    }

    /// @notice An empty blob is refused.
    /// @dev It passes both store guards - the store is a lone STOP byte and reads
    ///      back as nothing - and produces a Portal whose every future launch
    ///      CREATE2s nine encoded arguments with no program in front of them.
    function test_F2_anEmptyHookBlobIsRefused() public {
        vm.prank(ADMIN);
        vm.expectRevert(ArgusV4HookedPortal.InvalidConfig.selector);
        portal.queueHookCode(hex"");
    }

    /// @notice The submitted bytes end up in the store, and `hookInitCodeHash`
    ///         answers over THEM after the change.
    ///
    /// @dev THE ASSERTION IS AGAINST AN INDEPENDENTLY BUILT PREIMAGE, not against
    ///      the Portal's own arithmetic. `keccak256(code ++ abi.encode(the nine
    ///      arguments))` is rebuilt here from the submitted bytes, so a Portal
    ///      that agreed with itself while agreeing with nothing else fails -
    ///      which is the same move `PortalHookBlobIdentity.test_B` makes and the
    ///      only shape that can catch a wrong offset or a wrong length.
    ///
    ///      IT ALSO PROVES `hookCodeLength` FOLLOWED. The preimage's length is
    ///      the submitted code's, so a store installed with a stale length
    ///      produces a different hash.
    function test_F3_theSubmittedBlobIsWhatTheHookIsBuiltFromAfterTheChange() public {
        bytes memory code = hex"600160005260206000f3";
        address splitter = portal.splitterImpl();

        bytes32 before = portal.hookInitCodeHash(splitter, 500, 700);
        address store = _installNewHookBlob(code);

        assertEq(store.code.length, code.length + 1, "the store is not STOP ++ the submitted code");
        assertEq(store.code[0], bytes1(0x00), "the store is missing its STOP prefix");

        bytes32 want = keccak256(
            abi.encodePacked(
                code,
                abi.encode(
                    PM,
                    address(portal),
                    splitter,
                    TREASURY,
                    ArgusUnits.USDC,
                    uint24(10_000),
                    int24(200),
                    uint16(500),
                    uint16(700)
                )
            )
        );
        assertEq(
            portal.hookInitCodeHash(splitter, 500, 700),
            want,
            "the Portal is not building from the submitted blob"
        );
        assertTrue(before != want, "CONTROL: the blob change did not move the init-code hash at all");
    }

    /// @notice Every submission deploys its own store, so the same bytes queued
    ///         twice are two distinct operations.
    /// @dev `_deployHookStore` uses plain `CREATE` at the Portal's nonce, so the
    ///      address is fresh each time and can never collide with the store
    ///      currently installed. That is also why `PointerUnchanged` is
    ///      unreachable for this kind.
    function test_F4_eachSubmissionGetsItsOwnStore() public {
        bytes memory code = hex"600160005260206000f3";

        vm.prank(ADMIN);
        (address s1,) = portal.queueHookCode(code);
        vm.prank(ADMIN);
        (address s2,) = portal.queueHookCode(code);

        assertTrue(s1 != s2, "two submissions shared a store");
        assertEq(keccak256(s1.code), keccak256(s2.code), "the two stores do not hold the same bytes");
    }

    /// @notice The real hook's creation code round-trips through the runtime
    ///         path, byte for byte.
    ///
    /// @dev THE ONE SUBMISSION THAT MATTERS. `type(ArgusV4TaxHook).creationCode`
    ///      is 6 kB and is what a real re-point would carry, so this is the case
    ///      where a length cast, a `PUSH2` bound or an EXTCODECOPY offset would
    ///      show up. The Portal is re-pointed at a store holding the SAME hook it
    ///      was constructed with, and `hookInitCodeHash` must answer exactly what
    ///      it answered before.
    ///
    ///      ⚠️ IT IS ALSO THE HONEST STATEMENT OF WHAT THE RUNTIME SETTER
    ///      PROVES. This passes because the bytes submitted happen to be the
    ///      audited hook - the contract cannot tell, and F3 installs ten bytes of
    ///      nonsense just as happily. What stands between the two is the twelve
    ///      hours and the hash in {HookCodeStored}.
    function test_F5_theRealHookCreationCodeSurvivesTheRuntimePath() public {
        bytes memory code = type(ArgusV4TaxHook).creationCode;
        address splitter = portal.splitterImpl();
        bytes32 before = portal.hookInitCodeHash(splitter, 500, 700);

        address store = _installNewHookBlob(code);

        assertEq(store.code.length, code.length + 1, "the store is not STOP ++ the hook's creation code");
        assertEq(
            portal.hookInitCodeHash(splitter, 500, 700),
            before,
            "re-pointing at the SAME hook moved the init-code hash"
        );
    }

    /// @notice {HookCodeStored} carries the hash a reviewer compares against.
    /// @dev For the other two pointers the delay makes a malicious change
    ///      VISIBLE; for this one the event's `codeHash` is the only thing that
    ///      makes it CHECKABLE, because there is no on-chain copy of the audited
    ///      hook to compare a submission against.
    function test_F6_theSubmissionEventCarriesTheHashAPinCanBeComparedAgainst() public {
        bytes memory code = type(ArgusV4TaxHook).creationCode;

        vm.recordLogs();
        vm.prank(ADMIN);
        (address store,) = portal.queueHookCode(code);

        // topic0 = HookCodeStored(address,uint256,bytes32); topic1 = store.
        bytes32 sig = keccak256("HookCodeStored(address,uint256,bytes32)");
        bool seen;
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] != sig) continue;
            seen = true;
            assertEq(address(uint160(uint256(logs[i].topics[1]))), store, "the event names a different store");
            (uint256 len, bytes32 hash) = abi.decode(logs[i].data, (uint256, bytes32));
            assertEq(len, code.length, "the event's length is not the submission's");
            assertEq(hash, keccak256(code), "the event's hash is not keccak256 of the submitted code");
        }
        assertTrue(seen, "no HookCodeStored was emitted");
    }
}
