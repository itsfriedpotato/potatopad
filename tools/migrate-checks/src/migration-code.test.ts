import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Hex } from "viem";
import { isPinnedMigration, maskRuntime, MIGRATION_PIN } from "./migration-code.js";

const contracts = join(dirname(fileURLToPath(import.meta.url)), "../../../contracts-migrate");
const built = JSON.parse(readFileSync(join(contracts, "out/ArgusMigration.sol/ArgusMigration.json"), "utf8")).deployedBytecode.object as Hex;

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
