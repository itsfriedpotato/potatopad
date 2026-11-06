import { getRuntime, setRuntime } from '../../core/api/observations.ts';
import type { Address } from 'viem';
import type { Store } from '../../core/store/index.ts';
import type { Binding } from './types.ts';
export class LedgerStore {
    readonly store: Store;
    constructor(store: Store) { this.store = store; }
    coverage(stream: string, valid: boolean, reason: string) {
        setRuntime(this.store, 'ledger:coverage:' + stream, { valid, reason, at: Date.now() });
    }
    assertPublishable() {
        for (const stream of ['fees', 'treasury-transfers']) {
            const status = getRuntime<{ valid: boolean; reason: string }>(this.store, 'ledger:coverage:' + stream);
            if (status && !status.valid) throw Error('ledger coverage invalid: ' + stream + ': ' + status.reason);
        }
    }
    invalidateDynamicBindings() {
        // Discovery reads can be ahead of either crawler. Conservatively re-resolve
        // every dynamic root and alias; fixed historical registry remains labelled.
        const rows = this.store.db.all<{ emitter: Address }>("SELECT emitter FROM ledger_bindings WHERE kind NOT IN ('v3-processor','v3-locker')");
        this.store.db.run("DELETE FROM ledger_bindings WHERE kind NOT IN ('v3-processor','v3-locker')");
        for (const row of rows) this.candidate(row.emitter);
    }
    binding(emitter: Address) { return this.store.db.get<Binding>('SELECT * FROM ledger_bindings WHERE emitter=?', emitter.toLowerCase()); }
    bind(b: Binding) {
        const old = this.binding(b.emitter);
        if (old && [old.kind, old.token, old.quote, old.parent, old.detail].join('|') !== [b.kind, b.token, b.quote, b.parent, b.detail].join('|'))
            throw Error('ledger immutable binding changed');
        this.store.db.run('INSERT INTO ledger_bindings VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(emitter) DO UPDATE SET checked_block=excluded.checked_block,updated_at=excluded.updated_at', b.emitter, b.kind, b.token, b.quote, b.parent, b.detail, b.checked_block, b.updated_at);
        this.store.db.run('DELETE FROM ledger_candidates WHERE emitter=?', b.emitter);
    }
    candidate(emitter: Address) { if (!this.binding(emitter))
        this.store.db.run('INSERT INTO ledger_candidates(emitter,next_at) VALUES(?,0) ON CONFLICT DO NOTHING', emitter.toLowerCase()); }
}
