/// Tests for the replayed price series: window arithmetic, hole merging, the
/// point-index breaks the chart draws holes from, and which pool a cached page
/// belongs to.
///
/// Run with `npm test`. Nothing here opens a socket. Most of it never reaches
/// the network path at all, because the logic worth testing is the part that
/// decides what a hole MEANS once a page has been refused; the last block does
/// reach it, against a stubbed endpoint, because the failure it pins lives in
/// the page cache and cannot be reproduced from the pure half.
///
/// The failure this file exists to catch is not a crash. A refused page that
/// silently became a straight segment between the two points either side of it
/// draws "we could not look" as "the price was flat", which is a picture rather
/// than an error, and it is invisible in every check that only asks whether a
/// line was drawn. The cache tests at the bottom are the same species one level
/// down: a page served to the wrong pool draws a real line out of real prices
/// that were never this token's.
import assert from "node:assert/strict";
import {describe, it} from "node:test";

import {
  PAGE_BLOCKS,
  RANGES,
  WINDOW_BLOCKS,
  WINDOW_HOURS,
  buildPriceSeries,
  computeBreaks,
  mergeGaps,
  pagesFor,
  rangeFor,
  type Gap,
} from "./priceSeries";
import {BLOCK_SECONDS} from "./candles";

describe("the window", () => {
  it("is under the 20,000-block span a single request could not cover, per page", () => {
    // The other Arc cap: eth_getLogs refuses a request spanning more than
    // 10,000 blocks outright rather than truncating it.
    assert.ok(PAGE_BLOCKS < 10_000n, "a page must fit inside Arc's request cap");
  });

  it("labels itself with the hours the block count actually buys", () => {
    // The heading says "Last N hours" off WINDOW_HOURS, so the two must be one
    // derivation rather than two constants that agree today.
    const hours = (Number(WINDOW_BLOCKS) * BLOCK_SECONDS) / 3_600;
    assert.equal(WINDOW_HOURS, Math.round(hours));
    // 170,000 blocks at 0.506s is 23.9 hours. If either constant moves, this
    // catches a heading that would start lying about its own range.
    assert.ok(Math.abs(hours - WINDOW_HOURS) < 0.5, `window is ${hours}h, labelled ${WINDOW_HOURS}h`);
  });

  it("covers the window with pages on a fixed grid", () => {
    // The grid is fixed so overlapping reads hit the same cache entries. That
    // means the first page starts BELOW `from` and the last ends above `to`,
    // which is correct: extra blocks either side cost nothing and misaligned
    // pages would key a fresh cache entry on every reload.
    const pages = pagesFor(100_000n, 100_000n + WINDOW_BLOCKS);
    assert.ok(pages.length >= Number(WINDOW_BLOCKS / PAGE_BLOCKS));
    assert.ok(pages[0] * PAGE_BLOCKS <= 100_000n);
    assert.ok(pages[pages.length - 1] * PAGE_BLOCKS + PAGE_BLOCKS - 1n >= 100_000n + WINDOW_BLOCKS);
    for (let i = 1; i < pages.length; i++) {
      assert.equal(pages[i] - pages[i - 1], 1n, "pages must be contiguous, or the walk has a hole it never recorded");
    }
  });

  it("asks for one page when the range sits inside one", () => {
    assert.deepEqual(pagesFor(9_100n, 9_200n), [1n]);
  });
});

describe("mergeGaps", () => {
  it("returns nothing for a clean walk", () => {
    assert.deepEqual(mergeGaps([]), []);
  });

  it("folds abutting ranges, which halving always produces", () => {
    // readRange halves a refused range, so its failures arrive adjacent. Two
    // abutting holes drawn as two holes would put a hairline of "read" between
    // ranges neither of which was.
    const merged = mergeGaps([
      {fromBlock: 9_000, toBlock: 13_499},
      {fromBlock: 13_500, toBlock: 17_999},
    ]);
    assert.deepEqual(merged, [{fromBlock: 9_000, toBlock: 17_999}]);
  });

  it("folds overlaps and orders the result", () => {
    const merged = mergeGaps([
      {fromBlock: 500, toBlock: 900},
      {fromBlock: 100, toBlock: 600},
    ]);
    assert.deepEqual(merged, [{fromBlock: 100, toBlock: 900}]);
  });

  it("keeps ranges that are genuinely apart", () => {
    const merged = mergeGaps([
      {fromBlock: 100, toBlock: 200},
      {fromBlock: 400, toBlock: 500},
    ]);
    assert.equal(merged.length, 2);
  });

  it("does not mutate its argument", () => {
    const gaps: Gap[] = [{fromBlock: 10, toBlock: 20}, {fromBlock: 21, toBlock: 30}];
    mergeGaps(gaps);
    assert.deepEqual(gaps, [{fromBlock: 10, toBlock: 20}, {fromBlock: 21, toBlock: 30}]);
  });
});

describe("computeBreaks", () => {
  const pts = (...blocks: number[]) => blocks.map((block) => ({block}));

  it("breaks nothing on a clean walk", () => {
    assert.deepEqual(computeBreaks(pts(1, 2, 3), []), []);
  });

  it("breaks the segment that spans a hole", () => {
    // Points at 100 and 20,000 with blocks 9,000-17,999 unread: the price could
    // have gone anywhere in between and nobody looked, so the segment joining
    // them must not be drawn.
    const breaks = computeBreaks(pts(100, 20_000), [{fromBlock: 9_000, toBlock: 17_999}]);
    assert.deepEqual(breaks, [0]);
  });

  it("leaves segments that do not span the hole intact", () => {
    // Four points, one hole between the second and third. Only that segment
    // breaks; the rest of the line is real and stays drawn.
    const breaks = computeBreaks(pts(10, 20, 20_000, 20_010), [
      {fromBlock: 9_000, toBlock: 17_999},
    ]);
    assert.deepEqual(breaks, [1]);
  });

  it("does not break on a hole outside the drawn range", () => {
    // A hole older than the first point or newer than the last shortens
    // COVERAGE without putting a hole in the line: there is no segment there to
    // break. The caller reports it through `gaps` instead, because "the oldest
    // three hours are missing" is a different statement from "the line has a
    // hole in it".
    assert.deepEqual(computeBreaks(pts(20_000, 20_010), [{fromBlock: 100, toBlock: 900}]), []);
    assert.deepEqual(computeBreaks(pts(100, 200), [{fromBlock: 20_000, toBlock: 29_000}]), []);
  });

  it("does not break when the hole only touches a block already in hand", () => {
    // A range whose only overlap is the block a point came from hid nothing:
    // that block's logs were read. Strict comparison, so this stays [] rather
    // than drawing a hole in a line that has none.
    assert.deepEqual(computeBreaks(pts(100, 101), [{fromBlock: 90, toBlock: 100}]), []);
    assert.deepEqual(computeBreaks(pts(100, 101), [{fromBlock: 101, toBlock: 110}]), []);
  });

  it("breaks every affected segment when several holes land in the line", () => {
    const breaks = computeBreaks(pts(10, 20_000, 40_000, 40_010), [
      {fromBlock: 9_000, toBlock: 17_999},
      {fromBlock: 27_000, toBlock: 35_999},
    ]);
    assert.deepEqual(breaks, [0, 1]);
  });

  it("cannot break a line that is not a line", () => {
    // Fewer than two points is not a chart at all, and the component refuses to
    // draw one. An index emitted here would point at a segment that does not
    // exist.
    assert.deepEqual(computeBreaks(pts(100), [{fromBlock: 1, toBlock: 99_999}]), []);
    assert.deepEqual(computeBreaks([], [{fromBlock: 1, toBlock: 99_999}]), []);
  });
});

// ---------------------------------------------------------------------------
// Ranges
// ---------------------------------------------------------------------------

describe("ranges", () => {

  it("rangeFor falls back to 1d rather than throwing on URL input", () => {
    // `?range=` is in the URL, so the value is whatever a visitor typed - or what
    // a crawler invented. None of these may take the page down.
    for (const bad of [undefined, "", "1y", "30d", "../../etc", "6H", "1e9"]) {
      assert.equal(rangeFor(bad).key, "1d", `${String(bad)} should fall back to 1d`);
    }
    for (const good of ["6h", "1d", "7d"] as const) {
      assert.equal(rangeFor(good).key, good);
    }
  });

  it("no range costs more log requests than the endpoints will bear", () => {
    // The bound this file exists to defend. A page is PAGE_BLOCKS because Arc
    // refuses a wider eth_getLogs, batching is refused outright, and the walk runs
    // 3 at a time, so a window's cost is linear in its depth. 7d is ~133 pages;
    // a year would be ~6,900, which does not even fit the 2,000-page cache and so
    // would pay in full on every single reload.
    for (const r of RANGES) {
      const pages = Number(r.blocks / PAGE_BLOCKS);
      assert.ok(pages <= 200, `${r.key} walks ${pages} pages, which is past what this design serves`);
    }
  });

  it("every range carries its own label, so the chart cannot mislabel its window", () => {
    const labels = new Set(RANGES.map((r) => r.windowLabel));
    assert.equal(labels.size, RANGES.length, "two ranges share a label and one of them is a lie");
  });
});

// ---------------------------------------------------------------------------
// Which pool a cached page belongs to
//
// THE ONLY TESTS HERE THAT GO THROUGH THE NETWORK PATH, and they have to,
// because the bug they pin is not in any function above: every one of those is
// correct on a v4 series. The fault was the page cache's KEY, and a cache is
// only observable across two walks in one process.
//
// 🔴 WHAT MAKES v4 DIFFERENT AND WHY IT BIT. A v3 pool is a contract and its
// logs are addressed to it, so keying a cached page by the pool address names
// exactly one pool. A v4 pool is a row in a singleton: every hooked launch on
// Arc emits from the SAME PoolManager, and `pool` on the v4 path is that
// singleton's address. So one key served every hooked token in the process.
//
// The symptom was not an empty chart, which is why nothing caught it: the head
// page is unsealed and refetches, so the NEWEST point was this token's and
// correct to the digit against slot0, while everything behind it was whichever
// hooked token the process happened to chart first. On a token minutes old that
// draws a line opening at a foreign pool's price, plateauing across that pool's
// trades, and falling off a cliff to the real price at the right edge - which
// is exactly what shipped, at "-99.99%" over a market-cap axis whose gridlines
// all read "over $1,000T" because all three levels sat above the 1e15 clamp in
// formatCompactUsd.
// ---------------------------------------------------------------------------

/// One log the stubbed endpoint will serve, and the venue it belongs to.
type FixtureLog = {
  /// The pool id for a v4 log, or the emitting contract for a v3 one. Whichever
  /// of the two the request filtered on.
  venue: string;
  blockNumber: number;
  logIndex: number;
  /// Unix seconds. Both known Arc endpoints put this on every log.
  timestamp: number;
  data: string;
};

/// An Arc endpoint that serves exactly the logs it was handed.
///
/// NEVER THROWS AND NEVER ANSWERS AN ERROR BODY. `rpc` retries three times with
/// a 300ms-doubling backoff and `readRange` turns a refusal into a HOLE rather
/// than an error, so a stub that failed would not fail the test, it would report
/// a clean walk over an empty series a second and a half later.
function stubArc(head: bigint, logs: FixtureLog[]) {
  const real = globalThis.fetch;
  /// The venue of every eth_getLogs the walk made. A cache HIT makes no request,
  /// so this is how a test tells "read it again" from "served it from a page
  /// belonging to somebody else".
  const asked: string[] = [];

  globalThis.fetch = (async (_url: unknown, init?: {body?: unknown}) => {
    const req = JSON.parse(String(init?.body ?? "{}")) as {method: string; params: unknown[]};
    let result: unknown;
    if (req.method === "eth_blockNumber") {
      result = "0x" + head.toString(16);
    } else if (req.method === "eth_getLogs") {
      const f = req.params[0] as {
        fromBlock: string;
        toBlock: string;
        address: string;
        topics: (string | null)[];
      };
      // Topic 1 is the pool id on the v4 filter and absent on the v3 one, which
      // is the whole distinction under test: on v4 the address identifies
      // nothing, because it is the singleton.
      const venue = String(f.topics[1] ?? f.address).toLowerCase();
      asked.push(venue);
      const from = Number(BigInt(f.fromBlock));
      const to = Number(BigInt(f.toBlock));
      result = logs
        .filter((l) => l.venue.toLowerCase() === venue)
        .filter((l) => l.blockNumber >= from && l.blockNumber <= to)
        // A FRESH OBJECT PER CALL. `readRange` truncates `data` in place on the
        // v4 path, so a stub handing out the same object twice would let the
        // first walk edit the fixture the second one reads.
        .map((l) => ({
          data: l.data,
          blockNumber: "0x" + l.blockNumber.toString(16),
          logIndex: "0x" + l.logIndex.toString(16),
          blockTimestamp: "0x" + l.timestamp.toString(16),
        }));
    } else {
      result = null;
    }
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({jsonrpc: "2.0", id: 1, result}),
    };
  }) as unknown as typeof fetch;

  return {asked, restore: () => {globalThis.fetch = real}};
}

describe("a cached page belongs to a pool, not to the contract that emitted it", () => {
  it("does not hand one v4 pool's swaps to the next v4 pool charted", async () => {
    /// Arc's singleton PoolManager. Identical on both walks below, by
    /// construction: that is what a v4 pool address IS.
    const POOL_MANAGER = "0x8366a39CC670B4001A1121B8F6A443A643e40951";

    /// Two real Arc mainnet pools, and three real `Swap` bodies captured from
    /// them VERBATIM on 2026-09-07 - not synthesised, because they double as the
    /// pin on the claim that v4's six-word body can be truncated to five and
    /// handed to the v3 decoder. Every one is `amount0, amount1, sqrtPriceX96,
    /// liquidity, tick, fee`, with the `int128` amounts and the `int24` tick
    /// arriving sign-extended across the full word (see the negative w0 on the
    /// second, and the negative tick on both).
    const FOREIGN = "0x9dda2914b122c5761b3ae2f884726a24c743152cbd350ea2c7c2768b6616dc37";
    const CURVE = "0xf4cfc8be6d7840d5006c8b194991ac54f2824c41a944f2dedfc58d5cc228cbe4";

    const LOGS: FixtureLog[] = [
      {
        venue: FOREIGN,
        blockNumber: 19_684_037,
        logIndex: 0,
        timestamp: 1_788_811_561,
        data:
          "0x" +
          "000000000000000000000000000000000000000000015970214e657c208e92d1" +
          "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffff8977e2" +
          "00000000000000000000000000000000000000000000000956003dc567ebfc75" +
          "00000000000000000000000000000000000000000000000015dba887cc46b791" +
          "fffffffffffffffffffffffffffffffffffffffffffffffffffffffffff9e993" +
          "0000000000000000000000000000000000000000000000000000000000002710",
      },
      {
        venue: FOREIGN,
        blockNumber: 19_684_149,
        logIndex: 3,
        timestamp: 1_788_811_618,
        data:
          "0x" +
          "fffffffffffffffffffffffffffffffffffffffffffb48e3598368f3ba15cfbb" +
          "000000000000000000000000000000000000000000000000000000000193ba8b" +
          "0000000000000000000000000000000000000000000000094387cbcf93b63167" +
          "00000000000000000000000000000000000000000000000015dba887cc46b791" +
          "fffffffffffffffffffffffffffffffffffffffffffffffffffffffffff9e8f8" +
          "0000000000000000000000000000000000000000000000000000000000002710",
      },
      {
        // The one swap $CURVE had ever taken: 30 USDC in, 11,830,576 tokens out,
        // and a sqrtPriceX96 that equalled the pool's live slot0 to the digit.
        venue: CURVE,
        blockNumber: 19_691_833,
        logIndex: 18,
        timestamp: 1_788_815_510,
        data:
          "0x" +
          "fffffffffffffffffffffffffffffffffffffffffffffffffffffffffe363c80" +
          "00000000000000000000000000000000000000000009c938d3a3f3cd6cdecac5" +
          "000000000000000000000000000000002565463613667aac431c2ecbc0645884" +
          "00000000000000000000000000000000000000000000000015dba887cc46b791" +
          "0000000000000000000000000000000000000000000000000000000000062ea9" +
          "0000000000000000000000000000000000000000000000000000000000002710",
      },
    ];

    for (const l of LOGS) {
      assert.equal(l.data.length - 2, 6 * 64, "a v4 Swap body is six words; five is the v3 event");
    }

    // Head and window chosen so both pools' logs land in ONE page that is SEALED
    // - hiGrid + 32 <= head - and so the walk is three pages rather than
    // nineteen. Sealed matters: an unsealed page expires on a 15s TTL and the
    // test would then depend on a clock rather than on the key.
    const HEAD = 19_692_271n;
    const WINDOW = 18_000n;
    const arc = stubArc(HEAD, LOGS);
    try {
      // The first hooked token this process charts. It fills the cache.
      const foreign = await buildPriceSeries({
        pool: POOL_MANAGER,
        poolId: FOREIGN,
        usdcIsToken0: true,
        decimals: 18,
        windowBlocks: WINDOW,
      });
      assert.deepEqual(
        foreign.points,
        [
          {t: 1_788_811_561, p: "211642804936678868088453305418417801222895816408056426"},
          {t: 1_788_811_618, p: "214952371650792760363385267171730318049661263498545404"},
        ],
        "the control walk is wrong, so the assertion below would prove nothing"
      );

      const before = arc.asked.length;

      // The second one, minutes old, one swap, priced through the SAME singleton
      // address. Its page key differs only by the pool id.
      const curve = await buildPriceSeries({
        pool: POOL_MANAGER,
        poolId: CURVE,
        usdcIsToken0: true,
        decimals: 18,
        windowBlocks: WINDOW,
      });

      // THE ASSERTION. Before the fix this came back with the two foreign points
      // followed by $CURVE's own, at 2.1e29 falling to 2.5e18 - a real line, out
      // of real prices, none of them this token's, reading "-99.99%".
      assert.deepEqual(
        curve.points,
        [{t: 1_788_815_510, p: "2540499633276001635"}],
        "the second v4 token was served the first one's cached pages"
      );

      // And it got there by READING, not by finding nothing. A walk that
      // returned the right answer because the cache handed it an empty page
      // would pass the assertion above for the wrong reason.
      assert.deepEqual(
        [...new Set(arc.asked.slice(before))],
        [CURVE.toLowerCase()],
        "the second walk must ask the endpoint for its own pool id"
      );
    } finally {
      arc.restore();
    }
  });

  it("still keeps two v3 pools apart, which were never the ones at risk", async () => {
    // The control. v3 logs ARE addressed to their pool, so the address is a
    // sound key and the fix must not have disturbed it. Two pools, two prices,
    // one process.
    //
    // A DIFFERENT HEAD from the test above, on purpose: the page cache is module
    // level and outlives a test, so overlapping page indices between the two
    // would let one contaminate the other and look like a real failure.
    const HEAD = 12_000_000n;
    const WINDOW = 18_000n;
    const POOL_A = "0xAAaaAAaaaAAAAaAAAAAAaaaaaAaAAaaAAaaAaAaA";
    const POOL_B = "0xbBBbbbbBbBbbBBbBbbbBBBBbBbbBbBbBBBbBBbBB";

    /// A word of a v3 `Swap` body, signed like the amounts are.
    const word = (v: bigint) => (v < 0n ? (1n << 256n) + v : v).toString(16).padStart(64, "0");
    const Q96 = 2n ** 96n;
    /// amount0, amount1, sqrtPriceX96, liquidity, tick. Five words, the v3 event.
    const v3 = (sqrt: bigint) =>
      "0x" + word(-1_000_000n) + word(10n ** 18n) + word(sqrt) + word(10n ** 18n) + word(0n);

    // Hand-checkable prices rather than captured ones, because the point here is
    // the KEY and not the decode. With USDC as token0 the price is
    // (1e18 * 1e18 * 2^192) / sqrt^2, so sqrt = 2^96 is exactly 1e36 and
    // sqrt = 2^97 is a quarter of it.
    const LOGS: FixtureLog[] = [
      {venue: POOL_A, blockNumber: 11_990_000, logIndex: 1, timestamp: 1_700_000_000, data: v3(Q96)},
      {venue: POOL_B, blockNumber: 11_990_100, logIndex: 2, timestamp: 1_700_000_050, data: v3(Q96 * 2n)},
    ];

    const arc = stubArc(HEAD, LOGS);
    try {
      const a = await buildPriceSeries({pool: POOL_A, usdcIsToken0: true, decimals: 18, windowBlocks: WINDOW});
      const b = await buildPriceSeries({pool: POOL_B, usdcIsToken0: true, decimals: 18, windowBlocks: WINDOW});
      assert.deepEqual(a.points, [{t: 1_700_000_000, p: "1" + "0".repeat(36)}]);
      assert.deepEqual(b.points, [{t: 1_700_000_050, p: "25" + "0".repeat(34)}]);
    } finally {
      arc.restore();
    }
  });
});
