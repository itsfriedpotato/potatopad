# REWORK 3 — `ArgusV4HookedSplitter`, against the independent audit of rework 2

**Branch:** `rework/v4-hooked-splitter-3`, cut from `rework/v4-hooked-splitter-2` @ `f3969f8`.
**Answers:** the independent audit of rework 2, and `AUDIT_V4_HOOKED_SPLIT_LOCKER.md` F-2/F-6 where they moved.
**Chain:** Arc mainnet 5042, fork pin 19,370,000. **Nothing broadcast, on any network.**
**Contracts changed:** `ArgusV4HookedSplitter.sol` and nothing else. The ten frozen contracts and
`ArgusV4TaxHook` are byte-identical, proved below with two positive controls.
**`ArgusV4HookedPortal` was not touched.**

---

## 0. STATUS

| finding | status | honest one-line |
|---|---|---|
| **A-1** 🔴 Critical | **CLOSED** | The locker's harvest was parked as principal. Reproduced to the wei — parked = harvest + residue exactly — and the residue now comes from the only number that can separate the two forwards. |
| **F-2** 🔴 High | 🔴 **BOUNDED, NOT CLOSED** | Two candidate bounds were tested this round. One is **refuted by measurement** and was removed from the tree. The other bounds the cap's *denominator*, not the attacker's total. §4 has the numbers. |
| **F-6 second half** 🟠 | **CLOSED** | Both of `_capPlan`'s refusals distributed the pot **un-netted** — treasury paid, burn paid, **creator paid zero**. They now carry. |
| F-8 | still closed, by a different mechanism | The freeze is now prevented by a solvency clamp rather than by distrusting the locker's report — which is what let A-1 be fixed without reopening it. |
| test_Q2 numerator | corrected | Measured as arrival, not as what a crank processed. Proved verdict-preserving on both trees. |
| F-6 / A-7 at −50 ticks | ⬜ **DEFERRED** | Not investigated. See §8. |
| F-1 | closed, not re-litigated | The audit hunted the third regime at both weight extremes and found none. Untouched here. |

| | rework 2 | here | ON `arc-chain` |
|---|---|---|---|
| unit | 576 | **576** | **578**, unchanged by this branch |
| fork | 496 | **504** (+8) | **764** = 746 + 8 here + 10 from the verification round |
| mutants | 41/41 | **44/44**, 4 new, 1 retired, restore clean | **58** entries, the union with arc-chain's fourteen Portal mutants |
| census | 0 violations | **0 violations** | **0 violations** |
| `make verify` | exit 0 | exit 0 | see the note below |

**The `arc-chain` column is the integration's measurement, not this round's, and two entries in it
need saying plainly.** The three suite counts are absolute rather than comparable: this branch's 576
and 504 were taken on a tree that did not carry arc-chain's anti-snipe window, its dev buy or its
Portal remediations, so the honest statement is the DELTA, and the delta is exactly the eight fork
tests this round adds and the ten the verification round adds, with the unit count untouched because
neither round adds a unit test.

**`make verify` does not exit 0 on `arc-chain`, and it did not before this merge either.** The census
half reports `TOTAL VIOLATIONS: 0` and `contracts: 14` as it should, and then trips its
untested-path tripwire: `COULD NOT EXAMINE 42 OF THEM, EXPECTED 41`. That number reads **42 of 151
on `c43d848` with this branch's splitter reverted**, which is to say the tripwire was already
standing before either of these rounds was merged, and the 42nd path is arc-chain's own
`ArgusV4Portal.launch (via:_devBuy)`. **Nothing here moved it, and it is deliberately not adjusted
here**, because the expectation is a tripwire whose whole value is that somebody looks at the new
path before raising the number, and the person who should look is whoever owns the dev buy.

---

## 1. 🔴 TWO CORRECTIONS TO REWORK 2's OWN RECORD, BEFORE ANYTHING ELSE

**Its §3 `test_M4` transcript is not that branch's output.** Measured on `f3969f8` itself:

```
gap 1     k=4  swaps 1  cumulative victim ppm  5049  attacker ppm -101
gap 32    k=4  swaps 4  cumulative victim ppm 20348  attacker ppm  194
gap 256   k=4  swaps 4  cumulative victim ppm 20348  attacker ppm  194
gap 1024  k=4  swaps 4  cumulative victim ppm 20348  attacker ppm  194
```

The report prints `20348 / +194` for **all four** rows and calls them byte-identical. The gap-1 row is
its *pre-fix* column: at a gap of one block the window binds and the campaign **loses** 101 ppm.
The conclusion it drew survives — the attacker waits the window out for nothing — but the evidence
printed for it was wrong, and **anything inherited from that table is unverified.**

**The inversion scope was four assertions and one deleted-and-replaced control, not three.** Nothing
was weakened and the prover is sound; the count in rework 2 §1 is wrong.

---

## 2. 🔴 A-1 — CRITICAL. CLOSED. IT IS THE FIX FOR F-8 THAT CAUSED IT.

### The mechanism

`ArgusV4HookedLocker.addLiquidity` calls `_forward()` **twice**, and its own natspec says why:

- **STEP 1** — `_harvest` then `_forward()`, *before* the pull, "so what comes back at the end is
  unambiguously unused principal". This forward is the locker's **LP-fee harvest**: revenue.
- **STEP 3** — `_forward()` again, after `_increase`, returning the **unused principal**: residue.

Both are plain ERC-20 transfers to the splitter. Rework 2 measured consumption as
`balanceBefore − balanceAfter`, which **sums them**:

```
measured consumption = pulled − harvest − residue
derived residue      = offered − measured = residue + HARVEST
```

so the harvest — money owed to the creator, the dividend tracker, the burn and the treasury — was
parked as **principal**, which by design never re-enters the revenue stream. Rework 2's own comment
describes this as a safety property ("it cannot be double-counted as principal"); it is the defect.

### Reproduced, to the wei, on this branch's own fixture

`test_A1_theLockersHarvestIsNotParkedAsPrincipal` decodes the locker's two `Forwarded` events — the
only thing on chain that separates the forwards — and compares `PrincipalParked` against the second:

| | rework 2 (`f3969f8`) | here |
|---|---|---|
| harvest (forward 1) | 48,497,121,811,470,456,696,226 | 48,497,121,811,470,456,696,226 |
| residue (forward 2) | 445,199,672,522,668,162,568 | 991,796,191,504,157,341,731 |
| **parked as principal** | **48,942,321,483,993,124,858,794** | **991,796,191,504,157,341,731** |

`48,497,121,811,470,456,696,226 + 445,199,672,522,668,162,568 = 48,942,321,483,993,124,858,794` —
the parked figure is harvest + residue **exactly**. Here it is the residue.

### The fix, and why it does not reopen F-8

The residue is read off the locker's **report**, which is the only number that separates the two
forwards — and on that contract it is a *balance read*, not a claim: `residueQuote6 =
balanceOf(address(this))`, taken after `_increase` and before the final `_forward`, on a locker whose
step-1 forward already zeroed those balances. So for the locker this Portal clones, it is exact.

F-8 is that a locker which **takes** the principal and reports `type(uint128).max` returned would
make the splitter account money it no longer holds — `accounted > balance` underflows `distribute()`'s
first line and freezes the fee stream permanently with no owner to unstick it. The report is
therefore bounded **twice**, and the second bound is a receipt:

1. a residue can never exceed what was **offered**;
2. a residue can never exceed what this contract **holds that is not already owed** to somebody.

A lying locker now mis-parks; it cannot make the splitter insolvent. `test_R6`'s `LyingLocker` — which
takes the principal and reports `type(uint128).max` — is green, and mutant **MA2** deletes the
solvency clamp and turns it red on `INSOLVENT`.

**`test_A1` is RED on `f3969f8` and GREEN here** (`tools/hooked-splitter/prove-immutable-anchor.sh`).

### ⚠️ The `assertGt(used, 0)` control is what stands between this detector and a false pass

<<<<<<< HEAD
`test_A1` compares `parked` against the residue. In a run where the principal add consumes nothing,
the whole offer comes back and `parked == residue` holds for a degenerate reason that is true on both
contracts and distinguishes nothing. `assertGt(used, 0)` is the control that refuses such a run.

**This section previously carried an account of a near-miss during this round's own development,
attributing a degenerate first version to the allocation `[5000, 0, 0, 5000]`. That account was
checked by the independent verification of this branch and it DOES NOT REPRODUCE** — the add does not
revert at that allocation on either tree, `used` is nowhere near zero, and the detector works there.
It has been deleted rather than rewritten, because nothing this round can produce would establish
what actually made that first version degenerate, and a reader who cannot tell would have no way to
judge whether the shipped fixture is safe from the same failure.

What is established, and by a run rather than by recollection: the verification installed a locker
into `test_A1` that forwards twice and consumes nothing, and the control **fired** on
`CONTROL: the add consumed no token, so a parked==offered run proves nothing: 0 <= 0`. See
`VERIFY_V4_HOOKED_SPLITTER_REWORK_3.md` §1.2 and §1.3. **The control is live; the story about how it
was found is not evidence and is gone.**
=======
The first version of `test_A1` passed on both trees — `parked == residue` held for the degenerate
reason that **nothing was consumed**, which distinguishes nothing — and the `assertGt(used, 0)`
control is what caught it. The fixture was changed to `[2000, 0, 0, 8000]`, the allocation `test_Q1`
measures as producing a real add. Without that control this section would have reported a fix that
had never been tested.

🔴 **CORRECTED — THIS PARAGRAPH BLAMED THE WRONG VARIABLE**
(`VERIFY_V4_HOOKED_SPLITTER_REWORK_3.md` §1.3). It previously said the allocation
`[5000, 0, 0, 5000]` was the cause: that the principal add **reverted** there with
`PrincipalAddFailed` and the whole offer came back. **It does not.** The verification set the shipped
`test_A1` back to that allocation, changed nothing else, and ran it on both trees: the add SUCCEEDS
on both, `used` is 777,252,271,344,023,660,155,331 on `f3969f8` and 891,555,420,597,984,686,522,058
here, and the detector works correctly at that allocation — RED on `f3969f8`, GREEN here. Removing
`_prime(L)` does not produce the described state either. **The cause of the original degenerate state
was NOT the allocation, and it has not been established.**

What WAS established is the thing this box exists to support: **the control is live and it fires.**
The verification installed a locker that forwards twice — announcing a real 1e23 harvest and then the
whole offer — parks, and consumes nothing, which is exactly the degenerate state, and
`assertGt(used, 0)` stopped it:

```
[FAIL: CONTROL: the add consumed no token, so a parked==offered run proves nothing: 0 <= 0]
```

So this section's conclusion rests on a control that was independently shown to work, not on the
account of the near-miss, which was wrong.
>>>>>>> origin/fix/handoff-prose-and-frozen-pin

### ⚠️ `test_Q2` does NOT detect A-1 on this fixture

The audit reports `test_Q2`'s `gen2Value` going to zero under A-1. On this branch's fixture it reads
**byte-identically on both trees** (`prove-q2-numerator.sh` prints both). `test_A1` is the detector;
`test_Q2` is not, and it is not claimed as one.

---

## 3. 🔴 F-6's SECOND HALF — THE CRANK THAT PAID THE CREATOR NOTHING. CLOSED.

Both of `_capPlan`'s refusals — `c.liquidity == 0` and `depth == 0` — returned `(true, 0)` **before**
the arrival-scaling every other capped path performs. So `c.quote6`/`c.token18` reached `_allocate`
at full size with no netting swap having run: the treasury took its whole 10% in kind, the burn
bucket took its whole share of a pot that had never been converted, and the creator — payable only in
the currency the netting was supposed to produce — was paid **nothing**. The state is
attacker-reachable: a 16× front-run pushes this pool out of its single-sided range, and **F-6's own
remediation routes into it deliberately**.

Measured on `f3969f8` by the rewritten `test_R5`: `the crank processed a token leg it could not net:
5,346,064,895,550,979,455,076,792 != 0`.

Both refusals now carry, which is F-1's rule unchanged: **nothing is taken from a distribution that
did not complete**, and what is not processed is not parked either — it stays in the balance,
unaccounted, which is the next crank's revenue. Reverting the crank was **rejected**: it converts a
misallocation into a permanent freeze reachable by anyone willing to hold the price outside the
range, on a contract with no owner and no pause — the same trade F-1 refused.

**`test_R5` was two instruments in one, and both halves were broken.** It asserted only
`assertGt(q + t, 0, "…the fee stream is frozen here")` — it required the crank to distribute
*something* and never once asked **who got it**, so the entire misallocation passed. And it carried
`if (liq != 0) return;`, a silent pass on any run that failed to reach the state it exists to
examine. It now asserts every balance is untouched — treasury, creator, burn, both splitter legs and
both `accounted` figures — and the skip is an assertion.

### Does the shape recur? Two instances, both here, both fixed

- `_net`'s failed-swap path already carries explicitly — it is the model `_refuse` now follows.
- `_shares`'s `wTotal == 0` case is defended upstream by `_carryUnclaimedLeg`, whose `w == 0` test
  exactly matches it.
- `_deliverPrincipal`'s `liquidity == 0` path **parks**, so it accounts what it holds.
- `_capPlan`'s `amountIn == 0` returns `capped = false` deliberately: no swap was needed, so
  distributing at the arrival ratio is correct rather than a leak.

---

## 4. 🔴 F-2 — **BOUNDED, NOT CLOSED**

Two candidate bounds were built and measured this round. **One is refuted. The other bounds the
denominator, not the total.**

### 4.1 The fee-accrual budget — BUILT, MEASURED, REFUTED, REMOVED

The construction: the swap budget is not a rate refilled by time but a **credit minted by fee
arrival**, `swapped ≤ 4 × escrowed + one allowance`, with an escrow mark so that value a capped crank
*carried* cannot mint a second time. Implemented in full at **`8ce2e91`**, which exists so these
numbers are reproducible.

**Against an attacker who is the only trader it works, completely.** `test_M3` and `test_M4` run
byte-untouched and go flat — one fill and −101 ppm at every k from 1 to 24 and every gap from 1 to
1,024. The break-even is never reached at any rung.

**It does not survive a third party, and that kills it.** `distribute()` is permissionless and the
locked position earns fees from every swap by anyone, so an independent trader who **round-trips** —
pays the 1% twice and leaves the price where he found it — mints the credit the attacker spends
against a displacement the attacker alone is holding. Measured, with an attribution control in which
the attacker never cranks:

| k | hold-only | + third-party round-tripper | attribution control | crank-attributable |
|---|---|---|---|---|
| 6 | 1 fill, −101 ppm | **6 fills, +313 ppm** | 0 fills, −276 ppm | **+589 ppm** |
| 12 | 1 fill, −101 ppm | **12 fills, +849 ppm** | 0 fills, −353 ppm | **+1,202 ppm** |
| 25 | 1 fill, −101 ppm | **25 fills, +2,037 ppm** | 0 fills, −517 ppm | **+2,554 ppm** |

One fill *per crank* — the bound stops binding entirely. And it is cheap: a **5 USDC** round trip,
1,800 ppm of quote depth, buys a fill on every crank; the campaign is profitable from 25 USDC.

**Attribution cannot repair it here.** Fees reach the splitter as a fungible transfer from the locker
carrying no record of who paid them. Only the hook sees the trader, and **the hook is frozen and
audited** — the same wall rework 2 hit from the other side.

It was therefore **removed from the source**. Refuted code must not survive in a tree the next round
will build on. The instrument that refuted it is kept: `test_N6` (three rows, with the attribution
control) and `test_N8` (the volume ladder). **Every future budget on this file must pass them.**

### 4.2 The immutable tick — BUILT, ON THE LEG WHERE IT IS REACHABLE

**Reachability, answered from the code.** The tick is **not** on the locker.
`ArgusV4HookedLocker.sol` stores `positionId` and reads the `PoolKey` back off the PositionManager
(`:316`); it holds no tick at all, and `ArgusV4Liquidity.sol` is `pure` sizing arithmetic with no
state (every function `pure`, `:45`–`:156`). The immutable range lives on the **splitter**:
`tickLower`/`tickUpper` at `:440`–`:441`, `rangeBound` at `:442`, `sqrtLowerX96`/`sqrtUpperX96` at
`:444`–`:445`, written once by `bindRange` (`:672`–`:684`) which is Portal-only (`:673`) and one-shot
(`:674`). No other path writes them. `test_S2` asserts it: the Portal itself, the creator and a
stranger all revert, and both ticks are unchanged after.

**The two ends are not alike, because the curve is single-sided.** `ArgusV4HookedPortal:598`–`:599` sets
the range to `(tickStart, MAX_USABLE_TICK)` or the mirror — one end is the launch price, the other an
extreme tick. Measured (`test_N2`, `test_N7`), token-as-currency0, `tickLower = tickStart = −405,400`,
`tickUpper = 887,200`:

| leg | conservative anchor | priced at that anchor | usable? |
|---|---|---|---|
| **quote in** (crank buys) | the **launch tick** | **0.893× spot** | ✅ real |
| token in (crank sells) | the extreme tick | **0** against 8.93e26 at spot | ❌ vacuous *(but see below: it is not the only immutable end)* |

So the anchor is applied to the **quote-in leg only**. **This section previously gave the reason as
"an anchor that is vacuous is not a safer anchor", and that reason is REFUTED — the extreme tick is
not the sell leg's only immutable anchor.** The premise reproduces (`depth0` at `tickUpper` really is
0), but the inference over it does not, and the independent verification measured the other end:

```
token-side depth AT SPOT      : 893,078,702,088,980,410,644,294,571
token-side depth AT tickLower : 999,999,999,999,999,999,745,830,431      <- 1.119x spot
token-side depth AT tickUpper : 0
```

`depth0 = L·Q96/sqrtP` is **maximised at the lowest in-range price**, so `depth0(L, sqrtLowerX96)` is
immutable, is 1.119× spot rather than zero, and is **exactly the ceiling the attacker can already
reach**, because pushing spot below `tickLower` leaves the range and `_refuse` fires. The audit's §13
supply-denominated cap is a second such candidate. Either would remove the attacker's axis on this
leg.

**The true reason both are rejected, which is the argument this section should have made:** they are
*looser* than spot, by `sqrtP_spot / sqrtStart`, and **that ratio grows without limit as a launch
succeeds** — a price up 100× would carry a permanently 10×-oversized sell-side netting cap, for ever,
on a contract with no owner. The buy-side anchor costs 0.893×, which is *tighter*; the sell-side one
would cost 1.119× **and rising**. That asymmetry is the whole of it. **Leaving the sell leg on spot is
a CHOICE, not a constraint, and the client is entitled to see the two rejected alternatives and the
measurement that rejects them.**

**And the quote leg is the one that needed it.** The sell leg barely inflates and is self-limiting —
1.057× at a 16× front-run, and at 64× the price leaves the range entirely and the crank **refuses**.
The buy leg has no such edge, because that side of the range runs to `MAX_USABLE_TICK`:

| buy-side front-run | spot depth | cap on `f3969f8` | cap here |
|---|---|---|---|
| baseline | 1.000× | 13,888,720 | 12,403,720 |
| 16× honest | 1.057× | 14,680,720 — 1.057× | 12,403,720 — **1.000×** |
| 64× honest | 1.228× | 17,056,720 — 1.228× | 12,403,720 — **1.000×** |
| 256× honest | **1.912×** | 26,560,720 — **1.912×** | 12,403,720 — **1.000×** |

**The denominator still inflates 1.912× and the cap no longer moves at all** — which is the whole
claim, and it is the same shape the sibling chain measured at its own magnitudes. The baseline cap
falls 13,888,720 → 12,403,720, exactly the 0.893× the launch-tick anchor prices, and that reduction
is the honest cost: the buy-side cap is now fixed at launch-day quote depth and grows only with the
position's own liquidity, never with the price.

`test_S1` asserts the absolute cap is the **same number** at every rung — not merely smaller, which a
contract that refused everything would also satisfy. Mutant **MB1** puts the denominator back on spot
and it goes red on
`the buy-side cap moved when the attacker moved the price: 14680720 != 13888720`.

### 4.3 🔴 WHAT THE BOUND STILL DOES NOT DO

**The immutable tick bounds the DENOMINATOR, not the TOTAL.** It removes one axis — the attacker can
no longer enlarge the cap by moving the price on the buy leg — and it removes nothing else. The
attacker's total extraction is still `number of cranks × SWAP_CAP_PPM of depth`, and nothing in this
contract bounds the number of cranks against one displacement except the window.

**And the window is a schedule, not a bound.** The independent audit's own saturation ladder returns
**+2,037 ppm on both trees, byte-identical, 110,931 ppm cumulative on both** — only the block count
moves, 24 → 192. It measured live Arc arbitrage at **0.29 bps of depth per block** on the busiest
pool, 0.19 on the best young pool and **zero** on one 87 minutes old, against the ~5 bps/block the
bound needs; at 0.506 s blocks the eight-block window is **four seconds**. *(Those five figures are
the auditor's measurement, not reproduced here — testimony, labelled as such.)* Rework 2's argument
that "every block between two cranks is a block of arbitrage the attacker must out-run" is refuted on
the exact pool shape this pad produces.

**The window is nevertheless KEPT, and not because it is a bound.** Deleting it multiplies the
attacker's rate by eight — a budget per block instead of per eight — for no gain, and it costs two
SSTOREs per crank. It is a rate limiter whose price to a patient attacker is measured at
approximately zero. **It should stop being described as the F-2 bound.**

**So an attacker's total extraction is capped at nothing this contract controls.** The honest
statement of the residual: *one displacement, held indefinitely at a cost the market has been
measured not to charge, yields `SWAP_CAP_PPM` of depth per window, without limit.* Each individual
fill loses money at the shipped cap (−101 ppm measured), which is why the campaign needs many of
them; what is unbounded is how many it may have.

### 4.4 THE GENERALISED LESSON, WHICH IS THE REAL PRODUCT OF THIS ROUND

> **A bound is only a bound if it is denominated in something the attacker must PERSONALLY supply.**
>
> - **Blocks are free by waiting.** (rework 2's window — measured: waiting costs 0.29 bps/block.)
> - **Depth is free by front-running.** (the spot-anchored cap — measured: 1.912× at 256×.)
> - **Pooled fee accrual is free from every other trader.** (this round's credit — measured: a 5 USDC
>   round trip by a stranger buys a fill per crank.)
>
> Ask of every proposed bound: **who has to pay for the units, and can anyone else pay instead?**

---

## 5. THE MUTANTS

44/44, clean restore, `git reports no tracked file modified`. Four are new and one is retired.

| id | what it restores | goes red on |
|---|---|---|
| **MA1** | A-1 — consumption as a balance delta, summing both forwards | `test_A1` |
| **MA2** | F-8 — the solvency clamp deleted, so a lying locker freezes the stream | `test_R6`, on `INSOLVENT` |
| **MB1** | the buy-side cap denominator back on spot | `test_S1` |
| **MB2** | the zero-liquidity misallocation — `_refuse` stops carrying | `test_R5` |
| ~~MR8~~ | retired: it mutated the balance-delta code A-1 deleted | — |

`MR7` was repointed at `_refuse`. *(This sentence previously also claimed `MS9` was repointed at a
renamed local. It was not: `MS9` is byte-identical between `f3969f8` and `76804be`, and the
independent verification checked it. The claim is deleted.)*

### 🔴 AND ONE OF THE MUTANTS THIS REGISTRY COUNTED WAS NOT RUNNING AT ALL

`MH7` mutates the hook's fee rounding. Its anchor read
`fee = (magnitude * uint256(taxBps)) / BPS;` and arc-chain's anti-snipe window renamed that local to
`rate`, so the string stopped matching, the mutation stopped being applied, and the manifest went on
counting it. **Nothing failed. The total just quietly got smaller.** It is re-anchored on the
surviving text with the mutation unchanged, and it goes red on `test_G3` and holds `test_G2` green,
so the rounding guard is under test again.

**The harness would have caught this** — `prove-hooked-mutants.mjs` does `if (n !== 1) throw`, counts
the case and exits 1. It did not catch it because **nobody ran it**, the full manifest being a
several-hour fork job. A guard that only fires inside a run nobody makes is a guard in name, and this
was the fourth anchor to rot on this repo in one day.

So the assertion is now extracted from the run it was trapped inside.
**`tools/hooked-line/prove-mutant-anchors.mjs`** reads all three mutation manifests — this one, plus
`tools/v4-portal/mutate.mjs` and `tools/v4-portal/mutate-hooked-devbuy.mjs` — and requires every
anchor to occur **EXACTLY ONCE** in its target file. **106 anchors, all exactly once.** It uses no
`forge`, no fork and no RPC, and it never writes, so it costs seconds and sits in `make verify` where
the several-hour job never can. It distinguishes the three ways an anchor stops working, because they
read alike and their fixes do not:

| verdict | what it means |
|---|---|
| **ROT** | zero occurrences. The mutant is not applied and is not being run. |
| **AMBIGUOUS** | more than one. Both harnesses mutate with `String.replace`, which takes the FIRST match, so the mutant still runs, still goes red, and silently narrows to whichever hit comes first. Worse than rot, which at least leaves a hole a count can see. |
| **LINE ENDINGS** | zero as written, non-zero after normalising CRLF to LF. The file has Windows line endings and every anchor in every manifest is authored LF. Fix the file, not the anchor. |

`--self-test` plants all three into in-memory copies and requires a red on each, then requires the
untouched tree to come back green. **It was also run against the real historical instance**: MH7's
dead anchor put back, the check reports `*** ROT MH7 (edits[0]) -> src/ArgusV4TaxHook.sol` and exits
1. It does **not** prove a mutant is meaningful — an anchor can match exactly once and sit on a line
no test observes, and only the full harness answers that. It proves the expensive answer is still
about the code in front of you.

**On integration into `arc-chain` the registry is 58, not 44.** arc-chain carries fourteen Portal
mutants of its own, `MP3` through `MP16`, which this round never saw. They are disjoint from these
by construction: every mutant added here edits `ArgusV4HookedSplitter.sol` and every one of theirs
edits `ArgusV4HookedPortal.sol`, and neither round touched the other's file. `MR8` stays retired.

### ⚠️ Three of the four new mutants were WEAK on their first run, and two were my defect

- **MB1 and MA1** named `test_V3` as their `mustPass` while declaring `Rework3AcceptanceTest` as their
  contract. `runTests` passes `--match-contract`, so a control in another contract **is never run**
  and reads as "did not stay green" on every mutant for ever. A control that cannot execute is the
  same class of instrument as a test that cannot fail.
- **MB2** named an assertion message the run cannot reach — the processed-amount assertion fires
  before the treasury one.
- The third symptom was a **429**: MB1 also failed once on a run where the endpoint throttled, and
  passed on re-run with the same code. A red from a fork run must be read before it is believed.

### ⚠️ AND THE FIX FOR THE FIRST OF THOSE IS NOT AS GOOD AS THIS SECTION IMPLIES

The independent verification's §5 reports three things about this set that are not visible from here,
and none is repaired in this round, because changing a `mustPass` is changing an instrument and that
is a successor round's decision rather than an integration's:

- **`MA1` and `MB1` now name `test_S2` as their `mustPass`, and `test_S2` exercises only
  `bindRange`'s access control.** Neither mutation is on its path, so it is *structurally
  insensitive* to them: it confirms the harness ran, not that the mutation was targeted. The fix for
  "a control that cannot execute" chose a control that cannot react.
- **`MB2`'s `mustSay` lists four alternative messages**, any one of which satisfies it — weaker
  attribution than the single message every other mutant uses.
- **No mutant isolates bound 1.** `MA1` removes both bounds together, so the distinct failure mode of
  removing bound 1 alone — an arithmetic underflow inside `PrincipalDelivered`, inside the `try`'s
  success branch, which takes the whole `distribute()` down as a permanent crank DoS rather than a
  mis-park — is covered in aggregate and never attributed.

---

## 6. THE FROZEN SEAM

<<<<<<< HEAD
**This section previously printed a transcript reading
`== TEN FROZEN CONTRACTS: vs origin/arc-chain ==   10/10 identical`. That transcript has been
DELETED, because the independent verification re-ran the same gate and got `9/10` and exit 1.** It
was not wrong when it was taken and it was not a defect in this branch: `audit-frozen-bytecode.sh`
compared against `origin/arc-chain`, arc-chain gained four commits touching `ArgusV4Portal.sol` for
the creator's dev buy, and the gate's verdict changed underneath a branch that had not moved. A
transcript whose truth depends on the day it was taken is not evidence, and no replacement transcript
is printed here in its place.

**The gate has been repaired rather than re-run.** `FROZEN_BASE` now defaults to a pinned commit and
the script prints the two short hashes it actually compared, so the verdict is a property of the
branch instead of a property of the calendar. Advance the pin deliberately, or pass `FROZEN_BASE=`
to compare against something else; either way the transcript says which.

What this branch does claim about the seam is a **source-hash** statement, which no baseline drift
can invalidate, and the independent verification reproduced all four of these:

```
f3969f8 -> 76804be
IDENTICAL   ArgusV4HookedPortal      8b028785cdb513c3f306941a
IDENTICAL   ArgusV4HookedLocker      6bd10bceee368c80139449fb
IDENTICAL   ArgusV4TaxHook           246bc14bcebcd57405e50fb1   (= df5ddbb = 7dbed1b)
*** MOVED   ArgusV4HookedSplitter    8295e817c2fd4e1d8a2dc356 -> 057e3f67ae19afed1721a115
=======
🔴 **CORRECTED — THIS SECTION REPORTED THE GATE GREEN AND IT WAS RED**
(`VERIFY_V4_HOOKED_SPLITTER_REWORK_3.md` §6). It printed
`== TEN FROZEN CONTRACTS: vs origin/arc-chain ==   10/10 identical`. Run on 2026-09-06 that gate
returned **9/10 and exit 1** — `ArgusV4Portal` MOVED — **and the cause is external to this branch.**
`origin/arc-chain` gained four commits touching `src/ArgusV4Portal.sol` that day (`7005d92`,
`5efe9c0`, `8b180f3`, `f4a3889` — the creator's dev buy). This branch's copy of all ten frozen
sources is byte-identical to the merge-base `637207a`. **The baseline moved; the branch did not.**

The gate compared against `origin/arc-chain`, a MOVING ref, so its verdict was a function of the day
it ran while being read as a property of the branch — and a client auditor running §9's reproduce
block would have got a red gate with nothing to tell them which of the two it meant.
`tools/hooked-splitter/audit-frozen-bytecode.sh` is now **pinned to the merge-base `637207a`** and
prints what it is pinned to and how far `origin/arc-chain` has moved past it; it still goes red on a
real perturbation of a frozen source. Details and the control transcript are in
`FIX_HANDOFF_PROSE_AND_FROZEN_PIN.md`. Against the pin:

```
== BASELINE PIN ==
  frozen baseline : 637207a  2026-09-06  /create: drop the LP fee qualifier
  why this commit : the merge-base of this branch and arc-chain - the commit
                    these ten sources were frozen against. Pinned because
                    origin/arc-chain MOVES and this gate is about the branch.
  NOTE (not a failure): origin/arc-chain is 22 commits ahead of the pin (0eadf0a).

== TEN FROZEN CONTRACTS: this tree (<your HEAD>) vs pinned baseline (637207a) ==
  10/10 identical
IDENTICAL  ArgusV4TaxHook vs df5ddbb (audited)    ba747ce3ff55c0eeec5b9641
IDENTICAL  ArgusV4TaxHook vs 7dbed1b (pre-rework) ba747ce3ff55c0eeec5b9641
CONTROL FIRES: perturbed ArgusFeeLocker  4108fb3b7846 != eed954b52027
CONTROL FIRES: perturbed ArgusV4TaxHook  0d318dd1b921 != ba747ce3ff55
>>>>>>> origin/fix/handoff-prose-and-frozen-pin
```

**`ArgusV4TaxHook` is untouched. `ArgusV4HookedPortal` is untouched. `ArgusV4HookedSplitter.sol` is
the only contract this round changed.** On integration the splitter's source hash moves once more,
because two of its comment blocks were corrected — the stale header above `_deliverPrincipal` and the
sell-leg justification in `_capPlan`, both below. **No executable line changed**, and `forge build`
was clean on both sides of the correction.

---

## 7. HOUSEKEEPING

`out-mutants/`, `out-stale-mutants/`, `cache-mutants/` and `cache-stale-mutants/` — **261 tracked
build artifacts** — were removed from the index and `contracts-ark/out-*/` and
`contracts-ark/cache-*/` added to `.gitignore`. They are outputs of the mutation harness, regenerated
on every run.

**They were committed by this round's own `8ce2e91` and removed again by its `650def8`, and the
`.gitignore` comment saying an earlier round left them is corrected.** Net effect on the branch is
zero — `git diff --diff-filter=D f3969f8 76804be` returns nothing — which is worth saying plainly,
because "261 artifacts removed" reads as a cleanup of somebody else's mess and it was not.

---

## 8. WHAT I DID NOT DO, AND WHY

- ✅ **F-6 / A-7 at −50 ticks. DEFERRED HERE, AND SINCE CLOSED BY THE INDEPENDENT VERIFICATION.**
  This round did not measure at −50 and made no claim about it, reasoning only that `_refuse` changes
  what happens once the refusal fires and not where it fires. That reasoning was correct, and it has
  now been replaced by a measurement: `test/fork/VerifyF6Sweep.t.sol` sweeps −50, −100, −200, −300,
  −390 and −400 and finds in-range liquidity is `0` at every one of them on both trees, so
  `_capPlan`'s first refusal fires before the depth branch is ever reached. **The misallocation on
  `f3969f8` was offset-INDEPENDENT and so is its closure**, which is broader than this round claimed.
  The instrument carries a positive control on `d9ebb4f`, where it reproduces the audit's A-7 table to
  the digit, so its absence on both rework trees is a finding rather than a blind spot. **This item is
  no longer the first thing a successor round should take.**
- **F-2's residual.** §4.3, in full, with the numbers to decide on.
- **F-3.** Untouched. Rework 2 §4 remains the client decision. The immutable anchor tightens the
  buy-side leg of it and does not close it.
- **The token-in leg's cap denominator** is still spot-anchored, with the residual bounded by
  `sqrtP_spot / sqrtStart` and self-limited by the refusal. §4.2. **Two immutable alternatives exist
  and are now named and priced there** — `depth0` at `sqrtLowerX96`, and the audit's §13
  supply-denominated cap — and both are rejected for being looser than spot by a ratio that grows as
  the launch succeeds. This item is a decision, not an unexamined gap.
- **One pool, one pin, one fee tier.** Everything is Arc 5042 at 19,370,000.

### Caveats that apply to every figure above

- **`ArcNativeUsdcShim`.** The shim was measured honest on **value** — eight paths identical against
  the real `0x3600` on the live node, byte-identical revert data — but **gas diverges 2.67×**
  (74,634 live vs 19,908 fork). No gas figure is quoted in this document; any that appears in test
  output is **fork gas**. Every ppm figure here runs through the shim. **Which conclusions survive
  the shim being wrong?** The *ratios and crossings* would: A-1's `parked = harvest + residue` is an
  identity between three numbers from the same source, `test_S1`'s cap equality is a comparison of a
  quantity against itself at a different price, and `test_N6`'s fills-per-crank is a count. The
  *absolute ppm* would not.
- **The endpoint rate-limits, and a 429 looks exactly like a test failure.** One full fork run this
  round returned 18 failures, every one of them `edge_rate_limited` on `vm.createSelectFork`, and the
  same suite was green before and after. Both provers exit **2** (`INCONCLUSIVE`) rather than 1 when
  they see a 429.

---

## 9. REPRODUCE

⚠️ Pace these. **`-j 1` on every fork suite**, not `-j 4`: the numbers below were taken at `-j 4` on
the branch, and on Arc's public endpoint a parallel fan-out returns 429s that forge reports as
ordinary test failures. One full fork run on this branch came back with 18 of them and the same suite
was green either side of it. A red from a fork run must be read before it is believed.

Counts in the right-hand column are the ones this branch measured. **On `arc-chain` the totals are
578 unit and 764 fork**, and the mutant manifest is 58 rather than 44; see the table in §0 for why
the absolutes differ and what the delta actually is.

```bash
export ARC_RPC_URL=https://rpc.arc-scan.org

forge test --no-match-path 'test/fork/*'                        # 576   (578 on arc-chain)
forge test --match-path 'test/fork/*' -j 1                      # 504   (764 on arc-chain)
make verify                                                     # TOTAL VIOLATIONS: 0; see §0 on the
                                                                #   untested-path tripwire, which
                                                                #   arc-chain already trips at 42/41

node tools/hooked-line/prove-mutant-anchors.mjs                 # 106 anchors, seconds, no RPC
node tools/hooked-line/prove-mutant-anchors.mjs --self-test     # its own positive controls
bash tools/hooked-line/prove-restore-safety.sh                  # BEFORE the mutants
node tools/hooked-line/prove-hooked-mutants.mjs                 # run it ALONE - hours
node tools/hooked-line/prove-hooked-mutants.mjs \
     --only=MH7,MA1,MA2,MB1,MB2,MR7,MS9                         # this round's five, plus MH7 and MS9
bash tools/hooked-splitter/audit-frozen-bytecode.sh             # the frozen seam, PINNED baseline
bash tools/hooked-splitter/prove-immutable-anchor.sh            # A-1 + S1 + R5 RED on f3969f8
bash tools/hooked-splitter/prove-q2-numerator.sh                # exit 2 INCONCLUSIVE - see below

forge test --match-contract Rework3AcceptanceTest -vv -j 1      # the assertions
forge test --match-contract Rework3MeasureTest    -vv -j 1      # the grid, incl. test_N6
forge test --match-contract ReworkMeasureTest     -vv -j 1      # rework 2's ladders, byte-untouched

git show 8ce2e91                                                # the refuted fee-accrual budget
```

🔴 **`prove-q2-numerator.sh` CANNOT RUN ON `arc-chain`, and it now says so instead of reporting a
red.** It copies the current `test/fork/ArgusV4HookedLine.t.sol` into a worktree of `f3969f8` and
runs `test_Q2` there, and that file has moved forward with the Portal: the hooked constructor takes
ten arguments where `f3969f8` expects nine, `V4TokenMeta` gained a fifth field `description`, and
`TrackerStranded` does not exist on that tree. So the baseline does not compile. **The script used to
report that as `NOT PROVEN: rework-2 green=0`, which reads as the corrected numerator flipping the
verdict** when in fact the test never ran — the same instrument defect both rounds spent this
engagement finding in the tests themselves. It now detects the build failure, prints it, and exits 2
`INCONCLUSIVE`. No copy of a newer test file into an older tree can fix this, and the tree it would
need does not exist as a commit. **The claim itself is not lost: the verification round reproduced
it, `prove-q2-numerator.sh` exit 0 with byte-identical rows on both trees, and its §5 records the
much sharper finding that the corrected numerator is structurally zero on four of the five rows.**

⚠️ **`prove-restore-safety.sh` exits 1 under Git Bash on Windows and it is not a restore failure.**
Its three self-tests all print `RESTORED` and its control fires; what fails is the trap-name capture,
and its control's rewrite of `ArgusV4TaxHook.sol` converts line endings, so `git diff` calls the file
modified while the content is byte-identical. Check `git diff` before believing that exit code. The
mutation harness itself is unaffected and reports `FINAL: git reports no tracked file modified`.
