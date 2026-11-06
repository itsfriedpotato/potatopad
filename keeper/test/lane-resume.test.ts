/**
 * H17: operator resume of a halted lane across a process boundary and a restart.
 * Simulated chain only; anvil's public default key #0; nothing leaves the process.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { SimChain, SimEndpoint, simNet, WORK, DONE_TOPIC, workData, workId, SIM_CHAIN_ID } from "./fakes/chain.ts";
import { Rig, tmpDir } from "./fakes/rig.ts";
import { FakeClock } from "./fakes/arc.ts";
import { firing, raiseAlert } from "../src/core/alerts/index.ts";
import { nullLogger } from "../src/core/log/index.ts";
import { cancelLaneResume, requestLaneResume, resumeRequests, ResumeRequestError } from "../src/core/sender/resume.ts";
import { laneResume } from "../scripts/lane-resume.ts";

async function simRig(dbPath?: string, chain = new SimChain(), clock = new FakeClock()) {
  const A = new SimEndpoint("https://a.sim", chain);
  const rig = await Rig.open({ chainId: SIM_CHAIN_ID, transport: simNet(A), urls: [{ url: A.url, canSend: true }],
    now: clock.now, sleep: clock.sleep, ...(dbPath ? { dbPath } : {}) });
  const action = (i: number) => ({ module: "m", kind: "work", to: WORK as `0x${string}`, data: workData(workId(i)), targets: [`w${i}`], proof: [{ target: `w${i}`, address: WORK, topic0: DONE_TOPIC }] });
  return { chain, clock, rig, action };
}

const request = (rig: Rig, wallet: string, ackNonce: number) =>
  requestLaneResume(rig.store, { chainId: SIM_CHAIN_ID, wallet, ackNonce, reason: "legacy keeper stopped; two transfers verified", operator: "ops-test" });

test("H17: a second-sender halt survives restart; only an exact-nonce operator request resumes it, and new foreign use halts again", async () => {
  const dbPath = join(tmpDir(), "keeper.sqlite");
  const { chain, clock, rig, action } = await simRig(dbPath);
  const lane = await rig.lane(0);
  await lane.submit(action(1));
  chain.mine();
  await lane.tick();
  chain.foreign(lane.wallet);
  chain.foreign(lane.wallet);
  assert.equal(((await lane.submit(action(2))) as { reason: string }).reason, "halted");
  rig.crash();
  clock.advance(61_000);

  const { rig: rig2, action: action2 } = await simRig(dbPath, chain, clock);
  const lane2 = await rig2.lane(0);
  assert.match(lane2.halted ?? "", /second-sender alert is firing/);

  // Without a firing alert for that exact wallet nothing can be filed.
  assert.throws(() => request(rig2, "0x70997970c51812dc3a010c7d01b50e0d17dc79c8", 0), ResumeRequestError);
  assert.throws(() => requestLaneResume(rig2.store, { chainId: SIM_CHAIN_ID, wallet: lane2.wallet, ackNonce: 3, reason: "short", operator: "x" }), /at least 8/);

  // A wrong acknowledgement is refused with what the lane saw; the halt and alert stay.
  request(rig2, lane2.wallet, 2);
  assert.throws(() => request(rig2, lane2.wallet, 3), /already pending/);
  await lane2.tick();
  let rows = resumeRequests(rig2.store, SIM_CHAIN_ID, lane2.wallet);
  assert.equal(rows[0]!.state, "refused");
  assert.deepEqual(JSON.parse(rows[0]!.detail!), { why: "acknowledged nonce does not match the chain", ackNonce: 2, latest: 3 });
  assert.ok(lane2.halted);
  assert.equal(firing(rig2.store, "second-sender:").length, 1);
  assert.equal(((await lane2.submit(action2(2))) as { reason: string }).reason, "halted");

  // The exact live nonce: applied atomically (floor, alert, request), and the lane sends at that nonce.
  request(rig2, lane2.wallet, 3);
  await lane2.tick();
  rows = resumeRequests(rig2.store, SIM_CHAIN_ID, lane2.wallet);
  assert.equal(rows[1]!.state, "applied");
  assert.equal(lane2.halted, undefined);
  assert.equal(firing(rig2.store, "second-sender:").length, 0);
  assert.equal(rig2.journal.floor(lane2.wallet), 3);
  const sent = await lane2.submit(action2(2));
  assert.deepEqual([sent.status, (sent as { nonce: number }).nonce], ["submitted", 3]);
  chain.mine();
  await lane2.tick();

  // An applied request is spent: fresh foreign activity halts again.
  chain.foreign(lane2.wallet);
  assert.equal(((await lane2.submit(action2(3))) as { reason: string }).reason, "halted");
  rig2.close();
});

test("H17: a foreign transaction still in the mempool, or our own unresolved nonce, refuses the request", async () => {
  const { chain, rig, action } = await simRig();
  const lane = await rig.lane(0);
  await lane.submit(action(1));
  chain.mine();
  await lane.tick();
  chain.foreign(lane.wallet);
  assert.equal(((await lane.submit(action(2))) as { reason: string }).reason, "halted");
  // Something else signed nonce 2 and it is still waiting in a mempool.
  chain.mempool.set(`${lane.wallet}:2`, { hash: "0x" + "fe".repeat(32), raw: "0x", from: lane.wallet, nonce: 2, to: lane.wallet, data: "0x", gas: 21_000n, gasPrice: chain.gasPrice, foreign: true });
  request(rig, lane.wallet, 2);
  await lane.tick();
  assert.deepEqual(JSON.parse(resumeRequests(rig.store, SIM_CHAIN_ID, lane.wallet)[0]!.detail!), { why: "foreign transactions are still pending in the mempool", latest: 2, pending: 3 });
  assert.ok(lane.halted);
  rig.close();

  // Our own transaction unresolved at the time of the request.
  const s = await simRig();
  const lane2 = await s.rig.lane(0);
  await lane2.submit(s.action(1));
  raiseAlert(s.rig.store, nullLogger, `second-sender:${SIM_CHAIN_ID}:${lane2.wallet}`, "critical", { nonce: 0 });
  request(s.rig, lane2.wallet, 0);
  await lane2.tick();
  const row = resumeRequests(s.rig.store, SIM_CHAIN_ID, lane2.wallet)[0]!;
  assert.equal(row.state, "refused");
  assert.equal(JSON.parse(row.detail!).why, "this lane has unresolved transactions");
  assert.equal(firing(s.rig.store, "second-sender:").length, 1);
  s.rig.close();
});

test("H17: the operator CLI files and lists requests from KEEPER_DB_PATH without RPC or keys", async () => {
  const dbPath = join(tmpDir(), "keeper.sqlite");
  const { chain, rig, action } = await simRig(dbPath);
  const lane = await rig.lane(0);
  await lane.submit(action(1));
  chain.mine();
  await lane.tick();
  chain.foreign(lane.wallet);
  await lane.submit(action(2));
  const env = { KEEPER_DB_PATH: dbPath, KEEPER_CHAIN_ID: String(SIM_CHAIN_ID) };
  assert.throws(() => laneResume(["--wallet", lane.wallet, "--ack-nonce", "x", "--operator", "a", "--reason", "investigated twice"], env), /--ack-nonce/);
  assert.throws(() => laneResume(["--wallet", lane.wallet, "--ack-nonce", "2"], {}), /KEEPER_DB_PATH/);
  const filed = laneResume(["--wallet", lane.wallet.toUpperCase().replace("0X", "0x"), "--ack-nonce", "2", "--operator", "ops", "--reason", "legacy keeper stopped and confirmed"], env) as { id: number; state: string; alert: { nonce: number } };
  assert.equal(filed.state, "pending");
  assert.equal(filed.alert.nonce, 1);
  await lane.tick();
  const listed = laneResume(["--wallet", lane.wallet, "--status"], env) as { state: string }[];
  assert.deepEqual(listed.map(r => r.state), ["applied"]);
  assert.equal(lane.halted, undefined);
  rig.close();
});

test("H17: a failure inside the apply transaction changes nothing; a stuck request can be cancelled", async () => {
  const { chain, rig, action } = await simRig();
  const lane = await rig.lane(0);
  await lane.submit(action(1));
  chain.mine();
  await lane.tick();
  chain.foreign(lane.wallet);
  await lane.submit(action(2));
  const { id } = request(rig, lane.wallet, 2);
  rig.store.db.exec("CREATE TRIGGER fail_apply BEFORE UPDATE OF state ON lane_resume_requests WHEN NEW.state = 'applied' BEGIN SELECT RAISE(ABORT, 'injected'); END");
  await assert.rejects(lane.tick(), /injected/);
  assert.equal(rig.journal.floor(lane.wallet), 0, "floor unchanged");
  assert.equal(firing(rig.store, "second-sender:").length, 1, "alert still firing");
  assert.ok(lane.halted);
  assert.equal(resumeRequests(rig.store, SIM_CHAIN_ID, lane.wallet)[0]!.state, "pending");
  rig.store.db.exec("DROP TRIGGER fail_apply");
  assert.throws(() => cancelLaneResume(rig.store, SIM_CHAIN_ID, lane.wallet, id, " "), /operator/);
  cancelLaneResume(rig.store, SIM_CHAIN_ID, lane.wallet, id, "ops");
  assert.throws(() => cancelLaneResume(rig.store, SIM_CHAIN_ID, lane.wallet, id, "ops"), /no pending request/);
  assert.equal(JSON.parse(resumeRequests(rig.store, SIM_CHAIN_ID, lane.wallet)[0]!.detail!).why, "cancelled by operator");
  await lane.tick();
  assert.ok(lane.halted, "a cancelled request is never applied");
  rig.close();
});

test("H17: a request cancelled while the lane reads nonces is not applied", async () => {
  const { chain, rig, action } = await simRig();
  const lane = await rig.lane(0);
  await lane.submit(action(1));
  chain.mine();
  await lane.tick();
  chain.foreign(lane.wallet);
  await lane.submit(action(2));
  const { id } = request(rig, lane.wallet, 2);
  const original = rig.pool.request.bind(rig.pool);
  let armed = true;
  rig.pool.request = (async (method: string, params?: unknown[]) => {
    if (armed && method === "eth_getTransactionCount") { armed = false; cancelLaneResume(rig.store, SIM_CHAIN_ID, lane.wallet, id, "ops"); }
    return original(method, params as never);
  }) as typeof rig.pool.request;
  await lane.tick();
  assert.equal(armed, false, "the cancel ran inside the nonce read");
  assert.ok(lane.halted, "still halted");
  assert.equal(firing(rig.store, "second-sender:").length, 1);
  assert.equal(rig.journal.floor(lane.wallet), 0);
  assert.equal(JSON.parse(resumeRequests(rig.store, SIM_CHAIN_ID, lane.wallet)[0]!.detail!).why, "cancelled by operator");
  rig.close();
});

test("H17: an alert resolved while the lane reads nonces leaves the request pending and the lane halted", async () => {
  const { chain, rig, action } = await simRig();
  const lane = await rig.lane(0);
  await lane.submit(action(1));
  chain.mine();
  await lane.tick();
  chain.foreign(lane.wallet);
  await lane.submit(action(2));
  request(rig, lane.wallet, 2);
  const original = rig.pool.request.bind(rig.pool);
  let armed = true;
  rig.pool.request = (async (method: string, params?: unknown[]) => {
    if (armed && method === "eth_getTransactionCount") { armed = false; rig.store.db.run("UPDATE alerts SET state='resolved' WHERE key LIKE 'second-sender:%'"); }
    return original(method, params as never);
  }) as typeof rig.pool.request;
  await lane.tick();
  assert.equal(armed, false);
  assert.ok(lane.halted);
  assert.equal(rig.journal.floor(lane.wallet), 0);
  assert.equal(resumeRequests(rig.store, SIM_CHAIN_ID, lane.wallet)[0]!.state, "pending");
  await lane.tick();
  assert.equal(JSON.parse(resumeRequests(rig.store, SIM_CHAIN_ID, lane.wallet)[0]!.detail!).why, "no second-sender alert is firing for this wallet");
  rig.close();
});
