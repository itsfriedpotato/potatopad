/** The holder panel's decision, pure (page audit round 2, M-1). Rendering is in Holder.tsx. */
import type { Eligibility } from "../lib/safety";
import { proofFreeAction, type GateMigration, type GateWallet, type ProofFreeAction } from "../lib/gating";

export interface PanelPlan {
  /** Render the snapshot-backed position and every action (deposit, late claim included). */
  full: boolean;
  /** Otherwise, the one action that needs no proof, if any, shown with the snapshot's state. */
  proofFree: ProofFreeAction | null;
  /** What to say about the snapshot when it can't back the full panel. */
  snapshotNote: { kind: "error" | "refused" | "not-in-snapshot" | "loading"; text?: string } | null;
}

export function holderPanel(a: { m: GateMigration; w: GateWallet | null; eligibility: Eligibility | null; snapshotError: string | null; ownerProblem?: string | null }): PanelPlan {
  // Page audit round 3, M-1: an owner-only refusal never gives the full panel (no deposit, no late claim), only the proof-free action.
  if (!a.ownerProblem && !a.snapshotError && a.eligibility?.kind === "eligible" && a.w) return { full: true, proofFree: null, snapshotNote: null };
  const snapshotNote: PanelPlan["snapshotNote"] = a.snapshotError
    ? { kind: "error", text: a.snapshotError }
    : !a.eligibility
      ? { kind: "loading" }
      : a.eligibility.kind === "refused"
        ? { kind: "refused", text: a.eligibility.reason }
        : a.eligibility.kind === "not-in-snapshot"
          ? { kind: "not-in-snapshot" }
          : { kind: "loading" };
  return { full: false, proofFree: proofFreeAction(a.m, a.w), snapshotNote };
}
