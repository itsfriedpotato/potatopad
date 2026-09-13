import { randomUUID } from "node:crypto";
import { broadcast, receiptOutcome, SENDABLE } from "../lib/broadcast.mjs";
export const backoff = (tries, random = Math.random) =>
  Math.min(1800, 15 * 2 ** Math.min(tries, 7)) * (0.8 + random() * 0.4);
/** A receipt is accepted only after its block is canonical and deep enough.
 * An uncertain send retains its exact signed bytes; no new nonce is allocated.
 * The adapter owns signing and must implement independently checked max gas/fee.
 */
export class Executor {
  constructor({ store, chain, adapter, confirmations, owner = randomUUID() }) {
    if (!Number.isInteger(confirmations) || confirmations < 1)
      throw new Error("Explicit reviewed confirmations required");
    Object.assign(this, { store, chain, adapter, confirmations, owner });
  }
  async reconcile(a, connection) {
    const r = await this.chain.receipt(a.tx_hash);
    if (r) {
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
          ? receiptOutcome(a.plan, r)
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
    if (
      (await connection.query("SELECT paused FROM fee_controls")).rows[0].paused
    )
      return "paused-pending";
    await connection.query("SELECT 1"); // Require the sender-fencing connection alive.
    await this.chain.sendRaw(a.signed_raw); // same bytes/hash; idempotent rebroadcast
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
        const job = await this.store.lease(this.owner);
        if (!job) return "idle";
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
        if (
          plan.from &&
          plan.from.toLowerCase() !== this.chain.signer.toLowerCase()
        )
          throw new Error("Simulation signer mismatch");
        // Fresh pending nonce is reserved under one wallet lock. Persist plan used
        // for the receipt interpretation, not the stale discovery-time plan.
        await this.store.pool.query("UPDATE fee_jobs SET plan=$2 WHERE id=$1", [
          job.id,
          JSON.parse(
            JSON.stringify(plan, (_, v) =>
              typeof v === "bigint" ? String(v) : v,
            ),
          ),
        ]);
        let nonce, signed;
        try {
          nonce = await this.chain.nonce(this.chain.signer, "pending");
          signed = await this.chain.prepare({ ...call, nonce });
        } catch {
          await this.store.defer(job, "signing-gas-or-funding-refused", 300);
          return "deferred";
        }
        const id = await this.store.prepare(job, {
          ...signed,
          nonce,
          chainId: this.chain.id,
          signer: this.chain.signer,
          to: call.to,
        });
        await connection.query("SELECT 1");
        // If this throws (including acknowledgement loss), prepared state survives.
        await this.chain.sendRaw(signed.raw);
        await this.store.markBroadcast(id);
        return "broadcast";
      },
    );
  }
}
