/**
 * HH2 (M, 2026-11-20; PRD v2.1, superseding HH1 and Review 10's R10-01): the migration fee is configurable and the baseline is 0.
 * KAIRO launches at 0. The contract has no fee and does not change: the fee is the Safe's own USDC transfer at runbook step 7,
 * which exists only when the fee is above 0. This module is the only place the fee rules live: every tool, the page and the e2e
 * kit import it, and a test (fee-literals.test.ts) fails on a hard-coded fee rate anywhere else.
 *
 * - A plan's `feeBps` is a whole JSON number from 0 to MAX_FEE_BPS (500, 5%). Absent means DEFAULT_FEE_BPS (0). Anything else is
 *   FEE_BPS_OUT_OF_RANGE.
 * - feeBps > 0: `feeWallet` is required. feeBps 0: there is no step 7, and a plan that states `feeWallet` or `feeTx` at all is
 *   FEE_FIELDS_AT_ZERO, so nobody can mix a zero fee up with a paid one.
 * - Anti-stale (Andrew's intent, kept by HH2): every tool that spends or checks the Safe's USDC also takes --fee-bps <n> typed on
 *   the command line, and refuses FEE_BPS_MISMATCH, naming both, when it isn't the plan's. A plan edited after the announcement
 *   can't silently bring a fee back.
 * - Every one of those tools prints feeHeadline() as the first line of its output.
 *
 * Browser-safe: viem only, no node modules (migrate-web imports it for VITE_FEE_BPS).
 */
import { getAddress, isAddress, type Address, type Hex } from "viem";

/** HH2: the baseline. A plan without feeBps, and a page built without VITE_FEE_BPS, take this. */
export const DEFAULT_FEE_BPS = 0n;
/** A configured fee for the e2e kit, the demo and the proofs to exercise step 7 with (2.5%). Never a default: nothing reads it unless told to. */
export const EXAMPLE_PAID_FEE_BPS = 250n;
/** 5%: the cap. Nothing in a plan file or a flag can go past it. */
export const MAX_FEE_BPS = 500n;
const BPS_DENOMINATOR = 10_000n;

export type FeeCode = "FEE_BPS_OUT_OF_RANGE" | "FEE_BPS_REQUIRED" | "FEE_BPS_MISMATCH" | "FEE_FIELDS_AT_ZERO" | "FEE_IS_ZERO" | "FEE_WALLET" | "FEE_WAIVED_USDC_OUT";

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

const outOfRange = (where: string, shown: string) => new FeeRefused("FEE_BPS_OUT_OF_RANGE", `${where} is ${shown}: it must be a whole number of basis points from 0 to ${MAX_FEE_BPS} (5%), like 0 for no fee`);

function inRange(bps: bigint, where: string): bigint {
  if (bps < 0n || bps > MAX_FEE_BPS) throw outOfRange(where, `${bps}`);
  return bps;
}

/** HH2: true exactly when no fee is taken, so there is no step 7. */
export function isFeeWaived(feeBps: bigint): boolean {
  return inRange(feeBps, "feeBps") === 0n;
}

/** A plan file's `feeBps`, as JSON.parse gave it. Absent (or null) is DEFAULT_FEE_BPS; a string, a fraction, -0 or out of range is FEE_BPS_OUT_OF_RANGE. */
export function feeBpsFromJson(v: unknown, where = "feeBps"): bigint {
  if (v === undefined || v === null) return DEFAULT_FEE_BPS;
  if (typeof v !== "number" || !Number.isSafeInteger(v) || Object.is(v, -0)) throw outOfRange(where, JSON.stringify(v) ?? String(v));
  return inRange(BigInt(v), where);
}

/** Digits only, no sign, no leading zero, from 0 to 500. */
function parseBpsText(t: string, where: string): bigint {
  if (!/^(0|[1-9]\d*)$/.test(t)) throw outOfRange(where, JSON.stringify(t));
  return inRange(BigInt(t), where);
}

/** --fee-bps: required, typed by the signer. Absent or empty is FEE_BPS_REQUIRED. */
export function feeBpsFromText(text: string | undefined, where = "--fee-bps"): bigint {
  const t = text?.trim();
  if (t === undefined || t === "") throw new FeeRefused("FEE_BPS_REQUIRED", `${where} is required: the migration fee in basis points, a whole number from 0 (no fee; KAIRO is 0) to ${MAX_FEE_BPS}, typed from the announcement, not copied from plan.json`);
  return parseBpsText(t, where);
}

/** VITE_FEE_BPS and other build settings: absent or empty is DEFAULT_FEE_BPS (0). */
export function feeBpsFromSetting(text: string | undefined, where: string): bigint {
  const t = text?.trim();
  if (t === undefined || t === "") return DEFAULT_FEE_BPS;
  return parseBpsText(t, where);
}

/** The fee on the sale's measured proceeds, rounded down: the remainder stays with the dev buy, so the rounding is the depositors'. */
export function feeOf(proceeds: bigint, feeBps: bigint): bigint {
  inRange(feeBps, "feeBps");
  if (proceeds < 0n) throw new FeeRefused("FEE_BPS_OUT_OF_RANGE", `the proceeds are ${proceeds}, below 0`);
  return (proceeds * feeBps) / BPS_DENOMINATOR;
}

/** HH2: what the launch spends from the sale's proceeds: all of it less the fee. Every tool, the page's kit and the rehearsal use this. */
export function launchSpendOf(proceeds: bigint, feeBps: bigint): bigint {
  return proceeds - feeOf(proceeds, feeBps);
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
 * The plan's fee terms. `o` is the parsed plan object. A zero fee (absent, or 0) must not state `feeWallet` or `feeTx` at all, not even as
 * null; a paid one needs `feeWallet`, an address that isn't zero, the burn address or USDC. `others` are the plan's or the command
 * line's other roles (the Safe, the migration, the Portal, the payout wallet), none of which may be the fee wallet (Y2).
 */
export function feeTermsOf(o: Record<string, unknown>, others: ReadonlyArray<readonly [string, Address | null | undefined]> = []): FeeTerms {
  const feeBps = feeBpsFromJson(o.feeBps);
  if (feeBps === 0n) {
    const stated = (["feeWallet", "feeTx"] as const).filter((k) => k in o);
    if (stated.length > 0) throw new FeeRefused("FEE_FIELDS_AT_ZERO", `feeBps is 0, so no fee is taken and there is no step 7, but the plan states ${stated.join(" and ")}. Remove ${stated.length === 1 ? "it" : "them"}, or state the fee that is really charged (HH2)`);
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

/** HH2: the first line of every tool that spends or checks the Safe's USDC. */
export function feeHeadline(feeBps: bigint): string {
  return `MIGRATION FEE: ${inRange(feeBps, "feeBps")} bps (${feePercent(feeBps)})`;
}

/** The fee in a sentence: where it goes, or that there is none. */
export function feeLine(f: Pick<FeeTerms, "feeBps" | "feeWallet">): string {
  if (f.feeBps === 0n) return "Migration fee: none (0 bps), so there is no step 7";
  return `Migration fee: ${feePercent(f.feeBps)} (${f.feeBps} bps) to ${f.feeWallet}`;
}

/** Step 7 exists only when the fee is above 0. */
export function requirePaidFee<T extends Pick<FeeTerms, "feeBps" | "feeWallet">>(f: T): T & { feeWallet: Address } {
  if (f.feeBps === 0n || f.feeWallet === null) throw new FeeRefused("FEE_IS_ZERO", "the plan's migration fee is 0 bps: no fee is taken, so runbook step 7 does not exist and there is no fee transfer to build or sign. Go to step 8: all of the sale's USDC goes into the launch");
  return f as T & { feeWallet: Address };
}

/**
 * HH2's anti-stale guard: the --fee-bps the signer typed must be the plan's feeBps. Missing is FEE_BPS_REQUIRED; a different value is
 * FEE_BPS_MISMATCH, naming both.
 */
export function checkFeeBpsFlag(planBps: bigint, text: string | undefined): bigint {
  const typed = feeBpsFromText(text);
  if (typed !== planBps) throw new FeeRefused("FEE_BPS_MISMATCH", `--fee-bps is ${typed} (${feePercent(typed)}) and the plan's feeBps is ${planBps} (${feePercent(planBps)}${planBps === DEFAULT_FEE_BPS ? ", which is also what a plan without feeBps means" : ""}). The fee is fixed before openDeposits and announced: fix the plan, not the flag`);
  return typed;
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
 * HH2 at a zero fee: no USDC Transfer may leave the Safe from the sale's own transaction (inclusive) until the launch (exclusive), so
 * every raw unit the sale paid is still there for the launch. Any one, of any size and to anyone, is FEE_WAIVED_USDC_OUT.
 * Tools audit round 1, M-1: a transfer the signers know about can be stated, each exactly (its transaction and amount, every one of
 * them, nothing stated that didn't happen), so the migration isn't stuck for good. A statement never lets the launch take less than
 * the sale paid: check-launch's USDC_NOT_FROM_SALE refuses that with no flag at every fee, so a fee paid under a zero-fee plan can't be stated away.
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
  throw new FeeRefused("FEE_WAIVED_USDC_OUT", `the migration fee is 0, so all of the sale's USDC goes into the launch, but ${unstated.length} USDC transfer${unstated.length === 1 ? "" : "s"} left the Safe between the sale and the launch: ${shown}. Find out why before anything is signed. The fee announced at step 4 can't change. If the signers sent it and know why, the Safe must hold the whole sale again (send it back), and each transfer is stated exactly with --ack-usdc-out <transaction hash>:<raw>`);
}
