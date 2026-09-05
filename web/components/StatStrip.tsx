"use client";

import { useQuery } from "@tanstack/react-query";
import { formatUsd } from "@/lib/format";
import { SITE_VERB_PAST } from "@/lib/siteBrand";

interface SiteStats {
  tokensLaunched: number;
  marketCapUsd: number;
  liquidityUsd: number;
  /** Cumulative since launch. Null while the server is still computing it. */
  volumeAllTimeUsd: number | null;
  unavailable: boolean;
}

/**
 * Four aggregate figures under the hero, on the panel band.
 *
 * This replaced a scrolling launch ticker, which had one fatal habit: with no
 * recent launches it rendered the words "nothing launched yet". A full-width
 * band that spends a strip of the page announcing an absence is worse than no
 * band, because the reader pays attention to it and is given nothing back.
 *
 * So the rule here is the opposite one: THIS COMPONENT NEVER RENDERS AN EMPTY
 * STATE. No data, stats endpoint down, or every figure still zero, and it
 * returns null so the band collapses and the hero simply meets the launches.
 * The strip appearing is itself the signal that there is something to report.
 *
 * `liquidityUsd` leads deliberately. It is the one number that states the
 * product's actual promise: that money is in positions nobody can withdraw.
 *
 * Shape is design/DESIGN.md 4.6: figures on one line, separated by 1px rule
 * verticals, label above and figure below. No card, no border box, just rules.
 */
export function StatStrip() {
  const { data } = useQuery<SiteStats>({
    queryKey: ["site-stats"],
    queryFn: async () => {
      const r = await fetch("/api/stats");
      if (!r.ok) throw new Error("stats unavailable");
      return (await r.json()) as SiteStats;
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
  });

  if (!data || data.unavailable) return null;

  const figures: { label: string; value: number | null; fmt: (n: number) => string }[] = [
    { label: "Liquidity locked", value: data.liquidityUsd, fmt: formatUsd },
    {
      label: `Coins ${SITE_VERB_PAST}`,
      value: data.tokensLaunched,
      fmt: (n) => n.toLocaleString("en-US"),
    },
    { label: "Market cap", value: data.marketCapUsd, fmt: formatUsd },
    // All-time, not 24h. A day's volume on a pad this size is a few thousand
    // dollars and reads as "nothing happens here"; the cumulative figure is the
    // one that shows the pad has actually been used.
    //
    // NULL IS NOT ZERO here. The server returns null for this while it is still
    // computing, so coercing it with ?? 0 would print "$0" and claim the pad has
    // never traded. A dash says "not yet known", which is what is true.
    { label: "Volume, all time", value: data.volumeAllTimeUsd, fmt: formatUsd },
  ];

  // Every figure zero means the feed is warm but has nothing in it yet, which is
  // the same non-event as having no feed at all. Say nothing rather than print
  // a row of zeros.
  if (figures.every((f) => !f.value)) return null;

  return (
    <dl className="band-inner grid grid-cols-2 py-5 sm:grid-cols-4">
      {figures.map((f, i) => (
        <div
          key={f.label}
          className={`px-4 py-2 sm:px-6 ${
            // Rules BETWEEN the figures, never around them. On two columns the
            // third item starts a new row, so it must not inherit a left rule.
            i % 2 === 0 ? "" : "border-l border-[#D5E0E7]"
          } ${i === 0 ? "" : "sm:border-l sm:border-[#D5E0E7]"} ${
            i < 2 ? "border-b border-[#D5E0E7] pb-3 sm:border-b-0 sm:pb-2" : "pt-3 sm:pt-2"
          }`}
        >
          <dt className="text-micro font-medium uppercase text-[#41464C]">{f.label}</dt>
          <dd className="mt-1.5 font-display text-2xl font-light tabular-nums text-[#1B3158]">
            {f.value === null ? "-" : f.fmt(f.value)}
          </dd>
        </div>
      ))}
    </dl>
  );
}
