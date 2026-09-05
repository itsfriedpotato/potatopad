/// Tests for the candle pipeline: signed decoding, pricing, and bucketing.
///
/// Run with `npm test` (node:test through tsx, the same runner the rest of
/// ark-web uses). Nothing here opens a socket.
///
/// WHY THE FIXTURES LOOK LIKE THIS. Every Swap blob below was read off Arc
/// mainnet on 2026-08-30 and is reproduced byte for byte, because the two
/// failure modes this file exists to catch both produce numbers rather than
/// errors:
///
///   1. reading amount0/amount1 unsigned turns the negative side of a real trade
///      into ~1.16e77, which then dominates any volume it is summed into;
///   2. passing `usdcIsToken0` the wrong way round reports 1/p instead of p, and
///      roughly one Arc token in five sorts below 0x3600 and flips.
///
/// So the expectations are derived by a SECOND route wherever possible: the
/// price assertions recompute the same quantity in floating point from the raw
/// sqrtPriceX96 and require the bigint path to agree, rather than restating what
/// the implementation returns.
import assert from "node:assert/strict";
import {describe, it} from "node:test";

import {
  RESOLUTION_MS,
  bucketStart,
  buildCandles,
  decodeSwap,
  firstWholeBucket,
  interpolateBlockTime,
  maxAnchorGap,
  parseResolution,
  priceSwaps,
  toInt256,
  usdFromX18,
  usdcIsToken0For,
  usdcPerTokenX18,
  type PricedSwap,
  type RawSwapLog,
} from "./candles";

// ---------------------------------------------------------------------------
// Fixtures: four real Swap logs, two pools, both sides of the token0/token1 flip
// and both trade directions.
// ---------------------------------------------------------------------------

/// Buildog/USDC, pool 0xe15b5d0b078bbf56be8e67d8aa7bf6e721896488.
/// Token 0x9c69a66e814198a4bf60b9e6712f06fa22001600 sorts ABOVE 0x3600, so USDC
/// is token0 here. Verified against a live pool.token0() call.
const BUILDOG = {
  token: "0x9c69a66e814198a4bf60b9e6712f06fa22001600",
  decimals: 18,
  usdcIsToken0: true,
  /// A SELL: token in, 140.273297 USDC out. amount0 is negative.
  sell: {
    data:
      "0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffff7a3996f" +
      "000000000000000000000000000000000000000000130d2b45fea5c3e96030b2" +
      "00000000000000000000000000000000186cb76457468c52699e5d4019039f16" +
      "000000000000000000000000000000000000000000000000182820bfc95cb150" +
      "0000000000000000000000000000000000000000000000000000000000060d62",
    blockNumber: 18313215,
    blockTimestamp: "0x6a9475a8", // 1788114344
    logIndex: 5,
  },
  /// A BUY: exactly 1.000000 USDC in, token out. amount0 is positive.
  buy: {
    data:
      "0x00000000000000000000000000000000000000000000000000000000000f4240" +
      "ffffffffffffffffffffffffffffffffffffffffffffdcce461f353a7f533720" +
      "00000000000000000000000000000000186b426c331462a96cade4c28927016c" +
      "000000000000000000000000000000000000000000000000182820bfc95cb150" +
      "0000000000000000000000000000000000000000000000000000000000060d5d",
    blockNumber: 18313305,
    blockTimestamp: "0x6a9475d6", // 1788114390
    logIndex: 4,
  },
};

/// Remus/USDC, pool 0x7ae80c2ea1086abc00b57dc4c005853e2c2ec77b.
/// Token 0x307c13431d0a360fecbbf596b890c9b45593607f sorts BELOW 0x3600, so the
/// TOKEN is token0 and USDC is token1. This is the flipped fifth of the chain.
const REMUS = {
  token: "0x307c13431d0a360fecbbf596b890c9b45593607f",
  decimals: 18,
  usdcIsToken0: false,
  /// A BUY: 49.900000 USDC in (amount1 positive), token out.
  buy: {
    data:
      "0xfffffffffffffffffffffffffffffffffffffffffffe97be8bdb592474a5607f" +
      "0000000000000000000000000000000000000000000000000000000002f969e0" +
      "000000000000000000000000000000000000000000000017348ac30d82d90dd3" +
      "000000000000000000000000000000000000000000000000182820bfc95cb150" +
      "fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffa30b6",
    blockNumber: 18313009,
    blockTimestamp: "0x6a947540", // 1788114240
    logIndex: 11,
  },
  /// A SELL: token in, 0.119663 USDC out (amount1 negative).
  sell: {
    data:
      "0x0000000000000000000000000000000000000000000000df1318c9cbac6c0000" +
      "fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe2c91" +
      "000000000000000000000000000000000000000000000017470a00bf06877786" +
      "000000000000000000000000000000000000000000000000182820bfc95cb150" +
      "fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffa30f4",
    blockNumber: 18313047,
    blockTimestamp: "0x6a947554", // 1788114260
    logIndex: 5,
  },
};

const noBlockRead = () => null;

// ---------------------------------------------------------------------------

describe("decoding a Swap log", () => {
  it("reads amount0 and amount1 as SIGNED int256", () => {
    const d = decodeSwap(BUILDOG.sell.data);
    assert.ok(d);
    // 140.273297 USDC out of the pool, and a large token amount in.
    assert.equal(d.amount0, -140_273_297n);
    assert.equal(d.amount1, 23_031_779_590_601_322_772_050_098n);
  });

  it("would report 1.16e77 if amount0 were read unsigned, which is the whole trap", () => {
    // Not testing the implementation, testing that the fixture really does
    // exercise the failure. An unsigned read of this word is a number that
    // still looks like a number, and it is 1e69 times the true trade size.
    const unsigned = BigInt("0x" + BUILDOG.sell.data.slice(2).slice(0, 64));
    assert.equal(
      unsigned,
      115792089237316195423570985008687907853269984665640564039457584007912989366639n
    );
    assert.ok(Number(unsigned) > 1e77);
    assert.equal(toInt256(BUILDOG.sell.data.slice(2).slice(0, 64)), -140_273_297n);
  });

  it("gives every real trade one positive and one negative side", () => {
    for (const fx of [BUILDOG.sell, BUILDOG.buy, REMUS.buy, REMUS.sell]) {
      const d = decodeSwap(fx.data);
      assert.ok(d);
      assert.notEqual(d.amount0 > 0n, d.amount1 > 0n, "a v3 swap pays one side in and one out");
    }
  });

  it("reads sqrtPriceX96 UNSIGNED, from the third word", () => {
    const d = decodeSwap(BUILDOG.sell.data);
    assert.ok(d);
    assert.equal(d.sqrtPriceX96, BigInt("0x186cb76457468c52699e5d4019039f16"));
    assert.ok(d.sqrtPriceX96 > 0n);
  });

  it("refuses a blob shorter than the five words the event has", () => {
    // topic0 is unauthenticated: any contract on Arc can emit it with any
    // payload, so a short blob is not this event whatever its topic says.
    assert.equal(decodeSwap("0x"), null);
    assert.equal(decodeSwap("0x" + "00".repeat(64)), null);
    assert.equal(decodeSwap(""), null);
  });
});

describe("usdcPerTokenX18", () => {
  /// Second route: recompute (sqrtP/2^96)^2 in floating point and fold in the
  /// decimals by hand, then require the bigint path to agree. The two share no
  /// code, so agreement is evidence rather than a tautology.
  function priceByFloat(sqrtP: bigint, usdcIsToken0: boolean, decimals: number): number {
    const r = Number(sqrtP) / 2 ** 96;
    const token1PerToken0Raw = r * r;
    // raw is token1-units per token0-unit. USD per whole token, either way:
    return usdcIsToken0
      ? 10 ** decimals / (token1PerToken0Raw * 1e6)
      : (token1PerToken0Raw * 10 ** decimals) / 1e6;
  }

  it("agrees with an independent float derivation on BOTH sides of the flip", () => {
    const cases = [
      {fx: BUILDOG.sell, cfg: BUILDOG},
      {fx: BUILDOG.buy, cfg: BUILDOG},
      {fx: REMUS.buy, cfg: REMUS},
      {fx: REMUS.sell, cfg: REMUS},
    ];
    for (const {fx, cfg} of cases) {
      const d = decodeSwap(fx.data);
      assert.ok(d);
      const exact = usdFromX18(usdcPerTokenX18(d.sqrtPriceX96, cfg.usdcIsToken0, cfg.decimals));
      const approx = priceByFloat(d.sqrtPriceX96, cfg.usdcIsToken0, cfg.decimals);
      const rel = Math.abs(exact - approx) / approx;
      assert.ok(rel < 1e-12, `${cfg.token}: bigint ${exact} vs float ${approx}, rel ${rel}`);
    }
  });

  it("returns a price the wrong way up when usdcIsToken0 is inverted", () => {
    // The argument is load-bearing and its name is the documentation. Getting it
    // backwards does not throw, it reports 1/p, so this pins the size of the
    // mistake rather than trusting the name.
    const d = decodeSwap(REMUS.buy.data);
    assert.ok(d);
    const right = usdFromX18(usdcPerTokenX18(d.sqrtPriceX96, false, 18));
    const wrong = usdFromX18(usdcPerTokenX18(d.sqrtPriceX96, true, 18));
    assert.ok(right > 0 && wrong > 0);
    // Remus trades around 2e-5 USD. Inverted it reads as tens of thousands.
    assert.ok(right < 1e-3, `expected a sub-cent price, got ${right}`);
    assert.ok(wrong > 1e3, `expected the inversion to be obvious, got ${wrong}`);
    // The product of the two is 1e24, not 1: inverting sqrtP^2 leaves the
    // 1e18-per-whole-token and 1e6-per-USDC-unit folds uncancelled on BOTH
    // sides. Pinned so nobody "simplifies" the inversion into a reciprocal.
    assert.ok(Math.abs(right * wrong - 1e24) / 1e24 < 1e-9);
  });

  it("derives usdcIsToken0 from address ordering, matching the factory's sort", () => {
    // Cross-checked against live pool.token0() calls for both of these on
    // 2026-08-30: Buildog's pool returned 0x3600..., Remus's returned its own
    // token address.
    assert.equal(usdcIsToken0For(BUILDOG.token), true);
    assert.equal(usdcIsToken0For(REMUS.token), false);
    assert.equal(usdcIsToken0For(BUILDOG.token.toUpperCase()), true);
  });

  it("returns zero rather than dividing by zero on an empty price", () => {
    assert.equal(usdcPerTokenX18(0n, true, 18), 0n);
    assert.equal(usdcPerTokenX18(0n, false, 18), 0n);
  });
});

describe("priceSwaps", () => {
  it("takes volume from the USDC side, whichever side that is", () => {
    const buildog = priceSwaps([BUILDOG.sell as RawSwapLog, BUILDOG.buy as RawSwapLog], {
      usdcIsToken0: true,
      decimals: 18,
      timeForBlock: noBlockRead,
    });
    assert.equal(buildog.points.length, 2);
    // USDC is token0 here, so volume is |amount0|.
    assert.equal(buildog.points[0].volUsdc6, 140_273_297n);
    assert.equal(buildog.points[1].volUsdc6, 1_000_000n);
    assert.equal(buildog.points[1].volToken, 166_200_111_288_290_766_538_976n);

    const remus = priceSwaps([REMUS.buy as RawSwapLog, REMUS.sell as RawSwapLog], {
      usdcIsToken0: false,
      decimals: 18,
      timeForBlock: noBlockRead,
    });
    // USDC is token1 here, so volume is |amount1|. A version that always read
    // amount0 would report 1.7e24 "dollars" for the first of these.
    assert.equal(remus.points[0].volUsdc6, 49_900_000n);
    assert.equal(remus.points[1].volUsdc6, 119_663n);
  });

  it("reports zero sign violations on real trades", () => {
    const r = priceSwaps(
      [BUILDOG.sell, BUILDOG.buy, REMUS.buy, REMUS.sell] as RawSwapLog[],
      {usdcIsToken0: true, decimals: 18, timeForBlock: noBlockRead}
    );
    assert.equal(r.signViolations, 0);
  });

  it("counts a same-sign pair as a violation, because that means the decode broke", () => {
    const bothPositive =
      "0x" +
      "0000000000000000000000000000000000000000000000000000000000000064" +
      "00000000000000000000000000000000000000000000000000000000000000c8" +
      "00000000000000000000000000000000186cb76457468c52699e5d4019039f16" +
      "0000000000000000000000000000000000000000000000000000000000000001" +
      "0000000000000000000000000000000000000000000000000000000000000001";
    const r = priceSwaps(
      [{data: bothPositive, blockNumber: 1, blockTimestamp: "0x64", logIndex: 0}],
      {usdcIsToken0: true, decimals: 18, timeForBlock: noBlockRead}
    );
    assert.equal(r.signViolations, 1);
  });

  it("uses the log's own blockTimestamp, in seconds, and emits milliseconds", () => {
    const r = priceSwaps([BUILDOG.sell as RawSwapLog], {
      usdcIsToken0: true,
      decimals: 18,
      timeForBlock: noBlockRead,
    });
    assert.equal(r.points[0].tMs, 1788114344 * 1000);
  });

  it("drops a swap it cannot time rather than inventing a timestamp", () => {
    const noTime = {...BUILDOG.sell, blockTimestamp: undefined} as RawSwapLog;
    const r = priceSwaps([noTime], {
      usdcIsToken0: true,
      decimals: 18,
      timeForBlock: noBlockRead,
    });
    assert.equal(r.points.length, 0);
    assert.equal(r.skipped, 1);
  });

  it("falls back to the injected block reader when the log carries no timestamp", () => {
    const noTime = {...BUILDOG.sell, blockTimestamp: undefined} as RawSwapLog;
    const r = priceSwaps([noTime], {
      usdcIsToken0: true,
      decimals: 18,
      timeForBlock: (b) => (b === 18313215 ? 1788114344 : null),
    });
    assert.equal(r.points.length, 1);
    assert.equal(r.points[0].tMs, 1788114344 * 1000);
  });
});

// ---------------------------------------------------------------------------
// Bucketing
// ---------------------------------------------------------------------------

/// Synthetic swaps, because these rules are about ordering and grouping and a
/// real log would only obscure which field each assertion is about. Price is
/// given in whole dollars scaled to the x1e24 the pipeline carries.
const usd = (n: number): bigint => BigInt(Math.round(n * 1e6)) * 10n ** 18n;

/// Prices cross into `number` at the very edge of the pipeline, so a round
/// dollar does not necessarily come back as a round dollar: usd(10) is 1e25 as a
/// bigint and Number(1e25)/1e24 is 10.000000000000002. That is the documented
/// cost of usdFromX18, not a bucketing error, so these assertions compare at
/// double precision rather than pretending the conversion is exact.
function near(actual: number, expected: number, what: string): void {
  const rel = expected === 0 ? Math.abs(actual) : Math.abs(actual - expected) / Math.abs(expected);
  assert.ok(rel < 1e-12, `${what}: got ${actual}, expected about ${expected}`);
}

function pt(over: Partial<PricedSwap> & {tMs: number; priceX18: bigint}): PricedSwap {
  return {
    block: Math.floor(over.tMs / 506),
    logIndex: 0,
    volUsdc6: 1_000_000n,
    volToken: 10n ** 18n,
    ...over,
  };
}

describe("buildCandles", () => {
  const MIN = RESOLUTION_MS["1"];

  it("takes open from the first swap and close from the last, high and low from the extremes", () => {
    const bars = buildCandles(
      [
        pt({tMs: 0, priceX18: usd(10), block: 1, logIndex: 0}),
        pt({tMs: 10_000, priceX18: usd(14), block: 2, logIndex: 0}),
        pt({tMs: 20_000, priceX18: usd(6), block: 3, logIndex: 0}),
        pt({tMs: 30_000, priceX18: usd(11), block: 4, logIndex: 0}),
      ],
      MIN,
      18
    );
    assert.equal(bars.length, 1);
    near(bars[0].o, 10, "open");
    near(bars[0].h, 14, "high");
    near(bars[0].l, 6, "low");
    near(bars[0].c, 11, "close");
    assert.equal(bars[0].n, 4);
    assert.equal(bars[0].v, 4); // four swaps of $1
    assert.equal(bars[0].vt, 4);
  });

  it("orders by (block, logIndex), not by array order and not by timestamp alone", () => {
    // Three swaps in ONE block share a timestamp exactly on Arc, so the open and
    // close of a busy bucket are decided by logIndex and nothing else. Fed here
    // in deliberately scrambled order.
    const bars = buildCandles(
      [
        pt({tMs: 5_000, priceX18: usd(3), block: 7, logIndex: 2}),
        pt({tMs: 5_000, priceX18: usd(1), block: 7, logIndex: 0}),
        pt({tMs: 5_000, priceX18: usd(2), block: 7, logIndex: 1}),
      ],
      MIN,
      18
    );
    assert.equal(bars.length, 1);
    near(bars[0].o, 1, "open must be the lowest logIndex in the block");
    near(bars[0].c, 3, "close must be the highest logIndex in the block");
  });

  it("emits NO candle for a bucket with no swaps, rather than a flat forward fill", () => {
    // The rule this file exists to protect. A flat bar is a drawing of a trade
    // that did not happen, and on a pool that trades a few times an hour it
    // turns "nothing happened" into an unbroken line that reads as a stable
    // price. Two swaps 5 minutes apart at 1m resolution must give TWO bars, not
    // five.
    const bars = buildCandles(
      [
        pt({tMs: 0, priceX18: usd(10), block: 1}),
        pt({tMs: 5 * MIN, priceX18: usd(20), block: 600}),
      ],
      MIN,
      18
    );
    assert.equal(bars.length, 2);
    assert.equal(bars[0].t, 0);
    assert.equal(bars[1].t, 5 * MIN);
  });

  it("does not pin a candle's open to the previous candle's close", () => {
    // Across a real gap in time the two prices are simply the last trade before
    // and the first trade after. Stitching them would assert continuity over a
    // period in which nothing traded.
    const bars = buildCandles(
      [
        pt({tMs: 0, priceX18: usd(10), block: 1}),
        pt({tMs: 5 * MIN, priceX18: usd(20), block: 600}),
      ],
      MIN,
      18
    );
    near(bars[1].o, 20, "the later bar's open");
    assert.notEqual(bars[1].o, bars[0].c);
  });

  it("aligns buckets to the resolution grid and returns them ascending", () => {
    const bars = buildCandles(
      [
        pt({tMs: 3 * MIN + 17_000, priceX18: usd(5), block: 400}),
        pt({tMs: 1 * MIN + 2_000, priceX18: usd(4), block: 100}),
      ],
      MIN,
      18
    );
    assert.deepEqual(
      bars.map((b) => b.t),
      [1 * MIN, 3 * MIN]
    );
    assert.equal(bucketStart(3 * MIN + 17_000, MIN), 3 * MIN);
  });

  it("withholds the bucket an unaligned window edge lands inside, rather than opening it late", () => {
    // Two swaps in one bucket, at +10s and +40s. A window whose lower edge
    // falls between them can report the bucket only by dropping the first
    // swap, which would publish 7 as the bucket's open when it opened at 3.
    const swaps = [
      pt({tMs: 10_000, priceX18: usd(3), block: 1}),
      pt({tMs: 40_000, priceX18: usd(7), block: 2}),
    ];
    const edge = 20_000;

    // The bug this replaced: filter on the raw edge and the bucket survives
    // with the wrong open.
    const partial = buildCandles(
      swaps.filter((p) => p.tMs >= edge),
      MIN,
      18
    );
    assert.equal(partial.length, 1);
    near(partial[0].o, 7, "the partial bucket's open is the trade after the edge");

    // What the route does instead: no bar at all for that bucket.
    assert.equal(firstWholeBucket(edge, MIN), MIN);
    assert.equal(
      buildCandles(
        swaps.filter((p) => p.tMs >= firstWholeBucket(edge, MIN)),
        MIN,
        18
      ).length,
      0
    );

    // And the page that follows, reaching this bucket from below with an
    // exclusive upper bound, builds it whole with its real open.
    const whole = buildCandles(
      swaps.filter((p) => p.tMs >= firstWholeBucket(0, MIN) && p.tMs < MIN),
      MIN,
      18
    );
    assert.equal(whole.length, 1);
    near(whole[0].o, 3, "the whole bucket opens on its first trade");
    assert.equal(whole[0].n, 2);
  });

  it("leaves an already-aligned edge alone, so pagination never shifts", () => {
    assert.equal(firstWholeBucket(0, MIN), 0);
    assert.equal(firstWholeBucket(5 * MIN, MIN), 5 * MIN);
    assert.equal(firstWholeBucket(5 * MIN + 1, MIN), 6 * MIN);
    // Guards against a divide-by-zero turning the edge into NaN and filtering
    // every swap out.
    assert.equal(firstWholeBucket(1_234, 0), 1_234);
  });

  it("sums volume across a bucket in exact integer arithmetic", () => {
    const bars = buildCandles(
      [
        pt({tMs: 0, priceX18: usd(1), block: 1, volUsdc6: 1n}),
        pt({tMs: 1_000, priceX18: usd(1), block: 2, volUsdc6: 2n}),
        pt({tMs: 2_000, priceX18: usd(1), block: 3, volUsdc6: 3n}),
      ],
      MIN,
      18
    );
    assert.equal(bars[0].v, 6 / 1e6);
  });

  it("scales token volume by the token's own decimals", () => {
    const six = buildCandles(
      [pt({tMs: 0, priceX18: usd(1), block: 1, volToken: 2_500_000n})],
      MIN,
      6
    );
    assert.equal(six[0].vt, 2.5);
  });

  it("returns nothing for no swaps or a nonsense resolution", () => {
    assert.deepEqual(buildCandles([], MIN, 18), []);
    assert.deepEqual(buildCandles([pt({tMs: 0, priceX18: usd(1)})], 0, 18), []);
  });

  it("does not mutate the array it is given", () => {
    const input = [
      pt({tMs: 5_000, priceX18: usd(3), block: 7, logIndex: 2}),
      pt({tMs: 5_000, priceX18: usd(1), block: 7, logIndex: 0}),
    ];
    const before = input.map((p) => p.logIndex);
    buildCandles(input, MIN, 18);
    assert.deepEqual(
      input.map((p) => p.logIndex),
      before
    );
  });
});

describe("parseResolution", () => {
  it("accepts TradingView's own resolution strings", () => {
    assert.equal(parseResolution("1")?.ms, 60_000);
    assert.equal(parseResolution("5")?.ms, 300_000);
    assert.equal(parseResolution("60")?.ms, 3_600_000);
    assert.equal(parseResolution("240")?.ms, 14_400_000);
    assert.equal(parseResolution("1D")?.ms, 86_400_000);
    assert.equal(parseResolution("1S")?.ms, 1_000);
  });

  it("normalises case, so a hand-written 1d works", () => {
    assert.equal(parseResolution("1d")?.key, "1D");
    assert.equal(parseResolution(" 1d ")?.key, "1D");
  });

  it("rejects anything else rather than guessing a bucket width", () => {
    // An unknown resolution that silently became a minute would draw a chart
    // whose axis disagrees with its own label.
    for (const bad of ["7m", "", "0", "1M", "abc", null, undefined]) {
      assert.equal(parseResolution(bad as string | null), null, `accepted ${bad}`);
    }
  });
});

describe("the interpolation fallback", () => {
  // Not reached on either known Arc endpoint, both of which put blockTimestamp
  // on every log. Tested anyway because it is the path a different RPC would
  // take, and an untested fallback is a fallback that does not work.
  const anchors = [
    {block: 1_000, tSec: 1_000_000},
    {block: 2_000, tSec: 1_000_506},
    {block: 4_000, tSec: 1_001_518},
  ];

  it("is exact at an anchor", () => {
    assert.equal(interpolateBlockTime(1_000, anchors), 1_000_000);
    assert.equal(interpolateBlockTime(2_000, anchors), 1_000_506);
    assert.equal(interpolateBlockTime(4_000, anchors), 1_001_518);
  });

  it("runs the segment's own cadence between two anchors", () => {
    // 3,000 is halfway through a 2,000-block segment spanning 1,012 seconds.
    assert.equal(interpolateBlockTime(3_000, anchors), 1_001_012);
  });

  it("reports the widest anchor gap, which is what any error bound depends on", () => {
    assert.equal(maxAnchorGap(anchors), 2_000);
    assert.equal(maxAnchorGap([{block: 5}]), 0);
  });

  it("has nothing to say with no anchors", () => {
    assert.equal(interpolateBlockTime(10, []), null);
    assert.equal(interpolateBlockTime(10, [{block: 7, tSec: 42}]), 42);
  });
});
