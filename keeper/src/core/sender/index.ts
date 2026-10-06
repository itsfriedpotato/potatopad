/**
 * Sender pool (GK-PRD R-SND-1, R-SND-2, R-SND-3b, R-RPC-6, R-SUP-4).
 *
 * N LANES, ONE WALLET AND ONE NONCE SEQUENCE EACH. A lane is SERIAL: it holds at
 * most one unresolved nonce at a time (plus same-nonce replacements of it). New
 * work on a lane waits until that nonce is consumed. This removes nonce gaps as
 * a class: there is never a later nonce stuck behind an earlier one, so no gap
 * filler is needed. Throughput comes from the number of lanes (12 for the crank
 * process, R-SND-1), not from pipelining inside one.
 *
 * ONE SUBMIT:
 *   kill switch → lease → reconcile → (busy? refuse) → proof declared? →
 *   nonce = lowest free ≥ chain latest → simulate from the signer → explicit
 *   gas, price, balance → sign → JOURNAL (pending, out=1) → broadcast to every
 *   send endpoint → record what they said.
 *
 * RESOLUTION (`tick`, and `reconcile` before every submit and at open):
 *   1. a receipt for any of our hashes at that nonce, on ANY endpoint → included,
 *      verify the proving events, the siblings → replaced;
 *   2. else the chain's nonce has passed ours → look again for a receipt; if none
 *      appears within the grace period, a transaction this journal never signed
 *      took the nonce → replaced('foreign'), the lane HALTS and a critical alert
 *      fires: a second sender on this key (R-SND-1);
 *   3. else, T_DROP after the last broadcast: in a mempool and fairly priced →
 *      wait; not in any mempool → rebroadcast the SAME raw (same hash, so it can
 *      only ever land once); after maxRebroadcasts, or when the market price is
 *      above ours, or when it has sat too long → same-nonce REPLACEMENT with a
 *      fee bump (re-simulated; if the work now reverts, a 0-value self-send
 *      cancel fills the nonce instead).
 *
 * KEEPER_SEND off: nothing is signed or broadcast (no new work, no rebroadcast,
 * no replacement). Receipts are still read and the journal still resolves.
 */
import { randomUUID } from "node:crypto";
import type { RpcPool } from "../rpc/pool.ts";
import { AllEndpointsFailed } from "../rpc/errors.ts";
import type { Logger } from "../log/index.ts";
import { nullLogger } from "../log/index.ts";
import type { Store } from "../store/index.ts";
import type { Signer } from "../signer/index.ts";
import { SignerError } from "../signer/index.ts";
import { GasPlanner, GasRefusal, CANCEL_GAS } from "../gas/index.ts";
import { journalWorkQuarantined } from "../registry/quarantine.ts";
import type { GasRefusalReason } from "../gas/index.ts";
import { Journal } from "../journal/index.ts";
import type { JournalRow, SendStatus } from "../journal/index.ts";
import { verifyReceipt } from "../verify/index.ts";
import type { ProofRequirement, ReceiptLike, Verdict, VerifyResult } from "../verify/index.ts";
import { raiseAlert } from "../alerts/index.ts";
import { WalletLease, LeaseLost } from "./lease.ts";

export { WalletLease, LeaseHeld, LeaseLost } from "./lease.ts";

export interface Action {
  value?: bigint;
  module: string;
  kind: string;
  to: `0x${string}`;
  data: `0x${string}`;
  targets: string[];
  /** From ActionRegistry.proofFor: the events that prove this action did something. */
  proof: ProofRequirement[];
  /** Idempotency key for this send request; generated if absent. */
  actionId?: string;
}

export type RefusalReason = "send-off" | "lease-lost" | "halted" | "busy" | "no-proof-declared" | "rpc-unavailable" | GasRefusalReason;

export type SubmitResult =
  | { status: "refused"; reason: RefusalReason; detail: string }
  | { status: "submitted"; actionId: string; id: number; hash: string; nonce: number; send: SendStatus }
  /** Never reached a node; the nonce is free and the work may be retried anywhere. */
  | { status: "dropped"; actionId: string; id: number; hash: string; nonce: number };

export type ActionOutcome =
  | { state: "pending"; hash: string; nonce: number }
  | { state: "included"; hash: string; nonce: number; block: number; verdict: Verdict; proved: string[]; unproved: string[] }
  /** The nonce went to another transaction (a cancel, or one we never signed): the work was NOT done by us. */
  | { state: "replaced"; nonce: number; by: string }
  | { state: "dropped"; nonce: number }
  | { state: "unknown-action" };

export interface LaneOptions {
  /** T_DROP: time after the last broadcast with no receipt before the mempool is checked. */
  dropMs: number;
  /** Same-raw rebroadcasts of one row before a fee-bumped replacement. */
  maxRebroadcasts: number;
  /** Replacement price ≥ old × bumpPct / 100 (+1 wei). Nodes require ≥ 10%. */
  bumpPct: number;
  /** Replacements per nonce before the lane stops escalating and alerts. */
  maxReplacements: number;
  /** How long a passed nonce with no receipt is given before it is called foreign. */
  foreignGraceMs: number;
}

export const DEFAULT_LANE_OPTIONS: LaneOptions = {
  dropMs: 30_000,
  maxRebroadcasts: 2,
  bumpPct: 115,
  maxReplacements: 3,
  foreignGraceMs: 10_000,
};

export interface SemanticVerifier {
  validate(action: Action, wallet: string): void;
  /** Semantic execution at the final signed gas limit; mandatory for P9. */
  preflight?(action: Action, wallet: string, gas: bigint): Promise<void>;
  verify(receipt: ReceiptLike, proof: ProofRequirement[], kind: string): VerifyResult;
}

export interface LaneDeps {
  /** P9 is fail-closed without its semantic verifier, including after restart. */
  semanticVerifiers?: Readonly<Record<string, SemanticVerifier>>;
  store: Store;
  pool: RpcPool;
  journal: Journal;
  signer: Signer;
  gas: GasPlanner;
  lease: WalletLease;
  /** The kill switch, read live (maySend). */
  gate: (module: string) => boolean;
  log?: Logger;
  now?: () => number;
  options?: Partial<LaneOptions>;
  /** Fault injection for tests only: called after the journal insert, before the broadcast. */
  hooks?: { afterInsert?: (id: number) => void | Promise<void> };
}

const hexNum = (v: unknown): number => {
  if (typeof v !== "string" || !/^0x[0-9a-fA-F]+$/.test(v)) throw new Error(`not a quantity: ${String(v)}`);
  const n = Number.parseInt(v, 16);
  if (!Number.isSafeInteger(n)) throw new Error("quantity out of range");
  return n;
};

type LaneInternals = Required<Omit<LaneDeps, "hooks" | "options">> & { hooks: NonNullable<LaneDeps["hooks"]> };

/** The request stopped being pending while the lane read nonces; the apply transaction rolls back. */
class ResumeWithdrawn extends Error {}

export class Lane {
  readonly wallet: `0x${string}`;
  readonly #d: LaneInternals;
  readonly opts: LaneOptions;
  #queue: Promise<unknown> = Promise.resolve();
  #halted: string | undefined;
  /** The chain's nonce when foreign activity at idle was seen; becomes the floor on resume(). */
  #seenLatest: number | undefined;
  readonly stats = { submitted: 0, broadcasts: 0, rebroadcasts: 0, replacements: 0, cancels: 0, included: 0, dropped: 0, foreign: 0 };

  constructor(d: LaneDeps) {
    this.wallet = d.signer.address;
    this.#d = { now: Date.now, hooks: {}, ...d, log: (d.log ?? nullLogger).child({ wallet: this.wallet }) } as LaneInternals;
    this.opts = { ...DEFAULT_LANE_OPTIONS, ...d.options };
    if (this.opts.bumpPct < 110) throw new Error("bumpPct must be ≥ 110 (nodes refuse smaller replacement bumps)");
  }

  get halted(): string | undefined {
    return this.#halted;
  }

  /** Serialise every operation on this lane: one nonce sequence, one writer. */
  #serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.#queue.then(fn, fn);
    this.#queue = p.catch(() => undefined);
    return p;
  }

  #halt(why: string): void {
    if (!this.#halted) this.#d.log.error("lane halted", { why });
    this.#halted = why;
  }

  /** Take the lease, refuse to run if a second-sender alert is still firing, reconcile the journal. */
  open(): Promise<void> {
    return this.#serial(async () => {
      this.#d.lease.acquire();
      const a = this.#d.store.db.get<{ key: string }>("SELECT key FROM alerts WHERE key = ? AND state = 'firing'", this.#secondSenderKey());
      if (a) this.#halt("a second-sender alert is firing for this wallet; resolve it, then resume()");
      await this.#reconcile();
    });
  }

  /**
   * Operator action: clear a halt and resolve the second-sender alert. Nonces the
   * chain had consumed when the foreign activity was seen are acknowledged (the
   * floor), so the same evidence does not halt the lane again; new foreign
   * activity after this point still does.
   */
  resume(): void {
    if (this.#seenLatest !== undefined) this.#d.journal.raiseFloor(this.wallet, this.#seenLatest, "operator resume after second-sender halt");
    this.#seenLatest = undefined;
    this.#d.store.db.run("UPDATE alerts SET state = 'resolved' WHERE key = ?", this.#secondSenderKey());
    this.#halted = undefined;
  }

  close(): void {
    this.#d.lease.release();
  }

  #secondSenderKey(): string {
    return `second-sender:${this.#d.journal.chainId}:${this.wallet}`;
  }

  hasPending(): boolean {
    return this.#d.journal.pending(this.wallet).length > 0;
  }

  // ─────────────────────────────────────────────── submit

  submit(action: Action): Promise<SubmitResult> {
    return this.#serial(() => this.#submit(action));
  }

  async #submit(a: Action): Promise<SubmitResult> {
    const { journal, gas, signer, lease, pool, log } = this.#d;
    const refused = (reason: RefusalReason, detail: string): SubmitResult => ({ status: "refused", reason, detail });
    if (this.#halted) return refused("halted", this.#halted);
    if (!this.#d.gate(a.module)) return refused("send-off", "module/global SEND is off");
    if (!lease.held()) return refused("lease-lost", "this process does not hold the wallet lease");
    if ((a.value ?? 0n) < 0n) return refused("no-proof-declared", "negative native value");
    if ((a.value ?? 0n) > 0n && (a.module !== "ops" || a.kind !== "native-topup")) return refused("no-proof-declared", "native value requires explicit ops topup");
    if (a.proof.length === 0) return refused("no-proof-declared", `${a.module}/${a.kind} declares no proving event`);
    if (a.module === "p9" || a.kind === "native-topup" || (a.value ?? 0n) !== 0n || a.proof.some(p => p.semantic !== undefined)) {
      const verifier = this.#d.semanticVerifiers?.[a.module];
      if (!verifier) return refused("no-proof-declared", "semantic verifier not installed");
      try { verifier.validate(a, this.wallet); }
      catch (error) { return refused("no-proof-declared", String(error)); }
    }
    try {
      await this.#reconcile();
      if (this.#halted) return refused("halted", this.#halted);
      if (journal.pending(this.wallet).length > 0) return refused("busy", "the lane has an unresolved nonce");
      const latest = await this.#nonce("latest");
      // Nonces consumed beyond anything this journal ever signed: another sender used the key while the
      // lane was idle. (An empty journal takes the chain's count as its baseline: the key may have history.)
      const known = journal.maxNonce(this.wallet);
      if (known !== undefined && latest > Math.max(known + 1, journal.floor(this.wallet))) {
        this.#seenLatest = latest;
        this.#foreign(known + 1, `nonces ${known + 1}..${latest - 1} were consumed by transactions this journal never signed`);
        return refused("halted", this.#halted!);
      }
      const nonce = journal.nextNonce(this.wallet, latest);
      // A transaction we never journaled sitting in the mempool at our nonce: another sender, or a lost journal.
      const pendingCount = await this.#nonce("pending").catch(() => undefined);
      if (pendingCount !== undefined && pendingCount > nonce) {
        this.#foreign(nonce, `the mempool holds ${pendingCount - nonce} transaction(s) from this wallet at or after nonce ${nonce} that this journal never signed`);
        return refused("halted", this.#halted!);
      }
      const plan = await gas.plan({ from: this.wallet, to: a.to, data: a.data, value: a.value ?? 0n },
        a.module === "p9" ? { minGas: gas.limits.maxGas } : {});
      // P9 capped subcalls enforce gasleft guards. gasUsed × margin can be
      // below the gas needed to reach those guards even when the call is cheap.
      // Reserve the configured ceiling, then prove execution at that exact limit.
      if (a.module === "p9") {
        plan.gas = gas.limits.maxGas;
        plan.balance = await gas.assertFunded(this.wallet, plan.gas, plan.gasPrice, a.value ?? 0n);
        plan.maxCost = plan.gas * plan.gasPrice;
      }
      await this.#preflight(a, plan.gas);
      const signed = await signer.sign({ nonce, to: a.to, data: a.data, value: a.value ?? 0n, gas: plan.gas, gasPrice: plan.gasPrice },()=>this.#d.gate(a.module));
      if (!lease.held()) return refused("lease-lost", "lease lost while signing; the signed transaction was discarded unsent");
      const actionId = a.actionId ?? randomUUID();
      const id = journal.insert({
        wallet: this.wallet, nonce, hash: signed.hash, raw: signed.raw, targets: a.targets, module: a.module, kind: a.kind,
        actionId, to: a.to, data: a.data, value: a.value ?? 0n, gas: plan.gas, gasPrice: plan.gasPrice, proof: a.proof,
      });
      this.stats.submitted++;
      log.info("tx journaled", { nonce, hash: signed.hash, module: a.module, kind: a.kind, gas: plan.gas, gasPrice: plan.gasPrice, simulatedGas: plan.simulatedGas });
      await this.#d.hooks.afterInsert?.(id);
      const row = await this.#broadcast(id);
      if (row.state === "dropped") {
        // It never left. If the chain's nonce moved past it meanwhile, something we did not sign took it.
        const now = await this.#nonce("latest").catch(() => latest);
        if (now > nonce && journal.atNonce(this.wallet, nonce).every((r) => r.state !== "included"))
          this.#foreign(nonce, `nonce ${nonce} was consumed while our transaction was being refused`);
        return { status: "dropped", actionId, id, hash: signed.hash, nonce };
      }
      return { status: "submitted", actionId, id, hash: signed.hash, nonce, send: row.send_status };
    } catch (e) {
      if (e instanceof GasRefusal) {
        log.warn("send refused before signing", { reason: e.reason, detail: e.message, module: a.module, kind: a.kind });
        return refused(e.reason, e.message);
      }
      if (e instanceof SignerError && /kill switch/.test(e.message)) return refused("send-off", e.message);
      if (e instanceof AllEndpointsFailed) return refused("rpc-unavailable", e.message);
      throw e;
    }
  }

  async #nonce(tag: "latest" | "pending"): Promise<number> {
    return hexNum(await this.#d.pool.request("eth_getTransactionCount", [this.wallet, tag]));
  }

  /**
   * Broadcast one journaled row to every send endpoint and record the result.
   * Any acceptance, or the hash being visible anywhere, is "accepted". All
   * refusals on the FIRST broadcast (or no endpoint at all) means it never
   * reached a node: dropped. Anything else is unknown, and stays out.
   */
  async #broadcast(id: number): Promise<JournalRow> {
    const { journal, pool, log } = this.#d;
    const row = journal.get(id)!;
    if(!this.#d.gate(row.module) || !this.#d.lease.held())return row;
    const replies = await pool.broadcast(row.raw, row.hash);
    this.stats.broadcasts++;
    let status: SendStatus;
    let neverOut = false;
    if (replies.some((r) => r.kind === "accepted")) status = "accepted";
    else if (await this.#visible(row.hash)) status = "accepted";
    else if (replies.every((r) => r.kind === "refused")) {
      status = "rejected";
      neverOut = true;
    } else status = "unknown";
    journal.recordBroadcast(id, status, { neverOut });
    const after = journal.get(id)!;
    if (after.out === 0 && after.state === "pending") {
      journal.markDropped(id, replies.length === 0 ? "no send endpoint" : `refused by ${replies.length} endpoint(s): ${replies.map((r) => (r.kind === "refused" ? r.code : "?")).join(",")}`);
      this.stats.dropped++;
    }
    log.info("tx broadcast", { nonce: row.nonce, hash: row.hash, status, replies });
    return journal.get(id)!;
  }

  /** Is this hash in some node's mempool or chain? Failures count as "not seen". */
  async #visible(hash: string): Promise<boolean> {
    try {
      return (await this.#d.pool.findFirst("eth_getTransactionByHash", [hash])) !== null;
    } catch {
      return false;
    }
  }

  // ─────────────────────────────────────────────── resolution

  /** Heartbeat the lease and resolve what can be resolved. Safe to call any time. */
  tick(): Promise<{ pending: number; halted: string | undefined }> {
    return this.#serial(async () => {
      try {
        this.#d.lease.heartbeat();
      } catch (e) {
        if (e instanceof LeaseLost) this.#halt(e.message);
        else throw e;
      }
      await this.#reconcile();
      await this.#operatorResume();
      return { pending: this.#d.journal.pending(this.wallet).length, halted: this.#halted };
    });
  }

  /**
   * H17: apply a durable operator resume request (`requestLaneResume`, filed from
   * another process). Applied only when a second-sender alert is firing for this
   * wallet, this process holds the lease, none of our own transactions is
   * unresolved, and the live `latest` nonce equals the nonce the operator
   * acknowledged. Anything else refuses the request with what was observed; the
   * operator files a new one. An unavailable RPC leaves it pending for the next tick.
   */
  async #operatorResume(): Promise<void> {
    const { store, journal, lease, log } = this.#d;
    const req = store.db.get<{ id: number; ack_nonce: number; operator: string; reason: string }>(
      "SELECT id, ack_nonce, operator, reason FROM lane_resume_requests WHERE chain_id = ? AND wallet = ? AND state = 'pending' ORDER BY id LIMIT 1",
      journal.chainId, this.wallet);
    if (!req) return;
    const finish = (state: "applied" | "refused", detail: Record<string, unknown>) =>
      store.db.run("UPDATE lane_resume_requests SET state = ?, resolved_at = ?, detail = ? WHERE id = ? AND state = 'pending'",
        state, this.#d.now(), JSON.stringify(detail), req.id);
    const refuse = (why: string, detail: Record<string, unknown> = {}) => {
      finish("refused", { why, ...detail });
      log.warn("operator resume refused", { request: req.id, why, ...detail });
    };
    const firingAlert = store.db.get("SELECT key FROM alerts WHERE key = ? AND state = 'firing'", this.#secondSenderKey());
    if (!firingAlert) return refuse("no second-sender alert is firing for this wallet", { halted: this.#halted ?? null });
    if (!lease.held()) return refuse("this process does not hold the wallet lease");
    const own = journal.pending(this.wallet);
    if (own.length > 0) return refuse("this lane has unresolved transactions", { pendingNonces: own.map(r => r.nonce) });
    let latest: number, pending: number | undefined;
    try {
      latest = await this.#nonce("latest");
      pending = await this.#nonce("pending").catch(() => undefined);
    } catch (e) {
      log.warn("operator resume deferred: nonce unavailable", { request: req.id, error: String(e) });
      return;
    }
    if (latest !== req.ack_nonce) return refuse("acknowledged nonce does not match the chain", { ackNonce: req.ack_nonce, latest });
    // A foreign transaction still waiting in a mempool would consume the next nonce: not resolved yet.
    if (pending !== undefined && pending !== latest) return refuse("foreign transactions are still pending in the mempool", { latest, pending });
    // Re-check inside the write transaction: the operator may have cancelled the request, or the
    // alert state may have changed, while the nonce reads above were awaited.
    let applied: boolean;
    try {
      applied = store.tx(db => {
        if (!db.get("SELECT key FROM alerts WHERE key = ? AND state = 'firing'", this.#secondSenderKey())) return false;
        journal.raiseFloor(this.wallet, latest, `operator resume request ${req.id} by ${req.operator}: ${req.reason}`);
        db.run("UPDATE alerts SET state = 'resolved' WHERE key = ?", this.#secondSenderKey());
        if (finish("applied", { latest, pending: pending ?? null, previousHalt: this.#halted ?? null }).changes !== 1)
          throw new ResumeWithdrawn();
        return true;
      });
    } catch (e) {
      if (!(e instanceof ResumeWithdrawn)) throw e;
      applied = false;
    }
    if (!applied) {
      log.warn("operator resume not applied: request withdrawn or alert no longer firing", { request: req.id });
      return;
    }
    this.#halted = undefined;
    this.#seenLatest = undefined;
    log.warn("lane resumed by operator request", { request: req.id, operator: req.operator, floor: latest });
  }

  async #reconcile(): Promise<void> {
    const { journal } = this.#d;
    const rows = journal.pending(this.wallet);
    const byNonce = new Map<number, JournalRow[]>();
    for (const r of rows) byNonce.set(r.nonce, [...(byNonce.get(r.nonce) ?? []), r]);
    for (const [nonce, group] of [...byNonce].sort((a, b) => a[0] - b[0])) {
      try {
        await this.#resolveNonce(nonce, group);
      } catch (e) {
        // RPC down: leave it pending, try again next tick. Never guess an outcome.
        if (e instanceof AllEndpointsFailed) {
          this.#d.log.warn("reconcile deferred: rpc unavailable", { nonce, detail: e.message });
          return;
        }
        throw e;
      }
    }
  }

  async #resolveNonce(nonce: number, group: JournalRow[]): Promise<void> {
    const { journal, pool, lease, log } = this.#d;
    const now = this.#d.now();
    // 1. A receipt for any of our hashes at this nonce, on any endpoint.
    for (const r of [...group].reverse()) {
      const rc = await pool.findFirst<ReceiptLike & { transactionHash: string }>("eth_getTransactionReceipt", [r.hash]);
      if (rc) {
        if (rc.transactionHash.toLowerCase() !== r.hash.toLowerCase()) throw new Error("receipt transaction hash mismatch");
        this.#included(r, rc);
        return;
      }
    }
    // 2. Has the chain moved past this nonce?
    const latest = await this.#nonce("latest");
    if (latest > nonce) {
      const first = group[0]!.nonce_passed_at;
      if (first === null) {
        journal.setNoncePassed(this.wallet, nonce, now);
        log.info("nonce passed with no receipt yet; looking again next tick", { nonce, latest });
        return;
      }
      if (now - first < this.opts.foreignGraceMs) return;
      // The verdict rests on a negative, so every active endpoint must say "no receipt" (else this throws and defers).
      for (const r of group)
        if (await pool.findFirst("eth_getTransactionReceipt", [r.hash], { requireAll: true })) return; // next tick includes it
      this.#foreign(nonce, `nonce ${nonce} was consumed by a transaction this journal never signed (no receipt for any of ${group.length} hash(es) after ${now - first} ms)`);
      return;
    }
    if (group.some((r) => r.nonce_passed_at !== null)) journal.setNoncePassed(this.wallet, nonce, null);

    // 3. The nonce is free and nothing is included. Everything below broadcasts.
    const newest = group[group.length - 1]!;
    if (!this.#d.gate(newest.module) || this.#halted || !lease.held()) return;
    if (newest.broadcasts === 0) {
      // Journaled but never broadcast: the process died in between. Same raw, same hash.
      log.warn("journaled row was never broadcast (restart); broadcasting it now", { nonce, hash: newest.hash });
      await this.#rebroadcast(newest);
      return;
    }
    const since = now - (newest.last_broadcast_at ?? newest.created_at);
    if (since < this.opts.dropMs) return;
    const market = BigInt(await pool.request<string>("eth_gasPrice", []));
    const ourPrice = BigInt(newest.gas_price);
    const visible = await this.#visible(newest.hash);
    const age = now - group[0]!.created_at;
    const stale = age > this.opts.dropMs * (this.opts.maxRebroadcasts + 2);
    if (market > ourPrice || (visible && stale) || (!visible && newest.broadcasts > this.opts.maxRebroadcasts)) {
      await this.#replace(nonce, group, newest, market);
      return;
    }
    if (!visible) {
      await this.#rebroadcast(newest);
      return;
    }
    // In a mempool, fairly priced, not yet stale: wait.
  }

  async #rebroadcast(row: JournalRow): Promise<void> {
    this.stats.rebroadcasts++;
    this.#d.log.info("rebroadcast same raw", { nonce: row.nonce, hash: row.hash, broadcasts: row.broadcasts });
    await this.#broadcast(row.id);
  }

  async #preflight(action: Action, gas: bigint): Promise<void> {
    const verifier = this.#d.semanticVerifiers?.[action.module];
    if (action.module === "p9" && !verifier?.preflight)
      throw new GasRefusal("simulated-revert", "P9 requires final-gas semantic simulation");
    if (verifier) {
      verifier.validate(action, this.wallet);
      await verifier.preflight?.(action, this.wallet, gas);
    }
  }

  /** Same-nonce replacement with a fee bump. Re-simulates; a reverting action is replaced by a cancel. */
  async #replace(nonce: number, group: JournalRow[], newest: JournalRow, market: bigint): Promise<void> {
    const { journal, gas, signer, store, log } = this.#d;
    const replacements = group.filter((r) => r.replaces !== null).length;
    const old = BigInt(newest.gas_price);
    const bumped = [(old * BigInt(this.opts.bumpPct)) / 100n + 1n, (market * BigInt(Math.round(gas.limits.headroomPct * 100))) / 10_000n].reduce((a, b) => (a > b ? a : b));
    const stuck = (why: string) => {
      raiseAlert(store, log, `stuck:${journal.chainId}:${this.wallet}:${nonce}`, "warn", { nonce, why, gasPrice: newest.gas_price, market: market.toString() }, this.#d.now());
      return this.#rebroadcast(newest);
    };
    if (replacements >= this.opts.maxReplacements) return stuck(`${replacements} replacements already`);
    if (bumped > gas.limits.maxGasPriceWei) return stuck(`a bump to ${bumped} wei is above the ceiling ${gas.limits.maxGasPriceWei}`);
    let kind = newest.kind;
    let to = newest.to_addr as `0x${string}`;
    let data = newest.calldata as `0x${string}`;
    let value = BigInt(newest.value);
    let proof = newest.proof;
    let g: bigint;
    if (kind === "cancel") g = CANCEL_GAS;
    else if (journalWorkQuarantined(store.db, newest)) {
      // H22a/H22c: a replacement is a new signature. Work for a launch quarantined since it was
      // signed is not re-signed; the nonce is filled with a cancel instead.
      log.warn("quarantined work replaced by a cancel", { nonce, replaces: newest.hash, module: newest.module });
      kind = "cancel";
      to = this.wallet;
      data = "0x";
      value = 0n;
      proof = "[]";
      g = CANCEL_GAS;
    } else
      try {
        const sim = await gas.simulate({ from: this.wallet, to, data, value });
        const fresh = gas.gasFor(sim);
        g = fresh > BigInt(newest.gas) ? fresh : BigInt(newest.gas);
        if (newest.module === "p9") g = gas.limits.maxGas;
        await gas.assertExecutable({ from: this.wallet, to, data, value }, g);
        await this.#preflight({ module: newest.module, kind, to, data, value,
          targets: JSON.parse(newest.targets), proof: JSON.parse(proof) }, g);
      } catch (e) {
        if (!(e instanceof GasRefusal)) throw e;
        if (e.reason !== "simulated-revert") return stuck(e.message);
        // The work no longer applies (done by someone else, or the state moved). Fill the nonce instead.
        kind = "cancel";
        to = this.wallet;
        data = "0x";
        value = 0n;
        proof = "[]";
        g = CANCEL_GAS;
      }
    try {
      await gas.assertFunded(this.wallet, g, bumped, value);
    } catch (e) {
      if (e instanceof GasRefusal) return stuck(e.message);
      throw e;
    }
    const signed = await signer.sign({ nonce, to, data, value, gas: g, gasPrice: bumped },()=>this.#d.gate(newest.module));
    if (!this.#d.lease.held()) return;
    const id = journal.insert({
      wallet: this.wallet, nonce, hash: signed.hash, raw: signed.raw, targets: JSON.parse(newest.targets) as string[],
      module: newest.module, kind, actionId: newest.action_id, to, data, value, gas: g, gasPrice: bumped,
      proof: JSON.parse(proof) as ProofRequirement[], replaces: newest.id,
    });
    if (kind === "cancel") this.stats.cancels++;
    this.stats.replacements++;
    log.warn("same-nonce replacement", { nonce, replaces: newest.hash, hash: signed.hash, kind, gasPrice: bumped, was: old });
    await this.#d.hooks.afterInsert?.(id);
    await this.#broadcast(id);
  }

  #included(row: JournalRow, rc: ReceiptLike): void {
    const { journal, store, log } = this.#d;
    const proof = JSON.parse(row.proof) as ProofRequirement[];
    const requiresSemantic = row.module === "p9" || row.kind === "native-topup" || BigInt(row.value) !== 0n || proof.some(p => p.semantic !== undefined);
    const verifier = this.#d.semanticVerifiers?.[row.module];
    const v: VerifyResult = row.kind === "cancel" ? verifyReceipt(rc, proof, row.kind)
      : requiresSemantic
        ? verifier ? verifier.verify(rc, proof, row.kind)
          : { verdict: "no-proof", proved: [], unproved: JSON.parse(row.targets) as string[] }
        : verifyReceipt(rc, proof, row.kind);
    const block = hexNum(rc.blockNumber);
    journal.markIncluded(row.id, block, rc.status === "0x1" ? 1 : 0, v.verdict, { proved: v.proved, unproved: v.unproved, ...(v.details === undefined ? {} : { details: v.details }) });
    this.stats.included++;
    log.info("tx included", { nonce: row.nonce, hash: row.hash, block, verdict: v.verdict });
    if (v.verdict === "no-proof" || v.verdict === "partial")
      raiseAlert(store, log, `silent-noop:${row.module}:${row.kind}`, "warn",
        { hash: row.hash, verdict: v.verdict, unproved: v.unproved, note: "included and succeeded, but the proving event is missing" }, this.#d.now());
    else if (v.verdict === "reverted")
      raiseAlert(store, log, `reverted:${row.module}:${row.kind}`, "warn", { hash: row.hash, note: "simulation passed, execution reverted" }, this.#d.now());
  }

  #foreign(nonce: number, why: string): void {
    const { journal, store, log } = this.#d;
    const n = journal.markForeign(this.wallet, nonce);
    this.stats.foreign++;
    raiseAlert(store, log, this.#secondSenderKey(), "critical", { nonce, rowsReplaced: n, why }, this.#d.now());
    this.#halt(`second sender suspected: ${why}`);
  }

  // ─────────────────────────────────────────────── outcome for the caller

  outcome(actionId: string): ActionOutcome {
    const { journal } = this.#d;
    if (journal.byAction(actionId).length === 0) return { state: "unknown-action" };
    const o = journal.actionOutcome(actionId);
    const r = o.row!;
    switch (o.state) {
      case "pending":
        return { state: "pending", hash: r.hash, nonce: r.nonce };
      case "included": {
        const v = JSON.parse(r.verify ?? '{"proved":[],"unproved":[]}') as { proved: string[]; unproved: string[] };
        return { state: "included", hash: r.hash, nonce: r.nonce, block: r.block!, verdict: r.verdict!, proved: v.proved, unproved: v.unproved };
      }
      case "replaced":
        return { state: "replaced", nonce: r.nonce, by: r.state === "included" ? r.hash : (r.replaced_by ?? "?") };
      case "dropped":
        return { state: "dropped", nonce: r.nonce };
    }
  }
}

/**
 * The pool of lanes in one process. Every lane's lease is taken at open; if any
 * key is already held by a live process, open fails and nothing runs.
 */
export class SenderPool {
  readonly lanes: Lane[];
  #rr = 0;

  private constructor(lanes: Lane[]) {
    this.lanes = lanes;
  }

  static async open(
    deps: Omit<LaneDeps, "signer" | "lease" | "journal"> & { signers: Signer[]; chainId: number; leaseTtlMs: number },
  ): Promise<SenderPool> {
    const addrs = deps.signers.map((s) => s.address);
    if (new Set(addrs).size !== addrs.length) throw new Error("the same key is configured twice: one key, one lane (R-SND-1)");
    const journal = new Journal(deps.store, deps.chainId, deps.now);
    const lanes = deps.signers.map(
      (signer) =>
        new Lane({
          ...deps,
          signer,
          journal,
          lease: new WalletLease(deps.store, deps.chainId, signer.address, { ttlMs: deps.leaseTtlMs, ...(deps.now ? { now: deps.now } : {}) }),
        }),
    );
    const opened: Lane[] = [];
    try {
      for (const l of lanes) {
        await l.open();
        opened.push(l);
      }
    } catch (e) {
      for (const l of opened) l.close();
      throw e;
    }
    return new SenderPool(lanes);
  }

  /** The next idle lane (no unresolved nonce, not halted), round robin. */
  idleLane(): Lane | undefined {
    for (let i = 0; i < this.lanes.length; i++) {
      const l = this.lanes[(this.#rr + i) % this.lanes.length]!;
      if (!l.halted && !l.hasPending()) {
        this.#rr = (this.#rr + i + 1) % this.lanes.length;
        return l;
      }
    }
    return undefined;
  }

  async submit(a: Action): Promise<SubmitResult & { lane?: string }> {
    const l = this.idleLane();
    if (!l) return { status: "refused", reason: "busy", detail: "every lane has an unresolved nonce or is halted" };
    return { ...(await l.submit(a)), lane: l.wallet };
  }

  tick(): Promise<{ wallet: string; pending: number; halted: string | undefined }[]> {
    return Promise.all(this.lanes.map(async (l) => ({ wallet: l.wallet, ...(await l.tick()) })));
  }

  close(): void {
    for (const l of this.lanes) l.close();
  }
}
