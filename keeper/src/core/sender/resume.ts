/**
 * H17: the operator side of resuming a lane halted by second-sender evidence.
 *
 * `Lane.resume()` only exists inside the process that owns the wallet lease, and
 * the API process is read-only. So the operator files a durable request here and
 * the owning lane applies it on its next tick (`Lane.tick()`), re-reading the
 * live nonce first. Editing `alerts` or `wallet_nonce_floor` by hand would
 * bypass the lane's in-memory halt and its checks; it is not a recovery path.
 *
 * This module makes no RPC call and opens no key.
 */
import { isAddress } from "viem";
import type { Store } from "../store/index.ts";

export interface ResumeRequestInput {
  chainId: number;
  wallet: string;
  /** The wallet's `latest` nonce as the operator read it from the chain after investigating. */
  ackNonce: number;
  reason: string;
  operator: string;
  now?: number;
  /**
   * Audit A-1 (step 3a): 'fill-gap' asks the owning lane to fill the wallet nonce a firing
   * `nonce-gap` alert names (`ackNonce` is that nonce): it re-opens our own row there, or signs a
   * 0-value cancel when the journal has none. Default 'resume' (H17).
   */
  kind?: "resume" | "fill-gap";
}

export interface ResumeRequestRow {
  id: number;
  chain_id: number;
  wallet: string;
  ack_nonce: number;
  reason: string;
  operator: string;
  state: "pending" | "applied" | "refused";
  kind: "resume" | "fill-gap";
  requested_at: number;
  resolved_at: number | null;
  detail: string | null;
}

export class ResumeRequestError extends Error {
  override name = "ResumeRequestError";
}

export const secondSenderKey = (chainId: number, wallet: string) => `second-sender:${chainId}:${wallet.toLowerCase()}`;
export const nonceGapKey = (chainId: number, wallet: string, nonce: number) => `nonce-gap:${chainId}:${wallet.toLowerCase()}:${nonce}`;

/** File a request. 'resume' needs a firing second-sender alert for exactly this wallet; 'fill-gap' a firing nonce-gap alert for this wallet and nonce. */
export function requestLaneResume(store: Store, input: ResumeRequestInput): { id: number; alert: unknown } {
  if (!Number.isSafeInteger(input.chainId) || input.chainId <= 0) throw new ResumeRequestError("invalid chain id");
  if (!isAddress(input.wallet, { strict: false })) throw new ResumeRequestError("invalid wallet address");
  if (!Number.isSafeInteger(input.ackNonce) || input.ackNonce < 0) throw new ResumeRequestError("ack nonce must be a non-negative integer");
  if (input.reason.trim().length < 8) throw new ResumeRequestError("reason must say what was investigated (at least 8 characters)");
  if (!input.operator.trim()) throw new ResumeRequestError("operator name is required");
  const wallet = input.wallet.toLowerCase();
  const now = input.now ?? Date.now();
  // One write transaction: two racing operators get a ResumeRequestError, not a raw constraint error.
  const kind = input.kind ?? "resume";
  return store.tx(db => {
    const key = kind === "fill-gap" ? nonceGapKey(input.chainId, wallet, input.ackNonce) : secondSenderKey(input.chainId, wallet);
    const alert = db.get<{ payload: string }>("SELECT payload FROM alerts WHERE key = ? AND state = 'firing'", key);
    if (!alert) throw new ResumeRequestError(kind === "fill-gap"
      ? `no nonce-gap alert is firing for this wallet at nonce ${input.ackNonce}; nothing to fill`
      : "no second-sender alert is firing for this wallet on this chain; nothing to resume");
    const open = db.get<{ id: number }>("SELECT id FROM lane_resume_requests WHERE chain_id = ? AND wallet = ? AND state = 'pending'", input.chainId, wallet);
    if (open) throw new ResumeRequestError(`request ${open.id} is already pending for this wallet`);
    const id = Number(db.run(
      "INSERT INTO lane_resume_requests (chain_id, wallet, ack_nonce, reason, operator, requested_at, kind) VALUES (?, ?, ?, ?, ?, ?, ?)",
      input.chainId, wallet, input.ackNonce, input.reason.trim(), input.operator.trim(), now, kind,
    ).lastInsertRowid);
    return { id, alert: JSON.parse(alert.payload) as unknown };
  });
}

/** Withdraw a pending request (e.g. its lane is not running). It ends `refused`; nothing else changes. */
export function cancelLaneResume(store: Store, chainId: number, wallet: string, id: number, operator: string, now = Date.now()): void {
  if (!operator.trim()) throw new ResumeRequestError("operator name is required");
  const changed = store.db.run(
    "UPDATE lane_resume_requests SET state = 'refused', resolved_at = ?, detail = ? WHERE id = ? AND chain_id = ? AND wallet = ? AND state = 'pending'",
    now, JSON.stringify({ why: "cancelled by operator", operator: operator.trim() }), id, chainId, wallet.toLowerCase()).changes;
  if (changed !== 1) throw new ResumeRequestError(`no pending request ${id} for this wallet`);
}

export function resumeRequests(store: Store, chainId: number, wallet: string): ResumeRequestRow[] {
  return store.db.all<ResumeRequestRow>("SELECT * FROM lane_resume_requests WHERE chain_id = ? AND wallet = ? ORDER BY id", chainId, wallet.toLowerCase());
}
