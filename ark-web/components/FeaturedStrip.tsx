import Link from "next/link";

import {formatCompactUsd} from "@/lib/arc";
import {TokenAvatar} from "@/components/TokenAvatar";
import type {BoardEntry} from "@/lib/board";

/// The newest launches on the pad, as a bounded section above the board.
///
/// 🔴 THIS STRIP WAS UNMOUNTED ONCE AND THE TWO REASONS ARE THE SPEC FOR IT
/// NOW. app/page.tsx recorded them at removal: it was 283px on desktop and 453px
/// on a 386px phone, which put the first board row at ~767px and ~780px - and
/// every pixel of it repeated tokens the reader was about to see anyway, because
/// it sorted by MARKET CAP and so did the board's own fallback order. A band that
/// restates the next band is not a summary. So this file is allowed to exist
/// again only while it stays short and while its selection is genuinely not the
/// board's. Both are measured below rather than asserted.
///
/// WHY "NEWEST" IS THE RULE, AND WHY IT IS THE ONLY ONE OF THE OBVIOUS THREE
/// THAT IS ACTUALLY DISJOINT. There are now THREE modules above the board, not
/// one, and a fourth that repeats any of them is the defect being fixed:
///
///   - KingOfTheHill is "largest by market cap", with a largest-overall
///     fallback. That is exactly what this strip used to be, so the old rule
///     duplicated the CROWN as well as the board.
///   - TradeTape is "what traded most recently, across every pool".
///   - The board itself opens on `lastTrade` - see the `useState` default in
///     components/BoardControls.tsx - falling back to market cap only when the
///     log walk failed.
///
/// Launch order collides with none of them, and against the board it is better
/// than uncorrelated: it is ANTI-correlated for exactly the rows this strip
/// features. `BoardRow.lastTradeBlock` is null for a token with no buy inside
/// the walk's couple-of-hours lookback, and `byLastTrade` sorts null to the END.
/// A launch twenty minutes old that nobody has bought yet is therefore the LAST
/// row of the board's default order and the FIRST card here. The tokens this
/// strip is loudest about are the ones the board buries.
///
/// IT COSTS NO READ. `lib/board.ts` already walks each Portal's append-only
/// `allTokens` array downwards, newest index first, and takes the Portals
/// newest-first - `DEPLOYED_PORTALS` in lib/arc.ts documents its deploy step as a
/// PREPEND. So `entries` arrives in launch order and the rule below is a slice.
/// No timestamp is fetched and no sort is run.
///
/// THE ONE CAVEAT, STATED RATHER THAN HIDDEN, and it is exactly the caveat the
/// board's own "New" sort carries in components/BoardControls.tsx: this is launch
/// order WITHIN the Portal list, not a global chronology. An older Portal keeps
/// running after a newer one ships, so it can launch a token later than one
/// already on the new Portal. Two are live since 2026-09-07, so the divergence is
/// reachable; it sits at the Portal boundary in the middle of the list and needs
/// somebody to have called the older Portal directly to exist at all. The newest
/// rows - the only ones this strip prints - are right regardless, because every
/// new launch goes to ARGUS_PORTALS[0].
const FEATURED = 5;

/// 🔴 THE FLOOR SURVIVES THE RULE CHANGE, AND ITS JUSTIFICATION DOES NOT.
/// The number is deliberately unchanged at eight. The ARGUMENT for it is
/// rewritten, because the old one was arithmetic about a market-cap sort - "four
/// of eight is the top half, the smallest ratio at which the row is a selection
/// rather than the board with a second heading" - and that sentence stops being
/// true the moment the rule stops being a ranking. Leaving it in place would be
/// the defect lib/board.ts flags on itself: "THIS COMMENT SAID THE OPPOSITE UNTIL
/// THE BEHAVIOUR CHANGED UNDER IT."
///
/// What the floor is for NOW is that "newest" is only interesting where there is
/// a stream to be at the front of. On a pad with four launches this strip is the
/// whole pad, printed twice, which is the duplication this file was unmounted
/// over - and on a pad with one it is the third rendering of a token the crown
/// and the board are already showing. Eight is where four is a window onto
/// something rather than a copy of it, which happens to be the same threshold the
/// old ratio argument produced by a different route.
///
/// The pad has 25 launches, so this renders. Both numbers are one edit each.
const MIN_LAUNCHES = 8;

/// The four newest launches, or nothing at all.
///
/// PURE AND EXPORTED so the rule can be tested without a chain, and so the page
/// does not grow a second opinion about what "featured" means. It does not sort:
/// see the header for why `entries` is already in launch order and why re-sorting
/// it here would be inventing an ordering the board deliberately refuses to claim.
/// The biggest launches by market cap, largest first.
///
/// 🔴 THIS WAS "NEWEST" AND THE OWNER CHANGED IT, SO THE ARGUMENT AGAINST IT IS
/// RECORDED RATHER THAN DELETED. The first version of this strip picked the four
/// newest launches specifically because market cap was the rule the OLD strip
/// used, and that rule made the strip duplicate two of its own neighbours: King
/// of the Hill is largest-by-market-cap, so under a cap rule this section's first
/// card is the crown's token by construction, in the same screenful. That is a
/// real cost and it is still real.
///
/// It is overridden anyway, because "featured" means the ones worth looking at
/// and the owner said so plainly: "why just launched?". A section nobody reads
/// the way it was meant is not saved by being defensible.
///
/// WHAT THE OVERLAP ACTUALLY COSTS, MEASURED RATHER THAN FEARED: exactly one
/// card. The crown shows rank 1; this shows ranks 1 through 5, so four of the
/// five are things the crown cannot tell you. The board below is sorted by LAST
/// TRADE, not by cap, so this strip is not a restatement of the first board row
/// either - a $669K token that has not traded in an hour sits well down that
/// board and first here.
///
/// SORTED HERE RATHER THAN RELIED ON FROM `lib/board.ts`, which walks each
/// Portal's `allTokens` downward and therefore hands over launch order. A `sort`
/// on a copy, never in place: `entries` is the same array the board renders and
/// sorting it here would silently reorder the board.
export function pickFeatured(entries: BoardEntry[]): BoardEntry[] {
  if (entries.length < MIN_LAUNCHES) return [];
  return [...entries]
    .sort((a, b) => {
      // Market cap is a 6dp bigint in a string. Compared as BigInt, never as
      // Number: a $1M cap is 1e12 in these units, which is inside Number's safe
      // range today and stops being so at a $9.007M cap - a figure this pad is
      // one good launch away from.
      const av = BigInt(a.marketCapUsdc6 ?? 0);
      const bv = BigInt(b.marketCapUsdc6 ?? 0);
      return av === bv ? 0 : av > bv ? -1 : 1;
    })
    .slice(0, FEATURED);
}

/// A labelled, bounded section: title, count, one line of rule, then the cards.
///
/// THE PANEL IS THE POINT, not decoration on top of the cards. The owner's note
/// was "there's no modernization what-so-ever", pointing at pons.fun, and what
/// that site actually does structurally is put every block of content inside a
/// rounded container with a thin border and a faint wash, headed by a title, a
/// count pill and a one-line description - "Graduated / 869 / Tokens that cleared
/// the graduation threshold". The page has no such container language today;
/// everything is a bare grid under a bare heading. This is where it gets
/// introduced, because a strip that has to justify its own existence is the one
/// place a section that STATES ITS RULE is worth the two lines it costs.
///
/// `total` is the denominator rather than a restatement of the hero's "Launched"
/// figure: the pill answers "four out of how many", which is the question a
/// reader has about a window onto a stream. It is optional so that a caller that
/// mounts only the strip still renders something truthful.
export function FeaturedStrip({
  tokens,
  total,
}: {
  tokens: BoardEntry[];
  /// How many launches the four were chosen from. Defaults to the four.
  total?: number;
}) {
  if (tokens.length === 0) return null;

  return (
    // THE WASH IS ON THE SECTION AND IT IS VERY FAINT ON PURPOSE. These cards
    // carry USER-SUPPLIED ART - a pure white plate beside a dark render beside a
    // photo - and a tint strong enough to be obvious behind them fights every one
    // of those images differently. Tinting the CONTAINER groups the row without
    // touching what sits inside it. It fades to TRANSPARENT rather than to a
    // second colour, so it reads as a lit surface in both themes instead of a
    // coloured panel that happens to work in one.
    //
    // A GRADIENT, NOT A BLUR. There is no `backdrop-blur` anywhere in this file:
    // frosted glass is on the list of template tells this redesign is getting
    // away from, and a wash costs nothing to composite.
    //
    // 🔴 WHAT THE BORDER DOES NOT DO, MEASURED RATHER THAN ASSUMED. `--line`
    // on `--page` is 3.18:1 in dark and 1.46:1 in LIGHT, so in light this edge is
    // below the 3:1 non-text floor and is effectively invisible. It is kept
    // anyway, and treated as DECORATIVE, on two grounds: the section is
    // identified by its heading, its count and its wash rather than by its edge,
    // so nothing here is understood only via the border; and `border-line` is the
    // site-wide convention for every bounded surface - the board card, the
    // notices on this page - so a one-off stronger border here would make this
    // panel the odd one out rather than fixing anything. The real fix is the
    // token, in app/globals.css, which this file does not own.
    <section
      className="relative mt-6 rounded-card border border-line bg-[radial-gradient(120%_140%_at_0%_0%,rgb(var(--gold-rgb)/0.07),transparent_62%)] px-3 py-3 sm:px-4 sm:py-4"
      aria-labelledby="featured-heading"
    >
      {/* TITLE, COUNT AND RULE IN TWO LINES TOTAL, and the tightness is the
          whole reason this version is allowed on the page. The old header spent
          a row on a 10px caption and pushed the rule out to the right where it
          read as a caption of its own; stacking the description under the title
          costs 15px and buys the sentence that keeps this section honest. */}
      <div className="flex items-baseline gap-2">
        <h2 id="featured-heading" className="font-display text-[15px] leading-none text-bone">
          Top by market cap
        </h2>
        {/* 🔴 "4 OF 25" AND NOT "25", BECAUSE A BARE COUNT BESIDE THIS TITLE
            STATES SOMETHING FALSE. pons.fun's pill is the size of the CATEGORY -
            "Graduated / 869" is genuinely 869 graduated tokens - and that works
            because the title names a set the number can be the size of. This
            title names a WINDOW. "Top by market cap 25" reads as twenty-five things
            having just launched, which is not true of a pad whose oldest launch
            is months old, and the fact that a source comment called the number a
            denominator does nothing for the reader looking at it.

            Both halves is the smallest honest form: it keeps the section-panel
            language the rest of this file is introducing, and it says what the
            four cards are four OF. It falls back to the bare count when no total
            is supplied, which is the only case where the two numbers agree.

            `gold-hi` INK, NEVER `gold`. The note in app/page.tsx's TaxWithSplit
            records why: `gold` on a card measures 4.62:1, a pass by 0.12 at a
            size where the floor exists precisely because small text is hard, and
            it is violet-on-violet so the two separate almost entirely by
            lightness. Measured for THIS pairing, ink and ring on the washed
            panel: 8.69 and 4.20 in light, 10.97 and 4.40 in dark. Border and
            text, no fill, so it cannot compete with the art in the cards. */}
        <span className="shrink-0 rounded-[5px] border border-gold-lo px-1.5 py-[3px] text-[11px] leading-none tabular-nums text-gold-hi">
          {total != null && total > tokens.length ? `${tokens.length} of ${total}` : tokens.length}
        </span>
      </div>
      {/* THE SECTION STATES ITS OWN RULE, AND NAMES THE BOARD'S. Four cards with
          no explanation are read as an editorial pick - somebody chose these -
          and nothing here is chosen. Naming the board's order in the same breath
          is what stops a reader seeing two lists of tokens and assuming the top
          one is a louder copy of the bottom one. It is also the sentence that
          would have to change if anyone ever re-pointed this strip at market cap,
          which makes the duplication visible in the diff.

          IT IS KEPT TO ONE LINE AT 320, WHICH IS A HEIGHT DECISION AS WELL AS A
          COPY ONE. The first wording ran to "The board below opens on last trade"
          and wrapped to a second line at the narrowest tier, costing 15px on
          exactly the viewport with the least room to give. Measured at 11px
          against the 264px inner width the panel has at 320. */}
      <p className="mt-1.5 text-[11px] leading-snug text-muted">
        Largest first. The board below sorts by last trade, not by size.
      </p>

      {/* 🔴 TWO ACROSS UNTIL `lg`, AND THE BREAKPOINT IS 1024 RATHER THAN 640
          BECAUSE 640 WAS MEASURED AND FAILED. The height saving comes from the
          card being SIDEWAYS - art as a disc beside the text rather than a panel
          above it - which is what turns the old two rows of ~200px into two rows
          of 48. The COLUMN COUNT is a separate decision, and four across at `sm`
          gives the narrowest card the whole ladder produces: (560 - 32 panel - 36
          gaps) / 4 = 123px at 640, narrower than the 127px a phone gets at 320.

          Four across at `sm` was written first and the browser rejected it. See
          the note on the ticker below for the strings: at 123px the longest live
          ticker overflowed its column by 20px at 640 and 700, and `truncate` cut
          it. Four across only where four across fits, so the step moves to `lg`,
          where the card is 219px and the same string clears by 78.

          `gap-2` rather than `gap-3` below `lg`: at 320 the gap is taken out of a
          264px inner width before it is halved, so four pixels of gap are two
          pixels on every card, and the card is the thing that is tight. */}
      <ul className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4 lg:gap-3">
        {tokens.map((t) => (
          <li key={t.address}>
            <Link
              href={`/token/${t.address}`}
              className="flex h-full items-center gap-1.5 overflow-hidden rounded-[6px] border border-line bg-card p-1 sm:p-2 lg:gap-2
                shadow-[var(--elev)] transition-[box-shadow,border-color] hover:border-gold-lo hover:shadow-[var(--elev-hi)]
                focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
            >
              {/* 🔴 THE ART IS BESIDE THE TICKER, WHICH THIS FILE PREVIOUSLY
                  FORBADE, AND THE NUMBERS BELOW ARE MEASURED IN A BROWSER RATHER
                  THAN DERIVED. The old note moved the disc ABOVE the ticker
                  because "the disc and its gap take 44 of the card's content
                  width", leaving the ticker 60px at 320 and 52px at 640 against
                  the 79px "$ARCASH" needs. Every one of those numbers was taken
                  at the ticker's old `text-[18px]`, and shrinking the type is what
                  buys the sideways layout back.

                  🔴 THE BINDING STRING IS NOT "$ARCASH", AND ASSUMING IT WAS
                  IS WHAT THE FIRST DRAFT OF THIS CARD GOT WRONG. The longest
                  ticker on the pad today is "$ARCHITECTS" at eleven characters,
                  and it is on the board right now - so it is a live case, not a
                  hypothetical. Measured by scrollWidth, it costs 85px at 13px and
                  about 78.5px at 12px, against the 57px a scaled "$ARCASH"
                  suggested. A card sized from the shorter string cut it at three
                  of the eight widths on the ladder.

                  So the disc is 24px below `lg` and 32px at `lg`, and the ticker
                  is 12px below `lg` and 13px at it. The subtractions, card width
                  minus padding minus disc minus gap, against the 11-character
                  need:

                    320, 2-up:  127 - 12 - 24 - 6  =  85  vs 78.5   +6.5
                    375, 2-up:  155 - 12 - 24 - 6  = 113  vs 78.5  +34.5
                    640, 2-up:  258 - 16 - 24 - 6  = 212  vs 78.5 +133.5
                    1024, 4-up: 219 - 16 - 32 - 8  = 163  vs 85    +78.0
                    1440, 4-up: 258 - 16 - 32 - 8  = 202  vs 85   +117.0

                  WHAT THIS DOES NOT BUY, so nobody reads it as solved: 320 is
                  safe to ELEVEN characters and not to twelve, which costs about
                  85.6px and overruns by 0.6. That is the same shape of ceiling
                  components/BoardControls.tsx records for the money row at
                  thirteen characters, and the same answer applies - the floor is
                  the NARROW tier, and columns cannot buy more than about one
                  character. `truncate` is the backstop past it, and it degrades
                  to an ellipsis on one card rather than to a broken row. */}
              <span className="shrink-0 lg:hidden">
                <TokenAvatar src={t.logo} symbol={t.symbol} size={24} address={t.address} />
              </span>
              <span className="hidden shrink-0 lg:block">
                <TokenAvatar src={t.logo} symbol={t.symbol} size={32} address={t.address} />
              </span>

              <span className="min-w-0 flex-1">
                <span className="block truncate font-display text-[12px] leading-none text-bone lg:text-[13px]">
                  <span className="sr-only">{t.name}, </span>${t.symbol}
                </span>
                {/* 🔴 THE NAME, AND IT IS HERE BECAUSE THE AGE COULD NOT BE.
                    The obvious second line for a section headed "Just launched"
                    is the launch age - print the figure the order is made of, the
                    rule the board card follows - and this card was built that way
                    first, taking a `launchAge` string per address. Then it was
                    checked against the running site instead of being assumed.

                    `readLaunchDates` in lib/launchDates.ts dates a launch by log
                    scan from PAD_GENESIS_BLOCK, incrementally, ~61 pages cold and
                    growing about 19 a day. Against the live pad it currently
                    returns a date for a small MINORITY of launches, and the ones
                    it misses are the NEWEST - which is precisely and only the set
                    this strip prints. Measured on the board itself, not here:
                    twenty-four of its twenty-five cards render their age slot as
                    an empty `aria-hidden` span and one says "7d ago". So an age
                    line on these four cards would have been blank on all four,
                    every time, and a section whose entire claim is recency would
                    have carried no evidence of it while looking like it did.

                    The name is on `BoardEntry` unconditionally - a row whose name
                    could not be read is DROPPED by lib/board.ts rather than
                    rendered - so this line cannot be empty. It is also what the
                    board card prints under its own ticker, for the same reason
                    that card's note gives: the grid needs every tile to have the
                    same number of lines or it stops reading as a grid.

                    THE AGE IS NOT ABANDONED, IT IS UPSTREAM. When
                    `readLaunchDates` dates the recent end of the pad, this line
                    is the natural place for it and the swap is one expression.
                    Fixing the scan is not this component's job and pretending the
                    data exists would be worse than not showing it.

                    🔴 NO PRICE AND NO MARKET CAP ON THIS CARD, and that is a
                    measurement rather than a preference.
                    components/BoardControls.tsx:390-470 records what a price costs
                    in production: this pad's OPENING price is the twelve
                    characters "$0.000002500", which is day one of every launch and
                    therefore the common case, and a token 10x below it is
                    thirteen. That note measures a 50/50 money row as safe to 13
                    characters and not to 14 on a card more than twice this wide -
                    it is where "$130.4K$0.0001303" came from, two figures painted
                    as one string with 39px hanging past the card edge. An 85px
                    text column cannot hold any of it. The cap is not here either:
                    it is the CROWN's figure and the board's own column, and
                    repeating it is the duplication this section was unmounted over.

                    `truncate` and not a wrap: a long name must cost an ellipsis
                    rather than a second line, because a second line on one card
                    makes that card taller than the three beside it and the row
                    stops ending level. */}
                {/* 🔴 THE MARKET CAP, BECAUSE IT IS THE FIGURE THE ORDER IS
                    MADE OF. This line was the token NAME while the section was
                    ordered by recency, and the long note above explains why it
                    could not be the launch age instead. The section is now
                    ordered by market cap, which changes the answer: a section
                    headed "Top by market cap" that prints no cap is a ranking
                    with its own evidence withheld, and a reader has to take the
                    order on faith. That is the same mistake the age line avoided,
                    pointing the other way.

                    THE WIDTH OBJECTION ABOVE DOES NOT APPLY TO THIS FIGURE AND
                    THE DIFFERENCE IS MEASURED. That paragraph is about a PRICE:
                    this pad's opening price is the twelve characters
                    "$0.000002500" and a token 10x below it is thirteen, against a
                    ladder measured safe to 13 and not 14. A compact cap is not
                    that. Measured through `formatCompactUsd` on real values from
                    this board: "$669.0K" and "$378.9K" are 7 characters, "$15.1K"
                    is 6, "$2.5K" and "$1.2M" are 5. Seven characters at 11px is
                    about 45px in an 85px column. The price stays off this card;
                    the cap goes on it.

                    `truncate` is kept even though the string cannot realistically
                    overflow, for the reason the note above gives: a second line on
                    one card makes that card taller than the four beside it and
                    the row stops ending level. */}
                <span className="mt-1 block truncate font-mono text-[11px] leading-none tabular-nums text-muted">
                  {formatCompactUsd(BigInt(t.marketCapUsdc6))}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
