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
    await expect(page.getByTestId("team-modules")).toContainText("0xb4f1f596EBa7014634dE2CD2581175D46f28204b");
    if (name === "open") await expect(page.getByTestId("team-modules-flag")).toContainText("no allowedModules list was stated");
    else await expect(page.getByTestId("team-modules-flag")).toHaveCount(0);
    await expect(page.getByTestId("team-next")).toContainText(name === "claiming" ? "late-quote.ts" : name === "burned" || name === "cancelled" ? "nothing" : "--plan plan.json");
    if (name === "created" || name === "open" || name === "withdrawn") await expect(page.getByTestId("team-next")).toContainText(sc.migration);
    await expect(page.locator("button")).toHaveCount(0);
    await shot(page, `2${PHASES.findIndex(([n]) => n === name)}-team-${name}`);
  });
}
