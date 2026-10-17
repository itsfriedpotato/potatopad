/** P9 audit final, run B4 (AF-86: fixes from the independent review of portal9/audit-final-1-keeper at 6941a652). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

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
