/**
 * H22a (M's ruling, 2026-10-06): a reorg that replaces or removes a P6/P7 launch quarantines
 * THAT launch. Its state (launch row, targets, observations, holder sources and jobs, dirty
 * marks, journal rows) is kept; it gets no new targets, observations or sends; a critical alert
 * names it; every other launch keeps cranking. Only the stale registry position is moved out of
 * `registry_positions` (into `registry_quarantine`), so enumeration can continue.
 *
 * An operator clears a quarantine with a durable request (`scripts/registry-quarantine.ts`). That
 * side makes no RPC call and opens no key. The census applies the request on its next tail pass
 * only if the launch is live at the requested index again; otherwise it refuses it with what it
 * observed.
 */
import { isAddress, keccak256, stringToBytes } from "viem";
import type { Db, Store } from "../store/index.ts";
import { raiseAlert } from "../alerts/index.ts";
import { nullLogger } from "../log/index.ts";
import { canonicalJson } from "../../modules/p9/persistence.ts";

export type QuarantineCause = "replaced" | "removed" | "moved";
export const quarantineAlertKey = (module: string, token: string) => `registry-quarantine:${module}:${token.toLowerCase()}`;
/** Identity hash of a stored launch record (the normalized `launches.extra` JSON). */
export const recordHash = (extra: string | undefined) => extra === undefined ? null : keccak256(stringToBytes(extra));

export interface QuarantineRow {
  id: number; module: string; portal: string; idx: number; token: string; cause: QuarantineCause;
  replaced_by: string | null; block: number; detail: string; quarantined_at: number;
  cleared_at: number | null; cleared_by: number | null;
}
export interface ClearRow {
  id: number; module: string; token: string; portal: string; idx: number; reason: string; operator: string;
  state: "pending" | "applied" | "refused"; requested_at: number; resolved_at: number | null; detail: string | null;
  /** Q1 (migrations/016.sql): the new-record hash the operator acknowledged, or null. */
  ack_record_hash: string | null;
}
export class QuarantineError extends Error {
  override name = "QuarantineError";
  /** Structured context for the operator (Q1: the old and new records). */
  readonly detail: Record<string, unknown> | undefined;
  constructor(message: string, detail?: Record<string, unknown>) { super(message); this.detail = detail; }
}

/** H22c: Portal 9 keeps its quarantine rows (with the moved launch record) in `p9_quarantine`
 * (migrations/015.sql); every other module uses `registry_quarantine`. Clear requests share
 * `registry_quarantine_clears`, keyed by module. */
export const P9_MODULE = "p9";
const table = (module: string) => module === P9_MODULE ? "p9_quarantine" : "registry_quarantine";
const moduleFilter = (module: string) => module === P9_MODULE ? "1 = 1" : "module = ?";
const moduleArgs = (module: string) => module === P9_MODULE ? [] : [module];

/** SQL predicate for a row (module column, token column) that is NOT quarantined now. */
export const notQuarantined = (moduleCol: string, tokenCol: string) =>
  `NOT EXISTS (SELECT 1 FROM registry_quarantine q WHERE q.module = ${moduleCol} AND q.token = ${tokenCol} AND q.cleared_at IS NULL)`;
export function isQuarantined(db: Db, module: string, token: string): boolean {
  return db.get(`SELECT 1 FROM ${table(module)} WHERE ${moduleFilter(module)} AND token = ? AND cleared_at IS NULL`, ...moduleArgs(module), token.toLowerCase()) !== undefined;
}

/**
 * Inside the caller's transaction: move the position (module, portal, idx) → token into
 * quarantine and raise the critical alert. Deletes nothing but that one enumeration row.
 */
export function quarantinePosition(db: Db, store: Store, q: {
  module: string; portal: string; idx: number; token: string; cause: QuarantineCause;
  replacedBy: string | null; block: number; extra?: Record<string, unknown>;
}, now: number): void {
  const portal = q.portal.toLowerCase(), token = q.token.toLowerCase(), replacedBy = q.replacedBy?.toLowerCase() ?? null;
  const record = (t: string | null) => t === null ? undefined : db.get<{ extra: string }>("SELECT extra FROM launches WHERE module = ? AND token = ?", q.module, t)?.extra;
  const detail = { portal, index: q.idx, token, cause: q.cause, replacedBy, block: q.block,
    oldRecordHash: recordHash(record(token)), newRecordHash: recordHash(record(replacedBy)), ...q.extra };
  db.run("DELETE FROM registry_positions WHERE module = ? AND portal = ? AND idx = ? AND token = ?", q.module, portal, q.idx, token);
  db.run(`INSERT INTO registry_quarantine (module, portal, idx, token, cause, replaced_by, block, detail, quarantined_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, q.module, portal, q.idx, token, q.cause, replacedBy, q.block, JSON.stringify(detail), now);
  raiseAlert(store, nullLogger, quarantineAlertKey(q.module, token), "critical",
    { ...detail, note: "launch quarantined: no new targets or sends for it; every other launch continues. Clear with scripts/registry-quarantine.ts once it is live at its index again." }, now);
}

export function quarantines(store: Store, module: string, token?: string): QuarantineRow[] {
  return token === undefined
    ? store.db.all<QuarantineRow>(`SELECT * FROM ${table(module)} WHERE ${moduleFilter(module)} AND cleared_at IS NULL ORDER BY id`, ...moduleArgs(module))
    : store.db.all<QuarantineRow>(`SELECT * FROM ${table(module)} WHERE ${moduleFilter(module)} AND token = ? ORDER BY id`, ...moduleArgs(module), token.toLowerCase());
}

export interface ClearRequestInput { module?: string; token: string; index?: number; reason: string; operator: string; now?: number; ackRecordChange?: boolean }

/** keccak-256 of a P9 launch record's canonical JSON (equals `p9RecordHash` of the parsed record). */
const p9Hash = (record: string) => keccak256(stringToBytes(canonicalJson(JSON.parse(record))));

/**
 * Q1 (M's ruling, 2026-10-06d), generalised by audit E-3/E-4 (step 3a): a quarantined P9 token whose
 * record the keeper has recorded again with a DIFFERENT record than its OLDEST active quarantine row
 * (the record it had before any of the reorgs), at whatever index it is recorded now. Returns both
 * records, the new record's hash, the index it is recorded at (`idx`) and the index it was first
 * quarantined at (`quarantinedIdx`); undefined when the token is not recorded or its record is
 * unchanged. Comparing against the OLDEST row is what keeps a later remove-and-restore reorg (E-4)
 * from laundering an unacknowledged change; allowing any index is what gives a launch the reorg both
 * moved and re-recorded (E-3) a clear path.
 */
export function p9RecordChange(db: Db, token: string): { portal: string; idx: number; quarantinedIdx: number; oldRecord: unknown; newRecord: unknown; oldRecordHash: string; newRecordHash: string } | undefined {
  const rows = db.all<{ portal: string; idx: number; record: string }>(
    "SELECT portal, idx, record FROM p9_quarantine WHERE token = ? AND cleared_at IS NULL ORDER BY id", token);
  const q = rows[0];
  if (!q) return undefined;
  const at = db.get<{ portal: string; launch_index: number; record: string }>("SELECT portal, launch_index, record FROM p9_launches WHERE token = ?", token);
  // Review round 1 (M5): a change against ANY active row counts (records R0 → R1 → back to R0 must still be acknowledgeable).
  if (!at || at.portal !== q.portal || rows.every((r) => p9Hash(r.record) === p9Hash(at.record))) return undefined;
  return { portal: q.portal, idx: at.launch_index, quarantinedIdx: q.idx, oldRecord: JSON.parse(q.record), newRecord: JSON.parse(at.record), oldRecordHash: p9Hash(q.record), newRecordHash: p9Hash(at.record) };
}

const recordChangeRefusal = (token: string, change: NonNullable<ReturnType<typeof p9RecordChange>>) => new QuarantineError(
  `${token}: the same token is at index ${change.idx} but its record changed; a clear needs --ack-record-change (compare the old and new records)`,
  { token, index: change.idx, oldRecord: change.oldRecord, newRecord: change.newRecord, oldRecordHash: change.oldRecordHash, newRecordHash: change.newRecordHash });

function checkRequest(input: { token?: string; index?: number; reason: string; operator: string }): void {
  if (input.token !== undefined && !isAddress(input.token, { strict: false })) throw new QuarantineError(`invalid token address ${input.token}`);
  if (input.index !== undefined && (!Number.isSafeInteger(input.index) || input.index < 0)) throw new QuarantineError("index must be a non-negative integer");
  if (input.reason.trim().length < 8) throw new QuarantineError("reason must say what was investigated (at least 8 characters)");
  if (!input.operator.trim()) throw new QuarantineError("operator name is required");
}

/** Inside the caller's transaction: file one pending request for one quarantined launch. */
function fileClear(db: Db, module: string, token: string, index: number | undefined, reason: string, operator: string, now: number, ackRecordChange = false) {
  const latest = db.get<{ portal: string; idx: number; cause: string; detail: string }>(`SELECT portal, idx, cause, detail FROM ${table(module)} WHERE ${moduleFilter(module)} AND token = ? AND cleared_at IS NULL ORDER BY id DESC LIMIT 1`, ...moduleArgs(module), token);
  if (!latest) throw new QuarantineError(`${token}: this launch is not quarantined; nothing to clear`);
  const open = db.get<{ id: number }>("SELECT id FROM registry_quarantine_clears WHERE module = ? AND token = ? AND state = 'pending'", module, token);
  if (open) throw new QuarantineError(`${token}: request ${open.id} is already pending for this launch`);
  // A launch the chain moved is live at its new index, not the one it was quarantined at.
  const nowAt = latest.cause === "moved" ? (JSON.parse(latest.detail) as { nowAt?: { portal?: string; index?: unknown } }).nowAt : undefined;
  const moved = nowAt && nowAt.portal === latest.portal && Number.isSafeInteger(nowAt.index) ? nowAt.index as number : undefined;
  const idx = index ?? moved ?? latest.idx;
  // Q1: a same-token record change clears by token only with an explicit acknowledgment, bound to the new record shown.
  const change = module === P9_MODULE ? p9RecordChange(db, token) : undefined;
  if (ackRecordChange) {
    if (module !== P9_MODULE) throw new QuarantineError("--ack-record-change applies to Portal 9 only (P6/P7 positions carry no record to change)");
    if (!change) throw new QuarantineError(`${token}: --ack-record-change applies only to a launch whose record changed under the same token; this one did not`);
    if (idx !== change.idx) throw new QuarantineError(`${token}: --ack-record-change clears at the quarantined index ${change.idx} only (where the changed record is recorded now)`);
  } else if (change && idx === change.idx && change.idx === change.quarantinedIdx) {
    // Q1 at filing time: the same token at the same index with a changed record. A moved-and-changed launch
    // (E-3) is filed and refused by the crank with both records, which is where the operator sees them.
    throw recordChangeRefusal(token, change);
  }
  const ack = ackRecordChange ? change!.newRecordHash : null;
  const id = Number(db.run(`INSERT INTO registry_quarantine_clears (module, token, portal, idx, reason, operator, requested_at, ack_record_hash)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, module, token, latest.portal, idx, reason.trim(), operator.trim(), now, ack).lastInsertRowid);
  return { id, token, portal: latest.portal, idx, ...(ack ? { ackRecordHash: ack, oldRecordHash: change!.oldRecordHash } : {}) };
}

/** File a clear request. Refuses unless the token is quarantined now. */
export function requestQuarantineClear(store: Store, input: ClearRequestInput): { id: number; portal: string; idx: number; ackRecordHash?: string; oldRecordHash?: string } {
  checkRequest(input);
  const now = input.now ?? Date.now();
  return store.tx(db => {
    const { token: _t, ...filed } = fileClear(db, input.module ?? "p6p7", input.token.toLowerCase(), input.index, input.reason, input.operator, now, input.ackRecordChange === true);
    return filed;
  });
}

export interface BulkClearInput { module?: string; tokens?: string[]; all?: boolean; portal?: string; reason: string; operator: string; now?: number }

/**
 * Bulk clear (M's ruling 4, 2026-10-06c): file ONE durable request per launch, each at that
 * launch's quarantined index (a moved launch: its new index), so the tail still verifies and applies or refuses each one
 * individually. Never a blanket state change: no quarantine row, position or alert is touched here.
 * Either an explicit token list (all-or-nothing: any invalid, unquarantined or already-pending
 * token files none) or `all` (every quarantined launch of the module, optionally of one portal;
 * a launch that already has a pending request is skipped and reported).
 */
export function requestQuarantineClears(store: Store, input: BulkClearInput): { filed: { id: number; token: string; portal: string; idx: number }[]; skipped: { token: string; why: string; [k: string]: unknown }[] } {
  const module = input.module ?? "p6p7", now = input.now ?? Date.now();
  checkRequest(input);
  if (input.all === (input.tokens !== undefined)) throw new QuarantineError("give either a token list or all, not both");
  if (input.portal !== undefined && !input.all) throw new QuarantineError("portal filters only an all-launch clear");
  if (input.portal !== undefined && !isAddress(input.portal, { strict: false })) throw new QuarantineError("invalid portal address");
  return store.tx(db => {
    if (input.tokens !== undefined) {
      const tokens = input.tokens.map(t => t.toLowerCase());
      if (!tokens.length) throw new QuarantineError("no token given");
      tokens.forEach(t => checkRequest({ ...input, token: t }));
      if (new Set(tokens).size !== tokens.length) throw new QuarantineError("a token is listed twice");
      return { filed: tokens.map(t => fileClear(db, module, t, undefined, input.reason, input.operator, now)), skipped: [] };
    }
    const portal = input.portal?.toLowerCase();
    const latest = db.all<{ token: string; portal: string }>(`SELECT token, portal FROM ${table(module)} q WHERE ${moduleFilter(module)} AND cleared_at IS NULL
      AND id = (SELECT max(id) FROM ${table(module)} r WHERE r.token = q.token AND r.cleared_at IS NULL${module === P9_MODULE ? "" : " AND r.module = q.module"}) ORDER BY id`, ...moduleArgs(module));
    const candidates = latest.filter(r => portal === undefined || r.portal === portal).map(r => r.token);
    if (!candidates.length) throw new QuarantineError(`no quarantined ${module} launch${portal ? ` on portal ${portal}` : ""}`);
    const filed: { id: number; token: string; portal: string; idx: number }[] = [], skipped: { token: string; why: string; [k: string]: unknown }[] = [];
    for (const token of candidates) {
      const open = db.get<{ id: number }>("SELECT id FROM registry_quarantine_clears WHERE module = ? AND token = ? AND state = 'pending'", module, token);
      // Q1: a same-token record change is acknowledged one launch at a time, never in bulk.
      const change = module === P9_MODULE && !open ? p9RecordChange(db, token) : undefined;
      if (open) skipped.push({ token, why: `request ${open.id} is already pending` });
      else if (change) skipped.push({ token, why: "record changed under the same token; clear it alone with --ack-record-change", ...recordChangeRefusal(token, change).detail });
      else filed.push(fileClear(db, module, token, undefined, input.reason, input.operator, now));
    }
    return { filed, skipped };
  });
}

export function cancelQuarantineClear(store: Store, module: string, token: string, id: number, operator: string, now = Date.now()): void {
  if (!operator.trim()) throw new QuarantineError("operator name is required");
  const changed = store.db.run(
    "UPDATE registry_quarantine_clears SET state = 'refused', resolved_at = ?, detail = ? WHERE id = ? AND module = ? AND token = ? AND state = 'pending'",
    now, JSON.stringify({ why: "cancelled by operator", operator: operator.trim() }), id, module, token.toLowerCase()).changes;
  if (changed !== 1) throw new QuarantineError(`no pending request ${id} for this launch`);
}

export function clearRequests(store: Store, module: string, token?: string): ClearRow[] {
  return token === undefined
    ? store.db.all<ClearRow>("SELECT * FROM registry_quarantine_clears WHERE module = ? AND state = 'pending' ORDER BY id", module)
    : store.db.all<ClearRow>("SELECT * FROM registry_quarantine_clears WHERE module = ? AND token = ? ORDER BY id", module, token.toLowerCase());
}

/** End a pending request `refused` with what was observed. A refused request is never retried. */
export function refuseClear(store: Store, id: number, detail: Record<string, unknown>, now = Date.now()): void {
  store.db.run("UPDATE registry_quarantine_clears SET state = 'refused', resolved_at = ?, detail = ? WHERE id = ? AND state = 'pending'", now, JSON.stringify(detail), id);
}

/**
 * The census observed `token` live at `idx` at `block`. Atomically: restore its position, clear
 * every active quarantine row for it, resolve its alert and mark the request applied. Refuses if
 * the request was cancelled meanwhile, or the index or token is recorded for something else.
 */
export function applyClear(store: Store, req: ClearRow, block: number, now = Date.now()): "applied" | "refused" {
  return store.tx(db => {
    if (!db.get("SELECT 1 FROM registry_quarantine_clears WHERE id = ? AND state = 'pending'", req.id)) return "refused";
    const refuse = (detail: Record<string, unknown>) => {
      db.run("UPDATE registry_quarantine_clears SET state = 'refused', resolved_at = ?, detail = ? WHERE id = ?", now, JSON.stringify({ ...detail, block }), req.id);
      return "refused" as const;
    };
    if (!isQuarantined(db, req.module, req.token)) return refuse({ why: "launch is no longer quarantined" });
    const atIndex = db.get<{ token: string }>("SELECT token FROM registry_positions WHERE module = ? AND portal = ? AND idx = ?", req.module, req.portal, req.idx);
    if (atIndex && atIndex.token !== req.token)
      return refuse({ why: "that index is still recorded for another launch; file a new request after the next discovery pass", recorded: atIndex.token });
    const elsewhere = db.get<{ idx: number }>("SELECT idx FROM registry_positions WHERE module = ? AND token = ? AND NOT (portal = ? AND idx = ?)", req.module, req.token, req.portal, req.idx);
    if (elsewhere) return refuse({ why: "launch is recorded at another index", recordedIndex: elsewhere.idx });
    db.run("INSERT INTO registry_positions (module, portal, idx, token) VALUES (?, ?, ?, ?) ON CONFLICT (module, portal, idx) DO NOTHING", req.module, req.portal, req.idx, req.token);
    db.run("UPDATE registry_quarantine SET cleared_at = ?, cleared_by = ? WHERE module = ? AND token = ? AND cleared_at IS NULL", now, req.id, req.module, req.token);
    db.run("UPDATE alerts SET state = 'resolved' WHERE key = ? AND state = 'firing'", quarantineAlertKey(req.module, req.token));
    db.run("UPDATE registry_quarantine_clears SET state = 'applied', resolved_at = ?, detail = ? WHERE id = ?", now, JSON.stringify({ live: true, index: req.idx, block }), req.id);
    return "applied";
  });
}

/**
 * H22a/H22c: does this journalled work belong to a launch that is quarantined NOW? The sender uses
 * it before a fee-bumped replacement, which is a new signature: quarantined work is replaced by a
 * 0-value cancel instead of being re-signed. P6/P7 maps its target ids to tokens, holder work maps
 * its tracker (`to`) to a P6/P7 token, and P9 work names its token in the proof or calls its escrow.
 * One quarantined target cancels its whole bundle; the healthy launches' work is planned again.
 */
export function journalWorkQuarantined(db: Db, row: { module: string; to_addr: string; targets: string; proof: string }): boolean {
  try {
    return workQuarantined(db, row);
  } catch {
    return true; // fail toward the side that signs no work: an unreadable row is replaced by a 0-value cancel
  }
}
function workQuarantined(db: Db, row: { module: string; to_addr: string; targets: string; proof: string }): boolean {
  if (row.module === "p6p7") {
    const ids = (JSON.parse(row.targets) as string[]).filter(t => /^[0-9]+$/.test(t)).map(Number);
    return ids.some(id => db.get(`SELECT 1 FROM targets t WHERE t.id = ? AND t.module = 'p6p7' AND NOT (${notQuarantined("'p6p7'", "t.token")})`, id) !== undefined);
  }
  if (row.module === "holders")
    return db.get(`SELECT 1 FROM holder_sources s WHERE s.source = ? AND NOT (${notQuarantined("'p6p7'", "s.token")})`, row.to_addr.toLowerCase()) !== undefined;
  if (row.module === P9_MODULE) {
    const tokens = (JSON.parse(row.proof) as { semantic?: string }[]).map(p => {
      try { return (JSON.parse(p.semantic ?? "{}") as { match?: { token?: unknown } }).match?.token; } catch { return undefined; }
    }).filter((t): t is string => typeof t === "string");
    if (tokens.some(t => isQuarantined(db, P9_MODULE, t))) return true;
    return db.get("SELECT 1 FROM p9_quarantine WHERE cleared_at IS NULL AND lower(json_extract(record, '$.escrow')) = ?", row.to_addr.toLowerCase()) !== undefined
      && db.get("SELECT 1 FROM p9_launches WHERE lower(json_extract(record, '$.escrow')) = ? AND NOT EXISTS (SELECT 1 FROM p9_quarantine q WHERE q.token = p9_launches.token AND q.cleared_at IS NULL)", row.to_addr.toLowerCase()) === undefined;
  }
  return false;
}
