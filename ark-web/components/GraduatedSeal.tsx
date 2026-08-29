type GraduatedSealProps = {
  /// Unique per rendered seal. The distress filter and the two text arcs live
  /// in <defs> and are referenced by id, so two seals on one page with the same
  /// ids would be invalid markup and would silently share one another's
  /// geometry the moment the sizes differ. Pass the token address.
  uid: string;
  /// Rendered diameter in px. 58 on a board card. The artwork is authored in a
  /// 100-unit viewBox, so every ratio in here survives a size change and the
  /// token page can ask for the 96px variant without a second implementation.
  size?: number;
  /// Hang the seal off the top-right corner of the nearest positioned ancestor,
  /// as on a board card.
  ///
  /// Defaults to FALSE, and that default is deliberate. It used to be the only
  /// behaviour, and absolute positioning with no positioned ancestor does not
  /// fail visibly: the seal escapes its container and renders somewhere else
  /// entirely, leaving an empty cell that reads as missing data rather than as a
  /// layout bug. That cost two debugging sessions, once on the token page and
  /// once on the launches table. Inline is what two of the three call sites
  /// want, so inline is the default and the overlap is opt-in.
  corner?: boolean;
};

/// The GRADUATED seal: a rotated, distressed rubber stamp that overlaps the
/// card's top-right corner, as though someone in a customs house pressed it on.
/// Built, never sourced as a flat image, because it has to scale and carry text.
///
/// Two deliberate departures from the design system's 4.6 table:
///
/// 1. GRADUATED rides the upper arc instead of sitting straight across the
///    middle. A chord through the interior gives the word ~74 units of run; the
///    arc gives ~93. At this diameter that is the whole difference between the
///    load-bearing word being readable and being mush. THE ARK is the casualty,
///    dropped because the navbar mark already says it on every screen.
/// 2. The centre carries the ark glyph the arcs displaced, between the two
///    rules the spec puts around the centre text.
export function GraduatedSeal({uid, size = 58, corner = false}: GraduatedSealProps) {
  const speckleId = `ark-seal-speckle-${uid}`;
  const wearId = `ark-seal-wear-${uid}`;
  const topArcId = `ark-seal-top-${uid}`;
  const bottomArcId = `ark-seal-bottom-${uid}`;

  // Roughly a fifth of the stamp hangs off the corner. Kept as a ratio of the
  // diameter so the overhang stays proportional at the 96px size too.
  const overhang = Math.round(size * 0.19);

  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      aria-hidden="true"
      style={corner ? {top: -overhang, right: -overhang} : undefined}
      // z-10 is on the card, not here: a later sibling card would otherwise
      // paint over the part of the seal that hangs into the grid gutter.
      className={`pointer-events-none -rotate-12 text-gold opacity-[0.92] ${
        corner ? "absolute" : ""
      }`}
    >
      <defs>
        {/* Rubber stamps do not print evenly. One turbulence field, thresholded
            hard so only the top of the noise survives, lifts roughly an eighth
            of the ink away in irregular patches. Thresholding rather than
            simply fading the noise is what keeps the rest of the ink at full
            strength: a stamp is patchy, not translucent. */}
        <filter
          id={speckleId}
          filterUnits="userSpaceOnUse"
          x="0"
          y="0"
          width="100"
          height="100"
        >
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.22"
            numOctaves="3"
            seed="7"
            result="noise"
          />
          <feComponentTransfer in="noise" result="patches">
            <feFuncA type="linear" slope="7" intercept="-5" />
          </feComponentTransfer>
          <feColorMatrix
            in="patches"
            type="matrix"
            values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"
          />
        </filter>

        <mask id={wearId} maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
          {/* A mask reads luminance, so these two are channel values rather than
              brand colours: white keeps the ink, the black speckle removes it. */}
          <rect x="0" y="0" width="100" height="100" fill="#fff" />
          <rect x="0" y="0" width="100" height="100" filter={`url(#${speckleId})`} />
        </mask>

        {/* Upper arc runs left to right over the top; the lower arc runs left to
            right under the bottom, so its letters stand up rather than hanging
            upside down as a single continuous circle would leave them. */}
        <path id={topArcId} d="M 20.5,50 A 29.5,29.5 0 0 1 79.5,50" fill="none" />
        <path id={bottomArcId} d="M 17,50 A 33,33 0 0 0 83,50" fill="none" />
      </defs>

      <g mask={`url(#${wearId})`} fill="currentColor" stroke="none">
        {/* Double rim, 2px and 1px inset 5px from it at the reference diameter. */}
        <circle cx="50" cy="50" r="47.5" fill="none" stroke="currentColor" strokeWidth="2.7" />
        <circle cx="50" cy="50" r="40.8" fill="none" stroke="currentColor" strokeWidth="1.35" />

        <text
          className="font-sans"
          fontSize="12"
          fontWeight={600}
          letterSpacing="1.7"
          textAnchor="middle"
        >
          <textPath href={`#${topArcId}`} startOffset="50%">
            GRADUATED
          </textPath>
        </text>

        <text
          className="font-sans"
          fontSize="7.4"
          fontWeight={600}
          letterSpacing="1.3"
          textAnchor="middle"
        >
          <textPath href={`#${bottomArcId}`} startOffset="50%">
            SEAL OF PASSAGE
          </textPath>
        </text>

        <rect x="36" y="29.4" width="28" height="1.35" />
        {/* The ark, as two masses with a waterline of bare card between them.
            Drawn touching, the house and the hull merge into one blob: 13px of
            silhouette has no room for internal detail, so that gap is the only
            thing left doing the describing. */}
        <path d="M42,49 V43.5 L50,37.5 L58,43.5 V49 Z" />
        <path d="M36,52 H64 C62.3,58.6 56.3,61.6 50,61.6 C43.7,61.6 37.7,58.6 36,52 Z" />
        <rect x="36" y="68.8" width="28" height="1.35" />
      </g>
    </svg>
  );
}
