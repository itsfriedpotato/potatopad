/**
 * The demo's scenarios (M1.9, EE2): one migration per state worth clicking through, each deployed through the deploy script's
 * chain-5042 path (owner = the pinned Safe, Portal = the pinned Portal) on a local fork. Built with the e2e suite's own helpers
 * (e2e/fork-kit.ts). Time only moves forward on a fork, so the order matters: the scenarios that need time to pass are built first.
 */
import type { Kit } from "../e2e/fork-kit";
import { SAFE } from "../e2e/fork-kit";
import { DEFAULT_FEE_BPS } from "../../tools/migrate-checks/src/fee.js";

const DAY = 86_400n;

/** HH2 (PRD v2.1): the demo's fee is the baseline, 0 (as KAIRO launches), and its pages are built with VITE_FEE_BPS=0. */
export const DEMO_FEE_BPS = DEFAULT_FEE_BPS;

export async function demoScenarios(k: Kit) {
  const { deploy, open, depositAs, warp, toClaiming, mcall, safeExec, add, snapshot, holders, H: { H1, H2, H3, H4 } } = k;
  const uri = "ipfs://demo-proofs-local-only";
  // Past burnAt: deposited, launched, and the claim window (90 days, the Arc pin) is over. Nobody has burned yet: try
  // "Burn what's left" from any wallet. M1.10 (R9-08): the deploy script's chain-5042 path takes only the pinned windows (14-day
  // deposit, 90-day claim, 30-day grace, 2,500 bps), so every scenario deploys with them and the fork's clock is warped across them.
  {
    const snap = snapshot(holders);
    const d = await deploy();
    await open(d.migration, snap, uri);
    await depositAs(d.migration, snap, H4, H4.balance / 20n);
    await warp(14n * DAY + 1n);
    await toClaiming(d.migration, DEMO_FEE_BPS, { snap });
    await warp(90n * DAY + 1n);
    await add("past-burn", d, snap, { depositor: H4.address }, DEMO_FEE_BPS);
  }
  // Claiming: H1 and H2 deposited on time and can claim; H3 is in the snapshot and didn't, so it can late-claim. 90 days to claim (the Arc pin).
  {
    const snap = snapshot(holders);
    const d = await deploy();
    await open(d.migration, snap, uri);
    await depositAs(d.migration, snap, H1, H1.balance / 10n);
    await depositAs(d.migration, snap, H2, H2.balance / 2n);
    await warp(14n * DAY + 1n);
    await toClaiming(d.migration, DEMO_FEE_BPS, { snap });
    await add("claiming", d, snap, { depositor: H2.address, late: H3.address }, DEMO_FEE_BPS);
  }
  // Withdrawn: the Safe has taken the deposits; nothing launched yet. Holders can only wait.
  {
    const snap = snapshot(holders);
    const d = await deploy();
    await open(d.migration, snap, uri);
    await depositAs(d.migration, snap, H4, H4.balance / 4n);
    await warp(14n * DAY + 1n);
    await safeExec(d.migration, mcall("withdrawDeposits", [SAFE]), "withdrawDeposits");
    await add("withdrawn", d, snap, { depositor: H4.address }, DEMO_FEE_BPS);
  }
  // Open, with a deposit: the full 14-day window, H2 has deposited a quarter; H1, H3 and H4 haven't yet.
  {
    const snap = snapshot(holders);
    const d = await deploy();
    await open(d.migration, snap, uri);
    await depositAs(d.migration, snap, H2, H2.balance / 4n);
    await add("open", d, snap, { depositor: H1.address, deposited: H2.address }, DEMO_FEE_BPS);
  }
}
