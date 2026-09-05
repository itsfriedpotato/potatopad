# Verification — `ArgusV4Portal.sol`, against the remediation and the audit

**Subject:** `remediate/v4-portal` = `55ce771`, and the three documents behind it.
**Branch:** `verify/v4-portal`, cut from `55ce771`.
**Chain:** Arc mainnet 5042, `https://rpc.arc-scan.org`. All fork suites `--threads 1`.
**Nothing was deployed to any chain. Every on-chain line below is an `eth_call` or a fork.**
**`contracts-ark/src/` was not modified.** It was rewritten transiently by three mutation runners,
each of which restores from its own backup in a `finally` block; the hash is re-checked below and
after every run in this document.

Chain of custody, read before anything was touched:

```
feat/v4-portal        2a6f977   the build            V4_PORTAL_REPORT.md
audit/v4-portal       f0885f1   the audit            AUDIT_V4_PORTAL.md   (three findings)
remediate/v4-portal   55ce771   the remediation      V4_PORTAL_REMEDIATION.md
```

🔴 **`audit/v4-portal` and `remediate/v4-portal` are SIBLINGS, both cut from `2a6f977` — the
remediation is not a descendant of the audit, and `AUDIT_V4_PORTAL.md` DOES NOT EXIST on this
branch.** The remediation says so and says why (it committed the audit's five test suites instead).
It matters for the PR: the finding document the PR body cites is on a branch the PR will not carry.

---

## VERDICT

The two lines of contract change are correct, the F3 anchor is placed where the remediation says and
for the reason it gives, the FDV replacement instrument is sound arithmetic that can fail four ways,
and the mutation headline re-derives to the digit. **Every material number in all three documents
reproduced, most of them by a different route than the one that produced them.**

**Three things did not survive.**

**The canary harness is defeated again, and this time silently.** The remediation replaced a gate
that closed the START of a run with a control that runs in the same forge invocation as each
mutant — but forge runs that control **LAST**, in every one of the eight selector combinations the
harness uses. So the environment is measured *after* the subject has already been scored, and a
fault confined to the subject's window is invisible. Demonstrated end to end: a mutant that **nothing
can kill** is reported `KILLED (expected KILLED) as expected`, `canary: GREEN`, **exit 0**, with no
flag and no `ENV_FAULT`. That is the original defect's exact signature — score-improving and
silent — three generations along.

**The F3 anchor is not "self-anchoring".** It reads `totalSupply()`, which is a self-report by the
same contract whose honesty is the question. A clone target that reports the number it was asked for
and credits ten times that to the creator **launches against the fixed Portal**, with the curve
holding **909 bps** of what actually circulates — the audit's own F3 number, reproduced *after* the
fix said to close it. Severity is unchanged (it is still a deploy-time `tokenImpl` choice), but the
sentence is wrong and it is in the shipped natspec.

**The corrected FDV bound inherited the original's scope error.** R1 publishes "**THE BOUND IS
`spacing/2 + 1` = 101 TICKS, OPEN**" with no qualification, and instructs another codebase to carry
it. Over the space `launch` actually admits, **2.20% of a geometric sweep exceeds 101 ticks, worst
5,305.73** — the mechanism the audit itself documented in E.5 and the correction dropped. The audit's
E.5 point reproduces to the digit here.

**And one thing neither document says: the 101 is one comparison operator.** `r <= -spacing / 2` →
`r < -spacing / 2` removes the overrun entirely — measured in an independent model (worst error
100.981110 → 99.821547 on the report's own grid; 200,000 realistic-band points, sup 99.999842, zero
over 100) **and on chain** (that mutation turns `test_L7`'s reachability control red because *no*
launch in its sweep exceeds 100 any more). Both documents present 101 as a property of the maths.
**It is a property of one character. I am NOT recommending the change** — see V4.

**Ship-blocking: none of it.** No finding here is a fund-loss path, and I found none. The three
audit findings are genuinely closed to the extent their fixes can close them.

---

## FINDINGS

| | | |
|---|---|---|
| **V1** | HIGH (instrument) | The canary runs LAST. The harness is defeated a third time — silently, score-improvingly, exit 0 |
| **V2** | MEDIUM (claim) | The anchor is not self-anchoring: a lying `totalSupply()` launches at 909 bps after the fix |
| **V3** | MEDIUM (measurement) | R1's corrected bound is unqualified and false over the admitted space, by the audit's own E.5 mechanism |
| **V4** | LOW (record) | The `spacing/2 + 1` bound is one comparison operator, not a law. Proved in a model and on chain |
| **V5** | LOW (coverage) | The audit's 30 tests are zero regression coverage for the fix they caused; 12 of 25 fork and 12 of 14 unit tests kill nothing |
| **V6** | LOW (accuracy) | Five counts and citations in the remediation do not resolve against the tree it ships |
| **V7** | INFO | The anchor introduces a NEW refusal — a token that burns on transfer to `0x…dEaD` — which the seam's declared requirements do not name |

---

# A. THE HARNESS

## A.1 The defeat

### A.1.1 The structural fact: the control runs last

`runSuites` puts the subject and the canary in ONE `forge test --match-contract <subject>|<canary>
--threads 1`. Which order forge picks is not specified anywhere and the harness does not constrain
it. Measured, at HEAD, over every selector the mutant set uses:

```
Ran 4 tests for  test/fork/ArgusV4Portal.t.sol:V4PortalLaunchTest
Ran 3 tests for  test/fork/V4PortalMutationCanary.t.sol:V4PortalMutationCanary     <- last

Ran 14 tests for test/unit/ArgusV4Portal.t.sol:ArgusV4PortalUnitTest
Ran 3 tests for  test/fork/V4PortalMutationCanary.t.sol:V4PortalMutationCanary     <- last

Ran 1 test for   test/fork/ArgusV4Portal.t.sol:V4PortalOpenedPriceMarginTest
Ran 3 tests for  test/fork/V4PortalMutationCanary.t.sol:V4PortalMutationCanary     <- last

Ran 2 tests for  test/fork/ArgusV4Portal.t.sol:V4PortalSupplyAnchorTest
Ran 3 tests for  test/fork/V4PortalMutationCanary.t.sol:V4PortalMutationCanary     <- last

V4PortalGriefTest,  three consecutive runs: canary last, canary last, canary last
```

It is not path-alphabetical (`test/unit/...` ran before `test/fork/...`), so I do not know forge's
rule and I am not claiming one. What I measured is that in every combination the harness actually
uses, **the control is the last thing to run.** The audit's fault shape — healthy, then broken —
is caught by that. The inverse shape — broken, then healthy — is not.

### A.1.2 The instrument

`tools/v4-portal/verify-recover-proxy.mjs`, the mirror image of the repo's `trip-proxy.mjs`: it
returns HTTP 429 for a window of requests and forwards faithfully outside it, so a fault can be
aimed at one forge invocation deterministically instead of by racing a timer.

Calibration, measured rather than guessed: forge retries a 429 on `createSelectFork` **nine times
over ~6.4 s** before giving up (`verify-probe-proxy.mjs` counted 18 requests — `eth_chainId` and
`eth_getBlockByNumber` per attempt). With a warm cache, the whole invocation is 4 requests: 2 for the
subject's fork, 2 for the canary's, ~800 ms apart. So the window is requests 5–22: the harness's
baseline invocation (1–4) passes, the mutant's subject burns its retry budget on 429s, and the
canary — running last — gets a healthy endpoint.

### A.1.3 The defeat, on genuine survivors

```
$ node tools/v4-portal/verify-recover-proxy.mjs 8705 5-22 &
$ ARC_RPC_URL=http://127.0.0.1:8705 node tools/v4-portal/mutate.mjs --only M8-supply-floor-removed
  baseline V4PortalLaunchTest: green (4 passed)
  baseline V4PortalMutationCanary: green (3 passed)
[M8-supply-floor-removed] KILLED (expected SURVIVED) *** UNEXPECTED ***  killers: setUp()
EXIT=0

  { "id": "M8-supply-floor-removed", "status": "KILLED", "expected": "SURVIVED",
    "failing": [ "setUp()" ], "canary": "GREEN" }
```

Same for `M6-quote-ceiling-removed`. Both genuinely SURVIVE. Both scored KILLED behind a **green
canary**, which the harness records in its own JSON.

### A.1.4 The defeat that is silent — and it is the one that matters

M6 and M8 carry `expectSurvive`, so a flipped result prints `*** UNEXPECTED ***`. The case that
matters is the opposite: a mutant expected KILLED that genuinely survives — an unknown hole. There is
no such mutant in the set, so I built one: a **null mutant**, a behaviour-preserving edit declared
as one a test must kill.

Positive control first, against the live endpoint — the harness must catch it:

```
[MNULL-no-op-declared-as-killable] SURVIVED (expected KILLED) *** UNEXPECTED ***   <- correct
```

Then the same mutant with the fault aimed at the subject:

```
[MNULL-no-op-declared-as-killable] KILLED (expected KILLED) as expected  killers: setUp()
EXIT=0

  { "status": "KILLED", "expected": "KILLED", "verdict": "as expected",
    "failing": [ "setUp()" ], "canary": "GREEN" }
```

**A mutant that nothing can kill, reported as a clean kill, with a green control, exit 0, no flag,
no `ENV_FAULT`.** Every field the harness records says this was a measurement. It was not.

Runnable, in two commands — the shipped mutant set is never modified; the probe is injected into a
temporary copy of the harness in the OS temp dir:

```
$ node tools/v4-portal/verify-recover-proxy.mjs 8720 5-22 &
$ ARC_RPC_URL=http://127.0.0.1:8720 node tools/v4-portal/verify-harness-probe.mjs null
[MNULL-no-op-declared-as-killable] KILLED (expected KILLED) as expected  killers: setUp()
  "canary": "GREEN"
harness exit code: 0

$ ARC_RPC_URL=https://rpc.arc-scan.org node tools/v4-portal/verify-harness-probe.mjs control
[MNULL-no-op-declared-as-killable] SURVIVED (expected KILLED) *** UNEXPECTED ***
```

### A.1.5 Why this is not the same fault wearing a hat

It is strictly narrower than what the audit defeated, and the remediation did close that:
independently reproduced here, the repo's own `trip-proxy.mjs` (healthy 6 s, then 429 forever) now
produces `ENV_FAULT … canary: setUp()` and **exit 3** on M6. The gate is genuinely better.

What is left is that a control taken *after* the measurement bounds the environment at one instant on
the wrong side of it. The realistic shape is not a total outage; it is a limiter that denies a burst
and releases. And the exposure is asymmetric in the direction that matters, measured with a counting
proxy:

| | requests | wall time |
|---|---|---|
| subject `V4PortalLaunchTest`, **warm** cache | 2 | 0.83 s |
| canary, **warm** cache | 2 | 0.29 s |
| subject `V4PortalLaunchTest`, **cold** cache (`--no-storage-caching`) | **133** | 101.4 s |
| canary, **cold** cache | **21** | 11.6 s |

Warm, they are equally exposed and the canary is a fair control. Cold — which is every mutant that
makes the Portal touch state the cache does not hold — the subject has **6.3× the request exposure
and 8.8× the time exposure of its own control**, against an endpoint the report measured failing 69
of 1,723 requests on first attempt. The canary's own natspec is honest about this scope
("fork instantiation is the only guaranteed RPC touch"); the remediation's prose is one notch
stronger — *"it DOES depend on the endpoint exactly the way every mutated suite does"* — and the two
numbers above are the gap.

### A.1.6 The fix, one line, and I am naming its cost

**Run the canary TWICE — once before the subject and once after — and require both green.** In the
current harness that is a second `forge test --match-contract V4PortalMutationCanary` before the
combined invocation, and an `ENV_FAULT` if either is red. It costs ~0.3 s warm per mutant, ~7 s over
the set. It does not close the class either: a fault entirely inside the subject's own window still
hides. **Nothing that samples the environment closes the class; only attributing the failure does** —
and the honest cheap approximation is already sitting unread in the harness's output, one field over
from the one the audit pointed at: a subject whose failing set is exactly `{setUp()}` **and** whose
revert text is a cheat-code error (`vm.createSelectFork: … Max retries exceeded`) is an environment
fault, whereas `[FAIL: InvalidConfig()] setUp()` — M21 — is a kill. The remediation rejected the
name-only rule and was right to; the rule it rejected was not the only one available.

## A.2 The attacks on the harness that found nothing

Recorded so "clean" is distinguishable from "not attacked".

| Attack | Result |
|---|---|
| **A suite that registers zero tests reads as passing.** `runSuites` records `{failing: [], passing: 0}` off the `Ran N tests for` header and nothing asserts `passing > 0`. | **Cannot be reached.** Forge prints no header at all for a contract with no `test*` functions (probed with a throwaway contract: `No tests found in project!`). An absent suite hits the `!subject \|\| !control` branch → `ENV_FAULT`. Safe direction. ⚠️ A canary that lost *some* of its three tests would still read green; the harness never asserts a count. One line if anyone wants it. |
| **Attribution parse mislabels via log injection.** A `console.log` emitting a line matching `^\[FAIL…` or `^Ran \d+ tests? for …` would forge a failing test or a suite boundary. | **Cannot be reached at the verbosity the harness uses.** Probed with a contract that logs both strings from a passing and a failing test: forge prints no logs without `-vv`. Parse is sound. |
| **`--match-contract` regex collision** — one selector matching two contracts, or the canary's name matching a subject. | **None.** All 216 contract names in `test/` were enumerated; each of the eight selectors and the canary matches exactly one. |
| **`Failing tests:` split truncating a suite.** | Truncation loses a suite → `ENV_FAULT`. Safe direction. |
| **A build failure taking the canary down with the mutant so both look consistent.** | `forge build` runs before any suite and a failure is `NOT_APPLIED` (M5 demonstrates it). A mutant that compiles but breaks linking loses both suites → `ENV_FAULT`. |
| **A partially-applied mutant** — `String.replace` substitutes only the first occurrence, so a duplicated anchor would weaken the mutant. | **None.** Every `from` and `from2` across all 24 mutants occurs **exactly once** in the source (checked programmatically). |
| **The `finally` restore failing.** | `sha256(src/ArgusV4Portal.sol)` = `b1622ffa58b65b17ddc90251b780ad02d20c2fc00c80165dd7712832425e84bf` after the full 24-mutant run, after each of the six runs in this document, and at the end. ⚠️ **Operational hazard worth writing down: while the run is in flight the source on disk IS mutated.** I read `_alignToSpacing` mid-run and saw `r = r;`. Do not read `src/` while the harness is running. |

## A.3 Two things the harness does not do, found by reading it

**It prints no summary and returns no verdict.** There is no aggregate line anywhere in
`mutate.mjs`; a full run's stderr is 24 per-mutant lines and stdout is a JSON array. **The headline
"24 mutants, 19 KILLED, 4 SURVIVED, 1 NOT_APPLIED, 0 unexpected, 0 ENV_FAULT" that appears in all
three documents is hand-counted from that JSON, not produced by the instrument.** I counted it
myself (§A.4) rather than reading it.

**Only `ENV_FAULT` and a red baseline are non-zero exits.** `*** UNEXPECTED ***` exits **0**.
`PATCH_DID_NOT_MATCH` — the failure the report records `forge fmt` causing once already, silently
dropping M1 and M19 — exits **0** and is counted nowhere. `NOT_APPLIED` exits **0**. And a run that
measures nothing at all exits 0 with an empty result set:

```
$ node tools/v4-portal/mutate.mjs --only M-does-not-exist
  baseline V4PortalMutationCanary: green (3 passed)
[]
EXIT=0
```

CI reading the exit code cannot tell a clean 24-mutant run from a run in which every anchor drifted.

## A.4 The headline, re-derived by counting it myself

`node tools/v4-portal/mutate.mjs`, full set, live endpoint, from the settled tree, counted out of the
JSON by a script rather than read off a document:

```
TOTAL RESULTS: 24        {"KILLED":19,"NOT_APPLIED":1,"SURVIVED":4}
unexpected        : (none)
SURVIVED          : M6, M7, M8, M10
NOT_APPLIED       : M5
ENV_FAULT         : (none)
canary not GREEN  : (none)
```

**CONFIRMED, exactly as published, including the survivor SET.** Independently, the mutant array
parses to 24 entries with `expectSurvive` on exactly `{M6, M7, M8, M10}` and eight distinct
selectors. `src/ArgusV4Portal.sol` restored to `b1622ffa…e84bf`.

Three of the four quadrants of §1.3's table verified myself: `GREEN+GREEN → SURVIVED` (M6, healthy),
`GREEN+RED → KILLED` (M21, healthy, `killers: setUp()` — which is the measurement that justifies
rejecting the audit's proposed one-liner, and it holds), `RED+RED → ENV_FAULT, exit 3` (trip-proxy,
M6).

⚠️ **The fourth quadrant is not reachable with the shipped mutant set, so "Verified in all four
quadrants, not asserted" is four measurements over three quadrants.** `RED + subject GREEN` needs a
unit-only selector whose mutant SURVIVES; both unit-only mutants (M13, M16) are killed, so under a
tripped endpoint they land in `RED+RED` instead — measured, M16 → `ENV_FAULT`. I reached the quadrant
with a null mutant on `ArgusV4PortalUnitTest`, and the branch behaves as documented:

```
[MQ4-no-op-unit-selector] SURVIVED (expected SURVIVED) as expected
                          [control red, subject green: unit-only selector, result stands]
  "canary": "RED_BUT_SUBJECT_GREEN"        EXIT=0
```

Sound, as the table says — but note it is the one path that reports a result, and exits 0, while the
environment is known broken.

## A.5 The four survivors, argued from the opposite side

**M6 — the quote leg's `amountMax`.** For it to matter, a mint must actually *offer* quote, which
needs the range on the wrong side (some other defect) **and** the Portal able to pay one. It cannot:
`_armApprovals` arms Permit2 on the launched token only, and v4's `SETTLE_PAIR` pays through
Permit2 — measured as M20 dying at `AllowanceExpired 0xd81b2f2e`. The mutation also deletes the
**token** leg's ceiling, which the natspec calls "a real bound in its own right"; that too is
redundant, because `if (b.tokenUsed > b.supply) revert SeedFailed()` sits behind it and the Portal
holds exactly `supply`. **It would become live the day anything arms a quote-side allowance.**

**M7 — the `quoteUsed != 0` receipt.** Same precondition, same blocker. Worth separating from the
mutation: the *underflow* protection against a mid-transaction donation is Solidity's checked
subtraction on `quoteBefore - balanceAfter`, not this line, so M7 removes less than it looks like.

**M8 — the 0.1% supply floor.** Survives because no *input* reaches it, not because the guard is
worthless: it is the only thing between a miscomputed liquidity and a published whole-supply claim,
and M17/M18 are the compound that proves it. What its survival establishes is a fact about the input
space. Note the mutation is `b.tokenUsed < 0` on a `uint256` — always false, so the guard is fully
deleted, which is the right strength.

**M10 — `_verifyPosition` compares the poolId against itself.** This is not a coverage hole; it is a
**provably equivalent mutant**. `_openPool` asserts `b.poolId == poolIdFor(b.token)` and reverts
otherwise, and `b.poolId` is never written again, so by the time `_verifyPosition` runs the two
expressions are the same value and the mutation is a no-op. A score that counts it is measuring the
harness's own redundancy. Keeping it as a tripwire is defensible — it goes live the moment anyone
moves the `_openPool` cross-check — but the honest denominator against non-equivalent mutants is
**19 of 22**, not 19 of 23. Neither document says this.

---

# B. THE TWO LINES OF CONTRACT CHANGE

## B.1 What actually changed

```
$ git diff --stat feat/v4-portal -- contracts-ark/src/
 contracts-ark/src/ArgusV4Portal.sol | 79 ++++++++++++++++++---- 
 1 file changed, 72 insertions(+), 7 deletions(-)

non-comment lines, both directions, whole tree:
+    error SupplyNotAnchored();
+        if (IERC20(b.token).totalSupply() != b.supply) revert SupplyNotAnchored();
```

**CONFIRMED to the line.** `ArgusV4Portal.sol` is the only file under `src/` that differs from
`feat/v4-portal`. `sha256` `b1622ffa…e84bf` (was `8e3fe844…2a36ff`).

## B.2 Can supply appear after the anchor read and before the launch completes?

Read from the source, not inferred. The anchor is the last statement of `_mintCurve`. After it,
`launch` does exactly four things:

| after the anchor | can it reach the launched token's code? |
|---|---|
| `_verifyPosition(b)` | No — `positionManager.ownerOf`, `getPoolAndPositionInfo`, `getPositionLiquidity`. Three calls, all to the live v4 PositionManager |
| `ArgusV4FeeLocker(locker).bindPosition(...)` | No — read `bindPosition` end to end: `posm.ownerOf`, `posm.getPoolAndPositionInfo`, `posm.getPositionLiquidity`, storage, one event. **It never calls the token** |
| `_record(b)` | storage + event |
| `_emitCreated(...)` | event |

So **within `launch`, the anchor is final.** Each named route:

* **Re-entrancy / a callback during the mint.** Closed, and I measured it rather than accepting the
  argument. `test_V2_aTokenThatInflatesDuringTheMintIsRefused` — a clone target that mints ten times
  the supply to the owner *inside* the settle `transferFrom` — reverts `SupplyNotAnchored`. This is
  the whole justification for "read last", and it is now a test rather than a paragraph.
* **A token that mints on transfer.** Same test, same result.
* **A hook.** `HOOKS` is a zero `constant`, asserted in the constructor and per launch.
* **Re-entering `launch` itself.** `test_V5_reentryFromTheTokensInitializeIsBlocked` — a clone target
  whose `initialize` calls `portal.launch` — reverts. `nonReentrant`.
* **A second call in the same block.** Not bounded, and worse than the documents say — see B.4.

## B.3 🔴 V2 — the anchor reads a view the same party controls

The remediation (§3.4) and the shipped natspec both say the fix makes the launch-time claim
**self-anchoring**. It does not. `IERC20(token).totalSupply()` is a `view` on the clone, and the clone
is the thing whose honesty is in question. A token that reports the number it was asked for and
credits ten times that to the creator satisfies the anchor exactly.

`test_V1_aLyingTotalSupplyLaunchesAndTheLockIsStillHollow`, against the **fixed** Portal, real Arc
PoolManager, pin 19,100,000:

```
V1  a token whose totalSupply() view is a lie
   totalSupply() REPORTS       1,000,000,000,000,000,000,000,000,000
   in the v4 curve               999,999,999,999,999,999,745,830,432
   held by the creator        10,000,000,000,000,000,000,000,000,000
   circulating (balances)     11,000,000,000,000,000,000,000,000,000
   curve share of REPORTED bps  9999
   curve share of REAL     bps   909      <- the audit's F3 number, after the fix
```

`TokenCreated`, `CurveOpened` and `PositionBound` are all emitted. **The deviation from the honest
control is one line of the mock** (`_supply` is not increased), and the honest control
(`test_V0`) launches at 9,999 bps in the same suite.

**Severity — MEDIUM, and deliberately not higher.** It needs a hostile `tokenImpl`, which is a
constructor immutable and therefore the *deployer's* choice, exactly as F3 was. It does not widen the
threat model; it narrows what the fix bought. What the anchor genuinely closes is the subclass of
implementations that are **honest in their accounting and dishonest in their distribution** —
`test_S8`'s shape, which is the shape the audit found. That is real and worth the line. What it does
not close is the class, and the natspec sentence *"what this closes is the launch-time claim, which
is the one the three events publish"* is the part that is wrong.

**What would close it:** nothing the Portal can read. The only anchor that is not a self-report is
the balance the mint actually moved — which the Portal already has, in `b.tokenUsed`, and already
bounds. The honest statement is that the guarantee is *"the Portal received and locked exactly the
supply it was told to price"*, which is what the code proves, rather than *"the whole supply is in
the curve"*, which needs the token's cooperation. **That is a wording change in the natspec and the
report, not a code change, and I am not proposing one to `src/`.**

## B.4 What the anchor does NOT buy — reproduced, and one step further

The 99 bps figure reproduces twice. The audit's own `test_S9` log, run here against the fixed
Portal:

```
post-launch totalSupply 101000000000000000000000000000
curve share bps 99
launchFdv now   250555149909
```

and the branch's own `test_L8_theAnchorDoesNotBoundWhatTheTokenDoesAfterwards` asserts the same
9,999 → 99 transition. **CONFIRMED.**

🔴 **One step further, because "launch-time" is doing more work than it can carry.** The dilution does
not need a later block or a later transaction. `test_V3_theSameTransactionCanEndDiluted`: a contract
calls `launch` and mints in the next statement.

```
V3 curve share bps at the end of launch()                9999
V3 curve share bps at the end of the SAME transaction      99
```

So the transaction that emits `TokenCreated` can itself end with the curve holding 99 bps. **What a
creator can still do afterwards, plainly:** with a `tokenImpl` that has any mint entry point, dilute
the locked curve to an arbitrarily small share of supply, at any time including the launch
transaction, with no on-chain trace distinguishing it from an honest launch except the token's own
supply history. The Portal's three events say nothing about it and cannot.

## B.5 🔴 V7 — a new refusal the fix introduces, not in the declared requirements

The residue burn (`safeTransfer(DEAD, residue)`) runs **before** the anchor. The natspec justifies
that with a statement about the token — *"The residue burn is a transfer to `0x…dEaD` and does not
reduce `totalSupply()`, so it does not disturb the equality"* — which is an assumption presented as a
fact. A token that treats `0x…dEaD` as a burn address (a common shape) reduces `totalSupply()` there,
and the anchor then refuses the launch.

`test_V4_aTokenThatBurnsTheResidueIsNowRefused`: reverts `SupplyNotAnchored`. And the residue is
almost never zero — the report's own largest measured residue is 254,169,568 wei out of 1e27 — so
such an implementation would fail **every** launch, not occasionally.

Harmless today (there is no such `tokenImpl`; there is no `tokenImpl` at all) and arguably the
correct outcome. But the seam's requirement list says a `tokenImpl` "must mint EXACTLY `totalSupply`
and no more, in `initialize`, and must not inflate during the mint". It does not say **"and must not
treat `0x…dEaD` as a burn address"**, which is now equally binding.

## B.6 Who deploys the token, and can any of it be influenced

Verified from source and then attacked (`test_V6_theCallerCannotInfluenceWhichImplementationIsCloned`).
Corrected line numbers against **this** tree:

| # | fact | where (HEAD `55ce771`) |
|---|---|---|
| 1 | `launch` takes no token address; `V4LaunchParams` is `{name, symbol, totalSupply, startFdvUsdc6}` | `:145` |
| 2 | `tokenImpl` is `public immutable`, assigned once in the constructor, no setter | `:381`, `:514` |
| 3 | the clone is `Clones.cloneDeterministic(tokenImpl, tokenSalt)` | `:597` |
| 4 | `assert(b.token == predicted)` re-checks the vetted address | `:601` |
| 5 | the salt is `keccak256(abi.encode(msg.sender, userSalt)) + tries` | `:995` |

Attacked, on chain:

* **The clone really is EIP-1167 over `tokenImpl`** — asserted against the 45 code bytes and the
  20-byte target extracted from them, not against the natspec.
* **The predicted address depends on the Portal.** `predictDeterministicAddress(impl, seed, portal)`
  and the same seed from another account give different addresses, so no third party can occupy it;
  and `predictToken` agrees with a hand-computed CREATE2 for the same seed.
* **The seed commits to `msg.sender`**, so one creator cannot aim a launch at another's predicted
  address.
* ⚠️ **The creator DOES choose the orientation**, by grinding `userSalt` off chain until the predicted
  address sorts on the wanted side of `0x3600…`. Recorded rather than filed as a finding, because the
  only consequence I can find is that the 101-tick overrun is one-sided (§C), so a creator can
  deterministically land on or avoid it — for one basis point.

**Attack found nothing beyond the recorded capability.**

## B.7 The production `tokenImpl` does not exist — count re-derived

Independently, over every compiled artifact's `methodIdentifiers` (374 artifacts scanned), for
`initialize(string,string,string,uint256,address,address,address,address[])` = `0xc4ee371e`
(recomputed with `cast sig`):

```
contracts exposing 0xc4ee371e                      23
  under src/                                        1   <- IArgusV4Portal's own INTERFACE declaration
  IMPLEMENTATIONS under src/                        0
  test/utils/ArgusV4LaunchTokenMock.sol             1   (the branch's test double)
  test/fork/AuditV4PortalTokenSeam.t.sol           12   (the audit's mocks)
  test/fork/ArgusV4Portal.t.sol                     2   (the remediation's own two mocks)
  test/fork/VerifyV4PortalAnchorClass.t.sol         7   (this verification's)
```

**CONFIRMED: zero implementations under `src/`.** What that means for this branch's readiness,
stated plainly: **the Portal is not deployable.** Its constructor refuses `tokenImpl == address(0)`
and there is no non-test contract to pass. Every guarantee the three events publish about supply is
conditional on a contract that has not been written, and the anchor — as B.3 shows — moves that
dependency from "the caller told the truth" to "the token tells the truth", which is a real
improvement and not the same thing as closing it. **The correct reading of this branch is: the launch
core is complete and audited; the product it launches is not written.**

⚠️ The remediation's enumeration of the same census omits its **own two mocks**
(`PremintingLaunchToken`, `MintableAfterLaunchToken`), which it wrote in the same commit. The
load-bearing number — zero under `src/` — is right.

---

# C. THE REPLACEMENT FDV INSTRUMENT

## C.1 The arithmetic and the sign convention — the claim is RIGHT

Margins `−100, −100, −100, −77, −99, +78` and "three exceed 100 ticks" do not obviously agree, and
they do agree. Worked from the definitions in `test_L7`'s own header:

`k` is the greatest integer tick whose price is `<= a1/a0`, so `t* = k + f` with `f ∈ [0, 1)`.
`m = tickStart − k`, therefore `e = tickStart − t* = m − f ∈ (m−1, m]`.

| m | e | \|e\| | > 100? |
|---|---|---|---|
| −100 | (−101, −100] | [100, 101) | **yes, iff f > 0** |
| −77 | (−78, −77] | [77, 78) | no |
| −99 | (−100, −99] | [99, 100) | no |
| +78 | (77, 78] | (77, 78] | no |

Three rows at m = −100, each with `f > 0` (my model gives 100.981110, 100.999695, 100.999689), so
**exactly three exceed 100.** The claim is right and the table is consistent with it.

Two details, neither of which changes the verdict:

* The `over` predicate is `_priceLT(tickStart + 100) || !_priceLE(tickStart - 100)`. Checked: `e < −100
  ⟺ t* > tickStart + 100 ⟺ price(tickStart+100) < ratio`, and `e > 100 ⟺ t* < tickStart − 100 ⟺
  ¬(price(tickStart−100) ≤ ratio)`. **Correct.**
* The header's *"`|m| <= 100` **is exactly** `|e| < 101`"* is one-directional. `|m| ≤ 100 ⟹ |e| < 101`
  holds; the converse does not (`e ∈ (100, 101)` gives `m = 101`). The direction that matters for an
  assertion is the sound one: **the test can raise a false alarm, never pass a genuine violation.**
  "is exactly" should be "implies".

## C.2 The instrument can fail by three mutants other than M22

M22 is M13's mutation re-aimed, so "it can fail" rested on one row. `tools/v4-portal/verify-instrument-mutants.mjs`
— deliberately NOT built on `mutate.mjs`, because verifying an instrument with the engine under
verification is the same-model mistake this branch keeps finding — applies three unrelated defects:

```
[MV1-align-ties-round-toward-plus-infinity]  RED as expected
    test_L7_...  CONTROL FAILED: no launch here exceeds 100 ticks, so this sweep
                 cannot refute the old bound: 0 < 3
[MV2-tickstart-shifted-by-one-spacing]       RED as expected
    test_L7_...  the opened tick is 101 or more ticks from the target: 123 > 100
[MV3-sqrt-price-shifted-one-bit]             RED as expected
    test_L7_...  bracket: the search window is above the target - margin escaped SEARCH
```

Three different failure surfaces: the reachability control, the bound assertion, and the bracket
window. **The replacement instrument is alive.** (And `test_L8` likewise, by a mutant other than M23:
`MV4` neuters the *read* rather than the comparison — `if (b.supply != b.supply)` — and L8 goes red.)

## C.3 The five overrun points, confirmed independently

`tools/v4-portal/verify-envelope.py` — a fresh port of `_sqrtPriceX96FromFdv`, `_alignToSpacing` and
`src/libraries/TickMath.sol`, written from the Solidity, **not** from `tools/v4-portal/tickmath.py`
and not from the audit's. It is anchored on the chain before it is believed:

```
=== SELF-TEST ===
  round-trip ticks           : 1817 checked, mismatches 0
  report intermediates       : tickStart -405400 unsnapped -405323   (report: -405400 / -405323)
  live-launch anchor (L7)    : 6 points, mismatches 0
```

That third line is the one that matters: **the six `tickStart` values `test_L7` read out of live
StateView after six REAL launches through the Arc PoolManager reproduce exactly.** A port agreeing
with another port would be the tautology this finding is about.

```
=== the report's own 1,786-point grid, re-priced ===
  grid points priced (both orientations)  1786
  worst |tickStart - t*|                  100.981110
  points exceeding 100 ticks              5 of 1786  (0.280%)
    tokenIs0=True  fdv6                222   tickStart -567800  |err| 100.415623
    tokenIs0=True  fdv6            2027394   tickStart -476600  |err| 100.819345
    tokenIs0=True  fdv6          581967995   tickStart -420000  |err| 100.291433
    tokenIs0=True  fdv6      14160676954845  tickStart -319000  |err| 100.981110
    tokenIs0=True  fdv6    4064832998358307  tickStart -262400  |err| 100.401328
  the OLD instrument, max |align(t) - t|  100
```

**CONFIRMED: same five points, same fdv6, same tickStart, worst to six decimals.** All five are
`token is currency0`. The old instrument reports 100 on the same grid, as it must.

## C.4 The bound, by my own sweep

```
realistic band  supply 1e18-1e33, FDV $1-$1e9, n = 400,000   (seed 20260905)
  sup |tickStart - t*|   100.996444
  exceeding 100 ticks    997   (0.249%)
```

**The bound over this band is `spacing/2 + 1` = 101, open.** Independently reached, and it agrees
with the audit's 100.99969 / 0.249% to the third decimal on a different sample. The sibling pad's
number is right.

## C.5 🔴 V3 — but the corrected claim is unqualified and false over the admitted space

R1 publishes **"THE BOUND IS `spacing/2 + 1` = 101 TICKS, OPEN. THE SIBLING PAD ON 4663 IS RIGHT.
CARRY ITS NUMBER BACK UNCHANGED."** with no scope. `test_L7`'s natspec says the same. The remediation
§2 says the same. **The audit did not.** Its section E.5 says exactly the opposite about the corners,
and that caveat did not survive into any of the three corrections.

Reproduced here. The audit's own E.5 point, checked directly:

```
supply 49,269,609,804,781,974,438,694,403,402,127,765,867   fdv6 1   tokenIs0 = True
  tickStart -873400   unsnapped -873410   t* -867947.10   |err| 5452.90
  audit said        : tickStart -873400,                  t* -867947.10, |err| 5452.90
```

**To the digit.** And a geometric sweep of the space `launch` admits (supplies 1e1…1e38 and
`int128.max`, fdv6 1…1e24, both orientations, refusals excluded):

```
admitted points 1090   sup |err| 5305.7346   exceeding 101: 24  (2.20%)
  worst: supply 1e38  fdv6 2  tokenIs0 True  tickStart -873400
```

The mechanism is the one the audit named and neither correction repeats: `Math.sqrt` floors, and when
`sqrt(ratioX128)` is a small integer — 2 is the smallest that clears `MIN_SQRT_RATIO` — flooring it
discards a large *relative* fraction of the price while `tickStart` stays comfortably inside
`±887,200` and **the launch succeeds**.

A uniform-random sample of the same space finds none of it (200,000 points, sup 100.996, zero over
101), which is why it needs a geometric sweep — and is a fair reason the correction missed it.

**Consequence.** Nobody launches a 1e38 supply at one micro-USDC, and the economic cost is nil. The
cost is again to the record, and it is the *same* cost R1 was written to fix: a bound published
without its scope, and published as an instruction to another codebase. The one-line repair is to
carry the audit's own sentence across — *"the bound holds for sane inputs; the claim is stated over
the reachable range"* — and to name the corner in §7 as unmeasured-by-`test_L7`, since `test_L7`
sweeps six points and none of them is there.

## C.6 🔴 V4 — the 101 is one comparison operator

Both documents present the overrun as a property of the interaction between `getTickAtSqrtRatio`'s
floor and round-to-nearest — *"it is right for both pads and for the same reason"*. It is a property
of the tie-break direction on **one** branch of `_alignToSpacing`:

```solidity
if (r >= spacing / 2) q += 1;
else if (r <= -spacing / 2) q -= 1;      //  r == -100 rounds AWAY FROM ZERO
```

Rounding that tie toward `+∞` instead (`<` for `<=`) makes both halves round ties the same way, which
is the direction the floored input needs. Measured in the independent model, on the report's own grid:

```
ties rounded toward +inf on the negative branch:
  points where tickStart moves    5 of 1786      <- exactly the five overruns, and nothing else
  worst |tickStart - t*|          99.821547      (away-from-zero: 100.981110)

realistic band, n = 200,000:  sup |err| 99.999842   exceeding 100: 0
```

And **on chain**, through the real Portal: `MV1-align-ties-round-toward-plus-infinity` turns
`test_L7`'s reachability control red with `overs = 0` — no launch in its six-point sweep exceeds 100
any more.

**I am not recommending the change and I did not make one.** The gain is one basis point on 0.28% of
launches; the cost is touching a contract that has just been through an audit and a remediation, and
re-running every pinned tick in the suites. What is wrong is only the record: **101 is a design
choice with a one-character alternative, not a law of the two pads' shared maths**, and the sibling
pad on 4663 should be told that when it is told to keep its number.

---

# D. THE DEAD TESTS

## D.1 Both numbers reproduce

**Seven audit-owned tests cannot go red.** `test_S3`, `S4`, `S5`, `S6`, `S7`, `S8`, `S10` in
`AuditV4PortalTokenSeam.t.sol` contain **zero** assertions of any kind — no `assert*`, no
`expectRevert`, no `require` — only `console2.log`. They reach `launch` through `_tryLaunch`, which
returns `(ok, ret)` from a raw `.call` and never asserts on `ok`. **CONFIRMED: 7.** (`S0`, `S1`, `S2`,
`S9`, `S11`, `S12` all assert.)

**`test_S8` passes while its own log reads the opposite of its name.** Run against the fixed Portal:

```
[PASS] test_S8_hiddenPremintLaunchesAndTheLockIsHollow()
Logs:
    hiddenPremint: REVERT  0xb077f844...  4
```

`0xb077f844` is `SupplyNotAnchored()` (`cast sig`). **CONFIRMED.**

**One of fourteen unit tests notices an alignment mutation.** Applying M13's truncation by hand and
running `ArgusV4PortalUnitTest`:

```
13 passed; 1 failed
[FAIL: negative half rounds the wrong way: -1000 != -1200] test_U2b_thePortalsOwnAlignmentRoundsToNearest()
```

Both `test_U1_*`, `test_U2_alignmentIsExactAndNeverNegates` and
`test_U2_theTwoOrientationsAreMirrorImages` stay green. **CONFIRMED: 1 of 14, four mutation-dead
alignment instruments.**

**The population, 72 across 8 suites.** It reconciles: 25 (`test/fork/ArgusV4Portal.t.sol`) + 14
(`test/unit/ArgusV4Portal.t.sol`) + 3 (`test/fork/V4PortalMutationCanary.t.sol`) + 30 (the five audit
files) = **72**. ⚠️ It therefore **excludes `test/fork/ArgusV4PadMeasure.t.sol`'s 18 tests**, which are
the whole evidentiary basis of report §1 (A1–A4), against a stated scope of "every instrument that
bears on `ArgusV4Portal`". I checked the exclusion rather than assuming it was wrong: **PadMeasure
does not import `src/ArgusV4Portal.sol` at all** (only `ArgusUnits` and `TickMath`), all 18 tests
carry assertions in their own bodies, and all 18 stay green under an alignment mutant *by
construction*. So the exclusion is correct — and unstated, in a count-the-instances count.

## D.2 The question neither document answers

**They are observation harnesses. Four of them are also the sole evidence for a load-bearing
conclusion, and one of them is already reporting a stale row.**

Following each of the seven to what it is cited for:

| test | what it feeds | load-bearing? |
|---|---|---|
| `S3` no-return-data | matrix row "LAUNCHES" | a **compatibility guarantee** — cited in the audit's "attacks that found nothing" as "a compatibility win, not a defect" |
| `S4` fee-on-transfer | matrix row "refused, `CurrencyNotSettled`" | **YES** |
| `S5` rebase | matrix row "refused, `CurrencyNotSettled`" | **YES** |
| `S6` max-wallet | matrix row "refused, `TRANSFER_FROM_FAILED`" | **YES** |
| `S7` six decimals | matrix row + `launchFdv 2,499,661,980` | the decimal-agnosticism claim |
| `S8` hidden premint | **F3 itself** | independently re-established by `test_L8` and by `test_V1`, so F3 does not rest on it |
| `S10` blocks-DEAD | matrix row "refused, the token's own error" | **YES** |

The four marked YES are the whole evidence for the audit's **"Every hostile shape fails LOUDLY and
ATOMICALLY. There is no silent-success class here"** — which is not a throwaway: it is pillar 2 of
the audit's six-part argument for why it stopped looking (*"three overlapping mechanisms … which is
why I stopped"*), and it is what the report's §7 item 1 disclaims and the audit re-opens. **A
conclusion resting on four tests that cannot go red has to be re-established.**

That it can go stale is not hypothetical: `test_S8`'s row *has* changed, from LAUNCHES to a refusal,
and its test passed through the change without a murmur.

⚠️ And the corollary, measured: **the audit's five suites give ZERO regression coverage for the fix
they caused.** Applying `MV4` — which removes the anchor's read entirely — and running all thirty:

```
Ran 5 test suites: 30 tests passed, 0 failed, 0 skipped
```

## D.3 So I re-established it

`test/fork/VerifyV4PortalSeamGate.t.sol` — the audit's own mocks and base, **imported unmodified**,
same pin (19,120,000), with every outcome asserted against the exact revert selector:

```
[PASS] test_W0_control_theAuditsOwnBaseTokenLaunches            (positive control)
[PASS] test_W1_feeOnTransferIsRefusedByV4sOwnSettleAccounting   CurrencyNotSettled 0x5212cba1, 4 bytes
[PASS] test_W2_aRebasingTokenIsRefused                          0x5212cba1
[PASS] test_W3_aMaxWalletCapIsRefusedAtPermit2                  Error("TRANSFER_FROM_FAILED")
[PASS] test_W4_aTokenThatBlocksTheResidueBurnIsRefused...       DeadBlocked 0x6a6de555
[PASS] test_W5_aNoReturnDataTokenStillLaunches                  the USDT compatibility guarantee
[PASS] test_W6_sixDecimalsLaunchesAtTheFdvTheAuditPublished     launchFdv 2,499,661,980
[PASS] test_W7_theHiddenPremintRowIsNowARefusalAndItIsAsserted  SupplyNotAnchored 0xb077f844
```

**The audit's conclusion is re-established, on assertions, at its own pin.** W7 asserts the row's
NEW value, so the next silent change is a failure rather than a log line nobody reads.

And because a green suite is not evidence a suite works, both new suites are shown to fail:

```
[MV5-anchor-read-neutered-against-the-seam-gate]   RED   test_W7_...
[MV6-anchor-read-neutered-against-the-class-suite] RED   test_V2_...
```

## D.4 🔴 V5 — the complementary coverage number, which neither document gives

The audit's B.4 lists load-bearing **lines** with no mutant. The other half is **tests** that kill
nothing. Computed from my own run's `failing` lists:

```
test/fork/ArgusV4Portal.t.sol : 25 tests, 13 are the designated killer of a mutant, 12 kill NOTHING
test/unit/ArgusV4Portal.t.sol : 14 tests,  2 are the designated killer of a mutant, 12 kill NOTHING
```

The twelve fork tests that kill nothing include **all six `test_L3_decoy*` tests plus
`test_L3_positionDeliveredElsewhereIsRefused` and its control** — report §4's centrepiece, the four
decoy shapes and the custody refusal. M9 reaches `_verifyPosition` only through `vm.mockCall`, and
M10 is equivalent (§A.5), so **the decoy screen's four refusals have no mutation coverage at all.**

This is a coverage statement, not an accusation: a test can be valuable without being a designated
killer, and `test_L8_theAnchorDoesNotBoundWhatTheTokenDoesAfterwards` is *deliberately* unkillable —
it asserts a limit no mutation of the Portal moves. But it is the same metric the remediation used to
convict the two `test_U1_*`, applied to the rest of the branch, and it says the two it convicted were
not outliers.

---

# E. LIVE STATE, AND THE DOCUMENTS AGAINST THE CODE

## E.1 Live state — confirmed at head, and one check further than the record

Read at head **19,310,496** with `cast`, not taken from any document:

```
ArgusPortal 0x0F1C7Cb26D6cD36BD4189E41947658b39437587A
  tokenCount()              1
  getTokens(0,10)           [0xeCe5cA8bf9220718E5727754026757512212cb3c]
  launches(ARGUS)           creator 0x7d613c63…beE4 · tickStart 403400 · tickBond 372200
                            tokenIsToken0 false · bonded TRUE · pool 0x6A3bAcAa…1e02
ARGUS 0xeCe5cA8bf9220718E5727754026757512212cb3c
  name/symbol               "Argus" / "ARGUS"
  totalSupply()             1e27
  mainPool()                0x6A3bAcAa6493734c1Ac221EBF42CF530A96C1e02
  graduated()               true
  config()                  (buyTax 100, sellTax 100, creator 10000, burn 0, dividend 0)
  code                      45 bytes, EIP-1167 -> 0x122c82cfcA7a3A2227285cC21f4522e8f551DB3A
  impl 0x122c82cf…          11,166 bytes; EIP-1967 implementation slot is ZERO (not a proxy)
```

**Every line of the `DEPLOYED.md` correction CONFIRMED.**

🔴 **The v3-ness of `mainPool`, one check stronger than the record.** The remediation read
`pool.factory()` — a value any contract can return. I asked the factory:

```
pool.token0() 0x3600…0000 · token1() ARGUS · fee() 10000 · factory() 0xf0db7b58…3918
0xf0db7b58…3918.getPool(0x3600…, ARGUS, 10000)  ->  0x6A3bAcAa6493734c1Ac221EBF42CF530A96C1e02
Arc.sol V3_FACTORY                              ==  0xf0db7b58379503491d857dB50AC9ece64c653918
```

**Arc's v3 factory's own registry vouches for that address.** It is a genuine v3 pool, and the
migration constraint the correction draws from it stands.

⚠️ `balanceOf(mainPool)` reads **1.6705e26 (16.71%)** today against the 1.8173e26 (18.17%) recorded on
2026-09-04. Not an error — the correction captions its reads with block 19,195,292, which is exactly
the discipline the correction exists to install. Recorded because it demonstrates the point within a
day.

## E.2 `ArgusV4FeeLocker.sol` is unchanged

```
$ git diff --stat feat/v4-portal -- contracts-ark/src/ArgusV4FeeLocker.sol
(no output)
$ shasum -a 256 contracts-ark/src/ArgusV4FeeLocker.sol
05a09afaa942d07653b1250af97dcaf3e1c04c3ade64fb348124d346b623b7ba
```

**CONFIRMED — byte-identical to the hash the audit recorded at `2a6f977` and the report pins.**
Re-checked after every mutation run in this document.

## E.3 CONFIRMED

Everything below was checked by a route other than re-running the thing that produced it.

| # | Claim | How |
|---|---|---|
| 1 | 24 mutants, 19 KILLED, 4 SURVIVED (M6/M7/M8/M10), 1 NOT_APPLIED, 0 unexpected, 0 ENV_FAULT, canary GREEN on all 23 evaluated | ran it, counted the JSON with a script; separately parsed the mutant array (24 entries, `expectSurvive` on exactly those four) |
| 2 | The canary imports nothing from `src/` | `Arc.sol` and `ArcV4.sol` have **zero** `import` statements and no `src/` reference. Load-bearing and true |
| 3 | The audit's proposed `{setUp()}` rule would have manufactured a false SURVIVED | M21 in my own run: `KILLED`, `killers: setUp()`, `canary: GREEN`, against the live endpoint |
| 4 | The audit's trip-proxy defeat is now caught | reproduced: `ENV_FAULT … canary: setUp()`, **exit 3** |
| 5 | Exactly two non-comment lines of `src/` changed; 72 insertions / 7 deletions; no other `src/` file | `git diff` filtered for non-comment hunks |
| 6 | The external ABI is unchanged (errors are not in `methodIdentifiers`) | `test_U3_externalSurfaceIsExactlyThis` green in the 366-test unit gate |
| 7 | Five overrun points in the report's own 1,786-point grid, worst 100.981110 | independent model, chain-anchored on six real launches (§C.3) |
| 8 | The audit's E2/E3 margins (100.999695 / 100.999689) | same model, same values |
| 9 | The realistic-band bound is 101, open; ~0.25% exceed 100 | own 400,000-point sweep: sup 100.996444, 0.249% |
| 10 | `test_L7`'s six margins and its "three exceed 100" | arithmetic worked from the definitions (§C.1) |
| 11 | M22 turns `test_L7` red; M23 turns `test_L8` red | both in my own full run |
| 12 | Seven audit-owned tests cannot go red | read all seven; zero assertions of any kind |
| 13 | `test_S8` passes while logging `REVERT 0xb077f844` | ran it |
| 14 | 1 of 14 unit tests notices an alignment mutation | applied M13 by hand, ran the unit suite |
| 15 | 72 test functions across 8 suites | reconciled exactly (§D.1) |
| 16 | ZERO `src/` implementations of `0xc4ee371e` | own census over 374 artifacts' `methodIdentifiers`; selector recomputed with `cast sig` |
| 17 | `ArgusTaxToken` cannot be `tokenImpl`; `initialize(InitParams)` at `:174` | read; selector differs |
| 18 | `ArgusTaxToken` self-exempts the Portal at **`:215`** (the audit's `:217` drifts by 2), short-circuit `:329`, venue rule `:338` | read all four lines. **The remediation's correction of the audit is right** |
| 19 | `ArgusTaxToken` is fixed-supply: `_mint` once at `:224`, `_burn` zero times | grep |
| 20 | R3 — every quote-asset movement goes through an etched shim | `ArcPrecompiles.install()` etches `0x1800…0000` and `…0001`; **every** v4-portal fork suite in the branch calls it (the canary does not, and does not need to) |
| 21 | `DEPLOYED.md`'s correction, every line | live `cast` at head, plus the factory-registry check (§E.1) |
| 22 | The gate | 366 unit (16 suites) · 25 `fork/ArgusV4Portal.t.sol` (10 suites) · 30 audit · 3 canary · 25 locker fork · 18 PadMeasure — all green, nothing skipped |
| 23 | `_verifyPosition`'s anchors do not come from the mint parameters | read; and `bindPosition` makes no call into the launched token, which is what makes the anchor final within `launch` (§B.2) |
| 24 | The "read last" placement catches a token that inflates during the mint | `test_V2`, measured — the argument was never tested before |
| 25 | The `mulDiv` ratio guard is EXACT, not conservative, and changes no launch outcome | own Python: 300,000 random `(a0 < 2^200, a1 < 2^255)` pairs and 14,000 exact-boundary cases `a1 = a0·2^128 + k`, **zero disagreements** between `a1/a0 >= 2^128` and `mulDiv(a1, 2^128, a0) >= 2^256`; and `MAX_SQRT_RATIO < 2^160`, short by 5.49338e43, so every input the guard rejects would have failed the range check anyway. The audit's C.1 numbers reproduce |

## E.4 REFUTED, or true and overstated

| # | Claim | What I measured |
|---|---|---|
| **W1** | *"a red canary means the environment, never the subject"* / the per-mutant control closes the class | **The control runs LAST in every invocation the harness makes.** A fault confined to the subject's window produces a false KILL with `canary: GREEN` and exit 0. Demonstrated on M6, M8 and on a mutant nothing can kill (§A.1) |
| **W2** | *"Verified in all four quadrants, not asserted"* | Four measurements over **three** quadrants. `canary RED + subject GREEN` is unreachable with the shipped mutant set; I reached it with a null mutant and it behaves as documented (§A.4) |
| **W3** | *"it DOES depend on the endpoint exactly the way every mutated suite does"* | Warm: 2 requests each. Cold: **133 vs 21**, 101.4 s vs 11.6 s. The canary's own natspec is honest about this; the prose is not (§A.1.5) |
| **W4** | *"the launch-time claim becomes self-anchoring"* / *"what this closes is the launch-time claim"* (§3.4 and the shipped natspec) | **Refuted.** A token whose `totalSupply()` view is a lie launches at **909 bps**, after the fix (§B.3). And "launch-time" is not transaction-time: the same transaction can end at 99 bps (§B.4) |
| **W5** | R1 / §2 / `test_L7`'s natspec: *"THE BOUND IS `spacing/2 + 1` = 101 TICKS, OPEN"*, unqualified, published as an instruction to another codebase | **False over the space `launch` admits.** 24 of 1,090 geometric points (2.20%) exceed 101, worst **5,305.73**; the audit's E.5 point reproduces to the digit. The audit's own caveat did not survive into the correction (§C.5) |
| **W6** | Both documents: the 101 follows from the floor-plus-round-to-nearest mechanism, *"right for both pads and for the same reason"* | It follows from **one comparison operator**. `<=` → `<` on the negative branch moves exactly the five overrun points and nothing else, and takes the realistic-band sup to 99.999842 with zero over 100. Confirmed on chain by MV1 (§C.6) |
| **W7** | §3.2: *"grep for `tokenImpl` returns 5 sites and none is a setter"*, cited at `:350`, `:479` | The **claim** holds — no setter. The **count** does not: 7 lines at `2a6f977`, 12 at HEAD |
| **W8** | §3.2's five line citations (`:114`, `:350`, `:479`, `:562`, `:565`) | **All five resolve against `2a6f977`, not against the tree the document ships with**, where they are `:145`, `:381`, `:514`, `:597`, `:601`. Four hit `2a6f977` exactly; `:565` is one off. The same class the remediation corrected the audit for, one document along |
| **W9** | §3.3's enumeration of every implementation of the seam selector | Omits the remediation's **own two mocks** in `test/fork/ArgusV4Portal.t.sol`. The load-bearing number (zero under `src/`) is right |
| **W10** | §1.5: *"The population swept is every instrument that bears on `ArgusV4Portal`"* | Excludes `ArgusV4PadMeasure.t.sol`'s 18 tests. **The exclusion is correct** — that file has no `src/ArgusV4Portal.sol` import, so no mutation can move it — but it is not stated (§D.1) |

## E.5 TRUE AND IMPORTANT, AND NEITHER DOCUMENT SAYS IT

1. **The `spacing/2 + 1` bound is one character.** §C.6. The strongest single item here, because R1
   is an instruction to another codebase and it presents a choice as a law.
2. **The anchor's guarantee is a self-report.** §B.3. The natspec sentence is the shipped artifact.
3. **The 101 correction repeats the scope error it was written to fix.** §C.5.
4. **The mutation harness produces no summary and no verdict**; the headline in all three documents is
   hand-counted, `*** UNEXPECTED ***` exits 0, and `PATCH_DID_NOT_MATCH` — the failure the report
   records happening once already — exits 0 and is counted nowhere (§A.3).
5. **M10 is a provably equivalent mutant**, so the honest denominator is 19 of 22 (§A.5).
6. **The audit's five suites give zero regression coverage for the fix they caused** (§D.2), and the
   decoy screen — report §4's centrepiece — has no mutation coverage at all (§D.4).
7. **The anchor adds a refusal for burn-on-`0x…dEaD` tokens**, which the seam's requirement list does
   not name and which would fail *every* launch of such an implementation, since the residue is
   almost never zero (§B.5).
8. **A creator selects the launch orientation** by grinding `userSalt` off chain, and the tick overrun
   is one-sided, so orientation is selectable with respect to it (§B.6).
9. **The Portal is not deployable**: its constructor refuses `tokenImpl == address(0)` and no
   implementation of the seam exists outside test doubles (§B.7).
10. **`_saltOn` in `V4PortalSupplyAnchorTest` is a dead loop.** Its condition is
    `pad.predictToken(who, s) != address(0)`, which `_grindSalt` can never make false — it reverts
    `LaunchGriefed` rather than returning zero — so the loop always returns `bytes32(0)` on its first
    iteration. Harmless (any salt works there), but it reads as a search and is not one.
11. **Reading `src/` while the mutation harness is running returns mutated source.** I did it once
    and caught it. Worth a line in the harness's own header.

---

# ATTACKS THAT FOUND NOTHING

| Attack | Result |
|---|---|
| A suite registering zero tests read as passing | Unreachable — forge emits no header, and an absent suite is `ENV_FAULT` |
| Log injection corrupting the per-suite attribution parse | Unreachable — forge prints no logs below `-vv` |
| `--match-contract` regex collisions across 216 test contracts | None; each selector matches exactly one |
| A partially-applied mutant from a duplicated anchor | None; all 24 anchors occur exactly once |
| A build failure taking the canary down with the mutant | `NOT_APPLIED` before any suite runs; a link failure loses both → `ENV_FAULT` |
| The `finally` restore failing to restore | Hash identical after six independent runs |
| A caller substituting the token implementation | `launch` takes no address; `tokenImpl` is immutable with no setter; the clone's 20 target bytes were read and asserted |
| A third party occupying the predicted clone address | CREATE2 from the Portal; the same seed from another deployer gives a different address |
| One creator aiming a launch at another creator's predicted address | The seed commits to `msg.sender` |
| Supply appearing between the anchor and the end of `launch` | Nothing after the anchor calls the token — `_verifyPosition` and `bindPosition` were read end to end |
| Re-entering `launch` from the token's `initialize` | Blocked by `nonReentrant` (`test_V5`) |
| A token inflating inside the settle `transferFrom` | Refused by the anchor (`test_V2`) — the "read last" argument, now measured |
| Sampling the admitted FDV space uniformly for a bound violation | 200,000 points, sup 100.996, zero over 101. The violation is only reachable geometrically — which is why §C.5 needed a different sweep, and is a fair reason the correction missed it |
| Whether `_disarmApprovals` leaves anything armed | It zeroes the Permit2 amount and the ERC-20 allowance, in that order, before the anchor. Nothing left |

---

# WHY THIS IS NOT AGREEMENT

The brief says finishing with no findings would make this worthless. There are seven, and the three
that matter each came from refusing a specific sentence rather than from a sweep:

1. **I did not accept "the canary can only be red for the environment."** I asked *when* it runs,
   measured that it always runs last, built the fault shape that fits the gap, and then built a
   mutant that nothing can kill so the defeat would be **silent** rather than merely wrong. The
   demonstration has a positive control on the live endpoint in the same session.
2. **I did not accept "self-anchoring."** The anchor reads a view; the question is who controls the
   view. One mock, one deviation, an honest control beside it, and the audit's own 909 bps came back.
3. **I did not accept the corrected bound, having just confirmed it.** Confirming 101 over the
   realistic band and then asking whether "101, open" is true *as published* is what surfaced that
   the audit's own E.5 caveat had been dropped — and asking *why* 101 rather than 100 is what
   surfaced that it is one character.

Where I confirmed, I confirmed by a different route: the mutation table counted from JSON rather than
read; the envelope re-derived by a model written from the Solidity and anchored on six real launches
rather than on either report's Python; the live state read at head with the factory's registry rather
than the pool's own `factory()`; the dead-test counts re-derived from the test sources.

**What I did not do.** I did not re-run the pre-fix harness at `2a6f977` — the audit and the
remediation agree on it, and the defeat I demonstrate is against the *fixed* harness, which is
strictly stronger. I did not re-measure the off-chain v4 census (270 / 97 / 24 / 39, and the
10-vs-17 dynamic-fee disagreement); it is out of scope and both numbers are already on the record. I
did not independently re-measure F5/F6 — the one-deep single-sidedness and the etched precompile —
beyond reading the code and confirming that every fork suite installs the shim; the remediation says
it accepted both without re-measurement and that is still true one document later. I did not audit
`ArgusV4FeeLocker`; it is byte-identical and has its own audit. And nothing here is evidence about a
deployed Portal, because there is not one and cannot be one until the token seam is written.

---

# THE GATE, AND PROOF THE TREE IS INTACT

```
$ forge test --no-match-path 'test/fork/*' --threads 1
  16 suites, 366 passed, 0 failed, 0 skipped
$ forge test --match-path 'test/fork/ArgusV4Portal.t.sol' --threads 1
  10 suites, 25 passed
$ forge test --match-path 'test/fork/AuditV4Portal*' --threads 1
   5 suites, 30 passed
$ forge test --match-path 'test/fork/V4PortalMutationCanary.t.sol' --threads 1
   3 passed
$ forge test --match-path 'test/fork/ArgusV4FeeLocker*' --threads 1
   7 suites, 25 passed
$ forge test --match-path 'test/fork/ArgusV4PadMeasure.t.sol' --threads 1
   4 suites, 18 passed
$ forge test --match-path 'test/fork/VerifyV4PortalAnchorClass.t.sol' --threads 1
   7 passed
$ forge test --match-path 'test/fork/VerifyV4PortalSeamGate.t.sol' --threads 1
   8 passed
$ node tools/v4-portal/mutate.mjs
  24 mutants: 19 KILLED, 4 SURVIVED, 1 NOT_APPLIED, 0 unexpected, 0 ENV_FAULT
$ node tools/v4-portal/verify-instrument-mutants.mjs
  MV1 MV2 MV3 MV4 MV5 MV6 all RED as expected                                   exit 0
$ python3 tools/v4-portal/verify-envelope.py
  self-test: 1,817 round-trips exact, report intermediates exact, 6 live-launch anchors exact
$ node tools/v4-portal/verify-harness-probe.mjs control
  SURVIVED (expected KILLED) *** UNEXPECTED ***          <- the probe's own positive control
```

```
$ git diff --stat 55ce771 -- contracts-ark/src/
(no output)
$ shasum -a 256 contracts-ark/src/ArgusV4Portal.sol contracts-ark/src/ArgusV4FeeLocker.sol
b1622ffa58b65b17ddc90251b780ad02d20c2fc00c80165dd7712832425e84bf  src/ArgusV4Portal.sol
05a09afaa942d07653b1250af97dcaf3e1c04c3ade64fb348124d346b623b7ba  src/ArgusV4FeeLocker.sol
```

**Nothing under `src/` differs from `55ce771`.** Nothing was deployed to any chain.

**Positive controls in this work, named so a later reader can check the instruments rather than the
conclusions:** `MNULL` on the live endpoint (the harness must call an unkillable mutant SURVIVED, and
does); `test_V0` (the honest seam token launches, so a refusal is attributable); `test_W0` (the
audit's own base token launches under my gate); `MV5`/`MV6` (both new suites go red under a mutant);
`MV1`/`MV2`/`MV3` (three unrelated ways to redden `test_L7`); the envelope model's three-part
self-test, the third part of which is six real on-chain launches. **Two of my own instruments were
wrong first:** the windowed proxy's first version crashed on startup and the harness correctly
refused the run (`BASELINE FAILED`, both suites red) rather than producing a number, and my first
attempt at the fourth harness quadrant used M16 — a mutant that is genuinely killed — and landed in
`ENV_FAULT` instead, which is what sent me to build a null mutant for it.

---

## APPENDIX — what this verification added

```
contracts-ark/V4_PORTAL_VERIFICATION.md                     this document
contracts-ark/test/fork/VerifyV4PortalAnchorClass.t.sol     the F3 CLASS suite (7 tests)
contracts-ark/test/fork/VerifyV4PortalSeamGate.t.sol        the audit's matrix, asserted (8 tests)
contracts-ark/tools/v4-portal/verify-recover-proxy.mjs      the harness defeat: 429 first, healthy later
contracts-ark/tools/v4-portal/verify-probe-proxy.mjs        the RPC counter behind the exposure table
contracts-ark/tools/v4-portal/verify-instrument-mutants.mjs six mutants against the NEW instruments
contracts-ark/tools/v4-portal/verify-harness-probe.mjs      the harness defeat, in two commands
contracts-ark/tools/v4-portal/verify-envelope.py            an independent pricing model, chain-anchored
```

Nothing under `contracts-ark/src/` was modified.

---

# CLOSING PASS

**Branch:** `close/v4-portal`, cut from `verify/v4-portal` = `d5d96a6`.
**Chain:** Arc mainnet 5042, `https://rpc.arc-scan.org`. All fork suites `--threads 1`.
**Nothing was deployed to any chain.** `ArgusV4FeeLocker.sol` is frozen and was not touched:
`sha256 05a09afaa942d07653b1250af97dcaf3e1c04c3ade64fb348124d346b623b7ba`, re-checked after every
mutation run below and at the end.

Three items, closed. **The only change under `src/` is comment text** — verified by filtering the
diff for non-comment lines, which comes back empty. `sha256(src/ArgusV4Portal.sol)`
`b1622ffa…e84bf` → `816cc636995f8fb7fc7be8c3332a42e927429bf37e3e29ccc3bbf3399056cef5`.

---

## C1. THE HARNESS — the defeat reproduced, the control landed, and where it still ends

### C1.1 Reproduced first, on the unrepaired harness

The two-command reproduction, run before anything was changed. Positive control on the live
endpoint first, so the probe is known to work:

```
$ ARC_RPC_URL=https://rpc.arc-scan.org node tools/v4-portal/verify-harness-probe.mjs control
[MNULL-no-op-declared-as-killable] SURVIVED (expected KILLED) *** UNEXPECTED ***   <- correct
```

Then the fault, aimed at the subject:

```
$ node tools/v4-portal/verify-recover-proxy.mjs 8705 5-22 &
$ ARC_RPC_URL=http://127.0.0.1:8705 node tools/v4-portal/verify-harness-probe.mjs null
[MNULL-no-op-declared-as-killable] KILLED (expected KILLED) as expected  killers: setUp()
  "canary": "GREEN"        harness exit code: 0
```

The proxy's own request log shows exactly why, and it is worth keeping because it is the calibration
the fix has to beat: `1-4` forwarded (the harness's baseline invocation), `5-22` refused (the
mutant's subject burning its nine-attempt fork-retry budget), `23-24` forwarded — the canary, running
last, on a healthy endpoint. **CONFIRMED, exactly as §A.1.4 describes.**

### C1.2 The control now runs on both sides

`tools/v4-portal/mutate.mjs` runs the canary in its **own** forge invocation before the subject, and
keeps the existing in-invocation sample after it. Its own invocation, because ordering *inside* one
invocation is forge's to choose and not ours. **Either sample red is a red control**, and every
result now records `canaryPre` and `canaryPost` separately so a later reader can see which side went.

The verification's exact two-command reproduction, unchanged, against the repaired harness:

```
$ node tools/v4-portal/verify-recover-proxy.mjs 8705 5-22 &
$ ARC_RPC_URL=http://127.0.0.1:8705 node tools/v4-portal/verify-harness-probe.mjs null
[MNULL-no-op-declared-as-killable] SURVIVED (expected KILLED) *** UNEXPECTED ***
    [control red (PRE), subject green: ...]
  "canary": "RED_BUT_SUBJECT_GREEN",  "canaryPre": "RED",  "canaryPost": "GREEN"
```

**The false kill is gone and the truth is reported instead** — the mutant genuinely survives, and it
is flagged `*** UNEXPECTED ***` with the red side named. The other quadrants were re-checked rather
than assumed: the positive control on the live endpoint still returns `SURVIVED *** UNEXPECTED ***`
with both samples green, and the repo's own `trip-proxy.mjs` still produces
`ENV_FAULT *** the BOTH control suite is RED ***` and **exit 3**.

⚠️ **And one message I wrote in the same change was measured false and corrected before it shipped.**
The old `RED + subject GREEN` branch explained itself as *"a red environment cannot produce a green
fork suite, so this is a unit-only selector."* That reasoning was sound for a control taken *beside*
the subject and is **not** sound for one taken *before* it: the run above is a FORK suite
(`V4PortalLaunchTest`) coming back green under a red pre-control, because the endpoint recovered.
Recovery explains it as well as scope does and the line cannot tell them apart. The verdict is
unchanged and still sound — a degraded endpoint cannot make a test **pass** — but the sentence
justifying it is now the true one.

### C1.3 🔴 THE RESIDUAL — I attacked the fix and it loses

**The reproduction above stops working for a reason that is partly luck, and saying otherwise would
be the same defect this pass exists to close.** Under the repaired harness the warm request sequence
per mutant is `1-2` baseline subject, `3-4` baseline canary, `5-6` **pre-control**, `7-8` subject,
`9-10` post-control. The window `5-22` was calibrated against the *old* harness and now lands on the
pre-control. Move it one invocation later — `7-24`, strictly between the two control samples — and
nothing else:

```
$ node tools/v4-portal/verify-recover-proxy.mjs 8707 7-24 &
$ ARC_RPC_URL=http://127.0.0.1:8707 node tools/v4-portal/verify-harness-probe.mjs null
[MNULL-no-op-declared-as-killable] KILLED (expected KILLED) as expected  killers: setUp()
  "canaryPre": "GREEN",  "canaryPost": "GREEN"        harness exit code: 0
```

Proxy log: `1-6` forwarded, `7-24` refused, `25-26` forwarded. **A mutant nothing can kill, scored as
a clean kill, behind TWO green controls, exit 0.** The defeat survives intact.

**So here is where it ends, stated once.** Bracketing does not close the class; it narrows the
undetectable window from *everything before the control* to *exactly the subject's own window* —
warm, 2 requests and about 0.8 s, of a bracketed span of roughly 10 requests. The fault shape that
still gets through is precisely the realistic one: not an outage, but a limiter that denies a burst
and releases, timed to the subject's own fork instantiation. It is strictly harder to hit by accident
and no harder to hit on purpose. Cold, the exposure is worse, because §A.1.5's measured asymmetry is
untouched — a cold subject is 133 requests over 101.4 s against a cold canary's 21 over 11.6 s, so
the window a fault must fit inside is not small at all when the cache is empty. **Nothing that
samples the environment closes this; only attributing the failure does**, and the discriminator is
still sitting unread one field over: a subject whose failure text is a cheat-code error
(`vm.createSelectFork: … Max retries exceeded`) rather than a contract revert (`[FAIL: InvalidConfig()]`,
M21). That rule is deliberately NOT implemented here — it is a second change with its own failure
modes, and the brief for this pass was one fix, labelled. **The fix is shipped as partial, and the
harness header, `verify-harness-probe.mjs` and `verify-recover-proxy.mjs` all now say so in their own
text, with both windows named, so the next reader inherits the attack rather than the reassurance.**

### C1.4 🔴 A SECOND HARNESS DEFECT, FOUND BY BEING BITTEN BY IT

A sweep was started in the background and killed when an unrelated edit landed mid-run. The
harness's `finally` restores `src/` after a normal run and after a throw; **it does not run when the
process is killed.** Measured, on disk:

```
$ git status --short src/
 M src/ArgusV4Portal.sol
?? src/ArgusV4Portal.sol.mutbak
$ diff src/ArgusV4Portal.sol.mutbak src/ArgusV4Portal.sol
  the single-sided range placed on the WRONG SIDE, and both quote/token amountMax ceilings
  replaced with type(uint128).max
```

That is **`M20-wrong-side-and-no-ceiling`** — the mutant that defeats single-sidedness outright —
left in the working tree as an ordinary modification, one `git commit -a` from shipping.

**The compound is worse than the first-order hazard.** Run the harness again from that state and
`copyFileSync(SRC, BAK)` overwrites the good backup **with the mutant**, which then becomes
`original`. Every anchor misses, and `PATCH_DID_NOT_MATCH` exits 0 and is counted nowhere (§A.3) — so
a run that measures nothing looks like a clean run while the mutant is cemented in the tree.

Fixed by a startup refusal, and it is proven to fire:

```
$ node tools/v4-portal/mutate.mjs --only M6-quote-ceiling-removed     # with a .mutbak present
REFUSING TO RUN: src/ArgusV4Portal.sol.mutbak already exists.
  cp src/ArgusV4Portal.sol.mutbak src/ArgusV4Portal.sol && rm src/ArgusV4Portal.sol.mutbak
EXIT=2
```

🔴 **And the obvious fix — a signal handler — was written, measured dead, and deleted rather than
kept.** `process.on('SIGTERM', restore)` registers a callback on the event loop; this harness's sweep
is one synchronous top-level `for` loop over blocking `execFileSync` calls, so the loop never turns
while there is anything to protect. With the handler installed, `kill -TERM` at 8 s produced **no
handler output, 24 of 24 mutants still ran, and exit 0** — the restore that followed was the
`finally`, from a run that had simply finished. A guard that does nothing is worse than none, because
it is read as protection. Making it real means an async rewrite, which is out of this pass's scope;
the refusal guard is the half that works, and it is the half that stops the compound.

### C1.5 THE SWEEP UNDER THE REPAIRED HARNESS — THE NUMBERS DID NOT MOVE

Run from the settled tree, live endpoint, counted out of the JSON by a script rather than read off a
line — the harness still prints no summary (§A.3, unchanged):

```
TOTAL RESULTS: 24        {"KILLED":19,"NOT_APPLIED":1,"SURVIVED":4}
unexpected           : (none)
SURVIVED             : M6, M7, M8, M10
NOT_APPLIED          : M5
ENV_FAULT            : (none)
PATCH_DID_NOT_MATCH  : (none)
canaryPre not GREEN  : (none)
canaryPost not GREEN : (none)
results carrying BOTH control samples : 23 of 24     (M5 does not compile, so no suite ran)
```

**24 / 19 / 4 / 1 / 0 — IDENTICAL, INCLUDING THE SURVIVOR SET.** Said plainly because the brief asked
for it loudly if it had moved: it did not. What changed is not the score but its provenance — every
one of the 23 evaluated mutants is now bracketed by two green control samples instead of one taken
after the fact. As in the remediation's own re-run, this is the less interesting outcome, and it is
the one that happened.

The six instrument mutants are unaffected and still red: `MV1 MV2 MV3 MV4 MV5 MV6`, exit 0.
`sha256(src/ArgusV4Portal.sol)` `816cc636…56cef5` before and after every run;
`ArgusV4FeeLocker.sol` `05a09afa…b623b7ba` throughout.

---

## C2. THE FALSE SENTENCE IN THE SHIPPING CONTRACT

### C2.1 The 909 bps launch, reproduced against the fixed Portal

`test_V1_aLyingTotalSupplyLaunchesAndTheLockIsStillHollow`, real Arc PoolManager, pin 19,100,000,
beside its honest control in the same suite:

```
[PASS] test_V0_control_theHonestSeamTokenLaunches
[PASS] test_V1_aLyingTotalSupplyLaunchesAndTheLockIsStillHollow
   totalSupply() REPORTS      1,000,000,000,000,000,000,000,000,000
   in the v4 curve              999,999,999,999,999,999,745,830,432
   held by the creator       10,000,000,000,000,000,000,000,000,000
   circulating (balances)    11,000,000,000,000,000,000,000,000,000
   curve share of REPORTED bps  9999
   curve share of REAL     bps   909      <- the audit's F3 number, after the fix
[PASS] test_V3_theSameTransactionCanEndDiluted
   at the end of launch()  9999 bps      at the end of the SAME transaction  99 bps
```

**CONFIRMED.** V2 and V7 reproduce with it (`test_V2` inflate-during-mint refused; `test_V4` the
burn-on-`0x…dEaD` refusal).

### C2.2 🔴 A CITATION CORRECTED FIRST — the quoted sentence is the AUDIT's, not the remediation's

Before rewriting anything, the sentence being refuted was traced to its source, because the shipped
test file put it in the wrong mouth. `VerifyV4PortalAnchorClass.t.sol:24` attributed *"the
launch-time claim becomes self-anchoring, in exactly the way section 4 argues everything else is"* to
`V4_PORTAL_REMEDIATION.md` §3.4. **The string `self-anchoring` does not appear in that document at
all** — measured with a repo-wide grep across every branch and then located by `git log -S`:

```
f0885f1:contracts-ark/AUDIT_V4_PORTAL.md:173
  "...closes test_S8 outright: the launch-time claim becomes self-anchoring, in exactly the way
   §4 argues everything else is."
```

It is the **audit's** sentence, written while *proposing* the fix. The remediation never used the
word; its own claim, and the one that shipped in the contract, was the weaker *"what this closes is
the launch-time claim, which is the one the three events publish."* Both are refuted, but by
different authors, and the test's header now says so.

### C2.3 The natspec, corrected

Two blocks in `src/ArgusV4Portal.sol`, comment-only:

**The `_mintCurve` anchor comment.** The sentence *"What this closes is the launch-time claim, which
is the one the three events publish"* is **gone**. What replaces it states the three things that are
true:

* **What it buys** — a **self-CONSISTENCY check**, not an honesty check: `totalSupply()` is a view on
  the clone, so it is a self-report by the contract whose honesty is the question. It closes the
  subclass that is *honest in its accounting and dishonest in its distribution* — the audit's
  `test_S8` shape — and nothing more.
* **What it does not buy** — honesty from a hostile implementation. A clone target that reports the
  asked-for number while crediting ten times that to the creator satisfies the line exactly and
  launches with **909 bps** of what circulates, with `test_V1` cited by name against *this* code.
* **That "launch-time" is not transaction-time** — 99 bps in the same transaction that emitted
  `TokenCreated`, `test_V3` cited by name.
* And the guarantee that IS provable is stated instead: *the Portal received and locked exactly the
  supply it was told to price, and the token agrees with that number at the end of the mint.*

**The `SEAMS` requirement list**, which is the part a `tokenImpl` author reads. It said two things a
`tokenImpl` must do; it now says **three**, because the residue-burn sentence was an assumption about
the token presented as a property of the contract (V7): a token that treats `0x…dEaD` as a burn
address fails the equality on **every** launch, since the residue is almost never zero.

**No test was weakened.** `test_L7`'s `assertLe(am, 100)` and `test_L8`'s numbers are untouched; the
only test edits are comments, and `test_L7`'s says explicitly that its assertion is deliberately the
tighter of the two claims and stays. Gate re-run after: 366 unit / 25 / 30 / 3 / 25 / 18 / 7 / 8, all
green, nothing skipped.

---

## C3. THE FDV BOUND — the region, and the scope error made once more

### C3.1 🔴 THE INSTRUMENT BEHIND V3's HEADLINE WAS NEVER COMMITTED

V3 published *"admitted points 1090 · sup |err| 5305.7346 · exceeding 101: 24 (2.20%)"* from a
geometric sweep. **`verify-envelope.py` contains no geometric sweep** — its sections are the
report's 1,786-point grid, two *uniform* random sweeps and the tie-break isolation — and no other
committed tool has one. Only the numbers shipped.

That is the defect the remediation convicted the audit of — *"the audit's own reproductions were not
runnable for exactly that reason"* — one document further on, in the document that convicted it.
`tools/v4-portal/close-envelope-region.py` is committed, loads the chain-anchored model rather than
re-copying it (so it inherits the six live-launch anchors), and **checks both published corner points
before it asserts anything**:

```
=== 1. THE TWO ANCHOR POINTS THE RECORD ALREADY CARRIES ===
  verification V3 worst (1e38, fdv6 2, tokenIs0): tickStart -873400 unsnapped -873410
                                                  |err| 5305.7346  q=2   REPRODUCED
  audit E.5             (4.927e37, fdv6 1)      : tickStart -873400 unsnapped -873410
                                                  |err| 5452.8975  q=2   REPRODUCED
```

**Both to the digit.** The 5,305.73 is exact.

⚠️ **The 2.20% is not, and it is not reproducible in principle.** Every ladder the verification's own
description of its grid admits was built and run: decades × decades (+`int128.max`) gives
`n=1948, 0.72%`; decades × 1-2-5 gives `n=5692, 0.61%`; 1-2-5 × 1-2-5 gives `n=16496, 0.53%`. None is
1,090 points and none is 2.20%. **A rate over a geometric ladder is a statistic about the LADDER** —
the ladder decides for itself how much of the corner it visits — so publishing it as a property of
the space `launch` admits is, once more, a number published outside its scope. The worst case is a
fact; the rate is not one.

### C3.2 🔴 THE REGION — and the defect is worse than V3 said, because 101 is not a bound anywhere

**My first derivation of this was wrong and my own control caught it.** I bounded the `Math.sqrt`
floor alone, concluded `q ≥ 20001 ⇒ |err| < 101`, and section 4's empirical check returned **8
counterexamples** and refused to print a bound. **There are two floors on this path, not one:**

| | |
|---|---|
| `t*` | the exact real tick of the ratio the caller asked for |
| `q = Math.sqrt(ratioX128)` | **FLOOR ONE.** Realised price `q²/2¹²⁸` against a requested `(q+f)²/2¹²⁸`, `f ∈ [0,1)`, costing `c = 2·log₁.₀₀₀₁((q+f)/q)`, sup `c_max(q) = 2·log₁.₀₀₀₁((q+1)/q)` |
| `un = getTickAtSqrtRatio(q<<32)` | **FLOOR TWO.** `un = floor(t* − c)`, so the moment `c` carries `t*` across an integer tick, `un` drops a **whole tick** — and that whole tick propagates through the snap |
| `tickStart = _alignToSpacing(un)` | `\|tickStart − un\| ≤ spacing/2 = 100` |

With `k = floor(t*)` and `un = k − j`, the error telescopes to `|tickStart − t*| ≤ 100 + 1 + j`, open,
with `j ≤ ceil(c_max(q))`:

> ### **THE BOUND IS `spacing/2 + 1 + ceil(c_max(q))` TICKS, OPEN.**
>
> * **`q ≥ 20001` → 102 ticks, open. ONE MORE THAN PUBLISHED.** That threshold is exact and integral:
>   at `q = 20000` the flooring can still cost `1.0000250` ticks, at `q = 20001` at most `0.9999750`.
> * **`101` is the `c = 0` idealisation, and `c` is never `0`.** It is an excellent *empirical*
>   number and not a theorem. Measured breaches with `c_max < 1` tick exist: worst **101.725582** at
>   `q = 20,296`.
> * **Below `q = 20001` it grows without limit** — 121 at `q = 1e3`, 301 at `q = 100`, **8,211 at the
>   floor `q = 2`**, which is where both published corner points sit.
> * **`q ≥ 20001` ⟺ `ratio ≥ 1.175612e-30`**, `ratio = fdv6/supply` (currency0) or `supply/fdv6`
>   (currency1).

Checked, not asserted — 300,000 admitted launches with the corner deliberately over-sampled, because
a uniform sample never lands there (which is exactly why it survived three documents):

```
  admitted launches sampled : 300000    sup |tickStart - t*| : 1636.4798
    3 <= q < 10            n=      3  sup=   1562.4676  over 101 =      2
    10 <= q < 1e3          n=  11203  sup=   1636.4798  over 101 =   1852
    1e3 <= q < 20001       n=  14271  sup=    115.0373  over 101 =    183
    q >= 20001             n= 274523  sup=    101.7256  over 101 =     14

  exceeding R1's published 101      : 2051
  exceeding 101 + ceil(c_max(q))    : 0      <- the control; must be zero, and is
  worst breach of 101 with c_max < 1 tick : |err| 101.725582 at q = 20296
    input: supply 5.245e34  fdv6 63501 (= $0.0635)  tokenIs0 True
```

⚠️ **The `q = 2` bucket is EMPTY IN THIS SAMPLE — n = 0 — and that is reported rather than passed
over.** Random sampling of the admitted space does not reach the floor; the only `q = 2` points
measured anywhere are the two named anchors in §C3.1, which is exactly why they had to be checked
individually before this table was believed. The `q = 20,296` row above is likewise still a corner
(a 5.2e34 supply at a 6.35-cent FDV) and is **not** offered as an ordinary launch. The structural
claim is narrower and does not need one: a breach of 101 requires only the second floor to carry a
tick, which costs no extreme input, only `c_max(q)` worth of luck.

**And the band R1 is actually about is fine**, which is the other half of an honest scope statement —
supply 1e18–1e33, FDV \$1–\$1e9, n = 400,000, the verification's own band and seed: sup
**100.996444**, **zero** over 101, minimum `q` **7,156,431**, `c_max` there `2.8e-3` ticks and
`~1e-23` at the median. So the per-launch chance of a 101 breach in that band is about `c_max(q)` —
negligible, and not zero.

### C3.3 R1 corrected in place, visibly, with its scope

`V4_PORTAL_REPORT.md` §3: the sentence **"THE BOUND IS `spacing/2 + 1` = 101 TICKS, OPEN. THE SIBLING
PAD ON 4663 IS RIGHT. CARRY ITS NUMBER BACK UNCHANGED."** is now struck through and kept visible,
under a `🔴🔴 CORRECTION 2026-09-05 — R1 AGAIN` block carrying the two-floor derivation, the
`101 + ceil(c_max(q))` bound, the `q ≥ 20001` region in both `q` and caller variables, the realistic
band, and the cross-chain answer. `test_L7`'s natspec is corrected in the same terms, and its
one-directional `|m| ≤ 100 ⟹ |e| < 101` (§C.1's *"is exactly" should be "implies"*) is fixed in both
the header and at the assertion. **The assertions are untouched.**

### C3.4 THE ONE-OPERATOR FINDING, NOW ON THE RECORD IN THE REPORT

Neither the report nor the remediation stated it; V4 measured it and it lived only in the
verification. It is now in R1 itself, where the instruction to another codebase lives:

```solidity
if (r >= spacing / 2) q += 1;
else if (r <= -spacing / 2) q -= 1;      //  r == -100 rounds AWAY FROM ZERO
```

`<=` → `<` on the negative branch moves **exactly the five overrun points in the report's own
1,786-point grid and nothing else** (worst 100.981110 → 99.821547; 200,000 realistic-band points, sup
99.999842, zero over 100), and on chain `MV1` turns `test_L7`'s reachability control red because no
launch in its sweep exceeds 100 any more. **No contract change was made**, per V4's own
recommendation. What is corrected is the record: **101 is a design choice with a one-character
alternative, not a law of the two pads' shared maths**, and a pad told to keep its 101 has to be told
that too.

### C3.5 🔴 THE CROSS-CHAIN ANSWER — what the 4663 pad is owed

We told the client that launches on 4663 land within **+101.5 / −100.5 bps** and that the mechanism
is `spacing/2 + 1`. That repository is not in hand, so this is reasoned from the mechanism and from
arithmetic, and the parts that need one read of that repo are named as such.

**First, those two numbers are not a different claim — they are this one in different units.**

```
  +100 ticks = +100.4966 bps      -100 ticks =  -99.4967 bps
  +101 ticks = +101.5067 bps      -101 ticks = -100.4867 bps      <- "+101.5 / -100.5"
  +102 ticks = +102.5168 bps      -102 ticks = -101.4765 bps
```

`+101.5 / −100.5 bps` is **exactly `|Δtick| ≤ 101`**. The asymmetry is only the asymmetry of
exponentiation, not a second mechanism. So it inherits everything in §C3.2 — *if* that pad's path has
the same two floors and the same tie-break, which is the conditional below.

**Second, the corner does NOT travel — provided that pad's supply is fixed.** PotatoPad's curve holds
the entire 1B supply, i.e. `supply = 1e27` base units at 18 decimals. At a fixed 1e27:

```
  minimum q over the ENTIRE admitted FDV range   583,337     = 29.2x the 20,001 floor
    fdv6 = 1 ($0.000001, the smallest admitted)  q =           583,337   c_max 3.4e-2 ticks
    fdv6 = 2.5e9 ($2,500)                        q =    29,166,863,343   c_max 6.9e-7 ticks
  smallest supply that can reach q < 20001 at all (with fdv6 >= 1):
    8.506e29 base units  =  850 BILLION whole tokens at 18 decimals
```

**`fdv6 ≥ 1` already clears the threshold by a factor of 29, so the thousands-of-ticks region is
unreachable at a fixed 1e27 supply.** The corner is a supply-side phenomenon, and a pad that fixes
supply does not have it. **That half of V3's finding does not cross the chain.**

**Third, the `+1` DOES travel, and that is the correction we owe.** The second floor is present on
any path that derives a tick from a floored `sqrtPriceX96`, and it carries a whole tick with
probability about `c_max(q)`. So on 4663, if the mechanism is shared:

> **`+101.5 / −100.5 bps` is an empirical fact about the band that pad launches in, NOT a theorem.
> The theorem is one tick wider: `+102.5168 / −101.4765 bps`.** At a \$2,500 FDV on a 1e27 supply the
> chance any one launch exceeds the published figure is about `6.9e-7`; at the smallest admitted FDV
> it is about `3.4e-2`. **And "the mechanism is `spacing/2 + 1`" is the `c = 0` idealisation stated
> as the mechanism — the mechanism is `spacing/2 + 1 + ceil(c_max(q))`.**

**Fourth, the three things one read of that repo settles, and which change the answer:**

1. **Is `sqrtPriceX96` computed as `Math.sqrt(ratioX128) << 32`, or from a floored integer sqrt at
   all?** If it is derived some other way — a passed-in `sqrtPriceX96`, or a rounded rather than
   floored root — floor one is absent and `c = 0` genuinely holds.
2. **Is the tick derived with `getTickAtSqrtRatio`?** Floor two. Present on any v3 path that has to
   place a range, so almost certainly yes.
3. **Does its `_alignToSpacing` equivalent break negative ties AWAY FROM ZERO (`r <= -spacing/2`) or
   toward `+∞` (`r < -spacing/2`)?** This is §C3.4's one operator, and it is directly load-bearing
   here: **with `<` the `+1` is not there**, its bound is `spacing/2 + 1 + ceil(c_max)` = **101**, and
   `+101.5 / −100.5 bps` would be exactly right as a theorem rather than as an approximation.

**The recommendation, plainly.** The economic cost is one basis point on a launch price and nothing
turns on it. The cost is again to the record, and this time the record is a statement made to a
client about a live pad. **We owe them one sentence, not an alarm:** that the figure is the
idealisation, that the guaranteed bound is one tick wider at `+102.5 / −101.5 bps`, and that whether
the `+1` exists on their side is settled by a single comparison operator in their tick-snapping
function — which is a two-minute read, and which we should do before sending anything, because if it
is `<` then the number we gave them was right and only our stated *mechanism* was wrong.

---

## C3b. 🔴 THE REBASE MOVED THE BASE UNDER EVERY `ArgusTaxToken` CITATION — THIRD INSTANCE OF THE CLASS

`remediate/v4-fee-locker-evidence` merged into `argus-rebrand` as PR #3, so this branch is rebased
onto `origin/argus-rebrand`. That base carries real code changes to four contracts and two
interfaces, and one of them is `ArgusTaxToken.sol` (**+53 lines**). **Every line citation the
remediation and this verification made against that file is now stale by +21**, and each one resolves
to a line that says something else entirely — `:215`, cited as the Portal self-exemption, is now a
bare `}`.

The facts all still hold; only the addresses moved. Re-resolved against the rebased tree:

| cited | claim | resolves now to |
|---|---|---|
| `:174` | `ArgusTaxToken.initialize(InitParams)` — different selector, cannot be `tokenImpl` | **`:195`** |
| `:215` | `isExempt[p.portal] = true` — the token self-exempts the Portal | **`:236`** |
| `:224` | `_mint` appears exactly once | **`:245`** |
| `:329` | the `isExempt` short-circuit, checked FIRST | **`:350`** |
| `:338` | the venue rule `PreGraduationPoolTransfer()`, BEHIND it | **`:359`** |

**The historical documents are deliberately NOT rewritten.** `AUDIT_V4_PORTAL.md`,
`V4_PORTAL_REMEDIATION.md` and everything above this CLOSING PASS are records of what was measured at
their own commits, and they were right at those commits — the remediation's own §5 table recording
the audit's `:217`→`:215` drift is itself evidence of that. Editing them would destroy the evidence
that they were correct when written. **This table is the mapping a reviewer of THIS diff needs**, and
the standing rule the branch has now hit three times is worth stating once more plainly: **a line
number is a fact about a commit, not about a file.** Cite the commit, or cite a symbol.

⚠️ **And it changes the gate.** The base's own new suites (`ArgusCrankBomb.t.sol`, 5 tests;
`ArgusStrandedValue.t.sol`, 23; plus growth in existing base suites) take the unit gate from
**366 tests / 16 suites** — the number every document above quotes — to **404 tests / 18 suites**, all
green. `test/unit/ArgusV4Portal.t.sol` is unchanged at 14. Nothing this pass added is in the delta.

---

## C4. WHAT THIS PASS DID NOT DO

Three items were closed and nothing else was re-audited. Specifically **not** done: the attribution
rule for the harness (§C1.3 — named, deliberately unlanded); an async rewrite of the sweep to make
signal handling real (§C1.4); any change to `src/ArgusV4Portal.sol`'s **code** — the diff filtered for
non-comment lines is empty; any change to `ArgusV4FeeLocker.sol`, which is frozen and whose hash is
re-checked above; the `<=` → `<` tie-break, which V4 recommended against and this pass agrees with;
and V5, V6 and the remaining §E.5 items, which stand as written.

**Instruments in this pass that were wrong first, named so a later reader checks them rather than
the conclusions:** my closed-form region missed the second floor and its own empirical control
refused to print a bound (§C3.2); my `RED + subject GREEN` justification was measured false on a
fork suite and rewritten (§C1.2); and my signal handler was a dead instrument that a `kill -TERM`
test exposed and that was deleted rather than kept (§C1.4). **Positive controls relied on:**
`verify-harness-probe.mjs control` on the live endpoint before and after the harness change,
`trip-proxy.mjs` for the `ENV_FAULT` quadrant and exit 3, `test_V0` beside `test_V1`,
`MV1`–`MV6` all red, the region instrument's `over 101 + ceil(c_max(q)) == 0` check, and
`close-envelope-region.py`'s refusal to proceed if either published corner point stops reproducing.

```
$ forge test --no-match-path 'test/fork/*' --threads 1                        18 suites, 404 passed
$ forge test --match-path 'test/fork/ArgusV4Portal.t.sol' --threads 1         10 suites,  25 passed
$ forge test --match-path 'test/fork/AuditV4Portal*' --threads 1               5 suites,  30 passed
$ forge test --match-path 'test/fork/V4PortalMutationCanary.t.sol' --threads 1             3 passed
$ forge test --match-path 'test/fork/ArgusV4FeeLocker*' --threads 1            7 suites,  25 passed
$ forge test --match-path 'test/fork/ArgusV4PadMeasure.t.sol' --threads 1      4 suites,  18 passed
$ forge test --match-path 'test/fork/VerifyV4PortalAnchorClass.t.sol' --threads 1          7 passed
$ forge test --match-path 'test/fork/VerifyV4PortalSeamGate.t.sol' --threads 1             8 passed
$ node tools/v4-portal/mutate.mjs
  24 mutants: 19 KILLED, 4 SURVIVED (M6 M7 M8 M10), 1 NOT_APPLIED, 0 unexpected, 0 ENV_FAULT
  0 PATCH_DID_NOT_MATCH; 23 of 24 carry BOTH control samples, all GREEN
$ node tools/v4-portal/verify-instrument-mutants.mjs        MV1..MV6 all RED as expected  exit 0
$ python3 tools/v4-portal/close-envelope-region.py          both corner points REPRODUCED;
                                                            over 101+ceil(c_max(q)) = 0

$ shasum -a 256 src/ArgusV4Portal.sol src/ArgusV4FeeLocker.sol
816cc636995f8fb7fc7be8c3332a42e927429bf37e3e29ccc3bbf3399056cef5  src/ArgusV4Portal.sol
05a09afaa942d07653b1250af97dcaf3e1c04c3ade64fb348124d346b623b7ba  src/ArgusV4FeeLocker.sol   <- FROZEN, unchanged
```

**Nothing was deployed to any chain.**
