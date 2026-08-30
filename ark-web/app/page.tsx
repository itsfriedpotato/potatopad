import Image from "next/image";
import Link from "next/link";
import {BoardControls, type BoardRow} from "@/components/BoardControls";
import {GraduatedSeal} from "@/components/GraduatedSeal";
import {KingOfTheHill, type KingToken} from "@/components/KingOfTheHill";
import {ProgressBar} from "@/components/ProgressBar";
import {formatCompactUsd} from "@/lib/arc";

/// What one row of the board looks like. No contracts are wired yet, so the
/// list below is invented, but the shape is what a real read hands back:
/// market cap as a bigint at the 6-decimal USDC scale that lib/arc.ts formats,
/// and the two rates as signed integer basis points, because a float that
/// round-trips through JSON drifts and these end up in a sorted column.
type BoardToken = {
  address: `0x${string}`;
  /// Full name. Not drawn on the card, but announced with the ticker, so a
  /// screen reader gets "Gopher Wood" rather than nine spelled-out letters.
  name: string;
  /// Bare symbol, no leading $. The $ is presentation and belongs in the view.
  ticker: string;
  marketCapUsdc6: bigint;
  /// Traded value over 24h, both sides, 6dp. Derivable from the pool's Swap
  /// events without an indexer, which matters because GeckoTerminal does not
  /// index Arc.
  volume24hUsdc6: bigint;
  change24hBps: number;
  /// Unix seconds. Sorting by "newest" needs a launch time, and boardingBps is
  /// not a proxy for it: a slow launch can sit below a fast one for days.
  launchedAt: number;
  /// Bonding-curve fill, 0 to 10_000.
  boardingBps: number;
  /// Derivable from boardingBps === 10_000, but a real read returns it on its
  /// own: graduation is the Uniswap pool existing, not the curve arithmetic.
  graduated: boolean;
};

/// PLACEHOLDER DATA. Ordered the way an indexer returns it, most recently
/// traded first, which is why the market caps are not monotonic. Swapping this
/// for a live read should touch nothing below it.
///
/// Every cap here is above $1,000 on purpose: formatCompactUsd prints two
/// decimals below that ($864.00) where the design system asks for $864, and
/// that belongs in lib/arc.ts as a shared fix rather than a second formatter
/// on this page.
const BOARD_TOKENS: readonly BoardToken[] = [
  {
    address: "0x8a3f1c9d4e2b7a6058c1d0e4f9b3a2c7d6e5f401",
    name: "Cubit",
    ticker: "CUBIT",
    marketCapUsdc6: 1_284_500_000_000n,
    volume24hUsdc6: 398195000000n,
    launchedAt: 1788026400,
    change24hBps: 624,
    boardingBps: 10_000,
    graduated: true,
  },
  {
    address: "0x4d92e07b1a3c5f88b604c9d2e7f1a03b6c8d2e5a",
    name: "Gopher Wood",
    ticker: "GOPHER",
    marketCapUsdc6: 61_400_000_000n,
    volume24hUsdc6: 47278000000n,
    launchedAt: 1787943600,
    change24hBps: -318,
    boardingBps: 8_740,
    graduated: false,
  },
  {
    address: "0xc1075b3e9a42f86d0cb571e3249fa8d60b7c3f91",
    name: "Ararat",
    ticker: "ARARAT",
    marketCapUsdc6: 38_900_000_000n,
    volume24hUsdc6: 5446000000n,
    launchedAt: 1788022800,
    change24hBps: 1_842,
    boardingBps: 6_120,
    graduated: false,
  },
  {
    address: "0x2f68d40a7e15c3b94682fa5d30e19c07b84a6fd2",
    name: "Olive Dove",
    ticker: "DOVE",
    marketCapUsdc6: 27_450_000_000n,
    volume24hUsdc6: 14274000000n,
    launchedAt: 1787770800,
    change24hBps: 405,
    boardingBps: 4_980,
    graduated: false,
  },
  {
    address: "0x9b40c72d63f508a1de7934b26e8f15c0a7d3924b",
    name: "Raven",
    ticker: "RAVEN",
    marketCapUsdc6: 412_000_000_000n,
    volume24hUsdc6: 24720000000n,
    launchedAt: 1788028200,
    change24hBps: -472,
    boardingBps: 10_000,
    graduated: true,
  },
  {
    address: "0x06e93a5c8bd14720f69db30e71a4c8526f1be73d",
    name: "Wojak Afloat",
    ticker: "WOJAK",
    marketCapUsdc6: 19_800_000_000n,
    volume24hUsdc6: 18612000000n,
    launchedAt: 1787425200,
    change24hBps: -1_104,
    boardingBps: 3_660,
    graduated: false,
  },
  {
    address: "0xb715824fa36e09d8c25b3f74e0912a6d8cf5401e",
    name: "Missed The Boat",
    ticker: "UNICORN",
    marketCapUsdc6: 14_200_000_000n,
    volume24hUsdc6: 3266000000n,
    launchedAt: 1787986800,
    change24hBps: 12_480,
    boardingBps: 2_870,
    graduated: false,
  },
  {
    address: "0x53ac91062fd7b4680e3a95c17df248b0619e2c87",
    name: "Rain Check",
    ticker: "RAINCHK",
    marketCapUsdc6: 9_640_000_000n,
    volume24hUsdc6: 3952400000n,
    launchedAt: 1787857200,
    change24hBps: 0,
    boardingBps: 1_930,
    graduated: false,
  },
  {
    address: "0xe2740b965d3fa8417c0962df8b15e43ac7509d26",
    name: "Forty Days",
    ticker: "FLOOD",
    marketCapUsdc6: 7_310_000_000n,
    volume24hUsdc6: 4970800000n,
    launchedAt: 1788008400,
    change24hBps: 268,
    boardingBps: 1_180,
    graduated: false,
  },
  {
    address: "0x30c86f12a95e840bd3761f924ce80ab527d963f1",
    name: "Plank Holder",
    ticker: "PLANK",
    marketCapUsdc6: 5_050_000_000n,
    volume24hUsdc6: 555500000n,
    launchedAt: 1788029100,
    change24hBps: -2_015,
    boardingBps: 640,
    graduated: false,
  },
];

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

function TokenCard({token}: {token: BoardToken}) {
  const {address, name, ticker, graduated} = token;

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
          {/* Two letters, not one. The design system's avatar fallback (4.3) is
              the gold-lo disc carrying the first two letters of the ticker.
              Two still collide here, RAVEN and RAINCHK both reading RA, but the
              disc is aria-hidden decoration sitting beside the full $TICKER,
              so it is a monogram rather than an identifier. */}
          <span
            aria-hidden="true"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-line bg-gold-lo font-display text-[17px] leading-none text-gold-hi"
          >
            {ticker.slice(0, 2)}
          </span>
          <h3 className="min-w-0 truncate font-display text-[20px] leading-none text-bone">
            <span className="sr-only">{name}, </span>${ticker}
          </h3>
        </div>

        {/* Label row and value row as one two-column grid, so the two columns
            stay locked to each other however wide the card gets. */}
        <div className="mt-5 grid grid-cols-2 gap-x-3 gap-y-1">
          <span className="text-[10px] text-muted">Market Cap</span>
          <span className="text-right text-[10px] text-muted">24h Change</span>
          {/* 13px at xl, where five columns leave each value about 78px to live
              in and a caret plus "+124.8%" wraps to two lines at 14px, which
              pushes that one card taller than the rest of its row. */}
          <span className="whitespace-nowrap text-[14px] font-medium tabular-nums text-bone xl:text-[13px]">
            {formatCompactUsd(token.marketCapUsdc6)}
          </span>
          <span className="whitespace-nowrap text-right text-[14px] font-medium tabular-nums xl:text-[13px]">
            <ChangeValue bps={token.change24hBps} />
          </span>
        </div>

        <div className="mt-4">
          {graduated ? (
            <LeftTheCurveRow />
          ) : (
            <ProgressBar label="Boarding" pct={token.boardingBps / 100} />
          )}
        </div>
      </article>
    </Link>
  );
}

const toRow = (t: BoardToken): BoardRow => ({
  address: t.address,
  ticker: t.ticker,
  marketCapUsdc6: t.marketCapUsdc6.toString(),
  volume24hUsdc6: t.volume24hUsdc6.toString(),
  change24hBps: t.change24hBps,
  boardingBps: t.boardingBps,
  graduated: t.graduated,
  launchedAt: t.launchedAt,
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
const KING: KingToken | null = (() => {
  const climbing = BOARD_TOKENS.filter((t) => !t.graduated);
  if (climbing.length === 0) return null;
  const best = [...climbing].sort(
    (a, b) =>
      b.boardingBps - a.boardingBps ||
      (b.marketCapUsdc6 > a.marketCapUsdc6 ? 1 : b.marketCapUsdc6 < a.marketCapUsdc6 ? -1 : 0) ||
      a.address.localeCompare(b.address)
  )[0];
  return {
    address: best.address,
    name: best.name,
    ticker: best.ticker,
    imageUrl: null,
    marketCapUsdc6: best.marketCapUsdc6.toString(),
    boardingBps: best.boardingBps,
  };
})();


export default function BoardPage() {
  return (
    <main className="mx-auto max-w-[1180px] px-4 sm:px-10">
      <section className="pt-8">
        {/* Sized from the artwork rather than picked. hero-ark-full.png is the
            full 1024x1024 painting, so object-cover scales it to the content
            width and the box height decides how much of the canvas is on show.

            It steps 180/215/255 rather than using an aspect ratio, because a
            square aspect would make the hero as tall as the viewport on desktop
            and the band is the point: the interesting third of this painting is
            horizontal. Kept deliberately shallow so the board itself is above
            the fold; a hero that fills the screen makes a launchpad look like a
            brochure. */}
        <div className="relative h-[180px] overflow-hidden rounded-[12px] border border-line sm:h-[215px] lg:h-[255px]">
          {/* Framed on the subject, not on the frame. The ark sits between
              roughly 33% and 59% down this canvas, so the window is centred at
              53%. That deliberately clips the top of the roof: letting the hull
              run off the top edge makes it read as bigger than the frame, where
              fitting the whole roofline in shrinks the ark into a distant object
              with sky above it. The gangplank procession and the crowns of the
              foreground memes carry the bottom edge.

              The band above 33% is storm sky and bare branches. It reads as
              atmosphere at full size and as empty grey in a short banner, which
              is what the previous framing was spending its height on.

              preload, not priority: priority is deprecated as of Next 16. */}
          <Image
            src="/brand/hero-ark-full.png"
            alt=""
            fill
            preload
            sizes="(max-width: 1180px) 100vw, 1100px"
            className="object-cover object-[50%_53%]"
          />
          {/* The scrim runs across at desktop, where there is room to the left
              of the ark, and turns to run up the frame on narrow screens, where
              there is not and the type drops to the bottom instead. */}
          <div className="absolute inset-0 bg-gradient-to-t from-page/95 via-page/70 via-45% to-page/5 sm:bg-gradient-to-r sm:from-page/94 sm:via-page/40 sm:via-48% sm:to-transparent" />
          <div
            aria-hidden="true"
            className="absolute inset-0 opacity-[0.04] mix-blend-overlay"
            style={{backgroundImage: HERO_GRAIN}}
          />

            {/* Over the hull on the right, which is the one large flat passage in
                the painting with nothing happening in it. Hidden below lg: under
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
                <KingOfTheHill token={KING} />
              </div>
            </div>

          {/* Shadowed rather than scrimmed harder. The type crosses the meme
              procession, which is midtone, so a heavier gradient would be
              needed to carry it and that buys legibility by hiding the picture.
              A shadow costs the artwork nothing. */}
          <div
            className="absolute inset-0 flex flex-col justify-end px-5 pb-5 sm:justify-center sm:px-12 sm:pb-0"
            style={{textShadow: "0 2px 18px rgba(10,12,16,0.95), 0 1px 3px rgba(10,12,16,0.9)"}}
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
      <BoardControls
        rows={BOARD_TOKENS.map(toRow)}
        cards={Object.fromEntries(
          BOARD_TOKENS.map((t) => [t.address, <TokenCard key={t.address} token={t} />])
        )}
      />
    </main>
  );
}
