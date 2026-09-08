type GraduatedSealProps = {
  /// Kept for the call sites, and no longer read.
  ///
  /// The old rubber stamp put a turbulence filter, a mask and two text arcs in
  /// <defs> and referenced them by id, so every instance needed a unique
  /// suffix or two seals on one board would silently share geometry. The mark
  /// below has no <defs> at all: it is two shapes and a `currentColor`. The
  /// prop stays because removing it would mean editing app/page.tsx and
  /// app/launches/page.tsx, and because a future variant that does need an id
  /// should not have to re-thread an identifier through both.
  uid: string;
  /// Height of the block this occupies, in px.
  ///
  /// NOT the glyph's diameter, which is the change from the stamp. Inline the
  /// component is a lockup - mark plus label - and `size` is the height it has
  /// to fill so a graduated row stands exactly as tall as a boarding one; the
  /// mark itself is drawn at half of it. In `corner` mode there is no label and
  /// the two are the same thing.
  ///
  /// The defaults are set so both call sites print the mark at the SAME 28px:
  /// launches passes 56 for its 58px-tall status cell, the board card passes
  /// nothing. That is deliberate. A stamp can be scaled 56 -> 96 and still read;
  /// a hairline instrument cannot, because its strokes are the one thing that
  /// must not change weight between two places on the same screen.
  size?: number;
  /// Place the mark in the top-right corner of the nearest positioned ancestor,
  /// inset by that container's own padding, as on a board card.
  ///
  /// Defaults to FALSE. Absolute positioning with no positioned ancestor does
  /// not fail visibly - the mark escapes its container and renders somewhere
  /// else entirely, leaving a cell that reads as missing data rather than as a
  /// layout bug - so the overlap stays opt-in. That cost two debugging sessions
  /// under the previous design and the hazard has not changed.
  corner?: boolean;
};

/// The graduated mark: a closed ring carrying a single index node.
///
/// This replaced a distressed circular rubber stamp - arced GRADUATED / SEAL OF
/// PASSAGE around an ark, rotated 12 degrees, hanging off the card's corner.
/// That artwork was correct for a brand that no longer exists. Argus is a cold
/// violet precision instrument built on a watching sphere; a novelty customs
/// stamp is the last piece of the old costume, and no amount of recolouring
/// makes a passport mark belong to a gauge.
///
/// Three things follow from that, and they are the whole design:
///
/// 1. IT IS NOT A BADGE, because the card already is one. A graduated card
///    carries `border border-gold` and states "LEFT THE CURVE / Uniswap v3" in
///    text underneath. The state is already applied to the card. A second
///    element shouting the same word is why the stamp read as bolted on. So
///    this says nothing the card has not said, and only confirms it.
/// 2. The form is the claim. A bonding curve is a track that fills; graduating
///    closes it. The ring is that track complete - no gap, no partial arc, no
///    percentage - and the node is its terminus, the endpoint marker of a plot
///    rather than an ornament. It is also, deliberately, the same primitive as
///    the Argus mark in the navbar: a sphere with something on it.
/// 3. No rotation, no distress, no lettering inside the glyph. Wear is a
///    property of rubber and paper. An instrument is machined.
///
/// The node sits AT twelve o'clock and straddles the ring stroke rather than
/// floating outside it, which is what keeps this off the two icons a violet
/// ring is closest to. Outside the ring with a gap it reads as a spinner; as a
/// radial line breaking through it, it is a power symbol. Riding the stroke, it
/// is a bead on a bezel, and the diamond rather than a dot is what makes it a
/// scale marker at the sizes where the shape still resolves.
export function GraduatedSeal({size = 28, corner = false}: GraduatedSealProps) {
  // Inline, `size` is the block height and the label takes the rest of it.
  // Both call sites land on 28 either way; the fraction exists so a taller slot
  // cannot silently inflate the glyph.
  const glyph = corner ? size : Math.round(size * 0.5);

  // Authored in a 100-unit box, so the ratios hold, but only ONE rendered size
  // is in use. At 28px the 7-unit ring stroke is 1.96px - a hairline that still
  // resolves on a 1x display - and the node is 5.3px across. Both numbers are
  // the reason the size spread was closed rather than widened.
  const mark = (
    <svg viewBox="0 0 100 100" width={glyph} height={glyph} fill="none">
      {/* The curve, closed. r 35 with a 7 stroke puts the outer edge at 38.5,
          leaving the node room to protrude without touching the viewBox. */}
      <circle cx="50" cy="50" r="35" stroke="currentColor" strokeWidth="7" />
      {/* The terminus. Centred on the ring at (50,15) with a 9.5 half-diagonal,
          so it stands 6 units clear of the stroke on both sides and reads as a
          bead sitting ON the track rather than as a lump in it. */}
      <path d="M50,5.5 L59.5,15 L50,24.5 L40.5,15 Z" fill="currentColor" />
    </svg>
  );

  // `text-gold`, at full strength, and the old 0.92 opacity is gone with the
  // stamp it belonged to. Measured against every ground the mark actually
  // lands on, all four well over the 3:1 floor for a graphical object:
  //
  //   card  (board card)              5.29:1 dark   7.10:1 light
  //   page  (launches row)            6.84:1 dark   6.53:1 light
  //
  // and the launches row hovers to `card`, which is the first pair again.
  //
  // NOT `gold-lo`, which is what ProgressBar's label beside it uses. gold-lo is
  // now solved to 3:1 on the card so it can carry a border, and measures 3.10:1
  // on the dark card - which clears the floor for a graphic and is still nowhere
  // near the 4.5 that 10px text needs. (2.53:1 before the Hairline palette; the
  // number moved and the conclusion did not.) The label
  // below therefore matches ProgressBar's size, case and tracking exactly and
  // departs from it on colour alone, which is a measurement rather than a
  // preference. app/launches/page.tsx already made the same call for its column
  // headers, and says so in a comment there.
  if (corner) {
    return (
      // Inset by the card's own padding - p-4, p-5 at lg - rather than hung
      // over the corner on a negative offset. The overhang was the stamp's
      // gesture: pressed on afterwards, half off the edge. This is part of the
      // card. It occupies 28 of the 44px the ticker row reserves as `pr-11`,
      // so a long ticker still clears it by 16px.
      <span
        aria-hidden="true"
        className="pointer-events-none absolute right-4 top-4 text-gold lg:right-5 lg:top-5"
      >
        {mark}
      </span>
    );
  }

  return (
    // aria-hidden on the wrapper, not on the svg: both call sites already put
    // an sr-only sentence next to this, and a visible GRADUATED label inside an
    // exposed wrapper would have a screen reader announce the word and then the
    // sentence containing it.
    //
    // The explicit height is what keeps the launches table honest. The cell is
    // fixed at 58px so a status row and a bar row stand level; this block fills
    // the 56 it is given whatever the glyph does.
    <span
      aria-hidden="true"
      className="inline-flex items-center gap-2.5 text-gold"
      style={{height: size}}
    >
      {mark}
      {/* Named, because in the launches Status column this is the only thing in
          the cell - the boarding rows opposite carry a labelled bar, and an
          unlabelled ring there would be a glyph asking to be decoded. On the
          board card, where the text below already says it, `corner` returns
          above and no label is drawn. */}
      <span className="text-[10px] uppercase tracking-[0.09em]">Graduated</span>
    </span>
  );
}
