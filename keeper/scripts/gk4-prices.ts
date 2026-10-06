/** Read-only real quote-source evidence. No hard-coded USD inputs. */
import { writeFileSync } from 'node:fs';
import type { Address } from 'viem';
import { onchainQuotePrices } from '../src/modules/p6p7/quote-pricer.ts';
import { QUOTES } from '../src/modules/p6p7/buckets.ts';
const url = process.env['PRICE_RPC'] ?? 'https://5042.rpc.thirdweb.com';
const transcript: unknown[] = [];
let id = 0;
const rpc = { async request(method: string, params: unknown[]) {
        if (!['eth_chainId', 'eth_blockNumber', 'eth_call'].includes(method))
            throw new Error('read only');
        const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }), signal: AbortSignal.timeout(20000) });
        const j = await r.json() as {
            result?: unknown;
            error?: unknown;
        };
        transcript.push({ method, params, response: j });
        if (!r.ok || j.error || j.result === undefined)
            throw new Error(JSON.stringify(j));
        return j.result;
    } };
if (BigInt(await rpc.request('eth_chainId', []) as string) !== 5042n)
    throw new Error('chain mismatch');
const block = Number(BigInt(await rpc.request('eth_blockNumber', []) as string)) - 10;
const results = [];
console.log(JSON.stringify({ quoteMetadataCount: Object.keys(QUOTES).length, provenance: 'sevenquote table + live canonical pool discovery', block }));
for (const [asset, meta] of Object.entries(QUOTES)) {
    try {
        const prices = await onchainQuotePrices(rpc, asset as Address, block);
        results.push({ asset, symbol: meta.symbol, pools: prices.length, prices, lowest: prices.length ? Math.min(...prices) : null });
    }
    catch (e) {
        results.push({ asset, symbol: meta.symbol, error: String(e) });
    }
    console.log(JSON.stringify(results.at(-1)));
}
writeFileSync(process.env['PRICE_OUTPUT'] ?? 'docs/GK-4_PRICE_EVIDENCE.json', JSON.stringify({ url, block, at: new Date().toISOString(), results, transcript }, null, 2) + '\n');
