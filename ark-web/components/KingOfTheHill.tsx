import Link from "next/link";

import {formatCompactUsd} from "@/lib/arc";
import {TokenAvatar} from "@/components/TokenAvatar";

/// The biggest token on the curve above the crown floor, shown over the hero.
///
/// Pump.fun's rule, which this card now follows: a token takes the crown by
/// clearing $30,000 fully diluted and being the largest thing that has, and it
/// holds it until something bigger clears the same bar. `pickKing` in
/// app/page.tsx is where that floor lives and why it sits where it does against
/// the $45,000 bond.
///
/// Graduated tokens cannot contend. One that has left the curve already crossed
/// the line, and letting the biggest all-time graduate hold the crown would put
/// the bar out of reach of every token still climbing. They reach this card only
/// through the fallback below, which says something different about them.
export type KingToken = {
  address: string;
  name: string;
  ticker: string;
  imageUrl?: string | null;
  /// 6dp USDC, as a decimal string: bigint cannot cross into a client component,
  /// and this card is server-rendered but sits inside one.
  marketCapUsdc6: string;
  /// Curve fill, 0 to 10_000.
  boardingBps: number;
  /// WHY this token holds the crown, which decides what the card claims.
  ///
  /// "climbing" is the ordinary case: on the curve, over the floor, biggest of
  /// those. "largest" is the fallback for a board where nothing clears the
  /// floor, and it exists because the alternative was rendering nothing: the
  /// slot is a fixed hole in the hero, and an empty one reads as broken rather
  /// than as "no token qualifies".
  ///
  /// "bondable" IS A CORRECTION, not a third flavour of the same claim. A token
  /// whose price has crossed the bond tick with the Portal's flag not yet
  /// latched has `boardingBps` clamped at 10,000, so it wins the crown outright
  /// and this card described it as BOARDING 100%, "Closest to graduating" - a
  /// token that has finished the curve, called still on it, on the most looked-at
  /// card on the site. It is the same state `lib/board.ts`'s `launchStage` names,
  /// and it is not a race that resolves itself: `bond()` is permissionless and
  /// nothing calls it unless somebody or some keeper does.
  ///
  /// "bonded" is the SAME correction one state further along, and it is live on
  /// the pad today rather than hypothetical. Once every launch has graduated the
  /// crown falls back to the largest, and `pickKing` hands a graduated token a
  /// boardingBps of 10,000 so the bar is full - which had this card printing
  /// BOARDING 100% under the line "Largest on the board", describing a token
  /// that left the curve as travelling it. Distinguished from "largest" because
  /// that fallback also catches a board where nothing recorded a bond tick, and
  /// those launches have NOT graduated.
  reason: "climbing" | "bondable" | "bonded" | "largest";
};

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
    <svg viewBox="0 0 95 70" width="19" height="14" fill="none" aria-hidden="true" className="shrink-0 text-gold">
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

export function KingOfTheHill({token}: {token: KingToken | null}) {
  // No card at all rather than an empty frame. A "king of the hill" panel with
  // nothing in it advertises that nothing is happening, which is the one message
  // the slot must never carry.
  if (!token) return null;

  const pct = Math.min(100, Math.round(token.boardingBps / 100));

  // Rounding to a whole percent lies at BOTH ends of the curve, so the bar and
  // the text each need their own value rather than sharing pct.
  //
  // Under half a percent rounds to 0. The card then paints an empty track under
  // the word BOARDING, prints "0%", and tells a screen reader "0% boarded": a
  // crown on a token the card itself says has done nothing, which is the
  // message the `if (!token) return null` guard above exists to keep off the
  // hero. Reaching it takes every climbing token under half a percent at once.
  //
  // Over 99.5% rounds to 100, and that is the likelier of the two by a wide
  // margin, because the crown goes to the HIGHEST curve on the board, so this
  // slot sits near the top of the range and almost never near the bottom. It
  // fills the bar and prints "100%" on a card whose closing line reads "Closest
  // to graduating", for a token the caller picked precisely because it has NOT
  // graduated. Keyed on the bps rather than on a graduated flag, which this
  // component is never handed; 10_000 bps is the curve being full.
  //
  // The bar takes design system 4.5's minimum fill of 2%, so a seat taken is
  // always a seat visible. 4.5 sets no maximum, so the 99 ceiling is not its
  // rule: it is this block's own invariant, that the number and the bar always
  // agree about how far along the curve has got. The text borrows 4.4's "<$1"
  // form rather than printing a number that is not true. Spelled out for the
  // label because screen readers do not reliably announce "<" or ">".
  const started = token.boardingBps > 0 && pct === 0;
  // Strictly under 10,000, which is now load-bearing rather than incidental:
  // 10,000 exactly is the "bondable" state above, and it prints a true 100%
  // under a label that no longer says BOARDING. This ">99%" case is only the
  // genuine near-miss between 99.5% and the tick itself.
  const nearly = token.boardingBps < 10_000 && pct === 100;
  const boarded = started ? "<1%" : nearly ? ">99%" : `${pct}%`;
  const spoken = started ? "less than 1%" : nearly ? "more than 99%" : `${pct}%`;
  // Math.max on the floor rather than `started ? 2`, because 4.5's floor is
  // "whenever the true value is above 0", not "whenever it rounds to 0": at
  // 50 bps pct is already 1, and a 1% fill is thinner than the 2% the rule
  // asks for. Written the other way the bar steps 2, 1, 2 across 49/50/200 and
  // goes backwards while the curve fills.
  const fill = token.boardingBps === 0 ? 0 : nearly ? 99 : Math.max(2, pct);

  return (
    // 260px, up from 212. The hero's right third holds roughly 300 at lg, and at
    // the narrowest lg viewport this still leaves over 100px of clear painting
    // between the subtitle's last word and the card's left edge.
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
    <Link
      href={`/token/${token.address}`}
      aria-label={
        token.reason === "bondable"
          ? `King of the hill: ${token.name}, ready to bond`
          : token.reason === "bonded"
            ? `King of the hill: ${token.name}, graduated`
            : `King of the hill: ${token.name}, ${spoken} boarded`
      }
      className="group block w-[260px] rounded-[12px] border border-gold-lo bg-page/90 p-4 backdrop-blur-[2px]
        transition-colors hover:border-gold
        focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
    >
      {/* Crown and label are one gold. A half-step to gold-hi on the mark alone
          reads as an inconsistency at 14px, not as metal catching the light. */}
      <div className="flex items-center gap-2">
        <CrownMark uid={token.address} />
        <span className="text-[10px] uppercase tracking-[0.14em] text-gold">King of the hill</span>
      </div>

      {/* 40px, above the 32 of design system 4.3, which is what squares the disc
          against the two-line stack beside it. The call site now hands over the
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

      {/* Design system 4.4's card anatomy, which is a two-column label row over a
          two-column value row. The 212px card could not hold two columns and
          stacked them as label-left / value-right instead; the width buys the
          real thing back, and puts the percentage directly above the end of the
          bar it belongs to. */}
      <div className="mt-4 flex items-baseline justify-between text-[10px] uppercase tracking-[0.1em]">
        <span className="text-muted">Market cap</span>
        {/* The label changes with the state, because the number under it means
            something different in each. Boarding 84% is progress; 100% under
            "Ready to bond" is a finished curve waiting on a call; 100% under
            "Left the curve" is a curve that is history. Only the first of the
            three is boarding, and the word is reserved for it. The board card
            uses these same two phrases in the same slot, so the hero and the
            grid describe one token the same way. */}
        <span className="text-gold">
          {token.reason === "bondable"
            ? "Ready to bond"
            : token.reason === "bonded"
              ? "Left the curve"
              : "Boarding"}
        </span>
      </div>
      <div className="mt-1 flex items-baseline justify-between text-[14px] tabular-nums text-bone">
        <span>{formatCompactUsd(BigInt(token.marketCapUsdc6))}</span>
        <span>{boarded}</span>
      </div>

      {/* The shared .ark-bar, which is what design system 4.5 asks for: literally
          one component in all three places. Its track is opaque, where the
          bespoke bar this replaced tinted the track 25% gold over whatever the
          card happened to be sitting on, so the fill-against-track ratio slid
          with the painting: 5.81:1 over flat page, 4.53:1 over the hull's lit
          passages. Opaque, it is fixed wherever the card lands - 6.13:1 in
          dark, and 5.61:1 in light, where the track takes the hairline value
          and the fill takes the light accent. The dark figure read 6.39:1 here
          before; both were re-measured for the light theme and the recheck put
          it at 6.13, so the number moved and the claim did not. The track is
          `--bar-track` now rather than a literal, which is what makes the second
          of those two figures exist at all.

          Still aria-hidden. It is decoration over a number written beside it,
          inside a link whose own label already carries that number, so it has no
          role of its own to announce twice. */}
      <div aria-hidden="true" className="ark-bar mt-2">
        <i style={{width: `${fill}%`}} />
      </div>

      {/* The card's claim, stated once. Everything above says which token holds
          the crown and nothing says why it does, and a reader arriving from
          pump.fun will assume the answer is "it is the biggest one still
          climbing" - which, since the rule became a market-cap floor, is now
          exactly what it is.

          It used to read "Closest to graduating", and that line had to go with
          the rule it described: under a floor the crown goes to the biggest
          token above the bar, which is frequently NOT the one nearest the line.
          The phrase survives as the Board's sort option, where it is still true
          of what that sort does.

          It CHANGES with the reason, because on a board where everything has
          graduated the crown really is held by the biggest outright, and there
          is no curve left for it to be on. */}
      <p className="mt-2 text-[11px] leading-none text-muted">
        {token.reason === "climbing"
          ? "Biggest on the curve"
          : token.reason === "bondable"
            ? "Anyone can bond it now"
            : "Largest on the board"}
      </p>
    </Link>
  );
}
