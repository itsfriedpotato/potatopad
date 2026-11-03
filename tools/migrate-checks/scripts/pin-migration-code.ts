/**
 * Writes src/argus-migration.pin.json from the compiled ArgusMigration. Prerequisite: `forge build` in contracts-migrate.
 * Re-run only when the contract's source changes, which also reopens its audit gate.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { keccak256, type Hex } from "viem";
import { maskRuntime } from "../src/migration-code.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const contracts = resolve(root, "../../contracts-migrate");
const a = JSON.parse(readFileSync(join(contracts, "out/ArgusMigration.sol/ArgusMigration.json"), "utf8"));
const code = a.deployedBytecode.object as Hex;
const immutableRanges = (Object.values(a.deployedBytecode.immutableReferences) as Array<Array<{ start: number; length: number }>>).flat().sort((x, y) => x.start - y.start);
const sourceSha256 = createHash("sha256").update(readFileSync(join(contracts, "src/ArgusMigration.sol"))).digest("hex");
const pin = { sourceSha256, runtimeBytes: (code.length - 2) / 2, maskedKeccak: keccak256(maskRuntime(code, immutableRanges)), immutableRanges };
writeFileSync(join(root, "src/argus-migration.pin.json"), `${JSON.stringify(pin, null, 2)}\n`);
console.log(`pinned ${pin.runtimeBytes} bytes, ${immutableRanges.length} immutable ranges, source sha256 ${sourceSha256}`);
