/**
 * SOAK HARNESS ONLY. A registry reorg the harness injects with anvil_reorg, applied and then VERIFIED.
 *
 * Overnight soak 2026-10-06/07 (soak/runs/overnight-3b): 6 of 20 registry reorgs did not apply. The head was
 * read through viem's getBlockNumber, which caches for 4 s over HTTP; it returned one block stale, so the
 * depth was one short and anvil_reorg replaced the block AFTER the launch. The launch stayed canonical, the
 * keeper correctly quarantined nothing, and the harness reported each as an H keeper finding.
 *
 * Here the head is read raw (eth_blockNumber), the outcome is checked on chain before mining resumes, and a
 * reorg that did not apply is retried from the real head and, if it still does not apply, returned as
 * `applied: false` for the caller to report as a HARNESS error, never as a keeper finding.
 * Mining must be stopped (evm_setIntervalMining 0) by the caller for the whole call.
 */
import type { Address, Hex } from "viem";

export interface ReorgChain { rpc<T = unknown>(method: string, params?: unknown[]): Promise<T> }

/** What the launch looks like on chain after a correct reorg. */
export interface ReorgRead {
  /** Portal.launches(token).positionId (0 when the token no longer exists). */
  positionIdOf(token: Address): Promise<bigint>;
  launchCount(): Promise<bigint>;
  tokenAt(i: bigint): Promise<Address>;
}

export interface RegistryReorgPlan {
  kind: "replace" | "record";
  token: Address;
  launchBlock: number;
  /** The replacement launch transaction (anvil_reorg JSON form). */
  replacement: Record<string, unknown>;
  /** positionId the replacement carries: a fresh token's (replace) or the same token's new record (record). */
  newPosition: bigint;
}

export interface ReorgAttempt { head: number; depth: number; launchBlockHashBefore: Hex; launchBlockHashAfter: Hex | null; headAfter: number; check: Record<string, unknown>; ok: boolean; error?: string }
export interface ReorgOutcome { applied: boolean; attempts: ReorgAttempt[]; fresh?: Address | undefined }

const hex = (n: number) => `0x${n.toString(16)}`;
export const rawHead = async (c: ReorgChain) => Number(await c.rpc<string>("eth_blockNumber"));
const blockHash = async (c: ReorgChain, n: number) => (await c.rpc<{ hash: Hex } | null>("eth_getBlockByNumber", [hex(n), false]))?.hash ?? null;

/** True when the chain shows the reorg's intended result (checked before mining resumes). */
export async function verifyRegistryReorg(read: ReorgRead, plan: RegistryReorgPlan, countBefore: bigint): Promise<{ ok: boolean; check: Record<string, unknown>; fresh?: Address | undefined }> {
  const count = await read.launchCount();
  const pos = await read.positionIdOf(plan.token);
  if (plan.kind === "record") {
    const ok = pos === plan.newPosition && count === countBefore;
    return { ok, check: { positionIdNow: String(pos), expected: String(plan.newPosition), launchCount: String(count), countBefore: String(countBefore) } };
  }
  const last = (await read.tokenAt(count - 1n)).toLowerCase() as Address;
  const lastPos = await read.positionIdOf(last);
  const ok = pos === 0n && count === countBefore && last !== plan.token && lastPos === plan.newPosition;
  return { ok, fresh: ok ? last : undefined, check: { positionIdNow: String(pos), expected: "0 (token gone)", launchCount: String(count), countBefore: String(countBefore), freshToken: last, freshPositionId: String(lastPos), freshExpected: String(plan.newPosition) } };
}

/**
 * Apply `plan` with anvil_reorg and verify it; retry from a freshly read head up to `maxAttempts` times.
 * `readHead` is injectable so a test can reproduce the stale-head failure; it defaults to a raw eth_blockNumber.
 * A retry is safe after a misapplied attempt: the head height does not change while mining is stopped,
 * so the next depth (head - launchBlock + 1) orphans the launch block and every block a misapplied
 * attempt rewrote.
 */
export async function applyRegistryReorg(chain: ReorgChain, read: ReorgRead, plan: RegistryReorgPlan, opts: { maxAttempts?: number; readHead?: () => Promise<number> } = {}): Promise<ReorgOutcome> {
  const maxAttempts = opts.maxAttempts ?? 3, readHead = opts.readHead ?? (() => rawHead(chain));
  const countBefore = await read.launchCount();
  const attempts: ReorgAttempt[] = [];
  for (let i = 0; i < maxAttempts; i++) {
    const head = await readHead();
    const depth = head - plan.launchBlock + 1;
    const before = await blockHash(chain, plan.launchBlock);
    if (!before) throw new Error(`launch block ${plan.launchBlock} is not on chain`);
    let error: string | undefined;
    if (depth < 1) error = `head ${head} is below the launch block ${plan.launchBlock}`;
    else { try { await chain.rpc("anvil_reorg", [depth, [[plan.replacement, 0]]]); } catch (e) { error = String(e).slice(0, 200); } }
    const after = await blockHash(chain, plan.launchBlock), headAfter = await rawHead(chain);
    const v = await verifyRegistryReorg(read, plan, countBefore);
    // The launch block must have been replaced: a reorg of a later block alone leaves its hash unchanged.
    const ok = !error && v.ok && after !== null && after !== before;
    attempts.push({ head, depth, launchBlockHashBefore: before, launchBlockHashAfter: after, headAfter, check: v.check, ok, ...(error ? { error } : {}) });
    if (ok) return { applied: true, attempts, fresh: v.fresh };
  }
  return { applied: false, attempts };
}
