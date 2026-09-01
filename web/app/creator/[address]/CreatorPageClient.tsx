"use client";

import { useQuery } from "@tanstack/react-query";
import { Coins, Pencil, Share2 } from "lucide-react";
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
import { SITE_NAME, SITE_VERB, SITE_VERB_PAST } from "@/lib/siteBrand";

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
    <div className="rounded-xl border border-[color:var(--rule)] bg-[color:var(--panel)] p-5">
      <p className="text-[11px] font-mono uppercase tracking-wider text-[#41464C]">
        {label}
      </p>
      <p className="mt-1 truncate font-mono text-lg font-bold text-[#1B3158]">{value}</p>
      {sub && <p className="mt-1 text-xs text-[#41464C]">{sub}</p>}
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
        <h2 className="text-lg font-bold text-[#1B3158]">Invalid address</h2>
        <p className="mt-2 text-sm text-[#41464C]">That URL is not a valid wallet address.</p>
        <Link href="/" className="btn-secondary mt-5 inline-flex">
          Back to Discover
        </Link>
      </div>
    );
  }

  if (isLoading && allCreations.length === 0 && feedState !== "stale") {
    return (
      <div>
        <div className="card mb-6 h-28 animate-pulse bg-[#F4F6F8]" />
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
        <h2 className="text-lg font-bold text-[#1B3158]">Creator activity unavailable</h2>
        <p className="mt-2 text-sm text-[#41464C]">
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
            <Coins className="mx-auto h-10 w-10 text-amber-500/80" aria-hidden />
            <h2 className="mt-4 text-lg font-bold text-[#1B3158]">
              Looking for your {SITE_VERB_PAST} coins…
            </h2>
            <p className="mt-2 text-sm text-[#41464C]">
              New launches can take a minute or two to show up here while the Discover feed
              refreshes. If you just {SITE_VERB_PAST}, stay on the token page from the success
              redirect and reopen this profile shortly. Or {SITE_VERB} your first coin below.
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
            <h2 className="text-lg font-bold text-[#1B3158]">
              No coins found in the last updated data
            </h2>
            <p className="mt-2 text-sm text-[#41464C]">
              Cached snapshot may be incomplete. Try again later.
            </p>
            {scanCompletedAt > 0 && (
              <p className="mt-2 text-xs text-[#41464C]">
                Last updated {new Date(scanCompletedAt).toLocaleString()}
              </p>
            )}
            <Link href="/" className="btn-secondary mt-6 inline-flex">
              Back to Discover
            </Link>
          </>
        ) : (
          <>
            <Coins className="mx-auto h-10 w-10 text-neutral-600" aria-hidden />
            <h2 className="mt-4 text-lg font-bold text-[#1B3158]">No coins {SITE_VERB_PAST} yet</h2>
            <p className="mt-2 text-sm text-[#41464C]">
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
      <div className="mb-6 overflow-hidden rounded-xl border border-[color:var(--rule)] bg-[color:var(--panel)]">
        <div className="h-28 bg-[color:var(--panel)] md:h-32" />
        <div className="px-5 pb-5">
          <div className="-mt-12 flex flex-wrap items-end justify-start gap-4 sm:justify-between">
            <ProfileAvatar
              address={address}
              avatarUrl={profile?.avatarUrl}
              size="lg"
              className="ring-4 ring-[#F4F6F8]"
            />
            <div className="flex w-full flex-wrap items-center gap-2 pb-1 sm:w-auto">
              {isYou && profile && (
                <button
                  type="button"
                  onClick={() => setEditing(true)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[#D5E0E7] px-4 py-2 text-sm text-[#1B3158] transition-colors hover:border-[#664C88] sm:min-h-0"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit profile
                </button>
              )}
              <button
                type="button"
                onClick={shareProfile}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[#D5E0E7] px-4 py-2 text-sm text-[#1B3158] transition-colors hover:border-[#664C88] sm:min-h-0"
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
                      ? "inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[#D5E0E7] px-4 py-2 text-sm text-[#1B3158] transition-colors hover:border-[#664C88] disabled:opacity-50 sm:min-h-0"
                      : "inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[#664C88] bg-[#664C88] px-4 py-2 text-sm font-semibold text-[#F4F6F8] transition-colors hover:bg-[#4F3A6B] disabled:opacity-50 sm:min-h-0"
                  }
                >
                  {followPending ? "…" : isFollowing ? "Following" : "Follow"}
                </button>
              )}
            </div>
          </div>

          <div className="mt-4 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold text-[#1B3158]">
                {profile?.username ?? shortAddress(address)}
              </h1>
              {isYou && (
                <span className="rounded-full border border-[#664C88]/40 bg-[#664C88]/10 px-2 py-0.5 text-xs font-semibold text-[#664C88]">
                  You
                </span>
              )}
            </div>
            {profile?.bio && (
              <p className="mt-1.5 max-w-prose text-sm text-[#41464C]">{profile.bio}</p>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <AddressChip address={address} chainId={viewChainId} />
              <div className="flex items-center gap-4 text-sm">
                <span className="text-[#41464C]">
                  <span className="font-bold text-[#1B3158]">{followers.toLocaleString("en-US")}</span>{" "}
                  {followers === 1 ? "follower" : "followers"}
                </span>
                <span className="text-[#41464C]">
                  <span className="font-bold text-[#1B3158]">{following.toLocaleString("en-US")}</span>{" "}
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
            <p className="mt-3 text-xs text-[#41464C]">
              Showing {chainName(viewChainId)} coins. Switch your wallet to{" "}
              {chainName(viewChainId)} to trade.
            </p>
          )}

          {feedState === "stale" && (
            <p className="mt-3 text-xs text-[#41464C]">
              Last updated{" "}
              {scanCompletedAt > 0 ? new Date(scanCompletedAt).toLocaleString() : "unknown"}
            </p>
          )}

          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label={`Coins ${SITE_VERB_PAST}`} value={String(mine.length)} />
          <Stat
            label={`First ${SITE_VERB}`}
            value={first != null ? shortDate(first) : "None"}
            sub={first != null ? timeAgo(first) : undefined}
          />
          <Stat
            label={`Latest ${SITE_VERB}`}
            value={latest != null ? timeAgo(latest) : "None"}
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
                : "None"
            }
            sub={
              topCoin
                ? pageCount > 1
                  ? "Highest MC on this page only (not all coins)"
                  : "Among priced coins on this list"
                : "Prices fill in as pools respond"
            }
          />
        </div>
        </div>
      </div>

      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-lg font-bold text-[#1B3158] md:text-xl">
          Coins {SITE_VERB_PAST}
          {pricesQuery.isFetching && (
            <span className="ml-2 text-xs font-normal text-[#41464C]">updating prices…</span>
          )}
        </h2>
        {pageCount > 1 && (
          <div className="flex items-center gap-2 text-xs text-[#41464C]">
            <button
              type="button"
              disabled={safePage <= 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-[#D5E0E7] px-3 py-1.5 text-[#1B3158] transition-colors hover:border-[#664C88] disabled:opacity-40 disabled:hover:border-[#D5E0E7] sm:min-h-0"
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
              className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-[#D5E0E7] px-3 py-1.5 text-[#1B3158] transition-colors hover:border-[#664C88] disabled:opacity-40 disabled:hover:border-[#D5E0E7] sm:min-h-0"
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
