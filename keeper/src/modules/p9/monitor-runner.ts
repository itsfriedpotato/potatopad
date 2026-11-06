import type { Address } from 'viem';
import { alertText, raiseAlert, resolveAlert } from '../../core/alerts/index.ts';
import type { P9Monitor } from './monitor.ts';
import { ROUTE_CHECK_BLOCKS } from './monitor-route.ts';

/** F-2 (step 3b): served by the tx_journal_proved_at partial index (migration 018), O(log n). */
export const MONITOR_NEWEST_PROVED_SQL = "SELECT max(updated_at) at FROM tx_journal WHERE module='p9' AND state='included' AND verdict='proved'";
/** Keep identity on its own short loop; a daily/large launch pass must not block it. */
export class P9MonitorRunner {
    readonly monitor: P9Monitor;
    constructor(monitor: P9Monitor) { this.monitor = monitor; }
    async identity(block: bigint, now = Date.now()) {
        try {
            await this.monitor.identity(block, now);
            this.monitor.condition('p9:identity-monitor-error', false, 0, now);
        } catch (error) {
            raiseAlert(this.monitor.store, this.monitor.log, 'p9:identity-monitor-error', 'critical', { error: alertText(error) }, now);
            throw error;
        }
    }
    async pass(block: bigint, now = Date.now()) {
        const m = this.monitor, p = m.module.planner, launches = p.store.launches();
        const errors: { target: string; error: string }[] = [];
        const run = async (target: string, fn: () => Promise<unknown>) => {
            try { await fn(); m.condition(`p9:monitor-error:${target}`, false, 0, now); }
            catch (error) {
                errors.push({ target, error: alertText(error) });
                raiseAlert(m.store, m.log, `p9:monitor-error:${target}`, 'warn', { error: alertText(error) }, now);
            }
        };
        // C9: Uniswap v4 protocol-fee updates on any Portal 9 / Portal 8 pool the keeper knows (critical). R2-K-3: it runs
        // before the population check, so Portal 8 pools are watched before the first Portal 9 launch exists.
        await run('v4-protocol-fee', () => m.protocolFees(block, now));
        // Run B11 item 2: the admitted quotes (the USD set) and each configured PoolManager's hookless pools, cursored.
        await run('quotes', () => m.quotes(block, now));
        for (const manager of m.policy?.v4Managers ?? []) await run(`v4-pools:${manager}`, () => m.v4Pools(manager, block, now));
        // Run B18 item 2: the add-on's alerts, with or without launches (a feed gathers history before any quote prices from it).
        if (m.addon) await run('addon', () => m.addon(block, now));
        for (const l of launches) {
            let buysCanonical = false;
            await run(`buys:${l.token}`, async () => {
                await m.buys(l, block);
                if (!m.caughtUp(`buys:${l.token}`, block)) throw Error('buy history backfill incomplete');
                buysCanonical = true;
            });
            // H22b: a failed or refused buy recovery leaves orphaned activity in place; never derive
            // CTO state from it. The previous snapshot and condition stand until buys recover.
            await run(`cto:${l.token}`, async () => {
                if (!buysCanonical) throw Error('cto skipped: buy history not canonical and caught up this pass');
                await m.cto(l, block);
            });
            await run(`lanes:${l.token}`, () => m.lanes(l, block, now));
            await run(`solvency:${l.token}`, () => m.solvency(l, block, now));
        }
        const quotes = new Set(launches.map(l => l.quote.toLowerCase() as Address));
        const assets = new Set(quotes);
        for (const quote of quotes) await run(`quote:${quote}`, async () => {
            const kind = await p.reader.call<number>('QuoteRegistry', p.addresses.quoteRegistry, 'kind', [quote], block);
            if (kind === 1) {
                const [parts] = await p.reader.call<readonly [Address[], bigint[]]>('QuoteRegistry', p.addresses.quoteRegistry, 'basketParts', [quote], block);
                if (!parts.length) throw Error('empty basket composition');
                for (const part of parts) assets.add(part.toLowerCase() as Address);
            } else if (kind !== 0) throw Error('unknown quote kind');
        });
        // Round 8 T8: the bond read of each launch quote, simulated read-only (the refresh duty is off by M's ruling).
        for (const quote of quotes) await run(`bond:${quote}`, () => p.probeBondRefresh(quote, launches.filter(l => l.quote.toLowerCase() === quote), block));
        // Run B11 item 4 (A11 (f)): a route check (prices: the pools' liquidity, dollars and candidates) runs at most every
        // routeCheckBlocks blocks per quote, not every pass; the quote's last check is its `prices:<quote>` block.
        const routeDue = (quote: Address) => {
            const prior = m.get<{ block: string }>(`prices:${quote}`);
            return !prior || block - BigInt(prior.block) >= BigInt(m.policy?.routeCheckBlocks ?? ROUTE_CHECK_BLOCKS);
        };
        const isTokenQuote = async (asset: Address) => !await p.reader.call<boolean>('QuoteRegistry', p.addresses.quoteRegistry, 'isUsd', [asset], block) &&
            await p.reader.call<number>('QuoteRegistry', p.addresses.quoteRegistry, 'kind', [asset], block) === 0;
        for (const asset of assets) {
            await run(`router:${asset}`, () => m.router([asset], block, now));
            let priced = false;
            await run(`price:${asset}`, async () => {
                if (await isTokenQuote(asset)) {
                    priced = true;
                    if (routeDue(asset)) await m.prices(asset, block, now);
                }
            });
            // AF-29: every non-USD token quote's TWAP against its second venue (EURC and ARGUS under PRICE-1), every pass.
            if (priced) await run(`twap:${asset}`, () => m.twapGuard(asset, block, now));
        }
        // Run B11 item 4 (A11 (f)): every admitted non-USD token quote with no launch yet (the `quotes` stream; M, 2026-10-25:
        // WETH is admitted after deploy) has its route checked at the same cadence, so a draining pool is seen before the
        // first launch; a quote the registry has since revoked is left alone. The router is not read: it holds no fees yet.
        for (const q of m.admittedQuotes?.() ?? []) {
            const quote = q.quote.toLowerCase() as Address;
            if (assets.has(quote) || q.isUsd || q.kind !== 0 || !routeDue(quote)) continue;
            await run(`price:${quote}`, async () => {
                // Round 8 T8: a revoked quote is not checked again, so its route alerts (p9:quote-unpriced critical among
                // them) are resolved here; before, they stood forever.
                if (await p.reader.call<boolean>('QuoteRegistry', p.addresses.quoteRegistry, 'revoked', [quote], block)) { settleQuoteRoute(m.store, quote, now); return; }
                await m.prices(quote, block, now);
                await m.twapGuard(quote, block, now);
            });
        }
        if (launches.length === 0) throw Error('empty P9 population is not a completed monitor pass');
        if (errors.length === 0) m.put('pass:lastFinished', { at: now, block }, now);
        const tx = m.store.db.get<{ at: number | null }>(MONITOR_NEWEST_PROVED_SQL)!.at;
        m.freshness(tx, m.get<{ at: number }>('pass:lastFinished')?.at ?? null, now);
        return { launches: launches.length, errors, finished: errors.length === 0 };
    }
}

/** Round 8 T8: the alert families a quote's route check (`prices`, `twapGuard`) raises, keyed `<family>:<quote>[:...]`. */
export const QUOTE_ROUTE_ALERTS = ['p9:quote-unpriced', 'p9:price-liquidity', 'p9:price-liquidity-warn', 'p9:deeper-pool', 'p9:deeper-pool-unapproved',
    'p9:route-thin', 'p9:route-candidate-skipped', 'p9:twap-deviation', 'p9:twap-guard', 'p9:twap-guard-missing', 'p9:twap-guard-venue'] as const;
/**
 * Round 8 T8: resolve every firing route alert of `quote` (and the engine's `condition:` timers for them). Exact on the
 * quote: `<family>:<quote>` or `<family>:<quote>:<pool>`, never another quote's. Returns the keys resolved.
 */
export function settleQuoteRoute(store: P9Monitor['store'], quote: Address, now = Date.now()): string[] {
    const q = quote.toLowerCase(), out: string[] = [];
    for (const { key } of store.db.all<{ key: string }>("SELECT key FROM alerts WHERE state='firing' AND (key LIKE 'p9:%' OR key LIKE 'condition:p9:%')")) {
        const bare = key.startsWith('condition:') ? key.slice('condition:'.length) : key;
        if (!QUOTE_ROUTE_ALERTS.some(f => bare === `${f}:${q}` || bare.startsWith(`${f}:${q}:`))) continue;
        resolveAlert(store, key, now);
        out.push(key);
    }
    return out;
}
