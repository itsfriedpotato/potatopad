/**
 * WHAT A CASH CHART IS ALLOWED TO DRAW, DECIDED BEFORE ANYTHING IS DRAWN.
 *
 * Pure, no React, no store. `foldCashSeries` in ./fills.ts says what was
 * OBSERVED; this says what may be SHOWN, which is a different question with a
 * different failure mode. The fold is about the indexer, and every rule below
 * exists because the honest answer and the pretty answer differ:
 *
 *   never sampled     is not an empty chart
 *   a missing day     is not a flat segment
 *   the first sample  is not the beginning of the wallet
 *   a live fills pass is not a live snapshot pass
 *
 * 🔴 EVERY ONE OF THOSE COLLAPSES INTO "DRAW THE POINTS YOU HAVE" IF NOBODY IS
 * LOOKING, AND THE RESULT LOOKS FINE. That is what makes them worth a module
 * with tests rather than four comments in a component: a chart that gets all
 * four wrong renders a smooth line and tells a person their wallet was empty
 * until the day we started watching. Nothing on screen would look broken.
 */
import type {CashSeries, CashSnapshot, KeeperHeartbeat} from "./fills";

/// One drawable run of days with no hole in it.
///
/// A chart draws one path per segment and never joins two, because the space
/// between them is days nobody read.
export type CashSegment = {points: CashSnapshot[]};

/// What the page may render, as one decision.
///
/// A discriminated union rather than a bag of flags, so a caller cannot render
/// a line and a "never sampled" notice at the same time, and cannot forget one
/// of the branches: TypeScript makes an unhandled `kind` a compile error at the
/// switch rather than a blank area on the page.
export type CashChartView =
  /// 🔴 DRAW NOTHING AT ALL. No snapshot pass has ever finished, so there is no
  /// series and no claim to make about one. Distinct from `never-observed`
  /// below: this is "the collector is not running", that is "the collector is
  /// running and has never seen this wallet". A page must not show a chart
  /// frame, an axis, an empty state or a spinner for this - the feature does not
  /// exist on this deployment yet, and an empty frame invites somebody to
  /// conclude their balance is zero.
  | {kind: "not-collecting"}
  /// The collector runs, but never sampled THIS wallet: it has never appeared in
  /// the fills index, or it entered after the last pass. Its own copy, never an
  /// empty axis.
  | {kind: "never-observed"}
  /// 🔴 EXACTLY ONE READING, WHICH IS NOT A HISTORY AND MUST NOT WEAR A CHART
  /// FRAME. A line needs two points. Drawn as a series, one sample is a single
  /// dot floating in an empty plot area, and it reads as a rendering fault
  /// rather than as the one measurement it is. Observed, and it looks broken.
  ///
  /// This is not an edge case that shows up once: it is THE STATE EVERY WALLET
  /// PASSES THROUGH on the first day the keeper samples it, so on the day the
  /// snapshot pass is finally scheduled it is what every profile on the site
  /// will show at once.
  ///
  /// Two isolated readings with a gap between them are NOT this: that is a real
  /// span with a hole in it, two dots at two times, and it says something. One
  /// point says only "we looked once", which is a sentence and not a picture.
  /// No `staleDays`. The DAY of the only reading is already on screen, and it
  /// answers the same question more directly than an age would: a reader
  /// looking at "one reading on 2026-09-10" in November can see it is old.
  | {kind: "single"; day: string; usdc6: string}
  /// There is something to draw.
  | {
      kind: "observed";
      /// One path per unbroken run. Never concatenated.
      segments: CashSegment[];
      /// The left edge of what we LOOKED AT, which is not the left edge of the
      /// wallet's life. A caller must label the space to its left as unobserved
      /// rather than starting an axis here and saying nothing.
      observedFrom: string;
      observedTo: string;
      /// Days inside the span with no row, for the caption. The count, because
      /// the breaks themselves are already in `segments`.
      gapDays: number;
      /// 🔴 THE SNAPSHOT PASS'S OWN FRESHNESS, NOT THE FILLS PASS'S. See
      /// {snapshotAgeDays}. Null when it cannot be computed.
      staleDays: number | null;
    };

const DAY_MS = 86_400_000;

/// `YYYY-MM-DD` to a day index, or NaN.
///
/// Parsed strictly rather than with `new Date(s)`, which accepts a great deal
/// that is not a day and silently reads some of it in local time.
function dayIndex(day: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return NaN;
  const ms = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.floor(ms / DAY_MS) : NaN;
}

/**
 * How many days behind the snapshot pass is, or null when it cannot be said.
 *
 * 🔴 THIS EXISTS BECAUSE `keeperHealth` WILL LIE ABOUT IT, AND IT WILL LIE
 * CONFIDENTLY. That function answers about the FILLS pass: its heartbeat, its
 * checkpoints, its block. The snapshot pass is a separate walk that can fail on
 * its own - a refused `eth_getBalance` sweep, a migration that has not run, a
 * schedule that was never set - so `keeperHealth` can read `current` while this
 * series has been dead for a week. A chart that gates on the wrong one draws a
 * stale line under a fresh-looking page.
 *
 * Pure over the heartbeat and a clock. `lastSnapshotDay` is optional on the
 * type because the column was added after the table shipped, and absent means
 * the same as null: never sampled.
 */
export function snapshotAgeDays(
  lastSnapshotDay: string | null | undefined,
  nowMs: number,
): number | null {
  if (!lastSnapshotDay) return null;
  const last = dayIndex(lastSnapshotDay);
  if (!Number.isFinite(last) || !Number.isFinite(nowMs)) return null;
  const today = Math.floor(nowMs / DAY_MS);
  // Negative means the keeper's day is ahead of ours, which is clock skew rather
  // than negative staleness. Clamped to 0 so a caller never renders "-1 days
  // behind", and not reported as an error because a few hours of skew across a
  // UTC day boundary is ordinary.
  return Math.max(0, today - last);
}

/// Split points into runs, breaking wherever a day is missing.
///
/// 🔴 A SAMPLED ZERO AND A MISSING DAY MUST NOT LOOK THE SAME. A row carrying
/// `usdc6: "0"` is a real reading: the wallet held nothing that day and the line
/// belongs on the floor. A day with NO ROW is a day nobody read, and a line
/// drawn across it asserts a balance that was never observed. So the split is on
/// the CALENDAR, not on the values: consecutive day numbers stay in one segment
/// and any jump starts a new one.
export function cashSegments(points: readonly CashSnapshot[]): CashSegment[] {
  const out: CashSegment[] = [];
  let run: CashSnapshot[] = [];
  let prev = NaN;

  for (const p of points) {
    const d = dayIndex(p.day);
    // A day that will not parse cannot be placed on an axis, and guessing where
    // it goes is worse than leaving it out. It also must not silently join two
    // runs that are genuinely apart, so it ends the current one.
    if (!Number.isFinite(d)) {
      if (run.length) out.push({points: run});
      run = [];
      prev = NaN;
      continue;
    }
    if (run.length && d !== prev + 1) {
      out.push({points: run});
      run = [];
    }
    run.push(p);
    prev = d;
  }
  if (run.length) out.push({points: run});
  return out;
}

/**
 * The whole decision, from the series and the keeper's own record.
 *
 * ORDER MATTERS AND IT IS NOT ARBITRARY. The collector is checked BEFORE the
 * series, because "no collector" explains an empty series and the reverse is not
 * true. Checking the series first would report `never-observed` on a deployment
 * where the snapshot table is not even being written, which tells a reader
 * something specific and false about their own wallet.
 *
 * `heartbeat` is nullable because a store that has never run has no row, and a
 * store that could not be reached hands back nothing. Both mean the same thing
 * to a chart: do not draw.
 */
export function cashChartView(
  series: CashSeries,
  heartbeat: Pick<KeeperHeartbeat, "lastSnapshotDay"> | null,
  nowMs: number,
): CashChartView {
  if (!heartbeat?.lastSnapshotDay) return {kind: "not-collecting"};
  if (series.state === "never-observed") return {kind: "never-observed"};

  const segments = cashSegments(series.points);
  // A series that folded to "observed" but yields no drawable run is not a
  // chart. Reachable only through unparseable days, which `cashSegments` drops;
  // reported as never-observed rather than as an empty frame, because that is
  // what it is from the reader's side.
  if (segments.length === 0) return {kind: "never-observed"};

  // One reading is a sentence, not a picture. See the `single` branch above.
  // Counted across ALL segments rather than per segment, because two isolated
  // dots either side of a gap do describe a span and this does not.
  const drawable = segments.reduce((n, s) => n + s.points.length, 0);
  if (drawable === 1) {
    const only = segments[0].points[0];
    return {kind: "single", day: only.day, usdc6: only.usdc6};
  }

  return {
    kind: "observed",
    segments,
    // Non-null by the fold's own contract when state is "observed", and
    // defaulted from the points rather than asserted, so a hand-built series in
    // a test cannot produce `null` on an axis.
    observedFrom: series.observedFrom ?? segments[0].points[0].day,
    observedTo: series.observedTo ?? segments[segments.length - 1].points.at(-1)!.day,
    gapDays: series.gaps.length,
    staleDays: snapshotAgeDays(heartbeat.lastSnapshotDay, nowMs),
  };
}

/// How many days behind before a reader is told.
///
/// One day is the ordinary state of a daily sampler: the pass for today may not
/// have run yet, and captioning that as stale would put a warning on a healthy
/// chart every morning. Two is the first number that cannot be explained by the
/// schedule.
export const STALE_AFTER_DAYS = 2;

/// The caption under a drawn series, or null when there is nothing to add.
///
/// 🔴 IT NEVER SAYS THE SERIES IS COMPLETE. The two things it can report are
/// both absences - days nobody read, and a collector that has stopped - and when
/// there is neither it says nothing at all rather than "complete", which would
/// be a guarantee this module has no way to make. The left edge is the caller's
/// to label: see `observedFrom`.
export function cashChartCaption(view: CashChartView): string | null {
  if (view.kind !== "observed") return null;
  const parts: string[] = [];
  if (view.gapDays > 0) {
    parts.push(`${view.gapDays} day${view.gapDays === 1 ? "" : "s"} not read`);
  }
  if (view.staleDays !== null && view.staleDays >= STALE_AFTER_DAYS) {
    parts.push(`last sampled ${view.staleDays} days ago`);
  }
  return parts.length ? `${parts.join(", ")}.` : null;
}
