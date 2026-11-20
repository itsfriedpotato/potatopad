/**
 * R9-32: every refusal of the deployed-migration gate (migrationProblem, contractProblem and, through them, arcImmutablesProblem),
 * run against a deliberately wrong deployment on a fake chain over the real ArgusMigration artifact (contracts-migrate/out, read,
 * not rebuilt). One wrong thing per test, and the refusal must name it.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { getAddress, type Address, type Hex } from "viem";
import { ARC_DURATIONS, ARC_OWNER_SAFE, ARC_PINS, ARC_PORTAL, contractProblem, migrationProblem, migrationSummary } from "./migration-checks.js";
import { MIGRATION_PIN } from "./migration-code.js";
import { BLOCK, DAY, DEPLOY_TX, GOOD, MIGRATION, migrationWorld, type MigrationArtifact, type WorldOptions } from "./test-support/migration-world.js";

const artifact = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../contracts-migrate/out/ArgusMigration.sol/ArgusMigration.json"), "utf8")) as MigrationArtifact;
const OTHER = getAddress("0x00000000000000000000000000000000000b0b00");
const LOCAL_SAFE = getAddress("0x0000000000000000000000000000000000005afe");
const LOCAL_PORTAL = getAddress("0x0000000000000000000000000000000000009047");

const full = (o: WorldOptions = {}, safe: Address = ARC_OWNER_SAFE, portal: Address = ARC_PORTAL) => {
  const w = migrationWorld(artifact, o);
  return { ...w, problem: migrationProblem({ client: w.client, chainId: o.chainId ?? 5042, block: BLOCK, migration: MIGRATION, deployTx: DEPLOY_TX, safe, portal }) };
};
const contract = (o: WorldOptions = {}) => {
  const w = migrationWorld(artifact, o);
  return contractProblem({ client: w.client, chainId: o.chainId ?? 5042, block: BLOCK, migration: MIGRATION, deployTx: DEPLOY_TX });
};
/** The PRD's deployment as it would be on a local chain: its own Safe and Portal, the same code and constructor. */
const local = (o: WorldOptions = {}) => full({ chainId: 31337, ...o, state: { owner: LOCAL_SAFE, portal: LOCAL_PORTAL, ...o.state } }, LOCAL_SAFE, LOCAL_PORTAL);

test("the fake deploys the real artifact: its runtime passes the pin, and the PRD's deployment on Arc passes both gates", async () => {
  assert.equal(MIGRATION_PIN.runtimeBytes, (artifact.deployedBytecode.object.length - 2) / 2);
  assert.equal(await full().problem, null);
  assert.equal(await contract(), null);
  assert.equal(await local().problem, null, "and the same deployment on a local chain, with its own Safe and Portal");
});

// DD2: on Arc, the pins first, before a single read.
test("Arc: a Safe other than the pinned one is SAFE_NOT_PINNED, named before anything is read", async () => {
  const w = full({ state: { owner: OTHER } }, OTHER);
  assert.match((await w.problem)!, /^SAFE_NOT_PINNED: the Safe is 0x0+B0b00/i);
  assert.equal(w.calls.length, 0);
});
test("Arc: a Portal other than the pinned one is PORTAL_NOT_PINNED, named before anything is read", async () => {
  const w = full({ state: { portal: OTHER } }, ARC_OWNER_SAFE, OTHER);
  assert.match((await w.problem)!, /^PORTAL_NOT_PINNED: the migration's Portal is 0x0+B0b00/i);
  assert.equal(w.calls.length, 0);
});

// The code pin and the provenance.
test("code that isn't the pinned runtime is MIGRATION_CODE, in both gates: one changed byte, and no code at all", async () => {
  const b = artifact.deployedBytecode.object.slice(2).match(/../g)!;
  const inRange = (i: number) => MIGRATION_PIN.immutableRanges.some((r) => i >= r.start && i < r.start + r.length);
  let i = 200;
  while (inRange(i)) i++;
  b[i] = (parseInt(b[i], 16) ^ 1).toString(16).padStart(2, "0");
  for (const code of [`0x${b.join("")}` as Hex, "0x" as Hex]) {
    assert.match((await full({ code }).problem)!, /^MIGRATION_CODE: .*isn't the audited ArgusMigration/);
    assert.match((await contract({ code }))!, /^MIGRATION_CODE: /);
  }
});
test("provenance: a deployment sent to a contract (not a plain creation) is MIGRATION_PROVENANCE, in both gates", async () => {
  assert.match((await full({ deployTx: { to: OTHER } }).problem)!, /^MIGRATION_PROVENANCE: the deployment transaction was sent to/);
  assert.match((await contract({ deployTx: { to: OTHER } }))!, /^MIGRATION_PROVENANCE: the deployment transaction was sent to/);
});
test("provenance: hand-written init code around the pinned runtime, a reverted deployment, another contract's deployment", async () => {
  assert.match((await full({ deployTx: { input: `0x7f00${artifact.deployedBytecode.object.slice(2)}` } }).problem)!, /^MIGRATION_PROVENANCE: the deployment's input is/);
  assert.match((await full({ deployTx: { status: "reverted" } }).problem)!, /^MIGRATION_PROVENANCE: the deployment transaction reverted/);
  assert.match((await full({ deployTx: { contractAddress: OTHER } }).problem)!, /^MIGRATION_PROVENANCE: the deployment transaction created/);
  assert.match((await contract({ deployTx: { contractAddress: OTHER } }))!, /^MIGRATION_PROVENANCE: /);
});
test("provenance: a deployment mined after the read's block, and a hash the chain doesn't know", async () => {
  assert.match((await full({ deployTx: { blockNumber: BLOCK + 1n } }).problem)!, /^MIGRATION_PROVENANCE: the deployment's block 1001 is past the plan's block 1000/);
  assert.equal(await full({ deployTx: { blockNumber: BLOCK } }).problem, null, "the read's own block is fine");
  assert.match((await full({ deployTx: null }).problem)!, /^MIGRATION_PROVENANCE: the endpoint has no mined transaction/);
});

// The owner and the pending owner (Y7).
test("an owner other than --safe is OWNER_NOT_SAFE, on Arc and on a local chain", async () => {
  assert.match((await full({ state: { owner: OTHER }, initialOwner: ARC_OWNER_SAFE }).problem)!, /^OWNER_NOT_SAFE: the migration's owner is 0x0+B0b00/i);
  assert.match((await local({ state: { owner: OTHER } }).problem)!, /^OWNER_NOT_SAFE: /);
});
test("a pending owner at the read's block is PENDING_OWNER", async () => {
  assert.match((await full({ state: { pendingOwner: OTHER } }).problem)!, /^PENDING_OWNER: 0x0+B0b00 can accept ownership of this migration at any time/i);
  assert.match((await full({ state: { pendingOwner: getAddress("0x0000000000000000000000000000000000000001") } }).problem)!, /^PENDING_OWNER: /, "even address 1");
  assert.match((await local({ state: { pendingOwner: OTHER } }).problem)!, /^PENDING_OWNER: /);
});
test("a pending owner set after the read's block is PENDING_OWNER too: it is read again at the head", async () => {
  assert.match((await full({ atHead: { pendingOwner: OTHER } }).problem)!, /^PENDING_OWNER: 0x0+B0b00 can accept ownership of this migration at the head/i);
  assert.match((await local({ atHead: { pendingOwner: OTHER } }).problem)!, /at the head/);
});

// The Portal match.
test("a portal() other than --portal is PORTAL_MISMATCH, on Arc and on a local chain", async () => {
  // On Arc --portal must be the pin, so the contract's portal() is what's wrong; its line is still the real one.
  const w = migrationWorld(artifact, { state: { portal: OTHER } });
  assert.match((await migrationProblem({ client: w.client, chainId: 5042, block: BLOCK, migration: MIGRATION, deployTx: DEPLOY_TX, safe: ARC_OWNER_SAFE, portal: ARC_PORTAL }))!, /^PORTAL_MISMATCH: the migration's portal\(\) is 0x0+B0b00, and --portal says 0x4B3E/i);
  assert.match((await local({ state: { portal: OTHER } }).problem)!, /^PORTAL_MISMATCH: /);
});
test("contractProblem: on Arc a portal() other than the pinned Portal is PORTAL_NOT_PINNED", async () => {
  assert.match((await contract({ state: { portal: OTHER } }))!, /^PORTAL_NOT_PINNED: the migration's Portal is 0x0+B0b00/i);
});

// Every immutable R-13 and Y6 pin on Arc, one at a time.
const IMMUTABLES: Array<[keyof typeof ARC_PINS, unknown]> = [
  ["oldToken", OTHER],
  ["quoteToken", OTHER],
  ["sourcePool", getAddress("0xCdC0a6E36e775d5070A381e5eAf7C712B81255E7")],
  ["poolManager", OTHER],
  ["latePenaltyBps", 0],
  ["latePenaltyBps", 2_499],
  ["latePenaltyBps", 2_501],
  ["latePenaltyBps", 5_000],
];
for (const [name, value] of IMMUTABLES) {
  test(`Arc: ${name} ${value} alone is MIGRATION_IMMUTABLES naming it, in both gates`, async () => {
    const state = { [name]: value };
    const want = new RegExp(`^MIGRATION_IMMUTABLES: not what R-13 and Y6 pin on Arc: ${name} ${value}$`, "i");
    assert.match((await full({ state }).problem)!, want);
    assert.match((await contract({ state }))!, want);
  });
}
test("Arc: two wrong immutables are both named", async () => {
  assert.match((await full({ state: { oldToken: OTHER, latePenaltyBps: 0 } }).problem)!, /oldToken 0x0+B0b00, latePenaltyBps 0$/i);
});
test("the 2,500 penalty pin is 2,500, not just a number the contract accepts", () => {
  assert.equal(ARC_PINS.latePenaltyBps, 2_500);
});

// Ruling V3's duration bounds, at each edge, and inside them R10-21's exact Arc values.
const BOUNDS: Array<[keyof typeof ARC_DURATIONS, bigint, bigint, bigint]> = [
  ["depositDuration", DAY, 60n * DAY, 1_209_600n],
  ["claimDuration", 30n * DAY, 365n * DAY, 7_776_000n],
  ["cancelGrace", 7n * DAY, 90n * DAY, 2_592_000n],
];
for (const [name, min, max, pin] of BOUNDS) {
  test(`Arc: ${name} is exactly ${pin} s (R10-21): one second either side and V3's own edges are refused, in both gates`, async () => {
    assert.equal(ARC_DURATIONS[name], pin);
    assert.equal(GOOD[name], pin, "the fixture deploys the PRD's value");
    assert.equal(await full({ state: { [name]: pin } }).problem, null, `${name} ${pin}`);
    assert.equal(await contract({ state: { [name]: pin } }), null, `${name} ${pin}`);
    for (const bad of [pin - 1n, pin + 1n, min, max]) {
      const want = new RegExp(`^MIGRATION_IMMUTABLES: ${name} ${bad} is not the ${pin} s the deploy script pins on Arc`);
      assert.match((await full({ state: { [name]: bad } }).problem)!, want, `${name} ${bad}`);
      assert.match((await contract({ state: { [name]: bad } }))!, want, `${name} ${bad}`);
    }
    for (const bad of [min - 1n, max + 1n, 0n]) {
      const want = new RegExp(`^MIGRATION_IMMUTABLES: ${name} ${bad} is outside ruling V3's ${min} to ${max}`);
      assert.match((await full({ state: { [name]: bad } }).problem)!, want);
      assert.match((await contract({ state: { [name]: bad } }))!, want);
    }
  });
}

// R10-21: the tools' three durations equal the deploy script's ARC_* constants, read from the .sol as text (as the Portal and Safe pins are).
const script = join(dirname(fileURLToPath(import.meta.url)), "../../../contracts-migrate/script/DeployArgusMigration.s.sol");
test("R10-21: the tools' Arc durations equal the deploy script's ARC_DEPOSIT_DURATION, ARC_CLAIM_DURATION and ARC_CANCEL_GRACE", { skip: !existsSync(script) }, () => {
  const text = readFileSync(script, "utf8");
  for (const [constant, name] of [["ARC_DEPOSIT_DURATION", "depositDuration"], ["ARC_CLAIM_DURATION", "claimDuration"], ["ARC_CANCEL_GRACE", "cancelGrace"]] as const) {
    const m = new RegExp(`uint256 internal constant ${constant} = ([0-9_]+);`).exec(text);
    assert.ok(m, `${constant} not found in the script, or not a number`);
    assert.equal(BigInt(m[1].replaceAll("_", "")), ARC_DURATIONS[name], constant);
  }
  assert.deepEqual(ARC_DURATIONS, { depositDuration: 1_209_600n, claimDuration: 7_776_000n, cancelGrace: 2_592_000n });
});

// The line's Safe (DD2).
test("Arc: a live line whose admin Safe isn't the pinned one is LINE_SAFE_NOT_PINNED", async () => {
  assert.match((await full({ lineSafe: OTHER }).problem)!, /^LINE_SAFE_NOT_PINNED: the live line's admin Safe is 0x0+B0b00/i);
});

// What only Arc checks.
test("a local chain skips Arc's pins: wrong immutables, durations and line Safe pass there, and contractProblem only checks code and provenance", async () => {
  const wrong = { oldToken: OTHER, latePenaltyBps: 0, claimDuration: 1n };
  assert.equal(await local({ state: wrong, lineSafe: OTHER }).problem, null);
  assert.equal(await contract({ chainId: 31337, state: { ...wrong, portal: OTHER, owner: OTHER } }), null);
});
test("contractProblem leaves the owner, a pending owner and the line's Safe to migrationProblem (page audit round 3, M-1)", async () => {
  assert.equal(await contract({ state: { owner: OTHER, pendingOwner: OTHER }, lineSafe: OTHER }), null);
});

test("a failing endpoint throws rather than returning a verdict", { timeout: 20_000 }, async () => {
  await assert.rejects(full({ failMethod: "eth_getCode" }).problem, /eth_getCode is down/);
});

test("migrationSummary prints every immutable, and the pins only on Arc", async () => {
  const w = migrationWorld(artifact);
  const lines = await migrationSummary({ client: w.client, chainId: 5042, block: BLOCK, migration: MIGRATION });
  assert.equal(lines.length, 8);
  assert.match(lines[0], /phase 1 /);
  assert.match(lines[2], /latePenaltyBps 2500\./);
  assert.match(lines[3], /depositDuration 1209600 s, 14 days/);
  assert.match(lines[4], /claimDuration 7776000 s, 90 days/);
  assert.match(lines[5], /cancelGrace 2592000 s, 30 days/);
  assert.match(lines[7], /Pinned \(PRD v1.9 DD2\): Portal 0x4B3E/);
  const l = migrationWorld(artifact, { chainId: 31337 });
  assert.equal((await migrationSummary({ client: l.client, chainId: 31337, block: BLOCK, migration: MIGRATION })).length, 7);
});
