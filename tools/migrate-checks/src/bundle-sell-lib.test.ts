import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decodeFunctionData, encodeFunctionData, getAddress, keccak256, type Hex } from "viem";
import { BUNDLE_ROUTER, bundleCall, bundleLegs, BundleRefused, BundleSimFailed, checkAtomic, checkBundleEnd, checkDeadlineSeconds, checkGivenAmount, checkGivenTerms, checkLaunchReady, checkSafeTxGas, checkSaleEnd, decodeGivenBundle, decodeGivenSale, MAX_HEAD_AGE_SECONDS, namedMultiSend, parseGivenBundle, checkMultiSend, checkWithdrawable, floorBpsFrom, floorFor, refuseFloorFlags, saleLegs, statedSafeTxGas } from "./bundle-sell-lib.js";
import { decodeMultiSendLegs } from "./own-launch.js";
import { refundProblem } from "./safe-tx.js";
import { computeFloor } from "./sell-floor-lib.js";
import { TSX_NODE } from "../scripts/children.js";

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

test("R9-09: a failing batch with its safeTxGas fails inside, uses the nonce, and moves nothing", () => {
  const good = { outcome: "failed-inside" as const, nonceBefore: 7n, nonceAfter: 8n, phaseBefore: 1, phaseAfter: 1, contractBefore: 5n, contractAfter: 5n, safeUsdcBefore: 0n, safeUsdcAfter: 0n, safeKairoBefore: 0n, safeKairoAfter: 0n };
  assert.doesNotThrow(() => checkAtomic(good));
  for (const o of [{ outcome: "success" as const }, { outcome: "reverted" as const }, { nonceAfter: 7n }, { nonceAfter: 9n }, { phaseAfter: 2 }, { contractAfter: 0n }, { safeUsdcAfter: 1n }, { safeKairoAfter: 5n }]) assert.throws(() => checkAtomic({ ...good, ...o }), sim("SIM_NOT_ATOMIC"), JSON.stringify(o, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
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
  for (const o of [{ operation: 0 }, { value: "1" }, { gasPrice: "1" }, { baseGas: "1" }, { gasToken: a(9) }, { refundReceiver: a(9) }, { data: "0x12345678" }]) assert.throws(() => parseGivenBundle(JSON.stringify({ ...flat, ...o }), ctx), refusal("VERIFY_MISMATCH"), JSON.stringify(o));
  // R9-09: the flat file carries the batch's safeTxGas, and a builder export can't.
  assert.equal(parseGivenBundle(JSON.stringify({ ...flat, safeTxGas: "1234" }), ctx).safeTxGas, 1234n);
  assert.equal(given.safeTxGas, 0n, "a flat file with none states 0, which the safeTxGas check then refuses");
  const builder = { version: "1.0", chainId: "5042", createdAt: 1, meta: {}, transactions: legs.map((l) => ({ to: l.to, value: "0", data: l.data, contractMethod: null, contractInputsValues: null })) };
  assert.equal(parseGivenBundle(JSON.stringify(builder), ctx).multiSend, null);
  assert.equal(parseGivenBundle(JSON.stringify(builder), ctx).safeTxGas, null);
  assert.throws(() => parseGivenBundle("no", ctx), refusal("VERIFY_MISMATCH"));
});

test("a proposed batch's floor at this block, and its deadline at the head", () => {
  const ok = { minOut: 9_900n, deadline: 200n, output: 10_000n, headTimestamp: 100n };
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

// ---- M1.10

test("R9-18: a head over 60 seconds old is stale", () => {
  assert.equal(MAX_HEAD_AGE_SECONDS, 60n);
});

test("R10-09: a verified deadline is judged at the head: past it at the head is refused even when a lagging read block is earlier", () => {
  const read = 1_000n;
  const head = 1_060n;
  const base = { minOut: 9_900n, output: 10_000n, headTimestamp: head };
  // A deadline after the read block but at or before the head can't execute any more.
  for (const deadline of [read + 1n, head - 1n, head]) assert.throws(() => checkGivenTerms({ ...base, deadline }), refusal("VERIFY_MISMATCH"), `deadline ${deadline}`);
  assert.doesNotThrow(() => checkGivenTerms({ ...base, deadline: head + 1n }), "one second after the head");
  assert.doesNotThrow(() => checkGivenTerms({ ...base, deadline: head + 3_600n }), "exactly an hour after the head");
  assert.throws(() => checkGivenTerms({ ...base, deadline: head + 3_601n }), refusal("VERIFY_MISMATCH"), "an hour and a second after the head");
});

test("R10-08: the MultiSend: a flat file's own, or --multi-send for a builder export, or the CallOnly for the Safe's version", () => {
  const CALL_ONLY_141 = getAddress("0x9641d764fc13c8B624c04430C7356C1C7C8102e2");
  const CALL_ONLY_130 = getAddress("0x40A2aCCbd92BCA938b02010E17A5b8929b49130D");
  assert.equal(namedMultiSend(null, undefined, "1.4.1"), CALL_ONLY_141);
  assert.equal(namedMultiSend(null, CALL_ONLY_130, "1.4.1"), CALL_ONLY_130, "a builder export (no MultiSend in it) with --multi-send");
  assert.equal(namedMultiSend(CALL_ONLY_130, undefined, "1.4.1"), CALL_ONLY_130, "a flat file's own");
  assert.throws(() => namedMultiSend(CALL_ONLY_130, CALL_ONLY_141, "1.4.1"), /takes the MultiSend from the file/, "a flat file and --multi-send");
  assert.throws(() => namedMultiSend(null, undefined, "1.1.1"), refusal("MULTISEND_NOT_CANONICAL"));
});

const PARTS = { migration: a(1), safe: a(2), kairo: a(3), usdc: a(4), router: a(5), fee: 10_000, amount: 100n, minOut: 99n, deadline: 5n };
const saleOf = (legData: Hex) => {
  const outer = decodeFunctionData({ abi: BUNDLE_ROUTER, data: legData });
  assert.equal(outer.functionName, "multicall");
  const [deadline, inner] = outer.args as readonly [bigint, readonly Hex[]];
  const sale = decodeFunctionData({ abi: BUNDLE_ROUTER, data: inner[0] });
  assert.equal(sale.functionName, "exactInputSingle");
  return { deadline, params: (sale.args as unknown as readonly [{ recipient: string; amountIn: bigint; amountOutMinimum: bigint; sqrtPriceLimitX96: bigint; fee: number }])[0] };
};

test("R9-35: the sale leg's price limit is 0, no limit, and a batch with any other is refused", () => {
  const { params, deadline } = saleOf(bundleLegs(PARTS)[2].data);
  assert.equal(params.sqrtPriceLimitX96, 0n);
  assert.equal(params.recipient, a(2));
  assert.equal(params.amountOutMinimum, 99n);
  assert.equal(deadline, 5n);
  // A real limit would let the swap stop part way and still clear minOut. Built by hand: the only difference is the limit.
  const limited = (l: bigint) => encodeFunctionData({ abi: BUNDLE_ROUTER, functionName: "multicall", args: [5n, [encodeFunctionData({ abi: BUNDLE_ROUTER, functionName: "exactInputSingle", args: [{ tokenIn: a(3), tokenOut: a(4), fee: 10_000, recipient: a(2), amountIn: 100n, amountOutMinimum: 99n, sqrtPriceLimitX96: l }] })]] });
  assert.equal(limited(0n), bundleLegs(PARTS)[2].data, "the hand-built leg with limit 0 is the tool's own");
  const legs = bundleLegs(PARTS);
  const expected = { migration: a(1), safe: a(2), kairo: a(3), usdc: a(4), router: a(5), fee: 10_000 };
  assert.throws(() => decodeGivenBundle([legs[0], legs[1], { to: a(5), data: limited(1n) }], expected), refusal("VERIFY_MISMATCH"));
  assert.throws(() => decodeGivenSale([legs[1], { to: a(5), data: limited(4295128740n) }], expected), refusal("VERIFY_MISMATCH"));
});

test("R9-35, R9-09: bundleCall signs no value and no refund, and carries the safeTxGas it's given", () => {
  const z = "0x0000000000000000000000000000000000000000";
  const legs = bundleLegs(PARTS);
  const c = bundleCall(a(6), legs, 456_789n);
  assert.deepEqual([c.to, c.value, c.operation, c.safeTxGas, c.baseGas, c.gasPrice, c.gasToken, c.refundReceiver], [a(6), 0n, 1, 456_789n, 0n, 0n, z, z]);
  assert.equal(refundProblem(c), null);
  assert.equal(bundleCall(a(6), legs).safeTxGas, 0n, "unstated, for measuring");
  assert.equal(bundleCall(a(6), legs, 1n).data, c.data, "safeTxGas isn't in the data");
});

test("R9-18: sell-floor's sale batch is bundle-sell's last two legs, read back the same way", () => {
  const sale = saleLegs({ safe: a(2), kairo: a(3), usdc: a(4), router: a(5), fee: 10_000, amount: 100n, minOut: 99n, deadline: 5n });
  assert.deepEqual(sale, bundleLegs(PARTS).slice(1));
  const expected = { safe: a(2), kairo: a(3), usdc: a(4), router: a(5), fee: 10_000 };
  assert.deepEqual(decodeGivenSale(sale, expected), { amount: 100n, minOut: 99n, deadline: 5n });
  const bad = (l: typeof sale) => assert.throws(() => decodeGivenSale(l, expected), refusal("VERIFY_MISMATCH"));
  bad(bundleLegs(PARTS));
  bad(sale.slice(0, 1));
  bad([sale[1], sale[0]]);
  bad(saleLegs({ ...expected, safe: a(9), amount: 100n, minOut: 99n, deadline: 5n }));
  bad([saleLegs({ ...expected, amount: 101n, minOut: 99n, deadline: 5n })[0], sale[1]]);
  bad(saleLegs({ ...expected, router: a(9), amount: 100n, minOut: 99n, deadline: 5n }));
});

test("R9-09: --verify-tx's safeTxGas: the flat file's, or --safe-tx-gas for a builder export, never both or neither", () => {
  assert.equal(statedSafeTxGas(150_000n, undefined), 150_000n);
  assert.equal(statedSafeTxGas(null, 150_000n), 150_000n);
  assert.throws(() => statedSafeTxGas(null, undefined), refusal("VERIFY_MISMATCH"), "a builder export carries none");
  assert.throws(() => statedSafeTxGas(150_000n, 150_000n), refusal("VERIFY_MISMATCH"), "the flat file states it");
  assert.throws(() => statedSafeTxGas(0n, 150_000n), refusal("VERIFY_MISMATCH"));
  assert.throws(() => statedSafeTxGas(0n, undefined), refusal("SAFE_TX_GAS"), "a flat file stating none, or 0, before anything is simulated");
  assert.throws(() => statedSafeTxGas(null, 0n), refusal("SAFE_TX_GAS"), "--safe-tx-gas 0");
  assert.throws(() => statedSafeTxGas(16_219_269n, undefined), refusal("SAFE_TX_GAS"), "R10-10: one over the bound, before anything is simulated");
  assert.equal(statedSafeTxGas(16_219_268n, undefined), 16_219_268n, "R10-10: exactly the bound");
});

test("R9-09: the stated safeTxGas against this signer's own measurement", () => {
  assert.doesNotThrow(() => checkSafeTxGas(1_200_000n, 1_000_000n));
  assert.doesNotThrow(() => checkSafeTxGas(1_100_000n, 1_000_000n));
  for (const [stated, measured] of [[0n, 1_000_000n], [1_099_999n, 1_000_000n], [16_219_269n, 1_000_000n]] as const) assert.throws(() => checkSafeTxGas(stated, measured), refusal("SAFE_TX_GAS"), `${stated}`);
});

test("R9-35: a batch may sell at most 1 bp less than the migration holds, and never less than depositors recorded", () => {
  const base = { amount: 1_000_000n, withdrawable: 1_000_000n, totalDeposited: 1_000_000n, stated: undefined };
  assert.doesNotThrow(() => checkGivenAmount({ ...base, withdrawable: 1_000_099n, stated: 99n }), "under 1 bp");
  assert.doesNotThrow(() => checkGivenAmount({ ...base, withdrawable: 1_000_100n, stated: 100n }), "exactly 1 bp");
  assert.throws(() => checkGivenAmount({ ...base, withdrawable: 1_000_101n, stated: 101n }), refusal("VERIFY_MISMATCH"), "just over 1 bp");
  assert.throws(() => checkGivenAmount({ ...base, withdrawable: 1_000_100n, stated: 99n }), refusal("VERIFY_MISMATCH"), "a statement that isn't the difference");
  assert.throws(() => checkGivenAmount({ ...base, amount: 999_999n, stated: 1n }), refusal("VERIFY_MISMATCH"), "1 raw less than recorded, within 1 bp, stated: still refused");
  assert.throws(() => checkGivenAmount({ ...base, amount: 999_900n, withdrawable: 999_999n, totalDeposited: 999_901n, stated: 99n }), refusal("VERIFY_MISMATCH"), "1 raw under the deposits");
  assert.doesNotThrow(() => checkGivenAmount({ ...base, amount: 999_900n, withdrawable: 999_999n, totalDeposited: 999_900n, stated: 99n }), "exactly the deposits, the rest a stranger's dust");
});

test("R9-18: sell-floor's end state: exactly the amount sold, exactly the math paid, no allowance left", () => {
  const good = { safeKairoBefore: 105n, safeKairoAfter: 5n, amount: 100n, safeUsdcGain: 50n, minOut: 49n, expectedOut: 50n, allowanceLeft: 0n };
  assert.doesNotThrow(() => checkSaleEnd(good));
  const cases: Array<[Partial<typeof good>, string]> = [[{ safeKairoAfter: 6n }, "SIM_KAIRO"], [{ safeKairoAfter: 4n }, "SIM_KAIRO"], [{ safeUsdcGain: 48n }, "SIM_USDC"], [{ safeUsdcGain: 49n }, "SIM_USDC"], [{ safeUsdcGain: 51n }, "SIM_USDC"], [{ allowanceLeft: 1n }, "SIM_ALLOWANCE"]];
  for (const [o, c] of cases) assert.throws(() => checkSaleEnd({ ...good, ...o }), sim(c), c);
});

// R9-04: a flag that's gone must not be read as a no-op. Run with no ARC_RPC_URL: parseArgs runs first, so nothing reaches a network.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
function runToolOffline(script: string, args: string[]) {
  const env = { ...process.env };
  delete env.ARC_RPC_URL;
  return spawnSync(process.execPath, [...TSX_NODE, `src/${script}.ts`, ...args], { cwd: root, env, encoding: "utf8" });
}
test("R9-04: bundle-sell refuses --recent-reference-blocks and --ack-below-reference-bps as unknown", () => {
  for (const flag of ["--recent-reference-blocks", "--ack-below-reference-bps"]) {
    for (const args of [[flag, "1"], [`${flag}=1`]]) {
      const r = runToolOffline("bundle-sell", args);
      assert.equal(r.status, 1, `${args.join(" ")}: ${r.stderr}`);
      assert.match(r.stderr, new RegExp(`Unknown option '${flag}'`), args.join(" "));
    }
  }
  assert.match(runToolOffline("bundle-sell", []).stderr, /ARC_RPC_URL is not set/, "with no removed flag, the run gets as far as the URL");
});
