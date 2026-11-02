/**
 * Run B18 (2026-11-02): the keeper's side of the v4 quote add-on (contracts `da459cd1`, runs D2, D2b, D3). Synthetic
 * fixtures only: no RPC, no network. The fork proof is `scripts/rehearse-p9.ts --addon` (HANDOFF "Run B18").
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeFunctionData, encodeAbiParameters, encodeErrorResult, encodeEventTopics, toHex, zeroAddress } from 'viem';
import type { Abi, AbiEvent, Address, Hex } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { GasPlanner } from '../src/core/gas/index.ts';
import { SendControl } from '../src/core/supervisor/send-control.ts';
import { ExecutionRevert } from '../src/core/rpc/errors.ts';
import { createP9Runtime } from '../src/modules/p9/runtime.ts';
import { P9Store } from '../src/modules/p9/persistence.ts';
import { P9Reader } from '../src/modules/p9/read.ts';
import { P9Planner } from '../src/modules/p9/planner.ts';
import { ADDON_MAX_DEV_TICKS, AddonDuty, POKE_SKIP, addonAbis, addonPokeTarget, addonRevert, addonSkipRuns, createAddonVerifier, parseAddonConfig, pokeAction, pokeVerifier, verifyPoke } from '../src/modules/p9/addon.ts';
import type { AddonConfig, RecorderFeed, RecorderObservation } from '../src/modules/p9/addon.ts';
import { SimChain, SimEndpoint, simNet, SIM_CHAIN_ID } from './fakes/chain.ts';
import { Rig } from './fakes/rig.ts';
import { FakeClock } from './fakes/arc.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const ZERO32 = ('0x' + '00'.repeat(32)) as Hex, ID = ('0x' + '0e'.repeat(32)) as Hex;
const RECORDER = a(0x7ec), MANAGER = a(0x71a), KEEPER = a(0xc01), WETH = a(0x42), ARGUS = a(0x43);
const SAMPLED = addonAbis.ArgusV6V4PriceRecorder.find(e => e.type === 'event' && e.name === 'Sampled') as AbiEvent;
const sampled = (recorder: Address, asset: Address) => ({ address: recorder, topics: encodeEventTopics({ abi: [SAMPLED], eventName: 'Sampled', args: { asset } }) as string[],
    data: encodeAbiParameters(SAMPLED.inputs.filter(i => !i.indexed), [-199106, 1000n, 7]) });
const feedOf = (over: Partial<RecorderFeed> = {}): RecorderFeed => ({ poolId: ID, minSpacing: 30, maxAge: 150, minSamples: 10, index: 3, card: 4, lastTick: 0, nativeCounter: false, minLiquidity: 1000n, bandLo: 0n, bandHi: 0n, ...over });
const slot0Word = (tick: number) => toHex((BigInt.asUintN(24, BigInt(tick)) << 160n) | 1234n, { size: 32 });

/** A planner over a synthetic recorder: the reads the duty makes, by name, counted. */
function chain(config: Partial<AddonConfig> = {}) {
    const store = Store.open(':memory:'), ps = new P9Store(store), logs: { calls: { address: string; topics: unknown; fromBlock: string; toBlock: string }[]; rows: { topics: Hex[]; blockNumber: Hex }[] } = { calls: [], rows: [] };
    const reader = new P9Reader({ async request<T>(method: string, params: unknown[] = []): Promise<T> {
        if (method !== 'eth_getLogs') throw Error(`unexpected ${method}`);
        const f = params[0] as { address: string; topics: unknown; fromBlock: string; toBlock: string };
        logs.calls.push(f);
        return logs.rows.filter(l => BigInt(l.blockNumber) >= BigInt(f.fromBlock) && BigInt(l.blockNumber) <= BigInt(f.toBlock)) as T;
    } });
    const planner = new P9Planner(reader, ps, { executor: a(10), router: a(11), creatorRegistry: a(12), desk: a(13), lineControl: a(14), quoteRegistry: a(15) }, [KEEPER], { floorRaw: { [WETH]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 }, { async simulate() { throw Error('no simulation in the duty'); } });
    const feeds: Record<string, RecorderFeed> = { [WETH]: feedOf() }, obs: Record<string, Partial<RecorderObservation>> = { [WETH]: { ts: 1000, n: 4 } };
    const reads: string[] = []; const s = { isKeeper: true, tick: -199106 };
    planner.external = (async <T>(...[to, _sig, name, args]: Parameters<P9Planner['external']>) => {
        reads.push(name);
        if (name === 'isKeeper') { assert.equal(args[0], KEEPER); return s.isKeeper as T; }
        if (name === 'feed') return (feeds[String(args[0])] ?? feedOf({ poolId: ZERO32 })) as T;
        if (name === 'observation') return ({ tickCum: 0n, liq: 1000n, secPerLiqCum: 0n, ...obs[String(args[0])] }) as T;
        if (name === 'poolManager') return MANAGER as T;
        if (name === 'extsload') { assert.equal(to, MANAGER); return slot0Word(s.tick) as T; }
        throw Error(`unexpected read ${name}`);
    }) as P9Planner['external'];
    const cfg: AddonConfig = { recorder: RECORDER, keeper: KEEPER, feeds: [WETH], fromBlock: null, maxDevTicks: ADDON_MAX_DEV_TICKS, pokeSkipRunAlert: 3, ...config };
    const duty = new AddonDuty(planner, cfg, store);
    const sent: { to: string; data: Hex; target: string }[] = [];
    const lane = (answer: () => { status: string; reason?: string; detail?: string } = () => ({ status: 'submitted' })) => ({ wallet: KEEPER, submit: async (x: { to: string; data: Hex; targets: readonly string[] }) => {
        const r = answer(); if (r.status === 'submitted') sent.push({ to: x.to, data: x.data, target: x.targets[0]! }); return r; } });
    const alert = (key: string) => store.db.get<{ state: string; severity: string; payload: string }>('SELECT state,severity,payload FROM alerts WHERE key=?', key);
    return { store, planner, duty, feeds, obs, reads, s, lane, sent, logs, alert, cfg };
}

test('B18 item 1: the addon block: defaults, and each refusal names its key', () => {
    assert.equal(parseAddonConfig(undefined), undefined, 'absent is off');
    assert.deepEqual(parseAddonConfig({ recorder: RECORDER, keeper: KEEPER, feeds: [WETH] }),
        { recorder: RECORDER, keeper: KEEPER, feeds: [WETH], fromBlock: null, maxDevTicks: ADDON_MAX_DEV_TICKS, pokeSkipRunAlert: 10 });
    assert.equal(parseAddonConfig({ recorder: RECORDER, keeper: KEEPER, feeds: 'all', fromBlock: '100' })!.fromBlock, 100n);
    const base = { recorder: RECORDER, keeper: KEEPER, feeds: [WETH] };
    for (const [bad, why] of [[{ ...base, recorder: zeroAddress }, /addon\.recorder/], [{ ...base, keeper: 'x' }, /addon\.keeper/], [{ ...base, feeds: [] }, /addon\.feeds/], [{ ...base, feeds: [WETH, WETH] }, /twice/],
        [{ ...base, feeds: 'all' }, /addon\.fromBlock/], [{ ...base, maxDevTicks: -1 }, /maxDevTicks/], [{ ...base, maxDevTicks: 5001 }, /maxDevTicks/], [{ ...base, pokeSkipRunAlert: 1 }, /pokeSkipRunAlert/], [{ ...base, surprise: 1 }, /unknown P9 addon key: surprise/]] as const)
        assert.throws(() => parseAddonConfig(bad), why);
    const params = { portal: a(1), executor: a(2), router: a(3), creatorRegistry: a(4), desk: a(5), lineControl: a(6), quoteRegistry: a(7), deploymentBlock: '0', floorRaw: { [WETH]: '1' } };
    const store = Store.open(':memory:');
    const runtime = (addon: unknown, wallets = [KEEPER]) => createP9Runtime({ rpc: { async request<T>(): Promise<T> { throw Error('offline'); } }, store, params: { ...params, addon }, wallets, maxGas: 3_000_000n });
    assert.throws(() => runtime(base, [a(0xc02)]), /addon\.keeper is not one of the keeper wallets/);
    assert.equal(runtime(base).addon!.recorder, RECORDER);
    assert.equal(runtime(undefined).addonDuty, undefined);
    store.close();
});

test('B18 item 1: a poke goes out once per minSpacing and never earlier: at the second it falls due, with the tick read at the latest block; one second before, nothing is sent and the pool is not read', async () => {
    const f = chain();
    const early = await f.duty.tick(500n, 1029n, { lane: f.lane() }, 50_000);
    assert.deepEqual([early.due, f.sent.length, f.reads.includes('extsload')], [[], 0, false], 'a second early: no send, no tick read');
    assert.equal(f.duty.waiting(50_500), true, 'and the next read waits for the due time');
    assert.equal(f.duty.waiting(51_000), false);
    const out = await f.duty.tick(502n, 1030n, { lane: f.lane() }, 51_000);
    assert.deepEqual([out.due, out.submitted], [[WETH], [addonPokeTarget(WETH)]]);
    assert.equal(f.sent[0]!.to, RECORDER);
    const call = decodeFunctionData({ abi: addonAbis.ArgusV6V4PriceRecorder, data: f.sent[0]!.data });
    assert.deepEqual([call.functionName, String(call.args![0]).toLowerCase(), call.args![1], call.args![2]], ['pokeChecked', WETH, -199106, ADDON_MAX_DEV_TICKS], 'a negative tick decodes from Slot0');
    assert.equal(f.duty.waiting(51_000), false, 'work in flight: re-read next tick');
    // The sample is stored: not due again until minSpacing later, however often the loop ticks.
    f.obs[WETH] = { ts: 1031, n: 5 };
    f.sent.length = 0;
    for (const [block, ts] of [[504n, 1031n], [506n, 1040n], [560n, 1060n]] as const) {
        const r = await f.duty.tick(block, ts, { lane: f.lane() }, 52_000);
        assert.deepEqual([r.due, f.sent.length], [[], 0], `head ${ts}`);
    }
    await f.duty.tick(562n, 1061n, { lane: f.lane() }, 53_000);
    assert.equal(f.sent.length, 1, 'due again at 1031 + 30');
    assert.equal(JSON.parse(f.store.db.get<{ value: string }>("SELECT value FROM keeper_runtime WHERE key=?", `p9:addon:${WETH}`)!.value).samples, 5);
    f.store.close();
});

test('B18 item 1: minSpacing is the recorder\'s, read each time: a Safe setFeedParams changes the cadence with no restart; the idle read is at most 15 s away', async () => {
    const f = chain();
    f.feeds[WETH] = feedOf({ minSpacing: 120, maxAge: 600 });
    assert.deepEqual((await f.duty.tick(500n, 1100n, { lane: f.lane() }, 1_000)).due, []);
    assert.equal(f.duty.waiting(1_000 + 15_000 - 1), true);
    assert.equal(f.duty.waiting(1_000 + 15_000), false, 'capped at ADDON_IDLE_READ_MS, though the slot is 20 s away');
    f.feeds[WETH] = feedOf({ minSpacing: 30 });
    assert.deepEqual((await f.duty.tick(520n, 1100n, { lane: f.lane() }, 16_000)).due, [WETH]);
    f.store.close();
});

test('B18 item 1: the keeper wallet must be the recorder\'s keeper, and sending must be on: otherwise the duty reads and sends nothing', async () => {
    const f = chain();
    f.s.isKeeper = false;
    let r = await f.duty.tick(500n, 2000n, { lane: f.lane() }, 1_000);
    assert.deepEqual([r.keeperOk, r.due, f.sent.length, f.reads.includes('extsload')], [false, [WETH], 0, false], 'isKeeper false refuses the send');
    assert.equal(f.duty.holdsLane(KEEPER), false);
    f.s.isKeeper = true;
    r = await f.duty.tick(502n, 2001n, {}, 2_000);
    assert.deepEqual([r.keeperOk, r.due, f.sent.length], [true, [WETH], 0], 'no lane (send off): read only');
    assert.equal(f.duty.holdsLane(KEEPER), false);
    f.store.close();
});

test('B18 item 1: send.json modules.addon is its own switch, off by default: a missing key stays closed; it opens with p9.yaml CRANK and send true, whatever modules.p9 says', () => {
    const dir = mkdtempSync(join(tmpdir(), 'b18-')), file = join(dir, 'send.json'), modules = join(dir, 'modules');
    try {
        const yaml = (mode: string, send: boolean) => writeFileSync(join(modules, 'p9.yaml'), `mode: ${mode}\nsend: ${send}\nparams: {}\n`);
        const { mkdirSync } = process.getBuiltinModule('node:fs'); mkdirSync(modules);
        const env = { KEEPER_CHAIN_ID: '5042', KEEPER_DB_PATH: join(dir, 'd.sqlite'), KEEPER_SEND: '1', KEEPER_RPC_URLS: 'https://rpc.mainnet.arc.io', KEEPER_MODULES_DIR: modules, KEEPER_KEYSTORES: join(dir, 'k'), KEEPER_PASSWORD_FILE: join(dir, 'p'), KEEPER_MAX_GAS: '3000000', KEEPER_MAX_GAS_PRICE_WEI: '125000000000', KEEPER_RPC_SEND_URLS: 'https://rpc.mainnet.arc.io' };
        const control = new SendControl(file, env);
        yaml('CRANK', true);
        writeFileSync(file, JSON.stringify({ send: true, modules: { p9: true } }));
        assert.match(control.closedReason('addon')!, /no addon key/, 'a host whose send.json predates the add-on stays closed');
        writeFileSync(file, JSON.stringify({ send: true, modules: { p9: true, addon: false } }));
        assert.match(control.closedReason('addon')!, /modules\.addon is false/);
        writeFileSync(file, JSON.stringify({ send: true, modules: { p9: false, addon: true } }));
        assert.equal(control.closedReason('addon'), null, 'feeding runs with the cranks switched off');
        assert.match(control.closedReason('p9')!, /modules\.p9 is false/);
        assert.equal(control.switchedOff('addon'), false);
        yaml('MONITOR', false);
        assert.match(control.closedReason('addon')!, /duty runs under p9\.yaml/);
        yaml('CRANK', true);
        assert.match(new SendControl(file, { ...env, KEEPER_SEND: '0' }).closedReason('addon')!, /KEEPER_SEND is off/);
        writeFileSync(file, JSON.stringify({ send: false, modules: { addon: true } }));
        assert.match(control.closedReason('addon')!, /send is not true/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('B18 item 1: feeds "all": the recorder has no list, so FeedAdded logs give it: one address, at most 2,000 blocks a request, a bounded backfill resumed at its cursor, and a removed feed is dropped at its read', async () => {
    const f = chain({ feeds: 'all', fromBlock: 100n });
    const feedTopic = (asset: Address) => ('0x' + asset.slice(2).padStart(64, '0')) as Hex;
    f.logs.rows.push({ topics: [ID, feedTopic(WETH)], blockNumber: toHex(150n) }, { topics: [ID, feedTopic(ARGUS)], blockNumber: toHex(19_000n) });
    f.feeds[ARGUS] = feedOf(); f.obs[ARGUS] = { ts: 1500, n: 2 };
    await f.duty.tick(30_000n, 1000n, {}, 1_000);
    assert.equal(f.logs.calls.length, 8, 'eight windows a tick');
    for (const c of f.logs.calls) {
        assert.equal(c.address, RECORDER, 'one address');
        assert.ok(BigInt(c.toBlock) - BigInt(c.fromBlock) < 2_000n, 'at most 2,000 blocks');
    }
    assert.deepEqual(f.duty.assets(), [WETH], 'ARGUS is past the first eight windows');
    f.logs.calls.length = 0;
    await f.duty.tick(30_000n, 1000n, {}, 2_000);
    assert.deepEqual(f.duty.assets(), [WETH, ARGUS], 'the next tick resumes where it stopped');
    await f.duty.tick(30_000n, 1000n, {}, 3_000);
    f.logs.calls.length = 0;
    await f.duty.tick(30_002n, 1000n, {}, 4_000);
    assert.equal(f.logs.calls.length, 0, 'at the head: once a minute');
    await f.duty.tick(30_100n, 1000n, {}, 70_000);
    assert.equal(f.logs.calls.length, 1);
    assert.ok(BigInt(f.logs.calls[0]!.fromBlock) < 30_000n, 'with an overlap at the head');
    f.feeds[ARGUS] = feedOf({ poolId: ZERO32 });
    const r = await f.duty.tick(30_200n, 1000n, {}, 71_000);
    assert.deepEqual(r.feeds.map(x => [x.asset, x.known]), [[WETH, true], [ARGUS, false]], 'poolId 0: not poked');
    f.store.close();
});

test('B18 item 1: a poke the contract refuses before signing is a skipped poke: nothing is sent, the lane is released, it retries next block, and only a run alerts', async () => {
    const f = chain();
    const refuse = () => ({ status: 'refused', reason: 'simulated-revert', detail: 'pokeChecked would store nothing: TickMoved(-199000,-199106,50)' });
    const key = `p9:addon-poke-skip-run:${WETH}`;
    for (const i of [1, 2]) {
        const r = await f.duty.tick(BigInt(500 + i), 2000n, { lane: f.lane(refuse) }, 1_000 * i);
        assert.equal(r.refused.length, 1);
        assert.equal(f.alert(key), undefined, `no alert at ${i}`);
        assert.equal(f.duty.waiting(1_000 * i), false, 'retried at the next tick');
        assert.equal(f.duty.holdsLane(KEEPER), false, 'a refused poke does not keep the lane from other work');
    }
    await f.duty.tick(503n, 2000n, { lane: f.lane(refuse) }, 3_000);
    assert.deepEqual([f.alert(key)?.state, f.alert(key)?.severity], ['firing', 'warn'], 'the third in a row (threshold 3)');
    assert.match(JSON.parse(f.alert(key)!.payload).lastDetail, /TickMoved/);
    assert.match(JSON.parse(f.store.db.get<{ value: string }>('SELECT value FROM keeper_runtime WHERE key=?', `p9:addon:${WETH}`)!.value).lastRefusal, /TickMoved/, '/status says why');
    assert.equal(f.sent.length, 0);
    // A lane that is merely busy is not the poke's fault; nor is a gas ceiling.
    const before = JSON.parse(f.store.db.get<{ value: string }>('SELECT value FROM keeper_runtime WHERE key=?', key)!.value).run;
    await f.duty.tick(504n, 2000n, { lane: f.lane(() => ({ status: 'refused', reason: 'busy' })) }, 4_000);
    await f.duty.tick(505n, 2000n, { lane: f.lane(() => ({ status: 'refused', reason: 'gas-price-ceiling' })) }, 5_000);
    assert.equal(JSON.parse(f.store.db.get<{ value: string }>('SELECT value FROM keeper_runtime WHERE key=?', key)!.value).run, before);
    f.store.close();
});

async function sim() {
    const chain = new SimChain(), ep = new SimEndpoint('https://addon.sim', chain), clock = new FakeClock();
    const rig = await Rig.open({ chainId: SIM_CHAIN_ID, transport: simNet(ep), urls: [{ url: ep.url, canSend: true }], now: clock.now, sleep: clock.sleep });
    const lane = await rig.lane(0, { semanticVerifiers: { addon: { ...pokeVerifier, preflight: async () => {} } }, skipRuns: addonSkipRuns(2) });
    return { chain, rig, lane };
}

test('B18 item 1: through the real lane and journal: a stored sample is proved at estimate × margin, not at the P9 ceiling; an included poke that stored nothing or reverted is a skip toward the run, never silent-noop or reverted', async () => {
    const { chain, rig, lane } = await sim();
    const key = `p9:addon-poke-skip-run:${WETH}`;
    const alert = (k: string) => rig.store.db.get<{ state: string }>('SELECT state FROM alerts WHERE key=?', k);
    const send = async () => {
        const out = await lane.submit(pokeAction(RECORDER, WETH, -199106, 50));
        assert.equal(out.status, 'submitted', JSON.stringify(out));
        if (out.status !== 'submitted') throw Error('submit');
        return out;
    };
    try {
        let s = await send();
        assert.ok(rig.journal.get(s.id)!.gas < 200_000, `signed at ${rig.journal.get(s.id)!.gas}, under the 5,000,000 ceiling`);
        chain.mine(); chain.mined.get(s.hash)!.logs = [sampled(RECORDER, WETH)];
        await lane.tick();
        assert.equal(rig.journal.get(s.id)!.verdict, 'proved');
        // A race: another block's sample won the slot, pokeChecked returned false with no event.
        s = await send(); chain.mine(); chain.mined.get(s.hash)!.logs = [];
        await lane.tick();
        assert.equal(rig.journal.get(s.id)!.verdict, 'no-proof');
        assert.equal(alert(key), undefined);
        assert.equal(alert('silent-noop:addon:pokeChecked'), undefined);
        // The tick moved between the preflight and inclusion: it reverted.
        s = await send(); chain.mine(); chain.mined.get(s.hash)!.status = 0;
        await lane.tick();
        assert.equal(rig.journal.get(s.id)!.verdict, 'reverted');
        assert.equal(alert('reverted:addon:pokeChecked'), undefined);
        assert.equal(alert(key)?.state, 'firing', 'two in a row: the configured run');
        assert.equal(JSON.parse(rig.store.db.get<{ value: string }>('SELECT value FROM keeper_runtime WHERE key=?', key)!.value).lastReason, POKE_SKIP.REVERTED);
        // A proved one ends the run and resolves it.
        s = await send(); chain.mine(); chain.mined.get(s.hash)!.logs = [sampled(RECORDER, WETH)];
        await lane.tick();
        assert.equal(alert(key)?.state, 'resolved');
        assert.equal(rig.store.db.get('SELECT 1 FROM keeper_runtime WHERE key=?', key), undefined);
    } finally { rig.close(); }
});

test('B18 item 1: a lane refuses a poke with no final-gas verifier, and the verifier binds calldata to proof', async () => {
    const { rig } = await sim();
    try {
        const bare = await rig.lane(1, { semanticVerifiers: { addon: pokeVerifier } });
        const r = await bare.submit(pokeAction(RECORDER, WETH, 1, 50));
        assert.deepEqual([r.status, (r as { reason?: string }).reason], ['refused', 'simulated-revert']);
    } finally { rig.close(); }
    const action = pokeAction(RECORDER, WETH, 1, 50);
    pokeVerifier.validate(action, KEEPER);
    assert.throws(() => pokeVerifier.validate({ ...action, value: 1n }, KEEPER), /native value/);
    assert.throws(() => pokeVerifier.validate({ ...action, data: pokeAction(RECORDER, ARGUS, 1, 50).data }, KEEPER), /calldata/);
    assert.throws(() => pokeVerifier.validate({ ...action, to: a(0x999) }, KEEPER), /proof/);
    // A Sampled log of another asset, or from another address, proves nothing.
    const proof = action.proof;
    assert.equal(verifyPoke({ status: '0x1', blockNumber: '0x1', logs: [sampled(RECORDER, ARGUS)] }, proof, 'pokeChecked').verdict, 'no-proof');
    assert.equal(verifyPoke({ status: '0x1', blockNumber: '0x1', logs: [sampled(a(0x999), WETH)] }, proof, 'pokeChecked').verdict, 'no-proof');
    assert.equal(verifyPoke({ status: '0x1', blockNumber: '0x1', logs: [sampled(RECORDER, WETH)] }, proof, 'pokeChecked').verdict, 'proved');
});

test('B18 item 1: the final-gas preflight names the recorder\'s refusal (TickMoved, PoolManagerUnlocked) and refuses a poke inside minSpacing', async () => {
    const tickMoved = encodeErrorResult({ abi: addonAbis.ArgusV6V4PriceRecorder as Abi, errorName: 'TickMoved', args: [-199000, -199106, 50] });
    const unlocked = encodeErrorResult({ abi: addonAbis.ArgusV6V4PriceRecorder as Abi, errorName: 'PoolManagerUnlocked' });
    assert.deepEqual(addonRevert(tickMoved), { name: 'TickMoved', args: [-199000, -199106, 50] });
    let answer: unknown;
    const rpc = { async request<T>(method: string): Promise<T> {
        if (method === 'eth_blockNumber') return '0x64' as T;
        if (method === 'eth_getBlockByNumber') return { timestamp: '0x10' } as T;
        if (method === 'eth_simulateV1') return [{ number: '0x65', calls: [answer] }] as T;
        throw Error(method);
    } };
    const v = createAddonVerifier(rpc), action = pokeAction(RECORDER, WETH, -199106, 50);
    answer = { status: '0x0', error: { code: 3, message: 'execution reverted', data: tickMoved } };
    await assert.rejects(v.preflight!(action, KEEPER, 200_000n), /TickMoved\(-199000,-199106,50\)/);
    answer = { status: '0x0', error: { code: 3, message: 'execution reverted', data: unlocked } };
    await assert.rejects(v.preflight!(action, KEEPER, 200_000n), /PoolManagerUnlocked/);
    answer = { status: '0x1', logs: [] };
    await assert.rejects(v.preflight!(action, KEEPER, 200_000n), /inside minSpacing/);
    answer = { status: '0x1', logs: [sampled(RECORDER, WETH)] };
    await v.preflight!(action, KEEPER, 200_000n);
    assert.ok(new ExecutionRevert('e', 3, 'm', tickMoved).data);
});

test('B18 item 1: KEEPER_MAX_GAS\'s guidance covers a poke: the contract\'s 92,600 as a transaction while the ring fills, at the configured margin, is far under 3,000,000; and the lane\'s gate names the module', () => {
    const planner = new GasPlanner({ async request<T>(): Promise<T> { throw Error('offline'); } } as never, { maxGas: 3_000_000n, maxGasPriceWei: 125_000_000_000n, marginPct: 120, headroomPct: 110, balanceFloorWei: 0n });
    const signed = planner.gasFor(92_600n);
    assert.ok(signed >= 92_600n && signed < 3_000_000n / 20n, String(signed));
    assert.ok(readFileSync(new URL('../deploy/send.json.example', import.meta.url), 'utf8').includes('"addon": false'), 'off in the example');
});

// ---------------------------------------------------------------- item 2: the alerts

import { P9Module } from '../src/modules/p9/module.ts';
import { createP9MonitorRuntime } from '../src/modules/p9/monitor-runtime.ts';
import { QUOTES_STREAM } from '../src/modules/p9/monitor-route.ts';
import { KIND_RECORDED, KIND_SAFE, nearBandEdge, staleLevel } from '../src/modules/p9/monitor-addon.ts';
import type { PricePool } from '../src/modules/p9/monitor.ts';
import { status as apiStatus } from '../src/core/api/status.ts';
import { sqrtAtTick } from '../src/modules/p9/monitor-math.ts';

const USDC = a(0x36), SAFE_FEED = a(0x5fe), REC_READER = a(0x933), SAFE_READER = a(0x934), V3_READER = a(0x931), H = ('0x' + '11'.repeat(32)) as Hex, E18 = 10n ** 18n;
const MON_CONFIG = { identityClaims: a(20), deploymentBlock: '10', identityLargeRaw: { [WETH]: '100' }, routerPendingRaw: { [WETH]: '50' }, maxTxAgeMs: 1000, maxPassAgeMs: 2000, identityPollMs: 10000, identityHeadLookbackBlocks: '10',
    readers: { [V3_READER]: { mode: 'v3' } }, priceFactories: [] as unknown[] };
const revert = (contract: 'ArgusV6V4RecordedTwapReader' | 'ArgusV6SafePriceReader', errorName: string, args: readonly unknown[] = []) => new ExecutionRevert('multicall3', 3, 'execution reverted', encodeErrorResult({ abi: addonAbis[contract] as Abi, errorName, args }));
function monitorRig(addon: Partial<AddonConfig> | null = {}, config: Record<string, unknown> = {}) {
    const store = Store.open(':memory:'), ps = new P9Store(store), reader = new P9Reader({ async request<T>() { return [] as T; } });
    const planner = new P9Planner(reader, ps, { executor: a(10), router: a(11), creatorRegistry: a(12), desk: a(13), lineControl: a(14), quoteRegistry: a(15) }, [KEEPER], { floorRaw: { [WETH]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 }, { async simulate() { throw Error('never'); } });
    const module = new P9Module(planner), s = { now: 100_000, isKeeper: true, tick: -199106, liquidity: 10_000n, sqrt: sqrtAtTick(-199106) };
    module.header = async () => ({ hash: H, timestamp: toHex(BigInt(s.now)) });
    if (addon) module.addon = new AddonDuty(planner, { recorder: RECORDER, keeper: KEEPER, feeds: [WETH], fromBlock: null, maxDevTicks: 50, pokeSkipRunAlert: 10, ...addon }, store);
    const routes: Record<string, PricePool[]> = {}, feeds: Record<string, RecorderFeed> = { [WETH]: feedOf({ bandLo: 1000n * E18, bandHi: 2000n * E18 }) }, obs: Record<string, Partial<RecorderObservation>> = { [WETH]: { ts: s.now - 10, n: 40, liq: 5000n } };
    const reads: Record<string, () => bigint> = {}, prices: Record<string, readonly [bigint, bigint]> = {};
    let priceUsd: readonly [bigint, bigint, boolean] = [1500n * E18, 1n, true], consult: () => readonly unknown[] = () => [-199106, 5000n, 5000n, 1000n * E18, 2000n * E18, false];
    reader.call = (async <T>(...[_c, _to, name, args]: Parameters<P9Reader['call']>) => {
        const x = String(args?.[0] ?? '').toLowerCase();
        return ({ pricePools: [routes[x] ?? [], 0], decimals: 18, priceUsd, isUsd: x === USDC, kind: 0, revoked: false, priceVenues: [false, ZERO32], priceReader: zeroAddress, isCurrentPriceOnly: false } as Record<string, unknown>)[name] as T;
    }) as P9Reader['call'];
    planner.external = (async <T>(...[to, _sig, name, args]: Parameters<P9Planner['external']>) => {
        const x = String(args?.[0] ?? '').toLowerCase();
        if (name === 'isKeeper') return s.isKeeper as T;
        if (name === 'feed') return (feeds[x] ?? feedOf({ poolId: ZERO32 })) as T;
        if (name === 'observation') return ({ tickCum: 0n, liq: 5000n, secPerLiqCum: 0n, n: 1, ts: 0, ...obs[x] }) as T;
        if (name === 'priceOf') return (prices[x] ?? [0n, 0n]) as T;
        if (name === 'poolManager') return MANAGER as T;
        if (name === 'assetOfPool') return WETH as T;
        if (name === 'consult') return consult() as T;
        if (name === 'extsload') return (String(args[0]) === (await import('../src/modules/p9/monitor.ts')).slot0Slot(ID) ? toHex(s.sqrt, { size: 32 }) : toHex(s.liquidity, { size: 32 })) as T;
        if (name === 'read') { const f = reads[to.toLowerCase()]; if (!f) throw Error(`no reader ${to}`); return f() as T; }
        throw Error(`unexpected view ${name} on ${to}`);
    }) as P9Planner['external'];
    const admit = (quote: Address, isUsd = false) => store.db.run('INSERT INTO p9_monitor_evidence(grp,key,block,subject,value) VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING', QUOTES_STREAM, quote, 11, quote, JSON.stringify({ quote, kind: 0, isUsd, decimals: 18, block: '11' }));
    admit(USDC, true);
    const recorded = (quote: Address, over: Partial<PricePool> = {}): PricePool => ({ reader: REC_READER, currentPriceOnly: false, kind: KIND_RECORDED, pool: RECORDER, poolId: ID, quoteIsToken0: false, usdDecimals: 6, twapWindow: 600, minLiquidity: 1000n, ...over, ...(quote ? {} : {}) });
    const safe = (quote: Address): PricePool => ({ reader: SAFE_READER, currentPriceOnly: false, kind: KIND_SAFE, pool: SAFE_FEED, poolId: ('0x' + quote.slice(2).padStart(64, '0')) as Hex, quoteIsToken0: false, usdDecimals: 6, twapWindow: 0, minLiquidity: 1n });
    const alert = (key: string) => store.db.get<{ state: string; severity: string; payload: string }>('SELECT state,severity,payload FROM alerts WHERE key=?', key);
    const firing = (prefix = 'p9:') => store.db.all<{ key: string; severity: string }>("SELECT key,severity FROM alerts WHERE state='firing' AND key LIKE ? ORDER BY key", `${prefix}%`).map(r => `${r.key} ${r.severity}`);
    const runtime = createP9MonitorRuntime(module, { ...MON_CONFIG, readers: { ...MON_CONFIG.readers }, ...config });
    return { store, module, planner, s, routes, feeds, obs, reads, prices, admit, recorded, safe, alert, firing, m: runtime.monitor, runner: runtime.runner,
        setConsult: (f: () => readonly unknown[]) => { consult = f; }, setPriceUsd: (v: readonly [bigint, bigint, boolean]) => { priceUsd = v; } };
}

test('B18 item 2: the rules: stale warn past maxAge / 2 and critical at maxAge; the band edge is 20 % of the width, inclusive of the middle', () => {
    assert.deepEqual([staleLevel(75, 150), staleLevel(76, 150), staleLevel(149, 150), staleLevel(150, 150), staleLevel(151, 150)], [null, 'warn', 'warn', 'critical', 'critical']);
    const lo = 1000n, hi = 2000n;
    assert.deepEqual([nearBandEdge(1199n, lo, hi), nearBandEdge(1200n, lo, hi), nearBandEdge(1500n, lo, hi), nearBandEdge(1800n, lo, hi), nearBandEdge(1801n, lo, hi), nearBandEdge(900n, lo, hi)], [true, false, false, false, true, true]);
    assert.equal(KIND_RECORDED, '0x56345f5245434f524445445f5457415000000000000000000000000000000000');
});

test('B18 item 2: p9:addon-feed-stale: a configured feed warns past maxAge / 2 and is critical at maxAge, and resolves with a new sample; with no route, its payload says so', async () => {
    const f = monitorRig(), key = `p9:addon-feed-stale:${WETH}`;
    await f.m.addon(100n, 1);
    assert.deepEqual(f.firing(), [], 'a fresh feed');
    f.obs[WETH] = { ts: f.s.now - 76, n: 40 };
    await f.m.addon(101n, 2);
    assert.deepEqual([f.alert(key)?.state, f.alert(key)?.severity], ['firing', 'warn']);
    f.obs[WETH] = { ts: f.s.now - 150, n: 40 };
    await f.m.addon(102n, 3);
    assert.equal(f.alert(key)?.severity, 'critical', 'the same key escalates');
    assert.equal(JSON.parse(f.alert(key)!.payload).routed, false);
    f.obs[WETH] = { ts: f.s.now, n: 41 };
    await f.m.addon(103n, 4);
    assert.equal(f.alert(key)?.state, 'resolved');
    f.store.close();
});

test('B18 item 2: p9:addon-unreadable: critical, decoded, one reason at a time: each reader refusal by name; the reason that ends resolves; an RPC failure is no refusal', async () => {
    const f = monitorRig();
    f.admit(WETH); f.routes[WETH] = [f.recorded(WETH)];
    for (const [name, args] of [['Stale', [200, 150]], ['TooFewSamples', [3, 10]], ['LiquidityBelowFloor', [5n, 1000n]], ['WindowLiquidityBelowFloor', [7n, 1000n]], ['WindowTooThin', [600, 5, 30]]] as const) {
        const rec = new ExecutionRevert('multicall3', 3, 'execution reverted', encodeErrorResult({ abi: addonAbis.ArgusV6V4PriceRecorder as Abi, errorName: name, args }));
        f.reads[REC_READER] = () => { throw rec; };
        await f.m.addon(100n, 1);
        const key = `p9:addon-unreadable:${WETH}:${name}`;
        assert.deepEqual([f.alert(key)?.state, f.alert(key)?.severity], ['firing', 'critical'], name);
        assert.deepEqual(JSON.parse(f.alert(key)!.payload).args, args.map(String));
        assert.equal(f.firing('p9:addon-unreadable').length, 1, 'the previous reason resolved');
    }
    f.reads[REC_READER] = () => { throw revert('ArgusV6V4RecordedTwapReader', 'OutsideBand', [2500n * E18, 1000n * E18, 2000n * E18]); };
    await f.m.addon(100n, 2);
    assert.deepEqual(f.firing(), [`p9:addon-band-edge:${WETH} warn`, `p9:addon-unreadable:${WETH}:OutsideBand critical`], 'past an edge is near it');
    f.reads[REC_READER] = () => 1500n * E18;
    await f.m.addon(100n, 3);
    assert.deepEqual(f.firing(), [], 'priced, mid-band');
    // An RPC failure says nothing about the feed: the pass fails, and no alert moves.
    f.reads[REC_READER] = () => { throw revert('ArgusV6V4RecordedTwapReader', 'BandNotSet'); };
    await f.m.addon(100n, 4);
    const { AllEndpointsFailed } = await import('../src/core/rpc/errors.ts');
    f.reads[REC_READER] = () => { throw new AllEndpointsFailed('eth_call', [], 'down'); };
    await assert.rejects(f.m.addon(100n, 5));
    assert.deepEqual(f.firing(), [`p9:addon-unreadable:${WETH}:BandNotSet critical`]);
    f.store.close();
});

test('B18 item 2: p9:addon-band-edge: warn within 20 % of the band\'s width of an edge, whichever edge; a feed with no band has none', async () => {
    const f = monitorRig();
    f.admit(WETH); f.routes[WETH] = [f.recorded(WETH)];
    f.reads[REC_READER] = () => 1199n * E18;
    await f.m.addon(100n, 1);
    assert.deepEqual([f.alert(`p9:addon-band-edge:${WETH}`)?.state, f.alert(`p9:addon-band-edge:${WETH}`)?.severity], ['firing', 'warn']);
    f.reads[REC_READER] = () => 1500n * E18;
    await f.m.addon(100n, 2);
    assert.equal(f.alert(`p9:addon-band-edge:${WETH}`)?.state, 'resolved');
    f.reads[REC_READER] = () => 1801n * E18;
    await f.m.addon(100n, 3);
    assert.equal(f.alert(`p9:addon-band-edge:${WETH}`)?.state, 'firing');
    f.feeds[WETH] = feedOf({ bandLo: 0n, bandHi: 0n });
    f.reads[REC_READER] = () => { throw revert('ArgusV6V4RecordedTwapReader', 'BandNotSet'); };
    await f.m.addon(100n, 4);
    assert.equal(f.alert(`p9:addon-band-edge:${WETH}`)?.state, 'resolved');
    f.store.close();
});

test('B18 item 2: p9:addon-m1-expiring: warn within 24 h, critical expired or cleared, valid through its expiry second; no second alert for the same cause; a route moved away resolves it', async () => {
    const f = monitorRig(null), Q = a(0xc001), key = `p9:addon-m1-expiring:${Q}`;
    f.admit(Q); f.routes[Q] = [f.safe(Q)];
    f.reads[SAFE_READER] = () => 12n * E18;
    f.prices[Q] = [12n * E18, BigInt(f.s.now + 86_401)];
    await f.m.addon(100n, 1);
    assert.deepEqual(f.firing(), [], 'a day and a second left');
    f.prices[Q] = [12n * E18, BigInt(f.s.now + 86_400)];
    await f.m.addon(100n, 2);
    assert.deepEqual([f.alert(key)?.state, f.alert(key)?.severity], ['firing', 'warn']);
    f.prices[Q] = [12n * E18, BigInt(f.s.now)];
    await f.m.addon(100n, 3);
    assert.equal(f.alert(key)?.severity, 'warn', 'still valid through the expiry second');
    f.prices[Q] = [12n * E18, BigInt(f.s.now - 1)];
    f.reads[SAFE_READER] = () => { throw revert('ArgusV6SafePriceReader', 'Expired', [BigInt(f.s.now - 1)]); };
    await f.m.addon(100n, 4);
    assert.deepEqual(f.firing(), [`${key} critical`], 'expired: this key alone, not p9:addon-unreadable as well');
    f.prices[Q] = [0n, 0n];
    f.reads[SAFE_READER] = () => { throw revert('ArgusV6SafePriceReader', 'NoPrice'); };
    await f.m.addon(100n, 5);
    assert.deepEqual(f.firing(), [`${key} critical`], 'cleared');
    assert.equal(JSON.parse(f.alert(key)!.payload).cleared, true);
    f.prices[Q] = [12n * E18, BigInt(f.s.now + 200_000)];
    f.reads[SAFE_READER] = () => { throw revert('ArgusV6SafePriceReader', 'BadWindow'); };
    await f.m.addon(100n, 6);
    assert.deepEqual(f.firing(), [`p9:addon-unreadable:${Q}:BadWindow critical`], 'another refusal is its own');
    f.routes[Q] = [];
    await f.m.addon(100n, 7);
    assert.deepEqual(f.firing(), [], 'no M1 route now');
    f.store.close();
});

test('B18 item 2: p9:addon-keeper-mismatch: critical while the wallet is not the recorder\'s keeper, whether or not sending is on; an unknown configured feed is named; the runner runs it with no launches; /status shows both sides', async () => {
    const f = monitorRig();
    f.s.isKeeper = false;
    f.obs[WETH] = { ts: f.s.now, n: 40 };
    f.feeds[ARGUS] = feedOf({ poolId: ZERO32 });
    f.module.addon = new AddonDuty(f.planner, { recorder: RECORDER, keeper: KEEPER, feeds: [WETH, ARGUS], fromBlock: null, maxDevTicks: 50, pokeSkipRunAlert: 10 }, f.store);
    await assert.rejects(f.runner.pass(100n, 1), /empty P9 population/, 'the alerts ran before the population check');
    assert.deepEqual(f.firing('p9:addon'), [`p9:addon-keeper-mismatch critical`, `p9:addon-unknown-feed:${ARGUS} warn`]);
    f.s.isKeeper = true;
    await f.m.addon(101n, 2);
    assert.equal(f.alert('p9:addon-keeper-mismatch')?.state, 'resolved');
    await f.module.addon.tick(101n, BigInt(f.s.now), {}, 3);
    const status = apiStatus(f.store) as unknown as { addon: { feeds: { asset: string; known: boolean }[]; reads: { asset: string; mode: string }[] } };
    assert.deepEqual(status.addon.feeds.map(x => [x.asset, x.known]).sort(), [[ARGUS, false], [WETH, true]].sort());
    assert.deepEqual(status.addon.reads.map(x => x.asset).sort(), [ARGUS, WETH].sort());
    f.store.close();
});
