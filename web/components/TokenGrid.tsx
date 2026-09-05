"use client";

import Link from "next/link";
import { formatUsd, shortAddress, timeAgo } from "@/lib/format";
import { useQuoteUsdPrice } from "@/lib/price";
import { DEFAULT_ANALYTICS_CHAIN_ID, tokenHref } from "@/lib/robinhoodPublicClient";
import { ProfileAvatar } from "@/components/ProfileAvatar";
import { TokenAvatar } from "@/components/TokenAvatar";
import type { TokenRow } from "@/components/TokenCard";

/**
 * The launches grid.
 *
 * These are cards because the artwork is a real part of what a buyer reacts to
 * on a memecoin, and a 48px thumbnail in a table row throws that away. What the
 * cards keep from the table pass are the things that were actually wrong with
 * the original tiles, rather than the tile format itself:
 *
 *  - The launch MODE is a chip in the card body, not a 9px badge floating on
 *    user-supplied art, which is the least readable surface on the page. It is
 *    also blank for an ordinary launch: DESIGN.md's opening principle is that
 *    silence is the default state and only the exception is marked, so a card
 *    with no chip is a normal coin, and the eye goes to the ones that have one.
 *  - Market cap and age are aligned to a consistent position on every card, so
 *    the eye can still run down a column and compare, which is the one thing a
 *    grid is normally worse at than a table.
 *  - Bonding progress is a real bar rather than a number buried in a caption.
 *  - Flat. A 1px rule and a 4px radius, no shadow and no hover lift, because
 *    depth-by-motion is the same idea DESIGN.md 3 forbids and in a grid it makes
 *    the whole page twitch as the pointer crosses it.
 */

function ModeChip({ row }: { row: TokenRow }) {
  const mode = row.bonded
    ? "Migrated"
    : row.poor || row.cashback
      ? "Give to the Poor"
      : row.rewards
        ? "Rewards holders"
        : null;
  if (!mode) return null;
  return (
    <span className="whitespace-nowrap rounded border border-[#D5E0E7] bg-[#F4F6F8] px-1.5 py-0.5 text-[11px] text-[#41464C]">
      {mode}
    </span>
  );
}

function Card({ row }: { row: TokenRow }) {
  const chainId = row.chainId ?? DEFAULT_ANALYTICS_CHAIN_ID;
  const { usd: quoteUsd } = useQuoteUsdPrice(chainId);
  const mcapUsd = row.ancient
    ? (row.marketCapUsd ?? 0)
    : quoteUsd !== null && row.marketCapEth != null && row.marketCapEth > 0
      ? row.marketCapEth * quoteUsd
      : 0;

  // timeAgo takes SECONDS. createdAt is a block timestamp in seconds; lastBuyAt
  // is Date.now() milliseconds from the live Swap watch. Mixing them up does not
  // throw, it silently renders "just now" on every card, because timeAgo clamps
  // a negative difference to zero.
  const age = row.createdAt ? timeAgo(row.createdAt) : null;

  const pct =
    !row.bonded && row.curve && row.curveProgressBps !== undefined
      ? Math.min(100, Number(row.curveProgressBps) / 100)
      : null;

  return (
    <Link
      href={tokenHref(row.address, chainId)}
      className="group flex flex-col overflow-hidden rounded border border-[#D5E0E7] bg-[#FFFFFF] transition-colors hover:border-[#2F578C]"
    >
      {/* The art, full bleed and square. This is the whole reason these are
          cards, so it gets the space rather than a thumbnail's worth of it. */}
      <div className="relative aspect-square w-full bg-[#F4F6F8]">
        <TokenAvatar address={row.address} symbol={row.symbol} imageURI={row.imageURI} fill />
      </div>

      <div className="flex flex-1 flex-col gap-2.5 p-3">
        <div className="min-w-0">
          <h3 className="truncate text-[15px] font-medium text-[#1B3158] group-hover:text-[#2F578C]">
            {row.name}
          </h3>
          <p className="truncate text-[12px] text-[#41464C]">${row.symbol}</p>
        </div>

        {/* Wrapped, because the chip is a direct child of a flex column and
            would otherwise stretch to the full card width and read as a bar
            rather than a chip. */}
        <div className="flex">
          <ModeChip row={row} />
        </div>

        {/* mt-auto pins the figures to the same height on every card whatever the
            name wraps to, so market cap still reads as a column down the grid. */}
        <div className="mt-auto space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-micro font-medium uppercase text-[#41464C]">Market cap</span>
            <span className="text-[15px] tabular-nums text-[#1B3158]">
              {mcapUsd > 0 ? formatUsd(mcapUsd) : "-"}
            </span>
          </div>

          {row.bonded ? (
            <p className="text-[12px] text-[#2F578C]">Migrated, the pool is locked</p>
          ) : pct !== null ? (
            <div className="flex items-center gap-2">
              {/* Gold as a FILL, the only thing gold may be: at 2.18:1 on white it
                  can never carry the number beside it, so that stays ink. */}
              <span className="h-1 flex-1 rounded-full bg-[#D5E0E7]" aria-hidden>
                <span
                  className="block h-full rounded-full bg-[#E9A13F]"
                  style={{ width: `${pct}%` }}
                />
              </span>
              <span className="text-[12px] tabular-nums text-[#1B3158]">
                {pct.toFixed(0)}%
              </span>
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-2 border-t border-[#D5E0E7] pt-2 text-[12px] text-[#41464C]">
            {row.ancient ? (
              <span className="truncate">
                {row.volume24Usd && row.volume24Usd > 0
                  ? `${formatUsd(row.volume24Usd)} 24h`
                  : " "}
              </span>
            ) : (
              <span className="flex min-w-0 items-center gap-1.5">
                <ProfileAvatar address={row.creator} avatarUrl={row.creatorAvatar} size="xs" />
                <span className="min-w-0 truncate">
                  {row.creatorName ?? (
                    <span className="font-mono">{shortAddress(row.creator)}</span>
                  )}
                </span>
              </span>
            )}
            {age && <span className="shrink-0 tabular-nums">{age}</span>}
          </div>
        </div>
      </div>
    </Link>
  );
}

export function TokenGrid({ rows }: { rows: TokenRow[] }) {
  return (
    // Four across at the widest, not five. Five made every card too narrow to
    // hold a figure and a label on one line, which is what pushed the old cards
    // into stacking everything and reading as mostly whitespace.
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
      {rows.map((row) => (
        <Card key={`${row.chainId ?? DEFAULT_ANALYTICS_CHAIN_ID}:${row.address}`} row={row} />
      ))}
    </div>
  );
}
