"use client";

import {useMemo, useRef, useState} from "react";

import {formatTokenPrice} from "@/lib/arc";

/// One observation: a price the pool actually printed, and when.
///
/// `p` is USDC-6dp-per-whole-token scaled by 1e18, the same units the index
/// stores and `formatTokenPrice` reads. It crosses as a string because bigint
/// cannot cross a server/client boundary and because these numbers run past
/// 2^53 at ordinary prices. Structurally identical to `PricePoint` in
/// lib/priceSeries.ts, and declared here rather than imported from it because
/// that module is a server-side log walker and this file is a client component.
export type PricePoint = {t: number; p: string};

/// WHERE THE POINTS CAME FROM, which decides what the caption may claim.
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
///   axis is exact and the caption says so.
///
/// The default is "index" deliberately. A caller that forgets gets the caveated
/// wording, which is wrong only in being more cautious than it needed to be; the
/// reverse default would let a new caller inherit a claim of exactness it had
/// not earned. It also governs the hover readout: the "index" path prints a
/// point's time as approximate, because for that caller it is.
export type Provenance = "index" | "replay";

/// What the pointer or the keyboard is currently resting on. `null` is the idle
/// state, which shows the latest observation rather than collapsing to nothing.
type Cursor = {kind: "point"; i: number} | {kind: "hole"} | null;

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
  explorerUrl,
  provenance = "index",
  windowLabel = provenance === "index" ? "Last 7 days" : "Recent window",
  breakAfter = [],
  pagesTotal,
  pagesFailed,
}: {
  points: PricePoint[];
  symbol: string;
  /// Where to send someone who wants a real charting tool. GMGN indexes Arc,
  /// which GeckoTerminal does not, but sends x-frame-options: SAMEORIGIN, so it
  /// can be linked and cannot be embedded.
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
  /// USED ONLY FOR THAT TEST, never as the number in the caption about holes.
  /// A refused page that falls OUTSIDE the drawn range - older than the first
  /// trade or newer than the last - raises `pagesFailed` while producing no
  /// break and therefore no band, so quoting it beside the hatching would assert
  /// a refusal the drawing does not show. The caption counts bands.
  pagesTotal?: number;
  pagesFailed?: number;
}) {
  // EVERY HOOK BEFORE THE EARLY RETURN BELOW. `points.length < 2` renders a
  // different tree, and a hook declared after that branch would run on some
  // renders and not others.
  const [cursor, setCursor] = useState<Cursor>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  // Ascending times and the break set, in the shapes the lookups want, so a
  // pointer move is a binary search rather than a rebuild.
  //
  // KEYED ON CONTENT, NOT ON ARRAY IDENTITY. `breakAfter` defaults to a fresh
  // `[]` on every render and AdvancedChart's `points` need not be stable
  // either, so depending on the arrays themselves would rebuild a 500-entry
  // array and a Set on each of that component's phase changes while reading as
  // though it memoised. A memo that never hits is worse than no memo, because
  // the next reader believes it.
  const breakKey = breakAfter.join(",");
  const index = useMemo(
    () => ({times: points.map((q) => q.t), breaks: new Set(breakAfter)}),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see above: the
    // string is the content of `breakAfter`, and `points` is replaced wholesale
    // by its server-side builder rather than mutated in place.
    [points, breakKey]
  );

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
    const cuts = index.breaks;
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

  // Exact, from the strings. `lo` and `hi` above are doubles because the
  // geometry needs doubles, and a label taken off one would print digits the
  // pool never quoted.
  const ordered = points.map((q) => BigInt(q.p)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const loLabel = formatTokenPrice(ordered[0].toString());
  const hiLabel = formatTokenPrice(ordered[ordered.length - 1].toString());

  const id = `ark-series-${symbol.replace(/[^a-zA-Z0-9]/g, "") || "x"}`;
  const holes = breakAfter
    .filter((i) => i >= 0 && i < points.length - 1)
    .map((i) => ({x0: x(points[i].t), x1: x(points[i + 1].t)}));

  /* ----------------------------- the readout ----------------------------- */

  /// Locate a pointer at a time on the series axis, then answer with the
  /// NEAREST recorded swap - or with "hole" when that time falls inside a range
  /// nobody read.
  ///
  /// The hole test comes first and it is the reason this is not a plain nearest
  /// search. Snapping into a hole would report the swap on whichever edge is
  /// closer, so a reader scrubbing across a refused range would see a price
  /// hold steady across it: exactly the "we could not look" drawn as "it did not
  /// move" that the broken line exists to prevent, reintroduced through the
  /// readout.
  function locate(clientX: number): Cursor {
    const el = svgRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    // A hidden tab, or a frame before layout, reports a zero-width box, and the
    // fraction below would be Infinity. Refusing to answer is right: there is
    // nothing on screen to have pointed at.
    if (r.width <= 0) return null;

    // The viewBox maps linearly onto the box because preserveAspectRatio is
    // "none", so inverting x() is arithmetic rather than a matrix.
    const userX = ((clientX - r.left) / r.width) * W;
    const frac = (userX - PAD) / (W - PAD * 2);
    const t = t0 + Math.min(1, Math.max(0, frac)) * tSpan;

    const {times, breaks} = index;
    // Largest index whose time is <= t. Points may share a time exactly, since
    // several swaps can land in one block, and either of a tied pair is an
    // equally true answer.
    let lo2 = 0;
    let hi2 = times.length - 1;
    while (hi2 - lo2 > 1) {
      const mid = (lo2 + hi2) >> 1;
      if (times[mid] <= t) lo2 = mid;
      else hi2 = mid;
    }
    if (t <= times[0]) return {kind: "point", i: 0};
    if (t >= times[times.length - 1]) return {kind: "point", i: times.length - 1};
    if (breaks.has(lo2) && t > times[lo2] && t < times[hi2]) return {kind: "hole"};
    return {kind: "point", i: t - times[lo2] <= times[hi2] - t ? lo2 : hi2};
  }

  const onPointer = (e: React.PointerEvent<SVGSVGElement>) => setCursor(locate(e.clientX));

  const step = (delta: number) => {
    setCursor((cur) => {
      const from = cur?.kind === "point" ? cur.i : points.length - 1;
      const next = Math.min(points.length - 1, Math.max(0, from + delta));
      return {kind: "point", i: next};
    });
  };

  const onKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    // preventDefault on the arrows, because a focused chart that scrolls the
    // page instead of moving the readout is not keyboard support.
    switch (e.key) {
      case "ArrowLeft":
        e.preventDefault();
        step(-1);
        break;
      case "ArrowRight":
        e.preventDefault();
        step(1);
        break;
      case "Home":
        e.preventDefault();
        setCursor({kind: "point", i: 0});
        break;
      case "End":
        e.preventDefault();
        setCursor({kind: "point", i: points.length - 1});
        break;
      case "Escape":
        setCursor(null);
        break;
      default:
        break;
    }
  };

  // The idle readout is the LATEST observation, not nothing. A readout that
  // empties when the pointer leaves makes the row look broken, and the latest
  // price is both the obvious default and the number the page header prints, so
  // idle agrees with the figure above the card instead of contradicting it.
  const marked = cursor?.kind === "point" ? cursor.i : points.length - 1;
  const inHole = cursor?.kind === "hole";
  const markT = points[marked].t;
  const markP = points[marked].p;
  // "approx" on the index path, and it is not decoration. That series takes its
  // times from block height at the chain's cadence, so a readout printing
  // "03 Sep 05:54 UTC" to the minute would state a precision the caption below
  // it explicitly disclaims, in the one place a reader is most likely to copy
  // the figure out of. The replay path measured every timestamp and says so by
  // saying nothing.
  const readoutTime = inHole
    ? "No trade here"
    : `${utc(markT)} UTC${replay ? "" : " approx"}`;
  // "No price", not a dash. A dash in the money slot reads as a value that
  // failed to load; the words say the thing that is actually true, which is that
  // there is no observation here to have a price.
  const readoutPrice = inHole ? "No price" : formatTokenPrice(markP);
  const readoutState = inHole
    ? "this range was refused, so there is no observation to report"
    : cursor
      ? `swap ${marked + 1} of ${points.length}`
      : "latest";

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="flex items-baseline gap-3">
          <span className="text-[10px] uppercase tracking-[0.09em] text-gold-lo">{windowLabel}</span>
          {changePct !== null && (
            <span className={`text-[13px] tabular-nums ${up ? "text-gain" : "text-loss"}`}>
              {up ? "+" : ""}
              {changePct.toFixed(2)}%
            </span>
          )}
        </div>
        {/* The window's LOW and HIGH, not its first and last. The endpoints are
            already carried by the line's shape and by the percentage beside it,
            while the extremes are what the vertical scale is stretched to and
            are otherwise unlabelled anywhere on the card. */}
        <span className="text-[11px] tabular-nums text-muted">
          Low {loLabel} &middot; High {hiLabel}
        </span>
      </div>

      {/* THE READOUT, IN ITS OWN FULL-WIDTH ROW, and both halves of that matter.
          Its own row means a price that changes width as the pointer moves can
          shift nothing outside it. justify-between then pins the time to the
          left edge and the price to the right, so neither can push the other
          around either: the only thing that moves is the slack between them.
          `min-h` holds the row's height whatever wraps inside it, and
          tabular-nums stops the digits themselves from twitching.

          aria-live, because for a keyboard or screen-reader user this row IS
          the chart. "polite" rather than "assertive": stepping with an arrow key
          should be announced after whatever is already speaking, not over it. */}
      <div
        aria-live="polite"
        className="mb-2 flex min-h-[18px] items-baseline justify-between gap-3 text-[11px] tabular-nums"
      >
        <span className={inHole ? "text-muted" : "text-muted/80"}>
          {readoutTime}
          <span className="ml-2 text-muted/60">{readoutState}</span>
        </span>
        <span className={`text-[13px] ${inHole ? "text-muted" : "text-bone"}`}>{readoutPrice}</span>
      </div>

      {/* Scales with its container: the viewBox does the work, so the same
          component is legible in a card and on a phone.

          `touchAction: pan-y` is the one line that makes this usable on a
          phone. Pointer events alone would let the chart swallow a vertical
          swipe, so the page would stop scrolling wherever a finger happened to
          land on the chart. pan-y hands vertical gestures back to the page and
          keeps horizontal ones, which is exactly the split this wants: drag
          sideways to scrub, drag up to scroll away.

          tabIndex, because if this readout is the only way to get a number off
          the chart then it cannot be pointer-only. */}
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="h-[190px] w-full touch-pan-y focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
        role="img"
        tabIndex={0}
        onPointerDown={onPointer}
        onPointerMove={onPointer}
        // Only the pointer LEAVING returns the row to idle. A touch that ends is
        // deliberately not cleared: on a phone the value is read after the
        // finger lifts, and wiping it on pointerup would make the number
        // unreadable by the gesture that selected it.
        onPointerLeave={() => setCursor(null)}
        onPointerCancel={() => setCursor(null)}
        onKeyDown={onKeyDown}
        onBlur={() => setCursor(null)}
        aria-label={`${symbol} price, ${windowLabel.toLowerCase()}, low ${loLabel} high ${hiLabel}${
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

          {/* The marker, drawn only when it marks something. Over a hole there
              is no observation, so nothing is drawn and the readout says why:
              a rule standing in an unread range would point at a price that was
              never recorded. */}
          {!inHole && (
            <g>
              <line
                x1={x(markT).toFixed(1)}
                y1="0"
                x2={x(markT).toFixed(1)}
                y2={H}
                stroke="var(--muted)"
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
                opacity={cursor ? 0.75 : 0.35}
              />
              <circle
                cx={x(markT).toFixed(1)}
                cy={y(Number(markP)).toFixed(1)}
                r="3"
                fill="currentColor"
                stroke="var(--card)"
                strokeWidth="1.5"
                vectorEffect="non-scaling-stroke"
              />
            </g>
          )}
        </g>
      </svg>

      <p className="mt-3 text-[11px] leading-relaxed text-muted/70">
        Replayed from {points.length} Uniswap swap{points.length === 1 ? "" : "s"}
        {replay ? (
          <>
            {" "}
            between <span className="tabular-nums">{utc(t0)}</span> and{" "}
            <span className="tabular-nums">{utc(tEnd)}</span> UTC. Every price is one the pool
            actually printed, and every time is the block timestamp the chain reported for that
            trade, so both axes are measured rather than inferred.
          </>
        ) : (
          <>
            . Every price here is one the pool actually printed. The times are derived from block
            height rather than fetched per trade, so the spacing is approximate while the prices are
            exact.
          </>
        )}{" "}
        Hover, drag or use the arrow keys to read a single trade; the readout snaps to a recorded
        swap rather than interpolating between two.
        {holes.length > 0 ? (
          <>
            {" "}
            The hatched{" "}
            {holes.length === 1 ? "band covers a block range" : "bands cover block ranges"} the RPC
            refused. The line is broken there rather than drawn across it, because nobody read those
            blocks and a straight segment would show that as a steady price.
          </>
        ) : null}
        {explorerUrl ? (
          <>
            {" "}
            <a
              href={explorerUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="text-gold-lo transition-colors hover:text-gold-hi focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
            >
              Full chart on GMGN
            </a>
          </>
        ) : null}
      </p>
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
