import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeFunctionData, getAddress, keccak256, type Address, type Hex } from "viem";
import { ModulesRefused } from "./safe-modules.js";
import { FeeRefused, feeOf } from "./fee.js";
const feeFor = (proceeds: bigint) => feeOf(proceeds, 250n);
import { checkFeeCall, checkFeeTransfer, checkLaunchSimulation, checkLaunchTerms, checkUsdcBeforeFee, decodeLaunchCall, feeTransferData, LaunchRefused, LaunchSimFailed, parsePlan, PORTAL_LAUNCH, type LaunchParams, type LaunchPlan, type LaunchRead } from "./check-launch-lib.js";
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
const plan: LaunchPlan = { name: "Kairo", symbol: "KAI", payoutWallet: TEAM, feeBps: 250n, feeWallet: a(0x500), feeTx: ZERO32, migration: a(0x400), migrationDeployTx: ZERO32, safe: SAFE, portal: PORTAL, saleTx: ZERO32, slippageMarginBps: 50, alloc: [10_000, 0, 0, 0], maxSeedQuoteRaw: 1_000_000n, maxLaunchFeeRaw: 1_000_000n, deadlineWindowSeconds: 3_600n, snipeList: [], allowedModules: [] };
const read = (o: Partial<LaunchRead> = {}): LaunchRead => ({ safe: SAFE, priceUsd: 10n ** 18n, safeUsdc: 990_000n, allowance: 990_000n, seed: 10n, launchFee: 0n, termsHash: TERMS, isQuoteSymbol: false, blockTimestamp: 1_000n, saleProceeds: (990_000n * 10_000n) / 9_750n, curveTokensOut: 1_000n, curveUnfilled: 0n, ...o });
const code = (c: string) => (e: unknown) => (e instanceof LaunchRefused || e instanceof FeeRefused) && e.code === c;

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
  assert.doesNotThrow(() => checkLaunchTerms(params(), plan, read({ safeUsdc: 990_001n }), { usdcLeft: 1n }));
  // M1.11 tools audit round 2, M-1: leaving 1 raw of the sale's own USDC behind is refused, stated or not.
  assert.throws(() => checkLaunchTerms(params({ openingBuyQuote: 989_989n }), plan, read({ allowance: 989_999n }), { usdcLeft: 1n }), code("USDC_NOT_FROM_SALE"));
  assert.throws(() => checkLaunchTerms(params({ openingBuyQuote: 989_989n }), plan, read(), { usdcLeft: 2n }), code("USDC_LEFT_OVER"));
  // A stranger's gift beyond the sale's money can stay, if stated. Holding back the sale's own money can't.
  const gift = read({ safeUsdc: 995_000n, allowance: 990_000n, saleProceeds: read().saleProceeds });
  assert.equal(checkLaunchTerms(params(), plan, { ...gift, safeUsdc: 990_000n + 5_000_000n }, { usdcLeft: 5_000_000n }).left, 5_000_000n);
  const big = read({ safeUsdc: 3_000_000n, allowance: 3_000_000n, saleProceeds: 3_076_923n });
  assert.throws(() => checkLaunchTerms(params({ openingBuyQuote: 1_000_000n - 10n }), plan, big, { usdcLeft: 2_000_000n }), code("USDC_NOT_FROM_SALE"));
});

test("the launch fee counts", () => {
  assert.throws(() => checkLaunchTerms(params(), plan, read({ launchFee: 1n })), code("OVERSPEND"));
  assert.doesNotThrow(() => checkLaunchTerms(params({ openingBuyQuote: 989_989n, maxLaunchFee: 1n }), plan, read({ launchFee: 1n })));
  assert.throws(() => checkLaunchTerms(params({ openingBuyQuote: 989_989n }), plan, read({ launchFee: 1n })), code("FEE_BOUND"));
});

test("the USDC must be what the sale left after the plan's fee (250 bps here), within dust", () => {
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

const safeTx = (o: Partial<SafeTx> = {}): SafeTx => ({ to: PORTAL, value: 0n, data: encodeFunctionData({ abi: PORTAL_LAUNCH, functionName: "launch", args: [params()] }), operation: 0, nonce: 5n, safeTxGas: 5_000_000n, baseGas: 0n, gasPrice: 0n, gasToken: "0x0000000000000000000000000000000000000000" as Address, refundReceiver: "0x0000000000000000000000000000000000000000", form: "flat", ...o });
const ctx = (o: { pin?: Address } = {}) => ({ planPortal: PORTAL, migrationPortal: PORTAL, pin: o.pin === undefined ? PORTAL : o.pin, usdc: USDC, safeNonce: 5n });

test("the call: where it goes, how, and that it reads one way", () => {
  assert.equal(decodeLaunchCall(safeTx(), ctx()).symbol, "KAI");
  // DD2: with ARC_PORTAL pinned, a target that isn't it is refused by the pin before anything else compares it.
  assert.throws(() => decodeLaunchCall(safeTx({ to: a(9) }), ctx()), code("PORTAL_NOT_PINNED"));
  assert.throws(() => decodeLaunchCall(safeTx({ to: a(9) }), { ...ctx({ pin: a(9) }) }), code("NOT_PORTAL"));
  assert.throws(() => decodeLaunchCall(safeTx(), { ...ctx(), migrationPortal: a(9) }), code("NOT_PORTAL"));
  assert.throws(() => decodeLaunchCall(safeTx({ operation: 1 }), ctx()), code("DELEGATECALL"));
  assert.throws(() => decodeLaunchCall(safeTx({ value: 1n }), ctx()), code("NONZERO_VALUE"));
  assert.throws(() => decodeLaunchCall(safeTx({ gasPrice: 1n }), ctx()), code("REFUND_FIELDS"));
  assert.throws(() => decodeLaunchCall(safeTx({ refundReceiver: a(9) }), ctx()), code("REFUND_FIELDS"));
  assert.throws(() => decodeLaunchCall(safeTx({ safeTxGas: 0n }), ctx()), code("SAFE_TX_GAS"));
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
  const base = { name: "K", symbol: "K", payoutWallet: TEAM, feeBps: 250, feeWallet: a(0x500), feeTx: ZERO32, migration: a(0x400), migrationDeployTx: ZERO32, safe: SAFE, portal: PORTAL, saleTx: ZERO32, slippageMarginBps: 50, alloc: [10_000, 0, 0, 0], maxSeedQuoteRaw: "1", maxLaunchFeeRaw: "1", deadlineWindowSeconds: "60", allowedModules: [] };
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

test("BB2: the plan requires a separate fee wallet, and feeTx is a hash or absent", () => {
  const good = { name: "K", symbol: "K", payoutWallet: TEAM, feeBps: 250, feeWallet: a(0x500), migration: a(0x400), migrationDeployTx: ZERO32, safe: SAFE, portal: PORTAL, saleTx: ZERO32, slippageMarginBps: 50, alloc: [10_000, 0, 0, 0], maxSeedQuoteRaw: "1", maxLaunchFeeRaw: "1", deadlineWindowSeconds: "60", snipeList: [], allowedModules: [] };
  assert.equal(parsePlan(JSON.stringify(good)).feeWallet, a(0x500));
  assert.equal(parsePlan(JSON.stringify(good)).feeTx, null);
  assert.equal(parsePlan(JSON.stringify({ ...good, feeTx: ZERO32 })).feeTx, ZERO32);
  const { feeWallet: _unused, ...missing } = good;
  assert.throws(() => parsePlan(JSON.stringify(missing)), code("FEE_WALLET"), "missing");
  for (const bad of [SAFE, TEAM, a(0x400), PORTAL, USDC, a(0), getAddress("0x000000000000000000000000000000000000dEaD"), "nope"]) assert.throws(() => parsePlan(JSON.stringify({ ...good, feeWallet: bad })), code("FEE_WALLET"), String(bad));
  assert.throws(() => parsePlan(JSON.stringify({ ...good, feeTx: "0x12" })), code("FEE_WALLET"));
});

test("BB2: the fee rounds down, and its transfer is the one thing that passes", () => {
  assert.equal(feeFor(1_000n), 25n);
  assert.equal(feeFor(1_039n), 25n);
  assert.equal(feeFor(1_040n), 26n);
  const FEE_WALLET = a(0x500);
  const tx = (o: Partial<SafeTx> = {}): SafeTx => ({ to: USDC, value: 0n, data: feeTransferData(FEE_WALLET, 25n), operation: 0, nonce: 3n, safeTxGas: 0n, baseGas: 0n, gasPrice: 0n, gasToken: a(0), refundReceiver: a(0), form: "flat", ...o });
  const i = { usdc: USDC, feeWallet: FEE_WALLET, fee: 25n, safeNonce: 3n };
  assert.doesNotThrow(() => checkFeeCall(tx(), i));
  const cases: Array<[Partial<SafeTx>, string]> = [[{ to: a(9) }, "FEE_NOT_USDC"], [{ operation: 1 }, "DELEGATECALL"], [{ value: 1n }, "NONZERO_VALUE"], [{ gasPrice: 1n }, "REFUND_FIELDS"], [{ refundReceiver: a(9) }, "REFUND_FIELDS"], [{ safeTxGas: 1n }, "SAFE_TX_GAS"], [{ nonce: 4n }, "STALE_NONCE"], [{ data: feeTransferData(a(9), 25n) }, "FEE_WRONG_RECIPIENT"], [{ data: feeTransferData(FEE_WALLET, 24n) }, "FEE_WRONG_AMOUNT"], [{ data: feeTransferData(FEE_WALLET, 26n) }, "FEE_WRONG_AMOUNT"], [{ data: "0x23b872dd" }, "FEE_NOT_TRANSFER"], [{ data: `${feeTransferData(FEE_WALLET, 25n)}00` }, "NON_CANONICAL_CALLDATA"]];
  for (const [o, c] of cases) assert.throws(() => checkFeeCall(tx(o), i), code(c), c);
});

test("BB2: before the fee, the Safe holds the sale, plus only what's stated", () => {
  assert.doesNotThrow(() => checkUsdcBeforeFee({ safeUsdc: 100_000_000n, proceeds: 100_000_000n }));
  assert.doesNotThrow(() => checkUsdcBeforeFee({ safeUsdc: 105_000_000n, proceeds: 100_000_000n, usdcLeft: 5_000_000n }));
  assert.throws(() => checkUsdcBeforeFee({ safeUsdc: 97_500_000n, proceeds: 100_000_000n }), code("SAFE_USDC_NOT_SALE"), "already paid");
  assert.throws(() => checkUsdcBeforeFee({ safeUsdc: 105_000_000n, proceeds: 100_000_000n }), code("SAFE_USDC_NOT_SALE"), "other money");
});

test("BB2: the executed fee, read from the receipt", () => {
  const FEE_WALLET = a(0x500);
  const word = (x: Address) => `0x${x.slice(2).toLowerCase().padStart(64, "0")}` as Hex;
  const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef" as Hex;
  const transfer = (o: { token?: Address; from?: Address; to?: Address; amount?: bigint; logIndex?: number } = {}) => ({ address: o.token ?? USDC, topics: [TRANSFER, word(o.from ?? SAFE), word(o.to ?? FEE_WALLET)] as Hex[], data: `0x${(o.amount ?? 25n).toString(16).padStart(64, "0")}` as Hex, logIndex: o.logIndex ?? 0 });
  const ended = (topic: Hex, logIndex = 1) => ({ address: SAFE, topics: [topic] as Hex[], data: "0x" as Hex, logIndex });
  const OK = keccak256(new TextEncoder().encode("ExecutionSuccess(bytes32,uint256)"));
  const FAIL = keccak256(new TextEncoder().encode("ExecutionFailure(bytes32,uint256)"));
  const r = (o: Partial<Parameters<typeof checkFeeTransfer>[0]> = {}) => ({ hash: ZERO32, status: "success" as const, blockNumber: 10n, transactionIndex: 1, logs: [transfer(), ended(OK)], ...o });
  const i = { safe: SAFE, feeWallet: FEE_WALLET, usdc: USDC, fee: 25n, sale: { blockNumber: 10n, transactionIndex: 0 }, readBlock: 20n };
  assert.doesNotThrow(() => checkFeeTransfer(r(), i));
  const cases: Array<[Partial<Parameters<typeof checkFeeTransfer>[0]>, string]> = [
    [{ status: "reverted" }, "FEE_NOT_PAID"],
    [{ logs: [ended(OK)] }, "FEE_NOT_PAID"],
    [{ logs: [transfer({ token: a(9) }), ended(OK)] }, "FEE_NOT_PAID"],
    [{ logs: [transfer({ from: a(9) }), ended(OK)] }, "FEE_NOT_PAID"],
    [{ logs: [transfer({ to: a(9) }), ended(OK)] }, "FEE_WRONG_RECIPIENT"],
    [{ logs: [transfer({ amount: 24n }), ended(OK)] }, "FEE_WRONG_AMOUNT"],
    [{ logs: [transfer({ amount: 26n }), ended(OK)] }, "FEE_WRONG_AMOUNT"],
    [{ logs: [transfer({ amount: 12n }), transfer({ amount: 13n, logIndex: 1 }), ended(OK, 2)] }, "FEE_WRONG_AMOUNT"],
    [{ logs: [transfer()] }, "FEE_EXECUTION"],
    [{ logs: [transfer(), ended(FAIL)] }, "FEE_EXECUTION"],
    [{ blockNumber: 9n }, "FEE_ORDER"],
    [{ transactionIndex: 0 }, "FEE_ORDER"],
    [{ blockNumber: 21n }, "FEE_ORDER"],
  ];
  for (const [o, c] of cases) assert.throws(() => checkFeeTransfer(r(o), i), code(c), c);
});

test("DD3: the plan must state allowedModules; check-launch's parser refuses MODULES_NOT_STATED without it", () => {
  const good = { name: "K", symbol: "K", payoutWallet: TEAM, feeBps: 250, feeWallet: a(0x500), migration: a(0x400), migrationDeployTx: ZERO32, safe: SAFE, portal: PORTAL, saleTx: ZERO32, slippageMarginBps: 50, alloc: [10_000, 0, 0, 0], maxSeedQuoteRaw: "1", maxLaunchFeeRaw: "1", deadlineWindowSeconds: "60", snipeList: [], allowedModules: [a(0x600)] };
  assert.deepEqual(parsePlan(JSON.stringify(good)).allowedModules, [a(0x600)]);
  const { allowedModules: _gone, ...missing } = good;
  const notStated = (e: unknown) => e instanceof ModulesRefused && e.reason === "MODULES_NOT_STATED";
  assert.throws(() => parsePlan(JSON.stringify(missing)), notStated, "missing");
  assert.throws(() => parsePlan(JSON.stringify({ ...good, allowedModules: "none" })), notStated, "not a list");
  assert.throws(() => parsePlan(JSON.stringify({ ...good, allowedModules: [a(0x600), a(0x600)] })), notStated, "twice");
});

test("tools audit round 1, L-2: check-launch's plan refuses a repeated key", () => {
  const good = { name: "K", symbol: "K", payoutWallet: TEAM, feeBps: 250, feeWallet: a(0x500), migration: a(0x400), migrationDeployTx: ZERO32, safe: SAFE, portal: PORTAL, saleTx: ZERO32, slippageMarginBps: 50, alloc: [10_000, 0, 0, 0], maxSeedQuoteRaw: "1", maxLaunchFeeRaw: "1", deadlineWindowSeconds: "60", snipeList: [], allowedModules: [] };
  const text = JSON.stringify(good).replace('"feeWallet":', `"feeWallet":"${a(0x777)}","feeWallet":`);
  assert.throws(() => parsePlan(text), code("PLAN_FILE"));
});

test("tools audit round 2, L-2: check-launch's plan refuses a repeated key written with a \\u escape", () => {
  const good = { name: "K", symbol: "K", payoutWallet: TEAM, feeBps: 250, feeWallet: a(0x500), migration: a(0x400), migrationDeployTx: ZERO32, safe: SAFE, portal: PORTAL, saleTx: ZERO32, slippageMarginBps: 50, alloc: [10_000, 0, 0, 0], maxSeedQuoteRaw: "1", maxLaunchFeeRaw: "1", deadlineWindowSeconds: "60", snipeList: [], allowedModules: [] };
  const text = JSON.stringify(good).replace('"feeWallet":', `"feeWallet":"${a(0x777)}","\\u0066eeWallet":`);
  assert.equal((JSON.parse(text) as { feeWallet: string }).feeWallet, a(0x500), "JSON.parse keeps the second, escaped one");
  assert.throws(() => parsePlan(text), code("PLAN_FILE"));
});

// ---- M1.10. New functions are read through the namespace, so a test of one that doesn't exist yet fails on its own, not the file.
import * as lib from "./check-launch-lib.js";
const GOOD_PLAN = { name: "K", symbol: "K", payoutWallet: TEAM, feeBps: 250, feeWallet: a(0x500), migration: a(0x400), migrationDeployTx: ZERO32, safe: SAFE, portal: PORTAL, saleTx: ZERO32, slippageMarginBps: 50, alloc: [10_000, 0, 0, 0], maxSeedQuoteRaw: "1", maxLaunchFeeRaw: "1", deadlineWindowSeconds: "60", snipeList: [], allowedModules: [] };
const lower = (x: Address) => x.toLowerCase();
/** A mixed-case spelling whose checksum is wrong: the EIP-55 form with one letter's case flipped. */
const badChecksum = (x: Address) => {
  const i = [...x].findIndex((ch, k) => k > 1 && /[a-fA-F]/.test(ch));
  return x.slice(0, i) + (x[i] === x[i].toUpperCase() ? x[i].toLowerCase() : x[i].toUpperCase()) + x.slice(i + 1);
};
const MIXED = getAddress("0x3f0fa3bA79E1E58D831cD2d8D0FADeca7cC9aaC1");

test("R9-18: a signed launch's deadline window is at most 3,600 s, as the sale's", () => {
  assert.equal(lib.MAX_DEADLINE_WINDOW_SECONDS, 3_600n);
  assert.equal(parsePlan(JSON.stringify({ ...GOOD_PLAN, deadlineWindowSeconds: "3600" })).deadlineWindowSeconds, 3_600n);
  assert.throws(() => parsePlan(JSON.stringify({ ...GOOD_PLAN, deadlineWindowSeconds: "3601" })), code("PLAN_FILE"));
});

test("R9-09: the launch's safeTxGas must be stated, and fit Arc's cap: 0 is refused", () => {
  assert.throws(() => decodeLaunchCall(safeTx({ safeTxGas: 0n }), ctx()), code("SAFE_TX_GAS"), "0");
  assert.equal(decodeLaunchCall(safeTx({ safeTxGas: 5_000_000n }), ctx()).symbol, "KAI");
  assert.throws(() => decodeLaunchCall(safeTx({ safeTxGas: 16_219_269n }), ctx()), code("SAFE_TX_GAS"), "R10-10: one over floor(S*64/63) + 500 + 300,000 <= the cap");
  assert.equal(decodeLaunchCall(safeTx({ safeTxGas: 16_219_268n }), ctx()).symbol, "KAI", "R10-10: exactly the bound");
  // The fee keeps safeTxGas 0 (outside R9-09).
  const fee = (o: Partial<SafeTx>): SafeTx => ({ to: USDC, value: 0n, data: feeTransferData(a(0x500), 25n), operation: 0, nonce: 3n, safeTxGas: 0n, baseGas: 0n, gasPrice: 0n, gasToken: a(0), refundReceiver: a(0), form: "flat", ...o });
  assert.doesNotThrow(() => checkFeeCall(fee({}), { usdc: USDC, feeWallet: a(0x500), fee: 25n, safeNonce: 3n }));
});

test("R9-10: at the launch, the Portal's allowance is exactly the spend: more is refused too", () => {
  assert.throws(() => checkLaunchTerms(params(), plan, read({ allowance: 990_001n })), code("ALLOWANCE_NOT_SPEND"));
  assert.throws(() => checkLaunchTerms(params(), plan, read({ allowance: 2n ** 256n - 1n })), code("ALLOWANCE_NOT_SPEND"), "unlimited");
  assert.throws(() => checkLaunchTerms(params(), plan, read({ allowance: 989_999n })), code("ALLOWANCE_SHORT"));
  assert.doesNotThrow(() => checkLaunchTerms(params(), plan, read({ allowance: 990_000n })));
});

test("R9-10: check-launch --approve: USDC.approve(the Portal, exactly the spend), a plain CALL, the next nonce, safeTxGas 0", () => {
  const SPEND = 990_000n;
  const tx = (o: Partial<SafeTx> = {}): SafeTx => ({ to: USDC, value: 0n, data: lib.approveData(PORTAL, SPEND), operation: 0, nonce: 7n, safeTxGas: 0n, baseGas: 0n, gasPrice: 0n, gasToken: a(0), refundReceiver: a(0), form: "flat", ...o });
  const i = { usdc: USDC, portal: PORTAL, spend: SPEND, safeNonce: 7n };
  assert.doesNotThrow(() => lib.checkApproveCall(tx(), i));
  const cases: Array<[Partial<SafeTx>, string]> = [
    [{ to: a(9) }, "APPROVE_NOT_USDC"],
    [{ operation: 1 }, "DELEGATECALL"],
    [{ value: 1n }, "NONZERO_VALUE"],
    [{ gasPrice: 1n }, "REFUND_FIELDS"],
    [{ safeTxGas: 1n }, "SAFE_TX_GAS"],
    [{ nonce: 8n }, "STALE_NONCE"],
    [{ data: feeTransferData(PORTAL, SPEND) }, "APPROVE_NOT_APPROVE"],
    [{ data: lib.approveData(a(9), SPEND) }, "APPROVE_WRONG_SPENDER"],
    [{ data: lib.approveData(PORTAL, SPEND + 1n) }, "APPROVE_WRONG_AMOUNT"],
    [{ data: lib.approveData(PORTAL, SPEND - 1n) }, "APPROVE_WRONG_AMOUNT"],
    [{ data: lib.approveData(PORTAL, 2n ** 256n - 1n) }, "APPROVE_WRONG_AMOUNT"],
    [{ data: `${lib.approveData(PORTAL, SPEND)}00` as Hex }, "NON_CANONICAL_CALLDATA"],
  ];
  for (const [o, c] of cases) assert.throws(() => lib.checkApproveCall(tx(o), i), code(c), c);
});

test("R9-10: the approval's spend is the Safe's USDC less what's stated, and it must be what the sale left after the plan's fee (250 bps here)", () => {
  const proceeds = (990_000n * 10_000n) / 9_750n;
  assert.equal(lib.approveSpend({ safeUsdc: 990_000n, saleProceeds: proceeds, feeBps: 250n }).spend, 990_000n);
  assert.equal(lib.approveSpend({ safeUsdc: 995_000n, usdcLeft: 5_000n, saleProceeds: proceeds, feeBps: 250n }).spend, 990_000n);
  assert.throws(() => lib.approveSpend({ safeUsdc: 990_000n + 2_000_000n, saleProceeds: proceeds, feeBps: 250n }), code("USDC_NOT_FROM_SALE"));
  assert.throws(() => lib.approveSpend({ safeUsdc: 1n, usdcLeft: 2n, saleProceeds: proceeds, feeBps: 250n }), code("USDC_LEFT_OVER"));
});

test("R9-05: step 7's plan needs no name, symbol or payout wallet; the fee wallet stays required", () => {
  const { name: _n, symbol: _s, payoutWallet: _p, ...feeOnly } = GOOD_PLAN;
  const p = lib.parseFeePlan(JSON.stringify(feeOnly));
  assert.equal(p.feeWallet, a(0x500));
  assert.equal(p.name, null);
  assert.equal(p.payoutWallet, null);
  assert.equal(lib.parseFeePlan(JSON.stringify(GOOD_PLAN)).payoutWallet, TEAM);
  const { feeWallet: _f, ...noFee } = feeOnly;
  assert.throws(() => lib.parseFeePlan(JSON.stringify(noFee)), code("FEE_WALLET"), "no fee wallet");
  // What is stated is still checked.
  assert.throws(() => lib.parseFeePlan(JSON.stringify({ ...feeOnly, payoutWallet: a(0x500) })), code("FEE_WALLET"), "fee wallet = payout wallet");
  assert.throws(() => lib.parseFeePlan(JSON.stringify({ ...feeOnly, payoutWallet: SAFE })), code("PLAN_FILE"), "Z1");
  assert.throws(() => lib.parseFeePlan(JSON.stringify({ ...feeOnly, name: "" })), code("PLAN_FILE"), "an empty name");
  // Every step-8 mode still needs all three, and repeats the fee wallet's check.
  for (const k of ["name", "symbol", "payoutWallet"] as const) {
    const { [k]: _gone, ...missing } = GOOD_PLAN;
    assert.throws(() => parsePlan(JSON.stringify(missing)), code("PLAN_FILE"), k);
  }
  assert.throws(() => parsePlan(JSON.stringify({ ...GOOD_PLAN, payoutWallet: a(0x500) })), code("FEE_WALLET"), "launch: fee wallet = payout wallet");
  assert.throws(() => parsePlan(JSON.stringify({ ...GOOD_PLAN, payoutWallet: SAFE })), code("PLAN_FILE"), "launch: Z1");
});

test("HH2: absent feeBps is 0; 0, 250 and 500 parse; a zero-fee plan has no fee wallet and must not name one", () => {
  const { feeBps: _b, feeWallet: _w0, ...noBps } = GOOD_PLAN;
  void _b;
  void _w0;
  assert.equal(parsePlan(JSON.stringify(noBps)).feeBps, 0n, "HH2: absent is DEFAULT_FEE_BPS");
  assert.equal(lib.parseFeePlan(JSON.stringify(noBps)).feeBps, 0n);
  const { feeBps: _b2, ...staleWallet } = GOOD_PLAN;
  void _b2;
  assert.throws(() => parsePlan(JSON.stringify(staleWallet)), code("FEE_FIELDS_AT_ZERO"), "a plan that dropped feeBps but kept its fee wallet");
  for (const v of [501, 1_000, -1, 2.5, "250"]) assert.throws(() => parsePlan(JSON.stringify({ ...GOOD_PLAN, feeBps: v })), code("FEE_BPS_OUT_OF_RANGE"), String(v));
  assert.equal(parsePlan(JSON.stringify({ ...GOOD_PLAN, feeBps: 500 })).feeBps, 500n);
  const { feeWallet: _w, ...waived } = { ...GOOD_PLAN, feeBps: 0 };
  void _w;
  const p = parsePlan(JSON.stringify(waived));
  assert.equal(p.feeBps, 0n);
  assert.equal(p.feeWallet, null);
  assert.equal(p.feeTx, null);
  assert.throws(() => parsePlan(JSON.stringify({ ...waived, feeWallet: a(0x500) })), code("FEE_FIELDS_AT_ZERO"));
  assert.throws(() => parsePlan(JSON.stringify({ ...waived, feeTx: ZERO32 })), code("FEE_FIELDS_AT_ZERO"));
  assert.throws(() => lib.parseFeePlan(JSON.stringify({ ...waived, feeWallet: null })), code("FEE_FIELDS_AT_ZERO"));
});

test("HH2: the launch is held to the sale less the plan's fee: all of it at 0, 95% at 500 bps", () => {
  const M = 10n ** 6n;
  const at = (feeBps: bigint) => ({ ...plan, feeBps, feeWallet: feeBps === 0n ? null : plan.feeWallet });
  const sale = 1_000n * M;
  const r = (spend: bigint) => read({ saleProceeds: sale, safeUsdc: spend, allowance: spend });
  const p = (spend: bigint) => params({ openingBuyQuote: spend - 10n });
  // 0: the whole 1,000 USDC goes in; a launch built as if 2.5% had been taken leaves 25 USDC of the sale behind.
  assert.equal(checkLaunchTerms(p(sale), at(0n), r(sale)).saleAfterFee, sale);
  // Below the sale by one raw unit is USDC_NOT_FROM_SALE, at every fee, with no statement (tools audit round 2, M-1).
  assert.throws(() => checkLaunchTerms(p(975n * M), at(0n), r(975n * M)), code("USDC_NOT_FROM_SALE"));
  assert.throws(() => checkLaunchTerms(p(sale - 1n), at(0n), r(sale - 1n)), code("USDC_NOT_FROM_SALE"));
  assert.throws(() => checkLaunchTerms(p(sale - 1n), at(0n), r(sale - 1n), { usdcVsSale: -1n }), code("USDC_NOT_FROM_SALE"));
  // 250 bps: 975 USDC; 500 bps: 950 USDC. Each refuses the others' spend.
  assert.doesNotThrow(() => checkLaunchTerms(p(975n * M), at(250n), r(975n * M)));
  assert.throws(() => checkLaunchTerms(p(sale), at(250n), r(sale)), code("USDC_NOT_FROM_SALE"));
  assert.equal(checkLaunchTerms(p(950n * M), at(500n), r(950n * M)).saleAfterFee, 950n * M);
  assert.throws(() => checkLaunchTerms(p(975n * M), at(500n), r(975n * M)), code("USDC_NOT_FROM_SALE"));
  // The approval's spend follows the same rule.
  assert.equal(lib.approveSpend({ safeUsdc: sale, saleProceeds: sale, feeBps: 0n }).spend, sale);
  assert.throws(() => lib.approveSpend({ safeUsdc: 975n * M, saleProceeds: sale, feeBps: 0n }), code("USDC_NOT_FROM_SALE"));
  assert.equal(lib.approveSpend({ safeUsdc: 950n * M, saleProceeds: sale, feeBps: 500n }).spend, 950n * M);
});

/**
 * HH2, the arithmetic pinned at fee 0 and at 250 (kills the surviving mutants Review 10 found at 86d8a10c's check-launch-lib.ts:352,
 * :353 and :369: the fee's product and quotient, the difference's sign, and the dust comparison). The sale is 39,999,999,999 raw so
 * that a quotient, a product or a rounding direction that is wrong moves the answer.
 */
test("HH2: saleDifferenceFor at 0 and 250 bps: exact fee, exact difference, dust is $1 above and nothing below", () => {
  const sale = 39_999_999_999n;
  const DUST = lib.SALE_DUST_RAW;
  assert.equal(DUST, 1_000_000n);
  for (const [bps, after] of [[0n, 39_999_999_999n], [250n, 39_000_000_000n]] as const) {
    // 250 bps of 39,999,999,999 is 999,999,999.975, rounded down to 999,999,999: the launch takes 39,000,000,000.
    const exact = lib.saleDifferenceFor(after, sale, undefined, bps);
    assert.deepEqual(exact, { saleAfterFee: after, saleDifference: 0n }, `${bps} exact`);
    assert.deepEqual(lib.saleDifferenceFor(after + DUST, sale, undefined, bps), { saleAfterFee: after, saleDifference: DUST }, `${bps} +$1 is dust`);
    assert.throws(() => lib.saleDifferenceFor(after + DUST + 1n, sale, undefined, bps), code("USDC_NOT_FROM_SALE"), `${bps} +$1 and 1 raw`);
    assert.throws(() => lib.saleDifferenceFor(after - 1n, sale, undefined, bps), code("USDC_NOT_FROM_SALE"), `${bps} one raw short`);
    assert.throws(() => lib.saleDifferenceFor(after - DUST, sale, undefined, bps), /short\. More than the plan's fee/, `${bps} $1 short is not dust`);
    assert.deepEqual(lib.saleDifferenceFor(after + 5n * DUST, sale, 5n * DUST, bps), { saleAfterFee: after, saleDifference: 5n * DUST }, `${bps} stated exactly`);
    assert.throws(() => lib.saleDifferenceFor(after + 5n * DUST, sale, 5n * DUST - 1n, bps), code("USDC_NOT_FROM_SALE"), `${bps} stated wrong`);
    assert.throws(() => lib.saleDifferenceFor(after + 1n, sale, 0n, bps), code("USDC_NOT_FROM_SALE"), `${bps} stated 0 isn't dust`);
  }
});

test("R9-14: a plan symbol with any flag is refused: invisible characters, the old symbol, a quote's", () => {
  const o = { oldSymbol: "KAIRO", quoteSymbols: ["USDC", "EURC"] };
  assert.doesNotThrow(() => lib.checkLaunchSymbol("KAIROR", o));
  for (const s of ["KAIRO​2", "KAIRO 2", "kairo", "ＫＡＩＲＯ", "usdc", "EURC", "K\u{e0041}", ""]) assert.throws(() => lib.checkLaunchSymbol(s, o), code("SYMBOL_FLAGGED"), JSON.stringify(s));
});

test("R9-35: the step-7 fee's denominator is 10,000 (at 250 bps, the example fee)", () => {
  assert.equal(feeFor(10_000n), 250n);
  assert.equal(feeFor(39_999n), 999n);
  assert.equal(feeFor(40_000n), 1_000n);
  assert.equal(feeFor(31_764_800_000n), 794_120_000n);
  assert.equal(feeFor(39n), 0n);
});

test("R9-35: wrong-checksum addresses in the plan's wallets, the snipe list and allowedModules are refused; all-lower-case passes", () => {
  const withMixed = { ...GOOD_PLAN };
  for (const k of ["payoutWallet", "feeWallet", "migration", "safe", "portal"] as const) {
    assert.doesNotThrow(() => parsePlan(JSON.stringify({ ...withMixed, [k]: k === "feeWallet" ? MIXED : withMixed[k] })), k);
    const value = k === "feeWallet" ? MIXED : MIXED;
    assert.throws(() => parsePlan(JSON.stringify({ ...withMixed, [k]: badChecksum(value) })), code(k === "feeWallet" ? "FEE_WALLET" : "PLAN_FILE"), `${k} with a wrong checksum`);
    if (k !== "safe") assert.doesNotThrow(() => parsePlan(JSON.stringify({ ...withMixed, [k]: k === "feeWallet" ? lower(MIXED) : lower(withMixed[k] as Address) })), `${k} lower-case`);
  }
  assert.deepEqual(parsePlan(JSON.stringify({ ...GOOD_PLAN, snipeList: [MIXED] })).snipeList, [MIXED]);
  assert.throws(() => parsePlan(JSON.stringify({ ...GOOD_PLAN, snipeList: [badChecksum(MIXED)] })), code("PLAN_FILE"), "snipe list");
  assert.deepEqual(parsePlan(JSON.stringify({ ...GOOD_PLAN, allowedModules: [MIXED] })).allowedModules, [MIXED]);
  assert.throws(() => parsePlan(JSON.stringify({ ...GOOD_PLAN, allowedModules: [badChecksum(MIXED)] })), (e: unknown) => e instanceof ModulesRefused, "allowedModules");
});

test("R9-35: a fee transaction moving USDC twice is refused even when each transfer is exactly the fee", () => {
  const FEE_WALLET = a(0x500);
  const word = (x: Address) => `0x${x.slice(2).toLowerCase().padStart(64, "0")}` as Hex;
  const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef" as Hex;
  const OK = keccak256(new TextEncoder().encode("ExecutionSuccess(bytes32,uint256)"));
  const FAIL = keccak256(new TextEncoder().encode("ExecutionFailure(bytes32,uint256)"));
  const transfer = (logIndex: number) => ({ address: USDC, topics: [TRANSFER, word(SAFE), word(FEE_WALLET)] as Hex[], data: `0x${(25n).toString(16).padStart(64, "0")}` as Hex, logIndex });
  const ended = (topic: Hex, logIndex: number) => ({ address: SAFE, topics: [topic] as Hex[], data: "0x" as Hex, logIndex });
  const r = (logs: ReturnType<typeof transfer>[]) => ({ hash: ZERO32, status: "success" as const, blockNumber: 10n, transactionIndex: 1, logs });
  const i = { safe: SAFE, feeWallet: FEE_WALLET, usdc: USDC, fee: 25n, sale: { blockNumber: 10n, transactionIndex: 0 }, readBlock: 20n };
  assert.throws(() => checkFeeTransfer(r([transfer(0), transfer(1), ended(OK, 2)]), i), (e: unknown) => e instanceof LaunchRefused && e.code === "FEE_WRONG_AMOUNT" && e.message.includes("2 times"));
  // R9-35: an ExecutionFailure right after the transfer, and a success later in the same transaction, is a failure.
  assert.throws(() => checkFeeTransfer(r([transfer(0), ended(FAIL, 1), ended(OK, 2)]), i), code("FEE_EXECUTION"));
  // A success logged before the transfer belongs to another execution.
  assert.throws(() => checkFeeTransfer(r([ended(OK, 0), transfer(1)]), i), code("FEE_EXECUTION"));
});

test("R9-35: each dev-lock field alone is refused, and a dropped snipe origin is refused", () => {
  for (const devLock of [{ lockBps: 1, firstUnlockAfter: 0, interval: 0, count: 0 }, { lockBps: 0, firstUnlockAfter: 1, interval: 0, count: 0 }, { lockBps: 0, firstUnlockAfter: 0, interval: 1, count: 0 }, { lockBps: 0, firstUnlockAfter: 0, interval: 0, count: 1 }]) assert.throws(() => checkLaunchTerms(params({ devLock }), plan, read()), code("DEV_LOCK"), JSON.stringify(devLock));
  const listed = { ...plan, snipeList: [a(9), a(10)] };
  assert.doesNotThrow(() => checkLaunchTerms(params({ snipeList: [a(9), a(10)] }), listed, read()));
  assert.throws(() => checkLaunchTerms(params({ snipeList: [a(9)] }), listed, read()), code("SNIPE_LIST"), "one dropped");
  assert.throws(() => checkLaunchTerms(params({ snipeList: [a(9), a(11)] }), listed, read()), code("SNIPE_LIST"), "one swapped");
  assert.throws(() => checkLaunchTerms(params({ snipeList: [a(9), a(9)] }), listed, read()), code("SNIPE_LIST"), "one repeated in place of another");
});

test("R9-05 x R9-14: --ack-old-symbol waives only LOOKS_LIKE_OLD, only for the old token's exact name and symbol", () => {
  const o = { oldSymbol: "KAIRO", oldName: "Kairo", quoteSymbols: ["USDC"] };
  // The waiver itself: the owner's fallback, KAIRO's current name and ticker, byte for byte.
  assert.deepEqual(lib.checkLaunchSymbol("KAIRO", { ...o, name: "Kairo", ackOldSymbol: true }), { oldSymbolStated: true });
  // Without the statement it's still refused.
  assert.throws(() => lib.checkLaunchSymbol("KAIRO", { ...o, name: "Kairo" }), code("SYMBOL_FLAGGED"));
  // A near miss: reads as KAIRO, isn't its bytes. The statement doesn't cover it.
  for (const s of ["kairo", "ＫＡＩＲＯ", "KAIRO​", "KAI​RO"]) assert.throws(() => lib.checkLaunchSymbol(s, { ...o, name: "Kairo", ackOldSymbol: true }), code("OLD_SYMBOL_ACK_MISMATCH"), JSON.stringify(s));
  // The name must match too.
  assert.throws(() => lib.checkLaunchSymbol("KAIRO", { ...o, name: "Kairo Reborn", ackOldSymbol: true }), code("OLD_SYMBOL_ACK_MISMATCH"), "another name");
  // The statement on a plan that isn't the fallback is refused, even for a clean symbol.
  assert.throws(() => lib.checkLaunchSymbol("KAIROR", { ...o, name: "Kairo", ackOldSymbol: true }), code("OLD_SYMBOL_ACK_MISMATCH"), "a clean symbol");
  // An old symbol that itself carries another flag (an invisible character) is still refused: only LOOKS_LIKE_OLD is waived.
  const dirty = { oldSymbol: "KAIRO​", oldName: "Kairo", quoteSymbols: ["USDC"] };
  assert.throws(() => lib.checkLaunchSymbol("KAIRO​", { ...dirty, name: "Kairo", ackOldSymbol: true }), code("SYMBOL_FLAGGED"), "a zero-width old symbol");
  // An old symbol that is also a quote's: LOOKS_LIKE_QUOTE stays.
  assert.throws(() => lib.checkLaunchSymbol("USDC", { oldSymbol: "USDC", oldName: "Kairo", quoteSymbols: ["USDC"], name: "Kairo", ackOldSymbol: true }), code("SYMBOL_FLAGGED"), "an old symbol that's a quote's");
  // No statement, a clean symbol: nothing stated.
  assert.deepEqual(lib.checkLaunchSymbol("KAIROR", { ...o, name: "Kairo Reborn" }), { oldSymbolStated: false });
});

test("tools audit round 2, M-1 and L-1: under a paid fee the launch never takes less than the sale less exactly that fee; no dust, no statement", () => {
  const M = 10n ** 6n;
  const sale = 1_000n * M;
  const r = (spend: bigint) => read({ saleProceeds: sale, safeUsdc: spend, allowance: spend });
  const p = (spend: bigint) => params({ openingBuyQuote: spend - 10n });
  assert.doesNotThrow(() => checkLaunchTerms(p(975n * M), plan, r(975n * M)));
  assert.throws(() => checkLaunchTerms(p(975n * M - 1n), plan, r(975n * M - 1n)), /USDC_NOT_FROM_SALE.*Nothing states this away/);
  // A second 2.5% paid out after step 7, stated as a negative difference: refused.
  assert.throws(() => checkLaunchTerms(p(950n * M), plan, r(950n * M), { usdcVsSale: -25n * M }), /Nothing states this away/);
  assert.throws(() => lib.approveSpend({ safeUsdc: 950n * M, saleProceeds: sale, feeBps: 250n, usdcVsSale: -25n * M }), code("USDC_NOT_FROM_SALE"));
  // Money in beyond the sale is still stated exactly, as before.
  assert.doesNotThrow(() => checkLaunchTerms(p(980n * M), plan, r(980n * M), { usdcVsSale: 5n * M }));
});
