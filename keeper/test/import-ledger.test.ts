import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/core/store/index.ts';
import { importLedger, importedLedger } from '../src/core/store/import.ts';
const encode = (v: unknown) => Buffer.from(JSON.stringify(v));
const emitter = '0x' + '01'.repeat(20), token = '0x' + '02'.repeat(20);
const state = { v: 2, head: 100, from: 10, sp: { [emitter]: { token, quote: token, qc: { USDC: { tr: 1.25 } } } },
    day: {}, not: [], anchors: { 10: 1700000000 }, fails: [], cranks: 3, events: 7 };
test('ledger import survives reopen, exact replay is idempotent, different state cannot overwrite', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gk9-import-')), path = join(dir, 'keeper.sqlite');
    let store = Store.open(path);
    try {
        const first = importLedger(store, encode(state)); assert.equal(first.records, 1); assert.equal(first.imported, true);
        store.close(); store = Store.open(path);
        assert.deepEqual(importedLedger(store), state);
        assert.equal(importLedger(store, encode(state)).imported, false);
        assert.throws(() => importLedger(store, encode({ ...state, head: 101 })), /already imported/);
        assert.deepEqual(importedLedger(store), state);
        for (const table of ['launches', 'cursors', 'holders', 'targets', 'tx_journal'])
            assert.equal(store.db.get<{ n: number }>(`SELECT count(*) n FROM ${table}`)!.n, 0, 'historical ledger cannot authorize runtime state');
    } finally { store.close(); rmSync(dir, { recursive: true }); }
});
test('unsupported/empty/bad state refuses atomically', () => {
    const store = Store.open(':memory:');
    try {
        for (const value of [{ ...state, v: 1 }, { ...state, sp: {} }, { ...state, head: 1 },
            { ...state, sp: { [emitter]: { token: 'not-an-address' } } }, { ...state, anchors: { 101: 1 } }])
            assert.throws(() => importLedger(store, encode(value)));
        assert.throws(() => importLedger(store, new Uint8Array([255])));
        assert.equal(importedLedger(store), undefined);
    } finally { store.close(); }
});
