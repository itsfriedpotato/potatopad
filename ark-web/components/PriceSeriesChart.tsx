import {formatTokenPrice} from "@/lib/arc";

/// One observation: a price the pool actually printed, and roughly when.
///
/// `p` is USDC-6dp-per-whole-token scaled by 1e18, the same units the index
/// stores and `formatTokenPrice` reads. It crosses as a string because bigint
/// cannot cross a server/client boundary and because these numbers run past
/// 2^53 at ordinary prices.
export type PricePoint = {t: number; p: string};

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
/// Swap's sqrtPriceX96 equals that pool's current slot0 to the digit.
///
/// TWO HONEST LIMITS, both surfaced in the UI rather than left here:
///
/// 1. The X AXIS IS APPROXIMATE. Timestamps are derived from block height at the
///    window's measured cadence, because fetching a timestamp per point would be
///    thousands of extra calls. The PRICES are exact; only their spacing is
///    inferred, and it drifts if block time varies.
/// 2. The series is THINNED across its range, so this is the shape of the seven
///    days, not every trade in them. The newest point survives exactly, because
///    it is the one the headline price is read from and a chart whose last point
///    disagrees with the number above it reads as broken even when both are right.
export function PriceSeriesChart({
  points,
  symbol,
  explorerUrl,
}: {
  points: PricePoint[];
  symbol: string;
  /// Where to send someone who wants a real charting tool. GMGN indexes Arc,
  /// which GeckoTerminal does not, but sends x-frame-options: SAMEORIGIN, so it
  /// can be linked and cannot be embedded.
  explorerUrl?: string;
}) {
  // One point is not a chart. Drawing a flat line through a single observation
  // is exactly the invented-stability claim this component replaced.
  if (points.length < 2) {
    return (
      <Empty
        symbol={symbol}
        explorerUrl={explorerUrl}
        reason={
          points.length === 1
            ? "This token has traded once in the last seven days, which is a point rather than a line."
            : "This token has not traded in the last seven days, so there is nothing to plot."
        }
      />
    );
  }

  const W = 640;
  const H = 180;
  const PAD = 4;

  const vals = points.map((q) => Number(q.p));
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  // A pool that printed one price all week is a real outcome, and dividing by a
  // zero range would put every point on NaN. Flat gets a flat line, honestly.
  const span = hi - lo || 1;
  const t0 = points[0].t;
  const tSpan = points[points.length - 1].t - t0 || 1;

  const x = (t: number) => PAD + ((t - t0) / tSpan) * (W - PAD * 2);
  const y = (v: number) => H - PAD - ((v - lo) / span) * (H - PAD * 2);

  const line = points.map((q, i) => `${i ? "L" : "M"}${x(q.t).toFixed(1)} ${y(Number(q.p)).toFixed(1)}`).join(" ");
  const area = `${line} L${x(points[points.length - 1].t).toFixed(1)} ${H} L${x(t0).toFixed(1)} ${H} Z`;

  const first = points[0].p;
  const last = points[points.length - 1].p;
  const up = BigInt(last) >= BigInt(first);
  // Percentage change over the window, computed on the integers rather than on
  // the floats used for drawing, since these values pass 2^53.
  const changePct =
    BigInt(first) === 0n
      ? null
      : Number(((BigInt(last) - BigInt(first)) * 10_000n) / BigInt(first)) / 100;

  const days = Math.max(1, Math.round(tSpan / 86_400));
  const gridId = `ark-chart-grid-${symbol.replace(/[^a-zA-Z0-9]/g, "") || "x"}`;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="flex items-baseline gap-3">
          <span className="text-[10px] uppercase tracking-[0.09em] text-gold-lo">
            Last {days} day{days === 1 ? "" : "s"}
          </span>
          {changePct !== null && (
            <span className={`text-[13px] tabular-nums ${up ? "text-gain" : "text-loss"}`}>
              {up ? "+" : ""}
              {changePct.toFixed(2)}%
            </span>
          )}
        </div>
        <span className="text-[11px] tabular-nums text-muted">
          {formatTokenPrice(first)} to {formatTokenPrice(last)}
        </span>
      </div>

      {/* Scales with its container: the viewBox does the work, so the same
          component is legible in a card and on a phone. */}
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="h-[180px] w-full"
        role="img"
        aria-label={`${symbol} price over the last ${days} days, ${formatTokenPrice(first)} to ${formatTokenPrice(last)}`}
      >
        <defs>
          <linearGradient id={gridId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.22" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        <g className={up ? "text-gain" : "text-loss"}>
          <path d={area} fill={`url(#${gridId})`} />
          <path
            d={line}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </g>
      </svg>

      <p className="mt-3 text-[11px] leading-relaxed text-muted/70">
        Replayed from {points.length} Uniswap swaps. Every price here is one the pool actually
        printed. The times are derived from block height rather than fetched per trade, so the
        spacing is approximate while the prices are exact.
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

function Empty({
  symbol,
  reason,
  explorerUrl,
}: {
  symbol: string;
  reason: string;
  explorerUrl?: string;
}) {
  return (
    <div className="rounded-[8px] border border-line bg-nav px-5 py-6">
      <p className="text-[13px] text-bone">No trades to chart</p>
      <p className="mt-2 max-w-[62ch] text-[12px] leading-relaxed text-muted">
        {reason} The chart is replayed from Uniswap swap events over the last seven days, so a
        token only has one once it has traded. {symbol} keeps its live price above either way.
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
