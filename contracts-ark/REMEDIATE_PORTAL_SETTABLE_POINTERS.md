# REMEDIATE — PORTAL SETTABLE POINTERS

**Answers:** `AUDIT_PORTAL_SETTABLE_POINTERS.md`, which audited
`feat/portal-settable-pointers` at **`a8e76df`**.
**Base:** `origin/arc-chain` at **`aba28e3`**. **Branch:** `remediate/portal-settable-pointers`.
**Chain:** nothing deployed, broadcast or signed. Two read-only endpoints used —
`eth_getCode` / `cast` against `https://rpc.arc-scan.org` (chain **5042**, head **20,028,122**),
and `forge test --fork` at the repository's pin **19,370,000**. No key exists in this session.
**Every number below is one this round measured.** Where a figure comes from the audit or the
build rather than from a run here, it says so.

---

## 0. WHERE THE BASE ACTUALLY IS — ESTABLISHED BEFORE ANYTHING MOVED

The audit's §8.1 reported its subject was not on `arc-chain`, so this was checked first rather
than assumed:

```
git merge-base --is-ancestor a8e76df origin/arc-chain   ->  NO
git merge-base            a8e76df origin/arc-chain      ->  78d799b   (#46)
```

**The branch commits are not ancestors — but the WORK is on `arc-chain`.** `aba28e3` is PR #49,
a SQUASH of all five of them, and `git diff a8e76df origin/arc-chain` touches **no file this
audit is about**: fifteen files, all splitter / claim-for / ark-web work from #47 and #48, and
zero lines of `ArgusV4HookedPortal.sol` or the pointer tests. So `arc-chain` contains the pointer
build in full and additionally carries the splitter changes the audit's §8.1 warned the merge
would have to resolve. **It resolved itself; there was nothing to resolve.** Audit item 12 is
closed by the base, not by a merge.

The audit document itself was **not** on `arc-chain` (it lives on `audit/portal-settable-pointers`,
one commit `fd58a1b` adding one file). It is cherry-picked as the first commit here so the base
contains both halves.

---

## 1. THE FOUR THE BRIEF NAMED

### 1.1 🔴 F-1 — THE RE-VALIDATION IS BACK, AND THE MUTANT THAT REMOVES IT GOES RED

`executePointer` shipped with no re-validation. The argument for deleting it was:

> *"Post-Cancun `SELFDESTRUCT` deletes code only in the transaction that created the account, and
> **no candidate here is created in the transaction that executes it**."*

**EIP-6780 constrains the CREATE and the DESTROY to share a transaction. It says nothing about
the EXECUTE transaction, which is the one that sentence names.** One transaction that CREATEs a
candidate, calls `queuePointer` on it and SELFDESTRUCTs it queues an address WITH code and
installs one WITHOUT.

**RESTORED AS THE ONE CONDITION THAT CAN FIRE, UNDER ITS OWN NAME:**

```solidity
if (value.code.length < _candidateCodeFloor(kind)) revert CandidateCodeGone(value);
```

Not a second `_assertCandidate`. The other two conditions — a zero address, and a value the
pointer already holds — genuinely cannot become true between queue and execute, and re-running
them would be the defect this contract objects to elsewhere: a guard whose mutant survives.

🔴 **BUT THE LAST REACHABILITY ARGUMENT ON THIS FUNCTION WAS WRONG, SO THOSE TWO ARE NO LONGER
PROSE.** `PortalPointerQueueInvariant` drives queue, cancel, execute, submit, warp and raise at
random across all three kinds and asserts both after every call — **4,608 calls per invariant** —
with a deterministic control proving the handler can reach every outcome and a positive control
proving the `pointerEta` reader the invariants use can return non-zero.

| | measured |
|---|---|
| MS16, the restored line deleted | **3 red, 2 held green** |
| the controls that stay green | the identical batch route with the destruction removed (installs cleanly); the queue-time refusal of the same address |
| `test_G1b` | asserts the OUTCOME through a low-level call, so the red names **F-1 and F-5** rather than naming a cheatcode |

**⚠️ WHERE THE FIRST DRAFT OF THIS WAS WRONG.** `afterInvariant` was the obvious home for the
vacuity control (queues > 0, executes > 0, submissions > 0) and it is the wrong one: foundry
calls it after EVERY run and then SHRINKS, so it reduced a 48-call sequence to ONE call to
`doRaise` and reported "the handler never executed anything". **A control that fails on every
possible run is not a control.** It is a deterministic test now.

**Also corrected, both first-draft leftovers the audit found:** `queuePointer`'s doc block
(G-1, `src:1326`) said the candidate was *"VALIDATED HERE AND AGAIN AT EXECUTE … because
`PointerUnchanged` is the one condition that can become true between the two"*, and
`PointerUnchanged`'s own declaration said it was refused *"at BOTH queue and execute"*. Neither
was true, and the second names the one condition that cannot.

### 1.2 🔴 F-2 — THE AUDIT'S FIRST HALF REPRODUCED AND ITS SECOND HALF IS REFUTED

**REPRODUCED.** Deleting `_assertHookStore` guard (2) leaves the unit suite green but for
`test_S2`'s string count over the source file — **672 of 673 here** against the audit's 664 of
665, same single red.

**REFUTED.** *"Guard (2) cannot fail when guard (1) passes — not 'unlikely to', CANNOT"* assumes
`_readHookCode` is correct, which is the one thing guard (2) checks.
`tools/blob-extraction/mutants.json` **MB1** has changed that reader's EXTCODECOPY offset from 1
to 0 since the extraction landed. Measured both ways on this tree:

| | MB1 |
|---|---|
| guard (2) present | `ok - killed in the constructor (HookStoreUnreadable)` — **1/1** |
| guard (2) deleted | `WEAK: setUp did not fail - the constructor accepted the mutant` — **0/1** |

So it fires, it has a job, and the job is catching a defect in **this contract's own reader**.
The behavioural instrument lives in `make prove`; the audit ran `make test`.

🟢 **WHAT F-2 GOT RIGHT BY A DIFFERENT ROUTE, AND WHAT CHANGED.** The job is discharged **once**.
A Portal that EXISTS has already run that comparison against its own compiled `_readHookCode`, in
its own constructor, or it would not have been created. `queueHookCode` runs on the same compiled
reader, so there is nothing left for guard (2) to discover there, **for a blob of any length**.
It is split into `_assertReaderRoundTrips` and called only by the constructor.

**That is not a weakening: the only Portal it could have refused at runtime is one that could not
have been deployed.** −56 runtime bytes. **MB8** is new — MB1 with guard (2) removed, so the
Portal CONSTRUCTS on a broken reader and the identity suite has to catch what gets deployed:
**3 red, 1 held green**. MB1 and MB8 together are what make "this guard has a job" a measurement.

`GUARD_2_FN` pins `_assertReaderRoundTrips(` at exactly two occurrences — declared once, called
once. **Its blind spot is named where it is written:** a mutant that ADDS the guard back to the
runtime path would change no behaviour, which is what "cannot fire there" means, so grading that
direction behaviourally is not available.

### 1.3 🔴 F-3 — CLOSED WHERE IT CAN BE EXPRESSED, AND THE QUEUE-TIME PART IS ADMITTED, NOT FIXED

`queueHookCode(hex"00")` is accepted. Store runtime `0x00 0x00`, length 2, clears the `< 2` floor;
payload one `STOP`; every future launch CREATE2s one STOP byte plus the nine encoded arguments.

🔴 **NO LENGTH WRITTEN AT THE QUEUE COULD HAVE CLOSED IT, AND THAT IS THE FINDING RATHER THAN THE
OFF-BY-ONE.** A floor bounds how many bytes were submitted. Whether they are a PROGRAM is not a
length, and it is not decidable at queue time either: the only way to know what creation code
produces is to run it, and `ArgusV4TaxHook`'s constructor refuses to exist anywhere but a mined
address, so there is no probe deploy to make.

The question is answerable at exactly one place — after the CREATE2:

```solidity
if (hook.code.length == 0) revert HookHasNoCode(hook);
```

**MEASURED ON A FORK, AT THE PIN — the audit's own §8 open item** (*"I did not run a fork launch
on a one-byte blob to record which revert the creator actually sees"*):

| | what a creator gets |
|---|---|
| before | token, locker and splitter deployed, then **`0x1e048e1d`** — `InvalidHookResponse()`, from Uniswap v4's `Hooks` library, calling `beforeInitialize` on a codeless account. Four bytes from a third-party library, no address in it, five deployments in |
| after | **`HookHasNoCode(0x376D6EeC…)`**, before the pool is touched |

**IT IS STILL A BRICK AND THE FILES SAY SO.** A Portal whose blob is not a hook cannot launch
either way. `test_J1` keeps the finding as a test — `hex"00"` is still accepted by the queue —
rather than pretending the queue got smarter.

**MS17 grades it, and the salt in the scored test is MINED so it grades an OUTCOME:** with the
line deleted the mask check one line below passes, `_deployHook` RETURNS a codeless hook, and
`test_J2b` goes red naming that. Without the mining it would have graded an error name — which is
what this same audit refused to accept for MS9. **2 red, 2 held green.**

**MS9 and MS13 restated (E-2, E-3).** MS9 deletes a line that never changes whether a call
reverts, so it is `"class": "diagnostic"`; the line is kept because it tells an operator which
typo they made, and the prover prints the split. **The headline is SIXTEEN GATES AND ONE
ERROR-NAME PIN, not seventeen gates.** MS13's `why` claimed to cover "every future launch CREATE2s
nine arguments and no program"; F-3 reaches that on the unmutated contract, so it is restated as
what it is — a zero-length submission screen — and MS17 covers the condition.

### 1.4 🔴 F-4 — THE FIXTURE WARMED THREE OF THE FOUR SLOTS IT WAS BUILT TO MEASURE

`test_MEASURE_2` mines the hook salt in the same transaction as the launch, and mining calls
`predictSplitter` and `hookInitCodeHash` — which read `splitterImpl`, `hookStore` and
`hookCodeLength` and warm them.

**FIXED, NOT ANNOTATED.** `vm.cool` on the hooked Portal AND on the frozen one (it is constructed
inside the test, so its account is warm by creation and cooling one side would have moved the
comparison rather than fixed it). Hooked launch **2,866,397 → 2,872,397**, exactly +6,000.

`test_MEASURE_2b` measures the bias itself. One snapshot, three launches — cold, warm, then the
cold one AGAIN:

```
COLD 2,872,395   WARM 2,866,382   difference 6,013
predicted 3 x (2100 - 100) = 6,000    residual 13    snapshot drift 14
```

**The self-check earned its place.** `assertEq(cold - warm, 6000)` was the first draft and it went
red at **60,717**, because two launches in one transaction are not comparable — the second gets
warm PoolManager, USDC and token state. Running them from a snapshot fixes that; repeating the
FIRST measurement from the same snapshot shows the harness still leaves 14 gas of drift. **So the
tolerance is a number this test measures, not one it assumes, and the residual is smaller than
the noise.**

**The graded per-launch figure is the audit's: +8,841, 0.309%**, measured cold against `78d799b`
with the base column identical cold and warm — which is what says `vm.cool` measured the right
quantity, since immutables have no slots to be cold about. `PORTAL_SETTABLE_POINTERS.md` §4's
"nobody has driven a launch on this branch" is struck and open item 4 is closed.

---

## 2. THE REST OF THE AUDIT'S LIST

| # | item | § | done |
|---|---|---|---|
| 1 | Restore `_assertCandidate` in `executePointer` | §1.2 | ✅ §1.1 above |
| 2 | `splitterImpl` vs `ark-web`'s `portalIsClaimOnly` | §1.3 | ⏸ **§4 — NOT OURS** |
| 3 | `queueHookCode(hex"00")` | §2.3 | ✅ §1.3 above |
| 4 | `raiseTimelockDelay` outside the timelock | §6.1 | ✅ §2.1 |
| 5 | Deploy-day: the Safe | §4.2-4.4 | ✅ §2.3 |
| 6 | `queuedCount` | §3.2 | ✅ §2.2 |
| 7 | Guard (2) | §2.2 | ✅ §1.2 above |
| 8 | `src:1326` states the opposite | §8.2 | ✅ §1.1 above |
| 9 | MS9 / MS13 restated | §5.2 | ✅ §1.3 above |
| 10 | Per-launch gas | §7.3 | ✅ closed by the audit; instrument fixed §1.4 |
| 11 | The Safe is a 2-of-3 SafeL2 v1.4.1 | §4.1 | ✅ closed by the audit; carried to the runbook §2.3 |
| 12 | The branch is not on `arc-chain` | §8.1 | ✅ §0 — the base already contains it |

### 2.1 🔴 ITEM 4 — THE RAISE IS BEHIND THE CURRENT DELAY, AND THIS IS THE ONE DECISION TO PUSH BACK ON

The audit assigned this to "audit" rather than "build", i.e. it wanted a ruling. **The ruling is
that the audit is right and the change is made here.** The primitive:

1. a key is compromised;
2. the attacker calls `raiseTimelockDelay(30 days)` — instant, no notice, no delay of its own;
3. the owners rotate the Safe's owners and regain control of the same address;
4. every corrective pointer change is floored at **thirty days**, permanently. There is no path down.

The build's argument — *"the delay exists to slow changes DOWN, so making it longer is the safe
direction and delaying the safe direction buys nothing"* — treats a longer delay as
unconditionally safe. **It is safe against a hostile POINTER and unsafe against a hostile RAISE.**

`raiseTimelockDelay` is **DELETED, not deprecated** — leaving the one-call form beside a two-step
one keeps the footgun loaded while appearing to have fixed it — and replaced by
`queueTimelockDelay`, `executeTimelockDelay(uint32 expected)` and `cancelTimelockDelay()`.

🔴 **THE COST, STATED PLAINLY, BECAUSE IT IS THE ONE THING IN THIS ROUND WORTH ARGUING ABOUT.**

| | runtime | margin |
|---|---|---|
| `arc-chain` base | 20,599 | 3,977 |
| F-1 | 20,678 | 3,898 |
| F-2 | 20,622 | 3,954 |
| F-3 | 20,675 | 3,901 |
| **item 4 + item 6** | **21,935** | **2,641** |

**+1,260 bytes, and the Portal is now at 89% of EIP-170.** The split, measured by building each
variant: ~850 for the queue/execute/cancel logic, **297** for `cancelTimelockDelay`'s dispatch,
74 for `pendingTimelockDelay()`, 39 for `queuedCount()`. The external surface goes **42 → 46**
and the state-changing count **7 → 9**; both pins are raised with the reason beside them.

**This is one commit and it can be dropped as one** if the client would rather keep the headroom
than close the primitive. The harm it prevents needs an already-compromised admin key, and the
Portal's remedy after that compromise is Portal #6 either way — what the 30-day floor adds is
that the remedy cannot be a pointer change for a month.

### 2.2 ⚠️ ITEM 6 — `queuedCount`

`pointerEta` is keyed by an opaque hash, so a watcher had to already know the exact
`(kind, value)`; a wrong guess read **ZERO**, indistinguishable from "nothing is queued". Zero is
now a clean answer and non-zero a prompt to read the logs, in **one call**.

It counts the pending raise too, so zero does not mean "nothing outstanding except possibly
something". **A re-queue does not count twice** — `_queue` overwrites `pointerEta[op]` to restart
the clock, and counting that would make it a count of CALLS, which never returns to zero and
therefore never answers the question.

`invariant_H3` enumerates the live set **independently** — candidates × kinds, the store addresses
the Portal's own nonces produce, and the pending raise — rather than mirroring the counter, and
its control requires both sides to be able to be non-zero.

**MS21 first named `invariant_H3` and SURVIVED**: a 48-call random walk in which no
`cancelPointer` happens to succeed leaves the counter correct and the invariant green. It is
graded against the deterministic control instead. **An invariant is what catches this across
orderings a control does not build; it is not a thing a mutant can be graded on.**

### 2.3 🔴 ITEM 5 — THE THREE SAFE ITEMS ARE ON THE RUNBOOK'S BY-HAND LIST

`ARGUS_V4_HOOKED_DEPLOY_SCRIPT.md` §8 items **11, 12 and 13** — the audit's D-4 found that §2.1
said the Safe check belonged on that list and that the list did not have it. **The deployer of
record is owner #1** and the other two owners have never transacted on Arc; the Safe's `nonce()`
is **0**; and the rehearsal is a `queuePointer` + `cancelPointer` pair, which is free and
reversible and now verifiable with a single `queuedCount()` read.

⚠️ **`queueTimelockDelay` is explicitly NOT a rehearsal** (one-way ratchet, smallest legal step is
permanent) and nor is `queueHookCode` (deploys a store on every call and leaves it on chain).

---

## 3. 🔴 THE FORK SUITE WAS RED ON `arc-chain`, AND NO MAKE TARGET RUNS ONE

This is the finding of this round that neither the build nor the audit could have made, because
both ran the targets and neither ran this.

```
make test-fork   @ origin/arc-chain (aba28e3)   ->  871 passed, 27 FAILED, 898 total, exit 2
make test-fork   @ this branch                  ->  919 passed,  0 failed, 919 total, exit 0
```

The build reported `verify`, `verify-full`, `prove`, `anchors`, `census` and `frozen` green; the
audit reproduced all six and wrote in its own §8, *"I did not run the fork suites."* **Both
statements were true.** Three root causes, all downstream of the change under audit:

**(a) TWENTY-FIVE failures from one missing field.** `_config()` in the deploy-script fork suite
never set `admin`. It is the ELEVENTH constructor argument, it arrived with the settable pointers,
and the fixture kept building `Config` with `admin: address(0)`, which P10c refuses by name.

**(b) THE REVIEWED ADMIN SAFE DOES NOT EXIST AT THE REPOSITORY'S FORK PIN.** Measured live:

```
eth_getCode(0xf5A088fd…eeEB) @ 19,370,000  ->  0x
eth_getCode(0xf5A088fd…eeEB) @ head        ->  173 bytes
```

So P10d — `INTENDED_ADMIN.code.length > 0` — can never pass there. Moving the pin is not the
answer: it is shared with `HookedLineBase`, the v4 launch-token suite and the deployment-gap
document precisely so a state-dependent result shows up as a DISAGREEMENT. `vm.etch(admin,
hex"00")`, and **one byte is exactly as strong as the check it feeds** — P10d's own words are that
it *"distinguishes a contract from an EOA and says nothing about which contract"*.

**(c) `test_G2` and `test_V3`, both already red at the base.**

`test_G2` asserted `headroom > hookCreationCode` — "another hook's worth of margin". The settable
pointers took the Portal 17,594 → 20,599, so 3,977 against 6,078 went red. 🔴 **AND ITS MESSAGE
WAS FALSE:** *"the blob is back in its runtime"* is a claim about WHERE THE BYTES ARE, and a
headroom comparison cannot see that. Its own body had already recorded that the bound was 20×
tighter than any real limit; what it had not done was stop the assertion asserting the wrong
thing. **Replaced with a search for a 32-byte window from the MIDDLE of the hook's creation code
in the Portal's runtime, plus a positive control that finds the same window in the store** — so a
search that can find nothing cannot pass. A 2,000-byte growth tripwire is added as a decided
number rather than a derived one.

`test_V3` asserted the refused launch costs under 2,000,000 gas and measured **2,126,504** at the
base — the settable pointers put four storage reads upstream of the guard. **It asks for a
RE-MEASUREMENT, not a bigger number**, because the figure is quoted in permanent natspec on a
contract with no upgrade path. Third reading taken and recorded there: **2,126,688 against a
2,866,382 warm launch**. The RATIO, which that natspec says is the stable quantity, held: 71.3%,
72.2%, **74.2%**.

---

## 4. ⏸ ITEM 2 — `ark-web`. NOT TOUCHED, AND HERE IS THE HANDOFF

**Nothing under `ark-web/` is modified by this branch.** The client owns all front-end work. This
section exists so the finding is not lost.

`ark-web/lib/arc.ts:336-338` and `ark-web/lib/fees.ts:100-102` both rest their correctness on one
sentence, and both say so in those words:

> *"The splitter is a `Clones.cloneDeterministic` off `ArgusV4HookedPortal.splitterImpl`, **which
> is `immutable` with no setter and no upgrade path, so a new splitter build can only reach chain
> as a NEW PORTAL** — which partitions the two behaviours by Portal address exactly."*

**This branch makes that false.** `portalIsClaimOnly(portal)` is a per-Portal boolean answering a
per-launch question: once `splitterImpl` is settable, one Portal address clones the push build
before the pointer moves and the claim-only build after it, and `CLAIM_ONLY_PORTALS` cannot
express that.

**The consequence is the exact inversion `arc.ts` describes two paragraphs earlier.** A balance in
`claimableQuote6` means *"a transfer FAILED to deliver"* on one build and *"the ordinary healthy
state"* on the other. *"Same mapping, same ABI, opposite news."*

**IT IS NOT HYPOTHETICAL.** Both `arc-chain` and this branch already carry the claim-only splitter
(`_accrueQuote` at `ArgusV4HookedSplitter.sol:1611`), and `arc-chain` has moved further still
(#47, #48). The moment a Portal ships with settable pointers, "which splitter build did THIS
launch clone" becomes a real question that nothing on chain and nothing in `ark-web` answers.

**THREE WAYS OUT, AND THE CHOICE IS THE CLIENT'S:**

1. **Read the event.** `ArgusV4HookedSplitter` already emits `Accrued(to, currency, amount)`
   (`:567`) and the push build does not. `fees.ts:99` already names this as "the documented upgrade
   path". It is a log walk per launch, which is why it was not the first choice.
2. **Move `claimOnly` from a Portal lookup to a per-launch resolution.** Correct, and the most work.
3. **Drop `splitterImpl` from the settable set.** Contracts-side, one enum member, and it removes
   the question rather than answering it. ⚠️ It also removes the pointer whose movement invalidates
   every pre-mined hook salt — see `HOOK_SALT_MINING.md` — so it is the cheapest of the three by
   some distance if the client does not need a settable splitter.

**A version marker on the splitter is a FOURTH option and it is not free:** the two builds are
byte-different but ABI-identical, so adding a getter changes the splitter's bytecode, which moves
`splitterImpl`, which moves every `predictSplitter`, which moves every hook init-code hash. It
would have to land in the same deploy as everything else.

---

## 5. THE GATE — RUN HERE, NOT REPORTED FROM ANYWHERE

| target | base `aba28e3` | **this branch** |
|---|---|---|
| `make verify` | exit 0 | **exit 0** |
| `make verify-full` | exit 0 | **exit 0**, 96 s |
| `make prove` | exit 0 | **exit 0**, 8 m 04 s |
| `make test-fork` | **exit 2 — 871 / 27 failed** | **exit 0 — 919 / 0 failed** |
| `make test` | 673 / 0 | **690 / 0**, 56 suites |
| `make anchors` | 270 anchors, 349 verdicts, 8 manifests | **278 / 370 / 8** |
| `make census` | 14 contracts, 8 libraries, 41 UNTESTED, 0 VIOLATIONS | **unchanged: 14 / 8 / 41 / 0** |
| `make frozen` | 10/10 IDENTICAL | **10/10 IDENTICAL**, hook IDENTICAL to `2419510`, **both controls FIRE** |
| pointer mutants | 15/15 | **21/21 — 20 gates and 1 error-name pin** |
| blob mutants | 12/12 | **13/13** |
| ordering-census prover | 11/11 | **11/11** |
| tests-go-red prover | 5/5 (6 not run) | **5/5 (6 not run)** |
| nonce-ledger prover | 5/5 (6 fork not run) | **5/5 (6 fork not run)** |
| private-artifacts prover | 5/5 | **5/5** |

**Sizes:**

| contract | runtime | margin |
|---|---|---|
| `ArgusV4HookedPortal` | **21,935** | **2,641** |
| `ArgusV4HookedSplitter` | 17,313 | 7,263 |
| `ArgusV4TaxHook` | 5,175 | 19,401 |
| `ArgusV4HookedLocker` | 7,745 | 16,831 |
| `ArgusV4LaunchToken` | 5,242 | 19,334 |
| `IdentityPortal` | 29,332 | **−4,756** |

⚠️ **`IdentityPortal` was already over EIP-170 by 3,369 and is now over by 4,756.** It is a test
double, it is never deployed, and it was disclosed as pre-existing-and-worsened by the build. This
round worsened it again, by the same mechanism: it is a bare subclass, so every byte the Portal
gains it gains too.

---

## 6. WHAT THIS ROUND DID **NOT** ESTABLISH

- **No external-party attack exists on any of this, and none was looked for beyond the audit's
  sweep.** Every entry point touched here is `onlyAdmin`.
- **The Safe's singleton runtime was still not diffed** against an independently obtained Safe
  1.4.1 build. §2.3 carries the audit's address match plus `VERSION()` read, and says so.
- **No expiry on a queued operation.** `queuedCount` makes a forgotten queue MONITORABLE; it does
  not make it expire. The build's open item 1 stands and the reason it was declined — it changes
  liveness properties the client approved in terms — is still the right reason.
- **Audit §1.4 A-4 is unmoved.** An admin who is also the creator can call `executePointer` from
  inside a launch, via the dev-buy refund's native call. The audit could not build a consequence
  and neither could this round: everything after that point reads values already resolved into
  `Built memory`. **There is still no test that would go red if a line reading a pointer were
  added after the refund.**
- **Audit §2.4 B-4 is unmoved, deliberately.** All three of `_assertCandidate`'s conditions are
  structurally satisfied on the `HOOK_STORE` path. Removing the call would delete the only
  restatement of the store floor at the install site and would take MS13's second edit with it;
  the audit did not put it on the list for this round, and it is recorded here rather than
  actioned.
- **`queueHookCode` is still outside the ordering census.** Its Yul `create` is not in
  `YUL_SENDING`, and `_deployHook`'s `create2` is not either. **"160 / 41 / 0, unchanged" must
  not be read as coverage of either.**
- **The 2,641-byte headroom is not a problem this round solved.** It is a number for the client to
  decide about, with §2.1's revert-as-one-commit option beside it.
