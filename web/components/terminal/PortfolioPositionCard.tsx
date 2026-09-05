"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type MouseEvent } from "react";
import type { Address } from "viem";
import { LP_ROUTER_FEE_BPS } from "@/lib/terminal/lpRouter";
import { SITE_NAME } from "@/lib/siteBrand";

/**
 * One position on the Portfolio page, in the two shapes the dashboard needs:
 *
 *   PortfolioPositionRow  — a <tr> in the sm+ positions table (the default view).
 *   PortfolioPositionCard — the stacked card the table collapses into below sm,
 *                           where a six column table cannot fit a 390px screen.
 *
 * Both take the SAME props object so the page can spread one value into both and
 * they can never drift apart. Whichever is on screen, the whole row/card
 * navigates to its pool's terminal page, while the action buttons stop
 * propagation so collecting or closing never also navigates away.
 *
 * Presentational: every number arrives pre-formatted from the page, and the
 * buttons call back into the page's single writeContract (one shared pending
 * state, so two rows can't both submit). The page also decides where a claim
 * goes — see `claim` — so this file only picks the label and the tooltip.
 */

export type PositionProps = {
  pool: Address;
  tokenId: bigint;
  rangeLabel: string;
  valueLabel: string;
  valueTitle?: string;
  feesLabel: string;
  feesTitle?: string;
  inRange: boolean;
  /** Liquidity fully withdrawn — the NFT still exists and may hold fees. */
  closed: boolean;
  hasFees: boolean;
  /**
   * How this position's fees get claimed, when the page routes claims through
   * the PotatoPad fee router: "router" (fee taken off the WETH side) or
   * "approve" (the one-time NFT operator approval the router needs, sent first).
   * Undefined means the plain NPM collect, which is the only option while the
   * router is undeployed — the button then renders exactly as it always has.
   */
  claim?: "router" | "approve";
  pending: boolean;
  onCollect: () => void;
  /** Withdraw all liquidity + fees to the wallet. */
  onClose?: () => void;
};

const STATUS_TITLE = {
  closed: "This position has no liquidity left. It was withdrawn, but the NFT (and any uncollected fees) is still yours.",
  in: "Current price is inside this range, so it holds both tokens and earns fees.",
  out: "Current price is outside this range, so it holds a single token and earns no fees until price reaches it. Normal for Bid-Ask edges.",
} as const;

/** In range / Out of range / Closed, as a single quiet pill. */
function StatusPill({ closed, inRange }: { closed: boolean; inRange: boolean }) {
  return (
    <span
      title={closed ? STATUS_TITLE.closed : inRange ? STATUS_TITLE.in : STATUS_TITLE.out}
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide ${
        closed ? "bg-[#F4F6F8] text-[#41464C]" : inRange ? "bg-teal-400/15 text-teal-300" : "bg-red-400/10 text-red-300/90"
      }`}
    >
      <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${closed ? "bg-[#41464C]" : inRange ? "bg-teal-400" : "bg-red-400/80"}`} />
      {closed ? "Closed" : inRange ? "In range" : "Out of range"}
    </span>
  );
}

/**
 * Close (two step confirm) + Collect, shared by the row and the card. The
 * confirm lives here so each rendered instance owns its own — only one of the
 * two trees is ever on screen, so they cannot disagree.
 */
function Actions({ closed, hasFees, claim, pending, onCollect, onClose }: Pick<PositionProps, "closed" | "hasFees" | "claim" | "pending" | "onCollect" | "onClose">) {
  const [confirming, setConfirming] = useState(false);
  const stop = (e: MouseEvent) => e.stopPropagation();

  return (
    <div className="flex shrink-0 items-center justify-end gap-1.5">
      {onClose &&
        !closed &&
        (confirming ? (
          <>
            <button
              onClick={(e) => {
                stop(e);
                setConfirming(false);
                onClose();
              }}
              disabled={pending}
              className="rounded-md bg-red-500/90 px-2 py-1 text-[10px] font-semibold text-[#FFFFFF] transition-colors hover:bg-red-500 disabled:opacity-50"
            >
              {pending ? "…" : "Confirm"}
            </button>
            <button
              onClick={(e) => {
                stop(e);
                setConfirming(false);
              }}
              className="px-1 text-[10px] text-[#41464C] transition-colors hover:text-[#41464C]"
            >
              Cancel
            </button>
          </>
        ) : (
          <button
            onClick={(e) => {
              stop(e);
              setConfirming(true);
            }}
            disabled={pending}
            title="Withdraw all liquidity + fees to your wallet (returns WETH + token)"
            className="rounded-md border border-[#E3BDB3] px-2.5 py-1 text-[10px] font-semibold text-red-300/90 transition-colors hover:bg-red-500/10 disabled:opacity-50"
          >
            Close
          </button>
        ))}
      <button
        disabled={!hasFees || pending}
        onClick={(e) => {
          stop(e);
          onCollect();
        }}
        title={
          claim === "approve"
            ? `One time only: approves the ${SITE_NAME} fee router so it can claim for you. Your position NFT stays in your wallet.`
            : claim === "router"
              ? `Claim this position's fees. The router keeps ${LP_ROUTER_FEE_BPS / 100}% of the WETH side of the claim.`
              : undefined
        }
        className={`rounded-md px-2.5 py-1 text-[10px] font-semibold transition-colors ${
          hasFees && !pending ? "bg-amber-500 text-[#FFFFFF] hover:bg-amber-400" : "cursor-not-allowed text-[#41464C]"
        }`}
      >
        {pending ? "…" : claim === "approve" ? "Approve" : "Collect"}
      </button>
    </div>
  );
}

/**
 * Row/card click-through to the pool page, keyboard included. No `role` here:
 * the card adds role="button" (it is a div), while the row must keep its native
 * table-row role or it drops out of the table for screen readers — the row's
 * first cell carries a real link instead.
 */
function useOpenPool(pool: Address, tokenId: bigint) {
  const router = useRouter();
  const open = () => router.push(`/terminal/${pool}`);
  return {
    tabIndex: 0,
    "aria-label": `Open pool page for position ${tokenId}`,
    onClick: open,
    onKeyDown: (e: React.KeyboardEvent) => {
      // Only the row/card itself: Enter on an inner button bubbles up here.
      if (e.target !== e.currentTarget) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    },
  };
}

// ---- sm+ : one line of the positions table --------------------------------

export function PortfolioPositionRow(p: PositionProps) {
  const nav = useOpenPool(p.pool, p.tokenId);
  return (
    <tr
      {...nav}
      className="group cursor-pointer border-t border-[#F4F6F8] transition-colors hover:bg-amber-500/[0.045] focus:outline-none focus-visible:bg-amber-500/[0.07]"
    >
      <td className="py-2.5 pl-3 pr-3 align-middle">
        {/* A real link, so the pool page survives middle-click / open in new tab
            and the row is reachable without relying on the row's own keydown. */}
        <Link
          href={`/terminal/${p.pool}`}
          onClick={(e) => e.stopPropagation()}
          title={`Open the pool page (position #${String(p.tokenId)})`}
          className="font-mono text-[11px] tabular-nums text-[#41464C] transition-colors hover:text-[#1B3158]"
        >
          #{String(p.tokenId)}
          <span className="ml-1.5 text-[#908290] transition-colors group-hover:text-amber-400/70" aria-hidden>
            ↗
          </span>
        </Link>
        {/* sm..md has no Range column — keep the range visible as a subline. */}
        <div className="mt-0.5 max-w-[150px] truncate font-mono text-[10px] tabular-nums text-[#41464C] md:hidden" title={p.rangeLabel}>
          {p.rangeLabel}
        </div>
      </td>
      <td className="px-3 py-2.5 align-middle">
        <StatusPill closed={p.closed} inRange={p.inRange} />
      </td>
      <td className="hidden px-3 py-2.5 align-middle md:table-cell">
        <span className="block max-w-[190px] truncate font-mono text-xs tabular-nums text-[#41464C]" title={p.rangeLabel}>
          {p.rangeLabel}
        </span>
      </td>
      <td className="px-3 py-2.5 text-right align-middle">
        <span className="ml-auto block max-w-[180px] truncate font-mono text-sm font-bold tabular-nums text-[#1B3158]" title={p.valueTitle}>
          {p.valueLabel}
        </span>
      </td>
      <td className="px-3 py-2.5 text-right align-middle">
        <span
          className={`ml-auto block max-w-[170px] truncate font-mono text-xs font-semibold tabular-nums ${p.hasFees ? "text-teal-300" : "text-[#41464C]"}`}
          title={p.feesTitle}
        >
          {p.feesLabel}
        </span>
      </td>
      <td className="whitespace-nowrap py-2.5 pl-3 pr-3 text-right align-middle">
        <Actions closed={p.closed} hasFees={p.hasFees} claim={p.claim} pending={p.pending} onCollect={p.onCollect} onClose={p.onClose} />
      </td>
    </tr>
  );
}

// ---- below sm : the same position, stacked --------------------------------

export default function PortfolioPositionCard(p: PositionProps) {
  const nav = useOpenPool(p.pool, p.tokenId);
  return (
    <div
      {...nav}
      role="button"
      className="group cursor-pointer rounded-xl border border-[#F4F6F8] bg-[#F4F6F8] p-3 transition-colors hover:border-[#D5E0E7] focus:outline-none focus-visible:border-amber-500/60 focus-visible:ring-1 focus-visible:ring-amber-500/40"
    >
      <div className="flex items-center justify-between gap-2">
        <StatusPill closed={p.closed} inRange={p.inRange} />
        <span className="shrink-0 font-mono text-[10px] tabular-nums text-[#41464C]">
          #{String(p.tokenId)}
          <span className="ml-1 text-[#908290] transition-colors group-hover:text-amber-400/70" aria-hidden>
            ↗
          </span>
        </span>
      </div>

      <div className="mt-2.5 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[9px] font-semibold uppercase tracking-wider text-[#41464C]">Value</div>
          <div className="mt-0.5 truncate font-mono text-lg font-bold tabular-nums text-[#1B3158]" title={p.valueTitle}>
            {p.valueLabel}
          </div>
        </div>
        <div className="min-w-0 text-right">
          <div className="text-[9px] font-semibold uppercase tracking-wider text-[#41464C]">Unclaimed</div>
          <div className={`mt-0.5 truncate font-mono text-sm font-semibold tabular-nums ${p.hasFees ? "text-teal-300" : "text-[#41464C]"}`} title={p.feesTitle}>
            {p.feesLabel}
          </div>
        </div>
      </div>

      <div className="mt-2 flex items-baseline gap-1.5 border-t border-[#F4F6F8] pt-2">
        <span className="shrink-0 text-[9px] font-semibold uppercase tracking-wider text-[#41464C]">Range</span>
        <span className="truncate font-mono text-[11px] tabular-nums text-[#41464C]" title={p.rangeLabel}>
          {p.rangeLabel}
        </span>
      </div>

      <div className="mt-2.5">
        <Actions closed={p.closed} hasFees={p.hasFees} claim={p.claim} pending={p.pending} onCollect={p.onCollect} onClose={p.onClose} />
      </div>
    </div>
  );
}
