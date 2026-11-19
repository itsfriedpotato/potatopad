/**
 * HH1 (M, 2026-11-19; PRD v2.1): the migration fee is configurable per migration. The contract has no fee and does not change: the
 * fee is the Safe's own USDC transfer at runbook step 7. This is the one place every tool, and the page, reads it from.
 *
 * - Each plan file carries a required `feeBps`: a whole JSON number from 0 to MAX_FEE_BPS (500, 5%). There is no default.
 *   Missing is FEE_NOT_STATED, above 500 FEE_ABOVE_CAP, negative or not a whole number FEE_INVALID.
 * - feeBps > 0: `feeWallet` is required (as before HH1). feeBps 0: the fee is waived, there is no step 7, and a plan that states
 *   `feeWallet` or `feeTx` at all is FEE_WAIVED_BUT_STATED, so nobody can mix a waived fee up with a paid one.
 * - Tools without a plan file take a required --fee-bps with the same checks (feeBpsFromText).
 *
 * Browser-safe: viem only, no node modules (migrate-web imports it for VITE_FEE_BPS).
 */
import { getAddress, isAddress, type Address, type Hex } from "viem";

/** 5%: the cap. Nothing in a plan file or a flag can go past it. */
export const MAX_FEE_BPS = 500n;
const BPS_DENOMINATOR = 10_000n;

export type FeeCode = "FEE_NOT_STATED" | "FEE_ABOVE_CAP" | "FEE_INVALID" | "FEE_WAIVED_BUT_STATED" | "FEE_WAIVED" | "FEE_WALLET" | "FEE_WAIVED_USDC_OUT" | "FEE_NOT_ANNOUNCED" | "FEE_CHANGED";

export class FeeRefused extends Error {
  constructor(
    readonly code: FeeCode,
    detail: string,
  ) {
    super(`${code}: ${detail}`);
  }
}

const ZERO_ADDRESS = getAddress("0x0000000000000000000000000000000000000000");
const DEAD_ADDRESS = getAddress("0x000000000000000000000000000000000000dEaD");
const ARC_USDC = getAddress("0x3600000000000000000000000000000000000000");

function inRange(bps: bigint, where: string): bigint {
  if (bps < 0n) throw new FeeRefused("FEE_INVALID", `${where} is ${bps}: it must be a whole number of basis points from 0 to ${MAX_FEE_BPS}`);
  if (bps > MAX_FEE_BPS) throw new FeeRefused("FEE_ABOVE_CAP", `${where} is ${bps} bps, above the cap of ${MAX_FEE_BPS} (5%, HH1)`);
  return bps;
}

/** A plan file's `feeBps`, as JSON.parse gave it: a whole JSON number from 0 to 500. A string, a fraction, -0 or a negative is FEE_INVALID. */
export function feeBpsFromJson(v: unknown, where = "feeBps"): bigint {
  if (v === undefined || v === null) throw new FeeRefused("FEE_NOT_STATED", `${where} is required: the fee in basis points, a whole number from 0 (waived) to ${MAX_FEE_BPS} (5%). There is no default (HH1)`);
  if (typeof v !== "number" || !Number.isSafeInteger(v) || Object.is(v, -0)) {
    if (typeof v === "number" && Number.isInteger(v) && v > Number(MAX_FEE_BPS)) throw new FeeRefused("FEE_ABOVE_CAP", `${where} is ${v} bps, above the cap of ${MAX_FEE_BPS} (5%, HH1)`);
    throw new FeeRefused("FEE_INVALID", `${where} is ${JSON.stringify(v)}: it must be a whole JSON number of basis points from 0 to ${MAX_FEE_BPS}, like 250 for 2.5%, not a string or a fraction`);
  }
  return inRange(BigInt(v), where);
}

/** A flag's or a build setting's text: digits only, no sign, no leading zero, from 0 to 500. Empty or absent is FEE_NOT_STATED. */
export function feeBpsFromText(text: string | undefined, where = "--fee-bps"): bigint {
  const t = text?.trim();
  if (t === undefined || t === "") throw new FeeRefused("FEE_NOT_STATED", `${where} is required: the fee in basis points, a whole number from 0 (waived) to ${MAX_FEE_BPS} (5%). There is no default (HH1)`);
  if (/^-\d+$/.test(t)) throw new FeeRefused("FEE_INVALID", `${where} is ${t}: it can't be negative`);
  if (!/^(0|[1-9]\d*)$/.test(t)) throw new FeeRefused("FEE_INVALID", `${where} is ${JSON.stringify(t)}: it must be a whole number of basis points, digits only, from 0 to ${MAX_FEE_BPS}, like 250 for 2.5%`);
  return inRange(BigInt(t), where);
}

/** The fee on the sale's measured proceeds, rounded down: the remainder stays with the dev buy, so the rounding is the depositors'. */
export function feeOf(proceeds: bigint, feeBps: bigint): bigint {
  inRange(feeBps, "feeBps");
  if (proceeds < 0n) throw new FeeRefused("FEE_INVALID", `the proceeds are ${proceeds}, below 0`);
  return (proceeds * feeBps) / BPS_DENOMINATOR;
}

/** "2.5%", "0.01%", "5%": basis points as a percentage, exactly. */
export function feePercent(feeBps: bigint): string {
  const whole = feeBps / 100n;
  const frac = (feeBps % 100n).toString().padStart(2, "0").replace(/0+$/, "");
  return `${whole}${frac === "" ? "" : `.${frac}`}%`;
}

export interface FeeTerms {
  feeBps: bigint;
  /** Null exactly when the fee is waived. */
  feeWallet: Address | null;
  /** Step 7's execution. Null when the fee is waived, or until step 7 has run. */
  feeTx: Hex | null;
}

/**
 * The plan's fee terms. `o` is the parsed plan object. A waived fee (0) must not state `feeWallet` or `feeTx` at all, not even as
 * null; a paid one needs `feeWallet`, an address that isn't zero, the burn address or USDC. `others` are the plan's or the command
 * line's other roles (the Safe, the migration, the Portal, the payout wallet), none of which may be the fee wallet (Y2).
 */
export function feeTermsOf(o: Record<string, unknown>, others: ReadonlyArray<readonly [string, Address | null | undefined]> = []): FeeTerms {
  const feeBps = feeBpsFromJson(o.feeBps);
  if (feeBps === 0n) {
    const stated = (["feeWallet", "feeTx"] as const).filter((k) => k in o);
    if (stated.length > 0) throw new FeeRefused("FEE_WAIVED_BUT_STATED", `feeBps is 0, so the fee is waived and there is no step 7, but the plan states ${stated.join(" and ")}. Remove ${stated.length === 1 ? "it" : "them"}, or state the fee that is really charged (HH1)`);
    return { feeBps, feeWallet: null, feeTx: null };
  }
  const w = o.feeWallet;
  if (w === undefined || w === null) throw new FeeRefused("FEE_WALLET", `feeWallet is required: feeBps is ${feeBps} (${feePercent(feeBps)}), and the fee must go to the wallet O3 names (BB2)`);
  if (typeof w !== "string" || !isAddress(w, { strict: true })) throw new FeeRefused("FEE_WALLET", "feeWallet must be an address, with a valid checksum if it's mixed case");
  const feeWallet = getAddress(w);
  const not: ReadonlyArray<readonly [string, Address | null | undefined]> = [["the zero address", ZERO_ADDRESS], ["the burn address", DEAD_ADDRESS], ["USDC", ARC_USDC], ...others];
  for (const [what, a] of not) if (a !== null && a !== undefined && getAddress(a) === feeWallet) throw new FeeRefused("FEE_WALLET", `feeWallet is ${what}. Y2 says a separate fee wallet`);
  const t = o.feeTx;
  let feeTx: Hex | null = null;
  if (t !== undefined && t !== null) {
    if (typeof t !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(t)) throw new FeeRefused("FEE_WALLET", "feeTx must be step 7's transaction hash");
    feeTx = t.toLowerCase() as Hex;
  }
  return { feeBps, feeWallet, feeTx };
}

/** The line every signing tool prints on its own. */
export function feeLine(f: Pick<FeeTerms, "feeBps" | "feeWallet">): string {
  if (f.feeBps === 0n) return "Fee: WAIVED (0 bps)";
  return `Fee: ${feePercent(f.feeBps)} (${f.feeBps} bps) to ${f.feeWallet}`;
}

/** Step 7 exists only for a paid fee. */
export function requirePaidFee<T extends Pick<FeeTerms, "feeBps" | "feeWallet">>(f: T): T & { feeWallet: Address } {
  if (f.feeBps === 0n || f.feeWallet === null) throw new FeeRefused("FEE_WAIVED", "the plan's feeBps is 0: the fee is waived for this migration, so there is no step 7 and no fee transfer to build or sign. Go to step 8: all of the sale's proceeds go into the launch");
  return f as T & { feeWallet: Address };
}

export interface UsdcOutLog {
  address: Address;
  topics: readonly Hex[];
  data: Hex;
  blockNumber: bigint;
  transactionIndex: number;
  transactionHash: Hex;
}

const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
type Position = { blockNumber: bigint; transactionIndex: number };
const before = (a: Position, b: Position) => a.blockNumber < b.blockNumber || (a.blockNumber === b.blockNumber && a.transactionIndex < b.transactionIndex);

/** One USDC transfer out of the Safe, stated by hand with --ack-usdc-out <transaction hash>:<raw amount>. */
export interface StatedOut {
  transactionHash: Hex;
  amount: bigint;
}

export function parseUsdcOutAck(text: string): StatedOut {
  const m = /^(0x[0-9a-fA-F]{64}):(0|[1-9]\d*)$/.exec(text.trim());
  if (!m) throw new FeeRefused("FEE_WAIVED_USDC_OUT", `--ack-usdc-out ${JSON.stringify(text)} must be <transaction hash>:<raw USDC>, one per transfer`);
  return { transactionHash: m[1].toLowerCase() as Hex, amount: BigInt(m[2]) };
}

/**
 * HH1, a waived fee: no USDC Transfer may leave the Safe from the sale's own transaction (inclusive) until the launch (exclusive), so
 * every raw unit the sale paid is still there for the launch. Any one, of any size and to anyone, is FEE_WAIVED_USDC_OUT.
 * Tools audit round 1, M-1: a transfer the signers know about can be stated, each exactly (its transaction and amount, every one of
 * them, nothing stated that didn't happen), so the migration isn't stuck for good. A statement never lets the launch take less than
 * the sale paid: checkWaivedSpend refuses that, with no flag, so a fee paid under a waived plan can't be stated away; the money has to be back.
 */
export function checkNoUsdcOut(logs: readonly UsdcOutLog[], i: { safe: Address; usdc: Address; from: Position; until: Position; stated?: readonly StatedOut[] }): UsdcOutLog[] {
  const word = `0x${i.safe.slice(2).toLowerCase().padStart(64, "0")}`;
  // Tools audit round 3, M-1 (unreviewed: after the last round): a zero-value Transfer moves no USDC, and anyone can log one against the Safe
  // (transferFrom of 0 needs no allowance on a FiatToken), so it is not an outflow and can't be used to block a waived migration.
  const out = logs.filter((l) => getAddress(l.address) === getAddress(i.usdc) && l.topics[0]?.toLowerCase() === TRANSFER_TOPIC && l.topics[1]?.toLowerCase() === word && BigInt(l.data) !== 0n && !before(l, i.from) && before(l, i.until));
  const stated = [...(i.stated ?? [])];
  const unstated: UsdcOutLog[] = [];
  for (const l of out) {
    const k = stated.findIndex((s) => s.transactionHash === l.transactionHash.toLowerCase() && s.amount === BigInt(l.data));
    if (k === -1) unstated.push(l);
    else stated.splice(k, 1);
  }
  if (stated.length > 0) throw new FeeRefused("FEE_WAIVED_USDC_OUT", `--ack-usdc-out states ${stated.map((s) => `${s.amount} raw in ${s.transactionHash}`).join("; ")}, and no such USDC transfer left the Safe between the sale and the launch. State only what happened, exactly`);
  if (unstated.length === 0) return out;
  // Round 3, M-1: every unstated transfer is listed, with the exact statement each needs, not the first three.
  const shown = unstated.map((l) => `${BigInt(l.data)} raw to ${getAddress(`0x${l.topics[2]!.slice(26)}`)} in ${l.transactionHash} (--ack-usdc-out ${l.transactionHash}:${BigInt(l.data)})`).join("; ");
  throw new FeeRefused("FEE_WAIVED_USDC_OUT", `the fee is waived (feeBps 0), so all of the sale's USDC goes into the launch, but ${unstated.length} USDC transfer${unstated.length === 1 ? "" : "s"} left the Safe between the sale and the launch: ${shown}. Find out why before anything is signed. The fee announced at step 3 can't change. If the signers sent it and know why, the Safe must hold the whole sale again (send it back), and each transfer is stated exactly with --ack-usdc-out <transaction hash>:<raw>`);
}

/** HH1 with a waived fee (tools audit round 1, M-1 and L-1): the launch spends at least every raw unit the sale paid. No dust, no flag. */
export function checkWaivedSpend(spent: bigint, proceeds: bigint): void {
  if (spent < proceeds) throw new FeeRefused("FEE_WAIVED_USDC_OUT", `the fee is waived (feeBps 0), so the launch must take all ${proceeds} raw USDC the sale paid, and it takes ${spent}: ${proceeds - spent} short. Some of the sale's money has left the Safe. Nothing states this away: the Safe must hold it again`);
}

/**
 * Tools audit round 1, M-2: the fee is set before openDeposits and announced at step 4 (HH1), and a plan edited later must not change
 * it. Every signing tool after step 3 takes --announced-fee-bps, the figure holders were told, typed from the announcement and not
 * from plan.json, and refuses a plan whose feeBps differs.
 */
export function checkAnnouncedFee(planBps: bigint, text: string | undefined): bigint {
  if (text === undefined || text.trim() === "") throw new FeeRefused("FEE_NOT_ANNOUNCED", `--announced-fee-bps is required: the fee holders were told at step 4, in basis points, from the announcement (not from plan.json). open-check printed it at step 3. The plan says ${planBps}`);
  const announced = feeBpsFromText(text, "--announced-fee-bps");
  if (announced !== planBps) throw new FeeRefused("FEE_CHANGED", `the plan's feeBps is ${planBps} (${planBps === 0n ? "waived" : feePercent(planBps)}), and holders were told ${announced} (${announced === 0n ? "waived" : feePercent(announced)}). The fee is locked from openDeposits (HH1): fix the plan, not the announcement`);
  return announced;
}
