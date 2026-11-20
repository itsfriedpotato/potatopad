import { expect, test } from "vitest";
import { builtFeeBps, checkPageFee } from "./fee-check";

const html = (content: string) => `<head><meta name="referrer" content="no-referrer" />\n<meta name="argus-migrate-fee-bps" content="${content}" /></head>`;
const plan = (o: Record<string, unknown>) => JSON.stringify({ allowedModules: [], ...o });

test("HH2 (page audit round 1, M-1): the built page's fee must equal the plan's feeBps, for 0, 250 and 500", () => {
  for (const b of [0, 250, 500]) expect(checkPageFee(html(String(b)), plan(b === 0 ? { feeBps: b } : { feeBps: b, feeWallet: "0x00000000000000000000000000000000000fee01" }), String(b))).toMatch(/^PAGE FEE OK/);
  expect(() => checkPageFee(html("0"), plan({ feeBps: 500, feeWallet: "0x00000000000000000000000000000000000fee01" }), "500")).toThrow(/PAGE_FEE_NOT_PLAN: the built page tells holders the fee is 0% \(0 bps\), and the plan's feeBps is 5% \(500 bps\)/);
  expect(() => checkPageFee(html("250"), plan({ feeBps: 0 }), "0")).toThrow(/PAGE_FEE_NOT_PLAN/);
  expect(() => checkPageFee(html("250"), plan({ feeBps: 251, feeWallet: "0x00000000000000000000000000000000000fee01" }), "251")).toThrow(/PAGE_FEE_NOT_PLAN/);
});

test("HH2: a build without the setting is 0; a missing or repeated tag, or a bad plan, is refused", () => {
  expect(builtFeeBps(html("%VITE_FEE_BPS%"))).toBe(0n);
  expect(checkPageFee(html("%VITE_FEE_BPS%"), plan({}), "0")).toMatch(/^PAGE FEE OK: the built page and the plan both say 0% \(0 bps\)/);
  expect(() => builtFeeBps("<head></head>")).toThrow(/PAGE_FEE_NOT_STATED/);
  expect(() => builtFeeBps(html("250") + html("0"))).toThrow(/PAGE_FEE_NOT_STATED/);
  expect(() => builtFeeBps(html("501"))).toThrow(/FEE_BPS_OUT_OF_RANGE/);
  expect(() => checkPageFee(html("250"), plan({}), "250")).toThrow(/FEE_BPS_MISMATCH/);
  expect(() => checkPageFee(html("250"), "nope", "250")).toThrow(/isn't JSON/);
});

test("page audit round 2, L-4: check:fee refuses a plan the tools refuse: 0 with a fee wallet, paid without one", () => {
  expect(() => checkPageFee(html("0"), plan({ feeBps: 0, feeWallet: "0x00000000000000000000000000000000000fee01" }), "250")).toThrow(/FEE_FIELDS_AT_ZERO/);
  expect(() => checkPageFee(html("250"), plan({ feeBps: 250 }), "250")).toThrow(/FEE_WALLET/);
});

test("page audit round 3, M-1: check:fee also holds the plan to the announced fee, so a plan and a page both edited after openDeposits are refused", () => {
  const W = { feeWallet: "0x00000000000000000000000000000000000fee01" };
  // Announced 2.5%, then plan and page both changed to 0: page and plan agree, the announcement doesn't.
  expect(() => checkPageFee(html("0"), plan({ feeBps: 0 }), "250")).toThrow(/FEE_BPS_MISMATCH/);
  expect(() => checkPageFee(html("500"), plan({ feeBps: 500, ...W }), "250")).toThrow(/FEE_BPS_MISMATCH/);
  expect(() => checkPageFee(html("250"), plan({ feeBps: 250, ...W }), undefined)).toThrow(/FEE_BPS_REQUIRED/);
  expect(checkPageFee(html("250"), plan({ feeBps: 250, ...W }), "250")).toMatch(/^PAGE FEE OK/);
});
