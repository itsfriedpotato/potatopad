/**
 * The endpoint pool (GK-PRD R-RPC-1…4; R-RPC-6 sends arrive in GK-2).
 *
 *  - CAPABILITIES ARE MEASURED, NOT CONFIGURED (GK-0 plan §2.4). `start()` probes
 *    every endpoint: chain id, head, getLogs block range, topic0 list size, log
 *    history depth, batch size. Config may only LOWER a measured cap.
 *  - eth_chainId IS ASSERTED PER ENDPOINT before it carries any traffic, and
 *    again whenever a benched endpoint is re-admitted. A mismatch disables the
 *    endpoint for the life of the process; it is never benched and retried,
 *    because an endpoint on the wrong chain answers every other call happily.
 *  - READS ARE ALLOWLISTED. `request()` and `batch()` send only READ_METHODS;
 *    eth_sendRawTransaction through them is refused before a byte is sent.
 *  - THE SEND PATH IS SEPARATE (GK-2, R-RPC-6). `broadcast(raw)` is the only way
 *    a raw transaction leaves, and it goes only to endpoints configured in
 *    KEEPER_RPC_SEND_URLS (`canSend`), all of them in parallel. It reports what
 *    each endpoint said; it never decides the outcome by reading error text.
 *  - Failover per R-RPC-3 (see errors.ts). Rate limits back off the ENDPOINT
 *    for 1–2 s; the caller moves to the next one instead of sleeping.
 *  - getLogs windows fit the endpoint's measured range and are halved on a
 *    range-suspect refusal (R-RPC-4). The halved size is remembered for that
 *    endpoint for LEARNED_TTL_MS, then the measured cap returns, so a burst of
 *    rate limits (same -32005 code) cannot shrink windows forever.
 */
import type { EndpointConfig } from "../config/index.ts";
import { nullLogger, safeUrl } from "../log/index.ts";
import type { Logger } from "../log/index.ts";
import {
  AllEndpointsFailed,
  EndpointFailure,
  ExecutionRevert,
  MethodNotAllowed,
  RATE_LIMIT_CLASSES,
  isExecutionAnswer,
} from "./errors.ts";
import type { FailureClass, JsonRpcError } from "./errors.ts";
import { Health, BENCH_MS, MIN_SAMPLES } from "./health.ts";
import { TransportError, fetchTransport } from "./transport.ts";
import type { Transport } from "./transport.ts";

export const READ_METHODS: ReadonlySet<string> = new Set([
  "eth_chainId",
  "eth_blockNumber",
  "eth_call",
  "eth_getLogs",
  "eth_getBlockByNumber",
  "eth_getBalance",
  "eth_getCode",
  "eth_getStorageAt",
  "eth_getTransactionCount",
  "eth_getTransactionReceipt",
  "eth_getTransactionByHash",
  "eth_estimateGas",
  "eth_gasPrice",
  "eth_feeHistory",
  "eth_maxPriorityFeePerGas",
  // GK-2: simulated gas. Returns gasUsed of a full execution at the block gas limit,
  // not eth_estimateGas's binary search (R-SND-3b).
  "eth_createAccessList", "eth_simulateV1",
]);

/** The one write method, reachable only through broadcast(). */
export const SEND_METHOD = "eth_sendRawTransaction";

/** What one send endpoint said to one broadcast. */
export type BroadcastReply =
  | { endpoint: string; kind: "accepted" }
  // A JSON-RPC error answer: the node processed the request and refused it. The code is kept; the text is not read.
  | { endpoint: string; kind: "refused"; code: number }
  // Timeout, 5xx, 429, network, bad body, or a hash that is not keccak(raw): it MAY have been accepted.
  | { endpoint: string; kind: "failed"; cls: FailureClass | "hash-mismatch" };

/** Upper bound on any window, whatever an endpoint accepts (largest measured Arc limit). */
export const LOGS_RANGE_CEILING = 10_000;
export const LEARNED_TTL_MS = 10 * 60_000;

/** Probe ladders, largest first; the first rung that answers is the measurement. */
export const RANGE_LADDER = [10_000, 5_000, 2_000, 1_000, 500, 100, 10, 1];
export const TOPICS_LADDER = [32, 16, 10, 4, 1];
export const BATCH_LADDER = [50, 10, 3, 1];
export const DEPTH_LADDER = [1_000, 100_000, 1_000_000];
/** An address that emits no logs, so a probe measures block range, not result size. */
export const PROBE_ADDRESS = "0x0000000000000000000000000000000000000001";
export const PROBE_TRIES = 3;
export const PROBE_RETRY_MS = 1_500;
const TRANSIENT_CLASSES: ReadonlySet<FailureClass> = new Set(["http-429", "rate-limit", "http-5xx", "timeout", "network", "bad-body", "empty-batch"]);

export interface Capabilities {
  logsMaxRange: number; // 0: cannot serve eth_getLogs
  logsMaxTopics: number;
  /** Deepest block distance at which a 1-block getLogs answered; "full" if block 1 did. */
  historyDepth: number | "full";
  batchMax: number; // 0: no batch support
  canSend: boolean; // configured; not measurable without sending
}

export type EndpointState = "unprobed" | "active" | "benched" | "disabled";

export interface ProbeRecord {
  endpoint: string;
  measuredAt: string;
  chainId: number | null;
  head: number | null;
  caps: Capabilities;
  calls: number;
  ms: number;
  outcome: "active" | "disabled" | "benched";
  /** Caps the probe could not measure (transient failures only); they stay 0 until reprobe(). */
  incomplete: string[];
  notes: string[];
}

export interface LogFilter {
  address?: string | string[];
  topics?: (string | string[] | null)[];
  fromBlock: number;
  toBlock: number;
}

export interface Log {
  address: string;
  topics: string[];
  data: string;
  blockNumber: string;
  blockHash: string;
  transactionHash: string;
  transactionIndex: string;
  logIndex: string;
  removed?: boolean;
}

export type BatchItem = { ok: true; result: unknown } | { ok: false; revert: ExecutionRevert };

class Endpoint {
  readonly url: string;
  readonly label: string;
  readonly priority: number;
  readonly config: EndpointConfig;
  caps: Capabilities;
  measured: Capabilities | undefined;
  learnedRange: { value: number; at: number } | undefined;
  state: EndpointState = "unprobed";
  benchedUntil = 0;
  rateLimitedUntil = 0;
  disabledReason: string | undefined;
  incomplete: string[] = [];
  readonly health = new Health();
  calls = 0;
  constructor(c: EndpointConfig, label: string) {
    this.url = c.url;
    this.label = label;
    this.priority = c.priority;
    this.config = c;
    this.caps = { logsMaxRange: 0, logsMaxTopics: 0, historyDepth: 0, batchMax: 0, canSend: c.canSend };
  }
  logsRange(now: number): number {
    const l = this.learnedRange;
    if (l && now - l.at < LEARNED_TTL_MS) return Math.min(l.value, this.caps.logsMaxRange);
    return this.caps.logsMaxRange;
  }
}

export interface PoolOptions {
  chainId: number;
  endpoints: EndpointConfig[];
  transport?: Transport;
  timeoutMs?: number;
  /** Total time one call may spend failing over before AllEndpointsFailed. */
  deadlineMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  logger?: Logger;
}

const hex = (n: number) => "0x" + n.toString(16);

/** Internal: a getLogs window was halved on an endpoint that is now backing off. Not a failed attempt. */
class RangeHalved extends Error {}

function parseQuantity(v: unknown): number | null {
  if (typeof v !== "string" || !/^0x[0-9a-fA-F]+$/.test(v)) return null;
  const n = Number.parseInt(v, 16);
  return Number.isSafeInteger(n) ? n : null;
}

export class RpcPool {
  readonly chainId: number;
  readonly #eps: Endpoint[];
  readonly #transport: Transport;
  readonly #timeoutMs: number;
  readonly #deadlineMs: number;
  readonly #now: () => number;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #random: () => number;
  readonly #log: Logger;
  #id = 1;
  readonly stats = { requests: 0, logWindows: 0, logSplits: 0, failovers: 0 };
  probes: ProbeRecord[] = [];

  constructor(o: PoolOptions) {
    if (o.endpoints.length === 0) throw new Error("RpcPool needs at least one endpoint");
    this.chainId = o.chainId;
    // Label by host, plus the priority when two endpoints share one: a path may hold an API key.
    const hosts = o.endpoints.map((e) => safeUrl(e.url));
    this.#eps = o.endpoints.map((c, i) => new Endpoint(c, hosts.indexOf(hosts[i]!) === i ? hosts[i]! : `${hosts[i]}#${c.priority}`));
    this.#transport = o.transport ?? fetchTransport;
    this.#timeoutMs = o.timeoutMs ?? 15_000;
    this.#deadlineMs = o.deadlineMs ?? 60_000;
    this.#now = o.now ?? Date.now;
    this.#sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.#random = o.random ?? Math.random;
    this.#log = o.logger ?? nullLogger;
  }

  // ───────────────────────────── single request on one endpoint

  async #post(ep: Endpoint, method: string, body: string): Promise<unknown> {
    ep.calls++;
    this.stats.requests++;
    try {
      const r = await this.#transport(ep.url, body, this.#timeoutMs);
      if (r.status === 429) throw new EndpointFailure("http-429", ep.label, "HTTP 429", { httpStatus: 429 });
      if (r.status >= 500) throw new EndpointFailure("http-5xx", ep.label, `HTTP ${r.status}`, { httpStatus: r.status });
      if (r.status < 200 || r.status >= 300)
        throw new EndpointFailure("http-4xx", ep.label, `HTTP ${r.status}: ${r.body.slice(0, 160)}`, { httpStatus: r.status });
      const t = r.body.trimStart();
      if (t.startsWith("<")) throw new EndpointFailure("bad-body", ep.label, "HTML body on HTTP " + r.status);
      try {
        return JSON.parse(t);
      } catch {
        throw new EndpointFailure("bad-body", ep.label, `unparseable body for ${method}`);
      }
    } catch (e) {
      if (e instanceof TransportError) throw new EndpointFailure(e.kind, ep.label, e.message);
      throw e;
    }
  }

  #fromRpcError(ep: Endpoint, err: JsonRpcError): Error {
    if (isExecutionAnswer(err)) return new ExecutionRevert(ep.label, err.code, String(err.message ?? ""), err.data as string | undefined);
    const cls: FailureClass = err.code === -32005 ? "rate-limit" : "rpc-error";
    return new EndpointFailure(cls, ep.label, `${err.code} ${String(err.message ?? "").slice(0, 160)}`, { rpcCode: err.code });
  }

  /** One call on one endpoint. Records health; applies rate-limit backoff. */
  async #once(ep: Endpoint, method: string, params: unknown[], opts: { neutralIfRangeSuspect?: boolean; neutralIfAnswer?: boolean } = {}): Promise<unknown> {
    const id = this.#id++;
    const t0 = this.#now();
    try {
      const msg = (await this.#post(ep, method, JSON.stringify({ jsonrpc: "2.0", id, method, params }))) as {
        id?: unknown;
        result?: unknown;
        error?: JsonRpcError;
      };
      if (msg === null || typeof msg !== "object" || Array.isArray(msg)) throw new EndpointFailure("bad-body", ep.label, "not a JSON-RPC object");
      if (msg.error) throw this.#fromRpcError(ep, msg.error);
      if (msg.id !== id) throw new EndpointFailure("bad-body", ep.label, `id mismatch: sent ${id}, got ${JSON.stringify(msg.id)}`);
      if (!("result" in msg)) throw new EndpointFailure("bad-body", ep.label, "no result and no error");
      ep.health.record(method, true, this.#now() - t0, this.#now());
      return msg.result;
    } catch (e) {
      if (e instanceof ExecutionRevert) {
        // The endpoint did its job: an answer is a success for health.
        ep.health.record(method, true, this.#now() - t0, this.#now());
        throw e;
      }
      if (e instanceof EndpointFailure)
        this.#onFailure(ep, method, e, t0, (opts.neutralIfRangeSuspect === true && e.rangeSuspect) || (opts.neutralIfAnswer === true && e.cls === "rpc-error"));
      throw e;
    }
  }

  #onFailure(ep: Endpoint, method: string, f: EndpointFailure, t0: number, neutral: boolean): void {
    const now = this.#now();
    if (RATE_LIMIT_CLASSES.has(f.cls)) ep.rateLimitedUntil = now + 1_000 + Math.floor(this.#random() * 1_000);
    if (neutral) return;
    ep.health.record(method, false, now - t0, now);
    if (ep.state === "active" && ep.health.shouldBench(now)) this.#bench(ep, `success ${(ep.health.view(now).successRate * 100).toFixed(0)}% over ${MIN_SAMPLES}+ calls`);
  }

  #bench(ep: Endpoint, why: string): void {
    ep.state = "benched";
    ep.benchedUntil = this.#now() + BENCH_MS;
    this.#log.warn("rpc endpoint benched", { endpoint: ep.label, why, untilMs: BENCH_MS });
  }

  #disable(ep: Endpoint, why: string): void {
    ep.state = "disabled";
    ep.disabledReason = why;
    this.#log.error("rpc endpoint disabled", { endpoint: ep.label, why });
  }

  // ───────────────────────────── chain id

  /** Returns true if the endpoint is on the configured chain. Disables it if not. Throws on failure. */
  async #assertChain(ep: Endpoint): Promise<boolean> {
    const got = parseQuantity(await this.#once(ep, "eth_chainId", []));
    if (got === this.chainId) return true;
    this.#disable(ep, `chain-mismatch: eth_chainId ${got} ≠ ${this.chainId}`);
    return false;
  }

  /** A benched endpoint whose time is up must pass eth_chainId again before it is used. */
  async #readmit(ep: Endpoint): Promise<boolean> {
    try {
      ep.health.reset();
      if (!(await this.#assertChain(ep))) return false;
      ep.state = "active";
      this.#log.info("rpc endpoint re-admitted", { endpoint: ep.label });
      return true;
    } catch {
      this.#bench(ep, "re-probe failed");
      return false;
    }
  }

  // ───────────────────────────── picking

  async #pick(method: string, tried: Set<Endpoint>, eligible: (ep: Endpoint) => boolean): Promise<Endpoint | undefined> {
    const now = this.#now();
    for (const ep of this.#eps)
      if (ep.state === "benched" && now >= ep.benchedUntil && !tried.has(ep) && eligible(ep)) await this.#readmit(ep);
    const ok = this.#eps.filter((ep) => ep.state === "active" && !tried.has(ep) && now >= ep.rateLimitedUntil && eligible(ep));
    const weak = (ep: Endpoint) => {
      const v = ep.health.view(now, method);
      return v.samples >= MIN_SAMPLES && v.successRate < 0.8 ? 1 : 0;
    };
    ok.sort((a, b) =>
      method === "eth_getLogs"
        ? b.logsRange(now) - a.logsRange(now) || weak(a) - weak(b) || a.priority - b.priority
        : weak(a) - weak(b) || a.priority - b.priority,
    );
    return ok[0];
  }

  /** When nothing is pickable: wait for the earliest rate-limit or bench to lapse, within the deadline. */
  async #waitForCapacity(deadline: number, eligible: (ep: Endpoint) => boolean): Promise<boolean> {
    const now = this.#now();
    const times = this.#eps
      .filter((ep) => ep.state !== "disabled" && ep.state !== "unprobed" && eligible(ep))
      .map((ep) => (ep.state === "benched" ? ep.benchedUntil : ep.rateLimitedUntil))
      .filter((t) => t > now);
    if (times.length === 0) return false;
    const at = Math.min(...times);
    if (at > deadline) return false;
    await this.#sleep(at - now);
    return true;
  }

  /**
   * Fail over until an endpoint answers. `tried` is per round: once every
   * eligible endpoint has failed, the round resets and the call waits for a
   * backoff to lapse. Gives up at the deadline or after 4 full rounds.
   */
  async #withFailover<T>(method: string, eligible: (ep: Endpoint) => boolean, fn: (ep: Endpoint) => Promise<T>): Promise<T> {
    const attempts: { endpoint: string; cls: FailureClass; message: string }[] = [];
    const deadline = this.#now() + this.#deadlineMs;
    let tried = new Set<Endpoint>();
    let rounds = 0;
    for (;;) {
      const ep = await this.#pick(method, tried, eligible);
      if (!ep) {
        if (tried.size > 0) {
          rounds++;
          tried = new Set();
          if (rounds >= 4) throw new AllEndpointsFailed(method, attempts, "every endpoint failed 4 rounds");
          const pause = Math.min(500 * 2 ** (rounds - 1), deadline - this.#now());
          if (pause <= 0) throw new AllEndpointsFailed(method, attempts, "no endpoint left before the deadline");
          await this.#sleep(pause);
          continue;
        }
        if (this.#now() >= deadline || !(await this.#waitForCapacity(deadline, eligible)))
          throw new AllEndpointsFailed(method, attempts, attempts.length ? "no endpoint left before the deadline" : "no endpoint can serve this call");
        continue;
      }
      try {
        return await fn(ep);
      } catch (e) {
        if (e instanceof RangeHalved) continue;
        if (!(e instanceof EndpointFailure)) throw e;
        attempts.push({ endpoint: e.endpoint, cls: e.cls, message: e.message });
        this.stats.failovers++;
        tried.add(ep);
        this.#log.debug("rpc failover", { method, endpoint: ep.label, cls: e.cls });
      }
    }
  }

  // ───────────────────────────── public calls

  #allow(method: string): void {
    if (!READ_METHODS.has(method)) throw new MethodNotAllowed(method);
  }

  async request<T = unknown>(method: string, params: unknown[] = []): Promise<T> {
    this.#allow(method);
    if (method === "eth_getLogs") throw new Error("use getLogs(): it windows the range");
    return (await this.#withFailover(method, () => true, (ep) => this.#once(ep, method, params))) as T;
  }

  async blockNumber(): Promise<number> {
    const n = parseQuantity(await this.request("eth_blockNumber"));
    if (n === null) throw new Error("eth_blockNumber returned a non-quantity");
    return n;
  }

  /**
   * JSON-RPC batch, chunked to each endpoint's measured batchMax. An empty or
   * short answer is a failure of that endpoint (R-RPC-3) and the chunk moves on.
   * An item that reverted comes back as { ok: false, revert }.
   */
  async batch(calls: { method: string; params: unknown[] }[]): Promise<BatchItem[]> {
    for (const c of calls) this.#allow(c.method);
    const out: BatchItem[] = new Array(calls.length);
    let i = 0;
    while (i < calls.length) {
      const start = i;
      const n = await this.#withFailover("batch", (ep) => ep.caps.batchMax >= 1, async (ep) => {
        const chunk = calls.slice(start, start + ep.caps.batchMax);
        const items = await this.#onceBatch(ep, chunk);
        items.forEach((it, k) => (out[start + k] = it));
        return chunk.length;
      });
      i += n;
    }
    return out;
  }

  async #onceBatch(ep: Endpoint, chunk: { method: string; params: unknown[] }[]): Promise<BatchItem[]> {
    const ids = chunk.map(() => this.#id++);
    const t0 = this.#now();
    try {
      const body = JSON.stringify(chunk.map((c, k) => ({ jsonrpc: "2.0", id: ids[k], method: c.method, params: c.params })));
      const res = await this.#post(ep, "batch", body);
      if (!Array.isArray(res)) {
        const err = (res as { error?: JsonRpcError } | null)?.error;
        if (err) throw this.#fromRpcError(ep, err);
        throw new EndpointFailure("bad-body", ep.label, "batch answer is not an array");
      }
      if (res.length < chunk.length) throw new EndpointFailure("empty-batch", ep.label, `asked ${chunk.length}, got ${res.length}`);
      const byId = new Map<unknown, { result?: unknown; error?: JsonRpcError }>();
      for (const r of res) if (r && typeof r === "object") byId.set((r as { id?: unknown }).id, r);
      const items: BatchItem[] = [];
      for (const id of ids) {
        const r = byId.get(id);
        if (!r) throw new EndpointFailure("empty-batch", ep.label, `batch answer missing id ${id}`);
        if (r.error) {
          const e = this.#fromRpcError(ep, r.error);
          if (e instanceof ExecutionRevert) items.push({ ok: false, revert: e });
          else throw e;
        } else if (!("result" in r)) throw new EndpointFailure("bad-body", ep.label, `batch item ${id}: no result`);
        else items.push({ ok: true, result: r.result });
      }
      ep.health.record("batch", true, this.#now() - t0, this.#now());
      return items;
    } catch (e) {
      if (e instanceof EndpointFailure) this.#onFailure(ep, "batch", e, t0, false);
      throw e;
    }
  }

  /**
   * eth_getLogs over [fromBlock, toBlock], windowed to each endpoint's range and
   * halved on refusal (R-RPC-4). Returns every log once, ordered by
   * (blockNumber, logIndex). Throws rather than return a partial range.
   */
  async getLogs(f: LogFilter): Promise<Log[]> {
    if (!Number.isSafeInteger(f.fromBlock) || !Number.isSafeInteger(f.toBlock) || f.fromBlock < 0 || f.toBlock < f.fromBlock)
      throw new Error(`bad log range ${f.fromBlock}..${f.toBlock}`);
    const topicCount = Array.isArray(f.topics?.[0]) ? (f.topics[0] as string[]).length : 1;
    const seen = new Set<string>();
    const out: Log[] = [];
    let cursor = f.fromBlock;
    let hint = Number.POSITIVE_INFINITY;
    let head: number | undefined;
    const eligible = (ep: Endpoint) => {
      if (ep.caps.logsMaxRange < 1 || ep.caps.logsMaxTopics < topicCount) return false;
      if (ep.caps.historyDepth === "full" || head === undefined) return true;
      return head - cursor <= ep.caps.historyDepth;
    };
    if (this.#eps.some((ep) => ep.caps.historyDepth !== "full")) head = await this.blockNumber();
    while (cursor <= f.toBlock) {
      const got = await this.#withFailover("eth_getLogs", eligible, async (ep) => {
        for (;;) {
          const w = Math.max(1, Math.min(ep.logsRange(this.#now()), hint, LOGS_RANGE_CEILING, f.toBlock - cursor + 1));
          const to = cursor + w - 1;
          const filter: Record<string, unknown> = { fromBlock: hex(cursor), toBlock: hex(to) };
          if (f.address !== undefined) filter["address"] = f.address;
          if (f.topics !== undefined) filter["topics"] = f.topics;
          this.stats.logWindows++;
          try {
            const r = await this.#once(ep, "eth_getLogs", [filter], { neutralIfRangeSuspect: w > 1 });
            if (!Array.isArray(r)) throw new EndpointFailure("bad-body", ep.label, "eth_getLogs result is not an array");
            for (const l of r as Log[]) {
              const b = parseQuantity(l?.blockNumber);
              if (b === null || b < cursor || b > to) throw new EndpointFailure("bad-body", ep.label, `log at block ${l?.blockNumber} outside window ${cursor}..${to}`);
            }
            return { logs: r as Log[], w };
          } catch (e) {
            if (e instanceof EndpointFailure && e.rangeSuspect && w > 1) {
              const half = Math.floor(w / 2);
              this.stats.logSplits++;
              hint = half;
              ep.learnedRange = { value: half, at: this.#now() };
              this.#log.debug("getLogs window halved", { endpoint: ep.label, from: w, to: half, cls: e.cls });
              // A rate-limit-coded refusal also backed the endpoint off; let another one take the half.
              if (this.#now() < ep.rateLimitedUntil) throw new RangeHalved();
              continue;
            }
            throw e;
          }
        }
      });
      for (const l of got.logs) {
        const k = `${l.blockHash}:${l.transactionHash}:${l.logIndex}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(l);
      }
      cursor += got.w;
      hint = Number.POSITIVE_INFINITY;
    }
    out.sort((a, b) => parseQuantity(a.blockNumber)! - parseQuantity(b.blockNumber)! || parseQuantity(a.logIndex)! - parseQuantity(b.logIndex)!);
    return out;
  }

  /**
   * Ask every active endpoint in preference order and return the first non-null
   * result: a receipt or a transaction "found on any endpoint" (R-SND-2), so one
   * lagging endpoint's null is not the answer. Returns null only if at least one
   * endpoint answered and none had it; throws if none answered at all. With
   * `requireAll`, null additionally needs EVERY active endpoint to have answered
   * (a negative that a decision rests on); otherwise it throws.
   */
  async findFirst<T = unknown>(method: string, params: unknown[], o: { requireAll?: boolean } = {}): Promise<T | null> {
    this.#allow(method);
    const attempts: { endpoint: string; cls: FailureClass; message: string }[] = [];
    let answered = 0;
    const now = this.#now();
    for (const ep of [...this.#eps].filter((e) => e.state === "active" && now >= e.rateLimitedUntil).sort((a, b) => a.priority - b.priority)) {
      try {
        const r = await this.#once(ep, method, params);
        answered++;
        if (r !== null && r !== undefined) return r as T;
      } catch (e) {
        if (!(e instanceof EndpointFailure)) throw e;
        attempts.push({ endpoint: e.endpoint, cls: e.cls, message: e.message });
      }
    }
    if (answered === 0) throw new AllEndpointsFailed(method, attempts, "no endpoint answered");
    if (o.requireAll && attempts.length > 0) throw new AllEndpointsFailed(method, attempts, "a negative needs every endpoint to answer");
    return null;
  }

  /** Endpoints a broadcast would go to now: configured canSend, active, chain verified. */
  sendEndpoints(): string[] {
    return this.#eps.filter((ep) => ep.config.canSend && ep.state === "active").map((ep) => ep.label);
  }

  /**
   * R-RPC-6: send one signed transaction to every active send endpoint in
   * parallel. `hash` is keccak(raw), computed by the caller; an endpoint that
   * acknowledges a different hash is a failure, not an acceptance (service/chain.mjs:62).
   * Returns one reply per endpoint tried; an empty array means none was eligible.
   */
  async broadcast(raw: string, hash: string): Promise<BroadcastReply[]> {
    const eps = this.#eps.filter((ep) => ep.config.canSend && ep.state === "active");
    return Promise.all(
      eps.map(async (ep): Promise<BroadcastReply> => {
        try {
          // A refusal ("nonce too low", "already known", "underpriced") is the node doing its job: not a health failure.
          const r = await this.#once(ep, SEND_METHOD, [raw], { neutralIfAnswer: true });
          if (typeof r === "string" && r.toLowerCase() === hash.toLowerCase()) return { endpoint: ep.label, kind: "accepted" };
          return { endpoint: ep.label, kind: "failed", cls: "hash-mismatch" };
        } catch (e) {
          if (e instanceof ExecutionRevert) return { endpoint: ep.label, kind: "refused", code: e.code };
          if (e instanceof EndpointFailure) {
            if (e.cls === "rpc-error" && e.rpcCode !== undefined) return { endpoint: ep.label, kind: "refused", code: e.rpcCode };
            return { endpoint: ep.label, kind: "failed", cls: e.cls };
          }
          throw e;
        }
      }),
    );
  }

  // ───────────────────────────── startup probe

  /**
   * Probe every endpoint (in parallel: they are different hosts). Throws if no
   * endpoint ends up active on the configured chain: the pool fails closed.
   */
  async start(): Promise<ProbeRecord[]> {
    this.probes = await Promise.all(this.#eps.map((ep) => this.#probe(ep)));
    for (const p of this.probes) this.#log.info("rpc probe", { ...p });
    if (!this.#eps.some((ep) => ep.state === "active"))
      throw new AllEndpointsFailed("start", [], `no endpoint is active on chain ${this.chainId}`);
    return this.probes;
  }

  async #probe(ep: Endpoint): Promise<ProbeRecord> {
    const t0 = this.#now();
    const calls0 = ep.calls;
    const notes: string[] = [];
    let chainId: number | null = null;
    let head: number | null = null;
    const caps: Capabilities = { logsMaxRange: 0, logsMaxTopics: 0, historyDepth: 0, batchMax: 0, canSend: ep.config.canSend };
    const incomplete: string[] = [];
    ep.incomplete = incomplete;
    const tag = (e: EndpointFailure) => `${e.cls}${e.rpcCode !== undefined ? ` ${e.rpcCode}` : ""}${e.httpStatus ? ` HTTP ${e.httpStatus}` : ""}`;
    /**
     * One rung of a ladder. "refused" means the endpoint answered that this size is too big, and
     * the ladder descends. A transient failure (429, 5xx, timeout, ...) measured nothing about size:
     * the rung is retried after a pause, and after PROBE_TRIES the ladder stops as "inconclusive".
     * Measured 2026-10-05: rpc.mainnet.arc.io answered HTTP 429 to every getLogs rung; reading
     * that as "refused" recorded a range of 0 for the endpoint with the widest real range.
     */
    const rung = async (fn: () => Promise<unknown>, refused: (f: EndpointFailure) => boolean): Promise<"ok" | "refused" | "inconclusive"> => {
      for (let attempt = 1; ; attempt++) {
        try {
          await fn();
          return "ok";
        } catch (e) {
          if (e instanceof ExecutionRevert) {
            notes.push("revert");
            return "refused";
          }
          if (!(e instanceof EndpointFailure)) throw e;
          // For a JSON-RPC error the endpoint's text is kept for a human reading the probe record
          // (2026-10-05b recorded "-32012" three times with no way to tell what it meant). Nothing branches on it.
          notes.push(e.cls === "rpc-error" ? `${tag(e)}: ${e.message.slice(e.message.indexOf(": ") + 2).slice(0, 100)}` : tag(e));
          if (refused(e)) return "refused";
          if (attempt >= PROBE_TRIES) return "inconclusive";
          await this.#sleep(PROBE_RETRY_MS * attempt);
        }
      }
    };
    const transient = (f: EndpointFailure) => TRANSIENT_CLASSES.has(f.cls);
    const record = (outcome: ProbeRecord["outcome"]): ProbeRecord => ({
      endpoint: ep.label,
      measuredAt: new Date(this.#now()).toISOString(),
      chainId,
      head,
      caps: { ...ep.caps },
      calls: ep.calls - calls0,
      ms: this.#now() - t0,
      outcome,
      incomplete: [...ep.incomplete],
      notes,
    });
    try {
      chainId = parseQuantity(await this.#once(ep, "eth_chainId", []));
      if (chainId !== this.chainId) {
        this.#disable(ep, `chain-mismatch: eth_chainId ${chainId} ≠ ${this.chainId}`);
        return record("disabled");
      }
      head = parseQuantity(await this.#once(ep, "eth_blockNumber", []));
      if (head === null) throw new EndpointFailure("bad-body", ep.label, "eth_blockNumber not a quantity");
    } catch (e) {
      if (!(e instanceof EndpointFailure)) throw e;
      notes.push(`${tag(e)} on identity`);
      incomplete.push("identity");
      this.#bench(ep, "probe failed before chain id was established");
      return record("benched");
    }
    const top = Math.max(1, head - 5);
    const logs = (from: number, to: number, topics?: string[]) =>
      this.#once(ep, "eth_getLogs", [{ address: PROBE_ADDRESS, fromBlock: hex(from), toBlock: hex(to), ...(topics ? { topics: [topics] } : {}) }], { neutralIfRangeSuspect: true });

    ladder: for (const w of RANGE_LADDER.filter(w => w <= (ep.config.logsMaxRange ?? Number.POSITIVE_INFINITY))) {
      switch (await rung(() => logs(Math.max(0, top - w + 1), top), (f) => f.rangeSuspect)) {
        case "ok":
          caps.logsMaxRange = Math.min(w, ep.config.logsMaxRange ?? w);
          break ladder;
        case "inconclusive":
          incomplete.push(`logsMaxRange (at ${w})`);
          break ladder;
      }
    }
    if (caps.logsMaxRange > 0) {
      topics: for (const k of TOPICS_LADDER) {
        const topics = Array.from({ length: k }, (_, i) => "0x" + (i + 1).toString(16).padStart(64, "0"));
        switch (await rung(() => logs(top, top, topics), (f) => f.rangeSuspect)) {
          case "ok":
            caps.logsMaxTopics = k;
            break topics;
          case "inconclusive":
            incomplete.push(`logsMaxTopics (at ${k})`);
            break topics;
        }
      }
      const full = await rung(() => logs(1, 1), (f) => !transient(f));
      if (full === "ok") caps.historyDepth = "full";
      else if (full === "inconclusive") incomplete.push("historyDepth");
      else
        for (const d of DEPTH_LADDER) {
          if (d >= head) break;
          const r = await rung(() => logs(head! - d, head! - d), (f) => !transient(f));
          if (r === "ok") caps.historyDepth = d;
          else {
            if (r === "inconclusive") incomplete.push(`historyDepth (at ${d})`);
            break;
          }
        }
    }
    batch: for (const n of BATCH_LADDER) {
      const r = await rung(
        async () => {
          const items = await this.#onceBatch(ep, Array.from({ length: n }, () => ({ method: "eth_chainId", params: [] })));
          if (items.some((it) => !it.ok || parseQuantity(it.result) !== this.chainId))
            throw new EndpointFailure("chain-mismatch", ep.label, "batch eth_chainId disagrees");
        },
        // An oversized batch comes back as 4xx, 5xx, -32600 or a short array depending on the vendor;
        // only rate limits and lost connections are retried.
        (f) => !RATE_LIMIT_CLASSES.has(f.cls) && f.cls !== "timeout" && f.cls !== "network",
      );
      if (r === "ok") {
        caps.batchMax = Math.min(n, ep.config.batchMax ?? n);
        break batch;
      }
      if (r === "inconclusive") {
        incomplete.push(`batchMax (at ${n})`);
        break batch;
      }
    }
    ep.incomplete = incomplete;
    ep.caps = caps;
    ep.measured = { ...caps };
    ep.learnedRange = undefined;
    ep.health.reset();
    // The ladder's own refusals (thirdweb answers a too-wide range with the rate-limit code) set a
    // backoff that measured nothing about load; clear it.
    ep.rateLimitedUntil = 0;
    ep.state = "active";
    return record("active");
  }

  /**
   * Re-run the probe on endpoints whose last probe left caps unmeasured or that
   * never established their chain id. GK-5's supervisor calls this on a timer.
   */
  async reprobeIncomplete(): Promise<ProbeRecord[]> {
    const due = this.#eps.filter((ep) => ep.state !== "disabled" && (ep.incomplete.length > 0 || ep.measured === undefined));
    const recs = await Promise.all(due.map((ep) => this.#probe(ep)));
    for (const r of recs) {
      const i = this.probes.findIndex((p) => p.endpoint === r.endpoint);
      if (i >= 0) this.probes[i] = r;
      else this.probes.push(r);
      this.#log.info("rpc probe", { ...r });
    }
    return recs;
  }

  // ───────────────────────────── introspection (for /status in GK-5)

  snapshot() {
    const now = this.#now();
    return this.#eps.map((ep) => ({
      endpoint: ep.label,
      state: ep.state,
      disabledReason: ep.disabledReason,
      caps: { ...ep.caps, logsMaxRangeNow: ep.logsRange(now) },
      benchedForMs: ep.state === "benched" ? Math.max(0, ep.benchedUntil - now) : 0,
      rateLimitedForMs: Math.max(0, ep.rateLimitedUntil - now),
      calls: ep.calls,
      health: ep.health.view(now),
      byMethod: Object.fromEntries(ep.health.methods().map((m) => [m, ep.health.view(now, m)])),
    }));
  }
}
