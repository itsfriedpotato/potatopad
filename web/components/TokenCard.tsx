"use client";

import { Sprout } from "lucide-react";
import Link from "next/link";
import { getAddress, isAddress, type Address } from "viem";
import { formatUsd, shortAddress, timeAgo } from "@/lib/format";
import { useQuoteUsdPrice } from "@/lib/price";
import { DEFAULT_ANALYTICS_CHAIN_ID, tokenHref } from "@/lib/robinhoodPublicClient";
import { ProfileAvatar } from "@/components/ProfileAvatar";
import { TokenAvatar } from "@/components/TokenAvatar";

export interface TokenRow {
  address: Address;
  /**
   * Chain the token lives on. Required to price it (the quote asset is ETH on
   * Robinhood but USDC on Arc) and to badge it in the combined Discover feed.
   * Optional so older callers still compile; falls back to the default chain.
   */
  chainId?: number;
  name: string;
  symbol: string;
  creator: Address;
  /** The planter's profile name. Falls back to their short address when absent. */
  creatorName?: string;
  /** The planter's avatar (ipfs/data URL). Falls back to a gradient circle when absent. */
  creatorAvatar?: string | null;
  pool: Address;
  /** WETH per whole token (float); null when price is unknown / failed. */
  priceWeth: number | null;
  /** fully-diluted valuation in ETH; null when price unknown. */
  marketCapEth: number | null;
  /** TokenCreated block timestamp (unix seconds); undefined if history unavailable */
  createdAt?: number;
  /** launch image URL / ipfs hash from TokenCreated (optional) */
  imageURI?: string;
  /** Ancient (pre-existing Robinhood) token — renders USD stats + an Ancient badge. */
  ancient?: boolean;
  /** Ancient market cap (USD) from GeckoTerminal. */
  marketCapUsd?: number;
  /** 24h volume (USD) from GeckoTerminal / feed. */
  volume24Usd?: number;
  /** Launched on the bonding-curve pad. */
  curve?: boolean;
  /** A curve token that has bonded (position locked into the fee locker). */
  bonded?: boolean;
  /** Curve progress toward the bond price, 0–10000 bps (only for pre-bond curve tokens). */
  curveProgressBps?: bigint;
  /** unix ms of the latest live-observed buy (pool Swap watch) — drives the
   *  "Recent buys" recency sort and the card's buy flash. */
  lastBuyAt?: number;
  /** Launched in "Give the Poor Mode" — shows the lime badge. */
  poor?: boolean;
  /** Holder-rewards launch — shows the gold "Rewards holders" badge (unless it's
   *  also a poor/cashback token, in which case the "Give to the Poor" badge wins). */
  rewards?: boolean;
  /** Cashback launch (reward token, 0% creator, all fees to holders) — shows the
   *  "Give to the Poor" badge instead of the plain "Rewards holders" one. */
  cashback?: boolean;
}

function creatorHref(creator: Address): string | null {
  if (!isAddress(creator)) return null;
  try {
    return `/creator/${getAddress(creator)}`;
  } catch {
    return null;
  }
}

const cardShell =
  "group card-enter relative flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#1C1917] shadow-[0_6px_16px_-4px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.02)] transition-all duration-200 hover:-translate-y-0.5 hover:border-amber-500/30 hover:shadow-[0_0_20px_rgba(234,179,8,0.15)]";

/** A buy observed within this window renders the green flash ring. */
const BUY_FLASH_WINDOW_MS = 10_000;

export function TokenCard({
  row,
  /** When true, omit the planter profile link (e.g. already on that profile). */
  hideCreatorLink = false,
}: {
  row: TokenRow;
  hideCreatorLink?: boolean;
}) {
  const rowChainId = row.chainId ?? DEFAULT_ANALYTICS_CHAIN_ID;
  // Price of THIS row's quote asset — 1 for a stablecoin-gas chain like Arc.
  // In the combined feed the cards are not all on the same chain, so this must
  // be per-row rather than a single page-level ETH price.
  const { usd: quoteUsd } = useQuoteUsdPrice(rowChainId);

  const mcapUsd = row.ancient
    ? (row.marketCapUsd ?? 0)
    : quoteUsd !== null && row.marketCapEth != null && row.marketCapEth > 0
      ? row.marketCapEth * quoteUsd
      : 0;
  const mc = mcapUsd > 0 ? formatUsd(mcapUsd) : "—";
  const profile = !hideCreatorLink && !row.ancient ? creatorHref(row.creator) : null;
  // Prefer the planter's profile name; fall back to the raw address in mono.
  const creatorLabel = row.creatorName ? (
    row.creatorName
  ) : (
    <span className="font-mono">{shortAddress(row.creator)}</span>
  );
  // A launch under an hour old glows green (with a fresh sprout); older ones stay muted.
  const isFresh =
    row.createdAt !== undefined && row.createdAt > 0 && Date.now() / 1000 - row.createdAt < 3600;
  // The planter chip (avatar + name) shared by the linked / unlinked footer branches.
  const planter = (
    <>
      <ProfileAvatar address={row.creator} avatarUrl={row.creatorAvatar} size="xs" />
      <span className="min-w-0 truncate">{creatorLabel}</span>
    </>
  );

  // ── Ancient card: image, name, MC + 24h VOL, Ancient tag ──
  if (row.ancient) {
    const vol = row.volume24Usd && row.volume24Usd > 0 ? formatUsd(row.volume24Usd) : "—";
    return (
      <Link
        href={tokenHref(row.address, rowChainId)}
        className={cardShell}
        data-flip-key={`${rowChainId}:${row.address}`}
      >
        <div className="relative">
          <TokenAvatar address={row.address} symbol={row.symbol} imageURI={row.imageURI} fill />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-[#1C1917] via-[#1C1917]/40 to-transparent" />
          <span className="absolute right-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-amber-400/90 backdrop-blur-md">
            Ancient
          </span>
        </div>
        <div className="flex flex-1 flex-col justify-between gap-2 p-3">
          <div className="space-y-0.5">
            <h3 className="truncate text-sm font-bold text-[#E8E1DF]">{row.name || row.symbol}</h3>
            <div className="font-mono text-[11px] text-[#EAB308]">${row.symbol}</div>
          </div>
          <div className="space-y-1 font-mono text-xs">
            <p className="font-bold text-[#E8E1DF]">
              {mc} <span className="text-[9px] font-normal text-[#78716C]">MC</span>
            </p>
            <p className="text-[#A8A29E]">
              {vol} <span className="text-[9px] font-normal text-[#78716C]">VOL</span>
            </p>
          </div>
        </div>
      </Link>
    );
  }

  // ── PotatoPad card: sibling token + creator destinations (no nested anchors) ──
  // Bonding-curve progress is shown ONLY for a curve token that hasn't bonded yet.
  // Direct-pad coins have no curve at all, and a bonded coin is already done —
  // neither shows a bonding progress bar.
  // A curve that reached 100% shows as migrated whether or not the on-chain
  // bond() latch has fired yet: the keeper (scripts/bond-keeper.ts) latches
  // crossings within seconds, so surfacing the in-between state to users is
  // noise. Pre-100% curves keep the progress bar.
  const migrated =
    !!row.curve && (row.bonded || Number(row.curveProgressBps ?? 0n) >= 10_000);
  const onCurve = !!row.curve && !migrated;
  const progress = onCurve ? Math.max(0, Math.min(100, Number(row.curveProgressBps ?? 0n) / 100)) : 0;
  // Keyed by the buy timestamp: a fresh buy remounts the flash/chip so the
  // (self-limiting) animations replay on back-to-back buys.
  const freshBuy =
    row.lastBuyAt !== undefined && Date.now() - row.lastBuyAt < BUY_FLASH_WINDOW_MS;

  return (
    <article className={cardShell} data-flip-key={`${rowChainId}:${row.address}`}>
      {freshBuy && <span key={`ring-${row.lastBuyAt}`} aria-hidden className="buy-flash-ring" />}
      {/* Carry the chain: a token address alone is ambiguous across chains, and
          without this an Arc coin opened from the combined feed would resolve
          against the wallet's chain, find no contract, and render "not found". */}
      <Link
        href={tokenHref(row.address, rowChainId)}
        className="flex min-h-0 flex-1 flex-col outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-500/60"
      >
        <div className="relative">
          <TokenAvatar address={row.address} symbol={row.symbol} imageURI={row.imageURI} fill />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-[#1C1917] via-[#1C1917]/40 to-transparent" />
          {/* Badge priority: a Give-the-Poor/cashback launch shows its mode badge
              even after it migrates (the Migrated tab already implies migration);
              only non-poor tokens show the "Migrated" badge. */}
          {migrated && !row.poor && !row.cashback && (
            <span className="absolute left-2 top-2 rounded border border-[#EAB308]/40 bg-black/50 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-[#F7BE1D] backdrop-blur-md">
              Migrated
            </span>
          )}
          {(row.poor || row.cashback) && (
            <span className="absolute left-2 top-2 rounded border border-[#CCFF00]/40 bg-black/50 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#CCFF00] backdrop-blur-md">
              Give to the Poor
            </span>
          )}
          {row.rewards && !row.poor && !row.cashback && (
            <span className="absolute left-2 top-2 rounded border border-[#EAB308]/35 bg-black/50 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#F7BE1D] backdrop-blur-md">
              Rewards holders
            </span>
          )}
        </div>
        <div className="flex flex-1 flex-col justify-between gap-2.5 p-3 pb-1">
          <div className="space-y-0.5">
            <h3 className="truncate text-[15px] font-bold leading-tight text-[#E8E1DF]">{row.name}</h3>
            <div className="flex items-center gap-1.5">
              <div className="truncate font-mono text-[11px] text-[#EAB308]">${row.symbol}</div>
            </div>
          </div>
          <div className="space-y-1">
            <p className="font-mono text-sm font-bold text-[#E8E1DF]">
              {mc} <span className="text-[10px] font-normal text-[#78716C]">MC</span>
            </p>
            {/* Pre-bond curve token: show the bonding progress; otherwise the address. */}
            {onCurve ? (
              <div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#221F1E]">
                  <div
                    className="h-full rounded-full bg-[#EAB308]"
                    style={{ width: `${Math.max(2, progress)}%` }}
                  />
                </div>
                <div className="mt-1 text-right font-mono text-[10px] tabular-nums text-[#78716C]">{progress.toFixed(0)}% to bond</div>
              </div>
            ) : (
              <div className="truncate font-mono text-[9px] text-[#78716C]">
                {shortAddress(row.address)}
              </div>
            )}
          </div>
        </div>
      </Link>
      {/* Footer: planter chip (avatar + name) on the left, launch age on the right.
          A sibling link (not nested) opens the planter profile without leaving
          token nav. The launch time rides on the right, sprouting green when fresh. */}
      <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] px-3 py-2">
        {profile ? (
          <Link
            href={profile}
            className="flex min-w-0 items-center gap-1.5 text-[10px] text-[#78716C] transition-colors hover:text-amber-400 focus-visible:text-amber-400 focus-visible:outline-none"
          >
            {planter}
          </Link>
        ) : (
          <div className="flex min-w-0 items-center gap-1.5 text-[10px] text-[#78716C]">
            {planter}
          </div>
        )}
        {row.createdAt !== undefined && row.createdAt > 0 && (
          <span
            className={`flex shrink-0 items-center gap-1 font-mono text-[10px] tabular-nums ${
              isFresh ? "text-emerald-400" : "text-[#78716C]"
            }`}
          >
            <Sprout className="h-3 w-3" aria-hidden />
            {timeAgo(row.createdAt)}
          </span>
        )}
      </div>
    </article>
  );
}
