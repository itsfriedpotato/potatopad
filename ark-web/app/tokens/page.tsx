import fs from "node:fs";
import path from "node:path";
import type {Metadata} from "next";
import {TokenIndex, type ArcTokenRow} from "@/components/TokenIndex";
import {change24hPct, spark24h, type SeriesPoint} from "@/lib/change24h";
import {IndexAge} from "@/components/IndexAge";

export const metadata: Metadata = {
  title: "Arc tokens",
  description: "Every token on Arc with a Uniswap v3 pool, by market cap.",
};

/// Seconds. The index is a periodic scan, so serving a 5-minute-old copy costs
/// nothing and keeps a multi-thousand-row table off the critical path.
export const revalidate = 300;

type Index = {
  chainId: number;
  generatedAtBlock: string;
  poolsScanned: number;
  /// How many tokens were priced BEFORE the liquidity floor was applied. Kept so
  /// the page can name the denominator instead of implying the filtered count is
  /// the whole chain.
  generatedAt?: string;
  totalPriced?: number;
  minLiquidityUsdc6?: string;
  /// `priceSeries` is in the FILE but never in `ArcTokenRow`: it is 60 points
  /// per token and the browser has no use for it, so it is read here, reduced to
  /// a percentage and a small array, and dropped.
  tokens: (ArcTokenRow & {
    decimals: number;
    totalSupply: string;
    priceSeries?: SeriesPoint[];
  })[];
};

/// Re-read every 5 minutes rather than baked in at build time.
///
/// The `revalidate` above is what makes that true, and it is load-bearing: the
/// first version of this file carried this same comment WITHOUT it, so Next
/// prerendered the page statically, the JSON was read once during the build,
/// and a freshly regenerated index would never have appeared until the next
/// deploy. The comment described the intent and the build quietly did the
/// opposite.
///
/// Do not look for a `ƒ` in the route table to tell those two builds apart.
/// This page is `○` either way. The only difference is that the Revalidate and
/// Expire columns beside it are blank when the export is missing, and read
/// `5m` and `1y` when it is there. Measured by deleting the line and
/// rebuilding, not assumed.
///
/// A missing file still degrades to an empty state instead of failing the build.
function loadIndex(): Index | null {
  try {
    const file = path.join(process.cwd(), "public", "arc-tokens.json");
    return JSON.parse(fs.readFileSync(file, "utf8")) as Index;
  } catch {
    return null;
  }
}

export default function TokensPage() {
  const index = loadIndex();
  const all = index?.tokens ?? [];
  const floorLabel = index?.minLiquidityUsdc6
    ? `$${(Number(BigInt(index.minLiquidityUsdc6)) / 1e6).toLocaleString("en-US")}`
    : "$100";
  /// EVERY priced token reaches the browser, not a top slice of them.
  ///
  /// An earlier version shipped the top 300 of 543 and said so in the UI. Once
  /// the table paginates, that cap stops being a stated limit and becomes a
  /// lie the page tells confidently: "page 6 of 6" with 243 tokens missing, and
  /// a search box that quietly cannot find them. The whole index file is 237KB,
  /// so the payload was never the reason to cut it.
  // ONE "now" FOR THE WHOLE TABLE, taken once. Computed per row it would drift
  // across 534 calls, and two rows could then disagree about whether the same
  // index pass is fresh enough to quote - one showing a change and the next a
  // dash, from the same data.
  const nowSec = Math.floor(Date.now() / 1000);

  const rows: ArcTokenRow[] = all.map((t) => ({
    address: t.address,
    name: t.name,
    symbol: t.symbol,
    marketCapUsdc6: t.marketCapUsdc6,
    liquidityUsdc6: t.liquidityUsdc6,
    priceUsdc6X18: t.priceUsdc6X18,
    pool: t.pool,
    fee: t.fee,
    createdBlock: t.createdBlock,
    // Forwarded BARE, with no `?? "0"`. That is not an oversight and it is not
    // the line below it: an absent image and an absent volume mean opposite
    // things. A token with no image has none and never will, so null is the
    // truth. A token with no volume field has not been measured, and defaulting
    // that to "0" would print "nothing traded" for all 544 rows on the strength
    // of an index build that simply did not run the volume pass, whether because
    // it predates the field or because it was run with --skip-volume. undefined
    // survives the trip and the table renders it as "n/a".
    volume24hUsdc6: t.volume24hUsdc6,
    // Optional, and permanently absent for the roughly one third of tokens
    // that expose neither logo() nor tokenURI(). Normalised to null here so a
    // row that has no image says so, rather than leaving the field undefined
    // and looking like data that failed to load.
    // COMPUTED HERE, NOT FORWARDED. The price series behind these is 60 points
    // per token across 534 tokens; shipping it to the browser to derive a
    // percentage and a 40px line would be megabytes for two small values. Both
    // are null whenever the index pass is older than the window they would be
    // describing - see lib/change24h.ts, which is where that refusal lives.
    change24hPct: change24hPct(t.priceSeries, nowSec),
    spark24h: spark24h(t.priceSeries, nowSec),
    image: t.image ?? null,
    // `description` and `links` are on ArcTokenRow because that type also types
    // the index file, and they are deliberately NOT forwarded to the client:
    // the table renders neither. On the index of block 18,184,571 that is 193
    // descriptions and 243 link objects, 33KB of JSON, which would be inlined
    // into the flight payload of every page load for text nothing displays.
    // Those counts drift with every index run: they read 186 and 236 until a
    // regeneration added metadata for seven more tokens, which is why the block
    // is named rather than a date.
    // Not ruinous, and not free either. Add them back here the day something on
    // this page renders them, and not before.
  }));

  return (
    <main className="mx-auto max-w-[1180px] px-10 py-12">
      <h1 className="font-display text-[34px] leading-tight text-bone">Arc tokens</h1>
      <p className="mt-2 max-w-[68ch] text-[14px] leading-relaxed text-muted">
        Every token on Arc with a Uniswap v3 pool quoted in USDC, largest first. This is the whole
        chain, not just tokens launched here.
      </p>

      {index ? (
        <>
          {/* Both the scope and the staleness are stated up front. A market-cap
              table with no as-of block invites the reader to assume it is live,
              and this one is a periodic scan. */}
          {/* One line of provenance, then the exclusions behind a disclosure.
              Every one of these changes what a market cap means, so none of
              them is dropped - but four stacked grey paragraphs pushed the
              table itself below the fold, and a caveat nobody scrolls past is
              not doing its job either. */}
          <p className="mt-3 text-[12px] text-muted/70">
            {all.length.toLocaleString("en-US")}
            {index.totalPriced ? ` of ${index.totalPriced.toLocaleString("en-US")}` : ""} priced
            tokens{" · "}
            {index.poolsScanned.toLocaleString("en-US")} pools{" · "}block{" "}
            {Number(index.generatedAtBlock).toLocaleString("en-US")}{" · "}Uniswap v3, pools holding
            at least {floorLabel}
            {index.generatedAt ? <>{" · "}<IndexAge iso={index.generatedAt} /></> : null}
          </p>

          <details className="group mt-2">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[12px] text-muted/60 hover:text-bone
                                focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi">
              <span className="transition-transform group-open:rotate-90">›</span>
              Why a token might be missing
            </summary>
            <ul className="mt-2 max-w-[78ch] list-disc space-y-1.5 pl-5 text-[12px] leading-relaxed text-muted/60">
              <li>
                Pools holding under {floorLabel} of USDC are left out. A cap priced off an empty
                pool is fabricated, and sorted by size those land at the top: the unfiltered run led
                with a token at $768 trillion billion, priced off $1.64.
              </li>
              <li>
                Tokens without a USDC pair are left out. They trade, but there is no path to a
                dollar price, and inventing one would produce confident nonsense.
              </li>
              <li>
                Uniswap v3 only, which on Arc is very nearly the whole market. Sampling pool
                creations across the chain&rsquo;s full history turns up exactly one v3 factory; the two
                v2-style factories that exist hold 12 USDC pairs worth about $2,700 between them,
                nearly all test tokens. A token whose liquidity sits somewhere we do not scan will
                still read low here, or be missing.
              </li>
            </ul>
          </details>

          <TokenIndex rows={rows} />
        </>
      ) : (
        // Never instruct the reader to run our build step. The index is ours to
        // produce; if it is missing that is our problem, and printing a command
        // line at a visitor is an internal error message wearing a UI.
        <p className="mt-10 rounded-[8px] border border-line bg-[var(--surface-2)] px-5 py-4 text-[13px] text-muted">
          The index is being rebuilt. Check back shortly.
        </p>
      )}
    </main>
  );
}
