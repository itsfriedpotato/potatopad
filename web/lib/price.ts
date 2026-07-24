"use client";

import { useQuery } from "@tanstack/react-query";
import { quoteIsStable } from "@/lib/config";

export interface EthUsdPrice {
  /** ETH spot price in USD, or null when every source failed. */
  usd: number | null;
  isLoading: boolean;
}

// Relay's public price endpoint: native ETH on mainnet -> { price: 1885.25 }.
// No API key, permissive CORS, and it's the same pricing infra used for swaps.
const RELAY_ETH_USD =
  "https://api.relay.link/currencies/token/price?chainId=1&address=0x0000000000000000000000000000000000000000";

/** Last price this tab has ever seen: a stale ETH price beats a blank market cap. */
let lastGoodUsd: number | null = null;

/**
 * Fetch the ETH/USD spot price. Primary is OUR server (/api/eth-usd): one
 * upstream call per minute shared by all visitors, immune to the ad blockers
 * that kill relay/coinbase requests from browsers, and it serves stale-on-
 * error. Direct third-party fetches remain as fallbacks, and the last good
 * value this tab saw is the final fallback, so a transient failure never
 * blanks every market cap on the page.
 */
async function fetchEthUsd(): Promise<number | null> {
  // Primary: same-origin server cache -> { usd: 1885.25 }
  try {
    const res = await fetch("/api/eth-usd");
    if (res.ok) {
      const json = (await res.json()) as { usd?: number | null };
      if (typeof json?.usd === "number" && Number.isFinite(json.usd) && json.usd > 0) {
        lastGoodUsd = json.usd;
        return json.usd;
      }
    }
  } catch {
    // fall through to direct sources
  }

  // Fallback: Relay -> { price: 1885.25 }
  try {
    const res = await fetch(RELAY_ETH_USD);
    if (res.ok) {
      const json = (await res.json()) as { price?: number };
      const price = json?.price;
      if (typeof price === "number" && Number.isFinite(price) && price > 0) {
        lastGoodUsd = price;
        return price;
      }
    }
  } catch {
    // fall through to the fallback source
  }

  // Fallback: Coinbase spot price -> { data: { amount: "3456.78" } }
  try {
    const res = await fetch("https://api.coinbase.com/v2/prices/ETH-USD/spot");
    if (res.ok) {
      const json = (await res.json()) as { data?: { amount?: string } };
      const amount = Number(json?.data?.amount);
      if (Number.isFinite(amount) && amount > 0) {
        lastGoodUsd = amount;
        return amount;
      }
    }
  } catch {
    // give up gracefully
  }

  return lastGoodUsd;
}

/** Live ETH/USD spot price, cached for ~60s. usd is null when the fetch fails. */
export function useEthUsdPrice(): EthUsdPrice {
  const { data, isLoading } = useQuery({
    queryKey: ["eth-usd"],
    queryFn: fetchEthUsd,
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: 1,
  });

  return { usd: data ?? null, isLoading };
}

/**
 * USD price of a CHAIN'S QUOTE ASSET — the thing pool amounts, FDVs and market
 * caps are denominated in. Use this anywhere you would otherwise have reached
 * for {useEthUsdPrice}.
 *
 * On Robinhood the quote asset is ETH, so this is the ETH spot price. On Arc it
 * is USDC, which is a dollar by definition: no network request, no loading
 * state, and no chance of a market cap silently going blank because an ETH
 * price feed was down for an asset that never needed one.
 *
 * Pricing an Arc market cap with the ETH oracle would inflate it by roughly the
 * ETH price, i.e. three orders of magnitude.
 */
export function useQuoteUsdPrice(chainId: number): EthUsdPrice {
  const stable = quoteIsStable(chainId);
  const { data, isLoading } = useQuery({
    queryKey: ["eth-usd"],
    queryFn: fetchEthUsd,
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: 1,
    // Skip the request entirely on a stablecoin-quoted chain.
    enabled: !stable,
  });

  if (stable) return { usd: 1, isLoading: false };
  return { usd: data ?? null, isLoading };
}
