/**
 * The refusals sell-floor must make, against real Arc state at the M1.1 pin. Read-only. The successful swaps are proved
 * by contracts-migrate/test/fork/SellFloor.fork.t.sol.
 *
 *   ARC_RPC_URL=... npx tsx scripts/prove-sell-floor.ts
 */
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BLOCK = "29194401";
/** A real KAIRO holder at the pin, standing in for the Safe. */
const HOLDER = "0x00000000Cf1cD5867BE5D90B99A6EBd683BC031c";
const ROUTER = "0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77";
const SECOND_KAIRO_POOL = "0xCdC0a6E36e775d5070A381e5eAf7C712B81255E7";
const OTHER_POOL = "0x4052ee5aCcB46785bE42910a3fe965a1855B8313";

const run = (args: string[]) => spawnSync("npx", ["tsx", "src/sell-floor.ts", "--block", BLOCK, ...args], { cwd: root, encoding: "utf8", env: process.env });
function expect(name: string, r: ReturnType<typeof run>, status: number, pattern: RegExp) {
  const text = r.stdout + r.stderr;
  if (r.status !== status || !pattern.test(text)) throw new Error(`PROOF FAILED: ${name}: exit ${r.status}: ${r.stderr.slice(0, 300)}`);
  if (process.env.ARC_RPC_URL && text.includes(process.env.ARC_RPC_URL)) throw new Error("PROOF FAILED: the RPC URL reached the output");
  console.log(`  ok  ${name}`);
}

const balance = spawnSync("cast", ["call", "0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA", "balanceOf(address)(uint256)", HOLDER, "--block", BLOCK, "--rpc-url", process.env.ARC_RPC_URL ?? ""], { encoding: "utf8" }).stdout.trim().split(" ")[0];
if (!/^\d+$/.test(balance)) throw new Error("could not read the holder's balance");
console.log(`holder ${HOLDER} holds ${balance} raw KAIRO at block ${BLOCK}`);

expect("--safe with its exact balance passes, and says it matched", run(["--amount", balance, "--safe", HOLDER]), 0, /Equals what/);
expect("--safe with one base unit less is refused", run(["--amount", (BigInt(balance) - 1n).toString(), "--safe", HOLDER]), 2, /not what/);
expect("--safe with an empty value is refused", run(["--amount", balance, "--safe", ""]), 1, /must be an address/);
expect("--recipient says the amount was not checked", run(["--amount", balance, "--recipient", HOLDER]), 0, /NOT CHECKED/);
expect("no --safe and no --recipient says the amount was not checked", run(["--amount", balance]), 0, /NOT CHECKED/);
expect("the second KAIRO pool, a V2 pair, stops at the read: exit 1, no floor", run(["--amount", balance, "--pool", SECOND_KAIRO_POOL]), 1, /ERROR/);
expect("a pool of other tokens is refused", run(["--amount", balance, "--pool", OTHER_POOL]), 2, /not token0 USDC/);
expect("the router as recipient is refused", run(["--amount", balance, "--recipient", ROUTER]), 2, /would lose the USDC/);
expect("the zero address as recipient is refused", run(["--amount", balance, "--recipient", "0x0000000000000000000000000000000000000000"]), 2, /would lose the USDC/);
expect("a block given in hex is refused", spawnSync("npx", ["tsx", "src/sell-floor.ts", "--amount", balance, "--block", "0x10"], { cwd: root, encoding: "utf8", env: process.env }), 1, /digits only/);
expect("a pinned old block is flagged, not passed quietly", run(["--amount", balance]), 0, /BLOCKS BEHIND THE HEAD/);
expect("an amount written 1e18 is refused", run(["--amount", "1e18"]), 1, /digits only/);
expect("zero is refused", run(["--amount", "0"]), 2, /must be positive/);
expect("no ARC_RPC_URL exits 1, not a skip", spawnSync("npx", ["tsx", "src/sell-floor.ts", "--amount", balance], { cwd: root, encoding: "utf8", env: { ...process.env, ARC_RPC_URL: "" } }), 1, /not set/);
console.log("\nPROOF PASSED");
