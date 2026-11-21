import { expect, test } from "@playwright/test";
import { scenario, servers, shot } from "./helpers";

// The pinned owner Safe's three owners (Review 9, R9-30), on the fork as on Arc.
const OWNERS = ["0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4", "0x80e550d91e6b018C8618ac8bF16480859fC25C02", "0x9d8E7171CEA1B2619859c526B01085FA45B444a7"];

const PHASES: Array<[string, string]> = [
  ["created", "Created"],
  ["open", "Open"],
  ["withdrawn", "Withdrawn"],
  ["claiming", "Claiming"],
  ["burned", "Burned"],
  ["cancelled", "Cancelled"],
];

for (const [name, phase] of PHASES) {
  test(`team view, ${phase}: phase, Safe, modules and the runbook read on chain, nothing to sign`, async ({ page }) => {
    const sc = scenario(name);
    await page.goto(`${servers()[name]}/team`);
    await expect(page.getByTestId("team-phase")).toHaveText(phase);
    await expect(page.getByTestId("team-threshold")).toHaveText(/^2 of 3$/);
    // M1.10, R9-27: every owner's address, read from the Safe on the fork.
    await expect(page.getByTestId("team-owners").locator("li")).toHaveCount(3);
    for (const o of OWNERS) await expect(page.getByTestId("team-owners")).toContainText(o);
    if (name === "open") await expect(page.getByTestId("team-next")).toContainText("is the deadline: after it, withdrawDeposits still works only until someone calls cancelStale()");
    if (name === "withdrawn") await expect(page.getByTestId("team-next")).toContainText("--ack-usdc-left");
    // HH5: the rate, the reserve and lateTotal, read on chain.
    if (name === "claiming") {
      await expect(page.getByTestId("team-late-total")).not.toHaveText("0");
      await expect(page.getByTestId("team-late-reserve")).not.toHaveText(/^0 \//);
      await expect(page.getByTestId("team-roots")).toContainText("lateTotal");
    }
    await expect(page.getByTestId("team-modules")).toContainText("0xb4f1f596EBa7014634dE2CD2581175D46f28204b");
    if (name === "open") await expect(page.getByTestId("team-modules-flag")).toContainText("no allowedModules list was stated");
    else await expect(page.getByTestId("team-modules-flag")).toHaveCount(0);
    await expect(page.getByTestId("team-next")).toContainText(name === "claiming" ? "late-quote.ts" : name === "burned" || name === "cancelled" ? "nothing" : "--plan plan.json");
    if (name === "created" || name === "open" || name === "withdrawn") await expect(page.getByTestId("team-next")).toContainText(sc.migration);
    await expect(page.locator("button")).toHaveCount(0);
    await shot(page, `2${PHASES.findIndex(([n]) => n === name)}-team-${name}`);
  });
}

test("HH2: team view at the default fee (0): the fee reads 0 bps, there is no step-7 row, and the Withdrawn commands have no step 7; at 250 they do", async ({ page }) => {
  const sc = scenario("withdrawn");
  await page.goto(`${servers().withdrawn}/team`);
  await expect(page.getByTestId("team-phase")).toHaveText("Withdrawn");
  await expect(page.getByTestId("team-fee")).toHaveText(/^0 bps \(0%\): no migration fee, so there is no step 7/);
  await expect(page.getByTestId("team-runbook")).not.toContainText("fee wallet");
  await expect(page.getByTestId("team-next")).toContainText("no step 7: the migration fee is 0");
  await expect(page.getByTestId("team-next")).not.toContainText("--fee-expected");
  await expect(page.getByTestId("team-next")).not.toContainText("--step7");
  await expect(page.getByTestId("team-next")).toContainText(`build-launch.ts --plan plan.json`);
  // HH3/HH6/HH5: step 6a, the checkpoint at the Safe's sale with its lateTotal, before step 9.
  await expect(page.getByTestId("team-runbook")).toContainText("Eligibility checkpoint at the Safe's sale");
  await expect(page.getByTestId("team-runbook")).toContainText("addEligibilityRoot(root, saleBlock, lateTotal)");
  await expect(page.getByTestId("team-next")).toContainText("npm run checkpoint -- --snapshot");
  await expect(page.getByTestId("team-next")).toContainText("--sale-tx <hash> --out checkpoint-0");
  await expect(page.getByTestId("team-next")).toContainText("eligibility-root.ts");
  await expect(page.getByTestId("team-next")).toContainText(sc.migration);
  await expect(page.locator("button")).toHaveCount(0);
  await page.goto(`${servers()["withdrawn-paid"]}/team`);
  await expect(page.getByTestId("team-fee")).toHaveText(/^2\.5% \(250 bps\) of the sale's proceeds/);
  await expect(page.getByTestId("team-next")).toContainText("--fee-expected");
  await shot(page, "26-team-withdrawn-fee-250");
});
