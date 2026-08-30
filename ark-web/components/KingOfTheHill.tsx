import Link from "next/link";

import {formatCompactUsd} from "@/lib/arc";
import {TokenAvatar} from "@/components/TokenAvatar";

/// The token nearest to graduating, shown over the hero.
///
/// Pump.fun's "king of the hill" picks on a market-cap threshold. This picks on
/// CURVE PROGRESS instead, and the difference is the whole point of the slot: a
/// dollar threshold makes the crown a lagging badge that the largest token holds
/// until something larger exists, where progress makes it a race with a finish
/// line, and the token holding it is by definition the one about to do the
/// interesting thing. It also cannot be bought outright by one large wallet on a
/// token nobody else is trading.
///
/// Graduated tokens are excluded for the same reason. Once a token has left the
/// curve it has already crossed the line, and leaving it parked here would pin
/// the crown permanently on whatever graduated most recently.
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
};

/// The crown, drawn rather than sourced, because it renders at 19x14 and nothing
/// off the shelf survives that. Authored in a 95x70 box against that exact
/// render size, so one unit is 0.2px and every edge below lands on a whole pixel
/// instead of on a boundary antialiasing can close.
///
/// Three prongs, not five. At this width a prong is about 5px across and the
/// notch beside it about 4px deep; a fifth prong halves both and the top edge
/// turns into a comb. The site's own mark already demonstrates the failure, per
/// ASSET-REQUESTS 5.2: below roughly 36px its letters merge into one mass.
///
/// The 10-unit gap between the prongs and the band is the feature doing the
/// describing, the same trick the GraduatedSeal's ark plays with its waterline.
/// Rendered joined at 13px it is a single lump with a jagged top, which reads as
/// a saw or a hill before it reads as a crown. Rendered both ways to check.
///
/// The finials are load-bearing for the same reason: a bare point antialiases
/// away to nothing at 14px, and a crown whose points have gone is a fence. Each
/// ball gives its prong a 2px cap that survives.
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

            At 14px the result is a slightly ragged edge, not visible chipping.
            The wear only becomes legible past roughly 40px, so the silhouette
            above is drawn to read with the ink entirely intact. */}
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
    <Link
      href={`/token/${token.address}`}
      aria-label={`King of the hill: ${token.name}, ${pct}% boarded`}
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

      {/* 40px, above the 32 of design system 4.3. The call site hands this card
          imageUrl: null, so the disc is never a logo and always the monogram,
          which TokenAvatar sets at 0.46 of the diameter: 15px at 32, 18px at 40.
          40 is also what squares the disc against the two-line stack beside it. */}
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
        <span className="text-gold">Boarding</span>
      </div>
      <div className="mt-1 flex items-baseline justify-between text-[14px] tabular-nums text-bone">
        <span>{formatCompactUsd(BigInt(token.marketCapUsdc6))}</span>
        <span>{pct}%</span>
      </div>

      {/* The shared .ark-bar, which is what design system 4.5 asks for: literally
          one component in all three places. Its track is a fixed #1B1E24, where
          the bespoke bar this replaced tinted the track 25% gold over whatever
          the card happened to be sitting on, so the fill-against-track ratio
          slid with the painting: 5.81:1 over flat page, 4.53:1 over the hull's
          lit passages. Fixed, it is 6.39:1 wherever the card lands.

          Still aria-hidden. It is decoration over a number written beside it,
          inside a link whose own label already carries that number, so it has no
          role of its own to announce twice. */}
      <div aria-hidden="true" className="ark-bar mt-2">
        <i style={{width: `${pct}%`}} />
      </div>

      {/* The card's claim, stated once. Everything above says which token holds
          the crown and nothing says why it does, and a reader arriving from
          pump.fun will assume the answer is "it is the biggest". The wording is
          the Board's own sort option, per design system 5.1. */}
      <p className="mt-2 text-[11px] leading-none text-muted">Closest to graduating</p>
    </Link>
  );
}
