# ArgusV4FeeLocker — the permanent vault for one launch's Uniswap v4 position

**Status:** COMPLETE
**Branch:** `feat/v4-fee-locker`, based on **`3a16fd0`**
**Chain:** Arc mainnet, chain id 5042. Fork pin **18,050,000** (`ArcPoolFixture.FORK_BLOCK`).
**Date:** 2026-09-04

One new file under `src/`: `contracts-ark/src/ArgusV4FeeLocker.sol`. Nothing else under `src/`
was read-modify-written, and the claim is checked rather than asserted:

```
$ git diff --stat 3a16fd0 HEAD
(empty - no tracked file changed)

$ git status --porcelain --untracked-files=all
?? contracts-ark/V4_FEE_LOCKER_REPORT.md
?? contracts-ark/src/ArgusV4FeeLocker.sol
?? contracts-ark/test/fork/ArgusV4FeeLockerFork.t.sol
?? contracts-ark/test/unit/ArgusV4FeeLocker.t.sol

$ sha256 of each src/ file vs the same file at 3a16fd0
UNCHANGED ArgusFeeLocker.sol       83cba59e8dd838542458979e3429f9a23f19cac9a3bcef8f59dc1c72fb725448
UNCHANGED ArgusPortal.sol          d8f07f402b1be3b835f3d6402ebf3e0a479b2e205035a7c9bb5e455886499df0
UNCHANGED ArgusTaxToken.sol        6b286fb380a0490d4069c4f6336ac1cf4c423f9230b4d052c4d34e2a82b3b900
UNCHANGED ArgusTaxProcessor.sol    ce6b9191eb36d972ee6efd257bdf2d098d720bd895c0dd6610027cf19e62d4ca
UNCHANGED ArgusDividendTracker.sol 7a64a3650ed6d507d088ffce8563bfa607b96ef61a26d7d2b4eab1f1f994e809
```

`foundry.toml`, `Makefile`, `remappings.txt`, `test/utils/*` and every prior spike report and its
test file are also untouched. No new dependency: `make setup` remains sufficient.

**It is a new contract, not a port.** `AUDIT_HOOK_PERMANENCE.md` §B2 measured that
`src/ArgusFeeLocker.sol` is a Uniswap *v3* locker whose two outward selectors
(`positions(uint256)` `0x99fbab88`, `collect((uint256,address,uint128,uint128))` `0xfc6f7865`)
do not exist on the deployed v4 PositionManager, and that a real clone of it pointed at v4 cannot
bind a v4 position at all. The v3 locker was read here for its **discipline** — the absence set,
the park-don't-revert payout, the two decimal scales, the ordering rule, the ABI freeze — and for
none of its calls.

---

## 0. VERDICT

**Built, and it is SMALLER than the contract it replaces: 13 external functions, no `receive()`,
no `fallback()`, against the v3 locker's 15 / 1 / 0.** Every removal has a measurement behind it
and every one is argued in §3. The constraints document is explicit (C-18) that a surface *larger*
than the v3 locker's would be a finding about the design rather than a fact about v4; it did not
grow.

Against the real Arc deployment, at block 18,050,000: a single-sided position minted above spot
straight to an `ArgusV4FeeLocker` **clone**, a real buy into the range and a real sell back out,
then a permissionless `collect()` that harvested **49,999 USDC units and 220.268465357140932065
tokens**, split the quote 30/70 to the treasury and creator to the wei, burned the whole token leg
to `0xdead`, and **left the principal at exactly `5000000000000000` with the NFT unmoved**. Fees
credited by a stranger's `donate` — with no swap anywhere in the transaction — are collectable
through the same path. The locker collected all of it holding a **Permit2 allowance of zero**, with
the minter's non-zero allowance as the control in the same run.

The ERC-1271 lock holds in **both** shapes the Portal can produce — the implementation and the
EIP-1167 clone — against **both** ERC-721 permit routes, `permit` and the wider `permitForAll`,
with the attack shown *working* on an obliging owner in the same run and then using its planted
blanket operator to empty that owner's position.

**Twenty-five guards were each proven by planting the defect it exists to catch. Twenty-four went
RED. One did not, and that is the most useful result in this report:** swapping the harvest's
action byte from `DECREASE_LIQUIDITY 0x01` to `INCREASE_LIQUIDITY 0x00` left every fork assertion
green, because at a liquidity of zero the deployed PositionManager treats them as the same
operation. The fork suite therefore does **not** prove that byte; the unit suite's mock does, and
that is now stated rather than implied (§4, §9.4).

**Three numbers in `AUDIT_HOOK_PERMANENCE.md` §1 were re-derived here. One is confirmed, one is
confirmed with a caveat about the instrument, and one is wrong** (§9).

**What is NOT done, and is not in scope:** the Portal does not know this contract exists. Nothing
deploys it, nothing clones it, nothing mints into it outside these tests. There is no deploy
script and no wiring. `eligibleSupply`, the hook, the token and the processor are untouched.

---

## 1. Environment, method, and what was actually opened

`forge 1.7.1`, solc 0.8.24, optimizer 200, `evm_version = "cancun"`, `via_ir` off — the toolchain
already in `foundry.toml`, unchanged. `lib/` is the gitignored working-tree state: `forge-std` and
`openzeppelin-contracts` v5.6.1, nothing added. Fork tests run **single-threaded**.

### 1.1 Ground rule 2: v4 was opened, not inherited from `ArcV4.sol`

`test/utils/ArcV4.sol` hand-declares six PositionManager functions and **four** action bytes. The
audit's central methodological point is that nothing may be encoded from that subset as if it were
the surface. So `Uniswap/v4-periphery@dce236d` and `Uniswap/v4-core@46c6834` — the exact commits
the audit names — were cloned and read directly. The files this contract's behaviour actually turns
on, read in full rather than grepped:

| File | Why it was opened |
|---|---|
| `v4-periphery/src/libraries/Actions.sol` | the real action-byte set, and its size |
| `v4-periphery/src/PositionManager.sol` | `_handleAction`, `_decrease`, `_increase`, `_modifyLiquidity`, `_takePair`, `modifyLiquidities`, `msgSender`, `nextTokenId`, `getPoolAndPositionInfo` |
| `v4-periphery/src/libraries/CalldataDecoder.sol` | `decodeModifyLiquidityParams`, `decodeCurrencyPairAndAddress`, `decodeActionsRouterParams` — the exact `abi.encode` shape `collect()` must produce |
| `v4-periphery/src/libraries/SlippageCheck.sol` | why `amount0Min = amount1Min = 0` is correct for a zero-liquidity decrease, and why a liquidity-taking hook makes the same call revert |
| `v4-periphery/src/base/DeltaResolver.sol` | `_take` returns early on a zero amount — which is why an empty crank succeeds |
| `v4-periphery/src/base/BaseActionsRouter.sol`, `src/libraries/ActionConstants.sol` | `_mapRecipient`, and that `address(1)` / `address(2)` are magic recipients |
| `v4-periphery/src/base/ERC721Permit_v4.sol` | the three signature-gated approval routes, including `permitForAll` |
| `v4-core/src/PoolManager.sol`, `src/types/Currency.sol` | `take` → `Currency.transfer` → a plain `transfer(address,uint256)` for a non-zero-address currency, i.e. **no value call, so no `receive()` on the recipient** |
| `v4-core/src/types/PoolId.sol` | `PoolId == keccak256(abi.encode(key))` |

### 1.2 Ground rule 2, second half: every selector proven by a live call, not a grep

C-21 measures that a selector's presence in bytecode proves nothing in either direction. The four
functions `ArgusV4FeeLocker` calls on the PositionManager were therefore each **called** against
the live deployment at `0x6049c9a0e26405C0985f9E3685C87d0aE917f82B`:

```
$ cast call 0x6049…f82B "nextTokenId()(uint256)"                      -> 167              (head)
$ cast call 0x6049…f82B "getPoolAndPositionInfo(uint256)(...)" 1       -> (0x8093…7934, 0xa9Da…EB64, 3000, 60, 0x0000…0000), 4392…3472
$ cast call 0x6049…f82B "getPositionLiquidity(uint256)(uint128)" 1     -> 50000000000000
$ cast call 0x6049…f82B "ownerOf(uint256)(address)" 1                  -> 0x9701fb0aDe1E269c8f64Ec0C7b3cfADB31A13A52
```

| Signature | Selector | Answers live |
|---|---|---|
| `ownerOf(uint256)` | `0x6352211e` | yes |
| `getPoolAndPositionInfo(uint256)` | `0x7ba03aad` | yes |
| `getPositionLiquidity(uint256)` | `0x1efeed33` | yes |
| `modifyLiquidities(bytes,uint256)` | `0xdd46508f` | yes (by execution, throughout the fork suite) |

The `PoolKey` field order is not transcribed on trust either: `bindPosition` decodes a real
`getPoolAndPositionInfo` return and asserts on the currencies it finds. A wrong field order would
put a currency where the fee is, and every bind would revert `PairMismatch`.

### 1.3 The population was counted before it was sampled

The audit's §Q7 complaint about the spike it audited is that it "drove 4 action bytes out of 30"
without ever counting the population. This contract encodes **two**, so the population was counted
first — and counted on the **deployment**, not from a source read of a commit the deployment may
predate (`test_S1_countTheActionBytesTheDeployedPosmAccepts`):

```
S1 action bytes accepted by the deployed PositionManager: 15
S1 accepted (decimal): 0 1 2 3 4 5 11 13 14 17 18 19 20 21 22
```

i.e. `0x00 0x01 0x02 0x03 0x04 0x05 0x0b 0x0d 0x0e 0x11 0x12 0x13 0x14 0x15 0x16` — exactly the
fifteen branches in `_handleAction` at `dce236d`, arrived at independently. **The discriminator is
the revert, not the outcome:** every probe is driven with empty params and a tokenId nobody owns,
so every probe fails; an action the dispatcher does not know fails with
`UnsupportedAction(uint256)` = `0x5cda29d7` and one it does know gets past the dispatcher and dies
later on a decode or an authorisation check. Those are different bytes. The classifier's needle is
checked against `keccak256("UnsupportedAction(uint256)")` in the same test, and three controls fire
in the same run: `0x01` and `0x11` — the two this locker encodes — must classify as ACCEPTED, and
`0x1f` must classify as UNSUPPORTED.

The PositionManager's dispatch table was also re-derived, with the repo's own
`tools/spike-selector-sweep.mjs` — see §9.2, where it disagrees with the audit by one and the
disagreement is explained rather than split.

---

## 2. The contract, function by function

`contracts-ark/src/ArgusV4FeeLocker.sol`. 5,184 bytes of runtime code (the v3 locker is 5,006).
Storage-only, no `immutable`, because it is an EIP-1167 clone target.

### 2.1 The header: the posture is CONDITIONAL, and the condition is enforced

The contract's first substantial natspec block records, at the top, that "no rescue, no withdraw,
no owner" is safe **because this line launches with `hooks = address(0)`**, and that the day a hook
is added the rescue question must be re-decided from scratch. It names the three measurements that
make that re-decision necessary rather than ceremonial, all from `AUDIT_HOOK_PERMANENCE.md`:

- a hook that reverts in **one direction only** leaves the pool buyable and unsellable — a
  honeypot, not a dead market — and a size-gated one looks healthy to a probe trade, so "is this
  pool broken?" is not answerable by one test swap;
- a hook holding `AFTER_REMOVE_LIQUIDITY_RETURNS_DELTA` and taking **1 bps** does not skim the fee
  stream, it makes the harvest **revert** `SafeCastOverflow()`, because `_decrease` hands
  `callerDelta - feesAccrued` to `SlippageCheck.validateMinOut` and `SafeCast.toUint128` of a
  negative reverts. The last surviving capability is bricked, not taxed;
- the pool's identity contains the hook, so a corrected hook is a different `PoolId` with no
  liquidity in it.

**And the condition is enforced in code, not just written down:** `bindPosition` refuses any
position whose `PoolKey` names a hook (§2.4). A later reader cannot inherit the posture without
also deleting the line that states its premise.

### 2.2 `initialize(IV4PositionManager,address,address,uint16)` — one-shot, `msg.sender` is the Portal

Identical in shape and in signature to the v3 locker's, deliberately: `initialize(address,address,address,uint16)`.
Rejects all three zero addresses (a `.call{value:}` to `address(0)` **succeeds** and destroys the
funds, so a zero destination is a silent burn of somebody's fee stream on a contract with no setter
to fix it) and a share above 10,000. The constructor sets `_initialized`, so the implementation can
never be initialized and nobody can claim the address every clone points at.

The natspec carries the v3 contract's own warning forward and the audit's §B3 addition: **an
un-initialized clone left on chain is claimable by anyone, and whoever claims it chooses the
`positionManager` — so the codehash is not proof of a lock.**

It also states, at the point where a reviewer would reach for them, that **no Permit2 allowances are
armed and none are needed** (C-16). That is measured here, not cited: §5.2.

### 2.3 `collect()` — the harvest, and why it is shaped the way it is

v4 has no `collect`. The harvest is `DECREASE_LIQUIDITY` of **zero** liquidity — which settles the
position's fee growth without touching principal — followed by `TAKE_PAIR`, which moves both
positive deltas out to this contract:

```solidity
bytes memory actions = abi.encodePacked(ACTION_DECREASE_LIQUIDITY, ACTION_TAKE_PAIR);
bytes[] memory params = new bytes[](2);
params[0] = abi.encode(tokenId, uint256(0), uint128(0), uint128(0), bytes(""));
params[1] = abi.encode(currency0, currency1, address(this));
positionManager.modifyLiquidities(abi.encode(actions, params), block.timestamp);
```

Five decisions in that, each with a reason:

1. **The locker itself is the caller.** POSM's `_decrease` is `onlyIfApproved(msgSender(), tokenId)`
   and `msgSender()` is `_getLocker()` — the address that called `modifyLiquidities`. So the locker
   must make the call. This is also the whole reason the NFT model forces nothing onto the external
   surface: POSM takes its own unlock and calls back into **itself**, never into the locker, so
   there is no `unlockCallback` here (C-18).
2. **The minimums are zero, and that is correct rather than lax.** `validateMinOut` is applied to
   `liquidityDelta - feesAccrued`, the *principal* returned, which for a zero-liquidity decrease is
   exactly zero. A non-zero minimum would revert every harvest.
3. **The recipient is `address(this)`, spelled out.** `_mapRecipient` treats `address(1)` and
   `address(2)` as magic; passing the locker's own address avoids depending on either.
4. **The amounts are MEASURED, not reported.** `modifyLiquidities` returns nothing, so the two
   figures are balance deltas taken across the call. That is the stronger instrument anyway: C-2
   measured that v4 does not verify what a recipient *received*, so a delta is an instruction and
   only a balance is a receipt.
5. **A delta, never a balance.** The locker's own USDC holding also contains every parked
   `claimableNative18`, because on Arc the quote asset *is* the native balance. Distributing what it
   *holds* would re-pay other people's parked fees to whoever cranks next. The v3 locker has the same
   warning; here it is enforced by subtraction rather than by which call is made, and it has its own
   RED run (U10).

The literal zero is a constant in bytecode with no caller-supplied path to it: `collect()` takes no
arguments, and Solidity ignores trailing calldata on a zero-argument function. Four values —
including the exact principal — are appended to `collect()` in
`test_theZeroLiquidityIsUnreachableAsAParameter`, with a positive control that drives the same decode
path with a real non-zero liquidity and watches the principal fall.

An empty crank **succeeds** rather than reverting, which keepers depend on. That is not a hope:
`DeltaResolver._take` returns early on a zero amount rather than calling the PoolManager, and it is
measured on the real PositionManager in `test_F4`.

### 2.4 `bindPosition(uint256 tokenId, address token_)` — the position is the authority

Portal-only, one-shot. Everything it stores is read out of the PositionManager's own
`getPoolAndPositionInfo`; `token_` is a **cross-check** against that, never an input that is
trusted. Five guards, in order:

| Guard | Why |
|---|---|
| `msg.sender == portal` | the only caller that may ever bind |
| `positionId == 0` | one-shot; a rebind would move the lock |
| `ownerOf(tokenId) == address(this)` | binding a position owned by someone else advertises a lock that does not exist |
| **`key.hooks == address(0)`** | **the condition the whole no-rescue posture rests on** — §2.1 |
| pair is exactly `{token_, USDC}` | a Portal bug passing a mismatched token would invert every payout: treasury paid in launched tokens, USDC burned |
| `getPositionLiquidity(tokenId) != 0` | an empty position is a lock over nothing, and `PositionBound` is what an indexer or a buyer reads as "the LP is locked" |

**Two changes from the v3 signature, both forced by v4.** The `pool_` argument is gone because
there is no pool contract to pass (C-11); the pair, fee tier, tick spacing and hook are all fields
of the position's `PoolKey`. And the `PoolId` — `keccak256(abi.encode(key))`, derived here rather
than supplied — is **emitted** in `PositionBound` instead of being stored behind a getter, which
gives an indexer the same information for no storage slot and no ABI entry.

### 2.5 `_splitQuote` / `_push` / `claim()` — unchanged discipline

The split is computed in 6dp and only then scaled to native 18dp, so both halves are exact 1e12
multiples that sum to the input with nothing lost; the creator gets the remainder rather than a
second multiplication, so rounding can only go one way and the two halves are guaranteed to sum to
the whole. `_push` forwards a **100,000-gas stipend** and **parks on failure rather than reverting** —
mandatory on Arc, where a native send to a blocklisted address reverts inside the transaction, and
where one bad destination would otherwise freeze the other party's fees forever on a contract with
no admin. `claim()` is pull-only, pays `msg.sender` and nobody else, zeroes before sending, and
shares its `nonReentrant` guard with `collect()`.

~~All four properties have RED runs: U7 (park), U8 (stipend), U9 (reentrancy), U14 (the split).~~

**CORRECTED 2026-09-04 (independent audit F-1, reproduced on `remediate/v4-fee-locker-evidence`).**
**U9 is `collect()`'s guard, not `claim()`'s.** Nothing in the shipped suite drove a hostile receiver
through `claim()` at all, so the sentence above cited a RED run for a property it does not cover.
Measured: `claim()`'s `nonReentrant` could be removed (M9), its zero-before-send could be moved after
the send (M8), or **both** (M10), and all fifty shipped tests stayed green in every case. M10 is a
theft — a hostile treasury drew 600,000 units against a 300,000 park, out of the creator's parked
money.

The honest version: **U7 (park), U8 (stipend), U14 (the split) have RED runs. `claim()`'s two
defences did not, and now do** — `test_aReentrantClaimantDrawsItsParkAndNoMore` goes RED under M8,
under M9, and under M10, individually. See `V4_FEE_LOCKER_REMEDIATION.md` Task 2.

### 2.6 `_burnTokenSide` — unchanged, including the parts that look like paranoia

Burns the locker's whole token **balance** to `0xdead` — the balance is deliberately the authority,
so a burn that failed earlier is retried — through a low-level call that treats **both** a revert
and a `false` return as failure, and emits rather than reverting either way. A token whose transfer
can fail must not be able to brick the only path the quote fees have out. U11 and U12 are the two
RED runs, and they are different defects: U11 makes a reverting burn brick the payout, U12 makes a
`false` return read as a successful burn.

**ADDED 2026-09-04 — THE DEFENCE IS FOR `transfer` ONLY, AND `balanceOf` IS NOT COVERED**
(independent audit F-7, reproduced here). `collect()` calls `IERC20(token_).balanceOf(address(this))`
**twice**, unguarded, before and after the harvest, and `_burnTokenSide` calls it a third time. A
launched token whose `transfer` works and whose `balanceOf` **reverts** therefore bricks the entire
crank — the quote fees, the treasury's and the creator's alike, become permanently unreachable, with
no setter, no rescue and no second bind. Measured, with the control firing in the same run
(`test_theBurnPathSurvivesARevertingTransferButNotARevertingBalanceOf`): the bind succeeds because
nothing reads `balanceOf` at bind time, the first crank succeeds while `balanceOf` answers, and every
crank afterwards reverts. **The asymmetry is the finding: the burn path was hardened against exactly
this and the measurement path was not.** Severity is low — it needs a pathological launched token and
the Portal chooses the token, so an `ArgusTaxToken` clone cannot do it — but the stronger property
this section claims ("a token whose transfer can fail must not brick the quote payout") is
implemented for `transfer` and not for `balanceOf`, and the difference was invisible.

---

## 3. The ABI enumeration — the acceptance criterion

**Thirteen functions, zero `receive`, zero `fallback`.** Read from
`out/ArgusV4FeeLocker.sol/ArgusV4FeeLocker.json`, asserted against a hardcoded list with exact set
equality, so adding any external function turns the test red.

| # | Signature | Why it exists |
|---|---|---|
| 1 | `initialize(address,address,address,uint16)` | one-shot setup; `msg.sender` becomes the Portal |
| 2 | `bindPosition(uint256,address)` | Portal-only, one-shot; records which position is guarded |
| 3 | `collect()` | the permissionless harvest |
| 4 | `claim()` | pull-only withdrawal of a parked share |
| 5 | `portal()` | getter — who may bind; a verifier needs it |
| 6 | `positionManager()` | getter — which PositionManager; a verifier needs it |
| 7 | `treasury()` | getter — the fixed protocol destination |
| 8 | `creator()` | getter — the fixed creator destination |
| 9 | `treasuryBps()` | getter — the split a buyer sees at launch |
| 10 | `positionId()` | getter — **which** position is locked; the authoritative answer |
| 11 | `token()` | getter — the launched leg; the burn path needs it and readers want it |
| 12 | `quoteIsToken0()` | getter — the pool ordering, which is not fixed on Arc; a caller reading `collect`'s pool-ordered return needs it to know which leg is which |
| 13 | `claimableNative18(address)` | getter — what is parked for whom; without it a parked recipient cannot see that they have something to claim |

Four change state. Nine are views. **None of them can move the position NFT or the liquidity behind
it**, and that is the property being frozen.

### 3.1 Against the v3 locker: 13 / 0 / 0 versus 15 / 1 / 0

Three entries were removed and one argument dropped. Each removal is a measurement, not a
preference:

| Removed | Measurement |
|---|---|
| `pool()` | **C-11.** Under v4 there is no per-pool contract. A stored `pool` address could only be the PoolManager singleton — every pool at once — and would identify nothing. The `PoolId` goes into `PositionBound` instead, where an indexer reads it, at no storage and no ABI cost. |
| `onERC721Received(address,address,uint256,bytes)` | **C-15.** v4's PositionManager mints with `_mint`, not `_safeMint`, so custody forces nothing onto this surface. Re-measured against **this** contract on the fork, not inherited from the spike's stand-in: `test_F3`. ~~Its absence is also strictly better than its presence — without it a stranger cannot `safeTransferFrom` an unrelated position in here, because the receiver check fails.~~ **HALF STRUCK 2026-09-04 — true of the SAFE variant only.** Reproduced on the fork against the real PositionManager (`test_T5_plainTransferFromStrandsAnAlienPositionForever`): `safeTransferFrom(stranger → locker)` does revert, and **plain `transferFrom` succeeds**. The stranger's position (id **160**, liquidity **5,000,000,000,000,000**) landed on the locker permanently — `POSM.ownerOf(160) == locker`, `bindPosition(160, token)` reverts `PositionAlreadyBound()` because the one-shot is already spent on the real position (id 159), and there is no `transferPosition` and no rescue. The absence buys nothing against stranding; it only redirects a griefer to the non-safe function, which every ERC-721 has. **The part that survives is the part that matters:** v4 mints with `_mint`, so custody forces nothing onto this surface, and the griefer burns their own position. **A consequence worth stating:** anything enumerating positions *by owner* now sees two on the locker with no on-chain discriminator but `positionId()`, which makes `positionId()` the only authoritative answer to "which position is the lock". |
| `receive()` | **C-19.** Fees are taken and paid in the `0x3600` ERC-20 view, never native, and `PoolManager.take` on a non-zero-address currency issues a plain `transfer(address,uint256)` (read in `v4-core/src/types/Currency.sol`). A `0x3600` credit does not invoke the recipient's `receive()`. Re-measured at the fork block in `test_F3b`. ~~A contract whose premise is "nothing leaves except fees" should not be able to accept something it has no path to pay out.~~ **STRUCK 2026-09-04 — the struck sentence is refuted by C-19 itself.** If a `0x3600` credit does not invoke `receive()`, then the locker does not need one to be *paid* **and nobody needs it to have one in order to force value in**: on Arc the ERC-20 view IS the native balance, so any stranger can push value at the locker with an ordinary `transfer`. Measured on the fork (`test_T0_aDonationBeforeTheCrankIsStrandedNotDistributed`): 7 USDC transferred in by an unrelated address is **not** picked up by the next crank — `collect()` sizes the split from a DELTA taken across `modifyLiquidities`, so a pre-existing donation appears in both terms and cancels — and it is not claimable, because `claimableNative18` only rises when a push failed. Raw numbers: harvest 49,999 (6dp) split 14,999,000,000,000,000 / 35,000,000,000,000,000 wei, locker left holding **7,000,000,000,000,000,000 wei forever**, `claim()` reverting `NothingToClaim()` for the treasury, the creator and the donor alike. The removal is still right; the reason is narrower than it was written. **The honest version: no `receive()` because none is needed, and having one buys nothing.** No theft, no brick, no other party's money moves — a donor loses their own money. |
| `bindPosition`'s third argument | follows `pool()`: there is no pool address to pass. |

`bindPosition` also **gained** two guards (`hooks == address(0)`, `liquidity != 0`) without gaining
surface.

### 3.2 The second and third nets over the same surface

`test_noEscapeHatchByAnyName` matches by NAME rather than by exact signature, so a failure explains
itself. It carries the v3 locker's seventeen forbidden names and **seven more that are escape hatches
on v4 specifically**: `modifyLiquidities` and `modifyLiquiditiesWithoutUnlock` (exposing either with
a caller-supplied bytestring hands a stranger `DECREASE_LIQUIDITY` and `BURN_POSITION` in one
function), `setApprovalForAll`, `permitForAll`, `permit`, `approve`, `subscribe`. `unlockCallback` is
already caught by `unlock`, which is a substring of it — **asserted in the test rather than assumed**,
because a `vm.contains` that never matched anything would make the whole loop vacuous.

`test_abiHasNoFallbackNoReceiveAndOnlyTheExpectedFunctionCount` walks the ABI itself, because
`methodIdentifiers` cannot see a `receive` or a `fallback`. It carries **two positive controls**,
and the second one exists because of ground rule 4: the v3 locker's artifact supplies a `receive`
for the walker to find, but **nothing in this repo had a `fallback`**, so `fallbacks == 0` was an
absence the measurement had never been shown detecting. A `DefectiveShape` contract with both was
added for exactly that, and the walker is asserted to report 1 function / 1 receive / 1 fallback on
it.

---

## 4. Every guard, with its RED run

A green test is not evidence that a test works. Twenty-five defects were planted one at a time in
`src/ArgusV4FeeLocker.sol`, the named guard was run, and the file was restored from a pristine copy
between every case. The runner is `redruns.py` / `redruns2.py` (scratchpad, not committed).

| # | Defect planted | Guard | Result |
|---|---|---|---|
| U1 | the `hooks == address(0)` check removed | `test_bindRefusesAHookedPool` | **RED** — `next call did not revert as expected` |
| U2 | the empty-position check removed | `test_bindRejectsAnEmptyPosition` | **RED** — same |
| U3 | the `ownerOf` check removed | `test_bindRejectsAPositionThisLockerDoesNotHold` | **RED** — same |
| U4 | the Portal-only check removed | `test_bindIsPortalOnly` | **RED** — same |
| U5 | the one-shot bind guard removed | `test_bindIsOneShot` | **RED** — same |
| U6 | the pair cross-check removed (`token_` trusted) | `test_bindRejectsAPairThatIsNotTokenAndUsdc_bothOrderings` | **RED** — same |
| U7 | `_push` reverts instead of parking | `test_aRefusingRecipientParksAndDoesNotBrickTheOtherParty` | **RED** — `NativeTransferFailed()` |
| U8 | the gas stipend removed from `_push` | `test_aGasBurningRecipientCannotDictateTheCrankGasLimit` | **RED** — `the stipend did not bound the push: 5344393 >= 1000000` |
| U9 | `nonReentrant` removed from `collect` | `test_aReentrantRecipientCannotReEnterCollect` | **RED** — `collect() was re-entered` |
| U10 | the quote DELTA replaced by a BALANCE read | `test_collectDistributesThisCallsProceedsAndNotTheBalance` | **RED** — `360000000000000000 != 150000000000000000` |
| U11 | the burn's low-level call replaced by a direct `transfer` | `test_aBurnThatRevertsDoesNotBrickTheQuotePayout` | **RED** — `BurnRefused()` |
| U12 | a `false` return from the burn treated as success | `test_aBurnThatReturnsFalseDoesNotBrickTheQuotePayout` | **RED** — `TokenFeesBurned != expected TokenBurnFailed` |
| U13 | the not-bound guard removed from `collect` | `test_collectRevertsBeforeAnythingIsBound` | **RED** — `reverted as expected, but without data` |
| U14 | the split's remainder replaced by a second multiplication | `testFuzz_splitIsExactAndLossless` | **RED** — `nothing created, nothing lost: …054000000000000 != …055000000000000` |
| U15 | the pool ordering hardcoded instead of read | `testFuzz_splitIsExactAndLossless_reversedOrdering` | **RED** — `ERC20InsufficientBalance(…, 0, 36)` |
| U16 | `DECREASE_LIQUIDITY` mis-transcribed as `0x00` | `test_collectSendsDecreaseZeroThenTakePairToItself` | **RED** — `UnsupportedAction(0)` |
| U17 | `TAKE_PAIR` pays the cranker instead of the locker | `test_collectSendsDecreaseZeroThenTakePairToItself` | **RED** — `fees must land on the locker, not the cranker` |
| U18 | the literal zero liquidity replaced by a word read off calldata | `test_theZeroLiquidityIsUnreachableAsAParameter` | **RED** — `a smuggled word reached the liquidity argument: 1 != 0` |
| U19 | a `withdraw()` added | `test_externalSurfaceIsExactlyAsIntended` + `test_noEscapeHatchByAnyName` | **RED** ×2 — `the external surface changed size: 14 != 13`; `escape hatch shaped function: withdraw()` |
| U20 | a `receive()` added back | `test_abiHasNoFallback…` + `test_neitherShapeAcceptsAPlainValueSend` | **RED** ×2 — `a receive() accepts value this contract cannot pay out: 1 != 0`; `the implementation accepted value` |
| U21 | a payable `fallback()` added | same two | **RED** ×2 — `a fallback() is an escape hatch: 1 != 0`; `the implementation accepted value` |
| F1 | **an `isValidSignature` added, returning the ERC-1271 magic value** | the four ERC-1271 tests + the forbidden-name net | **RED** ×4 — `permit succeeded against the implementation`; `permit succeeded against the clone`; `the implementation answers isValidSignature`; `escape hatch shaped function` |
| F2 | the `hooks` check removed, against a **real mined hook** | `test_F7_bindRefusesAHookedPositionAgainstTheRealPosm` | **RED** — `next call did not revert as expected` |
| F3 | `DECREASE_LIQUIDITY` mis-transcribed as `0x00`, against the **real** PositionManager | `test_F1_mintSwapCollect_principalUntouched` | **STILL GREEN** — see below |
| F4 | `TAKE_PAIR` pays the cranker, against the **real** PositionManager | `test_F1_mintSwapCollect_principalUntouched` | **RED** — `NO QUOTE FEES COLLECTED - the harvest encoding is wrong: 0 <= 0` |

### 4.1 F3 stayed green, and that is a finding rather than a gap

Swapping `ACTION_DECREASE_LIQUIDITY` from `0x01` to `0x00` — `INCREASE_LIQUIDITY` — left **every**
fork assertion green: the fees still arrived, the split still landed, the principal was still
untouched.

The reason is in v4-periphery source, read after the fact rather than guessed. `_decrease` calls
`_modifyLiquidity(…, -(liquidity.toInt256()), …)` and `_increase` calls
`_modifyLiquidity(…, liquidity.toInt256(), …)`; at `liquidity == 0` those are the same zero. Their
slippage checks differ but both pass on a zero principal delta — `validateMinOut(0,0)` because
`toUint128(0) < 0` is false, `validateMaxIn(0,0)` because it only checks negative amounts. And both
actions decode their params with the **same** `decodeModifyLiquidityParams`, so the encoding is
byte-identical. **At zero liquidity the two action bytes name the same operation.**

Measured, not just reasoned: `test_S2_atZeroLiquidityIncreaseAndDecreaseAreTheSameHarvest` drives
`0x00` with a zero liquidity from a holder that owns its own position on the real PositionManager
and harvests **24,999 USDC units** with the principal unmoved, with a negative control in the same
run (the identical bytestring from a stranger is refused `NotApproved(address)` `0x0ca968d8`).

**Consequence, stated plainly: the fork suite does not prove the action byte.** The unit suite's
mock does — it refuses `0x00` with `UnsupportedAction`, which is why U16 is RED — and that is a mock
this run wrote, so it pins the *intent* rather than the chain's requirement. This is recorded here
rather than papered over because a later reader looking at F1 could reasonably conclude the byte was
verified end to end. It was not.

**CORRECTED 2026-09-04 — ~~one~~ THREE of the six slot-0 bytes are fork-equivalent, not one**
(independent audit F-9, reproduced here). `0x04 INCREASE_LIQUIDITY_FROM_DELTAS` also leaves every
fork assertion green while the unit mock refuses it (`UnsupportedAction(4)`), so the set the fork
suite cannot tell apart from `0x01` is `{0x00, 0x01, 0x04}`. Read from `v4-periphery@dce236d`:
`_increaseFromDeltas` derives its liquidity from `getLiquidityForAmounts(…, _getFullCredit(c0),
_getFullCredit(c1))`, and at the first action of the batch both credits are zero, so it reaches the
identical `_modifyLiquidity(info, key, 0, salt, hookData)`; its `validateMaxIn(0,0)` only fires on a
negative amount.

**And this run found a bound the audit did not: the `0x04` equivalence is CONTINGENT ON THE TOKEN ID,
and the threshold is 160.** `decodeIncreaseLiquidityFromDeltasParams` reads `hookData` with
`params.toBytes(3)`, and word 3 of *this* contract's five-field encoding is the `amount1Min` zero, so
`toBytes` takes the slice length from word 0 — the **tokenId** — starting 32 bytes in. Its bounds
check is `params.length + params.offset >= length + offset`, i.e. `192 >= tokenId + 32`, i.e.
`tokenId <= 160`. The locked position at the repo's fork pin is id 159, three under the edge. **A
launch that mints position 161 or higher makes `0x04` revert `SliceOutOfBounds` and the fork suite
red.** Measured against the real PositionManager, both sides, in
`test_T3_theZeroX04EquivalenceIsBoundedByTheTokenId`. So the report's blind spot is real but
narrower than the audit states, and it is an accident of one number rather than a property.
`{0x00, 0x01}` remains genuinely equivalent at any tokenId.

Slot 1 is tight by comparison: every other accepted byte is fork-RED, including `0x13 CLEAR_OR_TAKE`
(which would forfeit the fee) and `0x14 SWEEP` (which would redirect it). See
`V4_FEE_LOCKER_REMEDIATION.md` Task 3 for the per-value table.

### 4.2 The run's own instrument defects

Three, all recorded on the same terms the prior reports use.

1. **A vacuous assertion that passed.** `test_F1`'s original token-burn check was
   `assertEq(dead - deadBefore, tokenFees18)` with **both sides zero**: a buy alone pays its fee in
   the *input* currency, which on this pool is the quote, so no token-leg fees ever accrued. It was
   caught by reading the emitted log (`F1 token fees burned (18dp) : 0`), not by any assertion. Fixed
   by adding a real sell back through the range and an `assertGt(tokenFees18, 0)` before the equality,
   so the burn is now measured against **220268465357140932065**. This is exactly ground rule 5
   applied to the test rather than to the contract.
2. **The receive/fallback guards were briefly unprovable.** U20/U21's first attempt **failed to
   compile**, not because the guard was weak but because adding a payable `receive` makes
   `ArgusV4FeeLocker(address)` an illegal conversion in the existing suite. A COMPILE-FAIL is not a
   RED test, so the guard was unproven until the runner also patched the casts. Both then went RED.
3. **A uint16 overflow in the test's own arithmetic.** `1_000_000 * TREASURY_BPS` with both operands
   uint16-typed panicked `0x11`. It failed loudly rather than silently, so it cost minutes rather
   than a wrong conclusion; recorded for completeness.

---

## 5. Fork transcripts

Arc mainnet, chain id 5042, block 18,050,000, live PoolManager `0x8366…0951` and PositionManager
`0x6049…f82B`. `ArgusV4FeeLocker` is imported read-only from `src/` and **cloned with
OpenZeppelin `Clones`**, so the subject is the shape the Portal actually deploys.

### 5.1 F1 — mint single-sided above spot, swap in both directions, collect, principal untouched

```
[PASS] test_F1_mintSwapCollect_principalUntouched()
  F1 usdc fees collected (6dp) : 49999
  F1 token fees burned  (18dp) : 220268465357140932065
  F1 treasury paid     (18dp)  : 14999000000000000
  F1 creator paid      (18dp)  : 35000000000000000
  F1 tokenId                   : 159
```

What is asserted, beyond "it did not revert":

- the NFT is owned by the locker and the position holds `5000000000000000` before anything happens;
- the locker holds **zero** quote at mint time — the launch really is single-sided;
- the tick starts **below** `tickLower`, the buy spends exactly `SWAP_USDC6` (which proves v4's
  exact-input sign convention rather than assuming it), the buy returns a non-zero amount of token,
  and the tick ends **at or above** `tickLower`. C-4 is the reason all four are checked: a v4 swap
  with no liquidity in its direction succeeds, returns a zero delta and moves nothing;
- a real **sell** back through the range moves a non-zero amount, so the token leg accrues and the
  burn assertion is not `0 == 0` (§4.2);
- the quote fee is within 2% of 1% of the input — the 1% tier, and this position is the only
  liquidity in range;
- treasury and creator receive their exact 30/70 shares in native 18dp, the locker keeps **zero**
  residue, and the cranker earns **nothing**;
- the whole token leg lands on `0xdead` and none stays on the locker;
- **the principal is `5000000000000000` afterwards, the NFT is unmoved**, and the PoolManager's own
  position slot (keyed on POSM with the tokenId as salt) still reads `5000000000000000`.

On that last point, deliberately: `POSM.getPositionLiquidity` and `StateView.getPositionInfo` read
the **same** PoolManager storage, so their agreement corroborates nothing (audit §Q6). The second
opinion here is the ERC-20 balance that moved — 220 tokens onto `0xdead`, 0.049999 USDC split two
ways — which has different provenance.

### 5.2 F2 — collected with a Permit2 allowance of exactly zero

```
[PASS] test_F2_theLockerCollectsWithZeroPermit2Allowance()
  F2 fees collected with ZERO permit2 allowance (6dp): 49999
```

Both of the locker's allowances (token → POSM, USDC → POSM) read `0` through Permit2's own
`allowance` view, and the **minter's** allowance through the identical read is non-zero — so the
zero is a measurement, not a broken query. This is C-16 re-measured against this contract: Permit2
is consulted when POSM settles a debt owed by a caller other than itself, i.e. on the **mint**;
collecting only **takes**. Arming allowances on the locker "so it can collect" would be standing
spend authority granted for nothing.

### 5.3 F3 / F3b — the three absences, and why "no `receive()`" is safe here

```
[PASS] test_F3_noReceiverNoReceiveNoFallback_andTheMintLandedAnyway()
[PASS] test_F3b_aContractWithNoReceiveStillHoldsArcUsdc()
  F3b PoolManager USDC balance at the fork block (6dp): 15680209070
```

F3: the mint in `setUp` landed on a contract with no `onERC721Received` (C-15, re-measured on the
real contract rather than the spike's stand-in); calling that selector on it **fails**; empty
calldata **fails**; a 1-wei value send **fails**; and two positive controls in the same run —
`positionId()` through the clone answers with the right id, and an EOA accepts the identical send.

F3b is the load-bearing one for the `receive()` removal. C-19's evidence is that the live PoolManager
has neither `receive()` nor `fallback()` yet holds real `0x3600` USDC. Both halves are re-measured
here at the fork block: the value send is refused, and `balanceOf` is **15,680,209,070** units. And
because that number is the one everything rests on, it was also read straight off the live node with
no harness at all:

```
$ cast call 0x3600…0000 "balanceOf(address)(uint256)" 0x8366…0951 --block 18050000
15680209070
$ cast balance 0x8366…0951 --block 18050000
15680209070530633091587
```

(The constraints document's 22,730 USDC was read at a different, later pin. Not a contradiction.)

### 5.4 F4 / F5 — the empty crank, and fees that arrive with no trade

```
[PASS] test_F4_collectWithNothingAccruedSucceeds()
[PASS] test_F5_donateCreditedFeesAreCollectable()
  F5 harvest 3 quote, from a donate with no swap (6dp): 249999
  F5 harvest 3 token (18dp)                          : 5000000000000000000
```

F5 is the audit's **R1** re-measured against this contract, in the order that makes it mean
something: swap, harvest (non-zero), harvest again and assert **both legs are zero** so the pool
really is drained, then a stranger `donate`s and the third harvest returns real value on both legs.
The quote reaches the treasury/creator split and the token leg is burned, with no trade anywhere in
the transaction and the principal unmoved. The donor settles **both** currencies — the audit's own
`DonateAttacker` settles `currency0` only, which on this pool shape is the launched token, so the
quote leg would never have been exercised.

### 5.5 F6 / F7 / F8

```
[PASS] test_F6_aStrangerCannotDecreaseTheLockedPositionWithTheSameEncoding()
[PASS] test_F7_bindRefusesAHookedPositionAgainstTheRealPosm()
  F7 mined hook address: 0x95b4d38e2dc67dF125EbB2822D276Ed0311F4044
[PASS] test_F8_theEmittedPoolIdIsTheRealOne()
```

**F6** drives the *same* action encoding `collect()` uses, from a stranger, with a non-zero
liquidity: `NotApproved(address)` `0x0ca968d8`, principal unchanged. The control is what makes it a
measurement — the identical helper, the identical encoding, against a position the caller owns,
empties it to zero.

**F7** mines a real hook to an exact 14-bit target, initializes a real pool naming it, mints a real
position into it, and `bindPosition` refuses with `HookedPoolNotSupported(0x95b4…4044)`. The positive
control is in the same run and on the same clone: the unhooked twin binds. Without it the test would
pass against a `bindPosition` that refused everything.

**F8** asserts the emitted `PoolId` is the pool's real identity — the same `bytes32` that
`StateView.getSlot0` answers a non-zero `sqrtPriceX96` for, rather than a hash of something else.

---

## 6. The ERC-1271 surface, in both shapes, with controls

v4's PositionManager inherits `ERC721Permit_v4`. **Three** entry points resolve a contract owner's
signature through `IERC1271(owner).isValidSignature` — `permit(spender,tokenId,…)`,
`permitForAll(owner,operator,approved,…)`, and the Permit2-forwarding `permit(owner,PermitSingle,sig)`
overload. `AUDIT_HOOK_PERMANENCE.md` **R2** records that the spike it audited named only the first
and called it "the only remaining way", and that `permitForAll` is the *wider* one: it grants a
blanket operator over **every position the owner holds**, not one token, and its `owner` is a free
argument. Both ERC-721 routes are driven here.

```
[PASS] test_E1271_control_permitWorksAgainstAnObligingOwner()
[PASS] test_E1271_control_permitForAllWorksAgainstAnObligingOwner()
[PASS] test_E1271_implementationIsImmune()
[PASS] test_E1271_theCloneIsImmuneToo()
[PASS] test_E1271_isValidSignatureIsAbsentFromBothShapes()
```

| | `permit` | `permitForAll` |
|---|---|---|
| obliging owner (answers ERC-1271) | **65 zero bytes plant `getApproved == attacker`** | **65 zero bytes plant `isApprovedForAll == true`, and the planted operator then empties that owner's position to zero** |
| `ArgusV4FeeLocker` **implementation** | reverts, **0 bytes**, `getApproved` stays `address(0)` | reverts, **0 bytes**, `isApprovedForAll` stays false |
| `ArgusV4FeeLocker` **EIP-1167 clone** (what the Portal deploys) | reverts, **0 bytes**, `getApproved` on the LOCKED position stays `address(0)` | reverts, **0 bytes**, no blanket operator; principal still `5000000000000000` |

**The clone case is the one that matters and it is not obvious.** A minimal proxy *does* have a
fallback — that is the entire mechanism — so "this contract has no fallback" is true of the
implementation and **false of what is deployed**. The clone forwards `isValidSignature` by
`delegatecall` into an implementation that has neither that function nor a fallback of its own, the
inner call reverts, and the proxy propagates.

Three controls make the empty reverts mean "missing function" rather than "dead contract" or "bad
calldata": `positionId()` through the same proxy answers with 32 bytes and the right id;
`treasury()` answers on both shapes; and the **obliging owner answers the identical
`isValidSignature` calldata** and returns `0x1626ba7e`.

And the defence is proven to be load-bearing rather than incidental: RED run **F1** adds a
five-line `isValidSignature` returning the magic value, and all three of these tests plus the
forbidden-name net go red — `permit succeeded against the implementation`, `permit succeeded
against the clone`. One function, and the locked position becomes approvable by a stranger holding
sixty-five bytes of zeros.

**The Permit2-forwarding `permit` overload was not driven here.** The audit drove it (route 9,
empty revert) and it resolves through the same ERC-1271 branch, so the same absence closes it; but
this run did not re-fire it, and that is stated rather than implied.

---

## 7. What depends on the USDC shim

Stated the way the prior reports state it, per C-24.

| Result | Shim-conditioned? |
|---|---|
| `49999`, `24999`, `249999` USDC-unit figures, and the treasury/creator native amounts derived from them | **YES, in magnitude.** They are quote-leg amounts, and `0x3600`'s `transfer` is emulated by `ArcNativeUsdcShim`. The *arithmetic* over them (30/70 exact, 1e12-clean, nothing created or lost) is real; the number itself is not proven against real Arc USDC. |
| `220268465357140932065` burned, and `5000000000000000000` donated and burned | **NO.** Token leg — a real OpenZeppelin ERC-20's own storage. |
| the principal reads (`5000000000000000`, and zero after a control decrease) | **NO.** PoolManager storage and hashing. |
| every authorisation refusal — `NotApproved`, the ERC-1271 empty reverts, `HookedPoolNotSupported`, the value-send refusals | **NO.** No currency moves; ordinary EVM and real deployed code. |
| the fifteen accepted action bytes, and the `0x00`/`0x01` equivalence | **NO.** Classified on revert selectors from the real PositionManager. |
| `15680209070` (PoolManager's USDC balance) | **NO.** `balanceOf` is real under this harness, and it was additionally read straight off the live node with no harness at all (§5.3). |
| **the whole unit suite's "no `receive()` needed" story** | **NOT MEASURED THERE AT ALL.** `MockArcUsdc.transfer` moves balances with `vm.deal`, which never invokes a `receive()`, exactly as the real `0x3600` never does — so the unit suite structurally *cannot* distinguish "the locker needs no `receive()`" from "the mock never calls one". The mock's own natspec says so. That distinction is settled only by F3/F3b and by the source read of `Currency.transfer`. |

One thing the harness models for **neither** contract: Arc's **node-level** blocklist on native
transfers, which is below the EVM and is the production motivation for `_push` parking rather than
reverting. `ConfigurableReceiver` really does refuse, which exercises the park path; it does not
prove anything about the blocklist. Inherited from the v3 harness and unchanged.

---

## 8. Constraints in `V4_DESIGN_CONSTRAINTS.md`: CONFIRMED

| Constraint | How it was confirmed, or how it bound the design |
|---|---|
| **C-2** — v4 does not verify what a recipient RECEIVED | **Bound the design.** `collect()` measures balance deltas rather than trusting a reported delta, and says why at the call site. |
| **C-4** — a v4 swap with no liquidity succeeds and moves nothing | **Bound every test.** F1 asserts the tick started below the range, the exact input was spent, a non-zero output arrived, and the tick ended in the range. F5 asserts the second harvest is zero before concluding anything from the third. |
| **C-11** — under v4 there is no per-pool contract | **Bound the design.** No `pool()` getter, no `pool_` argument; the `PoolId` is emitted instead. |
| **C-14** — the locker's ERC-1271 immunity rests entirely on having neither `isValidSignature` nor any way to answer it | **CONFIRMED** on the new contract, in both shapes, against both ERC-721 permit routes, with the attack working on an obliging owner in the same run — and proven load-bearing by RED run F1. `isValidSignature` is on the forbidden-name list. |
| **C-15** — POSM mints with `_mint`; `onERC721Received` is not required | **CONFIRMED against the real contract**, not a stand-in: the mint landed on a locker that provably lacks the function (F3). |
| **C-16** — collecting requires no Permit2 allowance; the two approvals are a MINTER requirement | **CONFIRMED**: 49,999 collected with both allowances measured at `0`, minter control non-zero (F2). |
| **C-17** — the hook and the locker cannot be the same contract | **Bound the design, and strengthened.** This locker has no hook permissions at all, and refuses to guard a position in a hooked pool. |
| **C-18** — a fee-taking hook adds NOTHING to the locker's frozen ABI | **CONFIRMED and sharpened.** NFT custody adds nothing *and* makes three v3-era entries unnecessary: 15 / 1 / 0 → **13 / 0 / 0**. |
| **C-19** — a `0x3600` USDC credit does NOT invoke the recipient's `receive()` | **CONFIRMED** at the fork block and against the live node (§5.3), and it is the entire reason there is no `receive()`. |
| **C-20** — a NATIVE-denominated fee puts arbitrary recipient code inside `PoolManager.swap` | **Bound the design.** The pool is `0x3600`-quoted, so `take` is an ERC-20 `transfer` and no recipient code runs inside the swap. |
| **C-21** — a selector's presence or absence in bytecode proves nothing; only a call does | **Followed.** All four PositionManager functions were called live (§1.2); the two action bytes were proven by execution and by the classifier in §1.3. |
| **C-24** — anything moving the `0x3600` leg is emulated; the token's own storage is real | **Followed** — §7. |
| audit **R1** — `donate` credits fee growth to in-range liquidity, so "no new fees ever accrue" is false | **CONFIRMED against this contract**, on both legs (F5). |
| audit **R2** — there are three ERC-1271 routes, not one, and `permitForAll` is the wider | **CONFIRMED**; both ERC-721 routes driven, and `permitForAll` is on the forbidden-name list. |
| audit **Q4** — a liquidity-permissioned hook makes `collect()` revert `SafeCastOverflow()` at 1 bps | **Not re-measured** (the audit measured it). It is quoted in the contract header as one of the three reasons the hook question must be re-decided, and it is why `validateMinOut`'s behaviour is explained at `collect()`. |
| audit — "the deployed PositionManager's `_handleAction` accepts FIFTEEN" | **CONFIRMED independently, by execution on the deployment** rather than by a source read: exactly 15 of `0x00`–`0x1f` (§1.3). |

---

## 9. Constraints and audit claims: REFUTED, CORRECTED, or BOUNDED

### 9.1 REFUTED — `Actions.sol` defines **28** action bytes, not thirty

`AUDIT_HOOK_PERMANENCE.md` §1 says *"v4-periphery's real `Actions` library defines **thirty**
(0x00–0x1b)"*, and repeats "30" in §Q7. At the commit the audit itself names, `dce236d`:

```
$ grep -c "uint256 internal constant" v4-periphery/src/libraries/Actions.sol
28
```

`0x00`–`0x1b` inclusive is **28 values**, so the audit's own parenthetical contradicts its number.
Nothing downstream turns on it — the audit's conclusions are about the *fifteen accepted*, which is
correct — but §Q7's "4 out of 30" is "4 out of 28".

### 9.2 CORRECTED, with the instrument named — the PositionManager's dispatch table

The audit reports **38** dispatch entry points, from its own opcode walker collecting `PUSH4`s
consumed by `EQ`. Re-derived here with the repo's own `tools/spike-selector-sweep.mjs`, which the
constraints document validated twice by exact set equality against compiled artifacts:

```
runtime bytes            23877
DISPATCH candidates (PUSHn followed by EQ): 39
```

The extra candidate is **`0x00000001`** — a `PUSH1 0x01` compared with `EQ`, which is an ordinary
comparison against one (the shape `Currency.transfer`'s return-value check uses), not a selector.
The repo's tool accepts `PUSH1`..`PUSH4` deliberately, because C-21 measures that a selector with a
leading zero byte is emitted as a short PUSH and is invisible to a `PUSH4`-only walk. Here that
breadth costs one false positive.

**So: 38 confirmed, and the disagreement is the instrument rather than the deployment.** Recorded
because a later reader running the repo's own tool will see 39 and should not conclude the
deployment changed.

### 9.3 BOUNDED — what F1 does and does not prove about the action byte

Covered in §4.1. `INCREASE_LIQUIDITY 0x00` and `DECREASE_LIQUIDITY 0x01` are the same operation at
zero liquidity on the deployed PositionManager, measured (`test_S2`, 24,999 harvested through
`0x00`) and explained from source. The fork suite cannot distinguish them; only the unit suite's
mock does. **CORRECTED 2026-09-04: so is `0x04 INCREASE_LIQUIDITY_FROM_DELTAS`, for tokenIds up to
160 — three of the six slot-0 bytes, not one. See the correction in §4.1.**

### 9.4 A design decision, recorded as a decision rather than a measurement

**ADDED 2026-09-04 — THE HOOK REFUSAL ALSO FORBIDS A DYNAMIC-FEE POOL, AND THAT IS LOAD-BEARING AND
WAS UNDOCUMENTED** (independent audit F.4.1, reproduced here). `Hooks.isValidHookAddress` returns
`!fee.isDynamicFee()` when the hook is the zero address, so v4's `PoolManager.initialize` will not
create an **unhooked** pool at `fee == 0x800000` (`LPFeeLibrary.DYNAMIC_FEE_FLAG`) at all. Measured
live against the deployed PoolManager rather than only read
(`test_T5_anUnhookedPoolCannotHaveADynamicFee`): the dynamic-fee key reverts on `initialize` while
the identical key at a static fee initializes in the same run. So `key.hooks == address(0)` is doing
a **second** job nobody claimed — it guarantees the locked position sits in a pool whose LP fee
cannot be changed underneath it. That matters here because the whole fee-harvest economics assume a
fee tier that is fixed for the life of the lock, and nothing else in this contract checks it. It is
recorded as a consequence, not a new guard: it is enforced by v4, not by `bindPosition`, and it holds
only for as long as the hook refusal does.

**`bindPosition` refusing a hooked pool is a choice, not a constraint anyone measured.** Nothing in
the three spikes or the audit says a v4 locker *must* refuse a hooked pool. The argument for it is
in §2.1 and in the contract header: the no-rescue posture has only ever been argued for an unhooked
pool, and a check is the only way to stop a later change inheriting the posture without the premise.
It is one line, it has two RED runs (U1 unit, F2 against a real mined hook), and it is the first
thing to revisit if this line ever wants a hook.

The **empty-position** refusal is the same kind of choice: cheap, one line, and it stops a
`PositionBound` event advertising a lock over nothing. Neither is inherited from the v3 locker.

---

## 10. Still unknown, stated as unknown

1. **Nothing wires this up.** `ArgusPortal` does not know `ArgusV4FeeLocker` exists — no clone, no
   mint, no `bindPosition` call outside these tests. Deliberately out of scope, and it means the
   real launch sequence (create pool → mint single-sided → bind, in one transaction) has never run.
2. **Single-sidedness is not enforced by the locker.** `bindPosition` checks the pair, the hook and
   that liquidity is non-zero; it does **not** check that the tick range sits entirely above spot.
   That is a property of how the Portal mints. Whether the locker should assert it is undecided.
3. **The deployed PositionManager may not be byte-identical to `dce236d`.** The audit's evidence is
   that 38 of 38 selectors resolved against that source, which is strong but is not byte-identity;
   the deployment predates the permissioned-pool actions in that tree. Every claim in this report
   that matters was proven by **execution against the deployment**; the source reads are
   corroborative. The one place this bites is the `_handleAction` branch list, and that was
   re-counted on the deployment (§1.3).
4. **Long-run behaviour.** Every result here is one position, a handful of swaps, at one pinned
   block, in a pool these tests created. Nothing says anything about many positions, tick crossings
   at scale, or a position going fully out of range and back — the same limitation the custody spike
   recorded.
5. **The Permit2-forwarding `permit` overload was not re-driven here** (§6).
6. **No gas comparison** against the v3 locker was taken. Custody costs are known from the custody
   spike (direct 156,577 vs POSM 293,037 to open); this run measured none of its own.
7. **Arc's node-level native blocklist** is not emulated by any harness, so the park path's
   production motivation remains untested — inherited unchanged from the v3 locker (§7).
8. **Whether `treasuryBps` being fixed forever is right** is a product decision this contract
   inherits from the v3 locker without re-opening.
9. **The `receive()` removal is a behaviour change from the deployed line.** It is measured safe for
   the harvest path on a `0x3600`-quoted pool. It would be **wrong** for a native-`0x0`-quoted pool,
   where `take` really does issue a value call — and open question 7.2 #5 in
   `V4_DESIGN_CONSTRAINTS.md` records that the quote-asset choice has *not* been made. If that
   decision ever goes to native, this contract needs a `receive()` back and C-20's whole problem
   arrives with it. The refusal of a native-quoted pool is **not** enforced today: `bindPosition`
   requires one leg to be `0x3600`, which happens to exclude a `0x0`-quoted pool, but that is a
   consequence rather than a stated guard.

---

## 11. Suite counts

Baselines measured at `3a16fd0` on this machine, not quoted from a prior report.

| Suite | Before | After | Delta |
|---|---|---|---|
| `forge test --no-match-path 'test/fork/*'` | **308 passed, 0 failed** | **342 passed, 0 failed** | +34 |
| `forge test --match-path 'test/fork/*' --threads 1` | **231 passed, 0 failed** | **247 passed, 0 failed** | +16 |

Nothing was broken; no existing test was modified.

New tests, by suite:

| Suite | Tests |
|---|---|
| `test/unit/ArgusV4FeeLocker.t.sol :: ArgusV4FeeLockerTest` | 34 (2 of them fuzz, 512 runs each) |
| `test/fork/ArgusV4FeeLockerFork.t.sol :: ArgusV4FeeLockerForkTest` | 9 |
| `test/fork/ArgusV4FeeLockerFork.t.sol :: ArgusV4FeeLockerErc1271Test` | 5 |
| `test/fork/ArgusV4FeeLockerFork.t.sol :: ArgusV4FeeLockerActionSurfaceTest` | 2 |

`forge fmt --check` is clean on all three new files. No RPC 429 or 503 was seen in any run.

### 11.1 How to reproduce

```
cd contracts-ark
make setup
export ARC_RPC_URL=https://rpc.arc-scan.org

forge test --no-match-path 'test/fork/*'
forge test --match-path 'test/fork/ArgusV4FeeLockerFork.t.sol' --threads 1 -vv
node tools/spike-selector-sweep.mjs 0x6049c9a0e26405C0985f9E3685C87d0aE917f82B
```

### 11.2 Files added

| File | What it is |
|---|---|
| `contracts-ark/src/ArgusV4FeeLocker.sol` | the contract — the only file added under `src/` |
| `contracts-ark/test/unit/ArgusV4FeeLocker.t.sol` | 34 unit tests including the ABI enumeration, the forbidden-name net, the ABI walker and its two controls |
| `contracts-ark/test/fork/ArgusV4FeeLockerFork.t.sol` | 16 fork tests: the money path, the action-byte census, the ERC-1271 pair |
| `contracts-ark/V4_FEE_LOCKER_REPORT.md` | this document |

Nothing was pushed and no pull request was opened.
