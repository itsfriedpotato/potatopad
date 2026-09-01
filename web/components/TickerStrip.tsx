"use client";

import { Activity } from "lucide-react";
import { useMemo } from "react";
import { useLaunchActivity } from "@/lib/events";
import { usePad } from "@/lib/hooks";
import { timeAgo } from "@/lib/format";
import { SITE_VERB_PAST } from "@/lib/siteBrand";

interface TickerItem {
  key: string;
  kind: "launch";
  label: string;
  timestamp: number;
}

/** The event verb, shouted: "LAUNCHED". Follows the deployment's own vocabulary. */
const VERB = SITE_VERB_PAST.toUpperCase();

/**
 * Thin marquee above the header: most recent TokenCreated launches, looping via
 * a CSS translateX(-50%) animation over a duplicated list. Edges are feathered
 * with a mask so text never clips. (v2 tokens are live on Uniswap from launch,
 * so there is no separate post-migration event to show.)
 */
export function TickerStrip() {
  const { isDeployed } = usePad();
  const { creations } = useLaunchActivity();

  const items = useMemo<TickerItem[]>(() => {
    return creations
      .map((c) => ({
        key: `launch-${c.token}-${c.blockNumber.toString()}`,
        kind: "launch" as const,
        label: `${VERB}: $${c.symbol || "???"} (${timeAgo(c.timestamp)})`,
        timestamp: c.timestamp,
      }))
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, 12);
  }, [creations]);

  if (!isDeployed) return null;

  // Pad short lists so the marquee never leaves empty gaps, then duplicate the
  // whole list once for the seamless -50% loop.
  let base: TickerItem[] = items.length
    ? items
    : [{ key: "empty", kind: "launch", label: `NOTHING ${VERB} YET, BE THE FIRST`, timestamp: 0 }];
  while (base.length < 6) {
    base = base.concat(base.map((it, i) => ({ ...it, key: `${it.key}-pad${base.length + i}` })));
  }
  const loop = [...base, ...base.map((it) => ({ ...it, key: `${it.key}-dup` }))];

  return (
    <div className="border-b border-[#D5E0E7] bg-[#FFFFFF]">
      <div
        className="overflow-hidden"
        style={{
          maskImage:
            "linear-gradient(to right, transparent, #000 4rem, #000 calc(100% - 4rem), transparent)",
          WebkitMaskImage:
            "linear-gradient(to right, transparent, #000 4rem, #000 calc(100% - 4rem), transparent)",
        }}
      >
        <div
          className="animate-marquee flex w-max items-center py-1.5"
          style={{ animationDuration: `${Math.max(30, base.length * 6)}s` }}
        >
          {loop.map((item) => (
            <span key={item.key} className="flex items-center whitespace-nowrap">
              {/* Ticker copy is a sentence, not a hash, so it is sans at the
                  all-caps label tracking rather than Space Mono. */}
              <span className="flex items-center gap-1.5 px-5 text-[10px] font-medium uppercase tracking-widest">
                <Activity className="h-3 w-3 shrink-0 text-[#2F578C]" aria-hidden />
                <span className="text-[#2F578C]">{item.label}</span>
              </span>
              <span aria-hidden className="text-[#908290]">
                &bull;
              </span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
