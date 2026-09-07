# THE CENSUS CANNOT SEE LIBRARIES

`make verify` is `anchors census test`. On `origin/arc-chain` (`8cf43c3`) the
census stops the build with

```
INSTRUMENT REACHED 152 PATHS AND COULD NOT EXAMINE 42 OF THEM, EXPECTED 41.
TOTAL VIOLATIONS: 0
make: *** [census] Error 2
```

Two problems are tangled in that line and only one of them is loud.

* **The loud one** is arithmetic: the pin is one behind. Raising `41` to `42`
  clears the build in one character.
* **The quiet one** is that the census discovers **14 contracts and 0
  libraries**, and does not follow a call from a contract into a library. The
  dev buy of the *shipping* Portal was moved into `ArgusV4DevBuy` to buy back
  EIP-170 headroom, and in moving it left the instrument's field of view. No
  row appeared, no row disappeared, no count moved. **Absence is not a
  verdict**, and absence is what the shipping Portal's opening buy currently
  gets.

This document is written as the work proceeds. §1 is the baseline, measured
before anything was changed.

---

## 1. BASELINE — measured, not recalled

Tree: `instrument/census-library-blindspot`, branched from `origin/arc-chain`
at `8cf43c3`, working tree clean at the time of measurement.

Command, exactly as `make census` runs it:

```
forge build --ast --force --skip 'test/**'
node tools/remediate-v4-token/ordering-census.mjs --expect-contracts 14 --expect-untested 41
```

Result:

| quantity | value |
|---|---|
| exit code | **2** (instrument refused; not a violation) |
| paths reached | **152** |
| unexamined (`UNTESTED`) | **42** |
| pinned unexamined | 41 |
| `TOTAL VIOLATIONS` | **0** |
| contracts discovered | **14** |
| libraries discovered | **0** |

Full output: `evidence/census-library-blindspot/census-baseline-8cf43c3.txt`
(and `-.json` for the machine-readable form). Both are committed before any
instrument change, so every later number in this document can be diffed
against something that exists on disk rather than against a recollection.

### 1.1 The 14 it saw

```
ArgusDividendTracker   ArgusFeeLocker          ArgusPortal
ArgusTaxProcessor      ArgusTaxToken           ArgusV4FeeLocker
ArgusV4HookedLocker    ArgusV4HookedPortal     ArgusV4HookedSplitter
ArgusV4LaunchConfig    ArgusV4LaunchToken      ArgusV4Portal
ArgusV4RewardTracker   ArgusV4TaxHook
```

### 1.2 The 7 it did not

Enumerated by walking every artifact under `out/` whose `ast.absolutePath`
starts with `src/` and grouping every `ContractDefinition` by `contractKind` —
i.e. the census's own discovery loop with its `contractKind !== "contract"`
filter removed:

```
library ArgusConstants     (src/types/ArgusTypes.sol)
library ArgusErrors        (src/types/ArgusTypes.sol)
library ArgusUnits         (src/libraries/ArgusUnits.sol)
library ArgusV4DevBuy      (src/libraries/ArgusV4DevBuy.sol)
library ArgusV4HookFlags   (src/ArgusV4TaxHook.sol)
library ArgusV4Liquidity   (src/libraries/ArgusV4Liquidity.sol)
library TickMath           (src/libraries/TickMath.sol)
```

24 `interface` definitions are also skipped. That is correct and is not part
of this finding: an interface has no bodies to analyse.

### 1.3 Where the blindness is written

`tools/remediate-v4-token/ordering-census.mjs:588` — discovery:

```js
if (c.nodeType !== "ContractDefinition" || c.contractKind !== "contract") continue;
```

`tools/remediate-v4-token/ordering-census.mjs:219` — traversal, in a comment
that states the gap and then does nothing about it:

```js
// `this.f()` is external; a plain MemberAccess on a library is not tracked.
```

These are two separate holes and they need two separate fixes. See §3.

### 1.4 The consequence, in the census's own output

```
ArgusV4Portal        launch   via:_devBuy                          UNTESTED
ArgusV4HookedPortal  launch   external:bindPosition / external:bindRange
```

`ArgusV4Portal` keeps its dev buy in a private function `_devBuy`, so the
census reaches it and discloses it. `ArgusV4HookedPortal` — the Portal that
ships — calls `ArgusV4DevBuy.devBuy` at `src/ArgusV4HookedPortal.sol:737` and
`ArgusV4DevBuy.unlockBody` at `:1262`, and gets **no dev-buy row at all**.
`unlockCallback` does not appear in the census output as a function, because
after the extraction its entire body is one library call and the census can
see no send in it.

Verified independently of the source, from the compiled artifact — the
delegatecall is real and the linker knows about it:

```
out/ArgusV4HookedPortal.sol/ArgusV4HookedPortal.json
  bytecode.linkReferences         src/libraries/ArgusV4DevBuy.sol :: ArgusV4DevBuy  [2 sites]
  deployedBytecode.linkReferences src/libraries/ArgusV4DevBuy.sol :: ArgusV4DevBuy  [2 sites]
```

And `out/ArgusV4DevBuy.sol/ArgusV4DevBuy.json` carries a full AST. The
information was on disk the whole time. Nothing read it.

---

## 2. PROBLEM 1 — WHICH path is the 42nd, named by contract

Two rows in the baseline print as `launch  (via:_devBuy)`. Pinning off that
phrase can pin the wrong one. Named by contract, and established from the
commit graph rather than from the string:

* `ArgusPortal.launch (via:_devBuy)` — the **v3** Portal. `_devBuy` has been
  in `src/ArgusPortal.sol` since `34458fe` (2026-09-02), which is an ancestor
  of `3ab6929` (2026-09-06 15:50), the commit that set `--expect-untested 41`.
  It was **inside** the 41.
* `ArgusV4Portal.launch (via:_devBuy)` — the **v4 hookless** Portal. Added by
  `5efe9c0` (2026-09-06 21:13), which is **not** an ancestor of `3ab6929`.
  `5efe9c0` touched no `Makefile` line (`git show 5efe9c0 -- Makefile` matches
  no `expect-` line). It is the **42nd**.

So the pin has been one behind since `5efe9c0`, and `ArgusV4Portal` is the
contract that made it so.

---

## 3. WHEN THE BLINDNESS HAPPENED, AND WHAT THE PIN SAID ABOUT IT

`897df6a` moved the dev buy into `ArgusV4DevBuy`. The same commit deleted
`src/ArgusV4HookedLens.sol`. Neither touched a `Makefile` pin. The census of
the day, run in a clean worktree at each commit against a shared `lib/`:

| commit | date | contracts | paths | unexamined | pin | exit |
|---|---|---|---|---|---|---|
| `3ab6929` — pin set to 41 | 09-06 15:50 | 14 | 142 | **41** | 41 | **0** |
| `68e778b` — before the extraction | 09-06 22:59 | 15 | 160 | **43** | 41 | 2 |
| `897df6a` — the extraction | 09-06 23:04 | 14 | 151 | **42** | 41 | 2 |
| `8cf43c3` — `origin/arc-chain` today | 09-07 06:10 | 14 | 152 | **42** | 41 | 2 |

Outputs for the first three are committed beside this file.

**Nine paths left the census in one commit** — 160 → 151. All nine were the
dev buy: `launch (via:_devBuy)`, `_devBuy` ×3, `unlockCallback` ×5. They are
listed in `census-68e778b-before-extraction.txt` and absent from
`census-897df6a-after-extraction.txt`.

### 3.1 The pin's own diagnostic would have called it an improvement

The extraction moved the unexamined count **43 → 42**, i.e. *down*. The
refusal in `ordering-census.mjs` branches on direction:

```js
untested.length > Number(EXPECT_UNTESTED)
  ? "A path that used to be examined is not any more, or a new unexamined path was added..."
  : "The census can now see more than it could; update the number and the sentence that quotes it."
```

Had the pin been current at 43, the extraction would have printed the second
sentence. The instrument's report on being blinded is a line congratulating it
for seeing more. That is not the reason the pin failed here — it was already
stale in the other direction, so both readings printed the first sentence —
but it is a live property of the gate and it is why "just raise the number"
was the wrong move.

---

## 4. THE TWO FIXES, AND WHICH ONE MATTERS MORE

The reasoning is written into `ordering-census.mjs`'s header, per the brief.
Summarised:

* **(A) libraries as subjects** — discovery accepted `contract` only.
* **(B) libraries as call targets** — `internalCalls` matched an `Identifier`
  callee only, so `ArgusV4DevBuy.devBuy(...)` was not a call the census
  followed.

**(A) is the load-bearing one.** (B) produces exactly **one** row per call
site, so of the nine rows the extraction deleted it restores one; adding three
more sends inside the library would move nothing. (A) restores the other
eight and is the only one of the two under which the pinned counts respond to
an edit made *inside* a library.

**(B) is still necessary.** Without it the shipping Portal's `launch` has no
dev-buy row of any kind, while the hookless `ArgusV4Portal.launch
(via:_devBuy)` sits three lines above it in the same report. (B) is what makes
moving code into a library cost a visible path instead of silently deleting
one.

### 4.1 🔴 (A) done naively is worse than not doing it — measured

Deleting the `contractKind` filter and nothing else was tried first. It adds
8 rows and **cannot ever fire**, because Solidity forbids a non-constant state
variable in a library: `stateIds` is empty, every commit block is empty, and
RULE 1 has nothing to demand back.

The control was a `sweepRefund(mapping(address => uint256) storage owed, ...)`
planted in `ArgusV4DevBuy` — `owed[to] = 0`, then a send whose failure branch
parks, and no restore. The exact shape of the shipped v3 defect. Against the
filter-deletion alone the census said:

```
ok  R1  sweepRefund  lowlevel:call  SAFE (parks, and nothing was committed before the send)
```

Not a blind spot. **A positive verdict of safety on a planted defect.** So
(A) also required a state model: a library's mutable state is its functions'
`storage` **pointer parameters**, which under delegatecall address the
caller's storage and are the only thing library code can write.

`src/` holds exactly **one** storage-pointer parameter today —
`ArgusPortal._crossedBond(Launch storage l)` — and it is `view` and writes
nothing, which is why widening the state model moved no existing verdict.

---

## 5. WHAT THE FIXED INSTRUMENT REPORTS

```
contracts     : 14
libraries     : 7
paths total   : 161
UNTESTED      : 43 of 161
TOTAL VIOLATIONS: 0
exit 0
```

`evidence/census-library-blindspot/census-fixed.txt` / `.json`.

### 5.1 Every newly visible path, and why each is unexamined rather than a violation

Nine rows are new. One is on a pre-existing subject; eight are on a
newly-discovered one.

**Counting toward `--expect-untested` (41 → 43):**

| path | why UNEXAMINED, not a violation |
|---|---|
| `ArgusV4Portal.launch (via:_devBuy)` | Pre-existing blindness, problem 1. Added by `5efe9c0`. The `if (!ok)` lives inside `_devBuy`, so `launch` has no failure branch of its own to compare a commit block against. Identical in kind to the 41 already disclosed. |
| `ArgusV4HookedPortal.launch (via:ArgusV4DevBuy.devBuy)` | New from fix (B). Same reason: `devBuy` returns nothing, so the Portal cannot branch on it and the failure branch is on the far side of a delegatecall. |

**Not counting toward it — all eight are SAFE, and they raise `paths total`
152 → 161 instead:**

| path | verdict |
|---|---|
| `ArgusV4DevBuy.devBuy external:unlock` | SAFE (high-level external call; a failure reverts) |
| `ArgusV4DevBuy.devBuy external:safeTransfer` | SAFE (high-level external call; a failure reverts) |
| `ArgusV4DevBuy.devBuy lowlevel:call` | SAFE (failure reverts; `if (!ok) revert RefundFailed()`) |
| `ArgusV4DevBuy.unlockBody external:sync` | SAFE (high-level external call; a failure reverts) |
| `ArgusV4DevBuy.unlockBody external:safeTransfer` | SAFE (high-level external call; a failure reverts) |
| `ArgusV4DevBuy.unlockBody external:settle` | SAFE (high-level external call; a failure reverts) |
| `ArgusV4DevBuy.unlockBody external:take` | SAFE (high-level external call; a failure reverts) |
| `ArgusV4DevBuy._swap external:swap` | SAFE (high-level external call; a failure reverts) |

The remaining six libraries (`ArgusConstants`, `ArgusErrors`, `ArgusUnits`,
`ArgusV4HookFlags`, `ArgusV4Liquidity`, `TickMath`) reach no send at all and
each prints one line saying so. They contribute 0 paths and are covered by
`--expect-libraries 7`, not by the path count. **They still print a line**,
because "analysed, nothing to rule on" and "did not appear" are different
statements and the difference is this entire finding.

### 5.2 The pins are three, not two

`--expect-contracts` still counts **contracts only** and **stays at 14**.
`--expect-libraries 7` is its own number. They were not folded into one total
deliberately: a single total lets a library appear and a contract vanish in
the same commit and still print green — and holding the contracts pin fixed
across this change is the cheapest available evidence that adding library
coverage disturbed nothing that already worked.

---

## 6. PROOF THAT THE NEW COVERAGE FIRES

`tools/remediate-v4-token/prove-ordering-census.mjs`. Four library cases were
added; each is the positive control for one piece of the change. Every case
plants its mutant, rebuilds, runs the census, asserts the verdict *and the
text of the finding*, restores, and re-verifies the sha256 of every mutated
file against the pristine copy.

| case | plants | requires |
|---|---|---|
| **L1** | `sweepRefund(mapping storage owed, ...)` in `ArgusV4DevBuy`: commit, parking send, no restore | RED, RULE 1, saying `owed is NOT restored` |
| **L2** | a library `payOut` returning `bool`, called from `ArgusV4HookedPortal` inside `if (!...)` | RED, RULE 1, saying `mutantOwed is NOT restored` — the `via:` row must be **examined**, not merely disclosed |
| **L3** | the commit made **by** the library through a pointer the caller handed it | RED, RULE 1, saying `mutantOwed is NOT restored` — proves the argument-position mapping |
| **L4** | a comment-only edit inside the library | GREEN — the library rows are not offset-sensitive |

Result, `evidence/census-library-blindspot/prove-ordering-census-AFTER-11of11.txt`:

```
PASS  L1  expect RED   got RED    ArgusV4DevBuy.sweepRefund       [RULE 1] DEFECT (parks, and owed is NOT restored ...)
PASS  L2  expect RED   got RED    ArgusV4HookedPortal.mutantPay   [RULE 1] DEFECT (parks, and mutantOwed is NOT restored ...)
PASS  L3  expect RED   got RED    ArgusV4HookedPortal.mutantPay2  [RULE 1] DEFECT (parks, and mutantOwed is NOT restored ...)
PASS  L4  expect GREEN got GREEN
src/ verified byte-identical after every case
repo out/ verified untouched (harness built into .../out-census-prove)
11/11 cases behaved as required
```

`git status src/` is empty afterwards, checked independently of the harness.

### 6.1 🔴 The prover itself was dead, and that is a separate finding

`make prove` was **0/7 before this change**, and had been since the contract
count passed 10. `EXPECT_CONTRACTS` was hardcoded `"10"` in
`prove-ordering-census.mjs` while `make census` had moved to 14, so every case
ran a census that exited 2 before reporting anything:

```
FAIL  BASE  expect GREEN got ERROR(2)
FAIL  M1    expect RED   got RED-WRONG-REASON
... 0/7 cases behaved as required
```

Full output: `evidence/census-library-blindspot/prove-ordering-census-BEFORE-0of7.txt`.

Three defects fixed in the prover, each of which had made it harder to notice
the first:

1. **The pins are now parsed out of `./Makefile`** rather than retyped. The
   gate and its prover are now physically incapable of disagreeing.
2. **`RED-WRONG-REASON` was disguising a refusal as a wrong answer.** The
   `mustSay` check ran before the exit code was consulted, so four of the seven
   lines read "RED, but not for the right reason", which says the census fired
   and named the wrong field. It never fired at all. The error check now comes
   first and prints the refusal.
3. **The stale-`.mutbak` scan was not recursive** — it read only the top level
   of `src/`, so `src/libraries/ArgusV4DevBuy.sol.mutbak` was exactly the leak
   it exists to catch and exactly the leak it could not see. A guard that stops
   covering the files added after it was written is the same class of dead
   instrument as the blind spot this whole document is about.

The prover also now builds into `out-census-prove/` via
`tools/lib/private-artifacts.mjs` instead of the shared `out/`, and asserts
the repo's own `out/` is untouched at the end.

⚠️ **That assertion was itself wrong on its first run and the check caught
it.** `dirFingerprint` hashes each file's *path*, so a relative root can never
match `repoOutUntouched`, which resolves. It reported `ISOLATION FAILED` on a
run that had leaked nothing. Fixed by passing `REPO_OUT`; independently
confirmed by comparing `out/ArgusV4DevBuy.sol/ArgusV4DevBuy.json`'s sha256
across the run (`29bf9505df4e1f77` both sides).

---

## 7. PROOF THAT NOTHING THAT ALREADY WORKED WAS WEAKENED

The `--json` output of the baseline and of the fixed instrument, compared row
by row on the key `(contract, rule, fn, sendKind, marker, sendAt)`:

```
baseline rows: 152   fixed rows: 161
CHANGED verdicts on rows present in both  : 0
REMOVED rows                              : 0
ADDED rows on the 14 pre-existing subjects: 1
ADDED rows on newly-discovered subjects   : 8
```

The single added row on a pre-existing subject is the one the whole exercise
is about:

```
ArgusV4HookedPortal | 1 | launch | via:ArgusV4DevBuy.devBuy | @39180
  -> UNTESTED (low-level send whose success is never read)
```

**Zero verdicts moved. Zero rows disappeared.** `--expect-contracts` stayed at
14 across the change, which is the same claim enforced by the gate rather than
asserted here.

---

## 8. `make verify`, END TO END

```
$ make verify          # anchors census test
  157 anchors  TOTAL, across 4 manifests
  all 157 anchors occur exactly once.
  contracts : 14   libraries : 7
  161 paths total, UNTESTED 43 of 161, TOTAL VIOLATIONS: 0
  Ran 41 test suites in 11.09s: 579 tests passed, 0 failed, 0 skipped (579 total)
EXIT 0
```

It reaches `forge test` and `forge test` is green: **579 passed, 0 failed, 0
skipped, 41 suites.** That is the unit tree only — `make test` is
`--no-match-path 'test/fork/*'`, so the fork suites did not run here and no
claim is made about them.

---

## 9. WHAT WAS NOT DONE, AND WHY

* **`src/` was not touched.** The whole change is instrument work: the census,
  its prover, the `Makefile` pins, and this file. `git status` shows no source
  file modified, and the prover verifies `src/` byte-identical after every
  mutation.
* **`src/ArgusV4RewardTracker.sol:136` is now stale** — it says
  `prove-ordering-census.mjs` runs "seven cases"; it runs eleven. Reported, not
  fixed, because fixing it means editing `src/`. It is a comment, so nothing
  computes from it.
* **`SafeERC20` and everything else under `lib/` is still out of scope.** The
  library map is built from `src/` only, so `IERC20(token).safeTransfer(...)`
  keeps its existing `external:safeTransfer` classification. Widening to
  vendored code would re-verdict 40+ existing rows; that is a different change.
* **The `via:` limit is not closed and this does not close it.** A `via:Lib.f`
  row is UNTESTED whenever the caller does not branch on a result, which is
  both shipped call sites. That is the same disclosed limit the other 41
  carry — the failure branch is on the far side of the call — and it is why
  the count went to 43 rather than staying at 41 with two new verdicts.
* **The storage-pointer machinery has n = 0 real instances.** No library under
  `src/` takes a storage pointer today. It is carried by L1/L3 in the prover
  and by nothing else, and that is stated rather than glossed.

---

## 10. VERIFIED FROM THE COMMITTED TREE, NOT THE WORKING TREE

`af9fa26` was checked out into a fresh worktree with its own copy of `lib/`,
and both gates were run there.

```
$ make verify        # from a clean checkout of af9fa26
  157 anchors, all occur exactly once
  contracts : 14   libraries : 7
  161 paths, UNTESTED 43 of 161, TOTAL VIOLATIONS: 0
  Ran 41 test suites in 13.51s: 579 tests passed, 0 failed, 0 skipped
EXIT 0

$ make prove         # from the same clean checkout
   5/5  cases proved the isolation      (prove-private-artifacts)
  11/11 cases behaved as required       (prove-ordering-census)
  12/12 cases behaved as required       (prove-tests-go-red)
  src/ verified byte-identical after every case
  repo out/ verified untouched
EXIT 0
```

Outputs: `make-verify-clean-checkout-af9fa26.txt`,
`make-prove-clean-checkout-af9fa26.txt`.

Re-run at `02f7fa5` (this branch head, which edits a `Makefile` COMMENT and so
could in principle have broken the census prover, since that prover now parses
its pins out of this file): `make verify` exit 0 with the same
14 / 7 / 161 / 43 / 0 and 579 tests, and `prove-ordering-census.mjs` 11/11
reporting `pins read from ./Makefile: --expect-contracts 14 --expect-libraries
7`. Output: `make-verify-clean-checkout-02f7fa5.txt`.

**`make prove` did not exit 0 before this change** — the census prover was
0/7, so the target failed. It exits 0 now.

⚠️ **The first attempt at this check was invalid and is recorded rather than
quietly redone.** The worktree's `lib/` was a symlink to the main tree's, and
`forge` resolved the OpenZeppelin remapping through it into a doubled
`contracts/contracts/` path — so `make verify` exited 2 on a `ParserError`
that had nothing to do with the commit. The census stage itself was already
green in that run (`14 / 7 / 161 / 43 / 0`) because its remapping resolves
differently. Re-run with a real copy of `lib/`, it is exit 0. A harness
artifact that lands on the same line as a real failure is worth writing down.
