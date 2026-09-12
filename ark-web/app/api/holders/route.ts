/**
 * Top holders of one Arc token.
 *
 * THE SHAPE OF THE PROBLEM. Arc has no indexer, so there is no holder list to
 * ask for. The only sources are Transfer logs, which say who has ever touched
 * the token, and `balanceOf`, which says what one address holds right now.
 * Neither alone is enough: replaying every Transfer to a balance is exact only
 * if you replay ALL of them, and a live page cannot scan a year of blocks.
 *
 * SO THE TWO ARE COMBINED, each doing the half it is good at:
 *
 *   1. Transfer logs, walked back from head within a page budget, are used ONLY
 *      to nominate CANDIDATE addresses. A missed log costs us a candidate; it
 *      cannot corrupt a number.
 *   2. Every candidate's balance is then read with a live `balanceOf` through
 *      Multicall3. So every figure published here is the chain's own answer, not
 *      a replay, and is exact even when the log walk was incomplete.
 *
 * WHAT THIS CANNOT DO, stated rather than hidden: an address whose only
 * transfers fall outside the walked window is never nominated, so it is absent
 * from the list even though its balance is real. That is why the response
 * carries `accountedBps`: the share of total supply the published rows actually
 * add up to. At 9,900+ the list is effectively the whole holder set; a low
 * number means the walk did not reach far enough and the ranking should not be
 * read as a top-N. A consumer that shows the rows must show that number too.
 *
 * Native USDC also emits Transfer logs on Arc from a pseudo-address, which is
 * why the scan is filtered to this token's own address rather than by topic
 * alone.
 */
import fs from "node:fs";
import path from "node:path";

import {decodeFunctionResult, encodeFunctionData, parseAbi} from "viem";
import {rateLimited, tooMany} from "@/lib/apiGuard";

export const dynamic = "force-dynamic";

const RPCS = [
  // ORDER IS LOAD-BEARING. Measured on this chain: rpc.arc-scan.org returns 35
  // of 48 requests bad at concurrency 8 and 39 of 48 at concurrency 16, so it
  // must never take parallel fan-out and is LAST. ARC_RPC_URL is first when set
  // (a private endpoint), but it can be quota-exhausted, so the public fallback
  // has to be a good one rather than the worst one.
  // arc-mainnet-rpc.baracat.meme sat here and is gone: 502 to every request on
  // 2026-09-12. The note above still stands and is why it was here at all - the
  // public fallback has to be a good one - but a dead host is not a good one,
  // and being in the middle meant every fallback paid its timeout first.
  process.env.ARC_RPC_URL,
  "https://rpc.arc-scan.org",
].filter(Boolean) as string[];

/// keccak256("Transfer(address,address,uint256)")
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";

/// Encoded with viem rather than by hand. aggregate3 takes a dynamic array of
/// structs each holding dynamic bytes, which is the exact shape where a
/// hand-rolled offset is wrong silently: the call returns 0x, every balance
/// decodes to nothing, and the page renders an empty holder table that looks
/// exactly like a token nobody holds. That is what the first version of this
/// file did.
const multicall3Abi = parseAbi([
  "struct Call3 { address target; bool allowFailure; bytes callData; }",
  "struct Result { bool success; bytes returnData; }",
  "function aggregate3(Call3[] calls) payable returns (Result[] returnData)",
]);

const erc20Abi = parseAbi(["function balanceOf(address) view returns (uint256)"]);
const PAGE_BLOCKS = 9_000n;

/// Blocks of Transfer history the candidate walk will read.
///
/// 80 pages is 720,000 blocks, about 4.2 days at Arc's ~0.506s. Chosen so a live
/// page load stays bounded; `accountedBps` in the response is what tells the
/// caller whether it was enough for THIS token rather than leaving them to
/// assume it was.
const MAX_PAGES = 80;

/// Balances per multicall. Arc accepts large calldata but a single enormous
/// aggregate3 is one failure that loses everything, so this is chunked.
const BALANCE_BATCH = 120;

/// Concurrent eth_getLogs calls during the candidate walk.
///
/// Four, matching the posture the candles route settled on: enough to turn a
/// two-minute serial walk into something a page can wait for, low enough not to
/// trip the rate limiting that both public Arc endpoints apply. The retry inside
/// rpc() rotates endpoints, so a throttled page usually lands on the next one.
const LOG_CONCURRENCY = 4;

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

/// Addresses that are never a "holder" in the sense a holder list means.
const BURN = new Set([
  "0x0000000000000000000000000000000000000000",
  "0x000000000000000000000000000000000000dead",
]);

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
        signal: AbortSignal.timeout(15_000),
        cache: "no-store",
      });
      const j = (await res.json()) as {result?: T; error?: {message?: string}};
      if (j.error) throw new Error(j.error.message ?? "rpc error");
      return j.result as T;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Arc RPC unavailable");
}

const hex = (b: bigint) => "0x" + b.toString(16);
const addrFromWord = (w: string) => "0x" + w.slice(26).toLowerCase();

/* -------------------------------------------------------------------------- */

type Meta = {
  pool: string;
  decimals: number;
  symbol: string;
  createdBlock: number;
  totalSupply: string;
};

let indexCache: {mtime: number; byToken: Map<string, Meta>} | null = null;

function readIndex(): Map<string, Meta> {
  const file = path.join(process.cwd(), "public", "arc-tokens.json");
  const stat = fs.statSync(file);
  if (indexCache && indexCache.mtime === stat.mtimeMs) return indexCache.byToken;

  const raw = JSON.parse(fs.readFileSync(file, "utf8")) as {
    tokens?: Record<string, unknown>[];
  };
  const byToken = new Map<string, Meta>();
  for (const t of raw.tokens ?? []) {
    const address = typeof t.address === "string" ? t.address : null;
    if (!address) continue;
    byToken.set(address.toLowerCase(), {
      pool: String(t.pool ?? "").toLowerCase(),
      decimals: Number(t.decimals ?? 18),
      symbol: String(t.symbol ?? ""),
      createdBlock: Number(t.createdBlock ?? 0),
      totalSupply: String(t.totalSupply ?? "0"),
    });
  }
  indexCache = {mtime: stat.mtimeMs, byToken};
  return byToken;
}

/* -------------------------------------------------------------------------- */

/// Read many balances in one round trip via Multicall3's aggregate3.
///
/// `allowFailure` is true per call: one address that reverts (a contract with a
/// non-standard balanceOf) must not take the whole batch down with it. A failed
/// call yields no row rather than a zero, because zero is a claim.
async function balancesOf(token: string, addrs: string[]): Promise<Map<string, bigint>> {
  const out = new Map<string, bigint>();

  for (let i = 0; i < addrs.length; i += BALANCE_BATCH) {
    const slice = addrs.slice(i, i + BALANCE_BATCH);
    const calls = slice.map((a) => ({
      target: token as `0x${string}`,
      // Per call, not per batch. One contract with a non-standard balanceOf
      // must not take the other 119 down with it; a failed call yields no row
      // rather than a zero, because zero is a claim about a balance.
      allowFailure: true,
      callData: encodeFunctionData({
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [a as `0x${string}`],
      }),
    }));

    const payload = encodeFunctionData({
      abi: multicall3Abi,
      functionName: "aggregate3",
      args: [calls],
    });

    let ret: string;
    try {
      ret = await rpc<string>("eth_call", [{to: MULTICALL3, data: payload}, "latest"]);
    } catch {
      continue; // this chunk is lost; the rest still reports
    }

    let decoded: readonly {success: boolean; returnData: `0x${string}`}[];
    try {
      decoded = decodeFunctionResult({
        abi: multicall3Abi,
        functionName: "aggregate3",
        data: ret as `0x${string}`,
      }) as readonly {success: boolean; returnData: `0x${string}`}[];
    } catch {
      continue;
    }

    decoded.forEach((r, k) => {
      if (!r.success || !r.returnData || r.returnData.length < 66) return;
      out.set(slice[k], BigInt(r.returnData.slice(0, 66)));
    });
  }
  return out;
}

function fail(error: string, status: number) {
  return Response.json({error}, {status, headers: {"cache-control": "no-store"}});
}

export async function GET(req: Request) {
    // 🔴 RATE LIMITED, because one request here is many upstream calls.
    // See lib/apiGuard.ts: this route had no limit of any kind, and the
    // walk behind it is paid for with our keyed RPC quota, not the
    // caller's. The global cap is what bounds the bill.
    if (rateLimited("holders", req, {globalPerWindow: 60, perIpPerWindow: 12})) {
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

  let headBlock: bigint;
  try {
    headBlock = BigInt(await rpc<string>("eth_blockNumber", []));
  } catch (err) {
    return fail(
      `Arc RPC failed while reading the head block: ${err instanceof Error ? err.message : "unknown"}`,
      502
    );
  }

  // 1. Nominate candidates from Transfer logs.
  //
  // The page list is computed UP FRONT and fetched with bounded concurrency
  // rather than walked one page at a time. Serially this took about two minutes
  // on a token whose history predates the budget, which the visitor experiences
  // as a spinner that never resolves. Nothing here needs an early exit the way
  // the trade feed does: we want every candidate inside the budget, not the
  // first N, so there is no reason to wait for page k before asking for k+1.
  const floor = meta.createdBlock > 0 ? BigInt(meta.createdBlock) : 0n;
  const pages: {lo: bigint; hi: bigint}[] = [];
  {
    let pageTop = headBlock;
    while (pages.length < MAX_PAGES && pageTop >= floor) {
      const gridLo = (pageTop / PAGE_BLOCKS) * PAGE_BLOCKS;
      const lo = gridLo < floor ? floor : gridLo;
      pages.push({lo, hi: pageTop > headBlock ? headBlock : pageTop});
      if (lo <= floor) break;
      pageTop = lo - 1n;
    }
  }
  const walkComplete = pages.length > 0 && pages[pages.length - 1].lo <= floor;

  const candidates = new Set<string>();
  let pagesRead = 0;
  let failedPages = 0;
  const oldest = pages.length > 0 ? pages[pages.length - 1].lo : headBlock;

  {
    let next = 0;
    const worker = async () => {
      for (;;) {
        const i = next++;
        if (i >= pages.length) return;
        const {lo, hi} = pages[i];
        let logs: {topics: string[]}[];
        try {
          logs = await rpc<{topics: string[]}[]>("eth_getLogs", [
            {fromBlock: hex(lo), toBlock: hex(hi), address: token, topics: [TRANSFER_TOPIC]},
          ]);
        } catch {
          // One page lost costs candidates, never a wrong number: every balance
          // published below is read live regardless of which pages arrived.
          failedPages++;
          continue;
        }
        pagesRead++;
        for (const lg of logs) {
          if (!lg.topics || lg.topics.length < 3) continue;
          candidates.add(addrFromWord(lg.topics[1]));
          candidates.add(addrFromWord(lg.topics[2]));
        }
      }
    };
    await Promise.all(Array.from({length: LOG_CONCURRENCY}, worker));
  }

  if (pagesRead === 0) {
    return fail("Arc RPC failed while reading transfers", 502);
  }

  for (const b of BURN) candidates.delete(b);

  // 2. Ask the chain what each one actually holds. This is the step that makes
  //    every published number exact regardless of how far step 1 reached.
  const balances = await balancesOf(token, [...candidates]);

  const rows = [...balances.entries()]
    .filter(([, bal]) => bal > 0n)
    .sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0));

  const supply = BigInt(meta.totalSupply || "0");
  const held = rows.reduce((a, [, b]) => a + b, 0n);

  const top = rows.slice(0, limit).map(([address, bal]) => ({
    address,
    balance: bal.toString(),
    /// Share of TOTAL SUPPLY in basis points, not share of the holders found,
    /// so an incomplete walk understates rather than inventing a full pie.
    shareBps: supply > 0n ? Number((bal * 10_000n) / supply) : 0,
    /// The pool is a holder by balance and is not a holder in the sense anyone
    /// means, so it is labelled rather than filtered: removing it silently would
    /// make the percentages stop adding up.
    isPool: address === meta.pool,
  }));

  return Response.json(
    {
      symbol: meta.symbol,
      decimals: meta.decimals,
      totalSupply: meta.totalSupply,
      holders: top,
      /// Total holders found with a non-zero balance. A floor, not a count: see
      /// the header.
      holderCount: rows.length,
      /// Addresses the Transfer walk nominated, before balances were read. When
      /// this is healthy and holderCount is 0, the balance step is what broke,
      /// which is a distinction the first version of this route could not make
      /// and cost a debugging round trip.
      candidatesFound: candidates.size,
      /// The share of total supply these rows add up to. THE honesty number: at
      /// 9,900+ the list is effectively complete, and low means the walk did not
      /// reach far enough for the ranking to be trusted as a top-N.
      accountedBps: supply > 0n ? Number((held * 10_000n) / supply) : 0,
      /// True when the walk reached the token's first block, so no candidate can
      /// have been missed for being too old.
      walkComplete,
      scannedFromBlock: Number(oldest),
      headBlock: Number(headBlock),
      pagesRead,
      /// Pages that failed after retries. Each one is candidates we may not have
      /// seen, so a non-zero value here is the reason accountedBps might be
      /// lower than the walk depth alone would suggest.
      failedPages,
    },
    {
      headers: {
        // Balances move on every trade but a holder table is not a ticker.
        "cache-control": "public, max-age=30, stale-while-revalidate=120",
      },
    }
  );
}
