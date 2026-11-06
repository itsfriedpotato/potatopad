import { mkdtempSync, writeFileSync, readFileSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LocalAnvil, localUrl, deploymentBindings, rehearsalLane, submitAndProve, runRehearsal, checkLaunchedBy, REHEARSAL_KEEPER, CANARY_MANIFEST_ENV, canaryManifestPath, configPopulation, manifestPopulation, checkManifestTokens } from '../scripts/rehearse-p9.ts';
import type { LaunchedArgs } from '../src/modules/p9/read.ts';
import { Store } from '../src/core/store/index.ts';
import { RpcPool } from '../src/core/rpc/pool.ts';
import { Anvil } from './fakes/anvil.ts';
import { p9Action } from '../src/modules/p9/receipts.ts';
import { event } from '../src/modules/p9/abi.ts';
import { toEventSelector } from 'viem';
import type { Address } from 'viem';
console.log('GK15 driver population: the deploy config shape (five admitted quotes plus two baskets = seven canary launches; WETH and GBPA are admitted later by the Safe, contracts 3dbde45b) as templates, zero newly deployed real P9 launches; one disposable local EVM event fixture below proves sender/receipt mechanism only.');
const a = (n: number) => ('0x' + (n + 65536).toString(16).padStart(40, '0')) as Address;
// Run B16b item 3: the deploy config's shape, from contracts `docs/portal9/deploy/portal9-deploy-config.json` at
// 3dbde45b (read with `git -C`; contracts run A17, M's rulings of 2026-10-25 and 2026-10-27): quoteOrder USDC, EURC,
// cirBTC, XAUM, WETH, ARGUS, GBPA; five admitted at deploy (USDC, EURC, cirBTC, XAUM, ARGUS) plus two baskets
// (bUSDC-EURC, bUSDC-ARGUS): seven canary launches. WETH and GBPA are in the config with admitAtDeploy false (the Safe
// admits them later): the binding ignores them until `admitAtDeploy` is set. (Run B12 had GBPA admitted: six, eight.)
const QUOTE_ORDER = ['USDC', 'EURC', 'cirBTC', 'XAUM', 'WETH', 'ARGUS', 'GBPA'];
const QUOTES = ['USDC', 'EURC', 'cirBTC', 'XAUM', 'ARGUS'];
const WETH = a(7), GBPA = a(6);
function config(): any {
    const address = (q: string) => q === 'WETH' ? WETH : q === 'GBPA' ? GBPA : a(QUOTES.indexOf(q) + 1);
    const quotes: Record<string, { address: Address; admitAtDeploy: boolean }> = Object.fromEntries(QUOTE_ORDER.map(q => [q, { address: address(q), admitAtDeploy: QUOTES.includes(q) }]));
    return { chainId: 5042, addresses: { safe: a(10), keeper: REHEARSAL_KEEPER }, quoteOrder: QUOTE_ORDER, quotes, baskets: [{ symbol: 'bUSDC-EURC', constituentAddresses: [a(1), a(2)] }, { symbol: 'bUSDC-ARGUS', constituentAddresses: [a(1), a(5)] }] };
}
function predicted() { return { chainId: 5042, safe: a(10), portal: { address: a(12) }, line: Object.fromEntries(['LaneExecutor', 'FeeRouter', 'CreatorRegistry', 'TakeoverDesk', 'LineControl', 'QuoteRegistry', 'VestingVault'].map((n, i) => [n, a(20 + i)])) }; }
test('loopback binding and fresh five-quote / seven-launch deployment artifacts fail closed', () => {
    for (const u of ['https://arc.drpc.org', 'http://localhost:8545', 'http://127.0.0.1:8545@evil.test', 'http://127.0.0.1:8545/?x=1', 'http://2130706433:8545', 'http://127.0.0.1:8545/path'])
        assert.throws(() => localUrl(u));
    assert.equal(localUrl('http://127.0.0.1:8545'), 'http://127.0.0.1:8545/');
    const b = deploymentBindings(config(), predicted(), '100');
    assert.equal(b.quotes.length, 5);
    assert.equal(b.baskets.length, 2);
    assert.equal(b.expectedLaunches, 7);
    assert.deepEqual(b.quotes, QUOTES.map((_q, i) => a(i + 1)), 'the admitted quotes in quoteOrder; WETH and GBPA (not admitted at deploy) excluded');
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
    dupQuote.quotes.ARGUS.address = a(1);
    assert.throws(() => deploymentBindings(dupQuote, predicted(), '100'), /duplicate/);
    assert.throws(() => deploymentBindings({ ...config(), quoteOrder: [...config().quoteOrder, 'USDC'] }, predicted(), '100'), /each named once/);
    assert.throws(() => deploymentBindings({ ...config(), baskets: [{ constituentAddresses: [a(1), a(2)] }, { constituentAddresses: [a(2), a(1)] }] }, predicted(), '100'), /duplicate/);
    assert.throws(() => deploymentBindings({ ...config(), baskets: [{ constituentAddresses: [a(1)] }] }, predicted(), '100'), /duplicate\/invalid/);
    assert.throws(() => deploymentBindings({ ...config(), baskets: [{ constituentAddresses: [a(1), a(1)] }] }, predicted(), '100'), /duplicate\/invalid/);
    assert.throws(() => deploymentBindings({ ...config(), quoteOrder: undefined }, predicted(), '100'), /quoteOrder and baskets/);
});

test('the expected launch count is the config\'s (admitted quotes plus baskets), never a constant', () => {
    // The deploy population (contracts 3dbde45b): five quotes and two baskets, seven. One quote fewer is still a valid
    // config and expects six.
    assert.equal(deploymentBindings(config(), predicted(), '100').expectedLaunches, 7);
    const pre = config();
    pre.quotes.XAUM.admitAtDeploy = false;
    assert.equal(deploymentBindings(pre, predicted(), '100').expectedLaunches, 6);
    // When the Safe admits WETH later, the same config with `admitAtDeploy` set is a six-quote binding of eight launches,
    // WETH in its quoteOrder place; GBPA as well, seven quotes and nine; the driver follows it with no change.
    const weth = config();
    weth.quotes.WETH.admitAtDeploy = true;
    const six = deploymentBindings(weth, predicted(), '100');
    assert.equal(six.quotes.length, 6);
    assert.equal(six.expectedLaunches, 8);
    assert.deepEqual(six.quotes, [a(1), a(2), a(3), a(4), WETH, a(5)]);
    assert.equal(six.params.floorRaw[WETH], '1');
    weth.quotes.GBPA.admitAtDeploy = true;
    const both = deploymentBindings(weth, predicted(), '100');
    assert.deepEqual([both.quotes, both.expectedLaunches], [[a(1), a(2), a(3), a(4), WETH, a(5), GBPA], 9]);
    const three = { ...config(), baskets: [...config().baskets, { constituentAddresses: [a(2), a(3), a(4)] }] };
    const b = deploymentBindings(three, predicted(), '100');
    assert.equal(b.expectedLaunches, 8);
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
        delete process.env[CANARY_MANIFEST_ENV];
        // The refusal names the binding's count (five quotes plus two baskets), not a constant.
        await assert.rejects(runRehearsal({ rpc: anvil.url, config: c, predicted: p, deploymentBlock: '0', database: join(dir, 'keeper.sqlite'), output, passes: 1 }), /7 actual local launches required/);
        const report = JSON.parse(readFileSync(output, 'utf8'));
        assert.equal(report.discoveredLaunches, 0);
        assert.equal(report.expectedLaunches, 7);
        assert.equal(report.expectedLaunchesFrom, 'config', 'no canary manifest beside a predicted file not named like the tool\'s: the config\'s population');
        assert.equal(report.canaryManifest, null);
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

// ---------------------------------------------------------------------------------------------------------------------
// Run B12 item 4 (contracts run A12): the canary manifest `tools/portal9-deploy bundle` writes at deploy step 12.2 gives
// the launches to expect; the config's admitted quotes and baskets only when there is none.
const BASKETS = ['bUSDC-EURC', 'bUSDC-ARGUS'], ALL = [...QUOTES, ...BASKETS];
/**
 * A manifest in the tool's shape (`canary_manifest`, `nonce_plan`, `drop_canary`; run B17: as at contracts tag
 * portal9-audit-2026-10-30 = 8cabeeb5, run A21). `names` are the canaries still expected; a `dropped` canary keeps its
 * place in the 12.3 order (the config's quoteOrder, then the baskets) and its own Safe tx nonce, which a Safe rejection
 * consumes (`rejections`); no later nonce moves; the claims batch is the rebuilt file at the same nonce (the original
 * under `superseded`); `dexFactory` (12.11a) and `priceVenue` (12.11b) follow the unpause.
 */
function manifest(cfg: any, names: string[], opts: { skipped?: string[]; dropped?: string[]; first?: number; variant?: string } = {}): any {
    const first = opts.first ?? 3, v = opts.variant ?? '', skippedNames = opts.skipped ?? [], droppedNames = opts.dropped ?? [];
    const quoteOf = (n: string) => cfg.quotes[n]?.address ?? a(0x1000 + cfg.baskets.findIndex((b: any) => b.symbol === n));
    const canonical: string[] = [...cfg.quoteOrder, ...cfg.baskets.map((b: any) => b.symbol)];
    const built = [...canonical.filter(n => names.includes(n) || droppedNames.includes(n)), ...names.filter(n => !canonical.includes(n))];
    const row = (n: string, i: number) => ({ name: n, kind: cfg.quotes[n] ? 'quote' : 'basket', quote: quoteOf(n), token: a(0x2000 + i), file: `portal9-safe-bundle-canary-${n}${v}.json`, safeTxNonce: first + i, nonceAfter: first + i + 1 });
    const rows = built.map(row), canaries = rows.filter(r => !droppedNames.includes(r.name)), n = first + built.length;
    const rejections = rows.filter(r => droppedNames.includes(r.name)).map(r => ({ name: r.name, safeTxNonce: r.safeTxNonce, nonceAfter: r.nonceAfter, file: `portal9-safe-tx-rejection-${r.name}${v}.json` }));
    const dropped = rows.filter(r => droppedNames.includes(r.name)).map(r => ({ ...r, reason: `priceUsd not ok at block 120; M dropped it`, droppedSafeTxNonce: r.safeTxNonce, rejectionFile: `portal9-safe-tx-rejection-${r.name}${v}.json` }));
    const skipped = skippedNames.map(q => ({ name: q, quote: quoteOf(q), reason: `priceUsd not ok at block 100 (its pool under its liquidity floor, or a basket constituent is); skipped by --skip-unpriced ${q}` }));
    const claimsFile = `portal9-safe-bundle-canary-claims${v}.json`, rebuilt = `portal9-safe-bundle-canary-claims.rebuilt${v}.json`;
    const superseded = droppedNames.length ? [{ file: claimsFile, sha256: 'ab'.repeat(32), supersededBy: rebuilt, reason: 'the claims batch without the dropped escrow' }] : [];
    return { generatedBy: `tools/portal9-deploy bundle --rpc-url arc --safe-nonce ${first}${skippedNames.map(q => ` --skip-unpriced ${q}`).join('')}`, builtAtBlock: 100, safeNonceAtBuild: first,
        counts: { canaries: canaries.length, quotes: canaries.filter(c => c.kind === 'quote').length, baskets: canaries.filter(c => c.kind === 'basket').length, skipped: skipped.length, dropped: dropped.length, admittedQuotesInConfig: cfg.quoteOrder.filter((q: string) => cfg.quotes[q].admitAtDeploy).length },
        canaries, skipped, dropped, rejections, superseded, fund: { file: `portal9-safe-bundle-canary-fund${v}.json`, safeTxNonce: n, nonceAfter: n + 1 }, claims: { file: droppedNames.length ? rebuilt : claimsFile, safeTxNonce: n + 1, nonceAfter: n + 2 }, unpause: { safeTxNonce: n + 2, nonceAfter: n + 3 },
        dexFactory: { step: '12.11a', safeTxNonce: n + 3, nonceAfter: n + 4 }, priceVenue: { step: '12.11b', safeTxNonce: n + 4, nonceAfter: n + 5 },
        steps: { '12.7 keeper launches cranked': canaries.length }, _names: [...built, ...skippedNames].sort() };
}
test('B12 item 4: the canary manifest gives the launches to expect: five quotes plus two baskets, WETH and GBPA not admitted, seven', () => {
    const cfg = config(), b = deploymentBindings(cfg, predicted(), '100');
    const pop = manifestPopulation(b, cfg, manifest(cfg, ALL));
    assert.equal(pop.source, 'manifest');
    assert.equal(pop.expectedLaunches, 7);
    assert.deepEqual(pop.canaries, ALL);
    assert.deepEqual(pop.quotes, QUOTES.map((_q, i) => a(i + 1)), 'the manifest\'s quote canaries, each the config\'s address for that name');
    assert.deepEqual(pop.baskets, [[a(1), a(2)], [a(1), a(5)]], 'the baskets\' constituent sets, matched by symbol');
    assert.deepEqual(pop.basketQuotes, { [[a(1), a(2)].join(':')]: a(0x1000), [[a(1), a(5)].join(':')]: a(0x1001) });
    assert.equal(pop.tokens!.length, 7);
    assert.deepEqual([pop.skipped, pop.dropped], [[], []]);
    // The same deployment without a manifest: the config's population, the same seven.
    const fromConfig = configPopulation(b, cfg);
    assert.equal(fromConfig.source, 'config');
    assert.equal(fromConfig.expectedLaunches, 7);
    assert.deepEqual(fromConfig.canaries, ALL);
    assert.deepEqual([fromConfig.quotes, fromConfig.baskets], [pop.quotes, pop.baskets]);
    assert.equal(fromConfig.tokens, undefined);
});
test('B12 item 4: a manifest that skipped a quote expects six, without the skipped canary; a dropped canary likewise', () => {
    const cfg = config(), b = deploymentBindings(cfg, predicted(), '100');
    const skipped = manifestPopulation(b, cfg, manifest(cfg, ALL.filter(n => n !== 'XAUM'), { skipped: ['XAUM'] }));
    assert.equal(skipped.expectedLaunches, 6);
    assert.deepEqual(skipped.skipped, ['XAUM']);
    assert.ok(!skipped.quotes.includes(a(4)), 'XAUM\'s launch is not expected: the driver does not wait for it');
    assert.equal(skipped.quotes.length, 4);
    assert.equal(skipped.baskets.length, 2);
    const dropped = manifestPopulation(b, cfg, manifest(cfg, ALL.filter(n => n !== 'bUSDC-ARGUS'), { dropped: ['bUSDC-ARGUS'] }));
    assert.equal(dropped.expectedLaunches, 6);
    assert.deepEqual(dropped.dropped, ['bUSDC-ARGUS']);
    assert.deepEqual(dropped.baskets, [[a(1), a(2)]]);
    assert.equal(dropped.tokens!.length, 6);
    // Both at once, the A12 test fixture's shape (one canary left): still a valid manifest.
    const one = manifestPopulation(b, cfg, manifest(cfg, ['USDC'], { skipped: ['EURC', 'cirBTC', 'XAUM', 'ARGUS', 'bUSDC-EURC'], dropped: ['bUSDC-ARGUS'] }));
    assert.equal(one.expectedLaunches, 1);
});
test('B12 item 4: the driver reads the manifest beside the predicted file and expects its six, not the config\'s seven', async () => {
    const anvil = await Anvil.start(), dir = mkdtempSync(join(tmpdir(), 'gk15-driver-manifest-'));
    try {
        await anvil.rpc('anvil_setChainId', [5042]);
        await anvil.rpc('anvil_setCode', [a(10), '0x00']);
        await anvil.rpc('anvil_setCode', [a(12), '0x600060005260206000f3']);
        const cfg = config();
        const c = join(dir, 'portal9-deploy-config.anvil.json'), p = join(dir, 'portal9-predicted-addresses.anvil.json'), m = join(dir, 'portal9-canary-manifest.anvil.json'), output = join(dir, 'report.json');
        writeFileSync(c, JSON.stringify(cfg));
        writeFileSync(p, JSON.stringify(predicted()));
        writeFileSync(m, JSON.stringify(manifest(cfg, ALL.filter(n => n !== 'XAUM'), { skipped: ['XAUM'], variant: '.anvil' })));
        delete process.env[CANARY_MANIFEST_ENV];
        const before = await anvil.nonce(REHEARSAL_KEEPER);
        await assert.rejects(runRehearsal({ rpc: anvil.url, config: c, predicted: p, deploymentBlock: '0', database: join(dir, 'keeper.sqlite'), output, passes: 1 }), /6 actual local launches required \(the canary manifest's canaries: USDC, EURC, cirBTC, ARGUS, bUSDC-EURC, bUSDC-ARGUS\)/);
        const report = JSON.parse(readFileSync(output, 'utf8'));
        assert.equal(report.expectedLaunches, 6);
        assert.equal(report.expectedLaunchesFrom, 'manifest');
        assert.equal(report.canaryManifest, m);
        assert.deepEqual(report.skippedCanaries, ['XAUM']);
        assert.deepEqual(report.droppedCanaries, []);
        assert.equal(report.discoveredLaunches, 0);
        assert.equal(await anvil.nonce(REHEARSAL_KEEPER), before);
        // A mismatched manifest beside the predicted file is refused before anything is read from the chain's contracts.
        writeFileSync(m, JSON.stringify({ ...manifest(cfg, ALL, { variant: '.anvil' }), chainId: 1 }));
        await assert.rejects(runRehearsal({ rpc: anvil.url, config: c, predicted: p, deploymentBlock: '0', database: join(dir, 'keeper2.sqlite'), output: join(dir, 'report2.json'), passes: 1 }), /canary manifest refused: chainId 1 is not the rehearsal chain 5042/);
        // An explicit manifest path wins over the sibling; a named manifest that is missing refuses, it never falls back.
        const other = join(dir, 'other.json');
        writeFileSync(other, JSON.stringify(manifest(cfg, ALL.filter(n => n !== 'cirBTC'), { skipped: ['cirBTC'], variant: '.anvil' })));
        await assert.rejects(runRehearsal({ rpc: anvil.url, config: c, predicted: p, deploymentBlock: '0', database: join(dir, 'keeper3.sqlite'), output: join(dir, 'report3.json'), passes: 1, manifest: other }), /6 actual local launches required \(the canary manifest's canaries: USDC, EURC, XAUM, ARGUS, bUSDC-EURC, bUSDC-ARGUS\)/);
        await assert.rejects(runRehearsal({ rpc: anvil.url, config: c, predicted: p, deploymentBlock: '0', database: join(dir, 'keeper4.sqlite'), output: join(dir, 'report4.json'), passes: 1, manifest: join(dir, 'missing.json') }), /canary manifest named but missing/);
        assert.equal(await anvil.nonce(REHEARSAL_KEEPER), before);
    }
    finally {
        anvil.stop();
        rmSync(dir, { recursive: true });
    }
});
test('B12 item 4: a six-quote binding with no manifest still works (the Safe admits WETH later); the manifest path rules', () => {
    const weth = config();
    weth.quotes.WETH.admitAtDeploy = true;
    const b = deploymentBindings(weth, predicted(), '100');
    const pop = configPopulation(b, weth);
    const later = ['USDC', 'EURC', 'cirBTC', 'XAUM', 'WETH', 'ARGUS'];
    assert.equal(pop.source, 'config');
    assert.equal(pop.expectedLaunches, 8);
    assert.deepEqual(pop.canaries, [...later, ...BASKETS]);
    assert.deepEqual(pop.quotes, [a(1), a(2), a(3), a(4), WETH, a(5)]);
    // A later manifest with WETH among its canaries matches that binding too.
    assert.equal(manifestPopulation(b, weth, manifest(weth, [...later, ...BASKETS])).expectedLaunches, 8);
    // The path: explicit, else PORTAL9_CANARY_MANIFEST, else `portal9-canary-manifest<variant>.json` beside the predicted
    // file (the tool's naming), else none. A named manifest that is missing refuses.
    const dir = mkdtempSync(join(tmpdir(), 'gk15-manifest-path-'));
    try {
        const p = join(dir, 'portal9-predicted-addresses.anvil.json'), m = join(dir, 'portal9-canary-manifest.anvil.json');
        writeFileSync(p, '{}');
        assert.equal(canaryManifestPath(p, undefined, {}), undefined, 'no sibling yet: none');
        assert.equal(canaryManifestPath(join(dir, 'predicted.json'), undefined, {}), undefined, 'a predicted file not named like the tool\'s: none');
        writeFileSync(m, '{}');
        assert.equal(canaryManifestPath(p, undefined, {}), m, 'the .anvil sibling in a rehearsal');
        assert.equal(canaryManifestPath(join(dir, 'portal9-predicted-addresses.json'), undefined, {}), undefined, 'the production name has no .anvil sibling');
        assert.equal(canaryManifestPath(join(dir, 'predicted.json'), undefined, { [CANARY_MANIFEST_ENV]: m }), m, 'the rehearsal tool\'s exported path');
        assert.equal(canaryManifestPath(p, join(dir, 'portal9-canary-manifest.anvil.json'), { [CANARY_MANIFEST_ENV]: join(dir, 'nope.json') }), m, 'an explicit path wins');
        assert.throws(() => canaryManifestPath(p, undefined, { [CANARY_MANIFEST_ENV]: join(dir, 'nope.json') }), /named but missing/);
        assert.throws(() => canaryManifestPath(p, join(dir, 'nope.json'), {}), /named but missing/);
        assert.throws(() => canaryManifestPath(p, undefined, { [CANARY_MANIFEST_ENV]: '' }), /named but missing/);
    }
    finally {
        rmSync(dir, { recursive: true });
    }
});
test('B12 item 4: a manifest of another chain, Safe or config is refused', () => {
    const cfg = config(), b = deploymentBindings(cfg, predicted(), '100');
    const refuse = (edit: (m: any) => void, re: RegExp, names: string[] = ALL, opts = {}) => {
        const m = manifest(cfg, names, opts);
        edit(m);
        assert.throws(() => manifestPopulation(b, cfg, m), re);
    };
    // The manifest carries no chain id or Safe today (A12's writer); when a writer adds them they are checked.
    refuse(m => { m.chainId = 1; }, /chainId 1 is not the rehearsal chain 5042/);
    refuse(m => { m.safe = a(99); }, /safe .* is not the bindings' Safe/);
    // What ties it to this deployment: every canary's and skipped quote's address is this config's for that name.
    refuse(m => { m.canaries[0].quote = a(777); }, /USDC's quote .* is not this config's/);
    refuse(m => { m.skipped[0].quote = a(777); }, /XAUM's quote .* is not this config's/, ALL.filter(n => n !== 'XAUM'), { skipped: ['XAUM'] });
    refuse(() => { }, /WETH is neither a quote admitted at deploy nor a basket of this config/, [...ALL, 'WETH']);
    refuse(m => { m.canaries[6].name = 'bUSDC-XAUM'; }, /bUSDC-XAUM is neither/);
    refuse(m => { m.counts.admittedQuotesInConfig = 7; }, /admittedQuotesInConfig 7, but this config admits 5/);
    refuse(m => { m.counts.canaries = 9; }, /counts disagree/);
    // A stale manifest: a quote admitted here that it neither built, skipped nor dropped.
    refuse(() => { }, /ARGUS is admitted in this config but is neither a canary, skipped nor dropped/, ALL.filter(n => n !== 'ARGUS'));
    // Run B16b item 3: GBPA is not admitted at deploy (contracts 3dbde45b): a manifest that built its canary is refused.
    refuse(() => { }, /GBPA is neither a quote admitted at deploy nor a basket of this config/, [...ALL, 'GBPA']);
    // The tool's shape, exactly: its required keys, the nonce plan, the kinds, the files, the lists.
    for (const k of ['canaries', 'skipped', 'dropped', 'fund', 'claims', 'unpause', 'safeNonceAtBuild'])
        refuse(m => { delete m[k]; }, new RegExp(`no \`${k}\``));
    refuse(m => { m.canaries[1].safeTxNonce = 9; }, /EURC's Safe tx nonce 9 -> 5 breaks the plan from 3/);
    refuse(m => { m.fund.safeTxNonce = 12; }, /fund, claims and unpause nonces do not follow/);
    refuse(m => { m.canaries[0].kind = 'basket'; }, /USDC is a quote here, the manifest says "basket"/);
    refuse(m => { m.canaries[0].file = 'portal9-safe-bundle-canary-EURC.json'; }, /USDC's file .* is not its canary bundle/);
    refuse(m => { m.canaries[1].token = m.canaries[0].token; }, /token .* twice/);
    refuse(m => { m.canaries[0].token = '0x0000000000000000000000000000000000000000'; }, /USDC's token is not an address/);
    refuse(m => { m.skipped.push({ name: 'USDC', quote: a(1), reason: 'x' }); }, /USDC is listed twice/);
    refuse(m => { m.skipped[0].reason = ''; }, /XAUM skipped without a reason/, ALL.filter(n => n !== 'XAUM'), { skipped: ['XAUM'] });
    refuse(m => { delete m.dropped[0].droppedSafeTxNonce; }, /bUSDC-ARGUS dropped without a reason and its droppedSafeTxNonce/, ALL.filter(n => n !== 'bUSDC-ARGUS'), { dropped: ['bUSDC-ARGUS'] });
    refuse(() => { }, /no canary \(the tool refuses to drop the last one\)/, [], { skipped: ALL });
    assert.throws(() => manifestPopulation(b, cfg, []), /not an object/);
    assert.throws(() => manifestPopulation(b, { ...cfg, baskets: cfg.baskets.map((x: any) => ({ ...x, symbol: undefined })) }, manifest(cfg, ALL)), /distinct symbols/);
    // On chain, the launched tokens must be exactly the manifest's (predictToken(Safe, salt, …) names this Portal and Safe).
    const tokens = [a(0x2000), a(0x2001)];
    checkManifestTokens(tokens, tokens);
    assert.throws(() => checkManifestTokens([a(0x2000), a(0x2002)], tokens), /launched token .* is not in the canary manifest/);
    assert.throws(() => checkManifestTokens([a(0x2000)], tokens), /canary manifest token .* was not launched on this deployment/);
});
// Run B16b item 3: this fixture is run A12's artifact as written, from a config that still admitted GBPA (six quotes,
// eight canaries); its own config below says so. The current deploy config admits five (the binding fixture above).
test('B12 item 4: A12\'s anvil manifest, as written (fixture copied from the contracts branch at 6660bfaf), is accepted against its config', () => {
    const real = { USDC: '0x3600000000000000000000000000000000000000', EURC: '0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1', cirBTC: '0x171A4217b86A807A64eB94757Db6849fb4bDbAA0', XAUM: '0x178b01f61CBeA1D2a5581Fe1621Be607835EC349', WETH: '0x128cC466B61f542da60c70e3aA11c10e19B84EDB', ARGUS: '0xeCe5cA8bf9220718E5727754026757512212cb3c', GBPA: '0xbBe6aAB0Ed76e90AeA0d1cd978EC231c8AdCDF8b' };
    const cfg = { ...config(), quoteOrder: Object.keys(real), quotes: Object.fromEntries(Object.entries(real).map(([q, address]) => [q, { address, admitAtDeploy: q !== 'WETH' }])),
        baskets: [{ symbol: 'bUSDC-EURC', constituentAddresses: [real.USDC, real.EURC] }, { symbol: 'bUSDC-ARGUS', constituentAddresses: [real.USDC, real.ARGUS] }] };
    const b = deploymentBindings(cfg, predicted(), '100');
    const file = join(import.meta.dirname, 'fixtures', 'portal9-canary-manifest.anvil.json');
    const pop = manifestPopulation(b, cfg, JSON.parse(readFileSync(file, 'utf8')));
    assert.equal(pop.expectedLaunches, 8);
    assert.deepEqual(pop.canaries, ['USDC', 'EURC', 'cirBTC', 'XAUM', 'ARGUS', 'GBPA', 'bUSDC-EURC', 'bUSDC-ARGUS']);
    assert.deepEqual(pop.quotes, ['USDC', 'EURC', 'cirBTC', 'XAUM', 'ARGUS', 'GBPA'].map(q => real[q as keyof typeof real].toLowerCase()));
    assert.equal(pop.tokens![0], '0x703591fe3e70e8c84888bd916781137cb9d0ac11');
    assert.equal(pop.basketQuotes![[real.USDC, real.EURC].map(x => x.toLowerCase()).sort().join(':')], '0x8c15bb08a06983db413745cb215d80ff4e5ede31');
    assert.deepEqual([pop.skipped, pop.dropped], [[], []]);
    // Named like the tool names it, the rehearsal's `.anvil` manifest is found beside the `.anvil` predicted file.
    const dir = mkdtempSync(join(tmpdir(), 'gk15-a12-manifest-'));
    try {
        copyFileSync(file, join(dir, 'portal9-canary-manifest.anvil.json'));
        writeFileSync(join(dir, 'portal9-predicted-addresses.anvil.json'), '{}');
        assert.equal(canaryManifestPath(join(dir, 'portal9-predicted-addresses.anvil.json'), undefined, {}), join(dir, 'portal9-canary-manifest.anvil.json'));
    }
    finally {
        rmSync(dir, { recursive: true });
    }
});

// ---------------------------------------------------------------------------------------------------------------------
// Run B16b item 3 (B16 found-not-fixed #12): the rehearsal binding's counts and names are the deploy config's.
test('B16b item 3: the rehearsal binding names the deploy config\'s quotes at deploy (contracts 3dbde45b: USDC, EURC, cirBTC, XAUM, ARGUS; WETH and GBPA admitAtDeploy false), five plus two baskets, seven launches; scripts/rehearse-p9.ts says five, not six with GBPA', () => {
    const cfg = config(), b = deploymentBindings(cfg, predicted(), '100');
    assert.deepEqual(cfg.quoteOrder, ['USDC', 'EURC', 'cirBTC', 'XAUM', 'WETH', 'ARGUS', 'GBPA']);
    assert.deepEqual(cfg.quoteOrder.filter((q: string) => !cfg.quotes[q].admitAtDeploy), ['WETH', 'GBPA']);
    assert.deepEqual([b.quotes.length, b.baskets.length, b.expectedLaunches], [5, 2, 7]);
    assert.ok(!b.quotes.includes(GBPA) && !b.quotes.includes(WETH));
    assert.deepEqual(configPopulation(b, cfg).canaries, ['USDC', 'EURC', 'cirBTC', 'XAUM', 'ARGUS', 'bUSDC-EURC', 'bUSDC-ARGUS']);
    const script = readFileSync(join(import.meta.dirname, '..', 'scripts', 'rehearse-p9.ts'), 'utf8').replace(/\n\s*\/\/ ?/g, ' ');
    assert.match(script, /admits five quotes at deploy \(USDC, EURC, cirBTC, XAUM, ARGUS; WETH and GBPA have admitAtDeploy false/);
    assert.match(script, /two baskets: seven launches; nine once both are admitted/);
    assert.doesNotMatch(script, /six quotes are admitted at deploy|ARGUS, GBPA; WETH/);
});

// ---------------------------------------------------------------------------------------------------------------------
// Run B17 (contracts run A21's AF-369): since A21 (T1) a dropped canary's Safe tx nonce is NOT shifted: a Safe rejection
// consumes it (`rejections`), the claims batch is rebuilt at its same nonce (`superseded`), and 12.11a / 12.11b
// (`dexFactory`, `priceVenue`) follow the unpause. Keeper 0f5ee432 refused that manifest ("cirBTC's Safe tx nonce 5 -> 6
// breaks the plan from 3"), so 12.7 had to stop after any drop.
const planOf = (pop: ReturnType<typeof manifestPopulation>) => { const p = pop.safeNonces!; return [p.fund?.safeTxNonce, p.claims?.safeTxNonce, p.unpause?.safeTxNonce, p.dexFactory?.safeTxNonce, p.priceVenue?.safeTxNonce]; };
test('B17 (AF-369): a drop at each of the seven canary positions: the gap is its rejection, six expected, no later nonce moves', () => {
    const cfg = config(), b = deploymentBindings(cfg, predicted(), '100');
    ALL.forEach((name, i) => {
        const pop = manifestPopulation(b, cfg, manifest(cfg, ALL.filter(n => n !== name), { dropped: [name] }));
        assert.equal(pop.expectedLaunches, 6, name);
        assert.deepEqual(pop.canaries, ALL.filter(n => n !== name));
        assert.deepEqual(pop.dropped, [name]);
        assert.equal(pop.tokens!.length, 6);
        assert.deepEqual(pop.safeNonces!.canaries.map(c => c.safeTxNonce), [3, 4, 5, 6, 7, 8, 9].filter(x => x !== 3 + i), `${name}: every canary keeps its own nonce`);
        assert.deepEqual(pop.safeNonces!.rejections.map(r => [r.name, r.safeTxNonce]), [[name, 3 + i]]);
        assert.equal(pop.safeNonces!.nonceAfterCanaries, 10);
        assert.deepEqual(planOf(pop), [10, 11, 12, 13, 14], `${name}: fund, claims, unpause, 12.11a, 12.11b as built`);
        assert.equal(pop.safeNonces!.claimsFile, 'portal9-safe-bundle-canary-claims.rebuilt.json');
    });
});
test('B17 (AF-369): a skip plus a drop: the skipped canary was never planned, the dropped one is a rejection', () => {
    const cfg = config(), b = deploymentBindings(cfg, predicted(), '100');
    const pop = manifestPopulation(b, cfg, manifest(cfg, ['USDC', 'EURC', 'ARGUS', ...BASKETS], { skipped: ['XAUM'], dropped: ['cirBTC'] }));
    assert.equal(pop.expectedLaunches, 5);
    assert.deepEqual([pop.canaries, pop.skipped, pop.dropped], [['USDC', 'EURC', 'ARGUS', ...BASKETS], ['XAUM'], ['cirBTC']]);
    assert.deepEqual(pop.safeNonces!.canaries.map(c => c.safeTxNonce), [3, 4, 6, 7, 8]);
    assert.deepEqual(pop.safeNonces!.rejections.map(r => [r.name, r.safeTxNonce]), [['cirBTC', 5]]);
    assert.deepEqual(planOf(pop), [9, 10, 11, 12, 13]);
    // Two drops, the last canary among them: two gaps, two rejections.
    const two = manifestPopulation(b, cfg, manifest(cfg, ['USDC', 'cirBTC', 'XAUM', 'ARGUS', 'bUSDC-EURC'], { dropped: ['EURC', 'bUSDC-ARGUS'] }));
    assert.equal(two.expectedLaunches, 5);
    assert.deepEqual(two.safeNonces!.rejections.map(r => r.safeTxNonce), [4, 9]);
    assert.deepEqual(planOf(two), [10, 11, 12, 13, 14]);
});
test('B17 (AF-369): an unexplained gap, a pre-A21 shifted drop, and a dropped canary still expected are refused', () => {
    const cfg = config(), b = deploymentBindings(cfg, predicted(), '100');
    const refuse = (edit: (m: any) => void, re: RegExp, names: string[], opts = {}) => {
        const m = manifest(cfg, names, opts);
        edit(m);
        assert.throws(() => manifestPopulation(b, cfg, m), re);
    };
    // No drop at all, cirBTC onward one nonce late: nonce 5 is nobody's.
    refuse(m => { for (const c of m.canaries.slice(2)) { c.safeTxNonce++; c.nonceAfter++; } for (const k of ['fund', 'claims', 'unpause', 'dexFactory', 'priceVenue']) { m[k].safeTxNonce++; m[k].nonceAfter++; } },
        /cirBTC's Safe tx nonce 6 -> 7 breaks the plan from 3: nonce 5 is neither the next canary nor a dropped canary's rejection/, ALL);
    // EURC dropped at 4 with its rejection, and cirBTC moved to 6 besides: nonce 5 is unexplained.
    refuse(m => { m.canaries[1].safeTxNonce = 6; m.canaries[1].nonceAfter = 7; }, /cirBTC's Safe tx nonce 6 -> 7 breaks the plan from 3: nonce 5 is neither/, ALL.filter(n => n !== 'EURC'), { dropped: ['EURC'] });
    // The pre-A21 drop (every later nonce shifted down, no rejection): refused, it would re-run the signed fund batch.
    refuse(m => { m.rejections = []; for (const c of m.canaries.slice(1)) { c.safeTxNonce--; c.nonceAfter--; } }, /EURC was dropped at Safe tx nonce 4 but no rejection consumes that nonce/, ALL.filter(n => n !== 'EURC'), { dropped: ['EURC'] });
    // A dropped canary still expected (listed among the canaries too).
    refuse(m => { m.dropped.push({ ...m.canaries[1], reason: 'x', droppedSafeTxNonce: 4 }); }, /EURC is listed twice/, ALL);
    // The later steps read from the manifest: each must be the next nonce, 12.11a and 12.11b included.
    refuse(m => { m.claims.safeTxNonce = 10; m.claims.nonceAfter = 11; }, /claims \(claims\) is at Safe tx nonce 10 -> 11, the plan's next is 11 -> 12/, ALL.filter(n => n !== 'EURC'), { dropped: ['EURC'] });
    refuse(m => { m.dexFactory.safeTxNonce = 12; m.dexFactory.nonceAfter = 13; }, /dexFactory \(12\.11a\) is at Safe tx nonce 12 -> 13, the plan's next is 13 -> 14/, ALL.filter(n => n !== 'EURC'), { dropped: ['EURC'] });
    refuse(m => { delete m.priceVenue; }, /dexFactory \(12\.11a\) and priceVenue \(12\.11b\) come together/, ALL);
    refuse(m => { m.claims.file = m.superseded[0].file; }, /claims\.file portal9-safe-bundle-canary-claims\.json is listed as superseded/, ALL.filter(n => n !== 'EURC'), { dropped: ['EURC'] });
    refuse(m => { m.steps['12.7 keeper launches cranked'] = 7; }, /12\.7 keeper launches cranked"\] is 7, but the manifest lists 6 canaries/, ALL.filter(n => n !== 'EURC'), { dropped: ['EURC'] });
});
test('B17 (AF-369): a rejection without its dropped canary is refused', () => {
    const cfg = config(), b = deploymentBindings(cfg, predicted(), '100');
    const refuse = (edit: (m: any) => void, re: RegExp, names: string[], opts = {}) => {
        const m = manifest(cfg, names, opts);
        edit(m);
        assert.throws(() => manifestPopulation(b, cfg, m), re);
    };
    // A rejection for a canary that is still expected, and one for a name the manifest does not drop.
    refuse(m => { m.rejections.push({ name: 'EURC', safeTxNonce: 4, nonceAfter: 5, file: 'portal9-safe-tx-rejection-EURC.json' }); }, /the rejection at Safe tx nonce 4 names EURC, which is not a dropped canary/, ALL);
    refuse(m => { m.rejections[0].name = 'XAUM'; }, /names XAUM, which is not a dropped canary/, ALL.filter(n => n !== 'EURC'), { dropped: ['EURC'] });
    // The dropped canary's rejection at another nonce than the one it was dropped at.
    refuse(m => { m.rejections[0].safeTxNonce = 5; m.rejections[0].nonceAfter = 6; }, /the rejection of EURC is at Safe tx nonce 5, but EURC was dropped at 4/, ALL.filter(n => n !== 'EURC'), { dropped: ['EURC'] });
    // A rejection outside the canaries' block (at the fund's nonce), two for one canary, and malformed rows.
    refuse(m => { m.dropped[0].droppedSafeTxNonce = 10; m.rejections[0].safeTxNonce = 10; m.rejections[0].nonceAfter = 11; for (const c of m.canaries.slice(1)) { c.safeTxNonce--; c.nonceAfter--; } for (const k of ['fund', 'claims', 'unpause', 'dexFactory', 'priceVenue']) { m[k].safeTxNonce--; m[k].nonceAfter--; } },
        /the rejection of EURC at Safe tx nonce 10 is not in the canaries' block 3\.\.8/, ALL.filter(n => n !== 'EURC'), { dropped: ['EURC'] });
    refuse(m => { m.rejections.push({ ...m.rejections[0] }); }, /EURC has two rejections/, ALL.filter(n => n !== 'EURC'), { dropped: ['EURC'] });
    refuse(m => { m.rejections[0].nonceAfter = 6; }, /the rejection of EURC: Safe tx nonce 4 -> 6 is not one Safe transaction/, ALL.filter(n => n !== 'EURC'), { dropped: ['EURC'] });
    refuse(m => { m.rejections = {}; }, /rejections must be a list/, ALL);
});
test('B17 (AF-369): A21\'s drop case, EURC dropped at nonce 4: the rejection there, claims rebuilt at 11, unpause 12, 12.11a 13, 12.11b 14', () => {
    const cfg = config(), b = deploymentBindings(cfg, predicted(), '100');
    const m = manifest(cfg, ALL.filter(n => n !== 'EURC'), { dropped: ['EURC'], variant: '.anvil' });
    const pop = manifestPopulation(b, cfg, m);
    assert.equal(pop.expectedLaunches, 6);
    assert.equal(pop.expectedLaunches, m.counts.canaries, '12.7\'s count is counts.canaries after the drop');
    assert.deepEqual(pop.canaries, ['USDC', 'cirBTC', 'XAUM', 'ARGUS', 'bUSDC-EURC', 'bUSDC-ARGUS']);
    assert.deepEqual(pop.safeNonces!.canaries.map(c => [c.name, c.safeTxNonce]), [['USDC', 3], ['cirBTC', 5], ['XAUM', 6], ['ARGUS', 7], ['bUSDC-EURC', 8], ['bUSDC-ARGUS', 9]]);
    assert.deepEqual(pop.safeNonces!.rejections, [{ name: 'EURC', safeTxNonce: 4, file: 'portal9-safe-tx-rejection-EURC.anvil.json' }]);
    assert.deepEqual(planOf(pop), [10, 11, 12, 13, 14]);
    assert.equal(pop.safeNonces!.claimsFile, 'portal9-safe-bundle-canary-claims.rebuilt.anvil.json');
    assert.ok(!pop.quotes.includes(a(2)), 'EURC\'s launch is not waited for');
});
test('B17 (AF-369): the driver reads A21\'s post-drop manifest and expects its six (it no longer stops at "breaks the plan")', async () => {
    const anvil = await Anvil.start(), dir = mkdtempSync(join(tmpdir(), 'gk15-driver-drop-'));
    try {
        await anvil.rpc('anvil_setChainId', [5042]);
        await anvil.rpc('anvil_setCode', [a(10), '0x00']);
        await anvil.rpc('anvil_setCode', [a(12), '0x600060005260206000f3']);
        const cfg = config();
        const c = join(dir, 'portal9-deploy-config.anvil.json'), p = join(dir, 'portal9-predicted-addresses.anvil.json'), output = join(dir, 'report.json');
        writeFileSync(c, JSON.stringify(cfg));
        writeFileSync(p, JSON.stringify(predicted()));
        writeFileSync(join(dir, 'portal9-canary-manifest.anvil.json'), JSON.stringify(manifest(cfg, ALL.filter(n => n !== 'EURC'), { dropped: ['EURC'], variant: '.anvil' })));
        delete process.env[CANARY_MANIFEST_ENV];
        await assert.rejects(runRehearsal({ rpc: anvil.url, config: c, predicted: p, deploymentBlock: '0', database: join(dir, 'keeper.sqlite'), output, passes: 1 }), /6 actual local launches required \(the canary manifest's canaries: USDC, cirBTC, XAUM, ARGUS, bUSDC-EURC, bUSDC-ARGUS\)/);
        const report = JSON.parse(readFileSync(output, 'utf8'));
        assert.equal(report.expectedLaunches, 6);
        assert.deepEqual(report.droppedCanaries, ['EURC']);
        assert.deepEqual(report.safeNoncePlan.rejections, [{ name: 'EURC', safeTxNonce: 4, file: 'portal9-safe-tx-rejection-EURC.anvil.json' }]);
        assert.deepEqual([report.safeNoncePlan.claims, report.safeNoncePlan.dexFactory, report.safeNoncePlan.priceVenue], [{ safeTxNonce: 11, nonceAfter: 12 }, { safeTxNonce: 13, nonceAfter: 14 }, { safeTxNonce: 14, nonceAfter: 15 }]);
    }
    finally {
        anvil.stop();
        rmSync(dir, { recursive: true });
    }
});

// ---------------------------------------------------------------- run B18 item 5: the add-on

import { ADDON_PREDICTED_ENV, addonBindings, addonPredictedPath } from '../scripts/rehearse-p9.ts';

// Round 8: the add-on's addresses after its C1, C2 and C4 fixes (docs/portal9/addon/addon-predicted-addresses.anvil.json).
const ADDON_PREDICTED = { chainId: 5042, safe: '0xA9BF19e95cD5a03ab4E7D8aa0b7f4F7e357395c5', portal: '0xedB5e89801B764cC39ae75DF1F356d67Dc6A3574', contracts: {
    ArgusV6V4PriceRecorder: { address: '0x8Ed6313e29635B58aC91a4cd46574e80EdD6668c', runtimeCodeHash: '0xe104538d1ab5071864284ddde71a621879e9f44faa1fb05ff6b1bf25c9e837f1' },
    ArgusV6V4RecordedTwapReader: { address: '0xb8DDFA584f2c106F493309dc8C4099F3D6F4Dc2d', runtimeCodeHash: '0x2208c194f9de80e8057bc27935071c80d33d4927e9fe81569d496d7b8993ed5d' },
    ArgusV6SafePriceFeed: { address: '0xd3045Ec0102FEBC199F882E8edD845C65046e402', runtimeCodeHash: '0x584a9d2a55e6d2acbbcf23b8ff9ddf0f1065836a80d30867d715502ec172cbff' },
    ArgusV6SafePriceReader: { address: '0x9B9150671beF54476CB6c52E571bd8409806C2d4', runtimeCodeHash: '0x922ca3cf389ff90873cdd4da63d06d2b8a098024a2db318e6d6fc85c17616acc' } } };

test('B18 item 5: the add-on\'s predicted file is held to the line\'s rules: the chain, the actors, every address and code hash, and the same Safe and Portal as the line\'s file when given', () => {
    const b = addonBindings(ADDON_PREDICTED);
    assert.equal(b.contracts.ArgusV6V4PriceRecorder.address, '0x8ed6313e29635b58ac91a4cd46574e80edd6668c');
    assert.equal(b.safe, '0xa9bf19e95cd5a03ab4e7d8aa0b7f4f7e357395c5');
    const line = { safe: ADDON_PREDICTED.safe, portal: { address: ADDON_PREDICTED.portal } };
    assert.equal(addonBindings(ADDON_PREDICTED, line).portal, b.portal);
    assert.throws(() => addonBindings({ ...ADDON_PREDICTED, chainId: 1 }), /not chain 5042/);
    assert.throws(() => addonBindings({ ...ADDON_PREDICTED, safe: REHEARSAL_KEEPER }), /the Safe is the rehearsal keeper/);
    const without = { ...ADDON_PREDICTED.contracts, ArgusV6SafePriceFeed: { address: ADDON_PREDICTED.contracts.ArgusV6SafePriceFeed.address } };
    assert.throws(() => addonBindings({ ...ADDON_PREDICTED, contracts: without }), /ArgusV6SafePriceFeed has no runtimeCodeHash/);
    const twice = { ...ADDON_PREDICTED.contracts, ArgusV6SafePriceFeed: ADDON_PREDICTED.contracts.ArgusV6SafePriceReader };
    assert.throws(() => addonBindings({ ...ADDON_PREDICTED, contracts: twice }), /named twice/);
    assert.throws(() => addonBindings(ADDON_PREDICTED, { ...line, safe: '0x00000000000000000000000000000000000000aa' }), /is not the line's/);
    assert.throws(() => addonBindings(ADDON_PREDICTED, { ...line, portal: { address: '0x00000000000000000000000000000000000000aa' } }), /is not the line's/);
});

test('B18 item 5: the path: an argument, else PORTAL9_ADDON_PREDICTED, else a refusal; a named file that is missing refuses', () => {
    const dir = mkdtempSync(join(tmpdir(), 'b18-')), file = join(dir, 'addon-predicted-addresses.anvil.json');
    try {
        writeFileSync(file, JSON.stringify(ADDON_PREDICTED));
        assert.equal(addonPredictedPath(file, {}), file);
        assert.equal(addonPredictedPath(undefined, { [ADDON_PREDICTED_ENV]: file }), file);
        assert.throws(() => addonPredictedPath(undefined, {}), /predicted file is required/);
        assert.throws(() => addonPredictedPath(join(dir, 'gone.json'), {}), /predicted file is missing/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});
