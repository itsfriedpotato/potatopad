/**
 * What the holder view may offer, decided apart from rendering so it is unit-tested (page audit round 2, M-1).
 *
 * deposit and lateDepositAndClaim need the wallet's leaf and proof, so they need a verified snapshot file. claim(), refund() and
 * cancelStale() take no proof (ArgusMigration.sol: claim, refund, cancelStale), so a missing, unreachable or refused snapshot file
 * must never hide them: a depositor who can't claim before burnAt loses their new tokens to the burn.
 */
export type ProofFreeAction = "claim" | "refund" | "cancelStale";

export interface GateMigration {
  phase: number;
  now: bigint;
  depositEnd: bigint;
  cancelGrace: bigint;
  burnAt: bigint;
}
export interface GateWallet {
  deposited: bigint;
  claimed: boolean;
  refunded: boolean;
}

export const PHASE_OPEN = 1;
export const PHASE_CLAIMING = 3;
export const PHASE_CANCELLED = 5;

/** The action this wallet can take without any snapshot file, or null. */
export function proofFreeAction(m: GateMigration, w: GateWallet | null): ProofFreeAction | null {
  if (m.phase === PHASE_OPEN && m.now >= m.depositEnd + m.cancelGrace) return "cancelStale";
  if (!w) return null;
  if (m.phase === PHASE_CANCELLED && w.deposited > 0n && !w.refunded) return "refund";
  if (m.phase === PHASE_CLAIMING && m.now < m.burnAt && w.deposited > 0n && !w.claimed) return "claim";
  return null;
}
