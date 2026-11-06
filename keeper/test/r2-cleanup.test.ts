/**
 * Audit round 2 R2-K-13 / R2-K-14: the suite leaves nothing behind. Rig temp directories (gk2-*, and every other
 * tmpDir prefix) are removed when the test process exits; every anvil the suite starts writes its state under its own
 * temporary HOME (anvil 1.7 then keeps no state directory at all: `$HOME/.foundry/anvil/tmp` does not exist there),
 * removed once anvil has exited, so the real ~/.foundry/anvil/tmp never accumulates.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { Anvil } from './fakes/anvil.ts';
import { liveAnvilHomes } from '../soak/lib/anvil-home.ts';

test('R2-K-13: a tmpDir made in a test process is gone once that process exits', () => {
    const made = execFileSync(process.execPath, ['--input-type=module', '-e',
        "const { tmpDir } = await import(process.argv[1]); const d = tmpDir(); const e = tmpDir('gk2-prop-'); console.log(JSON.stringify([d, e]));",
        new URL('./fakes/rig.ts', import.meta.url).href], { encoding: 'utf8' });
    const dirs = JSON.parse(made.trim().split('\n').at(-1)!) as string[];
    assert.equal(dirs.length, 2);
    for (const d of dirs) assert.equal(existsSync(d), false, `${d} removed at exit`);
});

test('R2-K-14: each anvil runs with its own HOME (so no state dir under the real ~/.foundry), removed once it exits', async () => {
    const before = new Set(liveAnvilHomes());
    const anvil = await Anvil.start();
    let home = '';
    try {
        const homes = liveAnvilHomes().filter(h => !before.has(h));
        assert.equal(homes.length, 1, 'one private HOME for this anvil');
        home = homes[0]!;
        assert.ok(existsSync(home));
        await anvil.mine();
        assert.equal(await anvil.rpc('eth_chainId'), '0x7a69', 'anvil runs normally with it');
    } finally { anvil.stop(); }
    for (let i = 0; i < 100 && existsSync(home); i++) await new Promise(r => setTimeout(r, 20));
    assert.equal(existsSync(home), false, 'removed once anvil exited');
    assert.ok(!liveAnvilHomes().includes(home));
});
