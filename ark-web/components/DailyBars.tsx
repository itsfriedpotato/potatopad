"use client";

import {useState} from "react";

import type {DailyMark} from "@/lib/dailyBars";

/// The interactive half of a daily bar card: the bars, and the readout for the
/// one under the pointer.
///
/// IT HOLDS ONE `useState` AND NOTHING ELSE, which is the same split
/// components/ChartCursor.tsx makes over the price line and for the same
/// reason. Every string it renders - the day, the value, the change against the
/// day before - was computed on the server by `dailySeries` and arrives
/// finished. There is no `formatCompactUsd` here, no bigint, no 1e6 scale and
/// no percentage arithmetic, so there is no second implementation of any of
/// them to drift away from the first.
///
/// THE BARS ARE BUTTONS, deliberately, and that is an accessibility fix rather
/// than a styling accident. The readout this replaces was a `title` attribute:
/// pointer-only, invisible to touch, and rendered by the browser at the CURSOR
/// rather than at the bar - which is the most likely reading of the second half
/// of the report, where a tooltip naming the newest day appeared to hover over
/// a bar at the other end of the row. A button is reachable by Tab, announces
/// its label to a screen reader, and gives a touch user something to press.
export function DailyBars({
  marks,
  leftLabel,
  rightLabel,
  className = "",
}: {
  marks: readonly DailyMark[];
  /// The oldest day, under the left end of the row. Passed in rather than
  /// derived here so the axis and the bars cannot disagree about which day sits
  /// at which end: both come from the same `marks` array on the server.
  leftLabel: string;
  rightLabel: string;
  className?: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const shown = active === null ? null : marks[active];

  return (
    <div className={className}>
      <div className="relative">
        {/* THE READOUT SITS ABOVE THE ROW AND IS CLAMPED AT BOTH ENDS. Centred
            on its bar for the middle of the series, and anchored to the left or
            right edge for the outer quarters, because a card centred on the
            first bar hangs off the side of a 320px screen. `pointer-events-none`
            so it can never sit between the pointer and the bar underneath it,
            which is how a hover readout starts flickering. */}
        {shown && active !== null && (
          <div
            className="pointer-events-none absolute bottom-full z-10 mb-2 w-max max-w-[180px] rounded-[8px] border border-line bg-nav px-3 py-2"
            style={position(active, marks.length)}
          >
            <div className="text-[11px] text-bone">{shown.label} UTC</div>
            <div className="mt-1 text-[14px] tabular-nums text-cream">{shown.value}</div>
            {/* Absent rather than "0%" or "n/a" when there is no prior day in
                the window or that day was zero. See `deltaFromPrior`. */}
            {shown.delta && <div className="mt-1 text-[10px] text-muted">{shown.delta}</div>}
          </div>
        )}

        <div className="flex h-[160px] items-end gap-[6px]">
          {marks.map((m, i) => (
            <button
              key={m.dayStartSec}
              type="button"
              // Click as well as hover, so the readout is reachable on a touch
              // screen, where there is no hover at all. Pressing the open bar
              // closes it.
              //
              // WITH A POINTER, clicking the bar already under the cursor
              // therefore hides its readout until you leave and come back,
              // because `onMouseEnter` opened it and this toggles it shut.
              // Left alone: touch is the case the click exists for and is
              // unaffected, and a pointer user who wants the card back has it
              // on the next move.
              onClick={() => setActive((a) => (a === i ? null : i))}
              onMouseEnter={() => setActive(i)}
              onMouseLeave={() => setActive((a) => (a === i ? null : a))}
              onFocus={() => setActive(i)}
              onBlur={() => setActive((a) => (a === i ? null : a))}
              // The whole readout, for a reader who will never see the card.
              aria-label={`${m.label} UTC: ${m.value}${m.delta ? `, ${m.delta}` : ""}`}
              className="group/bar flex h-full flex-1 items-end justify-center rounded-[3px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
            >
              <span
                className={`w-full max-w-[34px] rounded-[3px] transition-colors ${
                  // 🔴 THREE STEPS OF ONE HUE, AND EVERY ONE OF THEM WAS
                  // MEASURED ON THE RENDERED PIXELS IN BOTH THEMES. Opacity is
                  // not a colour: `gold/75` resolves against `--card`, which
                  // differs per theme, so a single number cannot be assumed to
                  // hold in both. Non-text marks need 3:1 (WCAG 1.4.11).
                  //
                  //                      dark card      light card
                  //   latest  gold-hi    7.92:1          10.57:1
                  //   normal  gold/75    3.38:1           4.25:1
                  //   separation          2.35:1           2.49:1
                  //
                  // 🔴 gold-hi RATHER THAN SOLID gold FOR THE HIGHLIGHT, and
                  // the previous pairing is why. `gold` over `gold/75` separated
                  // by only 1.41:1 in dark, which is a highlight the eye has to
                  // be told about - and the brief asks for the latest complete
                  // day to actually read as the highlighted one.
                  //
                  // This is NOT the `gold`/`gold-lo` pairing that was removed
                  // from this chart for inverting between themes. `gold-hi` is
                  // defined as the higher-contrast violet in BOTH themes -
                  // lighter than `gold` on the dark card, darker than it on the
                  // white one - so the highlight is always the more prominent
                  // mark, whichever way the ground runs. The numbers above are
                  // that claim, measured rather than assumed.
                  //
                  // `gold/60` was tried for the normal bars and rejected: 2.68:1
                  // in dark, under the floor. Widening the gap by dimming the
                  // many is the mistake this chart already shipped once.
                  m.latest ? "bg-gold-hi" : "bg-gold/75 group-hover/bar:bg-gold"
                }`}
                // A hairline for a zero day. A day the pad did not trade is a
                // fact that was measured; a gap in the row would read as data
                // we failed to read. `min-height` cannot do this, because the
                // element also has to be able to be exactly 100%.
                style={{height: `${Math.max(1.5, m.heightPct)}%`}}
              />
            </button>
          ))}
        </div>
      </div>

      {/* Ends only. A label under every bar is unreadable at this width, and the
          two that matter are where the window starts and where it stops. */}
      <div className="mt-2 flex justify-between text-[10px] tabular-nums text-muted">
        <span>{leftLabel}</span>
        <span>{rightLabel}</span>
      </div>
    </div>
  );
}

/// Where the readout sits over the row.
///
/// Three cases rather than a centred card with an overflow, because the card is
/// wider than a bar and the outer bars are against the card's own padding: a
/// `translateX(-50%)` on the first bar puts half the readout outside the
/// element. Exported for no one; kept beside its only caller.
function position(i: number, n: number): {left?: string; right?: string; transform?: string} {
  const centre = ((i + 0.5) / n) * 100;
  if (centre < 25) return {left: `${centre}%`};
  if (centre > 75) return {right: `${100 - centre}%`};
  return {left: `${centre}%`, transform: "translateX(-50%)"};
}
