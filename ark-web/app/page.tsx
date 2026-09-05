import Link from "next/link";
import {BoardControls, type BoardRow} from "@/components/BoardControls";
import {FeaturedStrip, pickFeatured} from "@/components/FeaturedStrip";
import {KingOfTheHill, type KingToken} from "@/components/KingOfTheHill";
import {launchStage, readBoard, type BoardEntry} from "@/lib/board";
import {lastBuyLabel, readLastBuys, type LastBuys} from "@/lib/lastTrade";
import {ProgressBar, boardingLabel} from "@/components/ProgressBar";
import {TokenAvatar} from "@/components/TokenAvatar";
import {pct} from "@/lib/fees";
import {formatCompactUsd, formatTokenPrice} from "@/lib/arc";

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
const VIEW_STYLE = `html[data-board-view="list"] .ark-board-cards{display:none}` +
  `.ark-board-list{display:none}` +
  `html[data-board-view="list"] .ark-board-list{display:block}`;

/// Runs during HTML parsing, before the board below it is parsed and long before
/// React exists on the page. It only ever ADDS the attribute, because cards are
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

/// What replaces the BOARDING bar once a token has graduated. A full gold bar
/// beside the seal would say the same thing twice and imply the curve is still
/// the thing to watch, so the row states where the token trades now instead.
///
/// The metrics are ProgressBar's, to the pixel: same two text sizes, same
/// mb-1.5, same 3px rule where the track was. A graduated card sits in the
/// same grid row as eight boarding ones and its content has to end level.
function LeftTheCurveRow() {
  return (
    <div>
      {/* text-gold, never gold-lo as ink. gold-lo is #7C3AED in BOTH themes by
          design, and on the dark card ground it measures 2.53:1, which fails AA
          outright at 10px. This label sits in the same slot as ProgressBar's,
          which was corrected at the same time, so the two card states cannot end
          up wearing different label colours in the same row of the grid. */}
      {/* NO "Uniswap v3" opposite. Every graduated launch on this pad is a
          Uniswap v3 market - there is no other venue to distinguish it from -
          so the label told a reader nothing they could act on and cost the row
          its only free slot. justify-between goes with it: a flex container
          distributing one item is a leftover, not a layout. */}
      <div className="mb-1.5">
        <span className="text-[10px] uppercase tracking-[0.09em] text-gold">Left the curve</span>
      </div>
      <div className="h-[3px] rounded-[2px] bg-gold-lo/40" />
    </div>
  );
}

/// THE STATE THE BOARD DID NOT HAVE. The price has crossed the bond tick and the
/// Portal's flag has not been latched, so the curve is finished and the token
/// has not left it.
///
/// It replaces a bar rather than filling one. A full ProgressBar under the word
/// BOARDING says "nearly there" about a token that is already done, which is the
/// bug this exists to fix; a solid rule says the travelling is over, and it
/// borrows LeftTheCurveRow's metrics to the pixel - same two text sizes, same
/// mb-1.5, same 3px rule - because a card in this state sits in the same grid row
/// as boarding and graduated ones and its content has to end level with theirs.
///
/// The rule is SOLID where LeftTheCurveRow's is /40, which is the one deliberate
/// difference. A graduated token's curve is history and its rule is a spent
/// marker; this one is a live threshold that has just been reached, and the
/// solid fill is the same weight ProgressBar's own fill would have had at 100%.
///
/// The right-hand note says anyone can do it because anyone can: `bond()` on the
/// Portal is permissionless and latches a flag without moving funds. It is
/// phrased as a fact about the token rather than as an instruction, because most
/// readers cannot help and a call to action they cannot answer is worse than
/// silence.
function ReadyToBondRow() {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between">
        <span className="text-[10px] uppercase tracking-[0.09em] text-gold">Ready to bond</span>
        <span className="text-[11px] text-muted">Anyone can trigger it</span>
      </div>
      <div className="h-[3px] rounded-[2px] bg-gold" />
    </div>
  );
}

/// One card. Every value on it is a chain read: market cap and price from the
/// pool, boarding from where the tick sits between launch and bond, graduated
/// from the Portal's latched flag. There is no 24h change, because Arc has no
/// price history to compute one from.
function TokenCard({token, lastBuy}: {token: BoardEntry; lastBuy: string | null}) {
  const {address, name, symbol: ticker, graduated, logo} = token;
  const stage = launchStage(token);

  return (
    // The whole card is one link, per the design system: a board of cards that
    // cannot be opened is not a board. The link wraps rather than overlays, so
    // there is a single tab stop and the accessible name is the card's own
    // text. It sets no position of its own, so the article stays its own
    // positioning context.
    <Link
      href={`/token/${address}`}
      className="block rounded-card focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
    >
      <article
        className={[
          "relative rounded-card bg-card p-4 transition-colors duration-[120ms] lg:p-5",
          graduated
            ? // The gold border is now the whole of the graduated treatment.
              "border border-gold"
            : "border border-line hover:border-gold-lo",
        ].join(" ")}
      >
        {/* NO SEAL. The card already says "Left the curve" in text, in gold, on
            its own row, so the corner medallion said the same fact a second
            time in the one spot on the card that had to reserve space for it.
            Removing it takes three things with it: the sr-only line that
            existed only because the seal was decorative, the pr-11 that kept
            long tickers out from under it, and the z-10 above that lifted the
            whole card over its siblings so the OVERHANG would not be painted
            over. The row view keeps its "Graduated" pill: that one is a word
            where there is no other word, which is the opposite case. */}
        <div className="flex items-center gap-3.5">
          {/* The token's own art when it has any, and the two-letter monogram
              disc when it does not. TokenAvatar already owns that fallback,
              including the case where a URL resolves but the image 404s, so the
              board no longer hardcodes the monogram and no longer draws one for
              tokens that DO have a logo.

              56, up from 40. The art is the only thing on a card that is the
              creator's own, and at 40 it read as a bullet point in front of the
              ticker rather than as the thing the card is about. It is now the
              tallest element in the header, which is what lets a reader scan a
              grid of these by picture instead of by reading every ticker.

              It costs no layout: the header row was already taller than 40 once
              the ticker's line-height and the pair beneath it are counted, so
              the card's height is unchanged. */}
          <TokenAvatar src={logo} symbol={ticker} size={56} address={address} />
          <div className="min-w-0">
            <h3 className="min-w-0 truncate font-display text-[20px] leading-none text-bone">
              <span className="sr-only">{name}, </span>${ticker}
            </h3>
            {/* THE PAIR, and it is always this pair. Every Argus launch opens
                against USDC - the Portal checks it at `setMainPool` and the
                token refuses any other pool before graduation - so this is a
                fact about the pad rather than a per-token lookup, and it costs
                no read.
                Worth printing anyway: on Arc, USDC is also the gas token, so
                "what am I paying with" and "what is this priced in" have the
                same answer, and a reader arriving from another chain should not
                have to infer that from the dollar signs. */}
            <p className="mt-1.5 truncate text-[11px] leading-none tracking-[0.06em] text-muted">
              {ticker} <span className="text-muted/60">/</span> USDC
            </p>
          </div>
        </div>

        {/* TWO LABEL-AND-VALUE PAIRS THAT WRAP AS UNITS, which is the whole
            point and the reason this is no longer one 2x2 grid.

            It was a grid-cols-2 holding four cells - both labels, then both
            values - so the two columns stayed locked to each other. What that
            could not do is give a value more room than half the card: the tracks
            are minmax(0,1fr), so a price wider than its half did not widen the
            track, it OVERFLOWED it. At a 320px viewport that put "$0.0001303"
            39px outside the card and ran the market cap 13px into the price
            column, and the two figures painted as the single string
            "$130.4K$0.0001303". Columns on the board could not fix it either:
            the price only ever gets half a card however many cards are in a row,
            so the narrow tiers floored the whole ladder at 13 characters.

            Now each pair is one flex item, so the ROW breaks between them and
            never inside either. On one line the two items grow into the slack
            and land exactly where the grid put them - label and value left at
            the left edge, label and value right at the right - so nothing moves
            at any width where it already fit. When the pair widths plus the gap
            exceed the card, the second pair wraps to its own line and takes the
            full width instead of half.

            CONTENT-DRIVEN, WITH NO BREAKPOINT AND NO MEASURED WIDTH, and that is
            deliberate after two fixes on this page were numbers measured at one
            viewport and broken at another. A flex item does not shrink below its
            own min-content, and `whitespace-nowrap` below makes each value's
            min-content its full width - so the row wraps exactly when the
            content stops fitting, whatever the card is doing and whatever the
            price turns out to be. Nothing here is keyed on a viewport, so
            nothing changes above 1536 and there is no 2xl.

            The nowrap on the values is what makes wrapping SAFE rather than
            dangerous and it stays: it is why the break lands between the two
            facts instead of inside a number. A price split across a line is
            silently misread; a price on its own line is just a price. */}
        <div className="mt-5 flex flex-wrap gap-x-3 gap-y-2">
          {/* Market cap and PRICE. The second column was "24h Change" and is
              gone: Arc has no price history, so the old value came from the
              hardcoded array and nothing else could have produced it. Price is
              a live read, so it can stand where an invented delta stood. */}
          <div className="grow">
            <div className="text-[10px] text-muted">Market Cap</div>
            <div className="mt-1 whitespace-nowrap text-[14px] font-medium tabular-nums text-bone xl:text-[13px]">
              {formatCompactUsd(BigInt(token.marketCapUsdc6))}
            </div>
          </div>
          {/* 13px at xl. It was sized for a five-across tier that no longer
              exists - see the ladder note in components/BoardControls.tsx - so
              it is no longer load-bearing, and it is kept because a slightly
              smaller figure on a wide card is free headroom against a long
              price rather than a compromise. */}
          <div className="grow text-right">
            <div className="text-[10px] text-muted">Price</div>
            <div className="mt-1 whitespace-nowrap text-[14px] font-medium tabular-nums xl:text-[13px]">
              {formatTokenPrice(token.priceUsdc6X18)}
            </div>
          </div>
          {/* TAX, and only when it was actually read. A token whose
              `currentTaxes` could not be asked - an older build, another pad -
              renders no column at all rather than "0%", because a board that
              prints a rate it did not read is making a claim about somebody
              else's token that it cannot support.
              `basis-full` so it takes its own line: the row above it is a
              money pair that reads together, and a third figure wedged beside
              them at a narrow width breaks the pairing before it wraps. */}
          {token.buyTaxBps !== null && token.sellTaxBps !== null && (
            <div className="basis-full">
              <div className="text-[10px] text-muted">Tax</div>
              <div className="mt-1 whitespace-nowrap text-[13px] font-medium tabular-nums text-bone">
                {pct(token.buyTaxBps)} buy
                <span className="mx-1.5 text-muted">/</span>
                {pct(token.sellTaxBps)} sell
              </div>
            </div>
          )}
        </div>

        <div className="mt-4">
          {/* FOUR STATES, NOT TWO. This was `graduated ? left : bar`, and the
              missing branch is the bug: `boardingBps` clamps at 10,000, so a
              token whose price has crossed the bond tick but whose flag is not
              yet latched fell into the ELSE and rendered "BOARDING 100%" - a
              token that has finished the curve, described as still on it. The
              distinction is `lib/board.ts`'s `launchStage`, derived there so
              this card, the row, the strip and the crown cannot answer it
              differently. "unknown" keeps the bar, because a launch with no bond
              tick has a real position on nothing and 0% is the honest reading of
              a percentage that cannot be computed. */}
          {stage === "bonded" ? (
            <LeftTheCurveRow />
          ) : stage === "bondable" ? (
            <ReadyToBondRow />
          ) : (
            // The FIGURE comes from boardingLabel, not from rounding the
            // percentage. 99.6 rounds to 100 and then reads as done on a token
            // whose flag is still false - which is the state $ARCASH was in
            // while the Portal's own bondable() said no. `stage` already routes
            // a genuinely-crossed token to ReadyToBondRow above, so anything
            // reaching here is short of the tick and must not print 100%.
            <ProgressBar
              label="Boarding"
              pct={(token.boardingBps ?? 0) / 100}
              text={boardingLabel(token.boardingBps ?? 0).text}
              describe={`Boarding, ${boardingLabel(token.boardingBps ?? 0).spoken}`}
            />
          )}
        </div>

        {/* WHY THIS IS ON THE CARD AT ALL. The board can now be ordered by last
            buy, and it opens that way; a sort whose value appears nowhere is a
            claim the reader cannot check, which is the objection this file
            already records against the sorts that were deleted. So the figure
            the order is made of is printed on the thing being ordered.

            BELOW the boarding row and never inside the money row above, which is
            measured and stays measured: this adds a LINE, not a column, so it
            costs vertical space at every width and cannot narrow the track the
            price needs. Every card gets it or none does - the string is null for
            all of them when the walk failed - so a graduated card and a boarding
            one still end level, which is the invariant LeftTheCurveRow exists to
            hold.

            The age is measured against the head block's own timestamp at render
            and does not tick; the page is a snapshot and this is that snapshot's
            reading. Nothing here is finer than a minute, so it does not pretend
            otherwise. */}
        {lastBuy && (
          <p className="mt-3 text-[11px] leading-none text-muted">{lastBuy}</p>
        )}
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
  lastBuy,
}: {
  token: BoardEntry;
  /// Null when the walk failed, in which case the header omits the column too
  /// and the row must omit the cell to match - a <td> with no <th> over it puts
  /// every later cell under the wrong heading for a screen reader.
  lastBuy: string | null;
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
      <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-bone">
        {formatCompactUsd(BigInt(token.marketCapUsdc6))}
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-bone">
        {formatTokenPrice(token.priceUsdc6X18)}
      </td>
      {/* A DASH, not "0%", when the tax could not be read. The two mean
          opposite things to somebody deciding whether to buy, and a table is
          exactly where a reader scans a column expecting every cell to be the
          same kind of claim. */}
      <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-muted">
        {token.buyTaxBps !== null && token.sellTaxBps !== null
          ? `${pct(token.buyTaxBps)} / ${pct(token.sellTaxBps)}`
          : "-"}
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-muted">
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
            : stage === "unknown"
              ? "-"
              : `${Math.min(100, Math.round((token.boardingBps ?? 0) / 100))}%`}
      </td>
      {lastBuy !== null && (
        <td className="whitespace-nowrap px-4 py-3 text-right text-muted">{lastBuy}</td>
      )}
    </tr>
  );
}

/// Every field here is read from chain. There is deliberately no 24h change,
/// no 24h volume and no launch time: none of the three is available on Arc, and
/// carrying them was only possible while the board was invented.
/// `order` is the row's position in the board's own newest-first walk of the
/// Portal's append-only launch array, so it is launch order and it costs
/// nothing. `lastBuyBlock` is the one field here that cost a round trip; it is
/// null both when the token had no buy in the lookback and when the walk failed,
/// and the two are told apart by `lastBuyKnown` on the component rather than by
/// this value, because a per-row null cannot carry that distinction.
const toRow = (t: BoardEntry, i: number, buys: LastBuys | null): BoardRow => ({
  address: t.address,
  marketCapUsdc6: t.marketCapUsdc6,
  boardingBps: t.boardingBps ?? 0,
  graduated: t.graduated,
  order: i,
  lastBuyBlock: buys?.byPool.get(t.pool.toLowerCase())?.block ?? null,
});

/// Furthest along the curve, graduated tokens excluded.
///
/// Pump.fun's version of this picks on a market-cap threshold. Picking on curve
/// PROGRESS instead is the whole point of the slot: a dollar threshold makes the
/// crown a lagging badge the largest token holds until something larger exists,
/// where progress makes it a race with a finish line, and the holder is by
/// definition the token about to do the interesting thing.
///
/// Graduated tokens are excluded for the same reason. One that has left the
/// curve already crossed the line, and leaving it here would pin the crown
/// permanently on whatever graduated last.
///
/// Ties break on market cap, then address, so the crown cannot flicker between
/// two tokens sitting at the same percent across a re-render.
/// Furthest along the curve, graduated tokens excluded.
///
/// Pump.fun crowns on a market-cap threshold. Crowning on curve PROGRESS is the
/// point of the slot: a dollar threshold makes it a lagging badge the largest
/// token holds until something larger exists, where progress makes it a race
/// with a finish line, so the holder is the token about to do the interesting
/// thing. Graduated tokens are excluded for the same reason.
///
/// Ties break on market cap and then address, so the crown cannot flicker
/// between two tokens on the same percent across a re-render.
/// The crown never goes empty while the board has anything on it.
///
/// It used to return null once every token had graduated, which left a fixed
/// hole in the hero and read as a broken card rather than as an empty category.
/// A board whose tokens have all made it is a SUCCESS state and should not look
/// like a failure.
///
/// So: still prefer a token on the curve, because "closest to graduating" is the
/// interesting claim and a race is more interesting than a leaderboard. Fall
/// back to the largest by market cap only when nothing is climbing, and tell the
/// card which of the two it is so it can say the true thing.
function pickKing(entries: BoardEntry[]): KingToken | null {
  if (entries.length === 0) return null;
  const climbing = entries.filter((t) => !t.graduated && t.boardingBps !== null);
  const pool = climbing.length > 0 ? climbing : entries;
  const best = [...pool].sort(
    (a, b) =>
      (b.boardingBps ?? 0) - (a.boardingBps ?? 0) ||
      (BigInt(b.marketCapUsdc6) > BigInt(a.marketCapUsdc6)
        ? 1
        : BigInt(b.marketCapUsdc6) < BigInt(a.marketCapUsdc6)
          ? -1
          : 0) ||
      a.address.localeCompare(b.address)
  )[0];
  // DECIDED FROM THE WINNER, not from the pool, and that ordering matters. A
  // token past its bond tick with the flag unlatched clamps to 10,000 bps, so it
  // sorts to the top of `climbing` and takes the crown - and calling that
  // "climbing" is how the hero came to describe a finished curve as still
  // travelling. `launchStage` is the same derivation the card and the row use.
  const reason: KingToken["reason"] =
    climbing.length > 0
      ? launchStage(best) === "bondable"
        ? "bondable"
        : "climbing"
      : // The fallback splits, because it was catching two different boards. A
        // board where everything has GRADUATED is the ordinary case and the one
        // the pad is in today; a board where nothing recorded a bond tick also
        // lands here, and those launches have not graduated at all. Only the
        // first may be told it left the curve.
        best.graduated
        ? "bonded"
        : "largest";
  return {
    address: best.address,
    name: best.name,
    ticker: best.symbol,
    // Was hardcoded null, from before board.ts read logo() at all. The crown is
    // the most looked-at token on the page, so it was the most conspicuous place
    // to draw a monogram for a token that has art.
    imageUrl: best.logo,
    marketCapUsdc6: best.marketCapUsdc6,
    // A graduated token has finished the curve, so it reads 100 rather than the
    // 0 that `?? 0` would give it once boardingBps stops being tracked.
    boardingBps: best.boardingBps ?? (best.graduated ? 10_000 : 0),
    reason,
  };
}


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
  const buys = entries.length > 0 ? await readLastBuys(entries) : null;
  const buyText = (t: BoardEntry): string | null =>
    buys === null ? null : lastBuyLabel(buys.byPool.get(t.pool.toLowerCase()), buys);

  const live = entries.map((t, i) => toRow(t, i, buys));
  const king = pickKing(entries);
  const featured = pickFeatured(entries);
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
            <h1 className="font-display text-[28px] leading-[1.05] tracking-[-0.01em] text-cream sm:text-[36px] lg:text-[42px]">
              Every idea gets a seat.
            </h1>
            <p className="mt-3 font-display text-[15px] text-bone sm:text-[18px] lg:text-[20px]">
              The launchpad that carries them through the flood.
            </p>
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
          {/* Above the tabs and OUTSIDE BoardControls, deliberately. It is not
              filtered: switching the board to "Boarding" is a question about the
              list, and a featured row that emptied itself because the biggest
              launches have graduated would be answering a question nobody
              asked. */}
          <FeaturedStrip tokens={featured} />
          {/* Both before the board's markup, so the attribute is set and the
              rules are in force before the browser has anything to paint. */}
          <style dangerouslySetInnerHTML={{__html: VIEW_STYLE}} />
          <script dangerouslySetInnerHTML={{__html: VIEW_SCRIPT}} />
          <BoardControls
            rows={live}
            lastBuyKnown={buys !== null}
            cards={Object.fromEntries(
              entries.map((t) => [
                t.address,
                <TokenCard key={t.address} token={t} lastBuy={buyText(t)} />,
              ])
            )}
            listRows={Object.fromEntries(
              entries.map((t) => [
                t.address,
                <TokenListRow key={t.address} token={t} lastBuy={buyText(t)} />,
              ])
            )}
          />
        </>
      )}
    </main>
  );
}
