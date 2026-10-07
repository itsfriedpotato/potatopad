import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { childEnvironment, serviceHeartbeats, CHILD_NODE_OPTIONS } from '../src/core/supervisor/environment.ts';
import { Store } from '../src/core/store/index.ts';
import { status, recordSnapshot } from '../src/core/api/status.ts';

const environment = {
  KEEPER_SEND: '1', KEEPER_DB_PATH: '/state/keeper.sqlite', KEEPER_OPERATIONS_FILE: '/config/operations.json',
  KEEPER_KEYSTORES: '/secrets/crank.json', KEEPER_PASSWORD_FILE: '/secrets/crank-password',
  KEEPER_HOLDER_KEYSTORES: '/secrets/holder.json', KEEPER_HOLDER_PASSWORD_FILE: '/secrets/holder-password',
  KEEPER_MAX_GAS: '1000000', KEEPER_MAX_GAS_PRICE_WEI: '100',
};
console.log('service environment census: 4 fixed roles; 0 hosted deployments; synthetic paths, no key/password bytes');
test('three role environments keep signer paths separate and remove orchestration settings', () => {
  const crank = childEnvironment('crank', environment), holder = childEnvironment('holder', environment), api = childEnvironment('api', environment);
  assert.equal(crank.KEEPER_KEYSTORES, '/secrets/crank.json');
  assert.equal(holder.KEEPER_KEYSTORES, '/secrets/holder.json');
  assert.equal(holder.KEEPER_PASSWORD_FILE, '/secrets/holder-password');
  assert.equal(crank.KEEPER_PASSWORD_FILE, '/secrets/crank-password');
  for (const child of [crank, holder, api]) assert.ok(!Object.keys(child).some(k => k.startsWith('KEEPER_HOLDER_')));
  // Step 3b: every child gets a fixed NODE_OPTIONS (small young generation, never inherited).
  assert.deepEqual(api, { NODE_OPTIONS: CHILD_NODE_OPTIONS, KEEPER_DB_PATH: environment.KEEPER_DB_PATH, KEEPER_OPERATIONS_FILE: environment.KEEPER_OPERATIONS_FILE });
  assert.equal(environment.KEEPER_HOLDER_KEYSTORES, '/secrets/holder.json');
  assert.throws(() => childEnvironment('holder', { ...environment, KEEPER_HOLDER_KEYSTORES: '/secrets/../secrets/crank.json' }), /separate/);
  assert.throws(() => childEnvironment('holder', { ...environment, KEEPER_HOLDER_KEYSTORES: '' }), /requires/);
  assert.throws(() => childEnvironment('holder', { ...environment, KEEPER_HOLDER_PASSWORD_FILE: '' }), /require/);
  const dry = childEnvironment('holder', { ...environment, KEEPER_SEND: '0', KEEPER_HOLDER_KEYSTORES: '' });
  for (const key of ['KEEPER_KEYSTORES','KEEPER_PASSWORD_FILE','KEEPER_MAX_GAS','KEEPER_MAX_GAS_PRICE_WEI']) assert.equal(dry[key], undefined);
});

test('real Node preload transforms each fixed service environment before entrypoint code', () => {
  const dir = mkdtempSync(join(tmpdir(), 'keeper-env-'));
  const preload = fileURLToPath(new URL('../src/core/supervisor/prepare-environment.ts', import.meta.url));
  try {
    for (const role of ['crank', 'holder', 'api', 'ledger'] as const) {
      const path = join(dir, role + '.ts');
      writeFileSync(path, 'process.stdout.write(JSON.stringify(process.env));');
      const output = JSON.parse(execFileSync(process.execPath, ['--import', preload, path], { env: environment, encoding: 'utf8' }));
      const keeperKeys = (env: Record<string, unknown>) => Object.fromEntries(Object.entries(env).filter(([key]) => key.startsWith("KEEPER_")));
      assert.deepEqual(keeperKeys(output), keeperKeys(childEnvironment(role, environment)));
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('configured holder heartbeat is required; missing/dead holder cannot report healthy', () => {
  const store = Store.open(':memory:');
  try {
    store.heartbeat('keeper-crank', 1, 100);
    store.heartbeat('keeper-api', 2, 100);
    recordSnapshot(store, { portals: [], wallets: [], dailyBurnUsd: null }, 100); // audit G-4: the crank's work, not only its timer
    assert.equal(status(store, serviceHeartbeats(false), 100).healthy, true);
    assert.equal(status(store, serviceHeartbeats(true), 100).healthy, false);
    store.heartbeat('keeper-holder', 3, 100);
    assert.equal(status(store, serviceHeartbeats(true), 100).healthy, true);
    store.heartbeat('keeper-crank', 1, 120101);
    store.heartbeat('keeper-api', 2, 120101);
    assert.equal(status(store, serviceHeartbeats(true), 120101).healthy, false);
  } finally { store.close(); }
});


test('ledger environment cannot inherit signer settings or send capability; heartbeat is required when configured', () => {
  const env = childEnvironment('ledger', { ...environment, KEEPER_RPC_URLS: 'https://fixture.test', KEEPER_RPC_SEND_URLS: 'https://fixture.test', UNRELATED_SECRET: 'fixture' });
  assert.equal(env.KEEPER_SEND, '0');
  assert.equal(env.KEEPER_RPC_URLS, 'https://fixture.test');
  for (const key of ['KEEPER_KEYSTORES','KEEPER_PASSWORD_FILE','KEEPER_HOLDER_KEYSTORES','KEEPER_RPC_SEND_URLS','KEEPER_MAX_GAS','UNRELATED_SECRET']) assert.equal(env[key], undefined);
  const store = Store.open(':memory:');
  store.heartbeat('keeper-crank', 1, 100); store.heartbeat('keeper-api', 2, 100);
  recordSnapshot(store, { portals: [], wallets: [], dailyBurnUsd: null }, 100); // audit G-4
  assert.equal(status(store, serviceHeartbeats(false, true), 100).healthy, false);
  store.heartbeat('keeper-ledger', 3, 100);
  assert.equal(status(store, serviceHeartbeats(false, true), 100).healthy, true);
  store.close();
});
