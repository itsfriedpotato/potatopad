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
import { createPublicClient, encodeFunctionData, http, parseAbi, type PublicClient } from "viem";
import { stopArcFork } from "../../tools/migrate-checks/scripts/arc-fork-node.js";
import { demoScenarios } from "../demo/scenarios";
import { DEFAULT_FEE_BPS, EXAMPLE_PAID_FEE_BPS } from "../../tools/migrate-checks/src/fee.js";
import { KAIRO, SAFE, STRANGER, startKit, type Kit } from "./fork-kit";

export type { Scenario } from "./fork-kit";

/**
 * HH2 (PRD v2.1): the e2e suite's fee is the baseline, DEFAULT_FEE_BPS (0, as KAIRO launches); one scenario, "withdrawn-paid", is built
 * with the example paid fee (EXAMPLE_PAID_FEE_BPS) so step 7 stays exercised.
 */
const FEE_BPS = DEFAULT_FEE_BPS;

/** A recent block (the prompt asks for one at or after 31,489,000). */
export const FORK_BLOCK = 31_489_000n;

/** The e2e suite's scenarios. Time only moves forward on the fork, so the order matters. */
async function e2eScenarios(k: Kit) {
  const { deploy, open, depositAs, warp, toClaiming, tx, mcall, safeExec, add, snapshot, holders, H: { H1, H2, H3, H4 } } = k;
  const kairoTransfer = (to: string, amount: bigint) => encodeFunctionData({ abi: parseAbi(["function transfer(address,uint256) returns (bool)"]), functionName: "transfer", args: [to as `0x${string}`, amount] });
  // R10-21: every migration here uses the Arc pins (14-day deposit, 90-day claim, 30-day grace), the only durations the tools and the page
  // accept on chain 5042; the fork's clock is warped across them. (Before M1.11 they used V3's shortest windows.) The page runs the
  // tools' full deployment check, which refuses anything else.
  const DAY = 86_400n;
  // Burned, and (M1.9) Expired: the shortest windows V3 allows, deposited, launched, past burnAt. Burned is burned here; Expired is
  // left for the page's "Burn what's left" (burnAll) to burn.
  {
    const snap = snapshot(holders);
    const d = await deploy();
    const e = await deploy();
    await open(d.migration, snap);
    await open(e.migration, snap);
    await depositAs(d.migration, snap, H1, H1.balance / 20n);
    await depositAs(e.migration, snap, H4, H4.balance / 20n);
    await warp(14n * DAY + 1n);
    await toClaiming(d.migration, FEE_BPS, { snap });
    await toClaiming(e.migration, FEE_BPS, { snap });
    await warp(90n * DAY + 1n);
    await tx(STRANGER, d.migration, mcall("burnAll", []), "burnAll");
    await add("burned", d, snap, { depositor: H1.address }, FEE_BPS);
    await add("expired", e, snap, { depositor: H4.address }, FEE_BPS);
  }
  // Claiming: H1 and H2 deposited; H3 is in the snapshot and didn't, and held through the sale (the honest late claimer). HH3/HH6: H4
  // moved three quarters of its KAIRO away inside the window (after withdrawDeposits, before the sale) and got it back after, so the
  // checkpoint caps its late claim at the quarter it kept (the capped holder). HH5: "claiming-reserve-short" is a Safe that stated a
  // lateTotal of 2,000 KAIRO, below the real quotas; H2 late-claims exactly that in setup, so the reserve is spent and H3's late claim is refused for want of
  // reserve. (HH5 removed M1.11's "claiming-noroot": depositNewToken refuses without a root, so Claiming never lacks one.) A 90-day claim
  // window, then 63 + 14 days pass (the Withdrawn block warps too), so about 12 days are left and the burn warning shows. One warp for both.
  {
    const snap = snapshot(holders);
    const d = await deploy();
    const r = await deploy();
    await open(d.migration, snap);
    await open(r.migration, snap);
    await depositAs(d.migration, snap, H1, H1.balance / 10n);
    await depositAs(d.migration, snap, H2, H2.balance / 2n);
    await depositAs(r.migration, snap, H1, H1.balance / 10n);
    await warp(14n * DAY + 1n);
    const moved = H4.balance - H4.balance / 4n;
    await toClaiming(d.migration, FEE_BPS, {
      snap,
      beforeSale: async () => void (await tx(H4.address, KAIRO, kairoTransfer(STRANGER, moved), "H4 moves KAIRO away before the sale")),
      afterSale: async () => void (await tx(STRANGER, KAIRO, kairoTransfer(H4.address, moved), "H4 gets it back after the sale")),
    });
    // The Safe states L = 2,000 KAIRO; H2 claims exactly that, so the reserve is spent and H2 keeps the rest of its KAIRO (the Open
    // scenario's contract-holder test deposits from H2 later on the same fork).
    const stated = 2_000n * 10n ** 18n;
    await toClaiming(r.migration, FEE_BPS, { snap, lateTotal: (entries) => {
      if (entries.find((e) => e.address === H2.address)!.amount < stated) throw new Error("H2's quota is below the stated lateTotal");
      return stated;
    } });
    await k.lateClaimAs(r.migration, snap, H2, stated);
    // 63 days now, and the Withdrawn scenario below warps 14 more: 12 days are left when the tests run, so the burn warning shows.
    await warp(63n * DAY);
    await add("claiming", d, snap, { depositor: H2.address, late: H3.address, capped: H4.address }, FEE_BPS);
    await add("claiming-reserve-short", r, snap, { depositor: H1.address, late: H3.address, spent: H2.address }, FEE_BPS);
  }
  // Withdrawn: deposits taken by the Safe, nothing launched yet. HH2: "withdrawn-paid" is the same with the example paid fee
  // (VITE_FEE_BPS=250): the page states the percentage, and /team has step 7. One warp for both, so no other scenario's clock moves.
  {
    const snap = snapshot(holders);
    const d = await deploy();
    const w = await deploy();
    await open(d.migration, snap);
    await open(w.migration, snap);
    await depositAs(d.migration, snap, H4, H4.balance / 4n);
    await depositAs(w.migration, snap, H4, H4.balance / 4n);
    await warp(14n * DAY + 1n);
    await safeExec(d.migration, mcall("withdrawDeposits", [SAFE]), "withdrawDeposits");
    await safeExec(w.migration, mcall("withdrawDeposits", [SAFE]), "withdrawDeposits");
    await add("withdrawn", d, snap, { depositor: H4.address }, FEE_BPS);
    await add("withdrawn-paid", w, snap, { depositor: H4.address }, EXAMPLE_PAID_FEE_BPS);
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
