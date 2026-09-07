# Closing pass — the `strandedSince` chain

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


**Branch:** `close/stranded-since`, cut from `remediate/stranded-since` (`09c0b82`).
**Subject:** V-1, the one defect the verification left open, plus the eight lows. Nothing else in the
chain was re-litigated — the verification confirmed the `foundry.toml` change is inert under
byte-identical bytecode, the audit's instrument is intact under four reconstructions, all fifteen
mutant kills reproduce by name, and the layout is identical across all three trees. None of that was
re-run for its own sake.
**Chain touched:** none. Read-only RPC (`https://rpc.arc-scan.org`, Arc mainnet 5042) for the fork
suite, single-threaded. Nothing deployed, no transaction sent, no key used.
**Toolchain:** forge 1.7.1, solc 0.8.24, cancun, optimizer 200 — the committed `foundry.toml`,
unchanged by this pass.

| stage | branch | commit |
|---|---|---|
| the change | `fix/stranded-since` | `f7af48e` |
| the audit | `audit/stranded-since-fix` | `9bdb48c` |
| the repair | `remediate/stranded-since` | `09c0b82` |
| the verification | `verify/stranded-since` | `1bc7a4d` |
| this pass | `close/stranded-since` | this commit |

## Verdict in one line

**CLEAR TO SHIP.** V-1 is closed by making the natspec's claim TRUE rather than by hedging it: the
value-site scan now matches the call opcode instead of a binding form and **all eight spellings of
the defect are red where two were before**. What a lexical scan cannot reach — path-insensitivity —
is stated as a live gap and **committed as a running mutant that still passes**, so the residual has
an instrument rather than a sentence. Eight lows disposed of, six fixed, two logged. Unit
**455 → 457**, fork **266** unchanged, `src/` comment-only with a byte-identical executable body.

---

## 1. V-1 — the remedy, and why this one

### 1.1 The evasion, reproduced first

Before writing a word about the bound, the construction the verification described was rebuilt and
run: an internal helper reached from `syncPool()`, no new selector, whose outbound value call is
written `if iszero(call(gas(), user, amountNative18, 0, 0, 0, 0)) { revert(0, 0) }`. Value leaves,
`_clearStranded` is never called — the F-1 defect fully restored.

```
=== mutant applied: 83c56383…bcc14b -> 47896d38…36467e ===
Ran 23 test suites: 455 tests passed, 0 failed, 0 skipped (455 total tests)
=== restored, sha256 verified: 83c56383…bcc14b ===
```

**455 of 455 green with the marker defect present.** Confirmed before anything was edited.

### 1.2 Then it was measured properly, and V-1 understates the defect

The verification named one evading shape. **Eight spellings of the same defect were built and run
against the shipped scan. It caught two.**

| shape | what it is | scan as shipped at `09c0b82` |
|---|---|---|
| `asm_assign` | `ok := call(...)` | **caught** |
| `hl_value_first` | `.call{value: v}("")` | **caught** |
| `asm_iszero` | `if iszero(call(...))` | evades |
| `asm_pop` | `pop(call(...))` | evades |
| `asm_callcode` | `pop(callcode(...))` | evades |
| `asm_space` | `call (` — a space before the paren | evades |
| **`hl_gas_first`** | **`.call{gas: gasleft(), value: v}("")`** | **evades** |
| **`hl_multiline`** | **`.call{` / `value: v` / `}("")` over three lines** | **evades** |

**Two of the six evasions contain no assembly at all.** That matters for how the old natspec read: it
said the scan matches both forms "which is why this matches both forms rather than only
`.call{value:`", implying high-level was covered. It was not. `hl_gas_first` is what an author writes
when they want to bound a payout's gas — in a payout function, the likeliest variation there is.

**And the residual sentence was wrong in the other direction too.** It named "a SECOND value call
added inside a function that already clears" as what nothing catches. Added to `claim`:

```
[FAIL: the number of outbound value-call sites in this file changed: 5 != 4]
                                        test_fix_docstring_everyValueBearingCallSiteAlsoClears
```

Caught, by the site-count tripwire. Both halves of the two sentences at `src/:270-274` were false —
the first overstating coverage, the second understating it.

*(That mutant also reddened `test_hazard46_conservationAcrossTheFixedLifecycle`, because it really
does send 1 wei away. That is a behavioural consequence of the fixture, not the instrument firing;
the instrument fired on the count.)*

### 1.3 The choice: (a) AND (b). (c) is rejected on evidence

**(c) — "stop making natspec claim test coverage at all" — has already been tried in this repository
and it failed.** The same false claim was sitting in the test file, at
`ArgusStrandedSinceFix.t.sol:854-858`: *"The second is closed below by asserting the alternatives are
absent from the file entirely."* That is the location (c) proposes as the fix — one line from the
assertions, where a reader is supposedly one step from checking it — and it was false there anyway,
and **more** dangerous there, because it reads as an authoritative statement about the code
immediately beneath it. A comment does not become falsifiable by changing which file it lives in.
That is a measurement, not a preference: the fifth instance and the test-file copy are the same
sentence in two places, and both rotted. (c) would also delete the one convention in this file that
has actually caught things — *an invariant sentence names the test that proves it* — leaving a
natspec that describes code and asserts nothing checkable.

**(b) alone was already tried, one round ago, and is why this branch exists.** The remediation
rejected a bare "this test does not enumerate; be careful" on the grounds that it is *"the same
instrument that failed three times already in this program."* That reasoning was correct and V-1
proves it: the carefully hedged replacement was itself a false completeness claim within a single
round. A sentence has no failure mode. It cannot go red.

**(a) is the only option that discharges the file's own stated rule.** Widening the scan converts the
claim into an invariant that a test enforces, and the margin is not marginal: **2 of 8 → 8 of 8.**
Five instances of this defect class say the same thing — every one of the five was a sentence with no
enforcing test, and every one was found by a human reading, never by a test failing.

**(b) is still required for whatever (a) cannot reach, and §1.5 shows that is not empty.** They are
not exclusive and both were done.

### 1.4 What (a) actually changed

`test_fix_docstring_everyValueBearingCallSiteAlsoClears`, four changes, each with a demonstrated red:

1. **Opcode-token matching instead of binding forms.** `call(` and `callcode(` wherever they appear
   as an opcode token — preceding character not an identifier character or a dot — however the result
   is consumed. High-level: a line carrying both `.call{` and `value:`, in either option order.
   *The boundary rule has a standing live negative control:* the two `token.staticcall(` lines at
   `src/:448` and `:468` are in shipped source and must **not** match. They do not, on every run.
2. **The two shapes a line-based matcher structurally cannot model are REFUSED, not missed** — a
   `.call{` whose option block does not close on its own line, and a space before an opcode's paren.
   Same technique as the four pre-existing absence assertions. Without these, widening just moves the
   blind spot somewhere quieter.
3. **The inheritance line is pinned.** The scan reads one file; a payout could arrive in a base
   contract. Tested for real — a `PayoutBase` in its own `src/PayoutBase.sol`, inherited, reached from
   `syncPool()`, marker never cleared → `[FAIL: the inheritance list moved - a base contract is
   outside this scan's field of view; scan it, then re-pin this line]`.
4. **The reverse set assertion:** every function that calls `_clearStranded` must also make a value
   call, and both counts are pinned at 4. This is what kills a naive dead clear (§1.5).

**Result — the same battery against the widened scan:**

| shape | before | after |
|---|---|---|
| `asm_assign`, `hl_value_first` | caught | **red** (property) |
| `asm_iszero`, `asm_pop`, `asm_callcode` | evades | **red** (property) |
| `hl_gas_first` | evades | **red** (property) |
| `asm_space`, `asm_callcode_space` | evades | **red** (refused by name) |
| `hl_multiline` | evades | **red** (refused by name) |

**Eight of eight**, plus `asm_callcode_space` added during the pass = nine spellings, all red.
Committed as `tools/mutate/mutants/payout_shape.py`. Suite green unmutated throughout.

### 1.5 Then the widened scan was attacked, and something survived

A widened matcher nobody has attacked is the same defect with more characters, so three further
shapes were built against the **new** rules, aimed at the seam a lexical scan cannot close: it is
**function-granular, not path-granular.** It asks whether a paying function *contains* a clear. It
cannot ask whether the clear is on the path the value took.

| shape | construction | full unit suite |
|---|---|---|
| **9. `dead_clear_listed`** | `claim`'s payout moves into a helper whose clear sits on the zero-amount branch; counts held at 4 | **scan PASSES.** 10 other tests red — the behavioural enumeration first (`[FAIL: path 1 claim: 1 != 0]`), because `claim` is a *listed* path |
| **10. `dead_clear_rerouted`** | same dead clear, hidden payout hung off `syncPool()` (unlisted), `claimTo`'s call rerouted to hold the count | **455 of 455 GREEN.** Killed only after the reverse set assertion was added: `[FAIL: claimTo calls _clearStranded but makes no outbound value call…]` |
| **11. `parameterised_clear`** | the clear sits behind a `bool`: `true` from `claim` so every driven path still clears, `false` from a hidden path. Both sets stay equal at 4, every count holds | **455 of 455 GREEN — IT SURVIVES EVERYTHING** |

**Shape 11 is the residual and it is real.** Value leaves, the marker is never cleared, and the
census, the scan and the behavioural enumeration all pass. Closing it needs dataflow analysis, which
a Solidity string scan over one file cannot do.

**So (b) applies to exactly that, and it is written as a live gap in three places** — the
`{strandedSince}` natspec, `STRANDED_SINCE_FIX.md` §8, `STRANDED_SINCE_REMEDIATION.md` §15 — **and,
more importantly, it is committed as `tools/mutate/mutants/path_insensitive_clear.py`.** A sentence
about a gap goes stale silently. A mutant that still passes does not: if a future change narrows the
residual, that mutant goes red and says so. That is this remediation's own argument for (a), applied
to the part of the problem (a) could not solve.

**Named as unmeasured:** `_isCommentLine` skips any line whose first non-blank character is `*`, so a
code line beginning with `*` is invisible to the scan. **I could not construct a compiling exploit** —
both matched forms require the opcode token or `.call{`+`value:` to sit on a line that cannot begin
with `*` in either Solidity or Yul grammar. That is *not constructed*, which is not the same as
*closed*, and it is recorded as unproven in both directions. Likewise `create`/`create2` carrying
value are unmodelled and were not constructed; their recipient is a fresh address, which makes them
an implausible payout route to an existing holder, not an impossible one.

### 1.6 What changed in `src/`, and it is comments

`src/ArgusDividendTracker.sol:270-274` — the two false sentences are gone. The replacement is the
**third** version of that paragraph and it says so, states per-bullet what each of the three
instruments catches with the runnable mutant beside it, and ends on the path-insensitivity gap rather
than on a complete-sounding list. It does not claim anything a mutant did not demonstrate here.

---

## 2. The eight lows

| # | disposition |
|---|---|
| **V-2** | **FIXED, and the class closed by exhaustion rather than sampling.** |
| **V-3** | **FIXED**, both cliffs re-measured here. |
| **V-4** | **FIXED**, transcript re-run here. |
| **V-5** | **FIXED** — one labelling clause. |
| **V-6** | **FIXED** — "Six tests added" → seven. |
| **V-7** | **FIXED** — scope call reversed deliberately, argued below. |
| **V-8** | **FIXED** — `ARC_V4_NOTES.md` now carries the porter's three items. |
| **V-9** | **FIXED** — the provenance sentence, corrected and the correction explained. |
| **F-10** | **CONFIRMED still logged**, and now reaches the porter. |

### V-2 — a sixth M2-class mutant survives

**Killed, and then the class was actually closed.** V-6a (the fold branch also clearing
`msg.sender`) reproduces here and is now dead by name:

```
[FAIL: the fold cleared the CALLER's marker: 0 != 1]  test_f5_theFoldClearsOnlyTheHolderNotTheCaller
```

**Then a seventh was constructed, as required, and it survived** — `reclaimStranded`'s
*successful-payout* branch also clearing the caller: **456 passed, 0 failed.** So the class was still
not closed after killing the sixth.

**The class is enumerable, which is why it can be closed properly rather than sampled.** `_clearStranded`
has exactly **five** call sites — `claim`, `claimTo`, both branches of `reclaimStranded`, `_withdrawFor` —
and that count is asserted by the value-site scan itself. Two were covered, one more by
`test_hazard41_claimToDoesNotTouchTheDestinationsMarker`, **two were not.** Both are now covered, each
with a demonstrated red:

```
[FAIL: the successful probe cleared the CALLER's marker: 0 != 1]
                                     test_f5_theSuccessfulProbeClearsOnlyTheHolderNotTheCaller
```

**Reporting the margin:** the remediation said killing five mutants made its sentence "true of the
classes". Five mutants is a sample of an infinite space; **five sites is the class.** It is now
5 of 5, and anyone can re-check that by counting call sites — which is a different kind of claim from
"we killed the mutants we thought of". `STRANDED_SINCE_REMEDIATION.md` §4 rewritten to say so.

### V-3 — a typical-case cliff joined to a worst-case margin by a "so"

**Fixed, and both cliffs re-derived on this branch's source** rather than inherited (`MAX_BATCH`
transiently 5,000, restore-verified):

```
(e) TYPICAL:    largest batch that fits 30M: 345   first that does not: 350, at 30,433,334
(f) WORST CASE: largest batch that fits 30M: 330   first that does not: 335, at 30,321,524
```

The clause said "at the ceiling" and then quoted **345**, the *typical-recipient* cliff, while
**1.65×** is 330/200 — the worst case. The natspec now names each cliff with the route that produced
it: **330 worst case → 1.65× at `MAX_BATCH` = 200**, **345 typical → 1.725×**, both
`{ArgusBatchGasCeilingTest}`, and both explicitly properties of a transiently raised `MAX_BATCH`
rather than of a contract that reverts `BatchTooLarge` above 200. The mid-sentence line-break
artefact at `:321-322` is gone with it.

### V-4 — the F-9 transcript is claimed re-runnable and is not

**Fixed, re-run here rather than corrected on paper.** Committed tree, this branch:

```
src/ArgusDividendTracker.sol: 2 assignment sites -> [(599, 'CLEAR'), (988, 'SET')]
```

**Not 508/897 as shipped, and not 545/934 as the verification measured at `09c0b82`** — the numbers
move every time a comment above them moves, and this pass added 69 comment lines. So the correction
is not a new pair of integers, which would rot the same way; it is a clause saying **only the pair
(one CLEAR, one SET) is the claim, and the line numbers are `f7af48e`'s.** Both positive controls
re-derived here at their own shifted lines: `heldSince` **2 SET / 2 CLEAR** (`:647`, `:662`, `:726`,
`:1034`), `_excluded` **6 SET / 0 CLEAR**. The label point is confirmed too — run without the
optional third `[label]` argument, the tag printed is the file path, so the quoted `DEFECTIVE
f4fa945:` / `FIXED:` labels cannot have come from the quoted command lines.

### V-5 — transcripts quote an intermediate suite size, unlabelled

**Fixed with a labelling clause**, not by re-numbering: 433 = 421 + 12 is a real mid-branch state and
rewriting it would falsify the transcripts. The clause states the arithmetic, notes the verification
re-ran all six failures at 455 with the same names and messages, and records that the same suite is
**457** here.

### V-6 — "Six tests added" over a seven-row table

**Fixed.** Seven. The 12 used everywhere else (7 + 4 + 1) was already right, so nothing downstream
moves.

### V-7 — `MAX_BATCH`'s natspec still says "Measured worst case is ~85k"

**Fixed, reversing the earlier scope call deliberately.** "Pre-existing and disclosed" stops being a
reason the second time a verification pass has to write it down — a figure *below* the measured worst
case, under the word **Measured**, in shipped source, is F-3's exact shape in the file that has
already carried three false natspec sentences. Re-measured here, not copied:

```
(c) 200 stipend-eating contracts, MARKED  <-- CEILING: 18114739
    per holder: 90573      share of a 30M block, x1000: 60382
    MEASURED distributeDividend(200) gas: 16606195   DELTA total: 449622
```

The natspec now carries ~~**90,573 / 18,114,739 / 60.38%**~~ - since 2026-09-07 a band, **17,554,739 to 18,114,739 / 58.52% to 60.38%** - with `{ArgusBatchGasCeilingTest}` named, the
cheap end (**16,606,195** for 200 cold EOAs, `{ArgusBatchGasProbeTest}`) so the range is visible, and
a record of what it used to say. Comment-only, like everything else in `src/` on this chain.

### V-8 — `ARC_V4_NOTES.md` is stale and F-10 does not reach the porter

**Fixed.** The `[BLOCKED]` entry stays blocked — on a *different* reason, stated — and now carries the
three things a porter needs and could not previously find: **F-10 unfixed with its demonstrating test
named**, **the path-insensitivity residual with the mutant to run**, and **the n = 0 bound**. It
points at all five reports and at both mutant batteries, with the instruction to run them rather than
read the comments.

### V-9 — the pre-fix column was not produced by "running the same file"

**Fixed, and the correction says what actually happened.** The same file does not run on `f4fa945`:
`test_ceiling_c` and `test_ceiling_d` assert post-fix premises that *are* the fix, giving 5 passed /
2 failed. The `(c)` column required removing `test_ceiling_c`'s post-fix premise line, which sits
*above* the measurement, so **16,755,717 is right and unaffected** — the figure was never in doubt,
the sentence describing its provenance was. `(a)` 16,958,567 and `(b)` 16,754,760 do come from the
file unmodified.

### F-10 — confirmed still logged, and out of scope

**Read, not assumed.** `STRANDED_SINCE_FIX.md` §9, under *"Open, and none of it is in scope here"*,
carries the mechanism, the demonstrating test (`test_auditB2_aDrivableHolderIsDrainableByAnyone`,
committed and green), the fact that it predates the change, and the instruction to decide it on a v4
port. It remains out of scope here — it is a property of `claimTo`'s design, not of the marker, on a
branch whose only production edit is comments. **It now also appears in `ARC_V4_NOTES.md`**, which is
the file the remediation itself names as the porter's entry point and was the one place it was
missing.

---

## 3. Integrity

### 3.1 `src/` is comment-only against `fix/stranded-since`

```
$ git diff --numstat f7af48e -- contracts-ark/src/
130     27      contracts-ark/src/ArgusDividendTracker.sol

$ git diff -U0 f7af48e -- contracts-ark/src/ | (strip +/-, strip indent, drop ///, //, *, /*, */, blank)
non-comment, non-blank changed lines: 0
```

**Twelve of the thirteen files under `src/` are byte-identical** to the hashes the verification
recorded. The thirteenth:

```
5925559db507080b3cf8e23006a000b065c739b7fe329513a416b51ea0a3eeac  src/ArgusDividendTracker.sol
```

### 3.2 The runtime executable body is byte-identical

Clean `forge build --force` of this branch and of an `f7af48e` worktree carrying the identical
`foundry.toml` and `lib/`:

```
runtime bytes:            7616   vs   7616
first differing offset:   7573        differing bytes: 32
CBOR trailer len:         53      =>  code body 7563
EXECUTABLE BODIES IDENTICAL: True  (7563 vs 7563)
EIP-170 headroom:         16960
```

The 32 differing bytes are the IPFS/CBOR metadata hash, which must change when the source text does.
**This is also why the gas figures could not have moved** — but they were re-measured anyway (§2).

### 3.3 Storage layout — 17 entries, re-derived against both ancestors

`forge inspect ArgusDividendTracker storageLayout` on three clean trees, compared on
`(slot, offset, type, label)` for every entry **and** the full `types` dictionary:

```
close/stranded-since   entries=17  slots_used=14  sha256=65b6710eb7027026…
fix f7af48e            entries=17  slots_used=14  sha256=65b6710eb7027026…
pre-fix f4fa945        entries=17  slots_used=14  sha256=65b6710eb7027026…
close == f7af48e : True        close == f4fa945 : True
```

| slot | off | label | type |
|---|---|---|---|
| 0 | 0 / 20 | `token` / `minimumShareBalance` | `t_address` / `t_uint96` |
| 1 | 0 / 20 / 21 | `taxProcessor` / `_initialized` / `heldSince` | `t_address` / `t_bool` / `t_uint64` |
| 2 | 0 | `totalSupplyCache` | `t_uint256` |
| 3 | 0 | `mainPool` | `t_address` |
| 4 | 0 | `accPerShareX128` | `t_uint256` |
| 5 | 0 | `totalShares` | `t_uint256` |
| 6 | 0 | `heldNative18` | `t_uint256` |
| 7 | 0 | `totalDepositedNative18` | `t_uint256` |
| 8 | 0 | `totalPaidNative18` | `t_uint256` |
| 9 | 0 | `pending` | `t_mapping(t_address,t_uint256)` |
| **10** | 0 | **`strandedSince`** | **`t_mapping(t_address,t_uint64)`** |
| 11 | 0 | `_share` | `t_mapping(t_address,t_uint256)` |
| 12 | 0 | `_debtX128` | `t_mapping(t_address,t_uint256)` |
| 13 | 0 | `_excluded` | `t_mapping(t_address,t_bool)` |

### 3.4 Nothing was lost from the tests

Every non-comment line this pass **deleted** from `test/`, in full:

```
string[] memory lines = vm.split(vm.readFile("src/ArgusDividendTracker.sol"), "\n");
if (vm.contains(line, ".call{value:") || vm.contains(line, ":= call(")) {
```

Both replaced, both strengthenings: the first split so `src` could be reused for the base-list pin,
the second by opcode-token matching. **No assertion was removed, weakened, or made unreachable.**
The one line matching `assert|vm.expect|require` that was deleted is a *comment* — the false sentence
V-1 named. 15 assertion-bearing lines added.

### 3.5 Gates

| gate | at `09c0b82` | here |
|---|---|---|
| `forge build` | exit 0 | **exit 0** |
| unit, `--no-match-path 'test/fork/*'` | 455 / 23 suites, 0 failed | **457 / 23 suites, 0 failed, 0 skipped** |
| fork, `--threads 1`, live Arc 5042 read-only | 266 / 48 suites, 0 failed | **266 / 48 suites, 0 failed, 0 skipped** (36.9 s) |

**+2 tests**, both cross-address F-5 siblings, both with demonstrated reds. Every widened or added
assertion in this pass was made to go red before it was believed.

### 3.6 Mutants

**32 mutations were applied to `src/ArgusDividendTracker.sol` and 32 restores verified** — 31 through
`tools/mutate/mutate.sh`, which refuses to exit 0 unless the file hashes back, and one cross-file base
contract applied and restored by hand with the hash checked. Counted, not estimated: 1 + 8 (first
battery) + 1 (second value call) + 8 (battery re-run against the widened scan) + 1
(`asm_callcode_space`) + 1 (in-file base) + 1 (cross-file base, manual) + 1 + 1 + 1 + 1 (shapes 9-11,
shape 10 twice) + 3 (committed battery) + 1 (V-6a) + 2 (the seventh, before and after A-M7) + 1
(`MAX_BATCH` → 5,000 for the cliff re-derivation). The pristine hash was `83c56383…bcc14b` before the
natspec edit and `5925559d…a3eeac` after; every restore returned the value in force at the time.
`src/PayoutBase.sol` was removed and `git status` shows no residue: the working tree contains the six
intended file edits and the two new mutant scripts, and nothing else.

Two batteries are now committed so the residual is runnable rather than described:

- `tools/mutate/mutants/payout_shape.py` — nine spellings of one payout defect, all red.
- `tools/mutate/mutants/path_insensitive_clear.py` — three path-insensitivity attacks; the third
  **still passes**, deliberately, and its header records what each one measured.

---

## 4. Named as unmeasured

- **Shape 11 is the live residual.** A parameterised clear defeats every instrument in this repository.
  Committed, passing, and stated in three documents. Not closed.
- **The `*`-prefixed-line blind spot in `_isCommentLine` is unproven in both directions.** A compiling
  exploit was attempted and not achieved; that is not the same as closed.
- **`create` / `create2` carrying value are unmodelled and were not constructed.**
- **The audit instrument still has no git baseline.** The verification reconstructed it four ways and
  found nothing weakened; this pass did not revisit it and inherits that bound, including that an
  assertion deleted from `test_auditC2c` would be undetectable.
- **The audit's five §F negatives were not re-run here**, as neither the remediation nor the
  verification re-ran them.
- **Nothing here has ever run against real value.** No `ArgusDividendTracker` clone has ever existed
  on Arc — the only Argus-family token launched at `dividendBps = 0` — so no path in this file has
  executed on chain, before or after the fix. **That is the bound on every claim in all six documents.**
