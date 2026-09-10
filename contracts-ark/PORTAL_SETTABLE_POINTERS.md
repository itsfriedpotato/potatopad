# PORTAL_SETTABLE_POINTERS — the build

**Branch:** `feat/portal-settable-pointers`, cut from `origin/arc-chain` at **`78d799b`**.
**Spec:** `POINTER_SETTABLE_SET.md`, on `arc-chain`. That round produced the list; this one builds from it.
**Subject:** `src/ArgusV4HookedPortal.sol`.
**Round:** BUILD ONLY. **This is not an audit and it is not a verification** — both are separate
rounds by other windows, and nothing in this file should be read as either. Where a claim here is
unverified, it says so.
**Chain:** nothing was deployed, broadcast, signed or sent. No key was used. Every number below comes
from a `forge build`, a `forge test`, or a make target on this tree.

---

## 0. THE ONE-LINE VERSION, AND THE SENTENCE THAT STOPS BEING TRUE

`ArgusV4HookedPortal` now has an **`admin`** — the Safe at
`0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB`, a constructor input — which can queue and, **twelve
hours later**, install exactly three values: `lockerImpl`, `splitterImpl`, and the hook blob.

🔴 **Every audit of this line has quoted the frozen Portal's "no owner, no pause, no upgrade, no fee
switch" about this contract. THREE OF THOSE FOUR STILL HOLD AND THE FIRST DOES NOT.** The contract's
own header now says that in those words, `DEPLOY_V4.md` §2.1.1 says the hookless line's version of
the sentence is not transferable to this Portal, and `ARGUS_V4_HOOKED_DEPLOY_SCRIPT.md` §2.1 is what
the operator has to get right. A reviewer who greps for the old sentence will find it retired rather
than quietly still there.

**`tokenImpl` was NOT made settable and is still `immutable`.** The client approved three, and the
measurement behind that is `POINTER_SETTABLE_SET.md` §4.5: one `tokenImpl` write installs four
implementation-level values and `IArgusV4LaunchTokenView` can read one of them. Widening that
interface is Portal #6 work and this branch does not start it.

---

## 1. WHAT WAS BUILT

| | |
|---|---|
| `admin` | `address public immutable`. Constructor argument 11. **No transfer, no renounce.** |
| `timelockDelay` | storage `uint32`, written to `INITIAL_TIMELOCK_DELAY` (12 h) by the constructor |
| `MAX_TIMELOCK_DELAY` | `public constant` = 30 days — the ratchet's ceiling |
| `Pointer` | `enum { LOCKER_IMPL, SPLITTER_IMPL, HOOK_STORE }` |
| `pointerEta` | `mapping(bytes32 op => uint64 eta)`; `pointerOp(kind, value)` publishes the key |
| `queuePointer(kind, value)` | admin; **refuses `HOOK_STORE`**; validates; queues at `now + delay` |
| `queueHookCode(bytes)` | admin; DEPLOYS the store from the submitted bytes, runs both deploy-time guards against them, emits `HookCodeStored(store, length, keccak256(code))`, queues |
| `cancelPointer(kind, value)` | admin; deletes the entry |
| `executePointer(kind, value)` | admin; requires elapsed; deletes the entry BEFORE writing; emits `PointerChanged` |
| `raiseTimelockDelay(uint32)` | admin; **strictly greater only**, `<= MAX_TIMELOCK_DELAY`, no timelock of its own |

`lockerImpl`, `splitterImpl`, `hookStore` and `hookCodeLength` moved from `immutable` to **storage,
appended at slots 2-5**. `launches` keeps slot 0 and `allTokens` keeps slot 1.

### 1.1 Five decisions, and the argument for each

**`admin` is `immutable` — there is no rotation path.** A Safe rotates its OWNERS without changing
its ADDRESS, so an admin-transfer function buys this deployment nothing while adding the one
privileged write whose theft is unrecoverable. No renounce either: the prompt's own reasoning is
that renouncing buys only the ability to return to the state we are leaving, and that state is
reachable already by never calling a setter.

**The ratchet is bounded at 30 days.** An UNBOUNDED raise is a renounce with extra steps — set a
hundred years and all three pointers are frozen forever, which is exactly the state the withdrawn
renounce would have produced. A ceiling keeps the ratchet a safety knob rather than a back door to
the decision that was made against it.

**Raising the delay needs no delay of its own, and does NOT extend an in-flight queue.** The delay
exists to slow changes down, so making it longer is the safe direction. An in-flight `eta` is fixed
at queue time and is published in `PointerQueued`; moving it would make that log a lie. Nothing here
can make a queued change land *sooner*, which is the direction that matters.

**A hook store cannot be NAMED, only SUBMITTED.** `queuePointer` refuses `Pointer.HOOK_STORE` with
its own error. The blob's only queue path is `queueHookCode`, which deploys the store from the
admin's bytes and runs both constructor-grade guards against them — so "the store holds the bytes
the admin submitted" stays true at runtime. A `queuePointer(HOOK_STORE, addr)` would have let the
admin name an address nothing ever checked, which is strictly worse than the honest weakening in §3.4.

🔴 **`executePointer` does NOT re-validate the candidate, and the first draft did.** Re-running
`_assertCandidate` at execute looks like defence in depth and is a guard nothing can reach — its
mutant survives and the coverage it appears to add is imaginary. The full argument is in the code:
`value` is fixed in the op key and code cannot leave an account; and `pointerEta` is keyed by
`keccak256(kind, value)`, so **two queued operations on one pointer necessarily name different
values and executing one cannot make the other's value current**. This is `SpinnerWheel`'s F-15
ruling applied here — "a third copy would be a guard nothing can reach, whose mutant would survive."

---

## 2. THE FOUR CONSTRAINTS, ANSWERED

### 2.1 A pointer must not be able to reach a launch that has already returned

**Proven under a pointer change rather than asserted.** `test/PortalSettablePointers.t.sol` §E, and
the section's own header says first what it can and cannot do — it does not fork, so it cannot drive
a real `launch()`.

- **E1 — a launch RECORD is byte-identical across every admin operation.** A record is written into
  the REAL `launches` mapping at the REAL slots (`keccak256(abi.encode(token, 0))` + six), all ten
  words are read back through the real getter, then all three pointers are moved, the ratchet is
  raised, and a queue is opened and cancelled. All ten words unchanged.
  **Control (E0):** the fabricated record reads back field by field — so the slot arithmetic is
  pinned — and a single `vm.store` to it moves what the getter returns, so the reader is live.
- **E2 — an existing clone keeps its implementation.** `Clones.clone` writes the implementation
  address into the clone's own 45 bytes. A clone made before the change still names the old
  implementation, byte for byte, after `lockerImpl` moves.
  **Control:** a clone made AFTER names the new one.
- **E3 — the Portal's own address does not move**, which is what the one live privilege is keyed on.
- **E4 — the forward effect fires**, which is the positive control on the whole section: moving
  `splitterImpl` moves `predictSplitter` and therefore `hookInitCodeHash`. Without E4, E1-E3 would be
  measuring a pointer that does nothing.

**THE ONE LIVE PRIVILEGE.** `ArgusV4TaxHook.sol:898` — `if (sender != portal && sender != splitter)`
— is the opening-tax exemption. It is keyed on **this Portal's ADDRESS**, which a pointer change does
not move; that is the entire point of a settable pointer being an alternative to a new Portal. It
expires after `SNIPE_WINDOW = 3` seconds either way. The four portal-gated entry points
(`beforeInitialize`, `bindBond`, `bindPosition`, `bindRange`) are one-shot latches `launch()` spent
in the same transaction.

⚠️ **WHAT §E DOES NOT SHOW, SAID PLAINLY.** The third leg of the bound — that no launched contract
ever calls back into the Portal — is a property of four OTHER contracts. It is measured in
`POINTER_SETTABLE_SET.md` §4.2 with a positive control that fires (the same grep returns
`ArgusV4LaunchToken.sol:315`'s `try launchConfig.configFor`), and it is **cited rather than
re-derived weakly here**. That the hook's `portal` has no setter is held by
`test/fork/ArgusV4HookedSurface.test_W2`, a live instrument with its own control. Neither is this
branch's measurement and neither is claimed as one.

### 2.2 Portal #5 may APPEND to the launch struct but must NOT REORDER it

🟢 **THE CHANGE DOES NOT TOUCH THE STRUCT AT ALL.** Stated explicitly because the prompt asks for it:

- `struct Launch` has the same ten fields in the same order. Zero lines changed.
- `LAUNCH_STRUCT_WORDS` is still `10`. `HookedBondTest` asserts it against the compiled ABI.
- `launches(address)` still returns ten words, and `ark-web/lib/portals.ts`'s `bondedLaunchesAbi` —
  the ten-output hand-written list — needs no edit.
- `launches` keeps **slot 0** and `allTokens` keeps **slot 1**. Everything new is appended at slot 2
  onward, so `vm.load`-based fork tests and any storage-level reader are undisturbed. The slot
  arithmetic in §E's own fixture is the same arithmetic it would have been before this change, which
  is a second reader confirming it.
- `ark-web/lib/board.ts:392` reads `LAUNCH_STRUCT_WORDS()` for **whether** it answered. It still
  answers, with the same value.

**No `ark-web` file is modified by this branch.**

### 2.3 What this build implies for the hook-salt mining ceremony

Two separate things, and conflating them is the error to avoid.

🔴 **ONE-TIME, AT DEPLOY: this change alters the constructor, so shipping it means a NEW PORTAL
ADDRESS, and the hook is CREATE2'd BY the Portal. Every salt ever mined against the current Portal
is dead.** That is the same event `DEPLOYED.md` already records for each of the three hooked deploys
of 2026-09-07, and `test/fixtures/hook-salt-miner.json` must be re-mined against the new address
before launch day. `HookFixtureBinding` is the instrument that will say so.

🟢 **ONGOING, AFTER DEPLOY: a `splitterImpl` or hook-blob change invalidates every pre-mined salt for
every creator at once — and no front-end code change is needed to handle it.** Measured rather than
assumed: `assertSaltStillValid` in `tools/hook-salt-miner/hook-salt-miner.mjs` already carries an
`INIT_CODE_HASH_CHANGED` case whose message reads *"The Portal or its splitter implementation has
been redeployed. Re-read `hookInitCodeHash` and mine again."* It was written for a redeploy and
covers a pointer change unchanged, because both move the same quantity. `HOOK_SALT_MINING.md` §5.2
gains a **fifth row** for it — the first invalidation cause that is not something the user did — and
the note that the re-mine is ~8 ms of Keccak, with twelve hours of on-chain notice via
`PointerQueued`.

**What the front end must do, and it is already required for another reason:** re-read
`hookInitCodeHash` at the CONFIRM screen rather than caching it from the form screen (§5.1).

### 2.4 Size
See §3 — measured on this tree, not quoted.

---

## 3. SIZE — MEASURED, NOT QUOTED

🔴 **THE HEADROOM FIGURE IN THE BRIEF IS THE PORTAL'S. 7,318 IS THE SPLITTER'S, AND THIS ROUND
MEASURED BOTH SO THE TWO CANNOT BE CONFLATED AGAIN.**

| contract | runtime (B) | EIP-170 margin | moved on this branch? |
|---|---|---|---|
| **`ArgusV4HookedPortal`** | **20,599** | **3,977** | 🔴 **yes — was 17,594 / 6,982** |
| `ArgusV4HookedSplitter` | 17,258 | **7,318** | no — byte-identical, and this is the 7,318 |
| `ArgusV4TaxHook` | 5,175 | 19,401 | no |
| `ArgusV4HookedLocker` | 7,745 | 16,831 | no |
| `ArgusV4LaunchToken` | 5,242 | 19,334 | no |

**The Portal costs +3,005 runtime bytes and +3,132 init bytes.** Margin 6,982 → **3,977**, which is
16.2% of the EIP-170 limit still free.

### 3.1 The decomposition, four compiled rungs

Built in a scratch tree outside the repo, from the SHIPPING file by SUBTRACTION rather than by
re-implementing a smaller design — which is what makes these marginals a decomposition of the code
that ships rather than of a second author's idea of it. Same `solc 0.8.24` / `optimizer runs=200` /
`cancun`. `--force` on every rung.

| rung | runtime (B) | Δ vs base | **marginal** | EIP-170 margin |
|---|---|---|---|---|
| **R0** `origin/arc-chain` `78d799b`, unmodified | **17,594** | — | — | 6,982 |
| **R1** `admin` immutable + `onlyAdmin` + `NotAdmin`, nothing settable | 17,656 | +62 | **+62** | 6,920 |
| **R2** + 2 settable pointers, queue/cancel/execute, **fixed** 12 h delay | 19,062 | +1,468 | **+1,406** | 5,514 |
| **R3** + the ratchet (`raiseTimelockDelay`, ceiling, live `timelockDelay`) | 19,522 | +1,928 | **+460** | 5,054 |
| **R4** + the hook blob (`queueHookCode`, `HOOK_STORE`) = **what ships** | **20,599** | **+3,005** | **+1,077** | **3,977** |

🟢 **THE CONTROLS, BECAUSE A LADDER OF FIVE NUMBERS IS ALSO WHAT A STALE ARTIFACT LOOKS LIKE.**
`POINTER_SETTABLE_SET.md` §8 records a first ladder run that was ENTIRELY FICTIONAL — every rung
reported the baseline because the build had failed and `forge` served the previous artifact. Two
things make this one a measurement: **R0 reproduces `17,594` exactly**, which is the repo's own
number, so the lab is the same instrument as the repo; and **R4 reproduces `20,599` exactly**, which
is what `forge build --sizes` prints in the repo. **All five rungs differ from each other**, so no
rung is a stale read of its neighbour, and a build failure at any rung is reported by name rather
than falling through.

**Reading the ladder:**

- the **admin slot is nearly free at +62** — it is one `immutable`, one comparison and one error, and
  it is paid once whether one pointer is settable or three;
- the **expensive rung is R2 at +1,406**, and it is expensive for a structural reason rather than a
  wasteful one: two `immutable`s become storage (they leave the runtime as literals and arrive as
  SLOADs), plus a mapping, four external functions, five errors and three events;
- the **ratchet is +460** — cheap, because it is one bounded comparison and one write;
- the **hook blob is +1,077**, the single most expensive item, and the reason is specific:
  `queueHookCode` drags `_deployHookStore` and `_assertHookStore` **into the runtime**. Before this
  change they were constructor-only, so they lived in init code and cost the runtime nothing.

⚠️ **AGAINST THE SPEC'S LADDER.** `POINTER_SETTABLE_SET.md` §6.1 re-derived +2,261 for a
four-pointer design with a timelock and a ratchet; this measures +3,005 for a three-pointer one.
That is not a contradiction to be explained away — that document says of its own two ladders, which
differ by up to 498 bytes for the same design, that **"nobody should treat any single rung as 'the
cost of the design' to better than about ±500 bytes"**, and it is right. The gap here is larger than
±500 and has a named mechanism: this implementation moves the store-deployment path into the runtime
and carries six errors and five events the spec's sketch did not enumerate. **The decision-relevant
quantity is the margin, and it is 3,977 either way.**

### 3.2 The question the brief carried forward

> If per-launch `quoteAsset` were later added at its measured +161 bytes, does it still fit?

**Yes: 20,599 + 161 = 20,760, leaving 3,816.** ⚠️ And the caveat travels with it unchanged — **the
+161 has still never been compiled by anybody.** `POINTER_SETTABLE_SET.md` §6 could not find the
measurement in this tree and neither could this round; it is arithmetic over somebody else's byte
count and should be re-measured before it is load-bearing.

### 3.3 One pre-existing red this change makes worse, and it is not this branch's to fix

`forge build --sizes` **exits 1** on `IdentityPortal`, a test-only harness in
`test/PortalHookBlobIdentity.t.sol` that is oversize by construction — it carries the pre-extraction
`legacyHookInitCode`, which puts the 6,078-byte blob in its RUNTIME.

| | on `arc-chain` `78d799b` | on this branch |
|---|---|---|
| `IdentityPortal` runtime | 24,783 | 27,945 |
| EIP-170 margin | **−207** | **−3,369** |

**It was already red**, and `EXTRACTION_REPORT.md` §"what a fresh clone cannot do" records it as such
— "test-only, oversize by construction … `make build`, `make test` and `make verify` do not pass
`--sizes` and are unaffected." This branch takes it from 207 over to 3,369 over. **Foundry does not
enforce EIP-170 in tests, and all eleven tests in that file pass**, so nothing is broken by it; it is
disclosed rather than fixed because fixing it means reshaping a harness whose whole purpose is to
hold a verbatim copy of pre-extraction code, and that is not this round's change.

---

## 4. GAS — MEASURED, AND ONE NUMBER IS ARITHMETIC AND SAYS SO

Converting four `immutable`s to storage means the launch path pays cold SLOADs where it used to read
literals out of its own runtime.

**MEASURED, `test_H_theCostOfOneReadColdAndWarm` in `PortalHookBlobIdentity.t.sol`:**

| | before | after |
|---|---|---|
| `hookInitCodeHash`, store COLD | — | 26,149 |
| `hookInitCodeHash`, store WARM | — | 19,640 |
| **cold premium, whole read** | **~2,600** (one cold EXTCODECOPY) | **6,509** |
| cold premium, ONE storage slot | n/a | **1,997** |

The decomposition is `2,515` (cold ACCOUNT premium on the store) `+ 2 × 1,997` (cold SLOAD on
`hookStore` and on `hookCodeLength`) `= 6,509`. **The one-slot figure is measured separately, by
cold/warm on `predictSplitter` — which reads exactly one slot and touches no other account — so the
two 2,000s are a measurement and not an arithmetic story.** That test's assertions were rewritten to
the new decomposition with both bounds, so a third slot entering the read, or one of the two ceasing
to be storage, is red.

⚠️ **THE PER-LAUNCH TOTAL IS ARITHMETIC, NOT A MEASUREMENT, AND IT IS LABELLED THAT WAY.** A launch
additionally reads `lockerImpl` (one cold SLOAD) and `splitterImpl` (cold, then warm on its second
use), so the upper bound is about **four cold SLOADs ≈ 8,000 gas** on a transaction that
`ArgusV4HookedPortal`'s own fork measurements put at ~2.45 M — roughly **0.33%**. **Nobody has driven
a launch on this branch.** `test_MEASURE_2` needs a fork and `make verify` does not run fork tests;
the honest statement is the arithmetic above over a measured per-slot cost, and the verification
round should take the real number.

---

## 5. TESTS

### 5.1 `test/PortalSettablePointersTest` — 28 new tests, six sections

| | what it holds | control in the same file |
|---|---|---|
| **A** the gate | all five entry points refuse a stranger **by selector** | A1-control: the same five calls, same arguments, succeed from the admin |
| **B** the timelock | refused at `eta − 1`, accepted at `eta`; no queue; one-shot; cancel restarts the clock; two queues on one pointer are independent | B4 also asserts a cancel of something unqueued is itself refused |
| **C** the ratchet | lower and EQUAL both refused; a raise sticks and makes the old value illegal; bounded at 30 days; a raise does not move an in-flight `eta` and does bind the next queue | C2 is control and property in one: the raise must land, or C1 passes against a function that refuses everything |
| **D** the candidate | zero; codeless; unchanged; and "moving the pointers moves nothing else" over nine other values | D2 etches one byte and requires the same address to become queueable |
| **E** the bound | §2.1 above | E0 (record is live and a `vm.store` moves it), E2's second clone, E4's forward effect |
| **F** the hook blob | cannot be queued by address; empty refused; the submitted blob is what the hook is built from; each submission gets its own store; the REAL 6 kB hook creation code round-trips; the event carries `keccak256(code)` | F3 asserts against an **independently built preimage**, not the Portal's own arithmetic |

**Every `expectRevert` names a SELECTOR.** That is not style: four of the five gates have a later
refusal they could hit instead, and MS9 below is the measured proof that it matters.

### 5.2 The surface pins, moved as NUMBERS

- `test_HP1` — the external surface is pinned at **42**, was 32. The ten additions are enumerated in
  the test's own header with why each is on the surface, **and why two more that were written were
  removed** (`currentPointer(uint8)` and a public `INITIAL_TIMELOCK_DELAY()`, both restating
  something the surface already answers).
- `test_HP2` — state-changing entry points **7**, was 2. 🔴 **That number has stopped being a bound
  and the test says so.** Its own note demanded, before any of this existed, that "if a third one
  ever arrives, raising this line is not the fix — the fix is a test that measures the modifier."
- 🔴 **`test_HP2b` IS THAT TEST.** It runs `vm.record` over each of the five admin entry points and
  requires the ERC-7201 ReentrancyGuard slot to be absent from the slots each one WROTE — a
  measurement of the compiled function, not of its source text, so a `nonReentrant` reintroduced by
  any route is caught. **Two controls:** a `GuardedProbe` carrying the same OZ modifier must show the
  recorder CAN see a guard write, and a plain function on the same contract must show it does not
  report the slot for everything. Each of the five must also have written SOMETHING, so a reverting
  call cannot pass by writing nothing.
- `test_HP3` — six new forbidden names beside the existing ones (`pause`, `Pause`, `upgrade`,
  `renounce`, `transferAdmin`, `setAdmin`) plus a `set`-PREFIX refusal, which is where an admin role
  could quietly grow into an owner. Prefix and not substring: `stateView()` contains "set" backwards
  and `offset` contains it forwards.

### 5.3 The mutants — `tools/settable-pointers/`, 15 cases, **15/15**

One manifest and one prover, in `make prove`, registered with `make anchors`. Each case deletes ONE
gate and requires the named tests red, the named tests green, and a named message in the output.

`MS1` admin gate · `MS2` timelock check · `MS3` queue not consumed (replay) · `MS4` queue not
consulted · `MS5` ratchet becomes a setter · `MS6` ratchet admits equal · `MS7` ceiling deleted ·
`MS8` raise does not persist · `MS9` zero address · `MS10` F-5 at the setter · `MS11` no-op change ·
`MS12` hook store queued by address · `MS13` empty blob · `MS14` installed hook length short by one ·
`MS15` queue written with no delay.

🔴 **TWO OF THE FIFTEEN ARE IN THE MANIFEST BECAUSE THE FIRST DRAFT OF EACH SURVIVED, AND BOTH
SURVIVALS ARE RECORDED RATHER THAN DELETED — they are findings about the code, not weak tests.**

- **MS9.** Deleting the zero-address check does **not** make the queue accept zero: the F-5
  code-length check one line below catches it. The mutant changes WHICH error is thrown, not whether
  one is, and it is lethal **only because `test_D1` arms `expectRevert` by SELECTOR**. A bare
  `expectRevert` would have passed against it. That is the whole argument for naming selectors,
  measured on this contract rather than recited.
- **MS13.** The empty blob is refused **twice** — by `queueHookCode`'s explicit
  `hookCode.length == 0` and by `_assertCandidate`'s store floor (`code.length < 2`), which is the
  same refusal restated where the install happens. A one-edit mutant survived; the case now carries
  two edits. Two independent guards covering one condition is a fact about the design, and reading
  the survival as a weak test would have been the wrong call.

---

## 6. THE GATE

Every target below was run on this tree, at this branch's tip, and its exit code is reported.

| target | result |
|---|---|
| `make verify` (`anchors` → `census` → `keeper` → `test`) | **exit 0**, 78.7 s |
| `make verify-full` (`verify` + `frozen`) | **exit 0**, 107 s |
| `make prove` (5 provers, tree-mutating) | **exit 0** |

**`make test`: 635 → 665 tests, 0 failed.** +30: 28 in `PortalSettablePointersTest`, 2 in `HP2b`.

**`make anchors`: 270 anchors, 349 verdicts, 8 manifests** — was 254 / 325 / 7. The new manifest
contributes 16 anchors and 24 verdicts. All 270 occur exactly once and all 349 resolve to a declared
test. The Makefile's prose count and `prove-mutant-anchors.mjs`'s "SEVEN manifests" sentence were
both corrected, and the latter's running record of its own drift is kept rather than overwritten.

**`make census`: 160 paths / 41 UNTESTED / 0 VIOLATIONS / 14 contracts / 8 libraries — every one
unchanged.** 🔴 **AND THE FULL PATH TABLE WAS DIFFED RATHER THAN THE COUNT**, because the Makefile's
own comment records how `ArgusV4DevBuy` deleted nine paths while the untested count went DOWN: all
160 rows are byte-identical before and after, verdict for verdict. **No row of mine appears, and
that is a disclosure rather than a pass** — see §7.

**`make frozen`: 10/10 frozen contracts IDENTICAL, `ArgusV4TaxHook` IDENTICAL to its pin
`2419510`, and both positive controls fire** (a perturbed `ArgusFeeLocker` and a perturbed
`ArgusV4TaxHook` each MOVE).

**Not run, and not claimed:** `make test-fork` (needs `ARC_RPC_URL`; neither `verify` nor
`verify-full` runs it), and the `--fork` lanes of the mutant provers.

---

## 7. WHAT I MEASURED, WHAT I REFUSED TO CONCLUDE, AND WHERE MY OWN INSTRUMENTS WERE WRONG FIRST

### Measured
- The four-rung size ladder, compiled, with R0 and R4 both reproducing the repo's own numbers (§3.1).
- The cold-read gas premium and its per-slot decomposition (§4).
- The external surface at 42 and the state-changing count at 7, from the compiled ABI.
- That not one of the five admin entry points writes the ReentrancyGuard slot, per function, with a
  control proving the recorder can see one that does (§5.2).
- 15/15 mutants, two of which are in the manifest because their first drafts survived (§5.3).
- That the census path table is byte-identical over all 160 rows.
- That the launch struct, `LAUNCH_STRUCT_WORDS`, and slots 0 and 1 are untouched (§2.2).

### Refused to conclude
- 🔴 **I did not verify anything on chain.** The Safe at `0xf5A088fd…eeEB` is a value I was handed.
  **Nothing in this repository has read chain 5042 to confirm it is a SafeL2, that it is 2-of-3, or
  who its owners are.** `_preflight` P10d asserts only that the address CARRIES CODE, which
  distinguishes a contract from an EOA and says nothing about which contract. That is written into
  the script's own constant as a caveat and into §2.1 of the runbook as a by-hand deploy-day check.
- 🔴 **No launch was driven.** §E measures the two mechanisms the bound rests on against real state;
  it does not claim to have run `launch()`, and its header says so before its first assertion. The
  per-launch gas delta in §4 is arithmetic over a measured per-slot cost, not a measured launch.
- 🔴 **The census sees nothing I added, and that is a LIMIT rather than a clean bill.** The ordering
  census counts external SENDS; `queueHookCode`'s `create` is a Yul `create`, which its matcher does
  not classify as one. So a RUNTIME contract creation entered this Portal on this branch and the
  instrument that reports "160 paths" cannot see it. The blindness is pre-existing — the constructor
  already did a `create` and was equally invisible — but it is newly load-bearing, because this is
  the first time an untrusted caller's calldata reaches a `create` on this contract. **The audit
  round should not read "160 / 41 / 0, unchanged" as coverage of `queueHookCode`.**
- **I did not re-derive `POINTER_SETTABLE_SET.md` §4.2's leg 2** (no launched contract calls back
  into the Portal). It is cited with its own positive control and is another window's measurement.
- **The +161 for a per-launch `quoteAsset` is still nobody's measurement** (§3.2).

### Where my own instruments were wrong first
- 🔴 **`vm.etch` COPIES CODE AND NEVER STORAGE, AND MOVING FOUR IMMUTABLES TO STORAGE BROKE A TEST
  THAT DEPENDED ON THAT.** `HookFixtureBinding` rebuilds a Portal and etches it at the recorded
  address; every value it derives from used to live in the runtime and travelled for free. It went
  red with this file's own "the salts must be RE-MINED" message — **a correct-looking failure with an
  entirely wrong cause.** Fixed by copying slots 0-7 alongside the code, with two assertions on the
  copy so a missed slot is one sentence instead of a dead fixture. **The salts were never stale.**
- ⚠️ **AND MY FIRST CONTROL FOR THAT FIX WAS ITSELF WRONG.** It compared `recorded`'s
  `hookInitCodeHash` against `built`'s — but the hook's init code contains the PORTAL'S OWN ADDRESS,
  so the two disagree for a correct reason. It failed, and the fix was to rebuild the preimage from
  `type(ArgusV4TaxHook).creationCode` with `recorded` in that slot.
- ⚠️ **TWO TESTS FAILED ON THE ARGUMENT-POSITION TRAP THIS REPOSITORY HAS ALREADY DOCUMENTED TWICE.**
  `portal.MAX_TIMELOCK_DELAY()` and `portal.lockerImpl()` written inline inside the call under test
  are evaluated BEFORE it and CONSUME the `expectRevert`. Same class as
  `ArgusV4HookedSurface.test_W4`'s `positionManager()`. Read into locals, and the note is now in
  both tests.
- 🔴 **THE FIRST DRAFT OF `executePointer` RE-VALIDATED THE CANDIDATE, WHICH IS A GUARD NOTHING CAN
  REACH.** It looked like defence in depth. Removed, with the reachability argument written where the
  code used to be (§1.1).
- 🔴 **I DESTROYED THE WORKING COPY OF `src/ArgusV4HookedPortal.sol` MID-ROUND** by running
  `git checkout -- src/ArgusV4HookedPortal.sol` to undo a hand-planted mutation, on a file with
  hours of uncommitted work. Foundry's build-info no longer carries source, so there was no artifact
  to recover from. It was rebuilt by replaying every edit against `git show HEAD:` — and the
  rebuild is **byte-identical**, confirmed by the compiler: 20,599 runtime / 29,381 init, the same
  two numbers as the build immediately before the loss. **Nothing was lost and nothing is
  approximate, but the near-miss is recorded rather than tidied away:** the correct move was
  `git stash` or a copy, and a plant should be reverted by the same script that applied it.

---

## 8. OPEN FOR THE ROUNDS THAT FOLLOW — NOT DECIDED HERE

1. **No expiry on a queued operation.** A queued change sits until executed or cancelled; there is no
   grace window after which it dies. That bounds nothing against an admin who queues now and executes
   after attention has moved on. It was considered and **deliberately not built**, because it changes
   the liveness properties of a design the client approved in terms; it is named here for the audit
   to rule on rather than added quietly.
2. **`tokenImpl` is Portal #6**, and the first step is widening `IArgusV4LaunchTokenView` so
   `trackerImpl`, `launchConfig` and the token's own `poolManager` can be cross-checked.
3. **The Safe is unverified on chain** (§7).
4. **The per-launch gas delta needs a fork** (§4).
5. **`queueHookCode` is outside the ordering census** (§7).
6. **`test/fixtures/hook-salt-miner.json` must be re-mined** against the new Portal address before
   launch day (§2.3). `HookFixtureBinding` is green today because the Portal in that fixture is
   rebuilt from the fixture's own arguments; the LIVE ceremony is a different question.
7. **`IdentityPortal` is 3,369 over EIP-170** (§3.3), pre-existing and worsened.
