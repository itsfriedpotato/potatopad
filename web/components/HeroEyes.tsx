/**
 * The hero artwork: a field of eyes, most of them open.
 *
 * It replaces a lattice of dots joined by lines, which was generic web3 filler
 * and said nothing about this product. This says the headline: some eyes never
 * close. Most of the field is open, three are shut, and the shut ones are drawn
 * as a plain curved lid so the difference reads instantly at a glance.
 *
 * Drawn rather than photographed, for three reasons: it scales to any band
 * height without a second asset, it costs one request less than an image, and
 * it is the mark's own motif, so the hero and the logo are the same idea at two
 * sizes.
 *
 * Colour is sky-sync on protocol-navy, the same pair the hero's buttons use.
 * Opacity varies per eye so the field has depth without a gradient, which
 * DESIGN.md 3 forbids: every value here is flat, there is just more than one.
 */

/** x, y, radius, opacity, and whether the lid is down. */
const EYES: [number, number, number, number, boolean][] = [
  [300, 96, 46, 1, false],
  [432, 62, 26, 0.7, false],
  [186, 58, 22, 0.55, false],
  [478, 152, 34, 0.85, false],
  [128, 150, 30, 0.65, false],
  [258, 206, 27, 0.75, false],
  [396, 226, 38, 0.9, false],
  [520, 268, 22, 0.5, false],
  [172, 268, 35, 0.8, false],
  [316, 322, 30, 0.6, false],
  [452, 350, 24, 0.45, false],
  [96, 348, 20, 0.4, false],
  [232, 380, 26, 0.55, false],
  [548, 92, 18, 0.35, false],
  [60, 232, 16, 0.3, false],
  // Shut. Argus rested his eyes in shifts, which is the whole reason he was the
  // watchman and the whole point of the headline above this artwork.
  [214, 130, 24, 0.5, true],
  [370, 160, 20, 0.45, true],
  [500, 214, 18, 0.35, true],
];

export function HeroEyes({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 600 420"
      className={className}
      fill="none"
      aria-hidden
      preserveAspectRatio="xMidYMid slice"
    >
      {EYES.map(([cx, cy, r, o, shut], i) => {
        // Half-width of the almond. The lid, when down, is the same arc with no
        // iris behind it, so a shut eye is the same shape minus the seeing part.
        const w = r;
        const h = r * 0.62;
        const almond = `M${cx - w} ${cy}C${cx - w} ${cy} ${cx - w * 0.45} ${cy - h} ${cx} ${cy - h}C${cx + w * 0.45} ${cy - h} ${cx + w} ${cy} ${cx + w} ${cy}C${cx + w} ${cy} ${cx + w * 0.45} ${cy + h} ${cx} ${cy + h}C${cx - w * 0.45} ${cy + h} ${cx - w} ${cy} ${cx - w} ${cy}Z`;
        return (
          <g key={i} opacity={o}>
            {/* A shut eye keeps the full almond and gains a lid line across it,
                rather than being drawn as half an almond. Half an almond reads
                as an eyebrow floating on its own; the outline plus a chord reads
                as an eye with the lid down, which is the thing being said. */}
            <path
              d={almond}
              stroke="#ACC6E9"
              strokeWidth={r > 30 ? 2 : 1.5}
              strokeLinecap="round"
            />
            {shut && (
              <line
                x1={cx - w * 0.86}
                y1={cy}
                x2={cx + w * 0.86}
                y2={cy}
                stroke="#ACC6E9"
                strokeWidth={r > 30 ? 2 : 1.5}
                strokeLinecap="round"
              />
            )}
            {!shut && (
              <>
                <circle cx={cx} cy={cy} r={r * 0.38} fill="#ACC6E9" opacity={0.9} />
                <circle cx={cx} cy={cy} r={r * 0.17} fill="#1B3158" />
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}
