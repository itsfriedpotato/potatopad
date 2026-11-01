# Portal 9 v4 quote add-on: the contracts (run D2)

Run D2, 2026-11-01, branch `portal9/v4-quote-addon`. **M's decision:** build both models as production contracts. M3
(`V4_RECORDED_TWAP`) is a keeper-fed recorded v4 price accepted only inside a Safe-set band. M1 (`SAFE_SET_PRICE`) is a
Safe-set USD price with an expiry. A quote moves between them with `setPricePools`. M2 (recorded without a band) is not
built, and the reader enforces that: a feed with no band never prices, and a band can be moved but never cleared.

**Not audited.** `contracts-portal9/src` is untouched. Tooling, keeper, site and runbook come in later runs. Nothing is
deployed; the deploy script has no broadcast path.

## 1. Decisions M needs to see

1. **The Safe-named hook rule refuses every Portal 7 and Portal 8 launch hook.** Design §6.1 hoped to name those families,
   but the rule it set refuses any hook with a swap return-delta flag, and both families carry one:

   | Family | Permission bits | Return-delta flags | Real hook on the fork, `portal()` confirmed |
   |---|---|---|---|
   | Portal 7 | `0x2044` | AFTER_SWAP_RETURNS_DELTA | `0xfda9…2044`, Portal 7 `0xB021…97Da` |
   | Portal 8 | `0x20CC` | both | `0xc3d6…20cc`, Portal 8 `0xeed7…5D93` |

   Fork case (h) shows `setNamedHook` refusing both real addresses. So **the ~11,300 Portal 7/8 tokens cannot use M3 under
   the rule as written; M1 is their only route.** I built the rule as specified. To change it, M would need the auditor to
   accept a family-specific check, such as reading the old Portal's own record, and to accept that those hooks' tax legs
   leave slot0 as the curve price. Naming also works hook by hook, since these hooks are per-launch: one Safe transaction
   per token.

   Portal 9 TaxHooks (`0x28EC`, also with return-delta flags) are unaffected. They pass as the launch's own hook, verified
   by `portal.launches(asset).hook`, and never by name.

2. **M1's `confirm` returns the asset in the pool id, not 0.** The brief asked for `(feed, 0, sorted(asset, USDC))`. The
   registry's `PriceRead` has no quote address, so `read` receives only `(feed, id)`. An id of 0 could not say which asset
   to price. It returns `(feed, bytes32(asset), sorted(asset, USDC))`, as the prototype did.

3. **A band can be made meaninglessly wide.** `setBand(asset, 1, type(uint128).max)` is accepted, and that is M2 by
   another name. The contract leaves this to the Safe. I propose the later tooling run makes `verify_batch.py` refuse a
   band wider than M's ceiling (see §5).

## 2. The contracts

| Contract | Kind | Role | Runtime bytes |
|---|---|---|---|
| `ArgusV6V4PriceRecorder` | venue of `V4_RECORDED_TWAP` | keeps the price history; one feed per asset | 8,939 |
| `ArgusV6V4RecordedTwapReader` | reader of `V4_RECORDED_TWAP` | a view over the recorder; applies the band | 3,893 |
| `ArgusV6SafePriceFeed` | venue of `SAFE_SET_PRICE` | holds the Safe's prices | 1,495 |
| `ArgusV6SafePriceReader` | reader of `SAFE_SET_PRICE` | a view over the feed | 1,274 |

All four: solc 0.8.26, cancun, via-IR, 200 runs, as the line; no reason was found to differ. The Safe is immutable
(`ArgusV6SafeOwned`); no transfer, proxy or upgrade. Both readers declare `currentPriceOnly() = false`, so each may be a
primary and price alone. Both are stateless.

### 2.1 `ArgusV6V4PriceRecorder`

**Roles**

| Who | May call |
|---|---|
| Safe | `setKeeper`, `setNamedHook`, `addFeed`, `setFeedParams`, `setBand`, `removeFeed` |
| Keeper | `pokeChecked` only. There is no permissionless poke |
| Anyone | `consult`, `feed`, `keyOf`, `observation`, `assetOfPool`, `isKeeper`, `isNamedHook` |

**Refusals**

| Call | Error | When |
|---|---|---|
| any Safe call | `NotSafe` | caller isn't the Safe |
| `pokeChecked` | `NotKeeper` | caller isn't a keeper (the Safe isn't one either) |
| `setKeeper`, `setNamedHook` | `ZeroAddress` | address 0 |
| `setNamedHook(on)` | `HookHasReturnDelta` | the address carries BEFORE_ or AFTER_SWAP_RETURNS_DELTA |
| `addFeed` | `FeedExists` / `PoolFeedExists` | the asset, or the pool, already has a feed |
| `addFeed` | `AssetNotInKey` | asset 0, or not a currency of the key |
| `addFeed` | `BadCounter` | the other currency is neither USDC nor native, or the asset is USDC |
| `addFeed` | `HookNotAllowed` | the hook is not 0, not named, and not `portal.launches(asset).hook` |
| `addFeed`, `pokeChecked` | `PoolManagerUnlocked` | the PoolManager is unlocked |
| `addFeed` | `PoolNotInitialized` | the pool has no price |
| `addFeed`, `setFeedParams` | `BadFeedParams` | see the bounds in §3 |
| `setBand` | `BadBand` | not `0 < lo < hi` |
| `removeFeed` | `RouteUsesFeed` | the asset's live route has a pool on this recorder |
| `pokeChecked` | `TickMoved` | the live tick is more than `maxDevTicks` from the keeper's read, either way |
| `consult` | `UnknownFeed`, `ZeroWindow` | no feed; window 0 |
| `consult` | `WindowTooThin` | `minSamples × 2 × minSpacing < window` (design §6.5) |
| `consult` | `ShortHistory` | the ring's oldest sample is after the window's start |
| `consult` | `Stale` | the latest sample is older than `maxAge` |
| `consult` | `TooFewSamples` | fewer than `minSamples` samples inside the window |
| `consult` | `LiquidityBelowFloor` | the latest sampled liquidity is under the feed's floor |

A poke inside `minSpacing` is not refused: it returns `false`, changes nothing and emits nothing.

**`removeFeed` is checkable on chain.** The registry exposes `pricePools(asset)`, reached through the Portal's public
`quoteRegistry()`, read when needed so the constructor needs no live Portal. Only the asset's own route can use its feed:
the reader reports the pool as (asset, USDC), and a USD quote takes no pools. Baskets hold no pools; they read their
constituents' routes, so the one check covers them. A route on another recorder doesn't block removal.

**Events:** `KeeperSet`, `NamedHookSet`, `FeedAdded`, `FeedParamsSet`, `BandSet`, `FeedRemoved`, `Sampled`. Setters give old
and new values.

**Overflow and rounding** are reviewed in the contract's NatSpec, cumulative by cumulative: `|tickCum| < 2^52` for the
whole uint32 time range against int56's `2^55`, exact interpolation, flooring as Uniswap's `OracleLibrary`, and uint32
timestamps failing closed in 2106.

### 2.2 `ArgusV6V4RecordedTwapReader`

**Spec:** `factory` = recorder, `pool` = asset, `v4Key` empty, `twapWindow` ≥ 600, `minLiquidity` > 0.

- `confirm` refuses a bad spec (`BadPoolSpec`), no feed (`PoolNotConfirmed`), anything `consult` refuses, and no band
  (`BandNotSet`). It returns `(recorder, v4 pool id, token0, token1)`. A native-counter pool comes back as
  `(USDC, asset)`, in the pool's own order (native is always currency0), so the registry's `quoteIsToken0` is right.
- `read` refuses a short window (`BadWindow`), an unknown pool (`PoolNotConfirmed`), anything `consult` refuses, no band
  (`BandNotSet`), `LiquidityTooLow`, `NoPrice` and `OutsideBand` (the edges are inclusive). **It never reads the live pool.**
- **Native counter:** it prices with counter decimals 18 in place of the registry's 6. `base` in `usdPerWholeToken` is then
  10^12 smaller, which is exactly the rescale.

### 2.3 `ArgusV6SafePriceFeed` and `ArgusV6SafePriceReader`

- `setPrice(asset, priceUsd1e18, expiry, overrideMaxChange)`. Safe only. Refuses: asset 0 or USDC (`BadAsset`); price 0 or
  above 192 bits (`BadPrice`, since the bond path stores 192); `expiry ≤ now` or beyond `now + maxExpirySpan` (`BadExpiry`);
  a change above 50% of the last price set, unless `overrideMaxChange` is true (`ChangeTooLarge`). The override shows in
  the event.
- `clearPrice(asset)`. Safe only. Added for incidents: it stops a wrong price at once.
- **Spec:** `factory` = feed, `pool` = asset, `v4Key` empty, `twapWindow` 0, `minLiquidity` > 0 (required by the registry,
  ignored here).
- `read` refuses `BadWindow`, `NoPrice` and `Expired`. A price is valid through its expiry second.

**What the registry's other checks do with M1** (in full in the reader's NatSpec):

- It requires the venue approved, the kind registered, `minLiquidity` > 0, the quote in the pair and the other side an
  admitted USD quote. No market is checked: the pair is a statement about this feed.
- `setPricePools` changes `priceSourceHash` and clears the shared bond price.
- **Bond path:** a swap accepting a stored price up to `maxAge` blocks old gets it without calling the reader. The TaxHook
  asks for 119 or 1,199 blocks by distance (`ArgusV6TaxHook.sol:90-91`, `:399`, `:482`), so a stored price can outlive the
  feed's expiry, or a `clearPrice`, by up to about 10 minutes (at 2 blocks a second). The same holds for M3 after a feed goes
  stale or out of band. The unit test `test_registry_route_primaryAlone_expiry_failsClosed` shows it.

## 3. Parameters and proposed defaults

| Parameter | Proposed | Contract's bound | Why |
|---|---|---|---|
| `minSpacing` | 30 s | 1 – 3,600 s | D1 proved 12 s, at about $10.4 a day per feed; 30 s costs about $4.2. The ring then spans 7,680 s |
| `maxAge` | 150 s | `minSpacing` – 10 × `minSpacing` | five missed slots before the quote pauses |
| `minSamples` | 10 | 1 – 255 | half the slots in a 600-s window at 30 s |
| `twapWindow` | 600 s | ≥ 600 s, and `minSamples × 2 × minSpacing ≥ window` | design §6.5's floor |
| Feed floor, route `minLiquidity` | 25% of the pool's liquidity at admission | > 0 | D1's setting; refuses a drained pool |
| Band, real assets | ±50% of the 7-day range | `0 < lo < hi` | design §8. Reset when the price nears an edge |
| Band, Argus tokens | ±30%, opt-in | as above | design §8 |
| `maxExpirySpan` (M1) | 7 days | > 0; constructor value | covers a long market holiday; set each price shorter, 1 day for a stock |
| `MAX_CHANGE_BPS` (M1) | 50% | a constant | catches a mistyped digit; above it needs the explicit override |

**D1's proof settings (12 s, minSamples 10, window 600 s) now refuse with `WindowTooThin`.** Design §6.5 sets
`minSamples ≥ window / (2 × minSpacing)`, which is 25 at 12 s. The contract enforces that rule, so a 12-s feed needs
`minSamples` 25.

**Known limits, by design:**

- The liquidity floor reads the **latest sample only** (a minimum over the window would cost one cold slot per sample). On a
  hookless pool, liquidity added just for the keeper's sample passes the floor.
- After a keeper outage the window still weighs the tick held through the gap, until new samples replace it. `minSamples`
  and `maxAge` bound how soon it prices again, not how much of the window is old.
- A compromised keeper can pick when to sample and can pass any `maxDevTicks`, so it can steer the average, inside the band.

## 4. Gas

Cold (`vm.cool`), with `priceReadGasCap` = 150,000. The TaxHook's bond budget is 600,000 less 204,000 held back, so a whole
bond path must stay under 396,000. Every row asserts both limits.

| Case | Portal path `priceUsd` | Bond path `refreshBondPrice` | Largest single `reader.read` | % of the cap |
|---|---|---|---|---|
| **Fork** (a) WETH/USDC hookless, M3 | 51,392 | 74,311 | 34,830 | 23% |
| **Fork** (b) Q's own hooked pool, M3 ±30% | 51,461 | 74,355 | 34,931 | 23% |
| **Fork** (c) basket [EURC v3, ARGUS v3, Q M3] (one recorded) | 89,558 | 157,555 | 34,936 | 23% |
| **Fork** (c) basket [EURC v3, WETH M3, Q M3] | 107,566 | 175,556 | 37,138 | 25% |
| **Fork** (f) Q under M1 | 20,842 | 43,745 | 4,295 | 3% |
| **Fork** (f) Q switched to M3 | 51,365 | 74,259 | 34,838 | 23% |
| **Fork** (g) native-counter pool, M3 | 51,111 | 74,037 | 34,555 | 23% |
| **Unit** M3 on a full ring, window 7,500 s | 51,174 | 74,084 | 44,375 | 30% |
| **Unit** M1 | 10,842 | 33,755 | 4,032 | 3% |
| **Unit** basket [M3, M1, M1], full ring (one recorded) | 104,140 | 172,240 | under the M3 row | |
| **Unit** basket [M3, M3, M3], full rings (the add-on's worst) | 184,359 | 252,508 | under the M3 row | |

The full-ring rows are the worst case: every ring has wrapped, and the window reaches almost back to the oldest slot, so the
binary search goes deepest. **No read exceeds 30% of the cap, and the add-on needs no cap change.**

**Keeper** (forge's call gas, excluding the 21,000 intrinsic and calldata): `addFeed` 189,176; a storing `pokeChecked` into a
fresh slot 47,067 (about 68,000 as a transaction, which matches D1's receipt, and cheaper once the ring wraps and slots are
overwritten); a poke inside `minSpacing` 18,343.

## 5. The Safe's transactions

Every step is a Safe transaction after 12.11b, never on deploy day. Deploying the four contracts is not a Safe step.

**Once, to enable the add-on:**

1. `QuoteRegistry.setPriceReader("V4_RECORDED_TWAP", recordedReader)` (the reader is reserved line-wide for good)
2. `QuoteRegistry.setPriceVenue(recorder, "V4_RECORDED_TWAP", true)`
3. `QuoteRegistry.setPriceReader("SAFE_SET_PRICE", safeReader)`
4. `QuoteRegistry.setPriceVenue(feed, "SAFE_SET_PRICE", true)`
5. `recorder.setKeeper(keeper, true)`

**To enable an asset under M3:**

1. Only for a named hook: `recorder.setNamedHook(hook, true)`
2. `recorder.addFeed(fullKey, asset, 30, 150, 10, floor)`
3. The keeper feeds it, for ≥ 7 days under DR-C-110 (a) as design §6.5 reads it. It can gather history but cannot price yet
4. `recorder.setBand(asset, lo, hi)`
5. `QuoteRegistry.admitQuote(asset, TOKEN, false, minCrankRaw, 0)`
6. `QuoteRegistry.setPricePools(asset, [{factory: recorder, pool: asset, v4Key: 0, twapWindow: 600, minLiquidity}], 0)`
7. If step 5 used a placeholder: `QuoteRegistry.setMinCrankRaw(asset, $1 of the asset)`

**To enable an asset under M1:**

1. `feed.setPrice(asset, price, expiry, false)`
2. `QuoteRegistry.admitQuote(asset, TOKEN, false, minCrankRaw, 0)`
3. `QuoteRegistry.setPricePools(asset, [{factory: feed, pool: asset, v4Key: 0, twapWindow: 0, minLiquidity: 1}], 0)`
4. `feed.setPrice` again before each expiry

**To move a quote** (fork case (f), both ways):

- **M1 to M3:** `addFeed`; let it run; `setBand`; then `setPricePools` to the recorder. `confirm` refuses until the feed
  covers the window and has a band, so the quote keeps its M1 price until then.
- **M3 to M1:** `feed.setPrice`, then `setPricePools` to the feed, then optionally `recorder.removeFeed(asset)`.
- Either way, `priceSourceHash` changes, so a launch signed against the old terms must re-preview. The shared bond price is
  cleared. Existing launches keep trading.

## 6. Deploy

`tools/portal9-addon-deploy predict` and `tools/portal9-addon-deploy --simulate --rpc-url http://127.0.0.1:<port>`. CREATE2
through `0x4e59b44847b379578588920ca78fbf26c0b4956c`, with salts `keccak256("argus.portal9.addon.v1:<Name>")`. Constructor
inputs are in `addon-config.anvil.json`: the Safe, the Portal, the PoolManager, USDC and `maxExpirySpan`.

The script refuses a config whose Safe or Portal isn't the line's, and any address equal to one of the line's 18. There is
**no broadcast path**: the script holds no `vm.broadcast` and refuses a broadcast context, so a later run must add one on
purpose.

**Predicted addresses (anvil config):**

| Contract | Address |
|---|---|
| `ArgusV6V4PriceRecorder` | `0x88816554A02CF364E5199F81543BC6f435Ac9565` |
| `ArgusV6V4RecordedTwapReader` | `0x61A6e8Ef656AF0519B96827501121B9f79D90905` |
| `ArgusV6SafePriceFeed` | `0xEB3CF340b5780CC08088f5D982a777f36f05222f` |
| `ArgusV6SafePriceReader` | `0x27A5e7b1DA325d5902B5d9A0EF7d89fF4E3749D0` |

The same addresses come from a clean build and from a checkout at another path.

Any contract edit moves these. `test_committedPredictedFile_matchesThisBuild` fails until `make addon-predict` is re-run.

## 7. Tests

| Suite | Tests | What it covers |
|---|---|---|
| `test/unit/Recorder.t.sol` | 62 | every role and refusal, boundaries, events, `removeFeed`, overflow at the extreme ticks |
| `test/unit/RecordedTwapReader.t.sol` | 26 | spec shape, refusals, band edges, the native rescale, the real registry |
| `test/unit/SafePriceFeed.t.sol` | 19 | M1's roles, refusals, maximum change, the real registry on both paths |
| `test/unit/RingAndTwap.t.sol` | 6 | fuzz and invariants against a reference model: plain arrays, each window integrated directly |
| `test/unit/ReadGas.t.sol` | 5 | cold reads on full rings; both paths; three-token baskets |
| `test/unit/RealPoolManager.t.sol` | 4 | the real v4 PoolManager's slots, its unlock slot, hook addresses |
| `test/unit/DeployAddon.t.sol` | 8 | salts, predictions, collisions, the committed JSON, the simulate path |
| `test/fork/AddonFork.t.sol` | 14 | cases (a)–(h) on a deployed line, at the predicted addresses |

**Run the fork suite** (D1's method; local-only departures restored after):

```bash
anvil --port 8590 --auto-impersonate --fork-url "$ARC_RPC_URL" --fork-block-number 28876000 \
  --compute-units-per-second 25 --retries 20 --fork-retry-backoff 2000 --timeout 120000 --gas-limit 30000000
# top up the empty 2026-10 holders (argument order: holder, token, amount), set the anvil config's measuredAtBlock to 28876000
REHEARSAL_RPC=http://127.0.0.1:8590 RUN_LABEL=D2 tools/portal9-rehearsal --fresh node   # then usdc … check, one by one
ADDON_FORK_RPC=http://127.0.0.1:8590 make -C contracts-portal9 addon-test-fork
```

**The fork's limits:** the USDC stand-in is the rehearsal's (plain anvil), as in D1. Cases (g) and (h) use real pools, keys,
hooks and prices, but those pools hold no in-range liquidity at this block, so the test adds its own around the pool's price.

**Mutation:** `make -C contracts-portal9 addon-mutate`. 191 mutants: **189 killed, 0 survived, 2 recorded as not killed.** The first run left 3 survivors. R18 and R80 were real test gaps and now have tests. S10 is equivalent (an unset price always has expiry 0, so the expiry check already refuses it). D4 is a guard no test reaches: it checks that the committed line file holds 18 addresses, and only a corrupted file would fail it. Mutants run against the unit suites only, not the fork suite. Details: `docs/portal9/addon/mutation/SUMMARY.md`.
