const R = 46;
const C = 2 * Math.PI * R;

/// 🔴 THE SAME FOUR COLOURS AND THE SAME ORDER AS THE CREATE SCREEN'S DONUT,
/// because a creator who sets an allocation on /create and then opens their
/// token's page is looking at one decision twice. Different colours for the
/// same four buckets would read as two unrelated charts. `stroke-gold`,
/// `stroke-bone`, `stroke-gold-hi`, `stroke-ash` in this order is copied from
/// `SEGMENTS` in app/create/page.tsx - if that list is ever recoloured, this
/// one has to move with it.
const PARTS = [
  {key: "creator", label: "Creator", stroke: "stroke-gold", dot: "bg-gold"},
  {key: "burn", label: "Buyback and burn", stroke: "stroke-bone", dot: "bg-bone"},
  {key: "dividends", label: "Dividends", stroke: "stroke-gold-hi", dot: "bg-gold-hi"},
  {key: "liquidity", label: "Liquidity", stroke: "stroke-ash", dot: "bg-ash"},
] as const;

export type Allocation = {creator: number; burn: number; dividends: number; liquidity: number};

/// Where a launch's tax goes, as shares of the tax.
///
/// 🔴 SHARES OF THE TAX, NEVER OF A TRADE, and the caption says so because the
/// rates sit directly above this in the same card. A token taking 1% and
/// sending all of it to its creator shows "Creator 100%" here. Printing "1%"
/// instead - the share multiplied back out to trade terms - is arithmetically
/// true and reads as the creator getting one percent OF THE TAX, which is wrong
/// by two orders of magnitude. The board card had exactly that bug.
///
/// A bucket at zero is DROPPED rather than drawn at 0%. These are fixed at
/// launch and can never become non-empty, so a row reading "Dividends 0%" would
/// suggest a feature that is merely idle rather than one this token does not
/// have. The same rule the board's hover panel follows.
export function TaxAllocation({allocation}: {allocation: Allocation}) {
  const rows = PARTS.map((p) => ({...p, bps: allocation[p.key]})).filter((r) => r.bps > 0);
  const total = rows.reduce((n, r) => n + r.bps, 0);
  if (rows.length === 0 || total === 0) return null;

  // Percentages are rounded for display but the ARCS are drawn from the raw
  // bps, so four shares that each round down still close the circle.
  let cursor = 0;
  const arcs = rows.map((r) => {
    const len = (r.bps / total) * C;
    const a = {key: r.key, stroke: r.stroke, len, start: cursor};
    cursor += len;
    return a;
  });

  return (
    <div className="mt-5 border-t border-line pt-4">
      <p className="text-[10px] uppercase tracking-[0.1em] text-muted">Where the tax goes</p>

      <div className="mt-3 flex items-center gap-4">
        <ul className="min-w-0 flex-1 space-y-1.5">
          {rows.map((r) => (
            <li key={r.key} className="flex items-center gap-2 text-[13px]">
              <span aria-hidden className={`h-2 w-2 shrink-0 rounded-[2px] ${r.dot}`} />
              <span className="min-w-0 flex-1 truncate text-muted">{r.label}</span>
              <span className="tabular-nums text-bone">{(r.bps / 100).toFixed(r.bps % 100 === 0 ? 0 : 1)}%</span>
            </li>
          ))}
        </ul>

        {/* Decorative: every number it encodes is in the list beside it, so a
            screen reader that skips this loses nothing. */}
        <svg
          aria-hidden
          viewBox="0 0 120 120"
          className="h-[92px] w-[92px] shrink-0 -rotate-90"
        >
          <circle cx="60" cy="60" r={R} fill="none" strokeWidth="13" className="stroke-line" />
          {arcs.map((a) => (
            <circle
              key={a.key}
              cx="60"
              cy="60"
              r={R}
              fill="none"
              strokeWidth="13"
              strokeLinecap="butt"
              strokeDasharray={`${a.len} ${C - a.len}`}
              strokeDashoffset={-a.start}
              className={a.stroke}
            />
          ))}
        </svg>
      </div>
    </div>
  );
}
