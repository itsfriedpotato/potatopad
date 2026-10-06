import { HeadFollower } from "../../core/follower/index.ts";
import { p6p7Follower } from "./events.ts";
import { readStates } from "./read.ts";
import type { Address } from "viem";
import type { Store } from "../../core/store/index.ts";
import type { RpcPool } from "../../core/rpc/pool.ts";
import type { Action, SubmitResult } from "../../core/sender/index.ts";
import { MulticallReader } from "../../core/rpc/multicall.ts";
import { Planner } from "../../core/planner/index.ts";
import { tokenSideValue } from "../../core/pricer/index.ts";
import { observe, setRuntime, getRuntime, portalSnapshot } from "../../core/api/observations.ts";
import { Census } from "./census.ts";
import { PORTALS, counts } from "./discover.ts";
import { buckets, usd, subtract } from "./buckets.ts";
import type { RawState } from "./buckets.ts";
import { createQuotePricer } from "./quote-pricer.ts";
import { readLaunchPrice } from "./price.ts";
import { enqueueState } from "./planner.ts";
import type { LaunchValuation } from "./planner.ts";
import { dispatch } from "./runner.ts";
const CALLER: Address = "0x0000000000000000000000000000000000000001";
export class P6P7Runtime {
    readonly store: Store;
    readonly rpc: RpcPool;
    readonly planner: Planner;
    readonly census: Census;
    readonly follower: HeadFollower;
    constructor(store: Store, rpc: RpcPool) {
        this.store = store;
        this.rpc = rpc;
        this.planner = new Planner(store);
        this.census = new Census(store, new MulticallReader(rpc, CALLER), { onStates: (states, block) => this.accept(states, block) });
        this.planner.recoverReservations();
        this.follower = new HeadFollower(store, rpc, p6p7Follower(this.census.registry, () => this.census.markHeadGap()));
        this.census.restored(); // Explicit startup restoration; no network enumeration.
    }
    async follow() {
        const head = await this.rpc.blockNumber();
        await this.follower.tick(head);
    }
    async dirty() {
        // H22a: a quarantined launch's dirty marks are kept but not read until it is cleared.
        const pending = this.follower.pending(40).filter(d => {
            if (!this.census.registry.isQuarantined(d.token))
                return true;
            this.follower.defer(d, Date.now() + 3600000);
            return false;
        });
        if (!pending.length)
            return;
        for (const dirty of pending)
            this.follower.defer(dirty, Date.now() + 30000);
        const block = await this.rpc.blockNumber();
        const launches = pending.map(d => this.census.registry.get(d.token as Address));
        if (launches.some(l => !l))
            throw new Error('dirty launch no longer registered');
        const states = await readStates(this.census.reader, launches.filter(l => l !== undefined), block);
        await this.accept(states, block);
        for (let i = 0; i < states.length; i++)
            if (states[i]!.failures.length === 0)
                this.follower.ack(pending[i]!);
            else
                this.follower.defer(pending[i]!, Date.now() + 30000);
    }
    async accept(states: RawState[], block: number) {
        const pricer = createQuotePricer(this.store, this.rpc, () => block);
        const prices: Record<string, number> = {};
        for (const asset of new Set(states.flatMap(s => [s.launch.quote, s.launch.payout]))) {
            if (BigInt(asset) === 0n)
                continue;
            const price = await pricer.resolve(asset);
            if (price)
                prices[asset] = price.price;
        }
        for (const state of states) {
            // H22a: no observation and no target for a quarantined launch.
            if (this.census.registry.isQuarantined(state.launch.token))
                continue;
            const existing = this.store.db.get<{
                block: number;
            }>("SELECT block FROM keeper_observations WHERE module='p6p7' AND token=?", state.launch.token);
            if (existing && existing.block > block)
                continue; // Slow historical full pass cannot replace a newer tail observation.
            let valuation: LaunchValuation = { quotePrices: prices, tokenDecimals: 18 };
            const quotePrice = prices[state.launch.quote];
            if (quotePrice !== undefined)
                try {
                    valuation = { quotePrices: prices, ...await readLaunchPrice(this.rpc, state.launch, block, quotePrice) };
                }
                catch { /* unavailable token valuation stays unknown */ }
            // A newer tail can finish while the historical price RPC above is pending.
            const latest = this.store.db.get<{
                block: number;
            }>("SELECT block FROM keeper_observations WHERE module='p6p7' AND token=?", state.launch.token);
            if (latest && latest.block > block)
                continue;
            enqueueState(this.planner, state, valuation);
            const b = buckets(state), rawToken = subtract(state.balanceToken, state.accountedToken);
            const unallocatedQuote = usd(b.unallocated, state.launch.quote, prices);
            const tokenUsd = rawToken === 0n ? 0 : rawToken === null || valuation.tokenSpotUsd === undefined || valuation.poolQuoteReserveUsd === undefined || unallocatedQuote === null ? null : tokenSideValue(rawToken, valuation.tokenDecimals, valuation.tokenSpotUsd, valuation.poolQuoteReserveUsd, unallocatedQuote).usd;
            observe(this.store, "p6p7", state.launch.portal, state.launch.token, block, {
                collectable: usd(b.collectable, state.launch.quote, prices), unallocatedQuote, unallocatedToken: tokenUsd,
                creatorCredit: usd(b.creatorCredit, state.launch.quote, prices), holderReserve: usd(b.holderReserve, state.launch.payout, prices),
            });
            if (state.failures.length === 0)
                setRuntime(this.store, "census:p6p7", Date.now());
        }
    }
    async scan(full: boolean) {
        const now = Date.now();
        const schedule = this.store.db.get<{
            tail_at: number | null;
            full_at: number | null;
            head_gap: number;
        }>("SELECT tail_at,full_at,head_gap FROM registry_schedule WHERE module='p6p7'")!;
        if (full && schedule.full_at !== null && schedule.head_gap === 0 && now - schedule.full_at < 86400000)
            return;
        if (!full && schedule.tail_at !== null && now - schedule.tail_at < 90000)
            return;
        const block = await this.rpc.blockNumber();
        const ns = await counts(this.census.reader, block);
        PORTALS.forEach((p, i) => setRuntime(this.store, `expected:${p}`, ns[i]));
        const fullHash = full ? await this.follower.header(block) : undefined;
        const result = full ? await this.census.fullCensus(block) : await this.census.tick(block);
        if (result && full && result.states.every(state => state.failures.length === 0)) {
            try {
                await this.follower.reconciled(block, [], Date.now(), fullHash);
            }
            catch (error) {
                this.census.markHeadGap();
                throw error;
            }
        }
        if (result && !full && result.states.every(state => state.failures.length === 0)) {
            const successful = this.store.db.get<{
                tail_at: number | null;
            }>("SELECT tail_at FROM registry_schedule WHERE module='p6p7'")!.tail_at;
            if (successful !== null)
                setRuntime(this.store, "tail:p6p7", successful);
        }
    }
    snapshots() {
        return PORTALS.map(p => portalSnapshot(this.store, "p6p7", p, getRuntime<number>(this.store, `expected:${p}`) ?? null));
    }
    async dispatch(submit: (action: Action) => Promise<SubmitResult>) {
        this.planner.reconcileJournal();
        const priceNow = async (row: {
            token: string;
        }) => {
            const launch = this.census.registry.get(row.token as Address);
            if (!launch)
                return undefined;
            const block = await this.rpc.blockNumber();
            const pricer = createQuotePricer(this.store, this.rpc, () => block);
            const quote = await pricer.resolve(launch.quote);
            if (!quote)
                return undefined;
            return (await readLaunchPrice(this.rpc, launch, block, quote.price)).tokenSpotUsd;
        };
        for (const lane of ["normal", "big", "tail"] as const)
            await dispatch({ planner: this.planner, registry: this.census.registry, submit, priceNow }, lane);
        this.planner.alertOldest();
    }
}
