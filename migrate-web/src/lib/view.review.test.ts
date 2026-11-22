/**
 * The review's cases for the resolver and the inputs around it: a refused snapshot file before anyone connects, a claim that would pay
 * nothing, files that can't be fetched during claims, the moment a read stops being fresh, and a check of the contract that could not
 * be made.
 */
import { describe, expect, test } from "vitest";
import type { Address } from "viem";
import { PHASE } from "./abi";
import { rate4 } from "./format";
import { nextVerdict, verdictKind } from "./late-state";
import type { MigrationState, WalletState } from "./reads";
import type { Eligibility, Verdict } from "./safety";
import { cantVerify, isFresh, resolveWalletView, rowButton, rowLine, staleAfterMs, type LateState, type SnapshotState, type ViewInput } from "./view";

const E18 = 10n ** 18n;
const k = (whole: bigint) => whole * E18;
const HOLDER = "0xDcAD33Fc4103C52e10c3c0258ee6f2550F5456F5" as Address;
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const NEW_TOKEN = "0xfbeEE6AF672c620DCafEa34B74ae5e81c245c1bD" as Address;
const S = k(421_112n);
const DAY = 86_400n;
const DEPOSIT_END = 1_800_000_000n;
const BURN_AT = DEPOSIT_END + 100n * DAY;

function migration(over: Partial<MigrationState> = {}): MigrationState {
  return {
    block: 100n, now: DEPOSIT_END - 10n * DAY, chainId: 5042, phase: PHASE.Open, owner: ZERO, portal: ZERO, oldToken: ZERO, quoteToken: ZERO, sourcePool: ZERO, newToken: ZERO,
    depositDuration: 14n * DAY, claimDuration: 90n * DAY, cancelGrace: 30n * DAY, latePenaltyBps: 2_500, merkleRoot: `0x${"12".repeat(32)}`, snapshotBlock: 1n, snapshotUri: "", depositEnd: DEPOSIT_END, claimStart: 0n, burnAt: 0n,
    rateWad: 0n, totalDeposited: 0n, withdrawnAmount: 0n, newTokenDeposited: 0n, outstanding: 0n, totalClaimed: 0n, totalRefunded: 0n, totalLateDeposited: 0n, totalLatePaid: 0n, totalPenaltyHeld: 0n, lateTotal: 0n,
    lateReserveInitial: 0n, lateReserve: 0n, eligibilityRoots: [], old: { symbol: "KAIRO", decimals: 18, rawSymbol: "KAIRO" }, fresh: null, ...over,
  };
}
const open = () => migration();
const migrating = () => migration({ phase: PHASE.Withdrawn, now: DEPOSIT_END + DAY });
const claims = (over: Partial<MigrationState> = {}) =>
  migration({ phase: PHASE.Claiming, now: BURN_AT - 80n * DAY, burnAt: BURN_AT, rateWad: (E18 * 11n) / 10n, newToken: NEW_TOKEN, fresh: { symbol: "NEWK", decimals: 18, rawSymbol: "NEWK" }, lateReserve: k(900_000_000n), eligibilityRoots: [{ root: `0x${"34".repeat(32)}`, checkpointBlock: 5n, lateTotal: 1n }], ...over });
const cancelled = () => migration({ phase: PHASE.Cancelled });
const ended = () => claims({ now: BURN_AT });

const wallet = (over: Partial<WalletState> = {}): WalletState => ({ address: HOLDER, oldBalance: 0n, oldAllowance: 0n, deposited: 0n, lateDeposited: 0n, entitlement: 0n, claimed: false, refunded: false, newBalance: 0n, ...over });
const eligible: Eligibility = { kind: "eligible", snapshotBalance: S, proof: [] };
const limit = (available: bigint): LateState => ({ kind: "ok", limit: S, available, capped: false, eligibility: [] });
const input = (over: Partial<ViewInput>): ViewInput => ({ verdict: "ok", m: open(), subject: { kind: "connected", address: HOLDER }, wrongNetwork: false, w: wallet(), snapshot: { kind: "ok" }, eligibility: eligible, late: { kind: "loading" }, fresh: true, session: {}, ...over });
const view = (over: Partial<ViewInput>) => resolveWalletView(input(over));
const refused: SnapshotState = { kind: "refused", reason: "the snapshot file's root isn't the migration's on-chain root" };
const nobody = { subject: { kind: "none" } as const, w: null, eligibility: null };

describe("a snapshot file that fails its check is said before anyone connects", () => {
  test("deposits, migrating, claims: the Stop card, no Connect button, no address field, never the file's reason", () => {
    for (const m of [open(), migrating(), claims()]) {
      const v = view({ ...nobody, m, snapshot: refused });
      expect(v).toMatchObject({ id: "STOP", label: { text: "Stop", tone: "stop" }, headline: "This page can't verify the migration contract", sentence: "Don't deposit or sign anything here.", button: null, figure: null, signs: [] });
      expect(v.show).toEqual({ newContract: false, addressCheck: false, txLink: null });
      expect(JSON.stringify(v)).not.toContain("root");
      // The badge and the start row follow: "Can't verify", and a row that invites nothing.
      expect(cantVerify(input({ ...nobody, m, snapshot: refused }))).toBe(true);
      expect(rowLine(v, { old: "KAIRO", fresh: null })).toBeNull();
    }
    expect(rowButton("deposits", true)).toEqual({ text: "View", primary: false });
    expect(rowButton("claims", true)).toEqual({ text: "View", primary: false });
    expect(rowButton("deposits", false)).toEqual({ text: "Deposit", primary: true });
  });
  test("with a good file, a file still loading or one that couldn't be fetched, the invitation is unchanged", () => {
    for (const snapshot of [{ kind: "ok" }, { kind: "loading" }, { kind: "error", text: "x" }] as SnapshotState[]) {
      expect(view({ ...nobody, snapshot }).id).toBe("B1");
      expect(view({ ...nobody, m: migrating(), snapshot }).id).toBe("C0");
      expect(view({ ...nobody, m: claims(), snapshot }).id).toBe("D10");
    }
  });
  test("cancelled and ended need no file: a refund and the end are still said", () => {
    expect(view({ ...nobody, m: cancelled(), snapshot: refused }).id).toBe("E0");
    expect(view({ ...nobody, m: ended(), snapshot: refused }).id).toBe("F1");
  });
  test("a depositor's Claim and Refund are untouched by a refused file", () => {
    expect(view({ m: claims(), w: wallet({ deposited: S, entitlement: 5n }), snapshot: refused, eligibility: null })).toMatchObject({ id: "D1", button: { kind: "send", action: "claim" } });
    expect(view({ m: cancelled(), w: wallet({ deposited: S }), snapshot: refused, eligibility: null })).toMatchObject({ id: "E1", button: { kind: "send", action: "refund" } });
  });
});

describe("a claim that would pay nothing is not offered", () => {
  test("a deposit whose amount times the rate floors to zero: no Claim button (the contract reverts NothingToClaim)", () => {
    const m = claims({ rateWad: 1n });
    const dust = wallet({ deposited: 5n, entitlement: 0n });
    expect(view({ m, w: dust, late: limit(0n) })).toMatchObject({ id: "D9", figure: null, signs: [] });
    expect(view({ m, w: dust }).button?.kind).not.toBe("send");
    // It no longer stands in the way of the claim for old tokens still held.
    const holding = view({ m: claims(), w: wallet({ deposited: 5n, entitlement: 0n, oldBalance: k(100n) }), late: limit(k(100n)) });
    expect(holding).toMatchObject({ button: { kind: "send", action: "lateClaim", amount: k(100n) } });
    // One raw unit is still a claim.
    expect(view({ m, w: wallet({ deposited: 5n, entitlement: 1n }) })).toMatchObject({ id: "D1", figure: { raw: 1n }, button: { kind: "send", action: "claim", amount: 1n } });
  });
});

describe("D15 when a file can't be fetched at all", () => {
  const m = claims();
  const w = wallet({ oldBalance: S });
  test("loading, no balance check yet, or old data: no red line; a failed fetch: one red line, still no figure and no button", () => {
    for (const late of [{ kind: "loading" }, { kind: "no-checkpoint" }] as LateState[]) expect(view({ m, w, late })).toMatchObject({ id: "D15", redLine: null });
    expect(view({ m, w, late: limit(S), fresh: false })).toMatchObject({ id: "D15", redLine: null });
    expect(view({ m, w, snapshot: { kind: "loading" }, eligibility: null })).toMatchObject({ id: "D15", redLine: null });
    expect(view({ m, w, late: { kind: "error" } })).toMatchObject({ id: "D15", redLine: "The balance check couldn't be loaded. The page tries again by itself.", figure: null, button: null, signs: [] });
    expect(view({ m, w, snapshot: { kind: "error", text: "The snapshot file couldn't be loaded: x" }, eligibility: null })).toMatchObject({ id: "D15", redLine: "The snapshot file couldn't be loaded: x", figure: null, button: null });
  });
});

describe("the moment a read stops being fresh", () => {
  test("staleAfterMs is the first millisecond at which the 60 second rule refuses", () => {
    const m = { chainId: 5042, now: 1_800_000_000n };
    const at = Number(m.now) * 1000 + 12_345;
    const ms = staleAfterMs(m.now, at);
    expect(ms).toBe(61_000 - 12_345);
    expect(isFresh(m, at + ms - 1)).toBe(true);
    expect(isFresh(m, at + ms)).toBe(false);
    expect(staleAfterMs(m.now, at + 120_000)).toBeLessThan(0);
  });
});

describe("a check of the contract that could not be made", () => {
  const OK: Verdict = { ok: true };
  const OWNER: Verdict = { ok: false, reason: "pending owner", ownerOnly: true };
  const HARD: Verdict = { ok: false, reason: "not the pinned build" };
  const BLIP: Verdict = { ok: false, reason: "couldn't be read", transient: true };
  test("it replaces nothing: before any answer the page is still checking, and a good, owner-only or refused verdict stands", () => {
    expect(nextVerdict(null, BLIP)).toBeNull();
    expect(verdictKind(nextVerdict(null, BLIP))).toBe("checking");
    expect(nextVerdict(OK, BLIP)).toBe(OK);
    expect(nextVerdict(OWNER, BLIP)).toBe(OWNER);
    expect(nextVerdict(HARD, BLIP)).toBe(HARD);
  });
  test("a check that did answer always replaces what was there, in every direction", () => {
    for (const prev of [null, OK, OWNER, HARD]) for (const next of [OK, OWNER, HARD]) expect(nextVerdict(prev, next)).toBe(next);
  });
});

test("the rate is rounded to the nearest, as the design prints it; a wallet's figure is not", () => {
  // The design's own figures: 482,709.47 for 421,112.09 is 1.14627, printed 1.1463.
  expect(rate4(1_146_270_000_000_000_000n, 18, 18)).toBe("1.1463");
  expect(rate4(1_146_249_999_999_999_999n, 18, 18)).toBe("1.1462");
  expect(rate4(1_146_250_000_000_000_000n, 18, 18)).toBe("1.1463");
  expect(rate4(999_950_000_000_000_000n, 18, 18)).toBe("1.0000");
});
