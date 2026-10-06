/**
 * SOAK HARNESS ONLY. A fault-injecting JSON-RPC proxy between the keeper and the local anvil.
 *
 * It counts every JSON-RPC call by method (each element of a batch counts once) into hourly buckets,
 * and can inject: a full outage (connections reset), added latency with jitter, a flaky rate of
 * HTTP 502 / JSON-RPC -32603 / hung requests, a hold on eth_sendRawTransaction responses (the raw tx
 * IS forwarded to anvil; only the reply is held, so the harness can SIGKILL the keeper mid-send), and
 * a swallow of eth_sendRawTransaction (never forwarded, answered with the right hash: a dropped tx).
 * It listens on 127.0.0.1 only and forwards only to a loopback upstream (guard.ts).
 */
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { keccak256 } from "viem";
import { assertLoopbackUrl } from "./guard.ts";

export interface Faults {
  outage: boolean;
  latencyMs: number;
  jitterMs: number;
  /** Probability per HTTP request of a 502, a -32603 error or a hang (split evenly). */
  flaky: number;
  holdSends: boolean;
  dropSends: boolean;
}
export const NO_FAULTS: Faults = { outage: false, latencyMs: 0, jitterMs: 0, flaky: 0, holdSends: false, dropSends: false };

interface Rpc { jsonrpc?: string; id?: unknown; method?: string; params?: unknown[] }

export class RpcProxy {
  readonly upstream: string;
  faults: Faults = { ...NO_FAULTS };
  /** hour index since start -> method -> count */
  readonly calls = new Map<number, Map<string, number>>();
  readonly started = Date.now();
  readonly sends: { at: number; hash: string; dropped: boolean }[] = [];
  /** eth_call / eth_simulateV1 attribution: "<method>:<4-byte selector>" -> count (whole run). */
  readonly bySelector = new Map<string, number>();
  injected = { outage: 0, flaky502: 0, flakyRpcError: 0, flakyHang: 0, held: 0, dropped: 0 };
  #held: (() => void)[] = [];
  #onSend: ((hash: string) => void)[] = [];
  #server: Server | undefined;
  #sockets = new Set<import("node:net").Socket>();
  port = 0;

  constructor(upstream: string) {
    assertLoopbackUrl(upstream, "proxy upstream");
    this.upstream = upstream;
  }

  get url(): string { return `http://127.0.0.1:${this.port}`; }
  onSend(f: (hash: string) => void): void { this.#onSend.push(f); }
  releaseHeld(): void { const h = this.#held; this.#held = []; for (const f of h) f(); }

  totals(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const m of this.calls.values()) for (const [k, v] of m) out[k] = (out[k] ?? 0) + v;
    return out;
  }

  #attr(key: string): void { this.bySelector.set(key, (this.bySelector.get(key) ?? 0) + 1); }

  #count(method: string): void {
    const hour = Math.floor((Date.now() - this.started) / 3_600_000);
    let m = this.calls.get(hour);
    if (!m) this.calls.set(hour, (m = new Map()));
    m.set(method, (m.get(method) ?? 0) + 1);
  }

  async start(port = 0): Promise<void> {
    this.#server = createServer((req, res) => void this.#handle(req, res));
    this.#server.keepAliveTimeout = 5_000;
    this.#server.on("connection", s => { this.#sockets.add(s); s.on("close", () => this.#sockets.delete(s)); });
    await new Promise<void>(r => this.#server!.listen(port, "127.0.0.1", r));
    const a = this.#server.address();
    this.port = typeof a === "object" && a ? a.port : 0;
  }

  async stop(): Promise<void> {
    this.releaseHeld();
    for (const s of this.#sockets) s.destroy();
    await new Promise<void>(r => this.#server ? this.#server.close(() => r()) : r());
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks).toString();
    let parsed: Rpc | Rpc[];
    try { parsed = JSON.parse(body); } catch { res.writeHead(400).end(); return; }
    const calls = Array.isArray(parsed) ? parsed : [parsed];
    for (const c of calls) {
      this.#count(String(c.method));
      if (c.method === "eth_call") this.#attr(`eth_call:${String((c.params?.[0] as { data?: string } | undefined)?.data ?? "").slice(0, 10)}`);
      else if (c.method === "eth_simulateV1") this.#attr(`eth_simulateV1:${String(((c.params?.[0] as { blockStateCalls?: { calls?: { data?: string }[] }[] } | undefined)?.blockStateCalls?.[0]?.calls?.[0]?.data) ?? "").slice(0, 10)}`);
      else if (c.method === "eth_getLogs") {
        const f = (c.params?.[0] ?? {}) as { topics?: unknown[]; fromBlock?: string; toBlock?: string; address?: unknown };
        const t0 = Array.isArray(f.topics) ? (Array.isArray(f.topics[0]) ? `[${(f.topics[0] as string[]).length}]` : String(f.topics[0] ?? "any").slice(0, 10)) : "any";
        const span = f.fromBlock && f.toBlock && /^0x/.test(f.fromBlock) && /^0x/.test(f.toBlock) ? Number(BigInt(f.toBlock) - BigInt(f.fromBlock)) + 1 : -1;
        const bucket = span < 0 ? "tag" : span <= 1 ? "1" : span <= 10 ? "2-10" : span <= 100 ? "11-100" : span <= 1000 ? "101-1000" : ">1000";
        this.#attr(`eth_getLogs:${t0}:span${bucket}:${Array.isArray(f.address) ? `addr[${(f.address as unknown[]).length}]` : f.address ? "addr1" : "noaddr"}`);
      }
      else if (c.method === "eth_getBlockByNumber") this.#attr(`eth_getBlockByNumber:${typeof c.params?.[0] === "string" && /^0x/.test(c.params[0] as string) ? "number" : String(c.params?.[0])}`);
    }
    const f = this.faults;
    if (f.outage) { this.injected.outage++; req.socket.destroy(); return; }
    if (f.latencyMs || f.jitterMs) await sleep(f.latencyMs + Math.random() * f.jitterMs);
    if (f.flaky > 0 && Math.random() < f.flaky) {
      const pick = Math.random();
      if (pick < 1 / 3) { this.injected.flaky502++; res.writeHead(502).end("bad gateway (soak fault)"); return; }
      if (pick < 2 / 3) {
        this.injected.flakyRpcError++;
        const err = (c: Rpc) => ({ jsonrpc: "2.0", id: c.id ?? null, error: { code: -32603, message: "internal error (soak fault)" } });
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(Array.isArray(parsed) ? calls.map(err) : err(calls[0]!)));
        return;
      }
      this.injected.flakyHang++;
      return; // never answered: the keeper's own timeout must fire
    }
    const sendIdx = calls.findIndex(c => c.method === "eth_sendRawTransaction");
    if (sendIdx >= 0) {
      const raw = String((calls[sendIdx]!.params ?? [])[0]);
      const hash = keccak256(raw as `0x${string}`);
      this.sends.push({ at: Date.now(), hash, dropped: f.dropSends });
      for (const cb of this.#onSend) cb(hash);
      if (f.dropSends && !Array.isArray(parsed)) {
        this.injected.dropped++;
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: calls[0]!.id ?? null, result: hash }));
        return;
      }
    }
    let upstream: Response;
    try {
      upstream = await fetch(this.upstream, { method: "POST", headers: { "content-type": "application/json" }, body });
    } catch {
      res.writeHead(502).end("upstream unavailable");
      return;
    }
    const text = await upstream.text();
    if (sendIdx >= 0 && f.holdSends) {
      this.injected.held++;
      await new Promise<void>(r => this.#held.push(r));
    }
    if (res.destroyed) return;
    res.writeHead(upstream.status, { "content-type": "application/json" }).end(text);
  }
}

export const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
