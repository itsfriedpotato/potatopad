/** The page around the wallet card, from one read: the design's own numbers and dates (pages 3 to 46, and "Data in the mock"). */
import { describe, expect, test } from "vitest";
import { getAddress, type Address } from "viem";
import { buildTree, snapshotFile } from "../../e2e/merkle";
import { PHASE } from "./abi";
import { checkpointCount, eligibilityOf, isReadable, lateStateOf, snapshotFileOf, snapshotStateOf, verdictKind } from "./late-state";
import { CANT_VERIFY_PAGE, eligibleOf, pageData, type PageFacts } from "./page-data";
import type { MigrationState } from "./reads";
import type { SnapshotFile } from "./safety";

const E18 = 10n ** 18n;
const OLD = "0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA" as Address;
const NEW = "0xfbeEE6AF672c620DCafEa34B74ae5e81c245c1bD" as Address;
const MIGRATION = "0xe7043B8095D51285734643E7a7811aDE60eF5F1D" as Address;
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const DAY = 86_400n;
const SNAPSHOT_AT = BigInt(Date.UTC(2026, 11, 1, 19, 0) / 1000);
const DEPOSIT_END = BigInt(Date.UTC(2026, 11, 15, 19, 0) / 1000);
const BURN_AT = BigInt(Date.UTC(2027, 2, 17, 15, 0) / 1000);
const CANCELLED_AT = BigInt(Date.UTC(2026, 11, 10, 8, 0) / 1000);
const ELIGIBLE = 785_000_000n * E18;
/** A verified file with the design's eligible total and holder count. */
const FILE: SnapshotFile = { kind: "ok", holders: [], total: ELIGIBLE, count: 1_341 };

function migration(over: Partial<MigrationState> = {}): MigrationState {
  return {
    block: 100n, now: DEPOSIT_END - 10n * DAY - 10n * 3_600n - 23n * 60n - 7n, chainId: 5042, phase: PHASE.Open, owner: ZERO, portal: ZERO, oldToken: OLD, quoteToken: ZERO, sourcePool: ZERO, newToken: ZERO,
    depositDuration: 14n * DAY, claimDuration: 90n * DAY, cancelGrace: 30n * DAY, latePenaltyBps: 2_500, merkleRoot: `0x${"12".repeat(32)}`, snapshotBlock: 1n, snapshotUri: "", depositEnd: DEPOSIT_END, claimStart: 0n, burnAt: 0n,
    rateWad: 0n, totalDeposited: 181_300_000n * E18, withdrawnAmount: 0n, newTokenDeposited: 0n, outstanding: 0n, totalClaimed: 0n, totalRefunded: 0n, totalLateDeposited: 0n, totalLatePaid: 0n, totalPenaltyHeld: 0n, lateTotal: 0n,
    lateReserveInitial: 0n, lateReserve: 0n, eligibilityRoots: [], old: { symbol: "KAIRO", decimals: 18, rawSymbol: "KAIRO" }, fresh: null, ...over,
  };
}
const half = { totalDeposited: 392_500_000n * E18 };
const claiming = (over: Partial<MigrationState> = {}) => migration({ ...half, phase: PHASE.Claiming, now: BURN_AT - 87n * DAY, burnAt: BURN_AT, rateWad: 1_146_300_000_000_000_000n, newToken: NEW, fresh: { symbol: "KAIRO", decimals: 18, rawSymbol: "KAIRO" }, ...over });
const facts = (m: MigrationState, over: Partial<PageFacts> = {}): PageFacts => ({ m, migration: MIGRATION, file: FILE, snapshotAt: SNAPSHOT_AT, cancelledAt: null, usdcMigrated: 22_976_280_000n, ...over });
const steps = (d: ReturnType<typeof pageData>) => d.steps?.map((s) => `${s.caption}|${s.state}`);

describe("the page around the wallet card, per stage", () => {
  test("deposits open: the live share, the countdown to depositEnd, five questions, the short Details", () => {
    const d = pageData(facts(migration()));
    expect(d).toMatchObject({ stage: "deposits", tab: "live", badge: { text: "Deposits open", dot: "green" }, countdown: { target: DEPOSIT_END, label: "until deposits close", urgent: false }, closed: null });
    expect(steps(d)).toEqual(["Until Dec 15|active", "After deposits close|idle", "For 90 days|idle"]);
    expect(d.progress).toEqual({ label: "Deposited so far", share: "23.1", fraction: 0.2309, amounts: "181.3M of 785.0M KAIRO", holders: "1.34K" });
    expect(d.details).toEqual({ rows: [{ label: "Snapshot", value: "Dec 1, 19:00 UTC" }], contracts: [{ label: "Old contract", address: OLD }, { label: "Migration contract", address: MIGRATION }] });
    expect(d.questions).toHaveLength(5);
    expect(d.questions[3].a).toContain("at 75% of the depositors' rate");
  });
  test("migrating: the final share, no countdown, four questions with the cancel date; three once the deposits are withdrawn", () => {
    const d = pageData(facts(migration({ ...half, now: DEPOSIT_END + DAY })));
    expect(d).toMatchObject({ stage: "migrating", tab: "live", badge: { text: "Migrating", dot: "lilac" }, countdown: null });
    expect(steps(d)).toEqual(["Closed Dec 15|done", "In progress|active", "For 90 days|idle"]);
    expect(d.progress).toEqual({ label: "Deposited", share: "50.0", fraction: 0.5, amounts: "392.5M of 785.0M KAIRO", holders: "1.34K" });
    expect(d.questions.map((q) => q.q)).toEqual(["When can I claim?", "Who holds the funds while the pool migrates?", "What if the pool never migrates?", "I didn't deposit. Can I still claim?"]);
    expect(d.questions[2].a).toBe("If it hasn't by Jan 14, 19:00 UTC, anyone can cancel it and every depositor is refunded.");
    // The withdrawal doesn't reduce totalDeposited, so the card still shows the final share; and nobody can cancel any more.
    const withdrawn = pageData(facts(migration({ ...half, phase: PHASE.Withdrawn, now: DEPOSIT_END + DAY, withdrawnAmount: half.totalDeposited })));
    expect(withdrawn.progress?.share).toBe("50.0");
    expect(withdrawn.questions.map((q) => q.q)).toEqual(["When can I claim?", "Who holds the funds while the pool migrates?", "I didn't deposit. Can I still claim?"]);
  });
  test("claims open: no progress card, the countdown to burnAt, the long Details, three questions with the date and the rate", () => {
    const d = pageData(facts(claiming()));
    expect(d).toMatchObject({ stage: "claims", tab: "claim", badge: { text: "Claims open", dot: "green" }, countdown: { target: BURN_AT, label: "left to claim", urgent: false }, progress: null, share: { text: "50.0", fraction: 0.5 } });
    expect(steps(d)).toEqual(["50.0% deposited|done", "23.0K USDC|done", "Until Mar 17|active"]);
    expect(d.details).toEqual({
      rows: [
        { label: "Deposited", value: "392.5M KAIRO" },
        { label: "Eligible", value: "785.0M KAIRO" },
        { label: "Holders in the snapshot", value: "1,341" },
        { label: "Snapshot", value: "Dec 1, 19:00 UTC" },
        { label: "Migrated", value: "22,976.28 USDC" },
        { label: "Rate", value: "1.1463 new per old KAIRO" },
      ],
      contracts: [{ label: "Old contract", address: OLD }, { label: "New contract", address: NEW }, { label: "Migration contract", address: MIGRATION }],
    });
    expect(d.questions.map((q) => q.a)).toEqual([
      "Yes. Unclaimed tokens are burned on Mar 17, 15:00 UTC.",
      "Your deposit times the rate: 1.1463 new for each old KAIRO.",
      "Yes, if this wallet was in the snapshot. You get 75% of the depositors' rate, for the KAIRO this wallet kept until the pool migrated.",
    ]);
  });
  test("the last 14 days of claims: the countdown is urgent", () => {
    expect(pageData(facts(claiming({ now: BURN_AT - 14n * DAY }))).countdown?.urgent).toBe(true);
    expect(pageData(facts(claiming({ now: BURN_AT - 14n * DAY - 1n }))).countdown?.urgent).toBe(false);
  });
  test("ended: no countdown, 'Closed Mar 17', every step done, Details, no questions", () => {
    for (const m of [claiming({ now: BURN_AT }), claiming({ now: BURN_AT + DAY, phase: PHASE.Burned })]) {
      const d = pageData(facts(m));
      expect(d).toMatchObject({ stage: "ended", tab: "ended", badge: { text: "Ended", dot: "grey" }, countdown: null, closed: "Closed Mar 17", progress: null, questions: [] });
      expect(steps(d)).toEqual(["50.0% deposited|done", "23.0K USDC|done", "Closed Mar 17|done"]);
      expect(d.details.rows).toHaveLength(6);
    }
  });
  test("cancelled: grey steps with the cancel date, the short Details, no questions, under Ended", () => {
    const d = pageData(facts(migration({ phase: PHASE.Cancelled }), { cancelledAt: CANCELLED_AT }));
    expect(d).toMatchObject({ stage: "cancelled", tab: "ended", badge: { text: "Cancelled", dot: "grey" }, countdown: null, progress: null, questions: [] });
    expect(steps(d)).toEqual(["Cancelled Dec 10|idle", "Not migrated|idle", "No claim|idle"]);
    expect(d.details.rows).toEqual([{ label: "Snapshot", value: "Dec 1, 19:00 UTC" }]);
  });
  test("before deposits open: not listed, no badge, no steps", () => {
    expect(pageData(facts(migration({ phase: PHASE.Created, depositEnd: 0n }), { file: null }))).toMatchObject({ stage: "created", tab: null, badge: null, countdown: null, steps: null, progress: null, questions: [] });
  });
});

describe("nothing is made up", () => {
  test("until the snapshot file is verified there is no share, no totals and no holder count; a refused file gives none either", () => {
    for (const file of [null, { kind: "refused", reason: "x" } as SnapshotFile]) {
      const d = pageData(facts(migration(), { file }));
      expect(d.progress).toBeNull();
      expect(d.share).toBeNull();
      const c = pageData(facts(claiming(), { file }));
      expect(c.details.rows.map((r) => r.label)).toEqual(["Deposited", "Snapshot", "Migrated", "Rate"]);
      expect(steps(c)?.[0]).toBe("Closed Dec 15|done");
      expect(eligibleOf(file)).toBeNull();
    }
  });
  test("the USDC migrated, the snapshot time and the cancel date are left out until known", () => {
    const c = pageData(facts(claiming(), { usdcMigrated: null, snapshotAt: null }));
    expect(steps(c)?.[1]).toBe("Migrated|done");
    expect(c.details.rows.map((r) => r.label)).toEqual(["Deposited", "Eligible", "Holders in the snapshot", "Rate"]);
    expect(steps(pageData(facts(migration({ phase: PHASE.Cancelled }))))?.[0]).toBe("Cancelled|idle");
    expect(steps(pageData(facts(claiming(), { usdcMigrated: 23_000_000_000n })))?.[1]).toBe("23.0K USDC|done");
  });
  test("the share is the contract's penalty and the rate uses each token's own decimals", () => {
    expect(pageData(facts(migration({ latePenaltyBps: 3_000 }))).questions[3].a).toContain("at 70% of");
    const six = pageData(facts(claiming({ rateWad: 15n * 10n ** 29n, old: { symbol: "OLD6", decimals: 6 }, totalDeposited: 5_000_000n * 10n ** 6n }), { file: { kind: "ok", holders: [], total: 10_000_000n * 10n ** 6n, count: 12 } }));
    expect(six.details.rows.find((r) => r.label === "Rate")?.value).toBe("1.5000 new per old OLD6");
    expect(six.details.rows.find((r) => r.label === "Deposited")?.value).toBe("5.0M OLD6");
    expect(six.share?.text).toBe("50.0");
  });
  test("a page that can't be verified shows nothing read from the contract", () => {
    expect(CANT_VERIFY_PAGE).toEqual({ badge: { text: "Can't verify", dot: "red" }, countdown: null, steps: null, progress: null, details: null, questions: [] });
  });
});

describe("the resolver's inputs, each from v1's own function", () => {
  const a = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
  const entries = [{ address: a(0xa11ce), balance: 1_000n * E18 }, { address: a(0xb0b), balance: 5n }];
  const tree = buildTree(entries);
  const text = snapshotFile({ chainId: 5042, token: OLD, snapshotBlock: 300n, entries, totalSupply: 10n ** 30n, pool: a(0x900), positionManager: a(0x901) });
  const m = claiming({ merkleRoot: tree.root, snapshotBlock: 300n, eligibilityRoots: [{ root: `0x${"34".repeat(32)}`, checkpointBlock: 400n, lateTotal: 1n }] });

  test("the verdict: checking, ok, owner-only, hard; only ok and owner-only may read", () => {
    expect(verdictKind(null)).toBe("checking");
    expect(verdictKind({ ok: true })).toBe("ok");
    expect(verdictKind({ ok: false, reason: "pending owner", ownerOnly: true })).toBe("ownerOnly");
    expect(verdictKind({ ok: false, reason: "not the pinned build" })).toBe("hard");
    expect(verdictKind({ ok: false, reason: "couldn't be read", transient: true })).toBe("hard");
    expect([null, { ok: true as const }, { ok: false as const, reason: "x", ownerOnly: true }, { ok: false as const, reason: "x" }].map(isReadable)).toEqual([false, true, true, false]);
  });
  test("the snapshot: loading, unreachable, refused or ok, with no wallet needed; then one address's entry", () => {
    expect(snapshotFileOf(null, text)).toBeNull();
    expect(snapshotFileOf(m, null)).toBeNull();
    const file = snapshotFileOf(m, text);
    expect(eligibleOf(file)).toEqual({ total: 1_000n * E18 + 5n, count: 2 });
    expect(snapshotStateOf(null, null)).toEqual({ kind: "loading" });
    expect(snapshotStateOf(file, null)).toEqual({ kind: "ok" });
    expect(snapshotStateOf(file, "The snapshot file couldn't be loaded: 503")).toEqual({ kind: "error", text: "The snapshot file couldn't be loaded: 503" });
    const bad = snapshotFileOf({ ...m, snapshotBlock: 301n }, text);
    expect(snapshotStateOf(bad, null).kind).toBe("refused");
    expect(eligibilityOf(file, m, null)).toBeNull();
    expect(eligibilityOf(null, m, entries[0].address)).toBeNull();
    expect(eligibilityOf(file, m, entries[0].address)).toEqual({ kind: "eligible", snapshotBalance: entries[0].balance, proof: tree.proofOf(entries[0].address) });
    expect(eligibilityOf(file, m, a(0x5555))).toEqual({ kind: "not-in-snapshot" });
    // "Not in the snapshot" is never said of a refused file.
    expect(eligibilityOf(bad, m, a(0x5555))?.kind).toBe("refused");
  });
  test("the balance checks, in v1's order: none on chain yet, unreachable, loading, then v1's lateLimit (which refuses a bad file)", () => {
    const eligible = { kind: "eligible" as const, snapshotBalance: entries[0].balance, proof: [] };
    const w = { deposited: 0n, lateDeposited: 0n };
    const base = { m, migration: MIGRATION, subject: entries[0].address, w, eligibility: eligible, checkpoints: null, checkpointError: null };
    expect(lateStateOf({ ...base, m: { ...m, eligibilityRoots: [] }, checkpointError: "x" })).toEqual({ kind: "no-checkpoint" });
    expect(lateStateOf({ ...base, checkpointError: "The balance check couldn't be loaded: 503" })).toEqual({ kind: "error" });
    expect(lateStateOf(base)).toEqual({ kind: "loading" });
    expect(lateStateOf({ ...base, checkpoints: ["not a checkpoint file"] }).kind).toBe("refused");
    expect(lateStateOf({ ...base, checkpoints: [] }).kind).toBe("refused");
    // Nothing is worked out without a position and a verified entry.
    for (const over of [{ w: null }, { subject: null }, { eligibility: null }, { eligibility: { kind: "not-in-snapshot" as const } }, { m: null }]) expect(lateStateOf({ ...base, checkpoints: ["x"], ...over })).toEqual({ kind: "loading" });
  });
  test("the balance-check files are asked for from the close of deposits, one per on-chain root, and not before or after", () => {
    const roots = [{ root: `0x${"34".repeat(32)}` as const, checkpointBlock: 5n, lateTotal: 0n }, { root: `0x${"56".repeat(32)}` as const, checkpointBlock: 6n, lateTotal: 0n }];
    const at = (over: Partial<MigrationState>) => checkpointCount(migration({ eligibilityRoots: roots, ...over }));
    expect(checkpointCount(null)).toBe(0);
    // Deposits open: a root may already be on chain, and it is not downloaded.
    expect(at({ phase: PHASE.Open })).toBe(0);
    expect(at({ phase: PHASE.Created })).toBe(0);
    // Migrating, both ways the stage is reached: this is where a limit of 0 is first known.
    expect(at({ phase: PHASE.Open, now: DEPOSIT_END })).toBe(2);
    expect(at({ phase: PHASE.Withdrawn, now: DEPOSIT_END + DAY })).toBe(2);
    expect(at({ phase: PHASE.Claiming, now: BURN_AT - DAY, burnAt: BURN_AT })).toBe(2);
    expect(at({ phase: PHASE.Cancelled })).toBe(0);
    expect(at({ phase: PHASE.Burned })).toBe(0);
    expect(checkpointCount(migration({ phase: PHASE.Withdrawn, eligibilityRoots: [] }))).toBe(0);
  });
});
