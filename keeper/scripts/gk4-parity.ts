/** Offline same-pin comparator: expected targets use independent dRPC wire data and manual ABI decoding. */
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { Store } from '../src/core/store/index.ts';
import { Planner } from '../src/core/planner/index.ts';
import { enqueueState } from '../src/modules/p6p7/planner.ts';
import type { RawState } from '../src/modules/p6p7/buckets.ts';
const f = JSON.parse(gunzipSync(readFileSync('test/fixtures/census-2026-10-06.json.gz')).toString());
const independent = JSON.parse(gunzipSync(readFileSync('test/fixtures/census-independent-2026-10-06.json.gz')).toString());
if (f.block !== independent.report.block || f.header.hash !== independent.report.blockHash)
    throw new Error('pin mismatch');
console.log(JSON.stringify({ realPopulation: f.states.length, deploymentTotal: 179386, block: f.block, independentRequests: independent.results.length }));
const calls = new Map<string, string | null>();
const w = (h: string, byte: number) => BigInt('0x' + h.slice(2 + byte * 2, 2 + byte * 2 + 64));
for (const t of independent.results) {
    const h = t.result as string;
    const data = '0x' + t.params[0].data.slice(10);
    const base = Number(w(data, 0)), n = Number(w(data, base));
    const rb = Number(w(h, 0)), rn = Number(w(h, rb));
    if (rn !== n)
        throw new Error('short response');
    for (let i = 0; i < n; i++) {
        const off = base + 32 + Number(w(data, base + 32 + i * 32));
        const target = '0x' + data.slice(2 + off * 2 + 24, 2 + off * 2 + 64);
        const db = off + Number(w(data, off + 64));
        const len = Number(w(data, db));
        const cd = '0x' + data.slice(2 + (db + 32) * 2, 2 + (db + 32 + len) * 2);
        const ro = rb + 32 + Number(w(h, rb + 32 + i * 32)), ok = w(h, ro) === 1n, bd = ro + Number(w(h, ro + 32)), rl = Number(w(h, bd));
        calls.set(target.toLowerCase() + ':' + cd.toLowerCase(), ok ? '0x' + h.slice(2 + (bd + 32) * 2, 2 + (bd + 32 + rl) * 2) : null);
    }
}
const decimals: Record<string, number> = {
    '0x3600000000000000000000000000000000000000': 6, '0xece5ca8bf9220718e5727754026757512212cb3c': 18,
    '0x0bffa97f774824e9da843699aedd2835cb1b8022': 18, '0xbef5f6d51cb62b58e6a8f77868681825c6fe21c1': 6,
    '0x171a4217b86a807a64eb94757db6849fb4bdbaa0': 8, '0x128cc466b61f542da60c70e3aa11c10e19b84edb': 18, '0x178b01f61cbea1d2a5581fe1621be607835ec349': 18
};
const pad = (a: string) => a.slice(2).padStart(64, '0');
const get = (a: string, data: string) => {
    const h = calls.get(a.toLowerCase() + ':' + data.toLowerCase());
    if (!h || h.length < 66)
        throw new Error('missing independent response');
    return h;
};
const expected: Record<string, string[]> = { collect: [], distribute: [], claim: [] };
const historicalDefaults: Record<string, string[]> = { collect: [], distribute: [], claim: [] };
const store = Store.open(':memory:');
const planner = new Planner(store);
for (const s of f.states) {
    const l = s.launch, scale = 10 ** decimals[l.quote]!, price = f.prices[l.quote];
    const balance = w(get(l.quote, '0x70a08231' + pad(l.splitter)), 0), accounted = w(get(l.splitter, '0x66c179ce'), 0);
    const values: Record<string, number> = {
        collect: Number(w(get(l.locker, '0xe5225381'), BigInt(l.quote) < BigInt(l.token) ? 0 : 32)) / scale * price,
        distribute: Number(balance > accounted ? balance - accounted : 0n) / scale * price,
        claim: accounted > 0n ? Number(w(get(l.splitter, '0x46474a93' + pad(l.creator)), 0)) / scale * price : 0
    };
    for (const [kind, value] of Object.entries(values)) {
        if (value >= .01)
            expected[kind]!.push(l.token);
        if (value >= (kind === 'collect' ? 2 : 1))
            historicalDefaults[kind]!.push(l.token);
    }
    const raw = Object.fromEntries(Object.entries(s).map(([k, v]) => [k, k === 'launch' || k === 'failures' ? v : v === null ? null : BigInt(v as string)])) as unknown as RawState;
    enqueueState(planner, raw, { quotePrices: f.prices, tokenDecimals: 18 }, 1);
}
const planned = store.db.all<{
    kind: string;
    token: string;
}>('SELECT kind,token FROM targets ORDER BY kind,token');
const actual = new Set(planned.map(r => r.kind + ':' + r.token));
const missing = Object.entries(expected).flatMap(([kind, tokens]) => tokens.filter(token => !actual.has(kind + ':' + token)).map(token => kind + ':' + token));
const report = { block: f.block, blockHash: f.header.hash, population: f.states.length, deploymentTotal: 179386, independentEndpoint: independent.report.endpoint ?? independent.report.url, independentRequests: independent.results.length,
    source: 'ARGUS_KEEPER_BACKLOG_2026-09-15/swarm.mjs scan rules lines175-224', prices: 'Recorded historical inputs; no current-price claim', threshold: '0.01 for all three kinds; stronger than source defaults collect2/distribute1/claim1', expected, historicalDefaults, planned, missing, superset: missing.length === 0 };
writeFileSync('docs/GK-4_TARGET_PARITY.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ expected: Object.fromEntries(Object.entries(expected).map(([k, v]) => [k, v.length])), planned: planned.length, missing }));
store.close();
if (missing.length)
    process.exitCode = 1;
