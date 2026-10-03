# Mutation coverage so far (R15a)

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
