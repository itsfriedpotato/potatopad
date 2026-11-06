/**
 * H22c (M's ruling, 2026-10-06c): H22a's quarantine extends to Portal 9. A reorg that replaces or
 * removes a persisted P9 launch quarantines that one launch (nothing deleted, critical alert with
 * the old and new record hashes) while P9 discovery and every other P9 launch keep running.
 * A read older than the discovery high-water never quarantines, revives or clears.
 * Simulated Portal 9 only (an in-memory registry behind P9Reader.discover); nothing leaves the process.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Address, Hex } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { firing } from '../src/core/alerts/index.ts';
import { setRuntime } from '../src/core/api/observations.ts';
import { clearRequests, quarantineAlertKey, quarantines, requestQuarantineClear } from '../src/core/registry/quarantine.ts';
import { P9Store } from '../src/modules/p9/persistence.ts';
import { P9Reader } from '../src/modules/p9/read.ts';
import type { Launch } from '../src/modules/p9/read.ts';
import { P9Planner } from '../src/modules/p9/planner.ts';
import { P9Module } from '../src/modules/p9/module.ts';
import { P9MonitorRunner } from '../src/modules/p9/monitor-runner.ts';
import type { P9Monitor } from '../src/modules/p9/monitor.ts';
import { isP9Quarantined, p9RecordHash } from '../src/modules/p9/quarantine.ts';
import { reconcileP9 } from '../src/modules/p9/reconcile.ts';
import type { HeadFollower } from '../src/core/follower/index.ts';
import { registryQuarantine } from '../scripts/registry-quarantine.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const PORTAL = a(9), W = a(99);
const L = (n: number): Launch => ({ token: a(0x100 + n), hook: a(0x200 + n), escrow: a(0x300 + n), locker: a(0x400 + n), quote: a(6),
    poolId: ('0x' + n.toString(16).padStart(64, '0')) as Hex, positionId: BigInt(n), tickStart: -1, tickBond: 1, tokenIsToken0: true });
const addresses = { executor: a(3), router: a(10), creatorRegistry: a(11), desk: a(12), lineControl: a(13), quoteRegistry: a(14) };
const count = (s: Store, sql: string, ...p: (string | number)[]) => s.db.get<{ n: number }>(`SELECT count(*) n FROM ${sql}`, ...p)!.n;

/** A mutable Portal 9 registry on a chain whose block hashes change when `fork` changes. */
function rig(file = ':memory:') {
    const chain = { registry: [] as Launch[], fork: 1, reads: 0 };
    const s = Store.open(file), store = new P9Store(s);
    const reader = new P9Reader({ async request<T>() { return '0x0' as T; } }, PORTAL);
    reader.call = async <T>(...[_c, _to, name]: Parameters<P9Reader['call']>): Promise<T> => {
        if (name === 'launchCount') return BigInt(chain.registry.length) as T;
        if (name === 'legOwed') return [a(20), 10000, 10n] as T;
        if (name === 'epochInfo') return [0, 10n, [a(20)], [10000]] as T;
        return ({ creatorOfRecord: a(22), payeesOf: [a(20)], currentEpoch: 2n, isExcluded: false, pendingOf: 10n } as Record<string, unknown>)[name] as T;
    };
    reader.discover = async (block, start = 0n, limit = 100) => {
        chain.reads++;
        const total = BigInt(chain.registry.length);
        if (start > total) throw Error('launch count regressed; rebuild registry from canonical block');
        const end = Math.min(chain.registry.length, Number(start) + limit);
        return { status: 'configured' as const, total, next: BigInt(end), launches: chain.registry.slice(Number(start), end), block };
    };
    const planner = new P9Planner(reader, store, addresses, [W], { floorRaw: { [a(6)]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 },
        { async simulate() { return { status: '0x1', blockNumber: '0xb', logs: [] }; } });
    const m = new P9Module(planner);
    m.header = async (b: bigint) => ({ hash: ('0x' + chain.fork.toString(16).padStart(32, '0') + b.toString(16).padStart(32, '0')) as Hex, timestamp: '0x64' });
    return { chain, s, store, reader, planner, m };
}

test('H22c: a replaced P9 launch is quarantined with a critical alert; nothing is deleted; discovery and every other launch keep running', async () => {
    const r = rig();
    r.chain.registry = [L(1), L(2), L(3)];
    await r.m.discover(100n);
    // State owed to L2 before the reorg: holders, a scan, a group schedule, an epoch cursor, monitor/plan runtime, a journal-free dirty mark.
    r.store.applyTransfers(L(2).token, 50n, 100n, ('0x' + 'ab'.repeat(32)) as Hex, [], 50n);
    r.s.db.run("INSERT INTO holders(source,holder,share,changed_block,updated_at) VALUES(?,?,?,?,?)", L(2).token.toLowerCase(), a(0x77), '0', 100, 1);
    r.store.schedule(L(2).token, 0, 120n, 'EXECUTED', 110n);
    r.s.db.run('INSERT INTO p9_epoch_cursors(token,next_epoch) VALUES(?,?)', L(2).token.toLowerCase(), '3');
    setRuntime(r.s, `p9:lanes:${L(2).token.toLowerCase()}`, { block: '100', at: 1, quote: a(6), lanes: {} });
    const tables = ['holders', 'p9_scans', 'p9_groups', 'p9_epoch_cursors', 'keeper_runtime', 'tx_journal'];
    const before = tables.map(t => count(r.s, t));
    const oldHash = p9RecordHash(L(2));

    // Reorg below block 100: index 1 now holds L4, and the chain grew a fifth launch L5.
    r.chain.fork = 2;
    r.chain.registry = [L(1), L(4), L(3), L(5)];
    await r.m.discover(101n);
    assert.equal(isP9Quarantined(r.s.db, L(2).token), true);
    assert.deepEqual(r.store.launches().map(l => l.token), [L(1), L(4), L(3), L(5)].map(l => l.token.toLowerCase()), 'the replacement is recorded at index 1 and discovery paged on to L5');
    assert.equal(r.store.recordedCount(PORTAL), 4);
    assert.equal(r.store.cursor(PORTAL), 4n);

    const alert = r.s.db.get<{ severity: string; state: string; payload: string }>('SELECT severity,state,payload FROM alerts WHERE key=?', quarantineAlertKey('p9', L(2).token))!;
    assert.deepEqual([alert.severity, alert.state], ['critical', 'firing']);
    const p = JSON.parse(alert.payload);
    assert.deepEqual([p.portal, p.index, p.token, p.cause, p.replacedBy, p.block], [PORTAL, 1, L(2).token.toLowerCase(), 'replaced', L(4).token.toLowerCase(), 101]);
    assert.equal(p.oldRecordHash, oldHash);
    assert.equal(p.newRecordHash, p9RecordHash(L(4)));
    assert.notEqual(p.oldRecordHash, p.newRecordHash);
    assert.equal(firing(r.s, 'registry-quarantine:').length, 1, 'only the replaced launch');
    assert.equal(r.s.db.get<{ severity: string }>("SELECT severity FROM alerts WHERE key=?", `p9-reorg:discovery:${PORTAL}`)!.severity, 'warn');

    // Nothing deleted: the record moved verbatim into p9_quarantine; every other table is unchanged (keeper_runtime gained the recovery counter only).
    const q = quarantines(r.s, 'p9', L(2).token);
    assert.equal(q.length, 1);
    assert.deepEqual(JSON.parse((q[0] as unknown as { record: string }).record).token, L(2).token.toLowerCase());
    const after = tables.map(t => count(r.s, t));
    assert.deepEqual(after, [before[0], before[1], before[2], before[3], before[4]! + 1, before[5]]);
    assert.equal(count(r.s, 'keeper_runtime WHERE key=?', `p9:lanes:${L(2).token.toLowerCase()}`), 1);

    // No plan or send for L2; other launches are planned (action builders stubbed: the gate is what is under test).
    const planned: string[] = [], p9 = r.planner as unknown as Record<string, unknown>;
    p9.cranks = async (l: Launch) => { planned.push(l.token); return []; };
    for (const k of ['dividends', 'treasury', 'desk', 'singletonActions', 'markPools']) p9[k] = async () => [];
    p9.creators = async () => ({ actions: [], nextEpoch: 0n });
    await assert.rejects(r.m.plan(L(2), W, 101n), /quarantined/);
    for (const l of [L(1), L(4), L(5)]) assert.equal((await r.m.plan(l, W, 101n)).block, 101n);
    assert.deepEqual(planned, [L(1), L(4), L(5)].map(l => l.token));
    // The monitor pass and the follower never visit L2.
    const visited: string[] = [];
    const monitor = { module: r.m, store: r.s, log: { info() {}, warn() {}, error() {} }, condition() {}, put() {}, get() { return undefined; }, freshness() {},
        buys: async (l: Launch) => { visited.push(l.token); }, caughtUp: () => true, cto: async () => {}, lanes: async () => {}, solvency: async () => {},
        router: async () => {}, prices: async () => {}, quotes: async () => {} } as unknown as P9Monitor;
    await new P9MonitorRunner(monitor).pass(101n, 1);
    assert.deepEqual(visited.sort(), [L(1), L(3), L(4), L(5)].map(l => l.token.toLowerCase()).sort());
    // Full reconciliation still completes over every recorded position and marks only active launches dirty.
    const reconciled: string[] = [];
    await reconcileP9(r.m, { async reconciled(_b: number, tokens: readonly string[]) { reconciled.push(...tokens); } } as unknown as HeadFollower, 101n, 1);
    assert.deepEqual(reconciled.map(t => t.toLowerCase()).sort(), [L(1), L(3), L(4), L(5)].map(l => l.token.toLowerCase()).sort());
    r.s.close();
});

test('H22c: removed P9 launches are quarantined, the cursor follows launchCount, and the quarantine survives restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gk-h22c-'));
    try {
        const file = join(dir, 'keeper.sqlite');
        let r = rig(file);
        r.chain.registry = [L(1), L(2), L(3)];
        await r.m.discover(100n);
        r.chain.fork = 2;
        r.chain.registry = [L(1)];
        await r.m.discover(101n);
        assert.deepEqual(quarantines(r.s, 'p9').map(q => [q.token, q.idx, q.cause]), [[L(2).token.toLowerCase(), 1, 'removed'], [L(3).token.toLowerCase(), 2, 'removed']]);
        assert.equal(JSON.parse(quarantines(r.s, 'p9')[0]!.detail).newRecordHash, null);
        assert.equal(r.store.cursor(PORTAL), 1n);
        // Discovery keeps running: a new launch at index 1 is recorded on the next pass.
        r.chain.registry = [L(1), L(6)];
        await r.m.discover(102n);
        assert.deepEqual(r.store.launches().map(l => l.token), [L(1), L(6)].map(l => l.token.toLowerCase()));
        const chain = r.chain;
        r.s.close();

        r = rig(file);
        r.chain.registry = chain.registry;
        r.chain.fork = chain.fork;
        assert.equal(isP9Quarantined(r.s.db, L(2).token), true);
        assert.equal(isP9Quarantined(r.s.db, L(3).token), true);
        assert.deepEqual(r.store.launches().map(l => l.token), [L(1), L(6)].map(l => l.token.toLowerCase()));
        assert.equal(firing(r.s, 'registry-quarantine:p9:').length, 2);
        await r.m.discover(103n);
        assert.equal(firing(r.s, 'registry-quarantine:p9:').length, 2, 'a restart neither clears nor re-raises');
        r.s.close();
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('H22c: a read older than the discovery high-water neither quarantines, nor revives, nor clears', async () => {
    const r = rig();
    r.chain.registry = [L(1), L(2)];
    await r.m.discover(100n);
    r.chain.fork = 2;
    r.chain.registry = [L(1), L(3)];
    await r.m.discover(110n);
    assert.equal(isP9Quarantined(r.s.db, L(2).token), true);
    const anchor = { ...r.store.anchor(PORTAL)! };

    // An older read (a lagging endpoint at block 105) that shows a different registry: no quarantine, no revival.
    r.chain.fork = 3;
    r.chain.registry = [L(1), L(2)];
    await assert.rejects(r.m.discover(105n), /regressed/);
    await assert.rejects(r.m.reanchor(anchor, 105n), /regressed/, 're-anchoring itself refuses an older block');
    assert.equal(isP9Quarantined(r.s.db, L(3).token), false, 'the older read did not quarantine the recorded launch');
    assert.equal(isP9Quarantined(r.s.db, L(2).token), true, 'nor revive the quarantined one');
    assert.deepEqual(r.store.launches().map(l => l.token), [L(1), L(3)].map(l => l.token.toLowerCase()));
    assert.deepEqual({ ...r.store.anchor(PORTAL)! }, anchor);

    // A pending clear read below the high-water stays pending, even though that read shows L2 live at index 1.
    requestQuarantineClear(r.s, { module: 'p9', token: L(2).token, operator: 'ops', reason: 'checked an archive node' });
    await r.m.applyQuarantineClears(105n);
    assert.equal(clearRequests(r.s, 'p9', L(2).token)[0]!.state, 'pending');
    assert.equal(isP9Quarantined(r.s.db, L(2).token), true);
    // At the high-water block, but the anchor hash there is no longer canonical: still pending until discovery re-anchors.
    await r.m.applyQuarantineClears(110n);
    assert.equal(clearRequests(r.s, 'p9', L(2).token)[0]!.state, 'pending');
    r.s.close();
});

test('H22c: the keyless clear is refused while the launch is not live at its index and applied once it is', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gk-h22c-'));
    try {
        const file = join(dir, 'keeper.sqlite'), r = rig(file), env = { KEEPER_DB_PATH: file };
        const cli = (...args: string[]) => registryQuarantine(['--module', 'p9', ...args], env);
        r.chain.registry = [L(1), L(2), L(3)];
        await r.m.discover(100n);
        r.chain.fork = 2;
        r.chain.registry = [L(1), L(4), L(3)];
        await r.m.discover(101n);

        assert.throws(() => cli('--token', L(1).token, '--operator', 'ops', '--reason', 'nothing to clear here'), /not quarantined/);
        assert.throws(() => registryQuarantine(['--module', 'p5', '--list'], env), /--module must be one of/);
        const filed = cli('--token', L(2).token, '--operator', 'ops', '--reason', 'checked the canonical chain') as { idx: number };
        assert.equal(filed.idx, 1);
        // Still replaced: refused with what was observed; the quarantine stays.
        await r.m.discover(102n);
        await r.m.applyQuarantineClears(102n);
        let rows = clearRequests(r.s, 'p9', L(2).token);
        assert.equal(rows[0]!.state, 'refused');
        assert.deepEqual(JSON.parse(rows[0]!.detail!), { why: 'launch is still not live at that index', observed: L(4).token.toLowerCase(), observedRecordHash: p9RecordHash(L(4)), block: 102 });
        assert.equal(isP9Quarantined(r.s.db, L(2).token), true);

        // The reorg reverts: discovery quarantines L4 (replaced by L2) and records L2 at index 1, still quarantined.
        r.chain.fork = 3;
        r.chain.registry = [L(1), L(2), L(3)];
        await r.m.discover(103n);
        assert.equal(isP9Quarantined(r.s.db, L(4).token), true);
        assert.equal(isP9Quarantined(r.s.db, L(2).token), true, 'live again is not cleared again: only the operator request clears');
        assert.deepEqual(r.store.launches().map(l => l.token), [L(1), L(3)].map(l => l.token.toLowerCase()));
        // Live on chain at a newer block on a fork where the discovery anchor is orphaned (discovery has not re-anchored yet): stays pending.
        r.chain.fork = 4;
        r.chain.registry = [L(1), L(4), L(3)];
        cli('--token', L(4).token, '--operator', 'ops', '--reason', 'live again before discovery');
        await r.m.applyQuarantineClears(104n);
        assert.equal(clearRequests(r.s, 'p9', L(4).token)[0]!.state, 'pending');
        cli('--token', L(4).token, '--cancel', String(clearRequests(r.s, 'p9', L(4).token)[0]!.id), '--operator', 'ops');
        r.chain.fork = 3;
        r.chain.registry = [L(1), L(2), L(3)];
        cli('--token', L(2).token, '--operator', 'ops', '--reason', 'reorg reverted, verified on two endpoints');
        await r.m.applyQuarantineClears(103n);
        rows = clearRequests(r.s, 'p9', L(2).token);
        assert.equal(rows[1]!.state, 'applied');
        assert.equal(isP9Quarantined(r.s.db, L(2).token), false);
        assert.equal(firing(r.s, quarantineAlertKey('p9', L(2).token)).length, 0);
        assert.deepEqual(r.store.launches().map(l => l.token), [L(1), L(2), L(3)].map(l => l.token.toLowerCase()));
        const status = cli('--token', L(2).token, '--status') as { quarantine: { cleared_by: number | null }[] };
        assert.ok(status.quarantine.every(q => q.cleared_by === rows[1]!.id));
        assert.deepEqual((cli('--list') as { quarantined: { token: string }[] }).quarantined.map(q => q.token), [L(4).token.toLowerCase()]);
        r.s.close();
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('H22c: launches the chain swapped are both quarantined, and --index clears one at its new index', async () => {
    const r = rig();
    r.chain.registry = [L(1), L(2), L(3)];
    await r.m.discover(100n);
    r.chain.fork = 2;
    r.chain.registry = [L(1), L(3), L(2)];
    await r.m.discover(101n);
    assert.deepEqual(quarantines(r.s, 'p9').map(q => [q.token, q.idx, q.cause]), [[L(2).token.toLowerCase(), 1, 'moved'], [L(3).token.toLowerCase(), 2, 'moved']]);
    assert.deepEqual(JSON.parse(quarantines(r.s, 'p9')[0]!.detail).nowAt, { portal: PORTAL, index: 2 });
    assert.equal(r.store.recordedCount(PORTAL), 3, 'both are recorded at their new positions, so the registry stays complete');
    assert.deepEqual(r.store.launches().map(l => l.token), [L(1).token.toLowerCase()]);
    // Recorded but quarantined: reconciliation completes over all three positions and marks and observes only L1.
    const reconciled: string[] = [], observed: string[] = [];
    const call = r.reader.call;
    r.reader.call = async <T>(...args: Parameters<P9Reader['call']>): Promise<T> => { if (args[0] === 'Escrow') { observed.push(args[1].toLowerCase()); return 0n as T; } return call<T>(...args); };
    await reconcileP9(r.m, { async reconciled(_b: number, tokens: readonly string[]) { reconciled.push(...tokens); } } as unknown as HeadFollower, 101n, 1);
    r.reader.call = call;
    assert.deepEqual(reconciled.map(t => t.toLowerCase()), [L(1).token.toLowerCase()]);
    assert.deepEqual([...new Set(observed)], [L(1).escrow.toLowerCase()]);
    // An explicit --index at the old position is refused; the default for a moved launch is its new index.
    requestQuarantineClear(r.s, { module: 'p9', token: L(2).token, index: 1, operator: 'ops', reason: 'swapped by the reorg' });
    await r.m.applyQuarantineClears(101n);
    assert.equal(clearRequests(r.s, 'p9', L(2).token)[0]!.state, 'refused');
    assert.equal(requestQuarantineClear(r.s, { module: 'p9', token: L(2).token, operator: 'ops', reason: 'verified at index two' }).idx, 2);
    await r.m.applyQuarantineClears(101n);
    assert.equal(clearRequests(r.s, 'p9', L(2).token)[1]!.state, 'applied');
    assert.deepEqual(r.store.launches().map(l => l.token), [L(1), L(2)].map(l => l.token.toLowerCase()));
    assert.equal(isP9Quarantined(r.s.db, L(3).token), true);
    r.s.close();
});

test('H22c bulk: --all files one request per launch; one still not live is refused while the others apply', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gk-h22c-'));
    try {
        const file = join(dir, 'keeper.sqlite'), r = rig(file), env = { KEEPER_DB_PATH: file };
        const cli = (...args: string[]) => registryQuarantine(['--module', 'p9', ...args], env);
        r.chain.registry = [L(1), L(2), L(3), L(4)];
        await r.m.discover(100n);
        r.chain.fork = 2;
        r.chain.registry = [L(1), L(5), L(6), L(7)];
        await r.m.discover(101n);
        assert.equal(quarantines(r.s, 'p9').length, 3);
        // The chain reverts for indices 1 and 2 only.
        r.chain.fork = 3;
        r.chain.registry = [L(1), L(2), L(3), L(7)];
        await r.m.discover(102n);
        assert.throws(() => cli('--all', '--index', '1', '--operator', 'ops', '--reason', 'bulk after revert'), /take one launch/);
        assert.throws(() => cli('--all', '--token', L(2).token, '--operator', 'ops', '--reason', 'bulk after revert'), /not both/);
        assert.throws(() => cli('--all', '--portal', a(8), '--operator', 'ops', '--reason', 'bulk after revert'), /no quarantined p9 launch on portal/);
        const out = cli('--all', '--portal', PORTAL, '--operator', 'ops', '--reason', 'bulk after revert') as { filed: { token: string; idx: number }[]; skipped: unknown[] };
        // Quarantined now: L2, L3, L4 (by the first reorg) and L5, L6 (by the revert).
        assert.deepEqual(out.filed.map(f => [f.token, f.idx]).sort(), [[L(2), 1], [L(3), 2], [L(4), 3], [L(5), 1], [L(6), 2]].map(([l, i]) => [(l as Launch).token.toLowerCase(), i]).sort());
        assert.equal(quarantines(r.s, 'p9').length, 5, 'filing changed no quarantine state');
        // A second --all skips launches with a pending request instead of filing duplicates.
        assert.deepEqual((cli('--all', '--operator', 'ops', '--reason', 'bulk after revert') as { filed: unknown[]; skipped: unknown[] }).skipped.length, 5);
        await r.m.applyQuarantineClears(102n);
        const state = (l: Launch) => clearRequests(r.s, 'p9', l.token).at(-1)!.state;
        assert.deepEqual([L(2), L(3), L(4), L(5), L(6)].map(state), ['applied', 'applied', 'refused', 'refused', 'refused']);
        assert.deepEqual(JSON.parse(clearRequests(r.s, 'p9', L(4).token)[0]!.detail!).observed, L(7).token.toLowerCase());
        assert.deepEqual(r.store.launches().map(l => l.token), [L(1), L(2), L(3), L(7)].map(l => l.token.toLowerCase()));
        assert.deepEqual(quarantines(r.s, 'p9').map(q => q.token).sort(), [L(4), L(5), L(6)].map(l => l.token.toLowerCase()).sort());
        r.s.close();
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('H22c review: an included crank for a launch quarantined since does not wedge P9; status keeps the registry complete; launchCount 0 quarantines all', async () => {
    const { Journal } = await import('../src/core/journal/index.ts');
    const { p9Action } = await import('../src/modules/p9/receipts.ts');
    const { reconcileP9Receipts } = await import('../src/modules/p9/operations.ts');
    const { p9Snapshot } = await import('../src/modules/p9/status.ts');
    const r = rig();
    r.chain.registry = [L(1), L(2), L(3)];
    await r.m.discover(100n);
    const journal = new Journal(r.s, 5042, () => 1);
    const id = journal.insert({ ...p9Action('crankBuy', a(3), [L(2).token], 'buy', { token: L(2).token }), wallet: W, nonce: 0, hash: ('0x' + 'cd'.repeat(32)) as Hex, raw: '0x01', actionId: 'crank-l2', gas: 100000n, gasPrice: 1n });
    journal.markIncluded(id, 99, 1, 'proved', { proved: ['buy'], unproved: [] });
    setRuntime(r.s, `p9:receipt-block:${L(2).token.toLowerCase()}:crankBuy`, 1_000);
    r.chain.fork = 2;
    r.chain.registry = [L(1), L(3), L(2)]; // L2 and L3 swapped: both quarantined, both still recorded
    await r.m.discover(101n);
    assert.equal(await reconcileP9Receipts(r.s, r.m), 1, 'the receipt resolves from the recorded record instead of throwing');
    // Status: recorded positions match launchCount, so no registry gap and coverage is computed over the active launch.
    setRuntime(r.s, 'p9:registry-expected', 3);
    setRuntime(r.s, `p9:lanes:${L(1).token.toLowerCase()}`, { block: '101', at: Date.now(), quote: a(6), lanes: { creator: '1', burn: '0', dividends: '0', liquidity: '0', lock: '0', treasury: '0' } });
    const snap = p9Snapshot(r.s, r.m);
    assert.equal(snap.registrySeen, 3);
    assert.equal(snap.completeCoverage, true);
    // Every recorded launch quarantined: no false zero (coverage, targets, follower lag).
    r.s.db.run("INSERT INTO p9_quarantine (portal, idx, token, cause, replaced_by, block, block_hash, record, detail, quarantined_at) VALUES (?, 0, ?, 'moved', NULL, 101, ?, '{}', '{}', 1)", PORTAL, L(1).token.toLowerCase(), '0x' + '00'.repeat(32));
    setRuntime(r.s, 'p9:head', 101);
    const all = p9Snapshot(r.s, r.m);
    assert.deepEqual([all.completeCoverage, all.targetsKnown, all.followerLag, all.escrowRawByQuote], [false, false, null, null]);
    assert.equal(r.s.db.run("DELETE FROM p9_quarantine WHERE token=? AND cause='moved' AND block=101 AND record='{}'", L(1).token.toLowerCase()).changes, 1);
    // Every launch removed: re-anchoring quarantines all of them instead of failing for lack of progress.
    r.chain.fork = 3;
    r.chain.registry = [];
    await r.m.discover(102n);
    assert.equal(r.store.recordedCount(PORTAL), 0);
    assert.equal(r.store.cursor(PORTAL), 0n);
    assert.equal(firing(r.s, 'registry-quarantine:p9:').length, 3);
    r.s.close();
});

test('H22c review 2: a crank receipt orphaned by a reorg is alerted and skipped; it never stops P9 discovery', async () => {
    const { Journal } = await import('../src/core/journal/index.ts');
    const { p9Action } = await import('../src/modules/p9/receipts.ts');
    const { reconcileP9Receipts } = await import('../src/modules/p9/operations.ts');
    const r = rig();
    r.chain.registry = [L(1), L(2)];
    await r.m.discover(100n);
    const journal = new Journal(r.s, 5042, () => 1);
    const id = journal.insert({ ...p9Action('crankBuy', a(3), [L(1).token], 'buy', { token: L(1).token }), wallet: W, nonce: 0, hash: ('0x' + 'ef'.repeat(32)) as Hex, raw: '0x01', actionId: 'orphan', gas: 100000n, gasPrice: 1n });
    journal.markIncluded(id, 99, 1, 'proved', { proved: ['buy'], unproved: [] });
    r.reader.rpc.request = async <T>() => null as T; // the receipt left the canonical chain
    assert.equal(await reconcileP9Receipts(r.s, r.m), 0);
    assert.equal(firing(r.s, `p9-receipt:${id}`).length, 1);
    r.chain.fork = 2;
    r.chain.registry = [L(1), L(3)];
    await r.m.discover(101n);
    assert.equal(isP9Quarantined(r.s.db, L(2).token), true, 'discovery and quarantine still ran');
    r.s.close();
});

/** Q1 (M's ruling, 2026-10-06d): the same token at the same index with a changed record clears by
 * token, but only with --ack-record-change; without it the request is refused and both records are printed. */
const reRecord = (l: Launch, positionId: bigint): Launch => ({ ...l, positionId });

test('Q1: a same-token record change is refused without --ack-record-change (old and new records shown) and applied with it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gk-q1-'));
    try {
        const file = join(dir, 'keeper.sqlite'), r = rig(file), env = { KEEPER_DB_PATH: file };
        const cli = (...args: string[]) => registryQuarantine(['--module', 'p9', ...args], env);
        r.chain.registry = [L(1), L(2), L(3)];
        await r.m.discover(100n);
        r.chain.fork = 2;
        const changed = reRecord(L(2), 77n);
        r.chain.registry = [L(1), changed, L(3)];
        await r.m.discover(101n);
        const [q] = quarantines(r.s, 'p9', L(2).token);
        assert.deepEqual([q!.cause, q!.replaced_by, q!.idx], ['replaced', L(2).token.toLowerCase(), 1], 'H22c quarantines it as replaced by itself');

        // Without the flag: refused at filing, and the error carries both records.
        let err: unknown;
        try { cli('--token', L(2).token, '--operator', 'ops', '--reason', 'positionId changed in the reorg'); } catch (e) { err = e; }
        assert.match(String(err), /record changed; a clear needs --ack-record-change/);
        const d = (err as { detail: { oldRecord: { positionId: string }; newRecord: { positionId: string }; oldRecordHash: string; newRecordHash: string } }).detail;
        assert.deepEqual([d.oldRecord.positionId, d.newRecord.positionId], ['2', '77']);
        assert.deepEqual([d.oldRecordHash, d.newRecordHash], [p9RecordHash(L(2)), p9RecordHash(changed)]);
        assert.equal(clearRequests(r.s, 'p9', L(2).token).length, 0, 'nothing filed');
        // Bulk never acknowledges: a --token list is refused whole, --all skips it and reports both records.
        assert.throws(() => cli('--token', L(2).token, '--token', L(1).token, '--operator', 'ops', '--reason', 'bulk attempt here'), /--ack-record-change/);
        assert.throws(() => cli('--all', '--ack-record-change', '--operator', 'ops', '--reason', 'bulk attempt here'), /exactly one launch/);
        const all = cli('--all', '--operator', 'ops', '--reason', 'bulk attempt here') as { filed: unknown[]; skipped: { token: string; newRecord: { positionId: string } }[] };
        assert.deepEqual([all.filed.length, all.skipped[0]!.token, all.skipped[0]!.newRecord.positionId], [0, L(2).token.toLowerCase(), '77']);
        // The flag is not a reflex: refused on a launch whose record did not change in place, at another index, and for P6/P7.
        assert.throws(() => cli('--token', L(2).token, '--index', '2', '--ack-record-change', '--operator', 'ops', '--reason', 'wrong index here'), /quarantined index 1 only/);
        assert.throws(() => registryQuarantine(['--token', L(2).token, '--ack-record-change', '--operator', 'ops', '--reason', 'wrong module'], env), /not quarantined|Portal 9 only/);

        // With the flag: filed, bound to the new record's hash, and applied by the next pass.
        const filed = cli('--token', L(2).token, '--ack-record-change', '--operator', 'ops', '--reason', 'positionId 2 -> 77 verified on two endpoints') as { idx: number; ackRecordHash: string };
        assert.deepEqual([filed.idx, filed.ackRecordHash], [1, p9RecordHash(changed)]);
        await r.m.applyQuarantineClears(101n);
        const [row] = clearRequests(r.s, 'p9', L(2).token);
        assert.equal(row!.state, 'applied');
        assert.deepEqual(JSON.parse(row!.detail!).recordChangeAcknowledged, { oldRecordHash: p9RecordHash(L(2)), newRecordHash: p9RecordHash(changed) });
        assert.equal(isP9Quarantined(r.s.db, L(2).token), false);
        assert.equal(firing(r.s, quarantineAlertKey('p9', L(2).token)).length, 0);
        assert.deepEqual(r.store.launches().map(l => [l.token, l.positionId]), [[L(1).token.toLowerCase(), 1n], [L(2).token.toLowerCase(), 77n], [L(3).token.toLowerCase(), 3n]]);
        r.s.close();
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('Q1: an unacknowledged request is refused by the crank with both records; an acknowledgment is bound to the exact new record', async () => {
    const r = rig();
    r.chain.registry = [L(1), L(2)];
    await r.m.discover(100n);
    r.chain.fork = 2;
    r.chain.registry = [L(1), reRecord(L(2), 77n)];
    await r.m.discover(101n);
    // A request without the acknowledgment (filed before migration 016, or by hand) reaches the crank: refused, both records recorded.
    r.s.db.run("INSERT INTO registry_quarantine_clears (module, token, portal, idx, reason, operator, requested_at) VALUES ('p9', ?, ?, 1, 'legacy request', 'ops', 1)", L(2).token.toLowerCase(), PORTAL);
    await r.m.applyQuarantineClears(101n);
    let rows = clearRequests(r.s, 'p9', L(2).token);
    const d = JSON.parse(rows[0]!.detail!);
    assert.equal(rows[0]!.state, 'refused');
    assert.match(d.why, /record changed; file a new request with --ack-record-change/);
    assert.deepEqual([d.oldRecord.positionId, d.newRecord.positionId], ['2', '77']);
    assert.equal(isP9Quarantined(r.s.db, L(2).token), true);
    // Acknowledged for positionId 77, but the chain changes the record again before the next pass: refused.
    requestQuarantineClear(r.s, { module: 'p9', token: L(2).token, operator: 'ops', reason: 'acked 77', ackRecordChange: true });
    r.chain.fork = 3;
    r.chain.registry = [L(1), reRecord(L(2), 78n)];
    await r.m.discover(102n);
    await r.m.applyQuarantineClears(102n);
    rows = clearRequests(r.s, 'p9', L(2).token);
    assert.equal(rows[1]!.state, 'refused');
    assert.match(JSON.parse(rows[1]!.detail!).why, /not the one acknowledged/);
    assert.equal(JSON.parse(rows[1]!.detail!).acknowledgedRecordHash, p9RecordHash(reRecord(L(2), 77n)));
    assert.equal(isP9Quarantined(r.s.db, L(2).token), true);
    // The migration's CHECK refuses an acknowledgment on a P6/P7 request.
    assert.throws(() => r.s.db.run("INSERT INTO registry_quarantine_clears (module, token, portal, idx, reason, operator, requested_at, ack_record_hash) VALUES ('p6p7', ?, ?, 1, 'bad request', 'ops', 1, ?)",
        L(3).token.toLowerCase(), PORTAL, p9RecordHash(L(3))));
    r.s.close();
});
