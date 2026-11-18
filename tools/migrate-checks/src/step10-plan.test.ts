import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { encodeFunctionData, getAddress, parseAbi, type Address } from "viem";
import { plainCall, type SafeTx } from "./safe-tx.js";
import { BPS, checkHoldingsComplete, computePlan, depositTxProblem, MAX_INITIAL_SURPLUS_BPS, MIN_SAFE_SUPPLY_BPS, parseBaseUnits, PlanRefused, WAD } from "./step10-plan.js";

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

// ---- M1.10 R9-35: the step-9 constants, pinned to numbers worked out outside this code

test("R9-35: WAD is 1e18 and BPS 10,000, and a real-sized plan comes out at the figures worked by hand", () => {
  assert.equal(WAD, 1_000_000_000_000_000_000n);
  assert.equal(BPS, 10_000n);
  // Worked in Python's integers: floor(1e27 * 1e18 / T), floor(T * rate / 1e18), its ceiling, and ceil(T / 1e18).
  const p = computePlan({ newTokensHeld: HELD, totalDeposited: T });
  assert.equal(p.rateWad, 1_201_327_985_042_375_563n);
  assert.equal(p.outstanding, 999_999_999_999_999_999_752_211_620n);
  assert.equal(p.required, 999_999_999_999_999_999_752_211_621n);
  assert.equal(p.roundingDust, 247_788_380n);
  assert.equal(p.roundingBound, 832_412_141n);
});

test("R9-35: the surplus limit is the contract's MAX_INITIAL_SURPLUS_BPS, 2,000, and it bites exactly at 20%", () => {
  assert.equal(MAX_INITIAL_SURPLUS_BPS, 2_000n);
  const source = readFileSync(new URL("../../../contracts-migrate/src/ArgusMigration.sol", import.meta.url), "utf8");
  assert.match(source, /uint256 public constant MAX_INITIAL_SURPLUS_BPS = 2_000;/, "the audited contract's own constant");
  // amount 5 over 2e18 deposited: rate 2, required 4, 1 above coverage, and 20% of 5 is exactly 1: passes.
  const edge = computePlan({ newTokensHeld: 5n, totalDeposited: 2n * WAD });
  assert.equal(edge.rateWad, 2n);
  assert.equal(edge.required, 4n);
  // amount 4 over 1.5e18: rate 2, required 3, 1 above coverage, and 20% of 4 is 0.8, floored to 0: refused.
  assert.throws(() => computePlan({ newTokensHeld: 4n, totalDeposited: 15n * 10n ** 17n }), /above coverage, past the contract's limit 0/);
});

test("R9-35: the Safe must hold at least 70% of the supply (X2): 6,999 bps is refused, 7,000 passes", () => {
  assert.equal(MIN_SAFE_SUPPLY_BPS, 7_000n);
  const supply = 10n ** 27n;
  assert.equal(checkHoldingsComplete((supply * 7_000n) / 10_000n, supply, undefined), 7_000n);
  assert.throws(() => checkHoldingsComplete((supply * 7_000n) / 10_000n - 1n, supply, undefined), /less than 7000 bps/);
  assert.throws(() => checkHoldingsComplete((supply * 6_999n) / 10_000n, supply, undefined), PlanRefused);
  assert.equal(checkHoldingsComplete((supply * 6_999n) / 10_000n, supply, 6_999n), 6_999n, "stated by hand, exactly");
});

// ---- M1.10 R9-26: --verify-tx holds a proposed depositNewToken to the plan's transaction 2

const DEPOSIT_ABI = parseAbi(["function depositNewToken(address newToken_, uint256 amount, uint256 rateWad_)"]);
const MIGRATION_ADDR = getAddress("0x00000000000000000000000000000000000000a1");
const NEW_TOKEN = getAddress("0x00000000000000000000000000000000000000b2");
const plan = computePlan({ newTokensHeld: HELD, totalDeposited: T });
const depositData = (amount: bigint, rate: bigint) => encodeFunctionData({ abi: DEPOSIT_ABI, functionName: "depositNewToken", args: [NEW_TOKEN, amount, rate] });
const deposit = plainCall(MIGRATION_ADDR, depositData(plan.amount, plan.rateWad), 0);
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const proposed = (o: Partial<SafeTx> = {}): SafeTx => ({ ...deposit, nonce: 8n, form: "flat", ...o });
const want = { deposit, safeNonce: 7n, approveDone: false };

test("R9-26: the proposed deposit passes only as the plan's transaction 2, byte for byte, at the deposit's nonce", () => {
  assert.equal(depositTxProblem(proposed(), want), null);
  assert.equal(depositTxProblem(proposed({ nonce: null }), want), null, "a builder export carries no nonce");
  assert.equal(depositTxProblem(proposed({ nonce: 7n }), { ...want, approveDone: true }), null, "the approve has executed: the deposit is next");
  const no = (o: Partial<SafeTx>, pattern: RegExp, w = want) => assert.match(depositTxProblem(proposed(o), w) ?? "passed", pattern);
  no({ nonce: 7n }, /its nonce is 7, and the deposit's is 8/);
  no({ nonce: 8n }, /its nonce is 8, and the deposit's is 7/, { ...want, approveDone: true });
  no({ data: depositData(plan.amount, plan.rateWad - 1n) }, /isn't this plan's depositNewToken/);
  no({ data: depositData(plan.amount - 1n, plan.rateWad) }, /isn't this plan's depositNewToken/);
  no({ data: `${deposit.data}00` }, /isn't this plan's depositNewToken/);
  no({ to: NEW_TOKEN }, /calls 0x0+[bB]2/);
  no({ operation: 1 }, /operation 1/);
  no({ value: 1n }, /value 1/);
  no({ safeTxGas: 1n }, /safeTxGas 1/);
  no({ gasPrice: 1n }, /gasPrice 1/);
  no({ refundReceiver: NEW_TOKEN }, /refundReceiver/);
  no({ gasToken: NEW_TOKEN, gasPrice: 0n }, /gasToken/);
  assert.equal(ZERO, deposit.gasToken);
  // The same calldata in upper-case hex is the same bytes.
  assert.equal(depositTxProblem(proposed({ data: deposit.data.toUpperCase().replace("0X", "0x") as `0x${string}` }), want), null);
});

test("R9-35: a held amount of 0 or less is refused as such, before any rate is worked out", () => {
  assert.throws(() => computePlan({ newTokensHeld: 0n, totalDeposited: T }), /newTokensHeld must be positive/);
  assert.throws(() => computePlan({ newTokensHeld: -1n, totalDeposited: T }), /newTokensHeld must be positive/);
});
