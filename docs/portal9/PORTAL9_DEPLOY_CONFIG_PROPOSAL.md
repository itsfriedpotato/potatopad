# Portal 9: deploy config proposal (spec v2.16 §0 item 10b)

- **Date:** 2026-10-03. **Run:** R12b (W1).
- **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.16_2026-10-03.md` (v2.16, 184,937 bytes, SHA-256 `92992ac663d8c4852057b4a2b11a63ace5f85ddd48ce311d085ef3c2860c3b38`), copied `cmp`-identical from `~/Desktop/Agent Mac/outputs/`. v2.8–v2.14 are kept.
- **Branches and commits** (nothing pushed):
  - `portal9/p2b-baskets`: `f9b47bd8` "Portal 9 docs: spec v2.16", on `97d9ea3a`. README lines 3 and 6 and REQUIREMENTS line 3 replaced with the given text; R-BSK-1 OPEN → DECIDED (v2.16 Q8, the only status change); R-BSK-1/2/3/5/6/7 notes carry §0.8's answers.
  - `portal9/deploy-config`, created from `f9b47bd8`: "Portal 9 deploy config proposal (§0 10b)" (this report).
- **Hard rules:**
  - No deploys, no broadcasts, no keys. RPC use was read-only (`eth_call`, `eth_getLogs`, `eth_getBlockByNumber`, `eth_getStorageAt`, `eth_chainId`, `eth_blockNumber`; the tool refuses any other method) and forks. 2,632 requests in the measuring run, every response cached under `$TMPDIR`; 429s backed off.
  - `src/` and `foundry.toml` are untouched. Nothing was deleted. Scratch went under `$TMPDIR`.
  - `argus-portal9-w2`, `argus-portal9-w3`, `contracts-ark/` and `portal8-baseline/` were not touched.
- **What M approves:** the checklist in §7. Nothing here is final until then; the JSON says `"status": "PROPOSED"`.

## 1. Summary

- **Measured at block 23,926,200** (2026-10-02 19:03:33 UTC; the line's pin) **and re-checked at head 24,004,120** (2026-10-03 06:02:24 UTC). **Every proposed value still holds at the head** (window ≤ cardinality − 1; `minLiquidity` ≤ the harmonic-mean L over the window, v4: ≤ current L).
- **Nine price pools** (seven TWAP, two v4 cross-checks) on the R-QR-4 routes of the six non-USD quotes. Counted from the R-QR-4 table (1 + 2 + 2 + 2 + 1 + 1); every v4 pool id re-derived from its `PoolKey` and matched to the spec's id.
- **7-day liquidity history from logs** (1,191,970 blocks, Arc's measured 0.5074 s/block): every `Swap`/`Mint`/`Burn` (v4 `ModifyLiquidity`) replayed from the start block's state. **For all nine pools at both blocks the replayed end value equals `liquidity()` exactly**, so the min / median / max are exact, not sampled.
- **Windows:** WETH, EURC, cirBTC ×2 at **600 s**; ARGUS **1,200 s**; XAUM **960 s** and GBPA **840 s** (their maximum).
- **Flagged (§5):**
  - **XAUM and GBPA: no window satisfies both rules.** At the 7-day-minimum liquidity, holding the price 5% off costs $214 (XAUM) and $38 (GBPA) over the longest window their cardinality allows. XAUM's in-range depth is thin (a 5% push needs ~$2,000 of notional at its 7-day minimum, despite $289k in the pool); GBPA's minimum is a drain.
  - **EURC (Aero Lite) and GBPA: the 7-day minimum is a drain** (EURC below 10% of its median for ~3.2 h of the week, GBPA for ~8.6 h). "25% of the 7-day minimum" then gives a floor that would **not** catch the very event R-QR-3's per-read check exists for (the GBPA drain it cites). An alternative (25% of the 7-day median) is computed for every pool and holds at both blocks; recommended for these two (Q1).
  - **ARGUS (v3):** the window reaches $10,610, just over $10k, at the 7-day minimum; at its `minLiquidity` floor it is $2,653.
- **The check test passes:** `test/deploy/ArgusV6DeployConfig.t.sol`, 4 tests on the Arc fork at the pin, applying the JSON exactly. All seven quotes price ok at exactly the JSON's prices, and all nine pools also read on their own (worst cold read 79,586 gas). Both baskets price within 0.0001% of $1.00. The worst cold bond refresh is 117,370 gas (USDC/ARGUS basket) against the 150,000 cap.
- **`make ci` green at both commits** (§6).

## 2. Per pool: measured → proposed

Block 23,926,200. L is raw in-range liquidity. "Oldest" is the age of the oldest stored observation. "Swap blocks" are blocks with at least one swap in the 7 days; the arbitrage interval is 7 days divided by that count. Costs are the §3 model (5% move, $10,000 target). TVL is the pool's two token balances at spot. Exact integers are in the JSON (`pricePools[].measured`).

| Quote | Pool | Venue | Card. / next | Oldest (s) | L now | L 7d min / median / max | TVL | Swap blocks (arb every) |
|---|---|---|---|---|---|---|---|---|
| WETH | `0x6f30…96fc` | Aero Lite TWAP | 900 / 900 | 18,730 | 1.23e17 | 9.33e16 / 1.66e17 / 2.75e17 | $582,986 | 18,847 (32.1 s) |
| EURC | `0xbe08…b7fa` | Aero Lite TWAP | 900 / 900 | 102,230 | 5.78e13 | **2.69e12** / 1.75e14 / 2.96e14 | $413,831 | 6,533 (92.6 s) |
| EURC | `0xeb0f…d1ae` | v4 cross-check | — | — | 4.89e12 | 2.37e12 / 1.03e13 / 1.27e13 | (PoolManager) | 10,292 |
| cirBTC | `0x8291…db41` | Uniswap v3 TWAP | 3,600 / 3,600 | 37,563 | 4.13e11 | 3.97e11 / 4.12e11 / 1.87e12 | $11,531,209 | 83,307 (7.3 s) |
| cirBTC | `0xd945…2782` | Aero Lite TWAP | 900 / 900 | 11,632 | 5.46e11 | 2.53e11 / 4.78e11 / 1.55e12 | $929,882 | 13,986 (43.2 s) |
| ARGUS | `0x6a3b…1e02` | Uniswap v3 TWAP | 4,500 / 4,500 | 469,242 | 3.25e18 | 2.96e18 / 3.67e18 / 1.80e19 | $643,191 | 16,426 (36.8 s) |
| ARGUS | `0xb3f4…00cc` | v4 cross-check | — | — | 1.34e19 | 6.53e18 / 1.34e19 / 2.60e19 | (PoolManager) | 17,195 |
| XAUM | `0x5e82…8a52` | Uniswap v3 TWAP | 1,000 / 1,000 | 438,989 | 5.05e15 | 1.25e15 / 5.05e15 / 4.61e16 | $289,232 | 2,125 (284.6 s) |
| GBPA | `0x5e93…02ae` | Aero Lite TWAP | 900 / 900 | 607,859 | 1.60e13 | **2.55e10** / 1.60e13 / 1.60e13 | $161,122 | 851 (710.7 s) |

| Quote | Pool | Cost of one 5% push at 7d-min L (notional) | Window needed | **`twapWindow`** | Cost over it | **`minLiquidity`** (25% of 7d min) | Cost at that floor | Alternative: 25% of median | Reason |
|---|---|---|---|---|---|---|---|---|---|
| WETH | Aero | $2,924 ($118,966) | 96 s | **600** | $57,598 | **2.33e16** | $14,400 | 4.15e16 | floor 600 s binds |
| EURC | Aero | $1,727 ($70,505) | 463 s | **600** | $12,923 | **6.73e11** | **$3,231** | 4.37e13 | floor 600 s binds; min is a drain |
| EURC | v4 | — | — | **0** | — | **5.92e11** | — | 2.57e12 | v4: window 0, cross-check only |
| cirBTC | v3 | $6,887 ($284,570) | 7 s | **600** | $576,028 | **9.93e10** | $144,007 | 1.03e11 | floor 600 s binds |
| cirBTC | Aero | $4,436 ($181,068) | 87 s | **600** | $65,987 | **6.32e10** | $16,497 | 1.20e11 | floor 600 s binds; same window as the v3 pool (two TWAPs, mean) |
| ARGUS | v3 | $316 ($9,263) | 1,141 s | **1,200** | $10,610 | **7.40e17** | **$2,653** | 9.18e17 | cost binds; 1% fee pool |
| ARGUS | v4 | — | — | **0** | — | **1.63e18** | — | 3.35e18 | v4: window 0, cross-check only |
| XAUM | v3 | $49 ($1,991) | **58,061 s** | **960** (max) | **$214** | **3.13e14** | **$54** | 1.26e15 | **infeasible**: max window proposed |
| GBPA | Aero | $18 ($724) | **402,967 s** | **840** (max) | **$38** | **6.37e9** | **$10** | 3.99e12 | **infeasible** at the drained min; $24,085 at median L |

- Window ceiling = `min(cardinality − 1, oldest observation age)`, whole minutes: 840 (900-card pools), 960 (XAUM), 3,540 (cirBTC v3), 4,440 (ARGUS v3). Oldest observations are 3–169 hours old, so the cardinality is always the binding limit.
- `cardinalityNext` = cardinality on every pool: no increase is pending.
- **Spec drift, measured:** §0 item 10b says "six of seven route pools allow ≤ 899–999 s today". At the pin, 5 of the 7 TWAP pools have cardinality 900–1,000; **cirBTC v3 has 3,600 and ARGUS v3 4,500** (raised since 23,700,928).
- **At the head (24,004,120)** the rules would propose the same windows for all nine pools and the same floors for seven; cirBTC v3's floor would be 0.005% higher and ARGUS v4's 13.5% higher (its head-week minimum is higher). See `headCheck.headProposalWouldBe` in the JSON. No head value crosses a proposed one.

## 3. How the values were chosen (rules and cost model)

Full text: `tools/deploy-config/README.md`.

1. **`twapWindow`.** The shortest whole-minute window over which a 5% hold costs more than $10,000. Never under 600 s, the value P1a–P2b tested on (~ the bond's 1,200-block far interval). Never over `min(cardinality − 1, oldest age)`. Arc timestamps are whole seconds and blocks are ~0.5 s, so a pool writes at most one observation per second. A window of `cardinality − 1` therefore cannot be pushed past the oldest observation (`observe` → `OLD`), even by dust swaps every block. If no window qualifies, the pool is flagged and the maximum is proposed (the most conservative value).
2. **`minLiquidity`** = 25% of the 7-day minimum (the run's rule). It is never above the current value: for a TWAP pool, never above the harmonic-mean L over the proposed window at the pin, which is what the reader compares; for v4, never above current L.
3. **v4 pools:** `twapWindow = 0` (R-QR-3); no cost (moveable within one transaction, which is why they never price alone).
4. **Cost model.** In a constant-L range, pushing the price from `P0` to `P1` and letting arbitrage restore it loses `L(√P1 − √P0)²/√P1` (valued at `P0`), plus the pool fee on the notional pushed. The cheaper direction is taken. The push is repeated after each arbitrage, and arbitrage is assumed as frequent as trading was over the week. So `cost(W) = per-push × (1 + W / interval)`, computed at the 7-day **minimum** L (the cheapest moment).
   - **Limits:** it ignores liquidity just outside the range (a thin edge makes the real cost lower) and harder, shorter spikes (the mean tick is linear in tick). It does not credit the two-pool band. It ranks pools and sizes windows; it is not a proof.

## 4. Per quote, baskets, line values

**Quotes** (prices: the registry's own rule on the proposed pools at the pin; the fork test reproduces each one to the wei):

| Quote | Address | Decimals | isUsd | Route (R-QR-4) | Band | Price at pin | **`minCrankRaw`** ($1, rounded up) |
|---|---|---|---|---|---|---|---|
| USDC | `0x3600…0000` | 6 | **true** | — ($1) | — | $1.000000 | **1,000,000** |
| EURC | `0xbEf5…21c1` | 6 | false | Aero TWAP + v4 cross-check | 25 bps | $1.125575 | **888,435** |
| cirBTC | `0x171A…bAA0` | 8 | false | v3 TWAP + Aero TWAP (mean) | 25 bps | $84,207.01 | **1,188** |
| XAUM | `0x178b…C349` | 18 | false | v3 TWAP | — | $4,141.39 | **241,464,954,440,754** |
| WETH | `0x128c…4EDB` | 18 | false | Aero TWAP | — | $2,664.60 | **375,291,214,969,264** |
| ARGUS | `0xeCe5…cb3c` | 18 | false | v3 TWAP + v4 cross-check; `FLAG_FEE_ON_TRANSFER` (by-name exception, R-QR-6) | 500 bps | $0.016077 | **62,202,229,300,080,814,174** |
| GBPA | `0xbBe6…DF8b` | 6 | false | Aero TWAP | — | $1.323641 | **755,493** |

**Standard baskets (BSK-1: Safe-created).** Each is $0.50 of each constituent per whole basket (a $1 basket) at the pin. The registry sets each basket's `minCrankRaw` at admission ($1 of basket, v2.16 Q3).

| Basket | Unit amounts per 1e18 basket | Value at pin (fork) | Admission `minCrankRaw` |
|---|---|---|---|
| USDC/EURC 50/50 (`bUSDC-EURC`) | 500,000 USDC raw (0.5) + 444,217 EURC raw (0.444217) | $0.999999584 | ~1.0000004e18 |
| USDC/ARGUS 50/50 (`bUSDC-ARGUS`) | 500,000 USDC raw + 31,101,114,650,040,410,112 ARGUS raw (31.10) | $1.000000000 | ~1.0e18 |

- Other candidates (listed, not proposed): USDC/cirBTC, USDC/XAUM, USDC/WETH, EURC/GBPA (50/50 each), USDC/cirBTC/XAUM (⅓ each). The ones with XAUM or GBPA inherit §5's flags.
- **USDC/ARGUS:** per v2.16 Q6 a Zap sell delivers USDC + ARGUS (no v4 legs in v1).

**Line values (§10 step 4).**

| Item | Value | Where it lands |
|---|---|---|
| `launchFee` | 0 | LineControl `setLaunchFee` (R-LC-5; also the default) |
| `treasuryBps` | 3,000 | LineControl `setTreasuryBps` (R-LC-2; also the default) |
| DEX factories for `markPool` | Uniswap v3 `0xf0db…3918` `V3_FEE`; Aero Lite `0xb89d…1d03` `CL_TICKSPACING`; Uniswap v2 `0x89e5…9eba` `V2` | LineControl `addDexFactory` (R-LC-3) |
| Price venues | v3 → `ArgusV6UniV3TwapReader`; Aero Lite → `ArgusV6AeroLiteTwapReader`; PoolManager → `ArgusV6UniV4SpotReader` | registry `setPriceReader` + `setPriceVenue` |
| Price-read gas cap | 150,000 (default) | registry |
| `buybackBps` | 8,000 (R-FR-2 default; no call) | FeeRouter |
| Identity providers | `x`, `github` (DEC-5) | IdentityClaims (other window; not in this test) |
| Identity signers | 3 signers, threshold 2, **empty at deploy**; the Safe calls `setSignerSet` before unpausing (v2.14) | IdentityClaims (other window) |
| Zap pool whitelist | EURC Aero `0xbe08…b7fa`, ARGUS v3 `0x6a3b…1e02` (the constituent legs of the two baskets; no v4) | Zap `setPoolWhitelisted` |
| One-shot setters | registry and router `setBasketFactory(basketFactory)` (v2.16 Q1) | — |
| Safe, pauser, deployer, buyback / team wallets, lock vault | **null**: not given by the spec; the Safe fills them before P7 | — |

## 5. Flagged pools

1. **XAUM v3 `0x5e82…8a52`: no window satisfies both rules.**
   - At the 7-day-minimum L, a 5% hold over 960 s costs ~$214; reaching $10,000 needs ~58,000 s (~16 h).
   - Even at median L it is $863. Its TVL ($289k) passes R-QR-4's $30k–$50k admission bar, but almost none of it is in range.
   - Raising cardinality does not help: a 16 h TWAP is unusable.
   - Options: admit as §10 says and disclose; defer XAUM's admission (R-QR-4: "Admission is the Safe's decision"); or wait for a deeper pool. → Q2.
2. **GBPA Aero `0x5e93…02ae`: no window satisfies both rules at the 7-day minimum.**
   - The pool sat at ~0.16% of its normal liquidity for ~8.6 h of the week (60,994 blocks below 10% of its median).
   - At median L, 840 s costs $24,085. At a 25%-of-median floor it is ~$6,000, under $10k.
   - Reaching $10k at that floor needs ~2,160 s (whole arbitrage rounds, whole minutes), so cardinality ≥ 2,161. Anyone can raise it with `increaseObservationCardinalityNext`; P1a's griefed-read measurement covers up to 65,535 under the 150,000 cap. → Q3.
3. **EURC Aero `0xbe08…b7fa`: the 7-day minimum is a drain** (2.69e12 against a 1.75e14 median; ~3.2 h below 10%).
   - Under the run's rule, `minLiquidity` = 6.73e11 and the window costs $3,231 at that floor.
   - With 25% of median (4.37e13), the floor catches the drain: EURC launches pause during one (v4 never prices alone) and its bond keeps the cached level. → Q1.
4. **ARGUS v3:** passes ($10,610 over 1,200 s at the 7-day minimum), but only $2,653 at its floor (thin: one 5% push is ~$9,300 of notional). The 5% two-pool band against the v4 pool is the second line.
5. **WETH, cirBTC Aero:** pass at the window, $14,400 / $16,497 at their floors (above $10k). **cirBTC v3:** passes comfortably.

## 6. Tests and CI

- **`test/deploy/ArgusV6DeployConfig.t.sol`** (Arc fork at 23,926,200; reads the JSON through the existing `fs_permissions` read of `../docs/portal9`). It deploys LineControl, QuoteRegistry, the three readers, FeeRouter, BasketFactory and Zap, then applies the file exactly: venues, readers, gas cap, seven quotes with their flags and `minCrankRaw`, every price pool, the line values, DEX factories, the Zap whitelist and both baskets (through the Safe-only factory, with its test transfer).
  - `test_deployConfig_everyQuotePricesOk`: every quote prices ok, equal to the JSON's price (0.01% tolerance; all match to the wei), and `minCrankRaw = ceil($1)`.
    - **Every registered pool also reads on its own**, cold, under the cap. A two-pool quote prices from one pool if the other fails, so this is the only way a broken second pool shows.
    - Stored windows and floors equal the file's. Cold reads: TWAP 58,953–79,586 gas; v4 8,010 / 8,261.
  - `test_deployConfig_basketsCreateAndPrice`: both baskets create and price within 0.5% of their expected USD value (measured 0.00004% and 0.0000%). Their admission `minCrankRaw` matches the file within 0.5%.
  - `test_deployConfig_bondRefreshUnderGasCap`: each quote and basket, from the clean state (zero → nonzero bond writes, the worst case), with every account cooled.
    - `refreshBondPrice` succeeds and stays under the cap per pool read: EURC 107,598, cirBTC 111,351, XAUM 102,689, WETH 96,110, ARGUS 114,243, GBPA 105,760.
    - Baskets: USDC/EURC 110,725, USDC/ARGUS 117,370. Cap 150,000.
  - `test_deployConfig_lineValues`: `launchFee` 0, `treasuryBps` 3,000, the three DEX factories with their kinds, cap 150,000, `buybackBps` 8,000. The Zap whitelist is exactly the baskets' non-USD constituent legs.
- **`make ci`:** green at `f9b47bd8` (275 tests) and at the deploy-config commit (**279 tests**). `forge build -D warnings`, the size gate (no source change, sizes unchanged) and `check-reqs` (79/107 on-chain MUSTs cited, unchanged) all pass.
- **The measurement is reproducible:** re-running at the same blocks rewrites a byte-identical JSON from the cache.

## 7. What M must approve (checklist)

- [ ] **The policy:** $10,000 target, a 5% reference move, `minLiquidity` = 25% of the 7-day minimum, 600 s minimum window, whole minutes.
- [ ] **Windows:** WETH 600, EURC 600, cirBTC 600 / 600, ARGUS 1,200, XAUM 960, GBPA 840 (v4 pools 0).
- [ ] **`minLiquidity`, rule or alternative (Q1):** the JSON carries the rule's values. Recommended: switch the EURC Aero and GBPA pools to 25% of their 7-day median (4.37e13 and 3.99e12), which holds at the pin and the head. Optionally switch all nine (the `altMinLiquidity25pctMedian` values in the JSON).
- [ ] **XAUM (Q2):** admit at 960 s with disclosure, or defer its admission.
- [ ] **GBPA (Q3):** accept 840 s; or raise the pool's cardinality to ≥ 2,161 before deploy and use 2,160 s; or defer.
- [ ] **`minCrankRaw`** per quote as in §4 (re-measure at P7: it is $1 at the pin's prices).
- [ ] **Baskets:** USDC/EURC and USDC/ARGUS, each a $1 basket at the pin (Q4); other candidates not proposed.
- [ ] **Line values:** as in §4 (§10 step 4; none of them is new).
- [ ] **Zap whitelist:** EURC Aero and ARGUS v3 only.
- [ ] **Fill the null addresses** (Safe, pauser, deployer, buyback and team wallets, lock vault) before R17 reads the file.
- [ ] **Re-run at P7** against the head (below) and approve the diff.

## 8. Questions for M

| # | Question | Proposed answer |
|---|---|---|
| Q1 | For pools whose 7-day minimum is a drain, is `minLiquidity` 25% of the minimum (the run's rule; the floor then misses the drain R-QR-3 cites) or 25% of the median (the floor catches it; launches on that quote pause while drained)? | Median for EURC Aero and GBPA (65× and 626× higher than the rule); the rule elsewhere (the two differ by 1.0–4.3× there) |
| Q2 | XAUM fails the $10k test at any allowed window (in-range depth is thin). Admit at deploy? | Defer, or admit with disclosure if the Safe wants all seven at P7 |
| Q3 | GBPA: raise its cardinality (≥ 2,161) to allow a 2,160 s window, or accept 840 s? | Raise it (one cheap transaction anyone can send), if Q1 takes the median floor |
| Q4 | Standard basket unit: $1 at creation (0.5 + 0.5)? The P2b tests used $2 ($1 + $1) | $1 |
| Q5 | Is 5% the right reference move for the $10k test? It drives every window. At 2% the costs are ~6× lower (loss ∝ move²); at 10%, ~4× higher | Keep 5% |

## 9. Re-running (P7)

```bash
# from the repo root; read-only; ~20 min cold for 7 days of logs, seconds when cached
python3 tools/deploy-config/measure.py --block <head> --no-head --write
cd contracts-portal9 && forge test --match-path test/deploy/ArgusV6DeployConfig.t.sol -vv   # after moving PIN to <head>
```

- `tools/deploy-config/measure.py` and `rpc.py` use the Python 3 standard library only. Without flags the tool measures the pin and the head and re-checks the proposal at the head.
- `ARC_RPC_URL` is tried first if set. Responses are cached under `$TMPDIR/portal9-deploy-config-cache`.
- The method and its limits: `tools/deploy-config/README.md`.

## 10. Files

- New: `docs/portal9/deploy/portal9-deploy-config.json` (24,134 bytes), `contracts-portal9/test/deploy/ArgusV6DeployConfig.t.sol`, `tools/deploy-config/{measure.py,rpc.py,README.md}`, this report.
- Changed: `docs/portal9/README.md` (one row in "Other files"), `docs/portal9/REQUIREMENTS.md` (notes column of R-QR-3 and R-QR-4 only).
- Nothing to delete. The cache and raw measurements (`$TMPDIR/portal9-deploy-measurements.json`) are outside the repo.

## 11. v2.18 applied

- **Date:** 2026-10-03. **Run:** R17 Part A (W1). **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.18_2026-10-03.md` (v2.18, 192,432 bytes, SHA-256 `5226c6c2e9279699c3288acf0a18004fe6bb0b0bea439b81dcba73a6eb36662e`), copied `cmp`-identical; v2.8–v2.16 kept. §0.10 answers §8's questions. Sections 1–10 above are the R12b proposal as it was and are not rewritten.
- **What changed** (all in `tools/deploy-config/measure.py`; the JSON is regenerated from the `$TMPDIR` cache, pin 23,926,200, head 24,004,120, and a second run rewrites it byte-identical: 28,780 bytes, SHA-1 `233d93c3…`):
  1. **`minLiquidity` = 25% of the 7-day time-weighted median L for every pool** (Q1), never above the harmonic-mean L over the window at the pin (TWAP) or current L (v4). The run-1 value (25% of the minimum) is kept as `measured.altMinLiquidity25pctMin`. Time-weighted = block-weighted (Arc blocks near-uniform, 0.5074 s); see the tool README.
  2. **`admitAtDeploy`** per quote (Q2, Q3): `false` for XAUM and GBPA, each with `notAdmittedReason`; `true` for USDC, EURC, cirBTC, WETH, ARGUS. XAUM's and GBPA's measurements and values stay in the file.
  3. **Baskets** (Q4): USDC/EURC and USDC/ARGUS only, $1 at the pin (unchanged values); the "other candidates" list is no longer written.
  4. **Headroom** recorded per pool at the pin (`measured.headroomAtPin`) and at the head (`headCheck.headroomOfPinFloors`); a pool under 1.5× is flagged.
  5. Windows, `minCrankRaw`, line values, routes, Zap whitelist: unchanged (approved as proposed).
- **The pin's floors still hold at the head** (`headCheck.proposedValuesHold: true`, no problems).

### 11.1 New floor per pool and headroom

L is raw in-range liquidity. "Harmonic" is the harmonic-mean L over the pool's window (what the reader compares; v4 has none and compares current L). Headroom = value / floor. Cost at floor = the §3 model at `L = minLiquidity` over the window.

| Quote | Pool | **New `minLiquidity`** (25% of 7d median) | Old (25% of 7d min) | Cost at new floor | Pin: L now / harmonic | **Pin headroom** L now / harmonic | Head: L now / harmonic | **Head headroom** L now / harmonic |
|---|---|---|---|---|---|---|---|---|
| WETH | `0x6f30…96fc` Aero | 41,518,522,302,463,840 | 23,320,292,117,985,964 | $25,636 | 1.229e17 / 1.232e17 | 2.96× / 2.97× | 2.412e17 / 2.942e17 | 5.81× / 7.09× |
| EURC | `0xbe08…b7fa` Aero | 43,694,589,724,216 | 672,910,891,111 | $209,779 | 5.780e13 / 1.221e14 | **1.32×** / 2.79× | 3.581e14 / 3.298e14 | 8.20× / 7.55× |
| EURC | `0xeb0f…d1ae` v4 | 2,570,616,157,231 | 592,057,478,076 | — | 4.889e12 / — | 1.90× | 4.941e12 / — | 1.92× |
| cirBTC | `0x8291…db41` v3 | 102,907,176,546 | 99,276,930,149 | $149,273 | 4.125e11 / 4.125e11 | 4.01× / 4.01× | 4.125e11 / 4.125e11 | 4.01× / 4.01× |
| cirBTC | `0xd945…2782` Aero | 119,510,927,052 | 63,164,856,497 | $31,213 | 5.461e11 / 5.817e11 | 4.57× / 4.87× | 1.015e12 / 1.034e12 | 8.49× / 8.66× |
| ARGUS | `0x6a3b…1e02` v3 | 917,962,724,001,284,736 | 740,265,239,460,717,824 | **$3,289** | 3.249e18 / 3.249e18 | 3.54× / 3.54× | 3.253e18 / 3.251e18 | 3.54× / 3.54× |
| ARGUS | `0xb3f4…00cc` v4 | 3,346,795,568,928,216,576 | 1,632,308,181,839,690,752 | — | 1.337e19 / — | 4.00× | 1.239e19 / — | 3.70× |
| XAUM *(not at deploy)* | `0x5e82…8a52` v3 | 1,262,175,327,464,691 | 313,233,722,316,036 | $216 | 5.049e15 / 5.049e15 | 4.00× / 4.00× | 5.049e15 / 5.049e15 | 4.00× / 4.00× |
| GBPA *(not at deploy)* | `0x5e93…02ae` Aero | 3,989,017,985,911 | 6,367,229,913 | $6,021 | 1.596e13 / 6.656e12 | 4.00× / 1.67× | 1.596e13 / 1.596e13 | 4.00× / 4.00× |

- **Flag: EURC Aero `0xbe08…b7fa` is the only pool under 1.5×**, at the pin only: current L is 1.32× the new floor (the spec expected ~1.3×). Its harmonic L over 600 s is 2.79×, so the pool reads at the pin; a further ~24% fall in current L sustained over the window would make EURC stop pricing (the v4 cross-check never prices alone), which pauses EURC launches while the bond keeps its cached level (R-QR-3, R-MCAP-7). At the head it is 8.20× / 7.55×. R-QR-4b's monitor is what catches it.
- Every other admitted pool is ≥ 1.90× at both blocks. EURC v4 (1.90×) is the next-thinnest; a cross-check failing only drops the band check (the Aero TWAP then prices alone, R-QR-3).
- ARGUS v3 at its new floor: $3,289 to hold 5% over 1,200 s (was $2,653 at the old floor). The 5% band against the v4 pool remains the second line (§5 item 4).

### 11.2 Fork check (`test/deploy/ArgusV6DeployConfig.t.sol`, Arc fork at 23,926,200)

5 tests, all pass. Only `admitAtDeploy` quotes are admitted; every other check is kept.

- `test_deployConfig_xaumGbpaNotAdmitted` (new): XAUM and GBPA carry `admitAtDeploy: false` and a reason, their pools are still in the file, `reg.admitted` is false for both, and exactly the five others are admitted.
- `test_deployConfig_everyQuotePricesOk`: the five price ok at the file's price; every registered pool reads on its own under the cap, cold: EURC 70,441 / 8,010, cirBTC 76,694 / 68,423, WETH 58,953, ARGUS 79,586 / 8,261.
- `test_deployConfig_basketsCreateAndPrice`: USDC/EURC $0.999999584, USDC/ARGUS $1.000000000 (within 0.5%).
- `test_deployConfig_bondRefreshUnderGasCap`: EURC 107,598, cirBTC 111,351, WETH 96,110, ARGUS 114,243; baskets 110,725 / 117,370; cap 150,000.
- `test_deployConfig_lineValues`: unchanged.

### 11.3 Docs

- `docs/portal9/README.md` lines 3 and 6, `REQUIREMENTS.md` line 3: the v2.18 text. **R-QR-3 OPEN → DECIDED** (v2.18 §0.10: values approved, re-measured at P7), the only status change; R-QR-3 and R-QR-4 notes carry §0.10.
- `tools/deploy-config/README.md`: the v2.18 rules (median floor, headroom, `admitAtDeploy`, two baskets).
