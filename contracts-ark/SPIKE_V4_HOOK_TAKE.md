# SPIKE: is a HOOK-taken fee bypassable?

**Status:** COMPLETE
**Branch:** `spike/v4-tax-hook-take`, based on **`33a1889`**
**Chain:** Arc mainnet, chain id 5042
**Date started:** 2026-09-03

MEASUREMENT SPIKE. It produces a **throwaway prototype hook for the purpose of attacking it.**
It ships no production code, no deployable hook, and nothing under `src/` is modified.
**Nothing here is the design.**

## Why this spike exists

`SPIKE_V4_TAX_HOOK.md` established that a **transfer-based** tax cannot survive on v4: a swapper
takes their output as an ERC-6909 claim, no ERC-20 transfer happens, `_update` never runs, and the
tax is zero. Claims are then transferable between accounts, so it is a bypass and not a deferral.
The conclusion was that the tax must move into a hook.

**This spike asks the obvious next question before anyone builds that hook: is a hook-taken fee
bypassable the same way?**

---

## 0. Environment & what was inherited

Branch `spike/v4-tax-hook-take`, based on **`33a1889`** exactly.

`lib/` survived the branch switch (gitignored working-tree state): `forge-std` +
`openzeppelin-contracts v5.6.1`. **No new dependency installed, no v4 library added** — same
decision and same reason as both prior spikes. `forge 1.7.1`, solc 0.8.24, optimizer 200,
`evm_version = "cancun"`, `via_ir` OFF. Fork tests **single-threaded** throughout.

Inherited and reused unchanged: `test/utils/ArcV4.sol`, `test/utils/ArcPoolFixture.sol`,
`test/utils/Fixtures.sol`, `test/utils/Arc.sol`, and by import `DirectCustody` / `V4Swapper` from
`test/fork/SpikeV4Custody.t.sol` and `MinimalTaxToken` / `V4ClaimSwapper` from
`test/fork/SpikeV4Tax.t.sol`. **`MinimalTaxToken` matters: it is the deliberately weakened target
that ground rule 5 requires** — the ERC-6909 attack must be shown succeeding against *something*
in the same run, or its failure against the hook proves nothing.

### 0.1 The v4-core sources read for this spike

Ground rule 2 forbids describing an API I have not opened, so these were fetched from
`Uniswap/v4-core@main` and read before any code was written:

- `src/libraries/Hooks.sol` — the flag layout (already transcribed and validated by
  `tools/spike-hook-decode.mjs` in the prior spike), plus the `beforeSwap` / `afterSwap` call
  helpers.
- `src/types/BeforeSwapDelta.sol` — the packed `(specified, unspecified)` return type.
- `src/PoolManager.sol` — `swap()` and `donate()`.

**Three facts from that reading determine this entire spike, and all three are quoted rather than
paraphrased.**

**(a) The hook's fee is applied to the DELTA, inside `swap()`.** `PoolManager.swap`:

```solidity
BalanceDelta hookDelta;
(swapDelta, hookDelta) = key.hooks.afterSwap(key, params, swapDelta, hookData, beforeSwapDelta);

// if the hook doesn't have the flag to be able to return deltas, hookDelta will always be 0
if (hookDelta != BalanceDeltaLibrary.ZERO_DELTA) _accountPoolBalanceDelta(key, hookDelta, address(key.hooks));

_accountPoolBalanceDelta(key, swapDelta, msg.sender);
```

and in `Hooks.afterSwap`:

```solidity
// the caller has to pay for (or receive) the hook's delta
swapDelta = swapDelta - hookDelta;
```

**This is the whole answer to Q1 in advance, and the spike's job is to test it rather than trust
it.** The swapper's delta is reduced *before* they choose how to redeem it. ERC-6909 vs ERC-20 is
a choice made *after* this point, on an already-reduced number.

**(b) `donate()` cannot be taxed by a return-delta hook.** `PoolManager.donate` calls
`beforeDonate` / `afterDonate` but there is **no `hookDelta` accounting anywhere in it** — the only
`_accountPoolBalanceDelta` call is for `msg.sender`. There is no `DONATE_RETURNS_DELTA` flag in
`Hooks.sol` either.

**(c) A HOOK IS SKIPPED WHEN IT IS ITSELF THE SWAPPER.** Both helpers open with:

```solidity
if (msg.sender == address(self)) return (amountToSwap, BeforeSwapDeltaLibrary.ZERO_DELTA, lpFeeOverride);  // beforeSwap
if (msg.sender == address(self)) return (swapDelta, BalanceDeltaLibrary.ZERO_DELTA);                        // afterSwap
```

and `afterModifyLiquidity` at `:217` does the same. **This is a free, built-in, permanent bypass
for anyone who can get the hook to make a swap on their behalf**, and it is not in the brief's
attack list. It is tested as attack **A7**.

## 1. The prototype, and proof its mined address carries its permissions

`test/fork/SpikeV4HookTake.t.sol`. **`FeeTakingHook` is a throwaway. It is not the design.** It has
no distribution, no split, no owner, no setters, no token coupling — the split is where the open
`eligibleSupply` decision bites, and this spike never needed it.

**Permission set: `afterSwap | afterSwapReturnDelta` = `0x0044`.** That is the minimum that can
take a fee. (The two hooks live on Arc use `0x20CC`/`0x28CC`, i.e. they *also* take
`beforeSwap`+`beforeSwapReturnDelta`; the extra bits buy the ability to charge on the *specified*
leg and to override a dynamic fee, neither of which this prototype needs.)

Mechanism, quoted in §0.1: the hook returns an `int128` on the **unspecified** leg, `Hooks.afterSwap`
does `swapDelta = swapDelta - hookDelta`, and `PoolManager.swap` credits the hook with its own
delta. The hook then `take`s that credit **inside `afterSwap`**, because `unlock` requires every
account's delta to be zero at close and the hook is its own account.

### 1.1 The address is mined, not etched

`vm.etch` would install runtime code **without running the constructor**, which would skip the very
permission assertion being demonstrated. So the salt is mined and the hook is deployed by CREATE2
for real:

```
[PASS] test_prototype_addressCarriesExactlyThePermissionsItClaims()
  hook address: 0x5a80A64Ce748E0fc402E3ca09AA72A714a800044
  low 14 bits : 68            (0x0044)
```

**Ground rule 3, asserted both ways.** The prior spike measured a live Arc hook implementing all
ten entry points while its address permits six, and concluded the address is the authority. So:

- the hook's **own constructor** reverts `HookAddressNotValid` unless
  `uint160(address(this)) & 0x3FFF == 0x0044` — proven by
  `test_prototype_constructorRefusesAWrongAddress`, which deploys at an unmined salt and expects
  that exact revert. Without this the mined-address assertion could be vacuous;
- the **test** independently asserts both that the two permitted bits are set and that
  `low & ~0x0044 & 0x3FFF == 0`, because `validateHookPermissions` compares all fourteen flags with
  `!=` — an unpermitted bit that happens to be set is not a harmless extra, it is a different hook;
- and `test_A3b_modifyLiquidityIsNotTaxed` shows the PoolManager really does **not** call an
  unpermitted entry point, which the ABI has no way to express.

### 1.2 It collects on a real Arc pool

Pool: `(token, 0x3600 USDC, fee 10000, tickSpacing 200, hook)` — the dominant live shape — with a
single-sided position above spot opened through the custody spike's `DirectCustody`.

```
[PASS] test_prototype_hookIsInvokedAndCollectsOnARealSwap()
  gross output (net + fee): 44053693071428186413124
  swapper received (delta): 41851008417856777092468
  hook collected          : 2202684653571409320656
```

**The gross figure `44053693071428186413124` is identical to the wei to the previous spike's
token-level tax test**, on the same pool shape, liquidity and swap — so the hook and the
transfer-tax numbers are directly comparable, and the fee is exactly 500 bps of the gross.

### 1.3 The negative control that makes every "collected X" claim mean something

`InertHook` is identically permissioned (`0x0044`, mined the same way) and returns a zero delta.

```
[PASS] test_prototype_negativeControl_inertHookCollectsNothing()
  control: identically-permissioned inert hook took ZERO
```

The PoolManager calls it (`afterSwapCalls == 1`) and the swapper receives the **full** delta. If a
test could not tell this apart from `FeeTakingHook`, that test would not be measuring a fee.

## 2. Q1 — The attack table

# **A hook-taken fee is NOT bypassable the way a transfer-based tax is. Two vectors do defeat it, and neither is the one that killed the token-level tax.**

The reason is structural and is quoted in §0.1: the fee is applied to the **delta**, inside
`swap()`, by `swapDelta = swapDelta - hookDelta`. How the swapper later redeems that delta — ERC-20
`take`, ERC-6909 `mint`, or not at all — is a decision made *afterwards*, on a number already
reduced.

| # | Attack | Result | Hook collected | Positive control |
|---|---|---|---|---|
| **A1** | take output as an **ERC-6909 claim** | ❌ **no bypass** | `2202684653571409320656` (5% of gross) | same attack takes **100%** off the transfer-based tax, same run |
| **A2** | **second pool, same token, no hook** | ✅ **BYPASS** | `0` | n/a — the attack succeeded |
| **A3** | **direct unlock**, no router | ❌ no bypass | full fee | inert-hook control (§1.3) |
| **A3b** | `modifyLiquidity` | ❌ not taxed, and not an exit | `0` | — permission fact, see below |
| **A4** | `donate()` | ❌ not taxed, and not an exit | `0` | — structural, see below |
| **A5** | **multi-hop**, taxed pool as a leg | ❌ no bypass | `2877609131325302171101` (5% of that leg's gross) | no-op guards on **both** legs |
| **A6** | **settle a different currency** | ❌ does not even settle — `CurrencyNotSettled()` | n/a | a correct swap through the same shape settles and pays |
| **A7** | **hook is itself the swapper** | ✅ **BYPASS, COMPLETE** | `0` | the same hook charges `6681943857628911812001` on an ordinary swap, same run |

### 2.1 A1 — the vector that killed the token-level tax does nothing here

```
[PASS] test_A1_erc6909ClaimDoesNotBypassTheHook()
  A1 claim held by attacker (net): 41851008417856777092468
  A1 hook collected              : 2202684653571409320656
```

The attacker holds an ERC-6909 claim and **zero ERC-20** — so this really was the claim path — and
the claim equals the delta **net of the fee**. The numbers are identical to the ERC-20 route in
§1.2, to the wei. Redemption method is irrelevant to the fee.

**The positive control is the whole point of this row.** Ground rule 5 requires an attack that
fails to be shown succeeding somewhere, or its failure proves nothing:

```
[PASS] test_A1_positiveControl_sameAttackBypassesTheTransferTax()
  A1 control: the SAME attack takes 100% of the fee off a transfer-based tax
```

Same run, same swapper contract, same pool shape, same swap size — pointed at the previous spike's
`MinimalTaxToken` with no hook. `taxAccrued() == 0`. **The attack is live and total against a
transfer-based tax and inert against a hook.** That contrast is this spike's headline.

### 2.2 A2 — the one that works, and it is not a defect in the hook

```
[PASS] test_A2_secondPoolWithoutTheHookIsUntaxed()
  A2 attacker received untaxed: 44053693071428186413124
```

A second pool `(token, USDC, fee 10000, spacing 200, hooks = address(0))` is a **different
`PoolId`**, asserted. The hook's `afterSwapCalls` stays `0`, the sink stays empty, and the attacker
receives the entire gross — the same `44053693071428186413124` the hooked pool taxes.

**A hook can only tax pools whose `PoolKey` names it, and anyone may create a pool.** This is the
exact shape of `ArgusTaxToken.sol:237-241`'s existing concession — *"this blocks THE pool, not
every conceivable pool"* — except that under v4 the token cannot even see the second pool to
object, because the previous spike established `mainPool` has no referent.

**This is the real limit of the hook design and §8 does not pretend otherwise.**

### 2.3 A3 / A3b — direct unlock and liquidity

Every swapper in all three spikes calls `PM.unlock` directly and settles by hand; **there is no
router anywhere in this codebase's tests.** So every other row in this table is *already* a
direct-unlock result; A3 only makes that explicit. The hook is invoked by `PoolManager.swap`
itself, so there is nothing between the trader and the fee to route around.

A3b is a *permission* fact: the address carries no liquidity bits, so the PoolManager never calls
those entry points and the LP open is free. **That is why this design needs no exemption list** —
see §3.

### 2.4 A4 — `donate()` is structurally untaxable, and structurally not an exit

`PoolManager.donate` has **no hook-delta accounting at all**: its only `_accountPoolBalanceDelta`
is for `msg.sender`, and `Hooks.sol` declares no `DONATE_RETURNS_DELTA` flag. So a return-delta
hook *cannot* charge on it, at any address, with any permission set.

Measured: `afterSwapCalls` unchanged, sink unchanged, and the donor really did part with
1,000 tokens (no-op guard). **But donate pays value INTO the pool for the LPs and takes nothing
out**, so it is not a route by which a trader acquires the token. It is a way to *give* the pool
money, which no fee-avoider wants to do.

### 2.5 A6 — you cannot pay a quote debt with the token

```
[PASS] test_A6_settlingTheWrongCurrencyDoesNotClearTheDebt()
  A6 revert data: 0x5212cba1
```

`0x5212cba1` = `CurrencyNotSettled()`. Deltas are per-currency and `unlock` requires every one to
be zero at close. Positive control in the same run: the correct settlement through the same
call shape succeeds and pays the fee.

### 2.6 A7 — THE BYPASS THE BRIEF DID NOT ASK ABOUT, AND THE MOST DANGEROUS THING HERE

`Hooks.beforeSwap`, `Hooks.afterSwap` and `Hooks.afterModifyLiquidity` all open with:

```solidity
if (msg.sender == address(self)) return (swapDelta, BalanceDeltaLibrary.ZERO_DELTA);
```

**When the hook is itself the swapper, the PoolManager skips it.** So any hook exposing a function
that swaps on a caller's behalf hands out a free, permanent, complete fee exemption to everyone.

`SelfSwappingHook` is `FeeTakingHook` plus one plausible convenience function, `swapFor(key,
zeroForOne, amount, beneficiary)`. Both halves measured in one run:

```
[PASS] test_A7_hookIsSkippedWhenTheHookItselfIsTheSwapper()
  A7 fee on an ordinary swap  : 6681943857628911812001
  A7 attacker took, fee-free  : 36842932836645348710867
```

The same hook charges the full fee on an ordinary swap (**the positive control — it is not simply
a broken hook**) and charges **exactly zero** when the identical swap is routed through its own
`swapFor`. `afterSwapCalls` does not increment: the entry point is never reached. The attacker
receives the full delta.

**This is not a bug in v4 and not a bug in the prototype — it is a rule the design must be built
around.** It is dangerous precisely because the weakness looks like a feature: a hook that offers
"swap through me" for gas efficiency, or for a router integration, or as a convenience wrapper,
silently zeroes its own revenue for anyone who notices.

### 2.7 What I could NOT construct, stated as untried rather than failed

- **A real router.** All of these drive the PoolManager directly. Whether a deployed
  UniversalRouter or aggregator on Arc exposes the ERC-6909 or self-swap paths to an ordinary
  user is **not established here**. It does not change A1 (the fee is charged before redemption)
  but it does change how *reachable* A7 is in practice.
- **A hook charging on the specified leg** (`beforeSwapReturnDelta`). The prototype is
  `afterSwap`-only. An exact-output swap therefore has its fee taken from the **input** rather
  than the output — the code handles it, but no test drives an exact-output swap, so that path is
  **untested**.
- **Flash-accounting exotica**: taking a flash loan of the token via `take`/`settle` without a
  swap. Not attempted. It moves tokens without a swap, so a swap hook would not see it — but it
  also cannot change a price or extract value from LPs on its own.

## 3. Q2 — What a hook-taken fee does to the token

# **The `_update` override becomes unnecessary for taxation, and the token stops being fee-on-transfer entirely.**

The first half of this answer is already in §1.2 and needs no extra test: **the prototype's pool
uses a plain `MockToken` with no `_update` override at all**, and the hook collects exactly 500 bps
from it. A hook taxes an ordinary ERC-20 correctly. The rest is measured below.

### 3.1 The documented zero-tax max-sell disappears

`ArgusTaxToken.sol:364-372` concedes, with the algebra spelled out, that **a max-sell pays ZERO
sell tax**: the pool must receive exactly `A`, so the debit is `A + A·t`, and if `A == B` that
exceeds the balance, so the surcharge clamps to zero. Reverting instead was explicitly rejected as
honeypot-shaped. `:374-376` adds that the same clamp fires for **any payer whose balance equals the
amount sold — notably a router that takes custody of the input before paying.**

Both halves in one test, same seller shape, same 50,000-token sale:

```
[PASS] test_Q2_maxSellPaysZeroUnderTheTokenTaxAndFullFeeUnderTheHook()
  Q2 max-sell, transfer tax collected: 0
  Q2 max-sell, hook collected (USDC) : 336698
```

**Zero versus a full fee.** The hook's cut comes out of the *output delta*, which has no
relationship to the seller's remaining balance, so the constraint that forces the clamp does not
exist. The router-custody case at `:374-376` disappears for the same reason — and that one matters
more in practice than the max-sell, because every aggregator takes custody.

Note the fee here is in **USDC**: on a sell the unspecified leg is the quote. See §4.

### 3.2 Wallet-to-wallet: unchanged in behaviour, cheaper in gas — but only slightly

```
[PASS] test_Q2_walletToWalletIsWholeAndCheaperWithoutTheOverride()
  Q2 wallet-to-wallet gas, branch token: 4529
  Q2 wallet-to-wallet gas, plain  token: 3868
  Q2 gas saved per transfer            :  661
```

**Behaviour is identical**: both deliver the full amount and bank nothing. `ArgusTaxToken.sol:383-386`
already exempts wallet-to-wallet, so the token was never fee-on-transfer for ordinary moves. What
changes is only that one design still pays to *ask*.

**A CORRECTION TO MY OWN FIRST MEASUREMENT.** The first version of this test compared against the
previous spike's `MinimalTaxToken` and reported **27,215 gas saved**. That fixture writes a
`lastBranch` **string** on every transfer so tests can assert which branch ran — an SSTORE
`ArgusTaxToken` does not have. **The real figure is 661, a 41× overstatement**, and I would have
published it. The comparison now runs against `BranchOnlyTaxToken`, which carries the branch
structure and no instrumentation, with both recipients pre-warmed so the two are not one cold
SSTORE apart.

**661 gas is not a reason to do anything.** It is reported because it is the honest number, and
because it says the case for removing the override is *structural*, not a gas argument.

### 3.3 No exemption list is needed

```
[PASS] test_Q2_noExemptionListIsNeeded()
  Q2 LP opened, untaxed, tokens in: 89585184081150049826912
```

Under the transfer tax the previous spike **had to** exempt `DirectCustody` or the LP's own
position open took the SELL branch — because under v4 `mainPool` can only be the singleton, so
adding liquidity and selling are the same transfer. Here `DirectCustody` is never exempted from
anything, and its open is free, because **the hook's ADDRESS carries no liquidity permission bit**
so the PoolManager never calls those entry points (§2.3, A3b).

That removes `isExempt` entirely — including the `isExempt[address(0)] = true` subtlety at
`ArgusTaxToken.sol:219` that the previous spike found is load-bearing against a `mainPool` of zero.

### 3.4 Does the token still need to be fee-on-transfer for anything? — measured: NO, for taxation

Nothing in this spike required the token to skim any transfer. Every fee was taken by the hook from
a plain ERC-20.

**But `_update` does three things, and only one of them is tax.** Read from the contract:

| `_update` responsibility | Lines | Replaced by the hook? |
|---|---|---|
| buy skim / sell surcharge | `:343`–`:382` | **Yes** — measured throughout this spike |
| pre-graduation pool block | `:334`–`:339` | **No.** A `beforeSwap` hook could refuse trades before graduation, but this prototype has no `beforeSwap` permission and does not test it. **UNTESTED.** |
| `_syncShares` → dividend tracker | `:398`, `:404`–`:408` | **No, and out of scope** — see §3.5 |

### 3.5 THE SCOPE BOUNDARY, NOT CROSSED

`_syncShares` is called on **every** transfer and is how the dividend tracker learns balances.
Deleting the `_update` override deletes that too, and what replaces it depends on the
`eligibleSupply` decision, which the brief puts explicitly out of scope and says is still open.

**I stopped here rather than designing around it, as instructed.** It is flagged because it is a
direct consequence of §3.4 and whoever takes that decision needs to know this spike's
recommendation lands on it — not because this spike needed the answer. Nothing above depends on it.

## 4. Q3 — Which currency the fee should be taken in

# **The `0x3600` ERC-20 view. A native fee puts arbitrary recipient code on the swap path and lets one bad recipient brick every trade in the pool.**

### 4.1 Which leg the fee lands on is not a free choice

`Hooks.afterSwap` applies the hook's delta to the **unspecified** leg, and maps it:

```solidity
hookDelta = (params.amountSpecified < 0 == params.zeroForOne)
    ? toBalanceDelta(hookDeltaSpecified, hookDeltaUnspecified)
    : toBalanceDelta(hookDeltaUnspecified, hookDeltaSpecified);
```

For an exact-**input** swap the specified leg is the input, so the fee comes out of the **output**.
Measured consequence, in the ERC-20-quoted pool: a **buy** pays its fee in the **token** (§1.2,
`2202684653571409320656`) and a **sell** pays in **USDC** (§3.1, `336698`). *An `afterSwap`-only
hook therefore does not choose its fee currency — the trade direction does.* Charging in a fixed
currency needs `beforeSwapReturnDelta` as well, which this prototype does not have and did not
test.

### 4.2 A NATIVE fee executes the recipient's code

```
[PASS] test_Q3_nativeFeeInvokesTheRecipientsReceive()
  Q3 native fee delivered, via receive(): 1775009795142
```

Driven through a real native-quoted pool `(0x0, token, fee 10000, spacing 200, hook)` built for
this test, selling token for native so the unspecified leg is currency0. The recipient **counts
what it receives in `receive()`**, so this distinguishes a callback from a bare credit — a balance
check could not.

### 4.3 …and therefore one bad recipient bricks every swap in the pool

```
[PASS] test_Q3_nativeFeeToARejectingRecipientBricksTheSwap()
  Q3: a NATIVE fee puts arbitrary recipient code on the swap path
```

A recipient whose `receive()` reverts makes **the entire swap revert**, because the hook's `take`
runs inside `afterSwap` which runs inside `PoolManager.swap`. Nobody can trade the pool.

**Positive control in the same run**: an accepting recipient, same hook code, same pool shape, same
50,000-token sale — the swap succeeds and the fee lands. So "it reverted" is about the recipient,
not about the pool, the priming or the encoding.

This is not hypothetical for Argus: Arc enforces a **node-level blocklist on native transfers**,
which `ArcPoolFixture` states is not emulable at all. A fee destination that becomes blocklisted
would, under a native fee, take the pool down with it.

### 4.4 The `0x3600` fee does not enter the recipient at all

```
[PASS] test_Q3_erc20QuoteFeeToARejectingRecipientDoesNotBrickTheSwap()
  Q3 ERC-20 fee delivered to a REVERTING receive(): 336698
```

Same hook, same rejecting recipient, same fee size — the swap completes, the fee is delivered, and
`bad.attempts() == 0`: its `receive()` never ran.

**Labelled honestly: this half is SHIM-CONDITIONED in the fork.** Under `ArcNativeUsdcShim` a USDC
transfer is `vm.deal`, which cannot invoke anything, so the fork alone cannot prove it. What makes
it a real result is the **previous spike's mainnet measurement**: 39 real `0x3600` `Transfer` logs,
in successful transactions, into a PoolManager that has **no `receive()` and no `fallback()`** —
which could not have happened if the credit entered the recipient. The fork test's value is
showing the same hook and the same recipient behaving the *opposite* way from the native case.

### 4.5 Gas

```
[PASS] test_Q3_gasOfTakingTheFeeInEachCurrency()
  Q3 whole-swap gas, fee taken in NATIVE : 323414
  Q3 whole-swap gas, fee taken in 0x3600 : 204520
```

**Caveat, stated rather than buried: these are two different pools.** They have different tick
spacing traversals, different liquidity and a different number of initialised ticks crossed, so the
~119k difference is **not** attributable to the fee mechanism alone. I did not isolate the `take`
itself. The honest reading is *"native is not cheaper, and is probably somewhat dearer"*, not a
precise cost.

### 4.6 What the recipient must implement

| Fee currency | Recipient must have | Re-entrancy surface on payout | One bad recipient can brick the pool |
|---|---|---|---|
| `0x3600` ERC-20 view | **nothing** — a contract with zero functions works (§5.1) | **none** | **no** |
| native `0x0` | a working, cheap, non-reverting `receive()` | **yes** — arbitrary code inside `PoolManager.swap` | **yes**, measured |

The native column is the `PUSH_GAS_STIPEND` / park-don't-revert problem `ArgusFeeLocker` already
solved once for v3 — except a hook **cannot** park-and-continue the way `collect()` can, because
its `take` must settle inside the same frame or the unlock will not close.

## 5. Q4 — What the hook forces onto the locker's frozen surface

# **NOTHING. The list stays at 15, and the hook and the locker are separate contracts.**

```
[PASS] test_Q4_lockerAbiIsUntouchedByTheHookDesign()
  Q4 locker functions (unchanged): 15
  Q4 locker receives  (unchanged): 1
  Q4 locker fallbacks (unchanged): 0
```

Read from `out/ArgusFeeLocker.sol/ArgusFeeLocker.json`, the same way the locker's own test does.

Combined with the custody spike's result, the running total for a v4 Argus is:

| Change | Locker's frozen list |
|---|---|
| direct v4 position custody | `+ "unlockCallback(bytes)"` → **15 → 16** |
| **a fee-taking hook** | **+ nothing → still 16** |

### 5.1 Why the hook adds nothing: the recipient needs no surface at all

```
[PASS] test_Q4_feeRecipientNeedsNoSurfaceAtAllForAnErc20Fee()
  Q4 fee delivered to a contract with ZERO functions: 2202684653571409320656
```

The recipient is `NoSurfaceRecipient` — **no functions, no `receive()`, no `fallback()`**. Negative
controls in the same test confirm it really is surfaceless: an arbitrary call fails, and a bare
zero-value call fails (so it has no `receive()`). The hook's fee lands on it anyway, because
`PoolManager.take(currency, to, amount)` on the `0x3600` leg is an ERC-20 credit and never calls
into `to`.

**So the fee recipient can be `ArgusFeeLocker` exactly as it stands** — or any address at all.

### 5.2 They must be separate contracts, and that is forced, not chosen

The hook's address is **mined** and its low 14 bits are consumed by permissions. `ArgusFeeLocker`
is an **EIP-1167 clone target**, deployed per launch by the Portal, and its address is whatever
`Clones` produces. Those two constraints cannot both be satisfied by one contract: a per-launch
clone cannot also land on a mined hook address.

Which means the natural shape is **one hook (mined once, shared by every launch) + one locker clone
per launch**, with the hook's `feeRecipient` being the launch's locker. **But this prototype's
`feeRecipient` is `immutable`, so a shared hook would need per-pool recipient resolution** — a
mapping, or reading the recipient from the pool key, or a factory-deployed hook per launch. **That
is a design question this spike did not answer and §9 lists it as unknown.**

### 5.3 The hook's own surface

```
---- FeeTakingHook external surface ----
  afterSwap(address,(address,address,uint24,int24,address),(bool,int256,uint160),int256,bytes)
  afterSwapCalls()
  feeBps()
  feeRecipient()
  feesTakenCurrency0()
  feesTakenCurrency1()
  takeMode()
  FeeTakingHook entries: 7
```

**Only `afterSwap` is forced.** The other six are the prototype's observability and configuration
getters. A production hook's minimum is one external function — plus, if the fee is native, a
`receive()`.

## 6. Which currency leg each result depends on

Same decomposition discipline as the previous spike: the taxed/traded token is an ordinary ERC-20
with ordinary storage that the shim never touches; the shim stands in only for Arc's native-USDC
precompile behind `0x3600`.

**REAL — no shim in the path:**

- The hook's address, its mined permission bits, and the constructor's refusal of a wrong address
  (§1.1). Pure EVM.
- **A1's central claim** — that the ERC-6909 claim equals the delta *net of fee*. Both the claim
  balance and the fee are read from PoolManager and token storage.
- **A2** — that a second, unhooked pool charges nothing. `afterSwapCalls == 0` is hook storage.
- **A5, A6, A7** — hook invocation counts, `CurrencyNotSettled()`, and the self-swap skip are all
  v4 control flow.
- **§4.2 and §4.3, the native fee results** — a native-quoted pool settles via `settle{value:}` and
  a raw value send, which is plain EVM. **The native pool needs no shim at all**, which the
  previous spike also found and which makes these the strongest results here.
- **§5, all of Q4** — artifact reads and an ERC-20 credit to a surfaceless contract.

**QUOTE-LEG CONDITIONED — the shim moves the USDC:**

- Every **USDC-denominated amount**: the `336698` sell fee (§3.1), the `2202684653571409320656`
  buy fee is *token*-denominated but its *size* follows from a shimmed quote input.
- The **price path** of every swap in a `0x3600`-quoted pool, hence the exact token figures.
- **§4.4** — that an ERC-20 fee does not enter the recipient. Under the shim it *cannot*, so the
  fork is not evidence; the mainnet measurement from the previous spike is, and §4.4 says so.

**The distinction that matters:** every *structural* result — who is invoked, what the delta is net
of, what reverts — is real. What the shim conditions is *how much* was traded, never *whether the
hook was charged*.

## 7. Claims in the brief: CONFIRMED, REFUTED, UNTESTED

### 7.1 CONFIRMED

| Claim | Measurement |
|---|---|
| a transfer-based tax cannot survive v4 — a swapper takes output as an ERC-6909 claim and no ERC-20 transfer happens | re-run here as A1's positive control: `taxAccrued() == 0` on a real swap (§2.1) |
| **the tax has to move into the hook** | the same attack against a hook collects the full 500 bps (§2.1) — the premise of this spike is upheld |
| a hook's ABI is not proof of its permissions; the address is the authority | asserted both ways in the prototype: the constructor refuses a mis-mined address, and A3b shows the PoolManager does not call an unpermitted entry point (§1.1) |
| a swap that moves no liquidity is a silent no-op that reports success | every swap here carries a no-op guard; and the *opposite* failure was hit — see §7.2 item 3 |
| salt mining is cheap enough to ignore | reused from the previous spike, and re-exercised: every hook in this file is mined in-test, several per `setUp`, with no measurable cost |
| Arc `FORK_BLOCK = 18_050_000` works for the whole v4 stack | every test here forks there |
| fork tests must run single-threaded | followed; a transient endpoint **503** was hit once and is discussed in §7.3 |

### 7.2 REFUTED

**1. The brief's implicit framing — that the ERC-6909 vector is the thing to fear — is wrong for a
hook.** The brief exists "to answer whether a hook-taken fee is bypassable the same way." It is
not, and not marginally: the fee is applied to the delta inside `swap()` before redemption is
chosen, so ERC-6909 is *structurally* irrelevant. **The two vectors that do work are different
ones**: a second unhooked pool (A2), and the hook-is-the-swapper skip (A7). A7 is not in the
brief's list at all, and it is the more dangerous of the two because the weakness looks like a
feature.

**2. "no distribution, no split … the split is where the client's open `eligibleSupply` decision
bites and this spike must not need it" — correct, and the boundary held, but the brief implies the
*only* place it bites is distribution.** It also bites `_syncShares` (§3.5): removing the `_update`
override to get the benefits in §3 also removes the tracker's balance feed. That is a consequence
of this spike's recommendation, not of its scope, and it is flagged rather than designed around.

**3. My own first gas measurement for Q2 was wrong by 41×** — 27,215 vs the correct 661 — because I
compared against a fixture that writes a `lastBranch` string on every transfer. Reported in §3.2
because this document would otherwise have published it.

**4. My own first Q3/A5 setUp over-primed a pool.** The previous spike's defect was *under*-priming
(silent no-ops); this one *over*-primed, exhausting a single-sided range and pinning the price at
`MAX_SQRT_RATIO - 1`, so the next swap reverted `PriceLimitAlreadyExceeded(0xfffd..8d25,
0xfffd..8d25)`. Both operands decode to exactly `MAX_SQRT_RATIO - 1`, which is how it was
diagnosed rather than guessed. **A single-sided pool has a narrow band of correct priming and both
edges are traps.**

### 7.3 UNTESTED / NOT CONSTRUCTED — stated as untried, not failed

- **A real router.** Everything here drives `PoolManager.unlock` directly. Whether Arc's
  UniversalRouter exposes the ERC-6909 or self-swap paths to an ordinary user is not established.
  It does not change A1; it changes how *reachable* A7 is.
- **`beforeSwap` / `beforeSwapReturnDelta`.** The prototype is `afterSwap`-only, so charging on the
  *specified* leg — and therefore choosing the fee currency independently of trade direction
  (§4.1) — is untested.
- **Exact-output swaps.** The hook's code handles them (the fee lands on the input) but no test
  drives one.
- **The pre-graduation block** (`ArgusTaxToken.sol:334-339`) re-expressed as a `beforeSwap` refusal.
  Plausible, untested, and it would need a permission bit this prototype does not carry.
- **Flash accounting without a swap** — `take`/`settle` in one unlock. Not attempted. A swap hook
  would not see it, but it also cannot move a price or extract from LPs on its own.
- **A shared hook across many launches.** The prototype's `feeRecipient` is `immutable`, so it is
  one hook per recipient. §5.2 explains why that matters and §9 lists it as unknown.
- **Whether the transient RPC 503 hit mid-run could mask a result.** It was diagnosed as
  infrastructure — the endpoint's own body says *"No answer was obtained, so nothing about the
  result should be assumed"* — and three consecutive `cast block-number` calls immediately after
  succeeded (`19003482/84/87`), while the documented alternate endpoint was returning 502. The
  affected run was re-run whole and passed. **No result in this report comes from a run that saw a
  503.**

## 8. RECOMMENDED SHAPE — my opinion, separated from the measurements

> Everything above this line is measured. Everything below it is judgement, and the decision is not
> mine. If you read only two things, read §2.6 (A7) and §2.2 (A2) — they are the two ways this
> design loses money.

### 8.1 Take the fee in the hook. The premise holds.

The previous spike's conclusion survives contact with the attack surface. A hook-taken fee is
immune to the vector that made a transfer-based tax unworkable, and immune for a structural reason
rather than a lucky one: **the fee is subtracted from the delta inside `swap()`, and redemption is
a later, separate choice.** Nothing a trader does *after* the swap can recover it.

### 8.2 Quote the pool in the `0x3600` ERC-20 view, not native

§4 is decisive and it is the one place where a wrong choice is actively dangerous rather than
merely suboptimal. A native fee:

- executes the recipient's code on **every swap** (§4.2, measured);
- lets **one bad recipient brick the entire pool** (§4.3, measured, with a passing control);
- **cannot** be made safe with the park-don't-revert pattern `ArgusFeeLocker` uses for v3, because
  the hook's `take` must settle inside the same frame or the unlock will not close;
- is exposed to Arc's node-level native blocklist, which is not emulable and therefore not testable;
- and is not cheaper (§4.5).

The ERC-20 view needs the recipient to implement **nothing at all** (§5.1). The only thing native
has going for it is that it needs no test shim — a real benefit for confidence, and not worth a
mechanism that a single blocklisted address can halt.

### 8.3 Treat A2 as a product decision, not a bug to fix

A hook can only tax pools whose `PoolKey` names it, and **anyone can create a pool** (§2.2). There
is no engineering fix; `ArgusTaxToken.sol:237-241` already concedes the v3 form of this, and under
v4 the token cannot even see the rival pool. What can be done is limited and honest:

- **accept it**, and treat the taxed pool as the canonical, liquid one — which is what actually
  determines routing;
- and make sure nothing in the launch *seeds* a second pool by accident.

**Do not** try to recover the lost scope by keeping a token-level tax alongside the hook. That
would reintroduce every problem in §3 — the exemption list, the max-sell clamp, the router-custody
clamp — while still collecting nothing from an ERC-6909 route. It would tax the unsophisticated
only.

### 8.4 The hook must expose NO function that swaps. Ever.

§2.6 is the finding I would put in front of whoever writes the real hook. `Hooks.beforeSwap`,
`afterSwap` and `afterModifyLiquidity` all short-circuit on `msg.sender == address(self)`, so any
"swap through me" convenience — a router integration, a gas-saving wrapper, a rescue path — is a
**complete, permanent, public fee exemption**. Measured: the same hook charged `6681943857628911812001`
on an ordinary swap and **zero** through its own `swapFor`.

I would write that constraint into the hook's own natspec the way `ArgusFeeLocker` documents the
functions it does not have, and freeze the hook's ABI with an enumeration test — **the locker's
`test_externalSurfaceIsExactlyAsIntended` pattern applied to the hook**, whose forbidden list
should include `swap`, `unlock` and `unlockCallback`.

### 8.5 Delete the `_update` override — but that lands on an open decision

§3 says the override is unnecessary for taxation and its removal deletes the exemption list, the
zero-tax max-sell and the router-custody clamp outright. The token becomes a plain ERC-20,
compatible with aggregators and vaults that currently need to special-case it.

**But it also deletes `_syncShares`** (§3.5), and what replaces that depends on the `eligibleSupply`
decision this spike is forbidden to need. **So: recommend the deletion, and make it explicitly
conditional on that decision being taken first.** I am not designing around it here.

### 8.6 What I would build next, in order

1. **A hook with `beforeSwapReturnDelta` as well**, so the fee currency is chosen by policy rather
   than by trade direction (§4.1). Today a buy pays in token and a sell pays in USDC, which makes
   the downstream split two problems instead of one.
2. **The ABI-freeze test for the hook** (§8.4), before any behaviour is added to it.
3. **A router-reachability measurement** — whether Arc's deployed routers expose the A7 or ERC-6909
   paths to ordinary users.

## 9. Still unknown — stated as unknown, not assumed

1. **How a shared hook resolves its fee recipient per launch.** The prototype's `feeRecipient` is
   `immutable`, so it is one hook per recipient. A locker is an EIP-1167 clone per launch and a
   hook address must be mined, so they cannot be the same contract (§5.2). Whether the answer is a
   mapping, a per-launch mined hook, or reading the recipient from pool state is **not decided
   here**.
2. **Whether a deployed Arc router exposes A7 or the ERC-6909 path** to an ordinary user. This
   determines whether A7 is a footgun for us or an open door for everyone.
3. **Exact-output swaps**, and charging on the specified leg via `beforeSwapReturnDelta`.
4. **Whether the pre-graduation block can move into `beforeSwap`** (§3.4). Plausible; untested.
5. **The gas cost attributable to the fee mechanism itself.** §4.5 measures two whole swaps on two
   different pools; the `take` was not isolated.
6. **Everything downstream of the fee** — the split, `eligibleSupply`, the tracker. Out of scope
   and deliberately untouched.
7. **Whether a hook can be upgraded or replaced after launch.** A pool's `PoolKey` contains the
   hook address, so changing the hook means a different pool. Not investigated, and it bears
   directly on how much must be right first time.
8. **Whether `feesTakenCurrency0/1` style accounting is safe against a hostile pool.** Anyone can
   create a pool naming this hook, with any currencies, and the hook will dutifully take a fee on
   it. This prototype has no allowlist. **Not attacked**, and it is the obvious next thing to
   attack.

## 10. What was written, and what was not

**Added — one new file, plus this report:**

| File | Purpose |
|---|---|
| `contracts-ark/SPIKE_V4_HOOK_TAKE.md` | this report |
| `contracts-ark/test/fork/SpikeV4HookTake.t.sol` | the prototype, its controls, and all attacks (23 tests) |

**NOT modified:** anything under `src/` (not one line), `foundry.toml`, `Makefile`, `ArcV4.sol`,
`Arc.sol`, `Fixtures.sol`, `ArcPoolFixture.sol`, `SpikeV4Custody.t.sol`, `SpikeV4Tax.t.sol`,
`SpikeV4Hooks.t.sol`, or either previous report. **No new dependency** — `make setup` remains
sufficient.

Reused by import rather than reimplemented: `DirectCustody` and `V4Swapper`
(`SpikeV4Custody.t.sol`), `MinimalTaxToken` and `V4ClaimSwapper` (`SpikeV4Tax.t.sol`),
`NativeV4Swapper` (`SpikeV4Hooks.t.sol`). **`MinimalTaxToken` is load-bearing**: it is the weakened
target ground rule 5 requires for A1.

### 10.1 The throwaway artefacts, named as throwaway

`FeeTakingHook`, `InertHook`, `SelfSwappingHook`, `BranchOnlyTaxToken`, `V4Donor`,
`V4MultiHopSwapper`, `WrongCurrencySettler`, `NoSurfaceRecipient`, `RejectingRecipient`,
`AcceptingRecipient`. **None of these is production code and none is the design.** Three exist only
to be weakened targets or controls.

### 10.2 Verification

- `forge test --no-match-path 'test/fork/*'` → **308 passed, 0 failed** (unchanged; this spike adds
  no unit tests).
- `forge test --match-path 'test/fork/*' --threads 1` → **160 passed, 0 failed**, exit 0 (was 137
  before this spike; +23).
- This file alone: **23 tests, 6 suites, all passing** —
  `SpikeHookPrototypeTest` 4, `SpikeHookAttackTest` 7, `SpikeHookAttackTwoTest` 2,
  `SpikeHookQ2TokenTest` 3, `SpikeHookQ3CurrencyTest` 4, `SpikeHookQ4SurfaceTest` 3.
- Every swap assertion carries a **no-op guard** requiring non-zero movement in both legs, per
  ground rule 6.
- Every "the hook collected X" assertion has the `InertHook` negative control behind it (§1.3).
- Every failing attack has a positive control in the same run, per ground rule 5.

### 10.3 One fork block

**18,050,000** — the repo's existing `ArcPoolFixture.FORK_BLOCK`. Unlike the previous spike, no
second pin was needed: everything here is deployed by the test itself.

### 10.4 Instrument defects found in this spike's own work

(A third, smaller one: this report first said "21 tests". The suite reports **23**. Counted from
the runner rather than from memory after the fact.)

| # | Defect | What it would have produced | Caught by |
|---|---|---|---|
| 1 | Q2 gas measured against a fixture that writes a `lastBranch` string per transfer | **"27,215 gas saved"** — 41× the truth, and an argument for a change on false grounds | re-measuring against a clean fixture after noticing the fixture's own instrumentation |
| 2 | A5 setUp **over**-primed the hooked pool, exhausting its range | a hard revert, `PriceLimitAlreadyExceeded` — loud, but easy to misread as a finding about multi-hop | decoding both revert operands to `MAX_SQRT_RATIO - 1` |

Defect 1 is the one worth remembering: it is the same class as the previous spike's `lastFees`
storage probe that inverted a gas comparison. **Twice now, in three spikes, the probe has been the
expensive thing.**

### 10.5 How to reproduce

```
cd contracts-ark
make setup
export ARC_RPC_URL=https://rpc.arc-scan.org
forge test --match-path 'test/fork/SpikeV4HookTake.t.sol' --threads 1 -vv
```
