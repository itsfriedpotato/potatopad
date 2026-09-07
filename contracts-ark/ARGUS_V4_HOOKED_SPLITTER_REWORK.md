# ArgusV4HookedSplitter — THE CURRENCY MODEL, REWORKED

**Branch** `feat/v4-hooked-line` · **rework of** `7dbed1b` · **Arc mainnet 5042, pin 19,370,000**

This is a rework inside the build round, not a remediation. The build's mechanics were correct; its
CURRENCY MODEL was wrong against what the client specified, and the liquidity bucket carried a defect
the build identified and deferred to him. He has ruled on both. Everything below is measured in this
run against the artifacts as they now stand — no number is quoted from the build report.

---

## 0. THE HEADLINE, WRITTEN LAST AND CHECKED AGAINST THE BODY

**The slider now allocates VALUE and every bucket is paid in the currency it requires, settled with
one netted swap whose size — and only whose size — comes from spot. The liquidity bucket is
PRINCIPAL, so the donate recursion that made the treasury's effective cut reach 100% is gone.**

Two conditions travel with that sentence and neither may be dropped from it:

1. **THE EFFECTIVE TREASURY CUT IS 10.0%, NOT 10.00%.** Measured across the whole allocation range it
   is **10.007% to 10.056%** — not exact. What remains is not the liquidity recursion; it is the
   netting swap's own 1% pool fee, credited to the locked position and harvested back as ordinary
   revenue. It is LARGEST at a 0% liquidity allocation, which is precisely where the donate design was
   exactly 10%, and smallest at 100%, where the donate design took everything. §6 has the table.
2. **"60% MEANS 60%" IS NOW EXACT PER BUCKET AND APPROXIMATE ACROSS CURRENCIES.** That is the reverse
   of the old guarantee. §7 says exactly where it stops and what it costs.

**Gate:** `make verify` exit 0 · unit **576** (was 569) · fork **462** (was 447) · mutants **31/31**
(was 24/24) · census TOTAL VIOLATIONS **0** · ten frozen contracts byte-identical · the audited hook
byte-identical to `7dbed1b`. Nothing was broadcast on any network.

---

## 1. WHAT WAS WRONG, IN ONE PARAGRAPH

The old splitter applied ONE creator allocation to EACH CURRENCY LEG independently. A creator who
picked 60% received 60% of the USDC **and** 60% of the launched token — a pile they had to sell
themselves, which relocates onto the creator exactly the sell pressure `ArgusV4FeeLocker`'s
`_burnTokenSide` natspec exists to avoid. Two cells of the four-buckets-by-two-currencies grid had no
native meaning at all (burning USDC; paying a dividend in a currency the tracker cannot pay) and were
rerouted to liquidity, and the build report was honest that this is where "60% means 60%" stopped
being literally true.

---

## 2. THE CURRENCY MODEL, AND ITS ARITHMETIC

The slider allocates a share of the fee's TOTAL VALUE. Each bucket is paid in the currency it requires:

| bucket | paid in | mechanism |
|---|---|---|
| treasury | **both legs, in kind, off the top** | `_pushQuote` + `_pushToken`, before any price is read for anything but sizing |
| creator | **the quote asset, always. Never tokens.** | `_pushQuote` |
| burn | **the launched token, always** | `transfer` to `0x…dEaD` |
| dividend | whatever the tracker's `payoutAsset` is — quote under `RewardMode.QUOTE`, the token under `IN_KIND` | transfer + `syncDeposit` |
| liquidity | **both legs, in the ratio the pool will accept** | principal into the locked position (§6) |

### 2.1 The arithmetic, in the order the contract does it

Let `Q`, `T` be the quote and token units that arrived since the last crank (`balance − accounted`,
never a bare balance), `t = treasuryBps`, and `P` the spot price from `sqrtPriceX96`.

```
  1.  Qn = Q − Q·t/BPS                       treasury off the top, IN KIND, both legs
      Tn = T − T·t/BPS
  2.  V  = Qn + quoteValueOf(Tn, P)          total value, in quote units
  3.  wQ = creatorBps + divQuoteBps + liqQuoteBps      the two per-currency weights,
      wT = burnBps    + divTokenBps + liqTokenBps      and wQ + wT == BPS exactly
  4.  need = V·wQ/BPS                        what the quote-side claimants require
  5.  ONE swap:  need > Qn  →  SELL tokens worth (need − Qn)
                 need ≤ Qn  →  BUY  tokens with (Qn − need)
  6.  pots := the REALISED post-swap balances, measured
  7.  each bucket takes its weight's share OF ITS OWN POT; the last one takes the remainder
```

**Step 3 is where the whole thing is anchored.** `liqQuoteBps` is
`liquidityBps × quoteShareBps(sqrtP, sqrtLower, sqrtUpper) / BPS` and `liqTokenBps` is
`liquidityBps − liqQuoteBps` — **a subtraction, not a second truncating multiplication**, which is why
`wQ + wT` is exactly `BPS` at every price and every allocation. `testFuzz_R1` fuzzes that identity
over the whole allocation simplex and the full `sqrtPriceX96` range; `MS7` mutates the subtraction
into a second multiplication and R1 goes red.

If the weights did not sum to `BPS`, step 4 would size the swap against something that is not 100% of
the value and every bucket would be wrong by the same unnoticed factor. It is the cheapest identity in
the contract and the most load-bearing.

### 2.2 The liquidity bucket's currency mix is the POOL's, not a choice

`ArgusV4Liquidity.quoteShareBps` collapses to a function of three sqrt prices and nothing else:

```
  value of the currency1 side, per unit L :  (sqrtP − sqrtA)
  value of the currency0 side, per unit L :  (sqrtB − sqrtP)·sqrtP/sqrtB     ← both Q96s cancel
```

No liquidity, no decimals, no `Q96`. **Below the range it returns 0% quote** — which is the state a
single-sided launch reaches whenever spot falls under its start price, and is exactly the state in
which the old `donate` failed outright for want of in-range liquidity. `test_R9` asserts it.

### 2.3 What disappeared

Both "no native meaning" cells are gone. A burn allocation on a quote-heavy crank now **buys the token
back and burns that**, which is what a creator who picked "burn" was asking for (`test_V2`: a 100%
burn launch burns strictly more than 90% of the token leg that arrived, because the quote leg was
converted). A dividend allocation is paid in the tracker's own asset in both modes (`test_D5`).

**Exactly one reroute survives:** under `RewardMode.NONE` there is no tracker and no accumulator, so a
dividend allocation folds into liquidity. It is disclosed on chain per crank by
`DividendRerouted(bps, reason)` and asserted in `test_D4`.

---

## 3. THE NETTING DERIVATION

Fees arrive as two legs of roughly half the value each. Any allocation skewed past that mix has to be
reconciled, and the reconciliation is a single swap because the requirements are summed per currency
and netted **before** any of them is paid:

```
  quote-side requirement   R_Q = V·wQ/BPS
  quote-side holding       Qn
  shortfall                S   = R_Q − Qn          (signed)

  S > 0   sell tokens worth S            a creator-heavy launch sells
  S < 0   buy tokens with −S             a burn-heavy launch buys
  S = 0   no swap at all
```

The design is self-balancing across creators, and that is a property of the netting rather than a
policy: a launch whose buckets want quote sells the token leg, a launch whose buckets want the token
buys it back. `test_V1` and `test_V2` drive both directions on a real pool and read the direction off
the contract's own `Netted` event. `test_V3` asserts **exactly one** `Netted` event per crank — a
design that swapped once per bucket would cross the spread up to three times.

**Exact input, always.** `amountSpecified < 0` names what we GIVE, so the input is bounded by what is
held and the output is whatever the pool pays. That is the only shape under which "size from spot,
allocate from realised" is even expressible; exact-output would name a number the price could make
unaffordable.

**One pot is exact and the other carries the error.** On a BUY the quote pot is exact to the unit (we
spend `Qn − R_Q` and keep the rest); on a SELL the token pot is exact and the quote pot absorbs the
slippage. Stated rather than smoothed over.

---

## 4. SIZED FROM SPOT, ALLOCATED FROM REALISED — THE PROOF AND ITS CONTROL

The client rejected a hook-maintained TWAP and chose the simplest safe construction: use
`sqrtPriceX96` **only** to size the swap, then compute all four buckets from the realised output. No
oracle was added, no observation is written to the hook, and spot is read for nothing else.

### 4.1 The property, expressed as a function signature

`_allocate(Crank memory c)` **takes no price argument.** Every number it uses is a proportion of a
balance that already exists:

```solidity
function _shares(uint256 pot, uint16 wNamed, uint16 wDividend, uint16 wTotal)
    internal pure returns (uint256 named, uint256 dividend, uint256 rest)
{
    if (pot == 0 || wTotal == 0) return (0, 0, 0);
    named    = (pot * wNamed)    / wTotal;
    dividend = (pot * wDividend) / wTotal;
    rest     = pot - named - dividend;          // the REMAINDER, by subtraction
}
```

`pure`, no price, and the third output is a subtraction — so the parts sum to the pot **exactly**,
always. `testFuzz_R2` fuzzes that; `MS3` computes `rest` by multiplication instead and R2 goes red.

**I looked for a path by which a sized-from-spot number reaches an allocation and did not find one.**
Every consumer of `sqrtPriceX96` is enumerated: `_quoteValueOf` and `_tokenValueOf` (swap sizing),
`quoteShareBps` (a weight), `depth0`/`depth1` (the cap), `_limit` (the price limit), and
`liquidityForAmounts` (how much principal the pool will take). None of them returns a payout amount.
`ArgusV4Liquidity`'s file header states this as the library's contract, so a future edit that routes
one into an allocation is a defect against a written rule rather than against a recollection.

### 4.2 `test_V4` — the manipulation

A 50/50 creator-and-burn launch, primed and traded, then a **200 USDC buy immediately before the crank
in the same block**. Measured this run:

```
  sqrtPriceX96 before   139,727,159,731,362,199,211
  sqrtPriceX96 after    (asserted > 1.05x before)
  creator received      == the ENTIRE realised quote pot, to the wei
  burn received         == the ENTIRE realised token pot, to the wei
```

The creator's weight is the whole quote-side weight and burn's is the whole token-side weight, so each
must receive its entire pot — and does, **whatever the manipulated price did to the size of the swap.**
The pots are reconstructed from the contract's own `Distributed` and `Netted` events, not recomputed by
the test.

### 4.3 `test_V5` — THE CONTROL, AND IT FIRES

V4 alone cannot distinguish "the allocation is immune to price" from "the manipulation was too small to
move anything". V5 runs the identical launch and trades, measures the total value at the clean spot and
at the manipulated spot, and asserts the difference is large:

```
  value at clean spot    →  value at moved spot
  shift                     140,170 ppm  =  14.0%
  threshold the control demands            5.0%
```

**A design that had allocated off the quoted number would have moved the creator's 50% by 14%.** That
is what makes V4's exact-proportion result a measurement rather than a coincidence.

### 4.4 `test_V6` — and the netting swap is TAX-NEUTRAL at this address

The splitter's swap runs this launch's own hook, which takes `taxBps` of the unspecified leg — the
OUTPUT, on an exact-input swap — and `take`s it straight back **to the splitter**. So v4's returned
delta says `output − tax` and the BALANCE moves by `output`. Reading the balance is both the repo's
standing rule (C-2: a delta is an instruction, only a balance is a receipt) and the only reading under
which the netting does not silently lose `taxBps` of itself every crank.

Measured against a stranger making the **identical swap from the identical pool state** — the crank
runs, its `Netted` event gives the exact input, the fork state is reverted, and a plain swapper swaps
that same amount:

```
  taxBps 900   splitter realised 13,851,798   stranger realised 12,605,137   ratio 1.0989
                                                                     1/(1−0.09) = 1.0989
  taxBps   0   splitter realised    147,882   stranger realised    147,882   IDENTICAL
```

The zero-tax row is the control: with nothing to hand back the two swappers agree to the unit, so the
gap above is the tax and not a difference between the swappers.

🔴 **This test was a DEAD INSTRUMENT in its first form and its own log said so.** It compared
`amountOut · 1e18 / amountIn` across two separate launches; on this pool that ratio is about 2.6, so
integer division reduced both runs to the literal `3` and the comparison was between two identical
constants. It passed, and it would have passed with the property broken. The mutation harness is what
said so — `MS12` reads the output from the delta instead of the balance, and the old V6 did not notice.
Two separate launches were never comparable either: a 900 bps launch earns nine times the revenue and
therefore makes a bigger swap with more slippage.

---

## 5. THE SLIPPAGE BOUND — DERIVED HERE, ON ARC, NOT IMPORTED

A protocol swap of a size an observer can compute, triggered by a permissionless entry point, is
sandwichable. The Robinhood side's F-1 verdict is the shape to avoid: a cap that bounded **per call**
rather than over the window an attacker controls. Their numbers are not used here and their conclusion
is not assumed; the ladder below is `test/fork/ArgusV4HookedSandwich.t.sol`, run on Arc against a real
launched pool.

### 5.1 How depth is defined, so the ladder and the cap are the same quantity

```
  depth1 = L · sqrtP / 2^96      the currency1 amount that moves sqrtP by 100%
  depth0 = L · 2^96 / sqrtP      the currency0 amount that halves sqrtP
```

To first order a swap of `x·depth` moves the sqrt price by `x` in either direction, which is what lets
one ppm number cover both. `ArgusV4Liquidity.depth0` notes that the two are not exactly symmetric at
large `x`; at the shipped 5,000 ppm the second-order term is 0.5% of the first.

### 5.2 The ladder — everything at `taxBps = 0`, deliberately

A launch's tax is paid by the attacker on **both legs** of the sandwich and is the single largest
deterrent. `taxBps = 0` is a legal launch, so the cap has to be safe where that deterrent is absent;
measuring at 500 bps would produce a flattering number that does not bound the shipped range.

For each victim size the table reports the BEST sandwich over a front-run grid of 100%, 400%, 1600%,
6400%, 25600% and 102400% of the victim's size. Positive = the sandwich pays.

| victim, ppm of depth | BUY side, ppm of depth | SELL side | BUY side at **11× depth** |
|---|---|---|---|
| 250 | −4 | −4 | −4 |
| 1,000 | −17 | −17 | −17 |
| 2,000 | −32 | −31 | −32 |
| 3,000 | −42 | −41 | −42 |
| **5,000 — THE SHIPPED CAP** | **−50** | **−50** | **−50** |
| 8,000 | −35 | −34 | −35 |
| 10,000 | −5 | −5 | −5 |
| 11,000 | **+28** | **+27** | **+28** |
| 12,000 | +115 | +112 | +115 |
| 14,000 | +501 | +319 | +501 |
| 16,000 | +1,156 | +573 | +1,156 |
| 24,000 | +4,674 | +2,034 | +4,674 |

**BREAK-EVEN IS BETWEEN 10,000 AND 11,000 ppm OF DEPTH, and it is DEPTH-INVARIANT.** The fourth column
is a pool **11.0× deeper** (quote-side depth 2,777,744,058 → 30,555,184,643) and returns the same ppm
figures at every rung, differing by 1 ppm at one row out of eleven. That is what makes a single ppm
number transferable across pool sizes, and it is the reason the cap is expressed in ppm of depth rather
than in tokens.

**THE CONTROL FIRES.** The same ladder at `taxBps = 900` (`test_S3`) is negative at every rung —
−46 ppm at 250 and −3,569 ppm at 24,000 — and the optimal front-run collapses to the smallest grid
point. The ladder is measuring something real.

### 5.3 The number, and its margin

**`SWAP_CAP_PPM = 5,000`, per block.**

- At the cap the best sandwich **loses 50 ppm of depth**, in both directions and at both depths.
- 5,000 ppm is not merely below break-even, it is the **trough** of the attacker's loss curve — the
  loss shrinks on both sides of it (−42 at 3,000, −35 at 8,000).
- Margin to break-even: **5,000–6,000 ppm**, on an axis where the measured profit swings from −50 ppm
  to +4,674 ppm across the range studied. The choice is not between two adjacent rungs.

⚠️ **A COINCIDENCE THAT SHOULD NOT BE READ AS CONFIRMATION.** This break-even band, 10,000–11,000 ppm,
lands inside the 10,000–12,000 ppm band the Robinhood sweep reported on a different chain with a
different pool fee. The ladder here was run before that comparison was made and its first, coarse grid
(1,000 / 2,000 / 5,000 / 10,000 / 20,000 ppm) already bracketed the transition between 10,000 and
20,000, so the agreement is not an artifact of a grid chosen to land there. It is still one
coincidence and not a second measurement; treat the number as derived here or not at all.

### 5.4 The window, and what it does NOT bound

The budget is spent in **ppm of depth, per block**, and shared by every call in that block:

```solidity
if (block.number != _swapBlock) { _swapBlock = uint64(block.number); _swapPpmUsed = 0; }
```

- **A per-call cap is drained by calling repeatedly inside ONE transaction while the price is still
  displaced.** This one is not: one displacement buys one capped swap. `test_V7` drives it — the crank
  binds, a second crank in the same block makes **no** further swap, and the next block's crank nets
  normally.
- **The budget is in ppm and not in tokens**, so two swaps of 2,500 ppm spend the same budget whether
  the pool grew or shrank between them. A budget denominated in tokens would be refilled by anyone who
  moved the price.
- 🔴 **WHAT IT DOES NOT BOUND: a campaign spanning many blocks gets one budget per block.** That is
  accepted rather than overlooked, and the reason is the ladder: at this cap each individual sandwich
  LOSES money in both directions, so repeating it multiplies the attacker's loss rather than their
  profit. If the cap were merely "damage-limiting" this would be a hole; because the attack is
  unprofitable at the cap, the number of windows does not change its sign.

### 5.5 When the cap binds, the WHOLE crank scales

Capping the swap alone would skew the two pots against each other by an amount nothing bounds. Every
quantity in §2.1 is linear in the arrivals, so the arrivals are scaled by the same factor and the
remainder is left untouched in the contract's balance — where the next crank picks it up as ordinary
revenue, with no storage and no second counter.

Measured on a real crank (`test_V8`): the token leg was **6,944 ppm** of token-side depth against a
5,000 ppm budget, so the crank processed **799,936 ppm of each leg** — the quote leg and the token leg
scaled to the same figure, digit for digit. `MS10` scales one leg only and V8 goes red.

The cap does bind at this fixture's revenue-to-depth ratio, so it is not a branch reached only by a
contrived input. **A creator whose launch earns a large fraction of its own pool depth per block will
see cranks process part of the arrivals and carry the rest.** That is disclosed by
`Distributed(quote, token, carriedQuote, carriedToken)` on every crank.

### 5.6 The price limit is a belt, and it bounds the wrong thing on purpose

`SWAP_LIMIT_PPM = 20,000` — 4× the intended move — is applied relative to the pre-swap spot. The size
cap is computed from the pool's CURRENT in-range liquidity and therefore cannot see liquidity thinning
beyond the active tick; this bounds the execution when it does.

🔴 **It is anchored on a price an attacker may have just moved, so it bounds EXECUTION QUALITY and not
manipulation.** A limit relative to spot is exactly the vacuous control this design is required not to
rely on. The manipulation bound is `SWAP_CAP_PPM` and nothing else. The belt is kept only for the
failure it CAN see, and it is not known to have bound on any crank in this run (§10).

---

## 6. THE LIQUIDITY RECURSION — THE CLIENT'S RULING, TESTED

### 6.1 The ruling, and the premise I was asked to test rather than accept

> *add the liquidity bucket's share to the locked position AS PRINCIPAL, via an ADD-ONLY entry point on
> the locker, rather than donating it as fee growth.*
>
> *the locker's core safety property is that liquidity cannot be REMOVED, not that it cannot be ADDED.*

**The premise holds, and the entry point is not a preference — it is REQUIRED.** Measured first, in
`test/fork/SpikeV4AddOnly.t.sol`, against the real Arc PositionManager:

```
  a NON-owner calling INCREASE_LIQUIDITY on the locked position
      → NotApproved(0xD6Bb…)  = 0x0ca968d8     REFUSED
  the OWNER (the locker) calling the same thing
      → liquidity 1,575,037,795,897,358,225 → 1,590,788,173,856,331,807   (+exactly 1%)
        token spent −9,804,366,698,012,352,435,850,110 ; quote delta +4,999
        NFT still owned by the locker
```

`INCREASE_LIQUIDITY` is gated on approval on **this deployment**. So the add cannot live on the
splitter and cannot be reached by granting the splitter an ERC-721 approval without also granting it
transfer authority over the locked NFT. It has to live on the contract that owns the position. The
client's ruling is the only construction that works.

### 6.2 Four things that make it safe HERE and would not make a general liquidity function safe

1. **`tokenId` is the locker's own `positionId`**, not an argument. No caller can point it elsewhere.
2. **The action bytes are constants in the locker's bytecode.** `INCREASE_LIQUIDITY` is `0x00`,
   `DECREASE_LIQUIDITY` is `0x01`; there is no caller-supplied path from one to the other.
3. **A `uint256` liquidity argument cannot wrap into a negative delta.** MEASURED, not reasoned:
   `type(uint256).max` reverts `SafeCastOverflow()` = `0x93dafdf1` against the real Arc
   PositionManager with the position's liquidity unchanged.
4. **The position's liquidity is read either side and a DECREASE REVERTS.** `LiquidityDecreased`. That
   is the assertion (3) is supposed to make unreachable, kept because this contract has no second
   chance. `ML6` flips the action byte to `DECREASE_LIQUIDITY` and it is this line that catches it.

Plus the caller check: **only that launch's splitter**, written once at `initialize` by the Portal with
no setter — a property of deployment rather than of a rotatable role. `test_W7` drives a stranger's
call and asserts the selector is `NotSplitter`, **not merely that the call failed**: without the
selector the test would pass with the check deleted, because a stranger's call would then fail for want
of an allowance instead. `ML7` caught the weaker version.

### 6.3 🔴 WHAT THE RULING COSTS, STATED PLAINLY

The locker's property was **"nothing this contract can do changes the position."** It is now
**"nothing this contract can do REDUCES the position."** The difference is real and it is not free:

- A splitter that added dust forever would grow an unrecoverable position.
- Value added here can never be taken out by anyone, including its owner — the same sentence the locked
  curve has always carried, now applying to the liquidity bucket's share as well.
- The locker's external surface goes **12 → 13 functions** (re-measured off the artifacts this run, not
  quoted: `ArgusV4FeeLocker` 13 functions and no `receive()`; the **v3** `ArgusFeeLocker` 15 functions
  **plus** a `receive()`, which is where C-18's figure belongs; this one 13 and no `receive()`). `test_W1` pins the count and names the one addition, so a further addition fails a test
  rather than depending on a reviewer noticing.

I did **not** establish that the add-only path breaks a stated property, so I did not stop. If a
reviewer finds one, the exact path is what matters, not the alternative.

### 6.4 Two mechanical findings the implementation turned on

- **`SETTLE_PAIR` DOES NOT WORK FOR AN ADD.** `INCREASE_LIQUIDITY` nets the principal it owes against
  whatever fee the position has accrued, so one leg can come back a CREDIT — measured `+4,999` quote on
  the very first spike — and `SETTLE_PAIR` reverts `DeltaNotNegative(currency)` = `0x3351b260` on it.
  The verified action set is `INCREASE_LIQUIDITY (0x00) + CLOSE_CURRENCY (0x12) ×2`, which settles a
  debt or takes a credit whichever the open delta turns out to be. Verified by execution, like the
  other four action bytes in this repo; a byte the PositionManager does not accept would have reverted
  `UnsupportedAction(uint256)` = `0x5cda29d7`, which is a different failure.
- **THE HARVEST HAS TO RUN FIRST, AND IT IS AN ACCOUNTING DECISION.** Because `CLOSE_CURRENCY` hands
  back accrued fees, **LP fees would otherwise come back looking exactly like unused principal** and be
  reclassified from revenue into liquidity principal, silently. `addLiquidity` runs the harvest and
  forwards it BEFORE it pulls, so everything forwarded in step 1 is revenue and everything forwarded at
  the end is residue.

### 6.5 The residue is PARKED, never re-split

`liquidityForAmounts` takes the MINIMUM of the two sides, so one side is consumed exactly and the other
leaves a residue equal to the ratio error. It comes straight back and is parked in
`pendingPrincipalQuote6/Token18`, accounted so no later crank can mistake it for revenue, and retried
on the next crank. Measured at a 100% liquidity allocation: **6,951 quote units and
35,451,551,704,695,421,892,565 token units** parked on one crank.

🔴 **This is the mechanism that keeps the cut off the allocation.** If the residue re-entered the
revenue stream it would be taxed a second time and the effective cut would drift — which is the defect
this rework exists to remove. `MS13` disables the parking and `test_Q4` goes red.

The splitter clamps the locker's reported residue to what it offered (`residue ≤ offered`), so the
amount treated as principal on the strength of another contract's report is bounded.

### 6.6 🔴 THE MEASUREMENT THE RULING HAS TO BE JUDGED ON

One launch per allocation, primed and traded once, the LP fees harvested so every allocation is
measured the same way, then cranked with **nothing traded in between** — so anything arriving in a
later generation came back from the split itself. `test_Q2`:

| liquidity allocation | next-generation revenue, ppm of the first | **effective treasury cut** | donate design's effective cut |
|---|---|---|---|
| 0% | 7,361 (0.74%) | **10.056%** | 10.00% |
| 25% | 5,368 (0.54%) | **10.053%** | 12.90% |
| 50% | 3,360 (0.34%) | **10.033%** | 18.18% |
| 75% | 1,350 (0.135%) | **10.013%** | 30.77% |
| **100%** | **661 (0.066%)** | **10.007%** | **100.00%** |

Under the donate design the ratio in the second column was `(1−t)·L` — measured at exactly 0.900 to six
figures at `L = 100%` — and the effective cut was `t / (1 − (1−t)L)`, which reaches 100%.

**Three things this table says, and the second is the one that must not be dropped:**

1. **The liquidity recursion is gone.** Principal is not fee growth and is never harvested by a
   zero-liquidity decrease.
2. **THE CUT IS 10.0%, NOT 10.00%.** The residual is 0.007 to 0.056 percentage points, and it is **not**
   the liquidity bucket. It is the netting swap's own 1% pool fee, credited to the locked position and
   harvested back as ordinary revenue — which is then taxed 10% like any other revenue.
3. **The residual runs the OTHER WAY.** It is largest at a 0% liquidity allocation, where the donate
   design was exactly 10%, and smallest at 100%, where the donate design took everything. A
   liquidity-heavy allocation wants both legs in roughly the mix they arrive in and therefore needs a
   smaller swap.

`test_Q3` separately asserts the exact half of the claim to the wei on both legs: **every unit the
crank processes is taxed exactly 10%**, at 0%, 50% and 100% liquidity allocations, because the treasury
is taken in kind off the top before a price is used for anything.

---

## 7. WHERE "X% MEANS X%" IS STILL NOT LITERALLY TRUE

**EXACT, ALWAYS, INDEPENDENT OF PRICE:**

- the treasury's cut, in both currencies and in value, because it is taken in kind before the swap;
- each bucket's share of the pot it is paid out of — truncating divisions with the last bucket taking
  the remainder, so the parts sum to the pot to the wei;
- conservation: nothing arrives that is not paid, parked, or carried.

**NOT EXACT — four places, all disclosed:**

1. 🔴 **The split of value BETWEEN quote-paid and token-paid buckets is exact only up to the netting
   swap's slippage.** The swap pays the pool's own **1% fee** and moves the price against itself. A 60%
   creator allocation therefore delivers 60% of value **less that cost**. This is the reverse of the old
   design's guarantee, which was exact per leg and wrong per bucket, and it belongs in the
   creator-facing copy. Most of the 1% returns to the launch through the locked position, which is
   exactly the residual measured in §6.6.
2. **When the swap cap binds, only part of the crank is processed.** Proportions stay exact; the
   remainder waits for the next block. Disclosed per crank in `Distributed`.
3. **When the netting swap fails** — a pool state that refuses it, or somebody else holding the
   PoolManager's unlock — the crank pays out at the un-netted ratio and emits `NettingSwapFailed`.
   Nothing is lost and every bucket is still paid, which is the property that matters on a line with no
   owner; but that crank's cross-currency split is wrong and only the log says so. `test_X3` drives it
   from inside a hostile nested unlock.
4. **Under `RewardMode.NONE` a dividend allocation becomes a liquidity allocation.** Disclosed by
   `DividendRerouted`, and it is the only reroute left.
5. **Truncation dust goes to the liquidity bucket** — at most 2 wei per pot per crank, and it becomes LP
   principal in the launch's own locked position rather than enriching a named address.

---

## 8. THE SEAM AND THE FROZEN CONTRACTS

`ArgusV4TaxHook.sol` is untouched. `git diff HEAD -- src/ArgusV4TaxHook.sol` is empty and its **creation
bytecode is byte-identical to `7dbed1b`**, checked by hashing the artifact on both sides rather than by
reading a diff:

```
IDENTICAL  ArgusV4TaxHook         ba747ce3ff55c0eeec5b   (vs HEAD - the audited seam)
  control: ArgusV4HookedSplitter hashes DIFFERENT from HEAD (03ea2c19ae49 -> ...)
```

The control is what makes the first line a comparison. The rework changed what the splitter DOES with
the two legs and not what it RECEIVES: the hook still `take`s the unspecified leg to the splitter
address, one call, no arguments moved.

The ten pre-existing contracts are byte-identical against a clean worktree at `origin/arc-chain` built
with the same `lib/` and `remappings.txt`
(`tools/hooked-splitter/prove-frozen-bytecode.sh`, exit 0):

```
IDENTICAL  ArgusV4Portal d1ae7832afae53571ad2 · ArgusV4FeeLocker aded4b59131a6adc9915
IDENTICAL  ArgusV4LaunchToken 428b8aa86fd265550a0e · ArgusV4RewardTracker 00a2a10be2caeb6db8e9
IDENTICAL  ArgusV4LaunchConfig aaaf3bc35d8b7d20ad90 · ArgusTaxToken ab9a0a1db6c690a6e9cd
IDENTICAL  ArgusPortal a6fb863cf809bb7a9ee1 · ArgusTaxProcessor 236042e596d4654d8771
IDENTICAL  ArgusDividendTracker 5509a98b02f0e23f0db1 · ArgusFeeLocker eed954b52027c8dea6ed
  control: a one-comment edit to ArgusV4LaunchConfig hashes DIFFERENT, so the ten mean something
```

`via_ir` stays off and `foundry.toml` is untouched. One function in `src/`
(`ArgusV4HookedLocker._increase`) and six test helpers were split out purely for the 0.8.24 stack
limit rather than reach for a setting that would move all ten.

⚠️ **`forge fmt` MUST NOT BE RUN REPO-WIDE.** The tree is already non-conforming — `forge fmt --check`
reports diffs in `src/ArgusDividendTracker.sol`, which is one of the ten — and reformatting a frozen
source changes its CBOR metadata hash and therefore its creation bytecode. New files here follow the
`fmt` settings by hand.

⚠️ **ONE THING FOR THE PARALLEL AUDIT, NOT CHANGED HERE.** `ArgusV4TaxHook.sol:510` says *"the splitter
has no `receive()` for the quote leg to land in."* **The splitter has had a `receive()` since `7dbed1b`**
(line 768 there, 1352 now). It is not a code defect — `take` of the `0x3600` view settles as an ERC-20
transfer either way, and the splitter's `receive()` is empty — but the SENTENCE'S REASON is wrong, and a
wrong reason in a frozen comment is how a future edit gets justified. Reported rather than edited,
because the seam is frozen for this round.

---

## 9. EVERY GUARD, WITH THE MUTANT THAT KILLS IT

`tools/hooked-line/mutants.json`, run by `tools/hooked-line/prove-hooked-mutants.mjs`: **31 cases, 31
proved.** Each applies a transient mutation, asserts the named tests go RED **and that at least one
fails on the assertion that names the property**, and asserts the tests that must not move stay green.

**Restore safety proved before the first mutant**, by `prove-restore-safety.sh`, which ends the harness
three ways and checks the file's sha256 from outside the process — and asserts **which trap fired**, not
merely that something restored:

```
  crash  (exit 1):   RESTORED   TRAP=uncaughtException
  signal (exit 130): RESTORED   TRAP=SIGINT
  exit   (exit 7):   RESTORED   TRAP=exit
  control: an edited file compares DIFFERENT, so the three above mean something
```

**Carried unchanged from the build round (24):** MH1–MH9 (hook), ML1–ML5 (locker), MS1, MS2, MS5, MS8
(splitter), MP1–MP2 (Portal).

**Reworked, because the guard they targeted no longer exists in that form (5):**

| id | what it breaks | what goes red |
|---|---|---|
| MS3 | the remainder bucket computed by multiplication instead of subtraction | `testFuzz_R2` — the shares stop conserving |
| MS4 | the treasury cut deleted from the netting | `test_D1` — "the treasury did not take exactly 10%" |
| MS6 | the no-tracker fold deleted — a `NONE` launch keeps a dividend weight nothing can pay | `test_D4` |
| MS7 | the liquidity bucket's currency split by a SECOND truncating multiplication | `testFuzz_R1` — the weights stop summing to BPS |
| MS5 | (anchor updated only) `distribute` splits the BALANCE instead of balance−accounted | `test_W6` |

**New, for the guards this rework introduced (7):**

| id | what it breaks | what goes red |
|---|---|---|
| **ML6** | the locker's action byte `INCREASE_LIQUIDITY` → `DECREASE_LIQUIDITY` | `test_Q1` — the position must not shrink |
| **ML7** | the locker's splitter-only check on `addLiquidity` | `test_W7` — refused for the wrong reason |
| **MS9** | the sandwich cap removed — the netting swap becomes unbounded vs depth | `test_V7` — "the cap did not bind" |
| **MS10** | the cap scales ONE leg instead of both | `test_V8` — different scale factors |
| **MS11** | the netting swap's DIRECTION inverted in the unlock callback | `test_V1` — no netting swap happened |
| **MS12** | the swap's output read from the DELTA instead of the BALANCE | `test_V6` — the netting lost the tax |
| **MS13** | the principal residue re-split instead of parked | `test_Q4` — the residue was not parked |

### 9.1 The census

`make census` — **TOTAL VIOLATIONS 0**, 14 contracts discovered, 142 paths reached, 41 unexaminable
(was 27; pins raised in the Makefile with the reasoning inline).

🔴 **THE CENSUS RAISED A REAL VIOLATION ON THE FIRST DRAFT AND IT WAS FIXED BY REORDERING, NOT BY
MOVING THE PIN.** `_allocate` paid the creator before funding the tracker, so `claimableQuote6` and
`accountedQuote6` could be written **before** a non-reverting send — RULE 1's exact shape. The two
buckets are independent, so the dividend now goes first and the shape does not exist. The contract
carries a "do not swap these two lines back" note.

The **41 − 27 = 14 net new unexaminable paths** were diffed against `HEAD` rather than inferred from the
totals. 18 added, 4 removed (`_routeQuote`/`_routeToken` no longer exist):

```
added:   ArgusV4HookedLocker  addLiquidity ×3, _increase ×2, _arm ×2, _disarm ×2, _pull
         ArgusV4HookedSplitter distribute, _net ×2, _allocate, _deliverPrincipal ×4
removed: ArgusV4HookedSplitter _routeQuote ×2, _routeToken ×2
```

They are all on the netting and principal-delivery paths — the same class the original 16 covers.
UNTESTED is a limit of the instrument, not a verdict on the code: it means the send's failure branch
lives inside a helper rather than at the call site, so RULE 1 has nothing to resolve against.

---

## 10. THE INSTRUMENT DEFECTS THIS RUN'S OWN CONTROLS CAUGHT

Ten, and **six of them were in tests this run wrote**:

1. 🔴 **`test_V6` WAS A DEAD INSTRUMENT.** `amountOut · 1e18 / amountIn` integer-divided to the literal
   `3` on both runs; the comparison was between two identical constants. Caught by `MS12`, not by
   review. Rewritten as a self-vs-stranger measurement from an identical reverted state (§4.4).
2. 🔴 **`test_Q2` CONFLATED CARRY-FORWARD WITH RECIRCULATION.** It read 188,299 ppm and that number was
   the swap cap doing its job — pass 1 processed 80% and pass 2 processed the carried remainder of the
   **same** money. Now it drains the carry using the crank's own `Distributed` event and asserts the
   drain completed before taking the ratio.
3. 🔴 **`test_Q2`, SECOND DEFECT: the allocations were not measured the same way.** A launch with a
   liquidity bucket harvests LP fees as a side effect of its principal add; one with `liqBps = 0` never
   does. Without an explicit `collect()` first, 0% read 0 ppm and 25% read 188,299 ppm and **neither
   number was recirculation.**
4. 🔴 **`test_Q3` ASSERTED AGAINST ARRIVALS, NOT AGAINST WHAT WAS PROCESSED** — and called a correctly
   binding cap a broken treasury cut (62,823 against 78,535, which is exactly 0.79993 of it).
5. 🔴 **`test_W7`'s FIRST VERSION COULD NOT TELL "NOT ALLOWED" FROM "NO MONEY".** A bare `assertFalse`
   passes with the caller check deleted, because the pull then fails for want of an allowance. Caught by
   `ML7`; now asserts the selector.
6. 🔴 **`test_X3` ASSERTED THAT A CORRECT CONTRACT MUST DO SOMETHING IT MUST NOT.** A crank whose swap
   failed still pays every bucket, so there is nothing left to retry — "the next crank nets" was false
   by construction until new revenue was traded first.
7. **`test_W6`'s PREMISE BROKE FOR A LEGITIMATE REASON.** A second crank is no longer a no-op when the
   launch has a liquidity bucket, because the principal add harvests. The launch in that test is now
   deliberately `liqBps = 0`, with the reason written down.
8. **THE MUTATION HARNESS REFUSED ITS OWN TWO-EDIT CASE.** `apply()` created one backup per EDIT rather
   than per FILE, so `MS12`'s second edit found the first edit's `.mutbak` and reported an anchor
   failure — an instrument defect wearing a code defect's error message. Fixed; the stale-backup
   refusal itself is right and stays.
9. **THE FIRST ADD-ONLY SPIKE USED `SETTLE_PAIR` AND DIED ON A FEE CREDIT** (`DeltaNotNegative`), which
   is how `CLOSE_CURRENCY` was found (§6.4).
10. **THE FIRST ADD-ONLY SPIKE ALSO UNDER-FUNDED ITS OWN ADDER** and read `TRANSFER_FROM_FAILED` as a
    permission result. The trace showed `ERC20InsufficientBalance` inside it; the permission answer came
    one run later.

⚠️ **A LIMITATION OF THE MUTATION HARNESS, NOT A FAILURE.** Its final check asks git whether any
tracked file is modified, which counts an uncommitted working tree as leakage. Its sha256 check — the
one that actually proves restoration — passed on every run. Confirmed after committing: **31/31 cases
proved the guard, `FINAL: git reports no tracked file modified.`** Run it on a clean tree, not before.

---

## 11. WHAT I DID NOT MEASURE

- **THE PRICE-LIMIT BELT HAS NEVER BOUND.** `SWAP_LIMIT_PPM = 20,000` is not known to have been reached
  by any crank in this run. It is reasoned (§5.6) and unexercised. A test that manufactured a pool with
  liquidity thinning sharply beyond the active tick would exercise it; none was written.
- **THE CAP AGAINST A REAL MULTI-BLOCK CAMPAIGN.** §5.4's claim that repeating a losing sandwich
  multiplies the loss follows from the ladder rung-by-rung; a driven K-block campaign was not run.
- **THE LADDER AT OTHER POOL SHAPES.** Two depths (1× and 11×) on one pool at one pin, both directions.
  Not swept over tick spacing, fee tier, or a pool with a large third-party position straddling the
  active tick.
- **C-24 APPLIES TO EVERY QUOTE FIGURE HERE.** The `0x3600` native-move primitive is a shim under fork;
  the ERC-20 surface (`approve`, `allowance`, `transferFrom`, `balanceOf`) is the real deployed code.
  **The Permit2 pull of the quote leg inside `addLiquidity` is therefore shim-conditioned on the
  underlying native transfer** and has never been executed against the real precompile.
- **GAS AT SCALE.** One crank measured (§12). No sweep over allocation, revenue size or pool state, and
  no measurement of a crank that both harvests a large backlog and adds principal.
- **THE ADD AGAINST A POSITION WITH A SUBSCRIBER.** v4 positions can carry one; none of these do, and
  nothing here tests what a subscriber's notification would do to the add.
- **THE `TRACKER_ASSET_UNKNOWN` BRANCH HAS n = 0 REAL INSTANCES.** It is reachable only through a token
  that wires a tracker paying neither of its pool's currencies, which the Portal cannot produce. It is
  held open by reasoning, not by a fixture.
- **NO DEPLOYMENT, NO BROADCAST, ON ANY NETWORK, FOR ANY REASON.** Every number here is a fork
  measurement at pin 19,370,000.

---

## 12. VERIFICATION

```
make verify                                    exit 0
  census      14 contracts, 142 paths, TOTAL VIOLATIONS 0, 41 unexaminable (pinned)
  unit        576 tests passed, 0 failed        (baseline 569)
forge test --match-path 'test/fork/*'
              462 tests passed, 0 failed        (baseline 447)
node tools/hooked-line/prove-hooked-mutants.mjs
              31/31 cases proved the guard      (baseline 24/24)
tools/hooked-line/prove-restore-safety.sh      exit 0, all three traps named
tools/hooked-splitter/prove-frozen-bytecode.sh exit 0, ten frozen + the hook, two controls fire
```

**Sizes and cost.** Runtime bytecode, and the same scenario measured on both sides:

| | `7dbed1b` | now | |
|---|---|---|---|
| `ArgusV4HookedSplitter` | 8,895 B | 15,947 B | margin 8,629 B |
| `ArgusV4HookedLocker` | 4,940 B | 7,745 B | margin 16,831 B |
| `ArgusV4HookedPortal` | 21,200 B | 21,372 B | **margin 3,204 B — the tightest on the line** |
| `ArgusV4TaxHook` | 3,346 B | 3,346 B | unchanged, byte-identical |
| `distribute()`, same launch and trades as `test_D1` | 517,486 gas | **1,100,248 gas** | **+112.6%** |
| of which `addLiquidity` | — | 482,392 gas | harvest + Permit2 arm/disarm + increase |

**A crank now costs roughly twice what it did.** It is doing a different job — a swap through the
PoolManager and a principal add through the PositionManager, where the old one did a donate — and it is
a keeper call rather than a hot path. It is stated as a number rather than absorbed.

### Reproduce

```
cd contracts-ark
echo 'ARC_RPC_URL=https://rpc.arc-scan.org' > .env      # chain 5042, archive at pin 19,370,000
make setup && make verify
forge test --match-path 'test/fork/*'
forge test --match-path 'test/fork/ArgusV4HookedSandwich.t.sol' -vv    # the ladder, §5
forge test --match-test test_Q2 -vv                                     # the cut table, §6.6
tools/hooked-line/prove-restore-safety.sh && node tools/hooked-line/prove-hooked-mutants.mjs
tools/hooked-splitter/prove-frozen-bytecode.sh
```

### Files

**Added:** `src/libraries/ArgusV4Liquidity.sol` · `test/fork/ArgusV4HookedSandwich.t.sol` ·
`test/fork/SpikeV4AddOnly.t.sol` · `tools/hooked-splitter/prove-frozen-bytecode.sh` · this report.
**Changed:** `src/ArgusV4HookedSplitter.sol` (the rework) · `src/ArgusV4HookedLocker.sol`
(`addLiquidity`) · `src/ArgusV4HookedPortal.sol` (`stateView` in the config, `bindRange` after the
mint) · the hooked test suites · `tools/hooked-line/mutants.json` and its harness · `Makefile` (census
pins). **Untouched:** `src/ArgusV4TaxHook.sol` and the ten frozen contracts.

---

## 13. WHAT THE CLIENT STILL HAS TO DECIDE

1. **THE 10.0% / 10.00% DISTINCTION.** The recursion is gone; a residual of 0.007–0.056 percentage
   points remains and is the netting swap's pool fee. If "exactly 10.00%" is a hard requirement rather
   than a target, it is not met and no construction here meets it — a swap costs the pool's fee, and
   most of that fee comes back to the launch and is revenue.
2. **THE CREATOR-FACING SENTENCE.** "Your share is exact in value up to the netting swap's slippage" is
   the honest one, and it is the opposite of what the old design would have said. It belongs on the
   `/create` page, not in natspec.
3. **THE 5,000 ppm CAP IS A CONSTANT ON A CONTRACT THAT CANNOT BE CHANGED.** It is derived from a ladder
   on one pool at one pin. If a launch is expected to earn more than about 0.5% of its own pool depth
   per block, its cranks will routinely process part of the arrivals and carry the rest.
4. **THE LOCKER'S PROPERTY CHANGED** from "nothing can change the position" to "nothing can REDUCE it".
   That was his ruling and it is implemented; it is worth re-reading §6.3 with the deploy in front of
   him, because it is the sentence a buyer of a launched token is relying on.
