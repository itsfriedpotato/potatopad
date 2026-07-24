"use client";

// Kept separate from lib/config.ts: RainbowKit's getDefaultConfig is
// client-only, and config.ts is also imported by server components.
import { getDefaultConfig } from "@rainbow-me/rainbowkit";
import { http, type Transport } from "viem";
import { baseSepolia, hardhat } from "wagmi/chains";
import { arcTestnetChain, isChainDeployed, robinhoodChain } from "./config";
import { serverTransport } from "./serverRpc";

/**
 * NOTE for anyone adding a chain: this file is NOT derived from CHAINS, so it
 * genuinely needs editing. Add the chain to `chains` below and give it a
 * `transports` entry. (docs/ADDING_A_CHAIN.md used to claim otherwise; it has
 * been corrected.)
 *
 * Reads go through our same-origin /api/rpc proxy in the browser, so the paid
 * node keys never ship to the client and can't be scraped. On the server (SSR)
 * we hit the keyed endpoints directly from server-only env vars. The proxy takes
 * a ?chain= param so each chain reaches its own upstream pool.
 */
function proxiedTransport(chainId: number): Transport {
  return typeof window === "undefined"
    ? serverTransport(chainId)
    : http(`${window.location.origin}/api/rpc?chain=${chainId}`);
}

// Chains with a deployed pad (curve OR direct) first: wagmi treats the first
// chain as the default when no wallet is connected, so visitors land on a
// network where the app actually exists instead of an empty-state page.
//
// Arc sorts in automatically once its pad env var is set; until then it is still
// listed (so the switcher can offer it) but ranks below the deployed chains.
const chains = [robinhoodChain, arcTestnetChain, baseSepolia, hardhat].sort(
  (a, b) => (isChainDeployed(b.id) ? 1 : 0) - (isChainDeployed(a.id) ? 1 : 0)
) as [
  typeof robinhoodChain,
  typeof arcTestnetChain,
  typeof baseSepolia,
  typeof hardhat,
];

export const wagmiConfig = getDefaultConfig({
  appName: "PotatoPad",
  projectId: process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || "potatopad-demo",
  chains,
  transports: {
    [baseSepolia.id]: http(),
    [hardhat.id]: http("http://127.0.0.1:8545"),
    [robinhoodChain.id]: proxiedTransport(robinhoodChain.id),
    [arcTestnetChain.id]: proxiedTransport(arcTestnetChain.id),
  },
  // Every browser RPC read tunnels through /api/rpc → the upstream pool. wagmi's
  // 4s default block-poll (balances, block number) multiplies that; 30s is plenty
  // fresh for a launchpad and cuts proxy/upstream load substantially.
  pollingInterval: 30_000,
  ssr: true,
});
