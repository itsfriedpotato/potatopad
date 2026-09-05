# Remediation — `ArgusV4Portal.sol`, against the independent audit

**Branch:** `remediate/v4-portal`, cut from `feat/v4-portal` = `2a6f977`.
**Audit under remediation:** `AUDIT_V4_PORTAL.md`, which lives on branch `audit/v4-portal` = `f0885f1`
and is deliberately NOT duplicated here — read it with
`git show audit/v4-portal:contracts-ark/AUDIT_V4_PORTAL.md`. **Its five test suites ARE committed on
this branch**, because they existed only in a working tree and every reproduction below needs them;
the audit flagged that gap itself. They are the auditor's instruments, unmodified.
**Subject's own report:** `contracts-ark/V4_PORTAL_REPORT.md`, corrected in place by this work.
**Chain:** Arc mainnet 5042, `https://rpc.arc-scan.org`. All fork suites `--threads 1`.
**Nothing was deployed to any chain. Every on-chain line below is an `eth_call`.**

---

## SUMMARY

All three findings **reproduced** before anything was changed, and all three are closed.

| | finding | reproduced? | closed by |
|---|---|---|---|
| **F1** | HIGH — the mutation harness's baseline gate closes one instant, not the class | **YES, both variants, exactly as described** | a per-mutant positive control (`V4PortalMutationCanary`), per-suite attribution, `ENV_FAULT` exiting 3 |
| **F2** | MEDIUM — the FDV envelope's instrument cannot fail, and the sibling pad's `spacing/2 + 1` was right | **YES — 5 of the report's OWN 1,786 grid points exceed 100 ticks, worst 100.981110** | a replacement instrument that measures the opened price against the target through real launches, covered by `M22` |
| **F3** | MEDIUM — the supply guarantee is anchored on a caller argument | **YES — a hidden 10× premint launched with 909 bps in the curve** | one line: `SupplyNotAnchored` in `_mintCurve`, read last, covered by `M23` |

**Two results run against the audit rather than for it, and both are load-bearing:**

1. 🔴 **The audit's proposed fix for F1 was measured and REJECTED.** It recommended refusing any
   result whose failing-test set is exactly `{setUp()}`. `setUp()` constructs the Portal, so a
   mutant that breaks the **constructor** kills there too against a perfectly healthy endpoint.
   That rule would have converted a genuine kill into a false SURVIVED — the same dead-instrument
   class pointed the other way. Measured, not argued (§1.3). A finding can be right and its remedy
   wrong.
2. 🔴 **One leg of the audit's F3 severity argument does not hold, and it makes F3 stronger.** It
   argued severity down partly on "the intended implementation is not one that premints —
   `ArgusTaxToken` mints exactly once", while establishing elsewhere in the same document that
   `ArgusTaxToken` **cannot be `tokenImpl`** (different `initialize` selector). Measured here: the
   number of contracts under `src/` implementing the seam selector `0xc4ee371e` is **ZERO** (§3.3).
   The mitigation is unavailable because the token that supplies it cannot be the seam.

**The honest mutation numbers after the F1 fix: 24 mutants, 19 KILLED, 4 SURVIVED, 1 NOT_APPLIED,
0 unexpected, 0 ENV_FAULT.** The count moved only because M21/M22/M23 were added. **The SURVIVOR SET
IS UNCHANGED** — M6, M7, M8, M10, exactly as published. So F1 was a *latent* defect: the instrument
could lie, and did when tripped, but had not in fact corrupted the table. That is the less
interesting outcome and it is stated plainly because the other one would have been the headline.

**`ArgusV4FeeLocker.sol` was not touched.** `sha256 05a09afaa942d07653b1250af97dcaf3e1c04c3ade64fb348124d346b623b7ba` — §6.

---

# 1. F1 — the harness

## 1.1 The defeat, reproduced

`scratchpad/trip-proxy.mjs`: a JSON-RPC proxy that forwards faithfully to `rpc.arc-scan.org` for
6,000 ms after its first request and returns HTTP 429 thereafter. Unmodified harness at `2a6f977`:

```
$ ARC_RPC_URL=http://127.0.0.1:8599 node tools/v4-portal/mutate.mjs --only M6-quote-ceiling-removed
baseline: 1 selector(s) must be green before mutating
  baseline V4PortalLaunchTest: green
[M6-quote-ceiling-removed] KILLED (expected SURVIVED) *** UNEXPECTED ***  killers: setUp(), setUp()
      "failing": [ "setUp()", "setUp()" ]

$ ARC_RPC_URL=http://127.0.0.1:8600 node tools/v4-portal/mutate.mjs --only M8-supply-floor-removed
  baseline V4PortalLaunchTest: green
[M8-supply-floor-removed] KILLED (expected SURVIVED) *** UNEXPECTED ***  killers: setUp(), setUp()
```

Both mutants genuinely SURVIVE — confirmed in the same session against the live endpoint
(`[M6-quote-ceiling-removed] SURVIVED (expected SURVIVED) as expected`). **Both variants reproduce
exactly as the audit describes, including the `setUp(), setUp()` killer list.**

The raw failure text, captured rather than assumed:

```
[FAIL: vm.createSelectFork: could not instantiate forked environment with provider 127.0.0.1;
       Max retries exceeded HTTP error 429 ...] setUp() (gas: 0)
```

## 1.2 Why the evidence the audit pointed at is not sufficient

The audit's fix: *"refuse any result whose failing-test set is exactly `{setUp()}`. The harness
already collects that set and nothing reads it."* The first half is right; the second is the fix, and
it does not survive contact.

**`setUp()` calls `setUpPortal()`, which calls `new ArgusV4Portal(...)`.** So a mutant that breaks
the constructor kills at `setUp()` too. Measured against the **live, healthy** endpoint, with the
`stateView_.poolManager()` cross-link inverted:

```
[FAIL: InvalidConfig()] setUp() (gas: 0)
Suite result: FAILED. 0 passed; 1 failed; 0 skipped
```

Failing set: exactly `["setUp()"]`. **Indistinguishable from the environment fault by the proposed
rule, and a genuine kill.** Adopting it would have closed one dead instrument by opening another —
and the new one fails in the score-*reducing* direction, which is quieter and would not have been
noticed by anyone reading for an inflated number.

The revert *reason* does distinguish them (`InvalidConfig()` vs `vm.createSelectFork: … 429`), but a
rule built on cheat-code error strings is brittle in the wrong way: a fault arriving **after** the
fork is instantiated produces neither string and fails a named test, not `setUp()`, so the `setUp()`
signature is not even a complete detector of the fault it was proposed for.

## 1.3 What replaced it

**`test/fork/V4PortalMutationCanary.t.sol`** — three tests, and the two properties that matter are
structural:

* **It imports nothing from `src/`.** Only `forge-std/Test.sol`, `test/utils/Arc.sol` and
  `test/utils/ArcV4.sol`, both of which are address/interface libraries with **zero imports** of
  their own (verified). No mutation the harness can apply can move a single result in it, so a red
  canary means the environment and never the subject.
* **It depends on the endpoint exactly the way every mutated suite does** — `vm.createSelectFork` at
  the same pin, 19,100,000 — plus four code reads and two calls taken *after* the fork exists, so a
  fault arriving between fork creation and the assertions is caught as well. Its live values
  (`getSlot0` on a real 1% USDC-paired pool: sqrtPriceX96 `35431911422859142059240686464290402612`,
  tick `398390`, lpFee `10000`) were read at the pin with `cast call`, not copied from a report.

**`tools/v4-portal/mutate.mjs`** now runs the canary in the **same forge invocation** as each
mutant's own suite and attributes results **per suite**, parsing forge's own
`Ran N tests for <path>:<Contract>` grouping — because a flat list of failing test names cannot say
which contract failed, and that attribution is the whole fix.

| canary | subject suite | verdict |
|---|---|---|
| GREEN | RED | **KILLED** — the guard fired |
| GREEN | GREEN | **SURVIVED** — a hole, reported as one |
| RED | RED | **ENV_FAULT** — unattributable, never a kill, run exits **3** |
| RED | GREEN | SURVIVED, flagged — sound, since a red environment cannot produce a green fork suite (this is a unit-only selector) |

**Verified in all four quadrants, not asserted:**

```
tripped endpoint, M6   ->  ENV_FAULT ... NOT counted as a kill ***  canary: setUp()      exit 3
tripped endpoint, M8   ->  ENV_FAULT ... NOT counted as a kill ***  canary: setUp()      exit 3
healthy endpoint, M6   ->  SURVIVED (expected SURVIVED) as expected
healthy endpoint, M21  ->  KILLED  (expected KILLED)  as expected   killers: setUp()   canary: GREEN
```

**`M21-constructor-crosslink-inverted` is kept permanently in the mutant set.** It is the control
that goes red if anyone ever replaces the canary with a `setUp()` name check — and it independently
closes one entry on the audit's own list (B.4) of load-bearing lines with no mutant at all.

## 1.4 The honest re-run

`node tools/v4-portal/mutate.mjs`, full set, live endpoint, from the settled tree.

```
24 mutants   19 KILLED   4 SURVIVED   1 NOT_APPLIED   0 unexpected   0 ENV_FAULT
canary: GREEN on all 23 evaluated mutants (M5 does not compile, so no suite ran)

SURVIVED     M6  M7  M8  M10          (all four flagged expectSurvive)
NOT_APPLIED  M5                       (does not compile - solc 1284)
new          M21 KILLED (killers: setUp())
             M22 KILLED (killers: test_L7_theOpenedPriceIsWithinSpacingHalfPlusOneOfTheTarget())
             M23 KILLED (killers: test_L8_aHiddenPremintIsRefusedAndTheHonestTwinLaunches())
```

**The true survivor count did NOT go up.** Said loudly because the brief asked for it loudly if it
had: it did not. The four survivors are the same four the report published, each already explained.
F1 was a defect in what the instrument *could* report, not in what it *had* reported.

## 1.5 The instrument sweep — count the instances, including zero

**Scope, stated because "this branch" is 262 files and most of them are a website.** The population
swept is every instrument that bears on `ArgusV4Portal`: **72 test functions across 8 suites**
(3 branch-owned, 5 audit-owned — committed here for the first time, unmodified), plus the mutation
harness. The class hunted is the one
F1 and F2 are both instances of: **concludes from an absence of failure without establishing that the
thing could have failed.**

**COUNT: 12, in three shapes.**

**(a) Cannot go red at all — failure is swallowed by a low-level `.call` and only logged: 7.**
All seven are audit-owned, all in `AuditV4PortalTokenSeam.t.sol`, all reached through `_tryLaunch`,
which returns `(ok, ret)` from `address(p).call(...)` and never asserts on `ok`:
`test_S3`, `test_S4`, `test_S5`, `test_S6`, `test_S7`, `test_S8`, `test_S10`.

These are deliberately a **compatibility matrix** and the suite carries real assertions elsewhere
(`test_S0`, `test_S2`, `test_S11`, `test_S12`), so this is a characterisation, not an accusation.
But it has a concrete cost that landed in this session: **`test_S8` still PASSES against the fixed
Portal while its own log now reads `hiddenPremint: REVERT 0xb077f844` — `SupplyNotAnchored()`.**
A green `test_S8` is evidence of nothing in either direction; only reading its log tells you whether
the finding is open or closed. **If those seven are ever cited as a regression gate, they are not
one.**

**(b) Publishes a number with no bound — any number passes: 2.**
`test_F2_priceOfOneSquatV4VersusV3` (the 143×/140× gas ratio) and `test_G2_launchGasBothOrientations`.
Both audit-owned. Legitimate as tables; not gates. (`test_L2_fdvMargin_*`, branch-owned, is in this
family but does assert — at a deliberately generous 200 bps, and says in its own comment that the
point is the table. That bound is 200× too loose to have settled the 100-vs-101 question, which is
part of why F2 survived.)

**(c) The tautology shape — the bound is a property of the assertion, not of the subject: 2, both
branch-owned, both corrected by this work.** `test_U1_fdvEnvelopeAcrossTheWholeReachableRange` and
`test_U1_fdvEnvelopeAcrossSupply`, through the shared `_errors` helper. This is F2 and is §2.

**Plus the harness itself: 1** (`tools/v4-portal/mutate.mjs`), which is F1 and is §1.

**One classifier false positive, recorded so the count is honest.** An automated pass also flagged
`test_L3_control_theRealShapePasses` as assertion-free. It is not in the class: it calls
`harness.verify(b)` directly, and a revert fails the test, so the revert **is** the assertion. My
first version of the sweep also produced three more false positives by splitting function bodies at
the next `function test` and so missing assertions that live in helpers — corrected by resolving
helper calls three deep before classifying. **A sweep for dead instruments that was itself a dead
instrument is the joke that writes itself, and it is recorded rather than quietly fixed.**

**And one measurement that is stronger than the audit's claim.** The audit said the envelope test is
"the one place that warning was not applied". Measured, by mutating `_alignToSpacing` to truncate and
running the whole unit suite: of **14** unit tests, exactly **one** goes red
(`test_U2b_thePortalsOwnAlignmentRoundsToNearest`). `test_U1_fdvEnvelopeAcrossTheWholeReachableRange`,
`test_U1_fdvEnvelopeAcrossSupply`, `test_U2_alignmentIsExactAndNeverNegates` and
`test_U2_theTwoOrientationsAreMirrorImages` **all stay green**. So the branch has **four**
mutation-dead alignment instruments, not two. The two `test_U2_*` are honest about being checks on a
reimplementation and are left as they are; the two `test_U1_*` were not, and are corrected.

**Instances found in the branch's own FORK suite: ZERO.** Every refusal test there carries a
`vm.expectRevert` and a named positive or negative control — `test_U2_theMulDivPanicIsUnreachable…`
carries an explicit `CONTROL FAILED: the unguarded form does not panic, so the fix proves nothing`,
`test_U3_noEscapeHatchByAnyName` carries three controls for its own substring matcher, and
`test_L4_thereIsNoBranchThatAcceptsAnExistingPool` carries a negative control in the same block. The
discipline this branch claims for itself is real in the fork suite; it failed in exactly two unit
tests and in the harness.

---

# 2. F2 — the envelope

## 2.1 The overrun IS in the report's own grid

The report's grid: supply `1e27`, `fdv = 1 → 1e20` stepping `fdv*21/20 + 1`, both orientations,
**1,786 points**. Re-run point for point against `t*`, the exact real-valued tick of the requested
ratio (`ln(a1/a0) / ln(1.0001)` at 80 significant digits):

```
grid points priced (both orientations)                  1786
THE REPORT'S INSTRUMENT   worst |align(t) - t|           100
THE QUANTITY THAT MATTERS worst |tickStart - t*|         100.981110
points exceeding 100 ticks                               5 of 1786   (0.280%)

  tokenIs0=True   fdv6                    222   tickStart -567800   |err| 100.415623
  tokenIs0=True   fdv6                2027394   tickStart -476600   |err| 100.819345
  tokenIs0=True   fdv6              581967995   tickStart -420000   |err| 100.291433
  tokenIs0=True   fdv6         14160676954845   tickStart -319000   |err| 100.981110   <- worst
  tokenIs0=True   fdv6       4064832998358307   tickStart -262400   |err| 100.401328
```

**It is there, and the audit's figure reproduces to six decimal places.** All five are
`token is currency0` — the negative-tick orientation, 60% of launches by the report's own census.

**The model was validated before it was believed.** `scratchpad/tickmath.py` is a port of
`src/libraries/TickMath.sol` written from the source file: 356 round-trip ticks exact, and it
reproduces the report's own published intermediates (`tickStart = -405400`, `unsnapped = -405323` at
supply 1e27 / FDV $2,500) to the digit.

## 2.2 Why the old instrument could not have said so

`_errors` computes `tickErr = _align(unsnapped) − unsnapped`. `|align(t) − t| <= spacing/2` is true
for **every `int24` `t`**, with no FDV, supply or orientation in it — and `_align` there is the
test's own copy of `_alignToSpacing`, so it is also immune to every mutation of the Portal (measured,
§1.5). The report elevated that assertion after abandoning the bps envelope and published an
instruction from it: *"do not inherit `spacing/2 + 1` either"*. The instruction was drawn from a
quantity that cannot report anything else.

**Mechanism, and the report's argument is right on one side only.** `getTickAtSqrtRatio` floors;
`_alignToSpacing` breaks ties **away from zero** (`r <= -spacing/2` ⇒ round down). On the positive
side the rounding boundary sits at an integer remainder, so `t*` and `floor(t*)` fall the same side
of it and the floor is absorbed — exactly as the report argues. On the negative side, when
`k ≡ −100 (mod 200)` and `t* = k + f` with `f ∈ (0,1)`, the code rounds down while the nearest
multiple is up, and the error is `100 + f → 101`.

## 2.3 The replacement instrument, and its margins

**`test_L7_theOpenedPriceIsWithinSpacingHalfPlusOneOfTheTarget`**, in
`test/fork/ArgusV4Portal.t.sol` (new contract `V4PortalOpenedPriceMarginTest`). It drives **six real
launches** against the live Arc PoolManager, reads the opened tick out of **live StateView** rather
than out of anything the Portal remembers, and brackets the exact target with integer arithmetic:

* `k` = the greatest integer tick whose price is `<= a1/a0`, by binary search over the **contract's
  own `getSqrtRatioAtTick` lattice**, using `Math.mulDiv(u, a0, a1) <= 2**96` — no logarithm, no
  floating point, no copy of the Portal's forward maths.
* `t*` therefore lies in `[k, k+1)`, so the reported margin `m = tickStart − k` **certifies**
  `e = tickStart − t*` in `(m−1, m]`. `|m| <= 100` is exactly `|e| < 101`.
* Whether `|e| > 100` is settled by one further exact comparison at `tickStart ± 100`.
* Precision, stated: two floors at `2**-96` relative, so the bracket is exact except within ~1e-25
  ticks of a boundary — against margins of ~1e-3 ticks. Twenty-two orders of clearance.

**MARGINS, per orientation, through the real `launch`:**

| supply | target FDV | orientation | tickStart | margin `m` | `\|e\| > 100` |
|---|---|---|---|---|---|
| 1e27 | $14,160,676.95 | currency0 | −319000 | **−100** | **YES** |
| 2.209778…e30 | $187,049,714.89 | currency0 | −370200 | **−100** | **YES** |
| 8.297417…e29 | $5,952,813,850.32 | currency0 | −325800 | **−100** | **YES** |
| 1e27 | $2,500.00 | currency0 | −405400 | −77 | no |
| 1e27 | $14,160,676.95 | **currency1** | 318800 | −99 | no |
| 1e27 | $2,500.00 | **currency1** | 405400 | 78 | no |

```
L7 worst |margin| in ticks                           100
L7 launches whose true error exceeds 100 ticks         3
```

The three `YES` rows are the audit's E2 and E3 plus the worst point in the report's own grid. **None
is exotic**: E2 is a $187 M launch, and the grid point is a $14.16 M launch of an ordinary 1e27
supply. The two `currency1` rows are the mirrored inputs and they are *not* over — the overrun is
one-sided, which is the mechanism rather than a coincidence.

**The two models agree to the unit on all six rows** — Python (unbounded integers + 80-digit
`Decimal`) and Solidity (256-bit `mulDiv`), different arithmetic, same answers.

## 2.4 Proof the new instrument can fail

`M22-align-floors-against-the-opened-price` applies the same truncation as M13 and aims it at this
test. Measured:

```
[FAIL: the opened tick is 101 or more ticks from the target:
       the envelope is wider than spacing/2 + 1: 123 > 100]
       test_L7_theOpenedPriceIsWithinSpacingHalfPlusOneOfTheTarget()
```

It also carries a **reachability control** — `assertGe(overs, 3)` — so if the sweep ever stops
reaching the region where the old bound fails, the test says so instead of quietly becoming the
tautology it replaced.

## 2.5 The report, corrected in place

`V4_PORTAL_REPORT.md` §3: the paragraph *"Do not inherit the sibling's ±1%, and do not inherit
spacing/2 + 1 either… the sweep reaches 100 and never exceeds it"* is **struck through, kept
visible**, and followed by a `🔴 CORRECTION` block carrying the grid reproduction, the mechanism, the
six real-launch margins, and the sentence the audit asked for:

> **THE BOUND IS `spacing/2 + 1` = 101 TICKS, OPEN. THE SIBLING PAD ON 4663 IS RIGHT. CARRY ITS
> NUMBER BACK UNCHANGED.**

`test_U1_*`'s natspec is corrected in place too: it now says it bounds **the snap** and nothing more,
names why it could not fail, and points at `test_L7_*`.

---

# 3. F3 — the supply anchor

## 3.1 Reproduced

`test_S8_hiddenPremintLaunchesAndTheLockIsHollow`, against `2a6f977`, unmodified:

```
  hiddenPremint: LAUNCHED
  totalSupply        11,000,000,000,000,000,000,000,000,000
  in the v4 curve         999,999,999,999,999,999,745,830,432
  held by creator      10,000,000,000,000,000,000,000,000,000
  curve share (bps)           909          (9.09%)
  launchFdv reports    27,288,184,643   vs the 2,500,000,000 requested
```

And `test_S9_postLaunchMintable` — honest at launch, one owner mint afterwards — curve share **99
bps**, `launchFdv` 250,555,149,909. **Both reproduce to the unit.** Every check in `_verifyPosition`
passed; `TokenCreated`, `CurveOpened` and `PositionBound` were all emitted.

## 3.2 Who deploys the launched token — read from the code, not inferred

**The Portal does.** `_deployParts` calls `Clones.cloneDeterministic(tokenImpl, tokenSalt)`, and
`tokenImpl` is a constructor `immutable`. **A caller cannot substitute a token.** What enforces that,
line by line:

| # | fact | where |
|---|---|---|
| 1 | `launch` takes **no token address**. `V4LaunchParams` is `{name, symbol, totalSupply, startFdvUsdc6}` — four fields, none an address | `src/ArgusV4Portal.sol:114` |
| 2 | the clone's code is fixed by `tokenImpl`, chosen at **deploy** time | `:562` |
| 3 | `tokenImpl` is `public immutable`, assigned once in the constructor; **grep for it returns 5 sites and none is a setter** | `:350`, `:479` |
| 4 | CREATE2 from `address(this)` with initcode fixed by `tokenImpl`, so no one else can occupy the address | `Clones.cloneDeterministic` |
| 5 | `assert(b.token == predicted)` re-checks the address the salt loop vetted | `:565` |

So a hostile token is a **deploy-time** choice by whoever deploys the Portal — not a caller's. **That
is why F3 is Medium and not High, and the audit's severity call is right.**

## 3.3 But one leg of the audit's mitigation is not available

The audit argued down partly on: *"the intended implementation is not one: `ArgusTaxToken` mints
exactly once in `initialize`."* It also established — correctly, and I re-verified it — that
`ArgusTaxToken` **cannot be `tokenImpl`**: the seam is
`initialize(string,string,string,uint256,address,address,address,address[])` = `0xc4ee371e`, and
`ArgusTaxToken.initialize` takes one `InitParams` struct (`src/ArgusTaxToken.sol:174`). Both cannot
be true at once.

**COUNT THE INSTANCES, measured over every compiled artifact's `methodIdentifiers`:**

```
contracts under src/ implementing 0xc4ee371e                        0
implementations anywhere in the repo                                1   test/utils/ArgusV4LaunchTokenMock.sol
                                                                        (a test double)
+ the interface declaration and 11 hostile mocks in the audit's own suite
```

**The production `tokenImpl` this Portal would be deployed with does not exist yet.** So the
guarantee could not have rested on its properties, and the honest response is a line of code rather
than a note about a token that cannot be the seam. F3's severity is unchanged; its *mitigation* is
weaker than the audit recorded.

## 3.4 The fix

One functional line, in `_mintCurve`, plus a named error:

```solidity
if (IERC20(b.token).totalSupply() != b.supply) revert SupplyNotAnchored();   // = 0xb077f844
```

**Placed last, and that placement is the argument.** It is the final instruction in the transaction
that can observe the supply, so it also refuses a token that inflates **during** the mint — inside
its own `transferFrom`, for instance — which a read taken right after `initialize` would not see. The
residue burn is a transfer to `0x…dEaD` and does not reduce `totalSupply()`, so it does not disturb
the equality.

**What it does not buy, asserted rather than conceded in prose.**
`test_L8_theAnchorDoesNotBoundWhatTheTokenDoesAfterwards` launches an owner-mintable token honestly,
mints once afterwards, and asserts the curve's share goes **9,999 → 99 bps**. Nothing inside one
transaction bounds that. It is written as a test, with the number in it, so it goes red if someone
later believes the anchor closed this half too.

**The seam natspec now declares the dependency** — any `tokenImpl` must mint exactly `totalSupply`
and not inflate during the mint; nothing bounds it afterwards; and the count above is recorded there.
§7 of the report gains item **1b** naming this as an unmeasured gap, which is where the audit
correctly said it should have been.

## 3.5 Proof the new check is RED under a mutant

`M23-supply-anchor-removed` keeps the line, the error and the read, and neuters only the comparison —
the narrowest possible way to ask whether the comparison is what refuses:

```
[M23-supply-anchor-removed] KILLED (expected KILLED) as expected
    killers: test_L8_aHiddenPremintIsRefusedAndTheHonestTwinLaunches()
    canary: GREEN
```

**And the test carries its own positive control**: the identical mock with the hidden mint set to
zero launches normally in the same test, so a refusal is attributable to the premint and not to a
broken mock. Without it, "the hostile token is refused" would also be satisfied by a mock that cannot
launch at all.

**Against the audit's own instrument**, `test_S8` now logs
`hiddenPremint: REVERT 0xb077f844` = `SupplyNotAnchored()`. It still *passes*, because it has no
assertion — see §1.5(a).

## 3.6 What this changes for F4

`launchFdv` reads `IERC20(token).totalSupply()` while the launch priced from `p.totalSupply`. The
anchor makes those two **equal at launch**, so F4(a) is closed for the launch instant. It does **not**
close F4(a) or F4(c) afterwards, because the anchor does not bind a later mint — both remain
reachable for a supply-mutating `tokenImpl`. **F4(b) — `launchFdv` returning 0 for a real launch at
an extreme FDV — is untouched by any of this and remains open**, as the audit says: it needs only an
admitted-but-absurd FDV and no token behaviour at all. F4 was LOW and is left LOW and open.

---

# 4. `DEPLOYED.md` — the stale number, and what it changes

**`tokenCount()` is 1, not 0.** Re-read live at head block **19,195,292**, not taken from the audit:

```
ArgusPortal.tokenCount()              1
ArgusPortal.getTokens(0, 10)          [0xeCe5cA8bf9220718E5727754026757512212cb3c]
token.name() / symbol()               "Argus" / "ARGUS"
token.totalSupply()                   1e27
launches(token).bonded                true          <- ALREADY GRADUATED
launches(token).pool                  0x6A3bAcAa6493734c1Ac221EBF42CF530A96C1e02
token.mainPool()                      0x6A3bAcAa6493734c1Ac221EBF42CF530A96C1e02
token.graduated()                     true
token.config()                        (buyTax 100, sellTax 100, creator 10000, burn 0, dividend 0)
token.balanceOf(mainPool)             1.8173e26     (18.17% of supply still in the v3 curve)
```

**The audit's reading is confirmed in every particular**, and I checked the one thing it asserted
without showing — that `mainPool` is a genuine **v3** pool: `token0()` `0x3600…0000`, `token1()` the
ARGUS token, `fee()` 10000, `factory()` `0xf0db7b58379503491d857dB50AC9ece64c653918`, which is Arc's
v3 factory in `test/utils/Arc.sol`.

The `0` was true at deployment and was never re-read. **A number recorded once under the caption
"read back off chain after deployment" reads as a live fact forever** — that is the defect, not the
digit.

## What it changes for the tax-token seam that §6 leaves open

§6 discusses `setMainPool(address)` as a design question about a token line with no instances. **It
is not a design question any more.** There is one live, graduated `ArgusTaxToken` in production whose
`mainPool` is a v3 pool address and whose buy/sell rules are keyed on that address
(`ArgusTaxToken._update` compares `from`/`to` against `mainPool`, `:338`). Three consequences:

1. **The seam question is now a MIGRATION question.** Whatever `mainPool` becomes under v4, the
   answer has to be reachable for a token already deployed, already graduated, already taxing against
   a v3 address. Clones point at an implementation at `0x122c82cfcA7a3A2227285cC21f4522e8f551DB3A`
   which is **not upgradeable**, so a new interface means a new implementation and the live token
   keeps the old one forever.
2. **A v4 launch of this line cannot reuse `mainPool` at all.** Under v4 there is no pool address to
   pass; a tax rule keyed on an address has nothing to key on. That is constraint C-11, and it now
   has a production instance behind it rather than a hypothesis.
3. **The first-order blocker is still the initializer.** Different selector, so this line could not be
   `tokenImpl` even if `mainPool` were solved. Both have to move together, and one of them is an
   interface change on live code.

---

# 5. The audit's claims, and what did not reproduce

**Everything material reproduced.** The list below is the residue, and it is short on purpose: the
brief said a finding that does NOT reproduce is the most important result, and there is no such
finding here. What there is, is one **remedy** that does not survive and two **citations** that drift.

| audit claim | outcome here |
|---|---|
| F1 — the gate is defeated by a late trip, both variants, `killers: setUp(), setUp()` | **REPRODUCED exactly** |
| F1's proposed fix — refuse a failing set of exactly `{setUp()}` | 🔴 **DOES NOT SURVIVE.** A constructor mutant kills at `setUp()` against a healthy endpoint (§1.2). Rejected and replaced |
| F2 — the report's own 1,786-point grid contains a 100.98-tick point | **REPRODUCED**, worst 100.981110, 5 points of 1,786 |
| F2 — E2 and E3 through the real `launch` (100.999695, 100.999689) | **REPRODUCED to six decimals**, by a Solidity instrument using different arithmetic from the audit's Python |
| F2 — "the envelope test is the ONE place that warning was not applied" | **UNDERSTATED.** Measured: **four** unit tests are mutation-dead under an alignment mutant, not two (§1.5) |
| F3 — hidden premint launches at 909 bps; post-launch mint reaches 99 bps | **REPRODUCED to the unit** |
| F3's mitigation — "`ArgusTaxToken` is fixed-supply, so the intended impl is not one that premints" | 🔴 **DOES NOT HOLD.** `ArgusTaxToken` cannot be `tokenImpl` (the audit's own R5). Zero `src/` implementations of the seam exist (§3.3) |
| the withdrawn finding — `ArgusTaxToken` self-exempts the Portal, so a tax-shaped token launches | **CONFIRMED from source, and it stays withdrawn** (§5.1) |
| `ArgusTaxToken` is fixed-supply: `_mint` once, `_burn` never | **CONFIRMED** — `_mint` count 1 (`:224`), `_burn` count 0 |
| `DEPLOYED.md` `tokenCount()` is 1, ARGUS graduated, `mainPool` a v3 address | **CONFIRMED live at head 19,195,292**, plus the v3-ness checked, which the audit asserted without showing |
| `isExempt[p.portal]` at `ArgusTaxToken.sol:217` | **citation drifts by 2 — it is `:215`.** The fact holds |
| the `isExempt` short-circuit at `:328–334` | **citation is approximate — the short-circuit is `:329`, the venue rule it precedes is `:338`.** The fact holds |
| D.3 — 17 pools at fee `0x800000` vs the report's 10 | **NOT RE-MEASURED here.** An off-chain full-history sweep is out of this remediation's scope, and the audit's own conclusion is that the larger number *strengthens* the report's argument. Left as the audit states it, with both numbers on the record |
| F5, F6 — one-deep single-sidedness, the etched quote-asset precompile | **ACCEPTED without independent re-measurement** and corrected in the report as R4 and R3. Both are readings of code and fixtures in this tree rather than novel measurements, and both are checkable by inspection |

## 5.1 The withdrawn finding, recorded so nobody re-derives it

The audit raised and then withdrew *"the `_deployParts` exemption list is a defect"*. **It stays
withdrawn, and the reason is now written into `V4_PORTAL_REPORT.md`** so the next reader does not
re-find it. Re-verified from source here:

```
src/ArgusTaxToken.sol:215   isExempt[p.portal] = true;               <- the token SELF-EXEMPTS the Portal
src/ArgusTaxToken.sol:329   if (isExempt[from] || isExempt[to]) {    <- checked FIRST
src/ArgusTaxToken.sol:338       ... revert PreGraduationPoolTransfer();  <- the venue rule, BEHIND it
```

The Portal is the `from` of the settle transfer, so the short-circuit fires and the venue rule is
never reached. A faithfully tax-shaped token **launches**. The audit's `PreGraduationBlockToken` and
`MaxWalletToken` fail only because they omit that self-exemption — they are wrong about the product —
so their refusals are token-CLASS results and are **not** evidence about `ArgusTaxToken`.

What survives is a note, not a finding: `_deployParts`' comment enumerates the PositionManager and
Permit2 as "only ever the SPENDER" and omits the **PoolManager**, which in the traced mint is a `to`
and is the `from` of every later fee payout. Enumeration incomplete; conclusion right.

---

# 6. Suite counts, and proof the locker is unchanged

## 6.1 Before and after

| | before (`2a6f977`) | after (`remediate/v4-portal`) |
|---|---|---|
| unit gate (`--no-match-path 'test/fork/*'`) | 366 passed, 16 suites | **366 passed, 16 suites, 0 failed, 0 skipped** — unchanged, no unit tests added |
| `test/fork/ArgusV4Portal.t.sol` | 22 tests, 8 suites | **25 tests, 10 suites, all passed** (+`V4PortalOpenedPriceMarginTest`, +`V4PortalSupplyAnchorTest`) |
| `test/fork/V4PortalMutationCanary.t.sol` | did not exist | **3 tests, all passed** |
| the audit's five suites | 30 tests, **untracked — in a working tree only** | **30 tests, all passed** against the fixed Portal, and now **committed** so the reproductions above are runnable |
| `test/fork/ArgusV4FeeLocker*` | 25 tests | **25 tests, all passed** — the frozen contract's own gate |
| mutants | 21 → 16 K / 4 S / 1 NA | **24 → 19 KILLED / 4 SURVIVED / 1 NOT_APPLIED, 0 unexpected, 0 ENV_FAULT** |

Net new tests in this remediation: **6** (1 envelope, 2 supply anchor, 3 canary). Net new mutants:
**3** (M21, M22, M23), all KILLED.

## 6.2 `ArgusV4FeeLocker.sol` IS UNCHANGED

```
$ git diff --stat feat/v4-portal -- contracts-ark/src/ArgusV4FeeLocker.sol
(no output)

$ shasum -a 256 contracts-ark/src/ArgusV4FeeLocker.sol
05a09afaa942d07653b1250af97dcaf3e1c04c3ade64fb348124d346b623b7ba
```

**Byte-identical to the hash the audit recorded at `2a6f977` and to the hash `V4_PORTAL_REPORT.md`
pins.** Re-checked after the full 24-mutant run, which transiently rewrites `src/ArgusV4Portal.sol`
and restores it from its own `.mutbak` in a `finally` block. It touches no other file, and this hash
is the check on that claim rather than the claim itself.

## 6.3 The only functional change to `ArgusV4Portal.sol`

```
$ git diff feat/v4-portal -- contracts-ark/src/ArgusV4Portal.sol   (comments stripped)
+    error SupplyNotAnchored();
+        if (IERC20(b.token).totalSupply() != b.supply) revert SupplyNotAnchored();
```

72 insertions, 7 deletions — **two of them code, the rest natspec.** The external ABI is unchanged
(errors do not appear in `methodIdentifiers`), so `test_U3_externalSurfaceIsExactlyThis`'s
twenty-two-entry enumeration still passes, which it does.

`sha256(src/ArgusV4Portal.sol)` = `b1622ffa58b65b17ddc90251b780ad02d20c2fc00c80165dd7712832425e84bf`
(was `8e3fe844983a6b8eaac1dbbe3b318e422d63135997b815c726b90cb74e2a36ff`).

---

# 7. What is still open

* **F4 (LOW) is not closed and was not in scope.** (b) — `launchFdv` returning 0 for a real launch at
  an extreme FDV — is independent of any token behaviour and remains. (a) and (c) are now closed *at
  launch* by the anchor and remain reachable *after* it for a supply-mutating `tokenImpl` (§3.6).
* **The audit's B.4 list of guards with no mutant is nine long; this work closed one** (the
  constructor cross-link, M21). Still uncovered: `ownerOf(positionId) != locker`, the `info >> 8` /
  `info >> 32` range decode, the `tickStart` usable-range check, `_disarmApprovals`, the residue
  burn, `assert(b.token == predicted)`, `poolIdFor`, `nonReentrant`, `getTokens` bounds.
* **Seven audit-owned tests cannot go red** (§1.5a). Not changed, because they are the auditor's
  instruments and they are honest about being a matrix — but they are not a regression gate and
  `test_S8` is now the live demonstration of why.
* **The production `tokenImpl` does not exist.** Everything the Portal publishes about supply is
  conditional on it, and that is now written into the seam's own natspec and into §7 of the report
  rather than left implicit.
* **Nothing is deployed, on any chain.** Every result here is a fork or an `eth_call`.

---

## Appendix — where the evidence lives

```
contracts-ark/src/ArgusV4Portal.sol                     the one-line F3 fix + corrected natspec
contracts-ark/test/fork/V4PortalMutationCanary.t.sol    NEW - the F1 per-mutant control (3 tests)
contracts-ark/test/fork/ArgusV4Portal.t.sol             NEW - V4PortalOpenedPriceMarginTest (F2)
                                                        NEW - V4PortalSupplyAnchorTest (F3)
contracts-ark/test/unit/ArgusV4Portal.t.sol             test_U1_* corrected in place
contracts-ark/tools/v4-portal/mutate.mjs                the re-armed harness + M21, M22, M23
contracts-ark/V4_PORTAL_REPORT.md                       R1-R6 corrected in place, visibly
contracts-ark/DEPLOYED.md                               tokenCount() corrected against live state
contracts-ark/tools/v4-portal/trip-proxy.mjs            the F1 defeat, reproducible
contracts-ark/tools/v4-portal/tickmath.py               an independent port of src/libraries/TickMath.sol
contracts-ark/tools/v4-portal/envelope-grid.py          the F2 reproduction over the report's OWN grid
```

The three tools above are committed rather than left in a scratchpad, because every reproduction in
this document needs them and the audit's own reproductions were not runnable for exactly that reason.
`envelope-grid.py` carries its own control: it asserts that the model reproduces the report's
published intermediates (`tickStart -405400`, `unsnapped -405323` at supply 1e27 / FDV $2,500) and
fails if the model has drifted.

```
$ python3 tools/v4-portal/envelope-grid.py
grid points priced (both orientations)     1786
THE REPORT'S INSTRUMENT   |align(t) - t|   100
THE QUANTITY THAT MATTERS |tickStart - t*| 100.981110
points exceeding 100 ticks                 5 of 1786   (0.280%)

$ node tools/v4-portal/trip-proxy.mjs 8599 6000 &          # then, in the same shell:
$ ARC_RPC_URL=http://127.0.0.1:8599 node tools/v4-portal/mutate.mjs --only M6-quote-ceiling-removed
[M6-quote-ceiling-removed] ENV_FAULT *** the control suite is RED - this is the environment,
                           not the mutant. NOT counted as a kill ***  canary: setUp()
*** 1 ENV_FAULT result(s). THIS RUN IS NOT A MEASUREMENT. ***          exit 3
```

**A green suite is not evidence that the suite works.** The positive controls in this work are:
`M21` (a real `setUp()` kill must still score KILLED), `M22` (the new envelope instrument must go
red), `M23` (the new anchor must go red), `test_L7`'s `assertGe(overs, 3)` reachability control,
`test_L8`'s honest-twin control, and the canary itself, which was shown green against the live
endpoint **and red against a tripped one** before it was trusted to classify anything.
