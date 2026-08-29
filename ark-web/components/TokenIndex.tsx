"use client";

import {useDeferredValue, useId, useMemo, useState} from "react";
import {formatCompactUsd, formatTokenPrice} from "@/lib/arc";
import {TokenAvatar} from "@/components/TokenAvatar";

/// One row of the Arc-wide token index.
///
/// Every amount crosses the server/client boundary as a decimal STRING, not a
/// bigint: a bigint throws at render in Next, and market caps in 6dp units pass
/// 2^53 at about $9bn, so Number would quietly lose ordering precision on the
/// rows at the top of the page - the only rows anyone looks at.
export type ArcTokenRow = {
  address: string;
  name: string;
  symbol: string;
  marketCapUsdc6: string;
  liquidityUsdc6: string;
  priceUsdc6X18: string;
  /// `pool` is the venue link below; `fee` is only its tooltip. Neither gets a
  /// column, and both also type the index file on the server.
  ///
  /// The fee column was dropped for being very nearly a constant, which is not
  /// the same as the constant it was taken for. Measured against the index of
  /// 2026-08-29: 542 of 544 pools are the 1% tier, two are 0.3%, and those two
  /// sit at ranks 284 and 288 by market cap, so the column spent a full width
  /// to separate a pair of rows nobody scrolls to. Nothing is lost by that. The
  /// tooltip keeps the exact tier for a pointer, and the token's own page
  /// carries it as a stat, one click from every row.
  pool: string;
  fee: number;
  createdBlock: number;
  /// Token metadata, resolved by the indexer from logo() or tokenURI().
  ///
  /// Absent is not a gap to be filled later: only about two thirds of tokens on
  /// Arc expose either selector, so for the rest there is no image and never
  /// will be. Every consumer has to render correctly without them.
  image?: string | null;
  description?: string | null;
  links?: {x?: string; telegram?: string; website?: string};
};

type Sort = "marketCap" | "liquidity" | "price" | "newest";

const SORTS: {id: Sort; label: string}[] = [
  {id: "marketCap", label: "Market cap"},
  {id: "liquidity", label: "Liquidity"},
  {id: "price", label: "Price"},
  {id: "newest", label: "Newest"},
];

/// Rows per page. Around a screen and a half at this row height, so the page
/// break lands past where the eye stops rather than mid-glance.
const PAGE_SIZE = 50;

const cmpBig = (a: string, b: string) => {
  const x = BigInt(a);
  const y = BigInt(b);
  return x < y ? -1 : x > y ? 1 : 0;
};

/// The numbered buttons to draw: first, last, and the current page's
/// neighbours, with a gap marker wherever the run skips.
///
/// This is 11 pages today and the index only grows, and a strip of forty
/// numbered buttons is not a control, it is a wall.
function pageItems(current: number, count: number): (number | "gap")[] {
  const wanted = [1, current - 1, current, current + 1, count]
    .filter((n) => n >= 1 && n <= count)
    .sort((a, b) => a - b)
    .filter((n, i, arr) => i === 0 || n !== arr[i - 1]);

  const out: (number | "gap")[] = [];
  for (const [i, n] of wanted.entries()) {
    if (i > 0 && n - wanted[i - 1] > 1) out.push("gap");
    out.push(n);
  }
  return out;
}

const pageBtn =
  "min-w-[32px] rounded-[4px] border border-line px-2 py-1.5 text-[12px] tabular-nums transition-colors " +
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi";

export function TokenIndex({rows}: {rows: ArcTokenRow[]}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("marketCap");
  const [page, setPage] = useState(1);
  const searchId = useId();
  const sortId = useId();

  // The index runs to thousands of rows and filtering re-sorts all of them, so
  // the input must not wait on that work to echo the keystroke.
  const deferred = useDeferredValue(query);

  const visible = useMemo(() => {
    const q = deferred.trim().toLowerCase();
    const kept = q
      ? rows.filter(
          (r) =>
            r.symbol.toLowerCase().includes(q) ||
            r.name.toLowerCase().includes(q) ||
            r.address.toLowerCase().startsWith(q)
        )
      : rows;
    const by: Record<Sort, (a: ArcTokenRow, b: ArcTokenRow) => number> = {
      marketCap: (a, b) => cmpBig(b.marketCapUsdc6, a.marketCapUsdc6),
      liquidity: (a, b) => cmpBig(b.liquidityUsdc6, a.liquidityUsdc6),
      price: (a, b) => cmpBig(b.priceUsdc6X18, a.priceUsdc6X18),
      // Block height stands in for age. There is no timestamp in the index and
      // Arc runs at a steady ~0.5s per block, so ordering by block IS ordering
      // by age exactly; only the conversion to a wall-clock duration is missing.
      newest: (a, b) => b.createdBlock - a.createdBlock,
    };
    // Tie-break on address so equal rows keep a stable order across re-renders.
    return [...kept].sort((a, b) => by[sort](a, b) || a.address.localeCompare(b.address));
  }, [rows, deferred, sort]);

  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  // Clamp on the way out instead of resetting from an effect. The search box is
  // deferred, so `visible` lags `query` by a render: an effect that noticed the
  // result set had shrunk would fire AFTER a paint of page 6 of a 3-row filter.
  // The handlers below still reset to 1 on their own, because landing back on
  // page 1 is what a reader expects from a new search - the clamp is what makes
  // an out-of-range page impossible to render at all. Never write this back
  // into state; `page` stays the raw intent.
  const current = Math.min(page, pageCount);
  const start = (current - 1) * PAGE_SIZE;
  const pageRows = visible.slice(start, start + PAGE_SIZE);

  return (
    <>
      <div className="mt-8 flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-[12px] text-muted" htmlFor={searchId}>
          <span className="sr-only sm:not-sr-only">Search</span>
          <input
            id={searchId}
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder="Symbol, name, or address"
            className="w-[240px] rounded-[4px] border border-line bg-[#1B1E24] px-3 py-2 text-[13px] text-bone
              placeholder:text-muted/50
              focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
          />
        </label>

        <label className="ml-auto flex items-center gap-2 text-[12px] text-muted" htmlFor={sortId}>
          Sort
          <select
            id={sortId}
            value={sort}
            onChange={(e) => {
              setSort(e.target.value as Sort);
              setPage(1);
            }}
            className="rounded-[4px] border border-line bg-[#1B1E24] px-3 py-2 text-[13px] text-bone
              focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
          >
            {SORTS.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* One live region for both facts. A second one on the pager would
          double-announce on every keystroke. */}
      <p aria-live="polite" className="sr-only">
        {visible.length} {visible.length === 1 ? "token" : "tokens"} shown, page {current} of{" "}
        {pageCount}
      </p>

      {visible.length === 0 ? (
        <p className="mt-10 text-center text-[13px] text-muted">
          Nothing matches “{deferred}”.
        </p>
      ) : (
        // Wide content scrolls inside its own container rather than making the
        // page scroll sideways on a phone.
        <div className="mt-6 overflow-x-auto rounded-[8px] border border-line">
          {/* 720, the same floor this table has always used, and the same six
              columns. It briefly went to 680 on the belief that a column had
              been removed; the venue column is still here, and the token cell
              is about 40px WIDER for the avatar, so lowering the floor was the
              wrong direction. It stays at 720 rather than going to 760 because
              the avatar rides inside the token cell's existing min-w-[300px]
              floor, which is what actually binds when the container narrows. */}
          <table className="w-full min-w-[720px] border-collapse text-[13px]">
            <caption className="sr-only">
              Tokens on Arc with a Uniswap v3 pool quoted in USDC, sorted by {sort}, page {current}{" "}
              of {pageCount}
            </caption>
            <thead>
              <tr className="border-b border-line bg-[#1B1E24] text-[11px] uppercase tracking-[0.08em] text-muted">
                <th scope="col" className="px-4 py-3 text-right font-medium w-[56px]">#</th>
                <th scope="col" className="px-4 py-3 text-left font-medium">Token</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Price</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Market cap</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Liquidity</th>
                <th scope="col" className="px-4 py-3 text-left font-medium">DEX</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((r, i) => (
                <tr key={r.address} className="border-b border-line/60 last:border-0 hover:bg-[#1B1E24]/60">
                  {/* Rank across the whole sorted list, not within the page. A
                      second page restarting at 1 would make the column
                      meaningless and the sort look broken. */}
                  <td className="px-4 py-3 text-right tabular-nums text-muted/70">{start + i + 1}</td>
                  <td className="px-4 py-3">
                    {/* Internal route, so no target/rel: those would open a new tab on
                        every row click. The explorer link the table used to carry now
                        lives in the detail page header. */}
                    <a
                      href={`/arc-token/${r.address}`}
                      className="group flex items-center gap-3 min-w-[300px] hover:text-gold-hi
                        focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
                    >
                      {/* Roughly a third of tokens on Arc expose neither logo()
                          nor tokenURI(), so the monogram fallback inside
                          TokenAvatar is the steady state for them, not an error
                          path. No wrapper: TokenAvatar's own root carries
                          shrink-0, so flex cannot squash it when a long name
                          competes for the row.

                          `address` is passed because it is what colours the
                          disc, and symbols do not identify anything here: on
                          the 2026-08-29 index, 20 rows call themselves USDC and
                          14 carry no symbol at all, so seeding the tint off the
                          symbol would paint each of those groups one identical
                          disc and hand the impostors a matching set. The
                          `|| "?"` only matches the label beside it; TokenAvatar
                          already falls back to "?" on an empty symbol. */}
                      <TokenAvatar
                        src={r.image ?? null}
                        symbol={r.symbol || "?"}
                        address={r.address}
                        size={28}
                      />
                      <span className="flex min-w-0 items-baseline gap-2">
                        <span className="font-medium text-bone group-hover:text-gold-hi">{r.symbol || "?"}</span>
                        <span className="truncate max-w-[180px] text-[12px] text-muted">{r.name}</span>
                      </span>
                      {/* The address is the only thing on this row that cannot
                          be faked, and without it the table is a symbol-spoofing
                          surface. Twenty rows call themselves USDC, two of them
                          in the visible top ten on the 2026-08-29 index, and by
                          construction NONE of them can be the real one, however
                          many there are on the day you read this: 0x3600 is the
                          quote side of every pool here, so it is never itself
                          an indexed token. A token calling
                          itself USDC with the name "USD Coin" would otherwise be
                          indistinguishable from the chain's own gas token on a
                          page titled "Arc tokens". */}
                      <span className="ml-auto shrink-0 text-[11px] tabular-nums text-muted/45">
                        {r.address.slice(0, 6)}...{r.address.slice(-4)}
                      </span>
                    </a>
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{formatTokenPrice(r.priceUsdc6X18)}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-bone">
                    {formatCompactUsd(BigInt(r.marketCapUsdc6))}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-muted">
                    {formatCompactUsd(BigInt(r.liquidityUsdc6))}
                  </td>
                    {/* Venue. Yes, every row reads "Uniswap v3", and a reviewer
                        removed this column on exactly that ground: the same
                        objection that killed the fee column, stated once above
                        the table rather than 543 times inside it. That argument
                        is good, and it loses to two things.

                        It was asked for, explicitly. And unlike fee, the value
                        here is a fact somebody had to go and establish: sampling
                        pool creations across Arc's whole history turns up exactly
                        ONE v3 factory, and the two v2-style factories that exist
                        hold 12 USDC pairs worth about $2,700 between them, nearly
                        all test tokens. "Uniswap v3" is not a placeholder for a
                        column we have not finished. It is the finding.

                        The cell also carries the pool link, which is what keeps
                        it from being the dead weight fee was: fee told you
                        nothing and went nowhere. */}
                    <td className="px-4 py-3">
                      <a
                        href={`https://arc-scan.org/address/${r.pool}`}
                        target="_blank"
                        rel="noreferrer noopener"
                        title={`Uniswap v3 pool ${r.pool}, ${(r.fee / 10_000).toFixed(r.fee % 10_000 === 0 ? 0 : 2)}% fee`}
                        className="whitespace-nowrap text-[12px] text-muted hover:text-gold-hi
                          focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
                      >
                        Uniswap v3
                      </a>
                    </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {visible.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-3">
          {/* The true total is stated, never implied by the last page number.
              A pager over a silently truncated list is the worst of both: "page
              6 of 6" reads as the end of the chain when it is the end of a cap. */}
          <p className="text-[12px] text-muted/70">
            {rows.length.toLocaleString("en-US")} tokens
            {visible.length !== rows.length
              ? `, ${visible.length.toLocaleString("en-US")} matching`
              : ""}
            {" · "}showing {(start + 1).toLocaleString("en-US")}-
            {(start + pageRows.length).toLocaleString("en-US")}
          </p>

          {/* No scroll-to-top on a page change. Every page but the last is the
              same 50 rows tall, so the pager stays put under the pointer, and
              yanking the viewport up would carry the focused Prev/Next button
              off screen - the one thing a keyboard reader cannot afford. */}
          {pageCount > 1 && (
            <nav aria-label="Pagination" className="ml-auto flex items-center gap-1">
              <button
                type="button"
                onClick={() => setPage(current - 1)}
                disabled={current === 1}
                aria-label="Previous page"
                // Disabled rather than hidden: the buttons keep their positions
                // on the first and last page, so the one you are aiming at does
                // not move out from under the cursor.
                className={`${pageBtn} text-muted hover:border-gold-lo hover:text-bone
                  disabled:cursor-default disabled:opacity-35 disabled:hover:border-line disabled:hover:text-muted`}
              >
                Prev
              </button>

              {pageItems(current, pageCount).map((it, i) =>
                it === "gap" ? (
                  <span key={`gap-${i}`} aria-hidden className="px-1 text-[12px] text-muted/40">
                    ...
                  </span>
                ) : (
                  <button
                    key={it}
                    type="button"
                    onClick={() => setPage(it)}
                    aria-label={`Page ${it}`}
                    aria-current={it === current ? "page" : undefined}
                    className={
                      it === current
                        ? `${pageBtn} border-gold-lo bg-gold text-gold-on`
                        : `${pageBtn} text-muted hover:border-gold-lo hover:text-bone`
                    }
                  >
                    {it}
                  </button>
                )
              )}

              <button
                type="button"
                onClick={() => setPage(current + 1)}
                disabled={current === pageCount}
                aria-label="Next page"
                className={`${pageBtn} text-muted hover:border-gold-lo hover:text-bone
                  disabled:cursor-default disabled:opacity-35 disabled:hover:border-line disabled:hover:text-muted`}
              >
                Next
              </button>
            </nav>
          )}
        </div>
      )}
    </>
  );
}
