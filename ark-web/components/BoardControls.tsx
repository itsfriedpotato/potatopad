"use client";

import {useLayoutEffect, useMemo, useState} from "react";

import {byLastTrade} from "@/lib/lastTrade";
import {LiveRefresh} from "@/components/LiveRefresh";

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
  /// Launch order, 0 for the newest, as `lib/board.ts` handed the rows over.
  ///
  /// THIS COSTS NO CHAIN READ, which is the reason "New" could be added and
  /// "24h change" still cannot. `ArgusPortal.allTokens` is an `address[]` that
  /// is only ever appended to - `allTokens.push(b.token)` at line 441 of
  /// ArgusPortal.sol is its single write, with no `pop` and no assignment
  /// anywhere - so the index IS the launch sequence, permanently, and the board
  /// already walks it downwards. No timestamp is fetched and none is needed.
  ///
  /// WHAT IT IS NOT: a global chronology across Portals. `lib/board.ts` takes
  /// the Portals newest-first and each Portal's launches newest-first inside
  /// that, but an older Portal keeps running after a newer one ships and can
  /// launch a token later than one already on the new Portal. TWO ARE NOW LIVE -
  /// the bonded hooked Portal shipped 2026-09-07 - so that day has arrived and
  /// this ordering and real chronology are no longer guaranteed to be the same
  /// list. Nothing short of a per-token block lookup could reconcile them.
  ///
  /// What survives is the part people actually read: every new launch goes to
  /// ARGUS_LAUNCH_PORTAL, so the newest rows are right, and so are the oldest.
  /// That is normally ARGUS_PORTALS[0] and need not be: between the day a newer
  /// Portal's address is filled in and the day its switch is flipped, it leads
  /// this list while launches still go to the older one. It has launched nothing
  /// in that window, so it contributes no rows and the order holds. The
  /// divergence is at the Portal boundary in the middle, and it needs someone to
  /// have called the older Portal directly after 2026-09-07 to exist at all.
  order: number;
  /// Block of the newest trade of at least $4 inside the walk's lookback, or
  /// null for a token with none - see `LAST_TRADE_MIN_USDC6`, which is what keeps
  /// a burst of tiny buys from pinning a token to the top. Null is NOT "never
  /// traded" - see `lib/lastTrade.ts`, which only
  /// looks back a couple of hours - and the sort treats it as an unknown that
  /// belongs at the end rather than as a zero.
  lastTradeBlock: number | null;
  /// The three figures the list already PRINTS and could not sort by.
  ///
  /// They come from the fills index through `boardFigures`, not from the chain,
  /// so carrying them here costs no read: `app/page.tsx` has already folded them
  /// to render the cells, and a sort needs the value rather than the cell.
  ///
  /// NULL IS "NOT INDEXED", NOT ZERO, and the comparators keep the difference.
  /// A token the keeper has no checkpoint for cannot answer these columns at
  /// all, and a token that genuinely did no volume answers zero. Sorting the
  /// first as if it were the second would rank silence as a fact.
  /// What a person actually types when they are looking for a token.
  ///
  /// The board already renders both server-side, so carrying them costs no read
  /// and no round trip. Searching by address is included because a creator
  /// checking their own launch has the address to hand and rarely the symbol.
  symbol: string;
  name: string;
  change24hPct: number | null;
  /// 6dp USDC as a decimal string, compared as BigInt for the reason `cmpBig`
  /// gives: a 6dp amount passes 2^53 at about $9bn.
  volume24hUsdc6: string | null;
  traders: number | null;
};

type Filter = "all" | "boarding" | "graduated";

/// 🔴 A COLUMN AND A DIRECTION, WHERE THERE USED TO BE FIVE FROZEN ORDERS.
///
/// "New" and "Oldest" were two entries in a <select> for one field read two
/// ways, which is what a direction is. Making the direction explicit collapses
/// them into one control, and it is what lets a column header BE the control:
/// a header can say "sorted by me, descending" and a dropdown option cannot.
type SortKey = "order" | "marketCap" | "change24h" | "volume" | "traders" | "boarding" | "lastTrade";
type Dir = "asc" | "desc";
type Cmp = (a: BoardRow, b: BoardRow) => number;

const FILTERS: {id: Filter; label: string}[] = [
  {id: "all", label: "All"},
  {id: "boarding", label: "Boarding"},
  {id: "graduated", label: "Graduated"},
];

/// Only what can actually be read.
///
/// "24h volume" and "24h change" were here and are gone, and they stay gone.
/// Arc has no price history: no indexer, and GeckoTerminal does not cover the
/// chain. They worked only because the board was a hardcoded array carrying
/// invented values for both. A sort control is a promise that the column means
/// something, and offering one over data nobody has is a quieter lie than
/// printing the number.
///
/// "New" and "Last trade" join them because both ARE readable, by two completely
/// different routes and at two completely different costs. "New" is free: the
/// Portal's launch array is append-only, so its index is launch order and the
/// board has already walked it. "Last trade" is the only figure on this page that
/// costs a round trip nothing else was going to make - one `eth_getLogs` in the
/// ordinary case, three at worst - and `lib/lastTrade.ts` is shaped entirely
/// around keeping it that cheap.
///
/// "Oldest" is "New" read backwards - the same field, the same comparator with
/// its operands swapped - so it inherits both the zero cost and, exactly, the
/// caveat below about launch index not being a global chronology. It is here
/// because the first launches on a pad are the ones with the most history
/// behind them, and until now the only route to them was the last page.
/// One row per sortable COLUMN, and the header text is the same string the card
/// view's chip uses, because they are the same control in two renderings.
///
/// `desc` is always written as the descending comparator and the ascending one
/// is its negation, so a column cannot drift into defining its two directions
/// independently - which is the bug the old record invited by spelling `new` and
/// `oldest` as two hand-written functions over one field.
///
/// `first` is the direction a FIRST click chooses: the end of the column anyone
/// actually wants. Biggest cap, biggest move, most volume, newest launch.
///
/// 🔴 `missing` IS NOT A CONVENIENCE. Rows that cannot answer a column sort to
/// the END in both directions, never to the top when the arrow flips. A token
/// with no fills index is not "the smallest 24h change", and putting it there
/// would make the board's least-known rows look like its most-certain ones.
const SORTS: {
  id: SortKey;
  /// The column header, and the chip.
  header: string;
  /// What the caption calls this order. `order` overrides it by direction.
  label: string;
  first: Dir;
  desc: Cmp;
  missing?: (r: BoardRow) => boolean;
  /// How two rows that BOTH cannot answer are ordered. Only `lastTrade` has one.
  tie?: Cmp;
}[] = [
  // Ascending, because `order` is 0 for the newest launch: "New" is the small
  // end. A total order with no ties in it, so the address fallback never fires.
  {id: "order", header: "Token", label: "New", first: "asc", desc: (a, b) => b.order - a.order},
  {id: "marketCap", header: "Market cap", label: "Market cap", first: "desc",
   desc: (a, b) => cmpBig(b.marketCapUsdc6, a.marketCapUsdc6)},
  {id: "change24h", header: "24h", label: "24h change", first: "desc",
   missing: (r) => r.change24hPct == null,
   desc: (a, b) => (b.change24hPct as number) - (a.change24hPct as number)},
  {id: "volume", header: "Volume", label: "24h volume", first: "desc",
   missing: (r) => r.volume24hUsdc6 == null,
   desc: (a, b) => cmpBig(b.volume24hUsdc6 as string, a.volume24hUsdc6 as string)},
  {id: "traders", header: "Traders", label: "Traders", first: "desc",
   missing: (r) => r.traders == null,
   desc: (a, b) => (b.traders as number) - (a.traders as number)},
  {id: "boarding", header: "Curve", label: "Closest to graduating", first: "desc",
   desc: (a, b) => b.boardingBps - a.boardingBps},
  // MARKET CAP SETTLES THE TAIL, and on a quiet pad the tail is most of the
  // board: every token with no buy inside the lookback ties with every other,
  // and ordering them on the one field they have - a hex address - reads as
  // random. So the rows people are trading come first in the order they were
  // traded, and everything under them is a leaderboard rather than a shuffle.
  // That is what `tie` preserves, and it survives the direction flip.
  {id: "lastTrade", header: "Last trade", label: "Last trade", first: "desc",
   missing: (r) => r.lastTradeBlock == null,
   tie: (a, b) => cmpBig(b.marketCapUsdc6, a.marketCapUsdc6),
   desc: byLastTrade},
];

const SORT_BY = new Map(SORTS.map((s) => [s.id, s]));

/// Does this row match what was typed?
///
/// 🔴 SUBSTRING, NOT PREFIX, AND CASE FOLDED. A prefix match looks tidier and is
/// wrong for the thing people actually do: they remember a fragment of a name,
/// not its first letters. "arc" has to find ARCASH.
///
/// An ADDRESS is matched with the `0x` optional, because a pasted address keeps
/// it and a hand-typed one usually does not, and a search that fails on a pasted
/// address is a search nobody uses twice.
export function matches(row: BoardRow, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (q === "") return true;
  const bare = q.startsWith("0x") ? q.slice(2) : q;
  return (
    row.symbol.toLowerCase().includes(q) ||
    row.name.toLowerCase().includes(q) ||
    row.address.toLowerCase().includes(bare)
  );
}

/// 🔴 THE SLOT IS ALWAYS THERE, AND THAT IS THE POINT.
///
/// An arrow that appears only on the active column changes that header's width
/// the moment it is clicked, so every column to its right shifts under the
/// cursor - on the exact click that was meant to reorder the rows. Reserving the
/// width on every sortable header costs 12px each and makes the header row
/// immovable, which is the property a header row needs most.
function Caret({active, dir}: {active: boolean; dir: Dir}) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block w-2 shrink-0 text-[8px] leading-none ${active ? "opacity-100" : "opacity-0"}`}
    >
      {active && dir === "asc" ? "▲" : "▼"}
    </span>
  );
}

/// A column header that IS the sort control.
///
/// `aria-sort` on the <th> and a real <button> inside it: that pairing is what
/// makes this legible to a screen reader as a sortable column rather than as a
/// word someone can click. The button carries the padding so the whole cell is
/// the target, and the <th> drops its own so the row keeps its height.
function SortTh({
  id,
  align,
  sort,
  onSort,
}: {
  id: SortKey;
  align: "left" | "right";
  sort: {key: SortKey; dir: Dir};
  onSort: (k: SortKey) => void;
}) {
  const col = SORT_BY.get(id);
  if (!col) return null;
  const active = sort.key === id;
  return (
    <th
      scope="col"
      aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
      className={`p-0 font-medium ${align === "left" ? "text-left" : "text-right"}`}
    >
      <button
        type="button"
        onClick={() => onSort(id)}
        title={`Sort by ${col.label.toLowerCase()}`}
        className={`flex w-full items-center gap-1 py-3 uppercase tracking-[0.08em] transition-colors duration-150
          focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-gold-hi
          ${align === "left" ? "justify-start px-4" : "justify-end px-2"}
          ${active ? "text-bone" : "text-muted hover:text-bone"}`}
      >
        {/* 🔴 THE TOKEN COLUMN NAMES THE ORDER IT SORTS BY, NOT JUST WHAT IT
            HOLDS. Card view has an explicit "New" chip; list view sorted by the
            same key from a header reading "Token", so somebody looking for
            "new" could not find it and reasonably concluded list view had no
            such sort. It does, and this is the header that does it. Naming the
            order while it is ACTIVE costs no extra text and makes the state
            legible: New and Oldest are one column read two ways. */}
        {active && col.id === "order" ? sortLabel(col.id, sort.dir) : col.header}
        <Caret active={active} dir={sort.dir} />
      </button>
    </th>
  );
}

/// The comparator for one column in one direction, nulls pinned to the end.
function comparator(key: SortKey, dir: Dir): Cmp {
  const s = SORT_BY.get(key);
  if (!s) return () => 0;
  return (a, b) => {
    if (s.missing) {
      const ma = s.missing(a);
      const mb = s.missing(b);
      if (ma && mb) return s.tie ? s.tie(a, b) : 0;
      if (ma) return 1;
      if (mb) return -1;
    }
    return dir === "desc" ? s.desc(a, b) : -s.desc(a, b);
  };
}

/// What the caption calls the current order. Only `order` reads differently in
/// its two directions, and it is the pair the old <select> spelled out as two
/// separate options, so the words people saw before are the words they see now.
function sortLabel(key: SortKey, dir: Dir): string {
  if (key === "order") return dir === "asc" ? "New" : "Oldest";
  return SORT_BY.get(key)?.label ?? key;
}

/// Card grid or one row per token. Stored per visitor - see `readView`.
type View = "cards" | "list";

/// Must match the attribute the two rules in app/page.tsx's <style> key on, and
/// the key its inline script reads. They are deliberately not shared through a
/// module: that script is a string that has to run during HTML parsing, before
/// any bundle exists, so importing a constant into it would only move the
/// duplication somewhere less visible. The same argument, and the same shape,
/// as `KEY` in components/ThemeToggle.tsx.
const VIEW_KEY = "ark:board-view";
const VIEW_ATTR = "data-board-view";

/// Every read is wrapped, and the wrap covers the property access rather than
/// only the call: Safari in private mode can throw on touching
/// window.localStorage at all. An unreadable store reads as "cards", which is
/// what a first-time visitor gets, so a locked-down browser loses the memory of
/// the choice and nothing else.
/// 🔴 "list" IS THE OPT-IN AND EVERY FALLBACK IS "cards". A refused storage read
/// and an unset key must agree with the CSS in app/page.tsx, which defaults to
/// cards; answering "list" here would leave the button saying one thing while
/// the page showed the other. See the invariant note above VIEW_STYLE there:
/// four places state this one fact and they flip together.
function readView(): View {
  try {
    return window.localStorage.getItem(VIEW_KEY) === "list" ? "list" : "cards";
  } catch {
    return "cards";
  }
}

function writeView(v: View) {
  try {
    window.localStorage.setItem(VIEW_KEY, v);
  } catch {
    // Storage refused. The view still changes for this session and just will not
    // survive a reload. A layout preference is never worth taking the page down
    // for.
  }
}

/// Writes the attribute both CSS rules hang off. Only ever ADDS
/// data-board-view="list" or REMOVES the attribute, because CARDS are the
/// absence of it: stamping data-board-view="cards" would quietly make "an
/// unknown or missing value is cards" a statement about a value that exists.
///
/// 🔴 THE POLARITY HAS INVERTED TWICE NOW. Cards are what a first visit gets,
/// so the attribute marks the opt-IN to rows, and app/page.tsx's inline script
/// and both CSS rules turn over with it. Four expressions of one fact across two
/// files; changing one is a board that flashes the wrong view before hydration
/// and then settles, which reads as jank rather than as a bug.
///
/// It writes to <html> rather than to anything React renders, and that is the
/// whole trick. The two views are BOTH in the server's HTML and CSS hides one,
/// so React state never decides which is on screen - which means the inline
/// script can set this during parsing, before the first paint, with no attribute
/// for hydration to disagree about. The same mechanism as the theme, for the
/// same reason.
function paintView(v: View) {
  if (v === "list") document.documentElement.setAttribute(VIEW_ATTR, "list");
  else document.documentElement.removeAttribute(VIEW_ATTR);
}

export function BoardControls({
  rows,
  cards,
  listRows,
  lastTradeKnown,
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
  /// The same tokens as `<tr>` elements, on the same terms and for the same
  /// reason. Both renderings are always in the DOM and CSS hides one - see
  /// `paintView` - so this is not a second copy of a choice, it is the other
  /// half of one board.
  listRows: Record<string, React.ReactNode>;
  /// Whether the last-buy walk succeeded. FALSE IS NOT "nothing has been
  /// bought": it is that we could not read the pools' logs at all, which is a
  /// different fact and must not silently reorder the board into something else
  /// under a control still reading "Last trade".
  lastTradeKnown: boolean;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  // The default the operator asked for, WITH the one honest exception. Recency
  // is the interesting order on a launchpad - the featured strip above is
  // already the "what is big" answer - but a default the data cannot support is
  // a control that lies about what it is doing, so a failed walk falls back to
  // market cap and the notice below says so in the page rather than in a log.
  const [sort, setSort] = useState<{key: SortKey; dir: Dir}>(
    lastTradeKnown ? {key: "lastTrade", dir: "desc"} : {key: "marketCap", dir: "desc"}
  );

  // CLAMPED ON READ, NEVER WRITTEN BACK, which is the same shape - and the same
  // reason - as `current` below. The initialiser above runs once, so a re-render
  // that flips `lastTradeKnown` true to false without unmounting, which a
  // router.refresh or a revalidation on this route can do, would leave `sort`
  // holding "lastTrade" after the option offering it has been withdrawn. Three
  // surfaces would then disagree at once: a controlled <select> with no matching
  // option shows its first entry, the board sorts on blocks that are now all
  // null, and the notice says it fell back to market cap. Correcting it from a
  // useEffect instead would do it one paint too late, after a frame of the wrong
  // order.
  // The 20-second refresh lives in <LiveRefresh /> at the bottom of this
  // component now. It was written here and moved out when the token page needed
  // the same behaviour: two copies of a polling loop drift, and the copy that
  // loses its visibility guard costs money rather than failing.
  //
  // It is still the reason `effectiveSort` below is a CLAMP rather than a
  // setState. A refresh can flip `lastTradeKnown` under a live component without
  // unmounting it, and correcting that from a useEffect would do it one paint
  // too late - after a frame of the wrong order.
  const effectiveSort: {key: SortKey; dir: Dir} =
    !lastTradeKnown && sort.key === "lastTrade" ? {key: "marketCap", dir: "desc"} : sort;

  /// A click on a column: the same column flips direction, a new one opens at
  /// the end anyone wants. Paging resets, because staying on page 4 of a
  /// re-ordered board lands the reader somewhere arbitrary.
  const chooseSort = (key: SortKey) => {
    setSort((prev) =>
      prev.key === key
        ? {key, dir: prev.dir === "asc" ? "desc" : "asc"}
        : {key, dir: SORT_BY.get(key)?.first ?? "desc"}
    );
    setPage(1);
  };
  const [page, setPage] = useState(1);

  const visible = useMemo(() => {
    const kept = rows.filter(
      (r) =>
        (filter === "all" ? true : filter === "graduated" ? r.graduated : !r.graduated) &&
        matches(r, query)
    );
    // Every comparator lives in {SORTS} now, one per column, so the sort a
    // header announces and the sort the rows are in cannot come apart.
    const by = comparator(effectiveSort.key, effectiveSort.dir);
    // Tie-break on address so the order is stable and a re-render cannot
    // reshuffle equal rows.
    return [...kept].sort((a, b) => by(a, b) || a.address.localeCompare(b.address));
  }, [rows, filter, query, effectiveSort.key, effectiveSort.dir]);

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

  // The BUTTON'S own indication, and nothing else. What is on screen is decided
  // entirely by <html data-board-view> and the two rules in app/page.tsx, which
  // the inline script there has already settled during HTML parsing - so this
  // state cannot cause a flash and cannot desync the layout, because no layout
  // reads it. It settles in a layout effect for exactly the reason
  // components/ThemeToggle.tsx's glyph does: the server cannot know the stored
  // preference, so its markup is always the default and the control corrects
  // itself before the first paint after hydration.
  const [view, setView] = useState<View>("cards");
  useLayoutEffect(() => {
    const stored = readView();
    setView(stored);
    // Re-applied rather than merely read. React's Strict Mode remount in
    // development resets <html> to the attributes it manages from JSX and drops
    // this one, leaving the wrong view on screen against what is in storage. In
    // production this writes what is already there.
    paintView(stored);
  }, []);

  function chooseView(v: View) {
    setView(v);
    writeView(v);
    paintView(v);
  }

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
                  ${on ? "bg-gold text-gold-on" : "text-bone hover:opacity-70"}`}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        {/* THE TWO PRESENTATION CONTROLS TRAVEL TOGETHER, which is why they are
            wrapped rather than each carrying its own `ml-auto`. Measured: with
            the toggle pushed right on its own, a 640px viewport put the filter
            left and the toggle right on the first line and then dropped the sort
            to the far LEFT of the second, so two controls that do the same kind
            of job - deciding how the same tokens are drawn - sat at opposite
            ends of the row with the filter between them. Wrapped, they break as
            a unit and stay right-aligned to each other at every width: one line
            at 1280, the pair under a full-width filter at 640, and stacked but
            still right-aligned at 320. */}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-4">
        {/* A pair of toggle buttons rather than a radiogroup, unlike the filter
            beside it, and the difference is what each control does. The filter
            changes WHICH tokens are on the board, which is a choice among
            mutually exclusive answers and is what a radio group announces. This
            changes how the same tokens are drawn, which is a pressed state.
            aria-pressed says exactly that and needs no group semantics. */}
        <div className="flex gap-1 rounded-[6px] bg-[var(--surface-2)] p-1">
          {(
            [
              {id: "cards", label: "Cards"},
              {id: "list", label: "List"},
            ] as const
          ).map((v) => (
            <button
              key={v.id}
              type="button"
              aria-pressed={view === v.id}
              onClick={() => chooseView(v.id)}
              className={`h-9 rounded-[4px] px-3 text-[12px] uppercase tracking-[0.08em] transition-colors duration-150
                focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi
                ${view === v.id ? "bg-gold text-gold-on" : "text-bone hover:opacity-70"}`}
            >
              {v.label}
            </button>
          ))}
        </div>

        {/* Search. One input, no label and no hint: the placeholder says what
            it is, and a board that needs a paragraph to explain its own search
            box has a different problem. Paging resets on every keystroke
            because staying on page 4 of a three-row result shows nothing. */}
        <label className="relative flex items-center">
          <span className="sr-only">Search tokens</span>
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder="Search"
            autoComplete="off"
            spellCheck={false}
            className={`h-9 w-[150px] rounded-[4px] border border-line bg-[var(--surface-2)] px-3 text-[12px]
              text-bone placeholder:text-muted focus:w-[210px] transition-[width] duration-150
              focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi`}
          />
        </label>

        {/* 🔴 THE SORT DROPDOWN IS GONE, AND IT MUST NOT COME BACK.
            The list's own column headers are the sort control - click to sort,
            click again to reverse - and the card view gets the same keys as a
            chip row below. One <select> duplicating a header row is two controls
            for one piece of state, and the pair drift. If a sort is ever added
            that NO column shows, give it a chip and a column, not a dropdown. */}
        </div>
      </div>

      {/* The one thing a control cannot say for itself. The board is meant to
          open on recency; when the pools' logs could not be read it opens on
          market cap instead, and the select above then reads "Market cap"
          truthfully - which is precisely why nothing on screen would otherwise
          reveal that a different order was intended and is missing. Stated in
          the page, not in a log, and stated as a failed READ rather than as a
          quiet pad: an unreachable endpoint is not evidence that nobody is
          buying. */}
      {!lastTradeKnown && (
        <p
          role="status"
          className="mt-4 rounded-[8px] border border-line bg-nav px-4 py-3 text-[12px] leading-relaxed text-muted"
        >
          Recent trades could not be read just now, so the board is ordered by market cap instead of
          by last buy. This is a failed read, not a quiet pad.
        </p>
      )}

      {/* 🔴 THE SAME CONTROL, THE OTHER RENDERING. Cards have no header row to
          click, so the sort keys appear as chips - and `ark-board-cards` is the
          class app/page.tsx's two rules already use to show a thing in card
          view and hide it in list, settled during HTML parsing by the inline
          script there. So this cannot flash and cannot disagree with the table:
          one piece of state, two paintings of it.

          It scrolls sideways rather than wrapping, because a wrapping chip row
          changes height when the labels change and pushes the board down. */}
      <div className="ark-board-cards mt-4 flex items-center gap-2 overflow-x-auto pb-1">
        <span className="shrink-0 text-[12px] text-muted">Sort</span>
        {SORTS.filter((o) => o.id !== "lastTrade" || lastTradeKnown).map((o) => {
          const active = effectiveSort.key === o.id;
          return (
            <button
              key={o.id}
              type="button"
              aria-pressed={active}
              onClick={() => chooseSort(o.id)}
              className={`flex h-8 shrink-0 items-center gap-1 rounded-[4px] px-3 text-[12px] uppercase tracking-[0.08em]
                transition-colors duration-150
                focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi
                ${active ? "bg-gold text-gold-on" : "border border-line text-muted hover:text-bone"}`}
            >
              {sortLabel(o.id, active ? effectiveSort.dir : o.first)}
              <Caret active={active} dir={effectiveSort.dir} />
            </button>
          );
        })}
      </div>

      {/* Announced politely so a filter change is spoken without stealing focus. */}
      <p aria-live="polite" className="sr-only">
        {visible.length} {visible.length === 1 ? "token" : "tokens"} shown, page {current} of {pageCount}
      </p>

      {visible.length === 0 ? (
        /// The two empty states are different facts and a reader can act on
        /// only one of them: a filter with no matches is the pad's state, a
        /// search with no matches is the query's. Saying "filter" for both sends
        /// somebody looking for a token they spelled wrong.
        <p className="mt-10 text-center text-[13px] text-muted">
          {query.trim() === "" ? "Nothing matches this filter yet." : `No token matches "${query.trim()}".`}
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
            <ul className="ark-board-cards mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4">
              {pageRows.map((row) => (
                <li key={row.address}>{cards[row.address]}</li>
              ))}
            </ul>

            {/* THE SAME TOKENS, THE SAME PAGE, THE SAME SORT, drawn as rows.
                Both renderings are in the served HTML and one of them is
                display:none, which is what lets the stored preference be
                applied by a script during parsing instead of by React after
                hydration - the difference between no flash and a visible one.
                display:none also takes the hidden half out of the accessibility
                tree, so a screen reader meets one board rather than two.

                It costs the twenty rows of a page rendered twice. That is the
                price of the toggle having no wrong first frame, and at a page
                size of twenty it is a few kilobytes of markup.

                `relative` is preventative, and the failure it forecloses is
                silent: an absolutely positioned box is clipped by an ancestor
                scroller only when that scroller is its containing block, so
                anything absolute added to a right-hand column of a STATIC
                scroller resolves against the initial containing block instead
                and pushes the document sideways. The identical pattern on
                /launches gave that page 201px of overflow at a 320px viewport.
                components/TokenIndex.tsx carries the same word for the same
                reason. */}
            <div className="ark-board-list relative mt-6 overflow-x-auto rounded-[8px] border border-line">
              {/* 700, which is the sum of what the columns actually need rather
                  than a round number: the token cell's own min-w-[240px] plus
                  four numeric columns at roughly 100px and the px-4 either side
                  of each. Below it the container scrolls, which is what keeps a
                  five-column table off the page's own horizontal scrollbar at
                  320. */}
              <table className="w-full min-w-[980px] border-collapse text-[13px]">
                <caption className="sr-only">
                  {/* The label rather than the id, which would read out as
                      "sorted by lastTrade". */}
                  Tokens launched through the Portal, sorted by{" "}
                  {sortLabel(effectiveSort.key, effectiveSort.dir).toLowerCase()}, page {current}{" "}
                  of {pageCount}
                </caption>
                <thead>
                  <tr className="border-b border-line bg-[var(--surface-2)] text-[11px] uppercase tracking-[0.08em] text-muted">
                    {/* 🔴 EVERY HEADER OVER A FIGURE THIS COMPONENT HOLDS IS A
                        BUTTON, and the ones over figures it does not hold are
                        not. Price and Tax are rendered into `listRows` on the
                        server and never reach this component as values, so a
                        header that offered to sort them would be a promise the
                        client cannot keep - the same reason the old <select>
                        refused to offer 24h change while the board was invented.
                        Sorting them means passing the values through BoardRow
                        first, exactly as 24h, Volume and Traders now are. */}
                    <SortTh id="order" align="left" sort={effectiveSort} onSort={chooseSort} />
                    <SortTh id="marketCap" align="right" sort={effectiveSort} onSort={chooseSort} />
                    {/* 🔴 THE THREE COLUMNS THE BOARD NEVER HAD, and the reason
                        it read as a gallery rather than a market. They come from
                        the fills index, not the chain: Arc mines ~171,000 blocks
                        a day against a 10,000 block getLogs cap, so a 24h change
                        per token is hundreds of requests and cannot happen in a
                        render. Nothing here costs the RPC budget anything.

                        "Traders", never "holders". They are different numbers
                        and only one of them is the one we have: most supply
                        arrives by launch allocation and transfer rather than by
                        swap, so a swap index cannot answer who holds a token. */}
                    <SortTh id="change24h" align="right" sort={effectiveSort} onSort={chooseSort} />
                    <SortTh id="volume" align="right" sort={effectiveSort} onSort={chooseSort} />
                    <SortTh id="traders" align="right" sort={effectiveSort} onSort={chooseSort} />
                    <th scope="col" className="px-2 py-3 text-right font-medium">Price</th>
                    {/* "Tax", buy then sell, in that order everywhere - the
                        card, this header and the cell all read buy first, so a
                        reader never has to check which number is which. */}
                    <th scope="col" className="px-2 py-3 text-right font-medium">Tax</th>
                    {/* "Curve", not "Boarding". The column holds a percentage
                        for a token still travelling and a STATE for one that is
                        not - "Ready to bond", "Left the curve" - and a header
                        naming only the first would relabel the other two as
                        boarding, which is the exact error the card carried. */}
                    <SortTh id="boarding" align="right" sort={effectiveSort} onSort={chooseSort} />
                    {/* Last, and only when it can be read. A column of dashes
                        would be indistinguishable from a pad nobody is trading,
                        which is the one reading this whole feature exists to
                        avoid. */}
                    {lastTradeKnown && (
                      <SortTh id="lastTrade" align="right" sort={effectiveSort} onSort={chooseSort} />
                    )}
                  </tr>
                </thead>
                <tbody>{pageRows.map((row) => listRows[row.address])}</tbody>
              </table>
            </div>

            {pageCount > 1 && (
              <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3">
                {/* 🔴 THE "N tokens - showing X-Y" LINE IS GONE, ON REQUEST, and
                    the reason it was here is worth keeping so it is not re-added
                    by reflex: a reader should not have to infer how many tokens
                    exist from the number on the last page button.

                    That still holds, and the hero answers it better. "LAUNCHED
                    25" sits at the top of the same page, which is the true total
                    stated once rather than restated under every board. The range
                    half was never load-bearing: the page buttons say which page
                    this is, and nobody needs to be told they are looking at rows
                    1 to 20 of a list they can see. */}
                <nav aria-label="Pagination" className="ml-auto flex items-center gap-1">
                  <PagerButton onClick={() => setPage(current - 1)} disabled={current <= 1} label="Previous page">
                    Prev
                  </PagerButton>
                  {pageWindow(current, pageCount).map((n, i) =>
                    n === null ? (
                      <span key={`gap-${i}`} aria-hidden="true" className="px-1 text-[12px] text-muted">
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
      {/* Renders nothing. Mounted for its effect: it re-runs the server
          component every 20 seconds so a market cap does not go stale under
          a reader, pausing while the tab is hidden. */}
      <LiveRefresh seconds={20} />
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
        ${active ? "bg-gold text-gold-on" : "text-bone hover:opacity-70"}`}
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
