"use client";

import {useEffect, useState} from "react";

import {formatCompactUsd, formatTokenPrice} from "@/lib/arc";
import {
  FRESHNESS_SENTENCE,
  FRESHNESS_WORD,
  freshness,
  type Freshness,
  type LiveQuote,
  type LiveState,
} from "@/lib/arcLive";
import {IndexAge} from "@/components/IndexAge";

/* --------------------------------------------------------------------------- *
 * The two figures on the Arc token page that move on their own.
 *
 * app/arc-token/[address] is rendered entirely from public/arc-tokens.json, a
 * snapshot written by a manual `npm run index:arc`, so every number on it is as
 * old as the last pass - four days, the day this was written, with the header
 * saying so in red. Price and market cap are the two that a reader would be
 * actively misled by, and they are also the two that /api/live-prices already
 * corrects for the whole index. That route existed before this file and was
 * wired only into /tokens; nothing here reads the chain that the list page was
 * not already reading.
 *
 * SO THE COST OF THIS IS ZERO UPSTREAM REQUESTS. The route holds ONE cursor for
 * the whole process and reads the chain at most once per ten seconds however
 * many pages, tabs or tokens are open, because Uniswap v3's Swap topic is the
 * same on every pool and it sweeps the chain by topic with no address filter.
 * This page asks the same route for the same answer and keeps the one row it
 * cares about.
 *
 * WHAT IT DOES NOT FIX, and the page must therefore keep saying: liquidity and
 * 24h volume. Neither is derivable from a Swap log's sqrtPriceX96, liquidity
 * would be a `balanceOf` per viewer - an eth_call, the method Arc meters
 * separately and has been observed refusing chain-wide - and volume is a
 * twenty-page log walk per pool. Both stay on the snapshot, and the stats card
 * carries a line that says which of its figures are index-aged.
 *
 * ONE POLLER FOR THE WHOLE PAGE. The price sits in the header and the market cap
 * in a card several hundred pixels below it, so two components need the same
 * answer from two places in the tree. A hook each would be two fetches every
 * twelve seconds for one row of data. A module-scope store with a subscriber set
 * is what avoids that without threading a provider through a server component's
 * JSX: the poller starts on the first subscriber and stops with the last.
 * --------------------------------------------------------------------------- */

/// How often the browser asks the route, matching components/TokenIndex.tsx.
/// Deliberately slower than the route's own 10s refresh floor, because the two
/// intervals do different jobs: that one decides how often the chain is read at
/// all, once for everybody, and this one only decides how quickly a reader is
/// told.
const LIVE_POLL_MS = 12_000;

/// Backoff ceiling, doubling per consecutive failure (12s, 24s, 48s, 96s). A
/// route that is down stays down for minutes, and a tab left open should not
/// pound it every twelve seconds for all of them. One success resets it.
const LIVE_BACKOFF_MAX_MS = 96_000;

/// The state, the five-way freshness verdict and the copy for each are all in
/// lib/arcLive.ts, deliberately: they are the part of this that decides what the
/// page is allowed to claim, and they belong somewhere a test can reach without
/// a renderer. What is left here is the poll and the markup.
const EMPTY: LiveState = {quotes: new Map(), live: null, coveredFrom: 0, indexBlock: 0};

/* ------------------------------ the shared poller -------------------------- */

let snapshot: LiveState = EMPTY;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
let running = false;
/// The highest block already applied. The route sends only what is newer, so a
/// steady-state tick usually carries an empty list.
let since = 0;
let fails = 0;

function publish(next: LiveState): void {
  snapshot = next;
  for (const l of listeners) l();
}

function schedule(ms: number): void {
  clearTimeout(timer);
  timer = setTimeout(() => void tick(), ms);
}

async function tick(): Promise<void> {
  if (!running) return;
  // A hidden tab is a tab nobody is reading, so no request goes out. The timer
  // is still rescheduled, and that is the load-bearing half: leaving the loop
  // for the visibility listener to restart looks equivalent and is not, because
  // that listener only fires on a TRANSITION, and a tab that was already hidden
  // when this mounted never gets one. That would freeze the page at the price it
  // loaded with, silently and for good.
  if (document.hidden) {
    schedule(LIVE_POLL_MS);
    return;
  }
  try {
    const res = await fetch(`/api/live-prices?since=${since}`, {cache: "no-store"});
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as {
      indexBlock?: number;
      coveredFrom?: number;
      live?: boolean | null;
      quotes?: {address: string; priceUsdc6X18: string; marketCapUsdc6: string; block: number}[];
    };
    if (!running) return;

    const live = json.live === true ? true : json.live === false ? false : null;
    const incoming = json.quotes ?? [];
    for (const q of incoming) since = Math.max(since, q.block);
    fails = 0;

    const quotes = incoming.length === 0 ? snapshot.quotes : new Map(snapshot.quotes);
    for (const q of incoming) {
      const address = q.address.toLowerCase();
      const held = quotes.get(address);
      // Monotonic in block height. Ordering is the one guarantee this merge has
      // to make: a tick that overtakes a slow one must never walk the figure
      // backwards to an older price.
      if (held && held.block >= q.block) continue;
      quotes.set(address, {
        priceUsdc6X18: q.priceUsdc6X18,
        marketCapUsdc6: q.marketCapUsdc6,
        block: q.block,
      });
    }
    publish({
      quotes,
      live,
      coveredFrom: json.coveredFrom ?? 0,
      indexBlock: json.indexBlock ?? 0,
    });
    // A cold route answers null while its first chain read is still running, and
    // that read is a catch-up walk of up to 24 retried pages, so waiting a full
    // interval for it would leave every deploy's first page load on "checking".
    schedule(live === null ? 3_000 : LIVE_POLL_MS);
  } catch {
    if (!running) return;
    fails++;
    // Whatever was merged stays merged. A failed poll costs freshness, never
    // data: the worst case is the page sitting at the last price we actually
    // saw, which is still nearer the chain than the snapshot it was rendered
    // from - which is precisely why the qualifier below names the quote's own
    // block rather than reverting to the index line.
    publish({...snapshot, live: false});
    schedule(Math.min(LIVE_POLL_MS * 2 ** fails, LIVE_BACKOFF_MAX_MS));
  }
}

function onVisibility(): void {
  // Straight to a tick rather than waiting out an interval, so a tab that has
  // been in the background for an hour is current by the time the eye reaches
  // it.
  if (!document.hidden) void tick();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!running) {
    running = true;
    document.addEventListener("visibilitychange", onVisibility);
    void tick();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    running = false;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}

/// The shared state, and the quote for one token out of it.
///
/// The quotes map is NOT reset when the last subscriber leaves. A reader who
/// navigates between two token pages keeps the prices already learned, and
/// `since` keeps its cursor, so the second page costs the route nothing it was
/// not already going to do.
function useLive(): LiveState {
  const [state, setState] = useState<LiveState>(snapshot);
  useEffect(() => subscribe(() => setState(snapshot)), []);
  return state;
}

/* --------------------------------- rendering ------------------------------- */

/// Tailwind classes, so this map stays with the markup while its four siblings
/// live in lib/arcLive.ts.
///
/// NOT `gain` for the healthy states, and the reason is the six inches between
/// this dot and the price. On /tokens a green tick means a price went UP - that
/// is what the flash keyframes in components/TokenIndex.tsx paint - and a reader
/// carrying that association to a green dot sitting beside a single large number
/// would read it as direction rather than as feed health. This dot never says
/// anything about direction, so it is painted in the site's accent, which
/// carries no such reading: gold for the two states where the figure IS the
/// chain's current answer, one because a swap just set it and the other because
/// no swap has. `loss` survives for the one genuine fault, where red is worth
/// its ink and the words "not updating" sit immediately beside it - and where
/// IndexAge's own "- stale" has already established that on this line red means
/// old rather than down.
const DOT: Record<Freshness["kind"], string> = {
  live: "bg-gold",
  lost: "bg-loss",
  checking: "bg-muted/40",
  untraded: "bg-gold",
  index: "bg-muted/40",
};

/// The price, and one line saying how old it is.
///
/// Both halves in one component on purpose: they are a single claim, and a
/// figure that could come from either of two sources with a qualifier rendered
/// somewhere else is exactly how a stale number ends up wearing a fresh label.
export function LiveTokenPrice({
  token,
  indexPriceX18,
  indexBlock,
  generatedAt,
}: {
  token: string;
  indexPriceX18: string;
  indexBlock: number;
  generatedAt?: string;
}) {
  const state = useLive();
  const quote = state.quotes.get(token.toLowerCase());
  const f = freshness(state, quote);
  const price = quote ? quote.priceUsdc6X18 : indexPriceX18;
  const block = f.kind === "index" ? indexBlock : f.block;

  return (
    <>
      {/* formatTokenPrice, never PriceChart's formatPrice. They take different
          scales - 1e24 here, 1e18 there - and feeding this value to that one
          renders a $0.002 token as $2,026.61. */}
      <p className="mt-1.5 text-[30px] leading-none tabular-nums text-bone">
        {formatTokenPrice(price)}
      </p>
      <p className="mt-2 flex items-center justify-end gap-1.5 text-[11px] text-muted/70">
        <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT[f.kind]}`} />
        <span title={FRESHNESS_SENTENCE[f.kind]}>
          block {block.toLocaleString("en-US")}
          {f.kind === "index" ? (
            // The original line, unchanged, and still the fallback. It is the
            // only one of the five that has nothing but the snapshot behind it,
            // and IndexAge is what turns that into red text past a day.
            generatedAt ? (
              <>
                {" · "}
                <IndexAge iso={generatedAt} />
              </>
            ) : null
          ) : (
            <>{` · ${FRESHNESS_WORD[f.kind]}`}</>
          )}
        </span>
      </p>
      {/* The dot and the four words are decoration to a screen reader, which
          gets the sentence instead. Polite, because it changes under the reader
          rather than in response to anything they did. */}
      <span aria-live="polite" className="sr-only">
        {FRESHNESS_SENTENCE[f.kind]}
      </span>
    </>
  );
}

/// The market cap, from the same quote as the price above it.
///
/// It has to move WITH the price and cannot be left on the snapshot while the
/// price goes live: a cap is the price times a supply the page prints two stats
/// along, so a reader can multiply, and two figures that no longer agree read as
/// a bug in the one thing this page is for. The route computes it the way the
/// indexer does, digit for digit, so an untraded pool's cap does not shift by a
/// unit the moment the live layer touches it.
export function LiveMarketCap({token, indexCapUsdc6}: {token: string; indexCapUsdc6: string}) {
  const state = useLive();
  const quote = state.quotes.get(token.toLowerCase());
  return <>{formatCompactUsd(BigInt(quote ? quote.marketCapUsdc6 : indexCapUsdc6))}</>;
}
