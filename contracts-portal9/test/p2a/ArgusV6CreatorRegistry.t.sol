// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {P2aBase} from "./P2aBase.sol";
import {ArgusV6CreatorRegistry} from "../../src/ArgusV6CreatorRegistry.sol";
import {IArgusV6CreatorRegistry} from "../../src/interfaces/IArgusV6CreatorRegistry.sol";
import {IArgusV6Escrow} from "../../src/interfaces/IArgusV6Escrow.sol";
import {ArgusV6SafeOwned} from "../../src/base/ArgusV6SafeOwned.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {PayoutConfig, PayoutMode, SplitLeg} from "../../src/types/ArgusV6Types.sol";
import {MockSafeLike, MockERC1271Signer} from "./mocks/P2aMocks.sol";
import {MockCreate2Deployer} from "../mocks/MockCreate2Deployer.sol";

/// @notice Unit tests for ArgusV6CreatorRegistry (PRD §6.9), with the real P1b escrow for every escrow-side effect.
contract ArgusV6CreatorRegistryTest is P2aBase {
    address constant W = address(0xD0D0);
    address constant NEW = address(0xBEEF);
    address constant KEEPER = address(0x4EE9);

    // ================================================================ wiring (§10 step 2)
    function test_wireOneShotDeployerOnly() public {
        ArgusV6CreatorRegistry r = new ArgusV6CreatorRegistry(SAFE, address(this));
        assertEq(r.deployer(), address(this));
        vm.prank(SAFE);
        vm.expectRevert(ArgusV6CreatorRegistry.NotDeployer.selector);
        r.wire(address(1), address(2), address(3));
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        r.wire(address(0), address(2), address(3));
        // Before wiring nobody is the Portal.
        PayoutConfig memory c = _wallet(W);
        vm.expectRevert(ArgusV6CreatorRegistry.NotPortal.selector);
        r.bind(address(1), c, LAUNCHER);
        vm.expectEmit(address(r));
        emit IArgusV6CreatorRegistry.Wired(address(1), address(2), address(3));
        r.wire(address(1), address(2), address(3));
        vm.expectRevert(ArgusV6CreatorRegistry.AlreadyWired.selector);
        r.wire(address(1), address(2), address(3));
        assertEq(address(r.portal()), address(1));
        assertEq(address(r.takeoverDesk()), address(2));
        assertEq(address(r.identityClaims()), address(3));
    }

    /// @notice v2.13 Q-D1 (§10 step 2): deployed through a CREATE2 deployer, the registry's `deployer` is the explicit
    ///         constructor argument, never the factory. Only the deployer EOA can wire; the factory and anyone else
    ///         revert. The three getters the Portal's cross-check reads (Q-D3) are zero until wired.
    function test_QD1_deployerArgThroughCreate2Factory() public {
        address deployerEoa = address(0xDE91);
        MockCreate2Deployer f = new MockCreate2Deployer();
        vm.expectRevert();
        f.deploy(bytes32(0), abi.encodePacked(type(ArgusV6CreatorRegistry).creationCode, abi.encode(SAFE, address(0))));
        address a = f.deploy(
            bytes32(uint256(7)), abi.encodePacked(type(ArgusV6CreatorRegistry).creationCode, abi.encode(SAFE, deployerEoa))
        );
        IArgusV6CreatorRegistry r = IArgusV6CreatorRegistry(a);
        assertEq(r.deployer(), deployerEoa);
        assertTrue(r.deployer() != address(f));
        assertEq(r.portal(), address(0));
        assertEq(r.takeoverDesk(), address(0));
        assertEq(r.identityClaims(), address(0));
        // The factory itself cannot wire (it was msg.sender at construction).
        (bool ok, bytes memory ret) =
            f.forward(a, abi.encodeCall(IArgusV6CreatorRegistry.wire, (address(1), address(2), address(3))));
        assertFalse(ok);
        // forge-lint: disable-next-line(unsafe-typecast)
        assertEq(bytes4(ret), ArgusV6CreatorRegistry.NotDeployer.selector); // the custom-error selector
        // Nor anyone else: the Safe, this test contract.
        vm.prank(SAFE);
        vm.expectRevert(ArgusV6CreatorRegistry.NotDeployer.selector);
        r.wire(address(1), address(2), address(3));
        vm.expectRevert(ArgusV6CreatorRegistry.NotDeployer.selector);
        r.wire(address(1), address(2), address(3));
        // The deployer EOA can, once.
        vm.prank(deployerEoa);
        r.wire(address(1), address(2), address(3));
        assertEq(r.portal(), address(1));
        assertEq(r.takeoverDesk(), address(2));
        assertEq(r.identityClaims(), address(3));
        vm.prank(deployerEoa);
        vm.expectRevert(ArgusV6CreatorRegistry.AlreadyWired.selector);
        r.wire(address(1), address(2), address(3));
    }

    // ================================================================ R-CR-1 bind
    function test_R_CR_1_bindWallet_R_CR_6_views() public {
        L memory l = _deploy();
        address t = address(l.token);
        vm.warp(1_800_000_777);
        vm.expectEmit(address(registry));
        emit IArgusV6CreatorRegistry.CreatorOfRecordChanged(t, address(0), LAUNCHER);
        vm.expectEmit(address(registry));
        emit IArgusV6CreatorRegistry.PayoutBound(t, PayoutMode.WALLET, LAUNCHER, address(l.escrow));
        registry.bind(t, _wallet(W), LAUNCHER);

        PayoutConfig memory c = registry.configOf(t);
        assertEq(uint8(c.mode), uint8(PayoutMode.WALLET));
        assertEq(c.wallet, W);
        assertEq(c.split.length, 0);
        address[] memory p = registry.payeesOf(t);
        assertEq(p.length, 1);
        assertEq(p[0], W);
        assertEq(registry.creatorOfRecord(t), LAUNCHER);
        assertEq(registry.lastActive(t), 1_800_000_777, "R-CR-1: launch counts as activity");
        assertEq(registry.identityKeyOf(t), bytes32(0));
        assertEq(registry.escrowOf(t), address(l.escrow));
        // Unbound tokens read as empty.
        assertEq(registry.payeesOf(address(0x1234)).length, 0);
        assertEq(registry.lastActive(address(0x1234)), 0);
    }

    function test_R_CR_1_bindSplit2And10Legs() public {
        for (uint256 n = 2; n <= 10; n += 8) {
            L memory l = _launch(_splitN(n));
            PayoutConfig memory c = registry.configOf(address(l.token));
            assertEq(uint8(c.mode), uint8(PayoutMode.SPLIT));
            assertEq(c.split.length, n);
            address[] memory p = registry.payeesOf(address(l.token));
            assertEq(p.length, n);
            uint256 sum;
            for (uint256 i; i < n; ++i) {
                assertEq(p[i], _legAddr(i));
                sum += c.split[i].bps;
            }
            assertEq(sum, 10_000);
            // The escrow's current leg table is the registry's (R-ESC-5 reads it live).
            (, , address[] memory ep,) = l.escrow.epochInfo(0);
            assertEq(keccak256(abi.encode(ep)), keccak256(abi.encode(p)));
        }
        // Any bps are accepted (the UI defaults to equal): 1 / 9,999.
        address[] memory ws = new address[](2);
        ws[0] = W;
        ws[1] = NEW;
        uint16[] memory bps = new uint16[](2);
        bps[0] = 1;
        bps[1] = 9_999;
        _launch(_split(ws, bps));
    }

    function test_R_CR_1_bindIdentity() public {
        L memory l = _launch(_identity(X, 42));
        address t = address(l.token);
        assertEq(uint8(registry.configOf(t).mode), uint8(PayoutMode.IDENTITY));
        assertEq(registry.identityKeyOf(t), _key(X, 42));
        assertEq(registry.payeesOf(t).length, 0);
        assertEq(registry.creatorOfRecord(t), LAUNCHER, "R-CR-1b: set at launch on identity launches too");
        // Only the mode's fields are stored.
        PayoutConfig memory c = _identity(GITHUB, 7);
        c.wallet = W;
        L memory l2 = _launch(c);
        assertEq(registry.configOf(address(l2.token)).wallet, address(0));
    }

    function test_R_CR_1_bindRefusals() public {
        L memory l = _deploy();
        address t = address(l.token);

        vm.prank(address(0xBAD));
        vm.expectRevert(ArgusV6CreatorRegistry.NotPortal.selector);
        registry.bind(t, _wallet(W), LAUNCHER);

        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        registry.bind(t, _wallet(W), address(0));
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        registry.bind(t, _wallet(address(0)), LAUNCHER);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.ReservedAddress.selector, ROUTER));
        registry.bind(t, _wallet(ROUTER), LAUNCHER);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.ReservedAddress.selector, address(l.escrow)));
        registry.bind(t, _wallet(address(l.escrow)), LAUNCHER);

        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.BadSplitLength.selector, 1));
        registry.bind(t, _splitN(1), LAUNCHER);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.BadSplitLength.selector, 11));
        registry.bind(t, _splitN(11), LAUNCHER);
        PayoutConfig memory empty;
        empty.mode = PayoutMode.SPLIT;
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.BadSplitLength.selector, 0));
        registry.bind(t, empty, LAUNCHER);

        address[] memory ws = new address[](3);
        ws[0] = W;
        ws[1] = NEW;
        ws[2] = KEEPER;
        uint16[] memory bps = new uint16[](3);
        bps[0] = 5_000;
        bps[1] = 5_000;
        bps[2] = 0;
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.ZeroBps.selector, 2));
        registry.bind(t, _split(ws, bps), LAUNCHER);
        bps[2] = 1;
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.BpsSumNot10000.selector, 10_001));
        registry.bind(t, _split(ws, bps), LAUNCHER);
        bps[0] = 4_998;
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.BpsSumNot10000.selector, 9_999));
        registry.bind(t, _split(ws, bps), LAUNCHER);
        bps[0] = 4_999;
        ws[2] = W;
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.DuplicatePayee.selector, W));
        registry.bind(t, _split(ws, bps), LAUNCHER);
        ws[2] = DEAD;
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.ReservedAddress.selector, DEAD));
        registry.bind(t, _split(ws, bps), LAUNCHER);
        ws[2] = address(0);
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        registry.bind(t, _split(ws, bps), LAUNCHER);

        // forge-lint: disable-next-line(unsafe-typecast)
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.ProviderNotAllowed.selector, bytes32("tiktok")));
        // forge-lint: disable-next-line(unsafe-typecast)
        registry.bind(t, _identity(bytes32("tiktok"), 1), LAUNCHER);
        vm.expectRevert(ArgusV6CreatorRegistry.ZeroSubject.selector);
        registry.bind(t, _identity(X, 0), LAUNCHER);

        // A token whose escrow is not bound yet (§5 step 7 precedes step 9).
        address bare = address(factory.deploy("Bare", "B"));
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        registry.bind(bare, _wallet(W), LAUNCHER);

        // Once.
        registry.bind(t, _wallet(W), LAUNCHER);
        vm.expectRevert(ArgusV6CreatorRegistry.AlreadyBound.selector);
        registry.bind(t, _wallet(NEW), LAUNCHER);
    }

    /// @notice R-CR-1 v2.14 (Q-P3-3): `bind` refuses an IDENTITY config whose key has migrated away, naming the key;
    ///         the refusal leaves the token unbound. The migration target, another subject and non-identity configs
    ///         bind.
    function test_R_CR_1_bindRefusesMigratedIdentity() public {
        identity.setMigratedTo(_key(X, 42), _key(GITHUB, 42));
        L memory l = _deploy();
        address t = address(l.token);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.IdentityMigrated.selector, _key(X, 42)));
        registry.bind(t, _identity(X, 42), LAUNCHER);
        assertEq(registry.escrowOf(t), address(0), "refused bind leaves the token unbound");
        assertEq(registry.lastActive(t), 0);
        registry.bind(t, _identity(GITHUB, 42), LAUNCHER);
        assertEq(registry.identityKeyOf(t), _key(GITHUB, 42));
        assertEq(registry.identityKeyOf(address(_launch(_identity(X, 43)).token)), _key(X, 43), "another subject");
        _launch(_wallet(W));
        _launch(_splitN(2));
    }

    /// @notice R-CR-1: payees may be contracts (a Safe-like caller and an ERC-1271 signer), in both modes.
    function test_R_CR_1_contractPayees() public {
        MockSafeLike safeLike = new MockSafeLike(address(this));
        MockERC1271Signer signer = new MockERC1271Signer(vm.addr(0xA11CE));
        L memory a = _launch(_wallet(address(safeLike)));
        assertEq(registry.payeesOf(address(a.token))[0], address(safeLike));
        address[] memory ws = new address[](2);
        ws[0] = address(safeLike);
        ws[1] = address(signer);
        uint16[] memory bps = new uint16[](2);
        bps[0] = 5_000;
        bps[1] = 5_000;
        L memory b = _launch(_split(ws, bps));
        assertEq(registry.payeesOf(address(b.token))[1], address(signer));
        // The Safe-like contract can call claim and heartbeat; both count (R-CR-7).
        vm.warp(vm.getBlockTimestamp() + 1 days);
        safeLike.exec(address(b.escrow), abi.encodeWithSignature("claimCreatorLeg(uint256,uint256)", 0, 0));
        assertEq(registry.lastActive(address(b.token)), vm.getBlockTimestamp());
        vm.warp(vm.getBlockTimestamp() + 1 days);
        safeLike.exec(address(registry), abi.encodeCall(registry.heartbeat, (address(a.token), 0)));
        assertEq(registry.lastActive(address(a.token)), vm.getBlockTimestamp());
    }

    // ================================================================ R-CR-2
    /// @notice R-CR-2: no creator-callable function changes the payout by itself; no split editing, proposals or
    ///         surrender exist (selectors absent); a request alone changes nothing.
    function test_R_CR_2_noCreatorCallablePayoutChange() public {
        L memory l = _launch(_splitN(3));
        address t = address(l.token);
        bytes32 before = keccak256(abi.encode(registry.configOf(t)));
        string[6] memory gone = [
            "setPayoutSplit(address,(address,uint16)[])",
            "proposePayout(address,address)",
            "acceptPayout(address)",
            "surrender(address)",
            "setCreatorOfRecord(address,address)",
            "setPayout(address,(uint8,address,(address,uint16)[],bytes32,uint256))"
        ];
        for (uint256 i; i < gone.length; ++i) {
            (bool ok,) = address(registry).call(abi.encodeWithSignature(gone[i], t, address(0)));
            assertFalse(ok, gone[i]);
        }
        // The launcher (not a payee), the Safe and another leg cannot request a change of leg 0.
        address[3] memory others = [LAUNCHER, SAFE, _legAddr(1)];
        for (uint256 i; i < 3; ++i) {
            vm.prank(others[i]);
            vm.expectRevert(ArgusV6CreatorRegistry.NotPayee.selector);
            registry.requestPayoutChange(t, 0, NEW);
        }
        vm.prank(_legAddr(0));
        registry.requestPayoutChange(t, 0, NEW);
        assertEq(keccak256(abi.encode(registry.configOf(t))), before, "a request alone changes nothing");
    }

    // ================================================================ R-CR-3 recoverLeg
    function test_R_CR_3_recoverLeg() public {
        L memory l = _launch(_splitN(3));
        address t = address(l.token);
        PayoutConfig memory before = registry.configOf(t);
        vm.prank(_legAddr(1));
        registry.requestPayoutChange(t, 1, address(0x1111));
        vm.warp(vm.getBlockTimestamp() + 2 days);

        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        registry.recoverLeg(t, 1, NEW);
        vm.startPrank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.BadLeg.selector, 3));
        registry.recoverLeg(t, 3, NEW);
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        registry.recoverLeg(t, 1, address(0));
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.ReservedAddress.selector, ROUTER));
        registry.recoverLeg(t, 1, ROUTER);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.DuplicatePayee.selector, _legAddr(2)));
        registry.recoverLeg(t, 1, _legAddr(2));
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.DuplicatePayee.selector, _legAddr(1)));
        registry.recoverLeg(t, 1, _legAddr(1));
        vm.expectRevert(ArgusV6CreatorRegistry.NotBound.selector);
        registry.recoverLeg(address(0x1234), 0, NEW);

        vm.expectEmit(address(registry));
        emit IArgusV6CreatorRegistry.PayoutChangeCleared(t, 1, address(0x1111));
        vm.expectEmit(address(registry));
        emit IArgusV6CreatorRegistry.PayoutRecovered(t, 1, _legAddr(1), NEW);
        registry.recoverLeg(t, 1, NEW);
        vm.stopPrank();

        PayoutConfig memory c = registry.configOf(t);
        assertEq(c.split[1].wallet, NEW);
        for (uint256 i; i < 3; ++i) {
            assertEq(c.split[i].bps, before.split[i].bps, "every bps untouched");
            if (i != 1) assertEq(c.split[i].wallet, before.split[i].wallet, "other legs untouched");
        }
        assertEq(registry.lastActive(t), vm.getBlockTimestamp(), "CTO-B: fresh window");
        assertEq(desk.cancelAllCalls(t), 1, "open CTO applications cancelled");
        (address pending,) = registry.pendingRequest(t, 1);
        assertEq(pending, address(0), "R-CR-3b: cleared by the recovery");
        assertEq(l.escrow.currentEpoch(), 0, "no new epoch");
        assertEq(registry.creatorOfRecord(t), LAUNCHER, "not the replaced address: unchanged");
    }

    function test_R_CR_3_recoverLegWalletAndIdentityRefused() public {
        L memory w = _launch(_wallet(W));
        vm.startPrank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.BadLeg.selector, 1));
        registry.recoverLeg(address(w.token), 1, NEW);
        registry.recoverLeg(address(w.token), 0, NEW);
        assertEq(registry.configOf(address(w.token)).wallet, NEW);
        assertEq(registry.payeesOf(address(w.token))[0], NEW);
        vm.stopPrank();

        L memory id = _launch(_identity(X, 9));
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.WrongPayoutMode.selector, PayoutMode.IDENTITY));
        registry.recoverLeg(address(id.token), 0, NEW);
    }

    /// @notice R-CR-1b: the creator of record follows a recovery of its own address, and only that.
    function test_R_CR_1b_followsRecoveryOfItsOwnAddress() public {
        address[] memory ws = new address[](2);
        ws[0] = LAUNCHER;
        ws[1] = W;
        uint16[] memory bps = new uint16[](2);
        bps[0] = 5_000;
        bps[1] = 5_000;
        L memory l = _launch(_split(ws, bps));
        address t = address(l.token);
        vm.startPrank(SAFE);
        vm.recordLogs();
        registry.recoverLeg(t, 1, NEW); // not the creator of record
        assertEq(registry.creatorOfRecord(t), LAUNCHER);
        assertEq(vm.getRecordedLogs().length, 2, "PayoutRecovered + the desk's CancelAllCalled; no CoR event");
        vm.expectEmit(address(registry));
        emit IArgusV6CreatorRegistry.CreatorOfRecordChanged(t, LAUNCHER, address(0x7777));
        registry.recoverLeg(t, 0, address(0x7777));
        vm.stopPrank();
        assertEq(registry.creatorOfRecord(t), address(0x7777));
    }

    // ================================================================ R-CR-3 closed-epoch companion (v2.11)
    function test_R_CR_3_recoverClosedLeg() public {
        L memory l = _launch(_splitN(2));
        address t = address(l.token);
        _book(l, 1_000_000);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.EpochNotClosed.selector, 0));
        registry.recoverClosedLeg(t, 0, 0, NEW);

        desk.approve(t, address(0xC70)); // closes epoch 0
        vm.warp(vm.getBlockTimestamp() + 5 days);
        uint64 la = registry.lastActive(t);
        uint256 cancels = desk.cancelAllCalls(t);
        bytes32 cfg = keccak256(abi.encode(registry.configOf(t)));
        address cor = registry.creatorOfRecord(t);

        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        registry.recoverClosedLeg(t, 0, 1, NEW);
        vm.startPrank(SAFE);
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        registry.recoverClosedLeg(t, 0, 1, address(0));
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.ReservedAddress.selector, DEAD));
        registry.recoverClosedLeg(t, 0, 1, DEAD);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.BadLeg.selector, 2));
        registry.recoverClosedLeg(t, 0, 2, NEW);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.BadEpoch.selector, 5));
        registry.recoverClosedLeg(t, 5, 0, NEW);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.EpochNotClosed.selector, 1));
        registry.recoverClosedLeg(t, 1, 0, NEW);

        vm.expectEmit(address(registry));
        emit IArgusV6CreatorRegistry.ClosedPayoutRecovered(t, 0, 1, _legAddr(1), NEW);
        registry.recoverClosedLeg(t, 0, 1, NEW);
        vm.stopPrank();
        (address payee,,) = l.escrow.legOwed(0, 1);
        assertEq(payee, NEW);
        assertEq(registry.lastActive(t), la, "no lastActive change");
        assertEq(desk.cancelAllCalls(t), cancels, "cancels nothing");
        assertEq(keccak256(abi.encode(registry.configOf(t))), cfg, "no current config change");
        assertEq(registry.creatorOfRecord(t), cor, "no creator of record change");
    }

    function test_R_CR_3_recoverClosedLegRefusesIdentityEpoch() public {
        L memory l = _launch(_identity(X, 5));
        desk.approve(address(l.token), address(0xC70));
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.WrongPayoutMode.selector, PayoutMode.IDENTITY));
        registry.recoverClosedLeg(address(l.token), 0, 0, NEW);
    }

    // ================================================================ R-CR-3b
    function test_R_CR_3b_requestCancelApprove() public {
        L memory l = _launch(_splitN(2));
        address t = address(l.token);
        address leg0 = _legAddr(0);

        vm.startPrank(leg0);
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        registry.requestPayoutChange(t, 0, address(0));
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.ReservedAddress.selector, ROUTER));
        registry.requestPayoutChange(t, 0, ROUTER);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.DuplicatePayee.selector, _legAddr(1)));
        registry.requestPayoutChange(t, 0, _legAddr(1));
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.BadLeg.selector, 2));
        registry.requestPayoutChange(t, 2, NEW);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.NoPendingRequest.selector, 0));
        registry.cancelPayoutRequest(t, 0);

        vm.expectEmit(address(registry));
        emit IArgusV6CreatorRegistry.PayoutChangeRequested(t, 0, leg0, NEW);
        registry.requestPayoutChange(t, 0, NEW);
        (address p, uint64 exp) = registry.pendingRequest(t, 0);
        assertEq(p, NEW);
        assertEq(exp, vm.getBlockTimestamp() + 7 days);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.RequestPending.selector, 0));
        registry.requestPayoutChange(t, 0, address(0x2222));
        vm.stopPrank();

        // Only the requester (the leg's current address) cancels.
        vm.prank(_legAddr(1));
        vm.expectRevert(ArgusV6CreatorRegistry.NotPayee.selector);
        registry.cancelPayoutRequest(t, 0);
        vm.prank(leg0);
        vm.expectEmit(address(registry));
        emit IArgusV6CreatorRegistry.PayoutChangeCancelled(t, 0, leg0);
        registry.cancelPayoutRequest(t, 0);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.NoPendingRequest.selector, 0));
        registry.approvePayoutRequest(t, 0, NEW);

        // Request again; only the Safe approves; approval moves the leg exactly like recoverLeg.
        vm.prank(leg0);
        registry.requestPayoutChange(t, 0, NEW);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        registry.approvePayoutRequest(t, 0, NEW);
        vm.prank(leg0);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        registry.approvePayoutRequest(t, 0, NEW);
        vm.warp(vm.getBlockTimestamp() + 6 days);
        vm.prank(SAFE);
        vm.expectEmit(address(registry));
        emit IArgusV6CreatorRegistry.PayoutChangeApproved(t, 0, leg0, NEW);
        registry.approvePayoutRequest(t, 0, NEW);
        assertEq(registry.configOf(t).split[0].wallet, NEW);
        assertEq(registry.configOf(t).split[0].bps, 5_000);
        assertEq(registry.lastActive(t), vm.getBlockTimestamp(), "CTO-B");
        assertEq(desk.cancelAllCalls(t), 1);
        (p,) = registry.pendingRequest(t, 0);
        assertEq(p, address(0));
        assertEq(l.escrow.currentEpoch(), 0, "no new epoch");
        // The old address has lost the leg.
        vm.prank(leg0);
        vm.expectRevert(ArgusV6CreatorRegistry.NotPayee.selector);
        registry.requestPayoutChange(t, 0, address(0x3333));
    }

    function test_R_CR_3b_expiryAfter7Days() public {
        L memory l = _launch(_wallet(W));
        address t = address(l.token);
        vm.prank(W);
        registry.requestPayoutChange(t, 0, NEW);
        vm.warp(vm.getBlockTimestamp() + 7 days); // last valid second
        vm.prank(W);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.RequestPending.selector, 0));
        registry.requestPayoutChange(t, 0, address(0x2222));
        vm.warp(vm.getBlockTimestamp() + 1);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.RequestExpired.selector, 0));
        registry.approvePayoutRequest(t, 0, NEW);
        // An expired request can be replaced.
        vm.prank(W);
        registry.requestPayoutChange(t, 0, address(0x2222));
        vm.prank(SAFE);
        registry.approvePayoutRequest(t, 0, address(0x2222));
        assertEq(registry.configOf(t).wallet, address(0x2222));
    }

    /// @notice R-CR-3b: the approval re-checks the new address against the config as it is NOW.
    function test_R_CR_3b_approveRechecksDuplicate() public {
        L memory l = _launch(_splitN(2));
        address t = address(l.token);
        vm.prank(_legAddr(0));
        registry.requestPayoutChange(t, 0, NEW);
        vm.prank(SAFE);
        registry.recoverLeg(t, 1, NEW); // NEW is now leg 1
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.DuplicatePayee.selector, NEW));
        registry.approvePayoutRequest(t, 0, NEW);
    }

    function test_R_CR_3b_contractPayeeRequestsAndCoRFollows() public {
        MockSafeLike safeLike = new MockSafeLike(address(this));
        L memory l = _deploy();
        address t = address(l.token);
        registry.bind(t, _wallet(address(safeLike)), address(safeLike)); // the contract launched it too
        safeLike.exec(address(registry), abi.encodeCall(registry.requestPayoutChange, (t, 0, NEW)));
        vm.prank(SAFE);
        vm.expectEmit(address(registry));
        emit IArgusV6CreatorRegistry.CreatorOfRecordChanged(t, address(safeLike), NEW);
        registry.approvePayoutRequest(t, 0, NEW);
        assertEq(registry.creatorOfRecord(t), NEW, "R-CR-1b: follows an approved change of its own address");
    }

    function test_R_CR_3b_notOnIdentity() public {
        L memory l = _launch(_identity(X, 3));
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.WrongPayoutMode.selector, PayoutMode.IDENTITY));
        registry.requestPayoutChange(address(l.token), 0, NEW);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.WrongPayoutMode.selector, PayoutMode.IDENTITY));
        registry.cancelPayoutRequest(address(l.token), 0);
    }

    // ================================================================ R-CR-4 ctoApply
    function test_R_CR_4_ctoApply() public {
        L memory l = _launch(_splitN(3));
        address t = address(l.token);
        vm.prank(_legAddr(0));
        registry.requestPayoutChange(t, 0, address(0x1111));
        vm.prank(_legAddr(2));
        registry.requestPayoutChange(t, 2, address(0x2222));
        _book(l, 1_000_000);
        vm.warp(vm.getBlockTimestamp() + 4 days);

        vm.expectRevert(ArgusV6CreatorRegistry.NotTakeoverDesk.selector);
        registry.ctoApply(t, NEW);
        vm.prank(address(desk));
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.ReservedAddress.selector, ROUTER));
        registry.ctoApply(t, ROUTER);

        bytes32 oldHash = keccak256(abi.encode(registry.payeesOf(t), bytes32(0)));
        vm.expectEmit(address(registry));
        emit IArgusV6CreatorRegistry.PayoutChangeCleared(t, 0, address(0x1111));
        vm.expectEmit(address(registry));
        emit IArgusV6CreatorRegistry.PayoutChangeCleared(t, 2, address(0x2222));
        vm.expectEmit(address(registry));
        emit IArgusV6CreatorRegistry.CreatorOfRecordChanged(t, LAUNCHER, NEW);
        vm.expectEmit(address(registry));
        emit IArgusV6CreatorRegistry.CtoApplied(t, oldHash, NEW);
        desk.approve(t, NEW);

        PayoutConfig memory c = registry.configOf(t);
        assertEq(uint8(c.mode), uint8(PayoutMode.WALLET));
        assertEq(c.wallet, NEW);
        assertEq(c.split.length, 0);
        assertEq(registry.payeesOf(t).length, 1);
        assertEq(registry.creatorOfRecord(t), NEW);
        assertEq(registry.lastActive(t), vm.getBlockTimestamp());
        assertEq(l.escrow.currentEpoch(), 1, "settleCreator closed the epoch");
        (PayoutMode m,, address[] memory old,) = l.escrow.epochInfo(0);
        assertEq(uint8(m), uint8(PayoutMode.SPLIT));
        assertEq(old.length, 3);
        assertEq(desk.cancelAllCalls(t), 0, "ctoApply cancels nothing (the desk resolves its own applications)");
    }

    function test_R_CR_4_ctoFromIdentity() public {
        L memory l = _launch(_identity(X, 11));
        address t = address(l.token);
        _book(l, 1_000_000);
        uint256 owed = l.escrow.identityOwed(_key(X, 11));
        assertGt(owed, 0);
        bytes32 oldHash = keccak256(abi.encode(new address[](0), _key(X, 11)));
        vm.expectEmit(address(registry));
        emit IArgusV6CreatorRegistry.CtoApplied(t, oldHash, NEW);
        desk.approve(t, NEW);
        assertEq(l.escrow.identityCarry(_key(X, 11)), owed, "the old identity's undrawn goes to its carry");
        assertEq(registry.identityKeyOf(t), bytes32(0));
        assertEq(registry.creatorOfRecord(t), NEW);
    }

    // ================================================================ R-CR-5 identity write paths
    function test_R_CR_5_reassignToWalletSplitIdentity() public {
        for (uint256 k; k < 3; ++k) {
            L memory l = _launch(_identity(X, 100 + k));
            address t = address(l.token);
            _book(l, 1_000_000);
            uint256 owed = l.escrow.identityOwed(_key(X, 100 + k));
            vm.warp(vm.getBlockTimestamp() + 1 days);
            PayoutConfig memory target = k == 0 ? _wallet(W) : (k == 1 ? _splitN(4) : _identity(GITHUB, 55));

            vm.expectRevert(ArgusV6CreatorRegistry.NotIdentityClaims.selector);
            registry.reassignIdentity(t, target);

            vm.expectEmit(address(registry));
            emit IArgusV6CreatorRegistry.CreatorOfRecordChanged(t, LAUNCHER, address(0));
            vm.expectEmit(address(registry));
            emit IArgusV6CreatorRegistry.PayoutReassigned(
                t, _key(X, 100 + k), target.mode, k == 2 ? _key(GITHUB, 55) : bytes32(0)
            );
            identity.reassign(t, target);

            assertEq(uint8(registry.configOf(t).mode), uint8(target.mode));
            assertEq(registry.creatorOfRecord(t), address(0), "R-CR-1b: cleared on reassign");
            assertEq(registry.lastActive(t), vm.getBlockTimestamp(), "the new payee starts fresh");
            assertEq(desk.cancelAllCalls(t), 1, "R-CR-5 cancels open CTO applications");
            assertEq(l.escrow.identityCarry(_key(X, 100 + k)), owed, "accrued fees stay reserved");
            assertEq(l.escrow.currentEpoch(), 1);
        }
        // The target is validated like a bind.
        L memory m = _launch(_identity(X, 200));
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.ReservedAddress.selector, ROUTER));
        identity.reassign(address(m.token), _wallet(ROUTER));
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.BadSplitLength.selector, 1));
        identity.reassign(address(m.token), _splitN(1));
        // Not an identity launch.
        L memory w = _launch(_wallet(W));
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.WrongPayoutMode.selector, PayoutMode.WALLET));
        identity.reassign(address(w.token), _wallet(NEW));
    }

    function test_R_CR_5_migrate() public {
        L memory l = _launch(_identity(X, 1));
        address t = address(l.token);
        _book(l, 1_000_000);
        uint256 owed = l.escrow.identityOwed(_key(X, 1));
        vm.warp(vm.getBlockTimestamp() + 2 days);
        uint64 la = registry.lastActive(t);

        vm.expectRevert(ArgusV6CreatorRegistry.NotIdentityClaims.selector);
        registry.migrateIdentity(t, GITHUB, 2);
        // forge-lint: disable-next-line(unsafe-typecast)
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.ProviderNotAllowed.selector, bytes32("ig")));
        // forge-lint: disable-next-line(unsafe-typecast)
        identity.migrate(t, bytes32("ig"), 2);
        vm.expectRevert(ArgusV6CreatorRegistry.ZeroSubject.selector);
        identity.migrate(t, GITHUB, 0);

        assertEq(la, vm.getBlockTimestamp() - 2 days, "the window is still running from bind");
        vm.expectEmit(address(registry));
        emit IArgusV6CreatorRegistry.PayoutMigrated(t, _key(X, 1), _key(GITHUB, 2));
        identity.migrate(t, GITHUB, 2);
        assertEq(registry.identityKeyOf(t), _key(GITHUB, 2));
        assertEq(l.escrow.identityOwed(_key(GITHUB, 2)), owed, "the undrawn follows the new key");
        assertEq(l.escrow.identityOwed(_key(X, 1)), 0);
        assertEq(registry.creatorOfRecord(t), LAUNCHER, "migrate keeps the creator of record");
        assertEq(
            registry.lastActive(t),
            uint64(vm.getBlockTimestamp()),
            "v2.12 R-CR-7 (Q-P2A-1): migrate restarts the window"
        );
        assertGt(registry.lastActive(t), la);
        assertEq(desk.cancelAllCalls(t), 1);

        L memory w = _launch(_wallet(W));
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.WrongPayoutMode.selector, PayoutMode.WALLET));
        identity.migrate(address(w.token), GITHUB, 2);
    }

    // ================================================================ R-CR-7 activity
    function test_R_CR_7_heartbeat() public {
        L memory l = _launch(_splitN(3));
        address t = address(l.token);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        // Not a payee (keeper, launcher, Safe), or the wrong leg.
        address[3] memory nope = [KEEPER, LAUNCHER, SAFE];
        for (uint256 i; i < 3; ++i) {
            vm.prank(nope[i]);
            vm.expectRevert(ArgusV6CreatorRegistry.NotPayee.selector);
            registry.heartbeat(t, 0);
        }
        vm.prank(_legAddr(1));
        vm.expectRevert(ArgusV6CreatorRegistry.NotPayee.selector);
        registry.heartbeat(t, 2);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.BadLeg.selector, 3));
        registry.heartbeat(t, 3);
        // Any one leg counts (CTO-A); nothing to claim needed.
        vm.prank(_legAddr(2));
        vm.expectEmit(address(registry));
        emit IArgusV6CreatorRegistry.PayeeActive(t, 2, _legAddr(2));
        registry.heartbeat(t, 2);
        assertEq(registry.lastActive(t), vm.getBlockTimestamp());
        // The creator of record's heartbeat does not count (R-CR-7: heartbeat stays payee-only).
        L memory id = _launch(_identity(X, 8));
        vm.prank(LAUNCHER);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.WrongPayoutMode.selector, PayoutMode.IDENTITY));
        registry.heartbeat(address(id.token), 0);
        vm.expectRevert(ArgusV6CreatorRegistry.NotBound.selector);
        registry.heartbeat(address(0x1234), 0);
    }

    function _sigFor(uint256 pk, address token, uint8 leg, address payee, uint256 deadline, uint256 n)
        internal
        view
        returns (bytes memory)
    {
        bytes32 structHash = keccak256(abi.encode(registry.HEARTBEAT_TYPEHASH(), token, leg, payee, deadline, n));
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", registry.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function test_R_CR_7_heartbeatBySigEoa() public {
        uint256 pk = 0xB0B;
        address payee = vm.addr(pk);
        L memory l = _launch(_wallet(payee));
        address t = address(l.token);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        uint256 dl = vm.getBlockTimestamp() + 1 hours;
        bytes memory sig = _sigFor(pk, t, 0, payee, dl, 0);

        // Wrong signer, wrong leg, wrong deadline: refused.
        bytes memory bad = _sigFor(0xBAD, t, 0, payee, dl, 0);
        vm.expectRevert(ArgusV6CreatorRegistry.BadSignature.selector);
        registry.heartbeatBySig(t, 0, dl, bad);
        vm.expectRevert(ArgusV6CreatorRegistry.BadSignature.selector);
        registry.heartbeatBySig(t, 0, dl + 1, sig);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.BadLeg.selector, 1));
        registry.heartbeatBySig(t, 1, dl, sig);

        // Relayed by a keeper: the event names the payee (R-CR-6), never the relayer.
        vm.prank(KEEPER);
        vm.expectEmit(address(registry));
        emit IArgusV6CreatorRegistry.PayeeActive(t, 0, payee);
        registry.heartbeatBySig(t, 0, dl, sig);
        assertEq(registry.lastActive(t), vm.getBlockTimestamp());
        assertEq(registry.nonces(payee), 1);
        // Replay refused (nonce consumed).
        vm.expectRevert(ArgusV6CreatorRegistry.BadSignature.selector);
        registry.heartbeatBySig(t, 0, dl, sig);
        // Expired.
        bytes memory late = _sigFor(pk, t, 0, payee, dl, 1);
        vm.warp(dl + 1);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.SignatureExpired.selector, dl));
        registry.heartbeatBySig(t, 0, dl, late);
        // After a recovery the old payee's signature no longer counts.
        vm.prank(SAFE);
        registry.recoverLeg(t, 0, NEW);
        bytes memory stale = _sigFor(pk, t, 0, payee, vm.getBlockTimestamp() + 1, 1);
        vm.expectRevert(ArgusV6CreatorRegistry.BadSignature.selector);
        registry.heartbeatBySig(t, 0, vm.getBlockTimestamp() + 1, stale);
    }

    /// @notice R-CR-7 / CTO-C (10-08 implementation review, item 9): a payee's `heartbeatBySig` signature counts only
    ///         for the token and the chain it was signed for.
    ///         - Cross-token: the same payee is the WALLET payee of two launches A and B. A signature for A (nonce 0)
    ///           relayed for B is `BadSignature` (the struct hash binds `token`) and spends nothing; it then still
    ///           works on A. B's own signature at the next nonce works on B.
    ///         - Cross-chain: a signature made under the EIP-712 domain of another chain id (same name, version and
    ///           verifying contract) is `BadSignature` here; and a valid signature for this chain is `BadSignature`
    ///           once the chain id changes (OpenZeppelin `EIP712` rebuilds the separator), then works again on this
    ///           chain. `lastActive` and the payee's nonce move only on the accepted heartbeats.
    function test_R_CR_7_heartbeatBySigCrossTokenAndCrossChain() public {
        uint256 pk = 0xB0B;
        address payee = vm.addr(pk);
        address a = address(_launch(_wallet(payee)).token);
        address b = address(_launch(_wallet(payee)).token);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        uint256 dl = vm.getBlockTimestamp() + 1 hours;
        uint64 laB = registry.lastActive(b);

        // Cross-token.
        bytes memory sigA = _sigFor(pk, a, 0, payee, dl, 0);
        vm.expectRevert(ArgusV6CreatorRegistry.BadSignature.selector);
        registry.heartbeatBySig(b, 0, dl, sigA);
        assertEq(registry.nonces(payee), 0, "a refused signature spends no nonce");
        assertEq(registry.lastActive(b), laB, "B's activity unchanged");
        vm.prank(KEEPER);
        registry.heartbeatBySig(a, 0, dl, sigA);
        assertEq(registry.lastActive(a), vm.getBlockTimestamp());
        vm.expectRevert(ArgusV6CreatorRegistry.BadSignature.selector);
        registry.heartbeatBySig(b, 0, dl, sigA); // and never for B afterwards (nonce 0 is spent anyway)
        registry.heartbeatBySig(b, 0, dl, _sigFor(pk, b, 0, payee, dl, 1));
        assertEq(registry.nonces(payee), 2);

        // Cross-chain: signed under another chain's domain.
        vm.warp(vm.getBlockTimestamp() + 1 days);
        dl = vm.getBlockTimestamp() + 1 hours;
        uint64 laA = registry.lastActive(a);
        uint256 here = vm.getChainId(); // not `block.chainid`: via-IR re-reads it after `vm.chainId` (measured)
        uint256 other = here == 5042 ? 1 : 5042;
        (, string memory name, string memory version,, address vc,,) = registry.eip712Domain();
        bytes32 otherDomain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes(name)),
                keccak256(bytes(version)),
                other,
                vc
            )
        );
        bytes32 structHash = keccak256(abi.encode(registry.HEARTBEAT_TYPEHASH(), a, uint8(0), payee, dl, uint256(2)));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, keccak256(abi.encodePacked("\x19\x01", otherDomain, structHash)));
        vm.expectRevert(ArgusV6CreatorRegistry.BadSignature.selector);
        registry.heartbeatBySig(a, 0, dl, abi.encodePacked(r, s, v));
        // Signed for this chain, relayed after a chain-id change (a fork of the chain): refused there, valid here.
        bytes memory sigHere = _sigFor(pk, a, 0, payee, dl, 2);
        vm.chainId(other);
        vm.expectRevert(ArgusV6CreatorRegistry.BadSignature.selector);
        registry.heartbeatBySig(a, 0, dl, sigHere);
        vm.chainId(here);
        assertEq(registry.nonces(payee), 2, "no cross-chain attempt spent a nonce");
        assertEq(registry.lastActive(a), laA, "no cross-chain attempt counted");
        registry.heartbeatBySig(a, 0, dl, sigHere);
        assertEq(registry.lastActive(a), vm.getBlockTimestamp());
        assertEq(registry.nonces(payee), 3);
    }

    function test_R_CR_7_heartbeatBySigErc1271() public {
        uint256 ownerPk = 0xA11CE;
        MockERC1271Signer signer = new MockERC1271Signer(vm.addr(ownerPk));
        address[] memory ws = new address[](2);
        ws[0] = W;
        ws[1] = address(signer);
        uint16[] memory bps = new uint16[](2);
        bps[0] = 5_000;
        bps[1] = 5_000;
        L memory l = _launch(_split(ws, bps));
        address t = address(l.token);
        vm.warp(vm.getBlockTimestamp() + 2 days);
        uint256 dl = vm.getBlockTimestamp() + 1;
        bytes memory bad = _sigFor(0xBAD, t, 1, address(signer), dl, 0);
        bytes memory good = _sigFor(ownerPk, t, 1, address(signer), dl, 0);
        vm.expectRevert(ArgusV6CreatorRegistry.BadSignature.selector);
        registry.heartbeatBySig(t, 1, dl, bad);
        vm.prank(KEEPER);
        registry.heartbeatBySig(t, 1, dl, good);
        assertEq(registry.lastActive(t), vm.getBlockTimestamp(), "an ERC-1271 contract payee that can only sign");
    }

    function test_R_CR_7_markActiveEscrowOnly() public {
        L memory a = _launch(_wallet(W));
        L memory b = _launch(_wallet(NEW));
        vm.expectRevert(ArgusV6CreatorRegistry.NotEscrow.selector);
        registry.markActive(address(a.token));
        vm.prank(address(b.escrow)); // another launch's escrow
        vm.expectRevert(ArgusV6CreatorRegistry.NotEscrow.selector);
        registry.markActive(address(a.token));
        vm.prank(address(0));
        vm.expectRevert(ArgusV6CreatorRegistry.NotEscrow.selector);
        registry.markActive(address(0x1234)); // unbound: escrowOf == 0
        vm.warp(vm.getBlockTimestamp() + 1);
        vm.prank(address(a.escrow));
        registry.markActive(address(a.token));
        assertEq(registry.lastActive(address(a.token)), vm.getBlockTimestamp());
    }

    function test_R_CR_7_identityClaimActivity() public {
        L memory l = _launch(_identity(X, 77));
        address t = address(l.token);
        _book(l, 1_000_000);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        vm.expectRevert(ArgusV6CreatorRegistry.NotIdentityClaims.selector);
        registry.markIdentityActive(t, _key(X, 77));
        // Another identity's claim on this token: no-op.
        identity.markOnly(t, _key(X, 78));
        assertEq(registry.lastActive(t), vm.getBlockTimestamp() - 1 days);
        // The current identity's claim counts.
        uint256 paid = identity.claim(t, _key(X, 77), address(0x9999));
        assertGt(paid, 0);
        assertEq(registry.lastActive(t), vm.getBlockTimestamp());
        // After a reassign, the old identity claiming its carry is not activity (like a closed-epoch payee).
        identity.reassign(t, _wallet(W));
        _book(l, 1_000_000);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        uint64 la = registry.lastActive(t);
        identity.claim(t, _key(X, 77), address(0x9999));
        assertEq(registry.lastActive(t), la);
        // Non-identity token: no-op.
        identity.markOnly(t, bytes32(0));
        assertEq(registry.lastActive(t), la);
    }
}
