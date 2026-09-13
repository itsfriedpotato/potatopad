import {ChartCursor, type Mark} from "@/components/ChartCursor";
import {
  denomHasSuffix,
  denomLabel,
  formatDenomPrice,
  formatDenomTotal,
  USD_DENOM,
  type Denomination,
} from "@/lib/denomination";

/// One observation: a price the pool actually printed, and when.
///
/// `p` is QUOTE-BASE-UNITS-per-whole-token scaled by 1e18 - USDC 6dp units on
/// every launch on this pad but one, and ARGUS wei on the one quoted in ARGUS.
/// The expression that produces it has no USDC term in it (see
/// `usdcPerTokenX18` in lib/candles.ts), so the number is right either way and
/// what tells them apart is the `denom` prop below, never this field.
///
/// It crosses as a string because bigint cannot cross a server/client boundary
/// and because these numbers run past 2^53 at ordinary prices. Structurally
/// identical to `PricePoint` in lib/priceSeries.ts, and declared here rather
/// than imported from it because that module is a server-side log walker while
/// this component is also pulled into the CLIENT bundle by
/// components/AdvancedChart.
export type PricePoint = {t: number; p: string};

/// WHERE THE POINTS CAME FROM, which decides what the READOUT may claim.
///
/// This component has two callers and they differ in exactly the way that
/// matters for honesty, so the difference is a prop rather than an assumption:
///
/// - "index" is components/AdvancedChart's fallback on /arc-token. Its series
///   comes from the chain-wide index, which THINS a seven-day series and
///   derives each point's time from block height at the chain's measured
///   cadence. The prices are exact; only their spacing is inferred.
/// - "replay" is app/token, fed by lib/priceSeries.ts, which walks one pool's
///   own logs over a bounded window and takes every timestamp from that log's
///   own `blockTimestamp`. Nothing is thinned and nothing is inferred, so the
///   axis is exact and the readout states its time flatly.
///
/// The prose caption that used to carry this distinction has been cut, so the
/// ONLY thing still separating the two callers is the "approx" the index path
/// stamps on every readout time. That makes it load-bearing rather than a
/// flourish: delete it and an inferred timestamp becomes indistinguishable from
/// a measured one, in the figure a reader is most likely to copy out.
///
/// The default is "index" deliberately. A caller that forgets gets the caveated
/// wording, which is wrong only in being more cautious than it needed to be; the
/// reverse default would let a new caller inherit a claim of exactness it had
/// not earned. It also governs the hover readout: the "index" path prints a
/// point's time as approximate, because for that caller it is.
export type Provenance = "index" | "replay";

/// A price chart built from Uniswap Swap events, not from an index snapshot.
///
/// Every v3 Swap carries `sqrtPriceX96`: the pool price IMMEDIATELY AFTER that
/// trade. So replaying the logs gives prices that genuinely traded, which is the
/// distinction this component exists to hold. The page it replaced said "no
/// price history to chart" and was right at the time: the index records one
/// price per pass, and a line drawn through one observation asserts a stability
/// nothing measured.
///
/// The replay was verified exact rather than assumed: on a live pool the last
/// Swap's sqrtPriceX96 equals that pool's current slot0 to the digit. That
/// equality is also the cheapest check that a caller has wired `usdcIsToken0`
/// the right way round, because the wrong way round draws 1/p without erroring
/// and roughly one Arc token in five sorts below 0x3600 and flips.
///
/// THREE THINGS THE READER IS OWED, all surfaced in the UI rather than left here:
///
/// 1. THE WINDOW IS BOUNDED AND IS NAMED, in the heading row rather than in a
///    footnote. Arc mines ~170,000 blocks a day, so no caller can afford an
///    all-time series, and a bare "Price" over a partial line reads as the
///    token's whole life.
/// 2. THE TIME AXIS IS ONLY AS EXACT AS ITS SOURCE. See {Provenance}: the
///    replay path measures every timestamp and says so, the index path infers
///    spacing from block height and says that instead. An earlier version of
///    this comment asserted the second unconditionally, which became a false
///    caveat the moment the replay path existed, and a false caveat is its own
///    defect.
/// 3. THE READOUT SNAPS TO AN OBSERVATION, NEVER BETWEEN TWO. The pointer picks
///    the NEAREST recorded swap and reports that swap's own price and time; it
///    does not interpolate a value for the pixel under the cursor. Interpolating
///    would manufacture a price nobody traded at, which is the single thing this
///    chart exists not to do, and it would do it in the one place a reader is
///    most likely to copy a number out of.
export function PriceSeriesChart({
  points,
  symbol,
  supply,
  explorerUrl,
  provenance = "index",
  windowLabel = provenance === "index" ? "Last 7 days" : "Recent window",
  breakAfter = [],
  pagesTotal,
  pagesFailed,
  denom = USD_DENOM,
}: {
  points: PricePoint[];
  symbol: string;
  /// Whole-token supply in BASE UNITS, with the decimals to scale it by, or
  /// undefined.
  ///
  /// Present ONLY so the money on this chart can be denominated in MARKET CAP,
  /// which is the number people compare tokens by. On a token priced at
  /// $0.00009761 a price reads as noise; the same series read as $111.4K is
  /// legible at a glance.
  ///
  /// Undefined is a REAL state and is handled by falling back to price, never by
  /// defaulting to a supply nobody read. A cap synthesised from a guessed supply
  /// is a fabricated number in the most prominent figure on the card, which is
  /// the same class of defect as the invented price series this whole component
  /// replaced. The two fields travel together as one object so the choice cannot
  /// be made half way: there is no state where the supply is known and its
  /// decimals are not.
  ///
  /// app/token always passes it, because chain.ts fails the whole page when
  /// totalSupply cannot be read. components/AdvancedChart on /arc-token does
  /// not, so the fallback is a live path rather than a defensive one.
  supply?: {totalSupply: string; decimals: number};
  /// Where to send someone who wants a real charting tool. GMGN indexes Arc,
  /// which GeckoTerminal does not, but sends x-frame-options: SAMEORIGIN, so it
  /// can be linked and cannot be embedded.
  ///
  /// Reaches ONLY the empty states now. The caption that carried it under a
  /// drawn chart was cut as noise, and that is the right half to lose: beside a
  /// working line the link is an alternative nobody needs, while over "we found
  /// no trades" it is the one useful thing left to offer.
  explorerUrl?: string;
  provenance?: Provenance;
  /// The range walked, e.g. "Last 24 hours". Not the range the DATA spans: a
  /// quiet pool whose only two trades are an hour apart still had a whole window
  /// looked at, and labelling that "Last 1 hours" would understate the search.
  windowLabel?: string;
  /// Indices in `points` after which the line must break, because a block range
  /// between that point and the next was never read. See computeBreaks in
  /// lib/priceSeries.ts for why a hole is located between two points rather than
  /// on the time axis: unread blocks have no timestamps by definition, so
  /// placing the hole on the axis would mean inventing them.
  breakAfter?: number[];
  /// Coverage of the walk behind a "replay" series. Both are needed to tell "we
  /// could not read the window" from "this pool did not trade", which is the
  /// distinction this whole app turns on and the one an empty array cannot draw
  /// on its own. Absent on the index path, which has no pages.
  ///
  /// USED ONLY FOR THAT TEST. A refused page that falls OUTSIDE the drawn range
  /// - older than the first trade or newer than the last - raises `pagesFailed`
  /// while producing no break and therefore no hatched band, so these counts have
  /// never described what the picture shows and must not be printed as though
  /// they did. Nothing prints them now that the caption is gone; the hole itself
  /// is drawn, and hovering it says there is no observation there.
  pagesTotal?: number;
  pagesFailed?: number;
  /// WHAT THE MONEY ON THIS CHART IS, and the only thing separating an ARGUS
  /// figure from a dollar one.
  ///
  /// 🔴 THE POINTS DO NOT CARRY THEIR UNIT AND CANNOT. A `p` value is quote
  /// base units per whole token at 1e18 whatever the pool holds, so an
  /// ARGUS-quoted series is numerically indistinguishable from a USDC one: the
  /// only tell is that the figures are about 1e12 apart, which is not something
  /// a component may guess from. So the caller states it.
  ///
  /// DEFAULTS TO DOLLARS, which keeps every existing caller byte-for-byte
  /// identical - components/AdvancedChart passes nothing, and neither does any
  /// USDC launch - and means a new caller that forgets is wrong loudly on a
  /// non-USDC pool rather than quietly on all of them.
  ///
  /// PLAIN DATA, never a formatter function: this component is pulled into the
  /// client bundle by components/AdvancedChart, and a function cannot cross a
  /// server/client boundary as a prop.
  denom?: Denomination;
}) {
  // NO STATE AND NO HOOKS HERE. The line is a static picture of a finished walk,
  // so it renders on the server and ships no JavaScript; components/ChartCursor
  // owns the two things that move, which are the marker and the readout. Holding
  // the hover state here instead would re-run everything below - the runs, two
  // 6KB path strings, a sort over every point - to move a one-pixel rule, and
  // would ship the code to do it to every visitor.
  const replay = provenance === "replay";
  // Only ever true on the replay path, where a page count exists to compare.
  const blind =
    replay && pagesTotal !== undefined && (pagesTotal === 0 || pagesFailed === pagesTotal);

  // One point is not a chart. Drawing a flat line through a single observation
  // is exactly the invented-stability claim this component replaced.
  if (points.length < 2) {
    return (
      <Empty
        explorerUrl={explorerUrl}
        heading={
          blind
            ? "Could not read the window"
            : points.length === 1
              ? "One trade, which is not a line"
              : "No trades to chart"
        }
        reason={
          blind
            ? `We could not read ${symbol}'s swap logs from Arc just now, so this says nothing about whether it traded. Reloading asks again.`
            : points.length === 1
              ? `This token has traded once in ${replay ? "this window" : "the last seven days"}, which is a point rather than a line.`
              : replay
                ? `${symbol} did not trade in this window. The pool's own swap logs were walked and held nothing, so this is a reading rather than a gap in coverage.`
                : "This token has not traded in the last seven days, so there is nothing to plot."
        }
        tail={
          replay
            ? `The line is replayed from the pool's own Uniswap swap events over the ${windowLabel
                .replace(/^Last /i, "last ")
                .toLowerCase()}, so it exists once a trade does.`
            : `The chart is replayed from Uniswap swap events over the last seven days, so a token only has one once it has traded. ${symbol} keeps its live price above either way.`
        }
      />
    );
  }

  const W = 640;
  const H = 190;
  const PAD = 5;

  const vals = points.map((q) => Number(q.p));
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  // A pool that printed one price all week is a real outcome, and dividing by a
  // zero range would put every point on NaN. Flat gets a flat line, honestly.
  const span = hi - lo || 1;
  const t0 = points[0].t;
  const tEnd = points[points.length - 1].t;
  const tSpan = tEnd - t0 || 1;

  const x = (t: number) => PAD + ((t - t0) / tSpan) * (W - PAD * 2);
  const y = (v: number) => H - PAD - ((v - lo) / span) * (H - PAD * 2);

  // Runs of consecutive points with nothing unread between them.
  //
  // Each run gets its OWN closed area as well as its own stroke. Appending two
  // baseline points and a Z to a multi-subpath string, which is what the single
  // path version did, closes only the final subpath and does it diagonally back
  // across the hole, filling a wedge under blocks nobody read. The stroke would
  // look right and the fill would not, so "a line was drawn" does not catch it.
  const runs: PricePoint[][] = [];
  {
    const cuts = new Set(breakAfter);
    let run: PricePoint[] = [];
    points.forEach((q, i) => {
      run.push(q);
      if (cuts.has(i)) {
        runs.push(run);
        run = [];
      }
    });
    if (run.length) runs.push(run);
  }

  const first = points[0].p;
  const last = points[points.length - 1].p;
  const up = BigInt(last) >= BigInt(first);
  // Percentage change over the window, computed on the integers rather than on
  // the floats used for drawing, since these values pass 2^53.
  const changePct =
    BigInt(first) === 0n
      ? null
      : Number(((BigInt(last) - BigInt(first)) * 10_000n) / BigInt(first)) / 100;

  /// A point's price, rendered as MARKET CAP when the supply is known and as a
  /// per-token price when it is not.
  ///
  /// THE LINE DOES NOT MOVE. Multiplying every price by one supply is a pure
  /// scale factor, so the shape, the percentage change and the geometry are
  /// identical either way; only the labels change. That is why this is a
  /// formatting decision taken here rather than anything the projection knows
  /// about.
  ///
  /// The expression is `(supply * priceX18) / 10^(decimals+18)`, which is the
  /// SAME expression app/token/[address]/chain.ts uses for `marketCapUsdc6`,
  /// term for term, and the result goes through the SAME formatter the page
  /// prints its Market cap stat with. That is deliberate and it is the whole
  /// reason the conversion lives on this side of the boundary: if the readout
  /// and the stat above it were computed by two expressions that merely agreed,
  /// the page would eventually argue with itself about what this token is worth,
  /// in two figures a reader can see at the same time.
  ///
  /// 🔴 TWO DIVISORS, AND THEY ARE NOT INTERCHANGEABLE. `decimals` here is the
  /// TOKEN's, and dividing by `10^(tokenDecimals + 18)` leaves the cap in the
  /// QUOTE's base units; `formatDenomTotal` then divides by the QUOTE's
  /// decimals. On the price fallback there is no supply multiply and
  /// `formatDenomPrice` divides by `10^(quoteDecimals + 18)` in one step.
  /// Threading the quote's decimals into one of those and not the other is how a
  /// figure lands 1e12 out, which is this repository's most repeated defect.
  ///
  /// `unit` is the caller's choice and not a formatting detail: see the axis
  /// note below for why the ticks go bare and the readout does not.
  const money = (priceX18: string, unit = true): string =>
    supply
      ? formatDenomTotal(
          (BigInt(supply.totalSupply) * BigInt(priceX18)) / 10n ** (BigInt(supply.decimals) + 18n),
          denom,
          {unit}
        )
      : formatDenomPrice(priceX18, denom, {unit});

  /// The same figure with a trailing ticker left off.
  ///
  /// 🔴 THE AXIS SAYS ITS UNIT ONCE, IN THE HEADER ROW, AND THE REASON IS
  /// MEASURED RATHER THAN AESTHETIC. The money column's width is picked from the
  /// LENGTHS of the labels it will hold, and the widest bucket it can pick is
  /// 94px for sixteen characters. Appending " ARGUS" to labels that already run
  /// to sixteen overflows that column, and a longer quote ticker overflows it by
  /// more - on a fixed-width `shrink-0` column, which means the card itself
  /// scrolls sideways at 400px. So the ticks carry the number and the header row
  /// carries the word, which is the same choice already made for "UTC": said
  /// once under the money column rather than on all five time ticks.
  ///
  /// It never drops a "$". For dollars the unit is a prefix and is part of the
  /// number; {formatDenomPrice} and {formatDenomTotal} enforce that, so this is
  /// a no-op on every USDC launch and the whole axis is unchanged there.
  const axisMoney = (priceX18: string): string => money(priceX18, false);

  // Exact, from the strings. `lo` and `hi` above are doubles because the
  // geometry needs doubles, and a label taken off one would print digits the
  // pool never quoted. These two now reach only the accessible name: the visible
  // Low/High line was cut as noise, but a screen reader has no line to look at,
  // so the range is the only thing telling it what the shape spans.
  const ordered = points.map((q) => BigInt(q.p)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const loLabel = money(ordered[0].toString());
  const hiLabel = money(ordered[ordered.length - 1].toString());

  /* --------------------------------- axes ---------------------------------- *
   * A line with no axes answers "which way did it go" and nothing else. A reader
   * cannot tell whether a rise happened over an hour or a week, or what the level
   * is at any point on it. Two axes turn a shape into a measurement, and that
   * matters more here than it looks: components/AdvancedChart lands in its
   * no-library branch on every production visit, so this component is the chart
   * on /arc-token rather than a fallback behind one.
   *
   * TICKS SIT ON THE DATA'S OWN RANGE, never on rounded "nice" numbers. Rounding
   * outward is the conventional choice and it is wrong for this chart
   * specifically: a gridline at a rounded $120K would be a rule drawn at a level
   * the pool never printed, on a chart whose entire claim is that every point is
   * a value that really traded. So the ticks are quarter, half and three quarters
   * of the range the data actually covered, and the labels are whatever those
   * levels happen to be.
   *
   * Three of them, and the extremes are deliberately absent: they are the top and
   * bottom pixels of the plot, they are already in the accessible name, and a
   * gridline lying exactly on the edge of a box spends ink drawing the box again.
   * ------------------------------------------------------------------------- */

  /// Value at a fraction of the plotted range, as the x1e18 string `money` takes.
  ///
  /// Rounded through a double because these are LEVELS rather than observations.
  /// Every value the chart draws stays an exact bigint end to end; this one
  /// number is a position on an axis, and a gridline is not a claim that a trade
  /// happened at that figure.
  const levelAt = (f: number): string => String(BigInt(Math.round(lo + span * f)));

  /// Viewbox y for a fraction of the range, which is ALSO the pixel offset.
  ///
  /// True only vertically, and it is why the money labels can be positioned in
  /// exact pixels: the svg is `h-[190px]` against a viewBox 190 tall, so the
  /// vertical scale is exactly 1. The horizontal scale is whatever the container
  /// forces, which is the entire reason the labels are HTML rather than <text>.
  const yAt = (f: number): number => H - PAD - f * (H - PAD * 2);

  const yTicks = [0.25, 0.5, 0.75].map((f) => ({f, y: yAt(f), label: axisMoney(levelAt(f))}));

  /// The money column's width, chosen from the labels it will actually hold
  /// rather than from the worst case the formatter can produce.
  ///
  /// Worth four buckets because the column is pure overhead to the line beside
  /// it: at a 320px viewport the whole card is about 240px inside its padding, so
  /// every pixel here comes straight off the plot. A market cap reads "$100.4K"
  /// in seven characters; `formatTokenPrice` on a sub-cent token reaches
  /// "$0.0000000009392" in sixteen, and a single width wide enough for the second
  /// would spend a third of a phone's card on whitespace for the first.
  ///
  /// THE NUMBERS ARE MEASURED, not estimated. Rendered in this font with these
  /// classes: 7 chars 38px, 10 chars 55px, 12 chars 67px, 16 chars 90px at the
  /// 9px size, and 42/61/74/100px at the 10px size used from `sm` up. Each bucket
  /// clears its own longest member with at least four pixels to spare. The lengths that
  /// actually occur were counted over every series in the token index rather than
  /// guessed: 255 labels at 9-11 characters, 555 at 12-14, and 3 at 15 or more,
  /// the longest being 16.
  ///
  /// The cost of the widest bucket is real and is the honest price of an exact
  /// label: at 320px a sixteen-character price leaves the plot about 142px. The
  /// alternative was a second, shorter number format for the axis, which would
  /// have been a figure that disagreed with the readout directly above it.
  ///
  /// Class strings are literal, not interpolated. Tailwind scans source text for
  /// class names and never sees one assembled at runtime, so a computed
  /// `w-[${n}px]` compiles to no CSS at all and silently collapses the column.
  const widest = Math.max(...yTicks.map((t) => t.label.length));
  const gutterWidth =
    widest <= 7
      ? "w-[44px] sm:w-[50px]"
      : widest <= 10
        ? "w-[60px] sm:w-[66px]"
        : widest <= 13
          ? "w-[78px] sm:w-[86px]"
          : "w-[94px] sm:w-[104px]";

  /// Five moments across the series, of which the two odd quarters are dropped on
  /// a narrow screen. Even spacing survives either way - three ticks at 0, half
  /// and 1, or five at every quarter - rather than crowding five labels into
  /// 230px and letting them collide.
  ///
  /// GRANULARITY IS DECIDED BY PROVENANCE, not only by span, and that is the
  /// honesty rule from {Provenance} applied to the axis. A "replay" series takes
  /// every timestamp from the log's own `blockTimestamp`, so a clock face is a
  /// measurement and is printed when the window is inside a day. An "index"
  /// series derives its times from block height at the chain's cadence, so a
  /// label reading "03:12" would assert minutes that path cannot support: it gets
  /// a date and never a clock, whatever its span. When that makes consecutive
  /// labels identical - an index series inside one day - the repeats are blanked
  /// rather than printed, because three ticks all reading "04 Sep" look like a
  /// rendering fault and claim nothing the first one did not.
  const withinADay = tSpan <= 86_400;
  const clockAxis = replay && withinADay;
  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => ({
    f,
    label: clockAxis ? utcClock(t0 + tSpan * f) : utcDate(t0 + tSpan * f),
    wide: f === 0.25 || f === 0.75,
  }));
  for (let i = xTicks.length - 1; i > 0; i--) {
    if (xTicks[i].label === xTicks[i - 1].label) xTicks[i].label = "";
  }

  const id = `ark-series-${symbol.replace(/[^a-zA-Z0-9]/g, "") || "x"}`;
  const holes = breakAfter
    .filter((i) => i >= 0 && i < points.length - 1)
    .map((i) => ({x0: x(points[i].t), x1: x(points[i + 1].t)}));

  /* --------------------- what the cursor layer is given -------------------- */

  /// One entry per drawn point, with the projection ALREADY APPLIED and both
  /// labels ALREADY FORMATTED.
  ///
  /// This is the seam between the server-rendered line and the client-rendered
  /// readout, and it is shaped this way so that exactly one file knows how a
  /// price becomes a coordinate. The alternative was to hand the raw points plus
  /// t0, tSpan, lo, span, W, H and PAD across the boundary and reproject them in
  /// the browser: a second copy of a formula that agrees with this one until
  /// somebody edits one of them, failing by drawing the marker a few pixels off
  /// the line it marks, which reads as a rendering quirk rather than as a bug.
  ///
  /// It also means components/ChartCursor imports no formatter, holds no bigint
  /// and has no notion of a price scale or a supply, so the `usdcIsToken0`
  /// inversion, the 1e24 scale and the market-cap multiply stay in one place and
  /// a client copy cannot drift from the server copy.
  ///
  /// "approx" on the index path is not decoration. That series takes its times
  /// from block height at the chain's cadence, so a readout printing
  /// "03 Sep 05:54 UTC" to the minute would claim a precision that series does
  /// not have, in the one place a reader is most likely to copy the figure out
  /// of. The replay path measured every timestamp and says so by saying nothing.
  /// Since the caption was cut this qualifier is the only surviving marker of
  /// the difference between the two callers.
  const marks: Mark[] = points.map((q) => ({
    x: Number(x(q.t).toFixed(1)),
    y: Number(y(Number(q.p)).toFixed(1)),
    at: `${utc(q.t)} UTC${replay ? "" : " approx"}`,
    money: money(q.p),
  }));
  const cursorBreaks = breakAfter.filter((i) => i >= 0 && i < points.length - 1);

  return (
    <div>
      {/* The window is NAMED here and this is the only place it now appears, so
          this label is load-bearing rather than decorative: a bare heading over
          a partial line reads as the token's whole life. The Low/High figures
          that used to sit on the right of this row are gone as noise; they
          survive in the chart's accessible name, where there is no line to look
          at instead. */}
      <div className="mb-2 flex items-baseline gap-3">
        <span className="text-[10px] uppercase tracking-[0.09em] text-gold">{windowLabel}</span>
        {/* 🔴 THE UNIT, SAID ONCE, AND ONLY WHERE IT IS NOT DOLLARS. This is
            the whole of what keeps an ARGUS figure from reading as a dollar
            one on the axis: the ticks below carry bare numbers, so without
            this line the money column would be unlabelled. It renders nothing
            at all for a USDC launch, where the "$" on every label is the unit
            and adding a word beside it would be noise.

            The ticker is a governance-approved asset's symbol rather than
            creator input, but it is still an arbitrary string, so it is capped
            and truncated the way the tape caps the token column. At 320px this
            row holds "LAST 24 HOURS", this chip and the change percentage in
            about 200px of the 238 available. */}
        {denomHasSuffix(denom) && (
          <span className="inline-block max-w-[90px] truncate align-bottom text-[10px] uppercase tracking-[0.09em] text-muted">
            in {denomLabel(denom)}
          </span>
        )}
        {changePct !== null && (
          <span className={`text-[13px] tabular-nums ${up ? "text-gain" : "text-loss"}`}>
            {up ? "+" : ""}
            {changePct.toFixed(2)}%
          </span>
        )}
      </div>

      {/* The line below is SERVER-RENDERED and ships no JavaScript. ChartCursor
          wraps it to own the two things that move - the readout row above the
          plot and the marker rule on it - and takes the line untouched as
          children. So a visitor with JS disabled, or on the frame before it
          loads, still gets the whole chart and a correct idle readout; what they
          lack is only the ability to move the cursor. */}
      <ChartCursor
        marks={marks}
        absentLabel={supply ? "No market cap" : "No price"}
        breaks={cursorBreaks}
        W={W}
        H={H}
        accent={up ? "text-gain" : "text-loss"}
        gutter={
          /* The money axis. A fixed-width column, so the plot beside it shrinks
             and this never does: that is what makes overflow impossible at any
             width rather than a thing to re-test at each one. Wide enough for
             the long form this chart actually produces - `formatTokenPrice` can
             reach "$0.00000001623" on the price fallback, which is the common
             case on /arc-token because AdvancedChart passes no supply.

             `h-[190px]` matches the plot exactly and the offsets are the SAME
             numbers the gridlines are drawn at, in px, because the vertical
             scale is 1. So a label cannot drift off its rule. */
          <div className={`${gutterWidth} shrink-0`}>
            <div className="relative h-[190px]">
              {yTicks.map((t) => (
                <span
                  key={t.f}
                  className="absolute right-0 -translate-y-1/2 whitespace-nowrap text-[9px] tabular-nums text-muted sm:text-[10px]"
                  style={{top: `${t.y}px`}}
                >
                  {t.label}
                </span>
              ))}
            </div>
            {/* Said once, here, instead of on all five time ticks. This cell sits
                under the money column and beside the time row, so it labels that
                row without spending any of the plot's width on it. */}
            {/* text-muted, NOT text-muted. At 70% this measures 3.24:1 on
                the card and 3.34:1 in light - under the 4.5:1 that 9px text
                needs, and this is the smallest type on the page. Full muted is
                5.04:1 dark and 6.73:1 light. The same fade was removed from the
                footer for the same reason; it reads as restraint and lands as a
                label people have to lean in to read. */}
            <p className="mt-1 text-right text-[9px] uppercase tracking-[0.08em] text-muted">
              UTC
            </p>
          </div>
        }
        footer={
          /* The time axis, inside the plot's own column so each tick sits at the
             fraction of the WIDTH it names.

             The two odd quarters are hidden below 420px. Five labels in ~230px
             collide; three do not, and dropping the odd quarters keeps what is
             left evenly spaced rather than leaving a lopsided gap.

             The end labels are pulled inside their own ends rather than centred
             on them - translate-x-0 on the first and -100% on the last - because
             a label centred on x=0 hangs half its width off the left of the card,
             which is exactly the overflow this layout is built to make
             impossible. */
          <div className="relative mt-1 h-[12px]">
            {xTicks.map((t) =>
              t.label ? (
                <span
                  key={t.f}
                  className={`absolute whitespace-nowrap text-[9px] tabular-nums text-muted sm:text-[10px] ${
                    t.wide ? "hidden min-[420px]:block" : ""
                  }`}
                  style={{
                    left: `${t.f * 100}%`,
                    transform: t.f === 0 ? "none" : t.f === 1 ? "translateX(-100%)" : "translateX(-50%)",
                  }}
                >
                  {t.label}
                </span>
              ) : null
            )}
          </div>
        }
      >
        {/* Scales with its container: the viewBox does the work, so the same
            component is legible in a card and on a phone.

            `touch-action: pan-y` stays HERE as well as on ChartCursor's wrapper,
            because touch-action applies per element that the finger actually
            lands on, and the finger lands on this one. It hands vertical gestures
            back to the page and keeps horizontal ones: drag sideways to scrub,
            drag up to scroll away, rather than a chart that traps the scroll.

            tabIndex, role and the accessible name are STATIC attributes on this
            server-rendered element, so the focus target and the label are in the
            HTML before any script runs. ChartCursor listens for the key events
            that bubble up from here rather than binding them here, which is what
            lets this element stay a server component with no JavaScript of its
            own. */}
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="h-[190px] w-full touch-pan-y focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
          role="img"
          tabIndex={0}
          // Names the DENOMINATION, not the component. With the caption and the
          // Low/High line both cut, this string and the live readout are the
          // whole of what a screen reader gets, so calling a market cap a price
          // here would be the only description of the chart and be wrong.
          //
          // The unit is named here as well as riding on `loLabel`/`hiLabel`,
          // because a listener hears this string from the front and should know
          // what the figures are before they arrive. Empty on dollars, so every
          // USDC launch's accessible name is the string it always was.
          aria-label={`${symbol} ${supply ? "market cap" : "price"}${
            denomHasSuffix(denom) ? ` in ${denomLabel(denom)}` : ""
          }, ${windowLabel.toLowerCase()}, low ${loLabel} high ${hiLabel}${
            holes.length ? `, with ${holes.length} unread period${holes.length === 1 ? "" : "s"}` : ""
          }. Arrow keys step through individual trades.`}
        >
          <defs>
            <linearGradient id={`${id}-fill`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="currentColor" stopOpacity="0.22" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
            {/* Diagonal hatch for a range nobody read. Hatching rather than a
                tint, because a tint reads as another series while hatching reads
                as absence, and it does so in both themes. `var(--muted)` rather
                than a literal, per THEME-CONTRACT. */}
            <pattern
              id={`${id}-hole`}
              width="6"
              height="6"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line x1="0" y1="0" x2="0" y2="6" stroke="var(--muted)" strokeWidth="1" opacity="0.45" />
            </pattern>
          </defs>

          {/* FIRST, so everything else paints over them. The order is the whole
              of how a gridline is kept from reading as data: the hatched band of
              an unread range sits ON TOP of these, so a hole still reads as
              absent rather than as a stretch of flat chart with a rule through
              it. They are dashed and drawn in the hairline token, which is
              furniture rather than a series in both themes. */}
          {yTicks.map((t) => (
            <line
              key={t.f}
              x1="0"
              y1={t.y}
              x2={W}
              y2={t.y}
              stroke="var(--line)"
              strokeWidth="1"
              strokeDasharray="3 3"
              vectorEffect="non-scaling-stroke"
            />
          ))}

          {/* Over the gridlines and under the line, so a hole never covers the
              strokes bounding it and is never crossed by axis furniture. */}
          {holes.map((h, i) => (
            <rect
              key={i}
              x={h.x0.toFixed(1)}
              y="0"
              width={Math.max(1, h.x1 - h.x0).toFixed(1)}
              height={H}
              fill={`url(#${id}-hole)`}
            />
          ))}

          <g className={up ? "text-gain" : "text-loss"}>
            {runs.map((run, i) => {
              // A run of one is a real observation stranded between two unread
              // ranges. It gets a dot rather than being dropped: dropping it would
              // silently shorten the drawn series.
              if (run.length === 1) {
                return (
                  <circle
                    key={i}
                    cx={x(run[0].t).toFixed(1)}
                    cy={y(Number(run[0].p)).toFixed(1)}
                    r="2"
                    fill="currentColor"
                  />
                );
              }
              // A STEP, NOT A DIAGONAL, and this is a correctness fix that
              // happens to look better rather than a style choice.
              //
              // Each point is a price that PRINTED, taken from that swap's own
              // sqrtPriceX96. Between two swaps the pool price does not drift:
              // it is exactly the earlier price until the next trade moves it.
              // Joining two points with a straight line drew a smooth ramp
              // across that gap and claimed a run of prices that never existed
              // - most visibly at 6h, where trades are sparse and the chart was
              // mostly long diagonals between a handful of real trades.
              //
              // So: hold the last price to the next timestamp, then step. The
              // shape is now flat runs and clean vertical moves, which is what
              // the pool actually did. At 7d there are enough trades that the
              // steps are subpixel and it reads as the same dense line as
              // before; the difference only shows where the honesty matters.
              //
              // Rejected: curve interpolation. Monotone cubic or Catmull-Rom
              // would look smoother than either and would invent intermediate
              // prices with even more confidence than the diagonals did.
              const d = run
                .map((q, j) => {
                  const px = x(q.t).toFixed(1);
                  const py = y(Number(q.p)).toFixed(1);
                  if (j === 0) return `M${px} ${py}`;
                  // Horizontal at the PREVIOUS price to this point's time,
                  // then vertical to this point's price.
                  return `L${px} ${y(Number(run[j - 1].p)).toFixed(1)} L${px} ${py}`;
                })
                .join(" ");
              const area = `${d} L${x(run[run.length - 1].t).toFixed(1)} ${H} L${x(run[0].t).toFixed(
                1
              )} ${H} Z`;
              return (
                <g key={i}>
                  {/* The fill comes up UNDER the line rather than with it, so
                      the shape reads as being drawn and then filled instead of
                      sliding in as one block. */}
                  <path d={area} fill={`url(#${id}-fill)`} className="argus-area" />
                  <path
                    d={d}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    className="argus-line"
                    // pathLength=1 is what makes the draw-on possible at all.
                    // A dash animation needs the path's LENGTH, which is a
                    // measurement only the browser can take - and this chart is
                    // server-rendered, so there is no length to put in the
                    // markup. Declaring the length as 1 makes every path report
                    // itself as one unit long whatever its real geometry, so a
                    // single `stroke-dasharray: 1` in CSS covers a flat line and
                    // a jagged one identically, with no JS and no measuring.
                    pathLength={1}
                    vectorEffect="non-scaling-stroke"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                </g>
              );
            })}

          </g>
          </svg>
      </ChartCursor>

      {/* NO CAPTION. It carried the provenance sentence, the hover hint and the
          GMGN link, and all three were cut as noise. The one load-bearing claim
          it made survives: the window is named in the header row above, which is
          what stopped a partial line from reading as the token's whole life.

          The provenance distinction is not lost either, and that is the part
          worth checking before anyone deletes more. An "index" series still
          stamps every readout time with "approx", because those times are
          derived from block height rather than measured; a "replay" series says
          nothing extra because its times came off the logs. So the one place the
          two callers must not be confused with each other still separates them,
          in the figure a reader actually reads. */}
    </div>
  );
}

/// UTC, stated as UTC.
///
/// The replay path renders on the server first, so a locale-formatted time
/// would be the SERVER's zone presented as if it were the reader's: wrong for
/// everyone not sitting in it, undetectable for everyone who is, and a
/// hydration mismatch when the browser then formats the same instant its own
/// way. Naming the zone costs three characters, is stable across both renders,
/// and makes the figure checkable against a block explorer.
/// The axis forms of the same instant, sharing utc()'s getters so a tick and the
/// readout above it can never disagree about which day or minute they mean.
/// Everything on this chart is UTC and the axis says so once, under the money
/// column, rather than repeating it on every tick.
function utcClock(tSec: number): string {
  const d = new Date(tSec * 1000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

function utcDate(tSec: number): string {
  const d = new Date(tSec * 1000);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function utc(tSec: number): string {
  const d = new Date(tSec * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

function Empty({
  heading,
  reason,
  tail,
  explorerUrl,
}: {
  heading: string;
  reason: string;
  tail: string;
  explorerUrl?: string;
}) {
  return (
    <div className="rounded-[8px] border border-line bg-nav px-5 py-6">
      <p className="text-[13px] text-bone">{heading}</p>
      <p className="mt-2 max-w-[62ch] text-[12px] leading-relaxed text-muted">
        {reason} {tail}
        {explorerUrl ? (
          <>
            {" "}
            <a
              href={explorerUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="text-gold transition-colors hover:text-gold-hi focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
            >
              Check GMGN
            </a>
          </>
        ) : null}
      </p>
    </div>
  );
}
