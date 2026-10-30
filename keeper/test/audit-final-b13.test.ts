/**
 * Run B13 (2026-10-26): the keeper findings from Andrew's round-6 test pass (2026-10-24 to 26, keeper at e84f5648)
 * and the stale hand-off docs. Synthetic fixtures only: no RPC, no network.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeAbiParameters, encodeErrorResult, encodeEventTopics, encodeFunctionResult, parseAbiItem, toFunctionSelector, zeroAddress } from 'viem';
import type { Address, Hex } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { ConfigError, loadConfig } from '../src/core/config/index.ts';
import { ARC_MAX_TX_GAS, GasPlanner, GasRefusal } from '../src/core/gas/index.ts';
import { AGGREGATE3, MULTICALL_READ_GAS, MulticallReader } from '../src/core/rpc/multicall.ts';
import { P9Simulator, revertText } from '../src/modules/p9/simulation.ts';
import { health, recordSnapshot, status, STATUS_SQL } from '../src/core/api/status.ts';
import { apiServer } from '../src/core/api/index.ts';
import { once } from 'node:events';
import { getRuntime, setRuntime } from '../src/core/api/observations.ts';
import { WalletLease } from '../src/core/sender/lease.ts';
import { awaitLeasesFree, leaseWaitKey } from '../src/core/sender/duplicate.ts';
import { DEFAULT_LANE_OPTIONS, SKIP_RUN_ALERT_DEFAULT } from '../src/core/sender/index.ts';
import type { ReceiptLike } from '../src/core/verify/index.ts';
import { verifyP9 } from '../src/modules/p9/receipts.ts';
import { createP9Runtime } from '../src/modules/p9/runtime.ts';
import { ALERT_PASS_STALE_MS, alertPassStale, claimDelivery, DELIVERER_KEY, DELIVERER_TTL_MS, deliverAlerts, evaluateAlerts, markAlertPass, releaseDelivery } from '../src/core/alerts/engine.ts';
import { watchdogAlerts } from '../src/core/alerts/watchdog.ts';
import { loop } from '../src/core/supervisor/index.ts';
import { Rig } from './fakes/rig.ts';
import { FakeClock } from './fakes/arc.ts';
import { DONE_TOPIC, SIM_CHAIN_ID, SimChain, SimEndpoint, simNet, WORK, workData, workId } from './fakes/chain.ts';
import { AR5_HOLD_BLOCKS, ar5Held, ar5Parties, ar5Revert } from '../src/modules/p9/ar5.ts';
import { P9Store } from '../src/modules/p9/persistence.ts';
import { P9Reader } from '../src/modules/p9/read.ts';
import type { Launch as P9Launch } from '../src/modules/p9/read.ts';
import { P9Planner } from '../src/modules/p9/planner.ts';
import { P9Module } from '../src/modules/p9/module.ts';
import { p9Action } from '../src/modules/p9/receipts.ts';
import { event } from '../src/modules/p9/abi.ts';
import { nullLogger } from '../src/core/log/index.ts';
import { raiseAlert, resolveAlert } from '../src/core/alerts/index.ts';
import { P8_PASS_STALE_MS, P8_UNPLANNED_PREFIX, p8CutoverReadiness, p8PassWindowMs, recordP8Pass } from '../src/modules/p8/operations.ts';
import { P8Store } from '../src/modules/p8/store.ts';
import type { Launch as P8Launch } from '../src/modules/p8/store.ts';
import { P8Runtime } from '../src/modules/p8/runtime.ts';
import { P8_HOLDER_PAGES_PER_TICK } from '../src/modules/p8/reader.ts';
import type { Log } from '../src/core/rpc/pool.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const H = ('0x' + '11'.repeat(32)) as Hex;
const dirs: string[] = [];
const dir = (p: string) => { const d = mkdtempSync(join(tmpdir(), `gk-b13-${p}-`)); dirs.push(d); return d; };
process.on('exit', () => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const firing = (store: Store, key: string) => store.db.get<{ payload: string }>("SELECT payload FROM alerts WHERE key=? AND state='firing'", key);

// ---------------------------------------------------------------- item 1: the P8 cutover preflight is set-based

const A = a(0xa1), B = a(0xb2), C = a(0xc3), D = a(0xd4);

test('B13 item 1: a restart mid-pass neither shortens nor inflates the pass: what was planned stays planned, what was not is still missing', () => {
    const path = join(dir('restart'), 'keeper.sqlite'), t = 1_000_000, known = [A, B, C];
    let store = Store.open(path);
    try {
        recordP8Pass(store, { live: true, known, planned: A }, t);
        recordP8Pass(store, { live: true, known, planned: B }, t + 1_000);
        assert.deepEqual(p8CutoverReadiness(store, t + 1_000).missing, [C]);
        // The crank restarts 30 s later (inside P8_PASS_STALE_MS): its rotation starts over at A, but the window holds.
        store.close(); store = Store.open(path);
        let r = p8CutoverReadiness(store, t + 30_000);
        assert.equal(r.oldKeeperStoppable, false);
        assert.deepEqual(r.missing, [C], 'a launch not planned before the restart is not planned after it');
        recordP8Pass(store, { live: true, known, planned: A }, t + 30_000);
        r = p8CutoverReadiness(store, t + 30_000);
        assert.equal(r.p8!.streak, 2, 'A again adds nothing');
        assert.deepEqual(r.missing, [C]);
        assert.equal(r.p8!.windowBrokenBy, null);
        recordP8Pass(store, { live: true, known, planned: C }, t + 31_000);
        r = p8CutoverReadiness(store, t + 31_000);
        assert.equal(r.oldKeeperStoppable, true, r.reasons.join('; '));
        assert.deepEqual(r.missing, []);
        // A restart that left a gap longer than P8_PASS_STALE_MS breaks the window: the set starts empty.
        store.close(); store = Store.open(path);
        const late = t + 31_000 + P8_PASS_STALE_MS + 1;
        const rec = recordP8Pass(store, { live: true, known, planned: A }, late);
        assert.match(rec.windowBrokenBy!, /previous record is 120 s old/);
        assert.equal(rec.streak, 1);
        r = p8CutoverReadiness(store, late);
        assert.equal(r.oldKeeperStoppable, false);
        assert.deepEqual(r.missing, [B, C]);
        assert.match(r.reasons.join(' '), /1 of 3 Portal 8 launches planned .*not yet planned: 0x0{38}b2, 0x0{38}c3/);
    } finally { store.close(); }
});

test('B13 item 1: a stall, a closed gate and a module-gated P8 nonce each reset the set; every launch covered is stoppable', () => {
    const store = Store.open(':memory:'), t = 2_000_000, known = [A, B, C];
    try {
        recordP8Pass(store, { live: true, known, planned: A }, t);
        recordP8Pass(store, { live: true, known, planned: B }, t + 1);
        let rec = recordP8Pass(store, { live: true, known, planned: false, stall: 'no-idle-lane' }, t + 2);
        assert.equal(rec.windowBrokenBy, 'no idle crank lane');
        assert.deepEqual(p8CutoverReadiness(store, t + 2).missing, [A, B, C], 'a stall empties the set');
        recordP8Pass(store, { live: true, known, planned: A }, t + 3);
        recordP8Pass(store, { live: true, known, planned: B }, t + 4);
        rec = recordP8Pass(store, { live: false, reason: 'send.json modules.p8 is false', known, planned: false }, t + 5);
        assert.equal(rec.windowBrokenBy, 'send.json modules.p8 is false');
        assert.equal(rec.streak, 0);
        recordP8Pass(store, { live: true, known, planned: A }, t + 6);
        assert.deepEqual(p8CutoverReadiness(store, t + 6).missing, [B, C], 'a closed gate empties the set');
        recordP8Pass(store, { live: true, known, planned: B }, t + 7);
        // A P8 nonce waiting behind a closed gate: the tick that sees it clears the set.
        raiseAlert(store, nullLogger, 'module-gated:5042:0xw:8', 'critical', { module: 'p8' }, t + 8);
        rec = recordP8Pass(store, { live: true, known, planned: C }, t + 8);
        assert.equal(rec.windowBrokenBy, 'a Portal 8 nonce is module-gated');
        assert.deepEqual(p8CutoverReadiness(store, t + 8).missing, [A, B]);
        resolveAlert(store, 'module-gated:5042:0xw:8', t + 8);
        // An underfunded refusal on a planning tick: planned nothing, set cleared.
        recordP8Pass(store, { live: true, known, planned: A }, t + 9);
        rec = recordP8Pass(store, { live: true, known, planned: B, stall: 'underfunded' }, t + 10);
        assert.equal(rec.windowBrokenBy, 'a send was refused as underfunded');
        assert.deepEqual(p8CutoverReadiness(store, t + 10).missing, [A, B, C]);
        // Every launch planned once in the window, in any order, with repeats: stoppable.
        for (const [i, token] of [C, A, A, B].entries()) recordP8Pass(store, { live: true, known, planned: token }, t + 11 + i);
        const r = p8CutoverReadiness(store, t + 14);
        assert.equal(r.oldKeeperStoppable, true, r.reasons.join('; '));
        assert.equal(r.p8!.streak, 3);
        assert.equal(r.p8!.launches, 3);
        assert.equal(r.p8!.unplanned, 0);
    } finally { store.close(); }
});

test('B13 item 1: the count-based case that passed wrongly (one launch planned three times) is refused', () => {
    const store = Store.open(':memory:'), t = 3_000_000, known = [A, B, C];
    try {
        for (let i = 0; i < 3; i++) recordP8Pass(store, { live: true, known, planned: A }, t + i);
        const r = p8CutoverReadiness(store, t + 2);
        assert.equal(r.oldKeeperStoppable, false, 'three plans of A are not three launches');
        assert.equal(r.p8!.streak, 1);
        assert.deepEqual(r.missing, [B, C]);
        assert.match(r.reasons.join(' '), /1 of 3 Portal 8 launches planned with the gate open in this live window/);
    } finally { store.close(); }
});

// ---------------------------------------------------------------- item 2: reopen on a new Portal 8 launch

test('B13 item 2: a launch the registry finds after "stoppable" makes the preflight false until it is planned', () => {
    const store = Store.open(':memory:'), t = 4_000_000, known = [A, B, C];
    try {
        for (const [i, token] of known.entries()) recordP8Pass(store, { live: true, known, planned: token }, t + i);
        assert.equal(p8CutoverReadiness(store, t + 2).oldKeeperStoppable, true);
        // The P8 discovery saves the new launch into p8_launches before the next tick is recorded: missing at once.
        const launch: P8Launch = { token: D, creator: a(2), hook: a(3), escrow: a(4), locker: a(5), positionId: '1', tickStart: 0, tickBond: 200, tokenIsToken0: true, quote: a(6), payout: a(6), quoteDecimals: 6, poolId: H, burn: a(7), liquidity: a(8), lock: a(9) };
        new P8Store(store, a(20)).save(launch, 100);
        let r = p8CutoverReadiness(store, t + 3);
        assert.equal(r.oldKeeperStoppable, false);
        assert.deepEqual(r.missing, [D]);
        assert.match(r.reasons.join(' '), /3 of 4 Portal 8 launches planned .*not yet planned: 0x0{38}d4/);
        // The next tick knows four launches; the verdict stays false until D is planned.
        const four = [A, B, C, D];
        recordP8Pass(store, { live: true, known: four, planned: A }, t + 4);
        r = p8CutoverReadiness(store, t + 4);
        assert.equal(r.oldKeeperStoppable, false);
        assert.match(r.reasons.join(' '), /3 of 4 Portal 8 launches/);
        recordP8Pass(store, { live: true, known: four, planned: D }, t + 5);
        r = p8CutoverReadiness(store, t + 5);
        assert.equal(r.oldKeeperStoppable, true, r.reasons.join('; '));
        assert.deepEqual(r.missing, []);
    } finally { store.close(); }
});

test('B13 item 2: p8:launch-unplanned:<token> (warn) fires when a found launch stays unplanned for a whole pass window, resolves when planned or the window breaks', () => {
    const store = Store.open(':memory:'), t = 5_000_000, known = [A, B, C], four = [A, B, C, D];
    const window = p8PassWindowMs(4);
    assert.equal(window, 600_000, 'four launches: the 10-minute floor');
    assert.equal(p8PassWindowMs(6227), 3 * 6227 * 1000, 'three rotations of one launch per tick');
    try {
        // The window has been live a while; D is found at t + 60 s and never planned while the rotation keeps going.
        for (const [i, token] of known.entries()) recordP8Pass(store, { live: true, known, planned: token }, t + i * 1000);
        let now = t + 60_000, i = 0;
        const tick = (ms: number, planned: string) => recordP8Pass(store, { live: true, known: four, planned }, now += ms);
        tick(0, A);
        assert.equal(firing(store, P8_UNPLANNED_PREFIX + D), undefined);
        // Ticks every 30 s for 9 minutes: D's first sight is younger than one pass window, no alert.
        while (now < t + 60_000 + window - 30_000) tick(30_000, known[i++ % 3]!);
        assert.equal(firing(store, P8_UNPLANNED_PREFIX + D), undefined, 'not a whole window yet');
        tick(60_000, A);
        const alert = firing(store, P8_UNPLANNED_PREFIX + D);
        assert.ok(alert, 'unplanned for a whole pass window');
        const payload = JSON.parse(alert!.payload) as { token: string; firstSeenAt: number; passWindowMs: number; launches: number };
        assert.equal(payload.token, D);
        assert.equal(payload.firstSeenAt, t + 60_000);
        assert.equal(payload.passWindowMs, window);
        assert.equal(payload.launches, 4);
        assert.equal(store.db.get<{ severity: string }>('SELECT severity FROM alerts WHERE key=?', P8_UNPLANNED_PREFIX + D)!.severity, 'warn');
        assert.equal(p8CutoverReadiness(store, now).p8!.unplanned, 1);
        // The planned launches never alert.
        assert.equal(store.db.get<{ n: number }>("SELECT count(*) n FROM alerts WHERE key LIKE ? AND state='firing'", P8_UNPLANNED_PREFIX + '%')!.n, 1);
        // Planned at last: resolved.
        tick(1000, D);
        assert.equal(firing(store, P8_UNPLANNED_PREFIX + D), undefined);
        assert.equal(store.db.get<{ state: string }>('SELECT state FROM alerts WHERE key=?', P8_UNPLANNED_PREFIX + D)!.state, 'resolved');
        assert.equal(p8CutoverReadiness(store, now).oldKeeperStoppable, true);
        // A broken window (the gate closes) resolves a firing one: nothing can be planned until it reopens.
        const E = a(0xe5), five = [A, B, C, D, E];
        now += 1000; recordP8Pass(store, { live: true, known: five, planned: A }, now);
        for (let k = 0; k < 25; k++) recordP8Pass(store, { live: true, known: five, planned: known[k % 3]! }, now += 30_000);
        assert.ok(firing(store, P8_UNPLANNED_PREFIX + E));
        recordP8Pass(store, { live: false, reason: 'the P8 gate is closed', known: five, planned: false }, now += 1000);
        assert.equal(firing(store, P8_UNPLANNED_PREFIX + E), undefined);
        // A young window does not alert for an old launch: the window must itself be a pass window old.
        recordP8Pass(store, { live: true, known: five, planned: A }, now += 1000);
        assert.equal(firing(store, P8_UNPLANNED_PREFIX + E), undefined);
    } finally { store.close(); }
});

// ---------------------------------------------------------------- item 4: KEEPER_MAX_GAS bounded by Arc's per-transaction cap

test('B13 item 4: KEEPER_MAX_GAS above 16,777,216 (Arc per-transaction gas cap) is refused by name; the cap itself is accepted', () => {
    const base = { KEEPER_DB_PATH: '/tmp/k.sqlite', KEEPER_RPC_URLS: 'https://rpc.mainnet.arc.io', KEEPER_RPC_SEND_URLS: 'https://rpc.mainnet.arc.io', KEEPER_KEYSTORES: '/tmp/k.json', KEEPER_PASSWORD_FILE: '/tmp/p', KEEPER_MAX_GAS_PRICE_WEI: '1' };
    const problems = (env: Record<string, string>) => { try { loadConfig(env); } catch (e) { if (e instanceof ConfigError) return e.problems; throw e; } return []; };
    assert.equal(ARC_MAX_TX_GAS, 16_777_216n);
    assert.deepEqual(problems({ ...base, KEEPER_MAX_GAS: '16777217' }).filter(p => /KEEPER_MAX_GAS/.test(p)),
        ["KEEPER_MAX_GAS must be at most 16777216 (Arc's per-transaction gas cap), got 16777217"]);
    assert.deepEqual(problems({ ...base, KEEPER_MAX_GAS: '30000000' }).filter(p => /KEEPER_MAX_GAS/.test(p)),
        ["KEEPER_MAX_GAS must be at most 16777216 (Arc's per-transaction gas cap), got 30000000"]);
    assert.deepEqual(problems({ ...base, KEEPER_MAX_GAS: '16777216' }).filter(p => /KEEPER_MAX_GAS/.test(p)), []);
    assert.equal(loadConfig({ ...base, KEEPER_MAX_GAS: '16777216' }).sender!.gas.maxGas, 16_777_216n);
});

test('B13 item 4: no gas limit the keeper sets or derives can exceed the cap (planner ceiling, per-send gas with margin, P9 floor, simulator, read batches, top-ups)', async () => {
    const limits = { maxGasPriceWei: 10n, marginPct: 120, headroomPct: 100, balanceFloorWei: 0n };
    // The planner refuses a ceiling above the cap, so every derived limit is bounded by a ceiling at most the cap.
    const stub = { async request<T>(m: string, p: unknown[] = []): Promise<T> {
        if (m === 'eth_call') return '0x' as T;
        if (m === 'eth_createAccessList') return { accessList: [], gasUsed: (p as [{ data: string }])[0]!.data === '0xbig' ? '0xd00000' : '0x5208' } as T;
        if (m === 'eth_gasPrice') return '0x1' as T;
        if (m === 'eth_getBlockByNumber') return null as T;
        return '0xffffffffffff' as T; } };
    assert.throws(() => new GasPlanner(stub, { ...limits, maxGas: ARC_MAX_TX_GAS + 1n }), /above Arc's per-transaction gas cap 16777216/);
    const planner = new GasPlanner(stub, { ...limits, maxGas: ARC_MAX_TX_GAS });
    // Estimate × margin stays under the ceiling, or is refused: never above it.
    assert.equal(planner.gasFor(13_000_000n), 15_600_000n);
    assert.throws(() => planner.gasFor(14_000_000n), (e: unknown) => e instanceof GasRefusal && e.reason === 'gas-ceiling');
    const W = '0x' + '7'.repeat(40), TO = '0x' + '8'.repeat(40);
    // A P9 send's floor is the ceiling (O-15): at the cap exactly; a floor above it is refused.
    assert.equal((await planner.plan({ from: W, to: TO, data: '0x' }, { minGas: ARC_MAX_TX_GAS })).gas, ARC_MAX_TX_GAS);
    await assert.rejects(planner.plan({ from: W, to: TO, data: '0x' }, { minGas: ARC_MAX_TX_GAS + 1n }), (e: unknown) => e instanceof GasRefusal && e.reason === 'gas-ceiling');
    // A hub top-up (21,000 gross, × margin) and a large estimate whose margin would cross the cap.
    assert.equal((await planner.plan({ from: W, to: TO, data: '0x', value: 1n })).gas, 31_500n);
    await assert.rejects(planner.plan({ from: W, to: TO, data: '0xbig' }), (e: unknown) => e instanceof GasRefusal && e.reason === 'gas-ceiling');
    // The P9 simulator refuses a gas above the cap and simulates at most at it.
    assert.throws(() => new P9Simulator(stub, ARC_MAX_TX_GAS + 1n), /above Arc's per-transaction gas cap/);
    assert.equal(new P9Simulator(stub, ARC_MAX_TX_GAS).maxGas, ARC_MAX_TX_GAS);
    // Multicall3 read batches are eth_calls, never signed: they keep the 30,000,000 the recorded Arc censuses replay
    // (test/p6p7.test.ts "recorded 3323 real launches replay every read offline at the exact pin"); the cap bounds signed gas.
    let gas: string | undefined;
    const reads = new MulticallReader({ async request(m: string, p: unknown[]) { gas = (p[0] as { gas: string }).gas; return encodeFunctionResult({ abi: AGGREGATE3, functionName: 'aggregate3', result: [{ success: true, returnData: '0x' }] }); } }, W as Address);
    await reads.read([{ target: TO as Address, data: '0x' }], 1);
    assert.equal(gas, MULTICALL_READ_GAS);
    assert.equal(BigInt(MULTICALL_READ_GAS), 30_000_000n);
    // The processes' default simulator gas (no sender config) is the cap, and the rehearsal lane's too.
    for (const file of ['src/processes/crank.ts', 'src/processes/holder.ts']) assert.match(readFileSync(join(root, file), 'utf8'), /maxGas: cfg\.sender\?\.gas\.maxGas \?\? ARC_MAX_TX_GAS/);
    assert.doesNotMatch(readFileSync(join(root, 'scripts', 'rehearse-p9.ts'), 'utf8'), /30000000n/);
});

// ---------------------------------------------------------------- item 5: a blocklisted escrow or recipient (AR-5)

/** Circle's FiatToken revert, bubbled raw by SafeERC20 through the Portal 9 call: what eth_simulateV1 answers in `calls[0].error`. */
const BLOCKLIST_MESSAGE = 'Blacklistable: account is blacklisted';
const BLOCKLIST_DATA = encodeErrorResult({ abi: [parseAbiItem('error Error(string)')], errorName: 'Error', args: [BLOCKLIST_MESSAGE] });
const BLOCKLIST_ERROR = { code: 3, message: `execution reverted: ${BLOCKLIST_MESSAGE}`, data: BLOCKLIST_DATA };

test('B13 item 5: the wrapped USDC blocklist revert inside a Portal 9 simulation decodes as AR-5; other reverts do not', async () => {
    // Through the real simulator: the revert text it keeps on the receipt is what ar5Revert reads.
    const W = a(0x99), EX = a(3);
    const rpc = { async request<T>(m: string): Promise<T> {
        if (m === 'eth_getBlockByNumber') return { timestamp: '0x64' } as T;
        return [{ number: '0xb', calls: [{ status: '0x0', error: BLOCKLIST_ERROR }] }] as T; } };
    const receipt = await new P9Simulator(rpc, 1_000_000n).simulate({ module: 'p9', kind: 'crankBuy', to: EX, data: '0x', targets: ['t'], proof: [] }, W, 10n);
    assert.equal(receipt.status, '0x0');
    assert.deepEqual(ar5Revert(receipt.revert), { message: BLOCKLIST_MESSAGE });
    assert.match(receipt.revert!, /"error":"Error\(Blacklistable: account is blacklisted\)"/);
    // The eth_call fallback keeps only the message: still named.
    assert.deepEqual(ar5Revert(revertText({ code: 3, message: `execution reverted: ${BLOCKLIST_MESSAGE}` })), { message: BLOCKLIST_MESSAGE });
    // A line custom error, a data-less revert, a panic, no revert: not AR-5.
    assert.equal(ar5Revert(revertText({ code: 3, message: 'execution reverted', data: '0x' + 'ab'.repeat(4) })), undefined);
    assert.equal(ar5Revert(revertText({ code: -32000, message: 'execution reverted' })), undefined);
    assert.equal(ar5Revert(revertText({ code: 3, message: 'execution reverted', data: encodeErrorResult({ abi: [parseAbiItem('error Error(string)')], errorName: 'Error', args: ['BudgetExceeded'] }) })), undefined);
    assert.equal(ar5Revert(undefined), undefined);
    // The parties of each payout kind: where the quote moves from, and to whom.
    const l: P9Launch = { token: a(0x101), hook: a(0x201), escrow: a(0x301), locker: a(0x401), quote: a(6), poolId: H, positionId: 1n, tickStart: -1, tickBond: 1, tokenIsToken0: true };
    const ROUTER = a(10);
    assert.deepEqual(ar5Parties(p9Action('crankBuy', EX, [l.token], `${l.token}:crankBuy`, { token: l.token }), l, ROUTER), { leg: 'burn', from: l.escrow, to: EX });
    assert.deepEqual(ar5Parties(p9Action('claimDividendsFor', l.escrow, [a(30)], `${l.token}:dividend:${a(30)}`, { holder: a(30), caller: W }), l, ROUTER), { leg: 'dividend', from: l.escrow, to: a(30) });
    assert.deepEqual(ar5Parties(p9Action('claimCreatorLeg', l.escrow, [1n, 0n], `${l.token}:creator:1:0`, { token: l.token, leg: 0n, payee: a(20), caller: W }), l, ROUTER), { leg: 'creator', from: l.escrow, to: a(20) });
    assert.deepEqual(ar5Parties(p9Action('pushTreasury', l.escrow, [], `${l.token}:treasury`, {}), l, ROUTER), { leg: 'treasury', from: l.escrow, to: ROUTER });
    assert.deepEqual(ar5Parties(p9Action('withdraw', ROUTER, [1, l.quote], `router:withdraw:1:${l.quote}`, { leg: 1, token: l.quote }), l, ROUTER), { leg: 'router:1', from: ROUTER, to: null });
});

/** The simulated Portal 9 of test/audit/c-crank.test.ts, with a simulator that answers per target and an isBlacklisted read. */
function ar5Rig(blocked: Set<string>) {
    const PORTAL = a(9), W = a(99), EX = a(3), ROUTER = a(10);
    const L = (n: number): P9Launch => ({ token: a(0x100 + n), hook: a(0x200 + n), escrow: a(0x300 + n), locker: a(0x400 + n), quote: a(6), poolId: ('0x' + n.toString(16).padStart(64, '0')) as Hex, positionId: BigInt(n), tickStart: -1, tickBond: 1, tokenIsToken0: true });
    const registry = [L(1), L(2)];
    const s = Store.open(':memory:'), store = new P9Store(s);
    const SEL = toFunctionSelector('isBlacklisted(address)');
    const reader = new P9Reader({ async request<T>(method: string, params: unknown[] = []): Promise<T> {
        const call = params[0] as { data?: string } | undefined;
        if (method === 'eth_call' && call?.data?.startsWith(SEL)) {
            const who = ('0x' + call.data.slice(-40)).toLowerCase();
            return ('0x' + (blocked.has(who) ? '1' : '0').padStart(64, '0')) as T;
        }
        return (method === 'eth_call' ? '0x' + '00'.repeat(32) : '0x0') as T; } }, PORTAL);
    reader.call = async <T>(...[contract, , name]: Parameters<P9Reader['call']>): Promise<T> => {
        if (name === 'launchCount') return BigInt(registry.length) as T;
        if (contract === 'TakeoverDesk' && name === 'pendingOf') return [] as T;
        if (name === 'legOwed') return [a(20), 10000, 10n] as T;
        if (name === 'epochInfo') return [0, 10n, [a(20)], [10000]] as T;
        return ({ creatorOfRecord: a(22), payeesOf: [a(20)], currentEpoch: 2n, isExcluded: false, pendingOf: 10n,
            launchState: [0n, 0, 0, 0], bucketState: [0, 0, 0, 0n], bucketLevelsNow: [0n, 0n, 0n, 0n], laneBudget: 0n, minCrankRaw: 1n,
            owedTreasury: 0n, poolForfeitOwed: 0n, dividendSurplusOwed: 0n, poolManager: a(15), allocated: 0n, kind: 0, pending: 0n, routerFeesOwed: 0n } as Record<string, unknown>)[name] as T;
    };
    reader.discover = async (block, start = 0n, limit = 100) => ({ status: 'configured' as const, total: BigInt(registry.length), next: BigInt(Math.min(registry.length, Number(start) + limit)), launches: registry.slice(Number(start), Number(start) + limit), block });
    const simulated: string[] = [];
    const reverting = new Set<string>();
    const planner = new P9Planner(reader, store, { executor: EX, router: ROUTER, creatorRegistry: a(11), desk: a(12), lineControl: a(13), quoteRegistry: a(14) }, [W],
        { floorRaw: { [a(6)]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 },
        { async simulate(action) {
            simulated.push(action.targets[0]!);
            if (reverting.has(action.targets[0]!)) return { status: '0x0', blockNumber: '0xb', logs: [], revert: revertText(BLOCKLIST_ERROR) };
            // Proved: the action's own proving event (a minimal receipt the verifier accepts for a dividend claim).
            return { status: '0x1', blockNumber: '0xb', logs: proofLogs(action) };
        } });
    const m = new P9Module(planner);
    m.header = async (b: bigint) => ({ hash: ('0x' + '1'.padStart(32, '0') + b.toString(16).padStart(32, '0')) as Hex, timestamp: '0x64' });
    return { registry, s, store, m, planner, simulated, reverting, W, EX, ROUTER };
}
/** A receipt log proving `action` (DividendClaimed for a dividend push; the other kinds here never prove). */
function proofLogs(action: { kind: string; to: string; proof: { semantic?: string }[] }) {
    if (action.kind !== 'claimDividendsFor') return [];
    const d = JSON.parse(action.proof[0]!.semantic!) as { match: { holder: string; caller: string } };
    const abi = event('Escrow', 'DividendClaimed');
    const args: Record<string, unknown> = { holder: d.match.holder, caller: d.match.caller, amount: 10n, amountQuote: 10n, quote: 10n, paid: 10n, token: a(0x101) };
    return [{ address: action.to, topics: encodeEventTopics({ abi: [abi], eventName: abi.name, args }) as string[], data: encodeAbiParameters(abi.inputs.filter(i => !i.indexed), abi.inputs.filter(i => !i.indexed).map(i => args[i.name!])) }];
}

test('B13 item 5: a blocklisted holder\'s dividend push is alerted once as p9:ar-5:<target> with the token, leg and addresses, held an hour, never sent; the next pass does not simulate it', async () => {
    const HOLDER = a(0x30), OTHER = a(0x31);
    const r = ar5Rig(new Set([HOLDER]));
    const l = r.registry[0]!, target = `${l.token}:dividend:${HOLDER}`;
    try {
        await r.m.discover(100n);
        r.store.store.db.run('INSERT INTO holders(source,holder,share,changed_block,updated_at) VALUES(?,?,?,?,?),(?,?,?,?,?)', l.token, HOLDER, '0', 1, 1, l.token, OTHER, '0', 1, 1);
        r.reverting.add(target);
        const first = await r.m.plan(l, r.W, 101n);
        assert.deepEqual(first.refused.filter(x => x.target === target), [{ target, reason: `AR-5: blocklisted (${BLOCKLIST_MESSAGE})` }]);
        assert.ok(first.refused.every(x => x.target === target || !/AR-5/.test(x.reason)), 'only that target is AR-5');
        assert.deepEqual(first.actions.map(x => x.targets[0]), [`${l.token}:dividend:${OTHER}`], 'nobody else\'s payout is affected');
        assert.deepEqual(first.held, []);
        const alert = r.s.db.get<{ severity: string; payload: string; count: number }>("SELECT severity,payload,count FROM alerts WHERE key=? AND state='firing'", `p9:ar-5:${target}`);
        assert.ok(alert, 'the named alert');
        assert.equal(alert!.severity, 'warn');
        const payload = JSON.parse(alert!.payload) as Record<string, unknown>;
        assert.equal(payload.token, l.token);
        assert.equal(payload.leg, 'dividend');
        assert.equal(payload.from, l.escrow);
        assert.equal(payload.to, HOLDER);
        assert.deepEqual(payload.blocklisted, [HOLDER], 'the quote\'s isBlacklisted names the recipient, not the escrow');
        assert.equal(payload.revert, BLOCKLIST_MESSAGE);
        assert.equal(payload.retryBlock, (101n + AR5_HOLD_BLOCKS).toString());
        assert.ok(ar5Held(r.s, target, 101n + AR5_HOLD_BLOCKS - 1n));
        assert.ok(!ar5Held(r.s, target, 101n + AR5_HOLD_BLOCKS));
        // No retry storm: the next passes neither simulate nor refuse the held target (so no p9:refusing backoff either).
        r.simulated.length = 0;
        const second = await r.m.plan(l, r.W, 102n);
        assert.deepEqual(second.held, [target]);
        assert.deepEqual(second.refused.filter(x => x.target === target), [], 'a held target is not refused (no p9:refusing backoff for it)');
        assert.ok(!r.simulated.includes(target), 'held: not simulated');
        assert.ok(r.simulated.includes(`${l.token}:dividend:${OTHER}`));
        assert.equal(r.s.db.get<{ count: number }>('SELECT count FROM alerts WHERE key=?', `p9:ar-5:${target}`)!.count, 1, 'alerted once');
        // After the hold: simulated again; still blocklisted re-raises the same condition (count 2, no new row).
        r.simulated.length = 0;
        const third = await r.m.plan(l, r.W, 101n + AR5_HOLD_BLOCKS);
        assert.ok(r.simulated.includes(target));
        assert.equal(third.refused.filter(x => x.target === target).length, 1);
        assert.equal(r.s.db.get<{ count: number }>('SELECT count FROM alerts WHERE key=?', `p9:ar-5:${target}`)!.count, 2);
        // Unblocked: the simulation proves, the hold clears and the alert resolves.
        r.reverting.delete(target);
        const fourth = await r.m.plan(l, r.W, 101n + 2n * AR5_HOLD_BLOCKS);
        assert.ok(fourth.actions.some(x => x.targets[0] === target));
        assert.equal(r.s.db.get<{ state: string }>('SELECT state FROM alerts WHERE key=?', `p9:ar-5:${target}`)!.state, 'resolved');
        assert.ok(!ar5Held(r.s, target, 0n));
    } finally { r.s.close(); }
});

test('B13 item 5: a blocklisted escrow (its cranks revert inside drawBudget) holds that crank group an hour with the alert, not the SIM-FAIL streak and reverted:<token>:<group>', async () => {
    const r = ar5Rig(new Set());
    const l = r.registry[1]!, target = `${l.token}:crankBuy`;
    const blocked = new Set([l.escrow]);
    try {
        await r.m.discover(100n);
        // The BUY group is due with budget: the planner simulates crankBuy, which reverts on the escrow's blocklist.
        const original = r.planner.reader.state.bind(r.planner.reader);
        r.planner.reader.state = async (executor, launch, block) => {
            const st = await original(executor, launch, block);
            return { ...st, budgets: { ...st.budgets, burn: 100n }, launchState: [0n, 0, 0, 0] as const, minCrankRaw: 1n, bucketLevelsNow: [10n, 10n, 100n, 100n] as const };
        };
        r.reverting.add(target);
        // The quote's isBlacklisted answers true for the escrow.
        r.planner.blocklisted = async (_q, addresses) => addresses.filter((x): x is Address => x !== null && blocked.has(x));
        const cranks = await r.planner.cranks(l, r.W, 200n);
        assert.deepEqual(cranks, []);
        const group = r.s.db.get<{ next_block: number; reason: string }>('SELECT next_block,reason FROM p9_groups WHERE token=? AND group_id=0', l.token)!;
        assert.equal(BigInt(group.next_block), 200n + AR5_HOLD_BLOCKS);
        assert.match(group.reason, /^AR-5: blocklisted \(Blacklistable/);
        const payload = JSON.parse(r.s.db.get<{ payload: string }>("SELECT payload FROM alerts WHERE key=? AND state='firing'", `p9:ar-5:${target}`)!.payload) as Record<string, unknown>;
        assert.equal(payload.leg, 'burn');
        assert.equal(payload.from, l.escrow);
        assert.equal(payload.to, r.EX);
        assert.deepEqual(payload.blocklisted, [l.escrow]);
        assert.equal(r.s.db.get("SELECT 1 FROM alerts WHERE key=?", `reverted:${l.token}:0`), undefined, 'not an unexplained revert');
        assert.equal(r.s.db.get("SELECT 1 FROM keeper_runtime WHERE key=?", `p9:crank-simfail:${l.token}:0`), undefined, 'no SIM-FAIL streak');
        // Not due again until the hold ends: the group is skipped without a simulation.
        r.simulated.length = 0;
        assert.deepEqual(await r.planner.cranks(l, r.W, 201n), []);
        assert.deepEqual(r.simulated, []);
    } finally { r.s.close(); }
});

// ---------------------------------------------------------------- item 6: a refused duplicate crank

test('B13 item 6: a redeploy overlap: the second crank waits for the leases without writing a heartbeat, a start or an alert; a duplicate past two TTLs is alerted once; a lapsed holder does not hold it', async () => {
    const store = Store.open(':memory:'), chainId = 5042, W = a(0x51), V = a(0x52);
    let t = 10_000_000;
    const now = () => t;
    try {
        // The live crank: a running heartbeat and a start of its own, and W's lease.
        store.heartbeat('keeper-crank', 4242, t - 5_000, { phase: 'running' });
        setRuntime(store, 'crank:starts', [t - 100_000], t - 100_000);
        const live = new WalletLease(store, chainId, W, { ttlMs: 60_000, now });
        live.acquire();
        let polls = 0;
        const sleep = async (ms: number) => { t += ms; polls++; if (polls === 3) live.release(); };
        const r = await awaitLeasesFree(store, nullLogger, { process: 'crank', chainId, wallets: [W, V], ttlMs: 60_000, signal: new AbortController().signal, now, sleep });
        assert.deepEqual(r, { waitedMs: 3_000, aborted: false, polls: 3 });
        // Nothing the health check reads was touched: the live crank's heartbeat and starts are its own; no alert.
        assert.deepEqual(store.db.all("SELECT process,pid,at FROM heartbeats").map(r => ({ ...r })), [{ process: 'keeper-crank', pid: 4242, at: t - 5_000 - 3_000 }]);
        assert.deepEqual(getRuntime(store, 'crank:starts'), [t - 100_000 - 3_000]);
        assert.equal(store.db.get("SELECT 1 FROM alerts WHERE key='crank-duplicate'"), undefined);
        assert.equal(getRuntime(store, leaseWaitKey('crank')), undefined, 'the wait marker is removed once free');
        assert.equal(status(store, ['keeper-crank'], t).heartbeat[0]!.healthy, true, 'the live crank stays healthy');
        // A duplicate that outlasts two TTLs (two services on one store): one warn alert, re-raised never, resolved when free.
        live.acquire();
        const abort = new AbortController();
        polls = 0;
        // The other process keeps renewing its lease (it is alive); the clock runs 30 s per poll.
        const slow = async (ms: number) => { t += ms * 30; live.renew(); polls++; if (polls === 10) abort.abort(); };
        const d = await awaitLeasesFree(store, nullLogger, { process: 'crank', chainId, wallets: [W, V], ttlMs: 60_000, signal: abort.signal, now, sleep: slow });
        assert.equal(d.aborted, true);
        assert.ok(d.waitedMs >= 120_000);
        const alert = store.db.get<{ severity: string; count: number; payload: string }>("SELECT severity,count,payload FROM alerts WHERE key='crank-duplicate' AND state='firing'");
        assert.ok(alert);
        assert.equal(alert!.severity, 'warn');
        assert.equal(alert!.count, 1, 'alerted once, not per attempt');
        const payload = JSON.parse(alert!.payload) as { wallets: string[]; holders: { wallet: string; pid: number }[] };
        assert.deepEqual(payload.wallets, [W]);
        assert.equal(payload.holders[0]!.pid, process.pid);
        assert.deepEqual(store.db.all("SELECT process,pid FROM heartbeats").map(r => ({ ...r })), [{ process: 'keeper-crank', pid: 4242 }], 'still only the live crank');
        // Free again: the next wait returns at once and resolves the alert; a lapsed heartbeat (a dead holder) never holds.
        live.release();
        assert.equal((await awaitLeasesFree(store, nullLogger, { process: 'crank', chainId, wallets: [W, V], ttlMs: 60_000, signal: new AbortController().signal, now, sleep })).polls, 0);
        assert.equal(store.db.get<{ state: string }>("SELECT state FROM alerts WHERE key='crank-duplicate'")!.state, 'resolved');
        live.acquire();
        t += 60_001;
        assert.equal((await awaitLeasesFree(store, nullLogger, { process: 'holder', chainId, wallets: [W], ttlMs: 60_000, signal: new AbortController().signal, now, sleep })).polls, 0, 'TTL lapsed: the lane takes it at open');
    } finally { store.close(); }
});

test('B13 item 6: the crank and the holder wait for their wallets\' leases before any heartbeat, start or progress marker is written', () => {
    const crank = readFileSync(join(root, 'src', 'processes', 'crank.ts'), 'utf8');
    const wait = crank.indexOf('await awaitLeasesFree(store, log, { process: "crank"');
    assert.ok(wait > 0);
    assert.ok(wait < crank.indexOf('setRuntime(store, "crank:starts"'), 'before the start is recorded');
    assert.ok(wait < crank.indexOf('heartbeat(store, "keeper-crank", fatal, 30_000, { phase: "boot" })'), 'before the boot heartbeat');
    assert.ok(crank.indexOf('onShutdownSignals(() => controller.abort(), log)') < wait, 'a SIGTERM while waiting ends the wait');
    assert.match(crank, /if \(wait\.aborted\) \{ store\.close\(\); process\.exit\(0\); \}/);
    const holder = readFileSync(join(root, 'src', 'processes', 'holder.ts'), 'utf8');
    const hw = holder.indexOf("await awaitLeasesFree(store, log, { process: 'holder'");
    assert.ok(hw > 0 && hw < holder.indexOf("heartbeat(store, 'keeper-holder'"));
    // A real second sender is still the lane's on-chain verdict (nothing here touches it): the key is unchanged.
    assert.match(readFileSync(join(root, 'src', 'core', 'sender', 'index.ts'), 'utf8'), /return `second-sender:\$\{this\.#d\.journal\.chainId\}:\$\{this\.wallet\}`;/);
});

// ---------------------------------------------------------------- item 7: /healthz and /status never scan the journal

/** A large synthetic journal: many wallets, every state, verdicts only on included rows (the table's CHECK), spread in time. */
function syntheticJournal(store: Store, rows: number, now: number) {
    const wallets = Array.from({ length: 6 }, (_, i) => a(0x700 + i));
    const states = ['included', 'included', 'included', 'dropped', 'replaced', 'pending'] as const;
    const verdicts = ['proved', 'proved', 'no-proof', 'reverted', 'partial'] as const;
    store.tx(db => {
        for (let i = 0; i < rows; i++) {
            const state = states[i % states.length]!, wallet = wallets[i % wallets.length]!;
            const verdict = state === 'included' ? verdicts[i % verdicts.length]! : null;
            const updated = now - ((i * 7919) % 3_600_000);
            db.run(`INSERT INTO tx_journal (chain_id,wallet,nonce,hash,raw,targets,state,block,created_at,updated_at,module,kind,action_id,to_addr,calldata,gas,gas_price,proof,out,send_status,broadcasts,receipt_status,verdict,replaced_by,settled)
                VALUES (5042,?,?,?,'0x','[]',?,?,?,?,'p9','crankBuy',?,?,'0x',21000,'1','[]',?,'accepted',1,?,?,?,1)`,
                wallet, i, '0x' + i.toString(16).padStart(64, '0'), state, state === 'included' ? 100 + i : null, updated - 1, updated,
                `act-${i}`, a(3), state === 'dropped' ? 0 : 1, state === 'included' ? 1 : null, verdict, state === 'replaced' ? '0x' + 'ee'.repeat(32) : null);
            if (i % 3 === 0) db.run('INSERT INTO keeper_runtime(key,value,at) VALUES(?,?,?)', `p9:receipt:${i}`, 'true', updated);
        }
    });
    return wallets;
}
/** What the pre-B13 status() computed, as literal SQL: the comparison baseline. */
const OLD_SQL = {
    recent: "SELECT count(*) total,coalesce(sum(verdict='proved'),0) proved FROM tx_journal WHERE updated_at>=? AND state IN ('included','dropped','replaced')",
    lastProved: "SELECT max(updated_at) at FROM tx_journal WHERE verdict='proved'",
    sends: "SELECT wallet,count(*) attempts,coalesce(sum(verdict='proved'),0) proved FROM tx_journal GROUP BY wallet",
    v4Pools: "SELECT value FROM keeper_runtime WHERE key LIKE 'p9:v4-pools:%' ORDER BY key",
};
const plan = (store: Store, sql: string, params: (string | number)[] = []) => store.db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, ...params).map(r => r.detail);

test('B13 item 7: on a 30,000-row journal /status answers from indexes and trigger-kept counters, identical to the old scans; /healthz never touches the journal', () => {
    const store = Store.open(':memory:'), now = 20_000_000;
    try {
        const wallets = syntheticJournal(store, 30_000, now);
        setRuntime(store, 'p9:v4-pools:' + a(90), { manager: a(90), caughtUp: true }, now);
        setRuntime(store, 'p9:v4-pools-other', { not: 'a pool stream' }, now);
        store.heartbeat('keeper-crank', 1, now, { phase: 'running' }); store.heartbeat('keeper-api', 2, now);
        recordSnapshot(store, { portals: [], wallets: [], dailyBurnUsd: null }, now);
        const plain = <T>(rows: T[]) => rows.map(r => ({ ...r }));
        // Outputs identical to the scans.
        const s = status(store, undefined, now);
        const old = store.db.get<{ total: number; proved: number }>(OLD_SQL.recent, now - 600_000)!;
        assert.equal(s.resolved10m, old.total);
        assert.equal(s.successRate10m, old.proved / old.total);
        assert.ok(old.total > 1000, 'the window holds thousands of rows');
        assert.equal(s.lastSuccessfulSendAt, store.db.get<{ at: number }>(OLD_SQL.lastProved)!.at);
        assert.deepEqual(plain(s.sends), plain(store.db.all(OLD_SQL.sends)));
        assert.equal(s.sends.length, wallets.length);
        assert.deepEqual(s.v4Pools, store.db.all<{ value: string }>(OLD_SQL.v4Pools).map(r => JSON.parse(r.value)));
        assert.equal(s.v4Pools.length, 1);
        // The counters follow every write path: an inclusion (verdict set), a demotion (verdict cleared), retention's delete.
        store.db.run("UPDATE tx_journal SET state='included',block=5,receipt_status=1,verdict='proved',updated_at=? WHERE state='pending' AND wallet=?", now, wallets[0]!);
        store.db.run("UPDATE tx_journal SET state='replaced',replaced_by='0xab',block=NULL,receipt_status=NULL,verdict=NULL WHERE verdict='no-proof' AND wallet=?", wallets[1]!);
        store.db.run("DELETE FROM tx_journal WHERE wallet=? AND nonce<3000", wallets[2]!);
        store.db.run("DELETE FROM tx_journal WHERE wallet=?", wallets[3]!);
        store.db.run("UPDATE tx_journal SET wallet=? WHERE wallet=? AND nonce<600", wallets[5]!, wallets[4]!);
        assert.deepEqual(plain(status(store, undefined, now).sends), plain(store.db.all(OLD_SQL.sends)));
        assert.equal(status(store, undefined, now).lastSuccessfulSendAt, now);
        // The query plans: no scan of tx_journal or keeper_runtime (the stats table and the alerts index are bounded).
        for (const [name, sql] of Object.entries(STATUS_SQL)) {
            const lines = plan(store, sql, name === 'recent' ? [now - 600_000, now - 600_000, now - 600_000] : []);
            assert.ok(lines.length > 0, name);
            for (const line of lines) assert.doesNotMatch(line, /SCAN (tx_journal|keeper_runtime)\b(?!_wallet_stats)/, `${name}: ${line}`);
            if (name !== 'sends') assert.ok(lines.some(l => /USING (COVERING )?INDEX|USING PRIMARY KEY|SEARCH/.test(l)), `${name}: ${lines.join(' | ')}`);
        }
        const recentPlan = plan(store, STATUS_SQL.recent, [now - 600_000, now - 600_000, now - 600_000]).join(' ');
        for (const index of ['tx_journal_included_at', 'tx_journal_dropped_at', 'tx_journal_replaced_at']) assert.match(recentPlan, new RegExp(index));
        assert.match(plan(store, STATUS_SQL.lastProved).join(' '), /tx_journal_proved_updated/);
        // The old queries did scan (the reason for the item), on the same store.
        assert.ok(plan(store, OLD_SQL.sends).some(l => /SCAN tx_journal\b/.test(l)));
        assert.ok(plan(store, OLD_SQL.lastProved).every(l => !/USING (COVERING )?INDEX/.test(l)), 'the old last-proved read used no index');
        // /healthz: health() reads heartbeats and keeper_runtime keys only; its output is the status's health fields.
        const seen: string[] = [];
        const db = store.db, get = db.get.bind(db), all = db.all.bind(db);
        db.get = ((sql: string, ...p: unknown[]) => { seen.push(sql); return get(sql, ...(p as never[])); }) as typeof db.get;
        db.all = ((sql: string, ...p: unknown[]) => { seen.push(sql); return all(sql, ...(p as never[])); }) as typeof db.all;
        const h = health(store, undefined, now);
        db.get = get; db.all = all;
        assert.ok(seen.length > 0 && seen.every(q => !/tx_journal|alerts\b/.test(q)), seen.join('\n'));
        assert.ok(seen.every(q => !/LIKE/.test(q)), 'no LIKE scan');
        const full = status(store, undefined, now);
        assert.deepEqual({ healthy: h.healthy, unhealthy: h.unhealthy, heartbeat: h.heartbeat }, { healthy: full.healthy, unhealthy: full.unhealthy, heartbeat: full.heartbeat });
        assert.equal(h.healthy, true);
        // A bound in practice: 200 /status reads on this journal, well under a second on this machine (the scans were the item).
        const t0 = performance.now();
        for (let i = 0; i < 200; i++) status(store, undefined, now);
        const ms = performance.now() - t0;
        assert.ok(ms < 5_000, `200 status reads took ${ms.toFixed(0)} ms`);
    } finally { store.close(); }
});

test('B13 item 7: /healthz is served by health() and /status by status(), both bodies as before', async () => {
    const store = Store.open(':memory:'), token = 'x'.repeat(32);
    const server = apiServer(store, token, ['keeper-api']);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = (server.address() as { port: number }).port;
    const get = async (path: string) => { const r = await fetch(`http://127.0.0.1:${port}${path}`, { headers: { authorization: `Bearer ${token}` } }); return { status: r.status, body: await r.json() as Record<string, unknown> }; };
    try {
        store.heartbeat('keeper-api', 2, Date.now());
        const healthz = await get('/healthz');
        assert.equal(healthz.status, 200);
        assert.deepEqual(Object.keys(healthz.body).sort(), ['healthy', 'heartbeat', 'unhealthy']);
        const full = await get('/status');
        assert.equal(full.status, 200);
        for (const key of ['sends', 'successRate10m', 'resolved10m', 'lastSuccessfulSendAt', 'v4Pools', 'alerts', 'alertsFiring', 'portals', 'wallets', 'c9', 'ledger']) assert.ok(key in full.body, key);
        assert.deepEqual(full.body.heartbeat, healthz.body.heartbeat);
    } finally { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); store.close(); }
});

// ---------------------------------------------------------------- item 8: the holder's lease on a redeploy during an RPC outage

test('B13 item 8: a shutdown during an RPC outage releases the lane\'s lease at once (before the loops drain), raises no lease-lost, and the closed lane signs nothing', async () => {
    const chain = new SimChain(), ep = new SimEndpoint('https://b13.sim', chain), clock = new FakeClock();
    const rig = await Rig.open({ chainId: SIM_CHAIN_ID, transport: simNet(ep), urls: [{ url: ep.url, canSend: true }], now: clock.now, sleep: clock.sleep });
    try {
        const lane = await rig.lane(0);
        lane.startLeaseRenewal();
        const leases = () => rig.store.db.get<{ n: number }>('SELECT count(*) n FROM wallet_leases')!.n;
        assert.equal(leases(), 1);
        // The outage: every read answers 502. A loop (as the holder's holder-scan) is stuck in an RPC call when the signal comes.
        ep.faults.read5xx = 1;
        const abort = new AbortController();
        let loopEnded = false, workStarted = false;
        const running = loop('holder-scan', async () => { workStarted = true; await rig.pool.blockNumber(); }, 1000, abort.signal, nullLogger).then(() => { loopEnded = true; });
        while (!workStarted) await new Promise(r => setImmediate(r));
        // The holder's and the crank's signal handler: abort the loops AND release the leases, in that order, at once.
        const lanes = [lane];
        const onSignal = () => { abort.abort(); for (const l of lanes) l.close(); };
        onSignal();
        assert.equal(leases(), 0, 'released on the signal, not after the drain');
        assert.equal(loopEnded, false, 'the loop is still inside its failing RPC call');
        assert.equal(lane.closed, true);
        await running;
        assert.equal(loopEnded, true);
        // Nothing alerts the release as a loss, nothing signs, nothing renews.
        assert.equal(rig.store.db.get("SELECT 1 FROM alerts WHERE key LIKE 'lease-lost:%'"), undefined);
        const refused = await lane.submit({ module: 'p6p7', kind: 'collect', to: WORK, data: workData(workId(1)), targets: ['t1'], proof: [{ target: 't1', address: WORK, topic0: DONE_TOPIC }] });
        assert.deepEqual(refused, { status: 'refused', reason: 'lease-lost', detail: 'the lane is closed: its lease was released at shutdown' });
        assert.deepEqual(await lane.tick(), { pending: 0, halted: undefined });
        clock.advance(120_000);
        lane.startLeaseRenewal();
        assert.equal(leases(), 0, 'a closed lane never re-takes its lease');
        assert.equal(rig.store.db.get("SELECT 1 FROM alerts WHERE key LIKE 'lease-lost:%'"), undefined);
        lane.close();
        // The next container's lane takes the wallet immediately, with no TTL to wait out.
        const next = new WalletLease(rig.store, SIM_CHAIN_ID, lane.wallet, { ttlMs: 60_000, now: clock.now });
        next.acquire();
        assert.equal(next.held(), true);
        next.release();
    } finally { rig.close(); }
});

test('B13 item 8: the crank and the holder release their leases in the shutdown signal handler itself', () => {
    const crank = readFileSync(join(root, 'src', 'processes', 'crank.ts'), 'utf8');
    assert.match(crank, /onShutdownSignals\(\(\) => \{ controller\.abort\(\); releaseAll\(\); \}, log\);/);
    assert.ok(crank.indexOf('const lanes: Lane[] = [];') < crank.indexOf('onShutdownSignals('), 'the lanes exist before the handler can run');
    const holder = readFileSync(join(root, 'src', 'processes', 'holder.ts'), 'utf8');
    assert.match(holder, /onShutdownSignals\(\(\) => \{ abort\.abort\(\); releaseAll\(\); \}, log\);/);
    assert.ok(holder.indexOf('const lanes: Lane[] = [];') < holder.indexOf('onShutdownSignals('));
});

// ---------------------------------------------------------------- item 9: a front-run crank skip

/** A P9 crank receipt: Cranked (proved) or CrankSkipped with a reason (explained), from the executor. */
function crankReceipt(token: Address, executor: Address, kind: 'crankBuy' | 'crankLiquidity', outcome: 'cranked' | number, block: number): ReceiptLike {
    const group = kind === 'crankBuy' ? 0 : 1;
    const abi = outcome === 'cranked' ? event('LaneExecutor', 'Cranked') : event('LaneExecutor', 'CrankSkipped');
    const args: Record<string, unknown> = outcome === 'cranked'
        ? { token, group, refTick: 0, anchorTickUp: 0, bucketCharge: 5n, bucketLevel: 5n }
        : { token, group, reason: outcome };
    const log = { address: executor, topics: encodeEventTopics({ abi: [abi], eventName: abi.name, args }) as string[], data: encodeAbiParameters(abi.inputs.filter(i => !i.indexed), abi.inputs.filter(i => !i.indexed).map(i => args[i.name!])) };
    return { status: '0x1', blockNumber: '0x' + block.toString(16), logs: [log] };
}

test('B13 item 9: a skipped crank is not a silent no-op: a single skip raises nothing, a run of skips raises skip-run:p9:<target> at the configured threshold, a proved crank clears it', async () => {
    const chain = new SimChain(), ep = new SimEndpoint('https://b13skip.sim', chain), clock = new FakeClock();
    const TOKEN = a(0x101), EX = a(3);
    // The lane's P9 verifier is the real one; the receipt the chain gives back is chosen per send.
    let outcome: 'cranked' | number = 1;
    let block = 100;
    const rig = await Rig.open({ chainId: SIM_CHAIN_ID, transport: simNet(ep), urls: [{ url: ep.url, canSend: true }], now: clock.now, sleep: clock.sleep, lane: { skipRunAlert: 3 } });
    try {
        const lane = await rig.lane(0, { semanticVerifiers: { p9: { validate() { /* any */ }, async preflight() { /* the final-gas simulation passes */ },
            verify: (rc, proof, kind) => verifyP9({ ...rc, ...crankReceipt(TOKEN, EX, kind as 'crankBuy', outcome, ++block) }, proof, kind) } } });
        const action = p9Action('crankBuy', EX, [TOKEN], `${TOKEN}:crankBuy`, { token: TOKEN });
        const send = async () => {
            const r = await lane.submit({ ...action, to: WORK, data: workData(workId(block + 1)) });
            assert.equal(r.status, 'submitted', JSON.stringify(r));
            chain.mine(); await lane.tick(); chain.mine(); await lane.tick();
        };
        const key = `skip-run:p9:${TOKEN}:crankBuy`;
        const firingKey = (k: string) => rig.store.db.get<{ payload: string; count: number }>("SELECT payload,count FROM alerts WHERE key=? AND state='firing'", k);
        // One skip (RATE: another sender cranked first): logged, counted, no alert of any kind.
        await send();
        assert.equal(firingKey('silent-noop:p9:crankBuy'), undefined, 'not a silent no-op');
        assert.equal(firingKey(key), undefined, 'a single skip does not alert');
        assert.equal(getRuntime<{ run: number }>(rig.store, key)?.run, 1, 'counted');
        await send();
        assert.equal(firingKey(key), undefined, 'two skips: under the threshold of 3');
        // The third in a row: the run alert, once (a condition), with the run and the last skip's reason.
        await send();
        const alert = firingKey(key);
        assert.ok(alert, 'a long run of skips alerts');
        const payload = JSON.parse(alert!.payload) as { run: number; threshold: number; lastReason: number; target: string };
        assert.equal(payload.run, 3);
        assert.equal(payload.threshold, 3);
        assert.equal(payload.lastReason, 1);
        assert.equal(payload.target, `${TOKEN}:crankBuy`);
        assert.equal(alert!.count, 1);
        await send();
        assert.equal(firingKey(key)!.count, 2, 'the same condition, not a new alert per skip');
        assert.equal(firingKey('silent-noop:p9:crankBuy'), undefined);
        // A proved crank clears the run and resolves the alert; the next skip starts at one.
        outcome = 'cranked';
        await send();
        assert.equal(firingKey(key), undefined);
        assert.equal(rig.store.db.get<{ state: string }>('SELECT state FROM alerts WHERE key=?', key)!.state, 'resolved');
        assert.equal(rig.store.db.get('SELECT 1 FROM keeper_runtime WHERE key=?', key), undefined);
        outcome = 2;
        await send();
        assert.equal(getRuntime<{ run: number }>(rig.store, key)?.run, 1, 'a new run starts at one');
        assert.equal(firingKey(key), undefined);
    } finally { rig.close(); }
});

test('B13 item 9: the threshold is config: p9.yaml crankSkipRunAlert (default 5, a whole number from 2 to 1000, refused outside), carried to the crank\'s lanes; a lane option outside the range is refused too', () => {
    const store = Store.open(':memory:');
    const params = (extra: Record<string, unknown>) => ({ portal: a(9), executor: a(3), router: a(10), creatorRegistry: a(11), desk: a(12), lineControl: a(13), quoteRegistry: a(14), deploymentBlock: '10', floorRaw: { [a(6)]: '1' }, ...extra });
    const rpc = { async request<T>(): Promise<T> { throw Error('offline'); } };
    try {
        assert.equal(createP9Runtime({ rpc, store, params: params({}), wallets: [a(99)], maxGas: 1n }).crankSkipRunAlert, SKIP_RUN_ALERT_DEFAULT);
        assert.equal(SKIP_RUN_ALERT_DEFAULT, 5);
        assert.equal(createP9Runtime({ rpc, store, params: params({ crankSkipRunAlert: 12 }), wallets: [a(99)], maxGas: 1n }).crankSkipRunAlert, 12);
        for (const bad of [1, 0, -3, 1001, 2.5, '5', true]) assert.throws(() => createP9Runtime({ rpc, store, params: params({ crankSkipRunAlert: bad }), wallets: [a(99)], maxGas: 1n }), /P9 crankSkipRunAlert must be a whole number from 2 to 1000/, String(bad));
        assert.equal(DEFAULT_LANE_OPTIONS.skipRunAlert, 5);
        assert.match(readFileSync(join(root, 'src', 'processes', 'crank.ts'), 'utf8'), /skipRunAlert: p9\.crankSkipRunAlert/);
        assert.match(readFileSync(join(root, 'config', 'modules', 'p9.yaml.example'), 'utf8'), /crankSkipRunAlert: 5/);
    } finally { store.close(); }
});

// ---------------------------------------------------------------- item 10: a wedged crank still pages

test('B13 item 10: the api watchdog delivers the heartbeat and progress alerts once the crank\'s alert pass is stale, under the delivery claim; a recovered crank delivers again at once and nothing is delivered twice', async () => {
    const store = Store.open(':memory:');
    const hook = { url: 'https://api.telegram.org/bot1:test/sendMessage', kind: 'telegram' as const, chatId: '-100123' };
    const posted: string[] = [];
    const send = (async (_url: unknown, init?: { body?: string }) => { posted.push(String(init?.body)); return new Response(JSON.stringify({ ok: true }), { status: 200 }); }) as unknown as typeof fetch;
    const required = ['keeper-crank', 'keeper-api'];
    try {
        let t = 30_000_000;
        // The crank is alive but frozen: its heartbeat timer still beats, its loops stopped (progress markers and the alert pass go stale).
        store.heartbeat('keeper-api', 2, t);
        store.heartbeat('keeper-crank', 1, t, { phase: 'running' });
        recordSnapshot(store, { portals: [], wallets: [], dailyBurnUsd: null }, t);
        for (const key of ['crank:dispatch-at', 'crank:rpc-ok-at']) setRuntime(store, key, t, t);
        markAlertPass(store, t);
        assert.equal(claimDelivery(store, 'keeper-crank', t), true);
        // Fresh: the watchdog does nothing.
        assert.deepEqual(await watchdogAlerts(store, nullLogger, hook, required, t + 60_000, send), { delivered: 0, skipped: "the crank's alert pass is fresh" });
        // Five minutes on: the crank's pass is stale; its claim too. The api evaluates and delivers.
        t += 300_000;
        store.heartbeat('keeper-crank', 1, t, { phase: 'running' });
        store.heartbeat('keeper-api', 2, t);
        assert.equal(alertPassStale(store, t), true);
        const r = await watchdogAlerts(store, nullLogger, hook, required, t, send);
        assert.ok(r.delivered >= 1, JSON.stringify(r));
        assert.ok(posted.some(b => b.includes('observations-stale')), posted.join('\n'));
        const sentKeys = () => store.db.all<{ key: string }>("SELECT key FROM alerts WHERE state='firing' AND sent_at IS NOT NULL ORDER BY key").map(x => x.key);
        assert.ok(sentKeys().includes('observations-stale'));
        assert.equal(getRuntime(store, DELIVERER_KEY), undefined, 'the api releases its claim after the pass');
        // A dead crank: the heartbeat itself stale (critical heartbeat:keeper-crank), delivered by the api too.
        t += 130_000;
        store.heartbeat('keeper-api', 2, t);
        const before = posted.length;
        await watchdogAlerts(store, nullLogger, hook, required, t, send);
        assert.ok(posted.slice(before).some(b => b.includes('heartbeat:keeper-crank') && b.includes('critical')), posted.slice(before).join('\n'));
        // The crank recovers: it stamps its pass, takes the claim at once (the api released it) and delivers; the rows the api
        // already sent are not due again, so nothing goes twice.
        const already = posted.length;
        markAlertPass(store, t);
        assert.equal(claimDelivery(store, 'keeper-crank', t), true);
        evaluateAlerts(store, nullLogger, status(store, required, t), t);
        assert.equal(await deliverAlerts(store, hook, t, send), 0, 'nothing delivered twice');
        assert.equal(posted.length, already);
        assert.deepEqual(await watchdogAlerts(store, nullLogger, hook, required, t, send), { delivered: 0, skipped: "the crank's alert pass is fresh" });
        // While the api is inside a pass (its claim held), a crank pass finds the claim taken and skips delivery, then takes it after the TTL.
        t += ALERT_PASS_STALE_MS + 1;
        assert.equal(claimDelivery(store, 'keeper-api', t), true);
        assert.equal(claimDelivery(store, 'keeper-crank', t + 1), false, 'the api holds the claim');
        assert.equal(claimDelivery(store, 'keeper-crank', t + DELIVERER_TTL_MS + 1), true, 'a stale claim is taken');
        releaseDelivery(store, 'keeper-api');
    } finally { store.close(); }
});

test('B13 item 10: the api process runs the watchdog loop on the operations file\'s webhook, and the crank stamps its pass and claims delivery', () => {
    const api = readFileSync(join(root, 'src', 'processes', 'api.ts'), 'utf8');
    assert.match(api, /loop\("alert-watchdog", async \(\) => \{ await watchdogAlerts\(store, log, hook, required\); \}, ALERT_WATCHDOG_MS, controller\.signal, log\)/);
    assert.match(api, /webhook\(config\)/);
    const crank = readFileSync(join(root, 'src', 'processes', 'crank.ts'), 'utf8');
    assert.match(crank, /markAlertPass\(store\);\n\s*if \(hook && claimDelivery\(store, "keeper-crank"\)\)\n\s*await deliverAlerts\(store, hook\);/);
});

// ---------------------------------------------------------------- item 3: Portal 8 holder discovery, batched and bounded

test('B13 item 3: the holder census reads every launch in batches of 100 tokens per eth_getLogs over wide windows, at most 8 requests a tick, pins each window, keeps per-token cursors, stays at the head, and rescans a cursor whose header is no longer canonical', async () => {
    const PORTAL = a(0x20), N = 250, FROM = 0;
    const token = (i: number) => a(0x10000 + i);
    const launches: P8Launch[] = Array.from({ length: N }, (_, i) => ({ token: token(i), creator: a(2), hook: a(0x30000 + i), escrow: a(0x40000 + i), locker: a(5), positionId: String(i), tickStart: 0, tickBond: 200, tokenIsToken0: true, quote: a(6), payout: a(6), quoteDecimals: 6, poolId: ('0x' + (i + 1).toString(16).padStart(64, '0')) as Hex, burn: a(7), liquidity: a(8), lock: a(9) }));
    const hashes = new Map<number, Hex>();
    const hashOf = (b: number) => hashes.get(b) ?? (('0x' + b.toString(16).padStart(64, 'a')) as Hex);
    const transfer = event('Token', 'Transfer');
    const transfers: { token: Address; from: Address; to: Address; block: number }[] = [
        { token: token(0), from: zeroAddress, to: a(0x500), block: 5 }, { token: token(0), from: a(0x500), to: a(0x501), block: 15 },
        { token: token(120), from: zeroAddress, to: a(0x502), block: 12_000 }, { token: token(249), from: zeroAddress, to: a(0x503), block: 24_999 },
    ];
    const filters: { address: string[]; fromBlock: number; toBlock: number }[] = [];
    const rpc = {
        async request<T>(method: string, params: unknown[] = []): Promise<T> {
            if (method === 'eth_getBlockByNumber') { const b = Number(BigInt(params[0] as string)); return { hash: hashOf(b), timestamp: '0x' + b.toString(16) } as T; }
            throw Error(`unexpected RPC ${method}`);
        },
        async getLogs(f: { address?: string | string[]; fromBlock: number; toBlock: number }): Promise<Log[]> {
            const addresses = Array.isArray(f.address) ? f.address : [f.address!];
            filters.push({ address: addresses, fromBlock: f.fromBlock, toBlock: f.toBlock });
            return transfers.filter(t => addresses.includes(t.token) && t.block >= f.fromBlock && t.block <= f.toBlock).map((t, i) => ({
                address: t.token, topics: encodeEventTopics({ abi: [transfer], eventName: 'Transfer', args: { from: t.from, to: t.to } }) as string[],
                data: encodeAbiParameters([{ type: 'uint256' }], [1n]), blockNumber: '0x' + t.block.toString(16), blockHash: hashOf(t.block),
                transactionHash: ('0x' + (i + 1).toString(16).padStart(64, '0')) as Hex, transactionIndex: '0x0', logIndex: '0x' + i.toString(16) }));
        },
    };
    const store = Store.open(':memory:');
    try {
        const runtime = new P8Runtime(store, rpc, { portal: PORTAL, fromBlock: FROM, thresholds: {} });
        for (const l of launches) runtime.db.save(l, 10);
        const cursorOf = (i: number) => runtime.db.cursor('holders:' + token(i));
        // 250 launches, head 25,000, 10,000-block windows: 3 groups × 3 windows = 9 requests; 8 per tick.
        const first = await runtime.reader.censusHolders(launches, 25_000, { span: 10_000 });
        assert.equal(first.requests, 8);
        assert.equal(first.pages, 8);
        assert.equal(first.launches, N);
        assert.equal(first.caughtUp, 200, 'the first two groups of 100 reached the head in three windows each');
        assert.equal(first.behind, 50);
        assert.deepEqual(first.reset, []);
        assert.equal(first.estimatedTicksLeft, 1);
        assert.ok(filters.every(f => f.address.length <= 100 && f.toBlock - f.fromBlock + 1 <= 10_000));
        assert.deepEqual(filters.slice(0, 3).map(f => [f.fromBlock, f.toBlock, f.address.length]), [[0, 9_999, 100], [0, 9_999, 100], [0, 9_999, 50]], 'the furthest-behind window first, every group');
        assert.equal(cursorOf(0)!.block, 25_000);
        assert.equal(cursorOf(0)!.hash, hashOf(25_000));
        assert.equal(cursorOf(249)!.block, 19_999, 'the last group still has its final window to read');
        const second = await runtime.reader.censusHolders(launches, 25_000, { span: 10_000 });
        assert.equal(second.requests, 1);
        assert.equal(second.caughtUp, N);
        assert.equal(second.behind, 0);
        assert.equal(second.behindBlocks, 0);
        assert.equal(second.estimatedTicksLeft, 0);
        assert.equal(second.minCursor, 25_000);
        // Every address a Transfer named is a holder of its token (the zero address never is); nothing crosses tokens.
        assert.deepEqual(runtime.db.holders(token(0)), [a(0x500), a(0x501)]);
        assert.deepEqual(runtime.db.holders(token(120)), [a(0x502)]);
        assert.deepEqual(runtime.db.holders(token(249)), [a(0x503)]);
        assert.deepEqual(runtime.db.holders(token(1)), []);
        // At the head: one small window per group per tick (3 requests), the cursors follow.
        filters.length = 0;
        const third = await runtime.reader.censusHolders(launches, 25_005, { span: 10_000 });
        assert.equal(third.requests, 3);
        assert.deepEqual(filters.map(f => [f.fromBlock, f.toBlock]), [[25_001, 25_005], [25_001, 25_005], [25_001, 25_005]]);
        assert.equal(cursorOf(249)!.block, 25_005);
        // A head that regressed on the endpoint reads nothing; a cursor whose pinned header changed (a reorg) is reset and rescanned.
        assert.equal((await runtime.reader.censusHolders(launches, 25_004, { span: 10_000 })).requests, 0);
        hashes.set(25_005, ('0x' + 'bb'.repeat(32)) as Hex);
        filters.length = 0;
        const fourth = await runtime.reader.censusHolders(launches, 25_010, { span: 10_000, budget: 2 });
        assert.equal(fourth.reset.length, N, 'every cursor was pinned at the reorganised block');
        assert.equal(fourth.requests, 2);
        assert.deepEqual(filters.map(f => [f.fromBlock, f.toBlock]), [[0, 9_999], [0, 9_999]], 'rescanned from fromBlock');
        assert.ok(fourth.behind > 0);
        // A window whose end header changes under the read is not committed (retried next tick).
        const racing = { ...rpc, async getLogs(f: Parameters<typeof rpc.getLogs>[0]) { hashes.set(f.toBlock, ('0x' + 'cc'.repeat(32)) as Hex); return rpc.getLogs(f); } };
        const r2 = new P8Runtime(Store.open(':memory:'), racing, { portal: PORTAL, fromBlock: FROM, thresholds: {} });
        r2.db.save(launches[0]!, 10);
        await assert.rejects(r2.reader.censusHolders([launches[0]!], 100, { span: 10_000 }), /P8 scan pin changed/);
        assert.equal(r2.db.cursor('holders:' + token(0)), undefined);
        r2.db.store.close();
        // Bounds are refused, as the single-token walk's are.
        await assert.rejects(runtime.reader.censusHolders(launches, 10, { span: 10_001 }), /invalid P8 holder census bounds/);
        await assert.rejects(runtime.reader.censusHolders(launches, 10, { span: 100, maxEmitters: 101 }), /invalid P8 holder census bounds/);
        await assert.rejects(runtime.reader.censusHolders(launches, 10, { span: 100, budget: 0 }), /invalid P8 holder census bounds/);
        // /status shows the census the holder records.
        setRuntime(store, 'holders:p8', { ...second, intervalMs: 1000, at: 1 }, 1);
        assert.equal((status(store, [], 2) as unknown as { p8Holders: { caughtUp: number } }).p8Holders.caughtUp, N);
    } finally { store.close(); }
});

test('B13 item 3: the holder process runs the batched census every tick, at the widest span the endpoints take, and records it for /status', () => {
    // Run B14 item 2: the tick body lives in src/modules/holders/p8.ts (holderP8Tick), called by the holder's loop.
    const holder = readFileSync(join(root, 'src', 'processes', 'holder.ts'), 'utf8'), tick = readFileSync(join(root, 'src', 'modules', 'holders', 'p8.ts'), 'utf8');
    assert.match(holder, /loop\('holder-p8', async \(\) => \{\s*await holderP8Tick\(\{ p8, store, rpc, policy, mode: p8Mode, gate: \(\) => moduleGate\('p8'\), lanes, deferred, nextIndex: \(\) => p8Index\+\+ \}\);/);
    assert.match(tick, /const span = Math\.min\(LOGS_RANGE_CEILING, Math\.max\(policy\.scanSpan, rpc\.logsRangeMax\(\)\)\);/);
    assert.match(tick, /await p8\.reader\.censusHolders\(launches, block, \{ span, budget: P8_HOLDER_PAGES_PER_TICK, blocksPerTick \}\)/); // run B16b item 2: blocksPerTick
    assert.match(tick, /setRuntime\(store, 'holders:p8'/);
    assert.doesNotMatch(holder + tick, /followHolders\(launch/);
    assert.equal(P8_HOLDER_PAGES_PER_TICK, 8);
});
