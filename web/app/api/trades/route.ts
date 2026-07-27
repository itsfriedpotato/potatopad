import { NextResponse } from "next/server";
import { createPublicClient, parseAbiItem, type Address } from "viem";
import { serverTransport } from "@/lib/serverRpc";
import {
  CHAINS,
  WETH_ADDRESSES,
  ZERO_ADDRESS,
  quoteIsStable,
  GECKOTERMINAL_NETWORKS,
} from "@/lib/config";
import { DEFAULT_FEED_CHAIN_ID } from "@/lib/tokenFeed";
import { priceWethPerToken, tokenIsToken0, TOTAL_SUPPLY_WHOLE } from "@/lib/poolMath";

/**
 * Server-side, cached "Recent Trades" for a single Uniswap V3 pool.
 *
 * Primary source is GeckoTerminal, which indexes the pool's FULL recent trade
 * history (up to ~300 trades) rather than the ~2h an on-chain eth_getLogs scan
 * can reach. Each GT trade already carries the real trader (tx_from_address) and
 * a USD price, so no per-tx getTransaction lookups are needed. When GT has no
 * slug for the chain, errors, or hasn't indexed the pool yet (0 trades), we fall
 * back to the on-chain Swap-log scan below so brand-new pools still show trades.
 *
 * The on-chain fallback is a superset of {@link ../../../lib/tokenFeed.ts}'s
 * scanRecentBuys: instead of only the most-recent BUY block per pool, it decodes
 * the last ~40 Swaps for ONE pool into full buy/sell rows. Either source runs
 * ONCE here per pool and the result is cached in memory for a short TTL, so every
 * viewer of the same coin shares one load (GT rate-limits its free tier) instead
 * of each hammering GT or the RPC. A poor-man's indexer, scoped per pool.
 */

export const runtime = "nodejs";

// Same Uniswap V3 Swap event scanRecentBuys uses. token/WETH ordering decides
// which signed amount is the quote (WETH) side; a positive quote amount = a buy.
const swapEvent = parseAbiItem(
  "event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)",
);

const LOG_CHUNK = 9_000n; // Alchemy on Robinhood caps eth_getLogs at 10k blocks.
const WINDOWS = 8; // scan back ~8 * LOG_CHUNK blocks (~2h on Robinhood) at most.
const TARGET = 40; // stop early once we have this many swaps.
const GT_LIMIT = 150; // max GeckoTerminal trades to map + return (newest first).
const GT_TIMEOUT_MS = 6_000; // abort the GeckoTerminal fetch after this long.
const CACHE_TTL_MS = 20_000; // one load shared by every visitor for this long.
const MAX_CACHED_POOLS = 300; // bound the per-pool cache; evict the oldest beyond this.
const TX_CHUNK = 10; // tx.from lookups per Promise.all batch.
const BLOCK_CHUNK = 20; // block-timestamp lookups per Promise.all batch.

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const CACHE_HEADERS = {
  "Cache-Control": "public, s-maxage=10, stale-while-revalidate=30",
};

/** One decoded trade. amountQuoteWei is a decimal string (JSON has no bigint). */
interface TradeDTO {
  txHash: string;
  account: Address;
  type: "buy" | "sell";
  amountQuoteWei: string;
  amountUsd: number;
  priceWeth: number;
  marketCapUsd: number;
  blockNumber: string;
  timestamp: number;
}

// ── ETH/USD, server-cached ────────────────────────────────────────────────
// Mirrors the upstreams /api/eth-usd uses (relay → coinbase); a route handler
// must not fetch its own public origin (it can queue behind the very request
// making it), so we hit the same sources directly with a small module cache
// and a last-good fallback. Stablecoin-quoted chains skip the network entirely.
const ETH_USD_TTL_MS = 60_000;
let ethUsdCache: { usd: number; at: number } | null = null;

async function fetchEthUsd(): Promise<number | null> {
  try {
    const res = await fetch(
      "https://api.relay.link/currencies/token/price?chainId=1&address=0x0000000000000000000000000000000000000000",
      { cache: "no-store", signal: AbortSignal.timeout(4_000) },
    );
    if (res.ok) {
      const j = (await res.json()) as { price?: number };
      if (typeof j?.price === "number" && Number.isFinite(j.price) && j.price > 0) return j.price;
    }
  } catch {
    // next source
  }
  try {
    const res = await fetch("https://api.coinbase.com/v2/prices/ETH-USD/spot", {
      cache: "no-store",
      signal: AbortSignal.timeout(4_000),
    });
    if (res.ok) {
      const j = (await res.json()) as { data?: { amount?: string } };
      const n = Number(j?.data?.amount);
      if (Number.isFinite(n) && n > 0) return n;
    }
  } catch {
    // out of sources
  }
  return null;
}

async function quoteUsdFor(chainId: number): Promise<number> {
  if (quoteIsStable(chainId)) return 1; // Arc's quote asset is USDC — a dollar.
  const now = Date.now();
  if (ethUsdCache && now - ethUsdCache.at < ETH_USD_TTL_MS) return ethUsdCache.usd;
  const fresh = await fetchEthUsd();
  if (fresh !== null) {
    ethUsdCache = { usd: fresh, at: now };
    return fresh;
  }
  return ethUsdCache?.usd ?? 0; // last-good, or 0 (USD figures degrade to 0, never throw)
}

// ── viem clients, one per chain ───────────────────────────────────────────
const clients = new Map<number, ReturnType<typeof createPublicClient>>();

function clientFor(chainId: number) {
  let c = clients.get(chainId);
  if (!c) {
    const cfg = CHAINS.find((x) => x.chain.id === chainId);
    if (!cfg) throw new Error(`no chain config for ${chainId}`);
    c = createPublicClient({ chain: cfg.chain, transport: serverTransport(chainId) });
    clients.set(chainId, c);
  }
  return c;
}

// ── per-pool cache + in-flight coalescing ─────────────────────────────────
const cache = new Map<string, { trades: TradeDTO[]; expiresAt: number }>();
const scanning = new Map<string, Promise<TradeDTO[]>>();

interface RawSwap {
  blockNumber: bigint;
  logIndex: number;
  txHash: `0x${string}`;
  recipient: Address;
  amount0: bigint;
  amount1: bigint;
  sqrtPriceX96: bigint;
}

/** Scan the pool's recent Swaps and decode the newest ~40 into trade rows. */
async function scanTrades(token: Address, pool: Address, chainId: number): Promise<TradeDTO[]> {
  const weth = WETH_ADDRESSES[chainId] ?? ZERO_ADDRESS;
  if (weth === ZERO_ADDRESS) return []; // no quote asset configured for this chain

  const client = clientFor(chainId);
  const latest = await client.getBlockNumber();

  // Windows walk BACKWARD from latest, non-overlapping (to = latest - i*CHUNK,
  // from = to - CHUNK + 1), so no swap is counted twice. Stop early once we have
  // enough. Only one window's logs are held at a time (then discarded).
  const collected: RawSwap[] = [];
  let okWindows = 0; // successful getLogs calls — distinguishes "quiet" from "RPC down"
  for (let i = 0; i < WINDOWS; i++) {
    const to = latest - BigInt(i) * LOG_CHUNK;
    if (to <= 0n) break;
    const from = to > LOG_CHUNK ? to - LOG_CHUNK + 1n : 0n;
    const logs = await client
      .getLogs({ address: pool, event: swapEvent, fromBlock: from, toBlock: to })
      .then((r) => {
        okWindows++;
        return r;
      })
      .catch(() => []);
    for (const log of logs) {
      if (log.blockNumber === null || log.logIndex === null) continue;
      const a = log.args as {
        recipient?: Address;
        amount0?: bigint;
        amount1?: bigint;
        sqrtPriceX96?: bigint;
      };
      collected.push({
        blockNumber: log.blockNumber,
        logIndex: log.logIndex,
        txHash: log.transactionHash,
        recipient: a.recipient ?? ZERO_ADDRESS,
        amount0: a.amount0 ?? 0n,
        amount1: a.amount1 ?? 0n,
        sqrtPriceX96: a.sqrtPriceX96 ?? 0n,
      });
    }
    if (collected.length >= TARGET) break;
  }

  // Every window failed: the RPC is down, not the pool quiet. Throw so GET flags
  // it `unavailable` (or serves a warm cache) rather than caching an empty list
  // that would render a confident, false "No trades yet". Same reasoning as
  // tokenFeed.ts's MAX_FAILED_FRACTION guard.
  if (okWindows === 0) throw new Error("all Swap-log windows failed for this pool");
  if (collected.length === 0) return []; // pool genuinely has no recent swaps

  // Newest first: block desc, then logIndex desc (timestamps tie within a block).
  collected.sort((x, y) =>
    x.blockNumber === y.blockNumber
      ? y.logIndex - x.logIndex
      : y.blockNumber > x.blockNumber
        ? 1
        : -1,
  );
  const top = collected.slice(0, TARGET);

  // Timestamps for the distinct blocks (batched; a miss just yields 0).
  const blockNums = [...new Set(top.map((t) => t.blockNumber))];
  const tsByBlock = new Map<bigint, number>();
  for (let i = 0; i < blockNums.length; i += BLOCK_CHUNK) {
    const got = await Promise.all(
      blockNums.slice(i, i + BLOCK_CHUNK).map((n) => client.getBlock({ blockNumber: n }).catch(() => null)),
    );
    for (const b of got) if (b) tsByBlock.set(b.number, Number(b.timestamp));
  }

  // The ACTUAL trader is the tx sender, not the Swap's `recipient` (which is the
  // router for an in-app swap). Batched in small chunks; fall back to recipient.
  const txHashes = [...new Set(top.map((t) => t.txHash))];
  const fromByTx = new Map<string, Address>();
  for (let i = 0; i < txHashes.length; i += TX_CHUNK) {
    const got = await Promise.all(
      txHashes.slice(i, i + TX_CHUNK).map(async (h) => {
        try {
          const tx = await client.getTransaction({ hash: h });
          return [h, tx.from] as const;
        } catch {
          return [h, null] as const;
        }
      }),
    );
    for (const [h, f] of got) if (f) fromByTx.set(h, f);
  }

  const ethUsd = await quoteUsdFor(chainId);
  const isToken0 = tokenIsToken0(token, weth); // token < weth → WETH is the amount1 side

  return top.map((s) => {
    // WETH into the pool (positive quote amount) = a buy; out (negative) = a sell.
    const quoteSigned = isToken0 ? s.amount1 : s.amount0;
    const isBuy = quoteSigned > 0n;
    const absQuote = quoteSigned < 0n ? -quoteSigned : quoteSigned;
    const priceWeth = priceWethPerToken(s.sqrtPriceX96, isToken0);
    return {
      txHash: s.txHash,
      account: fromByTx.get(s.txHash) ?? s.recipient,
      type: isBuy ? "buy" : "sell",
      amountQuoteWei: absQuote.toString(),
      amountUsd: (Number(absQuote) / 1e18) * ethUsd,
      priceWeth,
      marketCapUsd: priceWeth * TOTAL_SUPPLY_WHOLE * ethUsd,
      blockNumber: s.blockNumber.toString(),
      timestamp: tsByBlock.get(s.blockNumber) ?? 0,
    } satisfies TradeDTO;
  });
}

// ── GeckoTerminal (primary): full recent trade history, already trader-attributed
// One trade as GeckoTerminal returns it. All numeric fields arrive as strings.
interface GtTradeAttributes {
  block_number?: number;
  tx_hash?: string;
  tx_from_address?: string;
  from_token_address?: string;
  to_token_address?: string;
  price_from_in_usd?: string;
  price_to_in_usd?: string;
  block_timestamp?: string;
  kind?: "buy" | "sell";
  volume_in_usd?: string;
}

/**
 * Fetch + map the pool's recent trades from GeckoTerminal. Returns up to
 * GT_LIMIT rows, newest first. Returns [] (never throws) when the chain has no
 * GT slug, the request fails/times out, or the pool isn't indexed yet — the
 * caller treats an empty result as "fall back to the on-chain scan".
 */
async function fetchGeckoTerminalTrades(
  token: Address,
  pool: Address,
  chainId: number,
): Promise<TradeDTO[]> {
  const slug = GECKOTERMINAL_NETWORKS[chainId];
  if (!slug) return []; // no GT coverage for this chain — skip straight to fallback

  let rows: { attributes?: GtTradeAttributes }[] = [];
  try {
    const res = await fetch(
      `https://api.geckoterminal.com/api/v2/networks/${slug}/pools/${pool.toLowerCase()}/trades`,
      {
        cache: "no-store",
        signal: AbortSignal.timeout(GT_TIMEOUT_MS),
        headers: { accept: "application/json" },
      },
    );
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: { attributes?: GtTradeAttributes }[] };
    rows = Array.isArray(json?.data) ? json.data : [];
  } catch {
    return []; // network error / timeout / bad JSON — fall back to on-chain scan
  }
  if (rows.length === 0) return [];

  const ethUsd = await quoteUsdFor(chainId); // for priceWeth only; USD fields come from GT
  const tokenLc = token.toLowerCase();
  const out: TradeDTO[] = [];
  for (const r of rows) {
    const a = r?.attributes;
    if (!a || !a.tx_hash) continue;
    // The launched-token USD price at this trade: pick the side that IS the token.
    const tokenPriceUsd =
      (a.from_token_address ?? "").toLowerCase() === tokenLc
        ? Number(a.price_from_in_usd)
        : Number(a.price_to_in_usd);
    const priceUsd = Number.isFinite(tokenPriceUsd) ? tokenPriceUsd : 0;
    const amountUsd = Number(a.volume_in_usd);
    const ts = Math.floor(Date.parse(a.block_timestamp ?? "") / 1000);
    out.push({
      txHash: a.tx_hash,
      account: (a.tx_from_address ?? ZERO_ADDRESS) as Address,
      type: a.kind === "sell" ? "sell" : "buy",
      amountQuoteWei: "0", // GT gives USD directly; the raw quote-wei is unused by the UI
      amountUsd: Number.isFinite(amountUsd) ? amountUsd : 0,
      priceWeth: ethUsd > 0 ? priceUsd / ethUsd : 0,
      marketCapUsd: priceUsd * TOTAL_SUPPLY_WHOLE,
      blockNumber: String(a.block_number ?? 0),
      timestamp: Number.isFinite(ts) ? ts : 0,
    } satisfies TradeDTO);
    if (out.length >= GT_LIMIT) break; // GT is newest-first, so this keeps the newest
  }
  return out;
}

/**
 * Load a pool's recent trades: GeckoTerminal first (full history), then the
 * on-chain Swap scan as a fallback when GT is unavailable or the pool isn't
 * indexed yet. scanTrades may throw (RPC down) — the GET handler catches that
 * to serve a warm cache or flag `unavailable`.
 */
async function loadTrades(token: Address, pool: Address, chainId: number): Promise<TradeDTO[]> {
  const gt = await fetchGeckoTerminalTrades(token, pool, chainId);
  if (gt.length > 0) return gt;
  return scanTrades(token, pool, chainId);
}

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const token = params.get("token");
  const pool = params.get("pool");
  const chainParam = params.get("chain");

  if (!token || !ADDRESS_RE.test(token) || !pool || !ADDRESS_RE.test(pool)) {
    return NextResponse.json({ trades: [], unavailable: true }, { status: 400 });
  }
  const chainId = chainParam ? Number(chainParam) : DEFAULT_FEED_CHAIN_ID;
  if (!Number.isFinite(chainId) || !CHAINS.some((c) => c.chain.id === chainId)) {
    return NextResponse.json({ trades: [], unavailable: true }, { status: 400 });
  }
  // A pool that isn't deployed yet has nothing to scan — a valid empty result.
  if (pool.toLowerCase() === ZERO_ADDRESS.toLowerCase()) {
    return NextResponse.json({ trades: [], servedAt: Date.now() }, { headers: CACHE_HEADERS });
  }

  const key = `${chainId}|${pool.toLowerCase()}`;
  const now = Date.now();

  const hit = cache.get(key);
  if (hit && hit.expiresAt > now) {
    return NextResponse.json({ trades: hit.trades, servedAt: Date.now() }, { headers: CACHE_HEADERS });
  }

  // Concurrent cold-cache callers for the same pool share ONE load (GT call
  // included, so a viewer spike is one GT request, not one per viewer).
  let p = scanning.get(key);
  if (!p) {
    p = loadTrades(token as Address, pool as Address, chainId);
    scanning.set(key, p);
    void p.finally(() => {
      if (scanning.get(key) === p) scanning.delete(key);
    });
  }

  try {
    const trades = await p;
    cache.set(key, { trades, expiresAt: Date.now() + CACHE_TTL_MS });
    if (cache.size > MAX_CACHED_POOLS) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    return NextResponse.json({ trades, servedAt: Date.now() }, { headers: CACHE_HEADERS });
  } catch {
    // Both sources failed (GT unavailable AND the on-chain fallback threw on an
    // RPC hiccup): serve a warm cache if we have one, else degrade softly.
    // Always HTTP 200 so the client never sees a thrown 500.
    const stale = cache.get(key);
    if (stale) {
      return NextResponse.json({ trades: stale.trades, servedAt: Date.now() }, { headers: CACHE_HEADERS });
    }
    return NextResponse.json({ trades: [], unavailable: true }, { headers: CACHE_HEADERS });
  }
}
