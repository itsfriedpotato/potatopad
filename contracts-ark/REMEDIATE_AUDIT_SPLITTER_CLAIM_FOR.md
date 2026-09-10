# REMEDIATION — the twelve findings of `AUDIT_SPLITTER_CLAIM_FOR.md`, and one more

**Branch:** `remediate/splitter-claim-for`, cut from `origin/arc-chain` at **`78d799b`**
("Most of the launch-day front-end list was already built…", #46), with the subject
commit `7b23ff4` and the audit commit `d99a014` carried onto it. `#46` added one
markdown file and touches nothing this round reads, so the rebase is a rebase.

**Round type.** A REMEDIATION round. It fixes findings; **it is not a second audit
and did not go looking.** One new finding (R-1) turned up while re-measuring F-4 and
is reported because it was in the way, not because anything hunted for it.

**Nothing in the audit was taken on trust.** F-1 was reproduced here, on an
independent harness, before a line was changed, and every number below was produced
on this machine by the command beside it. Where a figure is the audit's and not
mine, it says so.

🔴 **F-1 IS CLOSED, AND THE REPAIR IS IN THE TESTS.** The contract was never wrong.
What was wrong is that nothing could tell. `nonReentrant` off `claim` **and** both
state writes moved below the send left **643/643 unit tests green** — reproduced
here — and it now takes **three tests down**, one of them naming money.

🟢 **NO SOURCE BEHAVIOUR CHANGED.** `src/ArgusV4HookedSplitter.sol` gains comments
and natspec only; its runtime is **17,313 bytes, margin 7,263** — the same figure the
build round and the audit both measured. Ten frozen contracts identical, hook
identical to its pin, both positive controls firing.

**Severity legend, inherited from the audit.** HIGH = would let a wrong build ship
green, or moves money. MEDIUM = breaks a user-facing path or a stated design intent.
LOW = misleading, recoverable.

| id | severity | disposition |
|---|---|---|
| **F-1** | **HIGH (instrument)** | **FIXED.** N6/N7 rebuilt on an over-funded fixture and on selectors; N8/N9/N10 added; `CF6`/`CF7`/`CF8` grade the pair. |
| **F-2 / F-2a / F-2b** | MEDIUM–HIGH | **HANDED TO THE CLIENT.** Under `ark-web`. Nothing changed. §6. |
| **F-3** | MEDIUM | **HANDED TO THE CLIENT.** Under `ark-web`. Nothing changed. §6. |
| **F-4** | MEDIUM | **REPORTED, NOT BUILT** — as instructed. Re-measured here. §5.1. |
| **F-5** | MEDIUM | **FIXED.** The third row is in `claim`'s natspec. |
| **F-6** | LOW–MEDIUM | **DECIDED: NOT A DEFECT.** Re-measured (29,066,150 vs 13,666) and made a permanent test, `N10`. §4.1. |
| **F-7** | LOW | **HANDED TO THE CLIENT.** Under `ark-web`. Nothing changed. §6. |
| **F-8a** | LOW–MEDIUM | **FIXED.** `ARGUS_INTEGRATION.md` rewritten, ABI break measured on chain. |
| **F-8b** | LOW–MEDIUM | **REPORTED.** The artifact is under `ark-web`; the generator's structural limit is ours. §5.3. |
| **F-9** | INFO | **FIXED.** `CF1`'s edit completed rather than its sentence softened. |
| **F-10 / F-11** | verified, no defect | Nothing to do. Not re-derived. |
| **F-12** | MEDIUM (pre-existing) | **PARTLY FIXED.** MW5 and MW6 compile and grade. The rest is reported. §5.2. |
| **R-1** | MEDIUM | **NOT IN THE AUDIT — found here.** A live keeper refusal is premised on `claim()` paying `msg.sender`. Reported, not fixed. §5.1a. |

---

## 1. F-1 — REPRODUCED FIRST, THEN CLOSED

### 1.1 Reproduced, on my own instrument

Four transient mutations of `src/ArgusV4HookedSplitter.sol`, applied by a harness
written for this round, `sha256`-verified restored after each case:

| id | mutation |
|---|---|
| **AX2** | both state writes moved **below** the send. Guard kept. |
| **AX4** | `nonReentrant` removed. Writes kept above the send. (= the build's `CF3`.) |
| **AX1** | **both.** |
| AX5 | AX1, plus `accountedQuote6 -= amountUsdc6` deleted entirely. |

🔴 **AX1 against the whole unit lane: `Ran 52 test suites … 643 tests passed, 0
failed`.** The audit's headline is exact.

⚠️ **AND MY FIRST ATTEMPT AT AX2 DID NOT REPRODUCE IT, WHICH IS WORTH RECORDING.**
I first moved only `claimableQuote6[account] = 0` below the send and left the
accounting decrement above it — and N6 went **red**, correctly. The mask needs the
`accountedQuote6` decrement to move too: that is what leaves the counter stale
against a fallen balance so `balanceOf - accountedQuote6` underflows. A near-miss
mutation exonerates the tests; the audit's exact one convicts them. **A mutation is
not a mutation class.**

### 1.2 Why the old tests could not see it

Two independent causes, and the fix has to address both.

**THE FIXTURE.** A crank spends every unaccounted wei by construction, so
`_cranked` always leaves the splitter holding exactly what its outstanding credits
are worth: dealt 1,000e18, 100e18 pushed to the treasury, 900e6 accrued, **900e18
left against a 900e6 credit**. A second send therefore fails because the contract is
empty — whatever the guard and the ordering do. `assertFalse(re.succeeded())` was
satisfied by an empty splitter.

*N6 looked over-funded and was not.* It deals a further 1,000e18 and cranks again —
and the second crank consumes exactly that, leaving 1,800e18 against an 1,800e6
credit. Over-funding **before** a crank is undone by the crank; it has to come after.

**THE ASSERTIONS.** N6 asserted only that the re-entrant call did not succeed, and
"did not succeed" is satisfied by an arithmetic panic as readily as by a guard. And
the zero-before-send ordering is not observable from anything asserted *after* the
claim returns — by then the mapping reads zero either way. The only moment it is
observable is while creator code is running, and nothing was looking there.

### 1.3 What was built

- **`_overfund(s, parked)`** deals two extra payouts *after* the last crank, and
  asserts **both ends**: that the crank left exactly one payout (the state the audit
  found, so a future edit to `_cranked` fails there with a sentence), and that the
  splitter now holds strictly more than two.
- **`Reenterer`** records the re-entrant call's **revert data**, reads
  `claimableQuote6[self]` and `accountedQuote6` **from inside the payout callback**,
  and bounds its own recursion (`maxCalls`) so a *successful* re-entry terminates on
  itself rather than on the splitter's balance.
- **N6** asserts the refusal is `ReentrancyGuardReentrantCall` **by selector**.
- **N7** asserts three things separately: the ordering (read mid-send), the guard
  (by selector), and the outcome.
- **N8** is new: one credit pays exactly once out of a splitter rich enough to have
  paid it twice. This is the assertion the audit said the tree did not have.
- **N9** ties the hand-written `0x3ee5aeb5` to OpenZeppelin's own declaration, so
  the two selector assertions cannot quietly agree about a wrong value.
- Each test wraps the claim in `try/catch`, so a mutation that reverts the *outer*
  call fails with a sentence instead of a bare `panic: 0x11`.

### 1.4 The matrix — before and after, same harness, not a summary

| mutation | | N6 | N7 | N8 |
|---|---|---|---|---|
| pristine | before | PASS | PASS | — |
| | **after** | **PASS** | **PASS** | **PASS** |
| AX2 — ordering below the send, guard kept | before | PASS | PASS | — |
| | **after** | PASS *(correct: the guard holds)* | **RED** — *"the zero-before-send ordering is gone"* | PASS *(correct: nothing was paid twice)* |
| AX4 — guard off, ordering kept (= `CF3`) | before | RED | **PASS** | — |
| | **after** | **RED** — *"the window is open again"* | **RED** — *refusal was `0x969bf728` `NothingToClaim`, not the guard* | PASS |
| **AX1 — both (F-1)** | before | **PASS** | **PASS** | — |
| | **after** | **RED** | **RED** | **RED** |
| AX5 — both, plus the accounting release | before | PASS | RED *(on accounting)* | — |
| | **after** | **RED** | **RED** | **RED** — *"THE ACCOUNT WAS PAID TWICE OUT OF ONE CREDIT: 1800000000000000000000 != 900000000000000000000"* |

**The same four mutations against the WHOLE unit lane, at the final tree:**

| mutation | before (643 tests) | after (646 tests) |
|---|---|---|
| pristine | 643 pass / 0 fail | **646 pass / 0 fail** |
| AX2 | 643 pass / **0 fail** | 645 / **1 fail** |
| AX4 | 642 / 1 fail | 644 / **2 fail** |
| **AX1** | **643 pass / 0 FAIL** | 643 / **3 fail** |
| AX5 | 638 / 5 fail | 639 / **7 fail** |

⚠️ **AND MY OWN HARNESS WENT STALE MID-ROUND, WHICH IS WORTH THE THREE LINES.**
Adding the source comment that names the third defence moved the text `AX2`/`AX1`/`AX5`
anchor on, so all three silently stopped applying and the run reported them as
absent rather than as green. The `=====` banner they never printed is the only thing
that showed it. `prove-tests-go-red.mjs` cannot fail this way — `apply()` refuses an
anchor matching anything but exactly once — which is the whole argument for putting
these cases in the manifest rather than leaving them in a report.

🟢 **N8 STAYING GREEN UNDER AX2 AND AX4 IS THE HONEST PART.** With either defence
in place no double payment happens, so a test that grades the *outcome* must not go
red. A mutant that took all three down would mean the three are one test.

### 1.5 The third defence, item (3) of the brief

The line that actually holds when both **named** defences are gone is
`accountedQuote6 -= amountUsdc6`. It is a reentrancy defence, and it now says so:

- **In the source.** `claim`'s header carries a paragraph naming three defences
  rather than two, and an inline comment on the line itself explains that moving it
  below the send both opens the drain it closes *and* underflows `distribute` —
  the second masking the first.
- **In a test that names it.** N7 asserts `accountedSeenInCallback ==
  accountedBefore - parked`: the release has already happened by the time creator
  code runs. N8 grades its consequence on money.
- **In a mutant.** `CF8` deletes it on top of `CF7` and N8 goes red naming the
  double payment. That is the only combination of the three that actually drains an
  over-funded splitter.

### 1.6 Item (4) — the mutant manifest

`tools/remediate-v4-token/prove-tests-go-red.mjs`: **20/20 cases, exit 0**, tree
byte-identical after every case.

| id | mutation | red | green control |
|---|---|---|---|
| CF1 | **the defect restored, all four anchors** | N1, N2, N2b, N3, C5 | **C2** — the self-service claim, which is what the mutant restores |
| CF2 | a failed payout re-parks and returns success | N4 | N1, N2 |
| CF3 | the guard comes off `claim` | **N6, N7** | **N8**, N1 |
| CF4 | the 100,000-gas stipend reintroduced | N3 | N1, N2b |
| CF5 | `accountedQuote6` release deleted | N1, N7 | C1, N5 |
| **CF6** | **the ordering alone, guard untouched** | **N7** | N6, N8, N1 |
| **CF7** | **F-1 exactly: guard off AND writes below the send** | **N6, N7, N8** | N1, N2b |
| **CF8** | **CF7 plus the accounting release** | **N6, N7, N8** | N2b |

🔴 **A HARNESS DEFECT THE CHANGE SURFACED, AND IT IS THE SHAPE THE FILE ALREADY
WARNS ABOUT.** `apply()` backed the file up once per **edit** rather than once per
**file**, so `CF1`'s second edit collided with its own first backup — and the throw
happened *before* `undo` was defined, so the backup leaked and every later case
refused to start. One case's bug reported as eight red cases. Fixed by de-duplicating
the paths and cleaning up on a partial failure.

⚠️ **A GAP, NOT FIXED:** `prove-tests-go-red.mjs` is **not** one of the seven
manifests `make anchors` reads, so its anchors and verdict names are not checked by
the cheap gate. They *are* enforced at run time — `apply()` refuses an anchor that
matches anything but exactly once, and a verdict naming a test that does not exist
can neither go red nor stay green — so the property holds; it is checked in minutes
rather than in milliseconds.

---

## 2. WHAT WAS MEASURED

Every row on this tree, by the command named. `verify`, `verify-full` and
`test-fork` were re-run at final HEAD after the last commit, so no row here is one
commit stale; §2.1 says where its own run sat.

| gate | result |
|---|---|
| `make verify` | **exit 0** — 254 anchors / 325 verdicts all resolve; census 14 contracts / 8 libs, **0 violations**; keeper suite; **646 unit tests, 0 failed** |
| `make verify-full` | **exit 0** — 10/10 frozen contracts IDENTICAL, `ArgusV4TaxHook` IDENTICAL to pin `2419510`, **both positive controls FIRE** |
| `make test-fork` (live Arc, chain 5042) | 181 suites, **916 tests, 915 passed, 1 failed** |
| `prove-tests-go-red.mjs` | **20/20, exit 0**, `src/` and `foundry.toml` byte-identical after every case |
| `prove-hooked-mutants.mjs --only=MW5,MW6` | **2/2 proved the guard**, 1 red and 1 held green each |
| `make prove-hooked` — the full 82 | **79/82**, up from the audit's 76 — §2.1 |
| splitter runtime | **17,313 B / margin 7,263** — unchanged from the build round and the audit |
| unit lane | 643 → **646** (`N8`, `N9`, `N10`) |

### 2.1 The full 82-case fork mutation prover — RUN, and it moved 76 → 79

`make prove-hooked`, to completion in a `git worktree` at `ef1b3e8`, ≈4 h.
**`79/82 cases proved the guard`, and `FINAL: git reports no tracked file
modified.`** Three failures remain, all WEAK, all of them the pre-existing ones the
audit attributed to the merge-base, and **none touches `claim`, `_accrueQuote` or
`_pushQuote`**:

| case | verdict | on |
|---|---|---|
| MS5 | WEAK: `test_W6_aSecondCrankDoesNotRepaySomebodyElsesParkedMoney` did not fail | the netting split |
| MR3 | WEAK: `test_D9_aBurnOnlyLaunchCannotHaveItsQuoteLegAbsorbedByTheTreasury` did not fail | the treasury absorption |
| MN3 | WEAK: `test_B7_stoppingOneSpacingShortDoesNotLatchAndReachingItDoes` did not stay green | the bond latch |

**The +3 reconciles exactly**, which is the point of quoting it rather than the
score: **MW5 and MW6 now compile and grade** (§5.2), and **ML7 passes because `out/`
was built first** — the instrument artefact the audit caught itself on and recorded
rather than reporting as a regression. 76 + 3 = 79. **This round diagnosed none of
the remaining three; they were run, confirmed still failing, and left.**

⚠️ **This run was at `ef1b3e8`, two commits behind final HEAD.** Both are cosmetic —
`forge fmt` rewrapping three assertion arguments in a unit test file, and a Makefile
target — and neither is compiled into a contract or read by this prover.

**The one fork failure is not this branch's, and I measured that rather than quoting
it.** `test_V3_whatTheRefusalCostsAndWhichSelectorComesBack`
(`test/fork/AuditV4HookedPortal.t.sol`) fails `2123843 >= 2000000`. In a `git
worktree` at **`78d799b`** — the base, with none of this round's changes — the same
test fails with **the identical figure, 2,123,843**. This branch moves it by exactly
0 gas. `make test-fork` is red on `arc-chain` today.

---

## 3. THE FIXTURE'S OWN CONTROL, AND WHY IT IS THERE

The single most likely way this repair rots is for someone to change `_cranked` and
silently put the splitter back on one payout. `_overfund` asserts the pre-condition
it is correcting:

```
FIXTURE DRIFT: the crank did not leave exactly one payout, so the over-funding below is sized wrong
FIXTURE UNDER-FUNDED: a second send would fail on balance rather than on a defence
```

Both are worded to name the defect rather than the arithmetic, because the reader
who trips them will not have this document open.

---

## 4. THE TWO DECISIONS

### 4.1 F-6 — the 29-million-gas grief is a caller's own risk, and it is now a test

**Re-measured here, with a control in the same run:** a creator whose `receive()`
spins until the gas is gone and then reverts burns **29,066,150** of a **30,000,000**
budget; an ordinary receive-only creator's claim on the same fixture costs
**13,666**. Ratio **2,127×**, cost to the creator **zero**. (The audit measured
29,066,406 / 13,817 on its own fixture; the two agree to within 256 and 151 gas.)

**Decision: not a defect. It is accepted, and the reasons are measurable.**

1. **The caller chose to call.** Nothing compels a settlement, the money can only
   reach `account`, and the caller was never going to be paid either way. The
   griefer's reachable victim set is "parties who choose to settle *this* creator" —
   it cannot touch a random passer-by, the protocol, the treasury, or another launch.
2. **Every on-chain bound is the old bug.** A gas stipend here is `CF4`, a mutant
   that MUST go red: the 100,000-gas push stipend is exactly what stranded an
   expensive `receive()` and made this function necessary (`test_N3`). Capping only
   when `msg.sender != account` strands precisely the class that cannot call — the
   entire beneficiary set this change exists for. There is no bound that is not the
   defect being repaired.
3. **The fix that works is off chain and free.** Simulate the claim (`eth_call`)
   before sending it, and skip on failure.

⇒ **Changed nothing in the contract.** Recorded it in `claim`'s natspec, and made it
`test_N10` — so the accepted risk is a measured, graded number rather than a
sentence in a report, and so that a future edit quietly introducing a stipend goes
red *beside* `test_N3` and says which decision was reversed.

🔴 **THE OBLIGATION THIS CREATES BELONGS TO THE KEEPER ACTION THAT DOES NOT EXIST
(F-4):** a keeper that retries such a creator burns its entire per-transaction budget
every cycle, forever. Simulate-then-send is a requirement of that action, not a
nicety, and `N10` is where its reason is recorded.

### 4.2 The +169 gas is noise, and here is the number that says so

The build round predicted `claim(address)` would be *cheaper* by one `CALLER` and
dearer by one calldata word. The audit measured **+169 execution gas** — dearer —
plus **368** of calldata by the EVM's schedule, ≈ **+537 per claim** end to end.

**Does it matter to anyone?** Measured on this tree, the same claim to three
different recipients:

| recipient | claim gas |
|---|---|
| an **empty** EOA | **41,133** |
| a **funded** EOA | **13,633** |
| a contract | **13,666** |

🔴 **THE RECIPIENT'S ACCOUNT STATE MOVES THIS CLAIM BY 27,500 GAS — 163× THE +169,
AND NOBODY CONTROLS IT.** (It is the EVM's 25,000-gas charge for a value call that
creates an account, plus change.) Against that, +537 is **0.9% of a claim to an
empty account and 3.9% of a claim to a funded one**, on a call each creator makes at
most once per crank, paid by whoever chose to make it. There is no loop, no block
limit approached, and no batch.

⇒ **Noise. No action.** What is worth keeping is not the 169: it is that a
plausible gas *prediction* was wrong in its direction. The compiler's output is not
derivable from counting opcodes in a diff. **Measure it or do not state it.**
(These absolute figures differ from the audit's 38,295/38,464 because the frames
differ — mine include the outer call's own overhead. The *relative* finding is mine
and is what the decision rests on.)

---

## 5. OURS, AND WHAT WAS DONE WITH EACH

### 5.1 F-4 — the keeper has no claim action (REPORTED, NOT BUILT)

Re-measured. `tools/keeper/lib/plan.mjs` emits exactly five action strings —
`creator-route`, `collect`, `distribute`, `splitter-distribute`, `syncDeposit`.
**There is no claim action anywhere under `tools/keeper`.** Positive control on the
same instrument: `distribute` appears 171 times across that tree and `claim` 52, and
every one of the 52 is prose, an ABI selector, or a test name — so the absence is a
measurement, not a failed grep.

🔴 **AND IT IS SHARPER THAN "MISSING": THE KEEPER ALREADY READS THE BALANCE IT
CANNOT MOVE.** `lib/abi.mjs:272-273` define `claimableQuote6` and `claimableToken18`
and `lib/lines.mjs:513` wires `parkedSel: SEL.claimableQuote6`. The keeper can see
a parked creator balance and has no action that settles it.

**Combined with the front end, the delivery mechanism for this fix is empty.**
`ark-web/lib/fees.ts:567` hides the claim button unless
`account.toLowerCase() === creator.toLowerCase()` — so the only party the UI will
ever offer it to is the creator itself, which is by definition not the class that
cannot originate a call. On the day a Portal carrying this build ships, the set of
parties that will settle a can't-originate creator is **{a human doing it by hand}**.

**Not built, as instructed.** When it is, the two requirements this round produced:
simulate before sending (§4.1), and settle the **treasury's** parked balance too —
it became permissionlessly settleable by the same change and the card never shows it
a button.

### 5.1a R-1 — NOT IN THE AUDIT: A LIVE KEEPER DECISION IS PREMISED ON THE PROPERTY THIS BRANCH INVERTED

**MEDIUM. Found by this round, in our code, and it is the sharper half of F-4.**

`tools/keeper/lib/plan.mjs:255-268` refuses to crank `collect()` on a locker whose
creator is an `IN_KIND` reward tracker — `ok: false, route: "tracker-in-kind",
strands: true` — and the reason it gives the operator is, verbatim:

> `every creator share of every harvest parks in claimableQuote6 and NOTHING CAN
> EVER CLAIM IT - claim() pays msg.sender and the tracker cannot call it.`

The same premise is the whole argument of the comment block above it at `:240-252`:
*"a reward tracker in the creator slot cannot claim, because `claim()` pays its
caller … There is no path from a tracker to either contract's `claim()`."*

🔴 **`claimableQuote6` IS THE HOOKED LINE — `lib/lines.mjs:513-514` sets
`parkedSel: SEL.claimableQuote6, parkedIsQuote6: true` beside `creatorSource:
"splitter"` — so this branch reaches a splitter carrying this build, and against
that build the sentence is FALSE. Anybody can settle the tracker. And the class it
describes — a contract that can receive but cannot originate a call — is EXACTLY the
beneficiary class `claim(address)` was written for.** The stranding trap the keeper
refuses to spring is the one this change fixes.

**Consequence today: none.** No Portal carrying this build is deployed, the refusal
is conservative (it declines to act rather than acting wrongly), and the message is
still true of the frozen v3 line, which is the `claimableNative18` branch of the same
ternary. **Consequence on the day Portal #5 ships:** the keeper declines a harvest it
no longer needs to decline, and tells its operator, in a red-flagged string, that
money is unrecoverable when it is one permissionless call away.

**Not fixed, deliberately.** Correcting the *behaviour* means deciding what the
keeper should do instead — which is the claim action F-4 says does not exist, and
which this round was told to report rather than build. Correcting only the *string*
would leave a keeper that refuses for a reason it no longer states. Both halves
belong to the same piece of work. **It is a Portal #5 blocker and should be handed
over with F-4 and F-2.**

### 5.2 F-12 — the fork mutation prover

**FIXED: the two mutants that did not compile.** `MW5` and `MW6` both referenced
`taxBps`, an identifier that appears in `src/ArgusV4TaxHook.sol` nine times and is
**prose in every one of them**. The local is `rate`; after the snipe add the
creator's leg is `rate - snipeBps`.

| id | was (did not compile) | now |
|---|---|---|
| MW5 | `fee - (fee * taxBps) / rate` | `fee - (fee * (rate - snipeBps)) / rate` |
| MW6 | `if (taxBps == 0)` | `if (rate - snipeBps == 0)` |

MW6 restores precisely what the source's own comment at `:874-877` forbids: *"the
early return is on the TOTAL rather than on `taxBps`. Testing `taxBps == 0` here
would leave a zero-tax launch with no anti-snipe at all, which is the launch most
worth sniping."* **Measured: 2/2, one red and one held green each** — so the
anti-snipe hook's rounding boundary and its zero-tax early return are graded for the
first time.

**Why nothing caught this:** `make anchors` checks that every anchor occurs exactly
once and every named verdict resolves to a declared test, and **both are true of a
mutant whose replacement text does not compile.** And `prove-hooked-mutants.mjs` was
in no make target, so the harness's own careful `isCompileFailure` distinction — it
does not score a non-compiling mutant as red — was writing the answer to a file
nobody ran.

**FIXED, the discoverability half: `make prove-hooked`.** Deliberately **not** in
`verify` or `verify-full` — it needs an RPC, mutates tracked sources and runs for
hours, while `verify-full` promises 97 seconds and no endpoint; folding it in would
make the pre-PR gate something nobody runs, which is how a gate stops being one. It
depends on `build`, because of the `out/` hazard immediately below. The Makefile
comment at `:283` asserting the tool is "NOT in any make target" was corrected in the
same commit rather than left to be found later — which is the F-8a failure mode, one
file over.

**REPORTED, NOT FIXED — the `out/` hazard.** A test that reads `out/` by literal
path cannot be graded by this prover, which redirects artifacts to `out-mutants/`:
its verdict is whatever the repo's `out/` last contained. There are **27 such reads
across 10 test files**, and the fix is not one line — `foundry.toml:34` grants
`access = "read"` on `./out` only, so redirecting them needs a `foundry.toml` change,
and `foundry.toml` is itself a fingerprinted file in the other mutation harness
(`M6` mutates it). That is a round of its own. Until then, **`forge build` in the
tree before running this prover**, which is what was done here.

**The other four pre-existing failures** (MS5, MR3, MN3, ML7) were not diagnosed.
The audit attributes them to the merge-base and this round did not re-derive that.

### 5.3 F-8 — the two published artifacts

**(a) `ARGUS_INTEGRATION.md` — FIXED.** It told integrators, in bold, *"you cannot
deliver a hooked-line creator's payout for them"* — the exact property this branch
inverted. Unlike a wrong selector, a wrong sentence does not revert. Rewritten, with
the old wording quoted in place rather than deleted so a reader who acted on it can
find the correction, and with the ABI break measured on chain in both directions
against `0x8557DF2c0aa88218e581cD455421D2F52a572854`:

| call | selector | result |
|---|---|---|
| `claim()` | `0x4e71d92d` | reverts `0x969bf728` = `NothingToClaim()` — the function is there |
| `claim(address)` | `0x1e83409a` | reverts with **empty data** — unknown function, no `fallback()` |

The instrument returns typed data where the function exists and nothing where it does
not, so the absence is a measurement. The compiled artifact is the mirror:
`forge inspect … methodIdentifiers` on this tree lists `claim(address) 1e83409a` and
**no `claim()` at all**.

**(b) `ark-web/public/argus-v4.json` — NOT TOUCHED.** It is under `ark-web`. The
generator, `tools/abi-bundle.mjs`, is ours. **Reproduced here:** `--verify` against
live Arc exits **1** and says why —

```
FAIL  ArgusV4HookedSplitter: 17313 bytes compiled, 17436 on chain
FAIL  ArgusV4HookedSplitter: not found on chain: claim(address), event Accrued(address,address,uint256)
```

🟢 **The refusal is correct.** The generator's job is to publish the ABI of what is
on chain, and `claim(address)` is not on chain yet. 🔴 **The consequence is that the
bundle is unmaintainable until a Portal carrying this build is deployed:** stale
against `src/`, unregenerable against chain, and structurally unable to describe two
generations at once, because `tools/abi-bundle.mjs:80-88` carries **one address per
contract name**. The "two generations coexist" work was done inside `FeeClaimCard`
and nowhere else.

⚠️ **The same run reports a pre-existing Portal drift — `17594 bytes compiled, 24324
on chain`, and `event DevBuy(...)` not found. Do not attribute it here:** this branch
changes no Portal source and `forge build --sizes` gives 17,594 on this tree and on
the base.

### 5.4 F-5 — the property table's third row (FIXED)

`claim`'s natspec now carries all three generations and the property the first
writing did not name — *who schedules creator code, and with how much gas*:

| build | who schedules it | gas | on failure |
|---|---|---|---|
| push, `_pushQuote` | a stranger (the crank) | 100,000 stipend | parks |
| claim-only `claim()` | the creator | full | reverts |
| **`claim(address)`** | **a stranger** | **full** | reverts |

Stated there as what it is: a capability against the **creator**, not the protocol,
and the unavoidable price of paying a beneficiary that cannot call — any mechanism
that settles for a creator lets somebody else time it.

### 5.5 F-9 — `CF1` (FIXED)

Its `why` said *"the defect restored: claim pays `msg.sender` again"*, and its edit
rewrote the two reads and the first zeroing while leaving the value call and the
whole token branch paying `account` — a shape that has never existed on this
contract. It graded correctly and described a mutant it was not applying, which costs
a reader auditing coverage from the manifest. **The edit was completed, not the
sentence softened:** all four anchors now move to `msg.sender`, which is the old
`claim()`. `C2` still stays green and is still the control that makes the case mean
something.

---

## 6. NOT OURS — HANDED TO THE CLIENT, NOTHING CHANGED UNDER `ark-web`

All three re-read and confirmed here; no file under `ark-web` was modified.

**F-2 (MEDIUM–HIGH) — the ABI is chosen by an empty hardcoded list.**
`lib/arc.ts:364` is `const DEPLOYED_CLAIM_ONLY_PORTALS: readonly string[] = []`.
`components/FeeClaimCard.tsx:690` sets `claimOnly` from `portalIsClaimOnly(found.portal)`,
and `:930` dispatches the **selector** on that boolean — `splitterClaimOnlyFeeAbi` with
`args: [beneficiary]`, or `splitterFeeAbi` with no args. A Portal carrying this build
and not added to that list (or to `NEXT_PUBLIC_ARGUS_CLAIM_ONLY_PORTALS`) makes the
card send `claim()` to a splitter that has no such function and no `fallback()`. It
reverts, and the same constant simultaneously renders failed-payout copy over a
healthy accrual. **It is correct today only by luck** — the button is hidden while
nothing is parked, so the dispatch first fires in the state immediately after the
first crank.

**F-2a** — the justification for the hardcoded list is now false in the tree.
`lib/fees.ts:94-97` still reads *"NO VIEW CALL answers it — the two builds read the
same across `claimableQuote6`, `claimableToken18` and `claim()`. (The runtime
bytecode does differ; the ABI does not.)"* §5.3 above is a one-call runtime
discriminator, measured on chain in both directions. **This branch created the
discriminator and left the comment asserting that none can exist.**

**F-2b** — `arc.ts:366-377` says the env override *replaces* rather than unions.
Setting it for one Portal silently un-marks every other claim-only Portal.
Pre-existing; the consequence is new, because un-marking now picks the wrong
function rather than the wrong sentence.

**F-3 (MEDIUM) — the dispatch has no test of any kind.** `package.json:11`'s `test`
script enumerates one tools file and then 26 `lib/*.test.ts` paths. Counted here:
**26 test files, all under `lib/`, zero components.** `find ark-web -name
"*FeeClaimCard*"` returns exactly one path — the component itself.

**F-7 (LOW) — a sentence the card can no longer guarantee.** *"The claim reverted on
chain and nothing moved."* is set unconditionally on a reverted receipt at
`FeeClaimCard.tsx:856`, `:956` and `:1021` — **three sites, not the one the audit
cited.** With a permissionless claim, `NothingToClaim` has a second cause: somebody
else settled it between the read and the send. The money did move, in another
transaction, and the card asserts it did not.

⚠️ **F-2, F-4 and R-1 are three halves of one thing and should be handed over
together.** The contract change is done; the front end will call the wrong function
on the new Portal, the keeper has no action at all *and* actively refuses the
harvest for a reason this branch made false, and the UI only ever offers the button
to a wallet the beneficiary class cannot have. **The fix has no caller.**

---

## 7. WHAT THIS ROUND DID NOT DO

- **Changed nothing under `ark-web`,** and nothing in any contract's behaviour. The
  splitter's diff is comments and natspec; its runtime is byte-for-byte the size the
  build round shipped.
- **Deployed nothing, signed nothing, broadcast nothing.** All chain access was
  `cast call` / `cast chain-id` against `https://rpc.arc-scan.org` (5042), plus
  foundry's fork reads.
- **Did not build the keeper claim action** (F-4), as instructed.
- **Did not diagnose the four other pre-existing `prove-hooked-mutants.mjs`
  failures** (MS5, MR3, MN3, ML7), and did not re-derive their attribution to the
  merge-base.
- **Did not fix the 27 literal `out/` reads** (§5.2). Reported with its cost.
- **Did not re-derive F-10 or F-11.** The audit verified both and this round did not
  disturb them.
- **Did not re-derive the audit's zero-address-check byte reconciliation.**
- **Is not an audit.** It fixes what was found. It did not go looking.
