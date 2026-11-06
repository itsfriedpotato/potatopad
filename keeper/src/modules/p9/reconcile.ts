import type { HeadFollower } from '../../core/follower/index.ts';
import type { P9Module } from './module.ts';
import { getRuntime, setRuntime } from '../../core/api/observations.ts';
import { observeP9Lanes } from './status.ts';
import { canonicalJson as json } from './persistence.ts';
/** Re-read the full registry and every escrow at one canonical pin, then permit
 * event following to resume. Changed immutable records remain a hard refusal. */
export async function reconcileP9(module: P9Module, follower: HeadFollower, block: bigint, now = Date.now()) {
    const store = module.planner.store.store, last = getRuntime<number>(store, 'p9:full-at');
    if (!getRuntime<boolean>(store, 'p9:head-gap') && last !== undefined && now - last < 86400000)
        return false;
    const gap = getRuntime<unknown>(store, 'p9:head-gap');
    // H22c: reconcile every recorded position (quarantined tokens included); observe and follow only active launches.
    const header = await module.header(block), p9 = module.planner.store, known = p9.positionsOf(module.planner.reader.portal!).map(p => p.launch);
    const active = new Set(p9.launches().map(l => l.token.toLowerCase()));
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
            if (active.has(fresh.token.toLowerCase()))
                await observeP9Lanes(module, fresh, block, now);
        }
        if (page.next <= start && start < total)
            throw Error('P9 reconciliation made no progress');
        start = page.next;
    } while (start < total);
    if ((await module.header(block)).hash !== header.hash)
        throw Error('P9 reconciliation block changed');
    await follower.reconciled(Number(block), known.filter(l => active.has(l.token.toLowerCase())).map(l => l.token), now, header.hash);
    setRuntime(store, 'p9:full-at', now, now);
    if (getRuntime(store, 'p9:head-gap') === gap)
        setRuntime(store, 'p9:head-gap', false, now);
    return true;
}
