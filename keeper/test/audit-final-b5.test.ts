/** P9 audit final, run B5 (AF-86: last fixes on portal9/audit-final-1-keeper at 594e6212). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { Store } from '../src/core/store/index.ts';
import { nullLogger } from '../src/core/log/index.ts';
import { raiseAlert, resolveAlert } from '../src/core/alerts/index.ts';
import { recordP8Pass, p8CutoverReadiness, p8LanesSettling } from '../src/modules/p8/operations.ts';

const root = fileURLToPath(new URL('..', import.meta.url));

// ---------------------------------------------------------------- AF-86 item 1 (AF-24): compose mounts what each service reads at startup

test('AF-86 (AF-24): every compose service can read the files it requires at startup, the webhook included', () => {
    const compose = parse(readFileSync(join(root, 'deploy', 'compose.yaml'), 'utf8')) as { services: Record<string, { volumes: string[]; environment: Record<string, string> }> };
    const ops = JSON.parse(readFileSync(join(root, 'deploy', 'operations.json.example'), 'utf8')) as Record<string, string>;
    // A container path is readable when a mount's target is that path or one of its parent directories.
    const readable = (service: string, path: string) => compose.services[service]!.volumes.some(v => {
        const target = v.split(':')[1]!;
        return path === target || path.startsWith(target.endsWith('/') ? target : `${target}/`);
    });
    // Every keeper mode refuses to start without webhookFile (crank, holder, ledger); the example names it.
    assert.ok(ops.webhookFile && posix.isAbsolute(ops.webhookFile), 'operations.json.example names webhookFile');
    for (const service of ['keeper-crank', 'keeper-holder', 'keeper-ledger']) {
        assert.ok(readable(service, compose.services[service]!.environment.KEEPER_OPERATIONS_FILE!), `${service}: operations file`);
        assert.ok(readable(service, ops.webhookFile), `${service}: webhook file`);
    }
    // The api reads operations.json and its token only.
    assert.ok(readable('keeper-api', compose.services['keeper-api']!.environment.KEEPER_OPERATIONS_FILE!));
    assert.ok(readable('keeper-api', ops.apiTokenFile!));
    // The ledger holds no key: only the webhook file of the secrets directory is mounted, read-only.
    const ledger = compose.services['keeper-ledger']!.volumes;
    assert.ok(ledger.includes(`/etc/argus-keeper/secrets/webhook.json:${ops.webhookFile}:ro`));
    assert.ok(!ledger.some(v => v.startsWith('/etc/argus-keeper/secrets:')), 'the ledger does not see the keystore password');
    // The crank and holder keystores and password files live in /secrets (KEEPER_*KEYSTORES in keeper.env), and send.json in /config.
    for (const service of ['keeper-crank', 'keeper-holder']) {
        assert.ok(readable(service, '/secrets/keystore-password') && readable(service, '/secrets/holder-keystore-password'), `${service}: keystores`);
        assert.ok(readable(service, ops.sendControlFile!), `${service}: send.json`);
    }
});

// ---------------------------------------------------------------- AF-86 item 3 (AF-25): a single lane settling our own P8 send is progress

test('AF-86 (AF-25): on a single-wallet host, ticks while the lane settles our own P8 send keep the streak and the preflight reaches stoppable', () => {
    const store = Store.open(':memory:'), t = 7_000_000, CRANK = '0x' + 'c'.repeat(40);
    const p8Send = [{ module: 'p8', kind: 'crank' }];
    const lane = (pending: { module: string; kind: string }[], extra: { halted?: string; eligible?: boolean } = {}) =>
        [{ wallet: CRANK, halted: extra.halted, eligible: extra.eligible ?? true, pending }];
    // What the crank's P8 job records: a plan when the lane is idle, else a busy tick (a stall unless the lane is settling).
    const plan = (at: number) => recordP8Pass(store, { live: true, launches: 2, planned: true, crankWallets: [CRANK] }, at);
    const busy = (at: number, lanes: ReturnType<typeof lane>) => recordP8Pass(store, { live: true, launches: 2, planned: false,
        ...(p8LanesSettling(store, 5042, lanes) ? {} : { stall: 'no-idle-lane' as const }), crankWallets: [CRANK] }, at);
    try {
        // Launch A planned and sent; the lane is busy until the receipt; launch B planned and sent; busy again.
        plan(t); busy(t + 1, lane(p8Send)); busy(t + 2, lane(p8Send)); plan(t + 3); busy(t + 4, lane(p8Send));
        let r = p8CutoverReadiness(store, t + 4);
        assert.equal(r.p8!.streak, 2);
        assert.equal(r.p8!.stall, null);
        assert.equal(r.p8!.lastPlannedAt, t + 3, 'a settling tick plans nothing');
        assert.deepEqual(r.reasons, []);
        assert.equal(r.oldKeeperStoppable, true);
        // Still a stall: the lane busy with non-P8 work, a cancel, gated work, halted, or unable to send once settled (underfunded, deferred).
        const stalls: [string, ReturnType<typeof lane>][] = [
            ['p6p7 work', lane([{ module: 'p6p7', kind: 'crank' }])],
            ['p8 then p9', lane([...p8Send, { module: 'p9', kind: 'crank' }])],
            ['a cancel', lane([{ module: 'p8', kind: 'cancel' }])],
            ['halted', lane(p8Send, { halted: 'second sender' })],
            ['not eligible', lane(p8Send, { eligible: false })],
            ['nothing pending', lane([])],
            ['no crank lane', []],
        ];
        let at = t + 10;
        for (const [why, lanes] of stalls) {
            plan(at++); plan(at++);
            assert.equal(p8CutoverReadiness(store, at).oldKeeperStoppable, true, why);
            busy(at++, lanes);
            r = p8CutoverReadiness(store, at);
            assert.equal(r.oldKeeperStoppable, false, why);
            assert.match(r.reasons.join(' '), /0 of 2 .*no idle crank lane/, why);
        }
        // A module-gated alert firing for the wallet: its P8 nonce waits behind a closed gate; a stall.
        plan(at++); plan(at++);
        raiseAlert(store, nullLogger, `module-gated:5042:${CRANK}:7`, 'warn', { module: 'p8' }, at);
        assert.equal(p8LanesSettling(store, 5042, lane(p8Send)), false);
        resolveAlert(store, `module-gated:5042:${CRANK}:7`, at);
        assert.equal(p8LanesSettling(store, 5042, lane(p8Send)), true);
        // An underfunded refusal still restarts the pass.
        recordP8Pass(store, { live: true, launches: 2, planned: true, stall: 'underfunded', crankWallets: [CRANK] }, at);
        assert.equal(p8CutoverReadiness(store, at).p8!.streak, 0);
    } finally { store.close(); }
});

test('AF-86 (AF-25): the crank asks p8LanesSettling about its crank lanes before recording a no-idle-lane stall', () => {
    const source = readFileSync(join(root, 'src', 'processes', 'crank.ts'), 'utf8');
    assert.match(source, /p8LanesSettling\(store, cfg\.chainId, lanes\.filter\(l => roles\.get\(l\.wallet\) === "crank"\)/);
    assert.match(source, /eligible: eligible\(l\.wallet\), pending: journal\.pending\(l\.wallet\)/);
});
