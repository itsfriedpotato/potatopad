// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {IArgusV6Escrow} from "../../src/interfaces/IArgusV6Escrow.sol";
import {EscrowBinding, Lane, PayoutMode, VenueKind} from "../../src/types/ArgusV6Types.sol";
import {MockERC20D, MockBlocklistToken} from "../p1a/mocks/MockTokens.sol";
import {P1bBase} from "./P1bBase.sol";
import {MockReentrantQuote} from "./mocks/P1bMocks.sol";

/// @notice A contract payee / caller: claims must work for contracts (no tx.origin, EOA or signature check).
contract ContractCaller {
    function claim(IArgusV6Escrow e) external returns (uint256) {
        return e.claimCreator();
    }
}

/// @notice Opens one PoolManager unlock and runs an escrow payout inside it (the already-unlocked R-ESC-2 path).
contract UnlockedRunner is IUnlockCallback {
    IPoolManager immutable pm;
    address target;
    bytes data;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    function run(address target_, bytes calldata data_) external {
        target = target_;
        data = data_;
        pm.unlock("");
    }

    function unlockCallback(bytes calldata) external returns (bytes memory) {
        (bool ok, bytes memory ret) = target.call(data);
        if (!ok) {
            assembly {
                revert(add(ret, 0x20), mload(ret))
            }
        }
        return "";
    }
}

/// @notice ArgusV6Escrow unit tests on a fresh v4-core PoolManager: R-ESC-1 ... R-ESC-9 (with R-CR-1b / R-CR-7 activity
///         reporting and the P2/P3/P4 mocks). Invariants served: I-3, I-4, I-11 (no settlement can revert a Safe
///         action), G3.
contract ArgusV6EscrowTest is P1bBase {
    address constant ALICE = address(0xA11CE);
    address constant BOB = address(0xB0B);
    address constant KEEPER = address(0x4EE9);
    address constant NEWW = address(0x9E3);

    uint256 id;

    function setUp() public override {
        super.setUp();
        id = uint256(uint160(address(quote)));
    }

    // ================================================================ bind (§5 step 7)
    /// @notice §5 step 7: one-shot, Portal-only; allocation sums to 10,000; the dividend share must be exact (§5 step 3);
    ///         funded executor lanes need an executor; `sharesHash` pins the split.
    function test_bindValidation() public {
        vm.expectRevert(ArgusV6Escrow.AlreadyBound.selector);
        escrow.bind(_binding());

        ArgusV6Escrow e = new ArgusV6Escrow(address(this), IPoolManager(address(pm)));
        EscrowBinding memory b = _binding();
        vm.prank(ALICE);
        vm.expectRevert(ArgusV6Escrow.NotPortal.selector);
        e.bind(b);
        b.alloc = [uint16(2_000), 2_000, 2_000, 2_000, 1_999];
        vm.expectRevert(ArgusV6Escrow.SharesInvalid.selector);
        e.bind(b);
        b.alloc = [uint16(1_999), 2_000, 2_001, 2_000, 2_000]; // 7,000 x 2,001 = 14,007,000: not divisible by 10,000
        vm.expectRevert(ArgusV6Escrow.DividendShareNotExact.selector);
        e.bind(b);
        b = _binding();
        b.laneExecutor = address(0);
        vm.expectRevert(ArgusV6Escrow.ExecutorNotWired.selector);
        e.bind(b);
        b.alloc = [uint16(5_000), 0, 5_000, 0, 0];
        e.bind(b); // no funded executor lane: no executor needed
        assertEq(e.dividendShareBps(), 3_500);

        assertEq(escrow.dividendShareBps(), 1_400);
        assertEq(escrow.sharesHash(), keccak256(abi.encode(address(quote), treasuryBps, alloc)));
    }

    // ================================================================ R-ESC-1, R-ESC-9
    /// @notice R-ESC-1: receipts are balance-derived over ERC-20 + 6909 + every drawn/paid counter + reclassified. With
    ///         no eligible holder, the dividend slice is reclassified to the router, and the escrow still sees the whole
    ///         fee as receipts (reclassified is an already-drawn dividend term). Lane entitlements = share x receipts.
    function test_R_ESC_1_receiptsBalanceDerivedWithReclassified() public {
        uint256 r = _book(1_000_000, 50_000);
        assertEq(r, 140_000, "1,400 bps of the fee, nobody eligible");
        assertEq(_claims(address(escrow)), 860_000);
        assertEq(_claims(ROUTER), 50_000 + 140_000);
        assertEq(quote.balanceOf(address(escrow)), 0, "fees are 6909 claims, not ERC-20 (the hook books by mint, P1c)");
        assertEq(escrow.receipts(), 1_000_000);
        assertEq(escrow.owedTreasury(), 300_000);
        assertEq(escrow.creatorAccrued(), 140_000);
        assertEq(escrow.laneBudget(Lane.BURN), 140_000);
        assertEq(escrow.laneAccrued(Lane.DIVIDENDS), 140_000);
        assertEq(escrow.dividendSpent(), 140_000, "the reclassified slice is the dividend lane's spending");
        assertEq(_surplus(), 0);
    }

    /// @notice R-ESC-1: the coverage check includes the reclassified term - a mis-wired accrual (more dividend than the
    ///         lane's share) stops at `ClaimCoverageMismatch` instead of eating the other lanes.
    function test_R_ESC_1_claimCoverageMismatch() public {
        _give(ALICE, 1e18);
        _book(1_000_000, 0); // 140,000 accrued to Alice, covered exactly
        vm.prank(address(hook));
        token.accrueQuoteReward(1_000); // quote the escrow never received (more than the ledger's flooring dust)
        vm.expectRevert(IArgusV6Escrow.ClaimCoverageMismatch.selector);
        vm.prank(ALICE);
        escrow.claimDividends();
    }

    /// @notice R-ESC-9 / R-ESC-1: donations (ERC-20 or 6909) are not special-cased: split as income across the lanes,
    ///         the named `surplus` term of the identity.
    function test_R_ESC_9_donationsAreIncome() public {
        _book(1_000_000, 0);
        quote.mint(address(escrow), 100_000);
        assertEq(escrow.receipts(), 1_100_000);
        assertEq(escrow.owedTreasury(), 330_000);
        assertEq(escrow.laneBudget(Lane.LOCK), 154_000);
        assertEq(_surplus(), 100_000);
        // A 6909 donation counts the same way.
        _mintClaimsTo(address(escrow), 10_000);
        assertEq(escrow.receipts(), 1_110_000);
        assertEq(_surplus(), 110_000);
    }

    // ================================================================ R-ESC-2
    /// @notice R-ESC-2 (locked path): a payout redeems ONLY the shortfall: the escrow's own unlock -> burn + take.
    function test_R_ESC_2_redeemsOnlyShortfallLocked() public {
        _book(1_000_000, 0);
        quote.mint(address(escrow), 30_000); // ERC-20 on hand: 30,000; owed treasury now 309,000
        uint256 claimsBefore = _claims(address(escrow));
        escrow.pushTreasury(); // 6909 transfer, no redemption at all
        assertEq(_claims(address(escrow)), claimsBefore - 309_000);
        assertEq(quote.balanceOf(address(escrow)), 30_000);
        // A creator claim (144,200 = 20% of 721,000) with 30,000 on hand redeems exactly 114,200.
        uint256 owed = escrow.creatorAccrued();
        claimsBefore = _claims(address(escrow));
        vm.prank(KEEPER);
        assertEq(escrow.claimCreator(), owed);
        assertEq(claimsBefore - _claims(address(escrow)), owed - 30_000, "burned only the shortfall");
        assertEq(quote.balanceOf(address(escrow)), 0);
        assertEq(quote.balanceOf(CREATOR), owed);
        assertEq(pm.exttload(0xc090fc4683624cfc3884e9d8de5eca132f2d0ec062aff75d43c0465d5ceeab23), bytes32(0), "locked again");
    }

    /// @notice R-ESC-2 (already-unlocked path, E3b in a unit setting): inside SOMEONE ELSE's unlock the escrow burns
    ///         then takes directly; the deltas net to zero, so the outer unlock settles. Two payouts under one unlock.
    function test_R_ESC_2_burnThenTakeInsideAnotherUnlock() public {
        registry.setIdentity(address(token), "x", 42);
        _book(1_000_000, 0);
        uint256 owed = escrow.identityOwed();
        assertEq(owed, 140_000);
        IArgusV6Escrow[] memory es = new IArgusV6Escrow[](2);
        es[0] = IArgusV6Escrow(address(escrow));
        es[1] = IArgusV6Escrow(address(escrow));
        uint256[] memory amounts = new uint256[](2);
        amounts[0] = 100_000;
        amounts[1] = 40_000;
        identity.payManyInOneUnlock(es, ALICE, amounts);
        assertEq(quote.balanceOf(ALICE), 140_000);
        assertEq(_claims(address(escrow)), 860_000 - 140_000);
        assertEq(escrow.identityOwed(), 0);
        // The same call from a caller that is NOT in an unlock goes through the locked path.
        _book(1_000_000, 0);
        identity.pay(IArgusV6Escrow(address(escrow)), BOB, 140_000);
        assertEq(quote.balanceOf(BOB), 140_000);
    }

    /// @notice R-ESC-2: `unlockCallback` accepts only the PoolManager, and only while `_ensureLiquid` expects it (a
    ///         one-shot flag), so nobody can make the escrow burn its claims on demand.
    function test_R_ESC_2_unlockCallbackGuards() public {
        _book(1_000_000, 0);
        vm.expectRevert(ArgusV6Escrow.NotPoolManager.selector);
        escrow.unlockCallback(abi.encode(uint256(1)));
        vm.prank(address(pm));
        vm.expectRevert(ArgusV6Escrow.UnexpectedCallback.selector);
        escrow.unlockCallback(abi.encode(uint256(1)));
        // Through a real unlock opened by someone else: the PoolManager calls the escrow's callback? No - it calls the
        // opener's. The opener cannot route PoolManager calls to the escrow's callback, and a direct call is refused.
        UnlockedRunner runner = new UnlockedRunner(IPoolManager(address(pm)));
        vm.expectRevert(ArgusV6Escrow.NotPoolManager.selector);
        runner.run(address(escrow), abi.encodeCall(escrow.unlockCallback, (abi.encode(uint256(1)))));
        assertEq(_claims(address(escrow)), 860_000);
    }

    // ================================================================ R-ESC-3
    /// @notice R-ESC-3: `pushTreasury` is permissionless and pays treasury + `poolForfeitRaw` to the router: 6909
    ///         `transfer` first (no unlock) up to the 6909 balance, ERC-20 for the remainder. `TreasuryPushed(amount,
    ///         poolForfeit)`. A second push with nothing owed is a no-op.
    function test_R_ESC_3_pushTreasury6909FirstThenErc20() public {
        _book(1_000_000, 0);
        uint256 routerClaims = _claims(ROUTER);
        vm.expectEmit(address(escrow));
        emit IArgusV6Escrow.TreasuryPushed(300_000, 0);
        vm.prank(KEEPER);
        escrow.pushTreasury();
        assertEq(_claims(ROUTER), routerClaims + 300_000);
        assertEq(escrow.treasuryPaid(), 300_000);
        assertEq(escrow.owedTreasury(), 0);
        escrow.pushTreasury();
        assertEq(escrow.treasuryPaid(), 300_000);

        // Drain the 6909 claims (creator + executor lanes) so that the next push needs ERC-20 for its remainder.
        executor.draw(IArgusV6Escrow(address(escrow)), 140_000, Lane.BURN);
        executor.draw(IArgusV6Escrow(address(escrow)), 140_000, Lane.LIQUIDITY);
        executor.draw(IArgusV6Escrow(address(escrow)), 140_000, Lane.LOCK);
        escrow.claimCreator();
        assertEq(_claims(address(escrow)), 0);
        quote.mint(address(escrow), 1_000); // a donation: 300 to the treasury
        routerClaims = _claims(ROUTER);
        uint256 routerErc20 = quote.balanceOf(ROUTER);
        escrow.pushTreasury();
        assertEq(_claims(ROUTER), routerClaims);
        assertEq(quote.balanceOf(ROUTER), routerErc20 + 300);
        assertEq(_surplus(), 1_000);
    }

    /// @notice R-ESC-3 + R-TOK-5: a marked pool's forfeited rewards reach the router through `pushTreasury`, counted in
    ///         the R-ESC-1 identity as `poolForfeitPaid`.
    function test_R_ESC_3_poolForfeitPushed() public {
        _give(ALICE, 1e18);
        _give(BOB, 1e18); // BOB plays a DEX pool that is later marked
        _book(1_000_000, 0);
        // Mark BOB the way markPool does (Portal-free route for a unit test: forfeit = BOB's pending).
        uint256 forfeit = token.pendingOf(BOB);
        assertGt(forfeit, 0);
        _markAsPool(BOB);
        assertEq(token.poolForfeitRaw(), forfeit);
        vm.expectEmit(address(escrow));
        emit IArgusV6Escrow.TreasuryPushed(300_000, forfeit);
        escrow.pushTreasury();
        assertEq(escrow.poolForfeitPaid(), forfeit);
        assertEq(escrow.poolForfeitOwed(), 0);
        assertEq(_surplus(), 0);
        // Alice can still claim her half; coverage holds with the forfeit counted.
        vm.prank(ALICE);
        assertApproxEqAbs(escrow.claimDividends(), 70_000, 1);
    }

    // ================================================================ R-ESC-4, R-CR-7
    /// @notice R-ESC-4: WALLET `claimCreator()` is permissionless, pays the wallet, returns the amount, succeeds with
    ///         nothing owed and still emits `CreatorClaimed`; contracts may call. R-CR-7 / R-CR-1b: activity is
    ///         recorded for the wallet's self-claim and the creator of record's claim, never for a keeper.
    function test_R_ESC_4_claimCreatorWalletAndActivity() public {
        _book(1_000_000, 0);
        vm.expectEmit(address(escrow));
        emit IArgusV6Escrow.CreatorClaimed(address(token), 0, CREATOR, KEEPER, 140_000, false, false);
        vm.prank(KEEPER);
        assertEq(escrow.claimCreator(), 140_000);
        assertEq(quote.balanceOf(CREATOR), 140_000, "paid to the wallet, never the caller");
        assertEq(registry.markActiveCalls(address(token)), 0, "a keeper's push is not activity");

        // Zero owed: succeeds, returns 0, emits, and the wallet's self-claim counts.
        vm.expectEmit(address(escrow));
        emit IArgusV6Escrow.CreatorClaimed(address(token), 0, CREATOR, CREATOR, 0, true, true);
        vm.prank(CREATOR);
        assertEq(escrow.claimCreator(), 0);
        assertEq(registry.markActiveCalls(address(token)), 1);

        // Creator of record that is NOT the payee: its (zero) claim counts; fees still go to the payee.
        registry.setWallet(address(token), NEWW);
        _book(1_000_000, 0);
        vm.prank(CREATOR);
        assertEq(escrow.claimCreator(), 140_000);
        assertEq(quote.balanceOf(NEWW), 140_000);
        assertEq(registry.markActiveCalls(address(token)), 2);

        // A contract can claim and gets the amount back.
        _book(1_000_000, 0);
        ContractCaller cc = new ContractCaller();
        assertEq(cc.claim(IArgusV6Escrow(address(escrow))), 140_000);
    }

    /// @notice R-ESC-4 SPLIT: each leg claims its own entitlement `(accrued + carryIn) x bps / 10,000 - legDrawn`;
    ///         a leg's payee self-claim is activity (any one leg, CTO-A); WALLET-only `claimCreator` refuses a split.
    function test_R_ESC_4_splitLegs() public {
        _setSplit3(ALICE, BOB, NEWW);
        _book(1_000_000, 0); // creator lane 140,000 -> 70,000 / 42,000 / 28,000
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.WrongPayoutMode.selector, PayoutMode.SPLIT));
        escrow.claimCreator();
        vm.prank(BOB);
        assertEq(escrow.claimCreatorLeg(0, 1), 42_000);
        assertEq(registry.markActiveCalls(address(token)), 1, "a leg's self-claim");
        vm.prank(KEEPER);
        assertEq(escrow.claimCreatorLeg(0, 0), 70_000);
        assertEq(escrow.claimCreatorLeg(0, 2), 28_000);
        assertEq(escrow.claimCreatorLeg(0, 2), 0);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.BadLeg.selector, 3));
        escrow.claimCreatorLeg(0, 3);
        assertEq(quote.balanceOf(ALICE) + quote.balanceOf(BOB) + quote.balanceOf(NEWW), 140_000);
    }

    // ================================================================ R-ESC-5
    /// @notice R-ESC-5 (CTO, via the P2 registry's ctoApply): a CTO closes the epoch with NOTHING transferred; the old wallet's undrawn stays
    ///         pull-claimable forever (`claimCreator(oldEpoch)`); the winner gets only what accrues after.
    function test_R_ESC_5_ctoClosesEpochOldStaysPullable() public {
        _book(1_000_000, 0); // 140,000 to the old wallet
        uint256 balBefore = quote.balanceOf(address(escrow));
        uint256 claimsBefore = _claims(address(escrow));
        desk.approve(address(token), NEWW);
        assertEq(quote.balanceOf(address(escrow)), balBefore, "nothing transferred inside approve");
        assertEq(_claims(address(escrow)), claimsBefore);
        assertEq(escrow.currentEpoch(), 1);
        _book(1_000_000, 0); // 140,000 to the winner
        vm.prank(KEEPER);
        assertEq(escrow.claimCreator(0), 140_000);
        assertEq(quote.balanceOf(CREATOR), 140_000);
        assertEq(escrow.claimCreator(), 140_000);
        assertEq(quote.balanceOf(NEWW), 140_000);
        // An old payee claiming its old epoch is not current activity; the new creator of record is the winner.
        uint256 calls = registry.markActiveCalls(address(token));
        vm.prank(CREATOR);
        escrow.claimCreator(0);
        assertEq(registry.markActiveCalls(address(token)), calls);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.BadEpoch.selector, 2));
        escrow.claimCreator(2);
    }

    /// @notice R-ESC-5: recovery is per WALLET, not per config: `recoverLeg` moves leg i's address and its undrawn
    ///         balance with it, touches no other leg, and opens no epoch.
    function test_R_ESC_5_recoveryPerLegNoNewEpoch() public {
        _setSplit3(ALICE, BOB, NEWW);
        _book(1_000_000, 0);
        vm.prank(BOB);
        escrow.claimCreatorLeg(0, 1); // BOB drew 42,000
        _book(1_000_000, 0);
        registry.recoverLeg(address(token), 1, address(0xBEEF));
        assertEq(escrow.currentEpoch(), 0, "no new epoch");
        (address payee,, uint256 owed) = escrow.legOwed(0, 1);
        assertEq(payee, address(0xBEEF));
        assertEq(owed, 42_000, "the leg's undrawn followed it");
        (, , uint256 aliceOwed) = escrow.legOwed(0, 0);
        assertEq(aliceOwed, 140_000, "other legs untouched");
        escrow.claimCreatorLeg(0, 1);
        assertEq(quote.balanceOf(address(0xBEEF)), 42_000);
    }

    /// @notice R-ESC-5: identity reassign -> the undrawn stays with the original identity (`identityCarry`); migrate ->
    ///         it follows the new key into the next epoch; a CTO of an identity launch -> `identityCarry`.
    function test_R_ESC_5_identityReassignMigrateCto() public {
        registry.setIdentity(address(token), "x", 1);
        _book(1_000_000, 0);
        assertEq(escrow.identityOwed(), 140_000);
        // Migrate: follows the new key.
        registry.migrate(address(token), "github", 2);
        assertEq(escrow.currentEpoch(), 1);
        assertEq(escrow.identityCarry(), 0);
        assertEq(escrow.currentCarryIn(), 140_000);
        assertEq(escrow.identityOwed(), 140_000);
        _book(1_000_000, 0);
        assertEq(escrow.identityOwed(), 280_000);
        identity.pay(IArgusV6Escrow(address(escrow)), ALICE, 100_000);
        // Reassign to a wallet: the identity's undrawn goes to identityCarry; the wallet starts from zero.
        registry.reassignToWallet(address(token), BOB);
        assertEq(escrow.identityCarry(), 180_000);
        assertEq(escrow.identityOwed(), 180_000, "carry stays payable to the identity");
        _book(1_000_000, 0);
        assertEq(escrow.claimCreator(), 140_000);
        assertEq(quote.balanceOf(BOB), 140_000);
        identity.pay(IArgusV6Escrow(address(escrow)), ALICE, 180_000);
        assertEq(quote.balanceOf(ALICE), 280_000);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.IdentityOverdraw.selector, 1, 0));
        identity.pay(IArgusV6Escrow(address(escrow)), ALICE, 1);
        // reassign / migrate are identity-only.
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.WrongPayoutMode.selector, PayoutMode.WALLET));
        registry.migrate(address(token), "x", 3);

        // CTO of an identity launch: the old identity's undrawn goes to identityCarry.
        registry.setIdentity(address(token), "x", 9);
        _book(1_000_000, 0);
        uint256 lane = escrow.identityOwed();
        desk.approve(address(token), NEWW);
        assertEq(escrow.identityCarry(), lane);
        assertEq(escrow.identityOwed(), lane);
    }

    /// @notice R-ESC-5 (B5, IdentityClaims' emergency sweep, P3): the sweep moves carry + undrawn identity lane to any address, IdentityClaims
    ///         only, and never changes the config. `payIdentity` is IdentityClaims-only and bounded by what is owed.
    function test_R_ESC_5_emergencySweepAndIdentityAuth() public {
        registry.setIdentity(address(token), "x", 1);
        _book(1_000_000, 0);
        vm.expectRevert(ArgusV6Escrow.NotIdentityClaims.selector);
        escrow.payIdentity(ALICE, 1);
        vm.expectRevert(ArgusV6Escrow.NotIdentityClaims.selector);
        escrow.emergencySweepIdentity(ALICE);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.IdentityOverdraw.selector, 140_001, 140_000));
        identity.pay(IArgusV6Escrow(address(escrow)), ALICE, 140_001);
        assertEq(identity.sweep(IArgusV6Escrow(address(escrow)), address(0x5AFE5)), 140_000);
        assertEq(quote.balanceOf(address(0x5AFE5)), 140_000);
        assertEq(uint8(registry.configOf(address(token)).mode), uint8(PayoutMode.IDENTITY), "config untouched");
        assertEq(escrow.identityOwed(), 0);
        // Identity launches pay only through IdentityClaims.
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.WrongPayoutMode.selector, PayoutMode.IDENTITY));
        escrow.claimCreator();
    }

    // ================================================================ R-ESC-6
    /// @notice R-ESC-6: `claimDividends` (pull) and `claimDividendsFor(holder)` (push) pay the holder, never the caller;
    ///         both emit `DividendClaimed(holder, caller, amount)`; payout is the quote.
    function test_R_ESC_6_dividendsPullAndPush() public {
        _give(ALICE, 1e18);
        _give(BOB, 3e18);
        _book(1_000_000, 0); // 140,000 to holders, 1:3
        uint256 a = token.pendingOf(ALICE);
        vm.expectEmit(address(escrow));
        emit IArgusV6Escrow.DividendClaimed(ALICE, ALICE, a);
        vm.prank(ALICE);
        assertEq(escrow.claimDividends(), a);
        assertEq(quote.balanceOf(ALICE), a);
        uint256 b = token.pendingOf(BOB);
        vm.expectEmit(address(escrow));
        emit IArgusV6Escrow.DividendClaimed(BOB, KEEPER, b);
        vm.prank(KEEPER);
        assertEq(escrow.claimDividendsFor(BOB), b);
        assertEq(quote.balanceOf(BOB), b);
        assertEq(quote.balanceOf(KEEPER), 0);
        assertApproxEqAbs(a + b, 140_000, 2);
        vm.prank(ALICE);
        assertEq(escrow.claimDividends(), 0, "nothing owed: succeeds with 0");
        assertEq(_surplus(), 0);
    }

    // ================================================================ R-ESC-7
    /// @notice R-ESC-7: `drawBudget(amount, lane)` routes by the lane argument, only the snapshotted lane executor, only
    ///         BURN / LIQUIDITY / LOCK, never past the lane's budget; `refundBudget` decrements `drawn[lane]`, so receipts
    ///         are unchanged and nothing is re-split as income (B8). Events `ExecutorDraw` / `ExecutorRefund`.
    function test_R_ESC_7_drawAndRefundBudget() public {
        _book(1_000_000, 0);
        IArgusV6Escrow e = IArgusV6Escrow(address(escrow));
        vm.expectRevert(ArgusV6Escrow.NotLaneExecutor.selector);
        escrow.drawBudget(1, Lane.BURN);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.LaneNotDrawable.selector, Lane.CREATOR));
        executor.draw(e, 1, Lane.CREATOR);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.LaneNotDrawable.selector, Lane.DIVIDENDS));
        executor.draw(e, 1, Lane.DIVIDENDS);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.BudgetExceeded.selector, 140_001, 140_000));
        executor.draw(e, 140_001, Lane.LIQUIDITY);

        vm.expectEmit(address(escrow));
        emit IArgusV6Escrow.ExecutorDraw(address(executor), Lane.LIQUIDITY, 100_000);
        executor.draw(e, 100_000, Lane.LIQUIDITY);
        assertEq(quote.balanceOf(address(executor)), 100_000);
        assertEq(escrow.laneBudget(Lane.LIQUIDITY), 40_000);
        assertEq(escrow.laneBudget(Lane.BURN), 140_000, "other lanes untouched");
        uint256 receiptsBefore = escrow.receipts();

        vm.expectEmit(address(escrow));
        emit IArgusV6Escrow.ExecutorRefund(address(executor), Lane.LIQUIDITY, 60_000);
        executor.refund(e, address(quote), Lane.LIQUIDITY, 60_000);
        assertEq(escrow.drawn(Lane.LIQUIDITY), 40_000);
        assertEq(escrow.laneBudget(Lane.LIQUIDITY), 100_000, "the lane budget is restored");
        assertEq(escrow.receipts(), receiptsBefore, "a refund is not income");
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.RefundExceedsDrawn.selector, 40_001, 40_000));
        executor.refund(e, address(quote), Lane.LIQUIDITY, 40_001);
        vm.expectRevert(ArgusV6Escrow.NotLaneExecutor.selector);
        escrow.refundBudget(Lane.LIQUIDITY, 1);

        // Why a plain transfer back is forbidden: the escrow books it as income and re-splits it (B8).
        executor.plainReturn(address(quote), address(escrow), 40_000);
        assertEq(escrow.receipts(), receiptsBefore + 40_000);
        assertEq(_surplus(), 40_000);
    }

    // ================================================================ G4 / AR-5
    /// @notice G4 / I-4 / AR-5: a blocklisted payee's own claim reverts; nobody else's does, and the blocked leg's
    ///         entitlement is intact for when it is recovered.
    function test_G4_blockedLegBlocksOnlyItself() public {
        _setSplit3(ALICE, BOB, NEWW);
        _book(1_000_000, 0);
        MockBlocklistToken(address(quote)).setBlocked(BOB, true);
        vm.expectRevert(bytes("blocklisted"));
        escrow.claimCreatorLeg(0, 1);
        assertEq(escrow.claimCreatorLeg(0, 0), 70_000);
        assertEq(escrow.claimCreatorLeg(0, 2), 28_000);
        escrow.pushTreasury();
        // CTO is never blocked by the dead leg (nothing is transferred inside it).
        desk.approve(address(token), address(0xC70));
        (address payee,, uint256 owed) = escrow.legOwed(0, 1);
        assertEq(payee, BOB);
        assertEq(owed, 42_000);
    }

    function _newQuote() internal override returns (MockERC20D) {
        return MockERC20D(address(new MockBlocklistToken()));
    }

    // ================================================================ helpers
    function _setSplit3(address a, address b, address c) internal {
        address[] memory w = new address[](3);
        w[0] = a;
        w[1] = b;
        w[2] = c;
        uint16[] memory bps = new uint16[](3);
        bps[0] = 5_000;
        bps[1] = 3_000;
        bps[2] = 2_000;
        registry.setSplit(address(token), w, bps);
    }

    function _mintClaimsTo(address to, uint256 amount) internal {
        quote.mint(address(this), amount);
        pm.unlock(abi.encode(to, amount));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (address to, uint256 amount) = abi.decode(data, (address, uint256));
        pm.sync(Currency.wrap(address(quote)));
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        quote.transfer(address(pm), amount);
        pm.settle();
        pm.mint(to, id, amount);
        return "";
    }

    /// @dev markPool needs a factory-confirmed pool; here BOB stands for one. Exclusion with forfeit is what markPool
    ///      does after its checks (proven in ArgusV6Token.t.sol), reproduced through a real marked pool would need a
    ///      DEX at BOB's address, so we put one there.
    function _markAsPool(address who) internal {
        MockDexFactoryShim f = new MockDexFactoryShim();
        vm.prank(SAFE);
        lineControl.addDexFactory(address(f), VenueKind.V2);
        vm.etch(who, address(new MockPairAt(address(f), address(token), address(quote))).code);
        MockPairAt(who).init(address(f), address(token), address(quote));
        f.set(who);
        token.markPool(who);
    }
}

contract MockPairAt {
    address public factory;
    address public token0;
    address public token1;

    constructor(address f, address a, address b) {
        init(f, a, b);
    }

    function init(address f, address a, address b) public {
        factory = f;
        (token0, token1) = a < b ? (a, b) : (b, a);
    }
}

contract MockDexFactoryShim {
    address public pair;

    function set(address p) external {
        pair = p;
    }

    function getPair(address, address) external view returns (address) {
        return pair;
    }
}

/// @notice R-ESC-8: every fund-mover is `nonReentrant`. A hostile quote re-enters on the payout transfer; each
///         re-entry is refused with `ReentrancyGuardReentrantCall`, and the outer payout completes.
contract ArgusV6EscrowReentrancyTest is P1bBase {
    MockReentrantQuote hostile;

    function _newQuote() internal override returns (MockERC20D) {
        hostile = new MockReentrantQuote();
        return MockERC20D(address(hostile));
    }

    function test_R_ESC_8_everyFundMoverNonReentrant() public {
        bytes[10] memory reentries = [
            abi.encodeWithSignature("claimCreator()"),
            abi.encodeWithSignature("claimCreator(uint256)", uint256(0)),
            abi.encodeWithSignature("claimCreatorLeg(uint256,uint256)", uint256(0), uint256(0)),
            abi.encodeWithSignature("claimDividends()"),
            abi.encodeWithSignature("claimDividendsFor(address)", CREATOR),
            abi.encodeWithSignature("pushTreasury()"),
            abi.encodeWithSignature("drawBudget(uint256,uint8)", uint256(1), uint8(1)),
            abi.encodeWithSignature("refundBudget(uint8,uint256)", uint8(1), uint256(0)),
            abi.encodeWithSignature("payIdentity(address,uint256)", CREATOR, uint256(0)),
            abi.encodeWithSignature("emergencySweepIdentity(address)", CREATOR)
        ];
        for (uint256 i; i < reentries.length; ++i) {
            uint256 snap = vm.snapshotState();
            _book(1_000_000, 0);
            hostile.arm(CREATOR, address(escrow), reentries[i]);
            escrow.claimCreator();
            assertTrue(hostile.reentered());
            assertFalse(hostile.reentryOk(), "re-entry refused");
            assertEq(
                bytes4(hostile.reentryRet()), ReentrancyGuardTransient.ReentrancyGuardReentrantCall.selector
            );
            vm.revertToState(snap);
        }
    }
}
