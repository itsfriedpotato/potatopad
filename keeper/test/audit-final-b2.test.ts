/** P9 audit final, run B2 (M's rulings of 2026-10-17): AF-26b (keeper endpoint gaps) and AF-24b (pre-deploy handoff). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/core/store/index.ts';
import { nullLogger, scrub } from '../src/core/log/index.ts';
import { OFFICIAL_ARC_RPC_HOSTS, isLoopbackHost, rpcHostProblems } from '../src/core/config/index.ts';
import { checkRpcHosts, operationsConfig } from '../src/core/supervisor/config.ts';
import { checkHandoff } from '../scripts/handoff-check.ts';
import { endpointLabel, scriptRpcUrls } from '../scripts/rpc-env.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
// Loopback port 9 refuses: a startup delivery attempt fails at once and nothing leaves the machine.
const BOT = 'https://127.0.0.1:9/bot123:SECRET/sendMessage';
const PAID = 'https://paid-node.example.com/v1/SECRETTOKEN0123456789';
const dir = (tag: string) => mkdtempSync(join(tmpdir(), `keeper-b2-${tag}-`));
const firing = (store: Store, key: string) => store.db.get<{ severity: string; payload: string }>("SELECT severity,payload FROM alerts WHERE key=? AND state='firing'", key);

// ---------------------------------------------------------------- AF-26b (b)

test('AF-26b (b): an endpoint must be on an official Arc host, a pinned paid-node host or a loopback IP literal', () => {
    assert.deepEqual([...OFFICIAL_ARC_RPC_HOSTS], ['rpc.mainnet.arc.io']); // AF-114 (R3): drpc retired
    assert.deepEqual(rpcHostProblems(['https://rpc.mainnet.arc.io', 'https://RPC.MAINNET.arc.io:443/', 'http://127.0.0.1:8545', 'http://[::1]:8545']), []);
    // The round-1 endpoints and a name for loopback are refused (R2-T-4: an IP literal only).
    for (const url of ['https://5042.rpc.thirdweb.com', 'https://arc.drpc.org', 'https://rpc.drpc.mainnet.arc.io', 'https://rpc.arc-scan.org', 'http://localhost:8545', 'https://rpc.mainnet.arc.io.evil.example', 'https://127.0.0.1.evil.example'])
        assert.equal(rpcHostProblems([url]).length, 1, url);
    // The paid node passes only when its host is pinned; the problem names the host and index, never the path or key.
    const [problem] = rpcHostProblems(['https://rpc.mainnet.arc.io', PAID]);
    assert.match(problem!, /^KEEPER_RPC_URLS endpoint\[1\]: host paid-node\.example\.com is not an official Arc host/);
    assert.ok(!problem!.includes('SECRETTOKEN') && !problem!.includes('/v1'));
    assert.deepEqual(rpcHostProblems([PAID], ['Paid-Node.example.com']), []);
    // Node's URL parser canonicalises short and octal IPv4 forms, so they are the loopback they reach.
    assert.deepEqual(rpcHostProblems(['http://127.1:8545', 'http://0177.0.0.1:8545']), []);
    assert.equal(isLoopbackHost('127.9.9.9'), true);
    assert.equal(isLoopbackHost('localhost'), false);
});

test('AF-26b (b): operations.json rpc.paidNodeHosts is optional (empty by default) and holds host names only', () => {
    const d = dir('ops');
    try {
        const file = join(d, 'operations.json'), base = { apiTokenFile: join(d, 'api-token'), port: 8787, wallets: [] };
        const parse = (extra: object) => { writeFileSync(file, JSON.stringify({ ...base, ...extra })); return operationsConfig(file); };
        assert.equal(parse({}).rpc, undefined);
        assert.deepEqual(parse({ rpc: { paidNodeHosts: [] } }).rpc, { paidNodeHosts: [] });
        assert.deepEqual(parse({ rpc: { paidNodeHosts: ['paid-node.example.com'] } }).rpc, { paidNodeHosts: ['paid-node.example.com'] });
        for (const bad of [['https://paid-node.example.com'], ['paid-node.example.com:443'], ['paid-node.example.com/v1/KEY'], ['127.0.0.1'], [''], [1]])
            assert.throws(() => parse({ rpc: { paidNodeHosts: bad } }), /rpc\.paidNodeHosts must be a list of host names/, JSON.stringify(bad));
        assert.throws(() => parse({ rpc: { paidNodeHosts: [], endpoints: [] } }), /rpc\.paidNodeHosts/);
        assert.throws(() => parse({ rpc: {} }), /rpc\.paidNodeHosts/);
    } finally { rmSync(d, { recursive: true, force: true }); }
});

test('AF-26b (b): checkRpcHosts raises the critical config-invalid:rpcHosts (hosts only) and throws; a passing config resolves it', () => {
    const store = Store.open(':memory:');
    try {
        assert.throws(() => checkRpcHosts(store, nullLogger, ['https://rpc.mainnet.arc.io', PAID], {}), (e: Error) => e.name === 'OperatorConfigError' && /refused \(AF-26b\)/.test(e.message));
        const alert = firing(store, 'config-invalid:rpcHosts');
        assert.equal(alert?.severity, 'critical');
        assert.match(alert!.payload, /paid-node\.example\.com/);
        assert.ok(!alert!.payload.includes('SECRETTOKEN'), 'the payload names the host, never the key');
        checkRpcHosts(store, nullLogger, ['https://rpc.mainnet.arc.io', PAID], { rpc: { paidNodeHosts: ['paid-node.example.com'] } });
        assert.equal(firing(store, 'config-invalid:rpcHosts'), undefined);
    } finally { store.close(); }
});

/** A SEND=0 host whose only fault is the endpoint list: the crank reaches the host check, then refuses before any request. */
function host(urls: string) {
    const d = dir('host'), modules = join(d, 'modules'), ops = join(d, 'operations.json');
    mkdirSync(modules);
    writeFileSync(join(d, 'api-token'), 'a'.repeat(32));
    writeFileSync(join(d, 'send.json'), JSON.stringify({ send: false, modules: { p6p7: false, p9: false, ops: false } }));
    writeFileSync(join(d, 'webhook.json'), JSON.stringify({ kind: 'telegram', url: BOT, chatId: '-100123' }));
    writeFileSync(join(modules, 'p6p7.yaml'), 'mode: MONITOR\nsend: false\nparams: {}\n');
    writeFileSync(ops, JSON.stringify({ apiTokenFile: join(d, 'api-token'), port: 8787, wallets: [], sendControlFile: join(d, 'send.json'), webhookFile: join(d, 'webhook.json') }));
    const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, KEEPER_CHAIN_ID: '5042', KEEPER_DB_PATH: join(d, 'state.sqlite'), KEEPER_SEND: '0',
        KEEPER_RPC_URLS: urls, KEEPER_MODULES_DIR: modules, KEEPER_OPERATIONS_FILE: ops };
    return { d, env, run: () => spawnSync(process.execPath, [join(root, 'src/processes/crank.ts')], { env, encoding: 'utf8', timeout: 30_000 }) };
}

test('AF-26b (b): the crank refuses to start on an endpoint off the allowlist, with the critical alert stored and no key printed', () => {
    const h = host(`https://rpc.mainnet.arc.io,https://5042.rpc.thirdweb.com/SECRETTOKEN0123456789`);
    try {
        const r = h.run();
        assert.notEqual(r.status, 0);
        assert.match(r.stderr, /refused \(AF-26b\): KEEPER_RPC_URLS endpoint\[1\]: host 5042\.rpc\.thirdweb\.com/);
        assert.ok(!(r.stderr + r.stdout).includes('SECRETTOKEN') && !(r.stderr + r.stdout).includes('SECRET/'), 'no key or bot token printed');
        const store = Store.open(h.env.KEEPER_DB_PATH!);
        assert.equal(firing(store, 'config-invalid:rpcHosts')?.severity, 'critical');
        store.close();
    } finally { rmSync(h.d, { recursive: true, force: true }); }
});

test('AF-26b (b): handoff-check refuses an endpoint off the allowlist and accepts the paid node once its host is pinned', () => {
    const h = host(`https://rpc.mainnet.arc.io,${PAID}`);
    try {
        let message = '';
        assert.throws(() => checkHandoff(h.env), (e: Error) => { message = e.message; return e.name === 'OperatorConfigError'; });
        assert.match(message, /^RPC endpoints refused \(AF-26b\): KEEPER_RPC_URLS endpoint\[1\]: host paid-node\.example\.com/);
        assert.ok(!message.includes('SECRETTOKEN'));
        const ops = JSON.parse(readFileSync(h.env.KEEPER_OPERATIONS_FILE!, 'utf8'));
        writeFileSync(h.env.KEEPER_OPERATIONS_FILE!, JSON.stringify({ ...ops, rpc: { paidNodeHosts: ['paid-node.example.com'] } }));
        // Past the host check, the hand-off now fails on disclosure D-1 (no P9 or P8 config here), not on the endpoints.
        assert.throws(() => checkHandoff(h.env), /disclosure D-1 conditions missing/);
    } finally { rmSync(h.d, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- AF-26b (a)

test('AF-26b (a): the evidence scripts read endpoints from KEEPER_RPC_URLS on the allowlist, never argv, and register them as secrets', () => {
    assert.throws(() => scriptRpcUrls(['out.json.gz', 'https://rpc.mainnet.arc.io'], {}), /a URL on the command line is refused/);
    assert.throws(() => scriptRpcUrls([], {}), /KEEPER_RPC_URLS is required/);
    assert.throws(() => scriptRpcUrls([], { KEEPER_RPC_URLS: 'https://5042.rpc.thirdweb.com' }), /refused \(AF-26b\): KEEPER_RPC_URLS endpoint\[0\]: host 5042\.rpc\.thirdweb\.com/);
    assert.deepEqual(scriptRpcUrls(['--full'], { KEEPER_RPC_URLS: 'https://rpc.mainnet.arc.io,http://127.0.0.1:8545' }), ['https://rpc.mainnet.arc.io', 'http://127.0.0.1:8545']);
    // The paid node passes only when the operations file pins its host; its key is then scrubbed from any output.
    assert.throws(() => scriptRpcUrls([], { KEEPER_RPC_URLS: PAID }), /host paid-node\.example\.com/);
    const d = dir('script-ops');
    try {
        const ops = join(d, 'operations.json');
        writeFileSync(ops, JSON.stringify({ apiTokenFile: join(d, 'api-token'), port: 8787, wallets: [], rpc: { paidNodeHosts: ['paid-node.example.com'] } }));
        assert.deepEqual(scriptRpcUrls([], { KEEPER_RPC_URLS: PAID, KEEPER_OPERATIONS_FILE: ops }), [PAID]);
        assert.ok(!scrub(`fetch ${PAID} failed`).includes('SECRETTOKEN'));
    } finally { rmSync(d, { recursive: true, force: true }); }
    assert.equal(endpointLabel(PAID, 1), 'endpoint[1] paid-node.example.com');
});

test('AF-26b (a): gk4-prices, gk4-fork and census have no built-in endpoint, and refuse an off-list host or an argv URL before any request', () => {
    for (const script of ['gk4-prices.ts', 'gk4-fork.ts', 'census.ts']) {
        const source = readFileSync(join(root, 'scripts', script), 'utf8');
        assert.ok(!/thirdweb|arc-scan|arc\.drpc\.org|PRICE_RPC|FORK_RPC|CENSUS_RPC/.test(source), `${script}: no third-party endpoint or URL variable`);
        assert.ok(!/['"]https?:\/\/(?!127\.0\.0\.1:)/.test(source), `${script}: no URL literal (gk4-fork's loopback send guard aside)`);
        assert.match(source, /scriptRpcUrls\(process\.argv\.slice\(2\), process\.env\)/);
        const run = (args: string[], urls: string) => spawnSync(process.execPath, [join(root, 'scripts', script), ...args], { cwd: root, encoding: 'utf8', timeout: 30_000,
            env: { PATH: process.env.PATH, KEEPER_RPC_URLS: urls } });
        const offList = run([], 'https://rpc.mainnet.arc.io,https://5042.rpc.thirdweb.com/SECRETTOKEN0123456789');
        assert.notEqual(offList.status, 0, script);
        assert.match(offList.stderr, /refused \(AF-26b\): KEEPER_RPC_URLS endpoint\[1\]: host 5042\.rpc\.thirdweb\.com/, script);
        assert.ok(!(offList.stderr + offList.stdout).includes('SECRETTOKEN'), `${script}: the key is never printed`);
        const argvUrl = run(['https://rpc.mainnet.arc.io'], 'https://rpc.mainnet.arc.io');
        assert.notEqual(argvUrl.status, 0, script);
        assert.match(argvUrl.stderr, /a URL on the command line is refused/, script);
    }
});
