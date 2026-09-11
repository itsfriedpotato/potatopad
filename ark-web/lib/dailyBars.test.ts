/// The daily bar cards on /stats, asserted without a DOM.
///
/// 🔴 WHAT WAS REPORTED AND WHAT WAS ACTUALLY WRONG. On 2026-09-11 the cards
/// read VOLUME 24H $443.3K and SWAPS 24H 2,548 while the two charts headed
/// their own cards with $54.8K and 410. Two complaints came out of that: that
/// the page reads as inaccurate, and that the bars might be drawn in the wrong
/// order, since a tooltip naming "Sep 10" appeared beside axis labels that read
/// Sep 10 on the left and Sep 2 on the right.
///
/// ONLY THE FIRST WAS REAL. The headline on each chart card was the LAST BAR's
/// value, printed three inches from a card titled "Volume, 24h" holding a
/// rolling-window figure eight times larger. Both numbers were right and
/// nothing said they measured different things.
///
/// THE ORDER WAS NOT WRONG, and it was checked against Arc rather than reasoned
/// about. Walking the last five days of Swap logs on both Uniswap lines at head
/// block 20,387,561 (2026-09-11T23:34:35Z) and bucketing them by ISO UTC date -
/// a different computation from `foldDaily`'s floor division, on purpose - gave
/// 8 Sep $202,998.81 / 1,272 swaps, 9 Sep $76,447.55 / 583, 10 Sep $54,805.61 /
/// 410, and `foldDaily` put each of those at the index whose label names that
/// day, oldest at [0], the latest complete day at the right edge. The axis
/// labels in the report were read across the SEAM BETWEEN THE TWO CARDS: each
/// card ends at Sep 10 and the next begins at Sep 2, so a crop spanning the gap
/// shows "Sep 10" then "Sep 2" and reads as a reversed series.
///
/// The three days above are the fixtures below, so this file is also the record
/// of that reconciliation.
import assert from "node:assert/strict";
import {describe, it} from "node:test";

import {formatCompactUsd} from "./arc";
import {dailySeries, dayLabelUtc, dayShortUtc, deltaFromPrior} from "./dailyBars";
import {foldDaily} from "./padStats";

const DAY = 86_400;
const utc = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / 1_000;

/// The three days measured on Arc, in 6dp USDC.
const SEP8 = {dayStartSec: utc(2026, 9, 8), volumeUsdc6: 202_998_810_000n, swapCount: 1_272};
const SEP9 = {dayStartSec: utc(2026, 9, 9), volumeUsdc6: 76_447_550_000n, swapCount: 583};
const SEP10 = {dayStartSec: utc(2026, 9, 10), volumeUsdc6: 54_805_610_000n, swapCount: 410};
const MEASURED = [SEP8, SEP9, SEP10];

const volume = (b: {volumeUsdc6: bigint}) => b.volumeUsdc6;
const swaps = (b: {swapCount: number}) => BigInt(b.swapCount);
const count = (v: bigint) => Number(v).toLocaleString("en-US");

describe("the bars run oldest to newest", () => {
  it("keeps the buckets in the order it was given them", () => {
    const s = dailySeries(MEASURED, volume, formatCompactUsd);
    assert.ok(s);
    assert.deepEqual(
      s.marks.map((m) => m.dayStartSec),
      [SEP8.dayStartSec, SEP9.dayStartSec, SEP10.dayStartSec]
    );
    assert.ok(
      s.marks.every((m, i) => i === 0 || m.dayStartSec > s.marks[i - 1].dayStartSec),
      "the series is not ascending, so the axis labels name the wrong ends"
    );
  });

  // The axis prints the first and last marks, so this is the assertion behind
  // "Sep 8 on the left, Sep 10 on the right".
  it("puts the oldest day at the left end and the newest at the right", () => {
    const s = dailySeries(MEASURED, volume, formatCompactUsd);
    assert.ok(s);
    assert.equal(dayShortUtc(s.marks[0].dayStartSec), "Sep 8");
    assert.equal(dayShortUtc(s.marks[s.latestIndex].dayStartSec), "Sep 10");
  });
});

describe("the readout names the day its own bar holds", () => {
  // THE DEFECT THAT WAS SUSPECTED. A label built off anything but the bucket's
  // own `dayStartSec` - an index, a reversed copy, a second array - is how a
  // tooltip ends up naming a day that belongs to a different bar.
  it("labels and values every mark off the bucket it came from", () => {
    const s = dailySeries(MEASURED, volume, formatCompactUsd);
    assert.ok(s);
    for (const [i, b] of MEASURED.entries()) {
      assert.equal(s.marks[i].label, dayLabelUtc(b.dayStartSec));
      assert.equal(s.marks[i].value, formatCompactUsd(b.volumeUsdc6));
    }
    // Spelled out against the measured chain figures, so a silent re-indexing
    // has to survive the actual numbers rather than a self-consistent identity.
    assert.deepEqual(
      s.marks.map((m) => [dayShortUtc(m.dayStartSec), m.value]),
      [
        ["Sep 8", "$203.0K"],
        ["Sep 9", "$76.4K"],
        ["Sep 10", "$54.8K"],
      ]
    );
  });

  it("counts swaps off the same buckets", () => {
    const s = dailySeries(MEASURED, swaps, count);
    assert.ok(s);
    assert.deepEqual(
      s.marks.map((m) => [dayShortUtc(m.dayStartSec), m.value]),
      [
        ["Sep 8", "1,272"],
        ["Sep 9", "583"],
        ["Sep 10", "410"],
      ]
    );
  });
});

describe("the headline is the period total", () => {
  // 🔴 THE REPORTED BUG, AS ONE ASSERTION. The card's figure used to be
  // `format(vals[vals.length - 1])`.
  it("sums the days drawn rather than printing the last of them", () => {
    const s = dailySeries(MEASURED, volume, formatCompactUsd);
    assert.ok(s);
    const summed = MEASURED.reduce((a, b) => a + b.volumeUsdc6, 0n);
    assert.equal(s.total, formatCompactUsd(summed));
    assert.equal(s.total, "$334.3K");
    assert.notEqual(s.total, s.marks[s.latestIndex].value, "the headline is the last bar again");
  });

  it("states how many days that total covers", () => {
    const s = dailySeries(MEASURED, volume, formatCompactUsd);
    assert.ok(s);
    assert.equal(s.days, MEASURED.length);
  });

  it("sums swaps the same way", () => {
    const s = dailySeries(MEASURED, swaps, count);
    assert.ok(s);
    assert.equal(s.total, "2,265");
  });
});

describe("the highlighted bar is the latest complete day", () => {
  it("marks the last bar and only the last bar", () => {
    const s = dailySeries(MEASURED, volume, formatCompactUsd);
    assert.ok(s);
    assert.equal(s.latestIndex, MEASURED.length - 1);
    assert.deepEqual(s.marks.map((m) => m.latest), [false, false, true]);
    assert.equal(s.marks[s.latestIndex].dayStartSec, SEP10.dayStartSec);
  });

  // `foldDaily` never emits the day in progress, so the last bucket it hands
  // over IS the latest complete UTC day. This pins the two together: if the
  // fold ever started drawing today, the highlight would silently move to it.
  it("is the last complete UTC day and never the day in progress", () => {
    const swapsIn = [SEP8, SEP9, SEP10].map((b) => ({
      pool: "0xp",
      block: 1,
      tsSec: b.dayStartSec + 3_600,
      usdc6: b.volumeUsdc6,
      token18: 0n,
    }));
    // Mid-morning on 11 September, the shape of the live page.
    const now = utc(2026, 9, 11) + 10 * 3_600;
    const bars = foldDaily([...swapsIn, {pool: "0xp", block: 2, tsSec: now - 60, usdc6: 9n, token18: 0n}], now);
    const s = dailySeries(bars, volume, formatCompactUsd);
    assert.ok(s);
    assert.equal(s.marks[s.latestIndex].dayStartSec, utc(2026, 9, 10));
    assert.ok(
      s.marks.every((m) => m.dayStartSec < utc(2026, 9, 11)),
      "the day in progress is being drawn as though it were complete"
    );
  });
});

describe("day boundaries are UTC", () => {
  // Without `timeZone: "UTC"` this formats in the runner's zone, and a midnight
  // UTC instant is the PREVIOUS calendar day everywhere west of Greenwich - so
  // the bar holding 10 September's trades would be captioned "Sep 9" for most
  // of the Americas. The suite has to catch that in whatever zone it runs in.
  it("names the day the bucket opens, not the reader's local day", () => {
    assert.equal(dayShortUtc(utc(2026, 9, 10)), "Sep 10");
    assert.ok(dayLabelUtc(utc(2026, 9, 10)).includes("Sep 10"));
  });

  it("holds the whole UTC day, to its last second", () => {
    assert.equal(dayShortUtc(utc(2026, 9, 10) + DAY - 1), "Sep 10");
    assert.equal(dayShortUtc(utc(2026, 9, 10) + DAY), "Sep 11");
  });
});

describe("a day with no measurement is a gap, not a zero", () => {
  // The two absences are different and only one of them is a fact. A day INSIDE
  // the walked range that saw no trades was measured and really is zero, and
  // `foldDaily` emits it so the row keeps its spacing. A day this layer was
  // never handed is a day nobody read, and inventing a zero bar for it would be
  // a claim about trading that never happened.
  it("draws exactly the buckets it was given and invents none between them", () => {
    const s = dailySeries([SEP8, SEP10], volume, formatCompactUsd);
    assert.ok(s);
    assert.equal(s.marks.length, 2);
    assert.ok(
      !s.marks.some((m) => m.dayStartSec === SEP9.dayStartSec),
      "a day the caller did not measure was filled in as a zero"
    );
  });

  it("does not pad a young pad back to the full window", () => {
    const three = [SEP8, SEP9, SEP10].map((b) => ({
      pool: "0xp",
      block: 1,
      tsSec: b.dayStartSec + 3_600,
      usdc6: b.volumeUsdc6,
      token18: 0n,
    }));
    // Fourteen days asked for, three days of pad to show.
    const bars = foldDaily(three, utc(2026, 9, 11) + 10 * 3_600, 14);
    assert.equal(bars.length, 3);
    assert.equal(dailySeries(bars, volume, formatCompactUsd)?.marks.length, 3);
  });

  // A quiet day that WAS walked still draws, at zero height, which the renderer
  // turns into a hairline.
  it("keeps a measured zero day in the row", () => {
    const quiet = {dayStartSec: utc(2026, 9, 9), volumeUsdc6: 0n, swapCount: 0};
    const s = dailySeries([SEP8, quiet, SEP10], volume, formatCompactUsd);
    assert.ok(s);
    assert.equal(s.marks.length, 3);
    assert.equal(s.marks[1].heightPct, 0);
  });
});

describe("a figure that could not be read is withheld", () => {
  // `readPadStats` returns `daily: []` both for a pad with no complete day yet
  // and for a log walk that FAILED. Neither is "nothing traded", so there is no
  // card to draw - the caller renders nothing rather than a $0 headline over an
  // empty row.
  it("has nothing to say about an empty series", () => {
    assert.equal(dailySeries([], volume, formatCompactUsd), null);
  });
});

describe("the change against the prior day", () => {
  it("reads as a signed percentage of the day before", () => {
    const s = dailySeries(MEASURED, volume, formatCompactUsd);
    assert.ok(s);
    assert.equal(s.marks[1].delta, "-62.3% from prior day");
    assert.equal(s.marks[2].delta, "-28.3% from prior day");
  });

  it("marks a rise with a sign", () => {
    assert.equal(deltaFromPrior(200n, 100n), "+100.0% from prior day");
  });

  // The first bar's prior day is outside the window. Reaching for it would
  // compare a drawn day against an undrawn one.
  it("says nothing for the first bar, which has no prior day in the window", () => {
    const s = dailySeries(MEASURED, volume, formatCompactUsd);
    assert.ok(s);
    assert.equal(s.marks[0].delta, null);
  });

  // Every change from nothing is infinite. "+0.0%" would be inventing a
  // measurement out of an absence, and on a quiet pad this is a common day.
  it("withholds a percentage of zero rather than printing one", () => {
    assert.equal(deltaFromPrior(500n, 0n), null);
    const s = dailySeries(
      [
        {dayStartSec: utc(2026, 9, 8), volumeUsdc6: 0n, swapCount: 0},
        SEP9,
      ],
      volume,
      formatCompactUsd
    );
    assert.ok(s);
    assert.equal(s.marks[1].delta, null);
  });

  // A real day that traded nothing after a day that did IS -100%, and that is a
  // measurement rather than an absence.
  it("prints a fall to nothing", () => {
    assert.equal(deltaFromPrior(0n, 100n), "-100.0% from prior day");
  });
});

describe("bar heights are scaled to the series' own best day", () => {
  it("gives the tallest day the full height", () => {
    const s = dailySeries(MEASURED, volume, formatCompactUsd);
    assert.ok(s);
    assert.equal(s.marks[0].heightPct, 100);
    assert.ok(s.marks[2].heightPct > 0 && s.marks[2].heightPct < 100);
  });
});
