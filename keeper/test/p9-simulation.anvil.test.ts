import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Anvil, PROVE_TOPIC } from './fakes/anvil.ts';
import { ANVIL_DEPLOYER } from './fakes/rig.ts';
import { P9Simulator } from '../src/modules/p9/simulation.ts';
import type { Action } from '../src/core/sender/index.ts';
test('real Anvil simulation produces next-block logs without broadcasting or changing parent state', async () => {
    const anvil = await Anvil.start();
    try {
        const contract = await anvil.deployProver(ANVIL_DEPLOYER);
        const parent = BigInt(await anvil.rpc<string>('eth_blockNumber'));
        const rpc = { request: <T>(method: string, params: unknown[] = []) => anvil.rpc<T>(method, params) };
        const simulator = new P9Simulator(rpc, 100000n);
        const action: Action = { module: 'p9', kind: 'simulation-probe', to: contract, data: '0x01', targets: [], proof: [] };
        const receipt = await simulator.simulate(action, ANVIL_DEPLOYER, parent);
        assert.equal(BigInt(receipt.blockNumber!), parent + 1n);
        assert.equal(receipt.status, '0x1'); assert.equal(receipt.logs.length, 1);
        assert.equal(receipt.logs[0]!.topics[0], PROVE_TOPIC);
        assert.equal(BigInt(await anvil.rpc<string>('eth_blockNumber')), parent);
        const revert = await simulator.simulate({ ...action, data: '0x02' }, ANVIL_DEPLOYER, parent);
        assert.equal(revert.status, '0x0'); assert.equal(revert.logs.length, 0);
        console.log('P9 simulation: one local EVM prover, one positive event and one reverting control; zero real Portal9 launches.');
    } finally { anvil.stop(); }
});
