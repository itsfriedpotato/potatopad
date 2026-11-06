# Portal 9: Phase 1a report (config and pricing contracts)

- **Date:** 2026-10-02
- **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.9_2026-10-02.md` (v2.9, SHA-256 `5e847aff…b660f3`, 142,799 bytes, `cmp`-identical to `outputs/`). The v2.8 copy stays, as the Phase 0 spec, for history (`docs/portal9/README.md`).
- **Branch:** `portal9/p1a-config-pricing`, created from `portal9/p0-scaffold` at `2043b9e6`. One local commit. Nothing pushed.
- **Scope:** `ArgusV6Fees`, `ArgusV6LineControl`, `ArgusV6QuoteRegistry`, the three price readers, `ArgusV6FeeRouter`, plus the v2.9 interface updates. No deploys, no broadcasts, no keys. RPC use: read-only calls and local forks only.

## 1. Summary

- **Built:** 3 contracts (LineControl, QuoteRegistry, FeeRouter), 3 price readers on an abstract TWAP base, 2 libraries (`ArgusV6Fees`, `ArgusV6PriceMath`) and a Safe-role base, all under `contracts-portal9/src/`. Every one is far under the 24,000-byte gate; the largest is the QuoteRegistry at 13,061 bytes (§7).
- **`make ci` is green:** `forge build -D warnings`, the size gate, **92 tests** (5 from P0 + 87 new: 72 unit, 15 Arc fork) and `check-reqs`.
- **Fork block:** Arc mainnet **23,926,200**. **All seven quotes price** through the R-QR-4 routes (§4.1).
- **§0 item 7, per-pool gas cap: proposed 120,000, not the spec's ~85,000.**
  - The worst cold read on a route pool **as it is** costs 82,504 gas. With the pool's observation cardinality raised to 65,535, it costs **92,116**.
  - Anyone can raise a pool's cardinality, and it is cheap. Under an 85,000 cap, a griefer could do that and push a quote's only pool out of pricing.
- **§0 item 10, `buybackBps` bounds:** the full 0–10,000, not narrowed (§5).
- **Coverage:** 18 of the 107 on-chain MUSTs are cited by a test. The 5 OFF-CHAIN MUSTs are excluded, as v2.9 §12 says.
  - Two of the 18 are only **partly** covered by P1a: R-HOOK-2b (the library side) and R-EX-2 (the constants and the CI assertion).
- **One bug found in my own first draft and fixed**, with a test that catches it (§3.3). The gas guard ran *before* the pool entry's storage loads, so it was short by about 2.5k gas.
- **Spec questions:** 11 (§9). None blocks P1a. Q-1 (the price with two usable pools) and Q-6 (deploy config the spec doesn't give) matter before P1 ends.
- **Deviations from the spec:** none (§10). Every builder choice is listed in §9 or §10.

## 2. Steps

**Preflight**
- No `index.lock` in the worktree's git dir or in the main `.git`.
- `git status` was clean on `portal9/p0-scaffold`, HEAD `2043b9e6` ("Portal 9 P0: workspace, byte-matched Portal 8 baseline, scaffold").
- `portal9/p1a-config-pricing` was created from it.
- `arc-chain`, `portal9/main` and `portal9/p0-scaffold` were not touched. Nothing was rebased or pushed.

**Spec**
- v2.9 was copied unchanged. The README now names v2.9 as the spec and v2.8 as the Phase 0 spec kept for history, with both SHA-256s.

**Nested submodule**
- Ran `git -C contracts-portal9/lib/v4-core submodule update --init lib/solmate` → `4b47a190`, v4-core's own gitlink.
- Needed so unit tests can deploy a fresh `PoolManager` (it imports solmate `Owned`).
- One remapping was added to `foundry.toml`: `solmate/=lib/v4-core/lib/solmate/`.

**RPC**
- `ARC_RPC_URL` was unset, so the fork tests fall back to `https://arc.drpc.org`, the public endpoint recorded in `foundry.toml`.
- `eth_chainId` = 5042 was verified. Only these were used:
  - `eth_chainId`, `eth_blockNumber`, `eth_call`, `eth_getLogs` (one block at a time);
  - forge's fork state reads.
- No key and no private URL was written anywhere.

**Facts measured live before designing** (block 23,926,200 unless stated):
- Each route pool's `token0`/`token1`, `fee`/`tickSpacing`, slot0 width (v3: 7 words; Aero Lite: 6), observation cardinality and liquidity.
- Every route pool pairs **directly with USDC `0x3600`**, so no chained route is needed (§3.4).
- The two v4 cross-check pools have **zero hooks**. Their PoolKeys were recovered from the `Initialize` logs, with the init block found by bisecting `extsload` of the pool-state slot:
  - **EURC:** `(0x3600…, EURC, fee 500, tickSpacing 10, hooks 0)`, initialised at block 2,571,955.
  - **ARGUS:** `(0x3600…, ARGUS, fee 9,850, tickSpacing 99, hooks 0)`, initialised at block 21,088,887.
- **Arc USDC on a local fork:**
  - `0x3600.balanceOf` works: it returns native ÷ 1e12.
  - `0x3600.transfer` **reverts**, because the `0x1800…00/01` precompiles are absent. The audit's precompile mocks are still not on this machine (P0 §7.5).
  - So the router's USDC behaviour is unit-tested with a mock that models Arc's single balance, and its fork test uses EURC.

**Things changed outside `src/` and `test/`:**
- `foundry.toml`:
  - the solmate remapping;
  - `fs_permissions` gains read access to `./src`, for the fee-constant scan test.
  - **No compiler setting changed:** 0.8.26, cancun, 200 runs, no via-IR, CBOR kept.
- `Makefile`: one comment.
- `tools/check-reqs`: excludes OFF-CHAIN rows (§6).
- `docs/portal9/REQUIREMENTS.md`, `docs/portal9/README.md` (§6).

**Housekeeping**
- Nothing was deleted.
- Scratch work went under `$TMPDIR`: the v4 key brute-force, USDC probes and `vm.cool` probes.
- To mutation-check the guard test (§3.3), I temporarily overwrote `src/ArgusV6QuoteRegistry.sol` with the old guard order several times, and the registry test file with debug instrumentation. Each time the file was restored from a scratch copy and verified with `cmp` before going on.

## 3. What was built

### 3.1 `ArgusV6Fees` (library), `src/libraries/ArgusV6Fees.sol` (R-HOOK-2b, R-EX-2)

- `MIN_FEE_BPS = 100` and `MAX_FEE_BPS = 1_000` are defined once, here. A test scans every `.sol` under `src/` and fails if:
  - any `BASE_FEE*` or `*FEE_PIPS` constant appears;
  - either bound is defined anywhere else.
- Crank constants, each commented **PROVISIONAL until P4** (§0 item 12, DEC-1, E1a/E1b/E1f/E1i):

  | Constant | Value | Notes |
  |---|---|---|
  | `MAX_STEP` | 10 | `int24` |
  | `MAX_MOVE` | 100 | `int24` |
  | `K` | 10 | `uint32`, derived as `MAX_MOVE / MAX_STEP` |
  | `MIN_FILL_BPS` | 5,000 | |
  | `BUCKET_WINDOW` | 1,200 blocks | |

- **CI assertion `MAX_MOVE ≤ smallest CAP`** (`test_R_EX_2_maxMoveAtMostSmallestCap`):
  - θ is computed from first principles with `TickMath`.
  - It reproduces the spec's worked values exactly: θ = **201** at 1%/1%, **404** at 2%/2%, **2,107** at 10%/10%.
  - The test asserts `MAX_MOVE·1e6 ≤ θ·1e6/2` at the minimum (100 ≤ 100.5) and over the whole 1–10% grid in 0.5% steps.

### 3.2 `ArgusV6LineControl`, `src/ArgusV6LineControl.sol` (R-LC-1…R-LC-5, §7 rows)

- **Pause (R-LC-1):**
  - `pause()` can be called by the Safe or the pauser; `unpause()` by the Safe only.
  - `setPauser` is Safe-only. A zero pauser is allowed and leaves only the Safe able to pause.
- **`treasuryBps` (R-LC-2):** default 3,000, range 0–7,000, Safe-only, instant.
- **`launchFee` (R-LC-5):** default 0, hard cap `50e6` (50 USDC in the 6-decimal view), Safe-only.
- **`addDexFactory(factory, VenueKind)` (R-LC-3):**
  - Safe-only and add-only: a second add reverts, and there is no remove.
  - The kind is stored, never probed.
  - The test registers the spec's initial three (v3 `V3_FEE`, Aero Lite `CL_TICKSPACING`, v2 `V2`) and checks that the v4 PoolManager is not listed.
- **Events (R-LC-4):** every setter emits old and new values. The add-only adder emits the new value only, because the old one is necessarily "not listed" (Q-9).
- **The Safe** is an immutable constructor argument (`ArgusV6SafeOwned`).

### 3.3 `ArgusV6QuoteRegistry`, `src/ArgusV6QuoteRegistry.sol` (R-QR-1…R-QR-7, R-QR-6, §7 rows)

**Admission (R-QR-1, R-QR-6)**
- `admitQuote(quote, kind, isUsd, minCrankRaw, flags)` reads `decimals()` and `symbol()` from the token, never from arguments. It refuses:
  - no code, or already admitted;
  - `minCrankRaw = 0`;
  - decimals above 18;
  - unknown flag bits;
  - `REBASING`;
  - `FEE_ON_TRANSFER`, except on the one quote named at deploy (`feeOnTransferException`, i.e. ARGUS: "admit it by name").
- `kind = BASKET` reverts `BasketsNotYetSupported`. This is the **P2b hook point**.
- `isQuoteSymbol(hash)` supports the Portal's §5 step 3 symbol check (Q-7).

**Safe setters (R-QR-2), all instant, each with an old/new event**
- `revoke` (final, Q-3), `setMinCrankRaw`, `setPriceVenue(factory, PriceVenue, approved)`, `setPriceReader(PriceVenue, reader)` and `setPricePools`.
- `setPriceReader` requires the reader to declare that venue kind.

**`setPricePools(quote, PricePoolSpec[1..3], maxDeviationBps)` (R-QR-3, R-QR-4, v2.9)**
- **Venue:** the venue must be approved. Its stored `PriceVenue` selects the reader, and the reader's address is **snapshotted into the pool entry**. Replacing a reader therefore never changes a quote's source behind `termsHash`; the Safe re-points the quote.
- **TWAP pool:** the factory must confirm it by the lookup its kind fixes:
  - v3: `getPool(t0, t1, pool.fee())`;
  - Aero Lite: `getPool(t0, t1, pool.tickSpacing())`.
- **v4 pool:** registered by **full PoolKey**:
  - `hooks == 0` is required (`V4PoolHasHook`);
  - the quote must be one of the two currencies;
  - **the registry derives the id itself** and requires the PoolManager to know it (sqrtPrice ≠ 0).
- **The other currency must be an admitted `isUsd` quote** (USDC), so the pool price is a USD price (Q-12).
- **Shape rules:**
  - `pools[0]` must be a TWAP venue (R-QR-7);
  - no duplicates; `minLiquidity > 0`;
  - TWAP: window > 0. v4: window 0;
  - the band is `0 < bps ≤ 10,000` for two or more pools, and must be 0 for one.
- **`priceSourceHash`** = `keccak256(abi.encode(pools, maxDeviationBps))`.
- **The shared bond price is cleared** in the same call (R-QR-7, DEC-8).

**`priceUsd(quote)` (R-QR-3, the Portal path, a view)**
- `isUsd` → $1. Not admitted → `ok = false`. BASKET → P2b hook point (revert).
- Each pool is read through its reader under the gas cap; a failed read is left out.
- With the usable pools that remain:
  - **3** → the median;
  - **2** → they must agree within the band, or `ok = false`. The returned price is the mean of two TWAPs, or the TWAP's own value when the other pool is v4 (Q-1);
  - **1** → that TWAP;
  - **no TWAP left** → `ok = false`. A v4 pool never prices alone, as a primary or as a fallback.
- `updatedAt` is the block number.

**Bond path (R-QR-7)**
- **`bondPriceUsd(quote, maxAge)`:**
  - returns the stored price if it is at most `maxAge` **blocks** old (DEC-3);
  - otherwise reads **the primary pool only**, stores `(price, block.number)` and emits `BondPriceUpdated`;
  - a failed or gas-starved read writes nothing, emits nothing and returns `(0, false)`.
- **`refreshBondPrice(quote)`:** permissionless; same rules, regardless of age.

**Gas cap and guard (R-QR-3, §0 item 7)**
- Each read is `staticcall{gas: PRICE_READ_GAS_CAP}` to the reader. Only 32 bytes of return data are copied, so a returndata bomb is impossible.
- The guard `gasleft() ≥ cap·64/63 + PRICE_READ_GAS_OVERHEAD` (overhead 10,000) runs **immediately before the call, after the call data is built**:
  - on the Portal path it reverts `InsufficientGasForPriceRead`;
  - on the bond path it skips with no side effects.

**The bug I found in my first draft**
- The guard ran *before* the four storage loads of the pool entry and the encoding.
- On a cold first read that is about 8.4k + 1k gas, plus the 2.6k cold reader access. That is more than the 10k overhead.
- So just above the threshold the reader received about 2.5k less than the cap.

**The test that catches it** (`ArgusV6QuoteRegistryGuardTest.test_R_QR_3_guardExactAtCapBoundary`)
- It calibrates a pool read to need all but ~100 gas of the cap. The read fails cheaply when short, which is the case an attacker needs.
- Every sweep call replays from one **all-cold** snapshot.
- Two things about forge 1.7.1 make this necessary, both measured:
  - `vm.cool` cools storage slots but **not accounts**;
  - `revertToState` restores coldness.
- **Mutation-checked:** with the guard put back before the storage loads, the test fails ("a starved caller made the read fail"). With the fix it passes.
- The coarser gas sweeps (unit and fork) passed on the old code too, because a read that runs out of gas burns its whole allowance and the remaining 1/64 cannot finish the call. That case is real but not the only one.

### 3.4 Price readers, `src/readers/` (R-QR-3, R-QR-4)

- **The interface `IArgusV6PriceReader`:** `venue()` and `read(PriceRead) → price`. A read **reverts on any failure**, with named errors: `LiquidityTooLow`, `CardinalityTooLow`, `NoPrice`, `BadWindow`.
- **`ArgusV6TwapReaderBase`** does one `observe([twapWindow, 0])` per read, checked on **every** read:
  - observation cardinality ≥ `twapWindow + 1`;
  - harmonic-mean liquidity over the window ≥ `minLiquidity`, from `secondsPerLiquidityCumulativeX128` (Uniswap `OracleLibrary.consult`), compared without truncation.
- **The price** is the arithmetic-mean tick, rounded toward −∞. `ArgusV6PriceMath` converts it to USD per whole token at 1e18:
  - the raw-USD amount for 10^(dq + 18 − du) raw quote units;
  - same branch structure as `getQuoteAtTick`, so no overflow at any valid sqrt price.
- **`ArgusV6UniV3TwapReader`:** slot0 has 7 fields.
- **`ArgusV6AeroLiteTwapReader`:** slot0 has 6 fields. Decoding an Aero Lite pool with the v3 shape reverts, which is tested on mocks and on the live WETH pool.
- **`ArgusV6UniV4SpotReader`:**
  - reads the current sqrt price and in-range liquidity via `StateLibrary`/`extsload`;
  - checks liquidity ≥ `minLiquidity` (v4 has no harmonic mean, Q-5);
  - is a cross-check only, never alone, never primary.
- **Chained routes (MAY): not built.** All seven initial routes pair directly with USDC (measured above), so it isn't trivial and isn't needed. The registry requires the counter-asset to be a $1 quote, so a `CHAINED` entry would be a new reader plus a registry change.

### 3.5 `ArgusV6FeeRouter`, `src/ArgusV6FeeRouter.sol` (R-FR-1…R-FR-4)

**Receipt (R-FR-1)**
- 6909 claims (held in the PoolManager), ERC-20 and native value (`receive()`).

**Permissionless steps (R-FR-2)**
- **`redeem(quote)`:** unlock → `burn(self, id, all)` + `take(quote, self, all)`. The deltas net to zero. The callback only accepts calls from the PoolManager.
- **`distribute(token)`:** splits the **unallocated** balance (balance − Σ owed) by the **current** `buybackBps` into two per-leg ledgers. The team leg takes the rounding, so the legs sum exactly.
- **`withdraw(leg, token)`:** pays that leg's current wallet. A blocked wallet reverts only its own `withdraw`; its owed amount survives, and the other leg is unaffected. Tested with a blocklist token (I-5).

**Native USDC on Arc**
- **`distribute(NATIVE = address(0))` is a no-op.** Arc's native value is counted through the `0x3600` view (Q-8).
- **`sweepNativeDust()`** pushes only `balance % 1e12`, the part the 6-decimal view cannot see:
  - split by `buybackBps`, 100,000 gas per push;
  - a refusing wallet keeps only its own dust;
  - the `0x3600` view of the balance never changes.

**Config, events, views**
- **R-FR-3:** `setWallets` and `setBuybackBps` are Safe-only and instant, with old/new events. Owed balances belong to the **leg**, so they follow a wallet change.
- **R-FR-4:** events for redeem, distribute, withdraw, dust sweep and every config change; `pending(leg, token)`.
- **P2b hook point (R-BSK-6):** marked in `distribute`, before the split.

### 3.6 Interfaces updated to v2.9 (Step 2)

- **`IArgusV6TakeoverDesk`:**
  - adds `applyForTakeover(address token, uint256 tweetId, string calldata contact) returns (uint256 appId)` (R-CTO-3). The return value is my choice;
  - error `PayeeActive` → **`PayeeStillActive`** (R-CTO-4). The registry's `PayeeActive` **event** is unchanged.
- **`IArgusV6Portal`:**
  - error `Expired` → **`LaunchExpired`** (§5 step 0). The desk's `Expired` event is unchanged;
  - adds `feeBounds() returns (uint16 minFeeBps, uint16 maxFeeBps)` (R-HOOK-2b).
- **`IArgusV6QuoteRegistry`:** the full P1a surface. `setPricePools` takes `PricePoolSpec[]` (v4 by full PoolKey).
- **`IArgusV6LineControl`, `IArgusV6FeeRouter`:** the full P1a surface, with events.
- **`IArgusV6TaxHook`:** NatSpec now says P1 includes R-HOOK-8 and R-HOOK-12 (v2.9).
- **Inventory (v2.9 §4.1):**
  - `IArgusV6PriceReader` (new) for the three readers;
  - `ArgusV6Fees` in `src/libraries/`;
  - `PriceVenue { UNI_V3_TWAP, AERO_LITE_TWAP, UNI_V4_SPOT }` in `ArgusV6Types.sol`, separate from LineControl's `VenueKind`.

## 4. Fork results (Arc mainnet, block 23,926,200)

### 4.1 Prices (`test_fork_R_QR_4_priceAllSevenQuotes`, `test_fork_report_routeData`)

Test config: `twapWindow` 600 s on every TWAP pool, `minLiquidity` 1. Bands are the spec defaults: 25 bps for EURC and cirBTC, 500 bps for ARGUS.

| Quote | Dec | Order | Route (R-QR-4) | `priceUsd` (USD) | Primary spot | Pair gap vs band |
|---|---|---|---|---|---|---|
| USDC | 6 | — | `isUsd` | 1.000000 | — | — |
| EURC | 6 | quote = token1 | Aero Lite `0xbe08…` + v4 `0xeb0f…` | 1.125575 | 1.125088 | 283 ppm vs 2,500 ppm |
| cirBTC | 8 | quote = token0 | v3 `0x8291…` + Aero Lite `0xd945…` | 84,207.01 | 84,205.72 | 0 ppm vs 2,500 ppm |
| XAUM | 18 | quote = token0 | v3 `0x5e82…` | 4,141.80 | 4,142.12 | — |
| WETH | 18 | quote = token0 | Aero Lite `0x6f30…` | 2,664.60 | 2,667.10 | — |
| ARGUS | 18 | quote = token1 | v3 `0x6a3b…` + v4 `0xb3f4…` | 0.016038 | 0.016046 | 707 ppm vs 50,000 ppm |
| GBPA | 6 | quote = token1 | Aero Lite `0x5e93…` | 1.323641 | 1.323547 | — |

**Pool state measured at 600 s:**

| Pool | Cardinality | Harmonic-mean liquidity (raw L) |
|---|---|---|
| EURC Aero Lite | 900 | 1.22e14 |
| cirBTC v3 | 3,600 | 4.13e11 |
| cirBTC Aero Lite | 900 | 5.82e11 |
| XAUM v3 | 1,000 | 5.05e15 |
| WETH Aero Lite | 900 | 1.23e17 |
| ARGUS v3 | 4,500 | 3.25e18 |
| GBPA Aero Lite | 900 | 5.40e12 |

v4 in-range liquidity: EURC 4.89e12, ARGUS 1.34e19.

**Other fork results**
- **v4 ids:** the ids derived from the two PoolKeys equal the route table's ids exactly (`test_fork_R_QR_4_v4PoolKeyIdMatchesRouteTable`).
- **Hooked v4 pool refused:** the real Portal 8 sample launch pool (hook `0xa41f…60Cc`) reverts `V4PoolHasHook`.
- **Drained and low-cardinality pools are left out** on live cirBTC pools:
  - Aero Lite `minLiquidity` set one above its measured harmonic mean, then `twapWindow` = its cardinality: either way cirBTC prices from v3 alone;
  - both pools left out → `ok = false`.
- **Out of band:** the realistic attack was run.
  - The EURC v4 pool's current price was pushed about 2% inside one transaction by a real v4 swap (EURC in, USDC out taken as 6909 claims).
  - Spot went to 1.1031 against the Aero TWAP's 1.1256.
  - `priceUsd(EURC)` returned `ok = false`.
- **Gas-starved callers:**
  - cirBTC, EURC and ARGUS were swept from 30k to 500k gas in 1,500-gas steps. Every call reverted or returned the full-gas answer.
  - The bond path (ARGUS, 30k–300k): every call reverted, skipped with nothing written, or stored the full-gas price.
- **Failed bond read** (primary `observe` mocked to revert after a good refresh): nothing written, no event, `ok = false`.
- **One read per interval:** two `bondPriceUsd(WETH, 120)` calls 120 blocks apart make exactly one `observe` call.
- **Router on Arc's PoolManager:** 1,000 EURC of 6909 claims redeemed out of the PoolManager's real reserves, split 800/200 and withdrawn to both legs.

### 4.2 Gas per pool read, and the proposed cap (§0 item 7)

Method:
- Cold reader and pool, via `vm.cool`, which cools storage slots. The test-side CALL overhead is included, so these are upper bounds.
- "As is" is the pinned state, at 600 s and at the largest window the pool's cardinality allows.
- "Card. 65,535" forces slot0's cardinality field to the maximum. The unwritten slots read as uninitialised, as after a real `increaseObservationCardinalityNext`. Measured at 600 s and 3,600 s.

| Pool | Venue | As is @600 s | As is @max window | Card. 65,535 @600 s | Card. 65,535 @3,600 s |
|---|---|---|---|---|---|
| EURC `0xbe08…` | Aero Lite | 74,805 | 70,304 | 88,438 | 80,468 |
| EURC `0xeb0f…` | v4 spot | 11,660 | — | — | — |
| cirBTC `0x8291…` | v3 | 81,312 | 81,948 | 82,912 | **92,116** |
| cirBTC `0xd945…` | Aero Lite | 70,401 | 70,240 | 71,882 | (`OLD`)* |
| XAUM `0x5e82…` | v3 | 20,871 | 70,266 | 23,388 | 77,597 |
| WETH `0x6f30…` | Aero Lite | 61,064 | 72,600 | 75,479 | 83,234 |
| ARGUS `0x6a3b…` | v3 | 76,300 | **82,504** | 86,512 | 82,539 |
| ARGUS `0xb3f4…` | v4 spot | 9,468 | — | — | — |
| GBPA `0x5e93…` | Aero Lite | 70,409 | 70,410 | 81,985 | 80,285 |

\* An artefact of forcing the field: `observe` reverts `OLD` because the oldest real observation in that state is younger than 3,600 s.

The spec's measured 62,165–79,124 for one `observe` agrees with the "as is" column.

End-to-end `priceUsd` gas, cold:

| Quote | Gas | Pools read |
|---|---|---|
| USDC | 3,695 | none |
| XAUM | 37,326 | |
| WETH | 77,518 | |
| GBPA | 86,861 | |
| ARGUS | 112,818 | TWAP + v4 |
| EURC | 113,537 | TWAP + v4 |
| cirBTC | 178,952 | two TWAPs |

**Proposed cap: `PRICE_READ_GAS_CAP = 120,000`** (overhead 10,000), now in the contract.
- The spec's ~85,000 covers today's pools (worst 82,504, a 3% margin), but not a pool whose cardinality someone has raised. Anyone can call `increaseObservationCardinalityNext`, and at Arc gas prices it is cheap.
- At 65,535, `observe`'s binary search is about 16 iterations; the worst measured is **92,116**. An analytic bound for a fully initialised 65,535-slot array, at two cold observation loads per iteration, is about 97k.
- 120,000 is 30% above the measured worst case and about 24% above that bound.
- **Cost:** the guard needs about 132k gas free per pool read. That is trivial against the launch budget (≤ 12M), and on a swap it matters only on the rare refresh swap.
- `test_fork_R_QR_3_gasAtMaxCardinality` asserts the cap holds against the forced-maximum measurements.

## 5. `buybackBps` bounds (§0 item 10, X1): 0–10,000, not narrowed

- **The ratio guards nothing on-chain.** No accounting depends on it, and it applies only at `distribute` time.
- **Narrowing protects nothing.** The Safe can already set both legs' wallets to any address instantly (R-FR-3), which is a strictly larger power than the ratio.
- **Both extremes are legitimate operations.** 10,000 means all to buybacks; 0 pauses buybacks without moving the buyback wallet.
- Tested at 0, 8,000 and 10,000; 10,001 reverts `BuybackBpsAboveMax`.

## 6. Requirements and coverage

**REQUIREMENTS.md (v2.9)**
- The source line now names v2.9. The R-ID set and levels are unchanged: 115 IDs, 112 MUST, checked by the tool.
- **OFF-CHAIN tags:** R-QR-4b, R-ID-11, R-CTO-7, R-CTO-8 and R-BSK-8. R-BSK-9 (a SHOULD) is tagged the same way.
- Notes updated where v2.9 answered a P0 question:
  - **Q-PH-1:** R-HOOK-8 and R-HOOK-12 are now "P1 (P4 proves)";
  - **Q-PH-2:** R-LV-1's gate is now "before P4 exit";
  - **Q-CTO-1, Q-NAME-1:** the new names;
  - **Q-SIG-1 / Q-SIG-2 / Q-ERR-1:** the builder names them;
  - **Q-INV-1, Q-QR-1, Q-QR-2:** the inventory, enum and PoolKey answers;
  - **Q-STAT-1:** the §0 #15 wording;
  - **Q-REQ-1:** the OFF-CHAIN tags.
- R-QR-3 and R-FR-3 stay **OPEN** (§0 items 7 and 10). Their notes carry this phase's proposals until they are reviewed.

**`tools/check-reqs`**
- OFF-CHAIN rows are excluded from MUST coverage and from `--strict`, and listed separately (v2.9 §12).
- It warns if a test cites an OFF-CHAIN ID.
- CI stays `--report`. `--strict` exits 1 until the later-phase contracts exist.

**Coverage now: 18 of 107 on-chain MUSTs**
- R-LC-1, R-LC-2, R-LC-3, R-LC-4, R-LC-5
- R-QR-1, R-QR-2, R-QR-3, R-QR-4, R-QR-5, R-QR-6, R-QR-7
- R-FR-1, R-FR-2, R-FR-3, R-FR-4
- **R-HOOK-2b, partial:** the one-definition library and the scan. The hook, Portal, `feeBounds()`, terms-hash and swap-level CI tests come with those contracts.
- **R-EX-2, partial:** the constants and the `MAX_MOVE ≤ CAP` assertion only. The crank rules are P4.

I removed three accidental "citations" from my own test comments: R-QR-4b, R-BSK-2 and R-HOOK-3. The tool counts any ID in a `.t.sol`, and none of those three is proven here.

**Tests (92 in all: 5 from P0, 87 new)**
- **`test/p1a/ArgusV6Fees.t.sol` (4):** fee bounds; no other fee constant in `src/`; crank constants; `MAX_MOVE ≤ smallest CAP` with θ = 201 / 404 / 2,107.
- **`test/p1a/ArgusV6LineControl.t.sol` (14, one a fuzz):** pause and unpause roles, `setPauser`, treasuryBps bounds and auth (with a fuzz), DEX factories (initial set, add-only, Safe-only), launchFee cap and auth, every setter's old/new event, zero-Safe constructor.
- **`test/p1a/ArgusV6QuoteRegistry.t.sol` (41):**
  - admission: fields, event, refusals, the BASKET hook point, R-QR-6 flags and the ARGUS exception;
  - Safe-only on every setter, revoke, minCrankRaw, venues, readers, the `setPricePools` old/new event;
  - `priceSourceHash`, v4 by PoolKey, the hook refusal, v4 key validation, factory confirmation, registration refusals, counter-must-be-USD, reader snapshot;
  - pricing: USD and unadmitted quotes, both orderings × 6/8/18 decimals, price math, mean-tick rounding, the two-pool band, v4 cross-check only, v4 never alone, median of three, failed pools left out, reader checks, Aero Lite's 6-field slot0, gas-starved sweep, per-pool cap, the exact-boundary guard (its own contract);
  - R-QR-5: no Portal 7/8 route surface (10 selectors from Portal 8's deployed registry);
  - bond path: one read per interval, stale re-read of the primary only, failed read writes nothing, gas-starved bond path, `setPricePools` clears, v4 never primary, permissionless refresh and USD.
- **`test/p1a/ArgusV6FeeRouter.t.sol` (13, one a fuzz):** 6909 receipt and redeem, empty redeem, callback auth, ERC-20 receipt, native counted through the USDC view, dust sweep including a refusing wallet, the exact split, independent legs under a blocklist, `setWallets`, `setBuybackBps` bounds and timing, events and `pending`, and an I-5 fuzz over 512 runs.
- **`test/p1a/fork/ArgusV6PricingFork.t.sol` (15):** listed in §4.

## 7. Contract sizes so far (runtime / initcode, bytes; compiler settings unchanged)

| Contract | Runtime | Initcode |
|---|---|---|
| `ArgusV6QuoteRegistry` | 13,061 | 13,329 |
| `ArgusV6FeeRouter` | 4,762 | 5,347 |
| `ArgusV6UniV3TwapReader` | 3,744 | 3,772 |
| `ArgusV6AeroLiteTwapReader` | 3,715 | 3,743 |
| `ArgusV6LineControl` | 2,296 | 2,689 |
| `ArgusV6UniV4SpotReader` | 1,925 | 1,953 |
| `ArgusV6Fees`, `ArgusV6PriceMath` (libraries, internal only) | 85 | 135 |

## 8. New names introduced (for review; "Names the spec does not give", v2.9 header)

**Types (`ArgusV6Types.sol`)**
- `PricePoolSpec` (the registration input).
- `PricePool`, redefined from P0: `reader, venue, pool, poolId, quoteIsToken0, usdDecimals, twapWindow, minLiquidity`.
- `PriceRead`.
- `PriceVenue`'s members are the spec's.

**Base (`ArgusV6SafeOwned`)**
- `safe`, `onlySafe`, errors `NotSafe`, `ZeroAddress`.

**LineControl**
- Functions: `pauser`, `setPauser`, `setLaunchFee`, `addDexFactory`.
- Constants: `MAX_TREASURY_BPS`, `MAX_LAUNCH_FEE`.
- Events: `LaunchesPausedSet(oldPaused, newPaused, by)`, `PauserSet`, `TreasuryBpsSet`, `LaunchFeeSet`, `DexFactoryAdded(factory, kind)`.
- Errors: `NotSafeOrPauser`, `TreasuryBpsAboveMax`, `LaunchFeeAboveCap`, `DexFactoryAlreadyAdded`.

**QuoteRegistry**
- Functions: `admitQuote`, `setMinCrankRaw`, `setPriceVenue`, `setPriceReader`, `flags`, `pricePools`, `priceVenues`, `priceReader`, `bondPrice`, `isQuoteSymbol`. `refreshBondPrice` now returns `(price, ok)`.
- Constants: `PRICE_READ_GAS_CAP`, `PRICE_READ_GAS_OVERHEAD`, `FLAG_REBASING` (1), `FLAG_FEE_ON_TRANSFER` (2).
- Immutable: `feeOnTransferException`.
- Events: `QuoteAdmitted`, `QuoteRevokedSet`, `MinCrankRawSet`, `PriceVenueSet`, `PriceReaderSet`, `PricePoolsSet(quote, oldPools, oldBand, oldHash, newPools, newBand, newHash)`.
- Errors: `AlreadyAdmitted`, `NotAdmitted`, `AlreadyRevoked`, `NotAdmissible`, `UnknownFlags`, `UnsupportedDecimals`, `NoCode`, `ZeroMinCrankRaw`, `BasketsNotYetSupported`, `UsdQuoteHasNoPools`, `BadPoolCount`, `BadMaxDeviation`, `PrimaryMustBeTwap`, `VenueNotApproved`, `ReaderNotSet`, `ReaderVenueMismatch`, `BadPoolSpec`, `PoolNotConfirmed`, `V4PoolHasHook`, `QuoteNotInPool`, `CounterNotUsd`, `ZeroMinLiquidity`, `DuplicatePool`, `InsufficientGasForPriceRead`.
- The event for revocation is `QuoteRevokedSet`, so it does not share a name with the Portal's `QuoteRevoked` error (cf. P0 Q-NAME-1).

**Readers**
- `IArgusV6PriceReader` (`venue`, `read`), with errors `LiquidityTooLow`, `CardinalityTooLow`, `NoPrice`, `BadWindow`.
- `ArgusV6TwapReaderBase`, `ArgusV6UniV3TwapReader`, `ArgusV6AeroLiteTwapReader`, `ArgusV6UniV4SpotReader`.
- `ArgusV6PriceMath.usdPerWholeToken`, with error `DecimalsOutOfRange`.
- External views: `ITwapPoolLike`, `IUniV3PoolLike`, `IAeroLitePoolLike`, `IUniV3FactoryLike`, `IAeroLiteFactoryLike`.

**FeeRouter**
- State and constants: `buybackWallet`, `teamWallet`, `allocated`, `poolManager`, `NATIVE`, `MAX_BUYBACK_BPS`, `NATIVE_DUST_UNIT`, `NATIVE_DUST_GAS`.
- Events: `Redeemed`, `Distributed`, `Withdrawn`, `NativeDustSwept`, `WalletsSet(oldBuyback, oldTeam, newBuyback, newTeam)`, `BuybackBpsSet`.
- Errors: `BuybackBpsAboveMax`, `NotPoolManager`.
- Constructor: `(safe, poolManager, buybackWallet, teamWallet)`.

**Fees**
- The constants' Solidity types: `MIN/MAX_FEE_BPS` `uint16`; `MAX_STEP`/`MAX_MOVE` `int24` (ticks); `K` `uint32` (blocks); `MIN_FILL_BPS` `uint16`; `BUCKET_WINDOW` `uint32`.

**Desk**
- `applyForTakeover` returns `uint256 appId`.

## 9. Spec questions not resolved by me

1. **Q-1 (R-QR-3): what price is returned when two usable pools agree?**
   - The spec says they must agree within the band, but not which value is returned.
   - **Built:** two TWAPs → their mean (the median of two); TWAP + v4 → the TWAP's own value, so the v4 pool stays "cross-check only".
   - **Alternative:** always the primary's value. It is a one-line change. With a 25 bps band the difference is at most 12.5 bps.
2. **Q-2 (R-QR-3, R-QR-4): the venue enum is closed.**
   - v2.9 fixes `PriceVenue` to three members. "The Safe can register a new audited reader contract with its venue kind" can therefore only **replace** a reader of an existing kind.
   - A venue of a fourth shape needs a new registry. Confirm that this is intended.
3. **Q-3 (R-QR-2): `revoke` is final.**
   - The spec names `revoke(quote)` but no un-revoke, so a revoked quote can never be re-admitted to this registry.
   - Confirm, or name an un-revoke (e.g. `setRevoked(quote, bool)`).
4. **Q-4 (R-QR-6): the share multiplier.**
   - "If the token is not 1:1 with a share, the reader applies the multiplier." With pool-only pricing the pool trades the token itself, so its price is already per token and no multiplier applies.
   - 0 of the 7 quotes has one. Not implemented. Confirm, or say where a multiplier would come from.
5. **Q-5 (R-QR-3): the v4 per-read check.**
   - v4 keeps no observations, so there is no harmonic mean or cardinality.
   - **Built:** current in-range liquidity ≥ `minLiquidity`, and `twapWindow` must be 0. Confirm.
6. **Q-6 (R-QR-4, §10 step 4): deploy config the spec does not give.**
   - Per-pool `twapWindow` and `minLiquidity`, and per-quote `minCrankRaw` (~$1).
   - The R-QR-4 bar ($30k–$50k) is for admission; `minLiquidity` is in raw L units.
   - Constraint measured at the pin: `twapWindow ≤ cardinality − 1`. Six of the seven route pools have cardinality 900–1,000, so windows are at most 899–999 s unless someone raises them.
   - Fork tests used 600 s and `minLiquidity` 1. **Needed before P7.**
7. **Q-7 (§5 step 3, R-QR-1 `symbolHash`): is the symbol check exact bytes or case-insensitive?**
   - `isQuoteSymbol(keccak256(bytes(symbol)))` is exact. "usdc" would not collide with "USDC". The Portal applies the rule in P1, so decide before the Portal is built.
8. **Q-8 (R-FR-1): `distribute(native)`.**
   - "a no-op alias" was read as a no-op: nothing happens, because native value is distributed by `distribute(0x3600)`.
   - The alternative reading is an alias that forwards to `distribute(0x3600)`. Harmless either way; confirm.
9. **Q-9 (R-LC-4, R-QR-2): add-only setters.**
   - `addDexFactory` and `admitQuote` emit the new value only. The old value is necessarily "absent", because a second call reverts. Confirm this meets "old and new values".
10. **Q-10 (R-QR-3): withdrawing a price venue.**
    - `setPriceVenue(f, k, false)` stops new registrations on it. Pools already registered keep pricing until the Safe re-points them; the alternative was an extra cold load on every read.
    - Confirm, or make venue withdrawal take effect at read time.
11. **Q-11 (R-QR-3): the counter-asset.**
    - Every pool must pair the quote with an admitted `isUsd` quote. A v4 pool keyed on native currency (`address(0)`) is refused, because `address(0)` cannot be admitted.
    - All seven routes use `0x3600`. Confirm, or admit native USDC as a separate $1 currency.

**Notes, not questions**
- **The Arc USDC precompiles** (`0x1800…00/01`) are needed for any fork test that moves `0x3600`. They are still not on this machine (P0 §7.5). P1b's Portal and escrow fork tests will need them, or the audit harness's mocks.
- **forge 1.7.1:** `vm.cool` cools storage slots, not accounts. Gas-sensitive tests must replay from a snapshot taken before the account is first touched. Measured in scratch; the boundary test does this.
- **Live-state finding:** at the pin, EURC's Aero Lite TWAP and v4 spot differ by 283 ppm, ARGUS's by 707 ppm, and cirBTC's two TWAPs by 0. All are inside the spec's default bands (2,500 / 50,000 / 2,500 ppm).

## 10. Deviations from the spec

None. These are the builder choices this phase made inside what the spec leaves open:
- the cap (§0 item 7, §4.2);
- the `buybackBps` bounds (§0 item 10, §5);
- the names (§8);
- Q-1, Q-3, Q-5, Q-8 and Q-10, each built as described in §9;
- `CHAINED` routes (MAY) not built (§3.4);
- baskets left as marked P2b hook points: `admitQuote`, `setPricePools`, `priceUsd`, `bondPriceUsd`, `refreshBondPrice`, `FeeRouter.distribute`.
