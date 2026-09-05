"use client";

import type { ReactNode } from "react";
import { Sk } from "./Skeleton";
import { usd } from "./portfolioFormat";

/**
 * The Portfolio dashboard's headline strip: what the connected wallet's LP is
 * worth right now, what is claimable, and how it is spread. Presentational only
 * — the page does every read and hands down finished numbers, and the one action
 * (Collect all) calls back into the page's single writeContract.
 *
 * Deliberately NOT shown: PnL, win rate, all-time deposits. There is no
 * historical indexer behind this page, so those would be invented numbers.
 */

function Tile({
  label,
  children,
  hint,
  action,
  divide,
  className = "",
}: {
  label: string;
  children: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
  divide?: boolean;
  className?: string;
}) {
  return (
    <div className={`${divide ? "lg:border-l lg:border-[#F4F6F8] lg:pl-6" : ""} ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-[#41464C]">{label}</span>
        {action}
      </div>
      <div className="mt-1.5">{children}</div>
      {hint ? <div className="mt-1 text-[10px] leading-relaxed text-[#41464C]">{hint}</div> : null}
    </div>
  );
}

export default function PortfolioSummary({
  totalUsd,
  feesUsd,
  positionCount,
  poolCount,
  inRangeCount,
  totalNote,
  loading,
  collectCount,
  pending,
  onCollectAll,
}: {
  totalUsd: number;
  feesUsd: number;
  positionCount: number;
  poolCount: number;
  /** How many of those positions are currently earning (price inside the range). */
  inRangeCount?: number;
  /** What the totals could not account for (unpriced / unresolved), if anything. */
  totalNote?: string;
  loading: boolean;
  /** How many positions currently have fees to claim. */
  collectCount: number;
  pending: boolean;
  onCollectAll: () => void;
}) {
  return (
    <section className="rounded-2xl border border-[#F4F6F8] bg-[#F4F6F8] p-4 sm:p-5">
      <div className="grid grid-cols-2 gap-x-4 gap-y-5 sm:gap-x-6 lg:grid-cols-4">
        {/* The decision-critical figure: full width on phones, and a size louder
            than every other tile so it reads first at any breakpoint. */}
        <Tile label="Total portfolio value" hint={!loading ? totalNote : undefined} className="col-span-2 lg:col-span-1">
          {loading ? <Sk className="h-9 w-40" /> : <span className="font-mono text-3xl font-bold tabular-nums text-[#1B3158]">{usd(totalUsd)}</span>}
        </Tile>

        <Tile
          label="Claimable fees"
          divide
          className="col-span-2 lg:col-span-1"
          action={
            !loading && collectCount > 0 ? (
              <button
                onClick={onCollectAll}
                disabled={pending}
                title={`Claim fees from ${collectCount} position${collectCount === 1 ? "" : "s"} in one transaction`}
                className={`rounded-md px-2.5 py-1 text-[10px] font-semibold transition-colors ${
                  pending ? "cursor-not-allowed bg-[#F4F6F8] text-[#41464C]" : "bg-amber-500 text-[#FFFFFF] hover:bg-amber-400"
                }`}
              >
                {pending ? "…" : `Collect all (${collectCount})`}
              </button>
            ) : undefined
          }
        >
          {loading ? <Sk className="h-8 w-24" /> : <span className={`font-mono text-2xl font-bold tabular-nums ${feesUsd > 0 ? "text-amber-400" : "text-[#41464C]"}`}>{usd(feesUsd)}</span>}
        </Tile>

        <Tile
          label="Positions"
          divide
          hint={!loading && inRangeCount !== undefined && positionCount > 0 ? `${inRangeCount} in range` : undefined}
        >
          {loading ? <Sk className="h-8 w-12" /> : <span className="font-mono text-2xl font-bold tabular-nums text-[#1B3158]">{positionCount}</span>}
        </Tile>

        <Tile label="Pools" divide>
          {loading ? <Sk className="h-8 w-12" /> : <span className="font-mono text-2xl font-bold tabular-nums text-[#1B3158]">{poolCount}</span>}
        </Tile>
      </div>
    </section>
  );
}
