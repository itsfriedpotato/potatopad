# Argus Integration Notes

Technical reference for exchange / analytics / bot integrations (GMGN and similar).

- Site: https://argus-web-production-ad60.up.railway.app
- Chain: **Arc mainnet, chainId 5042**
- RPC: `https://rpc.arc-scan.org` (alternate: `https://arc-mainnet-rpc.baracat.meme`)
- Explorer: https://arc-scan.org
- ABI file: `argus-abi.json` (ships alongside this doc: addresses, all contract ABIs, plus a minimal Uniswap V3 Pool ABI)

There is no separate GitBook or whitepaper. This document is the technical reference.

**Read section 4 before you write any trading code.** Argus tokens are tax tokens and one
of their behaviours violates an ERC-20 expectation that most integrations rely on. It is
deliberate, it is documented in the contract, and it will break an approval-sizing
assumption if you do not know about it.

---

## 1. Fork or custom

Fully custom, MIT licensed. Not a fork of pump.fun or any other launchpad. The contracts
are `ArgusPortal`, `ArgusTaxToken`, `ArgusTaxProcessor`, `ArgusDividendTracker` and
`ArgusFeeLocker`. Standard dependencies are OpenZeppelin (ERC20, ReentrancyGuard, Clones)
and a verbatim port of Uniswap v3-core `TickMath`.

The important structural fact, and it is the same one as the sibling pad on Robinhood
Chain: **the bonding curve IS a single-sided Uniswap v3 position, not a custom xy=k
curve.** At launch the Portal mints the entire supply into one concentrated-liquidity
position placed entirely above the opening price. There is no custom pricing maths; the
price is the pool's `slot0` tick.

Practical consequence: **every Argus token is a normal Uniswap v3 pool from block one.**
You can price and chart it exactly like any other Uniswap v3 token. There is no
pre-graduation phase, no custom AMM to special-case, and no migration event to wait for
(see section 5).

Every deployed contract is an **EIP-1167 minimal proxy clone**, so the on-chain bytecode
at a token address is 45 bytes of proxy. If your tooling flags that as suspicious, the
implementation addresses are in section 2.

---

## 2. Portal contracts and the creation event

**Watch the Portal, not the implementations.** Token creation is emitted by the Portal.

There are **two Portals**, and both are live. The Portal is immutable with no owner, so a
new deployment cannot replace an old one: tokens keep pointing at the Portal that
launched them, forever. Index both.

| Role | Address |
|---|---|
| **ArgusPortal — current, watch this** | `0xBed9880A0ba12722ba4b8791c0B6F8c74338246C` |
| **ArgusPortal — first, still live** | `0x0F1C7Cb26D6cD36BD4189E41947658b39437587A` |
| Uniswap V3 Factory (Uniswap's, not ours) | `0xf0db7b58379503491d857dB50AC9ece64c653918` |
| Uniswap V3 NonfungiblePositionManager | `0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377` |
| SwapRouter02 | `0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77` |
| UniversalRouter | `0x49423aae94F2DaeCA4FFc10f68b249160382e596` |
| **USDC — the quote asset** (see section 3) | `0x3600000000000000000000000000000000000000` |
| Treasury (protocol fee recipient) | `0x934DEA9Ab179De155db10519aA89a8C418C50705` |
| Current Portal deploy block | `19056397` |

Implementation contracts for the current Portal, if you need to verify a clone's target:

| | |
|---|---|
| tokenImpl | `0x59466aC3025285C8B815d7fDa9c39271A1C0644F` |
| processorImpl | `0xe6300111Be7AD400d2A8D38D4eE9fA3bA5D8C26C` |
| trackerImpl | `0x9EC65ea69f34597C5144F8621541cd24802B4D34` |
| feeLockerImpl | `0xc247e34Bd84B078B15070142d9E3Df088d800570` |

### Creation events

All fire in the same launch transaction, emitted by the Portal:

```solidity
event TokenCreated(
    address indexed token,
    address indexed creator,
    string name,
    string symbol,
    address pool,        // the token's Uniswap V3 pool
    string imageURI,
    string website,
    string twitter,
    string telegram
);

event CurveOpened(
    address indexed token,
    address indexed pool,
    address locker,      // holds the LP position NFT, permanently
    uint256 positionId,
    uint128 liquidity,
    int24 tickLower,
    int24 tickUpper
);

event PartsDeployed(address indexed token, address processor, address tracker, address locker);

event DevBuy(address indexed token, address indexed creator, uint256 spentNative18, uint256 tokensOut);
```

`TokenCreated.pool` is the Uniswap V3 pool to index for trades. Fee tier is **10000
(1%)**, tick spacing **200**, on every launch without exception.

`DevBuy` only fires when the creator bought inside the launch transaction. It is a normal
pool swap and will also appear in the pool's `Swap` logs — **do not count it twice** if
you are computing volume from both sources.

### Enumerating every token

The Portal exposes the full list without any log scanning:

```solidity
function tokenCount() external view returns (uint256);
function allTokens(uint256 index) external view returns (address);
function launches(address token) external view returns (
    address creator,
    int24   tickStart,
    int24   tickBond,
    bool    tokenIsToken0,
    bool    bonded,
    address pool,
    address processor,
    address tracker,
    address locker,
    uint256 positionId
);
```

`allTokens` is an append-only array, so **its index is launch order** — the newest launch
is the highest index. `launches(token).creator == address(0)` is the Portal's way of
saying it never launched that address; use it to tell an Argus token from any other token
on the chain. Ask both Portals before concluding a token is not ours.

---

## 3. The quote asset is also the gas token

This is Arc's biggest surprise and it will break assumptions carried from any other chain.

**There is no wrapped native.** USDC is the gas token *and* the quote asset. The native
18-decimal balance and the `0x3600…0000` ERC-20 view are **the same balance at exactly
1e12 scale** — verified against live addresses. A contract can `approve` and `transfer` on
`0x3600…`, and receiving native `{value:}` credits the ERC-20 balance with no action.

Consequences for an integration:

- **SwapRouter02's `WETH9()` points at a 53-byte stub that reverts on every call.** Never
  call `refundETH()`, `unwrapWETH9()`, or any `msg.value` path on the router.
- **Decimals are asymmetric.** Tokens are 18dp, the quote is 6dp. Any figure crossing that
  boundary needs a 1e12 factor. Getting it backwards is nine orders of magnitude, which
  will look like a price of `$2,515.01` on a `$0.0025` token rather than like an error.
- A USDC movement can emit `Transfer` from **two** addresses: `0x3600…0000` (6dp) and
  `0xffff…fffe`, the EIP-7708 pseudo-address for native value transfers (18dp). The
  pseudo-address is a strict superset — scanning only `0x3600…` missed about 60% of
  funding events in one measured window. If you index USDC transfers, pass both as an
  `address` array and dedupe on `(txHash, from, to, value6)`.

---

## 4. Tax, and the one ERC-20 violation you must handle

Every launch carries a **buy tax and a sell tax**, each 0–10%, chosen by the creator at
launch. They can only ever be lowered afterwards (`reduceTaxes`), never raised. Read them
live:

```solidity
function currentTaxes() external view returns (uint16 buyTaxBps, uint16 sellTaxBps);
```

The pool's own **1% fee is separate and additional**, as is anything a router charges
(section 8).

### The buy side is ordinary

The pool transfers out and the token skims `buyTaxBps` on the way. The trader receives
`amountOut * (1 - buyTax)`. Nothing unusual.

### The sell side debits MORE than the amount you pass

**This is the finding that matters.** A v3 pool verifies payment by re-reading its own
balance inside the swap callback and reverts if it is short by a single wei, so the tax
cannot be skimmed on the way in — that would make every sell revert, which is a literal
honeypot. Instead the token takes the tax as a **surcharge from what the seller has left
afterwards**:

```
transferFrom(from, pool, value)  moves  value * (1 + sellTaxBps/10000)  out of `from`,
                                 while spending allowance for `value` only.
```

**The direction is the surprising part.** An ordinary fee-on-transfer token debits `value`
and *delivers less*. This one delivers exactly `value` — the pool counts it — and debits
*more*. So:

- **Approve `value * (1 + sellTaxBps/10000)`**, not `value`. An exact-`value` approval
  does not revert; it succeeds and takes more than you approved.
- **Do not infer the transferred amount from a balance delta.** `balanceBefore -
  balanceAfter` is larger than `value` by the tax.
- Any contract that approves exactly `value` and then asserts its own post-balance will be
  wrong.

This is deliberate and is documented in `ArgusTaxToken`'s header and at the call site.
Charging the allowance for the surcharge as well would make the token conformant and make
an exact-allowance sell revert — which is the honeypot signature the design exists to
avoid, moved rather than removed.

### A max sell pays zero sell tax

Let `B` be the seller's balance and `A` the amount sold. The pool must receive exactly
`A`, so the total debit is `A + A·t`. If `A == B` then `A + A·t > B` for any `t > 0`, so
either the surcharge clamps to zero or the transfer reverts. Reverting was rejected — it
is the exact pattern honeypot scanners flag. **Max sells succeed untaxed.** The same clamp
fires for any payer whose balance equals the amount being sold, notably a router that
takes custody of the input before paying the pool.

If you build a sell UI, cap the input at `balance / (1 + t)` to charge the intended tax.

### Where the tax goes

Collected tax accrues **as tokens inside the token contract** (`accumulatedTax()`) until
someone calls `swapBack()`. It is then split by the creator's chosen allocation into
creator funds / buyback-and-burn / holder dividends, with a **1% protocol fee taken off
the top first**.

`swapBack()` is permissionless and pays its caller a 0.5% bounty. It calls `dispatch()`
at the end of itself, so the sale, the split and the payouts are one transaction.

#### The creator's share: two behaviours, both permanent

**Do not infer a creator's earnings from their wallet balance.** Launches differ, and
processors are immutable clones so neither behaviour will ever change:

| launch | creator's slice | how to read it |
|---|---|---|
| **claim-based** (newer) | credited to `claimable(creatorWallet)` on the processor, withdrawn by `claim(address)` | read `claimable(creatorWallet)` |
| **push-based** (older) | sent straight to the wallet during `dispatch()` | watch `PayoutSent` |

Tell them apart by reading `claimable(creatorWallet)`, or by whether the processor's code
emits `CreatorFeeAccrued` — a claim-based launch accrues there, a push-based one never
does. An integrator watching a wallet after a dispatch on a claim-based launch will see
nothing move and must not report that as a failed payout.

`claim(address account)` is **permissionless and pays only `account`**, so anyone may
deliver a creator's fees to the creator; nobody can redirect them. `claimTo(destination)`
is caller-only and rejects the processor's own address.

Processor events worth indexing:

| event | meaning |
|---|---|
| `CreatorFeeAccrued(address,uint256,uint256)` | the creator's slice was credited — the normal outcome |
| `PayoutSent(address,uint256)` | a push succeeded |
| `PayoutParked(address,uint256)` | a push **failed** and parked; a real fault |
| `ParkedClaimed(address,uint256)` | someone withdrew a parked balance |
| `Dispatched(uint256,uint256,uint256,uint256)` | one split, all four legs |

"Burn" means **sent to `0x000000000000000000000000000000000000dEaD`**. It does **not**
call `burn()` and `totalSupply` does not change. Those tokens are out of circulation and
still inside the supply, so a fully-diluted market cap still prices every one of them. Do
not subtract a burn figure from a market cap computed on `totalSupply`.

---

## 5. Graduation ("bond") — nothing migrates

**There is no migration, no second pool, and no liquidity move.** This is the single
biggest difference from pump.fun-style pads and the most likely thing to be modelled
wrongly.

The pool is created, priced and tradeable in the launch transaction. The LP position is
minted straight into an `ArgusFeeLocker` in the same transaction and is locked there
permanently. `bond()` flips a boolean and emits an event:

```solidity
event Bonded(address indexed token, address indexed pool, uint256 positionId);
```

It is permissionless, latches once, never unlatches, and **moves no funds**. Read the
state from `launches(token).bonded`.

The milestone is a market cap: **$45,000 fully diluted** on the current Portal ($69,000 on
the first). It is a threshold the price crosses, not an edge of the curve — the position
runs from the opening tick to `MAX_USABLE_TICK` (887,200), deliberately, so liquidity
keeps existing above the bond price. A token that has bonded trades exactly as it did
before.

If you display a "bonding progress" bar, it is the price's position between
`launches(token).tickStart` and `tickBond`. If you display a "migrated to Uniswap" badge,
it is wrong — it was on Uniswap from block one.

### The LP is locked, verifiably

`ArgusFeeLocker` holds the position NFT and has **no owner, no `withdraw`, no `rescue`, no
`sweep`, no `transferPosition`, no `setOwner`**, and no call path reaching
`decreaseLiquidity` or `safeTransferFrom`. The principal cannot leave. Fees can:
`collect()` is permissionless and takes only what the position has earned, paying the
quote side to the treasury and the creator and burning the token side.

---

## 6. Token page URL

```
https://<site>/token/<tokenAddress>
```

Checksummed or lowercase both work. Any Arc token that is *not* an Argus launch has a page
at `/arc-token/<tokenAddress>`.

---

## 7. ABIs and key events

`argus-abi.json` carries the full ABIs. The events worth subscribing to:

| Event | Emitted by | Use |
|---|---|---|
| `TokenCreated` | Portal | new launch; carries name, symbol, pool, socials |
| `CurveOpened` | Portal | the locked position: locker, positionId, tick range |
| `PartsDeployed` | Portal | processor / tracker / locker addresses |
| `DevBuy` | Portal | creator's in-launch buy (also a pool `Swap`) |
| `Bonded` | Portal | the milestone flag latching |
| `Swap` | Uniswap V3 pool | **all trading**; standard v3 event |
| `TaxesReduced` | token | creator lowered the rate |
| `OwnershipRenounced` | token | creator gave up `reduceTaxes` |

The token's read surface: `currentTaxes()`, `accumulatedTax()`, `mainPool()`,
`graduated()`, `logo()`, `taxExpiry()`, plus standard ERC-20. `logo()` returns a bare
`ipfs://CID` — resolve it through a gateway yourself; the contract deliberately does not
bake one in.

---

## 8. Arc-specific pitfalls, all measured

These cost real debugging time. They are properties of the chain, not of Argus.

**`eth_call` is metered separately from every other method.** Providers bill them
differently, so one budget running dry says nothing about the other. Measured 2026-09-02:
every endpoint refused `eth_call` at once while `trace_call` on the *same* endpoint
answered fine and returned byte-identical results. If your reads start failing while logs
still work, this is why. `trace_call` with `["trace"]` is a working fallback: real call →
`output` is the data; EOA → `0x`; contract with a bad selector → `0x` **and**
`trace[0].error == "Reverted"`, which is how you tell a revert from an empty return.

**`eth_getLogs` has two caps**: 10,000 blocks on the request and 20,000 results on the
response. It refuses the whole query either way rather than truncating. Arc mines about
**170,000 blocks a day**, so a lifetime scan costs a request per 9,000 blocks and grows
daily — budget for it or use a rolling window.

**Every log carries `blockTimestamp`.** You do not need a `getBlockByNumber` per block.

**JSON-RPC batching is refused** by at least one major provider on this chain
(`-32600 batch disabled for this project`). Anything needing one call per item costs
exactly that many round trips.

**The address on a `Swap` log is usually a router, not a person.** Measured over one day on
one pool: **436 swaps carried four distinct `sender` addresses**, three of which were the
Portal and the two Uniswap routers. `recipient` is contaminated the same way. If you want
real traders you must resolve `tx.from` per swap — which, with batching refused, is one
request each. Anything else is a count of contracts.

**Routers charge on top of the pool fee.** Most Arc routers take about **1%** as a plain
ERC-20 transfer to a non-pool address, before the pool on buys and after it on sells. A
trader on the dominant route pays roughly **2% all-in** — 1% router plus 1% pool — before
any token tax. The pool's own fee never appears as a `Transfer`; it stays in the pool. So
any `Transfer` to a non-pool address during a swap is a router fee.

**A sell tax is not measurable from the pool-side transfer.** The pool always receives
exactly the stated amount, so comparing what the trader sent with what the pool received
reports 0 bps at any tax rate. Read `currentTaxes()`.

**Lifetime volume cannot be derived from `feeGrowthGlobal`.** The accumulator is exact —
it agreed with a log walk to eight significant figures — but it only ever sees the **buy**
leg, because a v3 pool takes its fee from the *input* token, and it assumes constant
liquidity, which third-party mints break silently. Walk the logs.

---

## Quick reference

| | |
|---|---|
| Chain | Arc mainnet, **5042** |
| RPC | `https://rpc.arc-scan.org` |
| Explorer | `https://arc-scan.org` |
| Portal (current) | `0xBed9880A0ba12722ba4b8791c0B6F8c74338246C` |
| Portal (first, still live) | `0x0F1C7Cb26D6cD36BD4189E41947658b39437587A` |
| Quote asset | USDC `0x3600000000000000000000000000000000000000` (6dp, also the gas token) |
| Token decimals | 18 |
| Supply | 1,000,000,000 per launch |
| Pool fee tier | 10000 (1%), tick spacing 200 |
| Opening valuation | $2,500 FDV |
| Bond milestone | $45,000 FDV (current Portal) |
| Creation event | `TokenCreated` on the Portal |
| Trading event | `Swap` on the token's Uniswap V3 pool |
| Enumerate tokens | `tokenCount()` / `allTokens(i)` on each Portal |
| Is it ours? | `launches(token).creator != address(0)` on either Portal |
| Bonded? | `launches(token).bonded` — a flag, not a migration |
| Sell approval | **`value * (1 + sellTaxBps/10000)`**, see section 4 |
| Token page | `/token/<address>` |

Questions: open an issue, or ask whoever handed you this document.
