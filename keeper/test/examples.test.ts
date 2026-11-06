/**
 * Run B8 item 7: every shipped example loads through the keeper's own validators, so the examples Potato copies
 * cannot go stale. Copies go to a temporary directory; the examples themselves are read only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { checkHandoff } from '../scripts/handoff-check.ts';
import { loadConfig } from '../src/core/config/index.ts';
import { operationsConfig, validateWebhook } from '../src/core/supervisor/config.ts';
import { SendControl } from '../src/core/supervisor/send-control.ts';
import { holderPolicy } from '../src/modules/holders/runtime.ts';
import { ledgerPolicy } from '../src/modules/ledger/runtime.ts';
import { p8Config } from '../src/modules/p8/config.ts';
import { parseTwapGuard } from '../src/modules/p9/monitor-twap-guard.ts';
import { ADDON_MAX_DEV_TICKS, ADDON_REF_BLOCKS, ADDON_SKIP_RUN_ALERT, parseAddonConfig } from '../src/modules/p9/addon.ts';
import { parseAddonMonitor } from '../src/modules/p9/monitor-addon.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const ex = (path: string) => join(root, path);
const SEND_MODULES = ['p6p7', 'p8', 'p9', 'ops', 'holders', 'addon'];

test('B8 item 7: the examples are the complete set the docs name', () => {
    const shipped = [...readdirSync(ex('deploy')).filter(f => f.endsWith('.example')).map(f => `deploy/${f}`),
        ...readdirSync(ex('config/modules')).filter(f => f.endsWith('.example')).map(f => `config/modules/${f}`)].sort();
    assert.deepEqual(shipped, ['config/modules/p6p7.yaml.example', 'config/modules/p8.yaml.example', 'config/modules/p9.yaml.example',
        'deploy/holders.json.example', 'deploy/ledger.json.example', 'deploy/operations.json.example', 'deploy/p9-monitor.json.example',
        'deploy/send.json.example', 'deploy/webhook-discord.json.example', 'deploy/webhook-telegram.json.example']);
    const doc = readFileSync(ex('deploy/EXAMPLES.md'), 'utf8');
    for (const f of shipped) assert.ok(doc.includes(`\`${f}\``), `deploy/EXAMPLES.md names ${f}`);
});

test('B8 item 7: every example loads through the real validators, and a host built from them passes handoff-check', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gk-examples-'));
    try {
        const modules = join(dir, 'modules');
        mkdirSync(modules);
        for (const m of ['p6p7', 'p8', 'p9']) copyFileSync(ex(`config/modules/${m}.yaml.example`), join(modules, `${m}.yaml`));
        const file = (name: string, from: string) => { const to = join(dir, name); copyFileSync(ex(from), to); return to; };
        const token = join(dir, 'api-token');
        writeFileSync(token, 'a'.repeat(32));
        const ops = JSON.parse(readFileSync(ex('deploy/operations.json.example'), 'utf8')) as Record<string, unknown>;
        // The example's own layout, re-pointed at the copies; every optional file the examples cover is added.
        Object.assign(ops, { apiTokenFile: token, webhookFile: file('webhook.json', 'deploy/webhook-telegram.json.example'),
            sendControlFile: file('send.json', 'deploy/send.json.example'), p9MonitorFile: file('p9-monitor.json', 'deploy/p9-monitor.json.example'),
            holderFile: file('holders.json', 'deploy/holders.json.example'), ledgerFile: file('ledger.json', 'deploy/ledger.json.example'),
            // The example's inventory is empty (the first run's); the P9 module needs one keeper wallet once it is on.
            wallets: [{ address: '0x0000000000000000000000000000000000000c01', role: 'crank', gasFloorWei: '0' }] });
        const operations = join(dir, 'operations.json');
        writeFileSync(operations, JSON.stringify(ops));
        // The examples' paid-node host is accepted only because operations.json pins it (AF-26b).
        assert.deepEqual(operationsConfig(ex('deploy/operations.json.example')).rpc?.paidNodeHosts, ['paid-node.example.com']);
        const env: NodeJS.ProcessEnv = { KEEPER_CHAIN_ID: '5042', KEEPER_DB_PATH: join(dir, 'state.sqlite'), KEEPER_SEND: '0',
            KEEPER_RPC_URLS: 'https://rpc.mainnet.arc.io,https://paid-node.example.com/SYNTHETIC', KEEPER_MODULES_DIR: modules, KEEPER_OPERATIONS_FILE: operations };
        // Modules: loadConfig, then each module's own validator (handoff-check runs the P9 runtime, the monitor and p8Config).
        const cfg = loadConfig(env);
        assert.deepEqual(Object.keys(cfg.modules).sort(), ['p6p7', 'p8', 'p9']);
        assert.equal(p8Config(cfg.modules.p8!.params).failover.enabled, false);
        assert.deepEqual((cfg.modules.p9!.params as { bondRefresh: unknown }).bondRefresh, { enabled: false }, 'bond refresh off');
        // The P9 monitor's twapGuard band is set (no default, AF-29).
        const monitorExample = JSON.parse(readFileSync(ex('deploy/p9-monitor.json.example'), 'utf8')) as Record<string, unknown>;
        assert.deepEqual(parseTwapGuard(monitorExample.twapGuard)?.band, { warnBps: 200, criticalBps: 500 });
        // Run B11 item 5: the production price venues (Arc's v3 and Aerodrome CL factories with their tiers, the v4 PoolManager)
        // and the route-monitor keys at their defaults; the v4 reader placeholder is bound to that manager.
        assert.deepEqual(monitorExample.priceFactories, [
            { factory: '0xf0db7b58379503491d857dB50AC9ece64c653918', kind: 'v3', tiers: [100, 500, 3000, 10000] },
            { factory: '0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03', kind: 'cl', tiers: [1, 10, 50, 100, 200, 2000] },
            // Run B15 item 1: Aero's full-launch CL factory (contracts AF-255, AF-290), a second `cl` entry; no new reader binding.
            { factory: '0x7F83235643181E440433400a027618Cd50879751', kind: 'cl', tiers: [1, 10, 50, 100, 150, 200, 250] },
            // Run B12 item 1: the v4 stream starts at the PoolManager's first block on Arc (1,948,056), not at deploymentBlock.
            { kind: 'v4', manager: '0x8366a39CC670B4001A1121B8F6A443A643e40951', v4FromBlock: '1948056' }]);
        assert.deepEqual([monitorExample.warnRatio, monitorExample.routeThinUsd, monitorExample.routeCheckBlocks], [1.5, 30000, 600]);
        assert.deepEqual((monitorExample.readers as Record<string, unknown>)['0x0000000000000000000000000000000000000932'], { mode: 'v4', manager: '0x8366a39CC670B4001A1121B8F6A443A643e40951' });
        // Run B18 item 4: the add-on: off in every example, and each block is what the validators accept. p9.yaml's is a comment
        // (uncommented here, through the real parser); the monitor file's is present with enabled false (JSON has no comments).
        assert.equal((cfg.modules.p9!.params as { addon?: unknown }).addon, undefined, 'p9.yaml: the addon block is commented');
        const p9Text = readFileSync(ex('config/modules/p9.yaml.example'), 'utf8');
        const block = p9Text.split('\n').filter(l => /^  # {1,}/.test(l) && /^  # (addon:|  (recorder|keeper|feeds|fromBlock|maxDevTicks|pokeSkipRunAlert|refBlocks):)/.test(l)).map(l => l.replace(/^  # /, ''));
        assert.equal(block.length, 8, 'the block, whole');
        const uncommented = parseAddonConfig((parse(block.join('\n')) as { addon: unknown }).addon)!;
        assert.deepEqual([uncommented.feeds, uncommented.maxDevTicks, uncommented.pokeSkipRunAlert, uncommented.refBlocks], ['all', ADDON_MAX_DEV_TICKS, ADDON_SKIP_RUN_ALERT, ADDON_REF_BLOCKS], 'the commented values are the defaults');
        const addonMonitor = parseAddonMonitor(monitorExample.addon)!;
        assert.deepEqual([addonMonitor.enabled, Object.keys(addonMonitor.m1Pools)], [false, []]);
        assert.deepEqual((monitorExample.readers as Record<string, unknown>)['0x0000000000000000000000000000000000000933'], { mode: 'recorded', recorder: '0x0000000000000000000000000000000000000941' });
        assert.deepEqual((monitorExample.readers as Record<string, unknown>)['0x0000000000000000000000000000000000000934'], { mode: 'safe', feed: '0x0000000000000000000000000000000000000942' });
        // The whole host, as the first SEND=0 run and the post-deploy gate check it.
        assert.equal(checkHandoff(env).send, false);
        const post = checkHandoff(env, 'post-deploy');
        assert.ok(Object.values(post.d1!).every(v => v === 'ok'), JSON.stringify(post.d1));
        // Webhooks: both channels.
        assert.equal(validateWebhook(JSON.parse(readFileSync(ex('deploy/webhook-telegram.json.example'), 'utf8'))).kind, 'telegram');
        assert.equal(validateWebhook(JSON.parse(readFileSync(ex('deploy/webhook-discord.json.example'), 'utf8'))).kind, 'discord');
        // Holder and ledger policies.
        assert.equal(Object.keys(holderPolicy(ex('deploy/holders.json.example')).p6p7FromBlock).length, 2);
        assert.equal(ledgerPolicy(ex('deploy/ledger.json.example')).legacy, false);
        // send.json: every module switch present and false (a missing key is not a switch-off).
        const send = JSON.parse(readFileSync(ex('deploy/send.json.example'), 'utf8')) as { send: boolean; modules: Record<string, boolean> };
        assert.equal(send.send, false);
        assert.deepEqual(Object.keys(send.modules).sort(), [...SEND_MODULES].sort());
        assert.ok(Object.values(send.modules).every(v => v === false));
        const control = new SendControl(ops.sendControlFile as string, { ...env, KEEPER_SEND: '1' });
        writeFileSync(ops.sendControlFile as string, JSON.stringify({ ...send, send: true }));
        for (const m of SEND_MODULES) assert.equal(control.closedReason(m), `send.json modules.${m} is false`, m);
        // The YAML examples parse as YAML with only the three module keys.
        for (const m of ['p6p7', 'p8', 'p9']) assert.deepEqual(Object.keys(parse(readFileSync(ex(`config/modules/${m}.yaml.example`), 'utf8'))).sort(), ['mode', 'params', 'send']);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
