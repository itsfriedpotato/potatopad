/**
 * A WORD-SIZED PRICE LINE, and the emphasis is on word-sized.
 *
 * Tufte's own definition of a sparkline is "a small intense, simple, word-sized
 * graphic with typographic resolution": no axes, no labels, no gridlines, no
 * legend. It sits in a table cell at the same optical weight as the number
 * beside it and answers one question, which is what the shape has been doing,
 * not what any point on it was.
 *
 * 🔴 IT LIVES HERE RATHER THAN IN components/TokenIndex.tsx BECAUSE THAT FILE IS
 * `"use client"`. This is a pure function of its props with no state, no effect
 * and no handler, so it renders perfectly well on a server. Left where it was,
 * the board's server-rendered rows could only have it by importing a client
 * module and dragging the whole token index into the bundle with it, or by
 * growing a second copy that would drift. One renderer, two callers.
 *
 * 🔴 NULL RATHER THAN A FLAT LINE, and it is the same discipline the rest of
 * this board keeps. Fewer than two points is not a price that did not move, it
 * is a price nobody has enough of, and a horizontal line through the middle of
 * a cell is a confident claim about a token we cannot describe.
 *
 * `aria-hidden`, deliberately. The change figure beside it carries the direction
 * in a sign and a colour and is what a screen reader should read; a path
 * description would be noise. That also means this may NEVER be the only thing
 * on the row saying which way a token went, which is WCAG 1.4.1 at Level A.
 */
export function Spark({
  points,
  up,
  className,
}: {
  points: number[] | null;
  up: boolean;
  /// Overrides the intrinsic 64x20 box. `preserveAspectRatio="none"` is already
  /// set, so a caller passing `w-full` stretches the line horizontally without
  /// distorting the stroke - `vectorEffect="non-scaling-stroke"` keeps that at
  /// 1.25px however far it is stretched. The board card uses this because the
  /// card's own money row is measured to the pixel (see BoardControls.tsx:390)
  /// and a fixed 64px sparkline beside a value does not fit at 320px.
  className?: string;
}) {
  if (!points || points.length < 2) return null;
  const W = 64;
  const H = 20;
  const PAD = 2;
  const d = points
    .map((v, i) => {
      const x = (i / (points.length - 1)) * W;
      // 1 - v because SVG y grows downward and these are normalised with 1 as
      // the high price.
      const y = PAD + (1 - v) * (H - PAD * 2);
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width={W}
      height={H}
      preserveAspectRatio="none"
      aria-hidden="true"
      className={`block ${up ? "text-gain" : "text-loss"} ${className ?? ""}`}
    >
      <path
        d={d}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
