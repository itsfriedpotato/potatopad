/**
 * Run B13 (2026-10-26): the keeper findings from Andrew's round-6 test pass (2026-10-24 to 26, keeper at e84f5648)
 * and the stale hand-off docs. Synthetic fixtures only: no RPC, no network.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Address, Hex } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { nullLogger } from '../src/core/log/index.ts';
import { raiseAlert, resolveAlert } from '../src/core/alerts/index.ts';
import { P8_PASS_STALE_MS, P8_UNPLANNED_PREFIX, p8CutoverReadiness, p8PassWindowMs, recordP8Pass } from '../src/modules/p8/operations.ts';
import { P8Store } from '../src/modules/p8/store.ts';
import type { Launch as P8Launch } from '../src/modules/p8/store.ts';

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
