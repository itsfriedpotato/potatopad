# Portal 9: P4 integration report (R10c, W3)

Spec: `ARGUS_PORTAL9_PRD_FINAL_v2.15_2026-10-03.md` (v2.15). Branches: `portal9/p4a-lane-executor`, `portal9/p4b-attack-suite`,
`portal9/p4c-bucket-split`, each merged forward from `origin/portal9/main` (`96b6a997`, the whole P1 stack, via-IR).
Nothing pushed, deployed or broadcast; RPC was read-only forks only. No file deleted, no history rewritten.

## 1. Summary

| Commit | Branch | What |
|---|---|---|
| `cd39166b` | p4c | Docs: spec v2.15 (cmp-identical, 182,496 bytes), README line 3 / line 6, REQUIREMENTS line 3; §0.7 wording in the griefer NatSpec, the P4b first-profit NatSpec, the replay `CEILING` line and the R-EX-0/2/5 notes |
| `fd1ff0aa` | p4a | Merge `origin/portal9/main`; P4a tests made via-IR-proof |
| `ef3ea840` | p4b | Merge p4a; P4b tests made via-IR-proof |
| `f5efc6ca` | p4c | Merge p4b |
| (Part B) | p4c | Executor reads the escrow views through `IArgusV6Escrow`; `test/integration/` (real Portal + real executor, unit and Arc fork); this report |

- **`make ci` green at every commit**, under via-IR from the first merge on: 270 (docs, legacy) → 280 → 315 → 323 → **336** tests, 0 failed.
- **Every P1-owned file on p4c is byte-identical to `origin/portal9/main`** (`git diff f5efc6ca origin/portal9/main` over `src/` (except the executor and its interface), `foundry.toml`, `script/`, `test/p0`, `test/p1*`, `test/mocks`, `test/arc`, `tools/mine-hook-salt`: empty).
- **The real executor works behind the real Portal**, both token orderings, plain `launch` and `launchWithPermit`: R-POR-11's cross-check passes against it (a wrong vault is refused), the executor finds every launch through `launches(token)` with the Portal's `positionId`, burns and locks in one swap, grows the same position through the real locker, skips without writing state, and `retryLock` delivers a lock the vault refused. On Arc (block 23,926,200, EURC) the same, through Arc's PositionManager.
- **No real-vs-mock contradiction** that needed a contract change. One test sequencing assumption was wrong (§5.3); no P1 contract looks wrong.
- **Gas under via-IR through a real launch** matches R10b within 1.6% (§6).
- **One resolution error of mine**, corrected in the next merge (§2.1, R-EX-0 note); it stays visible on the p4a tip. Q1 asks how you want it handled.

## 2. The merges: conflicts, sides taken, why

The rules applied: P1-owned files take `portal9/main`; executor files and `test/p4*` take the P4 branch, then compile against main; README file tables keep every row; REQUIREMENTS notes keep both sides. For REQUIREMENTS rows I applied the rule **per row, against the merge base**: a side that left a row at the base yields to the side that changed it (that is what "both sides' notes" means for a row only one side touched; joining base text back in re-adds stale notes). Where both sides changed a row, notes are joined with "; ", minus segments the other side already says.

### 2.1 Merge 1: `origin/portal9/main` → p4a (`fd1ff0aa`)

| File | Conflict | Side taken | Why |
|---|---|---|---|
| `docs/portal9/README.md` | file table, one block | both: P1D1 and P1D2 rows (main), P4A row (p4a) | table rule |
| `docs/portal9/REQUIREMENTS.md` | one block, R-EX-0…5 and R-MCAP-1/2 | R-EX-0…5 from p4a (executor rows), R-MCAP-1/2 from main (P1 rows); R-EX-0's open-parts cell `§0 #12, LV-q1` (p4a answered §0 #5) | ownership |

No code conflict. README line 3 / line 6 and REQUIREMENTS line 3 auto-merged (both sides at v2.13 / v2.12): v2.15 is not on p4a, so the newest-spec rule was applied where v2.15 exists (merge 3). **Error:** my first resolver joined main's R-EX-0 note, which was only the merge-base text ("Fit under 24,000 bytes or use the F5 two-contract fallback (builder). E1g PROVISIONAL"), onto p4a's note. It is stale (P4a answered §0 #5). It was removed in merge 2 and is absent on p4b and p4c; it remains in `fd1ff0aa`'s REQUIREMENTS.md, the head of PR #130 (Q1).

### 2.2 Merge 2: p4a → p4b (`ef3ea840`)

| File | Conflict | Side taken | Why |
|---|---|---|---|
| `docs/portal9/REQUIREMENTS.md` | one block | R-LV-1, R-EX-1…5 from p4b (p4a's rows were at the base); R-MCAP-1/2 from main via p4a (p4b at the base); R-EX-0 changed on both sides: p4b's row without merge 1's stale segment | per-row base rule; the error in §2.1 |

### 2.3 Merge 3: p4b → p4c (`f5efc6ca`)

| File | Conflict | Side taken | Why |
|---|---|---|---|
| `test/p4a/ArgusV6LaneExecutor.t.sol` | 4 hunks (`_storeBucket` arity, the sub-floor test) | p4c (`--ours`) | `test/p4*` rule. Checked: p4b's side differs from the merge base only by `block.number` → `vm.getBlockNumber()`, which p4c already had (`84a5b073`) |
| `docs/portal9/REQUIREMENTS.md` | one block | R-EX-0…5 from p4c (v2.15 notes; p4b at the base); R-MCAP-1/2 from main via p4b | per-row base rule |

README / REQUIREMENTS header lines auto-merged to p4c's v2.15 text. Every non-executor REQUIREMENTS row equals main's except R-HOOK-8, R-HOOK-12, R-LV-1, which carry P4b's own notes on rows main never changed.

## 3. Tests changed by the merges, and why

| Commit | Files | Change | Why |
|---|---|---|---|
| `fd1ff0aa` | `test/p4a/{ArgusV6LaneExecutor.t.sol, ArgusV6LaneExecutorSmoke.t.sol, P4aBase.sol, fork/ArgusV6P4aFork.t.sol}` | 23 `block.number` / `block.timestamp` reads → `vm.getBlockNumber()` / `vm.getBlockTimestamp()`; `forge fmt` re-wrapped one call in the smoke test | Under via-IR the block reads after `vm.roll` / `vm.warp` are cached (spec Q-R8-9). Failing before: `test_I_12_meteredSpendBoundOverWindow` ("I-12: 149912499 > 100500000"), `test_R_EX_2_minorityGroupExecutesAtFairShareOnePercent` and `test_R_EX_2_quietPoolCranksAtMoveFitAfterOneHour` (arithmetic underflow). Same edit as `84a5b073` on p4c |
| `ef3ea840` | `test/p4b/{P4bForkBase.sol, fork/ArgusV6P4bAttacks.t.sol, fork/ArgusV6P4bRatchet.t.sol}` | the same block reads; `forge fmt` on the ratchet file | Without it `ArgusV6P4bAttacks` did not compile under via-IR ("Variable _1 is 3 too deep in the stack", the JIT run); with it, it compiles and passes |
| `f5efc6ca` | none beyond the conflict above | | |

**Numbers under via-IR (old → new):** no assertion changed. The griefer tracker still fails exactly as measured ("a 1-tick griefer delays at most one crank: 60 < 65"). P4 tests log gas but assert none; the via-IR gas is in §6.

## 4. The executor change (Part B.1)

`src/ArgusV6LaneExecutor.sol`, 6 insertions, 15 deletions; no logic change:

| Line (old) | Change |
|---|---|
| 31-38 | the file-level `IArgusV6EscrowLaneViews` interface and its NatSpec: removed |
| `_auth` | `IArgusV6EscrowLaneViews e = …(r.escrow)` → `IArgusV6Escrow e = IArgusV6Escrow(r.escrow)`; `e.token() != token` → `address(e.token()) != token` (main's `token()` returns `IArgusV6Token`); `c.minCrankRaw = IArgusV6Escrow(r.escrow).minCrankRaw()` → `e.minCrankRaw()` |
| `_read` | `IArgusV6EscrowLaneViews e` → `IArgusV6Escrow e` |
| `bucketLevelsNow` | `IArgusV6EscrowLaneViews e` → `IArgusV6Escrow e`; `IArgusV6Escrow(address(e)).minCrankRaw()` → `e.minCrankRaw()` |

**Size (via-IR):** runtime 19,925 → **19,898** bytes (−27), initcode 21,182 → **21,155**; under the 24,000 gate by 4,102. `make sizes` passes.

**Mutation check (touched lines),** against the P4a, P4c and integration suites and both P4a / integration fork suites:

| Mutant | Result | Killed by |
|---|---|---|
| M1 `address(e.token()) != token` off | killed (after adding the test) | `test_e2e_escrowViewsAuthenticated` (new) |
| M2 `e.quote() != r.quote` off | killed (after adding the test) | `test_e2e_escrowViewsAuthenticated` |
| M3 `e.laneExecutor() != address(this)` off | killed | `test_R_EX_1_forgedTokenHookEscrowPositionRefused` |
| M4 `_auth`: `minCrankRaw` = 0 | killed (8 tests) | e.g. `test_R_EX_2_skipOrderEachFreeAndEmitted`, `test_R_EX_2_subFloorNonEmptyGroupCountsZero` |
| M5 `_read`: BURN budget reads LOCK | killed (12) | e.g. `test_R_EX_0_buyBurnOnlyAndLockOnly`, `test_R_EX_2_groupAtFloorCounts` |
| M6 `bucketLevelsNow`: floor = 0 | killed (6) | e.g. `test_R_EX_2_subFloorGroupCutToZeroThenRefillsFromZero` |
| M7 `bucketLevelsNow`: BUY budget = BURN only | killed (18) | e.g. `test_R_EX_2_capGIsCapTimesShare`, `test_R_EX_0_crankRunsBothGroupsSharedAnchorAndBucket` |

The first run left M1 and M2 alive: no test reached an escrow answering for another token or quote (the real Portal never binds one, and `BindingMismatch` / `PoolMismatch` fire first for a forged record). `test_e2e_escrowViewsAuthenticated` mocks the two views on a real launch's escrow; both mutants then die. 7 of 7 killed; the source was restored and `cmp`-checked after each run.

`forge fmt --check` on the executor reports one line (`(uint256 lvBuy, uint256 lvLiq) = …`, in `_commit`) that p4c already had unformatted; I did not touch it (not in `make ci`).

## 5. The integration suite (`test/integration/`, new)

### 5.1 Fixture (`IntegrationBase.sol`)

- Extends main's `P1dBase` and overrides `setUp` only, so params, salt mining, swaps and `_key` are P1d's, unchanged.
- §10 step 3 order: LineControl, QuoteRegistry, FeeRouter, lock vault (mock), **lane executor**, IdentityClaims (mock), CreatorRegistry (mock), TakeoverDesk (mock), the three factories, the price reader and BasketFactory (mocks), Portal. `ArgusV6LaunchMath` is linked and deployed by forge before `setUp`, so its position is forge's, not item 11's.
- The executor goes through the canonical CREATE2 deployer `0x4e59…956c` (its runtime etched where the address is empty; the Arc fork uses Arc's own) with `deployer = DEPLOYER`; the test asserts the CREATE2 address.
- Then the one-shot setters (`ex.setPortal`, the factories' `setPortal`) and `portal.wire`, whose R-POR-11 cross-check reads the real executor's `portal()` and `lockVault()` and the PartsFactory's `laneExecutor()`.
- `minCrankRaw` set to ~$1 for the six P1d mock quotes (P1d admits them at 1 raw unit, where DUST never binds).

### 5.2 Tests (`ArgusV6LaneExecutorIntegration.t.sol`, 11; `fork/ArgusV6IntegrationFork.t.sol`, 2)

| Test | What it proves |
|---|---|
| `test_R_POR_11_realExecutorPassesTheCrossCheck` | wired; `deployer()` is the deploy key, not the CREATE2 deployer; `portal()`, `lockVault()`, PartsFactory link; `setPortal` locked and deployer-only |
| `test_R_POR_11_wrongVaultRefused` | a second line, executor built with vault A, wired with vault B: `WiringMismatch(executor)`, unwired; the same line with vault A then wires |
| `test_e2e_plainLaunch_quoteIsCurrency0` / `…Currency1` / `…18Decimals_bothOrderings` | `launch` → trades → `crankBuy` (one swap; burn share to dEaD, lock share to the vault, BUY budget down by the quote spent, nothing left in the executor) → K blocks → `crankLiquidity` (the Portal's `positionId` grows by exactly `liquidity`, no new NFT, budget down by swapped + added) → trades → `crank` (anchor and `lastCrank` stored this block) |
| `test_e2e_launchWithPermit_USDC_bothOrderings` | the same after a one-signature EIP-3009 USDC launch submitted by a relayer, USDC on each side of the token |
| `test_e2e_skips_bothOrderings` | no income: DUST in both groups; a second BUY in the block: DUST/RATE; a pump past the bound: LIQUIDITY ROOM; every skip leaves both executor slots unchanged |
| `test_e2e_sameBlockSharesTheAnchor_bothOrderings` | after a room-bound BUY, LIQUIDITY in the same block skips ROOM with the same anchor; K blocks later it executes (§5.3) |
| `test_e2e_retryLockAfterFailingVault_bothOrderings` | vault reverting: the crank still executes, burn delivered, `LockDeferred`, `lockPending` = the executor's token balance; vault healthy: anyone's `retryLock` emits `Locked(token, 0, pending, vault)`, clears it, the vault holds exactly it |
| `test_e2e_notALaunchRefused` | `NotALaunch` for a quote and for a launch's hook |
| `test_e2e_escrowViewsAuthenticated` | `EscrowMismatch` when the escrow answers for another token, then another quote (views mocked on a real launch); cleared, the launch authenticates |
| `test_fork_realPortalLaunch_buyAndLiquidityCrank_EURC` | Arc fork 23,926,200, both orderings: real Portal launch on EURC (3%/5%) → 8 buys → BUY and LIQUIDITY each from the same post-trade state, as P4a's fork test; gas logged |
| `test_fork_realPortalLaunch_keeperSequence_EURC` | BUY → K → LIQUIDITY → trades → `crank`: both groups executed, both orderings |

### 5.3 Real vs mock: what differed

| Where | Mock assumption | Real behaviour | Action |
|---|---|---|---|
| Escrow views | `IArgusV6EscrowLaneViews.token()` returns `address` | `IArgusV6Escrow.token()` returns `IArgusV6Token` (same ABI) | cast in the executor (§4) |
| Portal stand-in (P4a) | excludes 9 addresses from dividends | the Portal excludes 10 (adds the TakeoverDesk); the executor and vault are in both | none |
| P1d mock executor | `portal` / `lockVault` freely settable | real: `setPortal` once by `deployer`, `lockVault` immutable; the cross-check passes either way | none |
| P1d quotes | `minCrankRaw` = 1 raw unit | spec: ~$1 | fixture sets ~$1 (§5.1) |
| My first e2e draft | LIQUIDITY can run in BUY's block | the anchor is shared per block (R-EX-2 v1.9): after a BUY that reached the bound, LIQUIDITY in the same block has no ROOM; `crank(token)` still runs both when BUY is not room-bound (the fork keeper run: 2 groups) | test resequenced; behaviour pinned by `test_e2e_sameBlockSharesTheAnchor_bothOrderings` (Q3) |
| Trading helper | — | after one-sided trading the hook's reference lags spot (10 ticks per block), so the executor correctly refuses a pump (ROOM); tests settle the reference as P4a's fork test does | none |

## 6. Gas and size (via-IR)

Arc fork, EURC, 3%/5%, 8 buys of 300 EURC, reference settled; the crank from the same state.

| | R10b (P4a fork, Portal stand-in) | P4a fork on this build | **Real Portal, quote = currency0** | **Real Portal, quote = currency1** |
|---|---|---|---|---|
| BUY crank, executed | 497,385 | 497,291 | **497,096** | **489,794** |
| LIQUIDITY crank, executed | 693,319 | 693,225 | **694,056** | **684,750** |
| A skip (same block, warm; DUST) | 59,377 | 59,283 | **59,348** | **59,330** |
| Bought tokens paired by the add | — | — | 99.85% | 99.85% |

The real-Portal figures include a `vm.prank` by the keeper; the differences between orderings are the pool's own path. Sizes (runtime, bytes, via-IR, `make sizes`): executor 19,898, Portal 22,191, PartsFactory 22,376, TaxHook 15,326, Escrow 14,953, LaunchMath 8,264, Token 6,426 (all < 24,000).

## 7. Shared-file edits, line by line

- `docs/portal9/README.md`: line 3 and line 6 replaced with the v2.15 text given (`cd39166b`); file table: P1D1 and P1D2 rows added by the merges; one row added for this report (Part B).
- `docs/portal9/REQUIREMENTS.md`: line 3 replaced (`cd39166b`); notes of R-EX-0 (v2.15 Q-C8 names), R-EX-2 (v2.15 decisions, Q-C1/C2/C3/C9 and the measured figures), R-EX-5 (Q-C8) (`cd39166b`); the merge rows in §2; Part B notes on R-EX-0, R-EX-1, R-POR-11 (notes column only).
- `tools/p4b-crank-replay/replay_v213.py`: the `CEILING` line counts launches with a bucket wait > 10 min (Q-C3) and prints `slowed any`; `README.md` line 35 to match. Re-run on the cached logs: pin **1 of 58 (1.7%), PASS**, slowed any 3; to 23,926,200 **2 of 87 (2.3%), PASS**, slowed any 11.
- `test/p4b/fork/ArgusV6P4bAttacks.t.sol`, `ArgusV6P4bRatchet.t.sol`: NatSpec only (griefer tracker per Q-C1; first-profit acceptance per Q-C2), plus the merge-time block reads (§3).
- No contract or interface other than the executor's; no crank constant; `foundry.toml` unchanged from main.

## 8. Housekeeping (not deleted; listed for a decision)

- `test/p1d/Scratch.t.sol` (main, `P1dFixtureSelfTest`) and `test/p1c/Smoke.t.sol` (main, `P1cFixtureSelfTest`): fixture self-tests named scratch/smoke, on P1-owned paths.
- `test/p4a/ArgusV6LaneExecutorSmoke.t.sol` (P4a, `P4aFixtureSelfTest`): same kind.
- Throwaway work for this run is under `$TMPDIR/r10c/` (resolver scripts, mutation driver, CI logs).

## 9. Questions

1. **Q1 (R-EX-0 note on p4a):** merge 1 (`fd1ff0aa`, head of PR #130) carries a stale R-EX-0 note segment (§2.1). p4b and p4c are clean, so it disappears when #133 lands after #130. Leave it, or add a docs-only commit on p4a removing it?
2. **Q2 (REQUIREMENTS status column, §0.7 Q-C9):** v2.15 makes the crank numbers DECIDED (§13 E1a/b/c/f/i), but §6.14's opening line still says "Every parameter and safety claim here is PROVISIONAL" and E1g stays PROVISIONAL. I changed notes only, so R-EX-1…5 still read PROVISIONAL and R-HOOK-8's note still says `MAX_STEP` 10 is PROVISIONAL (E1a). Flip the status of R-EX-2 (and R-HOOK-8's note) to DECIDED, and amend §6.14's opening line?
3. **Q3 (R-EX-2, shared anchor):** when BUY is room-bound, LIQUIDITY gets no room for the rest of that block (one anchor, one bound per block), so a keeper's `crank(token)` in that block runs BUY only and LIQUIDITY waits ≥ 1 block (in practice the next K window). As specified (v1.9); confirm it is intended, or should the keeper alert (§8.4) count it?
4. **Q4 (README provenance on p4a / p4b):** line 3 there names v2.13 and line 6 names the v2.12 copy (the same mismatch is on `portal9/main`). I applied the v2.15 text only where the v2.15 file exists (p4c). Should main's README line 6 be fixed by whoever next touches main?
5. **Q5 (fixture `minCrankRaw`):** P1d's mock quotes are admitted at 1 raw unit; the integration fixture overrides to ~$1. Should P1d's fixture use ~$1 too (W1's call)?
