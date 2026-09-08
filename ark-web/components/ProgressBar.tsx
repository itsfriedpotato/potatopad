/// The brand's signature component. Gold fill on a dark track, used for
/// bonding-curve progress (BOARDING) on the board page and reused verbatim for
/// the next-liquidation bar on the token page. Same component, two labels.
/// How far along, in words, from basis points.
///
/// The rule that matters: a bar that has not reached the bond tick must NEVER
/// print "100%". 99.6% rounds to 100 and then reads as done, on a token that is
/// not done and whose `bonded` flag is still false - which is exactly the state
/// $ARCASH was in when it showed "BOARDING 100%" while the Portal's own
/// `bondable()` said no. The number and the fact have to agree.
///
/// The crown had this right and the bar did not, so the rule lives here now and
/// both read it. Two implementations of one sentence is how they drift.
///
/// "<1%" and ">99%" borrow the design system's "<$1" form rather than printing
/// a number that is not true, and both are spelled out for the accessible name
/// because screen readers do not reliably announce "<" or ">".
export function boardingLabel(bps: number): {text: string; spoken: string; ready: boolean} {
  const pct = Math.round(Math.max(0, Math.min(10_000, bps)) / 100);
  if (bps >= 10_000) return {text: "Ready", spoken: "ready to bond", ready: true};
  if (bps > 0 && pct === 0) return {text: "<1%", spoken: "less than 1%", ready: false};
  if (pct === 100) return {text: ">99%", spoken: "more than 99%", ready: false};
  return {text: `${pct}%`, spoken: `${pct}%`, ready: false};
}

export function ProgressBar({
  label,
  pct,
  describe,
  text,
}: {
  label: string;
  pct: number;
  describe?: string;
  /// Overrides the right-hand figure. The token page's liquidation bar wants a
  /// plain percentage; the board wants {boardingLabel}'s wording, which can say
  /// "Ready" or ">99%" where a raw percentage would say something untrue.
  text?: string;
}) {
  const clamped = Math.max(0, Math.min(100, pct));
  return (
    <div>
      <div className="flex items-baseline justify-between mb-1.5">
        {/* text-gold, never gold-lo as ink. gold-lo is solved to sit at 3:1 on the
            card so it can carry a BORDER; on the dark card it measures 3.10:1,
            which is a pass for a boundary and a fail for 10px text, where the
            floor is 4.5. gold is the drop-in at 4.62:1 dark and 7.10:1 light.
            (It was 2.53:1 before the Hairline palette lifted gold-lo off the
            floor - the number moved, the conclusion did not.) The fill below is
            unchanged: it is a block, not text, and the .ark-bar rule owns it. */}
        <span className="text-[10px] tracking-[0.09em] uppercase text-gold">{label}</span>
        <span className="text-[11px] text-muted tabular-nums">{text ?? `${clamped.toFixed(0)}%`}</span>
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
