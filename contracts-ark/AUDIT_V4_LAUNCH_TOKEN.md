# Independent adversarial audit — ArgusV4LaunchToken / ArgusV4RewardTracker / ArgusV4LaunchConfig

**Subject:** `3afb40c0ebd6d2a47cb0a09e9cd111a5fc393106` on `origin/feat/v4-launch-token`
**Subject's own report:** `contracts-ark/V4_LAUNCH_TOKEN_REPORT.md`
**Auditor:** independent session; did not write the subject code.
**Audit branch:** `audit/v4-launch-token`, branched from the subject commit.
**Chain:** Arc mainnet, chain id 5042, RPC `https://rpc.arc-scan.org`.
**Fork pin:** block 19,370,000.

## Ground truth established before any analysis

| Fact | How measured | Result |
|---|---|---|
| Subject branch head | `git fetch origin --prune; git rev-parse origin/feat/v4-launch-token` | `3afb40c0ebd6d2a47cb0a09e9cd111a5fc393106` — matches the brief |
| Chain id | `cast chain-id` | `5042` |
| Pin hash | `cast block 19370000 --field hash` | `0x1318924bb5473a04c262c2080a8d135122af7dde365c79316285d2d5143cbe68` — matches the brief |
| Chain head at audit time | `cast block-number` | `19392929` |
| Merge base with `arc-chain` | `git merge-base HEAD origin/arc-chain` | `1bee81a65b7f3d8ca6aadff7f7df3a84475c7014` |
| `origin/arc-chain` head at audit time | `git rev-parse origin/arc-chain` | `eb9ed1b74445d0f9114eb6f107099274ec118e1c` |

### Correction to the brief, from live state (live state beats the prompt)

The brief states the widened `strandedSince` source scan is "ON A BRANCH THAT HAS NOT MERGED."
It has merged. `git log 1bee81a..origin/arc-chain` shows `9e803d8 Merge pull request #6 from
iRedFox/close/stranded-since`, carrying `tools/measure/marker-assignment-scan.mjs` and the
`tools/mutate/mutants/*` harness onto `arc-chain`. The substantive question the brief asks —
whether that scan is scoped to `ArgusDividendTracker.sol` and therefore blind to the new
tracker — is unaffected and is answered in section A.

A second consequence is load-bearing for section F: the subject branched from `1bee81a`, so
"zero-diff against `origin/arc-chain`" is now ambiguous between the merge base and the live
`arc-chain` head. Section F resolves it against both.

---

## A. P-4: is `strandedSince` clearing enforced, or is it four comments?

**Verdict: it is the sixth instance, and it is a live money defect rather than a false
sentence.** The natspec is not merely unenforced — the code contradicts it, in a direction the
whole `strandedSince` remediation history has never looked at.

### A.0 What the four comments claim

| site | text |
|---|---|
| `:92` | "P-4 `strandedSince` IS CLEARED ON EVERY **SUCCESSFUL** PAYOUT." |
| `:103` | "Here every path that **actually moves value** calls {_clearStranded}." |
| `:227` | "Cleared by {_clearStranded} on **every path that moves value** — see P-4." |
| `:644` | "P-4. Every path that **actually moves value** clears the marker…" |

All four are one-directional: they promise a clear is present wherever value moved. None of them
promises the converse — that a clear is *absent* where value did **not** move. The code satisfies
the promise and violates the converse, and the converse is the half that holds the money.

### A.1 The census, by construction, from the compiled artifact

`tools/audit-v4-token/marker-path-census.mjs` (written for this audit) walks the solc AST, not the
source text. For every function it locates each `_clearStranded` call and each outbound value call
by byte offset, and asks the two questions function-granularity cannot reach: **is the clear ordered
before or after the send, and if before, does a failed send revert (rolling the clear back) or
continue (parking)?**

```
out/ArgusV4RewardTracker.sol/ArgusV4RewardTracker.json — clear=_clearStranded()  send=_transfer()

  fn                    clear@   send@    reverts?  verdict
  claim                 28611    28653    true      SAFE (clear BEFORE the send, but a failure reverts and rolls it back)
  claimTo               29454    29496    true      SAFE (clear BEFORE the send, but a failure reverts and rolls it back)
  _payOrPark            30470    30505    false     🔴 DEFECT (clear BEFORE a send that does NOT revert on failure)
  reclaimStranded       36042    35917    false     SAFE (clear AFTER the send)

  4 clear/pay sites, 1 DEFECTIVE
```

The value-moving set and the clearing set **are equal** — `{claim, claimTo, _payOrPark,
reclaimStranded}` — so the question the brief asked ("are the two sets equal?") answers *yes*, and
answering *yes* is exactly why the existing instrument class cannot see this. The defect is not a
missing member. It is a **position within one member**, on one **branch** of it.

**Both controls fire, in the same run, on the same instrument.**

| run | expectation | result |
|---|---|---|
| `ArgusDividendTracker` @ `origin/arc-chain` (remediated) | clean | **0 defective** — `claim` and `claimTo` clear *after* the send |
| `ArgusDividendTracker` @ subject branch (pre-remediation) | the known historical defect | **2 defective** — `claim` and `claimTo` "PAYS AND NEVER CLEARS", which is precisely the `ARC_V4_NOTES.md` §4 finding |
| `ArgusV4RewardTracker` (subject) | — | **1 defective** |

So the instrument returns clean on known-good code and fires on known-bad code before it is pointed
at the subject. *Stated limitation:* three `reclaimStranded`/`_withdrawFor` clears in the remediated
sibling come back `??` unclassified, because that file's sends are assembly `call` and this
instrument's low-level matcher models only `.call{value:}`. That does not touch the subject's
verdict (whose send is a named function) and does not weaken control 2, which still fires.

### A.2 The defect, in code

`ArgusV4RewardTracker.sol:615-641`:

```solidity
pending[user] = 0;
totalPaid += amount;
accountedBalance -= amount;
_clearStranded(user);                                    // :626  ← the marker dies here

if (_transfer(payoutAsset, destination, amount)) {       // :628
    emit Paid(user, destination, amount);
    return amount;
}

// Park, never revert.
pending[user] = amount;                                  // :637
totalPaid -= amount;                                     // :638  three fields restored…
accountedBalance += amount;                              // :639
emit PayFailed(user, amount);                            // …and strandedSince is NOT
return 0;
```

The park branch is a hand-written rollback of exactly three of the four fields the function wrote.
`strandedSince` is the fourth and it is not restored. `claim` and `claimTo` write the same field in
the same order and are saved by `revert PayoutFailed()` doing the rollback for them; `_payOrPark`
deliberately does not revert, and that is the whole point of it.

This is the ordering the brief says the sibling's remediation established — *clear AFTER the
external send, because the send does not revert on failure*. Three of the four sites have it. The
one that does not is the batch/keeper path: the only one reachable permissionlessly, and the one a
keeper runs on a schedule.

### A.3 Reproduction — `test/unit/AuditV4LaunchToken.t.sol`, contract `AuditP4`

All four tests pass against the shipped source, i.e. all four defect claims reproduce.

**A-1 — a failed payout erases the marker.** `reclaimStranded` marks a blocked holder; a
permissionless `withdrawFor` then fails (`paid == 0`, `pending` restored — both asserted as
controls, so the payout demonstrably did not happen), and:

```
strandedSince before the failed payout : 1
strandedSince after  the failed payout : 0
```

**A-2 — the consequence: the grace window can be reset forever.** One permissionless
`withdrawTo`-shaped call per window, from an address with no role:

```
years of griefing            : 10
redistributed after all that : 0
```

The value is still parked, the blocked holder can never receive it, and nobody can ever reclaim it.

**A-3 — positive control, same run.** Identical setup, identical elapsed time, griefing calls
removed: `control redistributed : 49999999`. The instrument can see a redistribution, so A-2's zero
is a finding and not a silence.

**A-4 — it does not need an attacker.** An honest keeper calling `distribute([blockedHolder, alice])`
— a batch it would run anyway — pays alice, fails on the holder, and wipes the marker as a side
effect. `paidCount == 1` is asserted as the control. **The routine operation of the system prevents
its own stranded-value recovery from ever completing.**

### A.4 Does anything on this branch enforce P-4? Measured three ways.

**(i) The widened source scan does not reach this file — and could not run if it did.**
`test_fix_docstring_everyValueBearingCallSiteAlsoClears` is
`vm.readFile("src/ArgusDividendTracker.sol")`, hardcoded. Beyond scope, the subject branch's
`foundry.toml:29` is `fs_permissions = [{access="read", path="./out"}]`. `arc-chain` widened it to
add `./src` **as part of the very merge that shipped the scan** (`git diff 1bee81a origin/arc-chain
-- contracts-ark/foundry.toml`). A source-reading P-4 census cannot execute on this branch at all; I
hit the refusal myself and had to move my census to Node.

*Correction to the brief, from live state:* the brief says that scan is "ON A BRANCH THAT HAS NOT
MERGED". It merged — `9e803d8 Merge pull request #6 from iRedFox/close/stranded-since`. The
substantive claim, that it is scoped to `ArgusDividendTracker.sol` and blind to this file, holds.

**(ii) Even ported, it cannot see this defect.** `tools/audit-v4-token/ported-census.mjs` runs the
sibling's algorithm — same tokenisation (including its `_hasOpcodeToken` boundary rule), same two
directions, same set equality — against the new tracker:

```
=== VERBATIM PORT of the sibling's census ===
  value-call functions : [_transfer]  (1 sites)
  clearing functions   : [claim, claimTo, _payOrPark, reclaimStranded]
  FORWARD violations : _transfer      REVERSE violations : all four
  VERDICT: RED

=== REPAIRED for this file's shape ===
  value-call functions : [claim, claimTo, _payOrPark, reclaimStranded]  (4 sites)
  clearing functions   : [claim, claimTo, _payOrPark, reclaimStranded]
  FORWARD violations : none           REVERSE violations : none
  VERDICT: GREEN - both directions pass, all counts equal
```

Ported verbatim it is a **structural false alarm** — the v4 tracker routed its one value call into
`_transfer`, so the sets differ for a reason unrelated to the defect. Repaired in the only natural
way (count a *call to* `_transfer` as a value site), both directions pass, all counts pin at 4, and
it is **green with the defect in the file**. The instrument built to close the fifth instance is
blind to the sixth by construction: it asks *which functions* clear, and this defect is about *where
in a function, and on which branch*.

`test_A5_aSourceReadingCensusIsRefusedOnThisBranch` pins the permission half in Solidity, with a
positive control on a path that IS permitted, so the refusal is about `fs_permissions` and not about
a missing file.

**(iii) The assignment scan reads identically for correct and defective code.** As its own header
predicts:

```
v4 tracker (defective)          : 2 sites  SET: 1  CLEAR: 1
sibling arc-chain (remediated)  : 2 sites  SET: 1  CLEAR: 1
```

**So the only P-4 enforcement on this branch is behavioural: `test_P4` and its control `test_P5`.**
Both drive the *success* direction — pay a recovered holder, assert the marker cleared. Neither
drives the failure direction. `test_P7_aFailedPayoutParks` is the one test that *does* drive a
failed payout, and it never sets a marker beforehand and never mentions `strandedSince`.

### A.5 The decisive measurement: the suite cannot tell the fix from the defect

Applying the **fix** — move `_clearStranded(user)` inside the success branch, which is what all four
comments describe — transiently to `src/`:

```
MUTANT APPLIED: FIX-payOrPark-clears-only-on-success
Ran 22 test suites: 454 tests passed, 0 failed, 0 skipped (454 total tests)
```

**454/454 green with the correct code, 454/454 green with the defective code.** The suite is
indifferent to the ordering. That is the definition of unenforced.

My four tests are the discriminator, and they go red for the right reason — the assertion that names
the marker, not an unrelated one:

```
[FAIL: AUDIT A-1 DID NOT REPRODUCE: the marker survived a failed payout: 1 != 0]
[FAIL: the marker was not wiped in round: 1 != 0]                       (A-2)
[PASS] test_A3_control_withoutTheGriefingCallsItDoesRedistribute
[FAIL: AUDIT A-4 DID NOT REPRODUCE: a routine batch left the marker alone: 1 != 0]
```

A-3, the control, stays green under the fix — so the three failures are the ordering and nothing else.

### A.6 The brief's evasions, tried against this contract

There is no source scan here to evade, so the honest form of the question is *what does the
behavioural enforcement miss*. Two mutants, both run against the full 454:

| evasion | result |
|---|---|
| **EV4 — the clear hidden behind a bool parameter** (`_clearStrandedIf(user,false)`), the mutant that survived everything on `close/stranded-since` and is committed there as passing | **KILLED** — `[FAIL: P-4: the marker survived a full payment: 1 != 0] test_P4`. Behavioural enforcement beats the source scan on this one, and that is a genuine strength of this build. |
| **EV5 — a new external payout function that clears nothing** (`sweepTo`) | **SURVIVED — 454/454 green.** Nothing on this branch censuses the value-moving external surface. The sibling has `test_fix_docstring_theExternalSurfaceIsCensused`; there is no counterpart here. |

The other two evasions the brief names (`if iszero(call(...))`, `.call{gas:, value:}("")`) are
evasions of a *source scan*; with no scan on this branch they are vacuous, and EV5 already
demonstrates the general case they are instances of.

### A.7 Why this instance is worse than the five before it

Instances four and five were **a paying path that failed to clear** — the marker outlives a
payment, the holder loses its grace window, and value is redistributed *too early*, away from a
holder that had recovered. Instance six is the **inverse**: a non-paying path clears, the grace
window never completes, and value is redistributed **never**. The remediation that fixed the first
direction introduced the second, and every instrument built along the way — the assignment scan, the
function-set census, the external-surface census — measures membership, not ordering, so none of
them could have seen it.
## B. The accumulator as a port

### B.1 "FOUR deliberate departures" — there are five

`ArgusV4RewardTracker.sol:22-24`: *"PORTED FROM {ArgusDividendTracker}… **WITH FOUR DELIBERATE
DEPARTURES.** Each is a place the v3 contract cannot be copied verbatim without being wrong on a v4
venue, **and each is named so a reviewer can check the list against the code instead of diffing 900
lines.**"*

The file then names **five**: `P-1` (:29), `P-2` (:48), `P-3` (:68), `P-4` (:92) and — 40 lines
later, outside the header block where the other four sit — *"THERE IS NO PAYOUT GAS STIPEND, AND ITS
ABSENCE IS A MEASURED DECISION RATHER THAN AN OMISSION. **THIS IS P-5**"* (:132-133), cross-referenced
three more times at :561, :653 and :674.

P-5 is unambiguously a departure by the header's own definition: the v3 contract *has* a stipend,
this one deleted it, and the deletion is argued at length. The count in the sentence that invites a
reviewer to check the list against the code is the one number in it that does not match the code.
`grep -c "P-5" V4_LAUNCH_TOKEN_REPORT.md` is **0** — the report discusses the deletion across two
sections (§7, §8) and never notices that the header it is describing says four.

Low severity on its own. It is listed because of what it is an instance of: the count is the
navigational aid, a reviewer who takes it at face value stops at P-4, and P-5 is the departure that
**deleted a guard**.

**Is each argued or just present?** Each of the five carries a real argument, and three carry a
measurement. P-1 and P-3 are argued from v4 structure and are correct. P-2's "absent constant beats a
parameter" is argued and I verified it in §F. P-4's argument is correct and **its code does not
implement it** — §A. P-5 is argued twice; see B.4.

### B.2 The `strandedSince` / `reclaimStranded` ordering

Established in §A: three of four sites have the ordering the sibling's remediation established,
`_payOrPark` does not, and the reordering was constructed both ways — the AST census locates it and
the four behavioural tests discriminate it.

### B.3 Rounding, share accounting, and the overclaim — constructed, not found

The subject ships **no invariant or fuzz coverage over the tracker at all**; the repo's
`SolvencyHandler` belongs to `ArgusV4FeeLocker`. I wrote the missing one — `AuditSolvency`, a
stateful invariant run over a 9-function handler (deposit, sync, transfer, withdraw, claim,
distribute, flushBank, block/unblock, warp), 256 runs × 500 calls = **128,000 calls**:

| invariant | statement | result |
|---|---|---|
| B-INV1 | `accountedBalance == payoutAsset.balanceOf(tracker)` | holds |
| B-INV2 | `Σ withdrawableOf(holder) + heldPayout ≤ accountedBalance` | holds |
| B-INV3 | `Σ shareOf(holder) == totalShares` | holds |
| B-INV4 | `totalDeposited == totalPaid + accountedBalance` | holds |

**These are only worth reporting because they can fail.** Positive controls, each a transient `src/`
mutation restored afterwards:

| control | fires? |
|---|---|
| `CTRL-park-forgets-accountedBalance` — drop one line from `_payOrPark`'s park branch | **INV1, INV2 and INV4 all fire** (`accounting drifted: 1597853137901 != 2258531091932`; `OVERCLAIM: 1931343759134 > 700631206288`) |
| `CTRL-settle-credits-double` — `>> 127` instead of `>> 128` in `_settle` | **INV2 fires** (`OVERCLAIM: 4931 > 2962`) |
| `CTRL-accumulator-rounds-up` — round the accumulator up in `_deposit` | **did NOT fire** |

The third control failing is a defect **in my instrument, reported rather than buried**: rounding
`accPerShareX128` up changes it by 1 in X128 units, and at share magnitudes near 1e26 that is
`1e26 >> 128 == 0` per holder. It is not an overclaim of any measurable size, so it was the wrong
control, not a missed detection. The two controls that do carry magnitude both fire.

**Where the dust goes, and whether it can be farmed.** Every division truncates toward the contract:
`_deposit` (`accPerShareX128 += (total << 128) / shares`), `flushBank`, `reclaimStranded`'s fold, and
`_settle` (`(shares * (perShare - debt)) >> 128`). The residue stays in the contract and is
re-divided on the next deposit. `_deposit`'s comment correctly identifies the residual-carry bug in
the v3 contract as the reason *not* to carry it forward, and that reasoning holds. Truncation always
runs against the claimant, so splitting a balance across addresses loses dust rather than gaining
it — B-INV2 across 128,000 calls, including 14,233 transfers, never saw a surplus.

**Stated coverage limit.** In this setup the Portal retains half the supply and is not excluded, so
`totalShares` never reaches zero and the `heldPayout` bank is never entered. B-INV2's coverage of the
bank is therefore **unproven**, and a control aimed at the bank (`CTRL-bank-released-but-not-cleared`)
correctly survived for that reason. The bank path is exercised only by the subject's own unit tests.

### B.4 The share sync's swallowed failure — attacked, and it holds

`ArgusV4LaunchToken._trySetShare` calls `setShare{gas: 120_000}` and **swallows a failure**. The
natspec names the cost. Nothing measures whether it is reachable on demand, so I built the attack:
a sender whose own sync fails while the recipient's succeeds keeps a stale, too-high share and earns
on tokens it no longer holds, inflating `totalShares` and diluting honest holders.

`test_B1_shareSyncStarvationSweep` sweeps the outer gas limit across 61 rungs from 20,000 to 500,000:

```
transfers that SUCCEEDED   : 55
rungs with a stale share   : 0
rungs with totalShares>real: 0
largest excess (wei)       : 0
```

with a positive control in the same run confirming the sync does fire at full gas. **The attack does
not work, and the reason is structural rather than lucky:** the 63/64 rule means a sub-call starved
enough to fail consumes what was left, so any gas limit low enough to starve the first sync is also
too low for the outer transfer to complete — it reverts instead of committing a stale share. The
3.89× headroom between the 120,000 cap and the ~31,000 measured cost is what keeps the band empty.
This surface is clean, and it is clean because I constructed the attack and it failed.

### B.5 The deleted `PAYOUT_GAS_STIPEND` — the deletion is right, one of its two reasons is thin

**Reason 1 — the threat class is genuinely absent.** Verified by construction rather than by reading
`test_P8`. `_transfer` calls the *payout asset*, never the recipient. The payout asset is
`m == IN_KIND ? address(this) : quoteAsset`, written once at `initialize` — one is this launch's own
ERC-20 (plain OZ `ERC20` plus a `_update` that calls only the tracker; no recipient hook anywhere),
the other is the token's constructor immutable. `test_B3` asserts both resolve as claimed and then
probes four mutation spellings from three callers for a way to change `payoutAsset` after
initialize, with a live control: **0 reachable.** The v3 threat — a hostile `receive()` eating a
keeper's gas — cannot be expressed against either address. The deletion is correct.

**Reason 2 — "at 60,000 it was below the cost of an in-kind payout" — true, by 1.8%.** Measured
independently on my own harness (20-holder `distribute`, both modes):

| | report | this audit | margin over 60,000 |
|---|---|---|---|
| `IN_KIND` per holder | 71,826 | **61,118** | **+1,118 (1.8%)** |
| `QUOTE` per holder | 88,668 | **77,960** | — |

The claim survives and the ordering (`QUOTE > IN_KIND`) reproduces. But **report the margin, not
just the score**: the report states 71,826 as a fact, and two harnesses measuring the same quantity
differ by 17%, with mine sitting 1.8% above the threshold the argument turns on. A slightly cheaper
batch shape and reason 2 inverts. **Reason 1 is what carries the deletion; reason 2 is a
single-harness observation presented as a property**, and the report should say so.

**What bounds it now: nothing, and the report says so.** `MAX_BATCH = 200` is a ceiling on batch
size, not on cost. At my measured `QUOTE` cost, 200 holders is 15.6M gas against Arc's 30M limit —
the headroom is real. This is disclosed accurately in §8 of the report and I have no quarrel with it.
## C. The mutation table, re-derived

### C.1 The table reproduces — and my first attempt to reproduce it was the defective instrument

`node tools/v4-token/mutate.mjs` on a clean tree:

```
baseline GREEN: 42 tests across 2 suites
...
KILLED 24  SURVIVED 1  NOT_APPLIED 0  of 25
```

**Exactly the report's table**, mutant for mutant, including R1 as the sole expected survivor. The
report's §7 is accurate.

**My first run said `KILLED 18 · SURVIVED 1 · NOT_APPLIED 6`** — R2 through R7, a contiguous block.
I did not report that as a finding, because it was not one. Each of R2, R3, R5 kills in isolation,
and the full sweep with my own test file moved aside returns 24/1/0. **The cause was mine: I ran
`forge test` commands concurrently with the sweep, against a tree the harness was actively
mutating.** A concurrent build is not a measurement.

Two things follow, and the second is a credit to the subject:

1. It is worth recording that **6 of 25 mutants silently became UNMEASURED** under a condition an
   operator would not think of as dangerous. A mutation score computed in that state is vacuous over
   24% of its own table.
2. **The harness caught it, and caught it loudly.** It refuses to score what it could not run, marks
   it `NOT_APPLIED`, and prints `*** NOT_APPLIED mutants measure NOTHING. Their guards are
   unmeasured, not proven. ***` as the last line. That discipline is the only reason I noticed my own
   error instead of publishing a false 18/25. The harness's own `.mutbak` refusal guard also held —
   `src/` was byte-clean after every run.

### C.2 R1 — is `_settle` really what closes the in-kind reentrancy?

The report withdrew its natspec claim (that zeroing `pending` first closes it) and replaced it with
"the `_settle` at the top of `_payOrPark` is what does the work". A replacement claim is a claim.

I did not re-run `test_K5`. I wrote a **conservation** assertion instead — strong enough to catch a
double credit however it arises, rather than an equality tuned to one shape. `test_C1`: `IN_KIND`
mode, a holder with **unsettled** accrual (`withdrawableOf > 0` while `pending == 0`, both asserted
as premises — that is the only state in which a reentrant `_settle` with a stale `_debtX128` could
credit the same window twice), then pay, then drain both holders four more times:

```
pot deposited     : 100000000000000000000000000
h1 received       :  49999999999999999999999999
h2 received       :  49999999999999999999999999
total out         :  99999999999999999999999998
tracker still owed: 0
```

Not one token more than the pot leaves, the tracker is never insolvent against its own promises, and
both holders were demonstrably paid (the control). **The corrected sentence holds**: with `_settle`
present, `_debtX128[user] == accPerShareX128` before the transfer, so the reentrant `_settle` returns
on its first line. R1 survives for the reason given, and the report is right to keep it flagged
`expectSurvive` rather than quietly deleting it.

### C.3 Two mutants in classes the harness does not cover

The harness's 25 mutants are all **single-line substitutions inside one function**, and all 25 are
scored against **unit tests only** — `UNIT = 'V4LaunchTokenSeamTest|V4RewardTrackerTest'`. Nothing in
the table is scored against the 1,134-line fork suite, so §2's no-tax measurement, §4's exclusion and
the real-Portal launch have **no mutation coverage at all**. Two classes it cannot express:

| mutant | class | result |
|---|---|---|
| **`FIX-payOrPark-clears-only-on-success`** — move `_clearStranded` into the success branch | **ordering of a state write relative to a NON-REVERTING external call** | **SURVIVES: 454/454 green.** This is §A. R1 is the harness's only ordering mutant and it is expected-survive, so the class is present but never used as a discriminator. |
| **`EV5-new-external-payout-that-never-clears`** — add a `sweepTo` that pays and clears nothing | **an ADDED value-moving surface** | **SURVIVES: 454/454 green.** The sibling has `test_fix_docstring_theExternalSurfaceIsCensused` for exactly this; there is no counterpart here. |

A third, `F2-scale-defect-on-the-payout-side-that-cannot-overflow`, is discussed in §F.3 — it is
**killed**, and it is the mutant that actually exercises the decimals margin the report credits to R12.

### C.4 The two closed test gaps — do the new tests go red for the right reason?

`R3` and `R10` are reported as real gaps, closed with new tests rather than excused. Both check out,
and each is killed by **exactly the test written for it, alone**:

| mutant | killer, on my re-run | right reason? |
|---|---|---|
| `R3-settle-against-the-argument` | `test_A3_aDepositSettlesAtTheShareHeldWhenItLanded()` — **and nothing else** | yes: a single-killer result means the deposit-between-two-share-changes shape is the only thing that distinguishes it, which is what the report says it built |
| `R10-sync-counts-the-whole-balance` | `test_A4_syncDepositCountsOnlyTheUnaccountedDelta()` — **and nothing else** | yes: sole killer, and it is the test that funds the tracker first so the delta and the balance differ |

Neither is carried by an unrelated assertion. The report's account of §7's two gaps is accurate.

### C.5 Where the mutant/killer mapping is weaker than it looks

`T3-sender-share-not-updated` is killed only by `test_G2_aRevertingTrackerCannotBrickATransfer()` —
a test named for a *different* property (a reverting tracker must not brick a transfer). The kill is
real but incidental; no test asserts "a seller's share falls" directly. Same shape for `T2`. The
report's table records the killers faithfully; it does not remark that two of the nine token mutants
are held by one test that was written for something else.
## D. The three headline measurements, by an independent route

### D.1 No transfer tax — reproduced through the PRODUCTION token, not a tax jar

The report measures the bypass with a **tax jar**: a tax-shaped probe token whose jar fills on an
ERC-20 fill and stays empty on a 6909 fill. That proves `_update` did not run, but it proves it about
a token that does not ship.

I measured the same mechanism through **the production token and its reward tracker**. If `_update`
does not run, the tracker never hears about the buyer — so `shareOf(buyer)` stays 0 and the buyer
earns nothing. Same physics, different instrument, landing on the contract that actually ships. One
swapper, one boolean, a real launch through the real Portal at the pin I verified myself:

| | ERC-20 settled (control) | 6909 claim settled (subject) |
|---|---|---|
| buyer ERC-20 balance | 73,915,236,273,258,552,407,617,441 | **0** |
| buyer share in the tracker | 73,915,236,273,258,552,407,617,441 | **0** |
| buyer reward from a 1,000e6 deposit | **999,999,999** | **0** |

The control fires on all three, and the ordinary buyer's **share equals its balance exactly** — so
the zeroes are a bypass, not a dead probe. `_update` never runs on a claim-settled fill. The report's
claim is confirmed by an instrument that shares nothing with its own.

**On the report's wei-exact arithmetic** (`904,661,925,327,394,591,179,877,209 +
47,613,785,543,547,083,746,309,326 = 952,275,710,870,941,674,926,186,535`): I did not reproduce those
three numbers, because doing so means running the report's own test with the report's own probe
token — reading the same claim twice. The identity is checkable on its face and it holds. What I
verified independently is the *mechanism* the identity describes.

**One instrument note, because it is the audit's own subject matter.** My first swap specified
`amountSpecified` in native 18dp. Arc's quote asset is a **6-decimal ERC-20 view over an 18-decimal
native balance**, and the pool speaks the view's units — so the swap tried to pull 1e12× what I had
funded and reverted `ERC20: transfer amount exceeds balance`. **I walked into the decimals trap this
contract was written to avoid**, in my harness rather than in the contract. It is a good argument for
the subject's P-2 choice: an absent constant cannot be threaded wrongly, and I threaded one wrongly
at the first opportunity.

### D.2 The exclusion, and its write paths

The exclusion is confirmed by D.1's own numbers: the claim buyer's tokens sit inside the excluded
PoolManager, so `share == 0` and `reward == 0` while the ordinary holder takes the whole deposit.
Nothing is redistributed *to* the venue — it is simply outside the denominator.

**Enumerating this contract's exclusion write paths** (the brief notes the v3 line has three and the
commissioning brief said two):

| # | site | reachable by |
|---|---|---|
| 1 | `initialize` (`:320-327`) — five fixed entries plus the `exempt[]` loop | the token, once, at launch |
| 2 | `_exclude(account)` (`:415-429`) — called from exactly one place, `reclaimStranded` (`:769`) | anyone, but only after a holder is proven unpayable twice, 30 days apart |

**Two, and the second is the one §A disables.** The v3 line's third path is `_syncPool`, which does
not exist here because P-3 removed lazy pool discovery. `_excluded` is `private`, there is no setter,
and `test_D3` probes five setter spellings against the compiled surface with a live control:
**0 reachable.**

**🔴 This connects §A to a consequence the report does not draw.** Write path 2 is the *only* way an
address can leave the denominator after launch, and §A shows any address can be kept from reaching it
indefinitely by one permissionless, always-failing payout per grace window. So the defect does not
merely strand one holder's rewards — **it disables the contract's only post-launch exclusion
mechanism**, so a permanently-unpayable holder stays in `totalShares` forever and dilutes every
honest holder on every future deposit. That is a larger harm than the parked value.

**Is the shared PoolManager the only thing excluded?** No — `initialize` excludes the tracker itself,
the token, the venue, `DEAD`, `address(0)`, and everything in `exempt[]`, which on a real launch is
the Portal plus the fee locker. Verified live in `test_F4`: on a real launch the venue and `DEAD`
both come back excluded. The residual the natspec states honestly is real: **a v3 pool for the same
token would be a separate address, an unexcluded shareholder, permanently, with no setter to fix it.**

### D.3 The 6909 census — re-derived, and the population is 12, not 13

`tools/audit-v4-token/census-6909.mjs`. Deliberately **one sweep for both the subject and its
control**: all PoolManager logs per range, classified locally by `topic0`. Two sweeps would let a
control fire on requests the subject never saw; this way a firing control proves the instrument saw
*that range*.

```
INDEPENDENT ERC-6909 CENSUS — Arc 5042, PoolManager 0x8366a39c…40951
  window            : 1948056 .. 19370000  (1743 ranges of 10000)
  eth_getLogs calls : 1856

  ERC-6909 Transfer events        : 575
    ...of which mints (from == 0) : 556
    ...of which burns (to == 0)   : 19
  distinct claim RECIPIENTS       : 12
  distinct claim SENDERS          : 8
  distinct currency ids           : 8
  addresses with a NON-ZERO claim
    balance AT THE PIN (replayed) : 12

  POSITIVE CONTROL (same requests, same ranges)
  v4 Initialize events            : 280
  other PoolManager logs seen     : 5078
```

The 10,000-block cap is real and measured (`eth_getLogs is limited to a 10,000 range`), so 1,743
ranges is forced rather than chosen — the report's shape is confirmed. **The control fires at 280,
matching the report's 280 exactly.**

| | report | this audit |
|---|---|---|
| Transfer events | 575 | **575** ✅ |
| mints | 556 | **556** ✅ |
| distinct currency ids | 8 | **8** ✅ |
| positive control (`Initialize`) | 280 | **280** ✅ |
| **distinct claim recipients** | **13** | **12** ❌ |

**The discrepancy, and it is not a coin flip.** Every other figure agrees to the unit, so the two
instruments agree; the difference is one definitional choice. I exclude `to == address(0)` — a burn
sink is not a claim holder. There were **19 burns**, so the zero address certainly appears as a `to`,
and **12 + 1 = 13**. The report's 13 counts the zero address as a claim recipient.

**So the brief's question — "13 people or 13 addresses?" — has a third answer: it is 12 addresses,
and addresses are not people.** The report's §11 item 6 already caveats that the sweep counts events
rather than current holders; the count itself is separately inflated by one non-address.

**Two things this sweep measured that the report says it did not.**

1. **12 addresses hold a non-zero claim balance at the pin**, replayed from mints and burns — the
   figure §11 item 6 names as unmeasured. It equals the recipient count, meaning no recipient has
   fully exited.
2. **There have been zero peer-to-peer claim transfers, ever.** `575 = 556 mints + 19 others`, and
   `others == burns == 19`, so every 6909 Transfer on this PoolManager is a mint or a burn. Claims on
   Arc are a settlement convenience inside a transaction, never a transferable position between
   addresses. That is a materially different picture of the exclusion's subjects than "13 claim
   holders", and it makes the exclusion's practical bite smaller than the raw count suggests — while
   leaving §D.2's mechanism exactly as measured.

**Is the population n = 0?** No. 12 real addresses have held claims, so the exclusion has real
subjects. None holds a claim on an Argus token, because none exists — as the report correctly says.
## E. The funding gap — real, and it is not the only one

### E.1 The gap itself is confirmed against the locker's code

`ArgusV4FeeLocker.collect()` calls `_splitQuote(quoteUsdc6)` then `_burnTokenSide()` (`:546-547`).
`_splitQuote` (`:557-567`) computes `treasuryUsdc6 = quoteUsdc6 * treasuryBps / BPS` and pushes the
remainder to `creator` — **two destinations, both named, neither a tracker.** `_burnTokenSide`
(`:618-641`) transfers the locker's whole token balance to `ArgusConstants.DEAD`. There is no third
branch. The report's §5 is accurate against the frozen source.

I did not take that from the report. `test_F5_theLockerHasNoPathToTheTracker` drives a real launch
through the real Portal on the fork, reads the locker address out of `p.launches(t)`, then probes the
locker's surface from the creator for anything that could name the tracker as a destination —
`setTreasury`, `setCreator`, `setRewardTracker`, `sweep`, `withdraw`, `rescue` — with a live control
(`treasury()`) confirming the locker answers at all. **0 reachable, control answers, tracker balance 0.**

### E.2 Every path by which value can reach the tracker today

Enumerated from the tracker's own external surface plus the token, not from the report:

| # | path | who | constraint |
|---|---|---|---|
| 1 | `deposit(amount)` | **anyone** | pulls `payoutAsset` via `transferFrom`; amount measured by balance delta |
| 2 | `syncDeposit()` | **anyone** | accounts any unaccounted balance, however it arrived |
| 3 | `receive()` | **anyone** | native send; `QUOTE` mode only, reverts `NativeNotThePayoutAsset` in `IN_KIND` |
| 4 | a plain ERC-20 `transfer` of the payout asset to the tracker, then (2) | **anyone** | in `IN_KIND` this is a transfer of the launch token itself |

That is the complete list, and **every entry is permissionless.** There is no protocol path: the
locker cannot reach it (E.1), and the creator cannot be the tracker (the `creator` recorded by
`_deployParts` is `launch`'s `msg.sender`, which must exist before the tracker is cloned inside that
same call).

### E.3 🔴 THE SECOND GAP: the distribution snapshot is permissionless, and its timing is the distribution

`syncDeposit()` is unrestricted and **decides when a balance already sitting in the contract becomes
a distribution**. `accPerShareX128` advances against `totalShares` **as it stands at that instant**.
So an address that held nothing when the money arrived can become a holder first, sync, and take a
pro-rata slice of value that predates it.

`test_E1_anyoneCanChooseTheSnapshotAndBuyInFirst` — a router forwards 1,000e6 to the tracker and does
not sync (exactly the state the report's path (b) produces, since the forward and the sync are two
calls). A raider who held nothing acquires half the supply and only then syncs:

```
deposit forwarded      : 1000000000
to the honest holder   :  499999999
to the late raider     :  499999999
```

`test_E2`, the positive control in the same file: identical setup, sync **on arrival**, raider buys
after:

```
control: to honest     : 999999999
control: to raider     : 0
```

**The two runs differ by one permissionless call's position in time, and half the deposit moves.**

This is worse than sandwiching a single `deposit` transaction, and the difference is the point: an
unsynced balance is **visible on-chain and can sit for blocks or days**, so an attacker positions at
leisure rather than racing one transaction in a mempool. It is a standing invitation, not a race.

It bears directly on the report's own recommendation. The report offers the client "(a) accept
discretionary funding, (b) commission the creator-side router" — **both of which pre-position value in
the tracker and then sync it in a separate call.** The report does not mention this exposure. Any
production router must forward **and sync atomically in one transaction**, and even then the deposit
transaction itself is sandwichable by a buy-before/sell-after around it. That constraint belongs in
the brief for the router the report says is the client's decision.

### E.4 Who can dilute whom — measured, and the answer is nobody

The other half of the brief's question. `test_E3_adepositCannotDiluteAnyone`: a stranger holding no
shares deposits 500e6. Every existing holder's claim **rises**, and the depositor takes **0**. A
deposit is strictly a gift to the denominator; there is no dilution vector, and the 128,000-call
invariant run in §B never produced one either. **Permissionless deposit is a griefing surface only in
the timing sense of E.3, not in the dilution sense.**

### E.5 A launch configured for rewards and never funded — inert, but not free

Constructed rather than reasoned. `test_E4_anUnfundedLaunchIsInertButNotFree`:

- **Nothing breaks:** `withdrawableOf` is 0, `heldPayout` is 0, `withdraw()` returns 0 without
  reverting, `claim()` reverts `NothingToClaim`. Nothing parks and nothing leaks.
- **But it is not free.** Every transfer of the token pays for two `setShare` calls forever:

| | gas |
|---|---|
| transfer WITH a tracker | **61,466** |
| transfer WITHOUT a tracker (`RewardMode.NONE`) | **26,047** |
| **permanent surcharge** | **35,419 (2.36×)** |

A creator who opts into rewards and is never funded — which, per E.1, is the **default outcome on the
hookless line** — has more than doubled the cost of every transfer of their token, permanently, in
exchange for a reward stream that does not exist. There is no way to unwire it: `rewardTracker` is
written once in `initialize` and has no setter.

This number appears nowhere in the report, and it is the concrete cost of the §5 finding. It should
be in front of the client alongside the three options, because it changes option (c) — "carry rewards
on the hooked line only" — from a preference into the one option that does not tax every holder for
nothing.
## F. Interface, frozen files, decimals, and the report itself

### F.1 The seam, and a real launch, driven by this audit

| check | result |
|---|---|
| fork is the pin it claims | chainid **5042**, block **19,370,000**, timestamp **1,788,652,566** — asserted from inside the fork |
| live v4 stack present | PoolManager code **24,009 B**, PositionManager, StateView, quote asset all non-empty |
| negative control | Uniswap's canonical ETH-mainnet PoolManager `0x0000…8A90` is **empty** on Arc — so "has code" discriminates |
| quote asset decimals, read live | **6** |
| seam selector, recomputed from the signature string | `bytes4(keccak256("initialize(string,string,string,uint256,address,address,address,address[])"))` == `ArgusV4LaunchToken.initialize.selector` == `IArgusV4LaunchToken.initialize.selector` == **`0xc4ee371e`** |
| **a real launch through the real Portal** | **succeeds in both orientations**, `totalSupply() == 1e27` after each |
| tracker wiring on a real launch | venue excluded, `DEAD` excluded, `payoutAsset == 0x3600…`, `payoutDecimals == 6` |

**The residue reproduces exactly.** At the subject's parameters (supply 1e27, FDV 2,500e6) I measure
**254,169,568** and **250,239,775** wei — the report's two figures, to the wei, from a harness I wrote.

**But it is not a property of the mechanism, and the report frames it as one.** `test_F6` runs the
identical launch at a second opening FDV, same supply, same pin:

```
residue at FDV  2,500e6 : 254169568
residue at FDV 50,000e6 :  54672626   (4.648x smaller)
```

The report calls 254,169,568 "the exact figure the Portal's natspec cites as its largest measured
residue, **independently reproduced at a different block**". The reproduction is real; the framing
implies robustness the number does not have. It is one point in the launch envelope, and the envelope
moves it by 4.6×. What actually generalises — and what R3 needs — is that the residue goes to `DEAD`
and `totalSupply()` does not fall, and that holds at both FDVs.

### F.2 The frozen files — sha256, and a complication the report does not have

| file | worktree | merge base `1bee81a` | live `arc-chain` `eb9ed1b` |
|---|---|---|---|
| `ArgusV4Portal.sol` | `816cc636` | `816cc636` ✅ | `816cc636` ✅ |
| `ArgusV4FeeLocker.sol` | `05a09afa` | `05a09afa` ✅ | `05a09afa` ✅ |
| `ArgusTaxToken.sol` | `7ca2a748` | `7ca2a748` ✅ | `7ca2a748` ✅ |
| `ArgusPortal.sol` | `082a57a1` | `082a57a1` ✅ | `082a57a1` ✅ |
| `test/utils/ArgusV4LaunchTokenMock.sol` | `a306a4d1` | `a306a4d1` ✅ | `a306a4d1` ✅ |
| **`ArgusDividendTracker.sol`** | `54b86fa5` | `54b86fa5` ✅ | **`5925559d` ❌** |

**The "untouched" claim is TRUE** — every one of the six is byte-identical to the branch point, and
the branch changed no file outside the seven it adds.

**But `arc-chain` has moved, and it moved exactly the file P-4 cites.** `9e803d8` merged
`close/stranded-since` after this branch was cut. Consequences, all verified:

- The report's §9 and the natspec at `:99-105` say the v3 defect is "**Verified still live** in
  `src/ArgusDividendTracker.sol` at this commit… the only writes are `:724` (clear) and `:737` (set)…
  The v3 contract is NOT changed by this file and **still carries the defect**."
- On the subject branch that is **exact**: `sed -n '724p;737p'` returns precisely those two lines.
- On `arc-chain` it is **false in both halves**. The defect was remediated, and the lines moved —
  `:724` is now blank and `:737` is a comment; the real sites are `:599` and `:988`.

So **four natspec citations and a report section become wrong the moment this branch merges**, and
they become wrong in the direction of asserting a live defect in a sibling that has been fixed. Git
will not flag it: the subject does not touch that file, so the merge takes `arc-chain`'s version
silently. Same class as the `ArgusV4Portal.sol:77` line-number drift the report itself catches and
reports — one layer up.

### F.3 Decimals — clean, and the flagship test is credited to the wrong mutant

**The standing rule holds.** Across all three new sources: `WETH` **0**, `1e18`/`1e12`/`10**18` in
non-comment code **0**, `toNative18` **0**, `ArgusUnits` appears **once and only inside a comment**.
Every numeric literal in the tracker's executable code is `0`, `128` (the X128 fixed point), `10`
(two bps constants), `1`, `8`, `7`/`30` (days), `32` (a returndata length), `200` (`MAX_BATCH`), and a
single **`18`** — which is `if (d > 18) revert PayoutAssetUnreadable()`, a **bound, not a scale**.
"Decimals-agnostic by construction" is accurate.

**Now the part the report gets slightly wrong.** §6 presents `test_D1_quoteDecimalsAreNotAssumed`'s
margin analysis — "the two runs differ by a relative delta of 2e-7; the defect being screened for is
~1e12; the threshold sits at 1e-5, five orders of magnitude above the honest residual and seventeen
below the defect" — and immediately credits `R12-hardcoded-1e12-scale` as "exactly that defect…
killed by three tests."

I applied R12's mutation (byte-identical to the harness's own `from`/`to`) and looked at *how* D1
dies:

```
[FAIL: panic: arithmetic underflow or overflow (0x11)] test_D1_quoteDecimalsAreNotAssumed()
```

**D1 dies by overflow, not by its magnitude assertion.** `(total * 1e12) << 128` overflows before any
comparison happens. The carefully-computed margin — the thing the report offers as the evidence — is
**never exercised by the mutant it is credited to**. The kill is real; the mechanism described is not
the mechanism operating. Exactly the R1 shape, one section earlier in the same document.

**So I built the mutant that does exercise it** — a 1e12 scale error on the **payout** side, which
divides and therefore cannot overflow (`amount = pending[user] / 1e12`). This is a class the harness
does not cover: all its scale mutants are on the accumulator.

```
MUTANT APPLIED: F2-scale-defect-on-the-payout-side-that-cannot-overflow
[FAIL: 6dp payout is not in 6dp units: 0 !~= 500000000 (max delta: 1, real delta: 500000000)]
       test_D1_quoteDecimalsAreNotAssumed()
... 7 tests red in total
```

**It is killed, and D1 now fails on the number.** So the margin analysis is sound and D1 is a good
test — the report simply attaches it to the wrong mutant, and the mutant that would prove the point
is missing from the harness.

### F.4 The report audited against the code

**Verified accurate** (each re-derived independently): the seam selector `0xc4ee371e`; both residue
figures to the wei; the mutation table 24/1/0 mutant-for-mutant; R1's corrected reentrancy sentence;
the `IN_KIND > 60,000` stipend claim (by 1.8%); the locker's split-and-burn with no tracker path;
`QUOTE > IN_KIND` per-holder gas ordering; the 6909 sweep's 1,743-range shape (the endpoint's
10,000-block cap is real, measured); the quote asset's 6 decimals live; the "no external mint entry
point" claim; the two exclusion-set halves agreeing; the two closed test gaps R3/R10, each killed by
its own new test alone.

**Inaccurate, overstated, or inferred-and-presented-as-measured:**

| # | claim | what I measured |
|---|---|---|
| 1 | Natspec `:92`,`:103`,`:227`,`:644`: "`strandedSince` is cleared on every path that **actually moves value**" | The code clears on a path that moves **no** value. §A. **The headline.** |
| 2 | Header: "ported… **WITH FOUR DELIBERATE DEPARTURES**… each is named so a reviewer can check the list against the code" | **Five.** P-5 is named 40 lines below the block holding P-1…P-4 and cross-referenced 3× more. The report never notices. §B.1 |
| 3 | §9 + natspec `:99-105`: the v3 defect is "verified **still live**", writes at `:724`/`:737` | True on this branch, **false on `arc-chain`**, which remediated it and moved the lines. Wrong on merge. §F.2 |
| 4 | §6: D1's margin is the evidence that kills `R12` | `R12` kills D1 by **overflow panic**; the margin is never reached. §F.3 |
| 5 | §1: 254,169,568 is "the largest measured residue, independently reproduced at a different block" | Reproduced exactly — but it moves **4.648×** with opening FDV. A single-parameterisation observation presented as a property. §F.1 |
| 6 | §8: "at 60,000 it was below the cost of an in-kind payout" — 71,826 stated as fact | **61,118** on my harness. A 17% spread between two measurements of the same quantity, sitting **1.8%** above the threshold the argument turns on. Reason 1 carries the deletion; reason 2 is a single-harness observation. §B.5 |
| 7 | §5: two funding paths, "(a) accept discretionary funding" | Both pre-position value and sync in a **separate call**, which is exploitable. **Unmentioned.** §E.3 |

**True, important, and absent from the report:**

| # | |
|---|---|
| 1 | **An unfunded rewards launch costs 35,419 extra gas on every transfer, forever (2.36×)** — and it is the default outcome of the §5 finding. No way to unwire it. §E.5 |
| 2 | **`syncDeposit`'s timing is the distribution key and it is permissionless.** Half a deposit moves between an honest holder and a late raider depending on when one unprivileged call lands. §E.3 |
| 3 | **P-4's defect disables the only post-launch exclusion path**, so an unpayable holder dilutes everyone forever — a strictly larger harm than the parked value. §D.2 |
| 4 | **There is no invariant or fuzz coverage of the tracker at all.** I wrote it; it holds over 128,000 calls with two firing controls. §B.3 |
| 5 | **No mutant is scored against the fork suite** — 1,134 lines carrying §2, §4 and the real-Portal launch have zero mutation coverage. §C.3 |
| 6 | **The external value-moving surface is not censused**, so an added payout path that clears nothing survives all 454 tests. §A.6 |
| 7 | The share-sync gas cap **cannot be starved** — 61 rungs, zero stale shares — and the reason is the 63/64 rule, not luck. A real robustness result the report does not claim. §B.4 |
## G. Findings, ranked

Severity is argued, not asserted. "Blocks the push" means the branch should not merge as it stands;
"blocks a claim" means a sentence must change but no code must; "follow-up" means neither.

---

### 🔴 F-1 — `_payOrPark` clears `strandedSince` on a payout that moved no value. BLOCKS THE PUSH.

**What is wrong.** `ArgusV4RewardTracker.sol:626` calls `_clearStranded(user)` **before** the
`_transfer` at `:628`. When the transfer fails, the park branch at `:637-639` restores `pending`,
`totalPaid` and `accountedBalance` — three of the four fields the function wrote — and does **not**
restore `strandedSince`. `claim`, `claimTo` and `reclaimStranded` write the same field in the same
order and are saved by reverting; `_payOrPark` deliberately does not revert.

**Exact reproduction.** `test/unit/AuditV4LaunchToken.t.sol`, contract `AuditP4`:
`forge test --match-contract 'AuditP4$' -vv`. All four pass against the shipped source.

- `test_A1` — `reclaimStranded` marks a blocked holder (`strandedSince = 1`); a permissionless
  `withdrawFor` fails (`paid == 0` and `pending` unchanged, both asserted); `strandedSince` is now `0`.
- `test_A2` — 122 such calls, one per grace window, from an address with **no role**: ten years pass
  and `reclaimStranded` returns `redistributed == 0`.
- `test_A3` — **control**: identical setup, identical elapsed time, griefing calls removed →
  `redistributed == 49,999,999`.
- `test_A4` — an **honest keeper** calling `distribute([blockedHolder, alice])` does it by accident.

**Concrete consequence.** Two harms, and the second is larger than the first.

1. **Stranded value becomes permanently unrecoverable.** The blocked holder cannot receive it, and
   `reclaimStranded` can be held off forever by one always-failing call per 30 days. The 30-day grace
   window — the contract's entire answer to "what happens to a holder the chain will not let us
   pay" — cannot complete in the presence of a routine keeper, let alone an adversary.
2. **It disables the only post-launch exclusion path.** `_exclude` is reachable from
   `reclaimStranded` and nowhere else (§D.2). So a permanently-unpayable holder stays in
   `totalShares` **forever**, and every future deposit is divided by a denominator that includes
   shares nobody can ever claim. Every honest holder is silently diluted on every distribution, in
   perpetuity, and there is no setter to fix it.

**Why the severity is high rather than medium.** It needs no attacker (`test_A4`), it is on the
keeper path that is *designed* to be run on a schedule, it is unrecoverable once entered because the
contract has no owner and no rescue, and its second-order harm hits every holder rather than one.

**Why nothing caught it.** §A.4 — the widened source scan is scoped to `ArgusDividendTracker.sol`,
cannot execute on this branch at all (`fs_permissions`), and would be **green on this defect even if
pointed here** (§A.4(ii)). The behavioural tests `test_P4`/`test_P5` drive only the
success direction; `test_P7`, the one test that drives a failed payout, never sets a marker and never
mentions `strandedSince`. **Applying the fix leaves the suite 454/454 green** — the suite cannot
distinguish correct from defective.

**This is the sixth instance of the program's signature defect, and it is the first that is a money
defect rather than a false sentence.** Instances four and five were *a paying path that fails to
clear* — value redistributed too early. This is the inverse: *a non-paying path that clears* — value
redistributed never. The remediation that closed the first direction opened the second, and every
instrument built along the way measures set membership, which is why none of them could see it.

---

### 🟠 F-2 — `syncDeposit`'s timing is the distribution key, and it is permissionless. BLOCKS A CLAIM.

**What is wrong.** `syncDeposit()` is unrestricted and decides when a balance already sitting in the
contract becomes a distribution; `accPerShareX128` advances against `totalShares` **as of that
instant**. Value forwarded to the tracker is visible on-chain and unaccounted until someone syncs, so
an attacker positions at leisure rather than racing one transaction.

**Exact reproduction.** `test_E1` / `test_E2` (control) in `AuditFundingSurface`. A router forwards
1,000e6; a raider who held nothing buys half the supply, then syncs:

| | honest holder | late raider |
|---|---|---|
| raider syncs after buying | 499,999,999 | **499,999,999** |
| **control** — synced on arrival | 999,999,999 | **0** |

**Concrete consequence.** Half of any pre-positioned deposit is takeable by an address that held
nothing when it arrived. It bears directly on the report's own recommendation: **both** funding paths
it offers the client (§5 (a) discretionary funding and (b) the creator-side router) forward value and
sync in a **separate call**, which is exactly the exploitable shape. The report does not mention it.

**Why "blocks a claim" and not the push.** The tracker's behaviour is arguably correct for a
pro-rata accumulator, and no code here must change. What must change is the report's §5: a production
router must forward **and sync atomically**, and even then the deposit transaction is sandwichable.
That constraint belongs in the brief for the router the report says is the client's decision.

---

### 🟠 F-3 — An unfunded rewards launch taxes every transfer, forever, at 2.36×. FOLLOW-UP, and it changes the client's decision.

**What is wrong.** Nothing, functionally. `test_E4` confirms an unfunded tracker is fully inert:
nothing parks, nothing leaks, `withdraw()` returns 0, `claim()` reverts `NothingToClaim`. But:

| | gas |
|---|---|
| transfer WITH a tracker | 61,466 |
| transfer WITHOUT (`RewardMode.NONE`) | 26,047 |
| **permanent surcharge** | **35,419 (2.36×)** |

**Concrete consequence.** Per F-4/§E.1, "configured for rewards and never funded" is the **default
outcome on the hookless line**. A creator who opts in has more than doubled the cost of every
transfer of their token, permanently, for a reward stream that does not exist — and `rewardTracker`
is written once in `initialize` with no setter, so it cannot be undone.

**Why it matters.** This number belongs in front of the client beside the report's three options,
because it turns option (c) — "carry rewards on the hooked line only" — from a preference into the
only option that does not tax every holder for nothing.

---

### 🟡 F-4 — Documentation that is accurate today and false on merge. BLOCKS A CLAIM.

Three separate cases, all verified:

1. **The v3 citations expire on merge.** The natspec at `:99-105` and report §9 say the v3 defect is
   "verified **still live**", with writes at `:724`/`:737`. Exact on this branch; on `arc-chain` the
   defect was **remediated** (`9e803d8`) and the lines moved to `:599`/`:988`. The subject does not
   touch that file, so the merge takes `arc-chain`'s version silently and four natspec citations plus
   a report section become wrong, in the direction of asserting a live defect in a fixed sibling.
2. **"FOUR deliberate departures" — there are five.** The file names P-5 forty lines below the block
   holding P-1…P-4 and cross-references it three more times. The sentence that invites a reviewer to
   check the list against the code carries the one number that does not match it — and P-5 is the
   departure that **deleted a guard**. The report never notices (`grep -c "P-5"` = 0).
3. **D1's margin is credited to a mutant that never reaches it.** Report §6 offers D1's margin
   analysis as the evidence killing `R12`; under `R12` D1 dies by `panic: arithmetic underflow or
   overflow`, before any comparison. The margin is sound — my `F2` payout-side mutant exercises it and
   D1 then fails on the number — but the mechanism described is not the mechanism operating. Same
   shape as R1, one section earlier in the same document.

---

### 🟡 F-5 — The value-moving external surface is not censused. FOLLOW-UP.

`EV5`, a new external `sweepTo` that pays and clears nothing, **survives all 454 tests**. The sibling
has `test_fix_docstring_theExternalSurfaceIsCensused` for exactly this class; there is no counterpart
here. Combined with F-1's root cause, the P-4 property has no mechanical guard of any kind on this
branch: not against a clear in the wrong position, and not against a new payout path with no clear.

---

### 🟡 F-6 — Single-fork and single-harness observations presented as properties. FOLLOW-UP.

- **The residue.** 254,169,568 wei reproduces to the wei — and moves **4.648×** with opening FDV
  (54,672,626 at FDV 50,000e6). "The largest measured residue, independently reproduced at a different
  block" is one point in the launch envelope. What generalises is R3, and R3 holds at both.
- **The stipend's second reason.** "At 60,000 it was below the cost of an in-kind payout" — 71,826 in
  the report, **61,118** on my harness: a 17% spread between two measurements of the same quantity,
  sitting **1.8%** above the threshold the argument turns on. Reason 1 (the threat class does not
  exist) is what carries the deletion and it is solid; reason 2 should be labelled as a harness
  observation.
- **No mutant is scored against the fork suite.** 1,134 lines carrying §2, §4 and the real-Portal
  launch have zero mutation coverage. Not a defect; an unstated limit on what 24/25 means.

---

### What I looked for and did NOT find — the clean surfaces, and why they are clean

Listed because "no finding" is only worth reading with the construction attached.

| surface | what I built | why it is clean |
|---|---|---|
| **Overclaim / insolvency** | a stateful invariant suite (absent from the subject entirely): 4 invariants, 9-function handler, **128,000 calls** | Holds. Two positive controls fire (`CTRL-park-forgets-accountedBalance` → three invariants red; `CTRL-settle-credits-double` → `OVERCLAIM: 4931 > 2962`). Every division truncates toward the contract; dust cannot be farmed by splitting. **Stated limit:** the `heldPayout` bank is never entered in my setup, so INV2's coverage of it is unproven. |
| **Share-sync starvation** | 61-rung gas sweep hunting a stale share that inflates `totalShares` | 55 successful transfers, **zero** stale shares, zero inflation, control confirms the sync fires. Structural, not lucky: the 63/64 rule means any limit low enough to starve the sync is too low for the outer transfer to commit. |
| **In-kind reentrancy (R1)** | a conservation assertion, not an equality — `test_C1`, with a holder in the only state that could double-credit | `total out = pot − 2` (two units of truncation), tracker never insolvent, both holders demonstrably paid. The report's **corrected** sentence holds: `_settle` is what closes it. |
| **Dilution by deposit** | `test_E3` | A deposit is strictly a gift to the denominator; the depositor takes 0. No dilution vector. |
| **Payout-asset mutability** | 4 setter spellings × 3 callers, live control | 0 reachable. The stipend deletion's reason 1 is sound: the payout asset is one of exactly two addresses, both fixed at `initialize`, neither of which calls the recipient. |
| **Locker → tracker path** | 6 setter spellings on the real locker on a real fork, live control | 0 reachable. The funding gap is real and is a property of the frozen contracts, as the report says. |
| **Decimals** | literal census of all three sources + a non-overflowing scale mutant | `WETH` 0, `1e18`/`1e12` 0, `toNative18` 0, `ArgusUnits` comment-only. The single `18` is a bound. Decimals-agnostic by construction, as claimed. |
| **Frozen files** | sha256 against the merge base | All six byte-identical. The "untouched" claim is true. |

**And what I got wrong, corrected in place:** my first mutation sweep reported `NOT_APPLIED 6` — I
had run concurrent `forge test` commands against a tree the harness was mutating. The harness's
`NOT_APPLIED` discipline is what caught my error rather than letting me publish a false 18/25
(§C.1). My first overclaim control (`CTRL-accumulator-rounds-up`) was too weak to be an overclaim at
all and is reported as an instrument defect rather than a detection (§B.3). And my first fork swap
specified an amount in native 18dp against a 6dp pool — I walked into this contract's own decimals
trap, in my harness (§D.1).
## H. Provenance

### H.1 `src/` is byte-identical to the subject commit

Every `.sol` file under `contracts-ark/src/`, worktree vs `origin/feat/v4-launch-token` (`3afb40c`):

```
  ArgusDividendTracker.sol                     54b86fa5a921f8d1  MATCH
  ArgusFeeLocker.sol                           83cba59e8dd83854  MATCH
  ArgusPortal.sol                              082a57a14be983ac  MATCH
  ArgusTaxProcessor.sol                        b6081b2e66c9fecc  MATCH
  ArgusTaxToken.sol                            7ca2a748ed988d62  MATCH
  ArgusV4FeeLocker.sol                         05a09afaa942d076  MATCH
  ArgusV4LaunchConfig.sol                      a8f3e58b72b214f9  MATCH
  ArgusV4LaunchToken.sol                       ae168e3c50c77ce3  MATCH
  ArgusV4Portal.sol                            816cc636995f8fb7  MATCH
  ArgusV4RewardTracker.sol                     898c16f089ee7fd5  MATCH
  interfaces/IArgusDividendTracker.sol         2b191f7bad696da2  MATCH
  interfaces/IArgusTaxProcessor.sol            6ca210a9e05302c1  MATCH
  interfaces/IArgusTaxToken.sol                e03a25a279cc5dbe  MATCH
  interfaces/IUniswapV3.sol                    a092b85cd2826403  MATCH
  libraries/ArgusUnits.sol                     e7fdfb7024050d4f  MATCH
  libraries/TickMath.sol                       bb03fd98b61b57c6  MATCH
  types/ArgusTypes.sol                         6ecbf64b93f96310  MATCH

  files compared: 17    MISMATCHES: 0
```

`git diff --stat 3afb40c HEAD -- contracts-ark/src/` is **empty**. No `.mutbak` or `.audit-bak` file
exists anywhere in the tree.

`src/` was mutated transiently **nine times** for mutation testing (plus 25 more by the subject's own
harness, twice over). Every mutation ran through `tools/audit-v4-token/mutate.sh`, whose `trap … EXIT`
restores unconditionally and which refuses to start if a backup already exists — the subject's own
`.mutbak` discipline, borrowed. The hashes above were re-verified after every run, not only at the end.

### H.2 What this audit added

| path | what |
|---|---|
| `contracts-ark/AUDIT_V4_LAUNCH_TOKEN.md` | this report |
| `contracts-ark/test/unit/AuditV4LaunchToken.t.sol` | 18 unit tests: the P-4 defect + control, the solvency invariants, the starvation sweep, the stipend re-measurement, the in-kind conservation law, the funding surface |
| `contracts-ark/test/fork/AuditV4LaunchTokenFork.t.sol` | 8 fork tests: pin verification, live-stack controls, selector conformance, a real launch in both orientations, the residue-vs-FDV measurement, the locker probe, the settlement bypass through the production tracker |
| `contracts-ark/tools/audit-v4-token/marker-path-census.mjs` | AST path census — the instrument that finds F-1, with both controls |
| `contracts-ark/tools/audit-v4-token/ported-census.mjs` | the sibling's census, ported verbatim and repaired, showing it green on defective code |
| `contracts-ark/tools/audit-v4-token/census-6909.mjs` | the independent ERC-6909 sweep with an in-run positive control |
| `contracts-ark/tools/audit-v4-token/mutate.sh` | transient-mutation runner with an unconditional restore |

**No file the subject wrote was edited.** Nothing was fixed.

### H.3 Test counts

| suite | before this audit | after |
|---|---|---|
| unit (`--no-match-path 'test/fork/*'`) | 454 | **472**, 0 failed, 0 skipped |
| mutation harness, clean tree | — | **KILLED 24 · SURVIVED 1 (expected) · NOT_APPLIED 0 of 25** |

Fork tests were run per-contract against `ARC_RPC_URL=https://rpc.arc-scan.org` with `--threads 1`.
The full 372-test fork suite was **not** re-run end to end — re-running the subject's own fork suite
is reading its claim twice, and the endpoint rate-limits under sustained load (measured: it 429s, and
it 429'd me mid-run once, which is why the census is single-threaded at concurrency 4).

### H.4 What I could not measure, named as unmeasured

1. **Nothing is deployed.** Every Portal, locker, token and tracker in these tests is deployed fresh
   on a fork. "It launches" is a statement about one pin.
2. **Arc's node-level blocklist is not emulable.** F-1's reproduction models an unpayable holder with
   an asset that returns `false`. That exercises the branch faithfully and is **not evidence about
   the real blocklist**. F-1 does not depend on the blocklist specifically — any non-reverting payout
   failure reaches it — but the *frequency* of that condition in production is unmeasured.
3. **The quote asset is a shim on the fork.** All quote movement goes through `ArcPrecompiles`.
4. **My solvency invariant never enters the `heldPayout` bank** (§B.3), so that path's contribution to
   the overclaim invariant is unproven by me.
5. **The 6909 census counts events over the PoolManager's life.** The 12 non-zero-balance figure is a
   replay of mints and burns, not a set of `balanceOf` reads at the pin; it agrees with the recipient
   count, which is consistent but not independent confirmation.
6. **No mainnet transaction was sent.** Read-only RPC throughout.
7. **F-2's profitability is not modelled.** I measured that a late entrant takes half a
   pre-positioned deposit; I did not model swap cost against deposit size to establish the threshold
   above which it pays. That is the number a client would want before choosing a funding path.

---

## Bottom line

The code is careful and the report is unusually honest — it withdrew two of its own claims before I
got to them, corrected three errors in its commissioning brief, and its mutation table reproduces
mutant-for-mutant. Most of what I attacked held, and held for structural reasons rather than by luck.

**One finding blocks the push.** `_payOrPark` clears `strandedSince` before a send that does not
revert, and does not restore it when the send fails. It is reproducible in four ways, it needs no
attacker, it permanently strands the value it was written to rescue, and — because `reclaimStranded`
is the only post-launch exclusion path — it lets one unpayable holder dilute every other holder
forever. **It is the sixth instance of this program's signature defect, and the first that costs
money rather than accuracy.** Every instrument built to close instances four and five measures set
membership; this defect is about position and branch, so all of them are green on it, and so is the
suite with the fix applied.
