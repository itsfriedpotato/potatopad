import { getRuntime } from "./observations.ts";
import type { Store } from "../store/index.ts";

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
  role: "crank" | "holder" | "hub";
  balanceWei: string | null;
  balanceUsd: number | null;
  gasFloorWei: string;
}
export interface RuntimeSnapshot {
  portals: PortalSnapshot[];
  wallets: WalletSnapshot[];
  dailyBurnUsd: number | null;
}
type Beat = { process: string; pid: number; at: number; info: string };

/** Observations are persisted with the crank heartbeat, so API restarts need no RPC. */
export function recordSnapshot(store: Store, snapshot: RuntimeSnapshot, now = Date.now()): void {
  store.heartbeat("keeper-observations", process.pid, now, snapshot as unknown as Record<string, unknown>);
}

export function status(store: Store, required = ["keeper-crank", "keeper-api"], now = Date.now()) {
  const beats = store.db.all<Beat>("SELECT process,pid,at,info FROM heartbeats");
  const heartbeat = required.map(name => {
    const row = beats.find(b => b.process === name);
    return { process: name, at: row?.at ?? null, healthy: row !== undefined && row.at <= now && now - row.at <= 120_000 };
  });
  const observations = beats.find(b => b.process === "keeper-observations");
  const snapshot: RuntimeSnapshot | null = observations ? JSON.parse(observations.info) as RuntimeSnapshot : null;
  const recent = store.db.get<{ total: number; proved: number }>(
    "SELECT count(*) total,coalesce(sum(verdict='proved'),0) proved FROM tx_journal WHERE updated_at>=? AND state IN ('included','dropped','replaced')", now - 600_000)!;
  const last = store.db.get<{ at: number | null }>("SELECT max(updated_at) at FROM tx_journal WHERE verdict='proved'")!.at;
  const sends = store.db.all<{ wallet: string; attempts: number; proved: number }>(
    "SELECT wallet,count(*) attempts,coalesce(sum(verdict='proved'),0) proved FROM tx_journal GROUP BY wallet");
  return {
    at: now, healthy: heartbeat.every(h => h.healthy), heartbeat,
    observationsAt: observations?.at ?? null,
    observationsStale: !observations || observations.at > now || now - observations.at > 120_000,
    portals: snapshot?.portals ?? [], wallets: snapshot?.wallets ?? [], dailyBurnUsd: snapshot?.dailyBurnUsd ?? null,
    ledger: { tick: getRuntime(store, "ledger:tick") ?? null, publication: getRuntime(store, "ledger:status") ?? null,
      feeCoverage: getRuntime(store, "ledger:coverage:fees") ?? null, transferCoverage: getRuntime(store, "ledger:coverage:treasury-transfers") ?? null },
    sends, successRate10m: recent.total ? recent.proved / recent.total : null,
    resolved10m: recent.total, lastSuccessfulSendAt: last,
    alerts: store.db.all<{ key: string; severity: string; first_at: number; last_at: number; count: number }>(
      "SELECT key,severity,first_at,last_at,count FROM alerts WHERE state='firing' ORDER BY key"),
  };
}
export type KeeperStatus = ReturnType<typeof status>;
