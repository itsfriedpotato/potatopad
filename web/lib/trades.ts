"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { ZERO_ADDRESS } from "@/lib/config";

/**
 * Client hook for a token's Recent Trades. Reads the server-side, cached
 * /api/trades scan (a poor-man's indexer) rather than scanning Swap logs in
 * every visitor's browser. Degrades gracefully: any failure yields an empty
 * list with `unavailable` set, never a thrown error.
 */

/** One trade row, as the UI consumes it. The API returns a superset of this. */
export interface Trade {
  txHash: string;
  account: string;
  type: "buy" | "sell";
  amountUsd: number;
  marketCapUsd: number;
  priceWeth: number;
  blockNumber: string;
  timestamp: number;
}

interface TradesResponse {
  trades?: Trade[];
  unavailable?: boolean;
  servedAt?: number;
}

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

function isValidAddress(a?: string): a is Address {
  return !!a && ADDRESS_RE.test(a);
}

export function useRecentTrades(
  token?: Address,
  pool?: Address,
  chainId?: number,
): { trades: Trade[]; isLoading: boolean; unavailable: boolean } {
  const enabled =
    isValidAddress(token) &&
    isValidAddress(pool) &&
    pool !== ZERO_ADDRESS &&
    chainId !== undefined;

  const { data, isLoading, isError } = useQuery<TradesResponse>({
    queryKey: ["recent-trades", chainId, token?.toLowerCase(), pool?.toLowerCase()],
    enabled,
    staleTime: 15_000,
    refetchInterval: 15_000,
    retry: 1,
    queryFn: async () => {
      const url = `/api/trades?token=${token}&pool=${pool}&chain=${chainId}`;
      try {
        // Hard client-side ceiling. The server already bounds itself, but this
        // guarantees the request resolves even if it were slow/unreachable: on
        // timeout we return `unavailable`, which flips isLoading off and shows the
        // graceful "try again shortly" copy instead of an endless skeleton. The
        // 15s refetchInterval retries on its own.
        const res = await fetch(url, { signal: AbortSignal.timeout(24_000) });
        if (!res.ok) return { trades: [], unavailable: true };
        return (await res.json()) as TradesResponse;
      } catch {
        return { trades: [], unavailable: true };
      }
    },
  });

  return {
    trades: data?.trades ?? [],
    isLoading: enabled && isLoading,
    // Unavailable on an explicit server flag OR a failed/errored fetch.
    unavailable: isError || data?.unavailable === true,
  };
}
