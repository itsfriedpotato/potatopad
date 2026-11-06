/**
 * Keeper audit step 3a, adversarial review round 2 (duplicate-send hunt over A-2 and H1): the reviewer's three
 * proofs, inverted into regression tests that assert the fixed behaviour. Simulated chain only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { nullLogger } from "../../src/core/log/index.ts";
import { IN_FLIGHT } from "../../src/core/journal/index.ts";
import { Planner } from "../../src/core/planner/index.ts";
import { firing } from "../../src/core/alerts/index.ts";
import { SimChain, SimEndpoint, simNet, WORK, DONE_TOPIC, workData, workId, SIM_CHAIN_ID } from "../fakes/chain.ts";
import { Rig } from "../fakes/rig.ts";
import { FakeClock } from "../fakes/arc.ts";
import { UNSETTLED_ALERT_MS } from "../../src/core/sender/index.ts";
const ok = (id: number, result: unknown) => ({ status: 200, body: JSON.stringify({ jsonrpc: "2.0", id, result }) });
const rpcErr = (id: number, code: number, message: string) => ({ status: 200, body: JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }) });
const work = (t: string, w = 1) => ({ module: "m", kind: "work", to: WORK as `0x${string}`, data: workData(workId(w)), targets: [t], proof: [{ target: t, address: WORK, topic0: DONE_TOPIC }] });

test("R2-1 (H): a refused first attempt is not written off while a send endpoint is rate-limited and was not asked; the work runs once", async () => {
  const chain = new SimChain(), clock = new FakeClock();
  const A = new SimEndpoint("https://a.sim", chain), B = new SimEndpoint("https://b.sim", chain);
  const net = simNet(A, B);
  const transport = async (url: string, body: string, t: unknown) => {
    const r = JSON.parse(body);
    if (!Array.isArray(r)) {
      if (r.method === "eth_sendRawTransaction" && url === A.url) return rpcErr(r.id, -32000, "transaction rejected");
      if (r.method === "eth_sendRawTransaction" && url === B.url) { await net(url, body, t as never); return rpcErr(r.id, -32000, "transaction rejected"); } // gateway forwarded, then refused
      if (r.method === "eth_getTransactionByHash" && url === A.url) return ok(r.id, null); // public node does not see the relay's mempool
      if (r.method === "eth_getTransactionByHash" && url === B.url) return { status: 429, body: "too many requests" };
    }
    return net(url, body, t as never);
  };
  const rig = await Rig.open({ chainId: SIM_CHAIN_ID, transport: transport as never, urls: [{ url: A.url, canSend: true }, { url: B.url, canSend: true }], now: clock.now, sleep: clock.sleep, log: nullLogger });
  try {
    const l0 = await rig.lane(0), l1 = await rig.lane(1);
    const r = await l0.submit(work("w1"));
    assert.equal(r.status, "submitted");
    assert.equal(rig.journal.all()[0]!.send_status, "rejected");
    clock.advance(l0.opts.dropMs);
    await l0.tick(); // B answers 429 → deferred, B rate-limited ~1-2 s
    const after1 = rig.journal.all()[0]!.state;
    await l0.tick(); // B is still rate-limited and is not asked: the negative waits for it
    const row = rig.journal.all()[0]!;
    assert.deepEqual([after1, row.state], ["pending", "pending"]);
    const inflight = rig.store.db.get(`SELECT 1 FROM tx_journal j, json_each(j.targets) t WHERE ${IN_FLIGHT("j")} AND t.value='w1'`);
    assert.ok(inflight, "the work stays in flight, so no other lane plans it");
    void l1;
    chain.mine();
    assert.equal(chain.executions.get(workId(1)), 1, "the forwarded transaction ran once");
  } finally { rig.close(); }
});

test("R2-2 (H): a provisional inclusion that lost to its own same-nonce sibling moves to the sibling; an inclusion left uncorroborated alerts", async () => {
  const chain = new SimChain(), clock = new FakeClock();
  const A = new SimEndpoint("https://a.sim", chain), B = new SimEndpoint("https://b.sim", chain);
  const net = simNet(A, B);
  let fake: string | undefined;
  const transport = async (url: string, body: string, t: unknown) => {
    const r = JSON.parse(body);
    if (!Array.isArray(r) && fake && url === A.url && r.method === "eth_getTransactionReceipt" && String(r.params[0]).toLowerCase() === fake)
      return ok(r.id, { transactionHash: fake, blockNumber: "0x" + chain.head.toString(16), status: "0x1", logs: [{ address: WORK, topics: [DONE_TOPIC, "0x" + workId(1)], data: "0x", logIndex: "0x0" }] });
    return net(url, body, t as never);
  };
  const rig = await Rig.open({ chainId: SIM_CHAIN_ID, transport: transport as never, urls: [{ url: A.url, canSend: true }, { url: B.url, canSend: false }], now: clock.now, sleep: clock.sleep, log: nullLogger });
  try {
    const l0 = await rig.lane(0);
    const r = await l0.submit(work("w1"));
    const x1 = (r as { hash: string }).hash;
    chain.gasPrice = chain.gasPrice * 2n; // market moves: fee-bumped sibling X2
    clock.advance(l0.opts.dropMs);
    await l0.tick();
    assert.equal(rig.journal.all().length, 2, "replacement signed");
    fake = x1; // A (a node on a minority fork / pre-reorg view) reports X1 mined
    await l0.tick();
    console.log("states", rig.journal.all().map(x => [x.hash.slice(0, 10), x.state, x.settled]));
    fake = undefined; // A rejoins the canonical chain, where X2 consumed the nonce
    chain.mine();
    for (let i = 0; i < 20; i++) { clock.advance(60_000); await l0.tick(); chain.mine(); }
    const rows = rig.journal.all();
    assert.deepEqual(rows.map(x => [x.hash === x1, x.state, x.settled]), [[true, "replaced", 1], [false, "included", 1]], "the sibling that mined holds the inclusion");
    const inflight = rig.store.db.get(`SELECT 1 FROM tx_journal j, json_each(j.targets) t WHERE ${IN_FLIGHT("j")} AND t.value='w1'`);
    assert.equal(inflight, undefined, "settled: no longer in flight");
    assert.equal(firing(rig.store, "unsettled:").length, 0);
  } finally { rig.close(); }
});

test("R2-3 (M): p6p7 keeps a target while its inclusion is provisional, and re-opened work planned again under a new target id is cancelled, never re-sent", async () => {
  const chain = new SimChain(), clock = new FakeClock();
  const A = new SimEndpoint("https://a.sim", chain), B = new SimEndpoint("https://b.sim", chain);
  const net = simNet(A, B);
  let fake: string | undefined;
  const transport = async (url: string, body: string, t: unknown) => {
    const r = JSON.parse(body);
    if (!Array.isArray(r) && fake && url === A.url && r.method === "eth_getTransactionReceipt" && String(r.params[0]).toLowerCase() === fake)
      return ok(r.id, { transactionHash: fake, blockNumber: "0x" + chain.head.toString(16), status: "0x1", logs: [{ address: WORK, topics: [DONE_TOPIC, "0x" + workId(42)], data: "0x", logIndex: "0x0" }] });
    return net(url, body, t as never);
  };
  const rig = await Rig.open({ chainId: SIM_CHAIN_ID, transport: transport as never, urls: [{ url: A.url, canSend: true }, { url: B.url, canSend: false }], now: clock.now, sleep: clock.sleep, log: nullLogger });
  const TOKEN = "0x" + "10".repeat(20);
  const planner = new Planner(rig.store);
  try {
    const l0 = await rig.lane(0), l1 = await rig.lane(1);
    const t1 = planner.enqueue({ module: "p6p7", kind: "collect", token: TOKEN, calldata: "0x01", valueUsd: 50, hasValue: true, floorEligible: true }, clock.now())!;
    const p6 = (id: number) => ({ module: "p6p7", kind: "collect", to: WORK as `0x${string}`, data: workData(workId(42)), targets: [String(id)], proof: [{ target: String(id), address: WORK, topic0: DONE_TOPIC }] });
    const r = await l0.submit(p6(t1.id));
    const x = (r as { hash: string }).hash;
    chain.evict(x); // X never mines (it is not in the canonical chain)
    fake = x;       // but endpoint A reports a receipt for it
    await l0.tick();
    assert.deepEqual([rig.journal.byHash(x)!.state, rig.journal.byHash(x)!.settled], ["included", 0]);
    planner.reconcileJournal(clock.now());
    assert.ok(rig.store.db.get("SELECT id FROM targets WHERE id=?", t1.id), "a provisional inclusion does not complete the target");
    // Even if the target is gone (deleted by an operator, or by a deeper reorg after it settled), re-planned work is matched by its call.
    rig.store.db.run("DELETE FROM targets WHERE id=?", t1.id);
    clock.advance(11 * 60_000); await l0.tick(); await l1.tick(); // past the 10-min cooldown
    const t2 = planner.enqueue({ module: "p6p7", kind: "collect", token: TOKEN, calldata: "0x01", valueUsd: 50, hasValue: true, floorEligible: true }, clock.now())!;
    const r2 = await l1.submit(p6(t2.id));
    assert.equal(r2.status, "submitted");
    chain.mine(); // Y executes the work
    await l1.tick();
    fake = undefined; // A rejoins: X's inclusion is gone; lane 0's nonce 0 is free again
    for (let i = 0; i < 10; i++) { clock.advance(40_000); await l0.tick(); chain.mine(); }
    assert.equal(chain.executions.get(workId(42)), 1, "the work ran once");
    assert.ok(rig.journal.all().some(z => z.wallet === l0.wallet && z.nonce === 0 && z.kind === "cancel"), "the re-opened nonce is filled by a cancel");
  } finally { rig.close(); }
});

test("R2-2 (H): an inclusion no second endpoint ever corroborates raises a critical unsettled alert", async () => {
  const chain = new SimChain(), clock = new FakeClock();
  const A = new SimEndpoint("https://a.sim", chain), B = new SimEndpoint("https://b.sim", chain);
  const net = simNet(A, B);
  const transport = async (url: string, body: string, t: unknown) => {
    const r = JSON.parse(body);
    if (!Array.isArray(r) && url === B.url && r.method === "eth_getTransactionReceipt") return ok(r.id, null); // a node that never serves receipts
    return net(url, body, t as never);
  };
  const rig = await Rig.open({ chainId: SIM_CHAIN_ID, transport: transport as never, urls: [{ url: A.url, canSend: true }, { url: B.url, canSend: false }], now: clock.now, sleep: clock.sleep, log: nullLogger });
  try {
    const l0 = await rig.lane(0);
    await l0.submit(work("w1"));
    chain.mine();
    await l0.tick();
    assert.equal(firing(rig.store, "unsettled:").length, 0);
    clock.advance(UNSETTLED_ALERT_MS);
    await l0.tick();
    assert.equal(firing(rig.store, "unsettled:")[0]?.severity, "critical");
  } finally { rig.close(); }
});
