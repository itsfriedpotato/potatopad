/**
 * AUDIT step 2, surface (e): registry and quarantine. Repro tests for every H and M finding in
 * the round-1 report (e-registry.md). Each body asserts the DESIRED behaviour and fails on the
 * current code when run with AUDIT_RUN=1; by default every test is skipped.
 *
 *   AUDIT_RUN=1 node --test test/audit/e-registry.test.ts
 *
 * Simulated chain and in-memory stores only; nothing leaves the process.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Address, Hex } from "viem";
import { Store } from "../../src/core/store/index.ts";
import { clearRequests, requestQuarantineClear } from "../../src/core/registry/quarantine.ts";
import { P9Store } from "../../src/modules/p9/persistence.ts";
import { P9Reader } from "../../src/modules/p9/read.ts";
import type { Launch } from "../../src/modules/p9/read.ts";
import { P9Planner } from "../../src/modules/p9/planner.ts";
import { P9Module } from "../../src/modules/p9/module.ts";
import { isP9Quarantined } from "../../src/modules/p9/quarantine.ts";
import { SimChain, SimEndpoint, simNet, WORK, DONE_TOPIC, workData, workId, SIM_CHAIN_ID } from "../fakes/chain.ts";
import { Rig } from "../fakes/rig.ts";
import { FakeClock } from "../fakes/arc.ts";

const RUN = process.env.AUDIT_RUN === '1';

const a = (n: number) => ("0x" + n.toString(16).padStart(40, "0")) as Address;

// ---------------------------------------------------------------- sender harness (E-1, E-2)

const PORTAL6 = "0xa5628a11c412596e1f63b75a2c0284f843c549d6";
const TOKEN = a(0x1001);

async function laneRig(hooks?: { afterInsert?: (id: number) => void }) {
  const chain = new SimChain();
  const A = new SimEndpoint("https://a.sim", chain);
  const clock = new FakeClock();
  const rig = await Rig.open({
    chainId: SIM_CHAIN_ID, transport: simNet(A), urls: [{ url: A.url, canSend: true }], dbPath: ":memory:",
    now: clock.now, sleep: clock.sleep, ...(hooks ? { hooks } : {}),
  });
  const s = rig.store;
  // One P6/P7 launch with one target (id 1). The action below carries that target id, exactly as
  // the P6/P7 runner's bundle does, so journalWorkQuarantined recognises it.
  s.db.run("INSERT INTO launches(module,token,portal,discovered_block,extra,created_at,updated_at) VALUES('p6p7',?,?,1,'{}',1,1)", TOKEN, PORTAL6);
  s.db.run("INSERT INTO targets(id,module,kind,token,calldata,value_usd,next_eligible_at,created_at,updated_at) VALUES(1,'p6p7','collect',?,'0x01',50,0,1,1)", TOKEN);
  const quarantine = () => s.db.run(`INSERT INTO registry_quarantine(module,portal,idx,token,cause,replaced_by,block,detail,quarantined_at)
      VALUES('p6p7',?,0,?,'replaced',NULL,1,'{}',1)`, PORTAL6, TOKEN);
  const id = workId(42);
  const action = { module: "p6p7", kind: "collect", to: WORK as `0x${string}`, data: workData(id), targets: ["1"], proof: [{ target: "1", address: WORK, topic0: DONE_TOPIC }] };
  return { chain, clock, rig, action, quarantine, id };
}

test("E-1: a new send for a launch quarantined since the caller's last check is refused at sign time", { skip: RUN ? false : 'AUDIT E-1 (L, merged with C-6 after round 2): repro, un-skip in step 3' }, async () => {
  const { chain, rig, action, quarantine, id } = await laneRig();
  try {
    const lane = await rig.lane(0);
    // The quarantine commits after the planner reserved the target (runner.ts awaits priceNow for
    // later rows; the holder process re-checks, then the sender awaits reconcile/nonce/gas/preflight)
    // and before Lane.submit signs. Modelled here by committing it just before submit.
    quarantine();
    const r = await lane.submit(action);
    assert.notEqual(r.status, "submitted", "the sender must not sign new work for a launch that is quarantined now");
    assert.equal(rig.journal.all().length, 0, "nothing journaled");
    assert.equal(chain.mempool.size, 0, "nothing broadcast");
    chain.mine();
    assert.equal(chain.done.get(id), undefined, "the quarantined launch's work never executed");
  } finally {
    rig.close();
  }
});

test("E-2: a dropped tx for a launch quarantined since it was signed is not rebroadcast; its nonce is filled by a cancel", { skip: RUN ? false : 'AUDIT E-2 (L, merged into A-6 after round 2): repro, un-skip in step 3' }, async () => {
  const { chain, clock, rig, action, quarantine, id } = await laneRig();
  try {
    const lane = await rig.lane(0);
    const r = await lane.submit(action);
    assert.equal(r.status, "submitted");
    const hash = (r as { hash: string }).hash;
    assert.ok(chain.evict(hash), "the node drops it from its mempool");
    quarantine(); // the registry reorg lands while the tx is out
    clock.advance(lane.opts.dropMs);
    await lane.tick();
    chain.mine();
    await lane.tick();
    assert.equal(chain.done.get(id), undefined, "quarantined work must not reach the chain again (same-raw rebroadcast)");
    assert.ok(rig.journal.atNonce(lane.wallet, 0).some(x => x.kind === "cancel"), "the nonce is filled by a 0-value cancel");
  } finally {
    rig.close();
  }
});

test("E-2 (restart variant): a journaled-but-never-broadcast tx for a launch quarantined meanwhile is never first-broadcast", { skip: RUN ? false : 'AUDIT E-2 (L, merged into A-6 after round 2): repro, un-skip in step 3' }, async () => {
  let crash = true;
  const { chain, rig, action, quarantine, id } = await laneRig({ afterInsert: () => { if (crash) throw new Error("simulated crash"); } });
  try {
    const lane = await rig.lane(0);
    await assert.rejects(lane.submit(action), /simulated crash/);
    crash = false;
    assert.deepEqual(rig.journal.all().map(x => [x.state, x.broadcasts]), [["pending", 0]]);
    quarantine(); // quarantined while the process was down
    await lane.tick();
    chain.mine();
    await lane.tick();
    assert.equal(chain.done.get(id), undefined, "the first-ever broadcast of quarantined work must not happen");
  } finally {
    rig.close();
  }
});

// ---------------------------------------------------------------- P9 harness (E-3, E-4), as test/h22c-p9-quarantine.test.ts

const PORTAL = a(9), W = a(99);
const L = (n: number): Launch => ({ token: a(0x100 + n), hook: a(0x200 + n), escrow: a(0x300 + n), locker: a(0x400 + n), quote: a(6),
  poolId: ("0x" + n.toString(16).padStart(64, "0")) as Hex, positionId: BigInt(n), tickStart: -1, tickBond: 1, tokenIsToken0: true });
const reRecord = (l: Launch, positionId: bigint): Launch => ({ ...l, positionId });
const addresses = { executor: a(3), router: a(10), creatorRegistry: a(11), desk: a(12), lineControl: a(13), quoteRegistry: a(14) };

function p9rig() {
  const chain = { registry: [] as Launch[], fork: 1 };
  const s = Store.open(":memory:"), store = new P9Store(s);
  const reader = new P9Reader({ async request<T>() { return "0x0" as T; } }, PORTAL);
  reader.call = async <T>(...[_c, _to, name]: Parameters<P9Reader["call"]>): Promise<T> => {
    if (name === "launchCount") return BigInt(chain.registry.length) as T;
    return undefined as T;
  };
  reader.discover = async (block, start = 0n, limit = 100) => {
    const total = BigInt(chain.registry.length);
    if (start > total) throw Error("launch count regressed");
    const end = Math.min(chain.registry.length, Number(start) + limit);
    return { status: "configured" as const, total, next: BigInt(end), launches: chain.registry.slice(Number(start), end), block };
  };
  const planner = new P9Planner(reader, store, addresses, [W], { floorRaw: { [a(6)]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 },
    { async simulate() { return { status: "0x1", blockNumber: "0xb", logs: [] }; } });
  const m = new P9Module(planner);
  m.header = async (b: bigint) => ({ hash: ("0x" + chain.fork.toString(16).padStart(32, "0") + b.toString(16).padStart(32, "0")) as Hex, timestamp: "0x64" });
  return { chain, s, store, m };
}

test("E-3: a launch the reorg moved AND re-recorded (positionId follows mint order) has a clear path", { skip: RUN ? false : 'AUDIT E-3 (M after round 2): repro, un-skip in step 3' }, async () => {
  const r = p9rig();
  r.chain.registry = [L(1), L(2), L(3)];
  await r.m.discover(100n);
  // The reorg swaps L2 and L3. Their position NFTs are minted in launch order, so each one's
  // positionId changes with its index: the same tokens, at new indexes, with new records.
  r.chain.fork = 2;
  const l2 = reRecord(L(2), 3n), l3 = reRecord(L(3), 2n);
  r.chain.registry = [L(1), l3, l2];
  await r.m.discover(101n);
  assert.equal(isP9Quarantined(r.s.db, L(2).token), true);
  // Keyless clear: filed at the moved launch's new index (2); the crank refuses it and says
  // "file a new request with --ack-record-change" ...
  requestQuarantineClear(r.s, { module: "p9", token: L(2).token, operator: "ops", reason: "verified live at index two" });
  await r.m.applyQuarantineClears(101n);
  const first = clearRequests(r.s, "p9", L(2).token)[0]!;
  assert.equal(first.state, "refused");
  assert.match(JSON.parse(first.detail!).why, /--ack-record-change/);
  // ... so the operator does exactly that. Desired: the acknowledged request is accepted and applied.
  // Current code: requestQuarantineClear throws "applies only to a launch whose record changed under
  // the same token at the same index", so the launch can never be cleared without hand-written SQL.
  requestQuarantineClear(r.s, { module: "p9", token: L(2).token, operator: "ops", reason: "positionId 2 -> 3 verified, moved 1 -> 2", ackRecordChange: true });
  await r.m.applyQuarantineClears(101n);
  assert.equal(clearRequests(r.s, "p9", L(2).token)[1]!.state, "applied");
  assert.equal(isP9Quarantined(r.s.db, L(2).token), false);
  r.s.close();
});

test("E-4: an unacknowledged Q1 record change cannot be cleared keylessly after a later remove-and-restore reorg", { skip: RUN ? false : 'AUDIT E-4 (L after round 2): repro, un-skip in step 3' }, async () => {
  const r = p9rig();
  r.chain.registry = [L(1), L(2)];
  await r.m.discover(100n);
  // Reorg 1 (Q1): the same token at the same index, positionId 2 -> 77. Needs --ack-record-change.
  r.chain.fork = 2;
  const changed = reRecord(L(2), 77n);
  r.chain.registry = [L(1), changed];
  await r.m.discover(101n);
  assert.throws(() => requestQuarantineClear(r.s, { module: "p9", token: L(2).token, operator: "ops", reason: "no ack attempt" }), /--ack-record-change/);
  // Reorg 2: launchCount shrinks to 1, so index 1 is 'removed' (the quarantine row now holds the
  // already-changed record, positionId 77). Then the chain grows again with the same changed record.
  r.chain.fork = 3;
  r.chain.registry = [L(1)];
  await r.m.discover(102n);
  r.chain.registry = [L(1), changed];
  await r.m.discover(103n);
  // A keyless clear must still be refused: nobody acknowledged positionId 2 -> 77.
  // Current code: the newest quarantine row is 'removed' with record 77, so p9RecordChange() is
  // undefined at filing, applyP9Clear sees sameRecord, and the clear applies to EVERY active row
  // of the token, including the unacknowledged Q1 one.
  let filed = true;
  try { requestQuarantineClear(r.s, { module: "p9", token: L(2).token, operator: "ops", reason: "live at index one again" }); } catch { filed = false; }
  if (filed) await r.m.applyQuarantineClears(103n);
  assert.notEqual(clearRequests(r.s, "p9", L(2).token).at(-1)?.state, "applied", "an unacknowledged record change was cleared keylessly");
  assert.equal(isP9Quarantined(r.s.db, L(2).token), true);
  r.s.close();
});
