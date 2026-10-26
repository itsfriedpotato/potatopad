import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LocalAnvil, localUrl, deploymentBindings, rehearsalLane, submitAndProve, runRehearsal, checkLaunchedBy, REHEARSAL_KEEPER } from '../scripts/rehearse-p9.ts';
import type { LaunchedArgs } from '../src/modules/p9/read.ts';
import { Store } from '../src/core/store/index.ts';
import { RpcPool } from '../src/core/rpc/pool.ts';
import { Anvil } from './fakes/anvil.ts';
import { p9Action } from '../src/modules/p9/receipts.ts';
import { event } from '../src/modules/p9/abi.ts';
import { toEventSelector } from 'viem';
import type { Address } from 'viem';
console.log('GK15 driver population: the deploy config shape (six admitted quotes plus two baskets = eight canary launches; WETH is admitted later by the Safe, M 2026-10-25) as templates, zero newly deployed real P9 launches; one disposable local EVM event fixture below proves sender/receipt mechanism only.');
const a = (n: number) => ('0x' + (n + 65536).toString(16).padStart(40, '0')) as Address;
// The deploy config's shape under M's rulings of 2026-10-25 (run B12): six quotes admitted at deploy (USDC, EURC, cirBTC,
// XAUM, ARGUS, GBPA) plus two baskets (bUSDC-EURC, bUSDC-ARGUS): eight canary launches. WETH is in the config but not
// admitted at deploy (the Safe admits it later): the binding ignores it until `admitAtDeploy` is set.
const QUOTES = ['USDC', 'EURC', 'cirBTC', 'XAUM', 'ARGUS', 'GBPA'];
const WETH = a(7);
function config(): any {
    const quotes: Record<string, { address: Address; admitAtDeploy: boolean }> = Object.fromEntries(QUOTES.map((q, i) => [q, { address: a(i + 1), admitAtDeploy: true }]));
    quotes.WETH = { address: WETH, admitAtDeploy: false };
    return { chainId: 5042, addresses: { safe: a(10), keeper: REHEARSAL_KEEPER }, quoteOrder: Object.keys(quotes), quotes, baskets: [{ symbol: 'bUSDC-EURC', constituentAddresses: [a(1), a(2)] }, { symbol: 'bUSDC-ARGUS', constituentAddresses: [a(1), a(5)] }] };
}
function predicted() { return { chainId: 5042, safe: a(10), portal: { address: a(12) }, line: Object.fromEntries(['LaneExecutor', 'FeeRouter', 'CreatorRegistry', 'TakeoverDesk', 'LineControl', 'QuoteRegistry', 'VestingVault'].map((n, i) => [n, a(20 + i)])) }; }
test('loopback binding and fresh six-quote / eight-launch deployment artifacts fail closed', () => {
    for (const u of ['https://arc.drpc.org', 'http://localhost:8545', 'http://127.0.0.1:8545@evil.test', 'http://127.0.0.1:8545/?x=1', 'http://2130706433:8545', 'http://127.0.0.1:8545/path'])
        assert.throws(() => localUrl(u));
    assert.equal(localUrl('http://127.0.0.1:8545'), 'http://127.0.0.1:8545/');
    const b = deploymentBindings(config(), predicted(), '100');
    assert.equal(b.quotes.length, 6);
    assert.equal(b.baskets.length, 2);
    assert.equal(b.expectedLaunches, 8);
    assert.deepEqual(b.quotes, QUOTES.map((_q, i) => a(i + 1)), 'the admitted quotes in quoteOrder; WETH (not admitted at deploy) excluded');
    assert.throws(() => deploymentBindings({ ...config(), addresses: { ...config().addresses, safe: REHEARSAL_KEEPER } }, predicted(), '100'));
    assert.throws(() => deploymentBindings(config(), { ...predicted(), safe: a(99) }, '100'));
    // Lane removal / vault V5: a pre-V5 lockVault (config input or predicted) is refused; the vault must be a line contract.
    assert.throws(() => deploymentBindings({ ...config(), addresses: { ...config().addresses, lockVault: a(11) } }, predicted(), '100'), /pre-V5/);
    assert.throws(() => deploymentBindings(config(), { ...predicted(), lockVault: a(11) }, '100'), /pre-V5/);
    assert.throws(() => deploymentBindings(config(), { ...predicted(), line: { ...predicted().line, VestingVault: undefined } }, '100'), /missing rehearsal address/);
    assert.throws(() => deploymentBindings(config(), { ...predicted(), line: { ...predicted().line, VestingVault: a(10) } }, '100'), /wrong rehearsal actors/);
    assert.throws(() => deploymentBindings({ ...config(), baskets: [] }, predicted(), '100'));
    // Invalid populations still refuse: no admitted quote, a duplicate quote address, a duplicate or one-legged basket.
    const none = config();
    for (const q of Object.values(none.quotes) as { admitAtDeploy: boolean }[]) q.admitAtDeploy = false;
    assert.throws(() => deploymentBindings(none, predicted(), '100'), /at least one admitted quote/);
    const dupQuote = config();
    dupQuote.quotes.GBPA.address = a(1);
    assert.throws(() => deploymentBindings(dupQuote, predicted(), '100'), /duplicate/);
    assert.throws(() => deploymentBindings({ ...config(), quoteOrder: [...config().quoteOrder, 'USDC'] }, predicted(), '100'), /each named once/);
    assert.throws(() => deploymentBindings({ ...config(), baskets: [{ constituentAddresses: [a(1), a(2)] }, { constituentAddresses: [a(2), a(1)] }] }, predicted(), '100'), /duplicate/);
    assert.throws(() => deploymentBindings({ ...config(), baskets: [{ constituentAddresses: [a(1)] }] }, predicted(), '100'), /duplicate\/invalid/);
    assert.throws(() => deploymentBindings({ ...config(), baskets: [{ constituentAddresses: [a(1), a(1)] }] }, predicted(), '100'), /duplicate\/invalid/);
    assert.throws(() => deploymentBindings({ ...config(), quoteOrder: undefined }, predicted(), '100'), /quoteOrder and baskets/);
});

test('the expected launch count is the config\'s (admitted quotes plus baskets), never a constant', () => {
    // The deploy population (M, 2026-10-25): six quotes and two baskets, eight. The pre-I2 population (five quotes, two
    // baskets) is still a valid config and expects seven.
    assert.equal(deploymentBindings(config(), predicted(), '100').expectedLaunches, 8);
    const pre = config();
    pre.quotes.XAUM.admitAtDeploy = false;
    assert.equal(deploymentBindings(pre, predicted(), '100').expectedLaunches, 7);
    // When the Safe admits WETH later, the same config with `admitAtDeploy` set is a seven-quote binding of nine launches,
    // WETH last in quoteOrder; the driver follows it with no change.
    const weth = config();
    weth.quotes.WETH.admitAtDeploy = true;
    const seven = deploymentBindings(weth, predicted(), '100');
    assert.equal(seven.quotes.length, 7);
    assert.equal(seven.expectedLaunches, 9);
    assert.deepEqual(seven.quotes, [...QUOTES.map((_q, i) => a(i + 1)), WETH]);
    assert.equal(seven.params.floorRaw[WETH], '1');
    const three = { ...config(), baskets: [...config().baskets, { constituentAddresses: [a(2), a(3), a(4)] }] };
    const b = deploymentBindings(three, predicted(), '100');
    assert.equal(b.expectedLaunches, 9);
    assert.deepEqual(b.baskets[2], [a(2), a(3), a(4)]);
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
        // The refusal names the binding's count (six quotes plus two baskets), not a constant.
        await assert.rejects(runRehearsal({ rpc: anvil.url, config: c, predicted: p, deploymentBlock: '0', database: join(dir, 'keeper.sqlite'), output, passes: 1 }), /8 actual local launches required/);
        const report = JSON.parse(readFileSync(output, 'utf8'));
        assert.equal(report.discoveredLaunches, 0);
        assert.equal(report.expectedLaunches, 8);
        assert.equal(report.completed, undefined);
        assert.equal(await anvil.nonce(REHEARSAL_KEEPER), before);
    }
    finally {
        anvil.stop();
        rmSync(dir, { recursive: true });
    }
});
test('AF-121: a canary names the Safe as creator of record AND was launched by it; a contract naming the Safe is refused', () => {
    const safe = a(10), t1 = a(30), t2 = a(31), impostor = a(40);
    const log = (token: Address, launcher: Address) => ({ token, creator: safe, quote: a(1), launcher }) as LaunchedArgs;
    checkLaunchedBy([log(t1, safe), log(t2, safe)], [t1, t2], safe);
    assert.throws(() => checkLaunchedBy([log(t1, safe), log(t2, impostor)], [t1, t2], safe), /launched by/);
    assert.throws(() => checkLaunchedBy([log(t1, safe)], [t1, t2], safe), /no Launched log/);
    assert.throws(() => checkLaunchedBy([log(t1, safe), log(t1, safe)], [t1], safe), /two Launched logs/);
});
