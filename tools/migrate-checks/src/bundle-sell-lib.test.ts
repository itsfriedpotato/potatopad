import assert from "node:assert/strict";
import { test } from "node:test";
import { getAddress, keccak256 } from "viem";
import { bundleCall, bundleLegs, BundleRefused, BundleSimFailed, checkAtomic, checkBundleEnd, checkDeadlineSeconds, checkGivenAmount, checkGivenTerms, checkLaunchReady, decodeGivenBundle, parseGivenBundle, checkMultiSend, checkWithdrawable, floorBpsFrom, floorFor, refuseFloorFlags } from "./bundle-sell-lib.js";
import { decodeMultiSendLegs } from "./own-launch.js";
import { computeFloor, MAX_BELOW_REFERENCE_BPS } from "./sell-floor-lib.js";

const a = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const refusal = (c: string) => (e: unknown) => e instanceof BundleRefused && e.code === c;
const sim = (c: string) => (e: unknown) => e instanceof BundleSimFailed && e.code === c;

test("the phase and the window", () => {
  const ok = { phase: 1, depositEnd: 100n, blockTimestamp: 100n, withdrawable: 5n, totalDeposited: 5n };
  assert.doesNotThrow(() => checkWithdrawable(ok));
  assert.throws(() => checkWithdrawable({ ...ok, phase: 2 }), refusal("WRONG_PHASE"));
  assert.throws(() => checkWithdrawable({ ...ok, phase: 0 }), refusal("WRONG_PHASE"));
  assert.throws(() => checkWithdrawable({ ...ok, blockTimestamp: 99n }), refusal("DEPOSIT_WINDOW_OPEN"));
  assert.throws(() => checkWithdrawable({ ...ok, withdrawable: 0n }), refusal("NOTHING_TO_WITHDRAW"));
  assert.throws(() => checkWithdrawable({ ...ok, totalDeposited: 0n }), refusal("NOTHING_TO_WITHDRAW"));
});

test("the floor is W3's, and can only be tighter", () => {
  assert.equal(floorFor(1_000n, 100n), 990n);
  assert.equal(floorFor(1_001n, 100n), (1_001n * 99n) / 100n);
  assert.equal(floorFor(1_000n, 0n), 1_000n);
  assert.equal(floorBpsFrom(undefined), 100n);
  assert.equal(floorBpsFrom(50n), 50n);
  assert.equal(floorBpsFrom(100n), 100n);
  assert.throws(() => floorBpsFrom(101n), refusal("FLOOR_TOO_WIDE"));
  for (const flag of ["--ack-wider-floor-bps", "--ack-wider-floor-bps=300", "--floor", "--min-out=1", "--minout", "--slippage-bps"]) assert.throws(() => refuseFloorFlags([flag, "300"]), refusal("FLOOR_TOO_WIDE"), flag);
  assert.doesNotThrow(() => refuseFloorFlags(["--floor-bps", "50", "--floor-bps=50", "--migration", "0x01"]));
  assert.equal(MAX_BELOW_REFERENCE_BPS, 500n, "AA2 keeps the 5% limit");
  assert.equal(typeof computeFloor, "function");
});

test("the launch must be possible before cancel is given up, and the deadline is bounded", () => {
  assert.doesNotThrow(() => checkLaunchReady({ wired: true, launchesPaused: false }));
  assert.throws(() => checkLaunchReady({ wired: false, launchesPaused: false }), refusal("LAUNCH_NOT_READY"));
  assert.throws(() => checkLaunchReady({ wired: true, launchesPaused: true }), refusal("LAUNCH_NOT_READY"));
  assert.doesNotThrow(() => checkDeadlineSeconds(3_600n));
  for (const bad of [0n, 3_601n, 86_400n]) assert.throws(() => checkDeadlineSeconds(bad), /must be from 1 to 3600/, `M1.7 Q4: ${bad} s is past the hour`);
});

test("only Safe's MultiSends, with the code measured on Arc", () => {
  const id = (c: `0x${string}`) => c;
  assert.throws(() => checkMultiSend(a(9), "0x60", keccak256), refusal("MULTISEND_NOT_CANONICAL"));
  const real = getAddress("0x9641d764fc13c8B624c04430C7356C1C7C8102e2");
  assert.throws(() => checkMultiSend(real, "0x", keccak256), refusal("MULTISEND_NOT_CANONICAL"));
  assert.throws(() => checkMultiSend(real, undefined, keccak256), refusal("MULTISEND_NOT_CANONICAL"));
  assert.throws(() => checkMultiSend(real, "0x60", keccak256), refusal("MULTISEND_NOT_CANONICAL"));
  assert.equal(checkMultiSend(real, "0x60", () => id("0xecd5bd14a08c5d2122379900b2f272bdf107a7e92423c10dd5fe3254386c9939")).callOnly, true);
});

test("the batch: three CALLs of no value, as a DELEGATECALL to the MultiSend", () => {
  const parts = { migration: a(1), safe: a(2), kairo: a(3), usdc: a(4), router: a(5), fee: 10_000, amount: 100n, minOut: 99n, deadline: 5n };
  const legs = bundleLegs(parts);
  assert.deepEqual(legs.map((l) => l.to), [a(1), a(3), a(5)]);
  const call = bundleCall(a(6), legs);
  assert.equal(call.operation, 1);
  assert.equal(call.value, 0n);
  assert.equal(call.gasPrice, 0n);
  const packed = `0x${call.data.slice(2 + 8 + 64 + 64)}` as `0x${string}`;
  const length = Number(BigInt(`0x${call.data.slice(2 + 8 + 64, 2 + 8 + 128)}`));
  const back = decodeMultiSendLegs(packed.slice(0, 2 + length * 2) as `0x${string}`)!;
  assert.equal(back.length, 3);
  assert.ok(back.every((l, i) => l.operation === 0 && l.value === 0n && l.to === legs[i].to && l.data === legs[i].data));
});

test("the end state: each failure by its own name", () => {
  const good = { phase: 2, withdrawnAmount: 100n, safeKairo: 0n, safeUsdcGain: 50n, contractKairo: 0n, allowanceLeft: 0n };
  const want = { amount: 100n, minOut: 49n, expectedOut: 50n, safeKairoBefore: 0n };
  assert.doesNotThrow(() => checkBundleEnd(good, want));
  const cases: Array<[Partial<typeof good>, string]> = [[{ phase: 1 }, "SIM_PHASE"], [{ withdrawnAmount: 99n }, "SIM_PHASE"], [{ safeKairo: 1n }, "SIM_KAIRO"], [{ safeUsdcGain: 48n }, "SIM_USDC"], [{ safeUsdcGain: 49n }, "SIM_USDC"], [{ contractKairo: 1n }, "SIM_CONTRACT"], [{ allowanceLeft: 1n }, "SIM_ALLOWANCE"]];
  for (const [o, c] of cases) assert.throws(() => checkBundleEnd({ ...good, ...o }, want), sim(c), c);
  assert.doesNotThrow(() => checkBundleEnd({ ...good, safeKairo: 3n }, { ...want, safeKairoBefore: 3n }), "stated dust stays");
});

test("the batch is atomic", () => {
  const good = { reverted: true, phaseBefore: 1, phaseAfter: 1, contractBefore: 5n, contractAfter: 5n, safeUsdcBefore: 0n, safeUsdcAfter: 0n, safeKairoBefore: 0n, safeKairoAfter: 0n };
  assert.doesNotThrow(() => checkAtomic(good));
  for (const o of [{ reverted: false }, { phaseAfter: 2 }, { contractAfter: 0n }, { safeUsdcAfter: 1n }, { safeKairoAfter: 5n }]) assert.throws(() => checkAtomic({ ...good, ...o }), sim("SIM_NOT_ATOMIC"), JSON.stringify(o, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
});

test("a proposed batch: rebuilt from what's expected and compared byte for byte", () => {
  const SAFE = a(2);
  const parts = { migration: a(1), safe: SAFE, kairo: a(3), usdc: a(4), router: a(5), fee: 10_000, amount: 100n };
  const legs = bundleLegs({ ...parts, minOut: 99n, deadline: 5n });
  assert.deepEqual(decodeGivenBundle(legs, parts), { amount: 100n, minOut: 99n, deadline: 5n });
  const bad = (l: typeof legs) => assert.throws(() => decodeGivenBundle(l, parts), refusal("VERIFY_MISMATCH"));
  bad(legs.slice(0, 2));
  bad([...legs, legs[0]]);
  bad([legs[1], legs[0], legs[2]]);
  bad(bundleLegs({ ...parts, safe: a(9), minOut: 99n, deadline: 5n }));
  bad([legs[0], bundleLegs({ ...parts, amount: 99n, minOut: 99n, deadline: 5n })[1], legs[2]]);
  bad(bundleLegs({ ...parts, router: a(9), minOut: 99n, deadline: 5n }));
  bad(bundleLegs({ ...parts, fee: 3_000, minOut: 99n, deadline: 5n }));
  const call = bundleCall(a(6), legs);
  const flat = { to: a(6), value: "0", data: call.data, operation: 1 };
  const ctx = { chainId: 5042, safe: SAFE };
  const given = parseGivenBundle(JSON.stringify(flat), ctx);
  assert.equal(given.multiSend, a(6));
  assert.equal(given.legs.length, 3);
  for (const o of [{ operation: 0 }, { value: "1" }, { safeTxGas: "1" }, { gasPrice: "1" }, { data: "0x12345678" }]) assert.throws(() => parseGivenBundle(JSON.stringify({ ...flat, ...o }), ctx), refusal("VERIFY_MISMATCH"), JSON.stringify(o));
  const builder = { version: "1.0", chainId: "5042", createdAt: 1, meta: {}, transactions: legs.map((l) => ({ to: l.to, value: "0", data: l.data, contractMethod: null, contractInputsValues: null })) };
  assert.equal(parseGivenBundle(JSON.stringify(builder), ctx).multiSend, null);
  assert.throws(() => parseGivenBundle("no", ctx), refusal("VERIFY_MISMATCH"));
});

test("a proposed batch's floor and deadline, at this block", () => {
  const ok = { minOut: 9_900n, deadline: 200n, output: 10_000n, blockTimestamp: 100n };
  assert.doesNotThrow(() => checkGivenTerms(ok));
  assert.throws(() => checkGivenTerms({ ...ok, minOut: 9_899n }), refusal("FLOOR_TOO_WIDE"), "one raw unit past W3's floor");
  assert.doesNotThrow(() => checkGivenTerms({ ...ok, deadline: 3_700n }), "M1.7 Q4: exactly an hour after the block");
  for (const o of [{ deadline: 100n }, { deadline: 3_701n }, { deadline: 86_500n }]) assert.throws(() => checkGivenTerms({ ...ok, ...o }), refusal("VERIFY_MISMATCH"), JSON.stringify(o, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
});

test("a proposed batch's amount: all the deposits, and only a stated difference from the balance", () => {
  const ok = { amount: 10_000n, withdrawable: 10_000n, totalDeposited: 10_000n, stated: undefined };
  assert.doesNotThrow(() => checkGivenAmount(ok));
  assert.doesNotThrow(() => checkGivenAmount({ ...ok, withdrawable: 10_001n, stated: 1n }), "one basis point");
  for (const o of [{ withdrawable: 10_001n }, { withdrawable: 10_001n, stated: 2n }, { withdrawable: 10_002n, stated: 2n }, { stated: 1n }, { stated: 0n }, { amount: 9_999n, stated: 1n }, { amount: 10_001n }]) assert.throws(() => checkGivenAmount({ ...ok, ...o }), refusal("VERIFY_MISMATCH"), JSON.stringify(o, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
});

test("the end state with a stated amount left unsold", () => {
  const good = { phase: 2, withdrawnAmount: 101n, safeKairo: 1n, safeUsdcGain: 50n, contractKairo: 0n, allowanceLeft: 0n };
  const want = { amount: 100n, withdrawn: 101n, minOut: 49n, expectedOut: 50n, safeKairoBefore: 0n };
  assert.doesNotThrow(() => checkBundleEnd(good, want));
  assert.throws(() => checkBundleEnd({ ...good, safeKairo: 0n }, want), sim("SIM_KAIRO"));
  assert.throws(() => checkBundleEnd({ ...good, withdrawnAmount: 100n }, want), sim("SIM_PHASE"));
});
