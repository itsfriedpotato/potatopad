/**
 * Keeper audit step 3b, adversarial review round 1: the reviewer's repros (R1–R5), kept as regression tests.
 * Each one failed on 9d93d25d for its stated reason. R6 (Low, a data-less -32000 classed as deterministic) is logged,
 * not fixed; see AUDIT_STEP2_2026-10-06.md §9.
 */
import assert from 'node:assert/strict';
import type { Action } from '../../src/core/sender/index.ts';
import type { Address, Hex } from 'viem';
import type { Transport } from '../../src/core/rpc/transport.ts';
import { BENCH_MS } from '../../src/core/rpc/health.ts';
import { BatchingRpc } from '../../src/core/rpc/batcher.ts';
import { P9Module } from '../../src/modules/p9/module.ts';
import { RpcPool } from '../../src/core/rpc/pool.ts';
import { Store } from '../../src/core/store/index.ts';
import { TransportError } from '../../src/core/rpc/transport.ts';
import { dispatchP9Plan } from '../../src/modules/p9/dispatch.ts';
import { journalSeq, seqMark } from '../../src/core/journal/index.ts';
import { nullLogger } from '../../src/core/log/index.ts';
import { p9Action, p9Verifier, bindCaller, p9Group } from '../../src/modules/p9/receipts.ts';
import { pruneJournal } from '../../src/core/store/retention.ts';
import { reconcileP9Receipts, P9_RECEIPTS_CONSUMER } from '../../src/modules/p9/operations.ts';
import { test } from 'node:test';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const TOKEN = a(0x100), ESCROW = a(0x300), EXECUTOR = a(3);

/** Mirrors Lane.#submit's first checks (sender/index.ts ~318-323): the semantic verifier runs with THIS lane's wallet. */
function lane(wallet: Address, log: string[]) {
  return { wallet, async submit(x: Action) {
    try { p9Verifier.validate(x, wallet); } catch (e) { return { status: 'refused', reason: 'no-proof-declared', detail: String(e) }; }
    await new Promise((r) => setTimeout(r, 5));
    log.push(`${wallet}:${x.targets[0]}`);
    return { status: 'submitted' };
  } };
}

test('review R1: claims planned with lane 0 as caller are rebound to the lane that sends them; every idle lane sends', async () => {
  const lanes = [a(0xa1), a(0xa2), a(0xa3)];
  const plannedWith = lanes[0]!; // crank.ts: wallet = lanesNow[0]?.wallet; plan(launch, wallet, ...)
  const holders = [a(0xb1), a(0xb2), a(0xb3)];
  const actions = [
    p9Action('crankBuy', EXECUTOR, [TOKEN], `${TOKEN}:crankBuy`, { token: TOKEN }),
    ...holders.map((h) => p9Action('claimDividendsFor', ESCROW, [h], `${TOKEN}:dividend:${h}`, { holder: h, caller: plannedWith })),
  ];
  const sent: string[] = [];
  const out = await dispatchP9Plan({ actions, lanes: lanes.map((w) => lane(w, sent)), isPending: () => false, bind: bindCaller, group: p9Group });
    // Three idle lanes, four sendable actions: expected three sends. Measured: only lane 0 sends (the crank); every
  // dividend claim is refused by lanes 1 and 2 and none is sent this pass.
  assert.equal(sent.length, 3, `only ${sent.length} of 3 idle lanes sent`);
});

test('review R2: a launch\'s cranks and treasury push go out one at a time (design 8)', async () => {
  const lanes = [a(0xa1), a(0xa2), a(0xa3)];
  const actions = [
    p9Action('crankBuy', EXECUTOR, [TOKEN], `${TOKEN}:crankBuy`, { token: TOKEN }),
    p9Action('crankLiquidity', EXECUTOR, [TOKEN], `${TOKEN}:crankLiquidity`, { token: TOKEN }),
    p9Action('pushTreasury', ESCROW, [], `${TOKEN}:treasury`, {}),
  ];
  const sent: string[] = [];
  await dispatchP9Plan({ actions, lanes: lanes.map((w) => lane(w, sent)), isPending: () => false, bind: bindCaller, group: p9Group });
    assert.ok(sent.length <= 1, `${sent.length} actions for one launch were in flight at once: ${sent.join(' ')}`);
});

const MC_ADDR = '0xca11bde05977b3631167028862be2a173976ca11' as Address;

/** A chain whose block 0x10 is replaced by a same-height reorg: hash and state both change. */
function chain() {
  let version = 1;
  const calls: string[] = [];
  const inner = {
    async request<T>(method: string, params: unknown[] = []): Promise<T> {
      calls.push(method);
      if (method === 'eth_getCode') return '0x6080' as T;
      if (method === 'eth_getBlockByNumber') return { hash: '0x' + String(version).repeat(64), timestamp: '0x1' } as T;
      if (method === 'eth_call') return ('0x' + version.toString(16).padStart(64, '0')) as T;
      throw Error(`unexpected ${method}`);
    },
  };
  return { inner, calls, reorg: () => { version = 2; } };
}

test('review R3: a same-height reorg: the before/after header check passes on the new chain while eth_call answers come from the orphaned block', async () => {
  const c = chain();
  const rpc = new BatchingRpc(c.inner, MC_ADDR);
  const module = new P9Module({ reader: { rpc } } as never);
  const read = () => rpc.request<Hex>('eth_call', [{ to: '0x' + '11'.repeat(20), data: '0x1234' }, '0x10']);
  // pass 1 on the original chain
  const h1 = await module.header(16n, true);
  const v1 = await read();
  assert.equal((await module.header(16n)).hash, h1.hash);
  // reorg at the same height; pass 2 follows module.ts's "read, then check the block did not change" pattern
  c.reorg();
  const before = await module.header(16n); // fresh
  const v2 = await read();
  const after = await module.header(16n);
  assert.equal(before.hash, after.hash, 'header check passes: the pass is accepted as consistent');
  assert.notEqual(v2, v1, 'the value read in pass 2 is the ORPHANED block\'s state (served from the batcher cache)');
});

let n = 0;
function row(db: Store['db'], o: { at: number; kind?: string }) {
  const i = ++n;
  db.run(`INSERT INTO tx_journal (chain_id, wallet, nonce, hash, raw, targets, state, block, created_at, updated_at, module, kind, action_id,
      to_addr, calldata, gas, gas_price, proof, out, send_status, broadcasts, receipt_status, verdict, verify, settled)
    VALUES (5042, '0xw', ?, ?, '0x00', ?, 'included', ?, ?, ?, 'p9', ?, ?, '0xt', '0x', 1, '1', '[]', 1, 'accepted', 1, 1, 'proved', '{"proved":[],"unproved":[]}', 1)`,
    i, '0x' + i.toString(16).padStart(64, '0'), JSON.stringify([String(i)]), i, o.at, o.at, o.kind ?? 'claimDividendsFor', `a${i}`);
  return i;
}
const DAY = 86_400_000;

test('review R4: one P9 receipt row that can never reconcile pins the p9-receipts mark, and retention prunes nothing newer, forever', async () => {
  const store = Store.open(':memory:'), db = store.db, now = Date.now();
  // A crank inclusion whose receipt can never be reconciled (here: no registered launch, the path operations.ts:48 throws on).
  const module = { planner: { store: { record: () => undefined } } } as never;
  for (let i = 0; i < 5; i++) row(db, { at: now - 40 * DAY });
  await reconcileP9Receipts(store, module); // the consumer has run before: its mark is recorded
  row(db, { at: now - 30 * DAY, kind: 'crankBuy' });
  for (let i = 0; i < 50; i++) row(db, { at: now - 20 * DAY });
  row(db, { at: now }); // the newest row (always kept)
  for (let pass = 0; pass < 3; pass++) await reconcileP9Receipts(store, module);
  const r = pruneJournal(store, { windowMs: 14 * DAY, now });
  const left = db.get<{ c: number }>('SELECT count(*) c FROM tx_journal')!.c;
  assert.ok(r.rows >= 54, `retention pruned ${r.rows} of 50 old settled actions: the stuck consumer mark (${seqMark(store, P9_RECEIPTS_CONSUMER)}) holds every later row`);
  store.close();
});

const CHAIN = 5042, HEAD = 1000;
class Clock { t = 1_000_000; now = () => this.t; sleep = async (ms: number) => { this.t += ms; }; }

/** Answers every probe method; `hang` makes an endpoint time out (advancing the virtual clock by the timeout). */
function net(clock: Clock, behaviour: Record<string, { hang?: boolean; callError?: () => { code: number; message: string } | undefined }>): Transport {
  return async (url, body, timeoutMs) => {
    const b = behaviour[url]!;
    if (b.hang) { clock.t += timeoutMs; throw new TransportError('timeout', `no answer in ${timeoutMs} ms`); }
    const one = (r: { id: number; method: string }) => {
      const ok = (result: unknown) => ({ jsonrpc: '2.0', id: r.id, result });
      switch (r.method) {
        case 'eth_chainId': return ok('0x' + CHAIN.toString(16));
        case 'eth_blockNumber': return ok('0x' + HEAD.toString(16));
        case 'eth_getLogs': return ok([]);
        case 'eth_simulateV1': return ok([]);
        case 'eth_getBlockByNumber': return ok({ hash: '0x' + 'ab'.repeat(32), number: '0x1' });
        case 'eth_call': { const e = b.callError?.(); return e ? { jsonrpc: '2.0', id: r.id, error: e } : ok('0x' + '00'.repeat(31) + '2a'); }
        default: return { jsonrpc: '2.0', id: r.id, error: { code: -32601, message: 'method not found' } };
      }
    };
    const req = JSON.parse(body);
    return { status: 200, body: JSON.stringify(Array.isArray(req) ? req.map(one) : one(req)) };
  };
}

test('review R5: the "hard" deadline is not hard: re-admitting two blackholed endpoints in #pick consumes it, and a call fails although a healthy endpoint is active', async () => {
  const clock = new Clock();
  const beh: Record<string, { hang?: boolean }> = { 'http://a1': {}, 'http://a2': {}, 'http://ok': {} };
  const pool = new RpcPool({ chainId: CHAIN, endpoints: ['http://a1', 'http://a2', 'http://ok'].map((url, i) => ({ url, priority: i, canSend: false })),
    transport: net(clock, beh), timeoutMs: 1_000, deadlineMs: 2_000, now: clock.now, sleep: clock.sleep, random: () => 0.5, logger: nullLogger });
  await pool.start();
  beh['http://a1']!.hang = true; beh['http://a2']!.hang = true;
  // Two calls: each blackholed endpoint times out twice (HANG_BENCH_AFTER) and is benched; the healthy one answers.
  await pool.request('eth_call', [{ to: '0x' + '11'.repeat(20), data: '0x' }, 'latest']).catch(() => undefined);
  await pool.request('eth_call', [{ to: '0x' + '11'.repeat(20), data: '0x' }, 'latest']).catch(() => undefined);
  clock.t += BENCH_MS + 1; // the benches lapse: the next call re-admits them first (eth_chainId at the full timeout, outside the deadline)
  const t0 = clock.t;
  let err: unknown;
  try { await pool.request('eth_call', [{ to: '0x' + '11'.repeat(20), data: '0x' }, 'latest']); } catch (e) { err = e; }
  assert.equal(err, undefined, `the call failed although http://ok was active and healthy throughout: ${String(err)} after ${clock.t - t0} ms`);
  assert.ok(clock.t - t0 <= 2000, `the call took ${clock.t - t0} ms against a 2,000 ms deadline`);
});
test('review R4: a consumer whose first-ever row fails is registered (mark 0) and that row is held, never pruned', async () => {
  const store = Store.open(':memory:'), db = store.db, now = Date.now();
  const module = { planner: { store: { record: () => undefined } } } as never;
  row(db, { at: now - 30 * DAY, kind: 'crankBuy' });
  row(db, { at: now });
  await reconcileP9Receipts(store, module);
  assert.equal(store.getCursor('journal', 'topic', P9_RECEIPTS_CONSUMER) !== undefined, true, 'the consumer is registered');
  pruneJournal(store, { windowMs: 14 * DAY, now });
  assert.ok(db.get("SELECT 1 FROM tx_journal WHERE kind='crankBuy'"), 'the unreconciled row was kept');
  store.close();
});

test('review R4: a consumer that has not moved for a whole window (disabled) is reported and no longer holds retention', () => {
  const store = Store.open(':memory:'), db = store.db, now = Date.now();
  for (let i = 0; i < 5; i++) row(db, { at: now - 30 * DAY });
  row(db, { at: now });
  db.run("INSERT INTO cursors (module, kind, name, value, updated_at) VALUES ('journal','topic','holder-receipts',0,?)", now - 20 * DAY);
  const r = pruneJournal(store, { windowMs: 14 * DAY, now });
  assert.equal(r.rows, 5);
  assert.ok(db.get("SELECT 1 FROM alerts WHERE key='journal-consumer-stale:holder-receipts' AND state='firing'"));
  store.close();
});
