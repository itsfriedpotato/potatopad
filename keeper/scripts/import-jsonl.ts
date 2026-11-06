import { readFileSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { Store } from '../src/core/store/index.ts';
import { importJsonl } from '../src/core/store/import-jsonl.ts';
const [source, target, ...extra] = process.argv.slice(2);
if (!source || !target || extra.length || resolve(source) === resolve(target))
    throw Error('usage: node scripts/import-jsonl.ts frozen-log.jsonl keeper.sqlite');
const before = statSync(source);
if (!before.isFile() || before.size > 100_000_000) throw Error('JSONL source must be a file <=100MB');
const bytes = readFileSync(source), after = statSync(source);
if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || bytes.byteLength !== before.size)
    throw Error('JSONL source changed during read; freeze it first');
const store = Store.open(target);
try { console.log(JSON.stringify(importJsonl(store, basename(source), bytes))); }
finally { store.close(); }
