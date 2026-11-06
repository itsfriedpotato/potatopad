# Portal 9 — P5a: the full line (run R14, W2)

Spec: `ARGUS_PORTAL9_PRD_FINAL_v2.17_2026-10-03.md` (v2.17). Folder `argus-portal9-w2`. Branch `portal9/p5-full-line`. Nothing was pushed, deployed or broadcast; no keys; the only RPC use is the read-only Arc fork (block 23,926,200). No file under `src/` was changed. No file was deleted or renamed.

## 1. Summary

- **Part A.** `portal9/p5-full-line` holds P1 + P2a + P2b(desk) + P3 + P4a/b/c + P2b(baskets) under via-IR. Two merge commits (the p3 merge was a no-op, §2). `make ci` green after each: **479/479**, then **519/519**. Every `src/` contract < 24,000 bytes (largest: PartsFactory 22,376; Portal 22,259, margin 1,741).
- **Part B.** `contracts-portal9/test/fullline/`: the whole line, **real everywhere except the lock vault**, through the CREATE2 deployer in §10 step 3 order, cross-checked by `portal.wire` (including `isBasket(0)` on the real BasketFactory). End to end on USDC and a basket (unit) and on USDC, EURC and a basket (Arc fork): 3 payout modes × 2 entry points → trades → both crank groups → dividends → creator payouts → CTO approve → identity claim → router distribute (basket unwrapped). **9 tests, all pass.**
- **Gas (§9.2).** Every typical launch, including the 10-leg SPLIT on both entry points and every quote kind: **10.81M–11.31M ≤ 12M**. Worst case: **12.13M–12.51M ≤ 15M** (≤ 41.7% of Arc's 30M).
- **Part C.** I-1…I-18 as 18 Foundry invariants on the full-line fixture, one handler, 20 actions. **18/18 pass** at default 32 runs × 100 depth and at the ci profile 128 × 200 (25,600 calls each).
- **Part D.** REQUIREMENTS: R-EX-1…R-EX-5 DECIDED; R-EX-0 DECIDED except its lock leg (status column stays OPEN, §5); R-HOOK-8 note.
- **`make ci` at the end: 546/546; 107/107 on-chain MUSTs cited.**
- **No contract bug found.** One real-line behaviour is a question (§8 Q1): a quote issuer blocklisting a launch's escrow makes that launch's cranks revert (AR-5).

## 2. Merges and conflicts

**Base.** `git fetch` moved `origin/portal9/main` from `96b6a997` (the prompt) to **`f6e56e65`**: PRs #127, #129 and #132 merged, i.e. exactly `96b6a997` + this worktree's R11c stack. Its tree is identical to `portal9/p3-identity-claims` `06da240e` (`git diff` empty). The branch was created from `f6e56e65` (the PR base). Q2.

| Step | Merged | Merge SHA | Result |
|---|---|---|---|
| 1 | `portal9/p3-identity-claims` `06da240e` | — | "Already up to date" (in `f6e56e65` via #132). `make ci` 378/378 |
| 2 | `portal9/p4c-bucket-split` `f69791a2` | **`3a95c4e6`** | `make ci` 479/479, sizes pass (executor 19,898) |
| 3 | `portal9/p2b-baskets` `f9b47bd8` | **`0561ec9d`** | `make ci` 519/519, 107/107 MUSTs cited, sizes pass (Portal 22,259) |

`foundry.toml` came from main unchanged at every step (via-IR). No `src/` file conflicted; `src/` auto-merges: the executor (step 2); Basket, BasketFactory, Zap, FeeRouter, QuoteRegistry and the Portal's one-line `basketCompositionHash` read (step 3, baskets-owned).

**Step 2 conflicts**

| File | Conflict | Side taken | Why |
|---|---|---|---|
| `test/integration/IntegrationBase.sol` | add/add: R11c and R10c each created this file with a different `abstract contract IntegrationBase` | **Both**, in the one file. W3's contract renamed in-file to `LaneIntegrationBase`; its one consumer (`ArgusV6LaneExecutorIntegration.t.sol`) re-pointed (import + `is`) | No file renames allowed; two contracts can share a file, not a name. R11c's name kept because the full-line fixture builds on it |
| `test/integration/fork/ArgusV6IntegrationFork.t.sol` | add/add, both `ArgusV6IntegrationForkTest` | Both; W3's renamed in-file to `ArgusV6LaneExecutorIntegrationForkTest` | Same |
| README lines 3, 6 | v2.14 vs v2.15 | The v2.17 text | Run rule |
| README file table | rows on both sides | Union | Run rule |
| REQUIREMENTS line 3 | v2.14 vs v2.15 | The v2.17 text | Run rule |
| REQUIREMENTS R-POR-11 | both added notes | Both, joined with "; " | Rule |

**Step 3 conflicts**

| File | Conflict | Side taken | Why |
|---|---|---|---|
| `test/p2b/P2bBase.sol` | add/add: the desk run (P2b) and the baskets run both used `test/p2b/` | Both in the one file; the baskets' contract renamed in-file to `P2bBasketsBase`; its 3 consumers (Baskets, FeeRouterBaskets, Zap tests) re-pointed | As above |
| `test/p2b/mocks/P2bMocks.sol` | add/add, no name clash | Union (`MockPortalP2b` + `MockFotToken`, `MockReentrantToken`) | — |
| README lines 3, 6; REQUIREMENTS line 3 | v2.17 vs v2.16 | The v2.17 text | Run rule |
| README file table | rows | Union | Rule |
| REQUIREMENTS rows | 15 rows | Resolved per row against merge base `aadf9129`: R-QR-7 theirs (ours = base); R-CR-1…7, R-ID-1…4 ours (theirs = base); **R-POR-8 both**: theirs rewrote the base sentence, so the joined note keeps theirs' sentence once and appends R11c's | A naive join duplicated the base text; fixed by hand |

No assertion changed in any merge. Docs commits: `f7c8fd01` (spec v2.17 copied, `cmp` identical, 189,011 bytes, SHA-256 `d7dc65fa…301a0`), `1ad9b812` (Part D).

## 3. The fixture (`test/fullline/`, commit `d0112b5b`)

- **Reuse, not a fork.** R11c's `IntegrationBase` gained deployment hooks (`_create2All`, `_mk`, `_argus`, `_deployExecutor`, `_wireExecutor`, `_deployReaders`, `_deployBaskets`). Their defaults reproduce R11c exactly (`_mk` uses CREATE from the same nonce as `new`; same mocks); R11c's 30 integration tests pass unchanged. `Line.executor`/`basketFactory` became addresses and `Line` gained `zap`. `IntegrationUnitBase`'s two overrides became `virtual`.
- **`FullLineBase`** (extends `IntegrationBase`) overrides the hooks:
  - every contract through the CREATE2 deployer `0x4e59…956c` (each address asserted equal to its prediction), §10 step 3 order: LineControl, QuoteRegistry, FeeRouter, [`MockLockVault`], the **real `ArgusV6LaneExecutor`** (explicit `deployer`), IdentityClaims, CreatorRegistry, TakeoverDesk, Token/Parts/Hook factories, the **real price reader(s)**, the **real `ArgusV6BasketFactory` and `ArgusV6Zap`**, `ArgusV6LaunchMath`, the Portal linked to it;
  - one-shot setters by the deploy key (`ic.wire`, `registry.wire`, `desk.wire`, three `setPortal`, executor `setPortal`), then `portal.wire` — the R-POR-11 cross-check against the real counterparts, `isBasket(0)` answered by the real factory;
  - §10 step 4 by the Safe: `setBasketFactory` on the QuoteRegistry **and** the FeeRouter, launch fee 0, `treasuryBps` 3000, quotes and routes, a **real basket created through the factory** (admitted `BASKET`, `minCrankRaw` = $1 at admission), every `minCrankRaw` ~$1 (v2.17 R10c Q5), signer set 2-of-3, unpause.
- **`FullLineUnitBase`**: R11c's unit bring-up; the **real `ArgusV6UniV3TwapReader`** over P1a's mock v3 venue (a unit EVM has no Uniswap v3). Quotes USDC, Q18 ($2), basket USDC 0.5 + Q18 0.25 ($1).
- **`fork/ArgusV6FullLineFork.t.sol`**: Arc's real CREATE2 deployer, PoolManager, PositionManager, Permit2 and FiatToken USDC (EIP-3009); the **real Aero Lite TWAP and v4 spot readers** pricing EURC from Arc's pools; basket USDC/EURC ($0.50 each at the pin).
- **`FullLineFlow`**: the end-to-end flow shared by both.
- New names (test-only): `FullLineBase`, `FullLineUnitBase`, `FullLineFlow`, `LaneIntegrationBase`, `P2bBasketsBase`, `ArgusV6LaneExecutorIntegrationForkTest`, `FullLineHandler`, `OutsiderLiquidity`.

## 4. End-to-end results (commit `a04ca520`)

`ArgusV6FullLine.t.sol` (unit, 5 tests) and `fork/ArgusV6FullLineFork.t.sol` (Arc, 4 tests): **9/9 pass.**

| Test | Covers |
|---|---|
| `test_fullLine_R_POR_11_wiredAgainstTheRealLine` | wired; real factory `isBasket(0) = false`, knows the basket; registry/router/Zap name it; setters locked; executor names deployer/Portal/vault; Zap and basket reserved line-wide |
| `test_fullLine_R_POR_11_basketFactoryMustAnswerIsBasket` | second full line: a BasketFactory slot that does not answer `isBasket` → `WiringMismatch(it)`; the real one wires |
| `test_fullLine_e2e_plainQuote` / `_basketQuote` (unit); `test_fork_fullLine_e2e_usdc` / `_eurc` / `_basket` (fork) | 6 launches (WALLET, SPLIT(10), IDENTITY × `launch`, `launchWithPermit`: EIP-3009 for USDC, Permit2 otherwise) → 4 rounds of trades each → `crankBuy` (burn to dEaD, lock to the vault) and `crankLiquidity` (own position grows, no new NFT) by a keeper; executor keeps no quote → holder `claimDividends` paid in the quote → WALLET payee and every SPLIT leg paid exactly what accrued (± per-leg flooring) → CTO: 10% hold, 250 USDC, 4 quiet days, keeper claim doesn't count, Safe approves: WALLET(applicant), epoch 1, 5% burned, rest returned, 250 USDC to the router → 2-of-3 identity claim of both IDENTITY launches pays exactly `identityOwed` → router `redeem`, `distribute` (**basket: `BasketUnwrapped`, then USDC and Q18/EURC split 80/20**), `withdraw` both legs |
| `test_fullLine_gas_worstCase` / `test_fork_fullLine_gas_worstCase` | §9.2 worst case on both entry points and both quote kinds |

## 5. Gas and sizes (via-IR)

**Launch gas** (typical gate 12M; v2.17 R11c Q2: all six mode × entry-point launches):

| Launch | Unit USDC | Unit basket | Fork USDC | Fork EURC | Fork basket |
|---|---:|---:|---:|---:|---:|
| WALLET, `launch` | 10,916,103 | 10,936,442 | 10,909,627 | 10,934,539 | 10,945,802 |
| WALLET, `launchWithPermit` | 10,853,095 | 10,876,369 | 10,850,379 | 10,893,556 | 10,892,667 |
| SPLIT(10), `launch` | 11,269,330 | 11,289,920 | 11,284,861 | **11,310,353** | 11,306,524 |
| SPLIT(10), `launchWithPermit` | 11,254,992 | 11,256,628 | 11,256,746 | 11,283,160 | 11,277,664 |
| IDENTITY, `launch` | 10,814,298 | 10,829,943 | 10,824,883 | 10,850,365 | 10,850,958 |
| IDENTITY, `launchWithPermit` | 10,866,308 | 10,867,698 | 10,863,112 | 10,889,511 | 10,884,015 |
| **Worst**, `launch` | 12,488,392 | 12,133,311 | — | **12,508,366** | 12,156,462 |
| **Worst**, `launchWithPermit` | 12,222,734 | 12,172,406 | — | 12,278,232 | 12,173,672 |

- Typical max 11.31M (0.69M headroom). Worst max 12.51M (2.49M headroom, 41.7% of 30M), so the snipe-list cap stays 25. R11c Q4: real-launch figures ≤ 15M asserted.
- vs R11c: unit WALLET `launch` 10,914,053 → 10,916,103 (+2,050), from the baskets merge's `basketCompositionHash` read in the Portal; the line otherwise matches.
- Crank gas (keeper): `crankBuy` 467,132–499,013 (unit), 436,636–512,500 (fork); `crankLiquidity` 607,011–610,538 (unit), 522,859–635,833 (fork).

**Sizes** (runtime bytes, gate 24,000, `make sizes` at the final commit): PartsFactory 22,376 · **Portal 22,259** · LaneExecutor 19,898 · HookFactory 18,251 · TaxHook 15,326 · Escrow 14,953 · QuoteRegistry 13,623 · IdentityClaims 12,051 · CreatorRegistry 11,884 · TakeoverDesk 9,643 · TokenFactory 9,534 · BasketFactory 9,209 · LaunchMath 8,264 · Zap 7,890 · Token 6,426 · Locker 5,032 · FeeRouter 4,696 · Basket 4,383 · UniV3TwapReader 3,917 · AeroLiteTwapReader 3,913 · UniV4SpotReader 1,966 · LineControl 1,878. All pass.

## 6. Invariants I-1…I-18 (commit `07052803`)

`test/fullline/ArgusV6FullLineInvariant.t.sol`. Fixture: five real launches — L0 USDC (quote = currency0) WALLET 3%/5%; L1 USDC (quote = currency1) SPLIT(3) 1%/10%; L2 basket IDENTITY 10%/1%; L3 QB (6 dec, blocklistable, $1) WALLET 2%/2%; L4 Q18 (18 dec) SPLIT(2) 5%/3%. Handler actions: `swap`/`swapAgain` (4 shapes; 1 in 16 = pump past the bond), `crank` (3 entry points), `roll`, `warp`, `claimDividends`, `claimCreator`, `identity` (valid / replay / 1-of-3 / paused), `router` (redeem / distribute / withdraw), `pushTreasury`, `ctoApply`/`Approve`/`Reject`/`Expire`/`Withdraw`, `blocklist` (QB: escrow, router, payee, both wallets, a trader), `oracle` (Q18 pool reverts), `pause`, `tryLaunch`, `outsiderLiquidity`, `factoryPoke`, `sandwich` (buy, optional keeper crank, sell, same block), `basket` (mint/redeem). Every action: `fail-on-revert = true`.

**Runs/depth:** default 32 × 100 (3,200 calls per invariant, ~21 s for all 18); ci profile 128 × 200 (25,600 calls each, ~160 s). **All 18 pass in both.**

| I | Test | What the system-level check asserts | Branch test already proving it |
|---|---|---|---|
| I-1 | `invariant_I_1_exactTaxEveryShape` | every handler swap: 6909 minted to escrow + router = `ceil(b × paid)` (buy) / `ceil(s × (received + fee))` (sell); 4 shapes, both orderings, 6/18 dec, plain/basket/blocklistable quotes | p1c `test_R_HOOK_2b_exactTaxAllShapesOrderingsDecimals` |
| I-2 | `invariant_I_2_noSwapRevertsFromFeeDelivery` | no swap reverts, with QB blocklisting the escrow, router, payees, wallets | p1c `test_I_2_blocklistedEscrowAndRouterNeverRevertSwaps` |
| I-3 | `invariant_I_3_escrowsSolvent` | each escrow: ERC-20 + 6909 ≥ every owed lane + `rawLiability` | p1b `invariant_I_3_escrowSolvent`; p3 `invariant_R_ID_4_carryConservation` |
| I-4 | `invariant_I_4_drawsWithinEntitlement` | creator draws + identity carry ≤ accrued; lane draws ≤ accrued; every leg of every epoch readable; a failing leg leaves the others' owed unchanged | p1b `invariant_I_4_drawsWithinEntitlement`, `test_G4_blockedLegBlocksOnlyItself` |
| I-5 | `invariant_I_5_routerLegs` | per token per leg: withdrawn + pending = Σ distributed share; allocated held and = owed; a leg fails only under its own blocklist | p1a `testFuzz_R_FR_2_I5_legAccounting`, `test_R_FR_2_legsIndependent` |
| I-6 | `invariant_I_6_streamsChangeOnlyByPowers` | each launch's config hash changes only on a Safe-approved CTO | p2b `invariant_R_CTO_1_writeSurface` |
| I-7 | `invariant_I_7_accrualOnlyFromSwaps` | receipts, creator and lane accruals, token accrual change only in swap actions — never by desk, IdentityClaims, router, claims, blocklists or cranks | p1b `test_R_HOOK_6_onlyHookAccrues` |
| I-8 | `invariant_I_8_exclusionsFrozen` | each token's exclusion flags over 24 addresses never change after launch | p1b `test_R_TOK_4_exclusionsFrozenAfterBind`, `test_R_TOK_5_markPoolAllFourKinds` |
| I-9 | `invariant_I_9_factoriesPortalOnly` | no factory deploys for anyone but the Portal (deploy key included) | p1d `test_R_FAC_2_R_FAC_3_targetsFoldPortalAndCreator` |
| I-10 | `invariant_I_10_identityClaims` | a claim pays exactly the owed, to the signed recipient, same tx; replay refused; 1-of-3 refused; paused pays nothing | p3 `invariant_R_ID_4_noDoubleClaim` |
| I-11 | `invariant_I_11_cto` | `approve` succeeds exactly when the p2b predicate holds; `expire` always works after lapse; desk holdings = open deposits + pull balances; refunds in full | p2b `invariant_R_CTO_4_approveExactlyWhenAllowed`, `invariant_R_CTO_5_*` |
| I-12 | `invariant_I_12_laneExecutor` | no crank reverts (except AR-5, §7); a call with no `Cranked` leaves both executor slots unchanged; ≤ 1 execution per group per K blocks; no execution under `minCrankRaw`; spot after a crank ≤ anchor + MAX_MOVE ticks; Σ charges ≤ CAP + CAP·h/BUCKET_WINDOW; executor holds no quote; **the hook's stored reference moves ≤ MAX_STEP × Δblocks (exact, on the stored checkpoint)** | p4c `testFuzz_I_12_perGroupLevels`; p4a `test_I_12_meteredSpendBoundOverWindow`; p4b attack suite |
| I-13 | `invariant_I_13_pauseAffectsOnlyLaunch` | while paused a valid launch is refused; every other action keeps working (fail-on-revert) | **none before** (p1a pause access, p1d `LaunchesPaused` revert only) |
| I-14 | `invariant_I_14_basketCollateralisedZapEmpty` | mint/redeem move exactly `amountsFor(…, up/down)`; backing ≥ unit × supply; the Zap holds nothing | p2b `invariant_R_BSK_1_backing`, `test_R_BSK_1_mintRefusesShortArrival` |
| I-15 | `invariant_I_15_bondNeverFalse` | when `bonded` flips, that block's opening tick was at/past the bond tick (prices fixed in the run). Latches reached: 1–2 per run | p1c `test_R_HOOK_7_latchPublicOnlyAtBlockOpeningTickPermanent`, `test_R_MCAP_7_confirmingReadPreventsFalseBond`, `…refreshIntervals…` |
| I-16 | `invariant_I_16_oracleFailureNeverRevertsSwap` | no swap reverts while Q18's price pool reverts (Q18 and the basket priced off it) | p1c `test_R_MCAP_7_oracleFailureNeverRevertsSwap` |
| I-17 | `invariant_I_17_onlyOwnPositionAddsLiquidity` | an outsider's full-range add through the PoolManager is always refused | p1c `test_R_HOOK_12_gateLockerOnly`; forks |
| I-18 | `invariant_I_18_noSameBlockProfit` | buy → (keeper `crank`) → sell in one block never returns more quote than paid, at all five tax settings | **none before** (p4b fork attack suite covers cross-block) |

**Not reachable by this handler** (left to the branch tests, cited above): I-12 "quiet pools always crank"; I-15 "start mcap within one tick-spacing", "misses at most one refresh interval", "dead pools perform zero oracle reads"; I-9 "salts can't be reused" (P1d); I-6 the IdentityClaims write surface (P3).

**What the handler found, all test-side, each reproduced before fixing:** (1) `ctoApply` buys the hold, so it is a swap action for I-7; (2) R11c's `_swap` credits the buy amount itself, so the sandwich was credited twice (the real round trip lost 10.9%: 20,000 in, 17,820 out); (3) the executor's bound is +MAX_MOVE **ticks of price** (`moveFactorX96` is a sqrt factor), the check now recomputes the up-oriented tick as the executor does; (4) dust trades revert `InvalidAmount` (R-HOOK-11, documented): swaps are sized to ≥ $0.01 so any `InvalidAmount` would still fail I-2; (5) an exact-out buy sized in tokens could cost more than the trader was credited. No invariant was loosened.

## 7. What the real line did differently from the branch tests

1. **AR-5 reaches the executor (Q1).** With QB's issuer blocklisting a launch's escrow, `crank` on that launch reverts inside `escrow.drawBudget` (`WrappedError(QB, transfer, "blocklisted")`). P4's suites run on USDC-like quotes without a blocklisted escrow. Swaps (I-2) and other launches are unaffected; the handler counts these reverts apart and fails I-12 on any other crank revert.
2. **The basket's `minCrankRaw`** is $1 at the *live* admission price (`ceil(1e36 / price)`), 0.99999e18 for a $1.00001 basket, not exactly 1 basket.
3. **IDENTITY epochs** carry an entry in `epochInfo(...).payees`, but `legOwed`/`claimCreatorLeg` refuse them (`WrongPayoutMode`): IDENTITY is paid only through IdentityClaims. Correct, just not visible from P1b's WALLET/SPLIT invariants.
4. **Launch gas +~2k** from the baskets merge's `basketCompositionHash` read (§5).
5. **Tooling:** solc 0.8.26 via-IR raised `Internal compiler error … Assembly exception for bytecode` when the invariant test contract gained one more external function; the pump action was folded into `swap` instead. Test-only; `src/` builds clean.

## 8. Questions

1. **AR-5 in the executor.** A blocklisted escrow (by its quote's issuer) makes every crank of that launch revert (an executed crank's draw, not a skip). Keep as AR-5 (the keeper treats a reverting launch as stuck and stops trying), or should the executor catch a failed `drawBudget` and emit a skip (a P4-owned change; executor margin 4,102 bytes)?
2. **Base SHA.** `origin/portal9/main` was `f6e56e65` at fetch (96b6a997 + #127/#129/#132). The branch starts there; the p3 merge was a no-op. Keep?
3. **Shared file names.** Two pairs of runs created the same paths (`test/integration/IntegrationBase.sol` + its fork test; `test/p2b/P2bBase.sol` + `P2bMocks.sol`). Each file now holds both contracts, one renamed in-file. Split them into their own files (e.g. `LaneIntegrationBase.sol`, `P2bBasketsBase.sol`) in a later run, now that renames are the question?
4. **README history table** lists v2.8–v2.11 only; v2.12–v2.17 are in the folder without history rows (on every branch before this run). Add them?
5. **REQUIREMENTS columns left as instructed (notes only):** R-EX-0's status stays OPEN (the legend's "most restrictive part", its lock leg on R-LV-1); "Open parts" still lists §0 #12 on R-HOOK-8, R-EX-0 and R-EX-2, and LV-q6 on R-EX-5 (now DECIDED). Clear §0 #12 from those cells, and should R-EX-5's LV-q6 stay?
6. **I-15 / I-12 parts no handler reaches** (§6). Are the P1c / P4 branch tests enough for those parts at P5, or do you want dedicated system-level fuzz tests?

## 9. Not done / not pushable

- Nothing pushed (run rule). Commits are local on `portal9/p5-full-line`: `3a95c4e6`, `0561ec9d`, `f7c8fd01`, `1ad9b812`, `d0112b5b`, `a04ca520`, `07052803`, and this report.
- Mutation testing (P5 scope) was not part of R14.
