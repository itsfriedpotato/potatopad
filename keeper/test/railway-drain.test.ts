/** Day-one D1 item 10: the SIGTERM->SIGKILL drain grace is derived from RAILWAY_DEPLOYMENT_DRAINING_SECONDS. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drainStopMs, DEFAULT_DRAINING_SECONDS, DRAIN_MARGIN_MS } from '../src/core/supervisor/service.ts';

const env = (v?: string) => (v === undefined ? {} : { RAILWAY_DEPLOYMENT_DRAINING_SECONDS: v }) as NodeJS.ProcessEnv;

test('drain grace is the Railway window less a margin, so the supervisor kills children before Railway kills it', () => {
    // Railway's documented default is 30 s; children get 25 s to release leases.
    assert.equal(drainStopMs(env('30')), 30_000 - DRAIN_MARGIN_MS);
    assert.equal(drainStopMs(env('30')), 25_000);
    // Unset falls back to the same 30 s default.
    assert.equal(drainStopMs(env()), DEFAULT_DRAINING_SECONDS * 1_000 - DRAIN_MARGIN_MS);
    // A larger window gives children more time.
    assert.equal(drainStopMs(env('120')), 115_000);
});

test('the grace never drops below the margin, and invalid values fall back to the default', () => {
    // A tiny window would otherwise go negative; clamp to the margin so a SIGKILL timer still exists.
    assert.equal(drainStopMs(env('6')), DRAIN_MARGIN_MS);
    assert.equal(drainStopMs(env('1')), DRAIN_MARGIN_MS);
    // 0, non-numeric, or empty are not honored: use the default window.
    for (const bad of ['0', '', 'abc', '-5', '3.5']) assert.equal(drainStopMs(env(bad)), 25_000, `bad value ${JSON.stringify(bad)}`);
});
