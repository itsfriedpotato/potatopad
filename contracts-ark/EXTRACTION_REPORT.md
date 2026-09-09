# THE HOOK BLOB LEAVES THE PORTAL'S RUNTIME

**Branch:** `feat/portal-hook-blob-extraction`, off `origin/arc-chain` at `84467f5`.
**Nothing deployed, nothing broadcast, no key, no RPC write.** Chain 5042, fork
tests at the repo's own pin.

**THIS ROUND IS THE EXTRACTION ONLY.** No settable pointer, no admin, no owner,
no timelock. `hookStore` and `hookCodeLength` are `immutable` and there is no
function anywhere on the Portal that can move either. The authority half is a
separate round with its own audit, and nothing here prepares for it beyond making
it possible.

---

## 0. WHERE THIS CONTRADICTS THE BRIEF

**0.1 The spike branch carries NO implementation.** The brief says
`spike/portal-upgradeability` at `d5c8578` "proved this works" and asks me to
reuse its harnesses. Its whole diff against `arc-chain` is **three files, all
additions: `SPIKE_PORTAL_UPGRADEABILITY.md`, `test/fork/SpikePortalUpgradeability.t.sol`,
`test/unit/SpikePortalSize.t.sol`** — 1,269 lines, zero changes to `src/`. Its own
§2.1 says the extraction was built "throwaway clone only". So there was nothing to
reuse for the change itself; the harnesses that exist are a fork test about ERC-1967
proxies and a unit test that asserts the blob IS in the Portal's runtime, which is
the assertion this change is designed to invert. **Neither is carried onto this
branch.** `test/PortalHookBlobIdentity.t.sol` is written from scratch, needs no RPC,
and is a strict superset of what the spike's identity test proved.

**0.2 Every headline number in the brief reproduced, except two.**

> ⚠️ **RE-MEASURED 2026-09-09 ON `arc-chain` `90c1273`, AFTER PRs #32, #34 AND
> #33. THE PRE-EXTRACTION COLUMN HAS DRIFTED TWICE; THE POST-EXTRACTION COLUMN
> HAS NOT MOVED AT ALL.**
>
> | | runtime | EIP-170 margin | init code |
> |---|---:|---:|---:|
> | pre-extraction, as first written (`84467f5`) | 24,355 | 221 | 26,151 |
> | pre-extraction, on this branch's merge-base (`daaa586`) | **24,324** | **252** | **26,120** |
> | post-extraction (`90c1273`, this tree) | **17,594** | **6,982** | **26,249** |
>
> So every `24,355 → 17,594` and `221 → 6,982` pair below should read
> **`24,324 → 17,594`** and **`252 → 6,982`**, a saving of **6,730** rather than
> 6,761, and the init delta is **+129** either way. `17,594 / 6,982` is the same
> number it was when first written, re-measured rather than assumed — which is
> the finding: three merges moved the base and did not touch the result.
>
> ⚠️ **NEITHER PRE-EXTRACTION NUMBER DESCRIBES THE PORTAL THAT IS ACTUALLY
> DEPLOYED.** `DEPLOYED.md` records the live Portal at **24,202 / 374**. It is a
> third build again, and no number in this report was ever about it.

| brief | measured here | verdict |
|---|---|---|
| Portal 24,355 → 17,593 | 24,355 → **17,594** | **off by one byte** — my constructor carries two guards where the spike carried one |
| headroom 221 → 6,983 | 221 → **6,982** | same one byte |
| hook init-code hashes byte-identical | byte-identical, and asserted as a **full byte-array equality**, not a hash | reproduced, strengthened |
| 603/603 unit | 603/603 at baseline, **614/614** here (11 added) | reproduced |
| 896/896 previously-green fork | **896** green at baseline, **896** green here | reproduced |
| +3,270 gas per launch | **+3,273** cold, **+773** warm — see §5 | reproduced, and the brief's number is the cold one |
| extraction + latch + crank at 18,316 | **not attempted** | out of scope this round |

**0.3 The brief says nine fork tests are red at tip. There are nine, plus a
tenth that is the endpoint.** Measured at `84467f5` before touching anything:
**895 passed / 10 failed**, and the tenth is
`MeasureForkFidelityTest.test_forkedBalanceOfMatchesLiveAtEveryRepoPin` dying on a
Cloudflare `429 edge_rate_limited` from `rpc.arc-scan.org`. Re-run alone it is
10/10 green. So the real baseline is **896 / 9**, which is the brief's number.

🔴 **AND IT IS ONE FLAKE PER FULL RUN, ON A DIFFERENT SUITE EACH TIME, ON A WARM
CACHE AT DEFAULT PARALLELISM.** Baseline: `MeasureForkFidelityTest`, a
`vm.createSelectFork` that could not instantiate. Final run: `HookedMathParityTest`,
`EVM error; database error: failed to get storage … 429`. Both green re-run alone.
**The `Makefile`'s own note says "WARM, default parallelism — 6 runs, ALL GREEN".
That did not hold here**, on a warm `~/.foundry/cache/rpc/5042`, three full runs,
one 429-derived failure in each. It is recorded rather than worked around: the
correct reading of a full fork run on this endpoint is *"9 reds plus whatever the
endpoint ate this time"*, and any tenth red must be re-run alone before it is
called a regression. Both of the shapes the `Makefile` predicts were seen.

**0.4 🔴 `make verify` IS RED AT `origin/arc-chain` IN THREE OF ITS FOUR STAGES,
AND NOT BECAUSE OF THIS CHANGE.** Reproduced identically on a pristine `git clone`
of the repo at `84467f5` with `make setup` run into it — see §7.

---

## 1. WHAT CHANGED

`_hookInitCode` used to be:

```solidity
return abi.encodePacked(type(ArgusV4TaxHook).creationCode, abi.encode(...nine...));
```

The literal put 6,078 bytes into the Portal's runtime. It is now:

```solidity
return abi.encodePacked(_readHookCode(hookStore, hookCodeLength), abi.encode(...nine...));
```

`type(ArgusV4TaxHook).creationCode` is referenced in the **constructor and nowhere
else**, so the blob lives in the Portal's *init* code and never in its runtime.
The constructor deploys a store contract whose runtime is `0x00 || creationCode`
and records its address and the length as `private immutable`s.

**`private`, not `public`, and that cost 124 bytes.** `HookedPortalSurfacePin`
pins the Portal's external surface at exactly 32 entries; two public getters make
it 34. Nothing off chain needs either value — the question a caller has is
`hookInitCodeHash`, which is public and unchanged.

**The leading `STOP`** means a CALL to the store halts instead of executing the
hook's constructor in the store's context; readers copy from offset 1.

**There is no `ArgusV4HookStore.sol`.** The store's init code is built by the
Portal, deployed by the Portal, and verified by the Portal before either immutable
is written. No second deployer exists to mis-wire, and no constructor argument was
added.

### 1.1 The two constructor guards, and why there are two

```solidity
if (keccak256(store_.code) != keccak256(abi.encodePacked(bytes1(0x00), hookCode)))
    revert HookStoreMalformed();     // were the right bytes WRITTEN?

if (keccak256(_readHookCode(store_, hookCode.length)) != keccak256(hookCode))
    revert HookStoreUnreadable();    // does the PRODUCTION READER return them?
```

The second runs through **the same private function `_hookInitCode` calls** —
same offset, same length, same `EXTCODECOPY`. It takes its inputs as arguments
rather than reading the immutables because Solidity forbids reading an immutable
during construction, and a second *copy* of the reader that happened to agree
would prove nothing about the one that ships.

Neither guard can see the other's failure. Mutant **MB6** in §4 is the case that
proves that rather than asserting it.

---

## 2. THE PROPERTY, PROVEN BY EQUALITY

`test/PortalHookBlobIdentity.t.sol` — **unit, no RPC, no fork**, so it runs in
`make test` and `make verify`. That placement is deliberate and is the reasoning
`HookCreationCodePin.t.sol` already gives at length: `make verify` does not run
fork tests, so a guard that lives only there is a guard the person who breaks this
will not run.

**The load-bearing construction: both expressions live on ONE instance.**
`address(this)` is inside the preimage, so two Portals — one of each shape —
legitimately produce different bytes for the same nominal inputs and cannot be
compared to each other at all. `IdentityPortal` therefore carries
`legacyHookInitCode` (the pre-change body, copied character for character from
`84467f5`) beside `currentHookInitCode` (which calls the shipped internal, not a
copy of it), so the comparison holds every input fixed including the address.

| test | what it asserts |
|---|---|
| `test_A1` | **Full byte-array equality** of the two bodies over 12 input triples (3 splitters × 2 buy legs × 2 sell legs), plus a length assertion first so a mismatch names which one moved |
| `test_A2` | CONTROL: one basis point on the sell leg, and one bit of the splitter address, each change the bytes — so `assertEq` on two byte arrays is not vacuous |
| `test_B` | `hookInitCodeHash` equals a preimage rebuilt from the compiler's own `type(ArgusV4TaxHook).creationCode`, not from anything the Portal said |
| `test_C` | `predictHook` is `keccak256(0xff ‖ portal ‖ salt ‖ hash)[12:]` over that hash |
| `test_D` | **A real CREATE2**, from the bytes the Portal handed over, at a mined salt, lands exactly where the hash said — and **all nine constructor arguments are read back off the deployed hook** |
| `test_D_control` | 32 unmined salts, 32 off-target addresses — so "carries REQUIRED" is a property of the mining and not of every address |
| `test_F` | The blob is **not** in the Portal's runtime, **is** in the store's at offset 1, the store is exactly `STOP ‖ creationCode` by whole-content hash — with the identical search finding it in the store (positive control) and finding a fabricated 64-byte needle in neither (negative control) |
| `test_G` | A CALL to the store halts and returns nothing — **gated on the store having code**, see §8.2 |
| `test_H` | The EXTCODECOPY's cold and warm cost, §5 |
| `test_I` | What the Portal's construction costs, once, §5 |
| `test_J` | The one address that DOES move, §2.2 |

**And the end-to-end version already existed and stays green.**
`test/fork/ArgusV4HookedLine.t.sol:510` asserts `L.hook == predictedHook` on every
launch its base helper drives — the deployed hook is the mined address — and
`AuditHookedPortalMiningTest`'s `test_F6`/`test_F7` drive the same seam. Those are
fork tests over real launches through `_deployHook`'s CREATE2, and all of them are
in the 896 that stay green.

### 2.2 🔴 THE ONE ADDRESS THAT DOES MOVE, AND IT IS NOT A HOOK

"No hook address moves" is exact. **"No address moves" is not**, and the
difference is worth a paragraph rather than a footnote.

Every address a launch produces is CREATE2 and therefore a pure function of code
and salt — the token and the splitter through `Clones.cloneDeterministic`, the
hook through raw CREATE2 — **except one.** `launch()` contains exactly one plain
CREATE: `Clones.clone(lockerImpl)` at `ArgusV4HookedPortal.sol:1093`. A plain
CREATE address is `keccak(rlp(sender, nonce))`, and the store now consumes the
Portal's **nonce 1**. **So every locker this Portal will ever produce lands one
nonce later than it would have.**

> 🔴 **CORRECTED BY THE REMEDIATION — AUDIT F-3 AND F-5.** This paragraph
> originally cited `:932`, which is the **baseline** line number; on this tree
> `:932` is `code = new bytes(n);` inside `_readHookCode`. It also said the first
> locker lands at the Portal's **nonce 2** here and would have landed at **nonce
> 1** on `arc-chain`. **Both numbers were wrong, and they were wrong for a reason
> that had never been run: CREATE2 CONSUMES THE CREATOR'S NONCE.** `_deployParts`
> performs two CREATE2s before the locker's plain CREATE — the splitter's
> `cloneDeterministic` (`:1087`) and the hook's raw `create2` (`:1090`) — so the
> ledger is **store 1, splitter 2, hook 3, LOCKER 4, token 5.**
>
> **MEASURED IN BOTH TREES, on a real launch on chain 5042, not reasoned about:**
>
> | | `84467f5` (no store) | this branch |
> |---|---:|---:|
> | Portal nonce after construction | **1** | **2** |
> | Portal nonce after one launch | **5** | **6** |
> | first locker's nonce (solved by search) | **3** | **4** |
>
> **The +1 shift — the substantive claim — is correct and unaffected.** Only the
> slots named were wrong.

**The bound, checked rather than asserted.** There is `predictToken`,
`predictSplitter` and `predictHook` on the Portal and **no `predictLocker`**; the
salt miner does not touch it; the keeper reads the locker from `launches()` word 3
and its one nonce walk — `walkDeployer` at `tools/keeper/lib/discover.mjs:247`,
over `contractAddress` from `lib/abi.mjs:183` — walks the **deployer's**
nonces to find pads, not a Portal's to find lockers. The Portal's own deployment
address is unaffected, because the store is created *by the Portal*, so it spends
the Portal's nonce and not the deployer's.

**How it is pinned now, in two places, because one of them cannot do the job
alone.** `test_J` (unit) asserts the store is at nonce 1, that something is
actually there, and that the Portal leaves its constructor on nonce **2** — which
is the whole of the +1, and is the assertion that goes red on `84467f5` with
`1 != 2`. `HookedNonceLedgerTest.test_N1` (fork) does the part a unit test cannot:
it drives a real launch, derives `computeCreateAddress(portal, 4)`, and asserts
**this launch's locker is the contract sitting at it**, with its `poolId()` read
back as the control.

> ⚠️ **`test_J`'s SECOND ASSERTION USED TO BE A FICTION.** It required
> `computeCreateAddress(plain, 2)` to be empty, labelled *"CONTROL: something
> already occupies the slot the first locker will take"*. Nonce 2 is consumed by
> a **CREATE2**, and nothing a CREATE2 deploys is addressable from a nonce, so
> that address will **never** hold anything on either branch. It was a green
> assertion about a slot no contract can ever occupy. Replaced, not deleted.

### 2.1 Shown red on the pre-change source

Requirement, and it was run rather than reasoned. `git show
origin/arc-chain:…/ArgusV4HookedPortal.sol` was written over `src/`, the suite run
in a private artifact directory, and the file restored and sha-checked:

```
Suite result: FAILED. 7 passed; 4 failed

[PASS] test_A1 test_A2 test_B test_C test_D test_D_control test_I   <- must pass on BOTH
[FAIL: the hook creation code is STILL in the Portal's runtime]                       test_F
[FAIL: there is no store at nonce 1 - this test would pass vacuously ...: 0 != 6110]  test_G
[FAIL: CONTROL: no cold premium - the store was already warm: 9 < 2400]               test_H
[FAIL: CONTROL: there is nothing at nonce 1 to have taken it: 0 <= 0]                 test_J
```

> ⚠️ **THE `6110` IN `test_G`'s LINE IS THE TRANSCRIPT AS IT WAS PRINTED AND IS
> LEFT ALONE.** It is the store's runtime length at the time of that run.
> `ArgusV4TaxHook` has since shrunk by 31 bytes on `arc-chain`, so the same run
> today prints `0 != 6079`. Re-measured directly: hook creation code **6,078**,
> store runtime **6,079** (`0x00 || hookCode`, the construction the constructor's
> own round-trip guard asserts). Rewriting a quoted failure message would make
> this block a paraphrase rather than a record.

**Four of the eleven are change-detectors and go red.** The other seven are
**invariance** tests: they are supposed to pass on both shapes, and a test that
changed its verdict when the answer must not change would be the wrong instrument.
What proves *those* are live is §4, not this table.

---

## 3. WHAT MUST NOT REGRESS — ALL FIVE

**(1) `_hookInitCode` is still `internal virtual`, and the override still
reaches `{HookSaltInvalid}`.** The change rewrote the body and touched neither
the signature, the mutability nor the `virtual`. All four `internal pure override`s
in `test/utils/ArgusV4HookedPortalHarness.sol` compile unchanged, and
`AuditHookedPortalRefusalReachTest.test_H5_hookSaltInvalidFiresAgainstAHookThat
DoesNotCheckItself` — the only route to a refusal whose real-instance count is
zero — **passes on the fork** (`8 passed; 0 failed` in that suite). No test was
deleted.

**(2) The store cannot be deployed wrong silently.** Two constructor guards, §1.1,
and mutants MB1/MB4/MB5 in §4 each turn a malformed store into a **failed deploy**
naming which half broke. There is no runtime path to either error and no override
flag.

**(3) Size delta for every contract that moved.** Measured with `forge build
--sizes` on both trees, same flags, same compiler.

| contract | runtime before | after | Δ | init before | after | Δ |
|---|---:|---:|---:|---:|---:|---:|
| **`ArgusV4HookedPortal`** | 24,355 | **17,594** | **−6,761** | 26,151 | 26,280 | +129 |
| ↳ *re-measured `daaa586` → `90c1273` (§0.2)* | *24,324* | *17,594* | *−6,730* | *26,120* | *26,249* | *+129* |
| `ArgusV4HookedPortalCurveHarness` | 17,928 | 17,928 | **0** | 19,724 | **26,596** | **+6,872** |
| `ArgusV4HookedPortalPositionHarness` | 17,718 | 17,718 | **0** | 19,514 | **26,386** | **+6,872** |
| `ArgusV4HookedPortalUncheckedHookHarness` | 17,402 | 17,402 | **0** | 19,198 | **26,070** | **+6,872** |
| `ArgusV4HookedDevBuyHarness` | 17,726 | 17,726 | **0** | 19,536 | **26,408** | **+6,872** |
| `DeployArgusV4Hooked` (script) | 140,256 | 140,385 | +129 | 140,304 | 140,433 | +129 |
| the store (new, deployed by the constructor) | — | **6,079** | new | — | 6,089 | new |
| `IdentityPortal` (new, test only) | — | 24,814 | new | — | 33,561 | new |

> ⚠️ **THE FOUR HARNESS INIT DELTAS WERE `+6,903` AND ARE NOW `+6,872`, AND
> THAT IS THE HOOK, NOT THE EXTRACTION.** Each harness embeds the hook's creation
> code once; `ArgusV4TaxHook` lost 31 bytes on `arc-chain`, so 6,903 − 31 = 6,872
> on all four, the same −31 four times. Their *runtime* columns are unchanged,
> which is the row that carried the argument. The `DeployArgusV4Hooked` row below
> was **not** re-measured: `forge build --sizes --json` does not emit `script/`
> contracts on this toolchain, so it stands as originally measured.

**Six contracts moved out of 286 compiled** (295 compile here now). EIP-170
margin **221 → 6,982** — **252 → 6,982** re-measured, §0.2 — a
31.6× improvement. EIP-3860 margin on the Portal's init code is 22,872; the worst
harness keeps 22,525.

🔴 **THE COST THIS MOVES RATHER THAN REMOVES, STATED PLAINLY.** The four harnesses'
**runtime is byte-for-byte unchanged** — that is the `private` decision paying for
itself — but every subclass of the Portal now carries the blob in its **creation**
code, +6,903 each, because it inherits the constructor that deploys the store. On
chain that is one Portal; in the test tree it is four contracts that will never
launch and never read the store, paying ~1.25 M gas each to build a store they
discard. It is invisible to EIP-3860 and it is real.

`DeployArgusV4Hooked` moved by exactly +129 in both creation and deployed size —
the same +129 as the Portal's init code, because the script embeds it. Two numbers
that had to agree, and do.

**(4) Gas delta on launch, measured twice.** §5.

**(5) The frozen line, proven by equality with a positive control.** §6.

**(6) The census does not move, and that was checked as a SET, not a count.**
Added 2026-09-09. The extraction removes ~6.7 kB from the Portal's runtime, so
the obvious hazard is that it takes a *send path* out of the census's field of
view with it — which is the exact failure `ArgusV4DevBuy` produced when it
deleted nine paths and said nothing.

MEASURED, `arc-chain` `90c1273` against this branch:

```
contracts 14   libraries 8   UNTESTED: 41 of 160 paths      exit 0
```

and the FULL census output — every path row, not the summary line — is
**byte-identical between the two trees. Zero lines differ.** No row arrives, no
row leaves, no verdict changes. There is no row on this branch's account to
name, because the branch adds none.

🔴 **AND THE DIFF WAS SHOWN ABLE TO SEE A CHANGE BEFORE THAT `IDENTICAL` WAS
BELIEVED**, because an identical diff from a broken comparison looks exactly the
same. The same command against `daaa586` reads **42 of 161** and exits **2** on
the pin, and the full-table diff names the single departure:

```
-    ok  R1  _allocate  via:_pushQuote  UNTESTED (low-level send whose success is never read)
```

`ArgusV4HookedSplitter._allocate (via:_pushQuote)` — one row out, nothing in,
which is PR #34's own accounting reproduced here from the object store rather
than accepted from its report.

---

## 4. THE MUTANTS

`tools/blob-extraction/prove-blob-mutants.mjs` + `mutants.json`. Seven cases,
**7/7**, seconds rather than hours: one unit suite, no RPC, no fork. It borrows
its restore machinery verbatim from `tools/hooked-line/prove-hooked-mutants.mjs`
(backups beside the file, stale-`.mutbak` refusal, undo defined before the first
edit, traps on SIGINT/SIGTERM/uncaught/exit, sha verification after every case).

**It measures its own baseline first.** If the suite is not green before the first
mutation, every red below it is meaningless, so the run refuses.

| id | the defect | killed by |
|---|---|---|
| **MB1** | `EXTCODECOPY` offset `1 → 0` | **constructor**, `HookStoreUnreadable` |
| **MB2** | the **production call site** reads one byte short | `test_A1`, `test_B`, `test_D` — `test_C` **required to stay green** |
| **MB3** | `treasury` and `quoteAsset` swapped in the nine-argument tail | `test_A1`, `test_B`, `test_D`'s read-back — `test_C` green |
| **MB4** | store stub copies from offset 11: truncated, unprefixed, **right length** | **constructor**, `HookStoreMalformed` |
| **MB5** | STOP prefix → `0xFE`, one byte wrong, nothing shifted | **constructor**, `HookStoreMalformed` |
| **MB6** | MB5 **with the constructor's content guard neutered** | `test_F` and `test_G` only — A1/B/C/D all green |
| **MB7** | `hookCodeLength` recorded one short (the immutable, not the call site) | `test_A1`, `test_B` |

**MB1 and MB4 are the pair the brief asked for** — an offset `1→0` and a wrong
store prefix killed by the constructor's own guard. **MB2, MB3, MB5, MB6 and MB7
are the ones I found beyond it**, and two of them are the interesting ones:

🔴 **MB2 AND MB3 REQUIRE `test_C` TO STAY GREEN, AND THAT IS THE POINT.**
`predictHook` is CREATE2 over `hookInitCodeHash`, and under those mutations both
are computed from the **same wrong bytes**, so they agree with each other while
agreeing with nothing else. **A suite built only on internal consistency passes
both mutants.** Only the assertions that compare against an *independently built*
preimage kill them. MB3 in particular produces init code of exactly the right
length whose hash is exactly as self-consistent, and it deploys — it is simply a
different hook with the treasury and the quote asset exchanged. `test_D`'s
read-back of all nine immutables is the only thing in the file that can name
*which* argument moved.

🔴 **MB6 IS THE LAYERED-DEFENCE CASE.** With guard (1) neutered, a mis-prefixed
store passes guard (2) — the reader starts at offset 1 and gets the right bytes —
so **every identity test still passes and no hook address moves.** What is left
wrong is that the Portal vouches for an address whose first byte is not `STOP`.
Only `test_F` and `test_G` see it. That is why the constructor has two guards and
not one, and removing either is not a simplification.

**A compile failure is not a dead mutant**, and the harness checks for it by name.

### 4.1 The restore path was exercised for real, by accident

A verification run of this harness in a throwaway clone was **SIGKILLed mid-MB5**,
which is the one way to end it that the process traps cannot catch — they cover
`SIGINT`, `SIGTERM`, an uncaught exception and `exit`, and nothing catches
`SIGKILL`. The next invocation printed:

```
*** STALE BACKUP src/ArgusV4HookedPortal.sol.mutbak - a previous run did not restore.
*** Compare it against the working file, then delete it. Refusing to run.
```

**It refused rather than comparing a mutant against a mutant**, the mutated source
was sitting there with `hex"FE"` where `hex"00"` belongs, and the `.mutbak` beside
it was byte-identical to `HEAD`. So the two defences that are *not* traps — the
backup lives next to the file, and a leaked backup is a hard refusal — are the
ones that mattered, and they are the ones written for exactly this. Restoring from
the backup and re-running gave `7/7` and `FINAL: git status is unchanged across the
run (tree clean)`.

This happened in `/private/tmp`, never in the repository; the working tree here was
committed and clean throughout.

---

## 5. GAS

### 5.1 On launch — the deterministic fixture, twice each

`test/fork/ArgusV4HookedMeasure.t.sol:test_MEASURE_2` wraps a real hooked
`launch()` in `gasleft()`, on a fixed token salt and a deterministically mined
hook salt. Because `hookInitCodeHash` does not move, the mined salt does not move
and the launch is reproducible to the gas unit.

| | run 1 | run 2 |
|---|---:|---:|
| before (`84467f5`) | 2,870,454 | 2,870,454 |
| after | 2,871,227 | 2,871,227 |
| **Δ** | **+773** | **+773** |

Two controls in the same runs, both byte-identical across the change: the
*unhooked* Portal's launch (1,161,176) and the isolated CREATE2 of the mined hook
(1,077,821). So the delta is attributable to the hooked Portal, not to fork drift.

### 5.2 🔴 THAT NUMBER IS THE WARM ONE, AND A LAUNCH ON CHAIN PAYS THE COLD ONE

`+773` is too small for a cold `EXTCODECOPY`, which is where I stopped and
measured instead of reporting it. `test_H` warms the Portal with `treasury()` —
**without touching the store** — and then reads twice:

```
hookInitCodeHash, store COLD   21,906
hookInitCodeHash, store WARM   19,397
EIP-2929 cold-account premium   2,509
```

**`test_MEASURE_2`'s `setUp` creates the store, so by the time the launch runs the
address is already in the access list.** An ordinary transaction's access list
holds `tx.origin`, the target and the precompiles — not this store — so the one
`EXTCODECOPY` a launch performs is **cold**.

**The on-chain figure is `773 + 2,509 = 3,282`.** Measured independently as a
first-call-in-frame delta: **23,136 → 26,409 = +3,273**. The two routes agree to
**9 gas, 0.27 %**, and the residual is where the measurement overhead lands.

**Two more witnesses fell out of the fork runs, unasked, and they split the same
way.** `HookSaltMinerCrossCheck.test_D` went 123,302 → 126,575 = **+3,273** (cold,
identical to the direct reading); `AuditHookedPortalStrandedCostTest.test_V3`'s
refusal went 2,129,366 → 2,130,139 = **+773** (warm). Four readings, two clean
groups, and the group a reading lands in is decided by whether its fixture touched
the store first.

**Reported: +3,273 gas per launch. The brief's +3,270 is the same number and is
the cold one.**

### 5.3 The deploy got CHEAPER

`test_I`, measured rather than computed:

| | gas |
|---|---:|
| Portal construction, before | 4,944,023 |
| Portal construction, after | **4,884,882** |
| **Δ** | **−59,141** |

6,730 fewer runtime bytes at 200 gas each is 1,346,000 saved (§0.2; it was
written as 6,761 → 1,352,200 against the older base); the store's 6,079
bytes plus the CREATE cost about 1,248,000; the two guards, the `store.code` copy
and the extra memory eat the rest. **Break-even against +3,273 per launch is about
18 launches** — after which the extraction is a net cost, before which it is a net
saving. That is a footnote, not an argument: nobody should do this for the gas.

---

## 6. THE FROZEN LINE

`out/*.json` for every contract compiled from `src/` and `script/`, fingerprinted
as sha256 over **creation bytecode, deployed bytecode and the raw metadata
string** — three hashes, not one — before and after, `forge build --force --skip
'test/**'` both times.

**48 of 51 contracts are byte-identical in all three.** That includes every
deployed contract on the line: `ArgusV4TaxHook`, `ArgusV4HookedSplitter`,
`ArgusV4HookedLocker`, `ArgusV4LaunchToken`, `ArgusV4RewardTracker`,
`ArgusV4LaunchConfig`, `ArgusV4Portal`, `ArgusV4FeeLocker`, `ArgusPortal`,
`ArgusTaxToken`, `ArgusDividendTracker`, `ArgusTaxProcessor`, `ArgusFeeLocker`,
and the libraries `ArgusV4DevBuy`, `ArgusV4Curve`, `ArgusV4Liquidity`,
`ArgusUnits`, `TickMath`, `ArgusConstants`, `ArgusErrors`, `ArgusV4HookFlags`.

**Three moved, and all three are the change:**

| | what moved |
|---|---|
| `ArgusV4HookedPortal` | creation 26,151 → 26,280, deployed 24,355 → 17,594, metadata — the contract under change (re-measured on `daaa586` → `90c1273`: creation 26,120 → 26,249, deployed 24,324 → 17,594; §0.2) |
| `IArgusV4LaunchTokenView` | metadata only. It is an *interface declared inside `ArgusV4HookedPortal.sol`*, so its metadata `sources` carries that file's hash. Zero bytecode either way |
| `DeployArgusV4Hooked` | creation and deployed both +129, metadata. It imports the Portal and embeds its creation code, so +129 is the Portal's init-code delta, exactly |

**`ArgusV4TaxHook`'s creation code is unchanged, hash and length.**
`HookCreationCodePin` — `0x20806181…`, 6,078 bytes — is green in the 614.
(⚠️ this line read `0x9c0e9a3e…`, 6,109 — the FIRST of three generations of that
pin. `DEPLOYED.md` records the sequence `0x9c0e9a3e…` → `0xf9ced1b5…` →
`0x20806181…`; the last is what `test/HookCreationCodePin.t.sol:103` pins and
what this tree measures. The CLAIM was and is true — the hook is unchanged
*across the extraction* — it was the identifiers that went stale.)

### 6.1 The positive control

A single comment appended to `src/ArgusV4TaxHook.sol`, rebuilt, fingerprinted,
reverted. **It moved 16 contracts** — the hook, everything importing it, and the
deploy script — every one of them with **identical byte lengths and different
hashes.** So the instrument detects a metadata-level move with no size change,
which is precisely the class of difference the 48-contract claim above rests on.
It also re-demonstrates `HookCreationCodePin`'s own thesis: a comment-only edit to
the hook moves its creation-code hash, and therefore every mined salt.

---

## 7. THE TWO THINGS THE LAST RUN LEFT BROKEN

### 7.1 A fresh clone — measured, not argued

`git clone` of this repository into a clean directory, `make setup`, then each
gate. **`contracts-ark/lib/` is gitignored and `make setup` restores it, and that
works:** OpenZeppelin comes back **byte-identical** to the local tree
(`diff -rq` over `contracts/`, no output) and `remappings.txt` regenerates to the
same five lines.

**WHAT A FRESH CLONE CAN DO:**

Repeated against a **clean `git clone -b feat/portal-hook-blob-extraction` of the
commit itself**, not the working tree, so nothing untracked can be load-bearing:

* `make setup` — clean.
* `forge build --sizes` — `ArgusV4HookedPortal 17,594 / 26,280 / 6,982 / 22,872`,
  identical to this machine. **Re-measured on `90c1273` the four columns are
  `17,594 / 26,249 / 6,982 / 22,903`** — the runtime pair is unchanged and the
  init pair moved with `arc-chain`, not with this change (§0.2). ⚠️ **And
  `forge build --sizes` now EXITS 1 on `arc-chain` itself**, on `IdentityPortal`
  (24,783 runtime, 207 over EIP-170) — test-only, oversize by construction
  because it carries the store *and* `legacyHookInitCode` (§2.1). An earlier
  revision of this report called that a difference between this branch and
  `arc-chain`; #33 merged `IdentityPortal`, so it is now true of both and is not
  this branch's to disclose. `make build`, `make test` and `make verify` do not
  pass `--sizes` and are unaffected.
* **`make test` — 614 passed, 0 failed.**
* **`node tools/blob-extraction/prove-blob-mutants.mjs` — 7/7**, and
  `FINAL: git status is unchanged across the run (tree clean)`.

**WHAT A FRESH CLONE CANNOT DO, AND NEITHER CAN THIS MACHINE.** All three of the
following fail **identically** in the fresh clone at `84467f5` and in the local
tree, so they are pre-existing and none is caused by this change:

1. **`make anchors`** — `4 of 170 anchors are not pointed at exactly one place`:
   **MN3, MN4, MN6, MN7**, all in `tools/v4-hooked-deploy/mutants.json` against
   `src/ArgusV4HookedPortal.sol`, each `OCCURS ZERO TIMES`. The identical four ids
   in the pristine clone. Four mutants are not being applied at all.
2. **`make census`** — `INSTRUMENT SAW 8 LIBRARIES, EXPECTED 7`. The pin in the
   `Makefile` was `--expect-libraries 7`; the census saw an eighth. Refuses to
   report, exits 2.
   🔴 **THIS LINE NAMED THE WRONG LIBRARY AND THE NAME IS CORRECTED HERE.** It
   said the eighth was `ArgusV4HookFlags`. It is not: `ArgusV4HookFlags` is
   declared in `src/ArgusV4TaxHook.sol` and was ALREADY present at `af9fa26`,
   the commit that wrote `--expect-libraries 7` and exited 0 counting it — so it
   was one of the seven. The eighth is **`ArgusV4Curve`**
   (`src/libraries/ArgusV4Curve.sol`), added by `e5ab247`. Verified here in two
   moves rather than taken from the report that found it: the file is ABSENT at
   `af9fa26` and at `e5ab247^`, and PRESENT at `e5ab247`, while
   `library ArgusV4HookFlags` is in `src/ArgusV4TaxHook.sol` at `af9fa26`.
   ✅ **AND THE GATE IS NO LONGER RED.** PR #34 restated the pin to
   `--expect-libraries 8 --expect-untested 41`; `make census` exits **0** on this
   tree.
3. **`make keeper`** — `keeper.test.mjs`, suite *"the hooked line"*,
   `ERR_ASSERTION actual: 10, expected: 9`. Its `nineWords` fixture returns nine
   words for `launches()`; the shipped struct returns **ten** since the bond field
   was appended, and `readLaunch` refuses on a word-count mismatch. **The keeper's
   hooked-line fixture is stale against the Portal's tenth word** — the same class
   of defect as the stale hook-salt fixture, in a second place.

None of the three is in this round's scope (`src/`, `test/`, `script/`, `*.md`),
and fixing them here would put unrelated tool changes inside an extraction that
has to be verifiable by equality. **They are reported, not repaired.**

🔴 **AND ONE MORE THAT NOBODY HAS WRITTEN DOWN: `make setup` PINS OPENZEPPELIN AND
DOES NOT PIN `forge-std`.** `forge install foundry-rs/forge-std --no-git` carries
no tag, so a fresh clone gets whatever master is that day. Measured: the fresh
clone's `lib/forge-std/src/StdConfig.sol` and `StdStorage.sol` **differ from this
machine's**, while OpenZeppelin at `@v5.6.1` is byte-identical. It does not touch
deployed bytecode — nothing under `src/` imports `forge-std`, and §6's fingerprint
is over `src/` and `script/` — but it means two people running `make test` are not
necessarily running the same test framework. One character (`@v1.x.x`) fixes it.

### 7.2 The nine reds — which are theirs and which are mine

Baseline at `84467f5`: **895 / 10 raw → 896 pass / 9 fail** after re-running the
one rate-limited suite alone. On this branch: **895 / 10 raw → 896 pass / 9 fail**,
the tenth being `HookedMathParityTest` on a 429 (§0.3), `5 passed; 0 failed` when
re-run by itself. **The nine are the same nine, one for one.**

| red | mine? |
|---|---|
| `HookSaltMinerCrossCheck` `test_A` `test_B` `test_C` `test_D` `test_F` `test_G` `test_H` (7) | **no** — the stale `test/fixtures/hook-salt-miner.json`, being fixed in another window. Untouched here. |
| `HookedC7ExemptionTest.test_C1` — the hook's external surface is 24, the pin says 20 | **no** — pre-existing, and the hook is byte-identical on this branch |
| `AuditHookedPortalStrandedCostTest.test_V3` — refusal gas ≥ 2,000,000 | **no** — red at 2,129,366 before this change and 2,130,139 after. The +773 is mine; **crossing the 2,000,000 threshold was not** |

> ⚠️ **RE-RUN 2026-09-09 ON `arc-chain` `90c1273`: THE FORK SUITE IS NOW
> `915 pass / 1 fail` OF 916, AND `test_V3` IS THE ONLY RED LEFT.** The other
> eight above have been fixed upstream. `test_V3`'s number has ALSO moved and
> the move is not this branch's:
>
> | tree | `test_V3` refusal gas |
> |---|---:|
> | `daaa586`, this branch's merge-base | **2,123,073** |
> | `90c1273`, `arc-chain` unmodified | **2,123,843** |
> | this branch | **2,123,843** |
>
> **+770 between `daaa586` and `arc-chain`, and +0 for this branch.** Measured by
> running the single test in three worktrees, not inferred: the arc-chain and
> branch runs agree to the gas AND to the harness's own `gas: 6829364`, while
> `daaa586` reads `6825324`. The fork is pinned at `ArcPoolFixture.FORK_BLOCK`
> 18,050,000, so this is not chain drift — it arrived with PRs #32/#34/#33.
> **Anyone quoting 2,123,073 as the current baseline is quoting `daaa586`.**
> Nobody has yet looked at *why* the refusal costs two million gas, which is the
> thing the assertion message has been asking for across four different numbers
> now (2,129,366 → 2,130,139 → 2,123,073 → 2,123,843).

**ONE test needed changing, and it is the repo's own control catching this
change.** `AuditHookedPortalMiningTest.test_G2` carried
`assertGt(portalSize, 20_000, "CONTROL: the size probe is not reading the
Portal")`, and 17,594 is under it. That control is *right* — a number that fell
6,761 bytes is exactly what a mis-aimed probe looks like — so it is lowered to
10,000 **deliberately, with the reason recorded in its natspec**, and:

* the bound that matters, `assertLt(portalSize, 24_576)`, is **unchanged**;
* a **new** assertion replaces what was weakened: the headroom must now exceed the
  hook's entire creation code. The property the extraction bought is "another
  hook's worth of margin", and a test that only said "under the limit" could not
  tell whether it had been kept.

Nothing else in `test/` changed except natspec that had become false, and
`test/PortalHookBlobIdentity.t.sol`, which is new.

---

## 8. WHERE MY OWN INSTRUMENTS WERE WRONG FIRST

**8.1 `test_F` failed on its first run against my own change, and it was right
to.** It read `IdentityPortal` — the harness that carries `legacyHookInitCode`,
which *contains the literal by construction* — and reported "the hook creation
code is STILL in the Portal's runtime". 24,814 bytes. The extraction had worked;
the test was asking the wrong contract. A second, plain `ArgusV4HookedPortal` was
added to the fixture for exactly that read, and both numbers are now logged side
by side so the next reader cannot repeat it.

**8.2 `test_G` PASSED ON THE PRE-CHANGE SOURCE, WHICH MADE IT WORTHLESS.** A CALL
to a **codeless** address succeeds and returns nothing — byte-for-byte the
assertion "the store halts and returns nothing". Run against `84467f5`, where
nothing exists at nonce 1, every assertion in it passed with `store.code.length ==
0`. A test that cannot tell *inert because it halts* from *inert because it is not
there* is not testing the STOP prefix. It now asserts the store's exact length
first, and goes red on the pre-change source.

**8.3 My mutation harness reported three of seven cases WEAK when the fault was
the harness.** It looked for `/setup failed/i` — what forge prints when a `setUp`
reverts inside a **fork**. The real line here is `[FAIL: HookStoreUnreadable()]
setUp() (gas: 0)`. So MB1, MB4 and MB5 read as *"setUp did not fail — the
constructor accepted the mutant"* while the constructor was refusing exactly as
designed. **A harness reporting a weak test when the harness is the weak thing is
the failure mode this repo has a whole file about**, and it took a manual
reproduction of MB1 to see it.

**8.4 `vm.cool(store)` IS A NO-OP FOR THIS AND I NEARLY REPORTED ITS OUTPUT.**
With forge 1.7.1, the reading after `vm.cool` was 19,397 — **identical to the warm
one, to the gas unit.** The cheatcode did not put the account back in the cold
set for an `EXTCODECOPY`. It was caught by an assertion written to catch it
(`assertGe(cold - warm, 2_400, "CONTROL: the cold premium vanished")`), and the
measurement was rebuilt around differencing against a pre-warmed Portal instead.
The cheatcode is not used anywhere on this branch.

**8.5 My harness's closing git check demanded a CLEAN TREE and reported
`3/7`.** It printed `*** FINAL: git reports tracked files modified` on the file
this branch exists to modify. The sha-level `verifyPristine` was green throughout
and the restore had worked perfectly. Requiring cleanliness at the end means the
harness cannot be run while the change it proves is being written, which is the
only time anyone runs it; it now records `git status` **before** the run and
requires the difference to be empty.

**8.6 A background fork run overlapped a source swap and I threw it away.** While
the full fork suite was running I restored the pre-change Portal to take a
`before` gas reading. Foundry recompiled mid-run. The result was discarded and the
suite re-run on a settled tree — the numbers in §7.2 are from the clean run.

**8.7 The "611 unit tests" I wrote down mid-run was a stale count**, taken before
`test_H` and `test_I` existed. Both trees agree at **614** now, and the fresh
clone and this machine agree suite-for-suite (`diff` over the per-suite counts:
no output).

---

## 9. WHAT I REFUSED TO CONCLUDE

* **That this should ship.** It changes the Portal's deployed bytecode, hence its
  address, hence — since a hook address is CREATE2 *from the Portal* — every hook
  address for every set of launch inputs. **A redeploy kills every salt mined
  against the live Portal.** That is the same harm as the stale miner fixture
  already red on this branch, and it is a decision, not a measurement.
* **That the crank should come back.** §3's numbers retire the *size* objection in
  `DEPLOYED.md` and nothing else. Its second, independent objection — *"a crossing
  that begins and ends inside one block would be missed by every observer"* — is
  untouched by anything here. A note saying exactly that was added under that
  table rather than editing the table, which records chain state.
* **That the nine baseline fork reds are only a stale fixture.** I read the
  messages and left the fixture alone, as instructed. I did not regenerate it and
  did not run the JavaScript miner, so "regenerating it turns them green" remains
  a hypothesis on this branch too.
* **Anything about the pointer, the admin or the upgrade path.** No storage slot,
  no setter, no owner, no `initialize` was added, and I did not measure what any
  of them would cost. The spike's §3 findings about ERC-1967 are not re-derived
  here and none of them is relied on.
* **That the +6,903 init-code cost on every Portal subclass is free.** It is
  inside EIP-3860 with 22,525 bytes to spare, and it is still ~1.25 M gas per
  harness deploy for a store four test contracts will never read.
* **That `make verify` passing is a property of this branch.** It is red at
  `origin/arc-chain` in three of four stages (§7.1) and it is red here in the same
  three, for the same three reasons, with the same output.
* **Any claim about a real Arc deployment.** Nothing was broadcast. The store's
  deploy cost, the launch delta and the sizes are all fork- and unit-measured, at
  the repo's pin, on this machine.

---

## 10. HOW TO RE-RUN EVERY NUMBER HERE

```
cd contracts-ark
make setup                                          # if lib/ is absent
forge build --sizes                                 # §3
make test                                           # 614 / 0
node tools/blob-extraction/prove-blob-mutants.mjs   # 7 / 7, seconds
make test-fork                                      # 896 / 9, and -j 4 on a cold cache
forge test --match-test test_MEASURE_2 -vv          # §5.1
forge test --match-test "test_H|test_I" -vv         # §5.2, §5.3
```

The frozen-line fingerprint (§6) is not committed — it is a throwaway script over
`out/*.json` comparing `creationSha`, `deployedSha` and `metadataSha` per contract.
It is reproduced by building `origin/arc-chain` and this branch into two
`FOUNDRY_OUT` directories and diffing the three hashes; the positive control is one
appended comment in `src/ArgusV4TaxHook.sol`.
