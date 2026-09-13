import type {Address} from "viem";

import {ARGUS_TOKEN, QUOTE_SYMBOL} from "@/lib/arc";
import {monogram, tintFor} from "@/lib/logo";
import {USDC_6} from "@/lib/v4";

/* ------------------------------------------------------------------------- *
 * What a launch trades against, as a mark.
 *
 * 🔴 THIS USED TO BE A HARDCODED USDC COIN INLINE IN app/page.tsx, and the
 * comment above it said so: "Every Argus launch quotes in USDC... the day a
 * second quote exists there is one place that is obviously wrong rather than a
 * string to hunt for." THE DAY HAS PASSED, not arrived. Portal #6
 * (0xA5628A11) records a quote PER LAUNCH in word 10 of its record, its
 * `quoteApproved(ARGUS)` returns true, and BABYARGUS
 * (0xe4894ec09505ab0fcf357005df4866f1d90ae489, launch index 1) is quoted in
 * ARGUS rather than USDC. All four read off chain 2026-09-13. So the board was
 * already drawing a dollar coin for a launch that does not trade against
 * dollars, on the one row that had anything to say.
 *
 * NO CHAIN READ, AND NONE IS WANTED. `BoardEntry.quoteAsset` already carries
 * the launch's own quote off the record the row was decoded from, so the
 * address is free. The board renders the whole pad, so a `symbol()` per row to
 * learn what to call it is a call per launch, which is the one cost this was
 * not allowed to add. The registry below is what stands in for those reads.
 *
 * A SERVER COMPONENT, deliberately. Every logo it can draw is a file out of
 * `public/`, so there is no dead remote host to recover from and nothing here
 * needs the "use client" that components/TokenAvatar.tsx pays for its `onError`
 * and its post-mount zero-width check. The fallback below is chosen from the
 * registry rather than from a failed load, which is what makes that possible.
 * ------------------------------------------------------------------------- */

/// One quote asset this site can name and draw.
///
/// Shaped to match `QuoteToken` on the quote-picker work in progress so the two
/// do not have to be reconciled later, minus the fields only a launch form
/// needs: no `decimals`, because nothing here converts an amount. That omission
/// is also a guard. Arc USDC is 6dp and ARGUS is 18dp, and a badge holding a
/// decimals field is a badge somebody will eventually scale an amount with.
export type QuoteToken = {
  address: Address;
  /// What the badge says, and what a screen reader hears.
  symbol: string;
  /// A mark served from THIS site, or null for a quote we have no art for.
  ///
  /// 🔴 LOCAL ONLY, NEVER A REMOTE URL, and that is what lets this be a server
  /// component with no error handling at all. A token author's host is a thing
  /// that dies - lib/logo.ts records an index entry whose logo() returns
  /// "0.0.0.0:8080" - which is why TokenAvatar carries an onError, a post-mount
  /// check and a "use client" boundary for them. A file out of `public/` either
  /// shipped in the build or did not.
  logo: string | null;
};

/// Arc USDC's 6dp ERC-20 view: the quote Portal #6's constructor approves as
/// its default, which nothing can revoke, and what 147 of Portal #6's 148
/// launches trade against. Every launch on every older Portal too, whose
/// records pin it.
///
/// The symbol is `QUOTE_SYMBOL` rather than the literal "USDC" so lib/arc.ts's
/// "ONE COPY, BECAUSE A SECOND ONE IS A CLAIM THAT CAN GO STALE" note stays
/// true. That constant is no longer what the card PRINTS - the card prints
/// whatever this registry says its launch's quote is called - but it is still
/// the one place the dollar label is spelled, and this is the entry that reads
/// it rather than repeating it.
export const USDC_QUOTE: QuoteToken = {
  address: USDC_6,
  symbol: QUOTE_SYMBOL,
  logo: "/quote/usdc.png",
};

/// ARGUS, approved as a quote on Portal #6 and already used by one launch.
///
/// `symbol()` and `decimals()` read on chain 2026-09-13: "ARGUS", 18. The
/// address comes from `ARGUS_TOKEN` in lib/arc.ts rather than being typed here,
/// because that constant is already this site's single answer to "which token
/// is ours".
///
/// 🔴 WHERE public/quote/argus.png CAME FROM, so nobody has to guess and so it
/// can be re-derived. It is ARGUS's OWN on-chain art, which is the same art the
/// board draws for the ARGUS row: `logo()` on the token returns
/// `ipfs://QmSr2vA6tXKKRQHBhqa5BCCfrs6NuWkojzz65BzG5LD1ww`, which
/// `resolveLogo` in lib/board.ts sends to the Pinata gateway. The file served
/// there is a 1263x1245 PNG of 1.11MB, which is not a thing to ship for an
/// 18px badge, so it is resized to 120x120 - the size public/quote/usdc.png
/// already is - and lands at 8.7KB beside USDC's 8.2KB.
///
/// PINNED RATHER THAN FETCHED, and the trade is deliberate. Reading `logo()`
/// for the quote would be a second chain read on a page that renders the whole
/// pad, and it would put a remote gateway in the corner of a card, where a slow
/// or dead one is a broken image on every row. A pinned file cannot go stale in
/// any way that matters: ARGUS's art is set at launch and this is our own
/// token. If it ever does change, this line and that file are the two things to
/// update, and the CID above says exactly how.
export const ARGUS_QUOTE: QuoteToken = {
  address: ARGUS_TOKEN,
  symbol: "ARGUS",
  logo: "/quote/argus.png",
};

/// Every quote this site can name.
///
/// TWO ENTRIES, WHICH IS WHAT THE PORTAL SAYS. `quoteApproved` on the live #6
/// answers true for Arc USDC and for ARGUS and for nothing else that has been
/// launched against. A third entry here would be art for a pairing the Portal
/// would refuse, which is a promise the chain does not keep.
const KNOWN_QUOTES: readonly QuoteToken[] = [USDC_QUOTE, ARGUS_QUOTE];

/// The registry entry for `address`, or null for a quote this site has never
/// been told about.
///
/// 🔴 NULL IS A REAL ANSWER AND MUST NOT FALL BACK TO USDC. The admission
/// module can approve a quote the day before anyone adds it here, so an unknown
/// address is the expected state for exactly as long as that gap lasts - and a
/// badge that filled the gap with the default would put a dollar coin on a card
/// that does not trade against dollars, which is the bug this whole change
/// exists to remove rather than to relocate. {quoteName} is what a caller
/// writes instead.
export function knownQuote(address: string): QuoteToken | null {
  const a = address.toLowerCase();
  return KNOWN_QUOTES.find((q) => q.address.toLowerCase() === a) ?? null;
}

/// What to call a quote: its symbol where we know it, and its own address,
/// shortened, where we do not.
///
/// An address is not a good label and it is the only true one available. It is
/// also unmistakable, which is the point: nobody reads "0xe489...ae489" on a
/// card and thinks they are looking at a dollar pair.
///
/// Its own copy of the shortener rather than a shared one, because there is no
/// shared one to reach for: components/Nav.tsx, components/HolderTable.tsx and
/// components/FeeClaimCard.tsx each keep a private `short` and none of the
/// three is exported. Three is already too many; this does not export a fourth
/// and start a migration inside a badge change.
export function quoteName(address: string): string {
  const known = knownQuote(address);
  if (known) return known.symbol;
  return address.length > 10 ? `${address.slice(0, 6)}...${address.slice(-4)}` : address;
}

/// Whether {quoteName} returned a SYMBOL rather than an address.
///
/// 🔴 IT EXISTS SO A CALLER DOES NOT HAVE TO ASK `knownQuote(x) !== null` TO
/// DECIDE A TEXT TRANSFORM. Those are the same boolean today and they are not
/// the same QUESTION: one is "is this quote in the registry", which is about
/// admission, and the other is "is this label a word", which is about
/// typography. A page importing the first to answer the second reads as though
/// the registry decides how text is cased, and it would quietly change meaning
/// the day a registry entry exists whose label is not a symbol.
///
/// What it is FOR: the label treatment this site puts on small pills is
/// `uppercase`, which is right for a ticker and wrong for an address. It turned
/// "0x6A3b...1e02" into "0X6A3B...1E02", a capital X in a hex prefix written
/// lowercase everywhere else, on the one row where a reader has nothing but
/// that string to go on.
export function quoteLabelIsSymbol(address: string): boolean {
  return knownQuote(address) !== null;
}

/// The one size this mark is drawn at. The board card's corner badge was 18px
/// and stays 18px; the list row matches it rather than picking its own.
///
/// Not a prop. The box is set by Tailwind classes AND by the img's width and
/// height attributes, and a size prop would have to move both to inline styles
/// to stay in step, which would change the markup for the case that had no
/// problem.
export const QUOTE_BADGE_PX = 18;

/// The quote a launch trades against, as a coin where we have one and as a
/// tinted monogram disc where we do not.
///
/// 🔴 IT IS NEVER `alt=""`. The original carried this argument and it survives
/// the rewrite unchanged: the quote asset is INFORMATION and not decoration, so
/// a screen reader gets the same fact a sighted reader gets from the shape.
/// That is also why the fallback disc takes `role="img"` and an `aria-label`
/// where TokenAvatar's identical-looking disc takes `aria-hidden` - the avatar
/// always has the ticker printed in text beside it, and a corner badge has
/// nothing beside it at all.
export function QuoteBadge({
  quote,
  className = "",
  logo,
}: {
  /// The launch's own quote asset, straight off its record.
  quote: string;
  /// Positioning only, from whichever surface is drawing it. The box, the
  /// rounding and the shrink guard are this component's and are not passed in.
  className?: string;
  /// The quote's own art, read off chain by {readQuoteUsd} and passed down.
  ///
  /// 🔴 IT WINS OVER THE REGISTRY, and the order matters. The registry is two
  /// pinned files for the two quotes worth pinning: Arc USDC, which answers no
  /// `logo()`, and ARGUS, which is ours and is on screen constantly enough that
  /// a remote gateway in the corner of every card is a bad trade. Everything
  /// else reads its own art, so a quote the Safe approves tomorrow draws
  /// correctly with no code change. Null still falls through to the disc.
  logo?: string | null;
}) {
  const known = knownQuote(quote);
  const art = known?.logo ?? logo ?? null;
  const label = quoteName(quote);
  const title = `Quoted in ${label}`;

  if (art) {
    return (
      <img
        src={art}
        alt={label}
        width={QUOTE_BADGE_PX}
        height={QUOTE_BADGE_PX}
        loading="lazy"
        title={title}
        className={box(className)}
      />
    );
  }

  // THE SAME DISC lib/logo.ts SOLVES FOR A LOGO-LESS TOKEN, at badge size: the
  // tint band, the display face and `--tint-ink` are all that module's, so the
  // six swatches and the contrast measurements behind them are not re-derived
  // here and cannot drift from the avatars on the same page. That module also
  // records why the letters take `--tint-ink` rather than gold-hi, which is the
  // half of it that is a LIGHT THEME fix: dark violet on a violet disc measures
  // 1.92:1, and the token swings to 5.6:1 or better in both themes.
  //
  // SEEDED ON THE ADDRESS, not the label. Symbols are not unique on Arc - three
  // of the top ten tokens call themselves USDC - and an address is the one
  // thing about a quote that cannot be forged. It is also what keeps the disc
  // the same colour when a quote is later added to the registry and stops
  // being drawn by this branch at all.
  //
  // The letters are the symbol's monogram for a registered quote with no art,
  // and "?" for one we cannot name. `monogram` returns "?" for an empty string,
  // so passing "" is that branch written once rather than twice. Passing the
  // SHORTENED ADDRESS instead would paint "0X" on every unknown quote, which
  // reads as a symbol rather than as an absence.
  return (
    <span
      role="img"
      aria-label={label}
      title={title}
      style={{
        width: QUOTE_BADGE_PX,
        height: QUOTE_BADGE_PX,
        background: tintFor(quote),
      }}
      className={`${className} grid shrink-0 select-none place-items-center overflow-hidden rounded-full border border-line`.trim()}
    >
      <span
        aria-hidden="true"
        // 0.46 of the diameter, the ratio TokenAvatar settled on for a small
        // disc: at the design system's 0.625 a pair of wide capitals reaches
        // the rim.
        style={{fontSize: Math.round(QUOTE_BADGE_PX * 0.46)}}
        className="font-display leading-none text-[var(--tint-ink)]"
      >
        {monogram(known?.symbol ?? "")}
      </span>
    </span>
  );
}

/// The image's classes, with the caller's positioning in front.
///
/// 🔴 THE ORDER AND THE TRIM ARE LOAD-BEARING, and the reason is the bar this
/// change was held to: the rendered markup for a USDC-quoted launch has to be
/// IDENTICAL to what the board served before the badge existed, and that markup
/// carried exactly `class="mt-0.5 h-[18px] w-[18px] shrink-0 rounded-full"`.
/// The card passes "mt-0.5" and gets that string back byte for byte; a caller
/// passing nothing gets no leading space. components/QuoteBadge.test.ts asserts
/// it rather than leaving it to be noticed.
///
/// 🔴 "18px" IS WRITTEN OUT, NOT INTERPOLATED FROM QUOTE_BADGE_PX, AND THAT IS
/// NOT AN OVERSIGHT. Tailwind finds arbitrary-value utilities by scanning the
/// SOURCE TEXT for the literal class string, so `h-[${QUOTE_BADGE_PX}px]`
/// generates no rule at all - and it fails silently, exactly the way
/// app/page.tsx's VIEW_STYLE note records that parser failing: no warning, no
/// error, just a badge painting at its intrinsic size. The constant still
/// drives the width/height attributes and the inline-styled disc above, where a
/// value CAN be computed, and the test pins the two together so they cannot
/// drift apart in silence.
function box(className: string): string {
  return `${className} h-[18px] w-[18px] shrink-0 rounded-full`.trim();
}
