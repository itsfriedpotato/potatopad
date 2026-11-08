/**
 * Writes src/argus-migration.pin.json from the compiled ArgusMigration. Prerequisite: `forge build` in contracts-migrate.
 * Re-run only when the contract's source changes, which also reopens its audit gate.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { keccak256, type Hex } from "viem";
import { maskCreation, maskRuntime } from "../src/migration-code.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const contracts = resolve(root, "../../contracts-migrate");
const a = JSON.parse(readFileSync(join(contracts, "out/ArgusMigration.sol/ArgusMigration.json"), "utf8"));
const code = a.deployedBytecode.object as Hex;
const creation = a.bytecode.object as Hex;
const immutableGroups = Object.values(a.deployedBytecode.immutableReferences) as Array<Array<{ start: number; length: number }>>;
const flat = immutableGroups.flat().sort((x, y) => x.start - y.start);
const sourceSha256 = createHash("sha256").update(readFileSync(join(contracts, "src/ArgusMigration.sol"))).digest("hex");

// The metadata tail of the runtime sits inside the creation code. It records the build's paths, so it's masked in both.
const runtime = Buffer.from(code.slice(2), "hex");
const tailLength = runtime.readUInt16BE(runtime.length - 2) + 2;
const tail = runtime.subarray(runtime.length - tailLength);
const creationBytes = Buffer.from(creation.slice(2), "hex");
const start = creationBytes.indexOf(tail);
if (start < 0 || creationBytes.indexOf(tail, start + 1) >= 0) throw new Error("the metadata tail isn't in the creation code exactly once");
const creationMetadata = { start, length: tail.length };

const pin = {
  sourceSha256,
  runtimeBytes: runtime.length,
  maskedKeccak: keccak256(maskRuntime(code, flat)),
  immutableRanges: flat,
  immutableGroups,
  creationBytes: creationBytes.length,
  creationMaskedKeccak: keccak256(maskCreation(creation, creationMetadata)),
  creationMetadata,
};
writeFileSync(join(root, "src/argus-migration.pin.json"), `${JSON.stringify(pin, null, 2)}\n`);
console.log(`pinned ${pin.runtimeBytes} runtime bytes, ${flat.length} immutable references in ${immutableGroups.length} groups, ${pin.creationBytes} creation bytes, source sha256 ${sourceSha256}`);
