/**
 * SOAK HARNESS ONLY. Owed work at a point in time, attributed to escrow, launch and leg, and classified:
 *
 *   active        work the keeper can see and must settle: any of it left after the drain is a KEEPER finding
 *   quarantined   on a launch with an uncleared p9_quarantine row: parked by design until an operator acts
 *   harness       a dividend owed to a holder with no token balance on the canonical chain. The workload
 *                 mints to a holder, then accrues to it; when a harness reorg drops the mint but not the
 *                 accrue, the holder never received a Transfer, so no keeper can learn of it. Overnight
 *                 2026-10-06/07: one such holder, 19,296 raw units owed after the drain (REPORT addendum).
 *                 A holder WITH a canonical balance is never put here, so a keeper that misses a real
 *                 Transfer still shows as active work.
 *
 * Every escrow's legs are summed and checked against the mock's own created - settled.
 */
import type { Address } from "viem";
import type { Workload } from "./chain.ts";

export interface LaunchOwed {
  token: Address; escrow: Address; owed: string; legsMatch: boolean;
  legs: { lane1: string; lane3: string; lane4: string; creator: string; treasury: string; dividends: string };
  orphanedDividends: { holder: Address; pending: string }[];
  class: "active" | "quarantined";
}
export interface OwedReport {
  owedNow: bigint; active: bigint; quarantined: bigint; harness: bigint;
  router: bigint; desk: bigint;
  byLaunch: LaunchOwed[];
}

export async function owedReport(w: Workload, quarantined: ReadonlySet<string>): Promise<OwedReport> {
  const d = w.d, rd = <T>(to: Address, c: string, f: string, args: unknown[] = []) => w.read<T>(to, c, f, args);
  const count = Number(await rd<bigint>(d.portal, "SoakPortal", "launchCount"));
  let owedNow = 0n, active = 0n, parked = 0n, harness = 0n;
  const byLaunch: LaunchOwed[] = [];
  for (let i = 0; i < count; i++) {
    const token = (await rd<Address>(d.portal, "SoakPortal", "tokenAt", [BigInt(i)])).toLowerCase() as Address;
    const escrow = ((await rd<{ escrow: Address }>(d.portal, "SoakPortal", "launches", [token])).escrow).toLowerCase() as Address;
    const [created, settled] = await Promise.all(["created", "settled"].map(f => rd<bigint>(escrow, "SoakEscrow", f)));
    const owed = created! - settled!;
    owedNow += owed;
    if (owed === 0n) continue;
    const [lane1, lane3, lane4] = await Promise.all([1, 3, 4].map(n => rd<bigint>(escrow, "SoakEscrow", "laneBudget", [n])));
    const epoch = await rd<bigint>(escrow, "SoakEscrow", "currentEpoch");
    let creator = 0n;
    for (let e = 0n; e <= epoch; e++) creator += await rd<bigint>(escrow, "SoakEscrow", "legOwedRaw", [e]);
    const [treasury, surplus, forfeit] = await Promise.all(["owedTreasury", "dividendSurplusOwed", "poolForfeitOwed"].map(f => rd<bigint>(escrow, "SoakEscrow", f)));
    const dividends = await rd<bigint>(token, "SoakToken", "rawLiability");
    const orphanedDividends: LaunchOwed["orphanedDividends"] = [];
    for (const holder of w.holdersByToken.get(token) ?? []) {
      const pending = await rd<bigint>(token, "SoakToken", "pendingOf", [holder]);
      if (pending > 0n && await rd<bigint>(token, "SoakToken", "balanceOf", [holder]) === 0n) orphanedDividends.push({ holder, pending: String(pending) });
    }
    const orphaned = orphanedDividends.reduce((a, o) => a + BigInt(o.pending), 0n);
    const legsSum = lane1! + lane3! + lane4! + creator + treasury! + surplus! + forfeit! + dividends;
    const isParked = quarantined.has(token);
    if (isParked) parked += owed - orphaned; else active += owed - orphaned;
    harness += orphaned;
    byLaunch.push({
      token, escrow, owed: String(owed), legsMatch: legsSum === owed,
      legs: { lane1: String(lane1), lane3: String(lane3), lane4: String(lane4), creator: String(creator), treasury: String(treasury! + surplus! + forfeit!), dividends: String(dividends) },
      orphanedDividends, class: isParked ? "quarantined" : "active",
    });
  }
  const [rc, rs, dc, ds] = await Promise.all([[d.router, "SoakRouter", "created"], [d.router, "SoakRouter", "settled"], [d.desk, "SoakDesk", "created"], [d.desk, "SoakDesk", "settled"]].map(([a, c, f]) => rd<bigint>(a as Address, c!, f!)));
  const router = rc! - rs!, desk = dc! - ds!;
  owedNow += router + desk; active += router + desk;
  return { owedNow, active, quarantined: parked, harness, router, desk, byLaunch };
}

export const owedJson = (r: OwedReport) => ({ owedNow: String(r.owedNow), active: String(r.active), quarantinedByDesign: String(r.quarantined), harnessOrphaned: String(r.harness), router: String(r.router), desk: String(r.desk), byLaunch: r.byLaunch });
