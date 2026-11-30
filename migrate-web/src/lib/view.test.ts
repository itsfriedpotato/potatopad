import { describe, expect, test } from "vitest";
import type { Address, Hex } from "viem";
import { holderPanel } from "../views/panel";
import { PHASE } from "./abi";
import type { LateLimit } from "./eligibility";
import { proofFreeAction } from "./gating";
import { latePayout } from "./late";
import type { MigrationState, WalletState } from "./reads";
import type { Eligibility } from "./safety";
import { burnView, cantVerify, claimedSum, isFresh, minimumOf, neverSendZero, resolveWalletView, rowButton, rowLine, STATE_IDS, stepLineOf, type LateState, type SnapshotState, type StateId, type ViewInput, type WalletView } from "./view";

/*
 * The design's own figures (page 52, "Data in the mock"). One differs by a cent: the mock prints D8 as 61,135.41, which is 61,135.408 rounded
 * up. The page rounds every figure down, so it never shows more than the chain will pay: 61,135.40.
 */
const E18 = 10n ** 18n;
const k = (whole: bigint, cents = 0n) => whole * E18 + cents * 10n ** 16n;
const HOLDER = "0xDcAD33Fc4103C52e10c3c0258ee6f2550F5456F5" as Address;
const MIGRATION_OLD = "0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA" as Address;
const NEW_TOKEN = "0xfbeEE6AF672c620DCafEa34B74ae5e81c245c1bD" as Address;
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const S = k(421_112n, 9n);
/** A rate that pays the design's 482,709.47 for the design's 421,112.09 (the mock prints it as 1.1463). */
const RATE = (k(482_709n, 47n) * E18) / S + 1n;
const DEPOSIT_END = BigInt(Date.UTC(2026, 11, 15, 19, 0) / 1000);
const BURN_AT = BigInt(Date.UTC(2027, 2, 17, 15, 0) / 1000);
const DAY = 86_400n;
const TX = `0x${"ab".repeat(32)}` as Hex;

function migration(over: Partial<MigrationState> = {}): MigrationState {
  return {
    block: 100n, now: DEPOSIT_END - 10n * DAY, chainId: 5042, phase: PHASE.Open, owner: ZERO, portal: ZERO, oldToken: MIGRATION_OLD, quoteToken: ZERO, sourcePool: ZERO, newToken: ZERO,
    depositDuration: 14n * DAY, claimDuration: 90n * DAY, cancelGrace: 30n * DAY, latePenaltyBps: 2_500, merkleRoot: `0x${"12".repeat(32)}`, snapshotBlock: 1n, snapshotUri: "", depositEnd: DEPOSIT_END, claimStart: 0n, burnAt: 0n,
    rateWad: 0n, totalDeposited: 0n, withdrawnAmount: 0n, newTokenDeposited: 0n, outstanding: 0n, totalClaimed: 0n, totalRefunded: 0n, totalLateDeposited: 0n, totalLatePaid: 0n, totalPenaltyHeld: 0n, lateTotal: 0n,
    lateReserveInitial: 0n, lateReserve: 0n, eligibilityRoots: [], old: { symbol: "KAIRO", decimals: 18, rawSymbol: "KAIRO" }, fresh: null, ...over,
  };
}
const open = (over: Partial<MigrationState> = {}) => migration(over);
const migrating = (over: Partial<MigrationState> = {}) => migration({ phase: PHASE.Withdrawn, now: DEPOSIT_END + DAY, ...over });
const claims = (over: Partial<MigrationState> = {}) =>
  migration({ phase: PHASE.Claiming, now: BURN_AT - 87n * DAY, burnAt: BURN_AT, rateWad: RATE, newToken: NEW_TOKEN, fresh: { symbol: "KAIRO", decimals: 18, rawSymbol: "KAIRO" }, lateReserve: k(900_000_000n), eligibilityRoots: [{ root: `0x${"34".repeat(32)}`, checkpointBlock: 5n, lateTotal: 1n }], ...over });
const cancelled = (over: Partial<MigrationState> = {}) => migration({ phase: PHASE.Cancelled, ...over });
const ended = (over: Partial<MigrationState> = {}) => claims({ now: BURN_AT, ...over });

function wallet(over: Partial<WalletState> = {}): WalletState {
  return { address: HOLDER, oldBalance: 0n, oldAllowance: 0n, deposited: 0n, lateDeposited: 0n, entitlement: 0n, claimed: false, refunded: false, newBalance: 0n, ...over };
}
const eligible: Eligibility = { kind: "eligible", snapshotBalance: S, proof: [] };
const limit = (available: bigint, cap: bigint = S): LateState => ({ kind: "ok", limit: cap, available, capped: cap < S, eligibility: [] });

function input(over: Partial<ViewInput>): ViewInput {
  return { verdict: "ok", m: open(), subject: { kind: "connected", address: HOLDER }, wrongNetwork: false, w: wallet(), snapshot: { kind: "ok" }, eligibility: eligible, late: { kind: "loading" }, fresh: true, session: {}, ...over };
}
const view = (over: Partial<ViewInput>) => resolveWalletView(input(over));

describe("page 2, row by row: phase, wallet, figure, button, what the wallet signs", () => {
  test("Deposits open; in the snapshot, W > 0, D < S: the smaller of W and S - D, Deposit all, an exact approval then deposit", () => {
    const full = view({ w: wallet({ oldBalance: S + k(5n) }) });
    expect(full).toMatchObject({ stage: "deposits", figure: { raw: S, token: "old", text: "421,112.09" }, button: { kind: "send", action: "deposit", amount: S, text: "Deposit all" } });
    expect(full.signs).toEqual([{ call: "approve", amount: S }, { call: "deposit" }]);
    const less = view({ w: wallet({ oldBalance: k(350_000n) }) });
    expect(less.figure?.raw).toBe(k(350_000n));
    expect(less.signs).toEqual([{ call: "approve", amount: k(350_000n) }, { call: "deposit" }]);
    const part = view({ w: wallet({ oldBalance: k(500_000n), deposited: k(350_000n) }) });
    expect(part.figure?.raw).toBe(S - k(350_000n));
    expect(part.figure?.text).toBe("71,112.09");
  });
  test("Deposits open; D = S, or deposited and W = 0: D with a tick, no button, nothing signed", () => {
    for (const w of [wallet({ deposited: S, oldBalance: k(9n) }), wallet({ deposited: k(350_000n), oldBalance: 0n })]) {
      const v = view({ w });
      expect(v).toMatchObject({ id: "B8", label: { text: "Deposited", tone: "done" }, figure: { raw: w.deposited, token: "old" }, button: null, signs: [] });
    }
  });
  test("Deposits open; in the snapshot, W = 0, D = 0: no figure, 'holds no KAIRO right now', no button", () => {
    expect(view({ w: wallet() })).toMatchObject({ id: "B10", figure: null, headline: "This wallet holds no KAIRO right now", button: null, signs: [] });
  });
  test("Migrating; deposited: D with a tick, no button", () => {
    expect(view({ m: migrating(), w: wallet({ deposited: S }) })).toMatchObject({ id: "C1", stage: "migrating", label: { tone: "done" }, figure: { raw: S, token: "old" }, button: null, signs: [] });
  });
  test("Migrating; not deposited: no figure, 'claim here once available', no button", () => {
    expect(view({ m: migrating(), w: wallet({ oldBalance: S }) })).toMatchObject({ id: "C2", figure: null, headline: "You can claim here once available", button: null, signs: [] });
  });
  test("Claims open; deposited, not claimed: D x rate in the new token, Claim, claim()", () => {
    const entitlement = (S * RATE) / E18;
    const v = view({ m: claims(), w: wallet({ deposited: S, entitlement }) });
    expect(v).toMatchObject({ id: "D1", stage: "claims", figure: { raw: entitlement, token: "new", text: "482,709.47" }, button: { kind: "send", action: "claim", text: "Claim" } });
    expect(v.signs).toEqual([{ call: "claim" }]);
  });
  test("Claims open; nothing left to claim, W > 0, M > D: 0.75 x rate x the smaller of W and M - D, Claim, an exact approval then lateDepositAndClaim", () => {
    const v = view({ m: claims(), w: wallet({ oldBalance: S }), late: limit(S) });
    const pay = latePayout(S, RATE, 2_500).payout;
    expect(v).toMatchObject({ id: "D4", figure: { raw: pay, token: "new", text: "362,032.10" }, button: { kind: "send", action: "lateClaim", amount: S, text: "Claim" } });
    expect(v.signs).toEqual([{ call: "approve", amount: S }, { call: "lateDepositAndClaim" }]);
    // M below what the wallet holds: the figure is for M - D, the approval too, and the screen is otherwise the same.
    const capped = view({ m: claims(), w: wallet({ oldBalance: S }), late: limit(k(300_000n), k(300_000n)) });
    expect(capped).toMatchObject({ id: "D5", figure: { raw: latePayout(k(300_000n), RATE, 2_500).payout }, button: { amount: k(300_000n) }, sentence: null });
    expect(capped.signs[0]).toEqual({ call: "approve", amount: k(300_000n) });
  });
  test("Claims open; M <= D: 'Nothing to claim', Trade on Argus (a link), nothing signed", () => {
    expect(view({ m: claims(), w: wallet({ oldBalance: S }), late: limit(0n, 0n) })).toMatchObject({ id: "D9", figure: null, label: { text: "Nothing to claim" }, button: { kind: "trade", text: "Trade on Argus" }, signs: [] });
  });
  test("Claims open; balance check not loaded yet, or chain data over 60 seconds old: 'Preparing your claim', no button", () => {
    const m = claims();
    for (const over of [{ late: { kind: "loading" } as LateState }, { late: { kind: "no-checkpoint" } as LateState }, { late: limit(S), fresh: false }]) {
      expect(view({ m, w: wallet({ oldBalance: S }), ...over })).toMatchObject({ id: "D15", figure: null, headline: "Preparing your claim", button: null, signs: [] });
    }
  });
  test("Claims open; the set-aside is used up: 'Nothing to claim', no button", () => {
    expect(view({ m: claims({ lateReserve: 0n }), w: wallet({ oldBalance: S }), late: limit(S) })).toMatchObject({ id: "D16", figure: null, label: { text: "Nothing to claim" }, headline: "Everything set aside has been claimed", button: null, signs: [] });
  });
  test("Claims open; claimed, nothing more possible: what was claimed with a tick, Trade on Argus (a link)", () => {
    const v = view({ m: claims(), w: wallet({ deposited: S, claimed: true }) });
    expect(v).toMatchObject({ id: "D3", label: { text: "Claimed", tone: "done" }, figure: { raw: (S * RATE) / E18, token: "new", text: "482,709.47" }, button: { kind: "trade" }, signs: [] });
  });
  test("Cancelled; deposited, not refunded: D, Refund, refund()", () => {
    const v = view({ m: cancelled(), w: wallet({ deposited: S }) });
    expect(v).toMatchObject({ id: "E1", stage: "cancelled", figure: { raw: S, token: "old" }, button: { kind: "send", action: "refund", text: "Refund" } });
    expect(v.signs).toEqual([{ call: "refund" }]);
  });
  test("Ended; any wallet: no figure, Trade on Argus (a link), nothing signed; Burn what's left is its own closed section", () => {
    for (const over of [{ subject: { kind: "none" } as const }, { w: wallet({ deposited: S, entitlement: 5n }) }, { w: wallet({ oldBalance: S }), late: limit(S) }, { w: null }]) {
      expect(view({ m: ended(), ...over })).toMatchObject({ id: "F1", stage: "ended", figure: null, button: { kind: "trade" }, signs: [] });
    }
    expect(burnView(ended())?.id).toBe("F2");
  });
  test("Any phase; not in the snapshot: no figure, no send button, nothing signed", () => {
    const out: Eligibility = { kind: "not-in-snapshot" };
    const w = wallet({ oldBalance: k(7n) });
    const ids = [open(), migrating(), claims(), cancelled(), ended()].map((m) => view({ m, w, eligibility: out, late: limit(S) }));
    expect(ids.map((v) => v.id)).toEqual(["B11", "C3", "D9", "E3", "F1"]);
    for (const v of ids) {
      expect(v.figure).toBeNull();
      expect(v.button?.kind === "send").toBe(false);
      expect(v.signs).toEqual([]);
    }
  });
});

/** One fixture per state id: its inputs and what the card must show. */
const CASES: Record<StateId, { in: Partial<ViewInput>; out: Partial<Record<keyof WalletView, unknown>> }> = {
  B1: { in: { subject: { kind: "none" }, w: null, eligibility: null }, out: { label: { text: "Deposits are open", tone: "plain" }, headline: "Deposit your KAIRO to get the new token", sentence: null, button: { kind: "connect", text: "Connect wallet" }, note: null, show: { newContract: false, addressCheck: true, txLink: null } } },
  B2: { in: { subject: { kind: "checked", address: HOLDER }, w: wallet({ oldBalance: S }) }, out: { label: { text: "This wallet can deposit", tone: "plain" }, figure: { raw: S, token: "old", text: "421,112.09" }, sentence: null, button: { kind: "connect", text: "Connect wallet to deposit" }, note: null, signs: [], show: { newContract: false, addressCheck: true, txLink: null } } },
  B3: { in: { subject: { kind: "checked", address: HOLDER }, eligibility: { kind: "not-in-snapshot" } }, out: { label: { text: "Not in the snapshot", tone: "plain" }, headline: "This wallet held no KAIRO at the snapshot", sentence: null, button: null, show: { newContract: false, addressCheck: true, txLink: null } } },
  B4: { in: { w: wallet({ oldBalance: S }) }, out: { label: { text: "You can deposit", tone: "plain" }, figure: { raw: S, token: "old", text: "421,112.09" }, sentence: "You claim the new token once available.", button: { kind: "send", action: "deposit", amount: S, text: "Deposit all" }, note: { text: "Deposits are final.", tooltip: "The Argus Safe can cancel before the pool migrates. Every depositor then gets a full refund." } } },
  B5: { in: { w: wallet({ oldBalance: k(350_000n) }) }, out: { label: { text: "You can deposit", tone: "plain" }, figure: { raw: k(350_000n), token: "old", text: "350,000.00" }, sentence: "Of 421,112.09 in your snapshot.", button: { kind: "send", action: "deposit", amount: k(350_000n), text: "Deposit all" }, note: { text: "Deposits are final.", tooltip: "The Argus Safe can cancel before the pool migrates. Every depositor then gets a full refund." } } },
  B8: { in: { w: wallet({ deposited: S }), session: { depositTx: TX } }, out: { label: { text: "Deposited", tone: "done" }, figure: { raw: S, token: "old", text: "421,112.09" }, sentence: "Claim opens here once available.", button: null, note: null, show: { newContract: false, addressCheck: false, txLink: TX } } },
  B9: { in: { w: wallet({ deposited: k(350_000n), oldBalance: k(90_000n) }) }, out: { label: { text: "You can deposit", tone: "plain" }, figure: { raw: S - k(350_000n), token: "old", text: "71,112.09" }, sentence: "You've deposited 350,000.00 KAIRO so far.", button: { kind: "send", action: "deposit", amount: S - k(350_000n), text: "Deposit all" }, note: { text: "Deposits are final.", tooltip: "The Argus Safe can cancel before the pool migrates. Every depositor then gets a full refund." } } },
  B10: { in: { w: wallet() }, out: { label: { text: "Nothing to deposit yet", tone: "plain" }, figure: null, headline: "This wallet holds no KAIRO right now", sentence: "Your snapshot allows up to 421,112.09 KAIRO.", button: null } },
  B11: { in: { w: wallet({ oldBalance: 5n }), eligibility: { kind: "not-in-snapshot" } }, out: { label: { text: "Not in the snapshot", tone: "plain" }, headline: "This wallet held no KAIRO at the snapshot", sentence: "Only snapshot holders can deposit.", button: null, show: { newContract: false, addressCheck: false, txLink: null } } },
  B12: { in: { wrongNetwork: true, w: wallet({ oldBalance: S }) }, out: { label: { text: "Wrong network", tone: "plain" }, headline: "Switch your wallet to Arc", figure: null, button: { kind: "switch", text: "Switch to Arc" }, signs: [] } },
  B13: { in: { verdict: "hard", w: wallet({ oldBalance: S }) }, out: { stage: null, label: { text: "Stop", tone: "stop" }, headline: "This page can't verify the migration contract", sentence: "Don't deposit or sign anything here.", figure: null, button: null, signs: [] } },
  C0: { in: { m: migrating(), subject: { kind: "none" }, w: null }, out: { label: { text: "Deposits are closed", tone: "plain" }, headline: "You can claim here once available", sentence: null, button: { kind: "connect", text: "Connect wallet" }, show: { newContract: false, addressCheck: true, txLink: null } } },
  C1: { in: { m: migrating(), w: wallet({ deposited: S }) }, out: { label: { text: "Deposited", tone: "done" }, figure: { raw: S, token: "old", text: "421,112.09" }, sentence: "Claim opens here once available.", button: null, show: { newContract: false, addressCheck: false, txLink: null } } },
  C2: { in: { m: migrating(), w: wallet({ oldBalance: S }) }, out: { label: { text: "Deposits are closed", tone: "plain" }, headline: "You can claim here once available", sentence: "Keep your KAIRO in this wallet until then.", button: null } },
  C4: { in: { m: migrating(), w: wallet() }, out: { label: { text: "Deposits are closed", tone: "plain" }, figure: null, headline: "This wallet holds no KAIRO right now", sentence: null, button: null, note: null, signs: [] } },
  C5: { in: { m: migrating(), w: wallet({ oldBalance: S }), late: limit(0n, 0n) }, out: { label: { text: "Deposits are closed", tone: "plain" }, figure: null, headline: "This wallet has nothing to claim", sentence: null, button: null, note: null, signs: [] } },
  C3: { in: { m: migrating(), w: wallet({ oldBalance: 5n }), eligibility: { kind: "not-in-snapshot" } }, out: { label: { text: "Not in the snapshot", tone: "plain" }, headline: "This wallet held no KAIRO at the snapshot", sentence: null, button: null } },
  D1: { in: { m: claims(), w: wallet({ deposited: S, entitlement: (S * RATE) / E18 }) }, out: { label: { text: "You can claim", tone: "plain" }, figure: { raw: (S * RATE) / E18, token: "new", text: "482,709.47" }, sentence: null, button: { kind: "send", action: "claim", amount: (S * RATE) / E18, text: "Claim" }, note: null, redLine: null, show: { newContract: true, addressCheck: false, txLink: null } } },
  D3: { in: { m: claims(), w: wallet({ deposited: S, claimed: true }), session: { claimTx: TX } }, out: { label: { text: "Claimed", tone: "done" }, figure: { raw: (S * RATE) / E18, token: "new", text: "482,709.47" }, sentence: "The tokens are in your wallet.", button: { kind: "trade", text: "Trade on Argus" }, show: { newContract: true, addressCheck: false, txLink: TX } } },
  D4: { in: { m: claims(), w: wallet({ oldBalance: S }), late: limit(S) }, out: { label: { text: "You can claim", tone: "plain" }, figure: { raw: latePayout(S, RATE, 2_500).payout, token: "new", text: "362,032.10" }, sentence: null, button: { kind: "send", action: "lateClaim", amount: S, text: "Claim" }, note: null, show: { newContract: true, addressCheck: false, txLink: null } } },
  D5: { in: { m: claims(), w: wallet({ oldBalance: S }), late: limit(k(300_000n), k(300_000n)) }, out: { label: { text: "You can claim", tone: "plain" }, figure: { raw: latePayout(k(300_000n), RATE, 2_500).payout, token: "new", text: "257,911.45" }, sentence: null, button: { kind: "send", action: "lateClaim", amount: k(300_000n), text: "Claim" } } },
  D7: { in: { m: claims(), w: wallet({ lateDeposited: S }), late: limit(0n), session: { lateTx: TX } }, out: { label: { text: "Claimed", tone: "done" }, figure: { raw: latePayout(S, RATE, 2_500).payout, token: "new", text: "362,032.10" }, sentence: "The tokens are in your wallet.", button: { kind: "trade", text: "Trade on Argus" }, show: { newContract: true, addressCheck: false, txLink: TX } } },
  D8: { in: { m: claims(), w: wallet({ deposited: k(350_000n), claimed: true, oldBalance: k(71_112n, 9n) }), late: limit(k(71_112n, 9n)) }, out: { label: { text: "You can claim", tone: "plain" }, figure: { raw: latePayout(k(71_112n, 9n), RATE, 2_500).payout, token: "new", text: "61,135.40" }, sentence: "You've claimed 401,195.59.", button: { kind: "send", action: "lateClaim", amount: k(71_112n, 9n), text: "Claim" }, show: { newContract: true, addressCheck: false, txLink: null } } },
  D9: { in: { m: claims(), w: wallet({ oldBalance: S }), late: limit(0n, 0n) }, out: { label: { text: "Nothing to claim", tone: "plain" }, headline: "This wallet has nothing to claim", sentence: null, button: { kind: "trade", text: "Trade on Argus" }, show: { newContract: true, addressCheck: false, txLink: null } } },
  D10: { in: { m: claims(), subject: { kind: "none" }, w: null }, out: { label: { text: "Claims are open", tone: "plain" }, headline: "Claim your new KAIRO", button: { kind: "connect", text: "Connect wallet" }, show: { newContract: false, addressCheck: true, txLink: null } } },
  D11: { in: { m: claims(), subject: { kind: "checked", address: HOLDER }, w: wallet({ deposited: S, entitlement: (S * RATE) / E18 }) }, out: { label: { text: "This wallet can claim", tone: "plain" }, figure: { raw: (S * RATE) / E18, token: "new", text: "482,709.47" }, sentence: null, button: { kind: "connect", text: "Connect wallet to claim" }, signs: [], show: { newContract: false, addressCheck: true, txLink: null } } },
  D15: { in: { m: claims(), w: wallet({ oldBalance: S }), late: { kind: "loading" } }, out: { label: { text: "Almost ready", tone: "plain" }, headline: "Preparing your claim", figure: null, sentence: null, button: null, show: { newContract: false, addressCheck: false, txLink: null } } },
  D16: { in: { m: claims({ lateReserve: 0n }), w: wallet({ oldBalance: S }), late: limit(S) }, out: { label: { text: "Nothing to claim", tone: "plain" }, headline: "Everything set aside has been claimed", figure: null, sentence: null, button: null, show: { newContract: false, addressCheck: false, txLink: null } } },
  E0: { in: { m: cancelled(), subject: { kind: "none" }, w: null }, out: { label: { text: "Cancelled", tone: "plain" }, headline: "This migration was cancelled", sentence: null, button: { kind: "connect", text: "Connect wallet" }, show: { newContract: false, addressCheck: true, txLink: null } } },
  E1: { in: { m: cancelled(), w: wallet({ deposited: S }) }, out: { label: { text: "You can take back", tone: "plain" }, figure: { raw: S, token: "old", text: "421,112.09" }, sentence: "This migration was cancelled.", button: { kind: "send", action: "refund", amount: S, text: "Refund" } } },
  E2: { in: { m: cancelled(), w: wallet({ deposited: S, refunded: true }), session: { refundTx: TX } }, out: { label: { text: "Refunded", tone: "done" }, figure: { raw: S, token: "old", text: "421,112.09" }, sentence: "The tokens are back in your wallet.", button: null, show: { newContract: false, addressCheck: false, txLink: TX } } },
  E3: { in: { m: cancelled(), w: wallet({ oldBalance: S }) }, out: { label: { text: "Cancelled", tone: "plain" }, headline: "This migration was cancelled", sentence: "This wallet has nothing to take back.", button: null } },
  F1: { in: { m: ended(), w: wallet({ oldBalance: S }) }, out: { label: { text: "Ended", tone: "plain" }, headline: "This migration has ended", sentence: "Claims closed on Mar 17, 15:00 UTC.", button: { kind: "trade", text: "Trade on Argus" }, show: { newContract: true, addressCheck: false, txLink: null } } },
  STOP: { in: { verdict: "ownerOnly", w: wallet({ oldBalance: S }) }, out: { stage: "deposits", label: { text: "Stop", tone: "stop" }, headline: "This page can't verify the migration contract", sentence: "Don't deposit or sign anything here.", figure: null, button: null, signs: [] } },
  WAIT: { in: { verdict: "checking" }, out: { stage: null, label: null, figure: null, headline: null, sentence: null, button: null, signs: [] } },
  NEW: { in: { m: migration({ phase: PHASE.Created, depositEnd: 0n }), w: wallet({ oldBalance: S }) }, out: { stage: "created", headline: "Deposits haven't opened yet", figure: null, button: null, signs: [] } },
};

describe("every state id", () => {
  test("every id has a fixture, and there is no fixture for an id that doesn't exist", () => {
    expect(Object.keys(CASES).sort()).toEqual([...STATE_IDS].sort());
  });
  for (const id of STATE_IDS) {
    test(`${id} resolves from its inputs and shows the design's words`, () => {
      const v = view(CASES[id].in);
      expect(v.id).toBe(id);
      expect(v).toMatchObject(CASES[id].out);
    });
  }
  test("the burn section: F2 once claims have closed, F3 once burned, nothing before", () => {
    expect(burnView(claims())).toBeNull();
    expect(burnView(open())).toBeNull();
    expect(burnView(cancelled())).toBeNull();
    expect(burnView(ended())).toEqual({ id: "F2", title: "Burn what's left", confirm: "Burn every unclaimed token, for good", button: "Burn" });
    expect(burnView(ended({ phase: PHASE.Burned }), { burnTx: TX })).toEqual({ id: "F3", title: "Burn what's left", done: "Everything left was burned", txLink: TX });
    expect(burnView(ended({ phase: PHASE.Burned }))).toMatchObject({ id: "F3", txLink: null });
    // The card stays F1 in both.
    expect(view({ m: ended({ phase: PHASE.Burned }), w: wallet() }).id).toBe("F1");
  });
});

describe("WAIT, STOP and the states the design doesn't draw", () => {
  test("WAIT: the contract is being checked, the position is loading, or the snapshot is (with v1's sentence if it can't be loaded)", () => {
    expect(view({ m: null }).id).toBe("WAIT");
    expect(view({ w: null }).id).toBe("WAIT");
    expect(view({ snapshot: { kind: "loading" }, eligibility: null, w: wallet({ oldBalance: S }) })).toMatchObject({ id: "WAIT", redLine: null });
    expect(view({ m: migrating(), snapshot: { kind: "error", text: "The snapshot file couldn't be loaded: x" }, eligibility: null, w: wallet({ oldBalance: S }) })).toMatchObject({ id: "WAIT", redLine: "The snapshot file couldn't be loaded: x", button: null });
  });
  test("STOP: a refused snapshot file, a refused entry or a refused balance-check file, for a wallet that would need a proof", () => {
    const w = wallet({ oldBalance: S });
    const refused: SnapshotState = { kind: "refused", reason: "the snapshot file's root isn't the migration's on-chain root" };
    for (const m of [open(), migrating(), claims()]) {
      expect(view({ m, w, snapshot: refused, eligibility: null, late: limit(S) }).id).toBe("STOP");
      expect(view({ m, w, eligibility: { kind: "refused", reason: "the snapshot file lists this wallet twice" }, late: limit(S) }).id).toBe("STOP");
    }
    expect(view({ m: claims(), w, late: { kind: "refused", reason: "checkpoint-0.json has no entry for this wallet" } })).toMatchObject({ id: "STOP", button: null, signs: [] });
    // The card never shows the reason: a tampered file can't write the page's words.
    expect(JSON.stringify(view({ m: claims(), w, snapshot: refused, eligibility: null }))).not.toContain("root");
  });
  test("before deposits open nothing is offered to anyone", () => {
    const m = migration({ phase: PHASE.Created, depositEnd: 0n });
    for (const subject of [{ kind: "none" } as const, { kind: "connected", address: HOLDER } as const, { kind: "checked", address: HOLDER } as const]) expect(view({ m, subject }).button).toBeNull();
  });
  test("a checked address in an outcome the design doesn't draw: the connected state's label and figure, no button, nothing to sign", () => {
    const subject = { kind: "checked", address: HOLDER } as const;
    expect(view({ subject, w: wallet({ deposited: S }) })).toMatchObject({ id: "B8", label: { text: "Deposited" }, figure: { raw: S }, button: null, sentence: null });
    expect(view({ subject, m: claims(), w: wallet({ deposited: S, claimed: true }) })).toMatchObject({ id: "D3", button: null, show: { newContract: false, addressCheck: true } });
    expect(view({ subject, m: claims(), w: wallet({ oldBalance: S }), late: limit(S) })).toMatchObject({ id: "D11", figure: { text: "362,032.10" }, button: { kind: "connect", text: "Connect wallet to claim" }, signs: [] });
    expect(view({ subject, m: cancelled(), w: wallet({ deposited: S }) })).toMatchObject({ id: "E1", button: { kind: "connect", text: "Connect wallet" }, signs: [] });
    // A checked address is never on a network: the wrong-network card is only for a connected wallet.
    expect(view({ subject, wrongNetwork: true, w: wallet({ oldBalance: S }) }).id).toBe("B2");
  });
  test("wrong network: any stage with a wallet action, and only for a connected wallet", () => {
    for (const m of [open(), migrating(), claims(), cancelled()]) expect(view({ m, wrongNetwork: true, w: wallet({ deposited: S, entitlement: 1n }) }).id).toBe("B12");
    expect(view({ subject: { kind: "none" }, wrongNetwork: true }).id).toBe("B1");
  });
});

describe("D8: a wallet with both a claim and old tokens left sees Claim first, then the claim for the rest", () => {
  const m = claims();
  const D = k(350_000n);
  const left = k(71_112n, 9n);
  const late = limit(left);
  test("D1, then D8 once it has claimed, then D7", () => {
    const first = view({ m, w: wallet({ deposited: D, oldBalance: left, entitlement: (D * RATE) / E18 }), late });
    expect(first).toMatchObject({ id: "D1", figure: { text: "401,195.59" }, signs: [{ call: "claim" }] });
    const second = view({ m, w: wallet({ deposited: D, oldBalance: left, claimed: true }), late });
    expect(second).toMatchObject({ id: "D8", label: { text: "You can claim" }, figure: { text: "61,135.40", token: "new" }, sentence: "You've claimed 401,195.59.", button: { kind: "send", action: "lateClaim", amount: left } });
    expect(second.signs).toEqual([{ call: "approve", amount: left }, { call: "lateDepositAndClaim" }]);
    const third = view({ m, w: wallet({ deposited: D, lateDeposited: left, oldBalance: 0n, claimed: true }), late: limit(0n) });
    expect(third).toMatchObject({ id: "D7", label: { tone: "done" }, button: { kind: "trade" } });
    expect(third.figure?.raw).toBe((D * RATE) / E18 + latePayout(left, RATE, 2_500).payout);
    expect(claimedSum({ deposited: D, lateDeposited: left, claimed: true }, m)).toBe(third.figure?.raw);
  });
  test("a wallet that never deposited and has claimed part of what it may", () => {
    const v = view({ m, w: wallet({ lateDeposited: k(100n), oldBalance: k(50n) }), late: limit(k(50n)) });
    expect(v).toMatchObject({ id: "D8", button: { amount: k(50n) } });
    expect(v.sentence).toBe(`You've claimed ${"85.97"}.`);
  });
});

describe("D13: the last 14 days", () => {
  const soon = claims({ now: BURN_AT - 14n * DAY });
  const line = "Unclaimed tokens are burned on Mar 17, 15:00 UTC.";
  test("every state with a Claim button gets the red burn date, and only those", () => {
    expect(view({ m: soon, w: wallet({ deposited: S, entitlement: 1n }) })).toMatchObject({ id: "D1", redLine: line });
    expect(view({ m: soon, w: wallet({ oldBalance: S }), late: limit(S) })).toMatchObject({ id: "D4", redLine: line });
    expect(view({ m: soon, w: wallet({ oldBalance: S }), late: limit(k(1n), k(1n)) })).toMatchObject({ id: "D5", redLine: line });
    expect(view({ m: soon, w: wallet({ deposited: S, claimed: true, oldBalance: 1n * E18 }), late: limit(E18) })).toMatchObject({ id: "D8", redLine: line });
    expect(view({ m: soon, w: wallet({ deposited: S, claimed: true }) }).redLine).toBeNull();
    expect(view({ m: soon, subject: { kind: "none" } }).redLine).toBeNull();
    expect(view({ m: soon, subject: { kind: "checked", address: HOLDER }, w: wallet({ deposited: S, entitlement: 1n }) }).redLine).toBeNull();
  });
  test("one second before the window it is not shown", () => {
    expect(view({ m: claims({ now: BURN_AT - 14n * DAY - 1n }), w: wallet({ deposited: S, entitlement: 1n }) }).redLine).toBeNull();
  });
});

describe("D15: each cause on its own", () => {
  const m = claims();
  const w = wallet({ oldBalance: S });
  test("no balance check on chain yet", () => expect(view({ m: claims({ eligibilityRoots: [] }), w, late: { kind: "no-checkpoint" } }).id).toBe("D15"));
  test("the balance-check files are loading, or couldn't be loaded", () => {
    expect(view({ m, w, late: { kind: "loading" } }).id).toBe("D15");
    expect(view({ m, w, late: { kind: "error" } }).id).toBe("D15");
  });
  test("the snapshot file is loading, or couldn't be loaded", () => {
    expect(view({ m, w, snapshot: { kind: "loading" }, eligibility: null, late: limit(S) }).id).toBe("D15");
    expect(view({ m, w, snapshot: { kind: "error", text: "x" }, eligibility: null, late: limit(S) })).toMatchObject({ id: "D15", redLine: "x" });
  });
  test("chain data over 60 seconds old, in either direction, by v1's rule", () => {
    const at = Number(m.now) * 1000;
    expect(isFresh(m, at + 60_000)).toBe(true);
    expect(isFresh(m, at + 61_000)).toBe(false);
    expect(isFresh(m, at - 61_000)).toBe(false);
    for (const nowMs of [at + 61_000, at - 61_000, at + 600_000, at - 600_000]) expect(view({ m, w, late: limit(S), fresh: isFresh(m, nowMs) })).toMatchObject({ id: "D15", figure: null, button: null, signs: [] });
    expect(view({ m, w, late: limit(S), fresh: isFresh(m, at + 5_000) }).id).toBe("D4");
  });
  test("stale data never says the set-aside is used up, and never parks a wallet with nothing to do", () => {
    expect(view({ m: claims({ lateReserve: 0n }), w, late: limit(S), fresh: false }).id).toBe("D15");
    expect(view({ m, w, late: limit(0n, 0n), fresh: false }).id).toBe("D9");
    expect(view({ m, w: wallet({ deposited: S, claimed: true }), late: { kind: "loading" }, fresh: false }).id).toBe("D3");
  });
});

describe("the contract's edges", () => {
  test("an amount that pays nothing at the rate is 'Nothing to claim', not a button that would revert", () => {
    expect(view({ m: claims({ rateWad: E18 }), w: wallet({ oldBalance: 1n }), late: limit(1n) }).id).toBe("D9");
  });
  test("a set-aside holding less than this wallet's whole amount is D16: no part claim is invented", () => {
    const need = latePayout(S, RATE, 2_500).gross;
    expect(view({ m: claims({ lateReserve: need - 1n }), w: wallet({ oldBalance: S }), late: limit(S) }).id).toBe("D16");
    expect(view({ m: claims({ lateReserve: need }), w: wallet({ oldBalance: S }), late: limit(S) }).id).toBe("D4");
  });
  test("deposits stop at depositEnd: the boundary second is already Migrating", () => {
    expect(view({ m: open({ now: DEPOSIT_END - 1n }), w: wallet({ oldBalance: S }) }).id).toBe("B4");
    expect(view({ m: open({ now: DEPOSIT_END }), w: wallet({ oldBalance: S }) }).id).toBe("C2");
  });
  test("a deposit above the snapshot balance can't be shown: D over S leaves nothing to deposit", () => {
    expect(view({ w: wallet({ deposited: S + 1n, oldBalance: S }) }).id).toBe("B8");
  });
});

describe("the start screen row", () => {
  test("the personal line only when the wallet has something to do", () => {
    const tickers = { old: "KAIRO", fresh: "NEWK" };
    expect(rowLine(view({ w: wallet({ oldBalance: S }) }), tickers)).toEqual({ prefix: "You can deposit", amount: "421,112.09", ticker: "KAIRO" });
    expect(rowLine(view({ m: claims(), w: wallet({ deposited: S, entitlement: (S * RATE) / E18 }) }), tickers)).toEqual({ prefix: "You can claim", amount: "482,709.47", ticker: "NEWK" });
    expect(rowLine(view({ m: claims(), w: wallet({ oldBalance: S }), late: limit(S) }), tickers)).toEqual({ prefix: "You can claim", amount: "362,032.10", ticker: "NEWK" });
    for (const over of [{ w: wallet({ deposited: S }) }, { subject: { kind: "none" } as const }, { m: cancelled(), w: wallet({ deposited: S }) }, { m: claims(), w: wallet({ deposited: S, claimed: true }) }, { verdict: "hard" as const }]) expect(rowLine(view(over), tickers)).toBeNull();
  });
  test("the row's button is navigation: Deposit, Claim, or View", () => {
    expect(rowButton("deposits")).toEqual({ text: "Deposit", primary: true });
    expect(rowButton("claims")).toEqual({ text: "Claim", primary: true });
    for (const s of ["migrating", "ended", "cancelled"] as const) expect(rowButton(s)).toEqual({ text: "View", primary: false });
  });
  test("the badge is Can't verify for a refused contract, or a refused snapshot with no claim or refund to keep", () => {
    const refused: SnapshotState = { kind: "refused", reason: "x" };
    expect(cantVerify({ verdict: "hard", m: null, w: null, snapshot: { kind: "loading" } })).toBe(true);
    expect(cantVerify({ verdict: "ok", m: open(), w: null, snapshot: refused })).toBe(true);
    expect(cantVerify({ verdict: "ok", m: claims(), w: wallet({ deposited: S }), snapshot: refused })).toBe(false);
    expect(cantVerify({ verdict: "ok", m: cancelled(), w: wallet({ deposited: S }), snapshot: refused })).toBe(false);
    expect(cantVerify({ verdict: "ownerOnly", m: open(), w: null, snapshot: { kind: "ok" } })).toBe(false);
  });
});

/* The invariants, over a grid of inputs: no combination may produce an offer v1 would not make. */
describe("invariants over an input grid", () => {
  const verdicts = ["ok", "ownerOnly"] as const;
  const migrations = [open(), open({ now: DEPOSIT_END }), open({ now: DEPOSIT_END + 31n * DAY }), migrating(), claims(), claims({ lateReserve: 0n }), claims({ now: BURN_AT - DAY }), ended(), ended({ phase: PHASE.Burned }), cancelled(), migration({ phase: PHASE.Created, depositEnd: 0n })];
  const wallets = [
    null, wallet(), wallet({ oldBalance: S }), wallet({ oldBalance: k(5n) }), wallet({ oldBalance: S * 2n }), wallet({ deposited: S }), wallet({ deposited: k(350_000n), oldBalance: k(90_000n) }),
    wallet({ deposited: S, entitlement: (S * RATE) / E18 }), wallet({ deposited: S, entitlement: (S * RATE) / E18, oldBalance: k(9n) }), wallet({ deposited: S, claimed: true }), wallet({ deposited: k(350_000n), claimed: true, oldBalance: k(9n) }),
    wallet({ lateDeposited: k(10n), oldBalance: k(9n) }), wallet({ deposited: S, refunded: true }),
  ];
  const snapshots: Array<{ snapshot: SnapshotState; eligibility: Eligibility | null }> = [
    { snapshot: { kind: "ok" }, eligibility: eligible },
    { snapshot: { kind: "ok" }, eligibility: { kind: "not-in-snapshot" } },
    { snapshot: { kind: "ok" }, eligibility: { kind: "refused", reason: "listed twice" } },
    { snapshot: { kind: "ok" }, eligibility: null },
    { snapshot: { kind: "loading" }, eligibility: null },
    { snapshot: { kind: "error", text: "The snapshot file couldn't be loaded: 503" }, eligibility: null },
    { snapshot: { kind: "refused", reason: "not the published snapshot" }, eligibility: null },
  ];
  const lates: LateState[] = [{ kind: "loading" }, { kind: "error" }, { kind: "no-checkpoint" }, { kind: "refused", reason: "x" }, limit(S), limit(k(3n), k(3n)), limit(0n, 0n)];
  const subjects = [{ kind: "none" } as const, { kind: "connected", address: HOLDER } as const, { kind: "checked", address: HOLDER } as const];

  const grid: ViewInput[] = [];
  for (const verdict of verdicts) for (const m of migrations) for (const w of wallets) for (const s of snapshots) for (const late of lates) for (const fresh of [true, false]) for (const subject of subjects) for (const wrongNetwork of [false, true]) grid.push({ verdict, m, w: subject.kind === "none" ? null : w, ...s, late, fresh, subject, wrongNetwork, session: {} });

  test("the grid is big enough to mean something, and every state it can reach is a known id", () => {
    expect(grid.length).toBeGreaterThan(50_000);
    const seen = new Set(grid.map((i) => resolveWalletView(i).id));
    for (const id of seen) expect(STATE_IDS).toContain(id);
    // Everything except the hard refusal (its own input) is reached.
    expect([...STATE_IDS].filter((id) => !seen.has(id))).toEqual(["B13"]);
  });

  test("a Deposit or a claim with proofs is only ever offered where v1's holderPanel is full: never owner-only, never without a verified leaf", () => {
    for (const i of grid) {
      const v = resolveWalletView(i);
      if (v.button?.kind !== "send" || (v.button.action !== "deposit" && v.button.action !== "lateClaim")) continue;
      const panel = holderPanel({ m: i.m!, w: i.w, eligibility: i.eligibility, snapshotError: i.snapshot.kind === "error" ? i.snapshot.text : null, ownerProblem: i.verdict === "ownerOnly" ? "x" : null });
      expect(panel.full).toBe(true);
      expect(i.verdict).toBe("ok");
      expect(i.snapshot.kind).toBe("ok");
      expect(i.eligibility?.kind).toBe("eligible");
      expect(i.subject.kind).toBe("connected");
      expect(i.wrongNetwork).toBe(false);
    }
  });

  test("Claim or Refund is offered to a connected wallet exactly when v1's proofFreeAction says so (a claim that pays nothing is no claim)", () => {
    for (const i of grid) {
      if (i.subject.kind !== "connected" || i.wrongNetwork) continue;
      const v = resolveWalletView(i);
      const action = proofFreeAction(i.m!, i.w);
      const offered = v.button?.kind === "send" && (v.button.action === "claim" || v.button.action === "refund") ? v.button.action : null;
      // The contract reverts a claim of zero (NothingToClaim), so the page offers one only for an amount above zero.
      const pays = action === "claim" ? (i.w?.entitlement ?? 0n) > 0n : true;
      expect(offered).toBe((action === "claim" || action === "refund") && pays ? action : null);
    }
  });

  test("a refused, unreachable or loading snapshot, missing balance checks, stale data and the owner-only verdict never remove Claim or Refund", () => {
    const claimer = wallet({ deposited: S, entitlement: (S * RATE) / E18, oldBalance: k(9n) });
    const refunder = wallet({ deposited: S });
    for (const verdict of verdicts) for (const s of snapshots) for (const late of lates) for (const fresh of [true, false]) {
      const common = { verdict, ...s, late, fresh };
      expect(view({ ...common, m: claims(), w: claimer })).toMatchObject({ id: "D1", button: { kind: "send", action: "claim", amount: claimer.entitlement } });
      expect(view({ ...common, m: cancelled(), w: refunder })).toMatchObject({ id: "E1", button: { kind: "send", action: "refund", amount: S } });
    }
  });

  test("the owner-only verdict never yields a Deposit or a claim with proofs", () => {
    for (const i of grid) {
      if (i.verdict !== "ownerOnly") continue;
      const v = resolveWalletView(i);
      if (v.button?.kind === "send") expect(["claim", "refund"]).toContain(v.button.action);
    }
  });

  test("amounts: a deposit is min(W, S - D); a claim with proofs is min(W, available); every approval equals the action's amount; nothing is offered for zero", () => {
    for (const i of grid) {
      const v = resolveWalletView(i);
      const approvals = v.signs.filter((s) => s.call === "approve");
      if (v.button?.kind !== "send") {
        expect(v.signs).toEqual([]);
        continue;
      }
      const w = i.w!;
      if (v.button.action === "deposit") {
        const room = S - w.deposited;
        expect(v.button.amount).toBe(w.oldBalance < room ? w.oldBalance : room);
        expect(v.button.amount > 0n).toBe(true);
        expect(approvals).toEqual([{ call: "approve", amount: v.button.amount }]);
        expect(v.figure).toMatchObject({ raw: v.button.amount, token: "old" });
      } else if (v.button.action === "lateClaim") {
        const late = i.late as Extract<LateLimit, { kind: "ok" }>;
        expect(v.button.amount > 0n).toBe(true);
        expect(v.figure!.raw > 0n).toBe(true);
        expect(v.button.amount <= late.available).toBe(true);
        expect(v.button.amount <= w.oldBalance).toBe(true);
        expect(v.button.amount).toBe(w.oldBalance < late.available ? w.oldBalance : late.available);
        expect(approvals).toEqual([{ call: "approve", amount: v.button.amount }]);
        expect(v.figure).toMatchObject({ raw: latePayout(v.button.amount, i.m!.rateWad, i.m!.latePenaltyBps).payout, token: "new" });
        expect(latePayout(v.button.amount, i.m!.rateWad, i.m!.latePenaltyBps).gross <= i.m!.lateReserve).toBe(true);
        expect(i.fresh).toBe(true);
      } else {
        // Claim and Refund: v1 offers them whenever proofFreeAction does; the figure is the chain's own (entitlementOf, deposited).
        expect(approvals).toEqual([]);
        expect(v.figure!.raw).toBe(v.button.action === "claim" ? w.entitlement : w.deposited);
        expect(v.button.amount).toBe(v.figure!.raw);
      }
    }
  });

  test("nobody is asked to sign anything without a connected wallet on the right network, or once the stage has no action", () => {
    for (const i of grid) {
      const v = resolveWalletView(i);
      if (i.subject.kind !== "connected" || i.wrongNetwork) {
        expect(v.button?.kind === "send").toBe(false);
        expect(v.signs).toEqual([]);
      }
      if (v.stage === "ended" || v.stage === "migrating" || v.stage === "created") expect(v.button?.kind === "send").toBe(false);
    }
  });

  test("a hard refusal shows the Stop card whatever else is known, and nothing read from the contract", () => {
    for (const i of grid.filter((_, n) => n % 97 === 0)) {
      expect(resolveWalletView({ ...i, verdict: "hard" })).toEqual(resolveWalletView({ ...i, verdict: "hard", m: null, w: null }));
      expect(resolveWalletView({ ...i, verdict: "hard" })).toMatchObject({ id: "B13", stage: null, figure: null, button: null, signs: [] });
    }
  });
});

describe("the 0.01 minimum (U26), amounts under a cent, and the wallet with nothing to claim", () => {
  const CENT = 10n ** 16n;
  const tiny: Eligibility = { kind: "eligible", snapshotBalance: 9n, proof: [] };
  /** A wallet with under 0.01 old tokens to move is offered nothing: each sees an existing screen. `sends` is false for these. */
  const DUST: Record<string, { in: Partial<ViewInput>; id: StateId; sends: boolean }> = {
    "deposits, the snapshot balance itself under 0.01": { in: { w: wallet({ oldBalance: 5n }), eligibility: { kind: "eligible", snapshotBalance: 5n, proof: [] } }, id: "B11", sends: false },
    "deposits, the wallet holds under 0.01": { in: { w: wallet({ oldBalance: CENT - 1n }) }, id: "B10", sends: false },
    "deposits, under 0.01 left of the snapshot balance": { in: { w: wallet({ deposited: S - 7n, oldBalance: k(1n) }) }, id: "B8", sends: false },
    "claims, did not deposit and holds under 0.01": { in: { m: claims(), w: wallet({ oldBalance: 9n }), late: limit(S) }, id: "D9", sends: false },
    "claims, the balance check leaves under 0.01": { in: { m: claims(), w: wallet({ oldBalance: S }), late: limit(9n, 9n) }, id: "D9", sends: false },
    "claims, claimed on time and still holds under 0.01": { in: { m: claims(), w: wallet({ deposited: k(350_000n), claimed: true, oldBalance: 9n }), late: limit(S - k(350_000n)) }, id: "D3", sends: false },
    // No minimum on tokens already in the migration: they would be locked in.
    "claims, a deposit under 0.01 is still claimed": { in: { m: claims(), w: wallet({ deposited: 3n, entitlement: 3n }) }, id: "D1", sends: true },
    "cancelled, a deposit under 0.01 is still refunded": { in: { m: cancelled(), w: wallet({ deposited: 4n }) }, id: "E1", sends: true },
  };

  for (const [name, c] of Object.entries(DUST)) {
    test(`${name}: ${c.id}${c.sends ? ", with its button" : ", nothing to send"}`, () => {
      const v = view(c.in);
      expect(v.id).toBe(c.id);
      if (!c.sends) {
        expect(v.button?.kind).not.toBe("send");
        expect(v.signs).toEqual([]);
        expect(rowLine(v, { old: "KAIRO", fresh: "KAIRO" })).toBeNull();
        return;
      }
      expect(v.figure).toMatchObject({ text: "<0.01" });
      expect(v.figure!.raw).toBeGreaterThan(0n);
      expect(v.button).toMatchObject({ kind: "send", amount: v.figure!.raw });
      expect(v.button).not.toHaveProperty("disabled");
    });
  }

  test("exactly 0.01 counts, for the balance, the snapshot balance, what is left to deposit and what the balance check allows", () => {
    expect(view({ w: wallet({ oldBalance: CENT }) })).toMatchObject({ id: "B5", button: { kind: "send", action: "deposit", amount: CENT }, signs: [{ call: "approve", amount: CENT }, { call: "deposit" }] });
    expect(view({ w: wallet({ oldBalance: S }), eligibility: { kind: "eligible", snapshotBalance: CENT, proof: [] } })).toMatchObject({ id: "B4", button: { amount: CENT } });
    expect(view({ w: wallet({ deposited: S - CENT, oldBalance: k(1n) }) })).toMatchObject({ id: "B9", button: { amount: CENT } });
    // A claim for exactly 0.01 old tokens is offered; what it pays is under 0.01 new tokens, and is printed as that.
    expect(view({ m: claims(), w: wallet({ oldBalance: CENT }), late: limit(S) })).toMatchObject({ id: "D4", figure: { text: "<0.01" }, button: { kind: "send", action: "lateClaim", amount: CENT }, signs: [{ call: "approve", amount: CENT }, { call: "lateDepositAndClaim" }] });
    expect(view({ m: claims(), w: wallet({ oldBalance: S }), late: limit(CENT, CENT) })).toMatchObject({ id: "D5", button: { amount: CENT } });
    // One base unit under it does not.
    expect(view({ w: wallet({ oldBalance: S }), eligibility: { kind: "eligible", snapshotBalance: CENT - 1n, proof: [] } }).id).toBe("B11");
    expect(view({ w: wallet({ oldBalance: S }), eligibility: { kind: "eligible", snapshotBalance: CENT - 1n, proof: [] }, subject: { kind: "checked", address: HOLDER } }).id).toBe("B3");
    expect(minimumOf(18)).toBe(CENT);
    expect(minimumOf(6)).toBe(10_000n);
    expect(minimumOf(0)).toBe(1n);
  });

  test("the line under a waiting button names what is signed: the old tokens approved, never the claim's payout", () => {
    const old = { symbol: "KAIRO", decimals: 18 };
    const deposit = view({ w: wallet({ oldBalance: S }) });
    expect(stepLineOf(deposit, "approve", old)).toBe("Step 1 of 2: approve 421,112.09 KAIRO.");
    expect(stepLineOf(deposit, "send", old)).toBe("Step 2 of 2: deposit 421,112.09 KAIRO.");
    // D4: the card's figure is 362,032.10 new tokens; the approval is for the 421,112.09 old tokens moved.
    const d4 = view({ m: claims(), w: wallet({ oldBalance: S }), late: limit(S) });
    expect(d4.figure?.text).toBe("362,032.10");
    expect(stepLineOf(d4, "approve", old)).toBe("Step 1 of 2: approve 421,112.09 KAIRO.");
    expect(stepLineOf(d4, "send", old)).toBe("Step 2 of 2: claim.");
    // D5 and D8: limited by the balance check, and after an on-time claim.
    expect(stepLineOf(view({ m: claims(), w: wallet({ oldBalance: S }), late: limit(k(300_000n)) }), "approve", old)).toBe("Step 1 of 2: approve 300,000.00 KAIRO.");
    expect(stepLineOf(view({ m: claims(), w: wallet({ deposited: k(350_000n), claimed: true, oldBalance: k(71_112n, 9n) }), late: limit(S - k(350_000n)) }), "approve", old)).toBe("Step 1 of 2: approve 71,112.09 KAIRO.");
    // A send of one request has no line.
    const d1 = view({ m: claims(), w: wallet({ deposited: S, entitlement: 5n }) });
    expect(stepLineOf(d1, "approve", old)).toBeNull();
    expect(stepLineOf(d1, "send", old)).toBeNull();
  });

  test("the sentences and the start row print the same: no amount above zero reads as zero", () => {
    expect(view({ w: wallet({ deposited: 7n, oldBalance: S }) }).sentence).toBe("You've deposited <0.01 KAIRO so far.");
    // A snapshot balance under 0.01 is no snapshot balance, whatever the wallet holds now.
    expect(view({ w: wallet({ oldBalance: S }), eligibility: tiny })).toMatchObject({ id: "B11", figure: null, button: null });
    expect(view({ w: wallet({ oldBalance: 3n }), eligibility: tiny }).sentence).toBe("Only snapshot holders can deposit.");
    expect(view({ w: wallet(), eligibility: tiny })).toMatchObject({ id: "B11" });
    expect(rowLine(view(DUST["deposits, the wallet holds under 0.01"].in), { old: "KAIRO", fresh: null })).toBeNull();
    expect(rowLine(view(DUST["claims, a deposit under 0.01 is still claimed"].in), { old: "KAIRO", fresh: "KAIRO" })).toEqual({ prefix: "You can claim", amount: "<0.01", ticker: "KAIRO" });
    // Done states too: what was deposited, claimed or refunded. A deposit made from a snapshot balance under 0.01 is still said.
    expect(view({ w: wallet({ deposited: 9n }), eligibility: tiny })).toMatchObject({ id: "B8", figure: { raw: 9n, text: "<0.01" } });
    expect(view({ m: migrating(), w: wallet({ deposited: 9n }) })).toMatchObject({ id: "C1", figure: { text: "<0.01" } });
    expect(view({ m: cancelled(), w: wallet({ deposited: 9n, refunded: true }) })).toMatchObject({ id: "E2", figure: { text: "<0.01" } });
  });

  test("a true zero has no live button: the page shows the state that says why, as the contract would refuse it", () => {
    // deposit(0) reverts ZeroAmount: nothing in the wallet, or nothing left of the snapshot balance.
    expect(view({ w: wallet() })).toMatchObject({ id: "B10", button: null, headline: "This wallet holds no KAIRO right now" });
    expect(view({ w: wallet({ deposited: S, oldBalance: S }) })).toMatchObject({ id: "B8", button: null });
    // claim() reverts NothingToClaim on an entitlement of zero: a deposit too small to pay one base unit is not offered as a claim.
    const tiny = view({ m: claims({ rateWad: 1n }), w: wallet({ deposited: 3n, entitlement: 0n }) });
    expect(tiny.button?.kind).not.toBe("send");
    // lateDepositAndClaim reverts ZeroPayout: one base unit pays nothing at 75%.
    expect(latePayout(1n, RATE, 2_500).payout).toBe(0n);
    expect(view({ m: claims(), w: wallet({ oldBalance: 1n }), late: limit(S) })).toMatchObject({ id: "D9", button: { kind: "trade" }, headline: "This wallet has nothing to claim" });
    // refund() reverts NothingToRefund.
    expect(view({ m: cancelled(), w: wallet({ oldBalance: S }) })).toMatchObject({ id: "E3", button: null, sentence: "This wallet has nothing to take back." });
  });

  test("no state the resolver gives has a send for zero, or a figure above zero that reads as zero", () => {
    const inputs: Partial<ViewInput>[] = [...Object.values(CASES).map((c) => c.in), ...Object.values(DUST).map((c) => c.in)];
    for (const raw of [0n, 1n, 2n, 9n, 99n, CENT - 1n, CENT, S - 1n, S, S + 1n]) {
      for (const m of [open(), migrating(), claims(), cancelled(), ended()]) {
        inputs.push({ m, w: wallet({ oldBalance: raw }), late: limit(S) });
        inputs.push({ m, w: wallet({ deposited: raw, entitlement: (raw * m.rateWad) / E18 }), late: limit(S) });
        inputs.push({ m, w: wallet({ oldBalance: S, deposited: raw > S ? S : raw }), late: limit(raw) });
      }
    }
    let sends = 0;
    for (const i of inputs) {
      for (const subject of [{ kind: "connected", address: HOLDER }, { kind: "checked", address: HOLDER }] as const) {
        const v = view({ ...i, subject: i.subject ?? subject });
        if (v.button?.kind === "send") {
          sends++;
          expect(v.button.amount, v.id).toBeGreaterThan(0n);
          expect(v.button.disabled, v.id).toBeUndefined();
          expect(v.figure?.raw ?? 0n, v.id).toBeGreaterThan(0n);
        }
        if (v.figure && v.figure.raw > 0n) expect(v.figure.text, v.id).not.toMatch(/^[0.,]+$/);
        if (v.figure && v.figure.raw === 0n) expect(v.figure.text, v.id).toBe("0.00");
      }
    }
    expect(sends).toBeGreaterThan(40);
  });

  test("neverSendZero: a send for zero is drawn disabled with its reason and nothing to sign; anything else is untouched", () => {
    const live = view({ w: wallet({ oldBalance: S }) });
    expect(neverSendZero(live)).toBe(live);
    const zero = neverSendZero({ ...live, button: { kind: "send", action: "deposit", amount: 0n, text: "Deposit all" } });
    expect(zero.button).toEqual({ kind: "send", action: "deposit", amount: 0n, text: "Deposit all", disabled: true });
    expect(zero.note).toEqual({ text: "Nothing to send from this wallet." });
    expect(zero.signs).toEqual([]);
    // The start row prints no "You can deposit" for it.
    expect(rowLine(zero, { old: "KAIRO", fresh: null })).toBeNull();
    const connect = view({ subject: { kind: "none" }, w: null, eligibility: null });
    expect(neverSendZero(connect)).toBe(connect);
  });

  test("C4: while the pool migrates, a wallet in the snapshot that did not deposit and holds no KAIRO is told only that, never that it can or can't claim", () => {
    for (const m of [migrating(), open({ now: DEPOSIT_END })]) {
      const none = view({ m, w: wallet() });
      expect(none).toMatchObject({ id: "C4", stage: "migrating", label: { text: "Deposits are closed", tone: "plain" }, headline: "This wallet holds no KAIRO right now", sentence: null, figure: null, button: null, signs: [] });
      expect(JSON.stringify(none)).not.toContain("once available");
      expect(JSON.stringify(none)).not.toContain("Keep your");
      // Its limit is not fixed yet (it may hold tokens again by the balance check, or hold them in a liquidity position), so no "nothing to claim".
      expect(JSON.stringify(none)).not.toContain("nothing to claim");
      // The same while the balance-check files are missing, loading, unreachable or refused, and with a limit above 0: none of them says "nothing".
      for (const late of [{ kind: "no-checkpoint" }, { kind: "loading" }, { kind: "error" }, { kind: "refused", reason: "x" }, limit(S)] as LateState[]) {
        expect(view({ m, w: wallet(), late }), late.kind).toMatchObject({ id: "C4", headline: "This wallet holds no KAIRO right now" });
        expect(view({ m, w: wallet({ oldBalance: S }), late }), late.kind).toMatchObject({ id: "C2", headline: "You can claim here once available" });
      }
      // Under 0.01 in the wallet is still C4 (the 0.01 minimum); from 0.01 it is C2, with its own words.
      expect(view({ m, w: wallet({ oldBalance: 1n }) }).id).toBe("C4");
      expect(view({ m, w: wallet({ oldBalance: 10n ** 16n }) })).toMatchObject({ id: "C2", headline: "You can claim here once available", sentence: "Keep your KAIRO in this wallet until then." });
      // A depositor is C1 whatever it holds, and a wallet outside the snapshot is C3.
      expect(view({ m, w: wallet({ deposited: 1n }) }).id).toBe("C1");
      expect(view({ m, w: wallet(), eligibility: { kind: "not-in-snapshot" } }).id).toBe("C3");
      // A checked address gets the same answer, with the address field and no button.
      expect(view({ m, w: wallet(), subject: { kind: "checked", address: HOLDER } })).toMatchObject({ id: "C4", headline: "This wallet holds no KAIRO right now", button: null, show: { addressCheck: true } });
    }
  });

  test("C5: a limit of 0 from a balance check already on chain is 'nothing to claim', whatever the wallet holds now", () => {
    for (const m of [migrating(), open({ now: DEPOSIT_END })]) {
      for (const w of [wallet({ oldBalance: 1n }), wallet({ oldBalance: S }), wallet()]) {
        const v = view({ m, w, late: limit(0n, 0n) });
        expect(v).toMatchObject({ id: "C5", stage: "migrating", label: { text: "Deposits are closed", tone: "plain" }, headline: "This wallet has nothing to claim", sentence: null, figure: null, button: null, note: null, signs: [] });
        expect(JSON.stringify(v)).not.toContain("once available");
        expect(JSON.stringify(v)).not.toContain("Keep your");
      }
      // A depositor keeps C1 and a wallet outside the snapshot keeps C3; a checked address gets the same C5 with the address field.
      expect(view({ m, w: wallet({ deposited: 1n }), late: limit(0n, 0n) }).id).toBe("C1");
      expect(view({ m, w: wallet({ oldBalance: S }), eligibility: { kind: "not-in-snapshot" }, late: limit(0n, 0n) }).id).toBe("C3");
      expect(view({ m, w: wallet({ oldBalance: S }), late: limit(0n, 0n), subject: { kind: "checked", address: HOLDER } })).toMatchObject({ id: "C5", button: null, show: { addressCheck: true } });
      // Under 0.01 left of the limit is C5 too (the 0.01 minimum); from 0.01 it is C2.
      expect(view({ m, w: wallet({ oldBalance: S }), late: limit(1n, 1n) }).id).toBe("C5");
      expect(view({ m, w: wallet({ oldBalance: S }), late: limit(10n ** 16n, 10n ** 16n) }).id).toBe("C2");
    }
    // While deposits are open a balance check changes nothing.
    expect(view({ w: wallet({ oldBalance: S }), late: limit(0n, 0n) }).id).toBe("B4");
  });
});
