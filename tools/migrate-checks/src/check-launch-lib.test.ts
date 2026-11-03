import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeFunctionData, getAddress, keccak256, type Address, type Hex } from "viem";
import { checkLaunchSimulation, checkLaunchTerms, decodeLaunchCall, LaunchRefused, LaunchSimFailed, parsePlan, PORTAL_LAUNCH, type LaunchParams, type LaunchPlan, type LaunchRead } from "./check-launch-lib.js";
import { LAUNCH_SELECTOR } from "./own-launch.js";
import type { SafeTx } from "./safe-tx.js";

const a = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const PORTAL = a(0x100);
const SAFE = a(0x200);
const TEAM = a(0x300);
const USDC = getAddress("0x3600000000000000000000000000000000000000");
const TERMS = keccak256("0x01");
const ZERO32 = `0x${"0".repeat(64)}` as Hex;

const params = (o: Partial<LaunchParams> = {}): LaunchParams => ({ name: "Kairo", symbol: "KAI", tokenSalt: ZERO32, hookSalt: ZERO32, partsSalt: ZERO32, buyTaxBps: 100, sellTaxBps: 100, alloc: [10_000, 0, 0, 0], quote: USDC, payout: { mode: 0, wallet: TEAM, split: [], provider: ZERO32, subject: 0n }, snipeList: [], openingBuyQuote: 989_990n, openingBuyRecipient: SAFE, minTokensOut: 995n, devLock: { lockBps: 0, firstUnlockAfter: 0, interval: 0, count: 0 }, maxSeedQuote: 10n, expectedTermsHash: TERMS, deadline: 1_500n, maxLaunchFee: 0n, ...o });
const plan: LaunchPlan = { name: "Kairo", symbol: "KAI", payoutWallet: TEAM, migration: a(0x400), migrationDeployTx: ZERO32, safe: SAFE, portal: PORTAL, saleTx: ZERO32, slippageMarginBps: 50, alloc: [10_000, 0, 0, 0], maxSeedQuoteRaw: 1_000_000n, maxLaunchFeeRaw: 1_000_000n, deadlineWindowSeconds: 3_600n, snipeList: [] };
const read = (o: Partial<LaunchRead> = {}): LaunchRead => ({ safe: SAFE, priceUsd: 10n ** 18n, safeUsdc: 990_000n, allowance: 990_000n, seed: 10n, launchFee: 0n, termsHash: TERMS, isQuoteSymbol: false, blockTimestamp: 1_000n, saleProceeds: (990_000n * 10_000n) / 9_750n, curveTokensOut: 1_000n, curveUnfilled: 0n, ...o });
const code = (c: string) => (e: unknown) => e instanceof LaunchRefused && e.code === c;

test("the terms pass as they stand", () => {
  const m = checkLaunchTerms(params(), plan, read());
  assert.equal(m.spent, 990_000n);
  assert.equal(m.left, 0n);
  assert.equal(m.minAllowed, 995n);
});

test("minTokensOut: the least allowed is the curve less the margin, rounded up", () => {
  assert.throws(() => checkLaunchTerms(params({ minTokensOut: 994n }), plan, read()), code("MIN_OUT_TOO_LOW"));
  // 1,001 * 9,950 / 10,000 = 995.995, so 996.
  assert.throws(() => checkLaunchTerms(params({ minTokensOut: 995n }), plan, read({ curveTokensOut: 1_001n })), code("MIN_OUT_TOO_LOW"));
  assert.doesNotThrow(() => checkLaunchTerms(params({ minTokensOut: 996n }), plan, read({ curveTokensOut: 1_001n })));
  assert.throws(() => checkLaunchTerms(params({ minTokensOut: 1_001n }), plan, read()), code("MIN_OUT_ABOVE_CURVE"));
});

test("Y3, Y4: all the USDC, minus exactly the seed and the fee", () => {
  assert.throws(() => checkLaunchTerms(params({ openingBuyQuote: 989_989n }), plan, read()), code("USDC_LEFT_OVER"));
  assert.throws(() => checkLaunchTerms(params({ openingBuyQuote: 989_991n }), plan, read()), code("OVERSPEND"));
  assert.throws(() => checkLaunchTerms(params({ openingBuyQuote: 0n }), plan, read()), code("NO_DEV_BUY"));
  // A stranger's dust gets past only as the exact number, and only up to dust.
  assert.doesNotThrow(() => checkLaunchTerms(params({ openingBuyQuote: 989_989n }), plan, read(), { usdcLeft: 1n }));
  assert.throws(() => checkLaunchTerms(params({ openingBuyQuote: 989_989n }), plan, read(), { usdcLeft: 2n }), code("USDC_LEFT_OVER"));
  // A stranger's gift beyond the sale's money can stay, if stated. Holding back the sale's own money can't.
  const gift = read({ safeUsdc: 995_000n, allowance: 995_000n, saleProceeds: read().saleProceeds });
  assert.equal(checkLaunchTerms(params(), plan, { ...gift, safeUsdc: 990_000n + 5_000_000n }, { usdcLeft: 5_000_000n }).left, 5_000_000n);
  const big = read({ safeUsdc: 3_000_000n, allowance: 3_000_000n, saleProceeds: 3_076_923n });
  assert.throws(() => checkLaunchTerms(params({ openingBuyQuote: 1_000_000n - 10n }), plan, big, { usdcLeft: 2_000_000n }), code("USDC_NOT_FROM_SALE"));
});

test("the launch fee counts", () => {
  assert.throws(() => checkLaunchTerms(params(), plan, read({ launchFee: 1n })), code("OVERSPEND"));
  assert.doesNotThrow(() => checkLaunchTerms(params({ openingBuyQuote: 989_989n, maxLaunchFee: 1n }), plan, read({ launchFee: 1n })));
  assert.throws(() => checkLaunchTerms(params({ openingBuyQuote: 989_989n }), plan, read({ launchFee: 1n })), code("FEE_BOUND"));
});

test("the USDC must be what the sale left after the 2.5%, within dust", () => {
  const swept = read({ saleProceeds: 1_000n * 10n ** 6n, safeUsdc: 1_000n * 10n ** 6n, allowance: 1_000n * 10n ** 6n });
  const p = params({ openingBuyQuote: 1_000n * 10n ** 6n - 10n });
  assert.throws(() => checkLaunchTerms(p, plan, swept), code("USDC_NOT_FROM_SALE"));
  const diff = 1_000n * 10n ** 6n - (1_000n * 10n ** 6n - 25n * 10n ** 6n);
  assert.doesNotThrow(() => checkLaunchTerms(p, plan, swept, { usdcVsSale: diff }));
  assert.throws(() => checkLaunchTerms(p, plan, swept, { usdcVsSale: diff - 1n }), code("USDC_NOT_FROM_SALE"));
});

test("each term refuses by its own name", () => {
  const cases: Array<[Partial<LaunchParams>, string]> = [
    [{ openingBuyRecipient: a(9) }, "RECIPIENT_NOT_SAFE"],
    [{ devLock: { lockBps: 1, firstUnlockAfter: 0, interval: 0, count: 1 } }, "DEV_LOCK"],
    [{ buyTaxBps: 101 }, "TAXES_NOT_RUNBOOK"],
    [{ sellTaxBps: 99 }, "TAXES_NOT_RUNBOOK"],
    [{ alloc: [9_999, 0, 1, 0] }, "DIVIDENDS_LANE_NOT_ZERO"],
    [{ alloc: [9_999, 1, 0, 0] }, "ALLOC_NOT_PLAN"],
    [{ payout: { mode: 0, wallet: a(9), split: [], provider: ZERO32, subject: 0n } }, "PAYOUT_NOT_TEAM"],
    [{ payout: { mode: 2, wallet: TEAM, split: [], provider: keccak256("0x02"), subject: 1n } }, "PAYOUT_NOT_TEAM"],
    [{ payout: { mode: 0, wallet: TEAM, split: [], provider: keccak256("0x02"), subject: 0n } }, "PAYOUT_NOT_TEAM"],
    [{ name: "kairo" }, "NAME_NOT_PLAN"],
    [{ symbol: "KAI " }, "SYMBOL_NOT_PLAN"],
    [{ expectedTermsHash: keccak256("0x03") }, "TERMS_HASH"],
    [{ maxSeedQuote: 9n }, "SEED_BOUND"],
    [{ maxSeedQuote: 1_000_001n }, "SEED_BOUND"],
    [{ maxLaunchFee: 1_000_001n }, "FEE_BOUND"],
    [{ deadline: 1_000n }, "DEADLINE_PAST"],
    [{ deadline: 4_601n }, "DEADLINE_TOO_FAR"],
    [{ snipeList: [a(9)] }, "SNIPE_LIST"],
  ];
  for (const [o, c] of cases) assert.throws(() => checkLaunchTerms(params(o), plan, read()), code(c), c);
  assert.throws(() => checkLaunchTerms(params(), plan, read({ allowance: 989_999n })), code("ALLOWANCE_SHORT"));
  assert.throws(() => checkLaunchTerms(params(), plan, read({ isQuoteSymbol: true })), code("SYMBOL_IS_QUOTE"));
  assert.throws(() => checkLaunchTerms(params(), plan, read({ curveUnfilled: 1n })), code("CURVE_CANNOT_FILL"));
  assert.throws(() => checkLaunchTerms(params(), plan, read({ priceUsd: 10n ** 18n + 1n })), code("PRICE_NOT_ONE"));
  assert.doesNotThrow(() => checkLaunchTerms(params({ snipeList: [a(10), a(9)] }), { ...plan, snipeList: [a(9), a(10)] }, read()));
});

const safeTx = (o: Partial<SafeTx> = {}): SafeTx => ({ to: PORTAL, value: 0n, data: encodeFunctionData({ abi: PORTAL_LAUNCH, functionName: "launch", args: [params()] }), operation: 0, nonce: 5n, safeTxGas: 0n, baseGas: 0n, gasPrice: 0n, gasToken: "0x0000000000000000000000000000000000000000" as Address, refundReceiver: "0x0000000000000000000000000000000000000000", form: "flat", ...o });
const ctx = (o: { pin?: Address | null } = {}) => ({ planPortal: PORTAL, migrationPortal: PORTAL, pin: o.pin === undefined ? null : o.pin, usdc: USDC, safeNonce: 5n });

test("the call: where it goes, how, and that it reads one way", () => {
  assert.equal(decodeLaunchCall(safeTx(), ctx()).symbol, "KAI");
  assert.throws(() => decodeLaunchCall(safeTx({ to: a(9) }), ctx()), code("NOT_PORTAL"));
  assert.throws(() => decodeLaunchCall(safeTx(), { ...ctx(), migrationPortal: a(9) }), code("NOT_PORTAL"));
  assert.throws(() => decodeLaunchCall(safeTx({ operation: 1 }), ctx()), code("DELEGATECALL"));
  assert.throws(() => decodeLaunchCall(safeTx({ value: 1n }), ctx()), code("NONZERO_VALUE"));
  assert.throws(() => decodeLaunchCall(safeTx({ gasPrice: 1n }), ctx()), code("REFUND_FIELDS"));
  assert.throws(() => decodeLaunchCall(safeTx({ refundReceiver: a(9) }), ctx()), code("REFUND_FIELDS"));
  assert.throws(() => decodeLaunchCall(safeTx({ safeTxGas: 1n }), ctx()), code("SAFE_TX_GAS"));
  assert.throws(() => decodeLaunchCall(safeTx({ nonce: 6n }), ctx()), code("STALE_NONCE"));
  assert.throws(() => decodeLaunchCall(safeTx({ data: "0xdeadbeef" }), ctx()), code("NOT_LAUNCH"));
  assert.throws(() => decodeLaunchCall(safeTx({ data: `${LAUNCH_SELECTOR}00` as Hex }), ctx()), code("NON_CANONICAL_CALLDATA"));
  assert.throws(() => decodeLaunchCall(safeTx({ data: `${safeTx().data}00` as Hex }), ctx()), code("NON_CANONICAL_CALLDATA"));
  const quote = encodeFunctionData({ abi: PORTAL_LAUNCH, functionName: "launch", args: [params({ quote: a(9) })] });
  assert.throws(() => decodeLaunchCall(safeTx({ data: quote }), ctx()), code("QUOTE_NOT_USDC"));
});

test("the pin: once ARC_PORTAL is set, nothing else is the Portal, even if the migration and the plan agree", () => {
  assert.throws(() => decodeLaunchCall(safeTx(), ctx({ pin: a(9) })), code("PORTAL_NOT_PINNED"));
  assert.equal(decodeLaunchCall(safeTx(), ctx({ pin: PORTAL })).name, "Kairo");
});

test("the plan file is strict", () => {
  const base = { name: "K", symbol: "K", payoutWallet: TEAM, migration: a(0x400), migrationDeployTx: ZERO32, safe: SAFE, portal: PORTAL, saleTx: ZERO32, slippageMarginBps: 50, alloc: [10_000, 0, 0, 0], maxSeedQuoteRaw: "1", maxLaunchFeeRaw: "1", deadlineWindowSeconds: "60" };
  assert.equal(parsePlan(JSON.stringify(base)).name, "K");
  const bad: Array<Record<string, unknown>> = [{ slippageMarginBps: 101 }, { slippageMarginBps: -1 }, { slippageMarginBps: 1.5 }, { payoutWallet: SAFE }, { extra: 1 }, { alloc: [1, 2, 3] }, { deadlineWindowSeconds: "0" }, { deadlineWindowSeconds: "604801" }, { saleTx: "0x12" }, { maxSeedQuoteRaw: 1 }, { name: "" }];
  for (const o of bad) assert.throws(() => parsePlan(JSON.stringify({ ...base, ...o })), code("PLAN_FILE"), JSON.stringify(o));
  assert.throws(() => parsePlan("not json"), code("PLAN_FILE"));
});

test("the simulation's result: each failure by its own name", () => {
  const good = { launcher: SAFE, creator: TEAM, recipient: SAFE, tokensOut: 1_000n, usdcAfter: 0n, tokensHeld: 1_000n, bonded: false };
  const want = { safe: SAFE, payoutWallet: TEAM, minTokensOut: 995n, curveTokensOut: 1_000n, dust: 0n };
  assert.doesNotThrow(() => checkLaunchSimulation(good, want));
  const cases: Array<[Partial<typeof good>, string]> = [[{ creator: a(9) }, "SIM_CREATOR"], [{ launcher: a(9) }, "SIM_LAUNCHER"], [{ recipient: a(9) }, "SIM_RECIPIENT"], [{ tokensOut: 994n }, "SIM_OUTPUT"], [{ tokensOut: 999n }, "SIM_CURVE"], [{ usdcAfter: 1n }, "SIM_USDC_LEFT"], [{ bonded: true }, "SIM_BONDED"], [{ tokensHeld: 999n }, "SIM_HOLDINGS"]];
  for (const [o, c] of cases) assert.throws(() => checkLaunchSimulation({ ...good, ...o }, want), (e: unknown) => e instanceof LaunchSimFailed && e.code === c, c);
});
