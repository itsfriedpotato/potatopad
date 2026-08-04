import { NextRequest, NextResponse } from "next/server";
import {
  DEFAULT_CHAIN_ID,
  fallbacks,
  primaryPool,
  publicRpcFor,
  rpcChainIds,
} from "@/lib/serverRpc";

/**
 * Server-side JSON-RPC proxy, one upstream pool PER CHAIN.
 *
 * The browser talks to THIS route (same-origin /api/rpc?chain=<id>); it forwards
 * to the keyed endpoint(s) held in server-only env vars. Those keys therefore
 * never ship to the client and can't be scraped.
 *
 * The chain comes from `?chain=`; omitting it means Robinhood, so any client
 * that predates the switcher keeps working unchanged. Everything below that is
 * per-chain state (the upstream pool, the round-robin cursor, the read cache) is
 * keyed by chain id, because the same method+params on two chains are DIFFERENT
 * reads and must never share a cache entry.
 *
 * Two abuse guards:
 *   1. Method denylist, two tiers. RELAY/SUBSCRIBE methods (tx sends, signing,
 *      eth_subscribe) HARD-block with HTTP 403 — they must never look supported.
 *      Stateful FILTER methods (eth_newFilter and friends) SOFT-fail with HTTP
 *      200 + a JSON-RPC { code: -32601, "method not supported" } body, so viem
 *      cleanly falls back to getLogs polling instead of spamming red 403s. All
 *      other reads pass. Wallet writes go through the user's own wallet RPC.
 *   2. A coarse in-memory per-IP rate limit — fine on a single Railway instance;
 *      for multi-instance or serious protection, put Cloudflare / a shared store
 *      in front.
 *
 * Two tiers: the PRIMARY POOL (Chainstack nodes in ROBINHOOD_RPC_URL, _2, _3) is
 * round-robined so load spreads evenly and no single node hits its ~250 req/s limit;
 * FALLBACKS (Alchemy in ROBINHOOD_RPC_FALLBACK_URL, _2) then the public RPC catch a
 * 429/5xx spillover. Add pool nodes or fallbacks via those env vars.
 */

// The paid pool is round-robined (spread load); free-tier + public back it up.
// Keys live only in these server env vars, so they never ship to the browser — which
// talks to this same-origin proxy, not the keyed endpoints.
//
// Built once per chain at first use rather than at module load, so a chain with
// no env vars configured costs nothing until something actually asks for it.
type ChainUpstreams = { pool: string[]; fallbacks: string[] };
const upstreamsByChain = new Map<number, ChainUpstreams>();
// Round-robin cursor per chain (module-level; approximate under concurrency,
// which is fine — the goal is spreading load, not perfect fairness).
const rrCursors = new Map<number, number>();

/** Chains this proxy will serve. Anything else is rejected rather than guessed. */
const ALLOWED_CHAINS = new Set(rpcChainIds());

function upstreamsFor(chainId: number): ChainUpstreams {
  let u = upstreamsByChain.get(chainId);
  if (!u) {
    const pub = publicRpcFor(chainId);
    u = {
      pool: primaryPool(chainId),
      fallbacks: [...fallbacks(chainId), ...(pub ? [pub] : [])],
    };
    upstreamsByChain.set(chainId, u);
  }
  return u;
}

// Denylist, not allowlist — split into two tiers by how we reject.
//
// HARD-BLOCK (HTTP 403): methods that could relay a transaction or open a
// subscription through our key. These must NEVER look supported, so a caller
// can't use the proxy as a free tx relay / sub endpoint. Any request containing
// one 403s outright (whole request, as it always has).
const HARD_BLOCKED_METHODS = new Set([
  "eth_sendRawTransaction",
  "eth_sendTransaction",
  "eth_sign",
  "eth_signTransaction",
  "eth_signTypedData",
  "eth_signTypedData_v4",
  "personal_sign",
  "eth_subscribe",
  "eth_unsubscribe",
]);

// SOFT-UNSUPPORTED (HTTP 200 + JSON-RPC -32601): stateful filter methods.
// Filters live on ONE upstream node, and this proxy round-robins a pool: a
// filter created on node A is unknown to node B, so eth_getFilterChanges churns
// "filter not found" forever. We don't relay these — but instead of a hard 403
// (which viem can treat as a transport failure and which floods the network tab
// with red errors), we answer with a clean "method not supported" JSON-RPC
// error at HTTP 200. viem reads that as "unsupported" and cleanly falls back to
// its stateless getLogs polling strategy, which round-robins fine and hits the
// read micro-cache.
const SOFT_UNSUPPORTED_METHODS = new Set([
  "eth_newFilter",
  "eth_newBlockFilter",
  "eth_newPendingTransactionFilter",
  "eth_getFilterChanges",
  "eth_getFilterLogs",
  "eth_uninstallFilter",
]);

// Coarse per-IP sliding-window limiter (in-memory; nodejs runtime keeps it warm).
// Sized for the app's own read bursts (multi-pad log scans + multicalls) while
// still capping outright abuse.
//
// NOTE: the per-IP key comes from `x-forwarded-for` / `x-real-ip`, which are
// client-settable. Unless a fixed upstream proxy (Railway/Cloudflare) is
// guaranteed to overwrite them, a caller can rotate the header per request and
// evade the per-IP cap entirely. So the per-IP limit is only a soft signal; the
// GLOBAL backstop below is the unspoofable ceiling that actually protects the
// shared Alchemy key from being drained by header rotation.
const WINDOW_MS = 10_000;
const MAX_PER_WINDOW = 500;
const hits = new Map<string, number[]>();

// Global backstop across ALL callers — independent of the (spoofable) IP key.
// Generous enough for real concurrent traffic (~10x a single heavy client) but
// a hard cap on outright abuse. Tune via env for multi-instance deploys.
const MAX_GLOBAL_PER_WINDOW = Number(process.env.RPC_MAX_GLOBAL_PER_WINDOW) || 5_000;
let globalHits: number[] = [];

// One request can't smuggle thousands of expensive reads: cap the batch size and
// the body, and charge the limiter PER JSON-RPC CALL below (not per HTTP request).
const MAX_BATCH = 100;
const MAX_BODY_BYTES = 512 * 1024;

// ── Read micro-cache + in-flight coalescing ────────────────────────────────
// Under load (a coin pumping), hundreds of browsers poll IDENTICAL reads —
// the same Multicall3 eth_call, the same slot0, the same getLogs window.
// Without this, every one is a full upstream round-trip: the event loop
// saturates, upstreams rate-limit, and the site 502s (observed live during
// the first CHIP run at $1M). A 2s TTL turns N identical polls into 1
// upstream call; the inflight map additionally collapses CONCURRENT misses
// for the same key into a single fetch. Writes and tx-status reads are
// deliberately never cached.
const CACHEABLE = new Set([
  "eth_call",
  "eth_blockNumber",
  "eth_getBalance",
  "eth_getLogs",
  "eth_getBlockByNumber",
  "eth_gasPrice",
  "eth_maxPriorityFeePerGas",
  "eth_feeHistory",
  "eth_chainId",
  "eth_getCode",
  "eth_getStorageAt",
]);
const DEFAULT_TTL_MS = 2_000;
const TTL_MS: Record<string, number> = {
  eth_chainId: 3_600_000, // immutable per chain
  eth_getCode: 60_000, // contracts don't change bytecode
  // Long enough to span one buys-poll window (lib/buys.ts BUYS_POLL_MS).
  //
  // The default 2s only collapsed visitors who happened to poll within the same
  // 2s of each other, which is a fifth of the cycle. Now that the buys poll snaps
  // its range to a shared block grid, every visitor in a given window asks for
  // identical params, so a TTL matching the window collapses ALL of them into one
  // upstream call instead of a fifth of them.
  //
  // Safe because every getLogs range we issue ends at or below a floored grid
  // block, never at head: the result is already final and cannot change. The
  // server-side scans (indexer, holders, migrated) query historical ranges, which
  // are immutable too.
  eth_getLogs: 10_000,
};
type CachedRead = { at: number; ttl: number; result: unknown };
const readCache = new Map<string, CachedRead>();
// key → promise resolving to the upstream `result` (undefined on failure).
const inflight = new Map<string, Promise<unknown>>();

type RpcCall = { jsonrpc?: string; id?: unknown; method?: string; params?: unknown };

/**
 * Cache key. MUST include the chain id: `eth_call` with identical params is a
 * completely different read on Robinhood than on Arc, and sharing an entry would
 * serve one chain's state as the other's.
 */
function cacheKey(c: RpcCall, chainId: number): string | null {
  if (typeof c?.method !== "string" || !CACHEABLE.has(c.method)) return null;
  try {
    return chainId + "|" + c.method + ":" + JSON.stringify(c.params ?? []);
  } catch {
    return null;
  }
}

function sweepCache(now: number) {
  if (readCache.size <= 5_000) return;
  for (const [k, v] of readCache) {
    if (now - v.at >= v.ttl) readCache.delete(k);
  }
}

function globalRateLimited(cost: number): boolean {
  const now = Date.now();
  globalHits = globalHits.filter((t) => now - t < WINDOW_MS);
  for (let i = 0; i < cost; i++) globalHits.push(now);
  return globalHits.length > MAX_GLOBAL_PER_WINDOW;
}

function rateLimited(ip: string, cost: number): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  for (let i = 0; i < cost; i++) recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) {
    for (const [k, v] of hits) {
      if (v.every((t) => now - t >= WINDOW_MS)) hits.delete(k);
    }
  }
  return recent.length > MAX_PER_WINDOW;
}

/**
 * Forward the JSON-RPC body: round-robin the primary pool so each Chainstack node
 * takes ~1/N of traffic (staying under its per-node rate limit), then fall through
 * the rest of the pool and the fallbacks (Alchemy, then public) on a 429 or 5xx.
 * Returns the first response that is neither, or the last throttled/errored one if
 * every upstream is exhausted.
 */
async function forward(bodyStr: string, chainId: number): Promise<{ status: number; text: string }> {
  const { pool, fallbacks: fbs } = upstreamsFor(chainId);
  // This request's try-order: a round-robin start within the pool, then the rest of
  // the pool, then the fallbacks. De-duped, and falls back to public if pool empty.
  const order: string[] = [];
  const n = pool.length;
  if (n > 0) {
    const start = rrCursors.get(chainId) ?? 0;
    rrCursors.set(chainId, (start + 1) % n);
    for (let i = 0; i < n; i++) order.push(pool[(start + i) % n]);
  }
  order.push(...fbs);
  const tryList = [...new Set(order)];

  let last: { status: number; text: string } | null = null;
  for (const url of tryList) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: bodyStr,
        cache: "no-store",
        // Healthy upstreams answer in <200ms; without a per-fetch deadline a
        // hanging node makes the whole fallthrough chain stack to 15s+ and the
        // request pile-up is what actually takes the site down.
        signal: AbortSignal.timeout(3_500),
      });
      const text = await res.text();
      if (res.status !== 429 && res.status < 500) return { status: res.status, text };
      last = { status: res.status, text }; // 429 / 5xx — try the next upstream
    } catch {
      // network error / timeout — try the next upstream
    }
  }
  return last ?? { status: 502, text: JSON.stringify({ error: "upstream unreachable" }) };
}

export async function POST(req: NextRequest) {
  // Which chain's upstreams to use. Absent = Robinhood, so pre-switcher clients
  // (and anything that hardcodes a bare /api/rpc) behave exactly as before.
  const chainParam = req.nextUrl.searchParams.get("chain");
  const chainId = chainParam ? Number(chainParam) : DEFAULT_CHAIN_ID;
  if (!Number.isFinite(chainId) || !ALLOWED_CHAINS.has(chainId)) {
    return NextResponse.json({ error: `unsupported chain: ${chainParam}` }, { status: 400 });
  }

  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "unknown";

  // Same-origin guard: this proxy is for THIS app's browser. Block cross-origin
  // browser callers so another site can't use our keyed upstreams as a free RPC.
  // A missing Origin (server-to-server, curl) is allowed but still rate-limited.
  const origin = req.headers.get("origin");
  if (origin) {
    try {
      if (new URL(origin).host !== req.headers.get("host")) {
        return NextResponse.json({ error: "forbidden origin" }, { status: 403 });
      }
    } catch {
      return NextResponse.json({ error: "forbidden origin" }, { status: 403 });
    }
  }

  // Reject oversized bodies before reading them — a huge batch is the drain vector.
  if (Number(req.headers.get("content-length") || 0) > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "request too large" }, { status: 413 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const single = !Array.isArray(body);
  const calls = Array.isArray(body) ? body : [body];
  if (calls.length > MAX_BATCH) {
    return NextResponse.json({ error: `batch too large (max ${MAX_BATCH})` }, { status: 413 });
  }

  // Relay/subscribe methods hard-block the whole request with 403 (as always).
  // Filter methods are handled per-call below with a soft "method not supported".
  for (const c of calls) {
    const method = (c as { method?: unknown })?.method;
    if (typeof method === "string" && HARD_BLOCKED_METHODS.has(method)) {
      return NextResponse.json({ error: `method not allowed: ${method}` }, { status: 403 });
    }
  }

  // Resolve what we can from the read-cache first; only the misses cost anything.
  type Slot = { call: RpcCall; key: string | null; response?: unknown };
  const slots: Slot[] = calls.map((c) => {
    const call = c as RpcCall;
    // Stateful filter methods: answer in place with a JSON-RPC "method not
    // supported" error (HTTP 200) so viem falls back to getLogs polling without
    // a red 403. Pre-populating `response` here means the slot is never counted
    // as a miss, never charged to the limiter, never cached or coalesced (its
    // cacheKey is null anyway), and flows through the single/batch assembly by id.
    const response =
      typeof call.method === "string" && SOFT_UNSUPPORTED_METHODS.has(call.method)
        ? { jsonrpc: "2.0", id: call.id ?? null, error: { code: -32601, message: "method not supported" } }
        : undefined;
    return { call, key: cacheKey(call, chainId), response };
  });
  const now = Date.now();
  for (const s of slots) {
    if (!s.key) continue;
    const hit = readCache.get(s.key);
    if (hit && now - hit.at < hit.ttl) {
      s.response = { jsonrpc: "2.0", id: s.call.id ?? null, result: hit.result };
    }
  }

  // Coalesce onto identical calls already in flight from OTHER requests.
  const waits: Promise<void>[] = [];
  for (const s of slots) {
    if (s.response || !s.key) continue;
    const p = inflight.get(s.key);
    if (p) {
      waits.push(
        p.then((result) => {
          if (result !== undefined) {
            s.response = { jsonrpc: "2.0", id: s.call.id ?? null, result };
          }
        }),
      );
    }
  }
  if (waits.length) await Promise.all(waits);

  const misses = slots.filter((s) => !s.response);

  // Charge the limiters ONLY for calls that will hit an upstream — cache hits
  // are near-free CPU and shouldn't burn a real user's window during a pump.
  if (misses.length > 0 && (globalRateLimited(misses.length) || rateLimited(ip, misses.length))) {
    return NextResponse.json({ error: "rate limited" }, { status: 429 });
  }

  if (misses.length > 0) {
    // Register in-flight promises so concurrent requests coalesce onto ours.
    const resolvers = new Map<string, (r: unknown) => void>();
    for (const s of misses) {
      if (!s.key || inflight.has(s.key)) continue;
      let resolve!: (r: unknown) => void;
      const p = new Promise<unknown>((res) => (resolve = res));
      inflight.set(s.key, p);
      resolvers.set(s.key, resolve);
      void p.finally(() => {
        if (inflight.get(s.key!) === p) inflight.delete(s.key!);
      });
    }

    try {
      const fwdBody =
        single && misses.length === 1
          ? JSON.stringify(misses[0].call)
          : JSON.stringify(misses.map((s) => s.call));
      const { status, text } = await forward(fwdBody, chainId);

      let parsed: unknown = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        // non-JSON upstream error body — handled below as a miss
      }
      const arr: Array<{ id?: unknown; result?: unknown; error?: unknown }> = Array.isArray(parsed)
        ? parsed
        : parsed
          ? [parsed as { id?: unknown }]
          : [];
      const byId = new Map(arr.map((r) => [r?.id, r]));

      const stamp = Date.now();
      for (const s of misses) {
        const r =
          byId.get(s.call.id) ?? (misses.length === 1 && arr.length === 1 ? arr[0] : undefined);
        if (r) {
          s.response = { ...r, id: s.call.id ?? r.id ?? null };
          if (s.key && r.error === undefined) {
            readCache.set(s.key, {
              at: stamp,
              ttl: TTL_MS[s.call.method!] ?? DEFAULT_TTL_MS,
              result: r.result,
            });
            resolvers.get(s.key)?.(r.result);
          }
        }
      }
      sweepCache(stamp);

      // Upstream gave us nothing usable for at least one call — return its raw
      // reply verbatim (same behavior the route always had on failure).
      if (slots.some((s) => !s.response)) {
        return new NextResponse(text, { status, headers: { "content-type": "application/json" } });
      }
    } finally {
      // Any resolver not already fired resolves undefined so coalesced waiters
      // fall through to their own retry rather than hanging forever.
      for (const res of resolvers.values()) res(undefined);
    }
  }

  return NextResponse.json(single ? slots[0].response : slots.map((s) => s.response));
}

export const runtime = "nodejs";
