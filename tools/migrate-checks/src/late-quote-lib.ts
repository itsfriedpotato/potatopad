/**
 * HH5 (PRD v2.2): what a late claim of one old-token amount pays at one block. There are no swaps any more: the payout is fixed when
 * depositNewToken runs, gross = floor(amount * rateWad / 1e18) leaves the late reserve, payout = floor(gross * (10,000 - latePenaltyBps)
 * / 10,000) goes to the claimer and the rest stays in the contract for the day-90 burn. Read-only. Shared by `late-quote` (the CLI) and
 * the holder page (`migrate-web`, PRD v1.9 DD5), which imports this file rather than a copy, so the page's number is this tool's to the
 * raw unit. The contract's own latePayoutOf is read too, and must agree.
 */
import { getAddress, parseAbi, type Address, type PublicClient } from "viem";
import { withRetry } from "./lib.js";
import { isHeadStale, MAX_HEAD_AGE_SECONDS } from "./head-age.js";
import { ARC_PINS, ARC_PORTAL, portalPinProblem } from "./migration-checks.js";
import { isPinnedMigration, notPinned } from "./migration-code.js";

export const LATE_MIGRATION_ABI = parseAbi([
  "function phase() view returns (uint8)",
  "function burnAt() view returns (uint256)",
  "function oldToken() view returns (address)",
  "function quoteToken() view returns (address)",
  "function sourcePool() view returns (address)",
  "function portal() view returns (address)",
  "function newToken() view returns (address)",
  "function latePenaltyBps() view returns (uint16)",
  "function rateWad() view returns (uint256)",
  "function lateReserve() view returns (uint256)",
  "function latePayoutOf(uint256 oldIn) view returns (uint256 gross, uint256 payout, uint256 penalty)",
  "function lateDepositAndClaim(uint256 amount, uint256 snapshotBalance, bytes32[] proof, (uint256 amount, bytes32[] proof)[] eligibility)",
]);
export const PHASE_CLAIMING = 3;
const WAD = 10n ** 18n;
const BPS = 10_000n;

export class LateQuoteRefused extends Error {}

export { MAX_HEAD_AGE_SECONDS }; // R10-09: the one rule, src/head-age.ts. Re-exported for the page (migrate-web/src/lib/late.ts).
/**
 * Tools audit round 2, L-4: on Arc a number for sending needs a fresh head, whatever --block says. --rehearsal output is marked NOT FOR
 * SENDING, and a local chain's is too. HH5 keeps the rule: the payout no longer moves with a pool, but the phase, the window and the
 * remaining reserve do, and a stale head would show a claim as open when it isn't.
 */
export function staleHeadProblem(a: { chainId: number; headAge: bigint; rehearsal: boolean }): string | null {
  if (a.chainId !== 5042 || a.rehearsal || !isHeadStale(a.headAge)) return null;
  return `the endpoint's head is ${a.headAge} seconds old, so these wouldn't be today's numbers`;
}

/** HH5's arithmetic, the contract's to the raw unit: the reserve draw, the payout and the penalty for `amount` old tokens. */
export function latePayout(amount: bigint, rateWad: bigint, latePenaltyBps: number): { gross: bigint; payout: bigint; penalty: bigint } {
  const gross = (amount * rateWad) / WAD;
  const payout = (gross * (BPS - BigInt(latePenaltyBps))) / BPS;
  return { gross, payout, penalty: gross - payout };
}

export interface LateClaimQuote {
  migration: Address;
  amount: bigint;
  blockNumber: bigint;
  rateWad: bigint;
  /** The late rate per old token, scaled by 1e18: 75% of rateWad at the pinned 2,500 bps. */
  lateRateWad: bigint;
  latePenaltyBps: number;
  gross: bigint;
  payout: bigint;
  penalty: bigint;
  /** The late reserve not yet drawn, at this block. */
  lateReserve: bigint;
  burnAt: bigint;
  oldToken: Address;
  newToken: Address;
  quoteToken: Address;
}

/**
 * The fixed payout. Refuses (LateQuoteRefused) runtime code that isn't the pin, a phase other than Claiming, on Arc a Portal or an
 * immutable that isn't the pinned one, a closed claim window, an amount that pays nothing (the contract's ZeroPayout), a draw above the
 * remaining reserve (LateReserveExhausted), and a contract whose latePayoutOf disagrees with this arithmetic.
 */
export async function quoteLateClaim(client: PublicClient, a: { chainId: number; migration: Address; amount: bigint; blockNumber: bigint }): Promise<LateClaimQuote> {
  const { chainId, migration, amount, blockNumber } = a;
  if (amount <= 0n) throw new LateQuoteRefused("the amount must be positive");
  const block = await withRetry(() => client.getBlock({ blockNumber }));
  if (!isPinnedMigration(await withRetry(() => client.getCode({ address: migration, blockNumber })))) throw new LateQuoteRefused(notPinned(migration));
  const m = <T>(functionName: string, args: readonly unknown[] = []) => withRetry(() => client.readContract({ address: migration, abi: LATE_MIGRATION_ABI, functionName: functionName as never, args: args as never, blockNumber }) as Promise<T>);
  const [phase, burnAt, oldToken, quoteToken, sourcePool, newToken, latePenaltyBps, rateWad, lateReserve] = await Promise.all([
    m<number>("phase"),
    m<bigint>("burnAt"),
    m<Address>("oldToken"),
    m<Address>("quoteToken"),
    m<Address>("sourcePool"),
    m<Address>("newToken"),
    m<number>("latePenaltyBps"),
    m<bigint>("rateWad"),
    m<bigint>("lateReserve"),
  ]);
  if (phase !== PHASE_CLAIMING) throw new LateQuoteRefused(`the migration is in phase ${phase}. Late claims need Claiming (${PHASE_CLAIMING})`);
  const pinProblem = chainId === 5042 ? portalPinProblem(await m<Address>("portal"), ARC_PORTAL) : null;
  if (pinProblem) throw new LateQuoteRefused(pinProblem);
  // Page audit round 1, M-1: the runtime pin masks immutables, so on Arc each one this number trusts is held to R-13's pins.
  if (chainId === 5042) {
    const wrong = [getAddress(oldToken) !== ARC_PINS.oldToken && `oldToken ${oldToken}`, getAddress(quoteToken) !== ARC_PINS.quoteToken && `quoteToken ${quoteToken}`, getAddress(sourcePool) !== ARC_PINS.sourcePool && `sourcePool ${sourcePool}`, latePenaltyBps !== ARC_PINS.latePenaltyBps && `latePenaltyBps ${latePenaltyBps}`].filter(Boolean);
    if (wrong.length > 0) throw new LateQuoteRefused(`MIGRATION_IMMUTABLES: not what R-13 pins on Arc: ${wrong.join(", ")}`);
  }
  if (block.timestamp >= burnAt) throw new LateQuoteRefused(`the claim window closed at ${burnAt}: burnAll burns what is left, and late claims are refused`);
  const p = latePayout(amount, rateWad, latePenaltyBps);
  const [cg, cp, cpen] = await m<readonly [bigint, bigint, bigint]>("latePayoutOf", [amount]);
  if (cg !== p.gross || cp !== p.payout || cpen !== p.penalty) throw new LateQuoteRefused(`the contract's latePayoutOf(${amount}) is ${cg}/${cp}/${cpen}, and this arithmetic says ${p.gross}/${p.payout}/${p.penalty}: this isn't the audited contract`);
  if (p.payout === 0n) throw new LateQuoteRefused("this amount pays nothing after the penalty, and the contract refuses a zero payout (ZeroPayout)");
  if (p.gross > lateReserve) throw new LateQuoteRefused(`LATE_RESERVE: this claim draws ${p.gross} from the late reserve, and ${lateReserve} is left (LateReserveExhausted)`);
  return { migration, amount, blockNumber, rateWad, lateRateWad: (rateWad * (BPS - BigInt(latePenaltyBps))) / BPS, latePenaltyBps, ...p, lateReserve, burnAt, oldToken: getAddress(oldToken), newToken: getAddress(newToken), quoteToken: getAddress(quoteToken) };
}
