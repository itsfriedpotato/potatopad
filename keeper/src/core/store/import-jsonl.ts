import { createHash } from 'node:crypto';
import type { Store } from './index.ts';
/** Historical logs are evidence, never trusted receipts, nonce state, or jobs. */
export function importJsonl(store: Store, source: string, bytes: Uint8Array, now = Date.now()) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,199}\.jsonl$/.test(source)) throw Error('JSONL source must be a plain filename');
    if (!bytes.byteLength || bytes.byteLength > 100_000_000) throw Error('JSONL size outside 1..100000000 bytes');
    const payload = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    let records = 0;
    const events: Record<string, number> = Object.create(null);
    for (const line of payload.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const row = JSON.parse(line);
        if (!row || typeof row !== 'object' || Array.isArray(row) || typeof row.event !== 'string' ||
            !/^[a-z][a-z0-9-]{0,63}$/.test(row.event) || typeof row.t !== 'string' || !Number.isFinite(Date.parse(row.t)))
            throw Error('invalid historical JSONL event/timestamp');
        records++; events[row.event] = (events[row.event] ?? 0) + 1;
    }
    if (!records) throw Error('empty JSONL event population');
    const kind = 'jsonl:' + source, sha256 = createHash('sha256').update(bytes).digest('hex');
    return store.tx(db => {
        const old = db.get<{ sha256: string }>('SELECT sha256 FROM legacy_imports WHERE kind=?', kind);
        if (old && old.sha256 !== sha256) throw Error('JSONL source changed after import; use a frozen snapshot');
        if (!old) db.run('INSERT INTO legacy_imports VALUES(?,?,?,?,?,?)', kind, sha256, bytes.byteLength, records, now, payload);
        return { source, imported: !old, sha256, bytes: bytes.byteLength, records, events };
    });
}
