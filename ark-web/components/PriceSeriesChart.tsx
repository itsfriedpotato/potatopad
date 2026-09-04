import {ChartCursor, type Mark} from "@/components/ChartCursor";
import {formatCompactUsd, formatTokenPrice} from "@/lib/arc";

/// One observation: a price the pool actually printed, and when.
///
/// `p` is USDC-6dp-per-whole-token scaled by 1e18, the same units the index
/// stores and `formatTokenPrice` reads. It crosses as a string because bigint
/// cannot cross a server/client boundary and because these numbers run past
/// 2^53 at ordinary prices. Structurally identical to `PricePoint` in
/// lib/priceSeries.ts, and declared here rather than imported from it because
/// that module is a server-side log walker while this component is also pulled
/// into the CLIENT bundle by components/AdvancedChart.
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
  /// term for term, and the result goes through the SAME `formatCompactUsd` the
  /// page prints its Market cap stat with. That is deliberate and it is the
  /// whole reason the conversion lives on this side of the boundary: if the
  /// readout and the stat above it were computed by two expressions that merely
  /// agreed, the page would eventually argue with itself about what this token
  /// is worth, in two figures a reader can see at the same time.
  const money = (priceX18: string): string =>
    supply
      ? formatCompactUsd((BigInt(supply.totalSupply) * BigInt(priceX18)) / 10n ** (BigInt(supply.decimals) + 18n))
      : formatTokenPrice(priceX18);

  // Exact, from the strings. `lo` and `hi` above are doubles because the
  // geometry needs doubles, and a label taken off one would print digits the
  // pool never quoted. These two now reach only the accessible name: the visible
  // Low/High line was cut as noise, but a screen reader has no line to look at,
  // so the range is the only thing telling it what the shape spans.
  const ordered = points.map((q) => BigInt(q.p)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const loLabel = money(ordered[0].toString());
  const hiLabel = money(ordered[ordered.length - 1].toString());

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
        <span className="text-[10px] uppercase tracking-[0.09em] text-gold-lo">{windowLabel}</span>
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
          aria-label={`${symbol} ${supply ? "market cap" : "price"}, ${windowLabel.toLowerCase()}, low ${loLabel} high ${hiLabel}${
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

          {/* Under the line, so a hole never covers the strokes bounding it. */}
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
              const d = run
                .map((q, j) => `${j ? "L" : "M"}${x(q.t).toFixed(1)} ${y(Number(q.p)).toFixed(1)}`)
                .join(" ");
              const area = `${d} L${x(run[run.length - 1].t).toFixed(1)} ${H} L${x(run[0].t).toFixed(
                1
              )} ${H} Z`;
              return (
                <g key={i}>
                  <path d={area} fill={`url(#${id}-fill)`} />
                  <path
                    d={d}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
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
function utc(tSec: number): string {
  const d = new Date(tSec * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][
    d.getUTCMonth()
  ];
  return `${p(d.getUTCDate())} ${month} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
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
              className="text-gold-lo transition-colors hover:text-gold-hi focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
            >
              Check GMGN
            </a>
          </>
        ) : null}
      </p>
    </div>
  );
}
