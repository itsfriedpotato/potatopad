# Porting the pad to up. (Slipstream)

The launchpad now has a second venue. Alongside the Uniswap V3 pad it can launch
into **up.**, a ve(3,3) DEX on the same chain (Robinhood, 4663) whose
concentrated-liquidity engine is **Slipstream** — Velodrome's fork of Uniswap V3.

Launches on up. are branded **higher.fm**. Launches on Uniswap stay **potato.fm**.
One codebase, one deployment, two products.

This document is the reasoning behind the port: what actually differs between the
two AMMs, which of those differences can hurt you silently, and what was decided
about each. It is not a changelog.

---

## 1. up. is not a Uniswap redeploy

up.'s docs describe a ve(3,3) exchange with two AMMs side by side: v2 pools
(volatile and stable, Velodrome-style) and v3 concentrated-liquidity pools. The v3
side is Slipstream, and the pad uses only that.

Everything that makes the pad work is still there — a pool per pair, ticks,
`feeGrowthGlobal` accumulating continuously, an ERC-721 position manager, a
`uniswapV3SwapCallback`. What changed is small in count and sharp in consequence.

### Pools are keyed by tick spacing, not fee

This is the difference that governs every other decision.

On Uniswap a pool is `(token0, token1, fee)` and the fee tier implies a tick
spacing. On Slipstream a pool is `(token0, token1, tickSpacing)` and the spacing
implies a fee, through a table on the factory (`tickSpacingToFee`) that is a
property of the deployment rather than of the protocol.

up.'s live table:

| tick spacing | fee | |
|---|---|---|
| 1 | 0.01% | pegged assets |
| 10, 50, 100 | 0.05% | correlated |
| 60, 200 | 0.3% | established volatile |
| **2000** | **1%** | **new listings and thin markets** |

The pad launches at 1%, so **`TICK_SPACING = 2000`**.

The trap is that Uniswap's tick spacing for its 1% tier is **200**, and 200 exists
on up. as the **0.3%** tier. Copying the constant across compiles, deploys, opens
pools, trades correctly, and quietly earns 70% less forever. Nothing reverts and
nothing looks wrong.

**Spacing sets the fee a pool is BORN with, not the fee it keeps.** This is the
correction that matters most, and it was only found by decoding a real up. trade.
`tickSpacingToFee` is a creation default; up.'s `swapFeeManager`
(`0x0eEA30aBa3f07abFA20E4b544F55e0f917d9DFd8`) can retune any individual pool
afterward. Surveying all of up.'s live pools (124 at the time of this survey; the
count grows, so re-run it rather than trusting the absolute numbers):

| spacing | fees actually in force |
|---|---|
| 200 | 3000 (22 pools), **10000 (14 pools)**, 9500 (1 pool) |
| 60 | 3000 (17), 1000 (5), 500 (1) |
| 10 | 500 (5), 300 (1) |
| **2000** | **10000 — all 53 pools** |

So 2000 is the right choice and is uniformly 1% today, but a pad pool's fee is
not ours. up. can change it, bounded by the fee module's own `MAX_FEE` of 3%
(the factory separately guards at 10%, but the deployed module is stricter).
Never derive a rate from spacing anywhere; read `getSwapFee(pool)`. Section 7
covers the mechanism and what was done about it.

Because that failure is invisible, `HigherCurvePad`'s constructor asserts it:

```solidity
if (v3Factory_.tickSpacingToFee(TICK_SPACING) != POOL_FEE) revert WrongFeeTier();
```

The deploy script checks the same thing before spending gas, so the failure is a
sentence rather than a revert. `test/curvepad.up.test.ts` asserts both that 2000
is 1% and that 200 is not, against the live factory.

### The coarse grid moves the curve's bands

Tick bounds snap to multiples of the spacing. Going from 200 to 2000 makes the
price grid 10x coarser: available bounds sit ~22% apart instead of ~2%.

The pad's bands move accordingly. At the live targets (open 1.3 ETH, bond 23 ETH):

| | Uniswap (200) | up. (2000) | |
|---|---|---|---|
| open FDV | 1.3025 ETH | **1.383 ETH** | +6.2% |
| bond FDV | 23.200 ETH | **22.740 ETH** | -2.0% |
| tickFloor | -204600 | -204000 | |
| tickCeil | -175800 | -176000 | |

Those up. figures are not a rounding choice, they are the nearest grid points. The
neighbours are 1.132 / 27.77 ETH, so no retargeting lands closer. Anyone wanting
different economics has to accept a different grid point, not tune toward the old
number.

The pad already reports `actualStartFdv` / `actualTopFdv` computed from the
snapped ticks, and the frontend reads those, so nothing displays the target as
though it were real. The deploy script prints both and labels which is which.

### `slot0` lost a field, `ticks` gained two

```
Uniswap  slot0() -> (sqrtPriceX96, tick, obsIndex, obsCard, obsCardNext, feeProtocol, unlocked)   7
up.      slot0() -> (sqrtPriceX96, tick, obsIndex, obsCard, obsCardNext,             unlocked)   6
```

```
Uniswap  ticks() -> (liquidityGross, liquidityNet,                    feeGrowthOutside0, feeGrowthOutside1, ...)   8
up.      ticks() -> (liquidityGross, liquidityNet, stakedLiquidityNet, feeGrowthOutside0, feeGrowthOutside1, rewardGrowthOutside, ...)  10
```

`slot0` is safe: a wrong-arity decode reverts, loudly, immediately.

`ticks` is the dangerous one, and it is worth being precise about why. The two
fee-growth fields move from indices 2,3 to **3,4**. Get the arity right and the
indices wrong and nothing reverts — the reads return liquidity where fee growth is
expected and misprice every holder's rewards silently, with no error and no event.

Both reads are isolated in `libraries/SlipstreamPoolReader.sol` and reached
through virtual hooks on `PotatoRewardToken`:

```solidity
function _poolCurrentTick() internal view virtual returns (int24);
function _poolFeeGrowthOutside(int24) internal view virtual returns (uint256, uint256);
```

The fee-growth *derivation* — global minus below minus above, wrapping by design —
is inherited untouched by both venues. Only the decodes are restated. That is
deliberate: the derivation is the part that is hard to get right, and it should
exist once.

**The mutation test that initially proved nothing.** Reading indices 4,5 instead
of 3,4 passed the entire original suite. The reason is geometric: the curve
position spans `[tickFloor, maxTick]`, the price starts at the inner bound and
only moves outward, so `feeGrowthOutside` at both bounds stays at 0 for the life
of the position and `feeGrowthInside == feeGrowthGlobal` no matter which slot is
read. `test/slipstream.decode.test.ts` now asserts that invariant directly, in
both token orientations, through an adversarial pump-and-dump.

Which means the pad's own geometry cannot discriminate the decode, so the guard
had to come from somewhere else: the suite mints a **narrow two-sided position**
in a pad pool through up.'s NPM, trades across its bounds so `feeGrowthOutside` is
definitely non-zero, and asserts the reader returns exactly words 3 and 4 of a raw
`eth_call`. That guard is independent of pad geometry and stays valid if the
bands ever change.

One nuance worth keeping: reading Slipstream's 10-field `ticks` with Uniswap's
8-field ABI does **not** reliably revert. A static tuple decode only requires
returndata to be at least the wanted size, so on a pristine bound it succeeds and
returns matching zeros. It reverts only once a tick has been crossed or carries
real fee growth. So the "loud failure" intuition is wrong exactly when the values
are still boring, which is exactly when a test would be written.

### Pool creation is one call, and still reverts on collision

```solidity
// Uniswap: create, then initialize.
pool = factory.createPool(token, weth, POOL_FEE);
if (IUniswapV3Pool(pool).slot0().sqrtPriceX96 == 0) pool.initialize(sqrtPrice);

// up.: both at once.
pool = factory.createPool(token, weth, TICK_SPACING, sqrtPrice);
```

Slipstream's `createPool` reverts when the pool already exists, exactly as
Uniswap's does. So a launch front-run onto the pad's predicted CREATE2 address
still reverts rather than opening a curve at a price the pad did not choose. The
behaviour is preserved; only the shape collapsed.

### Swap fees are dynamic

up. pools hardcode no fee. Every swap asks the factory's fee module for the
current rate, bounded `base <= live <= cap`, and the factory falls back to the
listed rate if the module misbehaves.

Nothing on-chain in the pad depends on the fee being constant. **Off-chain code
must not either.** Any figure computed from a flat 1% is wrong on this venue; the
quoter is the only honest source. The frontend's trade widget quotes on both
venues, so this is already true, but it is the kind of assumption that creeps back
in through a "just estimate it" shortcut.

---

## 2. What was deliberately NOT forked

| | why |
|---|---|
| `PotatoFeeLocker` | Its only position-manager calls are `positions` and `collect`. `collect` is byte-identical on Slipstream, and `positions` keeps the same 12-field shape with `tickSpacing` sitting where Uniswap has `fee` — a field the locker skips. Reusing the audited locker beats forking it to change nothing. |
| `PotatoToken` | Never reads pool state. Fully venue-agnostic. |
| `PoorRegistry` | Tiers are a property of a wallet, not of a venue. The up. pad can and normally should reuse the existing registry. |
| `TickMath` | Bounds are unchanged. |
| The direct pad | `config.ts` has marked it read-only since the curve pad took over. Porting dead code adds surface for nothing. |

---

## 3. Three things checked on-chain before writing any Solidity

Each of these would have changed the port's shape. All three came back favourable,
and all three are worth re-checking if up. changes.

**Does an unstaked position keep its fees?** Yes, today.
`pool.gauge() == address(0)` and `pool.unstakedFee() == 0` for pad pools, so the
locked position keeps 100% of what it earns. This matters enormously: the escape
hatch is *not* available, because staking a position in a gauge forwards **all**
its fees to up. voters and pays UP emissions instead, which would gut the locker
entirely.

The residual risk is real and unguarded: `defaultUnstakedFee` is 100000 (10%), and
if a gauge is ever created for a pad pool, up. can start diverting that share of
an unstaked position's fees to voters. There is no on-chain protection against it.
The deploy script prints a warning; the fork suite asserts the current state.
**Watch it.**

**Does GeckoTerminal index up.?** Yes, as dex id `up-v3`. Charts and Dexscreener
links keep working for new launches, which would otherwise have been a silent
product regression discovered after shipping.

**Does up. already have a launchpad?** No. The example token that prompted this
work (ONLYUP, `0xd65E…6EA9`) was deployed by an EOA and its pool created by hand.
That is the gap higher.fm fills.

---

## 4. Frontend: a venue axis, not a second chain

The structural constraint: `configFor` resolves chains by `chain.id`, so a second
`CHAINS` entry for 4663 would be unreachable. Both venues live on one chain and
must coexist.

So venue rides on the **pad**, following the same path `kind: "curve" | "direct"`
already takes:

```
token -> the pad that launched it -> pad.dex -> VenueConfig
```

`PadDeployment.dex` defaults to `"univ3"`. That default is what keeps all ten
legacy pads and every token they launched resolving, charting and trading with no
edit at all. Only the primary curve pad's venue is configurable
(`NEXT_PUBLIC_CURVE_PAD_DEX_ROBINHOOD`), and flipping it changes where *new*
launches go and nothing else.

`VenueConfig` carries what the two venues disagree about: the pool key
(fee vs tick spacing), the factory/NPM/router/quoter, whether the router's struct
has a deadline, the GeckoTerminal dex id, the external trade link, and the brand.

Two consequences worth calling out:

- **`POOL_FEE_TIER` is now Uniswap-only.** It stays for the paths not yet
  converted, with a comment saying so. Venue-aware code reads `VenueConfig.poolKey`.
- **The routers are different generations.** Uniswap here is SwapRouter02, whose
  `exactInputSingle` struct has no deadline, so swaps wrap in
  `multicall(deadline, [...])`. up. ships the original SwapRouter, which takes
  `deadline` inside the struct and needs no wrapper. The sell path's
  swap-then-unwrap shape is the same on both; only the multicall signature differs.
- **Never fall back to the Uniswap link for an up. token.** That pool does not
  exist on Uniswap, so the link would 404 on a token that trades perfectly well.
  An unknown venue hides the link instead.

---

## 5. Testing: against the live deployment, not a mock

`test/curvepad.up.test.ts` runs against a **fork of Robinhood Chain** and the real
deployed contracts:

```
FORK_URL=https://rpc.mainnet.chain.robinhood.com npx hardhat test test/curvepad.up.test.ts
```

Without `FORK_URL` the suite **skips** rather than passing. A green run that never
touched Slipstream would be worse than no run at all.

The whole risk surface of this port is ABI compatibility with one specific
deployed `CLPool` implementation (`0x1172…9dc3`). A hand-written mock would
reproduce our assumptions about that implementation rather than test them — and
the `ticks()` index shift is exactly the bug such a mock would hide, because it
would be written from the same misunderstanding.

**Run the fork suites one file at a time.** The public Robinhood RPC is not an
archive node. A short run is fine, but running every suite in one `hardhat test`
invocation outlives the node's pruning window and dies mid-run with
`metadata is not found, <block>` from `eth_getStorageAt`. That is infrastructure,
not a test failure. Per-file runs take ~15s each and complete cleanly:

```
for t in slipstream.decode curvepad.up curvepad.up.adversarial curvepad.parity; do
  FORK_URL=... npx hardhat test test/$t.test.ts
done
```

Relatedly, do **not** set `FORK_URL` when running the Uniswap-side suites. They
stand up their own local Uniswap, and doing that on top of a fork makes the
CREATE2 salt-exhaustion test (`potatopad.test.ts`) fail on address collisions that
cannot happen on a clean chain. Without `FORK_URL` the whole non-fork suite is
green and every fork suite skips.

Three gotchas that cost real debugging time, recorded so they do not cost it twice:

- **Slipstream's TransferHelper masks custom errors.** When `PotatoToken` rejects
  an over-cap transfer during the anti-snipe window, the revert surfaces as the
  bare string `'TF'`, not `MaxWalletExceeded`. A confusing `'TF'` on a fresh launch
  is almost always the anti-snipe cap; mine past the window.
- **A single-sided pool's active `liquidity()` is legitimately 0** for one of the
  two token orientations, because the position opens exactly at an exclusive
  bound. Assert the pool's token balances instead.
- **Two different caps look alike and are not.** The anti-snipe cap is 2% of
  supply and expires after the launch window; Give-the-Poor's default-tier cap is
  1% and is permanent. Mining past the anti-snipe window does not lift the poor
  cap, and at a ~1.38 ETH opening FDV that 1% is roughly 0.014 ETH before price
  impact, so poor-mode test buys have to be very small.

---

## 6. Deploying

```
npx hardhat run scripts/deploy-higher.ts --network robinhoodMainnet
```

The script refuses to run anywhere but chain 4663: up. exists only there, and
there is no Slipstream source to stand a local stack up the way `deploy-univ3.ts`
does for Uniswap. It pre-flights the spacing/fee mapping, warns about
`defaultUnstakedFee`, prints target **and** actual FDVs, writes a deployment JSON,
and self-verifies on Blockscout.

To send new launches to up. afterwards:

1. Move the current Uniswap curve pad into `legacyPads` with `dex: "univ3"`, so
   its tokens keep resolving. **Do this first.**
2. Point `NEXT_PUBLIC_CURVE_PAD_ADDRESS_ROBINHOOD` at the new pad and set
   `NEXT_PUBLIC_CURVE_PAD_DEX_ROBINHOOD=slipstream`.
3. Update `curvePadStartBlock` in `web/lib/config.ts` to the printed deploy block.

Step 1 before step 2. Reversing them makes every existing curve token unresolvable
for as long as the window lasts.

---

## 7. Revenue: what up. controls, and what we control

The pad's headline revenue is the pool's 1% swap fee, captured by owning the
locked LP. **That rate is not ours.** up.'s `CustomSwapFeeModule` lets its
`swapFeeManager` override any single pool:

```solidity
getFee(pool) = customFee[pool] == 420  ? 0                              // zero sentinel
             : customFee[pool] != 0    ? customFee[pool]                // explicit override
             :                           tickSpacingToFee(tickSpacing)  // default: 1% at 2000
```

Read carefully, that is less alarming than it sounds:

- **Unset is the default.** A new pad pool gets 1% with nobody doing anything.
- Changing it is a **deliberate per-pool call** by `swapFeeManager`, which is a
  **contract** (multisig/timelock), not an EOA.
- The module caps itself at `MAX_FEE = 30000` (**3%**), tighter than the factory's
  own 10% guard.
- History across 152 pools: 27 carry an override, **15 raised, 7 lowered, 0 ever
  zeroed**. The lever mostly gets used to help pools.

So the exposure is real but bounded, and the same lever can raise our fee.

### HigherFeeRouter: a line up. cannot reach

`contracts/contracts/HigherFeeRouter.sol` takes higher.fm's own fee on the
**input** side of a buy, in ETH, before up.'s contracts are touched, then forwards
the remainder into up.'s router and up.'s pool.

Why not up.'s own hooks: `unwrapWETH9WithFee` and `sweepTokenWithFee` both
hard-require `feeBips <= 100`, capping at 1% with no configurability, and on a buy
the latter takes the fee **in the launched token**, leaving the treasury holding an
illiquid memecoin it would have to sell back into the pool it is meant to support.

Properties that matter:

- **The market is not forked.** No liquidity is held or split. Every swap still
  executes against up.'s pool through up.'s router, so routing, aggregator flow,
  the up. interface and `up-v3` indexing all see one market with one depth. The
  fork suite asserts the pool's price moves and the locked LP's fee growth rises
  on a routed buy.
- **No custody.** `recipient` passes straight through, so the pool pays the buyer
  and the contract never holds the token or any ETH.
- **Bounded by a constant.** `MAX_FEE_BPS = 300` is not settable, so the owner key
  cannot raise the fee past 3% and a buyer can verify the worst case from source.
- **Optional and reversible.** Setting the fee to 0 makes it a pure pass-through,
  and leaving `NEXT_PUBLIC_BUY_FEE_ROUTER_ROBINHOOD` unset routes buys directly to
  up. with no fee at all.

### The bug an independent audit caught

The first version of this contract **confiscated a buyer's unspent ETH.**

up.'s router fills an exact-input swap only as far as the pool's in-range
liquidity allows, and returns the remainder to the caller. `buy()` took the whole
`msg.value`, forwarded the post-fee part, and never looked at what came back. On a
partial fill the leftover sat here unaccounted: `totalParkedFees` was untouched,
so `sweepStuckEth` would move it to the treasury as though it were revenue, and
`Bought` logged the gross input so no indexer could see the difference. Calling
up.'s router directly refunds the caller, which made routing through this contract
strictly worse than not using it.

Measured on a live fork: a 5 ETH buy into a band that could absorb 1.12 ETH cost
the buyer all 5.

Two things changed. The unspent amount is now refunded to the buyer, and the fee
is charged on what actually **traded** rather than on what was offered, because
billing the gross on a partial fill silently inflates the rate (1% of an untraded
5 ETH against a 1 ETH fill is a 5% fee on the real trade). The event now carries
`ethSpent`, `feePaid` and `refunded`, with `ethIn == ethSpent + feePaid +
refunded` as the identity the accounting rests on.

Worth stating plainly: this was found by an adversarial auditor with fresh eyes,
after two careful self-review passes had already been done on the same file and
missed it.

### The one integration trap

The fee comes off the input **before** the swap, so `amountOutMinimum` must be
quoted against the post-fee amount. Quote the gross figure and you produce a
minimum the swap can never reach, and **every buy reverts**. `previewFee(ethIn)`
returns the exact split the contract will use; the frontend quotes against its
`swapIn`, and the fork suite asserts both directions of this explicitly.

### Sells are asymmetric, on purpose

Sells keep using up.'s `unwrapWETH9WithFee`, which is capped at 1% but needs no
extra contract and no new token approval. Moving sells to our own router would
change the approval target and force every existing holder to re-approve, which is
a real UX cost for a fee ceiling we are not currently hitting.
