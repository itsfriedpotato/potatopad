/**
 * Store side of the cutover commands (keeper/docs/CUTOVER_RUNBOOK.md). Every read goes through a read-only SQLite
 * handle: these commands never migrate, write or lock the live store. Two uses:
 *  - the shadow comparison's inputs: the launch registry and `target_history` (migration 020);
 *  - the acceptance report: backlog, duplicate and no-op sends, wedged lanes, alerts and gas per duty since a time.
 */
import { DatabaseSync } from "node:sqlite";
import type { Store } from "../store/index.ts";
import { status } from "../api/status.ts";
import type { PortalSnapshot } from "../api/status.ts";
import { getRuntime } from "../api/observations.ts";
import { PORTALS } from "../../modules/p6p7/discover.ts";
import type { Episode, GasStat, Registry, Uptime } from "./shadow.ts";
import { gasPerDuty } from "./shadow.ts";

type Param = string | number | bigint | null;
/** A Store-shaped read-only view, so the keeper's own read helpers (status(), getRuntime()) can be reused as they are. */
export function openReadOnly(path: string): { store: Store; close(): void } {
  const d = new DatabaseSync(path, { readOnly: true });
  const refuse = () => { throw new Error("cutover commands are read-only"); };
  const db = {
    exec: refuse, run: refuse,
    get: (sql: string, ...p: Param[]) => d.prepare(sql).get(...p),
    all: (sql: string, ...p: Param[]) => d.prepare(sql).all(...p),
    close: () => d.close(),
  };
  const store = { db, tx: refuse, heartbeat: refuse, getCursor: refuse, setCursor: refuse } as unknown as Store;
  return { store, close: () => d.close() };
}

export const HISTORY_MIGRATION = 20;
/** When the shadow record started (migration 020 applied), or null if this store predates it. */
export function historySince(store: Store): number | null {
  const has = store.db.get<{ n: number }>("SELECT count(*) n FROM sqlite_master WHERE type='table' AND name='target_history'")!.n;
  if (!has) return null;
  return store.db.get<{ at: number | null }>("SELECT applied_at at FROM schema_migrations WHERE version=?", HISTORY_MIGRATION)?.at ?? null;
}

export function loadRegistry(store: Store): Registry {
  const quarantines = new Map<string, { from: number; to: number | null }[]>();
  for (const q of store.db.all<{ token: string; quarantined_at: number; cleared_at: number | null }>("SELECT token,quarantined_at,cleared_at FROM registry_quarantine WHERE module='p6p7'")) {
    const t = q.token.toLowerCase();
    quarantines.set(t, [...(quarantines.get(t) ?? []), { from: q.quarantined_at, to: q.cleared_at }]);
  }
  const p6p7 = store.db.all<{ extra: string }>("SELECT extra FROM launches WHERE module='p6p7'").map((r) => {
    const l = JSON.parse(r.extra) as { token: string; locker: string; splitter: string; creator: string };
    return { token: l.token.toLowerCase(), locker: l.locker.toLowerCase(), splitter: l.splitter.toLowerCase(), creator: l.creator.toLowerCase(), quarantines: quarantines.get(l.token.toLowerCase()) ?? [] };
  });
  const p8 = store.db.all<{ record: string }>("SELECT record FROM p8_launches").map((r) => {
    const l = JSON.parse(r.record) as { token: string; escrow: string; burn: string; liquidity: string; lock: string };
    return { token: l.token.toLowerCase(), escrow: l.escrow.toLowerCase(), burn: l.burn.toLowerCase(), liquidity: l.liquidity.toLowerCase(), lock: l.lock.toLowerCase() };
  });
  return { p6p7, p8 };
}

/** Episodes that could touch [fromMs, toMs]: opened by the end, and not closed before the start (with slack). */
export function loadEpisodes(store: Store, fromMs: number, toMs: number, slackMs: number): Episode[] {
  return store.db.all<Episode>(`SELECT target_id,module,kind,lower(token) token,opened_at,last_seen_at,first_value_usd,max_value_usd,closed_at FROM target_history
    WHERE opened_at<=? AND (closed_at IS NULL OR closed_at>=?) ORDER BY opened_at,target_id`, toMs + slackMs, fromMs - slackMs);
}

export function loadUptime(store: Store): Uptime[] {
  const has = store.db.get<{ n: number }>("SELECT count(*) n FROM sqlite_master WHERE type='table' AND name='crank_uptime'")!.n;
  return has ? store.db.all<Uptime>("SELECT from_at,to_at FROM crank_uptime ORDER BY from_at") : [];
}

/** The last /status snapshot's P6/P7 registry counts: the comparison is only complete when the registry is. */
export function registryCoverage(store: Store): { portal: string; registrySeen: number; registryExpected: number | null }[] {
  const p6p7 = new Set(PORTALS.map((p) => p.toLowerCase()));
  return status(store).portals.filter((p) => p6p7.has(p.portal.toLowerCase()))
    .map((p: PortalSnapshot) => ({ portal: p.portal, registrySeen: p.registrySeen, registryExpected: p.registryExpected }));
}

// ───────────────────────────── acceptance

/** Alerts that are informational by design (HANDOFF §6) and do not break "alerts quiet". */
export const INFORMATIONAL_ALERTS = [/^oldest-target$/, /^legacy:balance:/, /^v3:balance:/];
/** Alerts that mean a lane is wedged or at risk of it (HANDOFF §6, Sending). */
export const WEDGE_ALERTS = /^(second-sender|lease-lost|nonce-gap|unsettled|stuck):/;
export const PENDING_WEDGE_MS = 10 * 60_000;
export const BACKLOG_AGE_MS = 3_600_000;
export const BACKLOG_MIN_USD = 1;
/** Gas per duty may rise this much over the old keeper's median before it fails (cold/warm storage mix, AUDIT §9: +22–51 %). */
export const GAS_RATIO_MAX = 1.5;

export interface AcceptanceOptions { sinceMs: number; nowMs: number; baseline?: Record<string, GasStat> }
export interface Criterion { name: string; pass: boolean | null; detail: unknown }

export function acceptance(store: Store, o: AcceptanceOptions) {
  const { sinceMs, nowMs } = o;
  const s = status(store, ["keeper-crank", "keeper-api"], nowMs);
  // Backlog: P6/P7 work worth at least $1 that has waited over an hour (the runner sends any due target each pass).
  const stale = store.db.all<{ id: number; kind: string; token: string; value_usd: number; created_at: number; last_error: string | null }>(
    `SELECT id,kind,lower(token) token,value_usd,created_at,last_error FROM targets WHERE module='p6p7' AND value_usd>=? AND created_at<=? ORDER BY value_usd DESC LIMIT 50`,
    BACKLOG_MIN_USD, nowMs - BACKLOG_AGE_MS);
  const queued = store.db.get<{ n: number; usd: number | null }>("SELECT count(*) n,sum(value_usd) usd FROM targets WHERE module='p6p7'")!;
  const backlogAlerts = s.alerts.filter((a) => /^(backlog|single-launch|old-target):/.test(a.key));
  // Sends since `sinceMs`. A no-op: included, succeeded, proved nothing or only part of its targets.
  const sends = store.db.all<{ module: string; kind: string; state: string; verdict: string | null; n: number }>(
    "SELECT module,kind,state,verdict,count(*) n FROM tx_journal WHERE created_at>=? AND kind<>'cancel' GROUP BY module,kind,state,verdict ORDER BY module,kind,state,verdict", sinceMs);
  const noop = store.db.all<{ hash: string; module: string; kind: string; verdict: string }>(
    "SELECT hash,module,kind,verdict FROM tx_journal WHERE created_at>=? AND state='included' AND receipt_status=1 AND verdict IN ('no-proof','partial') ORDER BY id LIMIT 50", sinceMs);
  const reverted = store.db.all<{ hash: string; module: string; kind: string }>(
    "SELECT hash,module,kind FROM tx_journal WHERE created_at>=? AND state='included' AND verdict='reverted' ORDER BY id LIMIT 50", sinceMs);
  // A duplicate: a later, separate send request (fee-bump replacements share one action_id, so never) carrying a
  // target of an earlier included send, either created while the earlier one was still unsettled, or, for P6/P7,
  // after the earlier one proved that target (a proved P6/P7 target is deleted; new work gets a new id). P8, P9,
  // holder and top-up targets keep one id for every repeat, so a later send after settlement is normal (round 1, M3).
  const duplicates = store.db.all<{ target: string; module: string; first: string; second: string }>(
    `SELECT t.value target,a.module module,a.hash first,b.hash second FROM tx_journal a JOIN json_each(a.targets) t
     JOIN tx_journal b ON b.id>a.id AND b.module=a.module AND b.action_id<>a.action_id AND b.state='included' AND b.kind<>'cancel'
     JOIN json_each(b.targets) u ON CAST(u.value AS TEXT)=CAST(t.value AS TEXT)
     WHERE a.state='included' AND a.kind<>'cancel' AND b.created_at>=?
       AND (b.created_at<a.updated_at OR (a.module='p6p7' AND EXISTS (SELECT 1 FROM json_each(a.verify,'$.proved') p WHERE CAST(p.value AS TEXT)=CAST(t.value AS TEXT))))
     ORDER BY b.id LIMIT 50`, sinceMs);
  // Wedged lanes: halted, a pending send older than 10 min, or a firing sender alert.
  const halted = getRuntime<{ halted: { wallet: string; why: unknown }[] }>(store, "crank:lanes")?.halted ?? [];
  const oldPending = store.db.all<{ wallet: string; nonce: number; created_at: number }>(
    "SELECT wallet,min(nonce) nonce,min(created_at) created_at FROM tx_journal WHERE state='pending' AND created_at<=? GROUP BY wallet", nowMs - PENDING_WEDGE_MS);
  const wedgeAlerts = s.alerts.filter((a) => WEDGE_ALERTS.test(a.key));
  // Alerts: every alert firing now, or first raised in the window (a re-fire after resolution resets first_at), apart
  // from informational ones and the engine's own `condition:<key>` delay timers (round 1, M5). A shadow-era condition that resolves after cutover (send-idle, which fires by design at
  // KEEPER_SEND=0) began before the window and does not count.
  const windowAlerts = store.db.all<{ key: string; severity: string; state: string; first_at: number; last_at: number; count: number }>(
    "SELECT key,severity,state,first_at,last_at,count FROM alerts WHERE key NOT LIKE 'condition:%' AND (state='firing' OR first_at>=?) ORDER BY severity='critical' DESC,last_at DESC", sinceMs);
  const loud = windowAlerts.filter((a) => !INFORMATIONAL_ALERTS.some((r) => r.test(a.key)));
  // Gas per duty from the receipts the keeper already recorded (gas-cost:<hash> = gasUsed × price; sends are type 0,
  // so the price is the signed gas_price and gasUsed = wei / gas_price).
  const costed = store.db.all<{ module: string; kind: string; targets: string; gas_price: string; value: string }>(
    `SELECT j.module,j.kind,j.targets,j.gas_price,r.value FROM tx_journal j JOIN keeper_runtime r ON r.key='gas-cost:'||j.hash
     WHERE j.created_at>=? AND j.state='included' AND j.receipt_status=1 AND j.kind<>'cancel'`, sinceMs);
  const gas = gasPerDuty(costed.flatMap((r) => {
    const price = BigInt(r.gas_price), wei = BigInt((JSON.parse(r.value) as { wei: string }).wei);
    if (price <= 0n) return [];
    return [{ module: r.module, kind: r.kind.replace(/^bundle-/, ""), gasUsed: Number(wei / price), duties: (JSON.parse(r.targets) as unknown[]).length }];
  }));
  const included = store.db.get<{ n: number }>("SELECT count(*) n FROM tx_journal WHERE created_at>=? AND state='included' AND receipt_status=1 AND kind<>'cancel'", sinceMs)!.n;
  const uncosted = included - costed.length;
  // Only kinds the old keeper also sent are compared; the rest (hub top-ups, holder claims, P9) are listed, not judged (round 1, M4).
  const gasChecks = o.baseline ? Object.entries(gas).filter(([k]) => o.baseline![k]).map(([k, v]) => {
    const base = o.baseline![k]!;
    return { kind: k, median: v.median, baselineMedian: base.median, ratio: Math.round((v.median / base.median) * 1000) / 1000, pass: v.median <= base.median * GAS_RATIO_MAX };
  }) : [];
  const gasNotCompared = o.baseline ? Object.keys(gas).filter((k) => !o.baseline![k]) : [];
  const criteria: Criterion[] = [
    { name: "backlog-drained", pass: stale.length === 0 && backlogAlerts.length === 0, detail: { staleOverUsd1For1h: stale.length, examples: stale.slice(0, 10), firing: backlogAlerts.map((a) => a.key), queuedTargets: queued.n, queuedUsd: queued.usd ?? 0 } },
    { name: "no-duplicate-or-noop-sends", pass: noop.length === 0 && duplicates.length === 0, detail: { noop, duplicates, reverted } },
    { name: "no-wedged-lane", pass: halted.length === 0 && oldPending.length === 0 && wedgeAlerts.length === 0, detail: { halted, pendingOver10min: oldPending, firing: wedgeAlerts.map((a) => a.key) } },
    { name: "alerts-quiet", pass: loud.length === 0 && s.healthy, detail: { healthy: s.healthy, unhealthy: s.unhealthy, alerts: loud } },
    { name: "gas-per-duty-in-range", pass: !o.baseline || gasChecks.length === 0 ? null : gasChecks.some((c) => !c.pass) ? false : uncosted > 0 ? null : true,
      detail: { gas, baseline: o.baseline ?? null, checks: gasChecks, notCompared: gasNotCompared, ratioMax: GAS_RATIO_MAX, includedSends: included, withoutRecordedCost: uncosted,
        ...(!o.baseline ? { note: "no --baseline: pass the shadow comparison's JSON to compare with the old keeper" } : uncosted > 0 ? { note: "some included sends have no gas-cost record yet (the crank records them within a minute); re-run" } : {}) } },
  ];
  // In flight now, any age (rollback step 1 waits for this to be empty): pending, or included but not yet settled.
  const inFlight = store.db.all<{ wallet: string; rows: number; minNonce: number; maxNonce: number }>(
    "SELECT wallet,count(*) rows,min(nonce) minNonce,max(nonce) maxNonce FROM tx_journal WHERE state='pending' OR (state='included' AND settled=0) GROUP BY wallet ORDER BY wallet");
  return { since: sinceMs, at: nowMs, windowHours: Math.round(((nowMs - sinceMs) / 3_600_000) * 10) / 10, inFlight, sends, criteria,
    verdict: criteria.some((c) => c.pass === false) ? "fail" : criteria.some((c) => c.pass === null) ? "incomplete" : "pass" };
}
