/**
 * A fake Arc: one synthetic chain, several fake endpoints in front of it, each
 * replaying a refusal that was MEASURED on a real endpoint. Sources:
 *
 *  thirdweb   5042.rpc.thirdweb.com, 2026-10-05 (tools/portal9-eventscan/README.md,
 *             "RPC behaviour"): eth_getLogs over 1,000 blocks answers HTTP 200 with
 *             -32005 "Log response size exceeded. Maximum allowed number of
 *             requested blocks is 1000".
 *  drpc       arc.drpc.org free plan, same source: HTTP 400 "ranges over 10000
 *             blocks are not supported on free plan", even for 500 blocks; 100
 *             passed. The JSON-RPC code inside that 400 body was not recorded, so
 *             the fake's body code is a placeholder; the pool classifies on the
 *             HTTP status alone.
 *  arcio      rpc.mainnet.arc.io: -32614 over 10,000 blocks
 *             (contracts-ark/tools/keeper/lib/rpc.mjs, MAX_LOG_SPAN); ≤ 10 topic0
 *             (GK-PRD R-RPC-1).
 *  cf530      rpc.arc-scan.org / drpc on 09-30: Cloudflare 530 HTML pages
 *             (GK-PRD R-RPC-1, §12).
 *  429        plain HTTP 429.
 *  emptyBatch a batch answered with [] (GK-PRD R-RPC-3).
 *  wrongChain eth_chainId answers another chain.
 */
import type { Transport, TransportResponse } from "../../src/core/rpc/transport.ts";
import { TransportError } from "../../src/core/rpc/transport.ts";

export const CHAIN_ID = 5042;
export const HEAD = 24_500_000;
export const EMITTER = "0x00000000000000000000000000000000000a4c00";
export const TOPIC = "0x" + "ab".repeat(32);

const hex = (n: number) => "0x" + n.toString(16);

/** Deterministic logs: one at every block divisible by 97, a second at every block divisible by 970. */
export function syntheticLogs(from: number, to: number, address?: unknown) {
  if (address !== undefined && String(address).toLowerCase() !== EMITTER) return [];
  const out = [];
  for (let b = Math.ceil(from / 97) * 97; b <= to; b += 97) {
    const n = b % 970 === 0 ? 2 : 1;
    for (let i = 0; i < n; i++)
      out.push({
        address: EMITTER,
        topics: [TOPIC],
        data: "0x",
        blockNumber: hex(b),
        blockHash: "0x" + b.toString(16).padStart(64, "0"),
        transactionHash: "0x" + (b * 10 + i).toString(16).padStart(64, "f"),
        transactionIndex: "0x0",
        logIndex: hex(i),
      });
  }
  return out;
}

export type Refusal = "thirdweb" | "drpc" | "arcio";

export interface FakeSpec {
  chainId?: number;
  /** Largest eth_getLogs block span served. 0 refuses every getLogs. */
  rangeLimit?: number;
  refusal?: Refusal;
  maxTopics?: number;
  /** Logs older than head - historyDepth are refused (-32000, pruned). */
  historyDepth?: number;
  batchMax?: number;
  /** Behaviour forced for every request: models an endpoint that is down. */
  always?: Fault;
}

export type Fault = "cf530" | "429" | "timeout" | "network" | "html200" | "emptyBatch" | "rateLimit" | "garbage";

interface Rpc {
  id: number;
  method: string;
  params: unknown[];
}

export class FakeEndpoint {
  readonly url: string;
  spec: Required<Omit<FakeSpec, "always">> & { always?: Fault };
  /** Faults consumed one per HTTP request, before `always`. */
  readonly queue: Fault[] = [];
  /** Per-method faults (single requests only), consumed before `queue`; "*" repeats forever. */
  readonly methodFaults = new Map<string, (Fault | "*")[]>();
  readonly log: { method: string; params: unknown[]; batch: boolean; status: number }[] = [];
  head = HEAD;

  constructor(url: string, spec: FakeSpec = {}) {
    this.url = url;
    this.spec = {
      chainId: CHAIN_ID,
      rangeLimit: 10_000,
      refusal: "arcio",
      maxTopics: 10,
      historyDepth: Number.MAX_SAFE_INTEGER,
      batchMax: 50,
      ...spec,
    };
  }

  calls(method?: string) {
    return this.log.filter((l) => method === undefined || l.method === method);
  }

  #one(r: Rpc): { status: number; obj: unknown } {
    const ok = (result: unknown) => ({ status: 200, obj: { jsonrpc: "2.0", id: r.id, result } });
    const err = (code: number, message: string, status = 200) => ({ status, obj: { jsonrpc: "2.0", id: r.id, error: { code, message } } });
    switch (r.method) {
      case "eth_chainId":
        return ok(hex(this.spec.chainId));
      case "eth_blockNumber":
        return ok(hex(this.head));
      case "eth_call": {
        const to = (r.params[0] as { to?: string })?.to;
        if (to === "0x000000000000000000000000000000000000dead")
          return { status: 200, obj: { jsonrpc: "2.0", id: r.id, error: { code: 3, message: "execution reverted", data: "0x08c379a0" + "00".repeat(32) } } };
        return ok("0x" + "00".repeat(31) + "2a");
      }
      case "eth_getLogs": {
        const f = r.params[0] as { fromBlock: string; toBlock: string; address?: unknown; topics?: unknown[] };
        const from = parseInt(f.fromBlock, 16);
        const to = parseInt(f.toBlock, 16);
        const span = to - from + 1;
        if (span > this.spec.rangeLimit) {
          if (this.spec.refusal === "thirdweb")
            return err(-32005, `Log response size exceeded. Maximum allowed number of requested blocks is ${this.spec.rangeLimit}`);
          if (this.spec.refusal === "drpc") return err(35, "ranges over 10000 blocks are not supported on free plan", 400);
          return err(-32614, "eth_getLogs is limited to a 10,000 range");
        }
        const t0 = f.topics?.[0];
        if (Array.isArray(t0) && t0.length > this.spec.maxTopics) return err(-32602, "too many topics");
        if (this.head - from > this.spec.historyDepth) return err(-32000, "history pruned");
        return ok(syntheticLogs(from, to, f.address));
      }
      default:
        return err(-32601, "method not found");
    }
  }

  handle: (body: string) => Promise<TransportResponse> = async (body) => {
    const parsed = JSON.parse(body) as Rpc | Rpc[];
    const batch = Array.isArray(parsed);
    const first = batch ? parsed[0] : parsed;
    const mf = !batch ? this.methodFaults.get(first!.method) : undefined;
    const byMethod = mf && mf.length ? (mf[0] === "*" ? (mf[1] as Fault) : (mf.shift() as Fault)) : undefined;
    const fault = byMethod ?? this.queue.shift() ?? this.spec.always;
    const note = (status: number) => {
      for (const r of batch ? parsed : [parsed]) this.log.push({ method: r.method, params: r.params, batch, status });
    };
    switch (fault) {
      case "cf530":
        note(530);
        return { status: 530, body: "<!DOCTYPE html><html><head><title>error code: 530</title></head><body>error code: 530</body></html>" };
      case "429":
        note(429);
        return { status: 429, body: "Too Many Requests" };
      case "timeout":
        note(0);
        throw new TransportError("timeout", "no answer");
      case "network":
        note(0);
        throw new TransportError("network", "ECONNRESET");
      case "html200":
        note(200);
        return { status: 200, body: "<html>maintenance</html>" };
      case "garbage":
        note(200);
        return { status: 200, body: "{not json" };
      case "emptyBatch":
        note(200);
        return { status: 200, body: batch ? "[]" : JSON.stringify({ jsonrpc: "2.0", id: first?.id, result: null }) };
      case "rateLimit":
        note(200);
        return {
          status: 200,
          body: JSON.stringify(
            batch
              ? parsed.map((r) => ({ jsonrpc: "2.0", id: r.id, error: { code: -32005, message: "rate limited" } }))
              : { jsonrpc: "2.0", id: first?.id, error: { code: -32005, message: "is rate limiting requests from this client" } },
          ),
        };
    }
    if (batch) {
      if (parsed.length > this.spec.batchMax) {
        note(200);
        return { status: 200, body: JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "batch too large" } }) };
      }
      const outs = parsed.map((r) => this.#one(r));
      note(200);
      return { status: 200, body: JSON.stringify(outs.map((o) => o.obj)) };
    }
    const o = this.#one(parsed);
    note(o.status);
    return { status: o.status, body: JSON.stringify(o.obj) };
  };
}

/** The measured endpoint models, by name. */
export const MODELS: Record<string, FakeSpec> = {
  thirdweb: { rangeLimit: 1_000, refusal: "thirdweb", batchMax: 50 },
  drpc: { rangeLimit: 100, refusal: "drpc", batchMax: 3 },
  arcio: { rangeLimit: 10_000, refusal: "arcio", maxTopics: 10, batchMax: 10 },
  arcscan: { rangeLimit: 10_000, refusal: "arcio", historyDepth: 1_000_000, batchMax: 10 },
};

export function fakeNet(...eps: FakeEndpoint[]): Transport {
  const byUrl = new Map(eps.map((e) => [e.url, e]));
  return async (url, body) => {
    const ep = byUrl.get(url);
    if (!ep) throw new TransportError("network", "ENOTFOUND");
    return ep.handle(body);
  };
}

/** A clock that only moves when the code under test sleeps. */
export class FakeClock {
  t = Date.parse("2026-10-05T20:00:00Z");
  slept: number[] = [];
  now = () => this.t;
  sleep = async (ms: number) => {
    this.slept.push(ms);
    this.t += ms;
  };
  advance(ms: number) {
    this.t += ms;
  }
}
