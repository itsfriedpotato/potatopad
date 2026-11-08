# Portal 9 v4 quote add-on: the contracts (runs D2, D2b)

Run D2, 2026-11-01, branch `portal9/v4-quote-addon`, with run D2b's change to the liquidity floor (same day; §1 item 4,
§3, §4). **M's decision:** build both models as production contracts. M3
(`V4_RECORDED_TWAP`) is a keeper-fed recorded v4 price accepted only inside a Safe-set band. M1 (`SAFE_SET_PRICE`) is a
Safe-set USD price with an expiry. A quote moves between them with `setPricePools`. M2 (recorded without a band) is not
built, and the reader enforces that: a feed with no band never prices, and a band can be moved but never cleared.

**Review status.** The internal review rounds are the audit (owner's ruling, 2026-11-05). Round 8's changes here (C1, C2, C4) await the next review round before mainnet use. `contracts-portal9/src` is untouched. Run D3 built the deploy tooling (§9). Keeper run B18, site run C9 and the runbook's
§6.8 (run A23) followed; rehearsed in the runbook's §9 (A23). Nothing is deployed.

## 1. Decisions M needs to see

1. **Portal 7 and Portal 8 tokens use M1 (`SAFE_SET_PRICE`) only. M's decision, 2026-11-01.** The Safe-named hook rule
   refuses any hook with a swap return-delta flag, and both families carry one:

   | Family | Permission bits | Return-delta flags | Real hook on the fork, `portal()` confirmed |
   |---|---|---|---|
   | Portal 7 | `0x2044` | AFTER_SWAP_RETURNS_DELTA | `0xfda9…2044`, Portal 7 `0xB021…97Da` |
   | Portal 8 | `0x20CC` | both | `0xc3d6…20cc`, Portal 8 `0xeed7…5D93` |

   `setNamedHook` keeps that refusal exactly as built, with no code-hash exception. Fork case (h) shows it refusing both real
   addresses. Since round 8 (C4) naming also refuses any swap callback (BEFORE_SWAP, AFTER_SWAP), which both families
   carry too, so the refusal no longer rests on the return-delta flags alone. ~~**Whether these known hook families could later be trusted for M3 is a question for the external auditor,
   alongside AF-350.** It would need the auditor to accept that those hooks' tax legs leave slot0 as the curve price.~~
   **(2026-11-08) Answered by round 8 with AF-350 (`../audit/round8/ROUND8_FINDINGS.md`; there is no external audit, the
   owner's ruling of 2026-11-05):** Portal 7 and 8 hook families could be M3 sources only through a recorder exception
   keyed by `hook.portal()` with a pinned runtime code hash. None is built; they stay M1-only.

   Portal 9 TaxHooks (`0x28EC`, also with return-delta flags) are unaffected. They pass as the launch's own hook, verified
   by `portal.launches(asset).hook`, and never by name.

2. **M1's `confirm` returns the asset in the pool id, not 0.** The brief asked for `(feed, 0, sorted(asset, USDC))`. The
   registry's `PriceRead` has no quote address, so `read` receives only `(feed, id)`. An id of 0 could not say which asset
   to price. It returns `(feed, bytes32(asset), sorted(asset, USDC))`, as the prototype did.

3. **A band can be made meaninglessly wide: a D3 item, no contract change (M's decision, 2026-11-01).**
   `setBand(asset, 1, type(uint128).max)` stays accepted, and that is M2 by another name, so the tooling run (D3) makes
   `verify_batch.py` refuse a band wider than a ceiling on the ratio `hi / lo`. **Proposed ceiling, for M to confirm in D3:**

   | Feed's key | Ceiling `hi / lo` | At the ceiling, around the band's centre `√(lo × hi)` | Room it leaves |
   |---|---|---|---|
   | Hookless (real assets, arbitraged) | **4** | a price can read at most 2× high or ½ low | §3's ±50% is `hi / lo` = 3 around one price. Set around a 7-day range it fits ranges up to about ±14% |
   | Hooked (Argus tokens, no arbitrage) | **2** | at most 1.41× high or 0.71× low | §3's ±30% is 1.86 |

   Why these: the band is the whole bound on a wrong M3 price, so the ceiling should be a statement M can make plainly, and
   "never more than double" is that statement. A hooked pool gets the tighter one because an attacker holds a price there for
   free (design §5.2: doubling Q cost about $243 at the fork's depth), so a price should be expected to sit at the band's edge.
   I did not measure real assets' 7-day ranges for this. D3 should check 4 against the assets M actually means to admit, and
   a stock with a wider range would need M to raise it, on purpose, for that asset.
   **Run D3 measured them: 4 stays, and D3 proposed moving the hooked ceiling from 2 to 3 (§9.2). M's decision, 2026-11-02: 4 hookless, 2 hooked (`hi / lo`).**

4. **The liquidity floor now covers the window (M's decision, run D2b).** D2's floor read only the latest sample, so
   liquidity added just before a keeper sample on a hookless pool passed it. `consult` now also refuses a time-weighted
   harmonic mean under the floor (§2.1, §3). Three choices for M to see:
   - **A single interval at liquidity 0 refuses the whole window, at any floor.** That is the harmonic mean's own answer, and
     M's "below any floor". v3's `max(L, 1)` would not do it (a mean of 20 from a 30-s interval in 600 s passes a floor of 20),
     so zero has its own scale. **In practice:** a pool whose price leaves every position for one sample pauses its quote until
     that interval leaves the window, up to the window's length (600 s).
   - **The route's `minLiquidity` applies to both values too,** the latest and the mean. M asked for this on the feed's floor.
     Leaving the route's on the latest alone would have kept the same hole wherever a route's floor is the higher one.
   - **Recovery lags on purpose.** After a thin spell, real depth prices again only once the mean recovers, nearly a whole
     window later. A drain refuses at once (the latest sample).


## 1a. M's decisions of 2026-11-02 (run A23; register DR-C-115)

| Decision | Where it is enforced |
|---|---|
| Band ceiling on `hi / lo`: **4 hookless, 2 hooked** | Code: `tools/deploy-config/addon_batch.py` `BAND_CEILING_*`, read by `verify_batch.py` |
| **Portal 7/8 tokens are M1-only** (first decided 2026-11-01, §1 item 1) | Code: `setNamedHook` refuses the return-delta flags; `addon_batch.py` refuses the two families by their bits |
| **Argus tokens use M1 at launch; M3 only opt-in per token~~, after the external auditor's view~~** (AF-350) **(2026-11-08: AF-350 is answered by round 8; there is no external audit; M3 for an Argus token is M's per-token opt-in, AF-390)** | **A rule, not a gate.** The tools still accept a Portal 9 launch's own TaxHook in `add-feed`, as the contract does: the signers and the register hold this rule. Run A23's rehearsal (B) uses that path on a fork, to prove it works when an opt-in comes |
| **The feeding key is dedicated (role `addon`) and runs on the paid node** (keeper run B18's follow-up) | Code: `addon_batch.py` `addon_keeper_problem`; the keeper's `handoff-check` |
| Site O21: **no native-USDC counter leg in the site's trade path for now.** The recorder's native-counter feeds stay supported as prices | Site spec §2.6.5, O21 (not this branch's code) |
| Site O23: **no Zap sell for a basket with a v4-only constituent for now,** though `sell` with `outToken = 0` works on chain | Site spec §2.6.6, O23 (not this branch's code) |

## 2. The contracts

| Contract | Kind | Role | Runtime bytes |
|---|---|---|---|
| `ArgusV6V4PriceRecorder` | venue of `V4_RECORDED_TWAP` | keeps the price history; one feed per asset | 9,238 |
| `ArgusV6V4RecordedTwapReader` | reader of `V4_RECORDED_TWAP` | a view over the recorder; applies the band | 3,941 |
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
| Anyone | `consult`, `feed`, `keyOf`, `observation`, `assetOfPool`, `isKeeper`, `isNamedHook`, `namedHookCodehash`, `feedHookCodehash`, `gapEndOf` |

**Refusals**

| Call | Error | When |
|---|---|---|
| any Safe call | `NotSafe` | caller isn't the Safe |
| `pokeChecked` | `NotKeeper` | caller isn't a keeper (the Safe isn't one either) |
| `setKeeper`, `setNamedHook` | `ZeroAddress` | address 0 |
| `setNamedHook(on)` | `HookHasReturnDelta` | the address carries BEFORE_ or AFTER_SWAP_RETURNS_DELTA |
| `setNamedHook(on)` | `HookGatesSwaps` | the address carries BEFORE_SWAP or AFTER_SWAP: a hook that runs on a swap can refuse one (round 8 C4) |
| `setNamedHook(on)` | `HookHasNoCode` | the address has no code: code deployed later would be trusted unseen (C4) |
| `addFeed` | `FeedExists` / `PoolFeedExists` | the asset, or the pool, already has a feed |
| `addFeed` | `AssetNotInKey` | asset 0, or not a currency of the key |
| `addFeed` | `BadCounter` | the other currency is neither USDC nor native, or the asset is USDC |
| `addFeed` | `HookNotAllowed` | the hook is not 0, not named, and not `portal.launches(asset).hook` |
| `addFeed` | `NamedHookDynamicFee` | a named hook on a dynamic-fee key: its owner would set the fee (C4). A launch's own hook is exempt: Portal 9 keys are dynamic-fee by design |
| `addFeed`, `pokeChecked` | `HookCodeChanged` | a named hook's EXTCODEHASH is not the one pinned at naming (C4) |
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
| `consult` | `GapInWindow` | the window starts before `gapEndOf(asset)`, the first sample after the feed's latest gap (round 8 C1) |
| `consult` | `LiquidityBelowFloor` | the latest sampled liquidity is under the feed's floor |
| `consult` | `WindowLiquidityBelowFloor` | the window's harmonic-mean liquidity is under the feed's floor (it carries the mean) |

A poke inside `minSpacing` is not refused: it returns `false`, changes nothing and emits nothing.

**`removeFeed` is checkable on chain.** The registry exposes `pricePools(asset)`, reached through the Portal's public
`quoteRegistry()`, read when needed so the constructor needs no live Portal. Only the asset's own route can use its feed:
the reader reports the pool as (asset, USDC), and a USD quote takes no pools. Baskets hold no pools; they read their
constituents' routes, so the one check covers them. A route on another recorder doesn't block removal.

**Events:** `KeeperSet`, `NamedHookSet`, `NamedHookPinned`, `FeedAdded`, `FeedParamsSet`, `BandSet`, `FeedRemoved`,
`Sampled`, `GapRecorded`. Setters give old and new values.

**The gap rule (round 8 C1).** A stored sample that comes more than `maxAge` after the one before it (the feed's `maxAge`
at that poke) ends a gap: its time is written to `gapEndOf` and `GapRecorded` is emitted. `consult` refuses any window
that starts before it. So no passing window holds a gap, every interval in it is at most `maxAge`, and one held sample
weighs at most `maxAge / window` (25% at 150 / 600). After an outage the feed reads again one full window after the
keeper's first new sample. Before this rule, a 20-minute outage through a 30% fall held the old tick for 55% of the first
passing window at `minSamples` 10 (the read 21.7% above the fallen price) and 30% at 15 (11.3%):
`test/unit/OutageGap.t.sol`, whose first version (`90bf6508`) measured it on the old contract. The `Feed` struct and every
earlier function, event and error are unchanged; `gapEndOf` is a separate mapping, one more cold read in `consult`.

**Named hooks are pinned (round 8 C4).** `setNamedHook(hook, true)` pins the hook's EXTCODEHASH (`namedHookCodehash`,
event `NamedHookPinned`); un-naming clears it. `addFeed` on a named hook refuses a dynamic-fee key and a hook whose code
is not the pin, and copies the pin to the feed (`feedHookCodehash`). `pokeChecked` refuses while the hook's code hash is not
the feed's pin, so the feed's reads refuse `Stale` within `maxAge`; it samples again if the code matches again. Re-naming
re-pins for new feeds only: a live feed keeps its pin, and moving it to new code is `removeFeed` and `addFeed` (a fresh
history). A launch's own hook and a hookless feed have no pin. **The pin's limit:** under EIP-6780 deployed code cannot
change in place, so the pin catches an address named before its code existed and a redeploy at the same address, but NOT
a proxy upgrade, since a delegating proxy keeps its own code hash. Never naming a proxy, or a hook whose logic lives in
another contract, stays the Safe's check before `setNamedHook`.

**`consult` returns** `(meanTick, harmonicMeanLiquidity, latestLiquidity, bandLo, bandHi, nativeCounter)`. When it refuses, the
keeper and tooling still have the latest liquidity at `observation(asset, feed(asset).index).liq` and in `Sampled`, and
`WindowLiquidityBelowFloor` carries the mean.

**The cumulative.** Each `Observation` is now two slots: D2's four fields, then `secPerLiqCum`, Q128 seconds per liquidity as
in Uniswap v3's oracle. A poke advances it with the tick cumulative, using the previous sample's liquidity over the elapsed
time. The mean is `window × 2^128 / delta`. The reader stays a pure view over recorded data.

**Overflow and rounding** are reviewed in the contract's NatSpec, cumulative by cumulative:

- `tickCum`: `|tickCum| < 2^52` for the whole uint32 time range against int56's `2^55`, exact interpolation, flooring as
  Uniswap's `OracleLibrary`, and uint32 timestamps failing closed in 2106.
- `secPerLiqCum`: under `2^224` for the whole uint32 time range, in a uint256, so it never wraps, unlike v3's uint160. Q128
  was kept, so nothing needed justifying; the only departure is liquidity 0, which adds `dt × 2^192` with no division.
- The delta is never 0: each term is at least its `dt`, so the delta is at least the window.
- **Rounding:** every term in the window is floored, so the computed mean is at or above the exact one, and rounding **never
  refuses** liquidity at or above the floor. Below `2^64` the only mean wrongly passed is one within 1 wei under the floor; at
  `2^96` the excess is under `2^-32` of the mean. To keep every term floored, the window's cut first interval is computed
  on its own, not by interpolating a cumulative, which could have refused liquidity exactly at the floor by one.
- 2^128 − 1 for a whole window computes to exactly `2^128`, so the mean is capped at uint128's maximum.

### 2.2 `ArgusV6V4RecordedTwapReader`

**Spec:** `factory` = recorder, `pool` = asset, `v4Key` empty, `twapWindow` ≥ 600, `minLiquidity` > 0.

- `confirm` refuses a bad spec (`BadPoolSpec`), no feed (`PoolNotConfirmed`), anything `consult` refuses, and no band
  (`BandNotSet`). It returns `(recorder, v4 pool id, token0, token1)`. A native-counter pool comes back as
  `(USDC, asset)`, in the pool's own order (native is always currency0), so the registry's `quoteIsToken0` is right.
- `read` refuses a short window (`BadWindow`), an unknown pool (`PoolNotConfirmed`), anything `consult` refuses, no band
  (`BandNotSet`), `LiquidityTooLow` (the latest **or** the window's mean under the route's `minLiquidity`), `NoPrice` and
  `OutsideBand` (the edges are inclusive). **It never reads the live pool.**
- **Native counter:** it prices with counter decimals 18 in place of the registry's 6. `base` in `usdPerWholeToken` is then
  10^12 smaller, which is exactly the rescale.

### 2.3 `ArgusV6SafePriceFeed` and `ArgusV6SafePriceReader`

- `setPrice(asset, priceUsd1e18, expiry, overrideMaxChange)`. Safe only. Refuses: asset 0 or USDC (`BadAsset`); price 0 or
  above 192 bits (`BadPrice`, since the bond path stores 192); `expiry ≤ now` or beyond `now + maxExpirySpan` (`BadExpiry`);
  a change above 50% of the baseline, unless `overrideMaxChange` is true (`ChangeTooLarge`); and, without the flag, a
  second, different price in the block the baseline was set in (`OneChangePerBlock`; the same price, a new expiry only,
  passes). The override shows in the event.
- **The baseline (round 8 C2)** is `baselineOf(asset)`: the last price set and its block, written by `setPrice` only.
  Before round 8 the limit compared with `priceOf`, which `clearPrice` deletes, so clear then set moved the price any
  amount with `overrideUsed` false. Only an asset's very first price now has no limit. One Safe transaction, a batch
  included, moves the price at most 50% without the flag; separate transactions can still compound 50% steps, each one
  signed on its own and recorded on chain.
- `clearPrice(asset)`. Safe only. Added for incidents: it stops a wrong price at once. It leaves the baseline, so a
  correction more than 50% away from the cleared price needs the flag.
- **Spec:** `factory` = feed, `pool` = asset, `v4Key` empty, `twapWindow` 0, `minLiquidity` > 0 (required by the registry,
  ignored here).
- `read` refuses `BadWindow`, `NoPrice` and `Expired`. A price is valid through its expiry second.

**What the registry's other checks do with M1** (in full in the reader's NatSpec):

- It requires the venue approved, the kind registered, `minLiquidity` > 0, the quote in the pair and the other side an
  admitted USD quote. No market is checked: the pair is a statement about this feed.
- `setPricePools` changes `priceSourceHash` and clears the shared bond price.
- **Bond path:** a swap accepting a stored price up to `maxAge` blocks old gets it without calling the reader. The TaxHook
  asks for 119 or 1,199 blocks by distance (`ArgusV6TaxHook.sol:90-91`, `:399`, `:482`). So after the feed's expiry, or
  a `clearPrice`, the bonded latch can still use a stored price at most 119 blocks old (about 1 minute,
  `ArgusV6TaxHook.sol:399`), and the bond level one up to 1,199 blocks old (about 10 minutes). Neither can be purged by
  the feed; runbook §6.8 H (round 8 C3) has the batches that correct or stop it. The same holds for M3 after a feed goes
  stale or out of band. The unit test `test_registry_route_primaryAlone_expiry_failsClosed` shows it.

## 3. Parameters and proposed defaults

| Parameter | Proposed | Contract's bound | Why |
|---|---|---|---|
| `minSpacing` | 30 s | 1 – 3,600 s | D1 proved 12 s. At 30 s a feed costs about $5.7 a day while its ring fills (about 2 hours) and about $3.7 after, scaling D2's $4.2 by the gas in §4. The ring then spans 7,680 s |
| `maxAge` | 150 s | `minSpacing` – 10 × `minSpacing` | five missed slots before the quote pauses |
| `minSamples` | 15 | 1 – 255 | three quarters of the slots in a 600-s window at 30 s. Round 8 C1 raised it from 10; the gap rule (§2.1) is what bounds an outage, this bounds a thinly sampled window |
| `twapWindow` | 600 s | ≥ 600 s, and `minSamples × 2 × minSpacing ≥ window` | design §6.5's floor |
| Feed floor, route `minLiquidity` | 25% of the pool's liquidity at admission | > 0 | D1's setting. **Each applies to the latest sample and to the window's harmonic mean,** so it refuses a drained pool and a window that was thin (run D2b) |
| Band, real assets | ±50% of the 7-day range | `0 < lo < hi` | design §8. Reset when the price nears an edge |
| Band, Argus tokens | ±30%, opt-in | as above | design §8 |
| `maxExpirySpan` (M1) | 7 days | > 0; constructor value | covers a long market holiday; set each price shorter, 1 day for a stock |
| `MAX_CHANGE_BPS` (M1) | 50% | a constant | catches a mistyped digit; above it needs the explicit override |

**D1's proof settings (12 s, minSamples 10, window 600 s) now refuse with `WindowTooThin`.** Design §6.5 sets
`minSamples ≥ window / (2 × minSpacing)`, which is 25 at 12 s. The contract enforces that rule, so a 12-s feed needs
`minSamples` 25.

**Known limits, by design:**

- **The floor sees sampled liquidity only.** On a hookless pool, one spiked sample no longer passes. An attacker who adds
  liquidity before **every** sample and removes it after still does, paying for that each time. With a pool at `L` between
  spikes, the spiked share of the window's time must be at least `1 − L / floor`: half the window at half the floor, 90% at a
  tenth of it. Only the band bounds the price from there.
- After a keeper outage the gap rule (§2.1) refuses until a full window has passed since the keeper's first new sample,
  so no window holds the gap. A held interval up to `maxAge` is not a gap: one sample can still weigh `maxAge / window`
  (25% at the defaults). Before round 8 this bullet read "`minSamples` and `maxAge` bound how soon it prices again, not
  how much of the window is old"; that is what C1 found.
- A compromised keeper can pick when to sample and can pass any `maxDevTicks`, so it can steer the average, inside the band.

## 4. Gas

Cold (`vm.cool`), with `priceReadGasCap` = 150,000. The TaxHook's bond budget is 600,000 less 204,000 held back, so a whole
bond path must stay under 396,000. Every row asserts both limits. Each cell is run D2b's figure, with the change from D2 in
brackets. Each recorded read now costs two more cold slots.

| Case | Portal path `priceUsd` | Bond path `refreshBondPrice` | Largest single `reader.read` | % of the cap |
|---|---|---|---|---|
| **Fork** (a) WETH/USDC hookless, M3 | 56,155 (+4,763) | 79,074 (+4,763) | 39,593 (+4,763) | 26% |
| **Fork** (b) Q's own hooked pool, M3 ±30% | 56,218 (+4,757) | 79,112 (+4,757) | 39,688 (+4,757) | 26% |
| **Fork** (c) basket [EURC v3, ARGUS v3, Q M3] (one recorded) | 94,315 (+4,757) | 162,312 (+4,757) | 39,693 (+4,757) | 26% |
| **Fork** (c) basket [EURC v3, WETH M3, Q M3] | 117,123 (+9,557) | 185,112 (+9,556) | 41,936 (+4,798) | 28% |
| **Fork** (f) Q under M1 | 20,841 (−1) | 43,745 (0) | 4,295 (0) | 3% |
| **Fork** (f) Q switched to M3 | 56,122 (+4,757) | 79,016 (+4,757) | 39,595 (+4,757) | 26% |
| **Fork** (g) native-counter pool, M3 | 55,868 (+4,757) | 78,794 (+4,757) | 39,312 (+4,757) | 26% |
| **Unit** M3 on a full ring, window 7,500 s (**worst single read**) | 56,099 (+4,925) | 79,009 (+4,925) | 49,300 (+4,925) | 33% |
| **Unit** M1 | 10,842 (0) | 33,755 (0) | 4,032 (0) | 3% |
| **Unit** basket [M3, M1, M1], full ring (one recorded) | 109,065 (+4,925) | 177,165 (+4,925) | under the M3 row | |
| **Unit** basket [M3, M3, M3], full rings (**the add-on's worst**) | 199,134 (+14,775) | 267,283 (+14,775) | under the M3 row | |

The full-ring rows are the worst case: every ring has wrapped, and the window reaches almost back to the oldest slot, so the
binary search goes deepest. **No read exceeds 33% of the cap. The worst bond path is 67.5% of the hook's 396,000, leaving
128,717. The add-on needs no cap change.**

**Keeper** (forge's call gas, excluding the 21,000 intrinsic and calldata):

| Call | Run D2b | D2 | Change |
|---|---|---|---|
| `addFeed` | 190,917 | 189,176 | +1,741 |
| A storing `pokeChecked`, fresh slots (the ring filling) | 71,667 | 47,067 | **+24,600** |
| A storing `pokeChecked`, ring wrapped (unit test) | 38,649 | not measured | |
| A poke inside `minSpacing` | 20,470 | 18,343 | +2,127 |

A storing poke writes a second slot, so as a transaction it goes from about 68,000 to about 92,600 while the ring fills, about
two hours at 30 s. After that it overwrites, at about 60,000.

## 5. The Safe's transactions

Every step is a Safe transaction after 12.11b, never on deploy day. Deploying the four contracts is not a Safe step.

**Once, to enable the add-on:**

1. `QuoteRegistry.setPriceReader("V4_RECORDED_TWAP", recordedReader)` (the reader is reserved line-wide for good)
2. `QuoteRegistry.setPriceVenue(recorder, "V4_RECORDED_TWAP", true)`
3. `QuoteRegistry.setPriceReader("SAFE_SET_PRICE", safeReader)`
4. `QuoteRegistry.setPriceVenue(feed, "SAFE_SET_PRICE", true)`
5. `recorder.setKeeper(keeper, true)`

**To enable an asset under M3:**

1. Only for a named hook: `recorder.setNamedHook(hook, true)`. The hook must have code and no swap callback, and its
   key a static fee (round 8 C4). Before it, read the hook's runtime code: it pins the code hash, not a proxy's logic
2. `recorder.addFeed(fullKey, asset, 30, 150, 15, floor)`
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

The script refuses a config whose Safe or Portal isn't the line's, and any address equal to one of the line's 18.
`DeployAddon` stays the simulation: it holds no `vm.broadcast` and refuses a broadcast context. **The broadcast is run D3's
`tools/portal9-broadcast addon-deploy` (§9.1).**

**Predicted addresses (anvil config):**

| Contract | Address |
|---|---|
| `ArgusV6V4PriceRecorder` | `0x8Ed6313e29635B58aC91a4cd46574e80EdD6668c` (D2b: `0xA3A5…37a2`) |
| `ArgusV6V4RecordedTwapReader` | `0xb8DDFA584f2c106F493309dc8C4099F3D6F4Dc2d` (D2b: `0x78f7…C893`) |
| `ArgusV6SafePriceFeed` | `0xd3045Ec0102FEBC199F882E8edD845C65046e402` (D2b: `0xEB3C…222f`) |
| `ArgusV6SafePriceReader` | `0x9B9150671beF54476CB6c52E571bd8409806C2d4` (D2b: `0x27A5…49D0`) |

All four moved in round 8 (C1, C2, C4: the readers' metadata names the contracts they import). The recorder and its reader
also moved in run D2b. Rehearsal logs and outputs in this folder (`a23/`, `D3-*`) keep the addresses they ran at. `addon-config.anvil.json` holds only constructor
inputs, so it did not change. The same four addresses came from `forge clean` then `make addon-predict`, and from a copy of
the tree at another path with the predicted file removed first (byte-identical file).

Any contract edit moves these. `test_committedPredictedFile_matchesThisBuild` fails until `make addon-predict` is re-run.

## 7. Tests

| Suite | Tests | What it covers |
|---|---|---|
| `test/unit/Recorder.t.sol` | 62 | every role and refusal, boundaries, events, `removeFeed`, overflow at the extreme ticks |
| `test/unit/RecordedTwapReader.t.sol` | 29 | spec shape, refusals, band edges, the native rescale, the route floor on both liquidity values, the real registry |
| `test/unit/SafePriceFeed.t.sol` | 22 | M1's roles, refusals, maximum change, the baseline kept through `clearPrice` and one change per block (round 8 C2), the real registry on both paths |
| `test/unit/WindowLiquidity.t.sol` | 30 | the floor over the window: a spike, steady depth, liquidity 0, the exact boundary at every window offset, the extremes; hand-worked means and a fuzz against exact rationals |
| `test/unit/RingAndTwap.t.sol` | 7 | fuzz and invariants against a reference model: plain arrays, each window integrated directly, the mean tick, the harmonic mean and (round 8) the gap rule |
| `test/unit/OutageGap.t.sol` | 6 | round 8 C1: the 20-minute outage case (its first version, `90bf6508`, measured the old contract), the gap rule's boundaries |
| `test/unit/NamedHookPin.t.sol` | 11 | round 8 C4: swap callbacks and code refused at naming, the pin, a dynamic-fee key, a poke refused on changed code |
| `test/unit/ReadGas.t.sol` | 6 | cold reads on full rings; both paths; three-token baskets; a storing poke, fresh and wrapped |
| `test/unit/RealPoolManager.t.sol` | 5 | the real v4 PoolManager's slots, its unlock slot, hook addresses, a dynamic-fee key on a named hook |
| `test/unit/DeployAddon.t.sol` | 18 | salts, predictions, collisions, the line file's count (round 8 T18), the committed JSON, the simulate path |
| `test/fork/AddonFork.t.sol` | 15 | cases (a)–(i) on a deployed line, at the predicted addresses. (i) is the liquidity spike on the real WETH/USDC pool |

**Run the fork suite** (D1's method; local-only departures restored after). `rpc_pacer.py` holds every request that reaches the
host ≥ 1 s apart, including anvil's, and takes the host from `ARC_RPC_URL`, so anvil's argv is loopback only:

```bash
python3 docs/portal9/addon/rpc_pacer.py 8591 <log file> &    # with ARC_RPC_URL in its environment
anvil --port 8590 --auto-impersonate --fork-url http://127.0.0.1:8591 --fork-block-number 28876000 \
  --retries 20 --fork-retry-backoff 2000 --timeout 600000 --gas-limit 30000000
# top up the empty 2026-10 holders (argument order: holder, token, amount), set the anvil config's measuredAtBlock to 28876000
REHEARSAL_RPC=http://127.0.0.1:8590 RUN_LABEL=D2b tools/portal9-rehearsal --fresh node   # then usdc … check, one by one
ADDON_FORK_RPC=http://127.0.0.1:8590 make -C contracts-portal9 addon-test-fork
```

**The fork's limits:** the USDC stand-in is the rehearsal's (plain anvil), as in D1. Cases (g) and (h) use real pools, keys,
hooks and prices, but those pools hold no in-range liquidity at this block, so the test adds its own around the pool's price.
Case (i) raises the feed's floor above the real pool's depth, so the pool reads as thin.

**Mutation (round 8):** the lists hold **256**: the 228 below the next sentence's run (it predated D12-D23), plus 28 for
round 8's fixes. D4 is killed by `test_check_refusesALineFileThatDoesNotHold18`, so it is no longer recorded as equivalent.
The 38 new, changed or re-decided mutants were run in round 8, 38 killed; the rest were not re-run (`mutation/SUMMARY.md`).
**Mutation (run D2b):** `make -C contracts-portal9 addon-mutate`. 216 mutants (D2's 191, re-pointed where the lines changed, and 25 new ones of the cumulative, the mean and the route floor): **214 killed, 0 survived, 2 recorded as not killed.** D2's first run left 3 survivors. R18 and R80 were real test gaps and now have tests. S10 is equivalent (an unset price always has expiry 0, so the expiry check already refuses it). D4 is a guard no test reaches: it checks that the committed line file holds 18 addresses, and only a corrupted file would fail it. Mutants run against the unit suites only, not the fork suite. Details: `docs/portal9/addon/mutation/SUMMARY.md`.

## 9. Run D3: the deploy tooling

Run D3, 2026-11-02. The tooling now builds and verifies every Safe transaction that enables a v4 quote. Usage and the config's shape:
`tools/deploy-config/README.md`, "The v4 quote add-on's Safe batches". Nothing was broadcast to mainnet.

### 9.1 The add-on's deploy

```bash
tools/portal9-addon-deploy predict --production   # once the Safe exists: writes addon-config.json and addon-predicted-addresses.json
tools/portal9-broadcast addon-deploy --rpc-url arc --sender <deployer> (--ledger | --trezor | --account NAME) [--simulate]
```

`contracts-portal9-addon` (`foundry.toml`, `src`, `script`, and `lib` and `remappings.txt` if either ever appears) and
`tools/portal9-addon-deploy` are in `AUDITED_PATHS`, so `$AUDIT` binds them. The gates are stage A's: hardware wallet or keystore only, no raw key
in the environment, `--sender` the deployer, a production config, the approved config hash, the frozen builds of both projects, `$AUDIT`,
Arc's known values, an official RPC, the Safe's creation, and both predicted files recomputed. **It reads `Portal.quoteRegistry()` on chain and refuses
before stage B.** The script runs without `--broadcast` first, every time: a failed simulation sends nothing, and `--simulate` stops there. Each
CREATE2 carries an explicit gas limit, as DEPLOY-10. The predicted file now also holds each contract's runtime code hash.

### 9.2 The band ceiling, measured (M decided, 2026-11-02)

**`addon_batch.py`: `BAND_CEILING_HOOKLESS = 4`, `BAND_CEILING_HOOKED = 2` (M's decision, 2026-11-02, DR-C-115; run A23).** D2b proposed 4 and 2; run D3 set 4 and 3 for M to confirm, and M kept 2. A config cannot raise either: it takes an edit, a diff
and a new audit binding. The table and D3's reasoning stay as D3 wrote them.

Measured from every PoolManager `Swap` log over 7 days, blocks 27,955,031 to 29,147,998 (2026-10-26 to 2026-11-02 UTC): 633,522 swaps on 6,845 pools, all
597 chunks read serially. `docs/portal9/addon/measure_7d_ranges.py`, output `D3-7d-ranges.json`. **Hi / lo of 600-s means** is what the reader compares with
the band; the spot column is the highest and lowest price any swap left. These are the 80 most active pools, those with USDC on one side and a whole week of history.

| Hookless | Pool | Swaps | Spot hi / lo | 600-s mean hi / lo |
|---|---|---|---|---|
| EURC | `0x5e62…` | 1,801 | 1.010 | 1.010 |
| EURC | `0xeb0f…` | 874 | 1.010 | 1.010 |
| cirBTC | `0xc955…` | 402 | 1.090 | 1.065 |
| cirBTC | `0x85ff…` | 639 | 1.070 | 1.070 |
| WETH | `0x43d6…` | 706 | 1.140 | 1.139 |
| **WETH** | **`0x0e37…`, the fork cases' pool** | **612** | **1.153** | **1.139** |
| `0x2ba0…` | `0x27b3…` | 508 | 1.364 | 1.171 |
| ASTOCK | `0x3bd1…` | 1,087 | 1.734 | 1.556 |
| ARGUS | `0xb3f4…` | 3,640 | 1.803 | 1.755 |
| ARGUS | `0xebde…` | 237 | 1.811 | 1.767 |

| Hooked, whole week | Pools | 600-s mean hi / lo |
|---|---|---|
| Portal 8 bits `0x20CC` | 3 | 1.77, 2.15, 3.11 |
| Portal 7 bits `0x2044` | 11 | 1.02, 1.03, 1.05, 1.39, 1.58, 1.66, 1.74, 1.97, 2.10, **14.83**, and one near-empty pool at **1.6e11** |
| Other hooks | 5 | 1.01, 1.07, 1.15, 1.89, 2.05 |
| Launched inside the week (Portal 7/8 bits) | 12 | 1.62, 1.71, then **5.4 to 23.7** |

**What I set, and why:**

- **Hookless: 4 stands.** Its widest week is 1.77, so a band can be 2.26 times that. What M should see: D2b's default of ±50% around the 7-day range makes `hi / lo` = 3 × the range, so it fits under 4 only up to a range of 1.33. WETH, cirBTC and EURC fit; ARGUS and ASTOCK do not, and need a margin of about ±25% (1.67 × the range).
- **Hooked: 3, not 2.** There is **no real Portal 9 pool to measure,** since Portal 9 is not deployed, so these are the nearest pools: other launch hooks, whose tokens trade alike. Their median week is 1.74, which leaves a ceiling of 2 only 1.15 times that, and 6 of 19 weeks above it. At 3 the median has 1.72 times, and 16 of 19 weeks fit: one more needs a Safe band reset inside the week, and two (14.83 and the near-empty pool) fit nothing. At 3 a price can read at most 1.73 times high or 0.58 low around the band's centre, where 2 gave 1.41 and 0.71. **This trades bound for uptime. If M prefers 2, it is one constant, and a hooked quote then pauses more often.** **M chose 2 (2026-11-02): the bound over the uptime. The consequence stands as measured: 6 of these 19 weeks do not fit a ceiling of 2, so such a token needs a band reset inside the week or pauses.**
- **A token in its launch week fits no ceiling.** That is acceptable: DR-C-110 (a) asks for 7 days of samples first, so it isn't admitted that week.

A week is one week: 2026-10-26 to 2026-11-02 only. The pools are the most active by swap count, not a sample of what M will admit.

### 9.3 The Safe's batches

| Step (§5) | Batch | Refused first |
|---|---|---|
| Reader of a kind | `addon_batch.py --op set-reader --subject <kind>` | any kind but the two; any reader but the predicted file's |
| Venue | `venues.py bundle --factory <recorder or feed> --config C` (and `--withdraw`) | another kind of config's venue; a withdrawal under a live route, found by its kind |
| Keeper | `--op keeper --subject <address>` | switching on anyone but `addon.keeper`, the dedicated key (run A23, DR-C-115; D3 wrote `addresses.keeper`, which production's dedicated key could never pass) |
| Named hook | `--op named-hook --subject <address>` | a Portal 7/8 hook (M1 only), any return-delta flag, a TaxHook (it passes as its launch's own) |
| Feed | `--op add-feed --subject <asset>` | the floors; a key without the asset, or with another counter; a hook off the allowlist, read on chain |
| Band | `--op set-band --subject <asset>` | `0 < lo < hi`; the ceiling, by the key on chain once the feed exists |
| Parameters, removal | `--op set-feed-params`, `--op remove-feed` | the floors; a removal the config does not name |
| M1 price | `--op set-price`, `--op clear-price` | an expiry at or before now, or beyond the feed's maximum; a change above 50%, unless the batch carries `overrideMaxChange`, which warns |
| Route | `price_pools.py bundle --quote <asset> [--admit]` | the registry's rules; the readers' spec; on chain, a venue not approved, no feed, no band, no price |

Every one: re-derived from the config it names (A21 T2's sha256), anchored, verified, and refused before 12.11b. The first nonce is the manifest's
`priceVenue.nonceAfter`. On chain, the Safe's `nonce()` must have reached it and launches must be unpaused.

**A choice for M to see: one call per Safe transaction.** §5's five enabling steps are five signatures, not one batch. I kept each step separately re-derived and
simulated; a multi-call batch is a later change if the signers want one.

### 9.4 Commands afterwards

```bash
python3 tools/deploy-config/venues.py evidence   --factory <recorder or feed> --config C --rpc-url arc
python3 tools/deploy-config/venues.py post-check --factory <recorder or feed> --config C --rpc-url arc --quote <asset> --pool <asset> --twap-window 600 --min-liquidity <n>
python3 tools/deploy-config/measure.py --recorded-route <asset> --recorder <r> --portal <p> --rpc-url arc      # DR-C-110, design §5.2's cost
tools/portal9-deploy check --stage post-unpause --after addon --safe-nonce <n> --rpc-url arc
python3 tools/portal9-eventscan/eventscan.py --stage post-unpause --after addon --config C --from-block <stage A> --to-block <now> --rpc-url arc
```

### 9.5 The proof

**(1) The pin: 23,926,200, plain anvil, the USDC stand-in, keeper `3a5500ec` (a4d79665's fix, from `git archive` with `npm ci`, Node 24.21.0), every request through
`rpc_pacer.py`.** `D3-rehearsal-log.txt`, `D3-deploy-day-compare.txt`, `D3-m1-steps.json`.

| Step | Result |
|---|---|
| The add-on's deploy before stage B (`addonrefuse`) | **refused:** `addon: stage B has not run: the line's Portal has no code` |
| stage A / pre-wire / stage B | 17 tx 38,232,544 / 36 checks, 0 mismatches / 9 tx 5,386,836, the same gas as every run |
| `check` at nonce 3 | 230 / 0 |
| The canaries, trades, keeper's cranks, claims, unpause | 7 launches; keeper 30 passes, 7 expected = 7 discovered; `nonce()` 13 after the unpause |
| 12.11a at 13, 12.11b at 14 | SafeTx hashes `0x94d5…694f` and `0x2c65…3599`, **both the committed log's**; `nonce()` 15 |
| `postcheck` (12.11b's stage) | 233 / 0, the scan CLEAN |
| The add-on's deploy (`addondeploy`), simulated then broadcast | 4 CREATE2s, 3,674,598 gas, at their predictions, each with an explicit gas limit |

**Deploy day, against the committed `.anvil` set (`compare_deploy_day.py`):**

| File | Result |
|---|---|
| The predicted file; bundles 1 and 2; the claims batch; each one's `.md` | **byte-identical** |
| The manifest | equal, except `fund.sha256`, which follows the fund file |
| 12.11a, 12.11b | the same SafeTx hashes as the committed log (12.11b's batch has no committed file: it is written at its step) |
| The seven canary batches and the fund batch | **not byte-identical, and they cannot be.** Every target, selector, call count and other word equal. Differing: the deadline (the fork's clock); `maxSeedQuote` with its approvals, EURC's opening buy and `minTokensOut`, a basket's mint and terms hash, the fund's amounts (the fork's wall-clock TWAP). The same words as every earlier run (runbook §9 (A18), (A21)) |

| The M1 quote: COOL `0xeb64…5b37`, a real token, not a committed quote | Nonce | SafeTx hash | Simulated from the Safe | Gas |
|---|---|---|---|---|
| A batch at nonce 14, inside the deploy's plan | | | **refused:** `nonce 14 is inside the deploy's plan` | |
| `setPriceReader(V4_RECORDED_TWAP)` | 15 | `0xe31c09f612f3` | yes | 105,009 |
| `setPriceVenue(recorder)`; `evidence`: MATCHES every pin | 16 | `0xa9866916357f` | yes | 104,635 |
| `setPriceReader(SAFE_SET_PRICE)` | 17 | `0x7d0a2ddeb3c5` | yes | 104,941 |
| `setPriceVenue(feed)`; `evidence`: MATCHES every pin | 18 | `0xbdac9b18ed8d` | yes | 104,623 |
| `recorder.setKeeper(keeper, true)` | 19 | `0x3052200b2a82` | yes | 78,853 |
| `feed.setPrice(COOL, $0.0123…, now + 1 day, false)` | 20 | `0x01d94c61ff43` | yes | 80,299 |
| `admitQuote` + `setPricePools` (`--admit`) | 21 | `0xc16ce0bd945d` | two calls: `post-check` after | 361,685 |

**Priced:** `priceUsd(COOL)` = (12,345,678,900,000,000, `true`), exactly the Safe's price; before the route it was (0, `false`). **After:** `tools/portal9-deploy check --stage post-unpause --after addon`: 251 / 0 plain and 26 / 0 linked; `eventscan --after addon`: **CLEAN**, 171 logs, 0 unknown; `post-check` passes.

**(2) M3: a recent fork, block 28,876,000, after 27,050,844, the real WETH/USDC pool `0x0e37…` (fee 2500, spacing 25).** `D3-m3-rehearsal-log.txt`, `D3-m3-steps.json`, `D3-m3-measure.json`.
The line deployed as above, with no canaries (a temp manifest), then the real 12.11a and 12.11b, whose `verify` passes here because `0x7F83` has code. `nonce()` 6.

| Step | Nonce | SafeTx hash | Gas |
|---|---|---|---|
| The five enabling steps, as above; `evidence` MATCHES | 6-10 | | 105,009, 104,635, 104,941, 104,623, 78,853 |
| `addFeed(WETH, 1,800 s, 18,000 s, 10, floor)`; floor 265,726,011,824,893 = 25% of the pool's liquidity | 11 | `0xa38ed734c2` | 234,873 |
| **340 keeper samples, one each simulated half hour** (`pokeChecked` from the unlocked keeper, the tick read first) | | | |
| `setFeedParams` to the proposed defaults: 30 s, 150 s, 10 | 12 | `0xd66c3a844e30` | 69,259 |
| 25 samples, 30 s apart; `consult(WETH, 600)` answers: mean tick -199,106 | | | |
| A band with hi / lo just over 4 | | **refused** by the ceiling | |
| `setBand(WETH, $1,504, $4,512)`, hi / lo 3.0, around the 600-s mean | 13 | `0xff9367812ba1` | 86,947 |
| `post-check`: the reader's `confirm` and `read` answer | | | |
| `admitQuote` + `setPricePools`, recorded, window 600, floor as above | 14 | `0x2aea697f7d45` | 433,451 |

**Priced:** `priceUsd(WETH)` = $2,256.15, `true`, inside the band. `check --after addon`: 251 / 0. `eventscan --after addon`: **CLEAN**, 428 logs, 0 unknown, and the recorder's 366 samples counted as activity.
**`measure.py --recorded-route`:** (a) 366 recorder samples over 7.10 days, largest gap 1,803 s: pass. (b) minimum harmonic liquidity 3.9999 × the floor: pass. (c) largest position 0.1529, attributed 0.2958: pass, and a lower bound. DR-C-110 passes.

**What the M3 proof cannot show:**

- **No real week of samples.** They are simulated in half an hour of real time, and the fork's pool does not trade, so the tick and liquidity are held. The window, the band and the floor see a still pool. That the band holds through real volatility, and that a keeper keeps a 30-s cadence, are not shown. (c)'s reading is the real pool's real week before the fork, but (a) and (b) are not.
- **The first 7 days are at 1,800 s, not 30 s.** Each fork block costs host reads, so a week at 30 s was not simulated. `setFeedParams` shows the move to the defaults works.
- **A hooked pool is not exercised through the tools on a fork.** The tools' hook rule and ceiling are unit-tested; the fork suite (`AddonFork.t.sol`) covers the contracts on a real launch's hook, without these tools. So `measure.py`'s push cost has only its fake-node test, against design §5.2's numbers.
- **The USDC stand-in** (plain anvil), and no canaries on this fork.
- **M1 at the pin uses a price I chose,** with no signer's check on it.

**Tests.** 145 new pytest cases: `tools/deploy-config` 567 (from 433), `tools/portal9-eventscan/tests` 81 (from 70). New forge tests: 9 in `DeployAddon.t.sol`, 3 in `PostUnpauseCheck.t.sol`, 1 in `IA3DeployChecks.t.sol`. `make -C contracts-portal9 ci` passes.

**Mutants.** 169 new: 168 killed, 1 explained (PU7). `docs/portal9/addon/mutation/SUMMARY.md` has the lists and what the first pass found. The nine earlier mutants whose text this run moved were re-pointed and re-run: 9 of 9 killed.

### 9.6 What this tooling does not do

- **A withdrawal sees only the assets its config lists.** Mappings cannot be enumerated, so an asset admitted outside that config would not be found. The event scan would report it as `EXTRA`.
- **`postDeployVenues()` stays the line's one row.** Run D3's brief asked to regenerate it with the add-on's. The add-on's addresses depend on the Safe, which production does not have yet, so I generate the two kinds (`addonKinds()`) instead. `KNOWN_VENUES` has the rows in Python, read from the predicted file of each kind of config, and `CheckPortal9` reads that file. The forge gate refuses the kinds, and any other factory, as before.
- **The keeper's duties, the site, and runbook §6.8 remain** (design §7 items 2, 4, 6).
