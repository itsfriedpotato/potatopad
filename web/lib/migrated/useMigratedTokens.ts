"use client";

// Client hook for the sticky "ever-migrated" token set.
//
// Fetches /api/migrated ONCE (cached ~60s, shared across the whole page via the
// react-query cache) and hands back a lowercased Set the callers OR into each
// row's migrated flag. There is NO per-card network fan-out: the Discover grid
// (page.tsx) and the token page (useTokenPad) each read this one set and look up
// every token locally.
//
// Degrades to an EMPTY set on any error, so when Supabase is down or unconfigured
// the UI simply falls back to the on-chain `bonded` flag + MIGRATED_OVERRIDES
// (see isMigrated). The Set identity is memoized so it does not thrash the
// useMemo dependency arrays that build the token rows.
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

/** Shared query key so every consumer reads one cached fetch. */
export const MIGRATED_KEY = ["migrated-tokens"] as const;

/**
 * The durable set of curve tokens that have ever crossed their bond tick
 * (lowercased 0x...). Stable Set identity across renders; empty on error.
 */
export function useMigratedTokens(): ReadonlySet<string> {
  const query = useQuery({
    queryKey: MIGRATED_KEY,
    staleTime: 60_000,
    queryFn: async (): Promise<string[]> => {
      const res = await fetch("/api/migrated");
      if (!res.ok) return [];
      const json = (await res.json()) as { tokens?: string[] };
      return (json.tokens ?? []).map((t) => t.toLowerCase());
    },
  });
  // Memoize on the data so the Set identity is stable between renders (a fresh
  // Set every render would re-run the row-building useMemo in page.tsx on every
  // paint and re-render the whole grid).
  return useMemo(() => new Set(query.data ?? []), [query.data]);
}
