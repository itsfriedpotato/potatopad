/**
 * H22a (M's ruling, 2026-10-06): a reorg that replaces or removes a P6/P7 launch quarantines that
 * one launch, deletes nothing, raises a critical alert, and every other launch keeps cranking.
 * Simulated portal only (a fake aggregate3 endpoint); nothing leaves the process.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeAbiParameters, decodeFunctionData, encodeAbiParameters, encodeFunctionResult, parseAbiParameters } from "viem";
import type { Address, Hex } from "viem";
import { AGGREGATE3, MulticallReader } from "../src/core/rpc/multicall.ts";
import { Store } from "../src/core/store/index.ts";
import { Planner } from "../src/core/planner/index.ts";
import { firing } from "../src/core/alerts/index.ts";
import { observe, setRuntime } from "../src/core/api/observations.ts";
import { clearRequests, quarantineAlertKey, quarantines, requestQuarantineClear, QuarantineError } from "../src/core/registry/quarantine.ts";
import { Census } from "../src/modules/p6p7/census.ts";
import { PORTALS, TAIL_MS, ZERO } from "../src/modules/p6p7/discover.ts";
import { P6P7Runtime } from "../src/modules/p6p7/runtime.ts";
import type { RawState } from "../src/modules/p6p7/buckets.ts";
import { HolderRuntime } from "../src/modules/holders/runtime.ts";
import { registryQuarantine } from "../scripts/registry-quarantine.ts";
import type { RpcPool } from "../src/core/rpc/pool.ts";

const a = (n: number) => ("0x" + n.toString(16).padStart(40, "0")) as Address;
const P = PORTALS[0]!.toLowerCase() as Address;
const T = (n: number) => a(0x1000 + n);
const word = (n: bigint) => encodeAbiParameters(parseAbiParameters("uint256"), [n]);
const addr = (x: Address) => encodeAbiParameters(parseAbiParameters("address"), [x]);

/** A mutable two-portal chain served through aggregate3: tokenCount, getTokens, launches, tracker, poolId. */
function chain() {
  const tokens: Record<string, Address[]> = { [P]: [], [PORTALS[1]!.toLowerCase()]: [] };
  const calls: string[] = [];
  const rpc = {
    async request(method: string, params: unknown[]) {
      assert.equal(method, "eth_call");
      const d = decodeFunctionData({ abi: AGGREGATE3, data: (params[0] as { data: Hex }).data });
      return encodeFunctionResult({ abi: AGGREGATE3, functionName: "aggregate3", result: d.args[0].map(c => {
        const sel = c.callData.slice(0, 10), target = c.target.toLowerCase();
        calls.push(sel);
        if (sel === "0x9f181b5e") return { success: true, returnData: word(BigInt(tokens[target]!.length)) };
        if (sel === "0x494cfc6c") {
          const [start, n] = decodeAbiParameters(parseAbiParameters("uint256,uint256"), `0x${c.callData.slice(10)}`);
          return { success: true, returnData: encodeAbiParameters(parseAbiParameters("address[]"), [tokens[target]!.slice(Number(start), Number(start + n))]) };
        }
        if (sel === "0x1f2d8550") {
          const words = Array.from({ length: 11 }, (_, i) => addr(i === 0 ? a(3) : i === 3 ? a(4) : i === 4 ? a(6) : i === 5 ? a(5) : ZERO).slice(2)).join("");
          return { success: true, returnData: `0x${words}` as Hex };
        }
        if (sel === "0x6bcb411a") return { success: true, returnData: addr(ZERO) };
        if (target === a(6)) return { success: true, returnData: `0x${"11".repeat(32)}` as Hex };
        return { success: false, returnData: "0x" as Hex };
      }) });
    },
  };
  return { tokens, calls, rpc, reader: new MulticallReader(rpc, a(1)) };
}

function tmpStore() {
  const dir = mkdtempSync(join(tmpdir(), "gk-h22a-"));
  return { dir, file: join(dir, "keeper.sqlite") };
}
const count = (s: Store, sql: string, ...p: (string | number)[]) => s.db.get<{ n: number }>(`SELECT count(*) n FROM ${sql}`, ...p)!.n;
const state = (token: Address): RawState => ({ launch: { token, quote: ZERO, portal: P, creator: a(3), locker: a(4), splitter: a(5), tracker: ZERO, payout: ZERO, hook: a(6), poolId: `0x${"11".repeat(32)}` },
  collect0: 5n, collect1: 5n, balanceQuote: 0n, accountedQuote: 0n, balanceToken: 0n, accountedToken: 0n, creatorQuote: 0n, creatorToken: 0n, holderReserve: 0n, principalQuote: 0n, failures: [] });

test("H22a: a replaced launch is quarantined with a critical alert; nothing is deleted; every other launch keeps cranking", async () => {
  const c = chain(), store = Store.open(":memory:"), census = new Census(store, c.reader), planner = new Planner(store);
  c.tokens[P] = [T(1), T(2), T(3)];
  let now = 1_000_000;
  await census.tick(100, now);
  assert.equal(census.registry.list(P).length, 3);
  // State owed to T2 (and T1) before the reorg: targets, an observation, a holder source and job, a dirty mark.
  for (const t of [T(1), T(2)]) planner.enqueue({ module: "p6p7", kind: "collect", token: t, calldata: "0x01", valueUsd: 50, hasValue: true, floorEligible: false }, now);
  observe(store, "p6p7", P, T(2), 100, { collectable: 1, unallocatedQuote: null, unallocatedToken: null, creatorCredit: null, holderReserve: null }, now);
  store.db.run("INSERT INTO holder_sources(source,token,payout,portal,from_block,updated_at) VALUES(?,?,?,?,?,?)", a(0x77), T(2), a(0x78), P, 1, now);
  store.db.run("INSERT INTO holder_jobs(target,source,holder,kind,action,observed_block,value_usd,next_at,updated_at) VALUES('h:1',?,NULL,'syncDeposit','{}',100,1,0,?)", a(0x77), now);
  setRuntime(store, `dirty:p6p7:${T(2)}`, { token: T(2), block: 100, at: now }, now);
  const before = ["launches", "targets", "keeper_observations", "holder_sources", "holder_jobs", "keeper_runtime"].map(t => count(store, t));

  // Reorg: index 1 now holds T4. The tail pass completes instead of throwing.
  c.tokens[P] = [T(1), T(4), T(3)];
  now += TAIL_MS;
  await census.tick(101, now);
  assert.equal(census.registry.isQuarantined(T(2)), true);
  assert.deepEqual(census.registry.list(P).map(l => l.token).sort(), [T(1), T(3), T(4)].sort());
  const alert = store.db.get<{ severity: string; state: string; payload: string }>("SELECT severity,state,payload FROM alerts WHERE key=?", quarantineAlertKey("p6p7", T(2)))!;
  assert.deepEqual([alert.severity, alert.state], ["critical", "firing"]);
  const payload = JSON.parse(alert.payload);
  assert.deepEqual([payload.portal, payload.index, payload.token, payload.replacedBy, payload.cause, payload.block], [P, 1, T(2), T(4), "replaced", 101]);
  assert.match(payload.oldRecordHash, /^0x[0-9a-f]{64}$/);
  assert.match(payload.newRecordHash, /^0x[0-9a-f]{64}$/);
  assert.notEqual(payload.oldRecordHash, payload.newRecordHash);
  assert.equal(firing(store, "registry-quarantine:").length, 1, "only the replaced launch");

  // Nothing deleted: every count is unchanged except launches, which gained T4.
  const after = ["launches", "targets", "keeper_observations", "holder_sources", "holder_jobs", "keeper_runtime"].map(t => count(store, t));
  assert.deepEqual(after, [before[0]! + 1, ...before.slice(1)]);
  assert.equal(count(store, "registry_quarantine WHERE token=? AND idx=1 AND cleared_at IS NULL", T(2)), 1, "the stale position is kept in quarantine");

  // No new target or send for T2; T1 keeps cranking.
  assert.deepEqual(planner.due("normal", now + 1).map(r => r.token), [T(1)]);
  assert.equal(planner.enqueue({ module: "p6p7", kind: "distribute", token: T(2), calldata: "0x02", valueUsd: 99, hasValue: true, floorEligible: false }, now), undefined);
  assert.equal(planner.enqueue({ module: "p6p7", kind: "collect", token: T(2), calldata: "0x03", valueUsd: 0, hasValue: false, floorEligible: false }, now), undefined);
  assert.equal(count(store, "targets WHERE token=?", T(2)), 1, "its existing target is kept, not rewritten or deleted");
  assert.equal(store.db.get<{ calldata: string }>("SELECT calldata FROM targets WHERE token=?", T(2))!.calldata, "0x01");

  // The runtime records no observation for it, the holder lane neither scans nor sends for it, its dirty mark waits.
  const runtime = new P6P7Runtime(store, c.rpc as unknown as RpcPool);
  await runtime.accept([state(T(2)), state(T(3))], 102);
  assert.equal(store.db.get<{ block: number }>("SELECT block FROM keeper_observations WHERE token=?", T(2))!.block, 100);
  assert.equal(store.db.get<{ block: number }>("SELECT block FROM keeper_observations WHERE token=?", T(3))!.block, 102);
  const holders = new HolderRuntime(store, c.rpc as never, { p6p7FromBlock: { [P]: 1 }, p9: false, p8: false, intervalMs: 1000, scanSpan: 100 });
  assert.equal(holders.activeSources().length, 0);
  await runtime.dirty();
  assert.ok(JSON.parse(store.db.get<{ value: string }>("SELECT value FROM keeper_runtime WHERE key=?", `dirty:p6p7:${T(2)}`)!.value).retryAt > Date.now() + 3_000_000);
  store.close();
});

test("H22a: a shrinking tokenCount quarantines the removed launches, pulls the cursor back, and survives restart", async () => {
  const { dir, file } = tmpStore();
  try {
    const c = chain();
    let store = Store.open(file), census = new Census(store, c.reader);
    c.tokens[P] = [T(1), T(2), T(3)];
    await census.tick(100, 1_000_000);
    assert.equal(census.registry.cursor(P), 3);
    new Planner(store).enqueue({ module: "p6p7", kind: "collect", token: T(3), calldata: "0x01", valueUsd: 50, hasValue: true, floorEligible: false }, 1_000_000);
    c.tokens[P] = [T(1)];
    await census.tick(101, 1_000_000 + TAIL_MS);
    assert.deepEqual(quarantines(store, "p6p7").map(q => [q.token, q.idx, q.cause]), [[T(2), 1, "removed"], [T(3), 2, "removed"]]);
    assert.equal(census.registry.cursor(P), 1);
    store.close();

    store = Store.open(file);
    census = new Census(store, c.reader);
    assert.deepEqual(census.restored().map(l => l.token), [T(1)]);
    assert.equal(census.registry.isQuarantined(T(3)), true);
    assert.equal(new Planner(store).due("normal", 2_000_000).length, 0);
    assert.equal(count(store, "targets WHERE token=?", T(3)), 1);
    assert.equal(firing(store, "registry-quarantine:").length, 2);
    // The chain grows again with a new launch at index 1: discovery advances past the quarantine.
    c.tokens[P] = [T(1), T(5)];
    await census.tick(102, 1_000_000 + 2 * TAIL_MS);
    assert.deepEqual(census.registry.list(P).map(l => l.token).sort(), [T(1), T(5)].sort());
    assert.equal(census.registry.cursor(P), 2);
    store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("H22a: the operator clear is a keyless request; refused while the launch is still not live at its index, applied once it is", async () => {
  const { dir, file } = tmpStore();
  try {
    const c = chain(), store = Store.open(file), census = new Census(store, c.reader), env = { KEEPER_DB_PATH: file };
    const cli = (...args: string[]) => registryQuarantine(args, env);
    let now = 1_000_000;
    const tick = async (block: number) => { now += TAIL_MS; await census.tick(block, now); };
    c.tokens[P] = [T(1), T(2), T(3)];
    await tick(100);
    c.tokens[P] = [T(1), T(4), T(3)];
    await tick(101);

    // Filing is refused for a launch that is not quarantined, a short reason, or a second open request.
    assert.throws(() => cli("--token", T(1), "--operator", "ops", "--reason", "nothing to clear here"), /not quarantined/);
    assert.throws(() => cli("--token", T(2), "--operator", "ops", "--reason", "short"), /at least 8/);
    assert.throws(() => cli("--token", T(2), "--reason", "operator missing here"), /operator name/);
    const filed = cli("--token", T(2), "--operator", "ops", "--reason", "checked the canonical chain") as { id: number; idx: number };
    assert.equal(filed.idx, 1);
    assert.throws(() => requestQuarantineClear(store, { token: T(2), operator: "ops", reason: "a second request" }), QuarantineError);

    // The condition still holds (T4 is at index 1): refused with what was observed; the quarantine stays.
    await tick(102);
    let rows = clearRequests(store, "p6p7", T(2));
    assert.equal(rows[0]!.state, "refused");
    assert.deepEqual(JSON.parse(rows[0]!.detail!), { why: "launch is still not live at that index", observed: T(4), block: 102 });
    assert.equal(census.registry.isQuarantined(T(2)), true);
    assert.equal(firing(store, quarantineAlertKey("p6p7", T(2))).length, 1);

    // A withdrawn request ends refused and changes nothing else.
    const second = cli("--token", T(2), "--operator", "ops", "--reason", "filed by mistake, withdrawing") as { id: number };
    cli("--token", T(2), "--cancel", String(second.id), "--operator", "ops");
    assert.equal(clearRequests(store, "p6p7", T(2))[1]!.state, "refused");
    assert.throws(() => cli("--token", T(2), "--cancel", String(second.id), "--operator", "ops"), /no pending request/);

    // The reorg reverts: discovery quarantines T4 (now replaced by T2), and the new request is applied.
    c.tokens[P] = [T(1), T(2), T(3)];
    cli("--token", T(2), "--operator", "ops", "--reason", "reorg reverted, verified on two endpoints");
    await tick(103);
    rows = clearRequests(store, "p6p7", T(2));
    assert.equal(rows[2]!.state, "applied");
    assert.equal(census.registry.isQuarantined(T(2)), false);
    assert.equal(census.registry.isQuarantined(T(4)), true);
    assert.equal(firing(store, quarantineAlertKey("p6p7", T(2))).length, 0);
    assert.deepEqual(census.registry.list(P).map(l => l.token).sort(), [T(1), T(2), T(3)].sort());
    const status = cli("--token", T(2), "--status") as { quarantine: { cleared_by: number | null }[] };
    assert.ok(status.quarantine.every(q => q.cleared_by === rows[2]!.id));
    assert.deepEqual((cli("--list") as { quarantined: { token: string }[] }).quarantined.map(q => q.token), [T(4)]);
    store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("H22a: launches the chain reordered are both quarantined, and --index clears one at its new index", async () => {
  const c = chain(), store = Store.open(":memory:"), census = new Census(store, c.reader);
  let now = 1_000_000;
  const tick = async (block: number) => { now += TAIL_MS; await census.tick(block, now); };
  c.tokens[P] = [T(1), T(2), T(3)];
  await tick(100);
  c.tokens[P] = [T(1), T(3), T(2)];
  await tick(101);
  assert.deepEqual(quarantines(store, "p6p7").map(q => [q.token, q.idx, q.cause]), [[T(2), 1, "replaced"], [T(3), 2, "moved"]]);
  assert.deepEqual(census.registry.list(P).map(l => l.token), [T(1)]);
  // T2 is now at index 2: a default request (its old index 1) is refused, --index 2 is applied.
  requestQuarantineClear(store, { token: T(2), operator: "ops", reason: "swapped by the reorg" });
  await tick(102);
  assert.equal(clearRequests(store, "p6p7", T(2))[0]!.state, "refused");
  requestQuarantineClear(store, { token: T(2), index: 2, operator: "ops", reason: "verified at index two" });
  await tick(103);
  assert.equal(clearRequests(store, "p6p7", T(2))[1]!.state, "applied");
  assert.deepEqual(census.registry.list(P).map(l => l.token).sort(), [T(1), T(2)].sort());
  assert.equal(census.registry.isQuarantined(T(3)), true);
  store.close();
});

test("H22a review: a read older than the recorded high-water never quarantines (slow full pass, lagging endpoint)", async () => {
  const c = chain(), store = Store.open(":memory:"), census = new Census(store, c.reader);
  // Append-only chain: T1, T2 by block 100; T3 created at 105 and recorded by the tail at 106.
  c.tokens[P] = [T(1), T(2), T(3)];
  await census.tick(106, 1_000_000);
  assert.equal(census.registry.highWater(P), 106);
  // The daily full pass pinned at 100 sees tokenCount 2; a lagging tail at 103 sees the same.
  c.tokens[P] = [T(1), T(2)];
  await census.discovery.run(100, true);
  await census.tick(103, 1_000_000 + TAIL_MS);
  assert.equal(quarantines(store, "p6p7").length, 0);
  assert.equal(census.registry.cursor(P), 3, "no cursor rewind from a stale count");
  assert.equal(firing(store, "registry-quarantine:").length, 0);
  // A stale page that disagrees fails that page only; nothing is quarantined, the record stands.
  c.tokens[P] = [T(1), T(9), T(3)];
  await assert.rejects(census.discovery.run(104, true), /stale read/);
  assert.equal(quarantines(store, "p6p7").length, 0);
  assert.equal(census.registry.isQuarantined(T(2)), false);
  // The same disagreement at a newer block is a reorg: quarantined.
  await census.tick(107, 1_000_000 + 2 * TAIL_MS);
  assert.equal(census.registry.isQuarantined(T(2)), true);
  store.close();
});

test("H22a review: a clear request that cannot be read stays pending and does not abort the tail", async () => {
  const c = chain(), store = Store.open(":memory:"), census = new Census(store, c.reader);
  let now = 1_000_000;
  c.tokens[P] = [T(1), T(2)];
  await census.tick(100, now);
  c.tokens[P] = [T(1), T(4)];
  await census.tick(101, now += TAIL_MS);
  requestQuarantineClear(store, { token: T(2), operator: "ops", reason: "checking after the reorg" });
  // getTokens(idx,1) for the clear fails; the discovery pages (n=2) still succeed.
  const request = c.rpc.request.bind(c.rpc);
  let failClear = true;
  c.rpc.request = async (method: string, params: unknown[]) => {
    const data = (params[0] as { data: string }).data;
    if (failClear && data.includes("494cfc6c") && data.includes("0".repeat(63) + "1" + "0".repeat(63) + "1")) throw new Error("HTTP 500 boom");
    return request(method, params);
  };
  let states = 0;
  const watched = new Census(store, c.reader, { onStates: s => { states += s.length; } });
  await watched.tick(102, now += TAIL_MS);
  assert.ok(states > 0, "the tail still read launch states");
  assert.equal(clearRequests(store, "p6p7", T(2))[0]!.state, "pending");
  assert.equal(firing(store, "registry-quarantine-clear:").length, 1);
  failClear = false;
  await watched.tick(103, now += TAIL_MS);
  assert.equal(clearRequests(store, "p6p7", T(2))[0]!.state, "refused");
  assert.equal(firing(store, "registry-quarantine-clear:").length, 0);
  store.close();
});

test("H22a review: a target selected before its launch was quarantined is not reserved", async () => {
  const c = chain(), store = Store.open(":memory:"), census = new Census(store, c.reader), planner = new Planner(store);
  c.tokens[P] = [T(1), T(2)];
  await census.tick(100, 1_000_000);
  planner.enqueue({ module: "p6p7", kind: "collect", token: T(2), calldata: "0x01", valueUsd: 50, hasValue: true, floorEligible: false }, 1_000_000);
  const [row] = planner.due("normal", 1_000_001);
  c.tokens[P] = [T(1), T(4)];
  await census.tick(101, 1_000_000 + TAIL_MS); // quarantined while dispatch awaited a price
  assert.equal(planner.reserve(row!, 1_000_002), false);
  store.close();
});

test("H22a review 2: an older read cannot re-insert a quarantined launch or apply its clear", async () => {
  const c = chain(), store = Store.open(":memory:"), census = new Census(store, c.reader);
  let now = 1_000_000;
  c.tokens[P] = [T(1), T(2), T(3)];
  await census.tick(100, now);
  c.tokens[P] = [T(1), T(2)];
  await census.tick(110, now += TAIL_MS);
  assert.equal(census.registry.isQuarantined(T(3)), true);
  requestQuarantineClear(store, { token: T(3), operator: "ops", reason: "lagging endpoint check" });
  // A lagging endpoint still on the orphaned fork answers at block 105 with T3 at index 2.
  c.tokens[P] = [T(1), T(2), T(3)];
  await assert.rejects(census.tick(105, now += TAIL_MS), /quarantined.*stale read/);
  assert.equal(census.registry.isQuarantined(T(3)), true);
  assert.equal(census.registry.cursor(P), 2);
  assert.equal(clearRequests(store, "p6p7", T(3))[0]!.state, "pending");
  assert.equal(quarantines(store, "p6p7").length, 1);
  // The same request at an older block, via the clear path alone, also stays pending.
  await census.applyQuarantineClears(105, now);
  assert.equal(clearRequests(store, "p6p7", T(3))[0]!.state, "pending");
  store.close();
});

test("H22a review 3: an older page that agrees with a quarantined launch's recorded position still commits", async () => {
  const c = chain(), store = Store.open(":memory:"), census = new Census(store, c.reader);
  c.tokens[P] = [T(1), T(2), T(3)];
  await census.tick(100, 1_000_000);
  c.tokens[P] = [T(1), T(3), T(2)];
  await census.tick(110, 1_000_000 + TAIL_MS); // T2 replaced, T3 moved: both quarantined, positions now [T1,T3,T2]
  assert.equal(census.registry.isQuarantined(T(3)), true);
  await census.discovery.run(108, true); // the daily pass pinned before the tail: agrees, no stale read
  assert.equal(quarantines(store, "p6p7").length, 2);
  store.close();
});

test("bulk clear (M's ruling 4): several --token file one request each; one still not live is refused while the others apply", async () => {
  const { dir, file } = tmpStore();
  try {
    const c = chain(), store = Store.open(file), census = new Census(store, c.reader), env = { KEEPER_DB_PATH: file };
    const cli = (...args: string[]) => registryQuarantine(args, env);
    let now = 1_000_000;
    const tick = async (block: number) => { now += TAIL_MS; await census.tick(block, now); };
    c.tokens[P] = [T(1), T(2), T(3), T(4)];
    await tick(100);
    c.tokens[P] = [T(1), T(5), T(6), T(7)];
    await tick(101);
    assert.equal(quarantines(store, "p6p7").length, 3);
    // All-or-nothing: an unquarantined token in the list files nothing.
    assert.throws(() => cli("--token", T(2), "--token", T(1), "--operator", "ops", "--reason", "reverted on two endpoints"), /not quarantined/);
    assert.throws(() => cli("--token", T(2), "--token", T(2), "--operator", "ops", "--reason", "reverted on two endpoints"), /listed twice/);
    assert.throws(() => cli("--token", T(2), "--token", T(3), "--index", "1", "--operator", "ops", "--reason", "reverted on two endpoints"), /take one launch/);
    assert.throws(() => cli("--token", T(2), "--token", T(3), "--portal", P, "--operator", "ops", "--reason", "reverted on two endpoints"), /--portal filters --all only/);
    assert.equal(count(store, "registry_quarantine_clears"), 0);
    // The chain reverts indices 1 and 2 only; index 3 keeps T7.
    c.tokens[P] = [T(1), T(2), T(3), T(7)];
    const out = cli("--token", T(2), "--token", T(3), "--token", T(4), "--operator", "ops", "--reason", "reverted on two endpoints") as { filed: { token: string; idx: number }[] };
    assert.deepEqual(out.filed.map(f => [f.token, f.idx]), [[T(2), 1], [T(3), 2], [T(4), 3]]);
    assert.equal(quarantines(store, "p6p7").length, 3, "filing changed no quarantine state");
    await tick(102);
    assert.deepEqual([T(2), T(3), T(4)].map(t => clearRequests(store, "p6p7", t)[0]!.state), ["applied", "applied", "refused"]);
    assert.deepEqual(JSON.parse(clearRequests(store, "p6p7", T(4))[0]!.detail!), { why: "launch is still not live at that index", observed: T(7), block: 102 });
    assert.equal(census.registry.isQuarantined(T(4)), true);
    assert.equal(firing(store, quarantineAlertKey("p6p7", T(4))).length, 1);
    assert.deepEqual(census.registry.list(P).map(l => l.token).sort(), [T(1), T(2), T(3), T(7)].sort());
    // --all (one portal) picks up what is left: T4 and the reverted-out T5, T6.
    const rest = cli("--all", "--portal", P, "--operator", "ops", "--reason", "sweep after the revert") as { filed: { token: string }[] };
    assert.deepEqual(rest.filed.map(f => f.token).sort(), [T(4), T(5), T(6)].sort());
    store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("H22a/H22c review: journalled work for a quarantined launch is recognised for P6/P7 targets and holder trackers", async () => {
  const { journalWorkQuarantined } = await import("../src/core/registry/quarantine.ts");
  const c = chain(), store = Store.open(":memory:"), census = new Census(store, c.reader), planner = new Planner(store);
  c.tokens[P] = [T(1), T(2)];
  await census.tick(100, 1_000_000);
  for (const t of [T(1), T(2)]) planner.enqueue({ module: "p6p7", kind: "collect", token: t, calldata: "0x01", valueUsd: 50, hasValue: true, floorEligible: false }, 1_000_000);
  store.db.run("INSERT INTO holder_sources(source,token,payout,portal,from_block,updated_at) VALUES(?,?,?,?,?,?)", a(0x77), T(2), a(0x78), P, 1, 1);
  const id = (t: Address) => String(store.db.get<{ id: number }>("SELECT id FROM targets WHERE token=?", t)!.id);
  const row = (module: string, targets: string[], to = a(1)) => ({ module, to_addr: to, targets: JSON.stringify(targets), proof: "[]" });
  assert.equal(journalWorkQuarantined(store.db, row("p6p7", [id(T(2))])), false);
  c.tokens[P] = [T(1), T(4)];
  await census.tick(101, 1_000_000 + TAIL_MS);
  assert.equal(journalWorkQuarantined(store.db, row("p6p7", [id(T(1)), id(T(2))])), true);
  assert.equal(journalWorkQuarantined(store.db, row("p6p7", [id(T(1))])), false);
  assert.equal(journalWorkQuarantined(store.db, row("holders", ["holder:x"], a(0x77))), true);
  assert.equal(journalWorkQuarantined(store.db, row("ops", ["topup"])), false);
  store.close();
});

test("H22c review 3: an unreadable journal row counts as quarantined work (cancel, never a re-sign)", async () => {
  const { journalWorkQuarantined } = await import("../src/core/registry/quarantine.ts");
  const store = Store.open(":memory:");
  assert.equal(journalWorkQuarantined(store.db, { module: "p6p7", to_addr: a(1), targets: "{", proof: "[]" }), true);
  assert.equal(journalWorkQuarantined(store.db, { module: "p9", to_addr: a(1), targets: "[]", proof: "not json" }), true);
  store.close();
});
