# VERIFY — `ArgusV4HookedSplitter` rework 2, against its own report

**Verdict: PASS.** Everything that would have failed this round was tested directly and held: no
inverted assertion is weaker than the one it replaced, the jam genuinely takes nothing under attack,
and the frozen seam is frozen. **The shim — the instrument nobody had measured, sitting under every
quote figure in the report — is honest on value across all eight paths I could reach on the live
chain, and wrong on gas by 2.67×.**

Six things are weaker than stated. One is a finding rather than a wording problem, and it is the
finding the audit ranked lowest: **F-6 is reported CLOSED, and its own remediation routes the crank
into a state where the entire pot is distributed un-netted — the creator paid zero, the treasury paid
its full 10%.** Byte-identical on the pre-fix contract, so it is pre-existing rather than a
regression; but it is the F-1 misallocation reached by a path F-1's invariant does not cover, and
`test_R5` cannot see it.

**Branch verified:** `rework/v4-hooked-splitter-2` @ `f3969f8` (confirmed).
**Against:** `d9ebb4f` (pre-fix), `origin/arc-chain`, and live Arc mainnet 5042 at pin 19,370,000.
**Nothing was broadcast, on any network. No contract or test on the branch was modified** — every
probe ran in a detached worktree under `/private/tmp`, and the working tree is clean at `f3969f8`.

| § | claim | verdict |
|---|---|---|
| 1 | the three inverted audit assertions are not weakened | **CONFIRMED** — and a fourth was inverted and reported as "new" |
| 1b | `prove-audit-tests-inverted.sh` proves the inversions load-bearing | **WEAKER THAN STATED** — it proves two of the three |
| 1c | "the other 16 audit tests are unmodified and green" | **WEAKER THAN STATED** — `test_A2` is green on both contracts and now prints a 100% creator loss on the *fixed* one |
| 2 | F-1 CLOSED — a jammed crank takes nothing | **CONFIRMED** under direct attack |
| 2b | "nothing is taken from a distribution until that distribution completes" | **WEAKER THAN STATED** — scoped to the failed-swap path; the no-depth path is not covered |
| 3 | the shim | **MEASURED HONEST** on value (8/8 paths). **MEASURED WRONG on gas** (~2.7×) |
| 4 | F-3 re-measured clean at `taxBps = 0` | **CONFIRMED** on the numbers; **WEAKER THAN STATED** on the attribution |
| 5 | F-2 break-even k=2 → k=12; arb needed ~43 bps → under 5 | **CONFIRMED** (both columns reproduced); the "~9×" is a ladder artifact, not a measurement |
| 5b | does the per-window cap inflate under a front-run? | **1.009× at the ladder's own size, then 0×** — the ladder is not optimistic on this axis |
| 6 | the instruments | 7/7 acceptance tests proven red; **6 of 8 measurement tests cannot fail**, including the one that sized the shipped constant |
| 7 | the frozen set | **CONFIRMED** independently, at source level, which is stronger than the bytecode check offered |

---

## 1. THE THREE INVERTED ASSERTIONS — CONFIRMED, AND THERE ARE FOUR

Each replacement is at least as strong as what it replaced, and none is merely different.

| # | the audit's assertion | the rework's | strength |
|---|---|---|---|
| 1 | `assertGt(jam.treasuryToken18, honest.treasuryToken18)` | `assertEq(jam.treasuryToken18, 0)` | `== 0` is the maximal claim on that variable; strictly stronger |
| 2 | `assertEq(swapBudgetRemainingPpm(), 0)` | `assertEq(…, 5_000)` | same form, exact equality, correct post-fix property |
| 3 | `assertFalse(… nSig …)` per log | collect, then `assertTrue(recovered)` | exact dual; each is the strongest form of its own claim |
| **4** | `assertLt(jam.creatorQuote6, honest.creatorQuote6)` | `assertEq(jam.creatorQuote6, 0)` | stronger — but §1's table does not list it, and §1's prose calls it one of the *new* assertions |

Finding 4 is not a weakening. It is a fourth inversion described as an addition. `== 0` implies
`< honest` given the retained `assertGt(honest.nettedCranks, 0)` control.

The only thing deleted outright is an `emit log_named_uint("creator loss, ppm of honest ", …)`.
Information, not an assertion.

### Re-run, and the failures are assertion failures rather than endpoint failures

```
== the REWORK's audit tests, against the PRE-FIX contract ==
[FAIL: a jammed crank still moved token to the treasury: 4917870836598758435878441 != 0] test_A1…
[FAIL: the jammed crank spent the block's budget: 0 != 5000] test_A3…
== CONTROL: the same file against the FIXED contract ==
[PASS] test_A1…   [PASS] test_A3…
PROVEN: RED on d9ebb4f, GREEN on the rework.
```

`4,917,870,836,598,758,435,878,441` reproduces the audit's own F-1 figure to the digit, and the gas
differs between the two sides (15,068,547 vs 14,739,138), so different code ran.

### 1b. THE PROVER DEMONSTRATES TWO OF THE THREE INVERSIONS — WEAKER THAN STATED

Foundry 1.x `assertEq` reverts. `test_A3`'s inverted budget assertion is the first of the two in that
test, so **inversion 3 is never evaluated on the pre-fix source** — `-vv` shows an empty `Logs:` block
and a single failure. The script's headline is about the two *tests*, and it is read as being about
the three *assertions*.

Proved by hand instead: neutralising inversion 2 in a throwaway worktree and re-running gives

```
[FAIL: the jam denied the block to the honest crank behind it] test_A3… (gas: 12476699)
```

So inversion 3 **is** load-bearing. The script does not show it.

### The whole `test_A1` chain, walked on the pre-fix source

Neutralising the first *N* assertions one at a time:

| assertion | on `d9ebb4f` |
|---|---|
| `assertEq(jam.treasuryToken18, 0)` | RED — `4917870836598758435878441` |
| `assertEq(jam.treasuryQuote6, 0)` | RED — `502425` |
| `assertEq(jam.creatorQuote6, 0)` | RED — `4521838` |
| `assertEq(jam.splitterTokenLeft18, arrived)` | RED — `428194058952221019198351 != 5346064895550979455076792` (the audit's 8.01%) |
| `assertGt(creator.balance, 0)` — "the carried leg reached the creator afterwards" | **GREEN** |
| `assertGt(token.balanceOf(treasury), 0)` — "the treasury was paid afterwards" | **GREEN** |

Four of the six discriminate. The two that do not are the pair §1 describes as "the carried leg is
fully payable afterwards" — on the defective contract they are satisfied by the money the jam paid at
the un-netted ratio, i.e. **by the defect itself**. They are honest liveness assertions on the fixed
side and they are not evidence for the fix.

### 1c. 🔴 AN AUDIT TEST THAT ALSO NEEDED RE-READING, AND DID NOT GET IT — `test_A2`

`test_A2_aJammedCrankMisallocatesAcrossCurrencies` is counted among "the other 16 audit tests are
unmodified and green". It is unmodified, and it is green — on **both** contracts, because its
surviving assertion is the uninverted `assertLt(jam.creatorQuote6, honest.creatorQuote6)` and `0` is
less than anything. Run on the **fixed** contract it prints:

```
honest creator quote6: 5133857
jammed creator quote6: 0
creator loss, ppm of honest : 1000000
```

Two problems, and the second is the one that matters. Its **title** names a behaviour that no longer
occurs: a jammed crank does not misallocate across currencies any more, it distributes nothing at
all. And its **log** now reports a 100% creator loss on the fixed contract, against 27.7% on the
defective one — where the truth is that the creator loses **nothing**, because the arrivals are
carried and paid by the next crank, which is precisely what `test_A1`'s new assertions establish.

This is the same class as the three inversions — a reproduction test that must be re-read once the
defect is absent — and it is the one that was not re-read. Anyone scanning the audit suite's output
after the fix sees a number that reads as a regression and is an artifact. It wants the same
treatment `test_A1` got.

### The prover's own exit code is not a safe signal

`A1=$(… grep -c '^\[FAIL.*test_A1…')` counts *any* failure. A `vm.createSelectFork` 429 is a failure.
I reproduced the rate limiting independently — **32 hits in one `-j 4` full-fork run**, all
`{"reason":"edge_rate_limited","scope":"client"}` — so the RED half of this prover is satisfiable by
the endpoint. §8b of the report says exactly this about fork reds in general; its own prover embodies
the confusion. The GREEN half is safe, because a green cannot be manufactured this way.

---

## 2. F-1 — CLOSED, AND THE INVARIANT IS NARROWER THAN THE SENTENCE

### What I attacked, and what held

| attack | result |
|---|---|
| **Partial fills** | Held. `_swap` returns `spent = inBefore − inAfter` and `got` as balance deltas, and `_carryUnclaimedLeg` keys the tax on `spent`. A short fill is accounted at what actually moved, not at what was offered. |
| **A swap that succeeds at a terrible price** | Not a take-without-complete. `got` is measured; the treasury's cut is in kind on arrivals and is unchanged by the price. That is F-3. |
| **Reentrancy through the payout legs** | Held. `_pushQuote` *is* a raw native `.call{value:}` with a 100,000-gas stipend, so it **does** invoke the recipient — unlike the `0x3600` ERC-20 transfer (§3, measured). But `distribute()` and `claim()` are both `nonReentrant` on one guard, and `unlockCallback` refuses strangers (MS1/MS2). No path found. |
| **A carried leg carried twice, or not at all** | **REFUTED as a risk — the accounting does reach the next crank.** `c.quote6 = balanceOf(this) − accountedQuote6`; `carriedQuote6`/`carriedToken18` are event fields only and never touch `accounted`. There is no second counter and nothing strands. `test_R1` asserts arrivals intact to the wei on both legs, and goes red on the pre-fix source. |

One precision qualification. "A swap that fails processes **nothing**" is exactly true of *the
crank's own arrivals*, but `distribute()` still calls
`_deliverPrincipal(liqQuote6 + pq, liqToken18 + pt, …)` after `_net` returns, having already removed
the parked principal from `accounted` at `:745-746`. Under the jam that add also needs the unlock, so
it reverts and re-parks — the jam remains a no-op, which is what `test_R1` measures. The sentence is
right about the jam and slightly wider than the code.

### 2b. THE INVARIANT DOES NOT COVER THE NEIGHBOURING PATH, AND F-6's FIX ROUTES INTO IT

`_capPlan`'s two F-6 returns are

```solidity
if (c.liquidity == 0) return (true, 0);
if (depth == 0)       return (true, 0);
```

Both return `capped = true` **before the arrival-scaling block at the bottom of the function**. So
`_net` re-derives `_postTreasury` from the *un-scaled* arrivals, `amountIn` is 0, the `!ok` early
return is never reached, and the crank falls through and distributes **100% of the pot** at the
un-netted ratio — where a genuinely capped crank scales the arrivals so "every proportion downstream
stays exact".

Measured. `taxBps = 0`, four-way `[2500, 2500, 2500, 2500]`, identical hand-placed pot of
`49,021,833,490,061,762,957,356,218`, the only variable being in-range liquidity:

| | pool in range | zero in-range liquidity |
|---|---|---|
| creator, quote6 | 12,006,759 | **0** |
| treasury, token18 | 2,098,986,732,515,039,693,455,023 | **4,902,183,349,006,176,295,735,621 — exactly 10% of the pot** |
| burned | 4,722,720,203,791,080,924,446,270 | 14,706,550,047,018,529,141,376,433 |
| left at splitter | 28,265,240,137,894,335,848,611,337 | 197,609,395,947,118,864,412,272 |
| in-range liquidity | 1,589,555,412,455,797,436 | 0 |

On a four-way launch the creator is paid in quote, and no swap ran to produce any — so the creator
receives **nothing** while the treasury receives its full in-kind 10% and the burn bucket takes 30%.
This is the audit's §9 shape ("the cancellation has exactly one leg, and it is missing precisely when
the swap does not happen") and F-1's `test_A2` misallocation, on a path the report calls closed.

**Control: byte-identical on `d9ebb4f`.** Every figure above reproduces on the pre-fix contract. So
this is **pre-existing, not a regression** — the rework changed the mechanism (unbounded swap →
refusal) without changing the outcome. §6 does disclose that "the crank still pays out at the
un-netted ratio"; what it does not say is that the arrivals are not scaled, so the whole pot goes in
one crank, and that on a four-way launch the creator's share of it is zero.

Reachability: 16× the M3 ladder's front-run (160,000 ppm of token depth) puts the pool at
`sqrtP = 4,295,128,740` — `MIN_SQRT_PRICE + 1` — with in-range liquidity 0. The state is sticky:
with no in-range liquidity there is nothing for an arbitrageur to trade against.

`test_R5`, the F-6 acceptance test, asserts `assertGt(q + t, 0)` — the fee stream is alive — and
nothing about who receives what. It cannot see this.

---

## 3. THE SHIM — **MEASURED HONEST** ON VALUE, **MEASURED WRONG** ON GAS

Nobody had compared `ArcNativeUsdcShim` to the chain. It is comparable, and the instrument is free:
Arc's node serves `eth_call` with **state overrides** (already relied on in `foundry.toml`'s cancun
note). Probe contracts injected via the `code` override execute Arc's **real** `0x3600` implementation
— including its call into the `0x1800` marker that revm cannot run — at block 19,370,000. Read-only;
nothing broadcast. The same probes were then run under `forge` on the fork at the same pin with
`ArcPrecompiles.install()`.

| # | probe | live Arc @ 19,370,000 | fork + shim | |
|---|---|---|---|---|
| A | transfer 250 USDC | q6 `1e9 → 7.5e8`, `0 → 2.5e8`; native `1e21 → 7.5e20`, `0 → 2.5e20`; `true` | identical | ✅ |
| B | recipient is a contract with a counting payable fallback | **`hits == 0`**, credited `2.5e8` | **`hits == 0`**, credited `2.5e8` | ✅ |
| C | zero-value transfer | `true`, no movement | identical | ✅ |
| D | exact balance | `true`, `1e9 → 0` | identical | ✅ |
| E | balance + 1 | **REVERT** `Error("ERC20: transfer amount exceeds balance")` | **byte-identical revert data** | ✅ |
| F | dust — balance `2.5e20 + 999` wei | q6 `→ 0`, 999 wei stranded, recipient `2.5e8` | identical | ✅ |
| G | `transferFrom` via an approved puller | `1e9 → 7.5e8`, allowance `→ 0` | identical | ✅ |
| H | self-transfer (the one case the shim hand-codes) | no change, `true` | no change, `true` | ✅ |

**The 6dp/18dp relation is not a shim behaviour at all.** `decimals()` is 6 live, and a `balance`
override of `1e21` reads back through `0x3600.balanceOf` as `1e9` — the 1e12 relation confirmed on
chain. The scaling happens inside `0x3600`'s real bytecode, which is present on the fork; the shim
models only the innermost 18dp native move at `0x1800`.

**At the boundary, E reverts inside `0x3600`'s own code before `0x1800` is ever reached** — which is
why the revert data matches byte for byte, and why the shim's own `InsufficientNativeBalance` is dead
code on that path.

**B closes the audit's §12 caveat.** The audit wrote: *"if the real `0x3600` precompile's `transfer`
does invoke the recipient, [`test_D3`'s] measurement does not carry."* Measured: it does not invoke
the recipient. `test_D3`'s zero-callback result carries by the argument it was measured with, and so
does the shim's use of `vm.deal`, which cannot run code.

### The two divergences

🔴 **1. GAS. The shim under-costs a quote-leg transfer by ~2.7×.**

| | live `eth_estimateGas`, bare `0x3600.transfer` | shim, `gasleft()` around the same call |
|---|---|---|
| | **74,634** (~53,200 execution, net of 21,404 intrinsic) | **19,908** |

Ratio on execution: **2.67×**.

Which splitter paths inherit it needs care, and I got it wrong before checking. **`_pushQuote` is a
native `.call{value:}`, not an ERC-20 transfer**, so the quote payout leg never reaches the shim —
revm moves native directly. `_pushToken` moves the launched token, also not the shim. The shim is
reached by `0x3600` `transfer`/`transferFrom`: the swap's settlement leg and the locker's principal
pull. So the report's **"gas per jam 165,066 → 64,437"** is fork gas for the ordinary reason that
revm is not Arc, and additionally by this factor on whichever of those two paths a given crank
crosses.

**I am not offering a corrected figure**, because I did not count the shim invocations on either
side. The *direction* is safe on structure alone — a post-fix jammed crank reaches `_swap`, fails,
carries, and returns, so it performs strictly less work than one that paid two legs first. The
absolute numbers should not be quoted as the price of the attack without being re-derived on Arc.

**2. `totalSupply()`.** Live returns `4,359,325,370,008` (6dp); the shim returns a test-settable
`totalSupplyNative18` defaulting to **0**. Nothing in the splitter, the locker or any rework
instrument reads USDC `totalSupply` — the only setter call in the tree is `ArcPool.t.sol:566`. **No
rework number inherits it.**

### Which of the rework's numbers inherit the shim, and whether they survive it being wrong

- **Every ppm-of-depth figure survives regardless** — M1's 197, the M3 ladder, M5/M6/M7, R3's bound.
  Depth comes from `StateView.getLiquidity`/`getSlot0` on real Arc contracts, not the shim, and these
  are ratios of two quantities the shim treats identically. A ratio between two equally-wrong numbers
  survives; this is that case.
- **Absolute quote6 payouts are now measured-good, not merely assumed** — M8's table and F-1's
  treasury/creator figures. The shim conserves value exactly on all eight probed paths.
- **Gas does not survive.** Labelled above.

### What is still unmeasured, and what it would take

Arc runs a **node-level blocklist on native value transfers, below the EVM**, correctly disclosed in
`Fixtures.sol` as not emulable. `_pushQuote` is a native `.call{value:}`, so a payout to a
node-blocklisted address would fail on real Arc and succeed under fork. `_pushQuote` has a parking
failure path so the shape is handled; the reachability is unmeasured. Closing it needs a known
blocklisted address on Arc, and an `eth_call` state override cannot reach it because the enforcement
sits below the EVM the override runs in.

**C-24 should be narrowed rather than repeated.** It currently reads as a blanket caveat on every
quote figure. On the evidence above it applies to gas and to the node-level blocklist, and not to
value.

---

## 4. F-3 — THE NUMBERS ARE CLEAN; THE ATTRIBUTION IS ONE OF TWO MECHANISMS

All **seven** rows reproduce to the digit, not the two asked for:

| attacker's action | rework | mine | vs clean |
|---|---|---|---|
| sell 2,000 ppm | 2,029,162 | 2,029,162 | −2,863 ppm (−0.29%) |
| sell 10,000 ppm | 2,006,199 | 2,006,199 | −14,147 ppm (−1.41%) |
| sell 40,000 ppm | 1,924,767 | 1,924,767 | −54,163 ppm (−5.42%) |
| sell 120,000 ppm | 1,738,342 | 1,738,342 | −145,773 ppm (−14.58%) |
| buy 50 USDC | 2,088,077 | 2,088,077 | +26,087 ppm |
| buy 200 USDC | 2,253,105 | 2,253,105 | +107,182 ppm |
| buy 400 USDC | 2,486,529 | 2,486,529 | +221,887 ppm |

Clean: 2,034,990. The de-confounding is sound — `taxBps = 0`, and an identical pot restored by
snapshot on every rung, so the attacker's own trade is not taxed into the pot.

### 🔴 A second spot-driven channel, which the report attributes to the first

`test_M8` carries no control on what else moves with spot. I added one. `quoteShareBps` across the
same rungs:

```
clean 964
SELL   2,000 ppm   965 ->  951
SELL  10,000 ppm   965 ->  893
SELL  40,000 ppm   965 ->  667
SELL 120,000 ppm   965 ->    8     <- two orders of magnitude
BUY   50 USDC      965 -> 1091
BUY  200 USDC      965 -> 1426
BUY  400 USDC      965 -> 1792
```

`_weights` computes `liqQuote = liq * quoteShareBps(sqrtP, …) / BPS` and
`wQuote = creatorBps + divQuoteBps + liqQuote`, so **the allocation weights move with spot too**, and
`_allocate` pays `creatorBps / wQuote`. "The only variable across the rungs is the spot" is literally
true, and the causal sentence built on it — "it does move *how much* each bucket gets, because the
netting converts the whole token leg at whatever the price is" — names one of two mechanisms that
move together and partly offset.

This matters for §4's option table, which is the client decision: **TWAP-referenced sizing, a
minimum-output bound and a lower per-crank cap all address the conversion price, and none of them
touches the weight channel.** The table is complete with respect to one mechanism and silent on the
other, which the same measurement contains.

### A latent instrument hazard, not recorded in §8b

`_f3Row` wraps the displacing swap in `try … {} catch {}` with no execution and no price-move control
— *"a row that measured nothing is not visually distinct from one that did"*, which is the audit's own
F-5 wording and the exact defect the rework fixed in `test_M5` after being burned by it. I added both
controls: **all seven rungs report `executed: YES` and `moved: yes`**, so the hazard is latent rather
than active on this fixture. It belongs in §8b's table.

### One scope note

The pot is 2,000 ppm of token depth, well under the 5,000 ppm cap, so **every M8 rung measures an
uncapped crank**. That is the right regime for isolating a price effect, but it is not the regime
`test_B3` says F-2 needs (≳2% of depth). The two tables describe different operating points and
should not be read together without saying so.

---

## 5. F-2 — BOTH COLUMNS REPRODUCED INDEPENDENTLY; ONE RATIO IS NOT A MEASUREMENT

On this branch, `test_M3` and `test_M5` reproduce exactly, and M1's accrual is 197 ppm/block.

The `3ab6929` column is **not reproducible from this branch** and §9's REPRODUCE block does not say
how to obtain it, so I ported the measurement file into a `d9ebb4f` worktree and ran it there:

| k | rework `3ab6929` col | my pre-fix run | rework "here" col | my rework run |
|---|---|---|---|---|
| 0 | −198 | **−198** | −198 | **−198** |
| 2 | **−3** ← break-even | **−3** | −101 | **−101** |
| 4 | +194 | **+194** | −101 | **−101** |
| 12 | **+1,028** | **+1,028** | **−3** ← break-even | **−3** |
| 24 | +2,037 | **+2,037** | +95 | **+95** |

The pre-fix column also matches the audit's own independent `test_B2`. **Three instruments agree.**
The arb table matches on both sides too (pre-fix `+1,028 / +899 / +396 / −1,283 / −5,640`; rework
`−3 / −120 / −576 / −2,099 / −6,049`), with M5's "did the price move" control at 12/12.

**"~43 bps" is confirmed from two directions.** M7 on the pre-fix source gives 30 → +274, 40 → +35,
50 → −198, so the crossover is ≈ **41.5 bps**; interpolating the pre-fix M5 table gives **42.7 bps**.

🔴 **The "~9× reduction" is an artifact of ladder granularity.** At k=12 the reworked contract sits at
**−3 ppm with ZERO arbitrage** — the campaign is already unprofitable before the market supplies
anything. The arbitrage required is therefore **0**, not "under 5"; 5 is merely the smallest non-zero
rung, at which P&L is already −120. Dividing a measured 43 by a rung label produces the 9×. The
defensible statement is *stronger* than the number it is reported as: **pre-fix needs ~43 bps/block of
arbitrage to kill the k=12 campaign; post-fix it needs none.**

### 5b. DOES THE PER-WINDOW CAP INFLATE UNDER A FRONT-RUN? — 1.009×, THEN 0×

The concern is real in form: `depth0 = L·Q96/sqrtP`, so a dump — the harmful direction — raises the
denominator the cap is a proportion of. Measured on the M3 fixture. Baseline depth0
`893,078,702,088,980,410,644,294,571`, cap `4,465,393,510,444,902,053,221,472`:

| front-run | sqrtP | in-range liq | absolute cap | inflation | `Netted` amountIn |
|---|---|---|---|---|---|
| 0 | 139,727,159,731,362,199,211 | 1,575,037,795,897,358,225 | 4,465,393,510,444,902,053,221,472 | 1.000× | 4,999 ppm |
| 10,000 ppm (M3's own) | 138,357,421,260,879,492,238 | unchanged | 4,509,600,906,198,306,583,543,324 | **1.009×** | **5,049 ppm** |
| 160,000 ppm (16×) | 4,295,128,740 | **0** | **0** | — | **0** |
| 640,000 ppm (64×) | 4,295,128,740 | 0 | 0 | — | 0 |
| 2,560,000 ppm (256×) | 4,295,128,740 | 0 | 0 | — | 0 |

**The ladder was not measured on an un-front-run attacker — the 1.009× is already inside it.** M3
normalises against pre-front-run depth and reports 5,049 ppm per crank; 5,000 ppm of *post*-front-run
depth is 5,049 ppm of *pre*-front-run depth, which is that number exactly. Beyond 16× the cap does
not inflate further, it annihilates: in-range liquidity goes to zero and the cap resolves to zero.

So **the break-even ladder is not optimistic on this axis, and the multiple is 1.009×.** The same
measurement is what produced §2b — the state in which the cap resolves to zero is the state in which
the crank distributes the whole pot un-netted.

---

## 6. THE INSTRUMENTS — 15 NEW FORK TESTS

### The 7 acceptance tests: all seven proven, by a stronger method than the report offers

Running the rework's own `ReworkV4Splitter2.t.sol` against a `d9ebb4f` worktree — every one goes red,
each on a distinct and meaningful assertion:

```
[FAIL: the treasury was paid by a failed crank: 502426000000000000 != 0]                    test_R1
[FAIL: the treasury took more than 10% of what it sold: …931180 > …006621]                  test_R2
[FAIL: cumulative volume exceeded one cap per window: 120931 > 20000]                       test_R3
[FAIL: the k=4 campaign is profitable: 194 >= 0]                                            test_R4
[FAIL: an UNCAPPED netting swap ran with no in-range liquidity to bound it]                 test_R5
[FAIL: INSOLVENT on the quote leg after a lying locker: 0 < 1258344]                        test_R6
[FAIL: the unsynced delivery was not disclosed]                                             test_R7
```

R4's `194` is M3's pre-fix k=4 figure exactly, and R3's `120931 > 20000` is a 6× discrimination.

Mutation coverage: **6 of the 7 have a dedicated mutant** (MR1/MR2→R1, MR3/MR4→R2, MR6→R3, MR7→R5,
MR8→R6, MR9→R7, and MR10→V4). **`test_R4` has none** — it appears in `mutants.json` only as a
`mustPass` for MR1. It is nonetheless proven load-bearing by the run above.

`test_R5` carries `if (liq != 0) return;` — a silent pass if the state is not reached, with nothing
distinguishing "asserted" from "skipped". Mitigated today by MR7, which requires R5 to fail and
therefore proves the assertions are running; if the fixture stopped reaching the state, MR7 would go
weak and the harness would say so. An `assertEq(liq, 0)` would say it directly.

### 🔴 The 8 measurement tests: six cannot fail, and one of the two that can is the one that sized the shipped constant

| test | assertions |
|---|---|
| `test_M1` accrual rate | 1 — `assertGt(accrued, 0)`, a liveness control |
| `test_M2` price impact | **0** |
| `test_M3` crossover ladder | **0** |
| `test_M4` crank spacing | **0** |
| `test_M5` campaign vs a market | **0** |
| `test_M6` window vs a market | **0** |
| `test_M7` arb rate that kills it | **0** |
| `test_M8` F-3 curve | 1 — `assertGt(clean, 0)`, a liveness control |

**This is F-5's defect surviving inside the rework's own new work, on the number that chose the
constant.** §5 answers F-5 with "`test_R3` is the asserting instrument for the bound that replaced
it" — true for the *bound*. But `SWAP_WINDOW_BLOCKS = 8` was chosen from `test_M1`'s **197 ppm/block**
and the **3.17×** honest margin computed from it, and nothing goes red if that number moves. F-5's own
words were *"Nothing goes red if the break-even moves — under a different pool shape, fee tier, or v4
version."* That remains true of the window's width. §8 concedes the accrual is "one measurement on one
fixture" that "deserves a second pool before deploy"; it does not say the instrument carries no
assertion on it.

The report's own arb-instrument defect (§8b #4) **is** confirmed fixed: M5's control prints 12/12 on
every non-zero rung, and 0/0 on the zero rung.

---

## 7. THE FROZEN SET — CONFIRMED, VERIFIED INDEPENDENTLY

I did not run the branch's script for this. Source SHA-256, which is **stronger evidence than the
bytecode comparison offered** — bytecode identity can survive a comment change; source identity proves
nothing changed at all.

- **Ten frozen contracts vs `origin/arc-chain`: 10/10 identical.**
- `ArgusV4TaxHook` — `246bc14bcebcd574` at `df5ddbb`, `7dbed1b`, `3ab6929`, `d9ebb4f` **and** `HEAD`.
  Identical at all five.
- `ArgusV4HookedPortal` — `8b028785cdb513c3` at `3ab6929`, `d9ebb4f`, `HEAD`. **Untouched**, so no
  hand reconciliation with `feat/v4-hooked-line` is owed. Confirmed.
- `ArgusV4HookedLocker` — `6bd10bceee368c80` at all three.
- `git diff --name-only d9ebb4f..HEAD -- src/` returns exactly one path:
  `contracts-ark/src/ArgusV4HookedSplitter.sol`.
- `foundry.toml`, `remappings.txt` and `lib` are unchanged across `d9ebb4f..HEAD`, so the compiler
  inputs are the same on both sides of every comparison above.

---

## 8. BASELINES REPRODUCED

| | claimed | measured here |
|---|---|---|
| unit | 576 | **576 passed, 0 failed** |
| fork | 496 | **496 passed, 0 failed**, across two runs — see below |
| frozen seam | 10/10 + hook | **confirmed at source, independently** |
| contracts changed since `d9ebb4f` | splitter only | **confirmed — one file** |

### The endpoint, independently confirmed

`forge test --match-path 'test/fork/*' --list` gives **496 tests across 105 suites**, confirming the
denominator.

The first `-j 4` run returned `426 passed, 23 failed` — and **all 23 failures were
`vm.createSelectFork` 429s, with zero non-429 failures** (57 rate-limit hits in the run). Re-running
exactly those 23 suites at `--threads 2` gave **97 passed, 0 failed, 0 429s**, which covers the 70
tests the first run never reached (23 counted as failures, 47 never run) plus 27 that had already
passed. **Every one of the 496 has passed.**

§8b's warning is correct and independently confirmed, and it is the reason §1b matters — a fork red
is an endpoint verdict until its reason is read. Note the asymmetry that makes this safe: the 429s
can only ever manufacture a false RED, never a false green.

---

## 9. WHAT I DID NOT MEASURE

- **The mutation harness.** I read `mutants.json` and used it as evidence of coverage; I did not run
  the 41 cases. The stronger check for the seven acceptance tests — red on the pre-fix source — I ran
  myself, and it does not depend on the harness.
- **`make verify` / the census.** Not run.
- **The node-level native blocklist** (§3). Not reachable by state override.
- **Whether the §2b no-depth state is *profitable* to hold**, as opposed to reachable and sticky. I
  measured the cost of reaching it (16× the ladder's front-run) and the resulting allocation; I did
  not price the attacker's round trip against what they gain, and the misallocation moves value
  between buckets rather than to the attacker, so it is griefing unless the attacker is the treasury.
- **A second pool, fee tier or pin.** Everything here is Arc 5042 at 19,370,000, the 1% tier — the
  same single-fixture limitation the report discloses in §8, and it bounds my §5b result as much as
  its own.
- **`_deliverPrincipal` moving parked principal on a netting failure not caused by a jam.** Reasoned
  from the control flow, not driven; under the jam the add fails too, which is measured.
