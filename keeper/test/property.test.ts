/**
 * A6 in miniature: under injected faults, the journal accounts for every nonce.
 *
 * 10,000 work items, driven through 3 lanes against the simulated chain with
 * every fault class on at once: refusals (per endpoint, and by every node at
 * once), 5xx and timeouts before AND after the
 * node took the transaction, read 5xx, a lagging endpoint, mempool eviction,
 * base-fee spikes (forcing replacements), on-chain reverts, silent no-ops,
 * work done behind our back (forcing cancels), foreign transactions on our
 * keys, and process restarts that rebuild everything from the SQLite file.
 *
 * Then the faults stop, the chain drains, and these must ALL hold:
 *   1. no row is left pending (no unknown outcome survives reconciliation);
 *   2. at most one included row per (wallet, nonce), and it is the hash the
 *      chain has at that nonce;
 *   3. every nonce the chain consumed for our wallets is accounted for: an
 *      included row of ours, or a foreign transaction (and then every row we
 *      had at that nonce is replaced('foreign'));
 *   4. no gaps: every journal nonce is below the chain's nonce;
 *   5. every dropped row never reached a node (out = 0);
 *   6. no work item executed twice (the double send), and every work item
 *      ended done exactly once;
 *   7. COUNT THE INSTANCES: every fault class fired, with its count printed. A
 *      green run over a fault that never fired would prove nothing.
 *
 * GK_PROP_SENDS (default 2000, ≈ 10 s, in `npm test`) and GK_PROP_SEED (default 1)
 * size and replay a run. `npm run test:a6` is the 10,000-send acceptance run.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { SimChain, SimEndpoint, simNet, prng, WORK, DONE_TOPIC, workData, workId, SIM_CHAIN_ID } from "./fakes/chain.ts";
import { Rig, tmpDir } from "./fakes/rig.ts";
import { FakeClock } from "./fakes/arc.ts";
import type { Lane } from "../src/core/sender/index.ts";
import { nullLogger } from "../src/core/log/index.ts";

const N = Number(process.env["GK_PROP_SENDS"] ?? 2_000);
const SEED = Number(process.env["GK_PROP_SEED"] ?? 1);
const LANES = 3;

test(`property: ${N} work items, every fault on, every nonce accounted for (seed ${SEED})`, { timeout: 900_000 }, async () => {
  const rnd = prng(SEED);
  const chain = new SimChain();
  chain.random = rnd;
  const A = new SimEndpoint("https://a.sim", chain, {
    send: { "reject-before": 0.02, "5xx-before": 0.02, "5xx-after": 0.03, "timeout-before": 0.01, "timeout-after": 0.03 },
    read5xx: 0.01,
  });
  const B = new SimEndpoint("https://b.sim", chain, { send: { "5xx-after": 0.02, "timeout-after": 0.02, "reject-before": 0.01 }, read5xx: 0.01, lag: 1 });
  const clock = new FakeClock();
  const dbPath = join(tmpDir("gk2-prop-"), "keeper.sqlite");
  const rigOpts = {
    chainId: SIM_CHAIN_ID,
    transport: simNet(A, B),
    urls: [{ url: A.url, canSend: true }, { url: B.url, canSend: true }],
    dbPath,
    now: clock.now,
    sleep: clock.sleep,
    log: nullLogger,
    leaseTtlMs: 60_000,
    lane: { dropMs: 5_000, foreignGraceMs: 2_000, maxRebroadcasts: 2, maxReplacements: 6 },
  };
  let rig = await Rig.open(rigOpts);
  let lanes: Lane[] = [];
  for (let i = 0; i < LANES; i++) lanes.push(await rig.lane(i));
  const wallets = lanes.map((l) => l.wallet);

  // The driver plays the planner: a queue of work, one in-flight action per lane.
  const queue: string[] = Array.from({ length: N }, (_, i) => workId(i + 1));
  const inflight = new Map<string, string>(); // actionId → work id
  const doneByUs = new Set<string>();
  const c: Record<string, number> = {};
  const bump = (k: string) => (c[k] = (c[k] ?? 0) + 1);
  const action = (id: string) => ({
    module: "prop",
    kind: "work",
    to: WORK as `0x${string}`,
    data: workData(id),
    targets: [id],
    proof: [{ target: id, address: WORK, topic0: DONE_TOPIC, topics: ["0x" + id] }],
  });

  const settle = () => {
    for (const [aid, id] of [...inflight]) {
      const lane = lanes.find((l) => l.outcome(aid).state !== "unknown-action")!;
      const o = lane.outcome(aid);
      if (o.state === "pending") continue;
      inflight.delete(aid);
      bump(`outcome:${o.state}${o.state === "included" ? ":" + o.verdict : ""}`);
      if (o.state === "included" && o.verdict === "proved") doneByUs.add(id);
      else if (chain.done.get(id)) doneByUs.add(id); // the work happened (behind our back): nothing to re-send
      else queue.push(id);
    }
  };

  let steps = 0;
  const restart = async () => {
    rig.crash();
    clock.advance(61_000); // the dead process's leases lapse
    rig = await Rig.open(rigOpts);
    lanes = [];
    for (let i = 0; i < LANES; i++) lanes.push(await rig.lane(i));
    bump("restart");
  };

  while ((queue.length > 0 || inflight.size > 0) && steps < N * 40) {
    steps++;
    // Submit on every idle, unhalted lane.
    for (const lane of lanes) {
      if (lane.halted || lane.hasPending() || queue.length === 0) continue;
      const id = queue.shift()!;
      const r = await lane.submit(action(id));
      bump(`submit:${r.status}${r.status === "refused" ? ":" + r.reason : ""}`);
      if (r.status === "submitted" || r.status === "dropped") inflight.set(r.actionId, id);
      else if (r.status === "refused" && r.reason === "simulated-revert") doneByUs.add(id); // already done: our earlier tx landed
      else queue.unshift(id);
    }
    // The world moves.
    const x = rnd();
    if (x < 0.55) chain.mine();
    if (rnd() < 0.04) {
      const pool = [...chain.mempool.values()].filter((t) => !t.foreign);
      const t = pool[Math.floor(rnd() * pool.length)];
      if (t && chain.evict(t.hash)) chain.count("evict");
    }
    if (rnd() < 0.02) {
      chain.baseFee = chain.baseFee === 20_000_000_000n ? 60_000_000_000n : 20_000_000_000n;
      chain.gasPrice = chain.baseFee + 5_000_000_000n;
      chain.count("fee-flip");
    }
    // Rare events: random, plus a fixed schedule so a short run still exercises each one.
    if (rnd() < 0.003 || steps % 211 === 0) chain.foreign(wallets[Math.floor(rnd() * LANES)]!);
    if ((rnd() < 0.003 || steps % 307 === 0) && queue.length > 0) {
      // Someone else does a queued item's work: when we send it, simulation refuses.
      chain.done.set(queue[0]!, 1);
      chain.count("done-elsewhere");
    }
    chain.silentNoopRate = 0.01;
    chain.revertRate = 0.01;
    chain.rejectRate = 0.003;
    clock.advance(Math.floor(rnd() * 3_000));
    for (const lane of lanes) await lane.tick();
    for (const lane of lanes)
      if (lane.halted) {
        bump("halt");
        lane.resume(); // the operator, after looking
      }
    settle();
    if (rnd() < 0.002 || steps % 401 === 0) await restart();
  }

  // Drain: no faults, normal fees, keep mining and ticking until nothing is pending.
  for (const e of [A, B]) e.enabled = false;
  chain.silentNoopRate = 0;
  chain.revertRate = 0;
  chain.rejectRate = 0;
  chain.baseFee = 20_000_000_000n;
  chain.gasPrice = 25_000_000_000n;
  for (let i = 0; i < 200 && (rig.journal.all().some((r) => r.state === "pending") || queue.length || inflight.size); i++) {
    for (const lane of lanes) {
      if (lane.halted) lane.resume();
      if (!lane.hasPending() && queue.length) {
        const id = queue.shift()!;
        const r = await lane.submit(action(id));
        if (r.status === "submitted" || r.status === "dropped") inflight.set(r.actionId, id);
        else if (r.status === "refused" && r.reason === "simulated-revert") doneByUs.add(id);
        else queue.unshift(id);
      }
    }
    chain.mine();
    clock.advance(6_000);
    for (const lane of lanes) await lane.tick();
    settle();
  }

  // ───────────── the invariants
  const rows = rig.journal.all();
  const report = { N, SEED, steps, rows: rows.length, chainCounts: chain.counts, driver: c };
  console.log(JSON.stringify(report));

  assert.equal(rows.filter((r) => r.state === "pending").length, 0, "1. no unknown outcome survives reconciliation");

  const included = new Map<string, string>();
  for (const r of rows.filter((r) => r.state === "included")) {
    const k = `${r.wallet}:${r.nonce}`;
    assert.ok(!included.has(k), `2. two included rows at ${k}`);
    included.set(k, r.hash);
    assert.equal(chain.consumed.get(r.wallet)?.get(r.nonce), r.hash, `2. included row at ${k} is the chain's transaction`);
  }
  const ours = new Set(rows.map((r) => r.hash));
  for (const w of wallets) {
    const L = chain.nonceOf(w);
    for (let n = 0; n < L; n++) {
      const h = chain.consumed.get(w)!.get(n)!;
      const at = rows.filter((r) => r.wallet === w && r.nonce === n);
      if (ours.has(h)) assert.equal(included.get(`${w}:${n}`), h, `3. our tx at ${w}:${n} is recorded as included`);
      else {
        assert.ok(chain.mined.get(h)!.foreign, `3. ${w}:${n} was consumed by an unknown hash`);
        for (const r of at) assert.ok(r.state === "dropped" || (r.state === "replaced" && r.replaced_by === "foreign"), `3. row ${r.id} at a foreign nonce is ${r.state}`);
      }
      for (const r of at.filter((r) => r.state === "replaced" && r.replaced_by !== "foreign")) assert.equal(r.replaced_by, h, `3. replaced_by names the nonce's transaction`);
    }
    for (const r of rows.filter((r) => r.wallet === w && r.state !== "dropped")) assert.ok(r.nonce < L, `4. gap: row ${r.id} nonce ${r.nonce} ≥ chain nonce ${L}`);
  }
  for (const r of rows.filter((r) => r.state === "dropped")) assert.equal(r.out, 0, "5. dropped only if it never left");

  assert.equal(chain.counts["exec-double"] ?? 0, 0, "6. no work executed twice (double send)");
  assert.equal(queue.length + inflight.size, 0, "6. every work item reached an end");
  for (let i = 1; i <= N; i++) assert.equal(chain.done.get(workId(i)), 1, `6. work ${i} done exactly once`);
  assert.ok(rows.length >= N, `at least ${N} signed sends (got ${rows.length})`);

  // 7. Every fault class fired. n = 0 is a stop, not a pass.
  for (const k of [
    "fault:reject-before", "fault:5xx-before", "fault:5xx-after", "fault:timeout-before", "fault:timeout-after", "fault:read-5xx",
    "fault:chain-reject", "evict", "fee-flip", "foreign", "done-elsewhere", "exec-revert", "exec-silent-noop", "mempool-replaced",
  ])
    assert.ok((chain.counts[k] ?? 0) > 0, `7. fault ${k} never fired`);
  for (const k of ["restart", "halt", "outcome:dropped", "outcome:replaced", "outcome:included:no-proof", "outcome:included:reverted"])
    assert.ok((c[k] ?? 0) > 0, `7. path ${k} never exercised`);
  rig.close();
});
