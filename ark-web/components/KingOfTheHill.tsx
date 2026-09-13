import Link from "next/link";

import {formatCompactUsd} from "@/lib/arc";
import {agoLabel} from "@/lib/board/crown";
import {TokenAvatar} from "@/components/TokenAvatar";

/// The newest token past $30,000, shown over the hero.
///
/// THE RULE IS RECENCY, NOT SIZE, and `pickKing` in lib/board.ts is where it
/// lives and where the whole argument for it is written down. The short version
/// is the failure it fixes: the old card crowned the BIGGEST token over the bar,
/// graduates could not contend, every Argus launch has graduated, so the crown
/// sat on a fallback that picked the largest token of all time and never moved
/// off $ARGUS at $2.1M.
///
/// Graduated tokens DO contend now, and that is safe here in a way it was not
/// under a size ordering: a first crossing is a fixed instant, so the largest
/// graduate holds the crown exactly until the next token crosses $30,000.
export type KingToken = {
  address: string;
  name: string;
  ticker: string;
  imageUrl?: string | null;
  /// 6dp USDC, as a decimal string: bigint cannot cross into a client component,
  /// and this card is server-rendered but sits inside one.
  marketCapUsdc6: string;
  /// Curve fill, 0 to 10_000, or NULL FOR NO BAR AT ALL.
  ///
  /// 🔴 NULL IS AN ORDINARY CASE NOW AND USED TO BE UNREACHABLE. The old rule
  /// refused the crown to any launch with no recorded bond tick, purely because
  /// this card drew a progress bar and there was nothing to put in it. Under
  /// recency that would mean refusing the newest crosser its crown over a
  /// decoration, so the bar became optional instead. Null arrives from two
  /// places: a launch that recorded no bond tick, and a launch that has left the
  /// curve. The second is the one that matters, because `10_000` for a graduated
  /// token is what had this card printing BOARDING 100% for something that had
  /// already finished. A token off the curve is not fully boarded, it is not
  /// boarding.
  boardingBps: number | null;
  /// When it FIRST crossed $30,000, unix seconds. The reason it is on this card,
  /// and the value the whole ordering is on, so the card states it rather than
  /// asserting a crown with nothing behind it.
  crossedAtSec: number;
};

/// The crown, or which of the two reasons there is not one.
///
/// THREE STATES AND NOT `KingToken | null`, for the reason `KeeperHealth` is
/// three states and not a boolean. "Nothing has crossed yet" sends a reader to
/// watch the race; "the index cannot answer" sends an operator to a keeper. A
/// null collapsing both would render the open-race card over an outage, and this
/// pad has shipped a silently-dead feature twice already.
export type KingVerdict =
  | {state: "crowned"; king: KingToken}
  | {state: "open"}
  | {state: "unknown"};

/// The crown, drawn rather than sourced, because it renders at 19x14 and nothing
/// off the shelf survives that. Authored in a 95x70 box, so one unit is 0.2px
/// and the shape was drawn against the size it ships at rather than shrunk down
/// from a large mark.
///
/// Three prongs, not five. The points below sit 41.5 units apart, which is
/// 8.3px on screen; five across the same run halves that to about 4px, and
/// rendered that way the top edge starts reading as a comb rather than a crown.
/// The site's own mark is the precedent, per ASSET-REQUESTS 5.2: below roughly
/// 36px its letters merge into one mass.
///
/// The 10-unit gap between the prongs and the band is a preference, not a
/// rescue. Rendered joined at this size the mark still reads as a crown, just a
/// flatter and more generic one; the gap is what makes it heraldic, the same
/// trick the GraduatedSeal's ark plays with its waterline. Both were rendered
/// and compared, which is the only reason that is stated this narrowly.
///
/// The finials are the same order of choice. Dropped, the outer points survive
/// but square off into blunt stubs. Each ball gives its prong a 2px round cap
/// instead.
function CrownMark({uid}: {uid: string}) {
  // Two crowns on one page carrying the same ids would be invalid markup, and
  // the address is free and already to hand.
  const speckleId = `ark-crown-speckle-${uid}`;
  const wearId = `ark-crown-wear-${uid}`;

  return (
    <svg viewBox="0 0 95 70" width="19" height="14" fill="none" aria-hidden="true" className="shrink-0 text-laurel">
      <defs>
        {/* The seal's distress filter, with two numbers moved. baseFrequency is
            0.13 rather than 0.22 so a patch is about 7.7 units, which at this
            size is a pixel and a half: coarser and a single patch could bite
            through a prong, finer and it is subpixel and only dims the ink.
            The threshold is where alpha clears 5.4/7 = 0.77 rather than the
            seal's 5/7 = 0.71, which leaves more ink standing, because this mark
            has an order of magnitude less of it to spend.

            Measured against the same crown with the mask off: at 19x14 this
            lifts 0.4% of the ink and two pixels out of 280 differ at all, so
            the wear is invisible at the size the card renders. Even at 152px
            it is only a few specks. So it is here to keep the mark in the
            seal's handling if it is ever drawn larger, and the silhouette above
            is drawn to read with the ink entirely intact. */}
        <filter id={speckleId} filterUnits="userSpaceOnUse" x="0" y="0" width="95" height="70">
          <feTurbulence type="fractalNoise" baseFrequency="0.13" numOctaves="2" seed="5" result="noise" />
          <feComponentTransfer in="noise" result="patches">
            <feFuncA type="linear" slope="7" intercept="-5.4" />
          </feComponentTransfer>
          <feColorMatrix
            in="patches"
            type="matrix"
            values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"
          />
        </filter>

        <mask id={wearId} maskUnits="userSpaceOnUse" x="0" y="0" width="95" height="70">
          {/* Channel values, not brand colours: a mask reads luminance, so white
              keeps the ink and the black speckle lifts it. */}
          <rect x="0" y="0" width="95" height="70" fill="#fff" />
          <rect x="0" y="0" width="95" height="70" filter={`url(#${speckleId})`} />
        </mask>
      </defs>

      <g mask={`url(#${wearId})`} fill="currentColor">
        {/* The prongs flare outward, so the mark is widest at the finials and
            narrower at the band. That splay is the most crown-specific thing
            available at this size: straight sides would leave a zigzag. */}
        <path d="M15,41 L6,12.5 L30,30 L47.5,6 L65,30 L89,12.5 L80,41 Z" />
        <circle cx="6" cy="12.5" r="5" />
        <circle cx="89" cy="12.5" r="5" />
        <circle cx="47.5" cy="6" r="5.4" />
        {/* The band widens toward its base, which reads as a rim tilted away.
            Square, it reads as a ruler. */}
        <path d="M13,51 H82 L85,68 H10 Z" />
      </g>
    </svg>
  );
}

/// The card's frame, so every state shares one ground, one border and one header.
///
/// 🔴 A `<div>` WHEN THERE IS NOWHERE TO GO. The crowned card is a link to a
/// token page; the two empty states have no token, and a link to nothing is a
/// focus stop that does nothing when a keyboard reaches it. Same frame, same
/// 260px, so the hero's right column does not resize between states.
function CrownFrame({
  href,
  label,
  children,
}: {
  href: string | null;
  /// The link's accessible name, which is the whole card said in one sentence.
  /// A link named by its contents would read the ticker, the name, the cap, the
  /// word "Boarding" and a percentage as one run with no grammar.
  label?: string;
  children: React.ReactNode;
}) {
  // 260px, up from 212. The hero's right third holds roughly 300 at lg, and at
  // the narrowest lg viewport this still leaves over 100px of clear painting
  // between the subtitle's last word and the card's left edge.
  //
  // 🔴 260px IS A MAXIMUM, NOT A WIDTH, AND THAT IS WHAT KEEPS IT OFF THE PHONE
  // GUTTER. The hero stacks to one column below `lg` and this card leads it, so
  // a fixed `w-[260px]` is fine at 400px and a fixed anything larger would not
  // be. `w-full max-w-[260px]` is the same 260 everywhere there is room and
  // never wider than its column.
  //
  // bg-page/90 is a floor, not a taste call. Composited over PURE WHITE the
  // card ground is rgb(40,43,47), against which muted measures 5.00:1, gold
  // 5.47:1 and bone 6.62:1. So every token on this card clears AA whatever it
  // lands on, which matters because the crop behind it moves with the viewport
  // width. The previous /80 gives rgb(64,66,70) and puts muted at 3.52:1;
  // sampled against the actual pixels of the hull it bottomed out at 4.05:1,
  // already under AA, and widening the card puts more of that lit passage
  // behind it.
  //
  // The floor survives the light theme because the argument INVERTS with it
  // and lands in the same place. Dark's worst case is the lightest pixel
  // behind the card; light's is the darkest, and the plate under this corner
  // is near-black by construction. Composited over PURE BLACK the light card
  // ground is rgb(221,221,222), against which muted measures 4.96:1, gold
  // 5.23:1 and bone 10.37:1 - the same numbers as dark's other extreme, which
  // is what a token set solved on contrast relationships rather than on
  // appearance is supposed to do. Nothing here needed a light-specific value;
  // `page` moving was enough.
  //
  // 🔴 THE CROWN IS GOLD IN THE ARTWORK AND WAS VIOLET HERE. Laurel is the
  // accent for what has been ACHIEVED, and King of the Hill is the only thing
  // on the page that is purely that. The backdrop-blur went with it: measured
  // at 2px, which is below the threshold where frosting reads as a material at
  // all, so it was GPU compositing cost for no visual return.
  const frame =
    "group block w-full max-w-[260px] rounded-[12px] border border-laurel/45 bg-page p-4";
  const interactive =
    " transition-colors hover:border-laurel/80" +
    " focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi";

  const inner = (
    <>
      {/* Crown and label are one gold. A half-step to gold-hi on the mark alone
          reads as an inconsistency at 14px, not as metal catching the light.
          The mark is drawn in every state, including the empty ones: it is what
          says the slot is a standing race rather than a panel that failed. */}
      <div className="flex items-center gap-2">
        <CrownMark uid={href ?? "empty"} />
        <span className="text-[10px] uppercase tracking-[0.14em] text-laurel">King of the hill</span>
      </div>
      {children}
    </>
  );

  if (href === null) return <div className={frame}>{inner}</div>;
  return (
    <Link href={href} aria-label={label} className={frame + interactive}>
      {inner}
    </Link>
  );
}

/// The bar to beat, drawn as the card's own figure.
///
/// 🔴 THIS IS THE ANSWER TO "AN EMPTY CARD READS AS BROKEN", which is the rule
/// this component used to carry and the reason `pickKing` had a fallback that
/// pinned the crown forever. That rule was right about a SIZE ordering, where an
/// empty card genuinely means no data. Under recency there is always something
/// concrete to show even with nobody crowned: the bar itself. A standing
/// $30,000 with "First past $30K takes it" under it reads as an open race, which
/// is exactly what it is, and it is a better hero than a permanent $2.1M that
/// nothing can dislodge.
function CrownTarget({line}: {line: string}) {
  return (
    <>
      <div className="mt-4 text-[22px] leading-none tabular-nums text-muted">$30,000</div>
      <p className="mt-3 text-[11px] leading-none text-muted">{line}</p>
    </>
  );
}

export function KingOfTheHill({
  verdict,
  nowSec,
  /// When the fills index last finished a run, as words, and ONLY when it is
  /// behind. Null when the index is current.
  ///
  /// 🔴 THE CROWN IS ONLY EVER AS CURRENT AS THE KEEPER, AND THE KEEPER STOPS.
  /// A stale index cannot have seen a crossing that happened after its last
  /// walked block, so the token on this card may genuinely have been dethroned
  /// and this page would not know. Printing the crown with nothing beside it
  /// would present that as live. It is not a reason to withhold the card: the
  /// crossing it names really did happen, it is just not necessarily the latest
  /// one, which is exactly what this line says and no more.
  indexRan,
}: {
  verdict: KingVerdict;
  nowSec: number;
  indexRan: string | null;
}) {
  if (verdict.state === "open") {
    return (
      <CrownFrame href={null}>
        <CrownTarget line="First past $30K takes it" />
      </CrownFrame>
    );
  }

  if (verdict.state === "unknown") {
    // NOT "nothing has crossed yet", which would be a confident claim made out
    // of an index that cannot answer. Day one on a fresh store lands here too,
    // and it is the honest reading of it: there is no crossing on record, and
    // that is a fact about the record.
    return (
      <CrownFrame href={null}>
        <CrownTarget line="No crossings on record" />
      </CrownFrame>
    );
  }

  const token = verdict.king;
  const bps = token.boardingBps;
  const pct = bps === null ? 0 : Math.min(100, Math.round(bps / 100));

  // Rounding to a whole percent lies at BOTH ends of the curve, so the bar and
  // the text each need their own value rather than sharing pct.
  //
  // Under half a percent rounds to 0. The card then paints an empty track under
  // the word BOARDING, prints "0%", and tells a screen reader "0% boarded": a
  // crown on a token the card itself says has done nothing.
  //
  // Over 99.5% rounds to 100. It fills the bar and prints "100%" for a token
  // that has NOT finished the curve, and the two states are a permissionless
  // `bond()` call apart, so they must not render alike.
  //
  // The bar takes design system 4.5's minimum fill of 2%, so a seat taken is
  // always a seat visible. 4.5 sets no maximum, so the 99 ceiling is not its
  // rule: it is this block's own invariant, that the number and the bar always
  // agree about how far along the curve has got. The text borrows 4.4's "<$1"
  // form rather than printing a number that is not true. Spelled out for the
  // label because screen readers do not reliably announce "<" or ">".
  const started = bps !== null && bps > 0 && pct === 0;
  const nearly = bps !== null && bps < 10_000 && pct === 100;
  const boarded = started ? "<1%" : nearly ? ">99%" : `${pct}%`;
  // Math.max on the floor rather than `started ? 2`, because 4.5's floor is
  // "whenever the true value is above 0", not "whenever it rounds to 0": at
  // 50 bps pct is already 1, and a 1% fill is thinner than the 2% the rule
  // asks for. Written the other way the bar steps 2, 1, 2 across 49/50/200 and
  // goes backwards while the curve fills.
  const fill = bps === 0 ? 0 : nearly ? 99 : Math.max(2, pct);
  // 🔴 THE BAR IS DRAWN ONLY WHERE IT MEANS SOMETHING, which is a king still
  // travelling the curve. Null bps is a launch with no bond tick or one that has
  // left the curve; 10,000 exactly is a curve that is full and waiting on a
  // `bond()` nobody has called. Neither is a race, and painting a full or empty
  // track for either is the "three ways of saying one thing" this card already
  // cut once.
  const climbing = bps !== null && bps < 10_000;
  const ago = agoLabel(token.crossedAtSec, nowSec);

  return (
    <CrownFrame
      href={`/token/${token.address}`}
      label={`King of the hill: ${token.name}, newest past $30,000, crossed ${ago}`}
    >
      {/* 40px, above the 32 of design system 4.3, which is what squares the disc
          against the two-line stack beside it. The call site hands over the
          token's real logo; when a token has none, TokenAvatar draws the
          monogram at 0.46 of the diameter, so 18px here. */}
      <div className="mt-3 flex items-center gap-3">
        <TokenAvatar src={token.imageUrl ?? null} symbol={token.ticker} address={token.address} size={40} />
        <div className="min-w-0">
          <p className="truncate font-display text-[20px] leading-none text-bone group-hover:text-gold-hi">
            ${token.ticker}
          </p>
          <p className="mt-1.5 truncate text-[12px] leading-none text-muted">{token.name}</p>
        </div>
      </div>

      {/* A dollar figure under a crown is a market cap without being told. */}
      <div className="mt-4 text-[22px] leading-none tabular-nums text-bone">
        {formatCompactUsd(BigInt(token.marketCapUsdc6))}
      </div>

      {climbing && (
        <div className="mt-3">
          <div className="flex items-baseline justify-between text-[10px] tabular-nums text-muted">
            <span>Boarding</span>
            <span>{boarded}</span>
          </div>
          <div aria-hidden="true" className="ark-bar mt-1.5">
            <i style={{width: `${fill}%`}} />
          </div>
        </div>
      )}

      {/* WHY IT IS HERE AND WHEN, on one line, because that pair is the whole
          rule. The time is not decoration: under a recency ordering it is the
          thing being ranked, and a crown with no date on it is the old card's
          unfalsifiable claim again. */}
      <p className="mt-3 text-[11px] leading-none text-muted">
        Newest past $30K, {ago}
      </p>

      {/* Only when the index is behind. A crossing newer than the keeper's last
          walked block is invisible from here, so the crown may already have
          moved. Terse rather than an explanation: the number is what an operator
          needs and a reader can ignore. */}
      {indexRan !== null && (
        <p className="mt-1.5 text-[10px] leading-none text-muted">Index last ran {indexRan}</p>
      )}
    </CrownFrame>
  );
}
