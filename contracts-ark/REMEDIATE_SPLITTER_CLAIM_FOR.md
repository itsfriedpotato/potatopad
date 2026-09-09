# BUILD — `claim(address account)` on `ArgusV4HookedSplitter`

**Branch:** `feat/splitter-claim-for`, cut from `origin/arc-chain` at **`224d608`**
("The frozen gate was red for four commits because nothing ran it (#42)").

**Round type.** A BUILD round. The measurement that specified it is
`MEASURE_CREATOR_CLAIM_REACHABILITY.md`. **This is not the adversarial audit and
does not claim to be one.** Every number below was produced on this tree by the
command named beside it.

---

> 🔴 **SUPERSEDED IN FOUR PLACES. READ `AUDIT_SPLITTER_CLAIM_FOR.md` AND THEN
> `REMEDIATE_AUDIT_SPLITTER_CLAIM_FOR.md` BEFORE TRUSTING ANY STATEMENT BELOW
> ABOUT THE TESTS.** Nothing here is deleted — a build round's report is a record
> of what that round measured, and rewriting it would hide the error rather than
> fix it. What later rounds refuted:
>
> 1. **§ the mutant table's `CF3` row — "red: N6 / green: **N7**".** The green was
>    real and the reason given for it was wrong. N7 was not graded against the
>    zero-before-send ordering; it was graded against a splitter holding exactly
>    one payout, which refuses a second send for want of money. Guard off **and**
>    zeroing after the send left all 643 tests green. N6/N7 were rebuilt, N8/N9/N10
>    added, and `CF6`/`CF7`/`CF8` now grade the pair. CF3 today takes N6 **and** N7.
> 2. **§ the test table's `N6` and `N7` rows.** Both now assert the refusal's
>    SELECTOR and read the splitter's state from inside the payout callback. The
>    unit lane is 646, not 643.
> 3. **§0's two-property table** is missing a third row — *who schedules creator
>    code, and with how much gas*. It is in `claim`'s natspec now.
> 4. **`CF1`'s `why`** described a mutation it was not applying; the edit was
>    completed rather than the sentence softened.

---

## 0. WHAT SHIPPED, AND THE ONE THING IT GIVES UP

`claim()` — which paid `msg.sender` — is **replaced** by
`claim(address account)`: permissionless, full gas, reverting.

**The defect it closes.** Under claim-only, `_accrueQuote` is the creator's only
payout path. `creator` has one writer, behind `AlreadyInitialized`, with no
setter, no owner and no rescue, and `splitterImpl` is `immutable` on the Portal —
so a self-service withdrawal raised the requirement on that address from "can
accept a transfer" to "can ORIGINATE a call", permanently, on a contract that
cannot be patched.

🔴 **IT RETURNS EXACTLY ONE OF CLAIM-ONLY'S TWO PROPERTIES, AND THE ONE IT KEEPS
IS THE SECURITY ONE.**

| property claim-only bought | after this change |
|---|---|
| 1. The creator's money stops moving on a stranger's crank | **GIVEN UP** for the *withdrawal*. The **crank** still never touches creator code. |
| 2. `distribute()` never hands untrusted code an execution window | **KEPT IN FULL.** |

Property 2 is the 79,679-gas v4 `unlock`/`swap`/`settle` round trip
`test/fork/MeasureStipendWindow.t.sol` measured inside the old 100,000-gas push
stipend, which ran between the `sqrtPriceX96` `_readPool` snapshot and the
`_deliverPrincipal` sized against it. A withdrawal is its own transaction — no
snapshot is live — and `claim` shares `distribute`'s `nonReentrant`.
**`test_N6` drives that rather than asserting it:** the creator's `receive()`
calls `distribute()` for real from inside the payout callback and reports the
outcome instead of reverting. Mutant **CF3** takes the guard off and N6 goes red
naming the window. If that mutant had not gone red, this change would be wrong.

---

## 1. THE DECISION THE MEASUREMENT LEFT OPEN: **REPLACE**, NOT ADD

The measurement priced both and preferred (A). It is (A), and these are the
reasons **measured on this tree** rather than inherited.

**1. It is the house shape exactly, and ADD is not.** `ArgusTaxProcessor:396` and
`ArgusDividendTracker:804` each carry `claim(address)` **and no no-arg `claim()`**.
The one estate contract that carries both — `ArgusV4RewardTracker`, `claim():609`
beside `withdrawFor(address):601` — carries both because they **differ**: one
reverts, the other parks. A `claimFor(address)` beside `claim()` here would
differ in nothing but the argument, so ADD invents a shape the estate does not
have while REPLACE reproduces one it has carried since before the v4 line.

**2. Nine times the bytes, measured here, not quoted.**

| variant | splitter runtime | Δ | margin | Portal |
|---|---|---|---|---|
| baseline `224d608` | 17,258 | — | 7,318 | 17,594 / 6,982 |
| **(A) REPLACE — shipped** | **17,313** | **+55** | **7,263** | 17,594 / 6,982 |
| (B) ADD `claimFor` beside `claim()` | 17,793 | +535 | 6,783 | 17,594 / 6,982 |

**Portal bytes: zero in both**, confirming §8.1. Size does not bind either way —
7,263 B of margin is 132× the change — so this is a tie-breaker, not the reason.

**3. The ABI break fails LOUD, and that was already measured in the other
direction.** `FeeClaimCard.tsx` records that `claim(address)` against a live
splitter "reverts as an unknown function". The splitter has `receive()` and **no
`fallback()`** (`grep` returns one hit, `:2055`), so the mirror case — `claim()`
against the new build — reverts too. Nothing silently no-ops.

**4. Nothing is deployed to break.** All four deployed splitter impls are the
push build and `DEPLOYED_CLAIM_ONLY_PORTALS = []`; the new build reaches chain
only as a new Portal, which the front end already gates per generation.

### 1.1 ⚠️ ONE ARGUMENT FOR (A) THAT I EXPECTED TO HOLD AND MEASURED FALSE

I expected ADD to move the ordering census and REPLACE not to. **Half right, and
the half that matters is wrong.** Measured, by applying (B) transiently and
running `make census`:

```
(A) REPLACE   160 paths   untested 41   exit 0    ← claim stays ONE row
(B) ADD       162 paths   untested 41   exit 0    ← +claimFor lowlevel:call, +claimFor via:_transfer
```

Both new rows are rated **SAFE**, and `paths total` **is not a pinned number** —
only `--expect-contracts`, `--expect-libraries` and `--expect-untested` are. **So
the census does NOT go red under ADD.** Two extra rows on the money-path table is
a surface cost, not a gate failure, and stating it as a gate failure would have
been the kind of plausible-story-instead-of-a-measurement this repo keeps
catching. Recorded because I nearly shipped it as an argument.

### 1.2 THE MEASUREMENT'S NUMBERS AND MINE DIFFER BY EXACTLY 39 B, TWICE — RECONCILED

`MEASURE_CREATOR_CLAIM_REACHABILITY.md` §8.3 priced (A) at **+94** and (B) at
**+574**. This tree measures **+55** and **+535**. Both differ by 39, and the
**difference between the variants is 480 in both**, which says the two probes
differed by a constant, not by a mistake.

**Tested rather than assumed.** Adding
`if (account == address(0)) revert ArgusErrors.ZeroAddress();` to this
implementation and rebuilding gives **17,352** — the measurement round's variant
(A) figure to the byte. **The 39 bytes are a zero-address check its probe carried
and this build does not.**

**And the check is dead code here, which is why it is not shipped.**
`initialize` rejects a zero `creator` and a zero `treasury` (`:663-669`), and
those are the only two addresses either mapping can ever credit — `_accrueQuote`
has exactly one call site (`creator`, `:1611`) and `_pushQuote` exactly one
(`treasury`, `:1134`). So `claimableQuote6[address(0)]` is provably zero and
`claim(address(0))` already reverts `NothingToClaim`, which `test_N5` asserts.
`ArgusTaxProcessor.claim(address)` omits it for the same reason;
`ArgusDividendTracker.claim(address)` carries one because it runs `_settle(user)`
— a state write — **before** reading the balance, and there is no such write here.

---

## 2. WHAT THE TESTS MEASURE, AND THE MUTANT THAT MAKES EACH ONE EARN IT

New file: `test/unit/ArgusV4HookedSplitterClaimFor.t.sol`, 8 tests. Fixtures are
**imported** from `ArgusV4HookedSplitterCreatorClaim.t.sol` rather than copied,
so both files measure the same splitter through the same `QuoteView`.

| test | what it measures | positive control IN THE SAME RUN |
|---|---|---|
| `N1` | a stranger's call pays the CREATOR and not the caller | the stranger's own claim reverts `NothingToClaim` |
| `N2` | **shape (b)** — authority lost after launch | (a) it claims for itself BEFORE renouncing; (b) `exec` then reverts for owner and stranger alike |
| `N2b` | shape (a) — the narrow-surface launcher | — |
| `N3` | full gas: a `receive()` too expensive for the old stipend is paid | the same call at `gas: 100_000` FAILS, and a cheap receiver at the same stipend SUCCEEDS |
| `N4` | it REVERTS `TransferFailed`, does not re-park | a receivable creator on the same fixture claims out |
| `N5` | empty account and `address(0)` both revert | a funded account is paid through the same call |
| `N6` | **the payout callback cannot re-enter `distribute`** | the callback ATTEMPTED it, and the same contract cranks fine from OUTSIDE a callback |
| `N7` | it cannot re-enter `claim` either | — |

**Mutants — `tools/remediate-v4-token/prove-tests-go-red.mjs`, run by `make prove`.**
Five new cases, one per line the change added or moved. Measured: **17/17 cases
behaved as required**, and the twelve pre-existing cases stayed green, which is
the evidence that this change disturbed no existing instrument.

| id | mutation | red | green control |
|---|---|---|---|
| CF1 | the defect restored: reads `msg.sender` again | N1, N2, N2b, N3, C5 | **C2 — the self-service claim, which is exactly what the mutant restores** |
| CF2 | a failed payout re-parks and returns success | N4 | N1, N2 |
| CF3 | the guard comes off `claim` | **N6** | **N7**, N1 |
| CF4 | the 100,000-gas stipend reintroduced | N3 | N1, N2b |
| CF5 | `accountedQuote6` release deleted | N1, N7 | C1, N5 |

🔴 **CF3 LEAVES N7 GREEN AND THAT IS A RESULT, NOT AN OVERSIGHT.** The two
reentrancy tests are graded against **different** defences: N6 against the shared
guard, N7 against the zero-before-send ordering, which CF3 does not touch. A
single mutant taking both down would have meant one test doing the work of two.

### 2.1 TWO EXISTING TESTS ASSERTED SOMETHING THAT IS NOW FALSE

Both are **updated in place with their old claim written out**, because the old
claim is the defect and a deleted test leaves no record of what was fixed.

- `test_C5` was `…IsStrandedButIsStillPayableAsTreasury`, now
  `…IsNotCrankPaidButIsClaimableByAnybody`. Every clause of its old `@dev`
  survives except "there is no caller anywhere that can move it". What it still
  measures — and the fix did not touch — is that the **crank** does not pay the
  creator.
- `test_W5` (fork) was `…IsClaimableOnlyByItsOwner`, now
  `…IsClaimableForItsOwnerAndByNobodyElse`. Permissionless gives away **who
  schedules** a payout, never **who receives** one. It gains a second assertion:
  claiming for a `HostilePayee` owner reverts `TransferFailed` rather than
  re-parking.

`MS8` in `tools/hooked-line/mutants.json` was re-anchored (its anchor named
`msg.sender`) and its `why` corrected. 🟢 **`make anchors` caught all three of
these — one rotted anchor and two dangling verdicts — before anything else did.**

---

## 3. THE FRONT END: THE MEASUREMENT COSTED THIS AT "ONE LINE" AND IT IS NOT ONE

§8.3 says the ABI break costs one line — `FeeClaimCard.tsx:117` becomes
`claim(address)`. **That edit would have broken every launch on chain today.**
All four deployed splitters are the push build and carry `claim()`; changing the
ABI in place points the card's only withdrawal control at a function that does
not exist on any live vault.

The two generations coexist, which is what `DEPLOYED_CLAIM_ONLY_PORTALS` exists
to say. Shipped instead: a second `splitterClaimOnlyFeeAbi`, and `claimParked`
dispatches on `view.claimOnly`. **Two constants rather than one ABI carrying both
overloads**, because viem then resolves `functionName: "claim"` by the shape of
`args`, and a dispatch that turns on whether an array is empty is a silent
wrong-function call the day somebody makes the argument optional.

The beneficiary sent is `view.creator`, **not** the connected `account`. They are
equal today only because the button is gated on the creator; sending `account`
would silently become "pay the presser" the moment that gate is loosened.

⏸ **THE `isCreator` GATE IS DELIBERATELY LEFT IN PLACE AND IS NOW STRICTER THAN
THE CONTRACT.** On a claim-only Portal anybody may press it. Whether the card
should invite a visitor to spend gas settling someone else's fees is a product
decision, not a contract one, and `DEPLOYED_CLAIM_ONLY_PORTALS` is still empty —
so loosening it today would widen a control over a population of zero. Recorded
at both `fees.ts:503` and `FeeClaimCard.claimParked` so the gap reads as chosen.

### 3.1 🔴 "IT COMPILES" IS NOT "IT IS CORRECT", AND THE ABI BREAK PROVED IT ONCE

The signature change broke **8** call sites, not the nine §8.3 projected. Seven
were mechanical. **The eighth compiled clean and would have failed at runtime.**

`MeasureInKindStranding.t.sol:1011` reads
`ac.exec(sp, abi.encodeWithSelector(ArgusV4HookedSplitter.claim.selector))`.
`abi.encodeWithSelector` is **variadic**, so after the change this still compiled
and produced **four bytes with no argument** — `claim(address)` would revert on
decode, and `test_F2b`, the control that fixes the boundary of the stranded
class, would have failed for a reason unrelated to what it tests. Found by
grepping `claim.selector` rather than by the compiler, which had nothing to say.
Fixed to pass `address(ac)`. **In a fork suite that cannot be run here, the
compiler is the only instrument available and it is blind to exactly this.**

Two more prose defects were corrected in the same file, both claims about code:

- **`test_F2` was renamed** `…aReceivableContractCreatorIsNowStranded` →
  `…aReceivableContractCreatorIsNotPaidByTheCrank`. Its three assertions are
  unchanged and still describe the truth — the crank does not pay a contract
  creator — but the name and `@dev` asserted a permanence that is now closed.
  The original text is kept verbatim inside the new `@dev` rather than deleted.
- **`test_F1`'s `@dev`** described the claim as paying `msg.sender.call{value:}`
  and cited `ArgusV4HookedSplitter.sol:1273-1274`, a citation that had already
  drifted off the function it named. Both corrected. 🟢 **F1's finding is
  UNCHANGED by this branch and that is worth stating**: the withdrawal became
  permissionless, not unconditional. F2's loss was *reachability* and is fixed;
  F1's is *receivability* and needs a `claimTo`, which this branch did not add.

---

## 4. NUMBERS MEASURED

| gate | baseline `224d608` | this branch |
|---|---|---|
| `make verify` | exit 0 | **exit 0** |
| `make verify-full` | not run at baseline | **exit 0** |
| unit tests | 635 pass / 51 suites | **643 pass / 52 suites**, 0 failed |
| `make anchors` | 254 anchors, 325 verdicts | 254 / 325, all resolve |
| `make census` | 14 contracts, 8 libs, 160 paths, untested 41, **0 violations** | identical |
| `make prove` (test lane) | 12/12 | **17/17** |
| frozen bytecode | — | 10/10 IDENTICAL, hook IDENTICAL to pin `2419510`, **both positive controls FIRE** |
| splitter runtime | 17,258 / 7,318 | **17,313 / 7,263** |
| Portal runtime | 17,594 / 6,982 | **17,594 / 6,982** |
| `ark-web` typecheck | exit 0 | exit 0, **and shown able to fail**: a planted wrong-arity `args` on the edited line gives `TS2322` at `FeeClaimCard.tsx(936,13)`, exit 2, green again on restore |
| `ark-web` tests | — | 865 tests, **843 pass, 0 fail**, 22 skipped |

---

## 5. WHAT THIS ROUND DID NOT DO

- **Deployed nothing, signed nothing, broadcast nothing.**
- **RAN NO FORK TESTS.** `make verify` and `make verify-full` both exclude
  `test/fork/*` and no `ARC_RPC_URL` was available. Three fork files were edited
  (`MeasureInKindStranding.t.sol`, `ArgusV4HookedSurface.t.sol`,
  `ArgusV4HookedLine.t.sol`) and they **COMPILE AND NOTHING MORE.** Everything in
  §3.1 above is inference from reading assertions, not measurement.
- **Did not run `tools/hooked-line/prove-hooked-mutants.mjs`** — the several-hour
  fork job — so **CF1-CF5 are proven and MS8 is re-anchored but UNSCORED.**
- **Did not price the gas** of `claim(address)` against `claim()`.
- **Did not add `claimTo(address)`.** It is a complement, never an alternative:
  it fixes the Arc-blocklist row and **not one row** of the reachability table,
  because it still requires its beneficiary to originate a call.
- **Did not loosen the front-end `isCreator` gate** (§3).
- **Did not touch the create page's probe.** §0 of the measurement stands: the
  probed class and the harmed class are disjoint, so no probe change helps.
