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
///         IA-F2: ISOLATED, as on chain. Under deny-by-default the base's `_give` (tokens out of the Portal, an excluded
///         address) is inflow for the rest of its transaction, so three dividend tests that `_give` and accrue in one
///         Forge transaction would see those balances earn nothing (R-ESC-1, -3, -6); isolated, all pass unchanged.
/// forge-config: default.isolate = true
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
        b.alloc = [uint16(2_000), 3_999, 2_000, 2_000];
        vm.expectRevert(ArgusV6Escrow.SharesInvalid.selector);
        e.bind(b);
        b.alloc = [uint16(1_999), 4_000, 2_001, 2_000]; // 7,000 x 2,001 = 14,007,000: not divisible by 10,000
        vm.expectRevert(ArgusV6Escrow.DividendShareNotExact.selector);
        e.bind(b);
        b = _binding();
        b.laneExecutor = address(0);
        vm.expectRevert(ArgusV6Escrow.ExecutorNotWired.selector);
        e.bind(b);
        b.alloc = [uint16(5_000), 0, 5_000, 0];
        e.bind(b); // no funded executor lane: no executor needed
        assertEq(e.dividendShareBps(), 3_500);

        assertEq(escrow.dividendShareBps(), 1_400);
        assertEq(escrow.sharesHash(), keccak256(abi.encode(address(quote), treasuryBps, alloc)));
    }

    /// @notice Lane removal (2026-10-10): `bind` sums exactly the four shares (creator, burn, dividends, liquidity). Any
    ///         four shares not summing to 10,000 are refused (`SharesInvalid`); a sum of 10,000 binds unless the dividend
    ///         share is inexact; funded BURN or LIQUIDITY needs an executor. There is no fifth share to fund.
    function testFuzz_LaneRemoval_bindSumsExactlyFourShares(uint16[4] memory a, bool withExecutor) public {
        for (uint256 i; i < 4; ++i) {
            a[i] = uint16(bound(a[i], 0, 10_001));
        }
        uint256 sum = uint256(a[0]) + a[1] + a[2] + a[3];
        ArgusV6Escrow e = new ArgusV6Escrow(address(this), IPoolManager(address(pm)));
        EscrowBinding memory b = _binding();
        b.alloc = a;
        if (!withExecutor) b.laneExecutor = address(0);
        if (sum != 10_000) vm.expectRevert(ArgusV6Escrow.SharesInvalid.selector);
        else if ((uint256(10_000 - treasuryBps) * a[uint8(Lane.DIVIDENDS)]) % 10_000 != 0) {
            vm.expectRevert(ArgusV6Escrow.DividendShareNotExact.selector);
        } else if (!withExecutor && (a[uint8(Lane.BURN)] | a[uint8(Lane.LIQUIDITY)]) != 0) {
            vm.expectRevert(ArgusV6Escrow.ExecutorNotWired.selector);
        }
        e.bind(b);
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
        assertEq(escrow.laneBudget(Lane.BURN), 280_000, "4,000 bps of the remainder (the four-lane default)");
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
        assertEq(escrow.laneBudget(Lane.LIQUIDITY), 154_000);
        assertEq(escrow.laneBudget(Lane.BURN), 308_000);
        assertEq(_surplus(), 100_000);
        // A 6909 donation counts the same way.
        _mintClaimsTo(address(escrow), 10_000);
        assertEq(escrow.receipts(), 1_110_000);
        assertEq(_surplus(), 110_000);
    }

    /// @notice R-ESC-9 v2.11 (P1b Q-B7): a donation's DIVIDEND share can never reach a holder's ledger (only the hook
    ///         accrues), so `pushTreasury` sends it to the router with the treasury lane, as `DividendSurplusPushed`.
    ///         Holders' pending is unchanged by the donation; the R-ESC-1 identity still closes on the donations
    ///         (the new `dividendSurplusPaid` counter is a paid term); the dividend lane never spends past its share.
    function test_R_ESC_9_donationDividendShareToRouter() public {
        _give(ALICE, 1e18);
        _book(1_000_000, 0); // 140,000 accrued to Alice: no surplus
        assertEq(token.totalAccruedRaw(), 140_000, "every slice the hook accrued");
        assertEq(escrow.dividendSurplusOwed(), 0);
        uint256 alicePending = token.pendingOf(ALICE);
        quote.mint(address(escrow), 100_000); // ERC-20 donation: dividend share 14,000
        _mintClaimsTo(address(escrow), 10_000); // 6909 donation: dividend share 1,400
        assertEq(token.pendingOf(ALICE), alicePending, "a donation never reaches a holder's ledger");
        assertEq(escrow.dividendSurplusOwed(), 15_400);
        assertEq(escrow.laneAccrued(Lane.DIVIDENDS), 155_400);

        uint256 routerClaims = _claims(ROUTER);
        vm.expectEmit(address(escrow));
        emit IArgusV6Escrow.DividendSurplusPushed(15_400);
        vm.expectEmit(address(escrow));
        emit IArgusV6Escrow.TreasuryPushed(333_000, 0);
        vm.prank(KEEPER);
        escrow.pushTreasury();
        assertEq(_claims(ROUTER), routerClaims + 333_000 + 15_400, "treasury lane + dividend surplus, 6909 first");
        assertEq(escrow.dividendSurplusPaid(), 15_400);
        assertEq(escrow.dividendSurplusOwed(), 0);
        assertEq(_surplus(), 110_000, "R-ESC-1 identity: the surplus is still exactly the donations");
        // Alice's whole claim is still covered; the lane's spending is within its share.
        vm.prank(ALICE);
        assertEq(escrow.claimDividends(), alicePending);
        assertLe(escrow.dividendSpent() + token.rawLiability(), escrow.laneAccrued(Lane.DIVIDENDS));
        // The other lanes keep their share of the donation (R-ESC-9: split as income).
        assertEq(escrow.laneBudget(Lane.LIQUIDITY), 155_400);
        assertEq(escrow.laneBudget(Lane.BURN), 310_800);
        // Further pushes find nothing: the surplus is non-decreasing and paid once.
        escrow.pushTreasury();
        assertEq(escrow.dividendSurplusPaid(), 15_400);
    }

    // ================================================================ R-ESC-2
    /// @notice R-ESC-2 (locked path): a payout redeems ONLY the shortfall: the escrow's own unlock -> burn + take.
    function test_R_ESC_2_redeemsOnlyShortfallLocked() public {
        _book(1_000_000, 0);
        quote.mint(address(escrow), 30_000); // ERC-20 on hand: 30,000; owed treasury now 309,000
        uint256 claimsBefore = _claims(address(escrow));
        escrow.pushTreasury(); // 6909 transfer, no redemption at all; + the donation's dividend share (4,200, v2.11)
        assertEq(_claims(address(escrow)), claimsBefore - 309_000 - 4_200);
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
        bytes32 k = registry.keyOf("x", 42);
        _book(1_000_000, 0);
        uint256 owed = escrow.identityOwed(k);
        assertEq(owed, 140_000);
        IArgusV6Escrow[] memory es = new IArgusV6Escrow[](2);
        es[0] = IArgusV6Escrow(address(escrow));
        es[1] = IArgusV6Escrow(address(escrow));
        bytes32[] memory keys = new bytes32[](2);
        keys[0] = k;
        keys[1] = k;
        uint256[] memory amounts = new uint256[](2);
        amounts[0] = 100_000;
        amounts[1] = 40_000;
        identity.payManyInOneUnlock(es, keys, ALICE, amounts);
        assertEq(quote.balanceOf(ALICE), 140_000);
        assertEq(_claims(address(escrow)), 860_000 - 140_000);
        assertEq(escrow.identityOwed(k), 0);
        // The same call from a caller that is NOT in an unlock goes through the locked path.
        _book(1_000_000, 0);
        identity.pay(IArgusV6Escrow(address(escrow)), k, BOB, 140_000);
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
    ///         poolForfeit)`. A second push with nothing owed moves nothing and (v2.11) still emits `TreasuryPushed(0, 0)`.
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
        vm.expectEmit(address(escrow));
        emit IArgusV6Escrow.TreasuryPushed(0, 0);
        escrow.pushTreasury();
        assertEq(escrow.treasuryPaid(), 300_000);

        // Drain the 6909 claims (creator + executor lanes) so that the next push needs ERC-20 for its remainder.
        executor.draw(IArgusV6Escrow(address(escrow)), 280_000, Lane.BURN);
        executor.draw(IArgusV6Escrow(address(escrow)), 140_000, Lane.LIQUIDITY);
        escrow.claimCreator();
        assertEq(_claims(address(escrow)), 0);
        quote.mint(address(escrow), 1_000); // a donation: 300 to the treasury, 140 dividend share (v2.11)
        routerClaims = _claims(ROUTER);
        uint256 routerErc20 = quote.balanceOf(ROUTER);
        escrow.pushTreasury();
        assertEq(_claims(ROUTER), routerClaims);
        assertEq(quote.balanceOf(ROUTER), routerErc20 + 300 + 140);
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

    /// @notice R-ESC-1 (R15b, kills mutant E6): the coverage check counts marked-pool forfeits as dividend spending. A
    ///         mis-wired accrual that only the forfeit makes uncoverable stops at `ClaimCoverageMismatch`; without the
    ///         forfeit term the same claim would be paid out of the other lanes' quote.
    function test_R_ESC_1_claimCoverageCountsPoolForfeit() public {
        _give(ALICE, 1e18);
        _give(BOB, 1e18); // BOB plays a DEX pool that is later marked
        _book(1_000_000, 0); // 140,000 accrued, 70,000 each
        _markAsPool(BOB);
        assertApproxEqAbs(token.poolForfeitRaw(), 70_000, 1);
        vm.prank(address(hook));
        token.accrueQuoteReward(1_000); // quote the escrow never received, now all Alice's
        // Alice's ~71,000 alone fits the lane's 140,000; with the 70,000 forfeit counted it does not.
        assertLe(token.pendingOf(ALICE), escrow.laneAccrued(Lane.DIVIDENDS));
        assertGt(token.pendingOf(ALICE) + token.poolForfeitRaw(), escrow.laneAccrued(Lane.DIVIDENDS));
        vm.expectRevert(IArgusV6Escrow.ClaimCoverageMismatch.selector);
        vm.prank(ALICE);
        escrow.claimDividends();
    }

    /// @notice R-ESC-1 (R15b, kills mutants E3 and E4): every share floors toward the escrow on a receipt total that
    ///         does not divide. 7 quote-wei at treasuryBps 3,000 and 20/40/20/20% per lane (the four-lane default):
    ///         treasury 2 (not 3), remainder 5 (not 4), each 20% lane 1 (5 x 0.2) and BURN 2 (5 x 0.4). The treasury
    ///         plus the four lanes never exceed receipts.
    function test_R_ESC_1_sharesFloorOnIndivisibleReceipts() public {
        _book(7, 0); // dividend slice 7 x 14% floors to 0: no accrual, all 7 to the escrow
        assertEq(escrow.receipts(), 7);
        assertEq(escrow.owedTreasury(), 2);
        assertEq(escrow.remainder(), 5);
        uint256 lanes;
        for (uint8 i; i < 4; ++i) {
            assertEq(escrow.laneAccrued(Lane(i)), Lane(i) == Lane.BURN ? 2 : 1);
            lanes += escrow.laneAccrued(Lane(i));
        }
        assertLe(escrow.owedTreasury() + lanes, escrow.receipts());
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

    /// @notice R-ESC-5 (R15b, kills mutant E20): closing an IDENTITY epoch moves its whole undrawn out, so the closed
    ///         epoch reads as fully drawn (`legDrawn == accrued + carryIn`) and nothing in it is claimable twice. Funds
    ///         never read a closed IDENTITY epoch's `legDrawn` (`legOwed` and `recoverClosedLeg` refuse it), but the
    ///         public getter is what an indexer reconciles against.
    function test_R_ESC_5_closedIdentityEpochFullyDrawn() public {
        bytes32 k1 = registry.keyOf("x", 1);
        registry.setIdentity(address(token), "x", 1);
        _book(1_000_000, 0);
        identity.pay(IArgusV6Escrow(address(escrow)), k1, ALICE, 40_000);
        assertEq(escrow.legDrawn(0, 0), 40_000);
        registry.reassignToWallet(address(token), BOB); // undrawn 100,000 -> identityCarry[k1]
        (, uint256 base,,) = escrow.epochInfo(0);
        assertEq(base, 140_000);
        assertEq(escrow.legDrawn(0, 0), base, "the closed epoch is fully drawn");
        assertEq(escrow.identityCarry(k1), 100_000);
    }

    /// @notice R-ESC-5: identity reassign -> the undrawn stays with the original identity (`identityCarry[key]`);
    ///         migrate -> it follows the new key into the next epoch; a CTO of an identity launch -> `identityCarry[key]`.
    function test_R_ESC_5_identityReassignMigrateCto() public {
        bytes32 k1 = registry.keyOf("x", 1);
        bytes32 k2 = registry.keyOf("github", 2);
        bytes32 k9 = registry.keyOf("x", 9);
        registry.setIdentity(address(token), "x", 1);
        _book(1_000_000, 0);
        assertEq(escrow.identityOwed(k1), 140_000);
        assertEq(escrow.identityOwed(k2), 0, "another key is owed nothing");
        // Migrate: follows the new key.
        registry.migrate(address(token), "github", 2);
        assertEq(escrow.currentEpoch(), 1);
        assertEq(escrow.identityCarry(k1), 0);
        assertEq(escrow.identityCarryTotal(), 0);
        assertEq(escrow.currentCarryIn(), 140_000);
        assertEq(escrow.identityOwed(k1), 0, "the old key no longer has it");
        assertEq(escrow.identityOwed(k2), 140_000);
        _book(1_000_000, 0);
        assertEq(escrow.identityOwed(k2), 280_000);
        identity.pay(IArgusV6Escrow(address(escrow)), k2, ALICE, 100_000);
        // Reassign to a wallet: the identity's undrawn goes to its own carry; the wallet starts from zero.
        registry.reassignToWallet(address(token), BOB);
        assertEq(escrow.identityCarry(k2), 180_000);
        assertEq(escrow.identityOwed(k2), 180_000, "carry stays payable to the identity");
        _book(1_000_000, 0);
        assertEq(escrow.claimCreator(), 140_000);
        assertEq(quote.balanceOf(BOB), 140_000);
        identity.pay(IArgusV6Escrow(address(escrow)), k2, ALICE, 180_000);
        assertEq(quote.balanceOf(ALICE), 280_000);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.IdentityOverdraw.selector, 1, 0));
        identity.pay(IArgusV6Escrow(address(escrow)), k2, ALICE, 1);
        // reassign / migrate are identity-only.
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.WrongPayoutMode.selector, PayoutMode.WALLET));
        registry.migrate(address(token), "x", 3);

        // CTO of an identity launch: the old identity's undrawn goes to its carry.
        registry.setIdentity(address(token), "x", 9);
        _book(1_000_000, 0);
        uint256 lane = escrow.identityOwed(k9);
        desk.approve(address(token), NEWW);
        assertEq(escrow.identityCarry(k9), lane);
        assertEq(escrow.identityOwed(k9), lane);
        assertEq(escrow.identityCarryTotal(), lane);
    }

    /// @notice R-ESC-5 v2.11 (P1b Q-B4): identity carry is kept PER IDENTITY. Identity A is reassigned to identity B,
    ///         then B is CTO'd: A's and B's reserved balances sit under their own keys and never mix. IdentityClaims
    ///         pays and sweeps per key; one key can never draw the other's balance; `identityCarryTotal` is the sum.
    function test_R_ESC_5_identityCarryPerKeyTwoIdentities() public {
        bytes32 kA = registry.keyOf("x", 0xA);
        bytes32 kB = registry.keyOf("github", 0xB);
        registry.setIdentity(address(token), "x", 0xA);
        _book(1_000_000, 0); // A: 140,000
        identity.pay(IArgusV6Escrow(address(escrow)), kA, ALICE, 40_000); // A claims part
        registry.reassignToIdentity(address(token), "github", 0xB); // A -> B: A's 100,000 reserved for A
        assertEq(escrow.identityCarry(kA), 100_000);
        assertEq(escrow.identityOwed(kA), 100_000);
        assertEq(escrow.identityOwed(kB), 0, "B starts from zero");
        _book(2_000_000, 0); // B: 280,000
        assertEq(escrow.identityOwed(kB), 280_000);
        assertEq(escrow.identityOwed(kA), 100_000, "A's carry is not B's lane");

        desk.approve(address(token), NEWW); // B is CTO'd: B's undrawn to B's own carry
        assertEq(escrow.identityCarry(kA), 100_000, "A untouched by B's CTO");
        assertEq(escrow.identityCarry(kB), 280_000);
        assertEq(escrow.identityCarryTotal(), 380_000);
        (PayoutMode m1,,,) = escrow.epochInfo(1);
        assertEq(uint8(m1), uint8(PayoutMode.IDENTITY));

        // Per-key pay: B cannot draw A's balance, and A cannot draw B's.
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.IdentityOverdraw.selector, 280_001, 280_000));
        identity.pay(IArgusV6Escrow(address(escrow)), kB, BOB, 280_001);
        vm.expectEmit(address(escrow));
        emit ArgusV6Escrow.IdentityPaid(kB, BOB, 280_000, 280_000);
        identity.pay(IArgusV6Escrow(address(escrow)), kB, BOB, 280_000);
        assertEq(escrow.identityOwed(kA), 100_000);
        // Per-key sweep (B5): only A's balance moves.
        vm.expectEmit(address(escrow));
        emit ArgusV6Escrow.IdentitySwept(kA, address(0x5AFE5), 100_000);
        assertEq(identity.sweep(IArgusV6Escrow(address(escrow)), kA, address(0x5AFE5)), 100_000);
        assertEq(quote.balanceOf(address(0x5AFE5)), 100_000);
        assertEq(escrow.identityCarryTotal(), 0);
        assertEq(escrow.identityOwed(kA) + escrow.identityOwed(kB), 0);
        // The CTO winner's lane is separate from both.
        _book(1_000_000, 0);
        assertEq(escrow.claimCreator(), 140_000);
        assertEq(quote.balanceOf(NEWW), 140_000);
        assertEq(_surplus(), 0);
    }

    /// @notice R-ESC-5 (migrate; the identity rule itself is P3): any carry the old key still holds on this launch follows the new key with
    ///         the undrawn lane ("reserved balances follow"). Here A -> B (reassign, A's carry) -> A (reassign back)
    ///         -> migrate A to A'.
    function test_R_ESC_5_migrateCarriesTheOldKeysCarry() public {
        bytes32 kA = registry.keyOf("x", 0xA);
        bytes32 kA2 = registry.keyOf("x", 0xA2);
        registry.setIdentity(address(token), "x", 0xA);
        _book(1_000_000, 0);
        registry.reassignToIdentity(address(token), "github", 0xB); // A's 140,000 -> carry[A]
        registry.reassignToIdentity(address(token), "x", 0xA); // B's 0 -> carry[B]; back to A
        _book(1_000_000, 0); // A's lane 140,000 + carry[A] 140,000
        assertEq(escrow.identityOwed(kA), 280_000);
        registry.migrate(address(token), "x", 0xA2);
        assertEq(escrow.identityCarry(kA), 0);
        assertEq(escrow.identityOwed(kA), 0);
        assertEq(escrow.identityOwed(kA2), 280_000, "lane and the old key's carry both follow the new key");
        assertEq(escrow.identityCarryTotal(), 0);
    }

    /// @notice R-ESC-5 (B5, IdentityClaims' emergency sweep, P3): the sweep moves a key's carry + undrawn identity
    ///         lane to any address, IdentityClaims only, and never changes the config. `payIdentity` is
    ///         IdentityClaims-only and bounded by what that key is owed.
    function test_R_ESC_5_emergencySweepAndIdentityAuth() public {
        bytes32 k = registry.keyOf("x", 1);
        registry.setIdentity(address(token), "x", 1);
        _book(1_000_000, 0);
        vm.expectRevert(ArgusV6Escrow.NotIdentityClaims.selector);
        escrow.payIdentity(k, ALICE, 1);
        vm.expectRevert(ArgusV6Escrow.NotIdentityClaims.selector);
        escrow.emergencySweepIdentity(k, ALICE);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.IdentityOverdraw.selector, 140_001, 140_000));
        identity.pay(IArgusV6Escrow(address(escrow)), k, ALICE, 140_001);
        bytes32 other = registry.keyOf("x", 2);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.IdentityOverdraw.selector, 1, 0));
        identity.pay(IArgusV6Escrow(address(escrow)), other, ALICE, 1);
        assertEq(identity.sweep(IArgusV6Escrow(address(escrow)), other, address(0x5AFE5)), 0, "another key: nothing");
        assertEq(identity.sweep(IArgusV6Escrow(address(escrow)), k, address(0x5AFE5)), 140_000);
        assertEq(quote.balanceOf(address(0x5AFE5)), 140_000);
        assertEq(uint8(registry.configOf(address(token)).mode), uint8(PayoutMode.IDENTITY), "config untouched");
        assertEq(escrow.identityOwed(k), 0);
        // Identity launches pay only through IdentityClaims.
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.WrongPayoutMode.selector, PayoutMode.IDENTITY));
        escrow.claimCreator();
    }

    /// @notice R-ESC-5 v2.11 (P1b Q-B5; the recovery rule itself is P2): the CreatorRegistry (whose Safe-only entry is P2; mocked) replaces a
    ///         CLOSED epoch's leg address, and the old payee's pull-claimable balance follows it, partly drawn or not.
    ///         No current config, epoch or `lastActive` change; its own event. Refused: not the registry, the current
    ///         epoch, a bad leg, address zero, an IDENTITY epoch.
    function test_R_ESC_5_recoverClosedLeg() public {
        _setSplit3(ALICE, BOB, NEWW);
        _book(1_000_000, 0); // legs 70,000 / 42,000 / 28,000
        escrow.claimCreatorLeg(0, 2); // NEWW drew its 28,000
        desk.approve(address(token), address(0xC70)); // CTO: epoch 0 closed
        assertEq(escrow.currentEpoch(), 1);
        uint256 calls = registry.markActiveCalls(address(token));
        uint64 last = registry.lastActive(address(token));

        vm.expectRevert(ArgusV6Escrow.NotCreatorRegistry.selector);
        escrow.recoverClosedLeg(0, 1, address(0xBEEF));
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.EpochNotClosed.selector, 1));
        registry.recoverClosedLeg(address(token), 1, 0, address(0xBEEF));
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.BadLeg.selector, 3));
        registry.recoverClosedLeg(address(token), 0, 3, address(0xBEEF));
        vm.expectRevert(ArgusV6Escrow.ZeroAddress.selector);
        registry.recoverClosedLeg(address(token), 0, 1, address(0));

        vm.expectEmit(address(escrow));
        emit IArgusV6Escrow.ClosedLegRecovered(0, 1, BOB, address(0xBEEF));
        registry.recoverClosedLeg(address(token), 0, 1, address(0xBEEF));
        (address payee,, uint256 owed) = escrow.legOwed(0, 1);
        assertEq(payee, address(0xBEEF));
        assertEq(owed, 42_000, "the old payee's balance followed the new address");
        (address p0,, uint256 o0) = escrow.legOwed(0, 0);
        assertEq(p0, ALICE, "other legs untouched");
        assertEq(o0, 70_000);
        // A partly drawn leg: only its remainder follows (here nothing is left).
        registry.recoverClosedLeg(address(token), 0, 2, address(0xF00D));
        (, , uint256 o2) = escrow.legOwed(0, 2);
        assertEq(o2, 0);
        // Current config, epoch and activity untouched.
        assertEq(escrow.currentEpoch(), 1);
        assertEq(registry.configOf(address(token)).wallet, address(0xC70));
        assertEq(registry.markActiveCalls(address(token)), calls);
        assertEq(registry.lastActive(address(token)), last);
        // The new address claims (pull) the old balance.
        vm.prank(address(0xBEEF));
        assertEq(escrow.claimCreatorLeg(0, 1), 42_000);
        assertEq(quote.balanceOf(address(0xBEEF)), 42_000);
        assertEq(quote.balanceOf(BOB), 0);

        // An IDENTITY epoch has no leg address to recover.
        registry.setIdentity(address(token), "x", 5);
        _book(1_000_000, 0);
        registry.reassignToWallet(address(token), ALICE); // closes epoch 1 (IDENTITY)
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Escrow.WrongPayoutMode.selector, PayoutMode.IDENTITY));
        registry.recoverClosedLeg(address(token), 1, 0, address(0xBEEF));
    }

    /// @notice R-ESC-5 / R-CR-7 v2.11 (P1b Q-B3): a closed epoch's payee claiming its old balance is PAID, but it is
    ///         not CTO activity. A current payee's self-claim and the creator of record's claim are.
    function test_R_ESC_5_closedEpochClaimPaysButIsNotActivity() public {
        _setSplit3(ALICE, BOB, NEWW);
        _book(1_000_000, 0);
        desk.approve(address(token), address(0xC70)); // closes epoch 0; creator of record -> the winner
        uint256 calls = registry.markActiveCalls(address(token));
        vm.expectEmit(address(escrow));
        // v2.24 IA2-007: `selfActive` is a self-claim that COUNTS (current epoch): false for a closed epoch's payee.
        emit IArgusV6Escrow.CreatorClaimed(address(token), 1, BOB, BOB, 42_000, false, false);
        vm.prank(BOB);
        assertEq(escrow.claimCreatorLeg(0, 1), 42_000, "paid");
        assertEq(quote.balanceOf(BOB), 42_000);
        assertEq(registry.markActiveCalls(address(token)), calls, "a closed-epoch payee's claim is not activity");
        // The current payee's (zero) self-claim is.
        vm.prank(address(0xC70));
        escrow.claimCreator();
        assertEq(registry.markActiveCalls(address(token)), calls + 1);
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
        // v2.11 (P1b Q-B9): a claim with nothing owed succeeds, returns 0 and emits.
        vm.expectEmit(address(escrow));
        emit IArgusV6Escrow.DividendClaimed(ALICE, ALICE, 0);
        vm.prank(ALICE);
        assertEq(escrow.claimDividends(), 0, "nothing owed: succeeds with 0");
        vm.expectEmit(address(escrow));
        emit IArgusV6Escrow.DividendClaimed(BOB, KEEPER, 0);
        vm.prank(KEEPER);
        assertEq(escrow.claimDividendsFor(BOB), 0);
        assertEq(_surplus(), 0);
    }

    // ================================================================ R-ESC-7
    /// @notice R-ESC-7: `drawBudget(amount, lane)` routes by the lane argument, only the snapshotted lane executor, only
    ///         BURN / LIQUIDITY, never past the lane's budget; `refundBudget` decrements `drawn[lane]`, so receipts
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
        assertEq(escrow.laneBudget(Lane.BURN), 280_000, "other lanes untouched");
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
            abi.encodeWithSignature("payIdentity(bytes32,address,uint256)", bytes32(0), CREATOR, uint256(0)),
            abi.encodeWithSignature("emergencySweepIdentity(bytes32,address)", bytes32(0), CREATOR)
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
