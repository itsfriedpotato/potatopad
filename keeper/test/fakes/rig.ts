/**
 * Builds the GK-2 stack (store → pool → journal → signer → gas → lease → lane)
 * over any transport, for the simulated chain and for anvil alike.
 *
 * Keys: ANVIL'S PUBLIC DEFAULT KEYS ONLY (the brief's rule). They are printed in
 * anvil's own startup banner and hold nothing anywhere real.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../src/core/store/index.ts";
import { RpcPool } from "../../src/core/rpc/pool.ts";
import type { Transport } from "../../src/core/rpc/transport.ts";
import { Journal } from "../../src/core/journal/index.ts";
import { Signer } from "../../src/core/signer/index.ts";
import { GasPlanner } from "../../src/core/gas/index.ts";
import type { GasLimits } from "../../src/core/gas/index.ts";
import { Lane, WalletLease } from "../../src/core/sender/index.ts";
import type { LaneOptions, LaneDeps } from "../../src/core/sender/index.ts";
import { Secret, createLogger } from "../../src/core/log/index.ts";
import type { Logger } from "../../src/core/log/index.ts";

export const ANVIL_KEYS = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
] as const;
/** anvil account #9: deploys test contracts, so no lane's nonce is touched. */
export const ANVIL_DEPLOYER = "0xa0ee7a142d267c1f36714e4a8f75612f20a79720";

/**
 * R2-K-13: every directory made here is removed when the test process exits (stores are reopened by path after a
 * simulated crash or restart within a test, so nothing is removed earlier). Before, every run left them in $TMPDIR.
 */
const made: string[] = [];
export const tmpDir = (p = "gk2-") => {
  const d = mkdtempSync(join(tmpdir(), p));
  if (made.push(d) === 1) process.on("exit", () => { for (const x of made) { try { rmSync(x, { recursive: true, force: true }); } catch { /* best effort */ } } });
  return d;
};

export interface RigOptions {
  chainId: number;
  transport: Transport;
  urls: { url: string; canSend: boolean }[];
  dbPath?: string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  gate?: () => boolean;
  gas?: Partial<GasLimits>;
  lane?: Partial<LaneOptions>;
  leaseTtlMs?: number;
  log?: Logger;
  hooks?: LaneDeps["hooks"];
}

export const DEFAULT_GAS: GasLimits = { maxGas: 5_000_000n, maxGasPriceWei: 200_000_000_000n, marginPct: 120, headroomPct: 110 };

export class Rig {
  store: Store;
  pool: RpcPool;
  journal: Journal;
  gas: GasPlanner;
  lanes: Lane[] = [];
  readonly o: RigOptions;
  readonly dbPath: string;
  readonly lines: string[];
  readonly log: Logger;

  private constructor(o: RigOptions, dbPath: string, store: Store, pool: RpcPool, log: Logger, lines: string[]) {
    this.lines = lines;
    this.o = o;
    this.dbPath = dbPath;
    this.store = store;
    this.pool = pool;
    this.log = log;
    this.journal = new Journal(store, o.chainId, o.now);
    this.gas = new GasPlanner(pool, { ...DEFAULT_GAS, ...o.gas });
  }

  static async open(o: RigOptions): Promise<Rig> {
    const dbPath = o.dbPath ?? join(tmpDir(), "keeper.sqlite");
    const store = Store.open(dbPath);
    const lines: string[] = [];
    const log = o.log ?? createLogger({ level: "debug", sink: (l) => lines.push(l) });
    const pool = new RpcPool({
      chainId: o.chainId,
      endpoints: o.urls.map((u, i) => ({ url: u.url, priority: i, canSend: u.canSend })),
      transport: o.transport,
      timeoutMs: 5_000,
      deadlineMs: 5_000,
      ...(o.now ? { now: o.now } : {}),
      ...(o.sleep ? { sleep: o.sleep } : {}),
      logger: log,
    });
    await pool.start();
    return new Rig(o, dbPath, store, pool, log, lines);
  }

  signer(i: number, gate = this.o.gate ?? (() => true)): Signer {
    return new Signer(new Secret(ANVIL_KEYS[i]!), {
      chainId: this.o.chainId,
      gate,
      chainIdOf: async () => Number(await this.pool.request<string>("eth_chainId")),
    });
  }

  async lane(i: number, extra: Partial<LaneDeps> = {}): Promise<Lane> {
    const signer = this.signer(i);
    const lane = new Lane({
      store: this.store,
      pool: this.pool,
      journal: this.journal,
      signer,
      gas: this.gas,
      lease: new WalletLease(this.store, this.o.chainId, signer.address, { ttlMs: this.o.leaseTtlMs ?? 60_000, ...(this.o.now ? { now: this.o.now } : {}) }),
      gate: this.o.gate ?? (() => true),
      log: this.log,
      ...(this.o.now ? { now: this.o.now } : {}),
      options: { dropMs: 5_000, foreignGraceMs: 2_000, ...this.o.lane },
      ...(this.o.hooks ? { hooks: this.o.hooks } : {}),
      ...extra,
    });
    await lane.open();
    this.lanes.push(lane);
    return lane;
  }

  /** Simulate a crash: drop every object without releasing leases, close the db handle. */
  crash(): void {
    this.store.close();
  }

  close(): void {
    for (const l of this.lanes) {
      try {
        l.close();
      } catch {
        /* store may be closed */
      }
    }
    try {
      this.store.close();
    } catch {
      /* already closed */
    }
  }
}
