// Run B9: the keeper's remaining fixable items before the Potato hand-off. Items 1 (AF-160) and 2 (AF-162) are tested
// beside their code (test/handoff-check.test.ts, test/p9-monitor.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Run B9 item 3 (AF-164): docs/RAILWAY.md names the ledger child and its systemd unit beside the holder's.
test('Run B9 item 3 (AF-164): RAILWAY.md names argus-keeper@ledger and the ledger child wherever it names the holder', () => {
    const doc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'RAILWAY.md'), 'utf8');
    assert.match(doc, /`argus-keeper@holder` \(`holderFile`\) and `argus-keeper@ledger` \(`ledgerFile`\)/);
    assert.match(doc, /plus \*\*holder\*\* whenever operations JSON specifies `holderFile` and \*\*ledger\*\* whenever it specifies `ledgerFile`/);
    assert.match(doc, /--profile holders --profile ledger/);
    assert.match(doc, /a missing or stale `keeper-ledger` heartbeat whenever `ledgerFile` is configured/);
    assert.match(doc, /the ledger receives .*no signer configuration, and always `KEEPER_SEND=0`/);
    // The unit file is a template: any role whose script exists, ledger included.
    const unit = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'deploy', 'argus-keeper@.service'), 'utf8');
    assert.match(unit, /src\/processes\/%i\.ts/);
});
