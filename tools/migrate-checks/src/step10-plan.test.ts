import assert from "node:assert/strict";
import { test } from "node:test";
import { checkHoldingsComplete, computePlan, parseBaseUnits, PlanRefused, WAD } from "./step10-plan.js";

const T = 832412140939783456914851565n; // a real-sized totalDeposited, large enough that the rate's rounding shows
const HELD = 1_000_000_000n * 10n ** 18n;

test("rate and amount follow the runbook's formula exactly", () => {
  const reserve = HELD / 20n;
  const p = computePlan({ newTokensHeld: HELD, reserveInDeposit: reserve, topUpLater: 0n, totalDeposited: T });
  assert.equal(p.amount, HELD);
  assert.equal(p.rateWad, ((HELD - reserve) * WAD) / T);
  assert.equal(p.outstanding, (T * p.rateWad) / WAD);
  assert.equal(p.lateReserveAfterDeposit, HELD - p.outstanding);
  assert.ok(p.roundingToReserve >= 0n && p.roundingToReserve <= p.roundingBound);
});

test("the coverage check always holds: required never exceeds amount", () => {
  for (const t of [1n, 3n, 7n, 10n ** 18n, 10n ** 18n + 1n, T, 2n ** 150n]) {
    for (const held of [10n ** 18n, 10n ** 18n + 1n, 2n ** 201n]) {
      if ((held * WAD) / t === 0n) continue; // refused as a zero rate, tested below
      const p = computePlan({ newTokensHeld: held, reserveInDeposit: 0n, topUpLater: 0n, totalDeposited: t });
      assert.ok(p.required <= p.amount, `t=${t} held=${held}`);
    }
  }
});

test("W1: one base unit above 20% is refused", () => {
  const amount = 10n ** 18n;
  assert.throws(() => computePlan({ newTokensHeld: amount, reserveInDeposit: amount / 5n + 1n, topUpLater: 0n, totalDeposited: 10n ** 18n }), PlanRefused);
});

test("exactly 20% passes W1 when the rate is exact", () => {
  const amount = 10n ** 18n;
  const p = computePlan({ newTokensHeld: amount, reserveInDeposit: amount / 5n, topUpLater: 0n, totalDeposited: 10n ** 18n });
  assert.equal(p.roundingToReserve, 0n);
});

test("exactly 20% is refused when rounding the rate would push the contract's surplus over its limit", () => {
  assert.throws(() => computePlan({ newTokensHeld: HELD, reserveInDeposit: HELD / 5n, topUpLater: 0n, totalDeposited: T }), /would be above the contract's limit/);
});

test("topUpLater lowers amount, and past W1's share of holdings the number must be stated", () => {
  const input = { newTokensHeld: HELD, reserveInDeposit: 0n, topUpLater: (HELD * 2n) / 3n, totalDeposited: T };
  assert.throws(() => computePlan(input), /pass it as --ack-total-reserve-bps/);
  assert.throws(() => computePlan({ ...input, ackTotalReserveBps: 6666n }), PlanRefused);
  try {
    computePlan(input);
  } catch (error) {
    assert.ok(!String(error).includes("6667"), "the refusal must not print the answer");
  }
  const p = computePlan({ ...input, ackTotalReserveBps: 6667n });
  assert.equal(p.amount, HELD - input.topUpLater);
  assert.ok(p.depositorShareBps <= 3333n);
});

test("a total reserve at or under the bound needs no statement", () => {
  const p = computePlan({ newTokensHeld: HELD, reserveInDeposit: HELD / 10n, topUpLater: HELD / 10n, totalDeposited: T });
  assert.equal(p.totalReserveBps, 2000n);
});

test("refuses the degenerate inputs", () => {
  const ok = { newTokensHeld: HELD, reserveInDeposit: 0n, topUpLater: 0n, totalDeposited: T };
  assert.throws(() => computePlan({ ...ok, newTokensHeld: 0n }), PlanRefused);
  assert.throws(() => computePlan({ ...ok, totalDeposited: 0n }), /totalDeposited is zero/);
  assert.throws(() => computePlan({ ...ok, topUpLater: HELD }), /leaves nothing/);
  assert.throws(() => computePlan({ newTokensHeld: 1n, reserveInDeposit: 0n, topUpLater: 0n, totalDeposited: 10n ** 30n }), /rounds to zero/);
});

test("amounts are digits only", () => {
  assert.equal(parseBaseUnits("x", "123"), 123n);
  for (const bad of ["1e18", "1.5", "0x10", "-1", "", " 1", undefined]) assert.throws(() => parseBaseUnits("x", bad), PlanRefused);
});

test("a statement of the total reserve that doesn't match is refused even where none is needed", () => {
  assert.throws(() => computePlan({ newTokensHeld: HELD, reserveInDeposit: HELD / 20n, topUpLater: 0n, totalDeposited: T, ackTotalReserveBps: 9999n }), /is not this plan's share/);
  assert.equal(computePlan({ newTokensHeld: HELD, reserveInDeposit: HELD / 20n, topUpLater: 0n, totalDeposited: T, ackTotalReserveBps: 500n }).totalReserveBps, 500n);
});

test("holdings below 70% of supply are refused unless the exact share is stated, and the refusal doesn't print it", () => {
  const supply = 10n ** 27n;
  assert.equal(checkHoldingsComplete((supply * 7n) / 10n, supply, undefined), 7000n);
  const third = supply / 3n;
  assert.throws(() => checkHoldingsComplete(third, supply, undefined), /--ack-safe-supply-bps/);
  try {
    checkHoldingsComplete(third, supply, undefined);
  } catch (error) {
    assert.ok(!String(error).includes("3333"));
  }
  assert.throws(() => checkHoldingsComplete(third, supply, 3000n), /is not the Safe's share/);
  assert.equal(checkHoldingsComplete(third, supply, 3333n), 3333n);
});
