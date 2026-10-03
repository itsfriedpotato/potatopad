# tools/deploy-config — Portal 9 deploy config measurement (spec v2.16 §0 item 10b)

Measures every R-QR-4 price pool on Arc mainnet and proposes the deploy values the spec leaves to the builder:
each price pool's `twapWindow` and `minLiquidity`, each quote's `minCrankRaw`, and the standard baskets' unit amounts.
It writes `docs/portal9/deploy/portal9-deploy-config.json`, which the deploy scripts (R17) read and
`contracts-portal9/test/deploy/ArgusV6DeployConfig.t.sol` applies on a fork.

**Read-only.** `rpc.py` sends only `eth_call`, `eth_getLogs`, `eth_getBlockByNumber`, `eth_getStorageAt`,
`eth_chainId` and `eth_blockNumber`, and refuses any other method before a request is made. No key, no signing.
Python 3 standard library only (`rpc.py` carries a pure-Python keccak-256 for the v4 pool-state slots).

## Run

From the repo root:

```bash
# Proposal at the pin (23,926,200) plus a re-check at the current head; prints the tables, writes nothing
python3 tools/deploy-config/measure.py

# Same, and (re)write docs/portal9/deploy/portal9-deploy-config.json
python3 tools/deploy-config/measure.py --write

# P7: propose from the head (or any block); the fork test then needs its PIN moved to the same block
python3 tools/deploy-config/measure.py --block <head> --no-head --write

# Check the written file on a fork
cd contracts-portal9 && forge test --match-path test/deploy/ArgusV6DeployConfig.t.sol -vv
```

- `ARC_RPC_URL`, if set, is tried first; then thirdweb (getLogs range up to 1,000 blocks) and drpc (its free plan
  refuses ranges much over ~500 blocks, so it is only a fallback).
- Every response at a fixed block is cached under `$TMPDIR/portal9-deploy-config-cache`; a re-run at the same blocks
  makes one request (`eth_chainId`). Log chunks are aligned to 1,000-block boundaries, so a head run reuses the pin's.
- 429s and 5xx back off exponentially (1 s doubling to 60 s). Two other windows share the free RPCs.
- A full 7-day run is ~2,400 `eth_getLogs` calls at the pin and ~150 more at a head ~75k blocks later.
- `--measurements <path>` keeps the raw per-pool numbers (default `$TMPDIR/portal9-deploy-measurements.json`).
- `--history-days` shortens the history (smoke runs only; the proposal uses 7).

## What is measured, per pool, at each block

| Field | How |
|---|---|
| venue kind, token order, fee, tick spacing | `token0()`, `token1()`, `fee()`, `tickSpacing()` (v4: the `PoolKey`) |
| observation cardinality / cardinalityNext | `slot0()` (v3 7 fields, Aero Lite 6 fields) |
| current in-range liquidity | `liquidity()`; v4: `eth_getStorageAt` on the PoolManager, pool state slot `keccak(id, 6)` + 3 |
| oldest observation's age | `observations((index + 1) % cardinality)` (slot 0 if that one is not initialised) vs the block timestamp |
| 7-day liquidity min / median / max | Reconstructed from logs: L and tick at the start block (`eth_call` at that block), then every `Swap` (sets L and tick), `Mint`/`Burn` (v4: `ModifyLiquidity`) whose range holds the current tick (changes L). Weighted by blocks (Arc blocks are ~0.507 s and near-uniform). The end value is compared with `liquidity()` at the block and the result is printed (`reconstructionMatches`) |
| harmonic-mean L over the proposed window, TWAP | `observe([w, 0])`, the same arithmetic as `ArgusV6TwapReaderBase.read` |
| swaps / swap blocks in 7 days | the same logs |

## Rules (the proposal)

1. **`twapWindow` ceiling** = `min(cardinality − 1, oldest observation age)`, rounded down to whole minutes. The reader
   refuses `cardinality < twapWindow + 1`, and `observe` reverts `OLD` past the oldest observation. Arc block
   timestamps are whole seconds and blocks ~0.5 s, so a pool writes at most one observation per second: a window of
   `cardinality − 1` seconds can never be pushed past the oldest observation, even by dust swaps every block.
2. **`twapWindow`** = the shortest whole-minute window whose manipulation cost (below) exceeds `$10,000`, never below
   600 s (the value P1a–P2b tested on; ~ the bond's 1,200-block far interval), never above the ceiling. If even the
   ceiling does not reach $10,000 the pool is **flagged** and the ceiling is proposed.
3. **`minLiquidity`** (raw L) = `25%` of the 7-day minimum, and never above the current value: for a TWAP pool never
   above the harmonic-mean L over the proposed window at the block (else the pool would fail its first read); for v4
   never above current in-range L. A 7-day minimum below 10% of the median (a transient drain) is **flagged**.
4. **v4 cross-check pools**: `twapWindow = 0` (R-QR-3); `minLiquidity` by rule 3; no cost estimate (a v4 pool can be
   moved and restored inside one transaction, which is why it never prices alone).
5. **`minCrankRaw`** = `ceil($1 / price)` in raw units, at the price the registry computes from the proposed pools at
   the block (1 pool: its TWAP; two TWAPs: their mean; TWAP + v4: the TWAP). USDC = `1e6`.
6. **Baskets**: $0.50 of each constituent per whole basket at the block's prices (a $1 basket), rounded to the nearest
   raw unit. Expected USD value and the registry's admission `minCrankRaw` (`ceil(1e36 / price)`) are recorded.

All knobs are constants at the top of `measure.py`.

## Cost model (and its limits)

Reference attack: hold the quote's USD price **5% off** for the whole window. In a constant-L range, one push of the
price from `P0` to `P1` costs the attacker, valued at `P0`, `loss = L(√P1 − √P0)² / √P1` (what arbitrage takes back)
plus the pool fee on the notional pushed. The cheaper direction is used. The price has to be re-pushed after every
arbitrage; arbitrage is assumed to happen as often as the pool traded over the 7 days (mean interval between blocks
with a swap). So `cost(W) = per-push × (1 + W / interval)`, with `L` = the 7-day **minimum** (the cheapest moment).
`costAtFloorUsd` repeats it at `L = minLiquidity` (the thinnest pool the registry would still accept).

Limits, stated: constant L across the 5% move (liquidity just outside the range is ignored, so a thin range edge makes
the real cost lower); arbitrage frequency is historical; an attacker could instead spike the price harder for part of
the window (the arithmetic-mean tick is linear in tick), which this model does not price; the 2-pool band
(`maxDeviationBps`) is not credited. It ranks pools and sizes windows; it is not a security proof.
