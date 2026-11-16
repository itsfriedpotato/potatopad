import { expect, test } from "@playwright/test";
import { scenario, servers, shot } from "./helpers";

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
    await expect(page.getByTestId("team-modules")).toContainText("0xb4f1f596EBa7014634dE2CD2581175D46f28204b");
    if (name === "open") await expect(page.getByTestId("team-modules-flag")).toContainText("no allowedModules list was stated");
    else await expect(page.getByTestId("team-modules-flag")).toHaveCount(0);
    await expect(page.getByTestId("team-next")).toContainText(name === "claiming" ? "late-quote.ts" : name === "burned" || name === "cancelled" ? "nothing" : "--plan plan.json");
    if (name === "created" || name === "open" || name === "withdrawn") await expect(page.getByTestId("team-next")).toContainText(sc.migration);
    await expect(page.locator("button")).toHaveCount(0);
    await shot(page, `2${PHASES.findIndex(([n]) => n === name)}-team-${name}`);
  });
}
