import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { Store } from '../src/core/store/index.ts';
import { importLedger } from '../src/core/store/import.ts';
const [source, target, ...extra] = process.argv.slice(2);
if (!source || !target || extra.length || resolve(source) === resolve(target))
    throw Error('usage: node scripts/import-ledger.ts ledger-state-v2.json keeper.sqlite');
if (statSync(source).size > 100_000_000) throw Error('ledger source exceeds100MB limit');
const bytes = readFileSync(source), store = Store.open(target);
try { console.log(JSON.stringify(importLedger(store, bytes))); }
finally { store.close(); }
