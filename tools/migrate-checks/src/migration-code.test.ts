import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Hex } from "viem";
import { ARC_OWNER_SAFE, ARC_PORTAL, portalPinProblem, safePinProblem } from "./migration-checks.js";
import { deploymentArgs, deploymentProblem, isPinnedMigration, maskRuntime, MIGRATION_PIN } from "./migration-code.js";

const contracts = join(dirname(fileURLToPath(import.meta.url)), "../../../contracts-migrate");
const artifact = JSON.parse(readFileSync(join(contracts, "out/ArgusMigration.sol/ArgusMigration.json"), "utf8"));
const built = artifact.deployedBytecode.object as Hex;
const creation = artifact.bytecode.object as Hex;
const MIG = "0x00000000000000000000000000000000000000aa" as Hex;
const ADDR = (n: number) => `${n.toString(16).padStart(64, "0")}`;
const args = [1, 2, 3, 4, 5, 86400, 7776000, 2500, 2592000].map(ADDR).join("");
const good = { status: "success" as const, to: null, input: `${creation}${args}` as Hex, contractAddress: MIG };

test("the pin matches the build", () => assert.ok(isPinnedMigration(built)));
test("the pin was taken from this source", { skip: !existsSync(join(contracts, "src/ArgusMigration.sol")) }, () => {
  assert.equal(createHash("sha256").update(readFileSync(join(contracts, "src/ArgusMigration.sol"))).digest("hex"), MIGRATION_PIN.sourceSha256);
});
test("immutables can differ", () => {
  const b = Buffer.from(built.slice(2), "hex");
  for (const r of MIGRATION_PIN.immutableRanges) b.fill(0xab, r.start, r.start + r.length);
  assert.ok(isPinnedMigration(`0x${b.toString("hex")}`));
});
test("the metadata tail can differ", () => {
  const b = Buffer.from(built.slice(2), "hex");
  b[b.length - 5] ^= 0xff;
  assert.ok(isPinnedMigration(`0x${b.toString("hex")}`));
});
test("one changed byte of code is refused", () => {
  const b = Buffer.from(built.slice(2), "hex");
  const inRange = (i: number) => MIGRATION_PIN.immutableRanges.some((r) => i >= r.start && i < r.start + r.length);
  let i = 100;
  while (inRange(i)) i++;
  b[i] ^= 0x01;
  assert.ok(!isPinnedMigration(`0x${b.toString("hex")}`));
});
test("a clone, nothing, and short code are refused", () => {
  assert.ok(!isPinnedMigration("0x363d3d373d3d3d363d73"));
  assert.ok(!isPinnedMigration(undefined));
  assert.ok(!isPinnedMigration("0x"));
});
test("maskRuntime doesn't run past the code", () => assert.equal(maskRuntime("0x00", [{ start: 5, length: 32 }]), "0x"));

test("the references of one immutable must agree", () => {
  const b = Buffer.from(built.slice(2), "hex");
  const group = MIGRATION_PIN.immutableGroups.find((g) => g.length > 1)!;
  b.fill(0xab, group[0].start, group[0].start + group[0].length);
  assert.ok(!isPinnedMigration(`0x${b.toString("hex")}`));
});

// A forged migration: the pinned runtime, deployed by hand-written init code that writes any storage.
test("the real deployment passes and its arguments decode", () => {
  assert.equal(deploymentProblem(good, MIG), null);
  const a = deploymentArgs(good.input);
  assert.equal(BigInt(a.initialOwner), 5n);
  assert.equal(a.claimDuration, 7776000n);
  assert.equal(a.latePenaltyBps, 2500);
});
test("hand-written init code around the pinned runtime is refused", () => {
  assert.match(deploymentProblem({ ...good, input: `0x7f00${built.slice(2)}` as Hex }, MIG)!, /bytes/);
  const sameLength = `0x${"60".repeat(MIGRATION_PIN.creationBytes)}${args}` as Hex;
  assert.match(deploymentProblem({ ...good, input: sameLength }, MIG)!, /isn't the pinned creation code/);
});
test("the metadata tail can differ in the creation code too", () => {
  const b = Buffer.from(good.input.slice(2), "hex");
  b[MIGRATION_PIN.creationMetadata.start + 3] ^= 0xff;
  assert.equal(deploymentProblem({ ...good, input: `0x${b.toString("hex")}` }, MIG), null);
});
test("one changed byte of the creation code is refused", () => {
  const b = Buffer.from(good.input.slice(2), "hex");
  b[10] ^= 0x01;
  assert.match(deploymentProblem({ ...good, input: `0x${b.toString("hex")}` }, MIG)!, /isn't the pinned creation code/);
});
test("another contract's deployment, a failed one, and a call are refused", () => {
  assert.match(deploymentProblem(good, "0x00000000000000000000000000000000000000bb")!, /created/);
  assert.match(deploymentProblem({ ...good, status: "reverted" }, MIG)!, /reverted/);
  assert.match(deploymentProblem({ ...good, to: "0x00000000000000000000000000000000000000cc" }, MIG)!, /plain contract creation/);
  assert.match(deploymentProblem({ ...good, contractAddress: null }, MIG)!, /created/);
});

test("the tools' Portal pin equals the deploy script's", { skip: !existsSync(join(contracts, "script/DeployArgusMigration.s.sol")) }, () => {
  const script = readFileSync(join(contracts, "script/DeployArgusMigration.s.sol"), "utf8");
  const portal = /address internal constant ARC_PORTAL = (0x[0-9a-fA-F]{40});/.exec(script);
  assert.ok(portal, "ARC_PORTAL not found in the script, or not an address");
  assert.equal(portal[1].toLowerCase(), ARC_PORTAL.toLowerCase());
  assert.equal(ARC_PORTAL, "0x4B3E00D773BF865804acDb956aFB5993285d50EB");
});
test("the tools' Safe pin equals the deploy script's (DD2)", { skip: !existsSync(join(contracts, "script/DeployArgusMigration.s.sol")) }, () => {
  const script = readFileSync(join(contracts, "script/DeployArgusMigration.s.sol"), "utf8");
  const safe = /address internal constant ARC_OWNER_SAFE = (0x[0-9a-fA-F]{40});/.exec(script);
  assert.ok(safe, "ARC_OWNER_SAFE not found in the script, or not an address");
  assert.equal(safe[1].toLowerCase(), ARC_OWNER_SAFE.toLowerCase());
  assert.equal(ARC_OWNER_SAFE, "0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB");
});
test("a pinned Portal or Safe refuses any other", () => {
  const a = "0x00000000000000000000000000000000000000aA";
  const b = "0x00000000000000000000000000000000000000bB";
  assert.match(portalPinProblem(a, b)!, /PORTAL_NOT_PINNED/);
  assert.equal(portalPinProblem(a, a), null);
  assert.match(safePinProblem(a, b)!, /SAFE_NOT_PINNED/);
  assert.equal(safePinProblem(a.toLowerCase() as never, a), null);
});
