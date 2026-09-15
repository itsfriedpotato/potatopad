import {parseAbi, parseAbiItem, type PublicClient} from "viem";

import {
  ARC_SECONDS_PER_BLOCK,
  LISTING_SYMBOL_READS_MAX,
  LISTING_WINDOW_MINUTES,
  V3_FACTORY,
  V4_POOL_MANAGER,
} from "../config";
import {read} from "../rpc";
import type {Check} from "../types";
import {decodeSymbol, entryFor, matchSymbol, QUOTE_ASSET} from "../watchlist";
import {noteFirstSeen, peekFirstSeen, seenStatus} from "../alerts/seen";

/// New pairs and new tokenized-asset listings on Arc.
///
/// 🔴 WHY THE ISSUER MONITOR IS NOT SIMPLY DEPLOYED HERE. The operator pointed
/// at `origin/codex/arc-issuer-monitor`, which does contain a full new
/// pair/stock tracker: ~7,700 lines, 371 tests, SQLite checkpoints, signed trust
/// manifests, V3 and V4 discovery. It cannot run against this chain, and not by
/// accident. Its `config/network.v1.json` ships `status:
/// "awaiting-mainnet-verification"`, `chainId: null`, `publicMainnet: false`,
/// and `npm run ingest` exits rather than create a database. More pointedly, its
/// `src/markets.mjs` validates venues with
///
///     !['0', '5042', '5042002'].includes(manifest.chainId)
///
/// which BLOCKLISTS chain 5042 - the chain this panel watches. It is a research
/// application deliberately gated off production. So what is reused is the part
/// that is portable and load-bearing: its watchlist, its `matchSymbol` rule, its
/// `PoolCreated` decode, and above all its live-versus-historical discipline.
/// See lib/watchlist.ts for the list and the matcher.
///
/// 🔴 THE FILTER IS THE FEATURE. Arc created 298 pools in the 10.7 hours
/// measured on 2026-09-15: 28 an hour, 668 a day. An alert on "a new pair" would
/// fire every two minutes forever and be muted within the hour. What the
/// operator asked to hear about is a new STOCK or FX listing, so only a
/// watchlist match is loud. The raw rate is still shown on the panel, where a
/// number belongs when it is information rather than an incident.

/// 🔴 TYPED EVENTS, SO THE NODE DOES THE FILTERING AND VIEM DOES THE DECODING.
/// The first version asked for every log from each venue address and sifted them
/// here. The V4 PoolManager emits Swap and ModifyLiquidity constantly, so a 45
/// minute window pulled 275 logs to find 5 pools, and the summary line printed
/// "275 V4" as though 275 pools had been created - the exact class of misleading
/// figure this same change is removing from the runway. Passing the event makes
/// the node filter on topic0 and hands back decoded arguments, which is also the
/// lesson revenue.ts records about hand-slicing topic words.
const POOL_CREATED = parseAbiItem(
  "event PoolCreated(address indexed token0, address indexed token1, uint24 indexed fee, int24 tickSpacing, address pool)"
);

/// Uniswap v4 pools have no address of their own: a pool is the manager plus a
/// PoolId, which is the issuer monitor's rule too.
const V4_INITIALIZE = parseAbiItem(
  "event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)"
);

const erc20 = parseAbi(["function symbol() view returns (string)"]);

/// Symbols never change, so this is a permanent cache for the life of the
/// process. It is what keeps the steady state at a handful of `eth_call`s per
/// tick against a chain minting 668 pools a day.
const symbolCache = new Map<string, string | null>();

export type Listing = {
  /// Stable identity: the log that created it. Used as the check id and as the
  /// seen-set key, so it must not depend on anything mutable.
  id: string;
  venue: "v3" | "v4";
  pair: `0x${string}`;
  token: `0x${string}`;
  symbol: string | null;
  tickers: string[];
  blockNumber: bigint;
  ageMinutes: number;
};

/// The non-quote side of a pair, which is the side worth naming. When neither
/// side is USDC both are candidates and both get looked at.
export function otherSides(a: `0x${string}`, b: `0x${string}`): `0x${string}`[] {
  const q = QUOTE_ASSET.toLowerCase();
  const out: `0x${string}`[] = [];
  if (a.toLowerCase() !== q) out.push(a);
  if (b.toLowerCase() !== q) out.push(b);
  return out;
}

/// How long after FIRST OBSERVATION a listing stays loud.
///
/// 🔴 IT MUST EXCEED TWO ALERT TICKS AND IT MUST NOT APPROACH THE WINDOW. The
/// timer in instrumentation.ts runs every 5 minutes and telegram.ts needs the
/// row loud on two consecutive ticks before it sends, so anything under ~10
/// minutes would mean the alert is never delivered at all. Making it as long as
/// the 45 minute window would be the opposite mistake: a restart 40 minutes in
/// would find the period still open and re-announce.
export const ANNOUNCE_MINUTES = 20;

/// 🔴 HOW MANY LISTINGS MAY BE ANNOUNCED IN ONE TICK, AND IT IS A DELIVERY LIMIT
/// RATHER THAN A TASTE ONE. `formatBroke` concatenates every loud row into a
/// SINGLE Telegram message and Telegram refuses anything over 4096 bytes, so
/// enough simultaneous matches means the whole message is rejected and, because
/// `send()`'s result is not acted on and the ids are already recorded, never
/// retried. Five rows leaves a wide margin at the row length below. Anything
/// beyond five waits for the next tick rather than being dropped.
export const LOUD_CAP = 5;

/// Whether a listing should be loud right now.
///
/// Pure, so the whole anti-spam policy is testable without a chain: a watchlist
/// match, still inside the discovery window, and within the announce period that
/// began when it was FIRST seen - not when this process started.
export function shouldAnnounce(l: Listing, firstSeenMs: number | undefined, nowMs: number): boolean {
  if (l.tickers.length === 0) return false;
  if (l.ageMinutes > LISTING_WINDOW_MINUTES) return false;
  if (firstSeenMs === undefined) return false;
  return nowMs - firstSeenMs <= ANNOUNCE_MINUTES * 60_000;
}

async function symbolOf(c: PublicClient, token: `0x${string}`): Promise<string | null> {
  const key = token.toLowerCase();
  const hit = symbolCache.get(key);
  if (hit !== undefined) return hit;
  let value: string | null = null;
  try {
    value = decodeSymbol(await c.readContract({address: token, abi: erc20, functionName: "symbol"}));
  } catch {
    /// A token whose `symbol()` reverts or is not a string cannot be matched
    /// against a ticker. It is cached as null so it is not retried every tick.
    value = null;
  }
  symbolCache.set(key, value);
  return value;
}

export async function newListings(atMs: number): Promise<Check[]> {
  const got = await read(async (c) => {
    const head = await c.getBlockNumber();
    /// One page, deliberately. 45 minutes at ~0.5069s a block is about 5,300
    /// blocks, well inside Arc's 10,000 block `eth_getLogs` cap, so unlike
    /// revenue.ts this needs no paging and no fan-out.
    const span = BigInt(Math.ceil((LISTING_WINDOW_MINUTES * 60) / ARC_SECONDS_PER_BLOCK));
    const from = head > span ? head - span : 0n;

    const [v3logs, v4logs] = await Promise.all([
      c
        .getLogs({address: V3_FACTORY, event: POOL_CREATED, fromBlock: from, toBlock: head})
        .catch(() => []),
      c
        .getLogs({address: V4_POOL_MANAGER, event: V4_INITIALIZE, fromBlock: from, toBlock: head})
        .catch(() => []),
    ]);

    /// Block time measured from the chain rather than assumed, so "how old is
    /// this listing" is real. Same method as splitters.ts.
    const [a, b] = await Promise.all([
      c.getBlock({blockNumber: head}),
      c.getBlock({blockNumber: head > 5_000n ? head - 5_000n : 0n}),
    ]);
    const secPerBlock =
      head > 5_000n ? Number(a.timestamp - b.timestamp) / 5_000 : ARC_SECONDS_PER_BLOCK;

    type Raw = {venue: "v3" | "v4"; pair: `0x${string}`; sides: `0x${string}`[]; block: bigint; id: string};
    const raw: Raw[] = [];

    for (const l of v3logs) {
      const {token0, token1, pool} = l.args;
      if (!token0 || !token1 || !pool) continue;
      raw.push({
        venue: "v3",
        pair: pool,
        sides: otherSides(token0, token1),
        block: l.blockNumber ?? head,
        id: `v3:${l.transactionHash}:${l.logIndex}`,
      });
    }
    for (const l of v4logs) {
      const {id, currency0, currency1} = l.args;
      if (!id || !currency0 || !currency1) continue;
      /// 🔴 A V4 POOL HAS NO ADDRESS. Treating the PoolId as one would produce a
      /// link to nothing, so it is carried and labelled as a PoolId.
      raw.push({
        venue: "v4",
        pair: id,
        sides: otherSides(currency0, currency1),
        block: l.blockNumber ?? head,
        id: `v4:${l.transactionHash}:${l.logIndex}`,
      });
    }

    /// Newest first, so the cap on symbol reads spends its budget on the pools
    /// most likely to still be inside the window.
    raw.sort((x, y) => (y.block > x.block ? 1 : y.block < x.block ? -1 : 0));

    const listings: Listing[] = [];
    let reads = 0;
    let budgetSpent = false;
    for (const r of raw) {
      const ageMinutes = (Number(head - r.block) * secPerBlock) / 60;
      for (const token of r.sides) {
        const cached = symbolCache.has(token.toLowerCase());
        if (!cached) {
          if (reads >= LISTING_SYMBOL_READS_MAX) {
            budgetSpent = true;
            continue;
          }
          reads += 1;
        }
        const symbol = await symbolOf(c, token);
        if (!cached) await new Promise((r2) => setTimeout(r2, 60));
        const tickers = matchSymbol(symbol);
        listings.push({
          id: `${r.id}:${token.toLowerCase()}`,
          venue: r.venue,
          pair: r.pair,
          token,
          symbol,
          tickers,
          blockNumber: r.block,
          ageMinutes,
        });
      }
    }

    return {
      listings,
      pools: raw.length,
      /// Counted from the DECODED pools, not from the raw log totals.
      v3: raw.filter((r) => r.venue === "v3").length,
      v4: raw.filter((r) => r.venue === "v4").length,
      budgetSpent,
      windowMin: LISTING_WINDOW_MINUTES,
    };
  });

  if (!got.ok) {
    return [
      {
        id: "new-listings",
        label: "New pairs and listings",
        group: "quotes",
        level: "unread",
        value: null,
        detail:
          `Could not scan the Uniswap V3 factory or the V4 manager, so a new stock or FX listing ` +
          `would not be noticed. ${got.failures.map((f) => `${f.label}: ${f.why}`).join("  |  ")}`,
        atMs,
      },
    ];
  }

  const {listings, pools, v3, v4, budgetSpent, windowMin} = got.value;
  const matched = listings.filter((l) => l.tickers.length > 0 && l.ageMinutes <= windowMin);
  const store = seenStatus();

  /// 🔴 OLDEST FIRST, AND ONLY AS MANY AS CAN ACTUALLY BE SENT. Two failures are
  /// being avoided here, and both of them silently deliver NOTHING for exactly
  /// the event this check exists to catch.
  ///
  /// First, Telegram rejects a message over 4096 bytes with a 400, `send()`
  /// swallows the result and `isRepeat` has already recorded the text - so a
  /// burst of matches would produce one oversized message that is refused and
  /// never retried. A coordinated ticker-spam run is the realistic shape of this
  /// rather than the unlikely one: the scan behind this file already found SPY,
  /// NVDA, CRCL, bCRCL, SPYCAT, ARCHSTONKS and STONKIFY.
  ///
  /// Second, starting a listing's clock is a COMMITMENT. A clock that starts for
  /// a row that is never announced expires unannounced and the listing is lost.
  /// So the clock is started only for what fits in this tick's budget, and the
  /// overflow simply waits for the next tick, oldest first so nothing ages out
  /// of the window while queued.
  const ordered = [...matched].sort((a, b) => b.ageMinutes - a.ageMinutes);
  const known = peekFirstSeen(ordered.map((l) => l.id));
  const stillLoud = ordered.filter((l) => shouldAnnounce(l, known.get(l.id), atMs));
  const budget = Math.max(0, LOUD_CAP - stillLoud.length);
  const starting = ordered.filter((l) => known.get(l.id) === undefined).slice(0, budget);

  /// 🔴 FIRST OBSERVATION IS RECORDED HERE, WHEREVER "HERE" IS. The panel renders
  /// a snapshot per request as well as on the alert timer, so a page refresh runs
  /// this code too. Recording the timestamp rather than a sent-flag means it does
  /// not matter which ran first: the announce period starts at the first sighting
  /// by any path, and the row stays loud across it so the two-tick damping in
  /// telegram.ts still gets the message out.
  const firstSeen = new Map([...known, ...noteFirstSeen(starting.map((l) => l.id), atMs)]);
  const loud = ordered.filter((l) => shouldAnnounce(l, firstSeen.get(l.id), atMs));
  const queued = matched.length - stillLoud.length - starting.length;

  const summary: Check = {
    id: "new-listings",
    label: "New pairs and listings",
    group: "quotes",
    /// Never an alarm in itself. New pools arriving is the chain working; the
    /// per-listing rows below are what a person is meant to act on.
    level: "ok",
    value: `${pools} new in ${windowMin}m`,
    detail:
      `${pools} new pool(s) in the last ${windowMin} minutes (${v3} Uniswap V3, ${v4} V4), ` +
      `holding ${listings.length} non-USDC token side(s). ` +
      (matched.length === 0
        ? `None matched the tokenized stock/FX watchlist, which is the normal case: Arc creates roughly 668 pools a day and almost all are memecoins. `
        : `${matched.length} matched the watchlist. `) +
      (budgetSpent
        ? `🔴 INCOMPLETE: the per-tick cap of ${LISTING_SYMBOL_READS_MAX} symbol reads was reached, so some pools in this window were not named and a listing could be hiding in the gap. `
        : "") +
      (queued > 0
        ? `${queued} match(es) are queued for the next tick, because at most ${LOUD_CAP} are announced at once to stay inside Telegram's message limit. `
        : "") +
      (matched.length > 0
        ? `🔴 A MATCH IS A NAME, NOT AN IDENTITY. Anyone can deploy a token with any symbol and on Arc they constantly do, so check the contract before treating one as the real asset or considering it for the quote allowlist. `
        : "") +
      `Only watchlist matches raise a row; a plain new pair does not. ` +
      `Announced listings are remembered ${store.durable ? "on disk" : "in memory only"}: ${store.why}.`,
    atMs,
  };

  /// One row per watchlist listing. It is loud only during the announce period
  /// that began when it was first seen, which is long enough for the
  /// two-consecutive-ticks damping in telegram.ts to fire and short enough that
  /// a restart later in the window finds it already expired. Afterwards it stays
  /// on the panel at `ok` until it leaves the window, because a listing is worth
  /// looking at for longer than it is worth buzzing about.
  const rows: Check[] = ordered
    .slice(0, 12)
    .map((l) => {
      const isLoud = loud.includes(l);
      const names = l.tickers
        .map((t) => {
          const e = entryFor(t);
          const alias = e?.aliases.find((a) => a.symbol === (l.symbol ?? "").toUpperCase());
          return alias ? `${t} via the provisional alias ${alias.symbol}` : t;
        })
        .join(", ");
      return {
        id: `listing-${l.id}`,
        label: `New listing: ${l.symbol ?? "unnamed"}`,
        group: "quotes" as const,
        /// `alert` because `warn` is deliberately silent in telegram.ts, and the
        /// operator asked to be TOLD about this rather than to find it on a
        /// page. It is the only new loud row, and it fires at most once per
        /// listing.
        level: (isLoud ? "alert" : "ok") as Check["level"],
        /// 🔴 A LISTING GOING QUIET IS NOT A RECOVERY, AND WITHOUT THIS IT WOULD
        /// BE REPORTED AS ONE. `diff` in lib/alerts/telegram.ts emits a "fixed"
        /// message for any row it announced that is no longer loud, so the
        /// moment the announce period expired the bot would follow "New listing:
        /// SPY" with "Argus: recovered - New listing: SPY", which is a
        /// notification about nothing and exactly the noise that gets a bot
        /// muted. Nothing broke and nothing recovered: a token was listed, it
        /// was announced once, and it stays on the panel afterwards as a record.
        ///
        /// `quiet` is already the panel's word for "show it, never buzz about
        /// it", and `notifiable()` drops quiet rows from the diff entirely, so
        /// the recovery is never generated and the row is never re-announced.
        quiet: !isLoud,
        value: `${l.symbol ?? "unnamed"} on ${l.venue.toUpperCase()}`,
        /// 🔴 KEPT SHORT ON PURPOSE. Every loud row goes into ONE Telegram
        /// message, so length here is a delivery risk rather than a style
        /// question. The caveat that applies identically to every row lives on
        /// the summary instead of being repeated five times.
        detail:
          `Paired ${Math.round(l.ageMinutes)}m ago, matching watchlist ${names}. ` +
          `Token ${l.token}. ${l.venue === "v4" ? "PoolId" : "Pool"} ${l.pair}. Verify the contract before trusting the name.` +
          (isLoud ? "" : ` Already announced.`),
        atMs,
      };
    });

  return [summary, ...rows];
}
