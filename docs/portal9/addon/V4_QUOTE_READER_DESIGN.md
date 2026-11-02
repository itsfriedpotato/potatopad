# Portal 9: Uniswap v4 tokens as quote assets, the add-on design (run D1)

Run D1, 2026-10-31, branch `portal9/v4-quote-addon` (from `portal9/audit-final-1` at `fc966d42`; hand-off tag
`portal9-audit-2026-10-30` = `8cabeeb5`). **Design and proof only.** Nothing under `contracts-portal9/src`, or any other
audited path, is changed. The prototype is test-only (`contracts-portal9/test/addon-proto/`, marked NOT AUDITED, NOT
FOR DEPLOYMENT). Production contracts come in run D2, after M picks a model.

**M's goal (2026-10-31).** Uniswap v4 tokens should work as Portal 9 quote assets as smoothly as quotes did on Portals 7
and 8. That covers tokenized stocks expected on Arc and Argus-launched tokens (whose pools carry Portal 9's TaxHook).
**M's constraint:** no change to `src` (frozen; all 18 predicted addresses stay). The Safe registers an add-on through
the QuoteRegistry's existing slots after the deploy.

## 0. Short answer

- **It works without touching `src`.** The add-on is a new price-reader kind, registered with `setPriceReader`. Its
  venue is a new **recorder** contract, not the PoolManager. On a fork with the line deployed as the rehearsal deploys
  it, the registry accepted and priced every case:
  - a hookless v4 pool (WETH/USDC) as the only pool;
  - a Portal 9 launch token's own hooked pool as the only pool;
  - that token inside a three-part basket;
  - a launch **on** that token, with the bond refresh and a latch;
  - and a stale feed, which fails closed as "can't price" and breaks nothing else.
- **Gas is not an issue.** Every read cost at most 40,330 gas against the 150,000 cap.
- **The real problem is manipulation, not mechanics.** An Argus token's own pool is small, has no second venue for
  arbitrage, and accepts no outside liquidity. Any price taken from that pool can be pushed cheaply. Doubling the
  token's USD price for as long as the attacker likes costs about **$243** at the fork's $29k pool depth with 1%
  taxes (§5.2). A time-weighted average does not fix that, because the attacker can hold the price for free.
- **Recommendation (§8): M3.** A keeper-fed recorded market price that is accepted only inside a Safe-set band. Start
  with real assets (stocks, WETH-like tokens), and treat Argus tokens as a later, opt-in step with tight bands. Two of
  the design's rules matter as much as the model:
  - the keeper's poke must be **checked** (it refuses if the price moved after the keeper read it);
  - pokes must be **keeper-only**: the fork shows permissionless pokes let an attacker own the average for fees alone.

## 1. What was established (each claim in the brief, checked)

| Claim in the brief | Verdict |
|---|---|
| The registry is generic over readers. `_validatePool` calls the kind's `reader.confirm(factory, spec)`, then checks the quote is in the pool and the other token is an admitted USD quote (`CounterNotUsd`) | **Correct.** `ArgusV6QuoteRegistry.sol:557-587` (the brief's `:590` is one function too far: `_withinBand` starts at `:589`). `confirm` at `:566-567`; quote-in-pool `:581`; `CounterNotUsd` `:585` |
| It refuses a hooked v4 key only when `spec.v4Key` is set (`:563`) | **Correct.** `:563` tests `s.v4Key.hooks` only. A spec with an all-zero `v4Key` is never refused for a hook, whatever pool the reader stands for. A non-zero key currency makes the registry derive and compare the id (`:568-572`). So the add-on's spec must leave `v4Key` empty and the recorder must hold the key (§2) |
| It refuses a currentPriceOnly reader as primary (`:356`) | **Correct** (`:356`). Also: at most one current-price-only pool per route (`:357`), a current-price-only kind must have window 0 (`:564`), and a route with no TWAP-kind pool that reads OK never prices (`:440`). The add-on declares `currentPriceOnly() = false`, so none of these apply to it |
| `priceUsd` / `bondPriceUsd` call `reader.read` under `priceReadGasCap` (150,000 default; Safe range 150k–500k) | **Correct.** `:36`, `:40-41`, `:518-551`. The read is a `staticcall` with exactly the cap and a 32-byte return. A revert or a zero price means "left out" |
| One kind per venue address (`_venues` keyed by factory) | **Correct** (`:93`, `:301-307`). The PoolManager is bundle 1's `UNI_V4_SPOT` venue, so a new kind needs a **different venue address**: the recorder (or, for M1, the feed contract) |
| The registry is immutable in the Portal (`:107`), the TaxHook (`:118`) and the BasketFactory (`:30`) | **Portal line is `:105`**, as DR-C-114 already noted. TaxHook `:118` and BasketFactory `:30` are correct |
| Portal `:621` uses `isPriceReader` | **Correct.** Every reader ever registered is "reserved" line-wide, so a launch can't use it as a snipe-list or payout address. The prototype's reader showed up there on the fork |
| Uniswap v4 pools keep no price history; the TaxHook records none | **Correct.** The hook keeps only its reference tick, its checkpoint and the bond level (`ArgusV6TaxHook.sol:146-152`, `:548-551`). Nothing in `src` stores a time series |

**Every other place `src` treats a reader, kind, venue or quote price** (searched in every `src` file):

- `ArgusV6Portal.sol:269-305`: step 1 reads `priceUsd`. `!ok` reverts `PriceUnavailable` (`:279`). `priceSourceHash`
  is part of the terms hash (`:295`), so re-pointing a quote changes the hash a pending launch signed.
- `ArgusV6TaxHook.sol:224-229` (`bindBond` snapshots `isUsd` and `decimals`) and `:421-441` (`_sharedBondPrice`: a
  bounded CALL to `bondPriceUsd` with at most 600,000 gas and 204,000 held back; any failure reads as "no price").
- `ArgusV6QuoteRegistry.sol:240-260`: `admitBasket` needs every constituent priced at admission.
- `ArgusV6Zap.sol:48-51`: **basket constituent legs are Uniswap-v3-style pools only.** A basket holding a v4-only token
  can't be bought or sold through the Zap; a buyer must mint it holding the constituents. This is a real smoothness
  limit for case (c), and the add-on can't lift it (§7 item 5).
- Nothing else (LineControl, Escrow, LaneExecutor, FeeRouter, Locker, factories) reads a price, a reader or a kind.
  `LineControl.dexFactories` is a different list (dividend classification, DR-C-112), unrelated to price venues.

**What in `src` constrains the add-on (file:line):**

1. `ArgusV6QuoteRegistry.sol:563`, `:568-572`: the spec must carry an empty `v4Key`. The recorder holds the hooked key
   and the spec names the asset in `pool`. This is exactly the "sidesteps `V4PoolHasHook`" point DR-C-114 / AF-350
   asks the auditor about (§6.1).
2. `:301-307`: one kind per venue address. The venue is the recorder, not the PoolManager.
3. `:321`: a kind's `currentPriceOnly` can never change, so the add-on's kind must be declared `false` from the start.
4. `:324`, `ArgusV6Portal.sol:621`: a registered reader is reserved forever (fine; noted for D2's reader address).
5. `:518-551`: the read is a `staticcall`. The reader can't write, so sampling must happen in separate transactions
   (the keeper's), never inside a read.
6. `:356`, `:440`: only a non-current-price-only kind can be primary or price alone, so the recorded price has to be
   a history (or a Safe value), not spot.
7. `ArgusV6TaxHook.sol:421-441`: the bond read happens inside a swap. The reader must never read the live pool there
   (§6.2); the prototype reads only recorded samples.
8. `ArgusV6Zap.sol:48-51`: no v4 constituent legs.
9. `ArgusV6TaxHook.sol:274-290` and its `PartialFill` rule: a price-limited swap in a hooked pool reverts. That doesn't
   affect pricing, but keeper or arbitrage tooling must swap hooked pools exact-in (the fork test had to).

## 2. The add-on's shape (no registry change)

```
Safe ──setPriceReader("V4_RECORDED_TWAP", reader)──▶ QuoteRegistry          (kind registered; reader reserved)
Safe ──setPriceVenue(recorder, "V4_RECORDED_TWAP", true)──▶ QuoteRegistry   (venue = the recorder's address)
Safe ──recorder.addFeed(fullPoolKey incl. hook, asset, minSpacing, maxAge, minSamples)
keeper ──recorder.pokeChecked(id, tickReadOffChain, maxDev)  every minSpacing seconds
   (after ≥ one window of samples)
Safe ──admitQuote(asset, TOKEN, false, minCrankRaw, 0)
Safe ──setPricePools(asset, [{factory: recorder, pool: asset, v4Key: 0, twapWindow: ≥600, minLiquidity}], band 0)
Portal / TaxHook ──priceUsd / bondPriceUsd──▶ registry ──staticcall read(PriceRead{pool: recorder, poolId: v4 id})──▶ reader
                                                                         reader ──view consult(id, window)──▶ recorder
```

- **`confirm(recorder, spec)`** looks up the recorder's feed for `spec.pool` (the asset). It refuses unless the
  feed's history already covers the window, then returns `(recorder, v4 pool id, currency0, currency1)`. The registry
  then checks the asset is one side and the other side is the admitted USD quote (USDC). A native-ETH-counter pool
  or a non-USD counter is refused by the registry itself (`:585`).
- **`read`** takes a time-weighted mean tick over `twapWindow` from the recorder's samples. It refuses if any of
  these hold:
  - the history is short;
  - the window holds fewer than `minSamples` samples;
  - the last sample is older than `maxAge`;
  - the last sampled liquidity is below `minLiquidity`;
  - (M3) the price is outside the Safe band.

  It never reads the live pool.
- **The recorder** (prototype `ProtoV4PriceRecorder`):
  - keeps a 256-slot ring of `(timestamp, tickCumulative, sampleCount, liquidity)`, one observation per `minSpacing`
    seconds;
  - a poke inside `minSpacing` changes nothing, so no sample can re-weight time that has already passed;
  - refuses to sample while the PoolManager is unlocked (`exttload(IS_UNLOCKED_SLOT)`), so a sample is never taken
    in the middle of someone's swap;
  - is keeper-only by default, and `pokeChecked` refuses if the live tick has moved more than `maxDev` ticks from the
    tick the keeper read off-chain.
- **M1's shape** is the same with a Safe-written feed in place of the recorder (prototype `ProtoSafePriceFeed`, kind
  `SAFE_SET_PRICE`, `twapWindow` 0).

## 3. Feasibility proof on a fork

**Fork:** plain anvil 1.7.1, forked from Arc at **block 28,876,000** (head 28,876,190 at the start; above Aero CL's
27,050,844). Fork URL from `rpc.py`'s `OFFICIAL_ENDPOINTS` on anvil's argv only; `--compute-units-per-second 25`;
port 8590; `--auto-impersonate`.

**The line, deployed as the rehearsal deploys it.** `tools/portal9-rehearsal` steps `node usdc gas standins predict
stageA stageB bundle1 fundsafe bundle2 signers check` (`RUN_LABEL=D1`; log in `D1-rehearsal-log.txt`):

| Step | Result |
|---|---|
| stage A | 17 tx, 38,232,544 gas |
| stage B | 9 tx, 5,386,836 gas; R-POR-11 cross-check passed |
| bundle 1 / bundle 2 / signers | 1,937,890 / 2,766,875 / 238,241 gas; Safe `nonce()` 1 / 2 / 3 |
| `check` | **CheckPortal9: 230 checks, 0 mismatches** |

Same figures as (B17)'s stage A/B, bundle 1 and signers. Bundle 2 differs by 128 gas (2,766,875 against 2,767,003).

**Three local-only departures from a stock rehearsal run** (none committed; the files were restored with `git
checkout` after the run):

- **(i) The freshness gate.** The anvil config's `measuredAtBlock` (23,926,200) was set to the fork block. Without
  that, stage A refuses (`config measuredAtBlock 23926200 is 4949808 blocks below the head, more than 170000`, Tooling
  D1 I9b). A full head re-measure takes about 5 hours on the official host and is not this run's subject. **So the
  deploy routes are the 23.9M routes, not re-measured.** That doesn't matter here: the add-on's routes are measured
  by the test itself.
- **(ii) Short holders.** Three of the rehearsal's 2026-10 fork holders are short at 28.9M (USDC 10, cirBTC 0.0000947,
  ARGUS 0). The run topped them up with `anvil_setBalance` (USDC holder) and `anvil_dealERC20` (cirBTC, ARGUS).
- **(iii) The Safe.** After `check`, the proof test pranks the Safe for the add-on's registration and for an unpause
  (production: after 12.11). The USDC stand-in is the rehearsal's own (`REHEARSAL_USDC=standin`).

The first attempt ran on past the refused stage A and executed bundles against empty addresses. That anvil was
discarded and the run repeated from a fresh fork.

**The proof:** `contracts-portal9/test/addon-proto/fork/V4QuoteAddonFork.t.sol`, `forge test` forking that anvil's
head (`ADDON_FORK_RPC=http://127.0.0.1:8590`; addresses from `D1-fork-addresses.json`). **5 / 5 pass** (output:
`D1-fork-proof-output.txt`). Without `ADDON_FORK_RPC` all five are skipped, so `make ci` (which never runs
`test/*/fork/*`) and `make ci-fork` are unaffected.

**Feed settings used:** `minSpacing` 12 s, `maxAge` 120 s, `minSamples` 10, `twapWindow` 600 s, `minLiquidity` = 25%
of the pool's liquidity at registration. Samples every 12 s for 11 minutes before registration.

### 3.1 Proof table

Gas is cold (`vm.cool` on the registry, reader, recorder, PoolManager and quote before each measure), with
`priceReadGasCap` = 150,000.

| Case | Accepted? | Price (USD, 1e18) | Portal path `priceUsd` | Bond path `refreshBondPrice` | Largest single `reader.read` vs cap | Result |
|---|---|---|---|---|---|---|
| **(a)** WETH/USDC hookless v4 (fee 2500, ts 25, id `0x0e37…1f95`) as the only pool, primary, band 0 | yes: `setPricePools` accepted; `pricePools[0]` = the recorder, `currentPriceOnly` false | 2,488.94 | 56,583 | 79,523 | 38,039 / 150,000 (25%) | **PASS** |
| **(b)** a Portal 9 launch token Q (launched on USDC on the fork) priced from **its own hooked TaxHook pool** vs USDC, the only pool | yes; the registry never sees the hook (empty `v4Key`); the recorder holds the hooked key | 0.000324412 (market cap ≈ $324k) | 56,686 | 79,598 | 38,208 / 150,000 (25%) | **PASS** |
| **(c)** basket [EURC (its v3 TWAP), WETH (recorder), Q (recorder)], ~$0.33 each, created by the Safe through the real BasketFactory (`admitBasket` needs all three priced) | yes | 0.99 | 153,995 (three reads) | 185,001 (three reads) | 40,330 / 150,000 (27%) | **PASS** |
| **(d)** a launch **on Q** | yes. `previewTerms(Q)` used exactly `priceUsd(Q)`; seed 30.82 Q (= $0.01); `tickStart` −48,600, `tickBond` −19,800. Keeper `refreshBondPrice(Q)` 62,695 gas. After the far interval a public swap refreshed the hook's level (`BondLevelUpdated(−20,811, 3.605e14)`; in-swap `bondPriceUsd(Q, 1199)` 21,309 gas incl. a 15,671-gas read, warm). A push past the level, then the next block's public swap **latched** (`Bonded(tick −19,759, mcapUsd $49,989, quoteUsdPrice 3.605e14)`) | — | — | in-swap ≤ 21,309 (warm) | — | **PASS** |
| **(e)** staleness: no sample for 122 s (> `maxAge` 120) | the reader reverts `Stale(122, 120)` | — | `priceUsd(Q)` ok = false; `priceUsd(basket)` ok = false | `refreshBondPrice(Q)` ok = false, nothing written | — | **PASS** (below) |
| M1: WETH Safe-set $2,250, expiry +1 day | yes | 2,250 | 20,759 | 43,705 | 4,204 / 150,000 (3%) | **PASS**. After expiry ok = false. Re-pointing WETH to the recorder with `setPricePools` cleared the shared bond price and priced again |

**Case (e) in full.** Nothing broke beyond "can't price":

- New launches on Q and on the basket are refused at step 1 (`previewTerms` reverts `PriceUnavailable`).
- An **existing, unbonded** launch on Q (launched while Q priced) traded both ways after its refresh was due:
  - no `BondLevelUpdated`;
  - bond level and refresh block unchanged (the next read-capable swap retries);
  - not bonded.
- The already-bonded launch on Q traded too (it never reads the price again).
- Recovery: once pokes resume, the read refuses with `TooFewSamples(0, 10)` until 10 new samples sit in the window,
  about 2 minutes at 12 s spacing. After that it prices again.
- **M3 band:** a Safe band of [2×, 3×] the price made `priceUsd(Q)` not ok (`OutsideBand`); [0.5×, 2×] made it ok.

**Manipulation checks (M2), on the same fork:**

| Test | Result |
|---|---|
| A contract unlocks the PoolManager and pokes from inside its callback | `PoolManagerUnlocked`: refused |
| An attacker pokes a keeper-only feed | `NotKeeper`: refused |
| The price moves ~2% (+200 ticks) between the keeper's off-chain read and its `pokeChecked(…, maxDev 20)` | reverts (`Unexpected`): a sandwiched keeper poke writes nothing |
| **Permissionless feed (the weakness, quantified).** For one full 600-s window the attacker takes every 12-s sample slot. Each time it pushes WETH +1,000 ticks, pokes and pushes back, in separate unlocks, so each sample is "honest" at its instant | The 600-s mean tick moved from −199,106 to −198,126 (**+980 ticks, +10.3%**). The attacker's whole cost was **$838.38 for 50 round trips** (the 0.25% fee both ways, ~$16.8 a slot) |
| For comparison, the keeper-only route | an attacker must *hold* WETH's price 10% off for the window: $242 to $6,163 by measure.py's model, depending on the arbitrage interval (§5.2) |

**Keeper cost (real anvil receipts, then reverted):**

| Call | Gas |
|---|---|
| `addFeed` | 195,271 |
| a storing `pokeChecked` | 68,748 |
| a poke inside `minSpacing` (no store) | 42,101 |

At Arc's ~21 gwei (paid in USDC), a feed sampled every 12 s costs about 7,200 × 68,748 × 21e-9 ≈ **$10.4 a day**;
every 30 s, about $4.2.

### 3.2 Gas against the cap

- **Every single read is well under the cap.** The worst cold read was 40,330, 27% of 150,000. The recorder's
  `consult` is a binary search over a 256-slot ring (≤ 9 cold slots) plus the feed slot.
- **A three-part basket stays far below the TaxHook's budget.** Its whole bond path was 185,001 against the hook's
  600,000 stipend, so the "keep the cap ≤ 350,000 while a three-token basket is admitted" note is untouched: the
  add-on needs no cap change.
- **Portal path vs bond path.** A Portal-path read through the registry costs ~18k more than the bare read (calldata
  build, the guard, the staticcall). The bond path adds the storage write of the shared price (~23k).

## 4. Survey: what trades on Uniswap v4 on Arc

**Method.** Every PoolManager `Initialize` log from the Run A12 index's cursor + 1 (24,004,121) to the fork block
(28,876,000) was read serially through `rpc.py`:

- the official host, 1 request a second, 2,000-block single-address `eth_getLogs`, backoff;
- **2,437 requests, 0 refusals or errors**;
- script `survey_v4_init_scan.py`.

That was added to the committed hookless QUOTE/USDC index (`portal9-v4-pools.json`, to 24,004,120). Then for the 20
tokens with the most hookless USDC / native pools, serial reads at 28,876,000 (`survey_v4_analyse.py`; output
`D1-survey-top20.json`):

- each pool's slot0 and in-range liquidity (newest 8 per token);
- `symbol` and `decimals`;
- every Uniswap v3, Aero Lite and Aero CL `getPool(token, USDC, tier)`.

**Not covered:** pools initialised before 24,004,121 that aren't in the index (the index kept only known quotes), so
Argus Portal 7/8 launches and other tokens from before 2026-10-19 are under-counted. A full rescan from genesis is
about 14,400 requests (4 h+).

**What v4 holds (pools initialised 24,004,121–28,876,000):**

| Group | Pools | Counter | Notes |
|---|---|---|---|
| All | **32,140** (19,561 hookless, 12,579 hooked) | — | 29,884 distinct non-USD tokens; 11,754 of them appear **only** in hooked pools |
| **Argus Portal 8 launches** (per-launch hook, dynamic fee, tick spacing 200, hook bits `0x20CC`) | **9,553** | USDC 9,532, other 19, native 2 | Attributed by shape. One sampled hook's `portal()` = Portal 8 `0xeed7…5D93` |
| **Argus Portal 7 launches** (per-launch hook, fee 1%, spacing 200, bits `0x2044`) | **1,739** | USDC 1,737 | Attributed by shape. One sampled hook's `portal()` = Portal 7 `0xB021…97Da` |
| Other hooked pools | 1,287 | USDC 827 | Shared hooks; the largest, `0xf0d6…2544`, serves 517 pools. Issuers not identified |
| One hookless pool per token against **native** USDC, fee 0.25%, spacing 50 | **15,096 tokens, one pool each** (14,205 at 2500/50) | native | A launchpad pattern (not identified). No USDC-ERC-20 pool |
| Other hookless pools | ~4,460 | USDC 4,002, other 460 | Includes the known quotes' new pools: EURC 45 USDC + 38 other; ARGUS 10 + 28; WETH 1 + 48; cirBTC 1 + 36 |

**The top 20 by pool count** (live reads at 28,876,000):

- **Mostly meme tokens with dust liquidity.** For 19 of the 20 (all but CRCL), the deepest of the newest 8 hookless
  USDC pools holds at most ~$2.1k of in-range virtual USDC, often 0.
- **Two stock-like symbols:**
  - **`CRCL`** (`0x2ba0…043b`, 18 decimals) trades at **$84.15** in a fee-0.03%, tick-spacing-3 USDC v4 pool (L
    3.25e18). Its narrow range makes the at-tick depth look like $29.8M, which says nothing about a 5% move. It
    **also has two Uniswap v3 USDC pools** (fee 0.3% and 1%), so it is not v4-only.
  - **`ASTOCK`** (`0x4c9b…0222`) at $0.0018: v4 USDC pools plus two v3 pools.
  - **Neither issuer is verified.** No tokenized stock from a known issuer was identified at this block.
- 7 of the 20 (AF, SAFEMOON, oBrain, LIFT, STHR, wBRL, TIKTOK) have **no** v3 / Aero / Aero-CL USDC pool: they trade
  only on v4.

**So, today:**

- **Argus Portal 7/8 tokens** are the largest v4-only population. Their pools are hooked, against USDC, and carry
  Portal 7/8 hooks, not Portal 9's (a Portal 9 TaxHook check would not cover them; §6.1's allowlist would have to name
  those hook families too).
- **The big native-counter launchpad population** trades only on v4.
- **The stock-like tokens** that exist also have v3 pools.

**What a USDC-counter requirement excludes, and what would bring it back:**

- **Native-counter pools.** The registry refuses a counter that isn't an admitted USD quote (`:585`), and native
  `address(0)` can't be admitted. That excludes the 15,096 native-counter tokens and the few native pools of known
  quotes. **On Arc, though, the native currency *is* USDC** (one balance: the 18-decimal native value and the 6-decimal
  ERC-20 at `0x3600…0000` are the same money; the rehearsal's own stand-in reads the native balance / 1e12). So no
  second hop is needed. The recorder can register a native-counter pool and declare **USDC (`0x3600…`) as the feed's
  counter**, and the reader rescales by 10^12 (18 to 6 decimals). The registry's check then passes on facts, not on a
  price. D2 should do this; it is a decimals adjustment in the feed, not a new kind.
- **Other-counter pools** (EURC/X, WETH/X, a token against another launch token). A **two-hop** reader needs:
  - both legs recorded (the asset against the intermediate, and the intermediate against USDC), each with its own
    window, samples, depth and band;
  - a price that is the product of the two TWAPs;
  - a manipulation cost that is that of the cheaper leg;
  - about twice the read gas (~75k, still under half the cap);
  - one recorder feed per leg, with the feed declaring USDC as its counter.

  The registry's "1–3 pools, the primary a TWAP" rules apply to the composed feed as one pool. Not needed for anything
  identified today. Deferred to after D2.

## 5. The three price models

### 5.1 How each works, who keeps it alive, and what the Safe does

| | **M1 Safe-set price** | **M2 recorded market price** | **M3 M2 inside a Safe band** |
|---|---|---|---|
| How | The Safe writes `price` (USD per whole asset) and `validUntil` per asset into a feed contract. The reader returns it until expiry | A recorder samples the v4 pool's tick (keeper `pokeChecked`, every `minSpacing`). The reader returns the time-weighted mean over `twapWindow` (≥ 600 s), with `minSamples`, `maxAge` and `minLiquidity` | M2, plus a Safe-set `[lo, hi]` USD band per feed. Outside it the read refuses (fails closed) |
| Keeps it alive | The Safe's signers, by hand, before each expiry | The keeper (a new duty), with staleness alerts | The keeper as M2, plus the Safe resetting the band when the market leaves it |
| Venue address | the feed contract | the recorder (one feed per asset per recorder; a second pool for the same asset is a second recorder, i.e. a second venue of the same kind) | as M2 |
| Safe's work | Every price update is a Safe transaction (2-of-3 signers). Daily for stocks at best; impossible for Argus tokens that move 50% an hour | One-time: `setPriceReader`, `setPriceVenue`, `setKeeper`, `addFeed`, then `admitQuote` and `setPricePools` per asset. Afterwards only on incidents | As M2, plus `setBand` per asset at admission and whenever the price drifts toward an edge (bands of ±50% to ±70% around the 7-day range need an update every few weeks for stocks; more often for Argus tokens) |
| Gas per read (fork, cold) | 4,204 | 38,039–38,208 | the same (one comparison more) |
| Fails as | Expired price: can't price. Wrong price: launches start at the wrong USD cap and the bonded flag can flip early (it is permanent) | Keeper down for > `maxAge`: can't price until `minSamples` new samples arrive (~2 min). Pool drained: `minLiquidity` refuses. Manipulated pool: see §5.2 | As M2. A manipulation beyond the band, or a real crash beyond it, gives can't price (fail closed) instead of a wrong price |

### 5.2 The cost to manipulate it (the maths)

**The reference attack.** Measure.py prices manipulation the same way (`round_cost_usd`, copied verbatim in
`manipulation_math.py`): push the quote's price by m in a constant-liquidity range, and pay the loss that arbitrage
takes when it pushes back, plus the fee. Over a window W with an arbitrageur every t_arb seconds:
`cost(W) = per_push × (1 + W / t_arb)`. The policy target is that holding a 5% move for the window costs over
$10,000 (`TARGET_COST_USD`).

**M1** has no market input to manipulate. Its risk is the Safe's: a stale or mistyped price, or a compromised
signing quorum. That is the same trust the Safe already holds over every route.

**M2 on a hookless pool with outside arbitrage, case (a): WETH/USDC v4.** At the fork block, L = 1.063e15 and
virtual USDC depth ≈ $50.5k:

| Push | Per push | Hold 600 s, t_arb 12 s | t_arb 60 s | t_arb 600 s |
|---|---|---|---|---|
| 5% | $33 (notional $1,247) | $1,691 | $365 | $66 |
| 10% | $121 | $6,163 | $1,329 | $242 |
| 50% | $2,111 | $107,641 | $23,217 | $4,221 |

So WETH's v4 pool does not meet the $10k target at 600 s (nor at 3,600 s unless arbitrage is frequent). It is in the
same class as the day-1 routes that measure.py already flags (EURC's v3 pool: $1,129 at its window,
`feasible: false`).

**M2 on an Argus token's own hooked pool, case (b): the hard case.** Three facts change the maths:

- **No arbitrage.** The token's only pool is this one, so nothing pushes a manipulated price back. The attacker
  pushes once, holds for the whole window for free, and unwinds on the same curve.
- **No LP fee.** The TaxHook sets the LP fee to 0 (`ArgusV6TaxHook.sol:289`). The round trip costs only the two tax
  legs (1–10% each, R-HOOK-2).
- **No outside liquidity.** `beforeAddLiquidity` admits only the launch's own locker (R-HOOK-12), so the depth is
  whatever the launch's position and its crank give it.

So cost ≈ notional × (buy tax + sell tax), where notional = y_v × (√(1+m) − 1) and y_v is the in-range virtual USDC
depth. **On the fork, Q at a ≈ $324k market cap had y_v ≈ $29,300** (L = 1.59e18, USDC token0); a launch at the
$45k bond level has about $10.9k.

| y_v | Taxes | Push 5% | Push 100% (2×) |
|---|---|---|---|
| $10,000 | 1% / 1% | $5 | $83 |
| $50,000 | 1% / 1% | $25 | $414 |
| $50,000 | 10% / 10% | $247 | $4,142 |
| $250,000 | 3% / 5% | $494 | $8,284 |
| $1,000,000 | 1% / 1% | $494 | $8,284 |

At the fork's own pool (y_v $29.3k, 1%/1%): $14.5 for 5%, **$243 to double Q's USD price for as long as wanted.**
**No window length helps**, because holding is free. This is the circular-pricing risk DR-C-114 named, in numbers.

**What the attacker can do with a manipulated quote price** (it moves no funds directly; the bond is a flag and an
event only, DR-C-63):

- **Bonded badges.** Inflate Q's price and every unbonded launch on Q whose market cap at that price passes $45k
  latches **bonded, permanently**, on the next read-capable public swap.
- **Start caps.** Launches made while Q is inflated start at a lower real market cap (the USD start cap is computed
  at the false price): a cheap start for the attacker's own launches.
- **Deflate Q** and the opposite: badges lag, and launches start dear.

**M3 bounds this to the band.** With a band of [lo, hi] = [0.5×, 2×] the 7-day price, the most an attacker can do is
move the read within the band. Past the band the read fails, so new launches pause and bonds don't latch. That is
the same "can't price" as staleness, which the fork shows is safe. The band turns an unbounded, cheap attack into a
bounded one plus a cheap **denial** (pushing the price out of the band stops pricing). Denial costs the same small
amount, but it only delays launches and badges.

**Two cheaper attacks M2 / M3 must close by construction** (both proved on the fork):

| Attack | Closed by |
|---|---|
| A sample taken inside an unlock (move, sample, move back atomically, so the cost is only the fee) | `PoolManagerUnlocked` |
| **Permissionless pokes** (each sample taken between unlocks, so each looks honest, and the attacker takes every slot for fees only: $838 for +10.3% on WETH) | keeper-only pokes, with the checked poke against sandwiching the keeper. **D2 must not offer permissionless pokes** (or, if a fallback is wanted, only when the feed is otherwise stale, and then only with a band) |

### 5.3 Side by side

| | M1 Safe-set | M2 recorded | M3 recorded + band |
|---|---|---|---|
| Tracks the market | no (as fresh as the last Safe tx) | yes (600 s lag) | yes, inside the band |
| Works for Argus tokens | no (they move too fast for Safe updates) | mechanically yes; economically **unsafe** (§5.2) | yes, bounded |
| Works for stocks / WETH-like | yes, with daily updates and closed-market expiry | yes, if the pool is deep and arbitraged | yes |
| Manipulation cost | n/a (trust in the Safe) | WETH 5%: $66–$1,691 per 600 s; Argus token 2×: ~$243 at $29k depth | the same inside the band; impossible beyond it |
| Fails closed when | expired | stale, drained or short history | the same, plus out of band |
| Ongoing work | Safe txs daily or more often | keeper only | keeper, plus Safe band resets |
| New contracts | feed + reader | recorder + reader | recorder + reader (band in the recorder) |
| Gas per read | ~4k | ~38k | ~38k |
| Auditor's main question | none new (a Safe oracle) | the hooked-pool rule and circular pricing (AF-350) | the same, with the band as the answer |

## 6. Cross-cutting questions

### 6.1 Circular pricing and the hooked-pool rule

- **Is Q "priced from itself"?** Q's quote price comes from Q's own pool. A launch L on Q never trades Q's pool
  directly, but a USDC buyer of L usually routes USDC → Q (Q's pool) → L, so demand for L lifts Q's recorded price
  over the window. That is a reflexive loop through the market, not an on-chain loop:
  - the bond path reads a recorded, lagged price;
  - nothing L does writes to the recorder.
- **Why the brief's worry is real anyway.** The no-arbitrage, no-outside-liquidity pool makes Q's price cheap to set
  (§5.2).
- **`V4PoolHasHook` (`:563`).** The add-on sidesteps it by construction: the registry sees an empty key. The rule's
  purpose was that a hook can make a pool's price mean something other than "the curve". Three examples:
  - a hook with `BEFORE_SWAP_RETURNS_DELTA` can run its own curve, so slot0 says nothing;
  - a hook can block trading, so the price freezes;
  - a hook can tax one side, so slot0 differs from the executable price.

  The add-on keeps that purpose by moving the check to the Safe and the recorder. D2's recorder should **allowlist
  hooks**:
  - accept hookless keys;
  - accept Portal 9 TaxHooks (verifiable: `portal.launches(token).hook == key.hooks`, LP fee 0 on the curve, tax as
    separate 6909 mints);
  - accept a named hook only if its permission bits exclude the return-delta flags (`BEFORE_SWAP_RETURNS_DELTA`,
    `AFTER_SWAP_RETURNS_DELTA`).

  That is a narrower rule than `:563` (which refuses every hook), and it needs the auditor's sign-off (AF-350).

### 6.2 Reentrancy through the hook

- **The bond path runs inside a TaxHook's `afterSwap`** (`ArgusV6TaxHook.sol:427-441`), while the PoolManager is
  unlocked. The prototype reader is a pure view over the recorder's storage and **never reads the live pool**, so a
  price moved earlier in the same unlock can't enter the read.
- **Sampling can't happen inside an unlock** (`PoolManagerUnlocked`), so neither the TaxHook nor a swapper's callback
  can write a sample mid-swap.
- **Nothing in the read path can re-enter.** The read is a `staticcall` (no state change possible), and the recorder
  calls nothing during `consult`.
- **D2 rule:** the reader must stay a view over recorded data. Any "freshness from slot0" shortcut reintroduces
  in-unlock manipulation.

### 6.3 The one-kind-per-venue-address rule

The venue is the **recorder's address** (M2/M3) or the **feed's address** (M1), never the PoolManager (already
`UNI_V4_SPOT`). One recorder serves many assets (one feed each). A second pool for the same asset needs a second
recorder deployment, approved as a second venue of the same kind. That is how a two-pool v4 route (median or band of
two recorded pools) would be built, without any registry change.

### 6.4 Replacing a reader or a recorder later

- **A new reader for the same kind** (`setPriceReader(kind, newReader)`, `:313-326`):
  - it must declare the same `currentPriceOnly` (`:321`);
  - existing routes keep the reader they snapshotted until the Safe re-runs `setPricePools` per quote;
  - the old reader stays reserved forever (`:324`).
- **A new recorder** (a new venue):
  - deploy it, `setPriceVenue(new, kind, true)`, add feeds, and let them run one full window (`confirm` refuses
    until then);
  - then `setPricePools` per quote (the fork shows this clears the shared bond price), and finally
    `setPriceVenue(old, kind, false)`;
  - `venues.py` already refuses to withdraw a venue a live route uses.
- **Re-pointing changes `priceSourceHash`**, so a launch signed against the old terms hash refuses and must be
  re-previewed. That is normal for any route change.
- **If the old recorder's keeper simply stops,** its quotes fail closed (§3 case e) until re-pointed.

### 6.5 DR-C-110's concentration rule and the 600 s window minimum

**For hookless v4 pools (stocks, WETH-like),** DR-C-110 applies as written, with two reinterpretations:

- (a) "7 days of history" should mean **7 days of the recorder's own samples** (the pool may be older, but the
  route's price exists only since the feed started);
- (b) is measured on the recorder's sampled liquidity.

**For a Portal 9 launch's own pool,** (c) "no single position above 80%" **always fails by construction**: outside
liquidity is refused, so the locker's position holds 100%. But that position can't be withdrawn (the locker holds it
for good), so (c)'s purpose (an LP who can pull the liquidity) doesn't apply. D2 should exempt locker-held Portal 9
positions from (c) and keep (a) and (b). **Built in run D3 (`measure.py --recorded-route`).**

**The 600 s minimum is still worth keeping** as a floor for arbitraged pools: there, a longer window multiplies the
attacker's pushes. **For a no-arbitrage pool it buys almost nothing,** because the attacker holds for free; the band
(M3) is what bounds the attack.

**Recommended for D2:**

- keep `twapWindow ≥ 600`;
- add `minSamples ≥ window / (2 × minSpacing)` (10 at 600 s / 12 s in the proof; 25 is sturdier);
- `maxAge ≤ 10 × minSpacing`;
- for Argus tokens, **require a band** (M3) and a minimum pool depth (y_v) set by M (for example $250k at 3%/5% taxes
  makes a 2× push cost about $8.3k).

**How (b) is measured, since run D2b (M's decision, 2026-11-01).** "The recorder's sampled liquidity" is no longer the latest
sample alone. D2's floor checked only that, so liquidity added just before a keeper sample on a hookless pool passed it. The
recorder now keeps a Q128 seconds-per-liquidity cumulative, as Uniswap v3's oracle does, and `consult(asset, window)` refuses
when the window's **time-weighted harmonic mean** is under the floor, and still refuses when the latest sample is. An interval
at liquidity 0 makes the mean 0, below any floor.

- **Fork case (i)** shows it on the real WETH/USDC pool: liquidity added before one sample and removed after it, the latest
  sample over the floor, the read refused.
- **What remains:** the floor sees sampled liquidity only, so an attacker who spikes **every** sample still passes it, at that
  cost each time. With a pool at `L` between spikes, the spiked share of the window must be at least `1 − L / floor`. The band
  still bounds the price there.
- `ADDON_CONTRACTS.md` §1, §2.1 and §3 have the choices and the overflow and rounding review.

## 7. Integration list for D2

**Status (runs D2 and D2b, 2026-11-01):** item 1 is built, in `contracts-portal9-addon/`; see `ADDON_CONTRACTS.md`. M chose to
build both M3 and M1. D2b added the window's harmonic-mean liquidity to the floor (§6.5). **Run D3 (2026-11-02): item 3 is built, with the measured band ceilings: `ADDON_CONTRACTS.md` §9.** Items 2 and 4-7 remain for later runs.

**A correction to this document, found in D2, and M's decision on it:** §6.1 and §4 suggest the allowlist could name Portal
7/8 hook families. It can't: their permission bits (`0x2044`, `0x20CC`) carry a return-delta flag, which §6.1's own rule
refuses. **M decided (2026-11-01): Portal 7/8 tokens are M1-only.** The rule stays as built, with no code-hash exception.
Whether their known hook families could later be trusted for M3 is a question for the external auditor, alongside AF-350
(item 7).

1. **Contracts (new, separately audited; not `src`):** built in D2.
   - `ArgusV6V4PriceRecorder`: from the prototype, plus the hook allowlist (§6.1; Portal 9 TaxHooks, and Safe-named hooks
     without a return-delta flag), native-counter feeds that declare USDC and rescale by 10^12 (§4),
     the Safe band (M3), keeper roles, events, and an overflow review of the cumulatives;
   - `ArgusV6V4RecordedTwapReader`;
   - `ArgusV6SafePriceFeed` and `ArgusV6SafePriceReader` (M1).

   Deployed by a separate script (`tools/portal9-addon-deploy`, no broadcast path yet), with addresses outside the 18
   predicted ones. A fork suite, plus unit, fuzz and invariant tests, and mutation lists.
2. **Keeper:**
   - **feeding:** a new duty pokes every feed with `pokeChecked` every `minSpacing`, reading the tick off-chain first;
   - **staleness alerts:** page when a feed's last sample is older than `maxAge / 2`, or a read reverts
     (`Stale`, `TooFewSamples`, `OutsideBand`, `LiquidityTooLow`);
   - **band-edge alerts (M3):** when the price is within 20% of an edge;
   - **route monitoring of the new kind:** `p9:deeper-pool-unapproved` and the monitor file learn kind
     `V4_RECORDED_TWAP`; the depth and concentration columns for recorded routes;
   - keeper hot key: `setKeeper` on the recorder (a Safe transaction);
   - the floor's two readings (run D2b): alert on `WindowLiquidityBelowFloor` as well as `LiquidityBelowFloor`. A storing
     poke now costs about 92,600 gas as a transaction while the ring fills, about 60,000 after.
3. **Deploy tooling** (audited paths; D2 ends with a new tag):
   - **Built in run D3, all of item 3.** `arc_constants.py KNOWN_VENUES`: a POST_DEPLOY entry for each recorder (`kind "V4_RECORDED_TWAP"`, its code
     hash; the factory field = the recorder);
   - `READER` gains the kind;
   - `venues.py`: approve and withdraw for the recorder; `evidence` reads the recorder's code hash and feeds;
     `post-check` runs `consult`;
   - `verify_batch.py`: re-derive `setPriceReader` (a new batch kind: bundle 1 holds the only `setPriceReader` today),
     the recorder's `setKeeper` / `addFeed` / `setBand`, and `pool_rule_problems`' rules for the new kind (the spec
     shape: `pool` = asset, empty `v4Key`; the window and samples floors). **It also refuses a band wider than a ceiling on
     `hi / lo`** (M's decision: tooling, not contract; run D3. Measured and set in `ADDON_CONTRACTS.md` §9: 4 hookless, 3 hooked, for M to confirm);
   - `price_pools.py`: build a recorded route (one pool, band 0, or a recorded pool with a TWAP pool);
   - `measure.py`: measure a recorded route (sample history, depth, the no-arbitrage cost model of §5.2 for hooked
     pools, DR-C-110 as amended in §6.5);
   - `CheckPortal9` and the event scan: expect `PriceReaderSet` / `PriceVenueSet` for the new kind after deploy,
     instead of flagging them `EXTRA`.
4. **Site:** the quote list shows recorded quotes with their source ("recorded v4 price, 10-min average, band
   $x–$y"), a "price unavailable" state, and a warning on Argus-token quotes that their USD price comes from their
   own pool.
5. **The Zap:** a v4-only constituent can't be zapped (`ArgusV6Zap.sol:48-51`). Baskets with such a constituent are
   mint-only unless a new Zap is deployed (a new contract outside the line; the Portal's wiring names the old Zap, so
   it would be an add-on too).
6. **Runbook:** a new §6.8 "Adding a v4 quote (the add-on)", **after 12.11b and never on deploy day.** Deploy day
   stays as tagged (12.11a, 12.11b, 12.12, 12.13 at their manifest nonces), so the add-on can't shift a nonce in the
   canary manifest. Then, each step a Safe transaction checked by `verify_batch.py`:
   1. deploy the recorder and reader (not the Safe);
   2. Safe: `setPriceReader`;
   3. Safe: `setPriceVenue`;
   4. Safe: `recorder.setKeeper`;
   5. Safe: `addFeed` per asset;
   6. the keeper feeds for ≥ 7 days (DR-C-110 (a));
   7. Safe: `setBand` (M3);
   8. Safe: `admitQuote` (§6.4's procedure) and `setPricePools` (§6.5's procedure).
7. **External audit scope:** the recorder and reader, with the seconds-per-liquidity cumulative and its liquidity-0 scale;
   the hook allowlist; AF-350 (the hooked-pool rule and circular pricing, with §5.2's numbers and M3's band as the proposed
   answer); whether the known Portal 7/8 hook families could later be trusted for M3 (M1-only until then); the keeper's
   checked-poke protocol; the tooling changes in item 3.

## 8. Recommendation

**M3, keeper-fed, keeper-only pokes, introduced in two steps.**

1. **Real assets first** (tokenized stocks and WETH-like tokens on hookless v4 pools with USDC):
   - M3 with a wide band (about ±50% of the 7-day range);
   - DR-C-110 as amended (§6.5);
   - the cost target applied as for v3 routes.

   Thin pools fail the target today (WETH's v4 pool: a 5% hold costs $66–$1,691 per 600 s). M decides per asset, as
   with EURC and XAUM today. Where a stock has no deep USDC v4 pool yet, M1 (a Safe price with a short expiry) is a
   reasonable stopgap that the same reader interface supports.
2. **Argus tokens later, opt-in, per token.** These are Portal 9 launches only. The ~11,300 Portal 7/8 launches found in §4
   are M1-only (M's decision, 2026-11-01; §7), unless the auditor's view on their hook families changes that:
   - M3 with a tight band (about ±30%);
   - a minimum depth M sets (§6.5);
   - taxes that make the round trip expensive;
   - the auditor's view on AF-350 first.

   Expect few Argus tokens to qualify. That is correct: their own pool is the only market, and it is cheap to move.

**In plain English for M:**

- **The good news.** We can add v4 quotes after launch without touching the frozen contracts, and the fork proves
  every path works: pricing, baskets, launching on such a quote, the bonded badge, and a clean "can't price" when the
  feed stops.
- **The catch** is not technical. A price read from a small pool can be pushed by anyone with a few hundred dollars,
  and an Argus token's pool has nobody to push it back.
- **Safe-set prices (M1)** avoid that but need the signers to update prices all the time, which is impossible for
  fast-moving tokens.
- **A recorded market price (M2)** keeps itself up to date but can be gamed on thin pools.
- **M3** is M2 with guard rails the Safe sets: a wrong price can only be wrong within the rails, and outside them the
  quote simply pauses. A pause costs nothing but time: no funds move on a quote price, and the badge just waits.
- **What it costs us:**
  - a keeper duty (about $4–$10 a day per asset in gas);
  - the occasional Safe transaction to move a band;
  - a separately audited pair of contracts and tooling changes, with a new tag.

## 9. Reproduce

```bash
# anvil: plain 1.7.1, the official host from rpc.OFFICIAL_ENDPOINTS on argv only
anvil --port 8590 --auto-impersonate --fork-url "$ARC_RPC_URL" --fork-block-number 28876000 \
  --compute-units-per-second 25 --retries 20 --fork-retry-backoff 2000 --timeout 120000 --gas-limit 30000000
# top up the empty 2026-10 holders (local only), then set the anvil config's top-level measuredAtBlock to 28876000
# (local only; restore it after)
REHEARSAL_RPC=http://127.0.0.1:8590 RUN_LABEL=D1 tools/portal9-rehearsal --fresh node   # then usdc … check, one by one
cd contracts-portal9 && ADDON_FORK_RPC=http://127.0.0.1:8590 forge test --match-path 'test/addon-proto/fork/*' -vv
python3 docs/portal9/addon/manipulation_math.py
python3 docs/portal9/addon/survey_v4_init_scan.py 24004121 28876000 <out.json>      # serial; official host
python3 docs/portal9/addon/survey_v4_analyse.py <out.json> 28876000 <survey.json>  # serial; official host
```
