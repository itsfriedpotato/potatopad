/// The brand's signature component. Gold fill on a dark track, used for
/// bonding-curve progress (BOARDING) on the board page and reused verbatim for
/// the next-liquidation bar on the token page. Same component, two labels.
export function ProgressBar({label, pct, describe}: {label: string; pct: number; describe?: string}) {
  const clamped = Math.max(0, Math.min(100, pct));
  return (
    <div>
      <div className="flex items-baseline justify-between mb-1.5">
        <span className="text-[10px] tracking-[0.09em] uppercase text-gold-lo">{label}</span>
        <span className="text-[11px] text-muted tabular-nums">{clamped.toFixed(0)}%</span>
      </div>
      <div
        className="ark-bar"
        role="progressbar"
        aria-valuenow={clamped}
        aria-valuemin={0}
        aria-valuemax={100}
        // A role="progressbar" with no accessible name is announced as just a
        // number. The visible label is a two-word fragment, so screen readers
        // get a full sentence instead.
        aria-label={describe ?? `${label}, ${clamped.toFixed(0)} percent`}
      >
        <i style={{width: `${clamped}%`}} />
      </div>
    </div>
  );
}
