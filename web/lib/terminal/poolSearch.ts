import type { Address } from "viem";
import { ZERO_ADDRESS } from "@/lib/config";
import { resolveImageUri } from "@/lib/format";
import { loadFeed } from "@/lib/tokenFeed";
import { GeckoTerminalProvider } from "./providers/geckoterminal";
import { RpcProvider } from "./providers/rpc";
import { UNIV3_DEX, type PoolRow, type Window } from "./providers/types";

/**
 * Server-side pool search for the LP terminal screener.
 *
 * The screener loads ONE ranked page (~150 pools) and used to filter it in the
 * browser, so searching a symbol outside that page ("chip") reported "no pools
 * match" for a token that very much exists. This resolves a symbol against the
 * whole chain instead, in three widening steps:
 *
 *   1. GeckoTerminal /search/pools — the fast path, covers most live tokens.
 *   2. The PotatoPad launch feed (lib/tokenFeed) — every token WE launched, by
 *      symbol/name, with its pool address straight off the TokenCreated log.
 *      Needed because GT's SEARCH index is narrower than its POOL index:
 *      measured live, searching "ASTROCAT" returns only pons-dot-family pools
 *      and never that token's Uniswap v3 pool, which /pools/multi serves fine.
 *      Feed pools are batched back through GT so their rows carry real stats.
 *   3. A minimal on-chain row (RpcProvider) for a launch GT does not index at
 *      all. USD columns are 0 — the PoolRow contract explicitly allows that
 *      rather than dropping the pool — but the row is real and opens its page.
 *
 * Every row comes out of the SAME mapper the ranked list uses, so a searched-in
 * row sorts, favorites and aggregates exactly like a normal one.
 *
 * SERVER ONLY: pulls in the RPC feed scanner and the CoinGecko key. Never import
 * this from a client component.
 */

/** Below this the query is too broad to be worth a round trip. */
export const MIN_QUERY_LEN = 2;
/** Anything longer is not a symbol; refuse rather than forward junk upstream. */
export const MAX_QUERY_LEN = 64;

/** Feed matches to price up per query. A symbol maps to a handful of pools at most. */
const MAX_FEED_POOLS = 12;
/** Feed matches GT does not index at all, priced on-chain. Each costs 2 multicalls. */
const MAX_RPC_ROWS = 4;
/** The launch feed's first scan is an RPC log sweep; never let it stall a search. */
const FEED_TIMEOUT_MS = 7000;

/**
 * Relevance bucket: exact symbol, then symbol-contains, then everything else
 * (GT's search also matches token NAMES, so a row whose symbols miss the query
 * can still be a legitimate hit and must not be dropped, only ranked lower).
 */
function rank(r: PoolRow, q: string): number {
  const s0 = r.token0.symbol.toLowerCase();
  const s1 = r.token1.symbol.toLowerCase();
  if (s0 === q || s1 === q) return 0;
  if (s0.includes(q) || s1.includes(q)) return 1;
  return 2;
}

/**
 * Minimal row for a pool no price API knows: live tick + token metadata off the
 * chain, USD fields zeroed. Returns null for anything that is not a readable v3
 * pool (a curve token's pre-bond placeholder, a dead address, an RPC blip).
 */
async function rpcRow(chainId: number, pool: Address, window: Window): Promise<PoolRow | null> {
  try {
    const s = await new RpcProvider(chainId).getLiveState(pool);
    return {
      address: pool.toLowerCase() as Address,
      token0: s.token0,
      token1: s.token1,
      feeTier: s.fee,
      tickSpacing: s.tickSpacing,
      dex: UNIV3_DEX,
      version: "v3",
      createdBlock: 0,
      ageMs: 0,
      priceToken1PerToken0:
        Math.pow(1.0001, s.currentTick) * Math.pow(10, s.token0.decimals - s.token1.decimals),
      priceUsd: 0,
      quotePriceUsd: 0,
      tvlUsd: 0,
      feesUsd: 0,
      volumeUsd: 0,
      volTvl: 0,
      txns: 0,
      traders: 0,
      mcapUsd: 0,
      priceChangePct: 0,
      sparkline: [],
      window,
    };
  } catch {
    return null;
  }
}

/**
 * Pools of PotatoPad tokens whose symbol or name matches `q`. Exact symbol hits
 * are ranked first so "spud" opens SPUD before SPUDBULL.
 */
async function feedRows(
  chainId: number,
  q: string,
  window: Window,
  provider: GeckoTerminalProvider,
): Promise<{ rows: PoolRow[]; partial: boolean }> {
  // A cold feed is a full TokenCreated log sweep (~80s on Robinhood's 0.1s
  // blocks). Never make a search wait for it: bail out, flag the answer as
  // partial so nobody caches it, and let the scan finish in the background so
  // the next attempt a few seconds later is served from the warm cache.
  const feed = await Promise.race([
    loadFeed(chainId),
    new Promise<null>((r) => setTimeout(() => r(null), FEED_TIMEOUT_MS)),
  ]);
  if (!feed) return { rows: [], partial: true };

  const zero = ZERO_ADDRESS.toLowerCase();
  const matched = feed.creations
    .filter((c) => {
      const sym = (c.symbol ?? "").toLowerCase();
      const name = (c.name ?? "").toLowerCase();
      return (sym.includes(q) || name.includes(q)) && (c.pool ?? "").toLowerCase() !== zero;
    })
    .sort((a, b) => {
      const ax = (a.symbol ?? "").toLowerCase() === q ? 0 : 1;
      const bx = (b.symbol ?? "").toLowerCase() === q ? 0 : 1;
      return ax - bx || b.timestamp - a.timestamp;
    })
    .slice(0, MAX_FEED_POOLS);
  if (matched.length === 0) return { rows: [], partial: false };

  // The launch feed carries each token's creator-set image, which GT usually has
  // no logo for; keyed by pool so it can be stitched onto whichever side of the
  // pool the launched token sits on.
  const logoByPool = new Map<string, { token: string; logo: string }>();
  for (const c of matched) {
    const logo = resolveImageUri(c.imageURI);
    if (logo) logoByPool.set(c.pool.toLowerCase(), { token: c.token.toLowerCase(), logo });
  }

  const pools = matched.map((c) => c.pool.toLowerCase() as Address);
  const rows = await provider.getPoolRows(pools, window).catch(() => [] as PoolRow[]);

  // Anything GT has never indexed gets an on-chain husk rather than vanishing.
  const priced = new Set(rows.map((r) => r.address.toLowerCase()));
  const unpriced = pools.filter((p) => !priced.has(p)).slice(0, MAX_RPC_ROWS);
  if (unpriced.length > 0) {
    const built = await Promise.all(unpriced.map((p) => rpcRow(chainId, p, window)));
    for (const r of built) if (r) rows.push(r);
  }

  for (const r of rows) {
    const hit = logoByPool.get(r.address.toLowerCase());
    if (!hit) continue;
    if (!r.token0.logo && r.token0.address.toLowerCase() === hit.token) r.token0 = { ...r.token0, logo: hit.logo };
    else if (!r.token1.logo && r.token1.address.toLowerCase() === hit.token) r.token1 = { ...r.token1, logo: hit.logo };
  }
  return { rows, partial: false };
}

export interface PoolSearchResult {
  rows: PoolRow[];
  /**
   * True when a source could not be consulted (the launch feed was still doing
   * its cold scan), so this answer may be missing pools that a retry would find.
   * Callers must NOT cache a partial result: caching an empty one would keep
   * saying "no pools match" long after the feed went warm.
   */
  partial: boolean;
}

/**
 * Rows matching a free-text query, provider search first and the launch feed as
 * the safety net. Throws only when BOTH the provider search failed and nothing
 * else turned up, so the route can tell an upstream outage ("try again") apart
 * from an honest empty result ("no pools match").
 */
export async function searchPoolRows(
  chainId: number,
  query: string,
  window: Window = "24h",
  limit = 50,
): Promise<PoolSearchResult> {
  const q = query.trim().toLowerCase();
  if (q.length < MIN_QUERY_LEN) return { rows: [], partial: false };
  const provider = new GeckoTerminalProvider(chainId);

  let providerFailed = false;
  const gtRows = await provider.searchPools(q, { window, limit }).catch(() => {
    providerFailed = true;
    return [] as PoolRow[];
  });

  // ALWAYS sweep our own launches, even when GT search already returned an exact
  // symbol hit. An exact hit only proves GT knows SOME token by that symbol, not
  // that it found OURS: measured live, "potato" returns 8 POTATO pools while
  // still omitting two of our four POTATO launches. When the feed is warm this is
  // a cached in-memory filter plus, only if something matched, one pools/multi
  // call. Ours lead the merge.
  const ours = await feedRows(chainId, q, window, provider).catch(() => ({
    rows: [] as PoolRow[],
    partial: true,
  }));

  // Dedupe by pool address (a feed pool can also be a GT search hit).
  const out: PoolRow[] = [];
  const seen = new Set<string>();
  for (const r of [...ours.rows, ...gtRows]) {
    const key = r.address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  out.sort((a, b) => rank(a, q) - rank(b, q) || b.tvlUsd - a.tvlUsd);

  if (out.length === 0 && providerFailed) throw new Error("pool search unavailable");
  return { rows: out.slice(0, limit), partial: ours.partial || providerFailed };
}
