# `ArgusV4HookedPortal` — the treasury ceiling, and the guard that was only half written

**Branch:** `remediate/v4-portal-treasury-ceiling`, cut from `origin/feat/v4-hooked-line` at
**`5ee4e36`** ("Three deploy blockers close in the constructor, where they cost no runtime bytes").
That is the tip this round was asked for and the tip it got; origin had not moved.

**Source changed:** `src/ArgusV4HookedPortal.sol` and nothing else. The ten frozen contracts,
`ArgusV4TaxHook`, `ArgusV4HookedSplitter` and `ArgusV4HookedLocker` are byte-identical — proved
below, with both controls firing.

**Nothing was broadcast on any network.** Fork pin 19,370,000 throughout.

---

## 0. What changed, in one table

| | before | after |
|---|---|---|
| `treasuryBps` bound | `[1, 1000]` | **`[1, 3000]`**, zero still illegal |
| dividend / tracker guard | one direction only | **both directions** |
| runtime bytecode | 21,570 B (87.77% of EIP-170) | **21,757 B (88.53%)**, +187 |
| runtime margin | 3,006 B | **2,819 B** |
| creation bytecode | 23,213 B (47.23% of EIP-3860) | **23,400 B (47.61%)**, +187 |
| hooked `launch()` | 2,451,577 gas | **2,452,831 gas**, +1,254 (+0.0512%) |
| fork suite | 516 tests | **522 tests**, all green (+6, measured at both commits) |

---

## 1. Change 1 — the ceiling, `1000` → `3000`

`src/ArgusV4HookedPortal.sol`, in the constructor:

```solidity
if (treasuryBps_ == 0 || treasuryBps_ > 3_000) revert InvalidConfig();
```

The prior remediation read the specification's flat 10/90 as a **maximum**. It is a **floor**: 10%
is the least the protocol takes and 30% is a live possibility, so `[1, 1000]` forbade a deploy this
line intends to make. A bound that refuses a value the operator means to use is not a safety
property; it is a defect that surfaces as a reverted deploy.

**Widening costs little here because of what the field is.** `treasuryBps` is a constructor
immutable with no setter, so Portal #1 charges its deployed value for the life of every token it
launches. A 30% line is a **second Portal** whichever number sits in this bound. All the ceiling
decides is whether that second Portal is a redeploy of already-audited code or a source change plus
a fresh audit.

`0` stays illegal, unchanged, for the reason it always was.

### 🔴 THE COST, STATED PLAINLY

**A wider guard catches fewer typos.** `[1, 1000]` would have stopped a deploy that meant `1000` and
typed `3000`. `[1, 3000]` will not — and `3000` is exactly the shape a fat finger produces from
`1000`: one keystroke, permanently tripling the protocol's share of every token that Portal ever
launches.

**The mitigation is not a tighter bound. It is the deploy script asserting the EXACT intended value
rather than the range.** A range check cannot distinguish an intended `3000` from a mistyped one;
only a script that was told which number was meant can. That is now a hard requirement in
`DEPLOY_V4.md` §2.1 — the exact words are in §5 of this document.

### One calibration point found while writing that requirement

The **frozen** `ArgusV4Portal` bounds its own `lockerTreasuryBps` at `<= ArgusConstants.BPS`
(`src/ArgusV4Portal.sol:505`) — no floor, and a ceiling that excludes nothing a `uint16` can
usefully hold — and `DEPLOY_V4.md` §3 feeds it from `ARGUS_V4_LOCKER_TREASURY_BPS` in `.env`. **So
the hooked line's `[1, 3000]` is still strictly tighter than the line actually being deployed
today.** The §2.1 requirement was written to bind both scripts for that reason.

---

## 2. Change 2 — the mirror check

### The verdict: REACHABLE, by two paths, and the state is not inert

The Portal already refused `dividendBps != 0` against a trackerless token. The reverse sailed
through. **Both directions are the same defect** — a launch whose token and whose splitter disagree
about whether it pays holders — and only one was caught.

```solidity
if (
    p.dividendBps == 0
        && IArgusV4LaunchTokenView(b.token).rewardTracker() != address(0)
) revert InvalidConfig();
```

**Reachability was established BEFORE the guard was written**, with a transient probe
(`test/fork/ProbeMirrorReach.t.sol`, deleted after the verdict) run against the unmodified source at
`5ee4e36`. It reached the state **through `launch()` and nothing else** — no cheatcode reached it, no
contract was called directly, no storage was written.

**PATH A — the stale config** (the framing the finding arrived in). `ArgusV4LaunchConfig` persists by
design; its own header says so: *"a creator who launches twice and changes nothing gets the same
reward mode both times."* One `setConfig(QUOTE)`, one legal dividend-bearing launch, then a second
launch at `dividendBps == 0` with **nothing touched in between**:

```
launch 1 token            0x0c542748e80c044AB29c1291f62547C384903deD
launch 1 rewardTracker    0x2473E1a35Dbb779A5E50B4437c176c63E69BBBd0
launch 1 splitter div     3000
launch 2 token            0x2084AF5bC2F5a549b841f8Abca0098D9369ff7b2
launch 2 rewardTracker    0x8B778246BFfDd984D95a5E26eeF3D6fC3D983296   <- cloned, and unfundable
launch 2 splitter div     0
launch 2 splitter tracker 0x8B778246BFfDd984D95a5E26eeF3D6fC3D983296
```

**PATH B — one transaction, no prior launch at all, and it makes the trap wider than the framing
that found it.** `dividendBps` **never reaches the token**: the frozen eight-argument seam has no
slot for it, so `ArgusV4LaunchToken._wireRewards` clones off the registry mode *alone* and cannot
know what slider the Portal was handed. `setConfig(IN_KIND)` followed by a **first** launch at
`dividendBps == 0` reaches the same state:

```
PATH B rewardTracker      0x2473E1a35Dbb779A5E50B4437c176c63E69BBBd0
PATH B splitter div       0
PATH B splitter tracker   0x2473E1a35Dbb779A5E50B4437c176c63E69BBBd0
```

**CONTROL, and it fires:** the same launch by a creator who never wrote a config gets
`rewardTracker() == address(0)`. So the two probes measure the config, and not a tracker that every
launch clones regardless.

### The state is not inert, which is what earns the bytes

A guard against a reachable-but-harmless state would still be dead weight on a contract with no
upgrade path. This state is not harmless. A cloned tracker puts **two gas-capped `setShare` calls
into `ArgusV4LaunchToken._update`**, so every transfer of the token pays for a reward stream the
launch has already decided never to fund. Measured on this fork, same launch shape, warm slots:

| | transfer gas |
|---|---|
| with the stranded tracker | ~~**13,702**~~ |
| without one | ~~**4,184**~~ |
| **surcharge, paid forever** | ~~**9,518 (3.3×)**~~ |

🔴 **WITHDRAWN, and struck out rather than deleted so the record stands.** `VERIFY_V4_PORTAL_TREASURY_CEILING.md`
V-1 refutes this table and the instrument that produced it was never committed. Reproduced since against the
committed rig, `test/fork/MeasureStaleConfigCost.t.sol` at commit `19190da`: with its `vm.cool` calls removed
that rig prints 13,616 / 4,097 for a surcharge of 9,519, which is this table to within about ninety gas, so
what was measured here was a repeat transfer between the same two parties inside one transaction, finding both
balance slots already dirty. No standalone transfer is ever in that state, and the comment's word "warm" should
have been "dirty". With `vm.cool` in place the same rig prints a surcharge of 29,519 under forge 1.5.1 against
the 37,919 its own document records, so the standalone figure moves with the toolchain as well as with the
transaction shape.

🔴 **SUPERSEDED BY `ARGUS_V4_PORTAL_CEILING_EVIDENCE.md`, WHICH IS NOW THE RECORD FOR THIS FIGURE.** This
round deleted the digits rather than replacing them. A second round, working in parallel and without
knowledge of this one, instead committed an instrument that meters both transaction shapes side by side
(`AuditHookedPortalStrandedCostTest`), and that instrument is what shipped. Integrating the two settled the
disagreement above: on forge 1.5.1 that new fixture and the `19190da` rig print **29,519** apiece, and on the
toolchain that wrote them both they print **37,919** apiece, so two instruments sharing no code agree to the
gas on whichever binary measures them while the value they agree on moves with `vm.cool`. This round's
conclusion, that no single digit belongs in unupgradeable source, survives; its remedy, deleting the figure,
did not, because a band plus a committed instrument says strictly more than silence does. See §1.3 there.

The qualitative half is unaffected and is what earns the bytes. There is no setter for `rewardTracker` and no
upgrade path on either contract, so it is permanent from the moment `launch()` returns.

### Red first, then green

Against the unmodified source the three probes passed (the state was reachable). With the guard
applied, the same three fail with `InvalidConfig()` and the control still passes:

```
[FAIL: InvalidConfig()] test_PROBE_A_staleConfigThenDividendZero()
[FAIL: InvalidConfig()] test_PROBE_B_freshConfigFirstLaunchDividendZero()
[FAIL: InvalidConfig()] test_PROBE_C_theCostOfTheStrandedTracker()
[PASS]                  test_PROBE_control_noConfigMeansNoTracker()
```

---

## 3. What the guard broke, and why it is not papered over

With the guard in and the new tests written but before these two were touched, the full fork suite
went **519 passed / 2 failed**. Both failures were real consequences, not collateral, and the
repository had already set the precedent for handling them.

**`test_L2_aRealSwapPaysTheTaxToTheSplitter`.** Its suite's `setUp` sets `RewardMode.QUOTE` for
`test_L1`, and `_launch`'s default allocation carries no dividend — exactly the shape now refused.
The allocation is spelled out explicitly instead. The test measures the **tax**, taken by the hook
before any split, so no number it asserts moved.

**`test_D3_control_atZeroDividendAllocationTheTrackerIsNeverFunded` — the substantive one.** Its
entire subject *was* the state now forbidden: `RewardMode.QUOTE` with `dividendBps == 0`. It is the
control for `test_D2`, so deleting it would have left D2's "a holder's claimable rises out of real
tax revenue" equally consistent with `distribute()` funding the tracker unconditionally.

It was moved down to where the behaviour is implemented — **the same move F-1 already forced on
`test_D4`**, and for the mirror reason. The splitter is `initialize`-permissionless, so its handling
of this configuration is not deleted; it changes standing from "the behaviour of a legal launch" to
"defence in depth against a configuration this Portal cannot produce."

**It is still a money test.** The token is real and really has a tracker; the revenue is real
token-leg revenue taken by the hook out of a real swap; `distribute()` really runs. A positive
control asserts `distribute()` moved a non-zero amount — **without it the tracker-stays-at-zero
assertion could pass over a dead instrument**, which is the failure this repository has caught in
its own tests five sessions running.

**What is lost, stated plainly:** the quote leg. The hook pays the tax to the splitter *named in the
pool*, so a second splitter over the same launch can only be handed the token leg. The claim being
controlled is "nothing reaches the tracker", and one leg reaching it would falsify that as surely as
two.

`test_D3b_thePortalRefusesTheLaunchD3ControlUsedToMake` was added beside it. Without that, D3's move
to a harness splitter is indistinguishable from a test that was quietly weakened.

---

## 4. Size and gas, against the stated baseline

**Size** — `forge build --sizes`, EIP-170 = 24,576 B, EIP-3860 = 49,152 B:

| | baseline (stated, and reproduced at `5ee4e36`) | after | delta |
|---|---|---|---|
| deployed runtime | 21,570 B — 87.77% | **21,757 B — 88.53%** | **+187 B** |
| runtime headroom | 3,006 B | **2,819 B** | **−187 B** |
| creation code | 23,213 B — 47.23% | **23,400 B — 47.61%** | **+187 B** |

**Gas** — `test_MEASURE_2_launchGasAgainstTheUnhookedPortal`:

| | gas |
|---|---|
| baseline stated at `47cc189` | 2,451,577 |
| **measured at `5ee4e36` before any edit** | **2,451,577** — identical, no drift between those commits |
| after | **2,452,831** |
| **delta** | **+1,254 (+0.0512%)** |

**Where the 1,254 goes, and it is not paid by every launch.** The two guards short-circuit on
opposite conditions, so exactly one of them ever makes the `rewardTracker()` staticcall. On a
**dividend-bearing** launch the first check makes it and the second short-circuits — cost unchanged.
On a **dividend-zero** launch the first check used to short-circuit and make no call at all; now the
second one makes it. `test_MEASURE_2` runs `RewardMode.NONE` with `dividendBps == 0`, so the figure
above is that path — **the worst case, and the only one that moved.**

The baseline reproduced exactly, which also answers the standing concern: **there was no undetected
gas drift between `47cc189` and `5ee4e36`.** Nothing in this repository asserts gas, so this remains
a measurement someone has to take, not a gate that fires.

---

## 5. The deploy-script requirement, in the words written into `DEPLOY_V4.md`

🔴 **`contracts-ark/DEPLOY_V4.md` did not exist on this branch.** It exists on `origin/arc-chain`;
`feat/v4-hooked-line` diverged at `637207a` and is missing the nine commits that include the two
which created and fixed it. The Portal's own natspec already cited "`DEPLOY_V4.md` section 8.1" from
a branch where the file was absent. **It was brought over from `origin/arc-chain` verbatim and the
new section inserted**, so the citation resolves here and the eventual merge is a mechanical
addition rather than an add/add conflict over different content. If you would rather this branch not
carry the file, that is a one-command revert of `contracts-ark/DEPLOY_V4.md` — say so.

The new **§2.1**, inserted after §2 so no existing cross-reference renumbers. The requirement itself,
verbatim:

> 🔴 **THE DEPLOY SCRIPT MUST ASSERT THE EXACT INTENDED VALUE OF `treasuryBps` BEFORE IT
> BROADCASTS, AGAINST A NUMBER WRITTEN DOWN SEPARATELY FROM THE ONE IT PASSES.** Not a range, not a
> bound, not a sanity check — the exact number.
>
> ```solidity
> // In the hooked Portal's deploy script, in the preflight, before any broadcast.
> // INTENDED_TREASURY_BPS is a constant in the script, reviewed as source.
> // treasuryBps is whatever the run is actually about to pass to the constructor.
> require(treasuryBps == INTENDED_TREASURY_BPS, "treasuryBps is not the value this deploy was reviewed for");
> ```
>
> If the value arrives from the environment, the script asserts the environment against the constant
> and **refuses**; it does not log a warning, and it does not proceed on a mismatch. A preflight that
> is expected to be red is not a control.

and, on why the bound does not cover it:

> **A range check cannot distinguish an intended 3000 from a mistyped one. Only a script that was
> told which number was meant can.** That is why the assertion above is a hard requirement on the
> script and not a note on this page: the constructor bound is deliberately not the last line of
> defence, and after the widening it is not a very good one.

§2.1 binds **both** lines and says the hookless one needs it more: `ArgusV4Portal` bounds
`lockerTreasuryBps` at `<= 10000` and nothing else, and reads it from `.env`. It also ties itself to
the existing §6 read-back rather than replacing it — the script assertion catches a bad transaction
before broadcast, the read-back catches a script asserting against the *wrong constant*, and only
the exact-value assertion survives the `65536 → 0` `uint16` truncation §6 already names.

**No deploy script was written or edited.** None exists for the hooked line anywhere in this
repository's history — checked across all branches — which is why the requirement is recorded before
the script rather than after it.

---

## 6. The frozen contracts

`tools/v4-portal-ceiling/prove-frozen-bytecode.sh`. Creation bytecode SHA-256, from clean worktrees
built with the same `lib/` and the same `remappings.txt`. **A separate script from
`tools/hooked-splitter/prove-frozen-bytecode.sh` deliberately:** that one belongs to the splitter
rework and its controls *require* the splitter to have moved. Here the splitter must be identical
and the Portal must have moved, so the controls are inverted.

```
=== the ten frozen contracts, vs origin/arc-chain ===
IDENTICAL  ArgusV4Portal            d1ae7832afae53571ad2
IDENTICAL  ArgusV4FeeLocker         aded4b59131a6adc9915
IDENTICAL  ArgusV4LaunchToken       428b8aa86fd265550a0e
IDENTICAL  ArgusV4RewardTracker     00a2a10be2caeb6db8e9
IDENTICAL  ArgusV4LaunchConfig      aaaf3bc35d8b7d20ad90
IDENTICAL  ArgusTaxToken            ab9a0a1db6c690a6e9cd
IDENTICAL  ArgusPortal              a6fb863cf809bb7a9ee1
IDENTICAL  ArgusTaxProcessor        236042e596d4654d8771
IDENTICAL  ArgusDividendTracker     5509a98b02f0e23f0db1
IDENTICAL  ArgusFeeLocker           eed954b52027c8dea6ed
  control: a one-comment edit to ArgusV4LaunchConfig hashes DIFFERENT, so the ten mean something

=== the hooked line, vs the branch base 5ee4e36 ===
IDENTICAL  ArgusV4TaxHook           ba747ce3ff55c0eeec5b
IDENTICAL  ArgusV4HookedSplitter    90e24d9d297fb0bd81a9
IDENTICAL  ArgusV4HookedLocker      c5d22fea0f9a91bf19d9
  control: ArgusV4HookedPortal hashes DIFFERENT from the base (0155cff1e266 -> 63d67ae33056),
           so the IDENTICALs above are a comparison and not a constant
EXIT=0
```

**`ArgusV4HookedSplitter.sol` was not touched.** Its bytecode is identical to the base commit, which
is a stronger statement than "no diff". The only splitter-adjacent edits are in
`test/fork/ArgusV4HookedLine.t.sol`, which the splitter branch is also likely to touch — flagged in
§8 as the one merge-conflict surface this round creates.

---

## 7. Mutants

Three added to `tools/hooked-line/mutants.json`, 42 → 45, and one existing case repaired.

| id | guard | must go red | must stay green |
|---|---|---|---|
| **MP14** | the widened ceiling | `test_F2c_theBoundIsExactlyOneToThreeThousand` | `test_F2_treasuryBpsZeroIsRefusedAtConstruction`, `test_F2d_…` |
| **MP15** | the mirror check | `test_F11_dividendZeroAgainstAClonedTrackerIsRefused`, `test_F11b_…` | `test_F11c_…`, `test_F1_dividendBpsWithNoLaunchConfigIsNowRefused` |
| **MP16** | the mirror check, from the distribution suite | `test_D3b_thePortalRefusesTheLaunchD3ControlUsedToMake` | `test_D3_control_…` |

**MP14 moves the ceiling rather than removing it** — `3_000` → `4_000`. MP3 already removes the bound
entirely; a mutant that leaves a bound in place and moves it is the failure a *widening* actually
risks, because the constructor still refuses something and still looks like a guard.

**MP16 is the pair that keeps §3's test move honest.** With the guard removed, `test_D3b` goes red
because the Portal really would build that launch again, while `test_D3_control` stays green because
it genuinely no longer depends on the Portal.

**MP3 was repaired, not left to rot.** Its anchor string quoted the old `> 1_000` line and its
`mustFail` named `test_F2c_theBoundIsExactlyOneToOneThousand`. Both would have failed as *anchor
errors* — an instrument defect wearing a code defect's error message — so both were updated.

`tools/hooked-line/mutants.json` re-serialises byte-identically at `indent=1`; verified by
round-trip before writing, so the diff is 65 insertions and 2 deletions rather than the whole file.

---

## 7a. The gate

```
make census   ->  TOTAL VIOLATIONS: 0, exit 0   (14 contracts, 41 untested paths - both pins unmoved)
make test     ->  576 passed, 0 failed          (39 suites, no RPC)
make verify   ->  exit 0
fork suite    ->  522 passed, 0 failed          (104 suites, pin 19,370,000)
```

The census pins did not move. This round adds no function and no external send, so it adds no path
for the ordering census to classify — `--expect-contracts 14` and `--expect-untested 41` are
unchanged and still assert.

🔴 **THE FORK SUITE HAD TO BE RUN AT `-j 2`, NOT `-j 4`, AND THE FIRST TWO ATTEMPTS WERE THROTTLE,
NOT FAILURE.** At `-j 4` on this cold clone `rpc.arc-scan.org` returned HTTP 429
(`edge_rate_limited`, `scope: client`) and 21 tests then 7 tests reported `FAIL … (gas: 0)` from
`vm.createSelectFork`. **That is indistinguishable from a red suite if you read only the summary
line** — the tell is `cf-ray`/`server: cloudflare` in the body and `gas: 0` on a test that does real
work. Waiting for eight consecutive clean `eth_blockNumber` probes and re-running at `-j 2` gave
522/522 with zero failures. **No test was changed between the throttled runs and the clean one.**

---

## 8. What a reviewer should know

- **The one merge-conflict surface this round creates is `test/fork/ArgusV4HookedLine.t.sol`.**
  `ArgusV4HookedSplitter.sol` was not touched as instructed, but the guard made two of that file's
  tests newly illegal and they had to move. If the splitter branch also edits `test_D3`/`test_L2`,
  that is where it will collide.
- **`DEPLOY_V4.md` arrives on this branch from `origin/arc-chain`** (§5). 806 lines of it are
  verbatim mainline content; only §2.1 is new.
- **`test/fork/ProbeMirrorReach.t.sol` was deleted after it returned its verdict.** Its four
  measurements are transcribed in §2 above. It was a reachability instrument, not a regression test —
  the permanent tests are `test_F11`, `test_F11b`, `test_F11c`, `test_F11_control` and `test_D3b`.
- **`TileKeyUnavailableError`-class note:** the mirror guard's revert branch has `n = 2` real
  reachable paths, both demonstrated, not fixtures.
- 🔴 **`forge fmt` was deliberately NOT run, and this is not laziness.** `src/ArgusV4HookedPortal.sol`
  is already 148 diff-lines away from `forge fmt` at the base commit — the repository does not
  enforce it on this file and `make verify` does not call it. More to the point, **`forge fmt`
  collapses both the existing F-1 check and the new mirror check onto one line each**, which would
  break the anchor strings MP7 (existing) and MP15/MP16 (new) match against. The new guard is written
  in the same multi-line layout as the guard above it, on purpose.
- The +187 B leaves **2,819 B** of EIP-170 headroom. Not tight, but the direction is one way on a
  contract with no upgrade path, and this round spent 6.2% of what was left.
