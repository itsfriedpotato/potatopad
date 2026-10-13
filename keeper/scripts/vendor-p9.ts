import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { keccak256, toHex, toFunctionSelector, toEventSelector } from 'viem';
import { formatAbiItem } from 'viem/utils';
const [repo, out] = process.argv.slice(2);
if (!repo || !out)
    throw Error('usage: node scripts/vendor-p9.ts SOURCE_REPO COMPILED_OUT');
const commit = execFileSync('git', ['--no-optional-locks', '-C', repo, 'rev-parse', 'e8faa2af1c2522964573bb6d38031b1c22c8c9b6']).toString().trim();
const names = ['Portal', 'LaneExecutor', 'Escrow', 'Token', 'FeeRouter', 'TakeoverDesk', 'TaxHook', 'QuoteRegistry', 'CreatorRegistry', 'IdentityClaims', 'LineControl', 'VestingVault'];
const files: Record<string, unknown> = {};
const pins: Record<string, Record<string, string>> = {};
const dest = resolve('abi/p9');
mkdirSync(dest, { recursive: true });
for (const name of names) {
    const contract = `ArgusV6${name}`;
    const a = JSON.parse(readFileSync(resolve(out, `${contract}.sol/${contract}.json`), 'utf8'));
    const metadata = typeof a.metadata === 'string' ? JSON.parse(a.metadata) : a.metadata;
    let verified = 0;
    const sources: Record<string, string> = {};
    for (const [path, v] of Object.entries(metadata.sources) as [
        string,
        {
            keccak256: string;
        }
    ][]) {
        if (!path.startsWith('src/'))
            continue;
        const b = execFileSync('git', ['--no-optional-locks', '-C', repo, 'show', `${commit}:contracts-portal9/${path}`]);
        if (keccak256(toHex(b)) !== v.keccak256)
            throw Error(`stale artifact: ${contract}:${path}`);
        sources[path] = createHash('sha256').update(b).digest('hex');
        verified++;
    }
    if (!verified)
        throw Error('no first-party compiler inputs');
    const bytes = JSON.stringify(a.abi, null, 2) + '\n';
    const file = `${contract}.json`;
    writeFileSync(resolve(dest, file), bytes);
    files[file] = { sha256: createHash('sha256').update(bytes).digest('hex'), compiler: metadata.compiler.version, sources };
    pins[contract] = {};
    for (const item of a.abi) {
        if (item.type === 'function' || item.type === 'event') {
            const sig = formatAbiItem(item);
            pins[contract]![sig] = item.type === 'function' ? toFunctionSelector(item) : toEventSelector(item);
            if (item.type === 'function' && a.methodIdentifiers[sig] !== toFunctionSelector(item).slice(2))
                throw Error(`selector mismatch ${sig}`);
        }
    }
}
writeFileSync(resolve(dest, 'SOURCES.json'), JSON.stringify({ commit, artifactProvenance: 'contracts-portal9, contracts-only build (forge build --skip test --skip script, scratch out); every first-party compiler input matched pinned git source keccak256', files }, null, 2) + '\n');
writeFileSync(resolve(dest, 'PINS.json'), JSON.stringify(pins, null, 2) + '\n');
console.log(`Verified ${names.length} real contract ABIs against ${commit}; ${Object.values(pins).reduce((n, p) => n + Object.keys(p).length, 0)} function/event pins.`);
