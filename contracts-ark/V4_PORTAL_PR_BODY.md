# `ArgusV4Portal` — the v4 launch core for Arc, built, audited, remediated, verified and closed

**Branch:** `close/v4-portal` · **Base:** `argus-rebrand` · **Chain:** Arc mainnet 5042
**NOTHING IS DEPLOYED, ON ANY CHAIN, AND THIS PR DEPLOYS NOTHING.** Every on-chain line below is an
`eth_call` or a Foundry fork. There is no deploy script, deliberately.

One new contract, one new interface, four new test files, three new tools, four documents. **No
pre-existing contract under `src/` is modified** — `ArgusV4FeeLocker.sol` is byte-identical to
`feat/v4-fee-locker@4394b6a` (`sha256 05a09afa…b623b7ba`, re-checked after every mutation run).

```
 src/ArgusV4Portal.sol                              the launch core (12,986 bytes runtime, 22 external fns)
 test/fork/ArgusV4Portal.t.sol                      L1-L8, 25 tests, 10 suites
 test/fork/ArgusV4PadMeasure.t.sol                  A1-A4, 18 tests   (the chain measurements)
 test/unit/ArgusV4Portal.t.sol                      U1-U4, 14 tests
 test/fork/V4PortalMutationCanary.t.sol             the mutation harness's per-mutant control
 test/fork/AuditV4Portal*.t.sol                     the independent audit's five suites, 30 tests
 test/fork/VerifyV4PortalAnchorClass.t.sol          the verification's F3 class suite, 7 tests
 test/fork/VerifyV4PortalSeamGate.t.sol             the audit's matrix, turned into a gate, 8 tests
 tools/v4-portal/mutate.mjs                         24 mutants
 tools/v4-portal/{tickmath,envelope-grid}.py        the FDV model and the grid reproduction
 tools/v4-portal/verify-*.{mjs,py}                  the verification's own instruments
 tools/v4-portal/close-envelope-region.py           the closing pass's FDV region derivation
```

**A fourth pass (`V4_PORTAL_VERIFICATION.md` § CLOSING PASS) closed three of the verification's own
findings.** It landed the harness's before-and-after control **as an explicitly partial fix**,
rewrote the two false sentences in the shipped contract's natspec, and replaced R1's unqualified
FDV bound with a derived region. **The only change under `src/` is comment text** — the diff filtered
for non-comment lines is empty — and `ArgusV4FeeLocker.sol` is still byte-identical.

---

## WHAT THIS PR IS, AND WHAT IT IS NOT

**It is** a complete, measured v4 launch core: one transaction deploys a token clone and a fee-locker
clone, opens a `(token, USDC, 1%, spacing 200, no hook)` v4 pool at a price derived from a requested
FDV, mints the entire supply as a single-sided range straight into the locker, verifies the minted
position against facts the mint did not supply, and binds it permanently.

**It is not deployable yet**, and the reason is named as an open item rather than buried: **the
production `tokenImpl` does not exist.** See OPEN ITEM 1.

---

## HOW TO READ THE PINS

Every measurement in this work is at one of four pins. A claim's **pin count** is how many
independent pins or head-reads it rests on; a single-pin claim is labelled as such, because this
network has already shipped a listability verdict off one pin and had to retract it three times.

| pin | what runs there |
|---|---|
| **19,100,000** | the branch's own fork suites, the canary, and the verification's class suite |
| **19,120,000** | the independent audit's five suites and the verification's seam gate — a *different* pin on purpose, so a result that depends on one block's state shows up as a disagreement |
| **head** | live `eth_call` reads: 19,167,553 (the census), 19,184,269 (the audit's), 19,195,292 (`DEPLOYED.md`), 19,310,496 (the verification's re-read) |
| **off chain** | the full-history v4 census, 1,723 `eth_getLogs` windows |

---

## THE THREE FINDINGS THE AUDIT RAISED — FOUND BY US, IN THIS WORK

An independent adversarial pass over `feat/v4-portal` (`AUDIT_V4_PORTAL.md`, on branch
`audit/v4-portal` — **it is not carried by this PR; read it with
`git show audit/v4-portal:contracts-ark/AUDIT_V4_PORTAL.md`**) raised three. All three were
reproduced before anything was changed, all three are closed to the extent their fixes can close
them, and the report is corrected in place with the wrong text struck rather than deleted.

### F1 — HIGH (instrument). The mutation harness's gate closed one instant, not the class

The baseline gate ran every selector against the unmutated source **once, before the mutation loop**.
A proxy that forwards for six seconds and then returns 429 walked straight through it: green gate,
then M6 and M8 — both **genuine survivors** — reported KILLED with `killers: setUp(), setUp()`. Under
that fault all four true survivors flip and the run prints a **better** score than the truth.

**Closed by a per-mutant positive control.** `V4PortalMutationCanary` forks Arc at the same pin,
asserts live-chain values, and **imports nothing from `src/`** — verified: `test/utils/Arc.sol` and
`test/utils/ArcV4.sol` have zero `import` statements between them — so no mutation can move it. It
runs in the same `forge test` invocation as each mutant's suite, results are attributed **per suite**
by parsing forge's own `Ran N tests for <path>:<Contract>` grouping, and a red canary beside a red
subject is `ENV_FAULT`, never a kill, exiting **3**. The audit's exact defeat now goes red.
*(pin count: 1 — 19,100,000, matching the suites it controls.)*

🔴 **The audit's proposed one-line fix was measured and REJECTED, and the rejection is itself a
control.** It suggested refusing any result whose failing set is exactly `{setUp()}`. But `setUp()`
constructs the Portal, so a mutant that breaks the **constructor** kills there too against a healthy
endpoint — `M21-constructor-crosslink-inverted` produces exactly `[FAIL: InvalidConfig()] setUp()`
and is scored KILLED with a green canary. That rule would have manufactured a false SURVIVED. M21 is
kept permanently as the control that goes red if anyone ever swaps the canary for a name check.

⚠️ **DISCLOSED: the control is still defeatable, and the verification pass defeated it.** See
DISCLOSURE 1.

### F2 — MEDIUM (measurement). The FDV envelope's instrument could not fail, and the number it over-ruled was the right one

The report published *"the bound is **exactly `spacing/2` = 100 ticks** […] do not inherit
`spacing/2 + 1` either"*. The instrument behind it measured `align(t) − t`, which is `<= spacing/2`
for **every `int24`** — no FDV, no supply, no orientation in it — through the test's own **copy** of
`_alignToSpacing`, so no mutation of the Portal could move it either. Measured: of 14 unit tests,
truncating `_alignToSpacing` turns exactly **one** red, and it is not either envelope test.

**The overrun is inside the report's own grid.** Re-priced against `t*`, the exact real-valued tick of
the requested ratio, over the same 1,786 points: **5 exceed 100 ticks, worst 100.981110**, all five in
the `token is currency0` orientation — 60% of launches by this report's own census. Mechanism:
`getTickAtSqrtRatio` floors, and `_alignToSpacing` breaks ties **away from zero**, so on the negative
side the floor is not absorbed.

**Closed by a replacement instrument that drives real launches.**
`test_L7_theOpenedPriceIsWithinSpacingHalfPlusOneOfTheTarget` opens six real pools in the live Arc
PoolManager, reads the opened tick out of **live StateView**, and brackets `t*` with exact integer
arithmetic over the contract's own `getSqrtRatioAtTick` lattice — no logarithm, no floating point, no
copy of the Portal's forward maths. Margins `−100, −100, −100, −77, −99, +78`; three exceed 100. It
carries a reachability control (`assertGe(overs, 3)`) so it cannot quietly become the tautology it
replaced, and it is covered by four independent mutants (M22, plus MV1/MV2/MV3 in the verification
pass), each hitting a different failure surface.

> **THE BOUND IS `spacing/2 + 1` = 101 TICKS, OPEN, OVER THE RANGE ANY REAL LAUNCH USES. THE SIBLING
> PAD ON 4663 IS RIGHT AND SHOULD KEEP ITS NUMBER.**
>
> 🔴 **CORRECTED AGAIN BY THE CLOSING PASS — THE BOX ABOVE IS STILL THE `c = 0` IDEALISATION.**
> There are **two** floors on this path, not one: `Math.sqrt(ratioX128)` (call the result `q`), and
> `getTickAtSqrtRatio`, which turns any part of the first floor's cost that crosses an integer tick
> into a **whole** tick. The bound is therefore
>
> > **`spacing/2 + 1 + ceil(c_max(q))` TICKS, OPEN**, where `c_max(q) = 2·log₁.₀₀₀₁((q+1)/q)`.
> > **For `q ≥ 20001` that is `102`, one more than published.** `101` is an excellent EMPIRICAL
> > number over the band anyone launches in — supply 1e18–1e33 at FDV \$1–\$1e9, 400,000 points,
> > sup **100.996444**, zero over 101 — and it is **not a theorem**: measured breaches with
> > `c_max < 1` tick exist, worst **101.725582** at `q = 20,296`. Below `q = 20001` the bound grows
> > without limit, to **8,211** at the floor `q = 2`.
>
> `q ≥ 20001 ⟺ ratio ≥ 1.175612e-30`, `ratio = fdv6/supply` (currency0) or `supply/fdv6`
> (currency1). **At a fixed 1e27 supply the corner is unreachable** — the minimum `q` over the whole
> admitted FDV range is **583,337**, 29× the floor, because `fdv6 ≥ 1` already clears it; reaching it
> needs **≥ 8.506e29 base units, 850 billion whole tokens at 18 decimals.**
>
> ⚠️ **And the verification's own `2.20%` does not reproduce and cannot.** Its geometric-sweep script
> was never committed — only the numbers. Its **worst case is exact** (5,305.7346 at supply 1e38 /
> fdv6 2, and the audit's E.5 point at 5,452.8975, both re-derived to the digit), but every ladder its
> description admits gives **0.5–0.7%**, not 2.20%, because a rate over a geometric ladder is a
> statistic about the ladder. Instrument: `tools/v4-portal/close-envelope-region.py`, which refuses to
> proceed if either published corner point stops reproducing.

*(pin count: 2 — 19,100,000 for the six real launches, plus an off-chain model validated against
them and against the report's published intermediates.)*

### F3 — MEDIUM. The supply guarantee was anchored on a caller's argument, not on the token

Nothing in the Portal read `IERC20(token).totalSupply()` during a launch. Every supply check compared
against `p.totalSupply`, a `calldata` argument. A clone target that credits exactly what the Portal
asked **and** premints ten times more to the creator passed every check, opened a curve holding
**909 bps (9.09%)** of the circulating supply, and emitted the same `TokenCreated`, `CurveOpened` and
`PositionBound` an honest launch does — indistinguishable on chain from a full lock.

**Closed by one functional line, in `_mintCurve`, read LAST:**

```solidity
if (IERC20(b.token).totalSupply() != b.supply) revert SupplyNotAnchored();   // 0xb077f844
```

**Two of two code lines in this whole remediation.** `git diff --stat` on `src/`: 72 insertions, 7
deletions, one file, and the only non-comment changes are that line and its error declaration. The
external ABI is unchanged (errors do not appear in `methodIdentifiers`), so the 22-entry surface
enumeration still passes.

**Placed last, and that placement is now measured rather than argued.** It is the last instruction in
the transaction that can observe the supply, so it also refuses a token that inflates *during* the
mint — inside its own `transferFrom` — which a read taken after `initialize` would not see.
`test_V2_aTokenThatInflatesDuringTheMintIsRefused` drives exactly that and it reverts. Nothing after
it in `launch` calls the token: `_verifyPosition` and `ArgusV4FeeLocker.bindPosition` were both read
end to end and touch only the PositionManager.

**What it does not buy, asserted rather than conceded.**
`test_L8_theAnchorDoesNotBoundWhatTheTokenDoesAfterwards` launches an owner-mintable token honestly,
mints once afterwards, and asserts the curve's share goes **9,999 → 99 bps**. Nothing inside one
transaction bounds that.

⚠️ **DISCLOSED: it closes a subclass, not the class.** See DISCLOSURE 2.

*(pin count: 2 — 19,100,000 and 19,120,000; the same shape is refused at both.)*

---

## WHAT THE VERIFICATION PASS FOUND — DISCLOSED, NOT OMITTED

A third pass (`V4_PORTAL_VERIFICATION.md`) attacked the remediation rather than the contract. It
confirmed every material number in all three documents, most of them by a different route, and it
found seven things. **None is a fund-loss path. None requires a contract change, and none was made.**

### DISCLOSURE 1 — HIGH (instrument). The per-mutant control runs LAST, and the harness is defeatable again

Measured across all eight selector combinations the harness uses, forge runs the canary **after** the
subject, every time. So the environment is sampled *after* the mutant has already been scored, and a
fault confined to the subject's window is invisible.

Demonstrated end to end with a proxy that is broken first and recovers — the mirror image of the one
that defeated the previous gate. A mutant that **nothing can kill** comes back:

```
[MNULL-no-op-declared-as-killable] KILLED (expected KILLED) as expected  killers: setUp()
  "canary": "GREEN"                                                      exit 0
```

No flag, no `ENV_FAULT`, exit 0 — the original defect's exact signature, three generations along.
Reproducible in two commands (`tools/v4-portal/verify-harness-probe.mjs`), with a positive control on
the live endpoint in the same script.

🟢 **LANDED BY THE CLOSING PASS, AND LABELLED PARTIAL.** The canary now runs in its **own** forge
invocation before the subject as well as inside the subject's invocation after it, and **either
sample red is a red control**; every result records `canaryPre` and `canaryPost` separately. The
verification's exact two-command reproduction now returns the truth —
`SURVIVED (expected KILLED) *** UNEXPECTED ***`, `canaryPre RED`, `canaryPost GREEN` — and the
`ENV_FAULT` quadrant still exits 3.

🔴 **AND THE FIX WAS THEN ATTACKED AND IT LOSES.** Under the repaired harness the warm request
sequence is `1-2` baseline subject, `3-4` baseline canary, `5-6` pre-control, `7-8` subject, `9-10`
post-control. Move the fault window one invocation later — `7-24` instead of `5-22`, i.e. strictly
between the two samples — and the defeat returns intact: `KILLED (expected KILLED) as expected`,
**both controls GREEN**, exit 0. Bracketing narrows the undetectable window from *everything before
the control* to *the subject's own window* (2 requests / ~0.8 s warm; far worse cold, where the
subject is 133 requests to the canary's 21). **Nothing that samples the environment closes the class;
only attributing the failure does** — and that rule, keyed on a cheat-code error string rather than a
test name, is named and deliberately NOT landed in the same pass. The reason the partial fix shipped
anyway: publishing mutation numbers from an instrument we have documented as defeatable, with the fix
known and unlanded, is worse than shipping a partial fix that says so. The harness header,
`verify-harness-probe.mjs` and `verify-recover-proxy.mjs` all carry both windows in their own text.

🔴 **A SECOND HARNESS DEFECT, FOUND BY BEING BITTEN BY IT.** The `finally` that restores `src/` does
not run when the process is **killed**. A sweep killed mid-run left
**`M20-wrong-side-and-no-ceiling`** — the mutant that defeats single-sidedness outright — in the
working tree as an ordinary `M src/ArgusV4Portal.sol`. The compound is worse: re-running from that
state overwrites the good backup **with the mutant**, after which every anchor misses and
`PATCH_DID_NOT_MATCH` exits 0 and is counted nowhere. Fixed by a startup refusal (proven to fire,
exit 2). **The obvious fix — a signal handler — was written, measured dead and deleted**: the sweep
is one synchronous loop over blocking `execFileSync` calls, so an event-loop callback cannot run
while there is anything to protect (`kill -TERM` at 8 s: no handler output, 24/24 mutants still ran,
exit 0).

Also disclosed, from reading the harness: it prints **no summary and returns no verdict** — the
headline below is hand-counted from its JSON — and only `ENV_FAULT` and a red baseline exit non-zero.
`*** UNEXPECTED ***`, `NOT_APPLIED`, and `PATCH_DID_NOT_MATCH` (the failure `forge fmt` caused once
already, silently dropping M1 and M19) all exit **0**.

### DISCLOSURE 2 — MEDIUM. The F3 anchor is not "self-anchoring" — 🟢 NATSPEC CORRECTED BY THE CLOSING PASS

`totalSupply()` is a `view` on the clone, and the clone is the thing whose honesty is in question. A
token that **reports** the number the Portal asked for while crediting ten times that to the creator
satisfies the anchor exactly. Against the fixed Portal, at pin 19,100,000, real PoolManager:

```
totalSupply() REPORTS       1,000,000,000,000,000,000,000,000,000
in the v4 curve               999,999,999,999,999,999,745,830,432
held by the creator        10,000,000,000,000,000,000,000,000,000
curve share of REPORTED bps  9999
curve share of REAL     bps   909      <- the audit's F3 number, AFTER the fix
```

Severity is unchanged — it still needs a hostile `tokenImpl`, which is a constructor immutable and
therefore the *deployer's* choice, exactly as F3 was. What the anchor genuinely closes is the
subclass of implementations that are honest in their accounting and dishonest in their distribution,
which is the shape the audit found and the shape a careless `tokenImpl` would have. What it does not
close is the class, and **the shipped natspec's sentence "what this closes is the launch-time claim"
overstates it.** The natspec wording is an open item (OPEN ITEM 2), not a code change.

And "launch-time" is not transaction-time: a contract that calls `launch` and mints in the next
statement ends the **same transaction** at 99 bps (`test_V3_theSameTransactionCanEndDiluted`).

### DISCLOSURE 3 — LOW. The `spacing/2 + 1` bound is one comparison operator, not a law

Both the audit and the correction present 101 as a property of the shared maths, *"right for both
pads and for the same reason"*. It is a property of the tie-break direction on one branch of
`_alignToSpacing`. Rounding that tie toward `+∞` instead of away from zero moves **exactly** the five
overrun points and nothing else, taking the report's own grid from 100.981110 to 99.821547 and a
200,000-point realistic band to sup 99.999842 with zero over 100 — and on chain, that mutation turns
`test_L7`'s reachability control red because no launch in its sweep exceeds 100 any more.

**No change is proposed or made.** The gain is one basis point on 0.28% of launches and the cost is
touching a contract that has just been through an audit and a remediation. 🟢 **The closing pass moved
this finding out of the verification and into R1 itself**, where the instruction to another codebase
lives, so a pad told to keep its 101 is told in the same place that it is a choice.

### DISCLOSURE 4 — LOW. Test coverage that the mutation table does not show

Seven of the audit's own tests reach `launch` through a low-level `.call` and never assert on it, so
they cannot go red — `test_S8` passes today while its own log reads `hiddenPremint: REVERT
0xb077f844`, the opposite of its name. Four of the seven were the sole evidence for a load-bearing
sentence in the audit's verdict, so the verification pass **re-established it**:
`test/fork/VerifyV4PortalSeamGate.t.sol` imports the audit's mocks unmodified, runs at the audit's own
pin, and asserts every row against its exact revert selector, including the row that changed. It is
shown to fail under a mutant.

Also measured and disclosed: **12 of the 25 fork tests and 12 of the 14 unit tests are the designated
killer of no mutant**, and among them are all four decoy-shape refusals. And **all 30 of the audit's
tests stay green under a mutant that removes the F3 anchor's read entirely** — they are the evidence
for the finding, not a regression gate for the fix.

### DISCLOSURES 5–7 — record accuracy

`V4_PORTAL_REMEDIATION.md` §3.2's five source citations all resolve against `2a6f977` rather than
against the tree it ships with; its "`grep tokenImpl` returns 5 sites" is 7 at `2a6f977` and 12 at
HEAD (the *claim* — no setter — holds); its enumeration of seam implementations omits its own two
mocks; "verified in all four quadrants" is four measurements over three quadrants (the fourth is not
reachable with the shipped mutant set; the verification pass reached it with a probe and it behaves as
documented); and the swept population of 72 test functions excludes `ArgusV4PadMeasure.t.sol`'s 18
without saying so — correctly, since that file has no `src/ArgusV4Portal.sol` import at all, which
was checked rather than assumed.

One behaviour change nobody named: **the anchor refuses a token that treats `0x…dEaD` as a burn
address**, because the residue burn runs before it and the residue is almost never zero. Correct
outcome, but it is a requirement on `tokenImpl` that the seam's declared list did not carry.
🟢 **It carries it now** — the closing pass rewrote the `SEAMS` note to list **three** binding
requirements instead of two, and replaced the residue-burn sentence, which asserted a property of
`tokenImpl` as a property of this contract.

🔴 **And one citation in a shipped test file was in the wrong mouth.** `VerifyV4PortalAnchorClass.t.sol`
attributed *"the launch-time claim becomes self-anchoring…"* to `V4_PORTAL_REMEDIATION.md` §3.4. The
string `self-anchoring` does not appear in that document at all; the sentence is the **audit's**
(`f0885f1:contracts-ark/AUDIT_V4_PORTAL.md:173`), written while proposing the fix. Located with a
repo-wide grep and `git log -S`, and corrected in place.

---

## THE MUTATION TABLE — 24 MUTANTS, AND THE FOUR SURVIVORS ARE DISCLOSED

`node tools/v4-portal/mutate.mjs`, live endpoint, from the settled tree. Counted independently in the
verification pass from the harness's own JSON, because the harness prints no summary:

```
24 mutants   19 KILLED   4 SURVIVED   1 NOT_APPLIED   0 unexpected   0 ENV_FAULT
             0 PATCH_DID_NOT_MATCH
SURVIVED     M6  M7  M8  M10
NOT_APPLIED  M5
BOTH control samples GREEN on all 23 evaluated mutants (M5 does not compile, so no suite ran)
```

**Re-run from the settled tree under the REPAIRED harness (DISCLOSURE 1): identical, including the
survivor set.** Said plainly because the brief asked for it loudly if it had moved — it did not. What
changed is the provenance, not the score: every evaluated mutant is now bracketed by two green
control samples instead of one taken after the fact. The six instrument mutants `MV1`–`MV6` are
still red, exit 0.

**M5 — `HOOKS` non-zero. `NOT_APPLIED` is the strongest outcome here, not a gap.** The constructor's
`if (HOOKS != address(0)) revert InvalidConfig()` makes construction unconditionally revert, so solc
raises error 1284 and **a hooked Portal cannot be compiled, let alone deployed.** M5b removes that
check too and is killed.

**The four survivors, each argued from the side that would make it matter:**

| id | what it deletes | why it survives | what would have to be true for it to matter |
|---|---|---|---|
| **M6** | the quote leg's `amountMax` ceiling (0 → max) | on a correctly-placed range **no quote is ever offered**, so the ceiling has nothing to refuse | the mint would have to actually offer quote — which needs the range on the wrong side *and* the Portal able to pay. It cannot: `_armApprovals` arms Permit2 on the launched token only, and v4 settles through Permit2. **Measured: M20, the compound, dies at Permit2 `AllowanceExpired 0xd81b2f2e`.** M6 goes live the day anything arms a quote-side allowance |
| **M7** | the `quoteUsed != 0` delta receipt | same reason | same precondition. Note the underflow protection against a mid-transaction donation is Solidity's checked subtraction, not this line, so M7 removes less than it appears to |
| **M8** | the 0.1% supply floor | **no input reaches it** — v4 rounds the amount a mint *owes* upward, so the worst residue measured anywhere in this work is 0.254 ppb against a 1,000,000 ppb floor | a **code** defect, not a parameter choice. **M17 (liquidity forced to 1) and M18 (both) are the compound that reaches it, and both are KILLED.** The floor is the only thing between a miscomputed liquidity and a published whole-supply claim |
| **M10** | `_verifyPosition` compares the poolId against itself | `_openPool` already asserts `b.poolId == poolIdFor(b.token)` and `b.poolId` is never written again | **it is a provably equivalent mutant** — the two expressions are the same value by the time it runs. Against non-equivalent mutants the honest denominator is **19 of 22**, not 19 of 23. It is kept as a tripwire: it goes live the moment anyone moves the `_openPool` cross-check, which is what M19 exists to punish |

**Two rows are killed only by a `vm.mockCall` test and that is a weaker row**, stated rather than
hidden: M9 (`_verifyPosition` never called) and M11 (`initializePool` swallows
`PoolAlreadyInitialized`). Both tests carry positive controls and both say so in their own natspec.
M11's venue premise was independently verified from raw returndata.

**Guards with no mutant at all**, so nothing here establishes that any test would notice their
removal: `ownerOf(positionId) != locker` · the `info >> 8` / `info >> 32` range decode · the
`tickStart` usable-range check · `_disarmApprovals` · the residue burn · `assert(b.token == predicted)`
· `poolIdFor` · `nonReentrant` · `getTokens` bounds. The constructor cross-link used to be on this
list and is now M21.

---

## THE GATE

```
forge test --no-match-path 'test/fork/*' --threads 1     18 suites, 404 passed, 0 failed, 0 skipped
test/fork/ArgusV4Portal.t.sol                            10 suites,  25 passed
test/fork/ArgusV4PadMeasure.t.sol                         4 suites,  18 passed
test/fork/AuditV4Portal*.t.sol                            5 suites,  30 passed
test/fork/V4PortalMutationCanary.t.sol                                 3 passed
test/fork/VerifyV4PortalAnchorClass.t.sol                              7 passed
test/fork/VerifyV4PortalSeamGate.t.sol                                 8 passed
test/fork/ArgusV4FeeLocker*.t.sol                         7 suites,  25 passed   (the frozen contract's own gate)
node tools/v4-portal/mutate.mjs                          24 mutants, 19/4/1, 0 unexpected, 0 ENV_FAULT
node tools/v4-portal/verify-instrument-mutants.mjs       6 mutants against the NEW instruments, all RED
python3 tools/v4-portal/verify-envelope.py               self-test: 1,817 round-trips, 6 live-launch anchors
```

All fork suites run **single-threaded** (`--threads 1`) against `ARC_RPC_URL=https://rpc.arc-scan.org`.

**A green suite is not evidence the suite works.** The positive controls in this work are: `M21` (a
real `setUp()` kill must still score KILLED), `M22`/`M23` (the two new instruments must go red),
`test_L7`'s `assertGe(overs, 3)` reachability control, `test_L8`'s honest-twin control, `test_V0` and
`test_W0` (an honest token must launch, so a refusal is attributable), the canary itself (shown green
against the live endpoint and red against a tripped one before it was trusted to classify anything),
and the verification's null-mutant probe, which the harness must call `SURVIVED *** UNEXPECTED ***`
on a healthy endpoint.

---

## LIVE STATE — READ, NOT ASSUMED

`DEPLOYED.md` recorded the v3 `ArgusPortal`'s `tokenCount()` as **0**. It is **1**, and has been since
before that line was written; the 0 was true at deployment and was never re-read. Confirmed twice, at
two different heads:

```
ArgusPortal 0x0F1C7Cb2…587A   tokenCount() 1   getTokens(0,10) [0xeCe5cA8b…cb3c]
ARGUS 0xeCe5cA8b…cb3c   "Argus"/"ARGUS"   totalSupply 1e27   graduated TRUE
  mainPool 0x6A3bAcAa…1e02   config (buyTax 100, sellTax 100, creator 10000, burn 0, dividend 0)
  code: 45 bytes, EIP-1167 -> 0x122c82cf…DB3A (11,166 bytes, EIP-1967 impl slot ZERO: not a proxy)
mainPool is a genuine Uniswap v3 pool, and Arc's v3 FACTORY VOUCHES FOR IT:
  0xf0db7b58…3918.getPool(0x3600…, ARGUS, 10000) -> 0x6A3bAcAa…1e02
```

*(pin count: 2 head-reads, 19,195,292 and 19,310,496. The one number that moved between them is the
pool's token balance, 18.17% → 16.71% — which is why every live number here carries its block.)*

**This changes the tax-token seam from a design question into a migration question.** There is one
live, already-graduated `ArgusTaxToken` whose buy/sell rules are keyed on a v3 pool **address**; under
v4 every pool lives inside the PoolManager singleton and there is no address to key on. Its clone
implementation is not upgradeable, so a new interface means a new implementation and the live token
keeps the old one forever. **And the first-order blocker is the initializer, not `mainPool`:** the v4
seam is `initialize(string,string,string,uint256,address,address,address,address[])` = `0xc4ee371e`
and `ArgusTaxToken.initialize` takes a single `InitParams` struct. Different selector. Both have to
move together, and one of them is an interface change on live code.

---

## OPEN ITEMS

**1. 🔴 THE PRODUCTION `tokenImpl` DOES NOT EXIST, AND THIS PORTAL CANNOT BE DEPLOYED WITHOUT IT.**
Counted over every compiled artifact's `methodIdentifiers` (374 artifacts), independently in two
passes: the number of contracts **under `src/` implementing `0xc4ee371e` is ZERO.** The only entry
under `src/` is the interface declaration; every implementation in the repository is a test double.
The constructor refuses `tokenImpl == address(0)`, so there is nothing to deploy with. Everything the
three events publish about supply is conditional on an implementation nobody has written, and the
anchor moves that dependency from "the caller told the truth" to "the token tells the truth" — an
improvement, not a closure. **`ArgusTaxToken` cannot supply it** (different `initialize` selector), so
the mitigation an audit reached for is unavailable. Writing it is the next piece of work, and its
requirements are now declared in the seam's own natspec: mint exactly `totalSupply` in `initialize`,
do not inflate during the mint, do not treat `0x…dEaD` as a burn address — and note that no line in
the Portal bounds what it does afterwards.

**2. ✅ CLOSED — the seam natspec overstated what the anchor closes.** The closing pass deleted both
false sentences and replaced them with what is true: the anchor is a **self-consistency** check
against a deploy-time-chosen `tokenImpl`, it buys no honesty from a hostile implementation
(`test_V1`, 909 bps against the fixed Portal), and "launch-time" is not transaction-time (`test_V3`,
99 bps in the same transaction). Comment-only; no test was weakened.

**3. ⚠️ PARTIALLY CLOSED — the mutation harness's control now samples on BOTH sides, and the class is
still open.** See DISCLOSURE 1 for what was landed, the measured attack that still defeats it, and
the attribution rule that would close it and was deliberately not landed here. **Still owed, and
unchanged:** a summary line, and a non-zero exit for `*** UNEXPECTED ***` and
`PATCH_DID_NOT_MATCH`. **Newly owed:** an async rewrite of the sweep, without which no signal handler
can restore `src/` on a kill — the startup refusal is the working half.

**4. F4 (LOW) is open and was never in scope.** `launchFdv` returns **0** for a real launch at an
extreme-but-admitted FDV, and a front end cannot distinguish that from "no such launch" except by the
absence of the `UnknownToken` revert. Independent of any token behaviour. Its two sibling failure
modes are now closed *at launch* by the anchor and remain reachable *after* it for a supply-mutating
`tokenImpl`.

**5. 🔴 A CORRECTION IS OWED TO THE CLIENT ON THE 4663 PAD, AND IT IS THE MOST IMPORTANT LINE IN THIS
SECTION.** We told them launches there land within **+101.5 / −100.5 bps** and that the mechanism is
`spacing/2 + 1`. Arithmetically, `+101.5 / −100.5 bps` **is exactly `|Δtick| ≤ 101`**
(`1.0001^101 − 1 = +101.5067`; `1.0001^-101 − 1 = −100.4867`) — the same claim in different units, so
it inherits F2's box above. Reasoned from the mechanism, because that repository is not in hand:

* **The corner does NOT travel** if that pad's supply is fixed at 1e27. Minimum `q` over its entire
  admitted FDV range is **583,337**, 29× the threshold, so the thousands-of-ticks region is
  unreachable. The corner is a supply-side phenomenon and a pad with a fixed supply does not have it.
* **The `+1` DOES travel.** The theorem there is one tick wider — **`+102.5168 / −101.4765 bps`** —
  and *"the mechanism is `spacing/2 + 1`"* is the `c = 0` idealisation stated as the mechanism.
* **Three things one read of that repo settles**, and the third can make the number we gave them
  correct after all: (1) is `sqrtPriceX96` a floored integer sqrt? (2) is the tick derived with
  `getTickAtSqrtRatio`? (3) **does its tick-snapping break negative ties away from zero
  (`r <= -spacing/2`) or toward `+∞` (`r < -spacing/2`)?** With `<` the `+1` is not there, its bound
  is 101, and only our stated *mechanism* was wrong. **Do that read before sending anything.**

The economic cost is one basis point and nothing turns on it. The cost is to the record, and this
time the record is a statement made to a client about a live pad. Full derivation:
`V4_PORTAL_VERIFICATION.md` § CLOSING PASS C3.5.

**6. Seams left open on purpose, each in one place in the report:** the dev buy (`launch` is not
payable and `unlockCallback` is on the forbidden-name list precisely so adding it is a decision rather
than a diff), graduation/bonding, and the deployment script — **deliberately not written, so nothing
here is deployable by accident.**

---

## THINGS THAT WERE ATTACKED AND FOUND CLEAN

Recorded so "clean" is distinguishable from "not looked at". Every hostile token class thrown at the
launch path fails **loudly and atomically** — a `transferFrom` returning `false` and a max-wallet cap
at Permit2, fee-on-transfer and rebasing at v4's own `CurrencyNotSettled`, a blocked residue burn at
the token's own error — and that conclusion now rests on assertions rather than on log lines. A
`transferFrom` returning no data (the USDT shape) launches, correctly. No partial state survives a
failed launch: no pool, no clone, no consumed salt, all in one transaction. A donation of quote to the
Portal cannot poison the single-sidedness check, because the check is a **delta** — the sibling pad's
absolute-balance assertion would have been bricked permanently by one transfer. No caller can
influence which implementation is cloned, or occupy the predicted address, or aim a launch at another
creator's address. Re-entering `launch` from the token's `initialize` is blocked. The `mulDiv` ratio
guard is **exact**, not conservative — re-derived independently in the verification pass over 300,000
random pairs and 14,000 exact-boundary cases with zero disagreements, plus `MAX_SQRT_RATIO < 2^160`,
which is what makes it change no launch outcome. The supply ceiling is `type(int128).max` and it
launches at the boundary in both orientations.

**The one thing a funded attacker can do is deny a launch attempt cheaply**, and get nothing for it:
the victim retries with a fresh salt **in the same block** — measured — and the attacker is left
owning 64 initialised pools for addresses that will never have code. ⚠️ The *price* of that denial
(~$0.085 at 64 squats, 40 gwei read live) is reported by two audit-owned tests that publish a number
with no bound and therefore cannot fail; it is a table, not a gate, and is labelled as one. The
safety property — the launch **refuses** rather than inherits a stranger's opening price — is
separately proven from raw returndata with positive controls on both sides, and is what actually
matters.

---

## CHAIN OF CUSTODY

```
feat/v4-portal        2a6f977   the build           V4_PORTAL_REPORT.md
audit/v4-portal       f0885f1   the audit           AUDIT_V4_PORTAL.md          <- NOT carried by this PR
remediate/v4-portal   55ce771   the remediation     V4_PORTAL_REMEDIATION.md
verify/v4-portal      d5d96a6   the verification    V4_PORTAL_VERIFICATION.md
close/v4-portal                 the closing pass    V4_PORTAL_VERIFICATION.md § CLOSING PASS
```

🔴 **`AUDIT_V4_PORTAL.md` IS NOT IN THIS PR AND CANNOT BE READ FROM IT.** The audit branch is a
**sibling** of the remediation, not its ancestor — both were cut from `2a6f977` — so the finding
document the sections above cite lives only on `audit/v4-portal`. The verification observed this and
it is repeated here because every `F1`/`F2`/`F3` citation in this body resolves to a file a reviewer
of this diff will not find. **Read it with:**

```
git show audit/v4-portal:contracts-ark/AUDIT_V4_PORTAL.md
```

Its five test suites **are** carried, committed unmodified, because every reproduction in the
remediation needs them and the audit flagged that gap itself. One sentence quoted as the
remediation's in a shipped test file turned out to be the audit's, at
`f0885f1:contracts-ark/AUDIT_V4_PORTAL.md:173` — corrected in place, and a demonstration of why the
`git show` line matters.

🔴 **AND THE BASE MOVED UNDER EVERY `ArgusTaxToken` LINE CITATION.** `argus-rebrand` carries **+53
lines** in `ArgusTaxToken.sol`, so the remediation's and verification's citations to `:174`, `:215`,
`:224`, `:329` and `:338` are all stale by **+21** — they now resolve to `:195`, `:236`, `:245`,
`:350` and `:359`. **The facts hold; the addresses moved.** The historical documents are deliberately
not rewritten — they were right at their own commits, and the mapping table lives in
`V4_PORTAL_VERIFICATION.md` § CLOSING PASS C3b. Third instance of this class on this branch: **a line
number is a fact about a commit, not about a file.** The same base also takes the unit gate from
366/16 to **404/18** (its own `ArgusCrankBomb` and `ArgusStrandedValue` suites), all green.

**The base moved.** `remediate/v4-fee-locker-evidence` merged into `argus-rebrand` as PR #3
(`b8e5d44`), so this branch is rebased onto `origin/argus-rebrand`. **`contracts-ark/src/` is
byte-identical across that rebase**, and byte-identical to `remediate/v4-portal@55ce771` **except for
the natspec the closing pass rewrote** — the diff filtered for non-comment lines is empty.

```
816cc636995f8fb7fc7be8c3332a42e927429bf37e3e29ccc3bbf3399056cef5  src/ArgusV4Portal.sol   (was b1622ffa…e84bf; comments only)
05a09afaa942d07653b1250af97dcaf3e1c04c3ade64fb348124d346b623b7ba  src/ArgusV4FeeLocker.sol  <- FROZEN, unchanged since 2a6f977
```

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01884dbyiTBpfMifjo2FNqgG
