// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ISignatureTransfer} from "permit2/src/interfaces/ISignatureTransfer.sol";
import {ArgusV6LaunchMath} from "../../src/libraries/ArgusV6LaunchMath.sol";
import {IArgusV6Portal} from "../../src/interfaces/IArgusV6Portal.sol";
import {LaunchParams, PermitData, PayoutMode, SplitLeg, DevLock} from "../../src/types/ArgusV6Types.sol";
import {HookSaltMiner} from "../../script/HookSaltMiner.sol";
import {P1dBase} from "./P1dBase.sol";
import {MockUsdc3009} from "./mocks/P1dMocks.sol";
import {MockERC20D} from "../p1a/mocks/MockTokens.sol";
import {PermitSigning} from "./PermitSigning.sol";

/// @notice R-POR-13 (v2.5, v2.11 C22, v2.13): the one-signature launch, `launchWithPermit(p, d)`.
///         - USDC: EIP-3009 `receiveWithAuthorization` only, `to = Portal`, `value` = seed + opening buy + launch fee,
///           `nonce = launchDigest`; no `permit`, no allowance, no fallback.
///         - Other quotes: one Permit2 `permitWitnessTransferFrom` (batch with a USDC leg when a launch fee is due),
///           witness `ArgusV6LaunchWitness(launchDigest)`.
///         - A relayer may submit, but only the signer's exact launch, for the signer (one test per field group, both
///           paths); a used, expired, wrong-`to`, wrong-nonce or replayed authorization reverts; a standing approval is
///           never used; a valid EIP-2612 permit is useless.
///         USDC here is `MockUsdc3009` (FiatToken's EIP-3009 / 2612 surface, at `0x3600`); Permit2 is Uniswap's
///         precompiled bytecode at the canonical address. The Arc fork runs the real ones (`fork/ArgusV6P1dFork.t.sol`).
contract ArgusV6PortalPermitTest is P1dBase, PermitSigning {
    uint256 constant SIGNER_PK = 0xA11CE5161;
    address signer;
    address constant RELAYER = address(0x4E1A7E4);
    address constant RECIP = address(0xB1B1);
    uint256 p2nonce;

    function setUp() public override {
        super.setUp();
        signer = vm.addr(SIGNER_PK);
    }

    // ================================================================ helpers
    /// @dev A valid launch for the signer: WALLET payout, an opening buy, a real seed bound (Permit2 signs
    ///      `maxSeedQuote + openingBuyQuote`).
    function _sp(address quote) internal returns (LaunchParams memory p) {
        p = _params(signer, quote);
        (, uint256 seed,,,) = portal.previewTerms(p.quote, p.buyTaxBps, p.sellTaxBps, p.alloc);
        p.maxSeedQuote = seed * 2;
        p.openingBuyQuote = 50 * 10 ** MockERC20D(quote).decimals();
        p.openingBuyRecipient = RECIP;
        p.maxLaunchFee = 10e6;
        _finalize(p, signer);
    }

    /// @dev The signer's funds: quote and USDC. Permit2 path: the wallet's one-time approval of each token to Permit2.
    ///      Never an approval to the Portal.
    function _fundSigner(address quote) internal {
        MockERC20D(quote).mint(signer, 1e30);
        MockERC20D(USDC).mint(signer, 1e12);
        if (quote != USDC) {
            vm.startPrank(signer);
            IERC20(quote).approve(PERMIT2, type(uint256).max);
            IERC20(USDC).approve(PERMIT2, type(uint256).max);
            vm.stopPrank();
        }
    }

    /// @dev What the signer signs for `p` now, through the library's front-end view.
    function _digest(LaunchParams memory p, address who) internal view returns (bytes32 d, uint256 total) {
        (, uint256 seed,, uint256 fee,) = portal.previewTerms(p.quote, p.buyTaxBps, p.sellTaxBps, p.alloc);
        return ArgusV6LaunchMath.launchDigest(p, address(portal), who, seed, fee);
    }

    /// @dev The PermitData the signer hands a relayer for `p`, by the book.
    function _permit(LaunchParams memory p) internal returns (PermitData memory d) {
        d.signer = signer;
        (bytes32 dg, uint256 total) = _digest(p, signer);
        if (p.quote == USDC) {
            d.signature = _sign3009(SIGNER_PK, USDC, address(portal), total, p.deadline, dg);
            return d;
        }
        d.nonce = ++p2nonce;
        uint256 fee = lineControl.launchFee();
        address[] memory t = new address[](fee == 0 ? 1 : 2);
        uint256[] memory a = new uint256[](t.length);
        (t[0], a[0]) = (p.quote, total);
        if (fee != 0) (t[1], a[1]) = (USDC, p.maxLaunchFee);
        d.signature = _signPermit2(SIGNER_PK, address(portal), t, a, d.nonce, p.deadline, _witness(dg), WITNESS_TYPE_STRING);
    }

    /// @notice Delta D1 (I8b): on both permit paths `openingBuyQuote = 2^256 - 10^21` never reaches the opening buy's
    ///         cast. The signed total (`seed + openingBuyQuote + fee` on USDC, `maxSeedQuote + openingBuyQuote` on
    ///         Permit2) fits in 256 bits, so a validly signed permit is accepted as a signature, but the authorization
    ///         moves the WHOLE total into the Portal before any deploy or swap (R-POR-13), and no holder has it: USDC's
    ///         `receiveWithAuthorization` reverts `ERC20InsufficientBalance`, Permit2's transfer `TRANSFER_FROM_FAILED`.
    ///         Nothing moves. (The plain `launch` path reaches the cast: ArgusV6PortalTest.test_DeltaD1_I8b_*.)
    function test_DeltaD1_I8b_hugeOpeningBuyRejectedBeforeTheCast() public {
        address[2] memory qs = [USDC, quotes[4]];
        for (uint256 i; i < 2; ++i) {
            LaunchParams memory p = _sp(qs[i]);
            p.openingBuyQuote = type(uint256).max - 1e21 + 1; // 2^256 - 10^21
            _finalize(p, signer);
            _fundSigner(qs[i]);
            PermitData memory d = _permit(p);
            (, uint256 total) = _digest(p, signer);
            uint256 bal = IERC20(qs[i]).balanceOf(signer);
            bytes memory err = qs[i] == USDC
                ? abi.encodeWithSignature("ERC20InsufficientBalance(address,uint256,uint256)", signer, bal, total)
                : abi.encodeWithSignature("Error(string)", "TRANSFER_FROM_FAILED");
            _relay(p, d, err);
            assertEq(IERC20(qs[i]).balanceOf(signer), bal, "nothing moved");
        }
    }

    function _sigError(address quote) internal pure returns (bytes memory) {
        return quote == USDC
            ? abi.encodeWithSelector(MockUsdc3009.InvalidSignature.selector)
            : abi.encodeWithSelector(P2_INVALID_SIGNER);
    }

    function _relay(LaunchParams memory p, PermitData memory d, bytes memory err) internal {
        vm.prank(RELAYER, RELAYER);
        vm.expectRevert(err);
        portal.launchWithPermit(p, d);
    }

    function _setFee(uint256 fee) internal {
        vm.prank(SAFE);
        lineControl.setLaunchFee(fee);
    }

    /// @dev Runs `change` (a field-group mutation) against both paths: the relayer re-finalizes the changed params so
    ///      every other check passes, and only the authorization can fail - with the token's / Permit2's signature
    ///      error. The fee is non-zero, so the Permit2 path is the batch form.
    function _eachPath(function(LaunchParams memory, uint256) internal returns (LaunchParams memory) change, uint256 n)
        internal
    {
        _setFee(2e6);
        for (uint256 path; path < 2; ++path) {
            address quote = path == 0 ? USDC : quotes[0];
            _fundSigner(quote);
            LaunchParams memory s = _sp(quote);
            PermitData memory d = _permit(s);
            for (uint256 i; i < n; ++i) {
                LaunchParams memory q = change(_copy(s), i);
                _relay(q, d, _sigError(q.quote));
            }
            // The signed launch itself still goes through, for the signer.
            vm.prank(RELAYER, RELAYER);
            address token = portal.launchWithPermit(s, d);
            assertEq(creatorRegistry.creatorOfRecord(token), signer);
        }
    }

    // ================================================================ one signature, USDC (EIP-3009)
    /// @notice R-POR-13: a one-signature USDC launch from a wallet with NO prior approval (to the Portal or to
    ///         Permit2), submitted by a third party who pays nothing: it launches exactly the signed params for the
    ///         creator. The digest is the spec's formula; the EIP-3009 nonce is the digest and is spent; the signer pays
    ///         exactly seed + opening buy + launch fee; the fee reaches the FeeRouter; the Portal holds nothing.
    function test_R_POR_13_usdcOneSignatureNoApprovalThirdPartyLaunchesForCreator() public {
        _setFee(5e6);
        _fundSigner(USDC);
        LaunchParams memory p = _sp(USDC);
        assertEq(IERC20(USDC).allowance(signer, address(portal)), 0);
        assertEq(IERC20(USDC).allowance(signer, PERMIT2), 0);
        (bytes32 dg, uint256 total) = _digest(p, signer);
        assertEq(total, 10_000 + p.openingBuyQuote + 5e6, "value = seed + opening buy + launch fee");
        assertEq(dg, _digestOf(p, address(portal), signer, total), "the R-POR-13 formula");
        PermitData memory d = _permit(p);

        uint256 before = IERC20(USDC).balanceOf(signer);
        uint256 routerBefore = IERC20(USDC).balanceOf(address(router));
        vm.recordLogs();
        vm.prank(RELAYER, RELAYER);
        address token = portal.launchWithPermit(p, d);

        assertEq(token, portal.predictToken(signer, p.tokenSalt, p.name, p.symbol), "the signer's addresses");
        assertEq(creatorRegistry.creatorOfRecord(token), signer, "creator of record = signer (R-CR-1b)");
        assertEq(creatorRegistry.configOf(token).wallet, PAYEE, "the signed payout");
        assertEq(before - IERC20(USDC).balanceOf(signer), total, "exactly what was signed");
        assertEq(IERC20(USDC).balanceOf(address(router)) - routerBefore, 5e6, "fee to the FeeRouter");
        assertEq(IERC20(USDC).balanceOf(address(portal)), 0, "the Portal holds nothing");
        assertEq(IERC20(USDC).balanceOf(RELAYER), 0);
        assertGt(IERC20(token).balanceOf(RECIP), 0, "opening buy delivered");
        assertTrue(MockUsdc3009(USDC).authorizationState(signer, dg), "the nonce (= launchDigest) is spent");
        assertEq(IERC20(USDC).allowance(signer, address(portal)), 0, "no allowance, before or after");
        _assertLaunchedCreator(token, signer);
    }

    function _lastWord(bytes memory data) internal pure returns (bytes memory w) {
        w = new bytes(32);
        for (uint256 i; i < 32; ++i) {
            w[i] = data[data.length - 32 + i];
        }
    }

    function _assertLaunchedCreator(address token, address creator) internal view {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool found;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(portal) && logs[i].topics[0] == IArgusV6Portal.Launched.selector) {
                assertEq(address(uint160(uint256(logs[i].topics[1]))), token);
                assertEq(address(uint160(uint256(logs[i].topics[2]))), creator, "Launched.creator = signer");
                // v2.32 (AF-121): the last data word is `launcher`, the signer too (never the relayer).
                assertEq(abi.decode(_lastWord(logs[i].data), (address)), creator, "Launched.launcher = signer");
                found = true;
            }
        }
        assertTrue(found);
    }

    // ================================================================ one signature, other quotes (Permit2)
    /// @notice R-POR-13, Permit2 witness path: a 6-decimal and an 18-decimal quote, both orderings, with only the
    ///         wallet's one-time approvals to Permit2 (none to the Portal), submitted by a third party.
    ///         - launch fee 0: the single `PermitWitnessTransferFrom`;
    ///         - launch fee 3 USDC: the batch form, the fee going signer -> FeeRouter inside the same signature.
    ///         The signer pays exactly seed + opening buy (+ fee); the nonce is spent; the Portal holds nothing.
    function test_R_POR_13_permit2OneSignatureSingleAndBatch() public {
        for (uint256 k; k < 4; ++k) {
            address quote = k % 2 == 0 ? quotes[0] : quotes[5];
            uint256 fee = k < 2 ? 0 : 3e6;
            _setFee(fee);
            _fundSigner(quote);
            LaunchParams memory p = _sp(quote);
            (, uint256 seed,,,) = portal.previewTerms(p.quote, p.buyTaxBps, p.sellTaxBps, p.alloc);
            PermitData memory d = _permit(p);
            uint256 qBefore = IERC20(quote).balanceOf(signer);
            uint256 uBefore = IERC20(USDC).balanceOf(signer);
            uint256 rBefore = IERC20(USDC).balanceOf(address(router));
            uint256 bit = uint256(1) << (d.nonce & 0xff);
            assertEq(ISignatureTransfer(PERMIT2).nonceBitmap(signer, d.nonce >> 8) & bit, 0, "the nonce is unused before");
            vm.prank(RELAYER, RELAYER);
            address token = portal.launchWithPermit(p, d);
            assertEq(creatorRegistry.creatorOfRecord(token), signer);
            assertEq(qBefore - IERC20(quote).balanceOf(signer), seed + p.openingBuyQuote, "exactly seed + opening buy");
            assertEq(uBefore - IERC20(USDC).balanceOf(signer), fee, "exactly the fee (batch leg)");
            assertEq(IERC20(USDC).balanceOf(address(router)) - rBefore, fee);
            assertEq(IERC20(quote).balanceOf(address(portal)), 0, "the Portal holds nothing");
            assertEq(IERC20(quote).allowance(signer, address(portal)), 0, "no Portal allowance");
            // The Permit2 nonce is spent (Permit2's own bitmap: the 10-08 review noted that the replay below is refused
            // by `TokenSaltUsed` first, so it never reached Permit2). A spent nonce over NEW params is refused exactly
            // `InvalidNonce` in `test_R_POR_13_permit2UsedNonceWrongSpenderWrongTypeExpired`.
            assertEq(ISignatureTransfer(PERMIT2).nonceBitmap(signer, d.nonce >> 8) & bit, bit, "the nonce is spent");
            // The same params and signature again: the token salt is used, so the Portal refuses before Permit2.
            vm.prank(RELAYER, RELAYER);
            vm.expectRevert(IArgusV6Portal.TokenSaltUsed.selector);
            portal.launchWithPermit(p, d);
        }
    }

    // ================================================================ relayer: one test per field group, both paths
    /// @notice R-POR-13 relayer, name and symbol.
    function test_R_POR_13_relayerChangesIdentityFields() public {
        _eachPath(_chIdentity, 2);
    }

    function _chIdentity(LaunchParams memory q, uint256 i) internal view returns (LaunchParams memory) {
        if (i == 0) q.name = "Launch, relayed";
        if (i == 1) q.symbol = "RLY";
        _finalize(q, signer);
        return q;
    }

    /// @notice R-POR-13 relayer, the three salts (token, parts, hook: another VALID hook salt).
    function test_R_POR_13_relayerChangesSalts() public {
        _eachPath(_chSalts, 3);
    }

    function _chSalts(LaunchParams memory q, uint256 i) internal view returns (LaunchParams memory) {
        if (i == 0) q.tokenSalt = keccak256("relayer token salt");
        if (i == 1) {
            q.partsSalt = keccak256("relayer parts salt");
            _finalize(q, signer);
        }
        if (i == 2) {
            bytes32 h = portal.hookInitCodeHash(signer, q.partsSalt, q.quote, q.buyTaxBps, q.sellTaxBps);
            (q.hookSalt,) = HookSaltMiner.mine(address(hookFactory), h, uint256(q.hookSalt) + 1);
        }
        return q;
    }

    /// @notice R-POR-13 relayer, the taxes.
    function test_R_POR_13_relayerChangesTaxes() public {
        _eachPath(_chTaxes, 2);
    }

    function _chTaxes(LaunchParams memory q, uint256 i) internal view returns (LaunchParams memory) {
        if (i == 0) q.buyTaxBps = 1_000;
        if (i == 1) q.sellTaxBps = 1_000;
        _finalize(q, signer);
        return q;
    }

    /// @notice R-POR-13 relayer, the allocation.
    function test_R_POR_13_relayerChangesAllocation() public {
        _eachPath(_chAlloc, 2);
    }

    function _chAlloc(LaunchParams memory q, uint256 i) internal view returns (LaunchParams memory) {
        if (i == 0) q.alloc = [uint16(6_000), 0, 2_000, 2_000]; // all to the creator lane and LP
        if (i == 1) q.alloc = [uint16(0), 6_000, 2_000, 2_000];
        _finalize(q, signer);
        return q;
    }

    /// @notice R-POR-13 relayer, the quote (the signature is then also for the wrong scheme).
    function test_R_POR_13_relayerChangesQuote() public {
        _fundSigner(quotes[1]);
        _eachPath(_chQuote, 1);
    }

    function _chQuote(LaunchParams memory q, uint256) internal view returns (LaunchParams memory) {
        q.quote = q.quote == USDC ? quotes[1] : USDC;
        _finalize(q, signer);
        return q;
    }

    /// @notice R-POR-13 relayer, the payout config: the relayer as WALLET, as a SPLIT leg, an IDENTITY payout.
    function test_R_POR_13_relayerChangesPayout() public {
        _eachPath(_chPayout, 3);
    }

    function _chPayout(LaunchParams memory q, uint256 i) internal pure returns (LaunchParams memory) {
        if (i == 0) q.payout.wallet = RELAYER;
        if (i == 1) {
            q.payout.mode = PayoutMode.SPLIT;
            q.payout.wallet = address(0);
            q.payout.split = new SplitLeg[](2);
            q.payout.split[0] = SplitLeg(PAYEE, 5_000);
            q.payout.split[1] = SplitLeg(RELAYER, 5_000);
        }
        if (i == 2) {
            q.payout.mode = PayoutMode.IDENTITY;
            q.payout.wallet = address(0);
            // forge-lint: disable-next-line(unsafe-typecast)
            q.payout.provider = bytes32("x");
            q.payout.subject = 666;
        }
        return q;
    }

    /// @notice R-POR-13 relayer, the snipe list (adding itself; a different list).
    function test_R_POR_13_relayerChangesSnipeList() public {
        _eachPath(_chSnipe, 2);
    }

    function _chSnipe(LaunchParams memory q, uint256 i) internal pure returns (LaunchParams memory) {
        q.snipeList = new address[](i + 1);
        q.snipeList[0] = RELAYER;
        if (i == 1) q.snipeList[1] = address(0x5101);
        return q;
    }

    /// @notice R-POR-13 relayer, the opening buy: its amount, its recipient, `minTokensOut`.
    function test_R_POR_13_relayerChangesOpeningBuy() public {
        _eachPath(_chOpening, 3);
    }

    function _chOpening(LaunchParams memory q, uint256 i) internal pure returns (LaunchParams memory) {
        if (i == 0) q.openingBuyQuote += 1;
        if (i == 1) q.openingBuyRecipient = RELAYER;
        if (i == 2) q.minTokensOut = 1;
        return q;
    }

    /// @notice R-POR-13 relayer, the bounds: `maxSeedQuote`, `maxLaunchFee`, `deadline`.
    function test_R_POR_13_relayerChangesBounds() public {
        _eachPath(_chBounds, 3);
    }

    function _chBounds(LaunchParams memory q, uint256 i) internal pure returns (LaunchParams memory) {
        if (i == 0) q.maxSeedQuote += 1;
        if (i == 1) q.maxLaunchFee += 1;
        if (i == 2) q.deadline -= 1;
        return q;
    }

    /// @notice R-POR-13 relayer, the signer: the relayer names itself (or anyone) as `d.signer`, re-mining the hook
    ///         salt for that creator, with the creator's signature. Both paths refuse; and a zero signer is refused.
    function test_R_POR_13_relayerChangesSigner() public {
        _setFee(2e6);
        for (uint256 path; path < 2; ++path) {
            address quote = path == 0 ? USDC : quotes[0];
            _fundSigner(quote);
            LaunchParams memory s = _sp(quote);
            PermitData memory d = _permit(s);
            LaunchParams memory q = _copy(s);
            _finalize(q, RELAYER);
            PermitData memory dr = PermitData(RELAYER, d.nonce, d.signature);
            _relay(q, dr, _sigError(quote));
            PermitData memory dz = PermitData(address(0), d.nonce, d.signature);
            _relay(s, dz, abi.encodeWithSelector(IArgusV6Portal.ZeroAddress.selector));
        }
    }

    /// @notice R-POR-13 replay: a signature over the same params for ANOTHER Portal, or on another chain id, is refused
    ///         (the digest binds `block.chainid` and the Portal; EIP-3009 and Permit2 bind their own domains too).
    function test_R_POR_13_crossPortalAndCrossChainReplay() public {
        _setFee(2e6);
        for (uint256 path; path < 2; ++path) {
            address quote = path == 0 ? USDC : quotes[0];
            _fundSigner(quote);
            LaunchParams memory s = _sp(quote);
            (, uint256 total) = _digest(s, signer);
            // Signed for another Portal address (same params, same chain).
            bytes32 other = _digestOf(s, address(0xB0B0CAFE), signer, total);
            PermitData memory d;
            d.signer = signer;
            if (quote == USDC) {
                d.signature = _sign3009(SIGNER_PK, USDC, address(portal), total, s.deadline, other);
            } else {
                d.nonce = 77;
                address[] memory t = new address[](2);
                uint256[] memory a = new uint256[](2);
                (t[0], a[0], t[1], a[1]) = (quote, total, USDC, s.maxLaunchFee);
                d.signature =
                    _signPermit2(SIGNER_PK, address(portal), t, a, 77, s.deadline, _witness(other), WITNESS_TYPE_STRING);
            }
            _relay(s, d, _sigError(quote));
            // Signed on chain 5042, submitted on this chain.
            uint256 here = vm.getChainId();
            vm.chainId(5042);
            PermitData memory d2 = _permit(s);
            vm.chainId(here);
            _relay(s, d2, _sigError(quote));
        }
    }

    // ================================================================ used, expired, wrong `to`, wrong nonce (USDC)
    /// @notice R-POR-13, EIP-3009 failures, each a revert with nothing moved:
    ///         - a second submission of a launched authorization (refused at step 3, the nonce is spent anyway);
    ///         - an authorization the signer CANCELLED (EIP-3009 `cancelAuthorization` on the launch digest);
    ///         - expired: at `p.deadline` exactly the step-0 deadline passes but EIP-3009's `validBefore` is strict;
    ///           after it, `LaunchExpired`;
    ///         - signed to another `to`, with another nonce, or for another value.
    function test_R_POR_13_usdcUsedCancelledExpiredWrongToNonceValue() public {
        _fundSigner(USDC);
        // Used.
        LaunchParams memory p = _sp(USDC);
        PermitData memory d = _permit(p);
        vm.prank(RELAYER, RELAYER);
        portal.launchWithPermit(p, d);
        _relay(p, d, abi.encodeWithSelector(IArgusV6Portal.TokenSaltUsed.selector));
        // Cancelled.
        LaunchParams memory c = _sp(USDC);
        PermitData memory dc = _permit(c);
        (bytes32 dg, uint256 total) = _digest(c, signer);
        bytes32 cancelHash = keccak256(abi.encode(keccak256("CancelAuthorization(address authorizer,bytes32 nonce)"), signer, dg));
        MockUsdc3009(USDC).cancelAuthorization(
            signer, dg, _sig(SIGNER_PK, keccak256(abi.encodePacked("\x19\x01", MockUsdc3009(USDC).DOMAIN_SEPARATOR(), cancelHash)))
        );
        _relay(c, dc, abi.encodeWithSelector(MockUsdc3009.AuthorizationUsed.selector));
        // Expired.
        uint256 t0 = vm.getBlockTimestamp();
        vm.warp(c.deadline);
        LaunchParams memory e = _sp(USDC); // deadline = now + 1 hour
        PermitData memory de = _permit(e);
        vm.warp(e.deadline);
        _relay(e, de, abi.encodeWithSelector(MockUsdc3009.AuthorizationExpired.selector));
        vm.warp(e.deadline + 1);
        _relay(e, de, abi.encodeWithSelector(IArgusV6Portal.LaunchExpired.selector));
        vm.warp(t0);
        // Wrong `to`, wrong nonce, wrong value.
        LaunchParams memory w = _sp(USDC);
        (dg, total) = _digest(w, signer);
        PermitData memory dw = PermitData(signer, 0, _sign3009(SIGNER_PK, USDC, RELAYER, total, w.deadline, dg));
        _relay(w, dw, abi.encodeWithSelector(MockUsdc3009.InvalidSignature.selector));
        dw.signature = _sign3009(SIGNER_PK, USDC, address(portal), total, w.deadline, keccak256("another nonce"));
        _relay(w, dw, abi.encodeWithSelector(MockUsdc3009.InvalidSignature.selector));
        dw.signature = _sign3009(SIGNER_PK, USDC, address(portal), total - 1, w.deadline, dg);
        _relay(w, dw, abi.encodeWithSelector(MockUsdc3009.InvalidSignature.selector));
        assertEq(IERC20(USDC).balanceOf(address(portal)), 0);
    }

    // ================================================================ Permit2: used nonce, wrong spender / type, expired
    /// @notice R-POR-13, the Permit2 equivalents: a Permit2 nonce already used by an earlier launch is refused
    ///         (`InvalidNonce`) even over new params; a signature for another spender, or with another witness type
    ///         string, is refused (`InvalidSigner`); past `p.deadline` the launch is `LaunchExpired`.
    function test_R_POR_13_permit2UsedNonceWrongSpenderWrongTypeExpired() public {
        _fundSigner(quotes[0]);
        LaunchParams memory p = _sp(quotes[0]);
        PermitData memory d = _permit(p);
        vm.prank(RELAYER, RELAYER);
        portal.launchWithPermit(p, d);
        // Same Permit2 nonce, new launch.
        LaunchParams memory n = _sp(quotes[0]);
        PermitData memory dn = _permit(n);
        (bytes32 dg, uint256 total) = _digest(n, signer);
        address[] memory t = new address[](1);
        uint256[] memory a = new uint256[](1);
        (t[0], a[0]) = (quotes[0], total);
        dn.nonce = d.nonce;
        dn.signature = _signPermit2(SIGNER_PK, address(portal), t, a, d.nonce, n.deadline, _witness(dg), WITNESS_TYPE_STRING);
        _relay(n, dn, abi.encodeWithSelector(P2_INVALID_NONCE));
        // Another spender.
        PermitData memory ds = _permit(n);
        ds.signature = _signPermit2(SIGNER_PK, RELAYER, t, a, ds.nonce, n.deadline, _witness(dg), WITNESS_TYPE_STRING);
        _relay(n, ds, abi.encodeWithSelector(P2_INVALID_SIGNER));
        // Another witness type string.
        ds.signature = _signPermit2(
            SIGNER_PK,
            address(portal),
            t,
            a,
            ds.nonce,
            n.deadline,
            _witness(dg),
            "ArgusV6LaunchWitness witness)ArgusV6LaunchWitness(bytes32 digest)TokenPermissions(address token,uint256 amount)"
        );
        _relay(n, ds, abi.encodeWithSelector(P2_INVALID_SIGNER));
        // Expired.
        PermitData memory de = _permit(n);
        vm.warp(n.deadline + 1);
        _relay(n, de, abi.encodeWithSelector(IArgusV6Portal.LaunchExpired.selector));
    }

    // ================================================================ Permit2: a nonce the signer cancelled
    /// @notice R-POR-13, the Permit2 counterpart of the USDC path's cancelled authorization (10-08 implementation
    ///         review, item 8): the signer cancels a signed, unused Permit2 nonce with Permit2's own
    ///         `invalidateUnorderedNonces` (its word and bit); relayed afterwards, that launch is refused `InvalidNonce`
    ///         and nothing moves. The cancel is exact: a fresh nonce in the SAME 256-nonce word, signed over the same
    ///         params, still launches.
    function test_R_POR_13_permit2CancelledNonceRefused() public {
        address quote = quotes[0];
        _fundSigner(quote);
        LaunchParams memory p = _sp(quote);
        PermitData memory d = _permit(p);
        assertEq(d.nonce >> 8, (d.nonce + 1) >> 8, "the next nonce shares the word (test premise)");
        vm.prank(signer);
        ISignatureTransfer(PERMIT2).invalidateUnorderedNonces(d.nonce >> 8, uint256(1) << (d.nonce & 0xff));
        uint256 balQ = IERC20(quote).balanceOf(signer);
        uint256 balU = IERC20(USDC).balanceOf(signer);
        uint256 launchesBefore = portal.launchCount();
        _relay(p, d, abi.encodeWithSelector(P2_INVALID_NONCE));
        assertEq(IERC20(quote).balanceOf(signer), balQ, "nothing moved (quote)");
        assertEq(IERC20(USDC).balanceOf(signer), balU, "nothing moved (USDC)");
        assertEq(IERC20(quote).balanceOf(address(portal)), 0);
        assertEq(portal.launchCount(), launchesBefore, "no launch");
        // The same launch under the next nonce of the same word: only the cancelled bit is spent.
        PermitData memory d2 = _permit(p);
        assertEq(d2.nonce, d.nonce + 1);
        vm.prank(RELAYER, RELAYER);
        portal.launchWithPermit(p, d2);
        assertEq(portal.launchCount(), launchesBefore + 1, "the next nonce launches");
    }

    // ================================================================ no fallback, no `permit`
    /// @notice R-POR-13: a wallet with a LARGE STANDING approval to the Portal cannot be launched for by anyone else.
    ///         - `launchWithPermit` naming it as signer with someone else's signature: refused on both paths;
    ///         - a valid Permit2 signature from a wallet that approved only the Portal (not Permit2): Permit2's transfer
    ///           fails, the Portal's allowance is never used;
    ///         - plain `launch` by a stranger pulls from the stranger (who has nothing), never from the wallet.
    ///         The wallet's balances and allowances are unchanged throughout.
    function test_R_POR_13_standingApprovalNeverUsed() public {
        MockERC20D(USDC).mint(signer, 1e12);
        MockERC20D(quotes[0]).mint(signer, 1e30);
        vm.startPrank(signer);
        IERC20(USDC).approve(address(portal), type(uint256).max);
        IERC20(quotes[0]).approve(address(portal), type(uint256).max);
        vm.stopPrank();
        uint256 strangerPk = 0x57A7;
        for (uint256 path; path < 2; ++path) {
            address quote = path == 0 ? USDC : quotes[0];
            LaunchParams memory p = _sp(quote);
            PermitData memory forged = _permit(p);
            forged.signature = _sig(strangerPk, keccak256("anything"));
            _relay(p, forged, _sigError(quote));
            if (quote != USDC) {
                // The wallet's own valid Permit2 signature, but no approval to Permit2: no fallback to the allowance.
                PermitData memory valid = _permit(p);
                vm.prank(RELAYER, RELAYER);
                vm.expectRevert(bytes("TRANSFER_FROM_FAILED"));
                portal.launchWithPermit(p, valid);
            }
            // Plain launch by a stranger: the stranger is the creator and the payer (and has nothing).
            LaunchParams memory s = _copy(p);
            _finalize(s, RELAYER);
            vm.prank(RELAYER, RELAYER);
            vm.expectRevert(IArgusV6Portal.SeedFailed.selector);
            portal.launch(s);
        }
        assertEq(IERC20(USDC).balanceOf(signer), 1e12);
        assertEq(IERC20(quotes[0]).balanceOf(signer), 1e30);
        assertEq(IERC20(USDC).allowance(signer, address(portal)), type(uint256).max);
    }

    /// @notice R-POR-13: EIP-2612 `permit` is NOT accepted for launches. The signer's VALID 2612 permit (spender the
    ///         Portal, the exact value) handed over as the launch signature is refused; the token's permit nonce is not
    ///         consumed and no allowance appears. The Portal has no entry that takes a `permit`.
    function test_R_POR_13_noEip2612PermitPath() public {
        _fundSigner(USDC);
        LaunchParams memory p = _sp(USDC);
        (, uint256 total) = _digest(p, signer);
        MockUsdc3009 u = MockUsdc3009(USDC);
        bytes32 h = keccak256(abi.encode(u.PERMIT_TYPEHASH(), signer, address(portal), total, u.nonces(signer), p.deadline));
        bytes memory permitSig = _sig(SIGNER_PK, keccak256(abi.encodePacked("\x19\x01", u.DOMAIN_SEPARATOR(), h)));
        _relay(p, PermitData(signer, 0, permitSig), abi.encodeWithSelector(MockUsdc3009.InvalidSignature.selector));
        assertEq(u.nonces(signer), 0, "the 2612 permit was never used");
        assertEq(IERC20(USDC).allowance(signer, address(portal)), 0);
        // No `permit`-style entry point exists on the Portal (and it has no fallback).
        (bool ok,) = address(portal).call(
            abi.encodeWithSignature(
                "launchWithPermit((string,string,bytes32,bytes32,bytes32,uint16,uint16,uint16[4],address,(uint8,address,(address,uint16)[],bytes32,uint256),address[],uint256,address,uint256,(uint16,uint32,uint32,uint16),uint256,bytes32,uint256,uint256),uint256,uint8,bytes32,bytes32)"
            )
        );
        assertFalse(ok);
    }

    // ================================================================ gas (§9.2 v2.13, Q-D7)
    /// @notice §9.2 (v2.13, Q-D7): launch gas through `launchWithPermit`, typical and the worst case the Portal allows:
    ///         a 64-byte name and 16-byte symbol, 25 snipe entries, a 10-leg split, an opening buy, a launch fee, the
    ///         Permit2 batch path. Hard ceiling: <= 15M and <= 50% of Arc's block gas limit (30,000,000 measured on the
    ///         fork, `ArgusV6P1dFork.t.sol`).
    function test_launchGasWithPermit() public {
        // Typical, USDC.
        _fundSigner(USDC);
        LaunchParams memory p = _sp(USDC);
        PermitData memory d = _permit(p);
        vm.prank(RELAYER, RELAYER);
        uint256 g = gasleft();
        portal.launchWithPermit(p, d);
        g -= gasleft();
        emit log_named_uint("launchWithPermit gas, typical (USDC, EIP-3009, WALLET, opening buy)", g);
        assertLt(g, 12_000_000);

        // Worst case.
        _setFee(5e6);
        _fundSigner(quotes[5]);
        LaunchParams memory w = _sp(quotes[5]);
        w.name = "0123456789012345678901234567890123456789012345678901234567890123";
        w.symbol = "0123456789ABCDEF";
        w.snipeList = new address[](25);
        for (uint256 i; i < 25; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast)
            w.snipeList[i] = address(uint160(0x5100 + i));
        }
        w.payout.mode = PayoutMode.SPLIT;
        w.payout.wallet = address(0);
        w.payout.split = new SplitLeg[](10);
        for (uint256 i; i < 10; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast)
            w.payout.split[i] = SplitLeg(address(uint160(0xA000 + i)), 1_000);
        }
        _finalize(w, signer);
        PermitData memory dw = _permit(w);
        vm.prank(RELAYER, RELAYER);
        g = gasleft();
        portal.launchWithPermit(w, dw);
        g -= gasleft();
        emit log_named_uint("launchWithPermit gas, worst case (64/16-byte name/symbol, 25 snipes, 10-leg split, opening buy, fee, Permit2 batch)", g);
        assertLe(g, 15_000_000, "Q-D7: <= 15M and <= 50% of Arc's 30M block gas limit");
    }

    // ================================================================ the dev lock (Vesting vault V2)
    /// @notice Vesting vault V2 (rulings E10 overridden, E12 amended): a dev lock through BOTH permit paths (USDC
    ///         EIP-3009; Permit2 batch with a launch fee), at lockBps 1, 5,000 and 10,000. The split is exact, the
    ///         beneficiary is the signed `openingBuyRecipient`, the Portal ends with no token and no allowance to the
    ///         vault, `OpeningBuy` is unchanged and the vault's `Locked` names the Portal as depositor. The signer
    ///         pays exactly what it signed: a lock moves tokens the opening buy already bought (no new amount).
    ///         Cites R-VV-13 (spec v2.30 §6.13).
    function test_VestingVault_devLockBothPermitPaths() public {
        _setFee(2e6);
        uint16[3] memory bpsCases = [uint16(1), 5_000, 10_000];
        for (uint256 path; path < 2; ++path) {
            address quote = path == 0 ? USDC : quotes[0];
            _fundSigner(quote);
            for (uint256 i; i < 3; ++i) {
                LaunchParams memory s = _sp(quote);
                s.devLock = DevLock(bpsCases[i], 30 days, 7 days, 10);
                _finalize(s, signer);
                _permitLockCase(s);
            }
        }
    }

    function _permitLockCase(LaunchParams memory s) internal {
        PermitData memory d = _permit(s);
        uint256 locksBefore = vault.lockCountOf(RECIP);
        vm.recordLogs();
        vm.prank(RELAYER, RELAYER);
        address token = portal.launchWithPermit(s, d);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(creatorRegistry.creatorOfRecord(token), signer);
        (address recipient, uint256 quoteIn, uint256 out) = _openingBuyLog(logs, token);
        assertEq(recipient, RECIP, "OpeningBuy.recipient unchanged");
        assertEq(quoteIn, s.openingBuyQuote);
        uint256 locked = out * s.devLock.lockBps / 10_000;
        IERC20 t = IERC20(token);
        assertEq(t.balanceOf(RECIP), out - locked, "the rest, liquid, to the recipient");
        assertEq(t.balanceOf(address(vault)), locked, "the locked part, in the vault");
        assertEq(t.balanceOf(address(portal)), 0);
        assertEq(t.allowance(address(portal), address(vault)), 0, "the allowance ends at 0");
        LockedLog_ memory e = _lockedLog(logs);
        assertTrue(e.found);
        assertEq(e.token, token);
        assertEq(e.beneficiary, RECIP, "beneficiary = the signed openingBuyRecipient, never the relayer");
        assertEq(e.depositor, address(portal));
        assertEq(e.amount, locked);
        assertEq(vault.lockCountOf(RECIP), locksBefore + 1);
        assertEq(vault.lockCountOf(RELAYER), 0);
    }

    /// @notice R-POR-13 relayer, the dev lock (Vesting vault V2): `devLock` is part of the signed `p`, so a relayer can
    ///         neither ADD a lock to an unlocked launch nor change ANY field of a signed lock (lockBps included) nor
    ///         REMOVE it; both paths refuse with the signature error, and the signed launch still goes through.
    ///         Cites R-VV-13 (spec v2.30 §6.13).
    function test_R_POR_13_relayerChangesDevLock() public {
        // Adding a lock to a signed launch without one.
        _eachPath(_chDevLockAdd, 2);
        // Changing or removing a signed lock.
        for (uint256 path; path < 2; ++path) {
            address quote = path == 0 ? USDC : quotes[0];
            _fundSigner(quote);
            LaunchParams memory s = _sp(quote);
            s.devLock = DevLock(5_000, 30 days, 7 days, 10);
            _finalize(s, signer);
            PermitData memory d = _permit(s);
            for (uint256 i; i < 7; ++i) {
                LaunchParams memory q = _chDevLock(_copy(s), i);
                _relay(q, d, _sigError(q.quote));
            }
            vm.recordLogs();
            vm.prank(RELAYER, RELAYER);
            address token = portal.launchWithPermit(s, d);
            LockedLog_ memory e = _lockedLog(vm.getRecordedLogs());
            assertEq(e.token, token);
            assertEq(e.beneficiary, RECIP);
            assertEq(e.count, 10, "the signed schedule, exactly");
        }
    }

    function _chDevLockAdd(LaunchParams memory q, uint256 i) internal pure returns (LaunchParams memory) {
        q.devLock = i == 0 ? DevLock(10_000, 30 days, 7 days, 10) : DevLock(1, 7 days, 0, 1);
        return q;
    }

    function _chDevLock(LaunchParams memory q, uint256 i) internal pure returns (LaunchParams memory) {
        if (i == 0) q.devLock.lockBps = 4_999;
        if (i == 1) q.devLock.lockBps = 10_000;
        if (i == 2) q.devLock.firstUnlockAfter += 1;
        if (i == 3) q.devLock.interval += 1;
        if (i == 4) q.devLock.count = 9;
        if (i == 5) q.devLock = DevLock(0, 0, 0, 0); // removed
        if (i == 6) q.openingBuyRecipient = RELAYER; // the beneficiary, through its only field
        return q;
    }

    /// @notice Vesting vault V2 gas through `launchWithPermit` (§9.2 Q-D7 ceiling 15,000,000): the worst case of
    ///         `test_launchGasWithPermit` (64/16-byte name/symbol, 25 snipes, a 10-leg split, an opening buy, a launch
    ///         fee, the Permit2 batch) with a 100% and a 50% dev lock (type b, 260 tranches). Logged for the report.
    ///         Cites R-VV-13 (spec v2.30 §6.13).
    function test_VestingVault_devLockLaunchGasWithPermit() public {
        _setFee(5e6);
        _fundSigner(quotes[5]);
        uint16[2] memory bpsCases = [uint16(10_000), 5_000];
        for (uint256 k; k < 2; ++k) {
            LaunchParams memory w = _sp(quotes[5]);
            w.name = "0123456789012345678901234567890123456789012345678901234567890123";
            w.symbol = "0123456789ABCDEF";
            w.snipeList = new address[](25);
            for (uint256 i; i < 25; ++i) {
                // forge-lint: disable-next-line(unsafe-typecast)
                w.snipeList[i] = address(uint160(0x5100 + i));
            }
            w.payout.mode = PayoutMode.SPLIT;
            w.payout.wallet = address(0);
            w.payout.split = new SplitLeg[](10);
            for (uint256 i; i < 10; ++i) {
                // forge-lint: disable-next-line(unsafe-typecast)
                w.payout.split[i] = SplitLeg(address(uint160(0xA000 + i)), 1_000);
            }
            w.devLock = DevLock(bpsCases[k], 1 days, 7 days, 260);
            _finalize(w, signer);
            PermitData memory dw = _permit(w);
            vm.prank(RELAYER, RELAYER);
            uint256 g = gasleft();
            portal.launchWithPermit(w, dw);
            g -= gasleft();
            emit log_named_uint(
                k == 0
                    ? "launchWithPermit gas, worst case + 100% dev lock"
                    : "launchWithPermit gas, worst case + 50% dev lock",
                g
            );
            assertLe(g, 15_000_000);
        }
    }
}
