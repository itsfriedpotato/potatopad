// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Test.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {ArgusV6LaneExecutor} from "../../src/ArgusV6LaneExecutor.sol";
import {IArgusV6LaneExecutor} from "../../src/interfaces/IArgusV6LaneExecutor.sol";
import {IArgusV6Escrow} from "../../src/interfaces/IArgusV6Escrow.sol";
import {ArgusV6Fees} from "../../src/libraries/ArgusV6Fees.sol";
import {Lane, CrankGroup, SkipReason, LaunchRecord} from "../../src/types/ArgusV6Types.sol";
import {P4aBase} from "./P4aBase.sol";

/// @notice P4a unit tests for `ArgusV6LaneExecutor` (PRD v2.12 §6.14, R-EX-0…R-EX-5) on the real P1a/P1b/P1c
///         contracts. Every parameter is PROVISIONAL (DEC-1, E1a/E1b/E1i): these tests check the rules as written; the
///         attack suite and the Portal 8 replay are R10.
contract ArgusV6LaneExecutorTest is P4aBase {
    uint8[3] DECS = [6, 8, 18];

    // ================================================================ R-EX-0: BUY = burn, one swap
    /// R-EX-0, R-EX-5, R-EX-3: one swap, every token bought straight to 0x…dEaD, the BURN budget down by the quote
    /// spent; both orderings; 6/8/18-decimal quotes. Lane removal (2026-10-10): the BUY group is the burn lane alone.
    function test_R_EX_0_buyBurnInOneSwap_allOrderingsDecimals() public {
        uint256 checked;
        for (uint256 d; d < 3; ++d) {
            for (uint256 o; o < 2; ++o) {
                L memory l = _launch(_cfg(DECS[d], o == 0));
                _fund(l, 1_000 * 10 ** l.dec);
                _next(20);
                uint256 bB = _budget(l, Lane.BURN);
                uint256 bQ = _budget(l, Lane.LIQUIDITY);
                uint256 dead0 = l.token.balanceOf(DEAD);
                uint256 receipts0 = l.escrow.receipts();

                vm.recordLogs();
                ex.crankBuy(address(l.token));
                Vm.Log[] memory logs = vm.getRecordedLogs();
                CrankLog memory r = _parse(logs, CrankGroup.BUY);
                assertTrue(r.cranked && r.burned && !r.skipped, "executed");
                assertEq(_swapsBy(logs, address(ex)), 1, "ONE swap");

                assertGt(r.burnQuote, 0);
                assertGt(r.burnTokens, 0);
                assertEq(l.token.balanceOf(DEAD) - dead0, r.burnTokens, "every token bought to dEaD");
                assertEq(l.token.balanceOf(address(vault)), 0, "nothing reaches the vault slot");
                assertEq(_budget(l, Lane.BURN), bB - r.burnQuote, "burn budget falls by its quote");
                assertEq(_budget(l, Lane.LIQUIDITY), bQ, "liquidity untouched");
                assertEq(l.escrow.receipts(), receipts0, "a draw is not income");
                assertEq(l.token.balanceOf(address(ex)), 0, "executor keeps no tokens");
                assertEq(l.quote.balanceOf(address(ex)), 0, "executor keeps no quote");
                ++checked;
            }
        }
        assertEq(checked, 6);
    }

    /// Lane removal (2026-10-10): a BUY crank sends EVERY token it bought to 0x…dEaD. The PoolManager's token balance
    /// falls by exactly what dEaD gains, and nothing else moves: the executor, the vault slot, the escrow and the
    /// locker hold no more launch tokens than before. `Burned` reports the whole swap output. Both orderings, a
    /// burn-heavy and a burn-light allocation, and a partial fill (the swap stopped at the bound).
    function test_LaneRemoval_buyCrankSendsEveryBoughtTokenToDead() public {
        uint16[4][2] memory allocs = [[uint16(2_000), 6_000, 2_000, 0], [uint16(1_000), 500, 3_000, 5_500]];
        for (uint256 a; a < 2; ++a) {
            for (uint256 o; o < 2; ++o) {
                for (uint256 boost; boost < 2; ++boost) {
                    L memory l = _launch(_cfgTax(6, o == 0, 1_000, 1_000, allocs[a]));
                    _fund(l, 10_000e6);
                    _next(20);
                    address[5] memory others =
                        [address(ex), address(vault), address(l.escrow), address(l.locker), address(this)];
                    uint256[5] memory held;
                    for (uint256 i; i < 5; ++i) {
                        held[i] = l.token.balanceOf(others[i]);
                    }
                    uint256 dead0 = l.token.balanceOf(DEAD);
                    uint256 pm0 = l.token.balanceOf(address(pm));
                    if (boost == 1) posm.setLiquidityBoostBps(2_000); // the swap stops at the bound
                    CrankLog memory r = _crankBuy(l);
                    posm.setLiquidityBoostBps(0);
                    assertTrue(r.cranked && r.burned, "BUY executed");
                    assertGt(r.burnTokens, 0);
                    uint256 bought = pm0 - l.token.balanceOf(address(pm));
                    assertEq(bought, r.burnTokens, "Burned reports the whole swap output");
                    assertEq(l.token.balanceOf(DEAD) - dead0, bought, "every bought token to dEaD");
                    for (uint256 i; i < 5; ++i) {
                        assertEq(l.token.balanceOf(others[i]), held[i], "no launch token anywhere else");
                    }
                }
            }
        }
    }

    /// Lane removal (2026-10-10): no function can route quote into a lock. The executor has no lock entry point or
    /// getter (each old selector reverts: no fallback), the escrow refuses lane index 4 on every lane entry point (enum
    /// decoding), and a full `crank` emits neither of the old lock events, gives the vault slot no token and no
    /// allowance, and leaves the executor holding no quote.
    /// Cites R-EX-0 and R-EX-5 as amended in spec v2.29 (lane removal: no lock lane; `Locked` / `LockDeferred` gone).
    function test_LaneRemoval_noFunctionRoutesQuoteIntoALock() public {
        L memory l = _launch(_cfg(6, true));
        _fund(l, 10_000e6);
        _next(20);
        // The executor: the removed lock surface is gone.
        string[5] memory gone =
            ["retryLock(address)", "lockVault()", "LOCK_VAULT_GAS()", "lockPending(address)", "budgetLock()"];
        for (uint256 i; i < 5; ++i) {
            (bool ok,) = address(ex).call(abi.encodeWithSignature(gone[i], address(l.token)));
            assertFalse(ok, gone[i]);
        }
        // The escrow: lane 4 does not exist for the executor's draw, its refund, or the budget view.
        vm.startPrank(address(ex));
        (bool okDraw,) = address(l.escrow).call(abi.encodeWithSelector(IArgusV6Escrow.drawBudget.selector, 1, 4));
        (bool okRefund,) = address(l.escrow).call(abi.encodeWithSelector(IArgusV6Escrow.refundBudget.selector, 4, 0));
        vm.stopPrank();
        (bool okBudget,) = address(l.escrow).call(abi.encodeWithSelector(IArgusV6Escrow.laneBudget.selector, 4));
        assertFalse(okDraw || okRefund || okBudget, "lane 4 refused everywhere");
        // A full crank: no lock event, nothing to the vault slot, no approval to it.
        bytes32 lockedTopic = keccak256("Locked(address,uint256,uint256,address)");
        bytes32 deferredTopic = keccak256("LockDeferred(address,uint256,uint256,uint256)");
        vm.recordLogs();
        ex.crank(address(l.token));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertTrue(_parse(logs, CrankGroup.BUY).cranked, "BUY executed");
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics.length == 0) continue;
            assertTrue(logs[i].topics[0] != lockedTopic && logs[i].topics[0] != deferredTopic, "no lock event");
        }
        assertEq(l.token.balanceOf(address(vault)), 0);
        assertEq(l.quote.balanceOf(address(vault)), 0);
        assertEq(l.token.allowance(address(ex), address(vault)), 0);
        assertEq(l.quote.allowance(address(ex), address(vault)), 0);
        assertEq(l.quote.balanceOf(address(ex)), 0);
    }

    /// R-EX-0: no amount argument on any entry point (Andrew #7).
    function test_R_EX_0_noAmountArgument() public view {
        assertEq(ex.crank.selector, bytes4(keccak256("crank(address)")));
        assertEq(ex.crankBuy.selector, bytes4(keccak256("crankBuy(address)")));
        assertEq(ex.crankLiquidity.selector, bytes4(keccak256("crankLiquidity(address)")));
    }

    /// R-EX-0: `crank(token)` runs BUY then LIQUIDITY, sharing the anchor; each group is charged off its OWN bucket
    /// level (v2.14, P4b F-1).
    function test_R_EX_0_crankRunsBothGroupsSharedAnchorAndBucket() public {
        // A small BUY budget leaves room under the shared bound for the LIQUIDITY group in the same call.
        L memory l = _launch(_cfgTax(6, false, 1_000, 1_000, [uint16(1_000), 1_000, 3_000, 5_000]));
        _pumpTicks(l, ALICE, 3_000); // give the position a quote share
        _fund(l, 10e6);
        _next(1_200);
        (uint256 lvB, uint256 lvL,,) = _levels(l);
        vm.recordLogs();
        ex.crank(address(l.token));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        CrankLog memory b = _parse(logs, CrankGroup.BUY);
        CrankLog memory q = _parse(logs, CrankGroup.LIQUIDITY);
        assertTrue(b.cranked && q.cranked && q.liqAdded, "both groups ran");
        assertEq(_swapsBy(logs, address(ex)), 2, "one swap per group");
        (uint256 anchor, uint256 ab, uint256 lb, uint256 ll) = _stateTuple(l);
        assertEq(ab, vm.getBlockNumber(), "anchor stored this block");
        assertEq(lb, vm.getBlockNumber());
        assertEq(ll, vm.getBlockNumber());
        assertEq(q.anchorTickUp, b.anchorTickUp, "one anchor per launch per block");
        assertEq(b.levelAfter, lvB - b.charge);
        assertEq(q.levelAfter, lvL - q.charge, "LIQUIDITY's own level, untouched by BUY's charge");
        (uint256 sB, uint256 sL,,) = _bucketTuple(l);
        assertEq(sB, b.levelAfter, "slot 2: BUY's level");
        assertEq(sL, q.levelAfter, "slot 2: LIQUIDITY's level");
        // Both swaps end under the one bound.
        assertLe(_up(l, _sqrtPool(l)), FullMath.mulDiv(anchor, ex.moveFactorX96(), 1 << 96) + 1);
    }

    // ================================================================ R-EX-4: the liquidity group
    /// R-EX-4, R-LCK-1: swap the share, add to the SAME position through the locker, sized against the locker's range;
    /// both orderings, 6/8/18 decimals; unspent quote back through `refundBudget`.
    function test_R_EX_4_liquiditySamePositionAllOrderingsDecimals() public {
        for (uint256 d; d < 3; ++d) {
            for (uint256 o; o < 2; ++o) {
                L memory l = _launch(_cfgTax(DECS[d], o == 0, 100, 100, [uint16(3_000), 0, 3_000, 4_000]));
                _pumpTicks(l, ALICE, 4_000); // the price inside the range: the position holds both legs
                _fund(l, 200 * 10 ** l.dec);
                _next(400);
                uint128 liq0 = posm.realPositionLiquidity(l.positionId);
                uint256 next0 = posm.nextTokenId();
                uint256 bQ = _budget(l, Lane.LIQUIDITY);
                uint256 receipts0 = l.escrow.receipts();

                vm.recordLogs();
                ex.crankLiquidity(address(l.token));
                Vm.Log[] memory logs = vm.getRecordedLogs();
                CrankLog memory q = _parse(logs, CrankGroup.LIQUIDITY);
                assertTrue(q.cranked && q.liqAdded, "executed");
                assertEq(_swapsBy(logs, address(ex)), 1);
                assertGt(q.liqAdded_, 0);
                assertEq(posm.realPositionLiquidity(l.positionId) - liq0, q.liqAdded_, "the SAME position grew");
                assertEq(posm.nextTokenId(), next0, "never a new position");
                assertEq(posm.ownerOf(l.positionId), address(l.locker));
                assertEq(l.quote.balanceOf(address(l.locker)), 0, "nothing sits in the locker");
                assertEq(l.token.balanceOf(address(l.locker)), 0);
                assertEq(_budget(l, Lane.LIQUIDITY), bQ - q.liqQuoteSwapped - q.liqQuoteAdded, "budget accounting");
                assertEq(l.escrow.receipts(), receipts0, "refund is never income (B8)");
                assertEq(l.quote.balanceOf(address(ex)), 0, "no quote kept");
                // The residue (P4a Q-4): tokens bought but not pairable at the post-swap price stay for the next add.
                assertEq(l.token.balanceOf(address(ex)), q.liqTokensBought - q.liqTokensAdded);
            }
        }
    }

    /// R-EX-4 v2.13 (P4a Q-4): the swap share is taken at the price the swap is planned to reach, so at the opening
    /// price (position ~all tokens) the first add pairs ≥ 90% of the tokens bought (PROVISIONAL target; v2.12 paired
    /// 0.08%) AND uses ≥ 90% of the quote drawn for the add. Sole LIQUIDITY group; budgets from ~1.4 to ~2,800 quote,
    /// so the planned price is inside the bound (small) and at the bound (large; at 10%/10% CAP is 1,053 ticks, far
    /// above the 100-tick bound, so the bound alone caps it). The residue carry stays: what is not paired is kept
    /// (never sold, never burned) and offered to the next add of the same launch.
    function test_R_EX_4_openingPricePairsAtPlannedPrice() public {
        uint256[4] memory funds = [uint256(5e6), 50e6, 10_000e6, 10_000e6];
        for (uint256 o; o < 2; ++o) {
            for (uint256 k; k < funds.length; ++k) {
                uint16 tax = k == 3 ? 1_000 : 100;
                L memory l = _launch(_cfgTax(6, o == 0, tax, tax, [uint16(3_000), 0, 3_000, 4_000]));
                _fund(l, funds[k]);
                _next(20);
                vm.recordLogs();
                ex.crankLiquidity(address(l.token));
                Vm.Log[] memory logs = vm.getRecordedLogs();
                CrankLog memory q = _parse(logs, CrankGroup.LIQUIDITY);
                assertTrue(q.cranked && q.liqAdded);
                uint256 residue = l.token.balanceOf(address(ex));
                assertEq(residue, q.liqTokensBought - q.liqTokensAdded);
                assertGe(q.liqTokensAdded * 10_000, q.liqTokensBought * 9_000, "Q-4: >= 90% of tokens paired");
                (uint256 drawn,) = _liquidityDrawRefund(logs, address(l.escrow));
                uint256 forAdd = drawn - q.liqQuoteSwapped;
                assertGe(q.liqQuoteAdded * 10_000, forAdd * 9_000, "Q-4: >= 90% of the quote for the add used");
                if (k != 1) continue;
                // Price rises (public buys); the next add offers the residue too.
                _pumpTicks(l, ALICE, 4_000);
                _fund(l, 50e6);
                _next(1_200);
                CrankLog memory q2 = _crankLiq(l);
                assertTrue(q2.cranked && q2.liqAdded);
                assertGt(q2.liqTokensAdded, 0);
                assertEq(l.token.balanceOf(address(ex)), residue + q2.liqTokensBought - q2.liqTokensAdded);
            }
        }
    }

    /// R-EX-4 v2.13 (P4a Q-4) when the BUCKET sizes the swap (default allocation, deep backlog: LIQUIDITY's allowance is
    /// a third of CAP, under the bound): the planned price is the one `bucketQ` reaches, so both legs pair. ≥ 90% of
    /// the bought tokens are added AND ≥ 90% of the quote drawn for the add is used (little is refunded).
    function test_R_EX_4_openingPricePairsWhenBucketSizes() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_cfg(6, o == 0));
            _fund(l, 10_000e6);
            _next(20);
            vm.recordLogs();
            ex.crankLiquidity(address(l.token));
            Vm.Log[] memory logs = vm.getRecordedLogs();
            CrankLog memory q = _parse(logs, CrankGroup.LIQUIDITY);
            assertTrue(q.cranked && q.liqAdded);
            assertLt(q.charge, 40 * UNIT, "the bucket (a third of CAP), not the bound, sized it");
            (uint256 drawn, uint256 refunded) = _liquidityDrawRefund(logs, address(l.escrow));
            uint256 forAdd = drawn - q.liqQuoteSwapped;
            assertEq(refunded, forAdd - q.liqQuoteAdded);
            assertGe(q.liqTokensAdded * 10_000, q.liqTokensBought * 9_000, "tokens paired");
            assertGe(q.liqQuoteAdded * 10_000, forAdd * 9_000, "the quote drawn for the add is used");
        }
    }

    function _liquidityDrawRefund(Vm.Log[] memory logs, address escrow)
        internal
        pure
        returns (uint256 drawn, uint256 refunded)
    {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != escrow || uint256(logs[i].topics[2]) != uint256(Lane.LIQUIDITY)) continue;
            if (logs[i].topics[0] == IArgusV6Escrow.ExecutorDraw.selector) {
                drawn += abi.decode(logs[i].data, (uint256));
            }
            if (logs[i].topics[0] == IArgusV6Escrow.ExecutorRefund.selector) {
                refunded += abi.decode(logs[i].data, (uint256));
            }
        }
    }

    // ================================================================ R-EX-1: authenticate everything
    function test_R_EX_1_forgedTokenHookEscrowPositionRefused() public {
        L memory a = _launch(_cfg(6, true));
        L memory b = _launch(_cfg(6, false));
        _fund(a, 1_000e6);
        _next(20);

        // A token the Portal never launched.
        vm.expectRevert(abi.encodeWithSelector(IArgusV6LaneExecutor.NotALaunch.selector, address(0xBAD)));
        ex.crank(address(0xBAD));

        LaunchRecord memory good = this.launches(address(a.token));
        LaunchRecord memory r = this.launches(address(a.token)); // a fresh copy each time (memory structs alias)
        // A record (or token) naming another launch's hook / escrow / locker.
        r.hook = address(b.hook);
        _setRecord(address(a.token), r);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6LaneExecutor.BindingMismatch.selector, address(a.token)));
        ex.crankBuy(address(a.token));
        _setRecord(address(a.token), good);
        r = this.launches(address(a.token));
        r.escrow = address(b.escrow);
        _setRecord(address(a.token), r);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6LaneExecutor.BindingMismatch.selector, address(a.token)));
        ex.crankBuy(address(a.token));
        // Another launch's position (its pool key carries the other hook).
        _setRecord(address(a.token), good);
        r = this.launches(address(a.token));
        r.positionId = b.positionId;
        _setRecord(address(a.token), r);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6LaneExecutor.PoolMismatch.selector, address(a.token)));
        ex.crankBuy(address(a.token));
        // A wrong pool id.
        _setRecord(address(a.token), good);
        r = this.launches(address(a.token));
        r.poolId = keccak256("forged");
        _setRecord(address(a.token), r);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6LaneExecutor.PoolMismatch.selector, address(a.token)));
        ex.crankBuy(address(a.token));
        _setRecord(address(a.token), good);

        // The position is not owned by the launch's locker (Andrew #10).
        posm.forceOwner(a.positionId, address(0xA77AC4));
        vm.expectRevert(abi.encodeWithSelector(IArgusV6LaneExecutor.PositionMismatch.selector, address(a.token)));
        ex.crankLiquidity(address(a.token));
        posm.forceOwner(a.positionId, address(a.locker));

        // An escrow that names another executor.
        P4aBase.Cfg memory c = _cfg(6, true);
        c.escrowExecutor = address(0xE0E0);
        L memory z = _launch(c);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6LaneExecutor.EscrowMismatch.selector, address(z.token)));
        ex.crank(address(z.token));

        // The genuine record cranks.
        CrankLog memory ok = _crankBuy(a);
        assertTrue(ok.cranked);
    }

    /// §10 step 2 (v2.13, Q-D1): the Portal is wired once, by the `deployer` named in the constructor (the
    /// CREATE2 deployer is `msg.sender` at construction, so it could never call). Nothing cranks before it. The
    /// cross-check getter `portal()` (Q-D3) answers. (Lane removal: no vault argument and no `lockVault()`.)
    function test_R_EX_1_portalWiringOneShot() public {
        vm.expectRevert(IArgusV6LaneExecutor.ZeroAddress.selector);
        new ArgusV6LaneExecutor(IPoolManager(address(pm)), IPositionManager(address(posm)), address(0));
        ArgusV6LaneExecutor e2 =
            new ArgusV6LaneExecutor(IPoolManager(address(pm)), IPositionManager(address(posm)), BOB);
        assertEq(e2.deployer(), BOB);
        assertEq(e2.portal(), address(0));
        vm.expectRevert(IArgusV6LaneExecutor.PortalNotSet.selector);
        e2.crank(address(1));
        // Not the constructing address (here this test, standing in for the CREATE2 deployer), not anyone else.
        vm.expectRevert(IArgusV6LaneExecutor.NotDeployer.selector);
        e2.setPortal(address(this));
        vm.prank(ALICE);
        vm.expectRevert(IArgusV6LaneExecutor.NotDeployer.selector);
        e2.setPortal(address(this));
        vm.prank(BOB);
        vm.expectRevert(IArgusV6LaneExecutor.ZeroAddress.selector);
        e2.setPortal(address(0));
        vm.prank(BOB);
        vm.expectEmit(true, true, true, true, address(e2));
        emit IArgusV6LaneExecutor.PortalSet(address(this));
        e2.setPortal(address(this));
        assertEq(e2.portal(), address(this));
        vm.prank(BOB);
        vm.expectRevert(IArgusV6LaneExecutor.PortalAlreadySet.selector);
        e2.setPortal(address(this));
        // The callback accepts only the PoolManager, and only while a swap expects it.
        vm.expectRevert(IArgusV6LaneExecutor.NotPoolManager.selector);
        e2.unlockCallback("");
        vm.prank(address(pm));
        vm.expectRevert(IArgusV6LaneExecutor.UnexpectedCallback.selector);
        e2.unlockCallback("");
    }

    // ================================================================ R-EX-2: skips, in order, free
    /// R-EX-2: DUST, RATE, ROOM, BUCKET in that order; each emits `CrankSkipped`, never reverts and changes no state.
    function test_R_EX_2_skipOrderEachFreeAndEmitted() public {
        L memory l = _launch(_cfg(6, false));
        // DUST: nothing to spend.
        _assertSkip(l, CrankGroup.BUY, SkipReason.DUST);
        // DUST: a positive budget below minCrankRaw (the floor is on the group budget).
        _fund(l, 3e6); // BUY budget = 3e6 × 70% × 40% = 0.84e6 < 1e6
        assertGt(_budget(l, Lane.BURN), 0);
        _assertSkip(l, CrankGroup.BUY, SkipReason.DUST);

        _fund(l, 1_000e6);
        _next(20);
        assertTrue(_crankBuy(l).cranked);
        // RATE: the same block, then K - 1 blocks later.
        _assertSkip(l, CrankGroup.BUY, SkipReason.RATE);
        _next(ArgusV6Fees.K - 1);
        _assertSkip(l, CrankGroup.BUY, SkipReason.RATE);
        // RATE comes before ROOM: pump now (the pump is not accepted yet).
        _pumpTicks(l, ALICE, 1_000);
        _assertSkip(l, CrankGroup.BUY, SkipReason.RATE);
        // ROOM: past K, the unaccepted pump leaves no room (bound <= spot); it also comes before BUCKET (the
        // bucket is drained by the first crank).
        _next(1);
        _assertSkip(l, CrankGroup.BUY, SkipReason.ROOM);
        // BUCKET: let the reference accept the pump (no room problem), but keep the bucket short: the level is
        // CAP/3 + refill, and the BUY group's allowance is 2/3 of it.
        _next(110);
        _assertSkip(l, CrankGroup.BUY, SkipReason.BUCKET);
        // DUST comes before RATE: a crank that spends the whole (small) budget, then again in the same block.
        L memory k = _launch(_cfgTax(6, true, 100, 100, [uint16(3_000), 4_000, 3_000, 0]));
        _fund(k, 4e6); // BUY budget 1.12e6, under the move-fit: full = the whole budget
        _next(20);
        assertTrue(_crankBuy(k).cranked);
        assertLt(_budget(k, Lane.BURN), k.minCrank);
        _assertSkip(k, CrankGroup.BUY, SkipReason.DUST);
    }

    /// R-EX-2: a skip leaves `lastCrank`, the anchor, the bucket and the escrow untouched; the liquidity group skips
    /// the same way.
    function test_R_EX_2_skipLeavesStateUnchanged() public {
        L memory l = _launch(_cfg(8, true));
        _fund(l, 1_000e8);
        _next(20);
        assertTrue(_crankBuy(l).cranked);
        _next(3);
        _assertSkip(l, CrankGroup.BUY, SkipReason.RATE);
        // v2.14 (P4b F-1): BUY's crank no longer drains LIQUIDITY's level, so empty LIQUIDITY's own level to see its
        // BUCKET skip (BUY's level and the shared stamp are kept).
        (uint256 lvB,, uint256 blk, uint256 cap) = _bucketTuple(l);
        _storeBucket(l, lvB, 0, blk, cap);
        _assertSkip(l, CrankGroup.LIQUIDITY, SkipReason.BUCKET);
    }

    function _assertSkip(L memory l, CrankGroup g, SkipReason why) internal {
        bytes memory before = _snapshot(l);
        vm.recordLogs();
        if (g == CrankGroup.BUY) ex.crankBuy(address(l.token));
        else ex.crankLiquidity(address(l.token));
        CrankLog memory r = _parse(vm.getRecordedLogs(), g);
        assertTrue(r.skipped && !r.cranked, "skipped");
        assertEq(uint256(r.reason), uint256(why), "skip reason");
        assertEq(_snapshot(l), before, "slot 1, slot 2 and the escrow's draws unchanged");
    }

    function _snapshot(L memory l) internal view returns (bytes memory) {
        (uint256 a0, uint256 a1, uint256 a2, uint256 a3) = _stateTuple(l);
        bytes memory s1 = abi.encode(a0, a1, a2, a3);
        (a0, a1, a2, a3) = _bucketTuple(l);
        return abi.encode(
            s1,
            abi.encode(a0, a1, a2, a3),
            l.escrow.drawn(Lane.BURN),
            l.escrow.drawn(Lane.LIQUIDITY),
            l.token.balanceOf(address(ex))
        );
    }

    // ================================================================ R-EX-2: the bucket math
    /// θ (rounded down) and CAP = θ/2 from the immutable taxes; MAX_MOVE <= the smallest CAP (E1b).
    function test_R_EX_2_thetaAndCap() public view {
        assertEq(ex.theta(100, 100), 201);
        assertEq(ex.theta(200, 200), 404);
        assertEq(ex.theta(1_000, 1_000), 2_107);
        // ln(1/(0.99 × 0.90)) / ln(1.0001) = 1,154.1...
        assertEq(ex.theta(100, 1_000), 1_154);
        assertEq(ex.theta(1_000, 100), 1_154);
        assertLe(uint256(uint24(ArgusV6Fees.MAX_MOVE)) * UNIT, (ex.theta(100, 100) * UNIT) / 2);
    }

    /// R-EX-2 B1: charge and allowance are exact inverses, both from tick 0: charge(bucketQuote(a)) <= a, and tight.
    function testFuzz_R_EX_2_chargeIsInverseOfAllowance(uint256 yRef, uint256 allowance) public view {
        yRef = bound(yRef, 1e6, 1e36);
        allowance = bound(allowance, 0, 1_054e6); // up to CAP at 10%/10%
        uint256 q = ex.bucketQuote(yRef, allowance);
        uint256 charge = ex.bucketCharge(yRef, q);
        assertLe(charge, allowance, "charge <= allowance by construction");
        // Tight: one more quote-wei's worth of the next unit would overshoot. For deep positions the gap is a unit.
        if (yRef >= 1e15 && q > 0) assertLe(allowance - charge, 2, "tight to a unit");
    }

    /// R-EX-2 B1 rounding (the charge rounds UP): the allowance a charge stands for always covers the quote charged,
    /// bucketQuote(charge(q)) >= q, so no quote is ever spent unmetered.
    function testFuzz_R_EX_2_chargeCoversQuote(uint256 yRef, uint256 q) public view {
        yRef = bound(yRef, 1e6, 1e36);
        q = bound(q, 0, yRef / 10); // up to ~19 ticks of sqrt-price move; the bucket is far below MAX_TICK
        uint256 c = ex.bucketCharge(yRef, q);
        assertGe(ex.bucketQuote(yRef, c), q, "the charge covers the quote");
    }

    /// R-EX-2 B1 rounding: the allowance rounds DOWN (exact at whole ticks) and the charge rounds UP.
    function test_R_EX_2_bucketRoundingDirection() public view {
        uint256[4] memory ys = [uint256(1e9), 123_456_789e6, 1e24, 7e30];
        for (uint256 i; i < ys.length; ++i) {
            for (int24 t = 1; t <= 1_053; t += 104) {
                uint256 s = TickMath.getSqrtPriceAtTick(t);
                uint256 exact = FullMath.mulDiv(ys[i], s - (1 << 96), 1 << 96);
                // casting is safe: test values are small positive ticks / a valid sqrt price.
                // forge-lint: disable-next-line(unsafe-typecast)
                assertEq(ex.bucketQuote(ys[i], uint256(uint24(t)) * UNIT), exact, "whole tick: floor, no interpolation");
                // A quote that reaches tick t exactly or just past it is charged at least t ticks.
                uint256 qUp = FullMath.mulDivRoundingUp(ys[i], s - (1 << 96), 1 << 96);
                // casting is safe: test values are small positive ticks / a valid sqrt price.
                // forge-lint: disable-next-line(unsafe-typecast)
                assertGe(ex.bucketCharge(ys[i], qUp), uint256(uint24(t)) * UNIT, "charge rounds up");
                // One wei less than a whole-tick move is never charged more than the tick.
                // casting is safe: test values are small positive ticks / a valid sqrt price.
                // forge-lint: disable-next-line(unsafe-typecast)
                assertLe(ex.bucketCharge(ys[i], exact), uint256(uint24(t)) * UNIT);
            }
        }
        assertEq(ex.bucketCharge(1e18, 0), 0);
        assertEq(ex.bucketQuote(1e18, 0), 0);
        // Charging cranks separately is conservative: charge(a) + charge(b) >= charge(a + b).
        uint256 y = 5e20;
        assertGe(ex.bucketCharge(y, 1e18) + ex.bucketCharge(y, 2e18), ex.bucketCharge(y, 3e18));
    }

    /// R-EX-2 (v2.5: "40 of 40 bucket-sized cranks reverted" under v2.4): 40 executed cranks, each sized by the
    /// bucket at a different level from MAX_MOVE/2 to CAP: none reverts, each charge <= its allowance, and the level
    /// falls by exactly the charge. Below the MIN_FILL threshold the crank skips BUCKET, never reverts.
    function test_R_EX_2_bucketSizedSweep40() public {
        for (uint256 o; o < 2; ++o) {
            // BUY only (the liquidity lane is empty, so it counts 0 and BUY's cap_g is the whole CAP).
            L memory l = _launch(_cfgTax(6, o == 0, 100, 100, [uint16(3_000), 4_000, 3_000, 0]));
            _fund(l, 100_000e6);
            _next(20);
            uint256 cap = (ex.theta(100, 100) * UNIT) / 2;
            uint256 executed;
            uint256 snap = vm.snapshotState();
            for (uint256 i; i < 40; ++i) {
                uint256 level = 51e6 + ((cap - 51e6) * i) / 39;
                _storeBucket(l, level, 0, vm.getBlockNumber(), cap);
                int24 t0 = _tick(l);
                CrankLog memory r = _crankBuy(l);
                assertTrue(r.cranked, "a bucket-sized crank executes");
                assertLe(r.charge, level, "charge <= allowance");
                assertEq(r.levelAfter, level - r.charge);
                assertGe(r.charge + 1e6, level - 1e6, "the bucket bound the size");
                int24 moved = l.q0 ? t0 - _tick(l) : _tick(l) - t0;
                // casting is safe: test values are small positive ticks / a valid sqrt price.
                // forge-lint: disable-next-line(unsafe-typecast)
                assertLe(uint256(uint24(moved)), r.charge / UNIT + 1, "price moved no more than the charge");
                ++executed;
                vm.revertToState(snap);
            }
            assertEq(executed, 40);
            for (uint256 i; i < 10; ++i) {
                _storeBucket(l, (40e6 * i) / 9, 0, vm.getBlockNumber(), cap);
                CrankLog memory r = _crankBuy(l);
                assertTrue(r.skipped && r.reason == SkipReason.BUCKET, "below MIN_FILL: skip, never revert");
                vm.revertToState(snap);
            }
        }
    }

    /// R-EX-2: starts full at CAP; refills CAP per BUCKET_WINDOW, fractional (never truncated to 0 at K = 10), capped.
    /// v2.14: a sole group (the liquidity lane is empty, so it counts 0) has cap_g = CAP; the other level stays 0.
    function test_R_EX_2_bucketRefillFractionalAndCapped() public {
        L memory l = _launch(_cfgTax(6, false, 100, 100, [uint16(3_000), 4_000, 3_000, 0]));
        uint256 cap = (ex.theta(100, 100) * UNIT) / 2;
        assertEq(cap, 100_500_000);
        _fund(l, 100_000e6);
        (uint256 lvB, uint256 lvL, uint256 cB, uint256 cL) = _levels(l);
        assertEq(cB, cap, "sole group: cap_g = CAP");
        assertEq(cL, 0, "empty group: cap_g = 0");
        assertEq(lvB, cap, "a never-cranked launch is full");
        assertEq(lvL, 0);
        _next(20);
        CrankLog memory r = _crankBuy(l);
        assertTrue(r.cranked);
        uint256 after_ = r.levelAfter;
        _next(ArgusV6Fees.K);
        (lvB,,,) = _levels(l);
        assertEq(lvB, after_ + (cap * ArgusV6Fees.K) / ArgusV6Fees.BUCKET_WINDOW);
        assertEq((cap * ArgusV6Fees.K) / ArgusV6Fees.BUCKET_WINDOW, 837_500, "K blocks refill 0.8375 tick, not 0");
        _next(1);
        (lvB,,,) = _levels(l);
        assertEq(lvB, after_ + (cap * 11) / 1_200);
        _next(ArgusV6Fees.BUCKET_WINDOW);
        (lvB, lvL,,) = _levels(l);
        assertEq(lvB, cap, "never above CAP");
        assertEq(lvL, 0, "the empty group never refills");
        (,,, uint256 storedCap) = _bucketTuple(l);
        assertEq(storedCap, cap, "CAP cached once");
    }

    /// I-12 (R-EX-2 safety statement): over any run of h blocks, Σ executed charges <= CAP + CAP·h/BUCKET_WINDOW.
    function test_I_12_meteredSpendBoundOverWindow() public {
        L memory l = _launch(_cfgTax(6, true, 100, 100, [uint16(3_000), 4_000, 3_000, 0]));
        uint256 cap = (ex.theta(100, 100) * UNIT) / 2;
        _fund(l, 1_000_000e6);
        _next(20);
        _swap(l, BOB, true, 5_000e6); // BOB holds tokens to sell back
        _next(2_000);
        uint256 start = vm.getBlockNumber();
        uint256 sum;
        uint256 n;
        uint256 lot = l.token.balanceOf(BOB) / 200;
        for (uint256 i; i < 150; ++i) {
            CrankLog memory r = _crankBuy(l);
            if (r.cranked) {
                sum += r.charge;
                ++n;
            }
            // A public seller keeps giving room, so only the bucket limits.
            _swap(l, BOB, false, lot);
            _next(ArgusV6Fees.K);
            assertLe(sum, cap + (cap * (vm.getBlockNumber() - start)) / ArgusV6Fees.BUCKET_WINDOW, "I-12");
        }
        assertGe(n, 3, "the bucket paces a 1%/1% backlog to about one MAX_MOVE/2 crank per ~600 blocks");
    }

    // ================================================================ R-EX-2: group fairness
    /// R-EX-2 v2.5: forced `crankBuy`-first ordering in every block still leaves LIQUIDITY its allowance. Restated for
    /// v2.14 (P4b F-1): BUY is charged at most its OWN level, and a BUY crank leaves LIQUIDITY's level unchanged.
    function test_R_EX_2_groupFairnessBuyFirstStillLeavesLiquidity() public {
        L memory l = _launch(_cfgTax(6, false, 1_000, 1_000, [uint16(2_000), 3_000, 2_000, 3_000]));
        _pumpTicks(l, ALICE, 4_000);
        _fund(l, 5_000e6);
        _next(400);
        uint256 nb;
        uint256 nq;
        for (uint256 i; i < 60; ++i) {
            (uint256 lvB, uint256 lvL,,) = _levels(l);
            CrankLog memory b = _crankBuy(l);
            if (b.cranked) {
                ++nb;
                assertLe(b.charge, lvB, "BUY within its own level");
                (, uint256 lvL2,,) = _levels(l);
                assertEq(lvL2, lvL, "a BUY crank never spends LIQUIDITY's level");
            }
            CrankLog memory q = _crankLiq(l);
            if (q.cranked) ++nq;
            _next(ArgusV6Fees.K);
        }
        assertGt(nb, 0);
        assertGt(nq, 0, "LIQUIDITY is not starved");
    }

    /// R-EX-2: a group whose budget is under minCrankRaw counts as 0 even when it is not empty.
    function test_R_EX_2_subFloorNonEmptyGroupCountsZero() public {
        L memory l = _launch(_cfgTax(6, false, 100, 100, [uint16(3_000), 3_999, 3_000, 1]));
        _fund(l, 10_000e6);
        _next(20);
        uint256 bLiq = _budget(l, Lane.LIQUIDITY);
        assertGt(bLiq, 0);
        assertLt(bLiq, l.minCrank, "the liquidity group is under the floor");
        uint256 cap = (ex.theta(100, 100) * UNIT) / 2;
        (,, uint256 cB, uint256 cL) = _levels(l);
        assertEq(cB, cap, "the sub-floor group counts 0: BUY's cap_g is all of CAP");
        assertEq(cL, 0);
        // Pin BUY's level at 70 ticks so the allowance (not the 100-tick move-fit) sizes the crank.
        _storeBucket(l, 70e6, 5e6, vm.getBlockNumber(), cap);
        CrankLog memory r = _crankBuy(l);
        assertTrue(r.cranked);
        assertGe(r.charge + 10, 70e6, "BUY's allowance is its whole level (a 1/4,000 share would cost ~17,500 units)");
        (, uint256 sL,,) = _bucketTuple(l);
        assertEq(sL, 0, "the sub-floor group's level is cut to its cap_g of 0");
    }

    /// R-EX-2: a group whose budget is under minCrankRaw counts as 0, so the other group gets the whole level.
    function test_R_EX_2_subFloorGroupCountsZero() public {
        L memory l = _launch(_cfgTax(6, true, 100, 100, [uint16(3_000), 4_000, 3_000, 0]));
        _fund(l, 100_000e6);
        _next(20);
        CrankLog memory r = _crankBuy(l);
        // The whole CAP (100.5 ticks) was the allowance: the bucket-bound charge reaches nearly all of it.
        assertGe(r.charge, 100_000_000 - 1e6);
    }

    /// R-EX-2 v2.13 (P4a Q-1): BUCKET is measured against the group's fair share, so at 1%/1% (CAP 100.5) with the
    /// default allocation (burn 40%, liquidity 20%: LIQUIDITY holds 1/3 of Σ budgets) LIQUIDITY executes. Under v2.12
    /// (MIN_FILL × full only) this exact loop gave 0 in 30 tries. Then `crank(token)` runs both groups. (Forced
    /// `crankBuy`-first in separate calls is R10's attack suite: PORTAL9_P4B_REPORT.md.)
    function test_R_EX_2_minorityGroupExecutesAtFairShareOnePercent() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_cfg(6, o == 0)); // burn 40, liquidity 20
            _pumpTicks(l, ALICE, 4_000);
            _fund(l, 10_000e6);
            _next(2_000);
            uint256 nq;
            for (uint256 i; i < 30; ++i) {
                (, uint256 lvL,, uint256 cL) = _levels(l);
                CrankLog memory q = _crankLiq(l);
                if (q.cranked) {
                    ++nq;
                    assertLe(q.charge, lvL, "LIQUIDITY within its own level");
                    assertLe(lvL, cL);
                }
                _next(ArgusV6Fees.BUCKET_WINDOW / 10);
            }
            assertGt(nq, 0, "Q-1: the minority group executes at its fair share");
            // Both groups through `crank(token)` at keeper cadence (every K blocks), from an empty bucket.
            _storeBucket(l, 0, 0, vm.getBlockNumber(), (ex.theta(100, 100) * UNIT) / 2);
            uint256 nb;
            nq = 0;
            for (uint256 i; i < 240; ++i) {
                _next(ArgusV6Fees.K);
                vm.recordLogs();
                ex.crank(address(l.token));
                Vm.Log[] memory logs = vm.getRecordedLogs();
                if (_parse(logs, CrankGroup.BUY).cranked) ++nb;
                if (_parse(logs, CrankGroup.LIQUIDITY).cranked) ++nq;
            }
            assertGt(nb, 0, "BUY in crank()");
            assertGt(nq, 0, "LIQUIDITY in crank()");
        }
    }

    /// R-EX-2 v2.13 (P4a Q-1): `fairQ` is the quote for CAP × share(group) ticks at Y_ref. v2.14: the group's allowance
    /// is its own level, so with LIQUIDITY's level pinned just under and just over half its cap_g it skips BUCKET, then
    /// executes.
    function test_R_EX_2_bucketFairShareThreshold() public {
        L memory l = _launch(_cfg(6, false));
        _pumpTicks(l, ALICE, 4_000);
        _fund(l, 10_000e6);
        _next(2_000);
        uint256 cap = (ex.theta(100, 100) * UNIT) / 2;
        uint256 bBuy = _budget(l, Lane.BURN);
        uint256 bLiq = _budget(l, Lane.LIQUIDITY);
        // MIN_FILL × fairQ in ticks ≈ ½ × cap_g; the allowance is the group's own level, so the edge is level ≈ ½ cap_g.
        uint256 fairUnits = FullMath.mulDiv(cap, bLiq, bBuy + bLiq);
        (,, uint256 cB, uint256 cL) = _levels(l);
        assertEq(cL, fairUnits, "cap_g = CAP x share");
        // Each cap_g is floored on its own, so cB is cap - fairUnits or one unit under it (lane removal: BURN's budget is
        // now one floored figure, no longer burn + lock, and the two floors land 1 unit apart).
        assertLe(cap - fairUnits - cB, 1, "the two cap_g floors");
        // BUY's level is full (at its cap_g): it must not lend LIQUIDITY anything.
        _storeBucket(l, cB, (fairUnits * 45) / 100, vm.getBlockNumber(), cap);
        CrankLog memory q = _crankLiq(l);
        assertTrue(q.skipped && q.reason == SkipReason.BUCKET, "own level 45% of cap_g: under half the fair share");
        _storeBucket(l, cB, (fairUnits * 55) / 100, vm.getBlockNumber(), cap);
        q = _crankLiq(l);
        assertTrue(q.cranked, "own level 55% of cap_g: over half the fair share");
        assertLe(q.charge, (fairUnits * 55) / 100);
        assertLt(q.charge, fairUnits);
        (uint256 sB,,,) = _bucketTuple(l);
        assertEq(sB, cB, "BUY's level untouched by LIQUIDITY's charge");
    }

    /// R-EX-2 v2.13 (P4a Q-2), restated for v2.14 (P4b F-1, Q-B1): in `crank(token)` each group is charged off its own
    /// level, with `cap_g` from the budgets at the call's start. LIQUIDITY's allowance is its own level whatever BUY
    /// charged (v2.12 gave it a share of the post-BUY level, v2.13 a share of the start level), and the two charges sum
    /// to at most the two start levels.
    function test_R_EX_2_crankBothAllowancesFromStartLevel() public {
        L memory l = _launch(_cfgTax(6, false, 1_000, 1_000, [uint16(4_000), 3_000, 0, 3_000]));
        _next(20);
        // No public trading (its tax would add to the budgets). Budgets of about a 30-tick move each (equal shares), and a 50-tick level: BUY is bucket-bound at ~25 ticks;
        // LIQUIDITY's swap share is under 25 ticks, and over v2.12's post-BUY allowance of ~12.5.
        _fund(l, (_quoteForTicks(l, 30) * 10_000) / (7_000 * 3_000 / 10_000));
        uint256 cap = (ex.theta(1_000, 1_000) * UNIT) / 2;
        // 25 ticks each: the old shared 50-tick level split by the equal shares.
        _storeBucket(l, 25 * UNIT, 25 * UNIT, vm.getBlockNumber(), cap);
        (uint256 lvB, uint256 lvL, uint256 cB, uint256 cL) = _levels(l);
        assertEq(lvB, 25 * UNIT);
        assertEq(lvL, 25 * UNIT);
        assertLe(cB + cL, cap, "sum of cap_g <= CAP");
        vm.recordLogs();
        ex.crank(address(l.token));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        CrankLog memory b = _parse(logs, CrankGroup.BUY);
        CrankLog memory q = _parse(logs, CrankGroup.LIQUIDITY);
        assertTrue(b.cranked && q.cranked, "both groups run");
        assertLe(b.charge, lvB);
        assertLe(q.charge, lvL, "LIQUIDITY's allowance is its own level");
        // v2.12 read LIQUIDITY's allowance from the level after BUY's charge: smaller than what it was charged here.
        assertGt(q.charge, FullMath.mulDiv(lvB + lvL - b.charge, cL, cB + cL), "not a share of the post-BUY level");
        assertEq(b.levelAfter, lvB - b.charge);
        assertEq(q.levelAfter, lvL - q.charge, "LIQUIDITY's level is charged only its own crank");
        assertLe(b.charge + q.charge, lvB + lvL);
    }

    // ================================================================ R-EX-2: anchor, bound, one-sided guard
    /// R-EX-2: a dip never blocks a crank (no lower guard); the anchor is the dip spot and the bound sits MAX_MOVE
    /// above it.
    function test_R_EX_2_dipCranksExecute() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_cfgTax(6, o == 0, 1_000, 1_000, [uint16(2_000), 4_000, 2_000, 2_000]));
            _pumpTicks(l, ALICE, 3_000);
            _fund(l, 1_000e6);
            _next(400);
            _swap(l, ALICE, false, l.token.balanceOf(ALICE) / 2); // the dip
            uint256 spotUp = _up(l, _sqrtPool(l));
            CrankLog memory r = _crankBuy(l);
            assertTrue(r.cranked, "a dip crank executes");
            (uint256 anchor,,,) = _stateTuple(l);
            assertLe(anchor, spotUp, "anchor = min_up(spot, sqrtAt(eff))");
            uint256 after_ = _up(l, _sqrtPool(l));
            assertLe(after_, FullMath.mulDiv(anchor, ex.moveFactorX96(), 1 << 96) + 1, "ends <= bound");
        }
    }

    /// R-EX-2 (v1.9): the anchor is stored by the first executed crank of the block and SHARED, so after a dip the
    /// BUY and LIQUIDITY groups together stay under one bound (the dip spot x 1.0001^(MAX_MOVE/2)), not one each.
    function test_R_EX_2_sharedAnchorBoundsBothGroupsAfterDip() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_cfgTax(6, o == 0, 1_000, 1_000, [uint16(1_000), 1_000, 3_000, 5_000]));
            _pumpTicks(l, ALICE, 3_000);
            _fund(l, 10e6);
            _next(1_200);
            _swap(l, ALICE, false, l.token.balanceOf(ALICE) / 3); // a dip in the crank's own block
            uint256 dipUp = _up(l, _sqrtPool(l));
            vm.recordLogs();
            ex.crank(address(l.token));
            Vm.Log[] memory logs = vm.getRecordedLogs();
            assertTrue(_parse(logs, CrankGroup.BUY).cranked, "BUY ran");
            assertTrue(_parse(logs, CrankGroup.LIQUIDITY).cranked, "LIQUIDITY ran");
            (uint256 anchor,,,) = _stateTuple(l);
            assertLe(anchor, dipUp, "anchored at the dip");
            assertLe(
                _up(l, _sqrtPool(l)), FullMath.mulDiv(dipUp, ex.moveFactorX96(), 1 << 96) + 1, "one bound for both"
            );
        }
    }

    /// R-EX-2, R-HOOK-8: a pump is only accepted at MAX_STEP per block; once the pool is quiet the reference
    /// converges and the crank runs at the move-fit (~MAX_MOVE). 1 h ≈ 7,087 blocks at 0.508 s.
    function test_R_EX_2_quietPoolCranksAtMoveFitAfterOneHour() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_cfgTax(18, o == 0, 1_000, 1_000, [uint16(2_000), 4_000, 2_000, 2_000]));
            _fund(l, 1_000_000e18);
            _next(20);
            _pumpTicks(l, ALICE, 3_000);
            _next(ArgusV6Fees.K + 1);
            _assertSkip(l, CrankGroup.BUY, SkipReason.ROOM); // the pump is not accepted yet
            _next(7_087);
            int24 t0 = _tick(l);
            CrankLog memory r = _crankBuy(l);
            assertTrue(r.cranked);
            int24 moved = l.q0 ? t0 - _tick(l) : _tick(l) - t0;
            assertGe(moved, ArgusV6Fees.MAX_MOVE - 2, "move-fit");
            assertLe(moved, ArgusV6Fees.MAX_MOVE + 1);
        }
    }

    /// R-EX-2 + R-ESC-7 + R-HOOK-11: when the swap stops at the bound with quote left, the remainder goes back
    /// through `refundBudget` to the BURN lane, decrementing `drawn`; the budget falls by exactly the quote swapped; the
    /// executor's partial fill does not trip `PartialFill`.
    function test_R_EX_2_R_HOOK_11_refundAccountingAndPartialFill() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_cfgTax(6, o == 0, 1_000, 1_000, [uint16(2_000), 6_000, 2_000, 0]));
            _fund(l, 100_000e6);
            _next(20);
            posm.setLiquidityBoostBps(2_000); // the executor over-estimates the depth: the swap stops at the bound
            uint256 seenL = posm.getPositionLiquidity(l.positionId);
            uint256 spotUp0 = _up(l, _sqrtPool(l));
            uint256 bB = _budget(l, Lane.BURN);
            uint256 receipts0 = l.escrow.receipts();
            vm.recordLogs();
            ex.crankBuy(address(l.token));
            Vm.Log[] memory logs = vm.getRecordedLogs();
            CrankLog memory r = _parse(logs, CrankGroup.BUY);
            posm.setLiquidityBoostBps(0);
            assertTrue(r.cranked, "a partial fill executes (exempt from PartialFill)");
            (uint256 drawB, uint256 refB) = _drawsAndRefunds(logs, address(l.escrow));
            assertGt(refB, 0, "quote left over, back to BURN");
            assertEq(r.burnQuote, drawB - refB);
            _assertChargedOnSpent(l, r, seenL, spotUp0);
            assertEq(_budget(l, Lane.BURN), bB - r.burnQuote, "budget after = before - quote swapped");
            assertEq(l.escrow.receipts(), receipts0, "never re-split as income (B8)");
            assertEq(l.quote.balanceOf(address(ex)), 0);
            assertLe(_up(l, _sqrtPool(l)), _boundAfter(l), "ended at the bound");
        }
    }

    // ================================================================ R-EX-3: draw first, buy only
    /// R-EX-3: the escrow draw happens before the executor's own unlock; the swap is a buy (quote in, tokens out).
    function test_R_EX_3_drawBeforeOwnUnlockBuyOnly() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_cfg(6, o == 0));
            // Fees as 6909 claims: the draw itself must redeem through the PoolManager, outside the executor's unlock.
            for (uint256 i; i < 6; ++i) {
                _swap(l, ALICE, true, 500e6);
                _next(1);
            }
            _next(3_000); // the reference accepts the buys
            assertEq(l.quote.balanceOf(address(l.escrow)), 0, "fees are 6909 claims only");
            vm.recordLogs();
            ex.crankBuy(address(l.token));
            Vm.Log[] memory logs = vm.getRecordedLogs();
            uint256 lastDraw;
            uint256 swapAt = type(uint256).max;
            for (uint256 i; i < logs.length; ++i) {
                if (logs[i].emitter == address(l.escrow) && logs[i].topics[0] == IArgusV6Escrow.ExecutorDraw.selector) {
                    lastDraw = i;
                }
                if (
                    logs[i].emitter == address(pm) && logs[i].topics[0] == IPoolManager.Swap.selector
                        && logs[i].topics[2] == bytes32(uint256(uint160(address(ex))))
                ) {
                    swapAt = i;
                    (int128 a0, int128 a1) = abi.decode(logs[i].data, (int128, int128));
                    (int128 dq, int128 dt) = l.q0 ? (a0, a1) : (a1, a0);
                    assertLt(dq, 0, "quote in");
                    assertGt(dt, 0, "tokens out: a buy, never a sell");
                }
            }
            assertLt(lastDraw, swapAt, "drawn before the own unlock");
            assertLt(swapAt, type(uint256).max);
        }
    }

    // ================================================================ R-EX-5: events
    function test_R_EX_5_crankedEventFields() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_cfg(18, o == 0));
            _fund(l, 1_000e18);
            _next(20);
            int24 refTick = l.hook.effectiveRefTick();
            (uint256 lvl, uint256 lvL,,) = _levels(l);
            CrankLog memory r = _crankBuy(l);
            assertEq(r.refTick, refTick, "refTick = the hook's effective reference (pool orientation)");
            (uint256 anchor,,,) = _stateTuple(l);
            // casting is safe: test values are small positive ticks / a valid sqrt price.
            // forge-lint: disable-next-line(unsafe-typecast)
            assertEq(r.anchorTickUp, TickMath.getTickAtSqrtPrice(uint160(anchor)), "anchorTickUp rounded down");
            assertEq(r.levelAfter, lvl - r.charge, "bucketLevel = the cranked group's own level after its charge");
            (uint256 stored, uint256 storedL,,) = _bucketTuple(l);
            assertEq(stored, r.levelAfter);
            assertEq(storedL, lvL, "the other group's level written back unchanged (same-block refill 0)");
            // The anchor is the lower of the spot and the tick edge lower in the buy direction; with quote = token0
            // the edge is T + 1 and 2^192 / x rounds down, so it can read up to two ticks under eff.
            int24 effUp = l.q0 ? -refTick : refTick;
            assertGe(r.anchorTickUp, effUp - 2);
            assertLe(r.anchorTickUp, effUp);
        }
    }

    /// R-EX-4 when the TOKENS bind: the executor over-estimates the depth 5x, so its swap stops at the bound early and
    /// quote is left over for the add; every bought token is added. After a BUY crank the executor holds no launch
    /// token (burn-only since the lane removal, formerly `test_R_LV_1_pendingLockNotUsedWhenTokensBind`), so what it
    /// holds after the add is only the LIQUIDITY residue.
    function test_R_EX_4_tokensBindEveryBoughtTokenAdded() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_cfgTax(6, o == 0, 1_000, 1_000, [uint16(1_000), 1_000, 3_000, 5_000]));
            _pumpTicks(l, ALICE, 3_000);
            _fund(l, 10e6);
            _next(1_200);
            assertTrue(_crankBuy(l).cranked);
            assertEq(l.token.balanceOf(address(ex)), 0, "a BUY crank leaves no token here");
            posm.setLiquidityBoostBps(40_000);
            CrankLog memory q = _crankLiq(l);
            posm.setLiquidityBoostBps(0);
            assertTrue(q.cranked && q.liqAdded);
            assertApproxEqRel(
                q.liqTokensAdded, q.liqTokensBought, 1e6, "tokens bind: all bought tokens added (rounding dust)"
            );
            assertEq(l.token.balanceOf(address(ex)), q.liqTokensBought - q.liqTokensAdded, "only the residue");
        }
    }

    // ================================================================ helpers
    /// @dev The bucket charge is for the quote ACTUALLY swapped, at Y_ref = L x min_up(anchor, spot at start).
    function _assertChargedOnSpent(L memory l, CrankLog memory r, uint256 seenL, uint256 spotUp0) internal view {
        (uint256 anchor,,,) = _stateTuple(l);
        uint256 yRef = FullMath.mulDiv(seenL, anchor < spotUp0 ? anchor : spotUp0, 1 << 96);
        assertEq(r.charge, ex.bucketCharge(yRef, r.burnQuote), "charged for the quote ACTUALLY swapped");
    }

    function _swapsBy(Vm.Log[] memory logs, address sender) internal view returns (uint256 n) {
        for (uint256 i; i < logs.length; ++i) {
            if (
                logs[i].emitter == address(pm) && logs[i].topics[0] == IPoolManager.Swap.selector
                    && logs[i].topics[2] == bytes32(uint256(uint160(sender)))
            ) ++n;
        }
    }

    function _drawsAndRefunds(Vm.Log[] memory logs, address escrow)
        internal
        pure
        returns (uint256 drawB, uint256 refB)
    {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != escrow) continue;
            bytes32 t = logs[i].topics[0];
            uint256 lane = uint256(logs[i].topics[2]);
            uint256 amt = abi.decode(logs[i].data, (uint256));
            if (lane != uint256(Lane.BURN)) continue;
            if (t == IArgusV6Escrow.ExecutorDraw.selector) drawB += amt;
            else if (t == IArgusV6Escrow.ExecutorRefund.selector) refB += amt;
        }
    }

    /// @dev The bound of the crank that just ran: min_up(anchor, spot at start) × 1.0001^(MAX_MOVE/2) <= anchor's.
    function _boundAfter(L memory l) internal view returns (uint256) {
        (uint256 anchor,,,) = _stateTuple(l);
        return FullMath.mulDiv(anchor, ex.moveFactorX96(), 1 << 96) + 1;
    }
}
