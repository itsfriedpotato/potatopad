import { expect, test } from "vitest";
import * as w from "./wording";

test("R9-20: day 44 is the Safe's deadline, a race and not a stop; nothing says the withdrawal is impossible after it", () => {
  expect(w.deadlineDay(14n * 86_400n, 30n * 86_400n)).toBe(44);
  const row = w.withdrawDeadlineText(44, "in 3d 0h 0m (2026-12-30 00:00:00 UTC)");
  const item = w.withdrawDeadlineWarning(44, "2026-12-30 00:00:00 UTC");
  for (const s of [row, item]) {
    expect(s).toMatch(/deadline/);
    expect(s).toMatch(/day 44/);
    expect(s).toMatch(/can still withdraw/);
    expect(s).not.toMatch(/gone for good|impossible|can no longer|can't withdraw|cannot withdraw/i);
  }
  expect(w.withdrawDeadlineWarning(44, null)).toMatch(/day 44 after deposits open/);
});

test("R9-24 and R9-29: the warnings name the uncredited pools and where else depositors' USDC goes", () => {
  expect(w.LP_CREDIT_WARNING).toContain("0xE0d05c1FF11f663e36E2D1bffE62B73879FebFA7");
  expect(w.LP_CREDIT_WARNING).toMatch(/V3 liquidity providers only/);
  expect(w.LP_CREDIT_WARNING).toMatch(/five fixed-product market makers get no credit/);
  for (const part of [/2\.5% fee/, /1% buy tax/, /\$135 to \$310/, /0\.01 USDC, burned/, /launch fee \(0 today\)/, /\[10000, 0, 0, 0\]/, /creator lane of every future tax goes to the KAIRO team's payout wallet for as long as the token trades/]) expect(w.USDC_FLOW_WARNING).toMatch(part);
});

test("R9-18: holders are told a late claim pays 3/4 of doing the same two swaps by hand", () => {
  expect(w.byHandWarning("3/4", 2_500)).toMatch(/^A late claim pays 3\/4 of what doing the same two swaps by hand would/);
  expect(w.byHandWarning("3/4", 2_500)).toMatch(/25\.00% is the penalty/);
});
