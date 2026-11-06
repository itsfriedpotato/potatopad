import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/core/store/index.ts';
import { importJsonl } from '../src/core/store/import-jsonl.ts';
const bytes = (s: string) => Buffer.from(s);
test('historical JSONL exact replay is idempotent and cannot create proved sends', () => {
    const store = Store.open(':memory:');
    const raw = bytes('{"t":"2026-09-18T13:59:48.518Z","event":"pay","tx":"historical-unverified","status":1}\n');
    const first = importJsonl(store, 'holders_log.jsonl', raw);
    assert.equal(first.records, 1); assert.equal(first.imported, true);
    assert.equal(importJsonl(store, 'holders_log.jsonl', raw).imported, false);
    assert.equal(store.db.get<{payload:string}>("SELECT payload FROM legacy_imports WHERE kind='jsonl:holders_log.jsonl'")!.payload, raw.toString());
    assert.equal(store.db.get<{n:number}>('SELECT count(*) n FROM tx_journal')!.n, 0);
    assert.throws(() => importJsonl(store, 'holders_log.jsonl', bytes(raw.toString()+'\n')), /changed/);
    for (const invalid of ['\n', '{', '{"event":"pay","t":"bad"}', '{"event":"pay","t":"2026-10-05"}\n{'])
        assert.throws(() => importJsonl(store, 'bad.jsonl', bytes(invalid)));
    assert.equal(store.db.get<{n:number}>('SELECT count(*) n FROM legacy_imports')!.n, 1);
    store.close();
});


test('BOM input refuses without byte loss and prototype-named events count numerically', () => {
    const store = Store.open(':memory:');
    const raw = '{"t":"2026-10-05T00:00:00Z","event":"constructor"}\n';
    assert.throws(() => importJsonl(store, 'bom.jsonl', bytes('\ufeff'+raw)));
    assert.equal(importJsonl(store, 'constructor.jsonl', bytes(raw)).events.constructor, 1);
    store.close();
});
