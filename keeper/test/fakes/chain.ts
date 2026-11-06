/**
 * A simulated EVM chain behind JSON-RPC, for the journal tests and the 10k-send
 * property test. It models exactly what the sender depends on, and nothing else:
 *
 *  - accounts: nonce and balance; legacy transactions signed for CHAIN_ID;
 *  - a mempool keyed by (from, nonce), with a 10% replacement bump rule, the
 *    "already known" and "nonce too low" refusals, and eviction;
 *  - mining: per account, consecutive nonces whose gasPrice ≥ the base fee;
 *  - one WORK contract: calldata 0x01‖workId. The first execution of a work id
 *    marks it done and emits Done(workId); a repeat execution succeeds and emits
 *    nothing (a silent no-op, and the double-send this test exists to catch);
 *  - eth_call / eth_createAccessList simulate the same contract;
 *  - foreign transactions: something we never signed consumes an account's nonce.
 *
 * Several endpoints share the one chain. Each endpoint rolls its own faults on
 * eth_sendRawTransaction (before or after the transaction reaches the mempool)
 * and on reads, and an endpoint may LAG: it serves receipts, nonces and blocks
 * only up to its synced height.
 */
import { parseTransaction, recoverTransactionAddress, keccak256 } from "viem";
import type { Transport, TransportResponse } from "../../src/core/rpc/transport.ts";
import { TransportError } from "../../src/core/rpc/transport.ts";

export const SIM_CHAIN_ID = 5042;
export const WORK = "0x00000000000000000000000000000000000c0de1";
export const DONE_TOPIC = "0x" + "d0".repeat(32);
export const WORK_GAS = 61_234n;

const hex = (n: number | bigint) => "0x" + n.toString(16);

export interface SimTx {
  hash: string;
  raw: string;
  from: string;
  nonce: number;
  to: string | null;
  data: string;
  gas: bigint;
  gasPrice: bigint;
  foreign: boolean;
}

export interface Mined extends SimTx {
  block: number;
  status: 0 | 1;
  logs: { address: string; topics: string[]; data: string }[];
}

export type SendFault = "reject-before" | "5xx-before" | "5xx-after" | "timeout-before" | "timeout-after";

export interface EndpointFaults {
  /** Probability per eth_sendRawTransaction of each fault. */
  send: Partial<Record<SendFault, number>>;
  /** Probability per read request of an HTTP 502. */
  read5xx: number;
  /** Blocks this endpoint lags behind the chain. */
  lag: number;
}

export class SimChain {
  head = 1;
  baseFee = 20_000_000_000n; // 20 gwei: the measured Arc base fee
  gasPrice = 25_000_000_000n; // eth_gasPrice as measured
  readonly nonces = new Map<string, number>();
  readonly balances = new Map<string, bigint>();
  readonly mempool = new Map<string, SimTx>(); // key from:nonce
  readonly byHash = new Map<string, SimTx>();
  readonly mined = new Map<string, Mined>();
  /** chain[from][nonce] = the hash that consumed that nonce. */
  readonly consumed = new Map<string, Map<number, string>>();
  readonly done = new Map<string, number>(); // workId → executions that did the work
  readonly executions = new Map<string, number>(); // workId → successful executions of any kind
  /** Fault injection on execution. */
  silentNoopRate = 0;
  revertRate = 0;
  /** A refusal every endpoint agrees on (bad nonce/funds class), decided per hash so they all say the same. */
  rejectRate = 0;
  random: () => number = Math.random;
  readonly counts: Record<string, number> = {};
  readonly #fromCache = new Map<string, string>();

  count(k: string, n = 1): void {
    this.counts[k] = (this.counts[k] ?? 0) + n;
  }

  nonceOf(a: string): number {
    return this.nonces.get(a.toLowerCase()) ?? 0;
  }

  balanceOf(a: string): bigint {
    return this.balances.get(a.toLowerCase()) ?? 10n ** 24n;
  }

  async decode(raw: string): Promise<SimTx> {
    const hash = keccak256(raw as `0x${string}`);
    const t = parseTransaction(raw as `0x${string}`);
    let from = this.#fromCache.get(hash);
    if (!from) {
      from = (await recoverTransactionAddress({ serializedTransaction: raw as Parameters<typeof recoverTransactionAddress>[0]["serializedTransaction"] })).toLowerCase();
      this.#fromCache.set(hash, from);
    }
    if (t.chainId !== SIM_CHAIN_ID) throw new Error("wrong chain id");
    return { hash, raw, from, nonce: t.nonce ?? 0, to: t.to?.toLowerCase() ?? null, data: t.data ?? "0x", gas: t.gas ?? 0n, gasPrice: t.gasPrice ?? 0n, foreign: false };
  }

  /** Returns null if accepted, or a JSON-RPC error. */
  /** Every node refuses every transaction (e.g. a pool policy change). */
  rejectAll = false;

  submit(tx: SimTx): { code: number; message: string } | null {
    if (this.rejectAll) return { code: -32003, message: "rejected by policy (injected)" };
    if (this.rejectRate > 0 && Number.parseInt(tx.hash.slice(-6), 16) / 0x1000000 < this.rejectRate) {
      this.count("fault:chain-reject");
      return { code: -32003, message: "transaction rejected by every node (injected)" };
    }
    const known = this.byHash.get(tx.hash);
    if (known && (this.mempool.get(`${tx.from}:${tx.nonce}`)?.hash === tx.hash || this.mined.has(tx.hash))) return { code: -32000, message: "already known" };
    if (tx.nonce < this.nonceOf(tx.from)) return { code: -32000, message: "nonce too low" };
    if (this.balanceOf(tx.from) < tx.gas * tx.gasPrice) return { code: -32000, message: "insufficient funds for gas * price + value" };
    const key = `${tx.from}:${tx.nonce}`;
    const cur = this.mempool.get(key);
    if (cur && tx.gasPrice * 10n < cur.gasPrice * 11n) return { code: -32000, message: "replacement transaction underpriced" };
    if (cur) this.count("mempool-replaced");
    this.mempool.set(key, tx);
    this.byHash.set(tx.hash, tx);
    return null;
  }

  evict(hash: string): boolean {
    const t = this.byHash.get(hash);
    if (!t || this.mined.has(hash)) return false;
    const key = `${t.from}:${t.nonce}`;
    if (this.mempool.get(key)?.hash !== hash) return false;
    this.mempool.delete(key);
    return true;
  }

  /** Something we never signed consumes `from`'s next nonce. */
  foreign(from: string): string {
    const f = from.toLowerCase();
    const n = this.nonceOf(f);
    const hash = keccak256(`0x${Buffer.from(`foreign:${f}:${n}:${this.random()}`).toString("hex")}`);
    const tx: SimTx = { hash, raw: "0x", from: f, nonce: n, to: f, data: "0x", gas: 21_000n, gasPrice: this.gasPrice, foreign: true };
    this.mempool.delete(`${f}:${n}`);
    this.#include(tx, 0, []);
    this.count("foreign");
    return hash;
  }

  simulate(to: string | undefined, data: string): { revert: boolean; gas: bigint } {
    if (to?.toLowerCase() === WORK) {
      const id = data.slice(4);
      if (!data.startsWith("0x01") || id.length !== 64) return { revert: true, gas: 0n };
      return { revert: (this.done.get(id) ?? 0) > 0, gas: WORK_GAS };
    }
    return { revert: false, gas: 21_000n };
  }

  #include(tx: SimTx, status: 0 | 1, logs: Mined["logs"]): void {
    const m: Mined = { ...tx, block: this.head, status, logs };
    this.mined.set(tx.hash, m);
    this.byHash.set(tx.hash, tx);
    if (!this.consumed.has(tx.from)) this.consumed.set(tx.from, new Map());
    this.consumed.get(tx.from)!.set(tx.nonce, tx.hash);
    this.nonces.set(tx.from, tx.nonce + 1);
    this.balances.set(tx.from, this.balanceOf(tx.from) - 21_000n * tx.gasPrice);
  }

  /** Mine one block: every account's consecutive nonces that pay at least the base fee. */
  mine(): number {
    this.head++;
    let n = 0;
    for (;;) {
      let progressed = false;
      for (const [key, tx] of [...this.mempool]) {
        if (tx.nonce !== this.nonceOf(tx.from) || tx.gasPrice < this.baseFee) continue;
        this.mempool.delete(key);
        let status: 0 | 1 = 1;
        const logs: Mined["logs"] = [];
        if (tx.to === WORK) {
          const id = tx.data.slice(4);
          if (this.random() < this.revertRate) {
            status = 0;
            this.count("exec-revert");
          } else {
            this.executions.set(id, (this.executions.get(id) ?? 0) + 1);
            if (this.random() < this.silentNoopRate) this.count("exec-silent-noop");
            else if ((this.done.get(id) ?? 0) === 0) {
              this.done.set(id, 1);
              logs.push({ address: WORK, topics: [DONE_TOPIC, "0x" + id], data: "0x" });
            } else this.count("exec-double");
          }
        }
        this.#include(tx, status, logs);
        n++;
        progressed = true;
      }
      if (!progressed) return n;
    }
  }

  receipt(hash: string, maxBlock = Number.MAX_SAFE_INTEGER) {
    const m = this.mined.get(hash.toLowerCase());
    if (!m || m.block > maxBlock) return null;
    return {
      transactionHash: m.hash,
      blockNumber: hex(m.block),
      status: m.status ? "0x1" : "0x0",
      logs: m.logs.map((l, i) => ({ ...l, logIndex: hex(i), blockNumber: hex(m.block), transactionHash: m.hash })),
    };
  }

  /** Nonce as seen at a given height: the count of consumed nonces mined at or below it. */
  nonceAt(from: string, maxBlock: number): number {
    const f = from.toLowerCase();
    const n = this.nonceOf(f);
    if (maxBlock >= this.head) return n;
    let k = n;
    const c = this.consumed.get(f);
    while (k > 0) {
      const h = c?.get(k - 1);
      const m = h ? this.mined.get(h) : undefined;
      if (m && m.block <= maxBlock) break;
      k--;
    }
    return k;
  }
}

/** One endpoint in front of the shared chain. */
export class SimEndpoint {
  readonly url: string;
  readonly chain: SimChain;
  faults: EndpointFaults;
  enabled = true;

  constructor(url: string, chain: SimChain, faults: Partial<EndpointFaults> = {}) {
    this.url = url;
    this.chain = chain;
    this.faults = { send: {}, read5xx: 0, lag: 0, ...faults };
  }

  #roll(p: number | undefined): boolean {
    return this.enabled && p !== undefined && p > 0 && this.chain.random() < p;
  }

  async #one(r: { id: number; method: string; params: unknown[] }): Promise<{ status: number; obj: unknown } | "timeout"> {
    const c = this.chain;
    const ok = (result: unknown) => ({ status: 200, obj: { jsonrpc: "2.0", id: r.id, result } });
    const err = (code: number, message: string, data?: string) => ({ status: 200, obj: { jsonrpc: "2.0", id: r.id, error: { code, message, ...(data ? { data } : {}) } } });
    const synced = Math.max(0, c.head - this.faults.lag);
    const p = r.params;
    switch (r.method) {
      case "eth_chainId":
        return ok(hex(SIM_CHAIN_ID));
      case "eth_blockNumber":
        return ok(hex(synced));
      case "eth_getLogs":
        return ok([]);
      case "eth_gasPrice":
        return ok(hex(c.gasPrice));
      case "eth_getBalance":
        return ok(hex(c.balanceOf(String(p[0]))));
      case "eth_getTransactionCount": {
        const a = String(p[0]).toLowerCase();
        let n = c.nonceAt(a, synced);
        if (p[1] === "pending") while ([...c.mempool.values()].some((t) => t.from === a && t.nonce === n)) n++;
        return ok(hex(n));
      }
      case "eth_call":
      case "eth_createAccessList": {
        const call = p[0] as { to?: string; data?: string };
        const s = c.simulate(call.to, call.data ?? "0x");
        if (s.revert) return err(3, "execution reverted", "0x");
        return r.method === "eth_call" ? ok("0x") : ok({ accessList: [], gasUsed: hex(s.gas) });
      }
      case "eth_getTransactionReceipt":
        return ok(c.receipt(String(p[0]), synced));
      case "eth_getTransactionByHash": {
        const h = String(p[0]).toLowerCase();
        const t = c.byHash.get(h);
        const inPool = t && c.mempool.get(`${t.from}:${t.nonce}`)?.hash === h;
        const m = c.mined.get(h);
        if (m && m.block <= synced) return ok({ hash: h, blockNumber: hex(m.block) });
        return ok(inPool ? { hash: h, blockNumber: null } : null);
      }
      case "eth_sendRawTransaction": {
        const f = this.faults.send;
        if (this.#roll(f["reject-before"])) {
          c.count("fault:reject-before");
          return err(-32000, "transaction rejected (injected)");
        }
        if (this.#roll(f["5xx-before"])) {
          c.count("fault:5xx-before");
          return { status: 502, obj: "bad gateway" };
        }
        if (this.#roll(f["timeout-before"])) {
          c.count("fault:timeout-before");
          return "timeout";
        }
        let tx: SimTx;
        try {
          tx = await c.decode(String(p[0]));
        } catch {
          return err(-32602, "invalid transaction");
        }
        const e = c.submit(tx);
        if (e) return err(e.code, e.message);
        if (this.#roll(f["5xx-after"])) {
          c.count("fault:5xx-after");
          return { status: 502, obj: "bad gateway" };
        }
        if (this.#roll(f["timeout-after"])) {
          c.count("fault:timeout-after");
          return "timeout";
        }
        return ok(tx.hash);
      }
      default:
        return err(-32601, "method not found");
    }
  }

  handle = async (body: string): Promise<TransportResponse> => {
    const parsed = JSON.parse(body) as { id: number; method: string; params: unknown[] } | { id: number; method: string; params: unknown[] }[];
    const batch = Array.isArray(parsed);
    const first = batch ? parsed[0]! : parsed;
    if (first.method !== "eth_sendRawTransaction" && first.method !== "eth_chainId" && this.#roll(this.faults.read5xx)) {
      this.chain.count("fault:read-5xx");
      return { status: 502, body: "<html>bad gateway</html>" };
    }
    if (batch) {
      const outs = [];
      for (const r of parsed) {
        const o = await this.#one(r);
        if (o === "timeout") throw new TransportError("timeout", "no answer");
        outs.push(o.obj);
      }
      return { status: 200, body: JSON.stringify(outs) };
    }
    const o = await this.#one(parsed);
    if (o === "timeout") throw new TransportError("timeout", "no answer");
    return { status: o.status, body: typeof o.obj === "string" ? o.obj : JSON.stringify(o.obj) };
  };
}

export function simNet(...eps: SimEndpoint[]): Transport {
  const byUrl = new Map(eps.map((e) => [e.url, e]));
  return async (url, body) => {
    const ep = byUrl.get(url);
    if (!ep) throw new TransportError("network", "ENOTFOUND");
    return ep.handle(body);
  };
}

/** A small seeded PRNG (mulberry32), so a failing property run can be replayed by seed. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const workData = (id: string) => (`0x01${id}`) as `0x${string}`;
export const workId = (i: number) => i.toString(16).padStart(64, "0");
