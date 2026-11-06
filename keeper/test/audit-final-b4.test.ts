/** P9 audit final, run B4 (AF-86: fixes from the independent review of portal9/audit-final-1-keeper at 6941a652). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/core/store/index.ts';
import { nullLogger } from '../src/core/log/index.ts';
import { raiseAlert, resolveAlert } from '../src/core/alerts/index.ts';
import { recordP8Pass, p8CutoverReadiness, P8_PASS_STALE_MS } from '../src/modules/p8/operations.ts';
import { SendControl, HOLDER_P9_GATE_ALERT } from '../src/core/supervisor/send-control.ts';
import { checkHolderP9Gate, dividendPushedByHolder, holderGate } from '../src/modules/holders/control.ts';
import { PORTALS } from '../src/modules/p6p7/discover.ts';
import { allowedRpcUrls } from '../scripts/rpc-env.ts';
import { probeArgs } from '../scripts/probe.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const dir = (tag: string) => mkdtempSync(join(tmpdir(), `keeper-b4-${tag}-`));
const KEYED = 'http://127.0.0.1:1/SECRETKEY1234567';

// ---------------------------------------------------------------- AF-86 item 1 (AF-26b): gk4-fork and anvil's argv

test('AF-86 (AF-26b): a failed anvil spawn ends in "anvil did not start" and prints no URL', () => {
    const empty = dir('no-anvil');
    try {
        // No anvil on PATH: the spawn fails. Unhandled, Node printed the error's spawnargs, the fork URL included.
        const code = `import { Anvil } from './test/fakes/anvil.ts'; await Anvil.start(['--fork-url', ${JSON.stringify(KEYED)}]);`;
        const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: root, encoding: 'utf8', timeout: 60_000,
            env: { PATH: empty, NODE_NO_WARNINGS: '1' } });
        assert.notEqual(r.status, 0);
        assert.match(r.stderr, /anvil did not start/);
        assert.ok(!(r.stdout + r.stderr).includes('SECRETKEY'), 'no URL or key printed');
        assert.ok(!(r.stdout + r.stderr).includes('spawnargs'), 'the spawn error is handled');
    } finally { rmSync(empty, { recursive: true, force: true }); }
});

test('AF-86 (AF-26b): gk4-fork gives anvil one bare official endpoint and refuses when there is none', () => {
    const source = readFileSync(join(root, 'scripts', 'gk4-fork.ts'), 'utf8');
    assert.match(source, /forkUrls\.filter\(isBareOfficialRpcUrl\)\[0\]/);
    assert.match(source, /'--fork-url', forkUrl,/);
    assert.ok(!/flatMap\(u => \['--fork-url'/.test(source), 'no longer one --fork-url per endpoint');
    const empty = dir('fork-no-anvil');
    try {
        const run = (urls: string, path: string) => spawnSync(process.execPath, [join(root, 'scripts', 'gk4-fork.ts')], { cwd: root, encoding: 'utf8', timeout: 60_000,
            env: { PATH: path, NODE_NO_WARNINGS: '1', KEEPER_RPC_URLS: urls } });
        // The review's reproduction: a keyed loopback URL alone is refused before anvil is spawned, and never printed.
        const keyed = run(KEYED, process.env.PATH ?? '');
        assert.equal(keyed.status, 1);
        assert.match(keyed.stderr, /refused \(AF-86\): KEEPER_RPC_URLS has no bare official Arc endpoint/);
        assert.ok(!(keyed.stdout + keyed.stderr).includes('SECRETKEY'));
        // A keyed URL beside an official one: anvil gets the official one; a failed spawn still prints no key.
        const mixed = run(`${KEYED},https://rpc.mainnet.arc.io`, empty);
        assert.notEqual(mixed.status, 0);
        assert.match(mixed.stderr, /anvil did not start/);
        assert.ok(!(mixed.stdout + mixed.stderr).includes('SECRETKEY'));
    } finally { rmSync(empty, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- AF-86 item 2 (AF-25): the cutover preflight

test('AF-86 (AF-25): a stalled tick restarts the pass, a stale plan or a crank wallet that cannot send blocks "stoppable"', () => {
    const store = Store.open(':memory:'), t = 5_000_000, CRANK = '0x' + 'C'.repeat(40), HOLDER = '0x' + 'd'.repeat(40);
    // Run B13 item 1: the record is set-based; a planning tick names its launch (alternating the two known ones).
    const A = '0x' + 'a'.repeat(40), B = '0x' + 'b'.repeat(40), known = [A, B];
    let planIndex = 0;
    const live = (at: number, extra: Partial<Parameters<typeof recordP8Pass>[1]> = {}) =>
        recordP8Pass(store, { live: true, known, planned: planIndex++ % 2 === 0 ? A : B, crankWallets: [CRANK], ...extra }, at);
    try {
        live(t); live(t + 1);
        assert.equal(p8CutoverReadiness(store, t + 1).oldKeeperStoppable, true);
        // No idle lane: the streak restarts (it used to neither count nor reset).
        live(t + 2, { planned: false, stall: 'no-idle-lane' });
        let r = p8CutoverReadiness(store, t + 2);
        assert.equal(r.oldKeeperStoppable, false);
        assert.match(r.reasons.join(' '), /0 of 2 .*no idle crank lane/);
        live(t + 3); live(t + 4);
        assert.equal(p8CutoverReadiness(store, t + 4).oldKeeperStoppable, true);
        // An underfunded refusal: planned, but nothing could go out; restarts too.
        live(t + 5, { stall: 'underfunded' });
        r = p8CutoverReadiness(store, t + 5);
        assert.match(r.reasons.join(' '), /0 of 2 .*refused as underfunded/);
        assert.equal(r.p8!.lastPlannedAt, t + 4, 'a stalled tick is not a plan');
        live(t + 6); live(t + 7);
        assert.equal(p8CutoverReadiness(store, t + 7).oldKeeperStoppable, true);
        // Fresh ticks but no plan for longer than P8_PASS_STALE_MS (every tick since found no idle lane, say).
        const late = t + 7 + P8_PASS_STALE_MS + 1;
        recordP8Pass(store, { live: true, known, planned: false, crankWallets: [CRANK] }, late);
        r = p8CutoverReadiness(store, late);
        assert.equal(r.oldKeeperStoppable, false);
        assert.match(r.reasons.join(' '), /last Portal 8 launch was planned 120 s ago: no P8 transaction can go out/);
        live(late + 1); live(late + 2);
        assert.equal(p8CutoverReadiness(store, late + 2).oldKeeperStoppable, true);
        // A crank wallet that cannot send: each of the three alerts blocks; a holder wallet's does not.
        for (const key of [`wallet-low:${CRANK}`, `wallet-underfunded:${CRANK}`, `module-gated:5042:${CRANK.toLowerCase()}:4`]) {
            raiseAlert(store, nullLogger, key, 'warn', { module: 'p6p7' }, late + 2);
            r = p8CutoverReadiness(store, late + 2);
            assert.equal(r.oldKeeperStoppable, false, key);
            assert.deepEqual(r.crankWalletAlerts, [key]);
            assert.match(r.reasons.join(' '), /a crank wallet cannot send/);
            resolveAlert(store, key, late + 2);
        }
        raiseAlert(store, nullLogger, `wallet-low:${HOLDER}`, 'warn', {}, late + 2);
        assert.equal(p8CutoverReadiness(store, late + 2).oldKeeperStoppable, true);
    } finally { store.close(); }
});

test('AF-86 (AF-25): the crank records a stall on no idle lane and on an underfunded refusal', () => {
    const source = readFileSync(join(root, 'src', 'processes', 'crank.ts'), 'utf8');
    // Run B5: unless every crank lane is busy settling our own P8 send (test/audit-final-b5.test.ts).
    assert.match(source, /settling \? \{ settling \} : \{ stall: "no-idle-lane" as const \}/);
    // Run B16 item 5(a): the stall comes from the tick's sends (underfunded, or every send refused or dropped).
    assert.match(source, /const stall = p8SendStall\(plan\.actions\.length, results, threw, plan\.errors\.length\);/);
    assert.match(source, /const crankWallets = ops\.wallets\.filter\(w => w\.role === "crank"\)/);
});

// ---------------------------------------------------------------- AF-86 item 4 (AF-22): a reload keeps P9 cranking

test('AF-86 (AF-22): on a reload the conflict keeps the crank\'s P9 gate open, stops dividend pushes, and alerts critical on every pass', () => {
    const d = dir('ctl'), file = join(d, 'send.json'), modules = join(d, 'modules'), store = Store.open(':memory:');
    try {
        mkdirSync(modules);
        writeFileSync(join(modules, 'p9.yaml'), 'mode: CRANK\nsend: true\nparams: {}\n');
        const control = new SendControl(file, { KEEPER_DB_PATH: join(d, 'state.sqlite'), KEEPER_RPC_URLS: 'https://rpc.mainnet.arc.io', KEEPER_SEND: '1', KEEPER_MODULES_DIR: modules }, true);
        writeFileSync(file, JSON.stringify({ send: true, modules: { p9: true, holders: true } }));
        assert.equal(checkHolderP9Gate(store, nullLogger, control, 'startup'), null, 'a valid start');
        // send.json reloaded with holders off.
        writeFileSync(file, JSON.stringify({ send: true, modules: { p9: true, holders: false } }));
        assert.equal(control.allowed('p9'), true, 'P9 keeps cranking (the gate used to close)');
        assert.equal(control.closedReason('p9'), null);
        assert.equal(holderGate(control, true, 'p9'), false, 'the holder lane cannot push P9 dividends');
        assert.equal(dividendPushedByHolder(true, 'claimDividendsFor'), true, 'and the crank still yields them: dividend pushes stay stopped');
        for (let pass = 1; pass <= 3; pass++) {
            assert.ok(checkHolderP9Gate(store, nullLogger, control, 'reload'));
            const row = store.db.get<{ severity: string; state: string; count: number; payload: string }>('SELECT severity,state,count,payload FROM alerts WHERE key=?', HOLDER_P9_GATE_ALERT)!;
            assert.deepEqual([row.severity, row.state, row.count], ['critical', 'firing', pass], `raised on alert pass ${pass}`);
            assert.match(JSON.parse(row.payload).note, /P9 dividend pushes are stopped .*P9 cranking continues/);
        }
        writeFileSync(file, JSON.stringify({ send: true, modules: { p9: true, holders: true } }));
        assert.equal(checkHolderP9Gate(store, nullLogger, control, 'reload'), null);
        assert.equal(store.db.get<{ state: string }>('SELECT state FROM alerts WHERE key=?', HOLDER_P9_GATE_ALERT)!.state, 'resolved');
    } finally { store.close(); rmSync(d, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- AF-86 item 5 (AF-24): holder and ledger need the webhook

test('AF-86 (AF-24): the holder and the ledger refuse to start without a valid webhook, the crank\'s rule', () => {
    const d = dir('hl'), modules = join(d, 'modules'), ops = join(d, 'operations.json'), BOT = 'https://127.0.0.1:9/bot123:SECRET/sendMessage';
    try {
        mkdirSync(modules);
        writeFileSync(join(d, 'api-token'), 'a'.repeat(32));
        writeFileSync(join(d, 'send.json'), JSON.stringify({ send: false, modules: { p6p7: false, p9: false, ops: false } }));
        writeFileSync(join(d, 'holders.json'), JSON.stringify({ p6p7FromBlock: { [PORTALS[0]!]: 1 }, p9: false, intervalMs: 1000, scanSpan: 100 }));
        writeFileSync(join(d, 'ledger.json'), JSON.stringify({ output: join(d, 'ledger.js'), confirmations: 1, pageSpan: 10, intervalMs: 1000, legacy: false, v3: false }));
        writeFileSync(join(modules, 'p6p7.yaml'), 'mode: MONITOR\nsend: false\nparams: {}\n');
        const base = { apiTokenFile: join(d, 'api-token'), port: 8787, wallets: [], sendControlFile: join(d, 'send.json'), holderFile: join(d, 'holders.json'), ledgerFile: join(d, 'ledger.json') };
        // Loopback port 9 refuses: were any RPC request made, it would fail at once and nothing would leave the machine.
        const env = { PATH: process.env.PATH, NODE_NO_WARNINGS: '1', KEEPER_CHAIN_ID: '5042', KEEPER_DB_PATH: join(d, 'state.sqlite'), KEEPER_SEND: '0',
            KEEPER_RPC_URLS: 'http://127.0.0.1:9', KEEPER_MODULES_DIR: modules, KEEPER_OPERATIONS_FILE: ops };
        const run = (proc: string, e: NodeJS.ProcessEnv = env) => spawnSync(process.execPath, [join(root, 'src/processes', proc)], { env: e, encoding: 'utf8', timeout: 30_000 });
        for (const proc of ['holder.ts', 'ledger.ts']) {
            writeFileSync(ops, JSON.stringify(base));
            const missing = run(proc);
            assert.notEqual(missing.status, 0, proc);
            assert.match(missing.stderr, /every keeper mode requires an alert channel \(AF-24\)/, proc);
            // An invalid webhook is refused too (H-1), naming the field and never the token.
            writeFileSync(join(d, 'webhook.json'), JSON.stringify({ kind: 'telegram', url: BOT }));
            writeFileSync(ops, JSON.stringify({ ...base, webhookFile: join(d, 'webhook.json') }));
            const invalid = run(proc);
            assert.notEqual(invalid.status, 0, proc);
            assert.match(invalid.stderr, /telegram requires chatId/, proc);
            assert.ok(!(invalid.stderr + invalid.stdout).includes('SECRET'), `${proc}: the bot token is never printed`);
        }
        // The ledger with its policy on argv and no operations file at all is refused the same way.
        const { KEEPER_OPERATIONS_FILE: _ops, ...noOps } = env;
        const bare = spawnSync(process.execPath, [join(root, 'src/processes/ledger.ts'), join(d, 'ledger.json')], { env: noOps, encoding: 'utf8', timeout: 30_000 });
        assert.notEqual(bare.status, 0);
        assert.match(bare.stderr, /every keeper mode requires an alert channel \(AF-24\): set KEEPER_OPERATIONS_FILE/);
        // Both still start-check in that order: with a valid webhook neither stops on the alert channel.
        writeFileSync(join(d, 'webhook.json'), JSON.stringify({ kind: 'telegram', url: BOT, chatId: '-100123' }));
        writeFileSync(ops, JSON.stringify({ ...base, webhookFile: join(d, 'webhook.json'), rpc: { paidNodeHosts: [] } }));
        const holder = spawnSync(process.execPath, [join(root, 'src/processes/holder.ts')], { env: { ...env, KEEPER_RPC_URLS: 'https://5042.rpc.thirdweb.com' }, encoding: 'utf8', timeout: 30_000 });
        assert.match(holder.stderr, /config-invalid:rpcHosts|not an official Arc host/, 'past the webhook check, refused on the host allowlist');
        assert.ok(!/alert channel/.test(holder.stderr));
    } finally { rmSync(d, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- AF-86 item 6 (AF-29): a startup refusal is delivered

test('AF-86 (AF-29): a refused twapGuard band raises config-invalid:p9MonitorFile and the crank delivers it before exiting', () => {
    const a = (n: number) => '0x' + n.toString(16).padStart(40, '0');
    const d = dir('band'), modules = join(d, 'modules'), ops = join(d, 'operations.json'), monitor = join(d, 'p9-monitor.json');
    try {
        mkdirSync(modules);
        writeFileSync(join(d, 'api-token'), 'a'.repeat(32));
        writeFileSync(join(d, 'send.json'), JSON.stringify({ send: false, modules: { p6p7: false, p9: false, ops: false } }));
        // Loopback port 9 refuses: the delivery attempt fails at once and nothing leaves the machine.
        writeFileSync(join(d, 'webhook.json'), JSON.stringify({ kind: 'telegram', url: 'https://127.0.0.1:9/bot123:SECRET/sendMessage', chatId: '-100123' }));
        // Synthetic addresses only. A venue is watched with no band: refused (AF-29: the band has no default).
        writeFileSync(monitor, JSON.stringify({ identityClaims: a(20), deploymentBlock: '10', identityLargeRaw: { [a(5)]: '100' }, routerPendingRaw: { [a(5)]: '50' },
            maxTxAgeMs: 1000, maxPassAgeMs: 2000, identityPollMs: 10000, identityHeadLookbackBlocks: '10', readers: { [a(60)]: { mode: 'v3' } }, priceFactories: [],
            twapGuard: { venues: { [a(5)]: { kind: 'v3', pool: a(70) } } } }));
        writeFileSync(join(modules, 'p9.yaml'), `mode: MONITOR\nsend: false\nparams:\n${['portal', 'executor', 'router', 'creatorRegistry', 'desk', 'lineControl', 'quoteRegistry']
            .map((k, i) => `  ${k}: "${a(0x100 + i)}"\n`).join('')}  deploymentBlock: "10"\n  floorRaw:\n    "${a(5)}": "1"\n`);
        writeFileSync(ops, JSON.stringify({ apiTokenFile: join(d, 'api-token'), port: 8787, wallets: [{ address: a(0x300), role: 'crank', gasFloorWei: '0' }],
            sendControlFile: join(d, 'send.json'), webhookFile: join(d, 'webhook.json'), p9MonitorFile: monitor }));
        const env = { PATH: process.env.PATH, NODE_NO_WARNINGS: '1', KEEPER_CHAIN_ID: '5042', KEEPER_DB_PATH: join(d, 'state.sqlite'), KEEPER_SEND: '0',
            KEEPER_RPC_URLS: 'http://127.0.0.1:9', KEEPER_MODULES_DIR: modules, KEEPER_OPERATIONS_FILE: ops };
        const r = spawnSync(process.execPath, [join(root, 'src/processes/crank.ts')], { env, encoding: 'utf8', timeout: 30_000 });
        assert.notEqual(r.status, 0);
        assert.ok(!(r.stdout + r.stderr).includes('SECRET'), 'the bot token is never printed');
        const store = Store.open(join(d, 'state.sqlite'));
        try {
            const alert = store.db.get<{ severity: string; state: string }>("SELECT severity,state FROM alerts WHERE key='config-invalid:p9MonitorFile'");
            assert.equal(alert?.state, 'firing', r.stderr);
            // The delivery was attempted before the exit (it used to run only from the alerts job, never reached).
            const delivery = store.db.get<{ value: string }>("SELECT value FROM keeper_runtime WHERE key='alerts:delivery'");
            assert.ok(delivery, 'a startup delivery was attempted');
            assert.match(JSON.parse(delivery!.value).lastError, /alert delivery failed: network or timeout/);
        } finally { store.close(); }
    } finally { rmSync(d, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- AF-86 item 7 (AF-26b): verify-census

test('AF-86 (AF-26b): verify-census takes its endpoint from KEEPER_RPC_URLS on the allowlist, records endpointLabel, never the URL', { timeout: 120_000 }, async () => {
    const script = join(root, 'scripts', 'verify-census.ts'), fixture = join(root, 'test', 'fixtures', 'census-2026-10-06.json.gz');
    const run = (env: NodeJS.ProcessEnv, cwd = root, args: string[] = []) => new Promise<{ code: number | null; out: string }>(resolve => {
        const child = spawn(process.execPath, [script, ...args], { cwd, env: { PATH: process.env.PATH, NODE_NO_WARNINGS: '1', ...env } });
        let out = '';
        child.stdout.on('data', c => { out += c; }); child.stderr.on('data', c => { out += c; });
        child.on('close', code => resolve({ code, out }));
    });
    // Refused before any request: an off-list host, a URL on argv, the retired VERIFY_RPC, nothing set.
    let r = await run({ KEEPER_RPC_URLS: 'https://5042.rpc.thirdweb.com/SECRETTOKEN0123456789' });
    assert.notEqual(r.code, 0);
    assert.match(r.out, /refused \(AF-26b\): KEEPER_RPC_URLS endpoint\[0\]: host 5042\.rpc\.thirdweb\.com/);
    assert.ok(!r.out.includes('SECRETTOKEN'));
    r = await run({ KEEPER_RPC_URLS: 'https://rpc.mainnet.arc.io' }, root, ['https://rpc.mainnet.arc.io']);
    assert.match(r.out, /a URL on the command line is refused/);
    r = await run({ VERIFY_RPC: 'https://5042.rpc.thirdweb.com', KEEPER_RPC_URLS: 'https://rpc.mainnet.arc.io' });
    assert.match(r.out, /VERIFY_RPC is retired/);
    r = await run({});
    assert.match(r.out, /KEEPER_RPC_URLS is required/);
    // A full run against a loopback replay of the pinned transcript, its URL keyed like a paid node's: the report and
    // the evidence name endpoint[0] and the host, and nothing printed or written holds the key.
    const f = JSON.parse(gunzipSync(readFileSync(fixture)).toString()) as { header: unknown; transcript: { method: string; params: unknown[]; result: unknown }[] };
    const replay = new Map(f.transcript.filter(t => t.method === 'eth_call').map(t => [JSON.stringify(t.params), t.result]));
    const server = createServer((req, res) => {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            const q = JSON.parse(body) as { id: number; method: string; params: unknown[] };
            const result = q.method === 'eth_chainId' ? '0x13b2' : q.method === 'eth_getBlockByNumber' ? f.header : replay.get(JSON.stringify(q.params));
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify(result === undefined ? { jsonrpc: '2.0', id: q.id, error: { code: -32000, message: 'not recorded' } } : { jsonrpc: '2.0', id: q.id, result }));
        });
    });
    await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok));
    const d = dir('verify');
    try {
        mkdirSync(join(d, 'docs')); mkdirSync(join(d, 'test', 'fixtures'), { recursive: true });
        const port = (server.address() as AddressInfo).port;
        r = await run({ KEEPER_RPC_URLS: `http://127.0.0.1:${port}/SECRETKEY1234567/` }, d, [fixture]);
        assert.equal(r.code, 0, r.out);
        const report = JSON.parse(readFileSync(join(d, 'docs', 'census-independent-2026-10-06.json'), 'utf8'));
        assert.equal(report.endpoint, `endpoint[0] 127.0.0.1:${port}`);
        assert.equal(report.url, undefined);
        assert.equal(report.withinOneDollar, true);
        const evidence = gunzipSync(readFileSync(join(d, 'test', 'fixtures', 'census-independent-2026-10-06.json.gz'))).toString();
        for (const text of [r.out, JSON.stringify(report), evidence]) assert.ok(!text.includes('SECRETKEY'), 'the key is never printed or written');
    } finally { server.close(); rmSync(d, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- AF-86 item 8: https, http only for loopback

test('AF-86: allowedRpcUrls requires https, allowing plain http only to a loopback IP literal', () => {
    assert.deepEqual(allowedRpcUrls({ KEEPER_RPC_URLS: 'https://rpc.mainnet.arc.io,http://127.0.0.1:8545,http://[::1]:8545' }),
        ['https://rpc.mainnet.arc.io', 'http://127.0.0.1:8545', 'http://[::1]:8545']);
    assert.throws(() => allowedRpcUrls({ KEEPER_RPC_URLS: 'https://rpc.mainnet.arc.io,http://rpc.mainnet.arc.io' }),
        /refused \(AF-26b\): KEEPER_RPC_URLS endpoint\[1\]: host rpc\.mainnet\.arc\.io must use https/);
    assert.throws(() => allowedRpcUrls({ KEEPER_RPC_URLS: 'ws://127.0.0.1:8545' }), /endpoint\[0\]: host 127\.0\.0\.1 must use https/);
    const d = dir('http-paid');
    try {
        writeFileSync(join(d, 'operations.json'), JSON.stringify({ apiTokenFile: join(d, 'api-token'), port: 8787, wallets: [], rpc: { paidNodeHosts: ['paid-node.example.com'] } }));
        const env = { KEEPER_OPERATIONS_FILE: join(d, 'operations.json') };
        assert.throws(() => allowedRpcUrls({ ...env, KEEPER_RPC_URLS: 'http://paid-node.example.com/v1/SECRETTOKEN0123456789' }), (e: Error) =>
            /host paid-node\.example\.com must use https/.test(e.message) && !e.message.includes('SECRETTOKEN'));
        assert.deepEqual(allowedRpcUrls({ ...env, KEEPER_RPC_URLS: 'https://paid-node.example.com/v1/SECRETTOKEN0123456789' }), ['https://paid-node.example.com/v1/SECRETTOKEN0123456789']);
    } finally { rmSync(d, { recursive: true, force: true }); }
    // The scripts that share it (probe.ts here) refuse the same way.
    assert.throws(() => probeArgs([], { KEEPER_RPC_URLS: 'http://rpc.mainnet.arc.io' }), /must use https/);
});
