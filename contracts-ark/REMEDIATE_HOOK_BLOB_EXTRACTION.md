# REMEDIATION — `feat/portal-hook-blob-extraction`

**Branch:** `remediate/portal-hook-blob-extraction`, off `feat/portal-hook-blob-extraction` at `ed6296b`. **Not pushed.**
**Answers:** `AUDIT_HOOK_BLOB_EXTRACTION.md` on `audit/portal-hook-blob-extraction` (`45700e1`).
**Scope used:** `src/` (natspec only — see §0.1), `test/`, `tools/`, `Makefile`, `*.md`.
**No broadcast, no deploy, no key.** Chain 5042 was read by fork tests and never written.

**Every number below was produced by a run in this session.** Where an instrument
of mine was wrong first, §7 says so — there are four, and one of them produced a
false finding I nearly reported.

---

## 0. WHAT CHANGED, AND THE ONE THING THAT DID NOT

| | |
|---|---|
| **`src/` non-comment lines changed** | **ZERO.** `git diff ed6296b -- src/` with `///` lines filtered is empty. |
| `ArgusV4TaxHook` creation code | **byte-identical**, all three hashes unchanged ⇒ **no hook address moves** |
| `ArgusV4HookedPortal` | creation 26,280 → 26,280, deployed 17,594 → 17,594; **all three hashes move at identical length** (metadata only) |
| unit suite | 614 → **619 executed, 0 failed** |
| fork suite | 896/9 → **898/9** — the same nine, byte-identical messages (§6) |
| `make anchors` | 4 of 170 rotted, exit 1 → **184 anchors + 307 verdicts, all resolve, exit 0** |
| `prove-blob-mutants.mjs` | 7 cases, in no make target → **12 cases, in `make prove`, 12/12, 79 s** |

### 0.1 The one `src/` edit, and what it costs

F-6 is a natspec correction, so it touches `src/ArgusV4HookedPortal.sol`. Measured
before and after, because a comment in this tree is not free:

```
                      creation                  deployed                  metadata
ArgusV4HookedPortal   26280 85b37a88->7e48473d  17594 bec6b293->1b50cc82  1557cc01->7fd2a1ac
ArgusV4TaxHook         6109 fccd093a->fccd093a   5206 fb08dac3->fb08dac3  2c53ee56->2c53ee56
DeployArgusV4Hooked  140433 7545af3a->f38aeb92 140385 1f08278d->716baef3  bedd18ff->b31af799
```

> ⚠️ **TRANSCRIPT, LEFT AS PRINTED.** `ArgusV4TaxHook`'s `6109`/`5206` are that
> run's lengths; on `arc-chain` today the hook measures **6,078** creation and
> **5,175** runtime. The finding this block carries — *identical on all three
> fingerprints, so no mined salt moves* — is untouched by that, because it is a
> statement about the two SIDES of one run, not about the absolute numbers.

**The hook is byte-identical on all three, so every mined salt and every hook
address is untouched** — which is the property `HookCreationCodePin` exists to
protect, and it stays green. The Portal and the deploy script move at **identical
byte length**, which is the metadata-only signature the audit's own positive
control demonstrated (§1 of the audit: sixteen contracts moving on one appended
comment, every one at an identical length).

**Consequence to state plainly:** the audit's 48-of-51 fingerprint no longer holds
byte-for-byte against this tree. It holds against `ed6296b`. Three contracts moved
relative to that, all three accounted for above, and the hook is not one of them.

---

## 1. F-1 — THE FIVE SURVIVING MUTANTS

### 1.1 Reproduced first, on the pre-remediation tree

Guard (1) neutered to `if (false)` in a throwaway clone of `ed6296b`, full
non-fork suite:

```
=== confirm MA1 still applied ===
1
=== full unit suite WITH MA1 ===
Ran 47 test suites: 614 tests passed, 0 failed, 0 skipped (614 total tests)
```

**The audit's headline is confirmed independently.** 614 tests **executed** — the
runner's count is what ran, not what is written — and nothing notices that the
store's content check is gone.

### 1.2 The measurement that changed the shape of the fix

Before writing anything, the same mutated clone was handed to the prover the
audit says nobody runs:

```
[MB4] the store stub copies from offset 11 instead of 10 ...
  WEAK: none of the expected messages appeared: HookStoreMalformed
[MB5] the STOP prefix replaced with INVALID (0xFE) ...
  WEAK: setUp did not fail - the constructor accepted the mutant; ...
[MB6] ...
  ANCHOR FAILED: MUTANT NOT APPLIED: anchor matched 0 times, expected 1
4/7 cases proved the guard
```

**MA1 already dies in `prove-blob-mutants.mjs`.** It survives *the committed test
suite*; it does not survive the instrument that was in no make target. MB5's line
is the clearest statement of the defect the guard prevents: *"the constructor
accepted the mutant"* — a `0xFE`-prefixed store deploys and is recorded.

So F-1 and F-2 are one finding wearing two hats, and the fix is layered.

### 1.3 Why no ordinary test can close it — measured, not asserted

The guards fire only on a store whose contents are not
`0x00 ++ type(ArgusV4TaxHook).creationCode`. **No constructor argument influences
those bytes**, `_deployHookStore`/`_readHookCode` are `private`, and the hook's
creation code is a compile-time constant. `MA3` — both guards deleted — therefore
changes **no observable behaviour of a correctly-compiled Portal**, which is why
it is invisible to 619 tests and would be invisible to 6,190.

**One of the three refusals is an exception, and it is now exercised for real.**
`_deployHookStore` uses plain `CREATE`, so under EIP-684 an occupied store slot
makes `create` return zero rather than revert:

```
[PASS] test_S1_anOccupiedStoreSlotIsRefusedByName
  predicted portal 0x2e234DAe75C793f67A35089C9d99245E1C58470b
  predicted store  0xffD4505B3452Dc22f8473616d50503bA9E1710Ac
[PASS] test_S1_control_withTheSlotFreeTheSamePortalConstructs
```

`HookStoreDeployFailed` was referenced by **nothing** outside `src/` — not a test,
not a manifest. It now has a behavioural witness, with the control that the same
Portal constructs when the slot is free and lands at the address `test_S1` etched
against.

### 1.4 The three instruments, and each one's blind spot

`test/PortalHookStoreGuards.t.sol` (new, 5 tests, in `make test`):

* `test_S1` + control — behavioural, above.
* `test_S2` — a **source pin**: the four refusal lines occur exactly once in
  `src/ArgusV4HookedPortal.sol`. All four counts are logged *before* any is
  asserted, so a two-guard deletion is distinguishable in the log from a
  one-guard deletion (`assertEq` reverts, so the first failure ends the test).
* `test_S2_control` — the scanner counts 0, 1 and 2 on constructed haystacks and
  returns **zero** for a refusal this contract does not declare. Without the zero
  case a counter that returned 1 for everything passes `test_S2` entirely.
* `test_S3` — F-6's number and F-4's discipline: the margin as a ratio.

**A source pin is the weakest of the three and it is here anyway**, because the
measured alternative is nothing at all. Its blind spot is stated in the file: it
says the guard is *written*, never that it *works*, and it rots if the line is
reworded — which is why the MA anchors are now inside `make anchors`, where a
reword is reported in milliseconds.

### 1.5 Each mutant surviving before, dying after

Added to `tools/blob-extraction/mutants.json` as `MA1`–`MA5`. The prover now
prints the mutated value before scoring, and takes a per-case `suite`:

```
baseline PortalHookBlobIdentityTest: 11 tests passed, 0 failed
baseline PortalHookStoreGuardsTest:  5 tests passed, 0 failed

[MA1] ... scored against PortalHookStoreGuardsTest
      from "if (keccak256(store_.code) != keccak256(abi.encodePacked(bytes1(0x00), hookCode))) {"
      to   "if (false) {"
  ok - 1 red, 3 held green
[MA2] ...  ok - 1 red, 3 held green
[MA3] ...  ok - 1 red, 3 held green
[MA4] ...  ok - 2 red, 2 held green
[MA5] ...  ok - 1 red, 3 held green
12/12 cases proved the guard.        (exit 0, git status unchanged across the run)
```

| id | mutation | before | after |
|---|---|---|---|
| MA1 | guard (1) neutered alone | 614 / 0 — survives | **`test_S2` red** |
| MA2 | guard (2) neutered alone | 614 / 0 — survives | **`test_S2` red** |
| MA3 | **both** guards neutered | 614 / 0 — survives | **`test_S2` red** |
| MA4 | zero-store refusal removed | 614 / 0 — survives | **`test_S1` AND `test_S2` red** |
| MA5 | `PUSH2` bound removed | 614 / 0 — survives | **`test_S2` red** |

**MA4 is the one with a behavioural kill** and it is worth naming why: with the
guard gone, an occupied slot falls through to guard (1) and reverts
`HookStoreMalformed`. The revert is still there — the *name* is wrong.
`expectRevert` by selector is what turns that into a failure instead of a pass.

**MA5 cannot be killed behaviourally by anything, ever, on this hook**, and the
manifest says so rather than implying otherwise: 6,079 bytes against a 24,576
bound is a factor of **4.04**. The pin is the only instrument that can reach it.

**The prover deliberately does NOT merge the two suites into one
`--match-contract` regex.** `killedInConstructor` asserts that no test passed,
because every test in the identity suite deploys a Portal in `setUp`. The guard
suite's pins deploy no Portal in `setUp`, so under MB1 they would pass while the
identity suite died — and the checker would report *"a test still passed — the
constructor did not refuse"* about a constructor that refused exactly as designed.

---

## 2. GOING PAST THE FIVE — THE INVERSION, AND THE SEARCH ACTUALLY RUN

**The population, first.** `git diff 84467f5 ed6296b -- src/ArgusV4HookedPortal.sol`
with comments filtered is **29 added lines** — the whole surface this change added.
Every defensive construct in it was enumerated by hand from that diff and deleted,
one at a time, against the **full 619-test non-fork suite on the remediated tree**,
so anything that survives is a live gap and not a gap the remediation already closed.

| id | the defence deleted | verdict |
|---|---|---|
| I-1 | STOP prefix `hex"00"` **deleted**, not replaced | **killed** — `setUp`, `test_S1_control` (598/4) |
| I-2 | `assembly ("memory-safe")` on the `create` | **survives** |
| I-3 | `assembly ("memory-safe")` on the `extcodecopy` | **survives** |
| I-4 | `_deployHookStore` `private` → `public` | **killed** — `test_HP1`, `test_HP2` |
| I-5 | `_readHookCode` `private` → `public` | **killed** — `test_HP1`, `test_HP2`, `test_HP9` |
| I-6 | `hookStore` `immutable` → storage | **killed** — `test_H` (the cold/warm gas reading) |
| I-7 | `hookCodeLength` `immutable` → storage | **killed** — `test_H` |
| I-8 | `hookStore` `private` → `public` (getter) | **killed** — `test_HP1`, `test_HP2` |
| I-9 | the buffer dirtied after `new bytes(n)` | **survives** |
| I-10 | store by `CREATE2` at a fixed salt (audit's MA6) | **killed** — `test_F`, `test_G`, `test_J`, `test_S1`, `test_S1_control` |

**Three survive, and two of the three are correct survivors, not holes.**

* **I-2 / I-3 are not defects.** `("memory-safe")` is a *promise the author makes
  to the optimizer*, not a check. Removing it makes the compiler **more**
  conservative, so it cannot introduce a bug and there is nothing for a test to
  observe. A mutant that removes a permission rather than a guard has no
  observable, and reporting it as a coverage gap would be wrong.
* **I-9 is conditional and is already covered one layer up.** Dirtying the first
  word of the buffer is immediately overwritten by an `extcodecopy` of 6,078
  bytes. The zero-fill's protective value only exists when the store is **short**,
  which is a two-defect scenario — and that is exactly `MB6`'s shape, which is in
  the manifest and passes. A single-edit mutant cannot reach it.

**I-4 / I-5 / I-8 read as SURVIVORS on the first run and that was my harness, not
the tree.** See §7.1 — it is the most useful thing in this report.

**So: nothing this change added is undefended once MA1–MA5 land.** The honest
residue is I-9's class — guards whose value is conditional on a second defect —
and the repository already has the right instrument for it.

---

## 3. F-2 — THE INSTRUMENT WAS OUTSIDE EVERY GATE

### 3.1 Wired in

* `tools/blob-extraction/mutants.json` **added to `prove-mutant-anchors.mjs`'s
  `MANIFESTS`** — so its 14 anchors, five of which are the guard lines
  `test_S2` also pins, are checked by `make anchors`, inside `make verify`.
* `prove-blob-mutants.mjs` **added to `make prove`.** Not to `verify`, and the
  Makefile says why: it edits `src/ArgusV4HookedPortal.sol` transiently, and
  `verify` is what a reviewer runs while a change is being written. That is the
  same reason the census prover sits in `prove`, so it is a convention rather
  than an accident. **Cost is not the reason** — 12 cases in **79 seconds**.
  The guards themselves are inside `verify` by the other route: `test_S2` runs in
  `make test`.
* The header's *"Three manifests"* against a list of four — the audit's third
  instance of that class — now reads **five**, and the banner prints
  `MANIFESTS.length` so a reader does not have to trust the sentence.
* **`make setup` now pins forge-std**, one line: `foundry-rs/forge-std@v1.16.2`.
  The tag was checked to exist upstream and installed into a throwaway directory,
  which came back `1.16.2` — the version this tree was measured against. It is
  one line, and the audit is right that it is not a correctness risk (zero `src/`
  contracts carry forge-std in their metadata); what it fixes is `make test`
  meaning the same thing on two machines.

### 3.2 The four rotted anchors — and they were the smaller half

`MN3/MN4/MN6/MN7` all aim at `src/ArgusV4HookedPortal.sol`. **Cause, measured:**
commit `87138d9` ("The milestone latches in the hook") moved the bond latch out of
the Portal into `ArgusV4TaxHook.afterSwap` and **rewrote the bond tests under new
names**. The manifest was not updated.

**And the anchor check could only see half of it.** A sweep of every `mustFail` /
`mustPass` in the three JSON manifests against every `function test*(` declared
under `test/`:

```
POPULATION: 1488 test functions declared under test/
tools/hooked-line/mutants.json:      79 mutants, 19 dangling test references
tools/v4-hooked-deploy/mutants.json: 39 mutants,  1 dangling test reference
tools/blob-extraction/mutants.json:   7 mutants,  0 dangling
TOTAL: 20 of 278 named test references do not exist.
```

**All seven of MN1–MN7 were dangling, not four.** MN1/MN2/MN5 had *live anchors*
and were graded against tests deleted three commits earlier — they applied, they
ran, and they were scored against names the runner never prints. `--match-test` on
a name matching nothing runs zero tests and exits 0, so nothing in this repository
could see them.

`prove-mutant-anchors.mjs` gains a **fifth verdict, `DANGLING TEST`**, with the
population printed and a hard refusal if the scan finds zero test functions (that
would be the instrument broken, not every mutant dangling). The two `.mjs`
manifests declare no structured test names, so they contribute zero and **the
banner says so** rather than letting a zero read as clean.

### 3.3 The repairs, every one re-measured

Each MN mutant was applied and the **whole** `HookedBondTest` suite run — 10 tests,
0.35 s warm — and the red set read off the log rather than predicted:

| id | anchor | verdict, measured |
|---|---|---|
| MN1 | unchanged (Portal) | 9/1, `B4` red |
| MN2 | unchanged (Portal) | 7/3, `B1` `B5` `B7` red |
| MN5 | unchanged (Portal) | 9/1, `B3` red |
| MN3 | **re-anchored on the hook** | 9/1, `B7` red |
| MN4 | **re-anchored on the hook** | 6/4, `B5` `B6` `B7` `B10` red |
| MN6 | **re-anchored on the hook** | 9/1, `B6` red |
| MN7 | **re-pointed entirely** | `HookedPoolIdTest` 4/1, `K3` red |

🔴 **MN3 AND MN6 SURVIVED THE RE-ANCHORING, AND THAT IS THE REAL FINDING HERE.**
With their anchors repaired and pointed at live code, **all ten bond tests stayed
green.** A repaired anchor aimed at a mutant nothing kills is still a mutant that
measures nothing, so two arms were added:

* **`test_B7` ran the currency0 orientation only.** On that pair
  `quoteIsToken0 ? nowTick <= bondTick : nowTick >= bondTick` reduces to the second
  arm, so **deleting the orientation entirely is a no-op there** — the direction
  bug on the read side, which `test_B2`'s own natspec claims `test_B1` catches, was
  caught by nothing. `test_B1` *cannot* catch it: a fresh launch performs no swap,
  so `afterSwap` never runs and `bonded` is false whichever way the comparison
  points. `test_B7` now runs both orientations. MN3 then died.
* **`test_B6` sold back below the milestone and traded twelve times, all below
  it.** The latch's condition is false on every one of those swaps, so *"emitted
  exactly once"* was true for a reason unrelated to the `!bonded` conjunct. A
  **second crossing** was added. MN6 then died.

Both arms were run on the committed source first and are green; both mutants were
run before and after. `test_B7`'s new arm also strengthened MN2 from two reds to
three.

🔴 **MN7's SUBJECT NO LONGER EXISTS.** It deleted the `UnknownToken` refusal from
the Portal's permissionless `bond(token)`, and `87138d9` deleted `bond()` itself —
the hooked Portal has no such entry point. **Three ports were measured and two
were discarded:** removing the `bondBound` conjunct **survives** (no unbound hook
can exist — `bindBond` is called by `launch` in the transaction that CREATE2s the
hook, and a revert there reverts the launch), and neutering `NotBound` **survives**.
Re-pointed at the pool-identity refusal immediately above the latch, which dies.

⚠️ **And the suite mattered:** all three ports survive `HookedBondTest`, which is
where MN7 was first measured and why it read as unkillable. See §7.2.

### 3.4 The other six dangling verdicts — pre-existing, and all measured

Not this branch's, repaired anyway because the check is zero-tolerance. Each
renamed test lives in **the same contract its mutant already names**, beside the
sibling it also names — and each pairing was **run**, not inferred from the name:

| id | verdict re-pointed to | measured |
|---|---|---|
| MH7, MH9 | `test_G2_theCreatorsCeilingIsTenPercent` | `HookedFeeMathTest` 2/1, `G3` red, `G2` green |
| MP1 | `test_Z1_aTaxAbove1000BpsIsRefusedAtThePortal` | `HookedDoSTest` 5/1, `Z1` red, `Z2` green |
| MP2 | (same rename, on `mustPass`) | `HookedDoSTest` 5/1, `Z2` red, `Z1` green |
| MQ10b | `test_C9c_theTransposedUint16PairNoLongerConstructs` | `DeployV4HookedPostflightTest` 25/1, `C9a` red |
| MW6 | `test_S3_aZeroBuyTaxLaunchStillChargesTheOpeningTax` | see below |

🔴 **MW6 DID NOT COMPILE, AND NOTHING CHEAP COULD SEE IT.** Its replacement text
still named a local `taxBps` that had been renamed to `rate` — so its **anchor**
matched, `make anchors` called it healthy, and the only instrument that could tell
was a fork run reporting *"DID NOT COMPILE — the mutant is malformed"*.
**The anchor check verifies the `from` string and has never looked at the `to`.**
Re-expressed as an insertion after the leg is chosen and before `snipeBps` is
added — the same defect, in code that compiles — and re-measured:
`ArgusV4SnipeWindowTest` 9/1, `S3` red, its control green.

**This is a real residual gap and it is not closed:** a mutant whose *replacement*
is malformed is invisible to `make anchors`. Checking it properly means compiling,
which is the cost this tool exists to avoid. Recorded, not fixed.

### 3.5 The anchor check proved able to fail

`--self-test` (in memory, nothing written):

```
CONTROL FIRES: a deleted anchor is reported as ROT (MH1)
CONTROL FIRES: a duplicated anchor is reported as AMBIGUOUS (MH1)
CONTROL FIRES: a CRLF source is reported as LINE ENDINGS, not as ROT (MH1)
CONTROL FIRES: a fabricated verdict name is reported as DANGLING TEST
CONTROL FIRES: a real verdict name is NOT reported (test_theHookCreationCodeIs...)
CONTROL FIRES: the untouched tree comes back GREEN
CONTROL FIRES: every committed verdict resolves
SELF-TEST PASSED
```

And a **rot planted on disk**, in the real manifest, to show the committed check
fires rather than only its self-test — one guard line reworded by a single space,
one verdict name truncated by one character:

```
*** ROT           MA1 (edits[0]) -> src/ArgusV4HookedPortal.sol
*** DANGLING TEST MA4 (mustFail) -> test_S1_anOccupiedStoreSlotIsRefusedByNam

clean tree   exit=0
planted rot  exit=1
restored     exit=0
```

---

## 4. F-3 — THE NONCE, MEASURED IN BOTH TREES

**The EVM fact first, because it is the one nobody ran.** A probe that deploys
through a contract and solves for the consumed nonce by search rather than
assuming it:

```
nonce of a fresh contract account: 1
after ONE cloneDeterministic (CREATE2): 2    delta: 1
after ONE raw create2:                  3    delta: 1
after ONE plain CREATE:                 4    plain CREATE landed at nonce: 3
```

**CREATE2 consumes the creator's nonce.** `_deployParts` runs two CREATE2s — the
splitter's `cloneDeterministic` (`:1087`) and the hook's raw `create2` (`:1090`) —
before the locker's plain `CREATE` (`:1093`). All four line numbers were opened
and checked, not carried over.

**The ledger, on a real launch on chain 5042, in both trees:**

| | `84467f5` (no store) | this branch |
|---|---:|---:|
| Portal nonce after construction | **1** | **2** |
| Portal nonce after one launch | **5** | **6** |
| first locker's nonce (solved by search) | **3** | **4** |

Run at `84467f5`, asserting this branch's claim, so the correction is shown red on
the pre-change source rather than argued:

```
[FAIL: a fresh Portal is not at nonce 2 - the store did not take nonce 1: 1 != 2]
       test_PRE_thisBranchsClaimIsFalseHere
[FAIL: EXTRACTION_REPORT said nonce 1 on arc-chain: 0xb56A03fC... != 0xeafCcCE3...]
       test_PRE_theOldReportsClaimIsAlsoFalseHere
[PASS] test_PRE_whatTheNonceLedgerIsWithoutTheStore
  portal nonce after construction: 1
  portal nonce after one launch  : 5
  SOLVED: the first locker sits at nonce: 3
```

**Both numbers in `EXTRACTION_REPORT.md` were wrong — the pre-change one too. The
+1 shift, which is the substantive claim, is correct and unaffected.**

**`test_J`'s second assertion is replaced, not deleted.** It required
`computeCreateAddress(plain, 2)` to be empty under the label *"CONTROL: something
already occupies the slot the first locker will take"*. Nonce 2 is consumed by a
CREATE2, and **nothing a CREATE2 deploys is addressable from a nonce**, so that
address will never hold anything on either branch. What replaces it is
`assertEq(vm.getNonce(address(plain)), 2)` — the whole of the +1, and the
assertion that goes red at `84467f5` with `1 != 2`. A Portal that made a *second*
creation in its constructor would shift lockers by two while every other assertion
in `test_J` stayed green; this one catches that.

**And the occupancy claim is asserted where it can be.** A unit test cannot launch
— that needs a real v4 PoolManager — so `HookedNonceLedgerTest` (new, fork) does it:

```
[PASS] test_N1_theFirstLockerLandsAtNonceFourAndSomethingIsThere
[PASS] test_N1_control_theDerivationDependsOnTheNonce
```

`test_N1` drives a real launch, derives `computeCreateAddress(portal, 4)`, asserts
**this launch's locker is the contract sitting there**, and reads its `poolId()`
back as the control. It also asserts the two CREATE2 slots' *derived* addresses
stay empty and that the splitter and hook are somewhere else entirely — which is
what makes the emptiness mean something. The control test proves the derivation
depends on its nonce argument, and pins the four-nonce step between launches.

**F-5 fixed as a rider:** `ArgusV4HookedPortal.sol:932` → `:1093`, verified by
opening both lines (`:932` is `code = new bytes(n);`). The same class was found
once more, in `test_J`'s own natspec and in the report: the nonce walk was cited as
`tools/keeper/lib/abi.mjs` — that file *defines* `contractAddress` (`:183`); the
**walk** is `walkDeployer` at `tools/keeper/lib/discover.mjs:247`. Both now cited.

---

## 5. F-4 AND F-6 — TAKEN, SINCE THEY WERE CHEAP

**F-4.** `test_G2_thePortalIsCloseToTheContractSizeLimit` keeps its assertion
unchanged and now prints what it passes by:

```
portal runtime bytes 17594     hook creation code 6109
EIP-170 headroom    6982       margin over the hook 873      (14% of the hook)
store vs EIP-170    18466      portal init vs EIP-3860 22872
```

> ⚠️ **TRANSCRIPT, LEFT AS PRINTED.** Re-run on `arc-chain` the same test prints
> `hook creation code 6078`, `margin over the hook 904` (**14%**, unchanged),
> `store vs EIP-170 18497` and `portal init vs EIP-3860 22903`. Only
> `portal runtime bytes 17594` and `EIP-170 headroom 6982` are the same, which
> is the point: the Portal did not move, the hook did.

The assertion is **not loosened** — this is a change to what the test says, not to
what it refuses. The hook's runtime margin (19,370) is deliberately not printed:
`type(ArgusV4TaxHook).runtimeCode` does not compile, because solc refuses it for a
contract with immutables. That was found by trying it.

**F-6.** `_deployHookStore`'s natspec said the `0xFFFF` truncation "cannot happen
with a hook that has to fit EIP-170 itself". EIP-170 caps the hook's **runtime**
(5,175); what the store must hold is its **creation** code (6,078); and the bound
that actually binds is EIP-170 on the **store**, 24,576, which the constructor
never checks — a store above it fails inside `create` and surfaces as
`HookStoreDeployFailed`, the same error from a different line for a different
reason. Corrected, with `test_S3` carrying the number.

---

## 6. THE REDS — WHICH ARE PRE-EXISTING AND WHICH ARE MINE

**Mine: none.** Stated after reproducing each one on the unmodified subject tree
in a separate worktree.

| gate | before | after | whose |
|---|---|---|---|
| `make anchors` | **red** — 4 of 170 rotted (MN3/4/6/7), exit 1 | **GREEN** — 184 anchors, 307 verdicts, exit 0 | **fixed, in scope (F-2)** |
| `census` | red — *"INSTRUMENT SAW 8 LIBRARIES, EXPECTED 7"* | **unchanged, still red** | **pre-existing, NOT mine** — out of scope by instruction |
| `keeper` | red — 72 tests, 71 pass, 1 fail | **unchanged, still red** | **pre-existing, NOT mine** — fixed on `fix/live-tooling-defects` |
| `test` | 614 executed / 0 failed | **619 executed / 0 failed** | +5, all mine, all green |

**Fork suite.** Unmodified `ed6296b`, run in a clean worktree: **896 passed, 9
failed.** This tree: **898 passed, 9 failed.** The +2 are `HookedNonceLedgerTest`.
**The same nine, with byte-identical failure messages and identical gas numbers:**

* `HookSaltMinerCrossCheck` `test_A/B/C/D/F/G/H` — 7, the miner/Portal disagreement
  and its stale fixture. The audit's deploy blocker #3.
* `AuditHookedPortalStrandedCostTest.test_V3` — `2130139 >= 2000000`, the same
  figure the audit measured on `ed6296b`.
* `HookedC7ExemptionTest.test_C1` — *"the hook's external surface CHANGED — count:
  24 != 20"*. **Not mine**: `ArgusV4TaxHook` is byte-identical on this tree (§0.1),
  and this red reproduces on the unmodified worktree with the same message.

**None of the nine moved and none was touched.**

---

## 7. WHERE MY OWN INSTRUMENTS WERE WRONG FIRST

### 7.1 I reported three surviving mutants that do not survive, and the cause is the audit's §8.1 in mirror image

My inversion harness ran `forge test` with `FOUNDRY_OUT=out-inv` for isolation.
`I-4`, `I-5` and `I-8` — the `private → public` widenings — came back **"SURVIVES —
nothing in 619 tests notices"**. That is a **false pass**, and I nearly wrote it up
as the headline of §2.

`HookedPortalSurfacePin` reads the **artifact**:
`vm.readFile("out/ArgusV4HookedPortal.sol/ArgusV4HookedPortal.json")`. Under my
redirect the mutated Portal compiled into `out-inv/` while the pin read the stale,
**unmutated** `out/`. Re-run without the redirect:

```
I-4  RESULT: 617 tests passed, 2 failed   KILLED by test_HP1, test_HP2
I-5  RESULT: 616 tests passed, 3 failed   KILLED by test_HP1, test_HP2, test_HP9
I-8  RESULT: 617 tests passed, 2 failed   KILLED by test_HP1, test_HP2
```

The auditor redirected `FOUNDRY_OUT` and got 23 **false failures** (§8.1 of the
audit). I redirected it and got three **false passes**. *Same cause, opposite
sign, and the false pass is the more dangerous of the two* — a false red gets
investigated, a false green gets banked.

### 7.1a AND THE SAME REDIRECT IS IN THE COMMITTED PROVERS

Both `prove-blob-mutants.mjs` and `prove-hooked-mutants.mjs` set `FOUNDRY_OUT` and
`FOUNDRY_CACHE_PATH` to private directories — **deliberately**, and their comments
explain why (a run killed between foundry's artifact write and its cache write
must not poison the `out/` the ordinary suite reads). The consequence was not
noticed: **no mutant can ever be killed by an artifact-reading test under either
prover**, and every external-surface pin in this repository is artifact-reading.

Measured, with the population printed and the caveat that this is a screening
sweep (a helper that reads `out/` without naming it would be missed):

```
12 test FILES read out/
26 test FUNCTIONS read out/ in their own brace-matched body
   - including every external-surface pin: HP1, HP2, HP3, HP9, C1, W1, W2,
     U3, S2, and the FeeLocker ABI pins

verdicts landing on an out/-reading TEST:
  tools/hooked-line/mutants.json       1     (ML7.mustPass -> test_W1)
  tools/v4-hooked-deploy/mutants.json  0
  tools/blob-extraction/mutants.json   0
  TOTAL 1 of 307
```

**The exposure in the committed manifests today is one verdict, and it is a
`mustPass`** — so being blinded makes it hold green vacuously rather than letting a
mutant survive. **The exposure that matters is structural:** nobody can *add* a
mutant killed by a surface pin and have it work, and the failure would look exactly
like a weak test.

**Not fixed, and the reason is a trade I am not entitled to make here.** Sharing
`out/` is what the isolation was added after two incidents to prevent. Reported so
whoever owns those provers decides. **The twelve blob cases are unaffected:** zero
of their 37 verdicts land on an out/-reading test, and `test_S2` reads
`src/ArgusV4HookedPortal.sol` — *the file the mutant edits* — so it is
mutation-visible by construction.

### 7.2 I measured MN7 against the wrong suite and called it unkillable

All three candidate ports of MN7 survived `HookedBondTest`, and I was one sentence
from reporting *"MN7 cannot be repaired; its guard is unreachable"*. `WrongPool` is
exercised — by `test_K3` in `HookedPoolIdTest`, a different suite in a different
file. Re-measured there: 4 passed, 1 failed, `K3` red. **An absence measured
against one suite is not an absence**, and the sweep that found the right suite
(`grep -rn "WrongPool" test/`) took seconds and should have come first.

*The `bondBound` and `NotBound` ports still survive after that correction, and
those two survivals are real* — no unbound hook can exist, so that conjunct is
defence in depth with no reachable instance.

### 7.3 I asserted a margin without measuring it, inside the test that exists to report margins

`test_S3`'s first draft asserted `runtimeLen * 8 < 24_576`. The tree measures
**4.02×**, so the assertion was red on the committed source:

```
[FAIL: the store is within 8x of EIP-170 - report the margin, not the pass: 48880 >= 24576]
```

F-4's own finding, committed one file away from F-4. Corrected to 3× with the
measured ratio recorded beside it and printed at runtime.

### 7.4 I copied the audit's shared-`lib/` symlink and it does not work

The audit built both trees "against the **same** `lib/` (symlinked)". A symlinked
`lib/` in my worktree made solc resolve `openzeppelin-contracts/contracts/...`
through the link's absolute target and emit
`.../lib/openzeppelin-contracts/contracts/contracts/proxy/Clones.sol` — a doubled
segment — and the tree would not compile. Copied `lib/` (16 MB) and
`remappings.txt` instead. **A technique that worked in one harness is not a
measurement that it works in yours**, and this is the third path-shaped trap in
this tree after the two `Agent Mac`-has-a-space ones.

---

## 8. WHAT I REFUSED TO CONCLUDE

* **That the guards are now behaviourally proven present.** They are not, and
  they cannot be: `MA3` changes no observable behaviour of a correctly-compiled
  Portal (§1.3). What is now true is that deleting them turns a committed
  artefact red — a source pin in `make test`, and three prover cases in
  `make prove`. That is a weaker property than the words "the guards are tested"
  would suggest, and the file says so in its own header.
* **That `make anchors` going green means the mutants are meaningful.** It means
  they are *aimed* and *graded against tests that exist*. `prove-mutant-anchors.mjs`
  says this about itself and it is still true with the verdict check added. Seven
  MN mutants were aimed and graded and **two of them killed nothing** until tests
  were added; nothing cheap can find the next one of those.
* **That the six pre-existing rename repairs are safe beyond what I ran.** Each
  was measured on its own suite. I did not run the full manifests — that is the
  several-hour fork job — so I have not shown these mutants still behave inside a
  complete `prove-hooked-mutants.mjs` run.
* **That the nine fork reds are only a stale fixture.** Same position as the
  audit. I reproduced them identically on both trees and did not regenerate the
  fixture. `test_D` fails with `HookDeployFailed()` and the JS miner disagrees
  with the Portal by a whole address; whether regenerating fixes all seven is a
  hypothesis here too.
* **That the artifact-reading blind spot (§7.1a) is harmless.** I measured today's
  exposure at one `mustPass` verdict. I did not measure what it has cost
  historically, and a mutant that *should* have been added and was not leaves no
  trace to count.
* **Anything about how any of this behaves on Arc.** Nothing was deployed. The
  fork tests read chain 5042 and never wrote to it.

---

## 9. STATUS AGAINST THE AUDIT'S TWO VERDICTS

**MERGE — unchanged, still DOES NOT BLOCK.** Nothing in `src/` changed except a
natspec paragraph, and the hook's creation code is byte-identical.

**DEPLOY — the audit's reason (1) is closed. Reasons (2)–(5) are not, and four of
them were never mine to close.**

1. ~~F-1 / F-2: the guards are protected by nothing~~ — **closed.** Five mutants
   die; the prover is in `make prove`; its manifest is in `make anchors`.
2. **`make verify` red in three of four stages** — now **two of four**. `anchors`
   is green. `census` (8 libraries vs a pin of 7) and `keeper` (71/72) are
   pre-existing, reproduce on the unmodified tree, and were explicitly out of
   scope.
3. **The miner cross-check is broken on both branches** — untouched. Seven fork
   reds, reproduced identically here.
4. **The live Portal on 5042 is a third bytecode** — untouched, and unchanged by
   this branch.
5. **Deploying this Portal moves every hook address** — untouched, and still a
   product decision with a creator-facing cost. Worth restating: **this
   remediation does not move a single hook address.** The hook's creation code is
   byte-identical (§0.1). What deploying a *new Portal* costs is the pre-existing
   question, not a new one.

---

## 10. HOW TO RE-RUN THIS

```
# the gate
make anchors                                          # 184 anchors, 307 verdicts, exit 0
node tools/hooked-line/prove-mutant-anchors.mjs --self-test
forge test --no-match-path 'test/fork/*'              # 619 / 0

# the guards, behaviourally
node tools/blob-extraction/prove-blob-mutants.mjs     # 12 / 12, ~79 s
node tools/blob-extraction/prove-blob-mutants.mjs --only=MA1,MA2,MA3,MA4,MA5

# F-3, on a real launch (needs ARC_RPC_URL)
forge test --match-contract HookedNonceLedgerTest -j 4 -vv

# the bond mutants that needed new tests
forge test --match-contract HookedBondTest -j 4       # 10 / 0, ~0.35 s warm

# everything
forge test --match-path 'test/fork/*' -j 4            # 898 / 9, the same nine
```

The inversion harness (§2), the cross-tree nonce probe (§4) and the
artifact-reading sweep (§7.1a) were throwaway scripts run outside the repository,
described above in enough detail to rebuild.
