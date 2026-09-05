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
        <TrendingUp className="h-4 w-4 text-[#664C88]" />
        <h2 className="font-display text-sm font-bold uppercase tracking-wider text-[#1B3158]">
          Trending now
        </h2>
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
      className="group relative aspect-square overflow-hidden rounded-lg border border-[#D5E0E7] bg-[#FFFFFF] transition-transform hover:-translate-y-0.5"
    >
      <TokenAvatar address={row.address} symbol={row.symbol} imageURI={row.imageURI} fill />
      {/* The caption plate sits on arbitrary token art, so it needs its own
          ground. It used to be a black gradient wash plus a blurred black bar,
          which on a light page left ink text sitting on near-black. It is a
          near-solid panel plate with a 1px rule now: flat, and legible over any
          image (design/DESIGN.md 3). */}
      <div className="absolute inset-x-0 bottom-0 border-t border-[#D5E0E7] bg-[rgba(244,246,248,0.92)] p-2.5">
        <h3 className="truncate font-display text-sm font-bold text-[#1B3158]">{row.name}</h3>
        {description && (
          <p className="mt-0.5 truncate text-[11px] text-[#41464C]">{description}</p>
        )}
        <div className="mt-0.5 flex items-center justify-between gap-1">
          <span className="truncate text-[11px] font-medium text-[#664C88]">${row.symbol}</span>
          {mcUsd > 0 && (
            <span className="shrink-0 text-[10px] tabular-nums text-[#41464C]">
              {formatUsd(mcUsd)} MC
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}
