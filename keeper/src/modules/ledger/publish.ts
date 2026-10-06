import { openSync, writeFileSync, fsyncSync, closeSync, renameSync, mkdirSync, unlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { importedLedger } from '../../core/store/import.ts';
import { getRuntime, setRuntime } from '../../core/api/observations.ts';
import type { LedgerStore } from './store.ts';
import type { Binding, LedgerLog } from './types.ts';
import { postings } from './decode.ts';
import { TOPICS } from './constants.ts';
import { arcTransfers } from './transfers.ts';
/** One authoritative JS file, atomic rename and directory fsync. There is no
 * second independently replaced JSON file that can disagree after a crash. */
export function atomicPublish(path: string, value: unknown) {
    const destination = resolve(path);
    mkdirSync(dirname(destination), { recursive: true });
    const temporary = destination + '.' + randomUUID() + '.tmp';
    let fd: number | undefined;
    try {
        fd = openSync(temporary, 'wx', 0o600);
        writeFileSync(fd, 'window.ARGUS_DATA = ' + JSON.stringify(value) + ';\n');
        fsyncSync(fd);
        closeSync(fd);
        fd = undefined;
        renameSync(temporary, destination);
        const directory = openSync(dirname(destination), 'r');
        try {
            fsyncSync(directory);
        }
        finally {
            closeSync(directory);
        }
    }
    finally {
        if (fd !== undefined)
            closeSync(fd);
        try {
            unlinkSync(temporary);
        }
        catch { }
    }
}
export function publish(db: LedgerStore, path: string, now = Date.now(), force = false) {
    db.assertPublishable();
    const last = getRuntime<number>(db.store, 'ledger:published-at');
    if (!force && last !== undefined && last <= now && now - last < 1800000)
        return false;
    const history = importedLedger(db.store);
    if (!history)
        throw Error('ledger history missing');
    const totals = new Map<string, bigint>(), uncertain: unknown[] = [], counts = { rawEvents: 0, resolvedEvents: 0, unresolvedEvents: 0, malformedEvents: 0 };
    let after = 0;
    for (;;) {
        const logs = db.store.db.all<{
            rowid: number;
            payload: string;
        }>("SELECT rowid,payload FROM ledger_logs WHERE stream='fees' AND rowid>? ORDER BY rowid LIMIT 1000", after);
        if (!logs.length)
            break;
        after = logs.at(-1)!.rowid;
        for (const row of logs) {
            counts.rawEvents++;
            const log = JSON.parse(row.payload) as LedgerLog;
            let binding = db.binding(log.address);
            if (log.topics[0] === TOPICS.FEEBOOKED && log.topics[1]) {
                const launch = db.store.db.get<{
                    record: string;
                }>(`SELECT record FROM p9_launches WHERE pool_id=?1
                    UNION ALL SELECT record FROM (SELECT record FROM p9_quarantine WHERE lower(json_extract(record,'$.poolId'))=?1 ORDER BY id DESC LIMIT 1)
                    LIMIT 1`, log.topics[1]!.toLowerCase()); // H22c: a quarantined launch's record moved, its fee history still resolves
                if (launch) {
                    const l = JSON.parse(launch.record);
                    if (l.hook?.toLowerCase() === log.address.toLowerCase())
                        binding = { emitter: log.address, kind: 'p9', token: l.token, quote: l.quote, parent: null, detail: JSON.stringify({ poolId: l.poolId }), checked_block: Number(BigInt(log.blockNumber)), updated_at: now } as Binding;
                }
            }
            if (!binding) {
                counts.unresolvedEvents++;
                continue;
            }
            try {
                const entries = postings(log, binding);
                if (!entries.length) {
                    counts.unresolvedEvents++;
                    continue;
                }
                counts.resolvedEvents++;
                for (const p of entries) {
                    if (p.category === 'netting-sqrt-price-x96')
                        continue;
                    const key = p.asset + ':' + p.category;
                    totals.set(key, (totals.get(key) ?? 0n) + BigInt(p.raw));
                }
            }
            catch (error) {
                counts.malformedEvents++;
                if (uncertain.length < 100)
                    uncertain.push({ tx: log.transactionHash, index: log.logIndex, error: String(error) });
            }
        }
    }
    const transfers = new Map<string, {
        recipient: string;
        raw18: string;
        transactions: number;
        paired: number;
        unpairedErc20: number;
        nativeOnly: number;
    }>();
    let afterTx = '';
    for (;;) {
        const txs = db.store.db.all<{
            tx: string;
        }>("SELECT DISTINCT tx FROM ledger_logs WHERE stream='treasury-transfers' AND tx>? ORDER BY tx LIMIT 100", afterTx);
        if (!txs.length)
            break;
        afterTx = txs.at(-1)!.tx;
        for (const { tx } of txs) {
            const logs = db.store.db.all<{
                payload: string;
            }>("SELECT payload FROM ledger_logs WHERE stream='treasury-transfers' AND tx=? ORDER BY idx", tx).map(r => JSON.parse(r.payload) as LedgerLog);
            const recipients = new Set<string>();
            for (const row of arcTransfers(logs)) {
                const aggregate = transfers.get(row.to) ?? { recipient: row.to, raw18: '0', transactions: 0, paired: 0, unpairedErc20: 0, nativeOnly: 0 };
                aggregate.raw18 = (BigInt(aggregate.raw18) + BigInt(row.raw18)).toString();
                if (row.pair !== null)
                    aggregate.paired++;
                else if (row.erc)
                    aggregate.unpairedErc20++;
                if (!row.erc)
                    aggregate.nativeOnly++;
                if (!recipients.has(row.to)) {
                    aggregate.transactions++;
                    recipients.add(row.to);
                }
                transfers.set(row.to, aggregate);
            }
        }
    }
    const data = { schema: 'argus-fee-ledger-raw-v3', generatedAt: new Date(now).toISOString(), mode: 'MONITOR', usd: null,
        pricing: 'unpriced exact raw amounts; no fixed USD fallback',
        historical: { head: history.head, from: history.from, events: history.events, cranks: history.cranks, day: history.day, rows: history.sp, provenance: 'imported v2 floating quote-unit aggregates, unchanged; not re-proven canonical' },
        heads: db.store.db.all('SELECT * FROM ledger_heads ORDER BY stream'), counts,
        incrementalRawTotals: [...totals].map(([key, raw]) => { const [asset, category] = key.split(':'); return { asset, category, raw: raw.toString() }; }),
        treasuryCashflows: [...transfers.values()], uncertain,
        note: 'Funding, accrual, payment and gross/component categories overlap. Do not sum them into one fee total. Historical and incremental values have different units.' };
    atomicPublish(path, data);
    setRuntime(db.store, 'ledger:published-at', now, now);
    setRuntime(db.store, 'ledger:status', { ...counts, heads: data.heads, publishedAt: now, usd: null }, now);
    return true;
}
