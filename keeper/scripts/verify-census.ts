/** Independent read + manual word decoding. Deliberately imports no keeper readers,
 * registry, metadata or bucket math. Uses the exact pinned requests as wire evidence.
 * AF-86 (AF-26b, run B4): the endpoint is KEEPER_RPC_URLS's first, on the keeper's host allowlist (scriptRpcUrls; the
 * old VERIFY_RPC took any host); the report names it as endpointLabel (`endpoint[0] <host>`), never the URL, and
 * everything printed or written is scrubbed, an uncaught error's message included (run B5). */
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { scrub } from '../src/core/log/index.ts';
import { endpointLabel, scriptRpcUrls } from './rpc-env.ts';
// AF-86 (run B5): any error, a refusal, a fetch failure or a JSON-RPC error body thrown as its message, prints only its
// scrubbed message (never Node's default print: the stack, a cause, a request's spawn or fetch arguments) and exits 1.
try {
    if (process.env['VERIFY_RPC'] !== undefined)
        throw new Error('VERIFY_RPC is retired (AF-86): set KEEPER_RPC_URLS (an official Arc endpoint, or the paid node pinned in rpc.paidNodeHosts)');
    const url = scriptRpcUrls(process.argv.slice(2), process.env)[0]!;
    const input = process.argv[2] ?? 'test/fixtures/census-2026-10-06.json.gz';
    const f = JSON.parse(gunzipSync(readFileSync(input)).toString());
    const results: unknown[] = [];
    const calls = new Map<string, string | null>();
    const w = (h: string, byte: number) => BigInt('0x' + h.slice(2 + byte * 2, 2 + byte * 2 + 64));
    let id = 0;
    async function request(method: string, params: unknown[]) {
        let last: unknown;
        for (let k = 0; k < 4; k++)
            try {
                const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }), signal: AbortSignal.timeout(20000) });
                const j = await res.json() as {
                    result?: unknown;
                    error?: unknown;
                };
                if (!res.ok || j.error || j.result === undefined)
                    throw new Error(JSON.stringify(j));
                return j.result;
            }
            catch (e) {
                last = e;
                await new Promise(r => setTimeout(r, 500 * (k + 1)));
            }
        throw last;
    }
    if (BigInt(await request('eth_chainId', []) as string) !== 5042n)
        throw new Error('wrong chain');
    const header = await request('eth_getBlockByNumber', ['0x' + f.block.toString(16), false]) as {
        hash: string;
    };
    if (header.hash !== f.header.hash)
        throw new Error('pin hash changed');
    for (const t of f.transcript) {
        if (t.method !== 'eth_call')
            continue;
        const h = await request(t.method, t.params) as string;
        results.push({ params: t.params, result: h });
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
        if (results.length % 50 === 0)
            console.log(scrub(JSON.stringify({ verifiedRequests: results.length })));
    }
    // Independent metadata in the reference swarm; prices copied from recorded inputs, never current-price claims.
    const decimals: Record<string, number> = {
        '0x3600000000000000000000000000000000000000': 6, '0xece5ca8bf9220718e5727754026757512212cb3c': 18,
        '0x0bffa97f774824e9da843699aedd2835cb1b8022': 18, '0xbef5f6d51cb62b58e6a8f77868681825c6fe21c1': 6,
        '0x171a4217b86a807a64eb94757db6849fb4bdbaa0': 8, '0x128cc466b61f542da60c70e3aa11c10e19b84edb': 18, '0x178b01f61cbea1d2a5581fe1621be607835ec349': 18
    };
    const totals: Record<string, number> = { collectable: 0, unallocated: 0, creatorCredit: 0, holderReserve: 0, parkedPrincipal: 0 };
    const pad = (a: string) => a.slice(2).padStart(64, '0');
    const get = (a: string, data: string) => {
        const h = calls.get(a.toLowerCase() + ':' + data.toLowerCase());
        if (!h || h.length < 66)
            throw new Error('missing independent read ' + a + ':' + data);
        return h;
    };
    for (const s of f.states) {
        const l = s.launch;
        const balance = w(get(l.quote, '0x70a08231' + pad(l.splitter)), 0), accounted = w(get(l.splitter, '0x66c179ce'), 0);
        const collect = get(l.locker, '0xe5225381');
        const raw: Record<string, bigint> = { collectable: w(collect, BigInt(l.quote) < BigInt(l.token) ? 0 : 32), unallocated: balance > accounted ? balance - accounted : 0n, creatorCredit: w(get(l.splitter, '0x46474a93' + pad(l.creator)), 0), holderReserve: BigInt(l.tracker) === 0n ? 0n : w(get(l.payout, '0x70a08231' + pad(l.tracker)), 0), parkedPrincipal: w(get(l.splitter, '0x622d9efd'), 0) };
        for (const [key, amount] of Object.entries(raw)) {
            const asset = key === 'holderReserve' ? l.payout : l.quote;
            if (amount === 0n)
                continue;
            if (decimals[asset] === undefined || f.prices[asset] === undefined)
                throw new Error('unknown valuation');
            totals[key]! += Number(amount) / 10 ** decimals[asset]! * f.prices[asset];
        }
    }
    const differences = Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, Math.abs(v - f.summary.usd[k])]));
    const report = { input, endpoint: endpointLabel(url, 0), block: f.block, blockHash: header.hash, launches: f.states.length, at: new Date().toISOString(), totals, differences, withinOneDollar: Object.values(differences).every(d => d <= 1), requests: results.length };
    writeFileSync('docs/census-independent-2026-10-06.json', scrub(JSON.stringify(report, null, 2)) + '\n');
    writeFileSync('test/fixtures/census-independent-2026-10-06.json.gz', gzipSync(scrub(JSON.stringify({ report, results }))));
    console.log(scrub(JSON.stringify(report)));
    if (!report.withinOneDollar)
        process.exitCode = 1;
}
catch (error) {
    console.error(scrub(error instanceof Error ? error.message : String(error)));
    process.exit(1);
}
