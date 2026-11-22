/**
 * The design's stages, from the contract's phase and the chain's clock. Pure, so every screen and the start list agree.
 *
 * Contract phases (ArgusMigration.sol): Created 0, Open 1, Withdrawn 2, Claiming 3, Burned 4, Cancelled 5.
 *   deposits   Open and now < depositEnd
 *   migrating  Open and now >= depositEnd, or Withdrawn
 *   claims     Claiming and now < burnAt
 *   ended      Claiming and now >= burnAt, or Burned
 *   cancelled  Cancelled
 *   created    Created (before deposits open; the design has no screen for it)
 */
import { PHASE } from "./abi";

export type Stage = "created" | "deposits" | "migrating" | "claims" | "ended" | "cancelled";

export interface StageFacts {
  phase: number;
  now: bigint;
  depositEnd: bigint;
  burnAt: bigint;
}

/** The warning starts this long before the burn (v1's rule, moved here from Holder.tsx). */
export const BURN_WARNING_SECONDS = 14n * 86_400n;

export function stageOf(m: StageFacts): Stage {
  if (m.phase === PHASE.Open) return m.now < m.depositEnd ? "deposits" : "migrating";
  if (m.phase === PHASE.Withdrawn) return "migrating";
  if (m.phase === PHASE.Claiming) return m.now < m.burnAt ? "claims" : "ended";
  if (m.phase === PHASE.Burned) return "ended";
  if (m.phase === PHASE.Cancelled) return "cancelled";
  return "created";
}

/** Claims are open and 14 days or less remain. `now` may be the running chain clock (lib/clock.ts); it defaults to the last read. */
export function urgent(m: StageFacts, now: bigint = m.now): boolean {
  return stageOf({ ...m, now }) === "claims" && m.burnAt - now <= BURN_WARNING_SECONDS;
}

/** Start screen tabs: Live holds deposits and migrating, Claim holds claims, Ended holds ended and cancelled. Created is not listed. */
export type Tab = "live" | "claim" | "ended";
export function tabOf(stage: Stage): Tab | null {
  if (stage === "deposits" || stage === "migrating") return "live";
  if (stage === "claims") return "claim";
  if (stage === "ended" || stage === "cancelled") return "ended";
  return null;
}
