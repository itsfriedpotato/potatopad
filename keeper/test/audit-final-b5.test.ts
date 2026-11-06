/** P9 audit final, run B5 (AF-86: last fixes on portal9/audit-final-1-keeper at 594e6212). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { parse } from 'yaml';
import { Store } from '../src/core/store/index.ts';
import { nullLogger } from '../src/core/log/index.ts';
import { raiseAlert, resolveAlert } from '../src/core/alerts/index.ts';
import { Anvil } from './fakes/anvil.ts';
import { liveAnvilHomes } from '../soak/lib/anvil-home.ts';
import { recordP8Pass, p8CutoverReadiness, p8LanesSettling } from '../src/modules/p8/operations.ts';

const root = fileURLToPath(new URL('..', import.meta.url));

// ---------------------------------------------------------------- AF-86 item 1 (AF-24): compose mounts what each service reads at startup

test('AF-86 (AF-24): every compose service can read the files it requires at startup, the webhook included', () => {
    const compose = parse(readFileSync(join(root, 'deploy', 'compose.yaml'), 'utf8')) as { services: Record<string, { volumes: string[]; environment: Record<string, string> }> };
    const ops = JSON.parse(readFileSync(join(root, 'deploy', 'operations.json.example'), 'utf8')) as Record<string, string>;
    // A container path is readable when a mount's target is that path or one of its parent directories.
    const readable = (service: string, path: string) => compose.services[service]!.volumes.some(v => {
        const target = v.split(':')[1]!;
        return path === target || path.startsWith(target.endsWith('/') ? target : `${target}/`);
    });
    // Every keeper mode refuses to start without webhookFile (crank, holder, ledger); the example names it.
    assert.ok(ops.webhookFile && posix.isAbsolute(ops.webhookFile), 'operations.json.example names webhookFile');
    for (const service of ['keeper-crank', 'keeper-holder', 'keeper-ledger']) {
        assert.ok(readable(service, compose.services[service]!.environment.KEEPER_OPERATIONS_FILE!), `${service}: operations file`);
        assert.ok(readable(service, ops.webhookFile), `${service}: webhook file`);
    }
    // The api reads operations.json, its token and (run B16 item 3: the alert watchdog delivers through it) the webhook file.
    assert.ok(readable('keeper-api', compose.services['keeper-api']!.environment.KEEPER_OPERATIONS_FILE!));
    assert.ok(readable('keeper-api', ops.apiTokenFile!));
    assert.ok(readable('keeper-api', ops.webhookFile));
    // The ledger holds no key: only the webhook file of the secrets directory is mounted, read-only.
    const ledger = compose.services['keeper-ledger']!.volumes;
    assert.ok(ledger.includes(`/etc/argus-keeper/secrets/webhook.json:${ops.webhookFile}:ro`));
    assert.ok(!ledger.some(v => v.startsWith('/etc/argus-keeper/secrets:')), 'the ledger does not see the keystore password');
    // The crank and holder keystores and password files live in /secrets/<role> (KEEPER_*KEYSTORES in keeper.env), and send.json in /config.
    // Run B8 item 5 (B5 #5): each role reads its own only; neither reads the api token, and /config/secrets is hidden.
    const own = { 'keeper-crank': '/secrets/crank', 'keeper-holder': '/secrets/holder' } as const;
    for (const [service, dir] of Object.entries(own)) {
        assert.ok(readable(service, `${dir}/keystore-password`) && readable(service, `${dir}/key01`), `${service}: its keystores`);
        const other = service === 'keeper-crank' ? own['keeper-holder'] : own['keeper-crank'];
        assert.ok(!readable(service, `${other}/keystore-password`), `${service}: not the other role's keystores`);
        assert.ok(!readable(service, ops.apiTokenFile!), `${service}: not the api token`);
        assert.ok(!compose.services[service]!.volumes.some(v => v.startsWith('/etc/argus-keeper/secrets:')), `${service}: not the whole secrets directory`);
        const svc = compose.services[service] as unknown as { tmpfs: string[] };
        assert.ok(svc.tmpfs.includes('/config/secrets'), `${service}: /config/secrets hidden by an empty tmpfs`);
        assert.ok(readable(service, ops.sendControlFile!), `${service}: send.json`);
    }
});

// ---------------------------------------------------------------- AF-86 item 3 (AF-25): a single lane settling our own P8 send is progress

test('AF-86 (AF-25): on a single-wallet host, ticks while the lane settles our own P8 send keep the streak and the preflight reaches stoppable', () => {
    const store = Store.open(':memory:'), t = 7_000_000, CRANK = '0x' + 'c'.repeat(40);
    const p8Send = [{ module: 'p8', kind: 'crank' }];
    const lane = (pending: { module: string; kind: string }[], extra: { halted?: string; eligible?: boolean } = {}) =>
        [{ wallet: CRANK, halted: extra.halted, eligible: extra.eligible ?? true, pending }];
    // What the crank's P8 job records: a plan when the lane is idle, else a busy tick (a stall unless the lane is settling).
    // Run B13 item 1: the record is set-based; plans alternate the two known launches.
    const A = '0x' + 'a'.repeat(40), B = '0x' + 'b'.repeat(40), known = [A, B];
    let planIndex = 0;
    const plan = (at: number) => recordP8Pass(store, { live: true, known, planned: planIndex++ % 2 === 0 ? A : B, crankWallets: [CRANK] }, at);
    const busy = (at: number, lanes: ReturnType<typeof lane>) => recordP8Pass(store, { live: true, known, planned: false,
        ...(p8LanesSettling(store, 5042, lanes) ? {} : { stall: 'no-idle-lane' as const }), crankWallets: [CRANK] }, at);
    try {
        // Launch A planned and sent; the lane is busy until the receipt; launch B planned and sent; busy again.
        plan(t); busy(t + 1, lane(p8Send)); busy(t + 2, lane(p8Send)); plan(t + 3); busy(t + 4, lane(p8Send));
        let r = p8CutoverReadiness(store, t + 4);
        assert.equal(r.p8!.streak, 2);
        assert.equal(r.p8!.stall, null);
        assert.equal(r.p8!.lastPlannedAt, t + 3, 'a settling tick plans nothing');
        assert.deepEqual(r.reasons, []);
        assert.equal(r.oldKeeperStoppable, true);
        // Still a stall: the lane busy with non-P8 work, a cancel, gated work, halted, or unable to send once settled (underfunded, deferred).
        const stalls: [string, ReturnType<typeof lane>][] = [
            ['p6p7 work', lane([{ module: 'p6p7', kind: 'crank' }])],
            ['p8 then p9', lane([...p8Send, { module: 'p9', kind: 'crank' }])],
            ['a cancel', lane([{ module: 'p8', kind: 'cancel' }])],
            ['halted', lane(p8Send, { halted: 'second sender' })],
            ['not eligible', lane(p8Send, { eligible: false })],
            ['nothing pending', lane([])],
            ['no crank lane', []],
        ];
        let at = t + 10;
        for (const [why, lanes] of stalls) {
            plan(at++); plan(at++);
            assert.equal(p8CutoverReadiness(store, at).oldKeeperStoppable, true, why);
            busy(at++, lanes);
            r = p8CutoverReadiness(store, at);
            assert.equal(r.oldKeeperStoppable, false, why);
            assert.match(r.reasons.join(' '), /0 of 2 .*no idle crank lane/, why);
        }
        // A module-gated alert firing for the wallet: its P8 nonce waits behind a closed gate; a stall.
        plan(at++); plan(at++);
        raiseAlert(store, nullLogger, `module-gated:5042:${CRANK}:7`, 'warn', { module: 'p8' }, at);
        assert.equal(p8LanesSettling(store, 5042, lane(p8Send)), false);
        resolveAlert(store, `module-gated:5042:${CRANK}:7`, at);
        assert.equal(p8LanesSettling(store, 5042, lane(p8Send)), true);
        // An underfunded refusal still restarts the pass.
        recordP8Pass(store, { live: true, known, planned: A, stall: 'underfunded', crankWallets: [CRANK] }, at);
        assert.equal(p8CutoverReadiness(store, at).p8!.streak, 0);
    } finally { store.close(); }
});

test('AF-86 (AF-25): the crank asks p8LanesSettling about its crank lanes before recording a no-idle-lane stall', () => {
    const source = readFileSync(join(root, 'src', 'processes', 'crank.ts'), 'utf8');
    assert.match(source, /p8LanesSettling\(store, cfg\.chainId, lanes\.filter\(l => roles\.get\(l\.wallet\) === "crank"\)/);
    assert.match(source, /eligible: eligible\(l\.wallet\), pending: journal\.pending\(l\.wallet\)/);
});

// ---------------------------------------------------------------- AF-86 item 5 (AF-26b): verify-census prints only a scrubbed message

test('AF-86 (AF-26b): verify-census prints an uncaught error as its scrubbed message only, and exits 1', { timeout: 120_000 }, async () => {
    const script = join(root, 'scripts', 'verify-census.ts');
    const run = (url: string) => new Promise<{ code: number | null; stdout: string; stderr: string }>(resolve => {
        const child = spawn(process.execPath, [script], { cwd: root, env: { PATH: process.env.PATH, NODE_NO_WARNINGS: '1', KEEPER_RPC_URLS: url } });
        let stdout = '', stderr = '';
        child.stdout.on('data', c => { stdout += c; }); child.stderr.on('data', c => { stderr += c; });
        child.on('close', code => resolve({ code, stdout, stderr }));
    });
    // A JSON-RPC error body that quotes the request path (the key): thrown as its message, printed scrubbed.
    const server = createServer((req, res) => {
        req.resume();
        req.on('end', () => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: `no route ${req.url}` } })); });
    });
    await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok));
    try {
        const port = (server.address() as AddressInfo).port;
        const r = await run(`http://127.0.0.1:${port}/SECRETKEY1234567/`);
        assert.equal(r.code, 1);
        assert.equal(r.stdout, '');
        assert.match(r.stderr, /^\{"jsonrpc":"2\.0","id":\d+,"error":\{"code":-32000,"message":"no route [^"]*"\}\}\n$/, 'one line: the message only, no stack');
        assert.ok(!r.stderr.includes('SECRETKEY') && !r.stderr.includes(`127.0.0.1:${port}`), 'the URL is scrubbed');
    } finally { server.close(); }
    // A fetch failure (nothing listening): its message only, never the cause or the stack.
    const closed = createServer();
    await new Promise<void>(ok => closed.listen(0, '127.0.0.1', ok));
    const port = (closed.address() as AddressInfo).port;
    await new Promise<void>(ok => closed.close(() => ok()));
    const r = await run(`http://127.0.0.1:${port}/SECRETKEY1234567/`);
    assert.equal(r.code, 1);
    assert.equal(r.stderr, 'fetch failed\n');
    assert.ok(!(r.stdout + r.stderr).includes('SECRETKEY'));
});

// ---------------------------------------------------------------- AF-86 item 6: a failed anvil spawn removes its HOME

test('AF-86: a failed anvil spawn removes its temporary HOME at once, not only at process exit', async () => {
    const before = new Set(liveAnvilHomes()), seen: string[] = [];
    const empty = mkdtempSync(join(tmpdir(), 'keeper-b5-no-anvil-')), path = process.env.PATH;
    const watch = setInterval(() => { for (const h of liveAnvilHomes()) if (!before.has(h) && !seen.includes(h)) seen.push(h); }, 1);
    process.env.PATH = empty; // no anvil on PATH: every spawn fails
    try {
        await assert.rejects(Anvil.start(), /anvil did not start/);
    } finally { process.env.PATH = path; clearInterval(watch); rmSync(empty, { recursive: true, force: true }); }
    assert.deepEqual(liveAnvilHomes().filter(h => !before.has(h)), [], 'no HOME left registered');
    for (const h of seen) assert.equal(existsSync(h), false, `${h} removed`);
});
