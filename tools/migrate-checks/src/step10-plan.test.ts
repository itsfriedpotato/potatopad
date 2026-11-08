import assert from "node:assert/strict";
import { test } from "node:test";
import { checkHoldingsComplete, computePlan, parseBaseUnits, PlanRefused, WAD } from "./step10-plan.js";

const T = 832412140939783456914851565n; // a real-sized totalDeposited, large enough that the rate's rounding shows
const HELD = 1_000_000_000n * 10n ** 18n;

test("rate and amount follow the runbook's formula exactly", () => {
  const p = computePlan({ newTokensHeld: HELD, totalDeposited: T });
  assert.equal(p.amount, HELD);
  assert.equal(p.rateWad, (HELD * WAD) / T);
  assert.equal(p.outstanding, (T * p.rateWad) / WAD);
  assert.equal(p.roundingDust, HELD - p.outstanding);
  assert.ok(p.roundingDust <= p.roundingBound, "only rounding is left over");
});

test("the coverage check always holds: required never exceeds amount", () => {
  for (const t of [1n, 3n, 7n, 10n ** 18n, 10n ** 18n + 1n, T, 2n ** 150n]) {
    for (const held of [10n ** 18n, 10n ** 18n + 1n, 2n ** 201n]) {
      if ((held * WAD) / t === 0n) continue; // refused as a zero rate, tested below
      const p = computePlan({ newTokensHeld: held, totalDeposited: t });
      assert.ok(p.required <= p.amount, `t=${t} held=${held}`);
    }
  }
});

test("the contract's 20% bound can't trip at a real size, because only rounding is above coverage", () => {
  const p = computePlan({ newTokensHeld: HELD, totalDeposited: T });
  assert.ok((p.amount - p.required) * 10_000n <= p.amount * 2_000n);
});

test("an amount too small to give a rate is refused", () => {
  assert.throws(() => computePlan({ newTokensHeld: 1n, totalDeposited: 10n ** 30n }), /rounds to zero/);
});

test("refuses the degenerate inputs", () => {
  assert.throws(() => computePlan({ newTokensHeld: 0n, totalDeposited: T }), PlanRefused);
  assert.throws(() => computePlan({ newTokensHeld: HELD, totalDeposited: 0n }), /totalDeposited is zero/);
});

test("amounts are digits only", () => {
  assert.equal(parseBaseUnits("x", "123"), 123n);
  for (const bad of ["1e18", "1.5", "0x10", "-1", "", " 1", undefined]) assert.throws(() => parseBaseUnits("x", bad), PlanRefused);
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
