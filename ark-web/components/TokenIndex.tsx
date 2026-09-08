"use client";

import {useDeferredValue, useEffect, useId, useMemo, useState} from "react";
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
  /// USDC swapped in the last 24 hours, 6dp, as a decimal string. Summed across
  /// EVERY USDC-quoted pool this token trades in, which is not the same as the
  /// one `pool` names: that field is only the deepest pool, and the DEX cell
  /// links it. So a token listed across two fee tiers reads higher here than
  /// the pool a reader clicks through to, and that is the intended figure.
  ///
  /// OPTIONAL, and the two ways it can be missing are not the same fact:
  ///
  ///   "0"       measured, and the pool saw no swaps. Most of the chain, most
  ///             days. This is data.
  ///   undefined the volume pass did not run for this build, so nobody looked.
  ///             This is the absence of data. Two builds land here, not one:
  ///             an index generated before the field existed, and a current one
  ///             run with the indexer's --skip-volume flag. Neither is a claim
  ///             about the chain, which is why nothing below names a cause.
  ///
  /// Rendering those identically would turn "we did not measure" into "nothing
  /// traded", which is a claim about the chain we have not earned. Every
  /// consumer keeps them apart, and nothing on the path from the index file to
  /// the cell is allowed to default one into the other.
  volume24hUsdc6?: string;
  /// Token metadata, resolved by the indexer from logo() or tokenURI().
  ///
  /// Absent is not a gap to be filled later: only about two thirds of tokens on
  /// Arc expose either selector, so for the rest there is no image and never
  /// will be. Every consumer has to render correctly without them.
  /// The 24-hour move as a percentage, and the shape of it, both computed on
  /// the SERVER from the index's price series - see lib/change24h.ts. The
  /// series itself is 60 points per token and never crosses; these two do.
  ///
  /// Null is the ordinary case rather than an error: it means the series cannot
  /// support a 24-hour claim, most often because the index pass is older than
  /// the window it would be describing. The column renders a dash.
  change24hPct?: number | null;
  spark24h?: number[] | null;
  image?: string | null;
  description?: string | null;
  links?: {x?: string; telegram?: string; website?: string};
};

type Sort = "marketCap" | "liquidity" | "volume24h" | "price" | "newest";

const SORTS: {id: Sort; label: string}[] = [
  {id: "marketCap", label: "Market cap"},
  {id: "liquidity", label: "Liquidity"},
  // "24h volume" verbatim, because components/BoardControls.tsx and the
  // launches table already name this exact quantity that way. A second wording
  // for the same number reads as a second number.
  {id: "volume24h", label: "24h volume"},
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

// ---------------------------------------------------------------------------
// Live prices
//
// The table above is rendered from an index pass, which is a snapshot: it only
// changes when the indexer is re-run, and it was 90 minutes behind the chain the
// day this was written. /api/live-prices closes that gap by replaying Uniswap v3
// Swap logs, and everything below layers its answers on top of the server-
// rendered rows rather than replacing them - so the first paint is the complete
// table, and the live layer only ever corrects two numbers in it.
//
// The shape follows potato.fm's live buy feed (web/lib/buys.ts): a manual poll
// rather than a subscription, a cursor that never advances past a failure, and a
// seed from the server that means a visitor is never staring at an empty table
// waiting for the first tick.
// ---------------------------------------------------------------------------

/// How often the browser asks the route. Deliberately SLOWER than the route's
/// own 10s refresh floor, because those two intervals do different jobs: the
/// route's decides how often the chain is read at all (once for everybody), and
/// this one only decides how quickly a reader is told. Arc mines about two
/// blocks a second, so a swap reaches the table within roughly 12 to 22 seconds
/// of landing. Faster would not change what a reader can perceive on a
/// 50-row table and would multiply requests against an RPC that answers 429
/// under load - which is the entire reason this goes through our own route.
const LIVE_POLL_MS = 12_000;

/// Backoff ceiling. A route that is down stays down for minutes, not seconds, so
/// the interval doubles per consecutive failure up to here (12s, 24s, 48s, 96s)
/// instead of pounding a failing endpoint every 12s for as long as the tab is
/// open. One success resets it.
const LIVE_BACKOFF_MAX_MS = 96_000;

/// How long a just-moved price stays marked. Long enough to catch the eye on a
/// glance, short enough that it is gone before the next poll can set it again.
const FLASH_MS = 4_000;

type LiveQuote = {
  priceUsdc6X18: string;
  marketCapUsdc6: string;
  block: number;
  /// Which way the price moved against the one the route held before it.
  /// Computed there, because the route holds the whole chain of prices (index
  /// price, then each swap) and the browser only ever sees the latest.
  ///
  /// Usually the reader's previous figure too, but not guaranteed: two swaps
  /// between polls arrive as one quote carrying the direction of the last leg
  /// only. It tints the flash, never the number.
  dir: number;
  /// Client-side counter, and the flash element's key: a changing key remounts
  /// that element, which is what makes the CSS animation replay on a SECOND
  /// update to the same row. Zero marks the backfill a page load starts with.
  seq: number;
  /// When this arrived in the browser, so a row that moved a minute ago does not
  /// flash again just because the reader paged back to it.
  at: number;
};

type LiveState = {
  quotes: Map<string, LiveQuote>;
  /// The block swaps have been followed to. Not a claim that every row is
  /// current as of it: a pool that has not traded has no quote at all.
  head: number;
  /// null until the first answer, so the UI can say "checking" instead of
  /// claiming to be live before it has spoken to anything.
  live: boolean | null;
  /// The earliest block the quotes are founded on, and 0 before the first walk
  /// finishes. Normally the block right after the index pass, which is what
  /// lets the line under the controls say "since the index pass"; higher only
  /// when the catch-up walk hit its page cap, and then that line names this
  /// block instead of claiming coverage it does not have.
  coveredFrom: number;
  indexBlock: number;
};

/// Whether the live layer really does reach back to the index pass.
///
/// Zero means no walk has finished yet, which is not a truncation and must not
/// read as one. The +1 is because coverage starts at the block AFTER the pass:
/// the pass itself priced everything up to and including its own block.
function reachesIndexPass(s: {coveredFrom: number; indexBlock: number}): boolean {
  return s.coveredFrom === 0 || s.coveredFrom <= s.indexBlock + 1;
}

const NO_QUOTES = new Map<string, LiveQuote>();

function useLivePrices(): LiveState {
  const [state, setState] = useState<LiveState>({
    quotes: NO_QUOTES,
    head: 0,
    live: null,
    coveredFrom: 0,
    indexBlock: 0,
  });

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    /// The highest block already applied. The route sends only what is newer, so
    /// a steady-state tick usually carries an empty list.
    let since = 0;
    let fails = 0;
    let seq = 0;
    /// The block this page's first real answer had been scanned to. It is what
    /// separates history from news: a swap at or below it happened before the
    /// reader arrived, so its price is a correction to a stale figure, while
    /// anything above it landed while they were watching.
    ///
    /// The boundary is approximate by one refresh interval, and deliberately so.
    /// This is the route's cursor, not the chain head, so a swap that landed in
    /// the up-to-ten seconds between the route's last scan and the page opening
    /// counts as news and flashes. That is at most a row or two, once, on a
    /// fresh load. Closing it would mean asking the chain for its head on every
    /// page load, which is a request per visitor to sharpen a highlight.
    ///
    /// Not "the first response", which was the first attempt at this and was
    /// wrong twice over. A cold route answers empty while its first chain read
    /// is still running, so the backfill actually arrives in the SECOND
    /// response, and treating batch one as the backfill would flash thirty rows
    /// at once a few seconds after load. Read the other way, "first batch that
    /// carried anything" is wrong too: a page that sits quiet for five minutes
    /// and then sees a genuine trade would swallow the one flash that mattered.
    /// A block height answers both, because it is the actual question.
    let openedAtBlock = 0;

    const schedule = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => void tick(), ms);
    };

    const tick = async () => {
      if (stopped) return;
      // A hidden tab is a tab nobody is reading, so no request goes out. The
      // timer is still rescheduled, and that is the load-bearing half: leaving
      // the loop for the visibility listener to restart looks equivalent and is
      // not, because that listener only fires on a TRANSITION. A tab that was
      // already hidden when this mounted never gets one, nor does one restored
      // from the back/forward cache, which may fire pageshow instead - and
      // under StrictMode's double mount the transition can land in the gap
      // between the first effect's cleanup and the second's listener. Any of
      // those would freeze the page at the prices it loaded with, silently and
      // for good. A no-op timer callback every twelve seconds is the price of
      // the loop being able to heal itself; the requests, which are the part
      // that costs anything, still stop.
      if (document.hidden) {
        schedule(LIVE_POLL_MS);
        return;
      }
      try {
        const res = await fetch(`/api/live-prices?since=${since}`, {cache: "no-store"});
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as {
          head?: number;
          indexBlock?: number;
          coveredFrom?: number;
          live?: boolean | null;
          quotes?: {
            address: string;
            priceUsdc6X18: string;
            marketCapUsdc6: string;
            block: number;
            dir: number;
          }[];
        };
        if (stopped) return;

        // Three states, carried through verbatim. null is the route saying it
        // has not finished its first chain read - a cold process, not a fault -
        // and collapsing it to either boolean would make the page either claim
        // to be live before it is or report an outage that is not happening.
        const live = json.live === true ? true : json.live === false ? false : null;
        // Only a `true` answer carries a real chain head. A cold route reports
        // the INDEX block as its head, and anchoring on that would mark the
        // whole backfill as news.
        if (openedAtBlock === 0 && live === true) openedAtBlock = json.head ?? 0;

        const coveredFrom = json.coveredFrom ?? 0;
        const indexBlock = json.indexBlock ?? 0;

        const now = Date.now();
        const incoming = (json.quotes ?? []).map((q) => ({
          address: q.address.toLowerCase(),
          priceUsdc6X18: q.priceUsdc6X18,
          marketCapUsdc6: q.marketCapUsdc6,
          block: q.block,
          dir: q.dir,
          // seq 0 renders the new value with no animation: right for a
          // correction, wrong for a trade somebody is watching for.
          seq: openedAtBlock > 0 && q.block > openedAtBlock ? ++seq : 0,
          at: now,
        }));
        for (const q of incoming) since = Math.max(since, q.block);
        fails = 0;

        setState((prev) => {
          if (incoming.length === 0) {
            // Nothing moved. Reuse the same Map so the merge memo downstream
            // does not rebuild 544 rows to change a block number in a caption.
            return {quotes: prev.quotes, head: json.head ?? prev.head, live, coveredFrom, indexBlock};
          }
          const quotes = new Map(prev.quotes);
          for (const q of incoming) {
            const held = quotes.get(q.address);
            // Monotonic in block height. Ordering is the one guarantee this
            // merge has to make: two instances, or a tick that overtakes a slow
            // one, must never walk a row backwards to an older price.
            if (held && held.block >= q.block) continue;
            quotes.set(q.address, q);
          }
          return {quotes, head: json.head ?? prev.head, live, coveredFrom, indexBlock};
        });
        // A cold route answers `null` while its first chain read is still
        // running. Waiting a full interval for it would make every deploy's
        // first page load sit on "checking" for twelve seconds. Measured cold
        // against the live index: `null` on the first poll, `true` on the next.
        //
        // Bounded by that first read, and the bound is no longer "a second or
        // two". The read is a catch-up walk of up to 24 pages, each of which
        // retries, so on a flapping endpoint `null` can hold for minutes and
        // this 3s interval runs for all of them. Each of those polls also parks
        // for the route's stale-serve timeout waiting on a walk it cannot help,
        // so a tab in that state holds one request open for about 2.5s out of
        // every 5.5. It costs the RPC nothing - the walk is shared and already
        // in flight - but it is a 3-second poll, not a one-off.
        schedule(live === null ? 3_000 : LIVE_POLL_MS);
      } catch {
        if (stopped) return;
        fails++;
        // Everything already merged stays merged. A failed poll costs freshness,
        // never data: the worst case is the table sitting at the last prices we
        // actually saw, which is still nearer the chain than the index pass it
        // was rendered from.
        setState((prev) => ({...prev, live: false}));
        schedule(Math.min(LIVE_POLL_MS * 2 ** fails, LIVE_BACKOFF_MAX_MS));
      }
    };

    const onVisibility = () => {
      // Straight to a tick rather than waiting out an interval, so a tab that
      // has been in the background for an hour is current by the time the eye
      // reaches it.
      if (!document.hidden) void tick();
    };
    document.addEventListener("visibilitychange", onVisibility);
    void tick();

    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return state;
}

/// The flash on a price that just moved.
///
/// Keyframes rather than a Tailwind transition, because a transition cannot
/// replay: two swaps in the same row twelve seconds apart would set the same
/// class twice and animate once. The remount forced by the changing key on the
/// span below is what makes the second one show.
///
/// Colours are the palette's own gain/loss/gold, reached through the CSS custom
/// properties because keyframes cannot see the Tailwind theme. The channel
/// triplets rather than the composed `var(--gain)` colours, because the resting
/// background is the same hue at 18% and `rgb(r g b / a)` is the only way to put
/// an alpha on a themed colour without restating it. They END on `--bone`, which
/// is what the cell inherits, so the element is already at its resting colour
/// when the animation stops and nothing jumps at the end - and that stays true
/// in light, where bone is #2B2B31 and the flash decays into a dark cell instead
/// of a pale one.
const TICK_CSS = `
.ark-tick {
  border-radius: 3px;
  padding: 2px 4px;
  margin: -2px -4px;
  animation-duration: 1.4s;
  animation-timing-function: ease-out;
}
.ark-tick-up { animation-name: ark-tick-up; }
.ark-tick-down { animation-name: ark-tick-down; }
.ark-tick-flat { animation-name: ark-tick-flat; }
@keyframes ark-tick-up {
  from { color: var(--gain); background-color: rgb(var(--gain-rgb) / 0.18); }
  to { color: var(--bone); background-color: rgb(var(--gain-rgb) / 0); }
}
@keyframes ark-tick-down {
  from { color: var(--loss); background-color: rgb(var(--loss-rgb) / 0.18); }
  to { color: var(--bone); background-color: rgb(var(--loss-rgb) / 0); }
}
@keyframes ark-tick-flat {
  from { color: var(--gold); background-color: rgb(var(--gold-rgb) / 0.18); }
  to { color: var(--bone); background-color: rgb(var(--gold-rgb) / 0); }
}
@media (prefers-reduced-motion: reduce) {
  .ark-tick { animation: none; }
}
`;

/// The price cell: the only figure on this page that moves on its own.
function LivePrice({value, quote}: {value: string; quote: LiveQuote | undefined}) {
  // Reading the clock during render is deliberate and the effect is cosmetic:
  // the alternative is a timer per row to take the class off again. A row whose
  // flash has expired simply renders as a plain number the next time anything
  // re-renders it, which the poll guarantees within LIVE_POLL_MS.
  const fresh = quote !== undefined && quote.seq > 0 && Date.now() - quote.at < FLASH_MS;
  if (!fresh) return <>{formatTokenPrice(value)}</>;
  const dir =
    quote.dir > 0 ? "ark-tick-up" : quote.dir < 0 ? "ark-tick-down" : "ark-tick-flat";
  return (
    <span key={quote.seq} className={`ark-tick ${dir}`}>
      {formatTokenPrice(value)}
    </span>
  );
}

/// The 24-hour move.
///
/// GREEN AND RED, and the sign as well. Colour alone is not a reading for the
/// eight percent of men who cannot separate those two hues, and this is a
/// column of numbers where the direction is the whole point - so the arithmetic
/// sign carries it and the colour reinforces it.
///
/// A dash, never a zero, when the series could not support the claim. "0.00%"
/// says the price did not move; a dash says nobody looked.
function Change24h({pct}: {pct: number | null}) {
  if (pct === null) return <span className="text-muted">-</span>;
  const up = pct >= 0;
  return (
    <span className={up ? "text-gain" : "text-loss"}>
      {up ? "+" : ""}
      {pct.toFixed(2)}%
    </span>
  );
}

/// Twenty-four hours of price as a 64x20 line.
///
/// NO AXES AND NO SCALE, deliberately. The points arrive normalised to their own
/// min and max, so this draws a SHAPE - the question it answers is "what did the
/// last day look like", and the figure beside it answers "by how much". Giving
/// it a scale it cannot label would invite reading a height off it.
///
/// `preserveAspectRatio="none"` because the box is fixed and the line should
/// fill it rather than letter-box inside it, and `vectorEffect` so the stroke
/// stays 1.25px after that stretch rather than being scaled with the geometry.
function Spark({points, up}: {points: number[] | null; up: boolean}) {
  if (!points || points.length < 2) return null;
  const W = 64;
  const H = 20;
  const PAD = 2;
  const d = points
    .map((v, i) => {
      const x = (i / (points.length - 1)) * W;
      // 1 - v because SVG y grows downward and these are normalised with 1 as
      // the high price.
      const y = PAD + (1 - v) * (H - PAD * 2);
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width={W}
      height={H}
      preserveAspectRatio="none"
      aria-hidden="true"
      className={`block ${up ? "text-gain" : "text-loss"}`}
    >
      <path
        d={d}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/// Copy a row's contract address.
///
/// A BUTTON, NOT PART OF THE ROW LINK. The whole token cell is an anchor to the
/// token's page, and an anchor inside an anchor is invalid markup that browsers
/// resolve by guessing. So this sits outside it in the same cell, and stops the
/// click from reaching the row.
///
/// It says what happened. A copy control that looks identical before and after
/// leaves the reader to test it by pasting somewhere, so the icon swaps to a
/// tick for a second and the accessible name changes with it.
function CopyCell({address}: {address: string}) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1_200);
    return () => clearTimeout(t);
  }, [done]);

  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        void navigator.clipboard.writeText(address).then(
          () => setDone(true),
          () => setDone(false)
        );
      }}
      aria-label={done ? "Contract address copied" : `Copy contract address ${address}`}
      title={address}
      className="shrink-0 rounded p-1 text-muted/40 opacity-0 transition
        hover:text-gold-hi focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2
        focus-visible:outline-offset-1 focus-visible:outline-gold-hi group-hover/row:opacity-100"
    >
      {done ? (
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M3 8.5l3.5 3.5L13 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : (
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
          <path d="M10.5 3.5A1.5 1.5 0 009 2H3.5A1.5 1.5 0 002 3.5V9a1.5 1.5 0 001.5 1.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      )}
    </button>
  );
}

export function TokenIndex({rows: indexRows}: {rows: ArcTokenRow[]}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("marketCap");
  const [page, setPage] = useState(1);
  const searchId = useId();
  const sortId = useId();

  const live = useLivePrices();

  // The server-rendered rows with live prices folded in, and the ONLY place the
  // two are joined. Everything below - search, sort, paging, the cells - reads
  // `rows` and cannot tell which figures came from where, which is what keeps
  // the live layer from needing its own copy of any of that. A row whose pool
  // has not traded is passed through by reference, so the common case allocates
  // nothing.
  //
  // Price and market cap ONLY. Liquidity moves on every swap too, and could be
  // rolled forward from the same logs, but mints and burns move it without a
  // swap: a figure maintained from swaps alone would drift away from the pool
  // silently and there would be nothing on screen to say so. 24h volume is
  // worse - a trailing window cannot be advanced without also expiring its far
  // edge, and the indexer sums it across every USDC pool a token trades in while
  // this only follows the deepest one. Both stay at what the index measured, and
  // the line under the controls says so.
  const rows = useMemo(() => {
    if (live.quotes.size === 0) return indexRows;
    return indexRows.map((r) => {
      const q = live.quotes.get(r.address.toLowerCase());
      return q
        ? {...r, priceUsdc6X18: q.priceUsdc6X18, marketCapUsdc6: q.marketCapUsdc6}
        : r;
    });
  }, [indexRows, live.quotes]);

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
    // An unmeasured row is not a zero-volume row, but an ordering has to put it
    // somewhere, and the honest place is in with the zeros: it joins that tie
    // and is then ranked inside it by market cap, exactly as a measured zero is.
    // Not below them - there is no rank an unmeasured value has earned, so it
    // gets the same one a zero gets. Ordering is the ONE place the two are
    // treated alike. This default lives HERE, inside the comparator, and nowhere
    // near the data path: the cell still tells them apart, and it can only do
    // that because page.tsx forwards the field bare instead of normalising it to
    // "0" on the way in.
    const vol = (r: ArcTokenRow) => r.volume24hUsdc6 ?? "0";

    const by: Record<Sort, (a: ArcTokenRow, b: ArcTokenRow) => number> = {
      marketCap: (a, b) => cmpBig(b.marketCapUsdc6, a.marketCapUsdc6),
      liquidity: (a, b) => cmpBig(b.liquidityUsdc6, a.liquidityUsdc6),
      // Most of Arc does not trade on a given day, so this sort is a short head
      // of real numbers sitting on a very long tail that all ties at zero. The
      // tail is the design problem, not an edge case: with only the address
      // tie-break under it, everything past the traded rows would be several
      // hundred $0 rows in an order that looks arbitrary because it IS
      // arbitrary, and the sort would read as broken.
      //
      // So ties fall back to market cap, this table's default ordering, which
      // is the most useful thing an untraded row can be ranked by. The address
      // tie-break in the sort() call below still runs last, so equal rows stay
      // put across re-renders.
      volume24h: (a, b) =>
        cmpBig(vol(b), vol(a)) || cmpBig(b.marketCapUsdc6, a.marketCapUsdc6),
      price: (a, b) => cmpBig(b.priceUsdc6X18, a.priceUsdc6X18),
      // Block height stands in for age. There is no timestamp in the index and
      // Arc runs at a steady ~0.5s per block, so ordering by block IS ordering
      // by age exactly; only the conversion to a wall-clock duration is missing.
      newest: (a, b) => b.createdBlock - a.createdBlock,
    };
    // Tie-break on address so equal rows keep a stable order across re-renders.
    return [...kept].sort((a, b) => by[sort](a, b) || a.address.localeCompare(b.address));
  }, [rows, deferred, sort]);

  // Counted from the rows themselves so the sentence under the sort control can
  // never drift away from the column beside it. Over `rows`, not `visible`: the
  // fact being stated is about the index, and recomputing it per keystroke
  // would make the line twitch while somebody types.
  const volumeStats = useMemo(() => {
    let measured = false;
    let traded = 0;
    for (const r of rows) {
      if (r.volume24hUsdc6 === undefined) continue;
      measured = true;
      if (BigInt(r.volume24hUsdc6) > 0n) traded++;
    }
    return {measured, traded};
  }, [rows]);

  const sortLabel = SORTS.find((o) => o.id === sort)?.label ?? sort;

  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  // Clamp on the way out instead of resetting from an effect. The search box is
  // deferred, so `visible` lags `query` by a render: an effect that noticed the
  // result set had shrunk would fire AFTER a paint of page 6 of a 3-row filter.
  // The handlers below still reset to 1 on their own, because landing back on
  // page 1 is what a reader expects from a new search - the clamp is what makes
  // an out-of-range page impossible to render at all. Never write this back
  // into state; `page` stays the raw intent.
  const current = Math.min(page, pageCount);
  /// Symbols claimed by more than one token in the WHOLE index, not just this
  /// page. Computed over `rows` deliberately: a second $USDC three pages away is
  /// exactly the case the address is there to expose, and scoping this to the
  /// visible page would hide the collision on both of them whenever they did not
  /// happen to be shown together.
  ///
  /// Case-folded, because "usdc" and "USDC" are the same claim to a reader.
  const duplicateSymbols = useMemo(() => {
    const seen = new Map<string, number>();
    for (const r of rows) {
      const k = (r.symbol || "?").toLowerCase();
      seen.set(k, (seen.get(k) ?? 0) + 1);
    }
    return new Set([...seen].filter(([, n]) => n > 1).map(([k]) => k));
  }, [rows]);

  const start = (current - 1) * PAGE_SIZE;
  const pageRows = visible.slice(start, start + PAGE_SIZE);

  return (
    <>
      {/* Hoisted into <head> and deduped by href, so the keyframes exist once
          however many rows are flashing. Kept in this file rather than in
          globals.css because it is part of this component and meaningless
          without it. */}
      <style href="ark-live-tick" precedence="default">
        {TICK_CSS}
      </style>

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
            className="w-[240px] rounded-[4px] border border-line bg-[var(--surface-2)] px-3 py-2 text-[13px] text-bone
              placeholder:text-muted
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

      {/* What is live and what is not, in one line, because the page above it
          states a block number and an "indexed 2h ago" and a reader who is now
          watching a price move needs to know which of these figures that block
          still governs.

          It names the block rather than a relative time on purpose: the block is
          what was actually established, it does not need a clock ticking beside
          it to stay true, and it lines up with the provenance line above the
          table that names the INDEX block. Two block numbers that differ is the
          honest picture - one for what was measured in a pass, one for how far
          swaps have been followed since.

          "Following swaps to" and not "live at": a pool that has not traded
          since the index pass has no live quote at all, and its row is still the
          index's figure. Saying the table is live as of a block would claim
          every row had been checked at it. */}
      <p className="mt-3 flex flex-wrap items-center gap-x-2 text-[12px] text-muted">
        <span
          aria-hidden
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
            live.live === null ? "bg-muted/40" : live.live ? "bg-gain" : "bg-loss"
          }`}
        />
        {live.live === null ? (
          <span>Checking for new swaps.</span>
        ) : live.live === false ? (
          <span>
            {live.head > 0 ? (
              <>
                Live updates are failing, retrying. Swaps were followed to block{" "}
                {live.head.toLocaleString("en-US")}
                {live.quotes.size > 0
                  ? `, updating ${live.quotes.size} price${live.quotes.size === 1 ? "" : "s"}`
                  : ""}
                ; every other figure is from the index pass.
              </>
            ) : (
              <>Live updates are unavailable, retrying. Every figure below is from the index pass.</>
            )}
          </span>
        ) : (
          <span>
            Following swaps to block {live.head.toLocaleString("en-US")}
            {(() => {
              // "since the index pass" is only said when the catch-up walk
              // actually reached it. If it stopped at its page cap there is a
              // stretch nobody read, and both the count and the "nothing traded"
              // wording would be understating themselves by exactly the pools
              // that traded inside the part we skipped.
              const since = reachesIndexPass(live)
                ? "the index pass"
                : `block ${live.coveredFrom.toLocaleString("en-US")}`;
              return live.quotes.size > 0
                ? ` · ${live.quotes.size} price${live.quotes.size === 1 ? "" : "s"} updated since ${since}`
                : ` · nothing has traded since ${since}`;
            })()}
            . Price and market cap follow new swaps; liquidity, 24h volume and the token list
            itself are from the index pass.
          </span>
        )}
      </p>

      {/* The one line that keeps this sort from reading as a bug.
          Sorted by volume, the table is a handful of real rows over a screen
          of "$0", and a reader who is not told why assumes the column failed
          to load. Named here, under the control that caused it and above the
          first row of zeros, it is the finding instead: almost nothing on Arc
          trades on a given day.

          Only while the volume sort is active. The column carries the same
          fact permanently, and a caveat that never goes away stops being read.

          The wording deliberately does NOT say "in the last 24 hours". The
          column header says 24h because that is what the indexer's field is
          called, and inheriting a name is not the same as asserting a
          measurement: the sampling window is the indexer's to define, it is not
          visible from here, and a sentence stating a window we did not check is
          the exact kind of confident prose this codebase keeps getting wrong.
          "Show any volume" is true whatever the window turns out to be. */}
      {sort === "volume24h" && (
        <p className="mt-3 text-[12px] text-muted">
          {volumeStats.measured
            ? `${volumeStats.traded.toLocaleString("en-US")} of ${rows.length.toLocaleString(
                "en-US"
              )} indexed tokens show any volume. The rest tie at zero and hold market cap order below them.`
            : "This index build carries no volume figures, so every row reads n/a and the order below is by market cap."}
        </p>
      )}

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
        //
        // `relative` is preventative rather than a fix for anything visible
        // here, and it is worth the word because the failure it forecloses is
        // silent. An absolutely positioned box is clipped by an ancestor
        // scroller only when that scroller is its containing block, and a
        // static one is not - so the `sr-only` caption below resolves against
        // the initial containing block and is not held inside this element at
        // all. It happens to sit at the table's left edge, so today it lands at
        // x=40 and costs nothing. The identical pattern on /launches, where the
        // sr-only spans sat in the LAST column, put them at x=520 and gave that
        // page 201px of document overflow at a 320px viewport. Anything
        // absolutely positioned that is added to a right-hand column of this
        // table would do the same. Measured on both pages.
        <div className="relative mt-6 overflow-x-auto rounded-[8px] border border-line bg-card">
          {/* 800: the long-standing 720 floor plus an allowance for the seventh
              column, 24h volume, at roughly the width of the numeric columns
              beside it. An allowance, not a measurement.

              The history is worth keeping because it points the wrong way
              twice. The floor once went DOWN to 680 on the belief that a column
              had been removed, when the venue column was still here and the
              token cell had just grown about 40px for the avatar. And the floor
              is not usually what binds at all: the token cell's own
              min-w-[300px] is, so this number only has to keep the numeric
              columns from crushing before the container starts scrolling. */}
          <table className="w-full min-w-[800px] border-collapse text-[13px]">
            <caption className="sr-only">
              Tokens on Arc with a Uniswap v3 pool quoted in USDC, sorted by{" "}
              {/* The label, not the raw id, which would read out as
                  "sorted by volume24h". */}
              {sortLabel.toLowerCase()}, page {current} of {pageCount}
            </caption>
            <thead>
              {/* THE TABLE HAS A GROUND NOW. It used to sit directly on --page with only
                a hairline border, so the whole block read as unbounded text and the
                border was doing all the work of saying "this is one object" - which
                a 1px line at this contrast cannot.

                bg-card is the same surface every card on the board stands on, so
                the table now belongs to the same set rather than being the one
                region of the site drawn straight onto the page. The header keeps
                --surface-2, which is DARKER than card in dark and lighter in light:
                either way it recedes from the rows, which is what a header should
                do when the rows are the content. */}
              <tr className="border-b border-line bg-[var(--surface-2)] text-[11px] uppercase tracking-[0.08em] text-muted">
                <th scope="col" className="px-4 py-3 text-right font-medium w-[56px]">#</th>
                <th scope="col" className="px-4 py-3 text-left font-medium">Token</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Price</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">24h</th>
                <th scope="col" className="px-4 py-3 text-right font-medium w-[76px]">Last 24h</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Market cap</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Liquidity</th>
                {/* Volume sits after liquidity, not between price and market
                    cap. Two reasons, and they agree: it is the other
                    pool-derived fact, so it belongs next to liquidity rather
                    than next to a supply-derived one, and it is the column that
                    is empty for most rows, so it must not push itself between
                    the two numbers people actually came to read. */}
                <th scope="col" className="px-4 py-3 text-right font-medium">24h volume</th>
              </tr>
            </thead>
            {/* The row hover was `bg-[#1B1E24]/60`, and the Tailwind opacity
                modifier does not survive an arbitrary `var()`, so the 60% moves
                into color-mix rather than being quietly dropped. Worth keeping:
                the composite measures 1.33:1 against the page in dark and
                1.063:1 in light. Dark's figure was 1.067 until the Hairline
                palette turned `surface-2` the right way up: the hover used to be
                a barely-there DARKENING and is now a real lift - it
                just lifts by darkening on one and by lightening on the other.
                Full opacity would give 1.11 and 1.11, which is the header's own
                weight, and a hover landing exactly on the header colour reads as
                a stuck row. */}
            <tbody>
              {pageRows.map((r, i) => (
                <tr key={r.address} className="group/row border-b border-line/60 last:border-0 hover:bg-[color-mix(in_srgb,var(--surface-2)_60%,transparent)]">
                  {/* Rank across the whole sorted list, not within the page. A
                      second page restarting at 1 would make the column
                      meaningless and the sort look broken. */}
                  <td className="px-4 py-3 text-right tabular-nums text-muted">{start + i + 1}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1">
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
                      {/* THE VENUE RIDES ON THE AVATAR NOW. It had a column of
                          its own reading "Uniswap v3" on every single row - a
                          full column width to say the same four characters 534
                          times. As a corner badge it costs nothing and still
                          distinguishes the row that is NOT Uniswap v3 on the day
                          one exists, which is the only day the field matters.
                          The pool link and the exact fee tier survive in the
                          title, and on the token's own page. */}
                      <span className="relative shrink-0">
                        <TokenAvatar
                          src={r.image ?? null}
                          symbol={r.symbol || "?"}
                          address={r.address}
                          size={28}
                        />
                        <span
                          title={`Uniswap v3 pool ${r.pool}, ${(r.fee / 10_000).toFixed(r.fee % 10_000 === 0 ? 0 : 2)}% fee`}
                          className="absolute -bottom-0.5 -right-0.5 rounded-[3px] border border-line bg-page px-1 text-[7px] font-medium uppercase leading-[1.5] tracking-[0.04em] text-muted"
                        >
                          V3
                        </span>
                      </span>
                      <span className="flex min-w-0 items-baseline gap-2">
                        <span className="font-medium text-bone group-hover:text-gold-hi">{r.symbol || "?"}</span>
                        <span className="truncate max-w-[180px] text-[12px] text-muted">{r.name}</span>
                      </span>
                      {/* THE ADDRESS MOVED TO HOVER, AND NOT ENTIRELY.
                          It used to sit on every row, and it was not decoration:
                          it is the only thing here that cannot be faked. Twenty
                          rows call themselves USDC, two of them in the visible
                          top ten on the 2026-08-29 index, and by construction
                          none of them is the chain's own USDC - 0x3600 is the
                          quote side of every pool here, so it is never itself an
                          indexed token.

                          Hiding it behind a pointer would have given that
                          defence away exactly when it is needed, which is while
                          someone is SCANNING. So it is hidden only where the
                          symbol is unambiguous: a symbol that appears more than
                          once in this index keeps its address visible on every
                          one of its rows, permanently. The clean 500-odd rows
                          get the room back; the dozen that are actually
                          confusable keep the thing that tells them apart. */}
                      {duplicateSymbols.has((r.symbol || "?").toLowerCase()) ? (
                        <span
                          title={r.address}
                          className="ml-auto shrink-0 text-[11px] tabular-nums text-gold"
                        >
                          {r.address.slice(0, 6)}...{r.address.slice(-4)}
                        </span>
                      ) : (
                        <span
                          title={r.address}
                          className="ml-auto shrink-0 text-[11px] tabular-nums text-muted/0 transition-colors group-hover/row:text-muted"
                        >
                          {r.address.slice(0, 6)}...{r.address.slice(-4)}
                        </span>
                      )}
                    </a>
                    <CopyCell address={r.address} />
                    </div>
                  </td>
                  {/* The live cell. The value itself is already merged into
                      `r` above; this only decides whether it arrived recently
                      enough to be worth marking. */}
                  <td className="px-4 py-3 text-right tabular-nums">
                    <LivePrice
                      value={r.priceUsdc6X18}
                      quote={live.quotes.get(r.address.toLowerCase())}
                    />
                  </td>
                  {/* THE MOVE AND ITS SHAPE, side by side. Both come from the
                      same guard, so a row can never carry a line without a
                      figure or a figure without a line - see lib/change24h.ts
                      for why either can be absent. */}
                  <td className="px-4 py-3 text-right tabular-nums">
                    <Change24h pct={r.change24hPct ?? null} />
                  </td>
                  <td className="px-4 py-2">
                    <Spark points={r.spark24h ?? null} up={(r.change24hPct ?? 0) >= 0} />
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-bone">
                    {formatCompactUsd(BigInt(r.marketCapUsdc6))}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-muted">
                    {formatCompactUsd(BigInt(r.liquidityUsdc6))}
                  </td>
                  {/* Volume, and mostly the absence of it. Three states, kept
                      apart on purpose:

                      absent    the volume pass did not run for this build, so
                                nobody looked. Reads "n/a". It must never read
                                "$0": that would turn a gap in our data into a
                                claim about the chain. The tooltip says only
                                that, and deliberately not WHY: an old index and
                                a --skip-volume run both land here, and naming
                                the wrong one is the same overreach as "$0".
                      zero      measured, no swaps. Reads "$0", dimmed, because
                                this is the common case and a full-weight screen
                                of "$0" reads as a table that failed rather than
                                a chain that is quiet.
                      traded    the real number, in muted rather than bone, the
                                same call the launches table makes: volume is
                                context for the market cap beside it, not a
                                headline of its own.

                      Zero is BigInt(v) === 0n, not v === "0", so the string form
                      of the amount cannot change the reading. Real sub-dollar
                      volume never falls into the zero bucket either:
                      formatCompactUsd renders it "<$1". */}
                  <td className="px-4 py-3 text-right tabular-nums">
                    {r.volume24hUsdc6 === undefined ? (
                      <span
                        className="text-muted/40"
                        title="Not measured: this index build carries no volume figures"
                      >
                        n/a
                      </span>
                    ) : BigInt(r.volume24hUsdc6) === 0n ? (
                      <span className="text-muted">$0</span>
                    ) : (
                      <span className="text-muted">{formatCompactUsd(BigInt(r.volume24hUsdc6))}</span>
                    )}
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
          <p className="text-[12px] text-muted">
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
