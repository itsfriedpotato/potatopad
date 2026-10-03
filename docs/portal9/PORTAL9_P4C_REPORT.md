# Portal 9: Phase 4 part 3 report (one bucket level per group, the re-run, via-IR proofing)

- **Date:** 2026-10-02/03
- **Run:** R10b (W3) of the build plan: the F-1 fix (v2.14 Q-B2), the attack suite and the Portal 8 replay re-run under it, and via-IR proofing of the tests.
- **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.14_2026-10-02.md` (v2.14, 178,589 bytes, SHA-256 `19359733…d24d34b8d`).
  - Copied unchanged from `~/Desktop/Agent Mac/outputs/` (`cmp` identical). v2.8–v2.13 are kept.
  - `docs/portal9/README.md` lines 3 and 6 and `REQUIREMENTS.md` line 3 replaced with the run's exact text (§9).
- **Branch** (worktree `argus-portal9-w3`, nothing pushed): `portal9/p4c-bucket-split`, created from `portal9/p4b-attack-suite` at `86e27b1d`.

| Commit | Title |
|---|---|
| `08a8e434` | Portal 9 docs: spec v2.14 |
| `28af712f` | Portal 9 P4c: one bucket level per group (spec v2.14) |
| `867f5dc8` | Portal 9 P4c: suite and replay under per-group levels |
| `84a5b073` | Portal 9 P4 tests: via-IR-proof |
| (this one) | Portal 9 P4c: report, README row, REQUIREMENTS notes (R10b) |

- **Hard rules kept:**
  - no deploys, no broadcasts, no keys. RPC use was read-only fork state at the pinned block 23,926,200, through Foundry's fork cache; the replay made **no** RPC call (R10's log cache, `$TMPDIR/r10/p8logs/`);
  - nothing deleted; no rebase, squash, amend, reset or push;
  - `foundry.toml` is unchanged in the repo (`cmp` against `HEAD`). via-IR ran only in a scratch copy, `$TMPDIR/r10b/ir/`, with `lib/` symlinked;
  - the only `src` edits are to the lane executor and its interface. No crank constant changed;
  - `contracts-ark/`, `portal8-baseline/` and the other two worktrees were not touched;
  - throwaway work (traces, rule variants, mutants, the via-IR copy) lives under `$TMPDIR/r10b/`.

## 1. Summary

- **`make ci` is green at every commit:** 262 → 270 tests, `forge build -D warnings`, the size gate and `check-reqs` (59 / 107 on-chain MUSTs, unchanged). **Under via-IR, all 270 pass too** (scratch copy).
- **F-1 is fixed as v2.14 writes it (§2).** Each group has its own bucket level: `cap_g = CAP × share_g` from the call's start budgets, refill at `cap_g / BUCKET_WINDOW`, cut never raised, allowance = own level, `fairQ` for `cap_g`. Slot 2 is exactly v2.14's layout.
  - Executor **20,559 / 21,841 bytes** (legacy; +887), 3,441 under the gate. **19,925 / 21,182 under via-IR.**
  - **15 mutants, all killed.**
  - I-12 is fuzzed over random budgets, share shifts and crank orders.
- **Acceptance (§0.6 Q-B2), measured on the Arc fork:**

| Line | Result |
|---|---|
| Both groups execute at 1/1, 2/2, 10/10, 1/10, under the keeper and under forced `crankBuy`-first, every room regime | **Pass.** LIQUIDITY 10 / 10 / 32–36 / 19–20 executions in 6,000 blocks, in all 24 runs (R10: 10 / 0 / 0–8 / 0). Asserted in the suite |
| No attack's first-profit block earlier than P4B §3.2 | **Fail in 6 of 12 cells** (16 of 64 rows), by 20–310 blocks. Every first profit is still ≥ 1,270 blocks, except gate-off JIT at 1%/10%: 70, unchanged. Cause: LIQUIDITY now runs, so total spend reaches the CAP rate R10's starvation held it under (§4.1) |
| The one-block ratchet still loses everywhere | **Pass.** 384 / 384 runs lose; the best is −61 ppm (1%/1%) |
| The 1-tick griefer test passes as written | **Fail at 10/10:** 65 executed cranks baseline, 59 griefed. Passes at 1/1, 2/2, 1/10. No in-rule fix exists. The test is marked expected-fail with these numbers, and the options are in §3 |
| Replay skip ceiling (Q-B3) | All skips **8.1% / 9.6%** (≤ 12%: pass). DUST + RATE + BUCKET **0.3% / 0.1%** (≤ 1%: pass). **Launches the bucket slows: 3 of 58 (5.2%) / 11 of 87 (12.6%): fail** (R10: 1 / 4). Most of the new waits are under 1.2 min (§4.3) |

- **R10b does not pass the v2.14 acceptance as a whole.** By §0 item 12, the constants stay PROVISIONAL until M rules on Q-C1–Q-C3 (§10).
- **Deviations: none.** One conservative reading (a zero `bucketQ` skips BUCKET) is in Q-C4.

## 2. The F-1 fix (commit `28af712f`)

### 2.1 What was built (R-EX-2 v2.14, re-derived from the spec text; the R10 prototype was the starting point)

| Rule (§6.14 v2.14 / §0.6 Q-B2) | Built |
|---|---|
| `cap_g = CAP × share_g`, start-of-call budget shares (Q-B1) | `_groupCaps(cap, budgetBuy, budgetLiq, minCrankRaw)`, called once per call (`Ctx.started`), so in `crank(token)` both groups use the same `cap_g`. Each `cap_g` is rounded down on its own, so Σ cap_g ≤ CAP (Q-C5) |
| A group under `minCrankRaw` counts 0, so the other gets all of CAP | Both budgets are zeroed when under the floor. "Under" is strict, as for DUST: a budget **at** the floor counts (test + mutant B14) |
| Each level refills at `cap_g / BUCKET_WINDOW` per block, never above `cap_g` | `_levelsNow(b, capBuy, capLiq)`: `min(cap_g, level + cap_g·Δb / 1,200)`, rounded down; full at `cap_g` when never cranked |
| A level above a new, smaller `cap_g` is cut to it, never raised | The `min` above, on every read. An executed crank writes **both** levels (they share `bucketBlock`): its own after the charge, the other refilled to this block and cut. A skip writes nothing (Q-C6) |
| Allowance = own level; the charge comes off the own level | `p.level` is the group's own level; `bucketQ = bucketQuote(Y_ref, level)`; `_commit` subtracts the charge from that level only |
| `fairQ` = the quote for `cap_g` | `bucketQuote(Y_ref, cap_g)` |
| Slot 2 = `levelBuy u32, levelLiq u32, bucketBlock u32, cap u64, lockPending u96` | `struct Bucket` exactly so (256 bits). u32 at 1e-6 tick holds 4,294 ticks; the largest CAP is 1,053.5 (10%/10%), asserted in `test_R_EX_0_perGroupLevelFitsU32` |
| Σ cap_g = CAP, so I-12 is unchanged | Σ cap_g ≤ CAP (rounding), and Σ refill ≤ CAP per window. Fuzzed (§2.3) |

**One extra skip (Q-C4).** BUCKET also skips when `bucketQ == 0`. If a group's `cap_g` rounds to 0 (a share under ~1e-8, or the group was under the floor at the call's start), then `fairQ = 0` too. `bucketQ < MIN_FILL × min(full, 0)` is then false, and the crank would run a zero-size swap, which the PoolManager reverts (`SwapAmountCannotBeZero`). That breaks "a no-op never reverts". The same gap was latent in v2.13 (allowance and `fairQ` both 0 at a tiny share). Shown by `test_R_EX_2_zeroAllowanceSkipsBucketNeverReverts`; mutant B11 reverts there.

### 2.2 Interface, view and event changes (every name change)

| Was (v2.13) | Now (v2.14) |
|---|---|
| `struct Bucket { uint64 level; … }` | `{ uint32 levelBuy; uint32 levelLiq; uint32 bucketBlock; uint64 cap; uint96 lockPending; }` |
| `bucketState(token) → (uint64 level, uint32 bucketBlock, uint64 cap, uint96 lockPending)` | `bucketState(token) → (uint32 levelBuy, uint32 levelLiq, uint32 bucketBlock, uint64 cap, uint96 lockPending)` |
| `bucketLevelNow(token) → uint256` | **renamed** `bucketLevelsNow(token) → (uint256 levelBuy, uint256 levelLiq, uint256 capBuy, uint256 capLiq)`: both levels as a single-group crank would see them now (current budgets) |
| `Cranked(…, bucketCharge, bucketLevel)`: `bucketLevel` = the shared level after the charge | Same signature; `bucketLevel` = **the cranked group's own level** after its charge (NatSpec) |
| `Ctx.levelStart`, `Ctx.startBuy`, `Ctx.startLiquidity` | Removed. Replaced by `Ctx.cap`, `Ctx.capBuy`, `Ctx.capLiquidity` (the start-of-call `cap_g`) |
| `Plan.cap`, `Plan.allowance` | Removed. `Plan.levelBuy`, `Plan.levelLiquidity`, `Plan.level` (own) |
| `_levelNow(b, cap)` | `_levelsNow(b, capBuy, capLiq)` and the new `_groupCaps(...)` |

### 2.3 Tests

- **Restated for per-group levels** (P4a; each assertion that read the shared level now reads the group's own level):
  - `crankRunsBothGroupsSharedAnchorAndBucket`: each group charged off its own level, and both stored;
  - `groupFairnessBuyFirstStillLeavesLiquidity` (the P4a fairness test): BUY ≤ its own level, and **a BUY crank leaves LIQUIDITY's level unchanged**;
  - `minorityGroupExecutesAtFairShareOnePercent`, `bucketFairShareThreshold`: the edge is ½ `cap_g` of the own level, and BUY's level is untouched by LIQUIDITY's charge;
  - `crankBothAllowancesFromStartLevel`: LIQUIDITY's charge is more than a share of the post-BUY level, its level is charged only its own crank, and Σ ≤ the two start levels;
  - `bucketRefillFractionalAndCapped`, `subFloorNonEmptyGroupCountsZero`, `crankedEventFields`, `bucketSizedSweep40` (BUY level only).
- **Restated because the old setup relied on the shared level:**
  - `skipLeavesStateUnchanged`: LIQUIDITY's own level is emptied before its BUCKET skip. A BUY crank no longer drains it, which is the fix.
  - Fork `bucketDrainsAndRefills_{EURC,USDC}`: 60 → **80** rounds of K. BUY no longer borrows LIQUIDITY's unspent level, so the second BUY crank comes ~600 blocks after the first (v2.13: ~200). 60 rounds ended at 590.
- **New, `test/p4c/ArgusV6P4cBucketSplit.t.sol` (7 tests):**
  - `testFuzz_I_12_perGroupLevels`: four taxes, both orderings, 24 steps per run, 64 runs (512 under `ci`). Each step mocks the budgets the executor reads: 0, floor − 1, the floor, or up to ~1M USD, always under the real budgets, so every draw is real. Random entry points and random gaps of 0–199 blocks. Checked: Σ cap_g ≤ CAP; each level ≤ its `cap_g`; each charge ≤ its own level; Σ charges ≤ CAP + CAP·h/1,200;
  - `shareShiftCutsNeverRaises`: both orderings, a real share shift from BUY's own draw;
  - `subFloorGroupCutToZeroThenRefillsFromZero`;
  - `groupAtFloorCounts`; `zeroAllowanceSkipsBucketNeverReverts`; `capGIsCapTimesShare`; `perGroupLevelFitsU32`.
- **P4b fork meter (`_crankM`)**, on every crank of the suite: Σ cap_g ≤ CAP, each group's charge ≤ its own level, and I-12.

### 2.4 Mutation check

`src/ArgusV6LaneExecutor.sol` was backed up to `$TMPDIR/r10b/mut/`. For each mutant: apply, run `test/p4[abc]/**`, restore from the backup, check `cmp`-identical. Every restore was identical.

| Mutant | Killed by |
|---|---|
| B1 the floor not applied to shares | 3, incl. `subFloorGroupCutToZeroThenRefillsFromZero` |
| B2 `cap_LIQ = CAP − cap_BUY` | `capGIsCapTimesShare` |
| B3 refill at the CAP rate | 27, incl. the fuzz (I-12) |
| B4 no cut | 7, incl. the fuzz (level ≤ cap_g) |
| B5 never-cranked levels full at CAP | 36 |
| B6 allowance = the summed levels (v2.13 back) | 47 |
| B7 `fairQ` for CAP, not `cap_g` | 10 |
| B8 `cap_g` from the current budgets per group (no start snapshot) | `crankRunsBothGroupsSharedAnchorAndBucket` |
| B9 the other group's level not written back | 24 |
| B10 no charge | 42 |
| B11 no `bucketQ == 0` skip | `zeroAllowanceSkipsBucketNeverReverts` |
| B12 the view ignores shares | 50 |
| B13 the wrong group charged | 45 |
| B14 a budget AT the floor counts 0 | **survived the first pass**; `groupAtFloorCounts` added, now killed |
| B15 refill 0 | 10 |

### 2.5 Size and gas per crank (Arc fork, EURC)

| | v2.13 (R10), legacy | **v2.14, legacy** | **v2.14, via-IR** |
|---|---|---|---|
| Runtime / initcode (bytes) | 19,672 / 20,954 | **20,559 / 21,841** | **19,925 / 21,182** |
| Under the 24,000 gate by | 4,328 | 3,441 | 4,075 |
| BUY crank, executed | 497,411 | 497,676 | 497,385 |
| LIQUIDITY crank, executed | 702,140 | 702,414 | 693,319 |
| A skip (same block, warm) | 53,232 | 53,232 | 59,377 |

The via-IR skip costs ~6k more than legacy. That is codegen; no storage access changed.

## 3. The 1-tick griefer test (§6.14 "a griefer moving the price 1 tick before each crank only delays that one crank")

### 3.1 Measured

| | 1%/1% | 2%/2% | 10%/10% | 1%/10% |
|---|---|---|---|---|
| Executed cranks in 1,200 blocks, baseline / griefed | 4 / 4 | 6 / 6 | **65 / 59** (BUY 36 / 35, LIQUIDITY 29 / 24) | 19 / 19 |
| R10 (shared level) | 5 / 5 | 5 / 5 | 68 / 69 | 16 / 16 |

### 3.2 Cause

A per-round trace is in `$TMPDIR/r10b/grief-trace-1010.txt`. In this test the LIQUIDITY budget sits close to `minCrankRaw`, and it crosses the floor back and forth as cranks spend it and income refills it.

- In the griefed path, at round 16, a BUY crank executes while LIQUIDITY's start budget is under the floor.
- v2.14 then gives LIQUIDITY `cap_g = 0`, and BUY's commit stores LIQUIDITY's level **cut to 0** (the rule as written).
- When LIQUIDITY is funded again, its level refills from 0 at `cap_g / 1,200`, while its `cap_g`, and with it the BUCKET threshold of ½ `fairQ`, keeps rising with its unspent budget.
- It is BUCKET-starved for ~35 rounds. In the baseline path the same commit happened while LIQUIDITY was just over the floor, so its level survived.

**The griefer's price move is not the lever.** It only nudges the path; the loss is a timing coincidence that the cut amplifies. The same loop with other perturbations before each crank, 10%/10%:

| Perturbation before each keeper crank | Executed (BUY + LIQUIDITY) |
|---|---|
| none (baseline) | 65 (36 + 29) |
| buy 1 tick (the test) | **59** (35 + 24) |
| buy 2 ticks | 66 |
| sell ~1 tick | 66 |
| income only (0.1 EURC, no price move) | 67 |
| buy 1 tick every other round | 66 |
| the room seller sells 1/201 of the bag instead of 1/200 | 65 |

At 1/1, 2/2 and 1/10, every perturbation gives the baseline count.

### 3.3 Is there a fix inside v2.14's rule?

No. Each place where the rule leaves room was measured in the scratch copy:

- **The cut has to be stored at every commit.** I-12 needs it: an uncut stored level could be spent after a share shift in the same block, on top of the other group's level (Σ > CAP).
- **A sub-floor group "counts 0", so its `cap_g` is 0 and its level is cut to 0.** The spec says exactly that.
- **Rounding variants** change nothing. R2, the shares without the floor: 66 / 63, still a fail.

Diagnostic variants (scratch only, not in the repo):

| Variant | Griefer 1/1, 2/2, 10/10, 1/10 | Rule status |
|---|---|---|
| v2.14 as built | 4/4, 6/6, **65/59**, 19/19 | the spec |
| D1: a sub-floor group's level frozen, not cut | 4/4, 6/6, 65/65, 19/19 | **unsafe**: the other group gets all of CAP while a frozen level survives, so Σ levels > CAP (breaks I-12). Confirms the cause |
| D2: D1, and the other group's cap is CAP − the frozen level | 4/4, 6/6, **65/65**, 19/19; **the whole P4b suite passes** (35/35, I-12 meter on every crank) | a rule change: contradicts "the other gets all of CAP". A long-dormant group's frozen level keeps reducing the active group's cap. Replay: slowed launches 3/58 and 12/87 (no better than v2.14) |

### 3.4 What is in the repo

- `test_griefOneTick_expectedFail`:
  - runs the R10 test **as written** (`griefOneTickAsWritten`, the same loop and assertion; the per-tax body moved to `_griefRuns` unchanged) through an external call;
  - requires it to fail **exactly** with `a 1-tick griefer delays at most one crank: 60 < 65`;
  - so it goes red if the failure changes in any way, including if the test starts passing.
- `test_griefOneTick_1_10`: the 1%/10% case the as-written loop never reaches (it stops at 10/10). 19 / 19, passes.
- The options are Q-C1.

## 4. Re-run under per-group levels (commit `867f5dc8`)

### 4.1 The attack suite (Arc fork, block 23,926,200; 36 tests, 0 failed)

**PnL and first profit per scenario** (best over each grid, ppm of Y; first profit in blocks; R10 → R10b):

| Scenario | 1%/1% | 2%/2% | 10%/10% | 1%/10% |
|---|---|---|---|---|
| Ratchet, one block (384 runs) | −66 → **−61**; all lose | −149 → −149 | −909 → −909 | −500 → −500 |
| Ratchet, across blocks: first profit | 1,810 → 1,830 | 1,850 → **1,830** | never → never | never → never |
| Pump and hold: first profit (best ppm) | 1,870 → 2,270 (1,255 → 2,148) | 2,210 → **1,900** (2,980 → 4,331) | 1,900 → **1,830** (22,635 → 24,917) | 2,080 → **1,880** (10,798 → 12,412) |
| JIT, gate ON | 10/10 refused | 10/10 | 10/10 | 10/10 |
| JIT, gate OFF: first profit | 1,470 → **1,270** | 1,400 → 1,530 | 1,350 → **1,320** | 70 → 70 |
| Buy → crank → 3rd-party sell → crank → sell | −361 → −343 | −420 → −403 | −1,098 → −1,098 | −728 → −728 |

- **Earlier first profit** (bold): 6 of 12 cells and 16 of the 64 rows that record one. No row became newly profitable. The script, `$TMPDIR/r10b/cmp_fp.py`, compares every row against R10's `$TMPDIR/r10/p4b-final.log`.
- **Why it is earlier:**
  - Under v2.13, F-1 starved LIQUIDITY at 2/2, 10/10 and 1/10, so the cranks spent well under CAP per window.
  - Now both groups run, so the buyback pressure an attacker can ride reaches the rate CAP allows. For example, pump and hold at 2/2, B/Y 16.11%: 10 → 12 executed cranks, and first profit 2,240 → 1,900.
  - The bound on total charges (I-12) is the same, and the meter passed on every crank. **Every first profit is still past 1,200 blocks** (1,270–2,270), except gate-off JIT at 1%/10%: 70 blocks, unchanged, the documented reason the gate is a deployment condition (R-HOOK-12).
- **R-HOOK-8 / R-HOOK-12 held:** the largest reference move was exactly 10 ticks per block; with the gate on, every outside add was refused.

### 4.2 Fairness and liveness (deep backlog, default allocation, 6,000 blocks)

| Tax | Keeper `crank()`: BUY / LIQUIDITY executed | Forced `crankBuy`-first | Longest BUY gap | R10: BUY / LIQUIDITY |
|---|---|---|---|---|
| 1%/1% | 10 / 10 | 10 / 10 | 610 blocks | 11 / 10 |
| 2%/2% | 15 / 10 | 15 / 10 | 450 | 22 / **0** |
| 10%/10% | 73–77 / 32–36 | same | 90 | 102–109 / **0–8** |
| 1%/10% | 41 / 19–20 | same | 160 | 60 / **0** |

Rows cover all three room regimes. In forced `crankBuy`-first mode, every BUY crank leaves LIQUIDITY's level exactly unchanged (asserted).

**BUY pacing is slower**, because BUY no longer borrows LIQUIDITY's unspent level. At 1%/1% that is one BUY crank per ~600 blocks (Q-B4 confirmed ~545); 2%/2% is 22 → 15 BUY cranks. See Q-C7.

### 4.3 Portal 8 replay (`tools/p4b-crank-replay`, cached logs, no RPC)

- **Tool change:**
  - `--rules v2.14` (now the default) gives one level per group, written only by an executed group, as in the executor;
  - `--rules v2.13` and `--rules v2` are kept, and reproduce R10's numbers exactly;
  - a `CEILING|` line checks Q-B3.
- **Shares:**
  - the per-crank replay takes them from the allocation (constant per launch), as R10 did;
  - the keeper simulation takes them from the simulated budgets at each call's start, with the floor.

**Per-crank replay (historical cranks, v2.14):**

| Range | Cranks | Skipped | DUST | RATE | ROOM | BUCKET | Executed BUY / LIQUIDITY |
|---|---|---|---|---|---|---|---|
| to 23,046,572 (Andrew's pin) | 1,031 | **8.1%** (84) | 0.3% (3) | 0 | 7.9% (81) | **0** | 515 / 561, 432 / 470 |
| to 23,926,200 | 2,230 | **9.6%** (214) | 0.1% (3) | 0 | 9.5% (211) | **0** | 1,047 / 1,160, 969 / 1,070 |

These are identical to v2.13: no historical crank was bucket-bound under either rule.

**Keeper simulation (bucket waits):**

| Range, rules | Launches with income | Slowed by the bucket | Keeper executions BUY / LIQ | Bucket-bound calls BUY / LIQ | Longest wait |
|---|---|---|---|---|---|
| pin, v2.13 | 58 | 1 | 1,039 / 648 | 302 / 0 | 25.6 min |
| **pin, v2.14** | 58 | **3** | 1,029 / 644 | 396 / 70 | 25.6 min (same launch) |
| full, v2.13 | 87 | 4 | 1,810 / 1,751 | 464 / 6,626 | 551.6 min |
| **full, v2.14** | 87 | **11** | 1,796 / 1,748 | 684 / 6,810 | 551.6 min (same launch) |

**Slowed launches by their longest wait:**

| | any | > 0.5 min | > 1 min | > 5 min | > 10 min |
|---|---|---|---|---|---|
| pin, v2.13 | 1 (1.7%) | 1 | 1 | 1 | 1 |
| pin, v2.14 | **3 (5.2%)** | 2 (3.4%) | 2 | 2 | 1 (1.7%) |
| full, v2.13 | 4 (4.6%) | 4 | 4 | 3 | 2 (2.3%) |
| full, v2.14 | **11 (12.6%)** | 6 (6.9%) | 6 | 5 (5.7%) | 2 (2.3%) |

- **The 7 newly slowed launches** (full range) are mixed-allocation launches: `0x3945df1f`, `0x48f62cc1`, `0x5022d853`, `0x9364d40e`, `0x9a48c54a`, `0xf6b23ef6`, `0xfc4898c2`.
  - Their longest waits are 0.1–1.2 min, except `0xf6b23ef6` at 5.2 min.
  - These are bursts in which one group's income briefly exceeds its own `cap_g`, where v2.13 let it borrow the other group's idle level.
- **D2 (§3.3) does not change this:** 3 / 58 and 12 / 87. The cost belongs to per-group levels themselves.
- **Skip ceiling (Q-B3):**
  - all skips 8.1% / 9.6%: **pass**;
  - DUST + RATE + BUCKET 0.3% / 0.1%: **pass**;
  - slowed launches 5.2% / 12.6%: **fail** (Q-C3).

## 5. via-IR proofing (commit `84a5b073`)

**Method:**

- A scratch copy at `$TMPDIR/r10b/ir/contracts-portal9`, with `lib/` symlinked and `via_ir = true`. The repo's `foundry.toml` was not edited.
- First compile: **one file failed** (stack too deep in `test/p1c/ArgusV6TaxHookBond.t.sol`). Each test file was compiled on its own to find it.
- After that fix: **12 runtime failures**, all the same cause. Under via-IR, `block.number` and `block.timestamp` read inside one test function are constant across `vm.roll` / `vm.warp`, so later reads are stale.

**W1 had already fixed the P1a / P1c tests** on `portal9/p1d2-permit` (commit `b8d204c4`, "compiler settings frozen: via-IR").

- Its test hunks were applied here **as text** (`git diff b8d204c4~1 b8d204c4 -- <file> | git apply`; no cherry-pick, no history change), so the two branches make identical edits and merge cleanly.
- Five files are now byte-identical to W1's (`cmp`).
- In `ArgusV6TaxHookBond.t.sol`, 19 of W1's 20 hunks applied. The one left out touches `test_R_MCAP_7_latchConfirmMaxAgeIsIntervalMinusOne`, a P1d-1 test that is not on this branch.

**Result:** **270 / 270 under via-IR, 270 / 270 legacy** (`make ci`).

| File | Change (both pipelines) |
|---|---|
| `test/p1a/ArgusV6QuoteRegistry.t.sol` | 1 read → `vm.getBlockNumber()` (W1's hunk) |
| `test/p1a/fork/ArgusV6PricingFork.t.sol` | 4 reads (W1) |
| `test/p1c/ArgusV6TaxHook.t.sol` | 10 reads (W1) |
| `test/p1c/ArgusV6TaxHookRef.t.sol` | 9 reads (W1). `gasPerSwap`: the second-swap check `assertEq` → `assertApproxEqAbs(…, 99)`, with W1's comment. The gap is **codegen**: 5 gas under via-IR, 0 legacy, both measured here. 99 is under a warm SLOAD (100), so the check still means "no storage operation" |
| `test/p1c/fork/ArgusV6P1cFork.t.sol` | 5 reads (W1) |
| `test/p1c/ArgusV6TaxHookBond.t.sol` | `_assertBondedLog` split into `_bondedLog` + assertions (stack too deep), and the reads (W1's 19 hunks) |
| `test/p4a/*`, `test/p4b/*`, `test/p4c/*` (this window's) | Every `block.number` / `block.timestamp` in the test contracts → `vm.getBlockNumber()` / `vm.getBlockTimestamp()`, incl. the `_next` helpers and `modifyLiquidities` deadlines. `forge fmt` on the three files this touched past 120 columns. No stack splits were needed (the P4a fork `_levelBuy` / `_assertFullAtCapG` helpers were split in commit 2, for the legacy pipeline) |

No exact-gas assertion needed a tolerance other than W1's.

## 6. New names (builder names, v2.9 header)

- **Executor:**
  - storage `Bucket.levelBuy`, `Bucket.levelLiq` (the spec's names);
  - view `bucketLevelsNow`, replacing `bucketLevelNow`; `bucketState`'s new return names;
  - internal `_groupCaps`, `_levelsNow` (replacing `_levelNow`);
  - `Ctx.cap / capBuy / capLiquidity`;
  - `Plan.levelBuy / levelLiquidity`.
- **Tests:**
  - `ArgusV6P4cBucketSplitTest`;
  - P4a base helpers `_levels`, a 5-tuple `_bucketTuple`, and `_storeBucket(levelBuy, levelLiq, blk, cap)`;
  - P4a fork `_levelBuy`, `_assertFullAtCapG`;
  - P4b `griefOneTickAsWritten`, `_griefRuns`, `test_griefOneTick_expectedFail`, `test_griefOneTick_1_10`.
- **Tooling:** `replay_v213.py` gains `--rules v2.14` (default), `group_caps`, `levels_now` and the `CEILING|` line. The file name is kept so R10's commands still run; the README says so.

## 7. Shared-file changes, line by line

- **`docs/portal9/README.md`:**
  - line 3, line 6: replaced with the run's exact text;
  - one row added after the `PORTAL9_P4B_REPORT.md` row: `PORTAL9_P4C_REPORT.md`.
- **`docs/portal9/REQUIREMENTS.md`:**
  - line 3: replaced with the run's exact text;
  - the notes cell only of three rows, appended:
    - R-EX-0: slot 2 layout; 20,559 / 19,925 bytes;
    - R-EX-2: replaces "Open: F-1 … (P4B Q-B2); skip ceiling (Q-B3)" with the R10b result and the three open items;
    - R-EX-5: `bucketLevel` semantics.
- **`docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.14_2026-10-02.md`:** added unchanged.
- **Shared test files** (other phases' tests; new line numbers after commit 4):
  - `test/p1a/ArgusV6QuoteRegistry.t.sol`: 758;
  - `test/p1a/fork/ArgusV6PricingFork.t.sol`: 229, 417–418, 468;
  - `test/p1c/ArgusV6TaxHook.t.sol`: 156, 183, 270, 354, 381, 389, 404, 422, 468, 527;
  - `test/p1c/ArgusV6TaxHookRef.t.sol`: 38, 56, 58–59, 98–99, 106, 133, 135, 145–149;
  - `test/p1c/fork/ArgusV6P1cFork.t.sol`: 326–327, 408–409, 452;
  - `test/p1c/ArgusV6TaxHookBond.t.sol`: 73–74, 80, 88, 100, 111–123 (the split), 127, 137–138, 142, 160, 172, 201, 209, 212, 224, 238, 240, 242, 258, 270, 277, 284, 299, 310, 312, 315, 320, 330, 338–339, 356–357, 417, 422.
  - Every one of these lines is W1's text from `b8d204c4`.
- **This window's own files:**
  - `src/ArgusV6LaneExecutor.sol`, `src/interfaces/IArgusV6LaneExecutor.sol` (§2.2);
  - `test/p4a/**`, `test/p4b/**`, the new `test/p4c/`;
  - `tools/p4b-crank-replay/{replay_v213.py, README.md}`;
  - in the report commit, one NatSpec line in `test/p4b/fork/ArgusV6P4bAttacks.t.sol` (the expected-fail test now points at this report's §3).
- **Unchanged:** `foundry.toml`, `Makefile`, `ArgusV6Fees.sol` (every crank constant), `src/types/`, every other contract and interface, `tools/check-reqs`, `tools/check-sizes`.

## 8. Missing pieces and housekeeping

- **To delete (list only; nothing was deleted):**
  - the two `Smoke` test files the P4B report listed are still there: `test/p4a/ArgusV6LaneExecutorSmoke.t.sol` and `test/p1c/Smoke.t.sol`;
  - nothing new.
- **Throwaway work under `$TMPDIR/r10b/`:**
  - `scratch/`: the trace and perturbation tests, and the rule variants `exec.D1.sol`, `exec.D2.sol`, `exec.R2.sol`;
  - `ir/`: the via-IR copy;
  - `mut/`: 15 mutants and their logs;
  - `replay_D2.py`, `slowed.py`, `slowed_hist.py`, `cmp_fp.py`;
  - the CI, suite and replay logs.
- **When this branch meets `portal9/p1d2-permit`:** the P1a / P1c test edits are W1's text, so they should merge without conflict. W1's Q-D9 hunk comes with that test.

## 9. Docs commit (`08a8e434`)

- The spec was copied and checked: `cmp` identical, 178,589 bytes, SHA-256 `193597330405c06f032e87586ce0999b0637d9dc2b02eb7d06a529fe24d34b8d`.
- The three lines were replaced with the run's exact text.
- `check-reqs` reads the newest spec by file version: 115 R-IDs, "index consistent with spec".

## 10. Spec questions (with R-IDs)

1. **Q-C1 (R-EX-2 §6.14, the 1-tick griefer; §3):** with per-group levels, the test fails at 10/10: 65 → 59, all from one cut-to-zero while LIQUIDITY was momentarily under the floor. Options:
   - (a) **keep v2.14** and amend the sentence to what is measured: "a 1-tick griefer delays at most that one crank, except that near `minCrankRaw` the order of cranks can cut the other group's level (measured: 6 of 65 cranks over 1,200 blocks at 10%/10%; 0 elsewhere)". The expected-fail test stays as the tracker;
   - (b) **adopt D2**: a sub-floor group's level is frozen and the other group's cap is CAP − that level. It passes the griefer test and the whole suite with I-12 intact. It contradicts "the other gets all of CAP", and a dormant group's frozen level shrinks the active group's cap until it revives;
   - (c) restate the test as a per-crank counterfactual (a test change, yours to make).
   - **Recommend (a).** The loss is a path coincidence, not something a griefer controls (§3.2 table), and it costs liveness only, never funds or the I-12 bound.
2. **Q-C2 (R-EX-2 acceptance, §4.1):** the first profit is earlier than R10 in 6 of 12 cells. R10's figures were flattered by F-1's starvation. The §6.14 safety statement ("no hold shorter than about 1,200 blocks can be profitable") still holds everywhere the gate is on. **Recommend:** accept, and make the acceptance line "first profit ≥ BUCKET_WINDOW" rather than "no earlier than R10".
3. **Q-C3 (Q-B3 skip ceiling, §4.3):** "launches the bucket ever slows ≤ 5%" fails under v2.14: 5.2% and 12.6%, against 1.7% and 4.6% for v2.13. Most new waits last one or two keeper calls. **Recommend:** count launches with a wait > 10 min (v2.14: 1.7% / 2.3%), or set the any-wait ceiling to 15%. Re-measure at P6 either way.
4. **Q-C4 (R-EX-2 BUCKET, §2.1):** a zero `bucketQ` skips BUCKET; otherwise a zero-size swap reverts. The spec's inequality alone lets it through when `fairQ` is also 0. Confirm.
5. **Q-C5 (R-EX-2 `cap_g`):** each `cap_g` is rounded down on its own (Σ ≤ CAP, up to 2 units of 1e-6 tick lost). Confirm, or round one as the complement.
6. **Q-C6 (R-EX-2 cut timing):** a cut is applied on every read but stored only when a group executes, because a skip changes no state. So a group sub-floor during a block where the other group skips keeps its stored level. Confirm.
7. **Q-C7 (R-EX-2 liveness, Q-B4):** with a deep backlog, BUY now cranks once per ~600 blocks at 1%/1% (was ~545), and 15 instead of 22 times in 6,000 blocks at 2%/2%: BUY no longer borrows LIQUIDITY's idle level. Confirm that is acceptable for the keeper alert (§8.4).
8. **Q-C8 (R-EX-0 names):** `bucketLevelNow` → `bucketLevelsNow` (four returns) and `bucketState`'s 5-tuple. Confirm the names for the indexers.
9. **Q-C9 (§0 item 12):** the constants were to leave PROVISIONAL "once R10b passes with the per-group levels". It passes the fairness line and the one-block line, not Q-C1–Q-C3. Keep them PROVISIONAL until you rule?

## 11. Deviations

- **None.** v2.14 §0.6 Q-B2 is built as written; Q-C4–Q-C6 are the readings where the text does not decide.
- No crank constant, other contract or `foundry.toml` changed. The griefer test is kept as written and marked expected-fail, not weakened.
