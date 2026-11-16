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

test("config: a bad migration address, deploy hash or module list stops the page", () => {
  const base = { VITE_ARC_RPC_URL: "rpc", VITE_MIGRATION_ADDRESS: "0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA", VITE_SNAPSHOT_URL: "/p.json" };
  expect(readConfig(base).allowedModules).toBeNull();
  expect(() => readConfig({ ...base, VITE_MIGRATION_ADDRESS: "0x3ead4e80e9e5bc0e01682d7ee74c4881b040d3eA" })).toThrow(/checksum/);
  expect(() => readConfig({ ...base, VITE_MIGRATION_DEPLOY_TX: "0x12" })).toThrow(/transaction hash/);
  expect(readConfig({ ...base, VITE_ALLOWED_MODULES: "0xb4f1f596EBa7014634dE2CD2581175D46f28204b, 0x09F375Ce35614bF91cA89541a3FebBDd4209d7Ca" }).allowedModules).toHaveLength(2);
  expect(() => readConfig({ ...base, VITE_ALLOWED_MODULES: "0xnope" })).toThrow();
  expect(() => readConfig({ ...base, VITE_SNAPSHOT_URL: "" })).toThrow(/not set/);
});
