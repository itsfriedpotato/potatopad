/**
 * HH1 (PRD v2.1 §9.1): the page's fee must equal the plan's feeBps. Nothing else ties the two together: VITE_FEE_BPS is read at build
 * time, the plan at signing time. The build stamps the fee it was given into dist/index.html (`<meta name="argus-migrate-fee-bps">`,
 * from index.html's %VITE_FEE_BPS%), and `npm run check:fee -- --plan <plan.json> --announced-fee-bps <the announced bps>` refuses a build whose fee differs from the plan's or the announcement's.
 * Run it after every build, before the page is published: the page is rebuilt during the deposit and claim windows (R9-18).
 * The relative import (not "@tools") lets scripts/check-fee.ts run it under tsx.
 */
import { checkAnnouncedFee, feeBpsFromText, feePercent, feeTermsOf } from "../../../tools/migrate-checks/src/fee.js";

export class PageFeeMismatch extends Error {}

/** The fee the built page carries, read from its index.html. A missing tag or an unreplaced %VITE_FEE_BPS% is refused like a bad setting. */
export function builtFeeBps(html: string): bigint {
  const tags = [...html.matchAll(/<meta\s+name="argus-migrate-fee-bps"\s+content="([^"]*)"\s*\/?>/g)];
  if (tags.length !== 1) throw new PageFeeMismatch(`PAGE_FEE_NOT_STATED: the built index.html has ${tags.length} argus-migrate-fee-bps tags, and must have exactly one`);
  return feeBpsFromText(tags[0][1] === "%VITE_FEE_BPS%" ? undefined : tags[0][1], "the built page's VITE_FEE_BPS");
}

/** Refuses unless the built page's fee is exactly the plan's feeBps. Returns the line to print. */
export function checkPageFee(html: string, planText: string, announced: string | undefined): string {
  const page = builtFeeBps(html);
  let plan: unknown;
  try {
    plan = JSON.parse(planText);
  } catch {
    throw new PageFeeMismatch("PAGE_FEE_NOT_PLAN: the plan file isn't JSON");
  }
  if (typeof plan !== "object" || plan === null || Array.isArray(plan)) throw new PageFeeMismatch("PAGE_FEE_NOT_PLAN: the plan file isn't a JSON object");
  // Page audit round 2, L-4: the tools' whole fee terms, so a plan they would refuse (waived with a wallet, paid without one) isn't passed here.
  const planBps = feeTermsOf(plan as Record<string, unknown>).feeBps;
  // Page audit round 3, M-1 (unreviewed: after the last round): the page is held to the announcement too, not only to a plan that could be
  // edited after openDeposits. The figure is typed from the step 4 announcement (or open-check's Fee line at step 3, before it is out).
  checkAnnouncedFee(planBps, announced);
  const show = (b: bigint) => (b === 0n ? "WAIVED (0 bps)" : `${feePercent(b)} (${b} bps)`);
  if (page !== planBps) throw new PageFeeMismatch(`PAGE_FEE_NOT_PLAN: the built page tells holders the fee is ${show(page)}, and the plan's feeBps is ${show(planBps)}. Rebuild the page with VITE_FEE_BPS=${planBps}; do not publish this build`);
  return `PAGE FEE OK: the built page and the plan both say ${show(page)}.`;
}
