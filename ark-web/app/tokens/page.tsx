import fs from "node:fs";
import path from "node:path";
import type {Metadata} from "next";
import {TokenIndex, type ArcTokenRow} from "@/components/TokenIndex";

export const metadata: Metadata = {
  title: "Arc tokens - The Ark",
  description: "Every token on Arc with a Uniswap v3 pool, by market cap.",
};

/// How many rows reach the browser.
///
/// The index holds thousands and every one of them would be shipped as JSON in
/// the RSC payload. Nobody scrolls past a few hundred rows of a market-cap
/// table, and the ones below are dust. The count is surfaced in the UI so the
/// cap is a stated limit rather than a list that mysteriously stops.
const SHOW = 300;

/// Seconds. The index is a periodic scan, so serving a 5-minute-old copy costs
/// nothing and keeps a multi-thousand-row table off the critical path.
export const revalidate = 300;

type Index = {
  chainId: number;
  generatedAtBlock: string;
  poolsScanned: number;
  tokens: (ArcTokenRow & {decimals: number; totalSupply: string})[];
};

/// Re-read every 5 minutes rather than baked in at build time.
///
/// The `revalidate` above is what makes that true, and it is load-bearing: the
/// first version of this file carried this same comment WITHOUT it, so Next
/// prerendered the page statically, the JSON was read once during the build,
/// and a freshly regenerated index would never have appeared until the next
/// deploy. The comment described the intent and the build quietly did the
/// opposite - visible only as a `○` instead of `ƒ` in the route table.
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
  const rows: ArcTokenRow[] = all.slice(0, SHOW).map((t) => ({
    address: t.address,
    name: t.name,
    symbol: t.symbol,
    marketCapUsdc6: t.marketCapUsdc6,
    liquidityUsdc6: t.liquidityUsdc6,
    priceUsdc6X18: t.priceUsdc6X18,
    pool: t.pool,
    fee: t.fee,
    createdBlock: t.createdBlock,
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
          <p className="mt-3 text-[12px] text-muted/70">
            {all.length.toLocaleString("en-US")} tokens priced from{" "}
            {index.poolsScanned.toLocaleString("en-US")} pools, as of block{" "}
            {Number(index.generatedAtBlock).toLocaleString("en-US")}. Tokens without a USDC pair are
            left out: they trade, but there is no path to a dollar price and inventing one would
            produce confident nonsense.
          </p>
          <TokenIndex rows={rows} shown={rows.length} total={all.length} />
        </>
      ) : (
        <p className="mt-10 rounded-[8px] border border-line bg-[#1B1E24] px-5 py-4 text-[13px] text-muted">
          The token index has not been built yet. Run{" "}
          <code className="text-bone">node tools/arc-tokens.mjs --out ark-web/public/arc-tokens.json</code>{" "}
          from <code className="text-bone">contracts-ark/</code>.
        </p>
      )}
    </main>
  );
}
