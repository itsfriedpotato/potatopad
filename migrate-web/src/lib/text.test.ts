import { expect, test } from "vitest";
import { plainText } from "./text";
import { readConfig } from "../config";

test("names and symbols render as plain text: controls and bidi overrides removed, length capped", () => {
  expect(plainText("KAI‮ORIAK")).toBe("KAIORIAK");
  expect(plainText("<img src=x onerror=alert(1)>", 64)).toBe("<img src=x onerror=alert(1)>");
  expect(plainText("a\u0000b​c⁦d")).toBe("abcd");
  expect(plainText("x".repeat(40), 8)).toBe("xxxxxxxx…");
  expect(plainText(undefined)).toBe("");
});

const FULL = { VITE_ARC_RPC_URL: "rpc", VITE_MIGRATION_ADDRESS: "0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA", VITE_SNAPSHOT_URL: "/p.json", VITE_MIGRATION_DEPLOY_TX: `0x${"ab".repeat(32)}`, VITE_LATE_RANGE_TEXT: "about 1% to 2%, re-measured", VITE_CARRY_OVER_TEXT: "about $28k", VITE_LATE_RANGE_MEASURED_AT: "2026-12-01T14:05Z", VITE_CARRY_OVER_MEASURED_AT: "2026-11-30T09:00Z", VITE_FEE_BPS: "250" };

test("config: a bad migration address, deploy hash or module list stops the page", () => {
  const base = FULL;
  expect(readConfig(base).allowedModules).toBeNull();
  expect(() => readConfig({ ...base, VITE_MIGRATION_ADDRESS: "0x3ead4e80e9e5bc0e01682d7ee74c4881b040d3eA" })).toThrow(/checksum/);
  expect(() => readConfig({ ...base, VITE_MIGRATION_DEPLOY_TX: "0x12" })).toThrow(/transaction hash/);
  expect(readConfig({ ...base, VITE_ALLOWED_MODULES: "0xb4f1f596EBa7014634dE2CD2581175D46f28204b, 0x09F375Ce35614bF91cA89541a3FebBDd4209d7Ca" }).allowedModules).toHaveLength(2);
  expect(() => readConfig({ ...base, VITE_ALLOWED_MODULES: "0xnope" })).toThrow();
  expect(() => readConfig({ ...base, VITE_SNAPSHOT_URL: "" })).toThrow(/not set/);
});

test("page audit round 1, M-1 and L-2: the deploy hash and the re-measured texts are required at build time", () => {
  const base = FULL;
  const { VITE_MIGRATION_DEPLOY_TX: _d, ...noDeploy } = base;
  expect(() => readConfig(noDeploy)).toThrow(/VITE_MIGRATION_DEPLOY_TX/);
  const { VITE_LATE_RANGE_TEXT: _l, ...noLate } = base;
  expect(() => readConfig(noLate)).toThrow(/VITE_LATE_RANGE_TEXT/);
  const { VITE_CARRY_OVER_TEXT: _c, ...noCarry } = base;
  expect(() => readConfig(noCarry)).toThrow(/VITE_CARRY_OVER_TEXT/);
});
