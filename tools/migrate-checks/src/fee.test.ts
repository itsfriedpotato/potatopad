/**
 * HH2 (M, 2026-11-20; PRD v2.1): the shared fee module, baseline 0. feeBps 0, 250 and 500 pass; absent is 0; 501, negative and
 * non-integer are FEE_BPS_OUT_OF_RANGE; a zero-fee plan that states feeWallet or feeTx is FEE_FIELDS_AT_ZERO; --fee-bps is required
 * and must be the plan's (FEE_BPS_MISMATCH); a zero-fee migration with any USDC transfer out of the Safe before the launch is refused.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { getAddress, type Address, type Hex } from "viem";
import { checkFeeBpsFlag, checkNoUsdcOut, launchSpendOf, parseUsdcOutAck, DEFAULT_FEE_BPS, FeeRefused, feeBpsFromJson, feeBpsFromSetting, feeBpsFromText, feeHeadline, feeLine, feeOf, feePercent, feeTermsOf, isFeeWaived, MAX_FEE_BPS, requirePaidFee, type UsdcOutLog } from "./fee.js";

const a = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const code = (c: string) => (e: unknown) => e instanceof FeeRefused && e.code === c;
const SAFE = a(0x200);
const WALLET = a(0x500);
const USDC = getAddress("0x3600000000000000000000000000000000000000");

test("HH2: the default is 0 and the cap is 500 bps", () => {
  assert.equal(DEFAULT_FEE_BPS, 0n);
  assert.equal(MAX_FEE_BPS, 500n);
  assert.equal(isFeeWaived(0n), true);
  assert.equal(isFeeWaived(1n), false);
  assert.equal(isFeeWaived(500n), false);
  assert.throws(() => isFeeWaived(501n), code("FEE_BPS_OUT_OF_RANGE"));
});

test("HH2: feeBps from the plan: absent is 0; 0, 250 and 500 pass; 501, negative and non-integer are FEE_BPS_OUT_OF_RANGE", () => {
  for (const v of [0, 250, 500, 1, 499]) assert.equal(feeBpsFromJson(v), BigInt(v));
  assert.equal(feeBpsFromJson(undefined), 0n);
  assert.equal(feeBpsFromJson(null), 0n);
  for (const v of [501, 10_000, 1e21, -1, -250, -0, 2.5, 250.5, "250", "", true, [250], { bps: 250 }]) assert.throws(() => feeBpsFromJson(v), code("FEE_BPS_OUT_OF_RANGE"), JSON.stringify(v));
});

test("HH2: --fee-bps text is required: digits only, 0 to 500", () => {
  for (const t of ["0", "250", "500", " 250 "]) assert.equal(feeBpsFromText(t), BigInt(t.trim()));
  assert.throws(() => feeBpsFromText(undefined), code("FEE_BPS_REQUIRED"));
  assert.throws(() => feeBpsFromText("  "), code("FEE_BPS_REQUIRED"));
  for (const t of ["501", "99999999999999999999999", "-1", "-0", "2.5", "250bps", "0250", "+250", "0x10", "1e2"]) assert.throws(() => feeBpsFromText(t), code("FEE_BPS_OUT_OF_RANGE"), t);
});

test("HH2: a build setting (VITE_FEE_BPS) defaults to 0 and is otherwise parsed the same way", () => {
  assert.equal(feeBpsFromSetting(undefined, "VITE_FEE_BPS"), 0n);
  assert.equal(feeBpsFromSetting("", "VITE_FEE_BPS"), 0n);
  assert.equal(feeBpsFromSetting("250", "VITE_FEE_BPS"), 250n);
  assert.throws(() => feeBpsFromSetting("501", "VITE_FEE_BPS"), /FEE_BPS_OUT_OF_RANGE: VITE_FEE_BPS is 501/);
  assert.throws(() => feeBpsFromSetting("2.5", "VITE_FEE_BPS"), code("FEE_BPS_OUT_OF_RANGE"));
});

test("HH2: feeOf rounds down, and refuses a fee outside 0 to 500 rather than clamping it", () => {
  assert.equal(feeOf(10_000n, 250n), 250n);
  assert.equal(feeOf(39_999n, 250n), 999n);
  assert.equal(feeOf(31_764_800_000n, 250n), 794_120_000n);
  assert.equal(feeOf(31_764_800_000n, 0n), 0n);
  assert.equal(feeOf(31_764_800_000n, 500n), 1_588_240_000n);
  assert.equal(feeOf(19n, 500n), 0n);
  assert.equal(feeOf(20n, 500n), 1n);
  assert.throws(() => feeOf(10_000n, 501n), code("FEE_BPS_OUT_OF_RANGE"));
  assert.throws(() => feeOf(10_000n, -1n), code("FEE_BPS_OUT_OF_RANGE"));
  assert.throws(() => feeOf(-1n, 250n), code("FEE_BPS_OUT_OF_RANGE"));
});

test("HH2: the printed percentage and the first line are exact", () => {
  assert.equal(feePercent(250n), "2.5%");
  assert.equal(feePercent(500n), "5%");
  assert.equal(feePercent(1n), "0.01%");
  assert.equal(feePercent(125n), "1.25%");
  assert.equal(feePercent(0n), "0%");
  assert.equal(feeHeadline(0n), "MIGRATION FEE: 0 bps (0%)");
  assert.equal(feeHeadline(250n), "MIGRATION FEE: 250 bps (2.5%)");
  assert.equal(feeHeadline(500n), "MIGRATION FEE: 500 bps (5%)");
  assert.throws(() => feeHeadline(501n), code("FEE_BPS_OUT_OF_RANGE"));
  assert.equal(feeLine({ feeBps: 250n, feeWallet: WALLET }), `Migration fee: 2.5% (250 bps) to ${WALLET}`);
  assert.equal(feeLine({ feeBps: 0n, feeWallet: null }), "Migration fee: none (0 bps), so there is no step 7");
});

test("HH2: a paid fee needs a separate feeWallet; a zero fee (absent or 0) must state neither feeWallet nor feeTx, not even as null", () => {
  assert.deepEqual(feeTermsOf({ feeBps: 250, feeWallet: WALLET }), { feeBps: 250n, feeWallet: WALLET, feeTx: null });
  assert.deepEqual(feeTermsOf({ feeBps: 500, feeWallet: WALLET, feeTx: `0x${"AB".repeat(32)}` }), { feeBps: 500n, feeWallet: WALLET, feeTx: `0x${"ab".repeat(32)}` });
  assert.deepEqual(feeTermsOf({ feeBps: 0 }), { feeBps: 0n, feeWallet: null, feeTx: null });
  assert.deepEqual(feeTermsOf({}), { feeBps: 0n, feeWallet: null, feeTx: null });
  assert.throws(() => feeTermsOf({ feeBps: 0, feeWallet: WALLET }), code("FEE_FIELDS_AT_ZERO"));
  assert.throws(() => feeTermsOf({ feeWallet: WALLET }), code("FEE_FIELDS_AT_ZERO"), "absent feeBps is 0, so a stale feeWallet is refused, not taken as a fee");
  assert.throws(() => feeTermsOf({ feeBps: 0, feeTx: `0x${"ab".repeat(32)}` }), code("FEE_FIELDS_AT_ZERO"));
  assert.throws(() => feeTermsOf({ feeBps: 0, feeWallet: null }), code("FEE_FIELDS_AT_ZERO"));
  assert.throws(() => feeTermsOf({ feeBps: 0, feeWallet: WALLET, feeTx: `0x${"ab".repeat(32)}` }), /FEE_FIELDS_AT_ZERO: .*feeWallet and feeTx/);
  assert.throws(() => feeTermsOf({ feeBps: 501, feeWallet: WALLET }), code("FEE_BPS_OUT_OF_RANGE"));
  assert.throws(() => feeTermsOf({ feeBps: 250 }), code("FEE_WALLET"));
  assert.throws(() => feeTermsOf({ feeBps: 250, feeWallet: null }), code("FEE_WALLET"));
  assert.throws(() => feeTermsOf({ feeBps: 250, feeWallet: "nope" }), code("FEE_WALLET"));
  assert.throws(() => feeTermsOf({ feeBps: 250, feeWallet: WALLET, feeTx: "0x12" }), code("FEE_WALLET"));
  for (const bad of [a(0), getAddress("0x000000000000000000000000000000000000dEaD"), USDC]) assert.throws(() => feeTermsOf({ feeBps: 250, feeWallet: bad }), code("FEE_WALLET"), bad);
  assert.throws(() => feeTermsOf({ feeBps: 250, feeWallet: SAFE }, [["the Safe", SAFE]]), /FEE_WALLET: feeWallet is the Safe/);
  assert.doesNotThrow(() => feeTermsOf({ feeBps: 250, feeWallet: WALLET }, [["the Safe", SAFE], ["the payout wallet", null]]));
});

test("HH2: step 7 exists only when the fee is above 0", () => {
  assert.throws(() => requirePaidFee({ feeBps: 0n, feeWallet: null }), code("FEE_IS_ZERO"));
  assert.throws(() => requirePaidFee({ feeBps: 0n, feeWallet: null }), /step 7 does not exist/);
  assert.equal(requirePaidFee({ feeBps: 250n, feeWallet: WALLET }).feeWallet, WALLET);
});

test("HH2 anti-stale: --fee-bps is required and must equal the plan's, naming both", () => {
  for (const b of [0n, 250n, 500n]) assert.equal(checkFeeBpsFlag(b, b.toString()), b);
  assert.throws(() => checkFeeBpsFlag(0n, undefined), code("FEE_BPS_REQUIRED"));
  assert.throws(() => checkFeeBpsFlag(250n, " "), code("FEE_BPS_REQUIRED"));
  assert.throws(() => checkFeeBpsFlag(500n, "250"), /FEE_BPS_MISMATCH: --fee-bps is 250 \(2\.5%\) and the plan's feeBps is 500 \(5%\)/);
  assert.throws(() => checkFeeBpsFlag(250n, "0"), code("FEE_BPS_MISMATCH"));
  assert.throws(() => checkFeeBpsFlag(0n, "250"), /FEE_BPS_MISMATCH: .*plan's feeBps is 0 \(0%, which is also what a plan without feeBps means\)/, "a stale plan that dropped feeBps can't bring a fee back, and a stale flag can't either");
  assert.throws(() => checkFeeBpsFlag(250n, "2.5"), code("FEE_BPS_OUT_OF_RANGE"));
  assert.throws(() => checkFeeBpsFlag(250n, "501"), code("FEE_BPS_OUT_OF_RANGE"));
});

test("HH2: a zero fee refuses any USDC Transfer out of the Safe from the sale's transaction until the launch's, and nothing else", () => {
  const word = (x: Address) => `0x${x.slice(2).toLowerCase().padStart(64, "0")}` as Hex;
  const T = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef" as Hex;
  const log = (blockNumber: bigint, transactionIndex: number, o: Partial<UsdcOutLog> = {}): UsdcOutLog => ({ address: USDC, topics: [T, word(SAFE), word(a(0xbad))], data: `0x${(1n).toString(16).padStart(64, "0")}`, blockNumber, transactionIndex, transactionHash: `0x${"11".repeat(32)}`, ...o });
  const i = { safe: SAFE, usdc: USDC, from: { blockNumber: 10n, transactionIndex: 3 }, until: { blockNumber: 20n, transactionIndex: 1 } };
  assert.doesNotThrow(() => checkNoUsdcOut([], i));
  // Before the sale (the Safe's own 30 USDC moved out, R9-17), and the launch's own pull, are outside the window.
  assert.doesNotThrow(() => checkNoUsdcOut([log(10n, 2), log(9n, 7), log(20n, 1), log(21n, 0)], i));
  // Inside: in the sale's own transaction, between, and just before the launch. One raw unit is enough.
  for (const l of [log(10n, 3), log(10n, 4), log(15n, 0), log(20n, 0)]) assert.throws(() => checkNoUsdcOut([l], i), code("FEE_WAIVED_USDC_OUT"), `${l.blockNumber}:${l.transactionIndex}`);
  // Another token's Transfer, a Transfer into the Safe, and another event aren't USDC leaving the Safe.
  assert.doesNotThrow(() => checkNoUsdcOut([log(15n, 0, { address: a(0x999) }), log(15n, 0, { topics: [T, word(a(0xbad)), word(SAFE)] }), log(15n, 0, { topics: [`0x${"22".repeat(32)}`, word(SAFE), word(a(0xbad))] })], i));
  assert.throws(() => checkNoUsdcOut([log(15n, 0, { address: getAddress(USDC.toLowerCase()) })], i), code("FEE_WAIVED_USDC_OUT"));
});

test("tools audit round 1, M-1: a waived fee's known USDC transfers out can be stated, each exactly; anything unstated, or stated but absent, is refused", () => {
  const word = (x: Address) => `0x${x.slice(2).toLowerCase().padStart(64, "0")}` as Hex;
  const T = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef" as Hex;
  const H1 = `0x${"11".repeat(32)}` as Hex;
  const H2 = `0x${"22".repeat(32)}` as Hex;
  const out = (h: Hex, amount: bigint): UsdcOutLog => ({ address: USDC, topics: [T, word(SAFE), word(a(0xbad))], data: `0x${amount.toString(16).padStart(64, "0")}`, blockNumber: 15n, transactionIndex: 0, transactionHash: h });
  const i = { safe: SAFE, usdc: USDC, from: { blockNumber: 10n, transactionIndex: 0 }, until: { blockNumber: 20n, transactionIndex: 0 } };
  assert.equal(checkNoUsdcOut([out(H1, 30n)], { ...i, stated: [{ transactionHash: H1, amount: 30n }] }).length, 1);
  assert.throws(() => checkNoUsdcOut([out(H1, 30n)], { ...i, stated: [{ transactionHash: H1, amount: 29n }] }), code("FEE_WAIVED_USDC_OUT"), "the wrong amount");
  assert.throws(() => checkNoUsdcOut([out(H1, 30n), out(H2, 1n)], { ...i, stated: [{ transactionHash: H1, amount: 30n }] }), code("FEE_WAIVED_USDC_OUT"), "one of two unstated");
  assert.throws(() => checkNoUsdcOut([], { ...i, stated: [{ transactionHash: H1, amount: 30n }] }), /states 30 raw .* and no such USDC transfer/, "stated but absent");
  assert.throws(() => checkNoUsdcOut([out(H1, 1n)], i), /send it back/, "the refusal says what to do, and not to relabel the fee (L-4)");
  assert.doesNotMatch(String((() => { try { checkNoUsdcOut([out(H1, 1n)], i); } catch (e) { return (e as Error).message; } })()), /If a fee was really paid/);
  assert.deepEqual(parseUsdcOutAck(`${H1.toUpperCase().replace("0X", "0x")}:30`), { transactionHash: H1, amount: 30n });
  for (const bad of ["30", `${H1}:`, `${H1}:-1`, `${H1}:01`, `0x12:30`]) assert.throws(() => parseUsdcOutAck(bad), code("FEE_WAIVED_USDC_OUT"), bad);
});

test("HH2: launchSpendOf is the sale less exactly feeOf", () => {
  assert.equal(launchSpendOf(1_000_000_000n, 0n), 1_000_000_000n);
  assert.equal(launchSpendOf(1_000_000_000n, 250n), 975_000_000n);
  assert.equal(launchSpendOf(39_999n, 250n), 39_000n);
  assert.equal(launchSpendOf(1_000_000_000n, 500n), 950_000_000n);
});

test("tools audit round 3, M-1: a zero-value Transfer from the Safe isn't an outflow, so nobody can block a waived migration with them; every real one is listed", () => {
  const word = (x: Address) => `0x${x.slice(2).toLowerCase().padStart(64, "0")}` as Hex;
  const T = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef" as Hex;
  const log = (n: number, amount: bigint): UsdcOutLog => ({ address: USDC, topics: [T, word(SAFE), word(a(0xbad))], data: `0x${amount.toString(16).padStart(64, "0")}`, blockNumber: 15n, transactionIndex: n, transactionHash: `0x${n.toString(16).padStart(64, "0")}` as Hex });
  const i = { safe: SAFE, usdc: USDC, from: { blockNumber: 10n, transactionIndex: 0 }, until: { blockNumber: 20n, transactionIndex: 0 } };
  assert.doesNotThrow(() => checkNoUsdcOut(Array.from({ length: 5_000 }, (_, n) => log(n, 0n)), i));
  const five = Array.from({ length: 5 }, (_, n) => log(n + 1, 7n));
  assert.throws(() => checkNoUsdcOut(five, i), (e: unknown) => e instanceof FeeRefused && five.every((l) => e.message.includes(`--ack-usdc-out ${l.transactionHash}:7`)));
});
