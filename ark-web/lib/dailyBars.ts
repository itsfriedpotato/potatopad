/// Everything the daily bar cards on /stats draw, as finished strings.
///
/// WHY THIS IS NOT IN THE PAGE, and it is the same argument `padFigures` makes
/// one file over. The rules that matter here are invisible to a typecheck and
/// to a 200: that the bars run oldest to newest, that the highlighted one is
/// the latest COMPLETE day, that the hovered readout names the day its own bar
/// holds, and that the headline is the sum of the days actually drawn rather
/// than one of them. A renderer can satisfy the types and get every one of
/// those wrong, so they are asserted here, without a DOM.
///
/// 🔴 THE HEADLINE USED TO BE THE LAST BAR, AND THAT IS THE BUG THIS FILE WAS
/// WRITTEN FOR. A card titled "Volume" printed $54.8K - the newest bar - three
/// inches from a card titled "Volume, 24h" printing $443.3K. Both were correct
/// and they measured different things: one calendar day against a rolling
/// window ending now. Two numbers that far apart under near-identical labels
/// read as a site that cannot add up, which is worse than either figure is
/// worth. The headline is now the PERIOD TOTAL, which is the one figure a
/// reader can check against the bars underneath it by eye.
///
/// FINISHED STRINGS, NOT VALUES, and that is deliberate the same way
/// components/ChartCursor.tsx is. The hover card is a client component; if it
/// received bigints it would need `formatCompactUsd`, the 1e6 scale and the
/// percentage arithmetic shipped to the browser, which is a second
/// implementation of formatting that agrees with the server's until somebody
/// edits one of them. It receives text.
import type {DailyBucket} from "@/lib/padStats";

/// One bar, and the readout that belongs to it.
export type DailyMark = {
  /// Midnight UTC opening the day this bar counts. Carried so a caller can key
  /// on it and so a test can assert the label against it.
  dayStartSec: number;
  /// Weekday and date, in UTC. The zone is not decoration: a reader in UTC-7
  /// hovering a bar at 6pm would otherwise be shown yesterday's name on today's
  /// data, and the whole series is bucketed on UTC midnights.
  label: string;
  /// The bar's own figure, already formatted by the caller's `format`.
  value: string;
  /// Height against the series maximum, 0 to 100. The scale is the series' own
  /// best day; there is no y-axis, so this is the only thing the height means.
  heightPct: number;
  /// "-17.8% from prior day", or null.
  ///
  /// NULL RATHER THAN A ZERO OR AN INFINITY, which is the same rule the rest of
  /// this page keeps. The first bar has no prior day INSIDE THE WINDOW, and
  /// reaching outside it for one would compare a drawn day against an undrawn
  /// one. A prior day of zero has no percentage at all - every change from
  /// nothing is infinite - and printing "+0.0%" or "∞%" there would be inventing
  /// a measurement out of an absence.
  delta: string | null;
  /// The latest complete UTC day: the last element, and the highlighted bar.
  latest: boolean;
};

export type DailySeries = {
  /// OLDEST FIRST. The axis labels, the highlight and every readout are indexed
  /// off this order, so it is asserted rather than assumed.
  marks: DailyMark[];
  /// The sum over the days drawn, formatted. The headline.
  total: string;
  /// How many days that total covers, so the figure beside it can state its own
  /// window instead of being a third unlabelled volume on a page that already
  /// carries a 24-hour one and an all-time one.
  days: number;
  /// Always `marks.length - 1`. Named so the renderer reads an index rather
  /// than re-deriving "the last one is the special one" at each use.
  latestIndex: number;
};

/// Weekday and date for a UTC midnight, in UTC.
///
/// `timeZone: "UTC"` is load-bearing and not a default. Without it this formats
/// in the RUNNER's zone, which for a midnight-UTC instant is the previous
/// calendar day for every reader west of Greenwich - so the bar holding
/// 10 September's trades would be captioned "Sep 9" for most of the Americas.
export function dayLabelUtc(dayStartSec: number): string {
  return new Date(dayStartSec * 1000).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/// The short form, for the two axis labels at the ends of the row.
export function dayShortUtc(dayStartSec: number): string {
  return new Date(dayStartSec * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/// One day against the day before it, as a signed percentage.
///
/// KEPT IN BIGINT UNTIL THE LAST STEP, the same way the bar heights are. These
/// are 6dp dollar amounts and a busy day on this pad already passes 2^53, so
/// `Number(v) / Number(prev)` would be doing the division on values that have
/// already lost their low digits.
export function deltaFromPrior(v: bigint, prev: bigint): string | null {
  if (prev === 0n) return null;
  // Scaled by 1000 so one decimal survives the integer division, then divided
  // by 10 at the end. Truncation toward zero costs at most a tenth of a point,
  // which is below the precision the string claims.
  const tenths = Number(((v - prev) * 1_000n) / prev) / 10;
  const sign = tenths > 0 ? "+" : "";
  return `${sign}${tenths.toFixed(1)}% from prior day`;
}

/// Turn the buckets into the marks one card draws.
///
/// NULL FOR AN EMPTY SERIES rather than an empty chart. `readPadStats` hands
/// back `daily: []` both when the pad has no complete day yet and when the log
/// walk FAILED, and neither of those is "the pad traded nothing". A card drawn
/// with no bars and a headline of $0 would state the second.
///
/// THE BUCKETS ARE DRAWN EXACTLY AS GIVEN. Nothing here pads the series out to
/// a fixed width: `foldDaily` starts at the first day that actually traded, so
/// a pad four days old draws four bars rather than ten fabricated zeros and a
/// short history looks short instead of looking like a collapse. A quiet day
/// INSIDE the range is a different thing - it was walked and it really was
/// zero - and `foldDaily` emits it, so it draws as the hairline the renderer
/// gives a zero.
export function dailySeries(
  buckets: readonly DailyBucket[],
  value: (b: DailyBucket) => bigint,
  format: (v: bigint) => string
): DailySeries | null {
  if (buckets.length === 0) return null;

  const vals = buckets.map(value);
  const max = vals.reduce((a, b) => (b > a ? b : a), 0n);
  const total = vals.reduce((a, b) => a + b, 0n);
  const last = buckets.length - 1;

  const marks = buckets.map((b, i) => ({
    dayStartSec: b.dayStartSec,
    // Off the bucket's OWN dayStartSec, never off the index. The readout naming
    // a different day from the bar it is attached to is the defect this chart
    // was reported for, and deriving both from one field is what makes it
    // impossible rather than unlikely.
    label: dayLabelUtc(b.dayStartSec),
    value: format(vals[i]),
    heightPct: max === 0n ? 0 : Number((vals[i] * 1_000n) / max) / 10,
    delta: i === 0 ? null : deltaFromPrior(vals[i], vals[i - 1]),
    latest: i === last,
  }));

  return {marks, total: format(total), days: buckets.length, latestIndex: last};
}
