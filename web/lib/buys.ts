"use client";

// Live buy detection for the Discover "Recent buys" sort. One Swap-event filter
// PER CHAIN spans every pool on that chain (viem accepts an address array), so
// the RPC cost is constant in the number of tokens. A buy bumps its token to the
// front of the grid; sells are ignored by design.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { parseAbiItem, type Address } from "viem";
import { usePublicClient } from "wagmi";
import { SUPPORTED_CHAINS, WETH_ADDRESSES, ZERO_ADDRESS } from "@/lib/config";
import { tokenIsToken0 } from "@/lib/pool";
import { DEFAULT_ANALYTICS_CHAIN_ID } from "@/lib/robinhoodPublicClient";

// Uniswap V3 Swap — scanned by the getLogs poll below to detect buys (the quote
// asset going INTO the pool).
const swapEvent = parseAbiItem(
  "event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)",
);

/** Faster than the global 30s wagmi poll so a buy feels live: one getLogs poll
 *  per interval per chain per visitor, independent of pool count. (The /api/rpc
 *  proxy rejects stateful eth_newFilter — filters don't survive its round-robin
 *  node pool — so viem's watcher falls back to the stateless getLogs strategy,
 *  and identical polls from concurrent visitors collapse in the proxy's cache.) */
const BUYS_POLL_MS = 10_000;

/**
 * Blocks per SHARED polling window. Robinhood mines ~10 blocks/s, so 100 blocks
 * is about one BUYS_POLL_MS.
 *
 * This is the whole point of the optimisation. The poll used to walk its own
 * `lastBlock` cursor, which drifts per visitor, so no two tabs ever asked for
 * the same fromBlock/toBlock. The proxy caches and coalesces on method+params,
 * so the hit rate was effectively zero and every open tab cost a full upstream
 * eth_getLogs every 10s — on the busiest page on the site. Snapping the range to
 * a shared grid makes concurrent visitors send byte-identical params, so N tabs
 * collapse into ONE upstream call.
 */
const BLOCK_QUANTUM = 100n;

/**
 * How far back each poll looks. Wider than the quantum on purpose so consecutive
 * windows overlap and a tick that lands late still sees everything in between.
 * Overlap is safe because of the `seen` dedupe below, not by accident.
 */
const BUYS_LOOKBACK = 300n;

export interface BuyTick {
  /** unix ms when the buy was observed locally */
  at: number;
  /** quote asset spent, in whole units (float) */
  weth: number;
}

export interface TokenPoolPair {
  token: Address;
  pool: Address;
  /**
   * Chain the pool lives on. Required: the Discover feed is combined, so a
   * single watcher on one chain would poll another chain's pool addresses
   * against the wrong RPC and silently never fire.
   */
  chainId?: number;
}

/**
 * Watches Uniswap V3 `Swap` on every given pool and keeps a map of token
 * (lowercase) → latest buy. `onBuys` fires once per poll batch that contained at
 * least one buy (e.g. to refresh pool prices).
 *
 * One watcher is subscribed per SUPPORTED chain. The hook loop below is safe
 * despite the usual "no hooks in a loop" rule because SUPPORTED_CHAINS is a
 * module-level constant: its length and order are fixed for the lifetime of the
 * bundle, so the hook call order is identical on every render. Chains with no
 * pools in view subscribe to nothing (`enabled: false`) and cost no RPC.
 */
export function useRecentBuys(pairs: TokenPoolPair[], onBuys?: () => void) {
  const [buys, setBuys] = useState<Record<string, BuyTick>>({});

  // pool (lowercase) → { token, chainId }. Content-stable, so the watches only
  // re-subscribe when the pool SET changes, not on every feed refetch.
  const poolInfo = useMemo(() => {
    const map = new Map<string, { token: Address; chainId: number }>();
    for (const { token, pool, chainId } of pairs) {
      if (pool !== ZERO_ADDRESS) {
        map.set(pool.toLowerCase(), {
          token,
          chainId: chainId ?? DEFAULT_ANALYTICS_CHAIN_ID,
        });
      }
    }
    return map;
  }, [pairs]);

  // Pools grouped by chain, as a stable string key per chain so the dependency
  // is content-based rather than identity-based.
  const poolsKeyByChain = useMemo(() => {
    const byChain = new Map<number, string[]>();
    for (const [pool, { chainId }] of poolInfo) {
      const list = byChain.get(chainId);
      if (list) list.push(pool);
      else byChain.set(chainId, [pool]);
    }
    const out: Record<number, string> = {};
    for (const [chainId, list] of byChain) out[chainId] = list.sort().join(",");
    return out;
  }, [poolInfo]);

  // The watch callbacks read the latest maps via refs so they never re-subscribe.
  const mapRef = useRef(poolInfo);
  const onBuysRef = useRef(onBuys);
  useEffect(() => {
    mapRef.current = poolInfo;
    onBuysRef.current = onBuys;
  });

  // NOTE: the initial "recent buys" order is seeded by the SERVER feed
  // (tokenFeed.scanRecentBuys → CreationEvent.lastBuyMs), so there is no
  // client-side backfill here — every visitor would otherwise re-scan the chain.
  // This hook only layers LIVE buys (observed forward from mount) on top.

  const handleLogs = useCallback((logs: readonly { address: string; args: unknown }[]) => {
    const now = Date.now();
    const fresh: Record<string, BuyTick> = {};
    for (const log of logs) {
      const info = mapRef.current.get(log.address.toLowerCase());
      if (!info) continue;
      const args = log.args as { amount0?: bigint; amount1?: bigint };
      // A buy sends the QUOTE asset INTO the pool: its amount is positive. The
      // quote token differs per chain (WETH vs WUSDC) and decides token0/token1
      // ordering, so it must be resolved from the pool's own chain.
      const quote = WETH_ADDRESSES[info.chainId] ?? ZERO_ADDRESS;
      const quoteIn = tokenIsToken0(info.token, quote) ? (args.amount1 ?? 0n) : (args.amount0 ?? 0n);
      if (quoteIn <= 0n) continue;
      fresh[info.token.toLowerCase()] = { at: now, weth: Number(quoteIn) / 1e18 };
    }
    if (Object.keys(fresh).length === 0) return;
    setBuys((prev) => ({ ...prev, ...fresh }));
    onBuysRef.current?.();
  }, []);

  // eslint-disable-next-line react-hooks/rules-of-hooks -- SUPPORTED_CHAINS is a
  // module constant, so this loop has a fixed length and order every render.
  for (const chain of SUPPORTED_CHAINS) {
    const key = poolsKeyByChain[chain.id] ?? "";
    /* eslint-disable react-hooks/rules-of-hooks */
    const pools = useMemo(() => (key ? (key.split(",") as Address[]) : []), [key]);
    const client = usePublicClient({ chainId: chain.id });
    // Manual getLogs poll — NOT wagmi's watchContractEvent. That hook reads the
    // head block via getBlockNumber(), which viem caches at the client's
    // cacheTime; our wagmi client's cacheTime defaults to its 30s pollingInterval
    // (load-bearing, kept as-is). So a buy only surfaced when that 30s-stale block
    // advanced, no matter the poll interval — the "takes a while" lag. Here every
    // tick fetches a FRESH head (cacheTime: 0) and scans the new range, so a buy
    // shows within one BUYS_POLL_MS. On error it just no-ops and the server-scan
    // seed (lastBuyMs) still drives the order, so this can only add freshness.
    useEffect(() => {
      if (!client || pools.length === 0) return;
      let lastTo: bigint | undefined;
      let stopped = false;
      // Logs already handled, as `${txHash}:${logIndex}` -> blockNumber.
      //
      // Load-bearing, not defensive: the shared window above deliberately
      // RE-FETCHES recent blocks every tick, and handleLogs stamps `at: Date.now()`
      // (observation time, not block time). Without this dedupe every poll would
      // restamp the same swap, so an old buy would keep bubbling to the top of the
      // "Recent buys" sort forever. Pruned to the window below, so it stays small.
      const seen = new Map<string, bigint>();
      const tick = async () => {
        if (stopped) return;
        try {
          const latest = await client.getBlockNumber({ cacheTime: 0 });
          // Snap to the shared grid so concurrent visitors send identical params.
          const to = (latest / BLOCK_QUANTUM) * BLOCK_QUANTUM;
          if (to <= 0n || to === lastTo) return; // grid hasn't advanced yet
          const from = to > BUYS_LOOKBACK ? to - BUYS_LOOKBACK : 0n;
          const logs = (await client.getLogs({
            address: pools,
            event: swapEvent,
            fromBlock: from,
            toBlock: to,
          })) as unknown as readonly {
            address: string;
            args: unknown;
            blockNumber: bigint;
            transactionHash: string;
            logIndex: number;
          }[];
          lastTo = to;
          // Anything below the window can never come back, so this stays bounded.
          for (const [id, bn] of seen) if (bn < from) seen.delete(id);
          const unseen = logs.filter((l) => {
            const id = `${l.transactionHash}:${l.logIndex}`;
            if (seen.has(id)) return false;
            seen.set(id, l.blockNumber);
            return true;
          });
          if (unseen.length) handleLogs(unseen as never);
        } catch {
          // transient RPC error — retry next tick without advancing lastTo
        }
      };
      void tick();
      const id = setInterval(() => void tick(), BUYS_POLL_MS);
      return () => {
        stopped = true;
        clearInterval(id);
      };
    }, [client, pools, handleLogs]);
    /* eslint-enable react-hooks/rules-of-hooks */
  }

  const lastBuyAt = useCallback((token: Address) => buys[token.toLowerCase()]?.at, [buys]);

  return { buys, lastBuyAt };
}
