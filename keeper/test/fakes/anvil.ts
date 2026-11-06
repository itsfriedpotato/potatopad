/**
 * A local anvil (NO fork, no forge build): one process per test, on a free port.
 *
 * The test contract is assembled by hand below, so nothing is compiled:
 *   calldata[0] == 0x01  → LOG1(PROVE_TOPIC), stop       (the action did something)
 *   calldata[0] == 0x02  → REVERT                         (simulation must refuse it)
 *   anything else        → STOP, no event                 (the silent no-op)
 */
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { fetchTransport, TransportError } from "../../src/core/rpc/transport.ts";
import { anvilHome } from "../../soak/lib/anvil-home.ts";
import type { Transport, TransportResponse } from "../../src/core/rpc/transport.ts";

export const ANVIL_CHAIN_ID = 31337;
export const PROVE_TOPIC = "0x" + "5e".repeat(32);

const RUNTIME =
  "6000" + "35" + "60f8" + "1c" + "80" + "6001" + "14" + "6014" + "57" + // b = calldata[0]; if b == 1 goto 0x14
  "6002" + "14" + "603c" + "57" + // if b == 2 goto 0x3c
  "00" + // 0x13: STOP (silent no-op)
  "5b" + "7f" + PROVE_TOPIC.slice(2) + "6000" + "6000" + "a1" + "00" + // 0x14: LOG1(0, 0, PROVE_TOPIC); STOP
  "5b" + "6000" + "80" + "fd"; // 0x3c: REVERT(0, 0)
const RUNTIME_LEN = RUNTIME.length / 2;
if (RUNTIME_LEN !== 0x41) throw new Error(`hand-assembled runtime is ${RUNTIME_LEN} bytes, expected 0x41`);
export const PROVER_INITCODE = "0x" + "60" + RUNTIME_LEN.toString(16) + "80" + "600b" + "6000" + "39" + "6000" + "f3" + RUNTIME;

export const PROVE = "0x01" as const;
export const REVERT = "0x02" as const;
export const NOOP = "0x00" as const;

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      s.close(() => (typeof a === "object" && a ? resolve(a.port) : reject(new Error("no port"))));
    });
  });
}

export class Anvil {
  readonly url: string;
  readonly #proc: ChildProcess;
  #id = 1;

  private constructor(url: string, proc: ChildProcess) {
    this.url = url;
    this.#proc = proc;
  }

  static async start(extra: string[] = []): Promise<Anvil> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const port = await freePort();
      // R2-K-14: a per-instance HOME, removed when anvil exits: the suite never writes to ~/.foundry/anvil/tmp.
      const home = anvilHome();
      const proc = spawn("anvil", ["--port", String(port), "--silent", ...extra], { stdio: "ignore", env: home.env });
      home.own(proc);
      // AF-86 (AF-26b): a failed spawn (no anvil on PATH) emits 'error'; unhandled, Node prints the error with its
      // spawnargs, a fork URL included. Handled, it ends in the "anvil did not start" error below, which names none.
      // Run B5: it may never emit 'exit', so its HOME is removed here too, not only by the process-exit hook.
      let spawnFailed = false;
      proc.once("error", () => { spawnFailed = true; home.release(); });
      const a = new Anvil(`http://127.0.0.1:${port}`, proc);
      for (let i = 0; i < 100 && !spawnFailed; i++) {
        try {
          if ((await a.rpc("eth_chainId")) === "0x7a69") return a;
        } catch {
          /* not up yet */
        }
        await new Promise((r) => setTimeout(r, 50));
        if (proc.exitCode !== null || spawnFailed) break;
      }
      a.stop();
    }
    throw new Error("anvil did not start");
  }

  async rpc<T = unknown>(method: string, params: unknown[] = []): Promise<T> {
    const r = await fetch(this.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: this.#id++, method, params }) });
    const j = (await r.json()) as { result?: T; error?: { message: string } };
    if (j.error) throw new Error(`${method}: ${j.error.message}`);
    return j.result as T;
  }

  mine(): Promise<unknown> {
    return this.rpc("evm_mine");
  }

  automine(on: boolean): Promise<unknown> {
    return this.rpc("evm_setAutomine", [on]);
  }

  async nonce(addr: string, tag = "latest"): Promise<number> {
    return Number(await this.rpc<string>("eth_getTransactionCount", [addr, tag]));
  }

  /** Deploy the hand-assembled prover from an unlocked anvil account. Returns its address. */
  async deployProver(from: string): Promise<`0x${string}`> {
    const auto = await this.rpc<boolean>("anvil_getAutomine");
    if (!auto) await this.automine(true);
    const hash = await this.rpc<string>("eth_sendTransaction", [{ from, data: PROVER_INITCODE }]);
    let rc: { contractAddress: string; status: string } | null = null;
    for (let i = 0; i < 100 && !rc; i++) {
      rc = await this.rpc<{ contractAddress: string; status: string } | null>("eth_getTransactionReceipt", [hash]);
      if (!rc) await new Promise((r) => setTimeout(r, 20));
    }
    if (!rc) throw new Error("prover deploy: no receipt");
    if (!auto) await this.automine(false);
    if (rc.status !== "0x1") throw new Error("prover deploy failed");
    return rc.contractAddress.toLowerCase() as `0x${string}`;
  }

  stop(): void {
    this.#proc.kill("SIGKILL");
  }
}

/**
 * Fault injection around a real transport. Each queued fault fires once, on the
 * next request whose method matches; "-after" faults let the request reach the
 * node first and then lose the answer (the unknown-outcome case).
 */
export type WireFault = "timeout-after" | "5xx-after" | "timeout-before" | "5xx-before" | "null";

export class FaultyWire {
  readonly faults: { method: string; fault: WireFault }[] = [];
  readonly seen: string[] = [];
  readonly #base: Transport;

  constructor(base: Transport = fetchTransport) {
    this.#base = base;
  }

  inject(method: string, fault: WireFault, times = 1): void {
    for (let i = 0; i < times; i++) this.faults.push({ method, fault });
  }

  transport: Transport = async (url, body, timeoutMs): Promise<TransportResponse> => {
    const m = (JSON.parse(body) as { method?: string }).method ?? "batch";
    this.seen.push(m);
    const i = this.faults.findIndex((f) => f.method === m);
    const f = i >= 0 ? this.faults.splice(i, 1)[0]!.fault : undefined;
    if (f === "timeout-before") throw new TransportError("timeout", "injected");
    if (f === "5xx-before") return { status: 502, body: "<html>bad gateway</html>" };
    const r = await this.#base(url, body, timeoutMs);
    if (f === "timeout-after") throw new TransportError("timeout", "injected after delivery");
    if (f === "5xx-after") return { status: 502, body: "<html>bad gateway</html>" };
    if (f === "null") {
      const id = (JSON.parse(body) as { id: number }).id;
      return { status: 200, body: JSON.stringify({ jsonrpc: "2.0", id, result: null }) };
    }
    return r;
  };

  count(method: string): number {
    return this.seen.filter((m) => m === method).length;
  }
}
