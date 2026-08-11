"use client";

// Event-driven data layer: launch history (TokenCreated) and holders (ERC-20
// Transfer logs). v2 has no Trade or Graduated events — price/liquidity come
// from the Uniswap pool (see lib/pool). All fetchers degrade gracefully.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import type { Address } from "viem";
import { useWatchContractEvent } from "wagmi";
import { potatoCurvePadAbi, potatoPadAbi } from "@/lib/abi";
import {
  SUPPORTED_CHAINS,
  isChainDeployed,
  allPadDeployments,
  isHiddenFromLists,
  ZERO_ADDRESS,
  type PadKind,
  type Dex,
} from "@/lib/config";
import { usePad } from "@/lib/hooks";
import type { FeedState } from "@/lib/tokenFeed";
import { DEFAULT_ANALYTICS_CHAIN_ID } from "@/lib/robinhoodPublicClient";

// ---------------------------------------------------------------------------
// localStorage cache for the launch feed (bigint-safe).
// ---------------------------------------------------------------------------

// v4: CreationEvent gained a `chainId` field (multi-chain feed); bump so stale
// v3 caches, whose rows would all render as the default chain, are ignored.
// (v3 added `kind`, curve vs direct, for the same reason.)
const LAUNCH_CACHE_PREFIX = "potatopad:launch:v4:";
/** Age a seeded fresh payload into "stale" after this (2 × server ~90s TTL). */
const CLIENT_FRESH_MAX_MS = 180_000;

function launchReplacer(_key: string, value: unknown) {
  return typeof value === "bigint" ? { __b: value.toString() } : value;
}
function launchReviver(_key: string, value: unknown) {
  if (
    value &&
    typeof value === "object" &&
    typeof (value as { __b?: unknown }).__b === "string" &&
    Object.keys(value as object).length === 1
  ) {
    return BigInt((value as { __b: string }).__b);
  }
  return value;
}

export interface CreationEvent {
  token: Address;
  /**
   * Chain this token was launched on. Carried per row because the combined feed
   * mixes chains: pricing, the chain badge and the token link all need it, and
   * none of them can infer it from the surrounding payload any more.
   */
  chainId: number;
  creator: Address;
  name: string;
  symbol: string;
  /** The token's Uniswap pool — non-zero from creation for both curve and direct tokens. */
  pool: Address;
  imageURI: string;
  website: string;
  twitter: string;
  telegram: string;
  timestamp: number;
  blockNumber: bigint;
  /** The pad (curve, direct, or legacy) that launched this token. */
  pad: Address;
  /** 24h USD volume (from the server feed); 0 if unindexed. */
  volume24Usd: number;
  /** "curve" (bonding curve) or "direct" (legacy direct-to-Uniswap). */
  kind: PadKind;
  /**
   * Which AMM its pool lives on. See {CreationDTO.dex}: the feed mixes venues on
   * one chain, and pricing a row with the wrong pool ABI yields no price rather
   * than an error. Absent means "univ3".
   */
  dex?: Dex;
  /** Launched in "Give the Poor Mode" — drives the badge. */
  poor?: boolean;
  /** Holder-rewards launch (creator's fee share paid to holders) — drives the
   *  gold "Rewards holders" badge. Poor tokens are also reward tokens; poor wins. */
  rewards?: boolean;
  /** Cashback launch: reward token with 0% creator (all fees to holders) — what
   *  "Give the Poor" launches now; drives the "Give to the Poor" badge. */
  cashback?: boolean;
  /** Unix ms of the most-recent on-chain BUY (server scan); undefined if none
   *  recently. Seeds the "Recent buys" sort; the live watch layers on top. */
  lastBuyMs?: number;
}

export interface LaunchActivity {
  creations: CreationEvent[];
  state: FeedState;
  chainId: number;
  servedAt: number;
  scanCompletedAt: number;
  /** @deprecated prefer state === "unavailable" */
  unavailable: boolean;
}

interface CachedLaunch {
  data: LaunchActivity;
  updatedAt: number;
}

function readLaunchCache(key: string): CachedLaunch | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw, launchReviver) as CachedLaunch;
    if (!parsed?.data || !Array.isArray(parsed.data.creations)) return undefined;
    // Discard legacy shapes without honesty fields.
    if (
      typeof parsed.data.servedAt !== "number" ||
      typeof parsed.data.scanCompletedAt !== "number" ||
      !parsed.data.state
    ) {
      return undefined;
    }
    return parsed;
  } catch {
    return undefined;
  }
}

function writeLaunchCache(key: string, data: LaunchActivity) {
  if (typeof window === "undefined") return;
  // Persist only trustworthy fresh scans (incl. genuine empty).
  if (data.state !== "fresh") return;
  try {
    window.localStorage.setItem(
      key,
      JSON.stringify({ data, updatedAt: Date.now() } satisfies CachedLaunch, launchReplacer),
    );
  } catch {
    // quota / disabled storage — caching is best-effort.
  }
}

/** Re-evaluate aged seeds so UI never treats a day-old snapshot as fresh. */
function presentAged(data: LaunchActivity): LaunchActivity {
  if (data.state === "fresh" && Date.now() - data.servedAt > CLIENT_FRESH_MAX_MS) {
    return { ...data, state: "stale", unavailable: false };
  }
  return data;
}

const EMPTY_LAUNCH: LaunchActivity = {
  creations: [],
  state: "unavailable",
  chainId: DEFAULT_ANALYTICS_CHAIN_ID,
  servedAt: 0,
  scanCompletedAt: 0,
  unavailable: true,
};

/**
 * Which chains' launches to show.
 *   "all"      — every deployed chain, merged. The Discover default.
 *   <chain id> — one chain.
 */
export type FeedScope = number | "all";

/**
 * PotatoPad launch feed — a SERVER scan, independent of the connected wallet
 * chain. Discover, the ticker, and creator profiles share it.
 *
 * Defaults to Robinhood — the live product is single-chain. (The "all" cross-
 * chain merge still exists for when Arc is enabled; pass a chain id or "all"
 * explicitly. The rows carry `chainId` each, which keeps a mixed list safe to
 * price and link.)
 */
export function useLaunchActivity(scope: FeedScope = DEFAULT_ANALYTICS_CHAIN_ID) {
  // Pad addresses come from the CONNECTED chain purely to drive the live event
  // watches below; the feed itself is a server scan (see docstring) so profiles
  // and the ticker work no matter what chain the wallet is on.
  const { curvePad, directPad } = usePad();
  const queryClient = useQueryClient();
  // Pads are part of the key so a repoint invalidates cached rows from the old pad.
  const pads = useMemo(
    () =>
      scope === "all"
        ? SUPPORTED_CHAINS.flatMap((c) => allPadDeployments(c.id))
        : allPadDeployments(scope),
    [scope],
  );
  const scopeKey = scope === "all" ? "all" : String(scope);
  const queryKey = useMemo(
    () => ["launch-activity", scopeKey, pads.map((p) => p.address).join(",")] as const,
    [scopeKey, pads],
  );
  const cacheKey =
    LAUNCH_CACHE_PREFIX + scopeKey + ":" + pads.map((p) => p.address).join(",");

  const query = useQuery<LaunchActivity>({
    queryKey,
    enabled: true,
    staleTime: 60_000,
    gcTime: 24 * 60 * 60 * 1000,
    refetchInterval: (q) => (q.state.data?.state === "unavailable" ? 10_000 : 60_000),
    // Prefer a warm local snapshot over a blank unavailable frame while revalidating.
    placeholderData: () => {
      const cached = readLaunchCache(cacheKey);
      return cached ? presentAged(cached.data) : undefined;
    },
    queryFn: async ({ client }) => {
      // `placeholderData` is observer-only — not in the query cache. Fall back to
      // localStorage so a cold mount + failed fetch still preserves a warm snapshot.
      const previous =
        client.getQueryData<LaunchActivity>(queryKey) ??
        (() => {
          const cached = readLaunchCache(cacheKey);
          return cached ? presentAged(cached.data) : undefined;
        })();

      const asStale = (base: LaunchActivity, servedAt?: number): LaunchActivity => ({
        ...base,
        state: "stale",
        unavailable: false,
        servedAt: servedAt ?? Date.now(),
      });

      try {
        const res = await fetch(`/api/tokens?chain=${scopeKey}`, { cache: "no-store" });
        if (!res.ok) {
          if (previous && previous.creations.length > 0) return asStale(previous);
          return {
            ...EMPTY_LAUNCH,
            state: "unavailable" as const,
            unavailable: true,
            servedAt: Date.now(),
          };
        }
        const json = (await res.json()) as {
          creations: Array<
            Omit<CreationEvent, "blockNumber" | "chainId"> & {
              blockNumber: string;
              chainId?: number;
            }
          >;
          unavailable?: boolean;
          state?: FeedState;
          chainId?: number;
          servedAt?: number;
          scanCompletedAt?: number;
        };
        const creations: CreationEvent[] = (json.creations ?? []).map((c) => ({
          token: c.token,
          // Older payloads (and a single-chain response) may omit the per-row
          // chainId; fall back to the payload's chain, then the default.
          chainId: c.chainId ?? json.chainId ?? DEFAULT_ANALYTICS_CHAIN_ID,
          creator: c.creator,
          name: c.name,
          symbol: c.symbol,
          pool: c.pool,
          imageURI: c.imageURI,
          website: c.website,
          twitter: c.twitter,
          telegram: c.telegram,
          timestamp: c.timestamp,
          blockNumber: BigInt(c.blockNumber),
          pad: c.pad,
          volume24Usd: c.volume24Usd ?? 0,
          kind: c.kind ?? "direct", // backward-compat for any kind-less payload
          // Same backward-compat: a payload from before the venue axis existed
          // describes Uniswap launches, because that is all there was.
          dex: c.dex ?? "univ3",
          poor: c.poor,
          rewards: c.rewards,
          cashback: c.cashback,
          lastBuyMs: c.lastBuyMs,
        }));
        const state: FeedState =
          json.state ?? (json.unavailable ? "unavailable" : "fresh");
        // Server unavailable with empty list: prefer warm previous/localStorage as stale.
        if (state === "unavailable" && creations.length === 0 && previous?.creations.length) {
          return asStale(previous, json.servedAt);
        }
        const result: LaunchActivity = {
          creations,
          state,
          chainId: json.chainId ?? DEFAULT_ANALYTICS_CHAIN_ID,
          servedAt: json.servedAt ?? Date.now(),
          scanCompletedAt: json.scanCompletedAt ?? 0,
          unavailable: state === "unavailable",
        };
        writeLaunchCache(cacheKey, result);
        return result;
      } catch {
        if (previous && previous.creations.length > 0) return asStale(previous);
        return {
          ...EMPTY_LAUNCH,
          state: "unavailable" as const,
          unavailable: true,
          servedAt: Date.now(),
        };
      }
    },
  });

  // localStorage is unavailable during SSR. Seed React Query only after the
  // initial hydration render so the server and browser produce the same tree
  // (fix courtesy of #14). Cached refreshes still paint immediately after mount
  // while the API request revalidates in the background.
  useEffect(() => {
    const cached = readLaunchCache(cacheKey);
    if (!cached) return;
    queryClient.setQueryData<LaunchActivity>(
      queryKey,
      (current) => current ?? cached.data,
      { updatedAt: cached.updatedAt },
    );
  }, [cacheKey, queryClient, queryKey]);

  // Live updates: watch the curve pad (primary, all new launches) and the direct
  // pad (legacy but harmless). Each watch is enabled only when its address is set.
  useWatchContractEvent({
    address: curvePad,
    abi: potatoCurvePadAbi,
    eventName: "TokenCreated",
    enabled: curvePad !== ZERO_ADDRESS,
    onLogs: () => queryClient.invalidateQueries({ queryKey }),
  });
  useWatchContractEvent({
    address: directPad,
    abi: potatoPadAbi,
    eventName: "TokenCreated",
    enabled: directPad !== ZERO_ADDRESS,
    onLogs: () => queryClient.invalidateQueries({ queryKey }),
  });

  const raw = query.data ?? EMPTY_LAUNCH;
  const data = presentAged(raw);
  // creationByToken keeps the FULL set so a hidden token's own page/trade still
  // resolves by direct link; only the browse LISTS below drop hidden tokens.
  const creationByToken = useMemo(() => {
    const map = new Map<string, CreationEvent>();
    for (const c of data.creations) map.set(c.token.toLowerCase(), c);
    return map;
  }, [data.creations]);
  const creations = useMemo(
    () => data.creations.filter((c) => !isHiddenFromLists(c)),
    [data.creations],
  );

  return {
    creations,
    /** Unfiltered map (includes hidden tokens) for direct token-page lookups. */
    creationByToken,
    /** Unfiltered creations for planter checks (header "My profile"). */
    allCreations: data.creations,
    state: data.state,
    chainId: data.chainId,
    servedAt: data.servedAt,
    scanCompletedAt: data.scanCompletedAt,
    unavailable: data.state === "unavailable",
    isLoading: query.isLoading,
    isFetching: query.isFetching,
  };
}

// ---------------------------------------------------------------------------
// Holders, derived client-side from server /api/holders
// ---------------------------------------------------------------------------

export interface Holder {
  address: Address;
  balance: bigint;
}

interface HoldersData {
  holders: Holder[];
  /** sum of all positive balances — equals circulating total supply */
  total: bigint;
  unavailable: boolean;
}

const EMPTY_HOLDERS: HoldersData = { holders: [], total: 0n, unavailable: false };

/**
 * Balances per address, sorted descending. The Transfer-log scan runs
 * server-side (cached) at /api/holders.
 */
export function useTokenHolders(token: Address | undefined, viewChainId?: number) {
  const { chainId: walletChainId } = usePad();
  // The token's chain, not the wallet's. A token page can be viewed while the
  // wallet sits elsewhere (/token/<addr>?chain=), and asking the holders indexer
  // for an Arc token on Robinhood returns an empty list rather than an error —
  // which read as "0 holders" instead of a bug.
  const chainId = viewChainId ?? walletChainId;
  const queryKey = useMemo(
    () => ["token-holders", chainId, token ?? "none"],
    [chainId, token],
  );

  const query = useQuery<HoldersData>({
    queryKey,
    enabled: isChainDeployed(chainId) && !!token,
    staleTime: 30_000,
    refetchInterval: 60_000,
    queryFn: async () => {
      if (!token) return EMPTY_HOLDERS;
      try {
        const res = await fetch(`/api/holders?token=${token}&chain=${chainId}`);
        if (!res.ok) return { ...EMPTY_HOLDERS, unavailable: true };
        const json = (await res.json()) as {
          holders: Array<{ address: Address; balance: string }>;
          total: string;
          unavailable: boolean;
        };
        const holders: Holder[] = (json.holders ?? []).map((h) => ({
          address: h.address,
          balance: BigInt(h.balance),
        }));
        const total = BigInt(json.total ?? "0");
        return { holders, total, unavailable: !!json.unavailable };
      } catch {
        return { ...EMPTY_HOLDERS, unavailable: true };
      }
    },
  });

  const data = query.data ?? EMPTY_HOLDERS;
  return {
    holders: data.holders,
    total: data.total,
    unavailable: data.unavailable,
    isLoading: query.isLoading,
  };
}
