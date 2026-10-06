/**
 * Keeper audit step 2, surface (b): wallet leases and the supervisor.
 * Repro tests for every High and Medium finding in round1/b-lease.md.
 * Each body asserts the DESIRED behaviour and fails on the audited code.
 * Skipped by default; step 3 runs them with AUDIT_RUN=1 and un-skips as it fixes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SimChain, SimEndpoint, simNet, WORK, DONE_TOPIC, workData, workId, SIM_CHAIN_ID } from "../fakes/chain.ts";
import { Rig, tmpDir } from "../fakes/rig.ts";
import { FakeClock } from "../fakes/arc.ts";
import { nullLogger } from "../../src/core/log/index.ts";
import type { Transport } from "../../src/core/rpc/transport.ts";
import type { Action } from "../../src/core/sender/index.ts";
import { WalletLease } from "../../src/core/sender/lease.ts";
import { Store } from "../../src/core/store/index.ts";
import { superviseServices } from "../../src/core/supervisor/service.ts";
import { status } from "../../src/core/api/status.ts";

const RUN = process.env.AUDIT_RUN === '1';

const work = (i: number): Action => {
  const id = workId(i);
  return { module: "audit-b", kind: "work", to: WORK, data: workData(id), targets: [id],
    proof: [{ target: id, address: WORK, topic0: DONE_TOPIC, topics: ["0x" + id] }] };
};

async function simRig(o: { leaseTtlMs: number; transport?: (net: Transport) => Transport }) {
  const chain = new SimChain(), clock = new FakeClock();
  const ep = new SimEndpoint("https://a.sim", chain);
  const net = simNet(ep);
  const rig = await Rig.open({ chainId: SIM_CHAIN_ID, transport: o.transport ? o.transport(net) : net,
    urls: [{ url: ep.url, canSend: true }], now: clock.now, sleep: clock.sleep, log: nullLogger, leaseTtlMs: o.leaseTtlMs });
  return { chain, clock, rig };
}

test("AUDIT B-1a: a lease that lapsed with no other owner (stall, sleep, clock step) does not wedge the lane forever",
  { skip: RUN ? false : 'AUDIT B-1: repro, un-skip in step 3' }, async () => {
    const { clock, rig } = await simRig({ leaseTtlMs: 60_000 });
    try {
      const lane = await rig.lane(0);
      // The owner process is alive but did not heartbeat for > TTL (event loop blocked,
      // laptop sleep, VM pause, NTP forward step, a dispatch loop in 60 s backoff).
      clock.advance(61_000);
      // Nobody else took the lease: the row still names this owner.
      const row = rig.store.db.get<{ owner: string }>("SELECT owner FROM wallet_leases WHERE wallet = ?", lane.wallet);
      assert.ok(row, "lease row still present");
      await lane.tick();
      assert.equal(lane.halted, undefined, `lane must not stay halted when no other owner exists (halted: ${lane.halted})`);
      const r = await lane.submit(work(1));
      assert.equal(r.status, "submitted", JSON.stringify(r));
    } finally { rig.close(); rmSync(dirname(rig.dbPath), { recursive: true, force: true }); }
  });

test("AUDIT B-1b: a slow submit that outlasts the TTL (RPC deadline 60 s = TTL) does not wedge the lane",
  { skip: RUN ? false : 'AUDIT B-1: repro, un-skip in step 3' }, async () => {
    let slow = false, clockRef: FakeClock | undefined;
    // 4 s of simulated latency per RPC call while `slow`: one submit is ~10 serial calls.
    const { clock, rig } = await simRig({ leaseTtlMs: 20_000,
      transport: net => async (url, body, options) => { if (slow) clockRef!.advance(4_000); return net(url, body, options); } });
    clockRef = clock;
    try {
      const lane = await rig.lane(0);
      slow = true;
      const first = await lane.submit(work(1));
      slow = false;
      await lane.tick();
      assert.equal(lane.halted, undefined, `slow RPC alone must not halt the lane permanently (first: ${JSON.stringify(first)}; halted: ${lane.halted})`);
      const second = await lane.submit(work(2));
      assert.ok(first.status === "submitted" || second.status === "submitted", `${JSON.stringify(first)} / ${JSON.stringify(second)}`);
    } finally { rig.close(); rmSync(dirname(rig.dbPath), { recursive: true, force: true }); }
  });

test("AUDIT B-2: losing the lease to another owner raises a critical alert, not only a log line",
  { skip: RUN ? false : 'AUDIT B-2: repro, un-skip in step 3' }, async () => {
    const { clock, rig } = await simRig({ leaseTtlMs: 60_000 });
    try {
      const lane = await rig.lane(0);
      clock.advance(61_000);
      // A second process on the same store took the key (R-SND-1 violation on one host).
      new WalletLease(rig.store, SIM_CHAIN_ID, lane.wallet, { ttlMs: 60_000, now: clock.now, owner: "intruder" }).acquire();
      await lane.tick();
      assert.ok(lane.halted, "the old owner must stop");
      const alerts = rig.store.db.all<{ key: string; severity: string }>(
        "SELECT key, severity FROM alerts WHERE state = 'firing' AND key LIKE ?", `%${lane.wallet}%`);
      assert.ok(alerts.some(a => /lease/.test(a.key) && a.severity === "critical"),
        `expected a firing critical lease alert for ${lane.wallet}; got ${JSON.stringify(alerts)}`);
    } finally { rig.close(); rmSync(dirname(rig.dbPath), { recursive: true, force: true }); }
  });

const here = fileURLToPath(new URL(".", import.meta.url));
const W = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";

for (const mode of ["kill", "exit"] as const) {
  test(`AUDIT B-3 (${mode === "kill" ? "SIGKILL / OOM" : "process.exit(1), heartbeat-fatal"}): the restart after a same-host owner died takes the lease at once, not after the TTL`,
    { skip: RUN ? false : 'AUDIT B-3: repro, un-skip in step 3', timeout: 30_000 }, async () => {
      const dir = tmpDir("audit-b3-"), db = join(dir, "keeper.sqlite"), log = join(dir, "runs.log");
      Store.open(db).close(); // migrate once, outside the children
      const controller = new AbortController();
      const done = superviseServices([{ name: "crank", args: ["--no-warnings", join(here, "fakes/b-lease-crash-child.ts"), db, W, log, mode],
        env: { PATH: process.env.PATH } }], { signal: controller.signal, restartMs: 50, maxRestartMs: 200, stableMs: 60_000, stopMs: 2_000 });
      try {
        const deadline = Date.now() + 10_000;
        const lines = () => existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
        while (lines().length < 2 && Date.now() < deadline) await new Promise(r => setTimeout(r, 25));
        const runs = lines();
        assert.ok(runs.length >= 2, `child did not restart: ${JSON.stringify(runs)}`);
        assert.match(runs[0]!, / acquired$/, "first run took the lease");
        assert.match(runs[1]!, / acquired$/, `first restart after the owner died must take the lease; runs: ${JSON.stringify(runs)}`);
      } finally {
        controller.abort();
        await done;
        rmSync(dir, { recursive: true, force: true });
      }
    });
}

test("AUDIT B-4: a crank that heartbeats at boot and then crash-loops is not reported healthy",
  { skip: RUN ? false : 'AUDIT B-4: repro, un-skip in step 3', timeout: 60_000 }, () => {
    const dir = tmpDir("audit-b4-"), db = join(dir, "keeper.sqlite"), modules = join(dir, "modules"), ops = join(dir, "operations.json");
    mkdirSync(modules);
    // A failure after crank.ts:45 (boot heartbeat) and before runCrank: any startup throw does it
    // (LeaseHeld at lane.open, rpc.start, module policy). This one needs no key and no RPC.
    writeFileSync(join(modules, "legacy.yaml"), "mode: MONITOR\nsend: false\nparams: {}\n");
    writeFileSync(ops, JSON.stringify({ apiTokenFile: join(dir, "unused-api-token"), port: 8787, wallets: [] }));
    const crank = fileURLToPath(new URL("../../src/processes/crank.ts", import.meta.url));
    try {
      for (let i = 0; i < 2; i++) {
        const r = spawnSync(process.execPath, ["--no-warnings", crank], { encoding: "utf8", timeout: 25_000,
          env: { PATH: process.env.PATH, KEEPER_DB_PATH: db, KEEPER_RPC_URLS: "http://127.0.0.1:9", KEEPER_CHAIN_ID: "5042",
            KEEPER_SEND: "0", KEEPER_MODULES_DIR: modules, KEEPER_OPERATIONS_FILE: ops } });
        assert.notEqual(r.status, 0, "the crank must fail at startup in this setup: " + r.stderr.slice(-500));
      }
      const store = Store.open(db);
      try {
        const crankBeat = status(store, ["keeper-crank"]).heartbeat[0]!;
        assert.ok(crankBeat.at !== null, "precondition: the crashing crank wrote its boot heartbeat");
        assert.equal(crankBeat.healthy, false, "a crank that never reached its run loop must not count as healthy");
      } finally { store.close(); }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
