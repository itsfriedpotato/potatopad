# RA-C-1: the bond read's tail on every first-party path (measured 2026-10-13, session (ai)): STOPPED

M's ruling (2026-10-13, option A): `BOND_READ_RESERVE` = ceil(worst tail × 1.2), rounded up to the next 1,000, covering
every first-party swap path and Universal Router routes up to three hops. **STOP condition 1 holds: the computed value
is 1,010,000, above the 350,000 limit.** No `src/` change was made. The measurement is
`RA-C-1_first_party_tail_measurement.patch` (apply on `41aa81a6`: it generalizes `BondTailFixture` and adds
`test/fullline/fork/BondReadFirstParty.t.sol`, measure-only tests); it is not in the test tree.

## Which paths read

The hook reads the bond only on public-class swaps (`ArgusV6TaxHook._class`, `afterSwap`'s `if (p.publicClass)`):

| Path | Class | Reads? |
|---|---|---|
| Portal seed buy (`SEED`) | FULL | never |
| Portal opening buy (`OPENING`), with or without the dev lock | SURCHARGE-ONLY | never |
| Lane executor cranks (the keeper's `crankBuy` / `crankLiquidity`) | FULL | never |
| Escrow, FeeRouter | FULL | never |
| Zap `buy` / `sell` (sender = the Zap) | public | yes |
| Universal Router routes (any wallet) | public | yes |
| `TaxHook.refreshBond()` (anyone, top-level call) | n/a | yes, the hook is the outer frame |
| `QuoteRegistry.refreshBondPrice` (the keeper's insurance duty) | n/a | no reserve involved |

## Method

On the pinned fork (23,926,200), every call its own transaction (`isolate = true`), `--threads 1`. The line is the
production shape: ARGUS is the registry's fee-on-transfer exception, and WETH, cirBTC, XAUM and ARGUS are admitted with
the P2b fork's routes. The Zap whitelists the five real Arc pools: EURC and WETH on Aero Lite CL; cirBTC, XAUM and ARGUS
on Uniswap v3. Baskets come through the real factory at $1 a unit, and launches are armed as `BondLatchGasSweep._arm`
does (refresh due, open tick past the level).

The committed method (`_tailAt`) under-measures the Zap in two ways, both found in this window.

1. **Fail mode.** I-16's worst case on chain is a registry that uses its whole stipend and *fails* (out of gas). The
   committed probe returns after a REAL read, so every account and slot the read warmed stays warm (EIP-2929). When the
   read fails, all of that is rolled back, and the Zap's legs and transfers pay cold prices again.
   - The Zap sell with three legs: 838,824 with a failing read vs 650,368 with a returning read (keep metric).
   - UR single-hop goes the other way: 140,705 vs 155,214, because a failed read skips the level write and its events.
   - So both modes are measured, and the worse one counts.
2. **The capped stipend.** The keep-bisection tail (60,000 + keep) is exact only while the stipend is below
   `BOND_READ_GAS`. At the Zap's limits the hook holds far more than 60,000 + 600,000. The stipend is then capped, the
   hook keeps the excess, and the metric does not count it. Example: at 1.3M with 781,000 held back, a returning read
   needed between 2k and 100k more than 781,000, while the metric said 625,373.

**The measurement used here:** `_requiredReserve`. At each gas limit, bisect (to 500 gas) the hook's reserve itself
(patched in its runtime) for the smallest value at which the call completes while the registry uses everything it is
given:
- **fail:** it burns all its gas and reverts;
- **real read:** a REAL read, then it burns down to 100 gas and returns.

Completion is monotone in the reserve, and the threshold is min(tail, the hook's gas at the read): above the hook's gas
there is no read. So this is exactly the reserve the limit needs, capped stipend or not. On UR it agrees with the
committed method, which is slightly conservative there: single-hop 147,052 vs 155,214; two-hop 160,038 vs 169,752;
three-hop 213,906 vs 223,720.

**Limits measured:**
- UR: 450k–1.2M (8 limits).
- Zap: from the wallet estimate (the lowest limit at which the call completes with the real registry, as
  `eth_estimateGas` finds it) in 25,000 steps to +300,000, then +400k, +500k, +750k, +1M and 3M.

## Results: the reserve each path needs (worst over its limits)

| Path class | Worst needed | Mode | Limit | Ordering / layout | Wallet estimate |
|---|---|---|---|---|---|
| **Zap sell → USDC, 3 real legs** [EURC, WETH, ARGUS] | **841,554** | fail | 1,250,000 | token = currency1, layout 0 | 1,245,155 |
| (same, real read) | 830,492 | real | 1,250,000 | | |
| Zap sell → USDC, 1 leg [USDC, EURC] | 442,841 | both | 710,000 | currency1 | 703,145 |
| Zap sell → constituents [USDC, EURC] | 236,029 | real | 430,000 | currency1 | 428,490 |
| Zap buy ← USDC, 3 legs [EURC, WETH, ARGUS] | 198,995 | both | 1,250,000 | currency1 | 1,241,505 |
| UR 3 hops, P9 first (token→EURC→USDC→ARGUS) | 213,906 | real | 600,000 | currency1 | 386,516 |
| UR 2 hops, P9 first (token→EURC→USDC) | 160,038 | real | 550,000 | currency1 | 300,743 |
| UR 1 hop, sell (token→EURC) | 147,052 | real | 500,000 | currency1 | 283,405 |
| UR 1 hop, buy | 133,104 | real | 500,000 | currency1 | 268,806 |
| UR basket sell (1 hop, [EURC, WETH, ARGUS]) | 129,257 | real | 700,000 | currency1 | 270,631 |

**Computed value:** ceil(841,554 × 1.2) = 1,009,865 → **1,010,000**.

### Keep-metric figures (the committed method; they understate the Zap, see Method)

- **Zap sells → USDC.**
  - 3 legs: [EURC, WETH, ARGUS] 650,368 (est 1,245,155); [WETH, XAUM, ARGUS] 645,668 / 648,829 (currency1 / 0), and
    layouts 1 and 2 the same; [EURC, CIRBTC, XAUM] 616,059; [CIRBTC, XAUM, ARGUS] 462,677; [EURC, WETH, CIRBTC] 419,440
    (no limit between its estimate and 1.5M in that run).
  - Fewer legs: [EURC, ARGUS] (2 legs) 529,713; [USDC, EURC] (1 leg) 450,160 / 450,031.
- **Zap sell → EURC** (1 leg, USDC → EURC): 461,139.
- **Zap sells → constituents:** [EURC, WETH, ARGUS] 391,242; [USDC, EURC] 249,525. The RA's 234,804 was at 700k; this
  run gives 237,306 there.
- **Zap buys:** 3 legs 207,271 / 207,100; ← USDC with 1 leg [USDC, EURC] 139,466; ← EURC with 1 leg 117,548.
- **UR:**
  - 3 hops: P9 first 223,720 / 223,378; P9 last 141,176 / 140,876.
  - Basket routes: sell 146,003; buy 125,880.
- **Fail-mode keep metric:**
  - Zap sells: 3 legs [EURC, WETH, ARGUS] 838,824; [WETH, XAUM, ARGUS] 696,934; 1 leg 443,425; constituents [EURC,
    WETH, ARGUS] 372,502.
  - Zap buys: 3 legs 199,281; 1 leg 132,843.
  - UR: 2 hops P9 first 155,274 / 155,231; P9 last 132,160; 3 hops P9 first 210,731; P9 last 128,188; basket sell
    128,999; buy 108,918; 1 hop sell 140,705; buy 126,735.

Baskets have 2 or 3 constituents: `ArgusV6BasketFactory.MIN_CONSTITUENTS` = 2 and `MAX_CONSTITUENTS` = 3, so a
one-constituent basket cannot exist. The Zap's leg pools all pair a constituent with USDC, so a sell to USDC has one leg
per non-USDC constituent (3 at most). A sell to a constituent, or a buy paid in one, works only on a USDC / X basket.

## The STOP conditions

1. **Above 350,000: YES.** 1,010,000.
2. **The keeper's sends at its real gas limit** (keeper `86d03f21`: every P9 action is signed at exactly
   `KEEPER_MAX_GAS`, O-15; the example and the soak use 3,000,000). Not triggered.
   - The keeper's actions: executor cranks, escrow / router duties and the registry's `refreshBondPrice`. It plans no
     `TaxHook.refreshBond` at that commit (its event table knows the action).
   - On an armed launch, with the reserve as built (204,000) and patched to 781,000 and to 1,010,000:
     - `crankBuy` and `crankLiquidity` at 3,000,000 complete with a stipend-burning registry and never read (FULL class).
     - `refreshBond` at 3,000,000 passes the registry exactly `BOND_READ_GAS` (600,000; `vm.expectCall` on the gas) and
       refreshes the level.
3. **A first-party path failing at a gas limit someone would send.** Not triggered at 1,010,000.
   - The worst Zap sell, on the real hook patched to 1,010,000, completes at all 71 limits from its estimate to 3M on a
     25,000 grid, with the real registry and with one that burns everything.
   - At today's 204,000 it fails at 40 of the 71 limits (1.25M–2.225M): RA-C-1 reproduced on a three-leg sell.
   - At 781,000 (the keep metric's value) it still fails at 38. That is how the metric's understatement showed up.
   - Launches (EURC and the USDC/EURC basket, opening buy with and without the dev lock) complete at 1.0, 1.1, 1.2, 1.5,
     2 and 2.5 × their estimate (11.55M–11.82M), with the registry burning its stipend, and never read.

## What the value would mean (not built; for M)

- **Read threshold.** A UR single-hop swap reads only when the hook has more than 1,010,000 gas. The threshold moves
  from ~542,500 to roughly 1.35M–1.4M (not measured: no change was made).
- **Site headroom.** `BOND_READ_GAS + BOND_READ_RESERVE` = 1,610,000.
- **What drives it.** The Zap's three-leg sell: its legs run after the hook, on cold pools when the read fails.
- **Other options** (M's decision; none taken here):
  - (a) Accept a value above 350,000.
  - (b) Cover the UR routes up to three hops plus the Zap's constituent-delivering sell and its buys: 236,029 × 1.2 →
    284,000. Record the Zap's USDC / constituent payouts with legs as an accepted limit, and give the site's Zap sells
    their own headroom: `BOND_READ_GAS` + 842,000 at least.
  - (c) A design change beyond the constant: e.g. no bond check under the Zap's own swaps, with the level refreshed by a
    separate call.
