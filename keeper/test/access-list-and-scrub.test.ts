/** Day-one D1 item 11: eth_createAccessList degrade, RPC token/URL scrubbing, and config-file alerts. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GasPlanner, GasRefusal } from '../src/core/gas/index.ts';
import { DeterministicRpcError, ExecutionRevert } from '../src/core/rpc/errors.ts';
import { loadConfig } from '../src/core/config/index.ts';
import { scrub, _clearRegisteredSecrets } from '../src/core/log/index.ts';
import { readConfigFile } from '../src/core/supervisor/config.ts';
import { Store } from '../src/core/store/index.ts';
import { nullLogger } from '../src/core/log/index.ts';

const addr = '0x' + '99'.repeat(20);
const call = { from: addr, to: addr, data: '0x' as const, value: 0n };
const limits = { maxGas: 10_000_000n, maxGasPriceWei: 10n, marginPct: 100, headroomPct: 100, balanceFloorWei: 0n };
const unsupported = () => new DeterministicRpcError('eth_createAccessList', 'unsupported', -32601, []);

test('item 11a: GasPlanner degrades to a padded eth_estimateGas when eth_createAccessList is unsupported', async () => {
    const seen: string[] = [];
    let degraded = 0;
    const rpc = { async request<T>(method: string): Promise<T> {
        seen.push(method);
        if (method === 'eth_call') return '0x' as T;
        if (method === 'eth_createAccessList') throw unsupported();
        if (method === 'eth_estimateGas') return '0x' + (100_000n).toString(16) as T;
        throw new Error('unexpected ' + method);
    } };
    const gas = new GasPlanner(rpc, limits, { onAccessListUnsupported: () => { degraded++; } });
    const sim = await gas.simulation(call);
    assert.equal(sim.net, 100_000n);
    assert.equal(sim.grossLegacyBound, 150_000n, '1.5x padding without the EIP-2930 warm-list correction');
    assert.equal(degraded, 1, 'degrade reported exactly once');
    // A second call skips eth_createAccessList entirely (the once-flag) and still reports the degrade only once.
    seen.length = 0;
    await gas.simulation(call);
    assert.equal(seen.includes('eth_createAccessList'), false, 'no repeated -32601 after the first degrade');
    assert.equal(degraded, 1);
});

test('item 11a: a reverting eth_estimateGas fallback surfaces as a gas refusal, not a crash', async () => {
    const rpc = { async request<T>(method: string): Promise<T> {
        if (method === 'eth_call') return '0x' as T;
        if (method === 'eth_createAccessList') throw unsupported();
        throw new ExecutionRevert('ep', 3, 'reverted', '0x');
    } };
    await assert.rejects(new GasPlanner(rpc, limits).simulation(call), (e) => e instanceof GasRefusal && e.reason === 'simulated-revert');
});

test('item 11a: supports() === false uses eth_estimateGas without even trying eth_createAccessList', async () => {
    const seen: string[] = [];
    const rpc = { supports: (m: string) => m !== 'eth_createAccessList', async request<T>(method: string): Promise<T> {
        seen.push(method);
        if (method === 'eth_call') return '0x' as T;
        if (method === 'eth_estimateGas') return '0x' + (50_000n).toString(16) as T;
        throw new Error('unexpected ' + method);
    } };
    const sim = await new GasPlanner(rpc, limits).simulation(call);
    assert.equal(sim.grossLegacyBound, 75_000n);
    assert.equal(seen.includes('eth_createAccessList'), false);
});

test('item 11b: loadConfig registers RPC URLs and their token segments so scrub() redacts them everywhere', () => {
    _clearRegisteredSecrets();
    const token = 'SuperSecretApiKey1234567890';
    const url = `https://rpc.example.com/v2/${token}?auth=anotherlongsecrettoken99`;
    loadConfig({ KEEPER_DB_PATH: '/tmp/x.sqlite', KEEPER_RPC_URLS: url, KEEPER_CHAIN_ID: '5042' } as unknown as NodeJS.ProcessEnv);
    const line = `rpc call failed against ${url} (token ${token})`;
    const cleaned = scrub(line);
    assert.equal(cleaned.includes(token), false, 'the path API key is scrubbed');
    assert.equal(cleaned.includes('anotherlongsecrettoken99'), false, 'the query token is scrubbed');
    assert.equal(cleaned.includes(url), false, 'the full URL is scrubbed');
});

test('item 11c: readConfigFile alerts on an unreadable or invalid config file, and clears on a good read', () => {
    const s = Store.open(':memory:');
    const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
    const fired = () => s.db.get<{ severity: string }>("SELECT severity FROM alerts WHERE key='config-invalid:thing' AND state='firing'");

    assert.throws(() => readConfigFile(s, nullLogger, 'thing', join(dir, 'missing.json'), JSON.parse));
    assert.equal(fired()?.severity, 'critical', 'unreadable file alerts');

    const bad = join(dir, 'bad.json'); writeFileSync(bad, '{ not json');
    assert.throws(() => readConfigFile(s, nullLogger, 'thing', bad, JSON.parse));
    assert.equal(fired()?.severity, 'critical', 'invalid file alerts');

    const good = join(dir, 'good.json'); writeFileSync(good, '{"ok":true}');
    const parsed = readConfigFile<{ ok: boolean }>(s, nullLogger, 'thing', good, JSON.parse);
    assert.equal(parsed.ok, true);
    assert.equal(fired(), undefined, 'a good read resolves the alert');
    s.close();
});
