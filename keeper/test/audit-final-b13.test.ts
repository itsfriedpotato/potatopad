/**
 * Run B13 (2026-10-26): the keeper findings from Andrew's round-6 test pass (2026-10-24 to 26, keeper at e84f5648)
 * and the stale hand-off docs. Synthetic fixtures only: no RPC, no network.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Address } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { nullLogger } from '../src/core/log/index.ts';
import { raiseAlert, resolveAlert } from '../src/core/alerts/index.ts';
import { P8_PASS_STALE_MS, p8CutoverReadiness, recordP8Pass } from '../src/modules/p8/operations.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const dirs: string[] = [];
const dir = (p: string) => { const d = mkdtempSync(join(tmpdir(), `gk-b13-${p}-`)); dirs.push(d); return d; };
process.on('exit', () => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

// ---------------------------------------------------------------- item 1: the P8 cutover preflight is set-based

const A = a(0xa1), B = a(0xb2), C = a(0xc3);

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

