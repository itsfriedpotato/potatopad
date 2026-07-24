"use client";

import { Hourglass, Search, Sprout } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import type { Address } from "viem";
import { useReadContracts } from "wagmi";
import { potatoCurvePadAbi } from "@/lib/abi";
import { SUPPORTED_CHAINS, WETH_ADDRESSES, ZERO_ADDRESS, isChainDeployed, isMigrated } from "@/lib/config";
import { useAncientTokens } from "@/lib/ancient";
import { useRecentBuys } from "@/lib/buys";
import { useLaunchActivity } from "@/lib/events";
import { usePad } from "@/lib/hooks";
import {
  priceWethPerToken,
  tokenIsToken0,
  uniswapV3PoolAbi,
  TOTAL_SUPPLY_WHOLE,
} from "@/lib/pool";
import { DEFAULT_ANALYTICS_CHAIN_ID } from "@/lib/robinhoodPublicClient";
import { useProfiles } from "@/lib/profile/useProfile";
import { useFlipGrid } from "@/lib/useFlip";
import { NotDeployed } from "@/components/NotDeployed";
import { useSearch } from "@/components/SearchContext";
import { TokenCard, type TokenRow } from "@/components/TokenCard";

/**
 * True once more than one chain has a pad deployed. Drives the per-card chain
 * badge: on a single-chain deploy every badge would say the same thing, so it is
 * pure noise there.
 */
const DEPLOYED_CHAINS = SUPPORTED_CHAINS.filter((c) => isChainDeployed(c.id));
const MULTI_CHAIN = DEPLOYED_CHAINS.length > 1;
/** Discover has something to show as long as ANY chain is deployed. */
const ANY_CHAIN_DEPLOYED = DEPLOYED_CHAINS.length > 0;

type TabId = "growing" | "ancient";
type SortId = "recent" | "new" | "old" | "mcap";

const TABS: { id: TabId; label: string }[] = [
  { id: "growing", label: "Growing" },
  { id: "ancient", label: "Ancients" },
];
const SORTS: { id: SortId; label: string }[] = [
  { id: "recent", label: "Recent buys" },
  { id: "new", label: "Newest" },
  { id: "old", label: "Oldest" },
  { id: "mcap", label: "Market Cap" },
];

type Slot0 = readonly [bigint, number, number, number, number, number, boolean];

function CardSkeleton() {
  return (
    <div className="overflow-hidden rounded-xl border border-neutral-800/50 bg-neutral-900">
      <div className="skeleton aspect-square w-full rounded-none" />
      <div className="space-y-2 p-3">
        <div className="skeleton h-3 w-2/3" />
        <div className="skeleton h-3 w-1/2" />
      </div>
    </div>
  );
}

export default function DiscoverPage() {
  // chainId is only used to tell NotDeployed which chain the wallet is on.
  const { chainId } = usePad();
  const { query, setQuery } = useSearch();
  const [tab, setTab] = useState<TabId>("growing");
  const [sort, setSort] = useState<SortId>("recent");
  const isAncientTab = tab === "ancient";

  // PotatoPad launches across EVERY deployed chain, spanning all pads (curve +
  // direct/legacy). Each row carries its own chainId; see useLaunchActivity.
  const { creations, unavailable: launchUnavailable, isLoading: launchLoading } =
    useLaunchActivity();
  // Pre-existing Robinhood "ancient" runners (Noxa etc.), served by /api/ancient.
  const {
    tokens: ancientTokens,
    unavailable: ancientUnavailable,
    isLoading: ancientLoading,
  } = useAncientTokens();

  // Pass 1: curve metadata (curves + progress) for every creation. Non-curve
  // tokens return zeros (allowFailure) — harmless. 2 reads per token, index-aligned
  // so creation i is at [2i, 2i+1].
  const hasCurve = creations.some((c) => c.kind === "curve");
  // Read each coin's curve state from ITS OWN pad (c.pad) ON ITS OWN CHAIN
  // (c.chainId), not the single current curve pad on the connected chain. Coins
  // from a prior curve pad (legacy) resolve against the pad that launched them,
  // and in the combined feed a row's pad may not even be on the wallet's chain —
  // without the explicit chainId, wagmi would read an Arc pad address against
  // Robinhood and quietly return nothing. Non-curve pads just fail the call
  // (allowFailure), harmless.
  const curveContracts = useMemo(
    () =>
      creations.flatMap((c) => [
        {
          address: c.pad,
          abi: potatoCurvePadAbi,
          functionName: "curves",
          args: [c.token],
          chainId: c.chainId,
        },
        {
          address: c.pad,
          abi: potatoCurvePadAbi,
          functionName: "curveProgressBps",
          args: [c.token],
          chainId: c.chainId,
        },
      ]),
    [creations],
  );
  const { data: curveReads } = useReadContracts({
    contracts: curveContracts as never[],
    allowFailure: true,
    query: { enabled: hasCurve },
  });

  // The Uniswap pool to price each token from. Curve tokens (single-sided-v3) have
  // a live pool from block one — pre- AND post-migration — so use curves().pool;
  // direct tokens use their own pool from the creation event.
  const effectivePools = useMemo<Address[]>(
    () =>
      creations.map((c, i) => {
        if (c.kind === "curve") {
          const cv = curveReads?.[2 * i]?.result as
            | readonly [Address, Address, bigint, bigint, boolean]
            | undefined;
          return cv?.[1] ?? c.pool ?? ZERO_ADDRESS;
        }
        return c.pool ?? ZERO_ADDRESS;
      }),
    [creations, curveReads],
  );

  // Pass 2: pool slot0 for each effective pool, index-aligned to `creations`.
  // Each read is pinned to ITS ROW'S chain, so a wallet on one chain never
  // mis-prices another chain's pools (and the combined feed prices both).
  const poolContracts = useMemo(
    () =>
      effectivePools.map((address, i) => ({
        address,
        abi: uniswapV3PoolAbi,
        functionName: "slot0" as const,
        chainId: creations[i]?.chainId ?? DEFAULT_ANALYTICS_CHAIN_ID,
      })),
    [effectivePools, creations],
  );

  const { data: poolReads, refetch: refetchPoolReads } = useReadContracts({
    contracts: poolContracts as never[],
    allowFailure: true,
    query: {
      enabled: effectivePools.some((p) => p !== ZERO_ADDRESS),
      // These ~39 pool reads multiply per visitor. Hold them 60s and don't refetch on
      // every window focus, to cut proxy/RPC load.
      staleTime: 60_000,
      refetchOnWindowFocus: false,
    },
  });

  // Live buys: ONE Swap filter spans every pool (constant RPC cost). A buy
  // bumps its token to the front of "Recent buys" and refreshes pool prices
  // right away instead of on the slow 60s cadence.
  const buyPairs = useMemo(
    () =>
      creations
        .map((c, i) => ({
          token: c.token,
          pool: effectivePools[i] ?? ZERO_ADDRESS,
          // The feed spans chains, so each pool must be watched on its own.
          chainId: c.chainId,
        }))
        .filter((p) => p.pool !== ZERO_ADDRESS),
    [creations, effectivePools],
  );
  const { lastBuyAt } = useRecentBuys(buyPairs, () => {
    void refetchPoolReads();
  });

  const creatorAddresses = useMemo(() => creations.map((c) => c.creator), [creations]);
  // ONE batched request resolves every planter name on this page, never one per card.
  const { data: creatorProfiles } = useProfiles(creatorAddresses);

  const padRows = useMemo<TokenRow[]>(
    () =>
      creations.map((c, i) => {
        const isCurveTok = c.kind === "curve";
        const cv = curveReads?.[2 * i]?.result as
          | readonly [Address, Address, bigint, boolean]
          | undefined;
        const curveProg = curveReads?.[2 * i + 1]?.result as bigint | undefined;
        const bonded = isCurveTok ? isMigrated(c.token, cv?.[3] ?? false) : true;
        const onCurve = isCurveTok && !bonded;

        // Curve tokens have a live pool from block one, so every token prices
        // from its pool's slot0 — continuous across migration.
        const slot0 = poolReads?.[i]?.result as Slot0 | undefined;
        const sqrtPriceX96 = slot0?.[0];
        // Failed / missing slot0 → null (never coerce unknown price to 0 ETH).
        let priceWeth: number | null = null;
        if (sqrtPriceX96 !== undefined && sqrtPriceX96 > 0n) {
          // Quote token is per chain (WETH on Robinhood, WUSDC on Arc) and the
          // token0/token1 ordering depends on it, so it must be resolved per row.
          const quote = WETH_ADDRESSES[c.chainId] ?? ZERO_ADDRESS;
          const p = priceWethPerToken(sqrtPriceX96, tokenIsToken0(c.token, quote));
          priceWeth = Number.isFinite(p) && p > 0 ? p : null;
        }
        return {
          address: c.token,
          chainId: c.chainId,
          name: c.name,
          symbol: c.symbol,
          creator: c.creator,
          creatorName: creatorProfiles?.[c.creator.toLowerCase()]?.username,
          // Curve tokens price from curves().pool; direct tokens from the event pool.
          pool: effectivePools[i],
          priceWeth,
          marketCapEth: priceWeth != null ? priceWeth * TOTAL_SUPPLY_WHOLE : null,
          createdAt: c.timestamp,
          imageURI: c.imageURI,
          volume24Usd: c.volume24Usd,
          lastBuyAt: lastBuyAt(c.token),
          curve: isCurveTok,
          bonded,
          curveProgressBps: onCurve ? (curveProg ?? 0n) : undefined,
        };
      }),
    [creations, curveReads, poolReads, effectivePools, creatorProfiles, lastBuyAt],
  );

  const ancientRows = useMemo<TokenRow[]>(
    () =>
      ancientTokens.map((t) => ({
        address: t.address,
        // Ancient tokens are Robinhood-only by definition (see /api/ancient).
        chainId: DEFAULT_ANALYTICS_CHAIN_ID,
        name: t.name,
        symbol: t.symbol,
        creator: ZERO_ADDRESS,
        pool: t.tradePool,
        priceWeth: null,
        marketCapEth: null,
        imageURI: t.imageUrl,
        ancient: true,
        marketCapUsd: t.fdvUsd,
        volume24Usd: t.volume24Usd,
      })),
    [ancientTokens],
  );

  const activeRows = isAncientTab ? ancientRows : padRows;

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = activeRows;
    if (q) {
      const isAddressQuery = q.startsWith("0x");
      list = list.filter(
        (r) =>
          r.name.toLowerCase().includes(q) ||
          r.symbol.toLowerCase().includes(q) ||
          (isAddressQuery && r.address.toLowerCase().startsWith(q)),
      );
    }
    if (isAncientTab) {
      return [...list].sort((a, b) => (b.marketCapUsd ?? 0) - (a.marketCapUsd ?? 0));
    }
    switch (sort) {
      case "recent":
        // Live buys first (most recent wins); tokens with no observed buy keep
        // the 24h-volume order so first paint matches the previous behavior.
        return [...list].sort((a, b) => {
          const ba = a.lastBuyAt ?? 0;
          const bb = b.lastBuyAt ?? 0;
          if (bb !== ba) return bb - ba;
          return (b.volume24Usd ?? 0) - (a.volume24Usd ?? 0);
        });
      case "new":
        return [...list].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
      case "old":
        return [...list].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
      case "mcap":
        // Null FDVs sort last (unknown ≠ zero).
        return [...list].sort((a, b) => (b.marketCapEth ?? -1) - (a.marketCapEth ?? -1));
      default:
        return list;
    }
  }, [activeRows, query, sort, isAncientTab]);

  // FLIP reorder animation: whenever the visible order changes (a live buy
  // bumping a card, a sort switch, a new launch), moved cards glide instead of
  // jumping. Keys are token addresses — stable across re-sorts.
  const visibleOrderKey = useMemo(() => visible.map((r) => r.address).join(","), [visible]);
  const gridRef = useFlipGrid<HTMLDivElement>(visibleOrderKey);

  // Discover is a READ-ONLY browse surface over a combined, multi-chain feed, so
  // it must not be gated on the CONNECTED chain being deployed. Gating on that
  // meant a wallet sitting on Arc (or any not-yet-deployed chain) saw an empty
  // "not deployed" page instead of the Robinhood launches it could happily
  // browse. Only a deploy with no launchable chain at all has nothing to show;
  // the write surfaces (create, trade) still gate per chain.
  if (!ANY_CHAIN_DEPLOYED) {
    return <NotDeployed chainId={chainId} />;
  }

  // Treat a soft-degraded scan (unavailable) as "still loading", not "empty", so a
  // transient RPC / cold-cache blip never flashes the empty state.
  const loading = isAncientTab
    ? (ancientLoading || ancientUnavailable) && ancientTokens.length === 0
    : (launchLoading || launchUnavailable) && creations.length === 0;

  const segBase = "rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors";

  return (
    <div className="space-y-5">
      {/* Unified header + controls */}
      <div className="flex flex-col gap-4 rounded-2xl border border-neutral-800/60 bg-neutral-950 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-neutral-100">
            {isAncientTab ? "Ancient Heritage" : "Explore Sprouts"}
          </h1>
          {isAncientTab && (
            <p className="mt-1 text-xs text-neutral-500">
              Verified legacy runners from Noxa. Honored here, protected from copycats.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
          <div className="flex gap-1 rounded-xl border border-neutral-800 bg-neutral-900 p-1">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`${segBase} ${
                  tab === t.id
                    ? "bg-amber-500 text-neutral-950"
                    : "text-neutral-400 hover:text-neutral-200"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {!isAncientTab && (
            <div className="flex gap-1 rounded-xl border border-neutral-800 bg-neutral-900 p-1 font-mono">
              {SORTS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSort(s.id)}
                  className={`rounded-lg px-2.5 py-1.5 text-[11px] transition-colors ${
                    sort === s.id ? "bg-neutral-800 text-white" : "text-neutral-500 hover:text-neutral-300"
                  }`}
                >
                  {s.id === "recent" && (
                    <span className="mr-1 inline-block h-1 w-1 rounded-full bg-[#CCFF00] align-middle shadow-[0_0_6px_#CCFF00] animate-pulse" />
                  )}
                  {s.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Mobile search — the header search bar is desktop-only (md:block). */}
      <div className="relative md:hidden">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-600" />
        <input
          type="search"
          aria-label="Search coins by name or symbol"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search coins…"
          className="w-full rounded-xl border border-neutral-800 bg-neutral-950 py-2.5 pl-9 pr-3 text-sm text-neutral-200 placeholder-neutral-600 outline-none focus:border-amber-500/60"
        />
      </div>

      {/* Container panel: amber accent for Growing, stone-gray for Ancients */}
      <div
        className={`rounded-2xl border bg-neutral-950 p-5 sm:p-6 ${
          isAncientTab
            ? "border-neutral-700/40 shadow-[0_0_60px_-30px_rgba(255,255,255,0.08),inset_0_1px_0_rgba(255,255,255,0.03)]"
            : "border-amber-500/25 shadow-[0_0_70px_-28px_rgba(245,158,11,0.35),inset_0_1px_0_rgba(255,255,255,0.04)]"
        }`}
      >
        {loading ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {Array.from({ length: 10 }).map((_, i) => (
              <CardSkeleton key={i} />
            ))}
          </div>
        ) : activeRows.length === 0 ? (
          <div className="mx-auto max-w-lg px-6 py-12 text-center">
            {isAncientTab ? (
              <>
                <Hourglass className="mx-auto h-10 w-10 text-amber-600/70" aria-hidden />
                <h2 className="mt-4 text-lg font-bold text-neutral-100">No ancient tokens yet</h2>
                <p className="mt-2 text-sm text-neutral-400">
                  Couldn&apos;t load the pre-existing Robinhood runners right now. Try again in a
                  moment.
                </p>
              </>
            ) : (
              <>
                <Sprout className="mx-auto h-10 w-10 text-green-500/70" aria-hidden />
                <h2 className="mt-4 text-lg font-bold text-neutral-100">Nothing planted yet</h2>
                <p className="mt-2 text-sm text-neutral-400">
                  Be the first to plant a coin. It launches straight onto Uniswap V3, live from the
                  first block.
                </p>
                <Link href="/create" className="btn-primary mt-5">
                  Plant the first coin
                </Link>
              </>
            )}
          </div>
        ) : visible.length === 0 ? (
          <div className="mx-auto max-w-lg px-6 py-12 text-center">
            <h2 className="text-lg font-bold text-neutral-100">No coins match</h2>
            <p className="mt-2 text-sm text-neutral-400">
              {query.trim()
                ? `Nothing matches “${query.trim()}” in this patch of the field.`
                : "Nothing in this patch of the field yet."}
            </p>
          </div>
        ) : (
          <div ref={gridRef} className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {visible.map((row) => (
              <TokenCard key={`${row.chainId}:${row.address}`} row={row} showChain={MULTI_CHAIN} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
