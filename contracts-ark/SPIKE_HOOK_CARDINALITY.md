# Argus on Uniswap v4 — HOOK CARDINALITY & PERMANENCE SPIKE

**Status:** COMPLETE
**Branch:** `spike/v4-hook-cardinality`, based on **`d49f2a5`**
**Chain:** Arc mainnet, chain id 5042
**Date:** 2026-09-04

Answers exactly three open questions from `contracts-ark/V4_DESIGN_CONSTRAINTS.md`:

| This spike | Constraints doc | Question |
|---|---|---|
| **Q1** | §7.2 #7 | A pool's `PoolKey` contains the hook address. What is the migration story if the hook needs fixing after launch? |
| **Q2** | §7.1 #4 | Can one hook serve many launches? |
| **Q3** | §7.1 #1 | Does `afterSwap` alone split the fee currency by trade direction, and does `beforeSwapReturnDelta` fix it or move it? |

**It ships no production code and no deployable hook.** Nothing under `src/` is modified.

---

## 0. Environment & method

Branch `spike/v4-hook-cardinality`, based on **`d49f2a5`** exactly (the head of
`spike/v4-constraints`, i.e. the commit that froze the constraints document).

`lib/` is gitignored working-tree state and survived the branch switch: `forge-std` +
`openzeppelin-contracts`. **No new dependency and no v4 library** — the same decision all four prior
spikes made, for the same reason: importing `v4-core` would let a test typecheck against an npm
package rather than against the deployment at `ArcV4.POOL_MANAGER`.

`forge 1.7.1`, solc 0.8.24, optimizer 200, `evm_version = "cancun"`, `via_ir` OFF. Fork tests
**single-threaded**.

### 0.1 Live state re-checked before anything was built on it

Ground rule 1 says the chain beats this prompt and beats the constraints document. The load-bearing
environmental facts were re-read live, 2026-09-04:

| Fact | Source said | Measured now | Verdict |
|---|---|---|---|
| chain id | 5042 | **5042** (`eth_chainId`) | holds |
| head | 19,087,641 (constraints doc, same day) | **19,130,171** | chain advanced ~42.5k blocks; nothing else changed |
| Arc block `gasLimit` | 30,000,000 (`AUDIT-MAINNET.md`) | **30,000,000** at `latest`, 19,130,000, 19,120,000, 19,100,000, 19,000,000, 18,985,000 and 18,050,000 | holds on all 7 samples |

### 0.2 One correction to the prompt, from the repo

The prompt says a launch *"already costs 6.4M gas **on the sibling chain**"*. **The repo says that
figure is Arc's own**, not a sibling's: `AUDIT-MAINNET.md:913` records `launch()` at **6.44M–6.63M
gas against a block limit of 30,000,000** — measured with `--gas-report` on this repo's own
`ArgusPortalLaunch.t.sol`, forked on Arc mainnet 5042. Repo wins. Q2 re-measures it here rather
than quoting it.

### 0.3 What is inherited and not re-derived

Per the prompt, the constraints document's 24 measurements are established. This spike reuses,
without re-deriving: `test/utils/ArcV4.sol`'s verified interfaces, `ArcPoolFixture`'s real Arc pool
and USDC shim, `FeeTakingHook` / `DirectCustody` / `PosmCustody` / `V4Swapper` from the three prior
spikes, the mined-CREATE2 hook-address fixture, and the 14-bit flag table in
`tools/spike-hook-decode.mjs`.

**It does not inherit the flag POSITIONS for `beforeSwap`.** Every prior spike used only
`afterSwap` (`1 << 6`) and `afterSwapReturnDelta` (`1 << 2`); `BEFORE_SWAP_FLAG = 1 << 7` and
`BEFORE_SWAP_RETURNS_DELTA_FLAG = 1 << 3` have never been exercised in this tree. Q3 proves them by
execution — a wrong bit means the PoolManager silently never calls the hook, which every Q3
assertion would catch.

## Q1 — Is a launched pool permanently married to its hook?

# **YES. A hook defect on a launched token is PERMANENT.** No sequence relocates the principal, because every route to it needs a function the locker does not have — and the locker is the only party that could ever be authorised.

Answered end to end on a real Arc fork at block 18,050,000. `test/fork/SpikeV4HookCardinality.t.sol`,
suites `SpikeQ1PermanenceTest` (8 tests) and `SpikeQ1FallbackTest` (2 tests).

### Q1.0 The marriage, measured rather than read off the struct

Two `PoolKey`s identical in `currency0`, `currency1`, `fee` and `tickSpacing`, differing **only** in
`hooks`:

```
Q1 poolId with hook A: 0x13bbe068cab5aee39b25a77e15d98198f9f981e962fad01a41ed097d891065c1
Q1 poolId with hook B: 0x936980599b5e2afa51226d1c5e34fe59b302038d52a1020aa564bdb98f50f70f
Q1 position-slot liquidity, pool A: 5000000000000000
Q1 position-slot liquidity, pool B: 0
```

Both hooks are real, mined, deployed and carry the exact `0x0044` target; both pools are really
initialized. The **same position slot** — same owner (POSM), same ticks, same salt (the token id) —
is full in A and empty in B. A corrected hook is not a new version of the pool; it is a different
pool with no liquidity in it.

### Q1.1 The holder, and why "locker-shaped" is a measurement here

`LockerShapedV4` is a throwaway retargeting of `src/ArgusFeeLocker.sol` at v4's PositionManager:
`initialize` / `bindPosition` / `collect` / `claim`-shaped surface, `onERC721Received`, `receive()`.
It is **not a proposal**; it exists to carry the real contract's absence set.

`test_Q1_lockerShapeMatchesTheRealLockersAbsenceSet` reads three compiled artifacts and asserts the
same nine forbidden needles — `withdraw`, `rescue`, `sweep`, `emergency`, `decrease`, `transferFrom`,
`safeTransferFrom`, `approve`, `Owner` — are absent from **the real `ArgusFeeLocker`** and from the
stand-in.

```
Q1 real ArgusFeeLocker external fns: 15
Q1 stand-in external fns           : 8
Q1 positive-control external fns   : 4
```

**The control is what makes that mean anything:** the identical matcher run against
`UnlockedPosmHolder` **finds** `decreaseAndTake`, and finds `onERC721Received` inside the stand-in's
own ABI. So a clean result is a clean contract, not a blind matcher or an unreadable file.

**The one line Q1 actually turns on.** v4 has no `collect` entry point — a fee harvest **is** a
`DECREASE_LIQUIDITY` of zero. So the difference between "harvest the fees" and "withdraw the
principal" is one number in one `abi.encode`, and on the locker that number is the literal `0`, not
a parameter, not a storage read, not a branch.

### Q1.2 Every route to the principal, with the exact call and the exact revert

| # | Route | Exact call | Result |
|---|---|---|---|
| 1 | stranger decreases the locked position | `PositionManager.modifyLiquidities(DECREASE_LIQUIDITY(id, 5e15) ‖ TAKE_PAIR, deadline)` as `0xA77ACC` | **REVERT `0x0ca968d8` = `NotApproved(0x…a77acc)`** |
| 2 | stranger takes the NFT | `PositionManager.transferFrom(locker, attacker, id)` | **REVERT `Error("NOT_AUTHORIZED")`** (`0x08c379a0`) |
| 3 | ERC-1271 `permit` (C-14) | `PositionManager.permit(attacker, id, deadline, 0, 65 zero bytes)` | **REVERT, EMPTY (0 bytes)**; `getApproved` stays `address(0)` |
| 4 | skip POSM, ask the PoolManager | `PoolManager.unlock` → `modifyLiquidity(keyA, [lo,hi], −5e15, salt 0)` from a stranger's own unlocker | **REVERT `0x93dafdf1` = `SafeCastOverflow()`** |
| 5 | the locker's own surface, exhaustively | `collect()`, then `initialize`, then `bindPosition` | `collect()` **succeeds**, harvests `49999` USDC units, principal unchanged; the other two are one-shot and already spent |

Every selector above was resolved by `keccak256` of the signature (`cast sig`), not guessed from a
lookup service.

**Route 4 needs its control, and it has one in the same test.** A refusal there could mean "strangers
cannot remove liquidity" or "this unlocker is broken". Measured: the *same* `RawUnlocker`, in the
same test function, **opens and then closes a position of its own** in the same pool
(`amount0 < 0` on the open, `> 0` on the close). `modifyLiquidity` credits `msg.sender`, so a
stranger's negative delta is applied to a slot that holds nothing and `LiquidityMath.addDelta`
underflows — hence `SafeCastOverflow()`, which is a *different* refusal from routes 1–3 and worth
naming: the PoolManager does not reject the caller, it computes `0 − 5e15` and reverts on the maths.

### Q1.3 The control that makes the answer a finding rather than a failure

`test_Q1_positiveControl_aHolderWithADecreasePathRelocatesTheSameLiquidity`. Identical custody model
(a contract holding a v4 POSM NFT), identical PositionManager, **identical calldata shape**, one
difference: the holder has a decrease path.

```
Q1 control: token recovered from pool A: 89585184081150049826911
Q1 control: token spent minting pool B : 89585184081150049826912
Q1 control: rounding shortfall (wei)   : 1
Q1 control: pool B slot liquidity after : 5000000000000000
Q1 control: RELOCATION IS POSSIBLE for a holder that has the path
```

Relocation across hooks is **not** forbidden by v4. It is two ordinary calls. **The locker's surface
is the whole of the obstacle.**

*(The 1-wei rounding shortfall is real and was measured the hard way: v4 rounds the deposit for a
given liquidity UP and the withdrawal of the same liquidity DOWN, so the control first failed with
Permit2's `TRANSFER_FROM_FAILED` — which would have read as "relocation is impossible" for a reason
with nothing to do with hooks. A 1e18 buffer, asserted to be under a thousandth of the principal,
covers it; the consumption is reported above.)*

### Q1.4 So: is a hook defect permanent? — stated plainly

**Yes, on a launch whose LP is held by a contract with `ArgusFeeLocker`'s absence set.**

The reasoning chain is short and every link is measured, not argued:

1. The hook address is inside the `PoolKey`, so a corrected hook is a **different `PoolId`** (Q1.0).
2. Moving the principal to that new pool requires a `DECREASE_LIQUIDITY` with non-zero liquidity, or
   a transfer of the NFT.
3. **Only the position's owner or an approved party can do either** (routes 1, 2).
4. The owner is the locker. The locker has neither function, and **has no owner and no upgrade path
   to gain one** — `initialize` and `bindPosition` are one-shot and spent, and there is no setter.
5. The only remaining way to become "approved" is `permit`, which needs the owner to answer
   ERC-1271; the locker cannot (route 3, confirming C-14).
6. Going around POSM to the PoolManager fails because `modifyLiquidity` acts on `msg.sender`'s own
   slot (route 4).

**There is no sequence. Not a slow one, not an expensive one, not a governance one.** Every later PR
needs this before it is written: on this architecture, **the hook must be right the first time,
because the pool it is named in is the only pool that launch's liquidity will ever be in.**

One consequence worth stating separately, because it is the part a reviewer will want to argue with:
this is a property of the **locker**, not of v4. The same launch with a locker that had *any*
authorised relocation path would be fixable — and would, by exactly the same function, be
rug-able. **The permanence and the lock are the same property.** This spike does not recommend
which side of that to be on; it measures that they are not separable by anything short of adding a
function to the locker.

### Q1.45 A note for whoever writes the direct-custody version

Everything above is the **NFT model**, which is the client's choice (constraints §3.2). Under
**direct** custody the harvest-vs-withdraw distinction is not a literal `0` in an action's params —
it is the **sign of an `int256` argument**.

Measured, on the prior spike's `DirectCustody` fixture (**a throwaway, not a proposal**):

```
Q1.6 principal returned to the custody contract: 89585184081150049826911
Q1.6: under DIRECT custody the harvest/withdraw distinction is an argument SIGN
Q1.6: and the same contract then re-opens the position in the hook-B pool
```

A stranger with no approval of any kind called `open(-LIQUIDITY)` — the same entry point the harvest
uses — and the position emptied. **Stated precisely, because an "attacker drained it" summary would
be wrong:** `_resolve` takes to `address(this)`, so the principal lands in the custody contract, and
the attacker's balance is asserted to be `0`. It is a forced-unwind / griefing primitive, not theft.

**And then the relocation the NFT locker could not perform is one more call away:** the same contract
was reconfigured to `keyB` and re-opened the identical position in the **hook-B** pool, in the same
test.

This is not a finding about anything anyone proposed. It is the cheapest available demonstration
that the two custody models put the same one-number distinction in **structurally different places**
— an absence in one, a `require` in the other — and that Q1's answer is a property of the holder's
surface rather than of v4.

### Q1.5 The fallback: a broken hook whose liquidity stays

`SpikeQ1FallbackTest`. A pool whose hook reverts in `afterSwap`, with a locker-held position already
in it and fees already accrued.

*(The hook is broken by a switch. **That is a stand-in for a mechanism this engagement already
measured live, not an invented failure:** C-20 measured that a NATIVE-denominated fee puts the
recipient's `receive()` inside `PoolManager.swap` and that a rejecting recipient makes the whole swap
revert — the identical state, reached with the hook's code never changing. The switch is used only
to reach it on the `0x3600` pool shape the rest of this file uses.)*

| Question | Measured answer |
|---|---|
| Can anyone still trade it? | **No, in either direction.** Buy and sell both revert `0x90bfb865` |
| Can fees already accrued still be collected? | **Yes.** `locker.collect()` returned `49999` USDC units *after* the break |
| Can liquidity still be ADDED? | **Yes.** A second position minted into the broken pool: slot liquidity `5e15` |
| Can new fees ever accrue? | **No.** A second `collect()` returned `0, 0` |
| Is the principal any more reachable? | **No.** A stranger's decrease still reverts `NotApproved` |
| Positive control, same run | The unbroken sibling pool still trades and its hook still charges |

The revert decodes completely, and all four fields were confirmed by `keccak256`:

```
WrappedError(
  address 0x3755…0044,          <- the hook
  bytes4  0xb47b2fb1,           <- afterSwap(address,(…),(…),int256,bytes)
  bytes   0xba6ed324,           <- HookIsBroken()   (the hook's own revert)
  bytes   0xa9e35b2f            <- HookCallFailed()
)                                = 0x90bfb865
```

**So the position becomes inert, not unsafe.** The liquidity is untouchable, the token is untradeable
through that pool, the already-earned fees are still harvestable exactly once, and nothing new is
ever earned. The reason the harvest survives is C-13: a swap-only hook is not called on
`modifyLiquidity`, and v4's fee harvest *is* a `modifyLiquidity` — so the broken hook is not on the
collect path at all. **A hook with a liquidity permission would take that last survival away**, and
nothing measured here bounds that case.

One thing this does **not** say: the token is not stranded, only *that pool* is. C-8 already
measured that anyone may create a rival pool naming `hooks = address(0)`, and trading would move
there — untaxed, and without the locked liquidity.


## Q2 — One hook per launch, or one shared?

Open question 7.1 #4. **No recommendation is made or implied.** This reports what each costs and
what each requires to exist.

`SpikeQ2CardinalityTest`, 10 tests. `SharedRecipientHook` is byte-for-byte `FeeTakingHook` with the
`immutable feeRecipient` replaced by `mapping(bytes32 => address) recipientOf` plus a registrar —
**identical in every other respect on purpose**, because a difference measured between two contracts
that also differ in something else is not a measurement of the recipient lookup.

### Q2.1 Per-launch hook — mining and deployment

Mining is **off-chain** work and is reported in tries. Deployment is **on-chain** and is reported in
gas. The two are not added and must not be.

| | Measured |
|---|---|
| hook creation-code size | **2,232 bytes** |
| hook runtime-code size | **1,947 bytes** |
| mining tries, n = 8 distinct recipients | min **2,795** · mean **17,694** · max **41,508** |
| CREATE2 deployment gas | **423,016**, min = mean = max over 8 deploys |

The mining spread is wide and that is expected — it is a geometric distribution with p = 2⁻¹⁴, so a
mean near 16,384 is the theoretical figure and 17,694 over n = 8 is consistent with it. **This
neither confirms nor refutes [TAX] §6's 13,206 over 20 runs; n = 8 is too few to distinguish them,
and it is reported as a spread rather than as a headline mean.** Deployment gas is exactly constant
because the runtime is identical and only the constructor argument differs.

### Q2.2 Does a per-launch hook fit inside a launch transaction?

**Yes, with a very large margin.** The claim was re-measured rather than quoted.

**The v3 launch, re-measured live at `d49f2a5`** — `forge test --match-path
'test/fork/ArgusPortalLaunch.t.sol' --gas-report`:

```
| launch | 6459952 | 6529120 | 6481968 | 6648984 | 6 |
           min       avg       median    max      calls
```

`AUDIT-MAINNET.md:913` recorded 6,436,607 / 6,505,775 / 6,625,639. **Confirmed in substance**; the
small upward drift is the source having moved since that measurement.

**The three on-chain steps a v4 launch adds:**

| Step | Gas |
|---|---|
| CREATE2 the mined hook | **423,016** |
| `PoolManager.initialize` | **32,861** |
| POSM mint of the LP position | **294,202** |
| **v4 launch CORE total** | **750,079** |

Against Arc's block `gasLimit` of **30,000,000** — re-read live on seven blocks, all 30,000,000 —
that core is **250 basis points of a block, i.e. 2.5%.**

The number that answers the question as asked is the **net addition**: a per-launch mined hook adds
**423,016 gas**, which is **+6.4%** on the largest observed `launch()` (6,648,984). Even naively
summed, hook plus the whole existing v3 launch is **7,072,000 gas = 23.6% of a block**. **The mined
address is not a gas problem.**

*(One thing this does not settle: a v4 launch would not simply add these to a v3 launch — it would
replace the v3 `createPool` + NPM mint with `initialize` + POSM mint. The comparison above is
deliberately the pessimistic one.)*

### Q2.3 Shared hook — the swap-path overhead every trader pays forever

Each measurement is its own test function, so each runs against a byte-identical freshly-initialized
pair of pools at the same fork block. Both pools are `(token, USDC, fee 10000, spacing 200)` and
differ **only in the hook address** — which, per Q1.0, is already enough to make them different
pools.

| | Immutable recipient | Shared, registered | Delta |
|---|---|---|---|
| COLD — first swap on a fresh pool | **228,337** | **231,161** | **+2,824** |
| WARM — second swap, same tx | **74,204** | **75,028** | **+824** |

**The comparability control fired, and it was right.** An earlier revision separated the two pools by
`tickSpacing` instead of by hook address. The control — *the two hooks must charge the identical fee
on the identical swap* — failed with `2202684653571409320656 != 2188001839556661917789`: different
spacings snap to different ranges, so the same input produced a different output and a different fee,
and the gas comparison would have been between two different swaps. After the fix both hooks charge
**2202684653571409320656** to the wei, and both swaps move identical `delta0` and `delta1`.

That figure is also the same fee [TAKE] §2.1 and C-2/C-6 recorded on the same pool shape, which is a
free cross-check across two spikes.

**Registration:** `register()` costs **26,873 gas**, once per pool, paid by the registrar. A stranger
is refused and a second registration of the same pool is refused; the recipient is not overwritten.

### Q2.4 The failure mode the shared model has and the per-launch model cannot

C-8 measured that **anyone** may create a pool naming any hook. Under the shared model such a pool
resolves `recipientOf[id] == address(0)`, and:

```
Q2b unregistered-pool revert selector: 0x90bfb865
```

decoding, all selectors confirmed by `keccak256`, to a nested pair:

```
WrappedError(
  0xc91f…8044,               <- the shared hook
  0xb47b2fb1,                <- afterSwap
  WrappedError(
    0x1d14…f211,             <- the launched token
    0xa9059cbb,              <- transfer
    ERC20InvalidReceiver(0x0),   = 0xec442f05
    HookCallFailed()
  ),
  HookCallFailed()
)
```

**An unregistered pool naming the shared hook is untradeable.** Positive control in the same run: the
*registered* pool on the *same hook* trades and pays its fee.

Two things follow, and neither is a recommendation:

- The failure is **loud, not silent** — nobody's fee is silently burned to `address(0)`, because the
  ERC-20 refuses the transfer. **That is a property of the token leg, which in this fork is a real
  OpenZeppelin ERC-20 and not the `0x3600` shim.** The test drives a BUY specifically so the fee
  lands on that leg. On the quote leg the behaviour is not measured here.
- It is nonetheless a **denial-of-service surface that the immutable model does not have at all**: an
  immutable-recipient hook has no unregistered state to be in.

### Q2.5 The surface each model forces to exist

Read from the compiled artifacts, not from the source:

| | Immutable recipient (7 fns) | Shared recipient (8 fns) |
|---|---|---|
| | `afterSwap(...)` | `afterSwap(...)` |
| | `afterSwapCalls()` | `afterSwapCalls()` |
| | `feeBps()` | `feeBps()` |
| | `feeRecipient()` | — |
| | `feesTakenCurrency0/1()` | `feesTakenCurrency0/1()` |
| | `takeMode()` | — |
| | — | **`recipientOf(bytes32)`** |
| | — | **`register((address,address,uint24,int24,address),address)`** |
| | — | **`registrar()`** |

**What each requires to exist, stated as requirements rather than costs:**

| | Per-launch hook | Shared hook |
|---|---|---|
| Address | a **mined** CREATE2 address per launch, exact 14-bit target (C-5) | one mined address, ever |
| Deployment | 423,016 gas per launch | once |
| Mutable state deciding where money goes | **none** | one mapping entry per pool |
| A privileged writer | **none** | a registrar, and a rule for who it is and whether it can ever change |
| Per-swap cost paid by traders | baseline | **+824 warm / +2,824 cold**, forever |
| Behaviour on a hostile pool naming it (C-8) | fee goes to the immutable recipient | **the pool is untradeable until registered** |
| Blast radius of a hook defect | one launch | **every launch that named it** — and by Q1, none of them can move |

That last row is Q1 and Q2 meeting, and it is the only place this spike will let them touch: Q1
measured that a hook defect cannot be escaped by relocating liquidity. Under the shared model one
defect is one defect on every pool that named the hook; under the per-launch model it is one defect
per launch. **This spike does not weigh those against the costs above — that is the architecture
decision it was told not to make.**

## Q3 — Does an afterSwap-only fee split the currency?

# **YES — and `beforeSwapReturnDelta` alone does NOT fix it, it INVERTS it. A single fee currency requires BOTH permissions and a per-direction branch inside the hook.**

Open question 7.1 #1. `SpikeQ3CurrencyTest`, 4 tests, all on one pool shape:
`currency0` = the launched token (a real OpenZeppelin ERC-20 in this fork), `currency1` = Arc `0x3600`
USDC, fee 10000, spacing 200, single-sided token position above spot, primed into range.

`BeforeSwapFeeHook` and `SingleCurrencyFeeHook` are **new throwaway prototypes written for this
spike** — the second prototype the prompt authorised. No distribution, no split, no owner, no setters.

### Q3.1 `afterSwap` alone — both directions, one pool, fee measured

| Direction | Fee currency | Amount |
|---|---|---|
| **BUY** (USDC → token, exact input 5,000,000 USDC units) | **currency0 = the TOKEN** | **2,304,170,425,595,625,229,990** wei (18dp) |
| **SELL** (token → USDC, exact input 50,000e18) | **currency1 = USDC** | **265,662** units (6dp) |

Each direction paid **exactly zero** in the other currency, and in both cases the recipient's **real
balance movement equals the hook's own counter** — asserted, because a test watching only one of
those could not tell an accounting bug from a fee.

**C-10 CONFIRMED**, and now driven both ways on a single pool with the fee measured, which [TAKE]
§4.1 had not done.

### Q3.2 `beforeSwapReturnDelta` alone — the split is INVERTED, not removed

| Direction | Fee currency | Amount |
|---|---|---|
| **BUY** | **currency1 = USDC** | **250,000** units |
| **SELL** | **currency0 = the TOKEN** | **2,500,000,000,000,000,000,000** wei |

**The flags are proven by execution, not transcribed.** `BEFORE_SWAP_FLAG = 1 << 7` and
`BEFORE_SWAP_RETURNS_DELTA_FLAG = 1 << 3` had never been exercised anywhere in this tree. The hook's
mined address is asserted to carry exactly `0x0088`, `beforeSwapCalls` is asserted to be `0` before
the pool exists and **greater than 0 after the first swap** — if either bit were wrong the
PoolManager would silently never call the hook and the pool would trade with no fee at all, which is
precisely what that assertion catches. It reached **3** calls across the three swaps. The hook has
**no `afterSwap` function at all**, so its address permits nothing it cannot serve.

**So the answer to "does it solve it or move it?" is: it moves it.** `afterSwap`'s delta lands on the
UNSPECIFIED leg; `beforeSwap`'s specified-delta lands on the SPECIFIED leg. For exact-input swaps the
specified leg **is** the input and the unspecified leg **is** the output, so the two mechanisms are
mirror images and each is direction-dependent in the opposite sense.

**A second, unlooked-for difference, and it is the more useful finding of the two.** A `beforeSwap`
fee is a fraction of the **input**, which the caller states, so it is exactly `feeBps` every time:
250,000 is exactly 5% of 5,000,000, and 2,500,000,000,000,000,000,000 is exactly 5% of 50,000e18. An
`afterSwap` fee is a fraction of the **output**, so it is price- and depth-dependent: 265,662 is 5%
of whatever that sale happened to fetch. **One is a quoted rate; the other is a rate on a number
nobody knows until the swap has run.** Nothing in the constraints document records this and it was
not what the test was looking for.

### Q3.3 Both permissions — a single fee currency, measured

`SingleCurrencyFeeHook`, address mined to `0x00cc`
(`BEFORE_SWAP | AFTER_SWAP | BEFORE_SWAP_RETURNS_DELTA | AFTER_SWAP_RETURNS_DELTA`), targeting USDC.
It takes in `beforeSwap` when the **specified** leg is USDC, and in `afterSwap` when the
**unspecified** leg is USDC.

| Direction | Fee in USDC | Fee in TOKEN | Taken by |
|---|---|---|---|
| **BUY** | **250,000** | **0** | `beforeSwap` (1 take, 0 afterSwap takes) |
| **SELL** | **264,908** | **0** | `afterSwap` (1 take, 0 beforeSwap takes) |

**Which callback did it is asserted, not inferred from the totals** — the hook counts its takes
separately per callback. And **both callbacks ran on every swap** (`beforeSwapCalls` and
`afterSwapCalls` each > 2), so the branch is inside the hook rather than the PoolManager skipping a
callback.

**So a single fee currency is achievable, and here is exactly what it costs to have:**

1. **Both permission pairs**, so the mined address is `0x00cc` rather than `0x0044` — a wider
   permission surface, and every unpermitted bit still has to be clear (C-5).
2. **A per-direction branch inside the hook**, on the swap path, for every trade.
3. **The economic shape changes direction by direction.** On the buy the fee now comes out of the
   *input*: only 4,750,000 of the buyer's 5,000,000 USDC reaches the pool, so the buyer receives
   *less token* than under the `afterSwap` hook, rather than receiving the token and losing a slice
   of it. On the sell nothing changes; it is still the output.
4. **A measurable second-order effect.** The sell fee is **264,908** here against **265,662** in the
   same-run `afterSwap`-only control on an identically-sized pool — because the buy that preceded it
   skimmed its fee *before* the pool saw it, so less USDC moved the price and the later sale fetched
   slightly less. **Taking the fee earlier changes the pool's state, not just the accounting.**

*(The control test `test_Q3c_control_theSameSwapsUnderTheAfterSwapOnlyHook` exists so that number has
something to be read against: same swaps, same rate, same shape, `afterSwap` only — BUY delta0
`+43,779,238,086,316,879,369,822`, delta1 `−5,000,000`; SELL delta0 `−50,000,000,000,000,000,000,000`,
delta1 `+5,047,582`.)*

### Q3.4 One thing this does NOT answer

**Exact-output swaps.** Both new prototypes `revert ExactOutputNotModelled()` rather than sign a
delta for a case nothing drives. That is open question 7.1 #3 and it stays open — refusing is the
honest response, and a hook that guessed there would be a hook whose exact-output behaviour was
never measured.

## Claims in the constraints document CONFIRMED

Re-measured in this session, not transcribed. Only claims this spike actually exercised are listed;
the rest are untouched, not endorsed.

| Claim | Where | How it was re-measured here |
|---|---|---|
| chain id **5042** | §0.1 | `eth_chainId` → 5042, live |
| Arc block `gasLimit` **30,000,000** | `AUDIT-MAINNET.md:913` | 7 blocks sampled from 18,050,000 to `latest`, all 30,000,000 |
| `launch()` costs **~6.4–6.6M gas** | `AUDIT-MAINNET.md:913` | **CONFIRMED in substance**, re-run: 6,459,952 / 6,529,120 / 6,648,984 over 6 calls |
| **C-4** — a swap into a range pinned at its price limit REVERTS | §2 | **CONFIRMED the hard way.** Q3's first revision over-primed and got `PriceLimitAlreadyExceeded(0xfffd…8d25, 0xfffd…8d25)` = `0x7c9c6e8f`, both operands `MAX_SQRT_RATIO − 1`, exactly as recorded |
| **C-5** — a hook's permissions are its address, an EXACT 14-bit target | §2 | **CONFIRMED and EXTENDED to two flag combinations never exercised in this tree**: `0x0088` (beforeSwap pair) and `0x00cc` (all four). Both mined, both asserted, both really called by the PoolManager |
| **C-8** — a hook can only tax pools whose `PoolKey` names it, and anyone may create a pool | §2 | Used as the premise for Q1.0 and for Q2.4's unregistered-pool case |
| **C-10** — with `afterSwap` alone the trade direction chooses the fee currency | §2 | **CONFIRMED, and driven both directions on one pool with the fee measured** — which [TAKE] §4.1 had not done. Q3.1 |
| **C-13** — a swap-only hook does not fire on `modifyLiquidity`, so no exemption list is needed | §2 | **CONFIRMED twice, and it is load-bearing for Q1.5**: on a pool whose hook reverts every swap, the locker's `collect()` still harvested `49999` and a fresh position still minted |
| **C-14** — the locker's `permit` immunity rests on having no `isValidSignature` and no way to answer one | §2, §4 | **CONFIRMED against a differently-shaped surfaceless holder**: 65 zero bytes → **empty revert, `ret.length == 0`, asserted**, `getApproved` stayed `address(0)` |
| **C-16** — the two Permit2 approvals are a MINTER requirement, not the holder's | §2, §4.1 | **CONFIRMED structurally throughout**: the locker arms nothing, a separate `PosmCustody` pays every mint, and the locker still collects |
| **C-2 / C-6's fee figure** `2202684653571409320656` | §2 | **Reproduced independently** on the same pool shape by both Q2 hooks, to the wei — a free cross-spike cross-check |
| **C-21** — a selector's presence proves nothing; only a call does | §2 | Followed. Every revert selector in this report was resolved by `keccak256` of the signature (`cast sig`), and every flag position was proven by the PoolManager actually calling the hook |
| fork tests must run single-threaded | all | followed; **194 fork tests pass, 0 failed** |

## Claims in the constraints document REFUTED

**None.** Every constraint this spike touched held as written. That is stated plainly rather than
manufacturing a refutation.

Three items are **corrections or sharpenings**, and each is somewhere a later PR could inherit the
wrong emphasis:

**X-1. The prompt's "6.4M gas on the sibling chain" — CORRECTED FROM THE REPO.** That figure is
**Arc's own**, measured on this repo's own `ArgusPortalLaunch.t.sol` forked on chain 5042
(`AUDIT-MAINNET.md:913`). No sibling chain is involved. Re-measured live at `d49f2a5`: 6,459,952 min
/ 6,529,120 avg / 6,648,984 max. **Repo wins over the prompt**, per ground rule 1.

**X-2. [TAX] §6's mining cost of "13,206 tries mean over 20 runs" — NEITHER CONFIRMED NOR REFUTED,
and this spike is not powered to do either.** Measured here over **n = 8**: min 2,795, mean 17,694,
max 41,508. Mining a 14-bit target is geometric with p = 2⁻¹⁴, whose theoretical mean is 16,384 and
whose standard deviation is the same size as its mean, so eight samples cannot separate 13,206 from
16,384. **Reported as a spread, deliberately not as a headline mean.** Nothing in this spike turns on
which it is: the *deployment* cost, which does matter, is exactly constant at 423,016 gas.

**X-3. C-15 (`onERC721Received` is not required to hold a v4 position) was NOT re-measured here.**
Both holders in this file happen to implement it. So this spike neither supports nor undermines it;
it is simply out of the measurement.

## Which results depend on the USDC shim

C-24 records that any operation moving the `0x3600` quote leg is emulated, while the traded token's
own ERC-20 storage is real. Applied honestly to this report:

**SHIM-CONDITIONED — every quote-leg (`currency1`) amount:**

- Q1: the `49999` USDC units the locker collected, in every place it appears.
- Q2: the `2202684653571409320656` fee figure is on the **token** leg and is real, but the swaps that
  produced it moved USDC through the shim.
- Q2: **all four swap-gas numbers** (228,337 / 231,161 / 74,204 / 75,028). A shimmed USDC transfer is
  `vm.deal`, not Arc's precompile, so these are **not Arc's real swap gas**. **The DELTAS (+2,824
  cold, +824 warm) are shim-neutral**, because both sides pay the identical shimmed cost on the
  identical swap — that is what the comparability control establishes.
- Q3: `265662`, `250000`, `264908`, and the `−5,000,000` / `+5,047,582` quote deltas.
- Q2: the POSM mint gas (294,202) syncs and settles both currencies, so it is partly shim-touched.

**NOT SHIM-DEPENDENT:**

- Every **`PoolId`** and every position-slot read — pure hashing and PoolManager storage.
- **Every revert in Q1's route table** (`NotApproved`, `NOT_AUTHORIZED`, the empty ERC-1271 revert,
  `SafeCastOverflow`) — authorisation and arithmetic, no currency moved.
- **Every token-leg (`currency0`) amount**: `2304170425595625229990`, `2500000000000000000000`,
  `89585184081150049826911`, `43779238086316879369822`, `−50,000e18`. These are a real OpenZeppelin
  ERC-20's own storage.
- **Q2.4's `ERC20InvalidReceiver(0x0)`** — the test drives a BUY specifically so the fee lands on the
  real token leg. Had it been driven as a sell, the result would have been the shim's behaviour and
  worth nothing.
- **Hook mining tries, creation/runtime code sizes, and the 423,016 CREATE2 deploy gas** — no
  currency involved.
- `PoolManager.initialize` gas (32,861).
- Every ABI enumeration, and every `keccak256`-confirmed selector.

**A native-quoted pool would need no shim at all** ([TAX] §5.1) and **nothing in Q3 was re-run
natively** — see the unknowns below.

## Still unknown

Stated as unknown, not assumed.

1. **Exact-output swaps.** Both new Q3 prototypes `revert ExactOutputNotModelled()` rather than sign
   a delta for a case nothing drives. Constraints §7.1 #3 stays open.
2. **Everything in Q3 on a NATIVE-quoted pool.** C-19/C-20 measured that the native leg behaves
   differently (it invokes the recipient's `receive()`, and a rejecting recipient bricks the pool).
   Q3 was `0x3600`-quoted throughout, so **none of its currency results has been re-run natively**,
   and the `beforeSwap` take in particular has never touched a native leg.
3. **Whether a hook holding a LIQUIDITY permission would also block the harvest on a broken pool.**
   Q1.5's one surviving capability — fees stay collectable — exists only because the hook is
   swap-only (C-13). A hook with `beforeRemoveLiquidity` or `afterRemoveLiquidity` would sit on the
   collect path too, and **that case was not built**. It would remove the last thing that still works
   on a broken pool.
4. **Q2.4's unregistered-pool behaviour on the QUOTE leg.** Only the token leg was driven, on purpose,
   to keep the result shim-free.
5. **Whether the real mining mean is nearer 13,206 or 16,384** — n = 8 here, n = 20 in [TAX] §6,
   neither enough.
6. **What a direct-custody locker's absence set would actually be.** Q1.45 measured the prior spike's
   *throwaway* `DirectCustody`, which has no guard at all; nobody has written the guarded version, so
   nothing here says what it would cost or expose.
7. **Long-run behaviour.** Every result is one or two positions and a handful of swaps at one pinned
   block, in pools these tests created. Nothing here says anything about many positions, tick
   crossings at scale, or a position going fully out of range and back — the same limit constraints
   §8 item 4 records.
8. **Whether a hook that anyone can name in a `PoolKey` is safe against a genuinely hostile pool.**
   Q2.4 measured one specific consequence for the shared model. Constraints §8 item 7 — "never
   attacked" — is still never attacked.
9. **Whether any of Q2's gas figures survive on Arc's real node.** They are revm-at-cancun numbers
   with a shimmed quote leg. The `AUDIT-MAINNET.md` warning that "gas is not the chain's gas" applies
   here in full.

## Verification

- `forge test --no-match-path 'test/fork/*'` → **308 passed, 0 failed**, exit 0 (unchanged; this
  spike adds no unit tests).
- `forge test --match-path 'test/fork/*' --threads 1` → **194 passed, 0 failed**, exit 0 (was 169;
  **+25**, and the constraints document's own 169 all still pass).
- This file alone: **25 tests across 4 suites** — `SpikeQ1PermanenceTest` **9**, `SpikeQ1FallbackTest` **2**,
  `SpikeQ2CardinalityTest` **10**, `SpikeQ3CurrencyTest` **4**.
- **No RPC 429 or 503 was seen in any run of this session.** Every failure encountered was
  deterministic and reproducible, and each is recorded above with its cause; none was infrastructure.

### Fork block

**18,050,000** for everything — the repo's existing `ArcPoolFixture.FORK_BLOCK`. Unlike the
constraints spike, nothing here reads a live hook, so the later 18,985,000 pin is not needed.

### How to reproduce

```
cd contracts-ark
make setup
export ARC_RPC_URL=https://rpc.arc-scan.org

forge test --match-path 'test/fork/SpikeV4HookCardinality.t.sol' --threads 1 -vv

# Q2.2's v3 launch baseline
forge test --match-path 'test/fork/ArgusPortalLaunch.t.sol' --threads 1 --gas-report
```

## The instrument defects this spike's own controls caught

Recorded because four spikes running before this one caught five between them, always by a control
rather than by review, and the pattern is the strongest argument for keeping the discipline.

| # | The defect | What caught it | What it would have published |
|---|---|---|---|
| 1 | Asserted the principal on `StateView.getLiquidity(poolId)`, which is liquidity **active at the current tick** — and every position here is single-sided *above* spot, so it reads **0** with a full position in place | its own assertion, `pool A has no liquidity` | "the locker's principal never moved" and "there was never any principal" would have been the same number |
| 2 | The forbidden-name matcher's control needle was `approve` against a function called `armApprovals` — case-sensitive, so the control could not fire | the control's own failure | a matcher whose liveness was never actually demonstrated |
| 3 | Q2's two pools were separated by `tickSpacing`, so they snapped to different ranges and the same swap produced a different output and a different fee | **the comparability control** (`2202684653571409320656 != 2188001839556661917789`) | a swap-gas comparison between two different swaps, published as the cost of a mapping lookup |
| 4 | Q3 primed with 20 USDC into a `5e15` / 20-spacing range, exhausting it and pinning the pool at `MAX_SQRT_RATIO − 1` | the next buy reverting `PriceLimitAlreadyExceeded` | nothing — it was loud. But it is **C-4's second edge hit again by a spike that had read about it**, which is why the fix is an interval assertion (`tickLower ≤ tick < tickUpper`) rather than a bigger number |
| 5 | Q1.5's step-5 add-liquidity ran after the price had entered the range, making it two-sided, with no quote-side Permit2 allowance armed | Permit2's `AllowanceExpired(uint256)` = `0xd81b2f2e` | plausibly readable as "a broken pool refuses liquidity" — the opposite of the true answer |
| 6 | The Q1 relocation control was 1 wei short of re-minting the identical liquidity, because v4 rounds deposits up and withdrawals down | Permit2's `TRANSFER_FROM_FAILED` | **"relocation is impossible"** — the exact wrong headline, for a reason with nothing to do with hooks |

Six defects, six caught by an assertion or a control, none by review. **Two of them (#1 and #6) would
have produced a WRONG ANSWER TO Q1 in the same direction the spike was already leaning**, which is
the case controls exist for.

## What was written, and what was not

**Added — two files:**

| File | Purpose |
|---|---|
| `contracts-ark/SPIKE_HOOK_CARDINALITY.md` | this report |
| `contracts-ark/test/fork/SpikeV4HookCardinality.t.sol` | 25 tests across 4 suites, plus 6 throwaway fixtures |

**Throwaway fixtures in that file, none of them a proposal:** `LockerShapedV4`,
`UnlockedPosmHolder`, `RawUnlocker`, `BreakableFeeHook`, `SharedRecipientHook`, `BeforeSwapFeeHook`,
`SingleCurrencyFeeHook`.

**NOT modified:** anything under `src/` (not one line), `foundry.toml`, `Makefile`, `ArcV4.sol`,
`Arc.sol`, `Fixtures.sol`, `ArcPoolFixture.sol`, `V4_DESIGN_CONSTRAINTS.md`, or any of the four prior
spike reports or their test files. **No new dependency** — `make setup` remains sufficient.

`FeeTakingHook`, `DirectCustody`, `PosmCustody` and `V4Swapper` are **imported from the prior spikes
rather than reimplemented** — `FeeTakingHook` is the baseline every Q2 and Q3 comparison is made
against, so importing rather than copying it is load-bearing. `ArgusFeeLocker`'s compiled artifact is **read** so that
"locker-shaped" is measured against the real contract.

**Nothing was pushed. No PR was opened.**

## What this report deliberately does NOT contain

**No architecture and no recommendation.** Q2 in particular reports two columns and refuses to pick
one — that is the decision this spike was told not to make. It answers **three** of the constraints
document's fourteen open questions and no others; the remaining eleven are untouched and are not
implied by anything here.

