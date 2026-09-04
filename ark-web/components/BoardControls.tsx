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
  /// 6dp USDC, as a decimal string.
  marketCapUsdc6: string;
  boardingBps: number;
  graduated: boolean;
};

type Filter = "all" | "boarding" | "graduated";
type Sort = "marketCap" | "boarding";

const FILTERS: {id: Filter; label: string}[] = [
  {id: "all", label: "All"},
  {id: "boarding", label: "Boarding"},
  {id: "graduated", label: "Graduated"},
];

/// Only what can actually be read.
///
/// "24h volume", "24h change" and "Newest" were here and are gone. Arc has no
/// price history: no indexer, and GeckoTerminal does not cover the chain. They
/// worked only because the board was a hardcoded array that carried invented
/// values for all three. A sort control is a promise that the column means
/// something, and offering one over data nobody has is a quieter lie than
/// printing the number.
const SORTS: {id: Sort; label: string}[] = [
  {id: "marketCap", label: "Market cap"},
  {id: "boarding", label: "Closest to graduating"},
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
  const [page, setPage] = useState(1);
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
      boarding: (a, b) => b.boardingBps - a.boardingBps,
    };
    // Tie-break on address so the order is stable and a re-render cannot
    // reshuffle equal rows.
    return [...kept].sort((a, b) => by[sort](a, b) || a.address.localeCompare(b.address));
  }, [rows, filter, sort]);

  // 20 is four rows of the five-across desktop grid, and ten rows of the
  // two-across phone grid. Sized to the grid rather than picked, so a page is a
  // whole number of rows at every breakpoint and the last row is never a lonely
  // orphan card.
  const PAGE_SIZE = 20;
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));

  // Clamped on read, never written back. Filtering from 60 cards to 3 while
  // sitting on page 3 has to render page 1, and a useEffect that corrects the
  // state would do it one paint too late, after a frame of "no tokens" that
  // reads as an empty filter.
  const current = Math.min(page, pageCount);
  const start = (current - 1) * PAGE_SIZE;
  const pageRows = visible.slice(start, start + PAGE_SIZE);

  return (
    <>
      <div className="mt-8 flex flex-wrap items-center gap-4">
        {/* A real radio group, so arrow keys move between options and the
            selection is announced. A row of buttons would not do either. */}
        <div
          role="radiogroup"
          aria-label="Filter by status"
          className="inline-flex gap-1 rounded-[6px] bg-[var(--surface-2)] p-1"
        >
          {FILTERS.map((f) => {
            const on = filter === f.id;
            return (
              <button
                key={f.id}
                role="radio"
                aria-checked={on}
                onClick={() => { setFilter(f.id); setPage(1); }}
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
            onChange={(e) => { setSort(e.target.value as Sort); setPage(1); }}
            className="rounded-[4px] border border-line bg-[var(--surface-2)] px-3 py-2 text-[13px] text-bone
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
        {visible.length} {visible.length === 1 ? "token" : "tokens"} shown, page {current} of {pageCount}
      </p>

      {visible.length === 0 ? (
        <p className="mt-10 text-center text-[13px] text-muted">
          Nothing here yet. Every idea gets a seat, but none has boarded on this filter.
        </p>
      ) : (
          <>
            {/* ONE ACROSS ON A PHONE, and this reverses a deliberate choice, so
                the reason has to be stronger than taste. It was two across to
                match the density of the other board in this monorepo, on the
                argument that a thumb-scroll then covers twice the field. That
                holds only if a card at half-width can still print what it is
                for, and measured, it cannot.

                Two across put the card at 138px at a 320px viewport, and 158,
                173 and 185 at 360, 390 and 414. Inside that, on a GRADUATED
                card, the ticker row's pr-11 spends 44 of the 104px of content
                on clearance for the seal, the avatar takes 32 and the gap 12 -
                leaving the h3 a clientWidth of 16.4px for a word that needs 74.
                "$ARGUS" rendered as "$" and an ellipsis, and it was still cut at
                390 and 414. The money row is a grid-cols-2 of minmax(0,1fr)
                tracks holding whitespace-nowrap values, so the price needed 85px
                in a 46px track and hung 39px past the card's right edge while
                the market cap ran 13px into the price column: the two figures
                painted as the single string "$130.4K$0.0001303".

                No class fixes that, because the width is what is wrong. One
                across gives the card the room its own contents were designed
                for. The nowrap on the values is deliberately LEFT ALONE - see
                the note there - and was re-measured at this tier rather than
                assumed.

                THE WHOLE LADDER FOLLOWS FROM ONE CONSTRAINT, which is that the
                money row must hold a price without it spilling. The track is
                about (column - 53) / 2 once the border, the p-4 and the gap-x-3
                are taken out.

                WHAT THE PRICE ACTUALLY COSTS comes from lib/arc.ts's
                formatTokenPrice, not from a guessed string, and reading it is
                what set these numbers. Under a dollar it prints four SIGNIFICANT
                digits after the leading zeros, so it pads: this pad's own
                opening price, $2,500 FDV over 1,000,000,000 tokens, is not the
                ten characters "$0.0000025" but the twelve of "$0.000002500".
                That is day one of every launch, so twelve characters is the
                COMMON case rather than a worst case. Each further 10x down adds
                one: 13 characters at a $250 FDV, 14 at $25, 15 at $2.50. At 14px
                those cost 103.5, 112.6, 121.7 and 130.7px.

                FIVE ACROSS CAN NEVER REACH IT. The container caps at
                max-w-[1180px], so lg:grid-cols-5 gives a 207px column and a 77px
                track on a 1024px laptop and on a 4K monitor alike - it does not
                grow. That tier was spilling in production: 24px at 1024, where
                the price also escaped the card's right edge and the ticker was
                cut, and still 2px at 1280 and above, small enough to pass for
                kerning. The xl:text-[13px] on the value was sized for "about
                78px" and was right; the value needs 79.3. A one-token board hid
                all of it, because one card in a five-column grid still only
                gets one column.

                THERE IS NO xl STEP, and that is the one tier that was measured
                and then rejected. A fourth column at xl gives a 105px track, and
                against the 13px the value drops to there it holds the opening
                price by +8.9 but a token 10x below it by +0.5 - half a pixel -
                and breaks outright at 14 characters, -8.0. Three columns at xl
                give 151px and hold the same strings by +54.9, +46.5 and +38.0.
                Since the container caps at 1180, lg and xl would then be the
                same three columns, so the xl step is not written at all rather
                than written to repeat lg.

                Measured margins against the opening price, track minus need:
                1-up +17.5 at 320; 2-up +9.5 at 640 and +41.5 at 768; 3-up +21.5
                at 1024, +47.5 at 1180, and +54.9 from 1280 up once the font
                drops to 13px.

                WHAT THIS LADDER DOES NOT BUY, so nobody reads it as solved: it
                is safe to 13 characters and not to 14. At 14 the floors are the
                NARROW tiers, not the wide ones - 640 goes to -8.7 and even 1-up
                at 320 to -0.7 - because the money row splits the card 50/50 and
                the price only ever gets half of it. Columns buy about one
                character; they cannot buy more. Closing it properly means
                letting that row wrap BETWEEN its two columns on a narrow card,
                which keeps each number atomic, rather than taking columns off
                the board.

                Nothing here fires above 1536: the last step is lg, there is
                deliberately no 2xl - app/globals.css says the first one added
                silently breaks the 1600 zoom step - and the zoom ladder above
                that magnifies this layout rather than reflowing it. */}
            <ul className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
              {pageRows.map((row) => (
                <li key={row.address}>{cards[row.address]}</li>
              ))}
            </ul>

            {pageCount > 1 && (
              <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3">
                {/* The true total, stated. A reader should never have to infer how
                    many tokens exist from the number on the last page button. */}
                <p className="text-[12px] text-muted/70">
                  {visible.length.toLocaleString("en-US")} tokens
                  {" · "}showing {(start + 1).toLocaleString("en-US")}-
                  {(start + pageRows.length).toLocaleString("en-US")}
                </p>

                <nav aria-label="Pagination" className="ml-auto flex items-center gap-1">
                  <PagerButton onClick={() => setPage(current - 1)} disabled={current <= 1} label="Previous page">
                    Prev
                  </PagerButton>
                  {pageWindow(current, pageCount).map((n, i) =>
                    n === null ? (
                      <span key={`gap-${i}`} aria-hidden="true" className="px-1 text-[12px] text-muted/50">
                        ...
                      </span>
                    ) : (
                      <PagerButton key={n} onClick={() => setPage(n)} active={n === current} label={`Page ${n}`}>
                        {n}
                      </PagerButton>
                    )
                  )}
                  <PagerButton onClick={() => setPage(current + 1)} disabled={current >= pageCount} label="Next page">
                    Next
                  </PagerButton>
                </nav>
              </div>
            )}
          </>
      )}
    </>
  );
}

function cmpBig(a: string, b: string): number {
  const x = BigInt(a);
  const y = BigInt(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

/// Disabled rather than hidden at the ends, so the strip keeps its width and
/// does not shift the next button out from under a thumb already moving.
function PagerButton({
  children,
  onClick,
  disabled,
  active,
  label,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      // 36px tall, under the 44px touch ideal, which is the compromise a
      // numbered strip forces on a 390px screen. The horizontal padding carries
      // the rest of the target.
      className={`h-9 min-w-9 rounded-[4px] px-2.5 text-[12px] transition-colors
        focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi
        disabled:cursor-not-allowed disabled:opacity-35
        ${active ? "bg-gold text-gold-on" : "text-muted hover:text-bone"}`}
    >
      {children}
    </button>
  );
}

/// First, last, and the current page with one neighbour either side, gaps
/// collapsed. Holds the strip near seven items however long the board gets,
/// which is what stops it wrapping to a second line on a phone.
function pageWindow(current: number, count: number): (number | null)[] {
  if (count <= 7) return Array.from({length: count}, (_, i) => i + 1);
  const out: (number | null)[] = [1];
  const from = Math.max(2, current - 1);
  const to = Math.min(count - 1, current + 1);
  if (from > 2) out.push(null);
  for (let n = from; n <= to; n++) out.push(n);
  if (to < count - 1) out.push(null);
  out.push(count);
  return out;
}
