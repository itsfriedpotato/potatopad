/** P9 audit final, run B4 (AF-86: fixes from the independent review of portal9/audit-final-1-keeper at 6941a652). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/core/store/index.ts';
import { nullLogger } from '../src/core/log/index.ts';
import { raiseAlert, resolveAlert } from '../src/core/alerts/index.ts';
import { recordP8Pass, p8CutoverReadiness, P8_PASS_STALE_MS } from '../src/modules/p8/operations.ts';
import { SendControl, HOLDER_P9_GATE_ALERT } from '../src/core/supervisor/send-control.ts';
import { checkHolderP9Gate, dividendPushedByHolder, holderGate } from '../src/modules/holders/control.ts';
import { PORTALS } from '../src/modules/p6p7/discover.ts';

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
    const live = (at: number, extra: Partial<Parameters<typeof recordP8Pass>[1]> = {}) =>
        recordP8Pass(store, { live: true, launches: 2, planned: true, crankWallets: [CRANK], ...extra }, at);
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
        recordP8Pass(store, { live: true, launches: 2, planned: false, crankWallets: [CRANK] }, late);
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
    assert.match(source, /if \(!lane\) \{ recordP8Pass\(store, \{ [^}]*stall: "no-idle-lane", crankWallets \}\); return; \}/);
    assert.match(source, /underfunded \? \{ stall: "underfunded" as const \}/);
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
