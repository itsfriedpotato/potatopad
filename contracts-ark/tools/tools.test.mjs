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

import {
  thinSeries,
  decodeSwapAmounts,
  decodeSwapSqrtPrice,
  usdcPerTokenX18,
} from "./arc-tokens.mjs";
import { buildPlan, maxAchievable, priceX18 } from "./supply-buy.mjs";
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
  for (const f of ["arc-tokens.mjs", "supply-buy.mjs", "wallets.mjs"]) {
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
