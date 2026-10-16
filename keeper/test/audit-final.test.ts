/** P9 audit final changes (docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md, scope final M 2026-10-16): keeper rows. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/core/store/index.ts';
import { nullLogger } from '../src/core/log/index.ts';
import { SendControl, HOLDER_P9_GATE_ALERT } from '../src/core/supervisor/send-control.ts';
import { checkHolderP9Gate, holderGate } from '../src/modules/holders/control.ts';
import { raiseAlert, resolveAlert } from '../src/core/alerts/index.ts';
import { recordP8Pass, p8CutoverReadiness, P8_PASS_STALE_MS } from '../src/modules/p8/operations.ts';
import { cutoverCompare } from '../scripts/cutover-compare.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
// Loopback port 9 refuses: a startup delivery attempt fails at once and nothing leaves the machine.
const BOT = 'https://127.0.0.1:9/bot123:SECRET/sendMessage';
const dir = (tag: string) => mkdtempSync(join(tmpdir(), `keeper-af-${tag}-`));
const firing = (store: Store, key: string) => store.db.get<{ severity: string; payload: string }>("SELECT severity,payload FROM alerts WHERE key=? AND state='firing'", key);

/** A real SendControl over a temporary send.json; the p9 module is CRANK so only send.json decides. */
function control(holderOwnsP9: boolean) {
    const d = dir('ctl'), file = join(d, 'send.json'), modules = join(d, 'modules');
    mkdirSync(modules);
    writeFileSync(join(modules, 'p9.yaml'), 'mode: CRANK\nsend: true\nparams: {}\n');
    const env = { KEEPER_DB_PATH: join(d, 'state.sqlite'), KEEPER_RPC_URLS: 'https://rpc.example', KEEPER_SEND: '1', KEEPER_MODULES_DIR: modules };
    return { d, control: new SendControl(file, env, holderOwnsP9), set: (v: unknown) => writeFileSync(file, JSON.stringify(v)) };
}

// ---------------------------------------------------------------- AF-22

test('AF-22: holder policy p9 true with send.json p9 on and holders off is refused (startup and reload), critical; every other combination passes', () => {
    const c = control(true), store = Store.open(':memory:');
    try {
        c.set({ send: true, modules: { p9: true, holders: false } });
        assert.match(c.control.holderP9Conflict()!, /holders not true/);
        assert.ok(checkHolderP9Gate(store, nullLogger, c.control, 'startup'));
        const alert = firing(store, HOLDER_P9_GATE_ALERT);
        assert.equal(alert?.severity, 'critical');
        assert.equal(JSON.parse(alert!.payload).at, 'startup');
        // A reload is refused the same way: P9 sending is closed and says why (RA-K-1 names it per waiting nonce).
        assert.equal(c.control.allowed('p9'), false);
        assert.match(c.control.closedReason('p9')!, /AF-22/);
        assert.equal(c.control.allowed('p6p7'), false, 'p6p7 key absent: closed for its own reason');
        c.set({ send: true, modules: { p9: true } });
        assert.ok(c.control.holderP9Conflict(), 'a missing holders key is off too');
        c.set({ send: false, modules: { p9: true, holders: false } });
        assert.ok(c.control.holderP9Conflict(), 'the combination is wrong whatever the global switch says');
        // Fixed: holders on (the holder lane pushes P9 dividends), or P9 off. The alert resolves on the next check.
        c.set({ send: true, modules: { p9: true, holders: true } });
        assert.equal(c.control.holderP9Conflict(), null);
        assert.equal(c.control.allowed('p9'), true);
        assert.equal(holderGate(c.control, true, 'p9'), true, 'the holder lane can push P9 dividends');
        assert.equal(checkHolderP9Gate(store, nullLogger, c.control, 'reload'), null);
        assert.equal(firing(store, HOLDER_P9_GATE_ALERT), undefined, 'resolved');
        c.set({ send: true, modules: { p9: false, holders: false } });
        assert.equal(c.control.holderP9Conflict(), null, 'P9 off: nothing is silently dropped');
        // The SEND=0 first start (HANDOFF step 3.1: send.json all false) stays valid.
        c.set({ send: false, modules: { p6p7: false, p9: false, ops: false } });
        assert.equal(c.control.holderP9Conflict(), null);
        // An unreadable send.json is not this conflict (module-switch-unread and module-gated cover it).
        writeFileSync(join(c.d, 'send.json'), '{');
        assert.equal(c.control.holderP9Conflict(), null);
        // Policy p9 false: the crank pushes P9 dividends itself, so holders off is fine.
        const own = control(false);
        own.set({ send: true, modules: { p9: true, holders: false } });
        assert.equal(own.control.holderP9Conflict(), null);
        assert.equal(own.control.allowed('p9'), true);
        rmSync(own.d, { recursive: true, force: true });
    } finally { store.close(); rmSync(c.d, { recursive: true, force: true }); }
});

/** A monitor-only host layout: SEND=0, p6p7 MONITOR, p9 `p9Mode`, a holder file owning P9, a valid webhook. */
function host(sendJson: unknown, p9Mode = 'OFF') {
    const d = dir('host'), modules = join(d, 'modules'), ops = join(d, 'operations.json');
    mkdirSync(modules);
    writeFileSync(join(d, 'api-token'), 'a'.repeat(32));
    writeFileSync(join(d, 'send.json'), JSON.stringify(sendJson));
    writeFileSync(join(d, 'webhook.json'), JSON.stringify({ kind: 'telegram', url: BOT, chatId: '-100123' }));
    writeFileSync(join(d, 'holders.json'), JSON.stringify({ p6p7FromBlock: {}, p9: true, intervalMs: 1000, scanSpan: 100 }));
    writeFileSync(join(modules, 'p6p7.yaml'), 'mode: MONITOR\nsend: false\nparams: {}\n');
    writeFileSync(join(modules, 'p9.yaml'), `mode: ${p9Mode}\nsend: false\nparams: {}\n`);
    writeFileSync(ops, JSON.stringify({ apiTokenFile: join(d, 'api-token'), port: 8787, wallets: [], sendControlFile: join(d, 'send.json'), webhookFile: join(d, 'webhook.json'), holderFile: join(d, 'holders.json') }));
    const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, KEEPER_CHAIN_ID: '5042', KEEPER_DB_PATH: join(d, 'state.sqlite'), KEEPER_SEND: '0',
        KEEPER_RPC_URLS: 'https://example.invalid', KEEPER_MODULES_DIR: modules, KEEPER_OPERATIONS_FILE: ops };
    return { d, env, run: (proc: string) => spawnSync(process.execPath, [join(root, 'src/processes', proc)], { env, encoding: 'utf8', timeout: 30_000 }) };
}

test('AF-22: the crank and the holder process refuse to start on the combination, before any RPC call, with the critical alert stored', () => {
    // The holder process needs the p9 module on (holder P9 policy); the crank refuses before it would build it.
    for (const [proc, p9Mode] of [['crank.ts', 'OFF'], ['holder.ts', 'MONITOR']] as const) {
        const h = host({ send: true, modules: { p9: true, holders: false } }, p9Mode);
        try {
            const r = h.run(proc);
            assert.notEqual(r.status, 0, `${proc} refused`);
            assert.match(r.stderr, /holder policy p9 true with send\.json holders off \(AF-22/);
            assert.ok(!r.stderr.includes('SECRET') && !r.stdout.includes('SECRET'), 'the bot token is never printed');
            const store = Store.open(h.env.KEEPER_DB_PATH!);
            assert.equal(firing(store, HOLDER_P9_GATE_ALERT)?.severity, 'critical');
            store.close();
        } finally { rmSync(h.d, { recursive: true, force: true }); }
    }
});

// ---------------------------------------------------------------- AF-24

test('AF-24: a monitor-only crank (KEEPER_SEND=0, modules MONITOR) refuses to start without a webhook, and with an invalid one', () => {
    const h = host({ send: false, modules: { p6p7: false, p9: false, ops: false } });
    try {
        const ops = join(h.d, 'operations.json'), base = { apiTokenFile: join(h.d, 'api-token'), port: 8787, wallets: [], sendControlFile: join(h.d, 'send.json') };
        writeFileSync(ops, JSON.stringify(base));
        const refused = h.run('crank.ts');
        assert.notEqual(refused.status, 0);
        assert.match(refused.stderr, /every keeper mode requires an alert channel \(AF-24\)/);
        // An invalid webhook is refused too (H-1), naming the field and never the token.
        writeFileSync(join(h.d, 'webhook.json'), JSON.stringify({ kind: 'telegram', url: BOT }));
        writeFileSync(ops, JSON.stringify({ ...base, webhookFile: join(h.d, 'webhook.json') }));
        const invalid = h.run('crank.ts');
        assert.match(invalid.stderr, /telegram requires chatId/);
        assert.ok(!invalid.stderr.includes('SECRET'));
    } finally { rmSync(h.d, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- AF-25

test('AF-25: the old keeper is stoppable only after the P8 failover crank is live for a full pass, not module-gated, and fresh', () => {
    const store = Store.open(':memory:'), t = 1_000_000;
    try {
        assert.equal(p8CutoverReadiness(store, t).oldKeeperStoppable, false, 'nothing recorded: the GK never ran P8');
        recordP8Pass(store, { live: false, reason: 'the P8 live gate is closed', launches: 3, planned: false }, t);
        assert.match(p8CutoverReadiness(store, t).reasons.join(' '), /not live: the P8 live gate is closed/);
        // Three known launches, planned one per tick with the gate open.
        recordP8Pass(store, { live: true, launches: 3, planned: true }, t + 1);
        recordP8Pass(store, { live: true, launches: 3, planned: false }, t + 2); // no idle lane: neither counts nor resets
        recordP8Pass(store, { live: true, launches: 3, planned: true }, t + 3);
        assert.match(p8CutoverReadiness(store, t + 3).reasons.join(' '), /2 of 3/);
        // A closed tick part-way restarts the pass.
        recordP8Pass(store, { live: false, reason: 'send.json modules.p8 is false', launches: 3, planned: false }, t + 4);
        for (let i = 0; i < 2; i++) recordP8Pass(store, { live: true, launches: 3, planned: true }, t + 5 + i);
        assert.equal(p8CutoverReadiness(store, t + 6).oldKeeperStoppable, false, 'the reset counts');
        recordP8Pass(store, { live: true, launches: 3, planned: true }, t + 7);
        const ready = p8CutoverReadiness(store, t + 7);
        assert.equal(ready.oldKeeperStoppable, true, ready.reasons.join('; '));
        assert.equal(ready.p8!.liveSince, t + 5);
        // A P8 nonce waiting behind a closed gate (RA-K-1's module-gated) is not live; another module's is irrelevant.
        raiseAlert(store, nullLogger, 'module-gated:5042:0xw:7', 'warn', { module: 'p6p7' }, t + 7);
        assert.equal(p8CutoverReadiness(store, t + 7).oldKeeperStoppable, true);
        raiseAlert(store, nullLogger, 'module-gated:5042:0xw:8', 'critical', { module: 'p8' }, t + 7);
        assert.match(p8CutoverReadiness(store, t + 7).reasons.join(' '), /module-gated:5042:0xw:8/);
        resolveAlert(store, 'module-gated:5042:0xw:8', t + 7);
        assert.equal(p8CutoverReadiness(store, t + 7).oldKeeperStoppable, true);
        // A record the crank stopped writing is not evidence.
        assert.match(p8CutoverReadiness(store, t + 7 + P8_PASS_STALE_MS + 1).reasons.join(' '), /not running/);
        // No known launch is not a pass.
        recordP8Pass(store, { live: true, launches: 0, planned: false }, t + 8);
        assert.match(p8CutoverReadiness(store, t + 8).reasons.join(' '), /no Portal 8 launch/);
    } finally { store.close(); }
});

test('AF-25: cutover-compare preflight reads the store read-only and exits 0 only when the old keeper is stoppable', async () => {
    const d = dir('pre'), path = join(d, 'keeper.sqlite'), t = 2_000_000;
    try {
        const store = Store.open(path);
        recordP8Pass(store, { live: true, launches: 1, planned: false }, t);
        store.close();
        const env = { KEEPER_DB_PATH: path };
        const no = await cutoverCompare(['preflight'], env, { chain: undefined as never, now: t + 1 });
        assert.equal(no.code, 2);
        assert.equal((no.report as { oldKeeperStoppable: boolean }).oldKeeperStoppable, false);
        const again = Store.open(path);
        recordP8Pass(again, { live: true, launches: 1, planned: true }, t + 2);
        again.close();
        const yes = await cutoverCompare(['preflight'], env, { chain: undefined as never, now: t + 3 });
        assert.equal(yes.code, 0);
        assert.equal((yes.report as { oldKeeperStoppable: boolean; tool: string }).oldKeeperStoppable, true);
        await assert.rejects(cutoverCompare(['preflight', '--x'], env), /Unknown option/);
    } finally { rmSync(d, { recursive: true, force: true }); }
});
