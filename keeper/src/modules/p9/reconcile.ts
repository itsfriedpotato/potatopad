import type { HeadFollower } from '../../core/follower/index.ts';
import type { P9Module } from './module.ts';
import { getRuntime, setRuntime } from '../../core/api/observations.ts';
import { observeP9Lanes } from './status.ts';
const json = (v: unknown) => JSON.stringify(v, (_k, x) => typeof x === 'bigint' ? String(x) : typeof x === 'string' && x.startsWith('0x') ? x.toLowerCase() : x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x);
/** Re-read the full registry and every escrow at one canonical pin, then permit
 * event following to resume. Changed immutable records remain a hard refusal. */
export async function reconcileP9(module: P9Module, follower: HeadFollower, block: bigint, now = Date.now()) {
    const store = module.planner.store.store, last = getRuntime<number>(store, 'p9:full-at');
    if (!getRuntime<boolean>(store, 'p9:head-gap') && last !== undefined && now - last < 86400000)
        return false;
    const gap = getRuntime<unknown>(store, 'p9:head-gap');
    const header = await module.header(block), known = module.planner.store.launches();
    if (!known.length)
        throw Error('empty P9 reconciliation population');
    let start = 0n, total = 0n;
    const seen = new Set<string>();
    do {
        const page = await module.planner.reader.discover(block, start, 100);
        if (page.status !== 'configured')
            throw Error('P9 deployment not configured');
        total = page.total;
        if (total !== BigInt(known.length))
            throw Error('P9 registry discovery not caught up');
        for (const fresh of page.launches) {
            if (seen.has(fresh.token.toLowerCase()))
                throw Error("duplicate P9 reconciliation token");
            seen.add(fresh.token.toLowerCase());
            const old = known.find(l => l.token.toLowerCase() === fresh.token.toLowerCase());
            if (!old || json(old) !== json(fresh))
                throw Error('P9 immutable registry changed: operator reconciliation required');
            await observeP9Lanes(module, fresh, block, now);
        }
        if (page.next <= start && start < total)
            throw Error('P9 reconciliation made no progress');
        start = page.next;
    } while (start < total);
    if ((await module.header(block)).hash !== header.hash)
        throw Error('P9 reconciliation block changed');
    await follower.reconciled(Number(block), known.map(l => l.token), now, header.hash);
    setRuntime(store, 'p9:full-at', now, now);
    if (getRuntime(store, 'p9:head-gap') === gap)
        setRuntime(store, 'p9:head-gap', false, now);
    return true;
}
