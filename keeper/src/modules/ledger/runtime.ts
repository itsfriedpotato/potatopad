import { readFileSync } from 'node:fs';
import type { Store } from '../../core/store/index.ts';
import type { Logger } from '../../core/log/index.ts';
import { setRuntime } from '../../core/api/observations.ts';
import type { LedgerRpc } from './types.ts';
import { LedgerStore } from './store.ts';
import { LedgerCrawler } from './crawler.ts';
import { LegacyMonitor } from '../legacy/index.ts';
import { V3Monitor } from '../v3/index.ts';
import { publish } from './publish.ts';
export interface LedgerPolicy {
    output: string;
    confirmations: number;
    pageSpan: number;
    intervalMs: number;
    legacy: boolean;
    v3: boolean;
}
export function ledgerPolicy(file: string): LedgerPolicy {
    const p = JSON.parse(readFileSync(file, 'utf8'));
    if (!p || typeof p !== 'object' || Array.isArray(p) || Object.keys(p).some(k => !['output', 'confirmations', 'pageSpan', 'intervalMs', 'legacy', 'v3'].includes(k)) || typeof p.output !== 'string' || !p.output.endsWith('.js') || !p.output || !Number.isInteger(p.confirmations) || p.confirmations < 1 || p.confirmations > 10000 || !Number.isInteger(p.pageSpan) || p.pageSpan < 1 || p.pageSpan > 10000 || !Number.isInteger(p.intervalMs) || p.intervalMs < 1000 || p.intervalMs > 60000 || typeof p.legacy !== 'boolean' || typeof p.v3 !== 'boolean')
        throw Error('invalid ledger policy');
    return p;
}
export class LedgerRuntime {
    readonly db: LedgerStore;
    readonly crawler: LedgerCrawler;
    readonly legacy: LegacyMonitor;
    readonly v3: V3Monitor;
    readonly rpc: LedgerRpc;
    readonly policy: LedgerPolicy;
    readonly log: Logger;
    constructor(store: Store, rpc: LedgerRpc, policy: LedgerPolicy, log: Logger) { this.rpc = rpc; this.policy = policy; this.log = log; this.db = new LedgerStore(store); this.crawler = new LedgerCrawler(this.db, rpc); this.legacy = new LegacyMonitor(this.db, rpc, log); this.v3 = new V3Monitor(this.db, rpc, log); }
    async initialize() { const result = await this.crawler.seed(); this.legacy.seed(); this.v3.seed(result.head); this.log.info('ledger-source-census', { ...result, v3Bindings: 59, feeTopics: 13, liveBalanceOpportunities: 0 }); return result; }
    async tick(head: number) {
        const to = head - this.policy.confirmations;
        if (to < 0)
            throw Error('ledger confirmed head negative');
        const results: Record<string, unknown> = {}, errors: Record<string, string> = {};
        const run = async (name: string, fn: () => Promise<unknown>) => { try {
            results[name] = await fn();
        }
        catch (error) {
            errors[name] = String(error);
        } };
        await run('fees', () => this.crawler.tick('fees', to, this.policy.pageSpan));
        await run('transfers', () => this.crawler.tick('treasury-transfers', to, this.policy.pageSpan));
        await run('discovery', () => this.legacy.discover(to));
        if (this.policy.legacy)
            await run('legacy', () => this.legacy.balances(to));
        if (this.policy.v3)
            await run('v3', () => this.v3.tick(to));
        try {
            results.published = publish(this.db, this.policy.output);
        }
        catch (error) {
            errors.publish = String(error);
        }
        setRuntime(this.db.store, 'ledger:tick', { at: Date.now(), head, to, results, errors, mode: 'MONITOR' });
        return { results, errors };
    }
}
