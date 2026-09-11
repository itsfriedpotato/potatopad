// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test, Vm} from "forge-std/Test.sol";

import {ArgusV4Portal7, V4HookedLaunchParams7} from "../../src/ArgusV4Portal7.sol";
import {ArgusV4Portal6} from "../../src/ArgusV4Portal6.sol";
import {IV4PoolManager, IV4PositionManagerPad, IV4StateView, V4TokenMeta} from "../../src/ArgusV4Portal.sol";
import {IArgusQuoteRouteRegistry, QuoteRoute, QuoteVenue} from "../../src/interfaces/IArgusQuoteRoutes.sol";

// #6's doubles, imported so the two suites construct their Portals alike.
import {
    MockQuote, ImplStub, PointedStateView, AnsweringPoolManager6
} from "./ArgusV4Portal6Admission.t.sol";
import {P7MockRegistry} from "../utils/Portal7Mocks.sol";

/*//////////////////////////////////////////////////////////////////////////
    PORTAL #7, AGAINST STUBS

    A  #6's admission guarantees, ported: the instant allowlist, the
       non-revocable default, G1, the admin gate, the queued timelock raise,
       the hook-blob screen and bound. Each launch here stops at or before
       `_deployHook`, as in #6's suite.
    B  THE REGISTRY BINDING: the registry must convert into the default, and
       `splitterImpl` must name the same registry and default, and its
       converter the same USDC, PoolManager and StateView (review A, L-1),
       at construction and on every splitter candidate.
    P  THE PAYOUT READ: the default never calls the registry; any other quote
       reads it fail-closed and, when it converts, must be convertible before
       anything is deployed (review A, L-2); `expectConvert` refuses a
       surprise, and a value above 2 (review A, N-1).

    Where the payout reaches the TOKEN (the tracker paying USDC on an ARGUS
    pool) needs a real launch: `test/fork/Portal7Fork.t.sol`.
//////////////////////////////////////////////////////////////////////////*/

/// @dev A code-bearing `splitterImpl` stand-in that answers the three binding
///      getters Portal #7 reads.
contract Splitter7Stub {
    address public registry;
    address public defaultQuoteAsset;
    address public converter;

    constructor(address r, address d, address c) {
        registry = r;
        defaultQuoteAsset = d;
        converter = c;
    }
}

/// @dev The converter a `Splitter7Stub` names: the three immutables Portal #7
///      binds it to.
contract Converter7Stub {
    address public usdc;
    address public poolManager;
    address public stateView;

    constructor(address u, address p, address s) {
        usdc = u;
        poolManager = p;
        stateView = s;
    }
}

abstract contract Portal7Base is Test {
    ArgusV4Portal7 internal portal;
    AnsweringPoolManager6 internal pm;
    ImplStub internal tokenImpl;
    ImplStub internal lockerStub;
    Splitter7Stub internal splitterStub;
    Converter7Stub internal conv;
    P7MockRegistry internal reg;
    PointedStateView internal sv;
    MockQuote internal usdc;
    MockQuote internal other;

    address internal admin = address(0xADAA1);
    address internal creator = address(0xC2EA704);
    address internal stranger = address(0xBEEF);

    uint32 internal constant DELAY = 4 hours;
    bytes32 internal constant SALT = bytes32(uint256(1));
    bytes32 internal constant HOOK_SALT = bytes32(uint256(2));
    bytes internal constant EMPTY_RUNTIME = hex"60006000f3";

    function setUp() public virtual {
        usdc = new MockQuote("USDC", 6);
        other = new MockQuote("OTHER", 18);
        tokenImpl = new ImplStub(address(usdc));
        lockerStub = new ImplStub(address(0));
        pm = new AnsweringPoolManager6();
        // Built once, here: `expectRevert` arms the NEXT call, and a `new`
        // inside `_deploy`'s argument list would take it.
        sv = new PointedStateView(address(pm));
        reg = new P7MockRegistry(address(usdc));
        conv = new Converter7Stub(address(usdc), address(pm), address(sv));
        splitterStub = _stub(address(reg), address(usdc));
        portal = _deploy(address(splitterStub), address(reg));
        _convertible(address(other));
    }

    /// @dev What the Safe does before a non-keep quote can launch: a route for
    ///      it on the seeded tier, and a keeper (review A, L-2).
    function _convertible(address q) internal {
        reg.setRoute(
            q,
            QuoteRoute({
                venue: QuoteVenue.V3,
                quote: q,
                pool: address(0x3333),
                usdc: address(usdc),
                fee: 10_000,
                tickSpacing: 0,
                surchargeBps: 0,
                maxPerWindow: 1
            })
        );
        reg.setKeeper(address(0x4EE9));
    }

    /// @dev A splitter stand-in naming the bound converter.
    function _stub(address r, address d) internal returns (Splitter7Stub) {
        return new Splitter7Stub(r, d, address(conv));
    }

    function _deploy(address splitter, address registry) internal returns (ArgusV4Portal7) {
        return new ArgusV4Portal7(
            IV4PoolManager(address(pm)),
            IV4PositionManagerPad(address(0xB0DE)),
            IV4StateView(address(sv)),
            address(tokenImpl),
            address(lockerStub),
            splitter,
            address(usdc),
            address(0x7EA5),
            1_000,
            10_000,
            admin,
            IArgusQuoteRouteRegistry(registry)
        );
    }

    function _approve(address q) internal {
        vm.prank(admin);
        portal.approveQuote(q);
    }

    function _params(address q, uint8 expect) internal pure returns (V4HookedLaunchParams7 memory) {
        return V4HookedLaunchParams7({
            name: "T",
            symbol: "T",
            totalSupply: 1e27,
            startFdvUsdc6: 2_500e6,
            bondFdvUsdc6: 50_000e6,
            buyTaxBps: 100,
            sellTaxBps: 100,
            creatorBps: 10_000,
            burnBps: 0,
            dividendBps: 0,
            liquidityBps: 0,
            devBuyQuote: 0,
            quoteAsset: q,
            expectConvert: expect
        });
    }

    function _launch(address from, address q, uint8 expect) internal {
        V4TokenMeta memory meta;
        vm.prank(from);
        portal.launch(_params(q, expect), meta, SALT, HOOK_SALT);
    }
}

/*//////////////////////////////////////////////////////////////////////////
    A - #6's ADMISSION GUARANTEES, PORTED
//////////////////////////////////////////////////////////////////////////*/

contract Portal7AdmissionTest is Portal7Base {
    function test_A1_theDefaultIsApprovedAtDeployAndLogged() public {
        assertTrue(portal.quoteApproved(address(usdc)));
        vm.recordLogs();
        ArgusV4Portal7 fresh = _deploy(address(splitterStub), address(reg));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool seen;
        for (uint256 i; i < logs.length; ++i) {
            if (
                logs[i].emitter == address(fresh) && logs[i].topics[0] == ArgusV4Portal7.QuoteApproved.selector
                    && logs[i].topics[1] == bytes32(uint256(uint160(address(usdc))))
            ) seen = true;
        }
        assertTrue(seen, "the constructor did not log the default approval");
    }

    function test_A2_theDefaultCannotBeRevoked() public {
        vm.prank(admin);
        vm.expectRevert(ArgusV4Portal7.DefaultQuoteNotRevocable.selector);
        portal.revokeQuote(address(usdc));
    }

    function test_A3_aTokenImplForAnotherDefaultIsRefused() public {
        tokenImpl = new ImplStub(address(other));
        vm.expectRevert(ArgusV4Portal7.InvalidConfig.selector);
        _deploy(address(splitterStub), address(reg));
    }

    function test_A4_anUnapprovedQuoteCannotLaunchForAnyone() public {
        vm.expectRevert(ArgusV4Portal7.QuoteNotApproved.selector);
        _launch(creator, address(other), 0);
        vm.expectRevert(ArgusV4Portal7.QuoteNotApproved.selector);
        _launch(admin, address(other), 0);
    }

    /// @notice Approve, then launch, same block, no warp: admission alone
    ///     moves the launch from QuoteNotApproved to the stubs' limit.
    function test_A5_approveIsInstant() public {
        uint256 t = block.timestamp;
        vm.expectRevert(ArgusV4Portal7.QuoteNotApproved.selector);
        _launch(creator, address(other), 0);
        _approve(address(other));
        vm.expectRevert(ArgusV4Portal7.HookDeployFailed.selector);
        _launch(creator, address(other), 0);
        assertEq(block.timestamp, t, "time moved");
    }

    function test_A6_revokeIsInstantAndNotIdempotent() public {
        _approve(address(other));
        vm.prank(admin);
        portal.revokeQuote(address(other));
        vm.expectRevert(ArgusV4Portal7.QuoteNotApproved.selector);
        _launch(creator, address(other), 0);
        vm.prank(admin);
        vm.expectRevert(ArgusV4Portal7.QuoteNotApproved.selector);
        portal.revokeQuote(address(other));
        vm.prank(admin);
        vm.expectRevert(ArgusV4Portal7.QuoteAlreadyApproved.selector);
        portal.approveQuote(address(usdc));
    }

    function test_A7_G1AtApprovalAndAtLaunch() public {
        MockQuote wide = new MockQuote("WIDE", 19);
        vm.startPrank(admin);
        vm.expectRevert(ArgusV4Portal7.QuoteShape.selector);
        portal.approveQuote(address(0xC0DE1E55));
        vm.expectRevert(ArgusV4Portal7.QuoteShape.selector);
        portal.approveQuote(address(wide));
        portal.approveQuote(address(other));
        vm.stopPrank();
        other.setDecimals(19);
        vm.expectRevert(ArgusV4Portal7.QuoteShape.selector);
        _launch(creator, address(other), 0);
    }

    function test_A8_everyAdminFunctionIsOnlyAdmin() public {
        vm.startPrank(stranger);
        vm.expectRevert(ArgusV4Portal7.NotAdmin.selector);
        portal.approveQuote(address(other));
        vm.expectRevert(ArgusV4Portal7.NotAdmin.selector);
        portal.revokeQuote(address(other));
        vm.expectRevert(ArgusV4Portal7.NotAdmin.selector);
        portal.queueTimelockDelay(8 hours);
        vm.expectRevert(ArgusV4Portal7.NotAdmin.selector);
        portal.executeTimelockDelay(8 hours);
        vm.expectRevert(ArgusV4Portal7.NotAdmin.selector);
        portal.cancelTimelockDelay();
        vm.expectRevert(ArgusV4Portal7.NotAdmin.selector);
        portal.queuePointer(ArgusV4Portal7.Pointer.LOCKER_IMPL, address(tokenImpl));
        vm.expectRevert(ArgusV4Portal7.NotAdmin.selector);
        portal.executePointer(ArgusV4Portal7.Pointer.LOCKER_IMPL, address(tokenImpl));
        vm.expectRevert(ArgusV4Portal7.NotAdmin.selector);
        portal.cancelPointer(ArgusV4Portal7.Pointer.LOCKER_IMPL, address(tokenImpl));
        vm.expectRevert(ArgusV4Portal7.NotAdmin.selector);
        portal.queueHookCode(EMPTY_RUNTIME);
        vm.stopPrank();
    }

    /// @notice The raise is queued behind the current delay, cancellable, and
    ///     bounded; the removed one-call raise does not dispatch.
    function test_A9_theTimelockRaiseIsQueued() public {
        vm.prank(admin);
        uint64 eta = portal.queueTimelockDelay(8 hours);
        assertEq(uint256(eta), block.timestamp + DELAY, "not behind the current delay");
        assertEq(portal.timelockDelay(), DELAY, "raised at queue");
        vm.warp(eta - 1);
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(ArgusV4Portal7.TimelockNotElapsed.selector, eta));
        portal.executeTimelockDelay(8 hours);
        vm.warp(eta);
        vm.prank(admin);
        portal.executeTimelockDelay(8 hours);
        assertEq(portal.timelockDelay(), 8 hours, "not raised");

        vm.startPrank(admin);
        vm.expectRevert(ArgusV4Portal7.DelayNotRaised.selector);
        portal.queueTimelockDelay(8 hours);
        vm.expectRevert(ArgusV4Portal7.DelayAboveCeiling.selector);
        portal.queueTimelockDelay(30 days + 1);
        portal.queueTimelockDelay(30 days);
        portal.cancelTimelockDelay();
        (bool ok,) = address(portal).call(abi.encodeWithSignature("raiseTimelockDelay(uint32)", uint32(9 hours)));
        assertFalse(ok, "the one-call raise dispatches");
        vm.stopPrank();
    }

    /// @notice The hook-blob screen refuses a STOP-first blob, and the
    ///     post-deploy code check refuses a blob that deploys empty.
    function test_A10_theHookBlobScreenAndBound() public {
        vm.startPrank(admin);
        vm.expectRevert(ArgusV4Portal7.InvalidConfig.selector);
        portal.queueHookCode(hex"00");
        (address store, uint64 eta) = portal.queueHookCode(EMPTY_RUNTIME);
        vm.warp(eta);
        portal.executePointer(ArgusV4Portal7.Pointer.HOOK_STORE, store);
        vm.stopPrank();

        (address hook,,) = portal.predictHook(creator, SALT, HOOK_SALT, 100, 100, address(usdc));
        vm.expectRevert(abi.encodeWithSelector(ArgusV4Portal7.HookHasNoCode.selector, hook));
        _launch(creator, address(usdc), 0);
    }

    /// @notice The record is still eleven words and the launch selector is not
    ///     #6's: the appended `expectConvert` makes #6's encoding unknown here.
    function test_A11_theRecordShapeHoldsAndTheLaunchSelectorMoved() public view {
        assertEq(portal.LAUNCH_STRUCT_WORDS(), 11, "the record grew");
        assertTrue(ArgusV4Portal7.launch.selector != ArgusV4Portal6.launch.selector, "#6's launch reaches #7");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    B - THE REGISTRY BINDING
//////////////////////////////////////////////////////////////////////////*/

contract Portal7BindingTest is Portal7Base {
    /// @notice B1. The registry reads back, and the constructor refuses a
    ///     registry that converts into another asset or has no code.
    function test_B1_theRegistryMustConvertIntoTheDefault() public {
        assertEq(address(portal.registry()), address(reg), "registry");

        P7MockRegistry wrong = new P7MockRegistry(address(other));
        Splitter7Stub s = _stub(address(wrong), address(usdc));
        vm.expectRevert(ArgusV4Portal7.InvalidConfig.selector);
        _deploy(address(s), address(wrong));

        vm.expectRevert(ArgusV4Portal7.InvalidConfig.selector);
        _deploy(address(splitterStub), address(0xC0DE1E55));
    }

    /// @notice B2. `splitterImpl` must name this registry and this default. A
    ///     splitter bound elsewhere, and Portal #6's kind of splitter (no
    ///     binding getters), are refused at construction.
    function test_B2_theSplitterMustBeBoundAtConstruction() public {
        P7MockRegistry otherReg = new P7MockRegistry(address(usdc));
        Splitter7Stub elsewhere = _stub(address(otherReg), address(usdc));
        Splitter7Stub otherDefault = _stub(address(reg), address(other));
        vm.expectRevert(ArgusV4Portal7.SplitterRegistryMismatch.selector);
        _deploy(address(elsewhere), address(reg));

        vm.expectRevert(ArgusV4Portal7.SplitterRegistryMismatch.selector);
        _deploy(address(otherDefault), address(reg));

        vm.expectRevert(ArgusV4Portal7.SplitterRegistryMismatch.selector);
        _deploy(address(lockerStub), address(reg));
    }

    /// @notice B3. A splitter CANDIDATE is held to the same binding, at queue
    ///     and again at execute; a bound candidate is the control.
    function test_B3_aSplitterCandidateMustBeBound() public {
        P7MockRegistry otherReg = new P7MockRegistry(address(usdc));
        Splitter7Stub unbound = _stub(address(otherReg), address(usdc));
        vm.expectRevert(ArgusV4Portal7.SplitterRegistryMismatch.selector);
        vm.prank(admin);
        portal.queuePointer(ArgusV4Portal7.Pointer.SPLITTER_IMPL, address(unbound));

        Splitter7Stub bound = _stub(address(reg), address(usdc));
        vm.prank(admin);
        uint64 eta = portal.queuePointer(ArgusV4Portal7.Pointer.SPLITTER_IMPL, address(bound));
        vm.warp(eta);
        vm.prank(admin);
        portal.executePointer(ArgusV4Portal7.Pointer.SPLITTER_IMPL, address(bound));
        assertEq(portal.splitterImpl(), address(bound), "CONTROL: a bound candidate did not install");

        // The locker pointer is not a splitter and is not asked.
        vm.prank(admin);
        portal.queuePointer(ArgusV4Portal7.Pointer.LOCKER_IMPL, address(tokenImpl));
    }

    /// @notice B5. THE SPLITTER'S CONVERTER IS BOUND TOO (review A, L-1). A
    ///     splitter whose converter was built against another USDC, another
    ///     PoolManager or another StateView is refused at construction and as a
    ///     candidate; so is one naming a converter with no code. The bound
    ///     converter is the control.
    function test_B5_theSplittersConverterMustBeBound() public {
        Converter7Stub[3] memory bad = [
            new Converter7Stub(address(other), address(pm), address(sv)),
            new Converter7Stub(address(usdc), address(0xBAD), address(sv)),
            new Converter7Stub(address(usdc), address(pm), address(0xBAD))
        ];
        for (uint256 i; i < bad.length; ++i) {
            Splitter7Stub s = new Splitter7Stub(address(reg), address(usdc), address(bad[i]));
            vm.expectRevert(ArgusV4Portal7.SplitterRegistryMismatch.selector);
            _deploy(address(s), address(reg));
            vm.expectRevert(ArgusV4Portal7.SplitterRegistryMismatch.selector);
            vm.prank(admin);
            portal.queuePointer(ArgusV4Portal7.Pointer.SPLITTER_IMPL, address(s));
        }

        Splitter7Stub codeless = new Splitter7Stub(address(reg), address(usdc), address(0xC0DE1E55));
        vm.expectRevert(ArgusV4Portal7.SplitterRegistryMismatch.selector);
        vm.prank(admin);
        portal.queuePointer(ArgusV4Portal7.Pointer.SPLITTER_IMPL, address(codeless));

        Splitter7Stub bound = _stub(address(reg), address(usdc));
        vm.prank(admin);
        portal.queuePointer(ArgusV4Portal7.Pointer.SPLITTER_IMPL, address(bound));
    }

    /// @notice B4. A HOOK SALT MINED BEFORE A SPLITTER POINTER MOVE FAILS AFTER
    ///     IT, AND A RE-MINE SUCCEEDS (qa-11 §6.3). `splitterImpl` feeds
    ///     `predictSplitter`, which feeds the hook's init code, so the mined
    ///     address moves with the pointer. Mined the way an off-chain miner
    ///     does, from `predictSplitter` and `hookInitCodeHash`, and every
    ///     verdict read back from `predictHook`.
    function test_B4_aSaltMinedBeforeASplitterMoveFailsAfterItAndARemineSucceeds() public {
        bytes32 tokenSalt = bytes32(uint256(7));
        address splitterBefore = portal.predictSplitter(creator, tokenSalt);
        bytes32 hashBefore = portal.hookInitCodeHash(splitterBefore, 100, 100, address(usdc));
        bytes32 oldSalt = _mine(hashBefore);
        (address hookBefore,, bool validBefore) =
            portal.predictHook(creator, tokenSalt, oldSalt, 100, 100, address(usdc));
        assertTrue(validBefore, "fixture: the mined salt is not valid before the move");
        assertEq(hookBefore, _hookAt(hashBefore, oldSalt), "fixture: the miner disagrees with predictHook");

        Splitter7Stub next = _stub(address(reg), address(usdc));
        vm.prank(admin);
        uint64 eta = portal.queuePointer(ArgusV4Portal7.Pointer.SPLITTER_IMPL, address(next));
        vm.warp(eta);
        vm.prank(admin);
        portal.executePointer(ArgusV4Portal7.Pointer.SPLITTER_IMPL, address(next));

        address splitterAfter = portal.predictSplitter(creator, tokenSalt);
        bytes32 hashAfter = portal.hookInitCodeHash(splitterAfter, 100, 100, address(usdc));
        assertTrue(splitterAfter != splitterBefore, "the predicted splitter did not move with the pointer");
        assertTrue(hashAfter != hashBefore, "the hook init code did not move with the pointer");
        (,, bool validAfter) = portal.predictHook(creator, tokenSalt, oldSalt, 100, 100, address(usdc));
        assertFalse(validAfter, "a salt mined for the old splitter is still valid for the new one");

        bytes32 newSalt = _mine(hashAfter);
        (,, bool remined) = portal.predictHook(creator, tokenSalt, newSalt, 100, 100, address(usdc));
        assertTrue(remined, "a re-mine against the new splitter did not succeed");
    }

    /// @dev The hook's CREATE2 address rebuilt the way an off-chain miner
    ///      would; B4 checks it against `predictHook`.
    function _hookAt(bytes32 initHash, bytes32 hookSalt) internal view returns (address) {
        bytes32 c2 = keccak256(abi.encode(creator, hookSalt));
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(portal), c2, initHash)))));
    }

    /// @dev First salt whose hook lands on the 14-bit REQUIRED pattern
    ///      (beforeInitialize | afterSwap | afterSwapReturnsDelta).
    function _mine(bytes32 initHash) internal view returns (bytes32) {
        uint256 fmp;
        assembly ("memory-safe") {
            fmp := mload(0x40)
        }
        for (uint256 i = 1; i < 2_000_000; ++i) {
            address cand = _hookAt(initHash, bytes32(i));
            if ((uint160(cand) & uint160(0x3FFF)) == uint160(0x2044)) return bytes32(i);
            assembly {
                mstore(0x40, fmp)
            }
        }
        revert("no hook salt found");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    P - THE PAYOUT READ AND expectConvert
//////////////////////////////////////////////////////////////////////////*/

contract Portal7PayoutTest is Portal7Base {
    /// @notice P1. A USDC launch never calls the registry: with the registry
    ///     reverting on every call it still reaches the stubs' limit.
    function test_P1_theDefaultNeverReadsTheRegistry() public {
        reg.setReverts(true);
        vm.expectRevert(ArgusV4Portal7.HookDeployFailed.selector);
        _launch(creator, address(usdc), 0);
    }

    /// @notice P2. Any other quote reads it, FAIL-CLOSED: an unanswering
    ///     registry refuses the launch before anything is deployed.
    function test_P2_anotherQuoteReadsItFailClosed() public {
        _approve(address(other));
        reg.setReverts(true);
        vm.expectRevert(bytes("P7MockRegistry: reverts"));
        _launch(creator, address(other), 0);

        reg.setReverts(false);
        vm.expectRevert(ArgusV4Portal7.HookDeployFailed.selector);
        _launch(creator, address(other), 0);
    }

    /// @notice P3. expectConvert, every cell. A non-keep quote pays USDC; a
    ///     kept one and the default pay in themselves. A mismatch names the
    ///     payout asset; a match and `0` proceed; a value above 2 REVERTS
    ///     (review A, N-1), on every quote.
    function test_P3_expectConvertRefusesASurprise() public {
        _approve(address(other));

        // other, not kept: converts.
        _refused(address(other), 1, address(usdc));
        _proceeds(address(other), 2);
        _proceeds(address(other), 0);
        vm.expectRevert(ArgusV4Portal7.ExpectConvertOutOfRange.selector);
        _launch(creator, address(other), 7);
        vm.expectRevert(ArgusV4Portal7.ExpectConvertOutOfRange.selector);
        _launch(creator, address(usdc), 3);

        // other, kept: pays in kind.
        reg.setKeep(address(other), true);
        _refused(address(other), 2, address(other));
        _proceeds(address(other), 1);

        // the default: pays in itself, never converts.
        _refused(address(usdc), 2, address(usdc));
        _proceeds(address(usdc), 1);
    }

    /// @notice P4. THE FLIP THIS EXISTS FOR: the page read "converts", the Safe
    ///     keep-listed the quote before the transaction, and the creator's
    ///     launch refuses instead of paying everyone in the quote.
    function test_P4_aKeepFlipBetweenPageAndTransactionIsRefused() public {
        _approve(address(other));
        assertEq(reg.payoutAssetFor(address(other)), address(usdc), "page reads USDC");
        reg.setKeep(address(other), true);
        _refused(address(other), 2, address(other));
    }

    /// @notice P5. A NON-KEEP QUOTE MUST BE CONVERTIBLE BEFORE ANYTHING IS
    ///     DEPLOYED (review A, L-2). No route, no keeper, a route on a tier with
    ///     no cap, and a route naming another quote each refuse at the payout
    ///     read with `QuoteNotConvertible`, never deep inside the splitter's
    ///     `initialize`. Keep-listing the same quote launches it in kind, and
    ///     restoring its route restores the converting launch (the controls).
    function test_P5_aNonKeepQuoteMustBeConvertibleUpFront() public {
        MockQuote q = new MockQuote("Q", 18);
        _approve(address(q));
        _notConvertible(address(q)); // no route at all

        _convertible(address(q));
        reg.setKeeper(address(0));
        _notConvertible(address(q)); // no keeper
        reg.setKeeper(address(0x4EE9));

        reg.setTierCap(QuoteVenue.V3, 10_000, 0);
        _notConvertible(address(q)); // the route's tier has no cap
        reg.setTierCap(QuoteVenue.V3, 10_000, 5_000);

        QuoteRoute memory stray;
        stray.venue = QuoteVenue.V3;
        stray.quote = address(other);
        stray.fee = 10_000;
        reg.setRoute(address(q), stray);
        _notConvertible(address(q)); // a route written for another quote

        reg.setKeep(address(q), true);
        _proceeds(address(q), 1);
        reg.setKeep(address(q), false);
        _convertible(address(q));
        _proceeds(address(q), 2);
    }

    function _notConvertible(address q) internal {
        vm.expectRevert(ArgusV4Portal7.QuoteNotConvertible.selector);
        _launch(creator, q, 0);
    }

    function _refused(address q, uint8 expect, address payout) internal {
        vm.expectRevert(abi.encodeWithSelector(ArgusV4Portal7.PayoutAssetChanged.selector, payout));
        _launch(creator, q, expect);
    }

    function _proceeds(address q, uint8 expect) internal {
        vm.expectRevert(ArgusV4Portal7.HookDeployFailed.selector);
        _launch(creator, q, expect);
    }
}
