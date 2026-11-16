/** Arc mainnet as the page knows it: chain 5042, where gas is USDC (18 decimals natively, 6 as the ERC-20 at 0x3600...). */
import { createPublicClient, defineChain, http, type PublicClient } from "viem";

export const ARC_CHAIN_ID = 5042;
export const ARC_USDC = "0x3600000000000000000000000000000000000000" as const;

export function arcChain(rpcUrl: string) {
  return defineChain({
    id: ARC_CHAIN_ID,
    name: "Arc",
    nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
  });
}

/** Reads go through the configured RPC only, never through the wallet: a wallet can be pointed anywhere. */
export function readClient(rpcUrl: string): PublicClient {
  // ccipRead off: an OffchainLookup revert would otherwise make viem fetch a URL the contract names (PRD v1.9 §9.1: no network
  // calls except the RPC and the snapshot URL).
  return createPublicClient({ chain: arcChain(rpcUrl), transport: http(rpcUrl, { retryCount: 1, timeout: 60_000 }), ccipRead: false }) as PublicClient;
}
