/// Tests for the 24h change and its sparkline.
///
/// The refusals matter more than the arithmetic here. A percentage is easy to
/// get right and easy to check by eye; what nobody would notice is this
/// answering confidently off a series that stopped six days ago, which is the
/// state the index was actually in when these were written.
import assert from "node:assert/strict";
import {describe, it} from "node:test";

import {change24hPct, spark24h, type SeriesPoint} from "./change24h";

const HOUR = 3_600;
const DAY = 86_400;
/// 18dp-scaled, the way the index writes prices.
const px = (n: number) => (BigInt(Math.round(n * 1e6)) * 10n ** 12n).toString();

/// A series ending at `end`, one point an hour back for `hours`, rising or
/// falling linearly between `from` and `to`.
function series(end: number, hours: number, from: number, to: number): SeriesPoint[] {
  const out: SeriesPoint[] = [];
  for (let i = hours; i >= 0; i--) {
    const k = (hours - i) / hours;
    out.push({t: end - i * HOUR, p: px(from + (to - from) * k)});
  }
  return out;
}

describe("the 24h change", () => {
  it("reads a rise as a positive percentage", () => {
    const now = 1_800_000_000;
    // NOT 50. The series runs 30 hours from 100 to 150, so the point 24 hours
    // back sits at 110, not at the series start - and 150 over 110 is 36.36%.
    // The first version of this test asserted 50 and was measuring the whole
    // series rather than the window, which is the exact confusion the function
    // exists to avoid.
    assert.equal(change24hPct(series(now, 30, 100, 150), now), 36.36);
  });

  it("reads a fall as a negative percentage", () => {
    const now = 1_800_000_000;
    const s = series(now, 30, 200, 100);
    const pct = change24hPct(s, now);
    assert.ok(pct !== null && pct < 0, String(pct));
  });

  // THE ONE THAT MATTERS. The index has shipped six days stale, and a change
  // computed off it would be a day that ended six days ago printed in green
  // beside a live price.
  it("refuses a series that stopped days ago", () => {
    const now = 1_800_000_000;
    const stale = series(now - 6 * DAY, 30, 100, 150);
    assert.equal(change24hPct(stale, now), null);
  });

  it("refuses when nothing sits near the 24-hour boundary", () => {
    const now = 1_800_000_000;
    // Fresh at the end, but its only other point is six hours back - so there
    // is no baseline within tolerance and the window cannot be claimed.
    const sparse: SeriesPoint[] = [
      {t: now - 6 * HOUR, p: px(100)},
      {t: now, p: px(150)},
    ];
    assert.equal(change24hPct(sparse, now), null);
  });

  it("refuses a one-point series and an absent one", () => {
    const now = 1_800_000_000;
    assert.equal(change24hPct([{t: now, p: px(1)}], now), null);
    assert.equal(change24hPct(undefined, now), null);
  });

  it("does not divide by a zero baseline", () => {
    const now = 1_800_000_000;
    const s: SeriesPoint[] = [
      {t: now - DAY, p: "0"},
      {t: now, p: px(5)},
    ];
    assert.equal(change24hPct(s, now), null);
  });

  // Sub-percent moves are the common case on a quiet token, and Number() on a
  // ratio of 18dp bigints loses them.
  it("keeps a fraction of a percent", () => {
    const now = 1_800_000_000;
    const s: SeriesPoint[] = [
      {t: now - DAY, p: px(1000)},
      {t: now, p: px(1002)},
    ];
    assert.equal(change24hPct(s, now), 0.2);
  });

  it("survives a price small enough to vanish through Number", () => {
    const now = 1_800_000_000;
    // 1e-9 USDC, which is inside the range this chain actually trades at.
    const s: SeriesPoint[] = [
      {t: now - DAY, p: "1000000000"},
      {t: now, p: "2000000000"},
    ];
    assert.equal(change24hPct(s, now), 100);
  });
});

describe("the sparkline", () => {
  it("normalises to its own range, ending at the extreme it reached", () => {
    const now = 1_800_000_000;
    const pts = spark24h(series(now, 30, 100, 200), now);
    assert.ok(pts !== null);
    assert.equal(pts[0], 0);
    assert.equal(pts[pts.length - 1], 1);
  });

  it("draws a flat series down the middle rather than dividing by zero", () => {
    const now = 1_800_000_000;
    const pts = spark24h(series(now, 30, 100, 100), now);
    assert.ok(pts !== null);
    assert.ok(pts.every((v) => v === 0.5), JSON.stringify(pts));
  });

  // The two must agree: a line without a figure, or a figure without a line,
  // reads as a broken row.
  it("refuses exactly when the change refuses", () => {
    const now = 1_800_000_000;
    const stale = series(now - 6 * DAY, 30, 100, 150);
    assert.equal(spark24h(stale, now), null);
    assert.equal(change24hPct(stale, now), null);
  });

  it("keeps the newest point, so the line ends where the number does", () => {
    const now = 1_800_000_000;
    // 25 points into a cap of 5 forces the stride to drop the tail unless the
    // last point is appended deliberately.
    const s = series(now, 24, 10, 99);
    const pts = spark24h(s, now, 5);
    assert.ok(pts !== null);
    assert.equal(pts[pts.length - 1], 1);
  });

  it("caps how many points it returns", () => {
    const now = 1_800_000_000;
    const pts = spark24h(series(now, 24, 1, 2), now, 6);
    assert.ok(pts !== null && pts.length <= 7, String(pts?.length));
  });
});
