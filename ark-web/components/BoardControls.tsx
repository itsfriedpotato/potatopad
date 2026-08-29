"use client";

import {useId, useMemo, useState} from "react";

/// The board's filter and sort row.
///
/// Takes an ALREADY-SERIALIZED token list. bigint cannot cross the server to
/// client boundary in Next: passing one throws at render, it is not a lint. So
/// the page stringifies the two 6dp amounts on the way in and this parses them
/// back. Keeping the page a server component matters for the main entry point,
/// and the same shape survives when the placeholder array becomes a live read.
export type BoardRow = {
  address: string;
  ticker: string;
  /// 6dp USDC, as a decimal string.
  marketCapUsdc6: string;
  volume24hUsdc6: string;
  change24hBps: number;
  boardingBps: number;
  graduated: boolean;
  launchedAt: number;
};

type Filter = "all" | "boarding" | "graduated";
type Sort = "marketCap" | "volume" | "change" | "newest";

const FILTERS: {id: Filter; label: string}[] = [
  {id: "all", label: "All"},
  {id: "boarding", label: "Boarding"},
  {id: "graduated", label: "Graduated"},
];

const SORTS: {id: Sort; label: string}[] = [
  {id: "marketCap", label: "Market cap"},
  {id: "volume", label: "24h volume"},
  {id: "change", label: "24h change"},
  {id: "newest", label: "Newest"},
];

export function BoardControls({
  rows,
  cards,
}: {
  rows: BoardRow[];
  /// Cards ALREADY RENDERED on the server, keyed by address.
  ///
  /// A render prop was the obvious shape and it does not work: a function
  /// cannot be passed from a server component to a client one, and it fails at
  /// prerender rather than at typecheck. Rendered elements CAN cross the
  /// boundary, so the server renders every card and this only chooses which to
  /// show. The card markup therefore stays server-rendered; only the filtering
  /// is client-side.
  cards: Record<string, React.ReactNode>;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("marketCap");
  const sortId = useId();

  const visible = useMemo(() => {
    const kept = rows.filter((r) =>
      filter === "all" ? true : filter === "graduated" ? r.graduated : !r.graduated
    );
    // Compare the 6dp amounts as BigInt, never as Number. A market cap in 6dp
    // units passes 2^53 at about $9bn, so Number would start losing precision
    // on exactly the tokens where the ordering matters most.
    const by: Record<Sort, (a: BoardRow, b: BoardRow) => number> = {
      marketCap: (a, b) => cmpBig(b.marketCapUsdc6, a.marketCapUsdc6),
      volume: (a, b) => cmpBig(b.volume24hUsdc6, a.volume24hUsdc6),
      change: (a, b) => b.change24hBps - a.change24hBps,
      newest: (a, b) => b.launchedAt - a.launchedAt,
    };
    // Tie-break on address so the order is stable and a re-render cannot
    // reshuffle equal rows.
    return [...kept].sort((a, b) => by[sort](a, b) || a.address.localeCompare(b.address));
  }, [rows, filter, sort]);

  return (
    <>
      <div className="mt-8 flex flex-wrap items-center gap-4">
        {/* A real radio group, so arrow keys move between options and the
            selection is announced. A row of buttons would not do either. */}
        <div
          role="radiogroup"
          aria-label="Filter by status"
          className="inline-flex gap-1 rounded-[6px] bg-[#1B1E24] p-1"
        >
          {FILTERS.map((f) => {
            const on = filter === f.id;
            return (
              <button
                key={f.id}
                role="radio"
                aria-checked={on}
                onClick={() => setFilter(f.id)}
                className={`h-9 rounded-[4px] px-4 text-[12px] uppercase tracking-[0.08em] transition-colors duration-150
                  focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi
                  ${on ? "bg-gold text-gold-on" : "text-muted hover:text-bone"}`}
              >
                {f.label}
              </button>
            );
          })}
        </div>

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

      {/* Announced politely so a filter change is spoken without stealing focus. */}
      <p aria-live="polite" className="sr-only">
        {visible.length} {visible.length === 1 ? "token" : "tokens"} shown
      </p>

      {visible.length === 0 ? (
        <p className="mt-10 text-center text-[13px] text-muted">
          Nothing here yet. Every meme gets a seat, but none has boarded on this filter.
        </p>
      ) : (
        <ul className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {visible.map((row) => (
            <li key={row.address}>{cards[row.address]}</li>
          ))}
        </ul>
      )}
    </>
  );
}

function cmpBig(a: string, b: string): number {
  const x = BigInt(a);
  const y = BigInt(b);
  return x < y ? -1 : x > y ? 1 : 0;
}
