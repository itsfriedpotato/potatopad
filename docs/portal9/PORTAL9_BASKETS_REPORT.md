# Portal 9: Phase 2b report (basket quotes: `ArgusV6Basket`, `ArgusV6BasketFactory`, `ArgusV6Zap`)

- **Date:** 2026-10-02. **Run:** R12 (W1).
- **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.14_2026-10-02.md` (v2.14, 178,589 bytes, SHA-256 `193597330405c06f032e87586ce0999b0637d9dc2b02eb7d06a529fe24d34b8d`), copied `cmp`-identical from `~/Desktop/Agent Mac/outputs/`. v2.8–v2.13 are kept.
- **Branches and commits** (nothing pushed):
  - `portal9/p1d2-permit`: `2a49e45e` "Portal 9 docs: spec v2.14" (Part A, §2), on `aadf9129`.
  - `portal9/p2b-baskets`, created from `2a49e45e`: the P2b commit (Part B, this report).
- **Hard rules:**
  - No deploys, no broadcasts, no keys. RPC use was read-only: `cast code` / `cast call` at block 23,926,200, and forks.
  - Nothing was deleted. Scratch went under `$TMPDIR`.
  - `argus-portal9-w2`, `argus-portal9-w3`, `contracts-ark/` and `portal8-baseline/` were not touched.
  - CreatorRegistry, TakeoverDesk, IdentityClaims and lane-executor sources and interface files are **unchanged**. `foundry.toml` is unchanged (via-IR, as frozen in R8).
- **Scope:** all of §6.16 (R-BSK-1 … R-BSK-7 on-chain; R-BSK-8 is OFF-CHAIN), the QuoteRegistry's P2b hook points (R-QR-1 kind BASKET, R-BSK-3, R-QR-7 composition), the FeeRouter's unwrap (R-BSK-6), the Portal on a basket quote (R-POR-4, R-POR-6, R-MCAP-6), and the constituent engineering cap (BSK-3).

## 1. Summary

- **`make ci` is green at both commits:**

  | Commit | Tests | Portal runtime |
  |---|---|---|
  | `aadf9129` (P1d-2) | 235 | 22,191 |
  | `2a49e45e` (Part A, docs) | 235 | 22,191 |
  | P2b | **275** (+40: 31 unit, 2 invariant, 7 Arc fork) | **22,259** |

  - Every commit passes `forge build -D warnings`, the size gate and `check-reqs`.
- **Coverage:** **79 / 107** on-chain MUSTs (+7: R-BSK-1 … R-BSK-7). **No P1 or P2b MUST is uncited.**
- **Everything in the run fits; nothing is left for R12b** except the questions in §8.
- **BSK-2 (fixed quantities) built as decided.** The basket is a plain ERC-20 with code-immutable constituents; mint rounds up, redeem rounds down, and every mint re-checks the backing invariant against live balances.
- **Constituent cap: `MAX_CONSTITUENTS` = 3** (§5). Measured cold on the Arc fork, the worst bond-refresh swap adds **137,358 / 197,493 / 257,600 gas at 2 / 3 / 4 constituents**. All three are under 400k, but 4 does not *clearly* fit: R-QR-3's griefed read (92,116 measured, up to ~102,000 modelled) adds ~40k per constituent over these live reads, which takes 4 constituents to ~420k.
- **Portal (R-POR-12):** one line changed, `basketCompositionHash` in `termsHash`. **22,191 → 22,259 bytes (+68), margin 1,741** (≥ 1,500).
- **End to end on Arc (block 23,926,200), real pools:** a Safe-created USDC/EURC basket is launched on, in both orderings, at a $0.01 basket seed; start and bond land within one tick spacing of $2,500 / $45,000; public trades pay tax in the basket; the bond latches at the composed shared price; the router unwraps the fees into real USDC and EURC; the Zap buys (USDC in, or EURC in) and sells (to USDC). A USDC/ARGUS basket creates, launches, trades, unwraps and zap-buys too.
- **New admin powers** (§6), for §7: the QuoteRegistry's and the FeeRouter's one-shot `setBasketFactory`, and the Zap's `setPoolWhitelisted` (already in §7's table as "Set the Zap's whitelisted pools").
- **Mutation-checked:** **26 mutants, all killed** (§4.4); M22 (leftover pay token kept) survived the first pass and was killed after a surplus-pay assertion was added. Every restore was verified `cmp`-identical.
- **Deviations:** none from a requirement. Builder choices in §9, spec questions in §8.

## 2. Part A: spec v2.14 (`2a49e45e`, on `portal9/p1d2-permit`)

- `ARGUS_PORTAL9_PRD_FINAL_v2.14_2026-10-02.md` copied in, `cmp`-identical, 178,589 bytes, SHA-256 `1935…4b8d`. The older specs are kept.
- Exactly three lines replaced, with exactly the text given: `docs/portal9/README.md` line 3 (the spec pointer) and line 6 (the "Copied unchanged" bullet), and `docs/portal9/REQUIREMENTS.md` line 3 (the "Source:" line).
- `tools/check-reqs` picks the newest spec by version number, so it now reads v2.14: **index consistent** (115 R-IDs, levels unchanged). It reads none of the three replaced lines.
- `make ci`: 235 tests, green.
- §0.6 answers every P1d-2 question (Q-R8-1 … Q-R8-11): all were confirmed as built; Q-R8-8's docs question is this Part A. Nothing in §0.6 needed a code change on this branch.

## 3. Part B: what was built

### 3.1 Files

| File | What |
|---|---|
| `src/ArgusV6Basket.sol` | New. R-BSK-1: ERC-20 (18 decimals), constituents and unit amounts as **code immutables** (4 slots), `factory`, `compositionHash`; `mint` (ceil, then the backing re-check), `redeem` (burn first, floor); `amountsFor`; `nonReentrant` (transient guard). No owner, fee, pause or upgrade |
| `src/factories/ArgusV6BasketFactory.sol` | New. R-BSK-2: Safe-only `create`; `MAX_CONSTITUENTS` = 3; shape checks, then a test transfer per constituent, then deploy, `isBasket`, `admitBasket` |
| `src/ArgusV6Zap.sol` | New. R-BSK-5: `buy` / `sell`, the Safe's whitelist, the v3 callback, the v4 unlock callback |
| `src/interfaces/IArgusV6Baskets.sol` | The three interfaces filled: errors, events, `Leg` / `BuyParams` / `SellParams` |
| `src/ArgusV6QuoteRegistry.sol` | The four P2b hook points filled (§3.4); one-shot `setBasketFactory`; `admitBasket`; `basketCompositionHash`, `basketParts`; `priceUsd` split into `_tokenPrice` + `_basketPrice`; `bondPriceUsd` split into `_bondFor` + `_basketBond`; `admitQuote`'s admission moved into `_admit` |
| `src/interfaces/IArgusV6QuoteRegistry.sol` | The above; `BasketsNotYetSupported` removed |
| `src/ArgusV6FeeRouter.sol` | R-BSK-6: `distribute` unwraps a basket; `_unwrap`, `_distribute`; one-shot `setBasketFactory` |
| `src/interfaces/IArgusV6FeeRouter.sol` | The above |
| `src/ArgusV6Portal.sol` | One line: `termsHash`'s `basketCompositionHash` (§3.6) |
| `test/p2b/*` | §4 |
| `test/p1a/ArgusV6QuoteRegistry.t.sol` | One test renamed and re-pointed: `admitQuote(BASKET)` now reverts `BasketViaFactoryOnly` |

### 3.2 Requirements

| R-ID | How |
|---|---|
| R-BSK-1 | `ArgusV6Basket`. Invariant: `invariant_R_BSK_1_backing` (128,000 calls, 0 reverts) and `supply = mints − redeems` |
| R-BSK-2 | `ArgusV6BasketFactory.create` + `QuoteRegistry.admitBasket` |
| R-BSK-3 | `QuoteRegistry._basketPrice` (§3.4) |
| R-BSK-4 | Arc fork: launches and trades on two baskets; fees booked in the basket as 6909 |
| R-BSK-5 | `ArgusV6Zap` (§3.5) |
| R-BSK-6 | `ArgusV6FeeRouter._unwrap` (§3.3) |
| R-BSK-7 | A blocklisted basket: mint and redeem revert, transfers continue; the router catches the failed redeem |
| R-QR-1 / R-QR-7 | Kind BASKET; composed shared bond price (§3.4) |
| R-POR-4 / R-POR-6 / R-MCAP-6 | §3.6, Arc fork |
| R-POR-8 / R-POR-11 | The Portal is wired to the **real** BasketFactory and Zap on the fork; `wire`'s `isBasket(0) == false` probe passes; every basket, the Zap and the factory are reserved |

### 3.3 FeeRouter unwrap (R-BSK-6), as built

- `distribute(token)`: if `basketFactory.isBasket(token)`, then `_unwrap(token)`; otherwise the old split (now `_distribute`).
- `_unwrap` redeems the **unallocated** basket balance (balance − `allocated[basket]`) into the router, then runs `_distribute` on every constituent. The 80/20 split therefore applies to each constituent independently, and each (leg, constituent) is withdrawn independently. A wallet blocklisted by USDC stalls only `withdraw(leg, USDC)`.
- The redeem is all-or-nothing inside the basket. If it reverts (R-BSK-7: an issuer blocklists the basket or the router), the router **catches** it, emits `BasketUnwrapFailed(basket, amount)`, keeps the basket tokens unallocated and moves nothing. Other tokens are unaffected, and a later `distribute` retries.
- Redeem rounds down, so a sub-unit remainder of a constituent stays in the basket as over-collateral. This is the rounding R-BSK-1 asks for.

### 3.4 QuoteRegistry: the P2b hook points

| Hook point (P1a) | Built |
|---|---|
| `admitQuote(kind BASKET)` | Reverts `BasketViaFactoryOnly`. `admitQuote` of any address the factory created reverts `IsABasket` (once the factory is wired). A basket enters only through `admitBasket`, which only the wired factory can call |
| `setPricePools(basket)` | Reverts `BasketHasNoPools` |
| `priceUsd(basket)` (R-BSK-3) | Σ `mulDiv(unitAmount_i, priceUsd(c_i), 10^dec_i)`, each term **rounded down**; a $1 constituent counts $1. `ok = false` if any constituent fails, **or is revoked** (§8 Q-BSK-2). Gas starvation still reverts, as for any quote |
| `bondPriceUsd` / `refreshBondPrice(basket)` (R-QR-7) | Composed on every call from the constituents' shared prices, each under the R-QR-7 rule (stored if ≤ `maxAge` old, otherwise one primary-pool read). **No basket price is stored.** It stops at the first constituent that fails (`ok = false`); constituents refreshed before it keep their new shared price, so a gas-short call still makes progress for the next swap. `refreshBondPrice(basket)` re-reads every non-$1 constituent |
| `bondPrice(basket)` view | Composed from stored constituent prices; `updatedAt` = the oldest; `(0, 0)` while any constituent has none |
| `priceSourceHash(basket)` (R-POR-4) | **Live:** `keccak256(abi.encode(compositionHash, [priceSourceHash(c_i)]))`. Re-pointing a constituent's pools changes every basket launch's `termsHash` |

- **Admission (`admitBasket`):** each constituent must be admitted, unrevoked, kind TOKEN (so no nested basket), and priced now. Composition read from the basket and stored packed (one slot per constituent, unit amount ≤ 2^96 − 1). Decimals 18, flags 0, `isUsd` false, symbol hash recorded (a launch cannot take the basket's symbol). **`minCrankRaw` = $1 of basket at the admission price, rounded up** (`create`'s signature has no slot for it); the Safe changes it with `setMinCrankRaw`.

### 3.5 The Zap (R-BSK-5), as built

- **`buy(BuyParams)`:** pull `payAmount` of USDC or a constituent → for each other constituent, an exact-in swap of `legs[i].amountIn` on its whitelisted pool, checked against `legs[i].minOut` → approve the basket for exactly `amountsFor(basketAmount, up)` → `mint` → clear any allowance left → exact-in swap of the basket on the v4 launch pool, launch tokens taken straight to `recipient`, checked against `minTokensOut` → refund every remaining pay token, constituent, basket and launch token to `msg.sender`.
- **`sell(SellParams)`:** pull launch tokens → swap to basket (`minBasketOut`) → redeem all of it → either deliver the constituents to `recipient` (`outToken = 0`), or sell each other constituent's whole redeemed amount into `outToken` (USDC or a constituent; per-leg `minOut`), deliver `outToken` (`minOut`) and refund the rest to `msg.sender`.
- **Leg venues:** Uniswap-v3-style pools only. Both day-1 TWAP venues qualify. Measured on Arc: Uniswap v3's pool code and Aero Lite's pool implementation (`0x0df9…e19b`, behind EIP-1167 clones) both contain `swap` (`0x128acb08`) and the `uniswapV3SwapCallback` selector (`0xfa461e33`). The callback pays only the pool the Zap is swapping on right now (transient slots), in the leg's input token.
- **Launch leg:** the PoolKey the caller names. The Zap requires one side to be a basket `isBasket` knows. A pool with a hostile hook can only cost the caller who chose it, since the Zap holds nothing between calls.
- **No standing approvals, no fee, `deadline`, nonReentrant.** Native value is never accepted.
- **ARGUS:** ARGUS taxes transfers out of its own v3 pool, so a Zap leg that buys ARGUS there receives less than the pool sends. The leg's `minOut` sees the net. Measured on the fork: the buy works with headroom in the leg. Selling ARGUS **into** that pool was not attempted (§8 Q-BSK-6).

### 3.6 The Portal on a basket (R-POR-4, R-POR-6, R-MCAP-6, R-POR-12)

- **Size, reported before the change was kept:** the only Portal code needed is `termsHash`'s `basketCompositionHash` field, `bytes32(0)` → `r.basketCompositionHash(quote)`. **22,191 → 22,259 bytes, margin 1,809 → 1,741.**
- Everything else already worked through the registry: step 1's `priceUsd` (the basket sum), the $0.01 seed at that price, R-MCAP-2's ticks at 18 decimals, and the hook's live-USD bond through `bondPriceUsd` (composed).
- Fork, USDC/EURC at $0.99999958: start mcap **$2,550.15** (≥ $2,500, within one spacing), bond-tick mcap **$44,523.23** (≤ $45,000, within one spacing), in both orderings. `previewTerms` equals the hand-built R-POR-4 hash including `basketCompositionHash`.

## 4. Tests

### 4.1 Totals

| Suite | Tests |
|---|---|
| `test/p2b/ArgusV6Baskets.t.sol` | 20 (one fuzz, 512 runs) |
| `test/p2b/ArgusV6BasketInvariant.t.sol` | 2 invariants (256 runs × 500 calls) |
| `test/p2b/ArgusV6FeeRouterBaskets.t.sol` | 7 |
| `test/p2b/ArgusV6Zap.t.sol` | 4 |
| `test/p2b/fork/ArgusV6P2bFork.t.sol` | 7 (Arc fork) |
| `test/p1a/ArgusV6QuoteRegistry.t.sol` | 1 renamed (count unchanged) |
| **Total** | 235 → **275** |

### 4.2 Unit

- **Basket (R-BSK-1, R-BSK-7):** shape and absent owner/pause/upgrade/fee selectors; mint-ceil / redeem-floor fuzz over 6/8/18 decimals and awkward unit amounts; 1-wei dust; zero amounts; reentrancy from a constituent's transfer into `mint` and `redeem`; a constituent that starts charging a fee after creation makes `mint` revert `Undercollateralised`; constructor shape; a blocklisted basket freezes mint and redeem while transfers continue.
- **Factory (R-BSK-2):** Safe-only; admission fields (kind, decimals, symbol, composition hash, `minCrankRaw` = $1, `isBasket`, `basketAt`); every shape refusal; unadmitted / revoked / unpriced constituents; fee-on-transfer caught by the test transfer; registry wiring (`NotBasketFactory`, one-shot, `BasketHasNoPools`, `IsABasket`).
- **Registry (R-BSK-3, R-QR-7, R-POR-4):** the sum over 6/8/18 decimals with rounding down; any failure or revocation fails; the live price-source hash; composed bond reads (2 reads, then 0, then exactly the stale one); failure keeps progress; refresh reads all.
- **Router (R-BSK-6):** unwrap then 80/20 per constituent; from 6909 claims; a blocked wallet stalls only its constituent; a failed redeem (basket or router blocklisted) stalls only that basket and retries; only the unallocated balance is redeemed; one-shot setter.
- **Zap (R-BSK-5):** the whitelist power (Safe-only, old/new event); every guard before funds move; both callbacks refuse strangers.

### 4.3 Arc fork: `test/p2b/fork/ArgusV6P2bFork.t.sol`, block 23,926,200

All real: QuoteRegistry and the three readers on the R-QR-4 routes, BasketFactory, Basket, Zap, FeeRouter, Portal, factories, hook, escrow, locker, PoolManager `0x8366…0951`, PositionManager `0x6049…f82b`, EURC, WETH, cirBTC, XAUM, ARGUS and their pools. USDC through the P1b precompile mocks. CreatorRegistry / TakeoverDesk / IdentityClaims / lane executor / vault are the P1d mocks.

| Test | What |
|---|---|
| `test_fork_R_BSK_4_usdcEurcCreateLaunchTrade` | Create USDC/EURC 50/50; reserved; price $0.99999958; `termsHash` with `basketCompositionHash`; the seed; launch both orderings; R-MCAP-6 anchoring; exact 3% tax in basket; fees as basket 6909 |
| `test_fork_R_MCAP_6_basketBonds` | A $60,000 buy, then the next block's swap latches `bonded` at the composed price, both orderings |
| `test_fork_R_BSK_6_routerUnwrap` | Router redeems the 6909, unwraps into real USDC + EURC exactly `amountsFor(held, down)`; wallets receive constituents only |
| `test_fork_R_BSK_5_zapBuySellUsdcEurc` | Zap buy with USDC, buy with EURC, sell to USDC, both orderings; the Zap ends empty with no allowance |
| `test_fork_R_BSK_5_zapSlippageBounds` | Leg `minOut`, `minTokensOut`, sell `minOut`, `minBasketOut`, sell leg `minOut` each refuse |
| `test_fork_usdcArgusBasket` | USDC/ARGUS: create (test transfer passes), launch, trade, router unwrap into ARGUS, zap buy through ARGUS's taxed v3 pool |
| `test_fork_BSK_3_constituentCapGasTable` | §5 |

**Harness note:** the P1b Arc USDC mock moves native balances by cheatcode, and a revert does not undo a cheatcode. In `zapSlippageBounds` the USDC side is therefore re-funded before each attempt, and the Zap's emptiness is asserted for EURC, basket and launch token only. USDC emptiness is asserted in `zapBuySellUsdcEurc`, which has no reverts.

### 4.4 Mutation check

- **Method:** as in P1d-2. Each file was copied to `$TMPDIR/r12-mut/backup` first; each mutant replaced exactly one pattern, ran `forge test --match-path 'test/p2b/*'` (unit, invariant and Arc fork), and the file was restored from the copy in a `finally` and **verified `cmp`-identical**. All six files (`ArgusV6Basket.sol`, `ArgusV6BasketFactory.sol`, `ArgusV6QuoteRegistry.sol`, `ArgusV6FeeRouter.sol`, `ArgusV6Zap.sol`, `ArgusV6Portal.sol`) were `cmp`-identical at the end. Runner: `$TMPDIR/r12-mut/run.py`.
- **Result: 26 mutants, 26 killed** (one after a test fix, M22).

| Mutant | Result |
|---|---|
| M1: mint rounds down | killed, 4 tests |
| M2: redeem rounds up | killed, 8 tests |
| M3: no backing re-check on mint | killed, 2 tests |
| M4: mint not nonReentrant | killed, 2 tests |
| M5: redeem does not burn | killed, 22 tests |
| M6: no test transfer | killed, 2 tests |
| M7: nested basket allowed by the factory | killed, 2 tests |
| M8: isBasket not recorded | killed, 28 tests |
| M9: a failing constituent prices as 0 | killed, 4 tests |
| M10: revoked constituent still prices | killed, 2 tests |
| M11: terms round up | killed, 2 tests |
| M12: basket price-source hash not live | killed, 2 tests |
| M13: basket bond re-reads every constituent every call | killed, 2 tests |
| M14: admitBasket skips revoked / kind checks | killed, 2 tests |
| M15: a basket admitted as TOKEN | killed, 2 tests |
| M16: admitBasket open to anyone | killed, 2 tests |
| M17: router never unwraps | killed, 14 tests |
| M18: failed redeem reverts distribute | killed, 2 tests |
| M19: router redeems allocated basket | killed, 2 tests |
| M20: v3 callback pays anyone | killed, 2 tests |
| M21: buy leg minOut ignored | killed, 2 tests |
| M22: buy leftover pay token kept | **survived the first pass** (0): every fork buy sized `payAmount` exactly. Fixed by a surplus-pay assertion in `_zapBuy`; re-run: **killed, 4 tests** |
| M23: leg pool not whitelisted | killed, 2 tests |
| M24: buy minTokensOut ignored | killed, 2 tests |
| M25: sell minOut ignored | killed, 2 tests |
| M26: termsHash without basketCompositionHash | killed, 2 tests |

## 5. Constituent cap (R-BSK-1 gas note, BSK-3)

**Method:** baskets of $1 of each of EURC, WETH, cirBTC, XAUM (every constituent a real primary-pool read; USDC would read nothing). A launch on each, then 1,201 blocks and 610 s later (far interval, refresh due, every shared price stale). Three swaps of 1 basket from the same snapshot. **Every account the swap can reach is `vm.cool`ed first**, as in a fresh transaction. Without cooling, the same table read 88,554 / 128,685 / 168,791, because the test's earlier price reads had warmed the pools. Mint, redeem, router unwrap and zap use real tokens and real pools. The 4-constituent basket is built directly (the factory refuses it) and admitted by pranking the factory: a measurement-only bypass.

| Gas | 2 | 3 | 4 |
|---|---|---|---|
| Swap: refresh due, every constituent stale | 404,811 | 465,045 | 526,009 |
| Swap: refresh due, constituent prices fresh | 297,666 | 305,896 | 314,738 |
| Swap: no refresh due | 267,453 | 267,552 | 268,409 |
| **Worst refresh adds (stale − no refresh)** | **137,358** | **197,493** | **257,600** |
| Mint 10 baskets | 126,633 | 157,427 | 206,779 |
| Redeem 5 baskets | 64,657 | 90,529 | 115,075 |
| Router unwrap (`distribute(basket)`) | 258,754 | 368,993 | 475,122 |
| Zap buy (USDC in, one leg per constituent) | 836,098 | 967,481 | 1,105,035 |
| Zap sell (to USDC) | 468,826 | 547,223 | 623,523 |

- ~60,000 per stale constituent, in line with R-QR-3's 62,165–79,124 per `observe` (EURC's and WETH's Aero Lite reads are the cheap end).
- **The rule:** "the largest count whose worst refresh swap adds ≤ 400k, at most 3 unless the numbers clearly allow 4." 4 constituents measure 257,600, a 142,400 headroom, which is ~35,600 per constituent. R-QR-3's griefed read (anyone can max a pool's cardinality for ~$28) is 92,116 measured and up to ~102,000 modelled, ~40,000 above the reads here. With four griefed pools that is ~420,000. **So 4 is not clearly allowed: `MAX_CONSTITUENTS` = 3** (griefed: ~320,000).
- The latch's confirming read in the same swap reuses the just-refreshed constituent prices (`maxAge` 119), so it adds only the composition. The stipend: the hook gives the registry at most 600,000 (`BOND_READ_GAS`). At the default 150,000 cap, three griefed reads fit. If the Safe raises `priceReadGasCap` towards 500,000, one call may not finish all constituents: the registry then stops with `ok = false` and the swap goes through (I-16), and the constituents already read stay fresh, so the next swap completes it (§8 Q-BSK-4).

## 6. New admin powers (for §7)

| Power | Contract | Holder | Delay | Reaches existing launches? |
|---|---|---|---|---|
| **Wire the BasketFactory** (`setBasketFactory`, one-shot) | QuoteRegistry | Safe | instant, event | No. Before it, no basket can be admitted |
| **Wire the BasketFactory** (`setBasketFactory`, one-shot) | FeeRouter | Safe | instant, event | Yes, once: from then on `distribute(basket)` unwraps (only the unallocated balance) |
| Set the Zap's whitelisted pools (`setPoolWhitelisted`) | Zap | Safe | instant, event (old, new) | No. The Zap holds nothing between transactions; a bad pool can only fail a leg's `minOut` |
| Create a basket and admit it as a quote (`create`) | BasketFactory → QuoteRegistry | Safe | instant | No (already in §7) |

The first two are new. The Zap row is already in §7, and this is the power it names.

## 7. Sizes (runtime / initcode, bytes; the gate is < 24,000 runtime)

| Contract | Before (P1d-2) runtime | **P2b runtime** | P2b initcode | Margin |
|---|---|---|---|---|
| `ArgusV6Portal` | 22,191 | **22,259** | 22,981 | **1,741** |
| `ArgusV6PartsFactory` | 22,376 | 22,376 | 22,713 | 1,624 |
| `ArgusV6QuoteRegistry` | 9,838 | **13,623** | 13,890 | 10,377 |
| `ArgusV6BasketFactory` (embeds the basket's creation code) | new | **9,209** | 9,417 | 14,791 |
| `ArgusV6Zap` | new | **7,890** | 8,166 | 16,110 |
| `ArgusV6FeeRouter` | 3,661 | **4,696** | 5,210 | 19,304 |
| `ArgusV6Basket` | new | **4,383** | 6,348 | 19,617 |

- Every other contract is unchanged in size. Per-launch contracts are unchanged (P2b touches none of their sources).

## 8. Spec questions (conservative reading built; please confirm)

1. **Q-BSK-1 (R-BSK-2), how the factory reaches the registry.** The spec says the basket "is then admitted to the QuoteRegistry", but the registry's setters are Safe-only and the registry is deployed (§10 step 3.2) before the BasketFactory (step 3.10). Built: a **Safe-only, one-shot `setBasketFactory`** on the registry; `admitBasket` only from that factory. The same on the FeeRouter (step 3.3), which must recognise baskets. Q-D1's "deployer" pattern was not used because the Safe already owns both contracts. Confirm, or prefer a `deployer`-gated one-shot (constructor change in both, and in 16 test call sites).
2. **Q-BSK-2 (R-BSK-3), a revoked constituent.** Revocation stops new launches on that quote. The spec does not say whether that reaches baskets holding it. Built (conservative): `priceUsd(basket)` returns `ok = false` while any constituent is revoked, so **new** basket launches stop with it (`PriceUnavailable`); the bond path is unaffected, so existing launches are not touched. Confirm, or let baskets launch regardless (the Safe can always revoke the basket itself).
3. **Q-BSK-3 (R-BSK-2), `minCrankRaw` for a basket.** `create`'s signature has no slot for it. Built: $1 of basket at the admission price, rounded up; the Safe can change it with `setMinCrankRaw`. Confirm.
4. **Q-BSK-4 (R-QR-7 / I-16), partial basket refresh.** A basket bond read that runs out of gas part-way leaves the constituents already read refreshed (each is a valid R-QR-7 refresh of its own quote) and returns `ok = false`. It never writes a basket price. Confirm this reading of "a failed read writes nothing".
5. **Q-BSK-5 (R-BSK-6), a router that can never redeem.** If a constituent's issuer blocklists the **router**, every `distribute(basket)` is caught and the basket stays in the router indefinitely. Built: no fallback (the wallets never receive basket tokens, as BSK-4 says). The alternative is to split the basket itself 80/20 after a failure. Confirm "keep and retry".
6. **Q-BSK-6 (R-BSK-5), ARGUS legs.** ARGUS taxes transfers to and from its own v3 pool. A Zap **buy** leg there works (fork; the leg receives the net). A Zap **sell** leg into that pool would pay the pool less than the swap owes, and Uniswap v3's balance check would revert. Not attempted on the fork; a USDC/ARGUS sell can use `outToken = 0` (deliver constituents). Should the Zap also support a hookless v4 leg (ARGUS's v4 pool is the route's cross-check), or is constituents-out enough for v1?
7. **Q-BSK-7 (R-BSK-5), the launch leg's pool.** The Zap trusts the caller's PoolKey (one side must be a known basket). It does not ask the Portal whether the hook is a Portal 9 launch: the Zap is deployed before the Portal (§10 step 3.10), and it holds nothing a bad pool could take. Confirm, or wire the Portal into the Zap with a deployer one-shot setter.
8. **Q-BSK-8 (docs).** The README's history table still stops at v2.11. Add v2.12–v2.14 rows?

## 9. Deviations and builder choices

- **None from a requirement.**
- **Builder choices:** Q-BSK-1 … 7 above, and:
  - code immutables for the composition (4 slots; the cap lives in the factory, the only deployer);
  - the backing re-check on every mint (cheap; it turns a later fee-on-transfer switch into a revert, not under-backing);
  - the test transfer runs after every shape check, Safe → factory → Safe, both legs measured;
  - composition stored in the registry packed (`uint96` unit amounts; the factory refuses larger);
  - the Zap's v3 callback is authenticated by transient storage, not by a factory lookup;
  - refunds go to `msg.sender`, outputs to `recipient`.
- **Not built:** v4 constituent legs in the Zap (Q-BSK-6); a Portal check of baskets in `wire` beyond P1d-2's `isBasket(0)` probe.

## 10. New names (P2b builder names; the v2.9 header rule)

- **Basket:** `factory`, `constituentCount`, `compositionHash`, `amountsFor`, `MAX_SLOTS`; errors `ZeroAmount`, `BadComposition`, `Undercollateralised`; events `Minted`, `Redeemed`.
- **BasketFactory:** `quoteRegistry`, `MAX_CONSTITUENTS`, `MIN_CONSTITUENTS`, `basketCount`, `basketAt`; errors `BadConstituentCount`, `LengthMismatch`, `ZeroUnitAmount`, `UnitAmountTooLarge`, `DuplicateConstituent`, `NestedBasket`, `TransferTestFailed`; event `BasketCreated`.
- **Zap:** `buy`, `sell`, `Leg`, `BuyParams`, `SellParams`, `setPoolWhitelisted`, `isWhitelisted`, `USDC`, `poolManager`, `basketFactory`, `uniswapV3SwapCallback`, `unlockCallback`; errors `Expired`, `NotBasketPool`, `PoolNotWhitelisted`, `BadLeg`, `LegSlippage`, `Slippage`, `BadPayToken`, `UnexpectedCallback`, `NotPoolManager`, `ZeroAmount`; events `PoolWhitelistSet`, `ZapBuy`, `ZapSell`; file-level `IV3SwapPool`.
- **QuoteRegistry:** `basketFactory`, `setBasketFactory`, `admitBasket`, `basketCompositionHash`, `basketParts`; events `BasketFactorySet`, `BasketAdmitted`; errors `BasketFactoryAlreadySet`, `NotBasketFactory`, `BasketViaFactoryOnly`, `BasketHasNoPools`, `IsABasket`, `BadConstituent`. **Removed:** `BasketsNotYetSupported`.
- **FeeRouter:** `basketFactory`, `setBasketFactory`; events `BasketFactorySet`, `BasketUnwrapped`, `BasketUnwrapFailed`; error `BasketFactoryAlreadySet`.
- **Test-only:** `P2bBase`, `MockFotToken`, `MockReentrantToken`, `BasketHandler`, `BasketClaims`, `P2bForkTrader`.

## 11. Shared-file and cross-window changes, line by line (`2a49e45e` → P2b)

| File | Change |
|---|---|
| `src/ArgusV6Portal.sol` | 1 line (369): `bytes32(0), // basketCompositionHash: 0 for TOKEN; a BASKET cannot be admitted before P2b` → `r.basketCompositionHash(quote), // 0 for TOKEN (P2b)`. Nothing else |
| `src/interfaces/IArgusV6QuoteRegistry.sol` | Header NatSpec: 2 lines rewritten (baskets are P2b, built), +3 lines of P2b names. Error `BasketsNotYetSupported` (2 lines) replaced by 6 errors (12 lines). +2 events (5 lines). +3 views (`basketCompositionHash`, `basketParts`, `basketFactory`, 7 lines). `priceSourceHash` NatSpec +2 lines. +`setBasketFactory`, `admitBasket` and `admitQuote`'s NatSpec (8 lines). **No existing signature changed** |
| `src/ArgusV6QuoteRegistry.sol` | +2 imports; +4 lines of contract NatSpec; +struct `BasketPart`; +3 state variables; `priceSourceHash` and `bondPrice` views gain a basket branch; +`basketParts`; `admitQuote` body: the BASKET hook point → `BasketViaFactoryOnly` + `IsABasket`, its admission moved unchanged into `_admit`; +`setBasketFactory`, `admitBasket`; `setPricePools`' hook point → `BasketHasNoPools`; `priceUsd` → `_tokenPrice` (the old body, now returning `(price, ok)`) + `_basketPrice` + `_value`; `bondPriceUsd` → `_bondFor` (the old body) + `_basketBond`; `refreshBondPrice`'s hook point → `_basketBond(…, force)`. The TOKEN-quote paths are the old code moved, not changed |
| `src/interfaces/IArgusV6FeeRouter.sol` | +2 NatSpec lines of names; +1 error; +3 events; `distribute` NatSpec +2 lines; +`setBasketFactory`, `basketFactory`. No signature changed |
| `src/ArgusV6FeeRouter.sol` | +1 import; +5 lines of contract NatSpec; +1 state variable; `distribute`: the hook-point comment replaced by the basket branch, the old body moved unchanged into `_distribute`; +`_unwrap`; +`setBasketFactory`. Constructor unchanged |
| `src/interfaces/IArgusV6Baskets.sol` | P2b's own file: filled (the P1d-2 `isBasket` declaration kept as it was) |
| `test/p1a/ArgusV6QuoteRegistry.t.sol` | 1 test: renamed `test_R_QR_1_basketKindIsP2b` → `test_R_QR_1_basketKindOnlyViaFactory`, NatSpec (2 lines), expected error `BasketsNotYetSupported` → `BasketViaFactoryOnly` |
| `docs/portal9/README.md` | +1 row: this report |
| `docs/portal9/REQUIREMENTS.md` | The **notes column only**, on 13 rows: R-POR-4, R-POR-8, R-QR-1, R-QR-7, R-FR-2, R-MCAP-6, R-BSK-1 … R-BSK-7. No level, status, phase or blocker changed. (R-BSK-1 still reads OPEN / §0 #14 in the status column; v2.14 decided BSK-2, so M may close it) |
| CreatorRegistry / TakeoverDesk / IdentityClaims / lane-executor sources and interfaces, `foundry.toml`, `ArgusV6TaxHook.sol`, `ArgusV6Types.sol` | **Untouched** |

**For the other windows' merges:** `BasketsNotYetSupported` is gone. P2a's and P4a's branches only see the Portal's line 369 and the registry/router changes. None of those touch a signature they call.

## 12. Housekeeping

- **Nothing was deleted.**
- **Scratch under `$TMPDIR`:** `ci_partA.log`, `ci_p2b.log`, `r12-mut/` (the runner `run.py`, backups, one log per mutant, `results.json`).
- **Not touched:** `argus-portal9-w2`, `argus-portal9-w3`, `contracts-ark/`, `portal8-baseline/`.
- **Nothing was pushed.**
