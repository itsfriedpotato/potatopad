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

/**
 * M1.9: burnAll() (ArgusMigration.sol: burnAll) is open to anyone, in Claiming, once block.timestamp >= burnAt. It takes no proof
 * and gives nobody anything: every old and new token left in the contract goes to the burn address. Before burnAt the page refuses
 * it with a sentence instead of offering a button.
 */
export type BurnAllGate = { kind: "open" } | { kind: "early"; burnAt: bigint } | null;

export function burnAllGate(m: { phase: number; now: bigint; burnAt: bigint }): BurnAllGate {
  if (m.phase !== PHASE_CLAIMING) return null;
  return m.now >= m.burnAt ? { kind: "open" } : { kind: "early", burnAt: m.burnAt };
}

/**
 * The refusal before burnAt, in a plain sentence. `whenUtc` is burnAt formatted as UTC. "Nothing was sent." only follows a click
 * (page audit M1.9 round 1, L-1): shown beside the claim button with no click, it would read as if the claim had failed.
 */
export function burnAllEarlySentence(whenUtc: string, afterClick = false): string {
  return `Nothing can be burned yet: the claim window is open until ${whenUtc}, and depositors and late claimers can still claim. After that, anyone can burn what is left.${afterClick ? " Nothing was sent." : ""}`;
}
