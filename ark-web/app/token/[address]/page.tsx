import Image from "next/image";
import type {Metadata} from "next";

import {GraduatedSeal} from "@/components/GraduatedSeal";
import {ProgressBar} from "@/components/ProgressBar";
import {formatUsd, toUsdc6} from "@/lib/arc";
import {CopyAddress} from "./CopyAddress";
import {PriceChart, formatPrice, type PricePoint} from "./PriceChart";
import {TradePanel} from "./TradePanel";

/* ------------------------------------------------------------------------- *
 * PLACEHOLDER DATA. No contracts are wired yet.
 *
 * The shapes below are the shapes a real read returns, so swapping in the live
 * calls is a substitution rather than a rewrite: USDC amounts are bigint in the
 * 6dp ERC-20 view that formatUsd expects, per-token prices are bigint in native
 * 18dp the way a router quote gives them, taxes are basis points, and the price
 * series is the {t, priceE18}[] an indexer would return.
 * ------------------------------------------------------------------------- */

/// 1e-9 USDC expressed in native 18dp wei. Authoring the series in nano-USDC
/// keeps the literals readable; a live series arrives as priceE18 already.
const NANO = 1_000_000_000n;

/// 2026-08-28T12:00:00Z, then hourly. Fixed rather than Date.now() so the
/// server-rendered axis is deterministic.
const SERIES_START = 1_787_918_400;

const PRICE_SERIES_NANO = [
  372_100, 369_400, 374_800, 381_200, 378_600, 385_100, 392_400, 388_900, 383_200,
  379_500, 386_700, 394_300, 401_800, 398_200, 392_600, 399_400, 407_100, 404_300,
  411_600, 408_900, 415_200, 412_700, 409_800, 416_400, 418_200,
];

const PRICE_SERIES: PricePoint[] = PRICE_SERIES_NANO.map((nano, i) => ({
  t: SERIES_START + i * 3600,
  priceE18: BigInt(nano) * NANO,
}));

const TOKEN = {
  name: "Forty Days",
  ticker: "FORTY",
  /// Token art from launch metadata. Null here, so the monogram medallion below
  /// stands in rather than a broken image.
  imageUrl: null as string | null,
  graduated: true,
  /// Base units at 18dp, the way totalSupply() actually returns it. A count of
  /// whole tokens would render identically today and overstate the market cap
  /// by 1e18 the moment a live read replaces this line.
  totalSupply: 1_000_000_000n * 10n ** 18n,
  liquidityUsdc6: 86_400_000_000n,
  holders: 1_247,
  buyTaxBps: 200,
  sellTaxBps: 500,
  dividendAsset: "USDC",
  /// Tax sitting in the contract, waiting to be swapped into dividends.
  liquidationCollectedUsdc6: 1_842_500_000n,
  liquidationThresholdUsdc6: 2_500_000_000n,
};

/* --------------------------- derived, not authored -------------------------- */

const priceE18 = PRICE_SERIES[PRICE_SERIES.length - 1].priceE18;
const openE18 = PRICE_SERIES[0].priceE18;

// Read off the series rather than hardcoded, so the header, the chart and the
// stats row can never disagree with each other.
const change24hPct = (Number(priceE18) / Number(openE18) - 1) * 100;
// price-per-whole-token x supply-in-base-units, so the 18dp on the supply has
// to come back off before toUsdc6 takes the value down to the 6dp scale.
const ONE_TOKEN = 10n ** 18n;
const marketCapUsdc6 = toUsdc6((priceE18 * TOKEN.totalSupply) / ONE_TOKEN);
const liquidationPct =
  Number((TOKEN.liquidationCollectedUsdc6 * 10_000n) / TOKEN.liquidationThresholdUsdc6) / 100;

const signed = (pct: number) => `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`;

export const metadata: Metadata = {
  title: `${TOKEN.name} ($${TOKEN.ticker}) · The Ark`,
  description: "Every meme gets a seat.",
};

/* --------------------------------- pieces --------------------------------- */

function Eyebrow({children}: {children: React.ReactNode}) {
  return <span className="text-[10px] uppercase tracking-[0.09em] text-gold-lo">{children}</span>;
}

function Stat({label, value, tone = "text-bone"}: {label: string; value: string; tone?: string}) {
  return (
    <div>
      <Eyebrow>{label}</Eyebrow>
      <p className={`mt-1.5 text-[19px] tabular-nums ${tone}`}>{value}</p>
    </div>
  );
}

function Card({className = "", children}: {className?: string; children: React.ReactNode}) {
  return <section className={`rounded-card border border-line bg-card p-6 ${className}`}>{children}</section>;
}

/* ---------------------------------- page ---------------------------------- */

// Next 16: route params arrive as a Promise.
export default async function TokenPage({params}: {params: Promise<{address: string}>}) {
  const {address} = await params;

  return (
    <main className="mx-auto max-w-[1180px] px-10 py-12">
      <header className="flex flex-wrap items-start gap-x-6 gap-y-8">
        {TOKEN.imageUrl ? (
          <Image src={TOKEN.imageUrl} alt="" width={64} height={64}
                 className="h-16 w-16 shrink-0 rounded-full border border-gold-lo object-cover" />
        ) : (
          // Painted-medallion stand-in: the ticker's initial in the display face,
          // ringed in gold. Reads as deliberate where a grey avatar reads broken.
          <div aria-hidden
               className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full
                          border border-gold-lo bg-nav font-display text-[26px] text-gold">
            {TOKEN.ticker.slice(0, 1)}
          </div>
        )}

        <div className="min-w-0">
          <h1 className="font-display text-[34px] leading-none text-bone">
            {TOKEN.name}
            <span className="ml-3 text-muted">${TOKEN.ticker}</span>
          </h1>
          <div className="mt-3">
            <CopyAddress address={address} />
          </div>
        </div>

        <div className="ml-auto flex items-center gap-8">
          <div className="text-right">
            <Eyebrow>Price</Eyebrow>
            <p className="mt-1.5 text-[30px] leading-none tabular-nums text-bone">
              {formatPrice(priceE18)}
            </p>
          </div>
          {TOKEN.graduated ? (
            // The board's stamp, at the larger size its own comment reserves for
            // this page. It places itself against the nearest positioned
            // ancestor, so it gets a box of its own here rather than one of the
            // card corners it was drawn for, and the overhang falls into the
            // page gutter, which is where a stamp pressed on a corner belongs.
            <div className="relative h-24 w-24 shrink-0">
              <GraduatedSeal uid={address} size={96} />
              {/* The seal itself is aria-hidden, so the fact lives in text. */}
              <span className="sr-only">Graduated, this token has left the bonding curve.</span>
            </div>
          ) : null}
        </div>
      </header>

      <div className="mt-12 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid gap-6">
          <Card>
            <div className="mb-5 flex items-baseline justify-between">
              <h2 className="font-display text-[19px] leading-none text-bone">Price</h2>
              <Eyebrow>Last 24 hours</Eyebrow>
            </div>
            <PriceChart points={PRICE_SERIES} />
          </Card>

          <Card>
            <div className="grid grid-cols-2 gap-x-6 gap-y-7 sm:grid-cols-4">
              <Stat label="Market cap" value={formatUsd(marketCapUsdc6, 0)} />
              <Stat label="24h change" value={signed(change24hPct)}
                    tone={change24hPct >= 0 ? "text-gain" : "text-loss"} />
              <Stat label="Liquidity" value={formatUsd(TOKEN.liquidityUsdc6, 0)} />
              <Stat label="Holders" value={TOKEN.holders.toLocaleString("en-US")} />
            </div>
          </Card>

          <div className="grid gap-6 sm:grid-cols-2">
            <Card>
              <h2 className="font-display text-[19px] leading-none text-bone">Taxes</h2>
              <div className="mt-5 flex gap-10">
                <div>
                  <Eyebrow>Buy</Eyebrow>
                  <p className="mt-1.5 text-[26px] leading-none tabular-nums text-bone">
                    {(TOKEN.buyTaxBps / 100).toFixed(0)}%
                  </p>
                </div>
                <div>
                  <Eyebrow>Sell</Eyebrow>
                  <p className="mt-1.5 text-[26px] leading-none tabular-nums text-bone">
                    {(TOKEN.sellTaxBps / 100).toFixed(0)}%
                  </p>
                </div>
              </div>
              <p className="mt-6 text-[13px] leading-relaxed text-muted">
                Rewards paid automatically. Holders are paid out in{" "}
                <span className="text-gold">{TOKEN.dividendAsset}</span>, with no claim to make and
                nothing to stake.
              </p>
            </Card>

            <Card>
              <h2 className="font-display text-[19px] leading-none text-bone">Next liquidation</h2>
              <p className="mt-5 text-[13px] leading-relaxed text-muted">
                Collected tax is swapped to {TOKEN.dividendAsset} and paid out once it crosses{" "}
                {formatUsd(TOKEN.liquidationThresholdUsdc6, 0)}.
              </p>
              {/* Same bar as BOARDING on the board page, by design: one gauge, two
                  jobs, so progress toward anything reads the same way on The Ark. */}
              <div className="mt-6">
                <ProgressBar label="Next liquidation" pct={liquidationPct} />
              </div>
              <p className="mt-3 text-[13px] tabular-nums text-bone">
                {formatUsd(TOKEN.liquidationCollectedUsdc6, 0)}
                <span className="text-muted"> of {formatUsd(TOKEN.liquidationThresholdUsdc6, 0)} collected</span>
              </p>
            </Card>
          </div>
        </div>

        <aside className="lg:sticky lg:top-8">
          <TradePanel ticker={TOKEN.ticker} priceUsd={Number(priceE18) / 1e18}
                      buyTaxBps={TOKEN.buyTaxBps} sellTaxBps={TOKEN.sellTaxBps} />
        </aside>
      </div>
    </main>
  );
}
