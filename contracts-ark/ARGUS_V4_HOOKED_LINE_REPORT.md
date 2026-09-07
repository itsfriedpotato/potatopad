# Argus on Uniswap v4 — THE HOOKED LAUNCH LINE

**Status:** BUILD ROUND COMPLETE. Committed, not pushed. No PR. An independent adversarial audit follows in a different clone.
**Branch:** `feat/v4-hooked-line`, cut from `arc-chain` at **`637207a`** after `git fetch origin`.
**Chain:** Arc mainnet, chain id **5042**. Fork pin **19,370,000**.
**Date:** 2026-09-06

Four new contracts under `src/`, 88 new tests, 24 mutants, nothing broadcast on any network.

---

## 0. WHAT WAS NOT TOUCHED, PROVEN RATHER THAN PROMISED

`ArgusV4Portal`, `ArgusV4FeeLocker`, `ArgusV4LaunchToken`, `ArgusV4RewardTracker` and
`ArgusV4LaunchConfig` ship on 8 September and their deploy PR is open as #9. Nothing here edits
them, and that is not asserted from a diff alone.

A clean worktree was checked out at `origin/arc-chain`, built with the same `lib/` and the same
`remappings.txt`, and **every pre-existing contract's creation bytecode was hashed on both sides**:

```
IDENTICAL  ArgusV4Portal          d1ae7832afae53571ad2
IDENTICAL  ArgusV4FeeLocker       aded4b59131a6adc9915
IDENTICAL  ArgusV4LaunchToken     428b8aa86fd265550a0e
IDENTICAL  ArgusV4RewardTracker   00a2a10be2caeb6db8e9
IDENTICAL  ArgusV4LaunchConfig    aaaf3bc35d8b7d20ad90
IDENTICAL  ArgusTaxToken          ab9a0a1db6c690a6e9cd
IDENTICAL  ArgusPortal            a6fb863cf809bb7a9ee1
IDENTICAL  ArgusTaxProcessor      236042e596d4654d8771
IDENTICAL  ArgusDividendTracker   5509a98b02f0e23f0db1
IDENTICAL  ArgusFeeLocker         eed954b52027c8dea6ed
```

All ten, byte-identical. `git diff origin/arc-chain -- contracts-ark/src/` is empty; the only `src/`
changes are four added files. `foundry.toml` is untouched, which matters more than it looks: turning
`via_ir` on would change the compiled bytecode of all ten, and two contracts here were restructured
to fit the 0.8.24 stack limit rather than reach for that switch.

---

## 1. THE DECISION, BEFORE ANY IMPLEMENTATION

### 1.1 One shared hook, or a hook mined per launch?

# **PER LAUNCH.**

`SPIKE_HOOK_CARDINALITY.md` Q2 reported both columns and deliberately picked neither. It also
established that **cost does not decide it**, and this run re-measured that on its own code rather
than quoting it:

| | measured here |
|---|---|
| CREATE2 of the mined hook, isolated | **704,367 gas** |
| a whole hooked `launch()` | **2,397,761 gas** |
| the same launch through the FROZEN unhooked v4 Portal, same run, same supply and FDV | **1,158,996 gas** |
| Arc block `gasLimit`, re-read live | **30,000,000** |

A hooked launch is **7.99% of one Arc block**. The hook's own deployment is **704,367 gas — 2.3% of
a block**, once, paid by the creator, at launch. Mining is off-chain and is reported in tries, never
added to a gas figure: over n = 8, **min 1,961 · mean 19,245 · max 35,983**, consistent with the
theoretical mean of 16,384 for a 14-bit target and not powerful enough to distinguish 13,206 from
16,384 (the same honest limit Q2's X-2 recorded).

So the decision is **blast radius**, exactly as the spike framed it.

**What a shared hook costs, and none of it is speculative — Q2 measured all of it:**

- a mapping entry per pool, a registrar, and a rule for who that registrar is and whether it can
  ever change — i.e. **mutable state deciding where money goes**, on a line whose entire product
  claim is that nothing can influence a launched token's tax;
- **+824 gas warm and +2,824 cold on every swap, forever**, paid by every trader of every token;
- a pool naming the shared hook but not registered is **UNTRADEABLE** (Q2.4, decoded to
  `ERC20InvalidReceiver(0x0)` inside a nested `WrappedError`) — a denial-of-service surface the
  immutable model does not have at all, and one that C-8 makes permissionlessly reachable because
  anyone may create a pool naming any hook;
- and **one defect breaks every token the line ever launched, permanently.**

That last clause is what settles it, and it is not rhetoric. Q1 drove five routes to relocate a
locked principal out of a broken hook's pool and got five reverts; `AUDIT_HOOK_PERMANENCE.md` drove
**twenty-one**, including `permitForAll`, `modifyLiquiditiesWithoutUnlock` from inside the
attacker's own unlock, `multicall`, `BURN_POSITION`, `subscribe`, and a maximally-permissioned hook
reaching for the locker's slot from inside its own pool's callback — **and found no sixth.** The
same position slot is full under hook A and empty under hook B. A corrected hook is a different
pool with no liquidity in it.

**So: one defect, one token. That is what is being bought, and here is what is being paid for it —
stated plainly because the client asked for it plainly.**

**WHAT I AM ACCEPTING BY CHOOSING PER-LAUNCH:**

1. **704,367 gas per launch, forever.** It is 2.3% of a block and it is real money at scale.
2. **The front end must mine, and it becomes a launch dependency.** ~19,000 keccak pairs, single-digit
   milliseconds in JS, but it is a new thing that can be wrong. §3.3 says exactly what it has to
   compute, and all three inputs are `view` functions on the Portal so a miner never reconstructs
   them.
3. **A mis-mined salt is a reverted launch.** Loud, cheap, retryable — and deliberately so: the hook's
   own constructor refuses to exist at a wrong address, so the failure lands at CREATE2 rather than
   at `initialize`, which is where C-5 says it would otherwise land.
4. **N hooks on chain instead of one.** More addresses for an indexer and a verifier to track, and no
   single contract a reviewer can point at and call "the Argus hook".
5. **Each hook is audited only as a class, not individually.** They differ only in constructor
   arguments and the address, but nobody re-audits per launch.

**WHAT I WOULD BE ACCEPTING BY CHOOSING SHARED, and did not:** that a single defect in one contract
makes every Argus hooked token untradeable in both directions with its principal stuck, with no
migration, no upgrade and no governance — because Q1 and the audit between them establish there is
no sequence. Against that, 704,367 gas is not a close call.

### 1.2 The one place the two decisions meet

Cardinality is also what makes the tax *renounceable in the structural sense the client asked for*.
A per-launch hook is deployed by **CREATE2, not cloned**, so its configuration can live in
`immutable`s — in the hook's own runtime code, unwritable by anybody at any price. `ArgusTaxToken`'s
header records the opposite rule for a clone target ("Nothing here is `immutable`", because an
immutable lives in the implementation's code and every clone would read the same value). Both are
right; they are different deployment models. A shared hook would have had to keep the rate in
storage, and storage has a writer.

---

## 2. THE COMPOSITION SURVEY

The client's ruling of 2026-09-05 is that the hooked line gets its own Portal, its own locker and
its own audit. That leaves the question of what else could be reused **by composition**, and the
answer is more than expected. Each row says why.

### 2.1 REUSED, UNCHANGED, AS THE SAME COMPILED BYTECODE

| Contract | Why it fits |
|---|---|
| **`ArgusV4LaunchToken`** | It is already a **taxless** token — the tax was deliberately deleted from it, not disabled, because a transfer tax cannot survive v4 (a trader takes the output as an ERC-6909 claim, no `transfer` happens, `_update` never runs). That is exactly the token a hooked line wants: the fee moves to the pool and the token keeps the reward-share feed. Its `initialize` seam takes an `address[] extraExempt`, which is enough to exempt the hook, the splitter and the new locker with no signature change. **Used as this line's `tokenImpl` verbatim.** |
| **`ArgusV4RewardTracker`** | Per-launch, one payout asset, `syncDeposit()` permissionless and idempotent. The splitter transfers and syncs — never `deposit` — so **no allowance is ever armed** and there is no standing spend authority to reason about. The minimum-holding floor and its `MAX_MINIMUM_SHARE_BPS = 10` cap come along unchanged. |
| **`ArgusV4LaunchConfig`** | Carries the reward mode and the dust floor, keyed by the creator. The hooked line's extra per-launch config (tax rate, four-way slider) rides the **new** Portal's own `launch` parameters, which are not constrained by any frozen seam — so the registry needs nothing added. A creator's config is shared across both lines, which is the wanted behaviour. |
| **`ArgusUnits`, `ArgusTypes`, `TickMath`** | Libraries. `ArgusUnits` in particular is load-bearing: it is the one place that knows Arc's quote asset is the same balance at two decimal scales, and both lines going through it is what stops them drifting. |
| **`V4PoolKey`, `IV4PositionManager`** | Imported from `ArgusV4FeeLocker.sol` rather than re-declared, so there is **one** definition of v4's pool identity in this repo and no chance of a field-order drift between the two lines. Importing does not change the frozen contract's bytecode — proven in §0. |

### 2.2 COULD NOT BE REUSED, AND WHY FOR EACH

| Contract | The blocker, precisely |
|---|---|
| **`ArgusV4Portal`** | `HOOKS` is a `public constant address(0)`, asserted in the constructor **and again on every launch**, and `poolIdFor` is a `pure` function with `hooks: HOOKS` baked into the hash. **A hooked pool is not reachable from it by any argument.** |
| **`ArgusV4FeeLocker`** | `bindPosition` reverts `HookedPoolNotSupported(address)` on any position whose pool names a hook. That refusal is deliberate and its natspec says so at length — it is the condition under which "no rescue" was argued safe. §7 re-decides that question from scratch, which is what that contract demands and what it says must not be done by editing the check. |
| **`ArgusTaxProcessor`** | The v3 splitter. Its burn path **swaps** quote for token through an `IUniswapV3Pool`, and its whole shape assumes a single quote-denominated pot arriving from `swapBack()`. Neither survives: there is no swap anywhere on this line, and revenue arrives in two currencies. |
| **`ArgusDividendTracker`** | Superseded by `ArgusV4RewardTracker` on the v4 side already. |

### 2.3 THE ONE PLACE DUPLICATION WAS UNAVOIDABLE, AND HOW IT IS HELD HONEST

`_liquidityForWholeSupply`, `_sqrtPriceX96FromFdv` and `_alignToSpacing` are `internal`/`private` on
the frozen Portal. They cannot be called from outside it, and extracting them into a library would
mean **editing an audited contract with an open deploy PR**. They are duplicated verbatim, comments
included.

Duplication is a drift hazard, so the drift is **measured, not promised**. `HookedMathParityTest`
drives `ArgusV4PortalHarness` — which exposes the FROZEN Portal's own internals — beside
`ArgusV4HookedPortalHarness`, over the same inputs including two 512-run fuzzes, and asserts they
agree. A test carrying a third copy of the arithmetic would share its blind spot and stay green
through a mutation of either body; two independently-compiled bodies compared against each other
cannot. `test_M4` closes it end to end: **a launch of the same supply and FDV through each Portal
opens at the same tick.**

`test_M3` is the control, and it caught its own first fixture: tick 301 rounds to 400 at spacing 200
*and* at spacing 400, so the original "these two differ" assertion was vacuous and went red.

---

## 3. THE ARCHITECTURE

### 3.1 Four contracts

| | |
|---|---|
| **`ArgusV4TaxHook`** | Per launch, CREATE2 at a mined `0x2044` address. `beforeInitialize` binds the one pool it will ever serve; `afterSwap` takes the tax as a real delta and `take`s it straight to the splitter inside the swap frame. **3,346 bytes of runtime.** No owner, no setters, no storage anybody can write after the one-shot bind. |
| **`ArgusV4HookedSplitter`** | Per launch, an EIP-1167 clone at a **deterministic** address. Receives BOTH revenue streams, applies ONE creator allocation to both, pays four buckets. **8,895 bytes** of implementation, 45 per clone. |
| **`ArgusV4HookedLocker`** | Per launch, a clone. `ArgusV4FeeLocker`'s absence set with its one refusal inverted and its payout surface removed. **TWELVE external functions against the frozen v4 locker's thirteen** — and, more to the point, its **value-moving** surface is ONE function where the frozen one has two. The one place the hooked line is *simpler*. |
| **`ArgusV4HookedPortal`** | One deployment. `ArgusV4Portal` re-derived for a hooked pool. **21,200 bytes.** |

### 3.2 Why the hook and the splitter are two contracts, and why that was a reversal

The plan was to merge them. **The liquidity bucket killed it.**

Paying the liquidity bucket means `PoolManager.donate`, which is `onlyWhenUnlocked`, which means
holding `PoolManager.unlock`. C-7's violation list for a **hook** is exactly `unlock`, `swap`,
`modifyLiquidity` and `donate` — because `Hooks.beforeSwap`, `afterSwap` and `afterModifyLiquidity`
each open with `if (msg.sender == address(self)) return (…, ZERO_DELTA)`, so a hook that can reach
the PoolManager on its own behalf is one obliging code path away from a **permanent, public fee
exemption**. The measured version: the same prototype hook charged `6681943857628911812001` on an
ordinary swap and **exactly zero** through its own `swapFor`.

Splitting them means the hook's entire PoolManager surface is one `take` — which C-7's own text
classifies as legitimate settlement — and the unlock lives on a contract that is not a hook, to
which C-7 does not apply at all.

### 3.3 The deploy order is forced, and every edge is a real dependency

Five contracts, one transaction:

1. **SPLITTER**, `Clones.cloneDeterministic`. It must exist first because the hook takes it as a
   constructor argument, and it must be deterministic because that argument is inside the init code
   the caller mined against.
   🔴 **Its salt derives from the TOKEN salt, never from the hook salt.** Deriving it from `hookSalt`
   would move the splitter every time the miner tried a new hook salt, which moves the hook's init
   code, which moves the address being mined for. That is a fixed point, not a search — it would be
   unminable.
2. **HOOK**, CREATE2 at the mined address, naming the splitter.
3. **LOCKER**, a clone, naming the hook and the splitter.
4. **TOKEN**, a clone at a ground salt, exempting all three.
5. **SPLITTER.initialize**, last, because it reads the token's reward tracker — which
   `ArgusV4LaunchToken.initialize` clones in step 4.

Only then is the pool opened, and `beforeInitialize` binds it in the same call.

**What a front end must compute, and it never reconstructs any of it:**

```
splitter = portal.predictSplitter(creator, salt)
hash     = portal.hookInitCodeHash(splitter, taxBps)
find hookSalt such that CREATE2(portal, portal.hookCreate2Salt(creator, hookSalt), hash)
    has low 14 bits == 0x2044
verify   = portal.predictHook(creator, salt, hookSalt, taxBps)  -> (hook, mask, valid)
```

All four are `view` functions **on the Portal**. A miner that rebuilt the preimage itself would be
mining against its own copy of the hook's constructor arguments and would produce a salt the Portal
rejects for a reason no error message could explain. The test suite's own miner computes the
preimage inline for speed and is then **required to agree with `predictHook`** — `_launchWith`
asserts it on every launch in the file, so a drift is a red test.

🔴 **The CREATE2 salt mixes in `msg.sender`, and that is an anti-front-running measure rather than a
convenience.** A raw caller salt is visible in the mempool and CREATE2 to an occupied address fails,
so an observer could deploy the identical hook at the identical address first and every retry would
fail identically. The same defence `ArgusV4Portal._grindSalt` already applies to the token address.

### 3.4 The salt grind's second predicate is now unreachable, and it stays

`_grindSalt` loops until it finds a token address that is both uncontested and whose pool does not
already exist. On this line the pool half cannot fail: the `PoolId` contains the hook, and the hook
was CREATE2'd seconds earlier at an address nothing else can occupy. The check is kept — it costs one
`getSlot0` per try, and a launch that inherited an opening price a stranger chose is the failure it
exists to prevent.

---

## 4. THE FEE COMPOSITION

### 4.1 Two things, two paths, and the distinction is the product

- **The pool keeps a standard 1% LP fee.** It accrues to whoever provides liquidity and **is expected
  to be shared with any third party who adds some.** That is not a leak; it is what an LP fee is for.
  Same tier and spacing as the hookless line, deliberately: a launch here is economically
  indistinguishable to a router or an aggregator from what Argus already does.
- **The tax is 0–9% on top, taken by the hook** as a delta inside `PoolManager.swap`, **before any
  liquidity accounting.** A stranger who LPs into the pool earns a share of the 1% and **exactly none
  of the tax.** §5 proves it.

### 4.2 The tax itself, against the spec, item by item

| Spec | How it is enforced |
|---|---|
| ONE rate, buys and sells alike | One `immutable taxBps`. There is no `buyTaxBps`/`sellTaxBps` and no direction branch in the fee maths at all. |
| NO change after launch | `immutable`, in the hook's own runtime code. `test_W3` sweeps 32 storage slots and asserts the rate is **not in storage**, so there is nothing a write could reach. |
| NO expiry | There is no timestamp anywhere in the hook. |
| RENOUNCED, no owner | `test_W2` enumerates the compiled ABI of all three per-launch contracts and asserts **not one function begins `set`, `update`, `reduce` or `renounce`** — with a control against `ArgusV4LaunchConfig`, which has one, so the matcher is demonstrably not blind. |
| 0–9% | `MAX_TAX_BPS = 900`, enforced in the hook's constructor **and** at the Portal. |

### 4.3 The split: one slider, both streams

`treasuryBps = 1000` comes off the top of **both streams and both currencies**; the creator's four
buckets split the remainder. That is `ArgusTaxProcessor._intake`'s shape, so "the treasury takes 10%"
means the same thing on all three Argus lines.

The splitter never has to attribute its balance between the two streams, because the split is
identical for both — which is the client's specification read as a simplification rather than as a
constraint. Per-stream reporting is reconstructed off chain from `TaxTaken` (hook) and
`FeesCollected` (locker). Neither contract pays for a running total in storage: two warm SSTOREs on
**every swap forever** is ~5,800 gas, about +11% on the measured 54,673-gas warm swap, to compute a
number nothing on chain consumes.

### 4.4 🔴 TWO CURRENCIES, AND TWO CELLS OF THE GRID HAVE NO NATIVE MEANING

C-10: with `afterSwap` alone the trade direction chooses the fee currency, so revenue arrives in both
the launched token (18dp) and the `0x3600` quote view (6dp). The LP-fee stream is two-currency for
the same reason. **The allocation is applied to each currency independently and there is no swap
anywhere in this line** — the v3 `swapBack()` crank leaked ~1.5% of gross and turned every sweep into
a market sell into the token's own pool.

Four buckets against two currencies is eight cells. **Six are native:**

| bucket | token leg (18dp) | quote leg (6dp) |
|---|---|---|
| treasury | transfer | native push |
| creator | transfer | native push |
| burn | transfer to `0x…dEaD` | 🔴 **no native meaning** |
| dividend | tracker, if `IN_KIND` | tracker, if `QUOTE` |
| liquidity | donate | donate |

**The two that are not, and what happens to them:**

- **BURN, QUOTE LEG.** Burning the quote asset means sending USDC to `0x…dEaD`. On Arc the quote
  asset **is** the gas token, so that is incinerating money for nobody's benefit — a creator who
  allocates to "burn" is buying deflation of *their* token, not the destruction of a stablecoin.
  Refused.
- **DIVIDEND, IN THE CURRENCY THE TRACKER CANNOT PAY.** A tracker has one `payoutAsset` and one
  accumulator. The other currency cannot reach holders through it and would be stranded.

**Both are routed to the LIQUIDITY bucket, by a constant rule, and every reroute emits
`ReroutedToLiquidity(currency, amount, reason)` so it is auditable from logs.** `donate` is the only
destination unconditionally valid in both currencies with no configuration, no tracker and no mode,
which is the property a fallback sink needs. The alternative considered and rejected was
renormalising the remaining buckets per currency: variable denominator, a zero-denominator edge at
100% burn, and it makes "60% means 60%" false in a way that changes with the creator's *other*
choices. A constant rule is one sentence in the creator guide.

🔴 **THIS IS WHERE THE MODEL IS NOT LITERALLY "60% OF EVERYTHING", AND IT IS DISCLOSED RATHER THAN
DESIGNED AWAY.** A `QUOTE`-mode creator's dividend allocation reaches holders only out of the quote
leg; the token leg's share of it deepens the pool instead. Both halves are driven:
`test_Q3` (QUOTE mode: the **token** leg reroutes, the quote leg reaches the tracker) and `test_Q4`
(IN_KIND: the mirror image — the **quote** leg reroutes). The measured split of revenue between the
two legs on the sampled flow is in §9.

---

## 5. 🔴 THE NON-DILUTION PROOF, BOTH HALVES

The client's brief is explicit that half a proof is not one: *"a test that only shows they get none
of the tax has not shown the LP fee still works."*

`HookedNonDilutionTest` puts a **real third-party position** — held directly in the PoolManager, so
its slot is unambiguously its own — across spot in a launched pool, and measures both halves.

### HALF ONE — the 1% still works (`test_N1`)

The stranger harvests a **non-zero** fee, and it is the right *size*: their share of the 1% is their
share of the in-range liquidity, asserted to within 2% of the pro-rata figure. The locked position
earns the rest of the same 1%.

### HALF TWO — and none of the tax (`test_N2`)

Two launches, **identical in every way the fee maths can see** — same supply, same FDV, same priming,
same stranger liquidity, same swap — differing only in the tax rate. The comparability is asserted,
not assumed:

```
stranger LP liquidity (both scenes)  5000000000000000    5000000000000000
pool liquidity        (both scenes)  1580037795897358225 1580037795897358225

stranger earned at    0 bps tax      632
stranger earned at  900 bps tax      632          <- IDENTICAL

tax collected at      0 bps          0
tax collected at    900 bps          634716589003939908057511
```

**The stranger earns the same at a 9% tax as at a 0% tax.** If any part of the tax reached liquidity,
a 900-bps launch would pay its LPs more than a 0-bps one. It does not, to the unit.

Both controls fire in the same run: the 900-bps launch really collected a tax, and the 0-bps launch
really collected none — so the equality is a statement about the tax rather than about a pool where
nothing happened.

⚠️ **The absolute magnitude is small** — 632 units of the 6dp quote view, i.e. $0.000632, on a pool
this test created and primed. The finding is the **equality**, not the size, and the size is stated
so nobody quotes it as a yield.

### From the other side (`test_N3`)

Adding liquidity does not reduce what the tax collects. On a bare pool and on an LPed pool the tax is
**exactly 900 bps of gross** in both cases (`assertEq`, not approximate). The absolute amounts differ
— a deeper pool returns more token for the same quote — so the comparable quantity is the rate.

### Why it works, mechanically

C-6: `Hooks.afterSwap` does `swapDelta = swapDelta - hookDelta` **inside `swap()`**. The tax is
subtracted from the swapper's delta before liquidity accounting and before any redemption choice
exists. `test_S1` re-measures the consequence the client named as this line's whole reason for
existing: **a claim-settled swap pays the identical tax to the wei**, and `test_S2` proves the claim
route really is claim-settled by scanning the transaction's logs and finding **zero** ERC-20
transfers of the launched token to the taker — while the same scanner finds the hook's own take, so
it is demonstrably not blind.

---

## 6. 🔴 THE 1% EDGE, STATED THE WAY A CREATOR WILL READ IT

**A TOTAL OF 1% MEANS NO TAX AT ALL.**

The product says "1% minimum, 10% maximum total". A creator reads "minimum 1%" as *"there is always
at least 1% of tax"* and **there is not**. The 1% floor is the **pool's own LP fee**, which is shared
with every liquidity provider including strangers, and the tax on top may be exactly zero.

Both numbers are published on chain so a guide cannot quietly disagree with the contract:
`ArgusV4HookedPortal.TOTAL_FEE_FLOOR_BPS()` = **100**, `totalFeeBpsOf(token)` and
`ArgusV4TaxHook.totalFeeBps()` = 100 + `taxBps`. The constructor asserts `POOL_FEE / 100 ==
TOTAL_FEE_FLOOR_BPS`, so the published floor cannot drift from the pool's real fee.

`test_G1` drives it: a `taxBps = 0` launch charges **zero** tax on a real swap in either currency —
**and the control in the same test asserts the pool still charged its LP fee**, because without that
the result is equally consistent with a pool that charged nothing at all.

**What a zero-tax hooked launch is still for:** the four-way slider on the **LP-fee** stream, which
the hookless line does not have (it splits quote two ways and burns the token side). That is a real
reason to launch hooked at zero tax, and it is the honest answer to "why not just use the other
line".

---

## 7. THE RESCUE QUESTION, RE-DECIDED FROM SCRATCH

`ArgusV4FeeLocker`'s natspec is unambiguous: *"THE DAY A HOOK IS ADDED TO THIS LINE, THE RESCUE
QUESTION MUST BE RE-DECIDED FROM SCRATCH… It does not get to reach that decision by editing the check
in `bindPosition`."* That contract is not edited. The decision is made here, in a new contract, with
its three measurements in front of it.

# **STILL NO RESCUE.**

Not because the hooked risk is smaller — **it is strictly larger** — but because a rescue path and a
rug path are the same function. Q1.4's own words, which this contract does not get to wish away:
*"The same launch with a locker that had any authorised relocation path would be fixable — and would,
by exactly the same function, be rug-able. The permanence and the lock are the same property."*

A single-sided launch puts the **whole supply** into one position the creator never funded. The only
thing between that and a rug is that nothing can move it.

**And a conditional rescue — "a `decrease` gated on the hook being broken" — needs an on-chain
definition of broken, and the audit measured that there is not one:**

- a hook that reverts in **one direction only** leaves the pool buyable and **unsellable** — a
  honeypot, not a dead market;
- a **size-gated** one looks healthy to a probe trade;
- so *"is this pool broken?"* is **not answerable by one test swap**, which is the only instrument a
  gate could use.

### 7.1 What bounds the risk instead, and it is bounded before the locker is reached

**Cardinality (§1): one defect costs one token.** That is the whole of the mitigation and it is
stated as such rather than dressed up.

### 7.2 🔴 The one check that keeps the harvest alive

`bindPosition` asserts the bound pool's hook carries **exactly `0x2044`** in its low 14 bits, and it
does so **before the position is read at all**, because it is a property of the configured hook's
address and of nothing else.

That single line is the most valuable guard in the file. `AUDIT_HOOK_PERMANENCE.md` route 20
measured that a hook holding `AFTER_REMOVE_LIQUIDITY_RETURNS_DELTA` and taking **one basis point**
does not skim the fee stream — **it makes `collect()` revert `SafeCastOverflow()`**, because
`_decrease` hands `callerDelta - feesAccrued` to `SlippageCheck.validateMinOut` and
`SafeCast.toUint128` of a negative reverts. C-13 established that the fee harvest is the **last**
capability surviving a pool whose hook has broken, and it survives only because a swap-only hook is
not on the `modifyLiquidity` path.

C-5 is why an address mask is sufficient proof (permissions **are** the address, all fourteen bits,
compared with `!=` on each). C-21 is why it is read off the **deployed** address rather than any
`getHookPermissions()` the hook might claim — Hook B on Arc implements all ten `IHooks` entry points
while its address permits six.

`test_P3` asserts the six liquidity bits are clear **and then harvests through the hook for real**,
because a mask assertion alone does not show the harvest works.

### 7.3 What got smaller

The frozen locker splits the quote leg two ways, pushes with a stipend, parks failures in
`claimableNative18`, exposes a `claim()`, and burns the token leg. **None of that is here** — the
allocation lives in one place. Five behaviours became one private `_forward`.

Measured off both compiled artifacts rather than recalled:

```
ArgusV4FeeLocker    13 functions, no receive, no fallback
ArgusV4HookedLocker 12 functions, no receive, no fallback
```

It **drops** `claim`, `claimableNative18`, `creator`, `treasury` and `treasuryBps`, and **adds**
`hook`, `splitter`, `quoteAsset` and `poolId`. The number that matters is not 13 vs 12 but the
**value-moving** surface: `collect` + `claim` becomes `collect` alone.

⚠️ **CORRECTION TO AN EARLIER DRAFT OF THIS SECTION, RECORDED RATHER THAN QUIETLY FIXED.** It said
"fifteen functions plus a `receive()`". That is C-18's count and it is the **v3** `ArgusFeeLocker`
(15 + `receive`), not the v4 one. The v4 locker deliberately has neither the `onERC721Received` nor
the `receive()` the v3 one carries, and its own natspec says so. The figure was inherited from a
document instead of read off the artifact — the exact failure mode this engagement has a rule
against — and it was caught by reading the artifact before committing.

`test_W1` pins the list against the compiled artifact with the nine-name absence set, and a control
against the splitter (which does have `claim` and `distribute`) so the matcher is demonstrably not
blind.

---

## 8. DESIGN IT ONCE: WHAT THIS HOOK WILL EVER DO

A token launched under this hook keeps it forever. **"We can add it later" is false**, so every
candidate is either built or excluded here with what the exclusion forecloses.

### BUILT

| | |
|---|---|
| **The tax** | `afterSwap` + `afterSwapReturnsDelta`. |
| **Pool validation** | `beforeInitialize`, one-shot, Portal-only. Closes C-8 for this line. |
| **Distribution automation** | A **permissionless crank** on the splitter (`distribute()`), plus a permissionless `collect()` on the locker. Anyone, including a keeper, may call either and earns nothing for it. It is deliberately **not** on the swap path: distributing inside `afterSwap` would put the creator's wallet, the treasury and the tracker inside `PoolManager.swap`, which is C-20's exact class — one rejecting recipient bricks every swap in the pool. The v3 line's silent keeper failure is removed a different way: **the hook has no custody between transactions at all**, so a keeper that stops running delays a distribution but cannot withhold a fee. |

### EXCLUDED, WITH WHAT EACH FORECLOSES

**1. DYNAMIC / TAPERING FEE RATES — excluded.**
The settled spec is one permanent rate, no change, no expiry, renounced. A taper contradicts "no
expiry" (a tax tapering to zero *is* an expiry) and needs the `BEFORE_SWAP` bit. C-5 makes that bit
part of the address, and the address is in the `PoolKey`.
**Forecloses:** every token launched under this hook can never have a dynamic rate. A successor hook
serves only launches made after it exists; existing pools cannot move to it, because Q1 measured
that the principal cannot follow.
**Why not mine the bit in now and leave the callback inert:** C-5 requires permitted bits to be
served, so the PoolManager *would* call `beforeSwap` on every swap forever — a callback that can
revert and costs gas, carried for a feature the spec excludes. On a contract that can never be fixed,
an unused permission is an unused risk.

**2. ANTI-SNIPE / MAX-TX / A TRADING GATE — excluded.** Needs `BEFORE_SWAP`. Same foreclosure.
The v3 line's pre-graduation pool block (`ArgusTaxToken.sol:334-339`) has **no counterpart here** and
cannot acquire one later.

**3. ANTI-MEV / SANDWICH PROTECTION — excluded.** Needs `BEFORE_SWAP`. Same foreclosure.

**4. PER-DIRECTION RATES — excluded by the spec, not by the permission set.** A different buy and
sell rate is expressible in `afterSwap` alone (the direction is in `params.zeroForOne`), so this one
is foreclosed by the *rate being immutable*, not by the address. It is worth separating because a
future line could have it without changing the permission bits.

**5. ON-CHAIN VOLUME / FEE ACCOUNTING — excluded.** Storage writes on the swap path, ~5,800 gas per
swap forever, for numbers an indexer reconstructs from `TaxTaken` for free.

**6. A SINGLE FEE CURRENCY — excluded, and this one was measured rather than assumed.** Q3.3 showed
it is achievable with both permission pairs and a per-direction branch, at three costs: a wider
permission surface, a branch on the swap path for every trade, and — the one that decides it — **it
moves the buy's fee onto the input, which changes the pool's state and not just the accounting** (the
same sell fetched 264,908 instead of 265,662 because the earlier skim moved less quote through the
price). And it would not have helped: §4.4 shows no single currency serves all four buckets, so the
two rerouted cells would still exist.

---

## 9. MEASUREMENTS

Every figure below was produced in this run by `test/fork/ArgusV4HookedMeasure.t.sol`, at fork pin
19,370,000, chain id 5042 re-read live.

### 9.1 Sizes and cost

```
hook creation code            4,243 bytes      hook runtime (deployed)   3,346 bytes
splitter implementation       8,895 bytes      splitter clone               45 bytes
hooked locker implementation  4,940 bytes      frozen v4 locker          5,184 bytes
hooked Portal                21,200 bytes

CREATE2 of the mined hook, alone                    704,367 gas
hooked launch()                                   2,397,761 gas   (7.99% of a block)
unhooked launch(), frozen Portal, same run        1,158,996 gas
delta                                             1,238,765 gas
Arc block gasLimit, re-read live                 30,000,000
```

⚠️ **The 1,238,765 delta is NOT the price of the cardinality decision.** It also contains a splitter
clone, its `initialize`, and two extra exempt entries. The isolated hook deploy — 704,367 — is the
number §1 turns on.

### 9.2 Swap cost

```
                    cold        warm
500 bps tax       125,805      54,673
0 bps tax          94,198      44,966
the take costs    +31,607      +9,707
```

⚠️ **These are revm-at-cancun numbers with a shimmed quote leg and are NOT Arc's real swap gas**
(C-24). The *deltas* are the meaningful part, and even they are shim-touched because the take moves
a shimmed currency in one of the two cases.

### 9.3 The four fee cells, 500 bps

| | fee in TOKEN (18dp) | fee in QUOTE (6dp) |
|---|---|---|
| exact-in **BUY** | **99,569,775,754,638,154,017,818** | 0 |
| exact-in **SELL** | 0 | **1,176,057** |
| exact-out **BUY** | 0 | **125** |
| exact-out **SELL** | **19,577,787,821,148,279,222,098** | 0 |

**Constraints §7.1 #3 — "exact-output swaps put the fee on the input leg. Is that acceptable, and has
anyone traded one?" — is CLOSED for the first half.** Both prior prototypes reverted
`ExactOutputNotModelled()`. It is measured here, both directions, and the mapping is the one the
natspec states: on exact-input the unspecified leg is the output; on exact-output it is the **input**,
so the taker gets exactly what they asked for and pays the tax on top. The second half of that
question — *has anyone traded one on Arc* — is **not** answered and is in §11.

### 9.4 🔴 THE LIQUIDITY BUCKET RECURSES, AND THE TREASURY'S EFFECTIVE CUT IS NOT 10%

This is the most important finding in the build and it is a **defect against the literal
specification**, disclosed rather than hidden.

Donated value credits the pool's in-range liquidity, which at launch is the permanently locked curve
position — so the locker harvests it on the next `collect()` and a fraction returns to be split
again. Measured, allocation 100% liquidity, `treasuryBps = 1000`, **nothing traded after the first
harvest so the donation is the only thing entering the pool:**

```
pass 1 revenue (everything harvested)   1,286,474
  pass 2   1,157,826      pass 6    759,648
  pass 3   1,042,043      pass 7    683,683
  pass 4     937,838      pass 8    615,314
  pass 5     844,054      pass 9    553,782
cumulative re-arrivals after pass 1     6,594,188   (5.125x, still climbing toward 9x)
treasury taken by pass 9                  732,684   = 57% of the ORIGINAL revenue
```

**Every ratio is exactly 0.900** — `1157826/1286474`, `1042043/1157826`, and so on — which is
`(1 - treasuryBps) x liquidityBps` = 0.9 x 1.0. The measurement confirms the closed form:

> **effective treasury cut = t / (1 − (1−t)·L)**, for nominal cut `t` and liquidity allocation `L`.

| liquidity allocation | effective treasury cut |
|---|---|
| 0% | 10.00% |
| 10% | 10.99% |
| 20% | 12.20% |
| 30% | 13.70% |
| 50% | 18.18% |
| 80% | 35.71% |
| **100%** | **100.00% — the treasury eventually takes everything** |

**What I did and did not do about it.** I did not change the mechanism, and the reasons are that
every alternative trades one stated requirement for another and the choice is the client's, not this
build round's:

- **`INCREASE_LIQUIDITY` instead of `donate`** removes the recursion completely — principal added to a
  position is not fee growth and is never harvested by a zero-liquidity decrease. It costs a
  **liquidity-mutating entry point on the locker**, which is the contract whose absence set is the
  core safety property of the entire line, plus Permit2 arming on it, plus price-ratio-dependent
  residue that itself recirculates. That is a materially larger security surface, and this is exactly
  the contract §7 argues must stay minimal.
- **Capping `liquidityBps`** bounds the worst case but every cap is a guessed constant, which
  `V4_FEE_LOCKER_REMEDIATION.md` argues at length against and which cannot be amended afterwards.
- **Crediting the donated amount against the next distribution's treasury base** is exact only when no
  third party holds in-range liquidity; with one, part of every donation goes to them and never
  returns, leaving a standing credit that would exempt later genuine revenue.

🔴 **THIS IS THE TOP PRE-DEPLOY DECISION AND IT CANNOT BE MADE AFTERWARDS.** As built, a creator who
allocates to liquidity pays a higher effective protocol cut than the 10% the product states, and a
creator who allocates 100% to liquidity pays all of it. The creator guide must carry the table above,
or the mechanism must change before anything is deployed.

### 9.5 The tracker-funding question — CONFIRMED, and it is by construction

The client asked to confirm rather than assume. The hookless line's tracker has no automatic funding
path: nothing in `src/` calls `deposit`, the token has no tax, and the locker burns the token side.

**On this line the tax funds it by construction, and `test_D2` drives it from zero on a fork:**

```
totalDeposited BEFORE          0
holder withdrawable BEFORE     0
totalDeposited AFTER     424,696
holder withdrawable AFTER 424,695     <- and the holder really withdrew it
holder share            12,390,109,125,884,335,712,513,844
```

Zero before is asserted, not assumed. The control (`test_D3`) is a launch with a **zero** dividend
allocation, identical in every other way: the tracker is **never** funded. Without it, "the tracker
was funded" and "the tracker gets funded by anything at all" are the same green.

**On the minimum-holding floor.** It is kept, and `MAX_MINIMUM_SHARE_BPS = 10` caps it at 0.1% of
supply — measured on chain in the same run. What that means for a creator, given the keeper work
already established that below roughly **$25 of revenue per crank** no floor makes paying holders
worth the gas: **the floor cannot rescue a launch that is not earning.** At 0.1% of supply the filter
excludes only genuine dust holders; it does not concentrate a small revenue stream onto few enough
wallets to clear the gas. A creator setting the floor is trading *who is eligible* against nothing
much — the number that decides whether a distribution is worth cranking is the revenue, not the
floor. Set it to exclude dust, and do not expect it to make a quiet token's dividends economic.

---

## 10. THE REVIEW SURFACE THE CLIENT SPECIFIED, A TEST PER ITEM

| # | item | tests |
|---|---|---|
| 1 | enabled permissions | `test_P1` (the hook refuses to exist at an unmined address, and names `HookDeployFailed`), `test_P2` (**both** callbacks proven by the PoolManager really calling them), `test_P3` (no liquidity bit, **and the harvest works**), `test_P4` + `test_B3` (the locker refuses a near-miss mask, with a control that gets past it) |
| 2 | PoolKey and pool-id validation | `test_K1` (C-8: a stranger's second pool naming the hook), `test_K2` (a fresh hook, non-Portal sender), `test_K3` (`afterSwap` on a forged key), `test_K5` (one-shot bind), `test_B4`/`test_B5` (the locker refuses a different hook, and refuses `address(0)`) |
| 3 | fee calculation and rounding | `test_G3` (floor, not ceil, asserted both ways), `testFuzz_R1` (512-run conservation), `testFuzz_R2`, `test_R3`, `test_R4` |
| 4 | which currency the fee lands in | `test_F1`–`test_F4`, all four cells, amounts in §9.3 |
| 5 | exact-in AND exact-out | `test_F1`/`test_F2` and `test_F3`/`test_F4`; `test_Z3` drives all four at the 900-bps maximum |
| 6 | both swap directions | every row of 4 and 5; and `test_L1` launches in **both orientations** because `0x3600` is an ordinary address |
| 7 | ERC-20 **and** ERC-6909 settlement | `test_S1` (same tax to the wei under both), `test_S2` (log-scan control proving the claim route moved no ERC-20 to the taker, with the scanner shown able to see one) |
| 8 | callback authorisation | `test_K4` (both hook callbacks refuse a non-PoolManager), `test_X1` (splitter callback refuses a stranger), `test_X2` (**refuses even the PoolManager outside its own unlock**) |
| 9 | reentrancy and nested unlock | `test_X3` (an attacker cranks `distribute()` from inside their own unlock: the liquidity bucket **parks**, every other bucket is still paid, and a later crank retries), `test_X4` |
| 10 | fee custody and withdrawal authority | `test_W1` (locker surface pinned at 12), `test_W2` (**not one setter on any per-launch contract**), `test_W3` (the rate is not in storage), `test_W4` (Portal-only), `test_W5` (parked payouts are claimable only by their owner), `test_W6` (a second crank does not re-pay parked money) |
| 11 | DoS / excessive-fee limits | `test_Z1` (>900 bps refused), `test_Z2` (allocation must sum), `test_Z3` (the maximum rate executes in all four modes), `test_Z4` (a dust swap that cannot pay one unit is **not** refused), `test_Z5` (a hostile treasury cannot jam the creator, and vice versa in `test_W5`) |

**And the item the client added by name — that the v3 transfer tax dies to a claim token while this
does not:** `test_S1`/`test_S2`, §5.

**C-7, which is not on the client's list and is the one that would be catastrophic:**
`test_C1` (the hook's entire ABI pinned; `unlockCallback`, `swap`, `swapFor`, `modifyLiquidity`,
`donate`, `rescue`, `withdraw`, `Owner` all absent — with the matcher shown finding them on a
deliberately self-swapping hook), `test_C2` (every selector probed as two senders with four calldata
shapes, all account accesses recorded **including inside reverted frames**, zero PoolManager calls),
`test_C3` (**the same probe FIRES on the self-swapping hook**), `test_C4`.

---

## 11. EVERY GUARD, WITH THE MUTANT THAT KILLS IT

**24 mutants, 24 killed, tree verified pristine afterwards.** Run with
`node tools/hooked-line/prove-hooked-mutants.mjs`.

### 11.1 The harness was made restore-safe BEFORE the first mutant

The brief says this program has lost work twice to a mutation left applied — once to a stale `/tmp`
backup, once to a crash. Five defences, each against a different failure: backups sit **beside** the
file, never in `/tmp`; a stale `.mutbak` anywhere in the mutable tree is a hard refusal before any
case runs; the undo is defined **before** the first edit and runs if an edit fails part-way;
`exit`/SIGINT/SIGTERM/`uncaughtException` all run the same restore; and every file's sha256 is
re-checked after every case, at exit, **and against `git status`**.

🔴 **And the restore path is itself proven, because a restore path that has never been exercised is
the same kind of instrument as a test that has never been red.**
`tools/hooked-line/prove-restore-safety.sh` applies a **real** mutation and then kills the process
three ways:

```
crash  (exit 1):   RESTORED      via TRAP=uncaughtException
signal (exit 130): RESTORED      via TRAP=SIGINT
exit   (exit 7):   RESTORED      via TRAP=exit
control: an edited file compares DIFFERENT, so the three above mean something
```

The trap **name** is asserted, not just the file's hash. The first version of that script reported
the SIGINT path proven while the `exit` trap had done the work — because `process.kill` is
asynchronous and the script fell through before the handler ran. That is precisely the instrument
defect the harness exists to catch, caught in the harness.

The harness also refuses to count a **compile failure** as a dead mutant: a mutation that does not
compile proves the mutation was malformed, not the test strong.

### 11.2 The cases

| id | guard removed | goes red | held green |
|---|---|---|---|
| MH1 | hook `afterSwap` caller check | K4 | K5 |
| MH2 | the pool-id check (C-8's closure) | K3 | K5 |
| MH3 | `beforeInitialize` sender-is-Portal | K2 | K5 |
| MH4 | the one-shot bind | K5 | K4 |
| MH5 | **COMPOUND** — the hook's address assertion **and** the Portal's mask re-check | P1 | P2 |
| MH6 | the unspecified-leg selection, inverted | F1, F3 | F5 |
| MH7 | rounding up instead of down | G3 | G2 |
| MH8 | the take sent to the hook instead of the splitter | L2 | L1 |
| MH9 | the fee sized off the specified leg | G3 | G2 |
| ML1 | the locker's hook-mask check | B3 | B1, B4 |
| ML2 | the `WrongHook` identity check | B4, B5 | B1, B3 |
| ML3 | the empty-position check | B8 | B1 |
| ML4 | the pair check | B7 | B1 |
| ML5 | the locker's `_forward` | D6 | D5 |
| MS1 | splitter `unlockCallback` caller check | X1 | X4 |
| MS2 | the second lock (`_unlocking`) | X2 | X1 |
| MS3 | the liquidity remainder, computed by multiplication | R1 (fuzz) | R3 |
| MS4 | the treasury cut | R3 | **R1** |
| MS5 | delta-not-balance in `distribute` | W6 | W5 |
| MS6 | the quote-leg burn reroute | Q2 | Q1 |
| MS7 | the tracker payout-asset check | Q3 | Q4 |
| MS8 | `claim` reads the creator's balance, not the caller's | W5 | W4 |
| MP1 | the Portal's tax ceiling | Z1 | Z2 |
| MP2 | **COMPOUND** — the allocation-sum check at Portal **and** splitter | Z2 | Z1 |

### 11.3 🔴 Three of these say something the pass/fail column does not

**MS4 is the reason a conservation fuzz is not enough.** Deleting the treasury cut entirely leaves
`testFuzz_R1` **green** — the five parts still sum to the input, because the money simply goes
elsewhere. Only `test_R3`, which asserts the treasury takes 10% *of the gross*, sees it. A
conservation law is a necessary property, not a sufficient one.

**MH6 is killed by v4, not by my assertion, and I am not claiming otherwise.** Inverting the
unspecified-leg selection makes the whole swap revert `CurrencyNotSettled()` = `0x5212cba1` — v4's
own accounting refuses it before the currency assertion can measure anything. The harness pins that
specific selector, so the case is red for a *stated* reason. The consequence is honest and worth
carrying: **`test_F1`–`test_F4` document the fee-currency mapping; they are not what stops it being
wrong.** MH9 was written afterwards for exactly that gap — a *settleable* wrong fee amount, which the
currency tests cannot see and `test_G3` can.

**MH4's `mustFail` list is shorter than it first looked.** K1 was in it and had to be removed: a
stranger's second pool is refused by the *sender* check (MH3's guard), not by the one-shot bind, so
listing K1 under MH4 would have credited one guard with another's work.

**Two guards are defence-in-depth with no reachable instance, and they are named as such rather than
presented as closed attacks:** `afterSwap`'s `WrongPool` branch (the one-shot bind already refuses a
second pool, so only a direct call as the PoolManager reaches it — which `test_K3` does), and the
Portal's re-check of the deployed hook mask (the hook's own constructor refuses first — which is why
MH5 has to be a compound mutant to be visible at all).

---

## 12. THE INSTRUMENT DEFECTS THIS RUN'S OWN CONTROLS CAUGHT

Recorded because five prior spikes caught six between them, always by a control rather than by
review, and because two of these would have published a wrong result.

| # | the defect | what caught it | what it would have published |
|---|---|---|---|
| 1 | `vm.prank` consumed by an inline `balanceOf` in an **argument position** — Solidity evaluates arguments first, so the `transfer` ran as the test contract | `ERC20InsufficientBalance(…, 0, …)` | the non-dilution scenes with a stranger holding **no inventory**, i.e. no third-party liquidity at all |
| 2 | the same class again, one hour later: `vm.expectRevert` consumed by an inline `positionManager()` | "next call did not revert as expected" | a custody test whose expectation fired on a getter |
| 3 | the M3 parity control compared tick 301 at spacings 200 and 400 — **both round to 400** | the control's own failure | a "the comparison can see a difference" control that could not |
| 4 | the recursion measurement compared later passes against a balance read **before** the first harvest, so pass 2 contained every unharvested trading fee — and reported pass 2 as **larger** than pass 1 | a decaying series that increased | a liquidity-bucket multiplier of 7.195x that conflated two things; the corrected figure is a clean 0.900 per pass |
| 5 | `test_P1` used a bare `expectRevert()` where **three** independent refusals exist, so the compound mutant MH5 passed | the mutation run | a guard pair that no mutant could kill |
| 6 | `test_P4` used `new ArgusV4HookedLocker()` — the implementation locks itself — so the assertion fired on `AlreadyInitialized()` | the failing test | a mask test that never reached the mask |
| 7 | the C-7 probe launched a whole token **inside** `startStateDiffRecording` | `MemoryOOG` | nothing — it was loud |
| 8 | the mining loop allocated ~100 bytes per try and Solidity memory never shrinks | `MemoryOOG` on the eighth sample | a mining spread computed from three samples instead of eight |
| 9 | the split fuzz used an EOA as the token: Solidity's `try` does **not** catch the `extcodesize` failure of a codeless call | every case reverting | nothing — it was loud, and it is now pinned as `test_R7` |
| 10 | this report, a test comment and a contract natspec all said the frozen v4 locker has "15 functions plus a `receive()`". **That is C-18's count and it is the v3 `ArgusFeeLocker`.** The v4 one has **13 and no `receive()`** | **reading the artifact before committing — NOT a control** | a report comparing its own contract against the wrong contract's surface |

**Ten defects. Nine were caught by an assertion, a control or an OOM; exactly one — number 10 — was
caught by review, and it is the only one that came from quoting a DOCUMENT instead of reading the
code.** That is this engagement's recurring failure mode and it recurred here; it is recorded rather
than quietly fixed. Numbers 1 and 4 would have produced a wrong published result, which is the case
controls exist for.

---

## 13. WHAT I DID NOT MEASURE

Stated as unknown, not assumed.

1. **Whether anyone on Arc has ever traded an exact-output swap.** §9.3 answers what happens; the
   traffic question from constraints §7.1 #3 is untouched.
2. **Every quote-leg figure is shim-conditioned** (C-24). That is all of §9.2, the `1,176,057` and
   `125` in §9.3, the `632` in §5, every number in §9.4, and the `424,696` in §9.5. **Not**
   shim-conditioned: every token-leg amount (a real OpenZeppelin ERC-20's own storage), every
   `PoolId`, every mask, every revert selector, the code sizes, the mining tries, and the 704,367 gas
   CREATE2.
3. **No gas figure here is Arc's real gas.** They are revm-at-cancun numbers and `AUDIT-MAINNET.md`'s
   warning applies in full.
4. **Long-run behaviour.** Every result is one or two positions and a handful of swaps at one pinned
   block, in pools these tests created. Nothing here says anything about many positions, tick
   crossings at scale, or a position going fully out of range and back.
5. **A genuinely hostile pool naming a per-launch hook.** `test_K1` and `test_K2` close the two
   routes C-8 opens *for this design*. Constraints §8 item 7 — "never attacked" — is still only
   attacked at those two points.
6. **The hook has never been deployed to any network.** Nothing was broadcast. `docs/DEPLOYMENTS.md`
   is untouched.
7. **The front end and the indexer.** Nothing in `ark-web` was changed and the hooked line has no UI.
   The build brief's own scope note applies: the fee mechanism is roughly a third of the job.
8. **A native-quoted variant.** Everything here is `0x3600`-quoted. C-19/C-20 measured native behaves
   differently and one rejecting recipient bricks the pool; nothing on this line was re-run natively.
9. **`HookDeltaExceedsSwapAmount` was not reached and I did not try to derive why from v4-core
   source, which this repo does not vendor.** `test_Z3` drives the 900-bps maximum in all four modes
   and it executes. That is a measurement of the boundary, not a proof of the guard's location.
10. **Third-party LPs and the liquidity bucket together.** §9.4's recursion was measured with the
    locked position as the only in-range liquidity. With a third party in range, part of every
    donation goes to them and never returns — which *reduces* the treasury inflation and *increases*
    the leak to strangers. Neither was measured.

### 13.1 What a defect in this hook would cost, given it cannot be undone

For **one launched token**, and permanently:

- **A hook that reverts in `afterSwap`:** the pool is untradeable in **both** directions
  (`WrappedError(hook, afterSwap, …, HookCallFailed)` = `0x90bfb865`), the locked principal is
  unreachable by any of twenty-one measured routes, and the token's only market is gone. Liquidity
  can still be *added*. Already-accrued fees remain harvestable — and, because
  `PoolManager.donate` credits a swap-broken pool's in-range liquidity, **more can still arrive**;
  the audit made a third harvest return `5e18` on a dead pool.
- **A hook that reverts in one direction only:** a **honeypot** — buyable, unsellable — and a
  size-gated one looks healthy to a probe trade. This is worse than a dead pool because it looks
  alive.
- **A hook that takes the wrong amount:** the wrong fee, forever, with no setter.
- **What is NOT at risk:** the harvest cannot be *bricked* by a permission the hook does not have,
  because `bindPosition` asserts the mask is exactly `0x2044` (§7.2). And the token itself is not
  stranded — C-8 cuts both ways: anyone may create a rival pool naming `hooks = address(0)`, and
  trading would move there, **untaxed and without the locked liquidity.**

The mitigation is cardinality and nothing else: **one defect, one token.**

---

## 14. VERIFICATION

```
forge build                                        124 -> 136 artifacts, clean
forge test --no-match-path 'test/fork/*'           569 passed, 0 failed   (was 548, +21)
forge test --match-path 'test/fork/*' --threads 1  447 passed, 0 failed   (was 380, +67)
make verify                                        EXIT 0
  ordering census                                  TOTAL VIOLATIONS: 0
node tools/hooked-line/prove-hooked-mutants.mjs    24/24, tree pristine, EXIT 0
tools/hooked-line/prove-restore-safety.sh          3/3 traps, control fires, EXIT 0
```

**Baselines recorded before any code was written:** 548 unit / 380 fork, both exit 0.

⚠️ **The census pins moved and both are deliberate.** `--expect-contracts` 10 → 14, and
`--expect-untested` 16 → 27. The eleven new unexamined paths are
`ArgusV4HookedLocker.collect` (via `_forward`), `ArgusV4HookedLocker._transfer`,
`ArgusV4HookedSplitter.distribute` (×2), `._routeQuote` (×2), `._routeToken` (×2),
`.unlockCallback` (×2) and `._transfer`. They are all payout paths — the same class as the original
sixteen, which are the two trackers' payout entry points and all four `collect` paths. **UNTESTED is
a limit of that instrument, not a verdict on the code**, and `TOTAL VIOLATIONS` stayed 0 across the
change.

### Reproduce

```
cd contracts-ark
export ARC_RPC_URL=https://rpc.arc-scan.org
make verify
forge test --match-path 'test/fork/*' --threads 1
forge test --match-contract HookedMeasureTest --threads 1 -vv     # every number in §9
tools/hooked-line/prove-restore-safety.sh                          # BEFORE the mutants
node tools/hooked-line/prove-hooked-mutants.mjs
```

Fork tests are single-threaded. **No RPC 429 or 503 was seen in any run of this session**; every
failure encountered was deterministic and reproducible, and each is recorded in §12.

### Files added

```
src/ArgusV4TaxHook.sol                    the hook + ArgusV4HookFlags
src/ArgusV4HookedSplitter.sol             the four-bucket router + SplitterConfig
src/ArgusV4HookedLocker.sol               the hooked-line locker
src/ArgusV4HookedPortal.sol               the hooked-line Portal
test/fork/ArgusV4HookedLine.t.sol         launch, currency, settlement, non-dilution,
                                          distribution, liquidity bucket
test/fork/ArgusV4HookedSurface.t.sol      permissions, pool-id, C-7, custody, reentrancy,
                                          DoS, math parity, fee arithmetic
test/fork/ArgusV4HookedMeasure.t.sol      every number in section 9
test/unit/ArgusV4HookedSplit.t.sol        the allocation arithmetic, fuzzed
test/unit/ArgusV4HookedLocker.t.sol       every bindPosition branch, via a mock PositionManager
test/utils/ArgusV4HookedPortalHarness.sol two harnesses
tools/hooked-line/prove-hooked-mutants.mjs
tools/hooked-line/prove-restore-safety.sh
tools/hooked-line/mutants.json
```

**Modified:** `Makefile` (the two census pins, with the reason). **Nothing else.**

---

## 15. THE THREE THINGS THE CLIENT HAS TO DECIDE BEFORE A DEPLOY

None of them is an engineering problem and none can be changed afterwards.

1. 🔴 **The liquidity bucket's recursion (§9.4).** As built, the treasury's effective cut is
   `t/(1−(1−t)L)` rather than the stated 10%, reaching **100% at a 100% liquidity allocation**.
   Either the creator guide carries that table, or the mechanism changes before deploy.
2. 🔴 **The two rerouted cells (§4.4).** A `QUOTE`-mode creator's dividend allocation reaches holders
   only out of the quote leg. It is disclosed on chain per crank, but the guide has to say it.
3. 🔴 **The 1% edge (§6).** "Minimum 1%" is the **pool's** fee, not a minimum tax. A creator who
   reads it the other way will launch a token they think is taxed and it will not be.
