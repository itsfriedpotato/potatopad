# ADVERSARIAL AUDIT — `claim(address account)` on `ArgusV4HookedSplitter`

**Subject:** `feat/splitter-claim-for` @ `7b23ff4`, one commit on top of `origin/arc-chain`
@ `224d608`. **Branch this was written on:** `audit/splitter-claim-for`, cut from
`7b23ff4`. **Nothing was repaired.** Every source file in the subject is
byte-identical to `7b23ff4` at the end of this round; `src/ArgusV4HookedSplitter.sol`
is `sha256 b3598b04ee276ae53dec962cdfa553c7d821d9b4b493dd2b338eb4d52ad241d5`,
re-checked after every transient mutation below.

**Round type.** An adversarial audit. The job was to break the change, not to
confirm it. **No number in `REMEDIATE_SPLITTER_CLAIM_FOR.md` was taken on trust** —
§1 is what this round measured for itself, with the command beside it.

🟢 **THE CHANGE ITSELF SURVIVED EVERY ATTACK I BUILT.** The property it staked
itself on — that `distribute()` still never hands creator code an execution window —
holds under five separate probes, and the omitted zero-address check is dead code
under an enumeration I re-derived from scratch.

🔴 **THE EVIDENCE FOR IT DID NOT.** The reentrancy guard can be removed from
`claim` and **the entire 643-test unit suite stays green** — 52 suites, 0 failed —
provided one other line in the same function is moved at the same time. `test_N6`,
the test the build round names as the one that "decides whether this change is
allowed to exist", is silenced by a second mutation in the function it guards.
That is F-1 and it is the finding of this round.

🟢 **AND THE THREE GAPS THE BUILD ROUND DISCLOSED ARE NOW CLOSED, NOT INHERITED.**
An `ARC_RPC_URL` was available here, so the full fork suite ran (**915/916**, and the
one failure reproduces byte-identically at the merge-base), the full 82-case fork
mutation prover ran (**77/82**, and all five failures reproduce at the merge-base),
and the claim's gas was priced (**+169** execution, against a prediction of "cheaper").

**Verdict, plainly.** `claim(address account)` is the right change, correctly
implemented, on the estate's own shape, and I could not break it. **Do not ship it on
the strength of the test suite alone** — F-1 says that suite would be green over a
splitter with the guard removed — and do not ship Portal #5 without F-2 and F-4,
which are not contract problems and are each the difference between the fix working
and the fix existing.

**Severity legend.** HIGH = would let a wrong build ship green, or moves money.
MEDIUM = breaks a user-facing path or a stated design intent. LOW = misleading,
recoverable.

| id | severity | one line |
|---|---|---|
| **F-1** | **HIGH (instrument)** | Guard off **and** zeroing after the send ⇒ **643/643 green**. `N7` never sees either defence removed; `N6` is masked by an underflow. |
| **F-2** | **MEDIUM–HIGH** | The ABI is chosen by `DEPLOYED_CLAIM_ONLY_PORTALS`, which is `[]`. On Portal #5 the card sends `claim()` to a splitter that has none. |
| **F-3** | **MEDIUM** | That dispatch has **no test of any kind** — `npm test` runs `lib/*` only; no component is covered. |
| **F-4** | **MEDIUM** | The fix's named caller does not exist: `tools/keeper` has **no claim action**, and the UI is gated to a wallet the beneficiary class cannot have. |
| **F-5** | **MEDIUM** | Stranger-scheduled **and** full-gas execution of creator code is new. The two-row property table has a missing third row. |
| **F-6** | **LOW–MEDIUM** | A hostile creator burns **29,066,406** gas of a claimer's 30,000,000 for free. Control: 13,817. |
| **F-7** | **LOW** | "The claim reverted on chain and nothing moved." is now falsifiable — somebody else may have moved it. |
| **F-8** | **LOW–MEDIUM** | Two published integration artifacts still describe `claim()`, and one of them **cannot be regenerated** (exit 1). |
| **F-9** | **INFO** | `CF1` does not restore the defect its `why` names. It grades correctly anyway; the description is wrong. |
| **F-10** | **VERIFIED — no defect** | The omitted zero-address check is dead code. Enumeration re-derived, with a completeness control. |
| **F-11** | **VERIFIED — no defect** | Property 2 holds. Five attacks on the window, all refused, each with the refusal reason measured. |
| **F-12** | **MEDIUM (pre-existing)** | The full 82-case fork mutation prover is **red on `arc-chain`** — 5 failures, 2 of them mutants that do not compile — and it is in **no make target**. |

---

## 1. RE-MEASURED, NOT ACCEPTED

Every row below was produced on this machine, on `7b23ff4`, by the command named.
Where the build round quoted a baseline, I built the baseline myself in a
`git worktree` at `224d608` rather than quoting it.

| gate | build round says | **this round measured** | agree? |
|---|---|---|---|
| splitter runtime | 17,313 / margin 7,263 | **17,313 / 7,263** (`forge build --sizes`) | ✅ |
| baseline splitter | 17,258 / 7,318 | **17,258 / 7,318** (own worktree at `224d608`) ⇒ **+55 B** | ✅ |
| Portal runtime | 17,594 / 6,982, unchanged | **17,594 / 6,982** on both trees | ✅ |
| `make verify` | exit 0 | **exit 0** | ✅ |
| unit tests | 643 pass / 52 suites / 0 failed | **643 pass / 52 suites / 0 failed** | ✅ |
| `make anchors` | 254 anchors / 325 verdicts, all resolve | **254 / 325**, all resolve | ✅ |
| `make census` | 14 contracts / 8 libs / 160 paths / untested 41 / **0 violations** | **identical** | ✅ |
| `make frozen` | 10/10 identical, hook identical to pin `2419510`, both controls fire | **10/10 identical, hook identical, "CONTROL FIRES" printed twice**, exit 0 | ✅ |
| `make verify-full` | exit 0 | **exit 0** (run as its two halves, `verify` then `frozen`) | ✅ |
| `make prove` test lane | 17/17 | **17/17 cases behaved as required**, exit 0, `src/` and `foundry.toml` byte-identical after every case | ✅ |
| `ark-web` typecheck | exit 0 | **exit 0** | ✅ |
| `ark-web` tests | 865 tests, 843 pass, 0 fail, 22 skipped | **865 / 843 / 0 / 22** | ✅ |

⚠️ **`ark-web/node_modules` is absent from a fresh checkout**, so the two front-end
rows required an `npm ci` (580 packages) before they could be measured at all. The
build round's front-end numbers were reproducible; they were not *reproducible as
checked out*, and a reviewer who does not install will be reading testimony.

⚠️ **`forge build --sizes` exits 1 on this tree and it is not this branch.** One
contract exceeds EIP-170: `IdentityPortal` at 24,783 B, declared in
`test/PortalHookBlobIdentity.t.sol:48`, a test harness this branch does not touch.
No `src/` contract is over. Read `--sizes`' exit code accordingly.

---

## 2. WHAT THE BUILD ROUND DID NOT RUN — AND I DID

`REMEDIATE_SPLITTER_CLAIM_FOR.md` §5 discloses three gaps — no fork test run, no
`prove-hooked-mutants.mjs`, no gas price. **An `ARC_RPC_URL` was available here**
(`https://rpc.arc-scan.org`, `eth_chainId` → `0x13b2` = 5042, head `0x13138ea`), so
**all three are now closed by measurement**, and one of them turned up a red gate
nobody has been running.

### 2.1 The three edited fork files — RUN, and green

`forge test --match-path "test/fork/{MeasureInKindStranding,ArgusV4HookedSurface,ArgusV4HookedLine}.t.sol" -j 4`

**23 suites, 105 tests, 0 failed.** Including the four this branch renamed or re-aimed:

```
[PASS] test_W5_aParkedPayoutIsClaimableForItsOwnerAndByNobodyElse
[PASS] test_F1_aCreatorContractThatCannotReceiveNativeLosesItPermanently
[PASS] test_F2_aReceivableContractCreatorIsNotPaidByTheCrank
[PASS] test_F2b_control_aContractCreatorThatCanCallClaimsItOut
```

🟢 **`test_F2b` is the one that matters here.** §3.1 of the build round records
that `abi.encodeWithSelector` is variadic, so the un-fixed call site would have
compiled and produced four bytes with no argument — a runtime failure the compiler
could not see, in a file that could not be run. **It was fixed, and it now passes
against a live fork.** The inference was right and it is no longer an inference.

### 2.2 The FULL fork suite — RUN, and one failure that is not this branch's

`make test-fork` (`-j 4`, warm cache): **181 suites, 916 tests, 915 passed, 1 failed.**

```
[FAIL: the refusal got expensive - re-measure before quoting it: 2123843 >= 2000000]
  test_V3_whatTheRefusalCostsAndWhichSelectorComesBack()
  test/fork/AuditV4HookedPortal.t.sol
```

**Measured at the merge-base too.** The same test in a `git worktree` at `224d608`
fails with **the identical figure, 2,123,843**. So:

- the failure is **pre-existing at the merge-base**. Its commit on `arc-chain` is
  `c74c213` (#41), *"Half the refusal is the hook's bytecode, and the bound it fails
  was a round number"*, so it looks knowingly merged — but I measured only at
  `224d608` and did **not** bisect, so read that as the commit message's claim, not
  as mine;
- this branch moves that number by **exactly 0 gas**;
- `make test-fork` is **red on `arc-chain` today**, which the build round could not
  have known because it had no endpoint — and which means "no fork test was run"
  concealed a red suite rather than an unknown one.

⇒ **This branch introduces zero fork failures.**

### 2.3 `prove-hooked-mutants.mjs` — MS8 scored

`node tools/hooked-line/prove-hooked-mutants.mjs --only=MS8`

```
[MS8] claim reads the CREATOR's parked balance rather than the ACCOUNT it was asked for
  ok - 1 red, 1 held green
FINAL: git reports no tracked file modified.
1/1 cases proved the guard (SUBSET of 82: MS8)
```

MS8 is the only case whose **edit** this branch re-anchored, and it is now **scored,
not merely re-aimed**. (`MS5`'s `mustPass` was also updated, for the `test_W5`
rename; MS5 is one of the pre-existing failures in §2.4 and it fails at the
merge-base under its old name too, so the rename is not the cause.)

### 2.4 The FULL 82-case `prove-hooked-mutants.mjs` — RUN, and it is RED on `arc-chain`

Run to completion in a `git worktree` at `7b23ff4` (≈2 h): **76/82 cases proved the
guard, exit 1.**

| case | verdict |
|---|---|
| MS5 | WEAK: `test_W6_aSecondCrankDoesNotRepaySomebodyElsesParkedMoney` did not fail |
| MR3 | WEAK: `test_D9_aBurnOnlyLaunchCannotHaveItsQuoteLegAbsorbedByTheTreasury` did not fail |
| MW5 | **DID NOT COMPILE** — `Error (7576): Undeclared identifier` at `src/ArgusV4TaxHook.sol:942:63` |
| MW6 | **DID NOT COMPILE** — same, at `src/ArgusV4TaxHook.sol:920:13` |
| MN3 | WEAK: `test_B7_stoppingOneSpacingShortDoesNotLatchAndReachingItDoes` did not stay green |
| ML7 | WEAK: `test_W1_theLockersExternalSurfaceIsExactlyThirteenFunctions` did not stay green |

🔴 **FIVE OF THE SIX REPRODUCE IDENTICALLY AT THE MERGE-BASE.** The same six cases
run in a second worktree at `224d608` give `1/6`, failing on MS5, MR3, MW5, MW6 and
MN3 with the same messages and the same two compiler line numbers. **None of them
touches `claim`, `_accrueQuote` or `_pushQuote`;** they are on the netting split, the
treasury absorption, the tax hook and the bond latch. ⇒ **pre-existing on
`arc-chain`, not this branch's.**

⚠️ **THE SIXTH — ML7 — WAS MY INSTRUMENT, NOT THE BRANCH, AND I RECORD IT BECAUSE I
NEARLY REPORTED IT AS A REGRESSION.** It failed twice on the branch and passed at the
merge-base, which is exactly the shape of a real regression. It is not.
`test_W1` reads `vm.readFile("out/ArgusV4HookedLocker.sol/…json")` — the literal path
`out/` — while the prover redirects artifacts with `FOUNDRY_OUT=out-mutants`
(`prove-hooked-mutants.mjs:170`). My branch worktree had never been plainly built, so
`out/` did not exist and the read reverted; my baseline worktree had been built for
the size comparison in §1, so it did. Running `forge build` in the branch worktree
and re-running `--only=ML7` gives `ok - 1 red, 1 held green`. ⇒ **effectively 77/82,
and every remaining failure is pre-existing.**

🔴 **TWO THINGS FALL OUT OF THAT, AND BOTH OUTLIVE THIS BRANCH.**

1. **`prove-hooked-mutants.mjs` has been red on `arc-chain` and nobody knew**, because
   it is in **no make target** — the same class the Makefile's `frozen` comment
   already documents in as many words: *"AN UNRUN GATE IS NOT A GATE, AND ITS PIN WILL
   ALWAYS BE STALE."* Two of the six are malformed mutants that cannot compile, which
   is the strictly worse case: the harness is careful enough to distinguish a
   non-compiling mutant from a weak test, so the information was there to be read and
   nothing read it.
2. **A test that reads `out/` by literal path cannot be honestly graded by this
   prover.** Under `FOUNDRY_OUT=out-mutants` such a test asserts against a *different
   tree* from the one under mutation — its verdict is whatever the repo's `out/` last
   contained. `test_W1` is one; its own in-test control (the same matcher finding
   `claim` and `distribute` on the splitter) is read from that same stale directory,
   so the control cannot detect the problem either. On this branch the two directories
   differ in exactly the contract that control reads.

### 2.5 The gas price of the change — MEASURED, and the prediction was half wrong

`MEASURE_CREATOR_CLAIM_REACHABILITY.md` §9: *"It should be cheaper than `claim()` by
one `CALLER` and dearer by one calldata word; nobody measured it."*

Same fixture, same crank, `gasleft()` either side of the call, EOA creator:

| build | claim execution gas |
|---|---|
| `224d608` `claim()` | **38,295** |
| `7b23ff4` `claim(address)` | **38,464** |

**+169 gas of execution — dearer, not cheaper.** On top of that the transaction pays
for the extra word: an address is 12 zero bytes and 20 non-zero, so 12×4 + 20×16 =
**368 gas of calldata**, giving ≈ **+537 gas per claim** end to end. (The 368 is
arithmetic from the EVM's calldata schedule, not a measurement; the 169 is measured.)

### 2.6 The ABI break, confirmed against the live chain

`cast call` against `0x8557DF2c0aa88218e581cD455421D2F52a572854`, the address the
live launch Portal's `splitterImpl()` returns:

| call | result |
|---|---|
| `claim()` → `0x4e71d92d` | reverts **`0x969bf728`** = `NothingToClaim()` — **the function exists** |
| `claim(address)` → `0x1e83409a` | reverts with **empty data** — unknown function, no `fallback()` |

And the mirror, from the artifacts (`forge inspect … methodIdentifiers`):

```
224d608   claim()          4e71d92d
7b23ff4   claim(address)   1e83409a      ← claim() is GONE
```

🟢 So §1.3's "the ABI break fails LOUD" is confirmed **in both directions**, on chain
in one and in the compiled artifact in the other. Nothing silently no-ops. What
that argument does not cover is a *document*, which is F-8.

---

## 3. F-1 — THE GUARD CAN COME OFF AND THE WHOLE SUITE STAYS GREEN

**HIGH, and it is a defect in the evidence rather than in the contract.**

### 3.1 What was mutated

Four transient mutations of `src/ArgusV4HookedSplitter.sol`, applied by an
audit-side harness independent of `tools/remediate-v4-token/prove-tests-go-red.mjs`,
each verified by `sha256` to have been restored. (A fifth, **AX3**, is used in §4.)

| id | mutation |
|---|---|
| **AX2** | the credit zeroed **after** the send. Guard kept. |
| **AX4** | `nonReentrant` removed. Zeroing kept before the send. (= the build's CF3.) |
| **AX1** | **both** — guard removed **and** zeroing after the send. |
| AX5 | AX1, plus `accountedQuote6 -= amountUsdc6` deleted entirely. |

### 3.2 What the suite says

| mutation | `make test` (unit lane) |
|---|---|
| pristine | 643 pass / 0 fail |
| AX2 | **643 pass / 0 fail** |
| AX4 (= CF3) | N6 red — 1 fail |
| **AX1** | 🔴 **643 pass / 52 suites / 0 fail** |
| AX5 | 5 fail — four naming the **accounting release**, one naming a crank's accrual; **none naming a double payment** |

🔴 **AX1 IS THE FINDING. THE REENTRANCY GUARD IS OFF `claim` AND `make verify`'S
ENTIRE TEST LANE IS GREEN.**

### 3.3 Why — measured, not reasoned

A probe re-entered `distribute()` from inside the payout callback under each build
and recorded the revert data:

| build | `distribute()` from the payout callback | revert data |
|---|---|---|
| pristine | **refused** | `0x3ee5aeb5` = `ReentrancyGuardReentrantCall()` |
| AX4 / CF3 — guard off | 🔴 **SUCCEEDS** | — (the window is genuinely open; `test_N6` correctly goes red) |
| **AX1** — guard off *and* zero-after | **refused** | `0x4e487b71…0011` = **Panic 0x11, arithmetic underflow** |

Moving the zeroing after the send leaves `accountedQuote6` stale while the native
balance has already fallen, so `_readPool`'s `c.quote6 = balanceOf(quoteAsset) -
accountedQuote6` (`:803`) underflows and `distribute()` reverts for an unrelated
reason. **The second mutation silences the first one's detector.** `test_N6` sees
"distribute refused" and cannot tell a guard from an underflow.

### 3.4 And `test_N7` never sees either defence removed

`test_N7`'s own `@dev` reads: *"Two independent defences, one test that can see
either of them removed."* Measured:

| mutation | `test_N7` |
|---|---|
| AX4 / CF3 — the guard removed | **GREEN** (the build round reports this itself) |
| AX2 — the ordering removed | **GREEN** |
| AX1 — **both** removed | **GREEN** |
| AX5 — both, plus the accounting release | RED, on `"the accounting was not released exactly once"` — **not on a balance** |

**It can see neither, individually or together.** The build round explains CF3's
green as *"the two reentrancy tests are graded against DIFFERENT defences … N7
against the zero-before-send ordering"*. The first half is right about why CF3 in
isolation leaves N7 green. The conclusion is wrong: N7 is graded against **neither**
of the two defences it names.

**The root cause is the fixture, and it is measurable.** A probe on the pristine
tree asserts it:

```
splitter balance:        900000000000000000000
one payout would cost:   900000000000000000000     ← EXACTLY one payout
```

`_cranked()` deals 1,000e18, the treasury is pushed 100e18 and the creator accrues
900e6, so the splitter is left holding **exactly** what one claim will send. A
second send therefore fails on balance whatever the guard and the ordering do.
`assertFalse(re.succeeded())` is satisfied by an empty splitter, not by a defence.

🔴 **PRODUCTION SPLITTERS ARE NOT IN THAT STATE.** `pendingPrincipalQuote6`, the
treasury's own parked balance and any revenue arrived since the last crank all sit
in the same native balance. Over-fund the same fixture by one payout and the drain
is real: under AX5 the recipient receives **1,800e18 against a 900e6 credit** —
2× — while `test_N7`'s **balance** assertion stays green. N7 does go red under AX5,
but on `accountedQuote6`; no assertion anywhere in the tree ever observes a double
payment.

🟢 **AND THERE IS AN UNNAMED THIRD DEFENCE, WHICH IS THE ONE THAT ACTUALLY HOLDS.**
Under AX1 over-funded, the drain does not happen: the second decrement of
`accountedQuote6` underflows and reverts the whole claim (Panic 0x11). So the line
that stops a double-drain when both *named* defences are gone is
`accountedQuote6 -= amountUsdc6`, which the natspec, the report and `CF5` all
describe purely as accounting. It is load-bearing for reentrancy and nothing says so.

### 3.5 What this does and does not mean

- **The shipped contract is correct.** Every mutation above is a mutation; none of
  this is a defect in `7b23ff4`.
- **The shipped contract's guard is unfalsifiable by the shipped suite** once any
  second edit lands in `claim`. A future round that touches this function has a
  green 643-test suite that is not evidence.
- The build round's own standard — *"If that mutant had not gone red, this change
  would be wrong"* — is met by CF3 alone and is **not** met by the pair.

**Not repaired here.** The remediation shape is one line of fixture (`vm.deal` the
splitter above one payout in N6/N7) plus one mutant (`AX1`) in
`prove-tests-go-red.mjs`. Both belong to a remediation round.

---

## 4. THE THING IT MADE PERMISSIONLESS

### F-4 (MEDIUM) — the fix's designated caller does not exist

The contract's own natspec says *"ANYBODY can settle a creator that cannot call —
**the keeper that already cranks {distribute} included**"*, and
`FeeClaimCard.claimParked` justifies leaving the `isCreator` gate alone with
*"the caller that matters is the keeper, not a passer-by."*

**Measured.** `tools/keeper/lib/plan.mjs` emits exactly five action kinds:

```
creator-route (:155)   collect (:338)   distribute (:442)
syncDeposit (:663)     splitter-distribute (:773)
```

There is **no claim action anywhere in `tools/keeper`.** Combined with
`claimParkedButton`'s `account.toLowerCase() !== creator.toLowerCase() ⇒ hidden`,
and with the fact that the beneficiary class the change exists for is *by
definition* unable to originate a transaction and therefore unable to connect a
wallet:

🔴 **On the day Portal #5 ships, the set of parties that will settle a
can't-originate creator is empty** unless a human is told to do it by hand. The
contract change is right; its delivery mechanism is unbuilt, and it is not on the
build round's "what this round did not do" list.

### F-5 (MEDIUM) — the property table is missing a row

The build's table has two rows. Here is the third, across all three generations:

| build | who schedules creator code | gas forwarded to it | on failure |
|---|---|---|---|
| push (`_pushQuote`) | a stranger (the crank) | **100,000** (`PUSH_GAS_STIPEND`, `:332`, used `:1836`) | parks, never reverts |
| claim-only `claim()` | **the creator itself** | full | reverts |
| **`claim(address)`** | **a stranger** | **full** | reverts |

🔴 **Stranger-scheduled AND full-gas is a combination neither prior build had.**
Property 2 — no window inside `distribute()` — genuinely survives (§6). But what
was given up is not only *"who schedules the withdrawal"*; it is *"who decides when
creator code runs, and with how much gas"*. For a creator contract whose `receive()`
does anything price-sensitive — an auto-swap, an internal mark, a 4337 paymaster
top-up — an attacker now picks the block and can wrap it in their own transaction.
That capability is against the **creator**, not the protocol, and it did not exist
in either predecessor.

### F-6 (LOW–MEDIUM) — a hostile creator burns the claimer's whole gas budget, free

Full gas + permissionless + reverting compose into a griefing vector against the
altruistic caller the change depends on. Measured, with a control in the same run:

```
GAS BURNED BY THE CLAIMER:  29,066,406     (of a 30,000,000 budget; claim reverts)
CONTROL GAS:                     13,817     (an ordinary receive-only creator, claim succeeds)
```

Ratio **2,100×**, and the cost to the creator is **zero**. Under the push the same
creator cost the crank ≤100,000 gas and the payment **parked**; under self-service
`claim()` the only party it could grief was itself. This belongs in the design of
the keeper action F-4 says is missing: a keeper that retries such a creator burns
its entire per-transaction budget every time.

### Attacked and found nothing — stated so it is not re-derived

- **Redirection.** The money can only reach `account`; the caller cannot take a wei.
  `test_N1` asserts it, MS8 grades it on a fork, and my AX3 (pay `msg.sender` while
  reading `account` — the theft direction) goes **red on 9 tests**, all naming the
  balance. Coverage is real.
- **Indexers.** `ark-web/lib/payouts.ts:423` filters `topics: [[PAID, CLAIMED],
  topicFor(who)]` — topic1 is the **beneficiary**, which permissionless does not
  change. Lifetime totals stay correct. ⚠️ Its doc at `:17` still says *"`claim()`
  later emits {Claimed} when **the owner** withdraws it"*, which is now false as
  prose; the arithmetic is not.
- **`Claimed` as a liveness signal.** Nothing in the tree uses it that way today,
  but note that "the creator claimed, so the creator is alive" is now forgeable by
  a stranger for the price of gas.
- **Forced settlement as a grief.** The caller pays; the money can only go to the
  named account; a failed transfer reverts and moves nothing. No mechanism found.
- **Tax/accounting.** Constructive receipt is now timed by a third party. Not a code
  issue; it is a real consequence for a creator with a fiscal year-end, and it is
  irreversible per payout.
- **The treasury.** Its parked balance is now permissionlessly settleable too — an
  improvement, unmentioned in the report, and with no control on the card (the
  button is `isCreator`-gated, so a treasury operator never sees it).

---

## 5. THE REPLACE — WHAT BREAKS FOR A CALLER EXPECTING THE OLD ABI

### F-2 (MEDIUM–HIGH) — the ABI is chosen by an empty hardcoded list

`FeeClaimCard.tsx:690` sets `claimOnly: found.hooked !== null &&
portalIsClaimOnly(found.portal)`, and `arc.ts:364` sets
`DEPLOYED_CLAIM_ONLY_PORTALS: readonly string[] = []`. `claimParked` then dispatches
the **selector** on that boolean.

`arc.ts:382-388` justifies the default: *"**FALSE IS THE SAFE ANSWER** and it is what
an unknown Portal gets. A launch on a Portal nobody listed keeps the failure copy …
the opposite default would apply the healthy reading to a genuinely stranded
balance."*

🔴 **That reasoning was written when the flag chose a SENTENCE. It now chooses a
FUNCTION, and in that second job the same default is wrong.** A Portal #5 carrying
this build, not added to the list (or not named in
`NEXT_PUBLIC_ARGUS_CLAIM_ONLY_PORTALS`), makes the card send `claim()` — selector
`0x4e71d92d` — to a splitter that has no such function and no `fallback()`. It
reverts. **The creator's only withdrawal control on the site is dead**, and the same
un-updated constant simultaneously renders the failed-payout copy over a healthy
accrual. One constant, two failures, where before there was one.

**On the state the brief names — a Portal #5 vault before its first crank — the
dispatch is correct, and by luck rather than design.** `claimParkedButton` returns
`hidden` while `(parkedNative18 ?? 0n) <= 0n && (parkedToken18 ?? 0n) <= 0n`, so
with nothing parked the button never renders and the dispatch never runs. It is
wrong in the *first* state where it can fire: immediately after the first crank.

**F-2a — the justification for the allowlist is now false in the tree.**
`fees.ts:94-97` still reads:

> *"The claim-only splitter adds one event and one private function and no public
> getter, so **NO VIEW CALL answers it** — the two builds read the same across
> `claimableQuote6`, `claimableToken18` and **`claim()`**. (The runtime bytecode does
> differ; the ABI does not.)"*

This branch made the ABI differ. §2.6 above is a one-call runtime discriminator,
measured on chain in both directions. The branch created the discriminator and left
the comment asserting that none can exist — and that comment is the whole reason the
allowlist is hardcoded.

**F-2b — the env override REPLACES rather than unions** (`arc.ts:366-377`, and it
says so). Setting `NEXT_PUBLIC_ARGUS_CLAIM_ONLY_PORTALS` for Portal #5 silently
un-marks every other claim-only Portal. Pre-existing; the consequence is new,
because un-marking now picks the wrong function rather than the wrong sentence.

### F-3 (MEDIUM) — the dispatch is untested

`ark-web/package.json:11`'s `test` script enumerates one tools file
(`../contracts-ark/tools/tools.test.mjs`) and then **`lib/*` and nothing else**. No
component is in it, and `find ark-web -name "*FeeClaimCard*"` returns exactly one
path — the component itself. There is no test for it anywhere in the tree. So the branch's
single most consequential front-end line — the one that decides which selector goes
on chain — is covered by `tsc` and by nothing else, and `tsc` cannot see that the
`false` branch targets a function that does not exist on the contract it is aimed at.

The build round identified this exact failure class in its own comment — *"a dispatch
that turns on whether an array is empty is a silent wrong-function call the day
somebody makes the argument optional"* — chose the right structure to prevent it
(two `parseAbi` constants), and then shipped the structure with no test.
`lib/fees.test.ts` covers `claimOnly`'s effect on **copy** (`parkedNote`, `payout`)
and nothing on its effect on **calldata**.

### F-8 (LOW–MEDIUM) — two published artifacts still describe `claim()`

**(a) `ARGUS_INTEGRATION.md:523-525`**, the document written for people building
their own calls:

> *"On the hooked line `claim()` takes **no arguments and pays `msg.sender` only**. …
> This inverts the v3 line's `claim(address)`, which is permissionless and pays its
> named account: **you cannot deliver a hooked-line creator's payout for them.**"*

That last clause, in bold, is precisely the property this branch inverted. The file
is untouched by the branch. Unlike a wrong selector, a wrong sentence does not
revert: an integrator reads it and makes a product decision.

**(b) `ark-web/public/argus-v4.json`**, served at `/argus-v4.json` and linked from
the site's own `/docs` page, publishes `ArgusV4HookedSplitter.claim` with
`inputs: []`, `generatedAt 2026-09-07`. Regenerating it on this branch **fails**:

```
$ node tools/abi-bundle.mjs --out <scratch> --verify        →  exit 1
FAIL  ArgusV4HookedSplitter: 17313 bytes compiled, 17436 on chain
FAIL  ArgusV4HookedSplitter: not found on chain: claim(address), event Accrued(address,address,uint256)
```

🟢 The refusal is **correct** — the generator's job is to publish the ABI of what is
on chain. 🔴 The consequence is that the bundle is now unmaintainable: stale against
`src/`, unregenerable against chain, and structurally unable to describe two
generations at once because `tools/abi-bundle.mjs:85` carries **one address per
contract name**. The "two generations coexist" work was done inside `FeeClaimCard`
and nowhere else.

⚠️ **Context, not this branch's:** the same run reports a pre-existing drift on the
Portal — `17594 bytes compiled, 24324 on chain`, and `event DevBuy(...)` not found.
This branch changes no Portal source and its runtime is byte-identical at 17,594 on
both trees. Do not attribute it here.

### F-7 (LOW) — a sentence the card can no longer guarantee

`FeeClaimCard.tsx:955-958` sets, unconditionally on a reverted receipt:

> `"The claim reverted on chain and nothing moved."`

With a permissionless claim, `NothingToClaim` has a **second** cause: somebody else
settled it between the read and the send — a plain race, or a deliberate front-run of
the creator's own transaction. In that case the money **did** move, in another
transaction, and the card asserts it did not. Before this branch that sentence was
true by construction on the splitter path, because only the creator could move it.
This is on the one card whose stated job is *"keeping those two piles apart in a
reader's head."*

### The mechanical breakage, enumerated

Every consumer of the splitter's `claim` in the tree, and what it does now:

| consumer | before | after |
|---|---|---|
| `FeeClaimCard` `claimOnly=true` | n/a | `claim(address)` with `view.creator` — **correct**, and correctly *not* the connected `account` |
| `FeeClaimCard` `claimOnly=false` | `claim()` | `claim()` — correct against the 4 live splitters, **reverts against Portal #5** (F-2) |
| `test/fork` × 3 files | `claim()` | updated; **all 105 tests pass on a live fork** (§2.1) |
| `test/unit` × 2 files | `claim()` | updated; 643 green |
| `tools/hooked-line/mutants.json` MS8 | anchored on `msg.sender` | re-anchored **and now scored** (§2.3) |
| `tools/keeper` | — | — (no claim action; F-4) |
| `ark-web/lib/payouts.ts` | topic1 filter | unchanged and still correct |
| `ARGUS_INTEGRATION.md` | `claim()` | **not updated** (F-8a) |
| `ark-web/public/argus-v4.json` | `claim()` | **not updated, and cannot be** (F-8b) |
| `argus-abi.json` (root) | v3 line only | unaffected — it carries no hooked contract |

---

## 6. F-11 — THE WINDOW: FIVE ATTACKS, ALL REFUSED

The build stakes the change on property 2: `distribute()` never hands untrusted
creator code an execution window, and in particular never inside the 79,679-gas
`unlock`/`swap`/`settle` round trip between the `sqrtPriceX96` snapshot and the
liquidity add sized against it. I tried to reopen it five ways.

| # | attack | measured outcome |
|---|---|---|
| 1 | re-enter `distribute()` from the payout callback | refused, `0x3ee5aeb5` = `ReentrancyGuardReentrantCall()`. **And the guard is real**: removing it (CF3/AX4) makes the same call **SUCCEED**, so this is a measurement of the guard, not of a sleeping fixture. |
| 2 | re-enter `claim` from the payout callback | refused by the guard; and independently by the zero-before-send (AX4 alone: the re-entrant read is 0 ⇒ `NothingToClaim`). |
| 3 | reach `unlockCallback` from the payout callback — **the only path that makes the splitter the v4 `sender` and therefore tax-exempt** (`ArgusV4TaxHook.sol:905`, `if (sender != portal && sender != splitter)`) | refused, **`0xae18210a` = `NotPoolManager()`**. The first of the two locks fires; `_unlocking` (`:1473`) is behind it and was never reached. |
| 4 | order a stranger's `claim` **between two cranks** | the second crank's figures are **identical** with and without it (1,000e6 both), and value is conserved (`B.claimable×1e12 + creator.balance == 1800e6×1e12`). |
| 5 | `claim(); distribute()` vs `distribute(); claim()` **inside one transaction** | **identical** (1,000e6 both). |

The arithmetic behind 4 and 5, for the reader who wants the reason and not just the
number: `claim` reduces the splitter's native balance and `accountedQuote6` by the
same 1e12-scaled amount, and `:803` reads their **difference**. A claim is
crank-neutral by construction.

**Also checked, and not a route back in:** `ArgusV4HookedLocker.collect()` (`:386`)
forwards to the splitter and never calls `distribute()`; `addLiquidity` (`:546`) is
`msg.sender != splitter ⇒ NotSplitter`. On the splitter itself the only functions
outside the shared guard are `initialize` (one-shot behind `AlreadyInitialized`),
`bindRange` (Portal-only, one-shot) and `unlockCallback` (attack 3).

🟢 **Property 2 holds. The build is right about the thing it staked the change on.**
F-1 is a statement about the *evidence*, not about this.

---

## 6.1 F-12 — THE FORK MUTATION PROVER IS RED, AND IT IS IN NO MAKE TARGET

**MEDIUM, pre-existing, not this branch's — recorded because this round is the first
time anybody ran it and because it is on the critical path for the next one.**

Full detail and the merge-base attribution are in §2.4. The short form:
`node tools/hooked-line/prove-hooked-mutants.mjs` scores **77 of 82** on `7b23ff4`,
and the same five failures reproduce at `224d608`. Two of them — MW5 and MW6 — are
mutants that **do not compile** (`src/ArgusV4TaxHook.sol:942:63` and `:920:13`), which
means the anti-snipe hook's rounding boundary and its zero-tax early return have been
graded by nothing at all. `make anchors` cannot see this: it checks that every anchor
occurs exactly once and that every named verdict resolves to a declared test, and both
of those are true of a mutant whose *replacement text* no longer compiles.

⚠️ **And a note for whoever fixes it:** a test that reads `out/` by literal path
(`test_W1`) is not gradable by this prover at all, because the prover redirects
artifacts to `out-mutants/`. Fix the five, and fix that, before treating a green run
as evidence.

---

## 7. F-10 — THE OMITTED ZERO-ADDRESS CHECK, ENUMERATED FROM SCRATCH

The build says the check is dead code because `initialize` rejects a zero `creator`
and `treasury` and those are the only two addresses either mapping can credit. **I
re-derived the enumeration rather than reading theirs.**

**Every write to `claimableQuote6`, all three:**

| site | context |
|---|---|
| `:1840` | `_pushQuote(to, …)`, the park-on-failure branch |
| `:1913` | `_accrueQuote(to, …)` |
| `:2029` | `claim`'s own zeroing |

**Every call site of the two functions that can credit:**

```
_pushQuote  : ONE   — _pushQuote(treasury, cut)        :1134
_accrueQuote: ONE   — _accrueQuote(creator, forNamed)  :1611
```

**`claimableToken18`:** written at `:1925` (`_pushToken`'s park branch) and `:2041`
(claim's zeroing). `_pushToken` has **zero** call sites, so that mapping is provably
always zero and claim's second branch is unreachable — which the measurement round
already established at §6 and which this round did not disturb.

**`creator` and `treasury`:** one write each, both in `initialize`, both behind
`if (_initialized) revert AlreadyInitialized()` (`:660`), and `:663-669` rejects a
zero value for both. No setter, no `owner`, no proxy above (`splitterImpl` is
`immutable` on the Portal).

**Is the enumeration complete?** The failure mode for an enumeration like this is a
write the grep cannot see. Counted on `src/ArgusV4HookedSplitter.sol`:

```
delegatecall 0   selfdestruct 0   sstore 0   fallback 0   upgradeTo 0   _authorizeUpgrade 0
assembly     2   — :2105 `sar(128, delta)` and :2111 `signextend(15, delta)`, pure, no storage
```

🟢 **POSITIVE CONTROL, same greps across all of `src/`:** 7 `delegatecall`, 1
`selfdestruct`, 19 `fallback`. The instrument finds these constructs where they
exist, so their absence in this file is a measurement rather than a hopeful grep.

⇒ **The credited set is exactly `{creator, treasury}`, both non-zero.**
`claim(address(0))` is unreachable as anything but an empty account and already
reverts `NothingToClaim`. **The build's claim is correct and the check is dead code.**

⚠️ **One number I did not re-derive:** the 39-byte reconciliation with the
measurement round's `+94`/`+574` (i.e. that adding the check builds at 17,352). I did
not rebuild that variant, so that figure remains the build round's, not mine.

---

## 8. F-9 — `CF1` DOES NOT RESTORE THE DEFECT ITS `why` NAMES

**Informational. The case grades correctly; the description is wrong.**

`CF1`'s `why` is *"THE DEFECT RESTORED: claim pays `msg.sender` again."* Its edit
rewrites the two reads and the first zeroing to `msg.sender` and **leaves the value
call paying `account`**, and leaves the whole token branch on `account`. The
resulting function is not the old `claim()`; it is *read-and-zero the caller's
balance, pay the argument* — a shape that has never existed on this contract.

It grades correctly for every test it lists, and my own 17/17 run confirms each:
the stranger's read is empty, so `NothingToClaim` fires before the payment line is
reached (hence `mustSay: ["NothingToClaim"]`), and `test_C2` — where
`msg.sender == account` — is genuinely unaffected and stays green. **So `C2` is a
valid control and the build's §2 argument about it holds.**

The cost is to a reader auditing coverage from the manifest, who would conclude the
pre-fix behaviour is under test. It is not; a different mutation is. The pre-fix
behaviour proper — pay `msg.sender` while reading `account` — I applied as **AX3**
and it goes **red on 9 tests**, all naming the balance
(`"the creator was not paid 1e12x the 6dp figure: 0 != 900000000000000000000"`), so
the coverage exists. It simply is not what `CF1` is.

---

## 9. WHAT THIS ROUND DID NOT DO

- **Repaired nothing.** No source, test, tool or front-end file was changed. The
  five probe suites written for §2.5, §3, §4 and §6 were run and then **deleted**;
  Appendix A describes each one completely enough to rebuild, and `git status` was
  clean before and after every run recorded here.
- **Deployed nothing, signed nothing, broadcast nothing.** All chain access was
  `eth_call` / `eth_chainId` / `eth_blockNumber` against `https://rpc.arc-scan.org`,
  plus foundry's fork reads.
- **Did not re-derive the 39-byte zero-address-check reconciliation** (§7).
- **Did not diagnose the five pre-existing `prove-hooked-mutants.mjs` failures.**
  They were run, attributed to the merge-base, and left there (§2.4). MS5, MR3 and
  MN3 are weak-test verdicts on the netting, the treasury absorption and the bond
  latch; MW5 and MW6 are malformed mutants. All five want a round of their own.
- **Did not audit the ordering census or the frozen gate themselves**, only ran them.
- **Did not evaluate whether the `isCreator` gate should be loosened.** That is the
  product decision the build round deliberately left open, and F-4 is about a
  missing keeper action rather than about that gate.

---

## Appendix A — the probes

Five throwaway suites were used and then deleted. Each was run against the pristine
tree and, where the case called for it, against transient mutations applied by a
`sha256`-verified harness. All of them import their fixtures (`QuoteView`,
`FakeToken`, `FakeStateView`, `FakeLocker`, `ReceiveOnly`) from
`test/unit/ArgusV4HookedSplitterCreatorClaim.t.sol` and stand the splitter up the
same way `_cranked()` does there: `_priceAbove` (tick 1000), `treasuryBps` 1000,
allocation `[10000, 0, 0, 0]`, `vm.deal(splitter, 1000e18)`, one `distribute()`.

- **P1 / P2** — `AuditClaimForProbe`: a `OnceReenterer` that re-enters exactly once
  (so recursion terminates on its own rather than on the splitter's balance), with
  the splitter **over-funded** by one payout in P1 and left at the suite's own
  funding in P2. P2 is what measures that `_cranked()` leaves exactly one payout.
- **P3** — `UnlockProbe`: calls `unlockCallback(abi.encode(true, 1, 1))` from inside
  the payout callback and records the revert data.
- **G1** — `AuditClaimGasProbe` (§2.5): one `gasleft()` either side of the claim, with
  an EOA creator, compiled once against `7b23ff4` as `s.claim(CREATOR)` and once in a
  worktree at `224d608` as `s.claim()`.
- **P4 / P5** — `AuditClaimOrderProbe`: a claim between two cranks, and both orders
  of `claim`/`distribute` inside one transaction via a `Batcher`.
- **P6** — `AuditGasGriefProbe`: a `GasBurner` creator whose `receive()` spins
  `while (gasleft() > 5_000) x = x + 1;` then reverts, with a `ReceiveOnly` control.
- **P7** — `AuditN6MaskProbe`: a `DistReenterer` that calls `distribute()` from the
  payout callback and records the revert data, run against pristine / CF3 / AX1.

The mutation harness is the four anchors quoted in §3.1 applied with `String.replace`
after asserting each occurs exactly once, restored and `sha256`-verified after every
case. `git status` was clean before and after every run in this document.

