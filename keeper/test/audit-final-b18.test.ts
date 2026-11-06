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
import { ADDON_MAX_DEV_TICKS, ADDON_REF_BLOCKS, AddonDuty, POKE_SKIP, addonAbis, addonPokeTarget, addonRevert, addonSkipRuns, createAddonVerifier, parseAddonConfig, pokeAction, pokeVerifier, verifyPoke } from '../src/modules/p9/addon.ts';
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
    const cfg: AddonConfig = { recorder: RECORDER, keeper: KEEPER, feeds: [WETH], fromBlock: null, maxDevTicks: ADDON_MAX_DEV_TICKS, pokeSkipRunAlert: 3, refBlocks: ADDON_REF_BLOCKS, ...config };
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
        { recorder: RECORDER, keeper: KEEPER, feeds: [WETH], fromBlock: null, maxDevTicks: ADDON_MAX_DEV_TICKS, pokeSkipRunAlert: 10, refBlocks: ADDON_REF_BLOCKS });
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
    // The gas planner keeps no revert data: a refusal without a name is asked once more, by a plain call.
    const tickMoved = encodeErrorResult({ abi: addonAbis.ArgusV6V4PriceRecorder as Abi, errorName: 'TickMoved', args: [-199000, -199106, 50] });
    f.planner.reader.rpc.request = (async () => { throw new ExecutionRevert('e', 3, 'execution reverted', tickMoved); }) as typeof f.planner.reader.rpc.request;
    await f.duty.tick(503n, 2000n, { lane: f.lane(() => ({ status: 'refused', reason: 'simulated-revert', detail: 'simulation reverted (code 3)' })) }, 3_500);
    assert.match(JSON.parse(f.store.db.get<{ value: string }>('SELECT value FROM keeper_runtime WHERE key=?', `p9:addon:${WETH}`)!.value).lastRefusal, /TickMoved\(-199000,-199106,50\)/);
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
    if (addon) module.addon = new AddonDuty(planner, { recorder: RECORDER, keeper: KEEPER, feeds: [WETH], fromBlock: null, maxDevTicks: 50, pokeSkipRunAlert: 10, refBlocks: ADDON_REF_BLOCKS, ...addon }, store);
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
    const runtime = createP9MonitorRuntime(module, { ...MON_CONFIG, readers: { ...MON_CONFIG.readers, [REC_READER]: { mode: 'recorded', recorder: RECORDER }, [SAFE_READER]: { mode: 'safe', feed: SAFE_FEED } }, ...config });
    return { store, module, planner, s, routes, feeds, obs, reads, prices, admit, recorded, safe, alert, firing, m: runtime.monitor, runner: runtime.runner,
        setConsult: (f: () => readonly unknown[]) => { consult = f; }, setPriceUsd: (v: readonly [bigint, bigint, boolean]) => { priceUsd = v; } };
}

test('B18 item 2: the rules: stale warn past maxAge / 2 and critical at maxAge; the band edge is 20 % of the width, inclusive of the middle', () => {
    assert.deepEqual([staleLevel(75, 150, true), staleLevel(76, 150, true), staleLevel(149, 150, true), staleLevel(150, 150, true), staleLevel(151, 150, true)], [null, 'warn', 'warn', 'critical', 'critical']);
    const lo = 1000n, hi = 2000n;
    assert.deepEqual([nearBandEdge(1199n, lo, hi), nearBandEdge(1200n, lo, hi), nearBandEdge(1500n, lo, hi), nearBandEdge(1800n, lo, hi), nearBandEdge(1801n, lo, hi), nearBandEdge(900n, lo, hi)], [true, false, false, false, true, true]);
    assert.equal(KIND_RECORDED, '0x56345f5245434f524445445f5457415000000000000000000000000000000000');
});

test('B18 item 2: p9:addon-feed-stale: a routed feed warns past maxAge / 2 and is critical at maxAge, and resolves with a new sample', async () => {
    const f = monitorRig(), key = `p9:addon-feed-stale:${WETH}`;
    f.admit(WETH); f.routes[WETH] = [f.recorded(WETH)]; f.reads[REC_READER] = () => 1500n * E18;
    await f.m.addon(100n, 1);
    assert.deepEqual(f.firing(), [], 'a fresh feed');
    f.obs[WETH] = { ts: f.s.now - 76, n: 40 };
    await f.m.addon(101n, 2);
    assert.deepEqual([f.alert(key)?.state, f.alert(key)?.severity], ['firing', 'warn']);
    f.obs[WETH] = { ts: f.s.now - 150, n: 40 };
    await f.m.addon(102n, 3);
    assert.equal(f.alert(key)?.severity, 'critical', 'the same key escalates');
    assert.equal(JSON.parse(f.alert(key)!.payload).routed, true);
    f.obs[WETH] = { ts: f.s.now, n: 41 };
    await f.m.addon(103n, 4);
    assert.equal(f.alert(key)?.state, 'resolved');
    f.store.close();
});

test('B18 follow-up: p9:addon-feed-stale: an unrouted feed is a warning at maxAge / 2 and at maxAge; critical at the first pass after a route appears, which pages again; back to a warning when the route goes', async () => {
    const f = monitorRig(), key = `p9:addon-feed-stale:${WETH}`, read = () => [f.alert(key)?.state, f.alert(key)?.severity, JSON.parse(f.alert(key)!.payload).routed];
    f.obs[WETH] = { ts: f.s.now - 76, n: 40 };
    await f.m.addon(100n, 1);
    assert.deepEqual(read(), ['firing', 'warn', false], 'past maxAge / 2, no route');
    for (const age of [150, 151, 100_000]) {
        f.obs[WETH] = { ts: f.s.now - age, n: 40 };
        await f.m.addon(101n, 2);
        assert.deepEqual(read(), ['firing', 'warn', false], `age ${age}, at or past maxAge, no route`);
    }
    assert.match(JSON.parse(f.alert(key)!.payload).note, /no route uses this feed yet, so this stays a warning/);
    f.obs[WETH] = { ts: f.s.now - 150, n: 40 };
    f.admit(WETH); f.routes[WETH] = [f.recorded(WETH)]; f.reads[REC_READER] = () => 1500n * E18;
    await f.m.addon(102n, 3);
    assert.deepEqual(read(), ['firing', 'critical', true], 'the route appears: the same key, critical');
    assert.equal(due({ kind: 'condition', sends: 1, sent_at: 1_000, severity: 'critical', sent_severity: 'warn' }, 1_001, 1_000_000), true, 'the escalation is sent at once, inside the repeat window');
    f.obs[WETH] = { ts: f.s.now - 76, n: 40 };
    await f.m.addon(103n, 4);
    assert.deepEqual(read(), ['firing', 'warn', true], 'routed, under maxAge: B18\'s warning');
    f.obs[WETH] = { ts: f.s.now - 150, n: 40 };
    await f.m.addon(104n, 5);
    assert.equal(f.alert(key)?.severity, 'critical');
    f.routes[WETH] = [];
    await f.m.addon(105n, 6);
    assert.deepEqual(read(), ['firing', 'warn', false], 'the route goes');
    f.obs[WETH] = { ts: f.s.now, n: 41 };
    await f.m.addon(106n, 7);
    assert.equal(f.alert(key)?.state, 'resolved');
    assert.deepEqual([staleLevel(75, 150, true), staleLevel(75, 150, false), staleLevel(76, 150, true), staleLevel(149, 150, false), staleLevel(150, 150, false), staleLevel(150, 150, true)], [null, null, 'warn', 'warn', 'warn', 'critical']);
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
    f.module.addon = new AddonDuty(f.planner, { recorder: RECORDER, keeper: KEEPER, feeds: [WETH, ARGUS], fromBlock: null, maxDevTicks: 50, pokeSkipRunAlert: 10, refBlocks: ADDON_REF_BLOCKS }, f.store);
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

// ---------------------------------------------------------------- item 3: the route monitor learns the two kinds

import { parseAddonMonitor } from '../src/modules/p9/monitor-addon.ts';
import { v4PoolId } from '../src/modules/p9/monitor-twap-guard.ts';

const consultRefusal = (errorName: string, args: readonly unknown[]) => () => { throw new ExecutionRevert('multicall3', 3, 'execution reverted', encodeErrorResult({ abi: addonAbis.ArgusV6V4PriceRecorder as Abi, errorName, args })); };

test('B18 item 3: the monitor file: the two reader modes and the addon block, each refusal named', () => {
    const rig = (readers: unknown, addon?: unknown) => monitorRig(null, { readers, ...(addon === undefined ? {} : { addon }) });
    assert.throws(() => rig({ [REC_READER]: { mode: 'recorded' } }), /unsupported liquidity reader binding/);
    assert.throws(() => rig({ [REC_READER]: { mode: 'recorded', recorder: zeroAddress } }), /monitor address required/);
    assert.throws(() => rig({ [SAFE_READER]: { mode: 'safe', recorder: RECORDER } }), /unsupported liquidity reader binding/);
    assert.throws(() => rig({ [V3_READER]: { mode: 'v3', feed: SAFE_FEED } }), /unsupported liquidity reader binding/);
    assert.equal(parseAddonMonitor(undefined), undefined);
    const Q = a(0xc001), key = { currency0: zeroAddress, currency1: Q, fee: 0, tickSpacing: 200, hooks: a(0x2044) };
    const good = parseAddonMonitor({ m1Pools: { [Q]: { kind: 'v4', manager: MANAGER, key } }, m1DivergenceWarnBps: 500 })!;
    assert.equal(good.m1DivergenceWarnBps, 500);
    assert.equal((good.m1Pools[Q] as { poolId: Hex }).poolId, v4PoolId(key), 'the pool id is the key\'s');
    assert.throws(() => parseAddonMonitor({ m1Pools: { [Q]: { kind: 'v4', manager: MANAGER, key } } }), /m1DivergenceWarnBps is required/);
    assert.throws(() => parseAddonMonitor({ m1Pools: { [Q]: { kind: 'v3', pool: a(5) } }, m1DivergenceWarnBps: 5 }), /own pool is a v4 pool/);
    assert.throws(() => parseAddonMonitor({ m1DivergenceWarnBps: 0 }), /basis points/);
    assert.throws(() => parseAddonMonitor({ surprise: 1 }), /unknown p9-monitor addon key: surprise/);
    assert.deepEqual(parseAddonMonitor({ enabled: false, m1Pools: { [Q]: { kind: 'v4', manager: MANAGER, key } }, m1DivergenceWarnBps: 5 }), { enabled: false, m1Pools: {}, m1DivergenceWarnBps: null }, 'off: validated, unused');
});

test('B18 item 3: a recorded route: the floor alerts use the recorder\'s liquidity (the lower of the harmonic mean and the latest, and what a refusal carries); p9:quote-unpriced still fires; its dollars are the live pool\'s', async () => {
    const f = monitorRig();
    f.admit(WETH); f.routes[WETH] = [f.recorded(WETH, { minLiquidity: 1000n })];
    const id = `${REC_READER}:${RECORDER}:${ID}`, floor = `p9:price-liquidity:${WETH}:${id}`, warn = `p9:price-liquidity-warn:${WETH}:${id}`, unpriced = `p9:quote-unpriced:${WETH}`;
    const measured = () => JSON.parse(f.store.db.get<{ value: string }>("SELECT value FROM p9_monitor_state WHERE key=?", `prices:${WETH}`)!.value).measured[id];
    f.setConsult(() => [-199106, 1400n, 9000n, 1000n * E18, 2000n * E18, false]);
    await f.m.prices(WETH, 100n, 1);
    assert.equal(measured(), '1400', 'the harmonic mean, under the latest');
    assert.deepEqual([f.alert(floor)?.state, f.alert(warn)?.state], [undefined, 'firing'], 'above the floor, under warnRatio × it');
    f.setConsult(() => [-199106, 9000n, 900n, 1000n * E18, 2000n * E18, false]);
    await f.m.prices(WETH, 700n, 2);
    assert.equal(f.alert(floor)?.state, 'firing', 'the latest under the route\'s floor refuses as well: the reader checks both');
    // A refusal carries the figure.
    f.setConsult(consultRefusal('WindowLiquidityBelowFloor', [77n, 1000n]));
    f.setPriceUsd([0n, 0n, false]);
    await f.m.prices(WETH, 1300n, 3);
    assert.equal(measured(), '77');
    assert.deepEqual([f.alert(floor)?.severity, f.alert(unpriced)?.state, f.alert(unpriced)?.severity], ['critical', 'firing', 'critical'], 'unpriced as before; the primary\'s spot is the live pool\'s');
    assert.notEqual(JSON.parse(f.alert(unpriced)!.payload).spotUsd, null);
    f.setConsult(consultRefusal('LiquidityBelowFloor', [12n, 1000n]));
    await f.m.prices(WETH, 1900n, 4);
    assert.equal(measured(), '12');
    // Stale carries no liquidity: the latest sample stands.
    f.obs[WETH] = { ts: 0, n: 40, liq: 5555n };
    f.setConsult(consultRefusal('Stale', [200, 150]));
    await f.m.prices(WETH, 2500n, 5);
    assert.equal(measured(), '5555');
    // An RPC failure is not a measurement.
    const { AllEndpointsFailed } = await import('../src/core/rpc/errors.ts');
    f.setConsult(() => { throw new AllEndpointsFailed('eth_call', [], 'down'); });
    await assert.rejects(f.m.prices(WETH, 3100n, 6));
    f.store.close();
});

test('B18 item 3: a recorded route on a native-counter pool is valued at 18 decimals, not the registry\'s 6', async () => {
    const f = monitorRig();
    f.admit(WETH); f.routes[WETH] = [f.recorded(WETH)];
    f.setConsult(() => [0, 5000n, 5000n, 1n, 2n, true]);
    f.setPriceUsd([0n, 0n, false]);
    // Quote is token1 at 18 decimals. A native pool at price 1 (raw) is $1; read with USDC's 6 decimals it would be 10^12 too high.
    f.s.sqrt = sqrtAtTick(0);
    f.feeds[WETH] = feedOf({ nativeCounter: true });
    await f.m.prices(WETH, 100n, 1);
    assert.equal(JSON.parse(f.alert(`p9:quote-unpriced:${WETH}`)!.payload).spotUsd, E18.toString());
    f.feeds[WETH] = feedOf({ nativeCounter: false });
    await f.m.prices(WETH, 700n, 2);
    assert.equal(JSON.parse(f.alert(`p9:quote-unpriced:${WETH}`)!.payload).spotUsd, (E18 * 10n ** 12n).toString());
    f.store.close();
});

test('B18 item 3: an M1 route: no pool, so no measure, no floor, no dollars, no candidate, no deeper-pool or route-thin, no guard; unpriced still fires, as a clean route check', async () => {
    const f = monitorRig(null), Q = a(0xc001);
    f.admit(Q); f.routes[Q] = [f.safe(Q)];
    const seen: string[] = [], ext = f.planner.external.bind(f.planner);
    f.planner.external = (async (...args: Parameters<P9Planner['external']>) => { seen.push(args[2]); return ext(...args); }) as P9Planner['external'];
    f.setPriceUsd([12n * E18, 1n, true]);
    await f.m.prices(Q, 100n, 1);
    assert.deepEqual(seen, [], 'not one pool read');
    assert.deepEqual(f.firing(), []);
    await f.m.twapGuard(Q, 100n, 1);
    assert.deepEqual(f.firing(), [], 'not p9:twap-guard-missing');
    assert.match(JSON.parse(f.store.db.get<{ value: string }>('SELECT value FROM keeper_runtime WHERE key=?', `p9:twap-guard:${Q}`)!.value).autoReason, /addon-m1-divergence/);
    f.setPriceUsd([0n, 0n, false]);
    await f.m.prices(Q, 700n, 2);
    assert.deepEqual(f.firing(), [`p9:quote-unpriced:${Q} critical`], 'and the route check completes, no monitor error');
    assert.match(JSON.parse(f.alert(`p9:quote-unpriced:${Q}`)!.payload).spotError, /no pool/);
    f.store.close();
});

test('B18 item 3: a mixed route: an M1 pool beside a market pool: only the market pool has a floor, dollars and a primary rule; the M1 pool does not page as drained', async () => {
    const f = monitorRig(null), Q = WETH;
    f.admit(Q); f.routes[Q] = [f.safe(Q), f.recorded(Q, { minLiquidity: 9000n })];
    f.setConsult(() => [0, 5000n, 5000n, 1n, 2n, false]);
    await f.m.prices(Q, 100n, 1);
    const key = `p9:price-liquidity:${Q}:${REC_READER}:${RECORDER}:${ID}`;
    assert.deepEqual([f.alert(key)?.state, f.alert(key)?.severity], ['firing', 'warn'], 'not the primary, and the M1 pool still prices');
    assert.equal(JSON.parse(f.alert(key)!.payload).otherPoolsAboveFloor, 1);
    f.store.close();
});

test('B18 item 3: a recorded route is not its own candidate; deeper-pool and route-thin apply against a real second venue; with no venue, p9:twap-guard-missing does not stand, and a venue that qualifies is compared', async () => {
    const f = monitorRig(), CAND = ('0x' + 'ab'.repeat(32)) as Hex;
    f.admit(WETH); f.routes[WETH] = [f.recorded(WETH)];
    f.setConsult(() => [-199106, 5000n, 5000n, 1000n * E18, 2000n * E18, false]);
    // No candidate at all: the guard is bounded by the band, and says so.
    await f.m.prices(WETH, 100n, 1);
    await f.m.twapGuard(WETH, 100n, 1);
    assert.equal(f.alert(`p9:twap-guard-missing:${WETH}`), undefined);
    const st = JSON.parse(f.store.db.get<{ value: string }>('SELECT value FROM keeper_runtime WHERE key=?', `p9:twap-guard:${WETH}`)!.value);
    assert.deepEqual([st.needsGuard, st.bandBounded, st.missing], [true, true, null]);
    assert.match(st.autoReason, /Safe band bounds/);
    // A plain TWAP quote in the same position still warns: nothing else changed.
    const plain = a(0x44);
    f.admit(plain);
    f.routes[plain] = [{ reader: V3_READER, currentPriceOnly: false, kind: ('0x' + '56'.repeat(32)) as Hex, pool: a(0x900), poolId: H, quoteIsToken0: false, usdDecimals: 6, twapWindow: 600, minLiquidity: 1n }];
    await f.m.twapGuard(plain, 100n, 1);
    assert.equal(f.alert(`p9:twap-guard-missing:${plain}`)?.state, 'firing');
    // A candidate the liquidity monitor reports: the recorded pool's own id is filtered by the adapter (`known`), a real one compared in dollars.
    const candidate = { id: CAND, kind: 'v4' as const, venue: MANAGER, reader: a(0x932), quoteIsToken0: false, usdToken: USDC, tier: 500, usd: 10_000_000n * E18, measure: 'depth' as const, price: 1500n * E18, priceSource: 'spot' as const, deviationBps: 10n, poolId: CAND, tickSpacing: 10 };
    const liquidity = f.m.policy.liquidity as unknown as { routeCandidates(): Promise<unknown> };
    const known: unknown[] = [];
    const real = liquidity.routeCandidates.bind(liquidity) as (q: Address, r: readonly PricePool[], c: unknown, b: bigint) => Promise<{ approved: unknown[] }>;
    liquidity.routeCandidates = (async (q: Address, r: readonly PricePool[], c: unknown, b: bigint) => { known.push(r.map(x => x.poolId)); const out = await real(q, r, c, b); return { ...out, approved: [candidate] }; }) as never;
    await f.m.prices(WETH, 700n, 2);
    assert.equal(f.alert(`p9:deeper-pool:${WETH}:${CAND}`)?.state, 'firing', 'deeper than the recorded pool in dollars');
    assert.equal(f.alert(`p9:route-thin:${WETH}`)?.state, 'firing');
    assert.deepEqual(known[0], [ID], 'the route\'s own pool id is what the adapter excludes');
    f.store.close();
});

test('B18 item 3: p9:addon-m1-divergence: the Safe\'s price against the asset\'s own v4 spot (a hooked, native-counter pool is allowed), warn beyond the configured band; no pool configured, no check; an unreadable spot is shown, not alerted', async () => {
    const Q = a(0xc001), key = { currency0: zeroAddress, currency1: Q, fee: 0, tickSpacing: 200, hooks: a(0x2044) }, id = v4PoolId(key);
    const f = monitorRig(null, { addon: { m1Pools: { [Q]: { kind: 'v4', manager: MANAGER, key } }, m1DivergenceWarnBps: 500 } });
    f.admit(Q); f.routes[Q] = [f.safe(Q)];
    f.reads[SAFE_READER] = () => E18;
    f.prices[Q] = [E18, BigInt(f.s.now + 200_000)];
    const ext = f.planner.external.bind(f.planner);
    let sqrtWord = toHex(sqrtAtTick(0), { size: 32 }) as Hex;
    f.planner.external = (async (...args: Parameters<P9Planner['external']>) => {
        if (args[2] === 'extsload') { assert.equal(String(args[0]).toLowerCase(), MANAGER); assert.equal(args[3][0], (await import('../src/modules/p9/monitor.ts')).slot0Slot(id)); return sqrtWord; }
        if (args[2] === 'decimals') return 18;
        return ext(...args);
    }) as P9Planner['external'];
    const alert = `p9:addon-m1-divergence:${Q}`;
    await f.m.addon(100n, 1);
    assert.equal(f.alert(alert), undefined, 'the same price');
    const read = () => JSON.parse(f.store.db.get<{ value: string }>('SELECT value FROM keeper_runtime WHERE key=?', `p9:addon-read:${Q}`)!.value);
    assert.equal(read().divergence.deviationBps, '0');
    f.prices[Q] = [(E18 * 104n) / 100n, BigInt(f.s.now + 200_000)];
    await f.m.addon(100n, 2);
    assert.equal(f.alert(alert), undefined, '4 % is inside 500 bps');
    f.prices[Q] = [(E18 * 106n) / 100n, BigInt(f.s.now + 200_000)];
    await f.m.addon(100n, 3);
    assert.deepEqual([f.alert(alert)?.state, f.alert(alert)?.severity], ['firing', 'warn']);
    // An expired price: expiry's alert, and no comparison of a price nothing reads.
    f.prices[Q] = [(E18 * 106n) / 100n, BigInt(f.s.now - 1)];
    f.reads[SAFE_READER] = () => { throw revert('ArgusV6SafePriceReader', 'Expired', [BigInt(f.s.now - 1)]); };
    await f.m.addon(100n, 4);
    assert.deepEqual(f.firing('p9:addon'), [`p9:addon-m1-expiring:${Q} critical`]);
    // An uninitialised pool is shown, not alerted.
    f.prices[Q] = [E18, BigInt(f.s.now + 200_000)];
    f.reads[SAFE_READER] = () => E18;
    sqrtWord = ZERO32;
    await f.m.addon(100n, 5);
    assert.match(read().divergence.spotError, /not initialized/);
    assert.deepEqual(f.firing('p9:addon'), []);
    f.store.close();
    // No pool in the file: no check, no read.
    const g = monitorRig(null);
    g.admit(Q); g.routes[Q] = [g.safe(Q)];
    g.reads[SAFE_READER] = () => E18;
    g.prices[Q] = [E18, BigInt(g.s.now + 200_000)];
    await g.m.addon(100n, 1);
    assert.equal(g.alert(alert), undefined);
    assert.equal(JSON.parse(g.store.db.get<{ value: string }>('SELECT value FROM keeper_runtime WHERE key=?', `p9:addon-read:${Q}`)!.value).divergence, null);
    g.store.close();
});

test('B18 item 3: a route of the add-on\'s kinds whose reader the file does not bind is a configuration error, as any kind; with neither an add-on block nor a bound reader the pass spends no read', async () => {
    const f = monitorRig(null, { readers: { [V3_READER]: { mode: 'v3' } } }), Q = a(0xc001);
    f.admit(Q);
    let reads = 0;
    const call = f.module.planner.reader.call.bind(f.module.planner.reader);
    f.module.planner.reader.call = (async (...args: Parameters<P9Reader['call']>) => { reads++; return call(...args); }) as P9Reader['call'];
    await f.m.addon(100n, 1);
    assert.equal(reads, 0, 'a host with no add-on');
    f.routes[Q] = [f.safe(Q)];
    await assert.rejects(f.m.prices(Q, 100n, 1), /binding missing/);
    const g = monitorRig(null, { readers: { [SAFE_READER]: { mode: 'recorded', recorder: RECORDER } } });
    g.admit(Q); g.routes[Q] = [g.safe(Q)];
    await assert.rejects(g.m.prices(Q, 100n, 1), /bound to mode recorded/);
    f.store.close(); g.store.close();
});

// ---------------------------------------------------------------- item 4: handoff-check

import { mkdirSync, copyFileSync } from 'node:fs';
import { addonKeeperWarning, checkHandoff } from '../scripts/handoff-check.ts';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { operationsConfig } from '../src/core/supervisor/config.ts';
import { walletRoleSends } from '../src/core/supervisor/send-control.ts';
import { due } from '../src/core/alerts/engine.ts';

function handoffHost(dir: string) {
    const ex = (f: string) => new URL(`../${f}`, import.meta.url), modules = join(dir, 'modules');
    mkdirSync(modules);
    for (const m of ['p6p7', 'p8', 'p9']) copyFileSync(ex(`config/modules/${m}.yaml.example`), join(modules, `${m}.yaml`));
    const file = (name: string, from: string) => { const to = join(dir, name); copyFileSync(ex(from), to); return to; };
    const token = join(dir, 'api-token'); writeFileSync(token, 'a'.repeat(32));
    const ops: Record<string, unknown> = { ...JSON.parse(readFileSync(ex('deploy/operations.json.example'), 'utf8')) as object, apiTokenFile: token, webhookFile: file('webhook.json', 'deploy/webhook-telegram.json.example'), sendControlFile: file('send.json', 'deploy/send.json.example'), p9MonitorFile: file('p9-monitor.json', 'deploy/p9-monitor.json.example'),
        wallets: [{ address: '0x0000000000000000000000000000000000000c01', role: 'crank', gasFloorWei: '0' }, { address: '0x0000000000000000000000000000000000000c02', role: 'holder', gasFloorWei: '0' }, { address: '0x0000000000000000000000000000000000000c03', role: 'addon', gasFloorWei: '0' }, { address: '0x0000000000000000000000000000000000000c04', role: 'hub', gasFloorWei: '0' }] };
    delete ops.holderFile; delete ops.ledgerFile;
    const operations = join(dir, 'operations.json');
    const writeOps = () => writeFileSync(operations, JSON.stringify(ops));
    writeOps();
    const env: NodeJS.ProcessEnv = { KEEPER_CHAIN_ID: '5042', KEEPER_DB_PATH: join(dir, 'state.sqlite'), KEEPER_SEND: '0', KEEPER_RPC_URLS: 'https://rpc.mainnet.arc.io,https://paid-node.example.com/SYNTHETIC', KEEPER_MODULES_DIR: modules, KEEPER_OPERATIONS_FILE: operations };
    const p9 = (addon?: Record<string, unknown>) => writeFileSync(join(modules, 'p9.yaml'), readFileSync(ex('config/modules/p9.yaml.example'), 'utf8') + (addon ? `  addon: ${JSON.stringify(addon)}\n` : ''));
    const monitor = (change: (m: Record<string, any>) => void) => { const m = JSON.parse(readFileSync(ops.p9MonitorFile as string, 'utf8')) as Record<string, any>; change(m); writeFileSync(ops.p9MonitorFile as string, JSON.stringify(m)); };
    const send = (modules: Record<string, boolean>) => writeFileSync(ops.sendControlFile as string, JSON.stringify({ send: false, modules }));
    return { env, p9, monitor, send, ops, writeOps };
}
const REC = '0x0000000000000000000000000000000000000941', KPR = '0x0000000000000000000000000000000000000c01';
const refusedBy = (name: string, why: RegExp) => (e: Error) => e.name === name && why.test(e.message);

test('B18 item 4: handoff-check: a host with the add-on off passes as before; the blocks hold together or are refused by name, in every mode', () => {
    const dir = mkdtempSync(join(tmpdir(), 'b18-handoff-'));
    try {
        const h = handoffHost(dir);
        assert.equal(checkHandoff(h.env).send, false, 'off, as the examples');
        const good = { recorder: REC, keeper: KPR, feeds: [WETH] };
        h.p9(good);
        assert.equal(checkHandoff(h.env).send, false, 'the example\'s recorded reader is bound to this recorder');
        assert.equal(checkHandoff(h.env, 'post-deploy').mode, 'post-deploy');
        for (const [addon, why] of [[{ ...good, maxDevTicks: 9999 }, /params\.addon: P9 addon\.maxDevTicks/], [{ ...good, feeds: 'all' }, /params\.addon: P9 addon\.feeds "all" needs addon\.fromBlock/], [{ ...good, surprise: 1 }, /unknown P9 addon key: surprise/],
            [{ ...good, keeper: a(0xbad) }, /addon\.keeper is not in operations\.json wallets/], [{ ...good, keeper: '0x0000000000000000000000000000000000000c02' }, /is a holder wallet/], [{ ...good, keeper: '0x0000000000000000000000000000000000000c04' }, /is the hub wallet/], [{ ...good, recorder: a(0xbad) }, /no reader binding in p9MonitorFile/]] as const) {
            h.p9(addon);
            assert.throws(() => checkHandoff(h.env), refusedBy('AddonConfigError', why), JSON.stringify(addon));
            assert.throws(() => checkHandoff(h.env, 'post-deploy'), refusedBy('AddonConfigError', why));
        }
        h.p9();
        h.send({ addon: true });
        assert.throws(() => checkHandoff(h.env, 'post-deploy'), refusedBy('AddonConfigError', /modules\.addon is true but p9\.yaml has no params\.addon/));
        h.send({ addon: false });
        const Q = a(0xc001), key = { currency0: zeroAddress, currency1: Q, fee: 0, tickSpacing: 200, hooks: a(0x2044) };
        h.monitor(m => { m.addon = { enabled: true, m1Pools: { [Q]: { kind: 'v4', manager: MANAGER, key } } }; });
        assert.throws(() => checkHandoff(h.env), refusedBy('AddonConfigError', /p9MonitorFile addon: .*m1DivergenceWarnBps is required/));
        h.monitor(m => { m.addon.m1DivergenceWarnBps = 500; for (const [k, v] of Object.entries(m.readers)) if ((v as { mode: string }).mode === 'safe') delete m.readers[k]; });
        assert.throws(() => checkHandoff(h.env), refusedBy('AddonConfigError', /m1Pools needs the Safe price reader bound/));
        h.monitor(m => { m.readers[a(0x934)] = { mode: 'safe' }; });
        assert.throws(() => checkHandoff(h.env), /p9-monitor: unsupported liquidity reader binding/, 'a reader mode without its address is the p9-monitor condition');
        h.monitor(m => { m.readers[a(0x934)] = { mode: 'safe', feed: SAFE_FEED }; });
        assert.equal(checkHandoff(h.env).send, false);
        // The sending-off gate counts the new switch.
        h.p9(good); h.send({ addon: true });
        assert.throws(() => checkHandoff(h.env), refusedBy('SendNotOffError', /modules\.addon/));
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('B18 follow-up: handoff-check warns, without refusing, in the full and --post-deploy checks when addon.keeper is a crank wallet; a holder or hub keeper is refused; a dedicated addon wallet raises nothing; the warning is off the success line', () => {
    const dir = mkdtempSync(join(tmpdir(), 'b18-keeper-'));
    try {
        const h = handoffHost(dir), base = { recorder: REC, feeds: [WETH] };
        const cli = (...args: string[]) => spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/handoff-check.ts', import.meta.url)), ...args], { env: { PATH: process.env.PATH, NODE_NO_WARNINGS: '1', ...h.env }, encoding: 'utf8' });
        h.p9({ ...base, keeper: KPR });
        for (const args of [[], ['--post-deploy']]) {
            const r = cli(...args);
            assert.equal(r.status, 0, `crank ${args}: a warning, not a refusal: ${r.stderr}`);
            const line = r.stderr.split('\n').find(l => l.startsWith('warning: '));
            assert.match(line ?? '', /addon\.keeper is a crank wallet in operations\.json; production requires a dedicated key/, `crank ${args}`);
            assert.match(line!, /delays cranks/);
            assert.doesNotMatch(r.stdout, /warning/, 'the success line stays as it was');
            assert.doesNotMatch(line!, /0x/, 'setting names only');
        }
        for (const [keeper, why] of [['0x0000000000000000000000000000000000000c02', /AddonConfigError: .*addon\.keeper is a holder wallet .*it can never feed, because the crank opens no lane/], ['0x0000000000000000000000000000000000000c04', /AddonConfigError: .*addon\.keeper is the hub wallet/]] as const) {
            h.p9({ ...base, keeper });
            for (const args of [[], ['--post-deploy']]) {
                const r = cli(...args);
                assert.equal(r.status, 1, `${keeper} ${args}`);
                assert.match(r.stderr, why);
                assert.equal(r.stdout, '', 'no success line');
                assert.doesNotMatch(r.stderr, /^warning: /m);
            }
        }
        h.p9({ ...base, keeper: '0x0000000000000000000000000000000000000c03' });
        const dedicated = cli();
        assert.equal(dedicated.status, 0, dedicated.stderr);
        assert.doesNotMatch(dedicated.stderr, /^warning: /m);
        assert.deepEqual(JSON.parse(dedicated.stdout).wallets, { crank: 1, holder: 1, hub: 1, addon: 1 });
        h.p9();
        assert.deepEqual(addonKeeperWarning({ modules: {} }, operationsConfig(h.env.KEEPER_OPERATIONS_FILE!)), null, 'no add-on: nothing to warn of');
        assert.deepEqual(JSON.parse(cli().stdout).wallets.addon, 1, 'counted when listed');
        // Before the deploy the module is off and the step is not due: no warning.
        const modules = h.env.KEEPER_MODULES_DIR!, off = () => writeFileSync(join(modules, 'p9.yaml'), readFileSync(join(modules, 'p9.yaml'), 'utf8').replace(/^mode: \w+/m, 'mode: OFF'));
        h.p9({ ...base, keeper: KPR }); off();
        const warnings: string[] = [];
        checkHandoff(h.env, 'pre-deploy', warnings);
        assert.deepEqual(warnings, []);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('B18 follow-up: an addon wallet sends only the pokes and only as addon.keeper; crank and hub lanes are as before; operations.json takes the role', () => {
    const o = (isKeeper: boolean) => ({ isKeeper, hubTopups: true, p8Live: () => true }), row = (role: string, isKeeper: boolean) => ['p6p7', 'p8', 'p9', 'ops', 'addon'].filter(m => walletRoleSends(role, m, o(isKeeper)));
    assert.deepEqual(row('addon', true), ['addon']);
    assert.deepEqual(row('addon', false), []);
    assert.deepEqual(row('crank', true), ['p6p7', 'p8', 'p9', 'addon']);
    assert.deepEqual(row('crank', false), ['p6p7', 'p8', 'p9']);
    assert.deepEqual(row('hub', true), ['ops']);
    assert.equal(walletRoleSends('crank', 'p8', { isKeeper: false, hubTopups: false, p8Live: () => false }), false);
    assert.equal(walletRoleSends('hub', 'ops', { isKeeper: false, hubTopups: false, p8Live: () => true }), false);
    const dir = mkdtempSync(join(tmpdir(), 'b18-role-'));
    try {
        const h = handoffHost(dir), file = h.env.KEEPER_OPERATIONS_FILE!;
        assert.equal(operationsConfig(file).wallets.find(w => w.role === 'addon')?.address, '0x0000000000000000000000000000000000000c03');
        h.ops.wallets = [{ address: KPR, role: 'keeper', gasFloorWei: '0' }]; h.writeOps();
        assert.throws(() => operationsConfig(file), /invalid gas wallet/, 'no other new role');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('B18 follow-up: the examples and HANDOFF say a dedicated key is required in production and that the duty runs on the paid node', () => {
    const text = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    for (const f of ['config/modules/p9.yaml.example', 'deploy/EXAMPLES.md', 'HANDOFF.md']) {
        assert.match(text(f), /dedicated key/i, f);
        assert.match(text(f), /paid node/, f);
    }
    assert.match(text('config/modules/p9.yaml.example'), /Production: keeper is a dedicated key \(role "addon"[\s\S]*runs on the paid node[\s\S]*not the official host/);
    assert.match(text('deploy/EXAMPLES.md'), /a dedicated key, required in production[\s\S]*The feeding duty runs on the paid node, not the official host/);
    assert.match(text('deploy/EXAMPLES.md'), /roles `crank`, `holder`, `hub`, and run B18's `addon`/);
    assert.match(text('HANDOFF.md'), /12 crank \+ 2 holder \+ 2 spare Portal 9 \(R-SND-1 defaults\) \+ 1 add-on keeper \(role `addon`, a dedicated key; run B18\)/);
    assert.match(text('HANDOFF.md'), /a dedicated key is required in production[\s\S]*The feeding duty runs on the paid node, not the official host/);
});

test('B18 items 1, 2 (found in review): a due poke keeps its claim while the keeper lane is busy; an underfunded lane waits 30 s; a feed the Safe removed under feeds: all raises nothing; no key on the host is the mismatch alert', async () => {
    const f = chain();
    await f.duty.tick(500n, 2000n, { busy: true }, 1_000);
    assert.equal(f.duty.holdsLane(KEEPER), true, 'busy with other work: the next idle moment is the poke\'s');
    assert.equal(f.duty.waiting(1_000), false);
    await f.duty.tick(502n, 2001n, {}, 2_000);
    assert.equal(f.duty.holdsLane(KEEPER), false, 'sending off: nothing to hold for');
    await f.duty.tick(504n, 2002n, { lane: f.lane(() => ({ status: 'refused', reason: 'underfunded' })) }, 3_000);
    assert.deepEqual([f.duty.holdsLane(KEEPER), f.duty.waiting(3_000 + 29_999), f.duty.waiting(3_000 + 30_000)], [false, true, false]);
    f.store.close();

    const g = monitorRig({ feeds: 'all', fromBlock: 0n });
    g.store.db.run("INSERT INTO keeper_runtime(key,value,at) VALUES('p9:addon-feeds',?,1)", JSON.stringify({ assets: [WETH, ARGUS], cursor: '100' }));
    await g.m.addon(100n, 1);
    assert.deepEqual(g.firing('p9:addon'), [], 'ARGUS removed: gone, not a fault');
    g.module.addon!.keyMissing = () => true;
    await g.m.addon(101n, 2);
    assert.deepEqual(g.firing('p9:addon'), ['p9:addon-keeper-mismatch critical']);
    assert.deepEqual([JSON.parse(g.alert('p9:addon-keeper-mismatch')!.payload).isKeeper, JSON.parse(g.alert('p9:addon-keeper-mismatch')!.payload).keyOnThisHost], [true, false]);
    g.store.close();
});
