/** P9 audit final, run B3 (M's rulings of 2026-10-17): AF-26c (the remaining host gaps). AF-24c is in handoff-check.test.ts. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/core/store/index.ts';
import { _clearRegisteredSecrets, createLogger, safeUrl, scrub } from '../src/core/log/index.ts';
import { isBareOfficialRpcUrl, loadConfig, registerUrlSecrets } from '../src/core/config/index.ts';
import { RpcPool } from '../src/core/rpc/pool.ts';
import { TransportError } from '../src/core/rpc/transport.ts';
import { probeArgs } from '../scripts/probe.ts';
import { finalityArgs } from '../scripts/finality-probe.ts';
import { shadow } from '../scripts/cutover-compare.ts';
import { allowedRpcUrls } from '../scripts/rpc-env.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const OFFICIAL = ['https://rpc.mainnet.arc.io']; // AF-114 (R3): the drpc endpoint is retired
const PAID = 'https://paid-node.example.com/v1/SECRETTOKEN0123456789';
const OFF_LIST = 'https://5042.rpc.thirdweb.com/SECRETTOKEN0123456789';
const dir = (tag: string) => mkdtempSync(join(tmpdir(), `keeper-b3-${tag}-`));
const opsFile = (d: string, paidNodeHosts: string[]) => {
    const ops = join(d, 'operations.json');
    writeFileSync(ops, JSON.stringify({ apiTokenFile: join(d, 'api-token'), port: 8787, wallets: [], rpc: { paidNodeHosts } }));
    return ops;
};

// ---------------------------------------------------------------- AF-26c (a)

test('AF-26c (a): probe.ts and finality-probe.ts apply the AF-26b host allowlist before any request', () => {
    const refused = /refused \(AF-26b\): KEEPER_RPC_URLS endpoint\[1\]: host 5042\.rpc\.thirdweb\.com/;
    const offList = { KEEPER_RPC_URLS: `${OFFICIAL[0]},${OFF_LIST}` };
    assert.throws(() => probeArgs([], offList), refused);
    assert.throws(() => finalityArgs(['out.json'], offList), refused);
    // --first does not skip the check on the endpoints it leaves out.
    assert.throws(() => finalityArgs(['out.json', '--first'], offList), refused);
    for (const url of ['http://localhost:8545', 'https://rpc.mainnet.arc.io.evil.example', 'https://arc.drpc.org', 'https://rpc.drpc.mainnet.arc.io'])
        assert.throws(() => probeArgs([], { KEEPER_RPC_URLS: url }), /refused \(AF-26b\)/, url);
    // Official hosts and loopback IP literals pass; a paid node only when operations.json pins its host.
    assert.deepEqual(probeArgs([], { KEEPER_RPC_URLS: OFFICIAL.join(',') }).urls, OFFICIAL);
    assert.deepEqual(finalityArgs(['out.json'], { KEEPER_RPC_URLS: 'http://127.0.0.1:8545,http://[::1]:8545' }).urls, ['http://127.0.0.1:8545', 'http://[::1]:8545']);
    assert.throws(() => probeArgs([], { KEEPER_RPC_URLS: PAID }), /host paid-node\.example\.com/);
    const d = dir('probe-ops');
    try {
        const env = { KEEPER_RPC_URLS: `${PAID},${OFFICIAL.join(',')}`, KEEPER_OPERATIONS_FILE: opsFile(d, ['paid-node.example.com']) };
        assert.deepEqual(probeArgs(['--blocks', '10'], env).urls, [PAID, ...OFFICIAL]);
        assert.deepEqual(finalityArgs(['out.json', '--first'], env).urls, [PAID]);
    } finally { rmSync(d, { recursive: true, force: true }); }
});

test('AF-26c (a): the probes refuse an off-list host on the command line too, exit 1, the key never printed', () => {
    const env = { PATH: process.env.PATH, KEEPER_RPC_URLS: `${OFFICIAL[0]},${OFF_LIST}` };
    for (const args of [['scripts/probe.ts', '--blocks', '10'], ['scripts/finality-probe.ts', join(tmpdir(), 'b3-never-written.json')]]) {
        const r = spawnSync(process.execPath, args, { cwd: root, env, encoding: 'utf8', timeout: 30_000 });
        assert.equal(r.status, 1, args[0]);
        assert.match(r.stderr, /refused \(AF-26b\): KEEPER_RPC_URLS endpoint\[1\]: host 5042\.rpc\.thirdweb\.com/, args[0]);
        assert.equal(r.stdout, '', args[0]);
        assert.ok(!r.stderr.includes('SECRETTOKEN'), `${args[0]}: the key is never printed`);
    }
});

test('AF-26c (a): cutover-compare shadow applies the allowlist before it builds a pool', async () => {
    const d = dir('shadow');
    try {
        const db = join(d, 'keeper.sqlite');
        Store.open(db).close();
        const argv = ['--wallets', '0x' + '1'.repeat(40), '--from-block', '1', '--to-block', '2'];
        await assert.rejects(shadow(argv, { KEEPER_DB_PATH: db, KEEPER_RPC_URLS: `${OFFICIAL[0]},${OFF_LIST}` }),
            /refused \(AF-26b\): KEEPER_RPC_URLS endpoint\[1\]: host 5042\.rpc\.thirdweb\.com/);
        await assert.rejects(shadow(argv, { KEEPER_DB_PATH: db, KEEPER_RPC_URLS: PAID }), /host paid-node\.example\.com/);
        await assert.rejects(shadow(argv, { KEEPER_DB_PATH: db }), /KEEPER_RPC_URLS is required/);
        // The command line: exit 1, the key never printed.
        const r = spawnSync(process.execPath, ['scripts/cutover-compare.ts', 'shadow', ...argv], { cwd: root, encoding: 'utf8', timeout: 30_000,
            env: { PATH: process.env.PATH, KEEPER_DB_PATH: db, KEEPER_RPC_URLS: `${OFFICIAL[0]},${OFF_LIST}` } });
        assert.equal(r.status, 1);
        assert.match(r.stderr, /^cutover-compare failed: refused \(AF-26b\): KEEPER_RPC_URLS endpoint\[1\]: host 5042\.rpc\.thirdweb\.com/);
        assert.ok(!r.stderr.includes('SECRETTOKEN'));
    } finally { rmSync(d, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- AF-26c (b)

test('AF-26c (b): a bare official endpoint is not a secret; a paid node, a path, a key, a port or a user still are', () => {
    for (const url of [...OFFICIAL, 'https://rpc.mainnet.arc.io/', 'https://RPC.MAINNET.ARC.IO']) assert.equal(isBareOfficialRpcUrl(url), true, url);
    for (const url of ['https://rpc.mainnet.arc.io/v1/KEY0123456789', 'https://rpc.mainnet.arc.io/?key=KEY0123456789', 'https://rpc.mainnet.arc.io:8443',
        'https://user:pass@rpc.mainnet.arc.io', 'https://rpc.mainnet.arc.io/#KEY0123456789', 'http://rpc.mainnet.arc.io', 'https://paid-node.example.com',
        PAID, 'http://127.0.0.1:8545', 'not a url', 'https://rpc.drpc.mainnet.arc.io'])
        assert.equal(isBareOfficialRpcUrl(url), false, url);
    const bareSecretHost = 'https://paid-node.example.com', officialWithKey = 'https://rpc.mainnet.arc.io/v1/OFFICIALKEY0123456789';
    registerUrlSecrets([...OFFICIAL, PAID, bareSecretHost, officialWithKey]);
    // The official host prints as its host name, alone and in an endpoint label ...
    for (const url of OFFICIAL) {
        assert.equal(scrub(safeUrl(url)), url);
        assert.equal(scrub(`endpoint[1] ${safeUrl(url)} chain=0x13b2`), `endpoint[1] ${url} chain=0x13b2`);
    }
    // ... while a paid node and anything with a path or key stay scrubbed, as before.
    assert.ok(!scrub(`fetch ${PAID} failed`).includes('SECRETTOKEN'));
    assert.equal(scrub(`fetch ${bareSecretHost} failed`), 'fetch [redacted] failed');
    assert.ok(!scrub(`fetch ${officialWithKey} failed`).includes('OFFICIALKEY'));
    assert.equal(scrub(safeUrl(officialWithKey)), 'https://rpc.mainnet.arc.io/…');
});

test("AF-26c (b): the keeper's own logs and pool labels name the official hosts, never [redacted]; the paid node's key stays out", async () => {
    _clearRegisteredSecrets(); // the test above registered the bare paid-node URL, which would scrub its host here
    const urls = [PAID, ...OFFICIAL];
    loadConfig({ KEEPER_DB_PATH: '/tmp/b3.sqlite', KEEPER_RPC_URLS: urls.join(','), KEEPER_CHAIN_ID: '5042' } as unknown as NodeJS.ProcessEnv);
    const lines: string[] = [];
    const pool = new RpcPool({ chainId: 5042, endpoints: urls.map((url, priority) => ({ url, priority, canSend: false })),
        logger: createLogger({ level: 'debug', sink: (l) => lines.push(l) }), sleep: async () => {},
        transport: async () => { throw new TransportError('network', 'ECONNREFUSED'); } });
    await pool.start().catch(() => undefined);
    const labels = pool.snapshot().map((s) => scrub(s.endpoint));
    assert.deepEqual(labels, ['https://paid-node.example.com/…', ...OFFICIAL]);
    const probes = lines.map((l) => JSON.parse(l)).filter((e) => e.msg === 'rpc probe').map((e) => e.endpoint);
    assert.deepEqual(probes, ['https://paid-node.example.com/…', ...OFFICIAL], 'one rpc probe line per endpoint, each named');
    const all = lines.join('\n');
    assert.ok(!all.includes('SECRETTOKEN'), 'the paid node key is never logged');
    assert.ok(!all.includes('[redacted]'), 'no endpoint is logged as [redacted]');
});

test('AF-26c (b): the probes print a bare official endpoint as itself (the scripts register through the shared helper)', () => {
    // finality-probe names each endpoint `endpoint[i] ${safeUrl(url)}` and scrubs it; probe labels its pool by safeUrl.
    const urls = allowedRpcUrls({ KEEPER_RPC_URLS: OFFICIAL.join(',') });
    assert.deepEqual(urls.map((u, i) => scrub(`endpoint[${i}] ${safeUrl(u)}`)), ['endpoint[0] https://rpc.mainnet.arc.io']);
    assert.equal(scrub(JSON.stringify({ endpoint: safeUrl(OFFICIAL[0]!) })), '{"endpoint":"https://rpc.mainnet.arc.io"}');
});
