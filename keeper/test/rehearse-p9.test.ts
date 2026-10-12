import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LocalAnvil, localUrl, deploymentBindings, rehearsalLane, submitAndProve, runRehearsal, REHEARSAL_KEEPER } from '../scripts/rehearse-p9.ts';
import { Store } from '../src/core/store/index.ts';
import { RpcPool } from '../src/core/rpc/pool.ts';
import { Anvil } from './fakes/anvil.ts';
import { p9Action } from '../src/modules/p9/receipts.ts';
import { event } from '../src/modules/p9/abi.ts';
import { toEventSelector } from 'viem';
import type { Address } from 'viem';
console.log('GK15 driver population: seven existing quote/basket configuration templates, zero newly deployed real P9 launches; one disposable local EVM event fixture below proves sender/receipt mechanism only.');
const a = (n: number) => ('0x' + (n + 65536).toString(16).padStart(40, '0')) as Address;
function config() {
    const quotes = Object.fromEntries([1, 2, 3, 4, 5].map(i => [String(i), { address: a(i), admitAtDeploy: true }]));
    return { chainId: 5042, addresses: { safe: a(10), keeper: REHEARSAL_KEEPER }, quoteOrder: Object.keys(quotes), quotes, baskets: [{ constituentAddresses: [a(1), a(2)] }, { constituentAddresses: [a(1), a(5)] }] };
}
function predicted() { return { chainId: 5042, safe: a(10), portal: { address: a(12) }, line: Object.fromEntries(['LaneExecutor', 'FeeRouter', 'CreatorRegistry', 'TakeoverDesk', 'LineControl', 'QuoteRegistry', 'VestingVault'].map((n, i) => [n, a(20 + i)])) }; }
test('loopback binding and fresh seven-quote deployment artifacts fail closed', () => {
    for (const u of ['https://arc.drpc.org', 'http://localhost:8545', 'http://127.0.0.1:8545@evil.test', 'http://127.0.0.1:8545/?x=1', 'http://2130706433:8545', 'http://127.0.0.1:8545/path'])
        assert.throws(() => localUrl(u));
    assert.equal(localUrl('http://127.0.0.1:8545'), 'http://127.0.0.1:8545/');
    assert.equal(deploymentBindings(config(), predicted(), '100').quotes.length, 5);
    assert.throws(() => deploymentBindings({ ...config(), addresses: { ...config().addresses, safe: REHEARSAL_KEEPER } }, predicted(), '100'));
    assert.throws(() => deploymentBindings(config(), { ...predicted(), safe: a(99) }, '100'));
    // Lane removal / vault V5: a pre-V5 lockVault (config input or predicted) is refused; the vault must be a line contract.
    assert.throws(() => deploymentBindings({ ...config(), addresses: { ...config().addresses, lockVault: a(11) } }, predicted(), '100'), /pre-V5/);
    assert.throws(() => deploymentBindings(config(), { ...predicted(), lockVault: a(11) }, '100'), /pre-V5/);
    assert.throws(() => deploymentBindings(config(), { ...predicted(), line: { ...predicted().line, VestingVault: undefined } }, '100'), /missing rehearsal address/);
    assert.throws(() => deploymentBindings(config(), { ...predicted(), line: { ...predicted().line, VestingVault: a(10) } }, '100'), /wrong rehearsal actors/);
    assert.throws(() => deploymentBindings({ ...config(), baskets: [] }, predicted(), '100'));
});
test('identity is rechecked on every broadcast; wrong chain/client and mutable RPCs refuse', async () => {
    let chain = '0x13b2', client = 'anvil/v1', sends = 0, checks = 0;
    const local = new LocalAnvil('http://127.0.0.1:12345', async (_u, body) => { const q = JSON.parse(body); let result: unknown = '0xabc'; if (q.method === 'eth_chainId') {
        checks++;
        result = chain;
    } if (q.method === 'web3_clientVersion')
        result = client; if (q.method === 'eth_sendRawTransaction')
        sends++; return { status: 200, body: JSON.stringify({ jsonrpc: '2.0', id: 1, result }) }; });
    const body = JSON.stringify({ method: 'eth_sendRawTransaction', params: ['0x00'] });
    await local.transport(local.url, body, 1000);
    assert.equal(sends, 1);
    assert.equal(checks, 1);
    chain = '0x1';
    await assert.rejects(local.transport(local.url, body, 1000), /chain5042/);
    assert.equal(sends, 1);
    chain = '0x13b2';
    client = 'geth/v1';
    await assert.rejects(local.transport(local.url, body, 1000), /chain5042/);
    await assert.rejects(local.transport(local.url, JSON.stringify({ method: 'eth_sendTransaction' }), 1000), /unsupported/);
    await assert.rejects(local.transport('https://arc.drpc.org', body, 1000), /127/);
    await assert.rejects(local.mine(21), /bound/);
});
test('actual local Lane proves P9 event and refuses silent no-op using exact-gas production verifier', async () => {
    const anvil = await Anvil.start(), store = Store.open(':memory:');
    let lane: Awaited<ReturnType<typeof rehearsalLane>> | undefined;
    try {
        await anvil.rpc('anvil_setChainId', [5042]);
        const local = new LocalAnvil(anvil.url);
        await local.guard();
        const target = a(777), topic = toEventSelector(event('Escrow', 'TreasuryPushed'));
        // One positive uint256 amount and zero forfeiture, then LOG1. No Forge/compiler.
        await anvil.rpc('anvil_setCode', [target, '0x60016000527f' + topic.slice(2) + '60406000a100']);
        const pool = new RpcPool({ chainId: 5042, endpoints: [{ url: local.url, priority: 0, canSend: true }], transport: local.transport });
        await pool.start();
        lane = await rehearsalLane(local, store, pool, 1000000n);
        const action = p9Action('pushTreasury', target, [], target + ':treasury', {});
        const result = await submitAndProve(lane, action);
        assert.equal(result.outcome?.verdict, 'proved');
        assert.equal(store.db.get<{
            n: number;
        }>("SELECT count(*) n FROM tx_journal WHERE verdict='proved'")!.n, 1);
        await anvil.rpc('anvil_setCode', [target, '0x00']);
        const refused = await submitAndProve(lane, action);
        assert.equal(refused.sent.status, 'refused');
        assert.equal(store.db.get<{
            n: number;
        }>('SELECT count(*) n FROM tx_journal')!.n, 1);
        await local.mine(1);
        await anvil.rpc('anvil_setChainId', [1]);
        await assert.rejects(local.guard(), /chain5042/);
    }
    finally {
        lane?.close();
        store.close();
        anvil.stop();
    }
});
test('driver opens actual production discovery and refuses zero local launches before signing', async () => {
    const anvil = await Anvil.start(), dir = mkdtempSync(join(tmpdir(), 'gk15-driver-'));
    try {
        await anvil.rpc('anvil_setChainId', [5042]);
        await anvil.rpc('anvil_setCode', [a(10), '0x00']);
        await anvil.rpc('anvil_setCode', [a(12), '0x600060005260206000f3']);
        const c = join(dir, 'config.json'), p = join(dir, 'predicted.json'), output = join(dir, 'report.json');
        writeFileSync(c, JSON.stringify(config()));
        writeFileSync(p, JSON.stringify(predicted()));
        const before = await anvil.nonce(REHEARSAL_KEEPER);
        await assert.rejects(runRehearsal({ rpc: anvil.url, config: c, predicted: p, deploymentBlock: '0', database: join(dir, 'keeper.sqlite'), output, passes: 1 }), /seven actual local launches/);
        const report = JSON.parse(readFileSync(output, 'utf8'));
        assert.equal(report.discoveredLaunches, 0);
        assert.equal(report.completed, undefined);
        assert.equal(await anvil.nonce(REHEARSAL_KEEPER), before);
    }
    finally {
        anvil.stop();
        rmSync(dir, { recursive: true });
    }
});
