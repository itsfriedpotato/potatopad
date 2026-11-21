import { describe, expect, test } from "vitest";
import { encodeErrorResult, encodeAbiParameters, concatHex, parseAbi, toFunctionSelector, type Abi, type Hex } from "viem";

type AbiError = Extract<Abi[number], { type: "error" }>;
import { MIGRATION_ABI } from "./abi";
import { decodeRevertData, EXTERNAL_ERROR_ABI, MIGRATION_ERROR_SENTENCES, sentenceForString } from "./errors";

const migrationErrors = MIGRATION_ABI.filter((x): x is AbiError => x.type === "error");

describe("every error has a plain sentence", () => {
  test(`all ${migrationErrors.length} of ArgusMigration's ABI errors, and no stale ones`, () => {
    console.log(`ArgusMigration ABI errors: ${migrationErrors.length}; external errors: ${EXTERNAL_ERROR_ABI.length}`);
    expect(migrationErrors.length).toBe(43); // HH3 added 7; HH5 removed 12 (the swaps and the surplus bound) and added 4
    for (const e of migrationErrors) expect(MIGRATION_ERROR_SENTENCES[e.name], e.name).toBeTruthy();
    expect(Object.keys(MIGRATION_ERROR_SENTENCES).sort()).toEqual(migrationErrors.map((e) => e.name).sort());
  });
  test("each migration error decodes from its own revert data to its sentence", () => {
    for (const e of migrationErrors) {
      const args = e.inputs.map((i: { type: string }) => (i.type === "address" ? "0x0000000000000000000000000000000000000001" : i.type === "bytes32" ? `0x${"1".repeat(64)}` : i.type === "bool" ? true : 1n));
      const data = encodeErrorResult({ abi: [e], errorName: e.name, args: args as never });
      expect(decodeRevertData(data)).toBe(MIGRATION_ERROR_SENTENCES[e.name]);
    }
  });
  test("each external error decodes to a sentence, not the unknown fallback", () => {
    for (const e of EXTERNAL_ERROR_ABI.filter((x): x is AbiError => x.type === "error")) {
      const args = e.inputs.map((i: { type: string }) => (i.type === "address" ? "0x0000000000000000000000000000000000000001" : i.type.startsWith("bytes") && i.type !== "bytes" ? `0x${"1".repeat(Number(i.type.slice(5)) * 2)}` : i.type === "bytes" ? "0x" : 1n));
      const s = decodeRevertData(encodeErrorResult({ abi: [e], errorName: e.name, args: args as never }));
      expect(s, e.name).not.toMatch(/unknown reason/);
    }
  });
  test("round 8 T16: USDC's Error(\"Blocked address\") inside v4's WrappedError reads as a plain sentence", () => {
    const inner = concatHex([toFunctionSelector("Error(string)"), encodeAbiParameters([{ type: "string" }], ["Blocked address"])]);
    const wrapped = encodeErrorResult({ abi: parseAbi(["error WrappedError(address target, bytes4 selector, bytes reason, bytes details)"]), errorName: "WrappedError", args: ["0x3600000000000000000000000000000000000000", "0x12345678", inner, "0x"] });
    expect(wrapped.slice(0, 10)).toBe("0x90bfb865");
    expect(decodeRevertData(wrapped)).toBe("USDC refused a blocked address.");
  });
  test("M1.10 R9-27: AlreadyUnlocked says retrying won't help when the caller is already inside a v4 unlock", () => {
    const s = decodeRevertData(encodeErrorResult({ abi: parseAbi(["error AlreadyUnlocked()"]), errorName: "AlreadyUnlocked" }));
    expect(s).not.toMatch(/try again/i);
    expect(s).toMatch(/inside .*unlock/i);
    expect(s).toMatch(/won't help|never work/i);
  });
  test("strings and unknown data", () => {
    expect(sentenceForString("SPL")).toMatch(/price limit/);
    expect(decodeRevertData("0xdeadbeef" as Hex)).toMatch(/unknown reason 0xdeadbeef/);
    expect(decodeRevertData("0x")).toMatch(/no reason/);
  });
});
