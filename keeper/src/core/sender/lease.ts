/**
 * Wallet lease (GK-PRD R-SND-1): one key, one process.
 *
 * The lease is a row in the state store, taken in one BEGIN IMMEDIATE
 * transaction, so two processes opening the same SQLite file cannot both win.
 * The owner heartbeats it; another process may take it only once the heartbeat
 * is older than the TTL. A lane checks it is still the owner before every
 * signature and every broadcast, so a process that lost its lease (paused past
 * the TTL, then woke up) stops instead of racing the new owner.
 *
 * What it does NOT cover: two hosts with two different stores. That case is
 * caught on chain instead: a nonce consumed by a transaction this journal never
 * signed halts the lane and raises a critical alert (sender).
 *
 * RENEWAL (B-1). `renew()` runs on the lane's own timer, off the lane's serial
 * queue, so slow RPC cannot starve it. A row that still names this owner is
 * renewed even if its heartbeat lapsed: a taker overwrites `owner` inside BEGIN
 * IMMEDIATE, so "still ours" proves nobody took it.
 *
 * SUPERVISOR-ATTESTED TAKEOVER (B-3). The service wrapper (processes/service.ts)
 * gives each child a fresh generation token (KEEPER_LEASE_GENERATION) and, on a
 * restart, the tokens of that service's earlier children whose exit it OBSERVED
 * (KEEPER_LEASE_DEAD_GENERATIONS). Owners are `<generation>:<host>:<pid>:<rand>`.
 * A row whose owner belongs to an attested-dead generation is taken at once,
 * not after the TTL. Nothing is inferred from a pid or a hostname; a container or
 * host restart (no attesting parent) still waits the TTL. The wrapper strips both
 * variables from the environment it inherits: they are never operator input.
 *
 * Lifted from service/main.mjs:80-101, which refused a second sender by
 * comparing keys in one process's environment. This generalises it across
 * processes.
 */
import { hostname } from "node:os";
import { randomUUID } from "node:crypto";
import type { Store } from "../store/index.ts";

export class LeaseHeld extends Error {
  readonly holder: { owner: string; pid: number; host: string; heartbeatAgeMs: number };
  constructor(wallet: string, holder: { owner: string; pid: number; host: string; heartbeatAgeMs: number }) {
    super(`wallet ${wallet} is leased by another process (pid ${holder.pid} on ${holder.host}, heartbeat ${holder.heartbeatAgeMs} ms ago)`);
    this.name = "LeaseHeld";
    this.holder = holder;
  }
}

export class LeaseLost extends Error {
  constructor(wallet: string) {
    super(`lease on ${wallet} was lost; this process must not sign for it`);
    this.name = "LeaseLost";
  }
}

export interface LeaseOptions {
  ttlMs: number;
  now?: () => number;
  owner?: string;
  pid?: number;
  host?: string;
  /** B-3: this child's generation token. Default: KEEPER_LEASE_GENERATION. */
  generation?: string;
  /** B-3: generations whose process the supervisor saw exit. Default: KEEPER_LEASE_DEAD_GENERATIONS. */
  deadGenerations?: readonly string[];
}

export const LEASE_GENERATION_ENV = "KEEPER_LEASE_GENERATION";
export const LEASE_DEAD_GENERATIONS_ENV = "KEEPER_LEASE_DEAD_GENERATIONS";
const GENERATION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type RenewResult =
  | { status: "renewed" }
  /** The heartbeat had lapsed but nobody took the lease: renewed, worth a warning. */
  | { status: "reacquired"; lapsedMs: number }
  /** Another owner holds it, or the row is gone: this process must not sign. */
  | { status: "lost"; holder: { owner: string; pid: number; host: string; heartbeatAgeMs: number } | null };

export class WalletLease {
  readonly owner: string;
  readonly wallet: string;
  readonly chainId: number;
  readonly ttlMs: number;
  readonly #store: Store;
  readonly #now: () => number;
  readonly #pid: number;
  readonly #host: string;
  readonly #dead: readonly string[];

  constructor(store: Store, chainId: number, wallet: string, o: LeaseOptions) {
    if (!(o.ttlMs > 0)) throw new Error("lease TTL must be positive");
    this.#store = store;
    this.chainId = chainId;
    this.wallet = wallet.toLowerCase();
    this.ttlMs = o.ttlMs;
    this.#now = o.now ?? Date.now;
    this.#pid = o.pid ?? process.pid;
    this.#host = o.host ?? hostname();
    const generation = o.generation ?? process.env[LEASE_GENERATION_ENV];
    const gen = generation !== undefined && GENERATION.test(generation) ? `${generation}:` : "";
    this.owner = o.owner ?? `${gen}${this.#host}:${this.#pid}:${randomUUID().slice(0, 8)}`;
    this.#dead = (o.deadGenerations ?? (process.env[LEASE_DEAD_GENERATIONS_ENV] ?? "").split(",")).filter((g) => GENERATION.test(g) && g !== generation);
  }

  /** B-3: the owner belongs to a generation whose exit the supervisor observed. */
  #attestedDead(owner: string): boolean {
    return this.#dead.some((g) => owner.startsWith(`${g}:`));
  }

  /** B13 item 6: acquire's own rule, read-only: the live owner that would refuse this process, or null. */
  heldByOther(): { owner: string; pid: number; host: string; heartbeatAgeMs: number } | null {
    const now = this.#now();
    const cur = this.#store.db.get<{ owner: string; pid: number; host: string; heartbeat_at: number }>(
      "SELECT owner, pid, host, heartbeat_at FROM wallet_leases WHERE chain_id = ? AND wallet = ?", this.chainId, this.wallet,
    );
    return cur && cur.owner !== this.owner && now - cur.heartbeat_at <= this.ttlMs && !this.#attestedDead(cur.owner)
      ? { owner: cur.owner, pid: cur.pid, host: cur.host, heartbeatAgeMs: now - cur.heartbeat_at } : null;
  }

  /** Take the lease, or renew it if already ours. Throws LeaseHeld if a live owner has it. */
  acquire(): void {
    const now = this.#now();
    this.#store.tx((db) => {
      const cur = db.get<{ owner: string; pid: number; host: string; heartbeat_at: number }>(
        "SELECT owner, pid, host, heartbeat_at FROM wallet_leases WHERE chain_id = ? AND wallet = ?", this.chainId, this.wallet,
      );
      if (cur && cur.owner !== this.owner && now - cur.heartbeat_at <= this.ttlMs && !this.#attestedDead(cur.owner))
        throw new LeaseHeld(this.wallet, { owner: cur.owner, pid: cur.pid, host: cur.host, heartbeatAgeMs: now - cur.heartbeat_at });
      db.run(
        `INSERT INTO wallet_leases (chain_id, wallet, owner, pid, host, acquired_at, heartbeat_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (chain_id, wallet) DO UPDATE SET owner = excluded.owner, pid = excluded.pid, host = excluded.host,
           acquired_at = CASE WHEN wallet_leases.owner = excluded.owner THEN wallet_leases.acquired_at ELSE excluded.acquired_at END,
           heartbeat_at = excluded.heartbeat_at`,
        this.chainId, this.wallet, this.owner, this.#pid, this.#host, now, now,
      );
    });
  }

  /** True if this process still owns the lease and its heartbeat is within the TTL. */
  held(): boolean {
    const cur = this.#store.db.get<{ owner: string; heartbeat_at: number }>(
      "SELECT owner, heartbeat_at FROM wallet_leases WHERE chain_id = ? AND wallet = ?", this.chainId, this.wallet,
    );
    return !!cur && cur.owner === this.owner && this.#now() - cur.heartbeat_at <= this.ttlMs;
  }

  /** Renew. Throws LeaseLost if another owner took it (or it lapsed and was taken). */
  heartbeat(): void {
    const now = this.#now();
    const ch = this.#store.db.run(
      "UPDATE wallet_leases SET heartbeat_at = ? WHERE chain_id = ? AND wallet = ? AND owner = ? AND ? - heartbeat_at <= ?",
      now, this.chainId, this.wallet, this.owner, now, this.ttlMs,
    ).changes;
    if (ch !== 1) throw new LeaseLost(this.wallet);
  }

  /**
   * B-1: renew on the lane's own timer. A row that still names this owner is
   * renewed whatever its age (only a taker changes `owner`, inside BEGIN
   * IMMEDIATE); another owner, or no row at all, is a loss.
   */
  renew(): RenewResult {
    const now = this.#now();
    return this.#store.tx((db) => {
      const cur = db.get<{ owner: string; pid: number; host: string; heartbeat_at: number }>(
        "SELECT owner, pid, host, heartbeat_at FROM wallet_leases WHERE chain_id = ? AND wallet = ?", this.chainId, this.wallet,
      );
      if (!cur) return { status: "lost", holder: null } as const;
      if (cur.owner !== this.owner)
        return { status: "lost", holder: { owner: cur.owner, pid: cur.pid, host: cur.host, heartbeatAgeMs: now - cur.heartbeat_at } } as const;
      db.run("UPDATE wallet_leases SET heartbeat_at = ? WHERE chain_id = ? AND wallet = ? AND owner = ?", now, this.chainId, this.wallet, this.owner);
      const age = now - cur.heartbeat_at;
      return age > this.ttlMs ? { status: "reacquired", lapsedMs: age } as const : { status: "renewed" } as const;
    });
  }

  /** Throws LeaseLost unless held. Called before every signature and broadcast. */
  assertHeld(): void {
    if (!this.held()) throw new LeaseLost(this.wallet);
  }

  release(): void {
    this.#store.db.run("DELETE FROM wallet_leases WHERE chain_id = ? AND wallet = ? AND owner = ?", this.chainId, this.wallet, this.owner);
  }
}
