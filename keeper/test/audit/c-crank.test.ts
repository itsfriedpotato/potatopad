/**
 * Keeper audit step 2, surface (c): crank planning and throughput. Failing repros for every H and M
 * finding in docs/audit-step2/round1/c-crank.md. Skipped by default; `AUDIT_RUN=1` runs them, and each one
 * FAILS on the code at 4da52026. Step 3 un-skips each test with its fix.
 * Synthetic mechanisms only (in-memory store, fake RPC); nothing leaves the process, nothing signs.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, encodeEventTopics } from 'viem';
import type { Address, Hex } from 'viem';
import { Store } from '../../src/core/store/index.ts';
import { HeadFollower } from '../../src/core/follower/index.ts';
import type { Dirty, FollowModule } from '../../src/core/follower/index.ts';
import type { Log as PoolLog, LogFilter } from '../../src/core/rpc/pool.ts';
import { P9Store } from '../../src/modules/p9/persistence.ts';
import { P9Reader } from '../../src/modules/p9/read.ts';
import type { Launch } from '../../src/modules/p9/read.ts';
import { P9Planner } from '../../src/modules/p9/planner.ts';
import { P9Module } from '../../src/modules/p9/module.ts';
import { createP9Runtime } from '../../src/modules/p9/runtime.ts';
import { p9Action } from '../../src/modules/p9/receipts.ts';
import type { Action as SendAction } from '../../src/core/sender/index.ts';
import { event } from '../../src/modules/p9/abi.ts';

const RUN = process.env.AUDIT_RUN === '1';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const h = (n: number) => ('0x' + n.toString(16).padStart(64, '0')) as Hex;
const PORTAL = a(9), W = a(99);
const L = (n: number): Launch => ({ token: a(0x100 + n), hook: a(0x200 + n), escrow: a(0x300 + n), locker: a(0x400 + n), quote: a(6),
    poolId: h(n), positionId: BigInt(n), tickStart: -1, tickBond: 1, tokenIsToken0: true });
const addresses = { executor: a(3), router: a(10), creatorRegistry: a(11), desk: a(12), lineControl: a(13), quoteRegistry: a(14) };

/** Same simulated Portal 9 as test/h22c-p9-quarantine.test.ts, plus a per-(name, token) read hook and a call counter. */
function rig(n: number, hook: (name: string, args: readonly unknown[], to: Address) => unknown = () => undefined) {
    const registry = Array.from({ length: n }, (_, i) => L(i + 1));
    const calls = new Map<string, number>();
    const s = Store.open(':memory:'), store = new P9Store(s);
    // eth_call: an ABI-encoded zero (external balanceOf reads); anything else (eth_getBalance): zero.
    const reader = new P9Reader({ async request<T>(method: string) { return (method === 'eth_call' ? '0x' + '00'.repeat(32) : '0x0') as T; } }, PORTAL);
    reader.call = async <T>(...[contract, to, name, args]: Parameters<P9Reader['call']>): Promise<T> => {
        calls.set(name, (calls.get(name) ?? 0) + 1);
        const hooked = hook(name, args, to);
        if (hooked !== undefined) return hooked as T;
        if (name === 'launchCount') return BigInt(registry.length) as T;
        if (contract === 'TakeoverDesk' && name === 'pendingOf') return [] as T;
        if (name === 'legOwed') return [a(20), 10000, 10n] as T;
        if (name === 'epochInfo') return [0, 10n, [a(20)], [10000]] as T;
        return ({ creatorOfRecord: a(22), payeesOf: [a(20)], currentEpoch: 2n, isExcluded: false, pendingOf: 10n,
            // A launch with nothing else owed: zero budgets, no desk applications, a plain (kind 0) quote.
            launchState: [0n, 0, 0, 0], bucketState: [0, 0, 0, 0n, 0n], bucketLevelsNow: [0n, 0n, 0n, 0n], laneBudget: 0n, minCrankRaw: 1n,
            owedTreasury: 0n, poolForfeitOwed: 0n, dividendSurplusOwed: 0n, poolManager: a(15), allocated: 0n, kind: 0, pending: 0n,
            routerFeesOwed: 0n } as Record<string, unknown>)[name] as T;
    };
    reader.discover = async (block, start = 0n, limit = 100) => {
        const end = Math.min(registry.length, Number(start) + limit);
        return { status: 'configured' as const, total: BigInt(registry.length), next: BigInt(end), launches: registry.slice(Number(start), end), block };
    };
    const planner = new P9Planner(reader, store, addresses, [W], { floorRaw: { [a(6)]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 },
        { async simulate() { return { status: '0x1', blockNumber: '0xb', logs: [] }; } });
    const m = new P9Module(planner);
    m.header = async (b: bigint) => ({ hash: ('0x' + '1'.padStart(32, '0') + b.toString(16).padStart(32, '0')) as Hex, timestamp: '0x64' });
    return { registry, calls, s, m };
}

// ─── C-1 (H): one launch's R-CR-7 read stalls P9 planning for every launch ────────────────────
test('AUDIT C-1: a keeper wallet named as payee of ONE launch does not stop plan() for any other launch', { skip: RUN ? false : 'AUDIT C-1: repro, un-skip in step 3' }, async () => {
    const victim = L(3).token.toLowerCase();
    const r = rig(3, (name, args) => name === 'payeesOf' && String(args[0]).toLowerCase() === victim ? [W] : undefined);
    await r.m.discover(100n);
    // The poisoned launch itself must still be refused (R-CR-7 holds for it) ...
    await assert.rejects(r.m.plan(L(3), W, 101n), /R-CR-7/);
    // ... but launches 1 and 2 have nothing to do with it. Today: rejects with "R-CR-7 keeper is creator/payee: <L3>".
    for (const l of [L(1), L(2)]) assert.equal((await r.m.plan(l, W, 101n)).block, 101n);
    r.s.close();
});

test('AUDIT C-1: a reverting creatorOfRecord read for ONE launch does not stop plan() for any other launch', { skip: RUN ? false : 'AUDIT C-1: repro, un-skip in step 3' }, async () => {
    const victim = L(2).token.toLowerCase();
    const r = rig(3, (name, args) => {
        if (name === 'creatorOfRecord' && String(args[0]).toLowerCase() === victim) throw Error('execution reverted');
        return undefined;
    });
    await r.m.discover(100n);
    // Today: rejects with "execution reverted" for L1 and L3 too: one unreadable launch = global P9 stall.
    for (const l of [L(1), L(3)]) assert.equal((await r.m.plan(l, W, 101n)).block, 101n);
    r.s.close();
});

// Round 2: after a Safe recoverLeg, a CLOSED epoch still names the keeper (escrow legOwed reads the epoch snapshot), so
// creators() throws 'R-CR-7 keeper is historical payee' BEFORE plan() persists the epoch cursor: that launch throws on
// every plan forever (and, via crank.ts:196, fails the whole pass). A closed-epoch claim is never activity (R-ESC-5
// v2.11), so the safe behaviour is to skip that leg, advance the cursor, and still plan the launch's other work.
test('AUDIT C-1: a keeper named as HISTORICAL payee on one epoch leg does not wedge that launch (cursor advances, leg skipped)', { skip: RUN ? false : 'AUDIT C-1: repro, un-skip in step 3' }, async () => {
    const victim = L(2).escrow.toLowerCase();
    const r = rig(2, (name, args, to) => {
        if (to.toLowerCase() !== victim) return undefined;
        if (name === 'currentEpoch') return 1n;
        if (name === 'epochInfo') return [0, 10n, [args[0] === 0n ? W : a(20)], [10000]];
        if (name === 'legOwed') return [args[0] === 0n ? W : a(20), 10000, 10n];
        return undefined;
    });
    await r.m.discover(100n);
    // Today: rejects with 'R-CR-7 keeper is historical payee', and p9_epoch_cursors never moves past epoch 0.
    const plan = await r.m.plan(L(2), W, 101n);
    assert.ok(!plan.actions.some(x => x.kind === 'claimCreatorLeg' && (x.targets[0] ?? '').includes(':creator:0:')), 'no claim for the keeper-payee leg');
    r.s.close();
});

// ─── C-3 (M, report M4): plan() reads every launch's creator and payees ───────────────────────
test('AUDIT C-3: plan() issues O(1) creatorOfRecord/payeesOf reads per pass, independent of launch count', { skip: RUN ? false : 'AUDIT C-3: repro, un-skip in step 3' }, async () => {
    for (const n of [5, 50]) {
        const r = rig(n);
        await r.m.discover(100n);
        r.calls.clear();
        await r.m.plan(L(1), W, 101n);
        const registryReads = (r.calls.get('creatorOfRecord') ?? 0) + (r.calls.get('payeesOf') ?? 0);
        // Today: 2n (10 at n=5, 100 at n=50), each launch awaited in turn (n serial round trips).
        assert.ok(registryReads <= 2, `n=${n}: ${registryReads} CreatorRegistry reads in one plan() (want <= 2)`);
        r.s.close();
    }
});

// ─── C-2 (H): dirty-queue ordering starves launches ───────────────────────────────────────────
const TOPIC = h(0xfee);
function followerRig() {
    const s = Store.open(':memory:');
    let logs: PoolLog[] = [];
    const rpc = {
        async request<T>(_m: string, params: unknown[] = []): Promise<T> { return { hash: h(Number(BigInt(params[0] as string))) } as T; },
        async getLogs(f: LogFilter) { return logs.filter(l => Number(BigInt(l.blockNumber)) >= f.fromBlock && Number(BigInt(l.blockNumber)) <= f.toBlock); },
    };
    const module: FollowModule = { name: 'p9', gap() {}, watches: () => [{ topics: [TOPIC] }], tokens: (l) => [l.address] };
    const trade = (token: Address, block: number): PoolLog => ({ address: token, topics: [TOPIC], data: '0x', blockNumber: '0x' + block.toString(16),
        blockHash: h(block), transactionHash: h(block), transactionIndex: '0x0', logIndex: '0x0', removed: false });
    return { s, follower: new HeadFollower(s, rpc, module), set logs(x: PoolLog[]) { logs = x; }, trade };
}

test('AUDIT C-2: two launches that trade every block are both planned (no key-order tie starvation)', { skip: RUN ? false : 'AUDIT C-2: repro, un-skip in step 3' }, async () => {
    const f = followerRig(), A = a(0x10), B = a(0x20), taken: string[] = [];
    for (let block = 1; block <= 10; block++) {
        const now = block * 1000;
        f.logs = [f.trade(A, block), f.trade(B, block)];
        await f.follower.tick(block, 100, now);
        const d = f.follower.take(now);           // crank.ts:183
        assert.ok(d);
        taken.push(d.token);
        f.follower.ack(d);                         // crank.ts:199-200: a healthy plan acks
    }
    // Today: A ten times, B never (same `at`, ORDER BY at,key). B is the busier-or-equal launch and is never cranked.
    assert.ok(taken.includes(B.toLowerCase()), `B never taken in 10 passes: ${taken.join(',')}`);
    f.s.close();
});

test('AUDIT C-2: refused/throwing dirty launches do not starve a healthy dirty launch (15 s passes, 2 poisoned)', { skip: RUN ? false : 'AUDIT C-2: repro, un-skip in step 3' }, async () => {
    const f = followerRig(), P1 = a(0x31), P2 = a(0x32), H = a(0x40), poisoned = new Set([P1, P2].map(x => x.toLowerCase()));
    f.logs = [f.trade(P1, 1), f.trade(P2, 1)];
    await f.follower.tick(1, 100, 0);
    f.logs = [f.trade(H, 2)];
    await f.follower.tick(2, 100, 1000);
    let healthyAt: number | undefined;
    for (let pass = 1; pass <= 8 && healthyAt === undefined; pass++) {
        const now = 1000 + pass * 15_000;          // report M2: a 50-launch pass at 150 ms is ~15.6 s
        const d: Dirty | undefined = f.follower.take(now);
        if (!d) continue;
        if (poisoned.has(d.token)) f.follower.defer(d, now + 30_000);   // crank.ts:201-202: plan.refused.length > 0
        else { healthyAt = pass; f.follower.ack(d); }
    }
    // Today: P1, P2, P1, P2, ... forever; H (dirty since t=1 s) is never planned and the round robin never runs.
    assert.ok(healthyAt !== undefined && healthyAt <= 3, `healthy dirty launch planned at pass ${healthyAt ?? 'never'} (want <= 3)`);
    f.s.close();
});

// ─── C-4 (M, report M2): one send per pass, dirty acked before its work is sent ───────────────
/** Seam step 3 must extract from crank.ts:207-219 (path and name are the proposal; adapt both if step 3 differs):
 *   dispatchP9Plan({ actions, lanes, isPending, skip? }) -> Promise<{ submitted: { wallet, target }[], unsent: string[] }>
 * lanes: idle, eligible lanes ({ wallet, submit(action) }); isPending(target): a journal row is pending for it.
 * The caller acks the dirty mark only when `unsent` is empty. */
async function seam(): Promise<{ dispatchP9Plan: (input: {
    actions: readonly SendAction[]; lanes: readonly { wallet: string; submit(a: SendAction): Promise<{ status: string; reason?: string }> }[];
    isPending(target: string): boolean; skip?(a: SendAction): boolean;
}) => Promise<{ submitted: { wallet: string; target: string }[]; unsent: string[] }> }> {
    const path = '../../src/modules/p9/dispatch.ts';
    try { return await import(path); }
    catch (error) { assert.fail(`no extracted P9 dispatch seam (${path}): crank.ts sends at most one action per pass (${String(error).slice(0, 80)})`); }
}
const crank = (n: number) => p9Action('crankBuy', addresses.executor, [L(n).token], `${L(n).token}:crankBuy`, { token: L(n).token });
function fakeLane(wallet: string, log: string[], delayMs = 5) {
    let busy = false;
    return { wallet, async submit(x: SendAction) {
        if (busy) return { status: 'refused', reason: 'busy' };
        busy = true;
        await new Promise(r => setTimeout(r, delayMs));
        log.push(`${wallet}:${x.targets[0]}`);
        return { status: 'submitted' };
    } };
}

test('AUDIT C-4: a pass with 3 idle lanes and 3 ready actions on 3 launches submits 3, one per lane', { skip: RUN ? false : 'AUDIT C-4: repro, un-skip in step 3' }, async () => {
    const { dispatchP9Plan } = await seam();
    const sent: string[] = [];
    const out = await dispatchP9Plan({ actions: [crank(1), crank(2), crank(3)], lanes: ['l1', 'l2', 'l3'].map(w => fakeLane(w, sent)), isPending: () => false });
    assert.equal(sent.length, 3);
    assert.equal(new Set(out.submitted.map(s => s.wallet)).size, 3);
    assert.deepEqual(out.unsent, []);
});

test('AUDIT C-4: multi-lane dispatch never sends one target twice and reports unsent work so the dirty mark is kept', { skip: RUN ? false : 'AUDIT C-4: repro, un-skip in step 3' }, async () => {
    const { dispatchP9Plan } = await seam();
    const sent: string[] = [];
    const dup = crank(1), pendingElsewhere = crank(2);
    const out = await dispatchP9Plan({ actions: [dup, { ...dup }, pendingElsewhere, crank(3), crank(4)], lanes: ['l1', 'l2'].map(w => fakeLane(w, sent)),
        isPending: t => t === pendingElsewhere.targets[0] });
    const targets = sent.map(x => x.split(':').slice(1).join(':'));
    assert.equal(new Set(targets).size, targets.length, `a target was sent twice: ${sent.join(' ')}`);
    assert.ok(!targets.includes(pendingElsewhere.targets[0]!), 'a target pending in another journal row was re-sent');
    assert.equal(sent.length, 2);
    // crank(3)/crank(4) could not be sent this pass (2 lanes): the caller must NOT ack the launch's dirty mark (crank.ts:198-200 does).
    assert.ok(out.unsent.length >= 1);
});

// ─── C-5 (M): preflight simulates at a lagging endpoint's head, below a block the keeper already read ──
test('AUDIT C-5: final-gas preflight never simulates below the highest block the P9 reader already used', { skip: RUN ? false : 'AUDIT C-5 (L after round 2): repro, un-skip in step 3' }, async () => {
    const s = Store.open(':memory:'), EX = addresses.executor, TOKEN = L(1).token;
    const parents: bigint[] = [];
    const rpc = { async request<T>(method: string, params: unknown[] = []): Promise<T> {
        if (method === 'eth_call') return '0x' as T;
        if (method === 'eth_blockNumber') return '0x62' as T;                 // a lagging endpoint: head 98
        if (method === 'eth_simulateV1') {
            const parent = BigInt(params[1] as string);
            parents.push(parent);
            const e = event('LaneExecutor', 'Cranked'), args = { token: TOKEN, group: 0, refTick: 0, anchorTickUp: 0, bucketCharge: 1n, bucketLevel: 2n };
            const logs = [{ address: EX, topics: encodeEventTopics({ abi: [e], eventName: 'Cranked', args }) as Hex[],
                data: encodeAbiParameters(e.inputs.filter(i => !i.indexed), e.inputs.filter(i => !i.indexed).map(i => (args as Record<string, unknown>)[i.name!])) }];
            return [{ number: '0x' + (parent + 1n).toString(16), calls: [{ status: '0x1', logs }] }] as T;   // at 98 the work is still owed
        }
        throw Error(`unexpected ${method}`);
    } };
    const runtime = createP9Runtime({ rpc, store: s, params: { portal: PORTAL, ...addresses, deploymentBlock: '10', floorRaw: { [a(6)]: '1' } }, wallets: [W], maxGas: 3_000_000n });
    // The planner already read state at block 100 (where, say, the crank was already included) through the runtime's reader.
    await runtime.reader.rpc.request('eth_call', [{ to: EX, data: '0x' }, '0x64']);
    const action = p9Action('crankBuy', EX, [TOKEN], `${TOKEN}:crankBuy`, { token: TOKEN });
    let refused = false;
    try { await runtime.verifier.preflight!(action, W, 3_000_000n); } catch { refused = true; }
    // Today: simulates at parent 98, proves the already-done work, and lets the lane sign a duplicate.
    assert.ok(refused || parents.every(p => p >= 100n), `preflight simulated at ${parents.join(',')} below observed block 100 and did not refuse`);
    s.close();
});
