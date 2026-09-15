import { toEventSelector } from "viem";
import { randomUUID } from "node:crypto";
import {
  broadcast,
  receiptOutcome,
  carriedFromReceipt,
  SENDABLE,
} from "../lib/broadcast.mjs";
export const backoff = (tries, random = Math.random) =>
  Math.min(1800, 15 * 2 ** Math.min(tries, 7)) * (0.8 + random() * 0.4);
/** A receipt is accepted only after its block is canonical and deep enough.
 * An uncertain send retains its exact signed bytes; no new nonce is allocated.
 * The adapter owns signing and must implement independently checked max gas/fee.
 */
export function evidenceReceipt(plan, receipt) {
  // ERC20 callbacks can emit lookalike topics. Only the authenticated action's
  // own accounting contracts can establish progress, never arbitrary emitters.
  const allowed = new Set(
    [plan.splitter, plan.locker, plan.tracker, plan.forwarder]
      .filter(Boolean)
      .map((x) => x.toLowerCase()),
  );
  return {
    ...receipt,
    logs: (receipt.logs ?? []).filter((l) =>
      allowed.has(l.address?.toLowerCase()),
    ),
  };
}
export function processingOutcome(plan, receipt) {
  const evidence = evidenceReceipt(plan, receipt);
  const result = receiptOutcome(plan, evidence);
  if (["collect", "syncDeposit"].includes(plan.action)) {
    const topics =
      plan.action === "collect"
        ? [toEventSelector("FeesCollected(address,uint256,uint256)")]
        : [
            toEventSelector("Deposited(uint256,uint256)"),
            toEventSelector("DepositHeldReleased(uint256,uint256)"),
          ];
    const progress = evidence.logs.some((log) => {
      if (
        !topics.includes(log.topics?.[0]?.toLowerCase()) ||
        !/^0x[0-9a-fA-F]{128}$/.test(log.data ?? "")
      )
        return false;
      const first = BigInt("0x" + log.data.slice(2, 66));
      const second = BigInt("0x" + log.data.slice(66, 130));
      return first > 0n || (plan.action === "collect" && second > 0n);
    });
    return {
      ...result,
      progress,
      ...(progress
        ? {}
        : {
            problem: true,
            why: "No positive processing event in the confirmed receipt",
          }),
    };
  }
  return {
    ...result,
    progress: result.problem !== true && result.paid !== null,
  };
}
export class Executor {
  constructor({
    store,
    chain,
    adapter,
    confirmations,
    owner = randomUUID(),
    allowedTokens = null,
  }) {
    if (!Number.isInteger(confirmations) || confirmations < 1)
      throw new Error("Explicit reviewed confirmations required");
    Object.assign(this, {
      store,
      chain,
      adapter,
      confirmations,
      owner,
      allowedTokens,
    });
  }
  async reconcile(a, connection) {
    const r = await this.chain.receipt(a.tx_hash);
    if (r) {
      if (
        typeof r.transactionHash !== "string" ||
        r.transactionHash.toLowerCase() !== a.tx_hash.toLowerCase()
      )
        throw new Error("Receipt transaction hash mismatch");
      const head = await this.chain.head();
      const block = await this.chain.block(r.blockNumber);
      if (!block || block.hash.toLowerCase() !== r.blockHash.toLowerCase())
        return "reorg";
      if (
        BigInt(head) - BigInt(r.blockNumber) + 1n <
        BigInt(this.confirmations)
      )
        return "confirming";
      const outcome =
        BigInt(r.status) === 1n
          ? {
              ...processingOutcome(a.plan, r),
              carried: carriedFromReceipt(evidenceReceipt(a.plan, r)),
            }
          : { problem: true, why: "transaction-reverted" };
      await this.store.finish(a.id, r, outcome);
      return "confirmed";
    }
    // A mined nonce with no matching receipt is explicitly unknown; never guess
    // it was dropped or issue a new economically equivalent transaction.
    const nonce = await this.chain.nonce(a.signer, "latest");
    if (BigInt(nonce) > BigInt(a.nonce)) {
      await this.store.pool.query(
        "UPDATE fee_attempts SET state='unknown' WHERE id=$1",
        [a.id],
      );
      return "nonce-used-receipt-unknown";
    }
    const dispatched = await this.store.dispatch(connection, () =>
      this.chain.sendRaw(a.signed_raw),
    );
    if (!dispatched) return "paused-pending";
    await this.store.markBroadcast(a.id);
    return "broadcast";
  }
  async tick() {
    return this.store.withSender(
      this.chain.id,
      this.chain.signer,
      async (connection) => {
        const pending = await this.store.pending(
          this.chain.id,
          this.chain.signer,
        );
        if (pending.length) return this.reconcile(pending[0], connection);
        const job = await this.store.lease(this.owner, 60, this.allowedTokens);
        if (!job) return "idle";
        let leaseLost = false,
          renewal = Promise.resolve();
        const timer = setInterval(() => {
          renewal = renewal
            .then(() => this.store.renew(job))
            .catch(() => {
              leaseLost = true;
            });
        }, 15000);
        timer.unref();
        try {
          let plan;
          try {
            plan = await this.adapter.replan(job);
          } catch {
            await this.store.defer(
              job,
              "evaluation-unavailable",
              backoff(job.retry_count),
            );
            return "deferred";
          }
          if (!plan?.ok || !plan.act || !SENDABLE.has(plan.action)) {
            await this.store.defer(
              job,
              plan?.reasonCode ?? "fresh-evaluation-refused",
              300,
            );
            return "deferred";
          }
          // Holder batches become separate bounded attempts, never a send loop.
          if (Array.isArray(plan.calldata))
            plan = { ...plan, calldata: plan.calldata[0] };
          const problems = [];
          await broadcast({
            actions: [plan],
            rpc: this.chain.rpc,
            rehearse: true,
            quiet: true,
            problems,
          });
          if (problems.length || plan.rehearsed?.length !== 1) {
            await this.store.defer(job, "pre-send-refused", 300);
            return "deferred";
          }
          const call = plan.rehearsed[0];
          if (plan.action !== job.action)
            throw new Error("Replan action mismatch");
          if (
            plan.from &&
            plan.from.toLowerCase() !== this.chain.signer.toLowerCase()
          )
            throw new Error("Simulation signer mismatch");
          // Fresh pending nonce is reserved under one wallet lock. Persist plan used
          // for the receipt interpretation, not the stale discovery-time plan.
          let nonce, signed;
          try {
            nonce = await this.chain.nonce(this.chain.signer, "pending");
            signed = await this.chain.prepare({ ...call, nonce });
          } catch {
            await this.store.defer(job, "signing-gas-or-funding-refused", 300);
            return "deferred";
          }
          clearInterval(timer);
          await renewal;
          if (leaseLost) throw new Error("Lease lost during evaluation");
          await this.store.renew(job);
          const id = await this.store.prepare(
            job,
            {
              ...signed,
              nonce,
              chainId: this.chain.id,
              signer: this.chain.signer,
              to: call.to,
            },
            plan,
          );
          // If this throws (including acknowledgement loss), prepared state survives.
          if (
            !(await this.store.dispatch(connection, () =>
              this.chain.sendRaw(signed.raw),
            ))
          )
            return "paused-pending";
          await this.store.markBroadcast(id);
          return "broadcast";
        } finally {
          clearInterval(timer);
          await renewal;
        }
      },
    );
  }
}
