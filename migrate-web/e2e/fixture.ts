/**
 * The e2e fork (PRD v1.9 §9 tests), and the demo's (M1.9, EE2): arc-anvil on Arc at a recent block, reached through the tools'
 * read-only relay, with one ArgusMigration per state the page shows. The fork and its helpers are e2e/fork-kit.ts, shared by both.
 *
 *   node --import tsx e2e/fixture.ts <state.json>           the e2e suite's scenarios, at block 31,489,000, deployed directly
 *   node --import tsx e2e/fixture.ts <state.json> --demo    the demo's scenarios (demo/scenarios.ts), at the head less 5, deployed
 *                                                           through the deploy script's chain-5042 path
 *
 * Writes the state file, prints READY, and keeps the fork up until it gets SIGTERM or its stdin closes.
 */
import { writeFileSync } from "node:fs";
import { createPublicClient, http, type PublicClient } from "viem";
import { stopArcFork } from "../../tools/migrate-checks/scripts/arc-fork-node.js";
import { demoScenarios } from "../demo/scenarios";
import { SAFE, STRANGER, startKit, type Kit } from "./fork-kit";

export type { Scenario } from "./fork-kit";

/** HH1 (PRD v2.1): the e2e suite's fee is the 2.5% example; one scenario, "withdrawn-waived", is built with the fee waived (0). */
const FEE_BPS = 250n;

/** A recent block (the prompt asks for one at or after 31,489,000). */
export const FORK_BLOCK = 31_489_000n;

/** The e2e suite's scenarios. Time only moves forward on the fork, so the order matters. */
async function e2eScenarios(k: Kit) {
  const { deploy, open, depositAs, warp, toClaiming, tx, mcall, safeExec, add, snapshot, holders, H: { H1, H2, H3, H4 } } = k;
  // Every migration here uses durations inside ruling V3's bounds (deposit 1-60 days, claim 30-365, grace 7-90): the page runs the
  // tools' full deployment check, which refuses anything else.
  const DAY = 86_400n;
  // Burned, and (M1.9) Expired: the shortest windows V3 allows, deposited, launched, past burnAt. Burned is burned here; Expired is
  // left for the page's "Burn what's left" (burnAll) to burn.
  {
    const snap = snapshot(holders);
    const d = await deploy({ deposit: DAY, claim: 30n * DAY, grace: 7n * DAY });
    const e = await deploy({ deposit: DAY, claim: 30n * DAY, grace: 7n * DAY });
    await open(d.migration, snap);
    await open(e.migration, snap);
    await depositAs(d.migration, snap, H1, H1.balance / 20n);
    await depositAs(e.migration, snap, H4, H4.balance / 20n);
    await warp(DAY + 1n);
    await toClaiming(d.migration, FEE_BPS);
    await toClaiming(e.migration, FEE_BPS);
    await warp(30n * DAY + 1n);
    await tx(STRANGER, d.migration, mcall("burnAll", []), "burnAll");
    await add("burned", d, snap, { depositor: H1.address }, FEE_BPS);
    await add("expired", e, snap, { depositor: H4.address }, FEE_BPS);
  }
  // Claiming: H1 and H2 deposited; H3 is in the snapshot and didn't (the late claimer). A 30-day claim window, then 17 days pass,
  // so 13 days are left and the burn warning shows.
  {
    const snap = snapshot(holders);
    const d = await deploy({ deposit: DAY, claim: 30n * DAY, grace: 7n * DAY });
    await open(d.migration, snap);
    await depositAs(d.migration, snap, H1, H1.balance / 10n);
    await depositAs(d.migration, snap, H2, H2.balance / 2n);
    await warp(DAY + 1n);
    await toClaiming(d.migration, FEE_BPS);
    await warp(17n * DAY);
    await add("claiming", d, snap, { depositor: H2.address, late: H3.address }, FEE_BPS);
  }
  // Withdrawn: deposits taken by the Safe, nothing launched yet. HH1: "withdrawn-waived" is the same with the fee waived
  // (VITE_FEE_BPS=0): the page says "no fee", and /team's commands have no step 7. One warp for both, so no other scenario's clock moves.
  {
    const snap = snapshot(holders);
    const d = await deploy({ deposit: DAY, grace: 7n * DAY });
    const w = await deploy({ deposit: DAY, grace: 7n * DAY });
    await open(d.migration, snap);
    await open(w.migration, snap);
    await depositAs(d.migration, snap, H4, H4.balance / 4n);
    await depositAs(w.migration, snap, H4, H4.balance / 4n);
    await warp(DAY + 1n);
    await safeExec(d.migration, mcall("withdrawDeposits", [SAFE]), "withdrawDeposits");
    await safeExec(w.migration, mcall("withdrawDeposits", [SAFE]), "withdrawDeposits");
    await add("withdrawn", d, snap, { depositor: H4.address }, FEE_BPS);
    await add("withdrawn-waived", w, snap, { depositor: H4.address }, 0n);
  }
  // Cancelled: H4 deposited, then the Safe cancelled.
  {
    const snap = snapshot(holders);
    const d = await deploy();
    await open(d.migration, snap);
    await depositAs(d.migration, snap, H4, H4.balance / 4n);
    await safeExec(d.migration, mcall("cancel", []), "cancel");
    await add("cancelled", d, snap, { depositor: H4.address }, FEE_BPS);
  }
  // Open: the 14-day window, nobody has deposited. H1 deposits through the page.
  {
    const snap = snapshot(holders);
    const d = await deploy();
    await open(d.migration, snap);
    await add("open", d, snap, { depositor: H1.address }, FEE_BPS);
  }
  // Created: deployed, not opened.
  await add("created", await deploy(), null, {}, FEE_BPS);
  // A genuine ArgusMigration owned by someone other than the pinned Safe: the page must refuse it.
  {
    const snap = snapshot(holders);
    const d = await deploy({ owner: STRANGER });
    await add("wrong-owner", d, snap, { depositor: H1.address }, FEE_BPS);
  }
}

async function main() {
  const statePath = process.argv[2];
  if (!statePath) throw new Error("usage: fixture.ts <state.json> [--demo]");
  const demo = process.argv.includes("--demo");
  const upstream = process.env.ARC_RPC_URL;
  if (!upstream) throw new Error("ARC_RPC_URL is not set");
  // The demo forks a recent block: the head less 5, read from the endpoint (as rehearse:live does).
  const block = demo ? (await (createPublicClient({ transport: http(upstream, { retryCount: 3, timeout: 60_000 }) }) as PublicClient).getBlockNumber()) - 5n : FORK_BLOCK;
  const k = await startKit(demo ? { upstream, block, deployWith: "script", namePrefix: "Kairo Reborn DEMO", symbolPrefix: "KDEMO" } : { upstream, block, deployWith: "direct" });
  if (demo) await demoScenarios(k);
  else await e2eScenarios(k);

  const head = await k.client.getBlockNumber();
  const { H1, H2, H3, H4 } = k.H;
  writeFileSync(statePath, JSON.stringify({ rpcUrl: k.rpcUrl, forkBlock: k.forkBlock.toString(), headAfterSetup: head.toString(), holders: { H1: H1.address, H2: H2.address, H3: H3.address, H4: H4.address }, holderBalances: Object.fromEntries(k.holders.map((h) => [h.address, h.balance.toString()])), stranger: STRANGER, scenarios: k.scenarios }, null, 2));
  console.log(`READY ${statePath}`);
  // SIGTERM and stdin closing often arrive together. One stop, shared: a second call would see the fork already marked stopped and
  // exit at once, cutting short the first one's wait for arc-anvil (and its SIGKILL fallback).
  let stopping: Promise<never> | null = null;
  const stop = () =>
    (stopping ??= (async () => {
      await stopArcFork();
      process.exit(0);
    })());
  // A parent that has already exited leaves these pipes broken: an EPIPE must not end the process before the fork is stopped.
  process.stdout.on("error", () => undefined);
  process.stderr.on("error", () => undefined);
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  process.stdin.on("end", stop);
  process.stdin.resume();
}

main().catch(async (e) => {
  console.error(`FIXTURE FAILED: ${e instanceof Error ? e.message.replace(/https?:\/\/(?!127\.0\.0\.1)\S+/g, "<url>") : String(e)}`);
  await stopArcFork();
  process.exit(1);
});
