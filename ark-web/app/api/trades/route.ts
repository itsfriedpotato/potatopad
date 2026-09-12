/**
 * Recent trades for one Arc token, replayed from Uniswap v3 Swap logs.
 *
 * WHY THIS EXISTS RATHER THAN AN INDEXER CALL: Arc has no indexer and
 * GeckoTerminal does not cover the chain, so the only source for "who just
 * bought" is the chain itself. Every v3 Swap carries the two signed amounts and
 * the resulting sqrtPriceX96, which is enough to state the side, the size and
 * the price of a trade without reading the pool once.
 *
 * WHAT MAKES A TRADE A BUY. The amounts are from the POOL's point of view:
 * positive is what the pool received, negative is what it paid out. So the sign
 * of the USDC side is the whole answer, and which side that is depends on
 * whether USDC sorts as token0 for this pair. USDC at 0x3600 sits about 21% up
 * the address space, so roughly one Arc token in five sorts below it and the
 * side flips. Reading the wrong word does not error; it labels every buy a sell.
 *
 * THE TRADER IS `recipient`, NOT `sender`. Swap is
 * `Swap(address indexed sender, address indexed recipient, ...)`, and for
 * anything routed through SwapRouter02 the sender is the ROUTER. Showing that
 * would print the same address on every row of the feed.
 *
 * Paging and caching mirror app/api/candles/route.ts deliberately: same 9,000
 * block grid, so the two routes warm each other rather than fetching the same
 * logs twice.
 */
import fs from "node:fs";
import path from "node:path";

import {
  SWAP_TOPIC,
  decodeSwap,
  usdcIsToken0For,
  usdcPerTokenX18,
  usdFromX18,
} from "@/lib/candles";
import {rateLimited, tooMany} from "@/lib/apiGuard";

export const dynamic = "force-dynamic";

const RPCS = [
  // ORDER IS LOAD-BEARING. Measured on this chain: rpc.arc-scan.org returns 35
  // of 48 requests bad at concurrency 8 and 39 of 48 at concurrency 16, so it
  // must never take parallel fan-out and is LAST. ARC_RPC_URL is first when set
  // (a private endpoint), but it can be quota-exhausted, so the public fallback
  // has to be a good one rather than the worst one.
  // arc-mainnet-rpc.baracat.meme sat here and is gone: 502 to every request on
  // 2026-09-12. The note above is why it was here - the public fallback has to
  // be a good one - and a dead host is the worst one of all.
  process.env.ARC_RPC_URL,
  "https://rpc.arc-scan.org",
].filter(Boolean) as string[];

/// Same grid as the candles route, so a page fetched by one is a page the other
/// would have asked for. Arc caps eth_getLogs at 10,000 blocks; 9,000 leaves
/// room and keeps the boundaries aligned.
const PAGE_BLOCKS = 9_000n;

/// How far back the feed will walk looking for trades before giving up.
///
/// 12 pages is 108,000 blocks, about 15 hours at Arc's ~0.506s. A token that has
/// not traded in fifteen hours gets an honest empty feed rather than a scan that
/// crawls to genesis on every page load. `reachedBack` in the response says how
/// far it actually looked, so "no trades" can be read as "none in this window"
/// rather than "none ever".
const MAX_PAGES = 12;

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;

type Head = {block: bigint; tSec: number};

let rpcIndex = 0;

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < RPCS.length * 2; attempt++) {
    const url = RPCS[rpcIndex % RPCS.length];
    rpcIndex++;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {"content-type": "application/json"},
        body: JSON.stringify({jsonrpc: "2.0", id: 1, method, params}),
        signal: AbortSignal.timeout(12_000),
        cache: "no-store",
      });
      const j = (await res.json()) as {result?: T; error?: {message?: string}};
      // A rate limit is not a permanent failure and must not be cached as one.
      if (j.error) throw new Error(j.error.message ?? "rpc error");
      return j.result as T;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Arc RPC unavailable");
}

const hex = (b: bigint) => "0x" + b.toString(16);

/* -------------------------------------------------------------------------- */
/* The token index                                                            */
/* -------------------------------------------------------------------------- */

type Meta = {pool: string; decimals: number; symbol: string; createdBlock: number};

let indexCache: {mtime: number; byToken: Map<string, Meta>} | null = null;

/// Read public/arc-tokens.json, reloading only when it changes on disk.
///
/// The indexer rewrites this file wholesale on every run, so caching the parse
/// by mtime is what keeps a page load from re-parsing a megabyte.
function readIndex(): Map<string, Meta> {
  const file = path.join(process.cwd(), "public", "arc-tokens.json");
  const stat = fs.statSync(file);
  if (indexCache && indexCache.mtime === stat.mtimeMs) return indexCache.byToken;

  const raw = JSON.parse(fs.readFileSync(file, "utf8")) as {
    tokens?: {
      address?: string;
      pool?: string;
      decimals?: number;
      symbol?: string;
      createdBlock?: number;
    }[];
  };
  const byToken = new Map<string, Meta>();
  for (const t of raw.tokens ?? []) {
    if (!t.address || !t.pool) continue;
    byToken.set(t.address.toLowerCase(), {
      pool: t.pool.toLowerCase(),
      decimals: Number(t.decimals ?? 18),
      symbol: String(t.symbol ?? ""),
      createdBlock: Number(t.createdBlock ?? 0),
    });
  }
  indexCache = {mtime: stat.mtimeMs, byToken};
  return byToken;
}

/* -------------------------------------------------------------------------- */

type RawLog = {
  data: string;
  topics: string[];
  blockNumber: string;
  logIndex: string;
  transactionHash: string;
  blockTimestamp?: string;
};

export type Trade = {
  /// "buy" means the pool RECEIVED USDC, so someone acquired the token.
  side: "buy" | "sell";
  /// Unix milliseconds. Exact when the endpoint puts blockTimestamp on the log,
  /// which both known Arc endpoints do; null rather than estimated when it does
  /// not, so a consumer never renders a guessed clock time as a real one.
  tMs: number | null;
  block: number;
  /// Dollars. The USDC side of the trade, always positive.
  usd: number;
  /// Whole tokens, as a number for display only.
  tokens: number;
  /// The pool price immediately after this trade, in dollars.
  price: number;
  /// The RECIPIENT of the swap, which is the trader for a routed swap.
  trader: string;
  txHash: string;
};

function fail(error: string, status: number) {
  return Response.json({error}, {status, headers: {"cache-control": "no-store"}});
}

export async function GET(req: Request) {
    // 🔴 RATE LIMITED, because one request here is many upstream calls.
    // See lib/apiGuard.ts: this route had no limit of any kind, and the
    // walk behind it is paid for with our keyed RPC quota, not the
    // caller's. The global cap is what bounds the bill.
    if (rateLimited("trades", req, {globalPerWindow: 120, perIpPerWindow: 20})) {
        return tooMany();
    }

  const url = new URL(req.url);
  const token = (url.searchParams.get("token") ?? "").toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(token)) {
    return fail("token must be a 0x-prefixed 20-byte address", 400);
  }
  const limitRaw = Number(url.searchParams.get("limit") ?? DEFAULT_LIMIT);
  const limit = Number.isFinite(limitRaw)
    ? Math.max(1, Math.min(MAX_LIMIT, Math.floor(limitRaw)))
    : DEFAULT_LIMIT;

  let meta: Meta | undefined;
  try {
    meta = readIndex().get(token);
  } catch {
    return fail("the Arc token index could not be read", 503);
  }
  if (!meta) return fail("token is not in the Arc token index", 404);

  const usdcIsToken0 = usdcIsToken0For(token);

  let head: Head;
  try {
    const blk = await rpc<{number: string; timestamp: string}>("eth_getBlockByNumber", [
      "latest",
      false,
    ]);
    head = {block: BigInt(blk.number), tSec: Number(BigInt(blk.timestamp))};
  } catch (err) {
    return fail(
      `Arc RPC failed while reading the head block: ${err instanceof Error ? err.message : "unknown"}`,
      502
    );
  }

  const floor = meta.createdBlock > 0 ? BigInt(meta.createdBlock) : 0n;
  const trades: Trade[] = [];
  let pagesRead = 0;
  let oldestBlockRead = head.block;
  let signViolations = 0;

  // Walk BACKWARD from head a page at a time and stop as soon as there are
  // enough trades. Newest-first is what a feed wants, and walking back means a
  // busy token costs one page while a quiet one is bounded by MAX_PAGES.
  let pageTop = head.block;
  while (trades.length < limit && pagesRead < MAX_PAGES && pageTop >= floor) {
    const lo = pageTop / PAGE_BLOCKS * PAGE_BLOCKS < floor
      ? floor
      : (pageTop / PAGE_BLOCKS) * PAGE_BLOCKS;
    // Clamp the top to head: the grid's upper edge sits in the future for the
    // newest page, and Arc refuses the whole request rather than returning what
    // exists.
    const hi = pageTop > head.block ? head.block : pageTop;

    let logs: RawLog[];
    try {
      logs = await rpc<RawLog[]>("eth_getLogs", [
        {
          fromBlock: hex(lo),
          toBlock: hex(hi),
          address: meta.pool,
          topics: [SWAP_TOPIC],
        },
      ]);
    } catch (err) {
      // Partial results are still useful, and saying how far we got is more
      // honest than failing the whole feed over one bad page.
      if (trades.length === 0) {
        return fail(
          `Arc RPC failed while reading swaps: ${err instanceof Error ? err.message : "unknown"}`,
          502
        );
      }
      break;
    }
    pagesRead++;
    oldestBlockRead = lo;

    // Newest first within the page.
    logs.sort((a, b) => {
      const bd = Number(BigInt(b.blockNumber) - BigInt(a.blockNumber));
      return bd !== 0 ? bd : Number(BigInt(b.logIndex) - BigInt(a.logIndex));
    });

    for (const lg of logs) {
      if (trades.length >= limit) break;
      const d = decodeSwap(lg.data ?? "");
      if (!d) continue;
      // One side in, one side out. Two same-signed non-zero amounts can only
      // mean the int256 decode is wrong, in which case every row below is
      // nonsense. Counted and surfaced rather than silently dropped.
      if (
        (d.amount0 > 0n && d.amount1 > 0n) ||
        (d.amount0 < 0n && d.amount1 < 0n)
      ) {
        signViolations++;
        continue;
      }
      const usdcRaw = usdcIsToken0 ? d.amount0 : d.amount1;
      const tokenRaw = usdcIsToken0 ? d.amount1 : d.amount0;
      if (usdcRaw === 0n) continue;

      const priceX18 = usdcPerTokenX18(d.sqrtPriceX96, usdcIsToken0, meta.decimals);
      if (priceX18 <= 0n) continue;

      const abs = (v: bigint) => (v < 0n ? -v : v);
      trades.push({
        // The pool RECEIVING USDC is someone buying the token.
        side: usdcRaw > 0n ? "buy" : "sell",
        tMs: lg.blockTimestamp ? Number(BigInt(lg.blockTimestamp)) * 1000 : null,
        block: Number(BigInt(lg.blockNumber)),
        usd: Number(abs(usdcRaw)) / 1e6,
        tokens: Number(abs(tokenRaw)) / 10 ** meta.decimals,
        price: usdFromX18(priceX18),
        // topics[2] is `recipient`. topics[1] is `sender`, which is the router
        // on any routed swap and would print identically on every row.
        trader: lg.topics?.[2] ? "0x" + lg.topics[2].slice(26) : "",
        txHash: lg.transactionHash,
      });
    }

    if (lo <= floor) break;
    pageTop = lo - 1n;
  }

  return Response.json(
    {
      symbol: meta.symbol,
      pool: meta.pool,
      trades,
      /// How far back the walk actually looked. "No trades" means none in this
      /// range, which is not the same claim as none ever.
      reachedBackToBlock: Number(oldestBlockRead),
      headBlock: Number(head.block),
      pagesRead,
      /// Non-zero means the decode is wrong and every row is suspect. Surfaced
      /// rather than logged, because a number nobody reads is not a check.
      signViolations,
    },
    {
      headers: {
        // Short. The newest trade is the point of this feed, so a stale minute
        // is worse here than an extra read.
        "cache-control": "public, max-age=10, stale-while-revalidate=20",
      },
    }
  );
}
