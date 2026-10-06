/**
 * The transaction journal (GK-PRD R-SND-2, §8 `tx_journal`). One row per SIGNED
 * transaction, written BEFORE the broadcast.
 *
 * STATES (the PRD's four, with the exact meaning used here)
 *
 *   pending   signed, may still be included. `send_status` is 'accepted' once
 *             any broadcast was accepted (it stays so), otherwise what the last
 *             broadcast learned: unknown / rejected.
 *   included  a receipt for THIS hash was found. Terminal. Carries the block,
 *             the receipt status and the verification verdict.
 *   replaced  the nonce was consumed by ANOTHER transaction: our own fee bump
 *             or cancel (replaced_by = its hash), or one this journal never
 *             signed (replaced_by = 'foreign'). Terminal; the work was not done.
 *   dropped   the transaction NEVER REACHED A NODE (out = 0): every endpoint
 *             answered its first broadcast with a refusal, or there was none to
 *             send to. The nonce is free and is reused. The schema refuses
 *             `dropped` for any row with out = 1.
 *
 * WHY "dropped" IS NARROW. A transaction that may sit in some mempool can be
 * included at any time. Writing it off and re-signing its work at another nonce
 * is exactly the double send (the handoff's $20 incident). So once a row may be
 * out, only its NONCE being consumed resolves it: by its own inclusion, or by a
 * same-nonce rebroadcast or fee-bumped replacement being included instead. The
 * PRD's "dropped after T_DROP" is the trigger for that rebroadcast/replace (see
 * sender), not a terminal state.
 *
 * `out` is set to 1 in the SAME write that inserts the row, before the broadcast,
 * so a crash between the broadcast and the status update leaves a row that is
 * treated as possibly out, and is rebroadcast (same raw, same hash) on restart.
 */
import type { Store } from "../store/index.ts";
import type { ProofRequirement, Verdict } from "../verify/index.ts";

export type TxState = "pending" | "included" | "dropped" | "replaced";
export type SendStatus = "unknown" | "accepted" | "rejected";

export interface JournalRow {
  id: number;
  chain_id: number;
  wallet: string;
  nonce: number;
  hash: string;
  raw: string;
  targets: string;
  state: TxState;
  block: number | null;
  created_at: number;
  updated_at: number;
  module: string;
  kind: string;
  action_id: string;
  to_addr: string;
  calldata: string;
  value: string;
  gas: number;
  gas_price: string;
  proof: string;
  replaces: number | null;
  out: number;
  send_status: SendStatus;
  broadcasts: number;
  last_broadcast_at: number | null;
  nonce_passed_at: number | null;
  replaced_by: string | null;
  receipt_status: number | null;
  verdict: Verdict | null;
  verify: string | null;
  note: string | null;
}

export interface NewRow {
  value?: bigint;
  wallet: string;
  nonce: number;
  hash: string;
  raw: string;
  targets: string[];
  module: string;
  kind: string;
  actionId: string;
  to: string;
  data: string;
  gas: bigint;
  gasPrice: bigint;
  proof: ProofRequirement[];
  replaces?: number;
}

export class JournalError extends Error {
  constructor(m: string) {
    super(m);
    this.name = "JournalError";
  }
}

const plain = <T>(r: T | undefined): T | undefined => (r ? ({ ...r } as T) : undefined);

export class Journal {
  readonly store: Store;
  readonly chainId: number;
  readonly #now: () => number;

  constructor(store: Store, chainId: number, now: () => number = Date.now) {
    this.store = store;
    this.chainId = chainId;
    this.#now = now;
  }

  get(id: number): JournalRow | undefined {
    return plain(this.store.db.get<JournalRow>("SELECT * FROM tx_journal WHERE id = ?", id));
  }

  byHash(hash: string): JournalRow | undefined {
    // The live row if there is one; a dropped twin (same bytes, re-sent) only otherwise.
    return plain(this.store.db.get<JournalRow>("SELECT * FROM tx_journal WHERE hash = ? ORDER BY state = 'dropped', id DESC LIMIT 1", hash.toLowerCase()));
  }

  /** Every row still pending for a wallet, oldest nonce first, then oldest row. */
  pending(wallet: string): JournalRow[] {
    return this.store.db
      .all<JournalRow>("SELECT * FROM tx_journal WHERE chain_id = ? AND wallet = ? AND state = 'pending' ORDER BY nonce, id", this.chainId, wallet)
      .map((r) => ({ ...r }));
  }

  atNonce(wallet: string, nonce: number): JournalRow[] {
    return this.store.db
      .all<JournalRow>("SELECT * FROM tx_journal WHERE chain_id = ? AND wallet = ? AND nonce = ? ORDER BY id", this.chainId, wallet, nonce)
      .map((r) => ({ ...r }));
  }

  byAction(actionId: string): JournalRow[] {
    return this.store.db.all<JournalRow>("SELECT * FROM tx_journal WHERE action_id = ? ORDER BY id", actionId).map((r) => ({ ...r }));
  }

  all(wallet?: string): JournalRow[] {
    return (wallet === undefined
      ? this.store.db.all<JournalRow>("SELECT * FROM tx_journal WHERE chain_id = ? ORDER BY wallet, nonce, id", this.chainId)
      : this.store.db.all<JournalRow>("SELECT * FROM tx_journal WHERE chain_id = ? AND wallet = ? ORDER BY nonce, id", this.chainId, wallet)
    ).map((r) => ({ ...r }));
  }

  /** The highest nonce this journal ever signed for a wallet, or undefined if none. */
  maxNonce(wallet: string): number | undefined {
    const r = this.store.db.get<{ m: number | null }>("SELECT max(nonce) AS m FROM tx_journal WHERE chain_id = ? AND wallet = ?", this.chainId, wallet);
    return r?.m ?? undefined;
  }

  /** Nonces below the floor were acknowledged by an operator as consumed outside this journal. */
  floor(wallet: string): number {
    return this.store.db.get<{ nonce: number }>("SELECT nonce FROM wallet_nonce_floor WHERE chain_id = ? AND wallet = ?", this.chainId, wallet)?.nonce ?? 0;
  }

  /** Raise (never lower) the floor. */
  raiseFloor(wallet: string, nonce: number, reason: string): void {
    this.store.db.run(
      `INSERT INTO wallet_nonce_floor (chain_id, wallet, nonce, set_at, reason) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (chain_id, wallet) DO UPDATE SET nonce = max(wallet_nonce_floor.nonce, excluded.nonce), set_at = excluded.set_at, reason = excluded.reason`,
      this.chainId, wallet, nonce, this.#now(), reason,
    );
  }

  /**
   * The next nonce for new work: the lowest n ≥ the chain's latest count that no
   * pending or included row occupies. Dropped rows free their nonce.
   */
  nextNonce(wallet: string, chainLatest: number): number {
    const rows = this.store.db.all<{ nonce: number }>(
      "SELECT DISTINCT nonce FROM tx_journal WHERE chain_id = ? AND wallet = ? AND nonce >= ? AND state IN ('pending', 'included') ORDER BY nonce",
      this.chainId, wallet, chainLatest,
    );
    let n = chainLatest;
    for (const r of rows) {
      if (r.nonce !== n) break;
      n++;
    }
    return n;
  }

  /** Insert BEFORE broadcast: pending, out = 1, send_status unknown. */
  insert(r: NewRow): number {
    if ((r.value ?? 0n) < 0n) throw new JournalError("negative native value");
    const now = this.#now();
    return this.store.tx((db) => {
      if (r.replaces === undefined) {
        const open = db.get<{ n: number }>("SELECT count(*) AS n FROM tx_journal WHERE chain_id = ? AND wallet = ? AND state = 'pending'", this.chainId, r.wallet);
        if (open && open.n > 0) throw new JournalError(`wallet ${r.wallet} already has a pending transaction; lanes are serial`);
      }
      const taken = db.get<{ n: number }>(
        "SELECT count(*) AS n FROM tx_journal WHERE chain_id = ? AND wallet = ? AND nonce = ? AND state IN ('pending', 'included')",
        this.chainId, r.wallet, r.nonce,
      );
      if (taken && taken.n > 0 && r.replaces === undefined) throw new JournalError(`nonce ${r.nonce} of ${r.wallet} is already in use`);
      const res = db.run(
        `INSERT INTO tx_journal (chain_id, wallet, nonce, hash, raw, targets, state, created_at, updated_at,
           module, kind, action_id, to_addr, calldata, gas, gas_price, proof, replaces, value, out, send_status, broadcasts)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'unknown', 0)`,
        this.chainId, r.wallet, r.nonce, r.hash.toLowerCase(), r.raw, JSON.stringify(r.targets), now, now,
        r.module, r.kind, r.actionId, r.to.toLowerCase(), r.data, Number(r.gas), r.gasPrice.toString(), JSON.stringify(r.proof), r.replaces ?? null, (r.value ?? 0n).toString(),
      );
      return Number(res.lastInsertRowid);
    });
  }

  /**
   * Record one broadcast attempt. `firstRefusedEverywhere` means: this was the
   * row's first broadcast and every endpoint refused it with an answer (or none
   * was eligible), so it never reached a node. Only then is out reset to 0.
   */
  recordBroadcast(id: number, status: SendStatus, o: { neverOut?: boolean } = {}): void {
    const now = this.#now();
    this.store.db.run(
      `UPDATE tx_journal SET send_status = CASE WHEN send_status = 'accepted' AND ? = 'rejected' THEN 'accepted' ELSE ? END,
         out = CASE WHEN ? = 1 AND broadcasts = 0 THEN 0 ELSE out END,
         broadcasts = broadcasts + 1, last_broadcast_at = ?, updated_at = ?
       WHERE id = ? AND state = 'pending'`,
      status, status, o.neverOut ? 1 : 0, now, now, id,
    );
  }

  /** A row that never reached a node. Refused by the schema if out = 1. */
  markDropped(id: number, note: string): void {
    const now = this.#now();
    this.store.db.run("UPDATE tx_journal SET state = 'dropped', note = ?, updated_at = ? WHERE id = ? AND state = 'pending'", note, now, id);
  }

  /**
   * Row `id` was included. In one transaction: it becomes included (with its
   * verdict) and every other PENDING row at the same nonce becomes replaced by
   * it. Dropped rows stay dropped: they never reached a node.
   */
  markIncluded(id: number, block: number, receiptStatus: 0 | 1, verdict: Verdict, verify: { proved: string[]; unproved: string[]; details?: unknown }): void {
    const now = this.#now();
    this.store.tx((db) => {
      const r = db.get<JournalRow>("SELECT * FROM tx_journal WHERE id = ?", id);
      if (!r) throw new JournalError(`no row ${id}`);
      if (r.state === "included") return;
      db.run(
        "UPDATE tx_journal SET state = 'included', block = ?, receipt_status = ?, verdict = ?, verify = ?, replaced_by = NULL, updated_at = ? WHERE id = ?",
        block, receiptStatus, verdict, JSON.stringify(verify), now, id,
      );
      db.run(
        "UPDATE tx_journal SET state = 'replaced', replaced_by = ?, updated_at = ? WHERE chain_id = ? AND wallet = ? AND nonce = ? AND id <> ? AND state = 'pending'",
        r.hash, now, r.chain_id, r.wallet, r.nonce, id,
      );
    });
  }

  /** The nonce was consumed by a transaction this journal never signed. */
  markForeign(wallet: string, nonce: number): number {
    const now = this.#now();
    return this.store.db.run(
      "UPDATE tx_journal SET state = 'replaced', replaced_by = 'foreign', updated_at = ? WHERE chain_id = ? AND wallet = ? AND nonce = ? AND state = 'pending'",
      now, this.chainId, wallet, nonce,
    ).changes;
  }

  setNoncePassed(wallet: string, nonce: number, at: number | null): void {
    this.store.db.run(
      "UPDATE tx_journal SET nonce_passed_at = ?, updated_at = ? WHERE chain_id = ? AND wallet = ? AND nonce = ? AND state = 'pending'",
      at, this.#now(), this.chainId, wallet, nonce,
    );
  }

  /**
   * The outcome of one send request (all rows sharing action_id):
   *   included → that row's verdict; otherwise replaced if any row's nonce was
   *   taken by something else; dropped if every row was dropped; else pending.
   */
  actionOutcome(actionId: string): { state: "included" | "replaced" | "dropped" | "pending"; row?: JournalRow } {
    const rows = this.byAction(actionId);
    const inc = rows.find((r) => r.state === "included" && r.kind !== "cancel");
    if (inc) return { state: "included", row: inc };
    if (rows.some((r) => r.state === "pending")) return { state: "pending", row: rows.find((r) => r.state === "pending")! };
    const rep = rows.find((r) => r.state === "replaced" || (r.state === "included" && r.kind === "cancel"));
    if (rep) return { state: "replaced", row: rep };
    return { state: "dropped", ...(rows[0] ? { row: rows[0] } : {}) };
  }
}
