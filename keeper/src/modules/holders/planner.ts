import { decodeFunctionResult, encodeFunctionData, parseAbi } from 'viem';
import type { Address, Hex } from 'viem';
import { MulticallReader } from '../../core/rpc/multicall.ts';
import { HolderStore } from './store.ts';
import type { HolderSource } from './store.ts';
import { TRACKER } from './abi.ts';
import { holderTarget, maintenance, payout } from './actions.ts';
const ERC20 = parseAbi(['function balanceOf(address) view returns(uint256)', 'function totalSupply() view returns(uint256)']);
export interface HolderPrice {
    price: number;
    decimals: number;
}
export class HolderPlanner {
    readonly db: HolderStore;
    readonly reader: MulticallReader;
    readonly price: (source: HolderSource, block: number) => Promise<HolderPrice | undefined>;
    constructor(db: HolderStore, reader: MulticallReader, price: HolderPlanner['price']) { this.db = db; this.reader = reader; this.price = price; }
    async plan(source: HolderSource, block: number, seconds: number, now = Date.now()) {
        const names = ['token', 'payoutAsset', 'payoutDecimals', 'accountedBalance', 'heldPayout', 'heldSince', 'totalShares', 'HELD_FLUSH_MAX_WAIT', 'HELD_FLUSH_MIN_SHARE_BPS'] as const;
        const result = await this.reader.read(names.map(functionName => ({ target: source.source, data: encodeFunctionData({ abi: TRACKER, functionName }) })), block);
        if (result.some(r => !r.success))
            throw Error('partial holder source state');
        const values = result.map((r, i) => decodeFunctionResult({ abi: TRACKER, functionName: names[i]!, data: r.data }));
        const [token, asset, decimals, accounted, bank, since, shares, wait, minBps] = values as [
            Address,
            Address,
            number,
            bigint,
            bigint,
            bigint,
            bigint,
            bigint,
            number
        ];
        if (token.toLowerCase() !== source.token || asset.toLowerCase() !== source.payout)
            throw Error('holder source binding mismatch');
        const [held, supply] = await this.reader.read([
            { target: asset, data: encodeFunctionData({ abi: ERC20, functionName: 'balanceOf', args: [source.source] }) },
            { target: token, data: encodeFunctionData({ abi: ERC20, functionName: 'totalSupply' }) },
        ], block);
        if (!held?.success)
            throw Error('holder reserve unavailable');
        const balance = decodeFunctionResult({ abi: ERC20, functionName: 'balanceOf', data: held.data });
        const unsynced = balance > accounted ? balance - accounted : 0n;
        const canFlush = bank > 0n && shares > 0n && ((since > 0n && BigInt(seconds) >= since + wait) || (supply?.success && (decodeFunctionResult({ abi: ERC20, functionName: 'totalSupply', data: supply.data }) * BigInt(minBps) / 10000n) <= shares));
        for (const [kind, needed] of [['syncDeposit', unsynced > 0n], ['flushBank', canFlush]] as const) {
            const action = maintenance(source.source, kind);
            if (needed)
                this.db.observe(action, source.source, null, block, 0, now);
            else
                this.db.clear(action.targets[0]!, block);
        }
        const price = await this.price(source, block);
        if (!price || !Number.isFinite(price.price) || price.price <= 0 || price.decimals !== decimals || decimals > 36)
            throw Error('holder payout valuation unavailable/mismatched decimals');
        const usd = (raw: bigint) => Number(raw) / 10 ** decimals * price.price;
        const funded = usd(balance) >= 1;
        const holders = this.db.holders(source.source), failures: Address[] = [];
        let eligible = 0;
        for (let n = 0; n < holders.length; n += 400) {
            const page = holders.slice(n, n + 400);
            const amounts = await this.reader.read(page.map(holder => ({ target: source.source, data: encodeFunctionData({ abi: TRACKER, functionName: 'withdrawableOf', args: [holder] }) })), block);
            this.db.store.tx(db => {
                for (let i = 0; i < page.length; i++) {
                    const holder = page[i]!, response = amounts[i]!;
                    if (!response.success) {
                        failures.push(holder);
                        continue;
                    }
                    const amount = decodeFunctionResult({ abi: TRACKER, functionName: 'withdrawableOf', data: response.data }), value = usd(amount), target = holderTarget(source.source, holder);
                    db.run('INSERT INTO holder_observations VALUES(?,?,?,?) ON CONFLICT(source,holder) DO UPDATE SET amount=excluded.amount,block=excluded.block WHERE excluded.block>=holder_observations.block', source.source, holder, amount.toString(), block);
                    if (funded && value >= .25) {
                        this.db.observe(payout(source.source, [holder]), source.source, holder, block, value, now);
                        eligible++;
                    }
                    else
                        this.db.clear(target, block);
                }
            });
        }
        return { source: source.source, holders: holders.length, eligible, failures, funded, balance: balance.toString(), unsynced: unsynced.toString(), bank: bank.toString(), canFlush };
    }
}
