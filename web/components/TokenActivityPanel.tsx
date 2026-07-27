"use client";

// One card with a tab switcher across the top: "Trades" (default) and
// "Holders". Trades is what traders want to see first, so it leads. Each tab
// reuses the existing card in its embedded mode (no inner card / no title) so
// this wrapper owns the single `.card` surface and the tab chrome only.

import { ArrowLeftRight, Users } from "lucide-react";
import { useState } from "react";
import type { Address } from "viem";
import { ZERO_ADDRESS } from "@/lib/config";
import { ActivityTabs } from "@/components/ActivityTabs";
import { TradesCard } from "@/components/TradesCard";

type ActivityTab = "trades" | "holders";

const TABS: { id: ActivityTab; label: string; Icon: typeof ArrowLeftRight }[] = [
  { id: "trades", label: "Trades", Icon: ArrowLeftRight },
  { id: "holders", label: "Holders", Icon: Users },
];

export function TokenActivityPanel({
  token,
  pool,
  chainId,
  symbol,
  creator,
}: {
  token: Address;
  pool: Address;
  chainId: number;
  symbol: string;
  creator: Address;
}) {
  // A zero pool means there's no Uniswap market to read trades from, so the
  // Trades tab would render empty. In that case show Holders only (matching the
  // page's prior behavior). Trades stays the default for every token that has a
  // pool, i.e. every real launch.
  const hasTrades = pool !== ZERO_ADDRESS;
  const visibleTabs = hasTrades ? TABS : TABS.filter((t) => t.id === "holders");
  const [tab, setTab] = useState<ActivityTab>(hasTrades ? "trades" : "holders");

  return (
    <div className="card p-5">
      {/* tab row: at most two tabs, gold underline on the active one. Never
          enough items to overflow, so no horizontal scroll is needed on mobile. */}
      <div className="flex items-center gap-1 border-b border-white/[0.08]">
        {visibleTabs.map(({ id, label, Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              aria-pressed={active}
              className={`-mb-px flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-bold transition-colors ${
                active
                  ? "border-[#EAB308] text-[#F7BE1D]"
                  : "border-transparent text-[#78716C] hover:text-[#A8A29E]"
              }`}
            >
              <Icon className={`h-4 w-4 ${active ? "text-[#F7BE1D]" : "text-[#78716C]"}`} />
              {label}
            </button>
          );
        })}
      </div>

      {/* active tab body: reuse the existing cards in embedded mode */}
      {tab === "trades" ? (
        <TradesCard embedded token={token} pool={pool} chainId={chainId} symbol={symbol} creator={creator} />
      ) : (
        <ActivityTabs embedded token={token} creator={creator} pool={pool} />
      )}
    </div>
  );
}
