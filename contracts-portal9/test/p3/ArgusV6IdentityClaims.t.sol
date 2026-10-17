// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ArgusV6IdentityClaims} from "../../src/ArgusV6IdentityClaims.sol";
import {ArgusV6SafeOwned} from "../../src/base/ArgusV6SafeOwned.sol";
import {ArgusV6CreatorRegistry} from "../../src/ArgusV6CreatorRegistry.sol";
import {IArgusV6IdentityClaims} from "../../src/interfaces/IArgusV6IdentityClaims.sol";
import {Claim, PayoutConfig, PayoutMode} from "../../src/types/ArgusV6Types.sol";
import {MockCreate2Deployer} from "../mocks/MockCreate2Deployer.sol";
import {P3Base} from "./P3Base.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";

/// @notice A router-like caller that relays a claim from INSIDE its own PoolManager unlock (R-ESC-2's "already
///         unlocked" case): IdentityClaims must not open a second unlock, and each escrow burns + takes directly.
contract UnlockedRelayer is IUnlockCallback {
    IPoolManager immutable pm;
    ArgusV6IdentityClaims immutable ic;
    Claim c;
    bytes[] sigs;

    constructor(IPoolManager pm_, ArgusV6IdentityClaims ic_) {
        pm = pm_;
        ic = ic_;
    }

    function relay(Claim calldata c_, bytes[] calldata sigs_) external {
        c = c_;
        delete sigs;
        for (uint256 i; i < sigs_.length; ++i) {
            sigs.push(sigs_[i]);
        }
        pm.unlock("");
    }

    function unlockCallback(bytes calldata) external returns (bytes memory) {
        require(msg.sender == address(pm), "pm");
        ic.claim(c, sigs);
        return "";
    }
}
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";

/// @notice Unit tests of ArgusV6IdentityClaims (PRD §6.10, §7): every R-ID rule, revert, event and auth check, against
///         the real registry, desk, token and escrow (P3Base).
contract ArgusV6IdentityClaimsTest is P3Base {
    uint256 constant SUBJ = 1_234_567;
    uint256 constant SUBJ2 = 7_654_321;

    // ================================================================ wiring (§10 step 2, v2.13 Q-D1 / Q-D3)
    /// @notice Q-D1: `deployer` is the explicit argument, not the CREATE2 deployer; only it wires, once, non-zero.
    ///         Q-D3: `portal()` and `registry()` read back for the Portal's cross-check.
    function test_QD1_deployerArgThroughCreate2Factory() public {
        address deployerEoa = address(0xDE93);
        MockCreate2Deployer f = new MockCreate2Deployer();
        vm.expectRevert();
        f.deploy(bytes32(0), abi.encodePacked(type(ArgusV6IdentityClaims).creationCode, abi.encode(SAFE, address(0), address(pm))));
        IArgusV6IdentityClaims c = IArgusV6IdentityClaims(
            f.deploy(bytes32(uint256(9)), abi.encodePacked(type(ArgusV6IdentityClaims).creationCode, abi.encode(SAFE, deployerEoa, address(pm))))
        );
        assertEq(c.deployer(), deployerEoa);
        assertEq(c.portal(), address(0));
        assertEq(c.registry(), address(0));
        (bool ok, bytes memory ret) = f.forward(address(c), abi.encodeCall(c.wire, (address(registry), address(portal))));
        assertFalse(ok);
        // forge-lint: disable-next-line(unsafe-typecast) -- the custom-error selector
        assertEq(bytes4(ret), IArgusV6IdentityClaims.NotDeployer.selector);
        vm.prank(SAFE);
        vm.expectRevert(IArgusV6IdentityClaims.NotDeployer.selector);
        c.wire(address(registry), address(portal));
        vm.startPrank(deployerEoa);
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        c.wire(address(0), address(portal));
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        c.wire(address(registry), address(0));
        vm.expectEmit(address(c));
        emit IArgusV6IdentityClaims.Wired(address(registry), address(portal));
        c.wire(address(registry), address(portal));
        vm.expectRevert(IArgusV6IdentityClaims.AlreadyWired.selector);
        c.wire(address(registry), address(portal));
        vm.stopPrank();
        assertEq(c.portal(), address(portal));
        assertEq(c.registry(), address(registry));
        // Fresh contracts fail closed: no signer set until the Safe sets one.
        assertEq(c.threshold(), 0);
        assertEq(c.signers().length, 0);
    }

    function test_unwiredRefusesSafePowers() public {
        ArgusV6IdentityClaims c = new ArgusV6IdentityClaims(SAFE, address(this), IPoolManager(address(pm)));
        vm.startPrank(SAFE);
        vm.expectRevert(IArgusV6IdentityClaims.NotWired.selector);
        c.reassign(address(1), _wallet(WALLET));
        vm.expectRevert(IArgusV6IdentityClaims.NotWired.selector);
        c.emergencySweep(address(1), ALICE);
        vm.stopPrank();
    }

    // ================================================================ R-ID-1 providers, identity key
    function test_R_ID_1_providersSeededAddOnly() public {
        assertTrue(ic.isProvider(X));
        assertTrue(ic.isProvider(GITHUB));
        // forge-lint: disable-next-line(unsafe-typecast)
        bytes32 ig = bytes32("instagram:1234567890123456");
        assertFalse(ic.isProvider(ig));
        vm.prank(ALICE);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        ic.addProvider(ig);
        vm.startPrank(SAFE);
        vm.expectEmit(address(ic));
        emit IArgusV6IdentityClaims.ProviderAdded(ig);
        ic.addProvider(ig);
        assertTrue(ic.isProvider(ig));
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.ProviderExists.selector, ig));
        ic.addProvider(ig);
        vm.expectRevert(IArgusV6IdentityClaims.ZeroProvider.selector);
        ic.addProvider(bytes32(0));
        vm.stopPrank();
        // Add-only: no removal entry point exists.
        bytes4[3] memory sels = [bytes4(keccak256("removeProvider(bytes32)")), bytes4(keccak256("setProvider(bytes32,bool)")), bytes4(keccak256("revokeProvider(bytes32)"))];
        for (uint256 i; i < sels.length; ++i) {
            vm.prank(SAFE);
            (bool ok,) = address(ic).call(abi.encodeWithSelector(sels[i], ig));
            assertFalse(ok);
        }
        assertTrue(ic.isProvider(ig));
        // The registry accepts an IDENTITY launch on the new provider (it reads this allowlist).
        L memory l = _idLaunch(ig, 42);
        assertEq(registry.identityKeyOf(address(l.token)), _key(ig, 42));
    }

    /// @notice R-ID-1 (v2.12 Q-P2A-3): `abi.encode`, identical to the registry's and the escrow's derivation.
    function test_R_ID_1_identityKeyMatchesRegistry() public {
        L memory l = _idLaunch(X, SUBJ);
        bytes32 k = ic.identityKey(X, SUBJ);
        assertEq(k, registry.identityKeyOf(address(l.token)));
        assertEq(k, keccak256(abi.encode("argus.v6.identity", X, SUBJ)));
        assertTrue(k != keccak256(abi.encodePacked("argus.v6.identity", X, SUBJ)), "not packed");
    }

    /// @notice R-ID-2: a string id is stored as `uint256(keccak256(bytes(provider ‖ ":" ‖ id)))`; GitHub's numeric id
    ///         as-is. Both bind and claim like any subject.
    function test_R_ID_2_subjectEncoding() public {
        uint256 strSubject = uint256(keccak256(bytes("github:octocat")));
        L memory a = _idLaunch(GITHUB, strSubject);
        L memory b = _idLaunch(GITHUB, 583_231); // a numeric GitHub user id, as-is
        _book(a, 1_000e6);
        _book(b, 2_000e6);
        _claim(GITHUB, strSubject, ALICE, _one(address(a.token)));
        _claim(GITHUB, 583_231, BOB, _one(address(b.token)));
        assertEq(quote.balanceOf(ALICE), 140e6);
        assertEq(quote.balanceOf(BOB), 280e6);
    }

    // ================================================================ R-ID-3 signer set
    function test_R_ID_3_signerSetSafeOnlyAndBounds() public {
        address[] memory s = signerAddrs;
        vm.prank(ALICE);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        ic.setSignerSet(s, 2);
        vm.startPrank(SAFE);
        // threshold 1 never allowed; threshold > n; n > 7.
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.BadThreshold.selector, uint8(1), uint256(3)));
        ic.setSignerSet(s, 1);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.BadThreshold.selector, uint8(4), uint256(3)));
        ic.setSignerSet(s, 4);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.BadThreshold.selector, uint8(0), uint256(3)));
        ic.setSignerSet(s, 0);
        address[] memory eight = new address[](8);
        for (uint256 i; i < 8; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast)
            eight[i] = address(uint160(0x1000 + i));
        }
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.BadThreshold.selector, uint8(2), uint256(8)));
        ic.setSignerSet(eight, 2);
        address[] memory seven = new address[](7);
        for (uint256 i; i < 7; ++i) {
            seven[i] = eight[i];
        }
        ic.setSignerSet(seven, 7); // n = m = 7 at the edge
        assertEq(ic.threshold(), 7);
        assertEq(ic.signers().length, 7);
        // Not ascending, duplicate, zero.
        address[] memory bad = new address[](3);
        (bad[0], bad[1], bad[2]) = (s[1], s[0], s[2]);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.SignersNotAscending.selector, uint256(1)));
        ic.setSignerSet(bad, 2);
        (bad[0], bad[1], bad[2]) = (s[0], s[0], s[2]);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.SignersNotAscending.selector, uint256(1)));
        ic.setSignerSet(bad, 2);
        (bad[0], bad[1], bad[2]) = (address(0), s[1], s[2]);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.SignersNotAscending.selector, uint256(0)));
        ic.setSignerSet(bad, 2);
        // Replace back: the old members are cleared.
        vm.expectEmit(address(ic));
        emit IArgusV6IdentityClaims.SignerSetChanged(s, 2);
        ic.setSignerSet(s, 2);
        vm.stopPrank();
        assertFalse(ic.isSigner(seven[0]));
        for (uint256 i; i < 3; ++i) {
            assertTrue(ic.isSigner(s[i]));
        }
        assertEq(ic.threshold(), 2);
    }

    /// @notice R-ID-3: exactly `threshold` signatures by distinct current signers, ascending by address.
    function test_R_ID_3_signatureRules() public {
        L memory l = _idLaunch(X, SUBJ);
        _book(l, 1_000e6);
        Claim memory c = _claimStruct(X, SUBJ, ALICE, _one(address(l.token)));
        bytes32 d = ic.claimDigest(c);
        bytes[] memory one = new bytes[](1);
        one[0] = _sign(signerKeys[0], d);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.WrongSignatureCount.selector, uint256(1), uint256(2)));
        ic.claim(c, one);
        bytes[] memory three = new bytes[](3);
        for (uint256 i; i < 3; ++i) {
            three[i] = _sign(signerKeys[i], d);
        }
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.WrongSignatureCount.selector, uint256(3), uint256(2)));
        ic.claim(c, three);
        bytes[] memory two = new bytes[](2);
        // A non-member (second slot).
        two[0] = _sign(signerKeys[0], d);
        two[1] = _sign(0xBAD, d);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.BadSignature.selector, uint256(1)));
        ic.claim(c, two);
        // The same signer twice.
        two[1] = _sign(signerKeys[0], d);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.SignersNotAscending.selector, uint256(1)));
        ic.claim(c, two);
        // Descending order.
        two[0] = _sign(signerKeys[2], d);
        two[1] = _sign(signerKeys[1], d);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.SignersNotAscending.selector, uint256(1)));
        ic.claim(c, two);
        // A signature over a different claim (another recipient) recovers to a non-member.
        Claim memory other = _claimStruct(X, SUBJ, BOB, _one(address(l.token)));
        two[0] = _sign(signerKeys[0], ic.claimDigest(other));
        two[1] = _sign(signerKeys[1], ic.claimDigest(other));
        vm.expectRevert();
        ic.claim(c, two);
        // Any two members, ascending: (0,1), (0,2), (1,2) each work once.
        two[0] = _sign(signerKeys[0], d);
        two[1] = _sign(signerKeys[1], d);
        ic.claim(c, two);
        assertEq(quote.balanceOf(ALICE), 140e6);
        for (uint256 p; p < 2; ++p) {
            _book(l, 1_000e6);
            c = _claimStruct(X, SUBJ, ALICE, _one(address(l.token)));
            d = ic.claimDigest(c);
            two[0] = _sign(signerKeys[p], d);
            two[1] = _sign(signerKeys[2], d);
            ic.claim(c, two);
        }
        assertEq(quote.balanceOf(ALICE), 420e6);
    }

    /// @notice R-ID-3: a high-s (malleated) form of a valid signature is refused (OpenZeppelin ECDSA).
    function test_R_ID_3_malleableSignatureRefused() public {
        L memory l = _idLaunch(X, SUBJ);
        _book(l, 1_000e6);
        Claim memory c = _claimStruct(X, SUBJ, ALICE, _one(address(l.token)));
        bytes32 d = ic.claimDigest(c);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(signerKeys[0], d);
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes[] memory two = new bytes[](2);
        two[0] = abi.encodePacked(r, bytes32(n - uint256(s)), v == 27 ? uint8(28) : uint8(27));
        two[1] = _sign(signerKeys[1], d);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.BadSignature.selector, uint256(0)));
        ic.claim(c, two);
    }

    /// @notice R-ID-3: strictly sequential per-identity nonce; no replay; expiry inclusive; another identity has its
    ///         own nonce.
    function test_R_ID_3_nonceAndExpiry() public {
        L memory l = _idLaunch(X, SUBJ);
        L memory l2 = _idLaunch(X, SUBJ2);
        _book(l, 1_000e6);
        Claim memory c = _claimStruct(X, SUBJ, ALICE, _one(address(l.token)));
        assertEq(c.nonce, 0);
        bytes[] memory sigs = _sigs2(c);
        ic.claim(c, sigs);
        assertEq(ic.nonceOf(_key(X, SUBJ)), 1);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.BadNonce.selector, uint256(1), uint256(0)));
        ic.claim(c, sigs); // replay
        c.nonce = 2; // skipping is refused
        sigs = _sigs2(c);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.BadNonce.selector, uint256(1), uint256(2)));
        ic.claim(c, sigs);
        // Expiry: valid at the expiry second, refused one second later.
        c.nonce = 1;
        c.expiry = vm.getBlockTimestamp() + 100;
        sigs = _sigs2(c);
        vm.warp(c.expiry + 1);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.ClaimExpired.selector, c.expiry));
        ic.claim(c, sigs);
        vm.warp(c.expiry);
        ic.claim(c, sigs);
        assertEq(ic.nonceOf(_key(X, SUBJ)), 2);
        assertEq(ic.nonceOf(_key(X, SUBJ2)), 0, "per identity");
        _book(l2, 1_000e6);
        _claim(X, SUBJ2, BOB, _one(address(l2.token)));
        assertEq(ic.nonceOf(_key(X, SUBJ2)), 1);
    }

    /// @notice R-ID-3 / §9.2: cross-chain and cross-contract replay. The domain carries chainId and verifyingContract.
    function test_R_ID_3_crossChainAndCrossContractReplay() public {
        L memory l = _idLaunch(X, SUBJ);
        _book(l, 1_000e6);
        Claim memory c = _claimStruct(X, SUBJ, ALICE, _one(address(l.token)));
        bytes[] memory sigs = _sigs2(c);
        uint256 chain = vm.getChainId();
        vm.chainId(chain + 1);
        vm.expectRevert();
        ic.claim(c, sigs);
        vm.chainId(chain);
        // A second IdentityClaims with the same signers rejects signatures made for the first.
        ArgusV6IdentityClaims ic2 = new ArgusV6IdentityClaims(SAFE, address(this), IPoolManager(address(pm)));
        ic2.wire(address(registry), address(portal));
        vm.prank(SAFE);
        ic2.setSignerSet(signerAddrs, 2);
        vm.expectRevert();
        ic2.claim(c, sigs);
        ic.claim(c, sigs);
        assertEq(quote.balanceOf(ALICE), 140e6);
    }

    /// @notice R-ID-3: the Safe pauses signing (every claim reverts) and resumes it; a removed signer's signatures stop
    ///         counting at once; a threshold change applies to the next claim.
    function test_R_ID_3_pauseAndSignerChanges() public {
        L memory l = _idLaunch(X, SUBJ);
        _book(l, 1_000e6);
        Claim memory c = _claimStruct(X, SUBJ, ALICE, _one(address(l.token)));
        bytes[] memory sigs = _sigs2(c); // signers 0 and 2
        vm.prank(ALICE);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        ic.setPaused(true);
        vm.expectEmit(address(ic));
        emit IArgusV6IdentityClaims.SignerPaused(true);
        vm.prank(SAFE);
        ic.setPaused(true);
        assertTrue(ic.paused());
        vm.expectRevert(IArgusV6IdentityClaims.SigningPaused.selector);
        ic.claim(c, sigs);
        vm.expectEmit(address(ic));
        emit IArgusV6IdentityClaims.SignerPaused(false);
        vm.prank(SAFE);
        ic.setPaused(false);
        // Replace signer 2 with a new key: the old (0, 2) pair no longer works.
        address[] memory s = new address[](3);
        uint256 newKey = 0xC0DE;
        address na = vm.addr(newKey);
        address[3] memory cand = [signerAddrs[0], signerAddrs[1], na];
        for (uint256 i = 1; i < 3; ++i) {
            for (uint256 j = i; j > 0 && cand[j] < cand[j - 1]; --j) {
                (cand[j], cand[j - 1]) = (cand[j - 1], cand[j]);
            }
        }
        (s[0], s[1], s[2]) = (cand[0], cand[1], cand[2]);
        vm.prank(SAFE);
        ic.setSignerSet(s, 2);
        vm.expectRevert();
        ic.claim(c, sigs);
        // 3-of-3 now: two signatures are not enough.
        vm.prank(SAFE);
        ic.setSignerSet(s, 3);
        uint256[] memory keys = new uint256[](3);
        for (uint256 i; i < 3; ++i) {
            keys[i] = s[i] == na ? newKey : (s[i] == signerAddrs[0] ? signerKeys[0] : signerKeys[1]);
        }
        bytes32 d = ic.claimDigest(c);
        bytes[] memory two = new bytes[](2);
        two[0] = _sign(keys[0], d);
        two[1] = _sign(keys[1], d);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.WrongSignatureCount.selector, uint256(2), uint256(3)));
        ic.claim(c, two);
        bytes[] memory three = new bytes[](3);
        for (uint256 i; i < 3; ++i) {
            three[i] = _sign(keys[i], d);
        }
        ic.claim(c, three);
        assertEq(quote.balanceOf(ALICE), 140e6);
    }

    /// @notice R-ID-3 / ID-2, the compromised-signer recovery (10-08 implementation review, item 9, "I4"), with the
    ///         three keys held by THREE INDEPENDENT signing services, one key each (spec v2.31 R-ID-3; AF-01, AF-70; AF-83,
    ///         2026-10-17: this test modelled option A, one service holding two keys, until then). Services A and B hold
    ///         signers 0 and 1 and sign in normal operation; service C holds signer 2, the backup key that does not
    ///         (`identityColdSigner`, the register's cold-key entry). A claim needs TWO breaches:
    ///         - A alone is breached: its one signature is `WrongSignatureCount(1, 2)`; nothing moves;
    ///         - B is breached too (a second, separate breach): the attacker now holds two keys and signs the identity's
    ///           whole owed balance to itself. Recovery by the runbook rule (spec §0.21 item 6; the register's ID-2
    ///           entry): the Safe pauses, replaces the two breached services' keys while paused (C's key stays: it was
    ///           not breached), then unpauses;
    ///         - paused: the attacker's claim is `SigningPaused`; so is it after the rotation, until the unpause;
    ///         - after the unpause, the attacker's pre-signed claim, a fresh one by the same two keys, and one breached
    ///           key paired with a new honest key are each `BadSignature` (the breached keys are no longer signers);
    ///         - nothing moved meanwhile, and a claim by C's key and a new key pays the identity's recipient the whole
    ///           owed balance; the attacker holds nothing.
    function test_R_ID_3_compromisedServiceRecovery() public {
        address eve = address(0xE7E);
        L memory l = _idLaunch(X, SUBJ);
        _book(l, 1_000e6);
        address[] memory t = _one(address(l.token));
        bytes32 key = _key(X, SUBJ);
        assertEq(ic.owedTo(key, t[0]), 140e6);
        Claim memory evil = _claimStruct(X, SUBJ, eve, t);
        // First breach: service A's key (signer 0) alone. One signature is not a claim.
        bytes[] memory one = new bytes[](1);
        one[0] = _sign(signerKeys[0], ic.claimDigest(evil));
        vm.prank(eve);
        vm.expectRevert(
            abi.encodeWithSelector(IArgusV6IdentityClaims.WrongSignatureCount.selector, uint256(1), uint256(2))
        );
        ic.claim(evil, one);
        assertEq(ic.owedTo(key, t[0]), 140e6, "one breached service moves nothing");
        // Second, separate breach: service B's key (signer 1). The attacker's claim, signed by A's and B's keys.
        uint256[] memory breached = new uint256[](2);
        (breached[0], breached[1]) = (0, 1);
        bytes[] memory evilSigs = _sigs(evil, breached);
        // Detection: the Safe pauses.
        vm.prank(SAFE);
        ic.setPaused(true);
        vm.prank(eve);
        vm.expectRevert(IArgusV6IdentityClaims.SigningPaused.selector);
        ic.claim(evil, evilSigs);
        // Rotation while paused: C's key (signer 2, not breached) and new keys for A and B, threshold 2.
        uint256[3] memory nk = [signerKeys[2], uint256(0xC0FFEE01), uint256(0xC0FFEE02)];
        for (uint256 i = 1; i < 3; ++i) {
            for (uint256 j = i; j > 0 && vm.addr(nk[j]) < vm.addr(nk[j - 1]); --j) {
                (nk[j], nk[j - 1]) = (nk[j - 1], nk[j]);
            }
        }
        address[] memory s = new address[](3);
        for (uint256 i; i < 3; ++i) {
            s[i] = vm.addr(nk[i]);
        }
        vm.prank(SAFE);
        ic.setSignerSet(s, 2);
        assertFalse(ic.isSigner(signerAddrs[0]), "service A's breached key removed");
        assertFalse(ic.isSigner(signerAddrs[1]), "service B's breached key removed");
        assertTrue(ic.isSigner(signerAddrs[2]), "service C's key stays");
        assertEq(keccak256(abi.encode(ic.signers())), keccak256(abi.encode(s)));
        vm.prank(eve);
        vm.expectRevert(IArgusV6IdentityClaims.SigningPaused.selector);
        ic.claim(evil, evilSigs); // still paused until the Safe unpauses
        vm.prank(SAFE);
        ic.setPaused(false);
        // The breached keys no longer count: the pre-signed claim, a fresh one, and a breached key beside a new one.
        vm.prank(eve);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.BadSignature.selector, uint256(0)));
        ic.claim(evil, evilSigs);
        vm.warp(vm.getBlockTimestamp() + 1);
        Claim memory evil2 = _claimStruct(X, SUBJ, eve, t);
        bytes[] memory evil2Sigs = _sigs(evil2, breached);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.BadSignature.selector, uint256(0)));
        ic.claim(evil2, evil2Sigs);
        uint256 newKey = nk[0] == signerKeys[2] ? nk[1] : nk[0];
        (uint256 k0, uint256 k1) = vm.addr(signerKeys[0]) < vm.addr(newKey) ? (signerKeys[0], newKey) : (newKey, signerKeys[0]);
        bytes32 d2 = ic.claimDigest(evil2);
        bytes[] memory mixed = new bytes[](2);
        (mixed[0], mixed[1]) = (_sign(k0, d2), _sign(k1, d2));
        vm.expectRevert(
            abi.encodeWithSelector(IArgusV6IdentityClaims.BadSignature.selector, k0 == signerKeys[0] ? 0 : 1)
        );
        ic.claim(evil2, mixed);
        assertEq(ic.owedTo(key, t[0]), 140e6, "nothing moved");
        assertEq(quote.balanceOf(eve), 0);
        // The honest claim under the new set: C's key and a new key, ascending.
        Claim memory c = _claimStruct(X, SUBJ, ALICE, t);
        bytes32 d = ic.claimDigest(c);
        (uint256 h0, uint256 h1) =
            vm.addr(signerKeys[2]) < vm.addr(newKey) ? (signerKeys[2], newKey) : (newKey, signerKeys[2]);
        bytes[] memory good = new bytes[](2);
        (good[0], good[1]) = (_sign(h0, d), _sign(h1, d));
        vm.prank(RELAYER);
        ic.claim(c, good);
        assertEq(quote.balanceOf(ALICE), 140e6, "the identity's recipient is paid the whole owed balance");
        assertEq(quote.balanceOf(eve), 0, "the attacker holds nothing");
        assertEq(ic.owedTo(key, t[0]), 0);
    }

    /// @notice R-ID-3 as amended in spec v2.31 (AF-01, AF-70; M's I4 ruling, RULED 2026-10-15): the three keys are held
    ///         by three INDEPENDENT signing services, one key each, so ONE breached service cannot sign a claim. The
    ///         breached service (signer 0) signs the identity's whole owed balance to the attacker: alone it is one
    ///         signature (`WrongSignatureCount(1, 2)`), and with a key it does not hold it cannot complete a pair (a
    ///         stand-in key is `BadSignature`). Recovery replaces that one service's key (`setSignerSet`, no
    ///         redeploy) without stopping the other two: their pair still pays the identity's recipient, and the old key
    ///         no longer counts (a claim it signs reverts, AF-86 item 13). (`test_R_ID_3_compromisedServiceRecovery` covers two breached services and the
    ///         recovery when the attacker holds two keys, AF-83.)
    function test_R_ID_3_oneIndependentServiceCannotSignAlone() public {
        address eve = address(0xE7E);
        L memory l = _idLaunch(X, SUBJ);
        _book(l, 1_000e6);
        address[] memory t = _one(address(l.token));
        Claim memory evil = _claimStruct(X, SUBJ, eve, t);
        bytes32 d = ic.claimDigest(evil);
        bytes[] memory one = new bytes[](1);
        one[0] = _sign(signerKeys[0], d);
        vm.prank(eve);
        vm.expectRevert(
            abi.encodeWithSelector(IArgusV6IdentityClaims.WrongSignatureCount.selector, uint256(1), uint256(2))
        );
        ic.claim(evil, one);
        uint256 standIn = 0xE7E5;
        bytes[] memory forged = new bytes[](2);
        (uint256 a0, uint256 a1) =
            vm.addr(signerKeys[0]) < vm.addr(standIn) ? (signerKeys[0], standIn) : (standIn, signerKeys[0]);
        (forged[0], forged[1]) = (_sign(a0, d), _sign(a1, d));
        vm.prank(eve);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.BadSignature.selector, a0 == standIn ? 0 : 1));
        ic.claim(evil, forged);
        // Recovery: the Safe replaces the breached service's key; the other two services' keys stay.
        uint256[3] memory nk = [uint256(0xC0FFEE11), signerKeys[1], signerKeys[2]];
        for (uint256 i = 1; i < 3; ++i) {
            for (uint256 j = i; j > 0 && vm.addr(nk[j]) < vm.addr(nk[j - 1]); --j) {
                (nk[j], nk[j - 1]) = (nk[j - 1], nk[j]);
            }
        }
        address[] memory s = new address[](3);
        for (uint256 i; i < 3; ++i) {
            s[i] = vm.addr(nk[i]);
        }
        vm.prank(SAFE);
        ic.setSignerSet(s, 2);
        assertFalse(ic.isSigner(signerAddrs[0]), "the breached service's key is out");
        assertTrue(ic.isSigner(signerAddrs[1]) && ic.isSigner(signerAddrs[2]), "the other two services' keys stay");
        Claim memory c = _claimStruct(X, SUBJ, ALICE, t);
        bytes32 dc = ic.claimDigest(c);
        // AF-86 item 13: the rotated-out key no longer counts, even beside a current one (the breached service's
        // signature is refused where it stands in the pair).
        (uint256 o0, uint256 o1) = vm.addr(signerKeys[0]) < vm.addr(signerKeys[1])
            ? (signerKeys[0], signerKeys[1])
            : (signerKeys[1], signerKeys[0]);
        bytes[] memory old = new bytes[](2);
        (old[0], old[1]) = (_sign(o0, dc), _sign(o1, dc));
        vm.expectRevert(
            abi.encodeWithSelector(IArgusV6IdentityClaims.BadSignature.selector, o0 == signerKeys[0] ? 0 : 1)
        );
        ic.claim(c, old);
        (uint256 h0, uint256 h1) = vm.addr(signerKeys[1]) < vm.addr(signerKeys[2])
            ? (signerKeys[1], signerKeys[2])
            : (signerKeys[2], signerKeys[1]);
        bytes[] memory good = new bytes[](2);
        (good[0], good[1]) = (_sign(h0, dc), _sign(h1, dc));
        ic.claim(c, good);
        assertEq(quote.balanceOf(ALICE), 140e6, "two independent services pay the identity's recipient");
        assertEq(quote.balanceOf(eve), 0, "the attacker holds nothing");
    }

    // ================================================================ R-ID-4 claim
    /// @notice R-ID-4: the WHOLE owed balance per token, to the SIGNED recipient, in the same tx; relayed by anyone;
    ///         `claimedFrom` set at >= minCrankRaw; activity recorded; `Claimed` per token.
    function test_R_ID_4_claimPaysWholeBalanceToSignedRecipient() public {
        L memory a = _idLaunch(X, SUBJ);
        L memory b = _idLaunch(X, SUBJ);
        _book(a, 1_000e6);
        _book(b, 3_000e6);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        address[] memory t = new address[](2);
        (t[0], t[1]) = (address(a.token), address(b.token));
        assertEq(ic.owedTo(_key(X, SUBJ), t[0]), 140e6);
        assertEq(ic.owedTo(_key(X, SUBJ), t[1]), 420e6);
        Claim memory c = _claimStruct(X, SUBJ, ALICE, t);
        bytes[] memory sigs = _sigs2(c);
        vm.expectEmit(address(ic));
        emit IArgusV6IdentityClaims.Claimed(X, SUBJ, ALICE, t[0], address(quote), 140e6);
        vm.expectEmit(address(ic));
        emit IArgusV6IdentityClaims.Claimed(X, SUBJ, ALICE, t[1], address(quote), 420e6);
        vm.prank(RELAYER);
        ic.claim(c, sigs);
        assertEq(quote.balanceOf(ALICE), 560e6, "the signed recipient, same tx");
        assertEq(quote.balanceOf(RELAYER), 0, "never the relayer");
        assertEq(a.escrow.identityOwed(_key(X, SUBJ)), 0);
        assertEq(b.escrow.identityOwed(_key(X, SUBJ)), 0);
        assertTrue(ic.claimedFrom(t[0]));
        assertTrue(ic.claimedFrom(t[1]));
        assertEq(registry.lastActive(t[0]), vm.getBlockTimestamp(), "identity activity (R-CR-7)");
        assertEq(registry.lastActive(t[1]), vm.getBlockTimestamp());
        // Again immediately: no cooldown, nothing owed, still counts as activity, nothing paid.
        vm.warp(vm.getBlockTimestamp() + 1);
        _claim(X, SUBJ, ALICE, t);
        assertEq(quote.balanceOf(ALICE), 560e6);
        assertEq(registry.lastActive(t[0]), vm.getBlockTimestamp());
    }

    /// @notice R-ID-4 step 3: `claimedFrom` only when the amount paid is >= the launch's `minCrankRaw` (1e6 here).
    function test_R_ID_4_claimedFromDustFloor() public {
        L memory l = _idLaunch(X, SUBJ);
        // The fee split rounds the creator lane up: 7,142,850 x 14% = 999,999.0 -> 999,999 (below 1e6).
        _book(l, 7_142_850);
        uint256 owed = l.escrow.identityOwed(_key(X, SUBJ));
        assertEq(owed, 999_999);
        _claim(X, SUBJ, ALICE, _one(address(l.token)));
        assertFalse(ic.claimedFrom(address(l.token)), "dust claim");
        assertEq(quote.balanceOf(ALICE), owed);
        // Exactly the floor marks it: cumulative receipts 14,285,708 -> 1,999,999 accrued, 999,999 drawn.
        _book(l, 7_142_858);
        assertEq(l.escrow.identityOwed(_key(X, SUBJ)), 1e6);
        _claim(X, SUBJ, ALICE, _one(address(l.token)));
        assertTrue(ic.claimedFrom(address(l.token)));
    }

    /// @notice R-ID-4: 1-50 tokens (E3e); duplicates and unbound tokens refused; nothing changes on a refusal.
    function test_R_ID_4_tokenListRules() public {
        L memory l = _idLaunch(X, SUBJ);
        _book(l, 1_000e6);
        address[] memory none = new address[](0);
        Claim memory c = _claimStruct(X, SUBJ, ALICE, none);
        bytes[] memory sigs = _sigs2(c);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.BadTokenCount.selector, uint256(0)));
        ic.claim(c, sigs);
        address[] memory many = new address[](51);
        for (uint256 i; i < 51; ++i) {
            many[i] = address(l.token);
        }
        c = _claimStruct(X, SUBJ, ALICE, many);
        sigs = _sigs2(c);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.BadTokenCount.selector, uint256(51)));
        ic.claim(c, sigs);
        address[] memory dup = new address[](2);
        (dup[0], dup[1]) = (address(l.token), address(l.token));
        c = _claimStruct(X, SUBJ, ALICE, dup);
        sigs = _sigs2(c);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.DuplicateToken.selector, address(l.token)));
        ic.claim(c, sigs);
        c = _claimStruct(X, SUBJ, ALICE, _one(address(0xDEAD01)));
        sigs = _sigs2(c);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.TokenNotBound.selector, address(0xDEAD01)));
        ic.claim(c, sigs);
        c = _claimStruct(X, SUBJ, address(0), _one(address(l.token)));
        sigs = _sigs2(c);
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        ic.claim(c, sigs);
        // forge-lint: disable-next-line(unsafe-typecast)
        bytes32 tt = bytes32("tiktok");
        c = _claimStruct(tt, SUBJ, ALICE, _one(address(l.token)));
        sigs = _sigs2(c);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.ProviderNotAllowed.selector, tt));
        ic.claim(c, sigs);
        assertEq(ic.nonceOf(_key(X, SUBJ)), 0, "nothing consumed");
        assertEq(quote.balanceOf(ALICE), 0);
    }

    /// @notice R-ID-4: a claim listing a token of ANOTHER identity pays nothing there (the escrow pays per key) and
    ///         is not activity for it.
    function test_R_ID_4_otherIdentitysTokenPaysNothing() public {
        L memory mine = _idLaunch(X, SUBJ);
        L memory theirs = _idLaunch(X, SUBJ2);
        _book(mine, 1_000e6);
        _book(theirs, 1_000e6);
        uint64 la = registry.lastActive(address(theirs.token));
        vm.warp(vm.getBlockTimestamp() + 1 days);
        address[] memory t = new address[](2);
        (t[0], t[1]) = (address(mine.token), address(theirs.token));
        _claim(X, SUBJ, ALICE, t);
        assertEq(quote.balanceOf(ALICE), 140e6);
        assertEq(theirs.escrow.identityOwed(_key(X, SUBJ2)), 140e6, "untouched");
        assertEq(registry.lastActive(address(theirs.token)), la);
        assertFalse(ic.claimedFrom(address(theirs.token)));
    }

    /// @notice R-ESC-2: a claim opens ONE PoolManager unlock; `unlockCallback` is PoolManager-only and only inside a
    ///         claim; a claim made inside someone else's unlock pays directly (no nested unlock).
    function test_R_ID_4_unlockPaths() public {
        vm.expectRevert(IArgusV6IdentityClaims.NotPoolManager.selector);
        ic.unlockCallback("");
        vm.prank(address(pm));
        vm.expectRevert(IArgusV6IdentityClaims.UnexpectedCallback.selector);
        ic.unlockCallback("");
        L memory a = _idLaunch(X, SUBJ);
        L memory b = _idLaunch(X, SUBJ);
        _book(a, 1_000e6);
        _book(b, 2_000e6);
        address[] memory t = new address[](2);
        (t[0], t[1]) = (address(a.token), address(b.token));
        Claim memory c = _claimStruct(X, SUBJ, ALICE, t);
        bytes[] memory sigs = _sigs2(c);
        UnlockedRelayer r = new UnlockedRelayer(IPoolManager(address(pm)), ic);
        r.relay(c, sigs);
        assertEq(quote.balanceOf(ALICE), 420e6);
        assertEq(a.escrow.identityOwed(_key(X, SUBJ)), 0);
        assertEq(b.escrow.identityOwed(_key(X, SUBJ)), 0);
    }

    // ================================================================ R-ID-7 reassign
    function test_R_ID_7_reassignRules() public {
        L memory l = _idLaunch(X, SUBJ);
        address t = address(l.token);
        _book(l, 1_000e6);
        vm.prank(ALICE);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        ic.reassign(t, _wallet(WALLET));
        vm.expectEmit(address(ic));
        emit IArgusV6IdentityClaims.Reassigned(t, _key(X, SUBJ));
        vm.prank(SAFE);
        ic.reassign(t, _wallet(WALLET));
        assertEq(uint8(registry.configOf(t).mode), uint8(PayoutMode.WALLET));
        assertEq(registry.creatorOfRecord(t), address(0), "cleared on reassign (R-CR-1b)");
        // Accrued fees stay reserved for the original identity (as carry); new fees go to the wallet.
        assertEq(l.escrow.identityCarry(_key(X, SUBJ)), 140e6);
        _book(l, 1_000e6);
        assertEq(l.escrow.creatorAccrued() - 140e6, 140e6);
        // FQ-B1 list.
        assertEq(ic.carryTokensOf(_key(X, SUBJ))[0], t);
        assertEq(ic.carryKeysOf(t)[0], _key(X, SUBJ));
        // The old identity claims its carry: paid, but not activity and not "claimed" (R-CR-7, Q-P2A-4).
        uint64 la = registry.lastActive(t);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        _claim(X, SUBJ, ALICE, _one(t));
        assertEq(quote.balanceOf(ALICE), 140e6);
        assertEq(registry.lastActive(t), la);
        assertFalse(ic.claimedFrom(t));
        // Reassign is refused once the token was claimed from.
        L memory l2 = _idLaunch(X, SUBJ);
        _book(l2, 1_000e6);
        _claim(X, SUBJ, ALICE, _one(address(l2.token)));
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.AlreadyClaimed.selector, address(l2.token)));
        ic.reassign(address(l2.token), _wallet(WALLET));
        // A non-identity launch is refused by the registry.
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.WrongPayoutMode.selector, PayoutMode.WALLET));
        ic.reassign(t, _wallet(BOB));
    }

    /// @notice R-ID-7: the target may be a split or another identity; the new identity claims new fees only.
    function test_R_ID_7_reassignToSplitOrIdentity() public {
        L memory a = _idLaunch(X, SUBJ);
        L memory b = _idLaunch(X, SUBJ);
        _book(a, 1_000e6);
        _book(b, 1_000e6);
        vm.startPrank(SAFE);
        ic.reassign(address(a.token), _split2(ALICE, BOB));
        ic.reassign(address(b.token), _identity(GITHUB, 99));
        vm.stopPrank();
        assertEq(registry.payeesOf(address(a.token)).length, 2);
        assertEq(registry.identityKeyOf(address(b.token)), _key(GITHUB, 99));
        _book(b, 2_000e6);
        _claim(GITHUB, 99, BOB, _one(address(b.token)));
        assertEq(quote.balanceOf(BOB), 280e6, "only the fees after the reassign");
        _claim(X, SUBJ, ALICE, _one(address(b.token)));
        assertEq(quote.balanceOf(ALICE), 140e6, "the original identity's reserved carry");
    }

    // ================================================================ R-ID-8 migrate
    function test_R_ID_8_migrateRules() public {
        vm.prank(ALICE);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        ic.migrateIdentity(X, SUBJ, GITHUB, SUBJ2);
        vm.startPrank(SAFE);
        // forge-lint: disable-next-line(unsafe-typecast)
        bytes32 fb = bytes32("facebook");
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.ProviderNotAllowed.selector, fb));
        ic.migrateIdentity(X, SUBJ, fb, SUBJ2);
        vm.expectRevert(IArgusV6IdentityClaims.ZeroSubject.selector);
        ic.migrateIdentity(X, SUBJ, GITHUB, 0);
        vm.expectRevert(IArgusV6IdentityClaims.SameIdentity.selector);
        ic.migrateIdentity(X, SUBJ, X, SUBJ);
        vm.expectEmit(address(ic));
        emit IArgusV6IdentityClaims.IdentityMigrated(_key(X, SUBJ), _key(GITHUB, SUBJ2));
        ic.migrateIdentity(X, SUBJ, GITHUB, SUBJ2);
        assertEq(ic.migratedTo(_key(X, SUBJ)), _key(GITHUB, SUBJ2));
        assertEq(ic.carriedFrom(_key(GITHUB, SUBJ2))[0], _key(X, SUBJ));
        // Neither the old key again, nor into a key that was migrated away.
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.IdentityMigratedAway.selector, _key(X, SUBJ)));
        ic.migrateIdentity(X, SUBJ, X, 5);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.IdentityMigratedAway.selector, _key(X, SUBJ)));
        ic.migrateIdentity(X, 5, X, SUBJ);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.NotMigrated.selector, _key(X, 5)));
        ic.migrateTokens(_key(X, 5), new address[](0));
        vm.stopPrank();
        // The migrated-away key cannot claim, and nothing can be reassigned to it.
        L memory l = _idLaunch(GITHUB, 77);
        Claim memory c = _claimStruct(X, SUBJ, ALICE, _one(address(l.token)));
        bytes[] memory sigs = _sigs2(c);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.IdentityMigratedAway.selector, _key(X, SUBJ)));
        ic.claim(c, sigs);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.IdentityMigratedAway.selector, _key(X, SUBJ)));
        ic.reassign(address(l.token), _identity(X, SUBJ));
    }

    /// @notice R-ID-8 + FQ-B1: the migration moves (1) the old key's carry on a token it was REASSIGNED away from,
    ///         (2) its carry on a token CTO'd away, and (3) bound tokens (lane + carry, through `migrateTokens`,
    ///         paginated). Each amount moves exactly; the old key is owed nothing anywhere afterwards. Delta D1 (I11):
    ///         an IDENTITY launch cannot be taken over, so (2) is a token reassigned to WALLET, then CTO'd.
    function test_R_ID_8_FQ_B1_migrateMovesCarryExactly() public {
        bytes32 oldK = _key(X, SUBJ);
        bytes32 newK = _key(GITHUB, SUBJ2);
        // [0] reassigned away, [1] reassigned to WALLET then CTO'd away (Delta D1, I11), [2..4] still bound.
        address[] memory t = new address[](5);
        uint256[5] memory exp = [uint256(140e6), 280e6, 420e6, 560e6, 700e6];
        L memory l;
        for (uint256 i; i < 5; ++i) {
            l = _idLaunch(X, SUBJ);
            _book(l, (i + 1) * 1_000e6);
            t[i] = address(l.token);
            if (i == 1) {
                vm.prank(SAFE);
                ic.reassign(t[i], _wallet(WALLET));
                _cto(l, BOB);
            }
        }
        vm.prank(SAFE);
        ic.reassign(t[0], _wallet(WALLET));
        for (uint256 i; i < 5; ++i) {
            assertEq(ic.owedTo(oldK, t[i]), exp[i]);
            assertEq(ic.owedTo(newK, t[i]), 0);
        }
        assertEq(registry.identityKeyOf(t[1]), bytes32(0), "CTO'd: WALLET now");

        vm.prank(SAFE);
        ic.migrateIdentity(X, SUBJ, GITHUB, SUBJ2);
        for (uint256 i; i < 5; ++i) {
            assertEq(ic.owedTo(oldK, t[i]), 0, "the old key is owed nothing");
            assertEq(ic.owedTo(newK, t[i]), exp[i], "moved exactly");
        }
        // Paginated remap of the still-bound tokens: two pages.
        address[] memory p1 = new address[](2);
        (p1[0], p1[1]) = (t[2], t[3]);
        vm.prank(SAFE);
        ic.migrateTokens(oldK, p1);
        // A token not bound to the old key is refused (here: the reassigned one).
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.NotBoundToKey.selector, t[0], oldK));
        ic.migrateTokens(oldK, _one(t[0]));
        vm.prank(SAFE);
        ic.migrateTokens(oldK, _one(t[4]));
        for (uint256 i = 2; i < 5; ++i) {
            assertEq(registry.identityKeyOf(t[i]), newK);
        }
        for (uint256 i; i < 5; ++i) {
            assertEq(ic.owedTo(newK, t[i]), exp[i], "unchanged by the remap");
        }
        // One claim of all five by the new identity pays exactly the sum.
        vm.warp(vm.getBlockTimestamp() + 1 days);
        _claim(GITHUB, SUBJ2, ALICE, t);
        assertEq(quote.balanceOf(ALICE), 2_100e6);
        for (uint256 i; i < 5; ++i) {
            assertEq(ic.owedTo(newK, t[i]), 0);
        }
        // Activity and "claimed" only on the tokens it is now the current identity of.
        assertEq(registry.lastActive(t[2]), vm.getBlockTimestamp());
        assertTrue(ic.claimedFrom(t[2]));
        assertFalse(ic.claimedFrom(t[0]));
        assertFalse(ic.claimedFrom(t[1]));
    }

    /// @notice R-ID-8: while a migration is being applied, a still-bound token is claimed by the new identity, and that
    ///         claim is activity for the token (its current identity is the inherited key).
    function test_R_ID_8_claimMidMigration() public {
        L memory l = _idLaunch(X, SUBJ);
        _book(l, 1_000e6);
        vm.prank(SAFE);
        ic.migrateIdentity(X, SUBJ, GITHUB, SUBJ2);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        _claim(GITHUB, SUBJ2, ALICE, _one(address(l.token)));
        assertEq(quote.balanceOf(ALICE), 140e6);
        assertEq(registry.lastActive(address(l.token)), vm.getBlockTimestamp());
        assertTrue(ic.claimedFrom(address(l.token)));
    }

    /// @notice R-ID-8: chained migrations A -> B -> C. C inherits A's and B's balances; `migrateTokens(A, ...)` remaps
    ///         to C directly; the inheritance list is bounded (MAX_CARRIED_FROM).
    function test_R_ID_8_chainedMigration() public {
        L memory la = _idLaunch(X, 1);
        L memory lb = _idLaunch(X, 2);
        _book(la, 1_000e6);
        _book(lb, 2_000e6);
        vm.startPrank(SAFE);
        ic.migrateIdentity(X, 1, X, 2);
        ic.migrateIdentity(X, 2, X, 3);
        vm.stopPrank();
        bytes32 c3 = _key(X, 3);
        assertEq(ic.carriedFrom(c3).length, 2);
        assertEq(ic.owedTo(c3, address(la.token)), 140e6);
        assertEq(ic.owedTo(c3, address(lb.token)), 280e6);
        vm.prank(SAFE);
        ic.migrateTokens(_key(X, 1), _one(address(la.token)));
        assertEq(registry.identityKeyOf(address(la.token)), c3, "remapped to the final key");
        vm.startPrank(SAFE);
        ic.migrateIdentity(X, 3, X, 4); // 4 inherits 1, 2, 3
        ic.migrateIdentity(X, 10, X, 4); // 3 + 0 + 1 = 4 = MAX_CARRIED_FROM: at the edge
        assertEq(ic.carriedFrom(_key(X, 4)).length, ic.MAX_CARRIED_FROM());
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.TooManyCarriedFrom.selector, _key(X, 4)));
        ic.migrateIdentity(X, 11, X, 4);
        vm.stopPrank();
        assertEq(ic.owedTo(_key(X, 4), address(lb.token)), 280e6);
    }

    // ================================================================ R-ID-9 emergency sweep
    function test_R_ID_9_emergencySweep() public {
        bytes32 k = _key(X, SUBJ);
        L memory l = _idLaunch(X, SUBJ);
        address t = address(l.token);
        _book(l, 1_000e6); // X carry after reassign: 140e6
        vm.prank(SAFE);
        ic.reassign(t, _identity(GITHUB, 5));
        _book(l, 2_000e6); // GITHUB lane: 280e6
        vm.prank(ALICE);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        ic.emergencySweep(t, ALICE);
        vm.prank(SAFE);
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        ic.emergencySweep(t, address(0));
        PayoutConfig memory before = registry.configOf(t);
        vm.expectEmit(address(ic));
        emit IArgusV6IdentityClaims.IdentityEmergencySweep(t, BOB, 420e6);
        vm.prank(SAFE);
        ic.emergencySweep(t, BOB);
        assertEq(quote.balanceOf(BOB), 420e6, "current lane + reserved carry, to the Safe's choice");
        assertEq(l.escrow.identityOwed(k), 0);
        assertEq(l.escrow.identityOwed(_key(GITHUB, 5)), 0);
        assertEq(keccak256(abi.encode(registry.configOf(t))), keccak256(abi.encode(before)), "never changes config");
        // A key whose token went WALLET is swept by name. Delta D1 (I11): an IDENTITY launch is never CTO'd directly,
        // so the token leaves IDENTITY only through `reassign` (here, then a CTO), which records the carry: the key is
        // one this contract has seen (before D1 a direct CTO left it unseen, reachable by name only).
        L memory c = _idLaunch(X, SUBJ2);
        _book(c, 1_000e6);
        vm.prank(SAFE);
        ic.reassign(address(c.token), _wallet(WALLET));
        _cto(c, ALICE);
        assertEq(c.escrow.identityCarry(_key(X, SUBJ2)), 140e6);
        vm.expectEmit(address(ic));
        emit IArgusV6IdentityClaims.IdentityEmergencySweep(address(c.token), BOB, 140e6);
        vm.prank(SAFE);
        ic.emergencySweepIdentity(address(c.token), _key(X, SUBJ2), BOB);
        assertEq(quote.balanceOf(BOB), 560e6);
        vm.expectEmit(address(ic));
        emit IArgusV6IdentityClaims.IdentityEmergencySweep(address(c.token), BOB, 0);
        vm.prank(SAFE);
        ic.emergencySweep(address(c.token), BOB); // the recorded carry is already swept: nothing left
        assertEq(quote.balanceOf(BOB), 560e6);
    }

    // ================================================================ R-ID-10 events
    /// @notice R-ID-10: `Claimed`, `SignerSetChanged`, `SignerPaused`, `ProviderAdded`, `Reassigned`,
    ///         `IdentityMigrated`, `IdentityEmergencySweep` (each also asserted where its action is tested).
    function test_R_ID_10_everyEvent() public {
        vm.expectEmit(address(ic));
        emit IArgusV6IdentityClaims.SignerSetChanged(signerAddrs, 2);
        vm.prank(SAFE);
        ic.setSignerSet(signerAddrs, 2);
        vm.expectEmit(address(ic));
        emit IArgusV6IdentityClaims.SignerPaused(true);
        vm.prank(SAFE);
        ic.setPaused(true);
        vm.prank(SAFE);
        ic.setPaused(false);
        // forge-lint: disable-next-line(unsafe-typecast)
        bytes32 tt = bytes32("tiktok");
        vm.expectEmit(address(ic));
        emit IArgusV6IdentityClaims.ProviderAdded(tt);
        vm.prank(SAFE);
        ic.addProvider(tt);
        L memory l = _idLaunch(tt, 8);
        _book(l, 1_000e6);
        vm.expectEmit(address(ic));
        emit IArgusV6IdentityClaims.Claimed(tt, 8, ALICE, address(l.token), address(quote), 140e6);
        _claim(tt, 8, ALICE, _one(address(l.token)));
        L memory m = _idLaunch(tt, 9);
        vm.expectEmit(address(ic));
        emit IArgusV6IdentityClaims.Reassigned(address(m.token), _key(tt, 9));
        vm.prank(SAFE);
        ic.reassign(address(m.token), _wallet(WALLET));
        vm.expectEmit(address(ic));
        emit IArgusV6IdentityClaims.IdentityMigrated(_key(tt, 8), _key(X, 8));
        vm.prank(SAFE);
        ic.migrateIdentity(tt, 8, X, 8);
        vm.expectEmit(address(ic));
        emit IArgusV6IdentityClaims.IdentityEmergencySweep(address(l.token), BOB, 0);
        vm.prank(SAFE);
        ic.emergencySweep(address(l.token), BOB);
    }
}
