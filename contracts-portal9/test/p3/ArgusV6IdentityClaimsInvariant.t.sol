// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {ArgusV6Token} from "../../src/ArgusV6Token.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {ArgusV6CreatorRegistry} from "../../src/ArgusV6CreatorRegistry.sol";
import {ArgusV6TakeoverDesk} from "../../src/ArgusV6TakeoverDesk.sol";
import {ArgusV6IdentityClaims} from "../../src/ArgusV6IdentityClaims.sol";
import {Claim, PayoutConfig, PayoutMode} from "../../src/types/ArgusV6Types.sol";
import {MockERC20D, MockBlocklistToken} from "../p1a/mocks/MockTokens.sol";
import {MockTaxHook} from "../p1b/mocks/P1bMocks.sol";
import {P3Base} from "./P3Base.sol";

/// @notice Drives IdentityClaims, the registry, the desk and four real escrows with random claims, bookings,
///         reassigns, migrations, remaps, CTOs, sweeps and time. Every claim is really signed 2-of-3. Delta D1 (I11):
///         CTOs also target two WALLET launches (identity launches refuse applications).
contract P3Handler is Test {
    address constant SAFE = address(0x5AFE);
    address constant SINK = address(0x51C);
    uint256 constant NT = 4; // tokens
    uint256 constant NK = 8; // identity keys: X/1..4 and GITHUB/1..4
    /// @dev Delta D1 (I11): WALLET launches, the takeover action's own targets (an IDENTITY launch refuses every
    ///      application, so the identity tokens reach a CTO only after a `reassign` away from IDENTITY).
    uint256 constant NW = 2;

    ArgusV6IdentityClaims public ic;
    ArgusV6CreatorRegistry public registry;
    ArgusV6TakeoverDesk public desk;
    MockERC20D public quote;
    MockBlocklistToken public usdc;
    ArgusV6Token[NT] public tokens;
    ArgusV6Escrow[NT] public escrows;
    MockTaxHook[NT] hooks;
    ArgusV6Token[NW] public walletTokens;
    uint256[] keysPk; // signer private keys, ascending by address

    bytes32[NK] public providers;
    uint256[NK] public subjects;

    // ghosts
    mapping(uint256 tokenIdx => uint256) public paidOn; // identity payouts per token (claims)
    mapping(uint256 tokenIdx => uint256) public sweptOn;
    uint256 public paidTotal;
    mapping(bytes32 key => uint256) public claimsBy;
    mapping(string action => uint256) public calls;
    uint256 public doubleClaimViolations; // a key still owed something on a token right after claiming it

    constructor(
        ArgusV6IdentityClaims ic_,
        ArgusV6CreatorRegistry registry_,
        ArgusV6TakeoverDesk desk_,
        MockERC20D quote_,
        MockBlocklistToken usdc_,
        uint256[] memory keysPk_
    ) {
        (ic, registry, desk, quote, usdc) = (ic_, registry_, desk_, quote_, usdc_);
        keysPk = keysPk_;
        for (uint256 i; i < NK; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast)
            providers[i] = i < 4 ? bytes32("x") : bytes32("github");
            subjects[i] = (i % 4) + 1;
        }
    }

    function setLaunch(uint256 i, ArgusV6Token t, ArgusV6Escrow e, MockTaxHook h) external {
        (tokens[i], escrows[i], hooks[i]) = (t, e, h);
    }

    function setWalletLaunch(uint256 i, ArgusV6Token t) external {
        walletTokens[i] = t;
    }

    function keyAt(uint256 i) public view returns (bytes32) {
        return ic.identityKey(providers[i], subjects[i]);
    }

    // ---------------------------------------------------------------- actions
    function book(uint256 ti, uint256 fee) external {
        ti %= NT;
        fee = bound(fee, 1e6, 10_000e6);
        address payer = address(0xBA1E);
        quote.mint(payer, fee);
        vm.prank(payer);
        quote.approve(address(hooks[ti]), fee);
        hooks[ti].book(payer, fee, 0);
        ++calls["book"];
    }

    function claim(uint256 ki, uint256 mask, uint256 ri) external {
        ki = _live(ki % NK); // a migrated identity claims through its final key
        bytes32 key = keyAt(ki);
        mask = bound(mask, 1, 2 ** NT - 1);
        (Claim memory c, uint256[] memory owedBefore) = _build(ki, key, mask, ri);
        bytes[] memory sigs = _sigsFor(c, ri, mask);
        uint256 recBefore = quote.balanceOf(c.recipient);
        ic.claim(c, sigs); // must never revert for a live key with valid signatures
        ++claimsBy[key];
        _settle(key, mask, owedBefore, quote.balanceOf(c.recipient) - recBefore);
    }

    function _build(uint256 ki, bytes32 key, uint256 mask, uint256 ri)
        internal
        view
        returns (Claim memory c, uint256[] memory owedBefore)
    {
        uint256 n;
        for (uint256 i; i < NT; ++i) {
            if (mask & 2 ** i != 0) ++n;
        }
        c.provider = providers[ki];
        c.subject = subjects[ki];
        // forge-lint: disable-next-line(unsafe-typecast)
        c.recipient = address(uint160(0xE000 + (ri % 3)));
        c.tokens = new address[](n);
        owedBefore = new uint256[](NT);
        uint256 j;
        for (uint256 i; i < NT; ++i) {
            if (mask & 2 ** i == 0) continue;
            c.tokens[j++] = address(tokens[i]);
            owedBefore[i] = ic.owedTo(key, address(tokens[i]));
        }
        c.nonce = ic.nonceOf(key);
        c.expiry = vm.getBlockTimestamp();
    }

    function _sigsFor(Claim memory c, uint256 ri, uint256 mask) internal view returns (bytes[] memory sigs) {
        bytes32 d = ic.claimDigest(c);
        uint256 a = ri % 3;
        uint256 b = (a + 1 + (mask % 2)) % 3;
        (uint256 lo, uint256 hi) = a < b ? (a, b) : (b, a);
        sigs = new bytes[](2);
        sigs[0] = _sign(keysPk[lo], d);
        sigs[1] = _sign(keysPk[hi], d);
    }

    function _settle(bytes32 key, uint256 mask, uint256[] memory owedBefore, uint256 got) internal {
        uint256 sum;
        for (uint256 i; i < NT; ++i) {
            if (mask & 2 ** i == 0) continue;
            sum += owedBefore[i];
            paidOn[i] += owedBefore[i];
            if (ic.owedTo(key, address(tokens[i])) != 0) ++doubleClaimViolations;
        }
        if (got != sum) ++doubleClaimViolations;
        paidTotal += got;
        ++calls["claim"];
    }

    function reassign(uint256 ti, uint256 kind, uint256 ki) external {
        ti %= NT;
        PayoutConfig memory target;
        if (kind % 2 == 0) {
            target.mode = PayoutMode.WALLET;
            target.wallet = address(0xC0FFEE);
        } else {
            ki %= NK;
            target.mode = PayoutMode.IDENTITY;
            target.provider = providers[ki];
            target.subject = subjects[ki];
        }
        vm.prank(SAFE);
        try ic.reassign(address(tokens[ti]), target) {
            ++calls["reassign"];
        } catch {
            ++calls["reassignRefused"];
        }
    }

    function migrate(uint256 a, uint256 b) external {
        a %= NK;
        b %= NK;
        vm.prank(SAFE);
        try ic.migrateIdentity(providers[a], subjects[a], providers[b], subjects[b]) {
            ++calls["migrate"];
        } catch {
            ++calls["migrateRefused"];
        }
    }

    /// @dev Remap the first token (from `ti`) whose current identity was migrated away (R-ID-8, one token per page).
    function remap(uint256 ti) external {
        for (uint256 n; n < NT; ++n) {
            address t = address(tokens[(ti % NT + n) % NT]);
            bytes32 k = registry.identityKeyOf(t);
            if (k == bytes32(0) || ic.migratedTo(k) == bytes32(0)) continue;
            address[] memory one = new address[](1);
            one[0] = t;
            vm.prank(SAFE);
            ic.migrateTokens(k, one);
            ++calls["remap"];
            return;
        }
    }

    /// @dev Delta D1 (I11): the target is one of the identity tokens (refused while IDENTITY; a CTO after a
    ///      `reassign` away from IDENTITY) or one of the WALLET launches (the takeover path itself, under I11).
    function cto(uint256 ti, uint256 wi) external {
        if (wi % 6 != 0) return; // rare: a CTO ends a launch's identity phase for good
        ti %= NT + NW;
        bool walletLaunch = ti >= NT;
        ArgusV6Token t = walletLaunch ? walletTokens[ti - NT] : tokens[ti];
        uint256 hold = t.totalSupply() / 10;
        if (t.balanceOf(address(this)) < hold) return;
        // forge-lint: disable-next-line(unsafe-typecast)
        address w = address(uint160(0xF000 + (wi % 4)));
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        t.transfer(w, hold);
        usdc.mint(w, 250e6);
        vm.startPrank(w);
        t.approve(address(desk), type(uint256).max);
        usdc.approve(address(desk), type(uint256).max);
        uint256 id;
        try desk.applyForTakeover(address(t), 1, "x") returns (uint256 id_) {
            id = id_;
        } catch {
            vm.stopPrank();
            ++calls[walletLaunch ? "ctoApplyRefusedWallet" : "ctoApplyRefused"];
            return;
        }
        vm.stopPrank();
        vm.warp(vm.getBlockTimestamp() + 3 days);
        vm.prank(SAFE);
        try desk.approve(address(t), id) {
            ++calls["cto"];
            if (walletLaunch) ++calls["ctoWallet"];
        } catch {
            vm.prank(SAFE);
            desk.reject(address(t), id);
            ++calls["ctoRefused"];
        }
    }

    function sweep(uint256 ti) external {
        if (ti % 4 != 0) return; // rare: a sweep empties the launch's identity balances
        ti = (ti / 4) % NT;
        uint256 before = quote.balanceOf(SINK);
        vm.prank(SAFE);
        ic.emergencySweep(address(tokens[ti]), SINK);
        sweptOn[ti] += quote.balanceOf(SINK) - before;
        ++calls["sweep"];
    }

    function warp(uint256 dt) external {
        vm.warp(vm.getBlockTimestamp() + bound(dt, 1, 2 days));
        ++calls["warp"];
    }

    /// @dev The index of the key `ki` was finally migrated to (migration targets are always handler keys).
    function _live(uint256 ki) internal view returns (uint256) {
        bytes32 k = keyAt(ki);
        while (ic.migratedTo(k) != bytes32(0)) k = ic.migratedTo(k);
        for (uint256 i; i < NK; ++i) {
            if (keyAt(i) == k) return i;
        }
        revert("unknown key");
    }

    function _sign(uint256 pk, bytes32 d) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, d);
        return abi.encodePacked(r, s, v);
    }
}

/// @notice R-ID-4 / R-ID-8 / FQ-B1 invariants. No double claim; every identity wei is paid, swept, or owed to exactly
///         one live key (so a migration moves carry exactly and loses none); the escrow's creator lane balances.
/// @dev R15b (v2.19 §0.11 Q8): runs restored to the default (was 128); depth stays 200 (P3's setting), see R15B_REPORT.
///      R16a (v2.20 §0.12 R15b Q3): depth 500 in the `ci` profile (the GitHub lane has no local time budget).
/// forge-config: default.invariant.depth = 200
/// forge-config: ci.invariant.depth = 500
/// forge-config: default.invariant.fail-on-revert = true
contract ArgusV6IdentityClaimsInvariantTest is P3Base {
    P3Handler h;

    function setUp() public override {
        super.setUp();
        h = new P3Handler(ic, registry, desk, quote, usdc, signerKeys);
        // Tokens 0, 1 -> X/1; 2 -> X/2; 3 -> GITHUB/3.
        uint256[4] memory owner = [uint256(0), 0, 1, 6];
        for (uint256 i; i < 4; ++i) {
            L memory l = _idLaunch(h.providers(owner[i]), h.subjects(owner[i]));
            h.setLaunch(i, l.token, l.escrow, l.hook);
            // forge-lint: disable-next-line(erc20-unchecked-transfer)
            l.token.transfer(address(h), 300_000_000e18); // CTO deposits
        }
        // Delta D1 (I11): two WALLET launches, so takeovers are exercised (identity launches refuse them).
        for (uint256 i; i < 2; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast)
            L memory w = _launch(_wallet(address(uint160(0xC0FF00 + i))));
            h.setWalletLaunch(i, w.token);
            // forge-lint: disable-next-line(erc20-unchecked-transfer)
            w.token.transfer(address(h), 300_000_000e18); // CTO deposits
        }
        targetContract(address(h));
        bytes4[] memory sels = new bytes4[](8);
        sels[0] = P3Handler.book.selector;
        sels[1] = P3Handler.claim.selector;
        sels[2] = P3Handler.reassign.selector;
        sels[3] = P3Handler.migrate.selector;
        sels[4] = P3Handler.remap.selector;
        sels[5] = P3Handler.cto.selector;
        sels[6] = P3Handler.sweep.selector;
        sels[7] = P3Handler.warp.selector;
        targetSelector(FuzzSelector({addr: address(h), selectors: sels}));
    }

    /// @notice No double claim (I-10): every claim paid exactly what its key was owed on the listed tokens, and left it
    ///         owed nothing there.
    function invariant_R_ID_4_noDoubleClaim() public view {
        assertEq(h.doubleClaimViolations(), 0);
        uint256 received;
        for (uint256 r; r < 3; ++r) {
            // forge-lint: disable-next-line(unsafe-typecast)
            received += quote.balanceOf(address(uint160(0xE000 + r)));
        }
        assertEq(received, h.paidTotal(), "recipients got exactly the claimed amounts");
    }

    /// @notice R-ID-8 / FQ-B1, "migrate moves carry exactly": on every token, what live keys can claim equals what the
    ///         escrow owes all identity keys (each owed balance belongs to exactly one live key).
    function invariant_R_ID_8_carryOwedToExactlyOneLiveKey() public view {
        for (uint256 t; t < 4; ++t) {
            (, ArgusV6Escrow e) = (h.tokens(t), h.escrows(t));
            address token = address(h.tokens(t));
            uint256 escrowSide;
            uint256 liveSide;
            for (uint256 k; k < 8; ++k) {
                bytes32 key = h.keyAt(k);
                escrowSide += e.identityOwed(key);
                if (ic.migratedTo(key) == bytes32(0)) liveSide += ic.owedTo(key, token);
            }
            assertEq(liveSide, escrowSide);
        }
    }

    /// @notice Carry conservation (R-ESC-5, I-3): per launch, the creator lane accrued = identity paid + identity swept +
    ///         identity owed (all keys) + the WALLET / SPLIT epochs' owed (nobody claims those here); and the escrow's
    ///         per-key carry sums to its `identityCarryTotal`.
    function invariant_R_ID_4_carryConservation() public view {
        for (uint256 t; t < 4; ++t) {
            ArgusV6Escrow e = h.escrows(t);
            uint256 owedIds;
            uint256 carry;
            for (uint256 k; k < 8; ++k) {
                owedIds += e.identityOwed(h.keyAt(k));
                carry += e.identityCarry(h.keyAt(k));
            }
            assertEq(carry, e.identityCarryTotal(), "carry is only ever held by the handler's keys");
            uint256 walletOwed;
            uint256 last = e.currentEpoch();
            for (uint256 ep; ep <= last; ++ep) {
                (PayoutMode mode,, address[] memory payees,) = e.epochInfo(ep);
                if (mode == PayoutMode.IDENTITY) continue;
                for (uint256 i; i < payees.length; ++i) {
                    (,, uint256 owed) = e.legOwed(ep, i);
                    walletOwed += owed;
                }
            }
            assertEq(e.creatorAccrued(), h.paidOn(t) + h.sweptOn(t) + owedIds + walletOwed);
        }
    }

    /// @notice R-ID-3: each live key's nonce = its successful claims (strictly sequential, never skipped or reused).
    function invariant_R_ID_3_noncesSequential() public view {
        for (uint256 k; k < 8; ++k) {
            bytes32 key = h.keyAt(k);
            assertEq(ic.nonceOf(key), h.claimsBy(key));
        }
    }
}
