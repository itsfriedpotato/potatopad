/** P9 audit round 3, run B6 (R3: AF-113 to AF-116 on portal9/audit-final-1-keeper at c10cc6c6). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { Store } from '../src/core/store/index.ts';
import { nullLogger, scrub, _clearRegisteredSecrets } from '../src/core/log/index.ts';
import { raiseAlert } from '../src/core/alerts/index.ts';
import { deliverAlerts, DELIVERY_KEY, notifyDirect } from '../src/core/alerts/engine.ts';
import type { DeliveryState } from '../src/core/alerts/engine.ts';
import { getRuntime } from '../src/core/api/observations.ts';
import { status } from '../src/core/api/status.ts';
import { validateWebhook, webhook, WEBHOOK_HOSTS } from '../src/core/supervisor/config.ts';
import { rawKeyProblems } from '../src/core/signer/env.ts';
import { loadConfig, registerUrlSecrets } from '../src/core/config/index.ts';
import { checkHandoff } from '../scripts/handoff-check.ts';
import { checkCrankModules } from '../src/processes/crank-modules.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const DOCKERFILES = ['deploy/Dockerfile', 'deploy/Dockerfile.railway'];

// ---------------------------------------------------------------- AF-113 (R3 High): the image ships every file its scripts import

/** Every COPY in a Dockerfile as [sources, destination], context-relative (the build context is keeper/). */
function copies(dockerfile: string): [string[], string][] {
    return readFileSync(join(root, dockerfile), 'utf8').split('\n').filter(l => l.startsWith('COPY ')).map(l => {
        const parts = l.split(/\s+/).slice(1);
        return [parts.slice(0, -1), parts.at(-1)!];
    });
}

/** The relative and bare specifiers a TypeScript file imports (static, re-export and dynamic forms). */
function specifiers(file: string): string[] {
    const text = readFileSync(file, 'utf8');
    return [...text.matchAll(/(?:^|\n)\s*(?:import|export)\b[^'"]*?from\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)|(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g)]
        .map(m => m[1] ?? m[2] ?? m[3]!);
}

/** A directory holding exactly what a Dockerfile copies (minus `omit`), laid out as the image's /app; node_modules linked. */
function stage(dockerfile: string, omit?: string): string {
    const app = mkdtempSync(join(tmpdir(), 'gk-image-'));
    for (const [from, to] of copies(dockerfile)) for (const src of from) {
        if (src === omit) continue;
        // `COPY a b ./x/` puts each file in x/; `COPY src ./src` copies the directory's contents to ./src.
        const dest = to.endsWith('/') ? join(app, to, src.split('/').at(-1)!) : join(app, to);
        mkdirSync(dirname(dest), { recursive: true });
        cpSync(join(root, src), dest, { recursive: true });
    }
    symlinkSync(join(root, 'node_modules'), join(app, 'node_modules'), 'dir');
    return app;
}

/** deploy/image-check.mts with the staged tree as the working directory, as deploy/image-test.sh runs it in /app. */
const imageCheck = (app: string) => spawnSync(process.execPath, [join(root, 'deploy', 'image-check.mts')],
    { cwd: app, encoding: 'utf8', timeout: 120_000, env: { PATH: process.env.PATH, NODE_NO_WARNINGS: '1' } });

test('AF-113 (R3): both Dockerfiles copy the same scripts, and every file those scripts import is in the image', () => {
    const deps = Object.keys((JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }).dependencies);
    const lists = DOCKERFILES.map(f => copies(f).find(([, to]) => to === './scripts/')![0].sort());
    assert.deepEqual(lists[0], lists[1], 'the two Dockerfiles ship the same scripts');
    for (const dockerfile of DOCKERFILES) {
        const dirs = copies(dockerfile).filter(([, to]) => to !== './scripts/' && to !== './').flatMap(([from]) => from);
        assert.deepEqual(dirs.sort(), ['abi', 'migrations', 'src'], dockerfile);
        const shipped = new Set(copies(dockerfile).find(([, to]) => to === './scripts/')![0]);
        const seen = new Set<string>();
        const walk = (file: string, from: string) => {
            const rel = relative(root, file);
            if (seen.has(rel)) return;
            seen.add(rel);
            assert.ok(existsSync(file), `${dockerfile}: ${from} imports ${rel}, which does not exist`);
            const inImage = rel.startsWith('src/') || rel.startsWith('abi/') || rel.startsWith('migrations/') || shipped.has(rel);
            assert.ok(inImage, `${dockerfile}: ${from} imports ${rel}, which the image does not copy`);
            if (!file.endsWith('.ts')) return;
            for (const spec of specifiers(file)) {
                if (spec.startsWith('.')) walk(resolve(dirname(file), spec), rel);
                else if (!spec.startsWith('node:')) {
                    const pkg = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]!;
                    assert.ok(deps.includes(pkg), `${dockerfile}: ${rel} imports ${spec}, not a runtime dependency (npm ci --omit=dev)`);
                }
            }
        };
        for (const script of shipped) walk(join(root, script), dockerfile);
        assert.ok(shipped.has('scripts/rpc-env.ts'), `${dockerfile}: rpc-env.ts (AF-113)`);
    }
});

test('AF-113 (R3): the image check, replayed on a directory holding exactly what each Dockerfile copies, passes', () => {
    // The same check deploy/image-test.sh runs inside the built image, here without Docker: the staged tree is /app.
    for (const dockerfile of DOCKERFILES) {
        const app = stage(dockerfile);
        try {
            const r = imageCheck(app);
            assert.equal(r.status, 0, `${dockerfile}: ${r.stdout}\n${r.stderr}`);
            assert.match(r.stdout, /image check passed: 11 scripts imported, 9 commands started/);
            for (const s of ['probe', 'finality-probe', 'cutover-compare']) assert.match(r.stdout, new RegExp(`--help ok: scripts/${s}\\.ts`));
        } finally { rmSync(app, { recursive: true, force: true }); }
    }
});

test('AF-113 (R3): without rpc-env.ts the image check fails, naming the three commands that import it', () => {
    const app = stage('deploy/Dockerfile.railway', 'scripts/rpc-env.ts');
    try {
        const r = imageCheck(app);
        assert.equal(r.status, 1);
        for (const s of ['probe', 'finality-probe', 'cutover-compare']) assert.match(r.stderr, new RegExp(`FAIL scripts/${s}\\.ts: import failed`));
    } finally { rmSync(app, { recursive: true, force: true }); }
});

test('AF-113 (R3): the CI image job builds both Dockerfiles and runs the image test against both', () => {
    const ci = readFileSync(join(root, '..', '.github', 'workflows', 'keeper.yml'), 'utf8');
    assert.match(ci, /docker build --file deploy\/Dockerfile --tag "\$IMAGE_PLAIN"/);
    assert.match(ci, /run: keeper\/deploy\/image-test\.sh "\$IMAGE" "\$IMAGE_PLAIN"/);
    assert.ok(!/for s in handoff-check lane-resume/.test(ci), 'the hardcoded --help loop is replaced');
});

// ---------------------------------------------------------------- AF-114 (R3): the drpc endpoint is retired

test('AF-114 (R3): rpc.drpc.mainnet.arc.io is off the allowlist and named by no help text, example or script default', async () => {
    const { OFFICIAL_ARC_RPC_HOSTS, rpcHostProblems, isBareOfficialRpcUrl } = await import('../src/core/config/index.ts');
    const { allowedRpcUrls } = await import('../scripts/rpc-env.ts');
    const { OFFICIAL_RPCS } = await import('../scripts/p8-protocol-fees.ts');
    assert.deepEqual([...OFFICIAL_ARC_RPC_HOSTS], ['rpc.mainnet.arc.io']);
    assert.deepEqual([...OFFICIAL_RPCS], ['https://rpc.mainnet.arc.io']);
    const DRPC = 'https://rpc.drpc.mainnet.arc.io';
    assert.match(rpcHostProblems([DRPC])[0]!, /endpoint\[0\]: host rpc\.drpc\.mainnet\.arc\.io is not an official Arc host \(rpc\.mainnet\.arc\.io\)/);
    assert.equal(isBareOfficialRpcUrl(DRPC), false, 'so it is registered as a secret like any other URL');
    assert.throws(() => allowedRpcUrls({ KEEPER_RPC_URLS: `https://rpc.mainnet.arc.io,${DRPC}` }), /endpoint\[1\]: host rpc\.drpc\.mainnet\.arc\.io/);
    // The allowlist is rpc.mainnet.arc.io, rpc.paidNodeHosts and loopback IP literals; nothing else names drpc as usable.
    assert.deepEqual(rpcHostProblems(['https://rpc.mainnet.arc.io', 'https://paid-node.example.com/v1/K', 'http://127.0.0.1:8545'], ['paid-node.example.com']), []);
    for (const f of ['src/core/config/index.ts', 'config/keeper.env.example', 'scripts/p8-protocol-fees.ts', 'scripts/probe.ts', 'scripts/finality-probe.ts',
        'scripts/cutover-compare.ts', 'scripts/rpc-env.ts', 'scripts/gk4-fork.ts', 'docs/GK-5_OPERATIONS.md'])
        assert.doesNotMatch(readFileSync(join(root, f), 'utf8'), /https:\/\/rpc\.drpc\.mainnet\.arc\.io|rpc\.drpc\.mainnet\.arc\.io(?!.{0,40}retired)/s, f);
    for (const s of ['probe', 'finality-probe', 'cutover-compare']) {
        const { HELP } = await import(`../scripts/${s}.ts`) as { HELP: string };
        assert.ok(!HELP.includes('https://rpc.drpc'), s);
    }
});

// ---------------------------------------------------------------- AF-115 (a) (R3): the alert webhook's host

test('AF-115 (a): a webhook is refused unless its host is exactly api.telegram.org (Telegram) or discord.com (Discord)', () => {
    assert.deepEqual(WEBHOOK_HOSTS, { telegram: 'api.telegram.org', discord: 'discord.com' });
    const tg = (url: string) => ({ kind: 'telegram', url, chatId: '-100123' });
    const dc = (url: string) => ({ kind: 'discord', url });
    validateWebhook(tg('https://api.telegram.org/bot123:SECRETTOKEN/sendMessage'));
    validateWebhook(tg('https://API.Telegram.org:443/bot123:SECRETTOKEN/sendMessage')); // case and the default port normalise
    validateWebhook(dc('https://discord.com/api/webhooks/1/SECRETTOKEN'));
    validateWebhook(tg('https://127.0.0.1:9/bot123:SECRETTOKEN/sendMessage')); // loopback IP literal: tests and drills
    validateWebhook(dc('https://[::1]:8443/api/webhooks/1/SECRETTOKEN'));
    for (const hook of [tg('https://api.telegram.org.evil.example/bot123:SECRETTOKEN/sendMessage'), tg('https://evil.example/bot123:SECRETTOKEN/sendMessage'),
        tg('https://discord.com/bot123:SECRETTOKEN/sendMessage'), tg('https://api.telegram.org:8443/bot123:SECRETTOKEN/sendMessage'),
        tg('https://api.telegram.org./bot123:SECRETTOKEN/sendMessage'), tg('https://localhost/bot123:SECRETTOKEN/sendMessage'),
        dc('https://discord.com.evil.example/api/webhooks/1/SECRETTOKEN'), dc('https://discordapp.com/api/webhooks/1/SECRETTOKEN'),
        dc('https://evil-discord.com/api/webhooks/1/SECRETTOKEN'), dc('https://api.telegram.org/api/webhooks/1/SECRETTOKEN')])
        assert.throws(() => validateWebhook(hook), (e: Error) => e.name === 'OperatorConfigError' && /url host must be exactly (api\.telegram\.org|discord\.com), default port \(AF-115\)/.test(e.message)
            && !e.message.includes('SECRETTOKEN') && !e.message.includes('evil'), hook.url);
});

test('AF-115 (a): handoff-check refuses a look-alike webhook host, naming the rule and not the URL', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gk-b6-hook-'));
    try {
        const { env, hook } = handoffHost(dir);
        checkHandoff(env, 'pre-deploy');
        writeFileSync(hook, JSON.stringify({ kind: 'discord', url: 'https://discord.com.evil.example/api/webhooks/1/SECRETTOKEN' }));
        assert.throws(() => checkHandoff(env, 'pre-deploy'), (e: Error) => /discord url host must be exactly discord\.com/.test(e.message) && !e.message.includes('SECRETTOKEN'));
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- AF-115 (b) (R3): a channel refusing alerts one at a time

const refuse400 = async () => new Response('{"ok":false,"error_code":400,"description":"Bad Request: chat not found"}', { status: 400 });
const okTelegram = async () => new Response('{"ok":true}', { status: 200 });
const TG = { kind: 'telegram' as const, url: 'https://api.telegram.org/bot1:test/sendMessage', chatId: '-100123' };
const delivery = (store: Store) => getRuntime<DeliveryState>(store, DELIVERY_KEY) ?? {};

test('AF-115 (b): a channel refusing each alert as it arrives (one per pass, each parked) is failing, and /healthz turns unhealthy', async () => {
    const store = Store.open(':memory:');
    try {
        // One alert at a time: each is refused every pass until parked (POISON_FAILS); the next arrives after.
        let t = 1_000;
        raiseAlert(store, nullLogger, 'wallet-low:0xa', 'warn', {}, t);
        for (let i = 0; i < 5; i++) await deliverAlerts(store, TG, ++t, refuse400).catch(() => undefined);
        assert.equal(delivery(store).failingSince, undefined, 'one message refused alone is that message');
        assert.deepEqual(delivery(store).refusedKeys, ['wallet-low:0xa']);
        store.db.run("UPDATE alerts SET state='resolved' WHERE key LIKE 'alert-undeliverable:%'"); // only one row per pass
        raiseAlert(store, nullLogger, 'tail-stale:p9', 'warn', {}, ++t);
        await deliverAlerts(store, TG, ++t, refuse400).catch(() => undefined);
        const since = delivery(store).failingSince;
        assert.equal(since, t, 'a second distinct alert refused with no delivery since: the channel is failing (G-7)');
        assert.equal(delivery(store).lastError, 'every message refused');
        assert.ok(status(store, undefined, since! + 300_000).unhealthy.includes('alert-delivery-failing'));
        // A later pass keeps the first failure time; a delivery clears it.
        raiseAlert(store, nullLogger, 'census-stale:p9', 'warn', {}, ++t);
        await deliverAlerts(store, TG, ++t, refuse400).catch(() => undefined);
        assert.equal(delivery(store).failingSince, since);
        await deliverAlerts(store, TG, ++t, okTelegram);
        assert.equal(delivery(store).failingSince, undefined);
        assert.deepEqual(delivery(store).refusedKeys, []);
    } finally { store.close(); }
});

test('AF-115 (b): one poison message refused pass after pass, with every other alert delivered, never marks the channel failing', async () => {
    const store = Store.open(':memory:');
    try {
        raiseAlert(store, nullLogger, 'poison', 'warn', {}, 1);
        const send: typeof fetch = async (_u, init) => (JSON.parse(JSON.parse(String(init!.body)).text) as { alert: string }).alert === 'poison' ? refuse400() : okTelegram();
        for (let t = 2; t < 6; t++) await deliverAlerts(store, TG, t, refuse400).catch(() => undefined);
        raiseAlert(store, nullLogger, 'other', 'warn', {}, 7);
        await deliverAlerts(store, TG, 8, send).catch(() => undefined);
        assert.equal(delivery(store).failingSince, undefined);
    } finally { store.close(); }
});

// ---------------------------------------------------------------- AF-115 (c) (R3): raw private keys in more spellings

test('AF-115 (c): a raw key is refused with 0X, in quotes, with a trailing # comment, and under PRIVATE-KEY, PRIVKEY, SIGNER_KEY, DEPLOYER_PK, RECOVERY_PHRASE', () => {
    const hex = 'ab'.repeat(32);
    for (const value of [`0X${hex}`, `0x${hex.toUpperCase()}`, `"0x${hex}"`, `'${hex}'`, `0x${hex} # deployer`, `"0x${hex}"  # rotated 2026-10-19`, `  "0X${hex}"  `, `0x${hex}#x`]) {
        const bad = rawKeyProblems({ SOMETHING: value });
        assert.deepEqual(bad, ['SOMETHING (value is 32-byte hex)'], value);
        assert.ok(!bad.join('').includes(hex.slice(0, 16)));
    }
    for (const name of ['PRIVATE-KEY', 'MY_PRIVATE-KEY', 'PRIVKEY', 'ARC_PRIVKEY', 'SIGNER_KEY', 'SIGNER-KEY', 'DEPLOYER_PK', 'deployer_pk', 'RECOVERY_PHRASE', 'RECOVERY-PHRASE'])
        assert.deepEqual(rawKeyProblems({ [name]: 'x' }), [`${name} (name)`], name);
    // Still allowed: a keystore path variable, a 20-byte address, a 31-byte value, a tx-hash-length value inside other text.
    assert.deepEqual(rawKeyProblems({ KEEPER_KEYSTORES: '/state/keys/signer-key.json', KEEPER_SIGNER_KEYSTORE: '/k', ADDR: `0x${'ab'.repeat(20)}`, SHORT: `0x${'ab'.repeat(31)}`, NOTE: `tx 0x${hex} done` }), []);
});

// ---------------------------------------------------------------- AF-115 (d) (R3): handoff-check runs the crank's module checks

test('AF-115 (d): handoff-check refuses the module files the crank refuses (v3 without a ledger policy, p6p7 with params), with the crank\'s own messages', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gk-b6-modules-'));
    try {
        const { env, modules, operations, ops } = handoffHost(dir);
        checkHandoff(env, 'pre-deploy');
        const refusedBoth = (pattern: RegExp) => {
            assert.throws(() => checkHandoff(env, 'pre-deploy'), (e: Error) => e.name === 'OperatorConfigError' && pattern.test(e.message));
            // the same check the crank runs at startup (src/processes/crank.ts), on the same files
            assert.throws(() => checkCrankModules({ ...loadModules(env) }, ops as { ledgerFile?: string }), pattern);
        };
        writeFileSync(join(modules, 'v3.yaml'), 'mode: MONITOR\nsend: false\nparams: {}\n');
        refusedBoth(/v3 requires matching read-only ledger policy and empty params/);
        // With a ledger policy that enables v3 the same file passes both.
        const ledger = join(dir, 'ledger.json');
        writeFileSync(ledger, JSON.stringify({ output: join(dir, 'ledger.js'), confirmations: 2, pageSpan: 100, intervalMs: 5000, legacy: false, v3: true }));
        writeFileSync(operations, JSON.stringify({ ...ops, ledgerFile: ledger }));
        Object.assign(ops, { ledgerFile: ledger });
        checkHandoff(env, 'pre-deploy');
        rmSync(join(modules, 'v3.yaml'));
        writeFileSync(join(modules, 'p6p7.yaml'), 'mode: MONITOR\nsend: false\nparams:\n  interval: 5\n');
        refusedBoth(/p6p7 runtime currently uses PRD defaults; unknown params refused/);
        // The crank's source runs the shared function, not a copy.
        const crank = readFileSync(join(root, 'src', 'processes', 'crank.ts'), 'utf8');
        assert.match(crank, /checkCrankModules\(cfg\.modules, ops\)/);
        assert.ok(!crank.includes('unknown params refused'));
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- AF-115 (e) (R3): secret scrubbing, four more forms

test('AF-115 (e): a query value, a percent-encoded path key and the Telegram bot token are each registered on their own', () => {
    _clearRegisteredSecrets();
    registerUrlSecrets(['https://paid-node.example.com/rpc?apikey=QUERYKEY0123456789&x=1', 'https://paid-node2.example.com/v1/PATH%2BKEY0123456789']);
    assert.equal(scrub('rejected key QUERYKEY0123456789'), 'rejected key [redacted]');
    assert.equal(scrub('path PATH%2BKEY0123456789 or PATH+KEY0123456789'), 'path [redacted] or [redacted]');
    const dir = mkdtempSync(join(tmpdir(), 'gk-b6-token-'));
    try {
        const file = join(dir, 'webhook.json');
        writeFileSync(file, JSON.stringify({ kind: 'telegram', url: 'https://api.telegram.org/bot123456:BOTSECRET0123456789/sendMessage', chatId: '-100123' }));
        webhook({ webhookFile: file } as Parameters<typeof webhook>[0]);
        assert.equal(scrub('Unauthorized for token 123456:BOTSECRET0123456789'), 'Unauthorized for token [redacted]');
        assert.equal(scrub('bot123456:BOTSECRET0123456789'), '[redacted]');
    } finally { rmSync(dir, { recursive: true, force: true }); _clearRegisteredSecrets(); }
});

test('AF-115 (e) (round-2 L-3): the webhook body is scrubbed of a registered RPC URL, in deliverAlerts and notifyDirect', async () => {
    _clearRegisteredSecrets();
    const url = 'https://paid-node.example.com/v1/RPCSECRET0123456789';
    registerUrlSecrets([url]);
    const store = Store.open(':memory:');
    try {
        raiseAlert(store, nullLogger, 'config-invalid:p9MonitorFile', 'critical', { error: `fetch ${url} failed` }, 1);
        const bodies: string[] = [];
        const send: typeof fetch = async (_u, init) => { bodies.push(String(init!.body)); return okTelegram(); };
        assert.equal(await deliverAlerts(store, TG, 2, send), 1);
        await notifyDirect(TG, `stopped: ${url}`, send);
        assert.equal(bodies.length, 2);
        for (const body of bodies) {
            assert.ok(!body.includes('RPCSECRET'), body);
            assert.ok(body.includes('[redacted]'));
        }
    } finally { store.close(); _clearRegisteredSecrets(); }
});

test('AF-115 (e): a KEEPER_RPC_CAPS refusal at crank start prints its scrubbed message only (no stack, no URL or key)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gk-b6-caps-'));
    try {
        const paid = 'https://paid-node.example.com/v1/CAPSSECRET0123456789';
        const r = spawnSync(process.execPath, [join(root, 'src', 'processes', 'crank.ts')], { encoding: 'utf8', timeout: 30_000,
            env: { PATH: process.env.PATH, NODE_NO_WARNINGS: '1', KEEPER_DB_PATH: join(dir, 'k.sqlite'), KEEPER_RPC_URLS: paid, KEEPER_RPC_CAPS: `${paid}=logs:100` } });
        assert.equal(r.status, 1);
        assert.match(r.stderr, /^keeper-crank refused to start: ConfigError: invalid config/);
        assert.match(r.stderr, /KEEPER_RPC_CAPS/);
        assert.ok(!r.stderr.includes('CAPSSECRET') && !r.stderr.includes('/v1/') && !/\n\s+at /.test(r.stderr), r.stderr);
        assert.equal(r.stdout, '');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

/** A SEND=0 host before Portal 9 deploys (handoff-check --pre-deploy passes): synthetic addresses, no keys. */
function handoffHost(dir: string) {
    const a = (n: number) => '0x' + n.toString(16).padStart(40, '0');
    const operations = join(dir, 'operations.json'), token = join(dir, 'api-token'), hook = join(dir, 'webhook.json');
    const control = join(dir, 'send.json'), modules = join(dir, 'modules');
    writeFileSync(token, 'a'.repeat(32));
    writeFileSync(control, JSON.stringify({ send: false, modules: { p6p7: false, p9: false, ops: false } }));
    writeFileSync(hook, JSON.stringify({ kind: 'telegram', url: 'https://api.telegram.org/bot1:SECRET/sendMessage', chatId: '-100123' }));
    const ops: Record<string, unknown> = { apiTokenFile: token, port: 8787, wallets: [{ address: a(0x300), role: 'crank', gasFloorWei: '0' }], sendControlFile: control, webhookFile: hook };
    writeFileSync(operations, JSON.stringify(ops));
    mkdirSync(modules);
    writeFileSync(join(modules, 'p6p7.yaml'), 'mode: MONITOR\nsend: false\nparams: {}\n');
    writeFileSync(join(modules, 'p8.yaml'), `mode: OFF\nsend: false\nparams:\n  portal: "${a(0x200)}"\n  fromBlock: 1\n`);
    const env: NodeJS.ProcessEnv = { KEEPER_CHAIN_ID: '5042', KEEPER_DB_PATH: join(dir, 'state.sqlite'), KEEPER_SEND: '0',
        KEEPER_RPC_URLS: 'https://rpc.mainnet.arc.io', KEEPER_MODULES_DIR: modules, KEEPER_OPERATIONS_FILE: operations };
    return { env, operations, ops, modules, hook };
}

const loadModules = (env: NodeJS.ProcessEnv) => loadConfig(env).modules;
