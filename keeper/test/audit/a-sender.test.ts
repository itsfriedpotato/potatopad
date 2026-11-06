/**
 * Keeper audit step 2, surface (a): sender, nonce and journal.
 *
 * Every test here is a REPRODUCTION of a finding in
 * docs/audit-step2/round1/a-sender.md. Each asserts the DESIRED behaviour, so it fails
 * against the current code. They are skipped unless AUDIT_RUN=1, so the suite
 * stays green until step 3 fixes them:
 *
 *   AUDIT_RUN=1 node --test test/audit/a-sender.test.ts
 *
 * Model: the shared SimChain (test/fakes/chain.ts) behind two endpoints. Where a
 * finding needs a load-balanced URL whose backends disagree, `lb()` wraps the
 * simulated transport and overrides one method on one URL, which is what a
 * per-call backend switch looks like from the pool.
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import type { Transport } from "../../src/core/rpc/transport.ts";
import { firing } from "../../src/core/alerts/index.ts";
import { SimChain, SimEndpoint, simNet, WORK, DONE_TOPIC, workData, workId, SIM_CHAIN_ID } from "../fakes/chain.ts";
import { Rig } from "../fakes/rig.ts";
import type { RigOptions } from "../fakes/rig.ts";
import { FakeClock } from "../fakes/arc.ts";

const RUN = process.env.AUDIT_RUN === "1";
const skip = (id: string) => ({ skip: RUN ? false : `AUDIT ${id}: repro, un-skip in step 3` });

type Override = (url: string, method: string, params: unknown[]) => { result: unknown } | undefined;

/** A transport whose answers for some (url, method) pairs come from a different backend view. */
function lb(inner: Transport, override: { fn: Override }): Transport {
  return async (url, body, timeoutMs) => {
    const req = JSON.parse(body) as { id: number; method: string; params: unknown[] } | unknown[];
    if (!Array.isArray(req)) {
      const o = override.fn(url, req.method, req.params);
      if (o) return { status: 200, body: JSON.stringify({ jsonrpc: "2.0", id: req.id, result: o.result }) };
    }
    return inner(url, body, timeoutMs);
  };
}

async function setup(o: { bSends?: boolean; aFaults?: ConstructorParameters<typeof SimEndpoint>[2]; bFaults?: ConstructorParameters<typeof SimEndpoint>[2]; rig?: Partial<RigOptions> } = {}) {
  const chain = new SimChain();
  const A = new SimEndpoint("https://a.sim", chain, o.aFaults);
  const B = new SimEndpoint("https://b.sim", chain, o.bFaults);
  const override: { fn: Override } = { fn: () => undefined };
  const clock = new FakeClock();
  const rig = await Rig.open({
    chainId: SIM_CHAIN_ID,
    transport: lb(simNet(A, B), override),
    urls: [{ url: A.url, canSend: true }, { url: B.url, canSend: o.bSends ?? true }],
    now: clock.now,
    sleep: clock.sleep,
    ...o.rig,
  });
  const action = (i: number) => ({
    module: "m", kind: "work", to: WORK as `0x${string}`, data: workData(workId(i)), targets: [`w${i}`],
    proof: [{ target: `w${i}`, address: WORK, topic0: DONE_TOPIC }],
  });
  return { chain, A, B, clock, rig, action, override };
}

describe("audit (a): sender, nonce and journal", () => {
  test("A-1 (H1): an included row whose transaction leaves the canonical chain must not wedge the lane forever", async () => {
    const { chain, clock, rig, action } = await setup();
    try {
      const lane = await rig.lane(0);
      const w = lane.wallet.toLowerCase();
      const r1 = await lane.submit(action(1));
      assert.equal(r1.status, "submitted");
      const h1 = (r1 as { hash: string }).hash;
      chain.mine();
      await lane.tick();
      assert.equal(rig.journal.byHash(h1)!.state, "included", "precondition: nonce 0 journaled as included");

      // The block holding nonce 0 is orphaned (or the receipt came from a node whose view did not stay
      // canonical) and no canonical mempool holds the transaction: the chain's count is back at 0.
      chain.mined.delete(h1);
      chain.consumed.get(w)!.delete(0);
      chain.nonces.set(w, 0);
      chain.done.delete(workId(1));
      chain.executions.delete(workId(1));

      const r2 = await lane.submit(action(2));
      assert.equal((r2 as { nonce: number }).nonce, 1, "the lane signs nonce 1 behind the gap");

      for (let i = 0; i < 12; i++) {
        clock.advance(lane.opts.dropMs);
        await lane.tick();
        chain.mine();
      }
      await lane.tick();
      // Desired: the gap at nonce 0 is detected and filled (same raw, or a cancel), so nonce 1 can mine.
      assert.ok(chain.nonceOf(w) >= 2, `the gap at nonce 0 was never filled: chain nonce ${chain.nonceOf(w)}, lane pending ${rig.journal.pending(lane.wallet).map((r) => r.nonce)}`);
      assert.equal(rig.journal.pending(lane.wallet).length, 0, "the lane is not wedged");
    } finally {
      rig.close();
    }
  });

  test("A-2: a row that was broadcast before a crash is not written off as 'dropped' when the restart's broadcast is refused as 'already known' and no endpoint shows the hash", async () => {
    const { chain, rig, action, override } = await setup();
    try {
      // A load-balanced endpoint whose answering backend has no txpool view: pending transactions are invisible by hash.
      override.fn = (_url, method) => (method === "eth_getTransactionByHash" ? { result: null } : undefined);
      let crashAfterSend = true;
      const lane0 = await rig.lane(0, {
        hooks: {
          // The broadcast reached the network, then the process died before recordBroadcast (soak: ENOSPC after broadcast).
          afterInsert: async (id) => {
            if (!crashAfterSend) return;
            crashAfterSend = false;
            assert.equal(chain.submit(await chain.decode(rig.journal.get(id)!.raw)), null);
            throw new Error("crash between broadcast and recordBroadcast");
          },
        },
      });
      await assert.rejects(lane0.submit(action(1)), /crash between/);
      const row = rig.journal.all(lane0.wallet)[0]!;
      assert.deepEqual([row.state, row.broadcasts, row.out], ["pending", 0, 1], "precondition: journaled, broadcast not recorded");

      await lane0.tick(); // restart path: broadcasts === 0 → rebroadcast → every endpoint says -32000 "already known"
      const after = rig.journal.get(row.id)!;
      // Desired: a transaction that may be in a mempool stays pending (out = 1); it is never 'dropped'.
      assert.deepEqual([after.state, after.out], ["pending", 1], `row was written off: state ${after.state}, out ${after.out}, note ${after.note}`);

      // What the crank does with a dropped action: it re-plans it and another lane sends it.
      if (lane0.outcome(row.action_id).state === "dropped") {
        const lane1 = await rig.lane(1);
        await lane1.submit(action(1));
      }
      chain.mine();
      assert.equal(chain.counts["exec-double"] ?? 0, 0, "the work was executed twice");
    } finally {
      rig.close();
    }
  });

  test("A-1 (step 3b soak): a re-opened inclusion whose work no longer applies is cancelled, never re-sent as a no-op", async () => {
    const { chain, clock, rig, action } = await setup();
    try {
      const lane = await rig.lane(0);
      const w = lane.wallet.toLowerCase();
      const r1 = await lane.submit(action(1));
      const h1 = (r1 as { hash: string }).hash;
      chain.mine();
      await lane.tick();
      assert.equal(rig.journal.byHash(h1)!.state, "included");
      // The block is orphaned with the transaction, and on the canonical chain the work is already done (the reorg
      // dropped what our transaction was owed for, or someone else did it): re-sending the same raw would be a no-op.
      chain.mined.delete(h1);
      chain.consumed.get(w)!.delete(0);
      chain.nonces.set(w, 0);
      chain.executions.delete(workId(1));
      chain.done.set(workId(1), 1);
      const r2 = await lane.submit(action(2));
      assert.equal((r2 as { nonce: number }).nonce, 1);
      for (let i = 0; i < 12; i++) {
        clock.advance(lane.opts.dropMs);
        await lane.tick();
        chain.mine();
      }
      await lane.tick();
      assert.ok(chain.nonceOf(w) >= 2, "the gap was filled");
      assert.ok(!chain.mined.has(h1), "the same raw was re-sent and landed as a no-op");
      assert.equal(rig.journal.atNonce(lane.wallet, 0).filter((r) => r.state === "included")[0]?.kind, "cancel", "a cancel filled the nonce");
    } finally {
      rig.close();
    }
  });

  test("A-3: a stale-low 'latest' from a lagging backend does not turn our own 'nonce too low' refusal into a second-sender halt", async () => {
    // The key has history (3 nonces consumed before this journal existed); endpoint A's backend is one block behind.
    const { chain, A, rig, action, clock } = await setup({ bSends: false, aFaults: { lag: 1 } });
    try {
      const lane = await rig.lane(0, {
        // The next nonce read is served by a synced backend (an LB switching backends between calls).
        hooks: { afterInsert: () => { A.faults.lag = 0; } },
      });
      for (let i = 0; i < 3; i++) chain.foreign(lane.wallet);
      assert.equal(chain.nonceOf(lane.wallet), 3);
      const r = await lane.submit(action(1));
      // Step 3b: since step 3a (A-2) a first broadcast refused everywhere is kept out and verified after dropMs, so the
      // stale signing shows as 'submitted' with every endpoint refusing; the false halt came at the passed-nonce verdict.
      assert.ok(r.status === "submitted" && r.send === "rejected" && r.nonce === 0, `precondition: nonce 0 signed from the stale count and refused as too low (${JSON.stringify(r)})`);
      for (let i = 0; i < 6; i++) {
        clock.advance(Math.max(lane.opts.dropMs, lane.opts.foreignGraceMs));
        await lane.tick();
      }
      // Desired: the nonce was consumed BEFORE we signed (our own stale read), not by a second sender.
      assert.equal(lane.halted, undefined, `false second-sender halt: ${lane.halted}`);
      assert.equal(firing(rig.store, "second-sender:").length, 0, "false critical alert");
      assert.equal(rig.journal.atNonce(lane.wallet, 0)[0]!.state, "replaced", "the stale row is written off, its work planned again");
      const next = await lane.submit(action(2));
      assert.ok(next.status === "submitted" && next.nonce === 3, `the lane goes on at the chain's nonce: ${JSON.stringify(next)}`);
    } finally {
      rig.close();
    }
  });

  test("A-3 (step 3b): a real second sender behind a stale read still halts: nonces consumed outside the journal before signing", async () => {
    const { chain, A, rig, action, clock } = await setup({ bSends: false });
    try {
      const lane = await rig.lane(0, { hooks: { afterInsert: () => { A.faults.lag = 0; } } });
      const r0 = await lane.submit(action(1));
      assert.equal(r0.status, "submitted");
      chain.mine();
      await lane.tick();
      // Nonces 1 and 2 are taken by a transaction this journal never signed, and the pool has SEEN that block (its
      // head high-water includes it). Endpoint A then serves a count from before that block, which hides them at submit.
      chain.foreign(lane.wallet);
      chain.foreign(lane.wallet);
      chain.mine();
      chain.mine();
      await rig.pool.allAnswers("eth_blockNumber", []);
      A.faults.lag = 3;
      const r = await lane.submit(action(2));
      assert.ok(r.status === "submitted" && r.nonce === 1, `precondition: the stale count hid the foreign nonces at submit (${JSON.stringify(r)})`);
      for (let i = 0; i < 6 && !lane.halted; i++) {
        clock.advance(Math.max(lane.opts.dropMs, lane.opts.foreignGraceMs));
        await lane.tick();
      }
      assert.ok(lane.halted !== undefined, "a real second sender behind a stale read was not caught");
      assert.equal(firing(rig.store, "second-sender:").length, 1, "critical second-sender alert");
    } finally {
      rig.close();
    }
  });

  test("A-4: an included transaction whose receipt lags its nonce is not recorded as 'foreign' permanently", async () => {
    const { chain, clock, rig, action, override } = await setup({ bFaults: { lag: 1_000 } });
    try {
      // Endpoint A is a load balancer: eth_getTransactionCount reaches a synced backend, receipts a lagging one.
      let receiptsLag = true;
      override.fn = (url, method) => (receiptsLag && url === "https://a.sim" && method === "eth_getTransactionReceipt" ? { result: null } : undefined);
      const lane = await rig.lane(0);
      const r = await lane.submit(action(1));
      const hash = (r as { hash: string }).hash;
      chain.mine();
      await lane.tick(); // nonce passed, no receipt anywhere → grace starts
      clock.advance(lane.opts.foreignGraceMs + 1);
      await lane.tick(); // every active endpoint answered null → foreign
      receiptsLag = false; // the receipt backends catch up
      chain.head += 1_001; // and B too
      for (let i = 0; i < 3; i++) {
        clock.advance(lane.opts.foreignGraceMs);
        await lane.tick();
      }
      const row = rig.journal.byHash(hash)!;
      // Desired: our own inclusion is recognised once a receipt is visible, and the lane is not left halted on it.
      assert.equal(row.state, "included", `our included transaction is journaled as ${row.state} (${row.replaced_by})`);
      assert.equal(lane.halted, undefined, `lane still halted: ${lane.halted}`);
    } finally {
      rig.close();
    }
  });

  test("A-5: one endpoint's malformed receipt (null blockNumber) does not make every tick throw while another endpoint has the real receipt", async () => {
    const { chain, rig, action, override } = await setup();
    try {
      const lane = await rig.lane(0);
      const r = await lane.submit(action(1));
      const hash = (r as { hash: string }).hash;
      chain.mine();
      // Endpoint A (highest priority) answers with a pending-style receipt: no block yet.
      override.fn = (url, method, params) =>
        url === "https://a.sim" && method === "eth_getTransactionReceipt" && String(params[0]).toLowerCase() === hash.toLowerCase()
          ? { result: { transactionHash: hash, blockNumber: null, status: "0x1", logs: [] } }
          : undefined;
      await assert.doesNotReject(lane.tick(), "a single endpoint's bad answer throws out of tick (and out of the crank's dispatch step)");
      await assert.doesNotReject(lane.tick());
      assert.equal(rig.journal.byHash(hash)!.state, "included", "endpoint B's valid receipt is never consulted");
    } finally {
      rig.close();
    }
  });
});
