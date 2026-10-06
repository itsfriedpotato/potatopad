/**
 * GK-2 units: the journal's schema invariants, event verification, the pool's
 * send path, the gas planner, sender config, and the lane paths that only the
 * simulated chain can drive (whole-network refusal, idle-time foreign nonces,
 * cancel replacement, lost lease).
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Store, MIGRATIONS_DIR, StoreError } from "../src/core/store/index.ts";
import { Journal } from "../src/core/journal/index.ts";
import { verifyReceipt, ActionRegistry, UndeclaredAction } from "../src/core/verify/index.ts";
import { RpcPool } from "../src/core/rpc/pool.ts";
import { MethodNotAllowed } from "../src/core/rpc/errors.ts";
import { GasPlanner, GasRefusal } from "../src/core/gas/index.ts";
import { loadConfig, ConfigError } from "../src/core/config/index.ts";
import { firing } from "../src/core/alerts/index.ts";
import { SimChain, SimEndpoint, simNet, WORK, DONE_TOPIC, workData, workId, SIM_CHAIN_ID } from "./fakes/chain.ts";
import { Rig, tmpDir } from "./fakes/rig.ts";
import { FakeClock } from "./fakes/arc.ts";

const W = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
const row = (o: Record<string, unknown> = {}) => ({
  wallet: W, nonce: 0, hash: "0x" + "01".repeat(32), raw: "0x00", targets: ["t"], module: "m", kind: "k", actionId: "a1",
  to: WORK, data: "0x01", gas: 21_000n, gasPrice: 1n, proof: [], ...o,
});

describe("journal: invariants enforced by the schema", () => {
  test("dropped is refused for a row that may be out; included needs block, receipt status and verdict", () => {
    const s = Store.open(":memory:");
    const j = new Journal(s, 31337, () => 1);
    const id = j.insert(row());
    assert.throws(() => s.db.run("UPDATE tx_journal SET state = 'dropped' WHERE id = ?", id), /CHECK constraint failed/);
    assert.throws(() => s.db.run("UPDATE tx_journal SET state = 'included' WHERE id = ?", id), /CHECK constraint failed/);
    assert.throws(() => s.db.run("UPDATE tx_journal SET state = 'replaced' WHERE id = ?", id), /CHECK constraint failed/);
    assert.throws(() => j.markDropped(id, "x"), /CHECK constraint failed: state <> 'dropped' OR out = 0/, "not even through the journal API");
    assert.equal(j.get(id)!.state, "pending");
    s.close();
  });

  test("two included rows at one nonce, or one send request included twice: refused by the store", () => {
    const s = Store.open(":memory:");
    const j = new Journal(s, 31337, () => 1);
    const a = j.insert(row());
    const b = j.insert(row({ hash: "0x" + "02".repeat(32), replaces: a }));
    s.db.run("UPDATE tx_journal SET state = 'included', block = 1, receipt_status = 1, verdict = 'proved' WHERE id = ?", a);
    assert.throws(() => s.db.run("UPDATE tx_journal SET state = 'included', block = 1, receipt_status = 1, verdict = 'proved' WHERE id = ?", b), /UNIQUE constraint failed/);
    s.db.run("UPDATE tx_journal SET state = 'replaced', replaced_by = ? WHERE id = ?", "0x" + "01".repeat(32), b);
    const c = j.insert(row({ nonce: 1, hash: "0x" + "03".repeat(32), actionId: "a1" }));
    assert.throws(() => s.db.run("UPDATE tx_journal SET state = 'included', block = 2, receipt_status = 1, verdict = 'proved' WHERE id = ?", c), /UNIQUE constraint failed/);
    s.close();
  });

  test("insert: one pending nonce per wallet (serial lanes), no reuse of an occupied nonce; dropped frees it", () => {
    const s = Store.open(":memory:");
    const j = new Journal(s, 31337, () => 1);
    s.db.run("PRAGMA foreign_keys = OFF");
    const a = j.insert(row());
    assert.throws(() => j.insert(row({ nonce: 1, hash: "0x" + "02".repeat(32), actionId: "a2" })), /lanes are serial/);
    s.db.run("UPDATE tx_journal SET out = 0 WHERE id = ?", a);
    j.markDropped(a, "never out");
    assert.equal(j.nextNonce(W, 0), 0, "a dropped nonce is free");
    const b = j.insert(row({ hash: "0x" + "03".repeat(32), actionId: "a3" }));
    j.markIncluded(b, 9, 1, "proved", { proved: ["t"], unproved: [] });
    assert.equal(j.nextNonce(W, 0), 1);
    assert.equal(j.nextNonce(W, 5), 5, "never below the chain's count");
    assert.throws(() => j.insert(row({ hash: "0x" + "04".repeat(32), actionId: "a4" })), /already in use/);
    s.close();
  });

  test("migration 002 refuses to adopt GK-1-era journal rows (they have no chain id) and leaves 001 intact", () => {
    const d = tmpDir("gk2-mig-");
    const mig = join(d, "migrations");
    mkdirSync(mig);
    copyFileSync(join(MIGRATIONS_DIR, "001.sql"), join(mig, "001.sql"));
    const f = join(d, "k.sqlite");
    const s = Store.open(f, { migrationsDir: mig });
    s.db.run("INSERT INTO tx_journal (wallet, nonce, hash, raw, state, created_at, updated_at) VALUES ('w', 1, 'h', 'r', 'pending', 0, 0)");
    s.close();
    copyFileSync(join(MIGRATIONS_DIR, "002.sql"), join(mig, "002.sql"));
    assert.throws(() => Store.open(f, { migrationsDir: mig }), (e: unknown) => e instanceof StoreError && /002.sql failed: CHECK constraint failed/.test(e.message));
    writeFileSync(join(mig, "002.sql"), "SELECT 1;"); // keep the test dir tidy for the reopen below
    const again = Store.open(f, { migrationsDir: mig });
    assert.equal(again.db.get<{ n: number }>("SELECT count(*) AS n FROM tx_journal")!.n, 1, "001's table and row untouched");
    again.close();
  });
});

describe("verify: per-action proving events", () => {
  const P = (target: string, topic1?: string) => ({ target, address: WORK, topic0: DONE_TOPIC, ...(topic1 ? { topics: [topic1] } : {}) });
  const log = (topic1: string) => ({ address: WORK.toUpperCase().replace("0X", "0x"), topics: [DONE_TOPIC, topic1] });
  test("proved, partial, no-proof, reverted, cancel", () => {
    const t1 = "0x" + "11".repeat(32);
    const t2 = "0x" + "22".repeat(32);
    const rc = (status: string, logs: { address: string; topics: string[] }[]) => ({ status, blockNumber: "0x1", logs });
    assert.deepEqual(verifyReceipt(rc("0x1", [log(t1), log(t2)]), [P("a", t1), P("b", t2)]), { verdict: "proved", proved: ["a", "b"], unproved: [] });
    assert.deepEqual(verifyReceipt(rc("0x1", [log(t1)]), [P("a", t1), P("b", t2)]), { verdict: "partial", proved: ["a"], unproved: ["b"] });
    assert.equal(verifyReceipt(rc("0x1", []), [P("a")]).verdict, "no-proof");
    assert.equal(verifyReceipt(rc("0x0", [log(t1)]), [P("a", t1)]).verdict, "reverted");
    assert.equal(verifyReceipt(rc("0x1", []), [], "cancel").verdict, "cancel");
  });
  test("each requirement consumes its own log: two targets need two events", () => {
    const rc = { status: "0x1", blockNumber: "0x1", logs: [{ address: WORK, topics: [DONE_TOPIC] }] };
    assert.deepEqual(verifyReceipt(rc, [P("a"), P("b")]), { verdict: "partial", proved: ["a"], unproved: ["b"] });
  });
  test("deny by default: an undeclared kind, an empty declaration, or a malformed one cannot be sent", () => {
    const r = new ActionRegistry();
    assert.throws(() => r.proofFor("p6p7", "collect", {}), UndeclaredAction);
    r.declare<{ splitter: string }>("p6p7", "collect", (i) => [{ target: i.splitter, address: i.splitter, topic0: DONE_TOPIC }]);
    assert.throws(() => r.declare("p6p7", "collect", () => []), /declared twice/);
    assert.throws(() => r.declare("p6p7", "cancel", () => []), /reserved/);
    assert.equal(r.proofFor("p6p7", "collect", { splitter: WORK }).length, 1);
    r.declare("p9", "noop", () => []);
    assert.throws(() => r.proofFor("p9", "noop", {}), /declared no proving event/);
    assert.throws(() => r.proofFor("p6p7", "collect", { splitter: "nope" }), /malformed/);
  });
});

async function simRig(o: { aFaults?: ConstructorParameters<typeof SimEndpoint>[2]; bFaults?: ConstructorParameters<typeof SimEndpoint>[2]; bSends?: boolean; gas?: Record<string, bigint | number> } = {}) {
  const chain = new SimChain();
  const A = new SimEndpoint("https://a.sim", chain, o.aFaults);
  const B = new SimEndpoint("https://b.sim", chain, o.bFaults);
  const clock = new FakeClock();
  const rig = await Rig.open({
    chainId: SIM_CHAIN_ID,
    transport: simNet(A, B),
    urls: [{ url: A.url, canSend: true }, { url: B.url, canSend: o.bSends ?? false }],
    now: clock.now,
    sleep: clock.sleep,
    ...(o.gas ? { gas: o.gas } : {}),
  });
  const action = (i: number) => ({ module: "m", kind: "work", to: WORK as `0x${string}`, data: workData(workId(i)), targets: [`w${i}`], proof: [{ target: `w${i}`, address: WORK, topic0: DONE_TOPIC }] });
  return { chain, A, B, clock, rig, action };
}

describe("pool: the send path", () => {
  test("eth_sendRawTransaction through request() or batch() is refused before a byte leaves", async () => {
    const { rig, chain } = await simRig();
    const before = Object.keys(chain.mined).length;
    await assert.rejects(rig.pool.request("eth_sendRawTransaction", ["0x00"]), MethodNotAllowed);
    await assert.rejects(rig.pool.batch([{ method: "eth_sendRawTransaction", params: ["0x00"] }]), MethodNotAllowed);
    assert.equal(Object.keys(chain.mined).length, before);
    rig.close();
  });

  test("broadcast goes to KEEPER_RPC_SEND_URLS endpoints only, all of them, and refusals do not bench them", async () => {
    const { rig } = await simRig({ bSends: false });
    assert.deepEqual(rig.pool.sendEndpoints(), ["https://a.sim"]);
    const replies = await rig.pool.broadcast("0xdead", "0x" + "00".repeat(32));
    assert.deepEqual(replies.map((r) => [r.endpoint, r.kind]), [["https://a.sim", "refused"]]);
    for (let i = 0; i < 12; i++) await rig.pool.broadcast("0xdead", "0x" + "00".repeat(32));
    assert.equal(rig.pool.snapshot()[0]!.state, "active", "twelve refusals later the endpoint is still active");
    rig.close();
  });

  test("findFirst: a lagging endpoint's null is not the answer; requireAll makes a negative need every endpoint", async () => {
    const { rig, chain, A, B, action } = await simRig({ bFaults: { lag: 5 } });
    const lane = await rig.lane(0);
    const r = await lane.submit(action(1));
    chain.mine();
    const hash = (r as { hash: string }).hash;
    A.faults.read5xx = 1;
    assert.equal(await rig.pool.findFirst("eth_getTransactionReceipt", [hash]), null, "only the lagging endpoint answered");
    await assert.rejects(rig.pool.findFirst("eth_getTransactionReceipt", [hash], { requireAll: true }), /every endpoint/);
    A.faults.read5xx = 0;
    assert.ok(await rig.pool.findFirst("eth_getTransactionReceipt", [hash]));
    void B;
    rig.close();
  });
});

describe("gas: explicit, simulated, ceilinged", () => {
  const stub = (answers: Record<string, unknown>) => ({
    request: async <T>(m: string): Promise<T> => {
      const a = answers[m];
      if (a instanceof Error) throw a;
      return a as T;
    },
  });
  const limits = { maxGas: 1_000_000n, maxGasPriceWei: 100n * 10n ** 9n, marginPct: 120, headroomPct: 110 };
  test("gas = refund-corrected gross bound × margin (rounded up); price = market × headroom; balance covers gas × price", async () => {
    const g = new GasPlanner(stub({ eth_call: "0x", eth_createAccessList: { accessList: [], gasUsed: "0x" + (61_234).toString(16) }, eth_gasPrice: "0x" + (25n * 10n ** 9n).toString(16), eth_getBalance: "0x" + (10n ** 18n).toString(16) }), limits);
    const p = await g.plan({ from: W, to: WORK, data: "0x" });
    assert.equal(p.simulatedGas, 61_234n);
    assert.equal(p.gas, 91_852n, "ceil(61,234 × 1.25) × 1.2 → 91,852");
    assert.equal(p.gasPrice, 27_500_000_000n);
    assert.equal(p.maxCost, 91_852n * 27_500_000_000n);
  });
  test("refusals before signing: simulated revert (either form), gas ceiling, market above the price ceiling, underfunded", async () => {
    const ok = { eth_call: "0x", eth_createAccessList: { accessList: [], gasUsed: "0x5208" }, eth_gasPrice: "0x" + (25n * 10n ** 9n).toString(16), eth_getBalance: "0x" + (10n ** 18n).toString(16) };
    const reason = async (a: Record<string, unknown>, l = limits) => {
      try {
        await new GasPlanner(stub({ ...ok, ...a }), l).plan({ from: W, to: WORK, data: "0x" });
        return "none";
      } catch (e) {
        return e instanceof GasRefusal ? e.reason : String(e);
      }
    };
    const { ExecutionRevert } = await import("../src/core/rpc/errors.ts");
    assert.equal(await reason({ eth_call: new ExecutionRevert("x", 3, "reverted", "0x") }), "simulated-revert");
    assert.equal(await reason({ eth_createAccessList: { accessList: [], gasUsed: "0x5208", error: "execution reverted" } }), "simulated-revert");
    assert.equal(await reason({ eth_createAccessList: { accessList: [], gasUsed: "0x" + (900_000).toString(16) } }), "gas-ceiling");
    assert.equal(await reason({ eth_gasPrice: "0x" + (101n * 10n ** 9n).toString(16) }), "gas-price-ceiling");
    assert.equal(await reason({ eth_getBalance: "0x1" }), "underfunded");
    // Headroom never pushes the price above the ceiling: market 95 gwei × 1.1 is capped at 100.
    const g = new GasPlanner(stub({ ...ok, eth_gasPrice: "0x" + (95n * 10n ** 9n).toString(16) }), limits);
    assert.equal(await g.price(), 100n * 10n ** 9n);
    assert.throws(() => new GasPlanner(stub(ok), { ...limits, maxGas: 0n }), /ceilings are required/);
  });
});

describe("config: sender", () => {
  const base = { KEEPER_DB_PATH: "/tmp/k", KEEPER_RPC_URLS: "https://rpc.mainnet.arc.io", KEEPER_RPC_SEND_URLS: "https://rpc.mainnet.arc.io" };
  test("keystores need a password file and explicit ceilings; paths may contain spaces", () => {
    const c = loadConfig({ ...base, KEEPER_KEYSTORES: "/keys/Agent Mac/lane0,/keys/lane1", KEEPER_PASSWORD_FILE: "/run/secrets/pw", KEEPER_MAX_GAS: "3000000", KEEPER_MAX_GAS_PRICE_WEI: "200000000000" });
    assert.deepEqual(c.sender!.keystores, ["/keys/Agent Mac/lane0", "/keys/lane1"]);
    assert.deepEqual([c.sender!.gas.marginPct, c.sender!.gas.headroomPct, c.sender!.dropMs, c.sender!.leaseTtlMs], [120, 110, 30_000, 60_000]);
    assert.equal(loadConfig(base).sender, undefined);
    const p = (env: Record<string, string>) => {
      try {
        loadConfig(env);
        return [];
      } catch (e) {
        return (e as ConfigError).problems;
      }
    };
    const missing = p({ ...base, KEEPER_KEYSTORES: "/k/a" });
    for (const k of ["KEEPER_PASSWORD_FILE is required", "KEEPER_MAX_GAS is required", "KEEPER_MAX_GAS_PRICE_WEI is required"]) assert.ok(missing.some((x) => x.includes(k)), k);
    assert.ok(p({ ...base, KEEPER_KEYSTORES: "/k/a,/k/a", KEEPER_PASSWORD_FILE: "/p", KEEPER_MAX_GAS: "1", KEEPER_MAX_GAS_PRICE_WEI: "1" }).some((x) => x.includes("same file twice")));
    assert.ok(p({ ...base, KEEPER_MAX_GAS: "1" }).some((x) => x.includes("KEEPER_KEYSTORES is not")));
    assert.ok(p({ KEEPER_DB_PATH: "/x", KEEPER_RPC_URLS: "https://rpc.mainnet.arc.io", KEEPER_KEYSTORES: "/k/a", KEEPER_PASSWORD_FILE: "/p", KEEPER_MAX_GAS: "1", KEEPER_MAX_GAS_PRICE_WEI: "1" }).some((x) => x.includes("nothing could broadcast")));
    assert.ok(p({ ...base, KEEPER_PASSWORD: "hunter2hunter2" }).some((x) => x === "unknown env KEEPER_PASSWORD"), "a password variable is not a config input");
  });
});

describe("lane: paths only the simulated chain can drive", () => {
  test("every node refuses the first broadcast → written off (out = 0) once verified dropMs later; the nonce is reused by the next send", async () => {
    const { rig, chain, action, clock } = await simRig({ bSends: true });
    const lane = await rig.lane(0);
    chain.rejectRate = 1;
    const r = await lane.submit(action(1));
    // Audit step 3a (A-2, review round 1): a refusal is not written off at once; a gateway can forward and still refuse.
    assert.deepEqual([r.status, (r as { send: string }).send], ["submitted", "rejected"]);
    await lane.tick();
    assert.equal(rig.journal.all()[0]!.state, "pending", "not before dropMs");
    clock.advance(lane.opts.dropMs);
    await lane.tick();
    const d = rig.journal.all()[0]!;
    assert.deepEqual([d.state, d.out, d.nonce], ["dropped", 0, 0]);
    chain.rejectRate = 0;
    const r2 = await lane.submit(action(1));
    assert.deepEqual([r2.status, (r2 as { nonce: number }).nonce], ["submitted", 0]);
    // Same nonce, gas and price: the same bytes. The dropped row keeps its history; the live twin is what resolves.
    assert.equal((r2 as { hash: string }).hash, (r as { hash: string }).hash);
    chain.mine();
    await lane.tick();
    assert.deepEqual(rig.journal.all().map((x) => [x.hash === d.hash, x.state]), [[true, "dropped"], [true, "included"]]);
    assert.throws(() => rig.store.db.run("UPDATE tx_journal SET state = 'pending' WHERE id = ?", d.id), /UNIQUE constraint failed/, "two live rows with one hash are refused");
    rig.close();
  });

  test("once out, never written off: an evicted tx whose rebroadcast every node refuses stays pending (out = 1)", async () => {
    const { rig, chain, clock, action } = await simRig({ bSends: true });
    const lane = await rig.lane(0);
    const r = await lane.submit(action(3));
    const hash = (r as { hash: string }).hash;
    assert.equal(rig.journal.byHash(hash)!.send_status, "accepted");
    chain.evict(hash);
    chain.rejectAll = true;
    clock.advance(lane.opts.dropMs);
    await lane.tick();
    const row = rig.journal.byHash(hash)!;
    assert.deepEqual([row.state, row.out, row.send_status, row.broadcasts], ["pending", 1, "accepted", 2], "it may sit in a mempool we cannot see");
    assert.equal(lane.outcome(row.action_id).state, "pending");
    chain.rejectAll = false;
    clock.advance(lane.opts.dropMs);
    await lane.tick();
    chain.mine();
    await lane.tick();
    assert.equal(rig.journal.byHash(hash)!.state, "included");
    rig.close();
  });

  test("the work was done elsewhere while ours was stuck → the replacement is a cancel; the action is 'replaced'", async () => {
    const { rig, chain, clock, action } = await simRig();
    const lane = await rig.lane(0);
    const r = await lane.submit(action(7));
    chain.baseFee = 10n ** 12n; // ours cannot be mined
    chain.gasPrice = 30_000_000_000n;
    chain.done.set(workId(7), 1); // someone else did it
    clock.advance(lane.opts.dropMs);
    await lane.tick();
    const rows = rig.journal.atNonce(lane.wallet, 0);
    assert.deepEqual(rows.map((x) => x.kind), ["work", "cancel"]);
    assert.equal(rows[1]!.to_addr, lane.wallet);
    chain.baseFee = 1n;
    chain.mine();
    await lane.tick();
    assert.deepEqual(rig.journal.atNonce(lane.wallet, 0).map((x) => [x.state, x.verdict]), [["replaced", null], ["included", "cancel"]]);
    assert.equal(lane.outcome((r as { actionId: string }).actionId).state, "replaced");
    assert.equal(lane.stats.cancels, 1);
    rig.close();
  });

  test("foreign nonces consumed while the lane was idle → halt + critical alert; resume() acknowledges them; new foreign use halts again", async () => {
    const { rig, chain, action } = await simRig();
    const lane = await rig.lane(0);
    await lane.submit(action(1));
    chain.mine();
    await lane.tick();
    chain.foreign(lane.wallet);
    chain.foreign(lane.wallet);
    const r = await lane.submit(action(2));
    assert.deepEqual([r.status, (r as { reason: string }).reason], ["refused", "halted"]);
    assert.match(lane.halted!, /nonces 1\.\.2 were consumed/);
    assert.equal(firing(rig.store, "second-sender:")[0]!.severity, "critical");
    lane.resume();
    assert.equal(firing(rig.store, "second-sender:").length, 0);
    const r2 = await lane.submit(action(2));
    assert.deepEqual([r2.status, (r2 as { nonce: number }).nonce], ["submitted", 3]);
    chain.mine();
    await lane.tick();
    chain.foreign(lane.wallet);
    const r3 = await lane.submit(action(3));
    assert.equal((r3 as { reason: string }).reason, "halted", "new foreign activity after the resume halts again");
    rig.close();
  });

  test("a halt survives a restart: a firing second-sender alert keeps the reopened lane halted", async () => {
    const { rig, chain, clock, action } = await simRig();
    const lane = await rig.lane(0);
    await lane.submit(action(1));
    chain.mine();
    await lane.tick();
    chain.foreign(lane.wallet);
    chain.foreign(lane.wallet);
    await lane.submit(action(2));
    assert.ok(lane.halted);
    rig.crash();
    clock.advance(61_000);
    const rig2 = await Rig.open({ ...rig.o, dbPath: rig.dbPath });
    const lane2 = await rig2.lane(0);
    assert.match(lane2.halted ?? "", /second-sender alert is firing/);
    rig2.close();
  });

  test("a lane that lost its lease refuses to sign, and a tick notices and halts", async () => {
    const { rig, clock, action } = await simRig();
    const lane = await rig.lane(0);
    clock.advance(61_000);
    const { WalletLease } = await import("../src/core/sender/lease.ts");
    new WalletLease(rig.store, SIM_CHAIN_ID, lane.wallet, { ttlMs: 60_000, now: clock.now, owner: "other" }).acquire();
    const r = await lane.submit(action(1));
    assert.deepEqual([r.status, (r as { reason: string }).reason], ["refused", "lease-lost"]);
    await lane.tick();
    assert.match(lane.halted ?? "", /lease .* was lost/);
    assert.equal(rig.journal.all().length, 0);
    rig.close();
  });

  test("an action with no declared proving event is refused before anything else happens", async () => {
    const { rig, action } = await simRig();
    const lane = await rig.lane(0);
    const r = await lane.submit({ ...action(1), proof: [] });
    assert.deepEqual([r.status, (r as { reason: string }).reason], ["refused", "no-proof-declared"]);
    rig.close();
  });

  test("a mempool transaction at our nonce that we never signed halts the lane before signing", async () => {
    const { rig, chain, action } = await simRig();
    const lane = await rig.lane(0);
    chain.submit({ hash: "0x" + "ee".repeat(32), raw: "0x", from: lane.wallet, nonce: 0, to: lane.wallet, data: "0x", gas: 21_000n, gasPrice: chain.gasPrice, foreign: true });
    const r = await lane.submit(action(1));
    assert.deepEqual([r.status, (r as { reason: string }).reason], ["refused", "halted"]);
    assert.match(lane.halted!, /mempool holds 1 transaction/);
    assert.equal(rig.journal.all().length, 0, "nothing signed");
    rig.close();
  });
});
