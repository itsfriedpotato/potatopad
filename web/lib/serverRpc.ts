// Per-chain RPC upstreams in two tiers:
//   - PRIMARY POOL (<PREFIX>_RPC_URL, _2, _3, …): the paid nodes, ~250 req/s
//     each. These are LOAD-BALANCED (round-robined by the /api/rpc proxy, shuffled
//     by the server transport) so traffic spreads across all of them and no single
//     node hits its per-node rate limit while the others sit idle.
//   - FALLBACKS (<PREFIX>_RPC_FALLBACK_URL, _2): free tier, only hit after
//     the whole primary pool is exhausted. Then the public RPC as the last resort.
//
// This module used to be Robinhood-only, with ten literal ROBINHOOD_RPC_URL* env
// names inlined. It is now keyed by chain id so a second chain gets the same
// two-tier failover for free. The existing ROBINHOOD_* env var names are
// UNCHANGED, so no deployment needs re-configuring.
//
// Neutral module on purpose (NO "use client"): server modules import it for a
// failover viem transport, and the /api/rpc proxy imports the tier lists. Keys live
// only in these server env vars, so the browser never sees them (it talks to the
// same-origin /api/rpc proxy instead).
import { fallback, http, type Transport } from "viem";

/** How many `<PREFIX>_RPC_URL_n` slots to look for. */
const POOL_SLOTS = 10;
const FALLBACK_SLOTS = 2;

/**
 * Chain id -> { env var prefix, public RPC of last resort }.
 *
 * A chain absent from here has no server-side pool; callers fall back to the
 * chain's own public RPC from lib/config.ts.
 */
const CHAIN_RPC: Record<number, { prefix: string; publicRpc: string }> = {
  4663: { prefix: "ROBINHOOD", publicRpc: "https://rpc.mainnet.chain.robinhood.com" },
  // Arc testnet. Both of Circle's published endpoints resolve to chain 5042002;
  // rpc.testnet.arc.io is used here and rpc.testnet.arc.network is an equivalent
  // alternate worth putting in ARC_RPC_URL_2 for redundancy.
  5042002: { prefix: "ARC", publicRpc: "https://rpc.testnet.arc.io" },
};

/**
 * Arc MAINNET, pre-wired and inert until Circle publishes its chain id and RPC.
 * Set ARC_MAINNET_CHAIN_ID + ARC_MAINNET_PUBLIC_RPC and the proxy, the server
 * transports and the two-tier failover all start working with no code change;
 * the paid pool then lives in ARC_MAINNET_RPC_URL, _2 … _10 as usual.
 */
const ARC_MAINNET_CHAIN_ID = Number(process.env.ARC_MAINNET_CHAIN_ID) || 0;
if (ARC_MAINNET_CHAIN_ID) {
  CHAIN_RPC[ARC_MAINNET_CHAIN_ID] = {
    prefix: "ARC_MAINNET",
    publicRpc: process.env.ARC_MAINNET_PUBLIC_RPC || "",
  };
}

/** The default chain for the legacy, non-parameterized exports below. */
export const DEFAULT_CHAIN_ID = 4663;

export const PUBLIC_RPC = CHAIN_RPC[DEFAULT_CHAIN_ID].publicRpc;

/** Public RPC of last resort for a chain. */
export function publicRpcFor(chainId: number): string | undefined {
  return CHAIN_RPC[chainId]?.publicRpc;
}

/** Chain ids that have a server-side RPC configuration at all. */
export function rpcChainIds(): number[] {
  return Object.keys(CHAIN_RPC).map(Number);
}

function readSlots(prefix: string, suffix: string, count: number): string[] {
  const out: string[] = [];
  for (let i = 1; i <= count; i++) {
    // Slot 1 has no numeric suffix: ROBINHOOD_RPC_URL, then _2, _3, …
    const name = i === 1 ? `${prefix}${suffix}` : `${prefix}${suffix}_${i}`;
    const v = process.env[name];
    if (v && v.length > 0) out.push(v);
  }
  return out;
}

/** Primary pool for a chain: the paid nodes, load-balanced. <PREFIX>_RPC_URL, _2..._10. */
export function primaryPool(chainId: number): string[] {
  const c = CHAIN_RPC[chainId];
  return c ? readSlots(c.prefix, "_RPC_URL", POOL_SLOTS) : [];
}

/** Fallback upstreams for a chain, tried only after the whole primary pool. */
export function fallbacks(chainId: number): string[] {
  const c = CHAIN_RPC[chainId];
  return c ? readSlots(c.prefix, "_RPC_FALLBACK_URL", FALLBACK_SLOTS) : [];
}

/** Full ordered failover chain (pool + fallbacks + public), de-duped. The public
 *  RPC is always the final safety net so reads never hard-fail while any node lives. */
export function upstreams(chainId: number): string[] {
  const pub = publicRpcFor(chainId);
  return [...new Set([...primaryPool(chainId), ...fallbacks(chainId), ...(pub ? [pub] : [])])];
}

/** Fisher-Yates shuffle (non-crypto): just spreads server-side load across the pool. */
function shuffled(a: string[]): string[] {
  const out = a.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** viem transport for server reads on a chain. A RANDOM primary node leads (so
 *  server-side load spreads across the pool too), then the rest of the pool, then
 *  the fallbacks and public RPC. `rank: false` keeps this order rather than
 *  reordering by latency. */
export function serverTransport(chainId: number): Transport {
  const pub = publicRpcFor(chainId);
  const urls = [
    ...new Set([...shuffled(primaryPool(chainId)), ...fallbacks(chainId), ...(pub ? [pub] : [])]),
  ];
  // A chain with nothing configured would produce an empty fallback() that throws
  // on first use; surface that as a clear error instead.
  if (urls.length === 0) {
    throw new Error(`no RPC upstreams configured for chain ${chainId}`);
  }
  return fallback(
    urls.map((u) => http(u, { timeout: 12_000 })),
    { rank: false },
  );
}

// ── Robinhood-named aliases, kept so existing call sites need no edits ──
export const robinhoodPrimaryPool = () => primaryPool(DEFAULT_CHAIN_ID);
export const robinhoodFallbacks = () => fallbacks(DEFAULT_CHAIN_ID);
export const robinhoodUpstreams = () => upstreams(DEFAULT_CHAIN_ID);
export const robinhoodServerTransport = () => serverTransport(DEFAULT_CHAIN_ID);
