"use client";

import Link from "next/link";
import { useState, type MouseEvent } from "react";
import type { Address } from "viem";
import { Sk } from "./Skeleton";
import { feeLabel, usd } from "./portfolioFormat";

/**
 * The group band above one pool's positions on the Portfolio dashboard: the pair
 * (linking to that pool's terminal page), the pool's own fee APR, and the
 * wallet's SUBTOTAL in that pool, plus the per-pool Collect all / Close all.
 *
 * Two shapes, one set of props, same as the position row/card:
 *
 *   PortfolioPoolBandRow — a <tr> whose cells line up with the sm+ table, so the
 *                          subtotal sits directly above the Value / Unclaimed
 *                          columns it totals.
 *   PortfolioPoolHeader  — the stacked header used below sm.
 *
 * Presentational — both buttons call back into the page's single writeContract.
 */

type BandProps = {
  pool: Address;
  symbol0?: string;
  symbol1?: string;
  logo0?: string;
  logo1?: string;
  feeTier?: number;
  /** Sum of this pool's position values in USD. */
  valueUsd: number;
  /** Sum of this pool's unclaimed fees in USD. */
  feesUsd: number;
  /** False when the pool has no USD price — the value is then meaningless. */
  priced: boolean;
  /** The POOL's 24h fee APR, pre-formatted; null when it cannot be derived. */
  aprLabel?: string | null;
  positionCount: number;
  /** How many positions ONE click of Collect all actually claims. */
  collectCount: number;
  /**
   * How many are left for a second click: the router claims at most 20 per
   * transaction, and a pool mixing WETH-paired positions with non-WETH ones
   * claims the routed set first. Labelling from the untruncated count is what
   * let "Collect all (25)" claim 20 and still report success.
   */
  collectRemaining?: number;
  /** How many positions in this pool still hold liquidity (are closable). */
  closeCount?: number;
  pending: boolean;
  onCollectAll: () => void;
  onCloseAll?: () => void;
};

function Avatar({ symbol, logo }: { symbol?: string; logo?: string }) {
  const [err, setErr] = useState(false);
  const cls = "h-6 w-6 rounded-full ring-2 ring-[#FFFFFF] bg-[#F4F6F8] object-cover";
  if (logo && !err) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={logo} alt={symbol ?? ""} onError={() => setErr(true)} className={cls} />;
  }
  return <div className={`${cls} flex items-center justify-center text-[9px] font-semibold text-[#41464C]`}>{symbol?.[0]?.toUpperCase() ?? "?"}</div>;
}

/** Pair avatars + SYM/SYM + fee tier, linking to the pool page. */
function PoolIdentity({ pool, symbol0, symbol1, logo0, logo1, feeTier, aprLabel, positionCount }: Pick<BandProps, "pool" | "symbol0" | "symbol1" | "logo0" | "logo1" | "feeTier" | "aprLabel" | "positionCount">) {
  const loading = !symbol0 || !symbol1;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
      <Link href={`/terminal/${pool}`} className="group flex min-w-0 items-center gap-2" onClick={(e: MouseEvent) => e.stopPropagation()}>
        <div className="flex shrink-0 -space-x-2">
          <Avatar symbol={symbol0} logo={logo0} />
          <Avatar symbol={symbol1} logo={logo1} />
        </div>
        {loading ? (
          <Sk className="h-4 w-28" />
        ) : (
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-sm font-bold text-[#1B3158] transition-colors group-hover:text-teal-300">
              {symbol0}
              <span className="font-medium text-[#41464C]">/</span>
              {symbol1}
            </span>
            {feeTier !== undefined && (
              <span className="shrink-0 rounded border border-[#D5E0E7] bg-[#F4F6F8] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-amber-400/90">{feeLabel(feeTier)}</span>
            )}
            <span className="shrink-0 text-[11px] text-[#41464C] transition-colors group-hover:text-amber-400/70" aria-hidden>
              ↗
            </span>
          </span>
        )}
      </Link>

      <span className="shrink-0 whitespace-nowrap text-[11px] tabular-nums text-[#41464C]">
        {positionCount} position{positionCount === 1 ? "" : "s"}
      </span>

      {aprLabel && (
        <span
          className="shrink-0 whitespace-nowrap text-[10px] uppercase tracking-wider text-[#41464C]"
          title="The pool's own fee APR: its last 24h of fees over its TVL, annualized. This is the pool's rate, not your position's return. A concentrated position earns a multiple of it while in range, and nothing while out of range."
        >
          Pool APR <span className="font-mono text-[11px] font-bold normal-case tracking-normal tabular-nums text-amber-400">{aprLabel}</span>
        </span>
      )}
    </div>
  );
}

/** Close all (two step) + Collect all for one pool. */
function PoolActions({ collectCount, collectRemaining, closeCount, pending, onCollectAll, onCloseAll }: Pick<BandProps, "collectCount" | "collectRemaining" | "closeCount" | "pending" | "onCollectAll" | "onCloseAll">) {
  const [confirmClose, setConfirmClose] = useState(false);
  return (
    <div className="flex shrink-0 items-center justify-end gap-1.5">
      {onCloseAll &&
        (closeCount ?? 0) > 0 &&
        (confirmClose ? (
          <>
            <button
              onClick={() => {
                setConfirmClose(false);
                onCloseAll();
              }}
              disabled={pending}
              className="rounded-md bg-red-500/90 px-2 py-1 text-[10px] font-semibold text-[#FFFFFF] transition-colors hover:bg-red-500 disabled:opacity-50"
            >
              {pending ? "…" : `Confirm close ${closeCount}`}
            </button>
            <button onClick={() => setConfirmClose(false)} className="px-1 text-[10px] text-[#41464C] transition-colors hover:text-[#41464C]">
              Cancel
            </button>
          </>
        ) : (
          <button
            onClick={() => setConfirmClose(true)}
            disabled={pending}
            title={`Withdraw all liquidity + fees from ${closeCount} position${closeCount === 1 ? "" : "s"} in this pool`}
            className="rounded-md border border-[#E3BDB3] px-2.5 py-1 text-[10px] font-semibold text-red-300/90 transition-colors hover:bg-red-500/10 disabled:opacity-50"
          >
            Close all ({closeCount})
          </button>
        ))}
      {collectCount > 0 && (
        <button
          onClick={onCollectAll}
          disabled={pending}
          title={
            collectRemaining
              ? `Claims ${collectCount} of ${collectCount + collectRemaining} positions in this transaction. Click again for the remaining ${collectRemaining}.`
              : `Claim fees from ${collectCount} position${collectCount === 1 ? "" : "s"} in this pool`
          }
          className={`rounded-md px-2.5 py-1 text-[10px] font-semibold transition-colors ${
            pending ? "cursor-not-allowed bg-[#F4F6F8] text-[#41464C]" : "bg-amber-500 text-[#FFFFFF] hover:bg-amber-400"
          }`}
        >
          {pending ? "…" : collectRemaining ? `Collect ${collectCount} of ${collectCount + collectRemaining}` : `Collect all (${collectCount})`}
        </button>
      )}
    </div>
  );
}

// ---- sm+ : the subtotal row that opens each pool's block -------------------

export function PortfolioPoolBandRow(p: BandProps) {
  return (
    <tr className="border-t border-[#F4F6F8] bg-[#FFFFFF]">
      {/* spans Position + Status, both of which render at every breakpoint */}
      <td colSpan={2} className="py-2.5 pl-3 pr-3 align-middle">
        <PoolIdentity
          pool={p.pool}
          symbol0={p.symbol0}
          symbol1={p.symbol1}
          logo0={p.logo0}
          logo1={p.logo1}
          feeTier={p.feeTier}
          aprLabel={p.aprLabel}
          positionCount={p.positionCount}
        />
      </td>
      <td className="hidden md:table-cell" />
      <td className="px-3 py-2.5 text-right align-middle">
        {p.priced && <span className="font-mono text-sm font-bold tabular-nums text-[#1B3158]" title="Total value of your positions in this pool">{usd(p.valueUsd)}</span>}
      </td>
      <td className="px-3 py-2.5 text-right align-middle">
        {p.priced && p.feesUsd > 0 && (
          <span className="font-mono text-xs font-semibold tabular-nums text-teal-300" title="Unclaimed fees across your positions in this pool">
            {usd(p.feesUsd)}
          </span>
        )}
      </td>
      <td className="whitespace-nowrap py-2.5 pl-3 pr-3 text-right align-middle">
        <PoolActions collectCount={p.collectCount} collectRemaining={p.collectRemaining} closeCount={p.closeCount} pending={p.pending} onCollectAll={p.onCollectAll} onCloseAll={p.onCloseAll} />
      </td>
    </tr>
  );
}

// ---- below sm : the same band, stacked ------------------------------------

export default function PortfolioPoolHeader(p: BandProps) {
  return (
    <div className="rounded-xl border border-[#F4F6F8] bg-[#FFFFFF] px-3 py-2.5">
      <PoolIdentity
        pool={p.pool}
        symbol0={p.symbol0}
        symbol1={p.symbol1}
        logo0={p.logo0}
        logo1={p.logo1}
        feeTier={p.feeTier}
        aprLabel={p.aprLabel}
        positionCount={p.positionCount}
      />
      <div className="mt-2 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="flex items-end gap-4">
          {p.priced && (
            <div>
              <div className="text-[9px] font-semibold uppercase tracking-wider text-[#41464C]">Pool value</div>
              <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[#1B3158]">{usd(p.valueUsd)}</div>
            </div>
          )}
          {p.priced && p.feesUsd > 0 && (
            <div>
              <div className="text-[9px] font-semibold uppercase tracking-wider text-[#41464C]">Unclaimed</div>
              <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-teal-300">{usd(p.feesUsd)}</div>
            </div>
          )}
        </div>
        <PoolActions collectCount={p.collectCount} collectRemaining={p.collectRemaining} closeCount={p.closeCount} pending={p.pending} onCollectAll={p.onCollectAll} onCloseAll={p.onCloseAll} />
      </div>
    </div>
  );
}
