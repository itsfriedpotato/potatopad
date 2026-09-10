import {formatUsd} from "@/lib/arc";
import {
  cashChartCaption,
  type CashChartView,
  type CashSegment,
} from "@/lib/portfolio/cashChart";

/**
 * THE CASH BALANCE OVER TIME, AND THE THREE THINGS IT REFUSES TO DRAW.
 *
 * Server rendered. It is a static path over data the server already holds, so
 * nothing about it needs a browser, and shipping it as a client component would
 * put a series in the bundle to draw a picture the server can draw.
 *
 * 🔴 IT IS "CASH", NOT "PORTFOLIO BALANCE", AND THE TITLE IS LOAD-BEARING. The
 * reference this is modelled on draws an account balance. What the snapshot pass
 * records is the wallet's USDC and nothing else: token holdings are valued from
 * the board at CURRENT prices, so a historical line through them would need a
 * price at each past block, which is a different table. Labelling this
 * "Portfolio balance" would invite the subtraction against the total above it,
 * and the difference would be every token the wallet holds. So it says cash,
 * and it means cash.
 *
 * 🔴 EVERY BRANCH BELOW IS A REFUSAL SOMEBODY COULD DELETE AND NOT NOTICE. The
 * decisions are made in lib/portfolio/cashChart.ts, with tests, precisely so
 * this file cannot quietly start drawing what it should not. Read that module
 * before changing a condition here.
 */
export function CashChart({view}: {view: CashChartView}) {
  // 🔴 NOTHING AT ALL. No frame, no axis, no empty state. The collector is not
  // running on this deployment, so there is no series and no claim to make about
  // one; an empty frame invites a reader to conclude their balance is zero.
  if (view.kind === "not-collecting") return null;

  if (view.kind === "never-observed") {
    // 🔴 ITS OWN COPY, NEVER AN EMPTY AXIS. "We were not looking" and "you held
    // nothing" are different sentences and only one of them is true. The second
    // line says why rather than leaving somebody to wonder whether their own
    // history was lost.
    return (
      <div className="mt-5 border-t border-line pt-4">
        <p className="text-[10px] uppercase tracking-[0.12em] text-hint">Cash history</p>
        <p className="mt-1.5 text-[12px] text-muted">
          No history yet. This chart fills in from the first day the wallet is seen.
        </p>
      </div>
    );
  }

  if (view.kind === "single") {
    // 🔴 THE READING AS A SENTENCE, NOT AS A CHART WITH ONE DOT IN IT. A line
    // needs two points; one sample drawn on an axis is a speck in an empty plot
    // area and reads as a fault. This is the state EVERY wallet is in on the
    // first day it is sampled, so it is worth saying properly.
    return (
      <div className="mt-5 border-t border-line pt-4">
        <p className="text-[10px] uppercase tracking-[0.12em] text-hint">Cash history</p>
        <p className="mt-1.5 text-[12px] tabular-nums text-muted">
          One reading so far: {formatUsd(BigInt(view.usdc6))} on {view.day}.
        </p>
      </div>
    );
  }

  const points = view.segments.flatMap((s) => s.points);
  const values = points.map((p) => Number(p.usdc6));
  const lo = Math.min(...values);
  const hi = Math.max(...values);

  // A flat series has no range to scale by, and dividing by it would put every
  // point at NaN. Drawn down the middle instead, which is what a flat line is.
  const span = hi - lo;
  const first = dayIndexOf(points[0].day);
  const last = dayIndexOf(points[points.length - 1].day);
  const days = last - first;

  const W = 600;
  const H = 64;
  // 🔴 ONE DAY IS CENTRED, NOT PINNED TO THE LEFT EDGE. A series spanning a
  // single day has no width to spread across, and the obvious `Math.max(1, ...)`
  // guard against dividing by zero puts that lone reading at x=0, half of it
  // hanging off the left of the frame. It reads as a rendering fault rather than
  // as the one measurement it is, which matters because ONE DAY IS THE STATE
  // EVERY WALLET STARTS IN the moment the keeper begins sampling.
  const x = (day: string) => (days === 0 ? W / 2 : ((dayIndexOf(day) - first) / days) * W);
  const y = (v: number) => (span === 0 ? H / 2 : H - ((v - lo) / span) * H);

  return (
    <div className="mt-5 border-t border-line pt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-[10px] uppercase tracking-[0.12em] text-hint">Cash history</p>
        {/* THE LEFT EDGE, SPELLED OUT. An axis that starts at the first sample
            says the wallet held nothing before it. It did not; nobody was
            looking, and this is the line that says so. */}
        <p className="text-[11px] tabular-nums text-muted">Observed from {view.observedFrom}</p>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="mt-2.5 h-[64px] w-full overflow-visible"
        role="img"
        aria-label={`Cash balance from ${view.observedFrom} to ${view.observedTo}, ${formatUsd(BigInt(points[0].usdc6))} to ${formatUsd(BigInt(points[points.length - 1].usdc6))}`}
      >
        {/* 🔴 ONE PATH PER SEGMENT AND THEY ARE NEVER JOINED. The space between
            two segments is days nobody read, and a line across it asserts a
            balance that was never observed. `cashSegments` decides where the
            breaks are; this only honours them. */}
        {view.segments.map((seg: CashSegment, i: number) => (
          <path
            key={i}
            d={pathFor(seg, x, y)}
            fill="none"
            stroke="var(--gold)"
            strokeWidth={1.75}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {/* A single point has no line to draw, so it gets a dot. Without this a
            one-day series renders as nothing at all, which reads as a bug. */}
        {view.segments
          .filter((s) => s.points.length === 1)
          .map((s, i) => (
            <circle
              key={`d${i}`}
              cx={x(s.points[0].day)}
              cy={y(Number(s.points[0].usdc6))}
              r={2.5}
              fill="var(--gold)"
              vectorEffect="non-scaling-stroke"
            />
          ))}
      </svg>

      {/* WHAT THE LINE DOES NOT COVER. Absences only: days nobody read and a
          collector that has stopped. It never says the series is complete. */}
      {cashChartCaption(view) ? (
        <p className="mt-1.5 text-[11px] text-muted">{cashChartCaption(view)}</p>
      ) : null}
    </div>
  );
}

const DAY_MS = 86_400_000;

/// `YYYY-MM-DD` to a day index. The points reaching here have already been
/// through `cashSegments`, which drops anything unparseable, so this is total
/// over what it is actually given.
function dayIndexOf(day: string): number {
  return Math.floor(Date.parse(`${day}T00:00:00Z`) / DAY_MS);
}

function pathFor(
  seg: CashSegment,
  x: (day: string) => number,
  y: (v: number) => number,
): string {
  return seg.points
    .map((p, i) => `${i === 0 ? "M" : "L"}${x(p.day).toFixed(2)} ${y(Number(p.usdc6)).toFixed(2)}`)
    .join(" ");
}
