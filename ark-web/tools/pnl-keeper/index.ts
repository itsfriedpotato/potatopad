/**
 * THE PnL INDEXER. Walks every launch's swap logs and writes one wallet's fills.
 *
 * WHY THIS IS A PROCESS AND NOT A FUNCTION A PAGE CALLS. Arc produces about 2
 * blocks a second and every Arc endpoint caps `eth_getLogs` at 10,000 blocks and
 * refuses a wider request outright rather than truncating it. One day of one
 * token's history is therefore ~171,000 blocks, about 19 requests, and a
 * WALLET's history is that times every launch it has ever touched. On-demand PnL
 * at request time is not slow on this chain, it is impossible. And a basis
 * computed over only the window a request could afford is not an approximation:
 * it is a false statement, and it would print somebody a loss they did not take.
 *
 * 🔴 IT REPORTS ITS OWN HEALTH, AND THAT IS A REQUIREMENT RATHER THAN A NICETY.
 * The fee keeper on this project runs dry silently, and the tier keeper behind
 * Give-to-the-Poor has never run at all - nonce 0, zero TierSet - while the mode
 * it feeds kept rendering as a working feature. So every run writes a heartbeat
 * and every token gets a checkpoint, and `keeperHealth` in lib/portfolio/fills.ts
 * folds them into three sentences: never ran, stale, current. A page says "PnL as
 * of <time>" from that. Nothing here is allowed to look alive while doing
 * nothing.
 *
 * 🔴 IT NEVER WRITES PAST THE SEALED HEAD. A checkpoint over blocks that can
 * still be reorganised leaves a fill behind it that no later run revisits, and a
 * fill for a trade that never happened is a cost basis that is wrong forever. The
 * top of the walk is head minus {SEAL_BLOCKS}, the same margin lib/priceSeries.ts
 * and lib/trades.ts seal their caches on.
 *
 * SAFE TO KILL. Fills are written BEFORE the checkpoint advances, so a kill
 * between the two re-walks one window and rewrites rows that upsert onto
 * `fillKey`. A kill mid-write leaves the previous store intact: the file driver
 * writes to a temporary path and renames over the target.
 *
 * Run it with `npx tsx tools/pnl-keeper/index.ts`. See ./README.md.
 */
import type {Address, Hex} from "viem";

import {ARGUS_PORTALS, PORTAL_DEPLOY_BLOCKS, toUsdc6} from "@/lib/arc";
import {USDC_6} from "@/lib/v4";
import {readBoardWith, type BoardEntry} from "@/lib/board";
import {rpcUrl} from "@/lib/rpc";
import {publicClient} from "@/lib/swap";
import {
  PAGE_BLOCKS,
  attachAccounts,
  decodeTradePage,
  priceWadFromLegs,
  readBatchAnswers,
  tradeLogFilter,
  type Trade,
  type TradeLog,
  type TradeVenue,
  type TxParties,
} from "@/lib/trades";
import {
  fillStore,
  fillStoreFor,
  chooseFillDriver,
  utcDay,
  type CashSnapshot,
  type Fill,
  type FillSource,
  type FillStore,
  type KeeperHeartbeat,
  type TokenCheckpoint,
} from "@/lib/portfolio/fills";
import {hasQuoteAsset, indexableLaunches, quotedInUsdc} from "./launches";
import {
  PoolQuoteResolver,
  composeQuoteLeg,
  usdcResolver,
  type LogReader,
  type QuoteAt,
  type QuoteResolver,
} from "./quoteSeries";

/// Blocks behind head that are not indexed at all.
///
/// 32, matching `REORG_MARGIN` in lib/priceSeries.ts and lib/trades.ts. Those
/// two use it to decide when a CACHE entry is immutable; here it decides what is
/// written at all, which is the stricter reading and the right one for a store
/// nothing re-reads. Writing then correcting is not an option: the checkpoint
/// would already have moved past the row.
const SEAL_BLOCKS = 32n;

/// Transactions per JSON-RPC batch. Twenty-five, matching lib/trades.ts: fifty
/// is the cap our own /api/rpc proxy enforces and this leaves room, so one
/// refusal does not cost the whole window.
const TX_BATCH = 25;

const RPC_TRIES = 4;
const RPC_TIMEOUT_MS = 20_000;

/// Milliseconds between requests.
///
/// NOT A PERFORMANCE KNOB. Arc's endpoints answer 429 under sustained load, and
/// this repository has already shipped one feed that went stale in twenty
/// minutes because a scan checkpoint pinned itself against a wall of them. A
/// backfill is the most sustained load anything here produces, so it paces
/// itself by default rather than discovering the limit.
const DEFAULT_DELAY_MS = 60;

const hex = (b: bigint) => "0x" + b.toString(16);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* --------------------------------- args ---------------------------------- */

type Args = {
  tokens: string[];
  from: bigint | null;
  to: bigint | null;
  windows: number | null;
  delayMs: number;
  dryRun: boolean;
  reset: boolean;
  loopSeconds: number | null;
  verbose: boolean;
  snapshots: boolean;
  snapshotsOnly: boolean;
};

function parseArgs(argv: readonly string[]): Args {
  const a: Args = {
    tokens: [],
    from: null,
    to: null,
    windows: null,
    delayMs: DEFAULT_DELAY_MS,
    dryRun: false,
    reset: false,
    loopSeconds: null,
    verbose: false,
    // ON BY DEFAULT, and that is the one default in this file that is a
    // correctness choice rather than a convenience. A day nobody sampled can
    // never be recovered, so an operator who forgets a flag must lose requests
    // rather than lose a day of everybody's history.
    snapshots: true,
    snapshotsOnly: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === "--token") (a.tokens.push(...(v ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)), i++);
    else if (k === "--from") (a.from = BigInt(v ?? "0"), i++);
    else if (k === "--to") (a.to = BigInt(v ?? "0"), i++);
    else if (k === "--windows") (a.windows = Math.max(1, Number(v ?? "1")), i++);
    else if (k === "--delay") (a.delayMs = Math.max(0, Number(v ?? "0")), i++);
    else if (k === "--loop") (a.loopSeconds = Math.max(5, Number(v ?? "60")), i++);
    else if (k === "--dry-run") a.dryRun = true;
    else if (k === "--reset") a.reset = true;
    else if (k === "--verbose") a.verbose = true;
    else if (k === "--no-snapshots") a.snapshots = false;
    else if (k === "--snapshots-only") a.snapshotsOnly = true;
    else if (k === "--help" || k === "-h") {
      console.log(USAGE);
      process.exit(0);
    }
  }
  return a;
}

const USAGE = `
pnl-keeper - walks Argus launch swap logs and writes wallet fills.

  npx tsx tools/pnl-keeper/index.ts [options]

  --token <addr[,addr]>  Only these launches. Default: every launch on the board.
  --from <block>         Start here instead of the checkpoint or the deployment.
  --to <block>           Stop here instead of the sealed head. For a short probe.
  --windows <n>          At most n windows of 9,000 blocks per token, this run.
  --delay <ms>           Pace between requests. Default 60.
  --reset                Ignore the stored checkpoint and re-walk from the floor.
  --dry-run              Decode and print. Write nothing.
  --loop <seconds>       Run forever, sleeping between passes.
  --verbose              Print every window.
  --no-snapshots         Skip the daily cash sample. A day skipped is a day lost
                         forever: eth_getBalance answers only for now.
  --snapshots-only       Sample cash and walk no logs.

Environment:
  ARC_RPC_URL                 The endpoint. Defaults to https://rpc.arc-scan.org.
  SUPABASE_URL                Both set: fills go to Postgres. See lib/portfolio/fills.sql.
  SUPABASE_SERVICE_ROLE_KEY
  FILL_STORE_DIR              Otherwise the JSON file lives here. Default .fills
`.trim();

/* ------------------------------- transport ------------------------------- */

let requests = 0;

async function rpc<T>(method: string, params: unknown[], delayMs: number): Promise<T> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < RPC_TRIES; attempt++) {
    // Paced BEFORE the call rather than after, so a retry after a 429 waits
    // longer than the ordinary gap instead of hammering the endpoint that just
    // refused. Linear rather than exponential: the measured failure here is
    // rate limiting, which clears in the ordinary way, not an outage.
    if (attempt > 0 || delayMs > 0) await sleep(delayMs * (attempt + 1));
    requests++;
    try {
      const res = await fetch(rpcUrl(), {
        method: "POST",
        headers: {"content-type": "application/json"},
        body: JSON.stringify({jsonrpc: "2.0", id: 1, method, params}),
        cache: "no-store",
        signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
      });
      const text = await res.text();
      // An Arc endpoint under load answers with an HTML error page, and
      // JSON.parse reports that as a syntax error at a character offset, which
      // is the least useful description of an outage available.
      if (!res.ok || text.trimStart().startsWith("<")) throw new Error(`${method}: HTTP ${res.status}`);
      const j = JSON.parse(text) as {result?: T; error?: {message?: string}};
      if (j.error) throw new Error(`${method}: ${j.error.message ?? "rpc error"}`);
      if (j.result === undefined) throw new Error(`${method}: no result`);
      return j.result;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`${method}: Arc RPC unavailable`);
}

/// One JSON-RPC batch, ids assigned 1..n in request order.
///
/// 🔴 RESULTS ARE MATCHED BY `id` AND NEVER BY POSITION, and `readBatchAnswers`
/// in lib/trades.ts is what does it. JSON-RPC does not promise a batch comes back
/// in request order, and the failure if it does not is that every fill is written
/// under SOMEBODY ELSE'S wallet. Infura's own batch refusal proves position is
/// unsafe: it answers `id: 0` on every entry, an id nothing was sent under. That
/// function also owns the refusal detection, which is measured against both Arc
/// endpoints and was wrong for a while in a way a self-written test confirmed.
async function rpcBatch(
  calls: readonly {method: string; params: unknown[]}[],
  delayMs: number,
): Promise<Map<number, unknown> | null> {
  const body = calls.map((c, i) => ({jsonrpc: "2.0", id: i + 1, ...c}));
  if (delayMs > 0) await sleep(delayMs);
  requests++;
  try {
    const res = await fetch(rpcUrl(), {
      method: "POST",
      headers: {"content-type": "application/json"},
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
    });
    const text = await res.text();
    if (!res.ok || text.trimStart().startsWith("<")) return null;
    return readBatchAnswers(text);
  } catch {
    return null;
  }
}

type RawTx = {from?: string; to?: string | null};

const isAddress = (v: unknown): v is Address => typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v);

/// A mined transaction's `from` and `to` never change, so this cache needs no
/// TTL and is kept for the life of the process. It matters most on a backfill:
/// several logs share a transaction routinely, and a re-walked window is
/// resolved for free.
const txCache = new Map<string, TxParties>();

/// The submitter of each transaction, batched where the endpoint allows it.
///
/// SEQUENTIAL ON THE FALLBACK PATH, deliberately. Arc's public RPC fails under
/// parallel fan-out: measured on this chain, rpc.arc-scan.org returned 35 of 48
/// requests bad at concurrency 8. Fanning out here would turn a slow backfill
/// into a backfill full of holes, and a hole is a missing fill.
///
/// A hash that will not resolve is simply ABSENT, and `attachAccounts` leaves
/// that row without an account. The row is then NOT WRITTEN and is counted as
/// unattributed - see the walk. There is no fallback to the log's own `sender`
/// because that is a router, and a fill on a router's ledger is not a smaller
/// error than a missing one.
async function readTxParties(hashes: readonly string[], delayMs: number): Promise<Map<string, TxParties>> {
  const out = new Map<string, TxParties>();
  const unique: string[] = [];
  for (const h of new Set(hashes.map((h) => h.toLowerCase()))) {
    const held = txCache.get(h);
    if (held) out.set(h, held);
    else unique.push(h);
  }

  const take = (hash: string, tx: RawTx | null | undefined) => {
    if (!tx || !isAddress(tx.from)) return;
    const parties: TxParties = {
      from: tx.from.toLowerCase() as Address,
      to: isAddress(tx.to) ? (tx.to.toLowerCase() as Address) : null,
    };
    out.set(hash, parties);
    txCache.set(hash, parties);
  };

  let batchWorks = true;
  for (let i = 0; i < unique.length; i += TX_BATCH) {
    const chunk = unique.slice(i, i + TX_BATCH);
    if (batchWorks) {
      const answered = await rpcBatch(
        chunk.map((h) => ({method: "eth_getTransactionByHash", params: [h]})),
        delayMs,
      );
      if (answered) {
        for (let k = 0; k < chunk.length; k++) take(chunk[k], answered.get(k + 1) as RawTx | undefined);
        continue;
      }
      // Latched off for the rest of the run. The endpoint the app deploys
      // against refuses batches outright, and re-trying one per chunk spends a
      // round trip each time to be told the same thing.
      batchWorks = false;
    }
    for (const h of chunk) {
      try {
        take(h, await rpc<RawTx | null>("eth_getTransactionByHash", [h], delayMs));
      } catch {
        // Absent. The row is counted as unattributed rather than written.
      }
    }
  }
  return out;
}

/* ------------------------------ where to start ---------------------------- */

/// The lowest block any launch can exist at.
///
/// Every token on this pad is deployed BY a Portal, so none of them can predate
/// the oldest Portal. Used only as the bisection's floor and as the answer when
/// the endpoint will not serve a historical `eth_getCode` at all.
const PORTAL_FLOOR = (() => {
  let lo: bigint | null = null;
  for (const p of ARGUS_PORTALS) {
    const b = PORTAL_DEPLOY_BLOCKS[p.toLowerCase()];
    if (b !== undefined && (lo === null || b < lo)) lo = b;
  }
  // Every deployed Portal is in that map today. The fallback is for a Portal
  // added without its block, where starting at the oldest KNOWN Portal is still
  // a floor for anything that Portal launched.
  if (lo !== null) return lo;
  const all = Object.values(PORTAL_DEPLOY_BLOCKS);
  return all.length > 0 ? all.reduce((m, b) => (b < m ? b : m)) : 0n;
})();

/// The block a token's code first existed at.
///
/// 🔴 BISECTED, NOT ASSUMED, AND THE REASON IS MONEY. lib/payouts.ts carries the
/// measurement: a walk that starts too late returns a SMALLER total rather than
/// an error, and a scan of the last two pages of one splitter found $14.81 where
/// the full walk from deployment found $197.80. A cost basis that starts too late
/// is worse than a small total - it misses the buys and keeps the sells, so it
/// reports the whole position as unbased.
///
/// It is also the difference between a 34-window backfill and a 131-window one:
/// the oldest Portal is 1.17M blocks behind head and a token launched last week
/// is 300,000.
///
/// Returns the PORTAL FLOOR when the endpoint will not answer a historical
/// `eth_getCode`, which is a start that is too EARLY. Too early costs requests;
/// too late costs correctness.
async function deployBlockOf(token: Address, head: bigint, delayMs: number): Promise<bigint> {
  let lo = PORTAL_FLOOR;
  let hi = head;
  try {
    // Already there at the floor means the floor is wrong for this token, which
    // is a configuration problem rather than a bisection one. Start there.
    if ((await rpc<string>("eth_getCode", [token, hex(lo)], delayMs)) !== "0x") return lo;
    // No code at head is a token that does not exist. Nothing to walk.
    if ((await rpc<string>("eth_getCode", [token, hex(hi)], delayMs)) === "0x") return head;
  } catch {
    return PORTAL_FLOOR;
  }
  // About 21 steps over the Portal span. Bounded rather than while(true) so a
  // node answering inconsistently cannot spin.
  for (let i = 0; i < 40 && hi - lo > 1n; i++) {
    const mid = lo + (hi - lo) / 2n;
    try {
      if ((await rpc<string>("eth_getCode", [token, hex(mid)], delayMs)) !== "0x") hi = mid;
      else lo = mid;
    } catch {
      return lo;
    }
  }
  return hi;
}

/* --------------------------------- the walk ------------------------------- */

/// The venue for one board row, or null when the row cannot be read.
///
/// 🔴 `tokenIsToken0` COMES OFF THE LAUNCH RECORD AND IS NEVER INFERRED BY
/// SORTING THE TWO ADDRESSES. Read wrong it does not throw: it takes the token
/// leg for the dollar leg, prices the row a factor of 1e12 out, and labels every
/// buy a sell - so a wallet's ledger comes out inverted, with the whole cost
/// basis on the wrong side. Roughly one Arc token in five sorts below the quote
/// asset, so it is an ordinary case. $ARCASH is the canary lib/trades.ts names.
///
/// `selfAddresses` carries the token itself so `classifyVia` can name a tax
/// swap-back. See the walk: those rows are dropped rather than written onto the
/// cranking wallet's ledger.
function venueFor(e: BoardEntry): TradeVenue | null {
  if (e.poolId) {
    return {
      kind: "v4",
      poolId: e.poolId,
      tokenIsToken0: e.tokenIsToken0,
      decimals: e.decimals,
      selfAddresses: [e.address],
    };
  }
  // A hookless row with no pool has nothing to read: asking an endpoint for
  // logs at 0x0 gets the whole request refused.
  if (!e.pool || /^0x0{40}$/i.test(e.pool)) return null;
  return {
    kind: "v3",
    pool: e.pool,
    tokenIsToken0: e.tokenIsToken0,
    decimals: e.decimals,
    selfAddresses: [e.address],
  };
}

/// One decoded, account-attached trade into a stored row, or null when it must
/// not become one.
///
/// TWO REFUSALS, AND THEY ARE DIFFERENT FACTS. No account is "we could not tell
/// whose trade this was"; `viaKind === "self"` is "this was the protocol moving
/// its own money and the submitter is a keeper". Both are dropped and both are
/// counted, under separate names, because a page that saw one number could not
/// tell a short ledger from a busy one.
function fillFrom(
  t: Trade,
  token: string,
  decimals: number,
  source: FillSource,
  at: QuoteAt,
): Fill | null {
  if (!t.account) return null;
  if (t.viaKind === "self") return null;

  // 🔴 THE AMOUNT IS COMPOSED FIRST AND THE PRICE IS DERIVED FROM IT, never the
  // other way round and never the two independently. `priceUsdc6X18` is the one
  // field on this row a reader can check by eye - size times price must be the
  // dollars - and composing the two separately would leave them disagreeing by
  // a rounding step on every alt-quoted row. So this is exactly what the USDC
  // path always did (`priceWadFromLegs(quoteLeg, tokenLeg, decimals)`) with a
  // composed quote leg in place of a raw one.
  //
  // 🔴 ON A USDC ROW THIS IS THE IDENTITY, WHICH IS WHAT MAKES ONE PATH SAFE FOR
  // BOTH. `USDC_QUOTE` is `{decimals: 6, priceUsdc6X18: 1e24}`, so
  // `raw * 1e24 / 1e6 / 1e18` is `raw`, and `priceWadFromLegs` over an unchanged
  // leg returns exactly the `t.priceWad` this used to store. That is asserted in
  // ./launches.test.ts rather than assumed, because "the other 194 launches
  // index exactly as before" is the half of this change nobody would notice
  // breaking.
  const usdc6 = composeQuoteLeg(t.usdc6, at.quote);

  return {
    address: t.account.toLowerCase(),
    token: token.toLowerCase(),
    block: t.block,
    txHash: t.txHash.toLowerCase(),
    logIndex: t.logIndex,
    kind: t.side === "buy" ? "buy" : "sell",
    // `token18` is already a magnitude out of `readSwapLegs`, in the token's own
    // base units.
    qtyRaw: t.token18.toString(),
    // DOLLARS. See the composition above.
    usdc6: usdc6.toString(),
    priceUsdc6X18: priceWadFromLegs(usdc6, t.token18, decimals).toString(),
    // 🔴 THE PROVENANCE OF THOSE DOLLARS, WRITTEN WITH THEM. `t.usdc6` is named
    // for the common case and is NOT dollars on an alt-quoted pair - it is the
    // quote leg in the quote's own base units, which is 18dp ARGUS wei on the
    // seven ARGUS-quoted launches. Storing it raw beside the composed figure is
    // what lets the index be rebuilt if the rate source is ever corrected, and
    // what lets one row be audited without re-walking the chain.
    quoteRaw: t.usdc6.toString(),
    quoteAsset: at.quote.address.toLowerCase(),
    quoteDecimals: at.quote.decimals,
    quotePriceUsdc6X18: at.quote.priceUsdc6X18.toString(),
    // Never greater than `block`: see `quotePriceAt`, which takes the last
    // observation AT OR BEFORE this row and never the nearest.
    quotePriceBlock: at.block,
    source,
    accountSource: t.accountSource,
    tsSec: t.tsSec,
  };
}

/* ----------------------------- pricing the quote -------------------------- */

/// One resolver per QUOTE asset, held for the life of the process.
///
/// KEYED BY QUOTE AND NOT BY TOKEN, which is the whole saving: the seven
/// ARGUS-quoted launches share one ARGUS price series, so the series is walked
/// once for all of them rather than seven times. Held across `--loop` passes for
/// the same reason `txCache` is - a pass then extends it by one page instead of
/// re-reading the span.
const quoteResolvers = new Map<string, QuoteResolver>();

/// How a launch's quote leg becomes dollars, or the reason it cannot.
///
/// 🔴 THE QUOTE IS PRICED THE WAY THE BOARD PRICES EVERY OTHER ROW, and it has
/// to be a launch on this pad for that to mean anything. A third-party ERC-20
/// with a pool somewhere is refused: nothing here would know which pool, at what
/// fee, against which quote, and picking one would be inventing a price source
/// rather than reusing ours. `readOneQuoteUsd` in lib/quotePricing.ts refuses on
/// exactly the same ground, for the spot price the board shows.
///
/// ONE LEVEL OF COMPOSITION. A quote that is itself quoted in something other
/// than USDC is refused rather than recursed: a chain of quotes is a chain of
/// multiplied truncations, and nothing bounds it, since A quoted in B quoted in
/// A is a pair of ordinary launches.
function resolverFor(
  e: BoardEntry,
  board: readonly BoardEntry[],
  readLogs: LogReader,
): {resolver: QuoteResolver} | {error: string} {
  // The fast path, and the answer on about 97% of this pad. USDC composes as the
  // identity and needs no series, no request and no cache entry.
  if (quotedInUsdc(e)) return {resolver: usdcResolver()};

  const quote = e.quoteAsset;
  const key = quote.toLowerCase();
  const held = quoteResolvers.get(key);
  if (held) return {resolver: held};

  const owner = board.find((b) => b.address.toLowerCase() === key);
  if (!owner) {
    return {
      error:
        `quoted in ${quote}, which is not a launch on this pad. There is no pool this keeper ` +
        `could price it from without inventing a price source.`,
    };
  }
  if (!quotedInUsdc(owner)) {
    return {
      error:
        `quoted in ${owner.symbol} ${quote}, which is itself quoted in ${owner.quoteAsset} ` +
        `rather than USDC. One level of composition only.`,
    };
  }
  // 🔴 THE QUOTE'S OWN ORIENTATION, OFF THE QUOTE'S OWN BOARD ROW. Read wrong
  // this does not throw: it takes the dollar leg for the ARGUS leg and prices
  // every row against it by the square of the error. ARGUS sorts ABOVE Arc USDC,
  // measured on chain 2026-09-13, so `tokenIsToken0` is false for it and an
  // address-sorting guess would have been right by luck rather than by read.
  const venue = venueFor(owner);
  if (!venue) return {error: `quoted in ${owner.symbol} ${quote}, which has no pool to read a price from.`};

  const made = new PoolQuoteResolver({
    asset: quote,
    symbol: owner.symbol,
    venue,
    readLogs,
    floor: PORTAL_FLOOR,
  });
  quoteResolvers.set(key, made);
  return {resolver: made};
}

type TokenResult = {
  token: string;
  symbol: string;
  fromBlock: number;
  throughBlock: number;
  windows: number;
  written: number;
  added: number;
  unattributed: number;
  protocolMoves: number;
  signViolations: number;
  error: string | null;
};

/// Walk one launch forward from its checkpoint to the sealed head.
///
/// FORWARDS, unlike every other walk in this repository, and the direction is
/// the whole difference between a feed and an index. lib/trades.ts walks
/// backwards from head because it wants the newest rows and can stop; this wants
/// EVERY row and must never stop early, so it starts where the last run finished
/// and advances a checkpoint it can be killed behind.
async function walkToken(
  e: BoardEntry,
  board: readonly BoardEntry[],
  store: FillStore,
  safeHead: bigint,
  args: Args,
): Promise<TokenResult> {
  const token = e.address.toLowerCase();
  const res: TokenResult = {
    token,
    symbol: e.symbol,
    fromBlock: 0,
    throughBlock: 0,
    windows: 0,
    written: 0,
    added: 0,
    unattributed: 0,
    protocolMoves: 0,
    signViolations: 0,
    error: null,
  };

  // 🔴 THE LAST LINE, AT THE FUNCTION THAT WRITES. `runOnce` already left rows
  // it cannot describe out; this refuses one again before any read, so no future
  // caller can hand it a row whose quote leg has nothing to say what it is
  // denominated in. Absent is refused and is NEVER read as USDC: that default is
  // how an 18dp leg would be written into a 6dp dollar column.
  if (!hasQuoteAsset(e)) {
    res.error = "the board row names no quote asset: never indexed";
    return res;
  }

  // 🔴 AND THE OTHER HALF OF IT: A ROW IS ONLY WRITTEN IF ITS QUOTE LEG CAN BE
  // TURNED INTO DOLLARS HONESTLY. For USDC that is free. For anything else it
  // means a price for the quote asset at the ROW'S OWN BLOCK, out of that
  // quote's own pool logs - see ./quoteSeries.ts. There is no fallback to head's
  // price: measured on chain 2026-09-13, ARGUS moved 4.1x across the span these
  // launches live in, so a head-priced backfill would be wrong by that factor
  // with nothing downstream able to notice.
  const quoted = resolverFor(e, board, (filter) => rpc<TradeLog[]>("eth_getLogs", [filter], args.delayMs));
  if ("error" in quoted) {
    res.error = `${quoted.error} Nothing is indexed rather than priced at a rate nobody measured.`;
    return res;
  }
  const resolver = quoted.resolver;

  const venue = venueFor(e);
  if (!venue) {
    res.error = "no pool to read";
    return res;
  }
  const source: FillSource = venue.kind === "v4" ? "swap-v4" : "swap-v3";

  const held = args.reset ? null : await store.readCheckpoint(token);

  // 🔴 `--from` MUST NOT OPEN A HOLE THE CHECKPOINT WOULD THEN CLAIM TO HAVE
  // READ. The checkpoint is a CONTIGUOUS claim: every block from `fromBlock` to
  // `throughBlock` has been walked. Starting a run past `throughBlock + 1`
  // leaves the blocks in between unread while the span still covers them, so a
  // sell in the gap keeps its buy hidden forever and the ledger reports itself
  // complete. Refused rather than silently widened, because the operator asked
  // for a range and the honest answer is that this token already has one.
  if (args.from !== null && held && args.from > BigInt(held.throughBlock) + 1n) {
    res.fromBlock = held.fromBlock;
    res.throughBlock = held.throughBlock;
    res.error =
      `--from ${args.from} is past the checkpoint at ${held.throughBlock}, which would leave ` +
      `${args.from - BigInt(held.throughBlock) - 1n} blocks unread inside the span. Use --reset, or a lower --from.`;
    return res;
  }

  // 🔴 RESUME AT THE BLOCK AFTER THE CHECKPOINT, NOT AT IT. `throughBlock` is
  // inclusive and already indexed. Re-reading it is harmless because the rows
  // upsert, but skipping it would leave a one-block hole that nothing ever
  // revisits, and a hole in a ledger is a sell with no buy.
  const floor =
    args.from ?? (held ? BigInt(held.throughBlock) + 1n : await deployBlockOf(e.address, safeHead, args.delayMs));
  const ceiling = args.to !== null && args.to < safeHead ? args.to : safeHead;
  // A checkpoint carries the span the DATA covers, so a resumed walk keeps the
  // original start rather than reporting that the ledger begins where this run
  // did. A `--from` BELOW the recorded start widens it downward, which is the
  // one direction that stays contiguous: the walk really did read those blocks.
  const dataFrom = held ? Math.min(held.fromBlock, Number(floor)) : Number(floor);
  res.fromBlock = dataFrom;
  res.throughBlock = held ? held.throughBlock : Number(floor) - 1;

  let fills = held?.fills ?? 0;
  let unattributed = held?.unattributed ?? 0;
  let protocolMoves = held?.protocolMoves ?? 0;

  for (let lo = floor; lo <= ceiling; lo += PAGE_BLOCKS) {
    if (args.windows !== null && res.windows >= args.windows) break;
    const hi = lo + PAGE_BLOCKS - 1n > ceiling ? ceiling : lo + PAGE_BLOCKS - 1n;

    let logs: TradeLog[];
    try {
      // 🔴 `tradeLogFilter` OWNS BOTH SHAPES AND THEY INVERT. On v3 the ADDRESS
      // selects the pool and the topic selects the event; on v4 the address is
      // the one PoolManager every pool on the chain shares and the POOL is a
      // topic. Assembling either here would be a second answer to a question
      // lib/trades.ts already answers, and half of one plus half of the other
      // returns every v4 swap on Arc as this token's.
      logs = await rpc<TradeLog[]>("eth_getLogs", [tradeLogFilter(venue, lo, hi)], args.delayMs);
    } catch (err) {
      // 🔴 STOP, DO NOT SKIP. The checkpoint is a contiguous claim: every block
      // up to it has been read. Carrying on past a refused window would advance
      // it over blocks nobody looked at, and the trades in them would never be
      // indexed by anything. A short run is honest; a hole is not.
      res.error = err instanceof Error ? err.message : String(err);
      break;
    }

    const page = decodeTradePage(logs, venue);
    res.signViolations += page.signViolations;

    let rows: Fill[] = [];
    /// A row whose quote could not be priced at its own block. See the refusal
    /// below: it ends the pass for this token rather than being skipped.
    let unpriced: {block: number; logIndex: number} | null = null;
    if (page.trades.length > 0) {
      // The quote's price series has to reach this window before any row in it
      // can be priced. Only paid when the window HAS trades, so a quiet launch
      // costs nothing, and a no-op for the USDC rows that are almost all of them.
      try {
        await resolver.cover(lo, hi);
      } catch (err) {
        // 🔴 STOP, DO NOT SKIP, for exactly the reason a refused log window
        // does. A missing page of the quote's own history does not read as an
        // error, it reads as the last price before the hole applied to every row
        // after it.
        res.error = `could not read the quote's price history: ${err instanceof Error ? err.message : String(err)}`;
        break;
      }

      const parties = await readTxParties(page.trades.map((t) => t.txHash), args.delayMs);
      const withAccounts = attachAccounts(page.trades, parties, venue.selfAddresses);
      for (const t of withAccounts) {
        // The two existing refusals come FIRST, so a row that was never going to
        // be written cannot stop the walk for want of a price it did not need.
        if (!t.account) {
          unattributed++;
          continue;
        }
        if (t.viaKind === "self") {
          protocolMoves++;
          continue;
        }
        const at = resolver.at(t.block, t.logIndex);
        if (!at) {
          unpriced = {block: t.block, logIndex: t.logIndex};
          break;
        }
        const row = fillFrom(t, token, e.decimals, source, at);
        if (row) rows.push(row);
      }
    }

    // 🔴 AN UNPRICEABLE ROW ENDS THE PASS AND WRITES NOTHING FROM THIS WINDOW.
    // Not the row dropped and the rest kept: the checkpoint is a CONTIGUOUS
    // claim, so writing the neighbours and advancing past this block would leave
    // a fill nothing ever revisits - a sell with no buy, forever. And not a
    // fallback price either, because the only ones available are head's rate,
    // which is the error this whole module exists to refuse, and zero, which
    // would record a trade somebody paid for as a free acquisition.
    //
    // Measured 2026-09-13, this is unreachable in practice on the pad as it
    // stands: the ARGUS pool's first swap is at block 18,819,901 and the
    // earliest ARGUS-quoted launch was deployed at 20,258,488, so every alt row
    // has 1.44M blocks of quote history behind it. It stays a loud error anyway,
    // because "unreachable today" is a fact about the current seven launches.
    if (unpriced) {
      res.error =
        `no ${e.quoteAsset} price at or before block ${unpriced.block} (log ${unpriced.logIndex}), ` +
        `so this fill has no honest dollar value. Nothing from this window was written and the ` +
        `checkpoint did not move.`;
      break;
    }

    if (args.dryRun) {
      for (const r of rows) {
        // The composition is spelled out on an alt-quoted row rather than only
        // its result, because `--dry-run` is how a scale error gets caught by
        // eye before anything is written, and the dollar figure alone cannot
        // show which rate produced it or what block that rate is from.
        const composed =
          r.quoteAsset && r.quoteAsset !== USDC_6.toLowerCase()
            ? `  [${fmtToken(r.quoteRaw ?? "0", r.quoteDecimals ?? 18)} quote @ ` +
              `${fmtRate(r.quotePriceUsdc6X18 ?? "0")}/unit, block ${r.quotePriceBlock}]`
            : "";
        console.log(
          `  ${r.block} #${r.logIndex} ${r.kind.padEnd(4)} ${r.address} ` +
            `${fmtToken(r.qtyRaw, e.decimals)} ${e.symbol} for ${fmtUsd(r.usdc6)}${composed}`,
        );
      }
    } else if (rows.length > 0) {
      // 🔴 FILLS FIRST, CHECKPOINT SECOND. A kill between them re-walks one
      // window and rewrites rows that upsert onto `fillKey`. The other order
      // loses the window's trades permanently.
      const added = await store.writeFills(rows);
      res.added += added;
      // 🔴 THE CHECKPOINT COUNTS ROWS THAT WERE NEW, NOT ROWS SEEN. A re-walk
      // over blocks already indexed writes the same rows again - that is what
      // makes a kill safe - and counting them would report a token with 323
      // fills as having 646 the second time anybody restarted the keeper. The
      // file driver's answer is exact; the Supabase driver cannot tell an
      // insert from an update through PostgREST, so on that backend a re-walk
      // still inflates this and the number is an upper bound.
      fills += added;
    }
    res.written += rows.length;
    res.windows++;
    res.throughBlock = Number(hi);

    if (!args.dryRun) {
      const cp: TokenCheckpoint = {
        token,
        fromBlock: dataFrom,
        throughBlock: Number(hi),
        sources: [source],
        fills,
        unattributed,
        protocolMoves,
        updatedAt: new Date().toISOString(),
      };
      await store.writeCheckpoint(cp);
    }
    if (args.verbose) {
      console.log(`  ${e.symbol} ${lo}..${hi} logs=${logs.length} fills=${rows.length}`);
    }
    if (hi >= ceiling) break;
  }

  res.unattributed = unattributed;
  res.protocolMoves = protocolMoves;
  return res;
}

/* ------------------------------ cash snapshots ---------------------------- */

/// Balances asked for in one JSON-RPC batch. Same 25 as the transaction
/// lookups, and the same reason: 50 is the cap our own /api/rpc proxy enforces
/// and this leaves room, so one refusal costs a chunk rather than the pass.
const BALANCE_BATCH = 25;

type SnapshotResult = {
  day: string;
  wallets: number;
  sampled: number;
  skipped: number;
  failures: number;
};

/// Sample every known wallet's USDC once for today.
///
/// 🔴 `eth_getBalance`, NOT `balanceOf` ON THE 6dp VIEW, and it is not a style
/// preference. On Arc the gas token IS USDC: the native 18dp balance and the
/// ERC-20 view at 0x3600 are ONE balance exactly 1e12 apart. `balanceOf` is an
/// `eth_call`, which Arc meters SEPARATELY and has been seen refusing outright
/// while every other method answered (measured 2026-09-02; lib/portfolio/
/// balances.ts reads the same figure the same way). `eth_getBalance` is not on
/// that budget and returns the same number. `toUsdc6` owns the 1e12.
///
/// 🔴 A FAILED READ WRITES NO ROW. Never a zero. Absent is "we did not look",
/// zero is "they held nothing", and a chart that drops to the floor because an
/// endpoint hiccuped is worse than one with a visible break. The failures are
/// counted onto the heartbeat so the difference is legible to an operator too.
///
/// SKIPS WALLETS ALREADY SAMPLED TODAY, which is what makes a `--loop` pass free
/// after the first of the day. Re-reading a few thousand balances every five
/// minutes is how an endpoint starts answering 429 to everything, the log walk
/// included.
async function snapshotCash(store: FillStore, args: Args, nowMs: number): Promise<SnapshotResult> {
  const day = utcDay(nowMs);
  const res: SnapshotResult = {day, wallets: 0, sampled: 0, skipped: 0, failures: 0};

  const wallets = await store.knownWallets();
  res.wallets = wallets.length;
  if (wallets.length === 0) return res;

  const already = args.reset ? new Set<string>() : await store.snapshottedOn(day);
  const todo = wallets.filter((w) => !already.has(w));
  res.skipped = wallets.length - todo.length;
  if (todo.length === 0) return res;

  // ONE BLOCK FOR THE WHOLE PASS, read once and stored on every row. The pass
  // takes minutes over a few thousand wallets, so the balances are not all from
  // one block in truth - but recording the block each read happened at would
  // need a second call per wallet to learn it. This is the block the pass
  // STARTED at, which is what the field means and is close enough to audit a
  // row against; anything wanting exactness wants an archive node and a
  // different design.
  const block = Number(await rpc<string>("eth_blockNumber", [], args.delayMs));
  const tsSec = Math.floor(nowMs / 1_000);
  const rows: CashSnapshot[] = [];

  const take = (address: string, raw: unknown) => {
    // A non-hex answer is a failed read, not a zero balance. `BigInt` on a
    // malformed string throws, so it is guarded rather than caught downstream
    // where it would be indistinguishable from an empty wallet.
    if (typeof raw !== "string" || !/^0x[0-9a-fA-F]*$/.test(raw)) {
      res.failures++;
      return;
    }
    rows.push({address, day, usdc6: toUsdc6(BigInt(raw)).toString(), block, tsSec});
  };

  let batchWorks = true;
  for (let i = 0; i < todo.length; i += BALANCE_BATCH) {
    const chunk = todo.slice(i, i + BALANCE_BATCH);
    if (batchWorks) {
      const answered = await rpcBatch(
        chunk.map((w) => ({method: "eth_getBalance", params: [w, "latest"]})),
        args.delayMs,
      );
      if (answered) {
        for (let k = 0; k < chunk.length; k++) {
          const v = answered.get(k + 1);
          // Absent from the map is an entry that failed on its own. Counted,
          // never written as zero.
          if (v === undefined) res.failures++;
          else take(chunk[k], v);
        }
        continue;
      }
      // Latched off for the rest of the pass, exactly as the transaction
      // lookups do: an endpoint that refused one batch refuses them all, and
      // re-asking per chunk spends a round trip to be told the same thing.
      batchWorks = false;
    }
    for (const w of chunk) {
      try {
        take(w, await rpc<string>("eth_getBalance", [w, "latest"], args.delayMs));
      } catch {
        res.failures++;
      }
    }
  }

  res.sampled = rows.length;
  if (!args.dryRun && rows.length > 0) await store.writeSnapshots(rows);
  return res;
}

/* ---------------------------------- run ----------------------------------- */

function fmtUsd(usdc6: string): string {
  const v = BigInt(usdc6);
  const whole = v / 1_000_000n;
  const frac = (v % 1_000_000n).toString().padStart(6, "0").slice(0, 2);
  return `$${whole.toLocaleString("en-US")}.${frac}`;
}

/// A `priceUsdc6X18` rate as dollars, to EIGHT places.
///
/// Not `fmtUsd`, which shows two: ARGUS is a fifth of a cent, so two places
/// renders every alt-quoted row's rate as "$0.00" and the one line that would
/// catch a scale error by eye says nothing at all.
function fmtRate(priceUsdc6X18: string): string {
  // priceUsdc6X18 / 1e24 is dollars, so / 1e16 is hundred-millionths of one.
  const scaled = BigInt(priceUsdc6X18) / 10n ** 16n;
  const whole = scaled / 100_000_000n;
  const frac = (scaled % 100_000_000n).toString().padStart(8, "0");
  return `$${whole.toLocaleString("en-US")}.${frac}`;
}

function fmtToken(raw: string, decimals: number): string {
  const v = BigInt(raw);
  const unit = 10n ** BigInt(decimals);
  const whole = v / unit;
  const frac = (v % unit).toString().padStart(decimals, "0").slice(0, 3);
  return `${whole.toLocaleString("en-US")}.${frac}`;
}

async function runOnce(args: Args): Promise<number> {
  const startedAt = new Date().toISOString();
  const choice = chooseFillDriver(process.env);
  const store = args.dryRun ? fillStoreFor(choice) : fillStore();
  if (choice.note) console.log(`note: ${choice.note}`);
  console.log(`store: ${store.driver}${choice.driver === "file" ? ` (${choice.dir})` : ""}`);
  console.log(`rpc:   ${rpcUrl()}`);

  const head = BigInt(await rpc<string>("eth_blockNumber", [], args.delayMs));
  const safeHead = head > SEAL_BLOCKS ? head - SEAL_BLOCKS : 0n;

  const board = await readBoardWith(publicClient(), ARGUS_PORTALS, {maxRows: null});
  if (!board) {
    console.error("could not read the board: no Portal answered. Nothing was indexed.");
    return 1;
  }
  // 🔴 ASKED BEFORE A SINGLE ROW IS SELECTED, because the answer decides which
  // launches may be indexed at all. The four `quote*` columns are an `alter
  // table` on a table that already shipped, and fills.sql's header records what
  // assuming that costs: the create is skipped, the columns never appear, and
  // the keeper dies mid-pass on PGRST204. So it degrades to exactly what it did
  // before - USDC only - and says so, rather than writing composed dollars whose
  // rate nothing records.
  const provenance = await store.quoteProvenance();
  console.log(
    provenance
      ? "quote:  provenance columns present. Every whitelisted quote is indexed."
      : "quote:  NO provenance columns in this store. USDC-quoted launches only, as before. " +
          "Run the MIGRATIONS block of lib/portfolio/fills.sql to index the rest.",
  );

  // 🔴 EVERY QUOTE THIS KEEPER CAN PRICE, on the default path and on `--token`
  // alike. See ./launches.ts: a quote leg is COMPOSED into dollars at the row's
  // own block, never reinterpreted as dollars and never priced at head.
  const {wanted, skipped} = args.snapshotsOnly
    ? {wanted: [], skipped: []}
    : indexableLaunches(board.entries, args.tokens, {quoteProvenance: provenance});
  for (const s of skipped) {
    console.log(`skip ${s.entry.symbol} ${s.entry.address}: ${s.reason}`);
  }
  if (wanted.length === 0 && !args.snapshotsOnly) {
    console.error("no launches matched. Check --token, or the Portal list.");
    return 1;
  }

  // The previous finish is CARRIED FORWARD rather than cleared at the start of
  // a run. A run that dies must not turn "last completed an hour ago" into
  // "never ran": those are different sentences and only one of them means the
  // ledger on screen is unusable. The snapshot fields carry forward for the same
  // reason and independently: a run that walked logs and never reached the
  // sample must not report today as sampled.
  const prior = await store.readHeartbeat().catch(() => null);
  const beat = (
    finished: string | null,
    tokens: number,
    errors: number,
    snap?: SnapshotResult,
  ): KeeperHeartbeat => ({
    lastRunStartedAt: startedAt,
    lastRunFinishedAt: finished,
    headBlock: Number(head),
    safeHeadBlock: Number(safeHead),
    tokens,
    errors,
    lastSnapshotDay: snap ? snap.day : (prior?.lastSnapshotDay ?? null),
    snapshotWallets: snap ? snap.sampled + snap.skipped : (prior?.snapshotWallets ?? 0),
    snapshotFailures: snap ? snap.failures : (prior?.snapshotFailures ?? 0),
    driver: store.driver,
  });
  if (!args.dryRun) await store.writeHeartbeat(beat(prior?.lastRunFinishedAt ?? null, wanted.length, 0));

  console.log(
    `head ${head}, sealed at ${safeHead} (${SEAL_BLOCKS} behind), ${wanted.length} launch(es)\n`,
  );

  const results: TokenResult[] = [];
  for (const e of wanted) {
    // The WHOLE board goes in, not just `wanted`: an alt-quoted launch is priced
    // through its quote asset's own board row, and that row can perfectly well
    // be one `--token` left out of this run.
    const r = await walkToken(e, board.entries, store, safeHead, args);
    results.push(r);
    const span = r.throughBlock >= r.fromBlock ? `${r.fromBlock}..${r.throughBlock}` : "nothing new";
    console.log(
      `${e.symbol.padEnd(10)} ${span.padEnd(24)} windows=${String(r.windows).padStart(3)} ` +
        `fills=${String(r.written).padStart(4)} new=${String(r.added).padStart(4)} ` +
        `unattributed=${r.unattributed} protocol=${r.protocolMoves}` +
        (r.signViolations ? ` signViolations=${r.signViolations}` : "") +
        (r.error ? `  STOPPED: ${r.error}` : ""),
    );
  }

  const errors = results.filter((r) => r.error).length;
  const behind = results.filter((r) => !r.error && BigInt(r.throughBlock) < safeHead).length;

  // 🔴 THE SAMPLE RUNS AFTER THE WALK AND IS NOT SKIPPED WHEN THE WALK FAILED.
  // The two passes are independent, and this one is the only irreversible thing
  // the keeper does: a token window that errored is re-walked on the next pass
  // from logs that are still on chain, while a day nobody sampled is gone. So a
  // bad run must still take today's sample.
  let snap: SnapshotResult | undefined;
  if (args.snapshots) {
    snap = await snapshotCash(store, args, Date.now());
    console.log(
      `\ncash ${snap.day}  wallets=${snap.wallets} sampled=${snap.sampled} ` +
        `already=${snap.skipped} failed=${snap.failures}` +
        (snap.failures ? "  (no row written for those, they render as gaps)" : ""),
    );
  }

  if (!args.dryRun) {
    // 🔴 `lastRunFinishedAt` IS SET EVEN WHEN TOKENS FAILED, and the errors are
    // counted beside it. A run that walked nine of ten launches DID run, and
    // reporting it as never-run would send somebody to start a process that is
    // already going. `keeperHealth` reads staleness off the CHECKPOINTS, which
    // is where a failed token actually shows.
    await store.writeHeartbeat(beat(new Date().toISOString(), wanted.length, errors, snap));
  }
  console.log(
    `\n${requests} requests. ${results.reduce((n, r) => n + r.written, 0)} fills, ` +
      `${results.reduce((n, r) => n + r.added, 0)} new. ` +
      `${errors} token(s) errored, ${behind} still behind the sealed head.`,
  );
  return errors > 0 ? 1 : 0;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.loopSeconds === null) {
    process.exitCode = await runOnce(args);
    return;
  }
  // Forever, and every pass writes its own heartbeat. A pass that throws is
  // caught here rather than killing the loop: the next pass resumes from the
  // checkpoints, which is the whole point of having them.
  for (;;) {
    try {
      await runOnce(args);
    } catch (err) {
      console.error(`pass failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    console.log(`\nsleeping ${args.loopSeconds}s\n`);
    await sleep(args.loopSeconds * 1_000);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
