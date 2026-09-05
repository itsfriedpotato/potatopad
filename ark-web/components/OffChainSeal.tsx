type OffChainSealProps = {
  /// Unique per rendered seal, for the same reason GraduatedSeal takes one: the
  /// distress filter, the mask and the two text arcs live in <defs> and are
  /// referenced by id, so two seals sharing ids would be invalid markup and
  /// would silently share geometry once the sizes differ. Pass the token
  /// address.
  uid: string;
  /// Rendered diameter in px. Authored in a 100-unit viewBox, so every ratio
  /// survives a size change, but this one was drawn and checked at the 96px
  /// slot on the Arc token page and its bottom arc carries seventeen characters
  /// where GRADUATED's carries fifteen. Do not assume it shrinks to a card
  /// badge as cleanly as that seal does without looking at it.
  size?: number;
};

/// The OFF-CHAIN stamp: what an Arc token page presses where the Argus token page
/// presses GRADUATED.
///
/// A sibling of GraduatedSeal rather than a generalisation of it. The two share
/// their chrome (double rim, distress mask, the two arc paths) and nothing else,
/// and folding that chrome into a base component would mean re-proving all three
/// of GraduatedSeal's existing call sites unchanged - the corner variant on the
/// home board, 56px on the launches table, 96px on the token page - to buy about
/// forty lines. Its ids are prefixed ark-seal-, these ark-offchain-, so the two
/// never collide even on a page that somehow drew both.
///
/// Three deliberate departures from that seal:
///
/// 1. Not gold. GRADUATED is an award and wears the brand colour; this is a
///    statement of provenance. A gold twin of the graduation seal would read as
///    a second badge, so this one is stamped in muted, the palette's plain ink.
/// 2. A different turbulence seed, so the two stamps are not the same print
///    twice.
/// 3. The centre carries water and no ark. GRADUATED puts the ark riding it;
///    a token we only indexed never boarded. The words on the arcs make the
///    actual claim, and the accessible text below them makes it in full: the
///    glyph only has to be legibly not the other one.
export function OffChainSeal({uid, size = 96}: OffChainSealProps) {
  const speckleId = `ark-offchain-speckle-${uid}`;
  const wearId = `ark-offchain-wear-${uid}`;
  const topArcId = `ark-offchain-top-${uid}`;
  const bottomArcId = `ark-offchain-bottom-${uid}`;

  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      aria-hidden="true"
      className="pointer-events-none -rotate-12 text-muted opacity-[0.92]"
    >
      <defs>
        {/* One turbulence field thresholded hard, so roughly an eighth of the
            ink lifts away in irregular patches and the rest stays at full
            strength. A stamp is patchy, not translucent. */}
        <filter id={speckleId} filterUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.22"
            numOctaves="3"
            seed="3"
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
          {/* A mask reads luminance, so these are channel values rather than
              brand colours: white keeps the ink, the black speckle removes it. */}
          <rect x="0" y="0" width="100" height="100" fill="#fff" />
          <rect x="0" y="0" width="100" height="100" filter={`url(#${speckleId})`} />
        </mask>

        {/* Upper arc left to right over the top; lower arc left to right under
            the bottom, so its letters stand up instead of hanging upside down. */}
        <path id={topArcId} d="M 20.5,50 A 29.5,29.5 0 0 1 79.5,50" fill="none" />
        <path id={bottomArcId} d="M 17,50 A 33,33 0 0 0 83,50" fill="none" />
      </defs>

      <g mask={`url(#${wearId})`} fill="currentColor" stroke="none">
        <circle cx="50" cy="50" r="47.5" fill="none" stroke="currentColor" strokeWidth="2.7" />
        <circle cx="50" cy="50" r="40.8" fill="none" stroke="currentColor" strokeWidth="1.35" />

        {/* OFF-CHAIN is nine characters, exactly what GRADUATED is, so the top
            line keeps that seal's size and letter-spacing untouched. */}
        <text
          className="font-sans"
          fontSize="12"
          fontWeight={600}
          letterSpacing="1.7"
          textAnchor="middle"
        >
          <textPath href={`#${topArcId}`} startOffset="50%">
            OFF-CHAIN
          </textPath>
        </text>

        {/* Two characters longer than SEAL OF PASSAGE, which at that seal's 7.4
            and 1.3 already runs close to the rim, where the arc turns hardest.
            Letter-spacing came off first and the size after; checked at 96px,
            where the line clears both ends of the arc. */}
        <text
          className="font-sans"
          fontSize="7"
          fontWeight={600}
          letterSpacing="1"
          textAnchor="middle"
        >
          <textPath href={`#${bottomArcId}`} startOffset="50%">
            NOT AN ARK LAUNCH
          </textPath>
        </text>

        <rect x="36" y="29.4" width="28" height="1.35" />
        {/* Open water: three swells across the same 28 units the ark occupies on
            the other seal. Each is one full cycle, and a quadratic deviates half
            its control offset, so the -4 handles give a swell of 2 either way.
            Ten units apart rather than stacked tighter because at 2.4 stroke the
            gap between them is what makes three lines read as three. */}
        <g fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
          <path d="M36,40 q7,-4 14,0 t14,0" />
          <path d="M36,50 q7,4 14,0 t14,0" />
          <path d="M36,60 q7,-4 14,0 t14,0" />
        </g>
        <rect x="36" y="68.8" width="28" height="1.35" />
      </g>
    </svg>
  );
}
