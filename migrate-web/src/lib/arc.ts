/** Arc mainnet as the page knows it: chain 5042, where gas is USDC (18 decimals natively, 6 as the ERC-20 at 0x3600...). */
import { createPublicClient, defineChain, http, type PublicClient } from "viem";

export const ARC_CHAIN_ID = 5042;
export const ARC_USDC = "0x3600000000000000000000000000000000000000" as const;
/**
 * R9-18: Multicall3, at its canonical address. The page batches its reads through it; `multicallProblem` checks at load that it has code
 * on the configured RPC's chain, and the e2e suite checks it on the Arc fork.
 */
export const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11" as const;

export function arcChain(rpcUrl: string) {
  return defineChain({
    id: ARC_CHAIN_ID,
    name: "Arc",
    nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
    contracts: { multicall3: { address: MULTICALL3 } },
  });
}

/** R9-18: HTTP 429s the read client has seen since the page last asked. The holder view backs its tick off when there was one. */
let rateLimitedHits = 0;
export function takeRateLimited(): boolean {
  const hit = rateLimitedHits > 0;
  rateLimitedHits = 0;
  return hit;
}

/**
 * Reads go through the configured RPC only, never through the wallet: a wallet can be pointed anywhere.
 * R9-18: concurrent reads at one block are batched into one Multicall3 call (viem's client batching; a call with an account, such as a
 * simulation, is never batched, so msg.sender is unchanged); viem retries a 429 with a growing delay, and every 429 is counted for the page.
 */
export function readClient(rpcUrl: string): PublicClient {
  // ccipRead off: an OffchainLookup revert would otherwise make viem fetch a URL the contract names (PRD v1.9 §9.1: no network
  // calls except the RPC and the snapshot URL).
  return createPublicClient({
    chain: arcChain(rpcUrl),
    batch: { multicall: { batchSize: 16_384 } },
    transport: http(rpcUrl, {
      retryCount: 2,
      retryDelay: 1_000,
      timeout: 60_000,
      onFetchResponse: (response) => {
        if (response.status === 429) rateLimitedHits++;
      },
    }),
    ccipRead: false,
  }) as PublicClient;
}

/** Null when Multicall3 has code on the client's chain; else why the page can't read through it. */
export async function multicallProblem(client: Pick<PublicClient, "getCode">): Promise<string | null> {
  const code = await client.getCode({ address: MULTICALL3 });
  return !code || code === "0x" ? `Multicall3 has no code at ${MULTICALL3} on the configured RPC's chain. This page reads through it, so it shows nothing.` : null;
}
