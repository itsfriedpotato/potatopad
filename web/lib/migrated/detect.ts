// SERVER ONLY. The detection engine behind the sticky "ever-migrated" set.
//
// For every CURVE token on a chain it decides whether the token has EVER crossed
// its bond tick and, if so, records it permanently via markMigrated(). Detection
// is cheapest-first and each token's reads are routed to ITS OWN pad (curves(),
// bondable() and tickCeil() only answer correctly on the pad that launched the
// token — asked of any other pad they return the "unknown token" zero and would
// silently drop the token):
//
//   1. on-chain curves(token).bonded == true      -> already latched (definitive)
//   2. bondable(token) == true                     -> price is above the bond tick right now
//   3. RETROACTIVE: the pool's most extreme tick ever reached the bond tick
//      (scan Swap events; Swap.tick is the post-swap tick, the exact value
//      _priceCrossedBond reads from slot0), respecting token0/token1 inversion.
//
// The token0/token1 geometry mirrors PotatoCurvePad._priceCrossedBond exactly:
//   token0 (token < weth): price RISES with buys (tick up)  -> bond at tick >= tickCeil
//                          so it crossed iff the MAX tick ever >= tickCeil.
//   token1 (token > weth): price is INVERTED   (tick down)  -> bond at tick <= -tickCeil
//                          so it crossed iff the MIN tick ever <= -tickCeil.
// (tickCeil is stored in the token0 convention and is negative for a token1 pool,
//  so -tickCeil is the positive threshold; the sign works out for both.)
//
// A past Bonded event is intentionally NOT scanned separately: bonded is a one-way
// on-chain latch that is never unset, so every Bonded-event token already reads
// curves().bonded == true in step 1 (strictly cheaper than a full log scan) — and
// any token that crossed without ever being latched is exactly what step 3 exists
// to catch. So the three checks above are complete.
//
// Ambiguity biases toward "don't mark yet": a reverted/failed read falls through
// to the next check, never records "not crossed". Writes are permanent, so a false
// negative self-heals on the next sweep while a false positive never would.
import {
  createPublicClient,
  parseAbiItem,
  type Address,
  type PublicClient,
} from "viem";
import { CHAINS, WETH_ADDRESSES, ZERO_ADDRESS, allPadDeployments } from "@/lib/config";
import { potatoCurvePadAbi } from "@/lib/abi";
import { serverTransport } from "@/lib/serverRpc";
import { feedChainIds, loadFeed } from "@/lib/tokenFeed";
import { listMigrated, markMigrated, type MigratedSource } from "@/lib/migrated/store";

const swapEvent = parseAbiItem(
  "event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)",
);

const LOG_CHUNK = 9_000n; // Chainstack (Robinhood RPC) caps eth_getLogs at ~10k blocks (probed); 9k stays safely under.
const SCAN_CONCURRENCY = 6; // windows fetched at once
const TICK_MIN = -887272; // Uniswap v3 tick bounds — the seeds for the running extreme.
const TICK_MAX = 887272;

/**
 * Per-pool retroactive-scan checkpoint: how far we've scanned (gap-free) and the
 * running extreme tick. RPC-usage fix — without it, every sweep re-scanned each
 * unresolved token's ENTIRE Swap history from launch to head (never-crossed
 * tokens never early-exit, so on ~0.1s blocks that was thousands of getLogs per
 * token, per sweep). With it, a sweep resumes at lastBlock+1 → head, i.e. only
 * the ~blocks-since-last-sweep. In-memory: a process restart re-scans once, then
 * it's cheap again. `lastBlock` only ever advances past a gap-free prefix, so a
 * failed window is retried next sweep rather than skipped forever (preserving the
 * original "a false negative self-heals next sweep" guarantee). Keyed by pool.
 */
type ScanCheckpoint = { lastBlock: bigint; extreme: number };
const scanCheckpoints = new Map<string, ScanCheckpoint>();

/** Shape of one `multicall({ allowFailure: true })` entry. The contracts array is
 *  built untyped (`as never[]`) because the pads carry heterogeneous calls, so the
 *  results come back as `never` and are decoded through this cast. */
type McResult =
  | { status: "success"; result: unknown }
  | { status: "failure"; error: unknown };

const clients = new Map<number, PublicClient>();
function clientFor(chainId: number): PublicClient {
  let c = clients.get(chainId);
  if (!c) {
    const cfg = CHAINS.find((x) => x.chain.id === chainId);
    if (!cfg) throw new Error(`no chain config for ${chainId}`);
    c = createPublicClient({ chain: cfg.chain, transport: serverTransport(chainId) }) as PublicClient;
    clients.set(chainId, c);
  }
  return c;
}

export interface DetectResult {
  chainId: number;
  /** Curve tokens considered (not already in the DB set). */
  candidates: number;
  /** Newly written to the DB this sweep. */
  marked: number;
  /** Tokens whose current state is bondable and could be latched on-chain. */
  bondableNow: number;
}

interface Candidate {
  token: Address;
  pad: Address;
  pool: Address;
  /** Block the token launched at — the tight lower bound for its pool Swap scan. */
  fromBlock: bigint;
}

/**
 * Detect and persist crossings for one chain. Best-effort throughout: any failure
 * degrades the sweep (fewer tokens marked) rather than throwing.
 */
export async function detectForChain(chainId: number): Promise<DetectResult> {
  const empty: DetectResult = { chainId, candidates: 0, marked: 0, bondableNow: 0 };

  // The curve tokens come from the same cached feed the Discover page reads, so
  // this shares one TokenCreated scan instead of re-indexing.
  const feed = await loadFeed(chainId);
  const curvePadSet = new Set(
    allPadDeployments(chainId)
      .filter((p) => p.kind === "curve")
      .map((p) => p.address.toLowerCase()),
  );
  if (curvePadSet.size === 0) return empty;

  const known = new Set(await listMigrated());
  const candidates: Candidate[] = [];
  for (const c of feed.creations) {
    if (c.kind !== "curve") continue;
    const key = c.token.toLowerCase();
    if (known.has(key)) continue; // already sticky-migrated; never re-check
    if (!curvePadSet.has(c.pad.toLowerCase())) continue;
    if (!c.pool || c.pool === ZERO_ADDRESS) continue;
    let fromBlock = 0n;
    try {
      fromBlock = BigInt(c.blockNumber || "0");
    } catch {
      fromBlock = 0n;
    }
    candidates.push({ token: c.token, pad: c.pad, pool: c.pool, fromBlock });
  }
  if (candidates.length === 0) return { ...empty, candidates: 0 };

  const client = clientFor(chainId);
  const weth = BigInt(WETH_ADDRESSES[chainId] ?? ZERO_ADDRESS);

  // ── Step 1 + 2: cheap on-chain state, routed to each token's OWN pad, in one
  // batched multicall. allowFailure so a revert on the wrong-token path never
  // records a false negative — it just falls through to the retroactive scan.
  const state = (await client
    .multicall({
      allowFailure: true,
      contracts: candidates.flatMap((c) => [
        { address: c.pad, abi: potatoCurvePadAbi, functionName: "curves", args: [c.token] },
        { address: c.pad, abi: potatoCurvePadAbi, functionName: "bondable", args: [c.token] },
      ]) as never[],
    })
    .catch(() => null)) as McResult[] | null;

  let marked = 0;
  let bondableNow = 0;
  const needScan: Candidate[] = [];

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const curvesRes = state?.[2 * i];
    const bondableRes = state?.[2 * i + 1];

    let source: MigratedSource | null = null;
    if (curvesRes?.status === "success") {
      // curves() => (creator, pool, positionId, bonded)
      const tuple = curvesRes.result as readonly [Address, Address, bigint, boolean] | undefined;
      if (tuple && tuple[3] === true) source = "bonded";
    }
    if (!source && bondableRes?.status === "success" && bondableRes.result === true) {
      source = "bondable";
      bondableNow++;
    }

    if (source) {
      if (await markMigrated(c.token, source)) marked++;
    } else {
      // Not latched and not above the bond tick right now — the retracted-cross
      // case. Confirm (or rule out) a past crossing from Swap history.
      needScan.push(c);
    }
  }

  // ── Step 3: retroactive per-pool max/min tick, only for tokens the cheap checks
  // did not resolve. Needs each pad's tickCeil (immutable; different pads differ).
  if (needScan.length > 0) {
    const padTickCeil = await loadTickCeils(client, needScan);
    let head = 0n;
    try {
      head = await client.getBlockNumber();
    } catch {
      head = 0n;
    }
    for (const c of needScan) {
      const ceil = padTickCeil.get(c.pad.toLowerCase());
      if (ceil === undefined || head === 0n) continue; // unknown geometry -> skip (retry next sweep)
      const tokenIs0 = BigInt(c.token) < weth;
      const crossed = await poolEverCrossed(client, c.pool, c.fromBlock, head, tokenIs0, ceil);
      if (crossed && (await markMigrated(c.token, "maxtick"))) marked++;
    }
  }

  return { chainId, candidates: candidates.length, marked, bondableNow };
}

/** Read tickCeil() once per distinct pad among the given candidates. */
async function loadTickCeils(
  client: PublicClient,
  cands: Candidate[],
): Promise<Map<string, number>> {
  const pads = [...new Set(cands.map((c) => c.pad.toLowerCase()))] as string[];
  const out = new Map<string, number>();
  const res = (await client
    .multicall({
      allowFailure: true,
      contracts: pads.map((p) => ({
        address: p as Address,
        abi: potatoCurvePadAbi,
        functionName: "tickCeil",
      })) as never[],
    })
    .catch(() => null)) as McResult[] | null;
  for (let i = 0; i < pads.length; i++) {
    const r = res?.[i];
    if (r?.status === "success") out.set(pads[i], Number(r.result as number | bigint));
  }
  return out;
}

/**
 * Did this pool's price ever cross the bond tick? Walks the pool's Swap logs from
 * `fromBlock` to `head` in chunks, tracking the running extreme tick, and returns
 * true the moment the geometry crosses (early-exit). Best-effort: a failed window
 * is skipped (its logs simply don't contribute), so a partial scan can only
 * UNDER-report a crossing — never invent one.
 */
async function poolEverCrossed(
  client: PublicClient,
  pool: Address,
  fromBlock: bigint,
  head: bigint,
  tokenIs0: boolean,
  tickCeil: number,
): Promise<boolean> {
  const key = pool.toLowerCase();
  const ck = scanCheckpoints.get(key);
  // Resume from the last gap-free block (+1), carrying the persisted extreme, so a
  // never-crossed token only re-reads NEW blocks each sweep — not its whole history.
  let extreme = ck ? ck.extreme : tokenIs0 ? TICK_MIN : TICK_MAX;
  const start = ck ? ck.lastBlock + 1n : fromBlock;
  // token0: crossed once max >= tickCeil. token1: crossed once min <= -tickCeil.
  const crossed = () => (tokenIs0 ? extreme >= tickCeil : extreme <= -tickCeil);
  if (crossed()) return true; // already latched by the stored extreme
  if (start > head) return false; // nothing new since the last sweep

  const windows: { from: bigint; to: bigint }[] = [];
  for (let s = start; s <= head; s += LOG_CHUNK + 1n) {
    const e = s + LOG_CHUNK <= head ? s + LOG_CHUNK : head;
    windows.push({ from: s, to: e });
  }
  // `watermark` only advances through the contiguous run of SUCCEEDED windows from
  // `start`; the first failed window freezes it (that gap is retried next sweep),
  // while later windows still update `extreme` (safe — the extreme is monotonic and
  // idempotent under the re-scan of the gap).
  let watermark = start - 1n;
  let contiguous = true;
  for (let i = 0; i < windows.length; i += SCAN_CONCURRENCY) {
    const batch = windows.slice(i, i + SCAN_CONCURRENCY);
    const results = await Promise.all(
      batch.map((w) =>
        client
          .getLogs({ address: pool, event: swapEvent, fromBlock: w.from, toBlock: w.to })
          .then((logs) => ({ w, ok: true, logs: logs as { args: { tick?: number | bigint } }[] }))
          .catch(() => ({ w, ok: false, logs: [] as { args: { tick?: number | bigint } }[] })),
      ),
    );
    for (const r of results) {
      for (const l of r.logs) {
        const t = Number((l.args as { tick?: number | bigint }).tick ?? 0);
        if (tokenIs0) {
          if (t > extreme) extreme = t;
        } else if (t < extreme) extreme = t;
      }
      if (!r.ok) contiguous = false;
      else if (contiguous) watermark = r.w.to;
    }
    if (crossed()) {
      scanCheckpoints.set(key, { lastBlock: watermark, extreme });
      return true;
    }
  }
  scanCheckpoints.set(key, { lastBlock: watermark, extreme });
  return crossed();
}

/**
 * Run detection across every deployed chain. This is what the bond-cron route
 * calls. Never throws — a chain that fails yields a zeroed result for that chain.
 */
export async function runMigratedScan(): Promise<DetectResult[]> {
  const ids = feedChainIds();
  return Promise.all(
    ids.map((id) =>
      detectForChain(id).catch(
        (): DetectResult => ({ chainId: id, candidates: 0, marked: 0, bondableNow: 0 }),
      ),
    ),
  );
}
