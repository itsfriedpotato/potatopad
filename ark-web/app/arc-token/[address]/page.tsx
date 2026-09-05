import fs from "node:fs";
import path from "node:path";
import {cache} from "react";
import Link from "next/link";
import type {Metadata} from "next";

import {AdvancedChart} from "@/components/AdvancedChart";
import {HolderTable} from "@/components/HolderTable";
import {TradeFeed} from "@/components/TradeFeed";
import {LiveMarketCap, LiveTokenPrice} from "@/components/ArcTokenLive";
import {OffChainSeal} from "@/components/OffChainSeal";
import {TokenAvatar} from "@/components/TokenAvatar";
import {formatCompactUsd, formatUsd} from "@/lib/arc";
import {CopyAddress} from "@/app/token/[address]/CopyAddress";
import {SwapPanel} from "./SwapPanel";

/* ------------------------------------------------------------------------- *
 * A token that exists on Arc, not a token launched here.
 *
 * The LAYOUT deliberately mirrors app/token/[address]: same header cluster,
 * same two-column grid with a sticky 340px aside, same card order down the left
 * column, same type scale. Two token pages on one site that look like different
 * products is the complaint this answers.
 *
 * The CONTENT is not the same page and cannot be. That one is built out of
 * state only an Argus token has - buy and sell tax, dividends, swapback, a
 * bonding curve to graduate from - and it also carries a price chart and a 24h
 * change that come from placeholder constants at the top of its file. None of
 * that exists for an arbitrary Arc token, and nothing on this chain will sell
 * it to us: there is no indexer, and our own scan records one price per pass.
 * So the slots are honoured and their contents are replaced by what we can
 * actually stand behind. Every departure below says which slot it is standing
 * in and why the original could not be copied.
 *
 * THE RENDER comes entirely from public/arc-tokens.json, the periodic chain
 * scan, and makes no chain read of its own. That scan is manual and slow, so
 * this page was routinely serving figures four days old under a red "stale"
 * flag, which was honest and not much use. Price and market cap are now
 * corrected in the browser from /api/live-prices - the same shared cursor
 * /tokens already polls, so the correction costs the chain nothing this site was
 * not already spending. Liquidity, 24h volume and the whole token LIST still
 * come from the snapshot and still go stale with it; see components/ArcTokenLive
 * for why those three could not travel with the other two, and the note under
 * the stats grid for where a reader is told.
 * ------------------------------------------------------------------------- */

/// No generateStaticParams on purpose. Baking a page per indexed token, 544 of
/// them today, freezes every price at whatever the index held that morning, and
/// the set of tokens changes between scans.
///
/// That absence, not the revalidate below, is what keeps this route fresh. Next
/// only enables ISR on a dynamic segment when generateStaticParams hands it
/// params to bake, so with none the route renders on demand: `next build`
/// prints it as `ƒ`, and prerender-manifest.json lists no dynamicRoutes at all.
///
/// Measured under `next start`, not assumed. Requesting one token, editing its
/// name in the JSON, then requesting the SAME url again returns the edited name
/// on the very next request, and no x-nextjs-cache header appears. So the file
/// is re-read every time and the export below is inert here. It is kept anyway,
/// as a stated ceiling in case a host does cache an on-demand render, and
/// because a later generateStaticParams would make it bite immediately.
///
/// Do NOT read this as the same situation as app/tokens/page.tsx, whose own
/// comment calls its revalidate load-bearing and is right to: that page is a
/// static `○` with an initialRevalidateSeconds in the manifest. The sibling
/// app/token/[address] has no revalidate export and builds identically dynamic,
/// which is the cleanest proof that the export is not what makes a route `ƒ`.
export const revalidate = 300;

type ArcToken = {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  totalSupply: string;
  /// USDC 6dp-units per whole token, scaled by 1e18. Divide by 1e24 for
  /// dollars, which is what formatTokenPrice does. All amounts stay strings:
  /// a bigint cannot cross into a client component, and a market cap in 6dp
  /// units passes 2^53 at about $9bn.
  priceUsdc6X18: string;
  marketCapUsdc6: string;
  liquidityUsdc6: string;
  pool: string;
  fee: number;
  createdBlock: number;
  /// Not emitted by the indexer yet, and optional rather than pending: every
  /// row in today's index is missing it. When it lands it takes a stat slot;
  /// until then the stats row is one narrower. Absent is never rendered as
  /// zero, which would be a measurement nobody took.
  volume24hUsdc6?: string;
  /// Prices the pool actually printed, replayed from Uniswap Swap events over
  /// the last seven days. Optional and usually absent: only about 26 pools trade
  /// chain-wide in a given 10,000-block window, so most tokens genuinely have
  /// nothing to plot and the chart renders its empty state rather than a line.
  priceSeries?: {t: number; p: string}[];
  /// Optional, and permanently so: only about two thirds of indexed tokens
  /// expose any metadata at all. The page has to look finished without these,
  /// not degraded.
  image?: string | null;
  description?: string | null;
  links?: {x?: string; telegram?: string; website?: string};
};

type Index = {
  generatedAtBlock: string;
  generatedAt?: string;
  minLiquidityUsdc6?: string;
  tokens: ArcToken[];
};

const EXPLORER = "https://arc-scan.org";

const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi";

/// cache() dedupes the read between generateMetadata and the render, which are
/// two separate calls into this module for one request. It does not persist
/// across requests, so a regenerated index is still picked up on the next one.
const loadIndex = cache((): Index | null => {
  try {
    const file = path.join(process.cwd(), "public", "arc-tokens.json");
    return JSON.parse(fs.readFileSync(file, "utf8")) as Index;
  } catch {
    return null;
  }
});

/// `0[xX]`, not `0x`. viem's own isAddress insists on a lowercase prefix, and
/// so did the first version of this, which meant pasting an address out of
/// something that upper-cased the whole string landed on a page telling the
/// reader "that is not a contract address" about an address. Nothing downstream
/// cares: a hit renders the index's own canonical lowercase copy, and a miss
/// only echoes 40 hex characters back.
const isAddress = (a: string) => /^0[xX][0-9a-fA-F]{40}$/.test(a);

/// The index stores lowercase. A URL can carry a checksummed address, and both
/// have to land on the same page. A linear scan over a few hundred rows costs
/// nothing, and a module-scope Map would go stale the moment the index is
/// regenerated under a running server.
function findToken(index: Index, address: string): ArcToken | null {
  const wanted = address.toLowerCase();
  return index.tokens.find((t) => t.address.toLowerCase() === wanted) ?? null;
}

/// Token metadata is written by whoever deployed the token, so it is hostile
/// input. Collapse the whitespace it could otherwise use to draw shapes in our
/// layout, and cap the length so it cannot push the page around.
function cleanText(raw: unknown, max = 400): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.replace(/\s+/g, " ").trim();
  if (!s) return null;
  return s.length > max ? `${s.slice(0, max).trimEnd()}...` : s;
}

/// Same reasoning, sharper teeth: an href out of that metadata is a live XSS
/// vector if it carries a javascript: scheme. Parse it and accept only http
/// and https; anything unparseable is dropped.
///
/// No row in today's index trips this, and that is the indexer's doing rather
/// than luck: it filters deployer URIs on the way in, including the loopback
/// one this chain carries. So this is the second line of defence, kept because
/// the file it reads is regenerated by a tool whose output this page should not
/// take on trust.
function httpUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/// Whole tokens, from base units. Printed so a reader can check the market cap
/// against the price rather than taking it on faith.
function formatSupply(totalSupply: string, decimals: number): string | null {
  try {
    const dp = Number.isInteger(decimals) && decimals >= 0 && decimals <= 36 ? decimals : 18;
    const whole = BigInt(totalSupply) / 10n ** BigInt(dp);
    const n = Number(whole);
    // Past 1e15 the compact suffixes stop meaning anything to a reader, and
    // Number has lost digits by then anyway, so print the exact figure.
    if (n >= 1e15) return whole.toLocaleString("en-US");
    if (n >= 1e12) return `${(n / 1e12).toFixed(n % 1e12 === 0 ? 0 : 1)}T`;
    if (n >= 1e9) return `${(n / 1e9).toFixed(n % 1e9 === 0 ? 0 : 1)}B`;
    if (n >= 1e6) return `${(n / 1e6).toFixed(n % 1e6 === 0 ? 0 : 1)}M`;
    return whole.toLocaleString("en-US");
  } catch {
    return null;
  }
}

/// Written exactly the way components/TokenIndex.tsx writes a fee, so the two
/// pages can never disagree about what a fee tier is called. Note the table has
/// no fee COLUMN: it dropped one because nearly every Arc pool is the 1% tier,
/// and the format now survives there only in the pool cell's title attribute.
/// Today's index carries two tiers, 10000 and 3000, so the tier is worth a stat
/// here even though it was not worth a column there.
const formatFee = (fee: number) => `${(fee / 10_000).toFixed(fee % 10_000 === 0 ? 0 : 2)}%`;

/// A 6dp USDC amount the index may or may not carry, as a bigint or nothing.
///
/// String in, because that is how every amount in this file crosses: a 6dp
/// figure passes 2^53 at about $9bn and a JSON number would already have lost
/// digits by the time it got here. Anything that is not a parseable
/// non-negative integer string is treated as absent, so a field that arrives
/// malformed drops the stat instead of throwing the page away.
function optionalUsdc6(raw: string | undefined): bigint | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const v = BigInt(raw);
    return v < 0n ? null : v;
  } catch {
    return null;
  }
}

const LINK_FIELDS = [
  {key: "website", label: "Website"},
  {key: "x", label: "X"},
  {key: "telegram", label: "Telegram"},
] as const;

/* --------------------------------- pieces --------------------------------- */

function Eyebrow({children}: {children: React.ReactNode}) {
  return <span className="text-[10px] uppercase tracking-[0.09em] text-gold">{children}</span>;
}

/// min-w-0 and break-words apply to every stat in the row.
///
/// They were added for Supply, which used to carry the token's ticker and so
/// could hold a 20-character unbreakable run from a deployer-chosen symbol. That
/// ticker is gone and every value here is now a short formatted number, so these
/// classes currently do nothing.
///
/// They stay anyway, because the failure they prevent is bad and silent: a grid
/// item defaults to min-width:auto and refuses to shrink below its longest
/// unbreakable run, so one long value pushes the card past a phone viewport and
/// the whole page scrolls sideways. The next stat added here gets that for free
/// rather than rediscovering it on a phone.
function Stat({label, value}: {label: string; value: React.ReactNode}) {
  return (
    <div className="min-w-0">
      <Eyebrow>{label}</Eyebrow>
      <p className="mt-1.5 break-words text-[19px] tabular-nums text-bone">{value}</p>
    </div>
  );
}

function Card({className = "", children}: {className?: string; children: React.ReactNode}) {
  return <section className={`rounded-card border border-line bg-card p-6 ${className}`}>{children}</section>;
}

function OutLink({href, children}: {href: string; children: React.ReactNode}) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener"
       className={`inline-flex items-center gap-1 text-[12px] text-muted transition-colors hover:text-gold-hi ${FOCUS}`}>
      {children}
      <span aria-hidden>&#8599;</span>
    </a>
  );
}

/* -------------------------------- metadata -------------------------------- */

// Next 16: route params arrive as a Promise, here as well as in the page.
export async function generateMetadata({params}: {params: Promise<{address: string}>}): Promise<Metadata> {
  const {address} = await params;
  const index = loadIndex();
  const token = index && isAddress(address) ? findToken(index, address) : null;

  if (!token) {
    // noindex on both misses. This route answers 200 for every well-formed
    // address, because a page cannot set a 404 status while rendering its own
    // body, and calling notFound() would hand the reader app/not-found.tsx,
    // whose copy asserts the page does not exist. That is the wrong claim here
    // and the reason for the inline states below. The cost of keeping them is a
    // soft 404 on an unbounded URL space, which is precisely what noindex is
    // for: nothing links to these, and nothing should collect them.
    const robots = {index: false, follow: false};
    // Two different misses, and the titles have to say which. "Not in the
    // index" against a typo'd URL would read as a claim about a token that was
    // never asked for.
    return isAddress(address)
      ? {
          title: "Token not in the index · Argus",
          description: "This address has no entry in the Arc token index.",
          robots,
        }
      : {
          title: "Not an address · Argus",
          description: "That is not a contract address on Arc.",
          robots,
        };
  }

  const symbol = token.symbol || "?";
  const name = token.name || symbol;
  return {
    // Plenty of Arc tokens name themselves after their ticker, and
    // "Architects ($Architects)" reads as a bug rather than a title.
    title: `${name === symbol ? name : `${name} ($${symbol})`} · Arc token · Argus`,
    description:
      cleanText(token.description, 155) ??
      `${name} on Arc. Price, market cap, liquidity and Uniswap v3 pool, from the Argus token index.`,
  };
}

/* ------------------------------ missing states ----------------------------- */

/// Not "this token does not exist". The index only holds tokens with a Uniswap
/// v3 pool quoted in USDC holding at least the floor, so a real, live, actively
/// traded token can be legitimately absent. Telling a reader their token is
/// fake would be both wrong and the kind of wrong that costs trust.
///
/// This is also why the route does not call notFound(): app/not-found.tsx says
/// the page never boarded and is under forty days of water, which is a claim
/// about existence and exactly the claim that must not be made here.
function NotIndexed({address, index}: {address: string; index: Index | null}) {
  const valid = isAddress(address);
  const floor = index?.minLiquidityUsdc6 ? formatUsd(BigInt(index.minLiquidityUsdc6), 0) : "$100";

  return (
    <main className="mx-auto max-w-[1180px] px-4 sm:px-10 py-12">
      <h1 className="font-display text-[34px] leading-tight text-bone">
        {valid ? "Not in the index" : "Not an address"}
      </h1>

      {valid ? (
        <>
          <div className="mt-4">
            <CopyAddress address={address} />
          </div>
          <p className="mt-5 max-w-[68ch] text-[14px] leading-relaxed text-muted">
            We hold no entry for this address. That is a statement about our index, not about the
            token: the index is a periodic scan of Uniswap v3 pools quoted in USDC, and a real
            token can sit outside it for several ordinary reasons.
          </p>
          <ul className="mt-4 max-w-[78ch] list-disc space-y-1.5 pl-5 text-[13px] leading-relaxed text-muted/70">
            <li>
              Its pool holds less than {floor}, which is the floor. A cap priced off an empty pool
              is fabricated, so those are left out.
            </li>
            <li>It has no USDC pair, so there is no path to a dollar price to publish.</li>
            <li>Its liquidity lives somewhere other than Uniswap v3.</li>
            <li>
              It launched after the last scan
              {index ? `, at block ${Number(index.generatedAtBlock).toLocaleString("en-US")}` : ""}.
            </li>
            <li>The address belongs to a contract that is not a token at all.</li>
          </ul>
          <p className="mt-6">
            <OutLink href={`${EXPLORER}/token/${address}`}>Look it up on Arcscan</OutLink>
          </p>
        </>
      ) : (
        <p className="mt-5 max-w-[68ch] text-[14px] leading-relaxed text-muted">
          That is not a contract address. An Arc address is 0x followed by 40 hexadecimal
          characters.
        </p>
      )}

      <p className="mt-10">
        <Link href="/tokens"
              className={`inline-block rounded-[6px] bg-gold px-[22px] py-[11px] text-[14px] font-medium text-gold-on transition-colors hover:bg-gold-hi ${FOCUS}`}>
          Browse the index
        </Link>
      </p>
    </main>
  );
}

function Rebuilding() {
  return (
    <main className="mx-auto max-w-[1180px] px-4 sm:px-10 py-12">
      <h1 className="font-display text-[34px] leading-tight text-bone">Arc token</h1>
      {/* Never print our own build step at a visitor. The index is ours to
          produce, and if it is missing that is our problem. */}
      <p className="mt-6 max-w-[68ch] rounded-[8px] border border-line bg-[var(--surface-2)] px-5 py-4 text-[13px] text-muted">
        The index is being rebuilt. Check back shortly.
      </p>
    </main>
  );
}

/* ---------------------------------- page ---------------------------------- */

export default async function ArcTokenPage({params}: {params: Promise<{address: string}>}) {
  const {address} = await params;
  const index = loadIndex();

  if (!index) return <Rebuilding />;

  const token = isAddress(address) ? findToken(index, address) : null;
  if (!token) return <NotIndexed address={address} index={index} />;

  const symbol = token.symbol || "?";
  const name = token.name || symbol;
  const description = cleanText(token.description);
  const supply = formatSupply(token.totalSupply, token.decimals);
  const image = httpUrl(token.image);
  const links: {label: string; href: string}[] = [];
  for (const field of LINK_FIELDS) {
    const href = httpUrl(token.links?.[field.key]);
    if (href) links.push({label: field.label, href});
  }

  // The stats row the Argus token page fills with market cap, 24h change,
  // liquidity and holders. Two of those four are unavailable here and are not
  // faked: nothing on Arc records a price yesterday to change from, and a
  // holder count means walking every Transfer the token ever emitted, which the
  // scan does not do. The row is filled instead with what the index does hold,
  // and volume slots in as a fifth the day the indexer emits it.
  const volume24h = optionalUsdc6(token.volume24hUsdc6);
  const stats = [
    // The one figure in this row that moves with the price above, and it has to:
    // a cap is that price against the supply two stats along, so a reader can
    // multiply, and a live price beside a snapshot cap would not survive the
    // check. The other three genuinely are as of the index pass and the note
    // under the grid says so.
    {
      label: "Market cap",
      value: <LiveMarketCap token={token.address} indexCapUsdc6={token.marketCapUsdc6} />,
    },
    ...(volume24h === null ? [] : [{label: "24h volume", value: formatCompactUsd(volume24h)}]),
    {label: "Liquidity", value: formatCompactUsd(BigInt(token.liquidityUsdc6))},
    // The ticker is not repeated here. It is already in the page title, the
    // header and the trade panel, and "1B" answers the question the label asks.
    {label: "Supply", value: supply ?? "Unknown"},
    {label: "Fee tier", value: formatFee(token.fee)},
  ];

  return (
    <main className="mx-auto max-w-[1180px] px-4 sm:px-10 py-12">
      <header className="flex flex-wrap items-start gap-x-6 gap-y-8">
        {/* The address seeds the monogram tint, not the symbol: symbols are not
            unique on Arc. Two of today's top ten call themselves USDC, and 20
            rows do chain-wide, so a symbol-seeded tint paints them all alike. */}
        <TokenAvatar src={image} symbol={symbol} size={64} address={token.address} />

        <div className="min-w-0">
          {/* break-words, because a name is whatever the deployer typed and at
              34px it does not take much to overflow. Today's index holds
              "3.1415926535897932384626433832795028841971693993751058209749",
              sixty characters with nowhere to break, which without this drags
              the page into a horizontal scroll on every phone. */}
          <h1 className="break-words font-display text-[34px] leading-none text-bone">
            {name}
            {/* Plenty of Arc tokens name themselves after their ticker, and
                "Architects $Architects" reads as a rendering bug. */}
            {name === symbol ? null : <span className="ml-3 text-muted">${symbol}</span>}
          </h1>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <CopyAddress address={token.address} />
            <OutLink href={`${EXPLORER}/token/${token.address}`}>Arcscan</OutLink>
            {links.map((l) => (
              <OutLink key={l.label} href={l.href}>
                {l.label}
              </OutLink>
            ))}
          </div>
        </div>

        {/* Price and stamp as one right-hand cluster, which is the Argus token
            page's header arrangement exactly. */}
        <div className="ml-auto flex items-center gap-8">
          <div className="text-right">
            <Eyebrow>Price</Eyebrow>
            {/* The figure and the line under it are ONE component rather than
                two, because they are one claim. The price can come from the
                snapshot or from a replayed swap, and a qualifier rendered
                somewhere else is exactly how the wrong one of those ends up
                wearing the other's label. The snapshot's own block and age are
                passed in as the fallback the component reaches for when the live
                layer has nothing to say about this pool. */}
            <LiveTokenPrice
              token={token.address}
              indexPriceX18={token.priceUsdc6X18}
              indexBlock={Number(index.generatedAtBlock)}
              generatedAt={index.generatedAt}
            />
          </div>

          {/* The slot the Argus token page fills with GRADUATED. Leaving it empty
              was the worse option: a page wearing that layout with a blank
              corner reads as a token that has not graduated yet, and this one
              was never on a curve to graduate from. The stamp says what is
              actually true of it instead.

              The 12 degree rotation costs the layout nothing. Every mark on the
              seal sits inside a circle inscribed in its 96px box, so turning the
              box only moves empty corners and the same pixels get painted: the
              stamp needs no gutter of its own and overflows nothing.

              shrink-0 because the row above is a flex container and this is the
              one item in it holding a fixed size to defend. Nothing more is
              needed on the wrapper: preflight already sets svg to display
              block, and the sr-only span beside it is positioned out of flow. */}
          <div className="shrink-0">
            <OffChainSeal uid={token.address} size={96} />
            {/* The seal is aria-hidden, so the claim lives in text - and in
                more words than the stamp has room for, because "off-chain"
                alone can be read as "not on a blockchain", which is false. */}
            <span className="sr-only">
              Off-chain. Argus did not launch this token; we indexed it from the chain.
            </span>
          </div>
        </div>
      </header>

      <div className="mt-12 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid gap-6">
          <Card>
            <h2 className="mb-5 font-display text-[19px] leading-none text-bone">Price</h2>
              {/* A real chart now, replayed from Uniswap Swap events. Every v3 Swap
                  carries sqrtPriceX96, the pool price immediately after that trade, so
                  seven days of logs reconstruct prices that genuinely traded. Verified
                  exact: the last Swap's price equals the pool's live slot0 to the digit.
              
                  This slot used to say "no price history to chart", and that was true of
                  the INDEX, which records one price per pass. It was never true of the
                  chain. The component still renders the honest empty state for a token
                  that has not traded, which is most of them.
              
                  GMGN is linked rather than embedded: it does index Arc, unlike
                  GeckoTerminal, but sends x-frame-options SAMEORIGIN, so an iframe from
                  here renders nothing. That header is enforced by the visitor's browser,
                  which is why no amount of server-side work changes it.

                  AdvancedChart is a strict superset of the PriceSeriesChart that used to
                  sit here, taking the same props plus the address. It asks /api/candles
                  first and only mounts the TradingView library when that token actually
                  has candles; on 404, on an unreadable answer, and on the common case of
                  a token that has not traded, it renders exactly the component this line
                  replaced. So the 26MB library is never fetched on a page that would have
                  nothing to draw with it, and the empty state stays the honest one. */}
              <AdvancedChart
                token={token.address}
                points={token.priceSeries ?? []}
                symbol={symbol}
                explorerUrl={`https://gmgn.ai/arc/token/${token.address}`}
              />
          </Card>

          <Card>
            {/* Four across, five once volume lands. Written as two literal class
                strings because Tailwind scans source text and never sees a
                class assembled at runtime. */}
            <div
              className={`grid grid-cols-2 gap-x-6 gap-y-7 ${
                stats.length === 5 ? "sm:grid-cols-5" : "sm:grid-cols-4"
              }`}
            >
              {stats.map((s) => (
                <Stat key={s.label} label={s.label} value={s.value} />
              ))}
            </div>

            {/* Attached to the stats, not to the chart slot it used to share,
                because what it qualifies is the largest number in this row: a
                cap taken against the whole supply rather than against anything
                that has traded.

                The second sentence is the one that has to keep being said now
                that the price and the cap follow swaps. Making those two live
                and saying nothing about the rest would be a net LOSS of honesty:
                the header's red "stale" flag used to cover the whole page, and
                the moment it stops appearing, liquidity and volume are the
                figures still sitting on a four-day-old snapshot with nothing on
                screen admitting it. Neither can travel with the price - see
                components/ArcTokenLive - so they are named instead. */}
            <p className="mt-7 border-t border-line pt-5 text-[13px] leading-relaxed text-muted">
              Market cap is that one price against the full supply, which counts tokens that may
              never have moved. Liquidity is the USDC sitting in the pool below. Price and market
              cap follow swaps as they land, but {volume24h === null ? "liquidity is" : "liquidity and volume are"} read
              only by the index pass, so {volume24h === null ? "it is" : "they are"} as of block{" "}
              {Number(index.generatedAtBlock).toLocaleString("en-US")} and do not move until it runs
              again.
            </p>
          </Card>

          {/* Argus page's third row: a half-width card, with room beside it.
              Here the neighbour appears only when the token brought its own
              copy, and only about a third of the index carries one. So the
              common case is Pool sitting alone at half width, which is where
              Taxes sits on the Argus page. */}
          <div className="grid gap-6 sm:grid-cols-2">
            <Card>
              <h2 className="font-display text-[19px] leading-none text-bone">Pool</h2>
              <p className="mt-3 text-[13px] leading-relaxed text-muted">
                Priced from a Uniswap v3 pool against USDC, which is also the token Arc charges
                gas in.
              </p>

              {/* Single column, unlike the full-width version this replaced: at
                  half the grid the two columns left a 42-character address and
                  an eight-digit block about 150px each. */}
              <dl className="mt-6 grid gap-y-5">
                <div className="min-w-0">
                  <dt>
                    <Eyebrow>Pool address</Eyebrow>
                  </dt>
                  <dd className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-2">
                    <CopyAddress address={token.pool} />
                    {/* /address/, not /token/: a pool is a contract, and the
                        explorer's token view would show an empty page. */}
                    <OutLink href={`${EXPLORER}/address/${token.pool}`}>Arcscan</OutLink>
                  </dd>
                </div>
                <div>
                  <dt>
                    <Eyebrow>Pool created at block</Eyebrow>
                  </dt>
                  {/* Block height, not a date. The index carries no timestamp
                      for pool creation, and converting at an assumed block time
                      would print a wall-clock figure that drifts away from the
                      truth. */}
                  <dd className="mt-1.5 text-[19px] tabular-nums text-bone">
                    {token.createdBlock.toLocaleString("en-US")}
                  </dd>
                </div>
              </dl>
            </Card>

            {description ? (
              <Card>
                <h2 className="font-display text-[19px] leading-none text-bone">Description</h2>
                {/* break-words for the same reason as the h1: cleanText
                    collapses whitespace but cannot invent a break point, so 400
                    characters of solid text arrives intact and would otherwise
                    set the width of the card. */}
                <p className="mt-4 break-words text-[13px] leading-relaxed text-bone/90">
                  {description}
                </p>
                <p className="mt-4 text-[12px] text-muted">
                  From the token&apos;s own metadata, not from us.
                </p>
              </Card>
            ) : null}
          </div>
        </div>

        <aside className="lg:sticky lg:top-8">
          <SwapPanel
            symbol={symbol}
            token={token.address as `0x${string}`}
            pool={token.pool as `0x${string}`}
            fee={token.fee}
            decimals={token.decimals}
          />
          {/* This page borrows the Argus token page's layout on purpose, so it
              has to say plainly that it is not one. Nobody should read a
              familiar frame as a claim that we vetted what is inside it. The
              stamp in the header carries the same claim in two words; this is
              where it is spelled out, next to the only control that looks like
              it might act on the reader's money. */}
          <p className="mt-4 text-[12px] leading-relaxed text-muted/70">
            Indexed from the chain. Argus did not launch this token, does not hold its keys and
            has not reviewed it.
          </p>
        </aside>
      </div>

      {/* Full width, BELOW the grid rather than inside the sidebar. Both of
          these are tables: the feed carries six columns and the holder list
          three, and neither survives the sidebar's width. They also answer a
          different question from the panel above, which is "should I trade
          this" rather than "what is this", so they read better as the thing you
          scroll to than as something competing with the chart. */}
      {/* The report card sits ABOVE the feed and the holder list, because it
          answers "what is this and can it take my money" and those two answer
          "what is it doing". A reader who is about to buy needs the first
          question settled first. It is full width rather than in the aside for
          the same reason the tables are: its rows are sentences, not figures,
          and they do not survive a 380px column. */}
      <div className="mt-6">
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[1fr_380px]">
        <TradeFeed token={token.address} symbol={symbol} />
        <HolderTable token={token.address} symbol={symbol} />
      </div>
    </main>
  );
}
