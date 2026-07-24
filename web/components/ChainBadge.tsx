"use client";

import { chainName } from "@/lib/config";

/**
 * Small per-chain badge for the combined Discover feed, where cards from
 * different chains sit side by side and "which chain is this?" is otherwise
 * unanswerable from the card alone.
 *
 * Deliberately text + colour rather than a logo: no chain logo asset exists in
 * web/public, and neither chain sets an `iconUrl` on its viem chain object, so
 * an <img> would just 404. A short label is honest and costs no request.
 */

/** Short display label per chain, and the accent it renders in. */
const BADGES: Record<number, { label: string; className: string }> = {
  4663: {
    label: "Robinhood",
    className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-400",
  },
  5042002: {
    label: "Arc",
    className: "border-sky-500/30 bg-sky-500/10 text-sky-400",
  },
};

export function ChainBadge({
  chainId,
  className = "",
}: {
  chainId: number;
  className?: string;
}) {
  const badge = BADGES[chainId] ?? {
    label: chainName(chainId),
    className: "border-neutral-700 bg-neutral-800/60 text-neutral-400",
  };

  return (
    <span
      title={chainName(chainId)}
      className={`inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${badge.className} ${className}`}
    >
      {badge.label}
    </span>
  );
}
