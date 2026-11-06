/**
 * Audit step 3b, O-4 / O-7: per-pass read batching.
 *
 * eth_call (and eth_getBalance) pinned to an EXPLICIT block number and issued in the same event-loop turn are
 * sent as ONE Multicall3 `aggregate3` eth_call at that block, every subcall `allowFailure: true`: many reads, one
 * request, one round trip. Identical reads of one block share one answer (O-7: the per-pass duplicate escrow
 * reads). Anything else (a named tag such as "latest", a call with from/gas/value, any other method) passes
 * through unchanged.
 *
 * READ-ONLY by construction: it sends eth_call (and one eth_getCode to measure the contract). Multicall3 is deployed on Arc at the
 * canonical address (eth_getCode measured 2026-10-06 on two endpoints: 3,808 bytes, identical). Its presence
 * is still measured here, once, on first use: an address with no code turns batching off for the process.
 *
 * Semantics kept:
 *  - a subcall that reverts rejects with ExecutionRevert carrying its revert data, as its own eth_call would;
 *  - if the aggregate call itself fails (endpoint failure, malformed or short answer), every read in that chunk
 *    is retried as its own eth_call, so callers see the same answers and error classes as without batching;
 *  - msg.sender of a batched read is Multicall3; no P9 view the keeper reads depends on msg.sender.
 */
import { decodeFunctionResult, encodeFunctionData, parseAbi } from "viem";
import type { Address, Hex } from "viem";
import { AGGREGATE3 } from "./multicall.ts";
import { ExecutionRevert } from "./errors.ts";
import type { Logger } from "../log/index.ts";
import { nullLogger } from "../log/index.ts";

export interface BatchableRpc {
  request<T = unknown>(method: string, params?: unknown[]): Promise<T>;
}

const ETH_BALANCE = parseAbi(["function getEthBalance(address addr) view returns (uint256 balance)"]);
/** Subcalls per aggregate3 request: far below any node's eth_call gas cap for view reads. */
export const BATCH_CHUNK = 100;
/** Blocks below the newest one seen whose answers are still kept for reuse. */
export const CACHE_BLOCKS = 2;

interface Pending {
  kind: "call" | "balance";
  target: string;
  data: Hex;
  resolve: (v: string) => void;
  reject: (e: unknown) => void;
}

const isBlock = (t: unknown): t is string => typeof t === "string" && /^0x[0-9a-fA-F]+$/.test(t);

export class BatchingRpc implements BatchableRpc {
  readonly inner: BatchableRpc;
  readonly multicall: Address;
  readonly #log: Logger;
  /** undefined: not measured yet; false: no code at the address (batching off). */
  #present: boolean | undefined;
  #measuring: Promise<boolean> | undefined;
  readonly #queue = new Map<string, Pending[]>();
  #scheduled = false;
  readonly #cache = new Map<string, Promise<string>>();
  readonly #hashes = new Map<bigint, string>();
  #newest = -1n;
  readonly stats = { reads: 0, aggregates: 0, cached: 0, fallbacks: 0, reorgClears: 0 };

  constructor(inner: BatchableRpc, multicall: Address, log: Logger = nullLogger) {
    this.inner = inner;
    this.multicall = multicall.toLowerCase() as Address;
    this.#log = log;
  }

  request<T = unknown>(method: string, params: unknown[] = []): Promise<T> {
    if (method === "eth_getBlockByNumber") return this.#watchHeader<T>(params);
    if (this.#present === false) return this.inner.request<T>(method, params);
    const read = this.#batchable(method, params);
    if (!read) return this.inner.request<T>(method, params);
    const key = `${read.block}:${read.kind}:${read.target}:${read.data}`;
    const hit = this.#cache.get(key);
    if (hit) {
      this.stats.cached++;
      return hit as Promise<T>;
    }
    this.stats.reads++;
    const p = new Promise<string>((resolve, reject) => {
      const q = this.#queue.get(read.block) ?? [];
      q.push({ kind: read.kind, target: read.target, data: read.data, resolve, reject });
      this.#queue.set(read.block, q);
      if (!this.#scheduled) {
        this.#scheduled = true;
        setImmediate(() => void this.#flush());
      }
    });
    this.#remember(key, BigInt(read.block), p);
    return p as Promise<T>;
  }

  /**
   * Review round 1 (R3): the cache is keyed by block NUMBER. Every header read passes through here (P9Module.header
   * reads through this reader); when a block number comes back with a hash other than the one seen before, the chain
   * changed under the cache: every cached answer is dropped, so a read after a reorg is never served from the
   * orphaned block. Consistency checks that compare two fresh headers of the new chain then also see fresh reads.
   */
  async #watchHeader<T>(params: unknown[]): Promise<T> {
    const h = await this.inner.request<{ hash?: unknown } | null>("eth_getBlockByNumber", params);
    const tag = params[0];
    if (isBlock(tag) && h && typeof h === "object" && typeof h.hash === "string") {
      const n = BigInt(tag), hash = h.hash.toLowerCase(), seen = this.#hashes.get(n);
      if (seen !== undefined && seen !== hash) {
        this.#cache.clear();
        this.#hashes.clear();
        this.stats.reorgClears++;
        this.#log.warn("a block's hash changed: the read cache was dropped", { block: n.toString() });
      }
      this.#hashes.set(n, hash);
      if (this.#hashes.size > 256) for (const k of [...this.#hashes.keys()].slice(0, 128)) this.#hashes.delete(k);
    }
    return h as T;
  }

  #batchable(method: string, params: unknown[]): { block: string; kind: "call" | "balance"; target: string; data: Hex } | undefined {
    if (method === "eth_call") {
      const [call, tag] = params as [Record<string, unknown> | undefined, unknown];
      if (!isBlock(tag) || params.length !== 2 || !call || typeof call !== "object") return undefined;
      const keys = Object.keys(call);
      if (keys.some((k) => k !== "to" && k !== "data") || typeof call["to"] !== "string" || typeof call["data"] !== "string") return undefined;
      return { block: "0x" + BigInt(tag).toString(16), kind: "call", target: (call["to"] as string).toLowerCase(), data: call["data"] as Hex };
    }
    if (method === "eth_getBalance") {
      const [addr, tag] = params as [unknown, unknown];
      if (!isBlock(tag) || params.length !== 2 || typeof addr !== "string") return undefined;
      return { block: "0x" + BigInt(tag).toString(16), kind: "balance", target: addr.toLowerCase(), data: encodeFunctionData({ abi: ETH_BALANCE, functionName: "getEthBalance", args: [addr as Address] }) };
    }
    return undefined;
  }

  /** O-7: keep answers for the newest CACHE_BLOCKS blocks only; a transient failure is never reused. */
  #remember(key: string, block: bigint, p: Promise<string>): void {
    this.#cache.set(key, p);
    p.catch((e) => { if (!(e instanceof ExecutionRevert)) this.#cache.delete(key); });
    if (block > this.#newest) {
      this.#newest = block;
      for (const k of this.#cache.keys()) if (BigInt(k.slice(0, k.indexOf(":"))) < block - BigInt(CACHE_BLOCKS)) this.#cache.delete(k);
    }
    if (this.#cache.size > 20_000) this.#cache.clear();
  }

  async #isPresent(block: string): Promise<boolean> {
    if (this.#present !== undefined) return this.#present;
    this.#measuring ??= (async () => {
      try {
        const code = await this.inner.request<string>("eth_getCode", [this.multicall, block]);
        this.#present = typeof code === "string" && code !== "0x" && code.length > 2;
        if (!this.#present) this.#log.warn("multicall3 has no code at the configured address: per-pass reads are not batched", { address: this.multicall });
        else this.#log.info("multicall3 present: per-pass reads are batched", { address: this.multicall });
      } catch {
        // Unmeasured (RPC down): try again on the next flush; this flush sends plain calls.
        this.#measuring = undefined;
        return false;
      }
      return this.#present;
    })();
    return this.#measuring;
  }

  async #flush(): Promise<void> {
    this.#scheduled = false;
    const batches = [...this.#queue];
    this.#queue.clear();
    await Promise.all(batches.map(async ([block, reads]) => {
      const use = reads.length > 1 && (await this.#isPresent(block));
      const chunks = Array.from({ length: Math.ceil(reads.length / BATCH_CHUNK) }, (_, i) => reads.slice(i * BATCH_CHUNK, (i + 1) * BATCH_CHUNK));
      await Promise.all(chunks.map((chunk) => (use && chunk.length > 1 ? this.#aggregate(block, chunk) : Promise.all(chunk.map((r) => this.#single(block, r))))));
    }));
  }

  #single(block: string, r: Pending): Promise<void> {
    const p = r.kind === "call" ? this.inner.request<string>("eth_call", [{ to: r.target, data: r.data }, block]) : this.inner.request<string>("eth_getBalance", [r.target, block]);
    return p.then(r.resolve, r.reject);
  }

  async #aggregate(block: string, chunk: Pending[]): Promise<void> {
    let rows: readonly { success: boolean; returnData: Hex }[];
    try {
      const data = encodeFunctionData({ abi: AGGREGATE3, functionName: "aggregate3", args: [chunk.map((r) => ({ target: (r.kind === "call" ? r.target : this.multicall) as Address, allowFailure: true, callData: r.data }))] });
      const raw = await this.inner.request<Hex>("eth_call", [{ to: this.multicall, data }, block]);
      rows = decodeFunctionResult({ abi: AGGREGATE3, functionName: "aggregate3", data: raw });
      if (rows.length !== chunk.length) throw new Error(`partial aggregate3: ${rows.length}/${chunk.length}`);
      this.stats.aggregates++;
    } catch {
      // Same answers and error classes as unbatched: each read on its own.
      this.stats.fallbacks++;
      await Promise.all(chunk.map((r) => this.#single(block, r)));
      return;
    }
    chunk.forEach((r, k) => {
      const row = rows[k]!;
      if (!row.success) r.reject(new ExecutionRevert("multicall3", 3, "execution reverted", row.returnData));
      else if (r.kind === "balance") {
        try {
          r.resolve("0x" + (decodeFunctionResult({ abi: ETH_BALANCE, functionName: "getEthBalance", data: row.returnData }) as bigint).toString(16));
        } catch (e) {
          r.reject(e);
        }
      } else r.resolve(row.returnData);
    });
  }
}
