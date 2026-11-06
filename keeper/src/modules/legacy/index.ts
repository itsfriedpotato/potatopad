import { decodeFunctionResult, encodeFunctionData, parseAbi, toHex, zeroAddress } from 'viem';
import type { Address, Hex } from 'viem';
import { MulticallReader } from '../../core/rpc/multicall.ts';
import { importedLedger } from '../../core/store/import.ts';
import { setRuntime } from '../../core/api/observations.ts';
import { raiseAlert } from '../../core/alerts/index.ts';
import type { Logger } from '../../core/log/index.ts';
import { LedgerCrawler } from '../ledger/crawler.ts';
import { LedgerStore } from '../ledger/store.ts';
import type { Binding, LedgerRpc } from '../ledger/types.ts';
import { TREASURY, P8_PORTAL, V3, USDC } from '../ledger/constants.ts';
export const DISCOVERY_ABI = parseAbi([
    'function treasury() view returns(address)', 'function token() view returns(address)', 'function quoteAsset() view returns(address)',
    'function portal() view returns(address)', 'function splitter() view returns(address)', 'function rewardTracker() view returns(address)',
    'function payoutAsset() view returns(address)', 'function treasuryBps() view returns(uint256)', 'function creatorBps() view returns(uint256)',
    'function burnBps() view returns(uint256)', 'function dividendBps() view returns(uint256)', 'function liquidityBps() view returns(uint256)', 'function lockBps() view returns(uint256)',
    'function balanceOf(address) view returns(uint256)', 'function creator() view returns(address)', 'function locker() view returns(address)',
    'function accountedQuote6() view returns(uint256)', 'function accountedToken18() view returns(uint256)',
    'function pendingPrincipalQuote6() view returns(uint256)', 'function claimableQuote6(address) view returns(uint256)',
    'function claimableToken18(address) view returns(uint256)', 'function collect() returns(uint256,uint256)'
]);
const names = ['treasury', 'token', 'quoteAsset', 'portal', 'splitter', 'rewardTracker'] as const;
const bpsNames = ['treasuryBps', 'creatorBps', 'burnBps', 'dividendBps', 'liquidityBps', 'lockBps'] as const;
export class LegacyMonitor {
    readonly reader: MulticallReader;
    readonly db: LedgerStore;
    readonly rpc: LedgerRpc;
    readonly log: Logger;
    constructor(db: LedgerStore, rpc: LedgerRpc, log: Logger) { this.db = db; this.rpc = rpc; this.log = log; this.reader = new MulticallReader(rpc, '0xca11bde05977b3631167028862be2a173976ca11'); }
    seed() {
        const history = importedLedger(this.db.store);
        if (!history)
            throw Error('ledger snapshot import required');
        this.db.store.tx(() => {
            for (const [a, row] of Object.entries(history.sp)) {
                // Resolve the root first; aliases never authorize a binding by themselves.
                if (!row.alias && !row.v3)
                    this.db.candidate(a.toLowerCase() as Address);
            }
        });
        return Object.keys(history.sp).length;
    }
    async discover(block: number, limit = 100, now = Date.now()) {
        const pending = this.db.store.db.all<{
            emitter: Address;
        }>('SELECT emitter FROM ledger_candidates WHERE next_at<=? ORDER BY next_at,emitter LIMIT ?', now, limit);
        let resolved = 0;
        const errors = [];
        // Reserve the batch before any fallible RPC so one endpoint/bad source cannot starve the tail.
        this.db.store.tx(db => { for (const r of pending)
            db.run('UPDATE ledger_candidates SET next_at=? WHERE emitter=?', now + 30000, r.emitter); });
        for (const { emitter } of pending) {
            try {
                const fixed = V3.find(v => v[1] === emitter || v[2] === emitter);
                if (fixed) {
                    this.db.bind({ emitter, kind: fixed[1] === emitter ? 'v3-processor' : 'v3-locker', token: fixed[0], quote: USDC, parent: fixed[2], detail: JSON.stringify({ portal: fixed[3], provenance: 'phase0-fixed-registry' }), checked_block: block, updated_at: now });
                    resolved++;
                    continue;
                }
                const crawler = new LedgerCrawler(this.db, this.rpc);
                const pin = await crawler.header(block);
                const checkPin = async () => {
                    if ((await crawler.header(block)).hash !== pin.hash) throw Error('ledger discovery canonical pin changed');
                };
                const values = await this.reader.read(names.map(functionName => ({ target: emitter, data: encodeFunctionData({ abi: DISCOVERY_ABI, functionName }) })), block);
                const address = (i: number): Address | undefined => values[i]?.success ? String(decodeFunctionResult({ abi: DISCOVERY_ABI, functionName: names[i]!, data: values[i]!.data })).toLowerCase() as Address : undefined;
                const [treasury, token, quote, portal, splitter, tracker] = names.map((_, i) => address(i));
                if (!token || token === zeroAddress || !quote || quote === zeroAddress)
                    throw Error('unresolved token/quote');
                let root: Binding;
                if (treasury === TREASURY) {
                    root = { emitter, kind: 'splitter', token, quote, parent: null, detail: JSON.stringify({ treasury, generation: 'legacy-compatible, not generation-certified' }), checked_block: block, updated_at: now };
                }
                else if (portal === P8_PORTAL && splitter && splitter !== zeroAddress) {
                    const out = await this.reader.read(bpsNames.map(functionName => ({ target: splitter, data: encodeFunctionData({ abi: DISCOVERY_ABI, functionName }) })), block);
                    if (out.some(v => !v.success))
                        throw Error('partial P8 split');
                    const bps = out.map((v, i) => Number(decodeFunctionResult({ abi: DISCOVERY_ABI, functionName: bpsNames[i]!, data: v.data })));
                    if (bps.some(n => !Number.isSafeInteger(n) || n < 0 || n > 10000) || bps[0]! >= 10000 || bps.slice(1).reduce((a, b) => a + b, 0) !== 10000)
                        throw Error('invalid P8 split');
                    root = { emitter, kind: 'p8', token, quote, parent: null, detail: JSON.stringify({ portal, bps }), checked_block: block, updated_at: now };
                    await checkPin();
                    this.db.store.tx(() => { this.db.bind(root); this.db.bind({ ...root, emitter: splitter, kind: 'escrow', parent: emitter, detail: '{}' }); });
                    resolved++;
                    continue;
                }
                else
                    throw Error('treasury/portal binding unproved');
                // A tracker payout may differ from launch quote. Bind its actual payoutAsset.
                let alias: Binding | undefined;
                if (tracker && tracker !== zeroAddress) {
                    const [asset] = await this.reader.read([{ target: tracker, data: encodeFunctionData({ abi: DISCOVERY_ABI, functionName: 'payoutAsset' }) }], block);
                    if (!asset?.success)
                        throw Error('tracker payout asset unavailable');
                    const payout = decodeFunctionResult({ abi: DISCOVERY_ABI, functionName: 'payoutAsset', data: asset.data }).toLowerCase() as Address;
                    if (payout === zeroAddress)
                        throw Error('tracker payout asset zero');
                    alias = { ...root, emitter: tracker, kind: 'tracker', quote: payout, parent: emitter, detail: '{}' };
                }
                await checkPin();
                this.db.store.tx(() => { this.db.bind(root); if (alias)
                    this.db.bind(alias); });
                resolved++;
            }
            catch (error) {
                const message = String(error);
                errors.push({ emitter, error: message });
                this.db.store.db.run('UPDATE ledger_candidates SET error=?,attempts=attempts+1 WHERE emitter=?', message, emitter);
            }
        }
        return { selected: pending.length, resolved, errors };
    }
    async buckets(row: Binding, block: number, balances: [
        string,
        string
    ]) {
        const getters = ['creator', 'locker', 'rewardTracker', 'accountedQuote6', 'accountedToken18', 'pendingPrincipalQuote6'] as const;
        const values = await this.reader.read(getters.map(functionName => ({ target: row.emitter, data: encodeFunctionData({ abi: DISCOVERY_ABI, functionName }) })), block);
        const value = (i: number) => values[i]?.success ? decodeFunctionResult({ abi: DISCOVERY_ABI, functionName: getters[i]!, data: values[i]!.data }) : null;
        const creator = value(0) as Address | null, locker = value(1) as Address | null, tracker = value(2) as Address | null;
        const subtract = (balance: string, accounted: unknown) => typeof accounted === 'bigint' && BigInt(balance) >= accounted ? (BigInt(balance) - accounted).toString() : null;
        let creatorQuoteRaw: string | null = null, creatorTokenRaw: string | null = null, holderReserveRaw: string | null = null, holderAsset: Address | null = null, collectQuoteRaw: string | null = null, collectTokenRaw: string | null = null;
        const errors: string[] = [];
        if (creator && creator !== zeroAddress) {
            try {
                const result = await this.reader.read(['claimableQuote6', 'claimableToken18'].map(functionName => ({ target: row.emitter, data: encodeFunctionData({ abi: DISCOVERY_ABI, functionName: functionName as 'claimableQuote6', args: [creator] }) })), block);
                creatorQuoteRaw = result[0]?.success ? BigInt(result[0].data).toString() : null;
                creatorTokenRaw = result[1]?.success ? BigInt(result[1].data).toString() : null;
            }
            catch (error) {
                errors.push(String(error));
            }
        }
        if (tracker && tracker !== zeroAddress) {
            try {
                const asset = await this.rpc.request('eth_call', [{ to: tracker, data: encodeFunctionData({ abi: DISCOVERY_ABI, functionName: 'payoutAsset' }) }, toHex(block)]) as Hex;
                holderAsset = decodeFunctionResult({ abi: DISCOVERY_ABI, functionName: 'payoutAsset', data: asset });
                const held = await this.rpc.request('eth_call', [{ to: holderAsset, data: encodeFunctionData({ abi: DISCOVERY_ABI, functionName: 'balanceOf', args: [tracker] }) }, toHex(block)]) as Hex;
                holderReserveRaw = decodeFunctionResult({ abi: DISCOVERY_ABI, functionName: 'balanceOf', data: held }).toString();
            }
            catch (error) {
                errors.push(String(error));
            }
        }
        if (locker && locker !== zeroAddress) {
            try {
                const result = await this.rpc.request('eth_call', [{ from: TREASURY, to: locker, data: encodeFunctionData({ abi: DISCOVERY_ABI, functionName: 'collect' }) }, toHex(block)]) as Hex;
                const [amount0, amount1] = decodeFunctionResult({ abi: DISCOVERY_ABI, functionName: 'collect', data: result });
                const quote0 = BigInt(row.quote) < BigInt(row.token);
                collectQuoteRaw = (quote0 ? amount0 : amount1).toString();
                collectTokenRaw = (quote0 ? amount1 : amount0).toString();
            }
            catch (error) {
                errors.push(String(error));
            }
        }
        return { collectQuoteRaw, collectTokenRaw, unallocatedQuoteRaw: subtract(balances[1], value(3)), unallocatedTokenRaw: subtract(balances[0], value(4)), creatorQuoteRaw, creatorTokenRaw, holderReserveRaw, holderAsset, parkedPrincipalQuoteRaw: typeof value(5) === 'bigint' ? String(value(5)) : null, parkedPrincipalIsBacklog: false, readErrors: errors };
    }
    async balances(block: number, limit = 100, now = Date.now()) {
        const rows = this.db.store.db.all<Binding>("SELECT b.* FROM ledger_bindings b WHERE kind='splitter' AND NOT EXISTS(SELECT 1 FROM launches l WHERE l.module='p6p7' AND l.splitter=b.emitter) ORDER BY updated_at,emitter LIMIT ?", limit);
        const observations = [];
        const errors = [];
        for (const row of rows) {
            try {
                const amounts = await this.reader.read([row.token, row.quote].map(target => ({ target, data: encodeFunctionData({ abi: DISCOVERY_ABI, functionName: 'balanceOf', args: [row.emitter] }) })), block);
                if (amounts.some(a => !a.success))
                    throw Error('partial legacy balances');
                const raw = amounts.map(a => decodeFunctionResult({ abi: DISCOVERY_ABI, functionName: 'balanceOf', data: a.data }).toString());
                const buckets = await this.buckets(row, block, raw as [
                    string,
                    string
                ]);
                const record = { ...buckets, emitter: row.emitter, token: row.token, quote: row.quote, tokenRaw: raw[0], quoteRaw: raw[1], usd: null, block, at: now, mode: 'MONITOR', generation: 'unclassified legacy-compatible', balanceMeaning: 'total holdings; may include accounted principal, not certified collectable fees' };
                setRuntime(this.db.store, 'legacy:balance:' + row.emitter, record, now);
                observations.push(record);
                if (raw.some(x => BigInt(x) > 0n))
                    raiseAlert(this.db.store, this.log, 'legacy:balance:' + row.emitter, 'warn', record, now);
                else
                    this.db.store.db.run("UPDATE alerts SET state='resolved',last_at=? WHERE key=?", now, 'legacy:balance:' + row.emitter);
            }
            catch (error) {
                errors.push({ emitter: row.emitter, error: String(error) });
            }
            finally {
                this.db.store.db.run('UPDATE ledger_bindings SET updated_at=? WHERE emitter=?', now, row.emitter);
            }
        }
        return { observations, errors };
    }
}
