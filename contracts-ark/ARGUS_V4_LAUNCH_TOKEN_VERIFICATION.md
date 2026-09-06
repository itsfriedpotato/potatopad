# Independent verification and close — `remediate/v4-launch-token`

## 🟡 VERDICT ON THE 16 SEPTEMBER GATE: SHIP WITH CAVEAT

**Two caveats, both named in §0, neither a code defect.** Nothing found here is a money defect in the shipped code on the intended deployment. The branch
merges into `arc-chain` as a **fast-forward with zero conflict**.

**Subject:** `a68ffec485114c59eca975e0952cc46348b1822e` on `remediate/v4-launch-token`.
**Audit verified against:** `AUDIT_V4_LAUNCH_TOKEN.md` at `111a12191bae21c38477482a5dffba3fdbf2bebf` (`audit/v4-launch-token`).
**Remediation record verified:** `V4_LAUNCH_TOKEN_REMEDIATION.md` at `a68ffec`.
**Merge target:** `origin/arc-chain` = `4776699d7310a10cf2d3e248b434931948fb200c` — **unmoved since the remediation named it.**
**Verifier:** independent close pass; wrote neither the subject, the audit, nor the remediation.
**Chain:** Arc mainnet, chain id **5042** (`cast chain-id`). Pin block **19,370,000**, hash
`0x1318924bb5473a04c262c2080a8d135122af7dde365c79316285d2d5143cbe68` (`cast block … --field hash`) —
matches both prior documents. Chain head during this pass: **19,436,574** (the audit saw
19,392,929; the remediation saw 19,400,550).
**Nothing was pushed. No PR was opened. No transaction was sent. Every RPC call was read-only.**

---

## 0. The answer, and the two caveats

The defect the audit blocked the push on is **fixed**, the fix is **correct and complete** — three
independent checks agree: by line number (§5.1), by AST census, and by behaviour under mutation —
and every gate the remediation claims reproduces on this machine to the unit. **926 tests are green
from the committed tree. Merging is safe.** Eight adversarial mutants found no defect in any
shipped contract.

Two caveats. Neither is a code defect and neither blocks the merge.

🔴 **CAVEAT 1 — the deployment does not exist on paper.** The three production contracts this
branch adds have **no deploy script, tool, preflight or runbook anywhere in the repository**, and
they carry **four permanent setter-less constructor immutables**, one of which (`quoteAsset`)
nothing on chain checks against the asset the frozen Portal actually pools against. The comparison
that makes this concrete: the v3 tax line has `script/DeployArgus.s.sol`, broadcast on Arc three
times, **and** a 500-line preflight tool in front of it. The v4 launch-token line has neither.
§3.3.

🔴 **CAVEAT 2 — the document the client reads first ships uncorrected.**
`V4_LAUNCH_TOKEN_REPORT.md` is in this PR carrying five sentences that the audit and the
remediation both identified as wrong or overstated, alongside two documents that say so. The
remediation declines to fix it because it does not own the file — correct process, wrong outcome
for a client gate. It is five sentences and one editing pass. §10.

**So: if the 16 September gate is *deliver the audited, remediated code*, it is met once caveat 2
is closed. If it includes *deploy*, it is not met, and the gap is not in the code.**

---

## 1. Re-measured, and it held

Every row is a measurement made here, not a reading of either document.

| # | claim | measured | result |
|---|---|---|---|
| 1.1 | unit suite on `a68ffec` | `forge test --no-match-path 'test/fork/*' --threads 1` | **546 passed, 0 failed, 0 skipped, 37 suites** — the record's FIXED row, exactly |
| 1.2 | fork suite, end to end, at the pin | `forge test --match-path 'test/fork/*' --threads 1`, `ARC_RPC_URL=https://rpc.arc-scan.org` | **380 passed, 0 failed, 77 suites** — the record's figure, exactly |
| 1.3 | the ordering census | `make census` | **10 contracts discovered, TOTAL VIOLATIONS: 0, exit 0** |
| 1.4 | the census proved | `node tools/remediate-v4-token/prove-ordering-census.mjs` | **7/7**, including M2b (the real pre-remediation v3 tracker) |
| 1.5 | every added test shown red | `node tools/remediate-v4-token/prove-tests-go-red.mjs` | **10/10**, each red on the sentence naming the property |
| 1.6 | the subject's mutation table | `node tools/v4-token/mutate.mjs` | **KILLED 24 · SURVIVED 1 · NOT_APPLIED 0 of 25**, R1 the sole expected survivor — so the re-anchoring of R1/R9 in `c227c5f` did the job it claims |
| 1.7 | the reviewer's command | `make verify` | **exit 0** |
| 1.8 | the fix itself | `git diff 382368e a68ffec -- src/ArgusV4RewardTracker.sol` | three `_clearStranded` calls moved after their send, in `claim`, `claimTo`, `_payOrPark`. Nothing added, nothing deleted, as claimed |
| 1.9 | merge shape into `arc-chain` | `git merge-base origin/arc-chain a68ffec` | equals `origin/arc-chain` ⇒ **fast-forward, zero conflict** |
| 1.10 | the departure count | presence of `P-1`…`P-9` in the tracker | **P-1…P-5 present, P-6 absent, header reads `WITH FIVE`** |
| 1.11 | "this repo has no CI runner" | `find` for `*.yml`/`*.yaml` outside `lib/` | **zero**, with a **positive control**: the same `find` returns `lib/forge-std/.github/workflows/sync.yml` and two more inside `lib/`. `.github/` holds `CODEOWNERS` and a PR template and nothing else |
| 1.12 | the locker cannot reach the tracker | `grep` over `src/ArgusV4FeeLocker.sol` | **zero** references to a tracker or a reward, other than one comment about the *v3* dividend tracker. The funding gap is a property of the frozen contract |

---

## 2. The launch-token seam: what actually exists

The brief asked this to be confirmed at the file and function level before anything was
evaluated, because `ArgusV4Portal.sol` declares the seam and states the production
implementation does not exist.

**It exists.** `src/ArgusV4LaunchToken.sol`, `contract ArgusV4LaunchToken is ERC20` (`:93`),
`function initialize(...)` at `:248`. The selector recomputed from the signature string with
`cast sig "initialize(string,string,string,uint256,address,address,address,address[])"` is
**`0xc4ee371e`**, which is the seam the frozen Portal calls at `ArgusV4Portal.sol:632`.

**Counted from the compiled artifacts, not from the source text** — every artifact under `out/`
with a `methodIdentifiers` map (448 of 452 scanned), bucketed by `absolutePath`:

```
contracts exposing 0xc4ee371e
  under src/  : 2   src/ArgusV4LaunchToken.sol  [ArgusV4LaunchToken]      <- a real implementation
                    src/ArgusV4Portal.sol       [IArgusV4LaunchToken]     <- the interface declaration
  under test/ : 23  (the mock, the probes, and twenty-one adversarial seam doubles)
  elsewhere   : 0
```

🟡 **C-8. This makes a sentence in a FROZEN file false, and this branch may not fix it.**
`ArgusV4Portal.sol:113-116` reads: *"COUNT THE INSTANCES, MEASURED 2026-09-04: the number of
contracts under `src/` implementing `0xc4ee371e` is ZERO … So the production `tokenImpl` this
Portal would be deployed with DOES NOT EXIST YET."* On this branch it is one, by construction —
that is the branch's purpose.

**What keeps this off the blocking list:** `ArgusV4LaunchToken.sol:15-21` quotes that exact
sentence, labels it as a measurement *at a date*, and says **"This is the first."** The
falsifying file discloses the falsification at the point of falsification. That is the right
handling for a file the brief forbids touching. It is listed because **no test guards it**, and
because a reader of `ArgusV4Portal.sol` alone gets a false statement with no pointer.

---

## 3. Hard part 1 — the USDC hardcoding, and whether the seam inherits it

**Answer: it does not inherit it, no path is mis-scaled at any decimal scale, and therefore the
brief's blocking condition does not fire. But a non-6-decimal quote asset IS reachable, and what
that reaches is a deployment hazard rather than a money defect.** The distinction is the whole
of this section, and it is measured rather than argued.

### 3.1 What the Portal actually hardcodes

All five sites the brief names are confirmed at the exact lines: `:651`, `:653`, `:712`, `:749`,
`:986` — every one of them `ArgusUnits.USDC`, the constant `0x3600…0000`. `:1091` is a **comment**,
and it argues the opposite of a hardcoded scale: *"THE FDV IS NEVER SCALED … the ratio is
scale-invariant."*

Measured over `ArgusV4Portal.sol`'s executable code: **zero** occurrences of `1e12`, `SCALE`,
`toUsdc6` or `toNative18`. `startFdvUsdc6` is a *name* carrying the scale by this codebase's
convention and is used raw as one leg of a ratio (`:1109`).

⇒ **The Portal's six-decimal-ness is an ADDRESS BINDING, not an arithmetic one.** That is a
sharper statement than the brief's framing and it changes what the seam could inherit.

### 3.2 Does the seam inherit it? Measured at five decimal scales

`ArgusUnits` appears in the three new sources **once, inside a comment**
(`ArgusV4RewardTracker.sol:50`). The tracker's executable numeric literals are `0`, `128`, `10`,
`1`, `7`, `30`, `32`, `200` and a single **`18`**, which is `if (d > 18) revert
PayoutAssetUnreadable()` — a bound, not a scale.

That is a source census, so it was checked by construction. A transient probe deployed the real
`ArgusV4LaunchToken` against quote assets at **0, 2, 6, 8 and 18 decimals**, launched `QUOTE`
mode, gave two holders half the supply each, deposited a round pot, and made both claim:

| quote decimals | pot deposited | holder 1 paid | holder 2 paid |
|---|---|---|---|
| 0 | 1,000,000 | 499,999 | 499,999 |
| 2 | 100,000,000 | 49,999,999 | 49,999,999 |
| 6 | 1,000,000,000,000 | 499,999,999,999 | 499,999,999,999 |
| 8 | 100,000,000,000,000 | 49,999,999,999,999 | 49,999,999,999,999 |
| 18 | 1,000,000,000,000,000,000,000,000 | 499,999,999,999,999,999,999,999 | 499,999,999,999,999,999,999,999 |

Exactly half, in that asset's own units, at every scale, with the ERC-20 balance asserted equal
to what `claim()` returned in the same run. **A `1e12` anywhere on this path misses by twelve
orders of magnitude and none of these rows does.** `payoutDecimals` recorded the right number
each time and was never used to scale.

Two hard refusals, both measured, both loud rather than silent:

- **> 18 decimals** → `initialize` reverts `PayoutAssetUnreadable`; the launch does not happen.
  Control in the same test: an 18dp launch succeeds, so the refusal is about the bound.
- **A quote asset that cannot answer `decimals()`** → same refusal. **A quote asset with no code
  at all** also refuses (empty revert data — the high-level call's `extcodesize` check).

And `IN_KIND` never touches `quoteAsset` at all: `payoutAsset == address(this)`,
`payoutDecimals == 18`, whatever the deployer configured.

**Instrument note, mine, reported rather than buried.** My first two refusal tests reported
"next call did not revert as expected" — `vm.expectRevert` was landing on the `new
ArgusV4LaunchToken(...)` in my helper rather than on `initialize`. The code was right and my
harness was wrong. Rebuilt so the clone is constructed first; both then pass.

### 3.3 🟠 C-5 — the seam that is NOT checked, and it is a deploy-time one

`quoteAsset` is a **constructor immutable of the launch-token implementation** — a deployer's
choice, with no setter, permanent for every launch that implementation ever serves. **Nothing on
chain requires it to be the asset the Portal pools against.** Measured: a `QUOTE`-mode launch
wired to an arbitrary 18-decimal ERC-20 initializes cleanly, wires a tracker, and reports that
foreign address from `quoteAsset()`, while the Portal would pool the same token against
`0x3600…0000`.

**And it is not the only one.** §9.2 measures the same shape on `poolManager`, and worse: a launch
token wired to a *different* v4-shaped venue excludes that one and leaves the venue the Portal
actually pools on an **ordinary shareholder**, and a `poolManager` with **no code at all** launches
cleanly. The frozen Portal cross-checks its own PoolManager against a StateView
(`ArgusV4Portal.sol:511`); the token has no equivalent for the same class of parameter. The census
then shows this is not a hypothetical typo — **there really is a second contract on Arc with a
PoolManager-sized runtime emitting both v4 `Initialize` and ERC-6909 `Transfer`.**

Compounding it, and this is the part that matters for a September gate:

**There is no deployment path for these contracts anywhere in the repository.** `script/` holds
`DeployArgus.s.sol` and `DeployArgusInfra.s.sol`, and neither mentions `ArgusV4LaunchToken`,
`ArgusV4RewardTracker` or `ArgusV4LaunchConfig`. A repo-wide search for `ArgusV4LaunchToken`
outside `src/`, `test/` and the markdown returns only the two mutation harnesses.
`tools/deploy-ark-token.mjs` and `DEPLOYED.md` are the v3 tax line. So **four permanent,
setter-less immutables** — `trackerImpl`, `poolManager`, `quoteAsset`, `launchConfig` — have no
scripted deploy, no preflight and no rehearsal.

This does not block the merge. It is the single largest thing standing between this branch and
anything running on Arc, and neither prior document names it.

---

## 4. Hard part 2 — what funds the reward line, and whether the harvest can brick

### 4.1 What funds it: nothing in the protocol, and every path is permissionless

Re-derived from the tracker's own external surface with a live control, not from the audit:

| # | path | who | measured |
|---|---|---|---|
| 1 | `deposit(uint256)` | anyone | a stranger funded it |
| 2 | plain ERC-20 `transfer` then `syncDeposit()` | anyone | a stranger funded it |
| 3 | `receive()` — native, `QUOTE` mode only | anyone | accepted |
| 4 | the same as (2), by any route | anyone | — |

`totalDeposited` moved by exactly the stranger's 200e6. Then the negative half: six
admin-shaped funding spellings (`setFeeSource`, `setLocker`, `owner`, `setTreasury`, `fund`,
`notifyReward`) probed against the live surface — **0 reachable**, with `payoutAsset()`
answering in the same run as the control that the tracker responds at all.

⇒ **There is no protocol funding path, confirmed independently of the audit's route.** The
locker's own source contains no reference to a tracker.

### 4.2 Can the harvest brick? Park, do not revert — measured three ways

The rule from the money-path work on the other chain: *a payout path that can revert is a payout
path that can freeze the token.* A hostile quote asset was armed against one holder in a
two-holder `distribute` batch — the keeper path:

| the payout asset, for one holder | `distribute([blocked, alice])` | verdict |
|---|---|---|
| **reverts** | returns `paidCount == 1`; alice paid; the blocked holder's value **parks** | park ✅ |
| **returns `false`** | returns `paidCount == 1`; value **parks** | park ✅ |
| **burns all the gas** | **the whole call runs out of gas and returns nothing** | 🟠 **not a park** |

🟠 **C-6.** `_transfer` is a raw `call` with **no gas cap** — P-5 deleted the stipend — so the
63/64 rule leaves the caller a sixty-fourth and the batch dies rather than parking. The control
is in the same test: unarmed, the identical batch pays both holders.

**This is not reachable on the intended deployment**, and that is the honest bound. The payout
asset is one of exactly two addresses fixed at `initialize`: the launch token itself (a plain
OpenZeppelin `ERC20`, which cannot burn unbounded gas) or the deployer's `quoteAsset`. With
`quoteAsset = 0x3600…0000` there is no gas-burning asset to reach.

**So C-6 composes with C-5, and that is the finding:** the one deploy-time parameter nothing
checks is the same parameter that can turn a parking payout path into a bricking one. Neither
document names either half. The mitigation is a deploy-time assertion or a runbook check, not a
contract change — hardcoding `ArgusUnits.USDC` into the launch token would import the very
address binding the tracker's P-2 deliberately refuses, and would cost the decimals-agnosticism
§3.2 measures.

---

## 5. Attacking the remediation's own instruments

Eight independent mutants, none sharing code with `tools/remediate-v4-token/*`. Each applies one
transient `src/` edit, runs the named probes, restores unconditionally, and re-verifies the
sha256 of every watched file. `src/` was byte-identical after every case, and `git status` is
clean.

**Coverage of the added tests.** The remediation's own `prove-tests-go-red.mjs` shows **16 of the
19 added-or-changed tests** red. The three it does not are `S0` (an in-run control, whose role is
to stay green) and the two surface pins `S3`/`S4` — **shown red here as V8**. So every added test
that can go red has now been shown to.

| # | mutant | census | the tests | verdict |
|---|---|---|---|---|
| **V1** | **the money defect rebuilt one statement higher** — `_clearStranded(user)` moved *above* the `if (amount == 0) return 0;`, so it sits outside RULE 1's commit block | **GREEN, `TOTAL VIOLATIONS: 0`, exit 0** | **A-1, A-2, A-4, A-6 all red** on the sentence naming the marker; A-3 green | 🟠 **C-1a** — see below |
| **V2** | `_clearStranded` emptied to a no-op; every call site survives | GREEN | AuditP4 **all 5 green**; caught by the *subject's* `test_P4` (`the marker survived a full payment`) | held, by a pre-existing test |
| **V3** | a new external payout named **`rescueTo`**, not `sweepTo`, restoring every field correctly | **RED**, RULE 2, `rescueTo … never clears strandedSince` | **S1 and S2 both red** (S2 on the size assertion, not on the `sweepTo` name) | held — F-5's closure is **not name-bound** |
| **V4** | a line citation into the v3 tracker that is **not one of R3's four literals** (`:803`, a real current call site) | — | **R3 GREEN. 3 passed, 0 failed.** | 🟠 **C-2** — dead within its stated scope |
| **V5** | the park restore moved behind an internal `_restoreParked`, with the marker committed early again | **RED**, `_payOrPark … strandedSince is NOT restored on the failure path` | A-1, A-2, A-4, A-6 red | held — **indirection does not evade RULE 1** |
| **V6** | `_trySetShare` silenced: swallow without emitting `ShareSyncFailed` | — | caught by the subject's `test_G2` (`Transfer != expected ShareSyncFailed`) | held, by a pre-existing test |
| **V7** | **the same money defect moved OUT of `_payOrPark` and into `withdrawFor`** — the permissionless keeper entry point | **GREEN, `TOTAL VIOLATIONS: 0`, exit 0**; the row reads `withdrawFor … ok … UNTESTED` | **A-1, A-2, A-6 red**; A-4 green (it drives `distribute`, a different entry point) | 🟠 **C-1b** — the larger half of C-1 |
| **V8** | a function added to `ArgusV4LaunchToken` and to `ArgusV4LaunchConfig` — the two surface pins the remediation's prover never shows red | — | **S3 and S4 both red** on `the external surface WIDENED`; S1 and S2 stay green | held; the prover's coverage gap is not a dead test |

### 🟠 C-1 — the census is green on the same money defect, twice, and `UNTESTED` counts as a pass

The remediation's headline deliverable is the mechanical layer. It has two blind spots, and the
second is much the larger.

**C-1a — outside the commit block.** V1 rebuilds F-1 exactly by moving `_clearStranded(user)` one
statement up, *above* the `if (amount == 0) return 0;`. A failed payout erases the marker, ten
years of griefing block the fold, an honest keeper does it by accident — and `make census` reports
**zero violations and exits 0**. The record's §2.2 defines RULE 1's scope as the **commit block**,
which it defines as stopping at the first control-flow statement, so the instrument is behaving to
specification and the specification is disclosed. What does not survive is the summary: the Bottom
line says the census *"asks where inside a function the write sits relative to the send"*. It asks
that **inside the commit block only**.

**C-1b — `UNTESTED` is counted as `ok`.** The census classifies a caller whose transitive send's
result is never read as `UNTESTED (low-level send whose success is never read)` — and passes it.
On the clean tree the verdict tally over the whole `src/` population is:

```
  SAFE (high-level external call; a failure reverts)   35
  SAFE (parks …)                                       15
  SAFE (failure reverts; the EVM rolls the writes back) 10
  UNTESTED (low-level send whose success is never read) 16
                                                       --
                                        76 paths, TOTAL VIOLATIONS: 0, exit 0
```

**16 of 76 — 21% — are unmeasured and reported as a pass**, and they are not obscure paths:

```
  withdraw, withdrawFor                 (v4 tracker — BOTH permissionless payout entry points)
  withdrawDividends, withdrawDividendsFor (v3 tracker — same two)
  collect  x4                           (BOTH fee lockers — THE FEE HARVEST)
  _splitQuote x4, launch via _devBuy, dispatch via _push, swapBack x2
```

**And the consequence is not theoretical.** V7 moves the identical money defect out of
`_payOrPark` and into `withdrawFor` — one line, the same `_clearStranded` before the same send,
on the permissionless keeper path. `make census` is **green and exits 0**, with `withdrawFor`
printed as `ok … UNTESTED`. The behavioural layer catches it (A-1, A-2, A-6 red), and notably
A-4 stays **green**, because the honest-keeper demonstration drives `distribute` rather than
`withdrawFor` — so even the behavioural layer's coverage of this shape is three of four rather
than four of four.

**Why neither is blocking:** the shipped code is correct on all four paths (§5.1 below verifies
the ordering by line number, independently of both the AST and the tests), and the tracker's
`strandedSince` natspec names `AuditP4` **first** and the census second. The two-layer claim is
true. The one-layer summary is not, and `TOTAL VIOLATIONS: 0` currently hides `UNTESTED: 16`.

**The cheap fix, not applied here because this pass changes no code:** have the census print and
gate on the `UNTESTED` count the way it already gates on `--expect-contracts`. A reviewer typing
`make verify` today sees `0 violations` and no indication that a fifth of the population went
unexamined.

### 5.1 The fix's completeness, checked by line number rather than by instrument

Independent of the AST census and of every test — a direct read of the shipped file:

```
strandedSince is WRITTEN at exactly two places:
  :706   the clear   (inside _clearStranded)
  :807   the set     (inside reclaimStranded)

_clearStranded call sites : :619   :639   :676   :795
_transfer(payoutAsset,…)  : :618   :638   :675   :792

  618 -> 619   claim            clear is the line after the send
  638 -> 639   claimTo          clear is the line after the send
  675 -> 676   _payOrPark       clear is INSIDE the success branch
  792 -> 795   reclaimStranded  clear is INSIDE the success branch
```

**Every clear follows its send, in all four paths that can perform one, and no fifth writer
exists.** That is the property P-4 now claims, and it is checkable in ten seconds without running
anything.

### 🟠 C-2 — `test_R3` is a four-literal blacklist wearing a universal name

`test_R3_noLineNumberIsCitedIntoTheV3Tracker` checks the absence of exactly four strings —
`:724`, `:737`, `:599`, `:988`. A citation of `:803`, one of the five real current
`_clearStranded` call sites in `ArgusDividendTracker.sol`, leaves it **green**.

The record states: *"`test_R3` — **no line number into `ArgusDividendTracker.sol` appears in this
file any more**, not even a currently-correct one … `test_R3` enforces the absence."* The first
half is true of the file today. The second half is false of the test: it enforces four literals,
and a fifth walks past it. The mutant `M9` that proves R3 red uses `:724` — one of the four it
knows.

The test is **live for the four and dead for everything else**, and that margin is the finding.
It guards documentation, not money, so it does not block — but the sentence must be corrected
before it reaches the client.

---

## 6. Client-facing sentences whose condition did not survive

Read against the pattern that has now bitten this engagement four times: the body carries a
condition, the headline drops it.

| # | sentence | the condition in its body | survives? |
|---|---|---|---|
| 1 | Bottom line: *"This one asks where inside a function the write sits relative to the send"* | §2.2: **"every state variable in the commit block"**; nothing states that `UNTESTED` paths are passed | 🔴 **NO** — §5/C-1a and **C-1b**. Measured green on the defect it names, twice, once on a permissionless payout entry point |
| 2 | §2.6: *"`test_R3` enforces the absence"* / *"no line number … appears in this file any more"* | none stated; the test is four literals | 🔴 **NO** — §5/C-2 |
| 3 | §3 F-3: *"the reason is **measured**, not argued"* | `test_F3b` is offered as the measurement | 🟠 **NOT AS WRITTEN** — §6.1 below. The decision is right; the evidence was thinner than the word |
| 4 | §3 F-2 heading: *"**PRICED**"* | §8 item 3: *"the cost side is a model over a pool fee plus impact … not a measured profit"* | 🟡 **weakly** — the body is explicit and the arithmetic is stated; "priced" should read "priced against a modelled cost rate" |
| 5 | §1.6 heading: *"the Arc blocklist claim … **checked, and it survives**"* | same section: *"F-1's severity is conditional on an unmeasured chain property … reachability itself rests on it"* | ✅ **YES** — the condition is stated in the same section, sharply, and repeated at §8 item 1. Handled correctly |
| 6 | §2.5 heading: *"one honest qualification about 'CI'"* | *"this repository has no CI runner at all"* | ✅ **YES** — the qualification is in the heading. Re-verified with a firing control (§1.11) |
| 7 | Bottom line: *"the four demonstrations invert"* | — | ✅ **YES** — reproduced (§1.5, M1) |

### 6.1 🟡 C-7 — the F-3 decision is right, and now it is measured

The record decides *not* to make an unfunded launch inert, and says the reason is measured.
`test_F3b_aShareExistsOnlyBecauseATransferCreatedIt` is the measurement offered. **Its only
zero-share address also holds zero tokens**, so what it demonstrates is "no tokens, no share" —
true under any design, including the one the decision rejects. The harm the decision is actually
about — *a holder who acquired tokens while the tracker was unfunded and never traded again* —
is instantiated nowhere in it.

So it was instantiated here. The inert design was applied transiently to `src/`
(`_update` returns early while `totalDeposited() == 0`) and the harm driven end to end:

| | balance | share | earned from a later 1,000e6 deposit |
|---|---|---|---|
| bought **while unfunded** | 500,000,000 ×10¹⁸ | **0** | **0** |
| bought **after** the first deposit | 500,000,000 ×10¹⁸ | 500,000,000 ×10¹⁸ | **1,999,999,999** |

The early holder holds exactly half the supply, earns nothing, and its half goes to the holder
who happened to trade after activation. `setShare` was separately confirmed to be gated
(`if (msg.sender != token) revert OnlyToken()`, `:406-407`), so no backfill exists.

**The decision survives intact and is now carried by evidence that instantiates the harm.** Only
the word "measured" was doing work its test could not.

### 6.2 🟠 C-3 — the stale-citation class, reintroduced by the remediation, in a file it owns

F-4 case 1 established the rule: **do not cite a line number into a file you do not own.** The
remediation then wrote this, in a test file it added:

> `test/unit/AuditV4LaunchToken.t.sol:268` — *"`_exclude` is reachable from `reclaimStranded` and
> NOWHERE ELSE (**measured**: one call site, `ArgusV4RewardTracker.sol:765`)"*

Measured at the shipped commit: `:765` is a **comment line** (`/// native send cannot be
accounted without a sync.`). The real call site is **`:822`**, inside `reclaimStranded`
(which begins at `:777`). The definition is at **`:455`**, not `:417`. The record's §1.5 carries
the same two wrong numbers.

**The substance is correct** — one call site, inside `reclaimStranded`; I re-derived it
(`grep -n "_exclude("` → exactly two hits). Only the numbers are wrong, and the word attached to
them is "measured". The lines drifted when the natspec grew in the commits that followed.

**Nothing on the branch can see it.** `test_R3` is scoped to `ArgusDividendTracker.sol`, so a
stale citation into the file the branch *does* own is structurally outside it — a citation
into a file you own has an expiry date too, because you keep editing it.

### 6.3 🟡 C-4 — the count-drift class, fifth instance, in the commit that fixed the fourth

The Makefile this branch modified says:

> *"PROVE THE INSTRUMENTS, NOT THE CODE. Seven mutations against the census and **six** against
> the test suite"*

`prove-tests-go-red.mjs` has **ten** cases (M1, M3, M7, M8, M9, MF1, MF2, MF4, MF3, M6) and
prints `10/10`. Same shape as "FOUR deliberate departures" and there are five — a count in a
navigational sentence that does not match the code — written into the very change that fixed
that instance and added `test_R1` to keep it fixed. `test_R1` counts departures in one source
file; nothing counts the Makefile's.

---

## 7. The verdict, argued

**SHIP WITH CAVEAT.**

**What earns "ship":** F-1 is fixed and the fix is the right shape; 546 unit and 380 fork tests
are green from a clean committed tree; the census, both provers and the subject's mutation table
all reproduce to the unit; the merge is a fast-forward; **not one existing production contract is
modified relative to `arc-chain`** (§8); the five frozen files are byte-identical across all
three commits; and the two headline corrections (12 recipients, zero peer-to-peer) re-derive on a
third independent instrument (§9). Eight adversarial mutants found **no defect in any shipped
contract**: six of eight were caught, and the three blind spots (C-1a, C-1b, C-2) are all in
instruments. The fix's completeness is confirmed three independent ways — by line number, by the
AST census, and by behaviour under mutation.

**What caveat 1 is, in one line:** *the code is ready and the deployment is not written down* —
no script, no preflight, no runbook for three contracts carrying four permanent setter-less
immutables, one of which (`quoteAsset`) nothing checks against the Portal's hardcoded pool quote,
and which is the same parameter that could turn a parking payout path into a bricking one (C-5 +
C-6).

**A connection worth drawing, because two independent measurements land on the same place.** §4.2
found that the one shape which defeats "park, never revert" is a gas-consuming payout asset. §5's
C-1b found that the census marks all four `collect` paths on both fee lockers — **the fee
harvest** — as `UNTESTED` and passes them. The harvest is simultaneously the surface with the one
un-parked failure mode and the surface the mechanical instrument declines to examine. Neither
document connects them, and neither is reachable on the intended deployment. Both become
reachable through the same unchecked parameter.

**What caveat 2 is:** §10 — five uncorrected sentences in the client-facing report.

**What must be corrected before this text reaches the client**, none of it code: the Bottom
line's census claim (C-1), the `test_R3` claim (C-2), the `:765`/`:417` citations and the word
"measured" attached to them (C-3), the Makefile's "six" (C-4), and "the reason is measured" in
F-3 (C-7 — now genuinely measured, so the sentence can stand once it points at the right
evidence).

**What is NOT resolved and is nobody's mistake:** F-1's *reachability* on the real chain still
rests on Arc's node-level blocklist, which no party to this engagement has observed. The record
states this correctly in §1.6 and §8. It bounds the severity of the defect that was fixed; it
does not bound the correctness of the fix.

---

## 8. Tree integrity

`shasum -a 256`, taken from the **committed** tree via `git show`, not from the worktree.

**The changed set, `origin/arc-chain` (`4776699`) → `a68ffec`: 24 files — 23 added, 1 modified
(`contracts-ark/Makefile`).**

```
ef69a5b6b457a6e3a75b56103e68723c48fb67d5a44f3878e1a9dc5c5fc6f00d  contracts-ark/AUDIT_V4_LAUNCH_TOKEN.md
b67544987baa0859cca844035232d10c28177b4c756385f85fb6d8a13417e281  contracts-ark/Makefile                                   (M)
0b26e240050fa38e2e74b30c8e32337372ba0b84666c8b685c1920c7463ce5c4  contracts-ark/V4_LAUNCH_TOKEN_REMEDIATION.md
756c8cdbba81b286c586b125d269857a1ae00f05dad482ef2cadf1879a5ccbd8  contracts-ark/V4_LAUNCH_TOKEN_REPORT.md
a8f3e58b72b214f9e2c5afd30c097b00943cd2157ffa43a09a9d0f002f20dd5a  contracts-ark/src/ArgusV4LaunchConfig.sol
ae168e3c50c77ce3f2f1d4cf211974abf90d47f3b1e4a2719e30c156e0c55804  contracts-ark/src/ArgusV4LaunchToken.sol
5a55cd29e9d1a156114279a69380b7931ff988b6737852a0d1896bcf93a95882  contracts-ark/src/ArgusV4RewardTracker.sol
4786f30368af4f6666d304523582269f089a466130d0ffe81f0148fd77b17aad  contracts-ark/test/fork/ArgusV4LaunchTokenFork.t.sol
9a95374d3d287e83e829e01bf60c8954c60d9d7a83e109a8b3e14de6cd52eaa3  contracts-ark/test/fork/AuditV4LaunchTokenFork.t.sol
30c6351c6ee502dcda8dba4cd47c28e7af925c152fad014699e47485232e001f  contracts-ark/test/unit/ArgusV4LaunchToken.t.sol
128de4b93db279a49b7ab7fa9b0cc699f966b189d1f936053cf70857afe18b00  contracts-ark/test/unit/AuditV4LaunchToken.t.sol
3e5f8e9d5b2b693cd841262b777d6d6f0828defdf07f8646851d73a5e5e78c6b  contracts-ark/test/unit/RemediateExternalSurface.t.sol
dffae1a5648527f963349652cd6059b058f13af4cfae2d6c3a3145a0e8fd8e96  contracts-ark/test/unit/RemediateFindings.t.sol
42f30e333f44679a65131d47e6c562f515a222a81ef9f2a1346a06cfacae964b  contracts-ark/test/unit/RemediateNatspec.t.sol
c3ce053d67f698557a0ca821e5ea26f985c6c3b0be35cbf41b7263b3c61a1f11  contracts-ark/tools/audit-v4-token/census-6909.mjs
872f89c3d4ea17a29d2897fa6ed78d61d1db975f0da3184fced872ef1c0e1c4b  contracts-ark/tools/audit-v4-token/marker-path-census.mjs
e49db37bf35cda384921be6557b03de6228d7617489eb6cf7ad3c2ef55acb93c  contracts-ark/tools/audit-v4-token/mutate.sh
aae519242e9c4c092a8e7039761efafba4a550f29ec683e98f6a2e7570d8b227  contracts-ark/tools/audit-v4-token/ported-census.mjs
48ed9ed8e1a2711c3d3c9939002cc42275821969c87f170073bca08d8ef4e2db  contracts-ark/tools/remediate-v4-token/census-6909-independent.mjs
b2458c9e4c1749360c152b7d56f1318717747378047d446350519f8aa1c9c2b6  contracts-ark/tools/remediate-v4-token/mini-keccak.mjs
24b03f7ec60b551062bb26ad62f21b9cae9ed1a685647320891f5f78a39a2831  contracts-ark/tools/remediate-v4-token/ordering-census.mjs
e98160b2ad97ba91e7a10948b37f18ca0886070ec343e4d7f1607045d01523f5  contracts-ark/tools/remediate-v4-token/prove-ordering-census.mjs
4f0e1a5b0c30bc3117d1c5433dd2c4ddc92a0510cbbbe378e166df9f32ab277b  contracts-ark/tools/remediate-v4-token/prove-tests-go-red.mjs
c4cfb2ecf7764ced6b02dabe2e7db5521a5518822a83fd3832158187367c367b  contracts-ark/tools/v4-token/mutate.mjs
```

**Manifest hash over those 24 files** — sha256 of the sorted `"<sha256>  <path>"` lines:

```
a7d4ad84ffebc3de5b34a47bd2b56987818661980d75fe20c962cd129b771ba1
```

Computed **twice**: once from the committed blobs (`git show a68ffec:<path>`) and once from the
**worktree, after all 22 mutation applications and 12 transient probe tests had been applied and
reverted**. The two agree. That identity is the tree-integrity claim in its strongest form — not
"the files look unchanged" but "the byte-exact 24-file set survived everything this pass did to it".

**Worktree == committed tree** for all 24. **Working tree clean** after every mutation run, and no
`.mutbak`, `.vbak`, `.ibak`, `.sbak`, `.r12bak` or `.v7bak` exists anywhere outside `lib/`.

**Production sources in the changed set: 3, and all three are ADDITIONS.**
`ArgusV4LaunchConfig.sol`, `ArgusV4LaunchToken.sol`, `ArgusV4RewardTracker.sol`. So **relative to
the merge target this branch modifies no existing production contract at all** — a stronger
statement than the record's §7, which compares against the subject.

**The frozen five, across SUBJECT `3afb40c` / `arc-chain` `4776699` / HEAD `a68ffec`:**

| file | sha256 (16) | verdict |
|---|---|---|
| `src/ArgusV4Portal.sol` | `816cc636995f8fb7` | MATCH (all three) |
| `src/ArgusV4FeeLocker.sol` | `05a09afaa942d076` | MATCH (all three) |
| `src/ArgusTaxToken.sol` | `7ca2a748ed988d62` | MATCH (all three) |
| `src/ArgusPortal.sol` | `082a57a14be983ac` | MATCH (all three) |
| `test/utils/ArgusV4LaunchTokenMock.sol` | `a306a4d14e2998ae` | MATCH (all three) |

**🔴 THE CONTROL, AND IT FIRES.** A hash comparison that returns MATCH on everything proves
nothing until the same procedure is shown detecting a difference. Run against the two files that
*did* change:

```
ArgusV4RewardTracker.sol    subject 898c16f089ee7fd5   head 5a55cd29e9d1a156   FIRES
ArgusDividendTracker.sol    subject 54b86fa5a921f8d1   head 5925559db507080b   FIRES
```

**And the attribution the record claims, re-derived:** `ArgusDividendTracker.sol` is
`5925559db507080b3cf8e23006a000b065c739b7fe329513a416b51ea0a3eeac` at HEAD **and byte-identical at
`origin/arc-chain`**, against `54b86fa5…` at the subject. It was changed by the merge, not by
this branch.

**File-set disjointness re-derived:** `comm -12` over `1bee81a..3afb40c` and
`1bee81a..origin/arc-chain` is **empty**. The zero-conflict merge was structural, not luck.

---

## 9. The census, re-derived a third time — and what it cannot see

This is the **third** independent instrument over the same window, and it deliberately does the
one thing neither of the first two does: **it does not filter by address.**

Both prior censuses hardcode `PoolManager = 0x8366a39c…40951` and count inside it. Neither can
therefore see a claim held against a *different* PoolManager, and neither establishes that the
hardcoded address is the whole population. The brief's warning — the pad-count instrument in this
engagement has been wrong three times, each time because it could not see what it was counting —
points exactly at that shape, so this sweep is over `topic0 ∈ {ERC-6909 Transfer, v4 Initialize}`
with **no address filter**, classified locally.

**The OR-form was probed before it was relied on**, minimally and with a control, over one 10,000
block range: nested `[[Transfer, Initialize]]` returned **1**; `[Transfer]` alone **0** and
`[Initialize]` alone **1**, summing to exactly 1; the *flat* `[Transfer, Initialize]` form
returned **0**, which is correct, because the flat form is a positional AND. So the OR-array is
supported here and the sweep is one pass rather than three.

```
THIRD INDEPENDENT ERC-6909 CENSUS — Arc 5042, close pass
  window                              : 1,948,056 .. 19,370,000  (1,743 ranges of 10,000)
  RPC calls (getLogs + eth_call)      : 1,766
  address filter                      : NONE
  wall clock                          : 525s

  WINDOW LEFT EDGE — measured, not inherited
  eth_getCode(PoolManager) @ 1,948,055 : EMPTY
  eth_getCode(PoolManager) @ 1,948,056 : 24,009 bytes
  ⇒ the window starts exactly at the PoolManager's deployment block.
```

### 9.1 The two corrections re-derive, to the unit

After subtracting this instrument's own synthetic control (§9.3), every figure agrees with both
prior censuses:

| | audit | remediation | **this pass** |
|---|---|---|---|
| ERC-6909 `Transfer` events (PoolManager) | 575 | 575 | **575** ✅ |
| mints (`from == 0`) | 556 | 556 | **556** ✅ |
| burns (`to == 0`) | 19 | 19 | **19** ✅ |
| **peer-to-peer** (`from != 0 && to != 0`) | 0 | 0 | **0** ✅ |
| distinct recipients **incl** `address(0)` | 13 | 13 | **13** ✅ |
| **distinct recipients excl `address(0)`** | **12** | **12** | **12** ✅ |
| distinct senders excl `address(0)` | 8 | — | **8** ✅ |
| distinct currency ids | 8 | 8 | **8** ✅ |
| non-zero `(owner, id)` pairs, replayed | — | 19 | **19** ✅ |
| ...confirmed by `balanceOf` **at the pin** | — | 19 | **19, 0 disagreeing** ✅ |
| distinct non-zero claim holders | 12 | 12 | **12** ✅ |
| **CONTROL** — v4 `Initialize` (PoolManager) | 280 | 280 | **280** ✅ |
| **CONTROL** — classifier's p2p branch on a synthetic log | — | fires | **fires** ✅ |

**Correction 1 stands: the claim recipients are 12, not 13.** The thirteenth is `address(0)`, and
there are 19 burns, so it is certainly present as a `to`. The report's `:517` counts the burn sink
as a claim holder. **Correction 2 stands: there have been zero peer-to-peer claim transfers,
ever** — every one of the 575 events is a mint or a burn, and the classifier's p2p branch is shown
firing on a synthetic log in the same run, so the zero is a measurement and not a silence.

### 9.2 🟠 C-9 — what the address filter was hiding: the PoolManager is not the only venue

The new measurement, and it is the reason for dropping the filter:

```
  distinct ERC-6909 Transfer emitters, chain-wide in the window : 3
      0x8366a39cc670b4001a1121b8f6a443a643e40951   575 events   24,009 bytes of code
      0xd490ddc235d1b595a59d5987915f99486cb19452    24 events   17,110 bytes
      0x5c72fbe6dbbbc4fd8f98d754db8720feb7a83fa8    22 events   24,009 bytes  <- SAME SIZE, DIFFERENT BYTECODE

  distinct v4 Initialize emitters                               : 4
      0x8366a39c…40951  280      0x465143146049aede3f120714e57c2a0c48967384  11  (20,629 bytes)
      0xd490ddc2…19452    2      0x5c72fbe6…83fa8                             1
```

**`0x5c72fbe6…` carries exactly 24,009 bytes — the canonical PoolManager's runtime size — with a
different bytecode hash, and it emits both v4 `Initialize` and ERC-6909 `Transfer`.** There is more
than one v4-shaped venue on Arc, and every instrument in this engagement so far has been pointed at
one of them by a hardcoded constant.

**Why that matters, measured rather than argued.** The tracker excludes exactly **one** venue —
`_excluded[venue_] = true`, `ArgusV4RewardTracker.sol:363` — and `venue_` is the launch token's own
`poolManager` immutable. Two transient probes:

- **A launch token wired to `0x5c72fbe6…` excludes `0x5c72fbe6…` and leaves the canonical
  PoolManager an ordinary shareholder** (`isExcluded(CANONICAL) == false`). Every pool holding on
  the venue the Portal actually uses would then sit in the reward denominator.
- **A `poolManager` with NO CODE AT ALL launches cleanly.** Only `address(0)` is refused. By
  contrast `ArgusV4Portal`'s constructor cross-checks `stateView_.poolManager() == poolManager_`
  (`ArgusV4Portal.sol:511`). **The token's validation of the same class of parameter is strictly
  weaker than the frozen Portal's, and nothing requires the two to name the same venue.**

So C-5 is broader than `quoteAsset`: **`poolManager` and `quoteAsset` are both permanent,
setter-less, unvalidated against the deployment they must match, and there is no deploy script to
get them right.** The natspec discloses a neighbouring residual honestly — *"a v3 pool for the same
token would be a separate address, an unexcluded shareholder, permanently"* — but a **second v4
PoolManager** is a nearer neighbour and is named nowhere.

### 9.3 🔴 What this census could NOT see, and one defect in it that its own control caught

**The instrument defect, mine, reported rather than buried.** The raw run printed
`accounting mints+burns-both+p2p : 575 MISMATCH` against `Transfer events : 622`. Two causes, both
mine: the transfer counter incremented **before** the per-emitter filter, so it counted all three
emitters (575 + 24 + 22 = 621) rather than the subject; and the synthetic p2p control log was fed
through `classify()` without undoing its effect on the recipient, sender, id and balance sets, so
it inflated each by one and produced two `DISAGREE` lines against its own invented addresses
(`0x1111…`/`0x2222…`, id `0x3333…`). **The accounting identity is what caught it** — it is in the
instrument for exactly this reason — and every figure in §9.1 is stated after subtracting the
control's contribution, which is arithmetic on a known single log rather than an estimate.
An earlier run of the same sweep also died outright on a wrong `balanceOf` selector (§12).

**What it cannot see, stated as limits rather than implied:**

1. **It counts EVENTS, not holders.** The 12 non-zero holders come from replaying mints and burns;
   19 of 19 `(owner, id)` pairs were then re-read with `eth_call` **at the pin** and all 19 agreed,
   so the replay is confirmed — but only for pairs the replay already believed non-zero. A holder
   whose position was created by a mechanism that emits no ERC-6909 `Transfer` is invisible here.
2. **Addresses are not people**, and every one of the 12 is settlement infrastructure rather than a
   standing shareholder — zero peer-to-peer transfers over the PoolManager's entire life means an
   Arc claim has never once moved between addresses.
3. **One block.** The pin is 19,370,000; head during this pass was 19,436,574. Everything here is a
   statement about the window ending at the pin.
4. **One chain and one topic pair.** A claim expressed by a different event signature, or on a
   chain other than 5042, is outside the sweep by construction.
5. **`0xd490ddc2…`, `0x5c72fbe6…` and `0x46514314…` were characterised only by code size and
   bytecode hash.** I did not read their source, verify them against Uniswap's canonical v4
   bytecode, or determine what they are. "There is a second contract with a PoolManager-sized
   runtime emitting the same two events" is the whole of the claim, and it is enough to make the
   single-venue exclusion worth a deploy-time check.
6. **No claim on an Argus token exists**, because no Argus v4 token exists. The exclusion has real
   subjects and **zero real instances of the case it was written for**.

---

## 10. 🟠 The report this PR ships is uncorrected, and it is the document the client reads first

`V4_LAUNCH_TOKEN_REPORT.md` is the subject's own report. The remediation states plainly that it
does not modify it (§8 item 9), which is correct process — the branch does not own it. But the
consequence has not been drawn: **this PR ships that document to a client alongside two documents
that say it is wrong.** Measured against the shipped file:

| line | what it still says | what the audit and the remediation established |
|---|---|---|
| `:517` | "575 transfers / **13** recipients" | **12.** The 13th is `address(0)`, the burn sink. Confirmed by two independent censuses and by mine (§9) |
| `:355`, `:396` | `R12-hardcoded-1e12-scale` is "killed by three tests", offered with `test_D1`'s margin analysis as the evidence | `R12` kills `D1` by **`panic: arithmetic underflow or overflow`**, before any comparison. The margin is never reached. The margin is sound — a payout-side scale mutant exercises it — but the mechanism described is not the mechanism operating |
| `:458` | `IN_KIND` per-holder gas **71,826**, stated as fact | the audit measured **61,118** on its own harness: a 17% spread on the same quantity, with the lower figure sitting **1.8%** above the 60,000 threshold the stipend-deletion argument turns on |
| `:70`, `:567` | 254,169,568 wei as "the largest measured residue" | it moves **4.648×** with opening FDV (54,672,626 at FDV 50,000e6). One point in the launch envelope, presented as a property |
| — | `grep -c "P-5"` = **0** | the report describes the stipend deletion across two sections and never notices it is the fifth departure — the same miss the header made |

None of this is a code defect and none of it blocks the merge. It is five sentences and one
editing pass, and it should happen before the client sees the report, not after.

---

## 11. What I could not measure, named as unmeasured

1. **Arc's node-level blocklist.** Not emulable on a fork; the repo's own frozen sources say so.
   Every reproduction of F-1 — the audit's, the remediation's and mine — models an unpayable
   holder with an asset that returns `false` or reverts. That exercises the branch faithfully and
   is **not evidence about the blocklist**. **F-1's reachability on the real chain rests on it.
   The correctness of the fix does not.** I did not close this and I do not know how to from here.
2. **`0x3600`'s failure semantics.** Whether its `transfer` reverts or returns `false` on a
   refusal is unresolved. The fix is correct under both, which is why it was not chased.
3. **Nothing is deployed, and nothing was deployed by this pass.** Every Portal, locker, token and
   tracker in every test is deployed fresh on a fork at one pin. "It launches" is a statement
   about block 19,370,000.
4. **The client's intended `quoteAsset`.** I cannot read it from the repository because no deploy
   artifact for this line exists (§3.3). Every statement in §3 and §4.2 about "the intended
   deployment" assumes `quoteAsset = ArgusUnits.USDC = 0x3600…0000`. **That assumption is not
   verifiable from this branch and it is load-bearing for C-6's severity.**
5. **F-2's cost rate.** Inherited unmeasured from the remediation, which says so. The gain side is
   exact; the ~2%-of-FDV threshold is arithmetic on a modelled round trip.
6. **The `heldPayout` bank** is still not entered by the audit's solvency invariants, so INV2's
   coverage of it remains unproven. I did not extend that suite.
7. **No mutant is scored against the fork suite.** Unchanged. The fork suite runs green end to
   end, which is coverage, not mutation coverage.
8. **The intermediate suite counts in the record's §6** for `95b46e0` (513) and `382368e`
   (530 pass + 1 fail) were **not re-run** — they are historical trees, not the shipping one. What
   was verified instead is the mechanism behind the `382368e` row: the auditor's original
   `test_A5_aSourceReadingCensusIsRefusedOnThisBranch` really does survive at that commit
   asserting `"src/ is readable after all"`, and `foundry.toml`'s `fs_permissions` really is
   `[{./out}]` at the subject and `[{./out}, {./src}]` at both `arc-chain` and HEAD. So the merge
   really did invalidate that assertion, and the rewrite is honest.
9. **Whether anything runs any of this automatically. It does not** (§1.11), so every number in
   this document has a person's keystroke behind it and no runner behind it.

---

## 12. Method and provenance

**Before and after.** Unit **546 / 0** and fork **380 / 0** — measured once at the start of this
pass and again as its last action, after 22 mutation applications, 12 transient probe tests and
four probe files had come and gone. `make census` is 10 contracts / 0 violations / exit 0 both
times. **The two are the same numbers because the close pass changed no code, and the identity is
itself the check.**

**What this pass changed in the repository: two files, both documents.**
`ARGUS_V4_LAUNCH_TOKEN_VERIFICATION.md` (this file) and `ARGUS_V4_LAUNCH_TOKEN_PR_BODY.md`.
**No production source, no test, and no tool was modified.** That is why §1.1/§1.2's before and
after are the same numbers, and the identity is itself the check.

**Transient probes.** Four Solidity probe files, twelve tests, were written into `test/unit/`,
run, and **deleted in the same session** — `ZzCloseDecimalsProbe` (§3.2, 5 tests),
`ZzCloseBrickProbe` (§4, 4 tests), `ZzCloseInertProbe` (§6.1, 1 test) and `ZzCloseVenueProbe`
(§9.2, 2 tests). They are not shipped, deliberately: adding
them would move the suite count and destroy the before/after identity above. Each is described in
enough detail to rebuild, and each result is reported with the control that makes it a
measurement. A reviewer who wants them re-run should ask for them as a separate change.

**Transient mutations.** `src/` was mutated **ten** times by this pass — six by an independent
runner (V1–V6, §5) and four by hand (V7 `withdrawFor`, V8 the two surface pins, the inert-design
mutant of §6.1, and `R12` re-applied in §10) — plus 16 more by the remediation's two provers and
25 by the subject's mutation harness, all of which were re-run here. Every mutation went through an
apply/undo that refuses to start on a stale backup and undoes itself on failure, and the sha256
of every watched file was re-verified after every case. **`git status` is clean and no `.mutbak`,
`.vbak` or `.ibak` file exists anywhere in the tree.**

**What I got wrong, corrected in place rather than buried.**

1. **My first two decimals refusal tests reported "did not revert" about a `CREATE`.**
   `vm.expectRevert` was landing on `new ArgusV4LaunchToken(...)` inside my helper rather than on
   `initialize`. The contract was right and my harness was wrong; rebuilt so the clone exists
   before the expectation is armed. §3.2.
2. **My census was wrong twice, and both were caught by its own instrumentation rather than by
   me.** First, the wrong ERC-6909 `balanceOf` selector — `0x0fe0f9e2` where
   `cast sig "balanceOf(address,uint256)"` is `0x00fdd58e` — which threw away a completed
   1,743-range sweep on the first confirmation call. Re-probed minimally before concluding
   anything about the endpoint (the §2 sub-rule discipline): a `cast call` with the correct
   selector answers at the pin **and** at head, so archive state at 19,370,000 is available and
   the failure was entirely mine. Re-run with the sweep state persisted to disk **before** the
   confirmation step and that step made non-fatal. Second, on the re-run, the transfer counter
   incremented before the per-emitter filter and the synthetic control log was never undone from
   the recipient/sender/id/balance sets — **the accounting identity printed `MISMATCH` and the
   control's own invented addresses appeared as two `DISAGREE` lines**, which is how it was found.
   §9.3 states both and the arithmetic that removes them.
3. **My first mutation runner leaked a backup** when a case carried two edits to the same file,
   which made one case report `REFUSING` — the same shape of self-inflicted defect the
   remediation records for its own harness. Fixed by de-duplicating the backup set.

**Every one of the three was caught by a control or by a refusal, not by review.** That is the
point of the controls, and it is the fourth consecutive engagement pass in which the instrument
was wrong before the code was.
