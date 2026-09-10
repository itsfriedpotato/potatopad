import {describe, it} from "node:test";
import assert from "node:assert/strict";

import {foldCashSeries, type CashSnapshot} from "./fills";
import {
  cashChartCaption,
  cashChartView,
  cashSegments,
  snapshotAgeDays,
  STALE_AFTER_DAYS,
} from "./cashChart";

/*//////////////////////////////////////////////////////////////////////////
    WHAT THE CHART IS ALLOWED TO DRAW

    🔴 EVERY TEST HERE GUARDS A RULE THAT COLLAPSES INTO "DRAW THE POINTS YOU
    HAVE" IF NOBODY IS LOOKING, AND THE RESULT LOOKS FINE. That is the whole
    reason they exist: a chart that gets all four wrong renders a smooth line
    and tells somebody their wallet was empty until the day we started
    watching. Nothing on screen would look broken, so nothing but a test can
    catch it.

    No store, no clock, no React. `nowMs` and the heartbeat are passed in.
//////////////////////////////////////////////////////////////////////////*/

const WHO = "0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4";
const DAY_MS = 86_400_000;

/// A day index to `YYYY-MM-DD`, so the fixtures read as offsets rather than as
/// dates somebody has to check a calendar for.
const day = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);

function snap(dayNo: number, usdc6: string): CashSnapshot {
  return {address: WHO, day: day(dayNo), usdc6, block: 1000 + dayNo, tsSec: dayNo * 86_400};
}

/// A heartbeat carrying only what this module reads.
const beat = (lastSnapshotDay: string | null) => ({lastSnapshotDay});

const NOW_DAY = 20_000;
const NOW_MS = NOW_DAY * DAY_MS;

/*//////////////////////////////////////////////////////////////////////////
    RULE 1: NEVER SAMPLED IS NOT AN EMPTY CHART
//////////////////////////////////////////////////////////////////////////*/

describe("a wallet nobody looked at is not a wallet that held nothing", () => {
  it("🔴 reports never-observed rather than an empty series", () => {
    // Drawing this as a blank axis says "this wallet always held nothing",
    // which is the exact sentence the snapshot table was built to avoid.
    const view = cashChartView(foldCashSeries([]), beat(day(NOW_DAY)), NOW_MS);
    assert.equal(view.kind, "never-observed");
  });

  it("keeps never-observed distinct from not-collecting", () => {
    // Two different facts about the indexer and they send a reader different
    // places: one is "we have never seen you trade", the other is "this
    // deployment is not sampling at all". A union with one absent state would
    // have to pick one and be wrong half the time.
    const noKeeper = cashChartView(foldCashSeries([]), beat(null), NOW_MS);
    const noWallet = cashChartView(foldCashSeries([]), beat(day(NOW_DAY)), NOW_MS);
    assert.equal(noKeeper.kind, "not-collecting");
    assert.equal(noWallet.kind, "never-observed");
    assert.notEqual(noKeeper.kind, noWallet.kind);
  });
});

/*//////////////////////////////////////////////////////////////////////////
    RULE 4: THE SNAPSHOT PASS HAS ITS OWN HEARTBEAT
//////////////////////////////////////////////////////////////////////////*/

describe("the collector is checked before the series", () => {
  it("🔴 draws nothing at all when no snapshot pass has finished", () => {
    // Not an empty frame, not an axis, not a spinner. The feature does not
    // exist on this deployment yet, and an empty frame invites somebody to
    // read their balance as zero.
    for (const hb of [beat(null), beat(undefined as unknown as string | null), null]) {
      assert.equal(cashChartView(foldCashSeries([]), hb, NOW_MS).kind, "not-collecting");
    }
  });

  it("🔴 says not-collecting even when points exist", () => {
    // ORDER IS THE POINT. Checking the series first would report a live chart
    // on a deployment whose snapshot pass is dead, drawing a stale line under a
    // page that looks fresh. "No collector" explains an empty series; the
    // reverse is not true.
    const series = foldCashSeries([snap(NOW_DAY - 1, "100"), snap(NOW_DAY, "200")]);
    assert.equal(cashChartView(series, beat(null), NOW_MS).kind, "not-collecting");
  });

  it("treats an absent column the same as null", () => {
    // `lastSnapshotDay` is optional because it was added after the table
    // shipped, so a database without the migration returns no key at all.
    assert.equal(cashChartView(foldCashSeries([]), {}, NOW_MS).kind, "not-collecting");
  });
});

describe("snapshot staleness is measured on its own clock", () => {
  it("counts days behind", () => {
    assert.equal(snapshotAgeDays(day(NOW_DAY), NOW_MS), 0);
    assert.equal(snapshotAgeDays(day(NOW_DAY - 1), NOW_MS), 1);
    assert.equal(snapshotAgeDays(day(NOW_DAY - 9), NOW_MS), 9);
  });

  it("returns null when it cannot be said, never zero", () => {
    // Zero would read as "sampled today", which is the opposite of not knowing.
    assert.equal(snapshotAgeDays(null, NOW_MS), null);
    assert.equal(snapshotAgeDays(undefined, NOW_MS), null);
    assert.equal(snapshotAgeDays("not a day", NOW_MS), null);
    assert.equal(snapshotAgeDays("2026-13-45", NOW_MS), null);
    assert.equal(snapshotAgeDays(day(NOW_DAY), NaN), null);
  });

  it("clamps clock skew rather than reporting a negative age", () => {
    // A keeper a few hours ahead across a UTC boundary is ordinary. "-1 days
    // behind" is not a thing to put on a page.
    assert.equal(snapshotAgeDays(day(NOW_DAY + 1), NOW_MS), 0);
  });
});

/*//////////////////////////////////////////////////////////////////////////
    RULE 3: A GAP IS A BREAK, A ZERO IS A READING
//////////////////////////////////////////////////////////////////////////*/

describe("a missing day breaks the line and a sampled zero does not", () => {
  it("keeps consecutive days in one segment", () => {
    const segs = cashSegments([snap(10, "1"), snap(11, "2"), snap(12, "3")]);
    assert.equal(segs.length, 1);
    assert.equal(segs[0].points.length, 3);
  });

  it("🔴 splits on a missing day", () => {
    // A line drawn across day 11 asserts a balance that was never read.
    const segs = cashSegments([snap(10, "1"), snap(12, "3")]);
    assert.equal(segs.length, 2);
    assert.deepEqual(segs.map((s) => s.points.length), [1, 1]);
  });

  it("🔴 does NOT split on a zero, because a zero was observed", () => {
    // The split is on the CALENDAR, not the values. A wallet that genuinely
    // emptied has a real reading at the floor, and breaking there would hide a
    // fact instead of a hole.
    const segs = cashSegments([snap(10, "500"), snap(11, "0"), snap(12, "500")]);
    assert.equal(segs.length, 1, "a sampled zero is a reading, not a gap");
    assert.equal(segs[0].points[1].usdc6, "0");
  });

  it("splits repeatedly across several holes", () => {
    const segs = cashSegments([snap(1, "a"), snap(2, "b"), snap(9, "c"), snap(20, "d"), snap(21, "e")]);
    assert.deepEqual(segs.map((s) => s.points.length), [2, 1, 2]);
  });

  it("drops a day that cannot be placed, without joining what it separated", () => {
    // Guessing where an unparseable day goes is worse than leaving it out, and
    // it must not silently merge two runs that are genuinely apart.
    const bad = {...snap(11, "x"), day: "whenever"};
    const segs = cashSegments([snap(10, "1"), bad, snap(12, "3")]);
    assert.equal(segs.length, 2);
    assert.ok(!segs.flatMap((s) => s.points).some((p) => p.day === "whenever"));
  });

  it("handles an empty list", () => {
    assert.deepEqual(cashSegments([]), []);
  });
});

/*//////////////////////////////////////////////////////////////////////////
    RULE 2: THE AXIS DOES NOT START WHERE THE DATA STARTS
//////////////////////////////////////////////////////////////////////////*/

describe("the left edge is what we looked at, not what the wallet did", () => {
  it("carries observedFrom rather than leaving it to be derived", () => {
    // An axis derived from the rows silently claims the wallet held nothing
    // before its first sample. It did not: nobody was looking. There is no null
    // to trip over here, only an axis that quietly starts in the wrong place,
    // which is why the field is surfaced rather than inferred.
    const series = foldCashSeries([snap(100, "5"), snap(101, "6")]);
    const view = cashChartView(series, beat(day(NOW_DAY)), NOW_MS);
    assert.equal(view.kind, "observed");
    if (view.kind !== "observed") return;
    assert.equal(view.observedFrom, day(100));
    assert.equal(view.observedTo, day(101));
  });

  it("reports the gap count alongside the breaks", () => {
    const series = foldCashSeries([snap(100, "5"), snap(103, "6")]);
    const view = cashChartView(series, beat(day(NOW_DAY)), NOW_MS);
    assert.equal(view.kind, "observed");
    if (view.kind !== "observed") return;
    assert.equal(view.gapDays, 2, "101 and 102 were not read");
    assert.equal(view.segments.length, 2, "and the line breaks there");
  });
});

/*//////////////////////////////////////////////////////////////////////////
    THE CAPTION
//////////////////////////////////////////////////////////////////////////*/

describe("the caption reports absences and never completeness", () => {
  const clean = foldCashSeries([snap(NOW_DAY - 2, "1"), snap(NOW_DAY - 1, "2"), snap(NOW_DAY, "3")]);

  it("🔴 says nothing when there is nothing to report", () => {
    // Not "complete". This module has no way to guarantee a series is whole,
    // and a reassurance it cannot back is worse than silence.
    const view = cashChartView(clean, beat(day(NOW_DAY)), NOW_MS);
    assert.equal(cashChartCaption(view), null);
  });

  it("names missing days", () => {
    const view = cashChartView(foldCashSeries([snap(NOW_DAY - 3, "1"), snap(NOW_DAY, "2")]), beat(day(NOW_DAY)), NOW_MS);
    assert.match(cashChartCaption(view) ?? "", /2 days not read/);
  });

  it("uses the singular for one day", () => {
    const view = cashChartView(foldCashSeries([snap(NOW_DAY - 2, "1"), snap(NOW_DAY, "2")]), beat(day(NOW_DAY)), NOW_MS);
    assert.match(cashChartCaption(view) ?? "", /1 day not read/);
  });

  it("stays quiet about one day behind, which is the healthy state", () => {
    // A daily sampler is a day behind every morning until it runs. Warning
    // about that puts a caption on a healthy chart forever.
    const view = cashChartView(clean, beat(day(NOW_DAY - 1)), NOW_MS);
    assert.equal(cashChartCaption(view), null);
  });

  it("reports a collector that has stopped", () => {
    const view = cashChartView(clean, beat(day(NOW_DAY - 5)), NOW_MS);
    assert.match(cashChartCaption(view) ?? "", /last sampled 5 days ago/);
    assert.ok(STALE_AFTER_DAYS === 2);
  });

  it("reports both at once", () => {
    const holed = foldCashSeries([snap(NOW_DAY - 9, "1"), snap(NOW_DAY - 5, "2")]);
    const line = cashChartCaption(cashChartView(holed, beat(day(NOW_DAY - 5)), NOW_MS)) ?? "";
    assert.match(line, /not read/);
    assert.match(line, /last sampled/);
  });

  it("says nothing for the two states that draw no line", () => {
    assert.equal(cashChartCaption({kind: "not-collecting"}), null);
    assert.equal(cashChartCaption({kind: "never-observed"}), null);
  });

  it("stays on one line with no dashes", () => {
    const holed = foldCashSeries([snap(NOW_DAY - 9, "1"), snap(NOW_DAY - 5, "2")]);
    const line = cashChartCaption(cashChartView(holed, beat(day(NOW_DAY - 5)), NOW_MS)) ?? "";
    assert.ok(line.length <= 60, `${line.length} chars: ${line}`);
    assert.ok(!/—|–|--/.test(line));
  });
});

/*//////////////////////////////////////////////////////////////////////////
    THE WHOLE PATH, THROUGH THE REAL FOLD
//////////////////////////////////////////////////////////////////////////*/

describe("a realistic series survives the round trip", () => {
  it("folds, decides and segments together", () => {
    // Ten days sampled, three of them missed, one of them a genuine zero.
    const rows = [
      snap(200, "1000000"),
      snap(201, "0"),
      snap(202, "500000"),
      // 203, 204, 205 not read
      snap(206, "750000"),
      snap(207, "800000"),
    ];
    const view = cashChartView(foldCashSeries(rows), beat(day(207)), 207 * DAY_MS);
    assert.equal(view.kind, "observed");
    if (view.kind !== "observed") return;

    assert.equal(view.observedFrom, day(200));
    assert.equal(view.gapDays, 3);
    assert.deepEqual(view.segments.map((s) => s.points.length), [3, 2]);
    // The zero stayed inside the first run rather than breaking it.
    assert.equal(view.segments[0].points[1].usdc6, "0");
    assert.equal(view.staleDays, 0);
    assert.match(cashChartCaption(view) ?? "", /3 days not read/);
  });

  it("does not care what order the rows arrive in", () => {
    // The store returns oldest first, but a fold that depended on that would
    // break silently against a driver that does not promise it.
    const jumbled = [snap(202, "3"), snap(200, "1"), snap(201, "2")];
    const view = cashChartView(foldCashSeries(jumbled), beat(day(202)), 202 * DAY_MS);
    assert.equal(view.kind, "observed");
    if (view.kind !== "observed") return;
    assert.equal(view.segments.length, 1);
    assert.deepEqual(view.segments[0].points.map((p) => p.usdc6), ["1", "2", "3"]);
  });
});

/*//////////////////////////////////////////////////////////////////////////
    ONE READING IS NOT A HISTORY
//////////////////////////////////////////////////////////////////////////*/

describe("a single sample is a sentence, not a chart", () => {
  it("🔴 reports `single` rather than an observed series of one", () => {
    // Drawn as a series, one sample is a dot floating in an empty plot area and
    // reads as a rendering fault. Observed, and it looks broken.
    const view = cashChartView(foldCashSeries([snap(NOW_DAY, "226950000")]), beat(day(NOW_DAY)), NOW_MS);
    assert.equal(view.kind, "single");
    if (view.kind !== "single") return;
    assert.equal(view.day, day(NOW_DAY));
    assert.equal(view.usdc6, "226950000");
  });

  it("🔴 is the state every wallet passes through on its first sampled day", () => {
    // Not a rare edge: on the day the snapshot pass is finally scheduled, this
    // is what every profile on the site shows at once.
    const view = cashChartView(foldCashSeries([snap(NOW_DAY, "0")]), beat(day(NOW_DAY)), NOW_MS);
    assert.equal(view.kind, "single");
  });

  it("two readings either side of a gap are NOT single", () => {
    // That is a real span with a hole in it: two dots at two times, which says
    // something. One point says only "we looked once".
    const view = cashChartView(foldCashSeries([snap(NOW_DAY - 5, "1"), snap(NOW_DAY, "2")]), beat(day(NOW_DAY)), NOW_MS);
    assert.equal(view.kind, "observed");
    if (view.kind !== "observed") return;
    assert.equal(view.segments.length, 2);
  });

  it("two consecutive readings draw a real line", () => {
    const view = cashChartView(foldCashSeries([snap(NOW_DAY - 1, "1"), snap(NOW_DAY, "2")]), beat(day(NOW_DAY)), NOW_MS);
    assert.equal(view.kind, "observed");
  });

  it("still refuses when the collector is not running", () => {
    // The collector check comes first, so one stale reading on a dead keeper is
    // not-collecting rather than single.
    assert.equal(cashChartView(foldCashSeries([snap(NOW_DAY, "1")]), beat(null), NOW_MS).kind, "not-collecting");
  });

  it("has no caption, because the date carries it", () => {
    const view = cashChartView(foldCashSeries([snap(NOW_DAY, "1")]), beat(day(NOW_DAY)), NOW_MS);
    assert.equal(cashChartCaption(view), null);
  });
});
