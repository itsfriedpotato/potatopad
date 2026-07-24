// Pure-RPC transfer scan for the poor-wallet classifier (fallback source —
// no API key, works on any standard JSON-RPC with getLogs + receipts).
//
// How it sees every trade, including router-unwrapped sells:
//   1. ERC-20 Transfer logs from/to the wallet (chunked, whole history);
//   2. for every tx the wallet moved tokens, the receipt's Swap events give
//      the pool-side WETH delta — the wallet's ETH leg is its negation,
//      captured as a synthetic NATIVE leg. This is what catches sells that
//      unwrap WETH → native ETH (Swap `recipient` heuristics miss those).
//
// Proven on live wallets: ~17s for a heavy (128-buy) wallet, ~860 calls,
// on the rate-limited public endpoint — faster on the server pool.

import { NATIVE, type RawTransfer } from "../classify";

const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const SWAP_TOPIC = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";

export interface LogScanOptions {
  rpcUrl: string;
  weth: string;
  fromBlock: bigint;
  toBlock?: bigint;
  chunkSize?: bigint;
  concurrency?: number;
  /** Safety cap on receipt fetches (heavy wallets). */
  maxReceipts?: number;
}

interface RpcLog {
  address: string;
  topics: string[];
  data: string;
  blockNumber: string;
  transactionHash: string;
}

const pad32 = (a: string) => "0x" + a.slice(2).padStart(64, "0");
const addrOf = (t: string) => "0x" + t.slice(26);
// Robust to empty/absent hex ("0x", "", null) — some logs carry no data and a
// heavy wallet's scan must not crash on one malformed field.
const toInt = (h: string | null | undefined) => (!h || h === "0x" ? 0n : BigInt(h));
const toSigned = (b: bigint) => (b >= 1n << 255n ? b - (1n << 256n) : b);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function fetchWalletTransfers(
  wallet: string,
  opts: LogScanOptions,
): Promise<RawTransfer[]> {
  const me = wallet.toLowerCase();
  const weth = opts.weth.toLowerCase();
  const chunk = opts.chunkSize ?? 9000n;
  const concurrency = opts.concurrency ?? 4;
  let id = 0;

  async function rpc<T>(method: string, params: unknown[], tries = 4): Promise<T> {
    for (let i = 0; i < tries; i++) {
      const res = await fetch(opts.rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
      });
      const json = (await res.json()) as { result?: T; error?: { code: number; message: string } };
      if (json.error) {
        if (json.error.code === 429 && i < tries - 1) {
          await sleep(700 * (i + 1));
          continue;
        }
        throw new Error(`${method}: ${json.error.message}`);
      }
      return json.result as T;
    }
    throw new Error(`${method}: retries exhausted`);
  }

  const toBlock = opts.toBlock ?? BigInt((await rpc<string>("eth_blockNumber", [])) as string);

  // One block range, splitting in half on any error (a very active wallet can
  // blow past a node's "max results per getLogs" cap in a 9000-block window;
  // halving until each sub-range fits keeps heavy wallets like the treasury
  // from crashing the scan).
  async function getLogsRange(filter: Record<string, unknown>, f: bigint, t: bigint): Promise<RpcLog[]> {
    try {
      return await rpc<RpcLog[]>("eth_getLogs", [
        { ...filter, fromBlock: "0x" + f.toString(16), toBlock: "0x" + t.toString(16) },
      ]);
    } catch (e) {
      if (f >= t) throw e; // single block still failing — genuinely broken
      const mid = f + (t - f) / 2n;
      const [a, b] = await Promise.all([
        getLogsRange(filter, f, mid),
        getLogsRange(filter, mid + 1n, t),
      ]);
      return [...a, ...b];
    }
  }

  async function getLogs(filter: Record<string, unknown>): Promise<RpcLog[]> {
    const out: RpcLog[] = [];
    const jobs: [bigint, bigint][] = [];
    for (let f = opts.fromBlock; f <= toBlock; f += chunk) {
      jobs.push([f, f + chunk - 1n > toBlock ? toBlock : f + chunk - 1n]);
    }
    for (let i = 0; i < jobs.length; i += concurrency) {
      const batch = await Promise.all(
        jobs.slice(i, i + concurrency).map(([f, t]) => getLogsRange(filter, f, t)),
      );
      for (const logs of batch) out.push(...logs);
    }
    return out;
  }

  // 1) ERC-20 legs, both directions.
  const [outLogs, inLogs] = await Promise.all([
    getLogs({ topics: [TRANSFER_TOPIC, pad32(me)] }),
    getLogs({ topics: [TRANSFER_TOPIC, null, pad32(me)] }),
  ]);
  const ercLegs: RawTransfer[] = [...outLogs, ...inLogs].map((l) => ({
    txHash: l.transactionHash,
    blockNumber: Number(toInt(l.blockNumber)),
    token: l.address.toLowerCase(),
    from: addrOf(l.topics[1]),
    to: addrOf(l.topics[2]),
    value: toInt(l.data),
  }));

  // 2) Receipt Swap decode per touched tx → synthetic NATIVE legs.
  const txHashes = [...new Set(ercLegs.map((l) => l.txHash))];
  const maxReceipts = opts.maxReceipts ?? 3000;
  const pairCache = new Map<string, { t0: string; t1: string } | null>();
  async function pairOf(pool: string): Promise<{ t0: string; t1: string } | null> {
    if (!pairCache.has(pool)) {
      try {
        const [t0, t1] = await Promise.all([
          rpc<string>("eth_call", [{ to: pool, data: "0x0dfe1681" }, "latest"]),
          rpc<string>("eth_call", [{ to: pool, data: "0xd21220a7" }, "latest"]),
        ]);
        pairCache.set(pool, { t0: addrOf(t0).toLowerCase(), t1: addrOf(t1).toLowerCase() });
      } catch {
        pairCache.set(pool, null);
      }
    }
    return pairCache.get(pool) ?? null;
  }

  const swapTxs = new Set<string>();
  const nativeLegs: RawTransfer[] = [];
  const blockByTx = new Map<string, number>();
  for (const l of ercLegs) if (!blockByTx.has(l.txHash)) blockByTx.set(l.txHash, l.blockNumber);

  // Fetch receipts in CONCURRENT batches (was one-at-a-time — the whole scan's
  // bottleneck). Receipt decode stays per-tx; only the network waits overlap.
  const heads = txHashes.slice(0, maxReceipts);
  const receiptConcurrency = Math.max(concurrency, 12);
  for (let i = 0; i < heads.length; i += receiptConcurrency) {
    const rcpts = await Promise.all(
      heads.slice(i, i + receiptConcurrency).map((h) =>
        rpc<{ logs: RpcLog[] } | null>("eth_getTransactionReceipt", [h]).then(
          (r) => [h, r] as const,
          () => [h, null] as const,
        ),
      ),
    );
    // Pre-resolve any new pools across this batch (dedup via pairCache).
    await Promise.all(
      rcpts.flatMap(([, r]) =>
        (r?.logs ?? [])
          .filter((l) => l.topics[0]?.toLowerCase() === SWAP_TOPIC)
          .map((l) => pairOf(l.address.toLowerCase())),
      ),
    );
    for (const [h, rcpt] of rcpts) {
      if (!rcpt) continue;
      let wethDelta = 0n; // pool-side WETH delta across all swaps in the tx
      for (const l of rcpt.logs) {
        if (l.topics[0]?.toLowerCase() !== SWAP_TOPIC) continue;
        const pair = pairCache.get(l.address.toLowerCase()) ?? null;
        if (!pair) continue;
        const a0 = toSigned(toInt("0x" + l.data.slice(2, 66)));
        const a1 = toSigned(toInt("0x" + l.data.slice(66, 130)));
        if (pair.t0 === weth) wethDelta += a0;
        else if (pair.t1 === weth) wethDelta += a1;
        // non-WETH pairs are ignored (conservative: they can't mint fake profit)
      }
      if (wethDelta === 0n) continue;
      swapTxs.add(h);
      const walletDelta = -wethDelta; // wallet's ETH leg = negation of pool's WETH delta
      nativeLegs.push({
        txHash: h,
        blockNumber: blockByTx.get(h) ?? 0,
        token: NATIVE,
        from: walletDelta > 0n ? "0xpool" : me,
        to: walletDelta > 0n ? me : "0xpool",
        value: walletDelta > 0n ? walletDelta : -walletDelta,
      });
    }
  }

  // 3) In swap txs, drop the wallet's direct WETH ERC-20 legs — the synthetic
  //    NATIVE leg already carries the ETH side (no double counting).
  const legs = [
    ...ercLegs.filter((l) => !(swapTxs.has(l.txHash) && l.token === weth)),
    ...nativeLegs,
  ];
  return legs.sort((a, b) => a.blockNumber - b.blockNumber);
}
