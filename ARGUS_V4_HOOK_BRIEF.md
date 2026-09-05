# Argus V4 Hook — build brief

**Arc mainnet, chain 5042.** Move new Argus launches off the V3 transfer tax and onto
a Uniswap V4 hook, so the fee is taken at the pool instead of inside the token.

Everything marked **[verified]** was read off Arc directly on 2026-09-04 via
`rpc.arc-scan.org`. Everything marked **[unverified]** is inference — check it before
building on it.

Reference implementation: **Pons V2** (`docs.ponsfamily.com/v2`) — but that is
Robinhood Chain 4663, not Arc.

---

## Why move

Argus takes a 3% buy/sell tax in the token, inside `_update`. On a V3 pool that code
runs *inside* `pool.swap()` with the pool's reentrancy lock held, so the token cannot
convert to USDC there. That forces a separate `swapBack()` crank, and the crank is
where all four problems come from:

- A keeper that stops sweeping silently withholds creator fees. This happened in
  production and was found only when a creator complained.
- Every sweep is a market sell into the token's own pool. One pass sold 7.5M tokens.
- **~1.5% of gross tax leaks** before the split: a 0.5% crank bounty, plus the 1% pool
  fee on the sale itself.
- A transfer tax makes third-party scanners flag the token — Excess Debit, Mutable
  Fees, Trading Toggle.

A hook is called *by* the PoolManager during the swap, so it can take a fee with no
transfer tax, no separate transaction, and no route that avoids it.

---

## What is already on Arc  **[verified]**

| Role | Address | Note |
|---|---|---|
| PoolManager | `0x8366a39CC670B4001A1121B8F6A443A643e40951` | 24,009 b singleton |
| UniversalRouter | `0x4fca4a51ab4f23a7447b3284fbd7d73289a89fb1` | `poolManager()` returns the singleton |
| Router in real use | `0x919c548ea8a779e0e551ef35f6aba65565b140a7` | what live swaps actually went through |
| Live hook A | `0x11E652f7538f25228644C89Ceff69c34Dfb6e8cC` | takes deltas on both sides |
| Live hook B | `0x9480F26F67329aF712F31C4DF4a5f9B6A92a4880` | on a dynamic-fee pool |

The PoolManager is **stock V4** and carries the full hook machinery — `HookAddressNotValid`,
`InvalidHookResponse`, `HookCallFailed`, `CurrencyNotSettled`, and critically
`HookDeltaExceedsSwapAmount`, which is the guard on `afterSwapReturnsDelta`. That is the
callback a fee-taking hook needs.

Not theoretical: **7 of the 16 pools created in the last 2.2 days use a hook**, and one
was created with fee field `8388608` = `0x800000`, V4's `DYNAMIC_FEE_FLAG`. **Dynamic
fees work on Arc too** — a rate that starts high at launch and tapers, which V3 cannot
express at all.

---

## Shape of the hook

One **singleton** hook serving every launch, not one per token. Permissions are encoded
in the low 14 bits of the hook's own address, so **the address must be mined**:

```
Argus hook target      0x____...____2044
                       |
  bit 13  beforeInitialize        gate pool registration
  bit  6  afterSwap               take the fee
  bit  2  afterSwapReturnsDelta   ...as a real delta

Pons (Robinhood)  0x2044   identical set — proven shape
Arc hook A        0x28cc   superset, also beforeSwap
Arc hook B        0x0880   beforeAddLiquidity + beforeSwap
```

Three moving parts:

1. **The hook** — validates the pool on `beforeInitialize`; on `afterSwap` takes
   protocol fee + creator tax as a delta and records it against the pool. No transfer
   tax, no trading gate, no custody between transactions.
2. **A fee escrow** — balances accrue per recipient, withdrawn on demand.
3. **A sweep** — converts token-denominated fees to USDC, price-capped, deferring
   rather than forcing a bad fill.

---

## Three things that will bite

**1. The fee is not always USDC.**
`afterSwapReturnsDelta` takes its cut on the **unspecified** currency, which flips with
swap direction. One direction lands in the launch token. Pons hit this and says so
outright: *"depending on which way a swap goes, the fee collected can land in the launch
token rather than the pairing asset."* **A sweep is still needed — roughly half the
volume, not none.**

**2. Claim, never push.**
Pons's reasoning, and it is right: *"if payouts were pushed automatically, a single
recipient whose wallet could not accept a transfer would be able to jam fee distribution
for everyone else."* Escrow the balance and let them withdraw.

**3. Mine the address, and cap the conversion.**
A hook whose address lacks the permission bits is rejected at `initialize`, not at
deploy — so the failure lands late. And an uncapped sweep recreates the exact sell
pressure this migration exists to remove.

---

## What already exists to reuse

- `ArgusTaxProcessor` parks the creator's slice in `claimable` and exposes a
  permissionless `claim(address)` that can only ever pay its named account. **That is
  the escrow**, built and tested (465 tests passing).
- Down-only `reduceTaxes` already guarantees a rate can never be raised after launch —
  the same promise Pons makes.
- The Portal already grinds CREATE2 salts for a vanity address prefix. **Retarget that
  grind at the permission bits.**
- `tools/sweep.mjs` already simulates before sending and refuses calls not worth their
  gas.

---

## Scope: this brief is the fee mechanism, not the integration

**Read this before estimating.** Everything above concerns the hook — how a fee is
taken. That is roughly a third of moving Argus to V4. The rest is not designed here and
is mostly frontend and indexer work:

| Area | Today (V3) | On V4 | Status |
|---|---|---|---|
| Fee mechanism | transfer tax + `swapBack()` crank | hook, `afterSwapReturnsDelta` | **this brief** |
| Pool creation + LP mint | `IUniswapV3Factory` + NFT position | PositionManager, `modifyLiquidities` | **not started** — PositionManager not even located on Arc |
| Trading path | `exactInputSingle` on SwapRouter02 | UniversalRouter + Permit2 + encoded `PoolKey` | not started |
| Reading pool state | `slot0()` on a pool address — **14 files** | `extsload` / StateView, keyed by `bytes32` pool id | not started |
| Price series + charts | replays `Swap` logs from a pool address | `Swap` emitted by the singleton, keyed by pool id | not started |
| Keeper (`sweep.mjs`) | targets V3 pools | new sweep against the escrow | partial reuse |

The structural change underneath all of that: **a V4 pool is not a contract.** There is
no address to point at, no `slot0()` to call, no per-pool log source. A pool is a
`bytes32` id derived from its `PoolKey`, and everything lives in the singleton.
**16 files** in `ark-web` currently pass a pool address around; every one of them changes
shape.

None of this is hard. It is just considerably more than the hook, and the hook is the
part that looks like the whole job from the outside.

---

## Open, before committing

- **[unverified]** No V4 **PositionManager**, **Permit2** or **StateView** found on Arc
  yet. Liquidity provisioning is unmapped — find these first, since a launchpad has to
  mint the position.
- **[unverified]** `0xd53fd70ce3ed2f552e9e822d95a80fec15454044`, 4,135 b of V4 periphery
  seen in a live swap, is unidentified. Could be a hook.
- **[unverified] — the actual decision.** Volume. In 13 hours, all of V4 on Arc did
  **200 swaps across 13 pools**; two Argus V3 tokens alone did **681**. V4 is real but
  quiet. A better fee on less volume is worse.
