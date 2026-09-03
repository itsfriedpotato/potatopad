# SPIKE: v4 Position Custody for the Argus Fee Locker

**Status:** COMPLETE
**Branch:** `spike/v4-position-custody` (base `origin/argus-rebrand` @ `2f9d29d`)
**Chain:** Arc mainnet, chain id 5042
**Date started:** 2026-09-03

This is a MEASUREMENT SPIKE. It ships no production code. Nothing under `contracts-ark/src/`
is modified. Its only job is to answer, by measurement against real Arc mainnet state, which
custody model an Argus v4 fee locker should use.

---

## 0. Environment & build

`contracts-ark` had **no `lib/` at all** on a fresh clone — dependencies are gitignored by
design (`.gitignore` says so, and `make setup` is the documented restore). I ran `make setup`,
which installed exactly two things and nothing else:

| Installed | Version | How |
|---|---|---|
| `foundry-rs/forge-std` | tip of default branch | `forge install --no-git` |
| `OpenZeppelin/openzeppelin-contracts` | `v5.6.1` (pinned in the Makefile) | `forge install --no-git` |

`forge remappings > remappings.txt` then generated 5 remappings. `remappings.txt` is gitignored
and generated, so writing it is not a repo modification.

**I installed NO v4 dependency.** No `v4-core`, no `v4-periphery`. That is a deliberate choice
with two reasons, and it is the single most consequential methodological decision in this spike:

1. **Ground rule 2 forces it to be the better option.** Importing `v4-core` would let me write
   `poolManager.modifyLiquidity(...)` against a signature I never verified against the deployment
   at `0x8366a3…`. Hand-declaring a minimal interface in `test/` and then proving each selector is
   present in the deployed runtime code — and then proving it by *executing* it — is the thing the
   brief actually asks for. The interface is not a shortcut around the dependency; it is the
   measurement.
2. **It keeps `make setup` sufficient.** A fresh clone plus `make setup` reproduces every result
   here. Adding a v4 lib would have silently made `make setup` incomplete for anyone re-running
   this.

Toolchain: `forge 1.7.1`, solc `0.8.24`, optimizer 200, `evm_version = "cancun"`, fuzz 512 — all
as committed. **I did not modify `foundry.toml`, and I did not modify anything under `src/`.**

`node v26.0.0` for the measurement scripts under `tools/`.

## 1. Address verification

RPC used: `https://rpc.arc-scan.org`. `eth_chainId` → **5042**. Head at time of measurement:
**18,991,546** (later 18,991,790 — it moves).

**All bytecode reads below are taken AT BLOCK 18,050,000**, not at head. That is deliberate:
18,050,000 is `ArcPoolFixture.FORK_BLOCK`, the block every fork test in this repo pins, so
"has code" at head would not have been the question that matters. It is also the check that
established the fork block is usable at all for v4 work (§1.3).

### 1.1 Bytecode, at block 18,050,000

| Contract | Address | Measured | Brief said | Verdict |
|---|---|---|---|---|
| v4 PoolManager | `0x8366a39cc670b4001a1121b8f6a443a643e40951` | 24,009 bytes | 24,009 | CONFIRMED |
| v4 PositionManager | `0x6049c9a0e26405c0985f9e3685c87d0ae917f82b` | 23,877 bytes | (no size given) | — |
| v4 StateView | `0xF3334192D15450CdD385c8B70e03f9A6bD9E673b` | 3,531 bytes | 3,531 | CONFIRMED |
| V4Quoter | `0x8Dc178eFB8111BB0973Dd9d722ebeFF267c98F94` | 6,118 bytes | 6,118 | CONFIRMED |
| Permit2 | `0x000000000022D473030F116dDEE9F6B43aC78BA3` | 9,152 bytes | 9,152 | CONFIRMED |
| USDC (6dp view) | `0x3600000000000000000000000000000000000000` | 1,798 bytes | (no size given) | — |

**Negative controls, same run, same block — both must be empty and both are:**

| Probe | Result |
|---|---|
| `0xdeaddeaddeaddeaddeaddeaddeaddeaddeaddead` (nonsense) | `0x` — empty |
| `0xbD216513d74C8cf14cf4747E6AaA6420FF64ee9e` (a 4663 address) | `0x` — empty |

The second one is the control that actually matters: it shows the measurement can distinguish
"deployed here" from "deployed on the other chain", which is the exact confusion the brief warns
about. **Brief claim "4663's addresses read as empty bytecode here" — CONFIRMED** for the
address tested.

### 1.2 Live calls — the cross-links, which are stronger than any byte count

| Call | Result |
|---|---|
| `PositionManager.name()` | `"Uniswap v4 Positions NFT"` — **brief CONFIRMED verbatim** |
| `PositionManager.symbol()` | `"UNI-V4-POSM"` |
| `PositionManager.poolManager()` | `0x8366a39CC670B4001A1121B8F6A443A643e40951` |
| `PositionManager.permit2()` | `0x000000000022D473030F116dDEE9F6B43aC78BA3` |
| `PositionManager.nextTokenId()` | `167` |

The middle two are the real verification. A byte count says a contract is *some* size; POSM
naming *this* PoolManager and *this* Permit2 is the deployment telling me the three addresses in
the brief are one wired-together system rather than three separately-plausible addresses.

**`nextTokenId() == 167` is a fact the brief did not have and it changes the ecosystem picture:**
v4 POSM token ids start at 1, so **166 v4 positions have been minted on Arc**. The brief's "the
PositionManager accounts for exactly ONE of the 16" is true of the 171,000-block window and is
confirmed below — but it should not be read as "nobody uses v4 POSM on Arc". They do; just not
much in that window.

### 1.3 v4 predates the repo's pinned fork block — so I could reuse it

| Probe | Result |
|---|---|
| PoolManager code @ 18,050,000 | 24,009 bytes |
| PositionManager code @ 18,050,000 | 23,877 bytes |
| `eth_getBalance` @ 18,000,000 (archive-depth control) | returns `2`, i.e. served |

Both v4 contracts already exist at `FORK_BLOCK = 18_050_000`. **I therefore did not introduce a
new fork pin.** Every test here runs at the same block as the rest of this repo's fork suite,
which means results cache alongside them and nothing in this spike depends on a block choice I
invented.

### 1.4 Function signatures — verified in the deployed runtime code, with controls

Every signature this spike uses was checked for selector presence in the fetched runtime
bytecode, with a nonsense selector as the negative control in the same run.

**PoolManager `0x8366a3…`** — all PRESENT: `unlock(bytes)` `0x48c89491` ·
`initialize((address,address,uint24,int24,address),uint160)` `0x6276cbbe` ·
`modifyLiquidity((address,address,uint24,int24,address),(int24,int24,int256,bytes32),bytes)`
`0x5a6bcfda` · `swap((address,address,uint24,int24,address),(bool,int256,uint160),bytes)`
`0xf3cd914c` · `settle()` `0x11da60b4` · `sync(address)` `0xa5841194` ·
`take(address,address,uint256)` `0x0b0d9c09` · `extsload(bytes32)` `0x1e2eaeaf` ·
`clear(address,uint256)` `0x80f0b44c`.
Negative controls ABSENT: `thisFunctionCannotExist(uint256)` `0x3b6f2457`, and
`mint(address,uint256,uint256,uint256)` `0xa647e8ec`.

**PositionManager `0x6049c9…`** — all PRESENT: `modifyLiquidities(bytes,uint256)` `0xdd46508f` ·
`modifyLiquiditiesWithoutUnlock(bytes,bytes[])` `0x4afe393c` · `ownerOf(uint256)` `0x6352211e` ·
`nextTokenId()` `0x75794a3c` · `getPositionLiquidity(uint256)` `0x1efeed33` ·
`unlockCallback(bytes)` `0x91dd7346` · `permit(address,uint256,uint256,uint256,bytes)`
`0x0f5730f1` · `safeTransferFrom(address,address,uint256)` `0x42842e0e`.
Negative control ABSENT: `0x3b6f2457`.

**StateView `0xF33341…`** — PRESENT: `getSlot0(bytes32)` `0xc815641c` ·
`getPositionInfo(bytes32,bytes32)` `0x97fd7b42` ·
`getPositionInfo(bytes32,address,int24,int24,bytes32)` `0xdacf1d2f` · `getLiquidity(bytes32)`
`0xfa6793d5`.

### 1.5 A METHOD CORRECTION I HAD TO MAKE MID-SPIKE — selector-in-bytecode is not proof of a function

`isValidSignature(bytes32,bytes)` `0x1626ba7e` **is present in POSM's runtime bytecode**. On the
grep alone I would have reported "v4 PositionManager exposes ERC-1271". I called it instead:

```
cast call 0x6049c9… "isValidSignature(bytes32,bytes)(bytes4)" 0x…01 0x00
  -> execution reverted
positive control, same contract, same run:
cast call 0x6049c9… "nextTokenId()(uint256)"   -> 167
```

The positive control fires, so the endpoint and the contract are fine and the revert is real.
`0x1626ba7e` is in the code as the **ERC-1271 magic return value being compared against**, not as
a dispatch entry. It is there because POSM *calls* `isValidSignature` on contract owners, not
because it *has* one.

That distinction is not pedantry here — it is the mechanism the `ArgusFeeLocker` natspec is
worried about, found in v4 rather than assumed into it. It is carried into Q3 §6.4 and it is why
**every signature above is additionally proven by execution in the fork tests, not by grep.**

## 2. Ecosystem measurement — and the unknown `ModifyLiquidity` caller

Tool: `tools/spike-v4-scan.mjs` (written for this spike; measurement only, not production).

**It scans UNFILTERED and tallies `topic0` itself, rather than filtering on a `topic0` computed
from an event signature typed from memory.** That is the ground-rule-4 design: had I mistyped a
signature, a topic-filtered scan would have returned an empty set indistinguishable from "no
activity". A histogram cannot fail that way — whatever the real topics are, they appear and get
named or flagged unrecognised. Windows are 10,000 blocks and **a rejected window is reported, not
counted as empty.**

Range scanned: **18,820,000 → 18,991,546** (171,547 blocks). **18 windows OK, 0 rejected.**

| count | topic0 | event |
|---|---|---|
| 357 | `0x40e9cecb…112f` | `Swap` |
| 16 | `0xf208f491…d5ec` | `ModifyLiquidity` |
| 11 | `0xdd466e67…6438` | `Initialize` |
| 9 | `0x1b3d7edb…8859` | **not in my table — identified below** |

**Brief claims, all CONFIRMED to the exact integer:** 11 `Initialize`, 16 `ModifyLiquidity`,
PositionManager `0x6049c9…` accounts for exactly **1** of the 16, and **9** come from
`0x44b1091009c6f459fe4bf85586204134e2f29774`.

Full `ModifyLiquidity` sender breakdown (the brief only gave two of the four):

| count | sender |
|---|---|
| 9 | `0x44b1091009c6f459fe4bf85586204134e2f29774` |
| 4 | `0xef279c394ea3f55a585ad83266802592fab083da` |
| 2 | `0x6fd5d19a4ba5e0a1cc86c2ab2d0ae2cfddf60800` |
| 1 | `0x6049c9a0e26405c0985f9e3685c87d0ae917f82b` (PositionManager) |

### 2.1 The 4th topic0 the brief did not mention

`0x1b3d7edb…8859` = `keccak("Transfer(address,address,address,uint256,uint256)")` — the
**ERC-6909** `Transfer` the PoolManager emits for its own claim tokens. Identified by computing 8
candidate signatures and matching, not by guessing one.

Its presence is directly relevant to this spike: ERC-6909 claim tokens are v4's *alternative*
settlement — instead of taking real tokens out, you can hold a claim inside the PoolManager. So
somebody on Arc is already using that path. **I did NOT establish who.** A tx-hash overlap check
over blocks 18,980,000–18,991,546 found 3 `ModifyLiquidity` txs and **0** ERC-6909 `Transfer` txs
in that sub-window, so the two did not co-occur there and the check was inconclusive rather than
negative. The 9-and-9 coincidence with `0x44b1…` is **a coincidence I did not prove causal, and I
am recording it as unproven rather than as a finding.**

### 2.2 What `0x44b1…` is — partially answered, within the call budget

The brief allowed a few calls. Spent: 8 `cast call` probes plus one bytecode fetch analysed
locally (free).

- **24,217 bytes** of runtime code.
- `poolManager()` → `0x8366a39CC670B4001A1121B8F6A443A643e40951`. **It is bound to the same
  PoolManager**, so it is a genuine v4 integration, not an unrelated contract that happened to
  appear.
- `name()`, `symbol()`, `owner()`, `WETH9()`, `permit2()`, `positionManager()`, `factory()` **all
  revert.** (`poolManager()` succeeding in the same run is the positive control that makes those
  reverts meaningful rather than an endpoint problem.)
- Solady-style short revert strings recovered from its runtime code:
  `LIQUIDITY`, `RANGE1`, `SQRT_BOUNDS`, `SQRT_ZERO`, `PRICE_ZERO`, `NAME`, `URI`, `ALLOWANCE`,
  `BALANCE`, `ZERO_TO`.

**What that supports:** it is a v4 liquidity manager that also issues its own fungible token
(`NAME`/`URI`/`ALLOWANCE`/`BALANCE`/`ZERO_TO` is a token implementation's error set), and
`RANGE1` implies it places more than one range. That shape — mints a token, opens ranges against
it — is a launchpad, and it is **the dominant LP writer on Arc v4 at 9 of 16.**

**What I am NOT claiming:** which launchpad, or that it is Doppler / pure.fun / anything named.
I did not verify that and it stays UNKNOWN (§10).

### 2.3 The pool shapes, which matter for the spike's design

Of the 11 pools initialized in the window:

- **6 are `0x3600…` (USDC) paired with a token, `fee = 10000`, `tickSpacing = 200`, `hooks =
  address(0)`.** That is *exactly* the shape the Argus v3 launches already use (1% fee), with no
  hook. A v4 Argus launch would sit in this shape.
- 1 pool uses `currency0 = 0x0000…0000`, i.e. **v4 NATIVE currency**. On Arc native *is* USDC, so
  v4 pools on Arc can be denominated either way — as the `0x3600` ERC-20 view, or as native.
  Both exist on chain. That is a genuine design fork for a v4 Argus and it is called out in §9.
- 4 pools carry non-zero hooks (`0xf73a3f56…`, and `0x11e652f7…` twice).

## 3. Existing test infrastructure, read before writing a line

Read in full before any code: `src/ArgusFeeLocker.sol` (498 lines, natspec included),
`test/unit/ArgusFeeLocker.t.sol` (999 lines), `test/utils/Fixtures.sol` (509),
`test/utils/ArcPoolFixture.sol` (594), `test/utils/Arc.sol` (42).

**I reused the existing shims and invented no second one**, as instructed:

- `ArcNativeUsdcShim` / `ArcBlocklistShim` are installed via `ArcPrecompiles.install()`, which
  `ArcPoolFixture.setUpArcFork()` already calls. My base contract extends `ArcPoolFixture`, so it
  inherits the whole arrangement unchanged.
- `fundUsdc6`, `deployMockTokenBelowUsdc`, `sqrtPriceX96For` and `usdcIsToken0` are all reused
  rather than reimplemented.
- **`callAndRollBack` is used for every call this spike expects to fail** — the permit-refusal
  test and both un-shimmed tests — exactly as the fixture's HAZARD note requires, because
  `vm.deal` is not journaled and a reverted frame leaves the pool's USDC balance moved while its
  token balance rolls back.

Two things in `Arc.sol` are worth stating because they could mislead a later reader: it holds
**v3** addresses only (`NPM = 0x39654A85…` is the *v3* position manager, a different contract from
the v4 `0x6049c9a0…` this spike uses), and `foundry.toml`'s comment "Arc mainnet (5042) is the
ONLY chain carrying a real Uniswap v3 deployment" is about v3 and says nothing about v4. The new
v4 constants live in a **new** file, `test/utils/ArcV4.sol`; `Arc.sol` was not modified.

### 3.1 What the locker's own test freezes — the thing Q3 has to answer against

`test/unit/ArgusFeeLocker.t.sol` holds the surface down with three tests:

- `test_externalSurfaceIsExactlyAsIntended` — **exact set equality** against a hardcoded
  `string[15]`: `bindPosition(uint256,address,address)`, `claim()`, `claimableNative18(address)`,
  `collect()`, `creator()`, `initialize(address,address,address,uint16)`,
  `onERC721Received(address,address,uint256,bytes)`, `pool()`, `portal()`, `positionId()`,
  `positionManager()`, `quoteIsToken0()`, `token()`, `treasury()`, `treasuryBps()`.
- `test_noEscapeHatchByAnyName` — a `string[17]` forbidden-substring list, which includes
  **`isValidSignature`**.
- `test_abiHasNoFallbackAndOnlyTheExpectedFunctionCount` — exactly **15** functions, exactly
  **1** `receive`, exactly **0** `fallback`.

So "what would this list have to gain" is a question with a precise answer, and §6.3 gives it.

## 4. Q1 — Can a plain contract own a v4 position directly in the PoolManager?

# **YES.**

Test: `test/fork/SpikeV4Custody.t.sol::SpikeV4DirectCustodyTest::test_Q1_bareContractOwnsPositionAndCollectsFees`.
Run it with `ARC_RPC_URL=https://rpc.arc-scan.org forge test --match-contract SpikeV4DirectCustodyTest -vv`.

### 4.1 The mechanism, read out of the deployment rather than assumed

v4-core credits a position to **`msg.sender` of `modifyLiquidity`**, keyed by
`(poolId, owner, tickLower, tickUpper, salt)`. There is no NFT in that anywhere — the ERC-721 is a
*periphery* construct that POSM layers on top by being the `msg.sender` itself and issuing a token
to track who is behind it. A contract that calls `modifyLiquidity` directly **is** the position
owner, with nothing transferable representing it.

The contract that proves it, `DirectCustody`, has no ERC-721 anything: no `IERC721Receiver`, no
`onERC721Received`, no token id, no import.

### 4.2 What the test does

1. Forks Arc mainnet at **18,050,000** (the repo's existing pin) and asserts `chainid == 5042`.
2. Deploys a `MockToken` **below** `0x3600…` so the launched token is `currency0`. This is not
   cosmetic: a range above spot holds 100% of `currency0`, so token-as-currency0 is what makes
   "above the price" mean *single-sided in the launched token* — the Argus shape. Had it sorted
   above, the identical range would have been single-sided in the QUOTE, i.e. the opposite launch.
3. Initializes a **real pool on the real PoolManager**: `(token, 0x3600, fee 10000, spacing 200,
   hooks 0)` — the same shape as 6 of the 11 pools live on the chain. Price 1e18 token wei ↔ 100
   USDC units. `initialize` returned tick **−368,433**; `StateView.getSlot0` independently
   confirms it.
4. Range `[−368,200, −364,200]`, computed as `((startTick / 200) + 1) * 200`, and **asserted**
   strictly above spot and spacing-aligned rather than eyeballed.
5. `DirectCustody.open(5e15 liquidity)` → `PoolManager.unlock` → `unlockCallback` →
   `modifyLiquidity` → settle the currency0 debt by `sync` / `transfer` / `settle`.
6. A **real swap** through a minimal v4 router: 5 USDC of exact-input buying, `zeroForOne = false`,
   which lifts the tick into the range.
7. `DirectCustody.collect()` → `modifyLiquidity` with **`liquidityDelta = 0`**, which is v4's
   collect — there is no separate `collect` in v4-core — then `take` the credited fees.

### 4.3 Transcript

```
Ran 1 test for test/fork/SpikeV4Custody.t.sol:SpikeV4DirectCustodyTest
[PASS] test_Q1_bareContractOwnsPositionAndCollectsFees() (gas: 490491)
Logs:
  Q1 gas open   : 156577
  Q1 gas collect: 44090
  Q1 token spent to open (18dp): 89585184081150049826912
  Q1 usdc fees collected (6dp)  : 49999
  Q1 token fees collected (18dp): 0
  Q1 start tick: -368433
  Q1 tickLower : -368200
  Q1 tick after swap: -366333
```

### 4.4 The assertions that make it a measurement rather than a green light

| Assertion | Result |
|---|---|
| `StateView.getPositionInfo(poolId, custody, …)` **before** the open | `0` — **positive control**: the slot being read was empty first |
| the same read after the open | `5e15` — **the PoolManager records a bare contract as owner** |
| the same read for `0xBEEF`, who opened nothing | `0` — **negative control**: the owner key discriminates |
| USDC balance of the custody contract across the open | **unchanged** — single-sided confirmed, the open cost no quote |
| `POSM.nextTokenId()` across the whole test | **unchanged** — no NFT was minted anywhere |
| tick before swap | `−368,433` < `−368,200` — started outside the range |
| tick after swap | `−366,333` ≥ `−368,200` — **the swap really entered the range** |
| USDC spent by the swapper | exactly `5,000,000` — proves v4's *negative = exact input* convention, opposite to v3 |
| fees collected | `49,999` USDC units, i.e. `~1%` of 5 USDC, asserted within 2% |
| callback's reported fees vs. the balance delta | equal, on both currencies |
| position liquidity after collect | still `5e15` — **collect did not move principal** |

Token-side fees are `0`, which is correct rather than suspicious: the swap ran one direction only,
and a v4 fee is taken from the swap's *input* currency, which was USDC throughout.

**Nothing stopped it.** No callback beyond `unlockCallback`, no approval, no receiver, no NFT.

## 5. Q2 — The same, via the PositionManager at `0x6049c9a0…`

# **YES**, and it required **less** of the custody contract than expected.

Test: `SpikeV4PosmCustodyTest::test_Q2_posmNftHeldByBareContractCollectsFees`.

**Comparability.** Foundry runs `setUp()` before every test function, so Q2 gets a byte-identical
freshly-initialized pool at the same fork block, the same deterministically-addressed MockToken,
the same range, the same liquidity and the same swap. The two models are **not** run into one
shared pool — that would have made whichever ran second face a liquidity distribution the first
had already changed. The proof that this worked is in the numbers: **both models spent
`89,585,184,081,150,049,826,912` token wei to open and both collected `49,999` USDC units.
Identical to the wei.**

### 5.1 What it took

`modifyLiquidities(bytes,uint256)` with an opaque action bytestring:

- **mint** — `MINT_POSITION (0x02)` then `SETTLE_PAIR (0x0d)`, with params
  `(PoolKey, tickLower, tickUpper, liquidity, amount0Max, amount1Max, owner, hookData)` and
  `(currency0, currency1)`.
- **collect** — `DECREASE_LIQUIDITY (0x01)` with **liquidity `0`** then `TAKE_PAIR (0x11)`, with
  params `(tokenId, 0, amount0Min, amount1Min, hookData)` and `(currency0, currency1, recipient)`.

**These action bytes cannot be verified by grep** — `modifyLiquidities` takes one opaque `bytes`,
so there is no selector to look for. They are verified the only way available: by executing them
and asserting that a position with a *specific* owner and a *specific* liquidity came into
existence and that a *specific* fee amount came back out. A wrong action byte reverts or does
nothing, and either way those assertions fail.

### 5.2 Transcript

```
Ran 1 test for test/fork/SpikeV4Custody.t.sol:SpikeV4PosmCustodyTest
[PASS] test_Q2_posmNftHeldByBareContractCollectsFees() (gas: 771071)
Logs:
  Q2 gas arm approvals: 63432
  Q2 gas mint         : 293037
  Q2 gas collect      : 55685
  Q2 token spent to mint (18dp): 89585184081150049826912
  Q2 usdc fees collected (6dp) : 49999
  Q2 tokenId: 159
```

### 5.3 The assertions

| Assertion | Result |
|---|---|
| `POSM.nextTokenId()` moved by exactly 1 | yes — an NFT was minted |
| `POSM.ownerOf(159)` | `address(custody)` — **held by a bare contract** |
| `POSM.getPositionLiquidity(159)` | `5e15` |
| `getPositionInfo(poolId, POSM, …, salt = bytes32(159))` | `5e15` — the PoolManager holds it **under POSM**, salted by token id |
| `getPositionInfo(poolId, custody, …, salt 0)` | `0` — **the custody contract is not a PoolManager position owner at all** |
| Permit2 allowance after arming | `type(uint128).max` |
| the same allowance read for `0xBEEF` | `0` — negative control |
| USDC balance across the mint | unchanged — single-sided |
| fees | `49,999`, `~1%`, within 2% |
| liquidity and `ownerOf` after collect | both unchanged — principal untouched |

### 5.4 THE FINDING THAT SURPRISED ME: no `onERC721Received` is required

`PosmCustody` has **no** `onERC721Received` and **no** `fallback` — and the mint succeeded. So v4's
PositionManager mints with `_mint`, not `_safeMint`, exactly as `ArgusFeeLocker`'s natspec already
records for v3.

I did not leave that as an inference from a passing test. `test_Q3_neitherCustodyContractHasAnErc721Receiver`
**proves the contract genuinely lacks the function** by calling
`onERC721Received(address,address,uint256,bytes)` on it and asserting the call fails — with a
positive control in the same run (`armApprovals`, a function it does have, must succeed through the
identical raw-call mechanism). Without that control, "the call failed" could have meant a bad
address or a broken encoding rather than a missing function.

Consequence for the locker: **`onERC721Received` is already on the hardcoded list and would not
need to be added — but it also would not be needed at all.** It is dead weight on the v4 path in
the same way its own natspec says it is on the v3 path.

## 6. Q3 — Cost and exposure comparison

### 6.0 AN INSTRUMENT DEFECT I FOUND IN MY OWN MEASUREMENT, WHICH HAD INVERTED THE ANSWER

The first version of `DirectCustody` cached the collected fees in two `int128` public variables so
the test could assert on what the callback saw. Those two pack into **one** storage slot, which
goes zero → non-zero exactly once — on the collect — for **22,100 gas**, and that landed inside
the measured window.

| | first measurement | after removing the probe |
|---|---|---|
| Q1 gas open | 158,136 | **156,577** |
| Q1 gas collect | 63,597 | **44,090** |
| Q2 gas collect | 55,685 | 55,685 (unchanged; `PosmCustody` writes no storage) |

**On the first numbers the direct model looked more expensive to collect than the POSM model. It
is 21% cheaper.** The probe was the expensive thing, not the model, and the conclusion of this
whole spike would have been reported backwards. The fix returns the fees through `unlock`'s own
return channel, which costs no storage and preserves the assertion. **Every gas figure below is
from the un-probed build.**

### 6.1 The comparison table

| | **Q1 — direct in PoolManager** | **Q2 — PositionManager ERC-721** |
|---|---|---|
| **Gas to open** | **156,577** | **293,037** + 63,432 one-time approvals |
| **Gas to collect** | **44,090** | **55,685** |
| Token spent to open | 89,585,184,081,150,049,826,912 | identical, to the wei |
| Fees collected | 49,999 USDC units | identical |
| **Forced external functions on the custody contract** | **`unlockCallback(bytes)` — 1** | **none — 0** |
| Forced ERC-721 receiver hook | none | **none** (POSM uses `_mint`, measured) |
| Other forced callbacks | none | none |
| **Standing approvals required** | **none** | **two**: token → Permit2, and Permit2 → POSM |
| `transferFrom` on the money path | **no** — pays PoolManager directly | **yes** — Permit2 pulls |
| Is the position transferable? | **no** — there is no object to transfer | **yes** — it is an NFT |
| ERC-1271 / `permit` approval route | **does not exist** | **exists and is live on Arc** (§6.4) |
| Compiled surface of the spike contract | 4 functions, 1 receive, 0 fallback | 3 functions, 1 receive, 0 fallback |

**Open is 1.87× cheaper direct; collect is 1.26× cheaper direct.** The open gap is the larger one
and it is structural: POSM mints an ERC-721, writes its own position bookkeeping, and pulls payment
through Permit2 — three things the direct model does not do at all.

### 6.2 The exact external call surface each model must expose

Enumerated from the compiled artifacts by `test_Q3_printCompiledSurfaces`, not from my memory of
what I wrote:

```
---- DirectCustody external surface ----
  collect()
  configure((address,address,uint24,int24,address),int24,int24)
  open(int256)
  unlockCallback(bytes)
DirectCustody functions: 4   receives: 1   fallbacks: 0

---- PosmCustody external surface ----
  armApprovals(address,uint256)
  collect(bytes,uint256)
  mint(bytes,uint256)
PosmCustody functions: 3   receives: 1   fallbacks: 0
```

Of those, most are spike scaffolding rather than protocol requirements, and the distinction is the
whole point:

- `configure` / `open` / `mint` are scaffolding. A real locker receives its position from the
  Portal at bind time and would fold these into `bindPosition`.
- `collect` already exists on `ArgusFeeLocker`.
- **`unlockCallback(bytes)` is genuinely forced.** v4 inverts v3's control flow: you cannot call
  `modifyLiquidity`, you call `unlock` and the PoolManager calls you back. That callback must be
  external and must be reachable by the PoolManager.
- **`armApprovals` is NOT forced as an external function** — a real locker would grant both
  approvals internally at `initialize`/`bindPosition`. It is in the spike's ABI only because the
  test drives it.

### 6.3 THE ANSWER THE BRIEF ASKED FOR: what the hardcoded list would have to gain

Against `test/unit/ArgusFeeLocker.t.sol`'s `string[15] expected` and its
`assertEq(functions, 15)` / `assertEq(fallbacks, 0)`:

**Q1 — direct custody. The list gains exactly ONE entry:**

```
  "unlockCallback(bytes)"
```

`functions` 15 → **16**. `receives` stays 1, `fallbacks` stays 0. Nothing on the 17-name
forbidden list is touched. `onERC721Received` could be **removed** (nothing mints an NFT), taking
it back to 15, but that is a choice, not a requirement.

**Q2 — PositionManager custody. The list gains NOTHING.**

`functions` stays **15**, and that is precisely why this model is the more dangerous of the two
for *this* contract. The locker's entire defence is an enumerable ABI, and the POSM model's costs
are invisible to it:

- two standing allowances (token → Permit2, Permit2 → POSM) that **do not appear in any ABI**;
- a transferable ERC-721 whose `approve`, `setApprovalForAll`, `safeTransferFrom` and `permit`
  live on **POSM**, not on the locker, and so cannot be frozen by a test that enumerates the
  locker's own surface.

**A test that enumerates functions cannot see either of these.** The Q2 model would pass
`test_externalSurfaceIsExactlyAsIntended`, `test_noEscapeHatchByAnyName` and
`test_abiHasNoFallbackAndOnlyTheExpectedFunctionCount` **completely unchanged**, while adding real
approval surface. That is not a hypothetical — §6.4 exercises it.

### 6.4 THE ERC-1271 ROUTE IS LIVE ON v4, AND I PLANTED AN APPROVAL THROUGH IT

`ArgusFeeLocker`'s natspec says the only route by which a third party can hold an approval on the
locked position is `permit` resolving a **contract** owner's signature through
`IERC1271(owner).isValidSignature`, and that it is unsatisfiable only because the locker has no
such entry point and no fallback. That was written about v3. This spike asked whether it survives
into v4 on Arc, and it does.

`permit(address,uint256,uint256,uint256,bytes)` = `0x0f5730f1` is present on POSM and, tested:

| Test | Owner | Result |
|---|---|---|
| `test_Q3_permitPlantsApprovalWhenOwnerAnswersErc1271` | a custody contract identical to `PosmCustody` **except** it returns `0x1626ba7e` from `isValidSignature` | **`permit` SUCCEEDS. `getApproved(tokenId)` becomes the attacker.** The signature passed was **65 bytes of zeros** — the contract path never inspects it. |
| `test_Q3_permitCannotReachAPositionOwnedByASurfacelessContract` | `PosmCustody`, no `isValidSignature`, no `fallback` | **`permit` reverts. `getApproved` stays `address(0)`.** |
| `test_Q3_directModelHasNoApprovalConceptAtAll` | `DirectCustody` | `POSM.nextTokenId()` **does not move**, so there is no NFT for `permit`/`getApproved`/`approve` to act on. Positive control in the same run: a POSM mint **does** move the counter. |

The first row is the positive control, and it is what makes the second row mean something. Without
it, "permit reverted" would be indistinguishable from "permit is broken on Arc" or "my calldata was
wrong". **The mechanism is live; the absence of an entry point is the only thing stopping it.**

So: for the POSM model, the locker's ERC-1271 argument **carries over intact and remains
load-bearing**. For the direct model, **the attack surface does not exist** — no NFT, therefore no
`permit`, no `approve`, no `setApprovalForAll`, no operator, and nothing for an obliging
`isValidSignature` to be asked about. That is a categorical difference rather than a quantitative
one, and it is the strongest single result in this spike.

## 7. Dependence on the USDC shim — measured, not reasoned

Which results would not hold against real Arc USDC is exactly the sort of claim this engagement has
got wrong before by reasoning from a call graph, so it is measured: `vm.etch(0x1800…0000, hex"ef")`
puts back **the single byte actually deployed at the precompile**, which revm cannot execute, and
the same operations are run again. Tests: `SpikeV4ShimDependenceTest`.

| Operation | Un-shimmed | Depends on the shim? |
|---|---|---|
| **Q1 open** (direct, single-sided above spot) | **SUCCEEDS** | **No** |
| **Q2 mint** (POSM, same position) | **SUCCEEDS** | **No** |
| plain USDC `transfer` — the negative control | **FAILS** | — (proves the un-shim is not inert) |
| **Q1 collect** | **FAILS** | **Yes** |
| Q1 collect with the shim restored — positive control | **SUCCEEDS**, pays real fees | — |

**Why the opens are clean:** a single-sided position placed entirely above spot owes only
`currency0`, which is an ordinary ERC-20 with ordinary storage. The `currency1` (USDC) debt is
zero, so no `sync`, no `transfer` and no `take` ever reaches the precompile. This was a prediction
I made and then tested rather than asserted — and the negative control is what makes the pass
meaningful, since without it "the open worked un-shimmed" could simply have meant the un-shim did
nothing.

### 7.1 What this means for the report's claims

**PROVEN AGAINST REAL ARC BEHAVIOUR (no shim in the path):**

- Q1's central claim — a bare contract is recorded by the real PoolManager as a position owner.
- Both opens, and both gas-to-open figures (**156,577** and **293,037**).
- The whole of §6.4: `permit`, `isValidSignature`, `getApproved` and the ERC-721 mint path touch
  no USDC. The `armApprovals` figure (63,432) likewise — `approve`/`allowance` on `0x3600` are
  real, per the fixture's own table.
- That POSM uses `_mint` rather than `_safeMint`.
- Every address, bytecode and selector verification in §1, all of which is live-chain reads.

**DEPENDENT ON THE SHIM, therefore NOT proven against real Arc USDC:**

- **Every collect result**, in both models: the fee amounts (`49,999`) and both gas-to-collect
  figures (**44,090** and **55,685**).
- The swap that generates the fees.
- The single-sidedness assertions, in the narrow sense that "USDC balance unchanged" is read
  through a balance the shim can move.

**How much this actually threatens the conclusion: not much, and I want to be precise rather than
reassuring.** The shim's `transfer` is `vm.deal` — it moves the *same* native balance that
`balanceOf` already reads for real, so the arithmetic is faithful. What is *not* modelled is (a)
Arc's **node-level blocklist on native transfers**, which `ArcPoolFixture` states is not emulable
at all, and (b) **whether a real USDC credit into a contract invokes that contract's `receive()`**.
Under the shim it certainly does not — `vm.deal` writes the balance directly. On real Arc the
precompile moves the balance below the EVM, so it probably does not either, **but I did not
measure this and it is listed as unknown in §10.** It matters: if a real credit does *not* call
`receive()`, then the `receive() external payable {}` both models carry may be unnecessary on the
collect path, and if it *does*, it is a re-entrancy surface. **The `nonReentrant` on
`ArgusFeeLocker.collect` already covers the latter**, so this is a question about whether a
function is needed, not about whether the current design is unsafe.

The comparison between the two models is also **relatively** safe even where it is shim-dependent:
both collects run through the identical shim on the identical fees, so whatever the shim distorts,
it distorts equally. The 44,090-vs-55,685 *ordering* is more trustworthy than either absolute
number.

## 8. Claims in the brief: CONFIRMED, REFUTED, UNTESTED

> **RESTORED 2026-09-03 by the follow-on tax-hook spike.** This section was `PENDING` in the
> committed file: it was written with a `str.replace` keyed on `"## 8. Claims in the prompt: …"`
> while the heading read `"## 8. Claims in the brief: …"`, and **`str.replace` with no match
> returns the string unchanged and raises nothing** — so the write "succeeded" and the section was
> silently dropped. Every other section in that batch matched, which is why it went unnoticed.
>
> The content below is **re-verified against the chain on 2026-09-03**, not transcribed from the
> commit message. Rows marked *(inherited)* were measured by the original run and not re-run.

### 8.1 CONFIRMED

| Claim | Measurement |
|---|---|
| Foundry: solc 0.8.24, optimizer 200, `evm_version` cancun, fuzz 512 | `foundry.toml` |
| No `paris` pin, no Hardhat in `contracts-ark` | `foundry.toml`; no Hardhat config present |
| "You will likely need `forge install` first" | there was **no `lib/` at all**; `make setup` installed forge-std + OZ 5.6.1 and nothing else |
| `rpc.arc-scan.org` serves Arc | `eth_chainId` → **5042** (re-verified) |
| head ~18,989,000 | 18,991,546 at first read; ~18,998,678 on 2026-09-03 (moves) |
| archive state at 18,050,000 | `eth_getBalance` served there **and at 18,000,000** (re-verified: returns `2`) |
| PoolManager `0x8366a3…` = 24,009 bytes | `cast code` @ 18,050,000 (re-verified) |
| StateView `0xF33341…` = 3,531 bytes | `cast code` @ 18,050,000 (re-verified) |
| V4Quoter `0x8Dc178…` = 6,118 bytes | `cast code` @ 18,050,000 (re-verified) |
| Permit2 `0x000000…78BA3` = 9,152 bytes | `cast code` @ 18,050,000 (re-verified) |
| PositionManager `name()` = "Uniswap v4 Positions NFT" | live call, verbatim (re-verified) |
| Permit2 "caches its chain id as an immutable" | runtime code contains `PUSH32 0x…13b2` = **5042**, and **zero** occurrences of 4663's `0x1237` *(inherited)* |
| 4663's addresses read as empty bytecode here | `0xbD216513…` → `0x`, against a nonsense-address control also `0x` (both re-verified) |
| 11 `Initialize` logs in 171,000 blocks | **exactly 11** *(inherited)* |
| 16 `ModifyLiquidity` logs | **exactly 16** *(inherited)* |
| PositionManager accounts for exactly ONE of the 16 | **exactly 1** *(inherited)* |
| Nine come from `0x44b1091…` | **exactly 9** *(inherited)* |
| `0x44b1091…` has no `name()` | reverts, with `poolManager()` succeeding in the same run as the positive control *(inherited)* |
| USDC mutation goes through node precompiles whose code is `0xef` | `0x1800…0000` → `0xef`; and re-etching `0xef` makes a USDC `transfer` fail *(inherited; re-exercised by the tax spike)* |
| revm cannot execute them | the un-shimmed transfer fails and consumes the gas limit *(inherited; re-exercised)* |
| `vm.deal` is not journaled; use `callAndRollBack` | followed for all expected-to-fail calls *(inherited)* |

### 8.2 REFUTED

**1. "eth_getLogs is capped at a 10,000-block range and a request for exactly 10,001 blocks is
REJECTED."** — **Off by one.** Same endpoint, same address, base block 18,800,000:

```
  9,999  blocks: OK, 13 logs
  10,000 blocks: OK, 13 logs
  10,001 blocks: OK, 13 logs        <- the brief says this is rejected. It is not.
  10,002 blocks: REJECTED -> "eth_getLogs is limited to a 10,000 range"
```

The node bounds `toBlock - fromBlock <= 10_000`, i.e. **10,001 blocks inclusive**.

**2. "the node precompiles at `0x1800…0000-0005`"** — the `0xef` marker covers **far more than six
addresses**. Every address probed under the `0x1800…` prefix returns `0xef` (`…0006`, `…0007`,
`…000a`, `…0010`, `…0020`, `…00ff`), while the discriminating controls fire: `0x1801…0000` → `0x`,
`0x1700…0000` → `0x`, `0xdead…dead` → `0x`. **Caught because a first negative control failed** —
`0x1800…0009` was probed expecting `0x` and returned `0xef`. Consequence: **you cannot tell an
implemented precompile from an unimplemented address by reading code.** This also refines
`ArcPrecompiles`' own comment in `Fixtures.sol` and its `FIRST_UNMODELLED` constant.

**3. The spike's own first Q1 gas measurement.** The direct model's collect is **44,090**, not the
63,597 the instrumented build produced: two `int128`s packed into one storage slot cost 22,100 on
the collect and **inverted the comparison against Q2's 55,685.** The probe was the expensive thing.

### 8.3 UNTESTED — stated as untested rather than assumed

- **"PoolManager, StateView and V4Quoter are BYTE-IDENTICAL to the same-named contracts on
  Robinhood Chain 4663."** No 4663 endpoint was used. The Arc-side byte counts match the brief
  exactly, which is consistent with the claim but is not the claim. **Not verified.**
- **"UniversalRouter is at a different address on the two chains."** Verified for the
  **PositionManager** address only (`0xbD216513…` → `0x`). One instance is not the pair.
- **"the v4 import collision that constrains the sibling repo does NOT apply to you."** No v4
  library was ever imported, so this was not exercised either way. A *different* toolchain
  constraint was hit and is worth recording: `via_ir` is **not** enabled in this repo's
  `foundry.toml`, and the Q2 test hit solc "stack too deep" as a single function. It was split
  across private helpers rather than changing the build config.

## 9. RECOMMENDATION — my opinion, separated from the measurements above

> Everything above this line is measured. Everything below it is judgement, and the decision is
> not mine. If you read only one thing, read §6.3 and §6.4 and decide for yourself.

**Build the v4 fee locker on the DIRECT model — the custody contract calls `modifyLiquidity`
itself and no NFT exists.**

Three reasons, in the order I weight them:

**1. It deletes an entire attack surface instead of defending one.** §6.4 shows the ERC-1271
`permit` route is live on Arc's v4 PositionManager: against an owner that answers
`isValidSignature`, a stranger planted an approval on a locked position using 65 bytes of zeros.
The current locker survives that only by *not having a function* — a defence that holds today and
is one well-meaning `fallback()` away from not holding. In the direct model there is no NFT, so
there is no `permit`, no `approve`, no `setApprovalForAll` and no operator. **The question stops
being "did we remember to leave something out".**

**2. The POSM model's costs are invisible to the exact test that guards this contract.** §6.3: it
would pass all three of `ArgusFeeLocker.t.sol`'s surface tests **completely unchanged** while
adding two standing Permit2 allowances and a transferable ERC-721 whose approval functions live on
someone else's contract. A locker whose stated security argument is an enumerable ABI should not
adopt a model whose risks are unenumerable by construction. The direct model's cost, by contrast,
is exactly one visible line: `"unlockCallback(bytes)"`, 15 → 16.

**3. It is cheaper, on both operations.** 156,577 vs 293,037 to open (1.87×) and 44,090 vs 55,685
to collect (1.26×). This is the *weakest* of the three reasons and I would not switch models for it
alone — but it does not cut the other way.

**What I am NOT saying.** The direct model is not free. `unlockCallback(bytes)` is a real addition
to a contract whose whole argument is subtraction, it is externally callable by anyone, and the
locker PR has to argue it on its merits — the guard is that a caller outside an `unlock` has no
lock to act under, so `modifyLiquidity` reverts regardless, but that argument needs writing down
and testing, not assuming. The direct model also gives up POSM's `subscriber` machinery and any
future tooling that reads v4 positions by NFT, and it means the locked position is invisible to
every explorer and portfolio tracker that enumerates ERC-721s. **For a contract whose selling point
is "the LP is locked and here is the proof", losing the NFT means losing the artifact people
currently point at.** That is a real product cost and it is not an engineering one — `positionId`
would become a tick range rather than a token id, and any front-end or verifier that reads the lock
today would need rewriting. It should be weighed by whoever owns that surface, not by this spike.

**One thing to settle before the locker PR, which this spike deliberately did not.** Six of the
eleven live pools use `0x3600…` (the ERC-20 view) as a currency and one uses v4 **native**
(`address(0)`). On Arc those are the same money. This spike used the ERC-20 view throughout because
that is what the existing Argus stack uses. The native form would change settlement (`settle()`
becomes payable-with-value rather than sync/transfer/settle) and is **completely unmeasured here**.
It is a genuine fork in the road and it belongs in the locker PR's scope, not smuggled in.

## 10. Still unknown — stated as unknown, not assumed

1. **What `0x44b1091009c6f459fe4bf85586204134e2f29774` actually is.** Established: 24,217 bytes,
   bound to the same PoolManager, no `name()`, Solady-style errors including `LIQUIDITY`,
   `RANGE1`, `SQRT_BOUNDS`, `NAME`, `URI`, `ALLOWANCE`, `BALANCE`. That supports "a v4 liquidity
   manager that also issues its own token and places more than one range", i.e. launchpad-shaped,
   and it is the dominant LP writer on Arc v4 at 9 of 16. **Which product it is, I did not
   determine and am not guessing.**
2. **Who emitted the 9 ERC-6909 `Transfer` logs.** The 9-and-9 coincidence with `0x44b1…` is a
   coincidence I did not prove causal. My tx-hash overlap check covered only blocks
   18,980,000–18,991,546, found 0 ERC-6909 txs there, and was therefore inconclusive rather than
   negative. Someone on Arc is using v4's claim-token settlement path; I cannot say who.
3. **Whether a real Arc USDC credit invokes the recipient's `receive()`.** Under the shim it
   certainly does not (`vm.deal` writes the balance directly). On real Arc the precompile moves the
   balance below the EVM, so it probably does not either — **but this was not measured.** It
   decides whether the `receive()` both custody models carry is needed on the collect path, and
   whether that path has a re-entrancy surface at all. `ArgusFeeLocker.collect`'s existing
   `nonReentrant` covers the dangerous direction either way.
4. **Everything about Arc's node-level blocklist on native transfers.** Not emulable, not emulated,
   not touched. `ArcPoolFixture` already says so. Since Arc quote fees are native sends, a v4
   locker inherits the same "a payout must park, never revert" requirement the current one has.
5. **Byte-identity of PoolManager / StateView / V4Quoter against chain 4663.** No 4663 endpoint was
   used. See §8.3.
6. **Whether v4 native currency (`address(0)`) is the better denomination on Arc.** One live pool
   uses it. Completely unmeasured here. See §9.
7. **Long-run behaviour.** Every measurement is a single position, a single 5-USDC swap, at one
   pinned block, in a pool this spike created. Nothing here says anything about many positions,
   many swaps, tick crossings at scale, or a position that goes fully out of range and back.
8. **Whether `unlockCallback` being permissionlessly callable is genuinely harmless.** Argued in
   §9, not tested. That test belongs in the locker PR.

---

## 11. What was written, and what was not

**Added (all new files):**

| File | Purpose |
|---|---|
| `contracts-ark/SPIKE_POSITION_CUSTODY.md` | this report |
| `contracts-ark/test/utils/ArcV4.sol` | verified v4 addresses + hand-declared minimal interfaces |
| `contracts-ark/test/fork/SpikeV4Custody.t.sol` | the custody models and all 10 tests |
| `contracts-ark/tools/spike-v4-scan.mjs` | unfiltered PoolManager log scanner |

**NOT modified:** anything under `src/` (not one line), `foundry.toml`, `Makefile`, `Arc.sol`,
`Fixtures.sol`, `ArcPoolFixture.sol`, or any existing test. `remappings.txt` is generated and
gitignored.

**Test placement.** The tests are in `test/fork/` because they *are* fork tests, so `make
test-fork` runs them by the documented command. They are prefixed `Spike` to be obvious.

**Regression check.**

- `make test` (unit, no RPC): **304 passed, 0 failed** — including all three of
  `ArgusFeeLocker.t.sol`'s surface-freezing tests, which are unaffected because `src/` is untouched.
- `make test-fork`, first run: 120 passed, **2 failed** — one an explicit
  `429 edge_rate_limited` from `rpc.arc-scan.org`, the other
  `test_thePositionCannotBeMovedOutOfTheLocker_tokenIsToken0`.
  **I did not assume the second was pre-existing.** I moved my four files out of the tree and ran
  that single test (PASS, gas 7,075,175), then moved them back and ran it again (PASS, gas
  7,075,175 — identical). Then re-ran the whole fork suite single-threaded:
  **122 passed, 0 failed, exit 0.** Both failures were RPC rate-limiting under parallel load.
- Full spike suite: **10 tests, all passing.**

**How to reproduce everything:**

```
cd contracts-ark
make setup
export ARC_RPC_URL=https://rpc.arc-scan.org
forge test --match-path 'test/fork/SpikeV4Custody.t.sol' -vv
node tools/spike-v4-scan.mjs --from 18820000 --to 18991546
```
