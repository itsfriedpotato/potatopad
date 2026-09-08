> **ARCHIVED FROM PR #27, WHICH WAS CLOSED RATHER THAN MERGED.** Captured verbatim
> on 2026-09-08. The body below is the round's own record and has NOT been edited —
> rewriting it would misrepresent what it measured. What follows is what has changed
> since, so no reader mistakes a superseded finding for a live one.
>
> **All seven PRs this round integrated were merged to `arc-chain` independently**
> (#19, #20, #22, #23, #24, #25, #26 on 2026-09-07; #13 and #21 closed). Its four
> other documents are on `arc-chain` already. This file was the round's only unique
> content, which is why it is here and the branch is not.
>
> **Three headline findings are now stale, and two of them invert:**
>
> - **B-1 — "PR #23 cannot compile on the union, backed out."** #23 merged to
>   `arc-chain` at 06:36 on 2026-09-07, four hours BEFORE this PR was opened.
>   `tools/hook-salt-miner/` is on the mainline. The union this round could not
>   make compile, the mainline compiled.
> - **§2.3 — the guard-naming resolution picked the losing name.** This round kept
>   `TrackerStranded` on the rule "the mainline's name wins". `arc-chain` settled the
>   other way: `DividendWithoutRewardTracker` is declared at
>   `src/ArgusV4HookedPortal.sol:586` and thrown at `:1013`, and `TrackerStranded`
>   does not exist in `src/` at all.
> - **§4.2 `MH7` and §4.3 census — both fixed on the mainline.** `mutants.json` now
>   anchors `fee = (magnitude * rate) / BPS;`, which matches `ArgusV4TaxHook.sol:1113`;
>   the census pin is `--expect-untested 43`, documented in
>   `CENSUS_LIBRARY_BLINDSPOT.md`. This round carries the dead anchor and the stale pin.
>
> **What has NOT been superseded, and is why this file is worth keeping:** §6's size
> and headroom measurement, §8's with-and-without bytecode boundary for the unaudited
> dev-buy work, and §10's argument that a branch adding files and a mainline changing
> signatures collide in a compiler rather than in a merge. Those are still the only
> measurements of their kind on this line.
>
> This tree also predates the bonded hooked Portal, deployed to Arc mainnet on
> 2026-09-07 at block 19,690,658. Every "NOT DEPLOYED" below is true of the tree it
> was written against and false of the chain today.

# Three branches are green alone and red together, and the frozen contract that moved was moved by the work nobody audited

*The close round for the Argus v4 hooked line — the first measurement of the union rather than of a tip.*

**Branch** `close/v4-hooked-line` · **tip** `eccd1f9` · **base** `origin/arc-chain` at `b9fa759`
**Chain** Arc mainnet 5042 · **fork pin** 19,370,000 · **nothing broadcast on any network**
**Not pushed.** Measured 2026-09-07.

---

## 0. What this round is for, and what it found

Every prior round measured a branch tip. This one measured the union, and the union is
where three things went red that no branch could see:

| | |
|---|---|
| 🔴 **B-1** | **PR #23 / #21 cannot compile on the union.** Both are green alone. Git raised **zero conflicts** on them, because the files are new. Backed out; not repaired. |
| 🔴 **B-2** | **`ArgusV4HookedPortal`'s runtime bytecode DOES move with the unaudited dev-buy work** — `+8` bytes, through `V4TokenMeta`, not through any dev-buy logic. Item 5's premise is false as stated, and the true boundary is narrower and cleaner than the premise assumed. |
| 🔴 **B-3** | **`VerifyA1Sweep` (PR #22) fails on the union.** It sweeps an allocation the mainline has refused since before PR #22 branched. Confirmed three times, deterministic gas, zero throttling. |

One cause is behind B-1, B-3 and a fourth regression (§6.4): **arc-chain changed two
signatures under branches that predate them** — `ArgusV4HookedPortal`'s constructor went
9 → 10 arguments and `V4TokenMeta` went 4 → 5 fields. Everything written against the older
seam breaks, and none of it breaks loudly.

**Nothing was repaired.** This round merges and resolves; it does not fix.

---

## 1. The branch graph, and why these leaves

Enumerated with `gh pr list --repo iRedFox/ArgusPad --state open --limit 40`, then the graph
worked out with `git merge-base --is-ancestor` rather than from the PR base fields — several
PR bases are stale, because two of the declared bases have since been merged into `arc-chain`
and two more had merge commits land on them after their children branched.

```
arc-chain (b9fa759)  ── the integration base
│                       already contains #25 census/test-double-fidelity  (MERGED during this round)
│                       already contains #20 remediate/keeper-in-kind-refusal (MERGED during this round)
│                       already contains feat/v4-devbuy-description  (0 commits ahead — see §5)
│
├─ #24 remediate/v4-portal-ceiling-evidence          ← MERGED  (carries #15, already in arc-chain)
├─ #26 fix/handoff-prose-and-frozen-pin              ← MERGED  (carries #22, and #22 carries #19 and #13)
└─ #23 feat/hook-salt-miner                          ← NOT MERGED, see §3 (carries #21)

#2  upgradeable-pad-proxy   — excluded, its own title says [DO NOT MERGE]
```

**Leaves, and why those.** A leaf is a branch with no other open PR stacked on it.
`#23` contains `#21` outright; `#26` contains `#22`, which contains `#19`; `#25` contains
`#20` (despite declaring `arc-chain` as its base — `a7ef5bf` is in its history). Merging the
leaves therefore brings seven PRs in four merges instead of seven merges, and produces no
false conflicts from re-applying ancestors.

**Merge order and result:**

| # | merged | conflicts | resolved in |
|---|---|---|---|
| 1 | `feat/v4-devbuy-description` | — | **Already up to date** — it is an ancestor of `arc-chain`. Merged explicitly anyway, so the record shows it was asked for. |
| 2 | `census/test-double-fidelity` (#25 ⊃ #20) | `DEPLOY_V4.md` auto-merged (+53) | clean |
| 3 | `remediate/v4-portal-ceiling-evidence` (#24) | **4 files, 11 hunks** | §4.2 |
| 4 | `feat/hook-salt-miner` (#23 ⊃ #21) | 2 files, 2 hunks — then **the tree did not compile** | §3 — **backed out** |
| 5 | `verify/v4-hooked-splitter-3` (#22 ⊃ #19 ⊃ #13) | `mutants.json` add/add | §4.4 |
| 6 | `origin/arc-chain` (advanced mid-round `c43d848` → `b9fa759`) | — | clean |
| 7 | `fix/handoff-prose-and-frozen-pin` (#26) | — | clean |

`arc-chain` moved **during** this round. The integration branch was re-based onto its new tip
by merge rather than left at the tip it started from, so every number below is against
`b9fa759`.

---

## 2. Both conflicts that were predicted, and the one that was not

### 2.1 `DEPLOY_V4.md` — three insertions, all three present

Predicted as an add/add on the ceiling lineage. **It was not a conflict at all.** §2.1 was
already on `arc-chain` (it landed via `remediate/v4-portal-treasury-ceiling`, merged before
this round started), the dev-buy sections were already on `arc-chain`, and §8.8 auto-merged
from the keeper lineage without a marker. The failure mode the brief warned about — a
markdown merge silently dropping a section — did not occur, but it would not have gone red
anywhere, so here is the proof rather than the assurance.

```
$ shasum -a 256 DEPLOY_V4.md
c6213488279b886a3c3ed616b15ee7aa9a0e0f1c674a012c9b8436c486ae4333   (980 lines, at eccd1f9)

$ grep -n "^## 2.1 \|^### 8.8 \|ARGUS_V4_DEV_BUY_MAX_BPS\|devBuyMaxBps()" DEPLOY_V4.md
119:## 2.1 🔴 The value you must not get wrong, and the assertion that is not optional
243:ARGUS_V4_DEV_BUY_MAX_BPS=2000        # most of supply a creator may buy at launch.
282:`ARGUS_V4_DEV_BUY_MAX_BPS` is permanent and has no setter either, and the two
441:cast call $P "devBuyMaxBps()(uint16)"        --rpc-url $ARC_RPC_URL
463:6. `portal.devBuyMaxBps()` is the number you put in `.env`. It cannot be zero -
899:### 8.8 🔴 WHO SIGNS THE LAUNCH BECOMES THE CREATOR — and a contract that cannot
                receive native loses every fee it earns
```

And the load-bearing sentence of each, so the proof is of the content and not of the heading:

```
149:🔴 **THE DEPLOY SCRIPT MUST ASSERT THE EXACT INTENDED VALUE OF `treasuryBps`
     BEFORE IT BROADCASTS, AGAINST A NUMBER WRITTEN DOWN SEPARATELY FROM THE ONE IT PASSES.**
161: ... the script asserts the environment against the constant and **refuses**;
     it does not log a warning, and it does not proceed on a mismatch.

925: parked **1,172,286 usdc6** unrecoverably, and the control with `receive()` — same
926: shape, same trades, same cranks — was paid **the identical 1,172,286 in full**.

243/441/463: the dev-buy ceiling is a required `.env` setting AND is read back off chain in §6.
```

⚠️ **One consequence of §3 that belongs here.** §2.1 requires the deploy script to assert the
exact `treasuryBps`. The script that implements that requirement is
`script/DeployArgusV4Hooked.s.sol`, which is **on PR #23 and is not on this branch.** The
requirement is documented on the merged tree and its implementation is not. That is the
single most important thing §3 costs.

### 2.2 `script/DeployArgusV4.s.sol` — the predicted conflict does not exist

Predicted: "feat/v4-devbuy-description edits it (+16) and the hooked deploy-script branch
rewrote it substantially, from different bases." **Measured: the hooked lineage never touched
that file.**

```
$ git diff --stat 1d4f25e..origin/feat/hook-salt-miner -- contracts-ark/script/
 contracts-ark/script/DeployArgusV4Hooked.s.sol | 1242 ++++++++++++++++++++++++
 1 file changed, 1242 insertions(+)
```

The hooked line ships **its own** deploy script, a new 1,242-line file, and leaves the hookless
`DeployArgusV4.s.sol` alone. On the merged tree that file is byte-identical to `arc-chain`'s,
and `tools/deploy-v4/prove-deploy-assertions.mjs` still reports `30/30 cases behaved as
required` and `script/DeployArgusV4.s.sol verified byte-identical after every case`.

The two products do not share a deploy script, so they could not conflict in one.

### 2.3 🔴 The conflict nobody predicted: two branches renamed the same guard, differently

The real conflict on the ceiling lineage was **eleven hunks across four files**, all reducible
to one decision. At the merge base `1d4f25e`, the two dividend guards **both** reverted
`InvalidConfig()`. Then, independently:

| | F-1 guard (`dividendBps != 0`, no tracker) | F-11 guard (`dividendBps == 0`, tracker exists) |
|---|---|---|
| **arc-chain** (`9344ae6`) | left as `InvalidConfig()` | `TrackerStranded()` |
| **PR #24** (`5b784c0`) | `DividendWithoutRewardTracker()` | `RewardTrackerWithoutDividend()` |

Both branches set out to stop the two dividend guards sharing four bytes. **arc-chain split one
of them; PR #24 split both, and chose a different name for the one they both split.** Neither
branch could see the other. Git's auto-merge produced a file carrying *both* declarations for
the *same* guard, plus two contradictory comment blocks about the same gas figure.

**Resolution, stated as one rule:** *where both branches named the same guard, the mainline's
name and its documentation win; where only one branch has the symbol, it lands whole.*

- `TrackerStranded()` survives (arc-chain's name — it is already the mainline ABI, and an
  integration branch should not silently rename a mainline symbol).
- `DividendWithoutRewardTracker()` lands whole from PR #24. **This is a real ABI addition to
  the union that arc-chain does not have**: on the merged tree the F-1 guard stops sharing
  four bytes with eleven other conditions.
- PR #24's duplicate declaration for the F-11 guard was deleted; its 5 references were
  normalised to `TrackerStranded`.
- PR #24's prose won every comment hunk, and arc-chain's six-line paragraph beginning
  `NO GAS FIGURE IS QUOTED HERE, DELIBERATELY` was **deleted**, because PR #24 supersedes
  exactly the claim it makes: that paragraph says no single figure is true and points at an
  instrument at another commit; PR #24 meters both shapes (37,919 standalone / 9,519 repeat),
  explains which is which, and ships the instrument. Keeping both would have left the shipping
  contract's own comment refusing to quote a figure three lines under a quoted figure.

⚠️ **What that resolution costs, named rather than buried.** PR #24's own report,
`ARGUS_V4_PORTAL_CEILING_EVIDENCE.md`, still cites `RewardTrackerWithoutDividend` twice. Those
citations are stale on the merged tree. **The report was deliberately not edited** — it is
PR #24's own record of what PR #24 did, and rewriting it would misrepresent that. It is a
stale citation of exactly the class this repository tracks, created by the merge, and it is
the client's call whether the symbol or the report should move.

### 2.4 The other three resolutions

| file | shape | resolved |
|---|---|---|
| `test/fork/AuditV4HookedPortal.t.sol` | 4 hunks over two merges | PR #24's corrected docstring (the 37,919 retraction) taken; selector expectations normalised to `TrackerStranded`; PR #26/#23's stale-`[1,1000]` correction taken as the strict superset |
| `tools/hooked-line/mutants.json` | add/add on the whole array, twice | **merged structurally, not textually**: parsed both sides as JSON, took the union of ids, took PR #22's `MR7` (its anchor matches the `_refuse(c)` source that lands, arc-chain's does not), and **honoured PR #22's deletion of `MR8`** — `MR8` is present at the shared base `f3969f8`, so its absence on #22 is a deliberate removal, not a merge artifact. 59 + 44 ids → **62**. Every anchor was then verified to match its source exactly once (§6.5). |
| `DEPLOYED.md` | add/add | **both sections kept.** They are two different products: `## Argus v4 - NOT DEPLOYED` (hookless) and `## The v4 HOOKED line — NOT DEPLOYED` (hooked). This was the section-dropping failure mode the brief warned about, and it appeared here rather than in `DEPLOY_V4.md`. |
| `src/ArgusV4HookedSplitter.sol` | auto | PR #26's change is **comment-only** — verified by filtering its diff to non-comment lines and getting nothing. |

---

## 3. 🔴 B-1 — PR #23 and #21 cannot compile on the union

Merged at `c99e8a8`. Two files conflicted (`DEPLOYED.md`, one docstring), both resolved. Then:

```
Error (6160): Wrong argument count: 9 arguments given but expected 10.
   --> script/DeployArgusV4Hooked.s.sol:541:16      new ArgusV4HookedPortal(
Error (6160): Wrong argument count: 9 arguments given but expected 10.
   --> test/fork/DeployArgusV4HookedScript.t.sol:375:16
Error (9755): Wrong argument count for struct constructor: 4 given but expected 5.
   --> test/fork/DeployArgusV4HookedScript.t.sol:407:16   V4TokenMeta({imageURI:…, telegram:""})
   … and three more of the same two shapes
```

**Every error is in a file that arrived whole and unconflicted.** Git reported no conflict
because the files are new; there was nothing to three-way merge.

**Verified both ways, because a false red here would be expensive:**

| | |
|---|---|
| PR #23 alone, own worktree, own build | `Compiler run successful` — **green** |
| PR #23 ∪ arc-chain | six errors, above — **red** |
| cause | `ArgusV4HookedPortal`'s constructor 9 → 10 args (`devBuyMaxBps_`), and `V4TokenMeta` 4 → 5 fields (`description`) — both landed on `arc-chain` *after* `1d4f25e`, which is where #21/#23 branched |

**Backed out, not repaired**, per the round's constraint. The attempt is preserved and
reproducible at branch **`close/v4-hooked-line-with-23-BROKEN` (`c99e8a8`)** — the merge is
done and the conflicts are resolved there; only the seam is unrepaired.

What this costs: the hooked deploy script, the hook-salt miner and its cross-check (10 fork
tests), `tools/v4-hooked-deploy/`'s 34-case mutation harness — and §2.1's implementation.

---

## 4. Every gate on the union, against what each branch claimed alone

Branch claims are quoted from each branch's own report. They are **not directly comparable to
each other** — each was measured on its own base, and the three feature branches predate two
`arc-chain` commits that add a unit suite — so `arc-chain` is the column that matters for
"did the merge lose anything".

| gate | arc-chain alone | #22 claimed | #24 claimed | #23 claimed | #25 claimed | **UNION** | moved? |
|---|---|---|---|---|---|---|---|
| unit `forge test --no-match-path 'test/fork/*'` | **578** / 40 suites | 576 | 576 | 576 | 548 | **578 pass, 0 fail / 40 suites** | no |
| fork `forge test --match-path 'test/fork/*' -j 4` | — | 514 | 528 | 600 | — | **769 pass, 1 FAIL / 770 / 164 suites, 213.7 s** | 🔴 §4.1 |
| census `make census` | 151 paths, 42 unexamined, **0 violations**, exit 2 | 0 violations | — | — | — | 151 paths, 42 unexamined, **0 violations**, exit 2 | no — **already red on arc-chain** |
| `make verify` (= census + test) | **exit 2** | "exit 0" | — | — | — | **exit 2** | no — inherited |
| `tools/hooked-line/prove-hooked-mutants.mjs` | 55 cases | 44/44 | 49/49 | — | — | **60/62** | 🔴 §4.2 |
| `tools/remediate-v4-token/prove-tests-go-red.mjs` | — | — | 12/12 | — | — | **12/12** | no |
| `tools/remediate-v4-token/prove-ordering-census.mjs` | dead | — | 0/7 | — | — | **0/7** | no — known dead, §7 |
| `tools/lib/prove-private-artifacts.mjs` | — | — | — | — | — | **5/5** | no |
| `tools/deploy-v4/prove-deploy-assertions.mjs` | — | — | — | — | — | **30/30** | no |
| `tools/measure-stale-config/prove-shape-assertions.mjs` | — | — | — | — | — | **4/4 mutants, 3/3 restores** | no |
| `tools/keeper/prove-guards.mjs` | — | — | — | — | 27/27 | **27/27**, tree restored, suite green after | no |
| `tools/census/self-test.mjs` | — | — | — | — | exit 0, 4/4 plants | **exit 0, 4/4 plants** | no |
| `tools/census/double-fidelity.mjs` | — | — | — | — | — | **FINDINGS: 0** | no |
| `node --test tools/tools.test.mjs` | — | — | — | — | 193 | **193/193, 43 suites** | no |
| `node --test tools/keeper/keeper.test.mjs` | — | — | — | — | 55 | **55/55, 14 suites** | no |
| `tools/hooked-splitter/audit-frozen-bytecode.sh` | — | 🔴 9/10, exit 1 | — | — | — | **9/10, exit 1** | 🔴 §5.1 |
| `tools/hooked-splitter/prove-immutable-anchor.sh` | — | — | — | — | — | **PROVEN**, exit 0 | no |
| `tools/hooked-splitter/prove-audit-tests-inverted.sh` | — | — | — | — | — | **PROVEN**, exit 0 | no |
| `tools/hooked-splitter/prove-q2-numerator.sh` | n/a — file not on arc-chain | **PROVEN, exit 0** | — | — | — | **NOT PROVEN, exit 1** | 🔴 §4.4 |
| `tools/v4-portal-ceiling/prove-frozen-bytecode.sh` | **exit 1** | — | — | — | — | **exit 1** | no — **already red on arc-chain**, §5.2 |
| `tools/v4-portal/mutate.mjs` | — | — | — | — | — | **33 cases, 33 as designed** (32 killed/survived as expected + `M5-hooks-nonzero` NOT_APPLIED-as-expected), canary GREEN pre and post, exit 0 | no |
| `tools/v4-portal/mutate-hooked-devbuy.mjs` | — | — | — | — | — | **6/6 KILLED**, exit 0 | no |
| `tools/hooked-line/prove-restore-safety.sh` | **exit 1**, byte-identical output | — | — | — | — | **exit 1** | no — **already red on arc-chain**, §9 |

**No count dropped.** The unit count is exactly `arc-chain`'s 578 across the same 40 suites,
which also says something the brief did not anticipate: **none of the three merged branches
adds a single unit test.** All of their new work is fork tests. The fork suite is 770 tests
across 164 suites, the largest this line has ever been run at.

**The fork run was not throttled**, and that was checked rather than assumed:
`edge_rate_limited` 0 · `cf-ray` 0 · `gas: 0)` 0 · `database error` 0 · fork instantiation
failures 0. (An early count of "6 rate-limit hits" was a grep matching the digits `429` inside
gas values. It was wrong and is corrected here.)

### 4.1 🔴 B-3 — the one fork failure

```
[FAIL: DividendWithoutRewardTracker()] test_A1SWEEP_theResidueIsTheSecondForwardAtEveryAllocation()
                                       (gas: 45193530)
Encountered 1 failing test in test/fork/VerifyA1Sweep.t.sol:VerifyA1SweepTest
```

**Verified three times** — once in the full `-j 4` run and twice more at `--threads 2` — with
byte-identical gas (`45,193,530`) each time. Deterministic, and not the throttle signature.

The cause is not the selector rename. `VerifyA1Sweep` (PR #22) calls `_setMode(RewardMode.NONE)`
and then sweeps eight allocation rows, two of which carry a non-zero dividend. That launch is
refused by the F-1 guard. **The guard does not exist on PR #22's base or on PR #22's tip:**

```
F-1 guard (dividendBps != 0 && rewardTracker == 0) per revision:
  f3969f8  (#22's merge base)                <guard ABSENT>
  origin/verify/v4-hooked-splitter-3         <guard ABSENT>
  origin/arc-chain                           revert InvalidConfig();
  origin/remediate/v4-portal-ceiling-evidence revert DividendWithoutRewardTracker();
```

So the sweep was authored against a base that permitted the shape it sweeps, and the mainline
had already refused it. **It would fail against `arc-chain` alone too**, reporting
`InvalidConfig()` instead. PR #24's rename changes only which four bytes come back.

Not repaired. The remedy is a scope decision — either the sweep skips the rows the Portal now
refuses, or it sets a reward mode — and both are code changes this round may not make.

### 4.2 The mutation harness: 60/62, and both misses are older than this branch

`FINAL: git reports no tracked file modified.` — the tree restored cleanly, and the run was
made from a committed tree so the harness's own cleanliness check was not measuring my
working copy.

| id | verdict | pre-existing? |
|---|---|---|
| `MH7` | `ANCHOR FAILED: MUTANT NOT APPLIED to src/ArgusV4TaxHook.sol: anchor matched 0 times, expected 1` | **yes** |
| `MS5` | `WEAK: test_W6_aSecondCrankDoesNotRepaySomebodyElsesParkedMoney did not fail` | **yes** |

Both were re-run on **`arc-chain` alone** with `--only=MS5,MH7`: `0/2 cases proved the guard`.
Neither is caused by the merge.

- **`MH7`** anchors on `fee = (magnitude * uint256(taxBps)) / BPS;`. `arc-chain` renamed that
  local to `rate` and left the anchor behind, so the mutant has silently not applied on the
  mainline since. The anchor still matches on all three branch tips and on the shared base —
  which is exactly why no branch could see it. **The rounding-direction guard on the hook's
  fee has had no live mutant on `arc-chain`.**
- **`MS5`** mutates `distribute()` to split the raw balance instead of balance-minus-owed.
  `test_W6`'s **body is byte-identical** between PR #22's tip and the union; its *fixture*
  moved (`ArgusV4HookedSurface.t.sol` +107/−11, from `arc-chain`'s dev-buy port and the
  hook's opening tax). The test named for the defect no longer reaches it.

### 4.3 Census: 0 violations, and a pin that is one short

`TOTAL VIOLATIONS: 0` on the union — the substantive verdict is clean. The run still exits 2:

```
INSTRUMENT REACHED 151 PATHS AND COULD NOT EXAMINE 42 OF THEM, EXPECTED 41.
```

`arc-chain` alone produces **the identical line** — 151/42/0, exit 2. **`make census`, and
therefore `make verify`, is already red on the mainline**, and PR #22's report claiming
"`make verify` exit 0" was true of PR #22 and is not true today.

The 42nd path is `ArgusV4Portal.launch (via:_devBuy)`. `_devBuy` does not exist at the frozen
pin `637207a` and was introduced by `5efe9c0` / `f4a3889` — the dev-buy branch — and the
Makefile's `--expect-untested 41` was never raised for it.

### 4.4 🔴 A fourth regression, same root cause as B-1

`tools/hooked-splitter/prove-q2-numerator.sh` is **exit 0 on PR #22** and **exit 1 on the
union**. The script copies the *current* tree's `ArgusV4HookedLine.t.sol` into a worktree of
`origin/rework/v4-hooked-splitter-2` and runs `test_Q2` there. On the union the current test
file is `arc-chain`'s, and against the older contract it does not compile:

```
Error (6160): Wrong argument count: 10 arguments given but expected 9.   ← the constructor
Error (9755): Wrong argument count for struct constructor: 5 given but expected 4.  ← V4TokenMeta
Error (9582): Member "TrackerStranded" not found …
```

The control arm silently produces nothing and the script reports `rework-2 green=0`. Same two
seam changes as B-1, third place they surface. Not repaired.

---

## 5. The frozen set on the merged tree

### 5.1 `audit-frozen-bytecode.sh` — 9/10, and it is the dev-buy work that moved

PR #26 re-pinned this gate from the moving `origin/arc-chain` to the fixed merge-base
`637207a`, overridable with `FROZEN_BASE_REF`. Run on the union:

```
== BASELINE PIN ==
  frozen baseline : 637207a  2026-09-06  /create: drop the LP fee qualifier
  NOTE (not a failure): origin/arc-chain is 68 commits ahead of the pin (b9fa759)

== TEN FROZEN CONTRACTS: this tree (eccd1f9) vs pinned baseline (637207a) ==
*** MOVED  ArgusV4Portal            d1ae7832afae53571ad29e6d -> f32a2d926d867eaec05039d3
IDENTICAL  ArgusV4FeeLocker · ArgusV4LaunchToken · ArgusV4RewardTracker · ArgusV4LaunchConfig
IDENTICAL  ArgusTaxToken · ArgusPortal · ArgusTaxProcessor · ArgusDividendTracker · ArgusFeeLocker
  9/10 identical

== ArgusV4TaxHook vs its audited build (df5ddbb) and vs pre-rework (7dbed1b) ==
*** MOVED  ArgusV4TaxHook  ba747ce3ff55c0eeec5b9641 -> e6f21848d75898537aca0142

== POSITIVE CONTROL: perturb a frozen source in the baseline tree and require a MOVE ==
  CONTROL FIRES: perturbed ArgusFeeLocker 4108fb3b… != eed954b52027…
== POSITIVE CONTROL 2: the hook, perturbed in the df5ddbb tree, must MOVE ==
  CONTROL FIRES: perturbed ArgusV4TaxHook 0d318dd1… != e6f21848…
```

**Both controls fire, so the nine IDENTICALs are a comparison and not a constant.** The gate
asked to distinguish *"a frozen contract moved"* from *"the prover is pinned to a point that
moved"*. On the pinned gate the answer is the first one, and it is attributable:

```
$ git log --oneline 637207a..HEAD -- contracts-ark/src/ArgusV4Portal.sol
f4a3889 v4: a price ceiling on the opening buy, because the supply cap was not one
8b180f3 v4: reach the dev buy's refusals with a venue that lies
5efe9c0 v4: the creator's opening buy, inside the launch transaction
7005d92 v4: a description on the launch, carried by the event      (+400 / −9)

$ git log --oneline df5ddbb..HEAD -- contracts-ark/src/ArgusV4TaxHook.sol
a60bf78 Hook: an opening tax, for the three seconds a bot has the pool to itself   (+100 / −6)
```

🔴 **All four commits that moved `ArgusV4Portal` are `feat/v4-devbuy-description` — the branch
that has not been through this program's audit gate.** `ArgusV4Portal` is one of the ten
contracts this repository's own gate calls frozen, and it moved by 400 lines. `ArgusV4TaxHook`
moved separately, by `arc-chain`'s own opening-tax commit, which is also what killed mutant
`MH7` (§4.2).

Neither move is caused by this branch. Both are on `arc-chain` and this branch inherits them.

### 5.2 The other frozen prover is red for the opposite reason

`tools/v4-portal-ceiling/prove-frozen-bytecode.sh` exits 1 on the union, reporting `ArgusV4TaxHook`,
`ArgusV4HookedSplitter` and `ArgusV4HookedLocker` all moved. It is pinned to the *ceiling
branch's* base `5ee4e36`. Run on **`arc-chain` alone it exits 1 with the same hashes** — so
this one is the second kind of red: **the prover is pinned to a point the mainline has moved
past**, not a contract this round moved. Its own control fires, so it is still measuring.

`tools/hooked-splitter/prove-frozen-bytecode.sh` is superseded by `audit-frozen-bytecode.sh`,
which says so in its own header. It was not run.

---

## 6. Size, headroom and launch gas on the union

Measured at the union tip with the repository's own `foundry.toml` (solc 0.8.24, optimizer
200 runs, cancun, default `bytecode_hash`), from `test_MEASURE_1a` / `test_MEASURE_2` at fork
pin 19,370,000.

| | brief's baseline | **UNION** | delta |
|---|---|---|---|
| `ArgusV4HookedPortal` runtime | 21,757 B | **23,603 B** | **+1,846** |
| EIP-170 headroom | 2,819 B | **973 B** | **−1,846 (−65%)** |
| hooked `launch()` fork gas | 2,452,831 | **2,535,053** | **+82,222** |

```
--- sizes (bytes) ---            --- launch gas ---
hook creation code       4641    hooked launch()                        2535053
hook runtime (deployed)  3744    unhooked launch() (frozen Portal)      1161176
splitter runtime        17079    delta                                  1373877
locker runtime           7745    Arc block gasLimit                    30000000
frozen v4 locker         5184    CREATE2 of the mined hook, alone        784148
splitter clone             45
portal runtime          23603
```

🔴 **`ArgusV4HookedPortal` has 973 bytes of EIP-170 headroom left — 4.0% of the limit.**
Several branches touched that contract and nobody had measured them together; this is what
they come to. That is not a failure, and it is not a lot of room. The next feature that
touches the Portal should be sized before it is written, not after.

---

## 7. A launch, end to end, on the merged tree

Mined a hook salt, launched, cranked a distribution, and followed the money. All on the fork
at pin 19,370,000; nothing broadcast.

```
[PASS] test_MEASURE_1b_hookSaltMining          --- hook salt mining, n = 8, p = 2^-14 ---
                                                 tries min 882  mean 19451  max 62627

[PASS] test_L1_launch_tokenIsCurrency0                             (gas: 9,031,786)
[PASS] test_D1_theTreasuryTakesTenPercentInKindAndTheCreatorIsPaidInQuote  (gas: 10,751,173)
[PASS] test_D2_aHoldersClaimableRisesFromZeroOutOfRealTaxRevenue          (gas: 10,800,855)
[PASS] test_Q3_theTreasuryCutIsExactlyTenPercentAtEveryAllocation         (gas: 38,370,771)

[PASS] test_MEASURE_7_trackerFunding
  --- tracker funding out of tax revenue ---     allocation [2000, 1000, 6000, 1000]
  totalDeposited      BEFORE 0   ->  AFTER 1,757,758 usdc6
  holder withdrawable BEFORE 0   ->  AFTER 1,743,989 usdc6

[PASS] test_MEASURE_5_nonDilution
  stranger earned at   0 bps tax 632        tax collected at   0 bps 0
  stranger earned at 900 bps tax 632        tax collected at 900 bps 634716589003939908057511
```

The salt mines off chain at the expected difficulty, the launch completes, the crank moves
real tax revenue into the reward tracker, a holder can withdraw 1,743,989 of the 1,757,758
deposited, the treasury takes exactly its 10% at every allocation, and an unrelated LP earns
the same at 0 bps and at 900 bps. **The union is not broken. It is red in four specific,
named places and correct everywhere else the suite reaches.**

---

## 8. 🔴 Item 5 — what the unaudited work can and cannot reach

`feat/v4-devbuy-description` is already an ancestor of `arc-chain` (0 commits ahead), so
"with and without the branch merged" was measured by **reverting its changes** rather than by
declining to merge them. Both sides were rebuilt with **`FOUNDRY_BYTECODE_HASH=none`**, because
solc's CBOR trailer carries an IPFS digest of the metadata — which hashes source *text* — so a
comment-only edit moves the last 32 bytes and a naive hash comparison returns a false positive.

### The premise, and where it fails

The premise was: *`ArgusV4Portal` is the hookless Portal, it is not a deploy target, therefore
the unaudited work cannot reach the shipping line.* **The first two clauses are true and the
conclusion is false**, because `ArgusV4Portal.sol` is not only a contract — it is where the
line's shared **types** are declared, and `ArgusV4HookedPortal` imports them:

```solidity
// src/ArgusV4HookedPortal.sol:11
import {
    IV4PoolManager, IV4PositionManagerPad, IV4StateView,
    IArgusV4LaunchToken, IPermit2, V4SwapParams, V4TokenMeta
} from "./ArgusV4Portal.sol";
```

Reverting `ArgusV4Portal.sol` to the frozen pin does not produce a "without" build at all:

```
Error (2904): Declaration "V4SwapParams" not found in "src/ArgusV4Portal.sol"
```

`V4SwapParams` is a type the dev-buy branch introduced. **The hooked line does not merely
coexist with the unaudited work; it does not compile without it.**

### The two measurements that draw the real boundary

**(a) The dev-buy LOGIC does not reach the shipping line.** Perturbed the dev-buy supply cap
inside `ArgusV4Portal._devBuy` — a runtime code path, no type touched — and rebuilt:

| contract | runtime | creation |
|---|---|---|
| `ArgusV4Portal` | ***MOVED*** | ***MOVED*** |
| `ArgusV4HookedPortal` | IDENTICAL | IDENTICAL |
| `ArgusV4TaxHook` | IDENTICAL | IDENTICAL |
| `ArgusV4HookedSplitter` | IDENTICAL | IDENTICAL |
| `ArgusV4HookedLocker` | IDENTICAL | IDENTICAL |

**The control fires** — the perturbed contract moves — so the four IDENTICALs are a comparison
and not a constant. (A first attempt at this control perturbed a *constructor* guard and
produced five IDENTICALs including `ArgusV4Portal` itself: constructor code lives in creation
bytecode, not runtime. That control was vacuous and was replaced rather than believed.)

**(b) The dev-buy TYPE SURFACE does reach it.** Removed the `description` field that
`7005d92` added to `V4TokenMeta`, and rebuilt:

| contract | runtime | length |
|---|---|---|
| `ArgusV4HookedPortal` | 🔴 ***MOVED*** | 23,521 → 23,513 (**−8 B**) |
| `ArgusV4Portal` | ***MOVED*** | 16,408 → 16,399 (−9 B) |
| `ArgusV4TaxHook` | IDENTICAL | 3,703 |
| `ArgusV4HookedSplitter` | IDENTICAL | 17,038 |
| `ArgusV4HookedLocker` | IDENTICAL | 7,704 |

*(lengths with `bytecode_hash=none`, which is ~53 B shorter than the shipped build)*

### What a client auditor should take from this

- **The 400 lines of unaudited dev-buy *logic* are not in the shipping contract.** Proven, with
  a firing control, not asserted.
- **Eight bytes of the shipping contract are there because of the unaudited branch** — the
  `V4TokenMeta.description` field, which `ArgusV4HookedPortal` re-emits in `_emitCreated`.
  `ArgusV4HookedPortal`'s bytecode is **not** identical with and without that branch.
- **`ArgusV4TaxHook`, `ArgusV4HookedSplitter` and `ArgusV4HookedLocker` are untouched by it.**
  Three of the four hooked contracts are clean of it entirely.
- **A frozen contract moved.** `ArgusV4Portal` is on the ten-contract frozen list and the
  unaudited branch moved it by 400 lines (§5.1).

By the criterion as written — *"runtime bytecode must be IDENTICAL … and no frozen contract may
move"* — **both halves fail, and this is a blocking finding.** By what the criterion was
reaching for — *can unaudited logic execute on the shipping line* — the answer is no, and the
exposure is one struct field on an event, plus a type the line now depends on. Those are
different sizes of problem and the client should be told which one they have.

**Two things the round did not and could not establish**, and both matter before this ships:
the dev-buy work is also *ported into* `ArgusV4HookedPortal` on `arc-chain`
(`80925df`, `src/libraries/ArgusV4DevBuy.sol`) — that port is `arc-chain`'s own work, was not
in scope here, and is not covered by any measurement above; and `ArgusV4TaxHook`'s opening tax
(`a60bf78`) moved the hook past its audited build with its only mutant silently dead.

---

## 9. Known, met, and not repaired

- **`prove-ordering-census.mjs` is dead.** `EXPECT_CONTRACTS = "10"` at line 37 against a tree
  of 14 and a Makefile that passes `--expect-contracts 14`. Every case errors including the
  unmutated baseline: `FAIL BASE expect GREEN got ERROR(2)`, `0/7 cases behaved as required`,
  and `make prove` exits 1 on its second step. Confirmed exactly as briefed.
- **Fourteen of fifteen JavaScript RPC fakes in the keeper suite are not artifact-derived.**
  Not re-measured. `keeper.test.mjs` is 55/55 and `prove-guards.mjs` is 27/27 on the union;
  both numbers should be read with that limit attached.
- **`tools/hooked-line/prove-restore-safety.sh` exits 1, and the property it guards holds.** All
  three cases report `RESTORED` — the harness does put the tree back after a crash, a signal and
  a normal exit — and its control fires. What fails is the harness's own assertion about *which*
  trap fired: it expects `TRAP=uncaughtException` / `TRAP=SIGINT` / `TRAP=exit` and reads an empty
  string in all three. **`arc-chain` alone produces byte-identical output**, so this is a
  pre-existing broken self-check on a working guard, not a restore failure. Not repaired.
- `tools/hooked-splitter/prove-frozen-bytecode.sh` is superseded by `audit-frozen-bytecode.sh`
  per its own header, and was not run.

---

## 10. 🔴 What is true of the merged tree that was not true of any branch alone

This is the only section that could not have been written by a previous round.

**1. Two branches independently fixed the same defect and disagreed about the answer.** Both
`arc-chain` and PR #24 set out to stop the two dividend guards sharing `InvalidConfig`'s four
bytes. `arc-chain` split one guard and named it `TrackerStranded`; PR #24 split *both* and
named that one `RewardTrackerWithoutDividend`. Each branch's tests, mutants and reports are
internally consistent and green. Only the union contains the disagreement, and only the union
could contain it. **The merged tree is the first place where the F-1 guard has its own
selector *and* the mainline's name for F-11 survives** — a state neither branch shipped.

**2. Three branches are green alone and red on the union, from one cause.** `arc-chain` changed
two signatures — `ArgusV4HookedPortal`'s constructor 9 → 10 arguments and `V4TokenMeta` 4 → 5
fields — under branches that predate them. PR #23 will not compile (§3), PR #22's
`VerifyA1Sweep` fails (§4.1), and PR #22's `prove-q2-numerator.sh` control arm silently
produces nothing (§4.4). **Git raised no conflict for any of the three**, because two involve
new files and the third involves a script that reconstructs an old tree at runtime. A branch
that adds files and a mainline that changes signatures do not collide in a merge; they collide
in a compiler, and only if someone runs one.

**3. Two of this line's instruments have been dead on the mainline and no branch could see it.**
`MH7`'s anchor stopped matching when `arc-chain` renamed `taxBps` to `rate`, and `MS5`'s
`test_W6` stopped reaching its defect when `arc-chain`'s dev-buy port moved the fixture around
it. **Both anchors still match, and both mutants still pass, on all three branch tips and on
the shared base** — which is precisely why three separate rounds reported 44/44 and 49/49 in
good faith. The union is the first tree where the mainline's changes and the branches'
harnesses were in the same place at the same time. Confirmed by re-running `--only=MS5,MH7`
against `arc-chain` alone: `0/2 cases proved the guard`.

**4. `make verify` does not pass on the mainline, and the last branch to claim it did was
telling the truth at the time.** PR #22 reported `make verify` exit 0. `arc-chain` alone now
exits 2, with 42 unexamined census paths against a pin of 41 — and the 42nd is
`ArgusV4Portal.launch (via:_devBuy)`, added by the unaudited branch, whose landing never raised
the pin. Only a tree carrying both the branch's claim and the mainline's state shows that the
claim has expired.

**5. The frozen set is not frozen, and the branch that broke it is the one nobody audited.**
`ArgusV4Portal` moved 400 lines past the pin, in four commits all belonging to
`feat/v4-devbuy-description`; `ArgusV4TaxHook` moved 100 lines past its audited build. Each
branch measured the frozen gate against its own base and saw its own contribution, which was
nothing. Only against a fixed pin, on a tree carrying every branch, does the gate answer the
question it was built to answer — and PR #26, which landed *during* this round, is what made
that pin fixed. Without it this gate would have read 9/10 and told the reader nothing about
whose fault it was.

**6. The headroom is 973 bytes.** Every branch that touched `ArgusV4HookedPortal` measured its
own increment against its own base and each was affordable. Together they are 1,846 bytes, and
they leave 4.0% of EIP-170. **No branch was wrong and the total is still the number that
matters.** This is the plainest thing in the round that arithmetic on branch reports could not
have produced.

---

## 11. Reproduce

```bash
git checkout close/v4-hooked-line          # eccd1f9
export ARC_RPC_URL=https://rpc.arc-scan.org

forge test --no-match-path 'test/fork/*'                     # 578 / 0
forge test --match-path 'test/fork/*' -j 4                   # 769 / 1  (VerifyA1Sweep, §4.1)
make census                                                  # 0 violations, exit 2 (§4.3)
node tools/hooked-line/prove-hooked-mutants.mjs              # 60/62 (§4.2)
bash tools/hooked-splitter/audit-frozen-bytecode.sh          # 9/10, exit 1 (§5.1)
forge test --match-path 'test/fork/ArgusV4HookedMeasure.t.sol' \
           --match-test 'test_MEASURE_1a|test_MEASURE_2' -vv # size + launch gas (§6)

# B-1, preserved:
git checkout close/v4-hooked-line-with-23-BROKEN   # c99e8a8 — merged, resolved, does not compile
```

`-j 4` on the fork suite is the Makefile's own flag and the reason this round saw zero
rate-limit responses on a cold-ish cache. Verify any failure twice before believing it: check
for `gas: 0`, `cf-ray` and `edge_rate_limited` first, and re-run denied suites at `--threads 2`.
