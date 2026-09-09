# REMEDIATION — `creator` claim-only

Branch `remediate/creator-claim-only`, rebased onto `origin/arc-chain` (`3526a8c`).
Chain 5042 (Arc mainnet), fork pin 19,370,000. `forge 1.7.1`, `solc 0.8.24`,
`via_ir` off, **OpenZeppelin 5.6.1** — printed because it is inside every hook
address. `contracts-ark/.env` does not exist in a fresh clone; it was created
from `.env.example`, whose `ARC_RPC_URL=https://rpc.arc-scan.org` answered
`eth_chainId` = `0x13b2` (5042). No broadcast, no deploy, no key.

---

## 0. THE BRIEF'S OWN PREMISE IS THE FIRST CORRECTION

The brief says to read `contracts-ark/AUDIT_CREATOR_CLAIM_ONLY.md` first and to
**take its confirmations** — the gas deltas, census O1, the frozen line and three
pre-existing reds.

🔴 **THAT FILE DOES NOT EXIST.** Not in this clone, not in `outputs/`, not in any
branch's history (`git log --all --name-only` finds no such path), and not in any
of the eight sibling clones of this repo on this machine. **Positive control:**
the identical `find`/`git log` sweep locates `AUDIT_HOOK_PERMANENCE.md` in all
eight clones, so the instrument detects a presence and the absence is real.

Nothing was inherited. **Every number in this document was measured here**, which
is the stricter reading of the brief's own first line — *LIVE STATE BEATS THIS
PROMPT* — and it changed three of the brief's figures (§1, §5, §6).

Findings are attributed below as **named in the brief** (the brief describes
them; their write-up is not in the tree) or **found here** (nothing in the brief
points at them).

---

## 1. WHAT THE FORK SUITE ACTUALLY DOES — measured, both sides

The brief says the build never ran the fork suite. It did not: `CREATOR_CLAIM_ONLY.md`
§10 says so itself. Both sides were run here, full suite, `make test-fork`.

| run | tests | passed | failed |
|---|---|---|---|
| baseline `origin/arc-chain` `3526a8c` | 906 | 905 | **1** |
| subject, pre-remediation (rebased) | 906 | 889 | **17** |

- **introduced (subject-only): 16**
- **baseline-only: 0**
- pre-existing: **1** — `test_V3_whatTheRefusalCostsAndWhichSelectorComesBack`,
  `the refusal got expensive: 2123073 >= 2000000`, **the identical number on both
  branches.** Untouched here: it is a gas ceiling on a refusal path this change
  does not go near.

🔴 **THE BRIEF'S COUNTS DO NOT SURVIVE THE REBASE, AND THE INTRODUCED COUNT DOES.**
It states baseline 9 / subject 25 / introduced 16. Post-rebase the ends are 1 and
17 — arc-chain's 40 commits closed the other eight pre-existing reds — and the
**introduced count is 16 either way.** So "three pre-existing reds" is now one.

### 1.1 🔴 AND THE COUNT IS NOT 16 — THREE MORE TESTS WENT SILENTLY GREEN

**Found here.** Not named in the brief. Each still PASSES on the pre-remediation
subject while no longer probing the thing it is named for, because under
claim-only the creator's balance does not move on any path, so an assertion that
it did *not* move is satisfied by construction.

| test | file | what stopped being measured |
|---|---|---|
| `test_E2_everyReportedNumberMatchesABalanceDelta` | `AuditV4SplitLocker.t.sol` | `_scrape` knows only `Paid`; the creator now emits `Accrued`, so `told` stayed 0, `delivered` was 0, and `assertEq(0, 0)` passed |
| `test_A2_theCreatorCannotSnipeTheirOwnLaunchBack` | `AuditV4TaxHookAntiSnipe.t.sol` | `assertEq(gained, 0)` — trivially true; would pass against a splitter crediting the creator the whole opening tax |
| `test_X3_aNestedUnlockDisclosesTheFailedSwapAndTakesNOTHING` | `ArgusV4HookedSurface.t.sol` | `assertEq(creator.balance, creatorBefore)` — trivially true on a jammed crank that credited the creator everything |

**E2 is the sharpest of the three.** Its own docstring says it exists because
*"the Robinhood F-2 shape is a credited number that differs from a paid one"*.
Claim-only makes the creator's row exactly that, and the test went green by
ceasing to look at it.

**A2's own control caught it and the repo's discipline is why.** A2's docstring
already said *"Without this, A2's zero is equally satisfied by a splitter that has
stopped paying creators at all"* — and that control,
`test_A2_control_theCreatorBucketStillPaysTheCreatorsTax`, is one of the 16 reds.
The pairing worked exactly as designed.

**So the change broke 19 tests: 16 loudly, 3 quietly.** All 19 are fixed.

### 1.2 FINAL STATE — after this remediation

| step | result |
|---|---|
| `make test-fork` | **910 tests, 909 passed, 1 failed** |
| the one failure | `test_V3…` — the pre-existing red, **2123073 >= 2000000, the same number as the baseline** |
| introduced failures remaining | **0** (16 fixed) |
| silently-green tests remaining | **0** (3 restored) |
| `make test` (unit) | **609 passed, 0 failed** |
| `make census` | **exit 0** — 0 violations, `UNTESTED: 41 of 160` (was 42 of 161 before the rebase onto `7a0cf93`; see §7.0) |
| `make keeper` | **48/48 guards proven**, tree restored |
| `make anchors` | ⚠️ **still red** — 4 rotted anchors another window owns (§7) |
| `tools/remediate-claim-only/prove-claim-only-tests.mjs` | **4/4 red against their mutations** |

Test count moved 906 → 910: three added in `MeasureStipendWindow.t.sol` (§4) and
`test_F2b` (§6). ⚠️ **`make prove` was NOT run.** It mutates `src/` transiently
and is not in `verify`; nothing here changes the census's own prover inputs, but
that is an argument, not a run.

---

## 2. 🔴 BLOCKS THE MERGE — the division-by-zero panic

**Named in the brief. Located, root-caused and fixed here.**

```
[FAIL: panic: division or modulo by zero (0x12)]
  test_M8_f3_theCreatorsAbsolutePayoutAgainstAChosenSpot()
  test/fork/ReworkV4Splitter2Measure.t.sol
```

`_crankCreator` returned the creator's balance delta, which is 0 under
claim-only. `_f3Row` then computes, for each of seven rungs:

```solidity
got < clean ? -int256((clean - got) * 1_000_000 / clean)
            :  int256((got - clean) * 1_000_000 / clean)
```

`clean == 0` ⇒ `Panic(0x12)`, a hard revert with no name on it.

🔴 **THE ROOT DEFECT IS NOT THE ZERO, IT IS WHERE THE CONTROL SAT.** The test
already had the right control — `assertGt(clean, 0, "CONTROL: the clean crank
paid the creator nothing")` — **at the END of the function, after the seven rungs
that divide by it.** A control that runs after the thing it controls is not a
control. That is why this one test panicked while eleven other creator-payout
failures reported themselves by name.

**Fixed two ways, and the second is the durable one:**
1. `_crankCreator` cranks and then lets the creator claim (§3).
2. **The control is hoisted above the loop.** A zero baseline now reports as its
   own assertion message instead of as `Panic(0x12)`.

**Same class, two more instances, both found here and both hoisted:**

| site | status before | now |
|---|---|---|
| `AuditV4SplitLocker.t.sol` `test_A2` — `/ honest.creatorQuote6` | reachable with 0; masked only because `assertLt(0, 0)` reverted first | control hoisted above the division |
| `AuditV4SplitLocker.t.sol` `test_H1` — `/ cleanCreator` | reachable with 0; the preceding `assertEq(cleanCreator, cleanDiv)` is satisfied by two zeroes | control hoisted above the division |

`ArgusV4HookedLine.t.sol` `test_V4` has the same division and **already had its
control in front of it** — which is the contrast that shows the fix is about
ordering rather than about the arithmetic.

**Proof it was red on the pre-remediation source:** the panic above is from the
full pre-remediation subject run (§1), and `test_M8_f3` now passes.

---

## 3. THE THREE TESTS WHOSE LIVENESS SIGNAL WAS THE CREATOR'S PAYOUT

**Named in the brief.** Each is rebuilt on a signal that does not run through the
creator's bucket, and each is proven to still be able to fail by breaking **the
property it is named for** in `src/` and requiring a red.

Prover: `tools/remediate-claim-only/prove-claim-only-tests.mjs`. It mutates
`src/`, runs one named test, and restores **by byte copy verified with a byte
comparison** — never `git checkout`.

| id | test | new signal | mutation | verdict |
|---|---|---|---|---|
| **Z5** | `test_Z5_oneHostileDestinationDoesNotJamTheOthers` | **the BURN** — an ERC-20 transfer to `0x…dEaD` made in `_allocate`, strictly downstream of the hostile treasury's failed push in `_net` | `_pushQuote` reverts instead of parking | **RED** `TransferFailed()` |
| **Z5b** | (same test) | as above | **the burn deleted outright**, creator accrual untouched | **RED** `a hostile treasury jammed the burn…` |
| **A3** | `test_A3_theCrankIsTaxNeutralInsideTheWindow` | **`Netted.amountOut`** — the netting swap's own realised output, upstream of every bucket | the repo's own **MW3**: the splitter's tax exemption deleted | **RED** `not tax-neutral at 99%: 22394 !~= 2217192` (98.99% delta) |
| **H1** | `test_H1_V4sAllocationIsDegenerateAndTheRealOneHolds` | **the DIVIDEND delta** as the liveness control (a real transfer to the tracker, same pot, same 3000 bps) | `_shares` divides the named bucket by `BPS` instead of by the pot's own claimants | **RED** `creator and dividend have equal weight: 3980816 != 6410332` |

`4 of 4 rebuilt tests went red against the mutation they must catch.`

### 3.1 Why each signal, and where the cheap repair would have been enough

Being honest about which of these rebuilds was *necessary* rather than merely
better:

- **Z5 — the rebuild is necessary, and `Z5b` is the proof.** The cheap repair is
  `assertGt(sp.claimableQuote6(creator), 0)`. `Z5b` deletes the burn and touches
  nothing else; `_accrueQuote` is unconditional and runs *before* the burn, so the
  creator's accrual is bit-for-bit unchanged and **the cheap repair stays green
  over a crank that has stopped paying a whole bucket.** The burn signal sees it.
- **A3 — the cheap repair would also have caught MW3**, because `ALL_CREATOR`
  makes the creator the sole claimant of the quote pot, so the accrual tracks the
  swap output exactly. It is still the wrong instrument: it measures the swap
  through three layers of allocation, so any future change to that fixture's
  allocation silently degrades it. `Netted.amountOut` is the quantity the property
  is about. **Better, not strictly stronger, and said so.**
- **H1 — the *control* had to move, not the measurement.** The property is about
  the creator's share, so the creator's realised amount is the right quantity. What
  could not stay was `assertTrue(mCreator != cleanCreator)` — the creator's payout
  used as the liveness signal for a test about the creator's payout.

### 3.2 The shared helper

`HookedLineBase._claimed6(splitter, who)` cranks nothing, **claims**, and returns
a **balance delta**. It deliberately does not read `claimableQuote6` back:
`_accrueQuote` is an unconditional `SSTORE` that cannot fail, so a mapping read
would keep every one of these tests green against a splitter whose `claim()`
reverts, whose `accountedQuote6` underflows, or which credits an address nobody
controls. Every caller here used to measure money that moved; it still does.

`_readNetted`/`_nettedFull` were moved from `HookedNettingTest` up to
`HookedLineBase` so A3 could reach them.

---

## 4. 🔴 THE SECURITY CLAIM WAS BACKWARDS — measured, and the text rewritten

**Named in the brief. Re-measured here from scratch; the brief's figure is not
the one this tree produces.**

`CREATOR_CLAIM_ONLY.md` §0 said removing the creator's push was *"attack surface
removed, not a hole closed"*, on this bound:

> 100,000 gas does not buy a v4 `unlock`/`swap`/`settle` round trip

and §10 said, in the same document, that **the round trip's gas was never
measured** and the bound was *"reasoned from the shape of the call"*.

`test/fork/MeasureStipendWindow.t.sol`, against live Arc:

| measurement | result |
|---|---|
| full v4 `unlock` → `swap` → `sync`/`transfer`/`settle` → `take`, uncapped | **79,679 gas** |
| `PUSH_GAS_STIPEND` | 100,000 |
| the same round trip called exactly as `_pushQuote` calls it — `to.call{value: …, gas: 100_000}("")` | **succeeds** |
| `sqrtPriceX96` across that stipended call | 127277318671447534573 → **127526315492645827865** (+0.196%) |
| **control**, same call at `gas: 30_000` | **reverts, price unchanged** |

The brief cites 82,822 gas; this tree measures **79,679**. Same order, different
swap size and warm state — and both are under 100,000, which is the only thing
the bound turns on.

The window is the one §0 names: `_readPool` snapshots `c.sqrtPriceX96` →
`_allocate` held the push → `_deliverPrincipal(…, c.sqrtPriceX96)` sizes the
liquidity add against that snapshot. **So a hostile creator could move the price
the crank was about to trust, on every crank. It is a hardening.**

Rewritten in **two** places, because the same false sentence shipped in both:
- `CREATOR_CLAIM_ONLY.md` §0 and §10 (struck through, not deleted, with the
  measurement beside it).
- 🔴 `src/ArgusV4HookedSplitter.sol` `_accrueQuote`'s NatSpec, which opened
  *"THIS IS NOT A HARDENING AND THE REPORT MUST NOT SAY IT IS"*. **That comment
  ships with the contract**, so leaving it would have left the client-facing
  error in the artifact while fixing it only in the report.

**WHAT IS NOT CLAIMED.** That the window was *usable* is measured. The **value
extractable** through a mis-sized `_deliverPrincipal` is **not** quantified: no
end-to-end exploit was built, and no severity is asserted from this. The ordering
that makes the window matter is read from `distribute`, not driven.

---

## 5. THE FROZEN LINE — re-derived from scratch, and the old verdict does not survive

**Named in the brief. Re-derived here with a new instrument
(`tools/remediate-claim-only/frozen-line.mjs`), a positive control, and three
independent builds.** The old verdict was carried forward from nothing.

Instrument: sha256 over `bytecode.object`, `deployedBytecode.object` and
`rawMetadata` for every artifact whose `compilationTarget` is under `src/`. **The
out-directory is a required argument and is echoed into the output** — precisely
the shape the brief warns about, where a prover redirects `FOUNDRY_OUT` while its
pin reads `out/` and passes against a tree nobody mutated.

**47 artifacts: 22 with runtime bytecode, 25 zero-runtime interfaces.**

### Positive control, first
Planting one probe function transiently in `ArgusV4FeeLocker` moves **24 of 47
artifacts, 8 of them with executable bytes, including `ArgusV4TaxHook`.** The
instrument can see a bytecode change, including one that reaches the frozen hook.
Restored by byte copy, verified byte-identical.

### The result — `origin/arc-chain` → this branch

| contract | creation | deployed | metadata | runtime |
|---|---|---|---|---|
| `ArgusV4HookedSplitter` | moved | moved | moved | 17,436 → **17,588** |
| `ArgusV4HookedPortal` | moved | moved | moved | **24,324 → 24,324** |
| the other 20 with bytecode | identical | identical | identical | identical |

Plus **7 of the 25 zero-runtime interfaces** (6 in the splitter's file, 1 in the
Portal's) whose *metadata only* moved. **9 of 47 moved; 2 carry executable bytes.**

The Portal's move is the metadata trailer and nothing else, localised here:

```
ArgusV4HookedPortal deployed bytecode, origin/arc-chain vs this branch
  same length          : True (24,324 bytes)
  differing nibbles    : 62
  all inside final 53B : True     <- the CBOR metadata block
  first differing byte : 24,281 of 24,324
```

### 🔴 Does any hook address move?

**Not from this branch.** `ArgusV4TaxHook` is **byte-identical** between
`origin/arc-chain` and this branch — creation and deployed both. The hook's
CREATE2 address is derived from its creation code, so every mined hook address is
unchanged by this change.

**But it moved on arc-chain, which is exactly why the old verdict is stale:**

| artifact | old base `84467f5` | `origin/arc-chain` | this branch |
|---|---|---|---|
| `ArgusV4TaxHook` deployed | **5,206** | **5,175** | 5,175 |
| `ArgusV4HookedPortal` deployed | **24,355** | **24,324** | 24,324 |

arc-chain's `2419510` is the only commit in the 40 that touched `src/`, and it
touched `ArgusV4TaxHook.sol`. Its creation code changed ⇒ **every mined hook
address moved when arc-chain landed.** The pre-rebase report recorded the Portal
as "24,355 → 24,355"; against today's base it is 24,324. **The verdict's shape
survives (9 of 47, 2 executable); its numbers do not.**

### 🔴 My instrument was wrong first
The first baseline build put `lib` in the isolated tree as a **symlink**. forge
then resolved every remapping to an absolute path and wrote it into
`settings.remappings` inside each contract's metadata — so **all 47 artifacts
"moved"**, including one-line libraries nobody had touched. Diffing the metadata
of `ArgusConstants` (85 runtime bytes, unchanged source) found it in one step.
Rebuilt with a hardlinked `lib`; the figure went 47 → 9. **A result that says
everything moved is a result about the instrument.**

---

## 6. 🔴 THE DEPLOY BLOCKER — WRITTEN UP, NOT FIXED (client decision)

**Named in the brief, with an explicit instruction not to fix it. Measured here.**
No rescue path, sweep or admin recovery is added: that is a new authority on a
contract whose value is having none, and it is not mine to introduce.

### The class

`creator` is `ArgusV4HookedPortal.launch`'s `msg.sender`, written **once** in
`initialize`, with **no setter, no owner and no rescue path anywhere on the
contract**. The Portal does not require an EOA.

Under the **push**, a creator address had to be able to **accept a transfer**.
Under **claim-only** it must be able to **originate a call** *and* accept the
transfer that call makes. **The requirement rose, permanently, on a contract that
cannot be patched.**

### The measurement — `test/fork/MeasureInKindStranding.t.sol`

| creator | can receive | can call | under push | under claim-only |
|---|---|---|---|---|
| EOA | ✅ | ✅ | paid | claims out |
| `ReceivingCaller` (added here) | ✅ | ✅ | paid | **claims out in full** (`test_F2b`) |
| `ContractLauncher` — `go()` + `receive()` | ✅ | ❌ | **PAID IN FULL** | **PERMANENTLY STRANDED** (`test_F2`) |
| `ArgusV4RewardTracker` as creator, `QUOTE` | ✅ | ❌ | **PAID IN FULL** | **PERMANENTLY STRANDED** (`test_C2`) |
| `ArgusV4RewardTracker` as creator, `IN_KIND` | ❌ | ❌ | stranded | stranded (`test_C1`, unchanged) |
| `RefusingCreator` | ❌ | ✅ | stranded | stranded (`test_F1`, unchanged) |

**Rows 3 and 4 are the regression, and they are the only two.** Both were *paid
in full* before this change and cannot be paid at all after it.

🔴 **AND `test_C2` USED TO BE THE CONTROL THAT PROVED THE OPPOSITE.** It asserted
that the same construction with a `QUOTE` tracker showed **no loss**, which is
what made `test_C1`'s parking a fact about `IN_KIND` rather than about the rig.
Claim-only turns it into a second *positive* control: **the discriminator moved
from *which payout asset* to *can the creator originate a call at all*, and the
stranded class is strictly larger than it was.** `test_C1`'s `IN_KIND` framing no
longer isolates anything.

🔴 **`ReceivingCaller` had to be written, and that is part of the measurement.**
Not one of the three creator contracts this file already had satisfies
claim-only: `ContractLauncher` receives and cannot call, `ArbitraryCaller` calls
and cannot receive, `RefusingCreator` does neither. The first draft of `test_F2b`
used `ArbitraryCaller` and **failed** — `claim()` reverted `TransferFailed`
inside `exec`, because it has no `receive()`. The requirement is a **conjunction**.

### The options, for the client — not decided here

1. **Ship as is.** Correct for EOA creators, which is the overwhelming majority.
   The cost falls entirely on contract creators that can receive but not call —
   including a reward tracker, which the Portal accepts today. Nothing warns them
   at launch time.
2. **Refuse the launch at the Portal** when `msg.sender` has code but no
   demonstrable call path. Not decidable on chain: "can originate a call" is not
   observable from `EXTCODESIZE`. A blunt `msg.sender == tx.origin` check would
   also refuse row 2, which works today.
3. **Keep the push, add the claim beside it.** Restores every row and gives up the
   two properties §4 measures (the creator's money stops moving on a stranger's
   crank; the crank stops handing untrusted code a usable window on the money path).
4. **Rescue path / setter / sweep.** Restores every row and introduces the
   authority the line is built to not have. **Explicitly not done here.**

**This is a live regression on a contract that cannot be patched after deploy. It
should be decided before the deploy, not after.**

---

## 7. THE GATE — vacuous, now firing (`make verify`)

**Named in the brief. Both halves reproduced here.**

**`make verify` dies at `anchors` on BOTH branches**, so `census`, `keeper` and
`test` never run under it. Four rotted anchors, all `MN3/MN4/MN6/MN7 →
src/ArgusV4HookedPortal.sol`, each occurring **zero** times. ⚠️ **Not touched** —
a parallel window is repairing exactly these, and colliding on them would be
worse than leaving them.

**`--expect-untested` was INERT, because `--expect-libraries 7` failed first:**

```
INSTRUMENT SAW 8 LIBRARIES, EXPECTED 7.
  saw: ArgusConstants, ArgusErrors, ArgusUnits, ArgusV4Curve,
       ArgusV4DevBuy, ArgusV4Liquidity, ArgusV4HookFlags, TickMath
```

🔴 **This paragraph first named the eighth library as `ArgusV4HookFlags`, arriving
in `7dbed1b`. Both halves are false.** Measured by running the census — which is
**byte-identical** (`dd11e97`) at every commit below, so nothing here is instrument
drift — either side of the transition:

| commit | libraries | paths | untested | pin 7 |
|---|---|---|---|---|
| `19f8142` | 7 | 161 | 43 | exit 0 |
| `e5ab247` | **8** | 161 | 43 | **exit 2** |

`ArgusV4HookFlags` is in **both**, and was already the seventh — `af9fa26`, the
commit that *wrote* `--expect-libraries 7`, counted it and exited 0. The eighth is
**`ArgusV4Curve`** (`src/libraries/ArgusV4Curve.sol`), added by `e5ab247`
(Potatiano, 2026-09-07) for EIP-170 headroom. That commit did not touch the
Makefile, so **`make census` has been red on `arc-chain` since 2026-09-07** and
every branch cut after it inherits the red. This branch is not where the eighth
library arrived; it is only where the failure was finally read.

**`--expect-libraries 7 → 8` is kept, because the extraction blinded nothing** —
`ArgusV4Curve` is `public pure` arithmetic with no send, and across `e5ab247` the
path count holds at 161 and the untested **set** is byte-identical. That is the
measurement the pin exists to force, and it is the mirror of the `ArgusV4DevBuy`
extraction, which deleted nine paths in one commit and said nothing.

#### 7.0 The untested pin moved twice, and only one of the moves is ours

After the rebase onto `7a0cf93` (PR #32 merged into `arc-chain` after this PR was
opened) the number is **41, not 42**:

| tree | libraries | paths | untested |
|---|---|---|---|
| `3526a8c` — the old merge-base | 8 | 162 | 43 |
| `7a0cf93` — `arc-chain` today | 8 | 161 | **42** |
| `HEAD` — this branch, rebased | 8 | 160 | **41** |

- **43 → 42, NOT OURS.** `ArgusV4HookedSplitter._net (via:_pushToken)` leaves,
  because `daaa586` pays the treasury in USDC and never in the launched token.
  `arc-chain` still pins 43 and **could not have noticed**: its library pin exits
  first, so its `--expect-untested` has not executed once since 2026-09-07.
- **42 → 41, OURS.** `ArgusV4HookedSplitter._allocate (via:_pushQuote)` leaves,
  because `_pushQuote(creator, …)` became `_accrueQuote`.

**Checked as a set, not as a count.** A count cannot tell a removed send from a
blinded one — that is precisely how `ArgusV4DevBuy` deleted nine paths while this
number went *down*. Both transitions were diffed over the full 162/161/160-row
path table: each removes **exactly one** row, it is the same row that left the
untested list, and no other row changed verdict.

🔴 **And the row a prior pass named was the wrong one.**
`ArgusV4Portal.launch (via:_devBuy)` was reported as the 42nd path, "added when the
dev buy landed". That was true **in its own epoch** —
`FIX_REBASE_ONTO_DEVBUY_SEAM.md:602` records it against a pin of 41 at **152**
paths, before `af9fa26` gave the census library sight. It is not true here. In this
accounting the row is present in **all five** censuses run for this question
(`19f8142`, `e5ab247`, `3526a8c`, `7a0cf93`, `HEAD`), so it never arrived and has
never left; the same grep that returns 0 for it returns the two rows above, which
is the control that makes that absence-of-movement a measurement. It is
*unexamined*, not a gap: the send behind it **reverts** (`RefundFailed`), the
census rates that send itself SAFE, and the `via:` row is the caller's view where
the failure branch sits inside the callee. All three `RefundFailed` sites
(`ArgusV4Portal.sol:1217`, `ArgusV4DevBuy.sol:113`, `ArgusPortal.sol:787`) carry a
test.

### 7.1 The census control the source comment cites — reproduced

`_allocate`'s comment claims mutant **O1** (swapping the dividend and creator
statements) takes the census from 0 violations to 1, naming two fields. Run here:

```
TOTAL VIOLATIONS: 1
  ArgusV4HookedSplitter._allocate  [RULE 1]  DEFECT
    (parks, and claimableQuote6, accountedQuote6 are NOT restored on the failure path)
```

**Exactly as the comment says.** That comment describes a real constraint.

---

## 8. RECORDED, NOT FIXED

### 8.1 🔴 Census RULE 1 is ADJACENCY-scoped, not dominance-scoped

**Named in the brief as mutant O2b. Measured here.**

`commitBlock` in `ordering-census.mjs` walks **backwards from the statement
containing the send, through consecutive sibling statements only**, and stops at
the first `IfStatement`/`Return`/`EmitStatement`/… So a field committed before a
non-reverting send is invisible to RULE 1 the moment anything in that stop-set
sits between them — even though it still dominates the send.

| mutant | shape | census |
|---|---|---|
| **O1** | `_accrueQuote(...)` immediately before the `_fundTracker` send | **VIOLATIONS 1** |
| **O2b** | the identical defect, with **one `emit` inserted between them** | **VIOLATIONS 0** |

**The same defect, one statement further away, is invisible.** The scoping is
deliberate and documented — "every field written before the send" is unsound and
the first draft of the instrument recommended a bug — but the limit is real and
is now written down. Not repaired: widening it is a change to a shared instrument
that eleven contracts are pinned against, and it is not this branch's to make.

### 8.2 `TransferFailed` is enforced by exactly one fork test the gate cannot run

`claim()`'s only failure path — now load-bearing, since it is the **sole** way the
creator's money leaves the contract — is asserted in exactly one place:

`MeasureInKindStranding.t.sol` `test_F1_aCreatorContractThatCannotReceiveNativeLosesItPermanently`
attributes the failure rather than assuming it:
`assertEq(bytes4(err), ArgusV4HookedSplitter.TransferFailed.selector)`.

It is a **fork** test. `make verify` runs `test`, which is
`forge test --no-match-path 'test/fork/*'`. **So the gate cannot run it**, and
`make test-fork` is not in `verify`. Recorded, not restructured.

---

## 9. WHERE MY OWN INSTRUMENTS WERE WRONG FIRST

Four, all caught by controls rather than by review:

1. **The mutation prover matched no test and exited 0.** `--match-test '^name$'`
   — forge matches the full *signature*, so the trailing `()` made every pattern
   miss. It printed `No tests found in project!` and would have scored all four
   cases as survived mutants **against tests that never ran**. Now a named
   failure, not a verdict.
2. **The frozen-line baseline said all 47 artifacts moved** — a symlinked `lib`
   absolutised every remapping into the metadata (§5).
3. **The stipend harness measured itself.** Recording `fired`/`completed`/`gasUsed`
   in storage cost most of the 100,000-gas budget, so the frame ran out of gas,
   every write was rolled back, and it reported *"the stipended call never reached
   the creator's code"* for a call that had reached it and done real work. The
   harness now writes **nothing**, and the detector is the pool price.
4. **`test_F2b`'s first draft used `ArbitraryCaller`** and failed — that contract
   can call but cannot receive (§6). The failure was the finding.

---

## 10. WHAT I REFUSED TO CONCLUDE

- **That the stipend window was worth anything specific.** Measured: the round
  trip fits and moves the price. Not measured: value extractable, or severity.
- **That `test_V3`'s gas ceiling is unrelated to this work.** It is red on both
  branches at the identical number, which makes it pre-existing — it does not
  make it harmless, and nobody has looked at why the refusal costs 2,123,073.
- **That `make verify` is green.** It is not, and cannot be here: it dies at
  `anchors` on four rotted mutants another window owns. `census`, `keeper` and
  `test` were each run directly instead, and are reported that way.
- **That the fork suite proves the money path end to end.** `make verify` runs
  `test`, which is `forge test --no-match-path 'test/fork/*'` — so **all 63 fork
  suites, including every one repaired here, sit outside the gate entirely** and
  `make test-fork` is not in `verify`. Nothing in this branch changes that. (An
  earlier draft of this line asserted "30 of the fork suites"; that number is
  from a different repository and was struck rather than carried.)
- **That the three silently-green tests are the only ones.** They are the ones a
  sweep of every creator-payout read in the seven affected files found. The sweep
  covered `creator.balance` and `balanceOf(creator)`; a test reading the creator's
  share by some other route would not have been caught by it.

---

## 11. WHAT CHANGED

| file | why |
|---|---|
| `Makefile` | `--expect-libraries 7 → 8` (§7) |
| `src/ArgusV4HookedSplitter.sol` | `_accrueQuote` NatSpec: the backwards security claim, corrected (§4). **No executable change** |
| `CREATOR_CLAIM_ONLY.md` | §0 and §10 rewritten against the measurement (§4) |
| `test/fork/ArgusV4HookedLine.t.sol` | `_claimed6` helpers on the base; `_readNetted` moved up; D1/V1/V4 |
| `test/fork/ArgusV4HookedSurface.t.sol` | **Z5 rebuilt**; X3's silent-green probe restored |
| `test/fork/AuditV4SplitLocker.t.sol` | **H1's control rebuilt**; A1/A2; two divisions guarded; **E2's silent-green probe restored** |
| `test/fork/AuditV4TaxHookAntiSnipe.t.sol` | **A3 rebuilt**; A2 + A2-control |
| `test/fork/AuditV4HookedPortal.t.sol` | F2, F2d |
| `test/fork/MeasureInKindStranding.t.sol` | A3/A4; **C2 and F2 rewritten as the deploy-blocker measurement**; `ReceivingCaller` + `test_F2b` added (§6) |
| `test/fork/ReworkV4Splitter2Measure.t.sol` | **the panic** — claim plumbing + control hoisted (§2) |
| `test/fork/MeasureStipendWindow.t.sol` | **new** — the gas measurement (§4) |
| `tools/remediate-claim-only/prove-claim-only-tests.mjs` | **new** — the four mutation proofs (§3) |
| `tools/remediate-claim-only/frozen-line.mjs` | **new** — the frozen-line instrument (§5) |

No broadcast, no deploy, no key.

🔴 **THE ONE `src/` EDIT IS A COMMENT, AND THAT IS MEASURED RATHER THAN ASSERTED.**
Rebuilding the splitter with and without the corrected NatSpec: deployed length
**17,588 both**, bytecode **not** identical, and **identical excluding the 53-byte
CBOR metadata trailer**. So this remediation changes the metadata hash of
`ArgusV4HookedSplitter` (and therefore the metadata of the seven artifacts that
import it) and **changes not one executable byte**. It does not touch
`ArgusV4TaxHook`, so no hook address moves (§5).
