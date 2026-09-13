import Link from "next/link";
import {BoardControls, type BoardRow} from "@/components/BoardControls";
import {TradeTape} from "@/components/TradeTape";
import {FeaturedStrip, pickFeatured} from "@/components/FeaturedStrip";
import {boardFigures, type TokenFigures} from "@/lib/board/figures";
import {agoLabel, boardCrossings} from "@/lib/board/crown";
import {EyeProgress} from "@/components/EyeProgress";
import {Spark} from "@/components/Spark";
import {KingOfTheHill} from "@/components/KingOfTheHill";
import {launchStage, pickKing, readAllLaunches, type BoardEntry} from "@/lib/board";
import {graduationFrom} from "@/lib/padVenues";
import {lastTradeLabel, readLastTrades, venueKey, type LastTrades} from "@/lib/lastTrade";
import {boardingLabel} from "@/components/ProgressBar";
import {TokenAvatar} from "@/components/TokenAvatar";
import {hasRenderableLogo, logoMonogram, logoTint} from "@/lib/logo";
import {pct} from "@/lib/fees";
import {launchAge, readLaunchDates} from "@/lib/launchDates";
import {formatCompactUsd, formatTokenPrice} from "@/lib/arc";
import {QuoteBadge, quoteLabelIsSymbol, quoteName} from "@/components/QuoteBadge";
import {isUsdcQuote} from "@/lib/quoteListing";

/// The two rules the card/list switch hangs off, and the script that applies the
/// stored choice before anything paints.
///
/// WHY THIS IS CSS AND NOT REACT STATE. Both renderings of the board are in the
/// served HTML, and which one is visible is decided by an attribute on <html>
/// that a blocking inline script sets during parsing - the same mechanism, and
/// the same timing argument, as the theme in app/layout.tsx. A useEffect, or
/// even a useLayoutEffect, runs after the server's HTML has already been
/// painted, so a visitor who chose the list would watch the card grid appear and
/// then be replaced. There is no correct React-state answer to that; the fix has
/// to run earlier than React exists.
///
/// WHY HAND-WRITTEN RULES AND NOT A TAILWIND ARBITRARY VARIANT. Tailwind v3
/// builds these by PARSING the string in the class, and THEME-CONTRACT.md
/// records what that does when it meets something it cannot parse: it emits
/// nothing at all, with no warning. A nested-bracket descendant variant like
/// `[[data-board-view=list]_&]:hidden` is the fragile end of that parser, and
/// the failure would be an invisible list view rather than an error. Two
/// selectors written out are two selectors that can be read. There are no
/// colours in them, so nothing here crosses the theme contract, and this cannot
/// live in app/globals.css because that file is not ours to edit.
///
/// CARDS ARE THE DEFAULT AGAIN, and the attribute now marks the opt-IN to rows.
/// The default is the ABSENCE of the attribute, so it needs no rule of its own
/// and the server's HTML is already correct for a first-time visitor. The
/// specificity works out at (0,2,1) against Tailwind's (0,1,0), so the grid
/// display the utility sets is overridden rather than fought.
///
/// 🔴 THIS HAS NOW FLIPPED TWICE, SO READ THE INVARIANT BEFORE TOUCHING IT.
/// Four places state one fact and they must agree:
///   1. VIEW_STYLE below        which view the MISSING attribute means
///   2. VIEW_SCRIPT below       which value it ever writes
///   3. readView()              in BoardControls.tsx, the fallback
///   4. paintView()             in BoardControls.tsx, add vs remove
/// Change one alone and the board paints one view before hydration and the other
/// after, which reads as a flash rather than as a bug and so survives review.
///
/// `ark:board-view` persists the choice, so a returning visitor keeps whatever
/// they picked and only the DEFAULT moved. Somebody who explicitly chose rows
/// still gets rows.
///
/// Written as "hide the list unless told otherwise" rather than "show the cards
/// when told": the attribute is set by a blocking script before first paint, and
/// the branch with NO attribute has to be the default or every first load
/// flashes the other one.
/// 🔴 THESE RULES ONLY EVER HIDE. NEITHER SETS A POSITIVE `display`, AND THAT
/// IS NOT TIDINESS. `ark-board-cards` is on TWO elements whose natural displays
/// differ: the sort-chip strip, which is `flex`, and the token grid, which is
/// `grid`. A rule saying `.ark-board-cards{display:grid}` hits both, and the
/// chip strip silently became a one-column grid of full-width bars. It looked
/// like a spacing bug and was a selector matching one class too widely.
///
/// Hiding is the only thing a view rule can safely assert, because every shown
/// element already carries the display its own Tailwind classes give it.
const VIEW_STYLE = `html[data-board-view="list"] .ark-board-cards{display:none}` +
  `html:not([data-board-view="list"]) .ark-board-list{display:none}`;

/// Runs during HTML parsing, before the board below it is parsed and long before
/// React exists on the page. It only ever ADDS the attribute, because CARDS are
/// its absence, and every value that is not exactly "list" - missing, "cards",
/// garbage - means cards. The key must match VIEW_KEY in
/// components/BoardControls.tsx. The whole body is inside the try because the
/// storage read is the only thing in it that can throw, and there is nothing
/// left to do if it does.
const VIEW_SCRIPT = `(function(){try{if(localStorage.getItem("ark:board-view")==="list")` +
  `document.documentElement.setAttribute("data-board-view","list")}catch(e){}})()`;

/// What one row of the board looks like. No contracts are wired yet, so the
/// list below is invented, but the shape is what a real read hands back:
/// market cap as a bigint at the 6-decimal USDC scale that lib/arc.ts formats,
/// and the two rates as signed integer basis points, because a float that
/// round-trips through JSON drifts and these end up in a sorted column.
// The BoardToken type and a BOARD_TOKENS array of ten invented tokens used to
// live here: Cubit, Raven, Gopher Wood and others, with market caps, 24h
// changes and GRADUATED seals. The board now reads lib/board.ts, which reads
// the Portal. Deleted rather than commented out, because a placeholder array
// in source is one import away from being on screen again.

/// Monochrome film grain, so the surfaces read as canvas rather than screen.
/// Generated rather than shipped as a PNG: it is one turbulence field, it costs
/// no request, and it tiles. The design system mounts this globally, but
/// layout.tsx is shared and off-limits, so the board scopes it to the hero,
/// where the painting is and where the texture actually earns its keep.
const HERO_GRAIN =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='128' height='128'%3E%3Cfilter id='g'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.8' numOctaves='4' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='128' height='128' filter='url(%23g)'/%3E%3C/svg%3E\")";

/// A 24h move never carries its direction in colour alone: red and green are
/// the same value to a good share of readers. Every figure ships an explicit
/// sign and a caret, and the caret is text at 0.85em rather than an icon so it
/// inherits the value's colour and sits on the same baseline.
function ChangeValue({bps}: {bps: number}) {
  if (bps === 0) {
    return <span className="text-muted">0.0%</span>;
  }

  const up = bps > 0;
  const sign = up ? "+" : "-";
  const magnitude = Math.abs(bps) / 100;

  return (
    <span className={up ? "text-gain" : "text-loss"}>
      {/* Hidden from the reader: the caret is redundancy for anyone who cannot
          separate the two colours, and the sign already carries the direction
          in speech. Announced, it only adds "black up-pointing triangle". */}
      <span aria-hidden="true" className="mr-0.5 text-[0.85em]">{up ? "▲" : "▼"}</span>
      {/* A token minutes old can print five figures and blow the column open.
          The comparator flips with the sign: past the cap a gain is greater
          than +999% but a loss is *less* than -999%, and ">-999%" would state
          the opposite of what it means. */}
      {magnitude > 999.9
        ? up
          ? ">+999%"
          : "<-999%"
        : `${sign}${magnitude.toFixed(1)}%`}
    </span>
  );
}

/// LeftTheCurveRow and ReadyToBondRow lived here and are gone with the card
/// redesign: curve progress became the strip along the art's bottom edge, so a
/// row under the money saying the same thing twice had nothing left to add.
/// `boardingLabel` survives them, and is still the one place a percentage
/// becomes words - now for the strip's accessible name rather than for a label
/// anybody reads.


/// One card. Every value on it is a chain read: market cap and price from the
/// pool, boarding from where the tick sits between launch and bond, graduated
/// from the Portal's latched flag. There is no 24h change, because Arc has no
/// price history to compute one from.
/// The token's own art, as the card's hero.
///
/// THE PICTURE IS THE CARD, and that is the change from a disc beside the
/// ticker. On a board of memecoins the art is the only thing a creator made and
/// the fastest thing a reader recognises; as a bullet point in front of a word
/// it was doing none of that work.
///
/// NOT `TokenAvatar`, and the reason is structural rather than stylistic: that
/// component writes inline pixel width and height, which is exactly right for a
/// fixed disc in a table row and cannot fill a card that is 269px wide on a
/// phone and 356px on a desktop. It still owns the DECISIONS - which tint, which
/// letters, whether a URL is drawable - and those are imported rather than
/// re-derived, so the two drawings of a logoless token cannot drift apart.
///
/// 4:3 rather than the square the art is uploaded as, and it is a LAYOUT
/// decision rather than a framing one. Square art in a 4-across grid made the
/// card taller than the hero section above it, which put one row of tokens on a
/// screen and made the board feel like a gallery instead of a market.
/// `object-cover` crops to the shorter box; the form asks for square, 400px or
/// larger, so there is resolution to spare.
function CardArt({
  logo,
  ticker,
  address,
  fillPct,
  spoken,
  progressLabel,
}: {
  logo: string | null;
  ticker: string;
  address: string;
  /// How much of the strip along the art's bottom edge is filled, 0-100.
  fillPct: number;
  /// Printed over the art when the strip alone cannot carry the number. See the
  /// note beside it.
  progressLabel?: string | null;
  /// The same fact in words, for anyone who cannot see the strip.
  spoken: string;
}) {
  const drawable = hasRenderableLogo(logo);
  return (
    // 🔴 IT ROUNDS ITS OWN TOP CORNERS, so the CARD does not have to clip.
    // The card used to carry `overflow-hidden` purely to bleed this art into its
    // rounded corners, and that clipped every absolutely positioned child that
    // left the card's box. The tax tooltip opens upward out of the money row and
    // was being sliced off at the card edge. Moving the rounding down to the art
    // itself gets the same bleed with no clip above it.
    <div className="relative aspect-[4/3] w-full overflow-hidden rounded-t-card bg-nav">
      {drawable ? (
        // A plain img: the hosts are creator-chosen and mostly outside
        // next/image's allowlist, and an unoptimized next/image is this with
        // extra steps. Empty alt because the ticker is printed directly beneath.
        <img
          src={logo as string}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover"
        />
      ) : (
        // The monogram, at card scale. About a third of the tokens this board
        // can show have no art and never will, so this is a steady state rather
        // than an error - which is why it is a composed panel and not a broken
        // image icon.
        <div
          aria-hidden
          className="grid h-full w-full place-items-center"
          style={{background: logoTint(address)}}
        >
          <span className="font-display text-[clamp(40px,20vw,72px)] leading-none text-[var(--tint-ink)]">
            {logoMonogram(ticker)}
          </span>
        </div>
      )}

      {/* Curve progress as a strip along the art's bottom edge, which is what
          replaces the ProgressBar row. The bar was worth keeping - a percentage
          says how far, a bar says how far AT A GLANCE - and this keeps the
          glance while giving the row back. A graduated token fills it. */}
      {/* 🔴 THE NUMBER, BECAUSE THE STRIP ALONE IS UNREADABLE LOW DOWN THE
          RANGE. A token 5% along draws three pixels of gold on a 300px card:
          present in the DOM, measurable, invisible to a person. The list view
          printed "5%" as text and the card looked like it had no curve at all -
          which is how this was reported, as a missing feature rather than an
          unreadable one. The bar keeps the at-a-glance comparison BETWEEN
          cards; the label makes one card legible on its own. */}
      {/* 🔴 THE BADGE TAKES `text-white`, NOT `text-bone`, AND THE SCRIM IS
          WHY. It paints a FIXED black scrim so it can sit on arbitrary token
          art, and a fixed background needs a fixed foreground. `bone` is a
          THEME token - 211 210 205 in dark, 43 43 49 in light - so once light
          became the default this was near-black ink on a near-black scrim.
          Measured over the real art: 1.44 on a tan image, 1.42 on a dark one.
          It failed whatever the token looked like, which is what makes it a
          pairing bug rather than an image one. White is 9.78 and 20.01 on those
          same two. */}
      {progressLabel ? (
        <span className="absolute bottom-[10px] left-2 rounded-[4px] bg-black/60 px-1.5 py-0.5 text-[10px] leading-none tabular-nums text-white">
          {progressLabel}
        </span>
      ) : null}

      <div
        className="absolute inset-x-0 bottom-0 h-[6px] bg-black/55"
        role="img"
        aria-label={spoken}
      >
        <div
          className="h-full bg-gold"
          style={{width: `${Math.max(0, Math.min(100, fillPct))}%`}}
        />
      </div>
    </div>
  );
}

/// 🔴 THE "EVERY ARGUS LAUNCH QUOTES IN USDC" CONSTANT STOOD HERE, AND THE DAY
/// IT WARNED ABOUT HAS ALREADY PASSED. Its own words: "the day a second quote
/// exists there is one place that is obviously wrong rather than a string to
/// hunt for." A second quote exists. `quoteApproved(ARGUS)` on the live Portal
/// #6 is true, and BABYARGUS is quoted in ARGUS rather than in dollars, both
/// read off chain 2026-09-13. So neither the card nor the row may state a quote
/// from a constant: both read the launch's own `quoteAsset`, which came off the
/// record the row was decoded from and costs no read, through
/// components/QuoteBadge.tsx. That component is the one place a quote is named
/// or drawn now. QUOTE_SYMBOL in lib/arc.ts is still the single spelling of the
/// dollar label, and the badge's registry reads it rather than repeating it.

/// The tax breakdown, as rows, ordered by size so the biggest destination is
/// read first.
///
/// A destination that gets NOTHING is dropped rather than shown as 0%. Most
/// launches allocate everything to the creator, so the honest panel for those
/// is two lines, and four lines of which two say 0% would suggest the token has
/// dividends and a burn that simply happen to be empty today - they are fixed at
/// launch and cannot become non-empty.
///
/// The Argus fee is last and stays even when small, because it is the one line
/// a reader might otherwise suspect we had left out.
function taxSplitRows(split: NonNullable<BoardEntry["taxSplitBps"]>) {
  const share = (bps: number) => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 2)}%`;
  return [
    {label: "Creator", bps: split.creator},
    {label: "Dividends", bps: split.dividends},
    {label: "Burn", bps: split.burn},
  ]
    .filter((r) => r.bps > 0)
    .sort((a, b) => b.bps - a.bps)
    .map((r) => ({label: r.label, value: share(r.bps)}));
}

/// The same breakdown as a sentence, for a screen reader.
///
/// A hover panel is invisible to anyone not using a pointer, so without this the
/// split would be sighted-mouse-users-only. Empty string when unread, so the
/// sentence beside it just ends.
function taxSplitSpoken(split: BoardEntry["taxSplitBps"]): string {
  if (!split) return "";
  const rows = taxSplitRows(split);
  if (rows.length === 0) return "";
  return `Where the tax goes: ${rows.map((r) => `${r.value} ${r.label.toLowerCase()}`).join(", ")}.`;
}

/// The tax rates, with where they go on hover.
///
/// ONE COMPONENT FOR THE CARD AND THE LIST, because they had already drifted:
/// the card read "1% buy / 1% sell" and the row read "1% / 1%", for the same two
/// numbers off the same read. Now they cannot.
///
/// "1%/1%" without the words. Two rates in a fixed order under a Tax label are
/// buy then sell wherever they appear, and the long form was wide enough to be
/// the only figure on a card that could not sit beside another.
///
/// The panel is CSS-only and opens on hover of this element alone - `group/tax`
/// rather than the card's own group, which covers the whole card and would open
/// it from anywhere on the tile. It opens UPWARD: on the card this is the last
/// row and the article clips its overflow, so downward would be cut off at the
/// border.
///
/// Hover is not the only way to get it. The rates carry an sr-only sentence
/// with the same split, because a hover panel is invisible to anyone not using
/// a pointer, and that includes every touch device.
function TaxWithSplit({
  buyBps,
  sellBps,
  split,
  className = "",
  align = "left",
  pill = false,
}: {
  buyBps: number | null;
  sellBps: number | null;
  split: BoardEntry["taxSplitBps"];
  className?: string;
  align?: "left" | "right";
  /// Bordered and small, for sitting beside a 20px ticker rather than under a
  /// "Tax" caption. The border is what stops it reading as part of the ticker.
  pill?: boolean;
}) {
  // Not read is not zero. A board printing a rate it could not ask for is
  // making a claim it cannot support, so the cell says nothing instead - and on
  // a card, nothing at all rather than a dash, because there is no column here
  // for a dash to hold open.
  if (buyBps === null || sellBps === null) {
    return pill ? null : <span className="text-muted">-</span>;
  }

  return (
    <span
      className={`group/tax relative inline-block ${split ? "cursor-help" : ""} ${
        pill
          // `gold-hi` rather than `gold`, and it is the one text colour on the
          // board that is not just following the palette.
          //
          // This pill was the weakest pair in the interface: 11px of `gold`
          // inside a `gold-lo` ring, which measured 5.29:1 for the text and
          // 2.53:1 for the border on the old card. It is also violet-on-violet,
          // so the two separate almost entirely by lightness and there is no hue
          // difference doing any work - the same trap `gold-on` was moved off
          // for the button ink, one screen away from here.
          //
          // The Hairline palette fixes the ring on its own by solving `gold-lo`
          // to 3:1 (3.10 now), which is the floor for a boundary. It does not
          // fix the ink: `gold` on the lifted card is 4.62:1, a pass by 0.12 at
          // a size where the floor exists precisely because small text is hard.
          // `gold-hi` is the drop-in at 9.06:1 and is already what every other
          // small violet mark on a card uses.
          ? "shrink-0 rounded-[5px] border border-gold-lo px-1.5 py-[3px] text-[11px] font-normal text-gold-hi"
          : ""
      } ${className}`}
    >
      <span className="whitespace-nowrap tabular-nums">
        {pct(buyBps)}
        <span className="text-muted">/</span>
        {pct(sellBps)}
      </span>
      <span className="sr-only"> buy and sell tax. {taxSplitSpoken(split)}</span>
      {split && (
        <span
          role="presentation"
          className={[
            "pointer-events-none absolute bottom-full z-20 mb-1.5 block w-max min-w-[132px]",
            "rounded border border-line bg-page/95 p-2 text-left opacity-0 shadow-lg",
            "transition-opacity duration-100 group-hover/tax:opacity-100",
            align === "right" ? "right-0" : "left-0",
          ].join(" ")}
        >
          {/* A CAPTION, because a bare "100%" beside a "1%/1%" badge is
              ambiguous in exactly the direction that matters: it could be read
              as the creator taking 100% of a trade. Four words remove the
              reading, and they cost one line in a panel that is otherwise two
              or three. */}
          <span className="mb-1 block border-b border-line pb-1 text-[9px] uppercase tracking-[0.08em] text-muted">
            Where the tax goes
          </span>
          {taxSplitRows(split).map((r) => (
            <span key={r.label} className="flex justify-between gap-3 text-[10px] leading-[1.7]">
              <span className="font-normal text-muted">{r.label}</span>
              <span className="tabular-nums text-bone">{r.value}</span>
            </span>
          ))}
        </span>
      )}
    </span>
  );
}

function TokenCard({
  token,
  age,
  figures,
}: {
  token: BoardEntry;
  age: string | null;
  /// 24h change, volume, traders and the spark series, or null when the fills
  /// index has nothing for this token yet. NULLABLE ON PURPOSE and every field
  /// is rendered through its own null check: a launch younger than a day has a
  /// market cap and no 24h move, and printing a 0% there would be a claim.
  figures: TokenFigures | null;
}) {
  const {address, name, symbol: ticker, graduated, logo} = token;
  const stage = launchStage(token);
  const bps = token.boardingBps ?? 0;

  // The strip's fill, and the ONE place the card decides how far along a token
  // is. `stage` is what separates "past the bond tick" from "flag latched" -
  // both fill the strip, because both mean the curve is finished.
  const fillPct = stage === "bonded" || stage === "bondable" ? 100 : bps / 100;

  // The words, for a screen reader only. The strip is a coloured bar with no
  // text, so without this the whole state is conveyed by pixel width - which is
  // nothing at all to somebody listening to the page. Taken from boardingLabel
  // rather than from rounding the percentage: 99.6 rounds to 100 and then reads
  // as done on a token whose flag is still false, the state $ARCASH was in while
  // the Portal's own bondable() said no.
  //
  // 🔴 "unknown" IS ITS OWN BRANCH, and leaving it out is how this card
  // announced "Boarding, 0%" for a token with no bonding curve at all:
  // `boardingBps` is null rather than zero there, and a progress reading of any
  // kind is a claim about an event that cannot happen. The table beside it
  // already prints a dash for this; the card now says the same in words.
  //
  // 🔴 IT USED TO SAY "the v4 hooked line does not bond: there is no bond
  // tick", AND THAT IS FALSE. Portals #4, #5 and #6 record a milestone per
  // launch and their hooks latch the flag on the swap that crosses it, so those
  // rows do reach "bonded". What no hooked launch has is a `bond()` for anyone
  // to send, which is why "bondable" is still not a state on that line.
  const spoken =
    stage === "bonded"
      ? "Left the curve"
      : stage === "bondable"
        ? "Ready to bond"
        : stage === "unknown"
          ? "No bonding curve"
          : stage === "curve"
            ? `On the curve, ${boardingLabel(bps).spoken} to the milestone`
            : stage === "curve-complete"
              ? "Past the milestone"
          : `Boarding, ${boardingLabel(bps).spoken}`;

  return (
    // The whole card is one link, per the design system: a board of cards that
    // cannot be opened is not a board. The link wraps rather than overlays, so
    // there is a single tab stop and the accessible name is the card's own text.
    <Link
      href={`/token/${address}`}
      className="block rounded-card focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
    >
      {/* No padding: the art bleeds to the card's own corners, and the padding
          moves to the block beneath it. A padded card with an inset picture
          reads as a photograph pinned to a page; a full-bleed one reads as the
          thing itself.

          🔴 AND NO `overflow-hidden`, WHICH IS WHAT USED TO DELIVER THAT BLEED.
          It also clipped every absolutely positioned descendant at the card's
          box, so the tax tooltip - which opens upward out of the money row - was
          sliced off mid-word. The art now rounds its own top corners instead, so
          the bleed survives and nothing above it is cut. Anything added here
          that must be clipped should clip itself, the way the art does. */}
      <article
        className={[
          "relative rounded-card bg-card transition-colors duration-[120ms]",
          // 🔴 ELEVATION, NOT A COLOUR CHANGE, AND IT IS ON HOVER TOO. The
          // card sat flat on the page and its only separation was a hairline.
          // A contact shadow plus an ambient one lifts it without touching a
          // single token, so it costs nothing in contrast terms - the border
          // still does the structural work the theme was built around, and
          // this is the depth on top of it.
          //
          // `--elev` is theme-aware. A shadow is a relationship with its
          // ground, not a value: the dark alphas on a near-white page read as
          // a grey smudge, and the light ones on near-black are simply absent.
          "shadow-[var(--elev)] hover:shadow-[var(--elev-hi)]",
          graduated ? "border border-gold" : "border border-line hover:border-gold-lo",
        ].join(" ")}
      >
        <CardArt
          logo={logo}
          ticker={ticker}
          address={address}
          fillPct={fillPct}
          spoken={spoken}
          progressLabel={
            stage === "curve"
              ? `${Math.min(100, Math.round(bps / 100))}% of milestone`
              : stage === "curve-complete"
                ? "Past milestone"
                : null
          }
        />

        <div className="p-4 lg:p-5">
          {/* TICKER LEFT, QUOTE RIGHT. The pair used to be spelled out under
              the ticker as "ARCASH / USDC", which spent a whole line repeating
              the ticker directly beneath itself and left the token's actual
              NAME nowhere on the card - it was in an sr-only span, so only a
              screen reader ever got it.

              Splitting them fixes both. The quote asset becomes a badge in the
              corner, which is also what makes a DIFFERENT quote legible: every
              Argus launch opens against USDC today, so a card whose corner says
              anything else is the one worth noticing, and a reader scanning a
              grid sees that in the same place on every card. */}
          <div className="flex items-start justify-between gap-2">
            <h3 className="flex min-w-0 items-center gap-2 font-display text-[20px] leading-none text-bone">
              <span className="truncate">${ticker}</span>
              {/* THE TAX SITS WITH THE TICKER NOW. It had a labelled block of
                  its own in the stats row, which spent a "Tax" caption and a
                  whole line to carry four characters - and put the rate as far
                  from the token's name as the card allows.

                  Beside the ticker it is read as part of the token's identity,
                  which is what a transfer tax actually is: not a market figure
                  like the cap and price beneath it, but a property of the thing
                  itself. The pill's border is what keeps it from reading as
                  part of the ticker. */}
              <TaxWithSplit
                buyBps={token.buyTaxBps}
                sellBps={token.sellTaxBps}
                split={token.taxSplitBps}
                pill
              />
            </h3>
            {/* THE MARK, NOT THE WORD. "USDC" in 9px caps is four characters a
                reader has to actually read; the coin is recognised without
                being read, which is the whole job of a corner badge that exists
                to be scanned past on every card but one.

                It keeps the symbol as its alt text rather than "", because the
                quote asset is information and not decoration - a screen reader
                gets the same fact a sighted reader gets from the shape.

                🔴 THE LAUNCH'S OWN QUOTE, WHERE THIS WAS A HARDCODED USDC COIN.
                "a card whose corner says anything else is the one worth
                noticing" was written a dozen lines up while the badge could not
                say anything else - it drew /quote/usdc.png for every row on the
                board, so the sentence described an intention rather than the
                component. `token.quoteAsset` comes off the launch record this
                row was already decoded from and costs no read. */}
            <QuoteBadge quote={token.quoteAsset} logo={token.quoteLogo} className="mt-0.5" />
          </div>
          {/* THE NAME, ALWAYS, and "always" is the fix rather than the
              feature. It was hidden when it matched the ticker, on the grounds
              that "ARCASH" under "$ARCASH" says nothing twice - which is true
              of the words and false of the LAYOUT. A card without the line is a
              line shorter, so its market cap, price and tax all sat higher than
              the card beside it and the grid stopped reading as a grid.

              Reserving the space and leaving it empty would fix the alignment
              and leave a hole. Printing the name fixes both, and a token whose
              name really is its ticker is the case where repeating it costs
              nothing. */}
          <p className="mt-1.5 truncate text-[11px] leading-none text-muted">{name || ticker}</p>

          <div className="mt-4 flex flex-wrap gap-x-3 gap-y-2">
            <div className="grow">
              <div className="text-[10px] text-muted">Market Cap</div>
              <div className="mt-1 whitespace-nowrap text-[14px] font-medium tabular-nums text-bone xl:text-[13px]">
                {formatCompactUsd(BigInt(token.marketCapUsdc6))}
              </div>
            </div>
            <div className="grow text-right">
              <div className="text-[10px] text-muted">Price</div>
              <div className="mt-1 whitespace-nowrap text-[14px] font-medium tabular-nums xl:text-[13px]">
                {formatTokenPrice(token.priceUsdc6X18)}
              </div>
            </div>
          </div>

          {/* 🔴 A SEPARATE ROW, NOT MORE COLUMNS IN THE MONEY ROW ABOVE, AND
              THAT IS THE WHOLE REASON THIS IS SHAPED LIKE THIS. The money row
              is a 50/50 split whose track is about (column - 53) / 2, and
              BoardControls.tsx:390-470 measured it as safe to a 13-character
              price and NOT to 14 - where the floors are the NARROW tiers, 640
              going to -8.7 and 1-up at 320 to -0.7. Adding a third or fourth
              figure beside the price re-creates exactly the production defect
              that file records, where the two values painted as the single
              string "$130.4K$0.0001303".

              These three are safe where a price is not, because they are short
              and BOUNDED: a percentage, a compact dollar figure and a count.
              Three across a 1-up card at 320 gives each about 89px against the
              ~52px "+42.24%" costs at 14px.

              EVERY ONE IS NULL-CHECKED SEPARATELY. They come from the fills
              index and a token can have volume with no 24h move, so a shared
              guard would blank a figure that exists. An em dash says "not
              known"; a zero would say "measured, and it was zero". */}
          {figures ? (
            <div className="mt-3 flex items-end gap-x-2">
              <div className="min-w-0 grow">
                <div className="text-[10px] text-muted">24h</div>
                <div className="mt-1 truncate text-[13px] font-medium tabular-nums">
                  {figures.change24hPct == null ? (
                    <span className="text-hint">&#8212;</span>
                  ) : (
                    <span className={figures.change24hPct >= 0 ? "text-gain" : "text-loss"}>
                      {figures.change24hPct >= 0 ? "+" : "-"}
                      {Math.abs(figures.change24hPct).toFixed(2)}%
                    </span>
                  )}
                </div>
              </div>
              <div className="min-w-0 grow text-center">
                <div className="text-[10px] text-muted">Volume</div>
                <div className="mt-1 truncate text-[13px] font-medium tabular-nums text-bone">
                  {figures.volume24hUsdc6 == null ? (
                    <span className="text-hint">&#8212;</span>
                  ) : (
                    formatCompactUsd(BigInt(figures.volume24hUsdc6))
                  )}
                </div>
              </div>
              {/* "Traders", NEVER "holders". They are different numbers and only
                  one of them is cheap: this is how many wallets have ever
                  swapped this token, folded from the fills index for free. A
                  holder count needs a Transfer walk plus a live balanceOf per
                  candidate, which is one log walk per card. */}
              <div className="min-w-0 grow text-right">
                <div className="text-[10px] text-muted">Traders</div>
                <div className="mt-1 truncate text-[13px] font-medium tabular-nums text-muted">
                  {figures.traders == null ? (
                    <span className="text-hint">&#8212;</span>
                  ) : (
                    figures.traders
                  )}
                </div>
              </div>
            </div>
          ) : null}

          {/* FULL WIDTH, AND THAT IS A MEASUREMENT RATHER THAN A LOOK. The list
              row puts the 64px spark inline beside the percentage, which does
              not fit here: 64 + an 8px gap + the ~52px of "+42.24%" is 124px
              against a track of about 121px at a 320px viewport. Stretched
              across the card it has no width risk at all, and it reads better -
              a full-width line is a shape, a 64px stub beside a number is
              punctuation.

              `preserveAspectRatio="none"` was already on the component, and
              `vectorEffect="non-scaling-stroke"` keeps the stroke at 1.25px
              however far it stretches. */}
          {/* 🔴 THE BOX IS ALWAYS THERE; ONLY THE LINE INSIDE IT IS
              CONDITIONAL, which is the fix the age row below already carries and
              it is here for the same reason. The spark was rendered or not
              rendered at all, so a token with no 24h series lost the 8px margin
              and the 16px box it occupies - 24px of height every card beside it
              still spends - and the row stopped lining up. $CFA is the live
              case: it prints a dash for 24h, a volume and a traders count, and
              then ends 24px early, so it does not read as a token nobody traded
              today, it reads as a broken card.

              THE HEIGHT HAS TO LIVE HERE AND NOT IN THE COMPONENT. Spark returns
              null under two points on purpose - its own "NULL RATHER THAN A FLAT
              LINE" note - so rendering <Spark> unconditionally still emits
              nothing. Making the component hold its own box instead would change
              the other caller: TokenListRow puts it inline beside the percentage
              in a table cell, where a 64x16 hole where a line should be is
              wrong. One renderer, two callers, and only one of them wants the
              space reserved.

              THE WRAPPER ALSO COVERS A PATH THE CONDITION NEVER DID.
              `figures.spark24h` is a truthiness test and `[]` is truthy, so an
              empty or one-point series passed it and Spark then returned null
              anyway - a third way to lose the 24px that no tightening of this
              condition catches. A box that owns the height covers all of them.

              `h-4` rather than the age row's `&nbsp;`, and the difference is
              real: an empty <p> at auto height collapses to zero, while a block
              with an explicit height does not self-collapse and needs no filler
              character. 16px is what the line already drew at, because `h-4`
              overrides the svg's intrinsic height of 20. Nothing paints into the
              box - no border, no background - so an empty one is invisible in
              both themes rather than a hole. NO WIDTH CHANGES: the wrapper is a
              plain block at the card's own width, which is what `w-full` on the
              svg already resolved to, and the money row above is untouched. */}
          <div className="mt-2 h-4">
            {figures?.spark24h && figures.change24hPct != null ? (
              <Spark
                points={figures.spark24h}
                up={figures.change24hPct >= 0}
                className="h-full w-full"
              />
            ) : null}
          </div>

          {/* THE AGE, in the corner it was asked for. It rode on the Tax row
              until the tax moved up beside the ticker; on its own line it is
              the last thing on the card, which is the right weight for the
              least important thing on it. */}
          {/* 🔴 THE ROW IS ALWAYS THERE; ONLY ITS TEXT IS CONDITIONAL. It
              used to be omitted entirely when the age was unknown, which made
              that card SHORTER than every other card in the row - so a token
              whose launch block could not be read did not look undated, it
              looked like a broken layout. That is exactly what happened when the
              hooked line's `TokenCreated` topic was not in the filter: one card
              in three lost its last line and the grid stopped lining up.

              An empty paragraph holds the same height, so an unreadable date
              costs a missing figure and nothing else. `&nbsp;` rather than "" -
              an empty text node collapses to zero height. */}
          <p
            className="mt-3 text-right text-[10px] tabular-nums leading-none text-muted"
            aria-hidden={age ? undefined : true}
          >
            {age ?? " "}
          </p>

          {/* WHY THIS IS ON THE CARD AT ALL. The board can be ordered by last
              buy and opens that way; a sort whose value appears nowhere is a
              claim the reader cannot check. So the figure the order is made of
              is printed on the thing being ordered.

              The age is measured against the head block's own timestamp at
              render and does not tick; the page is a snapshot and this is that
              snapshot's reading. Nothing here is finer than a minute, so it does
              not pretend otherwise. */}
        </div>
      </article>
    </Link>
  );
}

/// The same token as one row, for the list view.
///
/// SERVER-RENDERED AND PASSED ACROSS, exactly like the card above and for the
/// same two reasons: a render prop cannot cross into a client component, and a
/// rendered element can. It also keeps both drawings of a token reading the same
/// `BoardEntry` through the same formatters, so the card and the row cannot
/// end up disagreeing about what a market cap or a price is.
///
/// The WHOLE ROW is not a link. A <tr> is not a valid link target and wrapping
/// one in an <a> is invalid markup that browsers repair unpredictably, so the
/// anchor sits in the token cell where the name is, which is where a reader aims
/// anyway. That is also what components/TokenIndex.tsx does.
function TokenListRow({
  token,
  lastTrade,
  figures,
}: {
  token: BoardEntry;
  /// Null when the walk failed, in which case the header omits the column too
  /// and the row must omit the cell to match - a <td> with no <th> over it puts
  /// every later cell under the wrong heading for a screen reader.
  lastTrade: string | null;
  /// What the fills index knows about this token, or null when the index has
  /// never seen it or could not be read. Three states, and they must not render
  /// alike: see the cells below.
  figures: TokenFigures | null;
}) {
  const stage = launchStage(token);
  return (
    <tr className="border-b border-line/60 last:border-0 hover:bg-[color-mix(in_srgb,var(--surface-2)_60%,transparent)]">
      <td className="px-4 py-3">
        <Link
          href={`/token/${token.address}`}
          className="group flex min-w-[240px] items-center gap-3 hover:text-gold-hi
            focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
        >
          <TokenAvatar src={token.logo} symbol={token.symbol} size={28} address={token.address} />
          <span className="min-w-0">
            <span className="block truncate font-display text-[15px] leading-none text-bone group-hover:text-gold-hi">
              ${token.symbol}
            </span>
            <span className="mt-1 block truncate text-[12px] leading-none text-muted">
              {token.name}
            </span>
          </span>
          {token.graduated && (
            // The seal overhangs a corner and needs clearance no table cell has;
            // in a row the same fact is a word, and a word is what the card's
            // own sr-only text was saying underneath the seal anyway.
            // 🔴 LAUREL, NOT VIOLET, and the word is the reason. A laurel
            // wreath IS what graduated means, it is drawn on every banner in
            // the brand art, and violet in that art is the eye rather than the
            // prize. Violet marks what you can DO on this page; this is the one
            // thing on a row that has already been done.
            <span className="shrink-0 rounded-[4px] border border-laurel/60 px-1.5 py-0.5 text-[10px] uppercase tracking-[0.08em] text-laurel">
              Graduated
            </span>
          )}
          {/* THE QUOTE, AND ONLY WHEN IT IS NOT THE DEFAULT.
              The card wears the quote in its corner on every row, because a
              corner is a fixed place a reader's eye returns to across a grid
              and an absent badge there would leave a hole. A table has no
              corner: the cells are the columns, and a quote is not one of them.

              So the row states the quote the way it states graduation, a few
              lines up - the same fact, rendered as this view renders facts,
              and present only when there is something to say. That comment
              puts it as "in a row the same fact is a word", and the reasoning
              carries over exactly.

              🔴 WHAT "THE TWO VIEWS AGREE" MEANS HERE, because the tempting
              reading is wrong. It does NOT mean both views draw the same
              furniture: it means neither can state something the other
              contradicts, and neither can go quiet about a non-default quote.
              A row printing "USDC" on all 195 of today's rows would be a
              column of identical pills carrying no information, and it would
              change what the list looks like today for a feature that has
              nothing to show yet. The mark itself is <QuoteBadge/>, shared with
              the card, so the coin and the fallback disc cannot drift; only
              whether it appears, and the word beside it, are this view's.

              `isUsdcQuote` rather than a comparison written here. lib/board.ts
              and the token page's listing gate already ask that question and
              there is one function that answers it. */}
          {!isUsdcQuote(token.quoteAsset) && (
            <span
              className={[
                "inline-flex shrink-0 items-center gap-1.5 rounded-[4px] border border-line px-1.5 py-0.5",
                "text-[10px] tracking-[0.08em] text-muted",
                // 🔴 `uppercase` ONLY WHEN THE LABEL IS A SYMBOL, and this was
                // caught by looking at the rendered pill rather than by
                // reading the class list. The label for an unregistered quote
                // is its ADDRESS, and the label treatment every other pill on
                // this row uses turned "0x6A3b...1e02" into "0X6A3B...1E02" -
                // a capital X in a hex prefix that is written lowercase
                // everywhere else on the site, on the one row where a reader
                // has nothing but that string to go on. A symbol wants the
                // treatment; an address must be reproduced as it is.
                //
                // `quoteLabelIsSymbol` rather than `knownQuote(...) !== null`,
                // which is the same boolean and a different question. See its
                // note: the registry decides what is admitted, not how text is
                // cased, and this page should not have to know the first to
                // answer the second.
                quoteLabelIsSymbol(token.quoteAsset) ? "uppercase" : "normal-case",
              ].join(" ")}
            >
              <QuoteBadge quote={token.quoteAsset} logo={token.quoteLogo} />
              {/* The badge already carries the label as its alt text, so the
                  word beside it would be read out twice. Sighted readers get
                  both; a screen reader gets the badge's, once. */}
              <span aria-hidden="true">{quoteName(token.quoteAsset)}</span>
            </span>
          )}
        </Link>
      </td>
      <td className="whitespace-nowrap px-2 py-3 text-right tabular-nums text-bone">
        {formatCompactUsd(BigInt(token.marketCapUsdc6))}
      </td>

      {/* 🔴 THREE STATES AND THEY MUST NOT RENDER ALIKE. A token the index has
          never walked is not a token that did not move; a store we could not
          reach is neither. `figures === null` is "not indexed", a null figure
          inside a present row is "no trades in the window", and a real 0 is a
          real 0. An em dash for the first, a plain zero for the second.

          Direction carries a SIGN as well as a colour, which is WCAG 1.4.1 at
          Level A: colour may never be the only thing saying which way a number
          went. It is also why the tape prints the word BUY beside its arrow. */}
      {/* 🔴 THE LINE AND THE FIGURE SHARE A CELL because they are one fact.
          `pairedMove` in lib/board/figures.ts guarantees they are null together
          or present together, so a row can never show a shape with no number
          beside it, and the shape is `aria-hidden` precisely because the number
          is what a screen reader should read. That pairing is not free: the two
          functions disagree on a fills series, and a launch younger than a day
          had a 13 point line drawn next to a dash before it was gated. */}
      <td className="whitespace-nowrap px-2 py-3 text-right tabular-nums">
        {figures?.change24hPct == null ? (
          <span className="text-hint">&#8212;</span>
        ) : (
          <span className="inline-flex items-center justify-end gap-2">
            <Spark points={figures.spark24h} up={figures.change24hPct >= 0} />
            <span className={figures.change24hPct >= 0 ? "text-gain" : "text-loss"}>
              {figures.change24hPct >= 0 ? "+" : "-"}
              {Math.abs(figures.change24hPct).toFixed(2)}%
            </span>
          </span>
        )}
      </td>
      <td className="whitespace-nowrap px-2 py-3 text-right tabular-nums text-bone">
        {figures?.volume24hUsdc6 == null ? (
          <span className="text-hint">&#8212;</span>
        ) : (
          formatCompactUsd(BigInt(figures.volume24hUsdc6))
        )}
      </td>
      <td className="whitespace-nowrap px-2 py-3 text-right tabular-nums text-muted">
        {figures?.traders == null ? <span className="text-hint">&#8212;</span> : figures.traders}
      </td>

      <td className="whitespace-nowrap px-2 py-3 text-right tabular-nums text-bone">
        {formatTokenPrice(token.priceUsdc6X18)}
      </td>
      {/* A DASH, not "0%", when the tax could not be read. The two mean
          opposite things to somebody deciding whether to buy, and a table is
          exactly where a reader scans a column expecting every cell to be the
          same kind of claim. */}
      {/* SAME COMPONENT AS THE CARD. The two used to format this cell
          separately and had already drifted once - the card said "1% buy / 1%
          sell" while this said "1% / 1%" - and only one of them was ever going
          to gain the breakdown. */}
      <td className="relative whitespace-nowrap px-4 py-3 text-right tabular-nums text-muted">
        <TaxWithSplit
          buyBps={token.buyTaxBps}
          sellBps={token.sellTaxBps}
          split={token.taxSplitBps}
          align="right"
        />
      </td>
      <td className="whitespace-nowrap px-2 py-3 text-right tabular-nums text-muted">
        {/* 🔴 THE EYE IS REINFORCEMENT AND THE WORDS ARE THE ANSWER. Argus is
            the hundred-eyed watchman and until now the lore stopped at the
            logo, so the mark earns its place here: an eye opening as a launch
            travels its curve. It sits BESIDE the text rather than replacing it,
            which is WCAG 1.4.1 at Level A - a shape and a colour may never be
            the only thing carrying a state. It also respects all six stages
            rather than a percentage, which is the part a naive version gets
            wrong: `curve-complete` and `bondable` both sit at 10,000bps, and a
            fully open eye on both would promise a bond transaction that does
            not exist on the v4 line. See components/EyeProgress.tsx. */}
        <span className="inline-flex items-center justify-end gap-2">
          <EyeProgress stage={stage} boardingBps={token.boardingBps} size={20} />
          <span>
        {/* The column holds three kinds of value, which is why its header says
            "Curve" rather than "Boarding": a percentage while the token is
            travelling, and a state once it is not. A token past the bond tick
            with the flag unlatched used to print "100%" here, the same lie the
            card was telling. A launch that recorded no bond tick gets a dash,
            which is this table's mark for "not readable" and never for zero. */}
        {stage === "bonded"
          ? "Left the curve"
          : stage === "bondable"
            ? "Ready to bond"
            : stage === "curve"
              ? `${Math.min(100, Math.round((token.boardingBps ?? 0) / 100))}%`
              : stage === "curve-complete"
                ? "Past milestone"
            : stage === "unknown"
              ? // 🔴 NOT A DASH. This column's dash is its mark for "not
                // readable", and that is the wrong claim here: this launch has
                // no progress to read rather than progress we failed to read.
                // The card beside this says "No bonding curve"; they must agree.
                //
                // 🔴 IT USED TO SAY THIS OF THE WHOLE v4 HOOKED LINE, AND THAT
                // IS FALSE TWICE OVER NOW. Portals #4, #5 and #6 record a
                // milestone and their hooks latch a flag, so those rows reach
                // this column as a percentage or as "Left the curve"; and a
                // first-Portal row gets a percentage too, measured against a
                // product number by `curveProgressBps`. What lands here is a
                // launch with no readable progress of any kind.
                "No curve"
              : `${Math.min(100, Math.round((token.boardingBps ?? 0) / 100))}%`}
          </span>
        </span>
      </td>
      {lastTrade !== null && (
        <td className="whitespace-nowrap px-4 py-3 text-right text-muted">{lastTrade}</td>
      )}
    </tr>
  );
}

/// Read from chain, plus the three figures the fills index already folded.
///
/// The "no 24h change, no 24h volume" note that stood here was true of the
/// CHAIN and is no longer true of this page: `boardFigures` has already read
/// them from the index a few lines above, to render the cells. Passing the
/// values as well as the cells costs nothing and is what lets the column
/// headers sort - a header that prints a number it cannot order by is the
/// oldest complaint about this board. A launch time is still not available.
/// `order` is the row's position in the board's own newest-first walk of the
/// Portal's append-only launch array, so it is launch order and it costs
/// nothing. `lastTradeBlock` is the one field here that cost a round trip; it is
/// null both when the token had no buy in the lookback and when the walk failed,
/// and the two are told apart by `lastTradeKnown` on the component rather than by
/// this value, because a per-row null cannot carry that distinction.
const toRow = (
  t: BoardEntry,
  i: number,
  buys: LastTrades | null,
  f: TokenFigures | null,
): BoardRow => ({
  address: t.address,
  /// Carried so the board can be SEARCHED. Both are already read for the cards.
  symbol: t.symbol,
  name: t.name,
  marketCapUsdc6: t.marketCapUsdc6,
  boardingBps: t.boardingBps ?? 0,
  graduated: t.graduated,
  order: i,
  lastTradeBlock: buys?.byVenue.get(venueKey(t))?.block ?? null,
  // Null here is "not indexed", never zero, and BoardControls sorts it to the
  // end in both directions rather than ranking it as the smallest value.
  change24hPct: f?.change24hPct ?? null,
  volume24hUsdc6: f?.volume24hUsdc6 ?? null,
  traders: f?.traders ?? null,
});

/// The board had no metadata of its own, so its tab read plainly "Argus" while
/// every other page named itself. It is the page people keep open.
///
/// ABSOLUTE, and it has to be. The root layout's `%s - Argus` template does not
/// apply to metadata declared in its OWN route segment, and app/page.tsx is that
/// segment - so `title: "Board"` here rendered a tab reading exactly "Board",
/// while /docs and /stats picked the template up correctly as child segments.
/// Caught on the deployed page, not in the build: nothing type-checks a title.
export const metadata = {title: {absolute: "Explore - Argus"}};

export default async function BoardPage() {
  // Read the Portal, do not invent. This page used to serve ten hardcoded
  // tokens with market caps, 24h changes and GRADUATED seals, and no disclosure
  // anywhere in the SERVED HTML: the "PLACEHOLDER DATA" note was a source
  // comment, which a visitor never sees. Every card linked to a token page that
  // answered "not an Argus launch", so the site contradicted itself in one click.
  // 🔴 UNCAPPED, AND THE BOARD IS THE PAGE THAT OPTS OUT OF ITS OWN CAP.
  // `readBoard()` takes the newest MAX_ROWS rows, which lib/board.ts defends as
  // "fine for a board, where a visitor is looking at what is happening now".
  // That premise was false here. Rows are chosen newest-Portal-first and
  // newest-index-first, so what the cap drops is the OLDEST launches - and the
  // oldest launches on this pad are its graduated ones. At 63 launches it
  // dropped four rows (CURVE, JOAN, ARCASH, ARGUS), taking two of the three
  // graduated tokens and $1.8M of market cap off the board. The token pages
  // kept rendering the whole time, because a token page looks ONE address up
  // and never builds a list, which is what made it look like v3 support had
  // been removed when nothing had been removed at all.
  //
  // MAX_ROWS IS NOT RAISED, and that is deliberate: lib/board.ts is right that
  // a bigger number is the same silent loss with a later date on it. The cap
  // stays the default for the callers it was written for. This one call states
  // that it needs the whole set, the way /stats and profiles already do.
  //
  // IT ALSO CATCHES AND `readBoard` DOES NOT. A late-phase rejection arrives
  // here as `board === null` and renders the "could not reach the chain"
  // notice below, rather than throwing out of the page.
  const board = await readAllLaunches();
  const entries = board?.entries ?? [];
  // Portals that could not be asked. A short board is honest only while it says
  // it is short, so this crosses into the render rather than being logged: a
  // board silently missing a Portal's launches is the exact shape of the keeper
  // that pointed at a retired pad and did nothing without erroring.
  const unreadable = board?.unreadable ?? [];
  // 🔴 HOW MANY LAUNCHES THERE ACTUALLY ARE, WHICH IS NOT `entries.length`.
  // The list below drops any launch it cannot price, so the hero's counters
  // were folded over a set that is already short. `reported` is the sum of
  // every readable Portal's own `tokenCount`, already read in the board's first
  // multicall; `omitted` is what the row list lost to a failed read, and can no
  // longer be the row cap now that this page reads uncapped; `unpriced` is the
  // launches that are real and simply have no dollars to contribute. See
  // lib/board.ts.
  const reported = board?.reported ?? 0;
  const omitted = board?.omitted ?? 0;
  const unpricedCount = board?.unpriced.length ?? 0;
  // A sum over the rows is short by every launch that never became one, and a
  // short sum looks exactly like a correct one. The unpriced launches are not
  // in this: they have no price to add, which is a sentence the hint says
  // rather than a failure that nulls the figure.
  const capShort = unreadable.length > 0 || omitted > 0;
  const unpricedNote =
    unpricedCount === 0
      ? ""
      : ` Leaves out ${unpricedCount} launch${unpricedCount === 1 ? "" : "es"} with no USD price here.`;

  // AFTER the board, not beside it, because it needs the board's pools to ask
  // about. It is the only read on this page that is not a contract call: one
  // `eth_getBlockByNumber` for head plus one `eth_getLogs` in the ordinary case,
  // three at the very worst, whatever the launch count - see lib/lastTrade.ts
  // for why that ceiling is where it is. Null means the walk failed, which is a
  // different fact from "nothing has been bought" and is carried as such all the
  // way to the control that would otherwise silently reorder.
  //
  // 🔴 IT IS HANDED THE BOARD'S OWN QUOTE PRICES, AND IT CANNOT WORK WITHOUT
  // THEM. A Swap log's quote leg is denominated in whatever the launch trades
  // against - 6dp USDC on all but five of the pad's launches, 18dp ARGUS on
  // those - so both the tape's dollar figures and the four-dollar floor that
  // decides "last traded" are compositions rather than reads. `board.quotes` is
  // the map `readBoard` already built to price the rows; passing it costs
  // nothing and is what keeps one price path. An empty map is the honest
  // consequence of a board that could not be read at all: nothing is priced, so
  // the walk asks about nothing.
  const buys =
    entries.length > 0
      ? await readLastTrades(entries, board?.quotes ?? new Map())
      : null;
  // `bare` for the table, where a `<th>` already says "Last trade" over every
  // row. The card keeps the full sentence: it has no header to lean on.
  const tradeText = (t: BoardEntry, bare = false): string | null =>
    buys === null ? null : lastTradeLabel(buys.byVenue.get(venueKey(t)), buys, bare);

  // Creation dates, for the age in each card's corner. Beside the last-trade
  // walk rather than inside it: different event, different contract, and this
  // one is answered from a process-level cache after the first render. A token
  // it could not date renders no age at all - see lib/launchDates.ts.
  const created = entries.length > 0 ? await readLaunchDates() : new Map();

  // 🔴 IN PARALLEL, NOT IN SERIES. The fills index answers 24h change, volume
  // and the traders count for the whole board, but PostgREST caps a response at
  // 1,000 rows and the table holds more, so it pages: six round trips, ~1.1s.
  // Awaited on its own line that is 1.1s of TTFB nobody asked for; awaited
  // beside the walks above it is free. It never throws, so there is nothing to
  // catch: an unreachable store comes back as `ok: false` with a reason.
  const figures = entries.length > 0 ? await boardFigures(entries.map((e) => e.address)) : null;
  const nowSec = Math.floor(Date.now() / 1000);
  const ageOf = (t: BoardEntry) => launchAge(created.get(t.address.toLowerCase()), nowSec);

  const live = entries.map((t, i) =>
    toRow(t, i, buys, figures?.ok ? (figures.byToken[t.address.toLowerCase()] ?? null) : null)
  );
  // 🔴 FREE, AND ONLY BECAUSE IT READS WHAT `boardFigures` JUST READ. The crown
  // is now the newest token past $30,000, which needs one fact per launch that
  // the chain cannot cheaply answer: when it FIRST crossed. That lives in
  // `argus_fills`, which the line above has already paged in full, and
  // `readBoardIndex` normalises the token list the same way so React's `cache`
  // returns the same read rather than making six more round trips. Awaited after
  // rather than beside it for that reason: the memo is already warm.
  //
  // Never throws: an unreachable index comes back `ok: false`, and `pickKing`
  // turns that into the card's "we cannot say" state rather than into a 500 on
  // the front page.
  const crossings = entries.length > 0 ? await boardCrossings(entries) : null;
  const king = pickKing(entries, crossings?.ok ? crossings.crossings : null);
  // The one honest caveat the crown has. A keeper that stopped cannot have seen
  // a crossing newer than its last walked block, so a stale index means the
  // crown may already have moved and this page would not know. Only rendered
  // when it IS stale; a current index says nothing, because there is nothing to
  // say.
  const kingIndexRan = (() => {
    if (!crossings?.ok || crossings.health.state !== "stale" || crossings.asOf === null) return null;
    const ranMs = Date.parse(crossings.asOf);
    return Number.isFinite(ranMs) ? agoLabel(Math.floor(ranMs / 1_000), nowSec) : null;
  })();
  // The hero's bonding pair, folded by the one function /stats folds it with.
  // Pure and free: a loop over rows this page already holds, and no read.
  const graduation = graduationFrom(entries);
  return (
    <main className="mx-auto max-w-[1180px] px-4 sm:px-10">
      <section className="pt-3">
        {/* Sized from the artwork rather than picked. hero-ark-wide.png is the
            full painting at 1888x833, so object-cover scales it to the content
            width and the box height decides how much of the canvas is on show.

            The artwork is now a 2.27:1 banner rather than the 1024 square it
            was, which means the crop throws away far less: at the lg band this
            keeps roughly the middle 55% of the height instead of a quarter of a
            square. The composition already IS the band, so the framing below
            aims rather than rescues.

            It steps 180/215/255 rather than using an aspect ratio, so the board
            itself stays above the fold. A hero that fills the screen makes a
            launchpad look like a brochure. */}
        {/* 🔴 THE GRADIENT HERO IS GONE, AND THE ARGUMENT IS OBSERVATIONAL
            RATHER THAN AESTHETIC. Neither category leader has a hero at all:
            DexScreener puts a ten-column header and 200 rows at the top of the
            viewport, Hyperliquid puts the order book there. In a market the
            data IS the hero, and a centred gradient headline signals a
            marketing site with a token list somewhere below it.

            It also cost the fold. Measured before removal: nav 111, hero 320,
            Featured 283, controls 53, so the first row of the product began
            around 767px of a 1135px screen. On a 386px phone the same stack ran
            to ~780px, a full screen and then some, and King of the Hill was
            hidden entirely below 1024px, so the one live thing on the page was
            absent on the tier most of the traffic uses.

            The tagline survives as one line above the module rather than as a
            band of its own. It is a good line; it was not worth 320px. */}
        {/* 🔴 THE ARTWORK IS BACK AND THE GRADIENT IS NOT. Those were removed in
            one commit and only one of them was the template tell. What signalled
            "marketing site" was a violet-to-transparent wash behind a centred
            headline, which every launchpad has. The plates are painted for this
            product and nothing else has them.

            WHAT THE BAND LOOKED LIKE WITHOUT THEM, in the owner's words: "doesn't
            look aligned... there's a gap in the middle idk looks off", with an
            arrow drawn at the empty space between the headline and the crown
            card. That gap is what a two-column flex row looks like when the
            columns do not fill it, and no amount of spacing tuning fixes it,
            because the problem is that nothing is there.

            CONTENT-HEIGHT, NOT THE OLD FIXED 180/215/255 STEPS. The stats strip
            and King of the Hill live in this band now and did not when those
            numbers were chosen: at 320px the crown card alone is 260x162, and a
            fixed height either clips it or reopens the hole. The plate stretches
            to whatever the content is.

            `isolate` IS LOAD-BEARING, NOT TIDINESS. The grain below blends with
            `mix-blend-overlay`, and with no stacking context of its own that
            blend reaches past the band into `body::before`, which is the fixed
            page artwork. Without it the grain reads the page backdrop rather
            than the plate it is meant to sit on.

            NO backdrop-blur and NO gradient wash. The crown card dropped its
            blur in the same commit that dropped the plate and it is not coming
            back with it: at 2px it was compositing cost for an effect below the
            threshold where frosting reads as a material. */}
        <div className="relative isolate overflow-hidden rounded-[12px] border border-line px-4 py-5 sm:px-6">
          {/* A CSS background rather than next/image, and the reason is the
              SECOND PLATE. There are two heroes, one built for a dark ground and
              one for a light one, and two <Image> tags toggled by CSS would
              DOWNLOAD BOTH - roughly 900KB to show 400KB of it. A
              background-image resolves `--hero-art` and fetches only the plate
              the current theme names. What that costs is next/image's srcset and
              format negotiation, which this element barely used: it is a fixed
              decorative banner with no alt text, rendered at one size inside a
              1180px column. */}
          <div
            aria-hidden="true"
            className="absolute inset-0 -z-10 bg-[image:var(--hero-art)] bg-cover bg-center bg-no-repeat"
          />
          {/* 🔴 EVERY OPACITY HERE IS A MULTIPLE OF FIVE, AND THAT IS A HARD
              CONSTRAINT RATHER THAN A STYLE. This shipped as `via-page/78` and
              `sm:via-page/72`, and Tailwind DID NOT GENERATE EITHER CLASS: its
              opacity scale is 0-100 in fives, `page` is a custom colour, and an
              off-scale value produces no rule at all.

              IT DOES NOT FAIL LOUDLY, IT FAILS AS A DIFFERENT GRADIENT. The
              `from-*` rule sets `--tw-gradient-stops` to the TWO-stop form, and
              with no `via-*` rule to overwrite it the middle stop simply never
              exists - so this painted a straight two-stop ramp, lightest exactly
              where the stats strip sits. Verified in the DEPLOYED stylesheet:
              `.from-page\/95`, `.to-page\/45` and `.via-45\%` are all present
              and `.via-page\/78` is absent.

              A dev server renders it correctly, so this is invisible without
              building - which is how it reached production.

              THE SCRIM, AND IT IS WHAT KEEPS THE HEADLINE LEGIBLE OVER ART.
              Vertical on narrow screens, where the headline sits over the middle
              of the plate, and horizontal from `sm` up, where it sits left and
              the crown card sits right over the flatter end. */}
          <div
            aria-hidden="true"
            className="absolute inset-0 -z-10 bg-gradient-to-t from-page/95 via-page/80 via-45% to-page/45
              sm:bg-gradient-to-r sm:from-page/95 sm:via-page/70 sm:via-50% sm:to-page/30"
          />
          {/* Monochrome grain, so the plate reads as canvas rather than screen. */}
          <div
            aria-hidden="true"
            className="absolute inset-0 -z-10 opacity-[0.04] mix-blend-overlay"
            style={{backgroundImage: HERO_GRAIN}}
          />
          <div className="flex flex-col gap-4 lg:flex-row lg:items-stretch">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] uppercase tracking-[0.14em] text-muted">A place for your next idea</p>
            <h1 className="mt-2 font-display text-[26px] leading-[1.05] tracking-[-0.01em] text-cream sm:text-[32px]">
              Every idea gets a seat.
            </h1>
            {/* 🔴 THE NUMBERS WERE ALREADY COMPUTED AND NOBODY SAW THEM.
                `readPadStats` folds launch count, graduated count and total
                market cap out of the same board read, which this page has
                already awaited, so these three cost nothing at all. Volume is
                deliberately NOT here: it is the one figure in that module that
                needs a log walk from PAD_GENESIS, ~61 pages cold and growing 19
                a day, on a page LiveRefresh re-renders every 20 seconds. */}
            <dl className="mt-5 flex flex-wrap gap-x-8 gap-y-3">
              {[
                // 🔴 THE PORTALS' OWN COUNT, NOT THE LENGTH OF THE LIST BELOW.
                // This was `entries.length`, which is the priced row list: it
                // read one short of the truth already, because a launch quoted
                // in ARGUS has no row here, and it went on to lose four real
                // launches the day the pad passed MAX_ROWS, which is the bug
                // the read above is now uncapped for. /stats counts the same
                // thing off the same
                // field, so the two pages cannot print different totals for one
                // pad - which is the failure lib/pages.test.ts already guards
                // for the graduation figure one line down.
                //
                // A DASH when a Portal could not be asked: the sum is then
                // missing that Portal's launches by an amount nothing knows.
                [
                  "Launched",
                  unreadable.length > 0 ? "-" : String(reported),
                  "Every launch every Portal reports, including any this board has no price for.",
                ],
                // 🔴 THE SAME FOLD /stats USES, AND IT WAS AN INLINE FILTER
                // OVER EVERY ROW. `entries.filter(e => e.graduated)` counts
                // launches that could never bond, and on the day the board
                // started reading `bonded()` off each hook it began counting
                // POTATO while /stats still did not: GRADUATED 3 here and
                // GRADUATED 2 there, on one page load. See {graduationFrom}.
                //
                // A DASH, NOT A NUMBER, when the lines could not be told apart.
                // A count that quietly dropped the rows it failed to classify
                // would be smaller than the truth and look exactly like it.
                [
                  "Graduated",
                  graduation.graduated === null ? "-" : String(graduation.graduated),
                  "Launches whose bond flag is latched, among those that could latch at all.",
                ],
                // A DASH RATHER THAN A SHORT SUM, for the same reason the count
                // above stopped being `entries.length`: this is summed over the
                // rows, so a launch the board could not build is a launch this
                // total is quietly missing.
                [
                  "Total cap",
                  capShort
                    ? "-"
                    : formatCompactUsd(entries.reduce((a, e) => a + BigInt(e.marketCapUsdc6), 0n)),
                  "Full supply at each pool's own price." + unpricedNote,
                ],
              ].map(([label, value, hint]) => (
                // The hint rides the same `title` plus `sr-only` pair /stats
                // uses on its cards: a pointer gets it, a screen reader always
                // does, and the hero keeps three numbers rather than three
                // paragraphs.
                <div key={label} title={hint}>
                  <dt className="text-[10px] uppercase tracking-[0.12em] text-muted">{label}</dt>
                  <dd className="mt-1 font-display text-[20px] leading-none tabular-nums text-bone">{value}</dd>
                  <span className="sr-only">{hint}</span>
                </div>
              ))}
            </dl>
          </div>

          {/* 🔴 NO LONGER `lg` ONLY. The crown was wrapped in `hidden lg:flex`
              and the page's own comment admitted the justification had gone
              stale. It is the only alive thing here, so it now leads on every
              width, above the tape, which is the order the owner asked for. */}
          {/* 🔴 NO LONGER GUARDED ON THERE BEING A KING. The card used to be
              dropped entirely when `pickKing` returned null, which is why
              `pickKing` had a fallback that crowned the largest token of all
              time: an absent card was thought to read as broken. Under the
              recency rule the card has a real empty state - the $30,000 bar
              itself, with "First past $30K takes it" - so the hero keeps its
              shape whether or not anything has crossed, and the fallback that
              pinned the crown on $ARGUS forever is gone. */}
          <div className="shrink-0 lg:self-center">
            <KingOfTheHill verdict={king} nowSec={nowSec} indexRan={kingIndexRan} />
          </div>
          </div>
        </div>

      </section>

      {/* Two things cross the boundary here and both are deliberate. The rows
          are STRINGIFIED because bigint cannot be passed to a client component
          and throws at render. The cards are passed ALREADY RENDERED because a
          render prop cannot be passed either, and rendered elements can, which
          keeps the card markup server-side and puts only the filtering on the
          client. */}
      {unreadable.length > 0 && (
        // A PARTIAL board, named as partial. The cards below are real; what is
        // missing is every launch made through the Portals that did not answer,
        // and there is no way from here to know how many that is - which is
        // exactly why the sentence does not guess at a number.
        <p
          role="status"
          className="mt-10 rounded-[8px] border border-line bg-nav px-5 py-4 text-[13px] leading-relaxed text-muted"
        >
          {unreadable.length === 1
            ? "One Portal could not be read just now"
            : `${unreadable.length} Portals could not be read just now`}
          , so any coin launched through {unreadable.length === 1 ? "it" : "them"} is missing from
          the board below. This is a failed read, not an empty pad.
        </p>
      )}
      {/* 🔴 THE "Showing X of Y launches" NOTICE IS GONE, AND IT MUST NOT COME
          BACK IN THAT FORM. It fired on two conditions that read alike and are
          not alike. One is PERMANENT AND NORMAL: a launch quoted in something
          other than USDC has no USD price and never will, so the banner sat
          under the board forever calling an ordinary fact a shortfall. Sixty
          six of sixty seven is not a degraded board, it is the board.
          THE HONEST SIGNAL DID NOT LIVE HERE ANYWAY. What would actually
          mislead is a TOTAL that is quietly short, and that is still refused:
          `capShort` prints the hero's Total cap as "-" rather than a shrunken
          number whenever `omitted` or `unreadable` is non-zero. The unpriced
          launches are still disclosed too, in the Total cap hint through
          `unpricedNote`. Removing the banner removed a restatement, not the
          disclosure. If a genuinely short read ever needs its own line, gate it
          on `omitted > 0` ALONE and never on `unpricedCount`. */}
      {board === null ? (
        // Unreadable is NOT empty. "No launches yet" is a claim about the Portals,
        // and an RPC failure is not evidence for it.
        <p className="mt-10 rounded-[8px] border border-line bg-nav px-5 py-4 text-[13px] text-muted">
          Could not reach the chain to read the board. This says nothing about how many tokens have
          launched.
        </p>
      ) : entries.length === 0 && unreadable.length > 0 ? (
        // Nothing readable came back AND a Portal is missing. The notice above
        // has already said so, and "No launches yet" below it would be the
        // contradiction this page was rebuilt to stop making: it is a claim
        // about the pad, and a Portal that would not answer is not evidence for
        // it.
        null
      ) : entries.length === 0 ? (
        <div className="mt-10 rounded-[8px] border border-line bg-nav px-5 py-6">
          <p className="font-display text-[19px] text-bone">No launches yet</p>
          <p className="mt-2 max-w-[62ch] text-[13px] leading-relaxed text-muted">
            Every Portal answered and none of them has launched anything so far. When that changes,
            every token appears here, read from the chain rather than from a list. Until then this
            board is empty on purpose: an
            example token with an invented market cap is the one thing a launchpad board must never show.
          </p>
          <Link
            href="/create"
            className="mt-4 inline-block rounded-[6px] bg-gold px-[18px] py-[10px] text-[13px] font-medium text-gold-on transition-colors hover:bg-gold-hi focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
          >
            Launch the first one
          </Link>
        </div>
      ) : (
        <>
          {/* 🔴 THE FEATURED STRIP IS BACK, ON TERMS THAT ANSWER WHY IT LEFT.
              It was removed at 283px on desktop and 453px on a 386px phone,
              where it was more than twice the height of the hero, and every
              pixel of it repeated the four tokens the board printed immediately
              underneath - because it sorted by market cap and so did the
              board's own view of the same rows. A band that restates the next
              band is not a summary.

              🔴 AND IT DUPLICATED THE CROWN, NOT ONLY THE BOARD. King of the
              Hill is largest-by-market-cap, which was the strip's own rule, so
              the strip's first card was the crown's token by construction.

              It now selects the NEWEST launches, which is the one rule disjoint
              from all three modules around it: the crown is largest-by-cap, the
              tape is most-recent-trade, and the board opens on last trade -
              where `lastTradeBlock` is null for a token nobody has bought in
              the lookback and null sorts to the END. So a launch twenty minutes
              old that nobody has touched is the board's last row and this
              strip's first card. Anti-correlated, not merely different.

              Re-measured after the rewrite: 136px at 1440 and 160px at 375,
              against 283 and 453. See components/FeaturedStrip.tsx.

              The tape keeps its slot directly below, and earns it by saying
              something neither can: what is happening right now. */}
          <FeaturedStrip tokens={pickFeatured(entries)} total={entries.length} />
          <TradeTape entries={entries} trades={buys} />
          {/* Both before the board's markup, so the attribute is set and the
              rules are in force before the browser has anything to paint. */}
          <style dangerouslySetInnerHTML={{__html: VIEW_STYLE}} />
          <script dangerouslySetInnerHTML={{__html: VIEW_SCRIPT}} />
          <BoardControls
            rows={live}
            lastTradeKnown={buys !== null}
            cards={Object.fromEntries(
              entries.map((t) => [
                t.address,
                <TokenCard
                  key={t.address}
                  token={t}
                  age={ageOf(t)}
                  figures={figures?.ok ? (figures.byToken[t.address.toLowerCase()] ?? null) : null}
                />,
              ])
            )}
            listRows={Object.fromEntries(
              entries.map((t) => [
                t.address,
                <TokenListRow
                  key={t.address}
                  token={t}
                  lastTrade={tradeText(t, true)}
                  figures={figures?.ok ? (figures.byToken[t.address.toLowerCase()] ?? null) : null}
                />,
              ])
            )}
          />
        </>
      )}
    </main>
  );
}
