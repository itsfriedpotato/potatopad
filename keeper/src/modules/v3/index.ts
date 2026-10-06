import { encodeFunctionData, decodeFunctionResult, toHex } from 'viem';
import type { Address, Hex } from 'viem';
import { V3, USDC } from '../ledger/constants.ts';
import type { LedgerRpc } from '../ledger/types.ts';
import type { LedgerStore } from '../ledger/store.ts';
import { DISCOVERY_ABI } from '../legacy/index.ts';
import { raiseAlert } from '../../core/alerts/index.ts';
import type { Logger } from '../../core/log/index.ts';
import { setRuntime } from '../../core/api/observations.ts';
// All 59 fixed historical bindings are retained. ARGUS/ARCASH are the two with
// recorded ledger activity, not the only addresses the historical crawler knew.
export class V3Monitor {
    readonly db: LedgerStore;
    readonly rpc: LedgerRpc;
    readonly log: Logger;
    constructor(db: LedgerStore, rpc: LedgerRpc, log: Logger) { this.db = db; this.rpc = rpc; this.log = log; }
    seed(block: number, now = Date.now()) {
        for (const [token, processor, locker, portal] of V3)
            for (const [emitter, kind] of [[processor, 'v3-processor'], [locker, 'v3-locker']] as const)
                if (!this.db.binding(emitter))
                    this.db.bind({ emitter, kind, token, quote: USDC, parent: locker, detail: JSON.stringify({ portal, provenance: 'phase0-fixed-registry' }), checked_block: block, updated_at: now });
        return V3.length;
    }
    async tick(block: number, limit = 20, now = Date.now()) {
        const rows = this.db.store.db.all<{
            emitter: Address;
            token: Address;
        }>("SELECT emitter,token FROM ledger_bindings WHERE kind IN ('v3-processor','v3-locker') ORDER BY updated_at,emitter LIMIT ?", limit);
        const observations = [], errors = [];
        for (const row of rows) {
            try {
                const [native, token] = await Promise.all([
                    this.rpc.request('eth_getBalance', [row.emitter, toHex(block)]),
                    this.rpc.request('eth_call', [{ to: row.token, data: encodeFunctionData({ abi: DISCOVERY_ABI, functionName: 'balanceOf', args: [row.emitter] }) }, toHex(block)])
                ]);
                const nativeRaw = BigInt(native as Hex).toString(), tokenRaw = decodeFunctionResult({ abi: DISCOVERY_ABI, functionName: 'balanceOf', data: token as Hex }).toString();
                const record = { emitter: row.emitter, token: row.token, nativeRaw, nativeDecimals: 18, tokenRaw, usd: null, block, at: now, mode: 'MONITOR', bindingSource: 'historical fixed registry', balanceMeaning: 'total holdings; not certified collectable fees' };
                setRuntime(this.db.store, 'v3:balance:' + row.emitter, record, now);
                observations.push(record);
                if (BigInt(nativeRaw) > 0n || BigInt(tokenRaw) > 0n)
                    raiseAlert(this.db.store, this.log, 'v3:balance:' + row.emitter, 'warn', record, now);
                else
                    this.db.store.db.run("UPDATE alerts SET state='resolved',last_at=? WHERE key=?", now, 'v3:balance:' + row.emitter);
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
