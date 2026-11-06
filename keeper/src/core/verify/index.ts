/**
 * Per-action event verification (GK-PRD R-SND-3b).
 *
 * A green receipt proves only that the transaction did not revert. It does not
 * prove the action did anything: a failure-tolerant Multicall3 batch succeeds
 * when every inner call fails, and a `collect()` with nothing to collect
 * succeeds and pays nothing. 721 Portal 8 actions were lost that way.
 *
 * So every action kind DECLARES the event(s) that prove it, per target, and the
 * sender refuses an action that declares none (deny by default). After the
 * receipt, each requirement must be matched by its own log. The verdicts:
 *
 *   proved    every requirement matched
 *   partial   some matched: the unmatched targets are re-queued
 *   no-proof  the tx was INCLUDED AND SUCCEEDED but no requirement matched.
 *             The silent no-op. A distinct outcome, and it raises an alert.
 *   reverted  receipt status 0
 *   cancel    our own 0-value self-send that filled a nonce; proves nothing by design
 */

export interface ProofRequirement {
  /** The target this event proves (a target id from the planner). */
  target: string;
  /** The emitting contract. */
  address: string;
  topic0: string;
  /** Exact count of ABI uint256 data words; at least one must be positive. */
  nonzeroDataWords?: number;
  /** Durable module-specific proof descriptor; interpreted only by its registered verifier. */
  semantic?: string;
  /** Optional filters on topic1..topic3; null matches anything. */
  topics?: (string | null)[];
}

export type Verdict = "proved" | "partial" | "no-proof" | "reverted" | "cancel";

export interface ReceiptLike {
  status: string; // "0x1" | "0x0"
  blockNumber: string;
  logs: { address: string; topics: string[]; data?: string }[];
  /** Day-one D1 item 2: revert reason/data captured from a reverting simulation, for alert payloads. */
  revert?: string;
  /**
   * Day-one D1 item 6: set ONLY by the P9 eth_call fallback when no endpoint serves eth_simulateV1
   * (spec §8.4). An eth_call cannot return the proving logs, so a non-reverting fallback receipt is
   * accepted as proof in degraded mode. Chain receipts never carry this flag, so on-chain receipt
   * verification is unchanged.
   */
  fallback?: boolean;
}

export interface VerifyResult {
  verdict: Verdict;
  proved: string[];
  unproved: string[];
  details?: unknown;
}

const lc = (s: string) => s.toLowerCase();

function matches(req: ProofRequirement, log: { address: string; topics: string[]; data?: string }): boolean {
  if (lc(log.address) !== lc(req.address) || lc(log.topics[0] ?? "") !== lc(req.topic0)) return false;
  if (req.nonzeroDataWords !== undefined) {
    const n = req.nonzeroDataWords;
    if (!Number.isSafeInteger(n) || n < 1 || n > 32 || typeof log.data !== 'string' ||
        !/^0x[0-9a-fA-F]+$/.test(log.data) || log.data.length !== 2 + n * 64) return false;
    if (!Array.from({length:n},(_,i)=>BigInt('0x'+log.data!.slice(2+i*64,2+(i+1)*64))).some(v=>v>0n)) return false;
  }
  return (req.topics ?? []).every((t, i) => t === null || lc(log.topics[i + 1] ?? "") === lc(t));
}

/** Each requirement consumes a distinct log, so two targets needing the same event need two logs. */
export function verifyReceipt(receipt: ReceiptLike, proof: ProofRequirement[], kind?: string): VerifyResult {
  const targets = [...new Set(proof.map((p) => p.target))];
  if (kind === "cancel") return { verdict: "cancel", proved: [], unproved: targets };
  if (receipt.status !== "0x1") return { verdict: "reverted", proved: [], unproved: targets };
  const used = new Set<number>();
  const failed = new Set<string>();
  for (const req of proof) {
    const i = receipt.logs.findIndex((l, k) => !used.has(k) && matches(req, l));
    if (i < 0) failed.add(req.target);
    else used.add(i);
  }
  const proved = targets.filter((t) => !failed.has(t));
  const unproved = targets.filter((t) => failed.has(t));
  const verdict: Verdict = unproved.length === 0 ? "proved" : proved.length === 0 ? "no-proof" : "partial";
  return { verdict, proved, unproved };
}

/**
 * The registry modules declare their action kinds in. GK-4 / GK-13 register
 * real kinds (collect → Paid, distribute → Distributed, crank → Cranked |
 * CrankSkipped, ...). An undeclared kind cannot be sent.
 */
export type ProofBuilder<I> = (input: I) => ProofRequirement[];

export class ActionRegistry {
  readonly #kinds = new Map<string, ProofBuilder<never>>();

  declare<I>(module: string, kind: string, proves: ProofBuilder<I>): void {
    const k = `${module}/${kind}`;
    if (kind === "cancel") throw new Error("'cancel' is reserved for the sender's nonce filler");
    if (this.#kinds.has(k)) throw new Error(`action ${k} declared twice`);
    this.#kinds.set(k, proves as ProofBuilder<never>);
  }

  /** Throws for an undeclared kind, or a declaration that proves nothing for this input. */
  proofFor<I>(module: string, kind: string, input: I): ProofRequirement[] {
    const b = this.#kinds.get(`${module}/${kind}`) as ProofBuilder<I> | undefined;
    if (!b) throw new UndeclaredAction(`${module}/${kind} has no declared proving event; it cannot be sent`);
    const reqs = b(input);
    if (reqs.length === 0) throw new UndeclaredAction(`${module}/${kind} declared no proving event for this input`);
    for (const r of reqs)
      if (!/^0x[0-9a-fA-F]{40}$/.test(r.address) || !/^0x[0-9a-fA-F]{64}$/.test(r.topic0) || !r.target)
        throw new UndeclaredAction(`${module}/${kind}: malformed proof requirement for target ${JSON.stringify(r.target)}`);
    return reqs;
  }
}

export class UndeclaredAction extends Error {
  constructor(m: string) {
    super(m);
    this.name = "UndeclaredAction";
  }
}
