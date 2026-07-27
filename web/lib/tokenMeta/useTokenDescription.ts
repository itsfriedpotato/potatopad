"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { getTokenDescriptionOverride } from "@/lib/config";
import { useNarratives } from "@/lib/admin/useNarratives";

/**
 * Fetch a token's description. Prefers the creator-set on-chain/db description;
 * when there is none, falls back to the operator narrative (admin DB), then to a
 * curated override (see TOKEN_DESCRIPTION_OVERRIDES). Empty string when none
 * exist. NB: the creator's own description still wins here — the admin narrative
 * is only a fallback on the token page (the Trending strip prefers it instead).
 */
export function useTokenDescription(token: Address | undefined) {
  const { narratives } = useNarratives();
  const { data } = useQuery({
    queryKey: ["token-description", token?.toLowerCase()],
    enabled: !!token,
    staleTime: 60_000,
    queryFn: async (): Promise<string> => {
      const res = await fetch(`/api/token-meta?token=${token}`);
      if (!res.ok) return "";
      const json = (await res.json()) as {
        descriptions?: Record<string, { description?: string }>;
      };
      return json.descriptions?.[token!.toLowerCase()]?.description ?? "";
    },
  });
  // db/on-chain description wins; then the operator narrative; then the curated
  // fallback (which also shows immediately while the query is still loading).
  if (data && data.length > 0) return data;
  if (!token) return "";
  const admin = narratives[token.toLowerCase()]?.trim();
  return admin || getTokenDescriptionOverride(token);
}
