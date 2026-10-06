import { toEventSelector } from 'viem';
import type { Address, Hex } from 'viem';
import type { Action as SendAction } from '../../core/sender/index.ts';
import { p9Verifier, verifyP9 } from './receipts.ts';
import type { OutcomeDetail } from './receipts.ts';
import type { ReceiptLike } from '../../core/verify/index.ts';
import { P9Planner } from './planner.ts';
import type { PoolCandidate } from './planner.ts';
import type { Launch, Log } from './read.ts';
import { event } from './abi.ts';
import { canonicalJson } from './persistence.ts';
import { admitReorgRecovery, settleReorgAlert } from './reorg.ts';
import { activeP9Quarantine, applyP9Clear, isP9Quarantined, quarantineP9Position } from './quarantine.ts';
import { clearRequests, P9_MODULE, refuseClear } from '../../core/registry/quarantine.ts';
export class P9Module {
    readonly planner: P9Planner;
    constructor(planner: P9Planner) { this.planner = planner; }
    async header(block: bigint): Promise<{
        hash: Hex;
        timestamp: Hex;
    }> {
        const h = await this.planner.reader.rpc.request<{
            hash: Hex;
            timestamp: Hex;
        } | null>('eth_getBlockByNumber', [`0x${block.toString(16)}`, false]);
        if (!h || !/^0x[0-9a-fA-F]{64}$/.test(h.hash))
            throw Error('missing canonical block');
        return h;
    }
    async discover(block: bigint, pageSize = 100): Promise<Launch[]> {
        const { reader, store } = this.planner;
        if (!reader.portal)
            return [];
        const anchor = store.anchor(reader.portal);
        if (anchor) {
            if (block < BigInt(anchor.block))
                throw Error('discovery head regressed');
            if ((await this.header(BigInt(anchor.block))).hash.toLowerCase() !== anchor.block_hash)
                await this.reanchor(anchor, block);
        }
        const head = await this.header(block), start = store.cursor(reader.portal), page = await reader.discover(block, start, pageSize);
        if (page.status !== 'configured')
            throw Error('portal configuration changed');
        if ((await this.header(block)).hash !== head.hash)
            throw Error('discovery block changed');
        store.savePage(reader.portal, start, page.total, page.launches, block, head.hash);
        settleReorgAlert(store.store, 'discovery', reader.portal);
        return page.launches;
    }
    /** H22: the discovery anchor left the canonical chain. Re-read every recorded position at
     * `block` and move the anchor there. H22c (M's ruling): a position the canonical chain replaced
     * or removed quarantines the launch recorded there, in the same transaction as the anchor move
     * and under the same reorg rate limit; the canonical launch is recorded at that index, the
     * cursor follows a shrunken launchCount, and nothing else is touched. Every other launch and
     * discovery itself keep running. */
    async reanchor(anchor: { block: number; block_hash: string }, block: bigint): Promise<void> {
        const { reader, store } = this.planner, portal = reader.portal!;
        // H22c high-water: a read older than the recorded discovery anchor is not evidence.
        if (block < BigInt(anchor.block))
            throw Error('discovery head regressed');
        const known = store.positionsOf(portal), head = await this.header(block), fresh: Launch[] = [];
        let start = 0n, total: bigint | undefined;
        while (start < BigInt(known.length) && (total === undefined || start < total)) {
            const page = await reader.discover(block, start, Math.min(100, known.length - Number(start)));
            if (page.status !== 'configured')
                throw Error('portal configuration changed');
            if (total !== undefined && page.total !== total)
                throw Error('discovery launchCount changed within one block');
            total = page.total;
            if (total <= start)
                break; // the canonical chain has no launch at or beyond `start` (e.g. launchCount 0)
            if (page.next <= start || BigInt(page.launches.length) !== page.next - start)
                throw Error('discovery re-anchor made no progress');
            fresh.push(...page.launches);
            start = page.next;
        }
        if ((await this.header(block)).hash !== head.hash)
            throw Error('discovery block changed');
        if (known.some((k, i) => k.idx !== i))
            throw Error('recorded P9 positions are not contiguous');
        const changed = known.filter((k, i) => fresh[i] === undefined || canonicalJson(fresh[i]) !== canonicalJson(k.launch));
        const blockNo = Number(block), hash = head.hash.toLowerCase();
        store.reanchor(portal, anchor, block, head.hash, () => admitReorgRecovery(store.store, 'discovery', portal, { from: { ...anchor }, to: { block: blockNo, hash }, verified: known.length - changed.length, quarantined: changed.map(k => k.launch.token.toLowerCase()) }), db => {
            const now = Date.now();
            for (const k of changed) {
                const canonical = fresh[k.idx], token = k.launch.token.toLowerCase();
                const nowAt = fresh.findIndex(f => f.token.toLowerCase() === token);
                const cause = canonical === undefined ? 'removed' : nowAt >= 0 && nowAt !== k.idx ? 'moved' : 'replaced';
                quarantineP9Position(db, store.store, { portal, idx: k.idx, block: blockNo, blockHash: hash, cause, ...(canonical ? { fresh: canonical } : {}),
                    extra: { ...(cause === 'moved' ? { nowAt: { portal: portal.toLowerCase(), index: nowAt } } : {}), ...(total !== undefined ? { launchCount: Number(total) } : {}) } }, now);
            }
            for (const k of changed)
                if (fresh[k.idx] !== undefined)
                    store.insertLaunch(db, portal, k.idx, fresh[k.idx]!, block);
            // The only backwards cursor move: the chain itself no longer has that prefix.
            if (total !== undefined && store.cursor(portal) > total)
                db.run("UPDATE cursors SET value=?, updated_at=? WHERE module='p9' AND kind='portal' AND name=?", Number(total), now, portal.toLowerCase());
        });
    }
    /** H22c: apply each pending P9 clear request only if a canonical read at or above the discovery
     * high-water shows the same launch record at its index; otherwise refuse it with what was
     * observed. A read below the high-water leaves the request pending. Run after discover(block). */
    async applyQuarantineClears(block: bigint, now = Date.now()): Promise<void> {
        const { reader, store } = this.planner, pending = clearRequests(store.store, P9_MODULE);
        if (!pending.length)
            return;
        const portal = reader.portal?.toLowerCase(), anchor = portal ? store.anchor(portal as Address) : undefined;
        for (const req of pending) {
            if (req.portal !== portal) {
                refuseClear(store.store, req.id, { why: 'portal is not enumerated by this keeper', block: Number(block) }, now);
                continue;
            }
            const q = activeP9Quarantine(store.store.db, req.token);
            // A read older than the recorded discovery anchor, or than the evidence that quarantined
            // the launch, cannot clear it: stay pending.
            if (!anchor || block < BigInt(anchor.block) || (q && block < BigInt(q.block)))
                continue;
            const head = await this.header(block);
            // The recorded positions are only comparable with a chain on which the anchor is canonical;
            // otherwise the next discovery pass re-anchors (and quarantines) first. Stay pending.
            if ((await this.header(BigInt(anchor.block))).hash.toLowerCase() !== anchor.block_hash)
                continue;
            const total = await reader.call<bigint>('Portal', reader.portal!, 'launchCount', [], block);
            if (BigInt(req.idx) >= total) {
                refuseClear(store.store, req.id, { why: 'index is beyond the live launchCount', launchCount: Number(total), block: Number(block) }, now);
                continue;
            }
            // Live on chain but not paged in yet (discovery records at most one page per pass): stay pending.
            if (BigInt(req.idx) >= store.cursor(reader.portal!))
                continue;
            const page = await reader.discover(block, BigInt(req.idx), 1);
            if ((await this.header(block)).hash !== head.hash)
                throw Error('quarantine clear block changed');
            applyP9Clear(store.store, req, page.launches[0], Number(block), now);
        }
    }
    async followHolders(l: Launch, deploymentBlock: bigint, to: bigint, maxSpan = 1000n): Promise<void> {
        const { store, reader } = this.planner;
        if (maxSpan < 1n || maxSpan > 10000n)
            throw Error('invalid scan chunk');
        let old = store.scan(l.token);
        if (old && to < BigInt(old.block))
            throw Error('holder head regressed');
        if (old && (await this.header(BigInt(old.block))).hash.toLowerCase() !== old.block_hash) {
            // H22: rescan from the deployment block. Only one hash per token is kept, so the
            // depth of the reorg is unknown; membership is a retained superset, so this only adds.
            const orphaned = old;
            store.restartHolderScan(l.token, orphaned, () => admitReorgRecovery(store.store, 'holders', l.token, { from: { ...orphaned }, rescanFrom: Number(deploymentBlock) }));
            old = undefined;
        }
        let from = old ? BigInt(old.block) + 1n : deploymentBlock;
        while (from <= to) {
            const end = from + maxSpan - 1n < to ? from + maxSpan - 1n : to, header = await this.header(end);
            const logs = await reader.rpc.request<Log[]>('eth_getLogs', [{ address: l.token, fromBlock: `0x${from.toString(16)}`, toBlock: `0x${end.toString(16)}`, topics: [toEventSelector(event('Token', 'Transfer'))] }]);
            if ((await this.header(end)).hash !== header.hash)
                throw Error('holder block changed');
            store.applyTransfers(l.token, from, end, header.hash, logs, deploymentBlock);
            from = end + 1n;
        }
        settleReorgAlert(store.store, 'holders', l.token);
    }
    async plan(l: Launch, wallet: Address, block: bigint, pools: readonly PoolCandidate[] = []) {
        const p = this.planner;
        if (!p.wallets.some(w => w.toLowerCase() === wallet.toLowerCase()))
            throw Error('unknown sending wallet');
        // H22c: no target or send for a quarantined launch.
        if (isP9Quarantined(p.store.store.db, l.token))
            throw Error('P9 launch is quarantined (H22c)');
        const launches = p.store.launches();
        if (!launches.some(x => x.token.toLowerCase() === l.token.toLowerCase() && x.escrow.toLowerCase() === l.escrow.toLowerCase()))
            throw Error('unregistered launch');
        // C-1/C-3: R-CR-7 for THIS launch (its creator and payees against every keeper wallet), not all of them.
        await p.assertWallets([l], block);
        const timestamp = BigInt((await this.header(block)).timestamp);
        const row = p.store.store.db.get<{
            next_epoch: string;
        }>('SELECT next_epoch FROM p9_epoch_cursors WHERE token=?', l.token.toLowerCase());
        const creators = await p.creators(l, wallet, block, BigInt(row?.next_epoch ?? '0'));
        const candidates = [...await p.cranks(l, wallet, block), ...await p.dividends(l, wallet, block, p.store.holders(l.token)), ...creators.actions, ...await p.treasury(l, block), ...await p.desk(l, block, timestamp), ...await p.singletonActions(block), ...await p.markPools(pools, block)];
        const actions: SendAction[] = [], refused: {
            target: string;
            reason: string;
        }[] = [];
        const seen = new Set<string>();
        for (const action of candidates) {
            const target = action.targets[0]!;
            if (seen.has(target))
                continue;
            seen.add(target);
            try {
                p9Verifier.validate(action, wallet);
                if (await p.verified(action, wallet, block))
                    actions.push(action);
                else
                    refused.push({ target, reason: 'simulation did not prove completion' });
            }
            catch (error) {
                refused.push({ target, reason: String(error) });
            }
        }
        p.store.store.db.run('INSERT INTO p9_epoch_cursors(token,next_epoch) VALUES(?,?) ON CONFLICT(token) DO UPDATE SET next_epoch=excluded.next_epoch', l.token.toLowerCase(), creators.nextEpoch.toString());
        return { actions, refused, block };
    }
    async receipt(action: SendAction, receipt: ReceiptLike, l: Launch) {
        const result = verifyP9(receipt, action.proof, action.kind), block = BigInt(receipt.blockNumber);
        if (action.kind === 'crankBuy' || action.kind === 'crankLiquidity') {
            const group = action.kind === 'crankBuy' ? 0 : 1;
            if (result.verdict === 'proved')
                this.planner.store.schedule(l.token, group, block + this.planner.policy.rateBlocks, 'EXECUTED');
            else {
                const skipped = (result.details as OutcomeDetail[] | undefined)?.find(x => x.status === 'skipped');
                if (skipped?.reason !== undefined) {
                    const state = await this.planner.reader.state(this.planner.addresses.executor, l, block);
                    this.planner.reschedule(l.token, group, skipped.reason, block, BigInt(state.launchState![group === 0 ? 2 : 3]), state.bucketLevelsNow![group], state.bucketLevelsNow![group + 2]!);
                }
            }
        }
        return result;
    }
}
