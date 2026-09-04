import Link from "next/link";
import {BoardControls, type BoardRow} from "@/components/BoardControls";
import {GraduatedSeal} from "@/components/GraduatedSeal";
import {KingOfTheHill, type KingToken} from "@/components/KingOfTheHill";
import {readBoard, type BoardEntry} from "@/lib/board";
import {ProgressBar} from "@/components/ProgressBar";
import {TokenAvatar} from "@/components/TokenAvatar";
import {formatCompactUsd, formatTokenPrice} from "@/lib/arc";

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
      <div className="mb-1.5 flex items-baseline justify-between">
        <span className="text-[10px] uppercase tracking-[0.09em] text-gold-lo">Left the curve</span>
        <span className="text-[11px] text-muted">Uniswap v3</span>
      </div>
      <div className="h-[3px] rounded-[2px] bg-gold-lo/40" />
    </div>
  );
}

/// One card. Every value on it is a chain read: market cap and price from the
/// pool, boarding from where the tick sits between launch and bond, graduated
/// from the Portal's latched flag. There is no 24h change, because Arc has no
/// price history to compute one from.
function TokenCard({token}: {token: BoardEntry}) {
  const {address, name, symbol: ticker, graduated, logo} = token;

  return (
    // The whole card is one link, per the design system: a board of cards that
    // cannot be opened is not a board. The link wraps rather than overlays, so
    // there is a single tab stop and the accessible name is the card's own
    // text. It sets no position of its own, which keeps the article the seal's
    // positioning ancestor and leaves the graduated z-10 working as written.
    <Link
      href={`/token/${address}`}
      className="block rounded-card focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
    >
      <article
        className={[
          "relative rounded-card bg-card p-4 transition-colors duration-[120ms] lg:p-5",
          graduated
            ? // The gold border and the seal are the entire graduated treatment.
              // z-10 lifts the card above its later siblings so the overhanging
              // seal is not painted over by the next card in the row.
              "z-10 border border-gold"
            : "border border-line hover:border-gold-lo",
        ].join(" ")}
      >
        {graduated && (
          <>
            <GraduatedSeal uid={address} corner />
            {/* The seal is decorative once the card says this in text. */}
            <span className="sr-only">Graduated, this token has left the bonding curve.</span>
          </>
        )}

        {/* Right padding on a graduated card keeps a long ticker out from under
            the seal; truncate is the backstop for one longer than that. */}
        <div className={`flex items-center gap-3 ${graduated ? "pr-11" : ""}`}>
          {/* The token's own art when it has any, and the two-letter monogram
              disc when it does not. TokenAvatar already owns that fallback,
              including the case where a URL resolves but the image 404s, so the
              board no longer hardcodes the monogram and no longer draws one for
              tokens that DO have a logo. */}
          <TokenAvatar src={logo} symbol={ticker} size={32} address={address} />
          <h3 className="min-w-0 truncate font-display text-[20px] leading-none text-bone">
            <span className="sr-only">{name}, </span>${ticker}
          </h3>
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
        </div>

        <div className="mt-4">
          {graduated ? (
            <LeftTheCurveRow />
          ) : (
            <ProgressBar label="Boarding" pct={(token.boardingBps ?? 0) / 100} />
          )}
        </div>
      </article>
    </Link>
  );
}

/// Every field here is read from chain. There is deliberately no 24h change,
/// no 24h volume and no launch time: none of the three is available on Arc, and
/// carrying them was only possible while the board was invented.
const toRow = (t: BoardEntry): BoardRow => ({
  address: t.address,
  marketCapUsdc6: t.marketCapUsdc6,
  boardingBps: t.boardingBps ?? 0,
  graduated: t.graduated,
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
  const reason: "climbing" | "largest" = climbing.length > 0 ? "climbing" : "largest";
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
  const live = entries.map(toRow);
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
                and the headline wins. Nothing is lost there, since the same
                token is the first card on the board immediately below. */}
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
        <BoardControls
          rows={live}
          cards={Object.fromEntries(
            entries.map((t) => [t.address, <TokenCard key={t.address} token={t} />])
          )}
        />
      )}
    </main>
  );
}
