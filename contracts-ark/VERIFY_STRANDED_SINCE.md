# Verification — round two, of the `strandedSince` remediation

> 🔴 **CORRECTION 2026-09-07 - THE CEILING FIGURES BELOW ARE TOOLCHAIN-DEPENDENT.**
> `18,114,739` (the marked ceiling), `+1,359,022`, `+8.111%`, `60.38%` and the `4,541`-gas clear are
> real readings that do not reproduce on forge 1.5.1-stable, which prints **17,554,739** and **1,741**
> from identical source at the same pinned solc. The whole gap is one number multiplied out:
> `(4,541 - 1,741) x 200 = 560,000`. The *unmarked* arms in the same suite - `17,408,189` and
> `17,204,382` - reproduce **to the gas**, and the cold-EOA route (`16,606,195`, `+449,622`, `+2.783%`)
> uses no `vm.cool` and reproduces exactly, so **no conclusion of this round changes**: only the
> precision claimed for the marked ceiling does. Cause, evidence and scope in
> **`STRANDED_SINCE_GAS_CORRECTION.md`**. Figures below are left standing rather than replaced,
> because the record is worth more with its correction beside it than quietly amended.


**Branch:** `verify/stranded-since`, cut from `remediate/stranded-since` (`09c0b82`).
**Subject:** the REPAIR — did it do what it says, does the machinery now work, did it break anything.
Not the underlying fix: the audit established the code change is correct and could not be broken, and
that verdict was not re-litigated here.
**Chain touched:** none. Read-only RPC (`https://rpc.arc-scan.org`, Arc mainnet 5042) for the fork
suite only. Nothing deployed, no transaction sent, no key used.
**Toolchain:** forge 1.7.1, solc 0.8.24, cancun, optimizer 200 — the committed `foundry.toml`.
**Discipline:** every claim below was re-derived from the committed tree. No number was copied from
any of the four reports. Every "goes red" was made to go red here. **18 mutants were applied to
`src/ArgusDividendTracker.sol` on this branch through `tools/mutate/mutate.sh`, and 18 restores
verified** — after every one the file hashed back to `83c56383…bcc14b`. `git diff HEAD` over `src/`,
`test/` and `foundry.toml` is empty (§7).

## Chain of custody

| stage | branch | commit |
|---|---|---|
| the change | `fix/stranded-since` | `f7af48e` |
| the audit | `audit/stranded-since-fix` | `9bdb48c` |
| the repair | `remediate/stranded-since` | `09c0b82` |
| this pass | `verify/stranded-since` | this commit |

## Verdict in one line

**NOT CLEAR — one defect, and it is a comment.** Everything measurable in the repair reproduces
exactly: every gas figure, every cliff, the storage layout, the suite counts, all fifteen mutant
kills, and the audit's own instrument is intact and still fires. **But the residual sentence the
remediation wrote into shipped `src/` is a false completeness claim, and I refuted it by construction
in twenty seconds** — see V-1. It is the same class as F-1 itself, one round later, in the sentence
written to close F-1. Full verdict and the exact remedy in §9.

---

## 1. The two things the remediation did not put in its summary

### 1a. `contracts-ark/foundry.toml` — what moved, and whether it moved any number

**What moved.** One line, and it is not a build setting:

```diff
-fs_permissions = [{ access = "read", path = "./out" }]
+fs_permissions = [{ access = "read", path = "./out" }, { access = "read", path = "./src" }]
```

**Why.** `test/unit/ArgusStrandedSinceFix.t.sol:860` calls
`vm.split(vm.readFile("src/ArgusDividendTracker.sol"), "\n")` — the F-1 value-site scan. That is the
only reader of `src/` under `test/`; every other `vm.readFile` in the tree reads `out/`. Established
from the code, not from the report.

**Whether any gas figure was measured under a different build setting. No — and this is measured, not
argued.** Two things were checked:

1. **Every compilation-affecting setting is identical across the whole chain.** `solc = 0.8.24`,
   `optimizer = true`, `optimizer_runs = 200`, `evm_version = "cancun"`, `ffi = false`,
   `fuzz.runs = 512` are byte-identical at `f4fa945`, `f7af48e`, `9bdb48c` and `09c0b82`.
   `fs_permissions` is the *only* difference anywhere in the file across all four.
2. **`fs_permissions` is a cheatcode filesystem ACL and does not enter the solc input — proven by
   building both ways.** A `forge build --force` (clean, not cached) under each setting:

   | setting | creation-bytecode sha256 | runtime-bytecode sha256 |
   |---|---|---|
   | committed (`./out` + `./src`) | `961d0bd1…6be2d4a` | `7586753e…1cd2190` |
   | pre-remediation (`./out` only) | `961d0bd1…6be2d4a` | `7586753e…1cd2190` |

   Byte-identical. **The F-4 comparison is apples-to-apples: no figure in any of the four documents
   was taken under a different build setting.** The change was undisclosed in the summary but it is
   inert with respect to every number, and it is disclosed in §12's file table and in §2.2.

**Headline ceiling, re-measured here under the committed `foundry.toml`:**

```
[PASS] test_ceiling_c_stipendEatersMarked
  (c) 200 stipend-eating contracts, MARKED  <-- CEILING: 18114739
    per holder: 90573
    share of a 30M block, x1000: 60382
```

~~**18,114,739 gas, 90,573 per holder, 60.382% of a 30M Arc block.**~~ **17,554,739 to 18,114,739 gas, 87,773 to 90,573 per holder, 58.52% to 60.382%.** Reproduced the report to the gas on the binary that took it; forge 1.5.1-stable prints the lower column.
So do (a) 17,408,189 and (b) 17,204,382, which reproduce on forge 1.5.1-stable as well; (d) 86,892 / 82,351 / **4,541** does not, printing 75,692 / 73,951 / **1,741** there.

### 1b. `test/unit/AuditStrandedSinceAdversarial.t.sol` — the audit's own instrument

**There is genuinely no git baseline, and I confirmed that rather than accepting it.** `git log --all
-- '*AuditStrandedSinceAdversarial*'` returns exactly one commit (`09c0b82`); it is absent from
`git ls-tree -r audit/stranded-since-fix`; there are no stashes; and I scanned every dangling blob in
the object store for its content and for the strings `test_auditA3` / `test_auditC5` — no hit. So the
"exactly one disclosed change" claim cannot be diffed, and had to be reconstructed. **Four independent
routes were used, and all four agree.**

**Route 1 — the audit report's own description, test by test.**

| audit report says | committed file |
|---|---|
| §G: "15 tests, written from the source, sharing no fixture, helper or assertion with the fix's own suite" | **15** `function test` (`grep -c`) |
| §G: "With it present the unit suite is 434 green (419 + 15)" | reproduced: see route 3 |
| §A.3: `test_auditA3_noGasLevelPersistsASendWithoutItsClear` "walks the gas… by sweep" — the remediation calls it "the 141-level sweep" | loop `g = 20_000; g <= 300_000; g += 2_000` → **141 levels** exactly |
| §A.2 re-enters "both" unguarded entrypoints from a payout callback | `UnguardedReenterer.receive()` calls `deposit()` and `syncPool()`; test asserts `depositOk()`, the clear still ran, and the accumulator moved |
| §B.1 "gives a `Deaf` … the attacker only ever clears its own (absent) marker" | `assertEq(strandedSince(d), stamped, "victim marker untouched")` |
| §B.2 "sends the victim's entire owed balance to an attacker-controlled sink" | `assertEq(attackerSink.balance, owed)` + `assertEq(strandedSince(v), 0)` |
| §B.3 "I tried to break the inertness claim and could not" | five assertions + `vm.expectRevert(NothingToClaim)` |
| §C.3 "confirms a 201-entry array reverts `BatchTooLarge`" | `vm.expectRevert(BatchTooLarge.selector)` + `assertEq(MAX_BATCH(), 200)` |
| §C.4 "→ **59,482 gas**" with 301 holders | printed **59,482**, `assertLt(used, 200_000)` |
| §C.2c "(i) 36,370 / (ii) 60,488 / (ii) 55,938 / clear 4,550" | printed **36,370 / 60,488 / 55,938 / 4,550** |
| §C.1 table: unmarked burners 17,204,382; ceiling 18,114,739 | printed **17,204,382** and **18,114,739** |
| §D.1 the natspec's "could not be reached by ANY route" counter-example | `withdrawDividendsFor` reaches a marked holder; `assertGt(balance, before)` |

**Every gas figure the audit quoted from this file reproduces to the gas from the committed copy.**
Fixtures and measurement bodies cannot have been altered and still do that.

**Route 2 — the disclosed change is real, and it is a strengthening. I made it go red.** `test_auditC5`
and `test_auditC6` now open

```solidity
if (tracker.MAX_BATCH() <= 200) {
    assertEq(tracker.MAX_BATCH(), 200, "MAX_BATCH moved; this measurement is no longer inert");
    return;
}
```

Mutant **V-M3** (`MAX_BATCH 200 → 150`), full unit suite:

```
[FAIL: MAX_BATCH moved; this measurement is no longer inert: 150 != 200]  test_auditC5_measureTheBlockFitCliff
[FAIL: MAX_BATCH moved; this measurement is no longer inert: 150 != 200]  test_auditC6_measureTheBlockFitCliffWorstCase
[FAIL: the ceiling: 150 != 200]                                          test_auditC3_theBatchIsBoundedAt200
+ three C-suite premise failures.  9 passed, 6 failed.
```

Before the change both returned silently and could not fail. **The audited party edited the auditor's
instrument to make two tests capable of failing, not to make them pass.**

**Route 3 — the committed copy still passes on the source it was written against.** Dropped into a
clean `f7af48e` worktree:

```
f7af48e as committed          : 419 tests passed, 0 failed  (20 suites)
f7af48e + the audit instrument: 434 tests passed, 0 failed  (21 suites)
```

**419 and 434 reproduce exactly.** A file tampered with to fit the *remediated* source would not run
green against `f7af48e`.

**Route 4 — it still fires on real defects.** Three mutants applied to `src/`:

| mutant | audit tests that went red |
|---|---|
| **V-M1** delete `_withdrawFor`'s clear | `auditA1` *(batch cleared the marker: 1 != 0)*, **`auditA3`** *(a send persisted without its clear (or vice versa): true != false)*, `auditC1` *(premise: every marker cleared)*, `auditC2b` *(all cleared)* — 4 of 15 |
| **V-M2** delete `claimTo`'s clear | `auditB2` *(and cleared the victim's marker: 1 != 0)* — 1 of 15 |
| **V-M3** `MAX_BATCH` 150 | 6 of 15, above |

**Finding for 1b: no assertion in the audit's instrument was weakened, deleted, or made unable to
fail.** The change is exactly what was disclosed, and it is in the strengthening direction. The one
literal inaccuracy is that the file also gained a 12-line disclosure header — which is what disclosure
requires, and the report says "disclosed in its own header". Not a finding.

*Bound on this, stated: routes 1–4 cannot detect the deletion of an assertion from a test whose gas
output is unchanged and which no mutant I ran reaches — `test_auditC2c` in particular carries no
assertions at all in the committed copy. Its four printed figures reproduce exactly, so its fixture is
untouched; whether the audit's copy also asserted on them is unknowable without a baseline. That is a
property of the audit having left evidence untracked, not of the remediation.*

---

## 2. Every "red, then green" re-derived

All runs use the committed harness `tools/mutate/mutate.sh` against the committed tree.

### 2.1 F-1 — the two enumerating tests

**Mutant 1, the auditor's eighth path** (`tools/mutate/mutants/eighth_path.py`, the committed mutant):

```
=== mutant applied: 83c56383…bcc14b -> 210722e6…7a80d8 ===
Ran 23 test suites: 453 tests passed, 2 failed (455 total)
[FAIL: `claimAll` makes an outbound VALUE CALL and never calls _clearStranded]
                                     test_fix_docstring_everyValueBearingCallSiteAlsoClears
[FAIL: an EXTERNAL FUNCTION WAS ADDED and is not classified: claimAll(address) - add it to
       _pinnedSurface() and say whether it can end the stranded condition]
                                     test_fix_docstring_theExternalSurfaceIsCensused
=== restored, sha256 verified: 83c56383…bcc14b ===
```

**Both red.** Restored: 455 passed, 0 failed.

**Mutant 2, the hidden internal payout** (`tools/mutate/mutants/hidden_internal_payout.py`):

```
[PASS]                                  test_fix_docstring_theExternalSurfaceIsCensused
[FAIL: `_sweepTo` makes an outbound VALUE CALL and never calls _clearStranded]
                                        test_fix_docstring_everyValueBearingCallSiteAlsoClears
[PASS]                                  test_fix_docstring_everyPathThatEndsTheConditionClearsTheMarker
```

**The split the remediation claims is real: census green, scan red.** They are not one test twice.

The census's own numbers were re-derived independently: `methodIdentifiers` on the compiled artifact
has **37** keys at `09c0b82` and at `f7af48e`, and **34** at `f4fa945` — the three added are exactly
`CLEAR_PAID_OWN_ADDRESS()`, `CLEAR_CALLER_COULD_CALL()`, `CLEAR_REDISTRIBUTED()`, with none removed
and no existing selector changed.

### 2.2 F-1 adversarially — the third shape, and it is invisible to both

**Constructed, run, and it survives.** `V-F1-3`: an internal helper reached from the existing
`syncPool()`, whose outbound value call is written as

```solidity
assembly ("memory-safe") {
    if iszero(call(gas(), user, amountNative18, 0, 0, 0, 0)) {revert(0, 0)}
}
```

Value leaves, the marker is never cleared — the defect fully restored. Result:

```
=== mutant applied: 83c56383…bcc14b -> d202c07d…443b7 ===
Ran 23 test suites in 7.69s: 455 tests passed, 0 failed, 0 skipped (455 total tests)
=== restored, sha256 verified: 83c56383…bcc14b ===
```

**455 of 455 green**, including all three F-1 tests individually confirmed `[PASS]`.

**Answering the question as asked: the scan's assembly handling is complete only for the assembly
shape already in the file.** It matches the literal substring `:= call(`. Both existing assembly value
sites (`reclaimStranded:913`, `_withdrawFor:1075`) are written `ok := call(gas(), …)`, so they match.
An assembly value call whose result is consumed by `iszero`, `pop`, or a comparison rather than bound
to a variable is an ordinary Solidity idiom and matches neither pattern. The four alternative forms
the scan *does* close (`.transfer(`, `.send(`, `delegatecall`, `selfdestruct`) do not cover it.

This is **finding V-1** (§8) — not because the residual exists, but because of what the shipped
documents say about it.

### 2.3 F-2 — the reason-code and emit mutants, each red for the right reason

| mutant | result here | report |
|---|---|---|
| `claimTo` emits `CLEAR_PAID_OWN_ADDRESS` | 454 passed, 1 failed — `[FAIL: ClaimedTo != expected StrandedCleared] test_f2_claimToEmitsCallerCouldCall` | same failure, same name |
| the fold emits `CLEAR_CALLER_COULD_CALL` | 454 passed, 1 failed — `[FAIL: StrandedRedistributed != expected StrandedCleared] test_f2_theFoldEmitsRedistributed` | same |
| `CLEAR_REDISTRIBUTED` renumbered 3 → 2 | 453 passed, 2 failed — `[FAIL: reason 3 moved: 2 != 3] test_f2_theThreeReasonCodesArePinnedAndDistinct` + the fold test | same two |
| **delete `emit StrandedCleared(user, reason);`** | 449 passed, **6 failed** | same six |

**The emit-deletion mutant, in full, because this is the one the claim is about:**

```
[FAIL: clearing a live marker was free - is the clear reached?: 34981 <= 35638]  test_measure_theClearItselfOnAMarkedHolder
[FAIL: Claimed != expected StrandedCleared]              test_f2_claimEmitsPaidOwnAddress
[FAIL: ClaimedTo != expected StrandedCleared]            test_f2_claimToEmitsCallerCouldCall
[FAIL: Claimed != expected StrandedCleared]              test_f2_everyWithdrawEntrypointEmitsPaidOwnAddress
[FAIL: StrandedRedistributed != expected StrandedCleared] test_f2_theFoldEmitsRedistributed
[FAIL: Claimed != expected StrandedCleared]              test_f2_theReclaimPayoutBranchEmitsPaidOwnAddress
```

**Confirmed: the gas probe now asserts before it subtracts.** It fails by its own name and message
(`clearing a live marker was free - is the clear reached?: 34981 <= 35638`), not by
`panic: arithmetic underflow`. The diff at `ArgusBatchGasProbe.t.sol:142-153` is the two lines
swapped — `assertGt` moved above the `used - usedControl` emit — plus a corrected assertion message.
**No assertion was removed, weakened or made unreachable.**

### 2.4 F-5 — the five siblings, and a sixth

**All five re-derived dead, with the report's exact messages:**

| mutant | result |
|---|---|
| A-M3 `claim` also clears `msg.sender` | `[FAIL: claim cleared the CALLER's marker: 0 != 1]` `test_f5_claimClearsOnlyTheHolderNotTheCaller` |
| A-M4 `_withdrawFor` also clears `msg.sender` | `[FAIL: the batch cleared the CALLER's marker: 0 != 1]` `test_f5_theBatchClearsOnlyTheHolderNotTheCaller` |
| A-M5 drop `nonReentrant` from `claimTo` | `[FAIL: claimTo's re-entry was refused by something other than the reentrancy guard: 0x969bf728… != 0x3ee5aeb5…]` |
| A-M8 drop `nonReentrant` from `reclaimStranded` | the identical selector pair, `test_f5_reclaimStrandedIsRejected…` |
| A-M2 swap the reason codes | §2.3 above |

Each killed exactly one test, by name, out of 455. The selectors are `NothingToClaim` (`0x969bf728`)
vs `ReentrancyGuardReentrantCall` (`0x3ee5aeb5`) — the new tests discriminate on *which error*, which
is the point.

**A sixth, in each class:**

| new mutant | class | result |
|---|---|---|
| **V-6b** drop `nonReentrant` from `withdrawDividendsFor` | M5's | **KILLED** — 453 passed, 2 failed: `[FAIL: a re-entrant payout path was accepted: 5 != 6] test_reentrancy_everyPayoutPathIsRejectedFromInsideTheCallback` and `test_Withdraw_ReentrantRecipientIsPaidExactlyOnce` |
| **V-6a** the FOLD branch also clears `msg.sender`'s marker | M2's cross-address | **SURVIVES — 455 passed, 0 failed** |

**V-6a is finding V-2 (§8).** The M2 cross-address class is closed at `claim` and `_withdrawFor` and
open at the fold. Under that mutant a marked holder resets its own 30-day fold clock indefinitely by
calling `reclaimStranded` on any *other* stranded holder, and nothing in 455 tests notices.

---

## 3. The two places the remediation corrected its own auditor

### 3a. F-7 — the five (six) flipped controls, read against `measure/stranded-since`

`measure/stranded-since` **is** `f4fa945`. Adjudicated from
`git diff f4fa945 f7af48e -- test/unit/ArgusStrandedSinceStale.t.sol`, reading the bodies.

| # | test | driving steps | verdict |
|---|---|---|---|
| 1 | `queryA_…claimClearsTheMarkerItUsedToLeaveLive` | none added, none removed — one `assertEq` flipped, one `assertTrue` premise added | expectations only |
| 2 | `queryA_…claimToClearsTheMarkerItUsedToLeaveLive` | none — same shape | expectations only |
| 3 | `queryA_…aHolderTheBatchNeverPaidStillKeepsItsMarker` | body untouched — renamed only | unchanged |
| 4 | `queryB_…theWindowRestartsAtTheClaim` | **THREE ADDED**: `v.setDown(true)`, `_deposit(200 ether)`, `tracker.reclaimStranded(address(v))` | gained three |
| 5 | `queryC_…aPaidHolderIsNotFoldedByOneLaterFailure` | **ONE REMOVED**: the trailing `_share(address(v), 100e18)`. Two `assertEq`s added; **no driving step added** | lost one, gained none |
| 6 | `theMarkerNoLongerSurvivesRedistribution` | body untouched apart from one flipped `assertTrue`→`assertEq` | expectations only |

**The remediation is correct and the audit's summary sentence is not.** Audit F-7: *"which both gained
new driving steps"* — false of `queryC`, which gained none and lost one. The audit's own §D.1 table
row 5 records it correctly (*"the trailing `_share(v,100e18); assertEq(…)` pair removed, a fresh-window
assertion added"* — an assertion is not a driving step). So the error is in the audit's summary only,
exactly as the remediation says.

One thing neither document resolves, and it changes nothing: **the audit is internally inconsistent
about the count.** Its §D.1 heading says *"The five flipped controls"*, its table has **six** rows, and
its prose says *"four of the six"*. The remediation says six throughout, which is what the diff shows.
And `queryC`'s removed `_share(v, 100e18)` really is a driving step — it calls
`token.pushShare(tracker, …)`, i.e. it moves tracker state, unlike the assertions that replaced it.

**No orphaned coverage, re-checked.** `grep -rn 'exclusion was not permanent' test/` → no hits;
`test_theMarkerNoLongerSurvivesRedistribution` in the same file pushes a fresh share after a fold and
asserts `withdrawableDividendOf == 0`.

### 3b. F-4 — the cliff, re-derived independently, with margins

Swept here under the committed `foundry.toml`, using `ArgusBatchGasCeiling.t.sol` (e)/(f) with
`MAX_BATCH` raised to 5,000 by a transient mutant, restore-verified. The pre-fix column is a clean
`f4fa945` tree extracted by `git archive` (`src` sha256 `54b86fa5…d82323`), with the committed
`foundry.toml` copied in so both columns share every build setting.

| recipient shape | pre-fix, largest fitting 30M | first that does not (pre-fix) | post-fix, largest fitting | first that does not (post-fix) | move |
|---|---|---|---|---|---|
| cold EOAs (typical) | **350** | 355, at **30,069,858** | **345** | 350, at **30,433,334** | −5, −1.43% |
| stipend-burning contracts, marked (worst) | **355** | 360, at **30,144,433** | **330** | 335, at **30,321,524** | −25, −7.04% |

**The remediation is right and the audit's figure is a bound, not a measurement.** The audit reported
the pre-fix worst case as *"≥345, no overflow found up to 345"* because its own `test_auditC6` sweeps
`n = 315; n <= 345`, terminating at exactly its own upper limit — it could not have found 355. The
remediation swept to 600 and found **355**, which I reproduce. The correction is sound: the fix moved
that cliff by **25**, not "by at least 15".

**The margins, which matter more than the figures.**

| verdict | margin at the step that decides it |
|---|---|
| pre-fix typical = 350 | the deciding step, n=355, exceeds 30M by **69,858 gas — 0.23%** |
| pre-fix worst = 355 | n=360 exceeds by **144,433 gas — 0.48%** |
| post-fix worst = 330 | n=335 exceeds by **321,524 gas — 1.07%** |
| post-fix typical = 345 | n=350 exceeds by **433,334 gas — 1.44%** |

**Read that as: the two pre-fix figures are thin.** A 0.23% and a 0.48% margin, on a 5-holder sweep
step, against a `gasleft()` delta that does not model refunds and moves with a solc patch release.
`350` and `355` are each one fixture detail away from being `355` and `360`. The post-fix figures are
2–6× more robust. **The direction and the size of the move (−25 worst case) survive that; the
individual pre-fix integers should be quoted with the margin attached, not alone.** By contrast the
gas *totals* are hard: +449,622 reproduces to the gas across three recipient shapes and two trees.

**What `MAX_BATCH = 200` makes of all of it — the sentence a reader should quote:**

> **None of this is reachable on the shipped contract.** `distributeDividend` reverts `BatchTooLarge`
> above 200 entries — a hard revert, asserted in `test_auditC3_theBatchIsBoundedAt200` and
> `test_ceiling_e_theBlockFitCliff` — so the smallest cliff measured anywhere, 330, sits **1.65×**
> above the largest batch that can ever be submitted. **Every cliff figure in these four documents is
> a property of a transiently mutated `MAX_BATCH`, not of the deployed contract**, and the two tests
> that produce them assert their own inertness on the shipped source rather than skipping.

---

## 4. Blast radius

### 4.1 `src/` is comment-only

`git diff -U0 f7af48e 09c0b82 -- contracts-ark/src/`, with `///`, `//`, `*` and blank lines filtered
out, run rather than assumed:

```
[END OF FILTERED DIFF]
non-comment, non-blank changed lines: 0
raw numstat: 70 insertions, 21 deletions, 1 file
```

**Empty.** And the runtime executable body is byte-identical, from clean `--force` builds of both:

```
remediated runtime bytes: 7616   f7af48e runtime bytes: 7616
first differing byte offset: 7573    differing bytes: 32
CBOR trailer len: 53   =>  code body 7563
EXECUTABLE BODIES IDENTICAL: True  (7563 vs 7563)
```

The 32 differing bytes are the IPFS/CBOR metadata hash, which must change when the source text does.
Runtime size across the chain: `f4fa945` **7,392** → `f7af48e` **7,616** → `09c0b82` **7,616**;
EIP-170 headroom **16,960** — the fix report's added bullet reproduces.

### 4.2 Storage layout — re-derived against clean builds of both ancestors

`forge inspect ArgusDividendTracker storageLayout` on three clean trees, compared on
`(slot, offset, type, label)` for every entry **and** the full `types` dictionary:

```
REMEDIATED (09c0b82)             entries= 17  slots_used= 14  sha256=4e1f5340bc334693…
fix/stranded-since f7af48e       entries= 17  slots_used= 14  sha256=4e1f5340bc334693…
pre-fix f4fa945                  entries= 17  slots_used= 14  sha256=4e1f5340bc334693…

remediated == f7af48e : True
remediated == f4fa945 : True
strandedSince slot: 10  type: t_mapping(t_address,t_uint64)
```

*(My normalisation hash differs from the report's `bfc56c07…` because I serialise differently; the
claim under test is equality across the three trees, and it holds. 17 entries, 14 slots — the
"17 slots" mislabel is correctly corrected in the fix report.)*

### 4.3 The three pre-existing test files it modified

`git diff --numstat f7af48e 09c0b82 -- contracts-ark/test/`:

| file | +/− | what changed | assertion removed, weakened, or made unreachable? |
|---|---|---|---|
| `ArgusStrandedSinceFix.t.sol` | **194 / 0** | two enumeration tests appended | **none — zero deletions** |
| `ArgusBatchGasProbe.t.sol` | 10 / 2 | `assertGt` moved *above* the subtraction; one assertion **message** corrected (`"premise: the control has a marker"` → `"…must NOT have a marker"`) | **none.** The assertion moved earlier, so it is *more* reachable. The `assertEq(…, 0)` is unchanged; only its string moved |
| `ArgusStrandedSinceStale.t.sol` | 11 / 2 | `queryC`'s in-file "byte-for-byte" comment corrected | **none — comment-only**, verified line by line |

**Across the entire test diff, exactly one line containing `assert`/`vm.expect`/`require` was deleted,
and it was re-added on the next line with a corrected message.** Checked mechanically:

```
$ git diff f7af48e 09c0b82 -- contracts-ark/test/ | grep '^-' | grep -E 'assert|vm\.expect|require'
-        assertEq(tracker.strandedSince(address(c)), 0, "premise: the control has a marker");
```

**Same standard as 1b, and it passes cleanly: nothing lost.**

### 4.4 Suite counts

| gate | claimed | measured here |
|---|---|---|
| `forge test --no-match-path 'test/fork/*'` | 455 / 23 suites, 0 failed | **455 passed, 0 failed, 0 skipped, 23 suites** |
| `ARC_RPC_URL=… forge test --match-path 'test/fork/*' --threads 1` | 266 / 48 suites, 0 failed | **266 passed, 0 failed, 0 skipped, 48 suites** (33.25s against live Arc 5042) |
| baseline `f7af48e` as committed | 419 / 20 | **419 passed, 20 suites** |
| `f7af48e` + the audit's instrument | 434 / 21 | **434 passed, 21 suites** |

**The 21 added tests are exactly the ones the report names:** 2 in `ArgusStrandedSinceFix.t.sol`
(`test_fix_docstring_theExternalSurfaceIsCensused`, `test_fix_docstring_everyValueBearingCallSiteAlsoClears`),
12 in `ArgusStrandedSinceRemediation.t.sol` (7 × `test_f2_*`, 4 × `test_f5_*`, 1 × `test_f6_*`), 7 in
`ArgusBatchGasCeiling.t.sol`. Plus the audit's 15, committed: 419 + 21 + 15 = **455**.

*(`tools/v4-portal/` — inspected as claimed: one file, `__pycache__/verify-envelope.cpython-314.pyc`,
no source. Correctly left untracked.)*

---

## 5. The documents

### 5.1 Numbers, re-derived

| claim | where | measured here |
|---|---|---|
| cold EOAs 16,156,573 → 16,606,195, +449,622, +2.783% | FIX §5, MEASUREMENT A1, src natspec | ✓ (post-fix probe 16,606,195; pre-fix column below) |
| cold EOAs re-cooled 16,958,567 → 17,408,189 | REMEDIATION §7.2 | ✓ both, exactly |
| stipend burners 16,754,760 → 17,204,382 | " | ✓ both, exactly |
| **ceiling 16,755,717 → 18,114,739, +1,359,022, +8.111%, 60.38%** | " | ✓ both, exactly |
| clear on a clean cold slot: 86,892 / 82,351 / **4,541** | " | ✓ all three |
| cross-check (18,114,739 − 17,204,382)/200 = 4,552 | " | ✓ arithmetic holds; 11 gas from 4,541 |
| cliff 350→345 typical, 355→330 worst | §7.3, A2, FIX §5 | ✓ all four, plus the two overflow gas figures — margins in §3b |
| pre-fix column "measured by running the same file" | §7 | figures ✓, provenance sentence ✗ — **V-9** |
| 90,573 per holder vs `MAX_BATCH`'s "~85k" | §7.3 | ✓ 90,573 |
| storage 17 entries / 14 slots, identical ×3 | §13 | ✓ |
| runtime 7,392 → 7,616, headroom 16,960 | FIX §6 | ✓ |
| ABI 34 → 37, three added, none removed | FIX §6 | ✓ |
| pre-fix red count: 12 failed / 8 passed | FIX §3.1, AUDIT §D.2 | ✓ exactly, test-for-test |
| **honest red count 11** | F-8 | ✓ re-derived: deleting the two premise lines, `claimToDoesNotTouchTheDestinationsMarker` **PASSES**, `theClearMeansCouldCall_notCouldReceive` **FAILS** *(the marker did not restart)* |
| `AUDIT_STRANDED_SINCE_FIX.md` brought over verbatim, `ea1ab5de…67da75` | §12 | ✓ identical blob to `audit/stranded-since-fix`; `git diff` empty |
| F-9 instrument reproduces the hand table | §10.1 | ✓ `heldSince` **2 SET / 2 CLEAR**; `_excluded` **6 SET / 0 CLEAR**; `f4fa945` `[(724,'CLEAR'),(737,'SET')]` — **but see V-4** |

**Every number checked is right.** Three are attributed to the wrong route or the wrong tree — V-3,
V-4, V-5 in §8.

### 5.2 F-3 — gone from the shipped source

`grep -n 'easured\|MEASURED' src/ArgusDividendTracker.sol` returns 12 lines. The former F-3 sites
(the `strandedSince` natspec at `:302-317`, and `_withdrawFor`'s clear at `:1119-1122`) now carry
measured figures with their instruments named (`{ArgusBatchGasProbeTest}`, `{ArgusBatchGasCeilingTest}`).
The 420,000 / +2.60% estimate survives in exactly one place — inside the correction paragraph, at
`:305`, labelled `ARITHMETIC ESTIMATE` and identified as the thing that was wrong.

**F-3 is gone.** One pre-existing `Measured` remains at `:42` (`MAX_BATCH`, "~85k gas per holder…
a full 200 costs ~17M"; measured 90,573 and 18.11M) — deliberately out of scope, disclosed in three
places. Logged as V-7.

### 5.3 F-10 — logged, and where

Recorded in `STRANDED_SINCE_FIX.md` §9 under **"Open, and none of it is in scope here"**, with the
demonstrating test named (`test_auditB2_aDrivableHolderIsDrainableByAnyone`, committed and green), the
mechanism, the fact that it predates the change, and an instruction to whoever ports to v4. It also
appears in the audit report and the remediation report. **That is a place a future reader will find
it — for the reader of this change.** But see V-8: it is *not* in `ARC_V4_NOTES.md`, which is the file
the remediation itself names as the porter's entry point, and which is now stale in the other
direction.

### 5.4 Does any headline still outrun its own body?

**Yes, once, and it is the finding of this pass — V-1.** Everywhere else the corrected documents put
the condition in the sentence a reader will quote: the cliff paragraph carries `MAX_BATCH = 200` and
the margin in the clause after the number rather than in a later paragraph; the F-4 correction says
"39.6% of a block, not 44.6%" in the same sentence as the old figure; the F-1 natspec says in its own
first clause that the behavioural test "has **no mechanism** by which an eighth path could enter its
field of view", which is the hard part admitted up front; the F-8 correction leads with "the honest
red count is 11";
`STRANDED_SINCE_MEASUREMENT.md`'s addendum pointers sit at the passage they supersede, not at the end.
The remediation's §15 "What is NOT measured, named as such" is the most honest section in any of the
four documents.

**The exception is the last two sentences of that same F-1 natspec paragraph**, which turn an honest
admission into an exhaustive-sounding residual — the one place it matters most, and it is in `src/`.

---

## 6. What I constructed, and why the rest is clean rather than unexamined

Eighteen mutants were applied to `src/ArgusDividendTracker.sol`, restore-verified: the two committed
F-1 mutants; a third eighth-path shape I built to defeat both instruments; the emit deletion; three
reason-code mutants; five F-5 siblings; two new sixth siblings; `_withdrawFor`'s and `claimTo`'s
clears deleted; `MAX_BATCH` → 150 and → 5,000. **Nothing else was applied to this repository's
working tree.** One further `MAX_BATCH` → 5,000 mutant, and two test-file edits, were applied in a
throwaway `f4fa945` tree extracted by `git archive`: the post-fix premise line removed from
`test_ceiling_c` so the pre-fix ceiling could be measured at all (the measurement sits above it and is
unaffected), and the two `"premise: the caller's marker was not cleared"` lines removed for the F-8
re-derivation. **Both of those are edits the remediation must also have made and did not say so —
`STRANDED_SINCE_REMEDIATION.md` §7 describes the pre-fix column as "running the same file in a clean
`f4fa945` git worktree", and the same file does not run: `test_ceiling_c` and `test_ceiling_d` fail
their post-fix premises there (`5 passed, 2 failed`). The numbers are right; the provenance sentence
is not.** Logged as **V-9**.

**What would have caught a defect had one existed.** A weakened assertion in the audit's instrument
would have shown as a gas figure that no longer reproduces (12 checked, all exact), as a mutant that
should fire and does not (three run, all fired), or as a suite that no longer runs green on `f7af48e`
(it does, at 434). A production change smuggled in as a comment would have shown in the filtered diff
(0 lines) or in the runtime body (byte-identical at 7,563). A layout break would have shown against
either ancestor (identical). A test that lost coverage would have shown in `--numstat` (194/0, 10/2,
11/2) or in the mechanical grep for deleted assertions (one line, re-added with a fixed message). A
wrong headline number would have shown in the pre-fix worktree (every figure reproduced to the gas).

**The two things I could not check, named rather than papered over.** (i) There is no baseline for
`AuditStrandedSinceAdversarial.t.sol`, so an assertion deleted from a test whose printed output is
unchanged and which no mutant I ran reaches is undetectable — `test_auditC2c` is the one such test.
Four independent routes agree it is intact; none of them is a diff. (ii) The audit's five §F negatives
were not re-run here either, as the remediation itself says at §15.

---

## 7. `src/` integrity

Working tree vs `HEAD`, after 18 mutations and 18 restores:

```
$ git diff --stat HEAD -- contracts-ark/src contracts-ark/test contracts-ark/foundry.toml
(empty)
```

SHA-256 of every file under `src/`, and its comparison against `fix/stranded-since`:

```
83c563839e45359796177711793f22815b151e7d60e2ff63cb1b240045bcc14b  src/ArgusDividendTracker.sol   DIFFERS (comments only; executable body identical)
83cba59e8dd838542458979e3429f9a23f19cac9a3bcef8f59dc1c72fb725448  src/ArgusFeeLocker.sol                      MATCH
082a57a14be983ac61e70fb6eca503fbd518ef311d7e414005b0e349dc1963e4  src/ArgusPortal.sol                         MATCH
b6081b2e66c9fecc2712a0d7714fa25bce572d8a8ec5b25df0fa20ca91bd7821  src/ArgusTaxProcessor.sol                   MATCH
7ca2a748ed988d62715433662f1f826ce3b1e962009867ad53bbed381067d7b7  src/ArgusTaxToken.sol                       MATCH
05a09afaa942d07653b1250af97dcaf3e1c04c3ade64fb348124d346b623b7ba  src/ArgusV4FeeLocker.sol                    MATCH
2b191f7bad696da2c9133bc3ea0909a1cacf689d6f97b443da34029032ac74a6  src/interfaces/IArgusDividendTracker.sol    MATCH
6ca210a9e05302c1fb2470b39290ad3b05e6b870d487f48c1c4e57c72d665cd3  src/interfaces/IArgusTaxProcessor.sol       MATCH
e03a25a279cc5dbedcb395365027be936282f135564416e393719de5e99a1929  src/interfaces/IArgusTaxToken.sol           MATCH
a092b85cd2826403c1f53be85d5a796310df8ea65370ac81bad194aa4c78a32c  src/interfaces/IUniswapV3.sol               MATCH
e7fdfb7024050d4f6d96a9becbb6bfd622ee4253d0baaa447f38344064e98b78  src/libraries/ArgusUnits.sol                MATCH
bb03fd98b61b57c65613980e421e542d911272e07710ef8d79ab471e2821a421  src/libraries/TickMath.sol                  MATCH
6ecbf64b93f96310b646588a8408a792c9098ddccd2a76570becc4fb42ca3518  src/types/ArgusTypes.sol                    MATCH
```

`83c56383…bcc14b` is the value the remediation records for its own tree, and the value every one of
the 18 restores returned. **`src/` is untouched by this pass.**

---

## 8. Findings

### V-1 — MEDIUM-LOW, and it is the one that matters. The residual stated in shipped `src/` is a false completeness claim

`src/ArgusDividendTracker.sol:270-274`:

> *An eighth payout path added without a clear fails the second and the third; both were shown red
> against exactly that construction before they were believed. **WHAT NONE OF THEM CATCHES, stated
> rather than papered over: a SECOND value call added inside a function that already clears.***

**Both sentences are false.** §2.2 constructs an eighth payout path — a fresh internal helper, not a
second call in a clearing function — that fails neither the census nor the scan nor the behavioural
test, and takes **455 of 455 green with the marker defect fully restored**. "WHAT NONE OF THEM
CATCHES" reads as an exhaustive residual containing exactly one item; there are at least two.

Two more places carry it, one of them worse:

- `test/unit/ArgusStrandedSinceFix.t.sol:854-858` — *"a value transfer written in a form that is
  neither `.call{value:` nor an assembly `call(...)`. **The second is closed below by asserting the
  alternatives are absent from the file entirely**"*. It is not closed. The four alternatives asserted
  absent are `.transfer(`, `.send(`, `delegatecall`, `selfdestruct`. My mutant *is* "an assembly
  `call(...)`" by that sentence's own words, and it passes.
- `STRANDED_SINCE_FIX.md` §8 — *"What none of the three catches… a SECOND value call… That is the
  residual, and it is written into the natspec."*

`STRANDED_SINCE_REMEDIATION.md` §15 is the **only** place the true bound appears — *"The value-site
scan is lexical… A value transfer written in a fifth form would evade it"* — and even there it closes
with *"Both are stated in the test and in the natspec"*, which is not so: the natspec states one.

**Why this is not polish.** The remediation's own stated reason for taking option (a) over option (b)
was that *"a sentence saying 'this test does not enumerate; be careful' is the same instrument that
failed three times already in this program."* The replacement is a completeness claim that a
twenty-second construction refutes, and the audience it was written for is a v4 porter working from
these comments — in a file whose own four value sites are already **two high-level and two assembly**.
The fix report calls the previous version of this sentence "THE FOURTH INSTANCE, INSIDE THE COMMIT
WRITTEN TO PREVENT ONE." This is the fifth.

**Nothing is exploitable, nothing is deployed, and no test logic is wrong.** The instruments do what
the mutants show they do. The defect is entirely in what three documents claim about their coverage.

### V-2 — LOW. F-5's class-closure claim is refuted by a sixth mutant

`STRANDED_SINCE_REMEDIATION.md` §4: *"Killing the mutants closes the gaps and makes the original
sentence true of the classes as well."* §2.4 constructs **V-6a** — the fold branch also clearing
`msg.sender`'s marker, squarely in M2's cross-address class — and it **survives 455 of 455**. The
class is closed at `claim` and `_withdrawFor`; the fold is not covered. (The parallel sixth in M5's
class, V-6b, *is* killed by two tests, so that class is in better shape.) Reporting the margin: five
of six constructions in the two classes are now dead where all five were alive before, which is a
real improvement — but "true of the classes" overstates it, and it is the same shape as V-1.

### V-3 — LOW. `src/:319-321` joins a typical-case cliff to a worst-case margin with a "so"

> *"`MAX_BATCH` is 200 and the measured cliff is **345** holders, so the margin at the ceiling is
> **1.65x**"*

345/200 = **1.725**. 1.65× is 330/200 — the *worst-case* cliff. Both figures are correct
measurements; the clause derives one from the other and they are from different routes. Since the
clause says "at the ceiling", the cliff it should name is **330**. Consequence is nil (1.65× is the
conservative one) but this paragraph exists precisely to attach corrected numbers to the routes that
produced them. *(Same paragraph carries a mid-sentence line-break artefact at `:321-322` — cosmetic.)*

### V-4 — LOW. The F-9 transcript is claimed re-runnable and is not, on the branch it ships on

`STRANDED_SINCE_FIX.md` §7.1, as corrected: *"The transcript below is its real output, reproduced
character-for-character including the line numbers, so the claim can be re-run rather than quoted"*,
above `$ node tools/measure/marker-assignment-scan.mjs src/ArgusDividendTracker.sol strandedSince` and
`FIXED: 2 assignment sites -> [(508, 'CLEAR'), (897, 'SET')]`.

Run from the committed tree:

```
src/ArgusDividendTracker.sol: 2 assignment sites -> [(545, 'CLEAR'), (934, 'SET')]
```

508/897 are `f7af48e`'s line numbers — I confirmed the scan reproduces them exactly against an
`f7af48e` worktree. The 70 comment lines this branch added move them to 545/934. Also, the quoted
output labels (`DEFECTIVE f4fa945:`, `FIXED    f7af48e:`) come from the program's optional third
`[label]` argument, which the quoted command lines omit; without it the tag is the file path.
`f4fa945`'s `[(724,'CLEAR'),(737,'SET')]` and both positive controls reproduce exactly.

A one-clause note ("line numbers are `f7af48e`'s; on this branch the comment additions move them to
:545 and :934") fixes it. The instrument itself is sound and its controls fire.

### V-5 — LOW. The F-2 mutant transcripts quote an intermediate suite size, unlabelled

§3's five transcripts print totals of 433 (`432+1`, `430+3`, `431+2`, `427+6`, `430+3`) against a
final suite of 455 stated in §14. 433 = 421 (`f7af48e` + the two F-1 tests) + 12 — a real mid-branch
state, before the audit's 15 and the ceiling suite's 7 were added. Nothing is wrong, but a reader
checking the arithmetic against §14 finds it does not close. Re-run here at 455, **the same six
failures appear with the same messages** (§2.3).

### V-6 — LOW, nit. `STRANDED_SINCE_REMEDIATION.md` §3 says "Six tests added" over a seven-row table

There are seven `test_f2_*` tests. The 12-count used everywhere else (7 + 4 + 1) is right, so the
21-test arithmetic is unaffected.

### V-7 — LOW, pre-existing and disclosed. `MAX_BATCH`'s natspec still says "Measured worst case is ~85k"

`src/:42-46`: *"Measured worst case is ~85k gas per holder… so a full 200 costs ~17M."* Measured on
this branch: **90,573** and **18,114,739**. The remediation names this in three places and
deliberately declines to change it as out of scope. Correct scope call; it remains a `Measured` label
on a stale figure in shipped source, i.e. F-3's shape, and it should not survive a third round.

### V-8 — LOW. `ARC_V4_NOTES.md:110-114` is now stale, and F-10 does not reach the porter

The `[BLOCKED] Holder-rewards token line on v4` entry still reads *"`strandedSince` is cleared only
inside `reclaimStranded`… Fix or consciously exclude it before porting"* — describing the defect as
live. `STRANDED_SINCE_FIX.md` §9 acknowledges the blocker's stated reason is resolved but does not
update that file. F-10 appears in the three stranded documents and nowhere else. The remediation's
own argument for option (a) is that *"the next author to touch it is a porter, in a different file,
working from this file's comments"* — that porter's entry point is `ARC_V4_NOTES.md`, which points at
neither the fix nor F-10. Two lines there would close it.

### V-9 — LOW. The pre-fix column was not produced by "running the same file"

`STRANDED_SINCE_REMEDIATION.md` §7 opens: *"the pre-fix column measured by running the same file in a
clean `f4fa945` git worktree."* Run there unmodified, `ArgusBatchGasCeiling.t.sol` gives **5 passed,
2 failed** — `test_ceiling_c` dies on `premise: every marker cleared: 1 != 0` and `test_ceiling_d` on
`premise: the marker did not clear: 1 != 0`, because those premises are the fix. So the pre-fix
**16,755,717** could not have come from the same file; a post-fix premise had to be removed first.

I removed exactly that one line and got **16,755,717**, to the gas — the measurement sits above the
assertion, so the number is unaffected and correct. **The figure is right; the sentence describing how
it was obtained is not**, and it is the kind of sentence an audit is meant to check. One clause fixes
it: *"…the same file with `test_ceiling_c`'s post-fix premise removed, which sits after the
measurement."* `(a)` **16,958,567** and `(b)` **16,754,760** genuinely do come from the file unmodified.

**Nothing above LOW other than V-1. No finding touches deployed or deployable behaviour: `src/` is
comment-only, the executable body is byte-identical, and the storage layout is unchanged against both
ancestors.**

---

## 9. Verdict

**NOT CLEAR — on V-1 alone.**

Everything the repair claims about its machinery is true and was re-derived here rather than read: the
audit's instrument is intact and was strengthened, not weakened; all fifteen mutant kills reproduce by
name; the gas probe fails by its own message and not by a panic; every gas figure, both cliffs, the
storage layout, the ABI delta, the runtime size, the red count of 11 and all four suite counts
reproduce exactly; `foundry.toml`'s undisclosed change is provably inert; no assertion was removed,
weakened or made unreachable anywhere; and `src/` is comment-only twice over.

**The one defect is that the sentence written to replace a false completeness claim is a false
completeness claim, in shipped `src/`, and I refuted it by construction.** Given that this branch
exists because the previous round shipped exactly that, and that its stated audience is a v4 porter
in a file whose value transfers are already half assembly, it should not close as written.

**The remedy is three sentences and no logic.** Nothing needs to be re-measured and no test needs to
change:

1. `src/ArgusDividendTracker.sol:270-274` — replace *"An eighth payout path added without a clear
   fails the second and the third"* with the conditional form, and extend the residual: **the scan is
   lexical and matches `.call{value:` and the assignment form `:= call(`, so an assembly value call
   written as `if iszero(call(…))`, `pop(call(…))` or any non-assignment form evades it, as does a
   second value call inside a function that already clears.**
2. `test/unit/ArgusStrandedSinceFix.t.sol:854-858` — delete *"The second is closed below by asserting
   the alternatives are absent from the file entirely"*. It is not; that sentence is the one a
   maintainer would rely on.
3. `STRANDED_SINCE_FIX.md` §8 and `STRANDED_SINCE_REMEDIATION.md` §15 — match, and drop §15's *"Both
   are stated in the test and in the natspec."*

Optional, and I would take them in the same commit because they are one line each: **V-3** (`345` →
`330` at `src/:320`), **V-4** (a clause on the F-9 transcript's line numbers), **V-8** (two lines in
`ARC_V4_NOTES.md`). **V-2** deserves a sentence narrowing §4's class claim, or a sixth test; it does
not need a mutant killed. **V-9** is one clause in `STRANDED_SINCE_REMEDIATION.md` §7. **V-5**,
**V-6**, **V-7** are follow-ups, not gates.

*Optionally, the shape my mutant used is worth committing beside the other two as
`tools/mutate/mutants/asm_nonassign_payout.py`, so the residual has an instrument rather than a
sentence — which is this remediation's own argument for F-1(a) and F-9.*

### When it does close

**Branch `close/stranded-since`, cut from the follow-up commit on `remediate/stranded-since`** that
carries the three sentences above — not from `09c0b82`, and not from this branch, which adds only this
report. `verify/stranded-since` merges alongside as the verification record.

**The PR body should carry**, and nothing more:

- **What changed in production: nothing executable.** `src/ArgusDividendTracker.sol` is comment-only —
  0 non-comment changed lines, runtime executable body byte-identical to `f7af48e` (7,563 bytes both
  sides, only the 32-byte metadata hash differs), storage layout identical to **both** `f7af48e` and
  the pre-fix `f4fa945` (17 entries, 14 slots, `strandedSince` at slot 10).
- **The chain of custody**, four links: `f7af48e` fix → `9bdb48c` independent adversarial audit →
  `09c0b82` remediation → this verification. Each report is in `contracts-ark/`; the audit report is
  byte-identical across branches (`ea1ab5de…67da75`).
- **Gates:** `forge build` exit 0; unit **455 / 23 suites**, 0 failed; fork **266 / 48 suites**, 0
  failed, single-threaded against live Arc 5042 read-only. 419 → 455 across the two commits.
- **The nine findings answered and the tenth logged.** F-10 (`claimTo` lets anyone drain a holder
  anyone can drive) is pre-existing, out of scope, demonstrated by a committed green test, and must be
  decided deliberately by whoever ports this to v4.
- **The honest bound, verbatim and not buried:** *no `ArgusDividendTracker` clone has ever existed on
  Arc, so no path in this file has ever run against real value.* Every claim in all five documents is
  bounded by that.
- **The residual on the F-1 machinery, in its corrected form** — the two enumerating tests catch a new
  external function and a payout added inside an existing one; they do **not** catch a value call
  written in an assembly form other than `:= call(`, nor a second value call in a function that
  already clears.

### Push command

```
git push -u origin verify/stranded-since
```

**Not run.** Nothing was pushed and no PR was opened.
