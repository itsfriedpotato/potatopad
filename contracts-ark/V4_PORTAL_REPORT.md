# ArgusV4Portal — the v4 launch core for Arc

**Contract:** `src/ArgusV4Portal.sol` (12,986 bytes runtime, 22 external functions, one of which
changes state)
**Branch:** `feat/v4-portal`, cut from `remediate/v4-fee-locker-evidence` (`e791ebc`)
**Chain:** Arc mainnet, chain id **5042**, read-only RPC `https://rpc.arc-scan.org`
**Fork pin:** **19,100,000** — see §1.0
**Nothing was deployed to any chain.**

`ArgusV4FeeLocker` is byte-identical to `feat/v4-fee-locker@4394b6a`
(`sha256 05a09afa…b623b7ba`, checked both ways) and **no pre-existing file in the repo was
modified.** Everything here is new: one contract, three test files, two test utilities, one
mutation harness.

```
 src/ArgusV4Portal.sol                    the launch core
 test/fork/ArgusV4PadMeasure.t.sol        A1 / A2 / A3 / A4, 18 tests
 test/fork/ArgusV4Portal.t.sol            L1-L6, 22 tests
 test/unit/ArgusV4Portal.t.sol            U1-U4, 14 tests
 test/utils/ArgusV4LaunchTokenMock.sol    the token SEAM's stand-in
 test/utils/ArgusV4PortalHarness.sol      exposes three internals to tests
 tools/v4-portal/mutate.mjs               21 mutants
```

Gate at the time of writing: **366 unit tests in the repo (14 of them new), 40 new fork tests, and
the 25 pre-existing v4-locker fork tests — all green, nothing skipped.** Mutation: **21 mutants, 16 KILLED, 4 SURVIVED (all four explained and
expected), 1 NOT_APPLIED (uncompilable), 0 unexpected.**

---

# 1. A1, A2 and A3 — the measurements, with raw evidence

## 1.0 The pin, and a correction to the brief's premise about archive depth

The brief said Arc has "~5 days of state". **Measured, it is a full archive node.**

| Probe | Block | Result |
|---|---|---|
| `eth_getBlockByNumber` head | 19,167,553 | ts 1788550097 |
| `PositionManager.nextTokenId()` at head−1,000,000 | 18,167,581 | `159` (ts 1788040601) |
| `PositionManager.nextTokenId()` at head−4,000,000 | 15,167,581 | `151` (ts 1786519969) |
| `PositionManager.nextTokenId()` at head−8,000,000 | 11,167,581 | **`79`** (ts 1784493330) |
| `eth_getLogs` over the PoolManager's entire history | 1,948,056 → head | served |

Head−8,000,000 is **47 days** back and answers with a smaller, plausible value. Block time is
**0.507 s** (measured across that 8M-block span). The real constraint is a **10,000-block
`eth_getLogs` range cap**, which is a throughput limit, not a retention one — it made the census in
§1.1 a 1,723-request sweep rather than one call.

**Pin chosen: 19,100,000.** Not `ArcPoolFixture.FORK_BLOCK` (18,050,000, set 2026-08-29), because
the census below runs to 19,167,553 and the most recent v4 `Initialize` on Arc is at **19,086,981**
— after that pin. 19,100,000 sits after every event the census names and ~70,000 blocks (~9.8 h)
behind the head at the time of writing, so it is settled. The existing pin was left alone; every
other suite in the repo still uses it.

## 1.1 The address set, verified before anything relied on it

```
PoolManager      0x8366a39CC670B4001A1121B8F6A443A643e40951   24,009 bytes
PositionManager  0x6049c9a0e26405C0985f9E3685C87d0aE917f82B   23,877 bytes
StateView        0xF3334192D15450CdD385c8B70e03f9A6bD9E673b    3,531 bytes
Permit2          0x000000000022D473030F116dDEE9F6B43aC78BA3    9,152 bytes

PositionManager.poolManager()  -> 0x8366a39CC670B4001A1121B8F6A443A643e40951
PositionManager.permit2()      -> 0x000000000022D473030F116dDEE9F6B43aC78BA3
PositionManager.name()         -> "Uniswap v4 Positions NFT"
PositionManager.symbol()       -> "UNI-V4-POSM"
PositionManager.nextTokenId()  -> 167
StateView.poolManager()        -> 0x8366a39CC670B4001A1121B8F6A443A643e40951
```

**The StateView cross-link is new.** `test/utils/ArcV4.sol` cross-linked only the PositionManager;
the third link is what makes the set one deployment rather than three plausible addresses, and the
Portal's constructor asserts it (`stateView.poolManager() == poolManager`).

### The full-history v4 census

`eth_getLogs` for `Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)` =
`0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438` on the PoolManager, from its
**deployment block 1,948,056** (found by binary search on `eth_getCode`) to 19,167,553. 1,723
windows of 10,000 blocks; 69 failed on the first pass and **68 succeeded on retry** — the 69th was
a window past the head at the time. No sampling, no address filter.

```
v4 pools ever initialized on Arc              270    (first 1,954,869, last 19,086,981)
  ... whose pair includes 0x3600 USDC           97
        ... USDC is currency0                   58
        ... USDC is currency1                   39     <- 40.2%
  ... at (0x3600, token, fee 10000, spacing 200, hooks 0)   24
distinct hook addresses (non-zero)              34
pools with NO hook                              49
  ... largest unhooked cohort, all pairs        27  at (fee 10000, spacing 200)
```

**This supersedes `test/utils/ArcV4.sol`'s "six of the eleven pools initialized in the measured
window".** That was a 171,000-block window. `test_A3_1_theChosenShapeExistsOnChainAndIsInitialized`
re-verifies one row of the sweep on chain — the most recent instance, pool
`0x08943d44…c85f2768`, currencies `(0x3600…, 0x936df335…)`, fee 10000, spacing 200, hook zero, tick
**398,390** — so a sweep that had drifted would be caught by a fork test rather than trusted.

Note also: **ten pools carry fee `8388608` = `0x800000`, v4's dynamic-fee flag.** Dynamic fees are
in live use on this chain, which is why §1.3's zero-hook/dynamic-fee interaction is not academic.

## A1 — the quote asset is forced, not chosen

`ArgusV4FeeLocker.bindPosition` at `src/ArgusV4FeeLocker.sol:415`. Read, not summarised:

```solidity
bool quoteIs0 = key.currency0 == ArgusUnits.USDC;
if (quoteIs0) {
    if (key.currency1 != token_) revert PairMismatch();
} else if (key.currency0 != token_ || key.currency1 != ArgusUnits.USDC) {
    revert PairMismatch();
}
```

There is **no branch in which neither leg is `0x3600…0000`**. The locker is immutable, audited and
not being changed, so the Arc v4 pad quotes in the 6-decimal ERC-20 view. **This is the opposite of
the sibling RH pad, which quotes native `address(0)`, and that decision was not imported** — it is
also why the sibling's orientation is fixed and ours is not (§A2).

`ArgusUnits.USDC == 0x3600…0000`, `ArgusUnits.SCALE == 1e12`, both asserted. The 1e12 is live, not
a repo convention — read off a pool this work did not create:

```
Arc.REF_POOL (STEVE/USDC v3)
  .balance            45469360955000000000000
  IERC20.balanceOf()  45469360955          -> exactly 1e12 apart
```

### Where the 1e12 could be lost, and what stops it

**It cannot be lost in this contract, because this contract never converts.** The Portal's entire
quote-side exposure is one number, `startFdvUsdc6`, and it is fed straight into a ratio against an
18-decimal supply. Uniswap's price is a ratio of RAW amounts and knows nothing about decimals, so
the 1e12 is a *property of the ratio* rather than a conversion anyone performs. **`toUsdc6`,
`toNative18` and `splitDust` are called zero times in the launch core.**

`test_A1_fdvIsQuoteDenominatedAndNeverScaled` pins the property that makes the omission safe and
shows the error would be loud rather than plausible:

```
tick for (supply 1e27, fdv 2_500e6)                  -405323
tick for (supply 1e27*1e12, fdv 2_500e6*1e12)        -405323   (scale-invariant)
tick for (supply 1e27, fdv 2_500e6*1e12)             -128999   (276,324 ticks away)
```

The two places a 1e12 error *would* live are both outside this scope and both already handled: a
`msg.value`-denominated **dev buy** (a seam, §6) and the locker's **fee split**, which computes in
6dp and scales up only at the push.

## A2 — orientation

### The PoolKey ordering rule, proven against the deployed PoolManager

The repo vendors no v4-core, so the rule is established the way every other v4 fact here is: by
execution. `test_A2_poolKeyMustBeSortedAscending`:

| Key | Result |
|---|---|
| `currency0 < currency1` | **accepted**, `initialize` returns tick `0` (positive control) |
| the same pair, swapped | **reverts `0x6e6c9830`** |
| `currency0 == currency1` | **reverts `0x6e6c9830`** |

`0x6e6c9830` = `CurrenciesOutOfOrderOrEqual(address,address)`. The four bytes are the measurement;
the name is a hypothesis about a source this repo does not carry.

### Which orientation each launch gets, and why both matter here

`0x3600…0000` is an ordinary address, so a launched token sorts either side of it. The uniform-random
prior for an address below it is `0x36/0x100` = **21.09%**. **Measured over the 97 live USDC-paired
v4 pools on Arc: 39, or 40.2%.** The repo's own natspec says "roughly one launched token in five",
which is the prior, not the observation — real launchpads mine vanity addresses. **The reversed
orientation is not the rare branch.**

The Portal handles both and the rule is the opposite in each. Proven end to end, in both directions,
with the quote-side ceiling set to zero (`test_A2_orientationA/B`):

| | token is `currency1` | token is `currency0` |
|---|---|---|
| a token-only range sits | **BELOW** spot | **ABOVE** spot |
| range | `[MIN_USABLE, tickStart]` | `[tickStart, MAX_USABLE]` |
| `tickStart` at supply 1e27 / FDV $2,500 | `405400` | `-405400` |
| liquidity | `1575037795897358225` | `1575037795897358225` |
| token consumed | `999999999999999999749760225` | `999999999999999999745830432` |
| left behind (burned) | `250239775` wei | `254169568` wei |
| **quote consumed** | **0** | **0** |

The two orientations are exact mirror images — same liquidity, negated tick — which is a real
cross-check, because they are different arithmetic (the ratio inverts), not the same code twice.
`test_U2_theTwoOrientationsAreMirrorImages` asserts `t0 == -t1` across a decade sweep.

**Why zero quote is exact rather than approximately zero.** The pool is initialized at exactly
`getSqrtRatioAtTick(tickStart)`, so for the token0 orientation the mint falls in v4's
"current tick inside the range" branch with `sqrtCurrent == sqrtLower` to the wei, and the
`amount1` term is exactly zero. For the token1 orientation `tick == tickUpper`, which is the
"entirely above" branch and yields `amount0 == 0` outright. **Exactness on the tick, not accuracy of
the tick, is what makes the quote side zero** — the same property `ArgusPortal` documents for v3.

### Getting the sign wrong

`test_A2_wrongSideOfSpotIsRefusedByTheQuoteCeiling` places the range on the other side in each
orientation, with the minter funded and armed on the quote leg so the refusal cannot be an
allowance failure:

```
token is currency1, range on the wrong side -> revert 0x31e30ad0, 68 bytes
token is currency0, range on the wrong side -> revert 0x31e30ad0, 68 bytes
```

`0x31e30ad0` = `MaximumAmountExceeded(uint128,uint128)`.

**The sibling repo's ~1e17.8 misprice does not have a counterpart here, and this is derived rather
than ported.** That finding was about *curve math applied in the wrong orientation*; on this pad the
wrong orientation is not a misprice at all, because the quote-side ceiling of zero turns it into a
revert before any price exists. The failure mode moved from silent to loud, and it moved because v4
takes a ceiling where v3 took an `amountDesired`.

### The overflow / inversion sweep

`int24` is asymmetric — `-type(int24).min` does not exist — so **nothing in the Portal negates a
tick.** `_alignToSpacing` branches on the *remainder's sign*. `test_U2_alignmentIsExactAndNeverNegates`
sweeps every 37th tick from −887,272 to +887,272 and includes `type(int24).min` itself, which is what
a negation-based implementation would die on. `test_U2b_thePortalsOwnAlignmentRoundsToNearest` runs
the same property through the **real function** rather than a copy.

Three boundaries were found in the FDV / supply / spacing space, and two of them changed the
contract:

1. **The liquidity cast.** `_liquidityForWholeSupply` ends in a `uint128`. Mapped at supply
   `1e33`: the largest `10^e` FDV whose liquidity fits is `10^44`, the smallest that overflows is
   `10^45`, in **both** orientations. The cast is **checked** (`LiquidityOverflow`); a silent
   truncation would mint a position holding a fraction of the supply, take *less* token so every
   ceiling passes, and surface two steps later as `SeedFailed`.
   *The first version of that sweep stopped at `10^30` and reported the branch unreachable — which
   would have been a claim that the checked cast was dead code.*

2. **An unnamed `Math.mulDiv` panic — FOUND BY A FAILING TEST, FIXED IN THE CONTRACT.**
   `test_U2_theMulDivPanicIsUnreachableFromLaunchsOwnBounds` asserted the panic was unreachable
   inside `launch`'s own bounds and went **RED: 253 of 2,379 `(supply, fdv)` pairs reached it** — a
   small supply against a large FDV. `launch` caps `totalSupply` and does not cap `startFdvUsdc6`.
   One line was added to `_sqrtPriceX96FromFdv`; the bound is exact, not conservative, and it
   changes **no launch outcome**, only which error a caller sees. `ArgusPortal` has the same shape
   and documents the panic rather than closing it; that is not carried over.
   Verified on the real entry point in `test_L5_extremeFdvToSupplyRatioGivesTheNamedError`, because
   a unit test of a mirrored function is not evidence about the Portal.

3. **The supply ceiling was wrong by a factor of two — FOUND BY A POSITIVE CONTROL.**
   `launch` originally refused `totalSupply > type(uint128).max`, which is the type of the mint's
   `amountMax` ceilings and of Permit2's amount, so it looked like the binding constraint. It is
   not: v4 carries amounts in a `BalanceDelta` of two `int128`s. Exactly `type(uint128).max`
   therefore did **not** fail at the entry point — it failed four calls later with v4's own
   `SafeCastOverflow()` = `0x93dafdf1`. The bound is now `type(int128).max` =
   `170141183460469231731687303715884105727`, and that supply launches end to end (liquidity
   `650060130829678125986505`). **A refusal test with no control just inside the boundary would have
   shipped a guard that refuses the wrong number.**

## A3 — the pool shape and the anti-grief predicate

### The shape, and why 1% / 200 / no hook

Chosen, with the census as the argument: **24 of the 97 USDC-paired pools on Arc are exactly
`(0x3600, token, 10000, 200, hooks 0)`**, and 27 pools chain-wide carry that fee/spacing with no
hook — the largest unhooked cohort on the chain by a factor of nine (the next is three), and the same
economic shape the Argus v3 line already uses, so a launch here looks to routers and indexers like
what they already handle.

**The fee is additionally constrained by the hook.** `test_A3_1_zeroHookForbidsADynamicFee`:
initializing `(…, fee 0x800000, spacing 200, hooks 0)` reverts **`0xe65af6a0`** =
`HookAddressNotValid(address)`, while the identical key at the static 1% tier initializes at tick 0
in the same run. So `hooks == address(0)` forbids a dynamic fee — reproducing
`V4_FEE_LOCKER_REMEDIATION.md` §9.4 on the deployed PoolManager, with a static control beside it.
The constructor asserts `POOL_FEE & 0x800000 == 0`.

**The spacing fed to the curve math is the one the PoolKey carries.** `_openPool` reads
`int24 spacing = b.key.tickSpacing` and passes it to `_alignToSpacing`, so there is one source and
no second number to drift. `test_A3_1_spacingMismatchIsRejectedByThePoolItself` shows the venue's
own answer to a mismatch: tick 400 (aligned to 200, not to 60) in a spacing-60 pool reverts
**`0xd4d8f3e6`** = `TickMisaligned(int24,int24)`. The constructor also asserts both usable bounds are
multiples of the spacing.

### The existence predicate, with three controls

In v4 there is no pool contract to be absent, so `ArgusPortal`'s `v3Factory.getPool(...) == address(0)`
has no counterpart. The predicate is `StateView.getSlot0(poolId).sqrtPriceX96 != 0`.

`test_A3_2_existencePredicateWithAllThreeControls`:

| Control | Call | Result |
|---|---|---|
| **POSITIVE** | `getSlot0(0x08943d44…)` — a pool the chain already has | `sqrtPriceX96 = 35431911422859142059240686464290402612`, tick `398390`, lpFee `10000` |
| **NEGATIVE** | `getSlot0(keccak256("…definitely-not-a-pool"))` | four zero words |
| **THE CONFOUND** | the same calldata to a codeless address | **returns EMPTY, `ret.length == 0`** |
| flip | our own fresh pool, before and after `initialize` | `0` → non-zero |

**The brief's premise about the confound was wrong, in our favour.** It anticipated "four zero words
is also what a call to a codeless address returns". Measured: an EVM call to an account with no code
succeeds with **empty returndata**, so an `abi.decode` of it **reverts** rather than yielding zeros.
The Portal is not exposed to that failure mode at all; and the constructor's
`stateView.poolManager()` cross-check is what makes the address right in the first place.

### Does a second `initialize` revert, or silently no-op? — and the trap the brief named

**Both entry points exist on Arc and they fail differently.** This is the single most
consequential measurement in the report.

`test_A3_3_poolManagerInitializeRevertsOnSecondCall` — a second call **at a different price**, so a
silent no-op and a silent re-price would be distinguishable:

```
PoolManager.initialize(key, sqrt(tick 0))     -> returns 0
PoolManager.initialize(key, sqrt(tick 200))   -> REVERTS 0x7983c051   (PoolAlreadyInitialized)
slot0 tick afterwards                         -> still 0
```

`test_A3_3_positionManagerInitializePoolSwallowsTheFailure`:

```
PositionManager.initializePool(key, sqrt(tick 600))    -> returns 600   (positive control)
PositionManager.initializePool(key, sqrt(tick -600))   -> returns 8388607 = type(int24).max
slot0 tick afterwards                                  -> still 600
```

**The sibling chain's trap is real on Arc too.** `8388607` is outside the usable tick range
(`MAX_USABLE_TICK` is 887,200), so a pad that ignores the return value proceeds as if it had opened
the pool it did not open. The bytecode hinted at it first and weakly — `0x7983c051` is **present**
in the PoolManager's runtime code and **absent** from the PositionManager's, which is what a bare
`catch` looks like — but selector presence proves nothing in either direction (C-21), so it was
called.

**`ArgusV4Portal` calls `PoolManager.initialize` unconditionally and asserts the tick it returns.
There is no "if it already exists, use it" branch to get wrong.** Mutant M11 replaces it with
`initializePool` and is killed.

### Can an attacker inherit the launch an opening price it did not choose?

`test_A3_4_frontRunnerCanPreInitialiseThePredictedPool` reproduces the race: the token address is
CREATE2-predictable and every other field of the key is a Portal constant, so the attacker opens the
pool 4,000 ticks off the pad's price and the read-back confirms it took. **What then happens is a
revert, not an inheritance** — `PoolAlreadyInitialized`. The residual is **liveness, never safety.**

`test_L6_aBlindedSaltLoopStillCannotInheritAPool` pushes it further: with `StateView.getSlot0`
mocked to lie about the squatted pool — i.e. the salt loop blinded, which is the failure a stale or
wrong StateView would produce — the launch still reverts `0x7983c051`, the attacker's tick 12,000 is
untouched, and no token clone survives. *That test uses `vm.mockCall` and says so; it is the only
way to reach the second layer inside one transaction.*

### Can an attacker exhaust the salt tries? Priced.

`test_A3_4_priceOfOneGriefTry`, both on the same fork:

| | gas |
|---|---|
| **v4** `PoolManager.initialize` | **32,403** |
| **v3** `factory.createPool` | 4,599,721 |
| **v3** `pool.initialize` | 49,331 |
| **v3** total | **4,649,052** |
| ratio | **143×** |

**This is the finding that makes the v4 salt loop weaker than the v3 one, and it is a real
regression in the venue, not in this contract.** In v3 a griefer had to deploy a pool contract per
squat, so 64 of them — 297M gas — could never fit in a block. In v4 there is no contract.
`test_L4_griefingAllSixtyFourDeniesTheLaunch` squats all 64 candidates through the real Portal:
**2,052,539 gas total, 32,070 per squat, ~82,101 micro-USDC ≈ $0.082** at 40 gwei (Arc's gas token
*is* USDC, so this converts directly). The launch then reverts `LaunchGriefed`, and a different user
salt launches normally in the same block — the denial is per-sequence and has to be repurchased for
every attempt.

**Stated plainly rather than dressed up: `MAX_SALT_TRIES = 64` routes around an accident and prices
a nuisance. It does not defeat a funded same-block front-runner, and nothing in the contract claims
it does.** Raising it does not change that — the attacker pays ~32k per candidate and the launcher
pays ~8k, so the ratio favours the launcher four to one, but the *outcome* is asymmetric: the
griefer buys a denial for cents. The property that survives regardless is the one above: the launch
refuses rather than inheriting. Options that were considered and not taken are in §7.

## A4 — the two encodings the Portal depends on, proven by execution

Neither is verifiable by grep. `PositionInfo` is a `type … is uint256` whose field layout appears in
no ABI, and Permit2's storage behaviour is a property of deployed bytecode.

**`PositionInfo` layout** — `test_A4_positionInfoPacksTheRangeAtBits8And32`, three real mints:

```
minted (-4000, -400)      decoded (-4000, -400)     both bounds negative: sign extension exercised
minted (200, 887200)      decoded (200, 887200)     magnitudes that cannot be confused
minted (-887200, 400)     decoded (-887200, 400)    the launch shape, spanning zero
top 200 bits == bytes25(poolId) in all three
```

So `tickLower = int24(int256(info >> 8))`, `tickUpper = int24(int256(info >> 32))`, and the poolId in
`info` is **truncated to 25 bytes** — which is why `_verifyPosition` compares the full five-field key
and not that field.

**Permit2 on Arc stores `block.timestamp` for a zero expiration** —
`test_A4_permit2ZeroExpirationMeansNow`, on Arc's Permit2 (same address as 4663's, different
bytecode, it caches its chain id):

```
approve(token, POSM, 123, expiration = 0)
  -> amount 123, expiration 1788515894 == block.timestamp
approve(token, POSM, 0,   expiration = 0)
  -> amount 0                                  (a zero AMOUNT is a real disarm)
```

The Portal therefore **disarms by amount and never relies on the expiration argument meaning what it
reads like.** `test_L1_*` asserts both allowances are zero after every launch.

---

# 2. Every divergence from `ArgusPortal.sol`, with the v4 mechanic that forced it

`ArgusPortal` was read in full before any of this was written. What carries over carries over: no
owner, no pause, no upgrade, no fee switch; CREATE2 salt mining with `assert deployed == predicted`;
treasury and the locker's share as constructor immutables; the position minted straight to a locker
the Portal never owns; the launch bookkeeping and the events; the `Built` memory struct for the
stack; `_sqrtPriceX96FromFdv`'s Q128 form; `_alignToSpacing`; the residue burn to `DEAD`; no
`receive()`.

Each divergence below carries a natspec sentence in the contract naming the mechanic.

| # | Divergence | The v4 mechanic that forced it |
|---|---|---|
| **D-1** | The quote asset is the `0x3600` ERC-20 view, not native | `ArgusV4FeeLocker.bindPosition` refuses any pair that is not `{token, ArgusUnits.USDC}`. The locker is immutable and audited; the Portal is the thing that has to fit it. **The sibling RH pad quotes native and that decision does not travel.** |
| **D-2** | Orientation is not fixed, and the range flips sides with it | The quote is an ordinary address, so the token sorts either side. 40.2% of live USDC-paired v4 pools are the reversed case. Getting the sign backwards reverts `MaximumAmountExceeded`, measured in both directions. |
| **D-3** | The pool is opened through `PoolManager.initialize`, unconditionally, never `PositionManager.initializePool` | v4 has no pool contract, so existence is a state read; and the two entry points fail differently — one reverts `PoolAlreadyInitialized`, the other swallows it and returns `type(int24).max`. The returned tick is the read-back, where `ArgusPortal` needs two `slot0` reads. |
| **D-4** | The mint names LIQUIDITY, not amounts | `MINT_POSITION` takes liquidity and derives the amounts, so the curve math moved from Uniswap's side of the call to ours — `_liquidityForWholeSupply`. The payload is an opaque `bytes` action string, so the encoding cannot be typechecked and is verified only by execution. |
| **D-5** | Single-sidedness is enforced **four deep**, and the first draft of the note named the wrong layer as "the teeth" | `modifyLiquidities` returns void, so `ArgusPortal`'s `quoteUsed != 0` on reported amounts has no counterpart. See §5 — the mutation run corrected this claim. |
| **D-6** | Payment goes through Permit2 | The PositionManager settles a debt owed by a caller other than itself with `permit2.transferFrom`, so a contract mint needs an allowance on the token **and** inside Permit2. Both are armed for exactly the supply and disarmed **by amount** in the same transaction (A4). |
| **D-7** | The anti-grief loop is weaker and the numbers say so | Pool creation went from a 4.65M-gas contract deployment to a 32.4k-gas storage write: **143× cheaper to squat**. The loop is kept; its claim is downgraded to what it can support. |
| **D-8** | The Portal enforces what the immutable locker cannot | `V4_FEE_LOCKER_REMEDIATION.md` Task 4 reproduced four positions the locker admits and publishes `PositionBound` for. The locker is not being changed; the Portal is the only caller and the reversible place. `_verifyPosition`. |
| **D-9** | `Launch` has no `pool` field; `TokenCreated` carries a `poolId` | There is no pool address. Storing the PoolManager would decode cleanly and mean nothing (C-11). The `PoolId` is a pure function of the token plus four constants, so it is recomputed by `poolIdFor` rather than stored — one fewer SSTORE per launch. **An indexer built for the v3 line has to be taught this.** |
| **D-10** | `launch` is **not payable** and there is no swap callback | Dev buy is out of scope, and v4 swaps go through `PoolManager.unlock` rather than a per-pool callback, so `uniswapV3SwapCallback` has no counterpart at all. A payable entry point with nothing to spend the value on would be a balance this contract cannot move. |
| **D-11** | The supply ceiling is `type(int128).max` | v4 carries mint amounts in a `BalanceDelta` of two `int128`s. See §1 A2 boundary 3. |
| **D-12** | An explicit ratio guard in `_sqrtPriceX96FromFdv` | Not a v4 mechanic — a defect this work's own test found in the inherited arithmetic. §1 A2 boundary 2. |
| **D-13** | `HOOKS` asserted at construction **and** per launch | The locker refuses a hooked pool, so a Portal that could mint one could mint a position its own locker will not bind — a launch that dies *after* the supply has left. The constructor assertion is strong enough that a hooked Portal **does not compile** (§5, M5). |

### Gas, as a consequence of D-3

| | gas |
|---|---|
| `ArgusV4Portal.launch`, token is `currency0` | **1,061,741** |
| `ArgusV4Portal.launch`, token is `currency1` | **1,038,602** |
| `ArgusPortal.launch` on v3 (`AUDIT-MAINNET.md:729`) | 6,436,607 min / 6,505,775 avg |

**A v4 launch costs about a sixth of a v3 launch**, almost entirely because no pool contract is
deployed. The same fact is what makes the salt loop cheap to defeat (D-7): it cuts both ways and is
reported both ways.

---

# 3. The FDV margin table, both orientations

Measured off the **opened pool's own `slot0`**, recomputed independently — *not* read back from
`portal.launchFdv()`, which would be the same model checking itself. Supply 1e27, nine real launches
per orientation (`test_L2_fdvMargin_*`).

| target FDV (6dp) | opened FDV | margin (bps) | tickStart, token is `currency0` | tickStart, token is `currency1` |
|---|---|---|---|---|
| 1,000,000 | 996,710 | **−32** | −483,600 | 483,600 |
| 10,000,000 | 9,940,226 | **−59** | −460,600 | 460,600 |
| 100,000,000 | 99,134,231 | **−86** | −437,600 | 437,600 |
| 1,000,000,000 | 1,008,640,652 | **+86** | −414,400 | 414,400 |
| 2,500,000,000 | 2,480,744,058 | **−77** | −405,400 | 405,400 |
| 10,000,000,000 | 10,059,209,101 | **+59** | −391,400 | 391,400 |
| 100,000,000,000 | 100,320,850,137 | **+32** | −368,400 | 368,400 |
| 1,000,000,000,000 | 1,000,503,406,452 | **+5** | −345,400 | 345,400 |
| 100,000,000,000,000 | 99,511,507,935,324 | **−48** | −299,400 | 299,400 |
| | | **worst 86** | | |

**The two orientations are identical to the bps and mirrored to the tick.**

## The envelope, swept wide — and the instrument that was wrong first

Nine points is not an envelope. `test_U1_fdvEnvelopeAcrossTheWholeReachableRange` sweeps a
geometric grid, both orientations, **1,786 points**, using the Portal's own arithmetic.

**The first version of that test asserted a flat ±101 bps and went RED at 10,000 bps.** The cause was
not a pricing error: at an FDV of one 6-decimal unit, a 1% price step is a hundredth of a unit, so
the realised FDV rounds to 0 or 1 and the ratio is 100%. **The quantisation is in the target, not in
the price.** So the primary instrument is now the margin in **ticks**, which has no quantisation in
it and is exactly the quantity `_alignToSpacing` bounds.

```
worst |tick error| vs the unsnapped tick, 1,786 points   100     (bound: spacing/2 = 100)
worst |tick error| across a 728-point supply sweep        98
```

**Do not inherit the sibling's "±1%", and do not inherit "spacing/2 + 1" either.** The bound here is
**exactly `spacing/2` = 100 ticks = `1.0001^100 − 1` = 100.50 bps of price**, not `spacing/2 + 1`.
`getTickAtSqrtRatio` does floor, but a floor of at most one tick can only move the *input to the
snap* by one, and rounding to nearest absorbs it. The sweep reaches 100 and never exceeds it.

Worst |margin| in bps of FDV, by decade of the 6-decimal target:

| decade | worst bps | | decade | worst bps |
|---|---|---|---|---|
| 10^0 | **10000** | | 10^6 | 100 |
| 10^1 | **1000** | | 10^9 | 97 |
| 10^2 | 135 | | 10^12 | 97 |
| 10^3 | 98 | | 10^15 | 100 |
| 10^4 | 98 | | 10^19 | 99 |
| 10^5 | 97 | | across supply | 100 |

**The bps view holds at its stated bound from about 10^3 units ($0.001) upward.** Below that the
number is a property of the quote asset's own 6-decimal grid, not of this contract, and it is
reported rather than asserted. That distinction is the margin, not the score: a flat "±1%" would have
been true where it was tested and false at the bottom of the range.

---

# 4. The four decoy shapes, and the Portal refusing each

`V4_FEE_LOCKER_REMEDIATION.md` Task 4 reproduced four positions `bindPosition` **admits** and emits
`PositionBound` for. This work reproduces all four **at its own pin, with its own fixtures** — not
cited — and then refuses each. `test/fork/ArgusV4Portal.t.sol`, `V4PortalDecoyTest`, 6 tests.

Fixture: token below the quote asset (so it is `currency0`, curve above spot), real pool, real
locker clone, `startTick = -405400`.

| # | Shape | The locker | The Portal | Which guard |
|---|---|---|---|---|
| 1 | **one unit of liquidity** | **BOUND it.** `positionId` set, `PositionBound` emitted, liquidity `1` | `PositionLiquidityMismatch` | `_verifyPosition` (venue check) + the supply floor in `_mintCurve` for the live path |
| 2 | **another fee tier** — same pair, fee 500 / spacing 10. bound `0x5caac560…`, real `0x799aab02…` | **BOUND it.** The pair is right, and the pair is all it checks | `PositionPoolMismatch` | `_verifyPosition` vs **`poolIdFor(token)`**, rebuilt from constants |
| 3 | **range entirely below spot** — `[-409400, -405400]`, pure quote, none of the supply | **BOUND it** | `PositionRangeMismatch` | `_verifyPosition` orientation rule vs `tickStart`; and on the live path the quote ceiling refuses it first |
| 4 | **range straddling spot** — `[-406400, -404400]`, holds both assets | **BOUND it** | `PositionRangeMismatch` | same |
| — | **delivered to the wrong owner** (not one of the four) | n/a | `PositionNotDelivered` | `_verifyPosition` custody |
| — | **POSITIVE CONTROL: the intended shape** | bound | **passes** | — |

The control matters: without it, all four refusals could be a `Built` that nothing satisfies.

### Two things about how these are enforced, stated honestly

**`_verifyPosition` is anchored on facts that do not come from the mint parameters.** A check of the
minted position against the arguments used to mint it is satisfied by any bug that corrupts both,
which is most of them. So the anchors are the **token address** (the pool identity is a pure function
of it and four constants), the **FDV-derived `tickStart`**, and the two usable bounds. Only the
liquidity equality is against a number this contract computed, and the contract labels it as the
venue check it is.

**There is no minimum-liquidity CONSTANT anywhere.** The remediation report argues at length that a
hardcoded floor is a guess that will be wrong for some future launch and cannot be amended. The guard
that actually closes a dust lock is `tokenUsed >= supply - supply/1000` in `_mintCurve`, which has no
judgement in it — it compares the mint against the launch's own supply. Its headroom is measured in
§5.

**And the residual, said out loud rather than engineered around.** The Portal mints the position
itself, so **no argument to `launch` can produce a decoy** — only a change to the Portal's own code
can. That is what §5 covers. Against a *hostile Portal* none of this helps, and the remediation
report already reaches the same conclusion from the other direction: `PositionBound` is evidence
about a position, not about a launch.

---

# 5. Mutation results, including what stayed green

`node tools/v4-portal/mutate.mjs`. Each mutant breaks exactly one guard (three are compounds) and
names the test that must go red. **21 mutants: 16 KILLED, 4 SURVIVED, 1 NOT_APPLIED, 0 unexpected.**

### The harness was itself a dead instrument first, and it is now gated

An accidental run with `ARC_RPC_URL` unset reported **nineteen mutants KILLED**. Every fork suite had
died in `setUp()` before reaching a single assertion, and the harness could not tell that from a
guard firing — a "kill" is just a non-zero exit code. **A mutation score computed that way is
vacuous, and it would have looked like the strongest result in this report.**

`mutate.mjs` now runs every distinct test selector against the **unmutated** source first and refuses
to proceed unless all are green. Verified by its negative control: with `ARC_RPC_URL` unset it exits
**2**, prints `BASELINE FAILED: V4PortalLaunchTest is not green before any mutation. Refusing to
run.`, and emits **no results at all**. A second, quieter failure was fixed in the same pass —
`forge fmt` had reflowed two of the anchor strings, so M1 and M19 silently reported
`PATCH_DID_NOT_MATCH`; the harness distinguishes that from `NOT_APPLIED` and from a kill, which is
why it was visible.

The table below is from a clean run behind that gate.

| id | what it breaks | result | killed by |
|---|---|---|---|
| M1 | PoolKey currencies swapped | **KILLED** | `test_L1_launch_*` (all four) |
| M2 | range on the wrong side, both orientations | **KILLED** | `test_L1_launch_*` |
| M3 | range flipped, `currency0` branch only | **KILLED** | `test_L1_launch_tokenIsCurrency0` |
| M4 | range flipped, `currency1` branch only | **KILLED** | `test_L1_launch_tokenIsCurrency1` |
| M5 | `HOOKS` non-zero | **NOT_APPLIED** | *does not compile* — see below |
| M5b | `HOOKS` non-zero **and** the constructor check removed | **KILLED** | `test_L1_launch_*` |
| M6 | the quote leg's `amountMax` 0 → max | **SURVIVED** | *expected; see below* |
| M7 | the `quoteUsed != 0` delta receipt | **SURVIVED** | *expected; see below* |
| M20 | **compound:** wrong side **and** no ceiling | **KILLED** | `test_L1_launch_*` |
| M8 | the 0.1% supply floor | **SURVIVED** | *expected; see below* |
| M9 | `_verifyPosition` never called | **KILLED** | `test_L6_verifyPositionIsReachedAndItsAnswerIsUsed` ‡ |
| M10 | `_verifyPosition` compares poolId against itself | **SURVIVED** | *expected; redundant with M19's guard* |
| M11 | opens the pool via `initializePool` | **KILLED** | `test_L6_aBlindedSaltLoopStillCannotInheritAPool` ‡ |
| M12 | salt loop stops checking for existing pools | **KILLED** | all three `test_L4_*` |
| M13 | alignment floors instead of rounding | **KILLED** | `test_U2b_thePortalsOwnAlignmentRoundsToNearest` |
| M14 | the `mulDiv` ratio guard | **KILLED** | `test_L5_extremeFdvToSupplyRatioGivesTheNamedError` |
| M15 | supply ceiling back to `uint128` | **KILLED** | `test_L5_supplyAboveTheDeltaCeilingIsRefused` |
| M16 | the checked `uint128` liquidity cast | **KILLED** | `test_U2b_thePortalsLiquidityCastRevertsRatherThanTruncating` |
| M17 | liquidity forced to 1 (decoy 1, self-inflicted) | **KILLED** | `test_L1_launch_*` |
| M18 | **compound:** liquidity 1 **and** the floor removed | **KILLED** | `test_L1_launch_*` |
| M19 | the key's fee diverges from `POOL_FEE` | **KILLED** | `test_L1_launch_*` |

‡ **These two rows are killed only by a test using `vm.mockCall`, and that is a weaker row.** A guard
whose sole proof is a double the author wrote is worth less than one killed by a real launch. Both
tests say so in their own natspec. M9 proves the decoy screen is *reached and its answer acted on*
(there is no input that makes a correct mint come back wrong); M11 proves the second layer of the
anti-grief stack fires when the first is blinded (which cannot happen inside one transaction).

## The four that survived, and the one that would not compile

**M5 — NOT_APPLIED is the strongest possible outcome here, not a gap.** `if (HOOKS != address(0))
revert InvalidConfig()` in the constructor makes the constructor unconditionally revert when `HOOKS`
is non-zero, so solc raises error **1284** — "some immutables were read from but never assigned" —
and **a hooked Portal cannot be compiled, let alone deployed.** M5b removes that check too and is
killed by the per-launch check and the locker.

**M6 and M7 — the contract's own natspec was wrong and the mutation run corrected it.** D-5 used to
say the quote leg's zero `amountMax` *was* the enforcement, calling it "the teeth". Delete it and
every test stays green, because on a correctly-placed range **no quote is ever offered**, so the
ceiling has nothing to refuse. The same is true of the delta receipt. Measured by peeling the layers
with the range already on the wrong side:

| state | revert |
|---|---|
| wrong side, ceiling **intact** | `0x31e30ad0` `MaximumAmountExceeded` |
| wrong side, ceiling **removed** | `0xd81b2f2e` `AllowanceExpired` — **Permit2** |

So single-sidedness is enforced **four deep**: (1) the zero ceiling; (2) **the Portal arms a Permit2
allowance on the launched token and never on the quote asset**, so it cannot pay a quote leg even if
asked; (3) it is not payable, so no launch puts quote in it — though on Arc a stray `0x3600`
transfer credits a native balance with no code invoked, which is exactly why **nothing in this
contract asserts on an absolute balance** and why layer 4 is a delta; (4) the delta receipt itself.
Only the first two are reachable by a one-line mutation. **The contract's D-5 note was rewritten to say this.** A surviving
mutant here is depth a single-line mutation cannot see through — but that is a claim this report is
making *because* it measured the compound, not because it is a comfortable reading.

**M8 — the supply floor, and no input reaches it.** `test_L6_theSupplyFloorHasFourteenOrdersOfHeadroom`
measures the worst residue across a grid at **0 ppb of supply** against a **1,000,000 ppb** floor
— worst absolute residue in that grid, 3,509 wei out of 1e18; the largest absolute residue seen
anywhere in this work is 254,169,568 wei out of 1e27, which is **0.254 ppb**. **That test was wrong twice before it
was right**: v1 varied the supply at a fixed FDV and all nineteen points launched, tripping its own
"something must be refused" control; v2 reasoned the relative residue is bounded by
`1/sqrt(supply·fdv)` and swept pairs where that is 1% — those launched too, with residue **zero**,
because v4 rounds the amount a mint *owes* upward. So the floor guards a **code** defect, not a
parameter choice, and no input sweep can kill the mutant that deletes it. **M17 and M18 are the
compound that can**: M17 (liquidity forced to 1, floor intact) dies on the floor; M18 (both) reaches
`bindPosition` with a dust lock and dies on the pool-share assertion added to `test_L1_launch_*`.

**M10 — redundant, and the redundancy is the point.** `_openPool` already asserts
`b.poolId == poolIdFor(b.token)`, so by the time `_verifyPosition` runs the two anchors are provably
the same value and swapping them changes nothing. **M19 mutates the key construction itself and is
killed by that cross-check.** Both checks are one `keccak256` each; neither is being removed.

---

# 6. Seams left open, each in one place

| Seam | Where it is, and what it costs to close |
|---|---|
| **Dev buy** | `launch` is **not payable** and there is no callback. Closing it needs an `unlockCallback` on this contract (v4 swaps go through `PoolManager.unlock`, not a per-pool callback, so `uniswapV3SwapCallback` does not port at all), a `devBuyMaxBps` immutable, and a bond-tick price limit. **`devBuyMaxBps` is deliberately absent rather than present and unused.** `unlockCallback` is on the forbidden-name list in `test_U3_noEscapeHatchByAnyName` precisely so that adding it is a decision rather than a diff. |
| **The tax token** | `IArgusV4LaunchToken` is the whole surface — one `initialize`, eight arguments. **`ArgusTaxToken` does not satisfy it today, and that is a finding rather than an omission:** its `setMainPool(address)` wants a v3 pool ADDRESS and v4 has no pool contract to name. Wiring the tax line onto v4 needs a decision about what `mainPool` becomes — a `PoolId`, a hook, or nothing — which is a product question. `extraExempt` is already carried and already contains the one address a v4 launch must exempt: the locker, which receives the token side of LP fees straight out of the PoolManager. |
| **Graduation / bonding** | No `tickBond`, no `bonded`, no `bond()`. Closing it is: a `bondFdvUsdc6` in `V4LaunchParams`, a second `int24` in `Launch` (there is room in the packed slot — `creator` + `tickStart` + `bool` is 24 of 32 bytes), the ordering assertion `ArgusPortal._openPool` already carries (`tickBond > tickStart` when the token is `currency0`, **below** when it is `currency1`), and a `slot0` read — which on v4 is `stateView.getSlot0(poolIdFor(token))`, not a pool `slot0()`. |
| **Creator fee routing** | **Already whole, and already elsewhere.** `ArgusV4FeeLocker` splits the quote side between `treasury` and `creator` at `lockerTreasuryBps`; this Portal only chooses the two addresses and passes the split through. `test_L1_theCurveIsTradeableAndTheLockerCollects` drives it end to end: a 20 USDC buy pays 199,999 units of fee, split 59,999 / 140,000 native-18 at 3,000 bps. |
| **Front end** | Two reads, both already public: `predictToken(creator, salt)` runs the same grind as the launch, and `poolIdFor(token)` answers for a token that has not launched yet. `launchFdv(token)` is the post-launch read. **A UI must be told about D-9** — `TokenCreated` carries a `poolId`, not a pool address, and a v3-era indexer will not decode it. |
| **Deployment** | No script. `DeployArgusInfra.s.sol` deploys the v3 line; a v4 deployment needs the two impls plus the three v4 singleton addresses and the treasury. Deliberately not written — nothing here should be deployable by accident. |

---

# 7. What could not be measured, named as unmeasured

1. **The launched ERC-20 is a test double.** `ArgusV4LaunchTokenMock` is a plain, honest,
   fixed-supply clone target. Every other actor in every test is live Arc mainnet state. **A token
   that returns `false` from `transfer`, takes a fee on transfer, reverts in `balanceOf`, or
   re-enters is NOT covered by anything here.** The Portal uses `SafeERC20.forceApprove` and
   `safeTransfer` and takes balance deltas rather than trusting return values, but that is a design
   choice, not a measurement. This is the largest gap in the report and it is a direct consequence
   of the tax token being out of scope.

2. **The Portal has never been deployed.** No mainnet address, no testnet address, no CREATE2
   deployment. Every result is from a fork.

3. **`_verifyPosition` and the salt loop's second layer are proven with `vm.mockCall`.** §5 marks
   both rows. What is proven is that the guards are reached and their answers used; what is *not*
   proven is that the venue can produce the states the mocks describe.

4. **The census is an off-chain sweep and cannot be re-run inside a fork test.** One row of it is
   re-verified on chain (`test_A3_1_theChosenShapeExistsOnChainAndIsInitialized`), so a sweep that
   had drifted would be caught, but the counts themselves — 270 / 97 / 24 / 39 — rest on 1,723
   `eth_getLogs` calls made from this session. 68 of 69 initially-failed windows succeeded on retry;
   the 69th was past the head. **If any window silently returned an empty result rather than an
   error, the counts are floors, not exact values.**

5. **No v4 fee-tier or hook policy is asserted beyond the launch's own.** The Portal fixes
   `(10000, 200, hooks 0)`. Whether that remains the right shape as Arc's v4 usage grows is a market
   question and the constants are immutable — a different shape means a different Portal.

6. **The 143× grief-cost ratio is a gas comparison, not an economic model.** It does not account for
   block space competition, mempool visibility on Arc, or whether a griefer can reliably front-run at
   all on this chain's sequencer. **Arc's transaction ordering was not measured.** The conclusion
   that survives without it is the safety one — the launch refuses rather than inherits — not the
   liveness one.

7. **Mitigations for the grief that were considered and rejected, none of them measured.** Mixing
   `block.prevrandao` into the salt (a same-block front-runner already knows it); raising
   `MAX_SALT_TRIES` (moves both costs, changes no outcome); commit-reveal (heavy, and out of scope).
   **None was implemented and none was tested. Recorded so the next reader does not re-derive them.**

8. **The `_verifyPosition` liquidity equality is a venue check with no independent anchor.** §4 says
   so; there is no fact outside the Portal's own computation to compare it against, and inventing one
   would mean a constant.

9. **Nothing here measures the locker's behaviour after a launch beyond one harvest.**
   `test_L1_theCurveIsTradeableAndTheLockerCollects` does one buy and one `collect`. The locker's own
   suite covers the rest; this report does not re-derive it.

---

## Correction log

Four claims in this work were wrong before they were right, and each was caught by a control rather
than by review:

| Claim | How it failed | Outcome |
|---|---|---|
| "the `mulDiv` panic is unreachable from `launch`'s bounds" | 253 of 2,379 legal pairs reached it | **one line added to `_sqrtPriceX96FromFdv`** |
| "the supply ceiling is `type(uint128).max`" | the positive control at the boundary died on v4's `SafeCastOverflow` | **bound moved to `type(int128).max`** |
| "the quote leg's zero `amountMax` is the enforcement" (D-5) | M6 survived; the compound M20 showed Permit2 underneath | **D-5 rewritten as four layers** |
| "the FDV margin is ±101 bps across the range" | 10,000 bps at the bottom of the range | **primary instrument changed to ticks; bps reported per decade** |
| the mutation harness's own results | a run with no RPC reported **19 kills** from suites that never reached an assertion | **baseline gate added; verified by its own negative control** |

A fifth was an instrument, not the contract: `test_U2_liquidityOverflowBoundaryIsMappedNotAssumed`
first reported the checked cast unreachable because its sweep stopped four orders of magnitude short.

