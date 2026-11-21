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
  for (const part of [/1% buy tax/, /part of it goes to the Portal's treasury/, /0\.01 USDC, burned/, /launch fee \(0 today\)/, /\[10000, 0, 0, 0\]/, /creator lane of every future tax goes to the KAIRO team's payout wallet for as long as the token trades/]) for (const bps of [0n, 250n, 500n]) expect(w.usdcFlowWarning(bps)).toMatch(part);
  expect(w.usdcFlowWarning(250n)).toMatch(/^Besides the 2\.5% migration fee, depositors' USDC also pays/);
  expect(w.usdcFlowWarning(500n)).toMatch(/^Besides the 5% migration fee/);
  expect(w.usdcFlowWarning(0n)).toMatch(/^Depositors' USDC still pays/);
  // R10-02: no stale buy-tax dollar range, at any fee.
  for (const bps of [0n, 250n]) expect(w.usdcFlowWarning(bps)).not.toMatch(/\$\d/);
});

test("HH2: the fee warning follows VITE_FEE_BPS: the exact sentence at 0, the percentage above it, and never 'Argus takes no fee'", () => {
  expect(w.feeWarning(0n)).toBe("No migration fee is taken from the USDC the sale recovers.");
  expect(w.feeWarning(250n)).toBe("A 2.5% migration fee (250 bps) is taken from the USDC the sale recovers, before the launch.");
  expect(w.feeWarning(500n)).toMatch(/^A 5% migration fee \(500 bps\)/);
  expect(w.feeWarning(1n)).toMatch(/^A 0\.01% migration fee/);
  for (const bps of [0n, 250n]) for (const s of [w.feeWarning(bps), w.usdcFlowWarning(bps)]) expect(s).not.toMatch(/Argus takes no fee|no fee to Argus/i);
});

test("HH5: holders are told the on-time rate is shared with everyone who holds through the sale, and late claimers get 75% of it until day 90", () => {
  const t = w.sharedRateWarning("75%", 90);
  expect(t).toMatch(/shared with everyone who holds KAIRO through the migration sale/);
  expect(t).toMatch(/late-claim 75% of it, a fixed amount, until day 90/);
  expect(t).toMatch(/burns at day 90/);
  const l = w.lateRateSentence("75%", "25.00%");
  expect(l).toMatch(/swaps nothing/);
  expect(l).toMatch(/75% of the on-time rate/);
  for (const s of [t, l]) expect(s).not.toMatch(/quote|slippage|sells your|buys the new token|by hand/i);
});
