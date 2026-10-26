/** P9 audit final, phase 2, run B8: the keeper's last fixes before the Potato hand-off. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Store } from '../src/core/store/index.ts';
import { _clearRegisteredSecrets, createLogger, safeUrl, withoutUrls } from '../src/core/log/index.ts';
import { alertPayloadJson } from '../src/core/alerts/index.ts';
import { loadConfig, registerUrlSecrets } from '../src/core/config/index.ts';
import { childEnvironment, HolderEnvironmentError } from '../src/core/supervisor/environment.ts';
import { IncompleteError } from '../src/core/cutover/shadow.ts';
import type { ChainReader } from '../src/core/cutover/shadow.ts';
import { main as cutoverMain } from '../scripts/cutover-compare.ts';
import { allowedRpcUrls } from '../scripts/rpc-env.ts';
import { P8_PASS_STALE_MS, p8CutoverReadiness, recordP8Pass } from '../src/modules/p8/operations.ts';

const PAID = 'https://paid-node.example.com/SECRETKEY0123456789';

// ---------------------------------------------------------------- item 2: cutover-compare and allowedRpcUrls
test('B8 item 2 (B3 #4): cutover-compare scrubs its report and its failure message', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gk-b8-cutover-'));
    _clearRegisteredSecrets();
    try {
        registerUrlSecrets([PAID]);
        const path = join(dir, 'state.sqlite');
        Store.open(path).close();
        const out: string[] = [], err: string[] = [];
        const io = { out: (s: string) => out.push(s), err: (s: string) => err.push(s) };
        // An endpoint error quoting the URL ends up in the report's "incomplete" list.
        const chain = { async head() { throw new IncompleteError(`head: endpoint ${PAID} not served`); } } as unknown as ChainReader;
        const args = ['shadow', '--wallets', '0x' + '1'.repeat(40), '--from-block', '1', '--to-block', '2'];
        const code = await cutoverMain(args, { KEEPER_DB_PATH: path }, io, { chain, now: Date.now() });
        assert.equal(code, 3);
        assert.match(out.join(''), /"verdict": "incomplete"/);
        assert.ok(!out.join('').includes('SECRETKEY0123456789'), out.join(''));
        assert.match(out.join(''), /\[redacted\]/);
        // A failure message quoting it (here an fs error naming a --baseline path that carries the key) is scrubbed too.
        const bad = join(dir, 'SECRETKEY0123456789', 'shadow.json');
        assert.equal(await cutoverMain(['acceptance', '--since', '1', '--baseline', bad], { KEEPER_DB_PATH: path }, io), 1);
        assert.match(err.join(''), /^cutover-compare failed: ENOENT: .*\[redacted\]/);
        assert.ok(!err.join('').includes('SECRETKEY0123456789'), err.join(''));
    } finally {
        _clearRegisteredSecrets();
        rmSync(dir, { recursive: true, force: true });
    }
});

test('B8 item 2 (B3 #5): allowedRpcUrls names an unreadable operations file by error code, never its path', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gk-b8-ops-'));
    try {
        const missing = join(dir, 'private-dir', 'operations.json');
        let message = '';
        assert.throws(() => allowedRpcUrls({ KEEPER_RPC_URLS: 'https://rpc.mainnet.arc.io', KEEPER_OPERATIONS_FILE: missing }),
            (e: Error) => { message = e.message; return true; });
        assert.equal(message, 'KEEPER_OPERATIONS_FILE cannot be read (ENOENT)');
        assert.ok(!message.includes(dir));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------- item 3: AF-129, URLs in log lines
test('B8 item 3 (AF-129): every URL in a log line is reduced to scheme and host by safeUrl, registered or not', () => {
    _clearRegisteredSecrets();
    try {
        registerUrlSecrets([PAID]);
        const lines: string[] = [];
        const log = createLogger({ sink: l => lines.push(l), base: { endpoint: 'https://base.example.org/v1/BASEKEY12345' } });
        const err = new Error('fetch https://unregistered.example.net/v2/PATHKEY98765?apikey=QUERYKEY4567 failed');
        log.error('call to https://msg.example.com/MSGKEY123456 failed', { url: PAID, nested: { list: ['wss://ws.example.io/WSKEY7654321'] }, err,
            token: '0x' + '1'.repeat(40), amount: 123n, label: 'endpoint[0] rpc.mainnet.arc.io' });
        const line = lines[0]!;
        for (const key of ['SECRETKEY0123456789', 'BASEKEY12345', 'PATHKEY98765', 'QUERYKEY4567', 'MSGKEY123456', 'WSKEY7654321', '/v1/', '/v2/'])
            assert.ok(!line.includes(key), `${key} in ${line}`);
        const rec = JSON.parse(line) as Record<string, any>;
        assert.equal(rec.msg, 'call to https://msg.example.com/… failed');
        assert.equal(rec.endpoint, 'https://base.example.org/…');
        assert.equal(rec.nested.list[0], 'wss://ws.example.io/…');
        assert.match(rec.err.message, /^fetch https:\/\/unregistered\.example\.net\/… failed$/);
        // Kept: a registered URL is already [redacted] whole; addresses, amounts and labels are untouched.
        assert.equal(rec.url, '[redacted]');
        assert.equal(rec.token, '0x' + '1'.repeat(40));
        assert.equal(rec.amount, '123');
        assert.equal(rec.label, 'endpoint[0] rpc.mainnet.arc.io');
        // A stack frame's file: URL (a local module path, no host or key) is kept, so stacks stay readable.
        assert.equal(withoutUrls('at f (file:///app/src/core/x.ts:1:2)'), 'at f (file:///app/src/core/x.ts:1:2)');
        // The same rule as stored alert payloads (run B7): one function.
        assert.equal(alertPayloadJson({ u: 'https://h.example.com/K?x=1' }), JSON.stringify({ u: 'https://h.example.com/…' }));
        assert.equal(withoutUrls('https://h.example.com/K?x=1'), safeUrl('https://h.example.com/K?x=1'));
    } finally {
        _clearRegisteredSecrets();
    }
});

// ---------------------------------------------------------------- item 4: keystore identity
/** The shape Foundry 1.7.1's `cast wallet new` writes (checked in run B8): crypto, id, version, and no address. */
const FOUNDRY_KEYSTORE = (id: string) => JSON.stringify({ crypto: { cipher: 'aes-128-ctr', cipherparams: { iv: '00'.repeat(16) }, ciphertext: '11'.repeat(32),
    kdf: 'scrypt', kdfparams: { dklen: 32, n: 8192, p: 1, r: 8, salt: '22'.repeat(32) }, mac: '33'.repeat(32) }, id, version: 3 });

test('B8 item 4 (B6 #1): crank and holder keystore paths are compared by realpath, so a symlink is the same keystore', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gk-b8-real-'));
    try {
        const crank = join(dir, 'keys', 'crank01'), holder = join(dir, 'keys', 'holder01');
        mkdirSync(join(dir, 'keys'));
        writeFileSync(crank, FOUNDRY_KEYSTORE('a')); writeFileSync(holder, FOUNDRY_KEYSTORE('b'));
        symlinkSync(crank, join(dir, 'alias-file'));
        symlinkSync(join(dir, 'keys'), join(dir, 'alias-dir'));
        const env = { KEEPER_SEND: '1', KEEPER_KEYSTORES: crank, KEEPER_HOLDER_PASSWORD_FILE: join(dir, 'holder-password') };
        // Distinct files: accepted, and the holder gets only its own list.
        assert.equal(childEnvironment('holder', { ...env, KEEPER_HOLDER_KEYSTORES: holder }).KEEPER_KEYSTORES, holder);
        // A symlink to the crank's file, or the file reached through a symlinked directory: path.resolve saw two paths.
        for (const alias of [join(dir, 'alias-file'), join(dir, 'alias-dir', 'crank01')]) {
            assert.notEqual(resolve(alias), resolve(crank));
            assert.throws(() => childEnvironment('holder', { ...env, KEEPER_HOLDER_KEYSTORES: `${holder},${alias}` }),
                (e: Error) => e instanceof HolderEnvironmentError && /must be separate/.test(e.message));
        }
        // A path that does not exist yet still compares by its resolved form.
        assert.throws(() => childEnvironment('holder', { ...env, KEEPER_KEYSTORES: join(dir, 'missing'), KEEPER_HOLDER_KEYSTORES: join(dir, 'keys', '..', 'missing') }), HolderEnvironmentError);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('B8 item 4 (B6 #5): cast wallet new (Foundry 1.7.1) writes no address, so an address-less keystore is accepted and compared by path', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gk-b8-noaddr-'));
    try {
        const k1 = join(dir, 'crank01'), k2 = join(dir, 'crank02'), pass = join(dir, 'password');
        // Same bytes in two files: with no address field nothing ties them, and both are accepted until opened.
        writeFileSync(k1, FOUNDRY_KEYSTORE('same')); writeFileSync(k2, FOUNDRY_KEYSTORE('same')); writeFileSync(pass, 'synthetic');
        symlinkSync(k1, join(dir, 'alias'));
        const env = { KEEPER_CHAIN_ID: '5042', KEEPER_DB_PATH: join(dir, 'state.sqlite'), KEEPER_RPC_URLS: 'https://rpc.mainnet.arc.io', KEEPER_RPC_SEND_URLS: 'https://rpc.mainnet.arc.io', KEEPER_SEND: '0',
            KEEPER_PASSWORD_FILE: pass, KEEPER_MAX_GAS: '3000000', KEEPER_MAX_GAS_PRICE_WEI: '1000000000000' };
        assert.deepEqual(loadConfig({ ...env, KEEPER_KEYSTORES: `${k1},${k2}` }).sender?.keystores, [k1, k2]);
        // By path (realpath): the same file under two names is refused, address or not.
        assert.throws(() => loadConfig({ ...env, KEEPER_KEYSTORES: `${k1},${join(dir, 'alias')}` }), /same file: one key, one lane/);
        // A keystore that states an address is still compared by it.
        const withAddress = (f: string) => writeFileSync(f, JSON.stringify({ ...JSON.parse(FOUNDRY_KEYSTORE('x')), address: '1'.repeat(40) }));
        withAddress(k1); withAddress(k2);
        assert.throws(() => loadConfig({ ...env, KEEPER_KEYSTORES: `${k1},${k2}` }), /hold the same address/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------- item 5 #3: a P8 send pending past 120 s
test('B8 item 5 (B5 #3): a P8 send settling past 120 s still blocks the preflight, named as settling, not "no P8 transaction can go out"', () => {
    const store = Store.open(':memory:'), t = 9_000_000, CRANK = '0x' + 'c'.repeat(40);
    try {
        const A = '0x' + 'a'.repeat(40);
        recordP8Pass(store, { live: true, known: [A], planned: A, crankWallets: [CRANK] }, t);
        // Every crank lane settling our own P8 send (what the crank records when p8LanesSettling holds), past 120 s.
        const at = t + P8_PASS_STALE_MS + 30_000;
        assert.equal(recordP8Pass(store, { live: true, known: [A], planned: false, settling: true, crankWallets: [CRANK] }, at).settling, true);
        let r = p8CutoverReadiness(store, at);
        assert.equal(r.oldKeeperStoppable, false);
        assert.equal(r.p8!.lastPlannedAt, t);
        assert.match(r.reasons.join(' '), /planned 150 s ago and every crank lane is still settling its P8 send/);
        assert.doesNotMatch(r.reasons.join(' '), /no P8 transaction can go out/);
        // A tick that is neither (a stall) keeps the old wording.
        recordP8Pass(store, { live: true, known: [A], planned: false, stall: 'no-idle-lane', crankWallets: [CRANK] }, at + 1);
        r = p8CutoverReadiness(store, at + 1);
        assert.equal(r.p8!.settling, false);
        assert.match(r.reasons.join(' '), /no P8 transaction can go out/);
        // A tick that plans clears it.
        recordP8Pass(store, { live: true, known: [A], planned: A, crankWallets: [CRANK] }, at + 2);
        assert.equal(p8CutoverReadiness(store, at + 2).oldKeeperStoppable, true);
    } finally { store.close(); }
});
