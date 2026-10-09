/** Day-one D1 item 7: make silent stops loud — bootstrap SEND=0 alerts to Telegram; direct notify works. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notifyDirect } from '../src/core/alerts/engine.ts';
import type { Webhook } from '../src/core/alerts/engine.ts';
import { runBootstrap, BOOTSTRAP_ALERT } from '../src/core/supervisor/bootstrap.ts';
import { nullLogger } from '../src/core/log/index.ts';

const telegram: Webhook = { kind: 'telegram', url: 'https://api.telegram.org/bot123:abc/sendMessage', chatId: '-1001234567890' };
const discord: Webhook = { kind: 'discord', url: 'https://discord.com/api/webhooks/1/token' };

test('notifyDirect posts a Telegram {chat_id,text}; a Telegram ok:false is a failure the caller sees', async () => {
    let body: Record<string, unknown> | undefined;
    const ok: typeof fetch = async (_u, init) => { body = JSON.parse(String(init!.body)); return new Response('{"ok":true}'); };
    await notifyDirect(telegram, 'hello', ok);
    assert.equal(body!.chat_id, '-1001234567890');
    assert.equal(body!.text, 'hello');
    await assert.rejects(notifyDirect(telegram, 'x', async () => new Response('{"ok":false}')), /HTTP/);
});

test('notifyDirect posts Discord content with mentions suppressed', async () => {
    let body: Record<string, unknown> | undefined;
    const send: typeof fetch = async (_u, init) => { body = JSON.parse(String(init!.body)); return new Response(null, { status: 204 }); };
    await notifyDirect(discord, '@everyone', send);
    assert.equal(body!.content, '@everyone');
    assert.deepEqual((body!.allowed_mentions as { parse: string[] }).parse, []);
    assert.equal('chat_id' in body!, false);
});

test('bootstrap mode alerts through the configured channel that SEND is forced to 0', async () => {
    const calls: string[] = [];
    const ac = new AbortController(); ac.abort();  // run exactly one check, then return
    await runBootstrap({ KEEPER_BOOTSTRAP: '0', KEEPER_CHAIN_ID: '5042' } as NodeJS.ProcessEnv,
        { signal: ac.signal, log: nullLogger, notify: (m) => { calls.push(m); } });
    assert.equal(calls.length, 1, 'bootstrap raises the stop once through the channel');
    assert.match(calls[0]!, /SEND is forced to 0/);
    assert.equal(calls[0], BOOTSTRAP_ALERT);
});

test('bootstrap stays up even when the channel notify throws (the log is the remaining channel)', async () => {
    const ac = new AbortController(); ac.abort();
    await runBootstrap({ KEEPER_BOOTSTRAP: '1' } as NodeJS.ProcessEnv,
        { signal: ac.signal, log: nullLogger, notify: async () => { throw new Error('telegram down'); } });
    // no throw: a dead channel does not take down bootstrap.
});
