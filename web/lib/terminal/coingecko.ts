import { GECKOTERMINAL_NETWORKS } from "@/lib/config";

/**
 * Server-only client for CoinGecko's on-chain (GeckoTerminal) API — the data
 * layer behind the LP terminal's screener and charts.
 *
 * The same key + base + header shape is duplicated across the ancient/stats/feed
 * routes; this consolidates it for the terminal, which hits the API far more.
 * NEVER import this into a client component: the key lives in COINGECKO_API_KEY
 * and must stay server-side. Every browser-facing call goes through an /api route.
 */

const PRO_BASE = "https://pro-api.coingecko.com/api/v3/onchain";
const FREE_BASE = "https://api.geckoterminal.com/api/v2";

/** GeckoTerminal network slug for a chain, or undefined if GT does not index it. */
export function gtNetwork(chainId: number): string | undefined {
  return GECKOTERMINAL_NETWORKS[chainId];
}

/** Whether a Pro key is configured. Pro lifts rate limits and pagination depth. */
export function hasProKey(): boolean {
  return !!process.env.COINGECKO_API_KEY;
}

type Params = Record<string, string | number | boolean | undefined>;

function qs(params?: Params): string {
  if (!params) return "";
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join("&")}` : "";
}

/**
 * GET a CoinGecko on-chain path (e.g. `/networks/robinhood/pools`). Uses the Pro
 * host + key when COINGECKO_API_KEY is set, otherwise the rate-limited free host
 * so local dev without a key still works. Throws on a non-2xx so callers can
 * surface a clean 502 rather than serving half-data.
 */
export async function cgGet<T = unknown>(
  path: string,
  params?: Params,
  timeoutMs = 8000,
): Promise<T> {
  const key = process.env.COINGECKO_API_KEY;
  const base = key ? PRO_BASE : FREE_BASE;
  const url = `${base}${path}${qs(params)}`;
  const res = await fetch(url, {
    headers: key
      ? { "x-cg-pro-api-key": key, accept: "application/json" }
      : { accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`CoinGecko onchain ${res.status} for ${path}`);
  return (await res.json()) as T;
}
