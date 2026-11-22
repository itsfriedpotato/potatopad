import { expect, test } from "vitest";
import { buildEnv, PAGE_ENV_KEYS, readConfig, readMigrations } from "../config";
import { extraMigrations, migrationEntry, tickerFrom, usdcMigratedFrom } from "./migrations";
import { migrationPath, parseRoute } from "./route";

const FIRST = "0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA";
const SECOND = "0xe7043B8095D51285734643E7a7811aDE60eF5F1D";
const THIRD = "0xfbeEE6AF672c620DCafEa34B74ae5e81c245c1bD";
const HASH = `0x${"ab".repeat(32)}`;
const FULL = {
  VITE_ARC_RPC_URL: "rpc", VITE_MIGRATION_ADDRESS: FIRST, VITE_SNAPSHOT_URL: "/p.json", VITE_MIGRATION_DEPLOY_TX: HASH, VITE_LATE_RATE_TEXT: "x", VITE_LATE_RATE_MEASURED_AT: "2026-12-01T14:05Z",
  VITE_CARRY_OVER_TEXT: "y", VITE_CARRY_OVER_MEASURED_AT: "2026-11-30T09:00Z",
};
const list = (env: Record<string, string | undefined>) => readMigrations(env, readConfig(env));

test("one migration from v1's three keys: a build configured as before lists exactly that migration", () => {
  expect(list(FULL)).toEqual([{ address: FIRST, deployTx: HASH, snapshotUrl: "/p.json", usdcMigrated: null, ticker: null }]);
  expect(list({ ...FULL, VITE_MIGRATIONS_EXTRA: "  " })).toHaveLength(1);
});

test("VITE_USDC_MIGRATED: a plain decimal amount for migration 1, or the page stops", () => {
  expect(list({ ...FULL, VITE_USDC_MIGRATED: "22976.28" })[0].usdcMigrated).toBe(22_976_280_000n);
  expect(usdcMigratedFrom("X", "0")).toBe(0n);
  expect(usdcMigratedFrom("X", "1.000001")).toBe(1_000_001n);
  expect(usdcMigratedFrom("X", undefined)).toBeNull();
  expect(usdcMigratedFrom("X", "")).toBeNull();
  for (const bad of ["22,976.28", "1e6", "-1", "1.0000001", "01", ".5", "abc", "1 USDC"]) expect(() => usdcMigratedFrom("X", bad), bad).toThrow(/X must be a plain decimal USDC amount/);
  expect(() => usdcMigratedFrom("X", 5)).toThrow(/X must be a decimal amount written as a string/);
  expect(() => list({ ...FULL, VITE_USDC_MIGRATED: "lots" })).toThrow(/VITE_USDC_MIGRATED/);
});

test("VITE_OLD_TOKEN_TICKER: the old token's ticker as the build pins it, plain letters and digits, or the page stops", () => {
  expect(list({ ...FULL, VITE_OLD_TOKEN_TICKER: " KAIRO " })[0].ticker).toBe("KAIRO");
  expect(list({ ...FULL, VITE_OLD_TOKEN_TICKER: "" })[0].ticker).toBeNull();
  expect(tickerFrom("X", undefined)).toBeNull();
  expect(tickerFrom("X", "k2")).toBe("k2");
  expect(tickerFrom("X", "A".repeat(16))).toBe("A".repeat(16));
  // No "$" (the page adds it), no space, no markup, no control or look-alike character, nothing longer than 16.
  for (const bad of ["$KAIRO", "KAI RO", "<b>K</b>", "KAIRO\u200b", "KAI\u202eRO", "\u041aAIRO", "KAIRO.", "K-1", "A".repeat(17)]) expect(() => tickerFrom("X", bad), bad).toThrow(/X must be a plain ticker like KAIRO/);
  expect(() => tickerFrom("X", 5)).toThrow(/X must be a ticker written as a string/);
  expect(() => list({ ...FULL, VITE_OLD_TOKEN_TICKER: "$KAIRO" })).toThrow(/VITE_OLD_TOKEN_TICKER must be a plain ticker/);
  // An extra migration pins its own.
  const all = list({ ...FULL, VITE_OLD_TOKEN_TICKER: "KAIRO", VITE_MIGRATIONS_EXTRA: JSON.stringify([{ address: SECOND, deployTx: HASH, snapshotUrl: "/s.json", ticker: "KAIRO" }, { address: THIRD, deployTx: HASH, snapshotUrl: "/t.json" }]) });
  expect(all.map((e) => e.ticker)).toEqual(["KAIRO", "KAIRO", null]);
  expect(() => list({ ...FULL, VITE_MIGRATIONS_EXTRA: JSON.stringify([{ address: SECOND, deployTx: HASH, snapshotUrl: "/s.json", ticker: "KAI RO" }]) })).toThrow(/VITE_MIGRATIONS_EXTRA\[0\]: ticker must be a plain ticker/);
});

test("VITE_MIGRATIONS_EXTRA: further migrations, each checked like the single keys", () => {
  const extra = JSON.stringify([{ address: SECOND, deployTx: HASH.toUpperCase().replace("0X", "0x"), snapshotUrl: " /second/proofs.json ", usdcMigrated: "23000" }, { address: THIRD, deployTx: HASH, snapshotUrl: "/third/proofs.json" }]);
  const all = list({ ...FULL, VITE_MIGRATIONS_EXTRA: extra });
  expect(all.map((e) => e.address)).toEqual([FIRST, SECOND, THIRD]);
  expect(all[1]).toEqual({ address: SECOND, deployTx: HASH, snapshotUrl: "/second/proofs.json", usdcMigrated: 23_000_000_000n, ticker: null });
  expect(all[2].usdcMigrated).toBeNull();
});

test("VITE_MIGRATIONS_EXTRA: every refusal stops the page with a reason", () => {
  const bad = (items: unknown) => () => list({ ...FULL, VITE_MIGRATIONS_EXTRA: typeof items === "string" ? items : JSON.stringify(items) });
  const ok = { address: SECOND, deployTx: HASH, snapshotUrl: "/s.json" };
  expect(bad("not json")).toThrow(/VITE_MIGRATIONS_EXTRA isn't JSON/);
  expect(bad({ address: SECOND })).toThrow(/must be a JSON list/);
  expect(bad(["x"])).toThrow(/VITE_MIGRATIONS_EXTRA\[0\] isn't an object/);
  expect(bad([{ ...ok, address: SECOND.toLowerCase().replace("0xe7", "0xE7") }])).toThrow(/\[0\]: address isn't an address with a valid checksum/);
  expect(bad([{ ...ok, address: "0x12" }])).toThrow(/address isn't an address/);
  expect(bad([ok, { ...ok, address: THIRD, deployTx: "0x12" }])).toThrow(/\[1\]: deployTx isn't a transaction hash/);
  expect(bad([{ address: SECOND, snapshotUrl: "/s.json" }])).toThrow(/deployTx isn't a transaction hash/);
  expect(bad([{ ...ok, snapshotUrl: " " }])).toThrow(/snapshotUrl is not set/);
  expect(bad([{ ...ok, usdcMigrated: 5 }])).toThrow(/usdcMigrated must be a decimal amount written as a string/);
  expect(bad([{ ...ok, rpcUrl: "https://elsewhere.example" }])).toThrow(/a setting this page doesn't know: rpcUrl/);
  // The same migration twice, with the first key or within the list, in any letter case.
  expect(bad([{ ...ok, address: FIRST }])).toThrow(/is listed twice/);
  expect(bad([ok, ok])).toThrow(/is listed twice/);
  expect(extraMigrations(undefined)).toEqual([]);
  expect(() => migrationEntry("m", { address: FIRST, deployTx: HASH, snapshotUrl: 7 })).toThrow(/m: snapshotUrl is not set/);
});

test("a bad single key still stops the page before the list is read (v1's messages)", () => {
  expect(() => list({ ...FULL, VITE_MIGRATION_ADDRESS: FIRST.toLowerCase().replace("0x3e", "0x3E") })).toThrow(/VITE_MIGRATION_ADDRESS isn't an address with a valid checksum/);
  expect(() => list({ ...FULL, VITE_SNAPSHOT_URL: "" })).toThrow(/VITE_SNAPSHOT_URL is not set/);
});

test("R9-12: the new settings are named keys, so only they reach the build", () => {
  for (const key of ["VITE_MIGRATIONS_EXTRA", "VITE_USDC_MIGRATED", "VITE_OLD_TOKEN_TICKER", "VITE_EXPLORER_URL", "VITE_IMAGE_GATEWAY_URL"]) expect(PAGE_ENV_KEYS).toContain(key);
  expect(Object.keys(buildEnv()).sort()).toEqual([...PAGE_ENV_KEYS].sort());
});

test("routes: the start screen, one page per configured migration, /team; a path can only pick a configured migration", () => {
  const all = list({ ...FULL, VITE_MIGRATIONS_EXTRA: JSON.stringify([{ address: SECOND, deployTx: HASH, snapshotUrl: "/s.json" }]) });
  expect(parseRoute("/", all)).toEqual({ kind: "start" });
  expect(parseRoute("", all)).toEqual({ kind: "start" });
  expect(parseRoute("/team", all)).toEqual({ kind: "team" });
  expect(parseRoute("/team/", all)).toEqual({ kind: "team" });
  expect(parseRoute(`/m/${FIRST}`, all)).toEqual({ kind: "migration", entry: all[0] });
  expect(parseRoute(`/m/${SECOND.toLowerCase()}/`, all)).toEqual({ kind: "migration", entry: all[1] });
  expect(parseRoute(`/m/${SECOND.toUpperCase().replace("0X", "0x")}`, all)).toEqual({ kind: "migration", entry: all[1] });
  // Not configured, malformed, or anything else: the start screen. Nothing typed in a URL is ever read from the chain.
  for (const path of [`/m/${THIRD}`, "/m/0x12", "/m/", `/m/${FIRST}/extra`, `/x/${FIRST}`, "/teams", "/gallery", `/m/${FIRST}?x=1`]) expect(parseRoute(path, all), path).toEqual({ kind: "start" });
  expect(migrationPath(all[1])).toBe(`/m/${SECOND}`);
  expect(parseRoute(migrationPath(all[1]), all)).toEqual({ kind: "migration", entry: all[1] });
});
