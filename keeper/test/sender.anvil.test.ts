/**
 * GK-2 against a real node: anvil, NO fork, anvil's default keys only.
 *
 * Each test starts its own anvil. Faults are injected at the wire (FaultyWire)
 * or with anvil's own controls (automine off, anvil_dropTransaction, base fee).
 * The lane's clock is fake, so T_DROP and the grace period are stepped, not
 * waited for.
 */
import { test, describe, afterEach } from "node:test";
import assert from "node:assert/strict";
import { privateKeyToAccount } from "viem/accounts";
import { Anvil, FaultyWire, ANVIL_CHAIN_ID, PROVE_TOPIC, PROVE, REVERT, NOOP } from "./fakes/anvil.ts";
import { Rig, ANVIL_KEYS, ANVIL_DEPLOYER } from "./fakes/rig.ts";
import type { RigOptions } from "./fakes/rig.ts";
import { FakeClock } from "./fakes/arc.ts";
import type { Action, Lane } from "../src/core/sender/index.ts";
import { LeaseHeld } from "../src/core/sender/index.ts";
import { firing } from "../src/core/alerts/index.ts";

let anvil: Anvil | undefined;
let rigs: Rig[] = [];
afterEach(() => {
  for (const r of rigs) r.close();
  rigs = [];
  anvil?.stop();
  anvil = undefined;
});

async function setup(o: { automine?: boolean; wire?: FaultyWire; rig?: Partial<RigOptions> } = {}) {
  anvil = await Anvil.start();
  const prover = await anvil.deployProver(ANVIL_DEPLOYER);
  if (o.automine === false) await anvil.automine(false);
  const clock = new FakeClock();
  const wire = o.wire ?? new FaultyWire();
  const rig = await Rig.open({
    chainId: ANVIL_CHAIN_ID,
    transport: wire.transport,
    urls: [{ url: anvil.url, canSend: true }],
    now: clock.now,
    sleep: clock.sleep,
    ...o.rig,
  });
  rigs.push(rig);
  const action = (data: `0x${string}`, target = "t1"): Action => ({
    module: "test",
    kind: "prove",
    to: prover,
    data,
    targets: [target],
    proof: [{ target, address: prover, topic0: PROVE_TOPIC }],
  });
  return { anvil: anvil!, prover, clock, wire, rig, action };
}

async function settle(lane: Lane, a: Anvil, clock: FakeClock, rounds = 6) {
  for (let i = 0; i < rounds; i++) {
    const t = await lane.tick();
    if (t.pending === 0) return;
    await a.mine();
    clock.advance(1_000);
  }
}

describe("sender on anvil: the basics", () => {
  test("a proved action: simulated, explicit gas, journaled, broadcast, included, verified by its event", async () => {
    const { anvil, clock, rig, action } = await setup();
    const lane = await rig.lane(0);
    const r = await lane.submit(action(PROVE));
    assert.equal(r.status, "submitted");
    if (r.status !== "submitted") return;
    assert.equal(r.nonce, 0);
    await settle(lane, anvil, clock);
    const o = lane.outcome(r.actionId);
    assert.equal(o.state, "included");
    if (o.state === "included") {
      assert.equal(o.verdict, "proved");
      assert.deepEqual(o.proved, ["t1"]);
    }
    const row = rig.journal.byHash(r.hash)!;
    assert.equal(row.state, "included");
    assert.equal(row.out, 1);
    // Explicit gas: simulated gasUsed × 120%, never eth_estimateGas.
    const tx = await anvil.rpc<{ gas: string; gasPrice: string }>("eth_getTransactionByHash", [r.hash]);
    assert.equal(Number(tx.gas), row.gas);
    assert.ok(!rig.lines.some((l) => l.includes("eth_estimateGas")));
  });

  test("silent no-op: included and succeeded with no proving event is its own outcome, and alerts", async () => {
    const { anvil, clock, rig, action } = await setup();
    const lane = await rig.lane(0);
    const r = await lane.submit(action(NOOP));
    assert.equal(r.status, "submitted");
    await settle(lane, anvil, clock);
    const o = lane.outcome((r as { actionId: string }).actionId);
    assert.equal(o.state, "included");
    assert.equal((o as { verdict: string }).verdict, "no-proof");
    assert.equal(rig.journal.byHash((r as { hash: string }).hash)!.receipt_status, 1, "the receipt was green");
    assert.deepEqual(firing(rig.store, "silent-noop:").map((a) => a.key), ["silent-noop:test:prove"]);
  });

  test("simulated revert: refused before signing, nothing journaled, nothing sent", async () => {
    const { rig, action, wire } = await setup();
    const lane = await rig.lane(0);
    const r = await lane.submit(action(REVERT));
    assert.deepEqual([r.status, (r as { reason: string }).reason], ["refused", "simulated-revert"]);
    assert.equal(rig.journal.all().length, 0);
    assert.equal(wire.count("eth_sendRawTransaction"), 0);
  });

  test("kill switch: KEEPER_SEND off signs nothing, sends nothing, and stops rebroadcasts of a pending row", async () => {
    let on = false;
    const { anvil, clock, rig, action, wire } = await setup({ automine: false, rig: { gate: () => on } });
    const lane = await rig.lane(0);
    const r0 = await lane.submit(action(PROVE));
    assert.deepEqual([r0.status, (r0 as { reason: string }).reason], ["refused", "send-off"]);
    assert.equal(wire.count("eth_sendRawTransaction"), 0);
    on = true;
    const r = await lane.submit(action(PROVE));
    assert.equal(r.status, "submitted");
    await anvil.rpc("anvil_dropTransaction", [(r as { hash: string }).hash]);
    on = false;
    clock.advance(60_000);
    await lane.tick();
    assert.equal(wire.count("eth_sendRawTransaction"), 1, "no rebroadcast while the switch is off");
    on = true;
    await lane.tick();
    assert.equal(wire.count("eth_sendRawTransaction"), 2, "rebroadcast once it is back on");
  });
});

describe("sender on anvil: unknown outcomes and resolution", () => {
  test("drop: evicted from the mempool → same raw rebroadcast after T_DROP → the SAME hash is included", async () => {
    const { anvil, clock, rig, action } = await setup({ automine: false });
    const lane = await rig.lane(0);
    const r = await lane.submit(action(PROVE));
    assert.equal(r.status, "submitted");
    const hash = (r as { hash: string }).hash;
    await anvil.rpc("anvil_dropTransaction", [hash]);
    assert.equal(await anvil.rpc("eth_getTransactionByHash", [hash]), null, "anvil really dropped it");
    await lane.tick();
    assert.equal(rig.journal.byHash(hash)!.broadcasts, 1, "nothing happens before T_DROP");
    clock.advance(lane.opts.dropMs);
    await lane.tick();
    assert.equal(rig.journal.byHash(hash)!.broadcasts, 2, "rebroadcast");
    await anvil.mine();
    await lane.tick();
    const rows = rig.journal.all();
    assert.equal(rows.length, 1, "no new signature: the same raw went out again");
    assert.equal(rows[0]!.state, "included");
    assert.equal(await anvil.nonce(rig.lanes[0]!.wallet), 1);
  });

  test("in a mempool and fairly priced: wait (no rebroadcast, no bump); only once it is stale is it replaced", async () => {
    const { anvil, clock, rig, action } = await setup({ automine: false });
    const lane = await rig.lane(0);
    const r = await lane.submit(action(PROVE));
    const hash = (r as { hash: string }).hash;
    for (let i = 0; i < 3; i++) {
      clock.advance(lane.opts.dropMs);
      await lane.tick();
    }
    assert.equal(rig.journal.byHash(hash)!.broadcasts, 1, "visible in the mempool: not rebroadcast");
    assert.equal(rig.journal.atNonce(lane.wallet, 0).length, 1, "and not replaced");
    clock.advance(lane.opts.dropMs * 2);
    await lane.tick();
    assert.equal(rig.journal.atNonce(lane.wallet, 0).length, 2, "stale: replaced with a fee bump");
    await anvil.mine();
    await lane.tick();
    assert.equal(lane.outcome(rig.journal.byHash(hash)!.action_id).state, "included");
  });

  for (const fault of ["timeout-after", "5xx-after"] as const) {
    test(`${fault} submit: the node took it, we never heard → unknown, never re-signed, resolved by its receipt`, async () => {
      const wire = new FaultyWire();
      const { anvil, clock, rig, action } = await setup({ wire });
      const lane = await rig.lane(0);
      wire.inject("eth_sendRawTransaction", fault);
      const r = await lane.submit(action(PROVE));
      assert.equal(r.status, "submitted");
      const row0 = rig.journal.byHash((r as { hash: string }).hash)!;
      // The hash lookup found it in the mempool/chain, so it is recorded as accepted; it would be 'unknown' if not visible.
      assert.ok(["accepted", "unknown"].includes(row0.send_status));
      assert.equal(row0.out, 1, "may be out: it can never be written off as dropped");
      const again = await lane.submit(action(PROVE, "t2"));
      // automine is on, so it is already mined; reconcile inside submit resolves it first, then t2 gets nonce 1.
      assert.equal(again.status, "submitted");
      assert.equal((again as { nonce: number }).nonce, 1);
      await settle(lane, anvil, clock);
      const rows = rig.journal.all();
      assert.deepEqual(rows.map((x) => [x.nonce, x.state, x.verdict]), [[0, "included", "proved"], [1, "included", "proved"]]);
      assert.equal(await anvil.nonce(lane.wallet), 2, "exactly two transactions on chain");
    });
  }

  test("5xx before the node saw it: unknown → not visible after T_DROP → same raw rebroadcast → included once", async () => {
    const wire = new FaultyWire();
    const { anvil, clock, rig, action } = await setup({ wire });
    const lane = await rig.lane(0);
    wire.inject("eth_sendRawTransaction", "5xx-before");
    const r = await lane.submit(action(PROVE));
    assert.equal(r.status, "submitted");
    const hash = (r as { hash: string }).hash;
    assert.equal(rig.journal.byHash(hash)!.send_status, "unknown");
    const busy = await lane.submit(action(PROVE, "t2"));
    assert.deepEqual([busy.status, (busy as { reason: string }).reason], ["refused", "busy"], "unknown blocks new work on the wallet");
    // The caller must hear "pending", never "dropped": a dropped action's work is re-queued elsewhere, and this one may still land.
    assert.equal(lane.outcome((r as { actionId: string }).actionId).state, "pending");
    clock.advance(lane.opts.dropMs);
    await settle(lane, anvil, clock);
    const rows = rig.journal.all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.state, "included");
    assert.equal(rows[0]!.broadcasts, 2);
  });

  test("nonce passed, receipt not yet visible: looked for again, included (not called foreign)", async () => {
    const wire = new FaultyWire();
    const { anvil, clock, rig, action } = await setup({ wire });
    const lane = await rig.lane(0);
    const r = await lane.submit(action(PROVE));
    const hash = (r as { hash: string }).hash;
    assert.equal(await anvil.nonce(lane.wallet), 1, "mined: the chain's nonce has passed ours");
    wire.inject("eth_getTransactionReceipt", "null", 1);
    await lane.tick();
    assert.ok(rig.journal.byHash(hash)!.nonce_passed_at !== null, "nonce passed with no receipt: noted, not concluded");
    assert.equal(rig.journal.byHash(hash)!.state, "pending");
    await lane.tick();
    assert.equal(rig.journal.byHash(hash)!.state, "included");
    assert.equal(lane.halted, undefined);
    void clock;
  });

  test("nonce taken by another transaction (a second process on the key) → replaced('foreign'), lane halts, critical alert", async () => {
    const { anvil, clock, rig, action } = await setup({ automine: false });
    const lane = await rig.lane(0);
    const r = await lane.submit(action(PROVE));
    const ours = rig.journal.byHash((r as { hash: string }).hash)!;
    // The second sender: same key, same nonce, a higher price, outside this journal.
    const intruder = privateKeyToAccount(ANVIL_KEYS[0]);
    const raw = await intruder.signTransaction({ chainId: ANVIL_CHAIN_ID, type: "legacy", to: intruder.address, value: 0n, nonce: 0, gas: 21_000n, gasPrice: BigInt(ours.gas_price) * 2n });
    await anvil.rpc("eth_sendRawTransaction", [raw]);
    await anvil.mine();
    await lane.tick(); // nonce passed: noted
    assert.equal(rig.journal.byHash(ours.hash)!.state, "pending");
    clock.advance(lane.opts.foreignGraceMs);
    await lane.tick();
    const row = rig.journal.byHash(ours.hash)!;
    assert.deepEqual([row.state, row.replaced_by], ["replaced", "foreign"]);
    assert.match(lane.halted ?? "", /second sender/);
    const a = firing(rig.store, "second-sender:");
    assert.equal(a.length, 1);
    assert.equal(a[0]!.severity, "critical");
    const refused = await lane.submit(action(PROVE, "t2"));
    assert.deepEqual([refused.status, (refused as { reason: string }).reason], ["refused", "halted"]);
    assert.equal(lane.outcome(row.action_id).state, "replaced");
  });

  test("replacement: priced under a rising base fee → same-nonce fee bump → the replacement lands, the original is replaced", async () => {
    const { anvil, clock, rig, action } = await setup({ automine: false });
    const lane = await rig.lane(0);
    const r = await lane.submit(action(PROVE));
    const first = rig.journal.byHash((r as { hash: string }).hash)!;
    // Push the base fee above our price: it cannot be mined, and eth_gasPrice now reads higher.
    await anvil.rpc("anvil_setNextBlockBaseFeePerGas", ["0x" + (BigInt(first.gas_price) * 3n).toString(16)]);
    await anvil.mine();
    assert.equal(await anvil.nonce(lane.wallet), 0, "stuck");
    clock.advance(lane.opts.dropMs);
    await lane.tick();
    const rows = rig.journal.atNonce(lane.wallet, 0);
    assert.equal(rows.length, 2, "a replacement at the same nonce");
    assert.equal(rows[1]!.replaces, first.id);
    assert.ok(BigInt(rows[1]!.gas_price) > BigInt(first.gas_price));
    assert.equal(rows[1]!.action_id, first.action_id, "the same send request");
    await anvil.mine();
    await lane.tick();
    const after = rig.journal.atNonce(lane.wallet, 0);
    assert.deepEqual(after.map((x) => [x.state, x.replaced_by]), [["replaced", rows[1]!.hash], ["included", null]]);
    const o = lane.outcome(first.action_id);
    assert.equal(o.state, "included");
    assert.equal((o as { verdict: string }).verdict, "proved");
  });

  test("two lanes in parallel: two wallets, two nonce sequences, nothing shared", async () => {
    const { anvil, clock, rig, action } = await setup();
    const a = await rig.lane(0);
    const b = await rig.lane(1);
    for (let i = 0; i < 4; i++) {
      const [ra, rb] = await Promise.all([a.submit(action(PROVE, `a${i}`)), b.submit(action(PROVE, `b${i}`))]);
      assert.equal(ra.status, "submitted");
      assert.equal(rb.status, "submitted");
      assert.equal((ra as { nonce: number }).nonce, i);
      assert.equal((rb as { nonce: number }).nonce, i);
      await Promise.all([settle(a, anvil, clock), settle(b, anvil, clock)]);
    }
    for (const l of [a, b]) {
      const rows = rig.journal.all(l.wallet);
      assert.deepEqual(rows.map((x) => x.nonce), [0, 1, 2, 3]);
      assert.ok(rows.every((x) => x.state === "included" && x.verdict === "proved"));
      assert.equal(await anvil.nonce(l.wallet), 4);
    }
  });
});

describe("sender on anvil: restart mid-flight", () => {
  test("crash after the journal write, before the broadcast: on restart the row is broadcast (same raw) and lands once", async () => {
    let crash = true;
    const { anvil, clock, rig, action } = await setup({
      rig: {
        hooks: {
          afterInsert: () => {
            if (crash) throw new Error("simulated crash");
          },
        },
      },
    });
    const lane = await rig.lane(0);
    await assert.rejects(lane.submit(action(PROVE)), /simulated crash/);
    crash = false;
    const row = rig.journal.all()[0]!;
    assert.deepEqual([row.state, row.broadcasts, row.out], ["pending", 0, 1]);
    assert.equal(await anvil.nonce(lane.wallet), 0, "nothing reached the node");
    rig.crash();
    // A new process: same database, a new lease owner. The dead owner's lease is still fresh.
    const rig2 = await Rig.open({ ...rig.o, dbPath: rig.dbPath });
    rigs.push(rig2);
    await assert.rejects(rig2.lane(0), (e: unknown) => e instanceof LeaseHeld);
    clock.advance(61_000);
    const lane2 = await rig2.lane(0);
    await settle(lane2, anvil, clock);
    const rows = rig2.journal.all();
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0]!.hash, rows[0]!.state, rows[0]!.verdict], [row.hash, "included", "proved"]);
    assert.equal(await anvil.nonce(lane2.wallet), 1);
  });

  test("crash with a transaction in the mempool: the journal is reconciled from the store on restart", async () => {
    const { anvil, clock, rig, action } = await setup({ automine: false });
    const lane = await rig.lane(0);
    const r = await lane.submit(action(PROVE));
    const hash = (r as { hash: string }).hash;
    rig.crash();
    await anvil.mine(); // lands while the keeper is down
    clock.advance(61_000);
    const rig2 = await Rig.open({ ...rig.o, dbPath: rig.dbPath });
    rigs.push(rig2);
    const lane2 = await rig2.lane(0); // open() reconciles
    assert.equal(rig2.journal.byHash(hash)!.state, "included");
    const next = await lane2.submit(action(PROVE, "t2"));
    assert.equal((next as { nonce: number }).nonce, 1, "the next nonce follows the reconciled journal");
  });
});
