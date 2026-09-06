# ARC_KEEPER_REPORT.md — the fee-distribution keeper, measured and built

**Branch:** `feat/arc-distribution-keeper`, cut from `close/v4-launch-token` at `9629386`
**Chain:** Arc mainnet, 5042. Head at measurement time ~19,481,000–19,486,000, 2026-09-06
**Deliverables:** `tools/keeper/`, `contracts-ark/KEEPER.md`, `test/fork/KeeperEconomics.t.sol`
**Contract changes:** none. `ArgusV4RewardTracker` and both lockers are untouched.

---

## 0. WHAT CHANGED UNDER MY FEET BEFORE I WROTE A LINE

Four things in the brief were true when it was written and were not true when I
measured them. All four are load-bearing, so they come first.

**0.1 — The v3 line is not under-cranked. Two other keepers are already running
on it.** The brief describes 88.62 USDC and 46,255 ARGUS sitting behind the ARGUS
locker at block 19,394,800, nine collects ever, two by an outside address. The
full `FeesCollected` history of both live lockers, read at head 19,481,023 across
the whole span since the pads were deployed:

| locker | collects | callers | last |
|---|---:|---|---|
| ARGUS `0x52aecd78…` | **10** | 6 by the creator, **3 by `0x54baabad…`**, 1 by the treasury | block 19,473,469 |
| ARCASH `0x0cdd2ef3…` | **74** | **all 74 by `0x337ae649…`** | block 19,480,480 |

`0x54baabad…` has nonce **3**; all three of its transactions are ARGUS cranks, so
the brief's "an outside address whose only two Arc transactions are those cranks"
is right about the shape and one short on the count. It cranked again at block
19,473,469 and took **156.77 USDC + 335,809 ARGUS** — which is why the 88.62 /
46,255 figures no longer exist. Simulating `collect()` gives the exact
uncollected amount at any head, and it moves fast: **$0.004409 at head
19,481,023, $10.44 at head 19,485,769** — about 40 minutes later, consistent with
the 9.14 USDC/hour accrual rate in §5.1. Any single figure for "what is sitting
behind the locker" has a shelf life measured in minutes, which is itself the
argument for a keeper that simulates rather than one that reads a number
somebody wrote down.

`0x337ae649…` is a running bot, not a person: 74 cranks on a fixed ~4,140-block
(~35 minute) interval, nonce 74, holding 1.45 USDC. It is cranking a launch on a
pad **that is missing from this repository's deployment record and checkup
tooling** (0.2 below).

> 🔴 **CORRECTED 2026-09-06. That clause originally read "a pad this repository
> does not know exists", and it is FALSE.** The pad is named in nine files,
> including two that matter: `tools/launch.mjs:101` declares it as `const PORTAL`
> with a dated comment — so it is named inside `tools/`, which §0.2 also denied —
> and `ark-web/lib/arc.ts:159` lists it **first**, as the current launch portal,
> with its deploy block and the six audit fixes it carries.
>
> **The narrow claim underneath was true and is re-verified**, each with a
> positive control: the pad is absent from `tools/checkup.mjs`,
> `tools/measure/tokens.mjs`, `tools/measure/creation.mjs` and `DEPLOYED.md`,
> and `0x0F1C7Cb2…` is present in all four.
>
> **This is a headline that outran its own body, and it is the third instance of
> that shape in this engagement.** The body enumerated four specific absences;
> the headline generalised them into "this repository does not know". A
> generalisation is a different claim from the measurement that motivated it, and
> the headline is the part that travels.

**0.2 — The stale pad register is worse than the brief says: the missing pad has
a live launch.** `0xBed9880A0ba12722ba4b8791c0B6F8c74338246C`, deployed
2026-09-04 at block 19,056,397, appears in none of `tools/checkup.mjs`,
`tools/measure/tokens.mjs`, `tools/measure/creation.mjs` or `DEPLOYED.md`. **It
does appear in nine other files** — re-enumerated 2026-09-06 with a positive
control on `0x0F1C7Cb2…`: `ARGUS_INTEGRATION.md`, `argus-abi.json`,
`tools/LAUNCH.md`, **`tools/launch.mjs`** (as `const PORTAL`),
**`ark-web/lib/arc.ts`** (listed first, as the current launch portal),
`tools/measure/aggregate.json`, and the keeper's own three. The original
sentence said "only in" the first three and was wrong about `tools/` in
particular — see the correction in 0.1. It has
`tokenCount() == 1`: **ARCASH** `0x0bffa97f…`, bonded, with its own fee locker at
`0x0cdd2ef3…` holding position 7193, which has earned **1,375.45 USDC** in quote
fees. A keeper built from the files in `tools/` would have been blind to the
busier of the two live launches on this chain.

**0.3 — `DEPLOYED.md`'s "the treasury has never been used" is stale.**
`0x934DEA9Ab179De155db10519aA89a8C418C50705` holds **307.56 USDC** and has nonce
1 — it has both received fees and sent a transaction (it cranked ARGUS at block
19,042,902). Same failure class as 0.2: a number recorded once and captioned
"read back off chain" reads as a live fact forever.

**0.4 — There is no `tools/keeper/`-shaped hole, but there is a real gap.**
`tools/sweep.mjs` already exists, opens with "The Ark keeper. The layer that
cranks", is 107 KB, and is good: it discovers launches from the Portal's own
storage, simulates before deciding, prints its reasoning, and defaults to dry
run. **It covers the v3 line only** — no v4 locker, no reward tracker, no
`distribute`, no `syncDeposit` — and its discovery takes the pad from config, so
it inherits 0.2. The keeper built here is a new tool rather than an edit to that
one because its job is different (bookkeeping cranks across both lines, no
swaps), and because editing an existing tool's export surface would require
re-testing every caller of it. **Where the two overlap, `sweep.mjs`'s design
decisions were followed rather than re-invented**, and its keccak implementation
is reused with attribution.

---

## 1. THE ANSWER NOBODY ASKED FOR, WHICH CHANGES THE SCOPE

🔴 **On Arc today there is no holder-reward stream to distribute, on either
line, and on the v4 line there is no contract that could create one.**

**Measured.** Both live launches report `tracker == address(0)`:

```
pad 0x0F1C7Cb2…  ARGUS   0xece5ca8b…  tracker 0x0  (dividendBps = 0 at launch)
pad 0xBed9880A…  ARCASH  0x0bffa97f…  tracker 0x0  (dividendBps = 0 at launch)
```

So `distributeDividend` has **zero real instances** on this chain. Every test in
this run that exercises a payout batch is exercising a mechanism, not an
opportunity. That is §2 COUNT-THE-INSTANCES sub-rule 1 applied to my own work,
and it is why `tools/keeper/keeper.mjs` prints `tracker none - this launch pays
no holder rewards` as its own line rather than folding it into "nothing to do".

**And on v4 it is structural, not incidental.** Read every contract under
`src/`:

- `ArgusV4FeeLocker.collect()` splits the quote side between `treasury` and
  `creator` and **burns** the token side. It does not know the tracker exists.
- `ArgusV4LaunchToken` has **no transfer tax**, deliberately — a tax cannot
  survive v4 settlement, because a trader taking proceeds as an ERC-6909 claim
  never triggers an ERC-20 transfer at all.
- **No contract in the repository calls `ArgusV4RewardTracker.deposit`.** Grep
  across `src/`: the only file that mentions it is the tracker itself.

So a v4 tracker accrues **only what somebody deliberately sends it**. The v3 line
has a funding path (transfer tax → `ArgusTaxProcessor.dispatch()` →
`dividendTracker.deposit()`); the v4 line has none. That is not a defect — the
token's own natspec says "the reward stream is funded from outside this contract"
— but it means **the "pay holders" half of a v4 keeper has no work by
construction until an external funder appears**, and a keeper reporting zero
forever is the system working as built. The tool says so in those words rather
than implying a fault.

---

## 2. THE THREE ESTIMATES, REFUTED OR CONFIRMED

The brief supplied three figures explicitly as hypotheses. All were derived from
`DEPLOYED.md`'s anchor of 0.4132 USDC at 40 gwei.

| estimate | measured | error | verdict |
|---|---|---:|---|
| ~1M gas ≈ 0.04 USDC | 1,000,000 × 40 gwei = 0.04 USDC exactly | 0% | **CONFIRMED, but it is an identity, not a prediction.** It restates "40 gwei" in other units. What it does not tell you is whether 40 gwei is right — measured, Arc's `baseFeePerGas` is pinned at **20 gwei** at min, p50, p90 *and* max over 200 blocks (utilisation p50 0.000%), `eth_gasPrice` returns 25 gwei, and real cranks paid 25, 40 and 48. So the anchor is conservative by up to 2×. |
| a collect ~300k gas ≈ 1.2¢ | **v3 steady state 211,613 gas = 0.846¢** at 40 gwei | **41.8% HIGH** | **REFUTED for the ordinary case.** |
| " | v3 *first ever* collect 322,403 gas | 6.9% low | **CONFIRMED for the cold case.** The estimate is a good number for a position's first harvest and a poor one for its ninth. |
| " | **v4 warm harvest on a real launch token 101,649 gas = 0.407¢** | **195% HIGH (2.95×)** | **REFUTED. v4 collects are ~2.1× cheaper than v3 collects.** |
| ~70k gas ≈ 0.28¢ per holder | v4 QUOTE, holder already holds USDC: **62,142 = 0.249¢** | 12.6% high | **CONFIRMED within 13%.** |
| " | v4 QUOTE, holder holds no USDC: **87,630** | 20.1% low | bound |
| " | v4 IN_KIND: **60,058** | 16.6% high | |
| " | v3: **83,030** | 15.7% low | |

**The per-holder estimate is the best of the three: 70k sits inside the measured
range and within ±21% of every case.** The finding is not that it is wrong, it is
that the four cases span 60,058 to 87,630 — a 46% spread — and which one applies
is decided by things a single number cannot carry: the line, the reward mode, and
whether the recipient already has a USDC balance.

**The cheapest per-holder payout is IN_KIND, and that is counter-intuitive
enough to state plainly.** Paying a holder in the launched token (60,058 gas)
costs *less* than paying them in the quote asset (62,142), even though the
in-kind transfer additionally runs two gas-capped `setShare` calls inside the
payout. The reason is Arc-specific: the quote asset is an ERC-20 *view* onto the
native balance implemented behind node precompiles, and moving it costs
**27,742–53,230 gas** where a plain ERC-20 storage write costs a fraction of it.

---

## 3. Q1 — WHAT BATCH SIZE ACTUALLY FITS

**Answer: the contract constant binds, in every mode, on both lines. `MAX_BATCH`
is 200 and 200 fits, with 1.71× headroom in the most expensive case.**

Arc's block gas limit is **30,000,000** — measured live, identical across 20
blocks sampled every 100, and asserted against the fork's own header by
`test_B0_theBlockGasLimitIsWhatThisFileThinksItIs` so a chain that changes it
turns the suite red rather than leaving a stale constant behind.

| line / mode | per holder | `distribute(200)` | % of a block | largest batch the CHAIN would take |
|---|---:|---:|---:|---:|
| v4 QUOTE, holder holds no USDC (the bound) | 87,630 | 17,555,560 | 58.5% | **342** |
| v4 QUOTE, holder holds USDC (realistic) | 62,142 | 12,457,960 | 41.5% | 482 |
| v4 IN_KIND | 60,058 | 12,041,160 | 40.1% | 499 |
| v3 | 83,030 | **16,606,195** (measured directly, not 200x) | 55.4% | 361 |

**Nothing is left over from the constant.** `batchPlan` in
`tools/keeper/lib/economics.mjs` computes all three limits — contract constant,
chain block limit, and a courtesy budget — and *names which one bound*, so "the
contract says 200 and 200 fits" and "the chain would only take 140" can never
print the same way. `test_B3_theFullBatchFitsInABlock` asserts the fit directly
on the fork.

**And the per-holder cost is genuinely bounded IN `QUOTE`, which is why 200 is
safe there rather than merely observed-safe.** The v4 tracker's departure P-5
deleted the payout gas stipend on the grounds that an ERC-20 `transfer` runs no
recipient hook — there is no `receive()`, no fallback, nothing attacker-controlled
on the payout path — so no hostile holder can make a batch cost more than the
arithmetic above. `ArgusV4LaunchToken:324` settles the "attacker-controlled"
half: `payoutAsset = m == IN_KIND ? address(this) : quoteAsset`, and `quoteAsset`
is a constructor immutable, so **the hostile payout asset the brief hypothesised
is not expressible through the launch path at all.** That is also not true of the
v3 line, whose payout is a native `call{value:}`: its own
`ArgusBatchGasCeilingTest` measures a worst case of 90,573 gas/holder against
stipend-burning contract recipients, a cliff at 330 holders, and a **1.65×**
margin at 200.

> 🔴 **CORRECTED 2026-09-06 — THE SENTENCE ABOVE ORIGINALLY SAID "genuinely
> bounded" WITHOUT THE `QUOTE` QUALIFIER, AND IT IS FALSE FOR `IN_KIND`.** There
> the payout asset **is the launch token**, so every payout is a transfer of it
> and `ArgusV4LaunchToken._update` runs `_trySetShare` **twice**, each forwarding
> up to `SHARE_SYNC_GAS` = 120,000 (`src/ArgusV4LaunchToken.sol:110`). **The
> payout runs code.** The tracker's own P-5 natspec is honest about this — it is
> the reason the stipend was deleted — and this section was the place that
> overstated it.
>
> **Measured, not estimated** (`test/fork/KeeperInKindBound.t.sol`, 4 tests):
>
> ```
> P_observed  60,055   distribute(200) IN_KIND, per holder
> S_observed   9,519   the two real share syncs, by differencing the same
>                      payout-shaped transfer against a RewardMode.NONE token
> S_max      240,073   the SAME measurement against a tracker whose setShare
>                      burns every drop it is given.  2 × SHARE_SYNC_GAS is
>                      240,000, so the cap binds with 73 gas of CALL overhead
> P_max      290,609 = P_observed − S_observed + S_max
> ```
>
> At 200 that is **58,151,360 gas against a 30,000,000 block — it does not fit,
> by 1.94×.** The chain would take **103**; the 60% courtesy budget allows **61**.
>
> **200 remains safe in practice**, because `setShare`'s work is fixed and no
> holder can inflate it. It is **observed-safe, not bound-safe** — precisely the
> distinction this report insists on everywhere else. `perHolderSizingGasV4`
> now separates the number a batch is SIZED on from the number it is PRICED with,
> and `M24` in `prove-guards.mjs` restores the old behaviour and goes red.

**What the keeper actually sends.** In `QUOTE` and on v3, 200, with a default
courtesy budget of 60% of a block that does not bind at any measured per-holder
cost. **In `IN_KIND`, 61** — the courtesy budget binding against the structural
bound above, and the report prints `sized on the STRUCTURAL BOUND` when it does. There is no case for
smaller batches: the fixed overhead is 29,560 gas (measured by linear fit over
N = 1…200), so batching amortises it from 29,560/holder at N=1 to 148/holder at
N=200, and the cost of *losing* a full-batch race to another keeper is 200 ×
3,375 = 675,000 gas, **$0.027 at 40 gwei**. Neither number is large enough to
argue about.

---

## 4. Q2 — THE PER-HOLDER BREAK-EVEN, AND WHAT `minimumShareBalance` SHOULD BE

### 4.1 What a payout costs

| | 25 gwei | 40 gwei | 48 gwei |
|---|---:|---:|---:|
| v4 QUOTE, holder holds USDC | $0.001553 | **$0.002485** | $0.002982 |
| v4 QUOTE, holder holds none | $0.002190 | $0.003505 | $0.004206 |
| v4 IN_KIND | $0.001501 | $0.002402 | $0.002882 |
| v3 | $0.002075 | $0.003321 | $0.003985 |

The 40 gwei column is used below because it is the brief's own anchor and the
conservative one.

### 4.2 The arithmetic, so it can be checked rather than trusted

A holder with share `s` out of total shares `S` receives `R · s / S` from a pot of
`R`. Paying them costs `C`. For the payout to clear its own cost by a factor `k`:

```
R · s / S  ≥  k · C        ⟹        s / S  ≥  k · C / R
```

`minimumShareBalance` sets the smallest `s` that is counted at all, so the floor a
creator wants is `f = k·C/R` **of the supply** — using supply rather than `S`
deliberately, because `S ≤ supply` always and the substitution errs safe.

### 4.3 🔴 THE FLOOR CAN BE UNREACHABLE, AND THAT IS THE FINDING

`ArgusV4RewardTracker.MAX_MINIMUM_SHARE_BPS` is **10 bps = 0.1% of supply**, and
`_effectiveMinShare()` clamps the creator's value to it at use time. So
`f ≤ 0.001`, always. Substituting into the inequality:

> **A `minimumShareBalance` that clears the payout cost by `k` exists only when
> the pot per crank is at least `1000 · k · C`.**

At $0.002485 per payout and a 10× margin, that is **$24.86 per crank**. Below
it, *no* choice of `minimumShareBalance` makes the smallest qualifying holder
worth paying — the cap forbids the floor that would.

For a 1e27 supply at 40 gwei:

| pot per crank | floor needed at 10× | as bps of supply | reachable under the 10 bps cap? |
|---:|---:|---:|---|
| $1 | 2.49e7 tokens | 248 | **no** — the cap forbids it |
| $3 | 8.29e6 | 82 | **no** |
| $5 | 4.97e6 | 49 | **no** |
| $10 | 2.49e6 | 24 | **no** |
| **$24.86** | 1.00e6 | **10** | **exactly at the cap** |
| $25 | 9.94e5 | 9 | yes |
| $50 | 4.97e5 | 4 | yes |
| $100 | 2.49e5 | 2 | yes |
| $500 | 4.97e4 | 0 | yes |

At bare break-even (`k = 1`) the threshold is **$2.49 per crank**; at 25 gwei and
10× it is **$15.54**.

### 4.4 The guidance to give a creator

> **Set `minimumShareBalance` to `10 · C · supply / R`, where `R` is the pot you
> expect to distribute per crank and `C` is $0.0025.** For a 1e27 supply
> distributing $100 a crank that is **2.49 × 10²³ base units — 248,568 tokens,
> 0.0249% of supply.**

> 🔴 **CORRECTED 2026-09-06. This sentence previously read "249 million tokens",
> and it was wrong by 1,000×.** The formula was right; the gloss was not. A
> 1e27-base-unit supply at 18 decimals is **one billion whole tokens**, so
> 0.0249% of it is a quarter of a *million*, not a quarter of a *billion*. It
> also contradicted this report's own table three paragraphs above, which gives
> `2.49e5` for the $100 row.
>
> **Why it mattered more than a typo.** This is the sentence explicitly labelled
> "the guidance to give a creator", and `minimumShareBalance` is denominated in
> **base units** (`ArgusV4LaunchConfig.sol:20`). A creator converting "249
> million tokens" to base units would set `2.49e26` — **24.9% of supply** — and
> `MAX_MINIMUM_SHARE_BPS` would silently clamp them back to 10 bps. The error
> corrects itself invisibly, which is exactly why it could survive.
>
> **THE UNIT DISCIPLINE THAT PREVENTS IT, STATED ONCE:** the formula's output is
> BASE UNITS. Divide by `10^decimals` to speak to a human. `minimumShareGuidance`
> now returns `floorWholeTokens` and `shareFractionPpm` beside `floorTokens` for
> that reason, and `keeper.test.mjs` pins all three against this worked example.
>
> **If you expect less than about $25 per crank, do not turn rewards on.** The
> cap means you cannot set a floor high enough for the smallest qualifying holder
> to be worth paying, so the keeper will decline the tail on every run and those
> holders will accumulate dust they must claim themselves. That is not a failure
> of the keeper or of the contract — it is the honest consequence of a reward pot
> spread across an unbounded holder count, and it is better known before launch
> than discovered afterwards.

### 4.5 THE SAME GUIDANCE WORKED END TO END, AT A REAL SUPPLY AND A REAL REVENUE RATE

Added in remediation, because the arithmetic above is only trustworthy if it
survives being carried all the way to a number a creator would type. **Every
input is measured on Arc, not assumed.**

| input | value | how it was obtained |
|---|---|---|
| supply | **1e27 base units** = 1,000,000,000 whole tokens at 18 dp | `totalSupply()` on ARGUS *and* ARCASH — both are exactly this |
| LP fee accrual | **26.66 USDC/hour** | ARCASH's full `FeesCollected` history: 78 collects, 1,394.76 USDC over a 52.3 h span, head 19,498,866 |
| locker `treasuryBps` | **1000 = 10%**, so the creator keeps 90% | `treasuryBps()` on the live ARCASH locker |
| `C` | **$0.00248568** | 62,142 gas × 40 gwei; 40 gwei is the live `eth_gasPrice` reading |
| `k` | 10 | the margin this report uses throughout |

Carried through:

```
creator's share of fees   = 26.66 × 0.90            = 23.994 USDC/hour
R, cranked once a day     = 23.994 × 24             = $575.856 per crank
floor = 10·C·supply/R     = 10 × 0.00248568 × 1e27 / 575.856
                          = 43,164,957,906,143,202,467,284 base units
                          = 43,165 whole tokens
                          = 0.004316% of supply = 43 ppm = 0.43 bps
cap is 10 bps             ⟹ REACHABLE, with 23× headroom
```

**The check that closes it:** the smallest qualifying holder — one holding exactly
that floor — receives `R × floor / supply` = **$0.024856** per crank, against
**$0.002485** to pay them. That is **10.0×**, which is the `k` we asked for. The
formula returns what it claims to return.

⚠️ **Note the unit that nearly repeated the §4.4 error.** `shareFractionBps`
truncates to an integer, so this floor reported as **`0` bps** — which to a
creator reads as "there is no floor", the opposite of the truth. Every *reachable*
floor is below the 10 bps cap by definition, so sub-bps is the normal case here,
not an edge one. Found in remediation while re-deriving §4.4; not in the audit.
`shareFractionPpm` and `floorWholeTokens` were added and both are pinned by tests.

For scale: re-measured this run, the two live launches accrue **8.06 USDC/hour**
(ARGUS) and **26.66 USDC/hour** (ARCASH) in LP fees — down from the 9.14 and 29.91
recorded at the build's head, because both are lifetime averages over a lengthening
span. If a comparable v4 launch routed even a tenth of that into a tracker and
cranked daily, `R` would be $19–64 and the cap would be adequate at 10× — but only
just, at the low end.

`minimumShareGuidance()` implements exactly this, returns `reachable: false` with
the pot that *would* be needed rather than a floor the tracker would silently
clip, and rounds the floor **up**, because rounding down admits a holder who does
not clear the bar.

---

## 5. Q3 — WHEN TO CRANK

**Not a cron interval. A value test with a staleness escape, both derived from
quantities read off the chain, plus one number that is honestly a product
decision.**

### 5.1 What was measured

🔴 **RE-MEASURED 2026-09-06 AT HEAD 19,498,866. Three of these five rows were
wrong or stale; the corrected values are given first and the originals beside
them.**

| quantity | ARGUS | ARCASH |
|---|---:|---:|
| quote fees accrued | **8.06 USDC/hour** *(was 9.14)* | **26.66 USDC/hour** *(was 29.91)* |
| observed crank interval (p50) | 68,882 blocks (9.7 h) | **4,148 blocks (35.0 min)** |
| total collects | **10** | **78** *(was 74)* |
| cranks that harvested **zero QUOTE** | 0 / 10 | 🔴 **5 / 78** *(was "2 / 74")* |
| — of which harvested nothing on **either** leg | 0 | **2 / 78** |
| gas spent | 0.0865 USDC | **0.5832 USDC** *(was ~$0.63)* |
| gas as a share of fees harvested | **0.0117%** | 🔴 **0.0418%** *(was 0.046%)* |
| distinct gas prices actually paid | 24, 30, 48 gwei | 20, 21.5, 25, 40 gwei |

**The accrual rates fell because they are lifetime averages over a lengthening
span, not because trading changed direction.** The crank count rose because that
keeper is still running — 74 at this build's head, 76 at the audit's, 78 here.
🔴 **Any figure of the form "N cranks" in this report is a reading at a head, not
a property, and should be quoted with its head.**

🔴 **"Real cranks in the wild paid 25, 40 and 48 gwei" was wrong: SEVEN distinct
gas prices appear across the two lockers** — 20, 21.5, 24, 25, 30, 40 and 48.
Both errors were conservative and both were measurable.

🔴 **AND THE ZERO-HARVEST ROW WAS COUNTING THE WRONG THING.** It reported cranks
that harvested nothing on *either* leg (2). The keeper's `value === 0` refusal is
**quote-only** — it has no price for the token leg and says so — so the number
that characterises its own refusal branch is **5**. The three in the gap are the
most interesting rows on the chain for this tool: they harvested zero quote while
burning **36,031**, **12,416** and **33,935** real tokens. **That is exactly the
M10 case — "no QUOTE accrued is not nothing accrued" — occurring in the wild, and
the row that was supposed to demonstrate the guard was quoting the figure that
does not.**

`0x337ae649…` spent **$0.5832 of gas to harvest $1,394.76 of fees**. On this pad,
gas is not a meaningful cost and the "don't pay fixed costs to move dust" concern
is nearly vacuous *for a launch that is trading*.

The case the value floor actually protects is the other one: **a launch that has
stopped trading**, where a clock-driven keeper burns gas forever on nothing. The
two both-legs-zero cranks among ARCASH's 78 are that failure in miniature — and
both cost exactly **115,622 gas**, which is the genuinely-empty v3 collect
receipt (see the §7.5 correction).

### 5.2 The rule

```
value  = the QUOTE the harvest would return, obtained by SIMULATING collect()
         and reading its return — exact, not estimated, and not a balance read
cost   = eth_estimateGas(collect()) × the live gas price

NEVER   if value < cost                       ← no override flag exists
CRANK   if value ≥ 100 × cost                 ← gas ≤ 1% of the harvest
CRANK   if idle ≥ maxIdle AND value ≥ 2×cost  ← liveness
HOLD    otherwise, printing the ratio and both thresholds
```

**Why simulate rather than read a balance.** The locker's own natspec gives the
reason and it is not stylistic: the locker's USDC holding *also* contains every
parked `claimableNative18`, so "what it holds" and "what this harvest would
yield" are different numbers and only the second may be distributed.

**Why quote-only.** The token leg is real value — `collect()` burns it, which
accrues to every holder — but pricing it needs an oracle this tool does not have.
So the token amount is **printed beside the refusal** and the refusal says *"no
QUOTE accrued (the trigger is quote-only: this tool has no price for the token
leg)"* rather than "nothing accrued". Two different facts must not print the same
way — the same field-meaning conflation this engagement wrote up once already.

**🔴 `maxIdle` is the one number in the tool that is not a measurement**, and it
is an argument rather than a constant for exactly that reason. The default is 6
hours. The cost of choosing it is priceable from the table above: at 40 gwei and
two lockers, hourly costs **$0.41/day**, six-hourly **$0.07/day**, and the
observed 35-minute cadence **$0.70/day** — against $9–30/hour of fees. **The
cadence is a product promise about latency, and its financial cost is a rounding
error either way.** Say what the promise is and set the number to it; do not
derive it from gas, because gas cannot decide it.

---

## 6. ONE KEEPER OR TWO? — ONE KEEPER, TWO ADAPTERS

**Asked as instructed rather than assumed, and the answer is one — but the reason
is narrower than "they look similar".**

Nine things differ between the lines. Every one is a *value*, not a *program*:

| # | difference | v3 | v4 |
|---|---|---|---|
| 1 | `launches(address)` — **same selector `0x1f2d8550`** | 10 words, locker at word **8** | 5 words, locker at word **3** |
| 2 | where the tracker is recorded | the pad's struct, word 7 | **the token** (`rewardTracker()`); the v4 Portal has no such field |
| 3 | batch selector | `distributeDividend(address[])` `0xac04cc40` | `distribute(address[])` `0x6138889b` |
| 4 | owed getter | `withdrawableDividendOf` | `withdrawableOf` |
| 5 | denomination | native 18dp | the payout asset's own units — **6dp** for QUOTE, 18dp for IN_KIND |
| 6 | accounting cranks | none | `syncDeposit()`, `flushBank()` |
| 7 | pair ordering | pool → `token0()` | `locker.quoteIsToken0()` |
| 8 | payout mechanism | native `call{value:}`, 30k stipend | ERC-20 transfer, full gas, no recipient code |
| 9 | **what funds the tracker** | transfer tax → `ArgusTaxProcessor.dispatch()` | **nothing on chain** (§1) |

Everything a keeper is mostly made of — discovery, simulation, gas pricing, batch
sizing, request pacing, dry-run safety, state, the skip ledger, reporting, exit
codes — is identical. So the shipped tool carries a `kind` field and one code
path, and its tests exercise both lines through it.

**The discriminator is `poolManager()`, checked in both directions.** The v4
Portal publishes the PoolManager singleton; the v3 Portal has no such getter,
because on v3 the pool is per-launch. A pad that answers `poolManager()` is v4; a
pad that does not but *does* answer `lockerTreasuryBps()` is v3; anything else is
not a pad. **The one-sided version of that test would be wrong and dangerously
so**, because of difference #1: both lines answer the *same* `launches` selector
with *different* structs, and reading a v3 return at the v4 offset yields
`tokenIsToken0` as an address — `0x…001` or `0x…000` — which is not a contract,
so the keeper would simulate `collect()` against it and report "this launch has
no fees" forever. `readLaunch` therefore re-checks the returned **word count**
against the kind and refuses a mismatch before indexing.

**The honest caveat on "one keeper".** Mechanically unified, economically not:
difference #9 means the v4 distribute path has no work until an external funder
appears, while the v3 path has a funding mechanism and zero live instances of it.
One tool, two very different expected workloads.

---

## 7. WHAT WAS BUILT

```
tools/keeper/
  keeper.mjs            CLI. Dry run by default. Exits 1 when it could not measure.
  pads.json             the SEED: deployers (the root) + a pad cache, both verified on chain
  lib/abi.mjs           keccak, selectors, ABI coding, CREATE address derivation
  lib/rpc.mjs           JSON-RPC: pacing, retry classification, paged getLogs
  lib/discover.mjs      pads from deployer nonces; launches from pad storage
  lib/economics.mjs     every measured constant, and the three decisions
  lib/holders.mjs       holder candidates from logs; owed from the tracker; the skip ledger
  lib/plan.mjs          simulate-then-decide, per launch
  lib/send.mjs          the only code that can broadcast; off unless --send
  keeper.test.mjs       31 tests in 8 suites, node's own runner, no deps, no network
  prove-guards.mjs      17 mutations, each shown to turn a named test red
test/fork/KeeperEconomics.t.sol   the gas measurements every number above rests on
contracts-ark/KEEPER.md           the runbook
```

### 7.1 Discovery does not start from a list of pads

The seed names **deployers**, and the pads are derived: a contract's address is a
pure function of its deployer and that deployer's nonce, so walking the nonces of
`0x7d613c…` enumerates every pad it has ever created. **Proven against the
chain**: the walk finds all three — nonce 286 → the retired Ark pad, 323 → the
Argus pad, **337 → the pad no file in `tools/` names**. The pad list in
`pads.json` is a *cache* that saves a cold walk; every entry is re-verified on
chain each run, and a seeded address that is no longer a pad becomes a reported
problem rather than a silent omission.

`contractAddress()` is cross-checked against `cast compute-address` at the RLP
boundaries (nonce 0, 127, 128, 255, 256) and at the three real pad nonces.

**The residual, stated rather than hidden:** a pad deployed by an address not in
the deployer list is invisible. Something has to be the root; a deployer was
chosen over a pad because a deployer is stable across redeployments and a pad is
exactly what changes. The seed and its provenance print on every run.

### 7.2 🔴 The defect this tool found in itself

The first version of `lib/rpc.mjs` treated every JSON-RPC `error` object as the
node's considered answer and returned it to the caller as a failed `eth_call`.
`rpc.arc-scan.org` answers an over-rate client with `-32005`, which arrives in
exactly that slot. So **a rate-limited `tokenCount()` was indistinguishable from
a contract that has no `tokenCount()`, and the deployer walk over 358 nonces
reported ZERO pads for a deployer that has created THREE — with a clean report
and exit 0.**

That is the failure the brief names ("a keeper that exits 0 having done nothing
is the same class of defect as a CI job that goes green without forking"), found
inside the keeper written to avoid it. Two layers now stand against it:

1. `isExecutionAnswer()` classifies structurally and **never reads message
   text**: error code 3, or an error carrying revert `data`, is an answer;
   everything else is a failure, retried with backoff honouring the endpoint's
   own `retry_after_seconds`, and **thrown** if it does not clear. `call()` and
   `estimateGas()` convert only genuine reverts into `{ok: false}`.
2. `keeper.mjs` exits **1** whenever any launch could not be measured, even
   though it sent nothing and crashed nowhere.

### 7.2b 🔴 A SECOND SILENT OMISSION, CAUGHT BY `git add`

`contracts-ark/.gitignore` line 9 was an unanchored `lib/`, meaning the foundry
dependency directory. An unanchored pattern matches a directory of that name at
**any depth**, so it also matched `tools/keeper/lib/` — seven of this tool's
eleven source files. `git add contracts-ark/tools/keeper` staged **four files
instead of eleven and said nothing**, which is exactly what `git add` does.

The keeper would have been committed as a CLI importing modules that are not in
the repository. The first symptom would have been a fresh clone failing to start
with `ERR_MODULE_NOT_FOUND` — after review, after the PR, in whoever's hands got
it first.

Fixed by anchoring the rule to `/lib/`, which is the only thing it ever meant,
and verified in **both directions**: `git check-ignore lib/forge-std/README.md`
still matches, and `git check-ignore tools/keeper/lib/abi.mjs` no longer does.
The one-sided check — "my files are staged now" — would have passed a fix that
also un-ignored 16 MB of vendored dependencies.

### 7.3 Pacing, measured rather than chosen — and the first measurement was wrong

`rpc.arc-scan.org`, 120 parallel `eth_blockNumber` calls at five spacings:

| spacing | attempted rate | rate-limited |
|---:|---:|---:|
| 50 ms | 19.5 req/s | 30 / 120 (25%) |
| 100 ms | 9.9 req/s | 35 / 120 (29%) |
| 150 ms | 6.6 req/s | 4 / 120 (3.3%) |
| **200 ms** | **5.0 req/s** | **0 / 120** |
| 250 ms | 4.0 req/s | 0 / 120 |

The default is 200 ms. **A sequential version of this measurement is worthless
and I ran it first**: awaiting each call caps the rate at 1/RTT ≈ 3.9 req/s
whatever the interval says, so 40 ms and 300 ms both looked clean and the first
conclusion was that 40 ms was safe. The load only appears when requests overlap.

A cold run - full deployer walk, both lockers' collect histories, every launch
simulated - is **436 calls, zero rate-limited**, and takes about two minutes. A
warm run, with the nonce high-water marks and last-collect blocks cached, is
**46 calls, zero rate-limited**.

> ⚠️ **CORRECTED 2026-09-06 — THIS IS A ONE-MOMENT READING, NOT A PROPERTY, AND
> IT DID NOT REPRODUCE.** The audit measured **444 calls / 8 rate-limited** on a
> cold run; this remediation measured **440 calls / 0 rate-limited** cold and
> **51 calls / 0** warm. Three runs, three call counts, two different rate-limit
> outcomes. `rpc.arc-scan.org` is a shared public endpoint and its limiter
> responds to everybody's traffic, not ours. **The retry layer absorbed every
> limit in every run and all three exited 0**, which is the property that
> matters; the call count is not one. Quote it with its head and its date or do
> not quote it.

### 7.4 Never stranding a holder

A parked payout is by design. A holder the keeper skips forever, silently, is
not. `selectPayable()` returns **both** lists — payable and skipped, each skip
with a reason — and `updateSkipLedger()` records a first-seen timestamp per
(tracker, holder) across runs, promoting anything skipped for more than 14 days
into the report's problem list with the wording *"HOLDER NOT PAID FOR N DAYS …
They can still call withdraw() themselves; the keeper has declined N times."* A
holder who stops being skipped is dropped from the ledger rather than carried as
a stale grievance.

The honest statement, which is in `KEEPER.md` too: the keeper will not spend more
than a holder receives on their behalf, and the holder's own escape hatch is
unaffected by that choice.

### 7.5 Racing the two keepers that are already running

**Idempotence is a property of the contracts, which is the stronger place for
it.** `collect()` on an already-harvested position succeeds and moves nothing
(measured: 116,399 gas on v4, and **115,622 on v3's two genuinely empty live
receipts**).

> 🔴 **CORRECTED 2026-09-06. This read "179,016 on v3's cheapest real receipt",
> and 179,016 is neither empty nor cheapest.** Re-measured across the full
> `FeesCollected` history of both lockers: **179,016 gas appears at blocks
> 19,223,507 AND 19,451,522, and both harvested real quote** — $1.4266 and
> $4.6367 respectively, with a zero token leg. So the constant's own comment in
> `lib/economics.mjs` (`LIVE receipt at block 19,451,522, token leg zero`) is
> **accurate**, and `collectQuoteOnly` is correctly named; it is this sentence
> that misused it, by citing a quote-only collect as evidence about an EMPTY one.
>
> **The two genuinely empty v3 collects are 115,622 gas, at blocks 19,153,346 and
> 19,206,915** — both ARCASH, both zero on both legs.
>
> ⚠️ **A correction to the audit here, by measurement.** `AUDIT_ARC_KEEPER.md`
> F-11 states 179,016 is at block 19,223,507 "not 19,451,522 as cited". Both
> blocks carry 179,016; the citation was right and the audit's parenthetical is
> wrong. Its §12 discloses that it did not chase which figure block 19,451,522
> carries — this run chased it. **The substance of F-11 stands in full**; only its
> aside does not.
`distribute()` on already-paid holders pays zero at **3,375 gas each** (measured)
— and no double payment is expressible, because `_payOrPark` zeroes `pending`
before it sends. `syncDeposit()` reverts `NothingDeposited` when there is nothing
new.

So the race is a gas question, not a correctness one, and the handling is to
**re-simulate immediately before broadcasting** rather than to hold a lock. A
lock across two operators who do not know about each other is not available
anyway.

---

## 8. EVERY GUARD, WITH ITS MUTATION PROOF

`node tools/keeper/prove-guards.mjs` applies one transient mutation per guard,
runs the suite, and asserts (a) the named test goes red, (b) a named **control**
test in the same run stays green — so "the whole suite fell over" cannot pass for
"this guard fired" — and (c) the tree is restored byte-for-byte. It runs the
unmutated suite before and after and requires it green both times.

`prove-guards.mjs` reads TAP, whose `ok` lines cover suites as well as tests, so
its baseline of 39 is the 31 tests plus their 8 suites - not a different suite.

```
PROVING 17 GUARDS IN tools/keeper/keeper.test.mjs
  baseline: 39 tests green, 0 red

  M1-keccak-padding                          ok    kills=red  control=green
  M2-rlp-zero-nonce                          ok    kills=red  control=green
  M3-rate-limit-is-an-answer                 ok    kills=red  control=green
  M4-pad-kind-one-sided                      ok    kills=red  control=green
  M5-launch-word-count-unchecked             ok    kills=red  control=green
  M6-shim-correction-pairs-warm-with-warm    ok    kills=red  control=green
  M7-batch-ignores-the-chain                 ok    kills=red  control=green
  M8-min-share-ignores-the-cap               ok    kills=red  control=green
  M9-crank-at-a-loss                         ok    kills=red  control=green
  M10-zero-quote-reads-as-nothing            ok    kills=red  control=green
  M11-skips-are-dropped                      ok    kills=red  control=green
  M12-holders-from-the-to-side-only          ok    kills=red  control=green
  M13-scale-ignored                          ok    kills=red  control=green
  M14-skip-ledger-resets-first-seen          ok    kills=red  control=green
  M15-assume-quote-is-token0                 ok    kills=red  control=green
  M16-armed-by-default                       ok    kills=red  control=green
  M17-arm-without-a-key                      ok    kills=red  control=green

  17/17 guards proven  |  tree restored: yes  |  suite after: green
```

| mutant | the guard | what it costs if the guard is not there |
|---|---|---|
| M1 | keccak's pad byte is `0x01`, not sha3's `0x06` | every selector silently becomes different bytes; every probe answers "no such function" |
| M2 | RLP encodes nonce 0 as the empty string, not `0x00` | pad discovery misses every deployer's **first** contract |
| M3 | a rate-limit is not a contract's answer | **the original defect**: zero pads found for a deployer with three |
| M4 | `padKind` needs a positive, not just a negative | a PoolManager or any `tokenCount()`-bearing contract is cranked as a pad |
| M5 | the launch struct's word count is checked before it is indexed | a v3 struct read at the v4 offset yields `tokenIsToken0` as an address |
| M6 | the shim correction subtracts what the fork actually measured | corrects a measurement never taken; **overstates** the realistic per-holder cost by 25.8% (78,156 vs 62,142), so the keeper declines holders it could afford and calls it thrift |
| M7 | `batchPlan` consults the chain limit | a batch that cannot fit in a block is planned at 200 |
| M8 | `minimumShareGuidance` respects `MAX_MINIMUM_SHARE_BPS` | a creator is handed a floor the tracker silently clips to a tenth of it |
| M9 | never crank at a loss | a dead launch is cranked forever, spending more than it harvests |
| M10 | "no quote accrued" ≠ "nothing accrued" | a token-only harvest reads as a position that earned nothing |
| M11 | skipped holders come back in a list | the keeper declines the same addresses forever and prints a clean report |
| M12 | both sides of every `Transfer` are holders | a holder who appears only as a sender in the window is never paid |
| M13 | payout figures are scaled from their own decimals | every v4 QUOTE holder looks 1e12 times poorer; nobody clears the bar; the keeper calls it thrift |
| M14 | the skip ledger remembers when it first declined | nothing ever escalates; a holder declined for a year is declined silently |
| M15 | pair ordering is read, not assumed | on ~1 launch in 5 the 18dp token leg is read as a 6dp quote amount |
| M16 | dry run is the default | a run with a keystore configured broadcasts |
| M17 | `--send` without a key is a refusal | an armed keyless run prints byte-identically to a dry run |

**Two of these caught real defects in this run rather than hypothetical ones.**
M6 is a mistake the composition actually made — the first `shimCorrection` paired
warm-with-warm, which corrects a measurement that was never taken and
**overstates** the realistic per-holder cost by 16,014 gas (78,156 against
62,142, 25.8%). Overstating is the safe direction, which is exactly why it would
have survived: a keeper that thinks payouts are dearer than they are declines
holders it could afford and reports the omission as thrift. M3 is the
rate-limit defect from §7.2. Both were written as mutants *after* being found
as bugs, which is the correct order and worth saying so.

**One test failure was itself an instrument defect.** The first version of the
test suite's fake transport threw an `Error` with `name = "RpcError"` rather than
a real `RpcError`, so `Rpc.call`'s `instanceof` check took the rethrow path and a
working guard looked broken. Recorded because it is the same class the
engagement keeps finding: the instrument wrong before the code.

---

## 9. THE SUITES

Baseline measured on `close/v4-launch-token` at `9629386`, not carried from the
brief:

| suite | before | after |
|---|---:|---:|
| `forge test --no-match-path 'test/fork/*'` | **548** passed, 0 failed | **548** passed, 0 failed |
| `forge test --match-path 'test/fork/*'` | **380** passed, 0 failed | **390** passed, 0 failed |
| `make census` | 0 violations | **0 violations** |
| `node --test tools/keeper/keeper.test.mjs` | — | **31** passed, 0 failed (8 suites) |
| `node tools/keeper/prove-guards.mjs` | — | **17/17** proven |

The ten new fork tests are all in `test/fork/KeeperEconomics.t.sol`. The unit
count is unchanged because nothing added is a unit test. `make census` still
reports 0 violations and its two pins (`--expect-contracts 10 --expect-untested
16`) are unmoved, because no contract changed.

---

## 10. WHAT I DID NOT MEASURE, AND WHAT COULD GO WRONG IN PRODUCTION

### 10.1 The v4 figures are COMPOSED, and here is the composition

Arc's USDC mutating paths are node precompiles revm cannot execute, so every fork
test in this repository — mine included — runs them through `ArcNativeUsdcShim`.
The shim does the same accounting the real precompile does but is **not
gas-faithful**: it is Solidity plus a `vm.deal` cheatcode where the real one is
native code below the EVM. `test_C1_theShimIsNotTheChain` measures the error in
exactly the shape the tracker uses it:

| | fork (shim) | live (`eth_estimateGas`, net of tx overhead) | error |
|---|---:|---:|---:|
| `0x3600.transfer` → recipient with **no** USDC | 22,421 | 53,230 | **+30,809** |
| `0x3600.transfer` → recipient **with** USDC | 6,407 | 27,742 | +21,335 |

Production per-holder = *fork measurement* − *fork cold transfer* + *the live
figure that matches the recipient*. Each of the three terms is a measurement, and
the arithmetic is one line in `perHolderGasV4()`.

**What could be wrong.** The composition assumes the state-write cost the shim
skips is additive and independent of surrounding context. That holds for a CALL's
gas accounting and I have no reason to doubt it — but I did not verify it by
executing the real precompile inside a batch, because nothing can: the whole
reason the shim exists is that revm cannot run those precompiles. **The only way
to close this is a real v4 launch on Arc with a funded tracker and a real
`distribute()` receipt.** Until then the v4 batch figures carry this caveat and
the v3 ones do not — v3's payout is a native `call{value:}`, which revm prices
exactly, so its 83,030 is a plain measurement.

### 10.2 The v4 `collect()` figure is composed too, differently

`V4LockerForkBase` predates the launch token and locks its position on a
`MockToken`, so its `_burnTokenSide` transfer runs no `setShare`. On a real
launch the locker burns an `ArgusV4LaunchToken`, whose `_update` calls the
tracker twice. `test_D1` measures that surcharge at **6,658 gas** on the
burn-shaped transfer (both parties excluded, so each `setShare` takes the
early-out) and the report adds it. **The expensive shape — a burn to an address
that is *not* excluded — cannot occur here, because `ArgusConstants.DEAD` is
excluded at `initialize`.** If that ever changes, the surcharge changes with it.

### 10.3 Not measured at all

- **A real v4 launch.** Nothing v4 is deployed on Arc, and `DEPLOYED.md` records
  no v4 address of any kind - its only two mentions of v4 are prose about the
  tax-token seam. The v4 line ships on the 8th. Every v4 number here is a fork
  measurement, against the real PoolManager and PositionManager and against the
  real unmodified contracts, but none of it is a production receipt.
- **A real `distribute()` on any line, anywhere.** n = 0 (§1).
- **Arc's node-level blocklist.** Every payout in this system can fail because the
  node refuses a native transfer below the EVM, and nothing on a fork reproduces
  that. The contracts park rather than revert, which is the correct design, but
  the keeper has never seen a real park and its `PayFailed` handling is
  untested against the real cause.
- **The armed path.** `--send` has never been exercised on any network, by
  instruction. `castSend` is written and read but not run. **That is the single
  largest untested surface in this deliverable**, and the first armed run should
  be a single `collect()` on a locker with a small harvest, watched.
- **`--holders` end to end.** With no tracker on chain, `planDistribute` returns
  before the holder scan on every live launch, so the paging, the birth-block
  bisection and the cache have run against tests and not against a real token's
  680,000 blocks of `Transfer` history. Expect the first real run of it to be
  slow and to want its concurrency tuned.
- **Gas price behaviour under load.** Arc's base fee is pinned at the 20 gwei
  floor and blocks are p50 **0.000%** full. Every cost here assumes that
  continues. A congested Arc changes all of section 4 and none of section 3.
- 🔴 **ADDED IN REMEDIATION — THE DECISION LAYER HAD NO TESTS AT ALL, AND THIS
  SECTION DID NOT SAY SO.** §10.3 disclosed `castSend` and `--holders`. It did
  not disclose that **all three planners** (`planCollect`, `planDistribute`,
  `planSync`) and **the whole of discovery orchestration** (`discover`,
  `walkDeployer`, `verifySeedPad`, `readPadLaunches`, `readTokenParts`,
  `padBranding`) were bound by no test whatever — 24 of 46 exported symbols,
  52%. **All three of the silent-failure defects an audit then found live in
  that untested half**, which is not a coincidence: an admitted gap in a
  disclosure list is still a gap, and this one was not even admitted. The
  remediation added 20 tests and 8 mutants covering the three planners, the
  discovery walk's memory, the creator-route probe and the broadcast loop. The
  honest remaining statement is below, not here.

### 10.4 What could go wrong in production, ranked

1. **The armed path fails in a way the dry run cannot show.** `cast` not on the
   service user's PATH, a keystore prompt on a headless box, a nonce collision
   with a second instance. Mitigations: `armed()` refuses without a key, and a
   reverted receipt raises rather than being counted as done. Untested (10.3).
2. **The endpoint degrades and the keeper reports it as "nothing to do".**
   Mitigated twice (§7.2) and mutation-proven (M3), but it is the failure this
   tool has already had once and the one to watch.
3. **A fourth pad is deployed from a new address.** Invisible until the seed is
   updated. The report prints the seed every run so the limit is at least
   visible; there is no way to make it impossible without scanning the chain.

   > 🔴 **AND THE CASE THIS RANKING DID NOT CONSIDER WAS THE WORSE ONE: a fourth
   > pad from the KNOWN deployer.** That is the case the whole design exists to
   > catch, and it was caught **once and then lost silently on every run after**.
   > `keeper.mjs` advanced `state.deployerHighWater[deployer]` after every run
   > and nothing persisted the pads the walk had found, so the next walk started
   > past the nonce that found it, found nothing, and printed a clean board with
   > **zero problems and exit 0**. The pad was still live the whole time.
   >
   > That inverted the design: `discover.mjs`'s own header calls the deployer
   > "the root of trust" and `pads.json` "a CACHE that saves a cold walk", but
   > with the walk amnesiac the cache was the only thing holding the pad list up.
   > The three live pads appeared in every report **only** because they are
   > hand-written into `pads.json` — the exact hand-maintained list the tool was
   > built to stop depending on.
   >
   > **Fixed in both halves**, because either alone is worse than neither:
   > discovered pads are persisted to `state.discoveredPads` and re-verified
   > against chain state every run, **and** a discovered pad absent from the seed
   > is reported on **every** run rather than only the first — a one-shot notice
   > is a notice missed by everyone who reads the report on any day but one.
   > `M20` restores the amnesia and the two-run test goes red.
4. **Two keeper instances of ours race each other.** Wasteful, not dangerous, and
   the wasted amount is measured: 675,000 gas ($0.027) for a fully-lost 200
   batch. Run one.

   > 🔴 **The pre-send re-simulation that was supposed to reduce this was INERT
   > for the one action that actually races.** §7.5 called it "the whole of the
   > race handling, and it is enough"; it checked `recheck.ok` and nothing else.
   > But `collect()` on an already-harvested position **succeeds and returns
   > `(0,0)`** — that is the idempotence property this report leans on — so `ok`
   > is always true and the guard could never fire. Two other keepers race this
   > pad today. The recheck now compares the **return value**, and the three
   > cranks are treated as the three different things they are: `collect()`
   > returns `(0,0)`, `syncDeposit()` reverts `NothingDeposited()`, and
   > `distribute()` returns a paid count of 0. Proven by two instances driven
   > against one shared locker fixture, with the send injected so nothing is
   > broadcast; `M22` restores the `ok`-only check and it goes red.
5. **A holder accumulates dust below the payout bar forever.** By design, escalated
   after 14 days, and always self-serviceable by the holder. Section 4.4 is the
   real fix and it is a *creator* decision made before launch — **and §4.4's
   guidance sentence was wrong by 1,000× until it was corrected in remediation,
   so anyone who acted on it before then should re-read it.**
7. 🔴 **A launch is configured with its locker's `creator` pointed at an IN_KIND
   reward tracker.** Not ranked here originally because it was not known. It
   destroys the creator's share of every harvest, permanently, and no contract in
   this system can undo it. Not reachable through today's v4 Portal; reachable the
   moment the Portal takes a creator address. **`KEEPER.md` §9** is the write-up
   and the keeper now refuses to crank such a locker.
6. **The keeper wallet runs dry.** $50 is months at the current workload; alert
   at $10. Nothing breaks — cranks just stop, and §0 of `KEEPER.md` is the
   paragraph that keeps that from becoming a panic.

### 10.5 One thing I would change in the contracts, which I did not

`ArgusV4FeeLocker` pays `creator` by `to.call{value:}` and the v4 tracker's
`receive()` accepts native in `RewardMode.QUOTE`. So **a launch whose locker
`creator` was the reward tracker would route the creator's share of LP fees
straight into holder rewards, and `syncDeposit()` would account it** — closing
§1's missing funding path with no new contract and no change to either frozen
file. `ArgusV4Portal._deployParts:622` sets `creator = msg.sender` and
`V4LaunchParams` has no creator field, so it is not reachable on the v4 line today.

> ⚠️ **A correction to the sentence above.** It originally said "**The Portal**
> sets `creator = msg.sender`". That is true of `ArgusV4Portal` and **false of
> `ArgusPortal`**, the v3 Portal that is live and taking launches right now:
> `src/ArgusPortal.sol:517` passes `p.tax.creatorWallet`, a caller-supplied
> parameter, and its own comment says so. The claim was right about the line it
> was about and wrong as a statement about "the Portal".

🔴 **AND IT MUST NEVER BE APPLIED WITHOUT A MODE GATE. In `RewardMode.IN_KIND`
THE SAME ROUTE DESTROYS THE MONEY, PERMANENTLY.** The tracker's `receive()`
reverts unless the mode is `QUOTE` (`ArgusV4RewardTracker.sol:767`); the locker's
`_push` never reverts, so the entire creator share parks in
`claimableNative18[tracker]`; `claim()` pays `msg.sender` and the tracker has no
call path that can reach it; and `creator` is written once at
`ArgusV4FeeLocker.sol:388` with no setter. Every creator share of every harvest,
for the life of the launch, unreachable by anyone — including us.

**Proven on a fork in both directions** (`test/fork/AuditArcKeeperFunding.t.sol`,
in the audit branch): QUOTE works end to end and the money arrives; IN_KIND
strands it.

**Because the contracts are frozen, this is a DEPLOYMENT CONSTRAINT rather than a
defect to fix**, and it is written up in full — mechanism, what "permanently"
means, and what a creator or operator must never do — as **`KEEPER.md` §9**. The
keeper itself now detects the trap: it reads every locker's `creator()`, probes a
contract creator for `rewardMode()` **and** `payoutAsset()`, and **refuses to
crank a locker whose creator is an IN_KIND tracker**, reporting how much is
already parked. If §10.5's route is ever adopted, **the QUOTE-only gate belongs in
the Portal, in the same edit** — a constraint that depends on somebody having read
a markdown file is not a constraint.

**Recorded, not proposed as a change.** The contracts are frozen and going out on
the 8th, and this is a design conversation for after that, not a patch.
