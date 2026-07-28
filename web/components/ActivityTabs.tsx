"use client";

import { Users } from "lucide-react";
import type { Address } from "viem";
import { useTokenHolders } from "@/lib/events";
import { ZERO_ADDRESS } from "@/lib/config";
import { shortAddress } from "@/lib/format";

/**
 * v2 has no Trade events (all trading happens on the Uniswap pool), so this
 * panel shows holders only, derived client-side from ERC-20 Transfer logs.
 * The pool custodies ~the entire launch supply as single-sided liquidity.
 */
export function ActivityTabs({
  token,
  creator,
  pool,
  embedded = false,
}: {
  token: Address;
  creator: Address;
  pool: Address;
  // When embedded (e.g. inside TokenActivityPanel), drop the outer `.card`
  // wrapper and the "Holders" heading; the host card + tab label supply those.
  embedded?: boolean;
}) {
  const { holders, total, unavailable, isLoading } = useTokenHolders(token);
  const topHolders = holders.slice(0, 10);

  function holderStatus(address: Address) {
    const a = address.toLowerCase();
    if (a === "0x000000000000000000000000000000000000dead")
      return { text: "Burnt", emoji: "", tone: "burnt" as const };
    if (pool !== ZERO_ADDRESS && a === pool.toLowerCase())
      return { text: "Uniswap V3 Pool", emoji: "", tone: "pool" as const };
    if (creator !== ZERO_ADDRESS && a === creator.toLowerCase())
      return { text: "creator", emoji: "", tone: "creator" as const };
    return { text: "", emoji: "", tone: "clean" as const };
  }

  const body = (
    <>
      {isLoading ? (
        <div className="mt-4 space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="skeleton h-8 w-full" />
          ))}
        </div>
      ) : unavailable ? (
        <p className="mt-6 pb-2 text-center text-sm text-[#78716C]">
          History unavailable, this RPC caps log ranges.
        </p>
      ) : topHolders.length === 0 ? (
        <p className="mt-6 pb-2 text-center text-sm text-[#78716C]">No holders found.</p>
      ) : (
        <div className="mt-3">
          <ul className="divide-y divide-white/[0.05]">
            {topHolders.map((h, i) => {
              const pctBps = total > 0n ? Number((h.balance * 10000n) / total) : 0;
              const pct = (pctBps / 100).toLocaleString("en-US", {
                maximumFractionDigits: 2,
              });
              const st = holderStatus(h.address);
              const toneCls =
                st.tone === "pool"
                  ? "bg-[#EAB308]/10 text-[#F7BE1D]"
                  : st.tone === "creator"
                    ? "bg-[#53EED8]/10 text-[#53EED8]"
                    : st.tone === "burnt"
                      ? "bg-orange-500/10 text-orange-400"
                      : "bg-[#221F1E] text-[#78716C]";
              const barFill =
                st.tone === "pool"
                  ? "bg-[#EAB308]/80"
                  : st.tone === "burnt"
                    ? "bg-orange-500/50"
                    : "bg-[#4F4633]";
              return (
                <li
                  key={h.address}
                  className="flex items-center gap-3 rounded-md px-2 py-2.5 text-sm transition-colors hover:bg-[#2C2928]/30"
                >
                  <span className="w-5 shrink-0 font-mono text-xs text-[#78716C]">{i + 1}</span>
                  <span className="min-w-0 flex-1 truncate">
                    <span className="font-mono text-xs text-[#E8E1DF]">
                      {shortAddress(h.address)}
                    </span>
                    {st.text && (
                      <span
                        className={`ml-2 inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-semibold ${toneCls}`}
                      >
                        {st.emoji && <span aria-hidden>{st.emoji}</span>}
                        {st.text}
                      </span>
                    )}
                  </span>
                  <span className="hidden w-24 sm:block">
                    <span className="block h-1.5 w-full overflow-hidden rounded-full bg-[#221F1E]">
                      <span
                        className={`block h-full rounded-full ${barFill}`}
                        style={{ width: `${Math.min(100, pctBps / 100)}%` }}
                      />
                    </span>
                  </span>
                  <span className="w-16 shrink-0 text-right font-mono text-xs tabular-nums text-[#E8E1DF]">
                    {pct}%
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </>
  );

  // Embedded: no card wrapper, no heading; the host panel supplies both.
  if (embedded) {
    return <div>{body}</div>;
  }

  return (
    <div className="card p-5">
      <h3 className="flex items-center gap-2 font-bold text-[#E8E1DF]">
        <Users className="h-4 w-4 text-[#F7BE1D]" />
        Holders
      </h3>
      {body}
    </div>
  );
}
