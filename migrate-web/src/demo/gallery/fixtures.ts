/**
 * The state gallery's fixtures (dev only, never built: this folder is under src/demo/, which a production build refuses, and this
 * module carries the demo marker). One entry per screen of the approved design, plus the states the design does not draw. Each entry is
 * the real input of the resolver (lib/view.ts) with the design's sample data (page 52, "Data in the mock"): nothing here says what a
 * screen shows, only what the chain, the files and the wallet would have said.
 */
import type { Address, Hex } from "viem";
import { PHASE } from "../../lib/abi";
import { RED } from "../../lib/copy";
import type { MigrationState, WalletState } from "../../lib/reads";
import type { Eligibility, SnapshotFile } from "../../lib/safety";
import type { Tab } from "../../lib/stage";
import type { LateState, StateId, ViewInput } from "../../lib/view";
import { DEMO_MARKER } from "../marker";

/** Carried by every gallery module so an emitted chunk that holds it fails the build (vite.config.ts, demoGuard). */
export const GALLERY_MARKER = DEMO_MARKER;

const E18 = 10n ** 18n;
/** A whole amount with cents, in 18 decimals. */
export const k = (whole: bigint, cents = 0n) => whole * E18 + cents * 10n ** 16n;

export const HOLDER = "0xDcAD33Fc4103C52e10c3c0258ee6f2550F5456F5" as Address;
export const OLD_TOKEN = "0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA" as Address;
export const NEW_TOKEN = "0xfbeEE6AF672c620DCafEa34B74ae5e81c245c1bD" as Address;
export const MIGRATION = "0xe7043B8095D51285734643E7a7811aDE60eF5F1D" as Address;
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
export const TX = `0x${"ab".repeat(32)}` as Hex;

/** The ticker a gallery build pins unless a fixture says otherwise: the design's. */
export const PINNED_TICKER = "KAIRO";

/** The holder's snapshot balance: 421,112.09 KAIRO. */
export const S = k(421_112n, 9n);
/** A rate that pays the design's 482,709.47 for 421,112.09 (the mock prints it as 1.1463; 0.8597 with proofs). */
export const RATE = (k(482_709n, 47n) * E18) / S + 1n;
export const ENTITLEMENT = (S * RATE) / E18;
/** An amount above zero and under a cent: 0.004200000000000001 KAIRO. Under the 0.01 minimum, so a wallet is not offered to move it. */
export const DUST = 4_200_000_000_000_001n;

const DAY = 86_400n;
const at = (y: number, month: number, d: number, h: number) => BigInt(Date.UTC(y, month - 1, d, h, 0) / 1000);
/** The example schedule. */
export const SNAPSHOT_AT = at(2026, 12, 1, 19);
export const DEPOSIT_END = at(2026, 12, 15, 19);
export const CANCELLED_AT = at(2026, 12, 10, 19);
export const BURN_AT = at(2027, 3, 17, 15);
/** 22,976.28 USDC, 6 decimals. */
export const USDC_MIGRATED = 22_976_280_000n;
/** 785.0M KAIRO eligible, 1,341 holders. */
export const FILE: SnapshotFile = { kind: "ok", holders: [], total: k(785_000_000n), count: 1_341 };

/** Deposits open, 10d 10h 23m 07s before they close, 181.3M deposited (23.1%). */
export function deposits(over: Partial<MigrationState> = {}): MigrationState {
  return {
    block: 100n, now: DEPOSIT_END - 10n * DAY - 37_387n, chainId: 5042, phase: PHASE.Open, owner: ZERO, portal: ZERO, oldToken: OLD_TOKEN, quoteToken: ZERO, sourcePool: ZERO, newToken: ZERO,
    depositDuration: 14n * DAY, claimDuration: 90n * DAY, cancelGrace: 30n * DAY, latePenaltyBps: 2_500, merkleRoot: `0x${"12".repeat(32)}`, snapshotBlock: 1n, snapshotUri: "", depositEnd: DEPOSIT_END, claimStart: 0n, burnAt: 0n,
    rateWad: 0n, totalDeposited: k(181_300_000n), withdrawnAmount: 0n, newTokenDeposited: 0n, outstanding: 0n, totalClaimed: 0n, totalRefunded: 0n, totalLateDeposited: 0n, totalLatePaid: 0n, totalPenaltyHeld: 0n, lateTotal: 0n,
    lateReserveInitial: 0n, lateReserve: 0n, eligibilityRoots: [], old: { symbol: "KAIRO", decimals: 18, rawSymbol: "KAIRO" }, fresh: null, ...over,
  };
}
/** Deposits have closed and the pool has not migrated yet: 392.5M deposited (50.0%). This is the stage the design draws (C1, C2). */
export const depositsClosed = (over: Partial<MigrationState> = {}) => deposits({ now: DEPOSIT_END + DAY, totalDeposited: k(392_500_000n), ...over });
/** One step on: the Argus Safe holds the deposits. From here nobody can cancel, so that question is no longer listed. */
export const migrating = (over: Partial<MigrationState> = {}) => deposits({ phase: PHASE.Withdrawn, now: DEPOSIT_END + DAY, totalDeposited: k(392_500_000n), withdrawnAmount: k(392_500_000n), ...over });
/** Claims open, 87d 03h 12m 42s left. */
export const claims = (over: Partial<MigrationState> = {}) =>
  deposits({
    phase: PHASE.Claiming, now: BURN_AT - 87n * DAY - 11_562n, claimStart: BURN_AT - 90n * DAY, burnAt: BURN_AT, rateWad: RATE, newToken: NEW_TOKEN, totalDeposited: k(392_500_000n), withdrawnAmount: k(392_500_000n),
    fresh: { symbol: "KAIRO", decimals: 18, rawSymbol: "KAIRO" }, lateReserve: k(900_000_000n), eligibilityRoots: [{ root: `0x${"34".repeat(32)}`, checkpointBlock: 2n, lateTotal: 0n }], ...over,
  });
/** The last 14 days: 09d 05h 45m 55s left. */
export const lastDays = () => claims({ now: BURN_AT - 9n * DAY - 20_755n });
export const ended = (over: Partial<MigrationState> = {}) => claims({ now: BURN_AT + DAY, ...over });
export const cancelled = (over: Partial<MigrationState> = {}) => deposits({ phase: PHASE.Cancelled, now: CANCELLED_AT + DAY, ...over });

export const wallet = (over: Partial<WalletState> = {}): WalletState => ({ address: HOLDER, oldBalance: 0n, oldAllowance: 0n, deposited: 0n, lateDeposited: 0n, entitlement: 0n, claimed: false, refunded: false, newBalance: 0n, ...over });
const eligible: Eligibility = { kind: "eligible", snapshotBalance: S, proof: [] };
const notInSnapshot: Eligibility = { kind: "not-in-snapshot" };
/** The balance-check files' answer for this wallet: the least it held before the pool migrated, and what of that is still unused. */
const limit = (max: bigint, used = 0n): LateState => ({ kind: "ok", limit: max, available: max > used ? max - used : 0n, capped: max < S, eligibility: [] });

const connected = { kind: "connected", address: HOLDER } as const;
const checked = { kind: "checked", address: HOLDER } as const;
/** The design's stand-in for an address that is not in the snapshot (page 10). */
const stranger = { kind: "checked", address: "0x1111111111111111111111111111111111111111" } as const;
const nobody = { kind: "none" } as const;

export function input(over: Partial<ViewInput> = {}): ViewInput {
  return { verdict: "ok", m: deposits(), subject: connected, wrongNetwork: false, w: wallet(), snapshot: { kind: "ok" }, eligibility: eligible, late: { kind: "loading" }, fresh: true, session: {}, ...over };
}

/** What the container overlays on a state: a send in flight, a failed send, an opened section. None of it changes the resolver's answer. */
export interface Overlay {
  busy?: boolean;
  /** The step line under the waiting button of a two-request send: the approval, or the send that follows it. */
  step?: "approve" | "send";
  error?: string;
  details?: boolean;
  question?: number;
  tip?: boolean;
  /** Burn what's left, opened (it is closed by default). */
  burn?: boolean;
  /** The wallet button's menu, opened. */
  menu?: boolean;
}

interface Base {
  /** What the gallery lists it as. */
  title: string;
  /** The design's page for this screen (pages/pNN.png), or null where the design draws none. */
  page: number | null;
  /** Its picture on the design's phone pages (44, 45), if it has one. */
  phonePage?: number;
  /** The ticker the build pins for the old token (VITE_OLD_TOKEN_TICKER). Left out: the design's, KAIRO. null: the build pins none. */
  ticker?: string | null;
}
export interface PageFixture extends Base {
  kind: "page";
  input: ViewInput;
  /** The resolver's id for this input. Overlays and opened sections keep the id of the state they sit on. */
  expect: StateId;
  /** The burn section's own state (it is not the card's). */
  burn?: "F2" | "F3";
  overlay?: Overlay;
  /** The file-level snapshot verdict the page has; the accepted file unless said otherwise. */
  file?: SnapshotFile | null;
  cancelledAt?: bigint | null;
  /** The USDC migrated the page has (the chain's figure, or the operator's setting). Left out: the design's 22,976.28. null: neither. */
  usdcMigrated?: bigint | null;
}
export interface StartFixture extends Base {
  kind: "start";
  tab: Tab;
  counts: Record<Tab, number>;
  /** The row of the active tab, as its migration's resolver input; null for an empty tab. */
  row: ViewInput | null;
  /** The row's personal line, as the design prints it; null when the row has none. */
  line: string | null;
}
export type Fixture = PageFixture | StartFixture;

const page = (title: string, pageNo: number | null, expect: StateId, over: Partial<ViewInput>, more: Partial<Omit<PageFixture, "kind" | "title" | "page" | "expect" | "input">> = {}): PageFixture => ({ kind: "page", title, page: pageNo, expect, input: input(over), ...more });

const canDeposit = { w: wallet({ oldBalance: S }) };
const canClaim = { m: claims(), w: wallet({ deposited: S, entitlement: ENTITLEMENT }) };

export const FIXTURES = {
  A1: { kind: "start", title: "Start, Live, wallet connected", page: 3, phonePage: 44, tab: "live", counts: { live: 1, claim: 0, ended: 0 }, row: input(canDeposit), line: "You can deposit 421,112.09 KAIRO" },
  A2: { kind: "start", title: "Start, Live, not connected", page: 4, tab: "live", counts: { live: 1, claim: 0, ended: 0 }, row: input({ subject: nobody, w: null, eligibility: null }), line: null },
  A3: { kind: "start", title: "Start, Claim", page: 5, tab: "claim", counts: { live: 0, claim: 1, ended: 0 }, row: input(canClaim), line: "You can claim 482,709.47 KAIRO" },
  A4: { kind: "start", title: "Start, Ended", page: 6, tab: "ended", counts: { live: 0, claim: 0, ended: 1 }, row: input({ m: ended() }), line: null },
  A5: { kind: "start", title: "Start, empty tab", page: 7, tab: "claim", counts: { live: 1, claim: 0, ended: 0 }, row: null, line: null },

  B1: page("Deposits open, not connected", 8, "B1", { subject: nobody, w: null, eligibility: null }, { phonePage: 44 }),
  B2: page("An address checked", 9, "B2", { subject: checked, ...canDeposit }),
  B3: page("A checked address not in the snapshot", 10, "B3", { subject: stranger, eligibility: notInSnapshot }),
  B4: page("Deposit", 11, "B4", canDeposit, { phonePage: 44 }),
  B5: page("Holds less than its snapshot balance", 12, "B5", { w: wallet({ oldBalance: k(350_000n) }) }),
  B6: page("Sending", 13, "B4", canDeposit, { overlay: { busy: true, step: "approve" } }),
  B7: page("Send failed", 14, "B4", canDeposit, { overlay: { error: RED.rejected } }),
  B8: page("Deposited", 15, "B8", { w: wallet({ deposited: S }), session: { depositTx: TX } }),
  B9: page("Deposited before, holds more now", 16, "B9", { w: wallet({ deposited: k(350_000n), oldBalance: k(500_000n) }) }),
  B10: page("In the snapshot, wallet empty", 17, "B10", {}),
  B11: page("Connected wallet not in the snapshot", 18, "B11", { eligibility: notInSnapshot }),
  B12: page("Wrong network", 19, "B12", { wrongNetwork: true }),
  B13: page("The page can't verify the migration", 20, "B13", { verdict: "hard" }),
  B14: page("Details and one question, opened", 21, "B4", canDeposit, { phonePage: 45, overlay: { details: true, question: 3 } }),

  C1: page("Migrating, deposited", 22, "C1", { m: depositsClosed(), w: wallet({ deposited: S }) }),
  C2: page("Migrating, did not deposit", 23, "C2", { m: depositsClosed(), w: wallet({ oldBalance: S }) }),

  D1: page("Claim", 24, "D1", canClaim, { phonePage: 45 }),
  D2: page("Claim, sending", 25, "D1", canClaim, { overlay: { busy: true } }),
  D3: page("Claimed", 26, "D3", { m: claims(), w: wallet({ deposited: S, claimed: true }), session: { claimTx: TX } }, { phonePage: 45 }),
  D4: page("Claim for a wallet that did not deposit", 27, "D4", { m: claims(), w: wallet({ oldBalance: S }), late: limit(S) }),
  D5: page("The same, limited by the balance check", 28, "D5", { m: claims(), w: wallet({ oldBalance: S }), late: limit(k(300_000n)) }),
  D6: page("Limit 0: nothing to claim (not a screen of its own, shows D9)", 28, "D9", { m: claims(), w: wallet({ oldBalance: S }), late: limit(0n) }),
  D7: page("Claimed with the balance check", 29, "D7", { m: claims(), w: wallet({ lateDeposited: S }), late: limit(S, S), session: { lateTx: TX } }),
  D8: page("Claimed, and still holds old tokens", 30, "D8", { m: claims(), w: wallet({ deposited: k(350_000n), claimed: true, oldBalance: k(71_112n, 9n) }), late: limit(S, k(350_000n)) }),
  D9: page("Nothing to claim", 31, "D9", { m: claims(), eligibility: notInSnapshot, w: wallet({ oldBalance: S }) }),
  D10: page("Claims open, not connected", 32, "D10", { m: claims(), subject: nobody, w: null, eligibility: null }),
  D11: page("An address checked during claims", 33, "D11", { ...canClaim, subject: checked }),
  D13: page("Last 14 days", 34, "D1", { m: lastDays(), w: wallet({ deposited: S, entitlement: ENTITLEMENT }) }),
  D14: page("Details, opened during claims", 35, "D1", canClaim, { overlay: { details: true } }),
  D15: page("Almost ready", 36, "D15", { m: claims(), w: wallet({ oldBalance: S }), late: { kind: "loading" } }),
  D16: page("Nothing left", 37, "D16", { m: claims({ lateReserve: k(1n) }), w: wallet({ oldBalance: S }), late: limit(S) }),

  E1: page("Refund", 38, "E1", { m: cancelled(), w: wallet({ deposited: S }) }, { cancelledAt: CANCELLED_AT }),
  E2: page("Refunded", 39, "E2", { m: cancelled(), w: wallet({ deposited: S, refunded: true, oldBalance: S }), session: { refundTx: TX } }, { cancelledAt: CANCELLED_AT }),
  E3: page("Cancelled, nothing deposited", 40, "E3", { m: cancelled(), w: wallet({ oldBalance: S }) }, { cancelledAt: CANCELLED_AT }),

  F1: page("Ended", 41, "F1", { m: ended() }, { burn: "F2" }),
  F2: page("Burn what's left, opened", 42, "F1", { m: ended() }, { burn: "F2", overlay: { burn: true } }),
  F3: page("Burned", 43, "F1", { m: ended({ phase: PHASE.Burned }), session: { burnTx: TX } }, { burn: "F3", overlay: { burn: true } }),

  TIP: page("The tooltip on Deposits are final.", 46, "B4", canDeposit, { overlay: { tip: true } }),
  MENU: page("The wallet button's menu (not drawn in the design)", null, "B4", canDeposit, { overlay: { menu: true } }),
  CW: page("Migrating, after the Argus Safe took the deposits (not drawn: one question fewer)", null, "C1", { m: migrating(), w: wallet({ deposited: S }) }),
  C0: page("Migrating, not connected (not drawn)", null, "C0", { m: migrating(), subject: nobody, w: null, eligibility: null }),
  C3: page("Migrating, wallet not in the snapshot (not drawn)", null, "C3", { m: migrating(), eligibility: notInSnapshot }),
  E0: page("Cancelled, not connected (not drawn)", null, "E0", { m: cancelled(), subject: nobody, w: null, eligibility: null }, { cancelledAt: CANCELLED_AT }),
  STOP: page("Owner check failed: nothing that needs a proof is offered (not drawn)", null, "STOP", { verdict: "ownerOnly", ...canDeposit }),
  B13A: page("The page can't verify the migration, and the build pins no ticker (not drawn)", null, "B13", { verdict: "hard" }, { ticker: null }),
  C4: page("Migrating, did not deposit and holds no old tokens right now (not drawn)", null, "C4", { m: depositsClosed() }),
  C5: page("Migrating, did not deposit, limit already 0 by the balance check: nothing to claim (not drawn)", null, "C5", { m: migrating({ eligibilityRoots: [{ root: `0x${"34".repeat(32)}`, checkpointBlock: 2n, lateTotal: 0n }] }), w: wallet({ oldBalance: S }), late: limit(0n) }),
  B6B: page("Sending, the second request: the deposit itself (not drawn)", null, "B4", canDeposit, { overlay: { busy: true, step: "send" } }),
  D4B: page("Claim for a wallet that did not deposit, sending: the approval names the old tokens (not drawn)", null, "D4", { m: claims(), w: wallet({ oldBalance: S }), late: limit(S) }, { overlay: { busy: true, step: "approve" } }),
  D4C: page("The same, the second request: the claim (not drawn)", null, "D4", { m: claims(), w: wallet({ oldBalance: S }), late: limit(S) }, { overlay: { busy: true, step: "send" } }),
  B5A: page("The wallet holds under 0.01: nothing to deposit, the 0.01 minimum (not drawn)", null, "B10", { w: wallet({ oldBalance: DUST }) }),
  B9A: page("Deposited before, under 0.01 left to deposit: deposited, the 0.01 minimum (not drawn)", null, "B8", { w: wallet({ deposited: S - DUST, oldBalance: k(500_000n) }) }),
  D1A: page("Claim, under 0.01: deposited tokens have no minimum (not drawn)", null, "D1", { m: claims(), w: wallet({ deposited: DUST, entitlement: (DUST * RATE) / E18 }) }),
  D4A: page("A wallet that did not deposit and holds under 0.01: nothing to claim, the 0.01 minimum (not drawn)", null, "D9", { m: claims(), w: wallet({ oldBalance: DUST }), late: limit(S) }),
  D8A: page("Claimed, and still holds under 0.01 of the old token: claimed, the 0.01 minimum (not drawn)", null, "D3", { m: claims(), w: wallet({ deposited: k(350_000n), claimed: true, oldBalance: DUST }), late: limit(S, k(350_000n)) }),
  A1A: { kind: "start", title: "Start, Live, the wallet holds under 0.01: no amount on the row (not drawn)", page: null, tab: "live", counts: { live: 1, claim: 0, ended: 0 }, row: input({ w: wallet({ oldBalance: DUST }) }), line: null },
  A6: { kind: "start", title: "Start, a migration the page can't verify: its address in full (not drawn)", page: null, tab: "live", counts: { live: 1, claim: 0, ended: 0 }, row: input({ verdict: "hard", subject: nobody, w: null, eligibility: null }), line: null },
  D14A: page("Details during claims, the USDC migrated neither found on chain nor set (not drawn)", null, "D1", canClaim, { overlay: { details: true }, usdcMigrated: null }),
  WAIT: page("Reading the chain (not drawn)", null, "WAIT", { verdict: "checking", m: null, w: null, eligibility: null, snapshot: { kind: "loading" } }, { file: null }),
  NEW: page("Before deposits open (not drawn)", null, "NEW", { m: deposits({ phase: PHASE.Created, depositEnd: 0n, totalDeposited: 0n }) }),
} as const satisfies Record<string, Fixture>;

export type GalleryId = keyof typeof FIXTURES;
export const GALLERY_IDS = Object.keys(FIXTURES) as GalleryId[];
/** The design's own screens (pages 3 to 46), in its order. */
export const DESIGN_IDS = GALLERY_IDS.filter((id) => FIXTURES[id].page !== null);
/** The design's phone pages (44, 45). */
export const PHONE_IDS = GALLERY_IDS.filter((id) => (FIXTURES[id] as Fixture).phonePage !== undefined);
export const fixtureOf = (id: string): Fixture | null => ((GALLERY_IDS as string[]).includes(id) ? (FIXTURES[id as GalleryId] as Fixture) : null);
