import type { Store } from "../store/index.ts";
import type { PortalSnapshot } from "./status.ts";

export const METRICS = ["collectable", "unallocatedQuote", "unallocatedToken", "creatorCredit", "holderReserve"] as const;
export type Metrics = Record<typeof METRICS[number], number | null>;
export function observe(store: Store, module: string, portal: string, token: string, block: number, metrics: Metrics, now = Date.now()) {
  if (!Number.isSafeInteger(block) || block < 0 || METRICS.some(k => metrics[k] !== null && (!Number.isFinite(metrics[k]) || metrics[k]! < 0))) throw new Error("invalid observation");
  store.db.run(`INSERT INTO keeper_observations(module,portal,token,block,at,metrics) VALUES(?,?,?,?,?,?)
    ON CONFLICT(module,token) DO UPDATE SET portal=excluded.portal,block=excluded.block,at=excluded.at,metrics=excluded.metrics
    WHERE excluded.block>=keeper_observations.block`, module, portal.toLowerCase(), token.toLowerCase(), block, now, JSON.stringify(metrics));
}
export function setRuntime(store: Store, key: string, value: unknown, now = Date.now()) {
  store.db.run("INSERT INTO keeper_runtime(key,value,at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,at=excluded.at", key, JSON.stringify(value), now);
}
export function getRuntime<T>(store: Store, key: string): T | undefined {
  const row = store.db.get<{value:string}>("SELECT value FROM keeper_runtime WHERE key=?", key);
  return row ? JSON.parse(row.value) as T : undefined;
}

/** Whole-portal totals are unknown until every registered launch has a fresh observation. */
export function portalSnapshot(store: Store, module: string, portal: string, expected: number | null, now = Date.now()): PortalSnapshot {
  const seen = store.db.get<{n:number}>("SELECT count(*) n FROM launches WHERE module=? AND portal=?", module, portal.toLowerCase())!.n;
  const rows = store.db.all<{metrics:string;at:number}>(`SELECT o.metrics,o.at FROM keeper_observations o JOIN launches l
    ON l.module=o.module AND l.token=o.token AND l.portal=o.portal WHERE o.module=? AND o.portal=?`, module, portal.toLowerCase());
  const complete = expected !== null && expected > 0 && seen === expected && rows.length === expected && rows.every(r => now - r.at <= 86_400_000 && r.at <= now);
  const parsed = rows.map(r => JSON.parse(r.metrics) as Metrics);
  const totals = Object.fromEntries(METRICS.map(k => [k, complete && parsed.every(r => r[k] !== null) ? parsed.reduce((sum,r)=>sum+r[k]!,0) : null])) as Metrics;
  const queued = store.db.get<{n:number; oldest:number|null}>(`SELECT count(*) n,min(CASE WHEN value_usd>100 THEN created_at END) oldest FROM targets
    WHERE module=? AND token IN (SELECT token FROM launches WHERE module=? AND portal=?)`,module,module,portal.toLowerCase())!;
  const largeLaunches = store.db.all<{token:string;valueUsd:number;waitingSince:number}>(`SELECT token,sum(value_usd) valueUsd,min(created_at) waitingSince FROM targets
    WHERE module=? AND token IN (SELECT token FROM launches WHERE module=? AND portal=?) GROUP BY token HAVING sum(value_usd)>2000`,module,module,portal.toLowerCase());
  return { portal, ...totals, observedLaunches: rows.length, completeCoverage: complete, registrySeen: seen, registryExpected: expected,
    escrowLanes: {}, followerLag: getRuntime<number>(store,`lag:${module}`) ?? null,
    censusAt: getRuntime<number>(store,`census:${module}`) ?? null, tailAt: getRuntime<number>(store,`tail:${module}`) ?? null,
    targets: queued.n, largeLaunches, oldestLargeTargetAt: queued.oldest };
}
