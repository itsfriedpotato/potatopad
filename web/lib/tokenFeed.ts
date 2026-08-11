import { createPublicClient, parseAbiItem, type Address, type PublicClient } from "viem";
import {
  CHAINS,
  GECKOTERMINAL_NETWORKS,
  WETH_ADDRESSES,
  allPadDeployments,
  robinhoodChain,
  ZERO_ADDRESS,
  type PadKind,
  type Dex,
} from "@/lib/config";
import { potatoPadAbi, potatoPoorTokenAbi } from "@/lib/abi";
import { serverTransport } from "@/lib/serverRpc";

/**
 * Server-side, cached Discover feed — the single source the `/api/tokens` route,
 * the token page's `generateMetadata`, and its `opengraph-image` all read from.
 *
 * The `TokenCreated` log scan across all pads runs ONCE here and is cached in
 * memory for a short TTL, so every consumer shares one scan instead of each
 * hammering the RPC. A poor-man's indexer.
 */

const tokenCreatedEvent = parseAbiItem(
  "event TokenCreated(address indexed token, address indexed creator, string name, string symbol, address pool, string imageURI, string website, string twitter, string telegram)",
);

// Uniswap V3 Swap — scanned server-side to derive each token's most-recent BUY
// time for the "Recent buys" sort (see scanRecentBuys).
const swapEvent = parseAbiItem(
  "event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)",
);

const LOG_CHUNK = 9_000n; // Chainstack (Robinhood RPC) caps eth_getLogs at ~10k blocks (probed); 9k stays safely under.
const SCAN_CONCURRENCY = 6; // windows fetched at once — fast without a CU spike.
const CACHE_TTL_MS = 90_000;
const CHUNK_RETRIES = 3; // a window survives transient RPC blips instead of aborting the scan.
// If more than this fraction of a pad's windows never succeed, the scan is too
// incomplete to trust — flag `unavailable` so the client retries (vs. caching a
// half-empty feed or, worse, flashing "nothing planted").
const MAX_FAILED_FRACTION = 0.25;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface TokenCreatedArgs {
  token: Address;
  creator: Address;
  name: string;
  symbol: string;
  pool: Address;
  imageURI: string;
  website: string;
  twitter: string;
  telegram: string;
}
type CreatedLog = { blockNumber: bigint | null; args: Partial<TokenCreatedArgs> };

export interface CreationDTO {
  token: Address;
  /**
   * Chain this token was launched on. Set on every row, because once the
   * combined feed merges two chains the chain is no longer inferable from the
   * surrounding payload, and pricing/links/badges all depend on it.
   */
  chainId: number;
  creator: Address;
  name: string;
  symbol: string;
  pool: Address;
  imageURI: string;
  website: string;
  twitter: string;
  telegram: string;
  timestamp: number;
  /** decimal string — JSON has no bigint; the client converts back. */
  blockNumber: string;
  pad: Address;
  /** 24h USD volume from GeckoTerminal (0 if unindexed) — drives "Recent buys". */
  volume24Usd: number;
  /** Which pad kind launched it: "curve" (bonding curve) or "direct" (legacy). */
  kind: PadKind;
  /**
   * Which AMM its pool lives on, from the pad that launched it.
   *
   * Robinhood hosts Uniswap V3 and up. at once, so the feed can carry rows from
   * both. Their `slot0` shapes differ, so a row priced with the wrong ABI reads
   * as no price at all rather than as an error. Absent means "univ3", which is
   * correct for every pad that predates up.
   */
  dex?: Dex;
  /** Launched in "Give the Poor Mode" (tiered caps + weighted fee rewards). */
  poor?: boolean;
  /**
   * Holder-rewards launch (createRewardToken): the creator's fee share is paid
   * to holders pro-rata. Read from the pad's `rewardTerms(token).enabled`. A
   * Give-the-Poor token is also a reward token, so `poor` implies `rewards`; the
   * UI shows the poor badge in that case.
   */
  rewards?: boolean;
  /**
   * Cashback launch: a reward token with the creator locked to 0% (all fees to
   * holders) — what "Give the Poor" launches now. Drives the "Give to the Poor"
   * badge instead of the plain "Rewards holders" one.
   */
  cashback?: boolean;
  /**
   * Unix ms of this token's most-recent on-chain BUY, from a server-side Swap
   * scan over a recent window (undefined if none in the window). Drives the
   * "Recent buys" sort with a real order on first paint; the client's live Swap
   * watch layers fresher buys on top. This is the accurate signal — volume24Usd
   * is 0 for the many pools GeckoTerminal never indexes.
   */
  lastBuyMs?: number;
}
export type FeedState = "fresh" | "stale" | "unavailable";

export interface FeedPayload {
  chainId: number;
  /** unix ms — stamped on every loadFeed return (incl. cache hits). */
  servedAt: number;
  /** unix ms — last successful scan; 0 if never. */
  scanCompletedAt: number;
  state: FeedState;
  creations: CreationDTO[];
  /** @deprecated prefer `state`; true iff state === "unavailable" */
  unavailable: boolean;
}

/**
 * Most-recent BUY time per token (unix ms), scanned server-side across all pools
 * ONCE per feed refresh (cached), so the "Recent buys" sort has a real order
 * without every visitor re-scanning. A BUY sends the quote asset (WETH) INTO the
 * pool — the quote-side amount is positive; a sell is ignored. Window is
 * ~2 hours (8 * LOG_CHUNK blocks; Robinhood is ~0.1s/block): long enough to order
 * freshly-traded coins, short enough that stale coins fall through to the
 * newest-first tie-break. Best-effort — any failure yields an empty map.
 */
async function scanRecentBuys(
  client: Pick<PublicClient, "getLogs" | "getBlock">,
  chainId: number,
  creations: CreationDTO[],
  latest: bigint,
): Promise<Map<string, number>> {
  const weth = (WETH_ADDRESSES[chainId] ?? ZERO_ADDRESS).toLowerCase();
  if (weth === ZERO_ADDRESS.toLowerCase()) return new Map();
  const poolToToken = new Map<string, string>();
  for (const c of creations) {
    if (c.pool && c.pool !== ZERO_ADDRESS) {
      poolToToken.set(c.pool.toLowerCase(), c.token.toLowerCase());
    }
  }
  const pools = [...poolToToken.keys()] as Address[];
  if (pools.length === 0) return new Map();

  const WINDOWS = 8; // ~2 hours
  const ranges: Array<{ from: bigint; to: bigint }> = [];
  for (let i = 0; i < WINDOWS; i++) {
    const to = latest - BigInt(i) * LOG_CHUNK;
    if (to <= 0n) break;
    ranges.push({ to, from: to > LOG_CHUNK ? to - LOG_CHUNK + 1n : 0n });
  }
  // Scan windows SEQUENTIALLY, not all at once: only ONE window's logs are held
  // in memory at a time (then discarded), so a busy pool can't spike the
  // container's memory. We keep only the tiny latest-buy-block map. Fetching all
  // 8 windows in parallel held every window's logs at once — enough to OOM a
  // small container.
  const lastBuyBlock = new Map<string, bigint>();
  for (const r of ranges) {
    const logs = await client
      .getLogs({ address: pools, event: swapEvent, fromBlock: r.from, toBlock: r.to })
      .catch(() => []);
    for (const log of logs) {
      const token = poolToToken.get(log.address.toLowerCase());
      if (!token) continue;
      const a0 = (log.args as { amount0?: bigint }).amount0 ?? 0n;
      const a1 = (log.args as { amount1?: bigint }).amount1 ?? 0n;
      const quoteIn = BigInt(token) < BigInt(weth) ? a1 : a0; // WETH into pool = buy
      if (quoteIn <= 0n) continue; // a sell sends WETH out
      const blk = log.blockNumber;
      if (blk === null) continue;
      const prev = lastBuyBlock.get(token);
      if (prev === undefined || blk > prev) lastBuyBlock.set(token, blk);
    }
  }
  if (lastBuyBlock.size === 0) return new Map();
  // Exact timestamps for the (few) distinct latest-buy blocks.
  const blocks = [...new Set(lastBuyBlock.values())];
  const tsByBlock = new Map<bigint, number>();
  for (let i = 0; i < blocks.length; i += 20) {
    const got = await Promise.all(
      blocks.slice(i, i + 20).map((n) => client.getBlock({ blockNumber: n }).catch(() => null)),
    );
    for (const b of got) if (b) tsByBlock.set(b.number, Number(b.timestamp) * 1000);
  }
  const out = new Map<string, number>();
  for (const [token, blk] of lastBuyBlock) {
    const ms = tsByBlock.get(blk);
    if (ms) out.set(token, ms);
  }
  return out;
}

/** Default chain when a caller does not specify one (keeps old call sites working). */
export const DEFAULT_FEED_CHAIN_ID = robinhoodChain.id;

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

/**
 * ALL mutable feed state, per chain.
 *
 * Every field here used to be a bare module-level variable, which was correct
 * only while there was exactly one chain. Keyed by chain id, two chains can be
 * scanned independently without one's cache, cooldown or in-flight scan being
 * served as the other's.
 */
interface ChainFeedState {
  /** In-process content cache (not the full response — servedAt is always re-stamped). */
  cache: {
    creations: CreationDTO[];
    scanCompletedAt: number;
    state: Exclude<FeedState, "unavailable">;
    expiresAt: number;
  } | null;
  /** Cooldown after a cold unavailable so /api/tokens can't force full rescans. */
  unavailableUntil: number;
  /** Legacy pads are immutable history: scanned once, kept for the process lifetime. */
  legacyTagged: PadTag[] | null;
  /**
   * Active-pad TokenCreated scan checkpoint, per pad: the accumulated tokens
   * (deduped) plus the gap-free block we've scanned through. Lets each refresh
   * scan only NEW blocks instead of re-reading the pad's whole history from
   * startBlock every 90s — which, on ~0.1s blocks, was a primary RPC-usage source.
   */
  activeScan: Map<string, { byToken: Map<string, PadTag>; scannedTo: bigint }>;
  /** Concurrent cold-cache callers share ONE scan. */
  inFlight: Promise<FeedPayload> | null;
}

const feedState = new Map<number, ChainFeedState>();

function stateFor(chainId: number): ChainFeedState {
  let s = feedState.get(chainId);
  if (!s) {
    s = { cache: null, unavailableUntil: 0, legacyTagged: null, activeScan: new Map(), inFlight: null };
    feedState.set(chainId, s);
  }
  return s;
}

/** Short cooldown after a cold unavailable so /api/tokens can't force full rescans. */
const UNAVAILABLE_COOLDOWN_MS = 15_000;

function stamp(
  chainId: number,
  creations: CreationDTO[],
  state: FeedState,
  scanCompletedAt: number,
): FeedPayload {
  return {
    chainId,
    servedAt: Date.now(),
    scanCompletedAt,
    state,
    creations,
    unavailable: state === "unavailable",
  };
}

/** One window, with retries. Returns null only after every attempt fails. */
async function fetchCreatedLogs(
  chainId: number,
  pad: Address,
  from: bigint,
  to: bigint,
): Promise<CreatedLog[] | null> {
  for (let attempt = 0; attempt < CHUNK_RETRIES; attempt++) {
    try {
      const logs = await clientFor(chainId).getLogs({
        address: pad,
        event: tokenCreatedEvent,
        fromBlock: from,
        toBlock: to,
      });
      return logs as unknown as CreatedLog[];
    } catch {
      if (attempt < CHUNK_RETRIES - 1) await sleep(200 * (attempt + 1));
    }
  }
  return null;
}

type PadTag = { log: CreatedLog; pad: Address };

/**
 * Scan one pad's [start, end] block range for TokenCreated logs. Individual
 * windows that keep failing are tolerated (counted, not thrown) so one bad RPC
 * response can't sink the whole feed — the crux of the "stuck on skeletons" bug.
 */
async function scanPadRange(
  chainId: number,
  pad: Address,
  start: bigint,
  end: bigint,
): Promise<{ tagged: PadTag[]; failed: number; total: number }> {
  const windows: { from: bigint; to: bigint }[] = [];
  for (let s = start; s <= end; s += LOG_CHUNK + 1n) {
    const e = s + LOG_CHUNK <= end ? s + LOG_CHUNK : end;
    windows.push({ from: s, to: e });
  }
  const tagged: PadTag[] = [];
  let failed = 0;
  for (let i = 0; i < windows.length; i += SCAN_CONCURRENCY) {
    const batch = windows.slice(i, i + SCAN_CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (w) => {
        const logs = await fetchCreatedLogs(chainId, pad, w.from, w.to);
        return logs === null ? null : logs.map((log) => ({ log, pad }));
      }),
    );
    for (const r of results) {
      if (r === null) failed++;
      else tagged.push(...r);
    }
  }
  return { tagged, failed, total: windows.length };
}

/**
 * Best-effort per-token 24h USD volume from GeckoTerminal (0 if unindexed).
 *
 * The network slug now comes from the chain config rather than being hardcoded
 * to "robinhood". A chain GeckoTerminal does not index (Arc, whose pools live on
 * our own Uniswap V3 deployment that no aggregator knows about) has no slug, and
 * this returns empty rather than querying a nonexistent GT network.
 */
async function fetchVolumes(
  chainId: number,
  addresses: Address[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (addresses.length === 0) return out;
  const network = GECKOTERMINAL_NETWORKS[chainId];
  if (!network) return out;
  const key = process.env.COINGECKO_API_KEY;
  const base = key
    ? `https://pro-api.coingecko.com/api/v3/onchain/networks/${network}`
    : `https://api.geckoterminal.com/api/v2/networks/${network}`;
  const headers: Record<string, string> = key
    ? { "x-cg-pro-api-key": key, accept: "application/json" }
    : { accept: "application/json" };
  // Multi-token endpoint takes up to 30 addresses per call.
  for (let i = 0; i < addresses.length; i += 30) {
    const chunk = addresses.slice(i, i + 30);
    try {
      const res = await fetch(`${base}/tokens/multi/${chunk.join(",")}`, {
        headers,
        cache: "no-store",
        signal: AbortSignal.timeout(6000), // a slow GT call must not stall the feed
      });
      if (!res.ok) continue;
      const j = (await res.json()) as {
        data?: { attributes?: { address?: string; volume_usd?: { h24?: string } } }[];
      };
      for (const t of j.data ?? []) {
        const addr = (t.attributes?.address ?? "").toLowerCase();
        if (addr) out.set(addr, Number(t.attributes?.volume_usd?.h24) || 0);
      }
    } catch {
      // best-effort — a volume miss just means that token sorts as cold
    }
  }
  return out;
}

async function scan(chainId: number): Promise<FeedPayload> {
  const st = stateFor(chainId);
  // Kind-tagged: the curve pad AND the direct pads, so a token resolves to the
  // right launcher and the feed can tell the UI which stage to render.
  const pads = allPadDeployments(chainId);
  // No pads configured for this chain is a VALID empty result, not an outage.
  // This is the normal state for Arc until its pad env var is set.
  if (pads.length === 0) return stamp(chainId, [], "fresh", Date.now());

  const client = clientFor(chainId);
  const latest = await client.getBlockNumber();
  // The active (write) pad has no endBlock; legacy pads carry the repoint block.
  const legacyPads = pads.filter((p) => p.endBlock !== undefined);
  const activePads = pads.filter((p) => p.endBlock === undefined);

  let unavailable = false;

  // Legacy history: scan once, reuse forever. Lock the cache in only if it came
  // back near-complete, otherwise use this round's result but retry next time.
  let legacyRound: PadTag[];
  if (st.legacyTagged !== null) {
    legacyRound = st.legacyTagged;
  } else {
    const acc: PadTag[] = [];
    let failed = 0;
    let total = 0;
    for (const p of legacyPads) {
      const upTo = p.endBlock! < latest ? p.endBlock! : latest;
      const r = await scanPadRange(chainId, p.address, p.startBlock, upTo);
      acc.push(...r.tagged);
      failed += r.failed;
      total += r.total;
    }
    legacyRound = acc;
    if (total === 0 || failed / total <= 0.1) st.legacyTagged = acc;
    else unavailable = true; // gappy legacy scan — don't lock it in; retry next round
  }

  // Active pad(s): INCREMENTAL. TokenCreated is append-only, so each refresh scans
  // only blocks since the last scan and carries the accumulated (deduped) tokens
  // forward — instead of re-reading the pad's ENTIRE history from startBlock every
  // 90s, which on ~0.1s blocks was a primary RPC-usage source. The checkpoint only
  // advances on a gap-free incremental scan; a failed window leaves it put so the
  // (tiny) range is retried next refresh, and byToken dedups any overlap.
  const activeRound: PadTag[] = [];
  {
    let failed = 0;
    let total = 0;
    for (const p of activePads) {
      const key = p.address.toLowerCase();
      const prev = st.activeScan.get(key);
      const acc = new Map(prev?.byToken ?? []);
      const from = prev ? prev.scannedTo + 1n : p.startBlock;
      let scannedTo = prev?.scannedTo ?? p.startBlock - 1n;
      if (from <= latest) {
        const r = await scanPadRange(chainId, p.address, from, latest);
        failed += r.failed;
        total += r.total;
        for (const t of r.tagged) {
          const token = t.log.args.token?.toLowerCase();
          if (token && !acc.has(token)) acc.set(token, t);
        }
        if (r.failed === 0) scannedTo = latest; // advance only when gap-free
      }
      st.activeScan.set(key, { byToken: acc, scannedTo });
      activeRound.push(...acc.values());
    }
    if (total > 0 && failed / total > MAX_FAILED_FRACTION) unavailable = true;
  }

  const tagged = [...legacyRound, ...activeRound];

  // Timestamps for the matched blocks (dedupe + batch; a block miss just yields 0).
  const blockNums = [
    ...new Set(tagged.map((t) => t.log.blockNumber).filter((b): b is bigint => b !== null)),
  ];
  const tsByBlock = new Map<bigint, number>();
  const TS_CHUNK = 20;
  for (let i = 0; i < blockNums.length; i += TS_CHUNK) {
    const blocks = await Promise.all(
      blockNums.slice(i, i + TS_CHUNK).map((n) => client.getBlock({ blockNumber: n }).catch(() => null)),
    );
    for (const b of blocks) if (b) tsByBlock.set(b.number, Number(b.timestamp));
  }

  // A token belongs to exactly one pad; dedupe by token address.
  const kindByPad = new Map(pads.map((p) => [p.address.toLowerCase(), p.kind ?? "direct"] as const));
  const dexByPad = new Map(pads.map((p) => [p.address.toLowerCase(), p.dex ?? "univ3"] as const));
  const byToken = new Map<string, CreationDTO>();
  for (const { log, pad } of tagged) {
    const token = log.args.token;
    if (!token) continue;
    const key = token.toLowerCase();
    if (byToken.has(key)) continue;
    const bn = log.blockNumber;
    byToken.set(key, {
      token,
      chainId,
      creator: log.args.creator ?? ZERO_ADDRESS,
      name: log.args.name ?? "",
      symbol: log.args.symbol ?? "",
      pool: log.args.pool ?? ZERO_ADDRESS,
      imageURI: log.args.imageURI ?? "",
      website: log.args.website ?? "",
      twitter: log.args.twitter ?? "",
      telegram: log.args.telegram ?? "",
      timestamp: bn !== null ? (tsByBlock.get(bn) ?? 0) : 0,
      blockNumber: bn !== null ? bn.toString() : "0",
      pad,
      volume24Usd: 0,
      kind: kindByPad.get(pad.toLowerCase()) ?? "direct",
      dex: dexByPad.get(pad.toLowerCase()) ?? "univ3",
    });
  }
  // Enrich with 24h volume (best-effort) so the client can offer a "Recent buys" sort.
  const creations = [...byToken.values()];
  try {
    const vols = await fetchVolumes(chainId, creations.map((c) => c.token));
    for (const c of creations) c.volume24Usd = vols.get(c.token.toLowerCase()) ?? 0;
  } catch {
    /* leave volumes at 0 */
  }
  // Mark Give-the-Poor AND holder-rewards launches for their badges. ONE batched
  // multicall covers both signals: the token's isPoorToken (plain tokens revert,
  // allowFailure, and stay unflagged) followed by the pad's rewardTerms(token).
  // rewardTerms lives on BOTH the direct and curve pads with the same
  // (bool enabled, uint16) shape, so reading it via potatoPadAbi against c.pad
  // decodes correctly regardless of which pad launched the token; a pad without
  // it just reverts (allowFailure) and stays unflagged.
  try {
    const n = creations.length;
    const reads = await client.multicall({
      allowFailure: true,
      contracts: [
        ...creations.map((c) => ({
          address: c.token,
          abi: potatoPoorTokenAbi,
          functionName: "isPoorToken",
        })),
        ...creations.map((c) => ({
          address: c.pad,
          abi: potatoPadAbi,
          functionName: "rewardTerms",
          args: [c.token],
        })),
      ] as never[],
    });
    for (let i = 0; i < n; i++) {
      if (reads[i]?.status === "success" && reads[i].result === true) creations[i].poor = true;
      // rewardTerms returns (bool enabled, uint16). Viem hands multi-output
      // reads back as a positional tuple, but tolerate a named-object shape too
      // so a viem change can't silently unflag every token.
      const rt = reads[n + i];
      if (rt?.status === "success") {
        const r = rt.result as unknown;
        const enabled = Array.isArray(r) ? r[0] : (r as { enabled?: boolean } | undefined)?.enabled;
        const creatorFeeBps = Array.isArray(r)
          ? Number(r[1] ?? 0)
          : Number((r as { creatorFeeBps?: number } | undefined)?.creatorFeeBps ?? 0);
        if (enabled === true) {
          creations[i].rewards = true;
          // creatorFeeBps == 0 = all fees to holders = the cashback / "Give the Poor"
          // mode. Flag it so the card shows the poor badge, not "Rewards holders".
          if (creatorFeeBps === 0) creations[i].cashback = true;
        }
      }
    }
  } catch {
    /* leave all unflagged */
  }
  // Recent-buys signal: scan recent Swaps ONCE (cached) so the client sort has a
  // real order without every visitor re-scanning. Best-effort, with a runtime
  // kill switch (RECENT_BUYS_SCAN=0) to disable it without a code change if it
  // ever proves too heavy for the container.
  if (process.env.RECENT_BUYS_SCAN !== "0") {
    try {
      const lastBuy = await scanRecentBuys(client, chainId, creations, latest);
      for (const c of creations) {
        const ms = lastBuy.get(c.token.toLowerCase());
        if (ms) c.lastBuyMs = ms;
      }
    } catch {
      /* leave lastBuyMs unset; Recent buys falls back to newest */
    }
  }
  // A partial scan (some window failed) surfaces as "unavailable" so the client
  // shows a warm cache rather than treating a truncated list as complete.
  return stamp(chainId, creations, unavailable ? "unavailable" : "fresh", Date.now());
}

/**
 * Cached feed getter for ONE chain. Always stamps a fresh `servedAt` (incl.
 * cache hits). Soft-degrades to stale/unavailable without throwing. Concurrent
 * cold-cache callers for the SAME chain share one scan (in-flight coalescing);
 * different chains scan independently.
 */
export async function loadFeed(chainId: number = DEFAULT_FEED_CHAIN_ID): Promise<FeedPayload> {
  const st = stateFor(chainId);
  const now = Date.now();
  if (st.cache && st.cache.expiresAt > now) {
    return stamp(chainId, st.cache.creations, st.cache.state, st.cache.scanCompletedAt);
  }
  // Cold failure backoff: avoid hammering RPC with full multi-pad scans.
  if (!st.cache && now < st.unavailableUntil) {
    return stamp(chainId, [], "unavailable", 0);
  }
  if (st.inFlight) return st.inFlight;
  st.inFlight = (async () => {
    try {
      const result = await scan(chainId);
      // Gappy scans: soft-degrade. Prefer warm cache as "stale" over a partial list.
      if (result.unavailable) {
        if (st.cache) return stamp(chainId, st.cache.creations, "stale", st.cache.scanCompletedAt);
        st.unavailableUntil = Date.now() + UNAVAILABLE_COOLDOWN_MS;
        return stamp(chainId, [], "unavailable", 0);
      }
      const scanCompletedAt = Date.now();
      st.unavailableUntil = 0;
      st.cache = {
        creations: result.creations,
        scanCompletedAt,
        state: "fresh",
        expiresAt: scanCompletedAt + CACHE_TTL_MS,
      };
      return stamp(chainId, result.creations, "fresh", scanCompletedAt);
    } catch {
      if (st.cache) return stamp(chainId, st.cache.creations, "stale", st.cache.scanCompletedAt);
      st.unavailableUntil = Date.now() + UNAVAILABLE_COOLDOWN_MS;
      return stamp(chainId, [], "unavailable", 0);
    } finally {
      st.inFlight = null;
    }
  })();
  return st.inFlight;
}

/**
 * Every chain that has a pad configured. Backs the combined Discover feed.
 * A chain with no pad is skipped entirely rather than scanned and found empty.
 */
export function feedChainIds(): number[] {
  return CHAINS.map((c) => c.chain.id).filter((id) => allPadDeployments(id).length > 0);
}

/**
 * Load every deployed chain's feed in parallel and merge.
 *
 * Each CreationDTO carries its own chainId, because once rows from two chains
 * are in one list the chain is no longer inferable from context: pricing, the
 * card badge and the token link all need it per row.
 *
 * Sorting is left to the caller, but note it MUST be by timestamp, not block
 * number: block heights are not comparable across chains (Robinhood is at ~17M
 * with 0.1s blocks, Arc starts from 0 at 0.48s).
 */
export async function loadAllFeeds(): Promise<FeedPayload[]> {
  const ids = feedChainIds();
  return Promise.all(ids.map((id) => loadFeed(id)));
}

/**
 * One token's creation record (name/symbol/image/pool), by address.
 *
 * Checks `chainId` first (the default chain when a bare URL carries no ?chain=),
 * then FALLS THROUGH to every other deployed chain on a miss. Without the
 * fall-through, an Arc token's plain /token/<address> link would resolve against
 * Robinhood, miss, and 404 — making every Arc link unshareable unless the param
 * were always appended. The extra lookups only happen on a miss, and hit the
 * same cached feeds, so a hit stays a single lookup.
 */
export async function getCreation(
  address: string,
  chainId: number = DEFAULT_FEED_CHAIN_ID,
): Promise<CreationDTO | undefined> {
  const key = address.toLowerCase();

  const primary = await loadFeed(chainId);
  const hit = primary.creations.find((c) => c.token.toLowerCase() === key);
  if (hit) return hit;

  for (const id of feedChainIds()) {
    if (id === chainId) continue;
    const { creations } = await loadFeed(id);
    const found = creations.find((c) => c.token.toLowerCase() === key);
    if (found) return found;
  }
  return undefined;
}
