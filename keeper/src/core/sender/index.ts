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
 *
 * AUDIT STEP 3a (2026-10-06):
 *  - A-2: a send reply that says the node already holds the transaction is an
 *    acceptance; a server error (-32603 …) may have forwarded it. Only a row whose
 *    first-ever attempt was refused everywhere is written off (journal.send_attempts).
 *  - A-1/H1: an inclusion is provisional until confirmed at `confirmDepth` (Arc: 1,
 *    it finalises each block as served). When the chain's count falls behind a
 *    nonce the journal holds as included, and every endpoint agrees the receipt is
 *    gone for `gapMs`, the row is RE-OPENED (same raw) and a critical `nonce-gap`
 *    alert fires; a gap with nothing of ours to re-open waits for an operator
 *    `fill-gap` request (scripts/lane-resume.ts). The lane never wedges silently.
 *  - A-4: a nonce written off as foreign is re-checked while the lane is halted; our
 *    own receipt appearing later revives the row and retracts the halt.
 *  - A-5: a malformed receipt is that endpoint's failure (RpcPool.findFirst `accept`).
 *  - B-1/G-5: the lease renews on its own timer (`startLeaseRenewal`); a lapsed lease
 *    nobody took is re-acquired with a warning; a lease another owner holds (or a
 *    deleted lease row) halts the lane with a critical `lease-lost` alert.
 *  - C-6/E-1, A-6/E-2: quarantine is re-checked just before signing and inside the
 *    journal insert; quarantined or superseded work that is not out yet, or must be
 *    re-sent, is replaced by a 0-value cancel at its nonce instead.
 */
import { randomUUID } from "node:crypto";
import type { RpcPool } from "../rpc/pool.ts";
import { AllEndpointsFailed, EndpointFailure } from "../rpc/errors.ts";
import type { Logger } from "../log/index.ts";
import { nullLogger } from "../log/index.ts";
import type { Store } from "../store/index.ts";
import type { Signer } from "../signer/index.ts";
import { SignerError } from "../signer/index.ts";
import { GasPlanner, GasRefusal, CANCEL_GAS } from "../gas/index.ts";
import { journalWorkQuarantined } from "../registry/quarantine.ts";
import { resolveAlert } from "../alerts/index.ts";
import type { GasRefusalReason } from "../gas/index.ts";
import { Journal } from "../journal/index.ts";
import type { JournalRow, SendStatus } from "../journal/index.ts";
import { verifyReceipt } from "../verify/index.ts";
import type { ProofRequirement, ReceiptLike, Verdict, VerifyResult } from "../verify/index.ts";
import { alertText, firing, raiseAlert } from "../alerts/index.ts";
import { WalletLease } from "./lease.ts";
import { nonceGapKey } from "./resume.ts";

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

export type RefusalReason = "send-off" | "lease-lost" | "halted" | "busy" | "no-proof-declared" | "rpc-unavailable" | "quarantined" | GasRefusalReason;

export type SubmitResult =
  | { status: "refused"; reason: RefusalReason; detail: string }
  | { status: "submitted"; actionId: string; id: number; hash: string; nonce: number; send: SendStatus }
  /** Audit B-L4 (step 3b): signed and journaled, but the broadcast was skipped (SEND switched off or the lease lost
   * between signing and sending). The row is pending: the lane broadcasts its same raw on a later tick, or cancels it.
   * Callers treat it as in flight, exactly like `submitted`; it is never retried elsewhere. */
  | { status: "journaled-unsent"; actionId: string; id: number; hash: string; nonce: number }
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
  /** A-1: blocks (including the receipt's) before an inclusion is settled. Arc finalises each block: 1. */
  confirmDepth: number;
  /** A-1: how long the chain's count must stay behind an included nonce, receipt gone everywhere, before re-opening it. */
  gapMs: number;
  /**
   * Run B13 item 9: an included send whose unproved targets the verifier explains as skipped (a P9 `CrankSkipped`: another
   * sender cranked first, or the state moved) is not a silent no-op; it is counted per target, and `skip-run:<module>:<target>`
   * (warn) fires once the run of consecutive skips reaches this many. A proved send for the target clears the run.
   */
  skipRunAlert: number;
}

/** Run B13 item 9: the default run of consecutive skipped sends of one target before `skip-run:<module>:<target>` fires. */
export const SKIP_RUN_ALERT_DEFAULT = 5;
export const SKIP_RUN_ALERT_MIN = 2, SKIP_RUN_ALERT_MAX = 1_000;
export const skipRunKey = (module: string, target: string) => `skip-run:${module}:${target}`;
/**
 * Run B13 item 9: one more skip in a target's run (`keeper_runtime`, under the alert's own key): at `threshold` the
 * condition alert is raised (warn: once, then on the usual backoff while the run goes on). Run B18 item 1: shared with the
 * add-on's duty, whose poke the preflight refused before signing, so both kinds of skip count toward one run.
 */
/**
 * Round 8 T8: end a skip run without a proved send (the work went away: done by another sender, or no longer due, so no
 * paid no-op is coming). Deletes the run and resolves its alert; true when there was a run.
 */
export function clearSkipRun(store: Store, key: string, now: number): boolean {
  if (store.db.run("DELETE FROM keeper_runtime WHERE key=?", key).changes === 0) return false;
  resolveAlert(store, key, now);
  return true;
}
export function recordSkipRun(store: Store, log: Logger, r: { key: string; module: string; target: string; threshold: number; reason: number; hash?: string | null | undefined; block?: number | null | undefined; detail?: string | null | undefined }, now: number): number {
  const prev = store.db.get<{ value: string }>("SELECT value FROM keeper_runtime WHERE key=?", r.key);
  const run = (prev ? Number((JSON.parse(prev.value) as { run: number }).run) : 0) + 1;
  store.db.run("INSERT INTO keeper_runtime(key,value,at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,at=excluded.at",
    r.key, JSON.stringify({ run, lastHash: r.hash ?? null, lastBlock: r.block ?? null, lastReason: r.reason, ...(r.detail ? { lastDetail: r.detail } : {}), since: prev ? (JSON.parse(prev.value) as { since?: number }).since ?? now : now }), now);
  log.info("send skipped on chain; retried at the next eligible block", { module: r.module, target: r.target, reason: r.reason, run, hash: r.hash ?? null });
  if (run >= r.threshold)
    raiseAlert(store, log, r.key, "warn", { module: r.module, target: r.target, run, threshold: r.threshold, lastHash: r.hash ?? null, lastReason: r.reason, ...(r.detail ? { lastDetail: r.detail } : {}),
      note: r.module === "addon"
        ? "this feed's pokes keep storing nothing: its pool's tick moves past maxDevTicks between the read and inclusion, or the recorder refuses. Each is retried next block; no gas is spent on one refused before signing. A long run ends in p9:addon-feed-stale: look at the pool and at addon.maxDevTicks"
        : "this target's sends keep being skipped on chain (another sender did the work first, or the state moved before inclusion); each one is retried at the next eligible block. A long run means paid no-ops: check what else cranks it" }, now);
  return run;
}

export const DEFAULT_LANE_OPTIONS: LaneOptions = {
  dropMs: 30_000,
  maxRebroadcasts: 2,
  bumpPct: 115,
  maxReplacements: 3,
  foreignGraceMs: 10_000,
  confirmDepth: 1,
  gapMs: 30_000,
  skipRunAlert: SKIP_RUN_ALERT_DEFAULT,
};

/** Review round 2 (H-2): an inclusion unsettled this long raises a critical alert. */
export const UNSETTLED_ALERT_MS = 600_000;

/** A-4: how far back foreign verdicts are re-checked while the lane is halted on them. */
export const FOREIGN_RECHECK_WINDOW_MS = 24 * 3_600_000;

/** Is `v` a mined receipt for `hash`? Anything else is the answering endpoint's failure (A-5). */
export const minedReceiptFor = (hash: string) => (v: unknown): boolean => {
  const rc = v as { transactionHash?: unknown; blockNumber?: unknown } | null;
  return typeof rc === "object" && rc !== null && typeof rc.transactionHash === "string" && rc.transactionHash.toLowerCase() === hash.toLowerCase()
    && typeof rc.blockNumber === "string" && /^0x[0-9a-fA-F]+$/.test(rc.blockNumber);
};

/** Thrown inside the journal insert when the work's launch was quarantined after the pre-sign check. */
class QuarantinedAtInsert extends Error {}

export interface SemanticVerifier {
  validate(action: Action, wallet: string): void;
  /** Semantic execution at the final signed gas limit; mandatory for P9. */
  preflight?(action: Action, wallet: string, gas: bigint): Promise<void>;
  verify(receipt: ReceiptLike, proof: ProofRequirement[], kind: string): VerifyResult;
}

export interface LaneDeps {
  /** Run B18 item 1: a module's own skip-run alert key and threshold, in place of `skip-run:<module>:<target>` and `skipRunAlert`. */
  skipRuns?: Readonly<Record<string, { key(target: string): string; threshold: number }>>;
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
  /**
   * KEEP-75: may this lane sign and send a CANCEL at all (global SEND on, the lane's own service allowed)? A pending row
   * of a module switched off in send.json is then filled with a cancel instead of wedging the lane every module shares.
   * Absent: such a row waits (the pre-KEEP-75 behaviour).
   */
  cancelGate?: () => boolean;
  /**
   * R2-K-5: is `module` switched off by the operator's own setting (send.json)? Only `true` lets KEEP-75 cancel; a gate
   * that is false for any other reason (a derived gate, a config read that failed) leaves the row waiting, and `null`
   * (the setting could not be read) also raises `module-switch-unread:<chain>:<wallet>`. Absent: never cancels.
   */
  switchedOff?: (module: string) => boolean | null;
  /**
   * RA-K-1: why `gate(module)` is closed, in the operator's terms, for the `module-gated:<chain>:<wallet>:<nonce>` alert.
   * Absent: the alert says only that the module's gate is closed.
   */
  gateReason?: (module: string) => string;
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
  /** Why the lane is halted: a second-sender verdict (re-checked, A-4), a lost lease, or idle foreign activity. */
  #haltKind: "second-sender" | "lease" | "idle-foreign" | undefined;
  /** A-1: nonce → when the chain's count was first seen behind an included row there. */
  readonly #gapSince = new Map<number, number>();
  #foreignCheckedAt = 0;
  #renewTimer: NodeJS.Timeout | undefined;
  /** Run B13 item 8: close() released the lease; the lane signs, broadcasts, renews and alerts nothing after it. */
  #closed = false;
  /** The chain's nonce when foreign activity at idle was seen; becomes the floor on resume(). */
  #seenLatest: number | undefined;
  readonly stats = { submitted: 0, broadcasts: 0, rebroadcasts: 0, replacements: 0, cancels: 0, included: 0, dropped: 0, foreign: 0 };

  constructor(d: LaneDeps) {
    this.wallet = d.signer.address;
    this.#d = { now: Date.now, hooks: {}, ...d, log: (d.log ?? nullLogger).child({ wallet: this.wallet }) } as LaneInternals;
    this.opts = { ...DEFAULT_LANE_OPTIONS, ...d.options };
    if (this.opts.bumpPct < 110) throw new Error("bumpPct must be ≥ 110 (nodes refuse smaller replacement bumps)");
    if (!Number.isInteger(this.opts.skipRunAlert) || this.opts.skipRunAlert < SKIP_RUN_ALERT_MIN || this.opts.skipRunAlert > SKIP_RUN_ALERT_MAX)
      throw new Error(`skipRunAlert must be a whole number from ${SKIP_RUN_ALERT_MIN} to ${SKIP_RUN_ALERT_MAX}`);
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

  #halt(why: string, kind: "second-sender" | "lease" | "idle-foreign"): void {
    if (!this.#halted) this.#d.log.error("lane halted", { why });
    this.#halted = why;
    this.#haltKind = kind;
  }

  /** Take the lease, refuse to run if a second-sender alert is still firing, reconcile the journal. */
  open(): Promise<void> {
    return this.#serial(async () => {
      this.#d.lease.acquire();
      const a = this.#d.store.db.get<{ key: string }>("SELECT key FROM alerts WHERE key = ? AND state = 'firing'", this.#secondSenderKey());
      if (a) this.#halt("a second-sender alert is firing for this wallet; resolve it, then resume()", "second-sender");
      await this.#reconcile();
    });
  }

  /**
   * B-1: renew the lease on its own timer, off the serial queue, so slow RPC in
   * a submit or a tick can never outlast the TTL. Idempotent; stopped by close().
   */
  startLeaseRenewal(intervalMs = Math.max(1_000, Math.floor(this.#d.lease.ttlMs / 4))): void {
    if (this.#renewTimer || this.#closed) return;
    this.#renewTimer = setInterval(() => {
      try {
        if (this.#haltKind !== "lease") this.#renewLease();
      } catch (e) {
        this.#d.log.warn("lease renewal failed; retrying on the next timer", { error: String(e) });
      }
    }, intervalMs);
    this.#renewTimer.unref();
  }

  /**
   * Renew now. A lapsed lease nobody took is re-acquired with a warning; a lease
   * another owner holds, or whose row is gone, halts the lane with a critical
   * alert (G-5): it must not sign, and that must not be silent.
   */
  #renewLease(): boolean {
    const { lease, store, log } = this.#d;
    // Run B13 item 8: a closed lane released its lease itself; its row being gone is not a loss to alert.
    if (this.#closed) return false;
    const r = lease.renew();
    if (r.status === "renewed") return true;
    const chain = this.#d.journal.chainId;
    if (r.status === "reacquired") {
      raiseAlert(store, log, `lease-lapsed:${chain}:${this.wallet}`, "warn",
        { lapsedMs: r.lapsedMs, ttlMs: lease.ttlMs, note: "the lease heartbeat lapsed with no other owner; re-acquired (event loop stall, sleep or clock step)" }, this.#d.now(), { event: true });
      return true;
    }
    raiseAlert(store, log, `lease-lost:${chain}:${this.wallet}`, "critical",
      { holder: r.holder, note: r.holder ? "another process holds this wallet's lease: two senders on one key (R-SND-1); this lane stopped" : "this wallet's lease row was removed; this lane stopped. Restart the service once no other process signs for the wallet" }, this.#d.now());
    this.#halt(r.holder ? `lease on ${this.wallet} was lost to ${r.holder.owner} (pid ${r.holder.pid} on ${r.holder.host})` : `lease on ${this.wallet} was lost: its row was removed while held`, "lease");
    return false;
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
    resolveAlert(this.#d.store, this.#secondSenderKey(), this.#d.now());
    this.#halted = undefined;
    this.#haltKind = undefined;
  }

  /**
   * Release the lease. Safe to call more than once and on every exit path (B-3). Run B13 item 8: called from the
   * shutdown signal itself, before the loops drain, so a lane busy in an RPC call during an outage still gives its
   * lease up at once (not after the drain window and a SIGKILL, when it was left for the TTL, about a minute). A
   * closed lane refuses every submit, renews nothing and raises no lease-lost; a submit or tick already in flight
   * finds the lease gone before it signs or broadcasts (assertHeld / held()), as any lost lease.
   */
  close(): void {
    if (this.#renewTimer) clearInterval(this.#renewTimer);
    this.#renewTimer = undefined;
    this.#closed = true;
    this.#d.lease.release();
  }

  get closed(): boolean {
    return this.#closed;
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
    if (this.#closed) return refused("lease-lost", "the lane is closed: its lease was released at shutdown");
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
      // A-3 (step 3b): the head the pool had seen when this nonce was chosen. If the chain's count at THIS block already
      // passes the nonce, it was consumed before we signed (a stale-low read), not by a sender racing us.
      const signedHead = pool.headHighWater();
      // Nonces consumed beyond anything this journal ever signed: another sender used the key while the
      // lane was idle. (An empty journal takes the chain's count as its baseline: the key may have history.)
      const known = journal.maxNonce(this.wallet);
      if (known !== undefined && latest > Math.max(known + 1, journal.floor(this.wallet))) {
        this.#seenLatest = latest;
        this.#foreign(known + 1, `nonces ${known + 1}..${latest - 1} were consumed by transactions this journal never signed`, "idle-foreign");
        return refused("halted", this.#halted!);
      }
      const nonce = journal.nextNonce(this.wallet, latest);
      // A transaction we never journaled sitting in the mempool at our nonce: another sender, or a lost journal.
      const pendingCount = await this.#nonce("pending").catch(() => undefined);
      if (pendingCount !== undefined && pendingCount > nonce) {
        this.#foreign(nonce, `the mempool holds ${pendingCount - nonce} transaction(s) from this wallet at or after nonce ${nonce} that this journal never signed`, "idle-foreign");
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
      // C-6/E-1: the launch may have been quarantined while this submit awaited RPC. Re-check at the choke point.
      const workRow = { module: a.module, to_addr: a.to, targets: JSON.stringify(a.targets), proof: JSON.stringify(a.proof) };
      if (journalWorkQuarantined(this.#d.store.db, workRow)) return refused("quarantined", `${a.module}/${a.kind}: its launch is quarantined now; nothing was signed`);
      // B-1: sign only with a freshly renewed lease (never one that lapsed during the RPC above and was taken).
      if (!this.#renewLease()) return refused("lease-lost", this.#halted ?? "lease lost before signing");
      const signed = await signer.sign({ nonce, to: a.to, data: a.data, value: a.value ?? 0n, gas: plan.gas, gasPrice: plan.gasPrice },()=>this.#d.gate(a.module));
      if (!lease.held()) return refused("lease-lost", "lease lost while signing; the signed transaction was discarded unsent");
      const actionId = a.actionId ?? randomUUID();
      let id: number;
      try {
        id = journal.insert({
          wallet: this.wallet, nonce, hash: signed.hash, raw: signed.raw, targets: a.targets, module: a.module, kind: a.kind,
          actionId, to: a.to, data: a.data, value: a.value ?? 0n, gas: plan.gas, gasPrice: plan.gasPrice, proof: a.proof,
          ...(signedHead > 0 ? { signedHead } : {}),
        }, { check: (db) => { if (journalWorkQuarantined(db, workRow)) throw new QuarantinedAtInsert(); } });
      } catch (e) {
        if (e instanceof QuarantinedAtInsert) return refused("quarantined", `${a.module}/${a.kind}: quarantined while signing; the signed transaction was discarded unsent`);
        throw e;
      }
      this.stats.submitted++;
      log.info("tx journaled", { nonce, hash: signed.hash, module: a.module, kind: a.kind, gas: plan.gas, gasPrice: plan.gasPrice, simulatedGas: plan.simulatedGas });
      await this.#d.hooks.afterInsert?.(id);
      const row = await this.#broadcast(id);
      if (row.state === "dropped") {
        // It never left. If the chain's nonce moved past it meanwhile, something we did not sign took it.
        const now = await this.#nonce("latest").catch(() => latest);
        const rows = journal.atNonce(this.wallet, nonce);
        if (now > nonce && rows.every((r) => r.state !== "included")) {
          // A-3: consumed before we signed (our own stale read of a key with history) is not a second sender.
          const verdict = await this.#consumedBeforeSigning(nonce, rows);
          if (verdict === "history") log.warn("A-3: nonce was consumed before signing (stale-low count read); not a second sender", { nonce });
          else this.#foreign(nonce, `nonce ${nonce} was consumed while our transaction was being refused`, "second-sender");
        }
        return { status: "dropped", actionId, id, hash: signed.hash, nonce };
      }
      if (row.broadcasts === 0 && row.send_attempts === 0) {
        log.warn("signed and journaled, but not broadcast: sending was switched off or the lease was lost", { nonce, hash: signed.hash });
        return { status: "journaled-unsent", actionId, id, hash: signed.hash, nonce };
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
   * Any acceptance, or the hash being visible anywhere, is "accepted". No send
   * endpoint at all on the first attempt means nothing left the process:
   * dropped. Every endpoint refusing the FIRST attempt is "rejected" and the row
   * stays out until #resolveNonce verifies the negative after `dropMs` (A-2
   * round 1: a gateway can forward a transaction and still answer -32000).
   * Anything else is unknown, and stays out.
   */
  async #broadcast(id: number): Promise<JournalRow> {
    const { journal, pool, log } = this.#d;
    const row = journal.get(id)!;
    if(!this.#sendGate(row) || !this.#d.lease.held())return row;
    // A-2: recorded BEFORE the raw leaves the process. A crash between the send and the record below
    // leaves an attempt with no recorded broadcast, and that row can never be written off as dropped.
    const priorAttempts = journal.noteSendAttempt(id);
    const replies = await pool.broadcast(row.raw, row.hash);
    this.stats.broadcasts++;
    let status: SendStatus;
    let neverOut = false;
    if (replies.some((r) => r.kind === "accepted")) status = "accepted";
    else if (await this.#visible(row.hash)) status = "accepted";
    // "nonce too low": consumed by THIS transaction (its receipt exists) is an acceptance, not a refusal.
    else if (replies.some((r) => r.kind === "refused" && r.nonceLow === true) && (await this.#receipt(row.hash).catch(() => null))) status = "accepted";
    else if (replies.every((r) => r.kind === "refused")) {
      status = "rejected";
      neverOut = priorAttempts === 0 && replies.length === 0;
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

  /** A mined receipt for `hash` on any endpoint (malformed answers skipped), or null. */
  #receipt(hash: string, o: { requireAll?: boolean } = {}): Promise<(ReceiptLike & { transactionHash: string }) | null> {
    return this.#d.pool.findFirst<ReceiptLike & { transactionHash: string }>("eth_getTransactionReceipt", [hash], { ...o, accept: minedReceiptFor(hash) });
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
      if (this.#closed) return { pending: this.#d.journal.pending(this.wallet).length, halted: this.#halted };
      if (this.#haltKind !== "lease") this.#renewLease();
      await this.#reconcile();
      if (this.#haltKind === "second-sender") await this.#recheckForeign();
      await this.#operatorResume();
      return { pending: this.#d.journal.pending(this.wallet).length, halted: this.#halted };
    });
  }

  /**
   * A-4: while halted on a second-sender verdict, look again for our own receipts
   * at the nonces written off as foreign. A receipt that appears (it lagged on
   * every endpoint) revives the row as included. When every such verdict in the
   * window is explained, the chain's count is within what this journal signed,
   * and no unknown transaction waits in a mempool, the halt is retracted.
   */
  async #recheckForeign(): Promise<void> {
    const { journal, store, log } = this.#d;
    const now = this.#d.now();
    if (now - this.#foreignCheckedAt < this.opts.foreignGraceMs) return;
    this.#foreignCheckedAt = now;
    const alert = store.db.get<{ payload: string }>("SELECT payload FROM alerts WHERE key = ? AND state = 'firing'", this.#secondSenderKey());
    const alertNonce = alert ? (JSON.parse(alert.payload) as { nonce?: unknown }).nonce : undefined;
    try {
      for (const r of journal.foreignSince(this.wallet, now - FOREIGN_RECHECK_WINDOW_MS)) {
        const rc = await this.#receipt(r.hash);
        if (rc) {
          log.warn("a nonce written off as foreign was our own inclusion (its receipt lagged); revived", { nonce: r.nonce, hash: r.hash });
          this.#included(r, rc);
        }
      }
      if (journal.foreignSince(this.wallet, now - FOREIGN_RECHECK_WINDOW_MS).length > 0) return;
      // The alert must name a nonce whose row is now our own inclusion: idle-time evidence (no row) is never retracted.
      if (typeof alertNonce !== "number" || !journal.atNonce(this.wallet, alertNonce).some((r) => r.state === "included")) return;
      const latest = await this.#nonce("latest");
      const pending = await this.#nonce("pending").catch(() => latest);
      const known = journal.maxNonce(this.wallet) ?? -1;
      if (latest > Math.max(known + 1, journal.floor(this.wallet)) || pending > latest) return;
    } catch (e) {
      if (e instanceof AllEndpointsFailed) return;
      throw e;
    }
    resolveAlert(store, this.#secondSenderKey(), now);
    log.warn("second-sender halt retracted: every nonce written off as foreign was our own inclusion", { nonce: alertNonce });
    this.#halted = undefined;
    this.#haltKind = undefined;
    this.#seenLatest = undefined;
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
    const req = store.db.get<{ id: number; ack_nonce: number; operator: string; reason: string; kind: "resume" | "fill-gap" }>(
      "SELECT id, ack_nonce, operator, reason, kind FROM lane_resume_requests WHERE chain_id = ? AND wallet = ? AND state = 'pending' ORDER BY id LIMIT 1",
      journal.chainId, this.wallet);
    if (!req) return;
    if (req.kind === "fill-gap") return this.#operatorFillGap(req);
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
        resolveAlert(store, this.#secondSenderKey(), this.#d.now());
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
    this.#haltKind = undefined;
    this.#seenLatest = undefined;
    log.warn("lane resumed by operator request", { request: req.id, operator: req.operator, floor: latest });
  }

  nonceGapKey(nonce: number): string {
    return nonceGapKey(this.#d.journal.chainId, this.wallet, nonce);
  }

  /**
   * A-1 operator path: fill the gap a firing `nonce-gap` alert names. Applied only
   * while that alert fires, this process holds the lease, sending is on, and the
   * live `latest` still equals the gap nonce. Our own row there is re-opened (same
   * raw); with none, a 0-value self-send cancel fills the nonce, so the work queued
   * behind it can mine. Anything else refuses the request with what was observed.
   */
  async #operatorFillGap(req: { id: number; ack_nonce: number; operator: string; reason: string }): Promise<void> {
    const { store, journal, lease, log, gas, signer } = this.#d;
    const now = this.#d.now();
    const finish = (state: "applied" | "refused", detail: Record<string, unknown>) =>
      store.db.run("UPDATE lane_resume_requests SET state = ?, resolved_at = ?, detail = ? WHERE id = ? AND state = 'pending'", state, now, JSON.stringify(detail), req.id);
    const refuse = (why: string, detail: Record<string, unknown> = {}) => {
      finish("refused", { why, ...detail });
      log.warn("operator fill-gap refused", { request: req.id, why, ...detail });
    };
    const n = req.ack_nonce;
    if (!store.db.get("SELECT key FROM alerts WHERE key = ? AND state = 'firing'", this.nonceGapKey(n))) return refuse("no nonce-gap alert is firing for this wallet and nonce");
    if (this.#halted) return refuse("the lane is halted; resolve that first", { halted: this.#halted });
    if (!lease.held()) return refuse("this process does not hold the wallet lease");
    const behind = journal.pending(this.wallet);
    const module = behind[0]?.module;
    if (!module || !this.#d.gate(module)) return refuse("sending is off for the work waiting behind the gap", { module: module ?? null });
    let latest: number;
    try {
      latest = await this.#nonce("latest");
    } catch (e) {
      log.warn("operator fill-gap deferred: nonce unavailable", { request: req.id, error: String(e) });
      return;
    }
    if (latest !== n) return refuse("the chain's nonce is not at the gap", { gap: n, latest });
    if (journal.reopen(this.wallet, n, `re-opened by operator fill-gap request ${req.id}`) > 0) {
      finish("applied", { reopened: n, latest });
      log.warn("nonce gap re-opened by operator request", { request: req.id, nonce: n, operator: req.operator });
      return;
    }
    if (journal.atNonce(this.wallet, n).some((r) => r.state === "pending" || r.state === "included")) return refuse("our own row already occupies the gap nonce", { gap: n });
    try {
      const price = await gas.market();
      const gasPrice = (price * BigInt(Math.round(gas.limits.headroomPct * 100))) / 10_000n;
      await gas.assertFunded(this.wallet, CANCEL_GAS, gasPrice, 0n);
      if (!this.#renewLease()) return refuse("lease lost before signing");
      const signed = await signer.sign({ nonce: n, to: this.wallet, data: "0x", value: 0n, gas: CANCEL_GAS, gasPrice }, () => this.#d.gate(module));
      const id = journal.insert({ wallet: this.wallet, nonce: n, hash: signed.hash, raw: signed.raw, targets: [], module, kind: "cancel",
        actionId: randomUUID(), to: this.wallet, data: "0x", value: 0n, gas: CANCEL_GAS, gasPrice, proof: [] }, { gapFill: true });
      finish("applied", { cancel: signed.hash, nonce: n, latest });
      this.stats.cancels++;
      log.warn("nonce gap filled with a cancel by operator request", { request: req.id, nonce: n, hash: signed.hash, operator: req.operator });
      await this.#broadcast(id);
    } catch (e) {
      if (e instanceof GasRefusal) return refuse(e.message);
      if (e instanceof AllEndpointsFailed) return;
      throw e;
    }
  }

  async #reconcile(): Promise<void> {
    const { journal } = this.#d;
    const rows = journal.pending(this.wallet);
    const byNonce = new Map<number, JournalRow[]>();
    for (const r of rows) byNonce.set(r.nonce, [...(byNonce.get(r.nonce) ?? []), r]);
    try {
      for (const [nonce, group] of [...byNonce].sort((a, b) => a[0] - b[0])) await this.#resolveNonce(nonce, group);
      // RA-K-1: a module-gated alert ends when its nonce resolves (included, written off, filled by a cancel).
      const open = new Set(journal.pending(this.wallet).map((r) => r.nonce));
      for (const a of firing(this.#d.store, this.#gatedKey(0).slice(0, -1)))
        if (!open.has(Number(a.key.slice(a.key.lastIndexOf(":") + 1)))) resolveAlert(this.#d.store, a.key, this.#d.now());
      const unsettled = journal.unsettled(this.wallet);
      if (unsettled.length > 0) await this.#settle(unsettled);
      if (journal.pending(this.wallet).length > 0 || unsettled.length > 0) await this.#checkGap();
    } catch (e) {
      // RPC down: leave it pending, try again next tick. Never guess an outcome.
      if (e instanceof AllEndpointsFailed) {
        this.#d.log.warn("reconcile deferred: rpc unavailable", { detail: e.message });
        return;
      }
      throw e;
    }
  }

  /**
   * A-1: settle inclusions whose receipt is still there `confirmDepth` blocks on
   * AND is corroborated: two endpoints (or the only one answering) report it in
   * the same block. Until then planners treat the work as in flight, so a faulty
   * endpoint's receipt alone can never free the work for another lane.
   */
  async #settle(rows: JournalRow[]): Promise<void> {
    const { journal, log, pool, store } = this.#d;
    const head = await pool.blockNumber();
    const now = this.#d.now();
    const unsettledKey = (n: number) => `unsettled:${journal.chainId}:${this.wallet}:${n}`;
    rows: for (const r of rows) {
      if (now - r.updated_at >= UNSETTLED_ALERT_MS)
        raiseAlert(store, log, unsettledKey(r.nonce), "critical", { nonce: r.nonce, hash: r.hash, block: r.block, sinceMs: now - r.updated_at,
          note: "an inclusion is still not corroborated by a second endpoint; its targets stay in flight. Check that every read endpoint serves receipts." }, now);
      if (head < r.block! + this.opts.confirmDepth - 1) continue;
      const c = await pool.receiptAgreement(r.hash, r.block!);
      if (c.moved !== undefined && c.agree === 0) {
        log.warn("inclusion moved to another block; settling waits for its depth", { nonce: r.nonce, hash: r.hash, was: r.block, now: c.moved });
        store.db.run("UPDATE tx_journal SET block = ?, updated_at = ? WHERE id = ? AND state = 'included'", c.moved, now, r.id);
        continue;
      }
      if (c.agree >= Math.min(2, c.answered) && c.agree > 0) {
        journal.settle(r.id, r.block!);
        resolveAlert(store, unsettledKey(r.nonce), now);
        continue;
      }
      if (c.agree > 0) continue;
      // Review round 2 (H-2): no endpoint has it any more. If one of its own same-nonce siblings (a fee bump or
      // a cancel it was recorded as beating) has a receipt, that sibling won: move the inclusion to it.
      for (const s of journal.atNonce(this.wallet, r.nonce)) {
        if (s.id === r.id || s.state !== "replaced" || s.replaced_by !== r.hash) continue;
        const rc = await this.#receipt(s.hash);
        if (!rc) continue;
        log.warn("a provisional inclusion lost to its own same-nonce sibling; the inclusion moves to the sibling", { nonce: r.nonce, was: r.hash, now: s.hash });
        this.#included(s, rc, { demote: r.id });
        resolveAlert(store, unsettledKey(r.nonce), now);
        continue rows;
      }
    }
  }

  /**
   * A-1/H1: the chain's count `latest` is behind a nonce this journal holds as
   * included. If the receipt is gone on EVERY endpoint for `gapMs`, the inclusion
   * left the canonical chain: re-open it (same raw, so at most one transaction can
   * land at that nonce) and raise a critical `nonce-gap`. If nothing of ours sits
   * at the gap (the lane waits behind a nonce it never signed), raise the same
   * alert for an operator `fill-gap` request. A receipt anywhere means a lagging
   * count, not a gap.
   */
  async #checkGap(): Promise<void> {
    const { journal, store, log } = this.#d;
    const now = this.#d.now();
    const latest = await this.#nonce("latest");
    const rows = journal.atNonce(this.wallet, latest);
    const ours = rows.filter((r) => r.state === "included" || (r.state === "replaced" && r.replaced_by !== "foreign"));
    const lowestPending = journal.pending(this.wallet)[0]?.nonce;
    const waiting = lowestPending !== undefined && lowestPending > latest;
    for (const n of [...this.#gapSince.keys()]) if (n !== latest) this.#gapSince.delete(n);
    if (!rows.some((r) => r.state === "included") && !(waiting && !rows.some((r) => r.state === "pending"))) {
      this.#gapSince.delete(latest);
      return;
    }
    const first = this.#gapSince.get(latest) ?? now;
    this.#gapSince.set(latest, first);
    if (now - first < this.opts.gapMs) return;
    for (const r of ours) if (await this.#receipt(r.hash, { requireAll: true })) {
      this.#gapSince.delete(latest);
      return; // a lagging count: the inclusion is still there
    }
    const reopened = journal.reopen(this.wallet, latest, `re-opened: chain nonce ${latest} behind the journal for ${now - first} ms, receipt gone on every endpoint`);
    this.#gapSince.delete(latest);
    raiseAlert(store, log, this.nonceGapKey(latest), "critical", reopened > 0
      ? { nonce: latest, action: "re-opened", rows: reopened, note: "an inclusion left the canonical chain; its same raw is being re-sent. Resolves when the nonce settles." }
      : { nonce: latest, action: "operator", waitingNonce: lowestPending ?? null,
          note: "the chain's nonce is behind work this lane waits on, and nothing this journal signed sits at the gap. File: scripts/lane-resume.ts --fill-gap (HANDOFF H24)." }, now);
  }

  async #resolveNonce(nonce: number, group: JournalRow[]): Promise<void> {
    const { journal, pool, lease, log } = this.#d;
    const now = this.#d.now();
    // 1. A receipt for any of our hashes at this nonce, on any endpoint (a malformed answer is skipped, A-5).
    for (const r of [...group].reverse()) {
      const rc = await this.#receipt(r.hash);
      if (rc) {
        this.#included(r, rc);
        return;
      }
    }
    // 2. Has the chain moved past this nonce?
    const latest = await this.#nonce("latest");
    if (latest > nonce) {
      // A-3 (step 3b): the nonce was consumed before these rows were signed (a stale-low count read on a key with
      // history the journal lacks): write them off and plan the work again; no second-sender halt.
      if ((await this.#consumedBeforeSigning(nonce, group)) === "history") {
        const n = journal.markStale(this.wallet, nonce, `stale-low nonce read: nonce ${nonce} was consumed before signing`);
        resolveAlert(this.#d.store, `stuck:${journal.chainId}:${this.wallet}:${nonce}`, now);
        log.warn("A-3: nonce consumed before signing (stale-low count read); rows written off, not a second sender", { nonce, rows: n });
        return;
      }
      const first = group[0]!.nonce_passed_at;
      if (first === null) {
        journal.setNoncePassed(this.wallet, nonce, now);
        log.info("nonce passed with no receipt yet; looking again next tick", { nonce, latest });
        return;
      }
      if (now - first < this.opts.foreignGraceMs) return;
      // The verdict rests on a negative, so every active endpoint must say "no receipt" (else this throws and defers).
      for (const r of group)
        if (await this.#receipt(r.hash, { requireAll: true })) return; // next tick includes it
      this.#foreign(nonce, `nonce ${nonce} was consumed by a transaction this journal never signed (no receipt for any of ${group.length} hash(es) after ${now - first} ms)`, "second-sender");
      return;
    }
    if (group.some((r) => r.nonce_passed_at !== null)) journal.setNoncePassed(this.wallet, nonce, null);

    // 3. The nonce is free and nothing is included. Everything below broadcasts.
    const newest = group[group.length - 1]!;
    // A-2: a row whose only attempt every endpoint refused is written off only once the negative is
    // verified: dropMs later, the nonce still free (above), no receipt (step 1), and EVERY endpoint
    // answering that it does not hold the hash. An endpoint that cannot answer defers the decision.
    if (group.length === 1 && newest.send_status === "rejected" && newest.broadcasts === 1 && newest.send_attempts === 1) {
      if (now - (newest.last_broadcast_at ?? newest.created_at) < this.opts.dropMs) return;
      if (await pool.findFirst("eth_getTransactionByHash", [newest.hash], { requireAll: true }) === null
        && journal.writeOff(newest.id, `refused by every endpoint; not held anywhere ${now - (newest.last_broadcast_at ?? newest.created_at)} ms later`)) {
        this.stats.dropped++;
        log.info("refused transaction written off: verified never held", { nonce, hash: newest.hash });
        return;
      }
    }
    // KEEP-75: a module switched off in send.json does not wedge the lane: its pending work is not re-sent (that would
    // defeat the switch), its nonce is filled with a cancel when sending is otherwise on (cancelGate).
    // R2-K-5: only the operator's explicit OFF cancels; a gate closed for any other reason (a derived gate, a config read
    // that failed or timed out) leaves the row waiting, as before KEEP-75, and an unreadable setting is alerted.
    // RA-K-1: a cancel the lane has already decided on (quarantined, superseded or switched-off work) is never blocked by
    // the module gate: it follows cancelGate only (#sendGate, the same rule as at broadcast time).
    // A work row whose gate is closed without an explicit OFF waits, and is alerted per nonce (`module-gated`).
    let switchedOff = false;
    if (newest.kind === "cancel") {
      if (!this.#sendGate(newest)) return;
    } else if (!this.#d.gate(newest.module)) {
      const off = this.#d.switchedOff?.(newest.module);
      const unread = `module-switch-unread:${journal.chainId}:${this.wallet}`;
      if (off === null)
        raiseAlert(this.#d.store, log, unread, "warn", { nonce, module: newest.module, hash: newest.hash,
          note: "the module's gate is closed but send.json could not be read; its pending transaction is left alone (never cancelled on a failed read)" }, now);
      else if (off !== undefined) resolveAlert(this.#d.store, unread, now);
      if (off !== true) {
        this.#gated(nonce, newest, off === null ? "send.json cannot be read or parsed" : undefined, now);
        return;
      }
      switchedOff = true;
    }
    if (this.#halted || !lease.held() || (switchedOff && !(this.#d.cancelGate?.() ?? false))) return;
    // A-6/E-2, A-1: work that is quarantined now, or that newer work for the same target superseded
    // (a re-opened inclusion whose work was planned again), is never sent again: a cancel fills the nonce.
    // R2-K-4: a switched-off module's nonce gets ONE cancel; that cancel then follows the normal rebroadcast rules
    // (wait while visible and fairly priced, bump only when outpriced or stale, never above the fee ceiling).
    let cancel = (switchedOff && newest.kind !== "cancel") || this.#mustCancel(newest);
    if (switchedOff && newest.kind !== "cancel")
      raiseAlert(this.#d.store, log, `module-off-cancel:${journal.chainId}:${this.wallet}:${nonce}`, "warn",
        { nonce, module: newest.module, kind: newest.kind, hash: newest.hash, note: "this module is switched off in send.json; its pending transaction is not re-sent, the nonce is filled with a cancel so the lane serves the other modules" },
        now, { event: true });
    // Step 3b (found by the reorg soak): a re-opened inclusion is re-sent only if its work still applies on the
    // canonical chain. A reorg can orphan the work itself (the accrual it claimed), and its same raw would then land
    // as a no-op. Work that no longer applies fills its nonce with a cancel instead (the gap must still be filled,
    // and at most one transaction can land at the nonce).
    if (!cancel && newest.kind !== "cancel" && (newest.note ?? "").startsWith("re-opened") && !(await this.#stillApplies(newest))) {
      log.warn("a re-opened inclusion's work no longer applies; its nonce is filled with a cancel instead of the same raw", { nonce, hash: newest.hash });
      cancel = true;
    }
    if (cancel && group.every((r) => r.send_attempts === 0 && r.broadcasts === 0) && journal.writeOff(newest.id, switchedOff ? "module switched off before any broadcast attempt" : "quarantined or superseded before any broadcast attempt", { unsent: true })) {
      // Review round 1 (H1): it never left the process, so no cancel (and no fee bump) is needed.
      this.stats.dropped++;
      log.warn("quarantined or superseded work discarded before it was ever sent", { nonce, hash: newest.hash });
      return;
    }
    if (newest.broadcasts === 0 && !cancel) {
      // Journaled but never broadcast: the process died in between. Same raw, same hash.
      log.warn("journaled row was never broadcast (restart); broadcasting it now", { nonce, hash: newest.hash });
      await this.#rebroadcast(newest);
      return;
    }
    const since = now - (newest.last_broadcast_at ?? newest.created_at);
    if (since < this.opts.dropMs && !(cancel && newest.broadcasts === 0)) return;
    // K-1 (step 3b): the same validated market price as new sends.
    const market = await this.#d.gas.market();
    if (cancel) {
      await this.#replace(nonce, group, newest, market, true);
      return;
    }
    const ourPrice = BigInt(newest.gas_price);
    const visible = await this.#visible(newest.hash);
    // R2-K-4: a cancel is a new transaction; its staleness counts from the first cancel at this nonce, not from the work it
    // replaced (else a switched-off module's cancel is re-replaced every dropMs once the old row is stale).
    const age = now - (newest.kind === "cancel" ? group.find((r) => r.kind === "cancel")! : group[0]!).created_at;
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

  /**
   * A-3 (step 3b): had the chain already consumed `nonce` at the head the pool had seen when these rows were
   * signed? Asked of EVERY endpoint at that block (a decision must not rest on one view). "history": yes, and every
   * nonce consumed then is accounted for (an empty journal takes them as the key's history and raises its floor;
   * otherwise they are within what the journal knows). "no": consumed after we signed, or nonces nobody in this
   * journal signed were consumed before it (a real second sender: the existing path halts). "unknown": cannot say.
   */
  async #consumedBeforeSigning(nonce: number, rows: JournalRow[]): Promise<"history" | "no" | "unknown"> {
    const { journal, pool, store } = this.#d;
    const heads = rows.map((r) => r.signed_head).filter((h): h is number => h !== null && h > 0);
    if (heads.length === 0 || rows.length === 0) return "unknown";
    const at = Math.min(...heads);
    let counts: unknown[];
    try {
      counts = await pool.allAnswers("eth_getTransactionCount", [this.wallet, "0x" + at.toString(16)]);
    } catch (e) {
      if (e instanceof AllEndpointsFailed) return "unknown";
      throw e;
    }
    const consumed = Math.min(...counts.map(hexNum));
    if (consumed <= nonce) return "no";
    const firstId = Math.min(...rows.map((r) => r.id));
    const known = store.db.get<{ m: number | null }>("SELECT max(nonce) m FROM tx_journal WHERE chain_id = ? AND wallet = ? AND id < ?", journal.chainId, this.wallet, firstId)?.m ?? null;
    if (known === null) {
      journal.raiseFloor(this.wallet, consumed, `A-3: nonces below ${consumed} were consumed before this journal's first transaction (key history)`);
      return "history";
    }
    return consumed <= Math.max(known + 1, journal.floor(this.wallet)) ? "history" : "no";
  }

  /** Does this row's work still execute and (for semantic modules) still prove? Unavailability rethrows (defer). */
  async #stillApplies(row: JournalRow): Promise<boolean> {
    const { gas } = this.#d;
    const call = { from: this.wallet, to: row.to_addr, data: row.calldata, value: BigInt(row.value) };
    try {
      await gas.simulate(call);
      await this.#preflight({ module: row.module, kind: row.kind, to: row.to_addr as `0x${string}`, data: row.calldata as `0x${string}`, value: BigInt(row.value),
        targets: JSON.parse(row.targets) as string[], proof: JSON.parse(row.proof) as ProofRequirement[] }, BigInt(row.gas));
      return true;
    } catch (e) {
      if (e instanceof GasRefusal && e.reason === "simulated-revert") return false;
      throw e;
    }
  }

  async #rebroadcast(row: JournalRow): Promise<void> {
    this.stats.rebroadcasts++;
    this.#d.log.info("rebroadcast same raw", { nonce: row.nonce, hash: row.hash, broadcasts: row.broadcasts });
    await this.#broadcast(row.id);
  }

  #gatedKey(nonce: number): string {
    return `module-gated:${this.#d.journal.chainId}:${this.wallet}:${nonce}`;
  }

  /**
   * RA-K-1: this nonce waits because its module's gate is closed for a reason other than send.json's explicit `false`
   * (R2-K-5: only that cancels). It is neither re-sent nor cancelled, and the lane takes no new work until it resolves,
   * so it is alerted: warn from the first tick it waits, critical once it has waited the lane's stale window. Resolved
   * when the nonce resolves (#reconcile).
   */
  #gated(nonce: number, row: JournalRow, why: string | undefined, now: number): void {
    const { store, log, journal } = this.#d;
    const key = this.#gatedKey(nonce);
    const since = store.db.get<{ first_at: number }>("SELECT first_at FROM alerts WHERE key = ? AND state = 'firing'", key)?.first_at ?? now;
    const window = this.opts.dropMs * (this.opts.maxRebroadcasts + 2);
    const reason = why ?? this.#d.gateReason?.(row.module) ?? "the module's gate is closed";
    raiseAlert(store, log, key, now - since >= window ? "critical" : "warn", {
      chain: journal.chainId, wallet: this.wallet, nonce, module: row.module, kind: row.kind, hash: row.hash, reason,
      waitingMs: now - since, staleWindowMs: window,
      note: `this nonce waits: the ${row.module} gate is closed but send.json does not set modules.${row.module} to false, so the transaction is neither re-sent nor cancelled and this lane takes no new work for any module until it resolves. Re-open the gate (fix the reason), or set modules.${row.module}: false in send.json to cancel it.`,
    }, now);
  }

  /** KEEP-75: the gate for one row: the module's, except a cancel of a switched-off module's nonce (cancelGate). */
  #sendGate(row: { module: string; kind: string }): boolean {
    if (this.#d.gate(row.module)) return true;
    return row.kind === "cancel" && (this.#d.cancelGate?.() ?? false);
  }

  async #preflight(action: Action, gas: bigint): Promise<void> {
    const verifier = this.#d.semanticVerifiers?.[action.module];
    if ((action.module === "p9" || action.module === "addon") && !verifier?.preflight)
      throw new GasRefusal("simulated-revert", `${action.module === "p9" ? "P9" : "addon"} requires final-gas semantic simulation`);
    if (verifier) {
      verifier.validate(action, this.wallet);
      await verifier.preflight?.(action, this.wallet, gas);
    }
  }

  /** Quarantined, or superseded by newer work on one of its targets: re-send only as a cancel. */
  #mustCancel(row: JournalRow): boolean {
    if (row.kind === "cancel") return false;
    if (journalWorkQuarantined(this.#d.store.db, row)) return true;
    // Only a re-opened inclusion can have been superseded: its work was free to re-plan while it looked done.
    if (!this.#d.journal.byAction(row.action_id).some((r) => (r.note ?? "").startsWith("re-opened"))) return false;
    return this.#d.store.db.get(
      `SELECT 1 FROM tx_journal j2, json_each(j2.targets) t2, json_each(?) t1
       WHERE j2.chain_id = ? AND j2.action_id <> ? AND j2.kind <> 'cancel' AND t2.value = t1.value
         AND (j2.state = 'pending' OR j2.state = 'included')
         AND j2.id > (SELECT min(id) FROM tx_journal WHERE action_id = ?) LIMIT 1`,
      row.targets, this.#d.journal.chainId, row.action_id, row.action_id) !== undefined
      // Review round 2 (M-1): the same call (module, kind, contract, calldata) planned again under a target
      // id that was deleted and re-created meanwhile (P6/P7 ids are per target row).
      || this.#d.store.db.get(
      `SELECT 1 FROM tx_journal j2 WHERE j2.chain_id = ? AND j2.action_id <> ? AND j2.module = ? AND j2.kind = ? AND j2.to_addr = ? AND j2.calldata = ?
         AND (j2.state = 'pending' OR j2.state = 'included') AND j2.id > (SELECT min(id) FROM tx_journal WHERE action_id = ?) LIMIT 1`,
      this.#d.journal.chainId, row.action_id, row.module, row.kind, row.to_addr, row.calldata, row.action_id) !== undefined;
  }

  /** Same-nonce replacement with a fee bump. Re-simulates; a reverting action is replaced by a cancel. */
  async #replace(nonce: number, group: JournalRow[], newest: JournalRow, market: bigint, forceCancel = false): Promise<void> {
    const { journal, gas, signer, store, log } = this.#d;
    const replacements = group.filter((r) => r.replaces !== null).length;
    const old = BigInt(newest.gas_price);
    const bumped = [(old * BigInt(this.opts.bumpPct)) / 100n + 1n, (market * BigInt(Math.round(gas.limits.headroomPct * 100))) / 10_000n].reduce((a, b) => (a > b ? a : b));
    // Review round 1 (H1): work that must be cancelled is never re-sent, even when no cancel can be signed now.
    const cancelRequired = newest.kind !== "cancel" && (forceCancel || journalWorkQuarantined(store.db, newest));
    const stuck = (why: string) => {
      raiseAlert(store, log, `stuck:${journal.chainId}:${this.wallet}:${nonce}`, cancelRequired ? "critical" : "warn",
        { nonce, why, gasPrice: newest.gas_price, market: market.toString(), ...(cancelRequired ? { note: "this nonce must be filled by a cancel (quarantined or superseded work); its work is not re-sent meanwhile" } : {}) }, this.#d.now());
      return cancelRequired ? Promise.resolve() : this.#rebroadcast(newest);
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
    else if (forceCancel || journalWorkQuarantined(store.db, newest)) {
      // H22a/H22c: a replacement is a new signature. Work for a launch quarantined since it was
      // signed is not re-signed; the nonce is filled with a cancel instead. Superseded work likewise.
      log.warn("quarantined or superseded work replaced by a cancel", { nonce, replaces: newest.hash, module: newest.module });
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
        // KEEP-32: a re-check that cannot run (an eth_simulateV1 or other RPC outage, not a revert) must not freeze this
        // lane, which every module shares: raise `stuck` and rebroadcast the same signed raw, which needs no new check.
        if (e instanceof AllEndpointsFailed || e instanceof EndpointFailure)
          return stuck(`final-gas re-check unavailable (${alertText(e)}); the same signed transaction is rebroadcast meanwhile`);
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
    if (!this.#renewLease()) return;
    const signed = await signer.sign({ nonce, to, data, value, gas: g, gasPrice: bumped },()=>this.#sendGate({ module: newest.module, kind }));
    if (!this.#d.lease.held()) return;
    const id = journal.insert({
      wallet: this.wallet, nonce, hash: signed.hash, raw: signed.raw, targets: JSON.parse(newest.targets) as string[],
      module: newest.module, kind, actionId: newest.action_id, to, data, value, gas: g, gasPrice: bumped,
      proof: JSON.parse(proof) as ProofRequirement[], replaces: newest.id,
      ...(group.some((r) => r.signed_head !== null) ? { signedHead: Math.min(...group.flatMap((r) => (r.signed_head === null ? [] : [r.signed_head]))) } : {}),
    });
    if (kind === "cancel") this.stats.cancels++;
    this.stats.replacements++;
    log.warn("same-nonce replacement", { nonce, replaces: newest.hash, hash: signed.hash, kind, gasPrice: bumped, was: old });
    await this.#d.hooks.afterInsert?.(id);
    await this.#broadcast(id);
  }

  #included(row: JournalRow, rc: ReceiptLike, o: { demote?: number } = {}): void {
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
    journal.markIncluded(row.id, block, rc.status === "0x1" ? 1 : 0, v.verdict, { proved: v.proved, unproved: v.unproved, ...(v.details === undefined ? {} : { details: v.details }) },
      { settled: false, ...(o.demote !== undefined ? { demote: o.demote } : {}) });
    this.stats.included++;
    this.#gapSince.delete(row.nonce);
    // G-1: conditions tied to this nonce end with it.
    resolveAlert(store, `stuck:${journal.chainId}:${this.wallet}:${row.nonce}`, this.#d.now());
    resolveAlert(store, this.nonceGapKey(row.nonce), this.#d.now());
    log.info("tx included", { nonce: row.nonce, hash: row.hash, block, verdict: v.verdict });
    // Run B13 item 9: a skip the verifier explains (every unproved target has a `skipped` detail with a reason: a P9
    // CrankSkipped after a front-run, or a state that moved) is retried by the planner at the next eligible block and
    // counted here; only a long run of skips alerts (`skip-run`), never each one as a silent no-op.
    const details = (v.details as { target: string; status: string; reason?: number }[] | undefined) ?? [];
    const explained = v.unproved.length > 0 && v.unproved.every((t) => details.some((d) => d.target === t && d.status === "skipped" && d.reason !== undefined));
    for (const target of v.proved) this.#skipRun(row.module, target, null, row);
    if (explained) {
      for (const target of v.unproved) this.#skipRun(row.module, target, details.find((d) => d.target === target && d.status === "skipped")!.reason!, row);
    }
    else if (v.verdict === "no-proof" || v.verdict === "partial")
      raiseAlert(store, log, `silent-noop:${row.module}:${row.kind}`, "warn",
        { hash: row.hash, verdict: v.verdict, unproved: v.unproved, note: "included and succeeded, but the proving event is missing" }, this.#d.now(), { event: true });
    else if (v.verdict === "reverted")
      raiseAlert(store, log, `reverted:${row.module}:${row.kind}`, "warn", { hash: row.hash, note: "simulation passed, execution reverted" }, this.#d.now(), { event: true });
  }

  /**
   * Run B13 item 9: the run of consecutive skipped sends of one target (`keeper_runtime` `skip-run:<module>:<target>`):
   * `reason` null is a proved send, which clears the run and resolves its alert; a skip adds one and, at the configured
   * run, raises `skip-run:<module>:<target>` (warn, a condition: once, then on the usual backoff while the run goes on).
   */
  #skipRun(module: string, target: string, reason: number | null, row: JournalRow): void {
    const { store, log } = this.#d;
    // Run B18 item 1: a module may name its own key and threshold (the add-on's `p9:addon-poke-skip-run:<asset>`).
    const own = this.#d.skipRuns?.[module];
    const key = own ? own.key(target) : skipRunKey(module, target);
    if (reason === null) {
      if (store.db.run("DELETE FROM keeper_runtime WHERE key=?", key).changes > 0) resolveAlert(store, key, this.#d.now());
      return;
    }
    recordSkipRun(store, log, { key, module, target, threshold: own?.threshold ?? this.opts.skipRunAlert, reason, hash: row.hash, block: row.block }, this.#d.now());
  }

  #foreign(nonce: number, why: string, kind: "second-sender" | "idle-foreign"): void {
    const { journal, store, log } = this.#d;
    const n = journal.markForeign(this.wallet, nonce);
    this.stats.foreign++;
    resolveAlert(store, `stuck:${journal.chainId}:${this.wallet}:${nonce}`, this.#d.now());
    resolveAlert(store, this.nonceGapKey(nonce), this.#d.now());
    raiseAlert(store, log, this.#secondSenderKey(), "critical", { nonce, rowsReplaced: n, why }, this.#d.now());
    this.#halt(`second sender suspected: ${why}`, kind);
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

  /** A-5: one lane's failure never stops the others' ticks; it is reported in `error`. */
  async tick(): Promise<{ wallet: string; pending: number; halted: string | undefined; error?: unknown }[]> {
    const out = await Promise.allSettled(this.lanes.map(async (l) => ({ wallet: l.wallet, ...(await l.tick()) })));
    return out.map((r, i) => r.status === "fulfilled" ? r.value : { wallet: this.lanes[i]!.wallet, pending: -1, halted: this.lanes[i]!.halted, error: r.reason });
  }

  close(): void {
    for (const l of this.lanes) {
      try { l.close(); } catch { /* every lane is released even if one fails */ }
    }
  }
}
