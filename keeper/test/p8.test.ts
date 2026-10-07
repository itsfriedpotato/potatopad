import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { encodeAbiParameters, decodeFunctionData, encodeFunctionResult, encodeEventTopics, parseAbiParameters } from 'viem';
import type { Address, Hex, AbiEvent } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { P8Runtime } from '../src/modules/p8/runtime.ts';
import { p8Config, failoverAllowed } from '../src/modules/p8/config.ts';
import { p8Action, p8Verifier } from '../src/modules/p8/actions.ts';
import type { Kind } from '../src/modules/p8/actions.ts';
import { ACTIONS, READ, FIELDS } from '../src/modules/p8/abi.ts';
import type { Launch } from '../src/modules/p8/store.ts';
import type { Log } from '../src/core/rpc/pool.ts';
const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address, H = ('0x' + '11'.repeat(32)) as Hex;
const l: Launch = { token: a(1), creator: a(2), hook: a(3), escrow: a(4), locker: a(5), positionId: '1', tickStart: 0, tickBond: 200, tokenIsToken0: true, quote: a(6), payout: a(6), quoteDecimals: 6, poolId: H, burn: a(7), liquidity: a(8), lock: a(9) };
const census = JSON.parse(readFileSync(new URL('../docs/GK-10_LIVE_CENSUS.json', import.meta.url), 'utf8'));
console.log(`GK10 provenance: one live Portal8 with ${census.launchCount} launches at${census.block}; six positive raw observations from one launch, not full coverage. Tests below are synthetic unless explicitly replaying raw recorded responses.`);
function setup(path = ':memory:', enabled = false) {
    const store = Store.open(path), config = { portal: a(20), fromBlock: 10, thresholds: { [l.quote]: '10' }, ...(enabled ? { failover: { enabled: true, teamDecision: 'offline test decision', floors: { [l.quote]: '1' } } } : {}) };
    const rpc = { async request<T>(): Promise<T> { throw Error('unexpected RPC'); }, async getLogs(): Promise<Log[]> { return []; } };
    const runtime = new P8Runtime(store, rpc, config);
    runtime.db.save(l, 10);
    runtime.db.commit('launches', 10, H);
    runtime.reader.header = async () => ({ hash: H, timestamp: '0xa' });
    runtime.reader.fields = async () => Object.fromEntries(FIELDS.map(f => [f, 11n])) as never;
    return { store, runtime, rpc, config };
}
function eventLog(kind: Kind, changes: Record<string, unknown> = {}) {
    const name = { claimTreasury: 'TreasuryClaimed', claimDividendsFor: 'DividendClaimed', buyAndBurn: 'Burned', buyAndAdd: 'LiquidityAdded', buyAndLock: 'BoughtAndLocked' }[kind];
    const event = ACTIONS.find(e => e.type === 'event' && e.name === name) as AbiEvent;
    const args: Record<string, unknown> = { token: l.token, holder: a(30), amountQuote: 5n, owedQuote: 5n, paidPayout: 5n, paidInQuoteFallback: false, quoteSpent: 5n, quoteDrawn: 5n, tokensBurned: 2n, tokenBought: 2n, liquidityAdded: 2n, tokensLocked: 2n, totalLocked: 2n, tickBefore: 0, tickAfter: 0, ...changes };
    const action = p8Action(l, kind, kind.startsWith('buy') ? 5n : 0n, kind === 'claimDividendsFor' ? a(30) : null);
    return { address: action.to, topics: encodeEventTopics({ abi: [event], eventName: event.name, args }) as Hex[], data: encodeAbiParameters(event.inputs.filter(i => !i.indexed), event.inputs.filter(i => !i.indexed).map(i => args[i.name!])) };
}
test('failover defaults off; explicit team decision and live mode/send are all required', async () => {
    const f = setup();
    assert.equal((await f.runtime.plan(l, a(99), 10, 'CRANK', true)).disabled, true);
    assert.throws(() => p8Config({ ...f.config, failover: { enabled: true, floors: { [l.quote]: '1' } } }), /decision/);
    const on = p8Config({ ...f.config, failover: { enabled: true, teamDecision: 'approved separately', floors: { [l.quote]: '1' } } });
    assert.equal(failoverAllowed(on, 'MONITOR', true), false);
    assert.equal(failoverAllowed(on, 'CRANK', false), false);
    assert.equal(failoverAllowed(on, 'CRANK', true), true);
    assert.throws(() => p8Config({ ...f.config, unknown: true }), /unknown/);
    f.store.close();
});
test('hourly six raw fields, exact24h stagnation, decrease recovery and missing read preservation', async () => {
    const f = setup();
    await f.runtime.monitor(10, 0);
    assert.equal(f.store.db.get<{
        n: number;
    }>('SELECT count(*) n FROM p8_values')!.n, 6);
    assert.equal((await f.runtime.monitor(11, 3599999)).skipped, 1);
    for (let h = 1; h <= 23; h++)
        await f.runtime.monitor(10 + h, h * 3600000);
    assert.equal(f.store.db.get("SELECT key FROM alerts WHERE key LIKE 'p8:stagnant:%'"), undefined);
    await f.runtime.monitor(34, 86400000);
    assert.equal(f.store.db.get<{
        n: number;
    }>("SELECT count(*) n FROM alerts WHERE key LIKE 'p8:stagnant:%' AND state='firing'")!.n, 6);
    f.runtime.reader.fields = async () => { throw Error('missing'); };
    await f.runtime.monitor(35, 90000000);
    assert.equal(f.store.db.get<{
        raw: string;
    }>('SELECT raw FROM p8_values LIMIT 1')!.raw, '11');
    f.runtime.reader.fields = async () => Object.fromEntries(FIELDS.map(k => [k, 10n])) as never;
    await f.runtime.monitor(36, 93600000);
    assert.equal(f.store.db.get<{
        n: number;
    }>("SELECT count(*) n FROM alerts WHERE state='firing' AND key LIKE 'p8:stagnant:%'")!.n, 0);
    f.store.close();
});
test('restart preserves stagnation clocks; long unobserved downtime resets inference', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'p8-restart-')), path = join(dir, 'state.sqlite');
    try {
        const f = setup(path);
        await f.runtime.monitor(10, 0);
        f.store.close();
        const g = setup(path);
        await g.runtime.monitor(11, 3600000);
        assert.equal(g.store.db.get<{
            n: number;
        }>('SELECT min(last_decrease_at) n FROM p8_values')!.n, 0);
        await g.runtime.monitor(12, 86400000);
        assert.equal(g.store.db.get<{
            n: number;
        }>('SELECT min(last_decrease_at) n FROM p8_values')!.n, 86400000);
        g.store.close();
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
test('all five action receipts need exact emitter and nonzero semantic result; fallback never proves holder push', () => {
    const f = setup(), verify = p8Verifier(f.runtime.db);
    for (const kind of ['claimTreasury', 'claimDividendsFor', 'buyAndBurn', 'buyAndAdd', 'buyAndLock'] as Kind[]) {
        const action = p8Action(l, kind, kind.startsWith('buy') ? 5n : 0n, kind === 'claimDividendsFor' ? a(30) : null);
        verify.validate(action, a(99));
        assert.equal(verify.verify({ status: '0x1', blockNumber: '0xa', logs: [eventLog(kind)] }, action.proof, kind).verdict, 'proved');
        assert.equal(verify.verify({ status: '0x1', blockNumber: '0xa', logs: [{ ...eventLog(kind), address: a(88) }] }, action.proof, kind).verdict, 'no-proof');
        assert.throws(() => verify.validate({ ...action, data: '0x01' }, a(99)), /binding/);
    }
    const action = p8Action(l, 'claimDividendsFor', 0n, a(30));
    for (const bad of [{ paidInQuoteFallback: true }, { paidPayout: 0n }, { holder: a(31) }])
        assert.equal(verify.verify({ status: '0x1', blockNumber: '0xa', logs: [eventLog('claimDividendsFor', bad)] }, action.proof, action.kind).verdict, 'no-proof');
    const burn = p8Action(l, 'buyAndBurn', 5n);
    assert.equal(verify.verify({ status: '0x1', blockNumber: '0xa', logs: [eventLog('buyAndBurn', { quoteSpent: 4n })] }, burn.proof, burn.kind).verdict, 'no-proof');
    f.store.close();
});
test('failover simulates positive work and chooses one executor; no treasury/creator/converter privilege leakage', async () => {
    const f = setup(':memory:', true);
    f.runtime.reader.call = async () => 1n as never;
    f.rpc.request = async <T>(_method?: string, params?: unknown[]) => { const tx = params![0] as {
        data: Hex;
    }; const d = decodeFunctionData({ abi: ACTIONS, data: tx.data }); return encodeFunctionResult({ abi: ACTIONS, functionName: d.functionName, result: 1n }) as T; };
    const plan = await f.runtime.plan(l, a(99), 10, 'CRANK', true);
    assert.deepEqual(plan.actions.map(a => a.kind), ['claimTreasury', 'buyAndBurn']);
    f.rpc.request = async <T>() => encodeAbiParameters(parseAbiParameters('uint256'), [0n]) as T;
    assert.equal((await f.runtime.plan(l, a(99), 10, 'CRANK', true)).actions.length, 0);
    f.store.close();
});
test('canonical page atomicity, reorg refusal and holder candidate retention', async () => {
    const f = setup();
    const transfer = READ.find(e => e.type === 'event' && e.name === 'Transfer') as AbiEvent;
    const logs = [{ address: l.token, topics: encodeEventTopics({ abi: [transfer], eventName: 'Transfer', args: { from: a(30), to: a(31) } }), data: encodeAbiParameters(parseAbiParameters('uint256'), [1n]), blockNumber: '0xa', transactionHash: H, logIndex: '0x0', blockHash: H, transactionIndex: '0x0', removed: false }] as Log[];
    f.rpc.getLogs = async () => logs;
    f.store.db.exec("CREATE TRIGGER reject_p8_cursor BEFORE INSERT ON p8_cursors BEGIN SELECT RAISE(ABORT,'cursor failure'); END");
    await assert.rejects(f.runtime.reader.followHolders(l, 10), /cursor failure/);
    assert.deepEqual(f.runtime.db.holders(l.token), []);
    f.store.db.exec('DROP TRIGGER reject_p8_cursor');
    await f.runtime.reader.followHolders(l, 10);
    assert.deepEqual(f.runtime.db.holders(l.token), [a(30), a(31)]);
    f.runtime.reader.header = async () => ({ hash: ('0x' + '22'.repeat(32)) as Hex, timestamp: '0xa' });
    await assert.rejects(f.runtime.reader.followHolders(l, 11), /reorg/);
    f.store.close();
});
test('recorded real sample independently decodes six positive raw values at population pin', () => {
    const sample = JSON.parse(readFileSync(new URL('../docs/GK-10_SAMPLE.json', import.meta.url), 'utf8'));
    assert.equal(sample.block, census.block);
    assert.equal(sample.responses.length, 9);
    for (const [i, field] of FIELDS.entries()) {
        const raw = BigInt(sample.responses[i + 3].response.result);
        assert.equal(String(raw), sample.observations[field]);
        assert.ok(raw > 0n);
    }
    assert.equal(sample.observations.budgetLiquidity, '20775');
});
test('launch binding checks actual source tuple, canonical key and all escrow/executor pointers', async () => {
    const { poolKey } = await import('../src/modules/p8/reader.ts');
    const { keccak256 } = await import('viem');
    const f = setup(), key = poolKey(l.token, l.quote, l.hook);
    const id = keccak256(encodeAbiParameters(parseAbiParameters('address,address,uint24,int24,address'), [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks]));
    let bad = false;
    f.runtime.reader.call = async <T>(_to: Address, name: string) => ({ launches: [l.hook, l.escrow, l.locker, 1n, 0, 200, true], hook: l.hook, locker: l.locker, token: bad ? a(99) : l.token,
        quoteAsset: l.quote, payoutAsset: l.payout, burnExecutor: l.burn, liquidityExecutor: l.liquidity, lockExecutor: l.lock, poolManager: a(70), poolId: id, decimals: 6 }[name] as T);
    assert.equal((await f.runtime.reader.launch(l.token, l.creator, 10)).poolId, id);
    bad = true;
    await assert.rejects(f.runtime.reader.launch(l.token, l.creator, 10), /binding mismatch/);
    f.store.close();
});
test('snapshot never mixes quote raw amounts or calls partial/stale coverage complete', async () => {
    const f = setup();
    const second = { ...l, token: a(40), quote: a(41), escrow: a(42) };
    f.runtime.db.save(second, 10);
    await f.runtime.monitor(10, 0);
    const snapshot = f.runtime.snapshot(0);
    assert.equal(snapshot.fresh, 2);
    assert.equal(snapshot.rawByQuote![l.quote]!.owedTreasury, '11');
    assert.equal(snapshot.rawByQuote![second.quote]!.owedTreasury, '11');
    assert.equal(f.runtime.snapshot(7200001).rawByQuote, null);
    f.store.close();
});
test('only sizing reverts halve executor amounts; unknown faults never become guessed sends', async () => {
    const { encodeErrorResult } = await import('viem');
    const f = setup(':memory:', true);
    f.runtime.reader.call = async () => 1n as never;
    const tried: bigint[] = [];
    f.rpc.request = async <T>(_m?: string, params?: unknown[]) => {
        const d = decodeFunctionData({ abi: ACTIONS, data: (params![0] as {
                data: Hex;
            }).data });
        if (d.functionName === 'claimTreasury')
            return encodeFunctionResult({ abi: ACTIONS, functionName: d.functionName, result: 1n }) as T;
        const amount = d.args![d.args!.length - 1] as bigint;
        tried.push(amount);
        if (amount > 5n)
            throw Object.assign(Error('move'), { data: encodeErrorResult({ abi: ACTIONS, errorName: 'PriceMovedTooFar', args: [0, 201] }) });
        return encodeFunctionResult({ abi: ACTIONS, functionName: d.functionName, result: 1n }) as T;
    };
    const result = await f.runtime.plan(l, a(99), 10, 'CRANK', true);
    assert.deepEqual(tried, [11n, 5n, 2n]);
    assert.equal(decodeFunctionData({ abi: ACTIONS, data: result.actions[1]!.data }).args!.at(-1), 2n);
    f.rpc.request = async () => { throw Error('unknown failure'); };
    assert.equal((await f.runtime.plan(l, a(99), 10, 'CRANK', true)).actions.length, 0);
    f.store.close();
});

test('bounded monitor rotates past failed launches and API withholds partial discovery totals', async () => {
    const { p8Snapshot } = await import('../src/modules/p8/operations.ts');
    const { setRuntime } = await import('../src/core/api/observations.ts');
    const f = setup();
    const second = { ...l, token: a(40), escrow: a(42) }; f.runtime.db.save(second, 10);
    const seen: string[] = [];
    f.runtime.reader.fields = async launch => { seen.push(launch.token); if (launch.token === l.token) throw Error('unavailable'); return Object.fromEntries(FIELDS.map(k => [k, 11n])) as never; };
    await f.runtime.monitor(10, 0, 1); await f.runtime.monitor(10, 1, 1);
    assert.deepEqual(seen, [l.token, second.token]);
    setRuntime(f.store, 'p8:registry', { expected: '3', complete: false, block: 10, at: 1 });
    assert.equal(p8Snapshot(f.runtime, 1).escrowRawByQuote, null);
    assert.equal(p8Snapshot(f.runtime, 1).completeCoverage, false);
    // Cutover review round 2, H1: no target queue, so no claim about it, and no targets-stale alert from P8.
    assert.equal('targetsKnown' in p8Snapshot(f.runtime, 1), false);
    const { evaluateAlerts } = await import('../src/core/alerts/engine.ts');
    const { status, recordSnapshot } = await import('../src/core/api/status.ts');
    recordSnapshot(f.store, { portals: [p8Snapshot(f.runtime, Date.now())], wallets: [], dailyBurnUsd: null });
    evaluateAlerts(f.store, { debug() {}, info() {}, warn() {}, error() {} } as never, status(f.store));
    assert.equal(f.store.db.get("SELECT 1 FROM alerts WHERE key LIKE 'targets-stale:%' AND state='firing'"), undefined);
    f.store.close();
});

test('live failover gate revokes queued policy after disable, decision or floor change', async () => {
    const { writeFileSync } = await import('node:fs');
    const { p8LiveGate } = await import('../src/modules/p8/operations.ts');
    const { stringify } = await import('yaml');
    const dir = mkdtempSync(join(tmpdir(), 'p8-gate-')), f = setup(':memory:', true);
    const env = { KEEPER_DB_PATH: ':memory:', KEEPER_RPC_URLS: 'https://fixture.test', KEEPER_SEND: '1', KEEPER_MODULES_DIR: dir };
    const write = (params: unknown, mode = 'CRANK') => writeFileSync(join(dir, 'p8.yaml'), stringify({ mode, send: mode === 'CRANK', params }));
    try {
        write(f.config); assert.equal(p8LiveGate(f.runtime.config, env), true);
        write({ ...f.config, failover: { ...f.config.failover, enabled: false } }); assert.equal(p8LiveGate(f.runtime.config, env), false);
        write({ ...f.config, failover: { ...f.config.failover, teamDecision: 'changed' } }); assert.equal(p8LiveGate(f.runtime.config, env), false);
        write({ ...f.config, failover: { ...f.config.failover, floors: { [l.quote]: '2' } } }); assert.equal(p8LiveGate(f.runtime.config, env), false);
        write(f.config, 'MONITOR'); assert.equal(p8LiveGate(f.runtime.config, env), false);
    } finally { f.store.close(); rmSync(dir, { recursive: true }); }
});

test('orphan event block hash cannot commit holder evidence or canonical cursor', async () => {
    const f = setup(), transfer = READ.find(e => e.type === 'event' && e.name === 'Transfer') as AbiEvent;
    f.rpc.getLogs = async () => [{ address: l.token, topics: encodeEventTopics({ abi: [transfer], eventName: 'Transfer', args: { from: a(30), to: a(31) } }), data: encodeAbiParameters(parseAbiParameters('uint256'), [1n]), blockNumber: '0xa', transactionHash: H, logIndex: '0x0', blockHash: '0x' + 'ff'.repeat(32), transactionIndex: '0x0', removed: false }] as Log[];
    await assert.rejects(f.runtime.reader.followHolders(l, 10), /noncanonical/);
    assert.equal(f.runtime.db.cursor('holders:' + l.token), undefined);
    assert.equal(f.runtime.db.holders(l.token).length, 0);
    f.store.close();
});

test('one thousand zero-owed holders consume only100 reads per pass and rotate durably', async () => {
    const f = setup(':memory:', true), seen: string[] = [];
    for (let i = 100; i < 1100; i++) f.store.db.run('INSERT INTO holders(source,holder,share,changed_block,updated_at) VALUES(?,?,?,?,?)', l.token, a(i), '0', 10, 0);
    f.runtime.reader.call = async <T>(_to: Address, name: string, args: readonly unknown[]) => {
        if (name === 'pendingOf') { seen.push(String(args[0])); return 0n as T; }
        return 1n as T;
    };
    for (let i = 0; i < 10; i++) {
        const plan = await f.runtime.plan(l, a(99), 10, 'CRANK', true, 'holders');
        assert.equal(plan.actions.length, 0); assert.equal(seen.length, 100 * (i+1));
    }
    assert.equal(new Set(seen).size, 1000);
    assert.equal((await f.runtime.plan(l, a(99), 10, 'CRANK', true, 'crank')).actions.some(a => a.kind === 'claimDividendsFor'), false);
    assert.equal(seen.length, 1000);
    f.store.close();
});
