import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RpcPool } from '../src/core/rpc/pool.ts';
import { createP9Runtime } from '../src/modules/p9/runtime.ts';
import { Store } from '../src/core/store/index.ts';
import { createLogger } from '../src/core/log/index.ts';
import { FakeEndpoint, FakeClock, MODELS, fakeNet, syntheticLogs, CHAIN_ID, HEAD, EMITTER, TOPIC } from './fakes/arc.ts';

test('production P9 runtime windows log reads through real RpcPool and rejects unbounded filters', async () => {
    const ep = new FakeEndpoint('https://drpc.test/rpc', MODELS.drpc!), clock = new FakeClock();
    const rpc = new RpcPool({ chainId: CHAIN_ID, endpoints: [{ url: ep.url, priority: 0, canSend: false }],
        transport: fakeNet(ep), now: clock.now, sleep: clock.sleep, logger: createLogger({ level: 'error', sink: () => {} }) });
    await rpc.start(); ep.log.length = 0;
    const store = Store.open(':memory:');
    const params = Object.fromEntries(['portal','executor','router','creatorRegistry','desk','lineControl','quoteRegistry'].map(k => [k, EMITTER]));
    const p9 = createP9Runtime({ rpc, store, params: { ...params, deploymentBlock: '0', floorRaw: { [EMITTER]: '1' } }, wallets: [EMITTER], maxGas: 1000000n });
    const filter = { address: EMITTER, topics: [TOPIC], fromBlock: '0x' + (HEAD - 250).toString(16), toBlock: '0x' + HEAD.toString(16) };
    try {
        await assert.rejects(rpc.request('eth_getLogs', [filter]), /use getLogs/);
        const expected = syntheticLogs(HEAD - 250, HEAD, EMITTER);
        console.log(`P9 RPC integration: ${expected.length} synthetic logs across 251 blocks; real pool, simulated transport.`);
        assert.ok(expected.length > 0);
        assert.deepEqual(await p9.reader.rpc.request('eth_getLogs', [filter]), expected);
        const calls = ep.calls('eth_getLogs'); assert.ok(calls.length >= 3);
        for (const call of calls) {
            const f = call.params[0] as typeof filter;
            assert.ok(Number(BigInt(f.toBlock) - BigInt(f.fromBlock) + 1n) <= 100);
        }
        for (const invalid of [{ ...filter, fromBlock: 'latest' }, { ...filter, blockHash: '0x01' }, { ...filter, toBlock: '0x20000000000000' }])
            await assert.rejects(p9.reader.rpc.request('eth_getLogs', [invalid]));
        assert.equal(await p9.reader.rpc.request('eth_blockNumber'), '0x' + HEAD.toString(16));
    } finally { store.close(); }
});
