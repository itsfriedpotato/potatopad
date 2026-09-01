"use client";

import { Activity } from "lucide-react";
import { useChainId } from "wagmi";
import type { Address } from "viem";
import { quoteSymbol } from "@/lib/config";
import { useTokenHolders } from "@/lib/events";
import { bpsToPercent, formatFloatPrice, formatUsd, formatUsdPrice } from "@/lib/format";
import { useQuoteUsdPrice } from "@/lib/price";
import { SITE_VENUE_LABEL } from "@/lib/siteBrand";

export function StatsCard({
  token,
  priceWeth,
  marketCapEth,
  wethInPool,
  onCurve = false,
  progressBps = 0n,
  variant = "card",
  chainId: viewChainId,
}: {
  token: Address;
  /** WETH per whole token (float) — from the pool, or the curve when onCurve */
  priceWeth: number;
  /** fully-diluted valuation in ETH (float) */
  marketCapEth: number;
  /** WETH held by the pool, or ETH collected on the curve when onCurve */
  wethInPool: bigint | undefined;
  /** True while the token is in the pre-migration bonding-curve phase. */
  onCurve?: boolean;
  /** Curve progress toward the fill/migration price, 0–10000 bps (only when onCurve). */
  progressBps?: bigint;
  /** "card": sidebar box with heading. "strip": horizontal row for the page top. */
  variant?: "card" | "strip";
  /**
   * The token's own chain. Defaults to the wallet's.
   *
   * This MUST be passed on the token page. Reading it from the wallet made an
   * Arc coin viewed from a Robinhood wallet price its USDC-denominated FDV
   * through the ETH oracle — a 2,401 USDC market cap rendered as $4.76M — and
   * label everything "ETH".
   */
  chainId?: number;
}) {
  const walletChainId = useChainId();
  const chainId = viewChainId ?? walletChainId;
  const { holders, unavailable: holdersUnavailable } = useTokenHolders(token, chainId);
  // Price of the chain's QUOTE asset, not necessarily ETH: exactly 1 on Arc,
  // where the pool pairs against USDC. Using the ETH oracle there would inflate
  // every market cap by roughly the ETH price.
  const { usd: quoteUsd } = useQuoteUsdPrice(chainId);
  // "ETH" on Robinhood, "USDC" on Arc. The wrapped form is the same symbol with
  // a W prefix, which holds for both.
  const sym = quoteSymbol(chainId);

  const marketCapUsd = quoteUsd !== null ? marketCapEth * quoteUsd : null;
  const priceUsd = quoteUsd !== null && priceWeth > 0 ? priceWeth * quoteUsd : null;

  const rows: Array<{ label: string; value: string; sub?: string }> = [
    {
      label: "Price",
      // USD headline; fall back to the quote-asset price if the feed is down.
      value:
        priceWeth <= 0
          ? "…"
          : priceUsd !== null
            ? formatUsdPrice(priceUsd)
            : `${formatFloatPrice(priceWeth)} ${sym}`,
      sub:
        priceUsd !== null && priceWeth > 0 ? `${formatFloatPrice(priceWeth)} ${sym}` : undefined,
    },
    {
      label: "Market Cap",
      // USD headline; fall back to the quote-denominated FDV if the feed is down.
      value:
        marketCapEth <= 0
          ? "…"
          : marketCapUsd !== null
            ? formatUsd(marketCapUsd)
            : `${marketCapEth.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${sym}`,
      sub:
        marketCapUsd !== null && marketCapEth > 0
          ? `${marketCapEth.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${sym} FDV`
          : undefined,
    },
    {
      label: "Holders",
      value: holdersUnavailable ? "n/a" : holders.length.toString(),
    },
  ];

  // Horizontal strip (exchange-style): one row of stats above the chart.
  if (variant === "strip") {
    return (
      <div className="card grid grid-cols-2 sm:grid-cols-3 sm:divide-x sm:divide-[#D5E0E7]">
        {rows.map((row) => (
          <div key={row.label} className="px-4 py-3">
            <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-[#41464C]">
              {row.label}
            </p>
            <p className="mt-1 break-words font-display text-base font-bold tabular-nums text-[#1B3158]">
              {row.value}
            </p>
            {row.sub && (
              <p className="mt-0.5 break-words text-[10px] tabular-nums text-[#41464C]">
                {row.sub}
              </p>
            )}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="card p-5">
      <h3 className="flex items-center gap-2 font-display font-bold text-[#1B3158]">
        <Activity className="h-4 w-4 text-[#664C88]" />
        Stats
      </h3>
      <div className="mt-4 grid grid-cols-2 gap-2">
        {rows.map((row) => (
          <div
            key={row.label}
            className="rounded-lg border border-[#D5E0E7] bg-[#F4F6F8] p-2.5"
          >
            <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-[#41464C]">
              {row.label}
            </p>
            <p className="mt-1 break-words font-display text-sm tabular-nums text-[#1B3158]">
              {row.value}
            </p>
            {row.sub && (
              <p className="mt-0.5 break-words text-[10px] tabular-nums text-[#41464C]">
                {row.sub}
              </p>
            )}
          </div>
        ))}
      </div>
      <p className="mt-3 text-[11px] text-[#41464C]">
        {/* The venue is read from the deployment, never spelled out: higher.fm
            opens its positions on up., and telling a buyer their money is in a
            Uniswap V3 pool when it is not is a factual error, not a branding one. */}
        {onCurve
          ? `Live on ${SITE_VENUE_LABEL} · ${bpsToPercent(progressBps)} of the curve sold toward bond.`
          : `Price and market cap from the ${SITE_VENUE_LABEL} pool. Live on ${SITE_VENUE_LABEL}.`}
      </p>
    </div>
  );
}
