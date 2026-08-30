import fs from "node:fs";
import path from "node:path";

/// Live prices for the Arc token index.
///
/// /tokens is server-rendered from a periodic scan (public/arc-tokens.json),
/// which means every figure on it is as old as the last index pass - block
/// 18,184,571 was already 10,520 blocks (about 90 minutes) behind the chain when
/// this route was written, and five of the twelve pools sampled at that moment
/// had moved between 0.3% and 3.5%. This route is what closes that gap for the
/// two figures that move on their own: price and market cap.
///
/// The shape is taken from potato.fm's live buy feed (web/lib/buys.ts), with one
/// deliberate difference. There, every VISITOR polled and the /api/rpc proxy
/// coalesced identical requests, which is why that file snaps its block range to
/// a shared grid. Here the server is the only cursor holder, so there is nothing
/// to coalesce against and grid-snapping would only add latency. The cost of
/// this endpoint is therefore fixed at two upstream requests per refresh
/// (eth_blockNumber + eth_getLogs), at most once per REFRESH_TTL_MS for the
/// whole process, independent of how many people have the page open and of how
/// many pools exist.
///
/// What it does NOT do is poll per token or per pool. Uniswap v3's Swap topic is
/// the same on every pool, so ONE eth_getLogs filtered by topic alone, with no
/// address filter, covers the entire chain. Measured on Arc: a 9,000-block
/// window returned 214 swaps across 37 pools in 255ms, and a 200-block window
/// (about one refresh interval) returned 2 swaps in 1.8KB. Filtering by the 544
/// pool addresses instead would be 544 addresses of request body for the same
/// answer, and polling them individually would be 544 requests a tick.

/// Route handlers are uncached by default, and this one reads the request URL,
/// so it is dynamic either way. Stated anyway so no future build-time
/// prerendering attempt can freeze a price into the deployment.
export const dynamic = "force-dynamic";

/// Uniswap v3 `Swap(address,address,int256,int256,uint160,uint128,int24)`.
const SWAP_TOPIC = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";

/// The 6-decimal ERC-20 view of Arc's native USDC: the quote side of every pool
/// the index carries.
const USDC = "0x3600000000000000000000000000000000000000";

const Q96 = 2n ** 96n;

/// Arc endpoints are not interchangeable. rpc.arc-scan.org, which the indexer
/// and lib/arc.ts fall back to, answers 429 under any sustained polling, and
/// this route polls forever. So the fallback here is the endpoint that holds up,
/// and it differs from the rest of the repo on purpose rather than by drift.
const RPC_URL =
  process.env.ARC_RPC_URL ||
  process.env.NEXT_PUBLIC_ARC_RPC_URL ||
  "https://arc-mainnet-rpc.baracat.meme";

/// The floor on how often the chain is actually read, for the whole process.
///
/// Arc mines a block every ~0.506s, so 10s is about 20 blocks: a swap is visible
/// here within one interval of landing. Faster would not show a reader anything
/// they could perceive on a 544-row table, and this endpoint's whole reason for
/// existing is that the RPC rate-limits, so the interval is the one number that
/// decides whether this feature survives a busy day.
const REFRESH_TTL_MS = 10_000;

/// How far back a cold process looks on its first refresh.
///
/// Not a tuning knob: the index is typically an hour or more behind by the time
/// anyone loads the page, so without a backfill the first visitor after a deploy
/// would see index prices until something happened to trade. 9,000 blocks is
/// about 75 minutes, and stays under Arc's 10,000-block eth_getLogs cap with
/// room to spare (the cap is on the span, and an off-by-one against it fails the
/// whole request rather than truncating it).
const WARM_SPAN = 9_000n;
const MAX_SPAN = 9_000n;

/// Ceiling on a single upstream call. Generous, because nothing user-facing
/// waits on it (see SERVE_STALE_AFTER_MS) and because the cold backfill is a
/// 186KB response: an 8s ceiling was tried first and a cold run through a proxy
/// tripped it, which turned a slow first refresh into a reported outage. This
/// only exists so a permanently hung socket eventually releases the lock.
const RPC_TIMEOUT_MS = 15_000;

/// How long a REQUEST will wait on a refresh before answering with what the
/// process already holds.
///
/// The refresh is background maintenance, not part of serving: the page is
/// already painted with index prices by the time anything calls this, so a
/// caller that blocks on a slow chain read buys nothing and can only make the
/// page stutter. A refresh that overruns this keeps running and lands in the
/// next poll, one interval later. 2.5s is comfortably past the ~150ms a healthy
/// refresh takes, so the common case still answers with the very freshest data.
const SERVE_STALE_AFTER_MS = 2_500;

type RpcLog = {
  address: string;
  data: string;
  blockNumber: string;
  topics: string[];
};

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: {"content-type": "application/json"},
    body: JSON.stringify({jsonrpc: "2.0", id: 1, method, params}),
    cache: "no-store",
    signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
  });
  const text = await res.text();
  // Arc's RPC endpoints answer with an HTML error page often enough that this
  // is a load-bearing check and not defensive habit: a body starting with "<"
  // is a failure, and JSON.parse would report it as a syntax error somewhere
  // rather than as the endpoint being down.
  if (!res.ok || text.trimStart().startsWith("<")) {
    throw new Error(`${method}: HTTP ${res.status}`);
  }
  let json: {result?: T; error?: {message?: string}};
  try {
    json = JSON.parse(text) as typeof json;
  } catch {
    throw new Error(`${method}: response was not JSON`);
  }
  if (json.error) throw new Error(`${method}: ${json.error.message ?? "rpc error"}`);
  if (json.result === undefined) throw new Error(`${method}: no result`);
  return json.result;
}

/// USDC 6dp-units per whole token, scaled by 1e18 - the exact quantity the index
/// stores as `priceUsdc6X18`.
///
/// Mirrors `usdcPerTokenX18` in contracts-ark/tools/arc-tokens.mjs term for
/// term, and that is the point: this route overwrites a number the indexer
/// produced, so a formula that merely agreed to a few decimals would shift every
/// row on the first tick with no trade behind it, which reads as a bug. Checked
/// against the live chain on twelve tokens spanning both sides of the
/// token0/token1 flip: seven reproduced the stored price and market cap exactly
/// (their pools had not traded since the pass) and five differed by the fraction
/// of a percent their pool had genuinely moved.
function usdcPerTokenX18(sqrtP: bigint, usdcIsToken0: boolean, decimals: number): bigint {
  if (sqrtP === 0n) return 0n;
  const unit = 10n ** BigInt(decimals);
  // (sqrtP/2^96)^2 is token1 per token0 in RAW units, so which side USDC sits on
  // decides whether it has to be inverted.
  if (usdcIsToken0) return (unit * 10n ** 18n * Q96 * Q96) / (sqrtP * sqrtP);
  return (sqrtP * sqrtP * unit * 10n ** 18n) / (Q96 * Q96);
}

/// Two sequential floor divisions, not one combined denominator. The indexer
/// writes it this way and the two forms disagree in the last unit, which is
/// enough to make an untraded row tick when nothing happened.
function capUsdc6(supply: bigint, priceX18: bigint, decimals: number): bigint {
  return (supply * priceX18) / 10n ** BigInt(decimals) / 10n ** 18n;
}

/// sqrtPriceX96 out of a Swap's data blob.
///
/// The blob is (int256 amount0, int256 amount1, uint160 sqrtPriceX96,
/// uint128 liquidity, int24 tick), so this is the THIRD word, and it is the
/// pool price immediately AFTER the trade. That is what makes a swap self
/// sufficient: the log states the new price, so nothing here has to go back and
/// re-read the pool. Verified against the chain - the last swap's third word
/// equalled the pool's current slot0 sqrtPriceX96 exactly.
///
/// Read UNSIGNED, unlike the two amounts before it. uint160 never fills a
/// 256-bit word, so a two's-complement read would never trip on real data and
/// would be wrong in exactly the way nobody finds.
function decodeSwapSqrtPrice(data: string): bigint | null {
  const hex = data.startsWith("0x") ? data.slice(2) : data;
  // Five words. Anything shorter is not this event, whatever its topic says:
  // topic0 is unauthenticated, any contract on Arc can emit it with any payload.
  if (hex.length < 320) return null;
  return BigInt("0x" + hex.slice(128, 192));
}

type PoolMeta = {
  token: string;
  decimals: number;
  supply: bigint;
  usdcIsToken0: boolean;
  /// The price the index published, which is what a reader is looking at until
  /// this route says otherwise. Kept so the first live update for a token can
  /// say which way it moved.
  indexPrice: bigint;
};

type Quote = {
  price: bigint;
  cap: bigint;
  block: number;
  /// 1 up, -1 down, 0 unchanged, against whatever the reader was shown before.
  dir: number;
};

// ---------------------------------------------------------------------------
// Process-wide state. This is the whole coalescing story: one cursor, one set of
// quotes, one in-flight refresh, shared by every visitor.
// ---------------------------------------------------------------------------

let poolMeta = new Map<string, PoolMeta>();
let indexBlock = 0;
let indexMtimeMs = -1;
const quotes = new Map<string, Quote>();
let scannedTo = 0n;
let lastRefreshMs = 0;
let lastOk = false;
let inflight: Promise<void> | null = null;

/// Rebuild the pool map when the index file changes on disk.
///
/// Read inside the request rather than at module scope, so `next build` never
/// depends on the file being there and a regenerated index is picked up by a
/// running server instead of needing a restart. The mtime check is what keeps
/// this from re-parsing 237KB of JSON on every refresh.
function loadIndex(): void {
  const file = path.join(process.cwd(), "public", "arc-tokens.json");
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    // Missing index: page.tsx already degrades to "being rebuilt", and there is
    // nothing here to update prices ON. Keep whatever map we had.
    return;
  }
  if (stat.mtimeMs === indexMtimeMs) return;

  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as {
      generatedAtBlock?: string | number;
      tokens?: {
        address: string;
        decimals: number;
        totalSupply: string;
        priceUsdc6X18: string;
        pool: string;
      }[];
    };
    const next = new Map<string, PoolMeta>();
    for (const t of raw.tokens ?? []) {
      next.set(t.pool.toLowerCase(), {
        token: t.address.toLowerCase(),
        decimals: t.decimals,
        supply: BigInt(t.totalSupply),
        // Derived from the addresses alone, and sound because the factory sorts
        // token0 < token1 and this pool is that token against USDC by
        // construction of the index. 0x3600 sits about 21% up the address space,
        // so roughly one token in five sorts below it and flips: on the index of
        // 2026-08-29, 120 of 544. Getting this backwards inverts their price
        // rather than erroring, which is why it is checked against the chain
        // (see usdcPerTokenX18) and not just reasoned about.
        usdcIsToken0: BigInt(USDC) < BigInt(t.address),
        indexPrice: BigInt(t.priceUsdc6X18),
      });
    }
    poolMeta = next;
    indexMtimeMs = stat.mtimeMs;
    indexBlock = Number(raw.generatedAtBlock ?? 0);

    // A fresh index pass has already priced every pool at its own block, so
    // anything we learned before it is no longer news - and re-serving it would
    // push a row BACKWARDS to an older price than the page was rendered with.
    for (const [addr, q] of quotes) if (q.block <= indexBlock) quotes.delete(addr);
    if (BigInt(indexBlock) > scannedTo) scannedTo = BigInt(indexBlock);
  } catch {
    // A half-written file during a re-index. Keep the previous map and try again
    // on the next refresh; mtime is deliberately not advanced.
  }
}

async function refresh(): Promise<void> {
  loadIndex();

  const head = BigInt(await rpc<string>("eth_blockNumber", []));

  // A cold process backfills; a warm one continues from its cursor. Either way
  // the window never reaches back past the index pass, because those swaps are
  // already priced into the numbers the page was rendered with.
  const floor = BigInt(indexBlock);
  let from = scannedTo > 0n ? scannedTo + 1n : (head > WARM_SPAN ? head - WARM_SPAN : 0n);
  if (from <= floor) from = floor + 1n;
  // A process that has been idle longer than the cap (nobody on the page for an
  // hour) cannot ask for the whole gap: eth_getLogs is capped at 10,000 blocks
  // and would refuse the request outright. Skipping the gap costs nothing a
  // reader can see - a pool that traded only inside it keeps its index price,
  // which is exactly the state every unobserved pool is already in.
  if (head > from && head - from > MAX_SPAN) from = head - MAX_SPAN;
  if (from > head) {
    // The chain has not produced a block since the last refresh.
    lastRefreshMs = Date.now();
    lastOk = true;
    return;
  }

  const logs = await rpc<RpcLog[]>("eth_getLogs", [
    {
      fromBlock: "0x" + from.toString(16),
      toBlock: "0x" + head.toString(16),
      // Topic only, no address filter: one request for the whole chain.
      topics: [SWAP_TOPIC],
    },
  ]);

  // In log order, so the last swap in a pool is the one that wins.
  for (const log of logs) {
    const meta = poolMeta.get(log.address?.toLowerCase() ?? "");
    // Not an indexed pool: a pool under the liquidity floor, a pair that is not
    // quoted in USDC, a second fee tier of a token whose deepest pool is
    // elsewhere, or a contract that simply emits this topic. 37 pools traded in
    // the 9,000-block window measured and only 25 were indexed ones.
    if (!meta) continue;
    const block = Number(log.blockNumber);
    if (!Number.isFinite(block) || block <= indexBlock) continue;
    const sqrtP = decodeSwapSqrtPrice(log.data ?? "");
    if (sqrtP === null || sqrtP === 0n) continue;

    const price = usdcPerTokenX18(sqrtP, meta.usdcIsToken0, meta.decimals);
    const prev = quotes.get(meta.token);
    const before = prev ? prev.price : meta.indexPrice;
    quotes.set(meta.token, {
      price,
      cap: capUsdc6(meta.supply, price, meta.decimals),
      block,
      dir: price > before ? 1 : price < before ? -1 : 0,
    });
  }

  scannedTo = head;
  lastRefreshMs = Date.now();
  lastOk = true;
}

/// At most one refresh in flight, and at most one per TTL.
///
/// The in-flight share is not an optimisation, it is the difference between a
/// busy page costing two upstream requests every 10s and costing two per
/// visitor: fifty tabs ticking at once all await the same promise.
async function ensureFresh(): Promise<void> {
  if (Date.now() - lastRefreshMs < REFRESH_TTL_MS) return;
  if (inflight) return inflight;
  inflight = refresh()
    .catch((err: unknown) => {
      // The cursor is deliberately NOT advanced, so the next refresh re-asks for
      // the same range and a transient failure loses no swaps. Quotes already
      // held stay exactly as they are: the last price we actually saw is better
      // than the index price, and far better than a blank column.
      lastOk = false;
      lastRefreshMs = Date.now(); // do not hammer a failing endpoint
      console.warn("[live-prices] refresh failed:", (err as Error)?.message ?? err);
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export async function GET(request: Request) {
  // Never block a reader on the chain. Whatever the refresh has NOT finished
  // doing by now is simply not in this answer, and will be in the next one.
  let bail: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    ensureFresh(),
    new Promise<void>((resolve) => {
      bail = setTimeout(resolve, SERVE_STALE_AFTER_MS);
    }),
  ]);
  clearTimeout(bail);

  // The client sends the highest block it has already applied, so a steady-state
  // tick carries only what actually moved - typically nothing, or one or two
  // tokens. Absent (a fresh page load) means "everything you have", which is
  // bounded by the number of indexed pools that have traded since the index
  // pass, at most 544 small entries.
  const sinceRaw = Number(new URL(request.url).searchParams.get("since"));
  const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? sinceRaw : 0;

  const out: {
    address: string;
    priceUsdc6X18: string;
    marketCapUsdc6: string;
    block: number;
    dir: number;
  }[] = [];
  for (const [address, q] of quotes) {
    if (q.block <= since) continue;
    // Decimal strings, like every other amount that crosses this boundary: JSON
    // has no bigint, and a market cap in 6dp units passes 2^53 at about $9bn.
    out.push({
      address,
      priceUsdc6X18: q.price.toString(),
      marketCapUsdc6: q.cap.toString(),
      block: q.block,
      dir: q.dir,
    });
  }

  return Response.json(
    {
      /// The block swaps have been followed to. NOT a claim that every row is
      /// current as of it: a pool that has not traded since the index pass has
      /// no quote here at all, which is the correct answer for it.
      head: Number(scannedTo),
      indexBlock,
      /// Three states, not two. null means no refresh has finished yet, which
      /// is where a cold process answers from and is NOT the same as a failure:
      /// reporting it as one would open the page on "live updates are
      /// unavailable" every time the first request outran the first refresh.
      /// False means the last attempt threw, and the client says so rather than
      /// letting an ageing page keep claiming to be live.
      live: lastRefreshMs === 0 ? null : lastOk,
      quotes: out,
    },
    {headers: {"cache-control": "no-store"}}
  );
}
