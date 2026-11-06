import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SimChain, SimEndpoint, simNet, WORK, DONE_TOPIC, workData, workId, SIM_CHAIN_ID } from './fakes/chain.ts';
import { Rig } from './fakes/rig.ts';
import { FakeClock } from './fakes/arc.ts';
import { nullLogger } from '../src/core/log/index.ts';
import type { Transport } from '../src/core/rpc/transport.ts';

// The extended run measures a wall-clock hour, but its chain and network remain
// simulated. It cannot certify a deployed host or an actual RPC provider.
const wall = process.env.GK_OUTAGE_WALL_HOUR === '1';
test('continuous 530 endpoint outage preserves proved sends through fallback', { timeout: wall ? 3_750_000 : 120_000 }, async () => {
    const chain = new SimChain(), clock = new FakeClock();
    const a = new SimEndpoint('https://failed.sim', chain), b = new SimEndpoint('https://healthy.sim', chain);
    const net = simNet(a, b);
    let outage = false, failures = 0, healthy = 0;
    const transport: Transport = async (url, body, options) => {
        if (outage && url === a.url) { failures++; return { status: 530, body: '<html>Origin DNS error</html>' }; }
        if (outage && url === b.url) healthy++;
        return net(url, body, options);
    };
    const rig = await Rig.open({ chainId: SIM_CHAIN_ID, transport, urls: [{ url: a.url, canSend: true }, { url: b.url, canSend: true }],
        now: clock.now, sleep: clock.sleep, log: nullLogger });
    const lane = await rig.lane(0), start = Date.now();
    let attempted = 0, proved = 0;
    outage = true;
    try {
        do {
            const id = workId(++attempted);
            const sent = await lane.submit({ module: 'outage-drill', kind: 'work', to: WORK, data: workData(id), targets: [id],
                proof: [{ target: id, address: WORK, topic0: DONE_TOPIC, topics: ['0x' + id] }] });
            if (sent.status === 'submitted') {
                chain.mine(); clock.advance(10_000); await lane.tick();
                const outcome = lane.outcome(sent.actionId);
                if (outcome.state === 'included' && outcome.verdict === 'proved') proved++;
            } else clock.advance(10_000);
            if (wall && Date.now() - start < 3_600_000) await new Promise(r => setTimeout(r, 10_000));
        } while (wall ? Date.now() - start < 3_600_000 : attempted < 360);
        const elapsedMs = Date.now() - start;
        console.log(JSON.stringify({ drill: 'A2-mechanism', wallClockHour: wall, simulatedChain: true, simulatedTransport: true,
            attempted, proved, successRate: proved / attempted, continuous530Responses: failures, fallbackRequests: healthy, elapsedMs }));
        assert.ok(failures > 0 && healthy > 0 && attempted > 0);
        assert.ok(proved / attempted > .8);
        assert.equal(chain.done.size, proved);
        assert.equal(rig.store.db.get<{ n: number }>("SELECT count(*) n FROM tx_journal WHERE state='pending'")!.n, 0);
        if (wall) assert.ok(elapsedMs >= 3_600_000);
    } finally { rig.close(); }
});
