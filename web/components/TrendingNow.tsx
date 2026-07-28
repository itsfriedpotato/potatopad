"use client";

import Link from "next/link";
import { TrendingUp } from "lucide-react";
import { formatUsd } from "@/lib/format";
import { useQuoteUsdPrice } from "@/lib/price";
import { DEFAULT_ANALYTICS_CHAIN_ID, tokenHref } from "@/lib/robinhoodPublicClient";
import { TokenAvatar } from "@/components/TokenAvatar";
import type { TokenRow } from "@/components/TokenCard";
import { useTokenDescription } from "@/lib/tokenMeta/useTokenDescription";
import { useNarratives } from "@/lib/admin/useNarratives";

/**
 * "Trending Now" strip above the Discover grid: the handful of launches people
 * are actively buying right now, as compact image cards. Ranked by the SAME
 * signal the "Recent buys" sort uses (latest observed buy, then 24h volume, then
 * market cap), so it tracks real activity rather than a fixed order. The parent
 * decides when to show it (Growing tab, not searching, feed loaded).
 */
export function TrendingNow({ rows, chainId }: { rows: TokenRow[]; chainId?: number }) {
  const { usd: quoteUsd } = useQuoteUsdPrice(chainId ?? DEFAULT_ANALYTICS_CHAIN_ID);
  // The whole operator narrative map in ONE request (not per card). A token's admin
  // narrative wins over its creator/db description on the trending strip.
  const { narratives } = useNarratives();
  if (rows.length === 0) return null;

  return (
    <section className="mb-6">
      <div className="mb-3 flex items-center gap-2">
        <TrendingUp className="h-4 w-4 text-[#F7BE1D]" />
        <h2 className="text-sm font-bold uppercase tracking-wider text-[#D3C5AC]">Trending now</h2>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {rows.map((row) => (
          <TrendingCard
            key={row.address}
            row={row}
            chainId={chainId}
            quoteUsd={quoteUsd}
            adminNarrative={narratives[row.address.toLowerCase()]}
          />
        ))}
      </div>
    </section>
  );
}

/** One trending token as a compact image card, with an optional description subtitle. */
function TrendingCard({
  row,
  chainId,
  quoteUsd,
  adminNarrative,
}: {
  row: TokenRow;
  chainId?: number;
  quoteUsd: number | null;
  adminNarrative?: string;
}) {
  const rowChain = row.chainId ?? chainId ?? DEFAULT_ANALYTICS_CHAIN_ID;
  // db/on-chain description, falling back to the curated override map.
  const dbDescription = useTokenDescription(row.address);
  // Resolution order: operator narrative (admin DB) > creator/db description >
  // curated override (the last is already baked into useTokenDescription).
  const description = adminNarrative?.trim() || dbDescription;
  const mcUsd =
    quoteUsd !== null && row.marketCapEth != null && row.marketCapEth > 0
      ? row.marketCapEth * quoteUsd
      : 0;
  return (
    <Link
      href={tokenHref(row.address, rowChain)}
      className="group relative aspect-square overflow-hidden rounded-lg border border-white/[0.08] bg-[#1D1B1A] transition-transform hover:-translate-y-0.5"
    >
      <TokenAvatar address={row.address} symbol={row.symbol} imageURI={row.imageURI} fill />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 border-t border-white/[0.06] bg-black/40 p-2.5 backdrop-blur-md">
        <h3 className="truncate text-sm font-bold text-[#E8E1DF]">{row.name}</h3>
        {description && (
          <p className="mt-0.5 truncate text-[11px] text-[#A8A29E]">{description}</p>
        )}
        <div className="mt-0.5 flex items-center justify-between gap-1">
          <span className="truncate font-mono text-[11px] text-[#EAB308]">${row.symbol}</span>
          {mcUsd > 0 && (
            <span className="shrink-0 font-mono text-[10px] text-[#D3C5AC]">
              {formatUsd(mcUsd)} MC
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}
