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
    /** H22: the discovery anchor left the canonical chain. Re-read every persisted launch at
     * `block`; if each is unchanged, move the anchor there. A launch that the canonical chain
     * replaced or removed stays a hard refusal: its jobs, holders and journal rows need an
     * operator decision, and silently deleting them could strand owed work. */
    async reanchor(anchor: { block: number; block_hash: string }, block: bigint): Promise<void> {
        const { reader, store } = this.planner, portal = reader.portal!;
        const known = store.launchesOf(portal), head = await this.header(block);
        let start = 0n;
        while (start < BigInt(known.length)) {
            const page = await reader.discover(block, start, Math.min(100, known.length - Number(start)));
            if (page.status !== 'configured')
                throw Error('portal configuration changed');
            if (page.total < BigInt(known.length))
                throw Error('discovery reorg removed persisted launches: operator reconciliation required');
            if (page.next <= start)
                throw Error('discovery re-anchor made no progress');
            page.launches.forEach((fresh, i) => {
                if (canonicalJson(fresh) !== canonicalJson(known[Number(start) + i]))
                    throw Error(`discovery reorg replaced launch ${Number(start) + i}: operator reconciliation required`);
            });
            start = page.next;
        }
        if ((await this.header(block)).hash !== head.hash)
            throw Error('discovery block changed');
        store.reanchor(portal, anchor, block, head.hash, () => admitReorgRecovery(store.store, 'discovery', portal, { from: { ...anchor }, to: { block: Number(block), hash: head.hash.toLowerCase() }, verified: known.length }));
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
        const launches = p.store.launches();
        if (!launches.some(x => x.token.toLowerCase() === l.token.toLowerCase() && x.escrow.toLowerCase() === l.escrow.toLowerCase()))
            throw Error('unregistered launch');
        await p.assertWallets(launches, block);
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
