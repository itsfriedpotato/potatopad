# UNI TERMINAL — Full Build Documentation
**Meteora-style LP terminal for Uniswap v3/v4**
Version 1.0 — build spec + phase plan

---

## 0. What We Are Building

A pro-grade LP terminal for Uniswap v3 (later v4) that mirrors the Meteora.ag experience:

1. **Screener** — dense, sortable table of pools with TVL, volume, fees, fees/TVL, txns, sparklines, time-window toggles, and a one-click "Ape In".
2. **Pool page** — TradingView Advanced Charting on DEX data, liquidity-distribution histogram (tick density), pool stats sidebar, positions/limit-orders/history tabs.
3. **Create Position** — amount inputs, strategy presets (Spot / Curve / Bid-Ask), draggable price-range slider bound to the histogram, min/max price inputs with ±% steppers.
4. **Portfolio** — user positions, unclaimed fees, in/out-of-range status, collect, (later) PnL vs HODL, rebalance.
5. **Monetization** — swap skim on Ape-In, flat create fee, 10% performance fee on strategy vault yield, Pro subscription, flat launch fee.

**Explicitly out of scope for v1:** v4 hooks, auto-rebalancing keepers, own token, CEX data (Robinhood API etc. — irrelevant, CEX spot majors only).

---

## 1. Architecture Overview

```
┌─────────────────────────────────────────────────────────────┐
│ FRONTEND (React + TS + Tailwind + wagmi/viem)               │
│  ├─ Screener table        ├─ TV Advanced Charting (datafeed)│
│  ├─ Liquidity histogram   ├─ Create Position panel          │
│  └─ Portfolio dashboard                                    │
└──────────────┬──────────────────────────────────────────────┘
               │
┌──────────────▼──────────────────────────────────────────────┐
│ BACKEND PROXY (Node/TS, tiny — cache + rate-limit shield)   │
│  ├─ /api/pools        → GeckoTerminal (cached 15–30s)       │
│  ├─ /api/ohlcv        → GeckoTerminal (cached 60s)          │
│  ├─ /api/ticks/:pool  → RPC multicall → TickLens (cached 5s)│
│  └─ /api/enrich       → RPC: slot0, totalSupply, feeGrowth  │
└──────────────┬──────────────────────────────────────────────┘
               │
┌──────────────▼──────────────────────────────────────────────┐
│ ON-CHAIN (user wallet signs, frontend builds calldata)      │
│  ├─ Uniswap v3 NPM (mint/collect/decrease/increase)         │
│  ├─ SwapRouter02 / Universal Router (Ape-In via FeeRouter)  │
│  └─ OUR CONTRACTS: FeeRouter, MintFeeWrapper, StrategyVault │
└─────────────────────────────────────────────────────────────┘
```

**Golden rule of the data layer:** every pool resolves through a `PoolDataProvider` interface with two implementations — `GeckoTerminalProvider` (fast, cached, rich) and `RpcProvider` (works on ANY chain with a v3 deployment, incl. Stable testnet / Arc / new forks). Frontend never knows which one served the data. This is your moat on new chains.

---

## 2. Tech Stack Decisions

| Layer | Choice | Why |
|---|---|---|
| Framework | React 18 + TypeScript + Vite | You're already in this stack |
| Wallet/chain | wagmi v2 + viem | Multicall, type-safe contract reads |
| Candles UI | TradingView Advanced Charting (you have it) | Custom datafeed API; indicators, drawing tools |
| Histogram | Custom canvas (or lightweight-charts baseline series) | Tick buckets aren't candles; full control of bin coloring |
| Tables | TanStack Table | Virtualized, sortable, dense |
| Styling | Tailwind + shadcn/ui | Fast, dark-terminal aesthetic |
| Proxy | Node + Hono (or Next API routes) | 3 endpoints, in-memory LRU cache |
| RPC | Alchemy/QuickNode paid tier + public fallback | TickLens multicalls are heavy |
| Contracts | Solidity + Foundry | Small, auditable fee contracts |
| Later: indexer | Ponder or Envio + Postgres | Traders count, net deposits, LP count, alerts |

---

## 3. Data Source Matrix

| Data need | Primary | Fallback | Notes |
|---|---|---|---|
| Pool lists, TVL, vol, txns, price changes | GeckoTerminal `/networks/{net}/pools` | RPC + own math from Swap events | GT free ≈ 30 req/min → proxy + cache is mandatory |
| OHLCV candles | GeckoTerminal `/pools/{addr}/ohlcv/{tf}` | Build from Swap events (own indexer) | `aggregate` param = your TV resolutions |
| Trades feed | GeckoTerminal `/pools/{addr}/trades` | Swap event logs | |
| Token mcap/metadata | CoinGecko + GT + RPC `totalSupply` | — | |
| **Tick liquidity (histogram)** | `TickLens.getPopulatedTicksInWord` multicall | subgraph `ticks` entity | Never in any price API — always on-chain |
| Current price/tick | `slot0()` | GT | slot0 is truth for minting |
| User positions | NPM `balanceOf`/`tokenOfOwnerByIndex` + `positions(id)` | subgraph `positions` | You have this already |
| Unclaimed fees | static-call `collect` | `feeGrowthInside` math | |
| Unique traders / net deposits / LP count | own indexer (Phase 6+) | — | Not served anywhere; this is "Soon" |
| New chains (Stable, Arc, any fork) | RPC-only provider | — | The differentiator |

**Do NOT use:** plain CoinGecko for pool data (it's aggregated token prices), Robinhood Crypto API (US-only CEX brokerage, ~majors, no pool/LP data).

---

## 4. Phase Plan

### PHASE 0 — Foundation (2–3 days)
**Goal:** repo skeleton + data plumbing proven end-to-end on ONE chain (Base or Mainnet).

- [ ] Monorepo: `apps/web`, `apps/proxy`, `packages/contracts`, `packages/sdk`
- [ ] `chains.config.ts`: per-chain — rpcUrls, factory, NPM, TickLens, SwapRouter02, WETH, GT network slug, startBlock
- [ ] `PoolDataProvider` interface + `GeckoTerminalProvider` + `RpcProvider` stubs
- [ ] Proxy: `/api/pools` (GT, 20s cache), `/api/ohlcv` (60s cache), `/api/ticks` (RPC multicall, 5s cache)
- [ ] wagmi config, wallet connect, dark theme shell with terminal layout (left sidebar / chart / right panel, Meteora-style 3-column)
- **Acceptance:** can fetch pool list + candles + tick data for one pool; nothing visual yet.

### PHASE 1 — Screener (4–6 days)  ← START HERE, this is the hook
**Goal:** the image-1 table. This is what makes people say "oh, Meteora for Uni".

- [ ] Dense table: `# | Pool (icons, fee tier badge) | Price Trend (sparkline) | Age | Price | TVL | 24h Fees | Fees/TVL | Volume | Vol/TVL | Txns | Ape In ⚡`
- [ ] Tabs: All / Favorites (localStorage) / Top Performers / Trending / New Pools — map to GT endpoints (`pools`, `trending_pools`, `new_pools`)
- [ ] Time-window toggle: 5m / 1h / 6h / 24h (GT native granularities — matches Meteora's 2H toggle)
- [ ] Column sorting, token filter search, virtualized rows (500+ pools)
- [ ] Sparklines: 24 hourly closes per pool (batch fetch, cache)
- [ ] Ape In button: quick-amount input (0.1 default) → opens swap modal (stub until Phase 4 → button shows "Soon" tooltip)
- **Acceptance:** table live with real data, sorting, windows; feels like a terminal not a dApp.

### PHASE 2 — Pool Page (5–7 days)
**Goal:** the image-2 layout. Candles + histogram + stats.

- [ ] **TV datafeed adapter** (see §6.1): `onReady/resolveSymbol/getBars/subscribeBars` → proxy `/api/ohlcv`; resolutions 1m–1D
- [ ] **Liquidity histogram** (see §6.2): fetch initialized ticks via TickLens in ±N bitmap words around current tick → bucket into ~100 price bins → canvas render; token0/token1 color split (bucket fully below current tick = all token1, above = all token0, straddling = mix by formula)
- [ ] Current-price line overlay on histogram (this is the Meteora "Pool Price" marker)
- [ ] Sidebar stats: pool price, TVL, token reserves, 24h fees, fees/TVL, fee tier, tick spacing, volume chart
- [ ] Tabs under chart: Positions / History — History = GT trades feed; Positions = "Soon"
- **Acceptance:** histogram matches Uniswap Info's liquidity chart for the same pool (validate against info.uniswap.org).

### PHASE 3 — Create Position + Portfolio (5–7 days)
**Goal:** upgrade your existing Add-LP panel to full range control.

- [ ] Range slider ON the histogram (drag handles = tickLower/tickUpper, snap to `tickSpacing`)
- [ ] Min/max price inputs + ±% steppers (`priceToTick`/`nearestUsableTick`), full-range toggle
- [ ] Auto-fill deposit ratio from range vs current price (`getAmountsForLiquidity` math — single-sided if out of range)
- [ ] Mint via NPM `mint` (v3) — through MintFeeWrapper (Phase 4 contract, deploy with flat fee = 0 initially)
- [ ] Portfolio: enumerate positions, live unclaimed fees (static `collect`), in/out-of-range badges, collect button (you have most of this)
- [ ] Strategy presets row (Spot/Curve/Bid-Ask) — render the UI, **buttons disabled, tagged "Soon"** until Phase 5
- **Acceptance:** user can mint a custom-range position end-to-end; positions list updates.

### PHASE 4 — Ape-In + Fee Contracts v1 (4–5 days)  ← FIRST REVENUE
**Goal:** swaps live + monetization on.

- [ ] **FeeRouter.sol** (§6.3): takes `amountIn`, keeps `swapFeeBps` (default 50 = 0.5%), forwards rest into SwapRouter02 `exactInputSingle/exactInput`. Owner-set fee + treasury.
- [ ] **MintFeeWrapper.sol**: wraps NPM `mint`, requires `msg.value >= createFee` (flat, ~$2 equiv in ETH — set via oracle or owner). Start at 0, flip on later.
- [ ] Ape-In modal: quote via GT price → slippage setting → swap through FeeRouter
- [ ] Wire Screener ⚡ buttons + pool-page Ape In to the modal
- **Acceptance:** mainnet fork test — fee lands in treasury, user receives tokens, position mints via wrapper.

### PHASE 5 — Strategy Presets (7–10 days)  ← THE PRODUCT
**Goal:** Spot / Curve / Bid-Ask actually work.

- [ ] Strategy math: given total deposit + range + shape, split into N sub-ranges with weights
  - **Spot** = uniform across sub-ranges around current price
  - **Curve** = bell-weighted (concentrated near current price)
  - **Bid-Ask** = U-shaped (weighted to range edges — for stables/mean-reversion)
- [ ] v3 execution: N × NPM `mint` in one multicall tx (N = 5–15; gas scales linearly, warn user)
- [ ] **StrategyVault.sol** (§6.4): wrapper holds the NFTs, user gets receipt; `collect()` splits yield 90/10 (10% performance fee to treasury); `withdraw()` returns NFTs — non-custodial exit anytime
- [ ] Enable the preset buttons, remove "Soon"
- **Acceptance:** fork test — Curve preset deploys 10 positions with correct weights; collect() pays treasury exactly 10% of harvested fees.

### PHASE 6 — Pro Analytics + Subscription (7–10 days)
- [ ] Indexer (Ponder/Envio): index Swap/Mint/Burn → unique traders, net deposits, LP count, per-position PnL vs HODL, IL
- [ ] Portfolio upgrade: per-position APR, PnL, fees history chart
- [ ] Alerts (TG/email): out-of-range, fee APR spikes, new pools matching filters
- [ ] Stripe/crypto paywall: Free (screener, charts, basic LP, 0.5% ape fee) vs Pro $49/mo (analytics, alerts, 0% ape fee, API access)
- [ ] Wallet tracking ("Total LPs" column becomes real)

### PHASE 7 — v4 + Advanced (ongoing)
- [ ] v4 provider: PoolManager/StateView reads, v4 PositionManager (Permit2 flow), batched `modifyLiquidities` → strategy presets become ONE tx with flash accounting (replaces Phase 5 multicall)
- [ ] Limit orders: one-sided ranges + watcher service detecting full-range-cross → notify/auto-withdraw (keeper cut)
- [ ] Launch pools: `PoolManager.initialize` / v3 `createAndInitializePoolIfNecessary` + flat launch fee
- [ ] Boosted pools (token teams pay for placement) — Dexscreener-model revenue

---

## 5. "COMING SOON" Placement Map (ship the tease early)

Grey-out + `SOON` badge + tooltip "In development" — Meteora does exactly this. Placement:

| Location | Element | Lands in |
|---|---|---|
| Top nav | `Portfolio` (v1 = simple), `Referral`, `More ▾` | Ph 6 / later |
| Screener tabs | `New Tokens`, `RWA` | Ph 6 |
| Screener columns | `Traders`, `Total LPs`, `Net Deposit`, `Holders` (show "—" with SOON on hover) | Ph 6 indexer |
| Screener row action | `Ape In ⚡` (disabled until Ph 4) | Ph 4 |
| Pool page right panel | `Limit Order` tab, `Swap` tab | Ph 7 / Ph 4 |
| Pool page tabs | `Limit Orders` list | Ph 7 |
| Create Position | `Strategy: Curve / Bid-Ask` (Spot ships first in Ph 5, or all three at once) | Ph 5 |
| Create Position | `Auto-Fill` toggle exists; `Auto-Rebalance` toggle = SOON | v4/keepers |
| Sidebar stats | `Dynamic Fee` (v4-only concept) — show static, badge SOON | Ph 7 |
| Portfolio | `PnL vs HODL`, `Rebalance` button, `Compound` | Ph 6 / v4 |
| Footer | `API Docs`, `Pro` | Ph 6 |

**Rule:** every SOON element is a real, rendered UI element — not a mockup. It trains users on where features will live and makes each release an event.

---

## 6. Key Implementation Specs

### 6.1 TradingView Datafeed (skeleton)

```ts
// packages/sdk/src/tvDatafeed.ts
const RES_MAP = { '1': 'minute&aggregate=1', '60': 'hour&aggregate=1', '1D': 'day&aggregate=1' };

export const datafeed = {
  onReady: (cb) => cb({ supported_resolutions: ['1','5','15','60','240','1D'] }),
  resolveSymbol: (name, onResolve) => onResolve({
    name, ticker: name, type: 'crypto', session: '24x7',
    has_intraday: true, supported_resolutions: ['1','5','15','60','240','1D'],
    pricescale: 1e8, minmov: 1,
  }),
  getBars: async (_sym, res, period, onResult) => {
    const { address, network } = parsePoolSymbol(_sym.name);
    const r = await fetch(`/api/ohlcv?net=${network}&pool=${address}&tf=${RES_MAP[res]}&from=${period.from}&to=${period.to}`);
    const ohlcv = (await r.json()).data.attributes.ohlcv_list; // [ts, o, h, l, c, vol]
    onResult(ohlcv.map(([t,o,h,l,c,v]) => ({ time: t*1000, open:o, high:h, low:l, close:c, volume:v })),
             { noData: ohlcv.length === 0 });
  },
  subscribeBars: (_s, _r, onTick) => { /* poll /api/ohlcv latest candle every 15s → onTick */ },
  unsubscribeBars: () => {},
};
```

### 6.2 Liquidity Histogram via TickLens

```ts
// TickLens: getPopulatedTicksInWord(pool, int16 wordPosition) → (tick, liquidityNet, liquidityGross)[]
// word = floor(tick / (256 * tickSpacing)); fetch ±8 words via ONE multicall
const words = range(currentWord - 8, currentWord + 8);
const calls = words.map(w => ({ target: TICKLENS, callData: encode('getPopulatedTicksInWord', [pool, w]) }));
const res = await multicall.aggregate3(calls);
// 1. accumulate liquidityNet across sorted ticks → liquidity depth per tick
// 2. bucket ticks into ~100 price bins around price(tickCurrent)
// 3. per-bin token split: bin.maxTick < tickCurrent → all token0
//                          bin.minTick > tickCurrent → all token1
//                          straddle → compute both via getAmountsForLiquidity
// 4. render: stacked bars (token0 color bottom / token1 color top), current-price line
```
Validate against info.uniswap.org's "Liquidity" tab for a known pool before shipping.

### 6.3 FeeRouter.sol (Phase 4 — ~60 lines)

```solidity
contract FeeRouter is Ownable {
    ISwapRouter02 public immutable router;
    address public treasury;
    uint256 public feeBps = 50;            // 0.5%, owner-settable, cap 200
    uint256 public constant MAX_FEE = 200; // hard cap = trust

    function exactInputSingleFee(ExactInputSingleParams calldata p)
        external payable returns (uint256 amountOut)
    {
        IERC20 t = IERC20(p.tokenIn);
        uint256 amtIn = p.amountIn;
        t.transferFrom(msg.sender, address(this), amtIn);
        uint256 fee = amtIn * feeBps / 10_000;
        t.transfer(treasury, fee);
        t.approve(address(router), amtIn - fee);
        return router.exactInputSingle(modify(p, amtIn - fee, msg.sender));
    }
    // sweep() for ETH/WETH dust; same pattern for exactInput (multi-hop)
}
```

### 6.4 StrategyVault.sol (Phase 5 — core pattern)

```solidity
// User deposits tokens → vault mints N positions (NFTs held BY vault)
// User gets receipt token. Fees harvested with 10% to treasury.
function collectAll(uint256 receiptId) external {
    require(receiptOwner[receiptId] == msg.sender);
    for (uint256 i; i < positions[receiptId].length; i++) {
        (uint256 a0, uint256 a1) = NPM.collect(allMax(positions[receiptId][i]));
        uint256 f0 = a0 * PERF_FEE / 10_000;  // PERF_FEE = 1000 (10%)
        uint256 f1 = a1 * PERF_FEE / 10_000;
        t0.transfer(treasury, f0); t1.transfer(treasury, f1);
        t0.transfer(msg.sender, a0 - f0); t1.transfer(msg.sender, a1 - f1);
    }
}
function exit(uint256 receiptId) external { // non-custodial escape hatch
    require(receiptOwner[receiptId] == msg.sender);
    NPM.transferFrom(address(this), msg.sender, /* each */ positions[receiptId]);
    burn(receiptId);
}
```

**Testing rule for all money contracts:** Foundry fork tests on mainnet/Base against REAL NPM + router. No mocks for the money path.

---

## 7. Repo Structure

```
uni-terminal/
├─ apps/
│  ├─ web/                  # Vite + React
│  │  ├─ src/pages/{Screener,Pool,Portfolio,Create}
│  │  ├─ src/components/{PoolTable,Histogram,RangeSlider,CreatePanel,ApeInModal,SoonBadge}
│  │  └─ src/hooks/{usePools,useTicks,usePositions,useQuote}
│  └─ proxy/                # Hono: /api/pools /api/ohlcv /api/ticks (LRU cache)
├─ packages/
│  ├─ sdk/                  # PoolDataProvider, GTProvider, RpcProvider, tvDatafeed, tickMath
│  └─ contracts/            # FeeRouter, MintFeeWrapper, StrategyVault (+ Foundry tests)
├─ chains.config.ts
└─ turbo.json
```

---

## 8. Risks & Decisions Log

| Risk | Mitigation |
|---|---|
| GT rate limit (~30/min) from user browsers | Proxy + cache is Phase 0, not optional |
| GT doesn't cover your target chain (Stable/Arc/forks) | RpcProvider fallback — the core differentiator; test on a forked v3 deploy early |
| v3 subgraph quality varies by chain | Treat subgraph as optional enrichment only, never required |
| Strategy multicall gas (N mints) | Cap N=15, show gas estimate; v4 batched actions in Phase 7 fix this properly |
| Fee contracts = trust surface | Hard-cap fees in code (2% swap / 15% perf), owner → timelock/multisig, get a review before mainnet |
| TV Advanced Charting license | Confirm your license covers public production deployment |
| Regulatory (fee-taking interface) | Standard interface-fee model; no custody except StrategyVault (non-custodial exit); get counsel when scaling |

**Standing decisions:** v3 first, v4 in Phase 7 · swap fee 0.5% (cap 2%) · strategy perf fee 10% of yield · flat create fee starts at 0, enable later · no CEX APIs · subscription is Phase 6 revenue, swaps are Phase 4 revenue.

---

## 9. Where To Start — First Two Weeks

1. **Day 1–3:** Phase 0 skeleton + proxy serving `/api/pools` for Base.
2. **Day 4–9:** Screener table live (Phase 1) — this is the demo-able thing.
3. **Day 10–14:** Pool page chart + histogram (Phase 2), validated against Uniswap Info.
4. Parallel (any dev-free hours): write + fork-test FeeRouter.sol — it's small and unlocks revenue.
5. Everything not in this list gets a `SOON` badge in the UI per §5 — shipped as visible placeholders from week one.
