"use client";

import Link from "next/link";
import { formatUsd, shortAddress, timeAgo } from "@/lib/format";
import { useQuoteUsdPrice } from "@/lib/price";
import { DEFAULT_ANALYTICS_CHAIN_ID, tokenHref } from "@/lib/robinhoodPublicClient";
import { ProfileAvatar } from "@/components/ProfileAvatar";
import { TokenAvatar } from "@/components/TokenAvatar";
import type { TokenRow } from "@/components/TokenCard";

/**
 * The launches list, as a table.
 *
 * It was a five-across grid of image-led cards, inherited from pump.fun along
 * with the rest of the old layout. A teardown of eight comparable products
 * settled it: every one whose job is to help you PICK uses a table. Uniswap
 * Launches, Uniswap Explore, Zora, Virtuals, DEX Screener and Axiom are all
 * tables. pump.fun is the only card grid, and even pump.fun ships a table
 * toggle. Zora is the telling one: a light, minimal, design-led product with
 * better artwork than any launchpad, and it still ranks that artwork in a table.
 *
 * Two reasons it is right here specifically, beyond the precedent.
 *
 * Judging whether a coin is a rug needs MORE fields per token, not fewer, and a
 * card physically cannot hold them: the old card carried five, two of which
 * (a truncated contract address and the creator's raw address) help nobody
 * decide anything. And a `grid-cols-5` holding two to forty items renders as
 * mostly whitespace, which was a real part of why the page read as empty. A
 * table with three rows reads as a table with three rows, which is honest.
 *
 * The artwork is not thrown away. It keeps its full size in the curated rail
 * above; here it is 32px in every row, and forty small images running down the
 * left edge give the page more texture than any single hero picture.
 *
 * Columns are the ones the data actually has. The research recommended a
 * liquidity column and a signed 24h change; TokenRow carries neither, and a
 * column of dashes is worse than no column.
 */

const TH = "px-3 py-2.5 text-micro font-medium uppercase text-[#41464C]";
const TD = "px-3 align-middle";

function ModeChip({ row }: { row: TokenRow }) {
  // One label per launch, in priority order, and NOTHING for an ordinary one.
  //
  // Most rows being blank is the point, not a gap. DESIGN.md's first principle
  // is that silence is the default state and only the exception is marked, so a
  // mostly empty column in which the one unusual launch stands out is that rule
  // applied to a list. Labelling every standard coin "Direct" would spend the
  // column's entire signal saying "normal" forty times over.
  //
  // It is also the only place the fee modes become legible. They used to be 9px
  // badges floating on user-supplied artwork, which is the least readable
  // surface on the page.
  const mode = row.bonded
    ? "Migrated"
    : row.poor || row.cashback
      ? "Give to the Poor"
      : row.rewards
        ? "Rewards holders"
        : null;
  if (!mode) return null;
  return (
    <span className="whitespace-nowrap rounded border border-[#D5E0E7] bg-[#FFFFFF] px-1.5 py-0.5 text-[11px] text-[#41464C]">
      {mode}
    </span>
  );
}

function Progress({ row }: { row: TokenRow }) {
  if (row.bonded) return <span className="text-[13px] text-[#2F578C]">Migrated</span>;
  if (!row.curve || row.curveProgressBps === undefined)
    return <span className="text-[13px] text-[#908290]">-</span>;
  const pct = Math.min(100, Number(row.curveProgressBps) / 100);
  return (
    <span className="flex items-center gap-2">
      {/* Gold as a FILL, which is the only thing gold may be: at 2.18:1 on white
          it can never carry the number beside it, so that stays ink. */}
      <span className="h-1 w-16 shrink-0 rounded-full bg-[#D5E0E7]" aria-hidden>
        <span className="block h-full rounded-full bg-[#E9A13F]" style={{ width: `${pct}%` }} />
      </span>
      <span className="text-[13px] tabular-nums text-[#1B3158]">{pct.toFixed(0)}%</span>
    </span>
  );
}

function Row({ row, ancient }: { row: TokenRow; ancient: boolean }) {
  const chainId = row.chainId ?? DEFAULT_ANALYTICS_CHAIN_ID;
  const { usd: quoteUsd } = useQuoteUsdPrice(chainId);
  const mcapUsd = row.ancient
    ? (row.marketCapUsd ?? 0)
    : quoteUsd !== null && row.marketCapEth != null && row.marketCapEth > 0
      ? row.marketCapEth * quoteUsd
      : 0;
  const vol = row.volume24Usd && row.volume24Usd > 0 ? formatUsd(row.volume24Usd) : "-";
  // Volume is only real for the Ancients, which are priced by GeckoTerminal.
  // For pad launches GT indexes almost no pool, so a volume column there would
  // be a dash on nearly every row. lastBuyAt is live: it comes from the Swap
  // watch this page already runs across every pool, and the feed already sorts
  // by it. It is also the field most likely to make the list feel alive.
  // UNIT TRAP: timeAgo takes SECONDS, and the two timestamps on a row are in
  // different units. createdAt is unix seconds (a block timestamp), lastBuyAt is
  // unix MILLISECONDS (Date.now() from the live Swap watch). Feeding it ms makes
  // the value look far in the future, and timeAgo clamps a negative diff to 0, so
  // every row renders "just now" and nothing errors.
  const lastBuy = row.lastBuyAt ? timeAgo(Math.floor(row.lastBuyAt / 1000)) : "-";

  return (
    // `relative` on the row is what lets the single anchor below stretch across
    // every cell: one link, so the row is one tab stop and one thing a screen
    // reader announces, but the whole row is the hit area.
    <tr className="group relative h-16 border-b border-[#D5E0E7] transition-colors hover:bg-[#F4F6F8]">
      <td className={`${TD} py-2`}>
        <span className="flex items-center gap-3">
          <TokenAvatar address={row.address} symbol={row.symbol} imageURI={row.imageURI} />
          <span className="flex min-w-0 flex-col leading-tight">
            <Link
              href={tokenHref(row.address, chainId)}
              className="truncate text-[15px] font-medium text-[#1B3158] after:absolute after:inset-0 group-hover:text-[#2F578C]"
            >
              {row.name}
            </Link>
            <span className="truncate text-[12px] text-[#41464C]">${row.symbol}</span>
            {/* Below md the mode and progress columns are dropped, so the two
                facts they carry ride here instead. Collapsing a row to two lines
                keeps three times the rows per screen that cards would. */}
            <span className="mt-0.5 flex items-center gap-2 md:hidden">
              <ModeChip row={row} />
            </span>
          </span>
        </span>
      </td>
      <td className={`${TD} hidden md:table-cell`}>
        <ModeChip row={row} />
      </td>
      <td className={`${TD} text-right text-[15px] tabular-nums text-[#1B3158]`}>
        {mcapUsd > 0 ? formatUsd(mcapUsd) : "-"}
      </td>
      <td className={`${TD} hidden text-right text-[15px] tabular-nums text-[#41464C] lg:table-cell`}>
        {ancient ? vol : lastBuy}
      </td>
      {!ancient && (
        <>
          <td className={`${TD} hidden md:table-cell`}>
            <Progress row={row} />
          </td>
          <td className={`${TD} hidden text-right text-[13px] tabular-nums text-[#41464C] sm:table-cell`}>
            {row.createdAt ? timeAgo(row.createdAt) : "-"}
          </td>
          <td className={`${TD} hidden lg:table-cell`}>
            <span className="flex items-center gap-2 text-[13px] text-[#41464C]">
              <ProfileAvatar address={row.creator} avatarUrl={row.creatorAvatar} size="xs" />
              <span className="min-w-0 max-w-[9rem] truncate">
                {row.creatorName ?? <span className="font-mono">{shortAddress(row.creator)}</span>}
              </span>
            </span>
          </td>
        </>
      )}
    </tr>
  );
}

/**
 * `ancient` swaps the column set rather than blanking cells.
 *
 * Ancient tokens are pre-existing Robinhood runners, not launches from this pad,
 * so they have no curve progress, no launch timestamp and no creator here. Left
 * in, those three columns are a dash on every single row, and a column that is
 * always empty is worse than no column: it reads as missing data rather than as
 * data that does not apply. Swapping the columns is the thing a table can do
 * that a card grid cannot, so it may as well do it.
 */
export function TokenTable({ rows, ancient = false }: { rows: TokenRow[]; ancient?: boolean }) {
  return (
    // overflow-x-auto so a narrow viewport scrolls the table rather than the page.
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left">
        <thead>
          {/* A darker 1px rule under the headings is the one place a second rule
              weight earns its keep: it separates labels from data. Everything
              else on the page is #D5E0E7. */}
          <tr className="border-b border-[#1B3158]">
            <th scope="col" className={TH}>
              Coin
            </th>
            <th scope="col" className={`${TH} hidden md:table-cell`}>
              Mode
            </th>
            <th scope="col" className={`${TH} text-right`}>
              Market cap
            </th>
            <th scope="col" className={`${TH} hidden text-right lg:table-cell`}>
              {ancient ? "Volume 24h" : "Last buy"}
            </th>
            {!ancient && (
              <>
                <th scope="col" className={`${TH} hidden md:table-cell`}>
                  Progress
                </th>
                <th scope="col" className={`${TH} hidden text-right sm:table-cell`}>
                  Age
                </th>
                <th scope="col" className={`${TH} hidden lg:table-cell`}>
                  Creator
                </th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <Row
              key={`${row.chainId ?? DEFAULT_ANALYTICS_CHAIN_ID}:${row.address}`}
              row={row}
              ancient={ancient}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}
