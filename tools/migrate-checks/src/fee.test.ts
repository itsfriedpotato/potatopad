/**
 * HH1 (PRD v2.1): the shared fee module. feeBps 0, 250 and 500 pass; 501, missing, negative and non-integer are refused by name; a
 * waived plan that states feeWallet or feeTx is refused; a waived migration with any USDC transfer out of the Safe before the launch is refused.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { getAddress, type Address, type Hex } from "viem";
import { checkAnnouncedFee, checkNoUsdcOut, checkWaivedSpend, parseUsdcOutAck, FeeRefused, feeBpsFromJson, feeBpsFromText, feeLine, feeOf, feePercent, feeTermsOf, MAX_FEE_BPS, requirePaidFee, type UsdcOutLog } from "./fee.js";

const a = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const code = (c: string) => (e: unknown) => e instanceof FeeRefused && e.code === c;
const SAFE = a(0x200);
const WALLET = a(0x500);
const USDC = getAddress("0x3600000000000000000000000000000000000000");

test("HH1: the cap is 500 bps", () => {
  assert.equal(MAX_FEE_BPS, 500n);
});

test("HH1: feeBps from the plan: 0, 250 and 500 pass; missing, 501, negative and non-integer are refused by name", () => {
  for (const v of [0, 250, 500, 1, 499]) assert.equal(feeBpsFromJson(v), BigInt(v));
  assert.throws(() => feeBpsFromJson(undefined), code("FEE_NOT_STATED"));
  assert.throws(() => feeBpsFromJson(null), code("FEE_NOT_STATED"));
  for (const v of [501, 10_000, 1e21]) assert.throws(() => feeBpsFromJson(v), code("FEE_ABOVE_CAP"), String(v));
  for (const v of [-1, -250, -0, 2.5, 250.5, "250", "", true, [250], { bps: 250 }]) assert.throws(() => feeBpsFromJson(v), code("FEE_INVALID"), JSON.stringify(v));
});

test("HH1: --fee-bps text: digits only, 0 to 500, no default", () => {
  for (const t of ["0", "250", "500", " 250 "]) assert.equal(feeBpsFromText(t), BigInt(t.trim()));
  assert.throws(() => feeBpsFromText(undefined), code("FEE_NOT_STATED"));
  assert.throws(() => feeBpsFromText("  "), code("FEE_NOT_STATED"));
  assert.throws(() => feeBpsFromText("501"), code("FEE_ABOVE_CAP"));
  assert.throws(() => feeBpsFromText("99999999999999999999999"), code("FEE_ABOVE_CAP"));
  for (const t of ["-1", "-0", "2.5", "250bps", "0250", "+250", "0x10", "1e2"]) assert.throws(() => feeBpsFromText(t), code("FEE_INVALID"), t);
});

test("HH1: feeOf rounds down, and refuses a fee outside 0 to 500 rather than clamping it", () => {
  assert.equal(feeOf(10_000n, 250n), 250n);
  assert.equal(feeOf(39_999n, 250n), 999n);
  assert.equal(feeOf(31_764_800_000n, 250n), 794_120_000n);
  assert.equal(feeOf(31_764_800_000n, 0n), 0n);
  assert.equal(feeOf(31_764_800_000n, 500n), 1_588_240_000n);
  assert.equal(feeOf(19n, 500n), 0n);
  assert.equal(feeOf(20n, 500n), 1n);
  assert.throws(() => feeOf(10_000n, 501n), code("FEE_ABOVE_CAP"));
  assert.throws(() => feeOf(10_000n, -1n), code("FEE_INVALID"));
  assert.throws(() => feeOf(-1n, 250n), code("FEE_INVALID"));
});

test("HH1: the printed percentage is exact", () => {
  assert.equal(feePercent(250n), "2.5%");
  assert.equal(feePercent(500n), "5%");
  assert.equal(feePercent(1n), "0.01%");
  assert.equal(feePercent(125n), "1.25%");
  assert.equal(feePercent(0n), "0%");
  assert.equal(feeLine({ feeBps: 250n, feeWallet: WALLET }), `Fee: 2.5% (250 bps) to ${WALLET}`);
  assert.equal(feeLine({ feeBps: 500n, feeWallet: WALLET }), `Fee: 5% (500 bps) to ${WALLET}`);
  assert.equal(feeLine({ feeBps: 0n, feeWallet: null }), "Fee: WAIVED (0 bps)");
});

test("HH1: a paid fee needs a separate feeWallet; a waived one must state neither feeWallet nor feeTx, not even as null", () => {
  assert.deepEqual(feeTermsOf({ feeBps: 250, feeWallet: WALLET }), { feeBps: 250n, feeWallet: WALLET, feeTx: null });
  assert.deepEqual(feeTermsOf({ feeBps: 500, feeWallet: WALLET, feeTx: `0x${"AB".repeat(32)}` }), { feeBps: 500n, feeWallet: WALLET, feeTx: `0x${"ab".repeat(32)}` });
  assert.deepEqual(feeTermsOf({ feeBps: 0 }), { feeBps: 0n, feeWallet: null, feeTx: null });
  assert.throws(() => feeTermsOf({ feeBps: 0, feeWallet: WALLET }), code("FEE_WAIVED_BUT_STATED"));
  assert.throws(() => feeTermsOf({ feeBps: 0, feeTx: `0x${"ab".repeat(32)}` }), code("FEE_WAIVED_BUT_STATED"));
  assert.throws(() => feeTermsOf({ feeBps: 0, feeWallet: null }), code("FEE_WAIVED_BUT_STATED"));
  assert.throws(() => feeTermsOf({ feeBps: 0, feeWallet: WALLET, feeTx: `0x${"ab".repeat(32)}` }), /FEE_WAIVED_BUT_STATED: .*feeWallet and feeTx/);
  assert.throws(() => feeTermsOf({ feeWallet: WALLET }), code("FEE_NOT_STATED"));
  assert.throws(() => feeTermsOf({ feeBps: 501, feeWallet: WALLET }), code("FEE_ABOVE_CAP"));
  assert.throws(() => feeTermsOf({ feeBps: 250 }), code("FEE_WALLET"));
  assert.throws(() => feeTermsOf({ feeBps: 250, feeWallet: null }), code("FEE_WALLET"));
  assert.throws(() => feeTermsOf({ feeBps: 250, feeWallet: "nope" }), code("FEE_WALLET"));
  assert.throws(() => feeTermsOf({ feeBps: 250, feeWallet: WALLET, feeTx: "0x12" }), code("FEE_WALLET"));
  for (const bad of [a(0), getAddress("0x000000000000000000000000000000000000dEaD"), USDC]) assert.throws(() => feeTermsOf({ feeBps: 250, feeWallet: bad }), code("FEE_WALLET"), bad);
  assert.throws(() => feeTermsOf({ feeBps: 250, feeWallet: SAFE }, [["the Safe", SAFE]]), /FEE_WALLET: feeWallet is the Safe/);
  assert.doesNotThrow(() => feeTermsOf({ feeBps: 250, feeWallet: WALLET }, [["the Safe", SAFE], ["the payout wallet", null]]));
});

test("HH1: step 7 exists only for a paid fee", () => {
  assert.throws(() => requirePaidFee({ feeBps: 0n, feeWallet: null }), code("FEE_WAIVED"));
  assert.throws(() => requirePaidFee({ feeBps: 0n, feeWallet: null }), /there is no step 7/);
  assert.equal(requirePaidFee({ feeBps: 250n, feeWallet: WALLET }).feeWallet, WALLET);
});

test("HH1: a waived fee refuses any USDC Transfer out of the Safe from the sale's transaction until the launch's, and nothing else", () => {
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

test("tools audit round 1, M-1 and L-1: with the fee waived the launch spends at least every raw unit the sale paid", () => {
  assert.doesNotThrow(() => checkWaivedSpend(1_000n, 1_000n));
  assert.doesNotThrow(() => checkWaivedSpend(1_001n, 1_000n));
  assert.throws(() => checkWaivedSpend(999n, 1_000n), code("FEE_WAIVED_USDC_OUT"));
});

test("tools audit round 1, M-2: the announced fee is required after step 3 and must equal the plan's", () => {
  for (const b of [0n, 250n, 500n]) assert.equal(checkAnnouncedFee(b, b.toString()), b);
  assert.throws(() => checkAnnouncedFee(250n, undefined), code("FEE_NOT_ANNOUNCED"));
  assert.throws(() => checkAnnouncedFee(250n, " "), code("FEE_NOT_ANNOUNCED"));
  assert.throws(() => checkAnnouncedFee(500n, "250"), code("FEE_CHANGED"));
  assert.throws(() => checkAnnouncedFee(250n, "0"), code("FEE_CHANGED"));
  assert.throws(() => checkAnnouncedFee(0n, "250"), code("FEE_CHANGED"));
  assert.throws(() => checkAnnouncedFee(250n, "2.5"), code("FEE_INVALID"));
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
