import { toEventSelector } from 'viem';
import type { Address, Hex } from 'viem';
import type { Action as SendAction } from '../../core/sender/index.ts';
import { p9Verifier, verifyP9 } from './receipts.ts';
import type { OutcomeDetail } from './receipts.ts';
import type { ReceiptLike } from '../../core/verify/index.ts';
import { P9Planner } from './planner.ts';
import { mapLimit, SIMULATE_CONCURRENCY } from './planner.ts';
import type { PoolCandidate } from './planner.ts';
import type { Launch, Log } from './read.ts';
import { event } from './abi.ts';
import { canonicalJson } from './persistence.ts';
import type { P9Store } from './persistence.ts';
import { clearSkipRun } from '../../core/sender/index.ts';
import { admitReorgRecovery, settleReorgAlert } from './reorg.ts';
import { activeP9Quarantine, applyP9Clear, isP9Quarantined, quarantineP9Position } from './quarantine.ts';
import { clearRequests, P9_MODULE, refuseClear } from '../../core/registry/quarantine.ts';
import { raiseAlert } from '../../core/alerts/index.ts';
import { nullLogger } from '../../core/log/index.ts';
import { ar5Held, ar5Revert, clearAr5 } from './ar5.ts';
import type { AddonDuty } from './addon.ts';

/** A simulation that ran and did not prove the action's completion (the plan's refusal reason). */
const NOT_PROVED = 'simulation did not prove completion';
/** O-8 (step 3b): how long a header read may be reused by a later read of the same block in the same pass. */
export const HEADER_CACHE_MS = 2_000;
export class P9Module {
    readonly planner: P9Planner;
    /** O-9 (step 3b): launchCount as read by the last discovery, so a pass reads it once. */
    lastDiscovery: { block: bigint; total: bigint } | undefined;
    /** Run B18 item 1: the add-on's feeding duty, when p9.yaml has an `addon` block. */
    addon: AddonDuty | undefined;
    readonly #headers = new Map<bigint, { h: { hash: Hex; timestamp: Hex }; at: number }>();
    constructor(planner: P9Planner) { this.planner = planner; }
    /**
     * A canonical header, read fresh. O-8: a caller that passes `reuse` may get a header read in the last
     * HEADER_CACHE_MS instead. Only the BEFORE-read of a "read, then check the block did not change" pair, or a
     * timestamp lookup, may reuse: every reorg check of a recorded anchor and every after-read stays fresh (the
     * default), so a stale before-read can only fail the check, never pass it.
     */
    async header(block: bigint, reuse = false): Promise<{
        hash: Hex;
        timestamp: Hex;
    }> {
        const now = Date.now(), hit = this.#headers.get(block);
        if (reuse && hit && now - hit.at < HEADER_CACHE_MS)
            return hit.h;
        const h = await this.planner.reader.rpc.request<{
            hash: Hex;
            timestamp: Hex;
        } | null>('eth_getBlockByNumber', [`0x${block.toString(16)}`, false]);
        if (!h || !/^0x[0-9a-fA-F]{64}$/.test(h.hash))
            throw Error('missing canonical block');
        // A fresh read that disagrees with the cache means the chain changed under us: nothing cached is kept.
        if (hit && hit.h.hash.toLowerCase() !== h.hash.toLowerCase())
            this.#headers.clear();
        this.#headers.set(block, { h, at: now });
        if (this.#headers.size > 64)
            for (const [k, v] of this.#headers) if (now - v.at >= HEADER_CACHE_MS || this.#headers.size > 64) this.#headers.delete(k);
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
        const head = await this.header(block, true), start = store.cursor(reader.portal), page = await reader.discover(block, start, pageSize);
        if (page.status !== 'configured')
            throw Error('portal configuration changed');
        if ((await this.header(block)).hash !== head.hash)
            throw Error('discovery block changed');
        this.lastDiscovery = { block, total: page.total };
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
        const known = store.positionsOf(portal), head = await this.header(block, true), fresh: Launch[] = [];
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
            const head = await this.header(block, true);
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
            const end = from + maxSpan - 1n < to ? from + maxSpan - 1n : to, header = await this.header(end, true);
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
        // It completes before any candidate is built; the header read rides along (O-4: one round trip, not two).
        const [, header] = await Promise.all([p.assertWallets([l], block), this.header(block, true)]);
        const timestamp = BigInt(header.timestamp);
        const row = p.store.store.db.get<{
            next_epoch: string;
        }>('SELECT next_epoch FROM p9_epoch_cursors WHERE token=?', l.token.toLowerCase());
        // O-4 (step 3b): the duties read independently, so their reads go out together and are batched; the
        // candidate order is the same as when they ran one after another.
        const [creators, cranks, dividends, treasury, desk, singletons, marks, bonds] = await Promise.all([
            p.creators(l, wallet, block, BigInt(row?.next_epoch ?? '0')), p.cranks(l, wallet, block), p.dividends(l, wallet, block, p.store.holders(l.token)),
            p.treasury(l, block), p.desk(l, block, timestamp), p.singletonActions(block), p.markPools(pools, block), p.bondRefresh(l, block),
        ]);
        // Run B16 item 2(b) (AF-334): marks first, so a pool's mark is planned (and dispatched) before any dividend, and a
        // holder the dividend duty turned into a mark (`poolGate`) is one target with the factory scan's mark.
        const candidates = [...marks, ...cranks, ...dividends, ...creators.actions, ...treasury, ...desk, ...singletons, ...bonds];
        const actions: SendAction[] = [], refused: {
            target: string;
            reason: string;
        }[] = [];
        const seen = new Set<string>(), held: string[] = [];
        const unique = candidates.filter(action => {
            const target = action.targets[0]!;
            if (seen.has(target))
                return false;
            seen.add(target);
            // Run B13 item 5: a target whose payout reverted on a blocklist (AR-5) waits out its hold unsimulated.
            if (ar5Held(p.store.store, target, block)) { held.push(target); return false; }
            return true;
        });
        // O-4: the proving simulations run SIMULATE_CONCURRENCY at a time; verdicts are applied in candidate order.
        const verdicts = await mapLimit(unique, SIMULATE_CONCURRENCY, async (action) => {
            try {
                p9Verifier.validate(action, wallet);
                const v = await p.verifiedWith(action, wallet, block);
                if (v.proved) { clearAr5(p.store.store, action.targets[0]!); return undefined; }
                // Run B13 item 5: the blocklist revert is named, alerted once and held; any other revert as before.
                if (await p.noteAr5(l, action, v.revert, block)) return `AR-5: blocklisted (${ar5Revert(v.revert)!.message})`;
                return NOT_PROVED;
            }
            catch (error) {
                return String(error);
            }
        });
        // Run B15 item 2 (AF-253): a bond refresh that does not prove is a failed bond read: alerted, never only a refusal.
        // A simulation that threw (verdict text other than the not-proved one) is unknown and changes nothing.
        for (const [i, action] of unique.entries())
            if (action.kind === 'refreshBondPrice' && (verdicts[i] === undefined || verdicts[i] === NOT_PROVED))
                await p.noteBondRefresh(l, action, verdicts[i] === undefined, block, 'simulation');
        unique.forEach((action, i) => {
            const reason = verdicts[i];
            if (reason === undefined)
                actions.push(action);
            else
                refused.push({ target: action.targets[0]!, reason });
        });
        p.store.store.db.run('INSERT INTO p9_epoch_cursors(token,next_epoch) VALUES(?,?) ON CONFLICT(token) DO UPDATE SET next_epoch=excluded.next_epoch', l.token.toLowerCase(), creators.nextEpoch.toString());
        return { actions, refused, held, block };
    }
    async receipt(action: SendAction, receipt: ReceiptLike, l: Launch) {
        const result = verifyP9(receipt, action.proof, action.kind), block = BigInt(receipt.blockNumber);
        const hasSkipReason = (result.details as OutcomeDetail[] | undefined)?.some(x => x.status === 'skipped' && x.reason !== undefined) === true;
        // Run B15 item 2: an included refresh that emitted no BondPriceUpdated failed on chain; a proved one recovers.
        if (action.kind === 'refreshBondPrice' && (result.verdict === 'proved' || receipt.status === '0x1'))
            await this.planner.noteBondRefresh(l, action, result.verdict === 'proved', block, 'receipt');
        if (action.kind === 'crankBuy' || action.kind === 'crankLiquidity') {
            const group = action.kind === 'crankBuy' ? 0 : 1, held = this.planner.store.holdBlock(l.token, group);
            // Run B7 (B6 #2): a receipt from a block below the stored hold's block (settled late, or a newer pass
            // already re-read the views) is older evidence than that hold: it never moves it, in either direction.
            if (held !== undefined && block < held) { /* keep the newer hold */ }
            else if (result.verdict === 'proved')
                this.planner.store.schedule(l.token, group, block + this.planner.policy.rateBlocks, 'EXECUTED', block);
            else if (hasSkipReason) {
                const skipped = (result.details as OutcomeDetail[]).find(x => x.status === 'skipped')!;
                const state = await this.planner.reader.state(this.planner.addresses.executor, l, block);
                this.planner.reschedule(l.token, group, skipped.reason!, block, BigInt(state.launchState![group === 0 ? 2 : 3]), state.bucketLevelsNow![group], state.bucketLevelsNow![group + 2]!);
            }
        }
        // Day-one D1 follow-up: while the eth_call fallback is active the simulation cannot distinguish a skip
        // from real work, so a silent no-op (included, succeeded, no proving event and no skip reason) would be
        // re-sent every pass. Back off that exact (token, kind) target — at least the group rate window, doubling
        // per repeat up to 1200 blocks — and alert with the target and count. A proved receipt clears the streak.
        // AF-21 (R2 J5): a receipt carrying a skip reason (CrankSkipped: BUCKET, ROOM, …) is a paid no-op too. The
        // fallback simulation cannot see the skip either, and ROOM reschedules to the next block, so without this
        // the same skipped crank was re-sent and paid for every pass.
        if (this.planner.simulator.fallbackActive === true) {
            if (result.verdict === 'proved')
                this.planner.store.clearNoopBackoff(l.token, action.kind);
            else if (receipt.status === '0x1') {
                const skipReason = hasSkipReason ? (result.details as OutcomeDetail[]).find(x => x.status === 'skipped')!.reason! : null;
                const count = this.planner.store.recordNoopBackoff(l.token, action.kind, block, this.planner.policy.rateBlocks);
                raiseAlert(this.planner.store.store, nullLogger, `silent-noop:p9-fallback:${l.token}:${action.kind}`, 'warn',
                    { token: l.token, kind: action.kind, count, skipReason, note: skipReason === null ? 'eth_call fallback active: this target returned a silent no-op on chain; backed off to avoid re-sending it every pass' : 'eth_call fallback active: the executor skipped this crank on chain (CrankSkipped); counted as a no-op and backed off to avoid re-sending it every pass' }, Date.now());
            }
        }
        return result;
    }
}

/**
 * Round 8 T8: a P9 skip run (`skip-run:p9:<target>`, run B13 item 9) used to end only with a proved send of its target,
 * so once the work went away (another sender cranked it, the budget fell under minCrankRaw) the warn stood forever.
 * After a completed plan of `token` at `block`, a run whose target the plan did not consider (not among its actions,
 * refusals or AR-5 holds), that has no send in flight, and, for a crank, whose group is due (a group held by its own
 * schedule after a skip is not "gone": its next due pass decides) is cleared and its alert resolved. Returns the
 * targets cleared.
 */
export function settleSkipRuns(store: P9Store, token: string, plan: { actions: readonly { targets: readonly string[] }[]; refused: readonly { target: string }[]; held: readonly string[] },
    block: bigint, inFlight: (target: string) => boolean, now = Date.now()): string[] {
    const prefix = 'skip-run:p9:', considered = new Set([...plan.actions.flatMap(a => a.targets), ...plan.refused.map(r => r.target), ...plan.held].map(t => t.toLowerCase()));
    const cleared: string[] = [];
    for (const { key } of store.store.db.all<{ key: string }>("SELECT key FROM keeper_runtime WHERE key LIKE ? ESCAPE '\\'", `${prefix}${token.toLowerCase().replace(/[%_\\]/g, c => '\\' + c)}:%`)) {
        const target = key.slice(prefix.length), kind = target.split(':')[1];
        if (considered.has(target.toLowerCase()) || inFlight(target)) continue;
        const group = kind === 'crankBuy' ? 0 : kind === 'crankLiquidity' ? 1 : undefined;
        if (group !== undefined && !store.due(token as Address, group, block)) continue;
        if (clearSkipRun(store.store, key, now)) cleared.push(target);
    }
    return cleared;
}
