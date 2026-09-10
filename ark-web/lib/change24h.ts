/// The 24-hour move, and a shape to draw it with, out of the index's own price
/// series.
///
/// WHY THIS IS SERVER-SIDE. The series is 60 points per token across 534
/// tokens; forwarding it to the browser to compute a percentage would ship
/// megabytes to render a number and a 40-pixel line. Both come out of these
/// pure functions on the server, and only the results cross.
///
/// WHY THE STALENESS GUARD IS THE POINT OF THE FILE. An index pass is a
/// snapshot, and this one has been six days behind its own chain. A "24h
/// change" computed off a series that ends six days ago is the change over a
/// day that ended six days ago, printed in green or red beside a live price -
/// a wrong number wearing the confidence of a right one, which is the single
/// thing this codebase refuses everywhere. So both functions return null unless
/// the series actually reaches the window they claim, and the column renders a
/// dash rather than a figure. When the indexer runs, they light up on their own.

/// One point of the index's series. `t` is seconds and fractional - the indexer
/// writes it from a float - and `p` is the 18dp-scaled USDC price as a string.
export type SeriesPoint = {t: number; p: string};

const DAY = 86_400;

/// How far from exactly 24 hours ago the baseline may sit and still be called a
/// 24-hour change.
///
/// Three hours, and it is a compromise with a reason on both sides. The index
/// samples about every 1.4 hours at the median, so demanding a point within
/// minutes of the boundary would throw away most tokens on sampling luck alone.
/// Allowing a whole day would let a 30-hour move be labelled 24h. Three hours
/// is wide enough to survive two missed samples and narrow enough that the
/// label stays true to within about 12%.
const BASELINE_TOLERANCE = 3 * 3_600;

/// How stale the series' newest point may be before this refuses to speak.
///
/// Also three hours. A series whose last point is older than that is not
/// describing the present, and its "change" would be a historical fact rendered
/// as a live one.
const FRESHNESS_TOLERANCE = 3 * 3_600;

/// The percentage move over the last 24 hours, or null when the series cannot
/// support the claim.
///
/// `nowSec` is passed rather than read, so this is pure and so the caller
/// decides what "now" means - the page uses its own render time.
/// Which rule picks the baseline, and it depends on what KIND of series this is.
///
/// 🔴 THE DEFAULT IS RIGHT FOR A SAMPLED SERIES AND WRONG FOR AN EVENT SERIES,
/// WHICH IS WHY THIS IS A PARAMETER RATHER THAN A TOLERANCE TWEAK.
///
///   "sampled"  the point closest to the 24-hour boundary from either side,
///              refusing beyond {BASELINE_TOLERANCE}, and refusing outright if
///              the newest point is over {FRESHNESS_TOLERANCE} old. Correct for
///              the token index, which SAMPLES about every 1.4 hours: a point
///              near the boundary always exists, the closer one is the better
///              estimate whichever side it falls on, and a series that stopped
///              being sampled really has stopped describing the present.
///
///   "events"   the most recent point at or before the boundary, however old,
///              and NO freshness gate at all. Correct for a FILLS series, where
///              a point exists only where somebody traded.
///
/// 🔴 BOTH GATES ARE WRONG ON AN EVENT SERIES AND THEY ARE WRONG THE SAME WAY:
/// they read "no data point here" as "we cannot know", when on fills it means
/// "nobody traded here", and a price that nobody traded is a price that did not
/// move. A sampled series going quiet is a broken feed; a token going quiet is
/// a quiet token, and its last trade IS its current price.
///
/// The freshness gate is the harsher of the two in practice. It refuses whenever
/// a token's own last trade is over three hours old, which on this pad is most
/// tokens most of the time - so the column would read "—" for them permanently,
/// with a perfectly healthy keeper.
///
/// WHAT THE DEFAULT COST ON THE LIVE BOARD: the 24h column read "—" on all but
/// two of twenty-five tokens while Volume and Traders beside it were populated,
/// which reads as a broken column rather than as missing data - and it was not
/// missing. $ARCASH had 567 traders and $17.4K of 24h volume and still no
/// figure, purely because nothing traded in that three-hour slot.
///
/// "last-before" is also what an exchange means by 24h change: the last price at
/// or before the cutoff, carried forward. A gap in trading does not make the
/// question unanswerable, it just means the price did not move during it.
export type SeriesKind = "sampled" | "events";

export function change24hPct(
  series: SeriesPoint[] | undefined,
  nowSec: number,
  kind: SeriesKind = "sampled",
): number | null {
  if (!series || series.length < 2) return null;

  const last = series[series.length - 1];
  if (kind === "sampled" && nowSec - last.t > FRESHNESS_TOLERANCE) return null;

  const target = last.t - DAY;
  let best: SeriesPoint | null = null;

  if (kind === "events") {
    // The latest point at or before the boundary. No tolerance: on an event
    // series the gap carries no information about quality, only about whether
    // anybody happened to trade. Refusing when NOTHING precedes the boundary is
    // still right - that is a token younger than a day, which has no 24h move
    // to report rather than one this cannot see.
    for (const pt of series) {
      if (pt.t <= target && (best === null || pt.t > best.t)) best = pt;
    }
    if (!best) return null;
  } else {
    // The point nearest the boundary, from either side. Nearest rather than
    // "last one before" because the series is sampled, not continuous, and the
    // closer point is the better estimate whichever side it falls on.
    let bestGap = Infinity;
    for (const pt of series) {
      const gap = Math.abs(pt.t - target);
      if (gap < bestGap) {
        bestGap = gap;
        best = pt;
      }
    }
    if (!best || bestGap > BASELINE_TOLERANCE) return null;
  }

  // BigInt, because these are 18dp-scaled and a token priced at 1e-9 USDC
  // loses its leading digits through Number well before the division.
  const from = BigInt(best.p);
  const to = BigInt(last.p);
  if (from === 0n) return null;
  // Scaled by 10,000 first so a sub-percent move survives integer division.
  return Number(((to - from) * 10_000n) / from) / 100;
}

/// The last 24 hours as a small array of numbers, ready to become a path.
///
/// Returns null under exactly the same conditions as the change above, so a row
/// can never show a line without a figure or a figure without a line.
///
/// Normalised to 0..1 against its OWN min and max, because a sparkline is a
/// shape and not a scale - there are no axes to read it against, and forty
/// pixels of height cannot carry a dollar value. A flat series returns all
/// 0.5s rather than dividing by a zero range.
export function spark24h(
  series: SeriesPoint[] | undefined,
  nowSec: number,
  maxPoints = 24,
  /// Same meaning as {change24hPct}'s, and it must be passed the SAME value by
  /// any caller that pairs the two. `pairedMove` in lib/board/figures.ts nulls
  /// both when either is null, so a mismatch here shows up as a column that
  /// silently loses figures it could have drawn.
  kind: SeriesKind = "sampled",
): number[] | null {
  if (!series || series.length < 2) return null;
  const last = series[series.length - 1];
  if (kind === "sampled" && nowSec - last.t > FRESHNESS_TOLERANCE) return null;

  const window = series.filter((pt) => pt.t >= last.t - DAY);
  if (window.length < 2) return null;

  // Evenly spaced by INDEX, and the last point is always kept: the newest price
  // is the one the row's own figure is computed from, and a sparkline whose end
  // disagrees with the number beside it reads as a bug.
  const step = Math.max(1, Math.ceil(window.length / maxPoints));
  const taken: SeriesPoint[] = [];
  for (let i = 0; i < window.length; i += step) taken.push(window[i]);
  if (taken[taken.length - 1] !== last) taken.push(last);

  const vals = taken.map((pt) => Number(BigInt(pt.p) / 1_000_000_000n));
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  if (hi === lo) return vals.map(() => 0.5);
  return vals.map((v) => (v - lo) / (hi - lo));
}
