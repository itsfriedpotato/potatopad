# Adding a chain

PotatoPad runs on any EVM chain that has a **Uniswap V3 deployment** (factory +
NonfungiblePositionManager) and a **canonical WETH**. Adding one is three small,
independent edits: deploy the contract, tell the deploy script where Uniswap
lives, and tell the frontend about the new chain.

Robinhood Chain mainnet (chainId `4663`) is already wired end-to-end and is the
best worked example to copy.

## What you need first

- The chain's **RPC URL** and **chainId**.
- Its **Uniswap V3 factory** and **NonfungiblePositionManager** addresses. These
  are on [Uniswap's deployments page](https://docs.uniswap.org/contracts/v3/reference/deployments/)
  for canonical chains, or triangulate them on-chain: a live pool's `factory()`
  and the NPM's `factory()` / `WETH9()` should be self-consistent, and
  `factory.feeAmountTickSpacing(10000)` must be non-zero (the 1% tier PotatoPad
  launches into must exist).
- Its **canonical WETH** address (verify it equals a live WETH pool's `token0`).
- Optionally, the Uniswap **SwapRouter02** and **QuoterV2** for in-app trading,
  and the chain's **GeckoTerminal** network slug for the embedded price chart.

## 1. Contracts — deploy the pad

Two edits under `contracts/`, both keyed by the Hardhat **network name**:

**`contracts/hardhat.config.ts`** — add a network entry:

```ts
myChain: {
  url: process.env.MYCHAIN_RPC_URL || "https://rpc.mychain.example",
  chainId: 1234,
  accounts: process.env.DEPLOYER_PRIVATE_KEY ? [process.env.DEPLOYER_PRIVATE_KEY] : [],
},
```

**`contracts/scripts/deploy.ts`** — add the Uniswap addresses to `CANONICAL`
under the same network name:

```ts
myChain: {
  factory: "0x…",   // UniswapV3Factory
  npm:     "0x…",   // NonfungiblePositionManager
  weth:    "0x…",   // canonical WETH
},
```

Then deploy (see the [README](../README.md#deploy-the-contracts-to-a-testnet)
for the FDV / treasury env vars):

```bash
cd contracts
npx hardhat run scripts/deploy.ts --network myChain
```

It prints the `PotatoPad` and `PotatoFeeLocker` addresses and writes
`deployments.myChain.json`. Note the pad address and its **deploy block** — the
frontend needs both.

## 2. Frontend — register the chain

The frontend has a **single source of truth**: the `CHAINS` array in
[`web/lib/config.ts`](../web/lib/config.ts). Every per-chain lookup map
(`PAD_ADDRESSES`, `WETH_ADDRESSES`, `SWAP_ROUTER_ADDRESSES`, `QUOTER_ADDRESSES`,
`PAD_START_BLOCK`, `LEGACY_PADS`, `SUPPORTED_CHAINS`, and the Uniswap /
GeckoTerminal slug maps) is **derived** from it, so you add exactly one entry:

```ts
{
  chain: myChain,                                   // a viem/wagmi Chain (see below)
  padAddress: process.env.NEXT_PUBLIC_PAD_ADDRESS_MYCHAIN,
  weth: "0x…",
  swapRouter: "0x…",        // optional — omit to disable in-app trading
  quoter: "0x…",            // optional — omit to disable in-app quotes
  padStartBlock: 1234567n,  // the pad's deploy block (log-scan start)
  legacyPads: [],           // optional — earlier pads whose tokens still show
  uniswapSlug: "mychain",   // optional — the "Trade on Uniswap" link slug
  geckoTerminalNetwork: "mychain", // optional — only if GT indexes this chain
  dexscreenerSlug: "mychain",      // optional — only if Dexscreener indexes it
  quoteUsd: "oracle",       // REQUIRED — "oracle" if the quote asset floats
                            // (ETH), "stable" if it is a dollar (USDC on Arc)
  feeBufferBps: 15000n,     // optional — gas-estimate multiplier, 10000 = 1.0x
},
```

If the chain isn't in `wagmi/chains`, define it with viem's `defineChain` first
(the `robinhoodChain` and `arcTestnetChain` exports at the top of `config.ts` are
the templates) and pass it as `chain`. Otherwise import it from `wagmi/chains`.

### `web/lib/wagmi.ts` — REQUIRED, this is a second frontend edit

This file previously claimed no wagmi change was needed. That was wrong.
`wagmi.ts` does **not** derive from `CHAINS`; it is a hand-written list with a
tuple type assertion. Adding a chain needs three edits there:

1. add the chain to the `chains` array,
2. widen the `as [...]` tuple cast to include it,
3. add a `transports` entry (use `proxiedTransport(id)` for a chain whose RPC key
   must stay server-side).

Skipping this gives you a type error, or worse a chain with no transport.

### Quote asset is not always ETH

`quoteUsd` exists because the pad pairs against whatever the chain's wrapped
native is, and that is not always ETH. On Arc the gas and quote token is **USDC**
(18 decimals natively, so all the wei math is unchanged), and pricing it through
the ETH oracle would inflate every market cap by roughly the ETH price. Anything
converting a quote amount to USD must go through `useQuoteUsdPrice(chainId)`, and
any user-facing symbol through `quoteSymbol(chainId)` rather than a literal
`"ETH"`.

## 3. Environment

Set the pad address env var you referenced above, matching the
`NEXT_PUBLIC_PAD_ADDRESS_<CHAIN>` convention:

```bash
NEXT_PUBLIC_PAD_ADDRESS_MYCHAIN=0x…   # the pad from step 1
```

For a chain whose RPC key must stay server-side, add a matching `/api/rpc`
proxy env (`MYCHAIN_RPC_URL`) — see the [README hosting section](../README.md#host-the-website).

## If the chain has no Uniswap V3

The pads are Uniswap V3 contracts (they call `factory.createPool`,
`IUniswapV3Pool.swap` with their own callback, and the NFT position manager), so
a chain without V3 cannot host a launch at all. Arc is in exactly this position:
the canonical v3 factory/NPM/router/quoter AND the canonical v4 PoolManager all
return empty code there.

Provision a stack first:

```bash
npx hardhat run scripts/deploy-univ3.ts --network myChain
```

That deploys a `WrappedNative` (the "WETH" slot — named `WUSDC` on Arc, since the
gas token is USDC), a V3 factory, a NonfungiblePositionManager, a SwapRouter02
and a QuoterV2, then asserts the stack is self-consistent and that the 1% fee
tier the pad hardcodes is enabled. Feed the addresses it prints into
`scripts/lib/canonical.ts` (or the env vars it names) before deploying a pad.

Note such a deployment has **no external liquidity or routing**: no aggregator or
other frontend indexes it, so the in-app trade widget is the only venue. Omit
`uniswapSlug` / `geckoTerminalNetwork` / `dexscreenerSlug` for that chain so the
UI hides those links instead of producing dead ones.

## Anti-snipe is a duration, in blocks

`ANTI_SNIPE_BLOCKS` is baked **immutably** into every token the pad ever
launches, and it is counted in blocks, so it must be recomputed from the chain's
block time. Robinhood's 1200 blocks is about 2 minutes at 0.1s blocks; the same
value on Arc's 0.48s blocks would be 9.6 minutes. See `ANTI_SNIPE_DEFAULTS` in
`scripts/deploy-curve.ts`. Getting it wrong means redeploying the pad.

The same applies to the FDV bounds: they are denominated in the chain's quote
asset, so port them by USD **value**, not by copying the number across.

## Checklist

- [ ] `contracts/hardhat.config.ts` — network entry, `hardhat.chains` hardfork
      entry, and BOTH an `etherscan.apiKey` and a `customChains` entry
- [ ] `contracts/scripts/lib/canonical.ts` — `CANONICAL[myChain]` added
      (run `scripts/deploy-univ3.ts` first if the chain has no Uniswap V3)
- [ ] `ANTI_SNIPE_BLOCKS` recomputed for the chain's block time
- [ ] `scripts/deploy-curve.ts` — `ENV_SUFFIX[myChain]` added
- [ ] **Curve** pad deployed via `scripts/deploy-curve.ts` (the PRIMARY launcher;
      `deploy.ts` is the legacy direct pad and is read-only now)
- [ ] Pad address + deploy block recorded
- [ ] `web/lib/config.ts` — one `CHAINS` entry added, including `quoteUsd`
- [ ] `web/lib/wagmi.ts` — chain, tuple cast, and transport added
- [ ] `web/lib/serverRpc.ts` — `CHAIN_RPC[id]` entry (env prefix + public RPC)
- [ ] `NEXT_PUBLIC_CURVE_PAD_ADDRESS_<CHAIN>` set in the frontend env
- [ ] A `bond-keeper.ts` instance running for the chain (bonding does not latch
      without one)
- [ ] `npx tsc --noEmit` and `npm run build` clean in `web/`

## Why the split

The contract edits (`hardhat.config.ts`, `deploy.ts`) run under Node/Hardhat and
are keyed by Hardhat network name; the frontend edit runs in the browser bundle
and is keyed by chainId. They live in separate build graphs, so they can't share
one module — but each side is now a single, obvious edit site.
