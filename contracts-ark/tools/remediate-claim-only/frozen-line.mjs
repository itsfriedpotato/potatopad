#!/usr/bin/env node
// THE FROZEN LINE, RE-DERIVED. Fingerprints every artifact whose
// `compilationTarget` is under `src/`, by sha256 over the three fields that can
// change independently: creation bytecode, deployed bytecode, and the metadata
// trailer. Two artifacts that agree on all three are the same deployable thing.
//
// 🔴 IT READS THE DIRECTORY IT IS GIVEN AND PRINTS IT. The defect this file is
// written against is a prover that redirects FOUNDRY_OUT while its pin reads
// `out/` - the pin then passes because it is reading a tree nobody mutated. So
// the out-dir is a required argument, never a default, and it is echoed into the
// output so a fingerprint can never be silently attributed to the wrong build.
import {createHash} from 'node:crypto';
import {readFileSync, readdirSync, statSync} from 'node:fs';
import {join, resolve} from 'node:path';

const sha = (s) => createHash('sha256').update(s ?? '').digest('hex').slice(0, 16);

function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (e.endsWith('.json')) out.push(p);
  }
  return out;
}

export function fingerprint(outDir) {
  const rows = new Map();
  for (const f of walk(resolve(outDir))) {
    let a;
    try {
      a = JSON.parse(readFileSync(f, 'utf8'));
    } catch {
      continue;
    }
    const tgt = a?.metadata?.settings?.compilationTarget;
    if (!tgt) continue;
    const [file] = Object.keys(tgt);
    if (!file || !file.startsWith('src/')) continue;
    const name = tgt[file];
    const creation = a?.bytecode?.object ?? '';
    const deployed = a?.deployedBytecode?.object ?? '';
    rows.set(`${file}:${name}`, {
      creation: sha(creation),
      deployed: sha(deployed),
      metadata: sha(typeof a.rawMetadata === 'string' ? a.rawMetadata : JSON.stringify(a.metadata)),
      runtimeBytes: Math.max(0, (deployed.replace(/^0x/, '').length / 2) | 0),
      creationRaw: creation,
      deployedRaw: deployed,
    });
  }
  return rows;
}

if (process.argv[1] && process.argv[1].endsWith('frozen-line.mjs')) {
  const [a, b] = process.argv.slice(2);
  if (!a) {
    console.error('usage: frozen-line.mjs <outDirA> [outDirB]');
    process.exit(2);
  }
  const A = fingerprint(a);
  console.log(`A = ${resolve(a)}`);
  const withCode = [...A.values()].filter((r) => r.runtimeBytes > 0).length;
  console.log(`ARTIFACTS UNDER src/: ${A.size}   (${withCode} with runtime bytecode, ${A.size - withCode} zero-runtime)`);

  if (!b) {
    for (const k of [...A.keys()].sort()) {
      const r = A.get(k);
      console.log(`  ${r.creation} ${r.deployed} ${r.metadata} ${String(r.runtimeBytes).padStart(6)}  ${k}`);
    }
    process.exit(0);
  }

  const B = fingerprint(b);
  console.log(`B = ${resolve(b)}`);
  console.log(`ARTIFACTS UNDER src/ in B: ${B.size}`);

  const keys = [...new Set([...A.keys(), ...B.keys()])].sort();
  let moved = 0;
  let movedWithCode = 0;
  const onlyA = [];
  const onlyB = [];
  console.log('\nMOVED (A -> B):');
  for (const k of keys) {
    const x = A.get(k);
    const y = B.get(k);
    if (!y) {
      onlyA.push(k);
      continue;
    }
    if (!x) {
      onlyB.push(k);
      continue;
    }
    const d = [];
    if (x.creation !== y.creation) d.push('creation');
    if (x.deployed !== y.deployed) d.push('deployed');
    if (x.metadata !== y.metadata) d.push('metadata');
    if (d.length) {
      moved++;
      const exec = x.runtimeBytes > 0 || y.runtimeBytes > 0;
      if (exec) movedWithCode++;
      console.log(
        `  ${k}\n      ${d.join(', ')}   runtime ${x.runtimeBytes} -> ${y.runtimeBytes}   ${exec ? 'HAS EXECUTABLE BYTES' : 'zero-runtime interface'}`
      );
    }
  }
  if (!moved) console.log('  (none)');
  if (onlyA.length) console.log(`\nONLY IN A: ${onlyA.join(', ')}`);
  if (onlyB.length) console.log(`\nONLY IN B: ${onlyB.join(', ')}`);
  console.log(`\nTOTAL MOVED: ${moved} of ${keys.length}   (${movedWithCode} carry executable bytes)`);
}
