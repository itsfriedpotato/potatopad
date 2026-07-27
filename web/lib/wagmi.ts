"use client";

// Kept separate from lib/config.ts: RainbowKit's getDefaultConfig is
// client-only, and config.ts is also imported by server components.
import { getDefaultConfig } from "@rainbow-me/rainbowkit";
import {
  rabbyWallet,
  metaMaskWallet,
  rainbowWallet,
  coinbaseWallet,
  walletConnectWallet,
  injectedWallet,
} from "@rainbow-me/rainbowkit/wallets";
import { http, type Chain, type Transport } from "viem";
import { hardhat } from "wagmi/chains";
import { SUPPORTED_CHAINS, arcChain, arcTestnetChain, isChainDeployed } from "./config";
import { rpcChainIds, serverTransport } from "./serverRpc";

/**
 * The chain list is DERIVED from CHAINS in lib/config.ts, so adding a chain is a
 * single-entry edit there and nothing here needs touching.
 *
 * It used to be a hand-written array with a literal tuple cast, which meant
 * every new chain needed three separate edits here and adding it to config.ts
 * alone silently did nothing. (docs/ADDING_A_CHAIN.md claimed no wagmi edit was
 * needed; that claim is finally true.)
 */

/**
 * Reads for chains with a server-side RPC pool go through our same-origin
 * /api/rpc proxy in the browser, so the paid node keys never ship to the client
 * and can't be scraped. On the server (SSR) we hit the keyed endpoints directly
 * from server-only env vars. The proxy takes a ?chain= param so each chain
 * reaches its own upstream pool.
 *
 * Chains with no pool configured (a local node, a public testnet) just use their
 * own public RPC from the chain object.
 */
function transportFor(chain: Chain): Transport {
  if (chain.id === hardhat.id) return http("http://127.0.0.1:8545");
  if (!rpcChainIds().includes(chain.id)) return http();
  return typeof window === "undefined"
    ? serverTransport(chain.id)
    : http(`${window.location.origin}/api/rpc?chain=${chain.id}`);
}

// Chains with a deployed pad (curve OR direct) first: wagmi treats the first
// chain as the default when no wallet is connected, so visitors land on a
// network where the app actually exists instead of an empty-state page.
const orderedChains = [...SUPPORTED_CHAINS].sort(
  (a, b) => (isChainDeployed(b.id) ? 1 : 0) - (isChainDeployed(a.id) ? 1 : 0),
);

// Arc never appears in production: nothing is deployed for it there, so the
// chain selector stays Robinhood-first without a dead option. Dev builds keep
// it for testing; NODE_ENV=production hides it.
const ARC_IDS = new Set<number>(
  [arcTestnetChain.id, arcChain?.id].filter((id): id is number => typeof id === "number"),
);
const visibleChains =
  process.env.NODE_ENV === "production"
    ? orderedChains.filter((c) => !ARC_IDS.has(c.id))
    : orderedChains;

// getDefaultConfig wants a non-empty tuple. The array is built from a non-empty
// module constant, so this is a shape assertion rather than a claim about
// contents — hence one cast here instead of a hand-maintained tuple type.
const chains = visibleChains as unknown as readonly [Chain, ...Chain[]];

const transports = Object.fromEntries(
  visibleChains.map((c) => [c.id, transportFor(c)]),
) as Record<number, Transport>;

export const wagmiConfig = getDefaultConfig({
  appName: "PotatoPad",
  projectId: process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || "potatopad-demo",
  // Explicit list so Rabby always shows in the Connect modal. Without a `wallets`
  // param, getDefaultConfig only surfaces RainbowKit's default popular set plus
  // EIP-6963-detected wallets, and Rabby wasn't guaranteed to appear.
  wallets: [
    {
      groupName: "Popular",
      wallets: [
        rabbyWallet,
        metaMaskWallet,
        rainbowWallet,
        coinbaseWallet,
        walletConnectWallet,
        injectedWallet,
      ],
    },
  ],
  chains,
  transports,
  // Every browser RPC read tunnels through /api/rpc → the upstream pool. wagmi's
  // 4s default block-poll (balances, block number) multiplies that; 30s is plenty
  // fresh for a launchpad and cuts proxy/upstream load substantially.
  pollingInterval: 30_000,
  ssr: true,
});
