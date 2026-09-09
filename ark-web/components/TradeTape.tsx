import Link from "next/link";

import {formatCompactUsd, formatTokenPrice} from "@/lib/arc";
import type {BoardEntry} from "@/lib/board";
import {
  RECENT_MAX,
  tradeAgeLabel,
  venueKey,
  type LastTrades,
  type TapeTrade,
} from "@/lib/lastTrade";
import {priceWadFromLegs} from "@/lib/trades";
import {TokenAvatar} from "@/components/TokenAvatar";

/**
 * THE LIVE TRADE TAPE: every buy and sell across the pad, newest first.
 *
 * SERVER-RENDERED, AND IT COSTS NOTHING. `/` already reads every swap on every
 * pool - `readLastTrades` issues at most two `eth_getLogs` for the whole board,
 * one per venue, and one in the ordinary case - and it used to keep one row per
 * pool and throw the rest away. This renders the rest. No route, no client fetch,
 * no poll: `components/LiveRefresh.tsx` already calls `router.refresh()` on a
 * 20-second visibility-guarded timer and anything server-rendered on `/` rides
 * it. Adding an endpoint here would have bought a second copy of an answer the
 * page already holds.
 *
 * 🔴 WHAT THIS STRIP IS NOT ALLOWED TO SAY, and there are two:
 *
 *   - THE WINDOW IS NOT THE BOARD'S TWO HOURS. `lookbackLabel` is a promise
 *     about ONE pool: the walk looked back that far for each. The tape is a
 *     claim about the pad as a whole, and it holds only over blocks where EVERY
 *     pool was asked - which is the newest page, because the walk drops a pool
 *     from the request the moment that pool answers. `recentSpanLabel` is that
 *     shorter, true span and it is the only one printed here. See `orderTape` in
 *     lib/lastTrade.ts.
 *
 *   - AN EMPTY STRIP IS THREE FACTS, NOT ONE, and this repo does not let them
 *     render alike. See {Note} below. `app/token/[address]/TradesTable.tsx` is
 *     the same discipline at full size.
 *
 * NO TRADER COLUMN, DELIBERATELY. The account is one `eth_getTransactionByHash`
 * per distinct hash, sequential because Infura refuses JSON-RPC batches, and
 * that is a per-trade round trip on the site's front door to answer a question
 * the log cannot. `lib/trades.ts` does it on the token page, where the reader
 * asked for a table; `Trade.accountSource` already carries "unknown" as an
 * honest state, so adding it here later means `attachAccounts` over the tape's
 * hashes and nothing else. It would also need `transactionHash` retained through
 * `decodePage`, which this change did not need and did not add.
 */

/// One tape row's token, resolved from the board it was read against.
///
/// The walk keys trades by VENUE - a pool address on the older line, a pool id
/// on the hooked one - because a v4 launch has no pool contract to name. So the
/// join back to a symbol is `venueKey`, the same function the walk used, rather
/// than an address comparison that would silently miss every hooked launch.
type Venues = Map<string, BoardEntry>;

function venuesOf(entries: BoardEntry[]): Venues {
  const m: Venues = new Map();
  for (const e of entries) m.set(venueKey(e), e);
  return m;
}

/// The size in the token's own units, for the row's title.
///
/// Not shown in the strip itself, which has room for the dollar figure and not
/// for both. It is in the title because the two legs are what a reader checks a
/// price against, and the row already holds them.
function tokenSize(raw: bigint, decimals: number): string {
  const whole = Number(raw) / 10 ** decimals;
  if (!Number.isFinite(whole)) return "?";
  return whole.toLocaleString("en-US", {maximumFractionDigits: 2});
}

/// The arrow, at the size the strip runs at.
///
/// DRAWN, not a character. The obvious glyphs are the wrong shape here: an emoji
/// arrow paints in its own colour and ignores `text-gain`, and the plain
/// arithmetic ones sit on the text baseline rather than centred on the cap
/// height. `aria-hidden` because the word beside it says the same thing.
function Arrow({up}: {up: boolean}) {
  return (
    <svg
      viewBox="0 0 10 10"
      width="8"
      height="8"
      aria-hidden="true"
      className="shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {up ? <path d="M5 8.5V1.5M1.8 4.7 5 1.5l3.2 3.2" /> : <path d="M5 1.5v7M1.8 5.3 5 8.5l3.2-3.2" />}
    </svg>
  );
}

function Row({
  trade,
  token,
  at,
}: {
  trade: TapeTrade;
  token: BoardEntry;
  at: {nowSec: number; nowBlock: number};
}) {
  const buy = trade.side === "buy";
  const price = priceWadFromLegs(trade.usdc6, trade.token18, token.decimals);
  return (
    <li className="shrink-0 border-l border-line first:border-l-0">
      <Link
        href={`/token/${token.address}`}
        // The two legs and the price this row executed at. Priced from the legs
        // rather than from the log's `sqrtPriceX96`, which is the pool's price
        // AFTER the swap and would not multiply out against the figures beside
        // it - see `priceWadFromLegs`.
        title={`${tokenSize(trade.token18, token.decimals)} ${token.symbol} at ${formatTokenPrice(
          price.toString()
        )}`}
        className="flex h-full items-center gap-2 whitespace-nowrap px-3 py-1.5 transition-colors hover:bg-[color-mix(in_srgb,var(--surface-2)_60%,transparent)] focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold-hi"
      >
        {/* 🔴 THE WORD CARRIES THE DIRECTION, THE COLOUR ONLY AGREES WITH IT.
            WCAG SC 1.4.1 at Level A: a reader who cannot separate the gain and
            loss hues must still be able to tell a buy from a sell, so the arrow
            and the word are both here and either alone would do. */}
        <span
          className={`flex items-center gap-1 text-[11px] font-medium uppercase tracking-[0.06em] ${
            buy ? "text-gain" : "text-loss"
          }`}
        >
          <Arrow up={buy} />
          {trade.side}
        </span>
        <TokenAvatar src={token.logo} symbol={token.symbol} size={16} address={token.address} />
        <span className="max-w-[88px] truncate text-[12px] text-bone">{token.symbol}</span>
        <span className="text-[12px] tabular-nums text-cream">{formatCompactUsd(trade.usdc6)}</span>
        <span className="text-[11px] tabular-nums text-muted">{tradeAgeLabel(trade, at)}</span>
      </Link>
    </li>
  );
}

/// 🔴 THE THREE EMPTY STATES, WHICH MUST NOT RENDER ALIKE.
///
/// An empty strip is not one fact:
///
///   nothing traded    we read the span and it holds no trades. The only one of
///                     the three that supports an absence, and even then it is
///                     about the SPAN, not about the pad's history.
///   unread            the walk failed. We have no reading at all, and saying
///                     "no trades" here would tell the reader something false
///                     about the pad instead of something true about us.
///   no launches       there was nothing to ask about: an empty board, or a
///                     board we could not read. Worded so it claims neither.
///
/// The middle one is the one that is easy to collapse into the first, and doing
/// so is how a broken endpoint comes to look like a quiet market.
function Note({kind, span}: {kind: "empty" | "unread" | "nothing"; span?: string}) {
  if (kind === "unread") {
    return (
      <p className="flex items-center px-3 text-[12px] text-loss">
        Trades unread.{" "}
        <span className="pl-1 text-muted">We did not manage to look.</span>
      </p>
    );
  }
  if (kind === "nothing") {
    return <p className="flex items-center px-3 text-[12px] text-muted">No launches read</p>;
  }
  return (
    <p className="flex items-center px-3 text-[12px] text-muted">No trades in the last {span}</p>
  );
}

export function TradeTape({
  entries,
  trades,
  limit = 20,
}: {
  /// The same board rows the walk was given. They supply the symbol, the logo
  /// and the decimals; an empty array is also how "there was nothing to read"
  /// reaches this component, because `app/page.tsx` does not call the walk
  /// without launches.
  entries: BoardEntry[];
  /// 🔴 NULL MEANS THE WALK FAILED. It does not mean there were no trades, and
  /// the difference is the whole of {Note}.
  trades: LastTrades | null;
  /// Rows shown, capped by what the walk carries. Never more than `RECENT_MAX`,
  /// because past that the answer is simply not in hand.
  limit?: number;
}) {
  const venues = venuesOf(entries);
  // A row whose venue is not on the board is DROPPED rather than rendered
  // without a name. It should be unreachable - the walk only ever asks about
  // these same entries - which is exactly why it is a drop and not a fallback:
  // a row that got here another way is a row we cannot describe.
  const rows = (trades?.recent ?? [])
    .slice(0, Math.min(limit, RECENT_MAX))
    .map((t) => ({t, token: venues.get(t.venue)}))
    .filter((r): r is {t: TapeTrade; token: BoardEntry} => r.token !== undefined);

  return (
    /* NO `aria-live`. The strip is replaced every 20 seconds by the page's own
       refresh, and announcing each new tape would talk over everything else on
       the page continuously. A labelled region a reader can navigate to is the
       right shape for a ticker; an interruption is not.

       NO MOTION EITHER, and that is a decision rather than an omission. A tape
       has no changed cell to flash: rows arrive and ages tick. Animating arrival
       would move the whole row, which is the one thing the brief rules out, and
       `tailwind.config.ts` extends only colours, fonts and one radius, so there
       is no keyframe to reach for without touching a file this change does not
       own. The hover is a colour transition, not movement. */
    <section aria-label="Recent trades across the pad" className="border-y border-line bg-nav">
      {/* A FIXED HEIGHT, so the four states below do not shift the page under
          the reader. The strip is replaced every 20 seconds and the notes are a
          line of text where the rows are a line of text plus a 16px disc; left
          to content the band would step by a pixel or two whenever the pad went
          quiet, which is a jitter on everything below it. */}
      <div className="mx-auto flex h-[34px] max-w-[1180px] items-stretch px-4 sm:px-10">
        {/* THE WINDOW TRAVELS WITH THE DATA AND IS PINNED, not parked at the far
            end where a scrolled strip hides it. A tape without its span is a
            claim about "recently" that nothing supports. */}
        <div className="flex shrink-0 items-center gap-2 border-r border-line pr-3">
          <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
            Trades
          </span>
          {/* `text-muted`, NOT `text-hint`. Hint is the palette's placeholder
              step and the dimmest thing on the page; this is the sentence that
              stops the strip claiming more than it looked at, so it is read at
              the same weight as the label it qualifies. */}
          {trades !== null && entries.length > 0 && (
            <span className="text-[11px] text-muted">last {trades.recentSpanLabel}</span>
          )}
        </div>

        {/* The strip scrolls INSIDE its own box. The page body must never scroll
            sideways, and a tape is as wide as the pad is busy. */}
        <div className="flex min-w-0 flex-1 items-stretch overflow-x-auto">
          {entries.length === 0 ? (
            <Note kind="nothing" />
          ) : trades === null ? (
            <Note kind="unread" />
          ) : rows.length === 0 ? (
            <Note kind="empty" span={trades.recentSpanLabel} />
          ) : (
            <ol className="flex items-stretch">
              {rows.map(({t, token}) => (
                // Keyed by the venue, the block and the row's position in its
                // pool's own page, which together are one log. There is no hash
                // on a decoded swap to key by, and keying on the array index
                // alone would shift every row under the reader as trades arrive.
                <Row
                  key={`${t.venue}:${t.block}:${t.seq}`}
                  trade={t}
                  token={token}
                  at={{nowSec: trades.nowSec, nowBlock: trades.nowBlock}}
                />
              ))}
            </ol>
          )}
        </div>
      </div>
    </section>
  );
}
