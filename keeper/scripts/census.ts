/** Read-only reproducible bounded census. No signer imports. Output is gzip JSON.
 * Default: ALL P6 + newest 3000 P7. --full requests all P7 too; scope is recorded. */
import { writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { Store } from "../src/core/store/index.ts";
import { LaunchRegistry } from "../src/core/registry/index.ts";
import { MulticallReader } from "../src/core/rpc/multicall.ts";
import { counts, discoverRange, PORTALS } from "../src/modules/p6p7/discover.ts";
import { readStates } from "../src/modules/p6p7/read.ts";
import { QUOTES, summarize } from "../src/modules/p6p7/buckets.ts";
const url = process.env["CENSUS_RPC"] ?? "https://5042.rpc.thirdweb.com";
const path = process.argv[2] ?? "test/fixtures/census-2026-10-06.json.gz";
const transcript: {
    method: string;
    params: unknown[];
    result: unknown;
}[] = [];
let id = 0;
const rpc = { async request(method: string, params: unknown[]): Promise<unknown> {
        if (!["eth_chainId", "eth_blockNumber", "eth_getBlockByNumber", "eth_call", "eth_getLogs"].includes(method))
            throw new Error("read-only");
        let last: unknown;
        for (let retry = 0; retry < 4; retry++)
            try {
                const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }), signal: AbortSignal.timeout(20000) });
                const j = await r.json() as {
                    result?: unknown;
                    error?: unknown;
                };
                if (!r.ok || j.error || j.result === undefined)
                    throw new Error(JSON.stringify(j));
                transcript.push({ method, params, result: j.result });
                return j.result;
            }
            catch (e) {
                last = e;
                await new Promise(r => setTimeout(r, 500 * (retry + 1)));
            }
        throw last;
    } };
if (BigInt(await rpc.request("eth_chainId", []) as string) !== 5042n)
    throw new Error("chain mismatch");
const block = Number(BigInt(await rpc.request("eth_blockNumber", []) as string)) - 10;
const header = await rpc.request("eth_getBlockByNumber", ["0x" + block.toString(16), false]);
const reader = new MulticallReader(rpc, "0x0000000000000000000000000000000000000001");
const ns = await counts(reader, block);
console.log(JSON.stringify({ block, counts: ns, provenance: url }));
const store = Store.open(":memory:"), registry = new LaunchRegistry(store);
const ranges = ns.map((n, i) => ({ portal: PORTALS[i]!, from: i === 0 || process.argv.includes("--full") ? 0 : Math.max(0, n - 3000), to: n }));
const launches = [];
for (const range of ranges) {
    launches.push(...await discoverRange(reader, registry, range.portal, range.from, range.to, block));
    console.log(JSON.stringify({ discovered: launches.length, range }));
}
const states = await readStates(reader, launches, block);
// Historical valuation inputs solely for deterministic evidence comparison, NOT live trading prices.
const symbols: Record<string, number> = { USDC: 1, ARGUS: .02, ARCASH: .000279, EURC: 1.1604, cirBTC: 81084, WETH: 2603.51, XAUM: 3450 };
const prices = Object.fromEntries(Object.entries(QUOTES).map(([a, q]) => [a, symbols[q.symbol]!]));
const summary = summarize(states, prices);
const data = { version: 1, chainId: 5042, block, header, recordedAt: new Date().toISOString(), url, counts: ns, ranges, prices, priceNote: "fixed historical swarm valuation; not live prices", states, summary, transcript };
writeFileSync(path, gzipSync(JSON.stringify(data, (_k, v) => typeof v === "bigint" ? v.toString() : v)));
console.log(JSON.stringify({ path, summary, calls: transcript.length }));
store.close();
