# Basket constituent cap 3 → 4 / 5: measurement (2026-10-07)

**Ruling (M, 2026-10-07): `MAX_CONSTITUENTS` stays 3.** Recorded in spec v2.28 §0.20 and `docs/portal9/DECISIONS_REGISTER.md` (DR-C-51…DR-C-53). This report is the measurement behind it, copied from `outputs/argus/BASKET_CAP_5_MEASUREMENT_2026-10-07.md` with §5's sign-off sentence de-named and §8's local paths generalised (§8's 271-file count is the checksum list measured in the same session, `wc -l` of the SHA-256 list).

Question (M): can `ArgusV6BasketFactory.MAX_CONSTITUENTS` go from 3 to 5 before deploy? `setBasketFactory` is one-shot on the QuoteRegistry and FeeRouter, so this has to be decided before deploy.

Branch `codex/argus-portal9-integration` at `d2e7467e` (worktree argus-portal9-w3). This was measurement only. Every edit was made in scratchpad copies. Nothing under `contracts-portal9/src`, `script/` or `tools/` changed; checksums were verified at the end (see §8). Nothing was committed or pushed, and no mainnet transaction was sent. Fork: Arc mainnet (5042), pinned block 23,926,200, free public RPC `arc.drpc.org`, the existing Foundry fork cache. Compiler settings were unchanged: solc 0.8.26, optimizer 200, via-IR.

## 0. Verdict

**5: does not fit as-is. It fits only with contract changes plus a bond-refresh ruling, and its launch margins are thin. Not recommended.**
- `ArgusV6Basket` holds 4 slots (`MAX_SLOTS = 4`, immutables `_c0.._c3`), so 5 is a contract change, not just a constant.
- Worst-case launch (griefed, 5 × 3 pools): **14,773,036**, which is 226,964 (1.5%) under the 15M hard limit.
- Typical launch on the live Arc routes: **12,401,677**, which is 98,323 under the 12.5M typical hard limit and TARGET EXCEEDED. It stays under 12.5M only while `priceUsd(basket)` costs ≤ ~620k, so it depends on which routes the Safe sets.
- Bond refresh (griefed, default 150k cap): it needs a **767,500** stipend for one call. The hook gives 600,000, so a refresh-due swap at the site's limit does not refresh and completion takes **2 swaps**.

**4: fits with changes. The on-chain change is one constant, plus the same bond-refresh ruling.**
- The Basket already holds 4 slots.
- Worst-case launch: **14,425,197**, 574,803 under 15M.
- Typical launch on live routes: **12,309,297**, 190,703 under 12.5M (TARGET EXCEEDED).
- Bond refresh (griefed): it needs **622,500** against the 600,000 stipend, so it takes 2 swaps unless `BOND_READ_GAS` rises to ≥ ~640k. On live (ungriefed) routes, 4 and 5 both refresh in one swap.

**3 (today)** is the largest count whose griefed bond refresh completes in one call inside the hook's 600k stipend: it needs 480,000, a margin of 120,000.

The bond refresh is the binding constraint, not launch gas. If M accepts a 2-swap refresh under adversarial griefing (an extension of R12 Q4 / Q-BSK-4), 4 needs only the constant change. 5 needs the Basket change too, and leaves the worst-case launch 1.5% from its hard limit.

### Found along the way (affects today's cap of 3, not caused by 4/5)
- **F1. At `priceReadGasCap` = 120,000 (the Safe-settable minimum), a griefed read can make `bondPriceUsd` revert out of gas.** Every refresh already made in that call is lost, so "progress is kept" (Q-BSK-4) is false in those gas bands.
  - Cause: the `_read` guard reserves `cap*64/63 + 10,000` for the reader call, but nothing for the `SSTORE` and event `_refreshBond` does after a read. A griefed read uses nearly all of a 120k cap, so the remainder is too small to write.
  - Measured revert bands: up to 315,000 at N=3, up to 457,500 at N=4 and up to 602,500 at N=5. At N=5 the hook's own 600,000 stipend sits inside a band: 2 consecutive refresh-due swaps made zero progress, and the level refreshed on the 4th.
  - No reverts at the 150k default or at 500k.
  - I-16 holds: the swap never reverts.
  - Fix: reserve the write in the guard (raise the overhead by ~25k, or re-check gas before the `SSTORE` and return `ok = false`). That is a QuoteRegistry change.
- **F2. Under griefing, a "typical" basket launch already exceeds the 12.5M typical hard limit at today's cap.** It does so even at N=2: 12,577,680 at N=2 and 12,924,710 at N=3 (SPLIT(10) permit, 3 griefed pools per constituent). The worst case stays under 15M (N=3: 14,071,594).
  - The spec does not say whether a griefed price route is "typical" or "worst". This report treats griefing as worst case (≤ 15M) and live routes as typical (≤ 12.5M).
- **F3. The original P2b cap measurement was not a worst case.** It used each constituent's live route (1–2 pools) and modelled griefing instead of measuring it. This run measures it: 3 UniV3 TWAP pools per constituent (the registry's maximum), each history fully written to 65,535 initialised observations, so `observe(600)` runs a 15-step binary search with two cold observation loads per step.
  - Per griefed constituent: `priceUsd` costs 374,562 (3 reads).
  - Per griefed constituent: the bond path needs ~143,500 of stipend (1 read plus the write).

## 1. Method

- **Harness A** (new, scratch-only: `test/scratch/BasketCapWorstFork.t.sol` in the scratch copy). It is the full-line Arc fork harness (`FullLineFlow`: every contract real except the lock vault), with `forge-config: isolate = true`, so every top-level call is its own cold transaction, as in IA-M2's isolated column.
  - Constituents, in order: EURC, WETH, cirBTC, XAUM, GBPA. ARGUS could not be used: this line's registry is not built with ARGUS as its fee-on-transfer exception.
  - **Griefed mode:** each constituent's route is 3 UniV3 TWAP pools vs USDC (fee 500 / 3,000 / 10,000). Missing pools are created through Arc's real v3 factory at the live tick. Each pool gets cardinality = cardinalityNext = 65,535 and index 65,534. Every observation slot that `observe([600, 0])` loads is written initialised, with timestamps 1 s apart and the offset chosen to maximise search depth (15 steps).
    - The history is re-written relative to `now` before the swap measurement, so the search depth is not lost to the 610 s warp.
    - The UniV3 reader is the most expensive griefed reader (P1a: 92,116 vs Aero Lite 88,438).
  - **Live mode:** the same constituents on their real Arc routes (EURC Aero Lite + v4 spot; WETH Aero Lite; cirBTC v3 + Aero Lite; XAUM v3; GBPA Aero Lite), not griefed.
  - Baskets hold $1 of each constituent and are created through the real BasketFactory. Launches use the IA-M2 shapes: six typical launches, plus the §9.2 worst case (64/16 name/symbol, 25 snipes, SPLIT(10), opening buy, 50 USDC fee) through both entry points.
  - Swap: a WALLET launch, then 1,201 blocks so the far refresh is due and every constituent price is stale. Measured: (a) the swap with ample gas, (b) the same with no refresh due, (c) the least call gas at which the refresh-due swap succeeds (the `eth_estimateGas` stand-in), (d) the swap at the site's limit, (e) consecutive site-limit swaps until the level refreshes.
  - Site limit, from `ark-web/lib/portal9Trade.ts:398-409` on `codex/argus-portal9-site`: `estimate × 12/10 + PORTAL9_BOND_READ_HEADROOM` (660,000 = `BOND_READ_GAS` + `BOND_READ_RESERVE`). I modelled the intrinsic gas as 25,000. The real site routes through the Universal Router, so its estimate is larger and its limit proportionally larger. My figure is therefore slightly conservative.
  - Stipend probe: `bondPriceUsd(basket, 1199)` called directly at every stipend from 300,000 to 1,400,000 in 2,500 steps.
- **Harness B:** the original `test_fork_BSK_3_constituentCapGasTable` (test/p2b/fork), extended in scratch to n = 2..5 (GBPA admitted with its Aero Lite route and its leg pool whitelisted in the Zap). This method uses live routes and cooled accounts, not griefing. **It reproduces the P2b report's "worst refresh adds" within 1 gas: 137,358 / 197,492 / 257,600 (P2b: 137,358 / 197,493 / 257,600).** Absolute swap gas is ~100k lower than the report's because the hook has changed since P2b; the deltas are unchanged.
- **Builds:**
  - *build 4*: factory `MAX_CONSTITUENTS = 4`; Basket unchanged.
  - *build 5*: factory = 5; Basket `MAX_SLOTS = 5`, plus `_c4`/`_u4` and a `_part` branch.
  - The 5-slot Basket costs a little even for 3- and 4-constituent baskets: worst launch +4,280 / +4,401, cold mint +2,389 / +2,413. Runtime size is 4,462 bytes vs 4,383 (+79).
  - Tests were compiled sparsely (`--match-path`), because the full project compile was OOM-killed (§7).

## 2. Table: 3 vs 4 vs 5 against the limits

N = number of non-USD constituents (all priced). Gas is the call's execution gas.

| Metric | Limit | 3 | 4 | 5 |
|---|---|---|---|---|
| **Launch, worst case, griefed** (max of launch / permit) | ≤ 15,000,000 | 14,071,594 (928,406 margin) | 14,425,197 (574,803) | **14,773,036 (226,964)** |
| Launch, worst case, live routes | ≤ 15,000,000 | 13,416,793 | 13,460,599 | 13,552,952 |
| **Launch, typical max, live routes** (SPLIT(10) permit) | ≤ 12,500,000 hard / 12,000,000 target | 12,265,628 (234,372; TARGET EXCEEDED) | 12,309,297 (190,703; TE) | **12,401,677 (98,323; TE)** |
| Launch, typical max, griefed (F2) | ≤ 12,500,000 | 12,924,710 **over** | 13,273,898 **over** | 13,621,763 **over** |
| `priceUsd(basket)` (Portal path), griefed | (in launch) | 1,052,679 | 1,397,903 | 1,742,910 |
| `priceUsd(basket)`, live routes | (in launch) | 396,192 | 435,804 | 525,316 |
| `priceSourceHash(basket)` (in launch) | — | 45,319 | 50,049 | 57,158 |
| **Bond refresh: stipend needed for one call**, griefed, cap 150k | hook gives 600,000 | 480,000 (fits, 120,000 margin) | **622,500 (does not fit)** | **767,500 (does not fit)** |
| Same, cap 120k | 600,000 | 450,000 (revert band ≤ 315,000, F1) | 592,500 (revert band ≤ 457,500) | 735,000 (**600,000 is in a revert band**) |
| Same, cap 500k | 600,000 | 835,000 | 977,500 | 1,122,500 |
| Same, live routes, cap 150k | 600,000 | — | — | 447,500 (fits) |
| **Swap at the site limit refreshes?** griefed, cap 150k (site limit ≈ 1,009,830) | must refresh (I-16 / R-MCAP-7 intent) | yes, 1 swap | **no; 2 swaps** | **no; 2 swaps** |
| Same, cap 120k | | 1 swap | 1 swap | **4 swaps** (2 with zero progress, F1) |
| Same, cap 500k (1 constituent per call) | | 3 swaps | 4 swaps | **7 swaps** (2 stalled on the 5th; not root-caused) |
| Same, live routes, cap 150k | | 1 swap | 1 swap | 1 swap |
| Refresh-due swap, ample gas, griefed / no refresh due | — | 686,645 / 236,961 | 697,293 (did not refresh) / 236,971 | 697,267 (did not refresh) / 236,946 |
| Least call gas at which the swap refreshes, griefed | < site limit | 702,526 | never (stipend-bound) | never (stipend-bound) |
| Least call gas at which the swap refreshes, live | < site limit | 528,760 | 598,175 | 664,868 |
| Worst refresh adds (P2b method, live) | P2b rule ≤ 400,000 | 197,492 | 257,600 | 318,205 |
| `hook.refreshBond()` alone, griefed, all stale | refreshes? | 511,969, yes | 522,822, **no** | 522,845, **no** |
| `registry.refreshBondPrice(basket)`, griefed (no stipend) | — | 482,735 | 625,978 | 769,168 |
| Per price read: griefed read vs cap | ≤ cap (default 150,000; Safe 120,000–500,000) | fits at 120,000 | fits at 120,000 | fits at 120,000 |
| `BasketFactory.create` (Safe tx), live / griefed | — | 1,849,989 / 2,509,560 | 1,950,966 / 2,916,160 | 2,112,543 / 3,333,242 |
| Mint 10 / redeem 5 (cold, harness A) | — | 254,770 / 221,891 | 295,140 / 262,270 | 341,364 / 309,911 |
| Mint 10 / redeem 5 (P2b method) | — | 157,431 / 90,534 | 190,808 / 115,103 | 222,003 / 140,898 |
| Router unwrap `distribute(basket)` | keeper `KEEPER_MAX_GAS` (example 3,000,000) | 369,006 | 475,775 | 590,634 |
| Zap buy (USDC in, one leg per constituent) | site gas ceiling (min(block/2, MAX_LAUNCH_GAS)) | 943,140 | 1,081,335 | 1,382,862 |
| Zap sell (to USDC) | same | 438,660 | 515,573 | 627,844 |
| `ArgusV6Basket` runtime size | < 24,000 bytes | 4,383 | 4,383 | 4,462 |

The 2-constituent figures were also measured: worst griefed 13,724,559; live typical 12,082,318; refresh stipend needed 335,000.

Per added constituent (griefed): launch +~347k, `priceUsd` +~345k, bond stipend +~143.5k.

## 3. Notes on the limits

- **Launch, 15M:** 5 fits with 226,964 to spare. Each constituent adds ~347k. A 6th would not fit, and neither would any extra per-launch work later.
- **Launch, 12.5M typical:** at N=5 it holds only while the Safe's routes keep `priceUsd(basket)` ≤ ~620k. That bound is the measured 12,401,677 minus 525,316, giving ~11.88M base before the read, against the 12.5M limit.
  - Live routes at N=5 cost 525,316.
  - Three ungriefed TWAP pools per constituent would cost roughly 5 × ~225k ≈ 1.1M, about 13.0M in total: over the limit. So at 5, "typical ≤ 12.5M" constrains route choice: at most ~1–2 pools per constituent.
- **Bond refresh vs the 600k stipend (`ArgusV6TaxHook.BOND_READ_GAS`, src/ArgusV6TaxHook.sol:96) and the site's 660k headroom:**
  - The stipend, not the site limit, is what binds: at N ≥ 4 griefed, even an unlimited-gas swap does not refresh in one call.
  - The site limit (~1.01M) is ample: every swap at that limit succeeds (I-16) and makes progress, except in the F1 bands.
  - For one-swap completion at griefed N=4 / N=5, `BOND_READ_GAS` must be ≥ ~640k / ~790k (measured need plus ~20k margin). The site's `PORTAL9_BOND_READ_HEADROOM` then has to follow (BOND_READ_GAS + 60k: ~700k / ~850k).
  - Raising `BOND_READ_GAS` changes the hook's bytecode (every hook's init code hash and the salt mining inputs), so it is a TaxHook re-audit item.
- **Price-read gas cap:**
  - Portal path: a griefed read's cost does not depend on the cap and fits under 120k. The guard needs `cap*64/63 + 10k` free per read, which a launch always has. Launch gas was identical at caps of 120k, 150k and 500k.
  - Bond path at 500k: only one constituent fits per 600k call (already true at 3: 3 swaps), so at N=5 it takes ≥ 5 swaps.
  - Bond path at 120k: see F1.

## 4. Changes needed

### For 4
Contracts:
- `src/factories/ArgusV6BasketFactory.sol:26`: `MAX_CONSTITUENTS = 4`. The NatSpec at `:24` and `src/interfaces/IArgusV6Baskets.sol:9-10` cite the P2b measurement; update both.
- Bond refresh, one of:
  - (a) M rules that a 2-swap refresh under griefing is acceptable (extend R12 Q4 / Q-BSK-4); or
  - (b) `src/ArgusV6TaxHook.sol:96` `BOND_READ_GAS` → ≥ ~640,000 (and the comment at `:94-95`).

Recommended regardless of the cap (F1): reserve the post-read write in `src/ArgusV6QuoteRegistry.sol:537-541` (the `_read` guard), or check `gasleft()` before the `SSTORE` in `_refreshBond` (`:500-508`).

Deploy tooling:
- `script/Portal9SafeBundle.s.sol:276`: `new SafeTx[](nb * 4)` assumes ≤ 3 approves + 1 create per basket. A 4-constituent basket overflows `_push` (`:84-90`, index out of bounds). Size it as `nb * (MAX_CONSTITUENTS + 1)`, or sum the lengths.
- Every other script and tool loop is length-driven: CheckPortal9 `:389-410`, Portal9DeployBase `:356-365`, CanaryPortal9 `:228-232`, tools/deploy-config, portal9-eventscan, portal9-rehearsal.

Tests:
- `test/p2b/ArgusV6Baskets.t.sol:270`: `assertEq(max, 3, ...)` becomes 4.
- `test/p2b/fork/ArgusV6P2bFork.t.sol:776-777` (table bounds), and `:845` (`assertLe(worst - noRefresh, 400_000)`) now runs at 4 and passes (257,600).
- Add a griefed-route fork test, i.e. harness A made permanent: priceUsd, launches, bond stipend, and swaps to refresh. Today's suite never measures griefing on a basket.
- Add an F1 test: `bondPriceUsd` must never revert under any stipend.
- If (b): `test/p1c/ArgusV6TaxHookBond.t.sol:447-454` bounds.

Mutants:
- `tools/mutate/mutants/basket.json:81-86` (BF3, `3 -> 4`) becomes meaningless; rewrite it as `4 -> 5`.
- MUTATION_COVERAGE.md:163, audit/mutation/SUMMARY.md:40 and PORTAL9_R16A_REPORT.md:165 record "pins 3".

Site (`codex/argus-portal9-site`):
- `ark-web/lib/portal9Zap.ts` (`loadPortal9Basket`, `:89-111`) has no upper bound and is length-driven, so no change is needed. Only the test fixtures are 2-constituent (`portal9Zap.test.ts:66, :172`).
- If (b): `lib/portal9Trade.ts:389-394` `PORTAL9_BOND_READ_HEADROOM` changes, plus its pins in `portal9Zap.test.ts:228` and `portal9Trade.test.ts:352`.
- E2E: the 660k headroom e2e (`ark-web/lib/fork/portal9ForkE2e.test.ts:361-404` on the site-e2e branch) runs on an EURC launch, not a basket. Add a multi-constituent basket case.

Keeper (gk15 / gk16):
- `keeper/scripts/rehearse-p9.ts:94-98` throws on any basket that is not exactly 2 constituents. That is the rehearsal only; widen it.
- `planner.ts:185-201` and `monitor-runner.ts:41-46` are length-driven.
- The keeper never calls `refreshBond` / `refreshBondPrice`, so no gas change. Router unwrap at 5 (590,634) fits `KEEPER_MAX_GAS`.

DefiLlama: the TVL adapter (`ark-web/integrations/defillama/upstream/DefiLlama-Adapters/projects/arguspad/index.js:144-183`) and the fees adapter (`dimension-adapters/fees/arguspad/index.ts:345-350`, `portal9Fees.ts:140-144, 251-271`) are length-driven, so no change. The comment at `index.js:71` lists today's baskets.

Spec and docs (v2.27):
- `:66` (§0 item 14, "default 3"); `:206` (§0.8 cap row: 3, 4 = 258k live / ~420k griefed, now measured as a 622,500 stipend); `:2429-2435` (R-BSK-1 gas note); `:2485-2486` (BSK-2 / BSK-3); `:201` (R12 Q4 partial refresh, if (a)).
- REQUIREMENTS.md:152; DECISIONS_REGISTER.md:546 and DR-S-19 (`:1013`, `:1118`, if (b)); audit/IA2_FINDINGS.md:325; PORTAL9_BASKETS_REPORT.md §5 (the cap table and the 400k rule, which should become the stipend rule: the griefed one-call need ≤ `BOND_READ_GAS` with margin).

### For 5: everything for 4, plus
- `src/ArgusV6Basket.sol`: `MAX_SLOTS = 5` (`:27`), immutables `_c4` / `_u4` (`:34-41`), constructor `:56-63`, `_part` `:122-127`, and the NatSpec at `:20-23`. This is the exact scratch diff used here.
- Mutants: K7 (`basket.json:53-58`) plus a new slot-4 mutant.
- Bond: option (a), or (b) with `BOND_READ_GAS` ≥ ~790,000 and the site headroom at ~850,000.
- Launch: no headroom left for later per-launch work (226,964 under 15M). §9.2 should record the griefed 5-constituent worst case as the new worst case: it is above today's recorded worst, 13,162,923.

## 5. Re-audit scope (estimate)

| Change | Contract | Scope |
|---|---|---|
| Cap constant 3 → 4 | BasketFactory | Trivial; the R-BSK-2 shape checks are already length-driven |
| 5th slot | Basket | Small but real: immutable layout, `_part` branch, I-14 backing invariant, mint/redeem rounding at 5. Re-run `ArgusV6BasketInvariant.t.sol` with a 5-constituent fixture |
| `BOND_READ_GAS` (option b) | TaxHook | Hook bytecode changes: I-16 review (the swap still finishes with `BOND_READ_RESERVE`), new init code hash, salt mining and deploy-config pins, worst-swap gas re-measured. Site headroom changes in step |
| F1 guard fix | QuoteRegistry | One function; the R-QR-3 guard proof (`test_R_QR_3_guardExactAtCapBoundary`) and all bond-path tests re-run; Portal path unchanged |
| Safe bundle sizing | script | Tooling review (the §10 deploy rehearsal re-run) |
| Spec | §0.8, R-BSK-1/2/3, BSK-2/3, §9.2 worst case, R12 Q4 / Q-BSK-4 | Decision-register entries |

At 4 with option (a), only BasketFactory's constant changes on-chain. Any of the others moves addresses and needs sign-off on the audited set (a delta to the audited commit).

## 6. Existing suites against the 5-slot build

- **Run** (sparse compile, fork, against the 5-slot build): harness A (all 7 tests, griefed and live, N = 3..5: pass); `test/p2b/fork/ArgusV6P2bFork.t.sol::test_fork_BSK_3_constituentCapGasTable` extended to 5 (pass, after the scratch-side GBPA route and leg whitelist).
- **Not run: the full non-fork suite and the remaining fork basket suites** (`test/p2b/*`, `test/fullline/*`, `test/p2b/fork/*` besides the table, `test/fullline/fork/*`). They need a full project compile, which died twice (§7). From reading the code, these would break at 5:
  - `test/p2b/ArgusV6Baskets.t.sol:270` (`assertEq(max, 3)`) fails at 4 and at 5. Certain: the assertion is literal.
  - Mutants BF3 and K7 no longer match their intent.
  - `Portal9SafeBundle` with any basket over 3 constituents (no deploy config has one today: `docs/portal9/deploy/portal9-deploy-config.json:825-851` has 2 × 2).
  - Fixtures that use 2- or 3-constituent baskets are unaffected by the cap.

## 7. Build limits on this machine

- A full `forge build` of the scratch copy was SIGKILLed twice:
  - Default jobs: 322 files, killed after 11.6 min.
  - `-j 1`: the 116 test and script files left uncached, killed after 13.0 min; max RSS 6.42 GB.
- Every `src/` contract had already compiled. Forge runs the batch as one via-IR solc job and logs nothing per contract, so the file being compiled at the kill cannot be named. The largest files in the batch: test/ia/IA3DeployChecks.t.sol (72,749 B), test/fullline/ArgusV6FullLineInvariant.t.sol (69,932 B), test/p1a/ArgusV6QuoteRegistry.t.sol (69,429 B).
- Machine: 16 GB, about 15 GB in use by other processes during the run; 5.5 GB unused after the kill.
- Per M's instruction there was no third attempt. Sparse compiles (`--match-path`) worked every time (~30–35 s).

## 8. Integrity

- Scratch copies: a local scratchpad, one copy per build (build 4 and build 5). `lib/` is symlinked read-only to the worktree; the worktree itself was never written.
- SHA-256 of every file under `contracts-portal9/{src,script,test}` and `tools/` was recorded before the run and compared after: identical (271 files).
- `git status` on the worktree is clean.
- Logs (`run_*.log`) are in the local scratchpad, not committed.
- The harness source is not committed anywhere. Making it permanent is one of the test changes listed in §4.
