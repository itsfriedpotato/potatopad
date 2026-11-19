import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { getAddress } from "viem";
import { parseExclusions, ReplayError } from "./lib.js";

// G2-9: exclusions.kairo.txt carried one address in neither EIP-55 nor lower case, and the parser accepted any mixed case.
const file = join(dirname(fileURLToPath(import.meta.url)), "..", "exclusions.kairo.txt");
const addresses = readFileSync(file, "utf8")
  .split(/\r?\n/)
  .map((line) => line.split("#")[0].trim())
  .filter((v) => v !== "");

test("G2-9: every address in exclusions.kairo.txt is in EIP-55 form or all lower case", () => {
  assert.equal(addresses.length, 10, "the file lists 10 addresses (counted by this test's own split)");
  const bad = addresses.filter((a) => a !== getAddress(a) && a !== a.toLowerCase());
  assert.deepEqual(bad, [], `not EIP-55 and not lower case: ${bad.join(", ")}`);
  assert.equal(parseExclusions(readFileSync(file, "utf8")).length, 10, "and the parser reads all 10");
});

test("G2-9: the parser refuses a mixed-case address whose checksum is wrong, and takes EIP-55, lower and upper case", () => {
  const good = "0x3f0fa3bA79e1E58D831cD2d8D0FADeca7cC9aaC1";
  assert.equal(getAddress(good), good, "this is viem's EIP-55 form");
  const wrong = "0x3f0fa3bA79E1E58D831cD2d8D0FADeca7cC9aaC1"; // one letter's case flipped
  assert.throws(() => parseExclusions(`${wrong} # FPMM, dust\n`), (e: unknown) => e instanceof ReplayError && /checksum/.test((e as Error).message));
  assert.deepEqual(parseExclusions(`${good} # FPMM\n`), [[good, "FPMM"]]);
  assert.deepEqual(parseExclusions(`${good.toLowerCase()}\n`), [[good, "owner-listed"]]);
  assert.deepEqual(parseExclusions(`0x${good.slice(2).toUpperCase()}\n`), [[good, "owner-listed"]]);
});
