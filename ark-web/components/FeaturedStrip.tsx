import Link from "next/link";

import {formatCompactUsd} from "@/lib/arc";
import {TokenAvatar} from "@/components/TokenAvatar";
import {launchStage, type BoardEntry} from "@/lib/board";
import {QUOTE_SYMBOL} from "@/lib/arc";

/// The largest launches, above the board.
///
/// WHY THIS STRIP EXISTS AT ALL AND THE BOARD BELOW STILL SORTS ON RECENCY. They
/// answer two different questions and the split is the whole design: this row is
/// "what is big here", which barely moves from hour to hour, and the list under
/// it is "what is happening here", which moves constantly. Sorting the board on
/// market cap alone made the front page a leaderboard that looked identical on
/// two visits a week apart. Sorting it on recency alone buried the pad's biggest
/// launch under whatever traded ninety seconds ago. Both, stacked, is neither.
///
/// FOUR CARDS, AND NOT UNTIL THERE ARE EIGHT LAUNCHES. The threshold is the part
/// worth defending, because it means this renders NOTHING on the pad as it
/// stands today.
///
/// A "featured" row is a SELECTION or it is decoration. Four of five launches is
/// not a selection, it is the board with a second heading and a different card
/// size, and a reader who scrolls past both sees the same tokens twice for no
/// information. Four of eight is the smallest ratio where the row is genuinely
/// answering a question - it is the top half - so eight is where it starts.
///
/// The count is four rather than five for a layout reason that is independent
/// and agrees: four fills a 2x2 on a phone and a 1x4 from `sm` up, so no
/// breakpoint leaves an orphan card sitting alone on a second line. Five leaves
/// exactly that at the two-column tier.
///
/// So: nothing at one launch, nothing at two, nothing at five. At one launch in
/// particular the hero's King of the Hill card is ALREADY showing that token,
/// and the board below is showing it again; a third rendering of the same token
/// on the same screen is not a feature. Both numbers are one edit each.
const FEATURED = 4;
const MIN_LAUNCHES = 8;

/// GRADUATED TOKENS ARE INCLUDED HERE, and excluded from the hero's crown, and
/// the two rules are not in conflict. The crown asks "who is closest to
/// graduating", which a token that already has cannot answer. This asks "who is
/// biggest", and a graduated launch is not disqualified from being the biggest
/// thing on the pad - it is the likeliest candidate.
///
/// Sorted with BigInt, never Number: a market cap in 6dp units passes 2^53
/// around $9bn, so Number would start losing ordering precision on exactly the
/// rows that sort into this strip.
export function pickFeatured(entries: BoardEntry[]): BoardEntry[] {
  if (entries.length < MIN_LAUNCHES) return [];
  return [...entries]
    .sort((a, b) => {
      const x = BigInt(a.marketCapUsdc6);
      const y = BigInt(b.marketCapUsdc6);
      // Address breaks the tie so two launches on an identical cap cannot swap
      // places between renders.
      return y > x ? 1 : y < x ? -1 : a.address.localeCompare(b.address);
    })
    .slice(0, FEATURED);
}

/// NO PRICE ON THESE CARDS, and that is a measurement rather than a preference.
/// The board card's money row is a two-column split, and the ladder note in
/// components/BoardControls.tsx records what that costs: a token price under a
/// dollar prints four significant digits after the leading zeros, which is
/// twelve characters on day one of a launch and fifteen a thousandfold below it,
/// and half a narrow card cannot hold that. These cards are narrower again - a
/// quarter of the row from `sm` up - so a price here would spill at every tier.
/// A market cap is compact by construction ("$130.4K"), so it is the one figure
/// that fits, and it is also the figure this strip is sorted by, which is what
/// the row is claiming.
export function FeaturedStrip({tokens}: {tokens: BoardEntry[]}) {
  if (tokens.length === 0) return null;

  // 🔴 THE WASH IS ON THE SECTION, NOT ON THE CARDS, AND IT IS VERY FAINT
  // ON PURPOSE. These four cards carry USER-SUPPLIED ART - a pure white ARCASH
  // plate beside a dark render beside a photo - and a tint strong enough to be
  // obvious behind them fights every one of those images differently. Tinting
  // the CONTAINER groups the row without touching what sits inside it.
  //
  // The gradient fades to TRANSPARENT rather than to a second colour, so it
  // reads as a lit surface in both themes instead of a coloured panel that
  // happens to work in one. It carries no text of its own, so it costs nothing
  // in contrast terms - the strip's measured ratios are unchanged.
  return (
    <section
      className="relative mt-10 rounded-card border border-line/70 bg-[radial-gradient(120%_140%_at_0%_0%,rgb(var(--gold-rgb)/0.07),transparent_62%)] px-3 py-4 sm:px-4 sm:py-5"
      aria-labelledby="featured-heading"
    >
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="featured-heading" className="text-[10px] uppercase tracking-[0.14em] text-gold">
          Featured
        </h2>
        {/* The row states its own rule. A strip of four cards with no
            explanation is read as an editorial pick - somebody chose these -
            and nothing here is chosen: it is a sort with a limit on it. */}
        <p className="text-[11px] text-muted">Largest by market cap</p>
      </div>

      <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
        {tokens.map((t) => (
          <li key={t.address}>
            <Link
              href={`/token/${t.address}`}
              className="block h-full overflow-hidden rounded-card border border-line bg-card p-4 shadow-[var(--elev)] transition-[box-shadow,border-color] hover:shadow-[var(--elev-hi)] lg:p-0
                hover:border-gold-lo
                focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
            >
              {/* THE AVATAR SITS ABOVE THE TICKER RATHER THAN BESIDE IT, and
                  this is a measurement, not a style. Beside it, the disc and its
                  gap take 44 of the card's content width at every tier, and
                  these cards are the narrowest on the site: 138px at a 320px
                  viewport in the two-column tier, and 128px at 640 where four
                  go across. That left the ticker 60px and 52px respectively
                  against the 79 "$ARCASH" needs and the 67 "$ARGUS" needs, so
                  both truncated - the pad's own token rendering as "$ARGU..."
                  on a phone, which is the same failure the board card's ladder
                  note in components/BoardControls.tsx records at the same width
                  for the same reason.

                  Stacked, the ticker gets the card's FULL content width - 106px
                  at 320 and 96 at 640 - so both fit outright with room over, and
                  the fix holds at every tier at once instead of being a
                  breakpoint that has to be re-measured when the grid changes.
                  It costs one line of card height, which every card pays
                  equally, so the row still ends level. `truncate` stays as the
                  backstop for a ticker longer than anything launched so far. */}
              {/* 🔴 THE ART GOES BESIDE THE TEXT ONLY WHERE THE CARD IS WIDE
                  ENOUGH TO CARRY IT, AND THE NOTE ABOVE IS WHY THE BREAKPOINT IS
                  `lg` AND NOT `sm`. Half of a 128px card is 64px against the
                  79px "$ARCASH" needs, so a sideways layout at the narrow tiers
                  reintroduces the exact truncation that moved the avatar above
                  the ticker in the first place. Measured across the ladder:
                  ~130px per card at 640, ~224 at 1024, ~345 at 1280 and up. Only
                  the last of those leaves a half-width text column with room to
                  spare, so the split starts there and the stacked layout stands
                  everywhere below it.

                  This is the one place on the site where a sideways card works.
                  The same layout was tried on the main board and reverted: there
                  a graduated card sat in a row beside portrait ones sharing no
                  horizontal edge, and the row stopped reading as a grid. These
                  four are uniform and in a row of their own, so every edge lines
                  up and the objection does not apply. */}
              <div className="lg:flex lg:h-full lg:items-stretch lg:gap-0">
                <div className="lg:w-1/2 lg:shrink-0 lg:self-stretch">
                  {/* The disc is the same component at both tiers, asked for a
                      bigger box on the wide one. `object-cover` crops rather
                      than distorts, and a round frame keeps a wide wordmark
                      like ARCASH from being read as a full-bleed panel. */}
                  <span className="block lg:hidden">
                    <TokenAvatar src={t.logo} symbol={t.symbol} size={32} address={t.address} />
                  </span>
                  {/* 🔴 FULL BLEED, AND IT MAKES THE CARD SHORTER RATHER THAN
                      TALLER. A disc inside the card's padding was the first
                      attempt and it did not dominate - it read as an icon with a
                      lot of room around it. Reaching the card's own edges is what
                      makes the art the subject, and because every figure now sits
                      BESIDE it instead of under it, the card loses the two rows
                      the stacked layout needed. Dominant without costing height,
                      which is the whole ask.

                      `object-cover` crops rather than distorts. That matters most
                      on the wordmark logos - ARCASH is a wide black-on-white
                      plate - which is why the art keeps the card's full height and
                      is cropped horizontally rather than letterboxed. */}
                  <span className="hidden h-full w-full lg:block">
                    <TokenAvatar
                      src={t.logo}
                      symbol={t.symbol}
                      size={200}
                      address={t.address}
                      fill
                    />
                  </span>
                </div>

                <div className="min-w-0 lg:flex-1 lg:py-4 lg:pl-3 lg:pr-3">
                  <h3 className="mt-3 min-w-0 truncate font-display text-[18px] leading-none text-bone lg:mt-0">
                    <span className="sr-only">{t.name}, </span>${t.symbol}
                  </h3>
                  {/* The pair, on the wide tier only. It says what trades
                      against what, which is the fact a strip of four headline
                      tokens is otherwise missing - every launch here quotes in
                      USDC, so the row worth noticing is the one that does not.
                      Hidden below `lg` because the narrow card has no width to
                      spend on a second line of identity. */}
                  <p className="mt-1.5 hidden items-center gap-1.5 text-[10px] text-muted lg:flex">
                    <img
                      src="/quote/usdc.png"
                      alt=""
                      width={12}
                      height={12}
                      loading="lazy"
                      className="h-3 w-3 shrink-0 rounded-full"
                    />
                    <span className="truncate">
                      {t.symbol} / {QUOTE_SYMBOL}
                    </span>
                  </p>

                  {/* THE FIGURES LIVE IN THE TEXT HALF, and they have to: the
                      art now fills the card's full height, so anything left as a
                      sibling AFTER the row is pushed past the card's own edge and
                      `overflow-hidden` simply eats it. The market cap and the stage
                      were doing exactly that - present in the DOM, clipped on
                      screen. Beside the art rather than under it is also what buys
                      the height back: the card carries the same four facts in two
                      rows fewer. */}
                  {/* One figure, so there is no second column for it to collide
                      with and nothing here inherits the board card's wrap problem. */}
                  <div className="mt-4">
                    <div className="text-[10px] text-muted">Market Cap</div>
                    <div className="mt-1 whitespace-nowrap text-[15px] font-medium tabular-nums text-bone">
                      {formatCompactUsd(BigInt(t.marketCapUsdc6))}
                    </div>
                  </div>
                  {/* Graduated is said in WORDS here rather than with the seal the
                      board card wears. The seal overhangs its card's corner and
                      needs `pr-11` of clearance inside a ticker row; at this width
                      that clearance is most of the card. The word costs a line and
                      reads at any size. */}
                  {/* THE SAME FOUR STATES THE BOARD CARD DRAWS, from the same
                      derivation, because a token cannot be "100% boarded" here and
                      "Ready to bond" ten pixels below. `boardingBps` clamps at
                      10,000, so a launch past its bond tick with the flag unlatched
                      reads exactly 100 and used to print "100% boarded" - a token
                      that has finished the curve, described as still on it. */}
                  {/* 🔴 A PILL, AND THE ACCENT ONE ONLY FOR GRADUATED. This was
                      grey body text, so "Graduated" and "46% of milestone" read
                      as the same kind of fact when they are not: one is a state
                      the token reached and cannot leave, the other is a
                      position on a journey. A bordered chip makes it a STATUS
                      rather than a sentence, and reserving the accent for
                      graduation means the board can be scanned for it.

                      Border and text, no fill. A filled chip on a card that
                      already carries user-supplied art competes with it, and
                      the theme takes its structure from edges anyway. */}
                  <p className="mt-3">
                    <span
                      className={[
                        "inline-flex items-center rounded-[5px] border px-1.5 py-0.5",
                        "whitespace-nowrap text-[10px] leading-none tabular-nums",
                        launchStage(t) === "bonded"
                          ? "border-gold-lo text-gold"
                          : "border-line text-muted",
                      ].join(" ")}
                    >
                      {launchStage(t) === "bonded"
                        ? "Graduated"
                        : launchStage(t) === "bondable"
                          ? "Ready to bond"
                          : launchStage(t) === "unknown"
                            ? "On the curve"
                            : launchStage(t) === "curve-complete"
                              ? "Past milestone"
                              : `${Math.min(100, Math.round((t.boardingBps ?? 0) / 100))}% of milestone`}
                    </span>
                  </p>
                </div>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
