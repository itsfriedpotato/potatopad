/** P9 audit final, run B5 (AF-86: last fixes on portal9/audit-final-1-keeper at 594e6212). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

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
