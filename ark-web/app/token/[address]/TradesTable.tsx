import {formatUsd, formatTokenPrice} from "@/lib/arc";
import type {Trade, TradeScan} from "@/lib/trades";

/**
 * THE RECENT-TRADES TABLE.
 *
 * Server-rendered, like the chart and for the same reason: the rows come from a
 * multi-page `eth_getLogs` walk decoded with the pool's orientation and
 * decimals, none of which the browser has or should be sent.
 *
 * 🔴 WHAT THIS TABLE IS NOT ALLOWED TO SAY. Two of its six columns are places
 * where a plausible-looking cell would be a lie, and both are load-bearing:
 *
 *   - The account is the EOA that SUBMITTED the transaction. It is never a
 *     router - `tx.from` is an EOA by construction - but it is also not always
 *     the person who chose to trade. 10.4% of live rows are protocol machinery,
 *     where the transaction went through the token or the launch's own splitter
 *     and the submitter is a keeper cranking a tax swap-back. Printing "Trader"
 *     over that is the same error as printing the router, one step removed, so
 *     the header says ACCOUNT and {TraderCell} renders the three cases apart.
 *
 *   - An empty table means one of two entirely different things, and this repo
 *     is strict that they must never render alike: nothing has traded here, or
 *     we did not manage to look. `TradeScan` carries the distinction and
 *     {TradesTable} refuses to guess.
 */

/// Compact, because a token leg is routinely nine figures and the column is
/// 80px. Four significant figures is what makes 41.8K and 1.104M read as
/// different sizes at a glance without the eye counting digits.
function compactTokens(raw: bigint, decimals: number): string {
  const whole = Number(raw) / 10 ** decimals;
  if (!Number.isFinite(whole)) return "-";
  if (whole === 0) return "0";
  if (whole >= 1e9) return `${(whole / 1e9).toFixed(2)}B`;
  if (whole >= 1e6) return `${(whole / 1e6).toFixed(2)}M`;
  if (whole >= 1e3) return `${(whole / 1e3).toFixed(1)}K`;
  if (whole >= 1) return whole.toFixed(2);
  return whole.toPrecision(3);
}

/// "17m", not "17m ago". The column head is TIME and every row carries the same
/// suffix, so the word is thirteen repetitions of a fact the header states once.
/// Deliberately not reusing `formatAge` for that reason rather than by oversight.
function compactAge(tsSec: number | null, nowSec: number): string {
  if (tsSec === null) return "-";
  const secs = Math.max(0, nowSec - tsSec);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

function shortAddr(a: string): string {
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}

/// The account cell, and the reason it is a component rather than a string.
///
/// Three renderings for three different facts, none of which may be collapsed:
///
///   SELF     the transaction went through this launch's own token or splitter,
///            so the submitter is protocol machinery - a keeper cranking a tax
///            swap-back - and not somebody who chose to buy. Shown as "tax swap"
///            rather than as an address, because the address is a keeper wallet
///            and naming it invites a reader to treat a crank as a trade. It is
///            10.4% of live rows, measured, not a rare edge.
///   ADDRESS  a submitter we can show. Still the SUBMITTER: an ordinary router
///            swap makes that the trader, an aggregator or smart-contract wallet
///            does not, which is why the header is ACCOUNT.
///   DASH     no reading. Not "no account" - the transaction lookup did not
///            answer - and an em-dash is the only honest glyph for that.
function TraderCell({t}: {t: Trade}) {
  if (t.viaKind === "self") {
    // The address is REAL and is deliberately not shown. It is a keeper wallet,
    // and printing it in the same column as a trader's, differing only by a
    // label, invites exactly the reading the label is there to prevent - the
    // eye takes the address and skips the qualifier. What the row IS goes in
    // the cell; who cranked it goes in the title for anyone who wants it.
    return (
      <span
        className="italic text-hint"
        title={t.account ? `Cranked by ${t.account}` : "Cranked by an unread account"}
      >
        tax swap
      </span>
    );
  }
  if (t.account === null) {
    return (
      <span className="text-hint" title="This row's submitter could not be read">
        —
      </span>
    );
  }
  return <span className="tabular-nums">{shortAddr(t.account)}</span>;
}

const HEAD =
  "px-4 py-2.5 text-[11px] font-medium uppercase tracking-[0.08em] text-muted first:pl-6 last:pr-6";
const CELL = "px-4 py-2.5 text-[13px] first:pl-6 last:pr-6";

export function TradesTable({
  scan,
  symbol,
  decimals,
  nowSec,
}: {
  /// Null means the walk FAILED. It does not mean there were no trades, and the
  /// difference is the whole of {Unread} below.
  scan: TradeScan | null;
  symbol: string;
  decimals: number;
  nowSec: number;
}) {
  if (scan === null) return <Unread symbol={symbol} />;
  if (scan.trades.length === 0) return <Empty symbol={symbol} scan={scan} />;

  return (
    <>
      {/* 🔴 A TABLE-LEVEL BANNER, NOT A PER-CELL MARK. A sign violation means
          the decode disagreed with itself about which way a leg pointed, and
          that discredits the whole read rather than one row - the row it was
          detected on is not necessarily the row that is wrong. */}
      {(scan.signViolations > 0 || scan.unidentified > 0) && (
        <p className="border-b border-line bg-nav px-6 py-3 text-[12px] leading-relaxed text-loss">
          Some of these trades decoded inconsistently, so treat the whole table as
          suspect rather than any one row. A bad decode is not confined to the rows
          it was noticed on.
        </p>
      )}
      {scan.accountsIncomplete && (
        <p className="border-b border-line bg-nav px-6 py-3 text-[12px] leading-relaxed text-muted">
          Some accounts could not be read. Where one is missing the row shows a
          dash, which means we did not get an answer — not that there was nobody.
        </p>
      )}

      {/* The only horizontal scroll on this page, and it is INSIDE the panel:
          the page body itself must never scroll sideways. */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-line bg-[var(--surface-2)]">
              <th scope="col" className={HEAD}>Time</th>
              <th scope="col" className={HEAD}>Type</th>
              <th scope="col" className={`${HEAD} text-right`}>USDC</th>
              {/* The live ticker, not the word TOKEN: the column holds this
                  launch's units and naming them is what stops a reader reading
                  the USDC column twice. Capped, because a symbol is creator
                  input and an eleven-character one would push PRICE off. */}
              <th scope="col" className={`${HEAD} text-right`}>
                <span className="inline-block max-w-[80px] truncate align-bottom">{symbol}</span>
              </th>
              <th scope="col" className={`${HEAD} hidden text-right md:table-cell`}>Price</th>
              <th scope="col" className={`${HEAD} hidden text-right sm:table-cell`}>Account</th>
            </tr>
          </thead>
          <tbody>
            {scan.trades.map((t) => (
              <tr
                key={`${t.txHash}:${t.logIndex}`}
                className="border-b border-line/60 last:border-0 hover:bg-[color-mix(in_srgb,var(--surface-2)_60%,transparent)]"
              >
                <td className={`${CELL} whitespace-nowrap text-muted`}>
                  {compactAge(t.tsSec, nowSec)}
                </td>
                <td className={`${CELL} whitespace-nowrap`}>
                  <span
                    className={`text-[11px] font-medium uppercase tracking-[0.06em] ${
                      t.side === "buy" ? "text-gain" : "text-loss"
                    }`}
                  >
                    {t.side}
                  </span>
                </td>
                {/* The brightest cell in the row. It is the answer to the
                    question the reader opened this table with. */}
                <td className={`${CELL} whitespace-nowrap text-right tabular-nums text-cream`}>
                  {formatUsd(t.usdc6)}
                </td>
                <td className={`${CELL} whitespace-nowrap text-right tabular-nums text-bone`}>
                  {compactTokens(t.token18, decimals)}
                </td>
                <td
                  className={`${CELL} hidden whitespace-nowrap text-right tabular-nums text-bone md:table-cell`}
                >
                  {formatTokenPrice(t.priceWad.toString())}
                </td>
                <td
                  className={`${CELL} hidden whitespace-nowrap text-right text-muted sm:table-cell`}
                >
                  <TraderCell t={t} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/// 🔴 "NOTHING TRADED" IS A CLAIM, AND THERE ARE THREE STATES HERE, NOT TWO.
///
/// An empty list is not one fact. It is three, and this repo's rule is that
/// "there is none" and "we did not manage to look" must never render alike -
/// which is easy to honour at the two ends and easy to miss in the middle:
///
///   trades []  spanExhausted TRUE   we walked the span and it is empty. The
///                                   only one of the three that supports a
///                                   "nothing traded" sentence, and even then it
///                                   is about the SPAN, not the token's history.
///   trades []  spanExhausted FALSE   the walk hit its 8s budget before it
///                                   finished. We looked, we did not get to the
///                                   end, and we found nothing in the part we
///                                   reached. Reachable through `BUDGET_MS` in
///                                   lib/trades.ts rather than through the page
///                                   limit, so it does not need a quiet token to
///                                   appear - a slow endpoint is enough.
///   scan null                        we could not read at all. See {Unread}.
///
/// The middle one sits genuinely between its neighbours and collapsing it into
/// either is a false statement: into the first it claims an absence it did not
/// establish, into the third it claims a failure that did not happen.
///
/// THE SPAN IS PRINTED FROM `spanLabel`, NOT DERIVED HERE. The walk knows how
/// many pages it needed; a caller re-deriving hours from a block delta drifts
/// from it the moment either changes, and this sentence is the one place the
/// number is load-bearing.
function Empty({symbol, scan}: {symbol: string; scan: TradeScan}) {
  if (!scan.spanExhausted) {
    return (
      <div className="px-6 py-10 text-center">
        <p className="text-[13px] text-bone">Trades not fully read</p>
        <p className="mx-auto mt-1.5 max-w-[46ch] text-[12px] leading-relaxed text-muted">
          We did not finish reading {symbol}&apos;s trades, and found none in the part
          we scanned.
        </p>
      </div>
    );
  }

  return (
    <div className="px-6 py-10 text-center">
      <p className="text-[13px] text-bone">No trades yet</p>
      <p className="mx-auto mt-1.5 max-w-[46ch] text-[12px] leading-relaxed text-muted">
        Nothing has traded {symbol} in the last {scan.spanLabel}.
      </p>
    </div>
  );
}

/// The other empty state, and it must not look like the one above. A failed walk
/// that renders as "no trades" tells the reader something false about the token
/// instead of something true about us.
function Unread({symbol}: {symbol: string}) {
  return (
    <div className="px-6 py-10 text-center">
      <p className="text-[13px] text-loss">Trades unread</p>
      <p className="mx-auto mt-1.5 max-w-[46ch] text-[12px] leading-relaxed text-muted">
        We could not read {symbol}&apos;s trades just now. Nothing here says there are
        none — we did not manage to look.
      </p>
    </div>
  );
}
