import { readFileSync } from 'node:fs';
import { decodeFunctionResult, encodeFunctionData, isAddress, zeroAddress } from 'viem';
import type { Address, Hex } from 'viem';
import type { Launch } from '../p9/read.ts';
import type { Store } from '../../core/store/index.ts';
import type { HolderRpc } from './follower.ts';
import { MulticallReader } from '../../core/rpc/multicall.ts';
import { LaunchRegistry } from '../../core/registry/index.ts';
import { createQuotePricer } from '../p6p7/quote-pricer.ts';
import { readLaunchPrice } from '../p6p7/price.ts';
import { QUOTES } from '../p6p7/buckets.ts';
import { PORTALS } from '../p6p7/discover.ts';
import type { Action, SubmitResult } from '../../core/sender/index.ts';
import type { P9Module } from '../p9/module.ts';
import { p9Action } from '../p9/receipts.ts';
import { ar5Held, clearAr5 } from '../p9/ar5.ts';
import { TRACKER } from './abi.ts';
import { HolderStore } from './store.ts';
import { HolderFollower } from './follower.ts';
import { HolderPlanner } from './planner.ts';
import { payout } from './actions.ts';
export interface HolderPolicy {
    p6p7FromBlock: Readonly<Record<string, number>>;
    p9: boolean;
    /** The Portal 8 runtime is on: the holder census runs (`p8: true` or `p8: "census"`). */
    p8?: boolean;
    /**
     * Run B14 item 2: Portal 8 dividend pushes may be planned (`p8: true` only). With `p8: "census"` the census runs and
     * `/status` `p8Holders` reports as with `true`, and no push is ever planned or sent, whatever send.json says.
     */
    p8Push?: boolean;
    intervalMs: number;
    scanSpan: number;
}
/** Run B14 item 2: the values of holderFile `p8`: absent or `false` (off), `"census"` (census only), `true` (census and pushes). */
export const HOLDER_P8_VALUES = 'true, false or "census"';
export function holderPolicy(file: string): HolderPolicy {
    const c = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    if (!c || typeof c !== 'object' || Array.isArray(c) || Object.keys(c).some(k => !['p6p7FromBlock', 'p9', 'p8', 'intervalMs', 'scanSpan'].includes(k)))
        throw Error('invalid holder config');
    // Run B14 item 2: one key, three exclusive states; any other value (a string "true", "push", "Census", 1) is refused by name.
    if (c.p8 !== undefined && typeof c.p8 !== 'boolean' && c.p8 !== 'census') throw Error(`invalid holder p8 flag: holderFile p8 must be ${HOLDER_P8_VALUES}`);
    if (typeof c.p9 !== 'boolean' || !Number.isSafeInteger(c.intervalMs) || Number(c.intervalMs) < 100 || Number(c.intervalMs) > 60000 || !Number.isInteger(c.scanSpan) || Number(c.scanSpan) < 1 || Number(c.scanSpan) > 10000)
        throw Error('invalid holder intervals');
    if (!c.p6p7FromBlock || typeof c.p6p7FromBlock !== 'object' || Array.isArray(c.p6p7FromBlock))
        throw Error('explicit holder deployment starts required');
    const starts: Record<string, number> = {};
    for (const [portal, start] of Object.entries(c.p6p7FromBlock)) {
        if (!isAddress(portal) || !PORTALS.includes(portal.toLowerCase() as Address) || !Number.isSafeInteger(start) || Number(start) < 0 || starts[portal.toLowerCase()] !== undefined)
            throw Error('invalid/duplicate holder portal start');
        starts[portal.toLowerCase()] = Number(start);
    }
    if (!Object.keys(starts).length && !c.p9 && !c.p8)
        throw Error('no holder modules configured');
    return { p6p7FromBlock: starts, p9: c.p9, p8: c.p8 === true || c.p8 === 'census', p8Push: c.p8 === true, intervalMs: Number(c.intervalMs), scanSpan: Number(c.scanSpan) };
}
export class HolderRuntime {
    readonly db: HolderStore;
    readonly follower: HolderFollower;
    readonly registry: LaunchRegistry;
    readonly rpc: HolderRpc;
    readonly policy: HolderPolicy;
    readonly reader: MulticallReader;
    constructor(store: Store, rpc: HolderRpc, policy: HolderPolicy) {
        this.db = new HolderStore(store);
        this.rpc = rpc;
        this.policy = policy;
        this.follower = new HolderFollower(this.db, rpc);
        this.registry = new LaunchRegistry(store);
        this.reader = new MulticallReader(rpc, '0x0000000000000000000000000000000000000001');
    }
    activeSources() {
        // H22a: a quarantined launch's source is kept but neither scanned, planned nor dispatched.
        return this.db.sources().filter(s => this.policy.p6p7FromBlock[s.portal] === s.from_block && !this.registry.isQuarantined(s.token));
    }
    register() {
        for (const l of this.registry.list()) {
            if (l.tracker === zeroAddress)
                continue;
            const fromBlock = this.policy.p6p7FromBlock[l.portal];
            if (fromBlock === undefined)
                continue;
            this.db.register({ source: l.tracker, token: l.token, payout: l.payout, portal: l.portal, fromBlock });
        }
        return this.activeSources().length;
    }
    async scan(block: number) { this.register(); return this.follower.tick(block, this.policy.scanSpan, this.activeSources()); }
    async plan(block: number) {
        const pricer = createQuotePricer(this.db.store, this.rpc, () => block);
        const planner = new HolderPlanner(this.db, this.reader, async (source, at) => {
            const launch = this.registry.get(source.token);
            if (!launch)
                throw Error('holder launch registry missing');
            if (source.payout === source.token) {
                const quote = await pricer.resolve(launch.quote);
                if (!quote)
                    return undefined;
                const value = await readLaunchPrice(this.rpc, launch, at, quote.price);
                return { price: value.tokenSpotUsd, decimals: value.tokenDecimals };
            }
            const quote = await pricer.resolve(source.payout), metadata = QUOTES[source.payout];
            return quote && metadata ? { price: quote.price, decimals: metadata.decimals } : undefined;
        });
        const seconds = Number(BigInt((await this.follower.header(block)).timestamp)), results = [], errors = [];
        for (const source of this.activeSources()) {
            try {
                if (this.db.rebuilding(source.source)) throw Error('holder source rebuilding');
                results.push(await planner.plan(source, block, seconds));
            }
            catch (error) {
                errors.push({ source: source.source, error: String(error) });
            }
        }
        return { sources: this.activeSources().length, results, errors };
    }
    /** Registry completeness, then R-CR-7 for the given launches only (C-1: one launch never stops the others). */
    async assertP9(module: P9Module, block: bigint, launches: readonly Launch[]) {
        const p = module.planner;
        if (!p.reader.portal)
            throw Error('P9 holder portal binding missing');
        const total = await p.reader.call<bigint>('Portal', p.reader.portal, 'launchCount', [], block);
        // Completeness counts recorded positions: a quarantined launch (H22c) is excluded, not missing.
        if (BigInt(p.store.recordedCount(p.reader.portal)) !== total)
            throw Error('P9 holder registry incomplete');
        if (launches.length)
            await p.assertWallets(launches, block);
    }
    async p9(module: P9Module, deploymentBlock: bigint, block: bigint, wallet: Address) {
        if (!this.policy.p9)
            return { launches: 0, eligible: 0, errors: [] };
        const p = module.planner, launches = p.store.launches();
        if (!launches.length)
            return { launches: 0, eligible: 0, errors: [] };
        await this.assertP9(module, block, []); // complete registry; R-CR-7 per launch below
        let eligible = 0;
        const errors: {token:Address;holder?:Address;error:string}[] = [];
        for (const l of launches) {
          try {
            await p.assertWallets([l], block);
            await module.followHolders(l, deploymentBlock, block, BigInt(this.policy.scanSpan));
            const [price, , ok] = await p.reader.call<readonly [
                bigint,
                bigint,
                boolean
            ]>('QuoteRegistry', p.addresses.quoteRegistry, 'priceUsd', [l.quote], block);
            const decimals = await p.external<number>(l.quote, 'function decimals() view returns(uint8)', 'decimals', [], block);
            if (!ok || price <= 0n || !Number.isInteger(decimals) || decimals > 36)
                throw Error('P9 holder quote unavailable');
            const threshold = (250000000000000000n * 10n ** BigInt(decimals) + price - 1n) / price;
            for (const holder of p.store.holders(l.token)) {
              try {
                const target = `${l.token}:dividend:${holder}`;
                if (await p.reader.call<boolean>('Token', l.token, 'isExcluded', [holder], block)) {
                    this.db.clear(target, Number(block));
                    // Round 8 T8: marked (by anyone): its p9:unmarkable-pool alert, if any, is settled.
                    p.settleUnmarkable(l.token, holder);
                    continue;
                }
                const raw = await p.reader.call<bigint>('Token', l.token, 'pendingOf', [holder], block);
                // Run B16 item 2(a) (AF-334): a pool is marked (the crank plans the mark), never paid; an unmarkable one is alerted.
                if (raw >= threshold && await p.poolGate(l, holder, block, wallet) !== 'pay') {
                    this.db.clear(target, Number(block));
                    continue;
                }
                if (raw >= threshold) {
                    this.db.observe(p9Action('claimDividendsFor', l.escrow, [holder], target, { holder, caller: wallet }), l.escrow, holder, Number(block), Number(raw) / 10 ** decimals * Number(price) / 1e18);
                    eligible++;
                }
                else {
                    this.db.clear(target, Number(block));
                    // Round 8 T8: below the floor, it is not gated: its p9:unmarkable-pool alert, if any, is settled.
                    p.settleUnmarkable(l.token, holder);
                }
              } catch(error) { errors.push({token:l.token,holder,error:String(error)}); }
            }
          } catch(error) { errors.push({token:l.token,error:String(error)}); }
        }
        return { launches: launches.length, eligible, errors };
    }
    async dispatch(wallet: Address, submit: (action: Action) => Promise<SubmitResult>, p9?: P9Module, now = Date.now()) {
        this.db.reconcile(now);
        const sources = new Set(this.activeSources().map(s => s.source));
        // H22c: a P9 job whose launch is quarantined waits an hour before anything is simulated.
        const p9Active = p9 ? new Set(p9.planner.store.launches().map(l => l.escrow.toLowerCase())) : undefined;
        const jobs = this.db.due(now).filter(job => {
            const action = JSON.parse(job.action) as Action;
            if (action.module === 'p9' && this.policy.p9 && p9Active && !p9Active.has(job.source.toLowerCase())) {
                this.db.defer(job.target, now + 3_600_000);
                return false;
            }
            const enabled = action.module === 'p9' ? this.policy.p9 : sources.has(job.source) && !this.db.rebuilding(job.source);
            if (!enabled) this.db.defer(job.target, now + 60000);
            return enabled;
        });
        if (!jobs.length)
            return;
        const first = jobs[0]!, stored = JSON.parse(first.action) as Action;
        const selected = stored.kind === 'holder-distribute' ? jobs.filter(j => j.source === first.source && j.kind === first.kind).slice(0, 40) : [first];
        let action = stored.kind === 'holder-distribute' ? payout(first.source, selected.map(j => j.holder!)) : stored;
        try {
            if (action.module === 'p9') {
                if (!p9 || !this.policy.p9)
                    throw Error('P9 holder runtime unavailable');
                const block = BigInt(await this.rpc.request('eth_blockNumber', []) as Hex);
                const launch = p9.planner.store.launches().find(l => l.escrow.toLowerCase() === first.source.toLowerCase());
                if (!launch)
                    throw Error('P9 holder launch quarantined or unregistered');
                await this.assertP9(p9, block, [launch]);
                action = p9Action('claimDividendsFor', first.source, [first.holder!], first.target, { holder: first.holder!, caller: wallet });
                // Run B13 item 5: a blocklisted holder (AR-5) waits out its hold (about an hour) with one alert, not a 30 s retry.
                if (ar5Held(this.db.store, first.target, block)) { this.db.defer(first.target, now + 3_600_000); return undefined; }
                // Run B16 item 2(a) (AF-334): checked again at the send's block: a holder that is a pool is never paid.
                if (await p9.planner.poolGate(launch, first.holder!, block, wallet) !== 'pay') { this.db.clear(first.target, Number(block)); return undefined; }
                const verdict = await p9.planner.verifiedWith(action, wallet, block);
                if (!verdict.proved) {
                    if (await p9.planner.noteAr5(launch, action, verdict.revert, block)) { this.db.defer(first.target, now + 3_600_000); return undefined; }
                    throw Error('P9 holder semantic simulation did not prove payout');
                }
                clearAr5(this.db.store, first.target);
                // H22c: the launch may have been quarantined while this job was simulated.
                if (!p9.planner.store.launches().some(l => l.escrow.toLowerCase() === first.source.toLowerCase()))
                    throw Error('P9 holder launch quarantined or unregistered');
            }
            else {
                const data = await this.rpc.request('eth_call', [{ from: wallet, to: action.to, data: action.data }, 'latest']) as Hex;
                const result = decodeFunctionResult({ abi: TRACKER, functionName: action.kind === 'holder-distribute' ? 'distribute' : action.kind as 'syncDeposit' | 'flushBank', data });
                if (result === 0n)
                    throw Error('holder simulation paid/moved zero');
            }
            if (action.module === 'holders' && this.db.rebuilding(first.source))
                throw Error('holder source rebuilding');
            // H22a: the launch may have been quarantined while this job was simulated.
            if (action.module === 'holders' && !this.activeSources().some(s => s.source === first.source))
                throw Error('holder source quarantined or inactive');
            const result = await submit(action);
            for (const job of selected)
                this.db.defer(job.target, now + (result.status === 'submitted' || result.status === 'journaled-unsent' ? 60000 : 30000));
            return result;
        }
        catch (error) {
            for (const job of selected)
                this.db.defer(job.target, now + 30000);
            throw error;
        }
    }
}
