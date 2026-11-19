import { expect, test } from "vitest";
import { builtFeeBps, checkPageFee } from "./fee-check";

const html = (content: string) => `<head><meta name="referrer" content="no-referrer" />\n<meta name="argus-migrate-fee-bps" content="${content}" /></head>`;
const plan = (o: Record<string, unknown>) => JSON.stringify({ allowedModules: [], ...o });

test("HH1 page audit round 1, M-1: the built page's fee must equal the plan's feeBps, for 0, 250 and 500", () => {
  for (const b of [0, 250, 500]) expect(checkPageFee(html(String(b)), plan({ feeBps: b }))).toMatch(/^PAGE FEE OK/);
  expect(() => checkPageFee(html("0"), plan({ feeBps: 500 }))).toThrow(/PAGE_FEE_NOT_PLAN: the built page tells holders the fee is WAIVED \(0 bps\), and the plan's feeBps is 5% \(500 bps\)/);
  expect(() => checkPageFee(html("250"), plan({ feeBps: 0 }))).toThrow(/PAGE_FEE_NOT_PLAN/);
  expect(() => checkPageFee(html("250"), plan({ feeBps: 251 }))).toThrow(/PAGE_FEE_NOT_PLAN/);
});

test("HH1: a build without the setting, a missing or repeated tag, or a bad plan is refused", () => {
  expect(() => builtFeeBps(html("%VITE_FEE_BPS%"))).toThrow(/FEE_NOT_STATED/);
  expect(() => builtFeeBps("<head></head>")).toThrow(/PAGE_FEE_NOT_STATED/);
  expect(() => builtFeeBps(html("250") + html("0"))).toThrow(/PAGE_FEE_NOT_STATED/);
  expect(() => builtFeeBps(html("501"))).toThrow(/FEE_ABOVE_CAP/);
  expect(() => checkPageFee(html("250"), plan({}))).toThrow(/FEE_NOT_STATED/);
  expect(() => checkPageFee(html("250"), "nope")).toThrow(/isn't JSON/);
});
