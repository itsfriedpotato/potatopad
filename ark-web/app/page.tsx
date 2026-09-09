import Link from "next/link";
import {BoardControls, type BoardRow} from "@/components/BoardControls";
import {TradeTape} from "@/components/TradeTape";
import {boardFigures, type TokenFigures} from "@/lib/board/figures";
import {KingOfTheHill} from "@/components/KingOfTheHill";
import {launchStage, pickKing, readBoard, type BoardEntry} from "@/lib/board";
import {lastTradeLabel, readLastTrades, venueKey, type LastTrades} from "@/lib/lastTrade";
import {boardingLabel} from "@/components/ProgressBar";
import {TokenAvatar} from "@/components/TokenAvatar";
import {hasRenderableLogo, logoMonogram, logoTint} from "@/lib/logo";
import {pct} from "@/lib/fees";
import {launchAge, readLaunchDates} from "@/lib/launchDates";
import {QUOTE_SYMBOL, formatCompactUsd, formatTokenPrice} from "@/lib/arc";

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
/// Cards are the ABSENCE of the attribute, so the default needs no rule of its
/// own and the server's HTML is already correct for a first-time visitor. The
/// specificity works out at (0,2,1) against Tailwind's (0,1,0), so the grid
/// display the utility sets is overridden rather than fighting it.
/// 🔴 THE DEFAULT FLIPPED, AND THE STYLE HAD TO INVERT WITH IT. Dense rows are
/// now what a first visit gets: a board card is 316x421px and 56% of its area
/// is artwork, which is the ratio that made this read as a gallery rather than
/// a market. `ark:board-view` already persisted the choice, so a returning
/// visitor keeps whatever they picked and only the DEFAULT moved.
///
/// Written as "hide the cards unless told otherwise" rather than "show the
/// list when told": the attribute is set by a blocking script before first
/// paint, and the branch with no attribute at all has to be the new default or
/// every first load flashes the old one.
const VIEW_STYLE = `html:not([data-board-view="cards"]) .ark-board-cards{display:none}` +
  `.ark-board-list{display:none}` +
  `html:not([data-board-view="cards"]) .ark-board-list{display:block}`;

/// Runs during HTML parsing, before the board below it is parsed and long before
/// React exists on the page. It only ever ADDS the attribute, because cards are
/// its absence, and every value that is not exactly "list" - missing, "cards",
/// garbage - means cards. The key must match VIEW_KEY in
/// components/BoardControls.tsx. The whole body is inside the try because the
/// storage read is the only thing in it that can throw, and there is nothing
/// left to do if it does.
const VIEW_SCRIPT = `(function(){try{if(localStorage.getItem("ark:board-view")==="cards")` +
  `document.documentElement.setAttribute("data-board-view","cards")}catch(e){}})()`;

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
    <div className="relative aspect-[4/3] w-full overflow-hidden bg-nav">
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

/// Every Argus launch quotes in USDC. Named rather than inlined so the card's
/// corner badge and anything else that states the quote asset cannot drift
/// apart, and so the day a second quote exists there is one place that is
/// obviously wrong rather than a string to hunt for.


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
            "backdrop-blur-[2px] transition-opacity duration-100 group-hover/tax:opacity-100",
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

function TokenCard({token, age}: {token: BoardEntry; age: string | null}) {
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
  // announced "Boarding, 0%" for a token with no bonding curve at all. The v4
  // hooked line does not bond: there is no bond tick, `boardingBps` is null
  // rather than zero, and a progress reading of any kind is a claim about an
  // event that cannot happen. The table beside it already prints a dash for
  // this; the card now says the same thing in words.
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
      {/* overflow-hidden and no padding: the art bleeds to the card's own
          corners, and the padding moves to the block beneath it. A padded card
          with an inset picture reads as a photograph pinned to a page; a
          full-bleed one reads as the thing itself. */}
      <article
        className={[
          "relative overflow-hidden rounded-card bg-card transition-colors duration-[120ms]",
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
                gets the same fact a sighted reader gets from the shape. */}
            <img
              src="/quote/usdc.png"
              alt={QUOTE_SYMBOL}
              width={18}
              height={18}
              loading="lazy"
              title={`Quoted in ${QUOTE_SYMBOL}`}
              className="mt-0.5 h-[18px] w-[18px] shrink-0 rounded-full"
            />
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
            <span className="shrink-0 rounded-[4px] border border-gold px-1.5 py-0.5 text-[10px] uppercase tracking-[0.08em] text-gold">
              Graduated
            </span>
          )}
        </Link>
      </td>
      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-bone">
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
      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">
        {figures?.change24hPct == null ? (
          <span className="text-hint">&#8212;</span>
        ) : (
          <span className={figures.change24hPct >= 0 ? "text-gain" : "text-loss"}>
            {figures.change24hPct >= 0 ? "+" : "-"}
            {Math.abs(figures.change24hPct).toFixed(2)}%
          </span>
        )}
      </td>
      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-bone">
        {figures?.volume24hUsdc6 == null ? (
          <span className="text-hint">&#8212;</span>
        ) : (
          formatCompactUsd(BigInt(figures.volume24hUsdc6))
        )}
      </td>
      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-muted">
        {figures?.traders == null ? <span className="text-hint">&#8212;</span> : figures.traders}
      </td>

      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-bone">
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
      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-muted">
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
                // readable", and that is the wrong claim here: the v4 hooked line
                // has no bonding curve at all - `ArgusV4HookedPortal` says so in
                // its own header, against fifty mentions of bonding in the v3
                // Portal - so there is nothing to read rather than something we
                // failed to. The token is a live Uniswap v4 pool from its launch
                // block and never graduates, because it was never waiting to.
                // The card beside this says "No bonding curve"; they must agree.
                "No curve"
              : `${Math.min(100, Math.round((token.boardingBps ?? 0) / 100))}%`}
      </td>
      {lastTrade !== null && (
        <td className="whitespace-nowrap px-4 py-3 text-right text-muted">{lastTrade}</td>
      )}
    </tr>
  );
}

/// Every field here is read from chain. There is deliberately no 24h change,
/// no 24h volume and no launch time: none of the three is available on Arc, and
/// carrying them was only possible while the board was invented.
/// `order` is the row's position in the board's own newest-first walk of the
/// Portal's append-only launch array, so it is launch order and it costs
/// nothing. `lastTradeBlock` is the one field here that cost a round trip; it is
/// null both when the token had no buy in the lookback and when the walk failed,
/// and the two are told apart by `lastTradeKnown` on the component rather than by
/// this value, because a per-row null cannot carry that distinction.
const toRow = (t: BoardEntry, i: number, buys: LastTrades | null): BoardRow => ({
  address: t.address,
  marketCapUsdc6: t.marketCapUsdc6,
  boardingBps: t.boardingBps ?? 0,
  graduated: t.graduated,
  order: i,
  lastTradeBlock: buys?.byVenue.get(venueKey(t))?.block ?? null,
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
  const board = await readBoard();
  const entries = board?.entries ?? [];
  // Portals that could not be asked. A short board is honest only while it says
  // it is short, so this crosses into the render rather than being logged: a
  // board silently missing a Portal's launches is the exact shape of the keeper
  // that pointed at a retired pad and did nothing without erroring.
  const unreadable = board?.unreadable ?? [];

  // AFTER the board, not beside it, because it needs the board's pools to ask
  // about. It is the only read on this page that is not a contract call: one
  // `eth_getBlockByNumber` for head plus one `eth_getLogs` in the ordinary case,
  // three at the very worst, whatever the launch count - see lib/lastTrade.ts
  // for why that ceiling is where it is. Null means the walk failed, which is a
  // different fact from "nothing has been bought" and is carried as such all the
  // way to the control that would otherwise silently reorder.
  const buys = entries.length > 0 ? await readLastTrades(entries) : null;
  const tradeText = (t: BoardEntry): string | null =>
    buys === null ? null : lastTradeLabel(buys.byVenue.get(venueKey(t)), buys);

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

  const live = entries.map((t, i) => toRow(t, i, buys));
  const king = pickKing(entries);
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
        <div className="relative h-[180px] overflow-hidden rounded-[12px] border border-line sm:h-[215px] lg:h-[255px]">
          {/* The artwork is a curve, not a painting.
              
              This was an oil painting of Noah's ark, inherited from the brand
              this site used to be, and it was the last warm object left after
              the palette went violet: the only orange thing on the page, which
              read as an image someone forgot to swap rather than a choice.

              What replaced it is a single hairline violet line that climbs
              monotonically from the lower left and exits the right edge still
              rising. It is the bonding curve a token actually travels, drawn as
              a plotted instrument line, so it means something rather than
              decorating. It also cannot date the way an illustration does.

              object-CENTER, not the old 50%/74%. That offset existed to frame a
              subject inside a tall canvas; the file is now pre-cut to this
              band's own 4.3:1, so there is nothing left for the crop to aim at
              and centring is the honest instruction. 2994KB -> 557KB with it.

              preload, not priority: priority is deprecated as of Next 16. */}
          {/* A CSS background, not next/image, and the reason is the second
              plate. There are now two heroes - one built for a dark ground, one
              for a light one - and two <Image> tags toggled by CSS would DOWNLOAD
              BOTH, roughly 900KB to show 400KB of it. A background-image resolves
              `--hero-art` and fetches only the plate the current theme names.

              The cost is next/image's srcset and format negotiation, which this
              particular element barely used: it is a fixed decorative banner with
              `alt=""`, rendered at one size inside a 1180px column. */}
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-[image:var(--hero-art)] bg-cover bg-center bg-no-repeat"
          />
          {/* The scrim is much less load-bearing than it was: the plate is
              near-black by construction now rather than a lit painting, so this
              is holding the headline off a faint gradient instead of off a
              sunlit hull. Kept, because the curve does brighten the lower band
              and the subline crosses it on narrow screens. */}
          <div className="absolute inset-0 bg-gradient-to-t from-page/95 via-page/70 via-45% to-page/5 sm:bg-gradient-to-r sm:from-page/94 sm:via-page/40 sm:via-48% sm:to-transparent" />
          <div
            aria-hidden="true"
            className="absolute inset-0 opacity-[0.04] mix-blend-overlay"
            style={{backgroundImage: HERO_GRAIN}}
          />

            {/* Over the right of the frame, where the curve is still low and the
                plate is flat black. The curve rises INTO this corner and passes
                behind the card, which is the one place the composition wants
                something in front of it. Hidden below lg: under
                about 1024px the headline and the card fight for the same band,
                and the headline wins.

                THE OLD JUSTIFICATION FOR HIDING IT IS NO LONGER TRUE and is
                worth correcting rather than deleting. It read "nothing is lost
                there, since the same token is the first card on the board
                immediately below", which held while the board opened sorted by
                market cap. It opens sorted by LAST BUY now, so the crowned token
                is wherever its most recent trade puts it and is not reliably
                first, or even on the first page. What survives is the weaker
                claim that it is on the board at all: the crown is drawn from the
                same rows and never from anywhere else, so a phone reader meets
                the token without the crown rather than not at all. */}
            {/* z-10 is load-bearing, not decoration. The headline overlay below is
                absolute inset-0, so it covers the WHOLE hero including this corner, and it
                comes later in the DOM. Without a stacking order it paints on top and eats
                every click on the card. pointer-events-auto does not help: the card is not
                ignoring pointers, it is underneath something that is not. */}
            <div className="pointer-events-none absolute inset-y-0 right-6 z-10 hidden items-center lg:flex">
              <div className="pointer-events-auto">
                <KingOfTheHill token={king} />
              </div>
            </div>

          {/* Shadowed rather than scrimmed harder. The type crosses the meme
              procession, which is midtone, so a heavier gradient would be
              needed to carry it and that buys legibility by hiding the picture.
              A shadow costs the artwork nothing.

              The halo is `--page`, not a fixed near-black, and that is a
              behaviour change rather than a rename: in light it stops darkening
              and starts LIGHTENING, because the type it is carrying flips too
              (cream is #16161A there). Same trick both ways round - a halo the
              colour of the ground the text would sit on if the artwork were not
              in the way - and it now matches the gradient above it, which was
              already page-coloured and already flips. */}
          <div
            className="absolute inset-0 flex flex-col justify-end px-5 pb-5 sm:justify-center sm:px-12 sm:pb-0"
            style={{textShadow: "0 2px 18px rgb(var(--page-rgb) / 0.95), 0 1px 3px rgb(var(--page-rgb) / 0.9)"}}
          >
            {/* ONE LINE, and the second one is gone rather than rewritten.
                "The launchpad that carries them through the flood" was the
                ark's own sentence - the flood is the thing the ark was built
                for, and it means nothing on a product named after the giant
                who never shut all his eyes. Its replacement described the
                product accurately and still read as filler under a headline
                that had already made the claim.

                What survives says it in five words: a seat for every idea is
                a promise about PERMISSION, that there is no gate and nobody to
                ask. The hero is carrying artwork and a crown card as well, so
                a second sentence was competing with both.

                If a supporting line ever comes back, it belongs BELOW the
                fold with the board, not stacked on the headline - the docs
                lede and /create already carry the longer version. */}
            <h1 className="font-display text-[28px] leading-[1.05] tracking-[-0.01em] text-cream sm:text-[36px] lg:text-[42px]">
              Every idea gets a seat.
            </h1>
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
          {/* 🔴 THE FEATURED STRIP IS GONE, and it was the single biggest thing
              between a visitor and the product. Measured before removal: 283px
              on desktop and 453px on a 386px phone, where it was more than
              twice the height of the hero. Every pixel of it repeated the four
              tokens the board printed immediately underneath, because it sorted
              by market cap and so did the board's own default view of the same
              rows. A band that restates the next band is not a summary.

              The tape takes the slot instead, and earns it by saying something
              the board cannot: what is happening right now, rather than what is
              biggest. */}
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
                <TokenCard key={t.address} token={t} age={ageOf(t)} />,
              ])
            )}
            listRows={Object.fromEntries(
              entries.map((t) => [
                t.address,
                <TokenListRow
                  key={t.address}
                  token={t}
                  lastTrade={tradeText(t)}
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
