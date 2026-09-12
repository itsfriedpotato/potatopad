import fs from "node:fs";
import path from "node:path";

/// Live prices for the Arc token index.
///
/// /tokens is server-rendered from a periodic scan (public/arc-tokens.json),
/// which means every figure on it is as old as the last index pass, and the pass
/// is manual and slow so it runs a long way behind. Block 18,184,571 was 10,520
/// blocks (90 minutes) back when this route was written and 36,827 blocks (5.1
/// hours) back a day later, by which point ten of the pools sampled had moved by
/// as much as 28%. This route is what closes that gap for the two figures that
/// move on their own: price and market cap.
///
/// The shape is taken from potato.fm's live buy feed (web/lib/buys.ts), with one
/// deliberate difference. There, every VISITOR polled and the /api/rpc proxy
/// coalesced identical requests, which is why that file snaps its block range to
/// a shared grid. Here the server is the only cursor holder, so there is nothing
/// to coalesce against and grid-snapping would only add latency.
///
/// The steady-state cost is two upstream requests per refresh (eth_blockNumber +
/// one eth_getLogs), at most once per REFRESH_TTL_MS for the WHOLE process,
/// independent of how many people have the page open and of how many pools
/// exist. Measured: 0 to 2 swaps and under 2KB per tick. A cold process pays
/// more, once, to catch up on however far the index pass has fallen behind - see
/// MAX_BACKFILL_PAGES, which is where that cost is bounded and justified.
///
/// What it does NOT do is poll per token or per pool. Uniswap v3's Swap topic is
/// the same on every pool, so ONE eth_getLogs filtered by topic alone, with no
/// address filter, covers the entire chain. Measured on Arc: a 9,000-block
/// window returned 186 swaps across 55 pools (36 of them indexed) in 189ms and
/// 161KB. Filtering by the 544 pool addresses instead would be 544 addresses of
/// request body for the same answer, and polling them individually would be 544
/// requests a tick.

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
/// 🔴 THE LAST-RESORT DEFAULT MUST BE ALIVE. This was
/// arc-mainnet-rpc.baracat.meme, which answered 502 to every request on
/// 2026-09-12 from two different networks, so a deployment with no ARC_RPC_URL
/// fell straight onto a host that could not answer anything.
const RPC_URL =
  process.env.ARC_RPC_URL ||
  process.env.NEXT_PUBLIC_ARC_RPC_URL ||
  "https://rpc.arc-scan.org";

/// The floor on how often the chain is actually read, for the whole process.
///
/// Arc mines a block every ~0.506s, so 10s is about 20 blocks: a swap is visible
/// here within one interval of landing. Faster would not show a reader anything
/// they could perceive on a 544-row table, and this endpoint's whole reason for
/// existing is that the RPC rate-limits, so the interval is the one number that
/// decides whether this feature survives a busy day.
const REFRESH_TTL_MS = 10_000;

/// Blocks per eth_getLogs call. Arc caps the span at 10,000 and refuses the
/// whole request rather than truncating it, so this stays under with room for an
/// off-by-one. About 75 minutes of chain.
const MAX_SPAN = 9_000n;

/// How many MAX_SPAN pages one refresh will walk to catch up.
///
/// The backfill was ONE page, and that was measured to be too few. The index
/// pass is manual and slow, so it runs a long way behind: at block 18,220,945 it
/// was 36,374 blocks back, 5.1 hours. Walking that whole gap found 54 indexed
/// pools that had traded since the pass, of which only 23 had also traded inside
/// the last 9,000 blocks. So a single-page backfill left 31 pools - well over
/// half of everything that had moved - sitting on a five-hour-old price, and the
/// moves being missed were not rounding: +42%, +18%, -7.9% on the pools sampled.
///
/// 24 pages is 216,000 blocks, about 30 hours, which covers an index pass that
/// missed a day. Measured at roughly 250ms and 160KB per page, so a healthy cold
/// walk is about 6 seconds and 25 upstream requests - eth_blockNumber plus 24
/// pages - ONCE per process. Every refresh after it is a single page, because
/// the cursor is then at the head.
///
/// The pessimistic bound is three times that, and saying 25 without saying so
/// would understate it: RPC_TRIES retries every call, so a flapping endpoint
/// costs up to 75 requests and, at RPC_TIMEOUT_MS an attempt plus backoff, can
/// hold `inflight` for the better part of twenty minutes. No reader waits on
/// that (SERVE_STALE_AFTER_MS), but for the whole stretch the route answers
/// `live: null` and every open tab sits on its 3-second cold-start interval.
/// That exposure is what buying a 30-hour catch-up costs, and it is why this
/// number is 24 and not 200.
///
/// It is a cap and not a guarantee, which is why `coveredFrom` below is reported
/// rather than assumed: past this the walk truncates and the UI has to stop
/// saying "since the index pass".
const MAX_BACKFILL_PAGES = 24;

/// Ceiling on a single upstream call, so PER PAGE of the walk below, not per
/// refresh. Generous, because nothing user-facing waits on it (see
/// SERVE_STALE_AFTER_MS) and because a full page is a ~160KB response: an 8s
/// ceiling was tried first and a cold run through a proxy tripped it, which
/// turned a slow first refresh into a reported outage. This only exists so a
/// permanently hung socket eventually releases the lock.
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

/// Attempts per upstream call, and why there is more than one.
///
/// A refresh is now a WALK, and a walk is only as reliable as its worst page: a
/// single failure discards the staged result and re-walks from the start on the
/// next refresh. At the usual 5 pages that is a cheap retry 10 seconds later. At
/// the 24-page cap it is not - the endpoint 504s under sustained use often
/// enough that one was observed inside 15 sequential requests while this was
/// being measured, which at that rate makes an unretried cold walk closer to a
/// coin flip than a catch-up, each attempt costing another 24 requests.
///
/// Three attempts with 400ms then 800ms between them. Short, because nothing
/// user-facing is waiting (see SERVE_STALE_AFTER_MS) and a page that is still
/// failing after a second of backoff is an endpoint that is down rather than
/// busy, which the 10-second refresh cycle already handles.
const RPC_TRIES = 3;

async function rpcOnce<T>(method: string, params: unknown[]): Promise<T> {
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

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  let last: unknown;
  for (let i = 0; i < RPC_TRIES; i++) {
    try {
      return await rpcOnce<T>(method, params);
    } catch (err) {
      last = err;
      // Every call this route makes is a read, so replaying one cannot do
      // anything but cost a request.
      if (i < RPC_TRIES - 1) await new Promise((r) => setTimeout(r, 400 * 2 ** i));
    }
  }
  throw last instanceof Error ? last : new Error(`${method}: failed`);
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
  /// 1 up, -1 down, 0 unchanged, against the price this route held immediately
  /// before: the preceding swap in the same pool, or the index price if this is
  /// the first swap since the pass.
  ///
  /// That is the reader's previous figure in the ordinary case of one swap per
  /// poll, and only that case. Two swaps between polls collapse to one quote
  /// carrying the direction of the LAST leg, so a pool that fell then rose by
  /// less reports 1 while the number on screen goes down. Correcting it would
  /// mean the route tracking what each client last received, which is per-client
  /// state this deliberately does not keep - the whole design is one shared
  /// cursor. It is a tint on a 4-second flash, not the figure itself.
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
/// The earliest block from which swaps have been followed WITHOUT a hole.
///
/// Normally the block after the index pass, which is what lets the UI say
/// "since the index pass". It is only higher when a walk hit MAX_BACKFILL_PAGES
/// and truncated, and the point of carrying it is that the reader is then told a
/// block instead of a claim we did not earn.
let coveredFrom = 0n;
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
    if (BigInt(indexBlock) > scannedTo) {
      scannedTo = BigInt(indexBlock);
      // The new pass re-established every price at its own block, so coverage
      // restarts from it. Left alone this would still name the block a previous,
      // older index pass was truncated to.
      coveredFrom = 0n;
    }
  } catch {
    // A half-written file during a re-index. Keep the previous map and try again
    // on the next refresh; mtime is deliberately not advanced.
  }
}

async function refresh(): Promise<void> {
  loadIndex();

  // Nothing to price against. A missing or half-written index file leaves
  // poolMeta empty, and every log the walk fetched would then be dropped by the
  // `if (!meta)` test below.
  //
  // Skipping it is not a micro-optimisation. With no index, indexBlock is 0, so
  // the window arithmetic starts the walk at block 1, decides the gap is past
  // the cap, and asks for the full 24-page span: 25 upstream requests against a
  // rate-limiting endpoint to learn precisely nothing. The single-window version
  // this replaced cost one request in the same situation, which is how the case
  // stayed invisible. Reachable in practice - a process that restarts while the
  // indexer is rewriting the file lands here, and /tokens is showing "the index
  // is being rebuilt" throughout, so there is nothing on screen to update.
  //
  // Reported as NOT live, because it is not: the page says live updates are
  // unavailable rather than claiming to follow swaps it has no way to apply.
  if (poolMeta.size === 0) {
    lastRefreshMs = Date.now();
    lastOk = false;
    return;
  }

  const head = BigInt(await rpc<string>("eth_blockNumber", []));

  // A cold process backfills from the index pass; a warm one continues from its
  // cursor. Either way the walk never reaches back past the pass, because those
  // swaps are already priced into the numbers the page was rendered with.
  const floor = BigInt(indexBlock);
  let from = scannedTo > 0n ? scannedTo + 1n : floor + 1n;
  if (from <= floor) from = floor + 1n;

  // Truncate the OLD end, never the new one. A pool that traded both before and
  // after the cut gets its price from the later page regardless, so the blocks
  // worth dropping are always the oldest ones. `hole` is the honest part: past
  // the cap there is a stretch we did not read, and the response has to say so
  // rather than let the UI keep claiming coverage from the index pass.
  // +1n because the range is inclusive at both ends: without it a maximal walk
  // is 216,001 blocks and takes a 25th page for one block.
  const span = BigInt(MAX_BACKFILL_PAGES) * MAX_SPAN;
  let hole = false;
  if (head > from && head - from >= span) {
    from = head - span + 1n;
    hole = true;
  }
  if (from > head) {
    // The chain has not produced a block since the last refresh.
    lastRefreshMs = Date.now();
    lastOk = true;
    return;
  }

  // Staged, not merged as we go - and NOT because a partial walk would be
  // incoherent. Pages run strictly forward from `from`, so a walk that dies on
  // page 4 of 5 has read a contiguous prefix with no hole in it, and publishing
  // that prefix with `scannedTo` moved to its last block would be perfectly
  // sound. The reason is the anchor, not correctness: a fresh visitor takes
  // `openedAtBlock` from the first head this route reports as live, so a cursor
  // that crept forward mid-walk would let one anchor part way through and then
  // flash every row the remaining pages delivered, as though thirty hours of
  // backfill had just traded. See the commit block below.
  const staged = new Map<string, Quote>();

  for (let lo = from; lo <= head; lo += MAX_SPAN) {
    const hi = lo + MAX_SPAN - 1n > head ? head : lo + MAX_SPAN - 1n;
    const logs = await rpc<RpcLog[]>("eth_getLogs", [
      {
        fromBlock: "0x" + lo.toString(16),
        toBlock: "0x" + hi.toString(16),
        // Topic only, no address filter: one request for the whole chain,
        // whatever the pool count. Filtering by the 544 indexed pools instead
        // would be 544 addresses of request body for the same answer, and
        // polling them individually would be 544 requests a tick.
        topics: [SWAP_TOPIC],
      },
    ]);

    // In log order, so within a page the last swap in a pool wins.
    for (const log of logs) {
      const meta = poolMeta.get(log.address?.toLowerCase() ?? "");
      // Not an indexed pool: one under the liquidity floor, a pair not quoted in
      // USDC, a second fee tier of a token whose deepest pool is elsewhere, or a
      // contract that simply emits this topic. Measured over 9,000 blocks: 55
      // pools traded and 36 were indexed ones.
      if (!meta) continue;
      const block = Number(log.blockNumber);
      if (!Number.isFinite(block) || block <= indexBlock) continue;
      const sqrtP = decodeSwapSqrtPrice(log.data ?? "");
      if (sqrtP === null || sqrtP === 0n) continue;

      // Monotonic in block height, so the merge cannot walk a token backwards to
      // an older price. Pages run forward and this is redundant today; it is
      // what keeps the walk correct if it is ever reordered, retried per page,
      // or resumed, and it costs one comparison.
      const held = staged.get(meta.token);
      if (held && held.block >= block) continue;

      const price = usdcPerTokenX18(sqrtP, meta.usdcIsToken0, meta.decimals);
      // The baseline for `dir` is the last price THIS ROUTE held: an earlier
      // swap in this same walk, else the quote already being served, else the
      // price the index published. Usually the reader's previous figure too, but
      // not the same claim - see `Quote.dir`. Inside a backfill walk it is
      // certainly not, because nobody was ever shown the intermediate legs.
      const prev = held ?? quotes.get(meta.token);
      const before = prev ? prev.price : meta.indexPrice;
      staged.set(meta.token, {
        price,
        cap: capUsdc6(meta.supply, price, meta.decimals),
        block,
        dir: price > before ? 1 : price < before ? -1 : 0,
      });
    }
  }

  // Commit. Everything from here down is synchronous, so a request either sees
  // the whole walk or none of it, and `head` can never be published as scanned
  // while the quotes behind it are still arriving - which is what would anchor a
  // fresh visitor mid-walk and flash every row that landed after them.
  for (const [token, q] of staged) {
    const held = quotes.get(token);
    if (held && held.block >= q.block) continue;
    quotes.set(token, q);
  }
  if (hole || coveredFrom === 0n) coveredFrom = from;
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
      /// The earliest block this quote set is founded on. Equal to indexBlock+1
      /// in the normal case; higher only when the catch-up walk hit its page cap
      /// and left an unread stretch behind it. The client compares the two and
      /// changes what it claims, so that a truncated walk cannot go on being
      /// described as covering everything since the index pass.
      coveredFrom: Number(coveredFrom),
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
