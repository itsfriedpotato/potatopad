# Portal 9: Phase 1b report (token, escrow, locker)

- **Date:** 2026-10-02
- **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.10_2026-10-02.md` (v2.10, SHA-256 `8b24fe4e…b7f89ad`).
- **Branch:** `portal9/p1b-token-escrow-locker`, created from `bfd5223f` (the P1a-fixes commit on `portal9/p1a-config-pricing`). One local commit. Nothing pushed.
- **Scope:** `ArgusV6Token`, `ArgusV6Escrow`, `ArgusV6Locker`, the dividend-ledger library, and minimal mocks of the later-phase contracts (v2.9 §12).
- **Hard rules:** no deploys, no broadcasts, no keys. RPC use was read-only (`eth_blockNumber`, `eth_getLogs` and `eth_getTransactionReceipt` for one measurement) plus local forks.

## 1. Summary

- **Built:** 3 contracts and 1 library. All are under the 24,000-byte gate; the largest is the escrow at 13,606 bytes (§6).
- **`make ci` is green:**
  - `forge build -D warnings` and the size gate;
  - **138 tests**: 97 from P1a + fixes, and **41 new**: 29 unit, 4 invariant, 8 Arc fork;
  - `check-reqs`.
- **Fork block:** Arc mainnet **23,926,200** (the P1a pin).
- **E3b (§0 item 9): passes on Arc's real PoolManager**, for EURC and for USDC `0x3600`.
  - IdentityClaims (mock) opens **one** unlock and pays three escrows inside it.
  - Each escrow holds only 6909 claims and redeems by `burn` then `take`.
  - The deltas net to zero and the outer unlock settles (§4).
- **Arc USDC:** the audit harness is still not on this machine, so I wrote minimal precompile mocks. The **real** USDC proxy and implementation run unmodified on top of them.
  - They are modelled on this repo's own `contracts-ark/test/utils/Fixtures.sol` (read, not changed).
  - They add the **double Transfer log**, measured live on Arc mainnet (§5).
  - **Flagged for Potato's review.**
- **Coverage:** 38 of 107 on-chain MUSTs, up from 18.
  - The 20 new: R-TOK-1…6, R-HOOK-6, R-ESC-1…9, R-LCK-1, R-LCK-2, R-CR-1b, R-CR-7.
  - R-CR-1b and R-CR-7 are **partial**: only the escrow's side (the activity report) is built; the registry is P2.
- **Mutation-checked:** three escrow mutants (refund not decrementing `drawn`, receipts without the reclassified term, redeeming the full amount instead of the shortfall) are all killed. The source was restored and verified with `cmp` each time (§3.5).
- **Spec questions:** 12 (§8). None blocks P1c.
- **Deviations from the spec:** none (§9).

## 2. What was built

### 2.1 `ArgusV6Token` (`src/ArgusV6Token.sol`) and `ArgusV6RewardAccounting` (`src/libraries/`)

| R-ID | How |
|---|---|
| R-TOK-1 | 18 decimals; `TOTAL_SUPPLY = 1e27`, minted once to the Portal. The constructor is `(name, symbol)` **only**: the Portal is read from the deploying TokenFactory's `portal()`, so the vanity init code is `creationCode ++ abi.encode(name, symbol)` and nothing else. No mint or burn entry. |
| R-TOK-2 | Plain OZ ERC-20 (v5.6.1); `_update` only checkpoints the ledger. No tax. |
| R-TOK-3 | Portal 8's ledger (byte-matched baseline `ArgusV5RewardAccounting`), ported: `pendingOf`, `rawLiability`, `consumeClaim` (escrow-only), `totalReclassifiedRaw()` (ESCROW-01), plus `ledgerTotals()` and `carryScaled()` for the tests. |
| R-HOOK-6 (accrual entry) | `accrueQuoteReward(quoteAmount) → reclassifiedRaw`, hook-only (Portal 8's name kept). No eligible holder → the whole slice is reclassified. **v2.10 / ESCROW-05: it saturates and never reverts.** Portal 8 reverted `LifetimeRewardBound`, which would revert the swap. Here the part that fits is accepted and the overflow is returned as reclassified and counted in `overflowReclassifiedRaw`, outside the accepted ledger. `totalReclassifiedRaw()` = in-ledger + overflow. The overflow counters saturate too. **This is the only behavioural change from Portal 8's library.** |
| R-TOK-4 | `exclude(account)`: Portal-only, frozen by `bindHook`. The Portal and `0x…dEaD` are excluded at birth. |
| R-TOK-5 | `markPool(a)`: permissionless, idempotent. Checks, in order: `a` has code; `a.factory()` is a staticcall capped at 30,000 gas returning **exactly 32 bytes** with a clean, non-zero address; the factory is on `LineControl.dexFactories`; `a.token0()` or `a.token1()` is this token; the factory confirms `a` by the lookup its **stored** kind fixes (`getPair` / `getPool(fee)` / `getPool(tickSpacing)` / `poolByPair`). Then `a`'s pending rewards are consumed into `poolForfeitRaw` and `a` leaves the denominator. |
| R-TOK-6 | `bindHook(hook, escrow, locker, vault, lineControl)`: one-shot, Portal-only. It refuses to freeze the list unless the four bound parts are already excluded (Portal 8 audit 3.11). |

Invariants served: **I-3** (`rawLiability`), **I-7** (accrual depends only on the hook's call), **I-8** (the exclusion set changes only in the launch transaction and through `markPool`) and **I-2** (accrual never reverts a swap).

### 2.2 `ArgusV6Escrow` (`src/ArgusV6Escrow.sol`)

| R-ID | How |
|---|---|
| R-ESC-1 | `receipts()` = ERC-20 balance + `PoolManager.balanceOf(escrow, id)` + `treasuryPaid` + `creatorDrawn` + `drawn[BURN/LIQ/LOCK]` + `dividendsPaid` + `token.totalReclassifiedRaw()` + `poolForfeitPaid`. The treasury takes `treasuryBps` off the top; the lanes split the remainder by `alloc`. Entitlement = share × receipts − drawn. **`ClaimCoverageMismatch`**: dividends paid + the claim + reclassified + `poolForfeitRaw` must stay ≤ the dividend lane's share. `bind` requires an **exact** dividend share (`(10,000 − treasuryBps)·div % 10,000 == 0`), so the hook's slice can never exceed coverage. |
| R-ESC-2 | `_pay` redeems **only the shortfall** of the ERC-20 balance. It reads `exttload(IS_UNLOCKED_SLOT)`. **Locked:** its own `unlock`, then `burn` + `take` in the callback. **Unlocked:** `burn` + `take` directly. `unlockCallback` is outside `nonReentrant`, PoolManager-only, and gated by a one-shot flag held in **transient storage**. |
| R-ESC-3 | `pushTreasury()`: permissionless. It pays the treasury lane + `poolForfeitOwed` to the router as a 6909 `transfer` up to the 6909 balance, then ERC-20 for the remainder. It is never called from a payout. Emits `TreasuryPushed(amount, poolForfeit)`. |
| R-ESC-4 | `claimCreator()` / `claimCreator(epoch)` (WALLET), `claimCreatorLeg(epoch, i)` (SPLIT, or WALLET leg 0). All are permissionless and callable by contracts, return the amount paid, succeed with nothing owed and always emit `CreatorClaimed`. IDENTITY pays only through `payIdentity(recipient, amount)`, IdentityClaims-only, bounded by `identityOwed()`. |
| R-ESC-4 / R-CR-7 / R-CR-1b (escrow side) | Activity is reported with `registry.markActive(token)` when the caller is the payee being paid **in the current epoch**, or the creator of record (any leg, any epoch). Zero-amount claims count. A keeper never counts. The flags are carried in `CreatorClaimed`. |
| R-ESC-5 | **Config epochs.** The current epoch's leg table is read **live** from the CreatorRegistry, so a recovery or approved change moves that leg's address and its undrawn balance with no escrow call and no new epoch. `settleCreator()` (CTO, registry-only) and `settleIdentityChange(followsNewKey)` (reassign / migrate, registry-only, IDENTITY only) close the epoch: they snapshot `accrued`, `carryIn`, mode, payees and bps. Old legs stay pull-claimable forever. An IDENTITY epoch's undrawn goes to `identityCarry` (CTO, reassign) or into the next epoch's `carryIn` (migrate). The B5 `emergencySweepIdentity(to)` is IdentityClaims-only and moves carry + undrawn lane without touching the config. Nothing is transferred inside any settlement. |
| R-ESC-6 | `claimDividends()` / `claimDividendsFor(holder)` pay the holder, never the caller. Both emit `DividendClaimed(holder, caller, amount)`. Payout is always the quote. |
| R-ESC-7 | `drawBudget(amount, lane)`: routed by argument; BURN / LIQUIDITY / LOCK only; snapshotted executor only. `refundBudget(lane, amount)` pulls with `transferFrom` and **decrements `drawn[lane]`**. Emits `ExecutorDraw` / `ExecutorRefund`. |
| R-ESC-8 | OZ `ReentrancyGuardTransient` on every fund-mover: the three creator claims, `payIdentity`, the sweep, both dividend claims, `pushTreasury`, `drawBudget`, `refundBudget`. No converter, no `payoutAsset`, no inventory. |
| R-ESC-9 | Donations (ERC-20 or 6909) are income: they are balance-derived, and they form the named `surplus` term. |

Invariants served: **I-3** (solvency, to flooring dust), **I-4** (creator draws within entitlement; one leg's failure never changes another's), **I-11** (no settlement transfers, so no payee can revert a Safe or CTO action) and **G3**.

### 2.3 `ArgusV6Locker` (`src/ArgusV6Locker.sol`)

| R-ID | How |
|---|---|
| R-LCK-1 | Holds the NFT and has **no** withdraw, decrease, burn, collect or NFT-move path. `increaseLiquidity(liquidity)` is lane-executor only and adds to the **same** `positionId`. The locker itself calls the PositionManager, so `msgSender()` is the locker: the outside-liquidity gate allows it. Settlement comes from the PositionManager's own balance (`SETTLE`, `payerIsUser = false`, then `SWEEP`), so **no Permit2 approval is ever granted**. The residue goes back to the executor in the same call. Add-only: the measured liquidity must grow. |
| R-LCK-2 | `bindPosition(positionId, tickLower, tickUpper)`: Portal-only, one-shot. It checks the locker owns the NFT, that the ticks equal the position's **real** range, that the pool is dynamic-fee (LP fee 0, so there is nothing to collect) and that liquidity is non-zero. It stores the ticks, `sqrtPriceLowerX96`, `sqrtPriceUpperX96`, both currencies and the hook. |

Invariant served: **I-17**, together with the P1c hook gate.

### 2.4 Mocks of later-phase contracts (`test/p1b/mocks/P1bMocks.sol`, v2.9 §12)

| Mock | Phase | What it models |
|---|---|---|
| `MockTaxHook` | P1c | The fee-booking half only, on a real PoolManager: settle the quote, `mint(escrow, fee − reclassified)`, `mint(router, surcharge + reclassified)`, accrue `fee × dividendShareBps / 10,000` on the token, `min(reclassified, fee)`, emit the real `FeeBooked`. It keeps Σ(toEscrow + reclassified) for the R-ESC-1 identity. |
| `MockCreatorRegistry` | P2 | `configOf`, `creatorOfRecord`, `markActive` (escrow-only), and the write paths in shape: `recoverLeg` (one address, no escrow call), `ctoApply` (→ `settleCreator`), reassign / migrate (→ `settleIdentityChange`). |
| `MockTakeoverDesk` | P2 | `approve` → `ctoApply`. |
| `MockIdentityClaims` | P3 | `pay`, `sweep`, and `payManyInOneUnlock` (E3b). |
| `MockLaneExecutor` | P4 | `draw`, `refund`, a deliberate plain-transfer return (the B8 case), and `addLiquidity` through the locker. |
| `MockLockVault` | placeholder | The existing P0 placeholder for `IArgusLockVault`. |
| `MockGateHook` | P1c | In the fork file: the R-HOOK-12 rule (`sender == locker`, or PositionManager with `msgSender() ∈ {portal, locker}`), PoolManager-only. |

**Interfaces updated:**
- `IArgusV6Token`, `IArgusV6Escrow`, `IArgusV6Locker`: the full P1b surface.
- `IArgusV6CreatorRegistry` gains `markActive(address token)` (R-CR-7 names it; this phase fixes the signature because the escrow calls it).
- New type: `EscrowBinding`.

## 3. Tests (41 new; `check-reqs` coverage)

### 3.1 Token: `test/p1b/ArgusV6Token.t.sol` (10)
- `test_R_TOK_1_fixedSupplyToPortalNameSymbolOnly`
- `testFuzz_R_TOK_2_noTransferTax` (512 runs)
- `test_R_TOK_3_R_HOOK_6_ledgerSplitsByBalance`
- `test_R_HOOK_6_noEligibleHoldersReclassified`
- `test_R_HOOK_6_accrualSaturatesNeverReverts` (at `MAX_LIFETIME_QUOTE`, and with a 2¹²⁸ input)
- `test_R_HOOK_6_onlyHookAccrues`
- `test_R_TOK_4_exclusionsFrozenAfterBind`
- `test_R_TOK_6_bindOneShotPortalOnly`
- `test_R_TOK_5_markPoolAllFourKinds`
- `test_R_TOK_5_markPoolRefusals`: no code; 64-byte, dirty and zero `factory()`; unlisted factory; another pair; periphery under V2 and V3 factories; a pool the factory doesn't confirm; a wrong-kind lookup; before the bind.

### 3.2 Escrow: `test/p1b/ArgusV6Escrow.t.sol` (19)
- `test_bindValidation`
- `test_R_ESC_1_receiptsBalanceDerivedWithReclassified`
- `test_R_ESC_1_claimCoverageMismatch`
- `test_R_ESC_9_donationsAreIncome`
- `test_R_ESC_2_redeemsOnlyShortfallLocked`
- `test_R_ESC_2_burnThenTakeInsideAnotherUnlock`
- `test_R_ESC_2_unlockCallbackGuards`
- `test_R_ESC_3_pushTreasury6909FirstThenErc20`
- `test_R_ESC_3_poolForfeitPushed`
- `test_R_ESC_4_claimCreatorWalletAndActivity`: keeper vs self vs creator of record, zero-owed, contract caller
- `test_R_ESC_4_splitLegs`
- `test_R_ESC_5_ctoClosesEpochOldStaysPullable`
- `test_R_ESC_5_recoveryPerLegNoNewEpoch`
- `test_R_ESC_5_identityReassignMigrateCto`
- `test_R_ESC_5_emergencySweepAndIdentityAuth`
- `test_R_ESC_6_dividendsPullAndPush`
- `test_R_ESC_7_drawAndRefundBudget` (including the B8 plain-transfer case)
- `test_G4_blockedLegBlocksOnlyItself` (blocklist quote)
- `ArgusV6EscrowReentrancyTest.test_R_ESC_8_everyFundMoverNonReentrant`: a hostile quote re-enters each of the 10 fund-movers and is refused with `ReentrancyGuardReentrantCall`.

### 3.3 Invariants: `test/p1b/ArgusV6EscrowInvariant.t.sol` (4)

The handler has 13 actions: bookings, buys, holder moves, sells into the excluded pool, pull and push dividends, leg claims across epochs, pushes, draws, refunds, donations, up to 3 CTOs, and recoveries. Payout starts as a 3-leg SPLIT.

Each invariant ran **256 runs × 500 calls = 128,000 calls, with 0 reverts**. `fail-on-revert` is set inline, so any handler revert fails the suite. A first run showed 7.5% reverts. The cause was a handler bug, a cheatcode prank consumed by an argument call. It was fixed and the count is now 0.

| Invariant | Checks |
|---|---|
| `invariant_R_ESC_1_identityAndSurplus` | Left side − Σ(toEscrow + reclassified) over `FeeBooked` == donations, exactly |
| `invariant_I_3_escrowSolvent` | ERC-20 + 6909 ≥ owed treasury + forfeits + undrawn creator + three executor budgets + `rawLiability` |
| `invariant_I_4_drawsWithinEntitlement` | Creator draws + carry ≤ creator accrual; no lane past its share; dividend spending + liability ≤ its share; every leg of every epoch is readable |
| `invariant_R_TOK_3_ledgerConserves` | accepted = reclassified + withdrawn + liability; Σ pending ≤ liability ≤ Σ pending + 6 wei of flooring; eligible supply = Σ holder balances |

### 3.4 Arc fork: `test/p1b/fork/ArgusV6P1bFork.t.sol` (8), block 23,926,200
- `test_fork_E3b_burnThenTakeInsideOneUnlock_EURC`
- `test_fork_E3b_burnThenTakeInsideOneUnlock_USDC`
- `test_fork_R_ESC_2_lockedPathAndPush_EURC`
- `test_fork_R_ESC_2_lockedPathAndPush_USDC`
- `test_fork_arcUsdcDoubleTransferLog`
- `test_fork_R_LCK_2_bindStoresRealRange`, on Arc's PositionManager: wrong range, someone else's NFT, a static-fee pool, re-bind, non-Portal
- `test_fork_R_LCK_1_addOnlyFromExecutorSamePosition`: measured growth == requested; `nextTokenId` unchanged; residue returned; nothing left in the locker
- `test_fork_R_LCK_1_noExitAndOutsideAddsRefused`: 8 exit selectors absent; NFT pull `NOT_AUTHORIZED`; an outsider's add through the PositionManager and a direct PoolManager add are both refused, and the test asserts it is the gate's `Gated` error inside v4's `WrappedError`, not an incidental revert.

### 3.5 Mutation check (escrow accounting, §9.2)

| Mutant | Tests that failed |
|---|---|
| M1: `refundBudget` does not decrement `drawn` | 2 distinct: the R-ESC-7 unit test and the R-ESC-1 invariant (surplus off by the refund) |
| M2: `receipts()` without `token.totalReclassifiedRaw()` | 34 failure lines, across almost every escrow unit test and invariant |
| M3: `_pay` redeems the full amount, not the shortfall | 3 distinct: the shortfall test, plus underflow panics in the invariants |

- **Method:** `src/ArgusV6Escrow.sol` was copied to `$TMPDIR/p1b-mut/` first. After each mutant it was restored from that copy and verified **`cmp`-identical**, before the next mutant and before anything else ran.
- **Citation hygiene:** I reworded 11 test comments that named later-phase R-IDs (R-HOOK-1/3/11/12, R-CR-3/4, R-EX-4, R-ID-4/9), because `check-reqs` counts any mention. Those rules are exercised only through mocks here. R-CR-1b and R-CR-7 remain cited, for the escrow side only (partial).

### 3.6 `check-reqs` (report mode)

- **Coverage:** 38 / 107 on-chain MUSTs. The 5 OFF-CHAIN MUSTs are excluded.
- **P1 MUSTs still uncited:** Portal, hook, factories and MCAP (P1c), plus R-HOOK-8 and R-HOOK-12 (P1, proved in P4).

## 4. E3b: burn-then-take inside another unlock (§0 item 9)

**Result: it works on Arc's real PoolManager `0x8366…0951`, at block 23,926,200, for both EURC and USDC `0x3600`.**

**Setup:**
- Three launches, each IDENTITY mode.
- Each escrow holds only 6909 claims: 860 / 1,720 / 2,580 EURC (or USDC), and **zero** ERC-20.
- The identity lane owed on each is 140 / 280 / 420.

**What happens:**
1. `MockIdentityClaims.payManyInOneUnlock` calls `PoolManager.unlock` **once**.
2. Inside the callback, it calls `payIdentity` on each escrow.
3. Each escrow reads `exttload(IS_UNLOCKED_SLOT) != 0`, then calls `burn(self, id, shortfall)` and `take(quote, self, shortfall)` directly, then transfers to the recipient.
4. The outer unlock closes with no `CurrencyNotSettled`. Each escrow's two deltas net to zero, and the opener has no delta at all.

**Asserted:**
- The recipient received the full 840 in the same transaction.
- The PoolManager's ERC-20 reserve fell by exactly 840.
- Each escrow's 6909 balance fell by exactly its payout.
- Each escrow's `identityOwed` is 0.

The locked path (the escrow's own `unlock` → callback) is proven on the same fork for both quotes, redeeming **only** the shortfall above a 400-unit liquid balance.

## 5. Arc USDC precompile approach

**The harness:** the audit's 270-test harness, which has its own mocks, is still absent. P0 §7.5 and P1a found the same; I searched `~/Desktop/Agent Mac/outputs/` again this phase. The `_audit_fetch_2026-10-02/` and `audit-experiments/` folders hold HTML, logs and scripts, but no Solidity.

**What I wrote:** `test/arc/ArcUsdcPrecompiles.sol`, a minimal set. Prior art: this repo's `contracts-ark/test/utils/Fixtures.sol` (`ArcNativeUsdcShim`, `ArcBlocklistShim`, audited 2026-09-03), whose selectors came from a live trace. contracts-ark was only read.

**What the mocks model:**
- **`0x1800…0000`:**
  - `transfer(from, to, amount18)` (`0xbeabacc8`) moves native wei with `vm.deal`. This works because Arc's `0x3600` view and native balance are one balance.
  - `totalSupply()` returns a settable value.
  - Every other selector reverts `UnmodelledPrecompileCall`.
- **The double Transfer log (§8.5), measured live:**
  - Source: Arc mainnet block 23,935,762, tx `0xfa63af96…53af`.
  - A PoolManager → wallet USDC transfer emitted Transfer from `0xffff…fffe` with 67,435,000,000,000,000 (18 decimals) **first**, then from `0x3600` with 67,435 (6 decimals).
  - The mock emits the first log from an emitter etched at `0xffff…fffe`, during the precompile call, so the order matches. `test_fork_arcUsdcDoubleTransferLog` asserts the order, the emitters and both amounts.
- **`0x1800…0001`:** `isBlocklisted(address)`, read-only, with a test setter.

**What they do not model**, also written in the file header:
- The node-level 18-decimal log on **native** value transfers. On a fork a native send logs nothing.
- Arc's node-level native blocklist.
- `vm.deal` is not journaled: a move survives a reverting frame, so a test that expects a USDC move inside a reverting call must snapshot around it.
- `0x1800…0002` and above.
- Arc's precompile gas: **do not read USDC-path gas numbers off these runs.**

**→ For Potato's review**, before any later phase relies on USDC-path numbers.

## 6. Sizes (runtime / initcode, bytes; compiler settings unchanged)

| Contract | Runtime | Initcode | Margin to 24,000 |
|---|---|---|---|
| `ArgusV6Escrow` | 13,606 | 13,902 | 10,394 |
| `ArgusV6Token` | 7,353 | 9,683 | 16,647 |
| `ArgusV6Locker` | 5,240 | 5,559 | 18,760 |
| `ArgusV6RewardAccounting` (internal library) | 85 | 135 | — |

No compiler setting changed: 0.8.26, cancun, 200 runs, no via-IR, CBOR kept.

## 7. New names (for review)

**Token**
- Constants and state: `TOTAL_SUPPLY`, `DEAD`, `FACTORY_CALL_GAS`, `portal`, `locker`, `vault`, `lineControl`, `isExcluded`, `eligibleSupply`, `poolForfeitRaw`.
- Functions: `exclude`, `bindHook(hook, escrow, locker, vault, lineControl)` (the fifth parameter is new), `accrueQuoteReward` (Portal 8's name), `ledgerTotals`, `carryScaled`.
- Events: `Excluded`, `HookBound`, `QuoteAccrued`, `ClaimConsumed`, `PoolMarked(pool, factory, forfeitRaw)`.
- Errors: `NotPortal`, `NotHook`, `NotEscrow`, `AlreadyBound`, `NotBound`, `ZeroAddress`, `ExclusionsFrozen`, `AlreadyExcluded`, `PlumbingNotExcluded`, `NoCode`, `BadFactoryReturn`, `FactoryNotListed`, `NotThisTokensPool`, `PoolNotConfirmed`.
- Helper views: `IDexPoolLike`, `IDexV3PoolLike`, `IDexClPoolLike`, `IDexV2FactoryLike`, `IDexV3FactoryLike`, `IDexClFactoryLike`, `IDexAlgebraFactoryLike`.

**Library**
- `ArgusV6RewardAccounting`, with the new `overflowReclassifiedRaw`. `EligibleSupplyBound` is kept and is unreachable at 1e27.

**Escrow**
- Constructor: `(portal, poolManager)`.
- Bind: `bind(EscrowBinding)`, with the type `EscrowBinding{token, quote, router, laneExecutor, creatorRegistry, identityClaims, treasuryBps, alloc, minCrankRaw}`.
- Views: `alloc`, `dividendShareBps`, `sharesHash`, `quoteId`, `claims6909`, `receipts`, `remainder`, `laneAccrued`, `owedTreasury`, `poolForfeitOwed`, `laneBudget`, `creatorAccrued`, `dividendSpent`, `legOwed`, `identityOwed`, `epochInfo`.
- Settlement and sweep: `settleIdentityChange(bool followsNewKey)`, `emergencySweepIdentity(to)`.
- State: `currentEpoch`, `currentEpochStart`, `currentCarryIn`, `legDrawn`, `treasuryPaid`, `creatorDrawn`, `dividendsPaid`, `poolForfeitPaid`, `drawn`.
- Events: `Bound`, `EpochClosed(epoch, mode, accrued, carryIn, toIdentityCarry, carriedOut)`, `IdentityPaid(recipient, amount, fromCarry)`, `IdentitySwept(to, amount)`.
- Errors: `NotPortal`, `AlreadyBound`, `NotBound`, `ZeroAddress`, `SharesInvalid`, `DividendShareNotExact`, `ExecutorNotWired`, `NotLaneExecutor`, `LaneNotDrawable`, `BudgetExceeded`, `RefundExceedsDrawn`, `NotCreatorRegistry`, `NotIdentityClaims`, `NotPoolManager`, `UnexpectedCallback`, `WrongPayoutMode`, `BadLeg`, `BadEpoch`, `IdentityOverdraw`.

**Locker**
- Constructor: `(portal, positionManager, laneExecutor)`.
- Functions and views: `increaseLiquidity(liquidity) → (added, used0, used1)` (Portal 8 called it `increaseFromExecutor`), `sqrtPriceLowerX96`, `sqrtPriceUpperX96`, `currency0`, `currency1`, `hook`, `laneExecutor`.
- Events: `PositionBound`, `LiquidityIncreased`.
- Errors: `NotPortal`, `NotLaneExecutor`, `AlreadyBound`, `NotBound`, `ZeroAddress`, `NotPositionOwner`, `RangeMismatch`, `NotDynamicFee`, `PositionHasNoLiquidity`, `NothingToAdd`, `LiquidityDecreased`.

**CreatorRegistry interface**
- `markActive(address token)`.

## 8. Spec questions not resolved (with R-IDs)

1. **Q-B1 (R-TOK-1): how does the token learn its Portal?**
   - "The constructor takes (name, symbol) only plus constants."
   - **Built:** it reads `portal()` from its deploying TokenFactory (`msg.sender`).
   - The alternative is hard-coding the Portal as a constant, which would make every token's init code depend on the Portal build. Confirm.
2. **Q-B2 (R-TOK-6, §5 step 7): the bind takes LineControl, and checks only four parts.**
   - `bindHook` takes a fifth address, `lineControl`, which `markPool` (R-TOK-5) needs. §5 lists only (hook, escrow, locker, vault).
   - The bind checks that those four parts are excluded. It cannot check the rest of the §5 step 6 list (PoolManager, PositionManager, desk, …), because the token does not know those addresses. That is left to the Portal (P1c) and its tests. Confirm both.
3. **Q-B3 (R-ESC-4, R-CR-7): an old payee's self-claim.**
   - Does a self-claim by a **closed** epoch's payee count as activity? For example, the pre-CTO wallet collecting its old balance.
   - **Built:** no. Only the current epoch's payee counts, plus the creator of record on any epoch.
4. **Q-B4 (R-ESC-5): one `identityCarry` counter per launch.**
   - Suppose a launch is reassigned from identity A to identity B, and later B is CTO'd. A's and B's reserved balances then sit in the **same** counter.
   - IdentityClaims (P3) must attribute them, or the escrow needs per-key carry. Decide before P3.
5. **Q-B5 (R-ESC-5, R-CR-3): payee addresses in closed epochs are frozen.**
   - A closed epoch's leg addresses are snapshotted at close. `recoverLeg` reaches only the current config.
   - So an old payee who loses its key cannot be recovered for its old-epoch balance. Confirm that this is accepted.
6. **Q-B6 (R-HOOK-3, R-ESC-1): the `min(reclassified, fee)` cap can over-count receipts by dust (P1c).**
   - If the token's reclassified amount (retired carry) exceeds a dust-sized fee, the hook routes less than `totalReclassifiedRaw` counts. The escrow's receipts then over-count by that difference, which is wei-level.
   - **Proposal for P1c:** never accrue on a zero or dust fee. The mock does not accrue on a zero fee. The invariant suite bounds fees ≥ 10⁴.
7. **Q-B7 (R-ESC-9): the dividend share of a donation can never be paid out.**
   - A donation raises the dividend lane's coverage, but no holder's ledger ever receives it (only the hook accrues). It stays in the escrow forever; Portal 8 behaves the same.
   - Accept, or route the dividend share of `surplus` to the router?
8. **Q-B8 (§5 step 7): which "registry" the escrow binds.**
   - "Registry" was read as the **CreatorRegistry**. The escrow also binds `identityClaims` (the `payIdentity` and B5 authority). Confirm.
9. **Q-B9 (R-ESC-6): zero-owed dividend claims succeed.**
   - They return 0 and emit `DividendClaimed`. Portal 8 reverted `NothingOwed`.
   - **Chosen:** for keeper batches and §8.4's "payout event per action", matching R-ESC-4's zero-claim rule. Confirm.
10. **Q-B10 (R-ESC-3): `pushTreasury` with nothing owed returns with no event.**
    - Should it emit `TreasuryPushed(0, 0)`, for the keeper's "an action with neither event failed" rule (§8.4)? One-line change.
11. **Q-B11 (R-LCK-1): the locker settles adds without Permit2.**
    - Adds settle from the PositionManager's own balance (`SETTLE` with `payerIsUser = false`, then `SWEEP`), not through Permit2, so the locker grants no approvals at all.
    - The executor (P4) must transfer both legs to the locker before calling. Confirm the shape before P4.
12. **Q-B12 (R-ESC-2): the callback flag lives in transient storage.**
    - The one-shot `expectingCallback` flag is in **transient** storage (TSTORE, measured available on Arc in P0) rather than a storage slot. This is a builder choice and needs no answer.

## 9. Deviations from the spec

None. These are the builder choices inside what the spec leaves open:
- the token's accrual saturation (v2.10 R-HOOK-6 / ESCROW-05: the only change from Portal 8's ledger);
- the names in §7;
- Q-B1, Q-B2, Q-B3, Q-B8, Q-B9, Q-B11 and Q-B12, each built as described.

## 10. Housekeeping

- **Nothing was deleted in Part B.** (The one empty stray file deleted in Part A is disclosed in `PORTAL9_P1A_FIXES.md` §6.)
- **Scratch went under `$TMPDIR`:**
  - `p8src/`: the Portal 8 sources extracted from the baseline std-JSONs, to read the ledger, escrow and locker;
  - `p1b-mut/`: the mutation backup;
  - `p1b-ci.log`.
- **One mutation session:** `src/ArgusV6Escrow.sol` was mutated three times and restored from the scratch copy after each, verified `cmp`-identical (§3.5).
- `contracts-ark/` and `portal8-baseline/` were **read only**. `arc-chain`, `portal9/main` and `portal9/p0-scaffold` were not touched. Nothing was pushed.
- **No config changed:** no compiler or lint setting. The test-code lint findings were annotated inline with `forge-lint: disable-next-line`, as P1a did.
