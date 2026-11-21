import { expect, test } from "vitest";
import { buildEnv, measuredAt, PAGE_ENV_KEYS, readConfig } from "./config";

const FULL = {
  VITE_ARC_RPC_URL: "rpc",
  VITE_MIGRATION_ADDRESS: "0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA",
  VITE_SNAPSHOT_URL: "/p.json",
  VITE_MIGRATION_DEPLOY_TX: `0x${"ab".repeat(32)}`,
  VITE_LATE_RATE_TEXT: "75% of the on-time rate: about 0.84 new tokens per KAIRO at 25% turnout",
  VITE_LATE_RATE_MEASURED_AT: "2026-12-01T14:05Z",
  VITE_CARRY_OVER_TEXT: "about $28k carries over",
  VITE_CARRY_OVER_MEASURED_AT: "2026-11-30T09:00:30Z",
  VITE_FEE_BPS: "250",
};

test("HH2: VITE_FEE_BPS defaults to 0; 0, 250 and 500 are read, and anything else stops the page by name", () => {
  for (const v of ["0", "250", "500"]) expect(readConfig({ ...FULL, VITE_FEE_BPS: v }).feeBps).toBe(BigInt(v));
  const { VITE_FEE_BPS: _f, ...noFee } = FULL;
  expect(readConfig(noFee).feeBps).toBe(0n);
  expect(readConfig({ ...FULL, VITE_FEE_BPS: "" }).feeBps).toBe(0n);
  expect(() => readConfig({ ...FULL, VITE_FEE_BPS: "501" })).toThrow(/FEE_BPS_OUT_OF_RANGE: VITE_FEE_BPS is 501/);
  for (const v of ["-1", "2.5", "250bps", "0250", "abc"]) expect(() => readConfig({ ...FULL, VITE_FEE_BPS: v }), v).toThrow(/FEE_BPS_OUT_OF_RANGE: VITE_FEE_BPS/);
  expect(PAGE_ENV_KEYS).toContain("VITE_FEE_BPS");
});

test("R9-18: each re-measured figure needs the UTC time it was measured, and is shown with it", () => {
  const c = readConfig(FULL);
  expect(c.lateRateText).toBe("75% of the on-time rate: about 0.84 new tokens per KAIRO at 25% turnout (measured 2026-12-01 14:05 UTC)");
  expect(c.carryOverText).toBe("about $28k carries over (measured 2026-11-30 09:00 UTC)");
  expect(c.lateRateMeasuredAt).toBe(Date.UTC(2026, 11, 1, 14, 5) / 1000);
  expect(c.carryOverMeasuredAt).toBe(Date.UTC(2026, 10, 30, 9, 0, 30) / 1000);
  const { VITE_LATE_RATE_MEASURED_AT: _l, ...noLateDate } = FULL;
  expect(() => readConfig(noLateDate)).toThrow(/VITE_LATE_RATE_MEASURED_AT is not set/);
  const { VITE_CARRY_OVER_MEASURED_AT: _c, ...noCarryDate } = FULL;
  expect(() => readConfig(noCarryDate)).toThrow(/VITE_CARRY_OVER_MEASURED_AT is not set/);
  // A text without its date, or the date without its text, stops the page; the text's own name is reported first.
  const { VITE_CARRY_OVER_TEXT: _t, ...noCarryText } = FULL;
  expect(() => readConfig(noCarryText)).toThrow(/VITE_CARRY_OVER_TEXT/);
});

test("R9-18: only a real UTC time in the one accepted form is accepted", () => {
  expect(measuredAt("X", "2026-12-01T14:00Z")).toBe(Date.UTC(2026, 11, 1, 14) / 1000);
  for (const bad of ["2026-12-01", "2026-12-01T14:00", "2026-12-01T14:00+01:00", "2026-02-30T10:00Z", "2026-12-01T24:00Z", "2026-12-01T10:60Z", "2026-12-01T10:00:61Z", "yesterday", "1764597600", " "]) {
    expect(() => measuredAt("X", bad), bad).toThrow(/X/);
  }
});

test("R9-12: the page reads exactly the VITE_ keys it names", () => {
  expect(Object.keys(buildEnv()).sort()).toEqual([...PAGE_ENV_KEYS].sort());
});
