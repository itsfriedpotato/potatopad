# INDEPENDENT ADVERSARIAL AUDIT — "A hook defect on a launched token is PERMANENT"

**Auditor:** independent pass, did not write the spike.
**Branch:** `audit/hook-permanence`, created from **`74e04cb`** (head of `spike/v4-hook-cardinality`).
**Target claim:** `contracts-ark/SPIKE_HOOK_CARDINALITY.md` §Q1 —
> "A hook defect on a launched token is PERMANENT. Given a holder with no withdraw, no rescue, no
> decreaseLiquidity path and no owner, there is NO sequence that relocates the principal."

**Mandate:** break it. Nothing under `src/` modified. Nothing pushed.

---

## 0. VERDICT

**The claim HOLDS, with qualification, and one adjacent claim in the same section FAILS.** I drove
twenty-one routes to the principal — every PositionManager entry point that touches a position, every
action byte the deployed PositionManager accepts, the PoolManager's ERC-6909 and ownership halves,
and the pool's own hook reaching for the slot from inside its callback with the unlock held — and
**found no sixth route**. Every one is an authorisation refusal or a no-op that reports success, no
value ever reached the attacker, and the positive control that makes the absence mean anything
reproduces independently: a holder that *has* a decrease path relocates the identical liquidity
across hooks for a buffer of one wei. So the core of Q1 survives an adversarial pass by someone who
did not write it. The qualifications are these. **First and most important: the claim is stated about
a contract that does not exist.** `src/ArgusFeeLocker.sol` is a Uniswap *v3* locker; measured against
the live deployment, neither of the two v3 selectors it calls exists on the v4 PositionManager, and a
real clone pointed at v4 cannot even bind a v4 position — so this is a design constraint on a v4
locker nobody has written, not a property of the client's deployed system, and the report's headline
drops the conditional its body carries. **Second, Q1.4's step 5 — "the only remaining way to become
approved is `permit`" — is wrong: there are three ERC-1271-gated routes, and `permitForAll`, which
the spike never found, grants a blanket operator over every position the owner holds rather than one
token.** The conclusion survives because one absence closes all three, but the enumeration a later PR
would reason from does not. **Third, the fallback's "no new fees ever accrue / harvestable exactly
once" is REFUTED: `PoolManager.donate` credits fee growth to in-range liquidity and never calls a
swap-only hook, so a stranger made the locker's third harvest on a broken pool return `5e18`.**
**Fourth, Q1.5 assumes a hook breaks all-or-nothing; a hook that reverts in one direction only leaves
the pool buyable and unsellable — a honeypot — and a size-gated one looks healthy to a probe trade.**
**Fifth, the case Q1.5 lists as unbounded is now bounded and the answer is worse than it guessed: an
`AFTER_REMOVE_LIQUIDITY_RETURNS_DELTA` hook taking as little as 1 bps does not skim the fee stream,
it makes `collect()` revert.** Underneath all of it sits a methodological point the spike's own §2
doctrine covers and the spike did not apply to itself: it drove three PositionManager routes out of a
live surface of thirty-eight and four action bytes out of thirty, and then wrote "there is no
sequence" — an absence claim over a population it never counted. It happens to be right.

---

## 1. What the spike's search could and could not have found

**The spike never opened v4.** `contracts-ark/lib/` contains `forge-std` and `openzeppelin-contracts`
and nothing else; there is no `v4-core` and no `v4-periphery` in the tree, and §0 of the spike states
the decision plainly: *"No new dependency and no v4 library."* Everything it knew about v4 it knew
from `test/utils/ArcV4.sol`, which it hand-wrote.

That file declares **six** PositionManager functions, **eight** PoolManager functions and **four**
v4-periphery action bytes.

I enumerated the real surface two ways that fail differently.

**(a) From the deployed runtime bytecode.** `eth_getCode` at both addresses on Arc mainnet, then an
opcode walker over the result (PUSH data skipped, so immediates are never mistaken for opcodes)
collecting every `PUSH4` that a dispatcher consumes with `EQ`. Sizes cross-check the constants in
`ArcV4.sol`'s own comments: PositionManager **23,877** bytes, PoolManager **24,009**.

| Contract | Live dispatch entry points | Declared in `ArcV4.sol` |
|---|---|---|
| `PositionManager` `0x6049…f82B` | **38** | 6 |
| `PoolManager` `0x8366…0951` | **32** | 8 |

**(b) Resolved against v4 source.** I cloned `Uniswap/v4-core` (`46c6834`) and `Uniswap/v4-periphery`
(`dce236d`), extracted every external/public signature, keccak'd each with `cast sig`, and matched.
**38 of 38 and 32 of 32 resolved**, which is itself the version cross-check: a deployment materially
different from that source would have left selectors unmatched.

The PositionManager entry points the spike's interface does not contain — each one a candidate route:

```
approve(address,uint256)                      setApprovalForAll(address,bool)
isApprovedForAll(address,address)             safeTransferFrom(address,address,uint256)
safeTransferFrom(address,address,uint256,bytes)
permitForAll(address,address,bool,uint256,uint256,bytes)
permit(address,((address,uint160,uint48,uint48),address,uint256),bytes)   <- Permit2 forwarder
subscribe(uint256,address,bytes)              unsubscribe(uint256)   subscriber(uint256)
modifyLiquiditiesWithoutUnlock(bytes,bytes[]) multicall(bytes[])     unlockCallback(bytes)
msgSender()   initializePool(...)   poolKeys(bytes25)   nonces(address,uint256)
revokeNonce(uint256)   positionInfo(uint256)   getPoolAndPositionInfo(uint256)
DOMAIN_SEPARATOR()   permit2()   WETH9()   tokenDescriptor()   poolManager()
name() symbol() tokenURI(uint256) balanceOf(address) supportsInterface(bytes4)
unsubscribeGasLimit()
```

And the action bytes. v4-periphery's real `Actions` library defines **thirty** (0x00–0x1b); the
deployed PositionManager's `_handleAction` accepts **fifteen**. The spike's table has four
(`DECREASE_LIQUIDITY`, `MINT_POSITION`, `SETTLE_PAIR`, `TAKE_PAIR`). Missing and relevant:
`INCREASE_LIQUIDITY 0x00`, **`BURN_POSITION 0x03`**, `INCREASE_LIQUIDITY_FROM_DELTAS 0x04`,
`MINT_POSITION_FROM_DELTAS 0x05`, `SETTLE 0x0b`, `TAKE 0x0e`, `CLOSE_CURRENCY 0x12`,
`CLEAR_OR_TAKE 0x13`, `SWEEP 0x14`, `WRAP 0x15`, `UNWRAP 0x16`.

**So the shape of the spike's search was: three POSM routes and one PoolManager route, chosen out of
a surface it had not enumerated, plus the locker's own three functions.** That is not a reason the
answer is wrong. It is the reason this audit had somewhere to look.

**What the search could NOT have found, structurally:** any route through an entry point absent from
`ArcV4.sol`, any route through an action byte absent from `V4Actions`, and anything reachable only
from *inside* a pool's own hook callback — because no attacker in the spike ever held that position.
All three were searched here.

---

## 2. Line A — a sixth route

`test/fork/AuditHookPermanence.t.sol`, suites `AuditLineARoutesTest` (17 tests) and
`AuditLineAHookTest` (3 tests). Same world the spike used — same Arc fork at block 18,050,000, same
`0x3600` pool shape, the spike's own `LockerShapedV4` as the subject — but the attackers, the
assertions and the slot reader are this audit's, written from v4 source rather than from the spike.

**The instrument was proved before anything was concluded from it.**
`test_A_instrumentPositiveControl_theSlotReaderSeesAMove` mints a second position in the *same* pool
at the *same* ticks to a holder that can move it, moves it, and asserts both readers
(`StateView.getPositionInfo` keyed on the position key I derived from `v4-core/src/libraries/Position.sol`,
and `POSM.getPositionLiquidity`) go to zero. An absence result whose reader cannot see a presence is
worthless; this one can.

### Every route driven, and its result

| # | Route | Exact call | Result |
|---|---|---|---|
| 6 | `approve` from a stranger | `POSM.approve(attacker, id)` | **REVERT `0x82b42900` = `Unauthorized()`** |
| 7 | `setApprovalForAll` | `POSM.setApprovalForAll(attacker, true)` as attacker | **SUCCEEDS AND GRANTS NOTHING** — see below |
| 7b | …then decrease | `modifyLiquidities(DECREASE(id,5e15) ‖ TAKE_PAIR)` | **REVERT `0x0ca968d8` = `NotApproved(0xa77acc)`** |
| 8 | `permitForAll` — a *second* ERC-1271 route the spike never found | `POSM.permitForAll(locker, attacker, true, dl, 0, 65 zero bytes)` | **REVERT, EMPTY (0 bytes)**; `isApprovedForAll` stays false |
| 9 | the Permit2-forwarding `permit` overload | `POSM.permit(locker, PermitSingle, 65 zero bytes)` (`0x2b67b570`) | **REVERT, EMPTY (0 bytes)** |
| 10a | `safeTransferFrom` | `safeTransferFrom(locker, attacker, id)` | **REVERT `Error("NOT_AUTHORIZED")`**, 100 bytes |
| 10b | `safeTransferFrom` + data | same with `bytes("")` | **REVERT `Error("NOT_AUTHORIZED")`**, 100 bytes |
| 11a | subscriber mechanism | `POSM.subscribe(id, 0xBADBEEF, "")` | **REVERT `NotApproved`**; `subscriber(id)` stays `address(0)` |
| 11b | `unsubscribe` | `POSM.unsubscribe(id)` | **REVERT `NotApproved`** |
| 12a | `modifyLiquiditiesWithoutUnlock`, PoolManager locked | `POSM.modifyLiquiditiesWithoutUnlock(DECREASE ‖ TAKE_PAIR, params)` | **REVERT `NotApproved`** |
| 12b | the same **from inside the attacker's own `PoolManager.unlock`** | attacker unlocks, then calls POSM with no unlock of its own | outer unlock **succeeds**, inner POSM call **REVERT `NotApproved(0x2122…ba3c)`** |
| 13 | `multicall([permit, decrease])` | delegatecall pair | **REVERT, EMPTY** (the permit leg bubbles) |
| 13b | `multicall([decrease])` alone | | **REVERT `NotApproved`** — `msg.sender` is not laundered by delegatecall |
| 14 | **`BURN_POSITION` (action `0x03`)** — burn rather than move | `modifyLiquidities(BURN_POSITION(id) ‖ TAKE_PAIR)` | **REVERT `NotApproved`**; NFT still owned by the locker |
| 15 | `INCREASE_LIQUIDITY` by a stranger — the *dilution* question | `modifyLiquidities(INCREASE(id,1e12) ‖ SETTLE_PAIR)` | **REVERT `NotApproved`** |
| 16 | `POSM.unlockCallback` called directly | `POSM.unlockCallback(abi.encode(actions, params))` | **REVERT `0xae18210a` = `NotPoolManager()`** |
| 17 | the PoolManager's ERC-6909 half | `setOperator(attacker,true)` as attacker; balances read | caller-scoped; the locker holds **0** of both currencies and has **no** operator |
| 18 | `PoolManager.donate` | `donate(keyA, 1e18, 0)` inside the attacker's unlock | inflow only; there is no negative form |
| 19 | **the hook itself**, reaching for the locker's slot from inside `beforeRemoveLiquidity` on its own pool, unlock held, mid-modify | `PM.modifyLiquidity(keyC, [lo,hi], −1e12, salt = tokenId)` | **REVERT `0x93dafdf1` = `SafeCastOverflow()`** — and the locker's slot is unchanged |

**Every one of these is a refusal or a no-op. I did not find a sixth route.**

### Three of them are worth more than a table row

**Route 7 is ground rule 5 in one call.** `setApprovalForAll` from a stranger **succeeds** — it
returns without reverting and emits `ApprovalForAll`. It sets `isApprovedForAll[attacker][attacker]`.
It is caller-scoped, so it grants the attacker an operator over the attacker's own (empty) holdings.
An enumeration that recorded "call succeeded" as "route found" would have reported a break here.
`PoolManager.setOperator` (route 17) has exactly the same shape.

**Route 8 is a route the spike missed, and it is a bigger one than the route it found.** The spike
tested `permit(spender, tokenId, …)`, which grants an approval on ONE token. `permitForAll(owner,
operator, approved, …)` grants a blanket operator over **every position the owner holds** — and its
`owner` is a free argument rather than read from the token. It is closed by the same absence
(`isValidSignature`), so the conclusion does not change; but the spike's Q1.4 step 5 says *"The only
remaining way to become approved is `permit`"*, and that is **wrong as written — there are two, and
`permitForAll` is the worse one.** Route 9, the Permit2-forwarding `permit` overload, is a third
call that resolves through the same ERC-1271 branch.

**And route 8 has the control the spike's route 3 does not have in this file.**
`test_A_route8_control_permitForAllWorksOnAnObligingOwner` runs the identical call with the identical
65 zero bytes against a holder that answers ERC-1271, plants the operator, **and then uses it to
extract `89585184081150049826911` of the token from the position.** So route 8's empty revert is the
locker's missing `isValidSignature`, not a malformed call. (The spike's route 3 inherits an
equivalent control from the custody spike — `test_Q3_permitPlantsApprovalWhenOwnerAnswersErc1271` —
which I re-ran; it fires. But that control is not in the hook-cardinality file, and the
hook-cardinality file is what a reader has in front of them.)

**Route 12b needed a fix in my own instrument before it measured anything.** The first revision ran
the attacker under the fixture's `callAndRollBack` helper, which snapshots and reverts state — so
the attacker contract's `innerOk` flag read its **zero default** afterwards, and `assertFalse(innerOk)`
would have passed whether the attack worked or not. Caught in a trace, not by the assertion. The
fixed version calls directly (the outer unlock settles no deltas, so there is nothing to roll back)
and additionally asserts the revert selector **is** `NotApproved`. `test_A_route12_control_withoutUnlockWorksWhenApproved`
then drives the same attacker down the same path against a position whose owner **has** approved it,
and it empties the position — so 12b's refusal is the approval and not the entry point.

### Routes 19 and 20 — the hook, and the case Q1.5 says nothing bounds

The spike's five routes all act from outside the pool. The hook is the most privileged non-owner
party v4 has: the PoolManager calls it, with the unlock already held, inside the transaction that is
touching the position. I built `PredatoryLiquidityHook` — mined to
`BEFORE_REMOVE_LIQUIDITY | AFTER_REMOVE_LIQUIDITY | AFTER_REMOVE_LIQUIDITY_RETURNS_DELTA` — and gave
it a pool of its own with a locker-held position in it.

**Route 19: it cannot reach the locker's slot either.** `SafeCastOverflow()`, the same refusal
route 4 gets, for the same reason: `Pool.modifyLiquidity` keys the position on `msg.sender`, and
`LiquidityMath.addDelta` underflows on a slot that holds nothing. Confirmed in v4-core source
(`LiquidityMath.sol:10-19` writes that exact selector). The control is inside the test: the hook was
demonstrably *called* (`slotAttemptRan` is true), so this is a refusal and not a hook that never ran.

**Route 20 bounds the case Q1.5 leaves open, and the answer is worse than Q1.5 guessed.** Q1.5 says
*"A hook with a liquidity permission would take that last survival away, and nothing measured here
bounds that case."* Measured:

- On a **principal withdrawal** (`DECREASE` of the full 5e15), a 100%-taking hook takes
  **`89585184081150049826911`** and the remover receives **`0`**.
- On a **fee harvest** (`DECREASE` of literal zero, which is what `collect()` is), the hook does not
  skim the fees — **it bricks the harvest entirely.** At 1 bps, at 5000 bps and at 10000 bps,
  `locker.collect()` **reverts `0x93dafdf1`**. Baseline control in the same test: with the same hook
  set to take 0, the same call harvests `49999` USDC units.

  The mechanism, read out of v4-periphery source rather than guessed: `_decrease` computes
  `callerDelta - feesAccrued` as "principal returned" and passes it to
  `SlippageCheck.validateMinOut`, which calls `SafeCast.toUint128(int128)` — and `toUint128` of a
  negative reverts `SafeCastOverflow()`. Any hook take makes that quantity negative.

  **So under a liquidity-permissioned hook the fees are not stolen, they are unreachable.** For the
  client's model that is a strictly worse outcome than the one Q1.5 imagined, and it is now measured
  rather than flagged.

**Footnote on a decode.** `0x93dafdf1` is emitted from at least two structurally different places in
this stack — `LiquidityMath.addDelta` underflowing (route 4, route 19) and
`SafeCast.toUint128(negative)` inside `SlippageCheck` (route 20b). The spike's route-4 attribution to
`addDelta` is **correct** — route 4 never enters POSM, so `SlippageCheck` is not on its path — but the
report presents the selector as if decoding it identified the mechanism. It does not, on its own.

---

## 3. Line B — the locker's own surface

Suite `AuditLineBLockerSurfaceTest`, 4 tests. The spike measured a *stand-in*, `LockerShapedV4`, and
asserted it carries the real contract's **absence set**. That is a fair measurement of an absence
set. It is not a measurement of the real contract's surface, and the two differ in a way that matters.

### B1 — the real locker's whole external surface

Read out of `out/ArgusFeeLocker.sol/ArgusFeeLocker.json`. **15 functions**, exactly as the spike
reports:

```
bindPosition(uint256,address,address)   claim()      claimableNative18(address)
collect()      creator()      initialize(address,address,address,uint16)
onERC721Received(address,address,uint256,bytes)      pool()      portal()
positionId()   positionManager()   quoteIsToken0()   token()   treasury()   treasuryBps()
```

Eleven of those are `view` getters. The state-changing surface is five: `initialize` (one-shot),
`bindPosition` (Portal-only, one-shot), `collect` (permissionless, no arguments), `claim` (pays
`msg.sender` only), `onERC721Received` (`view`, and it *reverts* on anything but the bound id).
The matcher is controlled — the identical needles find `decreaseAndTake` and `burnAndTake` on my own
`MovableHolder` artifact. **CONFIRMED: no `withdraw`, no `rescue`, no `decrease`, no
`isValidSignature`, no owner.**

### B2 — the qualification the spike does not state, and it is the load-bearing one

**`src/ArgusFeeLocker.sol` is a Uniswap *v3* locker.** Its `positionManager` is typed
`INonfungiblePositionManager`; its only two outward calls are v3's `positions(uint256)` and
`collect((uint256,address,uint128,uint128))`. Measured against the live Arc deployment:

```
B2 v3 positions(uint256) selector : 0x99fbab88   answers on the v4 PositionManager: NO
B2 v3 collect(...)       selector : 0xfc6f7865   answers on the v4 PositionManager: NO
   positive control, same lines   : ownerOf(uint256) answers, and returns the locker
```

Driven end to end: a real `ArgusFeeLocker` **clone** (the implementation locks itself in its
constructor — B3), initialized with the v4 PositionManager as its `positionManager`, holding a real
v4 position minted to it — **`bindPosition` reverts** (empty revert, the missing-function shape),
`positionId()` stays `0`, and `collect()` reverts `PositionNotBound()`.

Neither of those two selectors appears in the 38-entry live dispatch either.

**So the claim's premise — "a holder with `ArgusFeeLocker`'s absence set" — describes a contract that
does not exist.** The v4 locker it is really about has not been written. Q1.4 does say *"on a launch
whose LP is held by a contract with `ArgusFeeLocker`'s absence set"*, which is honest; but the
headline above it — *"A hook defect on a launched token is PERMANENT"* — drops the conditional, and
that headline is what is going to a client as a fact about his own live system. His live system is v3.
**The finding is a design constraint on a locker not yet written, not a property of anything
deployed.**

### B3 — implementation vs EIP-1167 clone

- implementation runtime: **5,006 bytes**; clone runtime: **45 bytes**, the standard EIP-1167 proxy.
- The clone's reachable surface is the implementation's — same dispatcher, separate storage; proven
  by initializing through it and reading `treasury()` back.
- The implementation is permanently uninitializable (constructor sets `_initialized`); an
  initialized clone rejects a second `initialize`.
- **Neither has a `fallback`.** An unknown selector reverts with **zero bytes**, and so does
  `isValidSignature(bytes32,bytes)` — the same empty revert routes 3, 8 and 9 produce. Control on the
  next line: `treasury()` answers. So the empty revert is a missing function and not a dead contract.

One thing worth carrying forward that is in the locker's own natspec and not in the spike: *an
un-initialized clone left on chain is claimable by anyone*, and whoever claims it chooses the
`positionManager`. It does not reach a bound locker, and the Portal clones and initializes in one
transaction — but it means the codehash is not proof of a lock, which the contract says and the spike
does not.

### B4 — is the literal `0` genuinely unreachable as a parameter?

Three ways, all measured:

1. **ABI.** `collect()` is the zero-argument signature in the compiled artifact, and no
   `collect(uint…)` overload exists.
2. **Smuggled calldata.** Solidity ignores trailing calldata on a zero-argument function, so I called
   `collect()` with a 32-byte word appended — `1`, `5e15` (the exact principal), `type(uint256).max`,
   `1e18`. All four **succeeded** and the position liquidity was **unchanged** after each.
3. **Control.** The same position, the same PositionManager, with the liquidity as a real parameter:
   it empties.

**CONFIRMED: the zero is a constant in bytecode and nothing a caller supplies reaches it.**

---

## 4. Line C — independent reproduction of the positive control

Suite `AuditLineCControlTest`. My own holder contract (`MovableHolder`), my own slot reader, my own
assertions — and a buffer of **one wei** instead of the spike's `1e18`, so that "the shortfall is 1
wei" is measured rather than bounded.

**Comparability asserted, not assumed** (the spike reports a comparability control firing once in Q2
and there is none in Q1.3): the two keys are equal in `currency0`, `currency1`, `fee` and
`tickSpacing` and differ in `hooks`; both pools' `slot0.sqrtPriceX96` are read and asserted **equal**
at the moment of the relocation; identical tick range; identical liquidity.

```
C mint into pool B with ZERO buffer : FAILED  — Error("TRANSFER_FROM_FAILED")
C recovered from pool A             : 89585184081150049826911
C spent minting pool B              : 89585184081150049826912
C shortfall (wei)                   : 1        (buffer fully consumed, holder ends at 0)
pool A slot after                   : 0
pool B slot after                   : 5000000000000000
```

**THE CONTROL FIRES.** Relocation across hooks is two ordinary calls for a holder that has the path.
The figures reproduce the spike's exactly, the failure without a buffer is exactly the
`TRANSFER_FROM_FAILED` the spike describes, and the buffer needed is exactly 1 wei — so the `1e18`
buffer is not hiding a second effect.

**The spike's Q1 answer is therefore a finding and not a failure.** That is the single most important
thing this audit could have overturned, and it does not.

---

## 5. Line D — the broken-hook fallback, tested in thirds

Suite `AuditLineDFallbackTest`, 8 tests, built on my own `ModalFeeHook` (five failure modes) rather
than the spike's two-state `BreakableFeeHook`.

### Third 1 — "untradeable, both directions" — **CONFIRMED**
Control first: both directions work before the break. After: buy and sell both revert
`0x90bfb865` = `WrappedError(address,bytes4,bytes,bytes)`, and the two directions fail
*identically* (asserted, not eyeballed).

### Third 2 — "the principal is stuck" — **CONFIRMED**
After the break, `DECREASE ‖ TAKE_PAIR`, `transferFrom` and `permitForAll` all still refuse and the
slot is unchanged. Breaking the hook opens nothing.

### Third 3 — "accrued fees harvestable **exactly once**" — **CONFIRMED ON THIS POOL SHAPE, REFUTED AS A GENERAL CLAIM**

On the shape the spike measured, it reproduces exactly: harvest 1 = `49999`, harvest 2 = `0`,
harvest 3 = `0`.

But Q1.5's fourth row says *"Can new fees ever accrue? **No.**"* and the summary says the fees are
*"harvestable exactly once"*. That is true only because a swap is the only way the spike let fees
arrive. **`PoolManager.donate` credits fee growth to in-range liquidity, and it calls the hook only
if the hook holds a DONATE permission — which a swap-fee hook does not.** So the broken hook is not
on the donate path, exactly as C-13 puts it off the collect path.

```
D3b harvest 1 (after the break)                         : 49999   (currency1)
D3b harvest 2                                           : 0
D3b  ... a stranger donates 5e18 of currency0 into the broken pool ...
D3b harvest 3                                           : 5000000000000000000   (currency0)
```

**REFUTED.** Fees do accrue on a swap-broken pool, and the harvest is not once. This result is on the
**token leg**, a real OpenZeppelin ERC-20's own storage, so it is **not shim-conditioned**.

Practically: it means a broken pool is not a closed book — anyone can still push value into the
locker's fee stream — which for this design is a *benign* correction, but "no new fees ever accrue"
is the kind of sentence a later PR builds on.

### The thing Q1.5 does not consider at all: a hook can fail **partially**

| Mode | Buy | Sell | What it is |
|---|---|---|---|
| revert always | REVERTS | REVERTS | the spike's case: a dead pool |
| revert on `zeroForOne` only | **WORKS** | REVERTS `0x90bfb865` | **a honeypot** — buyable, unsellable |
| revert above a size threshold | small **WORKS**, large REVERTS | — | looks healthy to a probe trade |
| return the wrong selector | REVERTS `0x1e048e1d` = `InvalidHookResponse()` | — | a *different* failure shape from a revert |

**A partially-broken hook is strictly worse than a dead one**, and it is reachable by the same
mechanism the spike used to justify the switch (C-20's rejecting native recipient — a recipient that
rejects only sometimes, or only above a size, is not exotic). "Is this pool broken?" is not answerable
by one probe trade, and `HookIsBroken`-shaped reverts are not the only shape: an invalid *return*
bricks it just as hard, with a different selector.

### Q1.5's remaining rows
- *"Can liquidity still be ADDED?"* — **CONFIRMED**, and a stranger can add too: a swap-broken hook
  stops exits, not deposits.
- *"Is the principal any more reachable?"* — **CONFIRMED** (third 2).

### And "Still unknown" #3 is now known
The spike lists as unknown: *"Whether a hook holding a LIQUIDITY permission would also block the
harvest on a broken pool… that case was not built."* Route 20b builds it. The answer is in §2: **any
nonzero take by an `AFTER_REMOVE_LIQUIDITY_RETURNS_DELTA` hook — 1 bps is enough — makes
`collect()` revert `SafeCastOverflow()`.** The last surviving capability is not merely taken away; it
is bricked.

---

## 6. Line E — re-derivation of the two inverting instrument defects

Suite `AuditLineEInstrumentTest`, plus `test_E2_*` in the Line C suite.

### Defect 1 — `getLiquidity(poolId)` reads 0 on a full single-sided position

**Reproduces exactly, and the diagnosis is right.**

```
E1 StateView.getLiquidity(poolId)   [the defect] : 0
E1 getPositionInfo slot liquidity   [the fix]    : 5000000000000000
E1 POSM.getPositionLiquidity(id)    [the fix]    : 5000000000000000
E1 getLiquidity AFTER the price enters the range : 5000000000000000
```

The last line is the part the spike did not do: it *asserts* the cause. `getLiquidity` returns
liquidity active at the current tick; the position is single-sided above spot; move the price into
the range with a real swap and the same call becomes non-zero with the position untouched. So the
defect is a range effect, not a broken reader, and the fix is the right fix. The corrected reader's
formula was re-derived independently from `v4-core/src/libraries/Position.sol`
(`keccak256(abi.encodePacked(owner, tickLower, tickUpper, salt))`, 58 bytes) rather than copied.

### Defect 2 — the 1-wei rounding shortfall

Re-derived **from the pool, in one pool, with no hook difference involved at all**:

```
E2 cost to MINT   L over [lo,hi] : 89585184081150049826912
E2 proceeds to BURN the same L   : 89585184081150049826911
E2 round-trip loss (wei)         : 1
```

Same pool, same range, same liquidity, mint-then-burn. The loss is 1 wei, in the direction v4
documents (deposits round up, withdrawals round down). **So the shortfall is v4 arithmetic and not
an artefact of relocating across hooks**, which is what the spike's account of it needs to be true
and does not itself show.

### Could the corrected instruments still be wrong in the same direction?

**Partly, and the spike's framing of them overstates the corroboration.** The two readers it treats
as independent are *one measurement with two front-ends*:
`PositionManager.getPositionLiquidity(tokenId)` computes
`Position.calculatePositionKey(address(this), tickLower, tickUpper, bytes32(tokenId))` and reads the
**same PoolManager slot** the `StateView` call reads (v4-periphery `PositionManager._getLiquidity`).
Agreement between them is not evidence.

What does corroborate is a quantity with different provenance. `test_E3_*` measures it: when the slot
goes to zero, `89585184081150049826911` of a real ERC-20 arrives in the holder's balance. **The
balance is the second opinion, not the second reader.**

And there is a direction the slot readers structurally cannot cover: **a route that moved VALUE out
without changing the slot.** The spike's route table asserts on the slot. `test_E4_*` closes it —
eight refused routes plus the one route that *succeeds and grants nothing* (`setApprovalForAll`),
then: attacker's token balance unchanged, attacker's quote balance unchanged, the locker's holdings
of both unchanged, the slot unchanged, the NFT unmoved — with a positive control in the same test
proving the balance check can see value arriving.

### The audit's own instrument defect, recorded on the same terms

Route 12b's first revision ran the attacker under `callAndRollBack`, which snapshots and reverts
state, so the attacker's `innerOk` flag read its **zero default** and `assertFalse(innerOk)` would
have passed whether or not the attack worked. Caught in a trace, not by the assertion. Fixed by
calling directly and additionally asserting the revert **is** `NotApproved(0x0ca968d8)`, with a
positive control (`test_A_route12_control_*`) that drives the identical path against an approved
position and empties it. One defect, caught by looking rather than by the test — which is the same
lesson the spike's own table records six times.

---

## 7. Spike claims CONFIRMED

Independently, by a different route than the spike used, unless noted.

| # | Claim | How I confirmed it |
|---|---|---|
| 1 | The `PoolKey` marries a pool to its hook; a corrected hook is a different `PoolId` with no liquidity | derived the two ids and read both slots in `AuditLineCControlTest`; the pools are asserted equal in all four other fields and equal in price |
| 2 | A stranger cannot decrease the locked position through POSM | routes 7b, 12a, 12b, 13b — four more encodings of the same intent, all `NotApproved` |
| 3 | A stranger cannot transfer the NFT | route 10a/10b add both `safeTransferFrom` overloads: `NOT_AUTHORIZED` |
| 4 | The ERC-1271 `permit` route is unsatisfiable against a surfaceless owner | routes 8 and 9 are two *further* ERC-1271-gated calls, both empty-revert; the ERC-1271 absence itself re-measured on the real clone in B3 |
| 5 | Going around POSM to the PoolManager fails on `msg.sender`'s own slot | route 19 reaches the same slot from inside the pool's own hook callback — the most privileged non-owner position v4 has — and gets the same `SafeCastOverflow()`. Cause confirmed in `v4-core/src/libraries/LiquidityMath.sol:10-19`, which writes that exact selector |
| 6 | The locker's own three state-changing functions cannot move the principal | B4 adds smuggled trailing calldata on `collect()` (four values incl. the exact principal): unchanged |
| 7 | The real `ArgusFeeLocker` has 15 external functions and none of the nine forbidden names | read from the artifact with a controlled matcher (B1) |
| 8 | **Relocation IS possible for a holder with the path** — the positive control | reproduced independently with my own holder and a **1-wei** buffer instead of `1e18`; identical figures (C) |
| 9 | The 1-wei shortfall is v4's rounding | re-derived in one pool with no hooks involved (E2) |
| 10 | `getLiquidity(poolId)` reads 0 on a single-sided position, and the corrected reader is correct | reproduced, plus the causal assertion the spike did not make (E1) |
| 11 | A broken hook makes the pool untradeable in both directions | D1, with a before/after control |
| 12 | A broken hook does not make the principal any more reachable | D2 |
| 13 | Liquidity can still be ADDED to a broken pool | D7 |
| 14 | On the measured pool shape, the accrued fee harvests once and then returns zero | D3 |
| 15 | `Venue`-style hook-in-key immutability aside, **there is no sixth route** | 21 routes driven; see §9 |

**And one thing the spike did that I want on the record because it is the reason its answer survives
scrutiny at all: it built the positive control.** Without `test_Q1_positiveControl_*`, "the locker
could not move its liquidity" would be indistinguishable from "this spike could not encode a
DECREASE_LIQUIDITY". It fires, on my machine, from my own contract.

---

## 8. Spike claims REFUTED / QUALIFIED

### REFUTED

**R1 — "Can new fees ever accrue? **No.** … the already-earned fees are still harvestable exactly
once."** (Q1.5 table, and the prose beneath it.)
`PoolManager.donate` credits fee growth to in-range liquidity and does **not** call a hook that lacks
a DONATE permission — which a swap-fee hook does not have. Measured on the broken pool: harvest 1 =
`49999`, harvest 2 = `0`, **donate**, harvest 3 = `5000000000000000000`. Token leg, so not
shim-conditioned. The pool is not a closed book after the break.

**R2 — "The only remaining way to become 'approved' is `permit`."** (Q1.4, step 5.)
There are at least three, all gated by the same ERC-1271 absence:
`permit(spender,tokenId,…)`, **`permitForAll(owner,operator,approved,…)`** — which grants a blanket
operator over *every* position the owner holds, not one token, and whose `owner` is a free argument —
and the Permit2-forwarding `permit(owner,PermitSingle,sig)` overload. The **conclusion** is unchanged
because one absence closes all three; the **enumeration** is wrong, and it is the enumeration a later
PR will reason from. Route 8's control plants the blanket operator on an obliging owner and uses it
to extract `89585184081150049826911`.

### QUALIFIED

**Q1 — the headline is stated about a contract that does not exist.**
`src/ArgusFeeLocker.sol` is a **v3** locker. Measured: neither of the two v3 selectors it calls
(`positions(uint256)` `0x99fbab88`, `collect((uint256,address,uint128,uint128))` `0xfc6f7865`)
exists on the deployed v4 PositionManager, and a real clone pointed at v4 **cannot bind a v4
position at all**. Q1.4's body carries the conditional ("a contract with `ArgusFeeLocker`'s absence
set"); the headline — *"A hook defect on a launched token is PERMANENT"* — does not, and the headline
is what reaches a client. **Correct framing for the client: this is a design constraint on the v4
locker nobody has written yet, not a fact about his deployed system.** The absence set is a fair
proxy for that unwritten contract, but "same absence set" is not "same surface": `LockerShapedV4`'s
`bindPosition` takes a caller-supplied `PoolKey` and validates nothing, where the real contract reads
the pair back out of the position and checks it.

**Q2 — "exactly once" holds for the pool shape measured, not as a property.**
See R1. Q1.5's table reads as a general characterisation of a broken pool; it is a characterisation
of one pool with one hook-permission set at one price.

**Q3 — the fallback assumes a hook is broken all-or-nothing.**
A hook can revert in one direction only (honeypot: buyable, unsellable), above a size threshold
(healthy to a probe trade), or by returning an invalid selector (`InvalidHookResponse()`
`0x1e048e1d`, a different failure shape from `WrappedError` `0x90bfb865`). All three measured. **The
partial cases are worse than the total one**, and the mechanism the spike itself cites for a
realistic break — C-20's rejecting native recipient — is naturally partial rather than total.

**Q4 — "Still unknown #3" is answerable and the answer is worse than the guess.**
A hook with `AFTER_REMOVE_LIQUIDITY_RETURNS_DELTA` does not skim the harvest; **any nonzero take, at
1 bps, makes `collect()` revert `SafeCastOverflow()`** — because `_decrease` hands
`callerDelta - feesAccrued` to `SlippageCheck.validateMinOut`, which calls
`SafeCast.toUint128(int128)` and that reverts on a negative. On a principal withdrawal the same hook
takes 100% (`89585184081150049826911`) and the remover gets `0`.

**Q5 — a decoded selector is not a decoded mechanism.**
`0x93dafdf1` = `SafeCastOverflow()` is emitted from at least two structurally unrelated places here:
`LiquidityMath.addDelta` underflow (routes 4 and 19) and `SafeCast.toUint128(negative)` inside
`SlippageCheck` (route 20b). The spike's route-4 attribution to `addDelta` is **correct** — route 4
never enters POSM — but the report presents the decode as if it identified the mechanism.

**Q6 — "two readers agree" is one measurement.**
`POSM.getPositionLiquidity` reads the same PoolManager slot as `StateView.getPositionInfo`. Their
agreement is not corroboration; the ERC-20 balance is (see §6).

**Q7 — the search space was not enumerated.**
The spike drove 3 POSM routes out of a live surface of **38**, and 4 action bytes out of **30**
(15 accepted). It says "every route to the principal" and "there is no sequence". Those are absence
claims made over a surface that was never counted. **They survive** — I drove 21 routes and found
nothing — but the spike's own §2 doctrine ("count the instances", "an absence is only a finding if
the measurement could detect a presence") applies to the enumeration itself, and it was not applied.

---

## 9. Attacks that found nothing (the shape of the search)

An absence claim confirmed without the shape of the search is not a confirmation, so here is the
shape. **Nothing below found a route.**

**Enumerated first, from two sources that fail differently:** the deployed runtime bytecode's
dispatcher (opcode-walked, PUSH data skipped) and the v4-core / v4-periphery sources at
`46c6834` / `dce236d`. 38 of 38 PositionManager selectors and 32 of 32 PoolManager selectors
resolved. That is the population the search was drawn from — not the spike's hand-written interface.

**Driven (21 routes):** `approve` · `setApprovalForAll` · `permitForAll` · the Permit2-forwarding
`permit` overload · both `safeTransferFrom` overloads · `subscribe` · `unsubscribe` ·
`modifyLiquiditiesWithoutUnlock` (both plainly and from inside the attacker's own `PoolManager`
unlock) · `multicall` (with and without a `permit` leg) · `unlockCallback` called directly ·
`BURN_POSITION` · `INCREASE_LIQUIDITY` by a stranger · the PoolManager's ERC-6909 `setOperator` and
balances · `donate` · a maximally-permissioned hook reaching for the locker's slot from inside its
own pool's callback · a 100%-taking liquidity hook on both the withdrawal and the harvest path ·
trailing calldata smuggled onto `collect()` (four values) · the real locker pointed at v4.

**Read but not driven, with the reason:**

- **`initializePool`, `poolKeys(bytes25)`.** POSM stores `poolKeys[bytes25(poolId)]` and `_mint`
  writes it **only if empty** (source read). A colliding pool key would make the locker's position
  resolve to the wrong `PoolKey`. It is a **200-bit** collision and the attacker must also win the
  race to write first. Not driven: infeasible, not merely unlikely.
- **`revokeNonce` / `nonces`.** Unordered-nonce bookkeeping for the permits; it cannot create an
  approval, only consume or block one, and every permit path is already closed by the ERC-1271
  absence.
- **`PoolManager.setProtocolFee` / `collectProtocolFees` / `setProtocolFeeController` /
  `transferOwnership`.** Gated on the PoolManager's owner and fee controller. Read live:
  `owner() = 0x33F26c5d69E2c40956f22c6195B6A499cF4151E8`, `protocolFeeController() = address(0)`.
  Protocol fees come out of swap fees and are capped upstream; they do not reach principal. **Worth
  naming anyway: there is an owner on the PoolManager and it is not the client's.**
- **`updateDynamicLPFee`.** Hook-only, and only on a pool whose `fee` carries the dynamic flag. It
  changes what swappers pay LPs; it cannot remove liquidity.
- **`WRAP` / `UNWRAP` actions.** `WETH9()` on a chain whose quote asset is native-backed USDC; not
  on any path to a position.
- **`MINT_6909` / `BURN_6909` / `SWAP_*` / `DONATE` action bytes.** Not accepted by the deployed
  PositionManager's `_handleAction` (verified by reading it); an unaccepted byte reverts
  `UnsupportedAction(uint256)` = `0x5cda29d7`, a *different* failure from `NotApproved`, so a
  mis-transcribed byte could not have masqueraded as a refusal in any of my tests.
- **`POSM` as a hook address.** Its low 14 bits are `0x82B`, which sets
  `BEFORE_SWAP_RETURNS_DELTA` without `BEFORE_SWAP`; `Hooks.isValidHookAddress` rejects that, so no
  pool can name POSM as its hook and make the PoolManager call it with attacker-chosen data.
- **Reentrancy into POSM during its own `modifyLiquidities`.** `ReentrancyLock.isNotLocked` guards
  both `modifyLiquidities` and `modifyLiquiditiesWithoutUnlock`, and `multicall` delegatecalls into
  them so it inherits the guard. Read, and route 12b drives the closest reachable shape.

**What would have caught a route had one existed.** Every route asserts three things and not one:
the call's outcome *and its revert selector*; the position slot, read by a formula derived from
v4-core and **proved able to see a real move** in `test_A_instrumentPositiveControl_*`; and — in
`test_E4_*` — that no value reached the attacker or left the locker, with its own positive control.
Route 7 is the demonstration that this matters: it **succeeds**, and an enumeration scoring on
success alone would have reported a break there.

**Why I believe the search is complete rather than stopped.** The population was counted before it
was sampled, and every member of it is either driven or listed above with a reason. The one class I
cannot close by enumeration is **economic** rather than authorisational: value leaves a single-sided
position continuously through ordinary trading, and a hook can make trading arbitrarily expensive or
impossible. That is not "relocating the principal" and it is out of the claim's scope, but it is the
edge of what this search covers.

---

## 10. Proof `spike/v4-hook-cardinality` is unchanged

Recorded at the start of this audit, before the branch was created:

```
$ git rev-parse spike/v4-hook-cardinality
74e04cb1249e64ca1d6bb06b8e21ec4813cca19c
$ git rev-parse spike/v4-hook-cardinality^{tree}
f264cb6fe93e88af042ad79ef355f938fd059b1e
```

Re-read at the end, after every test above had been written and run:

```
$ git rev-parse spike/v4-hook-cardinality
74e04cb1249e64ca1d6bb06b8e21ec4813cca19c        <- identical
$ git rev-parse spike/v4-hook-cardinality^{tree}
f264cb6fe93e88af042ad79ef355f938fd059b1e        <- identical

$ git reflog show spike/v4-hook-cardinality
74e04cb spike/v4-hook-cardinality@{0}: commit: A hook defect on a launched token cannot be undone, …
d49f2a5 spike/v4-hook-cardinality@{1}: branch: Created from d49f2a5
```

Two reflog entries, both predating this audit: the branch was created and committed once, and this
session did not touch it.

```
$ git diff --stat spike/v4-hook-cardinality HEAD
(empty — the audit branch's tracked tree is byte-identical to the spike's)

$ git status --porcelain
?? contracts-ark/AUDIT_HOOK_PERMANENCE.md
?? contracts-ark/test/fork/AuditHookPermanence.t.sol
```

**Nothing under `src/` was read-modified-written, nothing was fixed, nothing was pushed.** Two files
were added, both new, both untracked before this commit: this report and the audit's test suite.
Per the audit's terms only the report is committed; **`contracts-ark/test/fork/AuditHookPermanence.t.sol`
is left in the working tree untracked**, and it is the evidence for everything above — it should be
committed by whoever owns the branch if the evidence is to be kept.

The spike's own suites were re-run and are unaffected: `SpikeQ1PermanenceTest` 9/9,
`SpikeQ1FallbackTest` 2/2, `SpikeV4PermitRouteTest` 3/3 (the inherited ERC-1271 control fires).

---

## Appendix — how to reproduce

```
cd contracts-ark
export ARC_RPC_URL=https://rpc.arc-scan.org      # chain id 0x13b2 = 5042, verified live
forge test --match-path 'test/fork/AuditHookPermanence.t.sol' --threads 1 -vv
```

`forge 1.7.1`, solc 0.8.24, optimizer 200, `evm_version = "cancun"`, `via_ir` off — the same
toolchain the spike used. Fork block **18,050,000** (`ArcPoolFixture.FORK_BLOCK`), the same block, so
every number here is comparable to the spike's line for line.

**37 tests, 6 suites, all passing:** `AuditLineARoutesTest` 17 · `AuditLineAHookTest` 3 ·
`AuditLineBLockerSurfaceTest` 4 · `AuditLineCControlTest` 2 · `AuditLineDFallbackTest` 8 ·
`AuditLineEInstrumentTest` 3.

**Off-chain measurements** (surface enumeration): `eth_getCode` at
`0x6049c9a0e26405C0985f9E3685C87d0aE917f82B` and `0x8366a39CC670B4001A1121B8F6A443A643e40951` on Arc
mainnet, opcode-walked for dispatcher `PUSH4`s; signatures resolved with `cast sig` against
`Uniswap/v4-core@46c6834` and `Uniswap/v4-periphery@dce236d`. Byte lengths cross-check `ArcV4.sol`'s
own recorded sizes (23,877 / 24,009).

**Shim exposure, stated the way the spike states it.** Every result in this report that decides
anything is either an authorisation refusal (no currency moves), a position-slot read (PoolManager
storage and hashing), or a **token-leg** amount in a real OpenZeppelin ERC-20 — including the
`5000000000000000000` that refutes "exactly once", and the `89585184081150049826911` in the
relocation control and the predatory-hook take. The `49999` figures are quote-leg and therefore
shim-conditioned, exactly as the spike records; nothing here turns on their magnitude.
