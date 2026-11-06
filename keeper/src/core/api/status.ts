import { getRuntime } from "./observations.ts";
import type { Store } from "../store/index.ts";
import { DELIVERY_FAILING_MS, DELIVERY_KEY } from "../alerts/engine.ts";
import type { DeliveryState } from "../alerts/engine.ts";

export interface PortalSnapshot {
  portal: string;
  observedLaunches?: number;
  completeCoverage?: boolean;
  collectable: number | null;
  unallocatedQuote: number | null;
  unallocatedToken: number | null;
  creatorCredit: number | null;
  holderReserve: number | null;
  escrowLanes: Record<string, number | null>;
  escrowRawByQuote?: Record<string, Record<string,string>> | null;
  registrySeen: number;
  registryExpected: number | null;
  followerLag: number | null;
  censusAt: number | null;
  tailAt: number | null;
  targets: number;
  targetsKnown?: boolean;
  largeLaunches: { token: string; valueUsd: number; waitingSince: number }[];
  oldestLargeTargetAt: number | null;
}
export interface WalletSnapshot {
  address: string;
  role: "crank" | "holder" | "hub" | "addon";
  balanceWei: string | null;
  balanceUsd: number | null;
  gasFloorWei: string;
  /** AF-23: the reserved native floor the lane keeps (the largest of KEEPER_GAS_FLOOR_WEI, `gasFloorWei`, a hub's reserve). */
  floorWei?: string;
}
export interface RuntimeSnapshot {
  portals: PortalSnapshot[];
  wallets: WalletSnapshot[];
  dailyBurnUsd: number | null;
  /** Day-one D1 item 5: wei cost of one send at the current gas ceiling (maxGas × maxGasPriceWei); null when not sending. */
  oneSendWei?: string | null;
  /** Day-one D1 item 8: the latest observed eth_gasPrice and the configured price ceiling (maxGasPriceWei), in wei. */
  gasPriceWei?: string | null;
  gasCeilingWei?: string | null;
}
type Beat = { process: string; pid: number; at: number; info: string };

/** Observations are persisted with the crank heartbeat, so API restarts need no RPC. */
export function recordSnapshot(store: Store, snapshot: RuntimeSnapshot, now = Date.now()): void {
  store.heartbeat("keeper-observations", process.pid, now, snapshot as unknown as Record<string, unknown>);
}

/** A heartbeat older than this is a dead process; a progress marker older than this is stalled work. */
export const HEARTBEAT_MAX_MS = 120_000;
export const PROGRESS_MAX_MS = 120_000;
/** G-4: crank starts recorded within this window, at or above the limit, are a crash loop. */
export const RESTART_WINDOW_MS = 300_000;
export const RESTART_LIMIT = 3;
/** A crank that has stayed running this long has left its crash loop, whatever its recent starts. */
export const STABLE_RUNNING_MS = 120_000;
/** Crank progress markers (keeper_runtime): each, once written, must stay fresh. */
export const PROGRESS_MARKERS = ["p9:discovered-at", "p9:planned-at", "crank:dispatch-at", "crank:rpc-ok-at"] as const;

/** Run B13 item 7: the queries /status runs on the journal and keeper_runtime, bounded or indexed (migration 023), exported for the plan test. */
export const STATUS_SQL = {
  /** Rows resolved in the window: one partial-index probe per state (a dropped or replaced row has no verdict), never a scan. */
  recent: "SELECT sum(total) total,sum(proved) proved FROM (SELECT count(*) total,coalesce(sum(verdict='proved'),0) proved FROM tx_journal WHERE state='included' AND updated_at>=? UNION ALL SELECT count(*),0 FROM tx_journal WHERE state='dropped' AND updated_at>=? UNION ALL SELECT count(*),0 FROM tx_journal WHERE state='replaced' AND updated_at>=?)",
  /** The newest proved inclusion: the last entry of the partial index (a verdict exists only on an included row); named,
   * because the planner would otherwise walk every included row through (state, updated_at). */
  lastProved: "SELECT max(updated_at) at FROM tx_journal INDEXED BY tx_journal_proved_updated WHERE state='included' AND verdict='proved'",
  /** Per-wallet counters kept by triggers (tx_journal_wallet_stats), not a GROUP BY over the journal. */
  sends: "SELECT wallet,attempts,proved FROM tx_journal_wallet_stats ORDER BY wallet",
  /** The v4 backfill rows by key range (a LIKE prefix would scan keeper_runtime, which holds a row per P9 receipt). */
  v4Pools: "SELECT value FROM keeper_runtime WHERE key>='p9:v4-pools:' AND key<'p9:v4-pools;' ORDER BY key",
  /** Run B14 item 1: every quote's TWAP guard state (`p9:twap-guard:<quote>`), by key range as above. */
  twapGuard: "SELECT value FROM keeper_runtime WHERE key>='p9:twap-guard:' AND key<'p9:twap-guard;' ORDER BY key",
  /** Run B18 items 1 and 2: each feed's duty state (`p9:addon:<asset>`) and each add-on route's read (`p9:addon-read:<asset>`). */
  addonFeeds: "SELECT value FROM keeper_runtime WHERE key>='p9:addon:' AND key<'p9:addon;' ORDER BY key",
  addonReads: "SELECT value FROM keeper_runtime WHERE key>='p9:addon-read:' AND key<'p9:addon-read;' ORDER BY key",
} as const;

/**
 * Keeper health. `healthy` (G-4) is true only when every required process is
 * alive AND the work is progressing; `unhealthy` names each reason otherwise:
 *  - a required heartbeat is stale, or the crank's says it never left boot (it
 *    heartbeats before RPC and lanes; a crash loop rewrites "boot" each restart);
 *  - with the crank required: observations stale, a progress marker stale (P9
 *    discovery, the dispatch loop, a successful RPC), a lane halted, or the crank
 *    started RESTART_LIMIT times within RESTART_WINDOW_MS and the current one has
 *    not yet stayed running for STABLE_RUNNING_MS (a crash loop);
 *  - the alert channel has been failing for DELIVERY_FAILING_MS (G-7).
 * Run B13 item 7: this is all /healthz needs, and it reads heartbeats and keeper_runtime by key only, never the
 * journal; /status adds the rest below. Both outputs are unchanged.
 */
export function health(store: Store, required = ["keeper-crank", "keeper-api"], now = Date.now()) {
  const beats = store.db.all<Beat>("SELECT process,pid,at,info FROM heartbeats");
  const heartbeat = required.map(name => {
    const row = beats.find(b => b.process === name);
    let phase: string | undefined;
    try { phase = row ? (JSON.parse(row.info) as { phase?: string }).phase : undefined; } catch { phase = undefined; }
    const fresh = row !== undefined && row.at <= now && now - row.at <= HEARTBEAT_MAX_MS;
    return { process: name, at: row?.at ?? null, healthy: fresh && phase !== "boot", ...(phase ? { phase } : {}) };
  });
  const observations = beats.find(b => b.process === "keeper-observations");
  const snapshot: RuntimeSnapshot | null = observations ? JSON.parse(observations.info) as RuntimeSnapshot : null;
  const observationsStale = !observations || observations.at > now || now - observations.at > HEARTBEAT_MAX_MS;
  const unhealthy: string[] = heartbeat.filter(h => !h.healthy).map(h => h.phase === "boot" ? `heartbeat:${h.process}:never-reached-run-loop` : `heartbeat:${h.process}`);
  if (required.includes("keeper-crank")) {
    if (observationsStale) unhealthy.push("observations-stale");
    for (const key of PROGRESS_MARKERS) {
      const at = getRuntime<number>(store, key);
      if (typeof at === "number" && (at > now || now - at > PROGRESS_MAX_MS)) unhealthy.push(`progress-stale:${key}`);
    }
    const starts = (getRuntime<number[]>(store, "crank:starts") ?? []).filter(t => t <= now && now - t <= RESTART_WINDOW_MS);
    const runningSince = getRuntime<number>(store, "crank:running-since");
    const stable = typeof runningSince === "number" && runningSince <= now && now - runningSince >= STABLE_RUNNING_MS && runningSince >= Math.max(...starts, 0);
    if (starts.length >= RESTART_LIMIT && !stable) unhealthy.push(`crank-restarting:${starts.length}-starts-in-${RESTART_WINDOW_MS / 60_000}-min`);
    for (const l of getRuntime<{ halted: { wallet: string }[] }>(store, "crank:lanes")?.halted ?? []) unhealthy.push(`lane-halted:${l.wallet}`);
  }
  const delivery = getRuntime<DeliveryState>(store, DELIVERY_KEY);
  if (delivery?.failingSince !== undefined && now - delivery.failingSince >= DELIVERY_FAILING_MS) unhealthy.push("alert-delivery-failing");
  return { at: now, healthy: unhealthy.length === 0, unhealthy, heartbeat, observationsAt: observations?.at ?? null, observationsStale, snapshot };
}
export type KeeperHealth = ReturnType<typeof health>;

/** The pre-023 reads, for a store that predates migration 023 (a read-only cutover view of an old store, test fixtures). */
const LEGACY_SQL = {
  recent: "SELECT count(*) total,coalesce(sum(verdict='proved'),0) proved FROM tx_journal WHERE updated_at>=? AND state IN ('included','dropped','replaced')",
  lastProved: "SELECT max(updated_at) at FROM tx_journal WHERE verdict='proved'",
  sends: "SELECT wallet,count(*) attempts,coalesce(sum(verdict='proved'),0) proved FROM tx_journal GROUP BY wallet",
} as const;

/** Keeper status: health plus the snapshot, the journal's bounded figures and the firing alerts (the /status body). */
export function status(store: Store, required = ["keeper-crank", "keeper-api"], now = Date.now()) {
  const { snapshot, ...h } = health(store, required, now);
  // Run B13 item 7: the bounded reads need migration 023's index and counters (every keeper store has them: Store.open
  // migrates); only a store opened without them (the cutover commands' read-only view of an older store) scans as before.
  const sql = store.db.get("SELECT 1 FROM sqlite_master WHERE type='index' AND name='tx_journal_proved_updated'") ? STATUS_SQL : LEGACY_SQL;
  const since = now - 600_000;
  const recent = store.db.get<{ total: number; proved: number }>(sql.recent, ...(sql === STATUS_SQL ? [since, since, since] : [since]))!;
  const last = store.db.get<{ at: number | null }>(sql.lastProved)!.at;
  const sends = store.db.all<{ wallet: string; attempts: number; proved: number }>(sql.sends);
  return {
    ...h,
    portals: snapshot?.portals ?? [], wallets: snapshot?.wallets ?? [], dailyBurnUsd: snapshot?.dailyBurnUsd ?? null,
    oneSendWei: snapshot?.oneSendWei ?? null,
    gasPriceWei: snapshot?.gasPriceWei ?? null, gasCeilingWei: snapshot?.gasCeilingWei ?? null,
    ledger: { tick: getRuntime(store, "ledger:tick") ?? null, publication: getRuntime(store, "ledger:status") ?? null,
      feeCoverage: getRuntime(store, "ledger:coverage:fees") ?? null, transferCoverage: getRuntime(store, "ledger:coverage:treasury-transfers") ?? null },
    // R2-K-3: which pools the C9 protocol-fee watch covers (Portal 9, Portal 8 and its source) and how many.
    c9: getRuntime(store, "c9:watch") ?? null,
    // Run B13 item 3: the holder process's Portal 8 holder census (`holders:p8`): head, span, requests, launches, caughtUp,
    // behind, minCursor, behindBlocks, reset, estimatedTicksLeft, intervalMs, at; run B14 item 2: `mode` (`census` or `push`,
    // holderFile p8); run B16 item 5(b): `lagBlocks`, `atHead`; run B16b item 2: `blocksPerTick` (what `lagBlocks` is
    // derived from). Null until the holder's first P8 tick.
    p8Holders: getRuntime(store, "holders:p8") ?? null,
    // Run B12 item 1: each v4 PoolManager's hookless-pool stream (`p9:v4-pools:<manager>`): fromBlock, cursor, head,
    // remainingBlocks, caughtUp, chunkSpan, chunksRead, passesLeft, pools, at. Empty until the monitor's first pass.
    v4Pools: store.db.all<{ value: string }>(STATUS_SQL.v4Pools).map(r => JSON.parse(r.value) as Record<string, unknown>),
    // Run B14 item 1: each monitored quote's TWAP guard (`p9:twap-guard:<quote>`): routePools, needsGuard, source (manual
    // pin, auto, or null), venue, choice (the automatic choice: pool, dollars, why, chosenAt, v4Only), autoReason, band,
    // missing (the reason while p9:twap-guard-missing holds), deviationBps, at. Empty until the monitor's first pass.
    twapGuard: store.db.all<{ value: string }>(STATUS_SQL.twapGuard).map(r => JSON.parse(r.value) as Record<string, unknown>),
    // Run B18: the add-on. `feeds`: minSpacing, lastSample, dueAt, due, keeperOk, sending, lastRefusal. `reads`: mode (recorded or safe),
    // ageS, priceUsd, refused (the reader's error), the band or the expiry. Empty with no add-on block and no add-on route.
    addon: { feeds: store.db.all<{ value: string }>(STATUS_SQL.addonFeeds).map(r => JSON.parse(r.value) as Record<string, unknown>),
        reads: store.db.all<{ value: string }>(STATUS_SQL.addonReads).map(r => JSON.parse(r.value) as Record<string, unknown>) },
    sends, successRate10m: recent.total ? recent.proved / recent.total : null,
    resolved10m: recent.total, lastSuccessfulSendAt: last,
    // G-1: critical first, capped; `alertsFiring` is the full count.
    alerts: store.db.all<{ key: string; severity: string; first_at: number; last_at: number; count: number }>(
      "SELECT key,severity,first_at,last_at,count FROM alerts WHERE state='firing' ORDER BY severity='critical' DESC, last_at DESC LIMIT 100"),
    alertsFiring: store.db.get<{ n: number }>("SELECT count(*) n FROM alerts WHERE state='firing'")!.n,
  };
}
export type KeeperStatus = ReturnType<typeof status>;
