/// Tests for the replayed price series: window arithmetic, hole merging, and
/// the point-index breaks the chart draws holes from.
///
/// Run with `npm test`. Nothing here opens a socket: everything network-facing
/// in lib/priceSeries.ts is below these functions, and the logic worth testing
/// is the part that decides what a hole MEANS once a page has been refused.
///
/// The failure this file exists to catch is not a crash. A refused page that
/// silently became a straight segment between the two points either side of it
/// draws "we could not look" as "the price was flat", which is a picture rather
/// than an error, and it is invisible in every check that only asks whether a
/// line was drawn.
import assert from "node:assert/strict";
import {describe, it} from "node:test";

import {
  PAGE_BLOCKS,
  RANGES,
  WINDOW_BLOCKS,
  WINDOW_HOURS,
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
