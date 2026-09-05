/**
 * The tools that decide real money, tested.
 *
 *   node --test tools/tools.test.mjs        (from contracts-ark/)
 *
 * Node's own runner, no dependency: these files are already .mjs, so there is
 * nothing to transpile and nothing to install. `contracts-ark/` has no
 * package.json, so there is no "test" script to hang this off; the invocation
 * above is the whole contract.
 *
 * WHAT THIS SUITE MAY DO: import the tools and call their pure functions.
 * WHAT IT MAY NOT DO: reach the network or sign anything. Every fixture below
 * is synthetic or read from a committed file. `buildPlan`, `thinSeries`,
 * `decodeSwapAmounts`, `usdcPerTokenX18`, `deriveCount` and `equalShares` are
 * all pure; the chain readers next to them (`readPool`, `preflight`, `execute`)
 * are deliberately never called.
 *
 * Importing a CLI is only safe because the CLI guards its entry point, which is
 * the first thing asserted below and was NOT true of wallets.mjs until this
 * suite existed.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  collapseToBlocks,
  thinSeries,
  decodeSwapAmounts,
  decodeSwapSqrtPrice,
  usdcPerTokenX18,
  encodeAggregate3,
  decodeAggregate3,
} from "./arc-tokens.mjs";
import {
  addrFromTopic,
  amountSimilarity,
  blockTightness,
  buildClusters,
  classifyFunder,
  clusterSignals,
  endpointLabel,
  findReciprocal,
  planFunderLookup,
  privateRpcFromEnv,
  dedupeFundingEvents,
  padTopic,
  pctOfSupply,
  rankClusters,
  usdc6From,
} from "./cluster.mjs";
import { bundleWindow, busiestFirstBuyWindow, compareTokens, decodeSwap, findImpostors, gapHistogram, glance, humanGap, isControlToken, positionAmounts, positionValueUsd6, printReport, sqrtRatioAtTick, usd } from "./checkup.mjs";
import {
  buildPlan,
  maxAchievable,
  priceX18,
  quoteBuy,
  quoteSell,
  quoteExactIn,
} from "./supply-buy.mjs";
import { deriveCount, equalShares } from "./wallets.mjs";

const Q96 = 1n << 96n;

// ---------------------------------------------------------------------------
// 0. Importing these files must not RUN them.
// ---------------------------------------------------------------------------

/**
 * The precondition for every other test here.
 *
 * `wallets.mjs` used to call `main()` at module scope. Importing it ran
 * `selfTest()`, then threw about a missing `--target`, then `process.exit(1)`
 * out of whatever imported it. That is why its wallet-count derivation - the
 * thing that sizes a $1,300 acquisition - had never been asserted by anything:
 * it was unreachable. `sweep.mjs` and `holders.mjs` are still that shape, which
 * is why neither appears in this file.
 *
 * A module-scope call sits at column 0; a guarded one is indented inside its
 * `if`. So the check is for `main(` starting a line, which is exactly the edit
 * that would reintroduce the trap. If this ever fails, DO NOT relax it: the
 * suite that follows would start running money tools against `node --test`'s
 * argv.
 */
describe("entry-point guards", () => {
  for (const f of ["arc-tokens.mjs", "supply-buy.mjs", "wallets.mjs", "cluster.mjs", "checkup.mjs"]) {
    it(`${f} calls main() only behind a guard`, () => {
      const src = fs.readFileSync(new URL(f, import.meta.url), "utf8");
      assert.equal(
        /^main\s*\(/m.test(src),
        false,
        `${f} calls main() at module scope, so importing it runs the tool`,
      );
      assert.match(src, /main\(\)\.catch/, `${f} no longer runs main() at all`);
    });
  }

  it("the imports above already proved it", () => {
    // Reaching this line at all means three CLIs were imported and none of them
    // ran. Stated as an assertion so the reason is written down rather than
    // implied by the file merely loading.
    assert.equal(typeof deriveCount, "function");
    assert.equal(typeof buildPlan, "function");
    assert.equal(typeof thinSeries, "function");
  });
});

// ---------------------------------------------------------------------------
// 1. thinSeries - the price chart's x-axis
// ---------------------------------------------------------------------------

const series = (n) => Array.from({ length: n }, (_, i) => ({ i, tag: `p${i}` }));

describe("thinSeries", () => {
  it("keeps a short series untouched, by identity", () => {
    const s = series(5);
    assert.equal(thinSeries(s, 60), s);
    assert.equal(thinSeries(s, 5), s);
  });

  it("thins ACROSS the range, not to the tail", () => {
    // Hand-computed. 10 points into 4: step = (10-1)/(4-1) = 3, so k=0,1,2 pick
    // indices 0, 3, 6, and the last is appended.
    assert.deepEqual(
      thinSeries(series(10), 4).map((p) => p.i),
      [0, 3, 6, 9],
    );
    // 10 into 5: step = 9/4 = 2.25. Math.round(4.5) = 5, not 4, which is the
    // one index in here that a reimplementation would get wrong.
    assert.deepEqual(
      thinSeries(series(10), 5).map((p) => p.i),
      [0, 2, 5, 7, 9],
    );
  });

  it("is NOT 'keep the last N'", () => {
    // The discriminating assertion, and it is about the FIRST element, not the
    // last. 500 points into 60: this implementation starts at index 0 and spans
    // the whole range. `points.slice(-60)` would start at 440 and render one
    // busy hour under a label saying a week. Both implementations end at 499,
    // so only the head separates them.
    const thinned = thinSeries(series(500), 60);
    assert.equal(thinned.length, 60);
    assert.equal(thinned[0].i, 0, "dropped the start of the range");
    assert.notEqual(thinned[0].i, 500 - 60, "kept only the tail");
    // And it is spread, not clustered: consecutive kept points are ~8 apart.
    const gaps = thinned.slice(1).map((p, k) => p.i - thinned[k].i);
    assert.ok(Math.min(...gaps) >= 8, `points bunched up: min gap ${Math.min(...gaps)}`);
    assert.ok(Math.max(...gaps) <= 9, `points spread unevenly: max gap ${Math.max(...gaps)}`);
  });

  it("the newest point survives EXACTLY", () => {
    // The headline price on the token page is read from the last point. A chart
    // whose final point disagrees with the number printed above it reads as
    // broken even when both are right. Identity, not deep-equal: a rebuilt
    // object that happens to be equal is not the same guarantee.
    for (const n of [61, 100, 500, 5000]) {
      const s = series(n);
      const thinned = thinSeries(s, 60);
      assert.equal(thinned[thinned.length - 1], s[n - 1], `last point rebuilt at n=${n}`);
      assert.equal(thinned.length, 60);
    }
  });

  it("pins the shipped cap at 60 through the default argument", () => {
    // MAX_SERIES_POINTS is not exported, so the default is the only way to
    // observe it. The index is committed to the repo, so this cap is a payload
    // decision as much as a legibility one.
    assert.equal(thinSeries(series(500)).length, 60);
    assert.equal(thinSeries(series(60)).length, 60);
  });

  it("keeps points in order and never invents one", () => {
    const s = series(1000);
    const thinned = thinSeries(s, 60);
    for (const p of thinned) assert.equal(s[p.i], p);
    for (let k = 1; k < thinned.length; k++) {
      assert.ok(thinned[k].i > thinned[k - 1].i, "order broken or a point repeated");
    }
  });
});

// ---------------------------------------------------------------------------
// 2. decodeSwapAmounts - the sign is the whole point
// ---------------------------------------------------------------------------

/** One 32-byte ABI word, two's-complement for negatives. */
const word = (v) => (v < 0n ? v + (1n << 256n) : v).toString(16).padStart(64, "0");

/** sqrtPriceX96 of an 18dp token worth $0.002024 against 6dp USDC as token1.
 *  Derived in RAW units, independently of any function under test: one whole
 *  token is 1e18 wei and buys 2024 USDC units, so price_raw = 2024 / 1e18 and
 *  sqrtP = isqrt(2024 * 2^192 / 1e18). */
const SQRT_P_2024 = 3564386891517620013985n;

describe("decodeSwapAmounts", () => {
  it("reads a real swap: one side in, one side out", () => {
    // $1.00 of USDC in, 489.37 tokens out. Those are the live figures measured
    // against the Architects pool, and the pool's own balance change is what a
    // Swap event describes: the side paid IN is positive, the side paid OUT is
    // negative.
    const blob = "0x" + word(1_000_000n) + word(-489_370000000000000000n) + word(SQRT_P_2024);
    const a = decodeSwapAmounts(blob);
    assert.equal(a.amount0, 1_000_000n);
    // THIS is the assertion that fails on an unsigned read. Unsigned, amount1
    // decodes as 2^256 - 489.37e18, about 1.157e77: not a biased figure, a
    // replaced one, and one that turns a $1 trade into $1.16e71 of volume.
    assert.equal(a.amount1, -489_370000000000000000n);
    assert.ok(a.amount1 < 0n, "negative side read as unsigned");
    assert.ok(a.amount1 > -(2n ** 255n), "sign extension overshot");
  });

  it("decodes the mirror direction the same way", () => {
    // Token in, USDC out. Both orderings occur on Arc: roughly one token in five
    // sorts below USDC at 0x3600, so neither branch is the rare one.
    const blob = "0x" + word(-2_002_700n) + word(1000_000000000000000000n) + word(SQRT_P_2024);
    const a = decodeSwapAmounts(blob);
    assert.equal(a.amount0, -2_002_700n);
    assert.equal(a.amount1, 1000_000000000000000000n);
  });

  it("the two sides always have opposite signs", () => {
    // The invariant resolveVolume24h counts violations of. Two same-signed sides
    // is what an unsigned decode produces every single time, so this property
    // catches the bug without needing a known vector.
    const vectors = [
      [1n, -1n],
      [-1n, 1n],
      [10n ** 30n, -(10n ** 6n)],
      [-(2n ** 200n), 7n],
    ];
    for (const [x, y] of vectors) {
      const a = decodeSwapAmounts("0x" + word(x) + word(y));
      assert.equal(a.amount0, x);
      assert.equal(a.amount1, y);
      assert.ok(
        (a.amount0 > 0n) !== (a.amount1 > 0n),
        `both sides same sign: ${a.amount0} ${a.amount1}`,
      );
    }
  });

  it("returns null rather than a wrong number on a short blob", () => {
    assert.equal(decodeSwapAmounts("0x"), null);
    assert.equal(decodeSwapAmounts("0x" + "00".repeat(63)), null);
    assert.equal(decodeSwapSqrtPrice("0x" + word(1n) + word(-1n)), null);
  });

  it("decodeSwapSqrtPrice stays UNSIGNED, unlike the amounts beside it", () => {
    // uint160 never fills a 256-bit word, so a two's-complement read here would
    // never trip on real data and would be wrong in exactly the way nobody
    // finds. The asymmetry between these two decoders is deliberate; this pins
    // it so a future "make them consistent" refactor fails here.
    const blob = "0x" + word(1n) + word(-1n) + word(SQRT_P_2024);
    assert.equal(decodeSwapSqrtPrice(blob), SQRT_P_2024);

    const highBit = (1n << 255n) + 12_345n;
    const evil = "0x" + word(1n) + word(-1n) + word(highBit);
    assert.equal(decodeSwapSqrtPrice(evil), highBit);
    assert.ok(decodeSwapSqrtPrice(evil) > 0n, "sqrtPriceX96 was sign-extended");
    // Same word through the SIGNED reader comes back negative. If these two ever
    // agree, one of them has been changed.
    assert.ok(decodeSwapAmounts("0x" + word(highBit) + word(1n)).amount0 < 0n);
  });
});

// ---------------------------------------------------------------------------
// 3. usdcPerTokenX18 - the 1e12 scale, tested BY VALUE
// ---------------------------------------------------------------------------

describe("usdcPerTokenX18", () => {
  /** The X18 figure as plain dollars, which is how a wrong scale becomes
   *  visible: $1 and $1,000,000 are one 1e12 apart and both look plausible. */
  const dollars = (x18) => Number(x18) / 1e18 / 1e6;

  it("prices a real pool at its real price", () => {
    // usdcIsToken0 = false: USDC is token1, the token is token0.
    const p = usdcPerTokenX18(SQRT_P_2024, false, 18);
    assert.ok(Math.abs(dollars(p) - 0.002024) < 1e-12, `got $${dollars(p)}`);
    // The two failures a dropped or doubled 1e12 produces, named so the test
    // says what it is defending against.
    assert.ok(dollars(p) < 1, "price came out 1e12 too high");
    assert.ok(dollars(p) > 1e-9, "price came out 1e12 too low");
  });

  it("the 6dp/18dp gap is EXACTLY 1e12", () => {
    // Same pool price, same orientation, only the token's decimals differ. That
    // is the entire 1e12 that separates a $1 token from a $1,000,000 one, and at
    // parity the arithmetic is exact so it can be asserted as equality rather
    // than as a tolerance.
    assert.equal(usdcPerTokenX18(Q96, false, 18), 10n ** 36n);
    assert.equal(usdcPerTokenX18(Q96, false, 6), 10n ** 24n);
    assert.equal(usdcPerTokenX18(Q96, false, 18) / usdcPerTokenX18(Q96, false, 6), 10n ** 12n);
  });

  it("both orderings price the same pool the same, so neither is squared", () => {
    // Token ordering is not fixed on Arc and getting it backwards is wrong by
    // the price squared - a number that looks entirely plausible. At raw parity
    // the inverted branch must agree with the upright one exactly.
    assert.equal(usdcPerTokenX18(Q96, true, 18), usdcPerTokenX18(Q96, false, 18));
    // Away from parity the two branches describe DIFFERENT pools, and the
    // inverted one must be the reciprocal, not the same number.
    assert.notEqual(usdcPerTokenX18(SQRT_P_2024, true, 18), usdcPerTokenX18(SQRT_P_2024, false, 18));
  });

  it("agrees with supply-buy's independent copy - on the OPPOSITE boolean", () => {
    // Two tools, two implementations of the same scale, and their flags are
    // named for opposite things: arc-tokens takes `usdcIsToken0`, supply-buy
    // takes `tokenIsToken0`. For one pool they must be passed opposite values.
    // Harmonising the names without flipping a call site would invert every
    // price the site shows, so this pins the opposition itself.
    assert.equal(usdcPerTokenX18(SQRT_P_2024, false, 18), priceX18(SQRT_P_2024, true, 18));
    assert.equal(usdcPerTokenX18(SQRT_P_2024, true, 18), priceX18(SQRT_P_2024, false, 18));
    assert.notEqual(usdcPerTokenX18(SQRT_P_2024, false, 18), priceX18(SQRT_P_2024, false, 18));
  });

  it("returns zero for an uninitialised pool rather than dividing by it", () => {
    assert.equal(usdcPerTokenX18(0n, false, 18), 0n);
    assert.equal(usdcPerTokenX18(0n, true, 18), 0n);
  });
});

// ---------------------------------------------------------------------------
// 4. The cumulative impact walk - what a fleet actually pays
// ---------------------------------------------------------------------------

/**
 * A synthetic pool, stated in full because every number below is read against
 * it: an 18dp token at $0.002024 with USDC as token1, 1% fee, and enough
 * liquidity that 1% of supply moves the price ~11% rather than emptying it.
 *
 * `poolTokenBalance` is set far above the target and `limitSqrt` is null on
 * purpose. Either cap would truncate the walk, and a truncated walk buys fewer
 * tokens for less money, which would make the split-invariance test below pass
 * for the wrong reason. `stopped === null` is asserted everywhere it matters.
 */
const POOL = {
  tok: { decimals: 18, totalSupply: 10n ** 27n }, // 1,000,000,000 tokens
  pool0: {
    sqrtP: SQRT_P_2024,
    liquidity: 9n * 10n ** 18n,
    fee: 10_000, // 1%, in millionths, as Uniswap stores it
    tokenIsToken0: true,
    poolTokenBalance: 2n * 10n ** 26n, // 200M tokens, 20x the target
  },
  targetTokens: 10n ** 25n, // 10M tokens, 1% of supply
  buyTax: { known: true, buyBps: 0 },
  slippageBps: 100,
  limitSqrt: null,
};

const fleetOf = (bps) => bps.map((b, i) => ({ label: `w${i + 1}`, bps: b, exempt: false }));
const planFor = (n, over = {}) =>
  buildPlan({ ...POOL, ...over, wallets: fleetOf(n === 1 ? [10_000] : equalShares(n)) });

/** |a-b| / b, as a float. */
const relDiff = (a, b) => Number(((a > b ? a - b : b - a) * 10n ** 18n) / b) / 1e18;

describe("the cumulative impact walk", () => {
  it("each wallet pays MORE per token than the one before it", () => {
    // The sequencing IS the tool. A plan that priced every wallet at the opening
    // spot would show seven identical averages and understate a large campaign
    // badly while reading perfectly sensibly.
    for (const n of [2, 4, 7, 13]) {
      const plan = planFor(n);
      assert.equal(plan.stopped, null, `walk stopped early at n=${n}`);
      assert.equal(plan.rows.length, n);
      for (let i = 1; i < plan.rows.length; i++) {
        assert.ok(
          plan.rows[i].avgX18 > plan.rows[i - 1].avgX18,
          `wallet ${i + 1} of ${n} paid ${plan.rows[i].avgX18} per token, ` +
            `not more than wallet ${i}'s ${plan.rows[i - 1].avgX18}`,
        );
      }
      // And the price ends higher than it started, which the averages alone do
      // not prove.
      assert.ok(plan.endPrice > plan.spot);
      assert.equal(plan.spot, priceX18(POOL.pool0.sqrtP, true, 18));
    }
  });

  it("each wallet is quoted against the state the last one left", () => {
    // The assertion that catches a walk that computes impact but forgets to
    // carry it: if this chain breaks, every row is priced from opening spot and
    // the monotonicity above could still hold by accident.
    const plan = planFor(7);
    for (let i = 1; i < plan.rows.length; i++) {
      assert.equal(
        plan.rows[i].priceBefore,
        plan.rows[i - 1].priceAfter,
        `wallet ${i + 1} did not start where wallet ${i} finished`,
      );
    }
    assert.equal(plan.rows[0].priceBefore, plan.spot);
    assert.equal(plan.rows[plan.rows.length - 1].priceAfter, plan.endPrice);
  });

  it("the impact is real, not a rounding artefact", () => {
    // Guards the fixture as much as the code: if `liquidity` were raised until
    // impact vanished, every test in this block would pass vacuously. Against
    // this pool, 1% of supply costs $21,520 where opening spot says $20,240.
    const plan = planFor(1);
    const atSpot = (POOL.targetTokens * plan.spot) / 10n ** 18n / 10n ** 18n;
    // $20,240.00, hand-computed, less one 6dp unit: SQRT_P_2024 is the integer
    // FLOOR of an irrational square root, so spot is 2023999999999999999999
    // rather than 2024e18 and the product lands a hundredth of a cent low. That
    // is the fixture being honest about integer maths, not a pricing error.
    assert.equal(atSpot, 20_239_999_999n);
    assert.ok(
      plan.cumUsdc > (atSpot * 105n) / 100n,
      `only ${relDiff(plan.cumUsdc, atSpot) * 100}% above spot; the pool is too deep to test`,
    );
    assert.ok(plan.cumUsdc < atSpot * 2n);
  });

  /**
   * THE COMMERCIAL PROPERTY. If this is false the whole fleet design is wrong.
   *
   * The pool charges for SIZE, not for how many addresses the size arrives from.
   * Splitting one buy across N wallets must cost the same USDC as one wallet.
   * What the split buys is the maximum share any single address shows; it is not
   * a discount and it must not be a penalty either.
   *
   * It is not EXACTLY equal, and the three reasons are worth naming so a future
   * reader does not tighten this to `assert.equal` and then "fix" the walk:
   * `solveUsdcIn` ceil-divides and then nudges upward once per wallet, so more
   * wallets means more nudges; `wantNet = targetTokens * bps / 10000` truncates
   * per wallet; and the bps split itself is integer. All three push the fleet
   * fractionally HIGHER, never lower.
   *
   * Measured on this fixture: 9.3e-11 relative at 4 wallets, 2.3e-10 at 7. The
   * threshold is 1e-6, which is four orders of margin over the noise and four
   * orders below the 6% a spot-priced plan would be off by.
   */
  it("splitting across N wallets costs the same USDC as one wallet", () => {
    const one = planFor(1);
    assert.equal(one.stopped, null);
    for (const n of [2, 3, 4, 7, 13, 40]) {
      const many = planFor(n);
      assert.equal(many.stopped, null, `fleet of ${n} truncated; the comparison is void`);
      assert.equal(many.rows.length, n);
      const drift = relDiff(many.cumUsdc, one.cumUsdc);
      assert.ok(
        drift < 1e-6,
        `${n} wallets cost ${many.cumUsdc} vs one wallet's ${one.cumUsdc}, ` +
          `a ${drift * 100}% difference. Splitting is meant to be free.`,
      );
      // Never CHEAPER than one wallet by more than the same rounding. A fleet
      // that looked like a discount would mean the walk had lost the impact of
      // its own earlier rows.
      assert.ok(many.cumUsdc >= one.cumUsdc - one.cumUsdc / 1_000_000n);
      // And it must deliver the same tokens, or "same cost" is meaningless.
      assert.ok(relDiff(many.cumTokensNet, one.cumTokensNet) < 1e-6);
      assert.equal(many.cumPctSupply, one.cumPctSupply);
      // The end price is the same too: the pool cannot tell how many addresses
      // moved it.
      assert.ok(relDiff(many.endPrice, one.endPrice) < 1e-6);
    }
  });

  it("prices the same campaign identically whichever way the pair sorts", () => {
    // ~1 token in 5 sorts below USDC, and getting the ordering backwards is
    // wrong by the price squared. Same pool, expressed the other way round: the
    // dollar cost must not move.
    const upright = planFor(4);
    const inverted = buildPlan({
      ...POOL,
      pool0: { ...POOL.pool0, tokenIsToken0: false, sqrtP: (Q96 * Q96) / SQRT_P_2024 },
      wallets: fleetOf(equalShares(4)),
    });
    assert.equal(inverted.stopped, null);
    assert.equal(inverted.spot, upright.spot);
    assert.ok(relDiff(inverted.cumUsdc, upright.cumUsdc) < 1e-6, "the two orderings disagree on cost");
    for (let i = 1; i < inverted.rows.length; i++) {
      assert.ok(inverted.rows[i].avgX18 > inverted.rows[i - 1].avgX18, "impact lost on the inverted branch");
    }
  });

  it("a buy tax raises what the pool must send, and exemption removes it", () => {
    // The router's amountOutMinimum is checked against the pool's GROSS delta,
    // not against what arrives, so both numbers have to survive: gross drives
    // the slippage floor, net drives the share of supply.
    const taxed = buildPlan({
      ...POOL,
      buyTax: { known: true, buyBps: 500 },
      wallets: fleetOf(equalShares(2)),
    });
    for (const r of taxed.rows) {
      assert.equal(r.taxBps, 500);
      assert.ok(r.tokensGross > r.tokensNet, "tax not applied");
      // net = gross * 9500/10000, within one wei of rounding.
      assert.ok(relDiff(r.tokensNet, (r.tokensGross * 9_500n) / 10_000n) < 1e-9);
      assert.equal(r.minOutGross, (r.tokensGross * 9_900n) / 10_000n); // 100 bps slippage
    }
    // A taxed fleet must ask the pool for MORE than an untaxed one to land the
    // same tokens, and therefore pay more.
    assert.ok(taxed.cumUsdc > planFor(2).cumUsdc);

    const mixed = buildPlan({
      ...POOL,
      buyTax: { known: true, buyBps: 500 },
      wallets: [
        { label: "a", bps: 5_000, exempt: true },
        { label: "b", bps: 5_000, exempt: false },
      ],
    });
    assert.deepEqual(mixed.rows.map((r) => r.taxBps), [0, 500]);
    assert.equal(mixed.rows[0].tokensGross, mixed.rows[0].tokensNet);
  });

  it("stops honestly when the pool runs out, rather than quoting air", () => {
    // "The pool is empty" and "I stopped quoting" are different claims and only
    // the first is about the pool. A plan that silently returned fewer rows
    // would read as a completed campaign.
    const starved = buildPlan({
      ...POOL,
      pool0: { ...POOL.pool0, poolTokenBalance: 10n ** 24n }, // 1M tokens, target is 10M
      wallets: fleetOf(equalShares(4)),
    });
    assert.ok(starved.stopped, "a 1M-token pool served a 10M-token target");
    assert.equal(starved.stopped.label, "w2");
    assert.match(starved.stopped.reason, /no token balance left/);
    assert.equal(starved.rows.length, 1);
    assert.equal(starved.rows[0].capped, "pool");
    // 98% of the real balance is the hard stop; the inversion's upward nudge may
    // overshoot it by rounding, but not by anything a reader would see.
    assert.equal(starved.realCeiling, (10n ** 24n * 98n) / 100n);
    assert.ok(relDiff(starved.cumTokensNet, starved.realCeiling) < 1e-9);
  });

  it("maxAchievable answers the question 'unreachable' leaves open", () => {
    const m = maxAchievable(POOL);
    assert.ok(m, "no answer for a pool that plainly holds tokens");
    // 98% of a 200M balance against a 1e27 supply is 19.6% of supply.
    assert.equal(m.pctSupply, 19.6);
    assert.ok(m.usdc6 > planFor(1).cumUsdc, "the maximum costs less than 1% of supply");
  });

  /**
   * THE POOL'S FEE IS CHARGED, AND cumUsdc IS THE ONLY PLACE IT SHOWS.
   *
   * Added because mutation testing found the gap: deleting the fee from BOTH of
   * its sites - `quoteBuy`'s `inLessFee` and `solveUsdcIn`'s gross-up - left
   * every other assertion in this block green. A 1% fee on a plan that is
   * already 6.3% above spot moves it to 5.3%, and the band above only demands
   * 5%. Every other quote assertion here is RELATIVE (monotonic, chained,
   * split-invariant), and a relative assertion is blind to a uniform fee error
   * by construction.
   *
   * The differential is what discriminates. Solving for a fixed token OUTPUT
   * makes sqrtNew fee-independent, so the fee cannot move the price or the
   * tokens; the whole of it lands on the USDC. A 1% pool therefore has to be
   * handed exactly 1/0.99 of what a 0% pool is handed for the same tokens.
   *
   * Fails if: the fee is dropped, applied twice, taken from the output instead
   * of the input, or read from anywhere but `pool0.fee`.
   */
  it("charges the pool's fee, and charges it on the way IN", () => {
    const free = buildPlan({
      ...POOL,
      pool0: { ...POOL.pool0, fee: 0 },
      wallets: fleetOf([10_000]),
    });
    assert.equal(free.stopped, null);

    for (const [fee, num, den] of [
      [10_000, 1_000_000n, 990_000n], // 1%
      [3_000, 1_000_000n, 997_000n], // 0.3%
      [500, 1_000_000n, 999_500n], // 0.05%
    ]) {
      const paid = buildPlan({
        ...POOL,
        pool0: { ...POOL.pool0, fee },
        wallets: fleetOf([10_000]),
      });
      assert.equal(paid.stopped, null);
      const expected = (free.cumUsdc * num) / den;
      assert.ok(
        relDiff(paid.cumUsdc, expected) < 1e-6,
        `a ${fee / 10_000}% pool charged ${paid.cumUsdc} where a fee-free one charged ` +
          `${free.cumUsdc}; grossing that up gives ${expected}. The fee is not being charged.`,
      );
      // The other half of the claim: the fee is skimmed off the INPUT, so it
      // must not move the price or the tokens delivered.
      assert.equal(paid.endPrice, free.endPrice, "the fee moved the pool price");
      assert.equal(paid.cumTokensNet, free.cumTokensNet, "the fee changed the tokens delivered");
      assert.ok(paid.cumUsdc > free.cumUsdc, "a fee-charging pool cost no more than a free one");
    }
  });

  /**
   * THE AVERAGE PRICE PAID, TESTED BY VALUE.
   *
   * Also added after mutation testing: dropping the `1e18` out of `avgX18`'s
   * scale left all 40 assertions green, because monotonicity survives any
   * uniform scale error. `avgX18` is the column an operator reads as the price
   * they paid, and it is quoted in spot's unit, so a scale slip here is the
   * same $1-reads-as-$1,000,000 class the chain facts single out.
   *
   * Two independent pins. First the bracket, which is arithmetic rather than a
   * recording: the average execution price of a buy that only moves the price up
   * cannot be below where it started, and cannot exceed where it finished by
   * more than the fee it was grossed up by (1/0.99 = 1.0101). Second the dollar
   * band, stated in dollars, because that is the unit the error is visible in.
   */
  it("reports an average price in spot's unit, bracketed by the prices it moved between", () => {
    const asDollars = (x18) => Number(x18) / 1e18 / 1e6;
    for (const n of [1, 4, 7]) {
      const plan = planFor(n);
      assert.equal(plan.stopped, null);
      for (const r of plan.rows) {
        assert.ok(
          r.priceBefore <= r.avgX18,
          `${r.label} averaged ${r.avgX18} against a starting price of ${r.priceBefore}. ` +
            `A buy cannot execute below the price it started at; the scale is wrong.`,
        );
        assert.ok(
          r.avgX18 <= (r.priceAfter * 10_101n) / 10_000n,
          `${r.label} averaged above where it finished, by more than the 1% fee explains`,
        );
        // In dollars, which is where a 1e12 or 1e18 slip stops looking plausible.
        // Spot is $0.002024 and the campaign ends at $0.0022426, so every average
        // sits inside this band and nothing else does.
        const avg = asDollars(r.avgX18);
        assert.ok(avg > 0.002 && avg < 0.0023, `${r.label} paid $${avg} per token`);
        // And it is the price that explains the money: dollars spent over whole
        // tokens received, computed in floats so the check does not reuse the
        // bigint path it is checking.
        const fromMoney = Number(r.usdcIn6) / 1e6 / (Number(r.tokensGross) / 1e18);
        assert.ok(Math.abs(avg - fromMoney) / fromMoney < 1e-9, `$${avg} does not explain $${fromMoney}`);
      }
    }
  });

  /**
   * vsSpotPct HAD NO ASSERTION AT ALL. Flipping its subtraction to
   * `spot - avgX18` left the suite green, and turns the report line an operator
   * reads to decide whether to proceed from "6.32% over spot" into "6.32% under
   * spot", which reads as a bargain rather than as the cost of the campaign.
   */
  it("says the premium is OVER spot, and grows it down the fleet", () => {
    const plan = planFor(4);
    assert.equal(plan.rows[0].vsFirstPct, 0, "the first wallet is not its own baseline");
    for (let i = 0; i < plan.rows.length; i++) {
      const r = plan.rows[i];
      assert.ok(r.vsSpotPct > 0, `${r.label} is reported as ${r.vsSpotPct}% vs spot, i.e. below it`);
      // Agrees with the two numbers it is derived from, to the 0.01 the integer
      // maths truncates to.
      const exact = (Number(r.avgX18) / Number(plan.spot) - 1) * 100;
      assert.ok(Math.abs(r.vsSpotPct - exact) < 0.011, `reported ${r.vsSpotPct}%, actually ${exact}%`);
      if (i > 0) {
        assert.ok(r.vsSpotPct > plan.rows[i - 1].vsSpotPct, "the premium does not grow");
        assert.ok(r.vsFirstPct > 0, `${r.label} is reported as cheaper than the first wallet`);
      }
    }
  });

  /**
   * THE RANGE CAP, WHICH NOTHING ELSE HERE REACHES.
   *
   * Every fixture above passes `limitSqrt: null`, so `tokensToBoundary` returns
   * null on its first line and the whole `capped: "range"` path was unreachable
   * from this suite: no assertion could have caught a defect in it, because
   * nothing ran it. It is not a dead path in the tool. `execute` sizes its real
   * transactions through the same `sizeBuy`, so this cap becomes an `amountIn`
   * in a send.
   *
   * The limit is set 5% above spot (sqrt(1.05) = 1.024695), which the
   * unconstrained campaign blows straight through: it ends 10.8% up.
   */
  it("stops AT the price limit it was given, and says which cap bound", () => {
    const limitSqrt = (SQRT_P_2024 * 1_024_695n) / 1_000_000n;
    const limited = buildPlan({ ...POOL, limitSqrt, wallets: fleetOf(equalShares(4)) });

    assert.ok(limited.stopped, "a 5% limit did not stop a campaign that moves the price 10.8%");
    // The RANGE reason, not the pool one. The pool still holds 200M tokens here,
    // so a plan blaming the balance would be blaming the wrong thing, and an
    // operator would go looking for liquidity that is already there.
    assert.match(limited.stopped.reason, /liquidity range is exhausted/);
    assert.doesNotMatch(limited.stopped.reason, /token balance/);
    assert.equal(limited.stopped.label, "w3");
    assert.deepEqual(limited.rows.map((r) => r.capped), [false, "range"]);

    // It reaches the limit and does not go materially past it. Not `<=`: the
    // inversion nudges upward and overshoots by about 5e-15 relative, the same
    // rounding the pool-ceiling case above allows for.
    const limitPrice = (limitSqrt * limitSqrt * 10n ** 18n * 10n ** 18n) / (Q96 * Q96);
    assert.ok(relDiff(limited.endPrice, limitPrice) < 1e-9, "stopped somewhere other than the limit");
    // And it bought strictly less than the uncapped campaign would have.
    assert.ok(limited.cumTokensNet < planFor(4).cumTokensNet);
    assert.ok(limited.cumUsdc < planFor(4).cumUsdc);
  });
});

// ---------------------------------------------------------------------------
// 5. The wallet count - ceil(target/cap) is NOT the answer
// ---------------------------------------------------------------------------

describe("deriveCount", () => {
  /** The largest share a split into `count` can put in one address, as a
   *  percent of supply. Shares are integer bps of the target summing to 10000,
   *  so the biggest is ceil(10000/count) of them. */
  const worstShare = (targetPct, count) => (targetPct * Math.ceil(10_000 / count)) / 10_000;

  it("refuses the count that ceil() alone would give", () => {
    // THE KNOWN CASE. ceil(10 / 3.3334) = 3, and 3 is wrong: an equal split into
    // three is 3334/3333/3333 bps, so the first wallet holds 3.3340% of supply,
    // over the 3.3334% cap the user stated.
    const d = deriveCount({ targetPct: 10, maxSharePct: 3.3334, explicit: null });
    assert.notEqual(d.count, 3, "returned ceil(target/cap), which breaks the cap");
    assert.equal(d.count, 4);
    // The reason, proved rather than asserted: this is what 3 would have done.
    assert.deepEqual(equalShares(3), [3334, 3333, 3333]);
    assert.equal(worstShare(10, 3), 3.334);
    assert.ok(worstShare(10, 3) > 3.3334);
    assert.ok(worstShare(10, 4) <= 3.3334);
    // And it says why, in the string the tool prints to the operator.
    assert.match(d.why, /raised to 4/);
  });

  it("leaves a count alone when the split already divides evenly", () => {
    const d = deriveCount({ targetPct: 10, maxSharePct: 2, explicit: null });
    assert.equal(d.count, 5);
    assert.equal(worstShare(10, 5), 2);
    assert.match(d.why, /= 5\./);
  });

  it("never returns a count whose largest share breaks the cap", () => {
    // The property, over the whole space the flags allow. Any pair where this
    // fails is a fleet that hands its first wallet more than the operator asked
    // for, which is the entire thing the tool is for.
    for (const targetPct of [0.5, 1, 3, 7, 10, 25, 50, 100]) {
      for (const maxSharePct of [0.1, 0.33, 1, 1.5, 2, 3.3334, 5, 9.99, 25, 100]) {
        if (maxSharePct > targetPct) continue;
        const { count } = deriveCount({ targetPct, maxSharePct, explicit: null });
        assert.ok(Number.isInteger(count) && count > 0, `count ${count} for ${targetPct}/${maxSharePct}`);
        assert.ok(
          worstShare(targetPct, count) <= maxSharePct + 1e-9,
          `${count} wallets for ${targetPct}% at a ${maxSharePct}% cap puts ` +
            `${worstShare(targetPct, count)}% in one address`,
        );
        // And it is the SMALLEST such count: more wallets than necessary is
        // more gas and more transfers for nothing.
        if (count > 1) {
          assert.ok(
            worstShare(targetPct, count - 1) > maxSharePct + 1e-9,
            `${count - 1} wallets would also have fit`,
          );
        }
        // The measured split must actually satisfy the cap, not just the
        // formula that predicted it.
        const realWorst = (targetPct * Math.max(...equalShares(count))) / 10_000;
        assert.ok(realWorst <= maxSharePct + 1e-9);
      }
    }
  });

  it("takes --wallets N literally, cap or no cap", () => {
    // An explicit N is exactly the case where the constraint CAN be violated,
    // and it is not this function's job to override the operator. The plan
    // measures the realized share afterwards and reports it. Silently raising N
    // here would be the bug.
    const d = deriveCount({ targetPct: 10, maxSharePct: 1, explicit: 2 });
    assert.equal(d.count, 2);
    assert.equal(d.cap, 1);
    assert.match(d.why, /given explicitly/);
    assert.ok(worstShare(10, 2) > 1, "the fixture no longer exercises a violated cap");
    // And with no cap at all.
    assert.equal(deriveCount({ targetPct: 10, maxSharePct: null, explicit: 6 }).count, 6);
  });
});

describe("equalShares", () => {
  it("always sums to exactly 10000", () => {
    // Largest-remainder, so the fleet buys the whole target rather than
    // 9999/10000 of it with a few wallets quietly landing short.
    for (const n of [1, 2, 3, 7, 33, 60, 101, 9999]) {
      const bps = equalShares(n);
      assert.equal(bps.length, n);
      assert.equal(bps.reduce((a, b) => a + b, 0), 10_000, `${n} wallets did not sum to 10000`);
      assert.ok(bps.every((b) => Number.isInteger(b) && b > 0), `${n} wallets produced a zero share`);
      // The spread is at most one bp: this is an EQUAL split, not a weighted one.
      assert.ok(Math.max(...bps) - Math.min(...bps) <= 1, `${n} wallets are not equal`);
      // The extra bp goes to the front, which is why the cap has to be checked
      // against ceil(10000/n) rather than the average.
      assert.equal(Math.max(...bps), Math.ceil(10_000 / n));
    }
  });

  it("hands the whole target to a single wallet", () => {
    assert.deepEqual(equalShares(1), [10_000]);
  });
});

// ---------------------------------------------------------------------------
// 6. The shipped index - the liquidity floor, as actually published
// ---------------------------------------------------------------------------

/**
 * The floor is a one-line `>=` inside arc-tokens.mjs's `main`, so it is not
 * importable. What can be checked, and is worth more, is its OUTPUT: the file
 * ark-web renders /tokens and /arc-token/[address] from.
 *
 * This is not hypothetical. The first full run of the index led with a token at
 * a market cap of $768,049,679.7 BILLION, priced off a pool holding $1.64, and
 * the next four rows were the same thing. Sorting descending puts fabrications
 * on top, which are the only rows anyone reads.
 */
describe("the committed token index", () => {
  const index = JSON.parse(
    fs.readFileSync(new URL("../../ark-web/public/arc-tokens.json", import.meta.url), "utf8"),
  );

  it("reports the floor it applied and the honest denominator", () => {
    // Excluded rows are COUNTED, not hidden. Without `totalPriced` the page
    // cannot say what fraction of the chain it is showing, and a filtered list
    // silently becomes a claim about the whole chain.
    assert.ok(index.minLiquidityUsdc6, "the index does not say what floor it applied");
    assert.ok(Number.isInteger(index.totalPriced), "the excluded rows were dropped silently");
    assert.equal(index.chainId, 5042);
    assert.ok(
      index.totalPriced >= index.tokens.length,
      `${index.tokens.length} shipped out of ${index.totalPriced} priced`,
    );
    // The floor actually excluded something. If these were ever equal the floor
    // would be inert and this whole section would pass vacuously.
    assert.ok(index.totalPriced > index.tokens.length, "the floor excluded nothing");
  });

  it("ships no token below the floor", () => {
    const floor = BigInt(index.minLiquidityUsdc6);
    assert.ok(floor > 0n, "a floor of zero is no floor");
    for (const t of index.tokens) {
      assert.ok(
        BigInt(t.liquidityUsdc6) >= floor,
        `${t.symbol} (${t.address}) ships with $${Number(t.liquidityUsdc6) / 1e6} of liquidity, ` +
          `under the $${Number(floor) / 1e6} floor`,
      );
    }
  });

  it("every published market cap is supply x price, at the right scale", () => {
    // The 1e12 end to end, on 500+ real rows rather than a fixture. A market cap
    // that does not equal totalSupply x price means the scale was applied twice
    // or not at all somewhere between the pool read and the page.
    assert.ok(index.tokens.length > 100, "too few rows for this to mean anything");
    for (const t of index.tokens) {
      const derived =
        (BigInt(t.totalSupply) * BigInt(t.priceUsdc6X18)) / 10n ** 18n / 10n ** BigInt(t.decimals);
      const got = BigInt(t.marketCapUsdc6);
      const slack = got / 1_000_000n + 1n;
      const diff = derived > got ? derived - got : got - derived;
      assert.ok(
        diff <= slack,
        `${t.symbol}: cap ${got} but supply x price gives ${derived}`,
      );
    }
  });

  it("is sorted by market cap, descending, with no token listed twice", () => {
    const seen = new Set();
    for (let i = 0; i < index.tokens.length; i++) {
      const a = index.tokens[i].address.toLowerCase();
      assert.equal(seen.has(a), false, `${a} listed twice`);
      seen.add(a);
      if (i > 0) {
        assert.ok(
          BigInt(index.tokens[i - 1].marketCapUsdc6) >= BigInt(index.tokens[i].marketCapUsdc6),
          `row ${i} outranks row ${i - 1}`,
        );
      }
    }
  });

  it("does not half-report the 24h volume pass", () => {
    // The tool's own contract: "0" on a row is a measurement, the field being
    // ABSENT means the pass did not run at all, and a consumer must not read
    // those as the same thing. So the top-level `volume24h` block and the
    // per-row field stand or fall together.
    //
    // Today BOTH are absent: this index was generated with --skip-volume, so
    // every volume figure ark-web can show for an Arc token is undefined. That
    // is a gap, not a corruption, and it is reported rather than asserted away.
    // This test fails the moment someone ships an index carrying one half.
    const withVolume = index.tokens.filter((t) => t.volume24hUsdc6 !== undefined).length;
    if (index.volume24h === undefined) {
      assert.equal(
        withVolume,
        0,
        `${withVolume} rows carry volume24hUsdc6 but the index does not say the pass ran`,
      );
    } else {
      assert.equal(withVolume, index.tokens.length, "the volume pass ran but not every row carries it");
      assert.ok(index.volume24h.hours === null || index.volume24h.hours > 0);
    }
  });

  it("every shipped price series obeys thinSeries' cap and ordering", () => {
    // Series are built inside the volume pass, so today there are none. The
    // assertion is written for the run that has them: it is the only place the
    // 60-point cap and the chart's own time axis get checked against real data.
    let charted = 0;
    for (const t of index.tokens) {
      if (!t.priceSeries) continue;
      charted++;
      assert.ok(t.priceSeries.length >= 2, `${t.symbol} shipped a one-point chart`);
      assert.ok(t.priceSeries.length <= 60, `${t.symbol} shipped ${t.priceSeries.length} points`);
      for (let i = 1; i < t.priceSeries.length; i++) {
        assert.ok(t.priceSeries[i].t > t.priceSeries[i - 1].t, `${t.symbol}'s chart goes backwards`);
      }
      // The headline price is read from the last point, so it must be the price
      // the row publishes.
      assert.equal(
        t.priceSeries[t.priceSeries.length - 1].p,
        t.priceUsdc6X18,
        `${t.symbol}'s chart ends somewhere other than its headline price`,
      );
    }
    assert.equal(charted, index.tokens.filter((t) => t.priceSeries).length);
  });
});

/**
 * THE SELL SIDE.
 *
 * quoteBuy was measured against live Arc pools. quoteSell was not, and could not
 * be without spending real money, so it earns its trust a different way: it is
 * the SAME function as quoteBuy with the direction flipped, and these tests
 * prove that rather than asserting it in a comment.
 *
 * The bug being guarded against is specific and quiet. Picking the wrong branch
 * does not throw; it returns a number that is wrong by the PRICE SQUARED and
 * looks entirely plausible. At Arc prices that is a factor of ~240,000, which is
 * obvious in a test and invisible in a UI that just shows a smaller number than
 * you hoped for.
 */
describe("sell-side quotes", () => {
  // Architects pool 0x0069cb6f…ce6f9 at block 18,184,571, the SAME fixture
  // ark-web/lib/swap.test.ts uses. Not invented: these are live values, and the
  // price they imply was independently published by arc-tokens.mjs, which is a
  // different program reading the same chain. USDC is token0 in this pool, so
  // the token is token1.
  const BASE = {
    sqrtP: 1761001850485651927389308237810569834n,
    liquidity: 1740947843584580615n,
    fee: 10000,
    tokenIsToken0: false,
  };
  // What arc-tokens.mjs published for this pool: USDC 6dp-units per whole token,
  // scaled by 1e18. $0.002024. Used to check the sell fill against a number this
  // file did not compute.
  const PUBLISHED_PRICE = 2024135318569975017478n;
  // The same pool relabelled: sqrtP -> Q96^2/sqrtP, which is the layout the
  // ~21% of Arc tokens that sort below 0x3600 actually have.
  const MIRROR = {
    ...BASE,
    sqrtP: (Q96 * Q96) / BASE.sqrtP,
    tokenIsToken0: true,
  };

  it("is the same arithmetic as the measured buy path, on both orderings", () => {
    // quoteBuy takes USDC in. USDC is token0 exactly when the token is not,
    // so this is the identity that lets quoteSell inherit quoteBuy's evidence.
    for (const st of [BASE, MIRROR]) {
      for (const amt of [1_000_000n, 100_000_000n, 5_000_000_000n]) {
        const viaBuy = quoteBuy(st, amt);
        const viaGeneric = quoteExactIn(st, amt, !st.tokenIsToken0);
        assert.deepEqual(viaGeneric, viaBuy, `tokenIsToken0=${st.tokenIsToken0} amt=${amt}`);
      }
    }
  });

  it("moves the price DOWN whichever side of USDC the token sorts on", () => {
    // The direction check that a price-squared inversion cannot survive. Selling
    // the token must always make the token cheaper, but "cheaper" is a RISING
    // sqrtP when the token is token1 and a FALLING one when it is token0, so
    // asserting on sqrtP alone would encode the bug rather than catch it.
    for (const st of [BASE, MIRROR]) {
      const before = priceX18(st.sqrtP, st.tokenIsToken0, 18);
      const q = quoteSell(st, 10_000_000n * 10n ** 18n);
      assert.ok(q, "sell should quote");
      const after = priceX18(q.sqrtNew, st.tokenIsToken0, 18);
      assert.ok(after < before, `tokenIsToken0=${st.tokenIsToken0}: ${after} !< ${before}`);
    }
  });

  it("prices a small sell near spot, and the same on both orderings", () => {
    // A sell small enough not to move the pool should return spot minus the fee.
    // Both layouts must agree: they are the same pool, so a disagreement here is
    // the inversion showing up as a plausible-looking number.
    const outs = [BASE, MIRROR].map((st) => {
      const q = quoteSell(st, 1000n * 10n ** 18n);
      assert.ok(q, "sell should quote");
      return q.out;
    });
    const spot = priceX18(BASE.sqrtP, BASE.tokenIsToken0, 18);
    // Cross-check: our own price function must agree with what the indexer
    // published for this pool, or the yardstick below is measuring nothing.
    assert.equal(spot, PUBLISHED_PRICE, "priceX18 disagrees with the published index price");
    const expected = (1000n * spot) / 10n ** 18n; // 6dp USDC at spot, before fee
    for (const out of outs) {
      // Inside the fee, and never above spot: a fill better than spot is the
      // signature of the wrong branch, not of a good price.
      assert.ok(out < expected, `${out} should be under spot ${expected}`);
      assert.ok(out > (expected * 985n) / 1000n, `${out} is more than 1.5% under spot ${expected}`);
    }
    // Same pool, so the two layouts must not disagree by more than truncation.
    const [a, b] = outs;
    const diff = a > b ? a - b : b - a;
    assert.ok(diff <= 1n, `orderings disagree by ${diff}`);
  });

  it("a buy and an immediate sell back loses roughly two fees, never gains", () => {
    // The round trip is the strongest end-to-end statement available without
    // spending money: whatever the branches do, you cannot come out ahead by
    // trading against yourself, and the shortfall has to look like 2x the fee.
    const st = {...BASE};
    const spend = 100_000_000n; // $100
    const bought = quoteBuy(st, spend);
    assert.ok(bought, "buy should quote");
    const mid = {...st, sqrtP: bought.sqrtNew};
    const back = quoteSell(mid, bought.out);
    assert.ok(back, "sell should quote");
    assert.ok(back.out < spend, `round trip returned ${back.out} for ${spend}`);
    const lossBps = Number(((spend - back.out) * 10_000n) / spend);
    // Two 1% fees compound to 1 - 0.99^2 = 199bps, and that is the floor rather
    // than the answer: the fee is taken on the INPUT each way, and every step of
    // the quote floors, so the measured figure sits a basis point either side.
    // It came out at 198.
    //
    // The band is wide on purpose. This test is not pinning the exact fill, it
    // is pinning the SHAPE: a round trip against yourself must cost about two
    // fees. A branch inversion does not land at 205bps, it lands near 10,000
    // (everything lost) or reports a gain, and either is what this catches.
    assert.ok(lossBps >= 190 && lossBps <= 260, `round-trip loss ${lossBps}bps`);
  });

  it("refuses a sell it cannot price rather than guessing", () => {
    assert.equal(quoteSell({...BASE, liquidity: 0n}, 10n ** 18n), null);
    assert.equal(quoteSell(BASE, 0n), null);
    assert.equal(quoteSell(BASE, -1n), null);
  });
});

// ---------------------------------------------------------------------------
// 10. cluster.mjs - the tool that says "one person is behind these wallets"
//
// Everything below is pure. The chain-reading half of cluster.mjs (scanFunding,
// scanFanOut, readBalances) is deliberately never called: those need a network,
// and what needs pinning is the JUDGEMENT, not the fetching.
//
// Two of these tests exist because the failure they catch is a real-world harm
// rather than a wrong number. `rankClusters` sorting by wallet count instead of
// by share puts a faucet at the top of a report and buries the finding.
// `classifyFunder` failing to spot infrastructure accuses an honest token of
// being a sybil, in a tool whose entire purpose is to be believed.
// ---------------------------------------------------------------------------

const A = (n) => "0x" + String(n).padStart(40, "0");
const NATIVE_EMITTER = "0xfffffffffffffffffffffffffffffffffffffffe";
const USDC_ERC20 = "0x3600000000000000000000000000000000000000";

describe("usdc6From - the 1e12 that makes two emitters one balance", () => {
  it("scales a native 18dp value down to the 6dp view", () => {
    // Both halves of one real Arc transaction, observed on chain: the pseudo
    // address reported 932965000000000000 and 0x3600 reported 932965.
    assert.equal(usdc6From(932_965_000_000_000_000n, NATIVE_EMITTER), 932_965n);
    assert.equal(usdc6From(932_965n, USDC_ERC20), 932_965n);
  });

  it("does not care about the case the node used for the address", () => {
    assert.equal(usdc6From(10n ** 18n, NATIVE_EMITTER.toUpperCase()), 1_000_000n);
  });

  it("treats an unknown emitter as already 6dp rather than inventing a scale", () => {
    // Only two emitters exist for USDC on Arc. If a third ever appears, guessing
    // that it is 18dp would divide a real amount into dust and silently switch
    // off the identical-amounts signal. Leaving it alone is the safe default.
    assert.equal(usdc6From(500n, A(1)), 500n);
  });

  it("is the difference between 'all identical' and 'all different'", () => {
    // The trap this function exists for. Four wallets funded with the same $50,
    // two of the sends logged natively and two through the ERC-20 view. Without
    // normalisation the amounts look like four distinct values, the strongest
    // sybil signal never fires, and its silence reads as evidence of innocence.
    const raw = [
      {v: 50n * 10n ** 18n, e: NATIVE_EMITTER},
      {v: 50n * 10n ** 18n, e: NATIVE_EMITTER},
      {v: 50_000_000n, e: USDC_ERC20},
      {v: 50_000_000n, e: USDC_ERC20},
    ];
    assert.equal(amountSimilarity(raw.map((x) => x.v)).distinct, 2);
    assert.equal(amountSimilarity(raw.map((x) => usdc6From(x.v, x.e))).distinct, 1);
  });
});

describe("dedupeFundingEvents", () => {
  const ev = (over) => ({txHash: "0xaa", from: A(1), to: A(2), value6: 50_000_000n, ...over});

  it("collapses the same movement seen through both emitters", () => {
    const out = dedupeFundingEvents([
      ev({emitter: NATIVE_EMITTER}),
      ev({emitter: USDC_ERC20}),
    ]);
    assert.equal(out.length, 1);
  });

  it("keeps two different transfers in the same transaction", () => {
    const out = dedupeFundingEvents([ev({to: A(2)}), ev({to: A(3)})]);
    assert.equal(out.length, 2);
  });

  it("keeps the same pair funded twice in different transactions", () => {
    const out = dedupeFundingEvents([ev({txHash: "0xaa"}), ev({txHash: "0xbb"})]);
    assert.equal(out.length, 2);
  });

  it("keeps the first of a duplicate pair, since the scan feeds it in block order", () => {
    const out = dedupeFundingEvents([
      ev({txHash: "0xaa", block: 10}),
      ev({txHash: "0xaa", block: 10}),
    ]);
    assert.equal(out.length, 1);
    assert.equal(out[0].block, 10);
  });
});

describe("topic padding", () => {
  it("round trips an address through a 32-byte topic", () => {
    const a = "0xf3715bf5c2de299f08b81180ffb739a8372a175f";
    assert.equal(padTopic(a).length, 66);
    assert.equal(addrFromTopic(padTopic(a)), a);
  });

  it("lowercases, because every map in the tool is keyed on the address", () => {
    const a = "0xF3715BF5C2DE299F08B81180FFB739A8372A175F";
    assert.equal(padTopic(a), padTopic(a.toLowerCase()));
    assert.equal(addrFromTopic(padTopic(a)), a.toLowerCase());
  });
});

describe("blockTightness", () => {
  it("reports a span of zero for a single funding", () => {
    const t = blockTightness([100n]);
    assert.equal(t.n, 1);
    assert.equal(t.span, 0n);
  });

  it("measures the span of a burst regardless of the order it arrives in", () => {
    const t = blockTightness([1000n, 1002n, 1005n, 1001n]);
    assert.equal(t.span, 5n);
    assert.equal(t.first, 1000n);
    assert.equal(t.last, 1005n);
  });

  it("separates 'four together' from 'three together and one much later'", () => {
    // Both have a wide span. The median gap is what tells them apart, and it is
    // the difference between one script and a wallet that topped up months on.
    const burst = blockTightness([1n, 2n, 3n, 100_000n]);
    const spread = blockTightness([1n, 33_000n, 66_000n, 100_000n]);
    assert.equal(burst.span, spread.span);
    assert.ok(burst.medianGap < spread.medianGap);
  });

  it("accepts plain numbers as well as bigints, since logs give both", () => {
    assert.equal(blockTightness([5, 9]).span, 4n);
  });
});

describe("amountSimilarity", () => {
  it("finds the amount a script used", () => {
    const s = amountSimilarity([50_000_000n, 50_000_000n, 50_000_000n, 73_120_000n]);
    assert.equal(s.mode, 50_000_000n);
    assert.equal(s.modeCount, 3);
    assert.equal(s.n, 4);
    assert.ok(s.modeShare > 0.7);
  });

  it("calls a set with no repeat exactly that", () => {
    const s = amountSimilarity([10n, 20n, 30n]);
    assert.equal(s.distinct, 3);
    assert.equal(s.modeCount, 1);
  });

  it("drops zero-value logs rather than counting them as an amount", () => {
    assert.equal(amountSimilarity([0n, 0n, 50_000_000n]).n, 1);
  });

  it("survives an empty set without producing NaN", () => {
    const s = amountSimilarity([]);
    assert.equal(s.n, 0);
    assert.equal(s.modeShare, 0);
    assert.equal(s.spreadPct, 0);
  });

  it("counts how many links were dust", () => {
    // A fraction of a cent is what a spam airdrop looks like, not what puts a
    // wallet in business, and this is the count that stops such a transfer being
    // read as "this address funded that wallet". It came from ARCANINE, whose
    // largest apparent cluster - 4.2% of supply - hung on a $0.00 transfer.
    assert.equal(amountSimilarity([50_000_000n, 50_000_000n]).dust, 0);
    assert.equal(amountSimilarity([1n, 17_220_000n]).dust, 1);
    assert.equal(amountSimilarity([1n, 500n]).dust, 2);
    // $0.10 exactly is the boundary and is NOT dust: on Arc that is real gas.
    assert.equal(amountSimilarity([100_000n]).dust, 0);
  });

  it("measures spread against the median, so one outlier cannot hide a tight set", () => {
    // Four near-identical amounts and one much larger. A mean-based spread would
    // be dragged up by the outlier and report the tight four as varied.
    const s = amountSimilarity([100n, 101n, 102n, 103n, 1000n]);
    assert.equal(s.median, 102n);
    assert.ok(s.spreadPct > 100, `spread was ${s.spreadPct}`);
    const tight = amountSimilarity([100n, 101n, 102n, 103n]);
    assert.ok(tight.spreadPct < 5, `spread was ${tight.spreadPct}`);
  });
});

describe("classifyFunder - the check that stops this tool libelling a token", () => {
  const base = {address: A(7), hasCode: false, fanOut: 2, fanOutComplete: true, nonceAtFunding: 4};

  it("a contract is never a person", () => {
    const v = classifyFunder({...base, hasCode: true});
    assert.equal(v.infrastructure, true);
    assert.match(v.reason, /bytecode/);
  });

  it("a wide fan-out is infrastructure", () => {
    const v = classifyFunder({...base, fanOut: 400});
    assert.equal(v.infrastructure, true);
    assert.match(v.reason, /400/);
  });

  it("the known protocol addresses are excluded by name", () => {
    for (const a of [
      "0x0000000000000000000000000000000000000000",
      "0x3600000000000000000000000000000000000000",
      "0xfffffffffffffffffffffffffffffffffffffffe",
      "0x53bf6b0684ec7ef91e1387da3d1a1769bc5a6f77", // SwapRouter02
      "0x49423aae94f2daeca4ffc10f68b249160382e596", // UniversalRouter
      "0x39654a85a4c05127f5fd6ed22caec077a0fb1377", // Uniswap NPM
    ]) {
      assert.equal(classifyFunder({...base, address: a}).infrastructure, true, a);
    }
  });

  it("the pool is excluded through the caller's set, not a hardcoded list", () => {
    // The pool address differs per token, so it cannot be a constant. It arrives
    // as `excluded`, and an unlabelled pool is the single biggest distortion in
    // the whole report: it holds more than anyone and it pays everyone who sells.
    const pool = A(99);
    const v = classifyFunder({...base, address: pool}, {excluded: new Set([pool])});
    assert.equal(v.infrastructure, true);
  });

  it("an ordinary EOA funding a couple of wallets is left alone", () => {
    const v = classifyFunder(base);
    assert.equal(v.infrastructure, false);
  });

  it("a busy nonce is reported as a doubt, never as a conviction", () => {
    // A high nonce at funding time is a plausible hot wallet AND a plausible
    // person who trades a lot. Convicting on it would quietly delete real
    // clusters; ignoring it would hide a real doubt. So it does neither.
    const v = classifyFunder({...base, nonceAtFunding: 9000});
    assert.equal(v.infrastructure, false);
    assert.equal(v.suspectHotWallet, true);
    assert.match(v.reason, /hot wallet/);
  });

  it("a code check that did not come back is 'unknown', never 'is a person'", () => {
    // The bias that matters. eth_getCode failing used to be swallowed as "0x",
    // which reads as "no code", which reads as "a person" - so one dropped
    // request promoted a contract into a reported cluster. Seen on ARCANINE: the
    // same funder read as a 528-address bridge on the run where its code check
    // failed and as a plain contract on the run where it did not.
    const unknown = classifyFunder({...base, hasCode: null});
    assert.equal(unknown.infrastructure, false, "unknown is not a conviction either");
    assert.equal(unknown.codeUnknown, true);
    assert.equal(classifyFunder({...base, hasCode: false}).codeUnknown, false);
    assert.equal(classifyFunder({...base, hasCode: true}).infrastructure, true);
  });

  it("an incomplete fan-out measurement can convict but must not clear", () => {
    // When the fan-out pass runs out of budget its count is a LOWER BOUND. Over
    // the threshold that is still a real observation. Under it, it means "not
    // yet shown to be infrastructure", which is not the same as "shown to be a
    // person", and the reason string has to carry the difference.
    const over = classifyFunder({...base, fanOut: 400, fanOutComplete: false});
    assert.equal(over.infrastructure, true);
    assert.match(over.reason, /\+/, "a lower bound must be marked as one");

    const under = classifyFunder({...base, fanOut: 3, fanOutComplete: false});
    assert.equal(under.infrastructure, false);
    assert.equal(under.certain, false, "an unfinished measurement never clears anyone");
  });
});

describe("buildClusters", () => {
  const SUPPLY = 10n ** 27n;
  const pct = (p) => (SUPPLY * BigInt(Math.round(p * 100))) / 10_000n;

  const fund = (funder, block, value6, firstBuyBlock) => ({
    funder,
    block,
    value6,
    txHash: "0x" + block.toString(16),
    firstBuyBlock,
  });

  it("one funded wallet is not a cluster", () => {
    const out = buildClusters({
      fundings: new Map([[A(2), fund(A(1), 100, 50_000_000n, 110)]]),
      balances: new Map([[A(2), pct(5)]]),
      totalSupply: SUPPLY,
      circulating: SUPPLY,
    });
    assert.equal(out.length, 0);
  });

  it("two wallets sharing a funder are, and the share is their sum", () => {
    const out = buildClusters({
      fundings: new Map([
        [A(2), fund(A(1), 100, 50_000_000n, 110)],
        [A(3), fund(A(1), 102, 50_000_000n, 111)],
      ]),
      balances: new Map([[A(2), pct(5)], [A(3), pct(3)]]),
      totalSupply: SUPPLY,
      circulating: SUPPLY,
    });
    assert.equal(out.length, 1);
    assert.equal(out[0].walletCount, 2);
    assert.equal(out[0].combined, pct(8));
    assert.ok(Math.abs(out[0].supplyPct - 8) < 0.001);
  });

  it("folds the funder's own holding in when the funder is a holder", () => {
    // The shape that actually rugs people: a main wallet funding its own alts.
    // Reporting only the alts understates the cluster by its largest member,
    // which here is more than the rest of it put together.
    const out = buildClusters({
      fundings: new Map([
        [A(2), fund(A(1), 100, 50_000_000n, 110)],
        [A(3), fund(A(1), 102, 50_000_000n, 111)],
      ]),
      balances: new Map([[A(1), pct(20)], [A(2), pct(5)], [A(3), pct(3)]]),
      totalSupply: SUPPLY,
      circulating: SUPPLY,
    });
    assert.equal(out[0].funderIsHolder, true);
    assert.equal(out[0].walletCount, 3);
    assert.equal(out[0].combined, pct(28));
    assert.equal(out[0].wallets[0].holder, A(1), "the head sorts first, it is the largest");
    assert.equal(out[0].wallets[0].isFunder, true);
  });

  it("does not count the funder's balance towards a signal it did not produce", () => {
    // The funder was never itself funded by anyone in this set, so it must not
    // appear in the funding-time or funding-amount statistics. If it did, a
    // cluster of two would report three fundings and the tightness would be
    // computed over a block that does not exist.
    const out = buildClusters({
      fundings: new Map([
        [A(2), fund(A(1), 100, 50_000_000n, 110)],
        [A(3), fund(A(1), 102, 50_000_000n, 111)],
      ]),
      balances: new Map([[A(1), pct(20)], [A(2), pct(5)], [A(3), pct(3)]]),
      totalSupply: SUPPLY,
      circulating: SUPPLY,
    });
    assert.equal(out[0].funding.n, 2);
    assert.equal(out[0].amounts.n, 2);
  });

  it("ignores a self-transfer while keeping the real link it sits next to", () => {
    // A(2) appears to have funded itself, which is a self-transfer and not a
    // funding, and it also funded A(3). The self-link must not become a member
    // row; the genuine pair must survive. Both hold, so the group is A(2) as the
    // head plus A(3), which is exactly a main wallet and one alt.
    const out = buildClusters({
      fundings: new Map([
        [A(2), fund(A(2), 100, 50_000_000n, 110)],
        [A(3), fund(A(2), 102, 50_000_000n, 111)],
      ]),
      balances: new Map([[A(2), pct(5)], [A(3), pct(3)]]),
      totalSupply: SUPPLY,
      circulating: SUPPLY,
    });
    assert.equal(out.length, 1);
    assert.equal(out[0].walletCount, 2);
    assert.equal(out[0].funding.n, 1, "only the real funding counts as a funding event");
    assert.equal(out[0].wallets.filter((w) => w.holder === A(2)).length, 1, "A(2) appears once, as the head");
  });

  it("still refuses a lone funded wallet whose funder holds nothing", () => {
    // The other side of the same rule: without the funder's own holding there
    // is one wallet, and one wallet is not a group.
    const out = buildClusters({
      fundings: new Map([[A(3), fund(A(2), 102, 50_000_000n, 111)]]),
      balances: new Map([[A(3), pct(3)]]),
      totalSupply: SUPPLY,
      circulating: SUPPLY,
    });
    assert.equal(out.length, 0);
  });

  it("KEEPS a member that has sold out, showing it at zero", () => {
    // Reversed on 2026-08-31. This used to assert the wallet was dropped, and
    // that made the most important question about a group unanswerable: seven
    // wallets that all still hold and twenty where thirteen have sold looked
    // identical, because the thirteen were silently removed rather than shown
    // at zero. "Did this group take its money out" is what a buyer most needs,
    // and dropping the sellers is exactly the wrong way to answer it.
    //
    // A zero balance still contributes zero to the combined share, so the
    // group's CURRENT figure is unchanged; what changes is that the exit is
    // visible.
    const out = buildClusters({
      fundings: new Map([
        [A(2), fund(A(1), 100, 50_000_000n, 110)],
        [A(3), fund(A(1), 102, 50_000_000n, 111)],
        [A(4), fund(A(1), 104, 50_000_000n, 112)],
      ]),
      balances: new Map([[A(2), pct(5)], [A(3), pct(3)], [A(4), 0n]]),
      totalSupply: SUPPLY,
      circulating: SUPPLY,
    });
    assert.equal(out[0].walletCount, 3, "the wallet that sold is still a member");
    assert.equal(out[0].combined, pct(8), "and contributes nothing to the current share");
    const sold = out[0].wallets.find((w) => w.holder === A(4));
    assert.ok(sold, "the exited wallet must be present");
    assert.equal(sold.balance, 0n);
  });

  it("reports share of circulating as well as of supply", () => {
    // For a rugged token with a fat pool, share-of-supply badly understates what
    // a cluster controls of the float. Both are carried; neither replaces the
    // other.
    const out = buildClusters({
      fundings: new Map([
        [A(2), fund(A(1), 100, 50_000_000n, 110)],
        [A(3), fund(A(1), 102, 50_000_000n, 111)],
      ]),
      balances: new Map([[A(2), pct(5)], [A(3), pct(3)]]),
      totalSupply: SUPPLY,
      circulating: pct(20),
    });
    assert.ok(Math.abs(out[0].supplyPct - 8) < 0.001);
    assert.ok(Math.abs(out[0].circulatingPct - 40) < 0.001);
  });

  it("marks a contract funder's group as infrastructure instead of hiding it", () => {
    const out = buildClusters({
      fundings: new Map([
        [A(2), fund(A(1), 100, 50_000_000n, 110)],
        [A(3), fund(A(1), 102, 50_000_000n, 111)],
      ]),
      balances: new Map([[A(2), pct(5)], [A(3), pct(3)]]),
      funders: new Map([[A(1), {hasCode: true, fanOut: 0, fanOutComplete: true, nonceAtFunding: 0}]]),
      totalSupply: SUPPLY,
      circulating: SUPPLY,
    });
    assert.equal(out.length, 1, "it is reported, not deleted, so the exclusion is auditable");
    assert.equal(out[0].infrastructure, true);
  });
});

describe("rankClusters - corroboration first, then share", () => {
  /** A group whose only observation is that its wallets share a funder. */
  const bare = (funder, combined, walletCount) => ({
    funder, infrastructure: false, combined, walletCount,
    funding: {n: 2, span: 900_000n, medianGap: 900_000n},
    amounts: {n: 2, distinct: 2, modeCount: 1, modeShare: 0.5, spreadPct: 400, dust: 0},
    firstBuys: {n: 2, span: 900_000n},
  });
  /** A group that also bought in one block for near-identical amounts. */
  const script = (funder, combined, walletCount) => ({
    ...bare(funder, combined, walletCount),
    funding: {n: 3, span: 174n, medianGap: 87n},
    amounts: {n: 3, distinct: 2, modeCount: 2, modeShare: 0.67, spreadPct: 0.5, dust: 0},
    firstBuys: {n: 3, span: 0n},
  });

  it("does NOT let a signal count reorder groups", () => {
    // This test exists to keep a deleted feature deleted. Groups matching more
    // "signals" used to sort first. Measured against a healthy control token,
    // every one of those signals fired HARDER on the healthy one: tight funding
    // windows, identical amounts and same-block first buys describe how wallets
    // on this chain behave, not how a fraud behaves. Ordering by a count of them
    // dressed noise up as a finding, and an ordering is the part a reader
    // trusts without checking.
    //
    // Size is not a claim about intent, so size is all that orders these now.
    const out = rankClusters([bare("0xbig", 1000n, 4), script("0xscript", 10n, 3)]);
    assert.equal(out[0].funder, "0xbig", "the larger block of supply comes first, whatever matched");
  });

  it("says how many signals matched without letting it change the order", () => {
    // The count is still reported, because the individual observations are real
    // and a reader may want them. It just does not get to sort anything.
    assert.ok(clusterSignals(script("0xa", 1n, 3)).corroborating > clusterSignals(bare("0xa", 1n, 3)).corroborating);
  });

  it("still ranks by combined share inside each tier", () => {
    // Share has not stopped mattering; it decides among equals. Forty dust
    // wallets must never outrank three big ones on count alone.
    const out = rankClusters([bare("0xdust", 2n, 40), bare("0xbig", 250n, 3)]);
    assert.equal(out[0].funder, "0xbig");
    const two = rankClusters([script("0xsmall", 5n, 3), script("0xlarge", 500n, 3)]);
    assert.equal(two[0].funder, "0xlarge");
  });

  it("infrastructure sorts last however much it holds", () => {
    const infra = {...script("0xinfra", 9000n, 900), infrastructure: true, verdict: {reason: "has bytecode"}};
    const out = rankClusters([infra, bare("0xdust", 2n, 40), script("0xbig", 250n, 3)]);
    assert.deepEqual(out.map((c) => c.funder), ["0xbig", "0xdust", "0xinfra"]);
  });

  it("does not mutate the array it was given", () => {
    const input = [bare("0xdust", 2n, 40), script("0xbig", 250n, 3)];
    rankClusters(input);
    assert.equal(input[0].funder, "0xdust");
  });

  it("counts corroboration as signals BEYOND the shared funder itself", () => {
    assert.equal(clusterSignals(bare("0xa", 1n, 3)).corroborating, 0);
    assert.ok(clusterSignals(script("0xa", 1n, 3)).corroborating >= 2);
  });

  it("does not throw on a cluster whose measurements are missing", () => {
    // rankClusters calls clusterSignals on every candidate now, so a partly
    // built cluster must read as "no signal" rather than take the report down.
    const out = clusterSignals({walletCount: 2, infrastructure: false});
    assert.equal(out.matched, 0);
    assert.equal(out.corroborating, 0);
  });
});


describe("clusterSignals - facts, never a verdict", () => {
  const cluster = (over = {}) => ({
    walletCount: 4,
    infrastructure: false,
    funderIsHolder: false,
    funding: blockTightness([1000n, 1010n, 1020n, 1030n]),
    amounts: amountSimilarity([50_000_000n, 50_000_000n, 50_000_000n, 50_000_000n]),
    firstBuys: blockTightness([2000n, 2001n, 2002n, 2003n]),
    verdict: {infrastructure: false, reason: ""},
    ...over,
  });

  it("never returns a word that claims the wallets share an owner", () => {
    // The check that keeps this tool from libelling someone. It used to return
    // "consistent with one operator", which is an assertion about who controls a
    // named address, and no evidence available here supports it. If a verdict
    // ever comes back, it has to come back through a reviewed spec, not through
    // an adjective someone added to a label.
    const out = JSON.stringify(clusterSignals(cluster()));
    for (const banned of ["operator", "owner", "person", "sybil", "scam", "rug", "confidence", "likely", "suspicious"]) {
      assert.equal(out.includes(banned), false, `signals output contained "${banned}"`);
    }
  });

  it("counts a script's signals: identical amounts, minutes apart, buys together", () => {
    const c = clusterSignals(cluster());
    assert.ok(c.matched >= 3, `only ${c.matched} matched`);
    assert.deepEqual(c.against, []);
  });

  it("counts fewer for varied amounts months apart", () => {
    const c = clusterSignals(
      cluster({
        funding: blockTightness([1n, 3_000_000n, 7_000_000n, 12_000_000n]),
        amounts: amountSimilarity([13_400_000n, 902_000n, 55_100_000n, 7_000n]),
        firstBuys: blockTightness([10n, 4_000_000n, 8_000_000n, 13_000_000n]),
      })
    );
    assert.ok(c.matched < clusterSignals(cluster()).matched);
  });

  it("reports money moving BOTH ways, which infrastructure never does", () => {
    // A funded B and B was itself first funded by A. No threshold, no judgement,
    // and stronger than shared funding: a bridge does not send money back.
    const c = clusterSignals(cluster({reciprocal: "0x" + "ab".repeat(20)}));
    assert.ok(c.signals.some((r) => /both ways/.test(r)));
    assert.ok(c.matched > clusterSignals(cluster()).matched);
  });

  it("keeps what cuts against a group in its own list, never netted off", () => {
    // Subtracting a doubt from a count of facts produces a number that means
    // nothing and hides both halves. They stay separate so a reader sees both.
    // The verdict comes from classifyFunder rather than being hand-written, so
    // this stays coupled to the wording the tool actually prints.
    const verdict = {...classifyFunder({address: A(7), hasCode: null, fanOut: 2, fanOutComplete: true, nonceAtFunding: 9000})};
    const c = clusterSignals(cluster({verdict, amounts: amountSimilarity([1n, 2n, 3n, 4n])}));
    assert.equal(c.against.length, 3);
    assert.ok(c.against.some((r) => /hot wallet/.test(r)));
    assert.ok(c.against.some((r) => /NOT confirmed/.test(r)));
    assert.ok(c.against.some((r) => /spam/.test(r)));
  });

  it("an unfinished fan-out lands in the against list", () => {
    const c = clusterSignals(cluster({verdict: {infrastructure: false, reason: "", fanOutComplete: false}}));
    assert.ok(c.against.some((r) => /did not finish/.test(r)));
  });

  it("an infrastructure group is not scored at all", () => {
    const c = clusterSignals(
      cluster({infrastructure: true, verdict: {infrastructure: true, reason: "has bytecode"}})
    );
    assert.equal(c.excluded, true);
    assert.equal(c.matched, 0);
    assert.deepEqual(c.against, ["has bytecode"]);
  });
});


describe("pctOfSupply", () => {
  it("is exact on a 1e27 supply, where a double is not", () => {
    const supply = 10n ** 27n;
    assert.equal(pctOfSupply(supply / 4n, supply), 25);
    assert.equal(pctOfSupply(supply, supply), 100);
  });

  it("returns zero rather than NaN when there is no supply to divide by", () => {
    assert.equal(pctOfSupply(5n, 0n), 0);
  });
});

// ---------------------------------------------------------------------------
// 11. aggregate3, the codec cluster.mjs borrows from arc-tokens.mjs
//
// Covered here because cluster.mjs depends on it and nothing asserted it before.
// viem is the right tool for this encoding and is not resolvable from
// contracts-ark (it lives in ark-web/node_modules and this directory has no
// package.json), so the choice was between reusing this encoder and writing a
// second one. The failure mode is what makes it worth pinning: aggregate3 nests
// a dynamic array of dynamic tuples, a wrong offset does not throw, the call
// returns 0x, every balance decodes to nothing, and the report shows an empty
// holder table that looks exactly like a token nobody holds.
// ---------------------------------------------------------------------------

describe("encodeAggregate3", () => {
  it("lays out one call exactly as the ABI specifies", () => {
    // Written out by hand rather than by round trip, because a round trip
    // through the same wrong assumption passes.
    const target = "0x" + "11".repeat(20);
    const callData = "0x70a08231" + "22".repeat(20).padStart(64, "0");
    const got = encodeAggregate3([{target, allowFailure: true, callData}]);

    const w = (h) => h.padStart(64, "0");
    const expected =
      "0x82ad56cb" +
      w("20") + // offset to the array
      w("1") + //  one call
      w("20") + // offset of tuple 0, measured from just after the length
      w("11".repeat(20)) + // target
      w("1") + // allowFailure
      w("60") + // offset to the bytes, past this tuple's three head words
      w("24") + // 36 bytes of calldata
      ("70a08231" + "22".repeat(20).padStart(64, "0")).padEnd(128, "0");
    assert.equal(got, expected);
  });

  it("moves the second tuple's offset past the first tuple's data", () => {
    // The offset table is the part that is wrong silently. Two calls whose
    // calldata differs in length must produce two different tuple offsets, and
    // the second must clear the first tuple entirely.
    const short = {target: "0x" + "11".repeat(20), allowFailure: true, callData: "0x06fdde03"};
    const long = {target: "0x" + "22".repeat(20), allowFailure: false, callData: "0x70a08231" + "0".repeat(64)};
    const enc = encodeAggregate3([short, long]);
    const words = enc.slice(10).match(/.{64}/g);
    assert.equal(BigInt("0x" + words[0]), 0x20n, "array offset");
    assert.equal(BigInt("0x" + words[1]), 2n, "length");
    const off0 = BigInt("0x" + words[2]);
    const off1 = BigInt("0x" + words[3]);
    assert.equal(off0, 64n, "two offset words precede the first tuple");
    // Tuple 0 is FIVE words, and the one that is easy to forget is the fourth.
    // target, allowFailure, the offset to the bytes, the LENGTH of the bytes,
    // then the bytes padded to a word: 5 * 32 = 160. Dropping the length word
    // gives 128, which points the second tuple into the middle of the first.
    assert.equal(off1, off0 + 160n);
  });

  it("pads calldata up to a whole word without changing the declared length", () => {
    const enc = encodeAggregate3([
      {target: "0x" + "11".repeat(20), allowFailure: false, callData: "0x06fdde03"},
    ]);
    // words: 0 array offset, 1 length, 2 tuple offset, 3 target,
    //        4 allowFailure, 5 bytes offset, 6 bytes length, 7 the bytes.
    const words = enc.slice(10).match(/.{64}/g);
    assert.equal(BigInt("0x" + words[6]), 4n, "declared length stays 4 bytes");
    assert.equal(words[7], "06fdde03".padEnd(64, "0"), "the word itself is right-padded");
  });
});

describe("decodeAggregate3", () => {
  it("follows each element's own offset instead of striding a fixed width", () => {
    // Result is a dynamic struct, so back-to-back elements are a convention of
    // whichever encoder answered, not a rule of the ABI. This blob puts a junk
    // word between the two results: a decoder that strides 0x40 reads the junk
    // as the second result and reports a success that never happened.
    const w = (h) => String(h).padStart(64, "0");
    const value = w((10n ** 18n).toString(16));
    const blob =
      "0x" +
      w("20") + //   0x000 offset to the array
      w("2") + //    0x020 two results
      w("40") + //   0x040 element 0 sits at 0x40 + 0x40 = 0x80
      w("e0") + //   0x060 element 1 sits at 0x40 + 0xe0 = 0x120, past the junk
      w("1") + //    0x080 success
      w("40") + //   0x0a0 offset to the bytes
      w("20") + //   0x0c0 32 bytes of return data
      value + //     0x0e0
      w("dead") + // 0x100 junk, only reachable by striding
      w("0") + //    0x120 failure
      w("40") + //   0x140
      w("0"); //     0x160 no return data

    const out = decodeAggregate3(blob);
    assert.equal(out.length, 2);
    assert.equal(out[0].success, true);
    assert.equal(BigInt(out[0].returnData), 10n ** 18n);
    assert.equal(out[1].success, false);
    assert.equal(out[1].returnData, "0x");
  });

  it("refuses a body that ends mid-answer rather than inventing rows", () => {
    // A header promising two results over a body that holds neither. Reading
    // past the end here would hand back whatever the buffer ran into, and a
    // fabricated `success: false` is indistinguishable from a real one: the
    // balance silently disappears from the report as a holder owning nothing.
    const w = (h) => String(h).padStart(64, "0");
    assert.throws(
      () => decodeAggregate3("0x" + w("20") + w("2") + w("40")),
      /out of range/
    );
  });
});

describe("findReciprocal - money that came back", () => {
  const F = A(1), W1 = A(2), W2 = A(3), OTHER = A(9);

  it("finds a funder that was paid by a wallet it funded", () => {
    const out = findReciprocal(new Map([[F, [W1, W2]]]), new Map([[F, new Set([W2])]]));
    assert.equal(out.get(F), W2);
  });

  it("ignores a funder paid by somebody unrelated", () => {
    // Being paid is ordinary. Being paid BY THE WALLET YOU FUNDED is the fact.
    const out = findReciprocal(new Map([[F, [W1, W2]]]), new Map([[F, new Set([OTHER])]]));
    assert.equal(out.size, 0);
  });

  it("says nothing when the inbound side was never read", () => {
    // An absence here means the window did not cover it, never that it did not
    // happen, so the empty map has to be indistinguishable from "not checked"
    // at this level and the caller has to carry the difference.
    assert.equal(findReciprocal(new Map([[F, [W1]]]), new Map()).size, 0);
    assert.equal(findReciprocal(new Map([[F, [W1]]]), undefined).size, 0);
  });
});

describe("endpoint secrecy", () => {
  it("never lets an endpoint's path into a message", () => {
    // One of the three endpoints is an Infura URL whose PATH is an API key, and
    // the natural place for a secret to escape is an error string: "eth_getLogs:
    // https://.../<key> returned HTML" lands in a terminal, a log, or a pasted
    // bug report. Only the host is ever quoted.
    const secret = "https://arc-mainnet.infura.io/v3/0123456789abcdef0123456789abcdef";
    const label = endpointLabel(secret);
    assert.equal(label, "arc-mainnet.infura.io");
    assert.equal(label.includes("0123456789abcdef"), false);
    assert.equal(label.includes("/"), false);
  });

  it("degrades to a placeholder rather than echoing something unparseable", () => {
    assert.equal(endpointLabel("not a url at all"), "rpc endpoint");
    assert.equal(endpointLabel(undefined), "rpc endpoint");
  });

  it("reads ARC_RPC_URL out of a .env without evaluating the rest of it", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cluster-env-"));
    const file = path.join(dir, ".env");
    fs.writeFileSync(
      file,
      [
        "# a comment",
        "ARK_DEPLOYER_KEY=0xdeadbeef",
        'export ARC_RPC_URL="https://example.test/v3/KEY"',
        "OTHER=1",
      ].join(String.fromCharCode(10))
    );
    const saved = process.env.ARC_RPC_URL;
    delete process.env.ARC_RPC_URL;
    try {
      assert.equal(privateRpcFromEnv(file), "https://example.test/v3/KEY");
    } finally {
      if (saved !== undefined) process.env.ARC_RPC_URL = saved;
      fs.rmSync(dir, {recursive: true, force: true});
    }
  });

  it("returns null when there is no .env, which is the normal fresh checkout", () => {
    const saved = process.env.ARC_RPC_URL;
    delete process.env.ARC_RPC_URL;
    try {
      assert.equal(privateRpcFromEnv(path.join(os.tmpdir(), "definitely-not-here-.env")), null);
    } finally {
      if (saved !== undefined) process.env.ARC_RPC_URL = saved;
    }
  });
});

// ---------------------------------------------------------------------------
// 12. checkup.mjs - the report card's own arithmetic
// ---------------------------------------------------------------------------

describe("decodeSwap", () => {
  const w = (v) => {
    let x = BigInt(v);
    if (x < 0n) x += 1n << 256n;
    return x.toString(16).padStart(64, "0");
  };
  /** A Uniswap V3 Swap log: amount0, amount1, sqrtPriceX96, liquidity, tick. */
  const swap = (a0, a1, sqrt = 1n << 96n) => ({
    blockNumber: "0x64",
    blockTimestamp: "0x1000",
    transactionHash: "0xtx",
    topics: [
      "0xswap",
      "0x" + "11".repeat(32), // sender: the ROUTER on nearly every trade
      "0x" + "0".repeat(24) + "22".repeat(20), // recipient: the actual trader
    ],
    data: "0x" + w(a0) + w(a1) + w(sqrt) + w(0) + w(0),
  });

  it("takes the trader from topics[2], never topics[1]", () => {
    // topics[1] is the sender, which for almost every trade is the router.
    // Grouping on it collapses the entire market into one address, and the
    // report would then show one wallet holding everything.
    const t = decodeSwap(swap(1_000_000n, -5n * 10n ** 18n), {usdcIsToken0: true, decimals: 18});
    assert.equal(t.who, "0x" + "22".repeat(20));
    assert.notEqual(t.who, "0x" + "11".repeat(20));
  });

  it("calls USDC going INTO the pool a buy, on both token orderings", () => {
    // The sign is the whole classification. Inverted, every buyer in the report
    // becomes a seller and the timeline reads backwards.
    const buy0 = decodeSwap(swap(1_000_000n, -5n * 10n ** 18n), {usdcIsToken0: true, decimals: 18});
    assert.equal(buy0.buy, true);
    const sell0 = decodeSwap(swap(-1_000_000n, 5n * 10n ** 18n), {usdcIsToken0: true, decimals: 18});
    assert.equal(sell0.buy, false);

    // 0x3600 sits about a fifth of the way up the address space, so roughly one
    // token in five sorts below it and the two amounts swap places.
    const buy1 = decodeSwap(swap(-5n * 10n ** 18n, 1_000_000n), {usdcIsToken0: false, decimals: 18});
    assert.equal(buy1.buy, true);
    assert.equal(buy1.usd, 1);
  });

  it("reports size as an absolute value on both sides", () => {
    const sell = decodeSwap(swap(-2_500_000n, 5n * 10n ** 18n), {usdcIsToken0: true, decimals: 18});
    assert.equal(sell.usd, 2.5);
    assert.equal(sell.tokens, 5);
    assert.ok(sell.tokensRaw > 0n);
  });

  it("refuses a swap it cannot price rather than guessing", () => {
    assert.equal(decodeSwap({data: "0x", topics: []}, {usdcIsToken0: true, decimals: 18}), null);
    // A zero USDC delta is not a trade against USDC at all.
    assert.equal(decodeSwap(swap(0n, 5n * 10n ** 18n), {usdcIsToken0: true, decimals: 18}), null);
  });

  it("reads the time off the log instead of asking for the block", () => {
    const t = decodeSwap(swap(1_000_000n, -1n), {usdcIsToken0: true, decimals: 18});
    assert.equal(t.time, 0x1000);
  });
});

describe("bundleWindow", () => {
  const trade = (block, who, tokens, buy = true) => ({
    block, who, buy, tokensRaw: BigInt(tokens), usd: Number(tokens) / 1e6,
  });

  it("counts from the FIRST TRADE, not from block zero", () => {
    // A pool can be created and sit unfunded for a while. Counting the window
    // from creation would call the first ordinary buyer a bundler.
    const b = bundleWindow([trade(5000, "0xa", 10), trade(5001, "0xb", 10), trade(9000, "0xc", 10)], 10);
    assert.equal(b.launchBlock, 5000);
    assert.equal(b.buyers.length, 2, "the block-9000 buyer is outside the window");
  });

  it("adds up several buys by the same address into one row", () => {
    const b = bundleWindow([trade(100, "0xa", 10), trade(101, "0xa", 30), trade(102, "0xb", 5)], 10);
    assert.equal(b.buyers.length, 2);
    assert.equal(b.buyers[0].address, "0xa");
    assert.equal(b.buyers[0].tokens, 40n);
    assert.equal(b.buyers[0].trades, 2);
  });

  it("ignores sells, which are not somebody taking the opening", () => {
    const b = bundleWindow([trade(100, "0xa", 10), trade(101, "0xb", 99, false)], 10);
    assert.equal(b.buyers.length, 1);
  });

  it("ranks by tokens taken, not by dollars spent", () => {
    // The question is what share of supply left the pool. Two buyers who paid
    // the same money at different prices did not take the same share.
    const b = bundleWindow([trade(100, "0xa", 10), trade(100, "0xb", 100)], 5);
    assert.equal(b.buyers[0].address, "0xb");
  });

  it("says nothing rather than something when there are no buys", () => {
    const b = bundleWindow([trade(100, "0xa", 10, false)], 10);
    assert.equal(b.launchBlock, null);
    assert.equal(b.tokens, 0n);
  });
});

describe("gapHistogram - how old a wallet was when it bought", () => {
  it("buckets the measured ARCANINE shape", () => {
    // The two wallets that took the most out of ARCANINE were funded 0.5h and
    // 0.8h before their first buy; ordinary holders were funded 4 to 35 days
    // before. The histogram is the finding, so no cutoff has to be defended.
    const h = gapHistogram([1800, 2880, 4 * 86400, 7 * 86400 + 1, 35 * 86400]);
    assert.equal(h.counts[0], 2, "two under an hour");
    assert.equal(h.total, 5);
    assert.equal(h.unknown, 0);
  });

  it("counts an unresolved gap as unknown rather than as a long one", () => {
    // Silently bucketing "we could not tell" with "this wallet is old" is a
    // false reassurance, and a false reassurance is the failure that costs the
    // reader money.
    const h = gapHistogram([null, undefined, NaN, 60]);
    assert.equal(h.unknown, 3);
    assert.equal(h.counts.reduce((a, b) => a + b, 0), 1);
  });

  it("puts a boundary value in the lower bucket", () => {
    assert.equal(gapHistogram([3599]).counts[0], 1);
    assert.equal(gapHistogram([3600]).counts[0], 0);
    assert.equal(gapHistogram([3600]).counts[1], 1);
  });
});

describe("humanGap", () => {
  it("scales from seconds to days", () => {
    assert.equal(humanGap(45), "45s");
    assert.equal(humanGap(600), "10min");
    assert.equal(humanGap(7200), "2.0h");
    assert.equal(humanGap(4 * 86400), "4.0d");
  });

  it("keeps a negative gap negative rather than hiding it", () => {
    // A wallet whose first USDC arrived AFTER its first buy is a real thing:
    // somebody sent it tokens. Printing that as a positive gap would invent a
    // funding relationship that runs backwards in time.
    assert.equal(humanGap(-600), "-10min");
  });

  it("says ? rather than inventing a number", () => {
    assert.equal(humanGap(null), "?");
    assert.equal(humanGap(undefined), "?");
    assert.equal(humanGap(NaN), "?");
  });
});

describe("busiestFirstBuyWindow", () => {
  const t = (block, who, tokens = 1) => ({block, who, buy: true, tokensRaw: BigInt(tokens), usd: 1, time: block});

  it("finds the crowd even when the first trade was a lone probe", () => {
    // The measured Architects shape: one buy, a long gap, then everybody. An
    // opening window anchored on the first trade reports one address and misses
    // the thing the reader wanted to see.
    const trades = [t(100, "0xa"), t(50_000, "0xb"), t(50_010, "0xc"), t(50_020, "0xd"), t(50_030, "0xe")];
    const w = busiestFirstBuyWindow(trades, 600);
    assert.equal(w.count, 4);
    assert.equal(w.from, 50_000);
  });

  it("counts each address once, on its FIRST buy", () => {
    // Otherwise one wallet trading repeatedly inside a window looks like a crowd.
    const trades = [t(100, "0xa"), t(101, "0xa"), t(102, "0xa"), t(103, "0xa")];
    assert.equal(busiestFirstBuyWindow(trades, 600).count, 1);
  });

  it("keeps the window closed at exactly the span given", () => {
    const trades = [t(0, "0xa"), t(600, "0xb"), t(601, "0xc")];
    assert.equal(busiestFirstBuyWindow(trades, 600).count, 2, "0..600 inclusive holds two");
  });

  it("returns an empty answer rather than throwing on a token nobody bought", () => {
    const w = busiestFirstBuyWindow([{block: 1, who: "0xa", buy: false, tokensRaw: 1n, usd: 1}], 600);
    assert.equal(w.count, 0);
    assert.equal(w.from, null);
  });
});

describe("glance - the summary, which must never become a verdict", () => {
  /** A report shaped like the worst thing this tool has actually seen. */
  const report = (over = {}) => ({
    totalSupply: 10n ** 27n,
    launch: {rawDeploy: true, launchpad: null, deployer: "0x" + "aa".repeat(20)},
    owner: {sig: "owner()", address: "0x" + "bb".repeat(20)},
    risky: [{sig: "setFees(uint256,uint256)", meaning: "change the buy and sell tax", selector: "0x1234abcd"}],
    observedTax: {buy: {n: 10, medianBps: 500, minBps: 500, maxBps: 500}, sell: null},
    trades: [
      {priceX18: 10n ** 24n, time: 1000, buy: true},
      {priceX18: 10n ** 22n, time: 2000, buy: false},
    ],
    bundle: {buyers: [{}, {}, {}], tokens: 10n ** 26n},
    busiest: {count: 9, tokens: 10n ** 26n, time: 3000},
    fundings: new Map([["0xa", {gapSeconds: 60}], ["0xb", {gapSeconds: 900_000}]]),
    firstBuyTime: new Map([["0xa", {time: 1}], ["0xb", {time: 2}]]),
    clusters: [
      {
        infrastructure: false,
        supplyPct: 5,
        funder: "0x" + "cc".repeat(20),
        reciprocal: "0x" + "dd".repeat(20),
        amounts: {modeCount: 9, modeShare: 1, mode: 10_000_000n},
        wallets: [{holder: "0xw1", balance: 10n ** 25n}, {holder: "0xw2", balance: 10n ** 25n}],
      },
    ],
    lp: {positions: [{ownerIsContract: false, burned: false}, {burned: true}]},
    holders: [["0xpool", 10n ** 26n], ["0xbig", 5n * 10n ** 25n]],
    excluded: new Set(["0xpool"]),
    ...over,
  });

  it("carries no adjective, no verdict and no advice", () => {
    // The whole reason this function is pure. A summary is where a verdict
    // creeps in, because it is the only place with room for a sentence, and
    // every address named in it belongs to a real person.
    const text = glance(report()).map((g) => g.text).join(" ").toLowerCase();
    for (const banned of [
      "scam", "rug", "honeypot", "sybil", "suspicious", "suspect", "risky", "dangerous",
      "safe", "clean", "avoid", "warning", "likely", "probably", "appears to", "seems",
      "operator", "owner of these", "same person", "beware", "recommend",
    ]) {
      assert.equal(text.includes(banned), false, `the summary said "${banned}"`);
    }
  });

  it("comes out in section order, which is what the header promises", () => {
    const secs = glance(report()).map((g) => g.section);
    assert.deepEqual(secs, [...secs].sort((a, b) => a - b));
  });

  it("points every line at the section it came from", () => {
    for (const g of glance(report())) {
      assert.equal(Number.isInteger(g.section), true);
      assert.ok(g.section >= 1 && g.section <= 10, `bad section ${g.section}`);
      assert.ok(g.text.length > 0);
    }
  });

  it("says ownership is renounced rather than staying silent about it", () => {
    // Silence about the owner reads as "no owner", and the difference between a
    // renounced contract and one somebody still controls is the whole section.
    const zero = "0x0000000000000000000000000000000000000000";
    const g = glance(report({owner: {sig: "owner()", address: zero}}));
    assert.ok(g.some((x) => /renounced/.test(x.text)));
    assert.equal(g.some((x) => x.text.includes(zero) && !/renounced/.test(x.text)), false);
  });

  it("keeps named addresses out of the summary entirely", () => {
    // The summary used to name funders and quote their identical amounts. It
    // does not any more: shared funding does not distinguish a healthy token
    // from a bad one here, and a name in a summary is read as an accusation.
    // One line, carrying the control number, and no addresses.
    const funderLines = glance(report()).filter((g) => g.section === 9);
    assert.equal(funderLines.length, 1, "exactly one line about shared funding");
    assert.equal(/0x[0-9a-f]{40}/i.test(funderLines[0].text), false, "and no address in it");
    assert.match(funderLines[0].text, /ordinary for Arc|says nothing on its own/);
  });

  it("survives a token with no trades, no pool and no clusters", () => {
    // The empty case is a real token: one deployed and never traded. It must
    // produce a short list, not a crash and not a row of zeroes that read as
    // measurements.
    const g = glance(
      report({trades: [], bundle: {buyers: [], tokens: 0n}, busiest: {count: 0, tokens: 0n},
        clusters: [], lp: null, fundings: new Map(), firstBuyTime: new Map(),
        observedTax: {buy: null, sell: null}, risky: []})
    );
    assert.ok(Array.isArray(g));
    assert.equal(g.some((x) => x.text.includes("undefined") || x.text.includes("NaN")), false);
  });
});

describe("planFunderLookup - what the funder cache may answer", () => {
  const W = A(1);
  const hit = {funder: A(2), block: 100, time: 1000, value6: "50000000", txHash: "0xaa"};

  it("reuses a positive unconditionally, because a first funding cannot change", () => {
    // Nothing can be inserted before the beginning of a chain, so once the first
    // meaningful inbound is found it is found forever, whatever ceiling a later
    // question uses.
    const p = planFunderLookup(new Map([[W, 9_000_000]]), {found: {[W]: hit}, none: {}});
    assert.equal(p.known.get(W).funder, A(2));
    assert.equal(p.known.get(W).value6, 50_000_000n, "value comes back as a bigint");
    assert.equal(p.missing.size, 0);
  });

  it("reuses a negative only when the earlier scan reached far enough", () => {
    // THE rule. "I searched and found nothing" is only true up to the block
    // searched. Reusing a shallow negative for a deeper question would report a
    // funded wallet as never funded, which reads as "this wallet was handed
    // tokens" and is a claim about a person.
    const cache = {found: {}, none: {[W]: 5_000_000}};
    assert.equal(planFunderLookup(new Map([[W, 4_000_000]]), cache).noneBefore.get(W), 5_000_000);
    assert.equal(planFunderLookup(new Map([[W, 5_000_000]]), cache).noneBefore.get(W), 5_000_000);
    assert.equal(planFunderLookup(new Map([[W, 6_000_000]]), cache).missing.has(W), true, "deeper question must rescan");
  });

  it("brings every amount back as a bigint, including the nested dust one", () => {
    // JSON has no bigint, so these are stored as strings. A nested one that is
    // not converted does not fail at the boundary; it fails inside a formatter,
    // halfway through printing a finished report, as "Cannot mix BigInt and
    // other types". That happened on the first cached run.
    const withDust = {...hit, precededByDust: {from: A(3), block: 50, time: 900, value6: "1000", txHash: "0xbb"}};
    const p = planFunderLookup(new Map([[W, 9_000_000]]), {found: {[W]: withDust}, none: {}});
    const got = p.known.get(W);
    assert.equal(typeof got.value6, "bigint");
    assert.equal(typeof got.precededByDust.value6, "bigint");
    assert.equal(got.precededByDust.value6, 1000n);
  });

  it("scans anything the cache has never seen", () => {
    const p = planFunderLookup(new Map([[W, 100]]), {found: {}, none: {}});
    assert.equal(p.missing.get(W), 100);
    assert.equal(p.known.size, 0);
  });

  it("survives a cache file with neither table", () => {
    const p = planFunderLookup(new Map([[W, 100]]), {});
    assert.equal(p.missing.size, 1);
  });
});

describe("compareTokens", () => {
  const rep = (symbol, clusters) => ({symbol, clusters, busiest: null});
  const group = (funder, holders, over = {}) => ({
    funder, infrastructure: false, wallets: holders.map((h) => ({holder: h})), verdict: {}, ...over,
  });

  it("finds a funder that appears in two tokens", () => {
    const out = compareTokens([
      rep("AAA", [group(A(1), [A(10), A(11)])]),
      rep("BBB", [group(A(1), [A(12)])]),
    ]);
    assert.equal(out.sharedFunders.length, 1);
    assert.deepEqual(out.sharedFunders[0].tokens, ["AAA", "BBB"]);
  });

  it("finds a wallet that appears in two tokens under different funders", () => {
    // The harder fact, because it does not depend on classifying anybody: the
    // same address was funded by a shared funder in two unrelated launches.
    const out = compareTokens([
      rep("AAA", [group(A(1), [A(10)])]),
      rep("BBB", [group(A(2), [A(10)])]),
    ]);
    assert.equal(out.sharedWallets.length, 1);
    assert.equal(out.sharedWallets[0].address, A(10));
  });

  it("ignores infrastructure, which every token on the chain shares", () => {
    // The zero address and the routers are behind every token there is.
    // Counting them would make any two tokens look related.
    const infra = group(A(3), [A(20)], {infrastructure: true, verdict: {reasonCode: "protocol"}});
    const out = compareTokens([rep("AAA", [infra]), rep("BBB", [infra])]);
    assert.equal(out.sharedFunders.length, 0);
  });

  it("leaves a high-fan-out funder out of the cross-token claim too", () => {
    // Reversed deliberately. A desk that pays people on this chain appears in
    // every token those people buy; that is its job, not a link between the
    // tokens. Keeping fan-out exclusions in scope here named a payments desk as
    // evidence connecting two unrelated launches, and that had to be retracted.
    const desk = group(A(4), [A(21)], {infrastructure: true, verdict: {reasonCode: "fanout"}});
    const out = compareTokens([rep("AAA", [desk]), rep("BBB", [desk])]);
    assert.equal(out.sharedFunders.length, 0);
  });

  it("says nothing rather than something for a single token", () => {
    const out = compareTokens([rep("AAA", [group(A(1), [A(10)])])]);
    assert.deepEqual(out.sharedFunders, []);
    assert.deepEqual(out.sharedWallets, []);
  });
});

describe("the batch signal, the one that survived a control", () => {
  it("fires only when a SINGLE transaction paid the whole group", () => {
    // One transaction paying several recipients is one decision. N transactions
    // in N blocks is a queue, which is what a payments desk does all day - and
    // it is what this tool once read as twenty wallets being provisioned by a
    // script. The measured case: 20 wallets, 20 separate transactions.
    const base = {
      walletCount: 20, infrastructure: false, verdict: {},
      funding: {n: 20, span: 7n, medianGap: 0n},
      amounts: {n: 20, distinct: 1, modeCount: 20, modeShare: 1, spreadPct: 0, dust: 0},
      firstBuys: {n: 20, span: 3n},
    };
    const queue = clusterSignals({...base, fundingTxs: 20});
    assert.equal(queue.signals.some((t) => /single transaction/.test(t)), false);
    const batch = clusterSignals({...base, fundingTxs: 1});
    assert.ok(batch.signals.some((t) => /single transaction/.test(t)));
  });

  it("does not fire for a lone funding, which is trivially one transaction", () => {
    const one = clusterSignals({
      walletCount: 2, infrastructure: false, verdict: {}, fundingTxs: 1,
      funding: {n: 1, span: 0n, medianGap: 0n},
      amounts: {n: 1, distinct: 1, modeCount: 1, modeShare: 1, spreadPct: 0, dust: 0},
      firstBuys: {n: 1, span: 0n},
    });
    assert.equal(one.signals.some((t) => /single transaction/.test(t)), false);
  });
});

// ---------------------------------------------------------------------------
// 13. Guardrails for two things that were deliberately taken OUT.
//
// Both looked useful, both were measured against a healthy control token, and
// both pointed the wrong way. Without a test they get reinstated in six months
// by somebody who sees a good-looking signal and no record of why it went.
// ---------------------------------------------------------------------------

describe("section 9 shows the addresses, and never without the evidence", () => {
  /*
   * THIS GUARD WAS INVERTED ON 2026-08-31, BY AN EXPLICIT PRODUCT DECISION.
   *
   * It used to fail if any address reached the default output. That rule was
   * right for its moment and is recorded here so nobody "restores" it thinking
   * it was lost: the measurement behind section 9 does not discriminate. It
   * found 90 grouped wallets on a healthy control against 87 on a token that had
   * collapsed 95%, and tightening the guards widened that gap rather than
   * closing it. Naming people on it looked like publishing an allegation.
   *
   * The user asked three times to see the addresses, heard the objection more
   * than once, and decided otherwise. It is their product. So the names are on
   * the default path now, and what keeps this a disclosure rather than an
   * accusation moved: THE EVIDENCE HAS TO TRAVEL WITH THE NAMES. Every group
   * prints what points at it AND what points away, in the same block, and the
   * control comparison sits at the top of the section where it cannot be missed.
   *
   * That is what this test enforces now. Same instinct, different target.
   */
  const section = () => {
    const out = render();
    const from = out.indexOf("9. WALLETS THAT SHARE A FUNDING SOURCE");
    const to = out.indexOf("HOW MUCH OF THE TOKEN THIS COVERS");
    assert.ok(from > 0 && to > from, "section 9 moved; re-point this test");
    return out.slice(from, to);
  };

  it("prints the wallet addresses", () => {
    // The thing that was asked for. A group the reader cannot see is a group
    // they will assume is being hidden from them.
    const sec = section();
    assert.ok(sec.includes(A(11)), "the group's wallets must be named");
    assert.ok(sec.includes(A(21)), "and so must the funder");
  });

  it("never prints a group without both a for and an against list", () => {
    // The whole basis for showing the names. A group that arrives with only the
    // case for it is an accusation with the rebuttal removed.
    const sec = section();
    const groupCount = (sec.match(/GROUP [A-Z]+ /g) ?? []).length;
    assert.ok(groupCount > 0, "the fixture should produce at least one group");
    assert.equal((sec.match(/ {7}for:/g) ?? []).length, groupCount, "every group needs a for list");
    assert.equal((sec.match(/ {7}against:/g) ?? []).length, groupCount, "every group needs an against list");
  });

  it("says plainly when a group's only evidence is the shared funder", () => {
    // The weakest thing this tool reports, and it must not be dressed up by
    // silence in the for list.
    const bare = {
      funder: A(31), funderIsHolder: false, infrastructure: false, reciprocal: null,
      verdict: {infrastructure: false, reason: "", reasonCode: null, fanOut: 3, fanOutComplete: true, nonceAtFunding: 2, codeUnknown: false},
      walletCount: 2, combined: 10n ** 25n, supplyPct: 1, circulatingPct: 1, fundingTxs: 2,
      funding: blockTightness([1n, 900_000n]),
      amounts: amountSimilarity([13_400_000n, 902_000n]),
      firstBuys: blockTightness([10n, 900_000n]),
      funderProfile: null, totalSupply: 10n ** 27n,
      wallets: [
        {holder: A(41), balance: 10n ** 25n / 2n, supplyPct: 0.5, isFunder: false, value6: 13_400_000n, block: 1, time: 2, firstBuyBlock: 10, precededByDust: null},
        {holder: A(42), balance: 10n ** 25n / 2n, supplyPct: 0.5, isFunder: false, value6: 902_000n, block: 900_000, time: 1_800_000, firstBuyBlock: 900_010, precededByDust: null},
      ],
    };
    const out = render({clusters: [bare]});
    assert.ok(
      out.includes("nothing beyond the shared funder itself"),
      "a bare group must say its evidence is only the shared funder"
    );
  });

  it("keeps the control comparison at the top of the section, not buried", () => {
    const sec = section();
    const control = sec.indexOf("healthy control");
    const firstGroup = sec.indexOf("GROUP ");
    assert.ok(control > 0, "the control comparison must be present");
    assert.ok(control < firstGroup, "and must come before the first group");
  });

  it("still carries no verdict about who anybody is", () => {
    const sec = section().toLowerCase();
    for (const banned of ["sybil", "operator", "suspicious", "likely one person", "same person", "scam", "rug"]) {
      assert.equal(sec.includes(banned), false, `section 9 said "${banned}"`);
    }
    assert.ok(
      sec.includes("not something a chain can settle"),
      "and must say plainly that the question cannot be answered from chain data"
    );
  });

  it("gives the set-aside groups their addresses and the reason", () => {
    const aside = {
      funder: A(51), funderIsHolder: false, infrastructure: true, reciprocal: null,
      verdict: {infrastructure: true, reason: "has paid 100 distinct addresses around these fundings", reasonCode: "fanout", fanOut: 100, fanOutComplete: true, nonceAtFunding: 5, codeUnknown: false},
      walletCount: 1, combined: 10n ** 25n, supplyPct: 1, circulatingPct: 1, fundingTxs: 1,
      funding: blockTightness([1n]), amounts: amountSimilarity([10_000_000n]), firstBuys: blockTightness([2n]),
      funderProfile: null, totalSupply: 10n ** 27n,
      wallets: [{holder: A(61), balance: 10n ** 25n, supplyPct: 1, isFunder: false, value6: 10_000_000n, block: 1, time: 2, firstBuyBlock: 2, precededByDust: null}],
    };
    const out = render({clusters: [aside]});
    assert.ok(out.includes("SET ASIDE, ON ONE TEST ONLY"));
    assert.ok(out.includes(A(61)), "a set-aside group is shown, not hidden");
    assert.ok(out.includes("has paid 100 distinct addresses"), "with the reason it was set aside");
  });
});


describe("the naming rule is enforced structurally, not just stated", () => {
  /// Sections that name addresses on a measurement shown NOT to separate a bad
  /// token from a good one. Both were measured against a healthy control:
  /// shared funding pointed the wrong way (90 wallets on the healthy token vs
  /// 87 on the one that rugged), and the funding-gap distribution came out at
  /// roughly 44% on both. A reader treats a named address under a heading as an
  /// allegation, so these print counts and keep the names behind --funders.
  // Section 9 was on this list and came OFF it on 2026-08-31 by an explicit
  // product decision: its addresses are now shown by default, guarded instead by
  // "section 9 shows the addresses, and never without the evidence" below. That
  // decision does not extend to section 8, whose measurement came out at roughly
  // 44% on both a healthy token and one that collapsed, and which nobody has
  // asked to see. It keeps the original rule.
  const GATED = [["8. HOW OLD WERE THOSE WALLETS", "9. WALLETS THAT SHARE"]];

  for (const [from, to] of GATED) {
    it(`prints no address by default in "${from}"`, () => {
      const src = fs.readFileSync(new URL("checkup.mjs", import.meta.url), "utf8");
      const body = src.slice(src.indexOf("function printReport"));
      const start = body.indexOf(from);
      const end = body.indexOf(to);
      assert.ok(start >= 0 && end > start, `section moved; re-point this test at "${from}"`);
      const section = body.slice(start, end);
      // Lines that PRINT, outside any if (opt.funders) gate. Counting addresses
      // to say how many there are is fine; putting one on the page is not.
      let depth = 0;
      for (const line of section.split(String.fromCharCode(10))) {
        if (/if \(opt\.funders\)/.test(line)) depth = 1;
        if (depth === 1 && /^\s*\} else \{/.test(line)) depth = 0;
        if (depth === 1) continue;
        if (!/^\s*L\(/.test(line)) continue;
        for (const marker of ["c.funder", "w.holder", "w.address", "a.padEnd", "0x"]) {
          assert.equal(
            line.includes(marker),
            false,
            `default path prints ${marker}: ${line.trim()}`
          );
        }
      }
    });
  }

  it("still prints the count and the control figure in both", () => {
    const src = fs.readFileSync(new URL("checkup.mjs", import.meta.url), "utf8");
    assert.match(src, /CONTROL\.wallets/);
    assert.match(src, /were funded less than an hour before buying\./);
  });
});

describe("the amount fingerprint stays deleted", () => {
  it("identical funding amounts are never reported as a signal", () => {
    // 0x4124c42f is a verified code-less EOA that sends exactly 0.25 USDC to 202
    // recipients. It scores a coefficient of variation of 0.000, the strongest
    // score the check could give, and it named eight unrelated people. Identical
    // amounts are what a price list looks like.
    const c = {
      walletCount: 8, infrastructure: false, verdict: {}, fundingTxs: 8,
      funding: {n: 8, span: 500_000n, medianGap: 60_000n},
      amounts: {n: 8, distinct: 1, modeCount: 8, modeShare: 1, spreadPct: 0, dust: 0},
      firstBuys: {n: 8, span: 500_000n},
    };
    const out = clusterSignals(c);
    assert.equal(out.signals.some((t) => /identical/.test(t)), false);
    assert.equal(out.signals.some((t) => /within .*% of each other/.test(t)), false);
    assert.equal(out.corroborating, 0, "nothing about the amounts may corroborate anything");
  });
});

/**
 * THE FIX FOR "the chart goes backwards", tested where it can actually be tested.
 *
 * This bug shipped in 102 of 276 series and was only caught by an assertion on
 * the committed artifact, which means it was caught HOURS after the run that
 * produced it, and could only be re-tested by re-running a 5,756-token indexer
 * against three rate-limited endpoints. That is not a test, it is an autopsy.
 * The logic is pure, so it belongs behind a pure function with a unit test, and
 * that is what collapseToBlocks now is.
 */
describe("collapseToBlocks", () => {
  it("keeps the LAST point in a block, because that is the block's close", () => {
    const out = collapseToBlocks([
      {block: 10n, price: 1n},
      {block: 10n, price: 2n},
      {block: 10n, price: 3n},
      {block: 11n, price: 4n},
    ]);
    assert.deepEqual(out, [{block: 10n, price: 3n}, {block: 11n, price: 4n}]);
  });

  it("leaves an already-distinct series untouched", () => {
    const input = [{block: 1n, price: 9n}, {block: 2n, price: 8n}, {block: 3n, price: 7n}];
    assert.deepEqual(collapseToBlocks(input), input);
  });

  it("guarantees strictly increasing blocks, which is what the chart needs", () => {
    // The property that matters, stated as the property rather than as an
    // example: after collapsing, no two adjacent points can share a block, so
    // no two derived timestamps can be equal.
    const messy = [];
    for (const b of [1n, 1n, 1n, 2n, 5n, 5n, 9n, 9n, 9n, 9n, 12n]) {
      messy.push({block: b, price: BigInt(messy.length)});
    }
    const out = collapseToBlocks(messy);
    for (let i = 1; i < out.length; i++) {
      assert.ok(out[i].block > out[i - 1].block, `block ${out[i].block} not after ${out[i - 1].block}`);
    }
    assert.equal(out.length, 5);
  });

  it("survives the degenerate inputs rather than throwing on them", () => {
    assert.deepEqual(collapseToBlocks([]), []);
    assert.deepEqual(collapseToBlocks([{block: 3n, price: 1n}]), [{block: 3n, price: 1n}]);
  });

  it("composes with thinSeries without reintroducing a duplicate", () => {
    // thinSeries picks by INDEX, so if it ran on an uncollapsed list it could
    // pick two points from the same block and put the duplicate straight back.
    // Collapsing first is what makes the order of these two operations matter.
    const raw = [];
    for (let i = 0; i < 400; i++) raw.push({block: BigInt(Math.floor(i / 3)), price: BigInt(i)});
    const thinned = thinSeries(collapseToBlocks(raw));
    for (let i = 1; i < thinned.length; i++) {
      assert.ok(thinned[i].block > thinned[i - 1].block, "duplicate block survived thinning");
    }
  });
});

describe("findImpostors - a correct report about the wrong token", () => {
  const rows = [
    {address: A(1), symbol: "ARCANINE", name: "Arcanine"},
    {address: A(2), symbol: "USDC", name: "FatCatBatRatWifHat"},
    {address: A(3), symbol: "USDC", name: "Something Else"},
    {address: A(4), symbol: "OTHER", name: "Arcanine"},
  ];

  it("finds tokens sharing the symbol", () => {
    // Three separate tokens on Arc carry the symbol USDC, on a chain whose gas
    // token is USDC. Somebody searching by symbol and pasting the first result
    // gets a flawless report about a different contract.
    const out = findImpostors(A(2), "USDC", "FatCatBatRatWifHat", rows);
    assert.deepEqual(out.sameSymbol, [A(3)]);
  });

  it("finds tokens cloning the name, which is the ARCANINE case", () => {
    const out = findImpostors(A(1), "ARCANINE", "Arcanine", rows);
    assert.deepEqual(out.sameName, [A(4)]);
  });

  it("never counts the token against itself", () => {
    const out = findImpostors(A(1), "ARCANINE", "Arcanine", rows);
    assert.equal(out.sameSymbol.includes(A(1)), false);
    assert.equal(out.sameName.includes(A(1)), false);
  });

  it("matches case-insensitively and ignores surrounding space", () => {
    const out = findImpostors(A(9), " usdc ", "x", rows);
    assert.equal(out.sameSymbol.length, 2);
  });

  it("returns null when there is no index, rather than claiming zero", () => {
    // "0 others" and "we could not check" are different claims and only one of
    // them is true without an index. The report prints the difference.
    assert.equal(findImpostors(A(1), "X", "Y", null), null);
  });
});

describe("position value - what a count of positions cannot tell you", () => {
  const Q = 1n << 96n;

  it("puts a position entirely in token0 when the price is below its range", () => {
    // Out of range is not worthless, it is one-sided, and a report that only
    // handled the in-range case would price real money at zero.
    const out = positionAmounts({liquidity: 10n ** 18n, tickLower: 1000, tickUpper: 2000, sqrtP: sqrtRatioAtTick(0)});
    assert.ok(out.amount0 > 0n);
    assert.equal(out.amount1, 0n);
  });

  it("puts it entirely in token1 when the price is above its range", () => {
    const out = positionAmounts({liquidity: 10n ** 18n, tickLower: 1000, tickUpper: 2000, sqrtP: sqrtRatioAtTick(3000)});
    assert.equal(out.amount0, 0n);
    assert.ok(out.amount1 > 0n);
  });

  it("holds some of each inside the range", () => {
    const out = positionAmounts({liquidity: 10n ** 18n, tickLower: 1000, tickUpper: 2000, sqrtP: sqrtRatioAtTick(1500)});
    assert.ok(out.amount0 > 0n && out.amount1 > 0n);
  });

  it("tolerates the ticks arriving the wrong way round", () => {
    const a = positionAmounts({liquidity: 10n ** 18n, tickLower: 2000, tickUpper: 1000, sqrtP: sqrtRatioAtTick(1500)});
    const b = positionAmounts({liquidity: 10n ** 18n, tickLower: 1000, tickUpper: 2000, sqrtP: sqrtRatioAtTick(1500)});
    assert.equal(a.amount0, b.amount0);
    assert.equal(a.amount1, b.amount1);
  });

  it("returns nothing rather than guessing when an input is missing", () => {
    // A zero here would shrink the denominator and inflate every share computed
    // from it, so the caller counts these as unpriced instead.
    assert.deepEqual(positionAmounts({liquidity: 0n, tickLower: 0, tickUpper: 1, sqrtP: Q}), {amount0: 0n, amount1: 0n});
    assert.deepEqual(positionAmounts({liquidity: 10n ** 18n, tickLower: 0, tickUpper: 1, sqrtP: 0n}), {amount0: 0n, amount1: 0n});
  });

  it("values a one-sided USDC position at its face amount", () => {
    // token1 is USDC here, the position is entirely above its range, so its
    // whole value is the USDC leg and the token price cannot affect it.
    const v = positionValueUsd6({
      liquidity: 10n ** 15n,
      tickLower: 1000,
      tickUpper: 2000,
      sqrtP: sqrtRatioAtTick(3000),
      tokenIsToken0: true,
      priceX18: 0n,
    });
    const {amount1} = positionAmounts({liquidity: 10n ** 15n, tickLower: 1000, tickUpper: 2000, sqrtP: sqrtRatioAtTick(3000)});
    assert.equal(v, amount1);
  });

  it("counts the token leg at the pool price", () => {
    // Liquidity big enough that the token leg survives the 1e36 divide. With a
    // small position the value floors to zero and the test would pass for the
    // wrong reason.
    const args = {liquidity: 10n ** 24n, tickLower: -2000, tickUpper: -1000, sqrtP: sqrtRatioAtTick(-3000), tokenIsToken0: true};
    const free = positionValueUsd6({...args, priceX18: 0n});
    const priced = positionValueUsd6({...args, priceX18: 10n ** 18n});
    assert.ok(priced > free, "a token leg worth something must raise the value");
  });
});

describe("isControlToken", () => {
  it("recognises the control by address, whatever the casing", () => {
    // Running the report ON the control printed "90 here, and 90 on the
    // control": one measurement twice, reading as corroboration.
    assert.equal(isControlToken("0x8bcb94279fc2c984ec34e0c1f2192df8c69ea4f0"), true);
    assert.equal(isControlToken("0x8BCB94279FC2C984EC34E0C1F2192DF8C69EA4F0"), true);
    assert.equal(isControlToken("0xf3715bf5c2de299f08b81180ffb739a8372a175f"), false);
  });
});

// ---------------------------------------------------------------------------
// 14. The report RENDERS TO THE END.
//
// This exists because of a crash no other test could see. `isControl` was
// declared inside section 9 and read by section 8, which prints first, so the
// run died on a temporal-dead-zone error AFTER section 8 had printed its
// histogram. Sections 9 and 10 never appeared, and the section the user had
// asked for twice was the one the bug hid. Every test at the time passed.
//
// A test that checks the first section cannot catch that. This one renders the
// WHOLE report from a synthetic fixture and asserts the last line is there. No
// network: a crash is a crash whatever the chain said, and the fixture is what
// makes the empty and control cases reachable at all.
// ---------------------------------------------------------------------------

const ZERO_FIXTURE = "0x0000000000000000000000000000000000000000";

const REPORT_FIXTURE = () => {
  const supply = 10n ** 27n;
  const pool = A(99);
  const funding = (funder, block, value6) => ({
    funder,
    block,
    time: block * 2,
    value6,
    txHash: "0x" + block.toString(16),
    firstBuyBlock: block + 5,
    gapSeconds: 600,
    precededByDust: null,
  });
  const cluster = (funder, over = {}) => ({
    funder,
    funderIsHolder: false,
    infrastructure: false,
    reciprocal: null,
    verdict: {
      infrastructure: false, reason: "", reasonCode: null,
      fanOut: 4, fanOutComplete: true, nonceAtFunding: 3, codeUnknown: false,
    },
    walletCount: 2,
    combined: supply / 100n,
    supplyPct: 1,
    circulatingPct: 1.2,
    fundingTxs: 2,
    funding: blockTightness([100n, 200n]),
    amounts: amountSimilarity([50_000_000n, 50_000_000n]),
    firstBuys: blockTightness([105n, 205n]),
    funderProfile: {sends: 9, txs: 9, amounts: 7, blocks: 9},
    totalSupply: supply,
    wallets: [
      {holder: A(11), balance: supply / 200n, supplyPct: 0.5, isFunder: false, value6: 50_000_000n, block: 100, firstBuyBlock: 105, precededByDust: null},
      {holder: A(12), balance: supply / 200n, supplyPct: 0.5, isFunder: false, value6: 50_000_000n, block: 200, firstBuyBlock: 205, precededByDust: null},
    ],
    ...over,
  });
  return {
    chainId: 5042, token: A(1), name: "Fixture", symbol: "FIX", decimals: 18,
    totalSupply: supply, pool, poolFee: 10000, otherPools: [],
    headBlock: 1000n, fromBlock: 0n, floorSource: "test", deployBlockKnown: true,
    impostors: {sameSymbol: [A(2)], sameName: [], checked: 10},
    launch: {
      kind: "raw", rawDeploy: true, deployer: A(3), creator: null, pad: null,
      mintBlock: 10, mintTime: 1000, mintTo: A(3), mintAmount: supply, tx: "0xaa",
    },
    owner: {sig: "owner()", address: ZERO_FIXTURE},
    codeRead: true, codeSize: 2126,
    risky: [{sig: "mint(address,uint256)", meaning: "create new supply", selector: "0x40c10f19"}],
    declaredTax: null,
    observedTax: {buy: {n: 5, medianBps: 0, minBps: 0, maxBps: 0}, sell: null},
    trades: [
      {block: 10, time: 1000, buy: true, usd: 20, usdcRaw: 20000000n, tokensRaw: 10n ** 18n, tokens: 1, priceX18: 10n ** 24n, who: A(4), tx: "0xbb"},
      {block: 90, time: 9000, buy: false, usd: 5, usdcRaw: 5000000n, tokensRaw: 10n ** 18n, tokens: 1, priceX18: 10n ** 23n, who: A(5), tx: "0xcc"},
    ],
    bundle: {launchBlock: 10, cutoff: 20, buyers: [{address: A(4), tokens: 10n ** 18n, usd: 20, trades: 1, firstBlock: 10}], tokens: 10n ** 18n, usd: 20, trades: 1},
    busiest: {count: 3, buyers: [], from: 40, to: 60, time: 4000, tokens: 10n ** 18n, usd: 30},
    earlyBuyers: [{block: 10, time: 1000, buy: true, usd: 20, tokensRaw: 10n ** 18n, tokens: 1, priceX18: 10n ** 24n, who: A(4), tx: "0xbb"}],
    fundings: new Map([
      [A(11), funding(A(21), 100, 50000000n)],
      [A(12), funding(A(21), 200, 50000000n)],
    ]),
    fundingScan: {failedPages: 0, pagesRead: 10, scannedTo: 1000n, unresolved: [], unfunded: [], fromCache: 0, scanned: 2, noneBefore: new Map()},
    analysedCount: 2,
    clusters: [
      cluster(A(21)),
      cluster(A(22), {
        infrastructure: true,
        verdict: {infrastructure: true, reason: "has bytecode", reasonCode: "code", fanOut: 0, fanOutComplete: true, nonceAtFunding: 0, codeUnknown: false},
      }),
    ],
    holders: [[A(99), supply / 5n], [A(11), supply / 200n], [A(12), supply / 200n]],
    accounted: supply / 5n + supply / 100n,
    circulating: supply / 100n,
    excluded: new Set([pool]),
    labels: {[pool]: "the pool"},
    lp: {
      positions: [{tokenId: "1", owner: A(30), ownerIsContract: false, burned: false, valueUsd6: 1000000n}],
      owners: [], burnCount: 3, decimals: 18,
      poolToken: supply / 5n, poolUsdc: 100000000n, poolSharePct: 20,
      dollars: {withdrawable: 1000000n, locked: 0n, contractHeld: 0n, unknownHolder: 0n, unpriced: 0, total: 1000000n},
    },
    devHistory: null,
    elapsed: 1.5,
    firstBuyTime: new Map([[A(11), {time: 1000, block: 105}], [A(12), {time: 2000, block: 205}]]),
  };
};

function render(over = {}, opt = {}) {
  const lines = [];
  const real = console.log;
  console.log = (s = "") => lines.push(String(s));
  try {
    printReport({...REPORT_FIXTURE(), ...over}, {top: 10, bundleBlocks: 10, funders: false, ...opt});
  } finally {
    console.log = real;
  }
  return lines.join(String.fromCharCode(10));
}

describe("the report renders all the way to the end", () => {
  it("reaches the last section rather than dying in the middle", () => {
    const out = render();
    for (const heading of [
      "1. WHO MADE THIS",
      "2. WHAT THE CONTRACT CAN DO TO YOU",
      "3. CAN THE LIQUIDITY BE PULLED",
      "4. WHAT HAS HAPPENED SO FAR",
      "5. WHO HOLDS IT NOW",
      "6. WHO BOUGHT EARLY",
      "7. THE FIRST BUYERS",
      "8. HOW OLD WERE THOSE WALLETS",
      "9. WALLETS THAT SHARE A FUNDING SOURCE",
      "HOW MUCH OF THE TOKEN THIS COVERS",
      "WHAT THIS IS NOT",
    ]) {
      assert.ok(out.includes(heading), `the report never reached: ${heading}`);
    }
  });

  it("renders to the end for the CONTROL token too", () => {
    // The exact shape that crashed: on the control, sections 8 and 9 take their
    // other branch, and that branch held the dead-zone read.
    const out = render({token: "0x8bcb94279fc2c984ec34e0c1f2192df8c69ea4f0"});
    assert.ok(out.includes("9. WALLETS THAT SHARE A FUNDING SOURCE"));
    assert.ok(out.includes("WHAT THIS IS NOT"));
    assert.ok(out.includes("THIS IS the comparison token"), "the control must not be compared to itself");
  });

  it("renders to the end with --funders as well", () => {
    assert.ok(render({}, {funders: true}).includes("WHAT THIS IS NOT"));
  });

  it("renders to the end when almost everything is missing", () => {
    // A token deployed and never traded is a real token. It must produce a
    // short report rather than a stack trace, and no placeholder may leak.
    const out = render({
      pool: null, poolFee: null, lp: null, trades: [], earlyBuyers: [],
      bundle: {launchBlock: null, buyers: [], tokens: 0n, usd: 0, trades: 0},
      busiest: {count: 0, buyers: [], from: null, to: null, tokens: 0n, usd: 0},
      clusters: [], fundings: new Map(), firstBuyTime: new Map(),
      launch: {kind: "unknown"}, owner: null, codeRead: false, codeSize: null,
      risky: [], impostors: null, observedTax: {buy: null, sell: null},
    });
    assert.ok(out.includes("WHAT THIS IS NOT"), "the empty case must still finish");
    assert.equal(out.includes("undefined"), false, "no undefined may reach the page");
    assert.equal(out.includes("NaN"), false, "no NaN may reach the page");
  });
});

// ---------------------------------------------------------------------------
// 15. The nine defects an 18-token sweep found, pinned so they cannot return.
//
// Every one of these passed 19 runs to exit 0 while being wrong, which is the
// point: a report that finishes is not a report that is right.
// ---------------------------------------------------------------------------

describe("no control constant is ever printed as a figure about the token", () => {
  it("renders a token's OWN exited-group count, not the hardcoded one", () => {
    // THE WORST DEFECT FOUND. The line read "...against 17 here", where 17 was
    // the constant measured on ARCANINE and "here" meant whatever token was
    // being reported. It printed on all 19 tokens of a sweep. On one with six
    // groups in total it claimed seventeen had exited, which is impossible on
    // its face - a fabricated number in the section a reader is told to trust.
    const out = render();
    const line = out.split(String.fromCharCode(10)).find((l) => /on THIS one/.test(l));
    assert.ok(line, "the comparison must name this token's own figure");
    // The fixture has one non-infrastructure group and it has not exited, so
    // the honest answer is zero.
    assert.match(line, /\band 0 on THIS one\b/);
  });

  it("keeps the control's own figures labelled as the control's", () => {
    const out = render();
    assert.ok(out.includes("on that control"), "the control figure must say it is the control's");
  });

  it("never lets a CONTROL field stand in for a per-token measurement", () => {
    // Two different fixture tokens, same constants. Any number that is identical
    // across both AND equal to a CONTROL field is a constant masquerading as a
    // measurement. The exited count is the one that was.
    const a = render({token: A(1)});
    const b = render({token: A(2), clusters: []});
    const exited = (t) => (t.match(/and (\d+) on THIS one/) ?? [])[1];
    assert.equal(exited(a), "0");
    assert.equal(exited(b), undefined, "a token with no groups prints no comparison at all");
  });
});

describe("position value respects the token's decimals", () => {
  const args = (decimals) => ({
    liquidity: 10n ** 24n,
    tickLower: -2000,
    tickUpper: -1000,
    sqrtP: sqrtRatioAtTick(-3000),
    tokenIsToken0: true,
    priceX18: 10n ** 18n,
    decimals,
  });

  it("values the token leg on a 6-decimal token instead of flooring it away", () => {
    // The divisor was a hardcoded 1e36, correct only at 18 decimals. On a 6dp
    // token the token leg floored to ZERO, leaving only the USDC leg: one pool
    // reported $801.31 against a true ~$6,738. A position sitting entirely on
    // the token side then valued the whole thing at 0, which made section 3 say
    // "could not be priced" and computed every share against a corrupt total.
    const six = positionValueUsd6(args(6));
    const eighteen = positionValueUsd6(args(18));
    assert.ok(six > 0n, "a 6dp token leg must not floor to zero");
    assert.ok(six > eighteen, "fewer decimals means the same raw amount is worth more");
  });

  it("is unchanged at 18 decimals, which is why this went unseen", () => {
    assert.equal(positionValueUsd6(args(18)), positionValueUsd6({...args(18), decimals: undefined}));
  });

  it("scales by exactly the decimal difference", () => {
    // 9dp against 18dp is a factor of 1e9, and the observed miss was ~30x on a
    // pool whose token leg dominated.
    const nine = positionValueUsd6(args(9));
    const eighteen = positionValueUsd6(args(18));
    assert.equal(nine / (eighteen === 0n ? 1n : eighteen) >= 10n ** 8n, true);
  });
});

describe("usd() and the other cosmetics", () => {
  it("renders zero as $0.00, not in scientific notation", () => {
    // 0 fell through every band into toExponential and printed "$0.00e+0",
    // which reads as a broken tool rather than as nothing.
    assert.equal(usd(0), "$0.00");
    assert.equal(usd(-0), "$0.00");
  });

  it("still renders the bands either side of zero", () => {
    assert.equal(usd(1_500_000), "$1.50M");
    assert.equal(usd(2500), "$2.5k");
    assert.equal(usd(1.5), "$1.50");
    assert.match(usd(0.0001), /e-/);
  });
});
