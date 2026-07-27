"use client";

import { Activity } from "lucide-react";
import { useChainId } from "wagmi";
import type { Address } from "viem";
import { quoteSymbol } from "@/lib/config";
import { useTokenHolders } from "@/lib/events";
import { bpsToPercent, formatEth, formatFloatPrice, formatUsd, formatUsdPrice } from "@/lib/format";
import { useQuoteUsdPrice } from "@/lib/price";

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
  const wrappedSym = `W${sym}`;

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
      label: onCurve ? "Collected" : "Liquidity",
      // USD headline (matches Price / Market cap), raw quote amount as the subline.
      value:
        wethInPool === undefined
          ? "…"
          : quoteUsd !== null
            ? formatUsd(Number(wethInPool) / 1e18 * quoteUsd)
            : `${formatEth(wethInPool)} ${onCurve ? sym : wrappedSym}`,
      sub:
        wethInPool !== undefined && quoteUsd !== null
          ? `${formatEth(wethInPool)} ${onCurve ? sym : wrappedSym}`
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
      <div className="card grid grid-cols-2 sm:grid-cols-4 sm:divide-x sm:divide-white/[0.08]">
        {rows.map((row) => (
          <div key={row.label} className="px-4 py-3">
            <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#D3C5AC]">
              {row.label}
            </p>
            <p className="mt-1 break-words font-mono text-base font-bold tabular-nums text-[#E8E1DF]">
              {row.value}
            </p>
            {row.sub && (
              <p className="mt-0.5 break-words font-mono text-[10px] tabular-nums text-[#78716C]">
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
      <h3 className="flex items-center gap-2 font-bold text-[#E8E1DF]">
        <Activity className="h-4 w-4 text-[#F7BE1D]" />
        Stats
      </h3>
      <div className="mt-4 grid grid-cols-2 gap-2">
        {rows.map((row) => (
          <div
            key={row.label}
            className="rounded-lg border border-white/[0.08] bg-[#100E0D] p-2.5"
          >
            <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#D3C5AC]">
              {row.label}
            </p>
            <p className="mt-1 break-words font-mono text-sm tabular-nums text-[#E8E1DF]">
              {row.value}
            </p>
            {row.sub && (
              <p className="mt-0.5 break-words font-mono text-[10px] tabular-nums text-[#78716C]">
                {row.sub}
              </p>
            )}
          </div>
        ))}
      </div>
      <p className="mt-3 text-[11px] text-[#78716C]">
        {onCurve
          ? `Live on Uniswap · ${bpsToPercent(progressBps)} of the curve sold toward bond.`
          : "Price & market cap from the Uniswap V3 pool. Live on Uniswap."}
      </p>
    </div>
  );
}
