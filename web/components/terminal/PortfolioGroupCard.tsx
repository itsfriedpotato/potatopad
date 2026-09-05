"use client";

import { useRouter } from "next/navigation";
import { useState, type MouseEvent } from "react";
import type { Address } from "viem";

/**
 * Several positions that were deposited together, collapsed into ONE line:
 *
 *   PortfolioGroupRow  — a <tr> in the sm+ positions table.
 *   PortfolioGroupCard — the stacked card below sm.
 *
 * Both take the SAME props object (the pattern PortfolioPositionCard uses) so the
 * two renderings cannot drift. Without this a 20 bin strategy deposit is 20
 * near-identical rows and the page is unreadable, which is the whole reason the
 * grouping exists — see positionGroups.ts for how a deposit is identified.
 *
 * The member rows are NOT children here: in the table they have to be siblings in
 * the same <tbody>, so the page emits [group row, ...member rows] itself and this
 * component only owns the summary line and the expand toggle.
 *
 * The shape NAME is inferred from the group's liquidity profile — nothing
 * on-chain records which preset was picked — so it is labelled as inferred and
 * the bar profile (the real per-bin liquidity) is shown beside it as the actual
 * evidence.
 */

/** One bin of the group's liquidity profile. */
export interface ProfileBar {
  /** 0..1, relative to the group's heaviest bin. */
  weight: number;
  inRange: boolean;
}

export type GroupProps = {
  pool: Address;
  /** Stable id for this group (the joined token ids). */
  groupKey: string;
  /** "Curve", "Bid-Ask", "12 bin spread", "4 adds at one range", … */
  title: string;
  /** Tooltip explaining where the title came from. */
  titleHint: string;
  bars: ProfileBar[];
  rangeLabel: string;
  valueLabel: string;
  valueTitle?: string;
  feesLabel: string;
  feesTitle?: string;
  memberCount: number;
  inRangeCount: number;
  /** Members with no liquidity left (still listed inside, may still owe fees). */
  closedCount: number;
  expanded: boolean;
  onToggle: () => void;
  /** True when the group has fees claimable in ONE batched NPM multicall. */
  hasFees: boolean;
  /** How many of this group's fee-bearing positions ONE click actually claims. */
  collectCount: number;
  /**
   * How many are left over afterwards, needing a second click. Non-zero when the
   * group exceeds the router's per-batch cap, or when it mixes WETH-paired
   * positions (which route through the fee router) with ones that do not.
   *
   * This replaced a `routedOnly` flag that was dead on arrival: it read
   * `anyFees && feePos.length === 0`, and since both sides used the same
   * predicate that is `X && !X`, so the explanation it gated never rendered.
   */
  collectRemaining: number;
  canClose: boolean;
  pending: boolean;
  onCollectAll: () => void;
  onCloseAll: () => void;
};

function Bars({ bars }: { bars: ProfileBar[] }) {
  if (bars.length === 0) return null;
  return (
    <span className="flex h-4 w-10 shrink-0 items-end gap-px" aria-hidden>
      {bars.map((b, i) => (
        <span
          key={i}
          className={`min-w-px flex-1 rounded-t-[1px] ${b.inRange ? "bg-teal-400/70" : "bg-[#D5E0E7]"}`}
          // Floor at 8% so an emptied bin still reads as a bin rather than a gap.
          style={{ height: `${Math.max(8, Math.round(b.weight * 100))}%` }}
        />
      ))}
    </span>
  );
}

/** "12 positions (1 closed) ▼" — the expand control, and the member count. */
function Toggle({ memberCount, closedCount, expanded, onToggle }: Pick<GroupProps, "memberCount" | "closedCount" | "expanded" | "onToggle">) {
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      aria-expanded={expanded}
      title={expanded ? "Hide the individual positions" : "Show the individual positions"}
      className="inline-flex items-center gap-1 rounded-md bg-[#F4F6F8] px-1.5 py-0.5 font-mono text-[9px] text-[#41464C] transition-colors hover:text-[#1B3158]"
    >
      {memberCount} positions{closedCount > 0 ? ` (${closedCount} closed)` : ""}
      <span aria-hidden>{expanded ? "▲" : "▼"}</span>
    </button>
  );
}

/** Collect all + Close all for the whole group (Close keeps the two step confirm). */
function GroupActions({ hasFees, collectCount, collectRemaining, canClose, pending, onCollectAll, onCloseAll }: Pick<GroupProps, "hasFees" | "collectCount" | "collectRemaining" | "canClose" | "pending" | "onCollectAll" | "onCloseAll">) {
  const [confirming, setConfirming] = useState(false);
  const stop = (e: MouseEvent) => e.stopPropagation();

  return (
    <div className="flex shrink-0 items-center justify-end gap-1.5">
      {canClose &&
        (confirming ? (
          <>
            <button
              onClick={(e) => {
                stop(e);
                setConfirming(false);
                onCloseAll();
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
            title="Withdraw every position in this group (liquidity + fees) to your wallet, in one transaction"
            className="rounded-md border border-[#E3BDB3] px-2.5 py-1 text-[10px] font-semibold text-red-300/90 transition-colors hover:bg-red-500/10 disabled:opacity-50"
          >
            Close all
          </button>
        ))}
      <button
        disabled={!hasFees || pending}
        onClick={(e) => {
          stop(e);
          onCollectAll();
        }}
        title={
          collectRemaining > 0
            ? `Claims ${collectCount} of ${collectCount + collectRemaining} positions in this transaction. Click again for the remaining ${collectRemaining}.`
            : "Claim every position in this group in one transaction"
        }
        className={`rounded-md px-2.5 py-1 text-[10px] font-semibold transition-colors ${hasFees && !pending ? "bg-amber-500 text-[#FFFFFF] hover:bg-amber-400" : "cursor-not-allowed text-[#41464C]"}`}
      >
        {pending ? "…" : collectRemaining > 0 ? `Collect ${collectCount} of ${collectCount + collectRemaining}` : "Collect all"}
      </button>
    </div>
  );
}

/** "8/12 in range", the group's answer to the single position status pill. */
function RangeCount({ inRangeCount, memberCount }: Pick<GroupProps, "inRangeCount" | "memberCount">) {
  const none = inRangeCount === 0;
  return (
    <span
      title={`${inRangeCount} of ${memberCount} positions in this group are in range and earning fees.`}
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide ${
        none ? "bg-red-400/10 text-red-300/90" : "bg-teal-400/15 text-teal-300"
      }`}
    >
      <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${none ? "bg-red-400/80" : "bg-teal-400"}`} />
      {inRangeCount}/{memberCount} in range
    </span>
  );
}

/**
 * Click-through to the pool page. Same contract as the position row/card: the
 * body navigates, every control inside stops propagation.
 */
function useOpenPool(pool: Address, memberCount: number) {
  const router = useRouter();
  const open = () => router.push(`/terminal/${pool}`);
  return {
    tabIndex: 0,
    "aria-label": `Open pool page for this group of ${memberCount} positions`,
    onClick: open,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    },
  };
}

// ---- sm+ : the group's summary line in the positions table ----------------

export function PortfolioGroupRow(p: GroupProps) {
  const nav = useOpenPool(p.pool, p.memberCount);
  return (
    <tr
      {...nav}
      className="cursor-pointer border-t border-[#F4F6F8] bg-[#FFFFFF] transition-colors hover:bg-amber-500/[0.045] focus:outline-none focus-visible:bg-amber-500/[0.07]"
    >
      <td className="py-2.5 pl-3 pr-3 align-middle">
        <div className="flex items-center gap-2">
          <Bars bars={p.bars} />
          <span className="truncate text-[11px] font-bold text-teal-300" title={p.titleHint}>
            {p.title}
          </span>
          <span className="shrink-0 text-[9px] text-[#41464C]" title={p.titleHint}>
            inferred
          </span>
        </div>
        <div className="mt-1">
          <Toggle memberCount={p.memberCount} closedCount={p.closedCount} expanded={p.expanded} onToggle={p.onToggle} />
        </div>
      </td>
      <td className="px-3 py-2.5 align-middle">
        <RangeCount inRangeCount={p.inRangeCount} memberCount={p.memberCount} />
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
        <span className={`ml-auto block max-w-[170px] truncate font-mono text-xs font-semibold tabular-nums ${p.hasFees ? "text-teal-300" : "text-[#41464C]"}`} title={p.feesTitle}>
          {p.feesLabel}
        </span>
      </td>
      <td className="whitespace-nowrap py-2.5 pl-3 pr-3 text-right align-middle">
        <GroupActions
          hasFees={p.hasFees}
          collectCount={p.collectCount}
          collectRemaining={p.collectRemaining}
          canClose={p.canClose}
          pending={p.pending}
          onCollectAll={p.onCollectAll}
          onCloseAll={p.onCloseAll}
        />
      </td>
    </tr>
  );
}

// ---- below sm : the same group, stacked -----------------------------------

export default function PortfolioGroupCard(p: GroupProps) {
  const nav = useOpenPool(p.pool, p.memberCount);
  return (
    <div
      {...nav}
      role="button"
      className="cursor-pointer rounded-xl border border-[#F4F6F8] bg-[#FFFFFF] p-3 transition-colors hover:border-[#D5E0E7] focus:outline-none focus-visible:border-amber-500/60 focus-visible:ring-1 focus-visible:ring-amber-500/40"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Bars bars={p.bars} />
          <span className="truncate text-[11px] font-bold text-teal-300" title={p.titleHint}>
            {p.title}
          </span>
          <span className="shrink-0 text-[9px] text-[#41464C]" title={p.titleHint}>
            inferred
          </span>
        </div>
        <RangeCount inRangeCount={p.inRangeCount} memberCount={p.memberCount} />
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

      <div className="mt-2.5 flex items-center justify-between gap-2">
        <Toggle memberCount={p.memberCount} closedCount={p.closedCount} expanded={p.expanded} onToggle={p.onToggle} />
        <GroupActions
          hasFees={p.hasFees}
          collectCount={p.collectCount}
          collectRemaining={p.collectRemaining}
          canClose={p.canClose}
          pending={p.pending}
          onCollectAll={p.onCollectAll}
          onCloseAll={p.onCloseAll}
        />
      </div>
    </div>
  );
}
