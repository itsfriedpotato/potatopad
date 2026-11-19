/**
 * HH1: refuses a built page whose fee isn't the plan's (src/lib/fee-check.ts). Machine: the operator's Mac, in migrate-web, after
 * `npm run build` and before publishing dist/.
 *
 *   npm run check:fee -- --plan ../tools/migrate-checks/plan.json --announced-fee-bps <the bps in the step 4 announcement> [--dist dist]
 *
 * Exit codes: 0 they match; 2 refused, with a named reason; 1 bad input.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { FeeRefused } from "../../tools/migrate-checks/src/fee.js";
import { checkPageFee, PageFeeMismatch } from "../src/lib/fee-check";

try {
  const { values } = parseArgs({ options: { plan: { type: "string" }, dist: { type: "string", default: "dist" }, "announced-fee-bps": { type: "string" } } });
  if (!values.plan) throw new Error("--plan is required: the operator plan file whose feeBps open-check printed at step 3");
  console.log(checkPageFee(readFileSync(join(values.dist!, "index.html"), "utf8"), readFileSync(values.plan, "utf8"), values["announced-fee-bps"]));
  process.exit(0);
} catch (error) {
  const refused = error instanceof PageFeeMismatch || error instanceof FeeRefused;
  console.error(`${refused ? "REFUSED" : "ERROR"}: ${(error as Error).message}`);
  process.exit(refused ? 2 : 1);
}
