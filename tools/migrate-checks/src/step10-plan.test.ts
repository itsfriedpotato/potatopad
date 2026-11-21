import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { encodeFunctionData, getAddress, parseAbi, type Address } from "viem";
import { plainCall, type SafeTx } from "./safe-tx.js";
import { BPS, checkHoldingsComplete, computePlan, depositTxProblem, MIN_SAFE_SUPPLY_BPS, parseBaseUnits, PlanRefused, WAD } from "./step10-plan.js";

const T = 832412140939783456914851565n; // a real-sized totalDeposited, large enough that the rate's rounding shows
const L = 150_000_000n * 10n ** 18n + 12_345n; // HH5: a real-sized lateTotal, odd so its rounding shows too
const HELD = 1_000_000_000n * 10n ** 18n;
const P = (o: Partial<Parameters<typeof computePlan>[0]> = {}) => computePlan({ newTokensHeld: HELD, totalDeposited: T, lateTotal: L, latePenaltyBps: 2_500n, ...o });

test("HH5: rate and amount follow the runbook's formula exactly: floor(C * 1e18 / (D + L))", () => {
  const p = P();
  assert.equal(p.amount, HELD);
  assert.equal(p.rateWad, (HELD * WAD) / (T + L));
  assert.equal(p.outstanding, (T * p.rateWad) / WAD);
  assert.equal(p.lateReserve, (L * p.rateWad) / WAD);
  assert.equal(p.roundingDust, HELD - p.outstanding - p.lateReserve);
  assert.ok(p.roundingDust <= p.roundingBound, "only rounding is left over");
  assert.equal(p.lateRateWad, (p.rateWad * 7_500n) / 10_000n, "late claimers: 75% of the on-time rate");
});

test("HH5: the two ring-fences and the dust add up to the amount exactly, at every size", () => {
  for (const d of [0n, 1n, 3n, 10n ** 18n, T, 2n ** 150n]) {
    for (const l of [0n, 1n, 7n, 10n ** 18n + 1n, L]) {
      if (d + l === 0n) continue;
      for (const held of [10n ** 18n, 10n ** 18n + 1n, 2n ** 201n]) {
        if ((held * WAD) / (d + l) === 0n) continue; // refused as a zero rate, tested below
        const p = P({ newTokensHeld: held, totalDeposited: d, lateTotal: l });
        assert.equal(p.outstanding + p.lateReserve + p.roundingDust, held, `d=${d} l=${l} held=${held}`);
        assert.ok(p.roundingDust <= p.roundingBound, `d=${d} l=${l} held=${held}`);
      }
    }
  }
});

test("HH5: with no late quota (L = 0) the rate is M1.11's; with no deposits it is all reserve", () => {
  assert.equal(P({ lateTotal: 0n }).rateWad, (HELD * WAD) / T);
  const allLate = P({ totalDeposited: 0n });
  assert.equal(allLate.outstanding, 0n);
  assert.equal(allLate.lateReserve + allLate.roundingDust, HELD);
});

test("an amount too small to give a rate is refused", () => {
  assert.throws(() => P({ newTokensHeld: 1n, totalDeposited: 10n ** 30n }), /rounds to zero/);
});

test("refuses the degenerate inputs: D + L = 0 is NOTHING_TO_MIGRATE", () => {
  assert.throws(() => P({ newTokensHeld: 0n }), PlanRefused);
  assert.throws(() => P({ totalDeposited: 0n, lateTotal: 0n }), /NOTHING_TO_MIGRATE/);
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

test("R9-35 / HH5: WAD is 1e18 and BPS 10,000, and a real-sized plan comes out at the figures worked by hand", () => {
  assert.equal(WAD, 1_000_000_000_000_000_000n);
  assert.equal(BPS, 10_000n);
  // Worked in Python's integers: r = floor(1e27 * 1e18 / (T + L)), floor(T * r / 1e18), floor(L * r / 1e18), the rest, floor((T + L) / 1e18) + 2.
  const p = P();
  assert.equal(p.rateWad, 1_017_902_729_747_814_246n);
  assert.equal(p.outstanding, 847_314_590_537_827_863_000_811_225n);
  assert.equal(p.lateReserve, 152_685_409_462_172_136_900_012_566n);
  assert.equal(p.roundingDust, 99_176_209n);
  assert.equal(p.roundingBound, 982_412_142n);
  assert.equal(p.lateRateWad, 763_427_047_310_860_684n);
});

test("HH5: the contract no longer has MAX_INITIAL_SURPLUS_BPS, and computes the rate itself (RateMismatch)", () => {
  const source = readFileSync(new URL("../../../contracts-migrate/src/ArgusMigration.sol", import.meta.url), "utf8");
  assert.doesNotMatch(source, /constant MAX_INITIAL_SURPLUS_BPS/);
  assert.match(source, /uint256 rate = Math\.mulDiv\(credited, WAD, d \+ late, Math\.Rounding\.Floor\);/);
  assert.match(source, /if \(rate != rateWad_\) revert RateMismatch\(rateWad_, rate\);/);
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
const plan = P();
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
  assert.throws(() => P({ newTokensHeld: 0n }), /newTokensHeld must be positive/);
  assert.throws(() => P({ newTokensHeld: -1n }), /newTokensHeld must be positive/);
});
