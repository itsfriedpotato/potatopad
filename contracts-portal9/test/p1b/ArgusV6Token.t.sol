// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ArgusV6Token} from "../../src/ArgusV6Token.sol";
import {ArgusV6RewardAccounting} from "../../src/libraries/ArgusV6RewardAccounting.sol";
import {VenueKind} from "../../src/types/ArgusV6Types.sol";
import {P1bBase} from "./P1bBase.sol";
import {MockTokenFactory, MockDexPool, MockDexFactory, MockPeriphery, MockBadFactoryReturn} from "./mocks/P1bMocks.sol";

/// @notice ArgusV6Token unit tests: R-TOK-1 ... R-TOK-6 and the hook's accrual entry (R-HOOK-6). I-7, I-8.
/// @dev IA-F2: ISOLATED (every top-level call is its own transaction, as on chain). Under deny-by-default the base's
///      `_give` (tokens out of the Portal, an excluded address) is inflow for the rest of its transaction, so a
///      non-isolated test, ONE transaction, would see every `_give`n balance earn nothing on later accruals. The two
///      tests that need inflow visible across several steps run those steps inside one external self-call
///      (`this.oneTx_...`), which is one transaction.
/// forge-config: default.isolate = true
contract ArgusV6TokenTest is P1bBase {
    address constant ALICE = address(0xA11CE);
    address constant BOB = address(0xB0B);

    // ================================================================ R-TOK-1
    /// @notice R-TOK-1: 18 decimals, exactly 1,000,000,000e18, minted once to the Portal (read from the deploying
    ///         factory); the constructor takes (name, symbol) only.
    function test_R_TOK_1_fixedSupplyToPortalNameSymbolOnly() public {
        assertEq(token.decimals(), 18);
        assertEq(token.totalSupply(), 1_000_000_000e18);
        assertEq(token.TOTAL_SUPPLY(), 1_000_000_000e18);
        assertEq(token.balanceOf(address(this)), 1_000_000_000e18, "minted to the Portal");
        assertEq(token.portal(), address(this));
        assertEq(token.name(), "Launch");
        assertEq(token.symbol(), "LCH");
        // Init code = creation code ++ abi.encode(name, symbol): nothing else (vanity mining depends on nothing else).
        bytes memory init = abi.encodePacked(type(ArgusV6Token).creationCode, abi.encode("Launch", "LCH"));
        address t;
        MockTokenFactory f2 = new MockTokenFactory(address(0xB0B0));
        vm.prank(address(f2));
        assembly {
            t := create(0, add(init, 0x20), mload(init))
        }
        assertTrue(t != address(0));
        assertEq(ArgusV6Token(t).portal(), address(0xB0B0));
        assertEq(ArgusV6Token(t).balanceOf(address(0xB0B0)), 1_000_000_000e18);
        // R-TOK-4 (v2.19, ESCROW-03): the constructor's exclusions are the Portal, dEaD and the token itself.
        assertTrue(ArgusV6Token(t).isExcluded(address(0xB0B0)));
        assertTrue(ArgusV6Token(t).isExcluded(DEAD));
        assertTrue(ArgusV6Token(t).isExcluded(t), "the token's own address");
        assertEq(ArgusV6Token(t).eligibleSupply(), 0);
        // A factory with no Portal, or a deployer that is not a factory, cannot construct one.
        MockTokenFactory none = new MockTokenFactory(address(0));
        vm.expectRevert(ArgusV6Token.ZeroAddress.selector);
        none.deploy("X", "X");
        vm.prank(ALICE);
        vm.expectRevert();
        new ArgusV6Token("X", "X");
        // The supply is fixed: there is no mint or burn entry point.
        (bool ok,) = address(token).call(abi.encodeWithSignature("mint(address,uint256)", ALICE, 1));
        assertFalse(ok);
        (ok,) = address(token).call(abi.encodeWithSignature("burn(uint256)", 1));
        assertFalse(ok);
    }

    // ================================================================ R-TOK-2
    /// @notice R-TOK-2: a plain ERC-20 with no transfer tax - every transfer moves exactly the amount, between holders,
    ///         to and from excluded addresses, and through transferFrom.
    function testFuzz_R_TOK_2_noTransferTax(uint96 a, uint96 b) public {
        uint256 x = bound(uint256(a), 1, 1e26);
        uint256 y = bound(uint256(b), 0, x);
        _give(ALICE, x);
        assertEq(token.balanceOf(ALICE), x);
        vm.prank(ALICE);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        token.transfer(BOB, y);
        assertEq(token.balanceOf(BOB), y);
        assertEq(token.balanceOf(ALICE), x - y);
        vm.prank(BOB);
        token.approve(ALICE, y);
        vm.prank(ALICE);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        token.transferFrom(BOB, address(pm), y);
        assertEq(token.balanceOf(address(pm)), y);
        assertEq(token.totalSupply(), 1_000_000_000e18);
    }

    // ================================================================ R-TOK-3, R-HOOK-6
    /// @notice R-TOK-3 / R-HOOK-6: the per-swap ledger. Two holders 1:3 share an accrual 1:3; transfers checkpoint;
    ///         `consumeClaim` is escrow-only; the ledger views add up (accepted = reclassified + withdrawn + liability).
    function test_R_TOK_3_R_HOOK_6_ledgerSplitsByBalance() public {
        _give(ALICE, 100e18);
        _give(BOB, 300e18);
        assertEq(token.eligibleSupply(), 400e18);
        vm.prank(address(hook));
        uint256 r = token.accrueQuoteReward(4_000);
        assertEq(r, 0);
        // Flooring: a holder's pending floors to the wei; the fraction stays in the ledger (carry), never lost.
        assertApproxEqAbs(token.pendingOf(ALICE), 1_000, 1);
        assertApproxEqAbs(token.pendingOf(BOB), 3_000, 1);
        assertLe(token.pendingOf(ALICE) + token.pendingOf(BOB), 4_000);
        assertEq(token.rawLiability(), 4_000);
        // A transfer checkpoints: what Alice earned stays hers; future accruals follow the new balances.
        vm.prank(ALICE);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        token.transfer(BOB, 100e18);
        vm.prank(address(hook));
        token.accrueQuoteReward(4_000);
        assertApproxEqAbs(token.pendingOf(ALICE), 1_000, 1);
        assertApproxEqAbs(token.pendingOf(BOB), 7_000, 1);
        uint256 bobOwed = token.pendingOf(BOB);

        vm.expectRevert(ArgusV6Token.NotEscrow.selector);
        token.consumeClaim(BOB);
        vm.prank(address(escrow));
        assertEq(token.consumeClaim(BOB), bobOwed);
        assertEq(token.pendingOf(BOB), 0);
        (uint256 accepted, uint256 reclassIn, uint256 withdrawn, uint256 overflow) = token.ledgerTotals();
        assertEq(accepted, 8_000);
        assertEq(withdrawn, bobOwed);
        assertEq(accepted, reclassIn + withdrawn + token.rawLiability());
        assertEq(overflow, 0);
    }

    /// @notice R-TOK-3 (R15b, kills mutants A6 and A8): the sub-wei carry is accumulated across accruals, not dropped.
    ///         With 3 eligible token-wei, each 1-wei accrual leaves remainder 2**128 mod 3 = 1 (scaled); the third
    ///         accrual's carry reaches the supply and adds one more unit, so the holder's pending is exactly 3, not 2.
    function test_R_TOK_3_carryAccumulatesAcrossAccruals() public {
        _give(ALICE, 3);
        assertEq(token.eligibleSupply(), 3);
        vm.startPrank(address(hook));
        for (uint256 i; i < 3; ++i) {
            assertEq(token.accrueQuoteReward(1), 0);
        }
        vm.stopPrank();
        (uint256 active,) = token.carryScaled();
        assertEq(active, 0, "3 x 1 carried = the supply: paid out as one accumulator unit");
        assertEq(token.pendingOf(ALICE), 3, "every accrued wei reaches the holder");
        assertEq(token.rawLiability(), 3);
    }

    /// @notice R-TOK-3 (R15b, kills mutant A13): every retirement ADDS the active carry to the retired carry. Two
    ///         retirements in a row (3 eligible wei: carry 1; then 7 eligible wei: carry 2**128 mod 7 = 4) leave
    ///         retired = 1 + 4, not the last one alone.
    function test_R_TOK_3_retirementsAccumulate() public {
        _give(ALICE, 3);
        vm.prank(address(hook));
        token.accrueQuoteReward(1);
        (uint256 a1,) = token.carryScaled();
        assertEq(a1, 1);
        _give(BOB, 4); // the eligible supply changes: the active carry is retired first
        (uint256 a, uint256 r1) = token.carryScaled();
        assertEq(a, 0);
        assertEq(r1, 1);
        vm.prank(address(hook));
        token.accrueQuoteReward(1);
        (uint256 a2,) = token.carryScaled();
        assertEq(a2, 4);
        _give(BOB, 1);
        (, uint256 r2) = token.carryScaled();
        assertEq(r2, r1 + a2, "retired carries add up");
    }

    /// @notice R-TOK-3 (R15b, kills mutant A14): the eligible-supply bound is the whole fixed supply, inclusive, so the
    ///         ledger can never refuse a transfer (it would brick the token): every token eligible is accepted.
    function test_R_TOK_3_wholeSupplyEligible() public {
        _give(ALICE, token.TOTAL_SUPPLY());
        assertEq(token.eligibleSupply(), 1_000_000_000e18);
        vm.prank(address(hook));
        assertEq(token.accrueQuoteReward(1_000), 0);
        assertApproxEqAbs(token.pendingOf(ALICE), 1_000, 1);
    }

    /// @notice R-TOK-3 / R-HOOK-6 (R15b, kills mutant A1): retiring whole wei from the retired carry keeps its
    ///         fraction. The retired-carry slot (`_rewards.retiredCarryScaled`, storage slot 8, read back through
    ///         `carryScaled()`) is written directly: reaching >= 2**128 naturally takes ~1e11 retirements.
    function test_R_TOK_3_retiredCarryKeepsItsFraction() public {
        vm.store(address(token), bytes32(uint256(8)), bytes32((uint256(5) << 128) + 7));
        (, uint256 retired) = token.carryScaled();
        assertEq(retired, (uint256(5) << 128) + 7, "the slot is the retired carry");
        vm.prank(address(hook));
        assertEq(token.accrueQuoteReward(10), 15, "5 retired whole wei + 10 with nobody eligible");
        (, retired) = token.carryScaled();
        assertEq(retired, 7, "the fraction stays");
        (, uint256 reclassifiedInLedger,,) = token.ledgerTotals();
        assertEq(reclassifiedInLedger, 15);
    }

    /// @notice R-HOOK-6: with no eligible holder (e.g. the opening buy), the dividend slice is reclassified - returned
    ///         to the hook and counted in `totalReclassifiedRaw` (ESCROW-01) - never divided by zero.
    function test_R_HOOK_6_noEligibleHoldersReclassified() public {
        assertEq(token.eligibleSupply(), 0, "everything with the excluded Portal");
        vm.prank(address(hook));
        assertEq(token.accrueQuoteReward(12_345), 12_345);
        assertEq(token.totalReclassifiedRaw(), 12_345);
        assertEq(token.rawLiability(), 0);
    }

    /// @notice R-HOOK-6 (v2.10, ESCROW-05): accrual SATURATES at the ledger bound and reclassifies the overflow; it
    ///         never reverts (Portal 8 reverted `LifetimeRewardBound`, which would brick the pool). Proven at the bound.
    function test_R_HOOK_6_accrualSaturatesNeverReverts() public {
        _give(ALICE, 1e18);
        uint256 max = ArgusV6RewardAccounting.MAX_LIFETIME_QUOTE;
        vm.startPrank(address(hook));
        assertEq(token.accrueQuoteReward(max - 10), 0);
        // 25 more: 10 fit, 15 overflow.
        assertEq(token.accrueQuoteReward(25), 15);
        // At the bound: everything overflows, still no revert.
        assertEq(token.accrueQuoteReward(7), 7);
        uint256 huge = type(uint128).max; // above any single v4 swap amount (int128)
        assertEq(token.accrueQuoteReward(huge), huge, "huge input");
        vm.stopPrank();
        (uint256 accepted, uint256 reclassIn,, uint256 overflow) = token.ledgerTotals();
        assertEq(accepted, max);
        assertEq(overflow, 15 + 7 + huge);
        assertEq(token.totalReclassifiedRaw(), reclassIn + overflow);
        assertEq(token.rawLiability(), max - reclassIn);
        assertApproxEqAbs(token.pendingOf(ALICE), max, 1);
    }

    /// @notice R-HOOK-6 / R-TOK-3: only the bound hook accrues (I-7: accrual depends on nothing else).
    function test_R_HOOK_6_onlyHookAccrues() public {
        vm.expectRevert(ArgusV6Token.NotHook.selector);
        token.accrueQuoteReward(1);
        vm.prank(address(escrow));
        vm.expectRevert(ArgusV6Token.NotHook.selector);
        token.accrueQuoteReward(1);
    }

    // ================================================================ R-TOK-4, R-TOK-6
    /// @notice R-TOK-4 / I-8: exclusions are written by the Portal in the launch transaction and frozen by the bind;
    ///         excluded addresses never earn.
    function test_R_TOK_4_exclusionsFrozenAfterBind() public {
        vm.expectRevert(ArgusV6Token.ExclusionsFrozen.selector);
        token.exclude(ALICE);
        vm.prank(ALICE);
        vm.expectRevert(ArgusV6Token.NotPortal.selector);
        token.exclude(ALICE);
        // §5 step 6 set (as wired in the fixture) + the constructor's Portal, dEaD and (v2.19) the token itself.
        assertTrue(token.isExcluded(address(this)));
        assertTrue(token.isExcluded(DEAD));
        assertTrue(token.isExcluded(address(token)));
        assertTrue(token.isExcluded(address(pm)));
        assertTrue(token.isExcluded(address(escrow)));
        assertTrue(token.isExcluded(address(hook)));
        assertTrue(token.isExcluded(LOCKER));
        assertTrue(token.isExcluded(address(vault)));
        assertTrue(token.isExcluded(ROUTER));
        // An excluded holder earns nothing.
        _give(ALICE, 1e18);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        token.transfer(address(pm), 5e18);
        vm.prank(address(hook));
        token.accrueQuoteReward(1_000);
        assertEq(token.pendingOf(address(pm)), 0);
        assertApproxEqAbs(token.pendingOf(ALICE), 1_000, 1, "the only eligible holder takes all (to the wei)");
    }

    /// @notice ESCROW-03 (v2.19, R15a Q2): the V6 regression for Portal 8's
    ///         `ESCROW/EscrowUnit.t.sol::test_token_tokensAtTokenAddress_earnUnclaimable`. On Portal 8 tokens sent to the
    ///         token's own address stayed eligible and earned dividends that no one could ever claim. V6's constructor
    ///         excludes `address(this)`, so they earn nothing: they leave the eligible supply, and every holder's
    ///         accrual is exactly what it would be had those tokens been sent to dEaD. Fails if the exclusion is removed.
    function test_ESCROW03_tokensAtTokenAddressEarnNothing() public {
        assertTrue(token.isExcluded(address(token)), "excluded at construction");
        _give(ALICE, 100e18);
        _give(BOB, 300e18);
        assertEq(token.eligibleSupply(), 400e18);
        // Alice sends a quarter of her balance to the token's address.
        vm.prank(ALICE);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        token.transfer(address(token), 50e18);
        assertEq(token.balanceOf(address(token)), 50e18);
        assertEq(token.eligibleSupply(), 350e18, "the token's own balance left the denominator");
        vm.prank(address(hook));
        assertEq(token.accrueQuoteReward(7_000), 0, "two eligible holders: nothing reclassified");
        assertEq(token.pendingOf(address(token)), 0, "the token's address earns nothing");
        // 50:300 of 7,000: the whole accrual reaches claimable holders, none is stranded at the token's address.
        assertApproxEqAbs(token.pendingOf(ALICE), 1_000, 1);
        assertApproxEqAbs(token.pendingOf(BOB), 6_000, 1);
        // Each holder floors to the wei: at most 1 wei per holder stays in the carry, never at the token's address.
        assertLe(token.pendingOf(ALICE) + token.pendingOf(BOB), token.rawLiability());
        assertApproxEqAbs(token.pendingOf(ALICE) + token.pendingOf(BOB), token.rawLiability(), 2);
        // Nothing to consume for the token's address (the escrow would pay it to nobody).
        vm.prank(address(escrow));
        assertEq(token.consumeClaim(address(token)), 0);
        // More tokens to the token's address later: still excluded, still nothing.
        vm.prank(BOB);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        token.transfer(address(token), 100e18);
        assertEq(token.eligibleSupply(), 250e18);
        vm.prank(address(hook));
        token.accrueQuoteReward(2_500);
        assertEq(token.pendingOf(address(token)), 0);
        assertApproxEqAbs(token.pendingOf(ALICE), 1_000 + 500, 1);
        assertApproxEqAbs(token.pendingOf(BOB), 6_000 + 2_000, 1);
    }

    /// @notice R-TOK-6: `bindHook` is one-shot and Portal-only, and refuses to freeze the list around a part that is
    ///         not excluded (Portal 8 audit 3.11).
    function test_R_TOK_6_bindOneShotPortalOnly() public {
        vm.expectRevert(ArgusV6Token.AlreadyBound.selector);
        token.bindHook(address(hook), address(escrow), LOCKER, address(vault), address(lineControl));

        ArgusV6Token fresh = factory.deploy("Fresh", "FR");
        vm.prank(ALICE);
        vm.expectRevert(ArgusV6Token.NotPortal.selector);
        fresh.bindHook(address(hook), address(escrow), LOCKER, address(vault), address(lineControl));
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Token.PlumbingNotExcluded.selector, address(hook)));
        fresh.bindHook(address(hook), address(escrow), LOCKER, address(vault), address(lineControl));
        fresh.exclude(address(hook));
        fresh.exclude(address(escrow));
        fresh.exclude(LOCKER);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Token.PlumbingNotExcluded.selector, address(vault)));
        fresh.bindHook(address(hook), address(escrow), LOCKER, address(vault), address(lineControl));
        fresh.exclude(address(vault));
        vm.expectRevert(ArgusV6Token.ZeroAddress.selector);
        fresh.bindHook(address(hook), address(escrow), LOCKER, address(vault), address(0));
        // v2.24 IA2-003: the escrow's PoolManager must be excluded too (it is flagged as the inflow source).
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Token.PlumbingNotExcluded.selector, address(pm)));
        fresh.bindHook(address(hook), address(escrow), LOCKER, address(vault), address(lineControl));
        fresh.exclude(address(pm));
        fresh.bindHook(address(hook), address(escrow), LOCKER, address(vault), address(lineControl));
        assertTrue(fresh.isExcluded(address(pm)), "the PoolManager stays excluded (flagged, still excluded)");
        assertEq(fresh.hook(), address(hook));
        assertEq(fresh.vault(), address(vault));
        assertEq(fresh.lineControl(), address(lineControl));
    }

    // ================================================================ R-TOK-5 markPool
    function _listed(VenueKind kind) internal returns (MockDexFactory f) {
        f = new MockDexFactory();
        vm.prank(SAFE);
        lineControl.addDexFactory(address(f), kind);
    }

    function _poolWithRewards(MockDexFactory f, uint24 fee, int24 ts) internal returns (MockDexPool p) {
        p = new MockDexPool(address(f), address(token), address(quote), fee, ts);
        f.register(p);
        _give(address(p), 100e18); // the pool holds tokens like a holder ...
        _give(ALICE, 100e18);
        vm.prank(address(hook));
        token.accrueQuoteReward(2_000); // ... and has earned half of this
    }

    /// @notice Delta D1 (I8d): a factory listed with the WRONG kind makes `markPool` through it revert (its stored kind
    ///         fixes the lookup; here a tick-spacing pool looked up as fee-keyed), so it cannot have been used. After the
    ///         Safe's one `correctDexFactoryKind`, `markPool` for that venue succeeds.
    ///         Cites R-LC-3 (spec v2.30 §0.21 item 1e: a corrected kind fixes the factory lookup for `markPool`;
    ///         AF-44 / AF-74).
    function test_DeltaD1_I8d_markPoolAfterKindCorrection() public {
        MockDexFactory f = _listed(VenueKind.V3_FEE); // wrong: the venue is CL tick-spacing
        MockDexPool p = _poolWithRewards(f, 0, 60);
        vm.expectRevert(ArgusV6Token.PoolNotConfirmed.selector);
        token.markPool(address(p));
        assertFalse(token.isExcluded(address(p)));

        vm.prank(SAFE);
        lineControl.correctDexFactoryKind(address(f), VenueKind.CL_TICKSPACING);
        uint256 pending = token.pendingOf(address(p));
        vm.expectEmit(address(token));
        emit ArgusV6Token.PoolMarked(address(p), address(f), pending);
        token.markPool(address(p));
        assertTrue(token.isExcluded(address(p)));
    }

    /// @notice R-TOK-5: each of the four venue kinds confirms its pool by the lookup its stored kind fixes; the pool's
    ///         pending rewards move to `poolForfeitRaw` and it is excluded (I-8); later accruals skip it.
    function test_R_TOK_5_markPoolAllFourKinds() public {
        VenueKind[4] memory kinds = [VenueKind.V2, VenueKind.V3_FEE, VenueKind.CL_TICKSPACING, VenueKind.ALGEBRA];
        uint24[4] memory fees = [uint24(0), 3_000, 0, 0];
        int24[4] memory spacings = [int24(0), 0, 60, 0];
        uint256 forfeitBefore;
        for (uint256 i; i < 4; ++i) {
            MockDexFactory f = _listed(kinds[i]);
            MockDexPool p = _poolWithRewards(f, fees[i], spacings[i]);
            uint256 pending = token.pendingOf(address(p));
            assertGt(pending, 0);
            uint256 supplyBefore = token.eligibleSupply();
            vm.expectEmit(address(token));
            emit ArgusV6Token.PoolMarked(address(p), address(f), pending);
            token.markPool(address(p)); // permissionless
            assertTrue(token.isExcluded(address(p)));
            assertEq(token.pendingOf(address(p)), 0);
            assertEq(token.poolForfeitRaw(), forfeitBefore + pending);
            assertEq(token.eligibleSupply(), supplyBefore - 100e18);
            forfeitBefore = token.poolForfeitRaw();
            // Idempotent.
            token.markPool(address(p));
            assertEq(token.poolForfeitRaw(), forfeitBefore);
        }
        (uint256 accepted, uint256 reclassIn, uint256 withdrawn,) = token.ledgerTotals();
        assertEq(accepted, reclassIn + withdrawn + token.rawLiability(), "forfeits are withdrawn from the ledger");
    }

    /// @notice v2.24 IA2-003 + R-TOK-5: a pool that received launch tokens out of the PoolManager in this transaction
    ///         (a v4 -> v2 arbitrage leg) holds them as inflow: they earn nothing on this transaction's accruals, and
    ///         `markPool` settles the pool at its earning balance and takes its inflow out of the total with it. (The
    ///         steps from the PoolManager's transfer on are one transaction, `oneTx_markPoolDropsThePoolsInflow`.)
    function test_IA2R2_markPoolDropsThePoolsInflow() public {
        MockDexFactory f = _listed(VenueKind.V2);
        MockDexPool p = _poolWithRewards(f, 0, 0); // holds 100e18, ALICE 100e18; the pool earned 1,000
        _give(address(pm), 50e18); // tokens inside the PoolManager (excluded)
        this.oneTx_markPoolDropsThePoolsInflow(p);
    }

    function oneTx_markPoolDropsThePoolsInflow(MockDexPool p) external {
        vm.prank(address(pm));
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        token.transfer(address(p), 50e18); // out of the PoolManager: inflow
        assertEq(token.inflowOf(address(p)), 50e18);
        assertEq(token.inflowTotal(), 50e18);
        vm.prank(address(hook));
        token.accrueQuoteReward(3_000); // over 200e18 earning: the pool's 100e18 earn 1,500, its inflow nothing
        assertApproxEqAbs(token.pendingOf(address(p)), 2_500, 1);
        assertApproxEqAbs(token.pendingOf(ALICE), 2_500, 1);
        uint256 pending = token.pendingOf(address(p));
        uint256 supplyBefore = token.eligibleSupply();
        token.markPool(address(p));
        assertEq(token.poolForfeitRaw(), pending, "forfeit = what its earning balance earned");
        assertEq(token.eligibleSupply(), supplyBefore - 150e18, "its whole balance leaves the cohort");
        assertEq(token.inflowOf(address(p)), 0, "its inflow is dropped");
        assertEq(token.inflowTotal(), 0, "and leaves the total with it");
    }

    /// @notice IA-F2 (V-A-01, M's deny-by-default, revising his IA-R2 Q2 answer): launch tokens transferred out of ANY
    ///         excluded address are this transaction's inflow, not only out of the PoolManager and marked pools. An
    ///         excluded address that pays out within a transaction is a hop that launders a loan (the PositionManager's
    ///         `SWEEP` was one: test/ia/IAVAPosmSweep.t.sol), so no excluded sender is trusted to be "a payout only".
    ///         Before the mark, a pool is an ordinary holder. Excluded-to-excluded transfers move no inflow. (Everything
    ///         after the pool is funded is one transaction, `oneTx_everyExcludedSenderIsAnInflowSource`.)
    function test_IAF2_everyExcludedSenderIsAnInflowSource() public {
        MockDexFactory f = _listed(VenueKind.V3_FEE);
        MockDexPool p = _poolWithRewards(f, 3_000, 0); // holds 100e18, ALICE 100e18
        this.oneTx_everyExcludedSenderIsAnInflowSource(p);
    }

    function oneTx_everyExcludedSenderIsAnInflowSource(MockDexPool p) external {
        vm.prank(address(p));
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        token.transfer(BOB, 10e18);
        assertEq(token.inflowOf(BOB), 0, "an unmarked pool is an ordinary holder");
        token.markPool(address(p));
        vm.prank(address(p));
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        token.transfer(BOB, 40e18);
        assertEq(token.inflowOf(BOB), 40e18, "out of a marked pool: inflow");
        assertEq(token.inflowTotal(), 40e18);
        // Every other excluded sender: inflow too.
        _give(ALICE, 5e18); // out of the Portal
        address[8] memory others = [
            address(vault),
            address(desk),
            address(escrow),
            LOCKER,
            address(executor),
            address(identity),
            ROUTER,
            address(hook)
        ];
        for (uint256 i; i < others.length; ++i) {
            _give(others[i], 1e18);
            vm.prank(others[i]);
            // forge-lint: disable-next-line(erc20-unchecked-transfer)
            token.transfer(ALICE, 1e18);
        }
        assertEq(token.inflowOf(ALICE), 13e18, "Portal, vault, desk, escrow, locker, executor, identity, router, hook");
        assertEq(token.inflowTotal(), 53e18);
        // Excluded to excluded: no inflow anywhere.
        _give(address(vault), 2e18);
        vm.prank(address(vault));
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        token.transfer(address(desk), 2e18);
        assertEq(token.inflowOf(address(desk)), 0);
        assertEq(token.inflowTotal(), 53e18);
        // An accrual over the earning supply: only ALICE's 100e18 and BOB's 10e18 earn.
        uint256 a0 = token.pendingOf(ALICE);
        uint256 b0 = token.pendingOf(BOB);
        vm.prank(address(hook));
        token.accrueQuoteReward(11_000);
        assertApproxEqAbs(token.pendingOf(ALICE) - a0, 10_000, 1, "ALICE earns on its 100e18 only");
        assertApproxEqAbs(token.pendingOf(BOB) - b0, 1_000, 1, "BOB earns on its 10e18 only");
        // Inflow returned to any excluded address leaves the total.
        vm.prank(BOB);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        token.transfer(address(p), 40e18);
        vm.prank(ALICE);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        token.transfer(ROUTER, 13e18);
        assertEq(token.inflowOf(BOB), 0);
        assertEq(token.inflowOf(ALICE), 0);
        assertEq(token.inflowTotal(), 0);
    }

    /// @notice R-TOK-5 refusals: no code; `factory()` not exactly 32 bytes / dirty / zero; factory not listed; a pool
    ///         of another pair; a periphery contract that merely exposes `factory()`; a pool the factory does not
    ///         confirm (wrong fee / tick spacing); and nothing before the bind.
    function test_R_TOK_5_markPoolRefusals() public {
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Token.NoCode.selector, ALICE));
        token.markPool(ALICE);
        for (uint256 m; m < 3; ++m) {
            MockBadFactoryReturn bad = new MockBadFactoryReturn(m, address(token));
            vm.expectRevert(ArgusV6Token.BadFactoryReturn.selector);
            token.markPool(address(bad));
        }
        MockDexFactory unlisted = new MockDexFactory();
        MockDexPool p0 = new MockDexPool(address(unlisted), address(token), address(quote), 0, 0);
        unlisted.register(p0);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6Token.FactoryNotListed.selector, address(unlisted)));
        token.markPool(address(p0));

        MockDexFactory v3 = _listed(VenueKind.V3_FEE);
        MockDexPool other = new MockDexPool(address(v3), address(quote), address(0xD00D), 3_000, 0);
        v3.register(other);
        vm.expectRevert(ArgusV6Token.NotThisTokensPool.selector);
        token.markPool(address(other));

        // A periphery contract that merely exposes factory()/token0()/token1(): the factory never confirms it. Under a
        // V2 factory the lookup answers another address (PoolNotConfirmed); under a V3 factory it does not even expose
        // fee(), so the call reverts before the lookup. Either way it is refused.
        MockDexFactory v2 = _listed(VenueKind.V2);
        MockDexPool realPair = new MockDexPool(address(v2), address(token), address(quote), 0, 0);
        v2.register(realPair);
        MockPeriphery peri = new MockPeriphery(address(v2), address(token), address(quote));
        vm.expectRevert(ArgusV6Token.PoolNotConfirmed.selector);
        token.markPool(address(peri));
        MockPeriphery peri3 = new MockPeriphery(address(v3), address(token), address(quote));
        vm.expectRevert();
        token.markPool(address(peri3));
        assertFalse(token.isExcluded(address(peri)));
        assertFalse(token.isExcluded(address(peri3)));

        MockDexPool unregistered = new MockDexPool(address(v3), address(token), address(quote), 500, 0);
        vm.expectRevert(ArgusV6Token.PoolNotConfirmed.selector);
        token.markPool(address(unregistered));

        // A CL pool registered under a V3_FEE factory is looked up by fee (0), not spacing: not confirmed.
        MockDexPool cl = new MockDexPool(address(v3), address(token), address(quote), 0, 60);
        v3.register(cl);
        MockDexFactory clf = _listed(VenueKind.CL_TICKSPACING);
        MockDexPool clWrong = new MockDexPool(address(clf), address(token), address(quote), 3_000, 0);
        clf.register(clWrong);
        vm.expectRevert(ArgusV6Token.PoolNotConfirmed.selector);
        token.markPool(address(clWrong));

        ArgusV6Token fresh = factory.deploy("Fresh", "FR");
        vm.expectRevert(ArgusV6Token.NotBound.selector);
        fresh.markPool(address(p0));
    }
}
