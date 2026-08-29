export type PricePoint = {
  /// Unix seconds.
  t: number;
  /// Native 18dp USDC per whole token, which is the scale a router quote
  /// returns on Arc (see lib/arc.ts).
  priceE18: bigint;
};

/// UTC on purpose. This renders on the server, so a locale-local timestamp
/// would be the *server's* timezone silently presented as the visitor's.
const hhmm = (t: number) => new Date(t * 1000).toISOString().slice(11, 16);

/// formatUsd() truncates at 2dp, which renders every memecoin price as "$0.00".
/// Prices therefore get their own formatter off the raw 18dp value.
export function formatPrice(priceE18: bigint, dp = 8): string {
  const ONE = 10n ** 18n;
  const whole = priceE18 / ONE;
  const frac = (priceE18 % ONE).toString().padStart(18, "0").slice(0, dp);
  return `$${whole.toLocaleString("en-US")}.${frac}`;
}

const W = 720;
const H = 250;
const PAD = {top: 20, right: 58, bottom: 26, left: 10};
const PLOT_W = W - PAD.left - PAD.right;
const PLOT_H = H - PAD.top - PAD.bottom;
const BASE_Y = PAD.top + PLOT_H;

/// The page's only chart, by explicit instruction: no volume sub-chart, no
/// sparkline anywhere else. Stays a server component: the hover crosshair is
/// pure CSS (group-hover), so there is no state and nothing to hydrate.
export function PriceChart({points}: {points: readonly PricePoint[]}) {
  // Pixel math in Number, not bigint: bigint has no fractions, and a price in
  // wei (~1e14) is nowhere near the float53 ceiling.
  const values = points.map((p) => Number(p.priceE18));
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  // Pad the domain so the line never touches the frame. The `|| 1` guards a
  // dead-flat series, which would otherwise divide by zero.
  const headroom = (hi - lo) * 0.15 || 1;
  const dMin = lo - headroom;
  const dMax = hi + headroom;

  const x = (i: number) => PAD.left + (PLOT_W * i) / (points.length - 1);
  const y = (v: number) => PAD.top + PLOT_H * (1 - (v - dMin) / (dMax - dMin));

  // Straight segments, never a smoothed spline: a curve through these points
  // would draw prices that never traded.
  const line = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(2)} ${y(v).toFixed(2)}`).join(" ");
  const area = `${line} L${x(values.length - 1).toFixed(2)} ${BASE_Y} L${x(0).toFixed(2)} ${BASE_Y} Z`;

  const gridlines = [0, 1, 2, 3].map((k) => dMin + ((dMax - dMin) * k) / 3);
  const bandW = PLOT_W / (points.length - 1);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img"
         aria-label="Price over the last 24 hours">
      {gridlines.map((v) => (
        <g key={v}>
          <line x1={PAD.left} x2={PAD.left + PLOT_W} y1={y(v)} y2={y(v)}
                className="stroke-bone/10" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          {/* Axis labels are hidden on phones: the viewBox scales to ~0.4 there,
              which would render 10px type at about 4px. The shape still reads. */}
          <text x={W - 4} y={y(v) + 3.5} fontSize={10} textAnchor="end"
                className="hidden fill-muted tabular-nums sm:block">
            {formatPrice(BigInt(Math.round(v)), 6)}
          </text>
        </g>
      ))}

      {/* Flat matte wash, not a fade. The brand bans gradients outside gold's
          own metallic ramp, and a flat fill is the oil-paint reading anyway. */}
      <path d={area} className="fill-gold/10" />
      <path d={line} fill="none" className="stroke-gold" strokeWidth={2}
            strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />

      <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r={4}
              className="fill-gold-hi stroke-card" strokeWidth={2} vectorEffect="non-scaling-stroke" />

      {points.map((p, i) =>
        i % 6 === 0 ? (
          <text key={p.t} x={x(i)} y={H - 8} fontSize={10} textAnchor={i === 0 ? "start" : "middle"}
                className="hidden fill-muted sm:block">
            {hhmm(p.t)}
          </text>
        ) : null,
      )}

      {/* One invisible band per point. Hovering it reveals that point's cue and
          a readout parked in the top gutter, where the line can never reach,
          which is why the readout has no collision logic. */}
      {points.map((p, i) => {
        // The end bands stretch into the gutters rather than being clipped in
        // half, so the current price, the point most worth hovering, has a
        // full-size target instead of a sliver at the plot's edge.
        const isFirst = i === 0;
        const isLast = i === points.length - 1;
        const bandX = isFirst ? 0 : x(i) - bandW / 2;
        const width = isFirst
          ? bandW / 2 + PAD.left
          : isLast
            ? bandW / 2 + PAD.right
            : bandW;
        return (
        <g key={p.t} className="group">
          <rect x={bandX} y={0} width={width} height={H} className="fill-transparent" />
          {/* Hidden below sm for the same reason the axis labels are: on a phone
              this is a shape, not a readout, and a tap would latch :hover on. */}
          <g className="hidden pointer-events-none opacity-0 transition-opacity duration-100 group-hover:opacity-100 sm:block">
            <line x1={x(i)} x2={x(i)} y1={PAD.top} y2={BASE_Y} className="stroke-gold-lo"
                  strokeWidth={1} vectorEffect="non-scaling-stroke" />
            <circle cx={x(i)} cy={y(values[i])} r={3.5} className="fill-gold-hi stroke-card"
                    strokeWidth={2} vectorEffect="non-scaling-stroke" />
            <rect x={PAD.left} y={2} width={200} height={16} className="fill-card" />
            <text x={PAD.left} y={14} fontSize={11} className="fill-bone tabular-nums">
              {hhmm(p.t)} UTC
              <tspan className="fill-gold" dx={10}>{formatPrice(p.priceE18)}</tspan>
            </text>
          </g>
        </g>
        );
      })}
    </svg>
  );
}
