/**
 * The demo's scenarios (M1.9, EE2): one migration per state worth clicking through, each deployed through the deploy script's
 * chain-5042 path (owner = the pinned Safe, Portal = the pinned Portal) on a local fork. Built with the e2e suite's own helpers
 * (e2e/fork-kit.ts). Time only moves forward on a fork, so the order matters: the scenarios that need time to pass are built first.
 */
import type { Kit } from "../e2e/fork-kit";
import { SAFE } from "../e2e/fork-kit";

const DAY = 86_400n;

export async function demoScenarios(k: Kit) {
  const { deploy, open, depositAs, warp, toClaiming, mcall, safeExec, add, snapshot, holders, H: { H1, H2, H3, H4 } } = k;
  const uri = "ipfs://demo-proofs-local-only";
  // Past burnAt: deposited, launched, and the claim window (30 days, V3's shortest) is over. Nobody has burned yet: try
  // "Burn what's left" from any wallet.
  {
    const snap = snapshot(holders);
    const d = await deploy({ deposit: DAY, claim: 30n * DAY, grace: 7n * DAY });
    await open(d.migration, snap, uri);
    await depositAs(d.migration, snap, H4, H4.balance / 20n);
    await warp(DAY + 1n);
    await toClaiming(d.migration);
    await warp(30n * DAY + 1n);
    await add("past-burn", d, snap, { depositor: H4.address });
  }
  // Claiming: H1 and H2 deposited on time and can claim; H3 is in the snapshot and didn't, so it can late-claim. 90 days to claim.
  {
    const snap = snapshot(holders);
    const d = await deploy({ deposit: DAY, grace: 7n * DAY });
    await open(d.migration, snap, uri);
    await depositAs(d.migration, snap, H1, H1.balance / 10n);
    await depositAs(d.migration, snap, H2, H2.balance / 2n);
    await warp(DAY + 1n);
    await toClaiming(d.migration);
    await add("claiming", d, snap, { depositor: H2.address, late: H3.address });
  }
  // Withdrawn: the Safe has taken the deposits; nothing launched yet. Holders can only wait.
  {
    const snap = snapshot(holders);
    const d = await deploy({ deposit: DAY, grace: 7n * DAY });
    await open(d.migration, snap, uri);
    await depositAs(d.migration, snap, H4, H4.balance / 4n);
    await warp(DAY + 1n);
    await safeExec(d.migration, mcall("withdrawDeposits", [SAFE]), "withdrawDeposits");
    await add("withdrawn", d, snap, { depositor: H4.address });
  }
  // Open, with a deposit: the full 14-day window, H2 has deposited a quarter; H1, H3 and H4 haven't yet.
  {
    const snap = snapshot(holders);
    const d = await deploy();
    await open(d.migration, snap, uri);
    await depositAs(d.migration, snap, H2, H2.balance / 4n);
    await add("open", d, snap, { depositor: H1.address, deposited: H2.address });
  }
}
