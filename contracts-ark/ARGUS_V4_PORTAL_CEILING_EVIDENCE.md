# The guard stays; every number and every claim under it has been replaced by one that can be re-run

**Branch:** `remediate/v4-portal-ceiling-evidence`, one commit off
`remediate/v4-portal-treasury-ceiling` @ **`1d4f25e`** (tip confirmed before branching).
**Nothing was broadcast on any network.** Fork pin 19,370,000 throughout. `ArgusV4HookedSplitter.sol`
was not opened. `forge fmt` was not run.

This round implements the findings of `VERIFY_V4_PORTAL_TREASURY_CEILING.md`
(`verify/v4-portal-treasury-ceiling` @ `039101f`), whose verdict was **"the guard is right, the
evidence for it is not."** The guard is unchanged in behaviour. What changed is everything that
argued for it.

**The one-line summary of why this matters more than a comment fix:** the retracted figure was not
merely unreproducible — **this repository was already contradicting it in every unit run**, and
nobody compared the two. See §1.4.

---

## 0. What moved

| file | why |
|---|---|
| `src/ArgusV4HookedPortal.sol` | two named errors declared and used; the F-11 justification rewritten; the gas figures replaced |
| `test/fork/AuditV4HookedPortal.t.sol` | the committed instrument (6 tests); 4 selector expectations; the stale `[1, 1000]`; the stale gas figure in `test_F11`'s natspec |
| `test/fork/ArgusV4HookedLine.t.sol` | **one line.** `test_D3b` expected `InvalidConfig`; splitting the error would have turned it red. Disclosed below. |
| `tools/hooked-line/mutants.json` | MP7/MP15/MP16 anchors repaired for the rename; MP17–MP20 added |
| `tools/hooked-line/prove-hooked-mutants.mjs` | the audit suite added to the sha-verified pristine set, because MP19/MP20 mutate an instrument rather than a contract |

🔴 **TWO FILES BEYOND THE STATED SCOPE, BOTH FORCED, BOTH NAMED RATHER THAN ABSORBED.** The brief
said `ArgusV4HookedPortal.sol` and the one test file. Item 3 (split the error) makes
`ArgusV4HookedLine.t.sol:1182` fail — it is the only `InvalidConfig` expectation for either guard
outside the audit file, verified by grepping every test — so the choice was a one-line edit or a red
suite. The prover change is one line plus a comment and it *strengthens* restore safety on the file
the new mutants edit. Neither is a src change and neither is discretionary.

---

## 1. 🔴 The gas figure: 9,518 → **29,519–37,919**, and the instrument is now in the repository

### 1.1 Both shapes, measured side by side on the same launches

`AuditHookedPortalStrandedCostTest` (`test/fork/AuditV4HookedPortal.t.sol`), the readings this round
recorded, and beside them the readings the SAME committed test gives under **forge 1.5.1-stable**
(`b0a9dd9`) during integration onto `arc-chain`:

| shape | stranded tracker | no tracker | **surcharge** | ratio |
|---|---|---|---|---|
| **COOLED** — `vm.cool` before the meter; what a standalone transaction pays (`test_V1a`) *as recorded* | **51,703** | **13,784** | **37,919** | 3.75x |
| **COOLED** — same test, forge 1.5.1-stable | **37,703** | **8,184** | **29,519** | 4.61x |
| **UNCOOLED** — a repeat transfer, same two parties, one transaction (`test_V1b`) — *identical on both* | 13,703 | 4,184 | 9,519 | 3.27x |
| *the retracted natspec figure, for comparison* | *13,702* | *4,184* | *9,518* | *3.3x* |

Execution gas from `gasleft()` deltas — no 21,000 intrinsic, no calldata. The intrinsic cancels in a
difference, so the surcharge is the same whether framed as execution or whole-transaction gas. The
*ratio* is not, and it must be labelled. ⚠️ **Fork gas, not live gas** — `ArcNativeUsdcShim` is
value-honest against the real `0x3600` and diverges 2.67x on gas.

**The natspec now states the band, 29,519 to 37,919, with both shapes and both toolchains beside it**,
because a digit written into `ArgusV4HookedPortal.sol` can never be corrected. §1.3 is why.

### 1.2 The retracted figure is explained, not merely disputed

The uncooled arm reproduces it **to within one gas on the stranded leg and exactly on the clean leg**,
and it does so on both toolchains. That identifies what the deleted probe measured: a second transfer
between the same two parties inside one transaction, where both balance slots and both share slots are
already dirty and each `SSTORE` costs 100 instead of 2,900.

🔴 **And here is why it survived a review.** The retracted table was **internally consistent** — a
correct measurement of the wrong transaction shape. Its 3.27x ratio sits in the same neighbourhood as
the true 3.75x-to-4.61x, its columns are in the right order, and nothing about a single column says
which shape produced it. A number that is the correct answer to a different question is the hardest
kind to catch by reading, which is why the remedy here is an instrument that meters BOTH shapes side
by side and ships with the guard, rather than a better number.

*(An earlier draft of this section argued the error hid because `13,703` is within 81 gas of `13,784`.
That coincidence is real on the authoring toolchain and absent on forge 1.5.1, where the clean cooled
arm is 8,184. It has been withdrawn from both this report and the natspec for the same reason the
9,518 was: it does not reproduce.)*

### 1.3 🔴 Three independent fixtures agree — and what they agree on moves with `vm.cool`

| instrument | stranded | clean | surcharge | forge 1.5.1-stable |
|---|---|---|---|---|
| **this round**, real Portal launches on a fork (`test_V1a`) | 51,703 | 13,784 | **37,919** | 37,703 / 8,184 = **29,519** |
| `measure/stale-config-cost` @ `19190da`, a directly-cloned token, no Portal | 53,616 | 15,697 | **37,919** | 39,616 / 10,097 = **29,519** |
| `test_F3a_theSurchargeReproduces`, unit, mock harness, no `vm.cool` at all | 61,466 | 26,047 | **35,419** | 61,466 / 26,047 = **35,419** |

Read this table twice, because it says two things and both matter.

**The claim this round made is TRUE.** The absolute columns differ by fixture; the delta does not. Two
instruments that share no code, no fixture and no launch path agree **to the gas** — and they agree to
the gas *again* on a second toolchain, at a different value. That is the signature of a property of
`ArgusV4LaunchToken._update` rather than of any rig, and it is exactly what this round set out to show.

**And the value they agree on is not a constant.** `measure/stale-config-cost` was re-run at `19190da`
**as committed**, under forge 1.5.1-stable, against the same pin: it prints **29,519**, not the 37,919
its own document records — at 2, 50 and 200 holders, and at both of its pins, so `test_Z1` and
`test_M3` still hold, just at the other value. Its `test_C1` control (a funded tracker costs 85,517
more) reproduces **exactly**. The whole shift is confined to readings taken through `vm.cool`: every
figure in this line measured WITHOUT it — `test_V1b`'s 13,703 / 4,184 / 9,519 and `test_F3a`'s
61,466 / 26,047 / 35,419 — reproduces to the gas on both binaries. Cooled readings sit a flat 8,400
lower on the delta (5,600 on the clean column, 14,000 on the stranded), in both fixtures alike.

So the cheatcode is the only variable, and the consequence is the one the previous round reached by a
weaker route: **no single digit for the cooled surcharge is safe to carve into a contract with no
upgrade path.** The band is. The instrument is. `test_V1a`'s assertions were therefore widened from
`clean > 10_000` / `35_000 < surcharge < 41_000` to `clean > 6_000` / `25_000 < surcharge < 41_000`,
which admits both observed toolchains and nothing else: the dirty shape (9,519 on a 4,184 base) falls
under the floors and a leaked first-touch premium (49,419 measured) over the ceiling. MP17 and MP18
still kill.

### 1.4 🔴 The repository had already refuted the number, in a test that runs in every `make verify`

`test/unit/RemediateFindings.t.sol:233` has been printing

```
transfer WITH a tracker    : 61466
transfer WITHOUT a tracker : 26047
permanent surcharge        : 35419
```

on every unit run, **and its floor is `assertGt(surcharge, 10_000)` — which the retracted 9,518 would
have failed.** So the wrong figure was not only unreproducible; it was contradicted by a green,
committed, console-logging test in the same tree. **Nothing compared them, because nothing was asked
to.** This is the sharper form of the finding: the gap was not measurement, it was that a natspec
number and a test number were never required to be the same number.

### 1.5 The instrument, and what makes it load-bearing

`_meter(token, from, to, amt, cooled)` (`:1779`) is the whole experiment: it cools the token and the
tracker, re-warms only the token *account* (a real transaction has already warmed `tx.to`), then
meters one transfer. It carries its own positive control — **a transfer that moved nothing still
returns a gas number, and it would be the wrong one**, so the meter asserts the recipient's balance
rose by exactly `amt` before returning.

Six tests, each with a control that can fail:

| test | what it establishes |
|---|---|
| `test_V1a` | the cooled surcharge, banded `(25,000, 41,000)`; and `clean > 6,000`, the assertion the retracted 4,184 fails. Both bounds were widened during integration onto `arc-chain` so the band admits both observed `vm.cool` implementations without admitting either wrong shape - see §1.3 |
| `test_V1b` | the dirty-slot shape held where a reader can see it; `clean < 6,000`, `surcharge < 20,000` |
| `test_V2` | the premise — §2 |
| `test_V3` | the refusal's cost and its four bytes — §3 |
| `test_V3_control` | the same launch succeeds after `setConfig(NONE)`, so V-3's number is the guard's cost and not a broken fixture |
| `test_V1_control` | `dividendBps` never reaches the token, so the metered token *is* the one a refused launch would have produced |

🔴 **`test_V1_control` is the one that keeps this honest.** The guard now forbids the exact shape being
measured, so the metered token comes from a `dividendBps = 1` launch — the refused shape's nearest
legal neighbour. That is faithful only because the dividend slider is a splitter input and never
reaches the token; the control proves it by launching at 1 bp and at 3000 bp, showing identical token
wiring beside splitters 3,000 bps apart, with a `NONE` launch as the negative case.

---

## 2. 🔴 The premise: "guaranteed will never be funded" was false. Replaced with the true, narrower one

**What the natspec used to claim:** the guard refuses "a launch that clones a tracker it has just
guaranteed will never be funded."

**Why that is false.** `ArgusV4RewardTracker.deposit(uint256)` (`:486`) and `syncDeposit()` (`:510`)
are `external` with **no access control** — anyone may fund any tracker — and the `DEPLOY_V4.md` this
branch imported names exactly those two calls as **the** funding model for the v4 line (§8.2). The
verify round launched the refused shape on pre-guard source, funded it from a third party, and a
holder was paid and withdrew.

**That measurement is now committed.** `test_V2` (`:1919`): a third party deposits 500 USDC into the
tracker of a `dividendBps = 1` launch, and the holder claims **449.999999 USDC** — their whole 90%
share — **verified against the holder's balance, not against `withdrawableOf`**, because that view
re-implements the settle arithmetic on its own line rather than calling it.

*(The verify round reported 499.499999; that was a different share split in a throwaway fixture. The
committed number is 449.999999 and the natspec now cites the committed one. Same discipline as §3.)*

**What the natspec says now:**

> `dividendBps == 0` means **THE SPLITTER** will never fund it. The launch would then emit
> `FeeConfigured` — the permanent, never-amended fee configuration every indexer and front end reads —
> carrying a reward tracker beside a zero dividend, advertising a holder-reward stream that this
> launch's own revenue path does not feed. **That is a creator-facing misrepresentation, not an
> impossibility, and it is what earns the bytes.**

**And it names the trade rather than hiding it.** A project paying holder rewards out of off-chain
revenue is a coherent product, and this guard refuses its natural shape. The comment says so, says a
third party can fund such a tracker, and says the remedy is **one basis point** — which `test_F11c`
proves launches against the same tracker, and which nobody had written down anywhere before this round.

Two further overstatements in the same block were corrected while rewriting it, both of them the same
class as the premise:

- **"MEASURED REACHABLE … by TWO paths"** → there is **one** reachability condition,
  `configOf[creator].mode != NONE`, which is the only thing `_wireRewards` reads, with **two
  populations** reaching it. Path A and Path B are two narratives over one predicate. The distinction
  that survives, and the one a front end needs, is that **a creator needs no prior launch to be
  caught** — the affected population is not "repeat launchers".
- **Path B said `setConfig(QUOTE)` while the branch report said `IN_KIND`.** Both reach it; the
  comment now names both.

---

## 3. 🔴 The error is split. Two selectors, opposite fixes, zero runtime bytes

Both guards reverted bare `InvalidConfig()` — four bytes shared with **eleven** other conditions on
this contract, including the guard for the *opposite* misconfiguration. They are the two halves of one
biconditional (`configOf[creator].mode != NONE ⟺ dividendBps != 0`), so a caller who reads the wrong
one moves the slider in the wrong direction.

**And the cost of guessing is measured, and committed.** `test_V3`: the refused launch burns
**most of a launch — about 72%** of what a successful one costs (`test_MEASURE_2`): 1,748,791 against
2,452,831 as recorded here, and 1,830,129 against 2,535,053 on `arc-chain` under forge 1.5.1, the
absolute moving with everything upstream of the guard while the ratio does not — and returns
**four bytes with no argument.** The creator has already paid for off-chain hook mining by then.

*(The verify round measured 1,750,876 for this from a throwaway probe. The committed instrument gives
1,748,791 on its own fixture and 1,830,129 on `arc-chain`, which carries a dev buy this round did not,
and **the natspec now quotes both against their launch totals rather than a single digit.** Publishing
the un-runnable one would have been this round's own defect, committed in the act of fixing it, and
publishing either committed one alone would have repeated the narrower version of the same mistake.)*

| error | selector | condition | **what a front end should tell the creator** |
|---|---|---|---|
| `DividendWithoutRewardTracker()` | `0xf44fdf02` | `dividendBps != 0` and the token cloned no tracker | *"You allocated a share to holder rewards but have no reward mode set."* Offer **`ArgusV4LaunchConfig.setConfig(QUOTE or IN_KIND)`** as a transaction, **or** move the dividend slider to 0 and give those basis points to another bucket. |
| `RewardTrackerWithoutDividend()` | `0xabec626d` | `dividendBps == 0` and the token cloned one | *"You have a reward mode set but allocated holder rewards nothing."* Offer **`ArgusV4LaunchConfig.setConfig(NONE)`** as a transaction, **or** — for a project that funds its tracker from off-chain revenue — set the dividend to **at least 1 basis point**, which launches. |
| *(was)* `InvalidConfig()` | `0x35be3ac8` | 12 sites before the split, **10 after**, all unchanged | — |

**The two-step config UI `DEPLOY_V4.md` §8.1 already required is still required, and still not
sufficient**: the front end must cross-check `(mode != NONE) == (dividendBps != 0)` before enabling
the launch button. The named errors are the *fallback* for a creator who gets past the pre-check —
they are not a substitute for it, because 1.75M gas is spent before either fires.

### The cost, reported as asked

🔴 **Zero runtime bytes.** Two new errors, two natspec blocks, ~90 new comment lines:

| | `1d4f25e` (base) | this commit | delta |
|---|---|---|---|
| runtime | 21,757 | **21,757** | **0** |
| **runtime margin (EIP-170)** | 2,819 | **2,819** | **0** |
| initcode | 23,400 | **23,400** | **0** |

The brief asked to say so if the errors cost more than expected. They cost **less**: a `revert Foo()`
with no arguments is `PUSH4 <selector>` plus a 4-byte revert, so swapping one selector for another is
byte-for-byte identical, and comments are free. **The 2,819 bytes everything else queued on this
contract is competing for are untouched.**

---

## 4. The stale bound

`test/fork/AuditV4HookedPortal.t.sol:437` — `` The bound is now `[1, 1000]` `` → `` `[1, 3000]` ``.
Left by the commit that widened the bound and renamed `test_F2c` two functions below it. Nothing could
have caught it: `RemediateNatspec.test_R4` reads branch-owned test sources but only looks for
line-number citations into the tracker.

⚠️ The `` `[1, 1000]` `` at `src/ArgusV4HookedPortal.sol:489` is **not** stale and was left alone — it
is a deliberate reference to the old bound inside the argument about what widening costs.

---

## 5. Size and launch gas, both deltas

| | baseline `1d4f25e` | this commit | delta |
|---|---|---|---|
| `ArgusV4HookedPortal` runtime | 21,757 B | 21,757 B | **0** |
| runtime margin | 2,819 B | 2,819 B | **0** |
| initcode | 23,400 B | 23,400 B | **0** |
| `test_MEASURE_2` hooked `launch()` | 2,452,831 | **2,452,831** | **0** |
| unhooked `launch()`, same run | 1,158,996 | 1,158,996 | 0 |

Both zero, and both were re-measured after every edit rather than at the end.

🔴 **RE-MEASURED ON `arc-chain`, WHICH HAS 973 BYTES OF MARGIN AND NOT 2,819.** Every figure in this
table was taken against `1d4f25e`, before the dev buy and the anti-snipe window landed, and "zero added
bytes" measured with 2,819 bytes of slack is not evidence about what the optimizer does with 973. It
does the same thing: on the integrated tree `ArgusV4HookedPortal` is **23,603 bytes at 973 of margin**,
byte-identical to `arc-chain` before this merge, so the second selector still costs nothing at the
headroom that actually binds. Launch gas there is 2,535,053 rather than 2,452,831, because `arc-chain`
carries a dev buy this round was not measuring against.

⚠️ `ArgusV4HookedPortalHarness`, a test-only contract, builds at **13 bytes** of EIP-170 margin on that
tree. It compiles and every suite passes, but whoever adds the next thing to the hooked line should
know it is there before they wonder why a harness stopped deploying.

---

## 6. Mutation table — 45 → 49, all four new ones load-bearing

`node tools/hooked-line/prove-hooked-mutants.mjs` at this commit: **`49/49 cases proved the guard`**,
`FINAL: git reports no tracked file modified`.

| id | mutation | must go RED | held GREEN | result |
|---|---|---|---|---|
| **MP17** | the **F-1** guard reverts `RewardTrackerWithoutDividend` — still refuses the right condition, names the opposite one | `test_F1`, `test_F1c` | `test_F1_control_theSameLaunchWithoutADividendSucceeds` | **ok — 2 red, 1 green** |
| **MP18** | the **F-11** guard reverts `DividendWithoutRewardTracker` — the mirror of MP17 | `test_F11`, `test_V3` | `test_F11c`, `test_V3_control` | **ok — 2 red, 2 green** |
| **MP19** | `vm.cool` removed from `_meter` — **the instrument, broken exactly the way it was originally broken** | `test_V1a` | `test_V1b`, `test_V1_control` | **ok — 1 red, 2 green** |
| **MP20** | cooling forced ON in `_meter` — the wrong-shape arm silently becomes a copy of the right-shape one | `test_V1b` | `test_V1a`, `test_V1_control` | **ok — 1 red, 2 green** |

**MP17/MP18 are the mutants the split bought.** A mutant that *removes* a guard is caught by anything.
These leave both guards in place, refusing the right condition, at the right value, under the wrong
name — and **only a test that asserts which four bytes came back can see it.** Before this round no
such test existed and neither mutant would have been expressible.

**MP19/MP20 are a pair on purpose.** MP19 alone proves cooling matters to `test_V1a`; MP20 proves the
uncooled arm is not a decoration that would silently agree with the cooled one. A pair of arms that
cannot be told apart is not a pair.

**MP7, MP15 and MP16 anchor on the renamed reverts** and were repaired in the same commit; all three
still print `ok` with their original reds and greens.

🔴 **The prover now sha-verifies the audit suite too.** MP19/MP20 mutate a test file. `apply()` always
worked on any path and the emergency sweep already covered `test/fork`, but the *pristine* check —
the one that catches a restore that silently did not happen — covered only `src/`. One line closes it,
and the run above confirms it fires: the file's hash moves during MP19/MP20 and is verified back.

---

## 7. Gates

| gate | baseline | at this commit | **integrated onto `arc-chain`** |
|---|---|---|---|
| `forge test --no-match-path 'test/fork/*'` | 576 / 0 | **576 / 0** | **578 / 0** |
| `forge test --match-path 'test/fork/*'` | 522 / 0 | **528 / 0** (+6, the six new tests) | **752 / 0** (746 + the same 6), `-j 1` |
| `make census` | 0 violations, pins 14 / 41 | **0 violations, pins 14 / 41, both unmoved** | **0 violations; untested reads 42 against a pin of 41** |
| `make verify` | exit 0 | **exit 0** | fails on that census pin |
| `node tools/hooked-line/prove-hooked-mutants.mjs` | 45 cases | **49/49** | **7/7 on `--only=MP7,MP15,MP16,MP17,MP18,MP19,MP20`** |
| `node tools/remediate-v4-token/prove-tests-go-red.mjs` | 12/12 | **12/12** | not re-run |

🔴 **THE CENSUS ROW IS NOT THIS ROUND'S DOING AND WAS CHECKED RATHER THAN ASSUMED.** `arc-chain` at
`c43d848`, the commit this branch was cut from and BEFORE any of #24 was applied, reports the same
`REACHED 151 PATHS AND COULD NOT EXAMINE 42 OF THEM, EXPECTED 41` with zero violations. The extra path
is `ArgusV4Portal.launch (via:_devBuy)`, which arrived with the dev buy. `make verify` therefore does
not exit 0 on `arc-chain` today, for a reason that predates this merge, and whoever moves the pin should
move it there rather than here.

**The frozen set, by source hash rather than by bytecode** — a compiler or a build flag cannot fool it.
All ten frozen contracts are **IDENTICAL to `origin/arc-chain`**: `ArgusV4Portal`, `ArgusV4FeeLocker`,
`ArgusV4LaunchToken`, `ArgusV4RewardTracker`, `ArgusV4LaunchConfig`, `ArgusTaxToken`, `ArgusPortal`,
`ArgusTaxProcessor`, `ArgusDividendTracker`, `ArgusFeeLocker`.

**Against the branch base `1d4f25e`, every file under `src/` is byte-identical except
`ArgusV4HookedPortal.sol`.** `ArgusV4HookedSplitter.sol` was not opened.

---

## 8. What this round found and did not fix

| id | finding | status |
|---|---|---|
| **E-1** 🔴 | **`make prove`'s first half has been dead since the hooked line landed.** `tools/remediate-v4-token/prove-ordering-census.mjs:37` pins `EXPECT_CONTRACTS = "10"` while the tree has **14** and the `Makefile` passes 14. The census hard-errors on the mismatch, so **all 7 cases report `ERROR(2)` including `BASE`, the unmutated tree**. Measured directly: `--expect-contracts 10` exits 2, `--expect-contracts 14` exits 0. **Pre-existing — the constant is identical at `1d4f25e`** — and outside this round's scope. A second dead instrument, found the same way as the first. | **reported, not fixed** |
| **E-2** ⚠️ | **One fork run reported 1 failure; two immediate re-runs reported 528/0.** No failing test name was captured. Consistent with the RPC-throttling class the brief warns about (a 429 is indistinguishable from a red suite in the summary line). Recorded rather than dismissed: **the green result is two runs, the red one is one.** | **flagged** |
| **V-7** ⚠️ | The `[1, 3000]` widening's stated mitigation — a deploy script asserting the exact intended value — **does not exist on any branch.** | deploy-script round |
| **V-8** ⚠️ | Whether the hooked line shares the hookless line's `ArgusV4LaunchConfig` is unrecorded, and it decides the day-1 population of the new refusal. | deploy-script round, per the brief |
| — ⚠️ | The mutant runner is still not wired into `make verify`. Pre-existing; the 49 cases run only when a person types the command. | unchanged |

**COUNT THE INSTANCES.** `DEPLOY_V4.md` §1 records no v4 address on Arc, so there is **no
`ArgusV4LaunchConfig` deployed, no stored config, and n = 0 creators affected by either named error
today.** Everything above is prospective. The day-1 population turns on V-8.

---

## 9. What I ran

- Full unit and fork suites at `1d4f25e` before any edit and at the tip after; `forge build --sizes`
  and `test_MEASURE_2` at both, plus after each individual edit.
- `node tools/hooked-line/prove-hooked-mutants.mjs` twice — once on the dirty tree (48/49, the single
  "failure" being its own final git-dirty check firing on uncommitted work) and once at the commit
  (**49/49**, `git reports no tracked file modified`).
- `node tools/remediate-v4-token/prove-tests-go-red.mjs` (12/12) and
  `prove-ordering-census.mjs` (0/7 — E-1).
- A throwaway worktree at `1d4f25e` to confirm E-1 predates this round; removed.
- Source-hash comparison of the ten frozen contracts against `origin/arc-chain`, and of all 22 `src/`
  files against `1d4f25e`.
- `forge fmt` was **not** run. Foundry's default parallelism was used on a warm clone; no 429s were
  observed except possibly E-2.

**Every number in the Portal's natspec is now produced by a test that is committed on this branch.**
That is the whole of what this round bought: the cooled band by `test_V1a`, `13,703 / 4,184` by
`test_V1b`, `449.999999` by `test_V2`, the refusal cost and its ratio by `test_V3` against
`test_MEASURE_2`. There is no figure left in that file whose measurement a reader cannot re-run, and
where re-running it gives a different integer the file says so and gives the band.
