"use client";

import {useMemo, useRef, useState} from "react";

/// One point of the drawn line, reduced to what a readout needs.
///
/// GEOMETRY AND FORMATTING ARE BOTH ALREADY DONE. `x` and `y` are viewBox units
/// computed by the server component that drew the line, and `at` and `price` are
/// finished display strings. That is the whole design of this file: it holds no
/// copy of the x()/y() projection, no `formatTokenPrice`, no bigint and no
/// notion of what a price scale is.
///
/// The alternative was to pass the raw points and the six constants the
/// projection needs, and re-derive x and y here. That is a second
/// implementation of a formula, in a second file, that agrees with the first
/// until someone edits one of them - and it would fail by drawing the marker a
/// few pixels off the line it is supposed to be marking, which reads as a
/// rendering quirk rather than as a bug. Precomputing costs a slightly larger
/// serialised payload and removes the entire class.
export type Mark = {
  /// viewBox units, ascending. Several swaps can share a block and therefore a
  /// timestamp, so equal values are expected and either of a tied pair is an
  /// equally true answer.
  x: number;
  y: number;
  /// Already formatted, already carrying its zone, and already carrying the
  /// "approx" qualifier when the caller's timestamps are inferred rather than
  /// measured.
  at: string;
  /// The money figure, ALREADY DENOMINATED AND ALREADY FORMATTED. It is a market
  /// cap when the caller knew the supply and a per-token price when it did not,
  /// and this file cannot tell which and does not need to: it prints the string.
  /// That is what keeps the supply multiply and the 1e24 scale in exactly one
  /// place rather than in a server copy and a client copy that agree until one
  /// of them is edited.
  money: string;
};

/// What the pointer or the keyboard is resting on. `null` is idle.
type Cursor = {kind: "point"; i: number} | {kind: "hole"} | null;

/// The interactive layer over a server-rendered price line.
///
/// WHY THIS IS A SEPARATE FILE AT ALL, since a `useState` in the chart itself
/// would have been fewer lines: the chart draws two 6KB path strings, builds its
/// runs, and sorts 513 bigints to label its extremes. Putting the hover state in
/// that component means React re-runs all of it to move a one-pixel rule, and
/// ships the code to do it to every visitor. The line is a static picture of a
/// finished walk; only the marker and the readout change. So the line stays a
/// server component with no JavaScript behind it, arrives as `children`, and
/// this file owns the two things that actually move.
///
/// The marker overlay is a second SVG on the SAME viewBox as the first,
/// absolutely positioned over it. Alignment is therefore exact by construction
/// rather than by two files agreeing about padding.
export function ChartCursor({
  marks,
  absentLabel,
  breaks,
  W,
  H,
  accent,
  children,
  gutter,
  footer,
}: {
  marks: Mark[];
  /// What to print in the money slot over a hole. Supplied rather than hardcoded
  /// because this file does not know whether it is showing caps or prices, and
  /// "No price" standing under a heading that says Market cap would be the card
  /// contradicting itself in two adjacent lines.
  absentLabel: string;
  /// Indices AFTER which an unread block range sits. The readout must refuse to
  /// answer inside one: see the hole test in `locate`.
  breaks: number[];
  W: number;
  H: number;
  /// The line's colour class, so the marker dot matches the series it marks.
  accent: string;
  /// The server-rendered `<svg>` holding the line. Passed through untouched.
  children: React.ReactNode;
  /// The money axis, as finished server-rendered nodes, placed in a fixed-width
  /// column to the RIGHT of the plot.
  ///
  /// A column rather than something drawn inside the SVG, and the reason is the
  /// one thing about this chart that surprises everyone once: the plot sets
  /// `preserveAspectRatio="none"`, so the viewBox is stretched horizontally by
  /// whatever ratio the container needs. The LINE wants exactly that distortion.
  /// A numeral very much does not, and at 288px inside a card the horizontal
  /// scale is about 0.45, which would squash every label to nonsense. So the
  /// shape is SVG and every character on this chart is real HTML at its real
  /// size.
  ///
  /// Passed in already rendered, so this file still holds no formatter: it
  /// decides where the column goes, never what is in it.
  gutter?: React.ReactNode;
  /// The time axis, placed UNDER the plot and inside the plot's own column, so
  /// its ticks line up with the x positions they name rather than with the card.
  footer?: React.ReactNode;
}) {
  const [cursor, setCursor] = useState<Cursor>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  // Keyed on CONTENT, not on array identity. `breaks` is a fresh array on every
  // render of the parent, so depending on the array itself would rebuild this
  // each time while reading as though it memoised, and a memo that never hits is
  // worse than no memo because the next reader believes it.
  const breakKey = breaks.join(",");
  const holes = useMemo(
    () => new Set(breaks),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- breakKey is the content of breaks
    [breakKey]
  );

  if (marks.length < 2) return <>{children}</>;

  /// Locate a pointer at an x on the line, then answer with the NEAREST recorded
  /// swap - or with "hole" when that x falls inside a range nobody read.
  ///
  /// The hole test comes first, and it is the reason this is not a plain nearest
  /// search. Snapping into a hole would report the swap on whichever edge is
  /// closer, so a reader scrubbing across a refused range would watch a price
  /// hold steady across it: exactly the "we could not look" drawn as "it did not
  /// move" that the broken line exists to prevent, reintroduced through the
  /// readout.
  ///
  /// It also never interpolates. The value under the cursor is always some
  /// swap's own recorded price, never a blend of the two either side, because
  /// every point on this line is a price that genuinely printed and a blended
  /// one is a price nobody paid.
  function locate(clientX: number): Cursor {
    const el = boxRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    // A hidden tab, or a frame before layout, reports a zero-width box and the
    // ratio below would be Infinity. Refusing to answer is right: there is
    // nothing on screen to have pointed at.
    if (r.width <= 0) return null;

    // The line's viewBox maps linearly onto the box because its
    // preserveAspectRatio is "none", so this is arithmetic rather than a matrix.
    const px = ((clientX - r.left) / r.width) * W;

    if (px <= marks[0].x) return {kind: "point", i: 0};
    if (px >= marks[marks.length - 1].x) return {kind: "point", i: marks.length - 1};

    let lo = 0;
    let hi = marks.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (marks[mid].x <= px) lo = mid;
      else hi = mid;
    }
    if (holes.has(lo) && px > marks[lo].x && px < marks[hi].x) return {kind: "hole"};
    return {kind: "point", i: px - marks[lo].x <= marks[hi].x - px ? lo : hi};
  }

  const onPointer = (e: React.PointerEvent<HTMLDivElement>) => setCursor(locate(e.clientX));

  const step = (delta: number) =>
    setCursor((cur) => {
      const from = cur?.kind === "point" ? cur.i : marks.length - 1;
      return {kind: "point", i: Math.min(marks.length - 1, Math.max(0, from + delta))};
    });

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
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
        setCursor({kind: "point", i: marks.length - 1});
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
  // idle agrees with the figure above the card instead of contradicting it. It
  // also means the row is correct in the server HTML, before any of this file
  // has loaded.
  const inHole = cursor?.kind === "hole";
  const mark = marks[cursor?.kind === "point" ? cursor.i : marks.length - 1];
  const state = inHole
    ? "this range was refused, so there is no observation to report"
    : cursor
      ? `swap ${(cursor as {i: number}).i + 1} of ${marks.length}`
      : "latest";

  return (
    <>
      {/* THE READOUT, IN ITS OWN FULL-WIDTH ROW, and both halves of that matter.
          Its own row means a price that changes width as the pointer moves can
          shift nothing outside it. justify-between then pins the time left and
          the price right, so neither can push the other around either: the only
          thing that moves is the slack between them, and tabular-nums stops the
          digits themselves twitching.

          THE ROW IS HELD TO ONE LINE, which `min-h` alone never did. The stated
          goal - no layout shift while reading, reserve the space, tabular-nums,
          keep an idle state - was right, and the row met it at the width it was
          measured at. That measurement was DESKTOP ONLY: this row is 686px wide
          at a 1280px viewport, where both halves have slack and nothing can
          wrap, so `min-h` was never actually the thing holding the height and
          the gap did not show. min-height sets a floor, not a ceiling, so a card
          narrow enough to wrap either half grew instead. Measured at a 320px
          viewport, where the card leaves this row 238px: the idle "04 Sep 05:24 UTC
          latest / $131.3K" is 19.5px tall, but a mark carrying " approx" is
          35.4 and the "No market cap" state is 39. That difference lands under
          a finger that is dragging along the plot, so the chart and everything
          below it jumped 16 to 20px as the reader scrubbed - the one thing this
          row exists to prevent.

          So the time TRUNCATES and the money never does. The money is the
          answer to the question the scrub is asking and it is the shorter of
          the two, so it takes `shrink-0` and the time gives way with an
          ellipsis. At 320 that costs the tail of the timestamp only on the
          widest marks; at 360 and up nothing truncates at all.

          One trap, and it is why `min-w-0` appears twice more up the tree in
          app/token/[address]/page.tsx. Making these two spans nowrap raises the
          row's min-content width to the sum of both, and a grid item defaults to
          min-width:auto, so the chart card refused to shrink below it and pushed
          the DOCUMENT to 346px inside a 320px viewport - trading a vertical jump
          for a horizontal scrollbar. `truncate` on this span does not undo that
          on its own; the `min-w-0` on the column and on the Card is what lets
          the track win. Remove either and the blowout comes back.

          aria-live, because for a keyboard or screen-reader user this row IS the
          chart. "polite" rather than "assertive": stepping with an arrow key
          should be announced after whatever is already speaking, not over it. */}
      <div
        aria-live="polite"
        className="mb-2 flex min-h-[18px] items-baseline justify-between gap-3 text-[11px] tabular-nums"
      >
        <span className={`min-w-0 flex-1 truncate ${inHole ? "text-muted" : "text-muted/80"}`}>
          {inHole ? "No trade here" : mark.at}
          <span className="ml-2 text-muted/60">{state}</span>
        </span>
        {/* Words, not a dash. A dash in the money slot reads as a value that
            failed to load; the words say the thing that is true, which is that
            there is no observation here to have a figure at all. */}
        <span
          className={`shrink-0 whitespace-nowrap text-[13px] ${inHole ? "text-muted" : "text-bone"}`}
        >
          {inHole ? absentLabel : mark.money}
        </span>
      </div>

      {/* `touch-action: pan-y` is the one declaration that makes this usable on
          a phone. Pointer events alone would let the chart swallow a vertical
          swipe, so the page would stop scrolling wherever a finger landed on it.
          pan-y hands vertical gestures back to the page and keeps horizontal
          ones, which is exactly the split this wants: drag sideways to scrub,
          drag up to scroll away.

          The handlers sit on this wrapper rather than on the line's own svg
          because that svg is server-rendered and arrives as children. Key events
          bubble here from it, and it carries the tabIndex, so the focus target
          and the accessible name are both in the no-JS HTML. */}
      {/* items-start, not the default stretch: the gutter states its own height
          to match the plot exactly, and stretching it to cover the footer row as
          well would slide every money label down by half a line.

          The plot is `min-w-0 flex-1` and the gutter is `shrink-0`. That pairing
          is what makes horizontal overflow structurally impossible rather than a
          thing to test for at each width: the column that can shrink does, and
          the one that cannot is a fixed number of pixels. min-w-0 is the
          load-bearing half - a flex item defaults to min-width:auto and refuses
          to shrink below its content. */}
      <div className="flex items-start gap-1.5">
        <div className="min-w-0 flex-1">
      <div
        ref={boxRef}
        className="relative touch-pan-y"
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
      >
        {children}
        {/* The marker, drawn only when it marks something. Over a hole there is
            no observation, so nothing is drawn and the readout says why: a rule
            standing in an unread range would point at a price never recorded.

            Same viewBox and same preserveAspectRatio as the line beneath, so the
            two are registered by construction. pointer-events-none so it cannot
            intercept the gesture that positions it. */}
        {!inHole && (
          <svg
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-0 h-full w-full"
            aria-hidden="true"
          >
            <g className={accent}>
              <line
                x1={mark.x}
                y1="0"
                x2={mark.x}
                y2={H}
                stroke="var(--muted)"
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
                opacity={cursor ? 0.75 : 0.35}
              />
              {/* The halo, and ONLY on the latest point. Under a crosshair the
                  marker is answering "what was the price here", and a pulsing
                  answer to a question about the past is noise. `cursor` is set
                  exactly when the reader is pointing at something. */}
              {!cursor && (
                <circle
                  className="argus-tip-halo"
                  cx={mark.x}
                  cy={mark.y}
                  r="3"
                  fill="currentColor"
                  pointerEvents="none"
                />
              )}
              <circle
                className="argus-tip"
                cx={mark.x}
                cy={mark.y}
                r="3"
                fill="currentColor"
                stroke="var(--card)"
                strokeWidth="1.5"
                vectorEffect="non-scaling-stroke"
              />
            </g>
          </svg>
        )}
      </div>
          {footer}
        </div>
        {gutter}
      </div>
    </>
  );
}
