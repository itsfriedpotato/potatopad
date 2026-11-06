import { createHash } from 'node:crypto';
import type { Store } from './index.ts';

export interface LegacyLedger extends Record<string, unknown> {
    v: 2; head: number; from: number; sp: Record<string, Record<string, unknown>>;
    day: Record<string, unknown>; not: string[]; anchors: Record<string, number>;
    fails: unknown[]; cranks: number; events: number;
}
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const integer = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0;
const address = (v: unknown): v is string => typeof v === 'string' && /^0x[0-9a-f]{40}$/i.test(v);

/** v1 totals used fixed USD prices; importing them as v2 quote amounts is unsafe. */
export function parseLedger(text: string): LegacyLedger {
    const s: unknown = JSON.parse(text);
    if (!object(s) || s.v !== 2 || !integer(s.head) || !integer(s.from) || s.head < s.from ||
        !integer(s.cranks) || !integer(s.events) || !object(s.sp) || !Object.keys(s.sp).length ||
        !object(s.day) || !object(s.anchors) || !Array.isArray(s.not) || !s.not.every(address) || !Array.isArray(s.fails))
        throw Error('invalid or empty v2 ledger state');
    for (const [emitter, row] of Object.entries(s.sp)) {
        if (!address(emitter) || !object(row)) throw Error('invalid ledger emitter');
        // Alias rows may omit token/quote; they are retained exactly, never guessed.
        for (const key of ['token', 'quote']) if (row[key] !== undefined && !address(row[key])) throw Error('invalid ledger asset');
    }
    for (const [block, timestamp] of Object.entries(s.anchors))
        if (!/^(0|[1-9][0-9]*)$/.test(block) || !integer(Number(block)) || Number(block) > s.head || !integer(timestamp))
            throw Error('invalid ledger time anchor');
    return s as LegacyLedger;
}

/** One-time atomic import. Exact replay is idempotent; a different snapshot is
 * refused instead of overwriting newer state. Legacy aggregates are historical
 * evidence only, and cannot create signing jobs or advance event cursors. */
export function importLedger(store: Store, bytes: Uint8Array, now = Date.now()) {
    if (!bytes.byteLength || bytes.byteLength > 100_000_000) throw Error('ledger import size outside 1..100000000 bytes');
    const payload = new TextDecoder('utf-8', { fatal: true }).decode(bytes), ledger = parseLedger(payload);
    const sha256 = createHash('sha256').update(bytes).digest('hex'), records = Object.keys(ledger.sp).length;
    return store.tx(db => {
        const old = db.get<{ sha256: string }>("SELECT sha256 FROM legacy_imports WHERE kind='ledger-v2'");
        if (old && old.sha256 !== sha256) throw Error('a different ledger snapshot is already imported');
        if (!old) db.run('INSERT INTO legacy_imports VALUES(?,?,?,?,?,?)', 'ledger-v2', sha256, bytes.byteLength, records, now, payload);
        return { imported: !old, sha256, bytes: bytes.byteLength, records, head: ledger.head, events: ledger.events };
    });
}
export function importedLedger(store: Store): LegacyLedger | undefined {
    const row = store.db.get<{ payload: string }>("SELECT payload FROM legacy_imports WHERE kind='ledger-v2'");
    return row ? parseLedger(row.payload) : undefined;
}
