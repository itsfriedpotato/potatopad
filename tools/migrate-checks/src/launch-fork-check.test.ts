/** R10-16: the launch checks build-launch and check-launch --tx share, pure part at its edges, and both tools calling the one copy. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { getAddress } from "viem";
import { LaunchSimFailed } from "./check-launch-lib.js";
import { launchSpendOf } from "./fee.js";
import { checkLaunchOutcome, type LaunchOutcome } from "./launch-fork-check.js";
import { PlanRefused } from "./step10-plan.js";

const here = dirname(fileURLToPath(import.meta.url));
const SAFE = getAddress("0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB");
const TEAM = getAddress("0x0000000000000000000000000000000000007ea0");
const OTHER = getAddress("0x00000000000000000000000000000000000b0b00");
const proceeds = 1_000_000_000n;
const good: LaunchOutcome = {
  sim: { launcher: SAFE, creator: TEAM, recipient: SAFE, tokensOut: 800n, usdcAfter: 0n, tokensHeld: 800n, bonded: false },
  expected: { safe: SAFE, payoutWallet: TEAM, minTokensOut: 790n, curveTokensOut: 800n, dust: 0n },
  spent: launchSpendOf(proceeds, 250n),
  saleProceeds: proceeds,
  feeBps: 250n,
  supply: 1_000n,
};
const sim = (c: string) => (e: unknown) => e instanceof LaunchSimFailed && e.code === c;

test("R10-16: a launch check-launch --tx passes, passes here: 80% of supply, the whole sale after the fee spent", () => {
  assert.equal(checkLaunchOutcome(good), 8_000n);
});

test("R10-16: checkLaunchSimulation's refusals, through the shared check", () => {
  for (const [o, c] of [[{ creator: OTHER }, "SIM_CREATOR"], [{ launcher: OTHER }, "SIM_LAUNCHER"], [{ recipient: OTHER }, "SIM_RECIPIENT"], [{ bonded: true }, "SIM_BONDED"], [{ usdcAfter: 1n }, "SIM_USDC_LEFT"], [{ tokensOut: 801n, tokensHeld: 801n }, "SIM_CURVE"], [{ tokensHeld: 799n }, "SIM_HOLDINGS"]] as const) {
    assert.throws(() => checkLaunchOutcome({ ...good, sim: { ...good.sim, ...o } }), sim(c), c);
  }
});

test("R10-16: the dev buy against the sale (checkDevBuySpend): more than $1 short is refused unless --ack-usdc-vs-sale was stated", () => {
  const short = { ...good, spent: good.spent - 1_000_001n };
  assert.throws(() => checkLaunchOutcome(short), /DEV_BUY_SHORT/);
  assert.equal(checkLaunchOutcome({ ...good, spent: good.spent - 1_000_000n }), 8_000n, "exactly the dust");
  assert.equal(checkLaunchOutcome({ ...short, usdcVsSale: 5n }), 8_000n, "stated by hand: not compared");
});

test("R10-16: the Safe's share of supply: 7,000 bps passes, 6,999 needs --ack-safe-supply-bps, stated exactly", () => {
  const at = (held: bigint) => ({ ...good, sim: { ...good.sim, tokensOut: held, tokensHeld: held }, expected: { ...good.expected, minTokensOut: held, curveTokensOut: held }, supply: 10_000n });
  assert.equal(checkLaunchOutcome(at(7_000n) as LaunchOutcome), 7_000n);
  assert.throws(() => checkLaunchOutcome(at(6_999n) as LaunchOutcome), (e: unknown) => e instanceof PlanRefused && /below 7000/.test((e as Error).message));
  assert.equal(checkLaunchOutcome({ ...(at(6_999n) as LaunchOutcome), ackSupply: 6_999n }), 6_999n);
  assert.throws(() => checkLaunchOutcome({ ...(at(6_999n) as LaunchOutcome), ackSupply: 6_998n }), PlanRefused);
});

test("R10-16: build-launch and check-launch --tx both call the one copy, and build-launch no longer assumes isQuoteSymbol false", () => {
  for (const file of ["build-launch.ts", "check-launch.ts"]) {
    const text = readFileSync(join(here, file), "utf8");
    assert.match(text, /import \{ checkLaunchOnFork, readQuoteRegistry \} from "\.\/launch-fork-check\.js"/, file);
    assert.match(text, /await checkLaunchOnFork\(\{/, file);
    assert.match(text, /await readQuoteRegistry\(client, /, file);
    assert.doesNotMatch(text, /checkLaunchSimulation\(|checkDevBuySpend\(|checkHoldingsComplete\(/, `${file} has no copy of its own`);
  }
  assert.doesNotMatch(readFileSync(join(here, "build-launch.ts"), "utf8"), /isQuoteSymbol: false/);
});
