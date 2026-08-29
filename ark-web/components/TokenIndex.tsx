"use client";

import {useDeferredValue, useId, useMemo, useState} from "react";
import {formatCompactUsd, formatTokenPrice} from "@/lib/arc";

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
  pool: string;
  fee: number;
  createdBlock: number;
};

type Sort = "marketCap" | "liquidity" | "price" | "newest";

const SORTS: {id: Sort; label: string}[] = [
  {id: "marketCap", label: "Market cap"},
  {id: "liquidity", label: "Liquidity"},
  {id: "price", label: "Price"},
  {id: "newest", label: "Newest"},
];

const cmpBig = (a: string, b: string) => {
  const x = BigInt(a);
  const y = BigInt(b);
  return x < y ? -1 : x > y ? 1 : 0;
};

export function TokenIndex({rows, shown, total}: {rows: ArcTokenRow[]; shown: number; total: number}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("marketCap");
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

  return (
    <>
      <div className="mt-8 flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-[12px] text-muted" htmlFor={searchId}>
          <span className="sr-only sm:not-sr-only">Search</span>
          <input
            id={searchId}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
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
            onChange={(e) => setSort(e.target.value as Sort)}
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

      <p aria-live="polite" className="sr-only">
        {visible.length} {visible.length === 1 ? "token" : "tokens"} shown
      </p>

      {visible.length === 0 ? (
        <p className="mt-10 text-center text-[13px] text-muted">
          Nothing matches “{deferred}”.
        </p>
      ) : (
        // Wide content scrolls inside its own container rather than making the
        // page scroll sideways on a phone.
        <div className="mt-6 overflow-x-auto rounded-[8px] border border-line">
          <table className="w-full min-w-[720px] border-collapse text-[13px]">
            <caption className="sr-only">
              Tokens on Arc with a Uniswap v3 pool quoted in USDC, sorted by {sort}
            </caption>
            <thead>
              <tr className="border-b border-line bg-[#1B1E24] text-[11px] uppercase tracking-[0.08em] text-muted">
                <th scope="col" className="px-4 py-3 text-right font-medium w-[56px]">#</th>
                <th scope="col" className="px-4 py-3 text-left font-medium">Token</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Price</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Market cap</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Liquidity</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Fee</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r, i) => (
                <tr key={r.address} className="border-b border-line/60 last:border-0 hover:bg-[#1B1E24]/60">
                  <td className="px-4 py-3 text-right tabular-nums text-muted/70">{i + 1}</td>
                  <td className="px-4 py-3">
                    <a
                      href={`https://arc-scan.org/token/${r.address}`}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="group flex items-baseline gap-2 min-w-[300px] hover:text-gold-hi
                        focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
                    >
                      <span className="font-medium text-bone group-hover:text-gold-hi">{r.symbol || "?"}</span>
                      <span className="truncate max-w-[180px] text-[12px] text-muted">{r.name}</span>
                      {/* The address is the only thing on this row that cannot
                          be faked, and without it the table is a symbol-spoofing
                          surface. Three of the visible top ten call themselves
                          USDC, and by construction NONE of them can be the real
                          one: 0x3600 is the quote side of every pool here, so it
                          is never itself an indexed token. A token calling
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
                  <td className="px-4 py-3 text-right tabular-nums text-muted">
                    {(r.fee / 10_000).toFixed(r.fee % 10_000 === 0 ? 0 : 2)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* The cap is stated rather than left to be inferred from a list that
          simply stops. A page that silently truncates reads as "this is all of
          it", which is the one thing it is not. */}
      {shown < total && !deferred.trim() && (
        <p className="mt-4 text-[12px] text-muted/70">
          Showing the top {shown.toLocaleString("en-US")} of {total.toLocaleString("en-US")} priced tokens.
          Search covers these {shown.toLocaleString("en-US")} only.
        </p>
      )}
    </>
  );
}
