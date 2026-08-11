"use client";

import { useQuery } from "@tanstack/react-query";
import { Pencil, Share2, Sprout } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { getAddress, isAddress, type Address } from "viem";
import { useAccount } from "wagmi";
import { SUPPORTED_CHAINS, WETH_ADDRESSES, ZERO_ADDRESS, chainName } from "@/lib/config";
import { useLaunchActivity } from "@/lib/events";
import { formatUsd, shortAddress, shortDate, timeAgo } from "@/lib/format";
import { useQuoteUsdPrice } from "@/lib/price";
import {
  creationsByCreator,
  firstPlantTimestamp,
  latestPlantTimestamp,
  topCoinByMarketCap,
} from "@/lib/padStats";
import { priceWethPerToken, tokenIsToken0, TOTAL_SUPPLY_WHOLE } from "@/lib/pool";
import { DEFAULT_ANALYTICS_CHAIN_ID, analyticsClient } from "@/lib/robinhoodPublicClient";
import { AddressChip } from "@/components/AddressChip";
import { EditProfileModal } from "@/components/EditProfileModal";
import { ProfileAvatar } from "@/components/ProfileAvatar";
import { useProfile } from "@/lib/profile/useProfile";
import { useFollow } from "@/lib/follow/useFollow";
import { TokenCard, type TokenRow } from "@/components/TokenCard";
import { TokenCardSkeleton } from "@/components/Skeletons";
import { SITE_NAME, SITE_VERB_PAST } from "@/lib/siteBrand";

const PAGE_SIZE = 50;

const SLOT0_ABI = [
  {
    inputs: [],
    name: "slot0",
    outputs: [
      { name: "sqrtPriceX96", type: "uint160" },
      { name: "tick", type: "int24" },
      // Two fields ON PURPOSE, and this is what makes the read venue-agnostic.
      // Robinhood carries Uniswap V3 pools (7-field slot0) and up. pools (6-field,
      // no `feeProtocol`) at the same time. A static tuple decode only needs the
      // returndata to be at least the size it wants, so asking for two words
      // succeeds against either and ignores the rest, and `sqrtPriceX96`/`tick`
      // are slots 0 and 1 on both. Listing all seven fields reverts on every up.
      // pool; listing six reverts on every Uniswap one. Do not "complete" this.
    ],
    stateMutability: "view",
    type: "function",
  },
] as const;

// NB: resolved per-render from the viewed chain (see viewChainId below), not a
// module constant — the quote token differs per chain (WETH vs WUSDC) and
// tokenIsToken0 ordering depends on it.

function Stat({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#1C1917] p-5">
      <p className="text-[11px] font-mono uppercase tracking-wider text-[#D3C5AC]">
        {label}
      </p>
      <p className="mt-1 truncate font-mono text-lg font-bold text-[#E8E1DF]">{value}</p>
      {sub && <p className="mt-1 text-xs text-[#78716C]">{sub}</p>}
    </div>
  );
}

export function CreatorPageClient({ address: raw }: { address: string }) {
  const valid = isAddress(raw);
  const address = valid ? getAddress(raw) : undefined;
  const { address: connected, chainId: walletChain } = useAccount();
  // Which chain's plants this profile shows. `?chain=` keeps the view shareable;
  // omitted means the default chain, so every pre-existing profile link and OG
  // image resolves exactly as it did before the switcher.
  const searchParams = useSearchParams();
  const chainParam = Number(searchParams.get("chain"));
  const viewChainId =
    Number.isFinite(chainParam) && SUPPORTED_CHAINS.some((c) => c.id === chainParam)
      ? chainParam
      : DEFAULT_ANALYTICS_CHAIN_ID;
  const {
    // Unfiltered: planter identity must include list-hidden coins.
    allCreations,
    isLoading,
    state: feedState,
    scanCompletedAt,
  } = useLaunchActivity(viewChainId);

  const [page, setPage] = useState(0);
  const [shareMsg, setShareMsg] = useState("");
  const [editing, setEditing] = useState(false);
  // Public identity: falls back to a derived name server-side, so this is never blank.
  const { data: profile } = useProfile(address);

  // Newest first — feed scan order is not chronological; profiles should feel like a timeline.
  const mine = useMemo(() => {
    if (!address) return [];
    return [...creationsByCreator(allCreations, address)].sort(
      (a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0),
    );
  }, [allCreations, address]);

  const pageCount = Math.max(1, Math.ceil(mine.length / PAGE_SIZE));
  // Clamp so navigating between planters (or a shrinking feed) never strands on
  // an empty page past the last valid index.
  const safePage = Math.min(page, pageCount - 1);
  useEffect(() => {
    setPage(0);
  }, [address]);
  useEffect(() => {
    if (page !== safePage) setPage(safePage);
  }, [page, safePage]);

  const pageItems = useMemo(
    () => mine.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE),
    [mine, safePage],
  );

  const weth = WETH_ADDRESSES[viewChainId] ?? ZERO_ADDRESS;

  const pricesQuery = useQuery({
    queryKey: [
      "creator-slot0",
      viewChainId,
      address,
      safePage,
      pageItems.map((c) => c.token).join(","),
    ],
    enabled: pageItems.length > 0,
    staleTime: 30_000,
    queryFn: async () => {
      const map = new Map<string, number | null>();
      // Bound concurrency: batches of 8 individual reads (no Multicall3 assumed).
      const CONCURRENCY = 8;
      for (let i = 0; i < pageItems.length; i += CONCURRENCY) {
        const batch = pageItems.slice(i, i + CONCURRENCY);
        await Promise.all(
          batch.map(async (c) => {
            const key = c.token.toLowerCase();
            if (!c.pool || c.pool === ZERO_ADDRESS) {
              map.set(key, null);
              return;
            }
            try {
              const slot0 = await analyticsClient(viewChainId).readContract({
                address: c.pool as Address,
                abi: SLOT0_ABI,
                functionName: "slot0",
              });
              const sqrt = slot0[0];
              if (sqrt <= 0n) {
                map.set(key, null);
                return;
              }
              const p = priceWethPerToken(sqrt, tokenIsToken0(c.token as Address, weth));
              map.set(key, Number.isFinite(p) && p > 0 ? p : null);
            } catch {
              map.set(key, null);
            }
          }),
        );
      }
      return map;
    },
  });

  const rows: TokenRow[] = useMemo(
    () =>
      pageItems.map((c) => {
        const price = pricesQuery.data?.get(c.token.toLowerCase()) ?? null;
        return {
          address: c.token as Address,
          chainId: c.chainId,
          name: c.name,
          symbol: c.symbol,
          creator: c.creator as Address,
          pool: c.pool as Address,
          priceWeth: price,
          marketCapEth: price != null ? price * TOTAL_SUPPLY_WHOLE : null,
          createdAt: c.timestamp,
          imageURI: c.imageURI,
        };
      }),
    [pageItems, pricesQuery.data],
  );

  const topCoin = useMemo(() => topCoinByMarketCap(rows), [rows]);
  const { usd: ethUsd } = useQuoteUsdPrice(viewChainId);

  const isYou =
    !!address && !!connected && connected.toLowerCase() === address.toLowerCase();

  // Follower graph for this profile. Degrades to zeros when Supabase is down, so
  // the header never depends on it rendering.
  const {
    followers,
    following,
    isFollowing,
    isPending: followPending,
    error: followError,
    follow: doFollow,
    unfollow: doUnfollow,
  } = useFollow(address);
  // Show the Follow control only to a connected wallet viewing someone else.
  const canFollow = !!connected && !isYou;

  async function toggleFollow() {
    try {
      if (isFollowing) await doUnfollow();
      else await doFollow();
    } catch {
      /* surfaced via followError below; wallet-reject / offline is a no-op */
    }
  }

  async function shareProfile() {
    if (!address) return;
    const url = typeof window !== "undefined" ? window.location.href : "";
    // Just copy the link with a small "Link copied" confirmation — no native
    // share-sheet popup. It's instant, predictable, and behaves the same on
    // desktop and mobile (navigator.share is inconsistent and pops an OS sheet).
    try {
      await navigator.clipboard.writeText(url);
      setShareMsg("Link copied");
      setTimeout(() => setShareMsg(""), 2000);
    } catch {
      /* clipboard blocked (insecure context / denied permission) — no-op */
    }
  }

  if (!valid || !address) {
    return (
      <div className="card mx-auto max-w-lg p-10 text-center">
        <h2 className="text-lg font-bold text-[#E8E1DF]">Invalid address</h2>
        <p className="mt-2 text-sm text-[#D3C5AC]">That URL is not a valid wallet address.</p>
        <Link href="/" className="btn-secondary mt-5 inline-flex">
          Back to Discover
        </Link>
      </div>
    );
  }

  if (isLoading && allCreations.length === 0 && feedState !== "stale") {
    return (
      <div>
        <div className="card mb-6 h-28 animate-pulse bg-[#1C1917]" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <TokenCardSkeleton key={i} />
          ))}
        </div>
      </div>
    );
  }

  if (feedState === "unavailable" && allCreations.length === 0) {
    return (
      <div className="card mx-auto max-w-lg p-10 text-center">
        <h2 className="text-lg font-bold text-[#E8E1DF]">Creator activity unavailable</h2>
        <p className="mt-2 text-sm text-[#D3C5AC]">
          The launch feed could not be loaded. Try again in a moment.
        </p>
        <Link href="/" className="btn-secondary mt-5 inline-flex">
          Back to Discover
        </Link>
      </div>
    );
  }

  // Personal profiles belong to EVERY wallet, so a wallet with no plants still gets
  // the full profile chrome (picture, name, bio, Edit). Only the COIN LIST is replaced
  // by this empty state, which renders below the header instead of replacing the page —
  // otherwise a non-planter has no way to reach their own profile to edit it.
  // Journey note: right after a plant, the server feed can lag (~TTL). Never tell the
  // connected planter "you never launched" when the feed is empty — that is indexing lag.
  const emptyState =
    mine.length === 0 ? (
      <div className="card mx-auto max-w-lg p-10 text-center">
        {isYou ? (
          <>
            <Sprout className="mx-auto h-10 w-10 text-amber-500/80" aria-hidden />
            <h2 className="mt-4 text-lg font-bold text-[#E8E1DF]">
              Looking for your plants…
            </h2>
            <p className="mt-2 text-sm text-[#D3C5AC]">
              New launches can take a minute or two to show up here while the Discover feed
              refreshes. If you just planted, stay on the token page from the success redirect,
              then reopen this profile shortly — or plant your first coin below.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <Link href="/create" className="btn-primary inline-flex">
                Plant a Coin
              </Link>
              <Link href="/" className="btn-secondary inline-flex">
                Back to Discover
              </Link>
            </div>
          </>
        ) : feedState === "stale" ? (
          <>
            <h2 className="text-lg font-bold text-[#E8E1DF]">
              No plants found in the last updated data
            </h2>
            <p className="mt-2 text-sm text-[#D3C5AC]">
              Cached snapshot may be incomplete — try again later.
            </p>
            {scanCompletedAt > 0 && (
              <p className="mt-2 text-xs text-[#78716C]">
                Last updated {new Date(scanCompletedAt).toLocaleString()}
              </p>
            )}
            <Link href="/" className="btn-secondary mt-6 inline-flex">
              Back to Discover
            </Link>
          </>
        ) : (
          <>
            <Sprout className="mx-auto h-10 w-10 text-green-500/70" aria-hidden />
            <h2 className="mt-4 text-lg font-bold text-[#E8E1DF]">No coins planted yet</h2>
            <p className="mt-2 text-sm text-[#D3C5AC]">
              {shortAddress(address)} hasn&apos;t {SITE_VERB_PAST} a coin on {SITE_NAME} yet.
              Anything they launch will show up here.
            </p>
            <Link href="/" className="btn-secondary mt-6 inline-flex">
              Back to Discover
            </Link>
          </>
        )}
      </div>
    ) : null;

  const first = firstPlantTimestamp(mine);
  const latest = latestPlantTimestamp(mine);

  return (
    <div>
      {editing && profile && (
        <EditProfileModal profile={profile} onClose={() => setEditing(false)} />
      )}
      <div className="mb-6 overflow-hidden rounded-xl border border-white/[0.08] bg-[#1C1917]">
        <div className="h-28 bg-gradient-to-br from-[#2C2928] to-[#1C1917] md:h-32" />
        <div className="px-5 pb-5">
          <div className="-mt-12 flex flex-wrap items-end justify-start gap-4 sm:justify-between">
            <ProfileAvatar
              address={address}
              avatarUrl={profile?.avatarUrl}
              size="lg"
              className="ring-4 ring-[#1C1917]"
            />
            <div className="flex w-full flex-wrap items-center gap-2 pb-1 sm:w-auto">
              {isYou && profile && (
                <button
                  type="button"
                  onClick={() => setEditing(true)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[#4F4633] px-4 py-2 text-sm text-[#E8E1DF] transition-colors hover:border-[#EAB308] sm:min-h-0"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit profile
                </button>
              )}
              <button
                type="button"
                onClick={shareProfile}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[#4F4633] px-4 py-2 text-sm text-[#E8E1DF] transition-colors hover:border-[#EAB308] sm:min-h-0"
              >
                <Share2 className="h-3.5 w-3.5" />
                Share profile
              </button>
              {canFollow && (
                <button
                  type="button"
                  onClick={toggleFollow}
                  disabled={followPending}
                  className={
                    isFollowing
                      ? "inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[#4F4633] px-4 py-2 text-sm text-[#E8E1DF] transition-colors hover:border-[#EAB308] disabled:opacity-50 sm:min-h-0"
                      : "inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[#EAB308] bg-[#EAB308] px-4 py-2 text-sm font-semibold text-[#1C1917] transition-colors hover:bg-[#F7BE1D] disabled:opacity-50 sm:min-h-0"
                  }
                >
                  {followPending ? "…" : isFollowing ? "Following" : "Follow"}
                </button>
              )}
            </div>
          </div>

          <div className="mt-4 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold text-[#E8E1DF]">
                {profile?.username ?? shortAddress(address)}
              </h1>
              {isYou && (
                <span className="rounded-full border border-[#EAB308]/40 bg-[#EAB308]/10 px-2 py-0.5 text-xs font-semibold text-[#EAB308]">
                  You
                </span>
              )}
            </div>
            {profile?.bio && (
              <p className="mt-1.5 max-w-prose text-sm text-[#D3C5AC]">{profile.bio}</p>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <AddressChip address={address} chainId={viewChainId} />
              <div className="flex items-center gap-4 text-sm">
                <span className="text-[#D3C5AC]">
                  <span className="font-bold text-[#E8E1DF]">{followers.toLocaleString("en-US")}</span>{" "}
                  {followers === 1 ? "follower" : "followers"}
                </span>
                <span className="text-[#D3C5AC]">
                  <span className="font-bold text-[#E8E1DF]">{following.toLocaleString("en-US")}</span>{" "}
                  following
                </span>
              </div>
            </div>
            {canFollow && followError && (
              <p className="mt-2 text-xs text-red-400">{followError.message}</p>
            )}
          </div>

          <p className="sr-only" aria-live="polite">
            {shareMsg}
          </p>
          {shareMsg && (
            <p className="mt-2 text-xs text-green-500" aria-hidden>
              {shareMsg}
            </p>
          )}

          {walletChain !== undefined && walletChain !== viewChainId && (
            <p className="mt-3 text-xs text-[#78716C]">
              Showing {chainName(viewChainId)} plants. Switch your wallet to{" "}
              {chainName(viewChainId)} to trade.
            </p>
          )}

          {feedState === "stale" && (
            <p className="mt-3 text-xs text-[#78716C]">
              Last updated{" "}
              {scanCompletedAt > 0 ? new Date(scanCompletedAt).toLocaleString() : "unknown"}
            </p>
          )}

          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Coins planted" value={String(mine.length)} />
          <Stat
            label="First plant"
            value={first != null ? shortDate(first) : "—"}
            sub={first != null ? timeAgo(first) : undefined}
          />
          <Stat
            label="Latest plant"
            value={latest != null ? timeAgo(latest) : "—"}
            sub={latest != null ? shortDate(latest) : undefined}
          />
          <Stat
            label="Top coin"
            value={
              topCoin
                ? `$${topCoin.symbol}${
                    topCoin.marketCapEth != null
                      ? ethUsd != null
                        ? ` · ${formatUsd(topCoin.marketCapEth * ethUsd)}`
                        : ` · ${topCoin.marketCapEth.toLocaleString("en-US", {
                            maximumFractionDigits: 2,
                          })} ETH`
                      : ""
                  }`
                : "—"
            }
            sub={
              topCoin
                ? pageCount > 1
                  ? "Highest MC on this page only (not all plants)"
                  : "Among priced coins on this list"
                : "Prices fill in as pools respond"
            }
          />
        </div>
        </div>
      </div>

      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-lg font-bold text-[#E8E1DF] md:text-xl">
          Coins planted
          {pricesQuery.isFetching && (
            <span className="ml-2 text-xs font-normal text-[#78716C]">updating prices…</span>
          )}
        </h2>
        {pageCount > 1 && (
          <div className="flex items-center gap-2 text-xs text-[#78716C]">
            <button
              type="button"
              disabled={safePage <= 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-[#4F4633] px-3 py-1.5 text-[#E8E1DF] transition-colors hover:border-[#EAB308] disabled:opacity-40 disabled:hover:border-[#4F4633] sm:min-h-0"
            >
              Prev
            </button>
            <span>
              {safePage + 1} / {pageCount}
            </span>
            <button
              type="button"
              disabled={safePage >= pageCount - 1}
              onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
              className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-[#4F4633] px-3 py-1.5 text-[#E8E1DF] transition-colors hover:border-[#EAB308] disabled:opacity-40 disabled:hover:border-[#4F4633] sm:min-h-0"
            >
              Next
            </button>
          </div>
        )}
      </div>

      {emptyState ?? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {rows.map((row) => (
            <TokenCard key={row.address} row={row} hideCreatorLink />
          ))}
        </div>
      )}
    </div>
  );
}
