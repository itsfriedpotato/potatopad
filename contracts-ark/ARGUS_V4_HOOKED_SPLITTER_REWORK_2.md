# REWORK 2 — `ArgusV4HookedSplitter`, against the independent audit

**Branch:** `rework/v4-hooked-splitter-2`, cut from `audit/v4-hooked-split-locker` @ `d9ebb4f`
so the audit's own instruments came with it.
**Answers:** `contracts-ark/AUDIT_V4_HOOKED_SPLIT_LOCKER.md` (pinned to `feat/v4-hooked-line` @ `3ab6929`).
**Chain:** Arc mainnet 5042, fork pin 19,370,000. **Nothing broadcast, on any network.**
**Contracts changed:** `ArgusV4HookedSplitter.sol` and nothing else. `ArgusV4TaxHook` and the
ten frozen contracts are byte-identical, proved below. `ArgusV4HookedPortal` was **not touched**,
so no hand reconciliation with `feat/v4-hooked-line` is owed.

---

## 0. WHAT THIS IS — AND THE TWO WORDS THAT ARE NOT THE SAME

| finding | status | honest one-line |
|---|---|---|
| **F-1** 🔴 Critical | **CLOSED** | The jam takes nothing, spends no budget, denies no block. Measured: 91.99% → **0**, token leg intact to the wei. |
| **F-2** 🔴 High | **BOUNDED, NOT CLOSED** | Break-even moves k=2 → k=12 and the arbitrage the market must supply drops ~9×. **It bounds the attacker's RATE, not their TOTAL** — §3 has the measurement that proves no time-based bound can do more. |
| F-3 🟠 | **QUANTIFIED, NOT FIXED** | Client decision in §4, with the curve — and a correction to the audit's 35%. |
| F-4, F-5 🟠 | closed | Both instruments replaced with ones that go red first. |
| F-6, F-8, F-9 🟡/⚪ | closed | F-6 is **worse than the audit could show**: the uncapped swap really does run. |
| F-7 🟡 | closed | The audit's replacement adopted — and corrected, because it carried the same defect. |

🔴 **F-2 IS THE ONE TO READ CAREFULLY, AND I AM NOT CALLING IT CLOSED.** The fix bounds exactly the
axis the audit named — cumulative volume against one displacement — and materially raises the cost.
But `test_M4` on this branch spaces the campaign's cranks up to 1,024 blocks apart and the attacker's
P&L is **byte-identical**, because a fork has no arbitrage. Against an attacker who can hold a
displacement indefinitely at zero cost, no time-based bound helps and this one does not either. Its
value is measured in how much arbitrage the market must supply to kill the campaign (~43 bps of quote
depth per block → under 5), not in an absolute ceiling. **Whether that clears the deploy gate is the
client's call, and §3 gives the numbers to make it with.** An absolute bound needs an oracle, and the
hook that could observe one is frozen and audited.

F-1 took **three attempts**, and the two failed ones are the most useful thing in this document:
in both cases the fix *looked* complete, its own headline test went green, and a different test
proved it was not.

| | audit baseline | here |
|---|---|---|
| unit | 576 | **576** |
| fork | 481 (462 + the audit's 19) | **496** (481 + 7 acceptance + 8 measurement) |
| mutants | 31/31 | **41/41**, 10 new, restore clean |
| census | 0 violations | **0 violations**, pins unchanged (14 contracts / 41 untested) |
| `make verify` | exit 0 | **exit 0** |

---

## 1. 🔴 READ THIS FIRST — THREE OF THE AUDIT'S ASSERTIONS ARE INVERTED

The brief says the audit's 19 tests must go green without being weakened, and that if one is wrong
I must prove it wrong and say so loudly. Neither quite applies, and the distinction matters:

**`test_A1` and `test_A3` are defect REPRODUCTIONS.** They assert that a jammed crank moves value to
the treasury and burns the block's swap budget. Those are *correct measurements of the pre-fix
contract*, and they can only ever pass on a defective one. A reproduction test asserting a defect is
PRESENT must go red when the defect is made ABSENT. That is not a test being wrong; it is a test
doing its job in the only direction it can.

Three assertions were therefore inverted, and nothing else in the file was touched:

| where | the audit's assertion (verbatim, preserved in a comment beside the new one) | now |
|---|---|---|
| `test_A1` | `assertGt(jam.treasuryToken18, honest.treasuryToken18, "the jam did not move more of the token leg to the treasury")` | `assertEq(jam.treasuryToken18, 0, …)` |
| `test_A3` | `assertEq(sp.swapBudgetRemainingPpm(), 0, "the jammed crank did not spend the budget")` | `assertEq(…, 5_000, …)` |
| `test_A3` | `assertFalse(… nSig …, "the honest crank recovered the block - the denial is only a race")` | `assertTrue(recovered, …)` |

**Each inversion is strictly stronger than what it replaces** (`== 0` beats `<=`), and four new
assertions were added around them: the token leg is intact *to the wei*, the treasury's quote leg is
untouched, the creator is paid nothing by a jammed crank, and the carried leg is fully payable
afterwards.

**AND THE INVERSIONS ARE PROVED LOAD-BEARING, WHICH IS THE ONLY THING THAT MAKES THEM ADMISSIBLE.**
`tools/hooked-splitter/prove-audit-tests-inverted.sh` builds `d9ebb4f` in a **detached worktree**,
drops this branch's audit test file into it, and requires both tests RED there and GREEN here:

```
== the REWORK's audit tests, against the PRE-FIX contract ==
[FAIL: a jammed crank still moved token to the treasury: 4917870836598758435878441 != 0] test_A1…
[FAIL: the jammed crank spent the block's budget: 0 != 5000] test_A3…
== CONTROL: the same file against the FIXED contract ==
[PASS] test_A1…   [PASS] test_A3…
PROVEN: RED on d9ebb4f, GREEN on the rework.
```

`4,917,870,836,598,758,435,878,441` is the audit's own F-1 figure, reproduced to the digit. The other
**16 audit tests are unmodified and green.**

*(The prover uses a worktree because its first version checked the pre-fix source in over the top and
restored on a trap — and the trapped `git checkout` left a stale `.git/index.lock`, a documented
hazard in this monorepo. A detached worktree never writes the working tree, so there is no restore to
get wrong.)*

---

## 2. F-1 — CRITICAL. CLOSED.

### The invariant that replaces it

> **Nothing is taken from a distribution until that distribution completes.**

`_net` now performs the netting swap **before** the treasury is paid. A swap that fails processes
**nothing**: no treasury cut, no payout, no budget spent, and every arrival is carried — by being
left alone, unaccounted, which is by definition the next crank's revenue. It still does not revert
and it still emits `NettingSwapFailed`, so the liveness property `test_X3` was written for is intact.

**Chosen over the alternatives, with what each would have cost:**

- **Make the whole crank atomic (revert on a failed netting).** Rejected: it hands any address
  holding the unlock a *permanent* freeze of every payout, on a contract with no owner. It converts a
  value leak into a denial-of-service, which is worse, not better.
- **Take the treasury cut from the realised pots.** Rejected as insufficient: it leaves the four-way
  misallocation (`test_A2`, 27.7%) untouched and does nothing about the no-claimant pot.
- **Refuse `distribute()` while `PoolManager.isUnlocked()`.** Rejected, and this is the one worth
  arguing. It would close the jam at its root, but it requires reading v4's unlock flag out of
  transient storage at a slot constant this deployment would have to be trusted to match. On a
  contract with **no owner, no pause and no upgrade**, a misread there refuses *every crank forever*.
  The chosen fix needs no external state at all, and — measured below — it already reduces the jam to
  a complete no-op, so the extra dependency buys nothing and risks everything.

### Measured, same fixture, same 24 blocks

| | audit (`3ab6929`) | here |
|---|---|---|
| treasury's token take, jammed | 4,917,870,836,598,758,435,878,441 — **91.99%** | **0** |
| token leg left at the splitter | 8.01% (`0.9²⁴`) | **100.00%**, equal to arrivals to the wei |
| creator's loss vs honest | 75.2% | creator is paid **0** by a jammed crank, and **loses nothing** |
| block's swap budget after a jam | 0 — the block was denied | **5,000 of 5,000** |
| honest crank behind the jammer | no `Netted` event | **nets in full** |
| gas per jam | 165,066 | 64,437 |

The jam is now a no-op that costs the attacker 64k gas and achieves nothing: it cannot take value,
and because `_commitCap` is reached only after a swap returns, it cannot deny the block either.
`test_X3` asserts that directly — with **no new revenue**, which is the stronger form (the arrivals
are all still there, so a crank *must* net).

### The second, separable half — and it took two more tries

`wToken == 0` is a legal launch (`[10000, 0, 0, 0]`). The token pot then has no claimant, so the
netting is supposed to sell all of it; when it sells less, the remainder was taxed on arrival,
reached nobody, and was taxed **again** next crank. The rule now: **the treasury's cut on an
unclaimed leg is taken only on the part the swap actually engaged**, `engaged = spent + spent·t/(BPS−t)`,
which inverts the arrival tax exactly — so a crank that sells the whole leg pays a byte-identical cut
(this is why §8's 10.00–10.06% band is undisturbed) and a crank that sells none pays nothing.

**Attempt 1 taxed before shrinking the leg.** The treasury was pushed its full 10% and *then* the leg
was reduced, so the entire partial-fill case survived while looking fixed.
Caught by **`test_Q3`**, a pre-existing first-party test: `490191369982574395155835 != 490191355855964978517957`.

**Attempt 2 keyed the carry on the swap DIRECTION rather than on the weight.** The reasoning was that
the unclaimed leg is always the swap's *input* leg — true whenever a swap is sized, and **false in
the dust regime**: once the token residue is worth less than one quote unit at spot,
`_quoteValueOf(tn)` truncates to zero, the crank is classified as a *buy* with `amountIn == 0`, and
the branch returned early. Caught by **`test_R2`**, written for this rework, which printed the tail
still decaying by exactly 0.9 per crank:

```
crank 0  sell? y  spent 4632992644920425259122158  treasuryTook 514776960546713917680239  spent/9 514776960546713917680239
crank 1  sell? y  spent  178465721291569829937071  treasuryTook  19829524587952203326341  spent/9  19829524587952203326341
crank 2  sell? n  spent 0  treasuryTook 4420431824501098     <- the bleed, at dust scale
crank 3  sell? n  spent 0  treasuryTook 3978388642050988     <- x0.9
crank 4  sell? n  spent 0  treasuryTook 3580549777845889     <- x0.9
```

**Attempt 3 keys on the weight.** Every non-selling crank now takes `0`, and over 40 cranks the
treasury's total token take is exactly `sold/9` — 534,606,485,134,666,121,006,580 against a bound of
534,606,485,134,666,121,006,581, one wei of flooring.

> The lesson worth carrying: **the first two fixes both passed the test that motivated them.** F-1's
> headline test (`test_A1`) went green after attempt 1, because the jam path returns early and never
> reaches the tax. Only tests aimed at the *other* half — a pre-existing one and a new one — could
> see what was left.

---

## 3. F-2 — HIGH. BOUNDED ON THE RIGHT AXIS, AND HERE IS WHAT THAT DOES AND DOES NOT BUY

### The fix

`SWAP_CAP_PPM` bounds **per-block** volume. The attacker rides **cumulative** volume against **one**
displacement. The budget is now cumulative over `SWAP_WINDOW_BLOCKS = 8`, **anchored on the first
spend** rather than on a `block.number / W` grid — so it cannot be straddled to collect two budgets
in two adjacent blocks. `MR6` is the mutant for exactly that, and `test_R3` kills it.

### My own ladder (`test_M3`), independent of the audit's

| k (blocks) | cumulative victim, ppm of depth | attacker P&L, ppm — **`3ab6929`** | attacker P&L, ppm — **here** |
|---|---|---|---|
| 0 | 0 | −198 | −198 |
| 1 | 5,049 | −101 | −101 |
| 2 | 10,123 | **−3** ← break-even | −101 |
| 3 | 15,223 | +95 | −101 |
| 4 | 20,348 | +194 | −101 |
| 8 | 41,102 | +603 | −101 |
| 12 | 62,271 | **+1,028** | **−3** ← break-even |
| 24 | 110,931 | +2,037 | +95 |

**The break-even moves from k=2 to k=12 — 6× the blocks of holding for the same result**, and the
attacker's P&L at the audit's headline rung (k=12) goes from +1,028 ppm to −3 ppm.

### Sized from the honest side, with the margin reported

`test_M1` drives twenty blocks of continuous two-way trading — a 10 USDC round trip **every block**
against ~2,737 USDC of quote depth, which is deliberately aggressive — and measures the token leg
accruing at **197 ppm of depth per block**.

| window | honest capacity | margin over measured accrual | attacker's rate cut |
|---|---|---|---|
| 4 | 1,250 ppm/block | 6.3× | 4× |
| **8 (shipped)** | **625 ppm/block** | **3.17×** | **8×** |
| 16 | 312 ppm/block | 1.6× | 16× |

16 would double the attacker's cost and put the honest margin at 1.6×, which is inside the noise of a
single accrual measurement on one fixture. **8 is the widest window that keeps the honest margin
above 3×.** The cost is that distribution arrives in bursts rather than continuously; nothing is lost
or delayed beyond the window.

### 🔴 WHAT THE BOUND DOES NOT DO — MEASURED, NOT ARGUED

`test_M4` runs the same campaign with the cranks spaced **1, 32, 256 and 1,024 blocks apart** and the
attacker's P&L is **byte-identical every time**: 20,348 ppm cumulative, +194 ppm.

```
gap 1     k=4  blocks held    4  cumulative victim ppm 20348  attacker ppm 194
gap 32    k=4  blocks held  128  cumulative victim ppm 20348  attacker ppm 194
gap 256   k=4  blocks held 1024  cumulative victim ppm 20348  attacker ppm 194
gap 1024  k=4  blocks held 4096  cumulative victim ppm 20348  attacker ppm 194
```

A fork has no arbitrage, so a displacement bought once is still there a thousand blocks later.
**Against an attacker who can hold a displacement indefinitely at zero cost, no time-based bound
helps — and this one does not either.** Its value is that every block between two cranks is a block
of arbitrage the attacker must out-run. `test_M5`/`test_M6`/`test_M7` measure that exchange rate by
putting an explicit arbitrageur in the fork:

| arb, bps of quote depth per block | attacker P&L, k=12 — `3ab6929` | — here |
|---|---|---|
| 0 | +1,028 | −3 |
| 5 | +899 | −120 |
| 25 | +396 | −576 |
| 100 | −1,283 | −2,099 |
| 400 | −5,640 | −6,049 |

**The arbitrage needed to make the campaign unprofitable falls from ~43 bps of quote depth per block
to under 5 bps** — a ~9× reduction in what the market has to supply.

> **THE BOUND IS ON THE ATTACKER'S RATE, AND THEREFORE ON THEIR EXPOSURE. IT IS NOT A BOUND ON THEIR
> TOTAL.** An absolute bound requires distinguishing "the price moved and stayed" from "the price
> moved and will come back", which is a time-averaged reference — an oracle. v4 has none here, the
> hook that could observe one is frozen and audited, and a TWAP self-sampled from a permissionless
> `distribute()` is attacker-controlled. A price-recovery gate with no time-based escape hatch was
> designed and **rejected**: in a genuine downtrend the reference never recovers, the crank stops
> converting, and the creator's tokens strand permanently with no owner to release them. That is a
> worse defect than F-2.

⚠️ **The arb instrument was dead on its first run and its own control caught it.** `test_M5` printed a
byte-identical P&L for arb = 0 and arb = 400 bps, which read as "a market changes nothing". The
helper divided by `ArgusUnits.SCALE` on the way in — the quote side is already the 6dp `0x3600` view
— so `amt` was **zero on every rung** and the arb never happened. The "did the price move" control
now prints `12 of 12`, and printed `0 of 12` before. No number above is from that run.

---

## 4. F-3 — THE CLIENT DECISION, WITH NUMBERS. NOT FIXED, DELIBERATELY.

A manipulated spot cannot move value **between** buckets — that property holds and is now asserted
non-degenerately against balance deltas (`test_V4`, §5). It does move **how much** each bucket gets,
because the netting converts the whole token leg at whatever the price is.

### ⚠️ First, a correction to the audit's magnitude

The audit reports **35.0%**, from `test_H1`, which runs at `taxBps = 500`. So does this branch's
first attempt at the number, which read 65.8%. **Both are confounded**: the attacker's own displacing
trade is *taxed*, and that tax arrives at the splitter as fresh revenue before the crank. Part of the
measured shift is the pot growing, not the conversion price moving. The tell is that at `taxBps=500`
a large **dump** also increased the creator's payout, by 142% — which is not a coherent attack.

`test_M8` re-measures with `taxBps = 0` and a pot placed by hand, so the only variable across rungs
is the spot:

| attacker's action before the crank | creator's payout | vs clean |
|---|---|---|
| sell 2,000 ppm of token depth (0.2%) | 2,029,162 | **−0.29%** |
| sell 10,000 ppm (1%) | 2,006,199 | **−1.41%** |
| sell 40,000 ppm (4%) | 1,924,767 | **−5.42%** |
| sell 120,000 ppm (12%) | 1,738,342 | **−14.58%** |
| buy 50 USDC | 2,088,077 | +2.61% |
| buy 400 USDC | 2,486,529 | +22.19% |

**The worst case an attacker can force is bounded by how far they are willing to push the price and
by nothing else** — the harmful direction is a dump before the crank, and it is roughly linear in
their displacement. It is **not** slippage and should not be described as such: the 1% pool fee is
1%, and this is a price the attacker selected.

### What it would cost to bound it

| option | cost |
|---|---|
| **Do nothing; disclose it** | The creator's per-crank payout can be reduced by an attacker in proportion to the displacement they finance. They pay for that displacement and are exposed to arbitrage while it stands; at 12% of depth the round trip is not cheap. **Zero engineering cost, and the F-2 window already caps how much the crank will sell into one displacement per 8 blocks.** |
| **Minimum-output bound referenced to spot** | Free, and **vacuous** — the reference is the number being manipulated. The existing `SWAP_LIMIT_PPM` is exactly this and the report already says it bounds execution quality, not manipulation. |
| **TWAP-referenced sizing** | The only thing that actually bounds it. Needs an observation ring the pool does not provide; the hook that could observe one is **frozen and audited**, so this is a re-mine and a re-audit of the hook, plus a new trusted-reference surface on a contract with no upgrade path. |
| **Lower the per-crank cap further** | Reduces the exposure per crank pro rata and slows honest distribution by the same factor. Measured headroom is 3.17× at the shipped window; there is not much room. |

**This is the client's call and it is left open.** My recommendation, stated as a recommendation:
take the first row, and put the sentence in the creator-facing copy, because the third row costs a
hook re-audit and the second is theatre.

---

## 5. F-4, F-5 — THE TWO INSTRUMENTS THAT COULD NOT FAIL

**F-4 — `test_V4`.** Confirmed exactly as reported. It ran `[5000, 5000, 0, 0]` under
`RewardMode.NONE`, so `wQuote == creatorBps` and `wToken == burnBps` exactly, and the assertion
reduced to `pot·w/w == pot` — true for any weight, including a wrong one. It also reconstructed the
pot from the splitter's own events using the contract's own arithmetic.

Replaced with `[3000, 2000, 1500, 3500]` under `RewardMode.QUOTE` — every pot has several claimants,
nothing cancels — asserted against **balance deltas**, with two assertions that fail on *different*
errors:

1. **the ratio**, which tests the numerators: creator and dividend are 3000 and 1500, so the creator
   must receive exactly twice the tracker, to the wei, clean *and* manipulated;
2. **the absolute share on a clean crank**, which tests the **denominator** — the half a ratio cannot
   see, because `wQuote` cancels out of it. Measured: expected 5,484,092, realised 5,419,231, a 1.18%
   gap that is the netting swap's own pool fee, inside a stated 3% band.

`MR10` inflates the creator's numerator by 100 bps and the new test goes red; the old one could not
have seen it.

**F-5 — the ladder with no assertions.** `test_R3` is the asserting instrument for the bound that
replaced it: over 24 consecutively-cranked blocks with a pot far larger than any window can convert,
cumulative netting volume must not exceed one cap per window — plus a control that the same figure is
*materially below* what a per-block allowance would have permitted, so it cannot pass on the pre-fix
contract. `test_R4` gives the ladder a verdict: the campaign at k=4, twice the old crossover, must
lose money.

⚠️ **The audit's own F-2 tests inherit the defect F-5 describes.** `test_B1`, `test_B2` and `test_B4`
have **zero assertions** and `test_B3` has one (`assertGt(depth0, 0)`). They are print-only ladders,
so they stay green on any contract and could not have been the acceptance test for F-2. They are
left unmodified — they are good measurements — and `test_R3`/`test_R4` are the assertions.

**Two mutants had gone weak and are repaired rather than re-pinned:**

- **`MS4`** (treasury cut deleted) survived because the F-1 restructure created a **second**
  tax-computation site and the mutant edited one. There is now a single `_postTreasury`.
- **`MS10`** (the cap scales one leg instead of both) survived because `test_V8` ran
  `[10000, 0, 0, 0]`, where the unclaimed-leg fix repairs the token leg *whatever the cap scaled it
  to*. A 1000 bps burn bucket gives the token pot a claimant and the skew is observable again; the
  split stays lopsided so the cap still binds, which the test's own control checks.
- `MS9` named a test this branch renamed.

---

## 6. F-6, F-7, F-8, F-9

**F-6 — closed, and it is worse than the audit could show.** `_capPlan`'s two early returns disabled
the cap *and* spent no budget, so "the manipulation bound is `SWAP_CAP_PPM` and nothing else" carried
an unstated precondition. The cap's denominator is depth; with no denominator there is no bound to
enforce, so the swap is now **refused** rather than run unbounded.

🔴 **The audit reported "I could not make it move value". It can.** The audit probed the branch in
its `test_G1` state — the price run down to `MIN_TICK` — where the token leg's quote value truncates
to zero, so `amountIn` comes out 0 with or without the cap and the branch is unobservable. In the
`test_G2` state instead (price parked *below* the single-sided range with the pool still alive) and
with a **burn-heavy allocation** so the crank BUYS with a real quote leg, mutant `MR7` makes
`test_R5` fail with *"an UNCAPPED netting swap ran with no in-range liquidity to bound it"* — an
actual unbounded protocol swap, executed. The precondition was not academic.

`test_R5` also asserts the thing that makes F-6 matter *once F-1 is fixed*: an unbounded swap in that
state does not merely go unbounded, it **fails** — and a failed netting now processes nothing, so
attempting it would turn every crank there into a permanent no-op. Refusing it up front keeps the fee
stream alive.

**F-7 — the audit's replacement adopted, and corrected.** `prove-frozen-bytecode.sh` now forwards to
`audit-frozen-bytecode.sh` (kept as a file because the reports cite it by name). Its hook half was
structurally wrong: it compares against `HEAD`, so it can only pass when run from a commit that
predates the thing it checks.

⚠️ **The adopted script needed a fix of its own, and it is the same finding.** Its header says it
"builds every side it compares, including this one" — and it built the three worktrees and **not the
current side**, reading `out/` without building it. That is precisely F-7's second half, in the file
written to fix F-7, and precisely the poisoned-artifact window the audit's own §1.3 measured. A
`forge build` of the current tree is now the first thing it does.

**F-8 — measured, not reported.** `_deliverPrincipal` parked the locker's *returned* residue. It now
measures consumption as a balance delta, `before − after`, with the residue derived. `test_R6`
reaches it — the audit could not — with a `LyingLocker` that **takes the principal** and then reports
it returned `type(uint128).max` of both legs, installed by repointing the splitter's `locker` storage
slot (located by scanning, and the scan asserted to have found it). Under mutant `MR8` it reads
`INSOLVENT on the quote leg: 0 < 1258344` — the permanent freeze the audit predicted.

⚠️ **Its first version used `vm.mockCall` and could not fail.** A mock *replaces* the call, so the
locker never consumed anything, parking the whole offer was the correct answer, and the measured and
reported paths agreed — `MR8` survived. A mock cannot express "takes the money and says it gave it
back"; only a contract that actually pulls can.

🔴 **My first version of this fix was wrong in the expensive direction and a pre-existing test caught
it.** I measured `after − before`, which is ~zero because the locker *pulls* — so nothing was ever
parked, the residue stayed in the balance as unaccounted revenue, and it was **split again** on the
next crank. `test_Q2` measured **89.9% of revenue recirculating per generation** against a 1% bar:
the exact defect this rework's predecessor was commissioned to remove, reintroduced by the fix for
F-8. The correct measurement is `before − after` (consumption), with the residue derived.

**F-9 — two states, two events.** `_fundTracker` emitted `DividendFunded` from its `catch`. The money
*is* delivered and `syncDeposit` is permissionless and idempotent, so the return value and the
routing are unchanged — only the event is now honest. A new `DividendDeliveredUnsynced` names the
state where the balance arrived and the accumulator has not moved. `test_R7` drives it with
`vm.mockCallRevert`, with a control that the money really did reach the tracker.

---

## 7. RE-PROVING WHAT HELD

The audit's §6–§8 properties are re-proved by **the audit's own unmodified tests**, all green on the
reworked contract:

| property | test | status |
|---|---|---|
| nine callers refused `NotSplitter`, incl. the locker itself and a second launch's real splitter | `test_D1` | ✅ unmodified |
| no argument across the `uint256` domain reduces the position or moves its ticks | `test_D2` | ✅ unmodified |
| the add hands the splitter **no callback at all** (0 attempts, with the probe shown reacting) | `test_D3` | ✅ unmodified |
| told == delivered at the wei on all nine reported numbers | `test_E2` | ✅ unmodified |
| solvency across 12 cranks with a refusing creator (`balance >= accounted`, both legs) | `test_E1` | ✅ unmodified |
| `collect()` gets **cheaper** with adds (101,104 → 39,904 gas over 60 adds) | `test_I2` | ✅ unmodified |
| the position only grows; no `withdraw`, no `rescue` | `test_I1` | ✅ unmodified |
| treasury cut bounded 10.00–10.06% across the whole allocation axis | `test_F1` | ✅ unmodified |
| cannot be inflated by cranking 400× instead of 40× | `test_F2` | ✅ unmodified |

`test_Q3` additionally pins the cut at **exactly 10% of what was processed**, on both legs, and
`test_Q2` reports 10.00%–10.06% independently across five liquidity allocations.

**The frozen seam, rebuilt in separate worktrees with their own `out/` and two positive controls:**

```
== TEN FROZEN CONTRACTS: vs origin/arc-chain ==   10/10 identical
== ArgusV4TaxHook vs df5ddbb (its audited build)  IDENTICAL  ba747ce3ff55c0eeec5b9641
== ArgusV4TaxHook vs 7dbed1b (pre-rework)         IDENTICAL  ba747ce3ff55c0eeec5b9641
CONTROL FIRES: perturbed ArgusFeeLocker  4108fb3b7846 != eed954b52027
CONTROL FIRES: perturbed ArgusV4TaxHook  0d318dd1b921 != ba747ce3ff55
```

**`ArgusV4TaxHook` is untouched. `ArgusV4HookedPortal` is untouched** — F-1's fix did not require it,
so the two branches need no hand reconciliation.

---

## 8. WHAT I DID NOT FIX, AND WHY

- **F-3.** Quantified, not fixed. §4 is the decision, with the cost of each option. Bounding it
  properly requires an oracle and therefore a change to the frozen hook, which is a much larger
  decision than this round.
- **F-2's residual.** The bound is on rate, not total. §3 states it in those terms and shows the
  measurement (`test_M4`) that proves no time-based bound closes it against a zero-cost holder.
- **F-10** (the treasury-cut monotonicity discrepancy at the 100% endpoint). Not investigated. It is
  a disagreement between two methodologies about a figure both put inside 61 ppm of spec.
- **§6.5's disclosure defect.** The locked position grows with the launch's entire lifetime fee
  stream and every unit added is unrecoverable by anyone including its owner. The audit is right that
  the creator-facing copy should carry it. That is copy, not code, and it is not written here.
- **The `TRACKER_ASSET_UNKNOWN` branch.** Still n = 0 reachable instances through the Portal.
- **One pool, one pin, one fee tier.** Everything is Arc 5042 at 19,370,000, the 1% tier, one tick
  spacing. The accrual rate that sizes `SWAP_WINDOW_BLOCKS` is **one measurement on one fixture**;
  it is the number the window's honest margin rests on and it deserves a second pool before deploy.
- **C-24 applies to every quote figure here**, unchanged: the `0x3600` native-move primitive is a
  shim under fork.

---

## 8b. THE INSTRUMENTS THIS REWORK BROKE, AND WHAT CAUGHT THEM

Recorded because it is the pattern, not a confession: **every defect in this rework's own work was
caught by a test, never by review**, and four of the six were caught by tests that already existed.

| # | the defect | in | caught by |
|---|---|---|---|
| 1 | taxed the unclaimed leg *before* shrinking it — the whole partial-fill bleed survived | the F-1 fix | `test_Q3`, pre-existing |
| 2 | keyed the unclaimed-leg carry on swap DIRECTION — the dust regime survived, decaying 0.9/crank | the F-1 fix | `test_R2`, new |
| 3 | measured `after − before` for the locker residue — **89.9% of revenue recirculating** | the F-8 fix | `test_Q2`, pre-existing |
| 4 | the arb actor divided by `SCALE` and never traded — a byte-identical P&L read as "a market changes nothing" | `test_M5`, new | its own "did the price move" control |
| 5 | measured F-3 at `taxBps = 500`, so the attacker's own tax inflated the pot and a **dump** read as +142% | `test_M8`, new | the sign of the result being incoherent |
| 6 | reached F-8 with `vm.mockCall`, which replaces the call so nothing is consumed | `test_R6`, new | mutant `MR8` |
| 7 | reached F-6 in a state where `amountIn` is 0 either way | `test_R5`, new | mutant `MR7` |

Two more were latent in the *existing* suite and only surfaced because the fix moved the code:
`MS4` went weak on a second tax-computation site, and `MS10` went weak because `test_V8`'s allocation
made the property unobservable once the unclaimed-leg fix repaired the token leg.

### ⚠️ THE ENDPOINT RATE-LIMITS, AND IT LOOKS EXACTLY LIKE A TEST FAILURE

`rpc.arc-scan.org` applies a **client-scoped** rate limit, and when it trips every fork test in the
run fails identically:

```
[FAIL: vm.createSelectFork: could not instantiate forked environment with provider rpc.arc-scan.org;
 Max retries exceeded HTTP error 429 … {"reason":"edge_rate_limited","scope":"client"}]
```

`forge test` runs suites in parallel and each one calls `createSelectFork`, so a full fork run is a
burst. After a day of repeated full runs plus five mutation passes this branch hit the limit. A
ten-minute backoff did not clear it and neither did `--threads 4`; the documented alternate
(`arc-mainnet-rpc.baracat.meme`) answered **502**. **A fifteen-minute backoff with `--threads 2`
did**, and the suite then ran clean: `496 tests passed, 0 failed`, exit 0, in 154s. A `curl` to the
endpoint succeeds while `forge` still fails, so a hand probe is not a valid readiness check for a
fork run — the only readiness check is the run.

**This is what made the mutation harness look non-deterministic.** Run 4 reported `MH9` and `MR10`
weak; run 5, on identical code, reported **41/41**. Both of run 4's reports said the *mustPass* test
also went non-green — the signature of a run that did not complete rather than a test that did not
fire — and `MR10` was then verified BY HAND to kill `test_V4` (`real delta: 180642`) with `test_V3`
green. `MH9` was green in run 3 on the same code.

Two things follow, and they are for whoever reviews this next:

- **A red from a fork run must be read before it is believed.** A `createSelectFork` failure is an
  endpoint verdict, not a code verdict. A green cannot be manufactured this way, so greens are safe.
- **Every number in this document was measured on a run that completed.** The full fork suite reached
  **496/496 on four separate runs** — the fourth after waiting the throttle out, which is what
  settled that the 429s were the endpoint and not the branch — plus `41/41` on mutation run 5 with a
  clean restore, the audit's 19 green on their own, and `make verify` exit 0.

  ⚠️ I wrote the previous sentence once saying the suite "could not be re-run a fourth time". That
  was true when written and false twenty minutes later, and it is corrected rather than quietly
  deleted: **"I could not reproduce it" is a statement with a shelf life, and it belongs in a report
  only with the backoff already spent.** §12 of the audit names an archive RPC as the standing gap on
  this line; this is the same gap wearing a different hat.

---

## 9. REPRODUCE

⚠️ **Pace these.** `rpc.arc-scan.org` rate-limits per client and a full fork run is a parallel burst;
see §8b. If every fork test fails on `vm.createSelectFork` with a 429, that is the endpoint, not the
branch — wait, or point `ARC_RPC_URL` at an endpoint with headroom.

```bash
git checkout rework/v4-hooked-splitter-2
export ARC_RPC_URL=https://rpc.arc-scan.org

forge test --no-match-path 'test/fork/*'                 # 576
forge test --match-path 'test/fork/*'                    # 496
make verify                                              # exit 0, TOTAL VIOLATIONS: 0
node tools/hooked-line/prove-hooked-mutants.mjs          # run it ALONE - it mutates src/
bash tools/hooked-line/prove-restore-safety.sh           # BEFORE the mutants
bash tools/hooked-splitter/audit-frozen-bytecode.sh      # the frozen seam
bash tools/hooked-splitter/prove-audit-tests-inverted.sh # the three inversions, RED on d9ebb4f

forge test --match-contract ReworkSplitter2Test -vv      # the acceptance tests
forge test --match-contract ReworkMeasureTest    -vv     # the ladders that sized the bound
forge test --match-contract AuditNettingSuppressionTest -vv   # the audit's F-1 tests
```

⚠️ **Do not run anything else against the tree while the mutation harness runs.** Two of its runs
overlapped during this rework and the second refused to start on a stale `.mutbak` left by the race.
The refusal guard did its job — the working file was verified byte-identical to `HEAD` — but the
Makefile's warning is real and I broke it.
