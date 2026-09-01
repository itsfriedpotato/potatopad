"use client";

import { Clock } from "lucide-react";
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
  /** The creator's profile name. Falls back to their short address when absent. */
  creatorName?: string;
  /** The creator's avatar (ipfs/data URL). Falls back to a generated tile when absent. */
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
  /** Launched in "Give the Poor Mode", shows the plum-ruled badge. */
  poor?: boolean;
  /** Holder-rewards launch, shows the "Rewards holders" badge (unless it's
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

// Depth is a 1px rule and a panel tint, nothing else (design/DESIGN.md 3). The
// dark card carried a drop shadow, an inset highlight and a gold hover glow; all
// three are manufactured depth, and on white the shadow reads as grime.
// Page white, not the panel tint, for two reasons: the loading CardSkeleton is
// necessarily white (`.skeleton` IS the panel tint, so a panel shell would hide
// its bars), and a card that changed colour the moment the feed landed would
// flash the whole grid. It also gives TokenAvatar's panel-coloured image
// backdrop a plate to read against instead of bleeding into the card.
const cardShell =
  "group card-enter relative flex flex-col overflow-hidden rounded-xl border border-[#D5E0E7] bg-[#FFFFFF] transition-all duration-200 hover:-translate-y-0.5 hover:border-[#2F578C]";

/** A buy observed within this window renders the flash ring. */
const BUY_FLASH_WINDOW_MS = 10_000;

export function TokenCard({
  row,
  /** When true, omit the creator profile link (e.g. already on that profile). */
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
  // Prefer the creator's profile name; fall back to the raw address in mono.
  const creatorLabel = row.creatorName ? (
    row.creatorName
  ) : (
    <span className="font-mono">{shortAddress(row.creator)}</span>
  );
  // A launch under an hour old reads in validator-blue; older ones stay body grey.
  // Arc's palette has no green, so freshness cannot be a green tint (DESIGN.md 1.4).
  const isFresh =
    row.createdAt !== undefined && row.createdAt > 0 && Date.now() / 1000 - row.createdAt < 3600;
  // The creator chip (avatar + name) shared by the linked / unlinked footer branches.
  const creatorChip = (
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
          {/* Chips sit on arbitrary token art, so they need their own opaque
              ground. That used to be a black wash plus a blur; on a light page
              it becomes a near-solid page-white plate with a 1px rule. */}
          <span className="absolute right-2 top-2 rounded border border-[#D5E0E7] bg-[rgba(255,255,255,0.92)] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#1B3158]">
            Ancient
          </span>
        </div>
        <div className="flex flex-1 flex-col justify-between gap-2 p-3">
          <div className="space-y-0.5">
            <h3 className="truncate font-display text-sm font-bold text-[#1B3158]">
              {row.name || row.symbol}
            </h3>
            <div className="text-[11px] font-medium text-[#664C88]">${row.symbol}</div>
          </div>
          {/* Figures, not hashes, so they are sans with tabular numerals rather
              than Space Mono (design/DESIGN.md 2: mono is addresses only). */}
          <div className="space-y-1 text-xs tabular-nums">
            <p className="font-bold text-[#1B3158]">
              {mc} <span className="text-[9px] font-normal text-[#41464C]">MC</span>
            </p>
            <p className="text-[#41464C]">
              {vol} <span className="text-[9px] font-normal text-[#41464C]">VOL</span>
            </p>
          </div>
        </div>
      </Link>
    );
  }

  // ── Pad launch card: sibling token + creator destinations (no nested anchors) ──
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
        className="flex min-h-0 flex-1 flex-col outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#2F578C]"
      >
        <div className="relative">
          <TokenAvatar address={row.address} symbol={row.symbol} imageURI={row.imageURI} fill />
          {/* Badge priority: a Give-the-Poor/cashback launch shows its mode badge
              even after it migrates (the Migrated tab already implies migration);
              only non-poor tokens show the "Migrated" badge. */}
          {migrated && !row.poor && !row.cashback && (
            <span className="absolute left-2 top-2 rounded border border-[#D5E0E7] bg-[rgba(255,255,255,0.92)] px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-[#1B3158]">
              Migrated
            </span>
          )}
          {(row.poor || row.cashback) && (
            <span className="absolute left-2 top-2 rounded border border-[#664C88] bg-[rgba(255,255,255,0.92)] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#664C88]">
              Give to the Poor
            </span>
          )}
          {row.rewards && !row.poor && !row.cashback && (
            <span className="absolute left-2 top-2 rounded border border-[#D5E0E7] bg-[rgba(255,255,255,0.92)] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#664C88]">
              Rewards holders
            </span>
          )}
        </div>
        <div className="flex flex-1 flex-col justify-between gap-2.5 p-3 pb-1">
          <div className="space-y-0.5">
            <h3 className="truncate font-display text-[15px] font-bold leading-tight text-[#1B3158]">
              {row.name}
            </h3>
            <div className="flex items-center gap-1.5">
              <div className="truncate text-[11px] font-medium text-[#664C88]">${row.symbol}</div>
            </div>
          </div>
          <div className="space-y-1">
            <p className="text-sm font-bold tabular-nums text-[#1B3158]">
              {mc} <span className="text-[10px] font-normal text-[#41464C]">MC</span>
            </p>
            {/* Pre-bond curve token: show the bonding progress; otherwise the address. */}
            {onCurve ? (
              <div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#D5E0E7]">
                  <div
                    className="h-full rounded-full bg-[#664C88]"
                    style={{ width: `${Math.max(2, progress)}%` }}
                  />
                </div>
                <div className="mt-1 text-right text-[10px] tabular-nums text-[#41464C]">
                  {progress.toFixed(0)}% to bond
                </div>
              </div>
            ) : (
              <div className="truncate font-mono text-[9px] text-[#41464C]">
                {shortAddress(row.address)}
              </div>
            )}
          </div>
        </div>
      </Link>
      {/* Footer: creator chip (avatar + name) on the left, launch age on the right.
          A sibling link (not nested) opens the creator profile without leaving
          token nav. */}
      <div className="flex items-center justify-between gap-2 border-t border-[#D5E0E7] px-3 py-2">
        {profile ? (
          <Link
            href={profile}
            className="flex min-w-0 items-center gap-1.5 text-[10px] text-[#41464C] transition-colors hover:text-[#2F578C] focus-visible:text-[#2F578C] focus-visible:outline-none"
          >
            {creatorChip}
          </Link>
        ) : (
          <div className="flex min-w-0 items-center gap-1.5 text-[10px] text-[#41464C]">
            {creatorChip}
          </div>
        )}
        {row.createdAt !== undefined && row.createdAt > 0 && (
          <span
            className={`flex shrink-0 items-center gap-1 text-[10px] tabular-nums ${
              isFresh ? "text-[#2F578C]" : "text-[#41464C]"
            }`}
          >
            <Clock className="h-3 w-3" aria-hidden />
            {timeAgo(row.createdAt)}
          </span>
        )}
      </div>
    </article>
  );
}
