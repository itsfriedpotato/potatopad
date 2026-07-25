"use client";

import { chainName } from "@/lib/config";
import { CHAIN_ICONS } from "@/lib/chainIcons";

/**
 * Small per-chain badge for the combined Discover feed, where cards from
 * different chains sit side by side and "which chain is this?" is otherwise
 * unanswerable from the card alone.
 *
 * Shows the chain's official logo plus a short label. The artwork comes from
 * lib/chainIcons.ts, the same source RainbowKit's network switcher uses, so the
 * two never disagree about what a chain looks like.
 */
/**
 * Just the chain's logo mark on its brand backdrop, no chip or label.
 *
 * Used by the header's network pill and by {ChainBadge}. Renders nothing for a
 * chain with no artwork, so callers can drop it in unconditionally.
 */
export function ChainLogo({
  chainId,
  className = "h-3.5 w-3.5",
}: {
  chainId: number;
  className?: string;
}) {
  const spec = CHAIN_ICONS[chainId];
  if (!spec) return null;
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center rounded-full p-[2px] ${className}`}
      style={{ backgroundColor: spec.background }}
    >
      {/* Plain <img>, not next/image: these are tiny static SVGs where the
          optimizer would add a request and cost more than it saves. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={spec.src} alt="" className="h-full w-full object-contain" />
    </span>
  );
}

export function ChainBadge({
  chainId,
  className = "",
  /** Logo only, no text — for tight spots. The name stays in the tooltip. */
  iconOnly = false,
}: {
  chainId: number;
  className?: string;
  iconOnly?: boolean;
}) {
  const spec = CHAIN_ICONS[chainId];
  const name = chainName(chainId);

  // A chain with no logo yet still gets a readable text chip rather than nothing.
  if (!spec) {
    return (
      <span
        title={name}
        className={`inline-flex shrink-0 items-center rounded border border-neutral-700 bg-neutral-800/60 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-neutral-400 ${className}`}
      >
        {name}
      </span>
    );
  }

  return (
    <span
      title={name}
      className={`inline-flex shrink-0 items-center gap-1 rounded border py-0.5 text-[10px] font-semibold uppercase tracking-wide ${spec.chipClass} ${iconOnly ? "px-0.5" : "pl-0.5 pr-1.5"} ${className}`}
    >
      <ChainLogo chainId={chainId} />
      {!iconOnly && spec.label}
    </span>
  );
}
