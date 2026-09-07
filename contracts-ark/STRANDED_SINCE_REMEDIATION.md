# Remediation — the independent adversarial audit of the `strandedSince` fix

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


**Branch:** `remediate/stranded-since`, cut from `fix/stranded-since` (`f7af48e`).
**Answers:** [`AUDIT_STRANDED_SINCE_FIX.md`](./AUDIT_STRANDED_SINCE_FIX.md) on branch
`audit/stranded-since-fix` (`9bdb48c`).
**Subject of that audit:** `src/ArgusDividendTracker.sol` at `f7af48e`, and its two claim documents
[`STRANDED_SINCE_FIX.md`](./STRANDED_SINCE_FIX.md) and
[`STRANDED_SINCE_MEASUREMENT.md`](./STRANDED_SINCE_MEASUREMENT.md).
**Chain touched:** none. Read-only RPC (`https://rpc.arc-scan.org`, Arc mainnet 5042) for the fork
suite only. No transaction was sent, nothing was deployed, no key was used.
**Toolchain:** forge 1.7.1, solc 0.8.24, cancun, optimizer 200 — the repo's own `foundry.toml`.

---

## 0. What this is and is not

**The audit's verdict on the code was that it is correct and could not be broken, and this branch did
not re-litigate that.** The ordering holds, `claimTo` cannot be abused by a third party, the fold is
inert, the layout is byte-identical, the live premise holds. None of that was re-argued.

What was repaired is **the machinery the change built to keep itself true, and its numbers.**

| | before | after |
|---|---|---|
| unit tests | 419 (20 suites) — **434 (21) with the audit's untracked file present** | **455 (23 suites)** |
| unit suite | green | **green** |
| fork suite vs live Arc 5042, single-threaded | 266 green (48 suites) | **266 green (48 suites), 42.1s** |
| production files changed | — | **1, comments only** (proven by SHA-256 and by byte-identical runtime) |
| storage layout | 17 entries / 14 slots | **byte-identical, re-verified** |

**Every test added here was shown RED against a deliberately wrong source before it was banked**, by a
harness that restores from a pristine copy and refuses to exit 0 unless the restored SHA-256 matches
(`tools/mutate/mutate.sh`). **Fifteen mutants were applied to `src/` on this branch and fifteen
restores verified**, and after every one `src/ArgusDividendTracker.sol` hashed back to
`82d36e76…979dab` — the value the audit itself recorded. Two further mutants were applied to a test
file, to show that a new test discriminates on its own fixture. The pre-fix figures come from a
separate throwaway `f4fa945` git worktree, which was never in this repository's working tree.

---

## 1. Finding by finding

| # | severity | disposition |
|---|---|---|
| **F-1** | High (claim) | **FIXED, option (a).** Two enumerating tests added; both red on the audit's own eighth-path construction; natspec rewritten to name all three and to state the residual. |
| **F-2** | Medium | **FIXED.** Six tests on the event and its reason codes. Reason-swap and emit-deletion mutants each red by name. |
| **F-3** | Medium (shipped source) | **FIXED.** Both `Measured` sites now carry measured figures. |
| **F-4** | Medium-low | **FIXED.** Re-measured independently with slots re-cooled; both documents corrected; cliff figures added. |
| **F-5** | Medium-low | **FIXED — all five killed**, rather than downgrading the claim. |
| **F-6** | Low | **FIXED.** Sentence narrowed at the site; counter-example constructed and run. |
| **F-7** | Low | **FIXED, and the audit's own wording corrected on one point.** |
| **F-8** | Low | **FIXED.** Count re-derived independently: 11. |
| **F-9** | Info | **INSTRUMENT SHIPPED.** Sweep run; width stated; nothing else contaminated. |
| **F-10** | Info, pre-existing | **LOGGED, NOT FIXED** — out of scope by instruction, recorded in the fix report's open items. |

---

## 2. F-1 — the completeness claim (High)

### 2.1 The choice, and why

The brief offered two honest options: **(a)** make the test actually enumerate, or **(b)** delete the
sentence and say what is true. **(a) was taken.**

The argument for (b) is real and should be stated rather than skipped: the sentence is decoration and
deleting it costs nothing, whereas any enumerating test has false positives and a maintenance cost.
It was rejected on one ground. `ARC_V4_NOTES.md:110-114` records this contract `[BLOCKED]` for a v4
holder-rewards line **on this exact defect class**, so the next author to touch it is a porter, in a
different file, working from this file's comments. A sentence saying "this test does not enumerate;
be careful" is the same instrument that failed three times already in this program — a property
asserted in a comment that nothing checks. **(b) would have made the document honest and left the code
exactly as defenceless as it was.** (a) makes the addition fail.

The cost of (a) is stated in the test itself: the census fires on a new *view*, which is noise, and
clearing it is a one-line table entry. That is the price of firing on the one addition that matters.

### 2.2 What was built

Two tests in `test/unit/ArgusStrandedSinceFix.t.sol`, beside the existing behavioural one:

| test | mechanism | catches | blind to |
|---|---|---|---|
| `..._everyPathThatEndsTheConditionClearsTheMarker` *(pre-existing)* | drives all seven paths | a LISTED path regressing | anything not on the list |
| `test_fix_docstring_theExternalSurfaceIsCensused` | reads `methodIdentifiers` from the **compiled artifact** (`out/…/ArgusDividendTracker.json`) and pins all **37** externally callable signatures against a table classifying each as condition-ending or not | any external function added, removed or renamed | a payout added inside an existing function — no selector changes |
| `test_fix_docstring_everyValueBearingCallSiteAlsoClears` | reads `src/ArgusDividendTracker.sol` and asserts every function containing an outbound value call also calls `_clearStranded`; matches **both** `.call{value:` and the two assembly `:= call(` sites, and asserts `.transfer(`, `.send(`, `delegatecall`, `selfdestruct` appear nowhere in the file | a payout added inside an existing function, or through a new internal helper | a **second** value call inside a function that already clears |

The value-site scan matches two syntactic forms because the four value-bearing calls in this contract
are written in two: `claim:705` and `claimTo:744` are high-level, `reclaimStranded:876` and
`_withdrawFor:1038` are inline assembly. A scan for `.call{value:` alone would have seen **two of
four** and reported clean.

`foundry.toml`'s `fs_permissions` gained read access to `./src` for the second test. That is the only
configuration change on this branch.

### 2.3 RED, then green

**Mutant 1 — the audit's eighth path, reproduced verbatim from §A.3** (`tools/mutate/mutants/eighth_path.py`):
a `claimAll(address)` shaped exactly like `claim` — full gas, holder's own address, `nonReentrant`,
reverts on failure — with only the `_clearStranded` line omitted. This is the construction that got
**419/419 green** against `f7af48e`.

```
=== mutant applied: 82d36e76…979dab -> 0f… ===
Ran 20 test suites: 419 tests passed, 2 failed (421 total)
[FAIL: an EXTERNAL FUNCTION WAS ADDED and is not classified: claimAll(address) - add it to
       _pinnedSurface() and say whether it can end the stranded condition]
                                        test_fix_docstring_theExternalSurfaceIsCensused()
[FAIL: `claimAll` makes an outbound VALUE CALL and never calls _clearStranded]
                                        test_fix_docstring_everyValueBearingCallSiteAlsoClears()
=== restored, sha256 verified: 82d36e76…979dab ===
```

**Mutant 2 — a payout the census CANNOT see**, added to show the two halves are not one test wearing
two names (`tools/mutate/mutants/hidden_internal_payout.py`): a new `internal` `_sweepTo(address)`
with a value call and no clear, reached from the existing `syncPool()`. No selector changes.

```
Ran 22 tests: 21 passed, 1 failed
[PASS]                                  test_fix_docstring_theExternalSurfaceIsCensused()
[FAIL: `_sweepTo` makes an outbound VALUE CALL and never calls _clearStranded]
                                        test_fix_docstring_everyValueBearingCallSiteAlsoClears()
=== restored, sha256 verified: 82d36e76…979dab ===
```

The census is blind to mutant 2 by construction and the scan catches it; the scan would be blind to a
new external function that pays through an existing helper and the census catches that. **Both are
needed, and that is measured rather than asserted.**

Restored, green: **455 passed, 0 failed.**

### 2.4 The natspec

Rewritten to name all three tests, to say plainly that the behavioural one is a hardcoded list that
cannot see an eighth path, to record that the audit refuted the previous sentence and how, and to
state the residual the three do not cover. The old sentence is not deleted silently — the paragraph
says what it claimed and that it was false, in the same style as the HISTORY block beneath it.

---

## 3. F-2 — the event and its reason codes (Medium)

The change's **only off-chain-visible artefact** — three public constants, one indexed event and
roughly twenty lines of natspec arguing that an indexer must tell the three reasons apart — had zero
test coverage. Grep across `test/` for `StrandedCleared`, `CLEAR_PAID_OWN_ADDRESS`,
`CLEAR_CALLER_COULD_CALL`, `CLEAR_REDISTRIBUTED` returned nothing.

**Seven** tests added in `test/unit/ArgusStrandedSinceRemediation.t.sol` — the table below has seven rows and this line said six (V-6). The 12 used everywhere else (7 + 4 + 1) was already right, so no arithmetic downstream of it moves:

| test | asserts |
|---|---|
| `test_f2_theThreeReasonCodesArePinnedAndDistinct` | 1 / 2 / 3, and pairwise distinct |
| `test_f2_claimEmitsPaidOwnAddress` | `claim` → reason 1 |
| `test_f2_claimToEmitsCallerCouldCall` | `claimTo` → reason 2, driven by a holder that can **never** receive |
| `test_f2_everyWithdrawEntrypointEmitsPaidOwnAddress` | all three `_withdrawFor` entrypoints → reason 1 |
| `test_f2_theReclaimPayoutBranchEmitsPaidOwnAddress` | `reclaimStranded` payout branch → reason 1 |
| `test_f2_theFoldEmitsRedistributed` | the fold → reason 3 |
| `test_f2_noEventIsEmittedForAHolderThatHadNoMarker` | the read-before-write early return emits **nothing** |

### RED, then green

**The totals below are 433, not the 455 of §14, and that is not an error (V-5).** They were taken
mid-branch, at `f7af48e` + the two F-1 tests + these twelve = 421 + 12 = **433**; the audit's 15 and
the ceiling suite's 7 landed afterwards. Every one of these six failures was re-run at 455 by the
verification pass and reappeared with the same names and the same messages. On
`close/stranded-since` the same suite is **457**.


```
mutant A-M2a  claimTo emits CLEAR_PAID_OWN_ADDRESS
  432 passed, 1 failed   [FAIL: ClaimedTo != expected StrandedCleared]  test_f2_claimToEmitsCallerCouldCall

mutant A-M2b  the fold emits CLEAR_CALLER_COULD_CALL
  432 passed, 1 failed   [FAIL: StrandedRedistributed != expected StrandedCleared]  test_f2_theFoldEmitsRedistributed

mutant       all three reason-1 sites emit CLEAR_CALLER_COULD_CALL
  430 passed, 3 failed   claimEmitsPaidOwnAddress, everyWithdrawEntrypointEmits…, theReclaimPayoutBranchEmits…

mutant       CLEAR_REDISTRIBUTED renumbered 3 -> 2 (collides with reason 2)
  431 passed, 2 failed   [FAIL: reason 3 moved: 2 != 3]  theThreeReasonCodesArePinnedAndDistinct
                         [FAIL: StrandedRedistributed != expected StrandedCleared]  theFoldEmitsRedistributed

mutant A-M1  delete `emit StrandedCleared(user, reason);`
  427 passed, 6 failed   all five site tests red by name, plus the gas probe — see below

mutant       the emit moved ABOVE the early return (unconditional)
  430 passed, 3 failed   [FAIL: StrandedCleared was emitted for an unmarked holder]
                                        test_f2_noEventIsEmittedForAHolderThatHadNoMarker
```

**"For the right reason, not via an unrelated gas probe's subtraction underflowing."** Before this
branch, `test_measure_theClearItselfOnAMarkedHolder` was the *only* thing killing the emit-deletion
mutant, and it did so by panicking on `arithmetic underflow`: deleting the event made the marked case
cheaper than its control and `used - usedControl` wrapped. That assertion now runs **before** the
subtraction, so the same mutant produces

```
[FAIL: clearing a live marker was free - is the clear reached?: 34981 <= 35638]
```

— a named failure — and the five event tests are what actually stand there. A misleading assertion
message in the same test (`"premise: the control has a marker"` on an `assertEq(…, 0)`) was corrected
to `"premise: the control must NOT have a marker"`.

---

## 4. F-5 — the five surviving sibling mutants (Medium-low)

**Killed, all five, rather than downgrading the "load-bearing" claim.** The reasoning: the claim as
written was about M2 and M5 specifically and is true of them; what was false was the implied coverage
of their *classes*. Removing the words would leave two real gaps — a cross-address clear and a
dropped guard — undetected. Killing the mutants closes those five gaps.

**"…and makes the original sentence true of the classes as well" was an overstatement, and a
verification pass refuted it with a sixth mutant (V-2).** Five mutants is a SAMPLE; a class is closed
by exhausting it. The M2 cross-address class has one member per `_clearStranded` call site, and there
are **five** sites — a count the value-site scan itself asserts. Two were covered by the tests below,
one by `test_hazard41_claimToDoesNotTouchTheDestinationsMarker`, and **two were not**: the fold branch
of `reclaimStranded` (the verification's V-6a, which survived 455 tests) and its successful-payout
branch (found on `close/stranded-since`, which survived 456). Both are now covered, each with a
demonstrated red — `test_f5_theFoldClearsOnlyTheHolderNotTheCaller` and
`test_f5_theSuccessfulProbeClearsOnlyTheHolderNotTheCaller`. **The class is now closed by exhaustion,
5 of 5 sites, and that is a statement anybody can re-check by counting call sites.** The M5
dropped-guard class is in better shape but was never enumerated the same way: its sixth member, V-6b,
was already killed by two existing tests.

| mutant | class | killed by |
|---|---|---|
| A-M3 — `claim` also clears `msg.sender`'s marker | M2's cross-address | `test_f5_claimClearsOnlyTheHolderNotTheCaller` — `[FAIL: claim cleared the CALLER's marker: 0 != 1]` |
| A-M4 — `_withdrawFor` also clears `msg.sender`'s marker | M2's cross-address | `test_f5_theBatchClearsOnlyTheHolderNotTheCaller` — `[FAIL: the batch cleared the CALLER's marker: 0 != 1]` |
| A-M5 — drop `nonReentrant` from `claimTo` | M5's | `test_f5_claimToIsRejectedByTheGuardItselfNotByAnEmptyBalance` |
| A-M8 — drop `nonReentrant` from `reclaimStranded` | M5's | `test_f5_reclaimStrandedIsRejectedByTheGuardItselfNotByAnEmptyBalance` |
| A-M2 — swap the reason codes | M2's | the F-2 group above |

**Why the existing reentrancy test was structurally blind, and what replaces it.**
`test_reentrancy_everyPayoutPathIsRejectedFromInsideTheCallback` counts *rejections*. Re-entered from
inside a payout callback, `claimTo` and `reclaimStranded` revert `NothingToClaim` **whether or not the
guard is present** — `pending` is zeroed before every send — so both read as rejected either way and
the count cannot move. The two new tests capture the raw revert data of the re-entry and assert *which
error* refused it:

```
mutant A-M5 (claimTo, no guard):
[FAIL: claimTo's re-entry was refused by something other than the reentrancy guard:
       0x969bf728… != 0x3ee5aeb5…]
                          ^ NothingToClaim      ^ ReentrancyGuardReentrantCall
mutant A-M8 (reclaimStranded, no guard): the identical pair of selectors.
```

**Stated plainly, because the audit was right to state it: this contract's reentrancy safety rests on
its effects ordering, and the guard is a second line.** None of the five survivors was exploitable in
the shipped contract. These are instruments, not repairs.

---

## 5. F-3 — "Measured" attached to an estimate, in the shipped source (Medium)

Two sites in `src/ArgusDividendTracker.sol`, both corrected:

- **`strandedSince`'s natspec**, the paragraph that opens *"Measured, rather than asserted"* and then
  quotes **420,000 gas / +2.60% / 53.9%→55.3%** — the arithmetic estimate this commit's own §5
  records as 6.6% low. It now carries two measured cases with their instruments named: the cold-EOA
  batch (**16,156,573 → 16,606,195, +449,622, +2.783%, 53.86%→55.35%**) and the reachable ceiling
  (~~**16,755,717 → 18,114,739, +1,359,022, +8.111%, 55.85%→60.38%**~~ **16,755,717 → 17,554,739-18,114,739, +4.77% to +8.111%, 55.85%→58.52-60.38%**).
- **`_withdrawFor`'s clear site**, *"measured at +2.60% on a full 200-holder batch"*. It now states
  +2.783% for the unmarked case and the 4,541-gas `SSTORE`+`LOG2` for marked holders, which at 200 is
  the +8.111% ceiling.

This was the one finding visible to anyone who opens the file.

---

## 6. F-6 — the false universal (Low)

`src/ArgusDividendTracker.sol:1064-1067` said the stipend payout is **strictly stronger** evidence
than the full-gas probe, *"since anything payable at 30k is payable at full gas"*.

**It is not a universal.** A `receive()` that reverts above a gas threshold is payable at the 30,000-gas
stipend and unpayable at full gas — an ordinary shape, since "revert unless I am being called in a way
I recognise" is a normal guard and gas is one of the things a guard can look at. For that holder the
stipend is strictly **weaker** evidence.

Narrowed to what holds: the marker asserts *"could not be reached by ANY route"*, and a stipend payout
**is** a route that worked. The clear does not need the stronger claim and no longer makes it. The
comment records what it used to say, that it was false, and names the test.

`test_f6_aHolderPayableAtTheStipendCanBeUnpayableAtFullGas`: the holder fails the full-gas probe (that
is how it gets a marker at all), is paid by `distributeDividend` at the stipend, has its marker
cleared, and then **still reverts `PayoutFailed` on `claim`**.

**RED:** removing the fixture's gas cliff → `[FAIL: premise: the marker was not stamped]` (the
counter-example stops being one). Deleting `_withdrawFor`'s clear → `[FAIL: the stipend payout did not
clear the marker: 1 != 0]`, so it is sensitive to the contract as well as to its fixture.

---

## 7. F-4 — the gas ceiling, re-measured (Medium-low)

**Reproduced independently before any number was written down**, with a new instrument
(`test/unit/ArgusBatchGasCeiling.t.sol`), new fixtures, and the pre-fix column measured in a clean
`f4fa945` git worktree. Where a figure differs from the audit's, it says so.

**CORRECTION (V-9): "by running the same file" was wrong, and it is exactly the kind of sentence an
audit exists to check.** The same file does not run there — `test_ceiling_c` and `test_ceiling_d`
assert post-fix premises (`premise: every marker cleared`, `premise: the marker did not clear`) that
are *the fix*, so on `f4fa945` the file gives **5 passed, 2 failed**. The `(c)` column required
`test_ceiling_c`'s post-fix premise line to be removed first. **The number is unaffected and is
right** — the measurement sits above the assertion, and removing exactly that one line reproduces
**16,755,717** to the gas, independently, twice. `(a)` **16,958,567** and `(b)` **16,754,760** do come
from the file unmodified. What was wrong was the description of how the column was obtained, not the
column.

### 7.1 The instrument's own trap, found by its own control

The first version of the clear-cost measurement reported **55,840 gas**. It was wrong, and it looked
exactly like a real result. Cause: the MARKED measurement ran first, so it paid every one-time
zero→non-zero write in the contract (`totalPaidNative18` and friends, 20,000 each) and the control —
running second — did not. The fix is a warm-up payout before both. **This is the same class of
artefact as the dirty-slot one the finding is about, pointing the other way**, and it is now guarded:
`test_ceiling_d` asserts the delta lands in a 2,000–8,000 band, so a future contaminated run fails
instead of printing.

### 7.2 The numbers

| batch of 200, first payout | pre-fix `f4fa945` | post-fix | delta | % | share of a 30M block |
|---|---|---|---|---|---|
| cold EOAs — the fix report's own probe | 16,156,573 | 16,606,195 | +449,622 | +2.783% | 55.35% |
| cold EOAs, every account `vm.cool`-ed | 16,958,567 | 17,408,189 | +449,622 | +2.651% | 58.03% |
| contracts burning the whole stipend | 16,754,760 | 17,204,382 | +449,622 | +2.683% | 57.35% |
| **the same, each carrying a live marker — CEILING** | **16,755,717** | **18,114,739** | **+1,359,022** | **+8.111%** | **60.38%** |

**Agreement with the audit:** its 16,754,760 / 16,755,717 / 17,204,382 / 18,114,739 reproduce **to the
gas** on a different fixture. Its re-cooled cold-EOA figure was 17,408,191 against my **17,408,189** —
2 gas, a fixture difference, not worth a caveat beyond this line.

**Cost of the clear, production shape** — clean, cold, non-zero slot, because in production the stamp
and the clear are always in different transactions:

| | gas |
|---|---|
| clean cold slot, MARKED | 86,892 |
| clean cold slot, UNMARKED control | 82,351 |
| **cost of the clear** | ~~**4,541**~~ **1,741 to 4,541** |

The fix report's **790** is the same-transaction shape, where the slot is EIP-2200 *dirty* and writing
it back to its transaction-original zero is ~100 gas. **4,541 is 5.75× that.** It cross-checks against
the 200-holder derivation to eleven gas: (18,114,739 − 17,204,382)/200 = 4,552. **The audit reported
4,550 on its own fixture; mine is 4,541. Nine gas apart, different recipient shape, same conclusion —
stated rather than copied.**

### 7.3 The cliff

Measured by transiently raising `MAX_BATCH` to 5,000 and sweeping the batch size in steps of five,
under the restore-verified harness:

| recipient shape | pre-fix: largest fitting 30M | post-fix | first that does not (post-fix) | move |
|---|---|---|---|---|
| cold EOAs (typical) | **350** | **345** | 350, at 30,433,334 | −5, −1.4% |
| stipend-burning contracts, marked (worst) | **355** | **330** | 335, at 30,321,524 | −25, −7.0% |

**`MAX_BATCH = 200` is what makes this non-binding today**, and it is a hard revert rather than a
convention: a 201-entry array reverts `BatchTooLarge`, asserted in both
`test_auditC3_theBatchIsBoundedAt200` and `test_ceiling_e_theBlockFitCliff`. Margin at the measured
worst case: **1.65×**.

**Reporting the margin against the audit:** it bounded the pre-fix worst case at *"≥345, no overflow
found up to 345"* because its sweep capped at 345. Sweeping to 600 finds **355**, so the fix moved
that cliff by **25**, not by "at least 15". Same direction, tighter number.

**Also corrected in passing, and pre-existing:** `MAX_BATCH`'s own natspec says *"Measured worst case
is ~85k gas per holder"*. Measured: **90,573**. Not changed — it is not this change's comment and the
constraint it supports is unaffected.

### 7.4 Where the two cliff tests are inert, and why they now say so

`test_ceiling_e` / `test_ceiling_f`, and the audit's `test_auditC5` / `test_auditC6`, cannot run on the
shipped source: `MAX_BATCH = 200` makes the state unreachable. All four opened with a bare early
return — four tests that passed by doing nothing. **They now assert that `MAX_BATCH` is 200 before
returning**, so a silent skip becomes a checked precondition and a future `MAX_BATCH` change makes
them speak.

---

## 8. F-8 — the pre-fix red count is 11 (Low)

Re-derived rather than accepted. `git show f7af48e:…/ArgusStrandedSinceFix.t.sol` run against a clean
`f4fa945` worktree: **12 failed, 8 passed**, matching the fix report's transcript test-for-test.

The report self-flags two of the twelve as red only because a premise line needs the fix to exist, and
puts the honest count at ten. Deleting exactly those two `assertEq(strandedSince, 0, "premise: the
caller's marker was not cleared")` lines and re-running:

```
[PASS]                              test_hazard41_claimToDoesNotTouchTheDestinationsMarker
[FAIL: the marker did not restart]  test_hazard41_theClearMeansCouldCall_notCouldReceive
```

`claimToDoesNotTouchTheDestinationsMarker` is genuinely premise-only. **`theClearMeansCouldCall_notCouldReceive`
is not**: `assertTrue(second > firstStamp, "the marker did not restart")` fails pre-fix on its own
merits, because with the marker never cleared the second probe finds `since != 0`, takes the
`block.timestamp < readyAt` branch and returns without re-stamping, so `second == firstStamp`. That is
a substantive statement about the defect — *a stale marker means the next probe does not restart the
window* — and one of the more valuable assertions in the file.

**The honest count is 11.** The report under-counted its own evidence by one, in the conservative
direction, in a section that opens *"read that 12 carefully rather than as a headline"*. Corrected in
§3.1.

---

## 9. F-7 — "byte-for-byte unchanged" (Low)

Checked by diffing the six flipped bodies at `f4fa945..f7af48e` rather than by reading the name map.

| test | driving sequence |
|---|---|
| `queryB` → `theWindowRestartsAtTheClaim` | **three steps ADDED**: `v.setDown(true)`, a fresh `_deposit(200 ether)`, a fresh `reclaimStranded` probe |
| `queryC` → `aPaidHolderIsNotFoldedByOneLaterFailure` | **one step REMOVED**: the trailing `_share(v, 100e18)` that fed the deleted `"exclusion was not permanent"` assertion |
| the other four | unchanged — expectations only |

So the sentence is false for two of six, in **opposite** directions. Corrected in §3.3, and `queryC`'s
own in-file comment — which repeated the claim about itself — corrected in place.

**Reporting the margin against the audit: its F-7 says both tests "gained new driving steps".
`queryC` gained none; it lost one.** The audit's §D.1 table records the removal correctly, so only its
summary sentence overreaches — the same shape as the finding it is making, one level up.

**No orphaned coverage.** No test now asserts `assertEq(shareOf, 0, "exclusion was not permanent")` in
that form anywhere in the tree; it remains covered indirectly, in the same file, by
`test_theMarkerNoLongerSurvivesRedistribution`, which pushes a fresh share after a fold and asserts
`withdrawableDividendOf == 0` — non-zero if the share were restored.

---

## 10. F-9 — the instrument that did not exist (Info)

### 10.1 The decision: the instrument ships

`tools/measure/marker-assignment-scan.mjs`. The alternative — restate §7.1 as "this was a hand
inventory" — was rejected for the same reason as F-1(b): a documented blindness nobody can re-run is a
claim, not a measurement, and §7.1's whole subject is the difference.

It reproduces §7.1's transcript **character-for-character including the line numbers**:

```
$ node tools/measure/marker-assignment-scan.mjs /tmp/f4fa945/src/ArgusDividendTracker.sol strandedSince
DEFECTIVE f4fa945: 2 assignment sites -> [(724, 'CLEAR'), (737, 'SET')]
$ node tools/measure/marker-assignment-scan.mjs src/ArgusDividendTracker.sol strandedSince
FIXED    f7af48e: 2 assignment sites -> [(508, 'CLEAR'), (897, 'SET')]
```

**Positive controls, because a negative from an instrument that returns nothing is worthless.** On
`heldSince` — a *scalar* four slots away in the same file — it returns `2 SET / 2 CLEAR` at
`:556, :571, :635, :943`; on `_excluded`, `6 SET / 0 CLEAR`. Both match the hand table in
`STRANDED_SINCE_MEASUREMENT.md` exactly. **Its first version handled only mappings and reported
`heldSince` as "0 assignment sites"** — it would have shipped blind in a second, undocumented way
while being written to document a blindness. Caught by running the control.

Its verdict is unchanged and correct: an assignment count reads `1 SET / 1 CLEAR` on both sources, so
a set-versus-clear table **cannot detect this defect class**. The program says so in its own output
and in its header.

### 10.2 The sweep — what else cited a verdict from that scan

**Answer: nothing.** Width, stated so the negative means something:

- **Working tree, every file type** (`.md`, `.sol`, `.mjs`, `.js`, `.py`, `.sh`, `.json`, `.toml`,
  everything) — **665 files**, of which 42 are markdown, excluding `.git/`, `lib/`, `out/`, `cache/`,
  `node_modules/` and `__pycache__`.
- **Every ref**: `git grep` over all **41** local and remote refs, covering **502** reachable
  commits.
- **Terms**, case-insensitive: `assignment[- ]count`, `assignment site`, `pattern[- ]count`,
  `pattern table`, `set sites`, `clear sites`, `set vs clear`, `set/clear`, `1 set, 1 clear`,
  `state-variable declarations`, `inventoried`.

**Hits: `STRANDED_SINCE_MEASUREMENT.md`, `STRANDED_SINCE_FIX.md`, and the audit report itself.** The
only other match anywhere in the repository is `src/ArgusDividendTracker.sol:478` — *"the set of clear
sites is a list of CALL SITES rather than a list of assignments"* — which is prose about
`_clearStranded`'s call sites, not a scan verdict. **No other audit or spike in this program
(`AUDIT_HOOK_PERMANENCE.md`, `AUDIT-MAINNET.md`, `V4_FEE_LOCKER_REPORT.md`,
`V4_FEE_LOCKER_REMEDIATION.md`, `SPIKE_*.md`, `VERIFICATION.md`, `CHECKUP.md`, `DEPLOYED.md`,
`HANDOFF.md`) carries a verdict of this shape. Nothing else is contaminated.**

The bound on that: the search is lexical. It finds documents that cite this scan's *verdict shape*. It
would not find a document that reached the same kind of conclusion in different words, and no claim is
made that it would.

---

## 11. F-10 — logged, not fixed (out of scope by instruction)

`claimTo` lets **anyone** drain a holder that anyone can drive: a permissionless `execute(target,
data)` helper, a relayer or an aggregator holding a share can be made to call `claimTo(attacker)` by a
stranger, and its dividends leave. Demonstrated by
`test_auditB2_aDrivableHolderIsDrainableByAnyone`, now committed, which sends the victim's entire owed
balance to an attacker-controlled sink.

**Pre-existing** — `claimTo` has this property at `f4fa945` too — and the marker clear that follows is
*correct* by the fix's own argument, since the holder demonstrably can call. Recorded in the fix
report's open items so it reaches whoever ports this to v4. **Not fixed here.**

---

## 12. What was committed, and what was not

### The audit's two untracked artefacts

**`test/unit/AuditStrandedSinceAdversarial.t.sol` — COMMITTED.** It is the runnable evidence behind
F-1, F-4, F-6 and F-10; it holds fifteen tests written from the source that share no fixture with any
other suite; and it covers two things nothing else in the tree does — the 141-level gas atomicity
sweep, and re-entry into `deposit()` and `syncPool()`, the two genuinely unguarded external functions.
Deleting it would delete the only demonstration of F-10 in a repository that now carries F-10 as an
open item.

**Exactly one thing in it was changed, disclosed in its own header**: `test_auditC5` and
`test_auditC6` opened with a bare `if (tracker.MAX_BATCH() <= 200) return;` — two tests that passed by
doing nothing on the shipped source. They now assert `MAX_BATCH == 200` before returning. Nothing else
was touched. Altering evidence quietly would be worse than the defect it documents, so it is stated
here and in the file.

**`tools/v4-portal/` — NOT COMMITTED.** Inspected: it contains a single `__pycache__` directory and no
source of any kind. It is a stale interpreter artefact from a different branch's tooling
(`79cc8aa`), it is unrelated to this change, and it is not evidence of anything. Left untracked.

### Files changed on this branch

| file | why |
|---|---|
| `src/ArgusDividendTracker.sol` | **comments only** — F-1 natspec, F-3 ×2, F-6 |
| `test/unit/ArgusStrandedSinceFix.t.sol` | +2 enumeration tests (F-1) |
| `test/unit/ArgusStrandedSinceRemediation.t.sol` | **new** — 12 tests (F-2, F-5, F-6) |
| `test/unit/ArgusBatchGasCeiling.t.sol` | **new** — 7 measurements (F-4) |
| `test/unit/ArgusBatchGasProbe.t.sol` | assert-before-subtract, so the emit mutant fails by name not by panic (F-2); one misleading assertion message |
| `test/unit/ArgusStrandedSinceStale.t.sol` | `queryC`'s in-file "byte-for-byte" claim corrected (F-7) |
| `test/unit/AuditStrandedSinceAdversarial.t.sol` | **the audit's, committed** — one disclosed change |
| `tools/measure/marker-assignment-scan.mjs` | **new** — the F-9 instrument |
| `tools/mutate/` | **new** — the restore-verified mutation harness and the two F-1 mutants |
| `foundry.toml` | `fs_permissions` += read `./src`, for the value-site scan |
| `STRANDED_SINCE_FIX.md` | ten in-place corrections, nothing deleted |
| `STRANDED_SINCE_MEASUREMENT.md` | two pointers + a dated addendum, nothing rewritten |
| `STRANDED_SINCE_REMEDIATION.md` | this file |
| `AUDIT_STRANDED_SINCE_FIX.md` | **brought over from `audit/stranded-since-fix` verbatim**, so the links in this document resolve on this branch. SHA-256 `ea1ab5de…67da75`, identical to that branch's blob. Not one character changed. |

**`STRANDED_SINCE_MEASUREMENT.md` was edited, and the fix report's §3.3 said it would not be.** That
promise is now marked superseded at the sentence that made it. The document was not rewritten: two
pointer blocks and an appended, dated addendum, with every §N citation still resolving.

---

## 13. Provenance — what changed under `src/`

Every file under `src/` compared by SHA-256 against `git show fix/stranded-since:<path>`:

```
DIFFERS   src/ArgusDividendTracker.sol
          now      83c563839e45359796177711793f22815b151e7d60e2ff63cb1b240045bcc14b
          f7af48e  82d36e76f36c4bfe27ec15910d3c45d56f586f8ad5738e6cac78bc2962979dab
MATCH     src/ArgusFeeLocker.sol              MATCH  src/interfaces/IArgusTaxProcessor.sol
MATCH     src/ArgusPortal.sol                 MATCH  src/interfaces/IArgusTaxToken.sol
MATCH     src/ArgusTaxProcessor.sol           MATCH  src/interfaces/IUniswapV3.sol
MATCH     src/ArgusTaxToken.sol               MATCH  src/libraries/ArgusUnits.sol
MATCH     src/ArgusV4FeeLocker.sol            MATCH  src/libraries/TickMath.sol
MATCH     src/interfaces/IArgusDividendTracker.sol
                                              MATCH  src/types/ArgusTypes.sol
```

**12 of 13 byte-identical. The thirteenth changed in comments only, and that is proven twice:**

1. `git diff -U0 fix/stranded-since -- src/ArgusDividendTracker.sol`, with `///` and `//` lines and
   blank lines filtered out, is **empty**. 70 insertions, 21 deletions, every one a comment.
2. **The runtime executable body is byte-identical.** 7,616 bytes both sides; the only difference is
   the 32-byte CBOR/IPFS metadata hash, which must change when the source text does:

```
remediated: 7616 bytes   f7af48e: 7616 bytes
first differing byte offset: 7573    differing bytes: 32
CBOR metadata trailer: last 53 bytes both sides (code body = 7563)
EXECUTABLE BODIES IDENTICAL  (7563 vs 7563 bytes)
```

### Storage layout — re-verified, not assumed

Clean builds of the remediated tree, `f7af48e` and `f4fa945`, compared on `(slot, offset, type, label)`
for every entry **and** on the full `types` dictionary:

```
REMEDIATED (working tree)        entries= 17  slots_used= 14  sha256=bfc56c07134a76e4…
fix/stranded-since f7af48e       entries= 17  slots_used= 14  sha256=bfc56c07134a76e4…
pre-fix f4fa945                  entries= 17  slots_used= 14  sha256=bfc56c07134a76e4…

remediated == fix/stranded-since : True
remediated == pre-fix f4fa945    : True
```

`strandedSince` stays at **slot 10**. This is an EIP-1167 clone target with nothing `immutable`, so
this is the check that matters most and it was run rather than inherited. **"17 slots" in both earlier
documents is 17 layout ENTRIES in 14 slots (0-13)** — slots 0 and 1 are packed. Corrected in §6 of the
fix report.

### The mutation harness

`tools/mutate/mutate.sh` copies the target to a pristine temp file, refuses to proceed if the mutation
was a no-op, runs forge, restores, and **exits 92 rather than 0 if the restored SHA-256 does not match
the original**. Fifteen mutants applied to `src/` on this branch, fifteen restores verified, every one
returning `82d36e76…979dab`; two more applied to a test file.

The fifteen: the audit's eighth path; a hidden internal payout; `claimTo`'s reason swapped; the fold's
reason swapped; all three reason-1 sites swapped; the `emit` deleted (twice, before and after the gas
probe's assert-before-subtract fix); the `emit` moved above the early return; `CLEAR_REDISTRIBUTED`
renumbered to collide; `claim` also clearing `msg.sender`; `_withdrawFor` also clearing `msg.sender`;
`nonReentrant` dropped from `claimTo`; `nonReentrant` dropped from `reclaimStranded`;
`_withdrawFor`'s clear deleted; and `MAX_BATCH` raised to 5,000 for the cliff sweep.

---

## 14. Gates

```
forge build                                        exit 0
forge test --no-match-path 'test/fork/*'           455 passed, 0 failed, 23 suites, 7.5s
ARC_RPC_URL=https://rpc.arc-scan.org \
  forge test --match-path 'test/fork/*' --threads 1  266 passed, 0 failed, 48 suites, 42.1s
```

**Suite counts, both stated.** Before: **419 unit / 20 suites** as committed at `f7af48e`; **434 / 21**
with the audit's untracked file present. After: **455 / 23**. The 21 added are 2 (F-1 enumeration) +
12 (F-2, F-5, F-6) + 7 (F-4 measurements). Fork: **266 / 48** before and after — unchanged, as it must
be, since nothing executable changed.

---

## 15. What is NOT measured, named as such

- **Nothing in this file has ever run on chain.** No `ArgusDividendTracker` clone has ever existed on
  Arc — the audit re-verified that at head 19,354,370 by two routes the fix report did not use, and
  this branch did not re-verify it a third time, so **that premise is inherited from the audit, not
  re-measured here.** No path in this contract has run against real value. That is the honest bound on
  every claim in all four documents.
- **The gas figures are `gasleft()` deltas and do not see EIP-3529 refunds.** Every `_clearStranded`
  on a marked holder is refund-eligible for 4,800 gas, capped at gasUsed/5, so the *billed* cost of a
  marked batch is lower than any number quoted. The direction is favourable; the size is not measured.
- **The value-site scan is lexical, and this bullet was wrong twice (V-1).** It said the scan matches
  `.call{value:` and `:= call(`, that a fifth form would evade it, that a second value call inside a
  clearing function evades it by design, and that *"both are stated in the test and in the natspec."*
  The natspec stated **one**, and the second one was not true at all: a second value call takes the
  site count 4 → 5 and fails by name. As for the fifth form — of eight spellings of one identical
  defect the old matcher caught **two**, and two of the six evasions used no assembly at all.
  **On `close/stranded-since` the scan matches the CALL OPCODE rather than a binding form**
  (`call`/`callcode`, however the result is consumed), refuses by name the two shapes a line-based
  matcher structurally cannot model, pins the inheritance line, and asserts that the set of clearing
  functions equals the set of paying functions. Eight of eight spellings red.
  **THE RESIDUAL, WHICH IS REAL AND IS NOT CLOSABLE THIS WAY: path-insensitivity.** The scan asks
  whether a paying function *contains* a clear, not whether the clear is on the path the value took. A
  helper whose clear sits behind a `bool` parameter — `true` from `claim`, `false` from a hidden
  internal path — holds every count and every set equality and takes the full suite **green** with the
  marker never cleared. Measured, and committed as an instrument rather than described:
  `MUT_SHAPE=parameterised_clear` against `tools/mutate/mutants/path_insensitive_clear.py`, beside the
  eight-shape battery in `tools/mutate/mutants/payout_shape.py`.
- **The census depends on the compiled artifact being current.** `forge test` compiles first, so it is
  — but the test reads `out/`, and a hand-invoked run against a stale `out/` would compare against the
  wrong ABI. Not guarded.
- **The cliff figures were measured under a `MAX_BATCH` mutant**, which is the only way to observe
  them, and are therefore not reproducible from the shipped source alone. The transcript is §7.3; the
  two tests that produce them assert their own inertness on the shipped source.
- **The F-9 sweep is lexical** (§10.2), and its bound is stated there.
- **The audit's own §F negatives were not re-run.** Its five clean constructions — the atomicity
  sweep, the unguarded-reentry probe, the third-party `claimTo` attempt, the fold-inertness attack and
  the under-funding trace — are committed and green, but this branch verified none of them
  independently; they are inherited.
