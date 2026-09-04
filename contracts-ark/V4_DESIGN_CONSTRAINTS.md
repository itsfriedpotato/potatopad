# Argus on Uniswap v4 — BINDING CONSTRAINTS

**Status:** COMPLETE
**Branch:** `spike/v4-constraints`, based on **`39f6cbd`**
**Chain:** Arc mainnet, chain id 5042
**Date:** 2026-09-04

This document has two jobs and no third.

1. **Count the real instances of the self-swap fee exemption on Arc.** The previous spike measured
   that mechanism in a prototype it wrote itself; the count of live instances was zero because
   nobody had looked.
2. **Freeze, in one place, the things three spikes MEASURED that every later contract PR must
   obey.**

**It is not a design.** No architecture, no contract sketches, no interface proposals, no phasing,
no opinion about what should be built. Constraints only — the things that are true regardless of
what gets designed.

**A constraint qualifies here only if it was MEASURED.** Not reasoned, not recommended, not
inherited from a brief. Anything that fails that test is in §7 (Open questions) or §8 (Unknowns),
as a question, not as a rule.

Source reports, all at `39f6cbd`:

| Tag | Report |
|---|---|
| **[CUSTODY]** | `contracts-ark/SPIKE_POSITION_CUSTODY.md` |
| **[TAX]** | `contracts-ark/SPIKE_V4_TAX_HOOK.md` |
| **[TAKE]** | `contracts-ark/SPIKE_V4_HOOK_TAKE.md` |

---

## 0. Environment & method

Branch `spike/v4-constraints`, based on **`39f6cbd`** exactly. `lib/` is gitignored working-tree
state and survived the branch switch: `forge-std` + `openzeppelin-contracts v5.6.1`. **No new
dependency, no v4 library** — same decision as all three prior spikes. `forge 1.7.1`, solc 0.8.24,
optimizer 200, `evm_version = "cancun"`, `via_ir` OFF. Fork tests **single-threaded**.

### 0.1 Live state re-checked against the reports — no contradictions found

Ground rule 1 says the chain beats all three reports, so the load-bearing facts were re-read at
head (block **19,087,641**, 2026-09-04) before anything was built on them:

| Fact | Reports said | Measured now | Verdict |
|---|---|---|---|
| chain id | 5042 | **5042** | holds |
| Hook A `0xf73a…cc` runtime | 7,034 bytes @ 18,985,000 | **7,034 at head AND at 18,985,000** | holds, byte-identical ~100k blocks later |
| Hook B `0x11e6…cc` runtime | 7,345 bytes @ 18,985,000 | **7,345 at head AND at 18,985,000** | holds |

**Neither hook has been upgraded, replaced or self-destructed since the prior spikes measured
them.** Everything those reports say about them still describes the deployed code.

## 1. JOB 1 — Instance count of the self-swap exemption on Arc

# **COUNT = ZERO. Neither live Arc hook has any reachable entry point that makes it `msg.sender` to the PoolManager.**

This is an absence, so under ground rule 5 it is worth nothing without a demonstration that the
method finds a presence. Two independent positive controls fire, and they are reported first.

### 1.1 What was being looked for

[TAKE] §2.6 measured that `Hooks.beforeSwap`, `Hooks.afterSwap` and `Hooks.afterModifyLiquidity`
each open with `if (msg.sender == address(self)) return (…, ZERO_DELTA);`, so a hook that lets a
caller route a swap through it exempts that swap from its own fee.

A hook can only become `msg.sender` to the PoolManager by **calling** the PoolManager. There are
exactly two routes:

- **R1 — the hook holds its own unlock.** It calls `PoolManager.unlock`, which calls back
  `IUnlockCallback(msg.sender).unlockCallback(data)`. Requires the hook to answer
  `unlockCallback(bytes)`.
- **R2 — the hook acts inside somebody else's unlock.** `PoolManager.swap` is `onlyWhenUnlocked`,
  which checks *that* the manager is unlocked, not *who* unlocked it. So an attacker unlocks, calls
  a hook function, and that function calls `PoolManager.swap` — making the hook the swapper.
  Requires no `unlockCallback` at all.

**R2 is why "does it have `unlockCallback`?" is not a sufficient question**, and why the sweep
below probes every entry point rather than one.

### 1.2 Step one — enumerate the entry points, by walking opcodes

`tools/spike-selector-sweep.mjs`. It walks the instruction stream, skipping `PUSH` immediates
properly, and treats a value as a dispatch candidate only where it is compared with `EQ` — the
shape solc's dispatcher emits. `PUSH1`..`PUSH4` are all accepted.

**A grep would not have done.** This engagement has measured it failing in both directions:
`isValidSignature` present-but-reverting in POSM ([CUSTODY] §1.5), and `balanceOf(address,uint256)`
= `0x00fdd58e` **absent from the bytecode yet dispatching**, because its leading zero byte makes
solc emit `PUSH3 fdd58e` ([TAX] §2.7).

**Extractor validated twice, by exact set equality against compiled artifacts:**

| Contract | artifact `methodIdentifiers` | sweep found | verdict |
|---|---|---|---|
| `SelfSwappingHook` (has a swap-through-me fn) | 7 | **7, identical set** — including `swapFor` and `unlockCallback` | exact |
| `FeeTakingHook` (clean) | 7 | **7, identical set**; `only in artifact: []`, `only in sweep: []` | exact |

Result on the live hooks:

| | Hook A `0xf73a…cc` | Hook B `0x11e6…cc` |
|---|---|---|
| dispatch candidates | **27** | **22** |
| of which the 10 `IHooks` entry points | 10 | 10 |
| named extras | `owner()`, `transferOwnership(address)`, `factory()`, `VERSION()`, `getHookPermissions()`, `poolManager()` | `getHookPermissions()`, `poolManager()` |
| unidentified | 11 | 10 |
| `unlockCallback(bytes)` `0x91dd7346` | **absent** | **absent** |
| `unlock` / `swap` / `modifyLiquidity` / `donate` carried as constants | **all absent** | **all absent** |
| `take` `0x0b0d9c09` carried as a constant | **present** | **absent** |

The unidentified selectors were **not** guessed at. They are covered by execution instead (§1.3),
which is the point — the sweep does not need their names.

### 1.3 Step two — confirm by execution, not by grep

`test/fork/SpikeV4Constraints.t.sol`, forked at **18,985,000** (the pin [TAX] §4 used; both hooks
postdate the repo's 18,050,000 fixture pin).

Every discovered selector is called **× 2 senders × 4 calldata shapes**, and every account access
in the frame is recorded with `vm.startStateDiffRecording()` / `vm.stopAndReturnStateDiff()`.

Two design points that make it a measurement rather than a formality:

- **State-diff recording captures calls in REVERTED frames** ("If this access reverted in either
  the current or parent context"). Most probes into an unknown hook revert on an argument or an
  auth check; a detector that only saw successful calls would report a clean absence for the wrong
  reason.
- **Both senders matter.** A hook guarding on `msg.sender == poolManager` rejects a stranger before
  reaching any PoolManager call, so probing only as an attacker would report an absence for an
  *auth* reason rather than a *structural* one. The sweep also probes **as the PoolManager**, the
  permissive case.

A hit is `account == PoolManager && accessor == hook` whose selector is `unlock`, `swap`,
`modifyLiquidity` or `donate`. `take` / `settle` / `sync` / `mint` are classified separately as
legitimate settlement — a fee hook makes those and they are not self-swaps.

### 1.4 The controls, which fire

```
[PASS] test_J1_positiveControl_detectorFlagsAKnownSelfSwapper()
  ---- POSITIVE CONTROL: SelfSwappingHook ----
    probes attempted        : 56
    hook -> PoolManager calls: 4
    ... legitimate settlement: 0
    ... SELF-SWAP capable    : 4          <- flagged, via unlock()

[PASS] test_J1_control_detectorSeesHookToPoolManagerCalls()
  ---- CONTROL: clean FeeTakingHook driven as PoolManager ----
    probes attempted        : 1
    hook -> PoolManager calls: 1
    ... legitimate settlement: 1          <- the detector SEES hook->PM calls
    ... SELF-SWAP capable    : 0          <- and does not misclassify them
```

The second control is the one that matters most: without it, "no self-swap found" could simply mean
the detector is blind to hook→PoolManager calls altogether. It is not — it sees a legitimate
`take` and classifies it correctly. The four selector constants the file asserts on
(`unlock`, `swap`, `modifyLiquidity`, `take`) are checked against `keccak256` of their signatures
in the same test, so the classifier cannot be looking for the wrong bytes.

### 1.5 The measurement

```
[PASS] test_J1_hookA_selfSwapSweep()
  ---- LIVE HOOK A 0xf73a..cc ----
    probes attempted        : 216
    hook -> PoolManager calls: 0
    ... SELF-SWAP capable    : 0

[PASS] test_J1_hookB_selfSwapSweep()
  ---- LIVE HOOK B 0x11e6..cc ----
    probes attempted        : 176
    hook -> PoolManager calls: 0
    ... SELF-SWAP capable    : 0

[PASS] test_J1_neitherLiveHookCanHoldAnUnlockOfItsOwn()
  ---- CONTROL: SelfSwappingHook.unlockCallback ----   pmCalls 1, self-swap 1
  ---- HOOK A .unlockCallback ----                     pmCalls 0
  ---- HOOK B .unlockCallback ----                     pmCalls 0
```

**392 probes across the two hooks produced ZERO PoolManager calls of any kind** — not even a
settlement call, which is itself notable and is recorded as an open question in §7.

**COUNT OF LIVE SELF-SWAP EXEMPTION INSTANCES ON ARC: 0.**

Nothing to escalate. The [TAKE] §2.6 finding remains a **design constraint for what we build**
(C-7 in §2), not a live incident on a production chain.

### 1.6 What the sweep would have detected had the count been non-zero

Stated explicitly, because that is what makes the zero meaningful:

- **R1** — a hook answering `unlockCallback(bytes)` and calling `PoolManager.unlock`. Detected: the
  `SelfSwappingHook` control produced exactly this, `firstSelfSwapSel == unlock(bytes)`.
- **R2** — a hook function calling `PoolManager.swap` / `modifyLiquidity` / `donate` inside
  someone else's unlock. Detected by the same classifier; the selector set covers all four
  entry points and is keccak-asserted.
- Either route reached from **any** of the enumerated entry points, named or unnamed, under
  **either** sender, since the sweep is exhaustive over the extracted dispatch table.

### 1.7 The honest limits of this sweep

- It covers entry points **the extractor found**. Both validations show exact set equality against
  compiled artifacts, but an exotic dispatcher (a fallback-based router, an assembly jump table)
  could hide one. **Neither hook has a `fallback` reachable by an unknown selector** — [TAX] §4.3
  measured that a nonsense selector on each returns an *empty* revert, which is what no-fallback
  looks like — so this risk is small, but it is not zero.
- Calldata is zero-filled in four shapes. A function needing a *specific* non-zero argument to
  reach its PoolManager call would not be driven there. **This is the weakest point of the sweep**
  and is the reason §1.5's conclusion is stated as "no reachable entry point *found*", not "proved
  impossible".
- It is a snapshot at one block, of code that has not changed in ~100k blocks (§0.1). A hook is
  immutable at a mined address, but nothing stops a *new* hook being deployed tomorrow.

## 2. The constraint set

**Every entry below was MEASURED.** Recommendations, reasoning and inherited brief claims are
excluded by construction — they are in §7 as questions or §8 as unknowns. Each carries what a
violation looks like in code, so a reviewer can recognise one without re-reading three reports.

### A. Settlement and accounting

---

**C-1. A token on a v4 pool leg MUST deliver the full amount it is asked to deliver INTO the
PoolManager. Skimming the inbound leg makes every sell revert.**

- **Measurement:** an inbound-skimming token reverts the swap with `CurrencyNotSettled()` =
  `0x5212cba1`. `settle()` credits `balanceOf(PoolManager) − syncedReserve`, i.e. **what actually
  arrived**, so a short delivery never zeroes the delta and `unlock` refuses to close. Positive
  control in the same run: the non-skimming shape settles and reaches its SELL branch.
- **Source:** [TAX] §2.3.
- **Violation looks like:** any `_update` / `transfer` override that reduces `value` when
  `to == <the PoolManager>`; any "burn on transfer" that fires on the pool leg.
- **Note:** `ArgusTaxToken.sol:358-360` states this as a fact about **v3** re-reading its own
  balance. That reason is wrong for v4 — v4 diffs a synced reserve — **but the conclusion is
  identical.** The comment needs rewording, not re-deciding.

---

**C-2. The opposite is NOT true: v4 does not verify what a recipient RECEIVED. A token may
short-change the taker on the way out and nothing reverts.**

- **Measurement:** delta owed `44053693071428186413124`, actually received
  `41851008417856777092468`, skimmed `2202684653571409320656` — exactly 500 bps — **and the swap
  did not revert.** `take` debits the caller's delta, calls `transfer`, and re-reads nothing.
- **Source:** [TAX] §2.1.
- **Violation looks like:** relying on a v4 delta as proof a recipient was actually paid. Any
  accounting that treats `BalanceDelta` as a settled receipt rather than an instruction.

---

**C-3. Deltas are per-currency. A debt in one currency cannot be cleared by settling another.**

- **Measurement:** paying a `currency1` debt with `currency0` reverts `CurrencyNotSettled()`
  `0x5212cba1`; the correct settlement through the identical call shape succeeds in the same run.
- **Source:** [TAKE] §2.5.
- **Violation looks like:** a settlement helper that loops over "what we hold" rather than over
  "what we owe, per currency".

---

**C-4. A v4 swap with no liquidity in its direction SUCCEEDS, returns a zero delta, and moves
nothing. A swap into a range already pinned at its price limit REVERTS.**

- **Measurement:** unprimed sell → `amount0 = 0, amount1 = 0`, no revert
  ([TAX] §2.4). Over-primed pool → `PriceLimitAlreadyExceeded(0xfffd..8d25, 0xfffd..8d25)`, both
  operands decoding to `MAX_SQRT_RATIO - 1` ([TAKE] §7.2 item 4).
- **Source:** [TAX] §2.4, [TAKE] §7.2.
- **Violation looks like:** a test or keeper that asserts only "the call did not revert". **Both
  edges of a single-sided pool are traps and each has cost this engagement a run.**

---

### B. Hook mechanics

---

**C-5. A hook's permissions are its ADDRESS, as an EXACT 14-bit target. Its ABI is not evidence of
anything.**

- **Measurement:** `Hooks.validateHookPermissions` compares all fourteen flags with `!=` on each,
  so permitted bits must be set **and unpermitted bits clear**. Live proof that ABI ≠ permissions:
  **Hook B `0x11e6…cc` implements all ten `IHooks` entry points while its address permits six** —
  six functions exist that the PoolManager will never call.
- **Source:** [TAX] §4.2–4.3, [TAX] §6.
- **Violation looks like:** a hook whose declared `getHookPermissions()` is treated as
  authoritative; a deploy path that does not re-mine after a bytecode or constructor-arg change.
- **Cost, so nobody budgets for it:** mining is **13,206 tries / ~8 ms** mean over 20 runs, and is
  **independent of which permissions are wanted** ([TAX] §6).

---

**C-6. A hook-taken fee is applied to the DELTA inside `swap()`. It cannot be escaped by how the
swapper redeems.**

- **Measurement:** taking the output as an ERC-6909 claim leaves the attacker with
  `41851008417856777092468` and the hook with `2202684653571409320656` — **the same split as the
  ERC-20 route, to the wei.** `Hooks.afterSwap` does `swapDelta = swapDelta - hookDelta`; the
  redemption choice is made afterwards on an already-reduced number.
- **Source:** [TAKE] §2.1.
- **Violation looks like:** a fee taken by watching token transfers rather than by returning a
  hook delta.

---

**C-7. A hook MUST NOT expose any entry point that causes it to become `msg.sender` to the
PoolManager. Doing so is a complete, permanent, public fee exemption.**

- **Measurement:** `Hooks.beforeSwap`, `afterSwap` and `afterModifyLiquidity` each open with
  `if (msg.sender == address(self)) return (…, ZERO_DELTA);`. The same hook charged
  `6681943857628911812001` on an ordinary swap and **exactly zero** through its own `swapFor`;
  `afterSwapCalls` did not increment.
- **Source:** [TAKE] §2.6. **Live instance count on Arc: ZERO** — §1 of this document.
- **Violation looks like:** any `swapFor` / `routeThrough` / `rebalance` / `migrate` / `harvest` on
  the hook that reaches `PoolManager.unlock`, `swap`, `modifyLiquidity` or `donate`. **The
  weakness reads as a convenience feature, which is why it needs a rule rather than review.**

---

**C-8. A hook can only tax pools whose `PoolKey` names it, and anyone may create a pool.**

- **Measurement:** a second pool `(token, USDC, fee 10000, spacing 200, hooks = address(0))` is a
  different `PoolId`; the hook's `afterSwapCalls` stayed `0`, the sink stayed empty, and the
  attacker received the entire gross `44053693071428186413124`.
- **Source:** [TAKE] §2.2.
- **Violation looks like:** any claim, in code comments or product copy, that a hook fee applies
  to "all trading" in the token.

---

**C-9. `donate()` cannot be taxed by a return-delta hook, at any address, with any permission
set.**

- **Measurement:** `PoolManager.donate` has **no hook-delta accounting** — its only
  `_accountPoolBalanceDelta` is for `msg.sender` — and `Hooks.sol` declares no
  `DONATE_RETURNS_DELTA` flag. Measured: `afterSwapCalls` unchanged, sink unchanged, donor really
  parted with 1,000 tokens.
- **Source:** [TAKE] §2.4, [TAKE] §0.1(b).
- **Violation looks like:** a fee model that assumes every value movement through a pool is
  taxable. (Donate pays *into* the pool, so it is not an exit route — but it is not a revenue
  route either.)

---

**C-10. `afterSwap`'s delta lands on the UNSPECIFIED leg, so with `afterSwap` alone the TRADE
DIRECTION chooses the fee currency, not the designer.**

- **Measurement:** in a `0x3600`-quoted pool, a **buy** paid its fee in the token
  (`2202684653571409320656`) and a **sell** paid in USDC (`336698`). Mapping quoted from
  `Hooks.afterSwap`.
- **Source:** [TAKE] §4.1.
- **Violation looks like:** downstream code (a splitter, an accountant, a UI) that assumes a single
  fee currency without also taking `beforeSwapReturnDelta`.

---

### C. The token

---

**C-11. Under v4 there is no per-pool contract, so a token-level `mainPool` comparison can only
mean the PoolManager singleton — which is every pool plus all flash accounting.**

- **Measurement:** the substitution was made and its consequences observed: every v4 pool of the
  token is taxed identically; **adding liquidity is indistinguishable from a sell** (the LP had to
  be exempted for its own position open to be untaxed); unrelated flash-accounting users are taxed.
- **Source:** [TAX] §2.5.
- **Violation looks like:** any v4 code that keeps `mainPool` as an address comparison. Under v4 a
  pool identity is a `PoolId`, and only a hook knows it.

---

**C-12. A transfer-based tax is COMPLETELY bypassable on v4, and it is a bypass rather than a
deferral.**

- **Measurement:** an ERC-6909 claim take charged **zero** on an identical swap that really entered
  the range; and `PoolManager.transfer(address,uint256,uint256)` moved the whole claim to a third
  party with the tax jar unchanged, the PoolManager's ERC-20 balance unchanged, and the recipient
  holding zero ERC-20.
- **Source:** [TAX] §2.6.
- **Violation looks like:** keeping a `_update` skim "as a backstop" alongside a hook. It collects
  nothing from anyone who routes through claims, while still carrying every cost in C-13.

---

**C-13. A swap-only hook does not fire on `modifyLiquidity`, so a hook-based fee needs no exemption
list. A transfer-based one does.**

- **Measurement:** `DirectCustody` opened a position with `hook.afterSwapCalls() == 0` and the fee
  sink empty, having been exempted from nothing. Under the transfer tax the same open had to be
  exempted or it took the SELL branch.
- **Source:** [TAKE] §3.3, and the exemption requirement at [TAX] §2.5.
- **Violation looks like:** re-introducing `isExempt` for a hook design. It also removes the
  `isExempt[address(0)] = true` subtlety at `ArgusTaxToken.sol:219`, which [TAX] §2.4 measured is
  load-bearing against a `mainPool` of zero.

---

### D. Custody and the locker

---

**C-14. `ArgusFeeLocker`'s immunity to the v4 `permit` / ERC-1271 route rests entirely on having
neither `isValidSignature` nor any way to answer it. Adding either — directly, by inheritance, or
by a fallback — makes the locked position approvable by a stranger.**

- **Measurement:** against an owner that answers ERC-1271, `permit` with **65 bytes of zeros**
  plants `getApproved(tokenId) == attacker`. Against the real `ArgusFeeLocker` implementation
  **and** against an EIP-1167 clone of it, `permit` reverts and `getApproved` stays `address(0)`.
- **Source:** [CUSTODY] §6.4; re-measured against the real contract in §4 of this document.
- **Violation looks like:** any `fallback()`, any Safe/ERC-1271 helper mixin, any base contract
  that supplies a default `isValidSignature`. `ArgusFeeLocker.t.sol`'s forbidden-name list already
  contains `isValidSignature`; **it is load-bearing, not decorative.**

---

**C-15. v4's PositionManager mints with `_mint`, not `_safeMint`. `onERC721Received` is NOT
required to hold a v4 position.**

- **Measurement:** a bare contract with no `onERC721Received` and no fallback received the NFT.
  Proven the contract genuinely lacked the function by calling that selector on it and asserting
  failure, with a positive control on a function it does have.
- **Source:** [CUSTODY] §5.4.
- **Violation looks like:** a PR adding `onERC721Received` to satisfy an assumed requirement, or a
  reviewer demanding it. (The locker already has one; it is inert on the v4 mint path.)

---

**C-16. Collecting fees from a v4 POSM position requires NO Permit2 allowance. The two approvals
are a MINTER requirement.**

- **Measurement:** a holder with a measured Permit2 allowance of `0` collected `49999` USDC units
  from a position minted for it by a separate armed party.
- **Source:** §4.1 of this document, sharpening [CUSTODY] §6.1.
- **Violation looks like:** arming Permit2 allowances on the locker "so it can collect". That is
  standing spend authority granted for no reason.

---

**C-17. The hook and the locker CANNOT be the same contract.**

- **Measurement:** a hook's address is mined and its low 14 bits are consumed by permissions;
  `ArgusFeeLocker` is an EIP-1167 clone target deployed per launch, whose address is whatever
  `Clones` produces. A per-launch clone cannot also land on a mined hook address.
- **Source:** [TAKE] §5.2.
- **Violation looks like:** a design that gives the locker hook permissions, or that mines a locker
  address per launch without accounting for C-5's exact-target requirement.

---

**C-18. A fee-taking hook adds NOTHING to `ArgusFeeLocker`'s frozen ABI. Direct custody would add
exactly one entry.**

- **Measurement:** read from `out/ArgusFeeLocker.sol/ArgusFeeLocker.json` — **15 functions, 1
  receive, 0 fallback**, unchanged. Direct v4 custody adds `"unlockCallback(bytes)"` → 15 → 16.
  A fee recipient needs **no surface at all**: a contract with zero functions, no `receive()` and
  no `fallback()` received `2202684653571409320656`.
- **Source:** [TAKE] §5, §5.1; [CUSTODY] §6.3.
- **Violation looks like:** a PR that grows the hardcoded list in
  `ArgusFeeLocker.t.sol:881` without an argument written down at the test.

---

### E. Fee currency, on Arc specifically

---

**C-19. A `0x3600` USDC credit does NOT invoke the recipient's `receive()`. A native `0x0` take
DOES.**

- **Measurement:** the PoolManager has no `receive()` and no `fallback()` (a bare value transfer
  reverts; an EOA control succeeds), yet **39 real `0x3600` `Transfer` logs land on it across three
  10,001-block windows, in transactions with `status = 0x1`**, and it holds **22,730 USDC**.
  Controls: 2,193 transfers in the window with no `to` filter; 0 to `0xdead…dead`. The native half
  was then driven directly: a recipient counted the fee **in its `receive()`**.
- **Source:** [TAX] §7, §7.1; [TAKE] §4.2.
- **Violation looks like:** assuming symmetry between the two Arc money views on any payout path.

---

**C-20. Because of C-19, a NATIVE-denominated hook fee puts arbitrary recipient code inside
`PoolManager.swap`, and one rejecting recipient bricks every swap in the pool.**

- **Measurement:** a recipient whose `receive()` reverts made the whole swap revert. Positive
  control in the same run: an accepting recipient, same hook code, same pool shape, same
  50,000-token sale — succeeds and the fee lands.
- **Source:** [TAKE] §4.3.
- **Violation looks like:** a native-quoted fee path with no answer for a hostile, expensive or
  blocklisted recipient. **`ArgusFeeLocker`'s park-don't-revert pattern does NOT transfer here** —
  a hook's `take` must settle inside the same frame or the unlock will not close.

---

### F. Measurement discipline these PRs inherit

---

**C-21. A selector's presence or absence in bytecode proves nothing about whether a function
exists. Only a call does.**

- **Measurement, both directions:** `isValidSignature` `0x1626ba7e` is **present** in v4 POSM's
  runtime code and **reverts when called** — it is the ERC-1271 magic return value being compared
  against. `balanceOf(address,uint256)` `0x00fdd58e` appears **zero times** in the PoolManager's
  24,009 bytes and **dispatches fine**, because its leading zero byte makes solc emit
  `PUSH3 fdd58e` (one hit at offset 26) instead of `PUSH4 00fdd58e` (zero hits). Control:
  `mint(address,uint256,uint256)` `0x156e29f6`, no leading zero, **is** emitted as `PUSH4`.
- **Source:** [CUSTODY] §1.5, [TAX] §2.7.
- **Violation looks like:** an audit note, a gate, or a verification script that greps a selector.
  Roughly **one function in 256** has a leading-zero selector and is invisible to a grep.

---

**C-22. Arc's `eth_getLogs` bounds `toBlock − fromBlock` at 10,000, so an inclusive range of 10,001
blocks is ACCEPTED and 10,002 is rejected.**

- **Measurement:** 9,999 / 10,000 / 10,001 blocks all return 13 logs; 10,002 →
  `"eth_getLogs is limited to a 10,000 range"`.
- **Source:** [CUSTODY] §8.2.
- **Violation looks like:** an indexer sized to a 10,000-block *count*, or one using
  `toBlock: "latest"` — the chain advances between the two resolutions and can push a nominally
  legal range over the edge.

---

**C-23. The `0xef` precompile marker covers the WHOLE `0x1800…` page, not addresses
`0x1800…0000-0005`. You cannot tell an implemented precompile from an unimplemented address by
reading code.**

- **Measurement:** `…0006`, `…0007`, `…000a`, `…0010`, `…0020`, `…00ff` all return `0xef`;
  discriminating controls `0x1801…0000`, `0x1700…0000` and `0xdead…dead` all return `0x`.
- **Source:** [CUSTODY] §8.2.
- **Violation looks like:** `ArcPrecompiles.FIRST_UNMODELLED` being read as "the first address
  that is not a precompile". It is not; it is the first one nothing has needed yet.

---

**C-24. Any operation that moves the `0x3600` quote leg is emulated under test. The traded token's
own ERC-20 storage is real.**

- **Measurement:** with the real `0xef` byte re-etched over the precompile, the buy skim
  (`9,500e18` / `500e18`) and the sell surcharge (`52,500e18` debited / `2,500e18` banked) both
  still execute, while a plain USDC transfer fails and the whole swap fails. A **native**-quoted
  pool needs no shim at all.
- **Source:** [TAX] §3, [TAX] §5.1, [TAKE] §6.
- **Violation looks like:** a report or PR that claims a USDC-denominated figure is proven against
  real Arc, or that dismisses a token-side result as "shim-dependent" when it is not.

## 3. Contradictions between the reports, and which conclusion stands

**No two reports assert opposite measurements.** What exists is four cases where a later spike
resolved, sharpened or superseded an earlier one, plus one internal correction each report made to
itself. All are listed, because a reader picking up one report alone would otherwise inherit the
earlier state.

---

### 3.1 RESOLVED — an unknown answered later

[CUSTODY] §10 item 3 lists as **unknown**: *"whether a real Arc USDC credit invokes the recipient's
`receive()`."*

**[TAX] §7 answered it: it does not.** The PoolManager has no `receive()` and no `fallback()`, yet
39 real `0x3600` `Transfer` logs land on it in successful transactions and it holds 22,730 USDC.
**[TAX] stands.** [CUSTODY]'s unknown is closed and should not be re-opened.

Consequence [CUSTODY] itself flagged: the `receive()` both custody models carry is **not needed on
the `0x3600` collect path**. It is needed if the quote leg is native (C-19, C-20).

---

### 3.2 SUPERSEDED BY A CLIENT DECISION — direct vs NFT custody

[CUSTODY] §9 recommended the **direct** model on three grounds: the ERC-1271 surface, ABI
enumerability, and gas. **The client has chosen the NFT model.**

That does not falsify any [CUSTODY] measurement — all three still hold as stated — but it changes
which ones bind:

| [CUSTODY] measurement | Status under the NFT choice |
|---|---|
| ERC-1271 route is live on v4 POSM (§6.4) | **still true**, and now load-bearing — §4, C-14 |
| a surfaceless owner is immune (§6.4 row 2) | **re-measured against the real locker and its clone** — §4 |
| direct custody adds `unlockCallback` 15→16 (§6.3) | **moot** — the NFT model adds nothing (C-18) |
| the POSM model needs two Permit2 approvals (§6.1) | **sharpened**: a MINTER requirement, not the holder's — §4.1, C-16 |
| direct is cheaper: 156,577 vs 293,037 open (§6.1) | still true; a cost knowingly accepted |

**What [CUSTODY] §9 said and what stands:** its objection was that the POSM model's risks are
*unenumerable* by the locker's own ABI test. That remains true and is why C-14 is written as a
rule rather than left as a passing observation.

---

### 3.3 SHARPENED — "the sell surcharge survives" is true but no longer relevant

[TAX] §2.2 measured that the transfer-based **sell surcharge survives v4 settlement** (pool paid
`50000e18`, seller debited `52500e18`, `2500e18` banked). Read alone, that reads like a green light
for keeping the token-level tax.

**[TAX] §2.5–2.6 then established the mechanism is dead anyway** — `mainPool` has no referent, and
ERC-6909 bypasses it entirely — and **[TAKE] §3.1** measured the max-sell case: the transfer tax
collects **0** where a hook collects **336698**.

**The later conclusion stands (C-12).** §2.2's survival result is a fact about v4's accounting, not
an argument for the design.

---

### 3.4 A COMMENT IN `src/` WHOSE REASON IS WRONG AND WHOSE CONCLUSION IS RIGHT

`ArgusTaxToken.sol:358-360` justifies the surcharge design with *"v3 verifies payment by re-reading
its own balance inside the swap callback."* Under v4 there is no pool contract and no callback
balance check, so the stated reason does not apply — but `settle()` diffs a synced reserve and
reaches the same verdict (C-1).

**The conclusion stands; the reason needs rewording.** Recorded here because a later PR reading
that comment could reasonably conclude the constraint had evaporated. It has not.

---

### 3.5 AN ASYMMETRY WORTH NAMING — "adds nothing to the ABI" argued both ways

[CUSTODY] §6.3 treats *"the POSM model would pass all three surface tests completely unchanged"* as
an **argument against** it: risks that an enumeration cannot see.

[TAKE] §5 treats *"a fee-taking hook adds nothing to the locker's list"* as a **neutral fact**.

Both are correct and they are not in conflict — the POSM model adds unenumerable *approvals and a
transferable NFT*, while the hook adds a *separate contract* with its own address and its own
surface. But the phrase means different things in the two places, and a reader skimming both would
be entitled to be confused. **Neither conclusion is withdrawn.**

---

### 3.6 Internal corrections each report already made to itself

Listed so they are not rediscovered as findings:

| Report | Corrected | From → to |
|---|---|---|
| [CUSTODY] §6.0 | its own gas probe (two `int128` in one slot, 22,100 gas) **inverted the collect comparison** | 63,597 → **44,090** |
| [TAX] §2.4 | sells run without priming were **silent no-ops**; would have published "v4 tolerates an inbound skim" | false → C-4 |
| [TAKE] §3.2 | Q2 gas measured against a fixture writing a string per transfer | 27,215 → **661**, a 41× overstatement |
| [TAKE] §7.2 | over-primed pool pinned at `MAX_SQRT_RATIO - 1` | a revert misreadable as a multi-hop finding |
| this doc §1 | an `unlockCallback` control that could not distinguish "no such function" from "bad args" | fixed to judge on the detector, §1.4 |

**Five instrument defects across four spikes, every one caught by a control rather than by
review.** That is the strongest argument for keeping the control discipline in the constraint set
(C-21 through C-24).

## 4. The ERC-1271 question, settled for the NFT model

# **The risk does NOT apply. Measured against the real `ArgusFeeLocker`, in both the implementation and the CLONE, with the attack shown working in the same run.**

[CUSTODY] §6.4 measured that v4's PositionManager `permit` resolves a **contract** owner's
signature through `IERC1271(owner).isValidSignature`, and planted an approval on a locked position
using **65 bytes of zeros**. That was one of three reasons it recommended direct custody. **The
client has chosen the NFT model**, so this stops being comparative and becomes load-bearing.

[CUSTODY] tested a stand-in (`PosmCustody`). This tests the **real contract from `src/`**, imported
read-only and unmodified.

```
[PASS] test_E1271_positiveControl_attackWorksAgainstAnObligingOwner()
  E1271 control: 65 zero bytes plants an approval on an obliging owner
[PASS] test_E1271_realLockerImplementationIsImmuneToPermit()
  E1271: the real ArgusFeeLocker implementation is IMMUNE
[PASS] test_E1271_realLockerCLONEIsAlsoImmune()
  E1271: the ArgusFeeLocker CLONE is IMMUNE too - the proxy cannot answer
```

**The clone case is the one that matters and it is not obvious.** An EIP-1167 minimal proxy **does
have a fallback** — that is the entire mechanism — so "the locker has no fallback" is true of the
implementation and **false of what the Portal actually deploys**. The clone forwards
`isValidSignature` by `delegatecall` to an implementation that has neither that function nor a
fallback of its own, the inner call reverts, and the proxy propagates. Controls in the same test:
`isValidSignature` on the clone fails, while `positionId()` through the same proxy **succeeds and
returns 32 bytes** — so the failure is the missing function, not a broken proxy.

**For the record, precisely:** the locker's natspec argument ("the functions it does NOT have")
holds on v4, for the deployed shape, at this block. It is satisfied *because of an absence*, which
is exactly as fragile as [CUSTODY] §9 said — one obliging `fallback()` or one inherited helper with
an ERC-1271 entry point would flip it. That fragility is now **C-14** in §2, and
`ArgusFeeLocker.t.sol`'s existing forbidden-name list already contains `isValidSignature`.

### 4.1 A related precision correction: the two Permit2 approvals are a MINTER requirement

[CUSTODY] §6.1's table records "standing approvals required: **two**" for the POSM model, and it is
easy to read that as a property of *holding* a position. It is not.

```
[PASS] test_E1271_aHolderThatArmedNoApprovalsCanStillCollect()
  E1271/approvals: fees collected with ZERO Permit2 allowance: 49999
```

A holder that never armed anything — negative control confirms its Permit2 allowance is `0` —
collected real fees from a position minted for it by a separate, armed party. Permit2 is consulted
when POSM **settles a debt owed by a caller other than itself**, i.e. on the **mint**. Collecting
only **takes**.

**So in the Argus flow, where the Portal mints the position to the locker, the two approvals belong
to whatever contract pays for the mint — not to the locker.** The locker's ABI and its approval
surface are both unaffected. This is a sharpening of [CUSTODY] §6.1, not a contradiction of it.

## 5. Claims in the three reports: CONFIRMED

Re-checked in this session against live chain state, not transcribed.

| Claim | Source | Re-measurement |
|---|---|---|
| chain id 5042 | all three | `eth_chainId` → **5042** |
| Hook A `0xf73a…cc` = 7,034 bytes | [TAX] §4.2 | **7,034 at head (19,087,641) and at 18,985,000** |
| Hook B `0x11e6…cc` = 7,345 bytes | [TAX] §4.2 | **7,345 at both** |
| Hook B implements more entry points than its address permits | [TAX] §4.3 | **confirmed and extended**: the opcode-walk finds 22 dispatch candidates including all ten `IHooks`, against an address permitting six |
| Hook A carries `owner()` / `transferOwnership` | (new) | present in its dispatch table; `factory()` and `VERSION()` also identified |
| `unlockCallback(bytes)` = `0x91dd7346` | [CUSTODY] §1.4 | asserted against `keccak256` in-test |
| `unlock` `0x48c89491`, `swap` `0xf3cd914c`, `modifyLiquidity` `0x5a6bcfda`, `take` `0x0b0d9c09` | [TAX], [TAKE] | all four asserted against `keccak256` in `test_J1_control_detectorSeesHookToPoolManagerCalls` |
| the ERC-1271 `permit` route is live on Arc's v4 POSM | [CUSTODY] §6.4 | **re-fired**: 65 zero bytes planted `getApproved == attacker` on an obliging owner, at block 18,985,000 |
| a surfaceless owner is immune to it | [CUSTODY] §6.4 | **re-measured against the real `ArgusFeeLocker`** and against an EIP-1167 clone |
| `ArgusFeeLocker` ABI: 15 functions / 1 receive / 0 fallback | [TAKE] §5 | read again from the artifact; unchanged |
| POSM mints with `_mint`, so no `onERC721Received` is needed | [CUSTODY] §5.4 | relied on throughout §4; every position here was minted to a contract that never implements it |
| hook addresses are an exact 14-bit target; mining is milliseconds | [TAX] §6 | exercised repeatedly — every hook in this file is mined in-test with no measurable cost |
| the repo's fork pin 18,050,000 works; hooks need a later pin | [TAX] §4.3 | both used here, 18,050,000 for `SpikeV4Base` and 18,985,000 for the hook sweep |
| fork tests must run single-threaded | all three | followed; **169 fork tests pass, 0 failed** |

## 6. Claims in the three reports: REFUTED or WEAKENED

**Nothing in the three reports was REFUTED by this spike.** Every measurement re-checked held. That
is worth stating plainly rather than manufacturing a refutation.

Three items are **weakened, sharpened or superseded**, and each is a place a later PR could
otherwise inherit the wrong emphasis:

---

**W-1. [CUSTODY] §6.1's "standing approvals required: two" — SHARPENED.**

True of the *minter*, false of the *holder*. Measured: a holder with a Permit2 allowance of `0`
collected `49999`. §4.1, C-16. A PR arming allowances on the locker "so it can collect" would be
granting standing spend authority for no reason.

---

**W-2. [CUSTODY] §9's recommendation of direct custody — SUPERSEDED by the client's choice, and
its ERC-1271 leg is now SATISFIED rather than avoided.**

The recommendation's first reason was that direct custody *deletes* the ERC-1271 surface rather
than defending it. Under the NFT model that surface exists and is defended — and §4 measures that
the defence actually works, on the real contract and on the clone. **The defence is an absence,
which is fragile by nature; that is C-14 and it is why `isValidSignature` is on the locker test's
forbidden list.** Nothing here says the NFT choice is wrong; it says what now has to stay true.

---

**W-3. [TAX] §2.2's "the sell surcharge survives v4 settlement" — TRUE BUT SUPERSEDED.**

Correct as an accounting fact, misleading as a design signal, because §2.5/§2.6 of the same report
kill the mechanism for unrelated reasons. §3.3, C-12.

---

### 6.1 One claim this spike could not check

[CUSTODY] §8.3 lists as **untested** that the PoolManager, StateView and V4Quoter are
byte-identical to the same-named contracts on Robinhood Chain 4663. **Still untested** — no 4663
endpoint was used here either. It bears on nothing in this document, but it remains open.

## 7. OPEN QUESTIONS — stated as questions, not assumptions

Things the four spikes hit and did not resolve. **These are questions. None of them is a
recommendation, and none should be read as implying an answer.**

### 7.1 About the fee

1. **If `afterSwap` alone is used, a buy pays its fee in the token and a sell in the quote (C-10).
   Is a single fee currency required downstream — and if so, does taking
   `beforeSwapReturnDelta` as well solve it, or does it move the problem?** Never tested;
   [TAKE]'s prototype was `afterSwap`-only.
2. **What is the gas cost attributable to the fee mechanism itself?** [TAKE] §4.5 measured two
   whole swaps on two different pools (323,414 native vs 204,520 ERC-20) and says explicitly the
   difference is not attributable to the fee path alone. The `take` was never isolated.
3. **Exact-output swaps put the fee on the input leg. Is that acceptable, and has anyone traded
   one?** [TAKE]'s hook handles the case in code; no test drives it.
4. **Can one hook serve many launches?** [TAKE]'s prototype has an `immutable` fee recipient, so it
   is one hook per recipient. A shared hook needs per-pool recipient resolution; a per-launch hook
   needs a mined address per launch. Neither was built. ([TAKE] §5.2, C-17.)

### 7.2 About the pool

5. **Should the Argus pool be quoted in the `0x3600` ERC-20 view or in native `0x0`?** Both exist
   on Arc and both work. C-19/C-20 measure that native puts recipient code on the swap path; [TAX]
   §5.1 measures that native is the only configuration testable with no shim at all. **The two
   measurements point in opposite directions and the trade has not been made.**
6. **A hook can only tax pools whose `PoolKey` names it (C-8). Is a rival untaxed pool an accepted
   product risk, or does something need to discourage one?** No mechanism was tested; there may
   not be one.
7. **A pool's `PoolKey` contains the hook address, so replacing a hook means a different pool. What
   is the migration story if the hook needs fixing after launch?** Not investigated in any spike,
   and it bears directly on how much must be right first time.

### 7.3 About the token

8. **Removing the `_update` override also removes `_syncShares`, the dividend tracker's balance
   feed. What replaces it?** This depends on the open `eligibleSupply` decision, which every spike
   has been forbidden to need and none has needed. ([TAX] §9.5, [TAKE] §3.5.)
9. **Does the pre-graduation pool block (`ArgusTaxToken.sol:334-339`) move into a `beforeSwap`
   hook, stay in the token, or disappear?** [TAKE] §3.4 lists it as untested; the prototype carried
   no `beforeSwap` permission.

### 7.4 About the environment

10. **Do Arc's deployed routers expose the ERC-6909 redemption path, or a self-swap path, to an
    ordinary user?** Every swap in every spike drove `PoolManager.unlock` directly; no router was
    used. This does not change C-6 (the fee is charged before redemption) but it changes how
    *reachable* C-7's class of weakness is in practice.
11. **Why did 392 probes across the two live hooks produce ZERO PoolManager calls of any kind — not
    even a settlement `take`?** Hook A carries `take` as a constant (§1.2) and [TAX] §5 measured it
    charging nothing on a real swap. Is it configured to a zero rate, gated on a whitelist, or
    dormant? Unresolved, and [TAX] §10 item 1 already listed it.
12. **What are the 11 unidentified selectors on Hook A and the 10 on Hook B?** Not named. §1.3
    covers them by execution rather than by identity, which answers the self-swap question but not
    the "what is this contract" question.
13. **Is Arc's node-level blocklist on native transfers reachable from a hook's fee payout?** Not
    emulable and untested by any spike. It compounds C-20.

### 7.5 About the method

14. **Could a hook hide an entry point from the opcode-walk extractor** — an assembly jump table,
    a fallback-based router? §1.7 states this as the sweep's weakest point. Neither live hook has a
    reachable fallback ([TAX] §4.3 measured empty reverts on nonsense selectors), so it is small
    here, but the method has a hole in principle.

## 8. Still unknown — stated as unknown, not assumed

Distinct from §7: these are things nobody has a way to find out cheaply, rather than questions
awaiting a decision.

1. **What Hook A and Hook B actually are** — which products, whose. Not attempted by any spike;
   out of scope each time.
2. **What `0x44b1091009c6f459fe4bf85586204134e2f29774` is** — 24,217 bytes, bound to the same
   PoolManager, Solady-style errors including `LIQUIDITY`, `RANGE1`, `SQRT_BOUNDS`, `NAME`,
   `ALLOWANCE`; the dominant LP writer at 9 of 16 `ModifyLiquidity` logs. Launchpad-shaped.
   Identity never established. ([CUSTODY] §2.2, §10 item 1.)
3. **Who emitted the 9 ERC-6909 `Transfer` logs** on the PoolManager. The 9-and-9 coincidence with
   `0x44b1…` was never proven causal. ([CUSTODY] §10 item 2.)
4. **Long-run behaviour of anything measured here.** Every result is one position, a handful of
   swaps, at one or two pinned blocks, in pools the tests created. Nothing says anything about many
   positions, tick crossings at scale, or a position going fully out of range and back.
   ([CUSTODY] §10 item 7.)
5. **Byte-identity of PoolManager / StateView / V4Quoter against chain 4663.** No 4663 endpoint has
   been used in any spike. ([CUSTODY] §8.3.)
6. **Whether `unlockCallback` being permissionlessly callable is genuinely harmless** on a
   direct-custody contract. Argued in [CUSTODY] §9, never tested. Moot under the NFT choice but not
   answered.
7. **Whether a hook that anyone can name in a `PoolKey` is safe against a hostile pool.** [TAKE]
   §9 item 8 raised it: anyone can create a pool naming a hook, with any currencies, and the hook
   will take a fee on it. **Never attacked.**
8. **The real distribution of Arc's liquidity across v4 and v3.** All eleven v4 pools were counted
   in one 171,000-block window ([CUSTODY] §2); nothing establishes what fraction of Arc's trading
   that represents.

## 9. What was written, and what was not

**Added — three files:**

| File | Purpose |
|---|---|
| `contracts-ark/V4_DESIGN_CONSTRAINTS.md` | this document |
| `contracts-ark/test/fork/SpikeV4Constraints.t.sol` | Job 1's sweep and controls; the ERC-1271 measurement against the real locker (9 tests) |
| `contracts-ark/tools/spike-selector-sweep.mjs` | opcode-walking selector extractor, validated twice by exact set equality |
| `contracts-ark/tools/spike-sigs.txt` | its selector dictionary, generated by `cast sig` |

**NOT modified:** anything under `src/` (not one line), `foundry.toml`, `Makefile`, `ArcV4.sol`,
`Arc.sol`, `Fixtures.sol`, `ArcPoolFixture.sol`, or any of the three prior spike reports or their
test files. **No new dependency** — `make setup` remains sufficient.

`ArgusFeeLocker` is **imported read-only** from `src/` so the ERC-1271 measurement runs against the
real contract rather than a stand-in. `SpikeV4Base`, `PosmCustody`, `FeeTakingHook` and
`SelfSwappingHook` are imported from the prior spikes rather than reimplemented — **`SelfSwappingHook`
is load-bearing**, as the positive control ground rule 5 requires.

### 9.1 A note on the keccak dictionary

`spike-selector-sweep.mjs` loads its signature dictionary from a file generated by Foundry's
`cast sig` rather than hashing in Node. **Node has no keccak256** — its `sha3-256` is NIST SHA3,
a different padding that would produce wrong selectors *silently*. Hand-rolling crypto inside a
measurement tool is exactly the kind of unverified instrument these spikes keep catching, so it
was not done.

The tool also uses `fileURLToPath`, not `new URL(...).pathname`: this repo's root contains a space
(`Agent Mac`), which `.pathname` percent-encodes into `Agent%20Mac`, making every read fail with
`ENOENT`. That trap is documented in the root `CLAUDE.md` and has bitten this tree before.

### 9.2 Verification

- `forge test --no-match-path 'test/fork/*'` → **308 passed, 0 failed** (unchanged; this spike adds
  no unit tests).
- `forge test --match-path 'test/fork/*' --threads 1` → **169 passed, 0 failed**, exit 0 (was 160;
  +9).
- This file alone: **9 tests, 2 suites** — `SpikeSelfSwapSweepTest` 5, `SpikeLockerErc1271Test` 4.
- No RPC 429 or 503 was seen in the final run. One 503 was hit in an earlier session and is
  documented in [TAKE] §7.3; the endpoint's own body says *"No answer was obtained, so nothing
  about the result should be assumed"*, and the affected suite was re-run whole.

### 9.3 Fork blocks

| Pin | Used by | Why |
|---|---|---|
| **18,050,000** | `SpikeLockerErc1271Test` (via `SpikeV4Base`) | the repo's existing `ArcPoolFixture.FORK_BLOCK` |
| **18,985,000** | `SpikeSelfSwapSweepTest` | both live hooks postdate the repo pin; this is the pin [TAX] §4 used |

### 9.4 How to reproduce

```
cd contracts-ark
make setup
export ARC_RPC_URL=https://rpc.arc-scan.org

# JOB 1
node tools/spike-selector-sweep.mjs \
  0xf73a3f56c533f7f1146fbc97806f07efa66ce0cc \
  0x11e652f7538f25228644c89ceff69c34dfb6e8cc
forge test --match-path 'test/fork/SpikeV4Constraints.t.sol' --threads 1 -vv
```

### 9.5 What this document deliberately does NOT contain

No architecture, no contract sketches, no interface proposals, no phasing, and no opinion about
what should be built. **§2 is constraints; §7 is questions; §8 is unknowns.** Where a prior report
made a recommendation, this document records only whether its *measurements* still stand — see
§3.2 and W-2 for the one case where a recommendation was superseded by a client decision.
