# Mutation coverage so far (R15a; updated R15b, R16a)

**R16a update (2026-10-03).** Five more lists on the full line (§7): the LaneExecutor, Basket + BasketFactory, Zap,
QuoteRegistry pricing and basket composition, Portal + LaunchMath. First pass 101 generated, 90 killed, 11 survived,
0 equivalent; all 11 closed by tests. `mutation/SUMMARY.md` is the full `make mutate` run over all eleven lists.

**R15b update (2026-10-03).** The tooling is committed (`tools/mutate/`, `make mutate`, lists under
`tools/mutate/mutants/`) and the §0.11 Q7 targets were run on `portal9/p5-fixes`: FeeRouter (16 mutants, including the
80/20 split), `ArgusV6RewardAccounting` (17), the escrow's accounting (20), the fee math (19: FeeMath, SwapCases and the
hook's `_book` / `_surcharge` / `_legPips` / `_snipeTaxBps`), the TakeoverDesk (16), plus 3 on the token's exclusions
(the ESCROW-03 fix). First pass: 91 generated, 75 killed, **14 survived**, 2 equivalent, 0 stillborn. Every survivor
was closed: 11 by a new test, 3 by a written equivalence argument (§6). **Final run (same lists, the new tests): 91
generated, 86 killed, 0 survived, 5 equivalent, 0 stillborn.** The final per-mutant results are in
[`mutation/SUMMARY.md`](mutation/SUMMARY.md), written by the runner. §1–§5 below are R15a's, kept as written except
where marked.

Source: the mutation section of every phase report on every branch (`docs/portal9/PORTAL9_*.md` on `origin/portal9/main`
f6e56e65, `portal9/p4c-bucket-split` f69791a2, `portal9/p2b-baskets` f9b47bd8, `portal9/deploy-config` d712c4b5). The
numbers are **as the reports state them**. None was re-run in R15a, because no runner or mutant list is committed
(see §1).

Spec §9.2: "**Mutation testing** on the fee math, escrow accounting, router and desk." §12 puts the full pass in **P5**.

## 1. Method and reproducibility

- **Tool: manual, every phase.** The file is backed up to `$TMPDIR/<run>-mut/`, one exact single-occurrence text
  replacement is applied, the phase's `forge test --match-path …` runs, and the file is restored with a `cmp` check.
  Runners were throwaway Python scripts (`$TMPDIR/r8-mut/run.py`, `$TMPDIR/r12-mut/run.py`, …).
- **No gambit, no vertigo**, and no mutation target in `contracts-portal9/Makefile`, on any of the five refs. The only
  mutation tooling in the repo is under `contracts-ark/` (another project).
- **No runner, mutant list or log is committed.** No result below can be reproduced from the repo.
- No report records an equivalent mutant. Every mutant is killed in its final state. **9 survived a first pass** (P4A 5,
  one of them a runner bug; P4B 3; P4C 1; P4 integration 2; Baskets 1). Each real survivor was closed by a new test.
- The invariants ran at reduced depth during mutation (P3: 64 runs per desk mutant, 32 per IdentityClaims mutant).

## 2. Results per phase

| Report (branch) | Contract(s) | Mutants | Killed | First-pass survivors |
|---|---|---|---|---|
| P1A (all) | QuoteRegistry | 1 (R-QR-3 guard order) | 1 | — |
| P1B, P1B_FIXES (all) | Escrow | 3 (refundBudget/`drawn`; receipts without `totalReclassifiedRaw`; `_pay` redeems in full), re-run once | 3 | — |
| P1C + §11 fixes (all) | TaxHook + FeeMath (one runner, no split per file) | 10 (H1–H10) | 10 | — |
| P1D1 (all) | Portal, TokenFactory, LaunchMath (no split per file) | 12 (D1–D12) | 12 | — |
| P1D2 part A (all) | Portal (A2–A13), TaxHook (A1: confirm maxAge) | 13 | 13 | — |
| P1D2 part B (all) | Portal / LaunchMath (B1–B13), `script/HookSaltMiner.sol` (B14–B16) | 16 | 16 | — (B2/B3 are killed only by a formula assertion) |
| P2A + §11 fixes (main) | CreatorRegistry | 9 (M1–M9) | 9 | — |
| P2B desk (main) | TakeoverDesk | 12 | 12 | — |
| P3 §2.1 (main) | CreatorRegistry (deployer argument) | 3 | 3 | — |
| P3 §2.3 (main) | TakeoverDesk | 25 (12 re-run + 13 new) | 25 | — |
| P3 §6 (main) | IdentityClaims | 27 (I1–I27) | 27 | — (I27 applied by hand) |
| P3_FIXES (main) | CreatorRegistry (`bind` migrated-key check) | 5 | 5 | — |
| P4A (p4c) | LaneExecutor | 18 | 18 | 5 (M1 runner bug; M4, M11, M17, M18 test gaps, closed) |
| P4B part A (p4c) | LaneExecutor | 13 | 13 | 3 (A7–A9; two pairing tests added) |
| P4C (p4c) | LaneExecutor | 15 | 15 | 1 (B14; `groupAtFloorCounts` added) |
| P4 integration (p4c) | LaneExecutor (lines touched) | 7 | 7 | 2 (M1, M2; `test_e2e_escrowViewsAuthenticated` added) |
| BASKETS (p2b) | Basket 6, BasketFactory 2, QuoteRegistry 8, FeeRouter 3 (basket unwrap), Zap 6, Portal 1. The split per file is inferred from the mutant descriptions | 26 | 26 | 1 (M22, Zap kept leftover pay token; assertion added) |
| P0, P1A_FIXES, P23_INTEGRATION, DEPLOY_CONFIG | — | 0 | — | no mutation section |

## 3. Per contract

LOC is raw `wc -l` / SLOC (no blanks, comments or NatSpec). Runtime size is via-IR, measured in R15a. The sizes are in
`AUDIT_PACKAGE_DRAFT.md`.

| Contract | Branch | SLOC | Distinct mutants (final: all killed) | Assessment |
|---|---|---|---|---|
| ArgusV6LaneExecutor | p4c | 515 | 53 | Good |
| ArgusV6Portal | main / p4c / p2b | 590 | ~38 (no split per file for P1D1 and P1D2-B) | Good |
| ArgusV6IdentityClaims | main | 300 | 27 | Good |
| ArgusV6TakeoverDesk | main | 242 | 25 | Good |
| ArgusV6CreatorRegistry | main | 348 | 17 | Fair |
| ArgusV6TaxHook | all | 433 | ~11 (H-series share + A1) | Thin for the fee machine |
| ArgusV6QuoteRegistry | main / p4c: 1; p2b: +8 | 329 / 443 | 9 | **Thin**: price-pool admission, band, gas cap and the shared bond price (R-QR-7) are not mutated outside p2b's basket paths |
| ArgusV6Basket / BasketFactory / Zap | p2b | 94 / 63 / 210 | 6 / 2 / 6 | Fair |
| ArgusV6LaunchMath | all | 151 | share of D1–D12 and B1–B13 (not stated) | Unknown split |
| ArgusV6Escrow | all | 436 | **3** | **Gap** (§9.2 "escrow accounting") |
| ArgusV6FeeRouter | main / p4c: **0**; p2b: 3 (basket unwrap only) | 98 / 124 | 3 | **Gap** (§9.2 "router"): the 80/20 split has never been mutated |
| ArgusV6FeeMath (internal) | all | 36 | share of H1–H10 (likely 1) | **Gap** (§9.2 "fee math") |
| ArgusV6TokenFactory | all | 30 | ~1 (inferred) | Thin |
| script/HookSaltMiner.sol | all | — | 3 | Good for its size |
| **ArgusV6Token** | all | 194 | **0** | **Gap**: transfer hook, exclusions and `markPool` |
| **ArgusV6RewardAccounting** (internal, Token) | all | 96 | **0** | **Gap** (§9.2 "escrow accounting": the dividend ledger the escrow's receipts depend on) |
| **ArgusV6SwapCases**, **ArgusV6SwapHandshake** (internal, TaxHook) | all | 74 / 60 | **0** | **Gap** (§9.2 "fee math": `prepare` / `complete` call FeeMath) |
| **ArgusV6Fees** (internal) | all | 10 | **0** | Gap (fee bounds and crank constants) |
| **ArgusV6Locker** | all | 113 | **0** | Gap (add-only, same position, R-LCK-1) |
| **ArgusV6LineControl** | all | 55 | **0** | Gap (pause, `treasuryBps` bounds) |
| **ArgusV6HookFactory**, **ArgusV6PartsFactory**, **ArgusV6FactoryBase** | all | 20 / 54 / 38 | **0** | Gap (CREATE2 fold-in, Portal-only; I-9) |
| **ArgusV6UniV3TwapReader**, **AeroLiteTwapReader**, **UniV4SpotReader**, **TwapReaderBase** | all | 20 / 20 / 43 / 61 | **0** | Gap (`minLiquidity`, window, slot0 shape) |
| **ArgusV6PriceMath**, **ArgusV6PriceVenueKinds** (internal) | all | 21 / 6 | **0** | Gap |
| ArgusV6SafeOwned | all | 14 | 0 | Low priority |

## 4. Against §9.2

| §9.2 item | What exists | Gap | What R15/R16 should mutate (minimum) |
|---|---|---|---|
| **Fee math** | FeeMath was mutated together with TaxHook (P1C, 10 mutants, no split per file; probably 1 on FeeMath) | `ArgusV6FeeMath` (`quoteFeeFromNet`, `_inBounds`, the `HookDeltaOverflow` paths), `ArgusV6SwapCases` (`prepare`, `complete`), `ArgusV6SwapHandshake`, `ArgusV6Fees` | Every rounding direction (`ceil` ↔ `floor`), every `+1`/`-1`, every bound comparison (`<` ↔ `<=`), the exact-in/exact-out branch swap, and the orientation sign in SwapCases. The `_surcharge` cap (`leg` ↔ `leg + 100`) is the HOOK-01 regression as a mutant |
| **Escrow accounting** | Escrow 3 mutants | Escrow claim and 6909 paths, `pushTreasury`, sweep, `markActive`, the lane budgets; **RewardAccounting 0** | Per lane: the budget increment and decrement, `drawn` updates, `rawLiability` terms, the reclassified clamp, `_satAdd` → plain add, the `consume` ordering, `setEligibleSupply` |
| **Router** | FeeRouter core 0 (p2b: 3 on basket unwrap) | The whole 80/20 core | `buybackBps` split rounding (`mulDiv` direction), the leg-ledger increment, `withdraw` decrement, `distribute`'s redeem of 6909, independent legs (remove the try/catch), the wallet setter auth |
| **Desk** | 25 killed | — | Covered. Re-run after the P5 merge |

**Beyond §9.2** (not required by the spec, but these are the contracts with the most value at stake and no mutation
yet): Token (exclusions, `markPool`), Locker (add-only), the price readers (`minLiquidity` / window guards feed the
bond latch), the factories (CREATE2 fold-in), LineControl (pause scope, I-13).

## 5. Recommendation for P5 (R15/R16)

1. **Commit the tool.** Pick one: gambit (solc-based; it needs `--solc_remappings` and `via_ir` passed through) or a
   committed Python runner equal to the one the phases used. Put it in `tools/mutate/` with a `make mutate CONTRACT=…`
   target and commit the mutant list and the result log for every run under `docs/portal9/audit/mutation/`. Without
   that, the audit package cannot show the results.
2. **Run on the merged full line** (P5a), not per branch. Many killers are integration tests, and the p2b / p4c
   contracts only meet on the full line.
3. **Order:** FeeRouter → RewardAccounting → Escrow → FeeMath/SwapCases → Token → Locker → readers → factories →
   LineControl. Then re-run the existing sets (Portal, TaxHook, CreatorRegistry, Desk, IdentityClaims, Executor,
   baskets) once on the merged line at full invariant depth.
4. **Equivalence:** record every surviving mutant with a written equivalence argument or a new test. Any mutant marked
   equivalent is listed in the audit package.
5. **Score to report:** killed / (generated − equivalent) per contract, plus the commit hash it ran on.

## 6. R15b: the §9.2 targets, run with the committed tool

Runner: `tools/mutate/mutate.py` (the phases' method, formalised). One exact single-occurrence text replacement per
mutant; the runner clones `contracts-portal9` into `$TMPDIR/argus-mutate/<run>/` and never edits the repo's `src/`;
each mutant runs its list's test set with `forge test --match-path`; the file is restored and checked byte-for-byte.
Invariant suites run at 32 runs / depth 100 inside mutation runs (the phases ran reduced depth too); the override is
printed in every log and in `SUMMARY.md`. A first-pass run took 31.6 min wall with 3 lists in parallel on this machine.

| Target (list) | Generated | Killed (first pass) | Survived (first pass) | Equivalent | Closed by |
|---|---|---|---|---|---|
| FeeRouter (`feerouter`) | 16 | 15 | 1 (R13) | 0 | `test_R_FR_2_redeemsOneWei` |
| RewardAccounting (`reward_accounting`) | 17 | 11 | 5 (A1, A6, A8, A13, A14) | 1 (A3) | `test_R_TOK_3_retiredCarryKeepsItsFraction`, `_carryAccumulatesAcrossAccruals` (A6, A8), `_retirementsAccumulate`, `_wholeSupplyEligible` |
| Escrow accounting (`escrow`) | 20 | 16 | 4 (E3, E4, E6, E20) | 0 | `test_R_ESC_1_sharesFloorOnIndivisibleReceipts` (E3, E4), `_claimCoverageCountsPoolForfeit`, `test_R_ESC_5_closedIdentityEpochFullyDrawn` |
| Fee math (`feemath`) | 19 | 15 | 3 (F2, F15, F19) | 1 (F6) | `test_R_HOOK_11_exactInGrossOfOneRefused` (F2); F15, F19 equivalent |
| TakeoverDesk (`takeoverdesk`) | 16 | 15 | 1 (D1) | 0 | D1 equivalent |
| Token exclusions (`token`) | 3 | 3 | 0 | 0 | T-SELF (the v2.19 fix removed) is killed by both ESCROW-03 tests |

**Equivalent mutants** (listed in the audit package):
- **A3** (`quoteAmount > room` → `>=`): at equality the overflow is 0 and every write is a no-op.
- **F6** (zero-gross check removed): a zero gross gives fee 0 and `fee >= gross` refuses it with the same error.
- **F15** (`elapsed >= SNIPE_WINDOW` → `>`): at 3 s the schedule is `9,900 >> 14 = 0`. Equivalent for these constants only.
- **F19** (no-check exact-in buy gross without the fee): `checkFill` is false only for the lane executor, always
  FULL-exempt, so the fee there is 0.
- **D1** (`openCount != 1` → `> 1`): `approve` already refused a lapsed application, so the one being approved is open.

**What the survivors said about the tests** (each now has a test): the dust guard `fee >= gross` was only exercised at
gross 0 (refused earlier); the treasury and lane shares were never asserted on a receipt total that does not divide
(E4 over-allocates by 1 wei: treasury 3 + lanes 5 > receipts 7); the coverage check's forfeit term was never needed by
a test; the sub-wei carry machinery (A1, A6, A8, A13) was invisible at 18-decimal balances, so the new tests use
3- and 7-wei eligible supplies; the 1-wei redeem path; a whole-supply-eligible ledger.

**Still not mutated** (outside §9.2's minimum; R15a §3): Locker, LineControl, the price readers, the factories, the rest
of the Token, QuoteRegistry beyond the baskets' paths. A full re-run of every existing set on the merged line (P5a / R16)
at full invariant depth is still to do (R15a §5 item 3).

## 7. R16a: the rest of the line, on the full line

Run on `portal9/p5-full-line` (after the p5-fixes merge), same runner and method as §6, invariants at 32 × 100. New
lists: `executor`, `basket`, `zap`, `quoteregistry`, `portal`. The zap and portal lists include fork suites (Arc,
pinned block, read-only, through Foundry's cache) and the full-line unit e2e.

| Target (list) | Generated | Killed (first pass) | Survived (first pass) | Equivalent | Closed by |
|---|---|---|---|---|---|
| LaneExecutor (`executor`) | 29 | 28 | 1 (X18) | 0 | `test_R_EX_2_subFloorBuyGroupCountsZero` |
| Basket 8 + BasketFactory 8 (`basket`) | 16 | 15 | 1 (BF3) | 0 | `test_R_BSK_2_shapeRefusals` now pins `MAX_CONSTITUENTS` = 3 |
| Zap (`zap`) | 13 | 9 | 4 (Z2, Z6, Z9, Z12) | 0 | `test_R_BSK_5_strangerCannotCallBackDuringALeg` (Z2), `test_R_BSK_5_legPoolMustTradeTheLegsPair` (Z12), `test_fork_R_BSK_5_zapSweepsStrayAndPaysTheRecipient` (Z6, Z9) |
| QuoteRegistry pricing + basket composition (`quoteregistry`) | 18 | 15 | 3 (Q1, Q3, Q13) | 0 | `test_R_QR_3_twoPoolsBand` band edge (Q1), `test_R_QR_3_twapPlusCurrentPricesAtTheTwapWhenPrimaryFails` (Q3), `test_R_BSK_2_minCrankRawRoundsUpAtAnIndivisiblePrice` (Q13) |
| Portal 12 + LaunchMath 13 (`portal`) | 25 | 23 | 2 (P16, P24) | 0 | `test_fullLine_R_POR_4_termsHashCoversTheBasketComposition` (P16), `test_R_LC_5_falseReturningTransferIsUnpaid` (P24) |
| **Total** | **101** | **90** | **11** | **0** | 8 new tests, 2 extended: **re-run: 11 / 11 killed** |

**What the survivors said about the tests:**
- **X18:** only a sub-floor LIQUIDITY group was tested; a sub-floor BUY group still taking a share of CAP went unseen.
- **BF3:** the shape test read the cap from the contract, so it could not see the cap change.
- **Q1:** the band was never tested at its edge, where "relative to the lower price" and "relative to the higher" differ.
- **Q3:** no test priced a pair where the current-price pool comes first (it can, once the TWAP primary is left out).
- **Q13:** every basket in the tests had a price dividing 1e36, so ceil and floor agreed.
- **Z2:** the callback was only called with no leg active. Now an outside address calls it from inside a whitelisted
  leg pool's swap, as a hostile constituent's transfer hook could.
- **Z12:** no leg pool on the wrong pair was ever used.
- **Z6:** no stray launch token ever sat at the Zap.
- **Z9:** every sell had the caller as its recipient.
- **P16:** the terms hash was checked from first principles only on TOKEN quotes, where the composition field is 0.
- **P24:** no fee token returned `false` without reverting.

**Covered now** (R15a §3's "still not mutated" list): QuoteRegistry beyond the baskets' paths (band, mean, median,
fallback, bond freshness, `setPricePools` clearing), LaunchMath separately from the Portal (digest, EIP-3009, Permit2,
anchor ticks). **Still not mutated:** Locker, LineControl, the price readers, the factories (other than BasketFactory),
the rest of the Token. The audit run is one full pass at 256 × 500 on the audit-tag commit (v2.20 R15b Q7).

## 8. The v4 quote add-on (round 8, 2026-11-06)

The add-on (`contracts-portal9-addon/`) has its own lists, `tools/mutate/mutants-addon/` (`make addon-mutate`), and its own
results, [`../addon/mutation/SUMMARY.md`](../addon/mutation/SUMMARY.md). Its 2026-11-01 run reported 216 mutants, 214
killed and 2 equivalent; the lists then held 228 (D12-D23 were added after it), and one of the two equivalents, D4, is
killable. Round 8 added a test that kills D4, 28 mutants for its contract fixes (C1, C2, C4) and re-pointed 8: **256
mutants. The 38 new, changed or re-decided ones were run: 38 killed.** The other 218 were not re-run in round 8. S10 stays
the one recorded equivalent. Details: `docs/portal9/audit/round8/FIXES_ADDON.md`.
