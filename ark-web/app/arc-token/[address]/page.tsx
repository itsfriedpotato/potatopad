import fs from "node:fs";
import path from "node:path";
import {cache} from "react";
import Link from "next/link";
import type {Metadata} from "next";

import {IndexAge} from "@/components/IndexAge";
import {TokenAvatar} from "@/components/TokenAvatar";
import {formatCompactUsd, formatTokenPrice, formatUsd} from "@/lib/arc";
import {CopyAddress} from "@/app/token/[address]/CopyAddress";
import {SwapPanel} from "./SwapPanel";

/* ------------------------------------------------------------------------- *
 * A token that exists on Arc, not a token launched here.
 *
 * This is deliberately NOT app/token/[address]. That page is about an Ark
 * token and is built out of state only an Ark token has: buy and sell tax,
 * dividends, swapback, the graduation seal. An arbitrary Arc token has none of
 * it and there is nowhere to read it from, so forcing one page to serve both
 * would mean printing zeros for facts that do not exist.
 *
 * Everything below comes from public/arc-tokens.json, the periodic chain scan.
 * No chain reads happen at request time.
 * ------------------------------------------------------------------------- */

/// No generateStaticParams on purpose. Baking 543 pages at build time freezes
/// every price at whatever the index held that morning, and the set of tokens
/// changes between scans.
///
/// That absence, not the revalidate below, is what keeps this route fresh. Next
/// only enables ISR on a dynamic segment when generateStaticParams gives it
/// params to bake, so with none this route renders on demand and re-reads the
/// JSON: `next build` prints it as a `f`, and prerender-manifest.json lists no
/// dynamicRoutes at all. Do not read the export below as the load-bearing part
/// the way it genuinely is on app/tokens/page.tsx, which is a static `o` page
/// with an initialRevalidateSeconds in that manifest. The sibling route
/// app/token/[address] has no revalidate export and builds identically dynamic.
///
/// Seconds. Kept as a ceiling on how long a host that does cache an on-demand
/// render may reuse one, so the number is at least stated rather than left to a
/// platform default.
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
/// and https. Anything unparseable is dropped, which is also what happens to
/// the one junk value in the index ("0.0.0.0:8080", not a URL at all).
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

const LINK_FIELDS = [
  {key: "website", label: "Website"},
  {key: "x", label: "X"},
  {key: "telegram", label: "Telegram"},
] as const;

/* --------------------------------- pieces --------------------------------- */

function Eyebrow({children}: {children: React.ReactNode}) {
  return <span className="text-[10px] uppercase tracking-[0.09em] text-gold-lo">{children}</span>;
}

/// min-w-0 and break-words are both load-bearing, and only on the Supply stat,
/// which is the one carrying a deployer-chosen ticker. A grid item defaults to
/// min-width:auto, so it refuses to shrink below its longest unbreakable run,
/// and today's index holds a 20-character symbol ("USDC is for everyone" has
/// spaces, but nothing stops the next one being 20 characters of solid text).
/// Without these the stat pushes the card wider than the viewport on a phone
/// and the whole page scrolls sideways.
function Stat({label, value}: {label: string; value: string}) {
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
          title: "Token not in the index · The Ark",
          description: "This address has no entry in the Arc token index.",
          robots,
        }
      : {
          title: "Not an address · The Ark",
          description: "That is not a contract address on Arc.",
          robots,
        };
  }

  const symbol = token.symbol || "?";
  const name = token.name || symbol;
  return {
    // Plenty of Arc tokens name themselves after their ticker, and
    // "Architects ($Architects)" reads as a bug rather than a title.
    title: `${name === symbol ? name : `${name} ($${symbol})`} · Arc token · The Ark`,
    description:
      cleanText(token.description, 155) ??
      `${name} on Arc. Price, market cap, liquidity and Uniswap v3 pool, from the Ark token index.`,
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
    <main className="mx-auto max-w-[1180px] px-10 py-12">
      <Link href="/tokens" className={`text-[12px] text-muted transition-colors hover:text-bone ${FOCUS}`}>
        &#8592; Arc tokens
      </Link>

      <h1 className="mt-6 font-display text-[34px] leading-tight text-bone">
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
    <main className="mx-auto max-w-[1180px] px-10 py-12">
      <h1 className="font-display text-[34px] leading-tight text-bone">Arc token</h1>
      {/* Never print our own build step at a visitor. The index is ours to
          produce, and if it is missing that is our problem. */}
      <p className="mt-6 max-w-[68ch] rounded-[8px] border border-line bg-[#1B1E24] px-5 py-4 text-[13px] text-muted">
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

  return (
    <main className="mx-auto max-w-[1180px] px-10 py-12">
      <Link href="/tokens" className={`text-[12px] text-muted transition-colors hover:text-bone ${FOCUS}`}>
        &#8592; Arc tokens
      </Link>

      <header className="mt-6 flex flex-wrap items-start gap-x-6 gap-y-8">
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

        <div className="ml-auto text-right">
          <Eyebrow>Price</Eyebrow>
          <p className="mt-1.5 text-[30px] leading-none tabular-nums text-bone">
            {formatTokenPrice(token.priceUsdc6X18)}
          </p>
          {/* Every number on this page is as of one block. Saying so next to
              the largest of them keeps the whole page honest at a glance. */}
          <p className="mt-2 text-[11px] text-muted/70">
            block {Number(index.generatedAtBlock).toLocaleString("en-US")}
            {index.generatedAt ? (
              <>
                {" · "}
                <IndexAge iso={index.generatedAt} />
              </>
            ) : null}
          </p>
        </div>
      </header>

      {/* Same reasoning as the h1. cleanText collapses whitespace but cannot
          invent a break point, so 400 characters of solid text arrives intact
          and would otherwise set the width of the page. */}
      {description ? (
        <p className="mt-8 max-w-[72ch] break-words text-[14px] leading-relaxed text-bone/90">
          {description}
        </p>
      ) : null}

      <div className="mt-12 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid gap-6">
          <Card>
            <div className="grid grid-cols-2 gap-x-6 gap-y-7 sm:grid-cols-4">
              <Stat label="Market cap" value={formatCompactUsd(BigInt(token.marketCapUsdc6))} />
              <Stat label="Liquidity" value={formatCompactUsd(BigInt(token.liquidityUsdc6))} />
              <Stat label="Supply" value={supply ? `${supply} ${symbol}` : "Unknown"} />
              <Stat label="Fee tier" value={formatFee(token.fee)} />
            </div>

            {/* Where the Ark token page puts its chart. There is no price
                history for an Arc token anywhere: no indexer covers this chain,
                and our own index records exactly one price per scan. A line
                drawn through a single point is a line we invented, which is
                worse than no chart, so the absence is stated instead. */}
            <p className="mt-7 border-t border-line pt-5 text-[13px] leading-relaxed text-muted">
              No price history. The index is a periodic scan and records one price per pass, so
              there is nothing to chart yet. Market cap is that price against the full supply,
              which counts tokens that may never have moved.
            </p>
          </Card>

          <Card>
            <h2 className="font-display text-[19px] leading-none text-bone">Pool</h2>
            <p className="mt-3 max-w-[68ch] text-[13px] leading-relaxed text-muted">
              Priced from a Uniswap v3 pool against USDC, which is also the token Arc charges gas
              in. Liquidity above is the USDC sitting in that pool.
            </p>

            <dl className="mt-6 grid gap-x-6 gap-y-5 sm:grid-cols-2">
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
                {/* Block height, not a date. The index carries no timestamp for
                    pool creation, and converting at an assumed block time would
                    print a wall-clock figure that drifts away from the truth. */}
                <dd className="mt-1.5 text-[19px] tabular-nums text-bone">
                  {token.createdBlock.toLocaleString("en-US")}
                </dd>
              </div>
            </dl>
          </Card>
        </div>

        <aside className="lg:sticky lg:top-8">
          <SwapPanel symbol={symbol} />
          {/* This page borrows the Ark token page's layout on purpose, so it
              has to say plainly that it is not one. Nobody should read a
              familiar frame as a claim that we vetted what is inside it. */}
          <p className="mt-4 text-[12px] leading-relaxed text-muted/70">
            Indexed from the chain. The Ark did not launch this token, does not hold its keys and
            has not reviewed it.
          </p>
        </aside>
      </div>
    </main>
  );
}
