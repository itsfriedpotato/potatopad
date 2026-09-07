# INDEPENDENT ADVERSARIAL AUDIT — `ArgusV4HookedSplitter` + `ArgusV4HookedLocker`

**Target:** `feat/v4-hooked-line` @ `3ab6929024b8ba14baf41780e9df5fface5c1306`
**Audited on:** `audit/v4-hooked-split-locker`, checked out at that commit and pinned. The branch moved
under this audit (a Portal remediation is running in another clone); every measurement below is
against `3ab6929` and nothing else.
**Chain:** Arc mainnet 5042, fork pin **19,370,000**. **Nothing broadcast, on any network.**
**Contract changes:** none. The only file added is `test/fork/AuditV4SplitLocker.t.sol` — 19 tests,
written for this audit. No number here is imported from `ARGUS_V4_HOOKED_SPLITTER_REWORK.md`.

---

## 0. VERDICT

| Gate | Verdict |
|---|---|
| **BLOCKS THE MERGE** | 🔴 **YES** — on **F-1** and **F-2**. Both are design-level, not typos: the fix changes the shape of `_net` and of the cap, and therefore changes the tests and mutants written around them. Merging first means merging code that has to be rewritten immediately. |
| **BLOCKS A MAINNET DEPLOY** | 🔴 **YES, unambiguously** — on **F-1** and **F-2**. There is no owner, no pause and no upgrade on this line, so neither is fixable after deploy. |

**F-1** is the one to read first. A stranger, holding no capital, can permanently suppress the netting
swap for **165,066 gas per block** and thereby transfer a launch's entire token-side revenue from its
creator to the protocol treasury. Measured: **91.99%** of the token leg moved to the treasury in 24
blocks against **10.00%** honest, and the creator's payout fell **75.2%**.

**F-2** falsifies the report's own §5.4 acceptance. The multi-block campaign is profitable, and my
crossover lands *inside the author's own measured break-even band* — the two instruments agree; the
acceptance misread the ladder it was drawn from.

Everything the prompt asked me to attack on the **locker** held. The add-only entry point is sound and
I could not break it; see §6 and §11.

---

## 1. BASELINES — REPRODUCED BEFORE ANYTHING WAS TRUSTED

| Baseline | Claimed | Measured here | |
|---|---|---|---|
| unit | 576 | **576 passed, 0 failed** | ✅ |
| fork | 462 | **462 passed, 0 failed** | ✅ |
| mutants | 31/31 | **31/31 cases proved the guard**, `git reports no tracked file modified` | ✅ |
| census | 0 violations | **TOTAL VIOLATIONS: 0**, 14 contracts / 41 untested pins hold | ✅ |
| `make verify` | exit 0 | **exit 0** | ✅ |

No baseline failed to reproduce.

### 1.1 Frozen bytecode — verified independently, with controls that fire

Built in **three separate worktrees, each with its own `out/`**, `lib/` symlinked and `remappings.txt`
copied so the compiler inputs match (`tools/hooked-splitter/audit-frozen-bytecode.sh`, written for this audit — I did not
run the author's script for this result).

```
== TEN FROZEN CONTRACTS: 3ab6929 vs origin/arc-chain ==
IDENTICAL  ArgusV4Portal            d1ae7832afae53571ad29e6d
IDENTICAL  ArgusV4FeeLocker         aded4b59131a6adc99155af0
IDENTICAL  ArgusV4LaunchToken       428b8aa86fd265550a0e12cb
IDENTICAL  ArgusV4RewardTracker     00a2a10be2caeb6db8e9ae94
IDENTICAL  ArgusV4LaunchConfig      aaaf3bc35d8b7d20ad902b4d
IDENTICAL  ArgusTaxToken            ab9a0a1db6c690a6e9cdb45d
IDENTICAL  ArgusPortal              a6fb863cf809bb7a9ee17311
IDENTICAL  ArgusTaxProcessor        236042e596d4654d87717e69
IDENTICAL  ArgusDividendTracker     5509a98b02f0e23f0db15985
IDENTICAL  ArgusFeeLocker           eed954b52027c8dea6eda2fb
  10/10 identical

== ArgusV4TaxHook ==
IDENTICAL  vs df5ddbb (its audited build)   ba747ce3ff55c0eeec5b9641
IDENTICAL  vs 7dbed1b (pre-rework)          ba747ce3ff55c0eeec5b9641

== POSITIVE CONTROLS ==
CONTROL FIRES: perturbed ArgusFeeLocker  4108fb3b7846 != eed954b52027
CONTROL FIRES: perturbed ArgusV4TaxHook  0d318dd1b921 != ba747ce3ff55
```

The hook is byte-identical to **both** the commit the prompt names as its audited build (`df5ddbb`) and
the pre-rework head. The seam is frozen.

### 1.2 Restore safety, proved before the first mutant

`prove-restore-safety.sh` run first, and it asserts **which trap fired**, not merely that a file came
back:

```
crash  (exit 1)   RESTORED     [TRAP=uncaughtException]
signal (exit 130) RESTORED     [TRAP=SIGINT]
exit   (exit 7)   RESTORED     [TRAP=exit]
control: an edited file compares DIFFERENT, so the three above mean something
```
`git status` clean afterwards, no `.mutbak` leaked.

### 1.3 The poisoned-artifact window — both halves measured, neither overstated

I measured it rather than restating either prior conclusion:

```
clean artifact:                90e24d9d297fb0bd81a9
poisoned artifact:             4b82509b5ffee5e6ed13     (SWAP_CAP_PPM 5_000 -> 999_000, built)
source restored, git clean
artifact WITHOUT rebuild:      4b82509b5ffee5e6ed13     <- the poison SURVIVES the restore
artifact after plain forge build (no --force):
                               90e24d9d297fb0bd81a9     <- and a plain build repairs it
```

So: **real** — a poisoned artifact does survive a source restore with `git status` clean; **bounded** —
foundry keys on content hash, so any consumer that builds (including `forge test`) repairs it, and the
census forces `--force`. The residual exposure is exactly *tools that read `out/` without building*.
**`tools/hooked-splitter/prove-frozen-bytecode.sh` is one of those** (F-7).

---

## 2. FINDINGS, RANKED

| # | Severity | Finding | Blocks merge | Blocks deploy |
|---|---|---|---|---|
| F-1 | 🔴 **Critical** | The netting swap is permissionlessly suppressible for gas; a jammed crank still takes the treasury's in-kind 10%, so a launch's token-side revenue is bled to the treasury and never reaches the creator | **yes** | **yes** |
| F-2 | 🔴 **High** | The multi-block campaign is profitable. `SWAP_CAP_PPM` bounds per-block volume; the attacker's economics depend on cumulative volume against one displacement, which nothing bounds | **yes** | **yes** |
| F-3 | 🟠 Medium | A manipulated spot cannot move value *between* buckets, but it moves *how much* each bucket gets — measured **35%** on one crank. §7 calls this "slippage"; it is not slippage | no | **consider** |
| F-4 | 🟠 Medium (instrument) | `test_V4`, the proof the report leans on, is arithmetically degenerate and asserts against the contract's own events | no | no |
| F-5 | 🟠 Medium (instrument) | `HookedSandwichLadderTest` has **zero assertions**; the shipped cap is derived by reading logs and nothing goes red if the break-even moves | no | no |
| F-6 | 🟡 Low | `_applyCap` has two early returns that disable the cap *and* spend no budget; "the manipulation bound is `SWAP_CAP_PPM` and nothing else" has an unstated precondition | no | no |
| F-7 | 🟡 Low (instrument) | `prove-frozen-bytecode.sh` exits 1 with `CONTROL FAILED` when run from the commit it certifies, and reads the current `out/` without building | no | no |
| F-8 | 🟡 Low | `_deliverPrincipal` trusts the locker's *reported* residue instead of measuring its own balance — the C-2 rule the repo enforces everywhere else | no | no |
| F-9 | ⚪ Info | `_fundTracker` emits `DividendFunded` from its `catch` branch | no | no |
| F-10 | ⚪ Info | §6.6's monotonicity claim does not reproduce at the 100% endpoint | no | no |

---

## 3. F-1 — 🔴 CRITICAL. THE NETTING SWAP IS SUPPRESSIBLE, AND A SUPPRESSED CRANK STILL TAXES

### The mechanism

Three facts, each already in the code and each individually documented, compose into a defect:

1. `distribute()` is permissionless.
2. The netting swap needs `PoolManager.unlock`, which **cannot nest**. A caller who already holds the
   unlock makes `_swap` return `ok = false`. `HookedReentrancyTest.test_X3` builds exactly this
   primitive (`NestedCranker`) and asserts liveness — that every bucket is still paid. It never asks
   **how much**.
3. `_net` pays the treasury its in-kind 10% **before** it attempts the swap:

```solidity
_pushQuote(treasury, c.quote6 - qn);
_pushToken(treasury, c.token18 - tn);
c.potQuote6 = qn;  c.potToken18 = tn;
if (amountIn == 0) return;
(bool ok, uint256 spent, uint256 got) = _swap(selling, amountIn, c.sqrtPriceX96);
if (!ok) { emit NettingSwapFailed(selling, amountIn); return; }   // <- pots stay UN-NETTED
```

On a legal `[10000, 0, 0, 0]` launch under `RewardMode.NONE`, `_weights` yields `wToken == 0`, and
`_shares(pot, 0, 0, 0)` returns `(0, 0, 0)` — **the token pot has no claimant and is not distributed.**
It stays in the splitter, unaccounted, and is therefore *next crank's revenue*, where the treasury taxes
it again. Each suppressed crank multiplies the surviving token leg by 0.9.

### Measured — `test_A1`, 24 blocks, `taxBps = 500`, allocation `[10000, 0, 0, 0]`

```
token leg that arrived      : 5,346,064,895,550,979,455,076,792

--- HONEST
  netted cranks             : 2
  creator quote6            : 18,214,371
  treasury token18          :   534,606,526,530,627,175,862,914   (10.00% — correct)
  token left at splitter    :             2,808,357,190,154,649   (dust)

--- JAMMED (one LockJammer tx per block)
  netted cranks             : 0
  creator quote6            :  4,521,838
  treasury token18          : 4,917,870,836,598,758,435,878,441   (91.99%)
  token left at splitter    :   428,194,058,952,221,019,198,351   ( 8.01%)

creator loss, ppm of honest              : 751,743   (75.2%)
token leg consumed by jam, ppm of arrived: 919,904   (92.0%)
```

**8.01% remaining is `0.9^24 = 0.0798`, to three figures.** The bleed is exactly the geometric series
the mechanism predicts, which is what makes this a mechanism rather than a coincidence. It converges to
100% with more blocks.

On a four-way `[2500, 2500, 2500, 2500]` launch (`test_A2`) the token pot *does* have claimants, so the
loss is a misallocation rather than a stranding — the creator still loses **27.7%**.

### The denial is complete, not a race — `test_A3`

`_applyCap` runs **before** `_swap` and writes `_swapPpmUsed`. A jammed crank therefore **spends the
block's entire swap budget on a swap it is about to fail**:

```
budget before jam            : 5000
budget after jam             : 0
honest crank, same block     : no Netted event   <- the defender cannot win by cranking second
control, next block, no jam  : nets              <- so the zero above is the jam, not the fixture
gas for one jam              : 165,066
```

### Why this is Critical

- **Permissionless and capital-free.** `LockJammer` holds no funds; it unlocks the PoolManager with zero
  currency deltas and calls `distribute()`.
- **165,066 gas per block**, one transaction, indefinitely.
- **It is not merely griefing — it is a transfer.** The destination of the bled revenue is the protocol
  treasury. That makes it a self-dealing surface for whoever controls the treasury, on top of being an
  attack any stranger can run.
- **Unfixable after deploy.** No owner, no setter, no pause, no upgrade — which is this line's stated
  virtue and here it is the thing that makes the defect permanent.
- **Its liveness was tested and its magnitude was not.** `test_X3` proves the crank does not freeze. That
  was the right property to test and it is not the only one.

### Direction of remediation (NOT applied — this audit changes no contract)

The load-bearing coupling is that **the treasury cut is taken on arrivals whether or not the netting
succeeded**. Any of these breaks it: take the treasury cut from the *realised* pots rather than the
arrivals; or make a failed netting swap process **nothing** (leave the arrivals unaccounted for the next
crank) instead of paying out at the un-netted ratio; or refuse `distribute()` while
`PoolManager.isUnlocked()`. The first is the smallest change; the third also closes A-3's budget burn.
Each interacts with `_shares(pot, w, 0, 0)`'s no-claimant branch, which is what strands the leg.

---

## 4. F-2 — 🔴 HIGH. THE MULTI-BLOCK CAMPAIGN IS PROFITABLE

§5.4 of the report:

> 🔴 **WHAT IT DOES NOT BOUND: a campaign spanning many blocks gets one budget per block.** That is
> accepted rather than overlooked … at this cap each individual sandwich LOSES money, so repeating it
> multiplies the attacker's loss rather than their profit.

That argument assumes every rung is a **full sandwich** — front-run *and* unwind. It is wrong because an
attacker who **holds the position across blocks pays the round trip once and collects the adverse fill K
times**. And the attacker does not have to wait for a keeper: `distribute()` is permissionless, so they
run the cranks themselves and choose the timing entirely.

### My own ladder — `test_B2`, `taxBps = 0`, `[10000, 0, 0, 0]`, front-run held at 10,000 ppm of depth

| k (blocks) | swapping cranks | cumulative victim, ppm of depth | attacker P&L, ppm of depth |
|---|---|---|---|
| 0 | 0 | 0 | **−198** ← control: the round trip alone loses |
| 1 | 1 | 5,049 | −101 |
| 2 | 2 | **10,123** | **−3** ← break-even |
| 3 | 3 | 15,223 | **+95** |
| 4 | 4 | 20,348 | +194 |
| 6 | 6 | 30,674 | +397 |
| 8 | 8 | 41,102 | +603 |
| 12 | 12 | 62,271 | **+1,028** |

🔴 **The crossover is at a cumulative victim volume of 10,123 ppm — inside the author's own measured
break-even band of 10,000–11,000 ppm.** My instrument and their ladder are measuring the same thing and
they agree. The defect is not in the ladder; it is in what was concluded from it:

> **The break-even is in CUMULATIVE victim volume against ONE displacement. `SWAP_CAP_PPM` bounds only
> PER-BLOCK volume. Two blocks reach break-even; three are profitable. The per-block cap buys the
> attacker a two-block delay and nothing else.**

### The front-run is load-bearing — `test_B4`, k = 12

| front-run, ppm of depth | attacker P&L, ppm of depth | return on the front-run |
|---|---|---|
| 1 | ~0 | **10.2%** |
| 100 | 10 | **10.3%** |
| 2,000 | 206 | **10.3%** |
| 10,000 | 1,028 | **10.2%** |
| 40,000 | 4,051 | **10.1%** |
| 120,000 | −2,079 | −1.7% (the front-run outgrows the pot) |

The return is **flat at ~10% of committed capital across a 40,000× range of front-run size**. That
linearity is the signature of a real sandwich — profit scaling with capital committed — not of a fixed
arbitrage. Twelve Arc blocks.

### It is bounded by the launch's own accumulated revenue — `test_B3`, k = 48

| pot, ppm of depth | cumulative victim, ppm | attacker P&L, ppm of depth | attacker's share of the pot |
|---|---|---|---|
| 5,000 | 4,499 | −111 | −2.2% |
| 20,000 | 17,999 | +149 | +0.75% |
| 50,000 | 44,999 | +681 | +1.36% |
| 100,000 | 89,999 | +1,597 | **+1.60%** |
| 250,000 | 110,931 | +2,037 | +0.81% |
| 500,000 | 110,931 | +2,037 | +0.41% |

**Precondition: the splitter must be holding ≳2% of pool depth in unprocessed revenue.** Below that the
campaign loses. That is the honest bound on the attack and it is a real one — but it is a precondition an
attacker simply waits for, and F-1's jam is a way to *manufacture* a large unprocessed pot.

### Where this leaves the cap

`SWAP_CAP_PPM = 5,000` is correctly *derived* and correctly *implemented* — per-block, in ppm of depth,
scaling the whole crank (I re-verified the per-block property independently; `test_V7` is a good test).
It bounds the wrong quantity. A cap on cumulative volume per displacement, or a lower per-block cap
combined with something that makes the displacement decay (a TWAP-referenced sizing, a minimum-out
bound), is the shape that would bound the attacker's actual axis. **Not designed here, and no fix
applied.**

---

## 5. F-3 — 🟠 THE PER-CRANK PAYOUT IS NOT BOUNDED AGAINST A MANIPULATED SPOT

`test_H1`, allocation `[3000, 2000, 3000, 2000]`, `RewardMode.QUOTE`, same launch cranked twice from a
snapshot — once clean, once after a 200 USDC buy in the same block:

```
clean creator quote6 : 6,410,332      moved creator quote6 : 8,653,394
clean dividend quote6: 6,410,332      moved dividend quote6: 8,653,394
clean burn token18   : 1,354,007,...  moved burn token18   : 1,599,546,...
creator absolute shift: 349,913 ppm  (35.0%)
```

**Both halves matter.** The *within-pot ratio* creator:dividend is 3000:3000 and comes out **exactly
1:1 in both runs** — the property the design claims does hold, and I confirm it on a non-degenerate
allocation, which `test_V4` does not (F-4). But the **absolute value each bucket receives moved 35%**,
because the netting swap converts the whole token leg at the manipulated price.

§7 item 1 discloses this as "exact only up to the netting swap's slippage … the swap pays the pool's own
1% fee and moves the price against itself." **35% is not slippage and it is not the 1% pool fee.** It is
the leg being converted at a price an attacker chose. This is F-2 seen from the victim's side, and the
creator-facing copy the report asks for should say so in those terms.

---

## 6. THE LOCKER — EVERYTHING THE PROMPT ASKED, AND IT HELD

The prompt named this the single most important thing to attack. It held under every probe I built.

### 6.1 Who can reach the add-only entry point — `test_D1`

Nine callers, each asserted refused **with the right selector** and with the position *and* its packed
position info unchanged:

| caller | result |
|---|---|
| the Portal | `NotSplitter` |
| the launch's hook | `NotSplitter` |
| the creator | `NotSplitter` |
| the treasury | `NotSplitter` |
| a stranger | `NotSplitter` |
| **the locker itself** | `NotSplitter` |
| the v4 PositionManager | `NotSplitter` |
| a contract impersonating the splitter | `NotSplitter` |
| 🔴 **a second launch's REAL splitter** | `NotSplitter` |

The last row is the one a role-based check would get wrong, and it is the case `test_W7` does not cover.
`splitter` is written once at `initialize` by the Portal and has no setter, so this is a property of
deployment rather than of a rotatable role.

### 6.2 Can any argument reduce it, or move the range — `test_D2`

Called **as the splitter**, funded and approved, across the whole interesting domain:

| `liquidity` argument | outcome | position after | range/info |
|---|---|---|---|
| `0` | refused `NothingToAdd` | unchanged | unchanged |
| `1` | accepted | **+1** | unchanged |
| `type(uint128).max` | returns success, adds nothing (POSM reverted inside, swallowed) | unchanged | unchanged |
| `uint128.max + 1` | same | unchanged | unchanged |
| `1 << 255` | same | unchanged | unchanged |
| `uint256.max − 1` | same | unchanged | unchanged |
| `type(uint256).max` | same | unchanged | unchanged |

`assertGe(now, before)` and `assertEq(info, infoBefore)` on every row. **No argument reduces the position
and none moves its tick bounds or currency composition** — `tokenId` is storage, the action byte and the
`hookData` are bytecode constants, and `INCREASE_LIQUIDITY` carries no ticks.

### 6.3 Reentrancy — `test_D3`, and the result is stronger than "refused"

I installed a hostile contract as the locker's splitter by **repointing the `splitter` storage slot**
(located by scanning, then verified through `locker.splitter()`) and counted callbacks.

```
outer add ok     : yes
reentry attempts : 0      <- the locker hands the splitter NO control at all
```

Both legs of `_forward` are ERC-20 `transfer`s and neither runs the recipient's code, so there is nothing
for `nonReentrant` to refuse. The natspec's claim is correct and now measured.

> 🔴 **Instrument note, recorded because it is the failure this repository keeps catching.** My first
> version used `vm.etch`, which replaces **code** and keeps **storage** — the counters read the
> splitter's slots and printed 7.0e46 attempts. My second version asserted the reentry *must* fire and
> went red, correctly, because it never does. The zero above is only meaningful because the same probe
> is shown reacting to a native push in the same test. A zero from an instrument that never fires is
> worth nothing.

### 6.4 Grief — `test_I2`

60 permissionless cranks, each adding principal, then a harvest:

```
collect gas, first    : 101,104
collect gas, after 60 :  39,904
```

`collect()` got **cheaper**, not more expensive. No dust-add gas exhaustion, no blocked harvest.

### 6.5 The weakened property and the "no rescue" argument — `test_I1`

The position is monotone across ten cranks at a 100% liquidity allocation and grows **9,276 ppm (0.93%)**
over launch size in that window; `withdraw()` and `rescue()` do not exist.

🔴 **This is the real cost of the ruling and it is understated in §6.3.** The frozen locker's "no rescue"
argument was made against a position **fixed at launch**: cardinality bounds the loss because a hook
defect costs one token's *launch liquidity*. With an add-only entry point the trapped amount is no longer
fixed at launch — **it grows monotonically with the launch's entire lifetime fee stream × `liquidityBps`,
and every unit added is unrecoverable by anyone including its owner.** §6.3 says "a splitter that added
dust forever would grow an unrecoverable position"; the honest version is that a *correctly functioning*
splitter grows one, by design, forever. That is a disclosure defect rather than a code defect — the
behaviour is exactly what the client ruled — but the creator-facing copy should carry it.

---

## 7. TOLD VERSUS DELIVERED — THE ROBINHOOD F-2 SHAPE

F-2 on the Robinhood side credited holders 2–3× what was delivered, against a two-value mirror. This
splitter divides four ways, so I compared **every reported number against a balance delta**, on one crank
of a four-way launch (`test_E2`). Not against the contract's own events — against balances.

| bucket | told | delivered | |
|---|---|---|---|
| treasury, quote6 | 154,628 | 154,628 | ✅ |
| treasury, token18 | 124,327,594,312,050,104,802,203 | 124,327,594,312,050,104,802,203 | ✅ |
| creator, quote6 | 1,271,516 | 1,271,516 | ✅ |
| burn (`Burned`) | 332,413,200,232,616,172,066,465 | 332,413,200,232,616,172,066,465 (`0xdEaD`) | ✅ |
| dividend (`DividendFunded`) | 1,271,516 | 1,271,516 (tracker balance) | ✅ |
| principal (`PrincipalDelivered.liquidityAdded`) | 511,375,949,892,670 | 511,375,949,892,670 (position delta) | ✅ |
| `Distributed.quote + carriedQuote` | 1,546,285 | 1,546,285 (unaccounted arrivals) | ✅ |
| `distribute()` return | 1,546,285 | = `Distributed.quote` | ✅ |

**No F-2-class defect on this line.** Every one of the nine matches at the wei.

### Solvency — `test_E1`

The one way this could brick is `accounted* > balance`, which underflows on `distribute()`'s first line
and freezes the fee stream permanently with no owner to unstick it. Driven across 12 cranks with a
creator that **refuses** payment (so the parking path fires), plus capping, plus principal retry:
`balance >= accounted` asserted on **both legs after every crank** — held throughout. Control fires
(5,067,424 quote units actually parked).

### The two places the report is telling you something it has not delivered

- **F-9** — `_fundTracker` emits `DividendFunded` from its `catch` branch, i.e. it reports funded when
  `syncDeposit()` **reverted**. The argument (permissionless, idempotent, so anyone can distribute it
  later) is sound for the deployed tracker, but the event is told-vs-delivered by construction on that
  branch. **Not driven** — n = 0 reachable instances through the Portal.
- **F-8** — `_deliverPrincipal` treats the locker's *reported* residue as received money, clamped only
  by what was offered, and parks it. If the locker's step-3 `_forward` ever failed, the splitter would
  park money it does not hold. That is the C-2 rule — *a delta is an instruction, only a balance is a
  receipt* — which this repo enforces on the swap output (`MS12`) and on the harvest, and does not
  enforce here. **I could not reach it** (`_forward` uses ERC-20 transfers to a fee-exempt splitter with
  a `receive()`) and `test_E1` shows the invariant holding. Defence-in-depth, not an exploit.

---

## 8. THE TREASURY CUT — VERIFIED, AND ITS BOUND

`test_F1`, effective cut = **total value the treasury receives across the whole cascade ÷ value of the
first generation of revenue**, both legs valued at one reference spot, 40 cranks to quiescence:

| liquidity allocation | measured here | report §6.6 |
|---|---|---|
| 0% | **10.061%** | 10.056% |
| 25% | **10.040%** | 10.053% |
| 50% | **10.019%** | 10.033% |
| 75% | **10.002%** ← my minimum | 10.013% |
| 100% | **10.024%** | 10.007% ← their minimum |

**Confirmed:** the cut is not 10.00%; it is 10.0%. The residual is **bounded within 61 ppm** of spec
across the entire allocation axis, and the direction is as reported from 0% to 75% — largest exactly
where the old donate design was exactly right.

**F-10, not confirmed:** the monotonicity. My minimum is at **75%**, not 100%; my 100% figure ticks back
up to 10.024% against their 10.007%. My methodology differs (40 cranks to quiescence, single reference
spot), so this is a discrepancy to reconcile rather than a refutation — but §6.6's third bullet, "smallest
at 100%", does not reproduce here.

### Is the stated cause the actual cause, and can it be inflated?

The stated cause is the netting swap's own 1% pool fee returning through the locked position. Two checks:

- **Consistent with the cause**: the residual tracks swap size. At 0% liquidity the crank must convert
  the whole token leg (largest swap, largest fee, largest residual); at high liquidity the wanted mix is
  close to the arrival mix (smallest swap).
- **Cannot be inflated by timing** — `test_F2`. The identical launch and revenue cranked **400 times**
  instead of 40 gives a **byte-identical result**: `cut ppm 100,610` both. The cascade reaches
  quiescence; fragmenting the crank does not compound the residual.

🔴 **But the honest answer to "can anyone inflate it deliberately" is YES, and it is F-1.** Under honest
operation the treasury's cut is bounded at 10.00–10.06%. Under the F-1 jam it reached **91.99% of the
token leg in 24 blocks** and converges to 100%. The bound in this section is a bound on the *arithmetic*,
not on the *treasury's take*.

---

## 9. SPOT → ALLOCATION: THE TRANSITIVE PATH, AND WHY IT CANCELS

The prompt asked for any path, direct or transitive, by which a spot-derived quantity reaches an
allocation. **There is one, and `_allocate`'s signature does not exclude it:**

```
_readPool:   c.sqrtPriceX96 <- stateView.getSlot0()
_weights:    qs       = ArgusV4Liquidity.quoteShareBps(c.sqrtPriceX96, sqrtLower, sqrtUpper, ...)
             liqQuote = liq * qs / BPS
             c.wQuote = creatorBps + divQuoteBps + liqQuote          <- SPOT-DERIVED
_allocate:   _shares(c.potQuote6, creatorBps, c.divQuoteBps, c.wQuote)
             named = pot * creatorBps / wQuote                       <- SPOT IN THE DENOMINATOR
```

`_allocate` takes no `sqrtPriceX96` **argument**, but it consumes `c.wQuote`, which is a function of
spot. The signature is not the property.

**The property survives anyway, because the same spot sizes the swap:** the netting makes `potQuote ≈
value × wQuote / BPS`, and `_allocate` then pays `creatorBps / wQuote` of it, so `wQuote` cancels and the
creator receives `creatorBps / BPS` of value. `test_H1` confirms the cancellation on a non-degenerate
allocation — creator:dividend is exactly 1:1 clean and manipulated.

**The cancellation has exactly one leg, and it is missing precisely when the swap does not happen.** On a
`NettingSwapFailed` crank the sizing half is absent and the weight half still applies — which is the
arithmetic behind F-1's misallocation on four-way launches (`test_A2`, 27.7%). The report discloses the
symptom in §7 item 3 ("that crank's cross-currency split is wrong and only the log says so"); what it does
not say is that **a stranger chooses when that happens**.

---

## 10. THE NEW TESTS, ATTACKED

Six of the ten instrument defects this rework caught were in tests it had just written. Three more:

### F-4 — `test_V4` is arithmetically degenerate, and it asserts against the contract's own report

Two independent problems in the test the report leans on as "🔴 THE PROOF".

**(a) The allocation is degenerate.** It runs `[5000, 5000, 0, 0]` under `RewardMode.NONE`. Asserted from
the contract's own getters in `test_H1`: `dividendBps == 0`, `liquidityBps == 0`, `rewardTracker ==
address(0)`. Therefore `wQuote == creatorBps` and `wToken == burnBps` **exactly**, each pot has exactly
one claimant, and `_shares(pot, w, 0, w)` returns `named = pot * w / w = pot`. **The assertion
`creatorGot == potQuote` is `pot·w/w == pot`, which holds for any `w` — including a wrong one.** A weight
error cannot make this test go red.

**(b) The "realised pot" is reconstructed from the splitter's own events**, using the same arithmetic the
contract uses:

```solidity
(q, t, , ) = abi.decode(<Distributed>.data, ...);
potQuote = q - q * TREASURY_BPS / 10_000;         // the contract's own line, re-implemented
(, selling, amountIn, amountOut) = _readNetted(logs, splitter);
if (selling) { potToken -= amountIn; potQuote += amountOut; } ...
```

So V4 compares payouts against numbers the contract reported, not against balances. It cannot detect a
defect in `_net` — which is the function the spot price actually enters, and the one V4 exists to clear.
This is the C-2 rule applied to a test, and it is the same shape as `test_V6`'s literal-3 defect that the
mutation harness caught.

**Replacement measured (`test_H1`):** the property is re-run on `[3000, 2000, 3000, 2000]` with a live
tracker, against **balance deltas**, and it **holds** — creator:dividend exactly 1:1 clean and
manipulated, with a control proving the manipulation moved the absolute amounts 35%.

### F-5 — the ladder that chose the shipped constant has no assertions

`grep -c "assert" test/fork/ArgusV4HookedSandwich.t.sol` → **0**. `test_S1`, `test_S2` and `test_S3` only
`emit log_named_*`. Three consequences:

- The shipped `SWAP_CAP_PPM` is derived by a human reading logs. **Nothing goes red if the break-even
  moves** — under a different pool shape, fee tier, or v4 version.
- `_rungRow` initialises `best = type(int256).min`; when every front size in a row is unexecutable it
  prints that value as a P&L. A row that measured nothing is not visually distinct from one that did.
- `test_S3`, labelled "THE CONTROL FOR THE LADDER ITSELF … the break-even must move OUT", asserts
  nothing either. It is a print, not a control.

`test_R14` asserts `swapCapPpm() == 5_000`. That pins the **number**, not its **correctness** — it goes red
if someone edits the constant, never if the constant is wrong.

**Coverage gap in the mutation set, same area:** 31 mutants, and none of them targets the per-block reset
(`if (block.number != _swapBlock)`), the `c.liquidity == 0` early return, the residue clamp in
`_deliverPrincipal`, or `SWAP_LIMIT_PPM`/`_limit`. `MS9` deletes the cap wholesale; nothing converts it
from per-block to per-call — which is the exact distinction §5.4 rests on. (`test_V7` **does** drive the
per-block property properly and I re-verified it independently; it simply has no mutant.)

### F-7 — `prove-frozen-bytecode.sh` fails its own control on the commit it certifies

Run from `3ab6929`:

```
IDENTICAL  ArgusV4TaxHook   ba747ce3ff55c0eeec5b   (vs HEAD - the audited seam)
  CONTROL FAILED: the splitter hashes the SAME as HEAD. Nothing was reworked, or the check is blind.
exit 1
```

Its hook half compares against `HEAD`, so once `HEAD` *is* the rework commit, the splitter control
compares the splitter to itself and the script exits non-zero. It only works from a branch whose `HEAD`
predates the rework. Its ten-frozen half (against `origin/arc-chain`) is sound and agrees with my
independent build exactly.

Second, structural: it hashes the **current** side's `out/*.json` **without building it**. Per §1.3 I
measured that `out/` can hold a mutant artifact after a source restore with `git status` clean. That makes
this script the one consumer in the repo actually exposed to the poisoned-artifact window — in the
false-**alarm** direction for a poisoned hook, and in the false-**pass** direction for an edited-but-unbuilt
source. One `forge build` at the top fixes both.

---

## 11. F-6 — THE BRANCH WHERE THE CAP DOES NOT APPLY

```solidity
if (amountIn == 0 || c.liquidity == 0) return (false, amountIn);   // no cap, no budget spent
...
if (depth == 0)                        return (false, amountIn);   // same
```

The report states the manipulation bound is "`SWAP_CAP_PPM` and nothing else". It has an unstated
precondition: **non-zero in-range liquidity**. Both reachable:

- `test_G1` — after a large dump the price reaches `tick −887272` (`MIN_TICK`), in-range liquidity **0**,
  and a crank runs with the budget **unchanged at 5,000 → 5,000**, i.e. `_applyCap` took the early return.
- `test_G2` — the realistic sub-case: price parked at `tick −405800` against `tickStart −405400`, i.e.
  *below the single-sided range with the range still above it and the pool alive*. In-range liquidity **0**,
  budget **5,000 → 5,000**.

🔴 **I could not make it move value.** In both states the netting `amountIn` came out **0**: `SWAP_LIMIT_PPM
= 20,000` confines the swap to ±2% of `sqrtP`, which in these states is a band containing no liquidity, so
there is nothing to trade against. **Reported as a gap between the stated invariant and the code, not as an
exploit.** The belt the report says "bounds the wrong thing on purpose" is, in this one branch, the only
thing bounding anything — which is worth knowing given §11 records that the belt has never been observed
to bind.

---

## 12. WHAT I DID NOT MEASURE

- **A remediation for anything.** No contract was changed; every finding is a proof, not a fix. The
  remediation directions in §3 and §4 are sketches and were not built or tested.
- **F-1 and F-2 against a keeper that competes.** I modelled the attacker cranking. I did not model an
  honest keeper racing them for the same block, or an ordering policy other than "the attacker's tx lands
  first". F-1's `test_A3` shows the defender loses the block once the jam lands; it does not measure who
  wins the ordering.
- **Gas cost of F-2.** I measured F-1's jam at 165,066 gas. I did not price the campaign's k cranks, or
  Arc's gas market, so §4's returns are gross of the attacker's gas.
- **F-2's pot from real revenue.** The campaign's pot is `deal`-ed to the splitter. That is behaviourally
  identical (the splitter's revenue detection is `balanceOf − accounted`), but it is not a pot that was
  earned, so the ≥2% precondition in `test_B3` is stated against pool depth and not against a measured
  launch's real accrual rate.
- **One pool, one pin, one fee tier.** Everything is Arc 5042 at pin 19,370,000, the 1% tier, one tick
  spacing. I did not sweep pool shape, and — like the original ladder — I did not test a pool with a large
  third-party position straddling the active tick.
- **C-24 applies to every quote figure here.** The `0x3600` native-move primitive is a shim under fork.
  Notably this includes `test_D3`'s result that the locker hands the splitter no callback: **if the real
  `0x3600` precompile's `transfer` does invoke the recipient, that measurement does not carry.** The
  `nonReentrant` guard would still refuse the reentrant add, so the conclusion likely survives — but by a
  different argument than the one I measured.
- **F-8 and F-9 were not driven**, for the reasons given in §7. Both are reasoned from the source.
- **The `TRACKER_ASSET_UNKNOWN` branch**, unchanged from the report's own disclosure: n = 0 reachable
  instances.
- **`ArgusV4HookedPortal`** beyond what a launch needs, and **`ArgusV4TaxHook`** beyond confirming its
  bytecode is frozen. Both out of scope per the brief.

---

## 13. REPRODUCE

```bash
git checkout audit/v4-hooked-split-locker           # 3ab6929 + this file + the audit tests
export ARC_RPC_URL=https://rpc.arc-scan.org

# baselines
forge test --no-match-path 'test/fork/*'            # 576
forge test --match-path 'test/fork/*'               # 481 (462 pre-existing + 19 audit)
make verify                                         # exit 0, TOTAL VIOLATIONS: 0
node tools/hooked-line/prove-hooked-mutants.mjs     # 31/31
bash tools/hooked-line/prove-restore-safety.sh      # run BEFORE the mutants

# the findings
forge test --match-contract AuditNettingSuppressionTest -vv    # F-1
forge test --match-contract AuditMultiBlockCampaignTest  -vv   # F-2
forge test --match-contract AuditNewTestsTest            -vv   # F-3, F-4
forge test --match-contract AuditAddOnlyTest             -vv   # §6
forge test --match-contract AuditToldVsDeliveredTest     -vv   # §7
forge test --match-contract AuditTreasuryCutTest         -vv   # §8, F-10
forge test --match-contract AuditUncappedBranchTest      -vv   # F-6
forge test --match-contract AuditLockerGrowthTest        -vv   # §6.4, §6.5
```

Bytecode identity (independent of the repo's own script):
`tools/hooked-splitter/audit-frozen-bytecode.sh` — three worktrees, own `out/` each, two positive controls.

**Files added by this audit:** `contracts-ark/AUDIT_V4_HOOKED_SPLIT_LOCKER.md`,
`contracts-ark/test/fork/AuditV4SplitLocker.t.sol`. **No `src/` file was touched.**
