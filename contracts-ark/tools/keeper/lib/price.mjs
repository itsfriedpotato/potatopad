/**
 * A PRICE IN USDC FOR A QUOTE THAT IS NOT THE GAS TOKEN, OR A REFUSAL.
 *
 * WHY THIS EXISTS. `planCollect` and `planCreatorClaim` decide "is this worth
 * its gas" by setting a quote amount against a gas cost as ONE currency. That
 * is true of `0x3600` and nothing else, so until this file they refused every
 * Portal #6 launch quoted in anything else and said "crank it by hand". The
 * live case is BABYARGUS, quoted in ARGUS, whose LP fees were never collected.
 * This prices the quote in USDC so the same decision can be taken in the same
 * currency, and it refuses rather than guess whenever the price is not solid.
 *
 * ------------------------------------------------------------------------
 * WHAT A PRICE MUST PASS, IN ORDER. FIRST FAILURE WINS AND IS THE REASON.
 * ------------------------------------------------------------------------
 *   1. DISCOVERY. Every canonical USDC pool for the quote is looked for:
 *        v3  `getPool(quote, 0x3600, fee)` on Arc's factory at 100/500/3000/10000;
 *        v4  hookless static-fee pools at the four canonical (fee, spacing)
 *            pairs, against `0x3600` (6dp) AND native `address(0)` (18dp).
 *      A v3 pool must say it is exactly {quote, USDC} at the tier it was found
 *      under; a v4 pool must report the static fee its key names. Any
 *      disagreement between the factory and its pool, or a key and its pool,
 *      refuses the whole price: the two reads cannot both be describing it.
 *   2. THE FLOOR. Depth is the USDC side of the pool at its IN-RANGE liquidity
 *      (`L*2^96/sqrtP` or `L*sqrtP/2^96`), and on v3 no more than the USDC the
 *      pool actually holds. The deepest candidate must clear `minDepthUsdc18`.
 *   3. VENUES AGREE. Every OTHER candidate that also clears the floor must
 *      price the quote within `maxSpreadBps` of the deepest.
 *   4. READS AGREE. The deepest pool is read at the run's height and again
 *      10 and 20 blocks earlier (about 5 and 10 seconds). The three prices
 *      must lie within `maxSpreadBps`, and the harvest is valued at the LOWEST.
 *   5. NOT STALE. On v3 the pool's newest observation dates the last block the
 *      price moved; on v4, which keeps none, the newest `Swap` for the pool
 *      id inside ONE log page (10,000 blocks, about 84 minutes) does. Older
 *      than `maxAgeSeconds`, or no swap in that page, is stale.
 *
 * 🔴 WHY 10 AND 20 BLOCKS AND NOT MINUTES. Measured on ARGUS/USDC
 * (`0x6A3bAcAa…`, the 1% v3 pool, the only USDC pool ARGUS has) on
 * 2026-09-11: its tick moved 563 ticks (5.8%) in 600 blocks and 3,689 (44%)
 * in 1,200, inside a pump that took ARGUS up 3.8x in about ten hours. A
 * window of minutes measures MARKET DRIFT, and a tolerance that drift passes
 * is a tolerance that means nothing. What the gate is for is a garbage answer
 * and a price pushed inside a block or two; 20 blocks catches both. Over 80
 * heights sampled uniformly across the prior ~5.6 hours, the 20-block spread
 * was within 300 bps at all 80. Hand-picked heights inside the steepest part
 * of the pump reached 408, 526, 588 and 1,465 ticks (4.2% to 15.8%), so at
 * the 500 bps default a run can refuse during the most violent minutes. The
 * keeper runs hourly, and a refusal costs one hour.
 *
 * 🔴 NO BATCHING. Every read is its own JSON-RPC request, because Infura - the
 * endpoint the app deploys against - refuses batches, and a transport tested
 * against an endpoint that accepts them ships broken.
 *
 * 🔴 A REVERT OR AN IMPOSSIBLE ANSWER IS A REFUSAL; A TRANSPORT FAILURE IS NOT.
 * `rpc.callAt` returns a revert as an answer and THROWS when the endpoint
 * could not be asked. The throw is left to propagate so `keeper.mjs` can record
 * "could not measure" as a problem and exit 1, the rule `lib/rpc.mjs` states.
 * A refusal here is `ok: false` with a reason, and it keeps today's refusal.
 *
 * THE PRICE NEVER REACHES A PAYOUT. It decides whether a permissionless crank
 * is worth its gas, and nothing else. Portal #7's keeper-only
 * `convert(amountIn, minOut)` will need a reference price for `minOut`; the
 * `usdcPerQuoteX18` returned here is the minimum of the agreeing reads, which
 * is the conservative side for that use too, but deriving `minOut` from it is
 * that follow-up's decision, not this one's.
 */

import {SEL, TOPIC, addrWord, encAddr, encUint, keccak256, word} from "./abi.mjs";
import {ARC_BLOCK_TIME_S, usdc} from "./economics.mjs";
import {FIXED_QUOTE, quoteOf} from "./lines.mjs";
import {MAX_LOG_SPAN} from "./rpc.mjs";

const E18 = 10n ** 18n;
const Q96 = 1n << 96n;
const Q192 = 1n << 192n;

/**
 * Arc mainnet's Uniswap v3 factory. The same address as `ark-web/lib/arc.ts`
 * `ARC.V3_FACTORY`; verified 2026-09-11: `feeAmountTickSpacing` answers
 * 1/10/60/200 for the four tiers below, and `getPool(ARGUS, 0x3600, 10000)`
 * returns `0x6A3bAcAa6493734c1Ac221EBF42CF530A96C1e02`, which is also what
 * ARGUS's own `mainPool()` names.
 */
export const ARC_V3_FACTORY = "0xf0db7b58379503491d857db50ac9ece64c653918";

/** The v3 tiers the factory has enabled. Measured, not assumed. */
export const V3_FEE_TIERS = Object.freeze([100, 500, 3000, 10000]);

/**
 * The hookless static-fee v4 keys searched. v4 allows any (fee, spacing), so a
 * pool at a non-canonical pair is NOT found; the report says the search was
 * canonical. Missing one can only mean pricing off a shallower pool that still
 * cleared the floor and agreed with every pool that was found.
 */
export const V4_STATIC_KEYS = Object.freeze([
  [100, 1],
  [500, 10],
  [3000, 60],
  [10000, 200],
]);

export const NATIVE = "0x0000000000000000000000000000000000000000";

/**
 * The two faces of Arc's gas token a pool can hold. SAME MONEY, TWO SCALES:
 * the `0x3600` ERC-20 view at six decimals, and native `address(0)` in v4 at
 * eighteen. A price read off a native pool with six decimals is 1e12 wrong.
 */
export const USDC_LEGS = Object.freeze([
  Object.freeze({asset: FIXED_QUOTE.asset, decimals: 6, label: "USDC 0x3600"}),
  Object.freeze({asset: NATIVE, decimals: 18, label: "native USDC"}),
]);

/**
 * THE FOUR NUMBERS THAT DECIDE WHETHER A PRICE IS USABLE. Each is a policy, so
 * each is an argument (`keeper.mjs` has a flag for it) and is printed with the
 * price it admitted.
 *
 *   minDepthUsdc18  $10,000 of in-range USDC depth. ARGUS/USDC measures about
 *                   $86,000 virtual and $83,700 held; Portal #6's quote
 *                   admission asks $30,000 of LOCKED USDC, so an admitted quote
 *                   clears this unless its pool decays by two thirds.
 *   maxSpreadBps    500 across the three reads and across venues. See the
 *                   header for the measurement it was chosen against.
 *   sampleOffsets   0, 10 and 20 blocks back from the run's height.
 *   maxAgeSeconds   24 hours since the price last moved.
 */
export const PRICE_DEFAULTS = Object.freeze({
  minDepthUsdc18: 10_000n * E18,
  maxSpreadBps: 500,
  sampleOffsets: Object.freeze([0n, 10n, 20n]),
  maxAgeSeconds: 24 * 3600,
});

// ------------------------------------------------------------------ math --

/**
 * Whole COUNTER tokens per whole BASE token, times 1e18, off a pool's
 * `sqrtPriceX96`. `raw token1 per raw token0 = sqrtP^2 / 2^192`, then each side
 * is scaled by its own decimals. Zero for a pool with no price.
 *
 * Integer throughout: `sqrtP^2 * 10^36` is about 2^440 at the extremes, which a
 * BigInt carries exactly and a float does not.
 */
export function pairPriceX18({sqrtPriceX96, baseIsToken0, baseDecimals, counterDecimals}) {
  const s = BigInt(sqrtPriceX96);
  if (s <= 0n) return 0n;
  const s2 = s * s;
  const num = (baseIsToken0 ? s2 : Q192) * 10n ** BigInt(baseDecimals) * E18;
  const den = (baseIsToken0 ? Q192 : s2) * 10n ** BigInt(counterDecimals);
  return num / den;
}

/**
 * The counter asset's side of a pool at its in-range liquidity, normalised to
 * 18 decimals. This is the virtual reserve that sets the price impact near
 * spot; for one full-range position it equals what the pool holds.
 */
export function counterDepth18({liquidity, sqrtPriceX96, counterIsToken0, counterDecimals}) {
  const L = BigInt(liquidity);
  const s = BigInt(sqrtPriceX96);
  if (L <= 0n || s <= 0n) return 0n;
  const raw = counterIsToken0 ? (L * Q96) / s : (L * s) / Q96;
  return raw * 10n ** BigInt(18 - counterDecimals);
}

/** `amount18` of the base, valued at `priceX18`, in the counter's 18dp. */
export const valueX18 = (amount18, priceX18) => (BigInt(amount18) * BigInt(priceX18)) / E18;

/** (max - min) / min in bps, or null when the lowest price is zero. */
export function spreadBps(prices) {
  const ps = prices.map(BigInt);
  const lo = ps.reduce((a, b) => (b < a ? b : a));
  const hi = ps.reduce((a, b) => (b > a ? b : a));
  if (lo <= 0n) return null;
  return Number(((hi - lo) * 10_000n) / lo);
}

/** Two addresses in pool order: the lower one is currency0. */
export function sortPair(a, b) {
  return BigInt(a) < BigInt(b) ? [a.toLowerCase(), b.toLowerCase()] : [b.toLowerCase(), a.toLowerCase()];
}

/** A signed 24-bit value as a two's-complement 256-bit word. */
function encInt(v) {
  const n = BigInt(v);
  return (n < 0n ? (1n << 256n) + n : n).toString(16).padStart(64, "0");
}

/**
 * `keccak256(abi.encode(PoolKey))` - five static words. Checked against
 * BABYARGUS: (BABY, ARGUS, 10000, 200, hook `0x1B3399f6…`) gives
 * `0x814b3c9f…d8c7`, which is what its locker's `poolId()` and Portal #6's
 * `poolIdFor()` both return.
 */
export function poolIdOf({currency0, currency1, fee, tickSpacing, hooks}) {
  const hex = encAddr(currency0) + encAddr(currency1) + encUint(fee) + encInt(tickSpacing) + encAddr(hooks);
  return keccak256(Buffer.from(hex, "hex"));
}

const asInt24 = (w) => {
  const m = w & 0xffffffn;
  return m >= 0x800000n ? m - 0x1000000n : m;
};

// ----------------------------------------------------------------- reads --

/** A read that must return at least `words` words, or a reason it did not. */
async function need(rpc, to, data, at, words, what) {
  const r = await rpc.callAt(to, data, at);
  if (!r.ok) return {ok: false, why: `${what} reverted (${r.err ?? "no reason"})`};
  if (typeof r.ret !== "string" || r.ret.length < 2 + 64 * words) {
    return {ok: false, why: `${what} returned ${r.ret ? (r.ret.length - 2) / 64 : 0} words, expected ${words}`};
  }
  return {ok: true, ret: r.ret};
}

/** The spot of one candidate at one height: v3 `slot0()`, v4 `getSlot0(id)`. */
async function readSpot(rpc, c, at, stateView) {
  const r =
    c.venue === "v3"
      ? await need(rpc, c.pool, SEL.v3Slot0, at, 2, `slot0() on ${c.pool} at block ${at}`)
      : await need(rpc, stateView, SEL.svGetSlot0 + c.poolId.slice(2), at, 4, `getSlot0(${c.poolId}) at block ${at}`);
  if (!r.ok) return r;
  return {ok: true, sqrtPriceX96: word(r.ret, 0), ret: r.ret};
}

/** Price and depth of a candidate from its spot and liquidity. */
function priced(c, quote, sqrtPriceX96, liquidity) {
  const quoteIsToken0 = c.quoteIsToken0;
  return {
    priceX18: pairPriceX18({
      sqrtPriceX96,
      baseIsToken0: quoteIsToken0,
      baseDecimals: quote.decimals,
      counterDecimals: c.usdcDecimals,
    }),
    virtualDepthUsdc18: counterDepth18({
      liquidity,
      sqrtPriceX96,
      counterIsToken0: !quoteIsToken0,
      counterDecimals: c.usdcDecimals,
    }),
  };
}

async function readV3(rpc, pool, quote, fee, at) {
  const U = USDC_LEGS[0];
  const reads = {};
  for (const [k, sel, n, name] of [
    ["t0", SEL.token0, 1, "token0"],
    ["t1", SEL.token1, 1, "token1"],
    ["fee", SEL.v3Fee, 1, "fee"],
    ["slot0", SEL.v3Slot0, 3, "slot0"],
    ["liq", SEL.v3Liquidity, 1, "liquidity"],
  ]) {
    const r = await need(rpc, pool, sel, at, n, `${name}() on v3 pool ${pool}`);
    if (!r.ok) return {ok: false, why: r.why};
    reads[k] = r.ret;
  }
  const t0 = addrWord(reads.t0, 0);
  const t1 = addrWord(reads.t1, 0);
  const q = quote.asset.toLowerCase();
  const pairOk = (t0 === q && t1 === U.asset) || (t0 === U.asset && t1 === q);
  const f = Number(word(reads.fee, 0));
  if (!pairOk || f !== fee) {
    return {
      ok: false,
      why:
        `the v3 factory names ${pool} for (${quote.symbol}, USDC, ${fee}) and that pool says it is ` +
        `(${t0}, ${t1}, fee ${f}). The factory and its pool disagree, so neither read describes the pool`,
    };
  }
  const bal = await need(rpc, U.asset, SEL.balanceOf + encAddr(pool), at, 1, `USDC balanceOf(${pool})`);
  if (!bal.ok) return {ok: false, why: bal.why};

  const c = {
    venue: "v3",
    pool: pool.toLowerCase(),
    poolId: null,
    fee,
    tickSpacing: null,
    usdcAsset: U.asset,
    usdcDecimals: U.decimals,
    usdcLabel: U.label,
    quoteIsToken0: t0 === q,
    sqrtPriceX96: word(reads.slot0, 0),
    tick: asInt24(word(reads.slot0, 1)),
    observationIndex: word(reads.slot0, 2),
    liquidity: word(reads.liq, 0),
  };
  const p = priced(c, quote, c.sqrtPriceX96, c.liquidity);
  c.priceX18 = p.priceX18;
  c.virtualDepthUsdc18 = p.virtualDepthUsdc18;
  c.heldDepthUsdc18 = word(bal.ret, 0) * 10n ** BigInt(18 - U.decimals);
  // The floor reads the SMALLER of the two: a narrow position has a large
  // virtual reserve and little USDC behind it, and pushing the price out of
  // its range costs only what it actually holds.
  c.depthUsdc18 = c.virtualDepthUsdc18 < c.heldDepthUsdc18 ? c.virtualDepthUsdc18 : c.heldDepthUsdc18;
  return {ok: true, candidate: c};
}

async function readV4(rpc, stateView, quote, leg, fee, tickSpacing, at) {
  const [currency0, currency1] = sortPair(quote.asset, leg.asset);
  const poolId = poolIdOf({currency0, currency1, fee, tickSpacing, hooks: NATIVE});
  const s0 = await need(rpc, stateView, SEL.svGetSlot0 + poolId.slice(2), at, 4, `StateView getSlot0(${poolId})`);
  if (!s0.ok) return {ok: false, why: s0.why};
  const sqrtPriceX96 = word(s0.ret, 0);
  // An uninitialised pool answers zeros rather than reverting, so zero is
  // "no pool here", which is the common case and not a failure.
  if (sqrtPriceX96 === 0n) return {ok: true, candidate: null};
  const lpFee = Number(word(s0.ret, 3));
  if (lpFee !== fee) {
    return {
      ok: false,
      why:
        `the hookless v4 pool ${poolId} was keyed at the static fee ${fee} and reports lpFee ${lpFee}. ` +
        `A static-fee key cannot carry another fee, so the key and the pool disagree`,
    };
  }
  const liq = await need(rpc, stateView, SEL.svGetLiquidity + poolId.slice(2), at, 1, `StateView getLiquidity(${poolId})`);
  if (!liq.ok) return {ok: false, why: liq.why};
  const c = {
    venue: "v4",
    pool: null,
    poolId,
    fee,
    tickSpacing,
    usdcAsset: leg.asset,
    usdcDecimals: leg.decimals,
    usdcLabel: leg.label,
    quoteIsToken0: currency0 === quote.asset.toLowerCase(),
    sqrtPriceX96,
    tick: asInt24(word(s0.ret, 1)),
    observationIndex: null,
    liquidity: word(liq.ret, 0),
  };
  const p = priced(c, quote, sqrtPriceX96, c.liquidity);
  c.priceX18 = p.priceX18;
  c.virtualDepthUsdc18 = p.virtualDepthUsdc18;
  // A v4 pool has no balance of its own: every pool's money sits in the one
  // PoolManager. Only the in-range virtual reserve is readable.
  c.heldDepthUsdc18 = null;
  c.depthUsdc18 = c.virtualDepthUsdc18;
  return {ok: true, candidate: c};
}

/**
 * Every canonical USDC pool for `quote` at block `at`, or a refusal.
 *
 * @param venue `{stateView, poolManager}` of the launch's Portal, or nulls
 *        when the Portal did not name them - which REFUSES, because "the
 *        deepest pool" cannot be claimed about a search that skipped a venue.
 */
export async function discoverQuotePools(rpc, quote, {at, venue, v3Factory = ARC_V3_FACTORY}) {
  if (!venue || !venue.stateView) {
    return {ok: false, stage: "discover", why: "the launch's Portal named no v4 StateView, so v4 pools cannot be searched"};
  }
  const candidates = [];
  for (const fee of V3_FEE_TIERS) {
    const r = await need(rpc, v3Factory, SEL.v3GetPool + encAddr(quote.asset) + encAddr(FIXED_QUOTE.asset) + encUint(fee), at, 1, `v3 factory getPool(${quote.symbol}, USDC, ${fee})`);
    if (!r.ok) return {ok: false, stage: "discover", why: r.why};
    const pool = addrWord(r.ret, 0);
    if (pool === NATIVE) continue;
    const v = await readV3(rpc, pool, quote, fee, at);
    if (!v.ok) return {ok: false, stage: "discover", why: v.why};
    candidates.push(v.candidate);
  }
  for (const leg of USDC_LEGS) {
    for (const [fee, ts] of V4_STATIC_KEYS) {
      const v = await readV4(rpc, venue.stateView, quote, leg, fee, ts, at);
      if (!v.ok) return {ok: false, stage: "discover", why: v.why};
      if (v.candidate) candidates.push(v.candidate);
    }
  }
  return {ok: true, candidates, searched: V3_FEE_TIERS.length + USDC_LEGS.length * V4_STATIC_KEYS.length};
}

/** A candidate named for a sentence. */
function venueName(c) {
  return c.venue === "v3"
    ? `v3 pool ${c.pool} (fee ${c.fee})`
    : `v4 pool ${c.poolId} (fee ${c.fee}, spacing ${c.tickSpacing}, against ${c.usdcLabel})`;
}

/**
 * THE QUOTE'S PRICE IN USDC, AT BLOCK `at`, OR THE REASON THERE IS NONE.
 *
 * @param quote  `{asset, decimals, symbol}` - `quoteOf(launch)` for a quote
 *               whose decimals were read; never the gas token.
 * @param opts   {PRICE_DEFAULTS}, overridable per field.
 * @returns `{ok: true, usdcPerQuoteX18, ...evidence}` or `{ok: false, stage, why}`.
 *          Throws only when the endpoint could not be asked.
 */
export async function priceQuoteInUsdc(rpc, quote, {at, venue, opts = {}, v3Factory = ARC_V3_FACTORY}) {
  const o = {...PRICE_DEFAULTS, ...opts};
  const base = {quote: quote.asset, symbol: quote.symbol, atBlock: BigInt(at)};
  const at0 = BigInt(at);

  const d = await discoverQuotePools(rpc, quote, {at: at0, venue, v3Factory});
  if (!d.ok) return {...base, ok: false, stage: d.stage, why: d.why};
  if (d.candidates.length === 0) {
    return {
      ...base,
      ok: false,
      stage: "discover",
      why:
        `${quote.symbol} has no canonical USDC pool: no v3 pool at fee 100, 500, 3000 or 10000 on the Arc ` +
        `factory, and no hookless static-fee v4 pool against 0x3600 or native USDC`,
    };
  }

  const byDepth = [...d.candidates].sort((a, b) => (b.depthUsdc18 > a.depthUsdc18 ? 1 : b.depthUsdc18 < a.depthUsdc18 ? -1 : 0));
  const best = byDepth[0];
  const evidence = {
    venue: best.venue,
    pool: best.pool,
    poolId: best.poolId,
    fee: best.fee,
    usdcLeg: best.usdcLabel,
    depthUsdc18: best.depthUsdc18,
    virtualDepthUsdc18: best.virtualDepthUsdc18,
    heldDepthUsdc18: best.heldDepthUsdc18,
    candidates: d.candidates.length,
    minDepthUsdc18: o.minDepthUsdc18,
    maxSpreadBps: o.maxSpreadBps,
  };

  if (best.depthUsdc18 < o.minDepthUsdc18) {
    return {
      ...base,
      ...evidence,
      ok: false,
      stage: "floor",
      why:
        `the deepest USDC pool for ${quote.symbol}, ${venueName(best)}, has ${usdc(best.depthUsdc18, 2)} USDC of ` +
        `in-range depth, under the ${usdc(o.minDepthUsdc18, 2)} USDC floor. A pool that thin prices nothing`,
    };
  }

  // 3. Every other pool deep enough to be a market must agree with this one.
  for (const c of byDepth.slice(1)) {
    if (c.depthUsdc18 < o.minDepthUsdc18) continue;
    const s = spreadBps([best.priceX18, c.priceX18]);
    if (s === null || s > o.maxSpreadBps) {
      return {
        ...base,
        ...evidence,
        ok: false,
        stage: "venues",
        why:
          `two USDC markets for ${quote.symbol} that both clear the floor disagree: ${venueName(best)} says ` +
          `${usdc(best.priceX18, 8)} and ${venueName(c)} says ${usdc(c.priceX18, 8)} USDC, ` +
          `${s === null ? "one of them zero" : `${s} bps apart`}, over the ${o.maxSpreadBps} bps allowed`,
      };
    }
  }

  // 4. The same pool at three heights.
  const samples = [];
  for (const off of o.sampleOffsets) {
    const h = at0 - BigInt(off);
    if (h === at0) {
      samples.push({block: h, priceX18: best.priceX18});
      continue;
    }
    const sp = await readSpot(rpc, best, h, venue.stateView);
    if (!sp.ok) return {...base, ...evidence, ok: false, stage: "samples", why: `a price read failed: ${sp.why}`};
    const {priceX18} = priced(best, quote, sp.sqrtPriceX96, best.liquidity);
    samples.push({block: h, priceX18});
  }
  evidence.samples = samples;
  const spread = spreadBps(samples.map((s) => s.priceX18));
  evidence.spreadBps = spread;
  if (spread === null || spread > o.maxSpreadBps) {
    return {
      ...base,
      ...evidence,
      ok: false,
      stage: "samples",
      why:
        `${venueName(best)} read at blocks ${samples.map((s) => s.block).join(", ")} gives ` +
        `${samples.map((s) => usdc(s.priceX18, 8)).join(", ")} USDC per ${quote.symbol}: ` +
        `${spread === null ? "a zero price" : `${spread} bps apart`}, over the ${o.maxSpreadBps} bps allowed. ` +
        `The reads disagree`,
    };
  }
  const low = samples.reduce((a, b) => (b.priceX18 < a.priceX18 ? b : a)).priceX18;

  // 5. When the price last moved.
  const age = await priceAge(rpc, best, at0, venue);
  evidence.ageSeconds = age.ageSeconds;
  evidence.ageSource = age.source;
  if (!age.ok) return {...base, ...evidence, ok: false, stage: "stale", why: age.why};
  if (age.ageSeconds > o.maxAgeSeconds) {
    return {
      ...base,
      ...evidence,
      ok: false,
      stage: "stale",
      why:
        `${venueName(best)} last moved ${age.ageSeconds} s before block ${at0} (${age.source}), older than ` +
        `the ${o.maxAgeSeconds} s allowed. The price is stale`,
    };
  }

  return {
    ...base,
    ...evidence,
    ok: true,
    stage: "priced",
    usdcPerQuoteX18: low,
    why:
      `1 ${quote.symbol} = ${usdc(low, 8)} USDC, the lowest of ${samples.length} reads ` +
      `(${spread} bps apart) of ${venueName(best)}, ${usdc(best.depthUsdc18, 2)} USDC deep, ` +
      `last moved ${age.ageSeconds} s earlier; the deepest of ${d.candidates.length} USDC pool(s) found`,
  };
}

/** Seconds since the candidate's price last moved, measured at `at`. */
async function priceAge(rpc, c, at, venue) {
  if (c.venue === "v3") {
    const ob = await need(rpc, c.pool, SEL.v3Observations + encUint(c.observationIndex), at, 4, `observations(${c.observationIndex}) on ${c.pool}`);
    if (!ob.ok) return {ok: false, ageSeconds: null, source: "v3 observation", why: ob.why};
    if (word(ob.ret, 3) !== 1n) {
      return {ok: false, ageSeconds: null, source: "v3 observation", why: `${c.pool} has no initialized observation at index ${c.observationIndex}`};
    }
    const obsTs = word(ob.ret, 0);
    const b = await rpc.block(at);
    const age = Number(b.timestamp - obsTs);
    return {ok: true, ageSeconds: age < 0 ? 0 : age, source: "v3 observation"};
  }
  // v4 keeps no observations. ONE log page, newest first: a hit dates the last
  // trade, and no hit in 10,000 blocks is the stale verdict.
  if (!venue.poolManager) {
    return {ok: false, ageSeconds: null, source: "v4 Swap log", why: "the launch's Portal named no PoolManager, so a v4 pool's last trade cannot be dated"};
  }
  const from = at - MAX_LOG_SPAN + 1n;
  const logs = await rpc.getLogsPaged({address: venue.poolManager, topics: [TOPIC.v4Swap, c.poolId]}, from < 0n ? 0n : from, at);
  if (logs.length === 0) {
    return {
      ok: false,
      ageSeconds: null,
      source: "v4 Swap log",
      why:
        `${venueName(c)} has no Swap in the ${MAX_LOG_SPAN} blocks before ${at}, about ` +
        `${Math.round((Number(MAX_LOG_SPAN) * ARC_BLOCK_TIME_S) / 60)} minutes. The price is stale`,
    };
  }
  const last = BigInt(logs[logs.length - 1].blockNumber);
  return {ok: true, ageSeconds: Math.round(Number(at - last) * ARC_BLOCK_TIME_S), source: "v4 Swap log"};
}

// ---------------------------------------------------- the launch's own leg --

/**
 * The launch's Portal's venue: its StateView and PoolManager, read off the
 * Portal rather than pinned here. Nulls when the Portal does not answer, which
 * {discoverQuotePools} refuses on.
 */
export async function readPadVenue(rpc, pad) {
  if (!pad) return {stateView: null, poolManager: null};
  const [sv, pm] = [await rpc.call(pad, SEL.stateView), await rpc.call(pad, SEL.poolManager)];
  return {
    stateView: sv.ok && sv.ret.length >= 66 ? addrWord(sv.ret, 0) : null,
    poolManager: pm.ok && pm.ret.length >= 66 ? addrWord(pm.ret, 0) : null,
  };
}

/**
 * THE FIRST HOP OF THE TOKEN LEG: whole quote per whole launch token, off the
 * launch's own pool, or the reason it could not be read.
 *
 * The pool is named twice and the two must agree: Portal #6's
 * `poolIdFor(token, hook, quote)` builds it from the launch record, and the
 * locker's `poolId()` from its position's key in the PositionManager. The spot
 * comes from that id through the Portal's StateView.
 *
 * DISPLAY, NOT A TRIGGER. The token leg is not in the collect or claim decision
 * (see `planCollect`); a failure here leaves it unpriced and refuses nothing.
 * The launch token is taken at 18 decimals, as `tokenRaw18` already is.
 */
export async function priceLaunchToken(rpc, launch, {at, venue}) {
  const q = quoteOf(launch);
  const base = {ok: false, atBlock: BigInt(at)};
  if (!q.ok) return {...base, why: q.why};
  if (!launch.pad || !launch.hook || !launch.locker || !launch.token) {
    return {...base, why: "the launch record gave no pad, hook, locker or token to find its pool by"};
  }
  if (!venue || !venue.stateView) return {...base, why: "the launch's Portal named no StateView"};
  const byPad = await need(rpc, launch.pad, SEL.poolIdFor + encAddr(launch.token) + encAddr(launch.hook) + encAddr(q.asset), at, 1, "Portal poolIdFor(token, hook, quote)");
  if (!byPad.ok) return {...base, why: byPad.why};
  const byLocker = await need(rpc, launch.locker, SEL.lockerPoolId, at, 1, "locker poolId()");
  if (!byLocker.ok) return {...base, why: byLocker.why};
  const id = "0x" + byPad.ret.slice(2, 66).toLowerCase();
  const lockerId = "0x" + byLocker.ret.slice(2, 66).toLowerCase();
  if (id !== lockerId) {
    return {...base, why: `the Portal names pool ${id} for this launch and its locker names ${lockerId}. The two reads disagree`};
  }
  const s0 = await need(rpc, venue.stateView, SEL.svGetSlot0 + id.slice(2), at, 4, `StateView getSlot0(${id})`);
  if (!s0.ok) return {...base, why: s0.why};
  const sqrtPriceX96 = word(s0.ret, 0);
  if (sqrtPriceX96 === 0n) return {...base, why: `the launch's pool ${id} has no price`};
  const tokenIsToken0 = BigInt(launch.token) < BigInt(q.asset);
  if (launch.tokenIsToken0 !== undefined && launch.tokenIsToken0 !== tokenIsToken0) {
    return {...base, why: `the launch record says tokenIsToken0 = ${launch.tokenIsToken0}, and the addresses sort the other way`};
  }
  const quotePerTokenX18 = pairPriceX18({sqrtPriceX96, baseIsToken0: tokenIsToken0, baseDecimals: 18, counterDecimals: q.decimals});
  return {
    ok: true,
    atBlock: BigInt(at),
    poolId: id,
    sqrtPriceX96,
    quotePerTokenX18,
    why: `1 ${launch.symbol ?? "token"} = ${usdc(quotePerTokenX18, 8)} ${q.symbol} in the launch's own pool ${id}`,
  };
}

/** The launch's Portal venue, read once per Portal per run. */
export async function venueFor(rpc, pad, cache) {
  const key = `venue:${String(pad ?? "").toLowerCase()}`;
  if (!cache.has(key)) cache.set(key, await readPadVenue(rpc, pad));
  return cache.get(key);
}

/**
 * The launch's quote in USDC, priced once per quote per run: launches sharing
 * a quote share one price. `null` for a launch whose quote IS the gas token,
 * which needs none and reads nothing.
 */
export async function quotePriceFor(rpc, launch, {at, cache, opts = {}, v3Factory = ARC_V3_FACTORY}) {
  const q = quoteOf(launch);
  if (!q.ok || q.isGasToken) return null;
  const venue = await venueFor(rpc, launch.pad, cache);
  const key = `quote:${q.asset.toLowerCase()}`;
  if (!cache.has(key)) cache.set(key, await priceQuoteInUsdc(rpc, q, {at, venue, opts, v3Factory}));
  return cache.get(key);
}

/** Both hops for one launch, for a caller that does not need them apart. */
export async function priceLaunch(rpc, launch, {at, cache = new Map(), opts = {}, v3Factory = ARC_V3_FACTORY}) {
  const q = quoteOf(launch);
  if (!q.ok || q.isGasToken) return {quote: null, token: null};
  const quote = await quotePriceFor(rpc, launch, {at, cache, opts, v3Factory});
  const token = await priceLaunchToken(rpc, launch, {at, venue: await venueFor(rpc, launch.pad, cache)});
  return {quote, token};
}

/**
 * What a plan row carries of a price: enough for the report and for the
 * pre-send recheck, which is pure and cannot read the chain.
 */
export function priceOnRow(p) {
  if (!p) return null;
  if (!p.ok) return {ok: false, stage: p.stage ?? null, why: p.why};
  return {
    ok: true,
    usdcPerQuoteX18: p.usdcPerQuoteX18,
    venue: p.venue,
    pool: p.pool ?? p.poolId,
    fee: p.fee,
    usdcLeg: p.usdcLeg,
    depthUsdc18: p.depthUsdc18,
    spreadBps: p.spreadBps,
    samples: p.samples,
    ageSeconds: p.ageSeconds,
    ageSource: p.ageSource,
    atBlock: p.atBlock,
    candidates: p.candidates,
    why: p.why,
  };
}
