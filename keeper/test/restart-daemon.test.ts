import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { Store } from '../src/core/store/index.ts';
import { LaunchRegistry } from '../src/core/registry/index.ts';
import type { Launch } from '../src/core/registry/index.ts';
import { PORTALS } from '../src/modules/p6p7/discover.ts';
import { setRuntime, getRuntime } from '../src/core/api/observations.ts';
import { FakeEndpoint, MODELS, HEAD } from './fakes/arc.ts';
import { PROBE_ADDRESS } from '../src/core/rpc/pool.ts';

test('actual crank SIGKILL/restart restores recorded registry and resumes head cursor without history recrawl', { timeout: 120000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gk9-daemon-')), db = join(dir, 'keeper.sqlite');
    const store = Store.open(db), registry = new LaunchRegistry(store);
    const fixture = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/census-2026-10-06.json.gz', import.meta.url))).toString()) as { states: { launch: Launch }[] };
    const launches = fixture.states.map(s => s.launch);
    assert.equal(launches.length, 3323);
    for (const portal of PORTALS) {
        const rows = launches.filter(l => l.portal === portal);
        // P7 is a tail sample: this test never certifies its missing prefix.
        registry.savePage(rows, portal, portal === PORTALS[0] ? rows.length : 0, HEAD);
    }
    const now = Date.now(), hash = '0x' + 'ab'.repeat(32);
    store.db.run("INSERT INTO registry_schedule(module,tail_at,full_at,head_gap) VALUES('p6p7',?,?,0)", now, now);
    setRuntime(store, 'head:p6p7', { block: HEAD, hash });
    let head = HEAD;
    const businessRanges: { from: number; to: number }[] = [];
    const fake = new FakeEndpoint('https://fixture.test', MODELS.arcio!);
    const server = createServer(async (req, res) => {
        try {
            const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk));
            const body = Buffer.concat(chunks).toString(), rpc = JSON.parse(body);
            const reply = (result: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result })); };
            if (!Array.isArray(rpc) && rpc.method === 'eth_blockNumber') return reply('0x' + head.toString(16));
            if (!Array.isArray(rpc) && rpc.method === 'eth_getBlockByNumber') return reply({ hash, timestamp: '0x1' });
            if (!Array.isArray(rpc) && rpc.method === 'eth_getLogs' && rpc.params[0].address !== PROBE_ADDRESS && !(Array.isArray(rpc.params[0].address) && rpc.params[0].address[0] === PROBE_ADDRESS)) {
                // Step 3b: the startup probe also measures the address-list limit with lists that start at PROBE_ADDRESS.
                const f = rpc.params[0]; businessRanges.push({ from: Number(BigInt(f.fromBlock)), to: Number(BigInt(f.toBlock)) });
                return reply([]);
            }
            const response = await fake.handle(body); res.statusCode = response.status; res.end(response.body);
        } catch { res.statusCode = 500; res.end('{}'); }
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const modules = join(dir, 'modules'), ops = join(dir, 'operations.json'); mkdirSync(modules);
    writeFileSync(join(modules, 'p6p7.yaml'), 'mode: MONITOR\nsend: false\nparams: {}\n');
    // AF-24: every crank mode needs a valid webhook; loopback port 9 refuses, so delivery never leaves the machine.
    writeFileSync(join(dir, 'webhook.json'), JSON.stringify({ kind: 'telegram', url: 'https://127.0.0.1:9/bot1:test/sendMessage', chatId: '-100123' }));
    writeFileSync(ops, JSON.stringify({ apiTokenFile: join(dir, 'unused-api-token'), port: 8787, wallets: [], webhookFile: join(dir, 'webhook.json') }));
    let child: ChildProcess | undefined, output = '';
    const start = () => {
        child = spawn(process.execPath, [fileURLToPath(new URL('../src/processes/crank.ts', import.meta.url))], {
            env: { PATH: process.env.PATH, KEEPER_DB_PATH: db, KEEPER_RPC_URLS: `http://127.0.0.1:${port}`,
                KEEPER_CHAIN_ID: '5042', KEEPER_SEND: '0', KEEPER_MODULES_DIR: modules, KEEPER_OPERATIONS_FILE: ops },
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        child.stdout?.on('data', chunk => { output += String(chunk); }); child.stderr?.on('data', chunk => { output += String(chunk); });
        return child;
    };
    const ready = async (pid: number) => {
        const deadline = Date.now() + 110000;
        while (store.db.get<{ pid: number }>("SELECT pid FROM heartbeats WHERE process='keeper-observations'")?.pid !== pid) {
            if (child?.exitCode !== null || Date.now() > deadline) throw Error('crank startup failed: ' + output.slice(-3000));
            await new Promise(r => setTimeout(r, 20));
        }
    };
    const stop = async () => {
        if (child && child.exitCode === null && child.signalCode === null) {
            const closed = new Promise<void>(resolve => child!.once('close', () => resolve())); child.kill('SIGKILL'); await closed;
        }
    };
    try {
        const first = start(); await ready(first.pid!); await stop(); head++;
        businessRanges.length = 0;
        const begin = Date.now(), second = start(); await ready(second.pid!);
        const deadline = Date.now() + 5000;
        while (getRuntime<{ block: number }>(store, 'head:p6p7')?.block !== head && Date.now() < deadline) await new Promise(r => setTimeout(r, 20));
        const elapsedMs = Date.now() - begin;
        assert.ok(elapsedMs < 120000); assert.equal(registry.list().length, 3323);
        assert.equal(getRuntime<{ block: number }>(store, 'head:p6p7')!.block, head);
        assert.ok(businessRanges.length > 0);
        assert.ok(businessRanges.every(r => r.from === HEAD + 1 && r.to === HEAD + 1));
        assert.equal(store.db.get<{ n: number }>('SELECT count(*) n FROM tx_journal')!.n, 0);
        console.log(JSON.stringify({ drill: 'A3-bounded-local', actualCrankProcesses: 2, registryRows: 3323, elapsedMs,
            businessLogRequests: businessRanges.length, fromBlock: HEAD + 1, syntheticNetwork: true, send: false, fullDeploymentCoverage: false }));
    } finally { await stop(); await new Promise<void>(resolve => server.close(() => resolve())); store.close(); rmSync(dir, { recursive: true }); }
});
