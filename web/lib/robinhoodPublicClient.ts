import { createPublicClient, http, type PublicClient } from "viem";
import { CHAINS, robinhoodChain } from "@/lib/config";

/**
 * The chain the Discover feed, ticker, recent buys and creator profiles default
 * to when no chain is specified.
 *
 * This used to be a hard pin: analytics ALWAYS read Robinhood regardless of the
 * connected wallet. With a chain switcher that is no longer right, so callers
 * now pass a chain id and this is only the fallback for a bare URL with no
 * ?chain= param. Keeping Robinhood as the default is what makes every existing
 * shared link and OG image keep resolving.
 */
export const DEFAULT_ANALYTICS_CHAIN_ID = robinhoodChain.id; // 4663

/** @deprecated Use {DEFAULT_ANALYTICS_CHAIN_ID}, or better, pass a real chain id. */
export const ANALYTICS_CHAIN_ID = DEFAULT_ANALYTICS_CHAIN_ID;

/**
 * Link to a token's page. The product is single-chain, so a token on the default
 * (Robinhood) chain gets a clean `/token/<addr>` link with no `?chain=`. Other
 * chains (localhost / Arc) keep the param so the token page still resolves.
 */
export function tokenHref(address: string, chainId?: number): string {
  return chainId && chainId !== DEFAULT_ANALYTICS_CHAIN_ID
    ? `/token/${address}?chain=${chainId}`
    : `/token/${address}`;
}

/**
 * Browser-safe public clients for read RPCs (slot0, etc.), one per supported
 * chain. These use each chain's PUBLIC RPC — never embed private
 * Alchemy/Chainstack keys client-side.
 */
const clients = new Map<number, PublicClient>();

export function analyticsClient(chainId: number = DEFAULT_ANALYTICS_CHAIN_ID): PublicClient {
  const cached = clients.get(chainId);
  if (cached) return cached;

  const cfg = CHAINS.find((c) => c.chain.id === chainId);
  if (!cfg) throw new Error(`no chain config for ${chainId}`);
  const url = cfg.chain.rpcUrls.default.http[0];

  const client = createPublicClient({
    chain: cfg.chain,
    transport: http(url, { timeout: 12_000 }),
  }) as PublicClient;
  clients.set(chainId, client);
  return client;
}

/** @deprecated Use `analyticsClient(chainId)`. Kept so existing imports resolve. */
export const robinhoodPublicClient = analyticsClient(robinhoodChain.id);
