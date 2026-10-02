# Portal 9: Phase 4 part 1 report (the lane executor and the buyback bucket)

- **Date:** 2026-10-02
- **Run:** R9 of the build plan, PHASE 4 part 1.
- **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.12_2026-10-02.md` (v2.12, 155,961 bytes, SHA-256 `62c317e2…11372272`).
  - Copied unchanged from `~/Desktop/Agent Mac/outputs/` (`cmp` identical).
  - The P1c-fixes commit carried the same file, byte for byte, so the merge was clean.
- **Branch:** `portal9/p4a-lane-executor`, created from `de9a428d` (the P1c hook). Worktree `argus-portal9-w3`. Nothing pushed.
- **Scope:**
  - `ArgusV6LaneExecutor` under §6.14 (R-EX-0…R-EX-5), guard option C (DEC-1).
  - The lock path codes against the placeholder `IArgusLockVault` (R-LV-1 q1).
  - **Every parameter stays PROVISIONAL** (DEC-1, E1a, E1b, E1i). The attack suite and the Portal 8 replay are R10. The executor is built so R10 can drive them: the bucket math is exposed as `pure` views, and the state can be read slot by slot.
- **Hard rules kept:**
  - no deploys, no broadcasts, no keys; RPC use was read-only forks;
  - nothing deleted;
  - no rebase, squash or push;
  - `foundry.toml`, `contracts-ark/` and `portal8-baseline/` untouched;
  - no other contract or its interface edited.

## 1. Summary

- **`make ci` is green on the merged tree:**
  - `forge build -D warnings` and the size gate;
  - **220 tests, 0 failed.** 38 are new in P4a: 31 unit, 1 fixture self-test, 6 Arc fork;
  - `check-reqs`.
- **Coverage:** **59 / 107** on-chain MUSTs, up from 53. The 6 new: R-EX-0, R-EX-1, R-EX-3, R-EX-4, R-EX-5 and R-LV-1. R-EX-2 was already cited by P1a's `ArgusV6Fees` test and is now exercised fully. No P4 R-ID is uncited.
- **Fork block:** Arc mainnet **23,926,200** (the P1a/P1b/P1c pin). Real PoolManager `0x8366…0951`, real PositionManager `0x6049…f82b`, Arc's EURC price pools; USDC through the P1b precompile mocks.
- **Size:** **19,122 / 20,365 bytes** (runtime / initcode), 4,878 under the 24,000 gate. **One contract: the F5 two-contract fallback was not needed** (§0 item 5 answered).
- **Gas per executed crank (Arc fork, EURC):** **BUY 494,265**, **LIQUIDITY 653,835**; a skip costs **~53,100** (§5).
- **Mutation:** 18 executor mutants, **all killed**. The source was restored from a scratch copy after each one and verified `cmp`-identical (§4.4).
- **`portal9/p1c-hook` had one commit after `de9a428d`:** `3415c5a2` (P1c fixes: Q-C1, Q-C3). It was merged with `git merge` and needed no conflict resolution; `make ci` was re-run on the merged tree.
- **Deviations: none.** **Spec questions: 7** (§9). **Missing pieces from other contracts: 3**, none blocking (§8).

## 2. What was built

### 2.1 Files

| File | What |
|---|---|
| `src/ArgusV6LaneExecutor.sol` | The executor (singleton). A file-level `IArgusV6EscrowLaneViews` reads four public escrow views that `IArgusV6Escrow` does not declare (§8) |
| `src/interfaces/IArgusV6LaneExecutor.sol` | The executor's own interface. The P0 events and entry points are unchanged; the P4a errors, events and views were added |
| `test/p4a/P4aBase.sol` | Unit fixture: the real P1a/P1b/P1c contracts and the real executor on a fresh v4-core PoolManager. The test contract plays the Portal and answers `launches(token)` |
| `test/p4a/mocks/MockPositionManager.sol` | A stand-in for v4-periphery's PositionManager (§4.1) |
| `test/p4a/ArgusV6LaneExecutor.t.sol` | 31 unit tests |
| `test/p4a/ArgusV6LaneExecutorSmoke.t.sol` | Fixture self-test (`P4aFixtureSelfTest`); the filename is a leftover (§10) |
| `test/p4a/fork/ArgusV6P4aFork.t.sol` | 6 Arc fork tests |
| `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.12_2026-10-02.md` | The spec, copied unchanged |

### 2.2 Requirements

| R-ID | How |
|---|---|
| R-EX-0 | One singleton. `crankBuy(token)`, `crankLiquidity(token)`, `crank(token)` (BUY, then LIQUIDITY on fresh reads); no amount argument. **BUY:** the draw is split by the burn and lock lane budgets, then **one** exact-input swap. The tokens out are split pro rata to the quote each lane actually put in: the burn share goes to `0x…dEaD`, the lock share to the vault. With no lock share, the tokens are taken straight to `0x…dEaD`. **LIQUIDITY:** see R-EX-4. **State:** two slots per launch, exactly as R-EX-0 lays them out: `{anchorSqrtUp u160, anchorBlock u32, lastCrankBuy u32, lastCrankLiquidity u32}` and `{level u64, bucketBlock u32, cap u64}`. The 96 spare bits of slot 2 hold `lockPending` (R-LV-1 q1 fallback, §2.4). |
| R-EX-1 | Everything from `portal.launches(token)` (a forged token has no record → `NotALaunch`). The checks: `token.hook/escrow/locker` equal the record and `token.vault() == lockVault` (`BindingMismatch`); the pool key comes from `PositionManager.getPoolAndPositionInfo(positionId)`, with `key.hooks == record.hook`, `keccak(key) == record.poolId == hook.poolId()`, and the currencies exactly `{token, quote}` (`PoolMismatch`); `ownerOf(positionId) == locker` and `locker.positionId() == positionId` (`PositionMismatch`); the escrow's `token`, `quote` and `laneExecutor` (`EscrowMismatch`). The Portal is wired by the deployer's one-shot `setPortal` (§10 step 2); nothing cranks before it is set. |
| R-EX-2 | §3. |
| R-EX-3 | The escrow draw(s) come before `poolManager.unlock`. If the escrow's fees are 6909 claims, its own redemption unlock runs and closes first (tested: the `ExecutorDraw` log comes before the executor's `Swap`). The swap is always the buy direction. Nothing is ever sold. |
| R-EX-4 | **Swap share** = `1 − the position's quote share at the current price`, by value, over the locker's **stored** range (R-LCK-2): per unit L at `U ∈ [lo, hi]`, the quote is `U − lo` and the tokens are worth `U·(hi − U)/hi`. `full`, `est` and `bucketQ` apply to the swap share only; DUST applies to the group budget. The draw is `x · budget / swapShare` (capped at the budget), so a capped swap draws proportionally less. After the swap, the liquidity both legs afford at the **post-swap** price is computed over the stored range (one wei of margin per leg against the PositionManager's round-up); both legs go to the locker (no approvals, R-LCK-1), then `increaseLiquidity` on the **same** `positionId`. The quote that comes back is refunded with `refundBudget`. **Token residue: Q-4.** |
| R-EX-5 | `Cranked(token, group, refTick, anchorTickUp, bucketCharge, bucketLevel)`, then `Burned` / `Locked` / `LiquidityAdded`, and `CrankSkipped(token, group, reason)`. `refTick` is the hook's pool-orientation `effectiveRefTick()` read at crank start (Q-6). `anchorTickUp` is `getTickAtSqrtPrice(anchorSqrtUp)`, rounded down. `bucketCharge` and `bucketLevel` are in 1e-6 tick units. **A lock is never reported as a burn:** `Locked` is emitted only for tokens the vault took. |
| R-LV-1 (q1, executor side) | §2.4. |

### 2.3 Units and rounding (R-EX-2)

- **Buy direction.** `sqrtUp = quote is token0 ? 2^192 / sqrtP : sqrtP`, rounded down. In these units the quote that moves the price from `U` to `U'` over own liquidity `L` is `L·(U' − U)/2^96`, and the own position's virtual quote depth is `L·U/2^96`, in both orderings.
- **`toPool(bound)`:** down for quote = token1, up (`ceilDiv`) for quote = token0, kept strictly inside v4's price limits. If the limit is not strictly past spot in the swap direction, the crank skips ROOM.
- **Bound:** `min_up(anchor, spot) × moveFactorX96 / 2^96`, where `moveFactorX96 = getSqrtPriceAtTick(MAX_MOVE) − 1`, i.e. `1.0001^(MAX_MOVE/2)` rounded down.
- **θ** = the floor tick of the price `1e8 / ((1e4 − b)(1e4 − s))`, via `getTickAtSqrtPrice(√(…·2^192))`: **201, 404, 2,107** at 1/1, 2/2 and 10/10 %, **1,154** at 1/10 % (tested). `CAP = θ × 1e6 / 2` units (100,500,000 at 1%/1%).
- **Charge and allowance** use the same chord between `getSqrtPriceAtTick(t)` and `(t + 1)`, measured from tick 0:
  - `bucketQuote(a)` interpolates down and rounds down;
  - `bucketCharge(q)` takes `r = 2^96 + ceil(2^96·q/Y)` and rounds the fraction up.
  - Hence `charge(bucketQuote(a)) ≤ a` and `bucketQuote(charge(q)) ≥ q` (both fuzzed, 512 runs).
- **`Y_ref`** = `L × min_up(anchor, spot at crank start) / 2^96`, rounded down, with `L` the own position's current liquidity from the PositionManager (never pool `liquidity()`).
- **The charge** is on the quote **actually swapped** (`spent`, not the planned size).

### 2.4 The lock path (R-LV-1 q1, placeholder)

- **Shape:** option B of the placeholder: `forceApprove(vault, amount)`, then `deposit(token, amount, "")`, then the approval is reset to 0. Nothing moves unless the vault's own call succeeds; no approval stands afterwards (tested).
- **Never reverts the crank:** the call is in `try/catch` with a gas cap of `LOCK_VAULT_GAS` = **300,000** (PLACEHOLDER). If the vault reverts, runs out of gas or takes less than offered, the burn share has already gone to `0x…dEaD`; the untaken lock share waits in the executor as `lockPending` and `LockDeferred` is emitted.
- **The next executed BUY crank** offers `pending + new` and emits `Locked` with the total.
- **A caller that starves the vault call on purpose** (`gasleft() < LOCK_VAULT_GAS × 64/63 + 40,000`) **reverts** `InsufficientGasForVault`. It is never deferred, because that is the caller's fault, not the vault's.
- **The liquidity group never spends `lockPending`** (tested with the quote binding and with the tokens binding).

## 3. R-EX-2 as built

- **Order:** `DUST` → `RATE` → `ROOM` → `BUCKET`. Each skip emits `CrankSkipped` and writes nothing; tested for all four, including the order between neighbours.
  1. **DUST:** group budget `< minCrankRaw` (or 0). BUY's budget is burn + lock; LIQUIDITY's is its lane.
  2. **RATE:** `block.number − lastCrank[group] < K`.
  3. **ROOM:** `bound ≤ spot`, or the pool-orientation limit is not past spot, or `full == 0`, or `min(full, est) × 10,000 < MIN_FILL_BPS × full`.
  4. **BUCKET:** `bucketQ × 10,000 < MIN_FILL_BPS × full`.
  - Then `size = min(full, est, bucketQ)`.
- **Anchor:** stored by the first **executed** crank of a launch in a block, as `min_up(spot, sqrtAt(eff))`. `sqrtAt` uses the tick edge lower in the buy direction (quote = token0: `2^192 / sqrtAt(T + 1)`). Both groups share it within the block (tested after a dip: BUY + LIQUIDITY together stay under one bound).
- **Bucket:** starts full at CAP (a never-cranked launch has `cap == 0` in storage and reads as full); refills `CAP·Δb/1,200` rounded down, capped at CAP (837,500 units per K = 10 blocks at 1%/1%, never 0); CAP is cached on the first executed crank. A skip writes nothing, so the refill is computed lazily and identically.
- **Fairness:** `allowance = level × budget(group) / (budget(BUY) + budget(LIQ))`; a group under `minCrankRaw` counts as 0. It is computed from the **current** level, so in `crank(token)` LIQUIDITY sees the level after BUY's charge (Q-2).
- **Refunds:** what the swap did not spend goes back by `refundBudget`, pro rata to the lanes drawn (the escrow pulls with `transferFrom` after an exact `forceApprove`). Lane budget after = before − quote swapped (− quote added, for LIQUIDITY), exact. Escrow receipts are unchanged by a crank (tested).

## 4. Tests

### 4.1 Fixture

- **Real contracts:** P1a QuoteRegistry, LineControl, FeeRouter; P1b token, escrow, **locker**; P1c hook; the executor.
- **Mocks:** the Portal (the test contract, as in P1c), CreatorRegistry, IdentityClaims, `MockLockVault` with its fail modes.
- **The PositionManager in unit tests is `MockPositionManager`.** v4-periphery's PositionManager compiles only with via-IR, and this line's compiler settings are frozen (DEC-6), so the unit tests cannot deploy it.
  - The stand-in runs the same `modifyLiquidities` encoding the Portal and the locker send (MINT_POSITION / INCREASE_LIQUIDITY, SETTLE with `payerIsUser = false`, SWEEP), keys positions `(owner = itself, range, salt = tokenId)`, enforces max-in, and answers `msgSender()`. The hook's gate (R-HOOK-12) therefore sees it as it sees Arc's.
  - **The fork tests use Arc's real PositionManager.**
  - Two test knobs: `forceOwner` (R-EX-1) and `setLiquidityBoostBps`, which over-reports L so the executor's own-position sizing overestimates and its swap stops at the bound (the only way to reach the refund path, since the gate makes the own position the whole pool).

### 4.2 Unit: `test/p4a/ArgusV6LaneExecutor.t.sol` (31) and the fixture self-test (1)

- **R-EX-0:**
  - `buyBurnAndLockInOneSwap_allOrderingsDecimals`: 6/8/18 × both orderings. Exactly one `Swap`; the draw split; tokens pro rata; dEaD and vault balances; budgets; receipts unchanged; the executor keeps nothing.
  - `buyBurnOnlyAndLockOnly`;
  - `noAmountArgument`;
  - `crankRunsBothGroupsSharedAnchorAndBucket`: two swaps, one anchor, one bucket, both under one bound.
- **R-EX-4:**
  - `liquiditySamePositionAllOrderingsDecimals`: the same position grows by exactly `liquidity`; no new NFT; the locker empty; budget − swapped − added; receipts unchanged.
  - `residueAtOpeningPriceIsCarried` (Q-4).
- **R-EX-1:**
  - `forgedTokenHookEscrowPositionRefused`: a forged token, another launch's hook / escrow / position, a wrong pool id, a non-locker owner, an escrow naming another executor. Each is refused with its error, and the genuine record cranks.
  - `portalWiringOneShot`, including the callback guards.
- **R-EX-2, skips:** `skipOrderEachFreeAndEmitted`, `skipLeavesStateUnchanged`. Slot 1, slot 2, the escrow's three `drawn` and the executor's balance are byte-compared before and after.
- **R-EX-2, bucket math:**
  - `thetaAndCap`;
  - `testFuzz_chargeIsInverseOfAllowance`, `testFuzz_chargeCoversQuote`;
  - `bucketRoundingDirection`: floor at whole ticks, the charge rounds up, separate charges ≥ a joint one;
  - **`bucketSizedSweep40`:** both orderings. 40 executed cranks with the bucket pinned at 40 levels from 51 ticks to CAP: **40 / 40 execute**, each charge ≤ its allowance, the level falls by exactly the charge, and the price moves no more than the charge. 10 levels below the MIN_FILL threshold all skip `BUCKET` and never revert. This is the v2.4 failure ("40 of 40 bucket-sized cranks reverted") run against the v2.5 formula.
  - `bucketRefillFractionalAndCapped`;
  - `test_I_12_meteredSpendBoundOverWindow`: 150 cranks over 1,500 blocks; Σ charges ≤ `CAP + CAP·h/1,200` at every step.
- **R-EX-2, fairness:**
  - `groupFairnessBuyFirstStillLeavesLiquidity` (10%/10%, `crankBuy` forced first in every round): LIQUIDITY executes, and BUY never exceeds its share.
  - `subFloorGroupCountsZero`, `subFloorNonEmptyGroupCountsZero`;
  - `minorityGroupBucketBoundAtOnePercent_documented` (Q-1).
- **R-EX-2, guard:**
  - `dipCranksExecute`;
  - `sharedAnchorBoundsBothGroupsAfterDip`;
  - `quietPoolCranksAtMoveFitAfterOneHour`: ROOM right after a 3,000-tick pump; after 7,087 quiet blocks (1 h) it cranks the move-fit, 98–101 ticks.
- **R-EX-2 + R-ESC-7 + R-HOOK-11:** `refundAccountingAndPartialFill`. The swap stops at the bound; `ExecutorRefund` per lane, pro rata; budgets fall by exactly the quote swapped; receipts unchanged; the charge is `bucketCharge(Y_ref, spent)`; no `PartialFill`.
- **R-EX-3:** `drawBeforeOwnUnlockBuyOnly`. Fees as 6909 only; the `ExecutorDraw` log comes before the executor's `Swap`; quote in, tokens out.
- **R-EX-5:** `crankedEventFields`.
- **R-LV-1:**
  - `vaultFailureNeverRevertsCrankBurnStillExecutes` (REVERT and OUT_OF_GAS);
  - `gasStarvedCallerReverts`;
  - `pendingLockNotUsedByLiquidity`, `pendingLockNotUsedWhenTokensBind`.
- **Fixture:** `P4aFixtureSelfTest.test_fixture_launchStandInAndPositionManager` (6/8/18, both orderings): the own position is the whole pool, the locker's range matches, `launches()` answers, and an outsider's mint through the stand-in is refused by the gate.

### 4.3 Arc fork: `test/p4a/fork/ArgusV6P4aFork.t.sol` (6), block 23,926,200

- **The launch:** wired from the real P1a/P1b/P1c contracts on Arc's PoolManager and PositionManager, with the real executor as the hook's, the escrow's and the locker's lane executor. The whole supply is minted to the locker through Arc's PositionManager (`msgSender() == portal`).
- **Budgets come from real taxed trading,** so they are **6909 claims**: every draw redeems through the escrow's own unlock before the executor opens its own. Each test waits until the reference has accepted the trades (`effectiveRefTick() == tick`).
- **`test_fork_buyCrankBurnAndLockOneSwap_{EURC,USDC}`:** one swap; burn to dEaD, lock to the vault, pro rata; budgets exact; the executor empty.
- **`test_fork_liquidityCrankSamePosition_{EURC,USDC}`:** Arc's PositionManager position grows by exactly `liquidity`; `nextTokenId` unchanged; the locker still holds its one NFT and no tokens; the budget falls by swapped + added.
  - EURC: 7.37 swapped, 3.97 added (quote); 698,370 bought, 696,410 added (tokens), i.e. **99.7% paired**.
- **`test_fork_bucketDrainsAndRefills_{EURC,USDC}`** (1%/1%, deep backlog): 60 × `crank(token)` every K blocks, with a seller keeping room.
  - The bucket drains from CAP 100.5 to **25.8 ticks**.
  - **2 BUY cranks execute and 58 skip `BUCKET` over 600 blocks.**
  - After a quiet 1,200 blocks it is back at CAP exactly.

### 4.4 Mutation check (the executor)

- **Method:** `src/ArgusV6LaneExecutor.sol` was copied to `$TMPDIR/p4a-mut/` first. Each mutant was applied, `test/p4a/**` was run, and the file was restored from the copy. **Every restore was verified `cmp`-identical**, and the file was `cmp`-identical at the end.
- **The first pass left 5 mutants alive:** M1, M4, M11, M17 and M18.
  - M1 had in fact been killed. A parser bug in the runner missed a fuzz counterexample.
  - The other four were real test gaps. Four tests were added or strengthened, and the full set was re-run.

| Mutant | Killed by |
|---|---|
| M1: charge fraction rounds down | `testFuzz_chargeCoversQuote` |
| M2: no DUST floor | `skipOrderEachFreeAndEmitted` |
| M3: RATE ignores K | 2 |
| M4: anchor not shared within the block | `sharedAnchorBoundsBothGroupsAfterDip` |
| M5: bound from spot, not `min_up(anchor, spot)` | 5 |
| M6: no group fairness | 3 |
| M7: refund by plain transfer | 4 (incl. both fork LIQUIDITY tests) |
| M8: vault failure reverts the crank | 3 |
| M9: no position-owner check | `forgedTokenHookEscrowPositionRefused` |
| M10: a skip writes `lastCrank` | 3 |
| M11: BUY charged on size, not quote swapped | `refundAccountingAndPartialFill` |
| M12: tokens split by the burn quote | 3 |
| M13: no MIN_FILL check in ROOM | `groupFairnessBuyFirstStillLeavesLiquidity` |
| M14: BUCKET check removed | 6 (incl. both fork bucket runs) |
| M15: no hook/escrow binding check | `forgedTokenHookEscrowPositionRefused` |
| M16: refill not capped at CAP | 3 (incl. both fork bucket runs) |
| M17: liquidity spends the pending lock share | `pendingLockNotUsedWhenTokensBind` |
| M18: a sub-floor group still counts | `subFloorNonEmptyGroupCountsZero` |

### 4.5 `check-reqs`

- **59 / 107** on-chain MUSTs cited. No P4 R-ID is uncited.
- **Still uncited:** P1d (Portal, factories, R-MCAP-1/2/5/6), P2, P2b and P3.

## 5. Gas and size

**Size** (compiler settings unchanged):

| Contract | Runtime | Initcode | Margin to 24,000 |
|---|---|---|---|
| `ArgusV6LaneExecutor` | **19,122** | **20,365** | 4,878 |

**Gas per crank** (`gasleft()` around the call, Arc fork block 23,926,200):

| Crank | EURC | USDC (precompile mocks: not Arc's numbers) |
|---|---|---|
| BUY, executed (one swap, burn + lock, vault deposit) | **494,265** | 450,091 |
| LIQUIDITY, executed (swap + `increaseLiquidity` through the locker) | **653,835** | 543,723 |
| A skip (same block, warm; here DUST) | **53,135** | 53,608 |

- **What the numbers include:** the authentication reads, the escrow's own unlock to redeem 6909 claims, the swap, the refunds and the mock vault's deposit.
- **A BUY crank needs ~345,000 gas free when it reaches the vault call** (the `LOCK_VAULT_GAS` guard), so the keeper's explicit gas limit (§8.4) must allow for it. A crank with a smaller limit reverts; it never defers.
- **A skip is not free in gas, only in state.** §8.4's "simulate with `eth_call` and send only executable cranks" stays the keeper rule.

## 6. New names (builder names, v2.9 header)

- **Contract:** `ArgusV6LaneExecutor`. Constructor `(poolManager, positionManager, lockVault)`; the deployer is `msg.sender`.
- **Constants:** `DEAD`, `BUCKET_UNIT` (1e6), `LOCK_VAULT_GAS` (300,000, PLACEHOLDER); internal `LOCK_VAULT_RESERVE` (40,000), `BPS`, `Q96`, `Q192`, `EXPECTING_CALLBACK_SLOT`.
- **Immutables:** `poolManager`, `positionManager`, `lockVault`, `deployer`, `moveFactorX96`.
- **State and types:** `portal`; `LaunchState{anchorSqrtUp, anchorBlock, lastCrankBuy, lastCrankLiquidity}`; `Bucket{level, bucketBlock, cap, lockPending}`; internal `Ctx`, `Plan`, `BuyLegs`.
- **Functions:** `setPortal(address)`, `portal()`, `launchState(token)`, `bucketState(token)`, `bucketLevelNow(token)`, `theta(buyBps, sellBps)`, `bucketQuote(yRef, allowance)`, `bucketCharge(yRef, q)`, `unlockCallback`. `crank`, `crankBuy` and `crankLiquidity` are the spec's.
- **Events:** `LockDeferred(token, quoteSpent, tokensDeferred, tokensPending)`, `PortalSet(portal)`. `Cranked`, `Burned`, `Locked`, `LiquidityAdded` and `CrankSkipped` are the spec's.
- **Errors:** `NotDeployer`, `PortalAlreadySet`, `PortalNotSet`, `ZeroAddress`, `NotPoolManager`, `UnexpectedCallback`, `NotALaunch(token)`, `BindingMismatch(token)`, `PoolMismatch(token)`, `PositionMismatch(token)`, `EscrowMismatch(token)`, `InsufficientGasForVault`, `TickOutOfRange`.
- **File-level interface:** `IArgusV6EscrowLaneViews` (`token`, `quote`, `laneExecutor`, `laneBudget`), see §8.
- **Test-only:** `P4aBase`, `MockPositionManager` (`forceOwner`, `setLiquidityBoostBps`, `realPositionLiquidity`, `poolIdOf`), `ArgusV6LaneExecutorTest`, `P4aFixtureSelfTest`, `ArgusV6P4aForkTest`.

## 7. Shared-file changes, line by line

- **`src/types/ArgusV6Types.sol`: none.** `CrankGroup`, `SkipReason`, `Lane` and `LaunchRecord` were used as they are.
- **`docs/portal9/README.md`: one row added** to "Other files in this folder", after the `PORTAL9_P1C_REPORT.md` row: the `PORTAL9_P4A_REPORT.md` row. The spec pointer to v2.12 came in with the P1c-fixes merge, so this run did not edit it.
- **`docs/portal9/REQUIREMENTS.md`: six rows, the P4 ones.** Status unchanged except as noted.
  - **R-EX-0:** "Blocked on" `§0 #5, §0 #12, LV-q1` → `§0 #12, LV-q1`. Notes → "Built P4a: one contract, 19,122-byte runtime, so §0 #5 is answered (no F5 split). E1g PROVISIONAL; the lock path codes against the placeholder vault (LV-q1)". Status stays OPEN (§0 #12 and LV-q1).
  - **R-EX-1:** notes + "Built P4a: everything from `portal.launches(token)`; escrow views read through a local interface (P4a report: missing pieces)".
  - **R-EX-2:** notes + "Built P4a; the attack suite and Portal 8 replay are R10. Open: P4a Q-1 (minority group vs BUCKET), Q-2".
  - **R-EX-3:** notes "Built P4a".
  - **R-EX-4:** notes "Built P4a. Open: P4a Q-4 (token residue of the swap share)".
  - **R-EX-5:** notes "Built P4a".
- **`docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.12_2026-10-02.md`:** added unchanged. Identical to the copy on `portal9/p1c-hook`, so the merge was clean.
- **`src/interfaces/IArgusV6LaneExecutor.sol`** (the executor's own interface, listed for completeness): the P4a names above were added; the P0 declarations are unchanged.

## 8. Missing pieces from other contracts

None blocks this run. Each is listed with the exact addition.

1. **`IArgusV6Escrow` does not declare four views the executor reads.** All four are public on `ArgusV6Escrow` (P1b), so the executor reads them through its own file-level interface. For the escrow's owner to add to `IArgusV6Escrow`:
   ```solidity
   function token() external view returns (IArgusV6Token);
   function quote() external view returns (address);
   function laneExecutor() external view returns (address);
   function laneBudget(Lane lane) external view returns (uint256);
   ```
   (`token()` returns `IArgusV6Token` on the contract; the executor declares it as `address`, which is ABI-identical.)
2. **The Portal (P1d)** must implement `launches(token)` with `positionId` filled, as `IArgusV6Portal` already declares. Under R-POR-11 its cross-check should include `laneExecutor.portal() == address(this)`, after the deployer calls `setPortal`.
3. **The lock vault:** Redbullish's interface (R-LV-1 q1–q6). The executor's lock path is the one place to change: `_lock` and `LOCK_VAULT_GAS`.

## 9. Spec questions not resolved (with R-IDs)

1. **Q-1 (R-EX-2 fairness × BUCKET): a minority group can never pass BUCKET at small CAP.**
   - When a group's budget exceeds its move-fit, `full` ≈ the quote for MAX_MOVE (100 ticks), so BUCKET needs `bucketQ ≥ ½·full`, i.e. an allowance of about **50 ticks**.
   - At 1%/1%, CAP is 100.5, so a group holding **less than ~50% of Σ budgets** can never get 50 ticks and skips BUCKET every time while the other group's budget stays above `minCrankRaw`.
   - **The default allocation hits it:** with equal lanes, LIQUIDITY holds 1/3. `minorityGroupBucketBoundAtOnePercent_documented` shows 0 executions in 30 tries over 3,600 blocks.
   - At 3%/5% (CAP 408) and 10%/10% (CAP 1,053) both groups run (fork and unit).
   - This is the starvation v2.5's fairness rule was meant to fix, now at low taxes. For R10 / M:
     - measure `MIN_FILL` against the allowance-limited size instead; or
     - give each group a floor of `min(level, MAX_MOVE)`-equivalent; or
     - accept it.
2. **Q-2 (R-EX-2): in `crank(token)` the LIQUIDITY allowance reads the level after BUY's charge,** because the spec says "the current bucket level". Snapshotting both allowances at the call's start would be fairer inside one call. Built literally.
3. **Q-3 (R-EX-2 liveness, measured, no change asked):** at 1%/1% with a deep backlog, the bucket allows about **one BUY crank per ~510–600 blocks** (fork: 2 executed, 58 BUCKET skips in 600 blocks; unit: 3 in 1,500). This is the designed pacing (CAP per 1,200 blocks, MIN_FILL ½). Recorded for R10's liveness re-measure (§6.14 "Re-measure at P4").
4. **Q-4 (R-EX-4): the swap share is taken at the pre-swap price, so the swap itself leaves tokens that cannot be paired.**
   - Buying raises the price, which raises the position's quote share, so the quote is always the binding leg.
   - **At the opening price** the position is ~100% tokens, the swap share is ~100%, and the first liquidity crank paired **0.08%** of the tokens it bought (3.8e21 of 5.0e24, and 49 quote-wei).
   - **On the fork, after trading,** 99.7% was paired.
   - **Built:** the residue stays in the executor (excluded from dividends, never sold, never burned) and is offered to every later add of the same launch. The draw is proportional (`x · budget / swapShare`), and unpaired quote is refunded.
   - Questions: is carrying the residue right? Should the share be computed at the post-swap price (the bound), or net of the carried tokens? Either is a small change in `_swapShare` / `_executeLiquidity`.
5. **Q-5 (R-LV-1 q1): the placeholder lock shape and fallback (§2.4).**
   - Option B (approve + `deposit`), `LOCK_VAULT_GAS` 300,000, the lock share held and retried on the next **executed** BUY crank.
   - If a launch's BUY lane never executes again, the pending share stays in the executor (no separate flush entry was added).
   - Confirm against Redbullish's interface.
6. **Q-6 (R-EX-5): `Cranked.refTick` is the hook's pool-orientation effective reference;** `anchorTickUp` is in the buy direction. The spec names both but gives only the second's orientation. Confirm for indexers.
7. **Q-7 (R-EX-1): the executor takes the vault as a constructor immutable and refuses a token whose `vault()` differs.** §10 deploys the vault before the executor, so this holds by construction. It ties every launch to one vault for the executor's life. Confirm.

## 10. Deviations and housekeeping

- **Deviations: none.** The builder choices are the names in §6 and Q-2, Q-4, Q-5 and Q-7, each built as described.
  - DUST also skips a zero budget. That is identical to the spec, because the registry never admits `minCrankRaw = 0`.
- **Nothing was deleted.** `test/p4a/ArgusV6LaneExecutorSmoke.t.sol` began as a scratch smoke test. It was overwritten into the fixture self-test (`P4aFixtureSelfTest`); the filename is the only leftover.
- **Scratch went under `$TMPDIR`:** `p4a-mut/` (the backup, mutant list, runner, logs and results), `p4a-ci.log`, `p4a-ci-merged.log`, `p4a-build0.log`.
- **One commit was made before the merge,** so the merge started from a clean tree. That commit carried one test-only lint warning (in `MockPositionManager`, introduced by `forge fmt` wrapping a line). It is fixed in the report commit, and `make ci` (`-D warnings`) is green on the final tree.
- **No config changed:** `foundry.toml`, the compiler and the lint settings are unchanged. No size profile was needed.
- **Branches:** only `portal9/p4a-lane-executor` was written. `portal9/p1c-hook` was only read and merged. `contracts-ark/` and `portal8-baseline/` were not touched. Nothing was pushed.
