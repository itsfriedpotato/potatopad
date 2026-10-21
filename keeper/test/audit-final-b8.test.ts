/** P9 audit final, phase 2, run B8: the keeper's last fixes before the Potato hand-off. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/core/store/index.ts';
import { _clearRegisteredSecrets, createLogger, safeUrl, withoutUrls } from '../src/core/log/index.ts';
import { alertPayloadJson } from '../src/core/alerts/index.ts';
import { registerUrlSecrets } from '../src/core/config/index.ts';
import { IncompleteError } from '../src/core/cutover/shadow.ts';
import type { ChainReader } from '../src/core/cutover/shadow.ts';
import { main as cutoverMain } from '../scripts/cutover-compare.ts';
import { allowedRpcUrls } from '../scripts/rpc-env.ts';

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
