# Two live tooling defects, fixed — and the clone that was lying about one of them

**Date** 2026-09-08 · **Chain** Arc mainnet 5042 · **Branch** `fix/live-tooling-defects` off `origin/arc-chain`
**Started from** `measure/arc-pad-census` @ `46d412a` · **Endpoint** `https://rpc.arc-scan.org`
**Heads used** 19,848,893 → 19,853,567 (the population moved during the run; see §0.3)

Read-only against the chain. **No broadcast, no deploy, no key, no contract change.** Every `src/`
mutation in §1.4 was transient and restored, checked with `shasum -c`, not assumed.

---

## 0. THE THREE THINGS TO READ FIRST

### 0.1 🔴 THE FIRST DEFECT WAS REAL, BUT MY FIRST MEASUREMENT OF IT WAS TAKEN ON A BROKEN CLONE, AND I NEARLY FILED THE WRONG DIAGNOSIS

The brief said *"the pin test is green because the hash moved and the fixture did not."* My first run
said the pin test was **RED**, and I spent an hour building a theory on top of that — that
`type(ArgusV4TaxHook).creationCode` differs between compilation units, that the pin could never agree
with the miner, that the guard was structurally incapable of working.

**All of it was wrong. The brief was right.**

This clone had **OpenZeppelin v5.1.0** in `lib/`. `Makefile:setup` pins **v5.6.1**. `IERC20.sol` and
`ReentrancyGuard.sol` are inside `ArgusV4TaxHook`'s metadata `sources` map, so the OZ version is
inside the CBOR trailer, inside the creation code, and therefore inside every hook address.
Installing v5.6.1 reproduces the pinned hash **exactly**:

```
built : 0x9c0e9a3e70a4c8f14574a74ddb3ed84704f8931d69ba16ffcc6c8916f0c5eef8
pinned: 0x9c0e9a3e70a4c8f14574a74ddb3ed84704f8931d69ba16ffcc6c8916f0c5eef8
MATCH : true      length 6109, pinned length 6109
```

**This also closes an open refusal from the census** (`ARC_PAD_CENSUS_2026-09-08.md` §6): *"That
`DEPLOYED.md`'s `0x9c0e9a3e…` describes this tree — that is strong, and it is not proof. I do not
have the original dependency set."* The dependency set is OZ v5.6.1, the version the Makefile
already names. **`DEPLOYED.md`'s hash is correct and needs no change.**

And it corrects a baseline I had already written down: I recorded **12 failing unit tests at HEAD**
as pre-existing. With the pinned OZ installed the suite is **607 passed / 0 failed**. All twelve were
the dependency, not the code.

> **The rule this earns.** `lib/` and `remappings.txt` are BOTH gitignored. The hook's creation code —
> and so every mined salt, and the address the Portal deploys the hook to — is a function of the
> resolved dependency set. **A clone is not provisioned until `make setup` has been run with the
> pinned versions, and a red pin test on a fresh clone is a claim about `lib/`, not about `src/`,
> until that is checked.** I proved the mechanism in a controlled experiment (§1.5) rather than
> leaving it as a story.

### 0.2 What was actually broken, and is now fixed

| | Defect | Was | Now |
|---|---|---|---|
| **1** | `test/fixtures/hook-salt-miner.json` stale — a creator mines a salt, pays for it, gets an address that can never launch | 7 fork tests red; **nothing in `make verify` red** | fixture regenerated; **8 no-RPC assertions** (4 here, 4 added in remediation after an audit defeated the first four — §1.7) that go red the moment it goes stale again |
| **2** | `launchWords` declared per LINE; the width is per PORTAL | 18 of 21 live launches refused, reaching the planner as problems — ⚠️ **not "0 plans": the audit measured 7 action rows at the baseline**, because the three decodable launches always planned | width probed per Portal from the chain; **all 7 pads decode, 21 launches at 19,853,567 / 22 at 19,872,265** — and the decode is now bounded, because that same change made v3 and v4hooked collide at ten words (§2.6) |

### 0.3 🔴 THE POPULATION MOVED WHILE I WAS MEASURING IT

The census recorded 17 launches on `0xa36c443a` and 20 in total. **At head 19,853,567 it is 18 and
21.** Both numbers were true when written. Every count in this document carries the head it was taken
at, and none of them is durable — this is a live launchpad.

```
head 19,853,567   pad                                         width  tokenCount
                  0x0F1C7Cb2  v3                                 10          1
                  0x31198FF0  v3                                 10          0
                  0xBed9880A  v3                                 10          1
                  0x056B278e  v4hooked                            8          0
                  0xfA6d6aB9  v4hooked                            9          0
                  0x7A17Ab01  v4hooked  (JOAN)                    9          1
                  0xa36c443a  v4hooked  (bond)                   10         18
                                                          TOTAL launches      21
```

**Population provenance:** 6 pads from the `tools/keeper/pads.json` seed, 1 (`0xa36c443a`) from the
deployer nonce walk at nonce 393. `tokenCount()` / `getTokens()` read per pad. Not a document.

🔴 **AND IT MOVED AGAIN, TWICE, WHICH IS WHY EVERY COUNT NOW CARRIES A BLOCK.** Three parties
measured within twenty minutes of each other; all three were right at their own height:

| | this report @ 19,853,567 | the audit @ 19,860,359 | remediation @ 19,872,265 |
|---|---|---|---|
| pads | 7 | 7 | 7 |
| launches | 21 | **22** | **22** |
| on `0xa36c443a` | 18 | **19** | **19** |
| deployer nonce | — | 403 | **404** |

**The split is checkable by anyone, because the endpoint serves archive state** — `eth_call`
`tokenCount()` on `0xa36c443a`: `19,700,000 → 5`, `19,800,000 → 13`, **`19,853,567 → 18`**,
**`19,860,359 → 19`**, `19,872,265 → 19`; below its deployment it answers `0x`, which is a short
return and **not** a zero. What made the numbers un-re-derivable was never the endpoint: it was
`tools/keeper/lib/rpc.mjs:243` hardcoding `"latest"`, now `--at-block`.

---

## 1. DEFECT ONE — THE SALT MINER

### 1.1 What I measured

Seven fork tests red at tip, exactly as briefed — `A, B, C, D, F, G, H`; `E` and `I` pass:

```
[FAIL: stale or missing fixture …: 0xde07a78f…e576 != 0x725b2ca4…43f9] test_A_theFixtureIsBoundToThisDeployment
[FAIL: the JavaScript miner and the Portal disagree on the address]     test_B_thePortalAgreesWithTheJavaScriptMinedSalt
[FAIL: the JavaScript miner disagrees with the Portal]                  test_C_theSolidityMinerAndTheJavaScriptMinerAgree…
[FAIL: HookDeployFailed()]                                              test_D_aLaunchWithTheJavaScriptSaltLandsAtThePredicted…
[FAIL: the control salt is not valid for the caller it was mined for]   test_F_aSaltMinedForAnotherCallerIsRefused
[FAIL: the control salt is not valid at the tax it was mined for]       test_G_aSaltMinedForAnotherTaxBpsIsRefused
[FAIL: the control salt is not valid for the token salt it was mined for] test_H_aSaltMinedForAnotherTokenSaltIsRefused
```

⚠️ **Path correction to the brief:** the file is `contracts-ark/test/fixtures/hook-salt-miner.json`,
not `tools/hook-salt-miner.json`. `tools/hook-salt-miner/` is the miner; the fixture is its output.

### 1.2 Why it happened, and why nothing anybody runs went red

`87138d9` ("The milestone latches in the hook…") added `bindBond`, the `afterSwap` latch and the
`extsload` tick reader. That moved the hook's creation code, and `git log` confirms the commit
updated **the pin** and **`DEPLOYED.md`** — and did **not** touch the fixture, whose last commit is
`6cb6176`, one revision earlier.

`test/HookCreationCodePin.t.sol`'s own header names this exact failure:

> *"Three things move together and all three belong in one commit: 1. this constant, 2. the
> provenance block in `DEPLOYED.md`, 3. `test/fixtures/hook-salt-miner.json` … Updating 1 without 3
> leaves the fixture stale and moves the failure back into the fork suite where it started."*

That is precisely what happened. **The guard existed, in writing, and was unreachable**: the only
thing that checks the fixture is a fork suite, and `HOOK_SALT_MINING.md:219` records *"`make verify`
does not run fork tests, so this suite runs under `make test-fork`"* — restated at `:581`. So a
developer who edits the hook and runs the gate gets green, and a creator downstream pays for dead
salts.

### 1.3 The fix, and the class fix

**The fixture** was regenerated with `node tools/hook-salt-miner/prove-hook-salt-miner.mjs`
(needs `ARC_RPC_URL`, broadcasts nothing). Its own six-stage prover — including **three deliberate
breaks that must each turn the cross-check red at the named assertion** — printed `PROVER PASSED`.
The 7 fork tests are now green (9/9 plus the handshake).

**The class fix** is `test/HookFixtureBinding.t.sol` — **no RPC, no fork, inside `make test`**:

| | asserts |
|---|---|
| **A** | `fixture.binding.hookCreationCodeHash` == `keccak256(type(ArgusV4TaxHook).creationCode)` and the byte length matches |
| **B** | `keccak256(creationCode ++ fixture.binding.hookConstructorArgs)` == `fixture.binding.initCodeHash` |
| **C** | the recorded constructor tail is exactly nine 32-byte static words |
| **D** | `fixture.binding.splitter` is the splitter **inside** that tail (word 2) |
| **E** | *(added in remediation)* this tree's Portal, rebuilt from `binding.portalArgs`, reproduces `binding.splitter` and `binding.initCodeHash` |
| **F** | *(added in remediation)* `predictHook(creator, tokenSalt, mined.hookSalt, tax, tax)` **is** `mined.hook`, and it carries `0x2044` |
| **G** | *(added in remediation)* each of the four negatives derives to its recorded address and is valid for the inputs it was mined for |
| **H** | *(added in remediation)* each of the four is **invalid** under the happy-path inputs |

Three new fixture fields carry A–D (`hookCreationCodeHash`, `hookCreationCodeLen`,
`hookConstructorArgs`), printed by the handshake pass.

🔴 **A–D WERE NOT ENOUGH, AND THE CLAIM BELOW WAS FALSE FOR THEM.** An independent audit
(`potatopad-tools/outputs/AUDIT_LIVE_TOOLING_FIXES.md`, F-1) measured that only **A** compares the
fixture to the tree at all, and only to the hook: B, C and D are the fixture checking itself, and
**nothing bound `mined.hookSalt`, `mined.hook` or the four negatives — the salts a creator pays
for.** Two attacks landed with `make test` at 607/607 and this suite 4/4 green. Both are reproduced,
and both now go red, by `tools/remediate-live-tooling/attack-fixture-binding.mjs`; the remediation is
E–H, which re-derive every address through the tree's own `predictSplitter` / `hookInitCodeHash` /
`hookCreate2Salt` with no RPC. See `outputs/REMEDIATE_LIVE_TOOLING_FIXES.md` §1.

🔴 **The handshake proves its own reconstruction before printing it.** The tail is assembled in the
test, so it is a *second* implementation of `_hookInitCode`'s argument list and could drift from it.
It is therefore asserted equal to the Portal's own `hookInitCodeHash(splitter, TAX, TAX)` **before**
being written. If an argument is added, reordered or retyped, the generator goes red rather than
shipping a tail that hashes to nothing.

**Why this is not "a test that reads the same constant both sides."** The left side is the compiler's
output for this tree right now; the right side is a JSON file written out-of-process from a Portal on
an Arc fork. Editing the hook moves the left and cannot move the right. And `B` ties the
*load-bearing* field: a fixture could carry a correct `hookCreationCodeHash` beside an `initCodeHash`
from an older run, and `B` still fires, because the two are tied by keccak.

⚠️ **CORRECTED.** This paragraph originally continued: *"The only way to make it green after a hook
change is to re-run the generator — which is the action that was skipped."* **That was false of A–D
and was measured false twice.** Editing the hook moves the left side *of A and B* — it does not move
the CREATE2 derivation those two say nothing about, and every field A–D check is derivable from the
compiled artifact on the same machine in two shell commands. It is true of A–H, and only because
E–H stand a Portal up and re-derive the addresses. See §1.7.

### 1.4 🔴 THE CONTROLS — INCLUDING REPRODUCING THE ORIGINAL DEFECT END TO END

Three plants, each with a green control either side, tree restored and **checked**:

| plant | result |
|---|---|
| control 0 — committed fixture | 4 passed |
| **1** — the exact stale `initCodeHash` this run found (`0xde07a78f…`) | **`test_B` RED**, others green |
| **2** — a stale `hookCreationCodeHash` (`0xb2af4463…`, the pre-anti-snipe hook) | **`test_A` RED**, others green |
| control 1 — restored | 4 passed, fixture byte-identical |

**And the one that matters — `87138d9` reproduced exactly.** A comment-only edit to
`src/ArgusV4TaxHook.sol`, then the pin updated to match, and the fixture left alone:

```
hook creation code moved to 0x79254d33…2d9f at 6109 bytes (was 0x9c0e9a3e… at 6109)
                                    ^^^^ IDENTICAL byte count — the CBOR trailer moved, nothing else

--- what `make verify` (no RPC) would have said BEFORE this run's work ---
Suite result: ok. 1 passed; 0 failed          ← the pin test is GREEN. Nothing catches it.
--- what it says NOW ---
Suite result: FAILED. 2 passed; 2 failed      ← test_A and test_B, both naming the fixture
                                                 and both carrying the regeneration command
```

Restoration verified, not assumed:

```
src/ArgusV4TaxHook.sol: OK
test/HookCreationCodePin.t.sol: OK
test/fixtures/hook-salt-miner.json: OK
```

This also confirms `DEPLOYED.md`'s own claim that a comment-only edit moves the hash at an identical
length — measured here, not recited.

### 1.5 🔴 THE CONTROLLED EXPERIMENT BEHIND §0.1 — AND THE THREE HYPOTHESES IT KILLED

The creation-code hash moved with **no `src/` change** (`git diff 87138d9..46d412a -- src/` is
empty). Four builds, one variable at a time:

| # | condition | hash |
|---|---|---|
| A | full remappings (OZ 5.1.0 + forge-std) | `0x4d2be0e0…` |
| B | `remappings.txt` edited to drop forge-std | `0x4d2be0e0…` — **unchanged; hypothesis refuted** |
| C | `lib/forge-std` removed, `remappings.txt` intact | `0x4d2be0e0…` — **unchanged; hypothesis refuted** |
| D | **both** removed | `0x0ae9a942…` — the stale on-disk artifact's hash |
| E | **OZ v5.6.1 installed** | **`0x9c0e9a3e…` — THE PIN** |

Diff between two of these: **32 differing bytes, offsets 6066–6097, every one inside the CBOR IPFS
digest; zero differing bytes outside it.** The executable code is identical — but CREATE2 hashes the
whole init code, so a metadata-only change moves every hook address.

**Three of my own hypotheses died here** (§4).

### 1.6 The pin and the fixture can no longer disagree in silence

- Update `PINNED` without regenerating → `HookFixtureBinding.test_A` red.
- Regenerate without updating `PINNED` → `HookCreationCodePin` red.

Either way, red in `make test`, with no RPC. That is the property the brief asked for.

### 1.7 🔴 AND IT WAS NOT THE PROPERTY THE BRIEF ASKED FOR — TWO ATTACKS, MEASURED, THEN CLOSED

Found by the independent audit (F-1), reproduced and closed in remediation. Both are re-runnable:
`node tools/remediate-live-tooling/attack-fixture-binding.mjs --attack a1|a2|none`.

| attack | what it edits | with A–D only | with A–H |
|---|---|---|---|
| **A1** | ONE line of `src/`: a domain separator in `_hookCreate2Salt` | **`make test` EXIT 0, 607/607, this suite 4/4 green.** Every mined address moves; the fork suite goes 6 red | **`make test` EXIT 1** — `test_F` and `test_G`, naming the re-mine |
| **A2** | a comment in `src/ArgusV4TaxHook.sol` + three hand-patched binding fields + the pin | **EXIT 0, 607/607, 4/4 green** with every salt dead | **EXIT 1** — `test_F` and `test_G` |
| control | nothing | 607/607 | **611/611** |

Under A1 the fixture promises `0x0de6…6044` (low bits `0x2044`) and the Portal would deploy to
`0x669d…12b4`, whose low bits are not the mined permission set — so the launch reverts
`HookDeployFailed()`. That address is derived twice in the run, once offline by the harness and once
by the Solidity test through the Portal, and the two agree.

**The `_README` sentence is now true and says exactly what it covers.** It used to claim "any edit
that is not a regeneration goes red"; it now names the fields that are re-derived (portal,
portalArgs, the binding block, `mined.hookSalt`, `mined.hook`, every negative) and says plainly that
the prose fields are not checked, because nothing derives an address from them.

---

## 2. DEFECT TWO — THE KEEPER'S STRUCT WIDTH

### 2.1 What I measured

`launches(address(0))` returns the zero-struct at the getter's true ABI width, so it works on a pad
with **no launches at all** — which is the only reason the two empty hooked pads are visible.
Measured on all seven pads (table in §0.3): **v3 → 10, 10, 10; hooked → 8, 9, 9, 10.**

🔴 **Width alone is NOT a line discriminator — the v3 pads also return 10.** A ten-word v3 struct and
a ten-word hooked struct share nothing but their length. The shape is therefore looked up *inside*
the kind `padKind` already established from getters, never from the width on its own.

`lines.mjs` declared `launchWords: 9` for the whole hooked line, so `readLaunch` refused every launch
on `0xa36c443a` — 18 of the chain's 21 — with `launches() returned 10 words; a v4hooked pad must
return 9`. The guard was **right to refuse**; what was wrong is that it had one number to compare
against. The repository's own ABI-pinning test already said so and was failing (71/72).

### 2.2 The fix

`launchWords` and the eleven struct offsets moved out of the line row into **`SHAPES`, keyed by
width**, per kind. New in `discover.mjs`:

- `padLaunchWidth(rpc, pad)` — one `eth_call`, per pad, per run (**seven calls across this entire
  chain**). Runs even at `tokenCount() == 0`, which is the half that would have caught this early.
- `padShape(rpc, pad, kind)` — resolves the layout or **refuses**, naming the width it saw and every
  width it can decode.
- `readLaunch(..., padWidth)` — **two** guards now: (1) a width with no layout is refused; (2) a
  token whose width disagrees with the pad's own probe is refused, because one getter cannot have two
  ABI widths.
- `tickBond` is decoded as a **signed** `int24`. JOAN's own `tickStart` is negative on chain; a tick
  read unsigned is 1.157e77 and would read as "the milestone is unreachable".

### 2.3 🔴 EVERY LAYOUT'S PROVENANCE, AND THE ONE THAT HAS NONE

The three hooked shapes are three revisions of one struct, recovered from this repository's history —
**but git is the weaker source and is not the one relied on where a stronger one exists.** Both
layouts with live launches were decoded against a **real launch on chain** first:

| width | git | validated against the chain |
|---|---|---|
| 8 | `e5ab247~1` (one `taxBps`) | 🔴 **NEVER. `0x056B278e` has `tokenCount() == 0`** — no live instance exists anywhere. `witnessed: false`. |
| 9 | `e5ab247` (buy/sell split) | JOAN on `0x7A17Ab01` — buy 100 / sell 300, position 180, hook low bits `0x2044`. The buy/sell pair independently matches what `pads.json` recorded on a different day. |
| 10 | `87138d9` (HEAD, `+ int24 tickBond`) | `0xa36c443a` token `0xA4824D19` — words 3/4/5 hold **45, 5,175 and 45 bytes of code** (two EIP-1167 clones and the hook); words 6/7 are 300/300, inside `MAX_TAX_BPS`; word 8 is 181; word 9 is 376,400 against a `tickStart` of 405,400 — **both exact multiples of the 200 tick spacing, 29,000 apart**, which is the bond milestone the census measured independently. |

The eight-word shape is marked `witnessed: false` and **every row it decodes says so**, so a consumer
can tell a layout somebody checked from a layout somebody read. `ArgusV4Portal`'s five-word shape is
also `witnessed: false` — that line has never been deployed. **n = 0 is disclosed, not hidden behind a
table that looks equally confident on every row.**

### 2.4 The controls

**Import-time guards, each proven to fire** (mutation applied, verified present, then reverted):

| probe | result |
|---|---|
| control — unmutated | green |
| drop `tickBondWord` from a shape | **RED** — "missing … undefined is not null" |
| add a field only one shape has | **RED** — "not in SHAPE_FIELDS" |
| point an offset past the end of its struct | **RED** — "past the end of a 8-word struct" |
| pin the compiled ABI at a width with no shape | **RED** — "cannot decode its own Portal" |

⚠️ The fourth probe first reported GREEN. **My `perl` regex never matched, so the mutation was never
applied** — the instrument failed, not the guard. Re-run with the edit verified present (`grep -c`
before probing), it fires. §4.

**Refusal of an unseen width, proven** — a fake pad answering **11** words:

```
sh.ok    = false
sh.words = 11
sh.why   → "…returns 11 words and this keeper has no v4hooked layout for that width -
            it knows 8, 9, 10. Refusing to decode rather than indexing a struct it cannot
            describe: at another width's offsets every field still reads as a number, and a
            wrong positionId is a real position belonging to another launch."
readPadLaunches → ok:false, launches.length == 0     (not one launch decoded at a guessed layout)
CONTROL: the identical harness at 9 words is ACCEPTED — so the red is about the width, not the fake.
```

**Mutation coverage.** `prove-guards.mjs` gains **M45/M46/M47** and **M5/M28 were re-anchored**:

- **M45** — take the width from the line instead of the pad → the decode test goes red.
- **M46** — fall back to the pinned shape on an unknown width (the failure mode of a *bad* repair:
  the old code refused too much, and an over-correction refuses nothing) → the refusal test goes red.
- **M47** — drop the per-token/pad width check → that test goes red.

`47/47 guards proven | tree restored: yes | suite after: green`.

🔴 **M45 passed under mutation twice before it worked, for two different reasons, and both were my
test's fault** (§4).

### 2.5 The live result — a full keeper run, not a unit test

🔴 **THIS BLOCK WAS NOT A TRANSCRIPT AND IS NOW ONE (audit F-3).** As originally filed it was
introduced as *"`node tools/keeper/keeper.mjs` (dry run…)"* and fenced, and **two of its five lines
are printed nowhere in `tools/keeper/`** — `struct-width refusals: 0` and `planned crank rows: 51`
were summaries of the run written in the tool's voice. The substance of both was true; the defect is
that a reader cannot tell which lines the tool emitted, in a report whose own §4 is about instruments
that print things they did not measure. **And `planned crank rows: 51 … was: 0` is false in its
second half:** the audit ran `origin/arc-chain`'s keeper libraries against the live chain and
measured **7 action rows** before the fix, because the three decodable launches always planned.

Below is a real transcript, **verbatim**, from a **block-pinned** run — the flag this remediation
added, `--at-block`, which is what makes a keeper number re-derivable at all (§6.5):

```
Arc keeper - chain 5042 - block 19872265 (2026-09-08T23:02:21.000Z)
  READ AT 19872265, PINNED - every eth_call in this run is at that block (chain head 19876115, 3850 behind)
  endpoint https://rpc.arc-scan.org   gas 21.50 gwei   block limit 30000000
  DRY RUN - nothing will be sent

  seed: 1 deployer(s), 6 cached pad(s)
  found: 7 pad(s)
    0x0F1C7Cb26D6cD36BD4189E41947658b39437587A  v3  argus feeBps=100  [seed]
    0x31198FF00ADE358Ce533e8eA728e25E4810d5756  v3  ark feeBps=100  [seed]
    0xBed9880A0ba12722ba4b8791c0B6F8c74338246C  v3  argus feeBps=100  [seed]
    0x056B278ebB887561249bb05315CEbbb1736CEadF  v4hooked  argus feeBps=1000  [seed]
    0xfA6d6aB94D60e460e977eFD805d4b7912af607e2  v4hooked  argus feeBps=1000  [seed]
    0x7A17Ab0106C46C0be30623F3EB7F299CC0058338  v4hooked  argus feeBps=1000  [seed]
    0xa36c443a797771df82533b8b4a86f0affd970862  v4hooked  argus feeBps=1000  [deployer 0x7d613c…6beE4 nonce 393]

  launches: 22

  PROBLEMS (1) - this run is INCOMPLETE, exit code 1:
    - pad 0xa36c443a797771df82533b8b4a86f0affd970862 (v4hooked, argus) is LIVE and is NOT in the
      seed list - found by deployer 0x7d613c…6beE4 nonce 393. Add it to tools/keeper/pads.json …
  rpc: 1144 calls, 0 rate-limited, 0 transport failures
```

**The two counts the tool does not print, and how they were obtained** — by counting the rows in that
same log, which is a statement about the transcript rather than about the keeper's voice:

```
$ grep -E '^\s+(hold|CRANK)\s' keeper-final.log | awk '{print $1}' | sort | uniq -c
   7 CRANK
  57 hold          => 64 action rows at block 19,872,265
struct-width refusals: 0     (no row in the log carries a width refusal)
```

⚠️ **`51` is not what this run measures, and the difference is not a defect.** 51 was taken at
19,853,567 with 21 launches; this is 19,872,265 with 22. Both are re-derivable now and neither was
before. ⚠️ **`rpc: 601` did not reproduce either** — the audit measured 1,139 and this run 1,144, on
two independent clones. The cause was not established by either; a warm `state.json` in the original
run is a hypothesis nobody has tested.

🔴 **The one remaining problem is a seeding note, not a decode failure.** Every launch now reaches
the planner with real economics rather than a refusal — e.g. for `RADIUS`, one of the seven that has
never been cranked:

```
hold  collect  RADIUS 0xcab31c5530017fc51ef5d3058a562daab1258f83
      harvest 0.219999 USDC + 85300190931033853963268 token units, which collect() BURNS
      gas 278822 = 0.005576 USDC
      harvest is only 39x its gas cost (want 100x, or 2x after 21600s idle)
```

⚠️ **All 51 rows were `hold`, and that is a verdict, not a refusal.** The keeper is saying these
harvests are not yet worth their gas — 34–41× against a 100× threshold. Before this change it could
not have said even that about 18 of the 21.

⚠️ **That is a statement about 19,853,567 and it does not hold at every height.** The pinned run at
19,872,265 plans **7 `CRANK` rows** beside 57 `hold` — the largest of them a `splitter-distribute`
carrying parked principal from a liquidity add that failed earlier, which `distribute()` is the only
thing that ever moves. A row's verdict is a function of the harvest, the gas price and the idle
clock, so "all rows are hold" is never a durable sentence about this keeper.

---

### 2.6 🔴 THE FIX RETIRED A BACKSTOP AND THE HEADER WENT ON PROMISING IT (audit F-2, closed in remediation)

§2.1 says, correctly, that **width alone is not a line discriminator — the v3 pads also return 10**.
What it did not say is that this was **new**: until `SHAPES.v4hooked[10]` existed, v3 was the only
ten-word line, and `discover.mjs`'s `padKind` header promised in prose that *"{readLaunch} therefore
re-checks the returned WORD COUNT against the kind and refuses a mismatch … so a wrong verdict here
fails loudly one call later."* That sentence became false in this branch and stayed in the file.

Measured on **live returndata**, the same v3 launch through both versions of `readLaunch`:

```
BEFORE (this branch)  kind=v4hooked  ok=true  witnessed=true
                      hook 0x…0001  (v3's `bonded` bool, as an address)
                      buyTaxBps 7.663094487259474e+47   positionId 4.72e47
AFTER  (remediation)  ok=false  "the hook at word 4 … low permission bits are 0x0001 and not 0x2044"
CONTROL               the same words as `v3`, and a real hooked launch as `v4hooked`: both still decode
```

`launch.splitter` is a send target in `--send` mode, so a wrong-offset decode is a transaction
destination and not only a bad row. **Closed** by bounding the decode on quantities the contracts
constrain — the hook's permission bits, the pad's own `MAX_TAX_BPS()`, bools that must be 0 or 1, a
locker that must exist — with four new mutants (M48–M51). Detail:
`outputs/REMEDIATE_LIVE_TOOLING_FIXES.md` §2. ⚠️ **Not reachable in production today:** all seven
live pads classify correctly at 19,872,265, so this is defence in depth restored, plus a comment that
was false and is now the measurement.

---

## 3. THE TWO CENSUS FOLLOW-UPS

Measured by `tools/arc-pad-census/crank-history.mjs` (new, read-only), head 19,853,567, scanning
**1,035,715 blocks in 104 windows of 10,000** — the `eth_getLogs` cap. ⚠️ Re-measured **pinned** at
19,872,265 in remediation (`--at-block`, added because this tool also read `"latest"` on every call
while naming the head it started at): 106 windows, `FeesCollected` 280 over 22 lockers, `Distributed`
122 over 20 splitters.

### 3.1 The six that have never had either crank run — named

🔴 **THIS COUNT IS SIX AT 19,853,567 AND AT 19,872,265, AND IT WAS SEVEN IN BETWEEN.** The independent
audit measured **seven** at 19,860,359 — these six plus `ARCHITECTS`, the 22nd launch, which had not
been cranked yet. Re-measured with the same tool **pinned at 19,872,265** (the flag this remediation
added): `ARCHITECTS 0x67b7fb9c…  collect 1  distribute 1`, so it has left the set, and the count is
six again with the same six names. **Nobody was wrong; the set is not durable.**

```
# chain 5042, chain head 19877359, READING AT 19872265 (PINNED)
# POPULATION: 7 pads, 22 launches. Provenance: tokenCount()/getTokens() on each pad, at block 19872265.
# by kind/width: {"v3/10":2,"v4hooked/9":1,"v4hooked/10":19}
   FeesCollected: 280 logs over 22 lockers | Distributed: 122 logs over 20 splitters
   NEVER CRANKED (6): ROUNDED, CFA, 5042, JERRY, ELIZABAO, RADIUS
   CONTROL: 16 of 22 launches DO show a crank in the same scan
```

The original run, at head 19,853,567, follows verbatim:

```
FeesCollected: 265 logs over 21 lockers | Distributed: 106 logs over 19 splitters

ROUNDED    0x1b86283eeeb38a3d79e24278b761351eb293dfa7   collect 0  distribute 0
CFA        0xbcc9ab98a333c4a6f0a269f9e0814301fc57bf70   collect 0  distribute 0
5042       0x2a2db992254ee6a198560439c545518f33a0a718   collect 0  distribute 0
JERRY      0x34f80abb8422c4d86a854dda16194d34338bc000   collect 0  distribute 0
ELIZABAO   0xf873a377bb288b3de344b5bbf5e9a2e365f9fb06   collect 0  distribute 0
RADIUS     0xb259423e644e9e976d20d1075dcc0e84dcf0fe36   collect 0  distribute 0

CONTROL: 15 of 21 launches DO show a crank in the same scan, same range, same instrument,
         so the six zeros are a measurement and not an empty instrument.
```

**The census's count of six reproduces exactly**, now with the names. ⚠️ **Two tokens share the
symbol `5042`** — `0x65bff4f9…` has been cranked 12 times, `0x2a2db992…` never. Symbols do not
identify a launch on this chain; addresses do.

⚠️ **A second finding the "six" hides: the two stages are cranked independently and unevenly.**
`BARC` has **0 collects and 16 distributes**; `SQUIRREL`, `CASH` and `ROOM` have collects and **0
distributes**. On the hooked line `collect()` only forwards to the splitter — nothing is split,
burned or paid until `distribute()` runs — so a launch with collects and no distributes has money
sitting **one hop short of everybody it is owed to**. That is a larger set than the six and it is not
what "never cranked" counts.

**Would the keeper now find them?** Yes, and this is measured rather than argued. All six are on
`0xa36c443a`, the 10-word pad. In the live run above all eighteen of its launches decode, and the six
appear by name with priced `collect` / `syncDeposit` / `splitter-distribute` rows — `RADIUS`'s is
quoted in §2.5. Before this change every one of them reached the planner as a struct refusal, so the
keeper could not have cranked them **or told you they needed it**. ⚠️ They currently come back `hold`
on economics, not `act`: the keeper finds them, prices them, and says the harvest does not yet clear
its gas threshold.

### 3.2 `rewardTracker() == address(0)` — correct, not silently wrong

Both contracts that hold the field were read; neither substituted for the other:

```
both ZERO: 8    token ZERO but splitter set: 0    token/splitter DISAGREE: 0        @ head 19,853,567
both ZERO: 9    token ZERO but splitter set: 0    token/splitter DISAGREE: 0        @ PINNED 19,872,265
```

**8 of 19 hooked launches** at 19,853,567 (the census's 8 of 17; the two newer launches both have
trackers) and **9 of 20** at 19,872,265, the audit's figure, reproduced here at a height anyone can
re-read: the 20th hooked launch, `ARCHITECTS`, is `mode = NONE` with both fields zero. In **every**
one, the SPLITTER's `rewardTracker()` is **also** zero. **Zero disagreements at either height.**

The keeper's behaviour is therefore **correct**:

- a `rewardTracker()` that **could not be read** → `ok:false`, *"this is not 'no tracker'"* — refuses.
- a zero that **was** read → `ok:true, act:false, "this launch has no reward tracker"` — and that is a
  true statement, because the splitter that would fund a tracker has none either, so there is nothing
  to distribute and nothing stranded.
- `readSplitterTracker` independently checks the other half and would report a disagreement. There
  are none to report.

⚠️ **Perfect correlation with `rewardMode()`:** all 8 zero-tracker launches are `mode = 0` (`NONE`);
all 11 with a tracker are `mode = 1` (`QUOTE`). 19/19 at 19,853,567, and **20/20 at the pinned
19,872,265** — the correlation survived a launch being added to it. **I am NOT concluding this is the cause.** I
measured a correlation; I did not open the path that sets the field. Per the brief, that question
stays open and was not this run's job.

---

## 4. 🔴 EVERY PLACE MY OWN INSTRUMENTS WERE WRONG FIRST

Nine, and the first four are one chain of reasoning that had to be demolished.

1. **I read a stale `out/` artifact and built a theory on it.** The tree shipped with a populated
   `out/`; my first `forge build` reused it. I concluded the pin test was red and that
   `creationCode` differs between compilation units. `forge clean && forge build --force` refuted it.
2. **"`remappings.txt` content is the variable."** Refuted — forge re-derives from `lib/` and ignored
   my edit (experiment B).
3. **"`lib/forge-std` being absent is the variable."** Refuted — `remappings.txt` covered for it
   (experiment C). Only **both** together reproduced (D), and that was still not the pin.
4. **The whole "two compilation frames can never agree" theory was wrong.** The real variable was the
   **OZ version**, which I found only by noticing `package.json` said 5.1.0 against a Makefile pin of
   5.6.1. **A plausible mechanism that reproduces *a* difference is not the same as the *right*
   difference.**
5. **`MATCH: false` printed while the two hashes were identical** — I compared a `Uint8Array` against
   a string. The verdict line was wrong; the bytes underneath it were the pin. I nearly filed
   "the pin is unreproducible" off a `===` against the wrong type.
6. **A guard probe reported GREEN because the mutation never applied** — my `perl` pattern did not
   match. Fixed by asserting the edit is present (`grep -c`) before believing a green. §2.4.
7. **M45 survived mutation twice.** First because my test called `readLaunch` directly and **bypassed
   `readPadLaunches`, the function the defect lives in** — it tested the decoder and left the thing
   that was actually wrong unexercised. Then because the test pad's width (10) **equals
   `abiPinnedWidth` (10)**, so the mutant produced the identical answer. Only adding JOAN's real
   **nine**-word pad made the mutant die. **A test whose fixture coincides with the bug's default
   cannot see the bug.**
8. **My own `crank-history.mjs` probed `rewardTracker()` on v3 tokens that do not declare it**, and
   printed `UNREADABLE` — which reads as "the read failed" when the truth is "no such function; the
   field is elsewhere". That is the tracker-probe defect `prove-rpc-fakes.mjs` exists to prevent,
   committed by an ad-hoc script standing outside it. Corrected to read word 7 of the pad struct;
   both v3 launches genuinely hold `address(0)` there.
9. **I reported `CENSUS EXIT=0` for a step that had failed** — I read `$?` of a pipeline whose last
   command was `tail`. The `make` failure was in the text above it.

**And one baseline claim I had to retract:** I recorded "12 pre-existing failing unit tests at HEAD".
All twelve were the OZ mismatch. The correct baseline is **607 passed / 0 failed**.

---

## 5. WHAT I REFUSED TO CONCLUDE

- **Why the 8 launches have `rewardTracker() == address(0)`.** Correlation with `rewardMode() == NONE`
  is 19/19 at 19,853,567 and 20/20 at 19,872,265. I did not open the path that sets it. Still open,
  and not this run's job.
- **That the 8-word hooked layout is correct.** It has no live instance and cannot be checked against
  one. It rests on git, is marked `witnessed: false`, and says so on every row.
- **That `0xa36c443a`'s deployed hook is this tree's.** Not re-examined this run; the census's finding
  that the chain runs the bond hook one revision earlier stands as it was written.
- **That two tokens both called `5042` are related.** They are two addresses. I did not investigate.
- **`aggregate.json`'s `controlEmitters`.** 🔴 **FLAGGED AND DELIBERATELY UNTOUCHED**, as instructed —
  `0xcad7ee36` sits in it mislabelled. It belongs in the census's own follow-up.
  ⚠️ **And the NUMBER in that sentence does not match the file.** This report wrote 288; the audit
  read `tools/measure/aggregate.json` and found `"0xcad7ee36ac193bf2eddb7b3e2736c5bdb8269c8b": 195`.
  Neither run investigated further and neither changed the file — recorded here so the follow-up
  starts from the file rather than from this sentence.

---

## 6. 🔴 PRE-EXISTING PROBLEMS I FOUND AND DID NOT FIX

**`make verify` is RED at `46d412a`, in two of its four steps, before anything I did.** I verified I
touched no input to either.

1. **`make anchors` — 4 rotted anchors**, `MN3/MN4/MN6/MN7` → `src/ArgusV4HookedPortal.sol`, each
   "OCCURS ZERO TIMES: the mutation is never applied and this mutant is not being run at all". I
   modified neither `src/ArgusV4HookedPortal.sol` nor `tools/v4-portal/mutate.mjs`.
2. **`make census` — 8 libraries against a pin of 7.** `ArgusV4HookFlags` is the eighth; it landed in
   `7dbed1b`, an ancestor of the last commit to touch the `Makefile`. I modified no `src/` file, no
   `Makefile` and no census tool, and the census builds with `--skip 'test/**'`.

3. ⚠️ **`make anchors` DID NOT COVER THE KEEPER'S OWN MUTATION MANIFEST — A COST GAP, NOT A COVERAGE
   GAP, AND THIS ENTRY ORIGINALLY OVERSTATED IT.** It read four manifests; `tools/keeper/prove-guards
   .mjs`'s `MUTANTS` was not one of them. My change killed the `M5` anchor and duplicated `M28`'s, and
   `make anchors` printed nothing about either. ⚠️ `M28`'s old anchor (`positionIdWord: 8`) occurs
   **twice** — the nine- and ten-word shapes share it — and `String.replace` takes the first, so a
   bare offset is no longer a unique anchor there.

   🔴 **CORRECTED (audit F-5, verified against the source).** This entry said the rot was *"silently
   killed"*. It was not silent: `prove-guards.mjs:73-74` is `const n = s.split(from).length - 1; if
   (n !== 1) throw new Error("MUTANT NOT APPLIED: anchor matched ${n} times…")`, and `:610-613`
   catches it, prints **`ANCHOR LOST`** and increments `bad`. Both M5 (0 occurrences) and M28 (2)
   trip it, and `make keeper` is inside `make verify`. So the rot would have gone **red and named** —
   after 51 suite runs, and after `census`, instead of in milliseconds and first. That is the same
   distinction the `anchors` target's own comment draws for the deploy-script manifest.

   ✅ **CLOSED in remediation:** `tools/keeper/prove-guards.mjs` is now the fifth manifest
   `make anchors` reads (170 → **221** anchors), with a reader that resolves its `file: F.<key>`
   shape. The four pre-existing `MN3/MN4/MN6/MN7` rots against `src/ArgusV4HookedPortal.sol` are
   unchanged and still red — measured identical at `903fe54`, and not fixable from `tools/`.

4. **Documentation owed, outside the permitted scope** (`tools/`, `test/`, `outputs/`):
   `HOOK_SALT_MINING.md:219` and `:581` still say a stale fixture is only caught under
   `make test-fork`. That is now false — `test/HookFixtureBinding.t.sol` catches it with no RPC.
   **`DEPLOYED.md` needs no change: its hash is correct** (§0.1).

---

## 7. RPC

- `https://arc-mainnet-rpc.baracat.meme` → **HTTP 502 on every probe**, confirmed again this run.
  `rpc.arc-scan.org` is therefore a **single point of failure** for every fork test, the fixture
  generator, the keeper and both census tools. **It did not bite this run**, and that is measured,
  not assumed: the keeper's own counter reports **`601 calls, 0 rate-limited, 0 transport failures`**,
  and no measurement here reported `gas: 0`. Nothing in this document would have been possible if it
  had been down.
- All scans window at 10,000 blocks. A window that will not answer after its retries raises
  **COULD NOT MEASURE** for the whole run rather than reporting a smaller number.
- `fileURLToPath(import.meta.url)` throughout; never `import.meta.url` or `.pathname`. This tree's
  root contains a space.

---

## 8. GATE STATE

| | before | after | after remediation |
|---|---|---|---|
| `forge test --no-match-path 'test/fork/*'` | 603 / 0 *(591 pass / 12 fail on the misprovisioned clone)* | **607 / 0** | **611 / 0** |
| `test/fork/HookSaltMinerCrossCheck.t.sol` | **7 failed**, 3 passed | **10 passed, 0 failed** | 10 passed (fixture re-mined by its own generator, `PROVER PASSED`) |
| `node tools/keeper/keeper.test.mjs` | 71 pass / **1 fail** | **76 pass / 0 fail** | **78 / 0** |
| `node tools/keeper/prove-guards.mjs` | 44 mutants | **47/47 proven**, tree restored | **51/51 proven**, tree restored |
| `node tools/keeper/prove-rpc-fakes.mjs` | 40 doubles | **40 doubles + missing-artifact case** | unchanged |
| `node tools/hooked-line/prove-mutant-anchors.mjs` | 170 anchors, 4 rot | 170 anchors, 4 rot | **221 anchors** (the keeper's manifest added), the same 4 rot |
| `make keeper` | — | **green** | **green** |
| `make anchors` / `make census` | **red (pre-existing)** | **red (pre-existing, §6)** | unchanged, and measured identical at `903fe54` |

**Files changed:** 🔴 **CORRECTED (audit F-4).** "7 modified, 2 added" described *this run's own
work*, not what merging the branch lands. Measured: `git merge-base origin/arc-chain
fix/live-tooling-defects` = **`84467f5`**, and `84467f5..903fe54` is **5 commits and 26 files** —
this run's 9, plus `tools/measure-joan/` (7 files), `tools/arc-pad-census/` (6 more), a `.gitignore`
change and two more `outputs/` documents, carried by the two census commits (`614bc31`, `46d412a`)
this report says it *started from*. They exist on no other remote branch, so they merge with it.
Nothing in that extra set is covered by this report's controls or its gate table.
**Either rebase the two census commits onto `arc-chain` separately, or say in the PR body what they
carry.** Still true and re-measured: **no `src/` change** (`git diff --name-only 84467f5..903fe54 |
grep -c src/` → 0), no broadcast, no deploy, no key.
