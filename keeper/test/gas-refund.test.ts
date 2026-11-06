import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GasPlanner, GasRefusal } from '../src/core/gas/index.ts';
import { ExecutionRevert } from '../src/core/rpc/errors.ts';

console.log('Gas refund evidence: 1 recorded real collect attempt failed at 120%; synthetic local storage proof has 20 slots and 0 real deployments. Sources: docs/GK-4_REFUND_PROOF.json and GK-4_FORK_EVIDENCE.json.');
const address = '0x' + '99'.repeat(20);
const key = '0x' + '00'.repeat(32);
const call = { from: address, to: address, data: '0x', value: 7n };
const limits = { maxGas: 1_000_000n, maxGasPriceWei: 10n, marginPct: 120, headroomPct: 100, balanceFloorWei: 5n };
function rig(accessList: unknown, net = 95616n, balance = 10_000_000n, rejectExact = false) {
  const calls: Record<string, unknown>[] = [];
  return { calls, rpc: { async request<T>(method: string, params: unknown[] = []): Promise<T> {
    if (method === 'eth_createAccessList') return { gasUsed: '0x' + net.toString(16), accessList } as T;
    if (method === 'eth_call') {
      const envelope = params[0] as Record<string, unknown>;
      calls.push(envelope);
      if (envelope.gas && rejectExact) throw new ExecutionRevert('test', 3, 'out of gas', '0x');
      return '0x' as T;
    }
    return (method === 'eth_gasPrice' ? '0x1' : '0x' + balance.toString(16)) as T;
  } } };
}
test('refund cap plus all access-list entries correct net gas before rounding margin', async () => {
  const list = [{ address, storageKeys: Array.from({ length: 20 }, (_, i) => '0x' + i.toString(16).padStart(64, '0')) }];
  const r = rig(list);
  const plan = await new GasPlanner(r.rpc, limits).plan(call);
  assert.equal(plan.simulatedGas, 95616n);
  assert.equal(plan.gas, 148464n); // (119520 + 21*200)*1.2
  assert.ok(plan.gas > 121120n, 'measured legacy gross required by 20 clear operations');
  assert.deepEqual(r.calls.at(-1), { ...call, value: '0x7', gas: '0x243f0' });
});
test('duplicate and nonexistent addresses/keys conservatively count; malformed list refuses', async () => {
  const entry = { address: '0x' + '00'.repeat(20), storageKeys: [key, key] };
  const bound = await new GasPlanner(rig([entry, entry], 101n).rpc, limits).simulate(call);
  assert.equal(bound, 127n + 1200n);
  for (const list of [undefined, {}, [null], [{ address, storageKeys: ['0x01'] }], [{ address: '0x01', storageKeys: [] }]]) {
    await assert.rejects(new GasPlanner(rig(list).rpc, limits).plan(call), /access-list/);
  }
});
test('corrected ceiling, exact-limit execution and full balance impact fail closed', async () => {
  await assert.rejects(new GasPlanner(rig([]).rpc, { ...limits, maxGas: 120000n }).plan(call), (e: unknown) => e instanceof GasRefusal && e.reason === 'gas-ceiling');
  await assert.rejects(new GasPlanner(rig([], 100n, 161n).rpc, limits).plan(call), /floor/); //150+7+5=162
  assert.equal((await new GasPlanner(rig([], 100n, 162n).rpc, limits).plan(call)).balance, 162n);
  await assert.rejects(new GasPlanner(rig([], 100n, 100000n, true).rpc, limits).plan(call), (e: unknown) => e instanceof GasRefusal && e.reason === 'simulated-revert');
  const r = rig([], 100n);
  assert.equal((await new GasPlanner(r.rpc, limits).plan(call, { minGas: 900000n })).gas, 900000n);
  assert.equal(r.calls.at(-1)?.gas, '0xdbba0');
});
