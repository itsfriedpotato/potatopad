import { expect, test } from "vitest";
import { PHASE_CANCELLED, PHASE_CLAIMING, PHASE_OPEN, proofFreeAction } from "./gating";
import { holderPanel } from "../views/panel";

const m = (o: Partial<{ phase: number; now: bigint; depositEnd: bigint; cancelGrace: bigint; burnAt: bigint }> = {}) => ({ phase: PHASE_CLAIMING, now: 100n, depositEnd: 50n, cancelGrace: 30n, burnAt: 1_000n, ...o });
const w = (o: Partial<{ deposited: bigint; claimed: boolean; refunded: boolean }> = {}) => ({ deposited: 5n, claimed: false, refunded: false, ...o });

test("page audit round 2, M-1: claim, refund and cancelStale need no snapshot file", () => {
  expect(proofFreeAction(m(), w())).toBe("claim");
  expect(proofFreeAction(m({ phase: PHASE_CANCELLED }), w())).toBe("refund");
  expect(proofFreeAction(m({ phase: PHASE_OPEN, now: 80n }), null)).toBe("cancelStale");
  expect(proofFreeAction(m({ phase: PHASE_OPEN, now: 79n }), w())).toBeNull();
  expect(proofFreeAction(m(), w({ claimed: true }))).toBeNull();
  expect(proofFreeAction(m({ now: 1_000n }), w())).toBeNull();
  expect(proofFreeAction(m({ phase: PHASE_CANCELLED }), w({ refunded: true }))).toBeNull();
});

test("page audit round 2, M-1: the panel offers the claim when the snapshot file failed, is refused, or hasn't loaded", () => {
  for (const snap of [{ snapshotError: "down" }, { eligibility: { kind: "refused", reason: "x" } as const }, { eligibility: { kind: "not-in-snapshot" } as const }, {}]) {
    const plan = holderPanel({ m: m(), w: w(), eligibility: null, snapshotError: null, ...snap });
    expect(plan.proofFree).toBe("claim");
  }
  // With a verified entry, the full action set is used instead.
  expect(holderPanel({ m: m(), w: w(), eligibility: { kind: "eligible", snapshotBalance: 5n, proof: [] }, snapshotError: null }).full).toBe(true);
});

test("page audit round 3, M-1: with only the owner check failing, the panel offers the claim and never deposit or late claim", () => {
  const plan = holderPanel({ m: m(), w: w(), eligibility: { kind: "eligible", snapshotBalance: 5n, proof: [] }, snapshotError: null, ownerProblem: "PENDING_OWNER: 0xabc" });
  expect(plan.full).toBe(false);
  expect(plan.proofFree).toBe("claim");
});
