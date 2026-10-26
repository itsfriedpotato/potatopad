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
 *
 * AUDIT STEP 3b (2026-10-06), phase 3:
 *  - D-1: findFirst orders endpoints by health like every other call; a weak endpoint
 *    (< 80 % on the method) is asked for a positive answer only when no healthy one
 *    answered, plus one recovery probe per WEAK_PROBE_MS. `requireAll` still asks all.
 *  - D-2: broadcast resolves on the first acceptance; the other replies are logged
 *    when they arrive.
 *  - D-3: deterministic answers (-32601, -32602/-32600 off getLogs, a data-less -32000
 *    from an execution method) never count against health and never start another
 *    round: the call throws DeterministicRpcError at once. -32601 is remembered per
 *    endpoint and method until the next probe.
 *  - D-4: each endpoint's head is tracked (probe and every eth_blockNumber it answers);
 *    a getLogs window never extends past the serving endpoint's head.
 *  - D-6, D-12: reprobeIncomplete() is single-flight (the crank runs it on a timer);
 *    a benched endpoint's re-admission is single-flight.
 *  - D-7: health questions are O(1) (health.ts).
 *  - D-14 / B-L3: the deadline is configurable and a hard cap: no single attempt
 *    outlives it (one blackholed call used to take 63.5 s against a 60 s deadline).
 *  - Hangs: HANG_BENCH_AFTER consecutive timeouts bench the endpoint at once.
 *  - L2: with nothing active, a benched endpoint is re-tried every READMIT_EARLY_MS,
 *    and onRecovered() listeners (the crank's loops) are told when calls succeed again.
 *  - Provider limits are measured at start and configurable (KEEPER_RPC_CAPS): getLogs
 *    range, topic0 and address list sizes, batch size, eth_simulateV1 support and the
 *    `finalized` tag. A getLogs range or size error (or a timeout) on a window wider
 *    than one block halves it, and the working size is remembered per endpoint
 *    (LEARNED_TTL_MS). Oversized topic0 or address lists are split.
 */
import type { EndpointConfig } from "../config/index.ts";
import { nullLogger, safeUrl } from "../log/index.ts";
import type { Logger } from "../log/index.ts";
import {
  AllEndpointsFailed,
  DeterministicRpcError,
  EndpointFailure,
  ExecutionRevert,
  MethodNotAllowed,
  RATE_LIMIT_CLASSES,
  deterministicKind,
  isExecutionAnswer,
  pinnedBlock,
} from "./errors.ts";
import type { DeterministicKind, FailureClass, JsonRpcError } from "./errors.ts";
import { simulateV1Params } from "./simulate.ts";
import { Health, BENCH_MS, HANG_BENCH_AFTER, MIN_SAMPLES } from "./health.ts";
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
  // `known`: the node answered that it already holds this transaction (A-2): it is out.
  | { endpoint: string; kind: "accepted"; known?: true }
  // A definitive refusal: the node evaluated the transaction and will not hold it. `nonceLow`: the
  // nonce is already consumed, by this transaction or another; the sender checks which (A-2).
  | { endpoint: string; kind: "refused"; code: number; nonceLow?: true }
  // Timeout, 5xx, 429, network, bad body, a server-side error (-32603 and every code not listed
  // below), or a hash that is not keccak(raw): it MAY have been accepted (D-8).
  | { endpoint: string; kind: "failed"; cls: FailureClass | "hash-mismatch" };

/**
 * Codes with which a node REFUSES a transaction it evaluated: geth/reth/erigon txpool errors
 * (-32000), "transaction rejected" (-32003), parity/nethermind (-32010), malformed raw (-32602).
 * Any other code, -32603 (internal error) first among them, is a server failing, which a gateway
 * returns after it may already have forwarded the transaction (D-8): it never frees the nonce.
 */
export const SEND_REFUSAL_CODES: ReadonlySet<number> = new Set([-32000, -32003, -32010, -32602]);
/**
 * THE ONE PLACE ERROR TEXT IS READ, and only in the direction that keeps a transaction "may be
 * out" (A-2): a node that already holds our exact bytes says so only in text, under the same
 * -32000 code as a real refusal. Misreading a refusal as "known" leaves the row pending, never
 * frees its nonce; the reverse misread is the double send.
 */
const KNOWN_TX = /already known|known transaction|alreadyknown|already[ _-]?exists|already imported|already in (the )?(tx|mem)?pool/i;
const NONCE_LOW = /nonce too low|nonce is too low|oldnonce|old nonce|nonce has already been used/i;

/** Classify one endpoint's error answer to eth_sendRawTransaction. */
export function sendReply(endpoint: string, e: unknown): BroadcastReply | undefined {
  if (e instanceof ExecutionRevert) return { endpoint, kind: "refused", code: e.code };
  if (!(e instanceof EndpointFailure)) return undefined;
  if (e.cls !== "rpc-error" || e.rpcCode === undefined) return { endpoint, kind: "failed", cls: e.cls };
  const text = e.rpcMessage ?? "";
  if (KNOWN_TX.test(text)) return { endpoint, kind: "accepted", known: true };
  if (!SEND_REFUSAL_CODES.has(e.rpcCode)) return { endpoint, kind: "failed", cls: e.cls };
  return NONCE_LOW.test(text) ? { endpoint, kind: "refused", code: e.rpcCode, nonceLow: true } : { endpoint, kind: "refused", code: e.rpcCode };
}

/** Upper bound on any window, whatever an endpoint accepts (largest measured Arc limit). */
export const LOGS_RANGE_CEILING = 10_000;
export const LEARNED_TTL_MS = 10 * 60_000;
/** D-1: a weak endpoint is still probed by findFirst at most once per this interval per method. */
export const WEAK_PROBE_MS = 10_000;
/** L2: with no active endpoint, a benched one is re-tried this often (single-flight) instead of waiting out BENCH_MS. */
export const READMIT_EARLY_MS = 2_000;
/** D-3: while eth_simulateV1 is unsupported everywhere, each endpoint is re-asked at most this often (recheckSimulate). */
export const SIMULATE_RECHECK_MS = 3_000;
/**
 * Day-one D1 item 9: an endpoint that is fully measured but permanently answers -32601 to a method (e.g. a
 * fallback that does not serve eth_simulateV1) kept `unsupported` non-empty, so the per-minute reprobe timer
 * re-ran the WHOLE probe ladder on it every 60 s forever — a re-probe storm. Re-detect a newly-enabled method
 * at most this often instead; eth_simulateV1 is still re-checked quickly and cheaply by recheckSimulate.
 */
export const REPROBE_UNSUPPORTED_MS = 10 * 60_000;

/** Probe ladders, largest first; the first rung that answers is the measurement. */
export const RANGE_LADDER = [10_000, 5_000, 2_000, 1_000, 500, 100, 10, 1];
export const TOPICS_LADDER = [32, 16, 10, 4, 1];
export const BATCH_LADDER = [50, 10, 3, 1];
export const ADDRESS_LADDER = [100, 32, 10, 1];
export const DEPTH_LADDER = [1_000, 10_000, 100_000, 1_000_000];
/** An address that emits no logs, so a probe measures block range, not result size. */
export const PROBE_ADDRESS = "0x0000000000000000000000000000000000000001";
export const PROBE_TRIES = 3;
export const PROBE_RETRY_MS = 1_500;
/** RA-K-4: an endpoint's head is re-read for a "behind" verdict (R2-K-7) at most once per this window, one read at a time. */
export const HEAD_REFRESH_MIN_MS = 1_000;
const TRANSIENT_CLASSES: ReadonlySet<FailureClass> = new Set(["http-429", "rate-limit", "http-5xx", "timeout", "network", "bad-body", "empty-batch"]);

export interface Capabilities {
  logsMaxRange: number; // 0: cannot serve eth_getLogs
  logsMaxTopics: number;
  /** Largest address list one eth_getLogs filter may carry (measured; config can lower). */
  logsMaxAddresses: number;
  /** Deepest block distance at which a 1-block getLogs answered; "full" if block 1 did. */
  historyDepth: number | "full";
  batchMax: number; // 0: no batch support
  canSend: boolean; // configured; not measurable without sending
  /** eth_simulateV1 (P9 preflight needs it): measured at probe; "unknown" when the probe could not tell. */
  simulate: "supported" | "unsupported" | "unknown";
  /** Does the endpoint serve the `finalized` block tag? null: not measured. */
  finalized: boolean | null;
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
  /** The working getLogs window: halved on a range/size error, remembered for LEARNED_TTL_MS. */
  learnedRange: { value: number; at: number } | undefined;
  state: EndpointState = "unprobed";
  benchedUntil = 0;
  rateLimitedUntil = 0;
  disabledReason: string | undefined;
  incomplete: string[] = [];
  readonly health = new Health();
  calls = 0;
  /** D-4: the highest head this endpoint reported (probe and eth_blockNumber answers). */
  head = 0;
  /** D-3: methods this endpoint answered -32601 to; cleared by the next probe. */
  readonly unsupported = new Set<string>();
  /** D-12: one re-admission at a time. */
  readmitting: Promise<boolean> | undefined;
  lastReadmitAt = 0;
  /** D-1: when findFirst last asked this (weak) endpoint, per method. */
  readonly weakProbeAt = new Map<string, number>();
  simulateCheckedAt = 0;
  /** Day-one D1 item 9: when the full probe ladder last ran on this endpoint (to rate-limit unsupported re-probes). */
  lastFullProbeAt = 0;
  /** RA-K-4: the R2-K-7 head refresh in flight (shared by concurrent calls) and when the last one started. */
  headRefresh: Promise<void> | undefined;
  headRefreshAt = Number.NEGATIVE_INFINITY;
  constructor(c: EndpointConfig, label: string) {
    this.url = c.url;
    this.label = label;
    this.priority = c.priority;
    this.config = c;
    this.caps = { logsMaxRange: 0, logsMaxTopics: 0, logsMaxAddresses: 0, historyDepth: 0, batchMax: 0, canSend: c.canSend, simulate: "unknown", finalized: null };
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
  /** Total time one call may spend failing over before AllEndpointsFailed. A hard cap (D-14): no attempt outlives it. */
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


type Attempt = { endpoint: string; cls: FailureClass; message: string };
interface OnceOptions {
  /** This failure is the caller's (a getLogs window too wide, a send refusal): not the endpoint's health. */
  neutral?: (e: EndpointFailure) => boolean;
  /** Per-attempt timeout (the remaining deadline caps it). */
  timeoutMs?: number;
}

/** A getLogs window wider than one block failed for a reason that may mean "too wide or too large": halve it. */
const sizeSuspect = (e: EndpointFailure) => e.rangeSuspect || e.cls === "timeout" || e.cls === "rpc-error";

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
  /** L2: a call failed on every endpoint and none has succeeded since. */
  #down = false;
  readonly #recovered = new Set<() => void>();
  #reprobing: Promise<ProbeRecord[]> | undefined;

  constructor(o: PoolOptions) {
    if (o.endpoints.length === 0) throw new Error("RpcPool needs at least one endpoint");
    this.chainId = o.chainId;
    // Label by host, plus the priority when two endpoints share one: a path may hold an API key.
    const hosts = o.endpoints.map((e) => safeUrl(e.url));
    this.#eps = o.endpoints.map((c, i) => new Endpoint(c, hosts.indexOf(hosts[i]!) === i ? hosts[i]! : `${hosts[i]}#${c.priority}`));
    this.#transport = o.transport ?? fetchTransport;
    this.#timeoutMs = o.timeoutMs ?? 15_000;
    this.#deadlineMs = o.deadlineMs ?? 60_000;
    if (this.#deadlineMs < this.#timeoutMs) throw new Error(`rpc deadline ${this.#deadlineMs} ms is below the per-call timeout ${this.#timeoutMs} ms`);
    this.#now = o.now ?? Date.now;
    this.#sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.#random = o.random ?? Math.random;
    this.#log = o.logger ?? nullLogger;
  }

  /** The configured hard cap on one call, failover included (B-L3: the lease TTL must be at least twice this). */
  get deadlineMs(): number {
    return this.#deadlineMs;
  }

  /** L2: `fn` runs whenever calls succeed again after a call failed on every endpoint. Returns an unsubscribe. */
  onRecovered(fn: () => void): () => void {
    this.#recovered.add(fn);
    return () => this.#recovered.delete(fn);
  }

  #up(): void {
    if (!this.#down) return;
    this.#down = false;
    this.#log.info("rpc recovered: calls succeed again");
    for (const fn of this.#recovered) {
      try { fn(); } catch { /* a listener never breaks a call */ }
    }
  }

  #fail(e: AllEndpointsFailed): AllEndpointsFailed {
    if (!(e instanceof DeterministicRpcError)) this.#down = true;
    return e;
  }

  // ───────────────────────────── single request on one endpoint

  async #post(ep: Endpoint, method: string, body: string, timeoutMs = this.#timeoutMs): Promise<unknown> {
    ep.calls++;
    this.stats.requests++;
    try {
      const r = await this.#transport(ep.url, body, timeoutMs);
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

  /**
   * KEEP-35: the probe's eth_simulateV1 is the production request (same fields, explicit number and time). It is a
   * no-op call, so its time only has to follow the head: wall clock + 60 s, with no extra header read that could
   * itself fail and be mistaken for the method's support.
   */
  #probeSimulation(head: number): unknown[] {
    return simulateV1Params({ from: PROBE_ADDRESS, to: PROBE_ADDRESS, data: "0x", gas: 100_000n }, head, BigInt(Math.floor(this.#now() / 1000) + 60));
  }

  #fromRpcError(ep: Endpoint, err: JsonRpcError, pinned?: number): Error {
    if (isExecutionAnswer(err)) return new ExecutionRevert(ep.label, err.code, String(err.message ?? ""), err.data as string | undefined);
    const cls: FailureClass = err.code === -32005 ? "rate-limit" : "rpc-error";
    const text = String(err.message ?? "").slice(0, 160);
    // KEEP-34: structural, no text read: pinned above this endpoint's known head means it may lag ("header not found").
    const behind = pinned !== undefined && ep.head > 0 && pinned > ep.head;
    return new EndpointFailure(cls, ep.label, `${err.code} ${text}`, { rpcCode: err.code, rpcMessage: text, behind });
  }

  /**
   * R2-K-7: one eth_blockNumber on `ep` to refresh its recorded head; a failure leaves it as it was (still "behind").
   * RA-K-4: single-flight per endpoint (concurrent calls share the read) and at most one per HEAD_REFRESH_MIN_MS; a
   * throttled call keeps the head it has (the verdict then rests on a head at most that old).
   */
  #refreshHead(ep: Endpoint, timeoutMs?: number): Promise<void> {
    if (ep.headRefresh) return ep.headRefresh;
    if (this.#now() - ep.headRefreshAt < HEAD_REFRESH_MIN_MS) return Promise.resolve();
    ep.headRefreshAt = this.#now();
    const read = (async () => {
      try {
        const msg = (await this.#post(ep, "eth_blockNumber", JSON.stringify({ jsonrpc: "2.0", id: this.#id++, method: "eth_blockNumber", params: [] }), timeoutMs)) as { result?: unknown } | null;
        const n = msg && typeof msg === "object" ? parseQuantity(msg.result) : null;
        if (n !== null && n > ep.head) ep.head = n;
      } catch { /* unknown: the error stays classified behind, which fails over */ }
    })();
    ep.headRefresh = read;
    void read.finally(() => { if (ep.headRefresh === read) ep.headRefresh = undefined; });
    return read;
  }

  /** The endpoint answered (a result, a revert or a deterministic error): its hang streak ends. */
  #answered(ep: Endpoint, method: string, t0: number): void {
    ep.health.hangs = 0;
    ep.health.record(method, true, this.#now() - t0, this.#now());
  }

  /** One call on one endpoint. Records health; applies rate-limit backoff. */
  async #once(ep: Endpoint, method: string, params: unknown[], opts: OnceOptions = {}): Promise<unknown> {
    const id = this.#id++;
    const t0 = this.#now();
    try {
      const msg = (await this.#post(ep, method, JSON.stringify({ jsonrpc: "2.0", id, method, params }), opts.timeoutMs)) as {
        id?: unknown;
        result?: unknown;
        error?: JsonRpcError;
      };
      if (msg === null || typeof msg !== "object" || Array.isArray(msg)) throw new EndpointFailure("bad-body", ep.label, "not a JSON-RPC object");
      if (msg.error) {
        const pinned = pinnedBlock(method, params);
        // R2-K-7: "behind" must rest on a fresh head. A recorded head only moves on this endpoint's own eth_blockNumber,
        // so it can be stale while the node has the block: read it once before a data-less error is called behind.
        // RA-K-4: never on a rate-limit answer (-32005): that endpoint gets no extra request.
        if (pinned !== undefined && !isExecutionAnswer(msg.error) && msg.error.code !== -32005 && ep.head > 0 && pinned > ep.head) await this.#refreshHead(ep, opts.timeoutMs);
        throw this.#fromRpcError(ep, msg.error, pinned);
      }
      if (msg.id !== id) throw new EndpointFailure("bad-body", ep.label, `id mismatch: sent ${id}, got ${JSON.stringify(msg.id)}`);
      if (!("result" in msg)) throw new EndpointFailure("bad-body", ep.label, "no result and no error");
      this.#answered(ep, method, t0);
      if (method === "eth_blockNumber") {
        const n = parseQuantity(msg.result);
        if (n !== null && n > ep.head) ep.head = n;
      }
      return msg.result;
    } catch (e) {
      if (e instanceof ExecutionRevert) {
        // The endpoint did its job: an answer is a success for health.
        this.#answered(ep, method, t0);
        throw e;
      }
      if (e instanceof EndpointFailure) {
        const det = deterministicKind(method, e);
        if (det !== undefined) {
          // D-3: the call's fault, identical on every honest endpoint. An answer, not a health failure.
          ep.health.hangs = 0;
          if (det === "unsupported") ep.unsupported.add(method);
        } else this.#onFailure(ep, method, e, t0, opts.neutral?.(e) === true);
      }
      throw e;
    }
  }

  #onFailure(ep: Endpoint, method: string, f: EndpointFailure, t0: number, neutral: boolean): void {
    const now = this.#now();
    if (RATE_LIMIT_CLASSES.has(f.cls)) ep.rateLimitedUntil = now + 1_000 + Math.floor(this.#random() * 1_000);
    if (neutral) return;
    ep.health.record(method, false, now - t0, now);
    if (f.cls === "timeout") ep.health.hangs++;
    else if (f.cls !== "network") ep.health.hangs = 0;
    if (ep.state !== "active") return;
    if (ep.health.hangs >= HANG_BENCH_AFTER) this.#bench(ep, `${ep.health.hangs} consecutive timeouts`);
    else if (ep.health.shouldBench(now)) this.#bench(ep, `success ${(ep.health.rate(now).successRate * 100).toFixed(0)}% over ${MIN_SAMPLES}+ calls`);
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
  async #assertChain(ep: Endpoint, timeoutMs = this.#timeoutMs): Promise<boolean> {
    const got = parseQuantity(await this.#once(ep, "eth_chainId", [], { timeoutMs }));
    if (got === this.chainId) return true;
    this.#disable(ep, `chain-mismatch: eth_chainId ${got} ≠ ${this.chainId}`);
    return false;
  }

  /** A benched endpoint whose time is up must pass eth_chainId again before it is used. D-12: single-flight. */
  #readmit(ep: Endpoint, timeoutMs = this.#timeoutMs): Promise<boolean> {
    ep.readmitting ??= this.#doReadmit(ep, timeoutMs).finally(() => { ep.readmitting = undefined; });
    return ep.readmitting;
  }

  async #doReadmit(ep: Endpoint, timeoutMs: number): Promise<boolean> {
    ep.lastReadmitAt = this.#now();
    try {
      ep.health.reset();
      if (!(await this.#assertChain(ep, timeoutMs))) return false;
      ep.state = "active";
      this.#log.info("rpc endpoint re-admitted", { endpoint: ep.label });
      return true;
    } catch {
      this.#bench(ep, "re-probe failed");
      return false;
    }
  }

  // ───────────────────────────── picking

  /** D-1: < 80 % success on this method over MIN_SAMPLES+ calls. O(1) (D-7). */
  #weak(ep: Endpoint, method: string, now: number): boolean {
    const v = ep.health.rate(now, method);
    return v.samples >= MIN_SAMPLES && v.successRate < 0.8;
  }

  #serves(ep: Endpoint, method: string): boolean {
    return !ep.unsupported.has(method);
  }

  async #pick(method: string, tried: Set<Endpoint>, eligible: (ep: Endpoint) => boolean, deadline = Number.POSITIVE_INFINITY): Promise<Endpoint | undefined> {
    let now = this.#now();
    // Review round 1 (R5): a re-admission is part of this call, so it is bounded by the call's deadline. One lapsed
    // endpoint is re-admitted inline (at most half the time left); any others are re-admitted in the background, so a
    // call never spends its deadline re-probing blackholed endpoints while a healthy one is active.
    let inline = false;
    for (const ep of this.#eps)
      if (ep.state === "benched" && now >= ep.benchedUntil && !tried.has(ep) && eligible(ep)) {
        if (inline) { setImmediate(() => void this.#readmit(ep)); continue; }
        inline = true;
        await this.#readmit(ep, Math.max(1, Math.min(this.#timeoutMs, Math.floor((deadline - this.#now()) / 2))));
      }
    // L2: nothing active can serve this call at all. Rather than wait out a 60 s bench, re-try the
    // earliest-benched endpoint every READMIT_EARLY_MS (single-flight), so a heal is seen within seconds.
    if (!this.#eps.some((ep) => ep.state === "active" && eligible(ep) && this.#serves(ep, method)))
      for (const ep of this.#eps)
        if (ep.state === "benched" && !tried.has(ep) && eligible(ep) && now - ep.lastReadmitAt >= READMIT_EARLY_MS) {
          await this.#readmit(ep, Math.max(1, Math.min(this.#timeoutMs, deadline - this.#now())));
          break;
        }
    now = this.#now();
    const ok = this.#eps.filter((ep) => ep.state === "active" && !tried.has(ep) && now >= ep.rateLimitedUntil && eligible(ep) && this.#serves(ep, method));
    const weak = new Map(ok.map((ep) => [ep, this.#weak(ep, method, now) ? 1 : 0]));
    ok.sort((a, b) =>
      method === "eth_getLogs"
        ? b.logsRange(now) - a.logsRange(now) || weak.get(a)! - weak.get(b)! || a.priority - b.priority
        : weak.get(a)! - weak.get(b)! || a.priority - b.priority,
    );
    return ok[0];
  }

  /** When nothing is pickable: wait for the earliest rate-limit or bench to lapse, within the deadline. */
  async #waitForCapacity(deadline: number, eligible: (ep: Endpoint) => boolean): Promise<boolean> {
    const now = this.#now();
    const nothingActive = !this.#eps.some((ep) => ep.state === "active" && eligible(ep));
    const times = this.#eps
      .filter((ep) => ep.state !== "disabled" && ep.state !== "unprobed" && eligible(ep))
      .map((ep) => (ep.state === "benched" ? (nothingActive ? Math.min(ep.benchedUntil, ep.lastReadmitAt + READMIT_EARLY_MS) : ep.benchedUntil) : ep.rateLimitedUntil))
      .filter((t) => t > now);
    if (times.length === 0) return false;
    const at = Math.min(...times);
    if (at > deadline) return false;
    await this.#sleep(at - now);
    return true;
  }

  /** D-3: every non-disabled endpoint said -32601 to this method: fail at once, without a call. */
  #unsupportedEverywhere(method: string): boolean {
    const live = this.#eps.filter((ep) => ep.state !== "disabled" && ep.state !== "unprobed");
    return live.length > 0 && live.every((ep) => ep.unsupported.has(method));
  }

  /**
   * Fail over until an endpoint answers. `tried` is per round: once every
   * eligible endpoint has failed, the round resets and the call waits for a
   * backoff to lapse. Gives up at the deadline or after 4 full rounds. A round in
   * which every failure was deterministic (D-3) ends the call at once.
   */
  async #withFailover<T>(method: string, eligible: (ep: Endpoint) => boolean, fn: (ep: Endpoint, timeoutMs: number) => Promise<T>): Promise<T> {
    if (method !== "batch" && method !== "eth_getLogs" && this.#unsupportedEverywhere(method))
      throw new DeterministicRpcError(method, "unsupported", -32601, []);
    const attempts: Attempt[] = [];
    const deadline = this.#now() + this.#deadlineMs;
    let tried = new Set<Endpoint>();
    let rounds = 0;
    let deterministic: { kind: DeterministicKind; code: number } | undefined;
    let transient = false;
    for (;;) {
      const ep = await this.#pick(method, tried, eligible, deadline);
      if (!ep) {
        if (tried.size > 0) {
          if (deterministic && !transient) throw new DeterministicRpcError(method, deterministic.kind, deterministic.code, attempts);
          rounds++;
          tried = new Set();
          transient = false;
          if (rounds >= 4) throw this.#fail(new AllEndpointsFailed(method, attempts, "every endpoint failed 4 rounds"));
          const pause = Math.min(500 * 2 ** (rounds - 1), deadline - this.#now());
          if (pause <= 0) throw this.#fail(new AllEndpointsFailed(method, attempts, "no endpoint left before the deadline"));
          await this.#sleep(pause);
          continue;
        }
        if (deterministic) throw new DeterministicRpcError(method, deterministic.kind, deterministic.code, attempts);
        if (this.#now() >= deadline || !(await this.#waitForCapacity(deadline, eligible)))
          throw this.#fail(new AllEndpointsFailed(method, attempts, attempts.length ? "no endpoint left before the deadline" : "no endpoint can serve this call"));
        continue;
      }
      const left = deadline - this.#now();
      if (left <= 0) throw this.#fail(new AllEndpointsFailed(method, attempts, "no endpoint left before the deadline"));
      try {
        const r = await fn(ep, Math.max(1, Math.min(this.#timeoutMs, left)));
        this.#up();
        return r;
      } catch (e) {
        if (e instanceof RangeHalved) continue;
        if (e instanceof ExecutionRevert) this.#up();
        if (!(e instanceof EndpointFailure)) throw e;
        attempts.push({ endpoint: e.endpoint, cls: e.cls, message: e.message });
        this.stats.failovers++;
        tried.add(ep);
        const det = deterministicKind(method, e);
        if (det !== undefined) deterministic ??= { kind: det, code: e.rpcCode! };
        else transient = true;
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
    return (await this.#withFailover(method, () => true, (ep, timeoutMs) => this.#once(ep, method, params, { timeoutMs }))) as T;
  }

  async blockNumber(): Promise<number> {
    const n = parseQuantity(await this.request("eth_blockNumber"));
    if (n === null) throw new Error("eth_blockNumber returned a non-quantity");
    return n;
  }

  /** D-4 / A-3: the highest head any endpoint has reported. */
  headHighWater(): number {
    return Math.max(0, ...this.#eps.map((ep) => ep.head));
  }

  /**
   * D-3: can any live endpoint serve `method`? False only when every live endpoint answered -32601
   * (at probe or since), or, for eth_simulateV1, the probe measured it unsupported everywhere.
   */
  supports(method: string): boolean {
    const live = this.#eps.filter((ep) => ep.state !== "disabled" && ep.state !== "unprobed");
    if (live.length === 0) return false;
    return live.some((ep) => !ep.unsupported.has(method) && !(method === "eth_simulateV1" && ep.caps.simulate === "unsupported"));
  }

  /**
   * D-3: re-ask endpoints that answered -32601 to eth_simulateV1, each at most once per SIMULATE_RECHECK_MS,
   * with the probe's one-call simulation. One that answers serves it again at once. The crank calls this on
   * every P9 pass while P9 is stopped for the method, so a fixed endpoint is used again within seconds.
   */
  async recheckSimulate(): Promise<boolean> {
    const now = this.#now();
    for (const ep of this.#eps) {
      if (ep.state !== "active" || !(ep.unsupported.has("eth_simulateV1") || ep.caps.simulate === "unsupported")) continue;
      if (now - ep.simulateCheckedAt < SIMULATE_RECHECK_MS) continue;
      ep.simulateCheckedAt = now;
      try {
        await this.#once(ep, "eth_simulateV1", this.#probeSimulation(ep.head));
        ep.unsupported.delete("eth_simulateV1");
        ep.caps.simulate = "supported";
        this.#log.info("rpc endpoint serves eth_simulateV1 again", { endpoint: ep.label });
      } catch {
        /* still unsupported, or not answering: the next pass asks again */
      }
    }
    return this.supports("eth_simulateV1");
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
      const n = await this.#withFailover("batch", (ep) => ep.caps.batchMax >= 1, async (ep, timeoutMs) => {
        const chunk = calls.slice(start, start + ep.caps.batchMax);
        const items = await this.#onceBatch(ep, chunk, timeoutMs);
        items.forEach((it, k) => (out[start + k] = it));
        return chunk.length;
      });
      i += n;
    }
    return out;
  }

  async #onceBatch(ep: Endpoint, chunk: { method: string; params: unknown[] }[], timeoutMs = this.#timeoutMs): Promise<BatchItem[]> {
    const ids = chunk.map(() => this.#id++);
    const t0 = this.#now();
    try {
      const body = JSON.stringify(chunk.map((c, k) => ({ jsonrpc: "2.0", id: ids[k], method: c.method, params: c.params })));
      const res = await this.#post(ep, "batch", body, timeoutMs);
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
      this.#answered(ep, "batch", t0);
      return items;
    } catch (e) {
      if (e instanceof EndpointFailure) this.#onFailure(ep, "batch", e, t0, false);
      throw e;
    }
  }

  /**
   * Run B12 item 1: the largest eth_getLogs block range some non-disabled endpoint takes now: its measured cap, lowered
   * by KEEPER_RPC_CAPS (`logs:<n>`) and by a learned refusal, at most LOGS_RANGE_CEILING. 0 when no endpoint serves logs.
   */
  logsRangeMax(): number {
    const now = this.#now();
    return Math.min(LOGS_RANGE_CEILING, Math.max(0, ...this.#eps.filter((ep) => ep.state !== "disabled" && ep.caps.logsMaxRange >= 1).map((ep) => ep.logsRange(now))));
  }

  /** The largest value of a list cap that some getLogs-capable endpoint takes (provider limits are measured). */
  #maxList(cap: "logsMaxTopics" | "logsMaxAddresses"): number {
    return Math.max(0, ...this.#eps.filter((ep) => ep.state !== "disabled" && ep.caps.logsMaxRange >= 1).map((ep) => ep.caps[cap]));
  }

  /**
   * eth_getLogs over [fromBlock, toBlock], windowed to each endpoint's range and
   * halved on refusal (R-RPC-4). Returns every log once, ordered by
   * (blockNumber, logIndex). Throws rather than return a partial range.
   *
   * A topic0 or address list longer than any endpoint takes is split into lists
   * it does take and the answers merged. A window never extends past the serving
   * endpoint's known head (D-4): an endpoint that lags answers only for blocks it
   * has, and when no endpoint has reached the next block, the heads are re-read once
   * before the call fails.
   */
  async getLogs(f: LogFilter): Promise<Log[]> {
    if (!Number.isSafeInteger(f.fromBlock) || !Number.isSafeInteger(f.toBlock) || f.fromBlock < 0 || f.toBlock < f.fromBlock)
      throw new Error(`bad log range ${f.fromBlock}..${f.toBlock}`);
    const t0 = f.topics?.[0];
    const maxTopics = this.#maxList("logsMaxTopics"), maxAddresses = this.#maxList("logsMaxAddresses");
    const split = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
    if (Array.isArray(t0) && maxTopics >= 1 && t0.length > maxTopics)
      return merge(await Promise.all(split(t0 as string[], maxTopics).map((part) => this.getLogs({ ...f, topics: [part, ...f.topics!.slice(1)] }))));
    if (Array.isArray(f.address) && maxAddresses >= 1 && f.address.length > maxAddresses)
      return merge(await Promise.all(split(f.address, maxAddresses).map((part) => this.getLogs({ ...f, address: part }))));
    const topicCount = Array.isArray(t0) ? (t0 as string[]).length : 1;
    const addressCount = Array.isArray(f.address) ? f.address.length : 1;
    const seen = new Set<string>();
    const out: Log[] = [];
    let cursor = f.fromBlock;
    let hint = Number.POSITIVE_INFINITY;
    const capable = (ep: Endpoint) => ep.caps.logsMaxRange >= 1 && ep.caps.logsMaxTopics >= topicCount && ep.caps.logsMaxAddresses >= addressCount;
    const deepEnough = (ep: Endpoint) => ep.caps.historyDepth === "full" || this.headHighWater() - cursor <= ep.caps.historyDepth;
    // History depth is measured coarsely (a forked node serves its own blocks but not pre-fork ones): it decides
    // preference, never makes a window unservable. With no deep-enough endpoint, every capable one may try it.
    const eligible = (ep: Endpoint) => capable(ep) && ep.head >= cursor
      && (deepEnough(ep) || !this.#eps.some((e) => e.state === "active" && capable(e) && e.head >= cursor && deepEnough(e)));
    while (cursor <= f.toBlock) {
      // D-4: nobody is known to have reached `cursor`: re-read the heads of capable endpoints once.
      if (!this.#eps.some((ep) => ep.state === "active" && eligible(ep)))
        await Promise.all(this.#eps.filter((ep) => ep.state === "active" && capable(ep)).map((ep) => this.#once(ep, "eth_blockNumber", []).catch(() => undefined)));
      const got = await this.#withFailover("eth_getLogs", eligible, async (ep, timeoutMs) => {
        for (;;) {
          const w = Math.max(1, Math.min(ep.logsRange(this.#now()), hint, LOGS_RANGE_CEILING, f.toBlock - cursor + 1, ep.head - cursor + 1));
          const to = cursor + w - 1;
          const filter: Record<string, unknown> = { fromBlock: hex(cursor), toBlock: hex(to) };
          if (f.address !== undefined) filter["address"] = f.address;
          if (f.topics !== undefined) filter["topics"] = f.topics;
          this.stats.logWindows++;
          try {
            const r = await this.#once(ep, "eth_getLogs", [filter], { timeoutMs, neutral: (e) => w > 1 && sizeSuspect(e) });
            if (!Array.isArray(r)) throw new EndpointFailure("bad-body", ep.label, "eth_getLogs result is not an array");
            for (const l of r as Log[]) {
              const b = parseQuantity(l?.blockNumber);
              if (b === null || b < cursor || b > to) throw new EndpointFailure("bad-body", ep.label, `log at block ${l?.blockNumber} outside window ${cursor}..${to}`);
            }
            return { logs: r as Log[], w };
          } catch (e) {
            if (e instanceof EndpointFailure && w > 1 && sizeSuspect(e)) {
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
    return sortLogs(out);
  }

  /**
   * Ask active endpoints in health order and return the first non-null result: a
   * receipt or a transaction "found on any endpoint" (R-SND-2), so one lagging
   * endpoint's null is not the answer. Returns null only if at least one endpoint
   * answered and none had it; throws if none answered at all. With `requireAll`,
   * null additionally needs EVERY active endpoint to have answered (a negative
   * that a decision rests on); otherwise it throws.
   *
   * D-1: without `requireAll`, a weak endpoint (< 80 % on this method) is asked only
   * when no healthy endpoint answered, or once per WEAK_PROBE_MS so it can recover:
   * a positive answer it alone holds is found on a later poll, never at the price of
   * its hangs on every poll.
   *
   * `accept` (A-5): an answer it rejects (a malformed receipt) is that endpoint's
   * failure, and the next endpoint is asked. A receipt that names a block hash is
   * CORROBORATED (D-5, A-1): another endpoint that holds a different block at that
   * height contradicts it, and the answer is discarded as if that endpoint had no
   * receipt. An endpoint below that height, or that cannot say, abstains.
   */
  async findFirst<T = unknown>(method: string, params: unknown[], o: { requireAll?: boolean; accept?: (v: unknown) => boolean } = {}): Promise<T | null> {
    this.#allow(method);
    const attempts: Attempt[] = [];
    let answered = 0, contradicted = false, healthyAnswered = 0;
    const now = this.#now();
    const active = this.#eps.filter((e) => e.state === "active" && now >= e.rateLimitedUntil);
    const weak = new Map(active.map((ep) => [ep, this.#weak(ep, method, now)]));
    const eps = [...active].sort((a, b) => Number(weak.get(a)) - Number(weak.get(b)) || a.priority - b.priority);
    // KEEP-36: the whole call honours the RPC deadline; each endpoint gets at most what is left of it. An endpoint not
    // asked before the deadline has not answered (so a requireAll negative stays inconclusive).
    const deadline = now + this.#deadlineMs;
    for (const ep of eps) {
      if (!o.requireAll && weak.get(ep) && healthyAnswered > 0 && now - (ep.weakProbeAt.get(method) ?? 0) < WEAK_PROBE_MS) continue;
      const left = deadline - this.#now();
      if (left <= 0) {
        attempts.push({ endpoint: ep.label, cls: "timeout", message: "not asked: the call deadline passed" });
        continue;
      }
      if (weak.get(ep)) ep.weakProbeAt.set(method, now);
      try {
        const r = await this.#once(ep, method, params, { timeoutMs: Math.max(1, Math.min(this.#timeoutMs, left)) });
        if (r !== null && r !== undefined && o.accept && !o.accept(r)) {
          attempts.push({ endpoint: ep.label, cls: "bad-body", message: `malformed ${method} answer` });
          this.#log.warn("rpc malformed answer", { method, endpoint: ep.label });
          continue;
        }
        answered++;
        if (!weak.get(ep)) healthyAnswered++;
        if (r === null || r === undefined) continue;
        if (method === "eth_getTransactionReceipt" && (await this.#contradicted(ep, eps, r))) {
          this.#log.warn("receipt contradicted by another endpoint; not used", { endpoint: ep.label });
          contradicted = true;
          continue;
        }
        this.#up();
        return r as T;
      } catch (e) {
        if (!(e instanceof EndpointFailure)) throw e;
        attempts.push({ endpoint: e.endpoint, cls: e.cls, message: e.message });
      }
    }
    if (answered === 0) throw this.#fail(new AllEndpointsFailed(method, attempts, "no endpoint answered"));
    this.#up();
    if (o.requireAll && attempts.length > 0) throw new AllEndpointsFailed(method, attempts, "a negative needs every endpoint to answer");
    // Review round 2 (H-1): "every endpoint" means every endpoint that is not disabled. One that is benched
    // or rate-limited right now was not asked, so it has not answered: the negative waits for it.
    const unasked = this.#eps.filter((e) => e.state !== "disabled" && e.state !== "unprobed" && !eps.includes(e));
    if (o.requireAll && unasked.length > 0)
      throw new AllEndpointsFailed(method, unasked.map((e) => ({ endpoint: e.label, cls: "rate-limit" as FailureClass, message: `not asked (${e.state})` })), "a negative needs every endpoint to answer");
    // Review round 1 (M3): endpoints that disagree about a receipt's block make the negative inconclusive,
    // so one divergent endpoint can neither veto a true receipt nor prove a false absence.
    if (o.requireAll && contradicted) throw new AllEndpointsFailed(method, attempts, "endpoints disagree about the receipt's block; inconclusive");
    return null;
  }

  /**
   * A-3 (step 3b): the same read on EVERY active endpoint, for a decision that must not rest on one view.
   * Throws AllEndpointsFailed unless every active endpoint answered.
   */
  async allAnswers<T = unknown>(method: string, params: unknown[]): Promise<T[]> {
    this.#allow(method);
    const now = this.#now();
    const eps = this.#eps.filter((e) => e.state !== "disabled" && e.state !== "unprobed");
    if (eps.length === 0 || eps.some((e) => e.state !== "active" || now < e.rateLimitedUntil))
      throw new AllEndpointsFailed(method, [], "a decision needs every endpoint to answer");
    const attempts: Attempt[] = [];
    const out = await Promise.all(eps.map(async (ep) => {
      try {
        return (await this.#once(ep, method, params)) as T;
      } catch (e) {
        if (!(e instanceof EndpointFailure) && !(e instanceof ExecutionRevert)) throw e;
        attempts.push({ endpoint: ep.label, cls: e instanceof EndpointFailure ? e.cls : "rpc-error", message: e.message });
        return undefined;
      }
    }));
    if (attempts.length) throw new AllEndpointsFailed(method, attempts, "a decision needs every endpoint to answer");
    return out as T[];
  }

  /**
   * A-1 settle: ask EVERY active endpoint for `hash`'s receipt. `agree` counts
   * mined receipts for that hash in block `block`; `answered` counts endpoints
   * that answered at all; `moved` is another block a receipt named, if any.
   * A null answer abstains (a lagging endpoint); a failure is not an answer.
   */
  async receiptAgreement(hash: string, block: number): Promise<{ agree: number; answered: number; moved?: number }> {
    const now = this.#now();
    const eps = this.#eps.filter((e) => e.state === "active" && now >= e.rateLimitedUntil);
    const views = await Promise.all(eps.map(async (ep) => {
      try {
        const rc = (await this.#once(ep, "eth_getTransactionReceipt", [hash])) as { transactionHash?: unknown; blockNumber?: unknown } | null;
        if (rc === null || rc === undefined) return { answered: true, block: null };
        const n = typeof rc.transactionHash === "string" && rc.transactionHash.toLowerCase() === hash.toLowerCase() ? parseQuantity(rc.blockNumber) : null;
        return { answered: n !== null, block: n };
      } catch (e) {
        if (!(e instanceof EndpointFailure)) throw e;
        return { answered: false, block: null };
      }
    }));
    const moved = views.find((v) => v.block !== null && v.block !== block)?.block ?? undefined;
    return { agree: views.filter((v) => v.block === block).length, answered: views.filter((v) => v.answered).length, ...(moved !== undefined ? { moved } : {}) };
  }

  /** D-5: does another active endpoint hold a DIFFERENT block at the receipt's height? */
  async #contradicted(from: Endpoint, eps: Endpoint[], receipt: unknown): Promise<boolean> {
    const rc = receipt as { blockNumber?: unknown; blockHash?: unknown };
    const n = parseQuantity(rc.blockNumber);
    if (n === null || typeof rc.blockHash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(rc.blockHash)) return false;
    const views = await Promise.all(eps.filter((ep) => ep !== from).map(async (ep) => {
      try {
        const b = (await this.#once(ep, "eth_getBlockByNumber", [hex(n), false], { neutral: (e) => e.cls === "rpc-error" })) as { hash?: unknown } | null;
        return b && typeof b.hash === "string" ? b.hash.toLowerCase() : null;
      } catch {
        return null; // cannot say: abstains
      }
    }));
    return views.some((h) => h !== null && h !== (rc.blockHash as string).toLowerCase());
  }

  /** Endpoints a broadcast would go to now: configured canSend, active, chain verified. */
  sendEndpoints(): string[] {
    return this.#eps.filter((ep) => ep.config.canSend && ep.state === "active").map((ep) => ep.label);
  }

  /**
   * R-RPC-6: send one signed transaction to every active send endpoint in
   * parallel. `hash` is keccak(raw), computed by the caller; an endpoint that
   * acknowledges a different hash is a failure, not an acceptance (service/chain.mjs:62).
   * Returns one reply per endpoint that answered before the result was settled; an
   * empty array means none was eligible.
   *
   * D-2: it resolves as soon as one endpoint ACCEPTED (the transaction is out; the
   * slowest endpoint no longer holds the lane's serial section for a full timeout).
   * Otherwise it waits for every endpoint, because a write-off needs every answer.
   * Replies that arrive later are logged, and still count for health.
   */
  async broadcast(raw: string, hash: string): Promise<BroadcastReply[]> {
    const eps = this.#eps.filter((ep) => ep.config.canSend && ep.state === "active");
    const one = async (ep: Endpoint): Promise<BroadcastReply> => {
      try {
        // A refusal ("nonce too low", "already known", "underpriced") is the node doing its job: not a health failure.
        const r = await this.#once(ep, SEND_METHOD, [raw], { neutral: (e) => e.cls === "rpc-error" });
        if (typeof r === "string" && r.toLowerCase() === hash.toLowerCase()) return { endpoint: ep.label, kind: "accepted" };
        return { endpoint: ep.label, kind: "failed", cls: "hash-mismatch" };
      } catch (e) {
        const reply = sendReply(ep.label, e);
        if (reply) return reply;
        throw e;
      }
    };
    if (eps.length === 0) return [];
    const replies: BroadcastReply[] = [];
    return new Promise<BroadcastReply[]>((resolve, reject) => {
      let left = eps.length, settled = false;
      for (const ep of eps)
        one(ep).then((r) => {
          if (settled) {
            this.#log.info("late broadcast reply", { hash, reply: r });
            return;
          }
          replies.push(r);
          if (r.kind === "accepted" || --left === 0) {
            settled = true;
            resolve([...replies]);
          }
        }, (e) => {
          if (settled) return;
          settled = true;
          reject(e);
        });
    });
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
    ep.lastFullProbeAt = t0; // Day-one D1 item 9: stamp the full-ladder run so unsupported re-probes are rate-limited.
    const calls0 = ep.calls;
    const notes: string[] = [];
    let chainId: number | null = null;
    let head: number | null = null;
    const caps: Capabilities = { logsMaxRange: 0, logsMaxTopics: 0, logsMaxAddresses: 0, historyDepth: 0, batchMax: 0, canSend: ep.config.canSend, simulate: "unknown", finalized: null };
    const incomplete: string[] = [];
    ep.incomplete = incomplete;
    const tag = (e: EndpointFailure) => `${e.cls}${e.rpcCode !== undefined ? ` ${e.rpcCode}` : ""}${e.httpStatus ? ` HTTP ${e.httpStatus}` : ""}`;
    /**
     * One rung of a ladder. "refused" means the endpoint answered that this size is too big, and
     * the ladder descends. A transient failure (429, 5xx, ...) measured nothing about size:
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
    // Step 3b (the GK15 rehearsal on a forked node): a window that reaches history the node must fetch
    // upstream TIMES OUT rather than refuses. A timeout on a size rung is a size answer: descend.
    const tooBig = (f: EndpointFailure) => f.rangeSuspect || f.cls === "timeout";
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
    const logs = (from: number, to: number, extra: { topics?: string[]; addresses?: string[] } = {}) =>
      this.#once(ep, "eth_getLogs", [{ address: extra.addresses ?? PROBE_ADDRESS, fromBlock: hex(from), toBlock: hex(to), ...(extra.topics ? { topics: [extra.topics] } : {}) }], { neutral: tooBig });

    ladder: for (const w of RANGE_LADDER.filter(w => w <= (ep.config.logsMaxRange ?? Number.POSITIVE_INFINITY))) {
      switch (await rung(() => logs(Math.max(0, top - w + 1), top), tooBig)) {
        case "ok":
          caps.logsMaxRange = Math.min(w, ep.config.logsMaxRange ?? w);
          break ladder;
        case "inconclusive":
          incomplete.push(`logsMaxRange (at ${w})`);
          break ladder;
      }
    }
    if (caps.logsMaxRange > 0) {
      topics: for (const k of TOPICS_LADDER.filter((k) => k <= (ep.config.logsMaxTopics ?? Number.POSITIVE_INFINITY))) {
        const topics = Array.from({ length: k }, (_, i) => "0x" + (i + 1).toString(16).padStart(64, "0"));
        switch (await rung(() => logs(top, top, { topics }), tooBig)) {
          case "ok":
            caps.logsMaxTopics = k;
            break topics;
          case "inconclusive":
            incomplete.push(`logsMaxTopics (at ${k})`);
            break topics;
        }
      }
      addresses: for (const k of ADDRESS_LADDER.filter((k) => k <= (ep.config.logsMaxAddresses ?? Number.POSITIVE_INFINITY))) {
        const addresses = Array.from({ length: k }, (_, i) => "0x" + (i + 1).toString(16).padStart(40, "0"));
        switch (await rung(() => logs(top, top, { addresses }), tooBig)) {
          case "ok":
            caps.logsMaxAddresses = k;
            break addresses;
          case "inconclusive":
            incomplete.push(`logsMaxAddresses (at ${k})`);
            break addresses;
        }
      }
      // A one-block query far back is not a size question, but on a forked node it is served upstream and
      // can time out: that is "not served quickly at this depth" (descend), not "unknown".
      const deep = (f: EndpointFailure) => !transient(f) || f.cls === "timeout";
      const full = await rung(() => logs(1, 1), deep);
      if (full === "ok") caps.historyDepth = "full";
      else if (full === "inconclusive") {
        // Unknown depth is not "no depth": an endpoint that cannot serve an old block fails that window over.
        incomplete.push("historyDepth");
        caps.historyDepth = "full";
      } else
        for (const d of DEPTH_LADDER) {
          if (d >= head) break;
          const r = await rung(() => logs(head! - d, head! - d), deep);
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
    // eth_simulateV1 (P9's mandatory preflight) and the `finalized` tag: measured, never assumed.
    ep.unsupported.clear();
    // KEEP-35: probe with the production request shape (core/rpc/simulate.ts), timestamp included.
    const sim = await rung(() => this.#once(ep, "eth_simulateV1", this.#probeSimulation(head)), (f) => !transient(f));
    if (sim === "ok") caps.simulate = "supported";
    else if (ep.unsupported.has("eth_simulateV1")) caps.simulate = "unsupported";
    else if (sim === "inconclusive") incomplete.push("simulate");
    const fin = await rung(() => this.#once(ep, "eth_getBlockByNumber", ["finalized", false]).then((b) => {
      if (!b || typeof b !== "object") throw new EndpointFailure("rpc-error", ep.label, "no finalized block");
    }), (f) => !transient(f));
    caps.finalized = fin === "ok" ? true : fin === "refused" ? false : null;
    // A node that cannot name `finalized` still serves numbered blocks: the tag probe never marks the method unsupported.
    ep.unsupported.delete("eth_getBlockByNumber");
    ep.incomplete = incomplete;
    ep.caps = caps;
    ep.measured = { ...caps };
    ep.learnedRange = undefined;
    ep.health.reset();
    if (head > ep.head) ep.head = head;
    // The ladder's own refusals (thirdweb answers a too-wide range with the rate-limit code) set a
    // backoff that measured nothing about load; clear it.
    ep.rateLimitedUntil = 0;
    ep.state = "active";
    return record("active");
  }

  /**
   * Re-run the probe on endpoints whose last probe left caps unmeasured, that
   * never established their chain id, or (active ones) that answered -32601 to a
   * method since: a provider can enable a method. The crank calls this on a timer
   * (D-6). Single-flight (D-12): a second caller gets the run in progress.
   */
  reprobeIncomplete(): Promise<ProbeRecord[]> {
    this.#reprobing ??= this.#reprobe().finally(() => { this.#reprobing = undefined; });
    return this.#reprobing;
  }

  async #reprobe(): Promise<ProbeRecord[]> {
    const now = this.#now();
    // Day-one D1 item 9: an incomplete or never-measured endpoint is re-probed every timer tick (it still needs
    // measuring); one that is fully measured but only carries a known-unsupported method is re-probed at most
    // every REPROBE_UNSUPPORTED_MS, so a provider enabling a method is still picked up without the 60 s storm.
    const due = this.#eps.filter((ep) => ep.state !== "disabled"
      && (ep.incomplete.length > 0 || ep.measured === undefined
        || (ep.state === "active" && ep.unsupported.size > 0 && now - ep.lastFullProbeAt >= REPROBE_UNSUPPORTED_MS)));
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
      head: ep.head,
      unsupported: [...ep.unsupported],
      benchedForMs: ep.state === "benched" ? Math.max(0, ep.benchedUntil - now) : 0,
      rateLimitedForMs: Math.max(0, ep.rateLimitedUntil - now),
      calls: ep.calls,
      health: ep.health.view(now),
      byMethod: Object.fromEntries(ep.health.methods().map((m) => [m, ep.health.view(now, m)])),
    }));
  }
}

function sortLogs(out: Log[]): Log[] {
  return out.sort((a, b) => parseQuantity(a.blockNumber)! - parseQuantity(b.blockNumber)! || parseQuantity(a.logIndex)! - parseQuantity(b.logIndex)!);
}

/** Merge the answers of split filters: every log once, in (block, logIndex) order. */
function merge(parts: Log[][]): Log[] {
  const seen = new Set<string>();
  const out: Log[] = [];
  for (const part of parts)
    for (const l of part) {
      const k = `${l.blockHash}:${l.transactionHash}:${l.logIndex}`;
      if (!seen.has(k)) {
        seen.add(k);
        out.push(l);
      }
    }
  return sortLogs(out);
}
