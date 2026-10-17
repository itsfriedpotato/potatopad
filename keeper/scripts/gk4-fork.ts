/** Local-only fork rehearsal: no mainnet signer; unlocked default anvil accounts.
 * The public RPC serves reads. Every mutating request asserts loopback +31337.
 * AF-26b (a): the fork endpoint comes from KEEPER_RPC_URLS, never this script's argv. AF-86 (run B4): anvil 1.7.1 takes
 * no fork URL from the environment, so anvil gets exactly one --fork-url, the first bare official Arc endpoint
 * (https://rpc.mainnet.arc.io or https://rpc.drpc.mainnet.arc.io, nothing that can hold a key); a paid or keyed URL
 * never reaches anvil's argv, and the script refuses when KEEPER_RPC_URLS has no bare official endpoint. */
import { readFileSync, writeFileSync } from 'node:fs';
import { scrub } from '../src/core/log/index.ts';
import { isBareOfficialRpcUrl } from '../src/core/config/index.ts';
import { scriptRpcUrls } from './rpc-env.ts';
import { gunzipSync } from 'node:zlib';
import { Anvil } from '../test/fakes/anvil.ts';
import { GasPlanner } from '../src/core/gas/index.ts';
import { verifyReceipt } from '../src/core/verify/index.ts';
import type { ReceiptLike } from '../src/core/verify/index.ts';
import { action } from '../src/modules/p6p7/actions.ts';
import type { TargetRow } from '../src/core/planner/index.ts';
import type { Launch } from '../src/core/registry/index.ts';
import { readLaunchPrice } from '../src/modules/p6p7/price.ts';
const forkUrls = scriptRpcUrls(process.argv.slice(2), process.env);
const forkUrl = forkUrls.filter(isBareOfficialRpcUrl)[0];
if (!forkUrl) {
    console.error('refused (AF-86): KEEPER_RPC_URLS has no bare official Arc endpoint (https://rpc.mainnet.arc.io or https://rpc.drpc.mainnet.arc.io); anvil is given only one of those, never a paid or keyed URL');
    process.exit(1);
}
const f = JSON.parse(gunzipSync(readFileSync('test/fixtures/census-2026-10-06.json.gz')).toString());
const choices: Record<string, typeof f.states[0]> = {};
for (const s of f.states) {
    if (process.env['FORK_NON_USDC'] === '1' && s.launch.quote === '0x3600000000000000000000000000000000000000')
        continue;
    const q0 = BigInt(s.launch.quote) < BigInt(s.launch.token);
    if (!choices.collect && BigInt(q0 ? s.collect0 : s.collect1) > 0n)
        choices.collect = s;
    if (!choices.distribute && BigInt(s.balanceQuote) > BigInt(s.accountedQuote))
        choices.distribute = s;
    if (!choices.claim && BigInt(s.creatorQuote) > 0n)
        choices.claim = s;
}
console.log(scrub(JSON.stringify({ realRecordedPopulation: f.states.length, pinnedBlock: f.block, chosen: Object.keys(choices), note: 'claim may be below default dollar floor; this tests the entry point' })));
const fork = await Anvil.start(['--compute-units-per-second', '40', '--fork-retry-backoff', '2000', '--chain-id', '31337', '--fork-url', forkUrl, '--fork-block-number', String(f.block)]);
const results: unknown[] = [];
const save = () => writeFileSync((process.env['FORK_NON_USDC'] === '1' ? 'docs/GK-4_FORK_EVIDENCE_ARGUS.json' : 'docs/GK-4_FORK_EVIDENCE_CORRECTED.json'), scrub(JSON.stringify({ at: new Date().toISOString(), sourcePin: f.block, chainId: 31337, population: f.states.length, results }, (_k, v) => typeof v === 'bigint' ? v.toString() : v, 2)) + '\n');
try {
    const from = (await fork.rpc<string[]>('eth_accounts'))[0]!;
    const gas = new GasPlanner({ request: (method, params) => fork.rpc(method, params) }, { maxGas: 30000000n, maxGasPriceWei: 1000000000000n, marginPct: Number(process.env['FORK_MARGIN'] ?? 120), headroomPct: 110 });
    for (const [kind, s] of Object.entries(choices)) {
        const snap = await fork.rpc<string>('evm_snapshot');
        const row = { id: results.length + 1, module: 'p6p7', kind, token: s.launch.token } as TargetRow;
        const built = action(row, s.launch as Launch);
        try {
            const plan = await gas.plan({ from, to: built.to, data: built.data });
            if (!fork.url.startsWith('http://127.0.0.1:') || await fork.rpc('eth_chainId') !== '0x7a69')
                throw new Error('local-only transaction guard');
            const hash = await fork.rpc<string>('eth_sendTransaction', [{ from, to: built.to, data: built.data, gas: '0x' + plan.gas.toString(16), gasPrice: '0x' + plan.gasPrice.toString(16) }]);
            let receipt: ReceiptLike | null = null;
            for (let attempt = 0; attempt < 100 && !receipt; attempt++) {
                receipt = await fork.rpc<ReceiptLike | null>('eth_getTransactionReceipt', [hash]);
                if (!receipt)
                    await new Promise(r => setTimeout(r, 100));
            }
            if (!receipt)
                throw new Error('local receipt timeout');
            const verified = verifyReceipt(receipt, built.proof);
            const price = await readLaunchPrice({ request: (method, params) => fork.rpc(method, params) }, s.launch as Launch, f.block, f.prices[s.launch.quote]);
            results.push({ kind, token: s.launch.token, to: built.to, hash, receipt, verified, plan, price });
            console.log(scrub(JSON.stringify({ kind, status: receipt.status, verdict: verified.verdict, gas: String(plan.gas), reserveRaw: String(price.reserveRaw) })));
            save();
        }
        catch (error) {
            results.push({ kind, token: s.launch.token, launch: s.launch, error: String(error) });
            console.log(scrub(JSON.stringify({ kind, error: String(error) })));
        }
        finally {
            save();
            await fork.rpc('evm_revert', [snap]);
        }
    }
    save();
}
finally {
    fork.stop();
}
