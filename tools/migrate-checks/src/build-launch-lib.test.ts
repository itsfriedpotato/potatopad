import assert from "node:assert/strict";
import { test } from "node:test";
import { concatHex, getAddress, getContractAddress, keccak256, type Address, type Hex } from "viem";
import { checkLaunchTerms, decodeLaunchCall, type LaunchPlan, type LaunchRead } from "./check-launch-lib.js";
import { ARC_HOOK_FACTORY, BuildRefused, firstHookSalt, flatTxJson, hookAddress, hookFlagsOk, launchData, launchParamsFrom, mineLaunchSalts, minTokensOutFor, parseSaltPlan, parseSalts, partsSaltFor, saltsJson, saltsMismatch, tokenSaltAt, type SaltInputs, type SaltReads } from "./build-launch-lib.js";
import { parseSafeTxFile } from "./safe-tx.js";

const a = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const SAFE = getAddress("0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB");
const PORTAL = getAddress("0x4B3E00D773BF865804acDb956aFB5993285d50EB");
const USDC = getAddress("0x3600000000000000000000000000000000000000");
const TEAM = a(0x7ea0);
const INIT = keccak256("0x1234");
const inputs: SaltInputs = { chainId: 5042, portal: PORTAL, hookFactory: ARC_HOOK_FACTORY, launcher: SAFE, name: "Kairo Reborn", symbol: "KAIROR", quote: USDC, buyTaxBps: 100, sellTaxBps: 100 };
const code = (c: string) => (e: unknown) => e instanceof BuildRefused && e.code === c;

test("the hook address is CREATE2 under the HookFactory, and the search is the first salt carrying 0x28EC", () => {
  const salt = `0x${"0".repeat(63)}7` as Hex;
  assert.equal(hookAddress(ARC_HOOK_FACTORY, salt, INIT), getContractAddress({ opcode: "CREATE2", from: ARC_HOOK_FACTORY, salt, bytecodeHash: INIT }));
  const { hookSalt, hook } = firstHookSalt(ARC_HOOK_FACTORY, INIT);
  assert.ok(hookFlagsOk(hook));
  assert.equal(BigInt(hook) % 16_384n, 0x28ecn, "the rehearsal's old test: % 16384 == 0x28ec");
  // tools/mine-hook-salt's `mine` returns the FIRST: nothing below it qualifies.
  for (let i = 0n; i < BigInt(hookSalt); i++) assert.ok((BigInt(keccak256(concatHex(["0xff", ARC_HOOK_FACTORY, `0x${i.toString(16).padStart(64, "0")}`, INIT]))) & 0x3fffn) !== 0x28ecn, `salt ${i}`);
  const next = firstHookSalt(ARC_HOOK_FACTORY, INIT, BigInt(hookSalt) + 1n);
  assert.ok(BigInt(next.hookSalt) > BigInt(hookSalt) && hookFlagsOk(next.hook), "--start found + 1 gives the next one");
  assert.throws(() => firstHookSalt(ARC_HOOK_FACTORY, "0x12"), code("HOOK_SALT"));
});

const fakeReads = (o: { used?: Set<string> } = {}): SaltReads & { calls: number } => {
  const r = {
    calls: 0,
    predictToken: async (launcher: Address, tokenSalt: Hex, name: string, symbol: string) => {
      r.calls++;
      return getAddress(`0x${keccak256(concatHex([launcher, tokenSalt, keccak256(new TextEncoder().encode(name + "|" + symbol))])).slice(26)}`);
    },
    predictEscrow: async (launcher: Address, partsSalt: Hex) => getAddress(`0x${keccak256(concatHex([launcher, partsSalt])).slice(26)}`),
    hookInitCodeHash: async (launcher: Address, partsSalt: Hex, quote: Address, buy: number, sell: number) => keccak256(concatHex([launcher, partsSalt, quote, `0x${buy.toString(16).padStart(4, "0")}`, `0x${sell.toString(16).padStart(4, "0")}`])),
    hasCode: async (x: Address) => o.used?.has(getAddress(x)) ?? false,
  };
  return r;
};

test("mining: unused salts, reproducible, keyed on the launcher, name, symbol, quote and taxes only", async () => {
  const s = await mineLaunchSalts(fakeReads(), inputs);
  assert.equal(s.tokenSalt, tokenSaltAt("KAIROR", 0n, SAFE));
  assert.equal(s.partsSalt, partsSaltFor("KAIROR", s.tokenSalt, SAFE));
  assert.ok(hookFlagsOk(s.hook));
  assert.equal(saltsMismatch(s, inputs), null);
  assert.deepEqual(await mineLaunchSalts(fakeReads(), inputs), s, "the same inputs give the same salts");
  // A used token, escrow or hook moves to the next token salt.
  const used = await mineLaunchSalts(fakeReads({ used: new Set([s.token]) }), inputs);
  assert.equal(used.tokenSalt, tokenSaltAt("KAIROR", 1n, SAFE));
  assert.equal((await mineLaunchSalts(fakeReads({ used: new Set([s.escrow]) }), inputs)).tokenSalt, tokenSaltAt("KAIROR", 1n, SAFE));
  assert.equal((await mineLaunchSalts(fakeReads({ used: new Set([s.hook]) }), inputs)).tokenSalt, tokenSaltAt("KAIROR", 1n, SAFE));
  // The external miner must agree.
  await assert.rejects(mineLaunchSalts(fakeReads(), inputs, { hookSalt: () => `0x${"0".repeat(64)}` }), code("MINER_DISAGREES"));
  assert.deepEqual(await mineLaunchSalts(fakeReads(), inputs, { hookSalt: () => s.hookSalt }), s);
});

test("the salts file: round trip, strict, and refused for any other launcher, name, symbol, quote or taxes", async () => {
  const s = await mineLaunchSalts(fakeReads(), inputs);
  const text = saltsJson(s);
  assert.deepEqual(parseSalts(text), s);
  const o = JSON.parse(text);
  for (const bad of [{ extra: 1 }, { kind: "other" }, { hookSalt: "0x12" }, { token: "nope" }, { buyTaxBps: "100" }]) assert.throws(() => parseSalts(JSON.stringify({ ...o, ...bad })), code("SALTS_FILE"), JSON.stringify(bad));
  assert.throws(() => parseSalts(text.replace('"name":', '"name": "x", "name":')), code("SALTS_FILE"), "a repeated key");
  for (const [k, v] of [["launcher", a(9)], ["name", "Kairo"], ["symbol", "KAIRO2"], ["quote", a(9)], ["buyTaxBps", 200], ["sellTaxBps", 200], ["portal", a(9)], ["hookFactory", a(9)], ["chainId", 1]] as const) assert.match(saltsMismatch(s, { ...inputs, [k]: v }) ?? "", new RegExp(k), k);
  assert.match(saltsMismatch({ ...s, hookSalt: `0x${"0".repeat(64)}` }, inputs) ?? "", /CREATE2/);
  assert.match(saltsMismatch({ ...s, partsSalt: keccak256("0x99") }, inputs) ?? "", /partsSalt/);
});

const plan: LaunchPlan = { name: "Kairo Reborn", symbol: "KAIROR", payoutWallet: TEAM, feeBps: 250n, feeWallet: a(0x500), feeTx: `0x${"0".repeat(64)}`, migration: a(0x400), migrationDeployTx: `0x${"0".repeat(64)}`, safe: SAFE, portal: PORTAL, saleTx: `0x${"0".repeat(64)}`, slippageMarginBps: 50, alloc: [10_000, 0, 0, 0], maxSeedQuoteRaw: 1_000_000n, maxLaunchFeeRaw: 1_000_000n, deadlineWindowSeconds: 3_600n, snipeList: [], allowedModules: [] };

test("the launch build passes check-launch's own term checks, and its minTokensOut is the least allowed", async () => {
  const s = await mineLaunchSalts(fakeReads(), inputs);
  const curve = 1_001n;
  const min = minTokensOutFor(curve, 50);
  assert.equal(min, 996n, "ceil(1001 * 9950 / 10000)");
  const p = launchParamsFrom({ salts: s, plan, openingBuy: 989_990n, minTokensOut: min, seed: 10n, launchFee: 0n, termsHash: keccak256("0x01"), deadline: 1_000n + 3_600n });
  const read: LaunchRead = { safe: SAFE, priceUsd: 10n ** 18n, safeUsdc: 990_000n, allowance: 990_000n, seed: 10n, launchFee: 0n, termsHash: keccak256("0x01"), isQuoteSymbol: false, blockTimestamp: 1_000n, saleProceeds: (990_000n * 10_000n) / 9_750n, curveTokensOut: curve, curveUnfilled: 0n };
  assert.equal(checkLaunchTerms(p, plan, read).minAllowed, min);
  assert.throws(() => checkLaunchTerms({ ...p, minTokensOut: min - 1n }, plan, read), /MIN_OUT_TOO_LOW/);
  assert.throws(() => checkLaunchTerms({ ...p, deadline: p.deadline + 1n }, plan, read), /DEADLINE_TOO_FAR/);
  assert.equal(p.payout.wallet, TEAM);
  assert.equal(p.openingBuyRecipient, SAFE);
  assert.throws(() => launchParamsFrom({ salts: s, plan, openingBuy: 0n, minTokensOut: 1n, seed: 10n, launchFee: 0n, termsHash: keccak256("0x01"), deadline: 1n }), code("NO_OPENING_BUY"));
  // The file it writes is what check-launch --tx reads, with the safeTxGas and nonce it carries.
  const file = flatTxJson({ to: PORTAL, data: launchData(p), nonce: 12n, safeTxGas: 13_602_047n });
  const tx = parseSafeTxFile(file, { chainId: 5042, safe: SAFE });
  assert.equal(tx.safeTxGas, 13_602_047n);
  assert.equal(tx.nonce, 12n);
  assert.equal(decodeLaunchCall(tx, { planPortal: PORTAL, migrationPortal: PORTAL, pin: PORTAL, usdc: USDC, safeNonce: 12n }).symbol, "KAIROR");
});

// R9-19: fork-sim sends every fork transaction with Arc's cap and refuses a receipt above it. Read through the namespace, so this
// fails on its own where fork-sim has neither.
import * as forkSim from "./fork-sim.js";
test("R9-19: fork transactions are sent with gas 16,777,216, and a receipt over the cap is refused", () => {
  assert.equal(BigInt(forkSim.FORK_TX_GAS), 16_777_216n);
  assert.doesNotThrow(() => forkSim.assertWithinGasCap({ gasUsed: 16_777_216n, transactionHash: `0x${"0".repeat(64)}` }));
  assert.throws(() => forkSim.assertWithinGasCap({ gasUsed: 16_777_217n, transactionHash: `0x${"0".repeat(64)}` }), forkSim.ForkFailed);
});

// ---- Review 10
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parsePlan } from "./check-launch-lib.js";
import { TSX_NODE } from "../scripts/children.js";

test("R10-17: --mine-salts reads only the Safe, the name and the symbol; parsePlan would refuse the same file", () => {
  const minimal = JSON.stringify({ safe: SAFE, name: "Kairo Reborn", symbol: "KAIROR" });
  assert.deepEqual(parseSaltPlan(minimal), { safe: SAFE, name: "Kairo Reborn", symbol: "KAIROR" });
  assert.throws(() => parsePlan(minimal), "the step-8 plan needs far more");
  // A full plan, or one that's partly written, still gives the same three.
  assert.deepEqual(parseSaltPlan(JSON.stringify({ safe: SAFE.toLowerCase(), name: "Kairo Reborn", symbol: "KAIROR", feeBps: 250, migration: a(9) })), { safe: SAFE, name: "Kairo Reborn", symbol: "KAIROR" });
  for (const o of [{ name: "N", symbol: "S" }, { safe: SAFE, symbol: "S" }, { safe: SAFE, name: "N" }, { safe: SAFE, name: "", symbol: "S" }, { safe: "0xF5a088fd51f93f798AD3f11e13B737DeD990eeEB", name: "N", symbol: "S" }]) assert.throws(() => parseSaltPlan(JSON.stringify(o)), code("PLAN_FILE"), JSON.stringify(o));
  assert.throws(() => parseSaltPlan(`{"safe":"${SAFE}","name":"N","symbol":"S","symbol":"T"}`), code("PLAN_FILE"), "a repeated key");
  assert.throws(() => parseSaltPlan("[]"), code("PLAN_FILE"));
  assert.throws(() => parseSaltPlan("no"), code("PLAN_FILE"));
});

const here = dirname(fileURLToPath(import.meta.url));
const buildLaunch = readFileSync(join(here, "build-launch.ts"), "utf8");
function runBuildLaunchOffline(args: string[]) {
  const env = { ...process.env };
  delete env.ARC_RPC_URL;
  return spawnSync(process.execPath, [...TSX_NODE, "src/build-launch.ts", ...args], { cwd: resolve(here, ".."), env, encoding: "utf8" });
}

test("R10-19: build-launch has no --nonce, and writes the approval as a transaction-builder export too", () => {
  const r = runBuildLaunchOffline(["--plan", "p.json", "--out", "o.json", "--nonce", "7"]);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /Unknown option '--nonce'/);
  assert.match(runBuildLaunchOffline(["--plan", "p.json", "--out", "o.json", "--approve-builder-json", "a.json"]).stderr, /ARC_RPC_URL is not set/, "--approve-builder-json parses");
  assert.match(buildLaunch, /values\["approve-builder-json"\]\) writeFileSync\(values\["approve-builder-json"\], txBuilderJson\(/);
});

test("R10-18: build-launch's header says the deadline runs from its read, and to rebuild after the approval executes", () => {
  assert.match(buildLaunch, /R10-18, THE DEADLINE[\s\S]*THIS RUN'S READ, not at signing[\s\S]*RE-RUN build-launch/);
});
