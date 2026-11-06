import { decodeFunctionResult, encodeFunctionData, parseAbi, zeroAddress } from 'viem';
import type { Address, Hex, Abi } from 'viem';
import type { Action as SendAction } from '../../core/sender/index.ts';
import type { ReceiptLike } from '../../core/verify/index.ts';
import { P9Reader } from './read.ts';
import type { Launch } from './read.ts';
import { P9Store } from './persistence.ts';
import { p9Action, verifyP9 } from './receipts.ts';
import type { OutcomeDetail } from './receipts.ts';
import { alertText, firing, raiseAlert, resolveAlert } from '../../core/alerts/index.ts';
import { nullLogger } from '../../core/log/index.ts';
import { getRuntime, setRuntime } from '../../core/api/observations.ts';
import { AllEndpointsFailed, DeterministicRpcError, EndpointFailure } from '../../core/rpc/errors.ts';
import { AR5_HOLD_BLOCKS, ar5Parties, ar5Revert, clearAr5, holdAr5 } from './ar5.ts';
export interface P9Addresses {
    executor: Address;
    router: Address;
    creatorRegistry: Address;
    desk: Address;
    lineControl: Address;
    quoteRegistry: Address;
}
export interface P9Policy {
    floorRaw: Readonly<Record<string, bigint>>; /** Source-pinned ArgusV6Fees K=10, BUCKET_WINDOW=1200. */
    rateBlocks: bigint;
    bucketWindow: bigint;
    creatorEpochPage: number;
    /**
     * Day-one D1 item 1: optional insurance duty. Present only when the operator turns it on
     * (config `params.bondRefresh.enabled: true`); undefined means the duty never emits anything.
     * `cadenceBlocks` is the per-quote re-emit floor and is validated < 120 blocks by config.
     */
    bondRefresh?: { cadenceBlocks: bigint } | undefined;
}
/** Mandatory execution simulation with logs. eth_call returning 0x alone cannot distinguish a skip. */
export interface ActionSimulator {
    simulate(action: SendAction, from: Address, block: bigint): Promise<ReceiptLike>;
    /** Day-one D1 follow-up: true while this simulator is on the eth_call fallback (no proving logs available). */
    fallbackActive?: boolean;
}
export interface PoolCandidate {
    token: Address;
    pool: Address;
    factory: Address;
}
/** At most `limit` of `fn` in flight at once; results in input order. Rejects with the first error. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
    const out: R[] = new Array(items.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (next < items.length) {
            const i = next++;
            out[i] = await fn(items[i]!, i);
        }
    }));
    return out;
}
/** O-4 (step 3b): simulations in flight at once per plan (reads are batched separately). */
export const SIMULATE_CONCURRENCY = 8;
/** Run B15 item 2 (AF-253): the bond-refresh duty's refresh of a quote failed (simulated, or included, without `BondPriceUpdated`). */
export const BOND_REFRESH_FAILED_ALERT = 'p9:bond-refresh-failed';
/** Run B16 item 2(a): a dividend holder that looks like a DEX pool (answers `factory()`) but cannot be marked: never paid. */
export const UNMARKABLE_POOL_ALERT = 'p9:unmarkable-pool';
/** Round 8 T8: how often the monitor simulates a quote's bond read (about 50 s at Arc's 0.5 s blocks; the stored bond price serves 119 blocks). */
export const BOND_PROBE_BLOCKS = 100n;
const MARK_POOL_ABI = parseAbi(['function markPool(address)']);
/** An RPC that did not answer (every endpoint failed, a timeout), as opposed to an answer: a revert, or a reply that does not decode. */
export function isTransportFailure(error: unknown): boolean {
    if (error instanceof DeterministicRpcError) return error.kind !== 'revert';
    return error instanceof AllEndpointsFailed || error instanceof EndpointFailure;
}
/** `QuoteKind.BASKET` (ArgusV6Types.sol: `enum QuoteKind { TOKEN, BASKET }`). */
export const QUOTE_KIND_BASKET = 1;
export class P9Planner {
    readonly reader: P9Reader;
    readonly store: P9Store;
    readonly addresses: P9Addresses;
    readonly wallets: readonly Address[];
    readonly policy: P9Policy;
    readonly simulator: ActionSimulator;
    constructor(reader: P9Reader, store: P9Store, addresses: P9Addresses, wallets: readonly Address[], policy: P9Policy, simulator: ActionSimulator) {
        this.reader = reader;
        this.store = store;
        this.addresses = addresses;
        this.wallets = wallets;
        this.policy = policy;
        this.simulator = simulator;
        if (wallets.length === 0 || new Set(wallets.map(a => a.toLowerCase())).size !== wallets.length)
            throw Error('unique keeper wallets required');
        if (policy.rateBlocks !== 10n || policy.bucketWindow !== 1200n)
            throw Error('policy differs from source-pinned crank constants');
        if (!Number.isSafeInteger(policy.creatorEpochPage) || policy.creatorEpochPage < 1 || policy.creatorEpochPage > 100)
            throw Error('invalid creator epoch page');
        for (const f of Object.values(policy.floorRaw))
            if (f < 1n)
                throw Error('positive raw floors required');
        // Lane removal (2026-10-10): the D1 lock signals (`lock-pending:*`, `lock-deferred:*`) no longer exist, so
        // nothing would ever resolve one a pre-follow-up build left firing in this store. Retire them once here.
        for (const prefix of ['lock-pending:', 'lock-deferred:'])
            for (const { key } of firing(store.store, prefix))
                resolveAlert(store.store, key);
    }
    floor(quote: Address) { const value = this.policy.floorRaw[quote.toLowerCase()]; if (value === undefined)
        throw Error('unknown quote floor'); return value; }
    forbidden(address: Address) { return this.wallets.some(w => w.toLowerCase() === address.toLowerCase()); }
    /** R-CR-7 for the given launches only. C-1/C-3: callers pass the ONE launch they plan, so one
     * launch naming a keeper wallet (or one unreadable launch) stops that launch alone, in O(1) reads.
     * J11 / AF-121: the creator of record (payouts, the registry), not `Launched.launcher` (the address key). */
    async assertWallets(launches: readonly Launch[], block: bigint): Promise<void> {
        for (const l of launches) {
            const [creator, payees] = await Promise.all([
                this.reader.call<Address>('CreatorRegistry', this.addresses.creatorRegistry, 'creatorOfRecord', [l.token], block),
                this.reader.call<Address[]>('CreatorRegistry', this.addresses.creatorRegistry, 'payeesOf', [l.token], block),
            ]);
            if ([creator, ...payees].some(a => this.forbidden(a)))
                throw Error(`R-CR-7 keeper is creator/payee: ${l.token}`);
        }
    }
    async external<T>(to: Address, signature: string, name: string, args: readonly unknown[], block: bigint): Promise<T> {
        const abi = parseAbi([signature] as readonly string[]) as Abi;
        const data = encodeFunctionData({ abi, functionName: name, args });
        const result = await this.reader.rpc.request<Hex>('eth_call', [{ to, data }, `0x${block.toString(16)}`]);
        return decodeFunctionResult({ abi, functionName: name, data: result }) as T;
    }
    async verified(action: SendAction, wallet: Address, block: bigint): Promise<boolean> {
        return (await this.verifiedWith(action, wallet, block)).proved;
    }
    /** Run B13 item 5: the verdict with the simulation's revert text, so a caller can name an AR-5 revert. */
    async verifiedWith(action: SendAction, wallet: Address, block: bigint): Promise<{ proved: boolean; revert: string | undefined }> {
        const receipt = await this.simulator.simulate(action, wallet, block);
        return { proved: verifyP9(receipt, action.proof, action.kind).verdict === 'proved', revert: receipt.revert };
    }
    /**
     * Run B13 item 5: which of `addresses` the quote's issuer blocklisted, by the quote's own `isBlacklisted(address)`
     * (Circle's FiatToken; Arc's WETH answers through the USDC blocklist). Null when the quote has no such read.
     */
    async blocklisted(quote: Address, addresses: readonly (Address | null)[], block: bigint): Promise<Address[] | null> {
        const out: Address[] = [];
        for (const address of addresses) {
            if (address === null) continue;
            try {
                if (await this.external<boolean>(quote, 'function isBlacklisted(address) view returns (bool)', 'isBlacklisted', [address], block)) out.push(address);
            } catch { return null; }
        }
        return out;
    }
    /** Run B13 item 5: an AR-5 revert of `action`'s simulation holds its target and raises `p9:ar-5:<target>`. */
    async noteAr5(l: Launch, action: SendAction, revert: string | undefined, block: bigint): Promise<boolean> {
        const ar5 = ar5Revert(revert);
        if (!ar5) return false;
        const parties = ar5Parties(action, l, this.addresses.router);
        const blocklisted = await this.blocklisted(l.quote, [parties.from, parties.to], block);
        holdAr5(this.store.store, nullLogger, { target: action.targets[0]!, token: l.token, parties, blocklisted, message: ar5.message, revert, block });
        return true;
    }
    /** Fresh views remain authoritative; receipt skip reasons only delay the next simulation. */
    async cranks(l: Launch, wallet: Address, block: bigint): Promise<SendAction[]> {
        const state = await this.reader.state(this.addresses.executor, l, block);
        const stamps = state.launchState!, levels = state.bucketLevelsNow!;
        // Lane removal (2026-10-10): the BUY group spends the burn lane alone.
        const budgets = [state.budgets.burn!, state.budgets.liquidity!];
        const out: SendAction[] = [];
        for (const group of [0, 1] as const) {
            if (!this.store.due(l.token, group, block) || budgets[group]! < state.minCrankRaw! || budgets[group] === 0n)
                continue;
            const last = BigInt(stamps[group === 0 ? 2 : 3]);
            if (block < last + this.policy.rateBlocks) {
                this.store.schedule(l.token, group, last + this.policy.rateBlocks, 'RATE', block);
                continue;
            }
            const kind = group === 0 ? 'crankBuy' : 'crankLiquidity';
            // Day-one D1 follow-up: while the eth_call fallback is active, a target that returned a silent no-op
            // on chain is held off until its backoff expires — the fallback cannot tell a skip from real work,
            // so without this the same no-op crank would be re-sent every pass. Outside fallback this is a no-op.
            if (this.simulator.fallbackActive && !this.store.noopBackoffDue(l.token, kind, block))
                continue;
            const action = p9Action(kind, this.addresses.executor, [l.token], `${l.token}:${kind}`, { token: l.token });
            const simulation = await this.simulator.simulate(action, wallet, block);
            const verdict = verifyP9(simulation, action.proof, action.kind);
            if (verdict.verdict === 'proved') {
                out.push(action);
                this.store.clearCrankSimFail(l.token, group);
                clearAr5(this.store.store, action.targets[0]!);
            }
            else if (await this.noteAr5(l, action, simulation.revert, block)) {
                // Run B13 item 5: a blocklisted escrow (AR-5) cannot pay the lane: hold the group about an hour, no streak.
                this.store.schedule(l.token, group, block + AR5_HOLD_BLOCKS, `AR-5: blocklisted (${ar5Revert(simulation.revert)!.message})`, block);
                this.store.clearCrankSimFail(l.token, group);
            }
            else {
                const detail = (verdict.details as OutcomeDetail[] | undefined)?.find(d => d.status === 'skipped');
                if (detail?.reason !== undefined) {
                    // A known skip reason is a durable explanation, not a failure: reschedule and clear the streak.
                    this.reschedule(l.token, group, detail.reason, block, last, levels[group], levels[group + 2]!);
                    this.store.clearCrankSimFail(l.token, group);
                }
                else {
                    // Day-one D1 item 2: a crank whose simulation reverts (or proves nothing) with NO skip reason
                    // used to be dropped silently. Back it off instead of re-simulating every pass, and once it
                    // has failed twice in a row raise an alert carrying the token, crank group and revert data.
                    const fails = this.store.recordCrankSimFail(l.token, group, block);
                    this.store.schedule(l.token, group, block + this.policy.rateBlocks, `SIM-FAIL x${fails} backoff`, block);
                    if (fails >= 2)
                        raiseAlert(this.store.store, nullLogger, `reverted:${l.token}:${group}`, 'warn',
                            { token: l.token, group, fails, revert: simulation.revert ?? null, verdict: verdict.verdict, unproved: verdict.unproved }, Date.now());
                }
            }
        }
        return out;
    }
    reschedule(token: Address, group: 0 | 1, reason: number, block: bigint, last: bigint, level: bigint, cap: bigint) {
        if (reason === 0)
            this.store.schedule(token, group, block + 1n, 'DUST: re-read budget', block);
        else if (reason === 1)
            this.store.schedule(token, group, last + this.policy.rateBlocks > block ? last + this.policy.rateBlocks : block + 1n, 'RATE', block);
        else if (reason === 2)
            this.store.schedule(token, group, block + 1n, 'ROOM: re-simulate after head/sell pressure', block);
        else if (reason === 3) {
            // Conservatively wait for full current group allowance; no float division or invented trade sizing.
            const deficit = cap > level ? cap - level : 0n;
            const wait = cap > 0n ? (deficit * this.policy.bucketWindow + cap - 1n) / cap : 1n;
            this.store.schedule(token, group, block + (wait > 0n ? wait : 1n), 'BUCKET', block);
        }
        else
            throw Error('unknown CrankSkipped reason');
    }
    async dividends(l: Launch, wallet: Address, block: bigint, holders: readonly Address[]): Promise<SendAction[]> {
        // O-4: every holder's two reads are issued together (one batched request), not two round trips per holder.
        const floor = this.floor(l.quote);
        const reads = await Promise.all(holders.map(holder => Promise.all([
            this.reader.call<boolean>('Token', l.token, 'isExcluded', [holder], block),
            this.reader.call<bigint>('Token', l.token, 'pendingOf', [holder], block),
        ])));
        const payable = holders.filter((_, i) => !reads[i]![0] && reads[i]![1] >= floor);
        // Round 8 T8: a holder no longer payable (marked by anyone, so excluded, or its pending below the floor) is not
        // gated again, so its `p9:unmarkable-pool` alert is settled here; before, it fired forever.
        holders.forEach((holder, i) => { if (reads[i]![0] || reads[i]![1] < floor) this.settleUnmarkable(l.token, holder); });
        // Run B16 item 2(a) (AF-334): a holder with code is checked before it is paid: a markable pool is marked instead
        // (the mark forfeits its pending to the router; a payment would strand it in the pool), a pool that cannot be
        // marked is never paid (alerted).
        const gates = await Promise.all(payable.map(holder => this.poolGate(l, holder, block, wallet)));
        const out: SendAction[] = [];
        payable.forEach((holder, i) => {
            const gate = gates[i]!;
            if (gate === 'pay') out.push(p9Action('claimDividendsFor', l.escrow, [holder], `${l.token}:dividend:${holder}`, { holder, caller: wallet }));
            else if (gate === 'mark') out.push(p9Action('markPool', l.token, [holder], `${l.token}:pool:${holder}`, { pool: holder }));
        });
        return out;
    }
    /**
     * Run B16 item 2(a) (Andrew round 7, AF-334: `Escrow.claimDividendsFor(pool)` lets anyone push an unmarked pool's
     * dividends into the pool, where a v3 or CL pool strands them). Before a dividend is paid to `holder`:
     * - no code (an account): `pay`;
     * - code, and `token.markPool(holder)` succeeds in an `eth_call` at `block` (permissionless: any caller, here the
     *   keeper wallet; the token checks `factory()`, LineControl's `dexFactories`, the pair and the factory's lookup):
     *   `mark` (plan the mark, never the payment);
     * - code, the mark reverts, and the holder answers `factory()` with a non-zero address: `unmarkable` (a pool on a
     *   venue LineControl does not list, or one its factory does not confirm): never paid, `p9:unmarkable-pool` (warn);
     * - code, the mark reverts and no `factory()` answer (a wallet contract, a Safe): `pay`.
     * Round 8 T8: `factory()` alone is not a pool: smart wallets answer it too (an ERC-4337 account naming its deployer),
     * and were never paid. A holder that answers `factory()` is `unmarkable` only when it is also shaped like a pool of
     * this token: `token0()` or `token1()` (Uniswap v2/v3, Slipstream, Aerodrome) or `coins(0)` or `coins(1)` (Curve)
     * names the launch token. Anything else is `pay`. A pool of another shape that holds the token is paid as before
     * the AF-334 gate (the venue list on LineControl is the real defence; a v4 pool is held by the PoolManager, which
     * answers none of these).
     * An RPC failure (not an answer) throws: the holder is not paid this pass.
     */
    async poolGate(l: Launch, holder: Address, block: bigint, from?: Address): Promise<'pay' | 'mark' | 'unmarkable'> {
        const tag = `0x${block.toString(16)}`, key = `${UNMARKABLE_POOL_ALERT}:${l.token.toLowerCase()}:${holder.toLowerCase()}`;
        const code = await this.reader.rpc.request<Hex>('eth_getCode', [holder, tag]);
        if (typeof code !== 'string') throw Error('eth_getCode returned no code');
        if (code === '0x' || /^0x0*$/.test(code)) { this.#settleUnmarkable(key); return 'pay'; }
        let revert: string;
        try {
            const data = encodeFunctionData({ abi: MARK_POOL_ABI, functionName: 'markPool', args: [holder] });
            await this.reader.rpc.request<Hex>('eth_call', [{ from: from ?? this.wallets[0]!, to: l.token, data }, tag]);
            this.#settleUnmarkable(key);
            return 'mark';
        } catch (error) {
            if (isTransportFailure(error)) throw error;
            revert = alertText(error);
        }
        let factory: Address;
        try { factory = await this.external<Address>(holder, 'function factory() view returns (address)', 'factory', [], block); }
        catch (error) {
            if (isTransportFailure(error)) throw error;
            this.#settleUnmarkable(key);
            return 'pay';
        }
        if (factory.toLowerCase() === zeroAddress) { this.#settleUnmarkable(key); return 'pay'; }
        if (!(await this.#pairOf(holder, l.token, block))) { this.#settleUnmarkable(key); return 'pay'; }
        raiseAlert(this.store.store, nullLogger, key, 'warn', { token: l.token, holder, factory, markRevert: revert, block: block.toString(),
            note: 'a dividend holder with code answers factory() but token.markPool(holder) reverts: it looks like a DEX pool the token cannot mark (its factory is not on LineControl.dexFactories, or the factory does not confirm it). Its dividends are NOT pushed (a pool would strand them, AF-334). If the factory should be listed, that is a Safe decision (LineControl.addDexFactory); the keeper never sends for it' }, Date.now());
        return 'unmarkable';
    }
    #settleUnmarkable(key: string) { resolveAlert(this.store.store, key); }
    /** Round 8 T8: settle `p9:unmarkable-pool:<token>:<holder>` (the holder is no longer gated: marked, or not payable). */
    settleUnmarkable(token: Address, holder: Address) { this.#settleUnmarkable(`${UNMARKABLE_POOL_ALERT}:${token.toLowerCase()}:${holder.toLowerCase()}`); }
    /** Round 8 T8: does `holder` name `token` as one side of a pair (token0/token1) or a Curve coin (coins(0), coins(1))? */
    async #pairOf(holder: Address, token: Address, block: bigint): Promise<boolean> {
        const reads: [string, string, readonly unknown[]][] = [
            ['function token0() view returns (address)', 'token0', []], ['function token1() view returns (address)', 'token1', []],
            ['function coins(uint256) view returns (address)', 'coins', [0n]], ['function coins(uint256) view returns (address)', 'coins', [1n]]];
        for (const [sig, name, args] of reads) {
            try {
                const side = await this.external<Address>(holder, sig, name, args, block);
                if (typeof side === 'string' && side.toLowerCase() === token.toLowerCase()) return true;
            } catch (error) { if (isTransportFailure(error)) throw error; }
        }
        return false;
    }
    /**
     * Day-one D1 item 1: QuoteRegistry.refreshBondPrice(quote) insurance duty. Emits at most one refresh
     * per pass, and only when ALL hold: the duty is enabled (policy.bondRefresh set), the launch's quote is
     * NOT a USD quote (a USD quote never needs a USD bond-price refresh), the launch has not bonded yet, its
     * reference tick is within the hook's own BOND_NEAR_TICKS band of the bond tick, and the per-quote cadence
     * floor (< 120 blocks) has elapsed. The simulation in plan() is still authoritative: a refresh that would
     * not change the stored price simulates to (0,false), emits no BondPriceUpdated, and is refused there — so
     * this never sends a no-op. Defaults OFF; turning it on is config only.
     */
    async bondRefresh(l: Launch, block: bigint): Promise<SendAction[]> {
        const cfg = this.policy.bondRefresh;
        if (!cfg || !this.store.bondRefreshDue(l.quote, block))
            return [];
        if (await this.reader.call<boolean>('QuoteRegistry', this.addresses.quoteRegistry, 'isUsd', [l.quote], block))
            return [];
        if (await this.reader.call<boolean>('TaxHook', l.hook, 'bonded', [], block))
            return [];
        const [live, refTick, near] = await Promise.all([
            this.reader.call<readonly [number, bigint]>('TaxHook', l.hook, 'bondTickLive', [], block),
            this.reader.call<number>('TaxHook', l.hook, 'effectiveRefTick', [], block),
            this.reader.call<bigint>('TaxHook', l.hook, 'BOND_NEAR_TICKS', [], block),
        ]);
        const bondTick = live[0];
        // Symmetric band around the bond tick; the hook publishes the exact width (BOND_NEAR_TICKS).
        if (BigInt(Math.abs(bondTick - refTick)) > (near < 0n ? -near : near))
            return [];
        const action = await this.bondRefreshAction(l.quote, block);
        // AF-86 (run B4): nothing to refresh (a basket of USD constituents only), but the next check is still scheduled.
        this.store.scheduleBondRefresh(l.quote, block + cfg.cadenceBlocks);
        return action ? [action] : [];
    }
    /**
     * The `refreshBondPrice(quote)` action, or null when there is nothing to refresh. AF-20: a basket's refresh emits one
     * BondPriceUpdated per non-USD constituent and none for the basket, so its proof names every one of them; a basket of
     * USD constituents only has nothing to refresh.
     */
    async bondRefreshAction(quote: Address, block: bigint): Promise<SendAction | null> {
        const match: Record<string, string> = { quote };
        if (Number(await this.reader.call<number>('QuoteRegistry', this.addresses.quoteRegistry, 'kind', [quote], block)) === QUOTE_KIND_BASKET) {
            const [constituents] = await this.reader.call<readonly [readonly Address[], readonly bigint[]]>('QuoteRegistry', this.addresses.quoteRegistry, 'basketParts', [quote], block);
            const usd = await Promise.all(constituents.map(c => this.reader.call<boolean>('QuoteRegistry', this.addresses.quoteRegistry, 'isUsd', [c], block)));
            const priced = [...new Set(constituents.filter((_, i) => !usd[i]).map(c => c.toLowerCase()))];
            if (priced.length === 0) return null;
            match.constituents = priced.join(',');
        }
        return p9Action('refreshBondPrice', this.addresses.quoteRegistry, [quote], `registry:refreshBondPrice:${quote}`, match);
    }
    /** Launches seen bonded (permanent: the bond latch never clears), so the probe below reads each one at most once. */
    #bonded = new Set<string>();
    /**
     * Round 8 T8: the bond read, simulated read-only from the monitor, with or without the duty. The refresh duty is
     * OFF by M's ruling (AF-03), so before this nothing ever exercised `refreshBondPrice` and `p9:bond-refresh-failed`
     * could not fire: a bond path that fails (a drained primary, an add-on reader that refuses, a basket constituent)
     * went unseen until a launch failed to latch. For a non-USD launch quote with at least one unbonded launch, at most
     * every BOND_PROBE_BLOCKS blocks: `refreshBondPrice(quote)` is simulated (eth_simulateV1, never sent) and its outcome
     * goes to `noteBondRefresh` (source `monitor`): not proved raises the critical alert, proved resolves it. A
     * simulation that throws (an RPC failure) leaves the alert as it is and is the runner's `p9:monitor-error:bond:*`.
     */
    async probeBondRefresh(quote: Address, launches: readonly Launch[], block: bigint): Promise<'proved' | 'failed' | 'skipped'> {
        const key = `p9:bond-probe:${quote.toLowerCase()}`, next = getRuntime<{ next: string }>(this.store.store, key);
        if (next && BigInt(next.next) > block) return 'skipped';
        if (await this.reader.call<boolean>('QuoteRegistry', this.addresses.quoteRegistry, 'isUsd', [quote], block)) return 'skipped';
        let launch: Launch | undefined;
        for (const l of launches) {
            if (this.#bonded.has(l.token.toLowerCase())) continue;
            if (await this.reader.call<boolean>('TaxHook', l.hook, 'bonded', [], block)) { this.#bonded.add(l.token.toLowerCase()); continue; }
            launch = l;
            break;
        }
        setRuntime(this.store.store, key, { next: (block + BOND_PROBE_BLOCKS).toString() });
        if (!launch) return 'skipped';
        const action = await this.bondRefreshAction(quote, block);
        if (!action) return 'skipped';
        const v = await this.verifiedWith(action, this.wallets[0] ?? zeroAddress, block);
        await this.noteBondRefresh(launch, action, v.proved, block, 'monitor');
        return v.proved ? 'proved' : 'failed';
    }
    /**
     * Run B15 item 2 (AF-253): a bond refresh's outcome, where the keeper refreshes a bond (the duty above; the keeper
     * reads no bond anywhere else: it never calls `bondPriceUsd`, and `refreshBond` on the hook is not planned). A
     * refresh that does not prove (`refreshBondPrice` returned (0,false): no `BondPriceUpdated`), in its simulation or in
     * its included receipt, raises `p9:bond-refresh-failed:<quote>` instead of being dropped with the plan's refusals;
     * a later proved one resolves it. **Critical**, because the duty plans a refresh only for an unbonded launch within
     * the hook's BOND_NEAR_TICKS of its bond, and the hook's own bond check reads the same shared price through the
     * same primary-pool read (`bondPriceUsd` → `_refreshBond`, `pricePools[0]` only): while it fails that launch cannot
     * refresh its bond level or latch its bond (TaxHook `_bondCheck`: "a failed read ... skips the latch"), and for a
     * basket the first failing constituent stops the whole basket bond. A simulation that threw (an RPC failure, not an
     * answer) is unknown: the alert is left as it is.
     */
    async noteBondRefresh(l: Launch, action: SendAction, proved: boolean, block: bigint, source: 'simulation' | 'receipt' | 'monitor', now = Date.now()) {
        const quote = l.quote.toLowerCase() as Address, key = `${BOND_REFRESH_FAILED_ALERT}:${quote}`;
        if (proved) { resolveAlert(this.store.store, key, now); return; }
        let constituents: string[] | null = null, primaryPool: string | null = null;
        try { const c = (JSON.parse(action.proof[0]?.semantic ?? '{}') as { match?: { constituents?: string } }).match?.constituents; if (c) constituents = c.split(','); } catch { /* the proof is the planner's own */ }
        if (constituents === null) {
            try { primaryPool = (await this.reader.call<readonly [readonly { pool: Address; poolId: Hex }[], number]>('QuoteRegistry', this.addresses.quoteRegistry, 'pricePools', [quote], block))[0][0]?.pool.toLowerCase() ?? null; }
            catch { /* named as unknown below */ }
        }
        raiseAlert(this.store.store, nullLogger, key, 'critical', { quote, token: l.token.toLowerCase(), source, block: block.toString(), ...(constituents ? { basket: true, constituents } : { primaryPool }),
            reason: 'refreshBondPrice returned (0,false): QuoteRegistry._refreshBond reads the route\'s primary pool (pricePools[0]) only, and that read failed (under its floor, or the reader refused it); for a basket, the first constituent whose primary failed',
            severityReason: 'critical: the duty refreshes only a launch within BOND_NEAR_TICKS of its bond, and the hook\'s bond check reads the same primary-pool price, so while this fails the launch cannot refresh its bond level or latch its bond',
            note: 'check p9:price-liquidity on the quote\'s primary pool (critical when drained); re-order or replace the route (contracts runbook §6.5, the primary-pool rule). The Safe decides; the keeper never sends for it' }, now);
    }
    /** Bounded epoch pages; caller rotates the returned cursor forever so closed epochs remain claimable. */
    async creators(l: Launch, wallet: Address, block: bigint, startEpoch: bigint) {
        const current = await this.reader.call<bigint>('Escrow', l.escrow, 'currentEpoch', [], block);
        if (startEpoch < 0n || startEpoch > current)
            startEpoch = 0n;
        const end = startEpoch + BigInt(this.policy.creatorEpochPage) - 1n < current ? startEpoch + BigInt(this.policy.creatorEpochPage) - 1n : current;
        const actions: SendAction[] = [];
        // O-4: the page's epochInfo reads together, then every leg's legOwed together (batched); same order as before.
        const epochs: bigint[] = [];
        for (let epoch = startEpoch; epoch <= end; epoch++)
            epochs.push(epoch);
        const infos = await Promise.all(epochs.map(epoch => this.reader.call<readonly [
            number,
            bigint,
            Address[],
            number[]
        ]>('Escrow', l.escrow, 'epochInfo', [epoch], block)));
        const legs = await Promise.all(epochs.map((epoch, i) => infos[i]![0] === 2 ? Promise.resolve([]) : Promise.all(infos[i]![2].map((_, leg) => this.reader.call<readonly [
            Address,
            number,
            bigint
        ]>('Escrow', l.escrow, 'legOwed', [epoch, BigInt(leg)], block)))));
        for (let i = 0; i < epochs.length; i++) {
            const epoch = epochs[i]!;
            const [mode, , payees] = infos[i]!;
            if (mode === 2)
                continue; // IdentityClaims pays the identity; no keeper claim action.
            for (let leg = 0; leg < payees.length; leg++) {
                const [payee, , owed] = legs[i]![leg]!;
                // C-1: a CLOSED epoch can still name a keeper wallet after the Safe recovered the leg
                // (legOwed reads the epoch snapshot). The keeper never claims to itself (R-CR-7): skip
                // that leg and keep rotating the cursor. The CURRENT epoch's payees are payeesOf, which
                // assertWallets refuses for the whole launch.
                if (this.forbidden(payee)) {
                    if (epoch === current)
                        throw Error('R-CR-7 keeper is current-epoch payee');
                    continue;
                }
                if (owed >= this.floor(l.quote))
                    actions.push(p9Action('claimCreatorLeg', l.escrow, [epoch, BigInt(leg)], `${l.token}:creator:${epoch}:${leg}`, { token: l.token, leg: BigInt(leg), payee, caller: wallet }));
            }
        }
        return { actions, nextEpoch: end === current ? 0n : end + 1n };
    }
    async treasury(l: Launch, block: bigint): Promise<SendAction[]> {
        const a = this.addresses, out: SendAction[] = [];
        // O-4: the independent reads together (one batched request), then the ones that depend on them.
        const [due0, due1, due2, manager, balance, allocated, quoteKind] = await Promise.all([
            ...['owedTreasury', 'poolForfeitOwed', 'dividendSurplusOwed'].map(name => this.reader.call<bigint>('Escrow', l.escrow, name, [], block)),
            this.reader.call<Address>('FeeRouter', a.router, 'poolManager', [], block),
            this.external<bigint>(l.quote, 'function balanceOf(address) view returns (uint256)', 'balanceOf', [a.router], block),
            this.reader.call<bigint>('FeeRouter', a.router, 'allocated', [l.quote], block),
            this.reader.call<number>('QuoteRegistry', a.quoteRegistry, 'kind', [l.quote], block),
        ] as const);
        if ((due0 as bigint) + (due1 as bigint) + (due2 as bigint) >= this.floor(l.quote))
            out.push(p9Action('pushTreasury', l.escrow, [], `${l.token}:treasury`, {}));
        const claims = await this.external<bigint>(manager as Address, 'function balanceOf(address,uint256) view returns (uint256)', 'balanceOf', [a.router, BigInt(l.quote)], block);
        if (claims >= this.floor(l.quote))
            out.push(p9Action('redeem', a.router, [l.quote], `router:redeem:${l.quote}`, { quote: l.quote }));
        if ((balance as bigint) > (allocated as bigint) && (balance as bigint) - (allocated as bigint) >= this.floor(l.quote))
            out.push(p9Action('distribute', a.router, [l.quote], `router:distribute:${l.quote}`, { token: l.quote }));
        const assets: Address[] = [l.quote];
        if (quoteKind === 1) {
            const [parts] = await this.reader.call<readonly [Address[], bigint[]]>(
                'QuoteRegistry', a.quoteRegistry, 'basketParts', [l.quote], block);
            if (parts.length === 0) throw Error('basket has no constituents');
            assets.push(...parts);
        } else if (quoteKind !== 0) throw Error('unknown quote kind');
        // Basket distribute() unwraps into constituent allocations. These remain
        // withdrawable after the basket itself has no balance or pending amount.
        const pairs = [...new Set(assets.map(x => x.toLowerCase() as Address))].flatMap(asset => [0, 1].map(leg => [asset, leg] as const));
        const pendings = await Promise.all(pairs.map(([asset, leg]) => this.reader.call<bigint>('FeeRouter', a.router, 'pending', [leg, asset], block)));
        pairs.forEach(([asset, leg], i) => {
            if (pendings[i]! >= this.floor(asset))
                out.push(p9Action('withdraw', a.router, [leg, asset], `router:withdraw:${leg}:${asset}`, { leg, token: asset }));
        });
        return out;
    }
    async desk(l: Launch, block: bigint, timestamp: bigint): Promise<SendAction[]> {
        const out: SendAction[] = [];
        const ids = await this.reader.call<bigint[]>('TakeoverDesk', this.addresses.desk, 'pendingOf', [l.token], block);
        const apps = await Promise.all(ids.map(id => this.reader.call<{
                token: Address;
                appliedAt: bigint;
                status: number;
                snap: {
                    lapse: bigint;
                };
            }>('TakeoverDesk', this.addresses.desk, 'applicationOf', [id], block)));
        for (const [i, id] of ids.entries()) {
            const app = apps[i]!;
            if (app.token.toLowerCase() !== l.token.toLowerCase())
                throw Error('application token mismatch');
            if (app.status === 1 && timestamp >= app.appliedAt + app.snap.lapse)
                out.push(p9Action('expire', this.addresses.desk, [id], `desk:expire:${id}`, { appId: id }));
        }
        return out;
    }
    async singletonActions(block: bigint): Promise<SendAction[]> {
        const actions: SendAction[] = [];
        const [owed, nativeHex] = await Promise.all([
            this.reader.call<bigint>('TakeoverDesk', this.addresses.desk, 'routerFeesOwed', [], block),
            this.reader.rpc.request<Hex>('eth_getBalance', [this.addresses.router, `0x${block.toString(16)}`]),
        ]);
        if (owed > 0n)
            actions.push(p9Action('withdrawRouterFees', this.addresses.desk, [], 'desk:routerFees', {}));
        const native = BigInt(nativeHex);
        if (native % 1000000000000n > 0n)
            actions.push(p9Action('sweepNativeDust', this.addresses.router, [], 'router:nativeDust', {}));
        return actions;
    }
    async markPools(candidates: readonly PoolCandidate[], block: bigint): Promise<SendAction[]> {
        const known = new Set(this.store.launches().map(l => l.token.toLowerCase()));
        const actions: SendAction[] = [];
        for (const c of candidates) {
            if (!known.has(c.token.toLowerCase()))
                throw Error('pool candidate is not a discovered P9 token');
            const [approved] = await this.reader.call<readonly [
                boolean,
                number
            ]>('LineControl', this.addresses.lineControl, 'dexFactories', [c.factory], block);
            if (!approved)
                continue;
            const factory = await this.external<Address>(c.pool, 'function factory() view returns (address)', 'factory', [], block);
            if (factory.toLowerCase() !== c.factory.toLowerCase())
                throw Error('pool factory mismatch');
            if (!await this.reader.call<boolean>('Token', c.token, 'isExcluded', [c.pool], block))
                actions.push(p9Action('markPool', c.token, [c.pool], `${c.token}:pool:${c.pool}`, { pool: c.pool }));
        }
        return actions;
    }
}
