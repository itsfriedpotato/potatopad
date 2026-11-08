/**
 * Runs sell-floor at the M1.1 pin for the sizes the fork test needs and stores what it printed, so the test sends the
 * tool's own calldata. Sizes are shares of the 832,412,141 KAIRO in ruling W6's PRD text.
 *
 *   ARC_RPC_URL=... npx tsx scripts/sell-floor-fixture.ts
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { TSX_NODE } from "./children.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BLOCK = "29194401";
const SAFE = "0x00000000000000000000000000000000005AfE00";
const BASE = 832_412_141n * 10n ** 18n;
const tmp = mkdtempSync(join(tmpdir(), "floor-"));

const run = (amount: bigint, extra: string[]) => {
  const path = join(tmp, "row.json");
  const r = spawnSync(process.execPath, [...TSX_NODE, "src/sell-floor.ts", "--rehearsal", "--amount", amount.toString(), "--block", BLOCK, "--json", path, ...extra], { cwd: root, encoding: "utf8", env: process.env });
  process.stdout.write(r.stdout);
  if (r.status !== 0) throw new Error(`sell-floor exited ${r.status}: ${r.stderr}`);
  return JSON.parse(readFileSync(path, "utf8"));
};

const rows = [10n, 50n, 100n].map((share) => run((BASE * share) / 100n, ["--recipient", SAFE.toLowerCase()]));
const aliased = run(BASE / 10n, []);
writeFileSync(
  resolve(root, "../../contracts-migrate/test/fixtures/sell-floor.json"),
  `${JSON.stringify(
    {
      note: "Written by tools/migrate-checks/scripts/sell-floor-fixture.ts. SellFloor.fork.t.sol sends this calldata unchanged.",
      block: Number(BLOCK),
      safe: SAFE,
      router: rows[0].router,
      amounts: rows.map((r) => r.amount),
      expectedUsdcOut: rows.map((r) => r.expectedUsdcOut),
      minOuts: rows.map((r) => r.minOut),
      approveData: rows.map((r) => r.approveData),
      swapData: rows.map((r) => r.swapData),
      aliasedSwapData: aliased.swapData,
      aliasedAmount: aliased.amount,
      aliasedExpectedUsdcOut: aliased.expectedUsdcOut,
      aliasedApproveData: aliased.approveData,
    },
    null,
    2,
  )}\n`,
);
rmSync(tmp, { recursive: true, force: true });
console.log("\nfixture written");
