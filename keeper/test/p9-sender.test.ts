import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, encodeEventTopics, parseTransaction } from 'viem';
import type { Address, Hex } from 'viem';
import { SimChain, SimEndpoint, simNet, SIM_CHAIN_ID } from './fakes/chain.ts';
import { Rig } from './fakes/rig.ts';
import { FakeClock } from './fakes/arc.ts';
import { Anvil, ANVIL_CHAIN_ID, FaultyWire } from './fakes/anvil.ts';
import { event } from '../src/modules/p9/abi.ts';
import { p9Action, p9Verifier } from '../src/modules/p9/receipts.ts';
import { GasRefusal } from '../src/core/gas/index.ts';
import { nativeTopup, nativeTopupVerifier } from '../src/core/topup/index.ts';
import { SendControl } from '../src/core/supervisor/send-control.ts';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const A = ('0x' + '11'.repeat(20)) as Address, T = ('0x' + '22'.repeat(20)) as Address;
function skip() { const e = event('LaneExecutor', 'CrankSkipped'); return { address: A, topics: encodeEventTopics({ abi: [e], eventName: e.name, args: { token: T, group: 0, reason: 1 } }) as string[], data: encodeAbiParameters(e.inputs.filter(i => !i.indexed), [1]) }; }
async function sim() { const chain = new SimChain(), ep = new SimEndpoint('https://p9.sim', chain), clock = new FakeClock(); const rig = await Rig.open({ chainId: SIM_CHAIN_ID, transport: simNet(ep), urls: [{ url: ep.url, canSend: true }], now: clock.now, sleep: clock.sleep }); return { chain, rig, clock, ep }; }
test('sender refuses P9 without semantic verifier, journals skip as unproved with reason', async () => {
    const { chain, rig } = await sim();
    try {
        const lane = await rig.lane(0), action = p9Action('crankBuy', A, [T], 'buy', { token: T });
        assert.equal((await lane.submit(action)).status, 'refused');
        assert.equal(rig.journal.all().length, 0);
        lane.close();
        const safe = await rig.lane(0, { semanticVerifiers: { p9: { ...p9Verifier, preflight: async () => {} } } });
        const sent = await safe.submit(action);
        assert.equal(sent.status, 'submitted');
        if (sent.status !== 'submitted')
            throw Error('submit');
        chain.mine();
        chain.mined.get(sent.hash)!.logs = [skip()];
        await safe.tick();
        const outcome = safe.outcome(sent.actionId);
        assert.equal(outcome.state, 'included');
        if (outcome.state === 'included') {
            assert.equal(outcome.verdict, 'no-proof');
            assert.deepEqual(outcome.unproved, ['buy']);
        }
        assert.deepEqual(JSON.parse(rig.journal.get(sent.id)!.verify!).details, [{ target: 'buy', status: 'skipped', group: 0, reason: 1 }]);
    }
    finally {
        rig.close();
    }
});
test('restart with missing semantic plugin cannot upgrade a P9 receipt to proved', async () => {
    const { chain, rig, clock, ep } = await sim();
    const lane = await rig.lane(0, { semanticVerifiers: { p9: { ...p9Verifier, preflight: async () => {} } } });
    const action = p9Action('pushTreasury', A, [], 'treasury', {}), sent = await lane.submit(action);
    if (sent.status !== 'submitted')
        throw Error('submit');
    rig.close();
    chain.mine();
    const e = event('Escrow', 'TreasuryPushed');
    chain.mined.get(sent.hash)!.logs = [{ address: A, topics: encodeEventTopics({ abi: [e], eventName: e.name }) as string[], data: encodeAbiParameters(e.inputs, [1n, 0n]) }];
    const resumed = await Rig.open({ dbPath: rig.dbPath, chainId: SIM_CHAIN_ID, transport: simNet(ep), urls: [{ url: ep.url, canSend: true }], now: clock.now, sleep: clock.sleep });
    try {
        await resumed.lane(0);
        assert.equal(resumed.journal.get(sent.id)!.verdict, 'no-proof');
    }
    finally {
        resumed.close();
    }
});
test('Anvil native topup signs exact value, replacement preserves it, receipt proves transfer', async () => {
    const anvil = await Anvil.start();
    let rig: Rig | undefined;
    try {
        await anvil.automine(false);
        const clock = new FakeClock();
        rig = await Rig.open({ chainId: ANVIL_CHAIN_ID, transport: new FaultyWire().transport, urls: [{ url: anvil.url, canSend: true }], now: clock.now, sleep: clock.sleep, lane: { maxRebroadcasts: 0, dropMs: 100 } });
        const lane = await rig.lane(0, { semanticVerifiers: { ops: nativeTopupVerifier } }), value = 1000000000000000n;
        const before = BigInt(await anvil.rpc<string>('eth_getBalance', [T, 'latest']));
        const sent = await lane.submit(nativeTopup(T, value));
        assert.equal(sent.status, 'submitted');
        if (sent.status !== 'submitted')
            throw Error('submit');
        assert.equal(rig.journal.get(sent.id)!.value, value.toString());
        assert.equal(parseTransaction(rig.journal.get(sent.id)!.raw as Hex).value, value);
        await anvil.rpc('anvil_dropTransaction', [sent.hash]);
        clock.advance(1000);
        await lane.tick();
        const rows = rig.journal.byAction(sent.actionId);
        assert.equal(rows.length, 2);
        assert.ok(rows.every(r => r.value === value.toString() && parseTransaction(r.raw as Hex).value === value));
        await anvil.mine();
        await lane.tick();
        const result = lane.outcome(sent.actionId);
        assert.equal(result.state, 'included');
        if (result.state === 'included')
            assert.equal(result.verdict, 'proved');
        assert.equal(BigInt(await anvil.rpc<string>('eth_getBalance', [T, 'latest'])) - before, value);
    }
    finally {
        rig?.close();
        anvil.stop();
    }
});

test('sender requires final-gas preflight and cancels if replacement no longer proves work', async () => {
    const { rig, chain, clock } = await sim();
    try {
        const action = p9Action('crankBuy', A, [T], 'buy', { token: T });
        const missing = await rig.lane(0, { semanticVerifiers: { p9: p9Verifier } });
        assert.equal((await missing.submit(action)).status, 'refused');
        assert.equal(rig.journal.all().length, 0);
        missing.close();
        let calls = 0;
        const lane = await rig.lane(0, { options: { dropMs: 1, maxRebroadcasts: 0 }, semanticVerifiers: { p9: {
            ...p9Verifier, async preflight(_action, _wallet, gas) {
                assert.ok(gas > 0n);
                if (++calls > 1) throw new GasRefusal('simulated-revert', 'deferred at final gas');
            },
        } } });
        const sent = await lane.submit(action);
        assert.equal(sent.status, 'submitted');
        if (sent.status !== 'submitted') throw Error('submit');
        chain.mempool.clear();
        clock.advance(1000);
        await lane.tick();
        const rows = rig.journal.byAction(sent.actionId);
        assert.equal(rows.length, 2);
        assert.equal(rows[1]!.kind, 'cancel');
        assert.equal(rows[1]!.value, '0');
        assert.equal(calls, 2);
    } finally { rig.close(); }
});

test('native topup cancellation never reuses the positive value', async () => {
    const { rig, chain, clock } = await sim();
    try {
        const lane = await rig.lane(0, { options: { dropMs: 1, maxRebroadcasts: 0 }, semanticVerifiers: { ops: nativeTopupVerifier } });
        const sent = await lane.submit(nativeTopup(T, 1000n));
        if (sent.status !== 'submitted') throw Error('submit');
        chain.mempool.clear();
        chain.simulate = () => ({ revert: true, gas: 0n });
        clock.advance(1000);
        await lane.tick();
        const cancel = rig.journal.byAction(sent.actionId)[1]!;
        assert.equal(cancel.kind, 'cancel');
        assert.equal(cancel.value, '0');
        const tx = parseTransaction(cancel.raw as Hex);
        assert.equal(tx.value ?? 0n, 0n);
        assert.equal(tx.to?.toLowerCase(), lane.wallet.toLowerCase());
    } finally { rig.close(); }
});
test('H22c: a fee-bumped replacement of work for a launch quarantined since signing is a cancel, never a re-signed action', async () => {
    for (const quarantine of [false, true]) {
        const { rig, chain, clock } = await sim();
        try {
            let calls = 0;
            const lane = await rig.lane(0, { options: { dropMs: 1, maxRebroadcasts: 0 }, semanticVerifiers: { p9: { ...p9Verifier, async preflight() { calls++; } } } });
            const sent = await lane.submit(p9Action('crankBuy', A, [T], 'buy', { token: T }));
            if (sent.status !== 'submitted') throw Error('submit');
            if (quarantine)
                rig.store.db.run(`INSERT INTO p9_quarantine (portal, idx, token, cause, replaced_by, block, block_hash, record, detail, quarantined_at)
                    VALUES (?, 0, ?, 'removed', NULL, 1, ?, ?, '{}', 1)`, '0x' + '99'.repeat(20), T.toLowerCase(), '0x' + '00'.repeat(32), JSON.stringify({ token: T.toLowerCase(), escrow: '0x' + '33'.repeat(20) }));
            chain.mempool.clear();
            clock.advance(1000);
            await lane.tick();
            const rows = rig.journal.byAction(sent.actionId);
            assert.equal(rows.length, 2);
            assert.equal(rows[1]!.kind, quarantine ? 'cancel' : 'crankBuy');
            assert.equal(calls, quarantine ? 1 : 2, 'quarantined work is not re-simulated for re-signing');
        } finally { rig.close(); }
    }
});
test('KEEP-32: a P9 fee bump whose final-gas re-check cannot run (simulateV1 outage) raises stuck and rebroadcasts the same raw; the lane is not frozen', async () => {
    const { rig, chain, clock } = await sim();
    try {
        const { AllEndpointsFailed } = await import('../src/core/rpc/errors.ts');
        let calls = 0;
        const lane = await rig.lane(0, { options: { dropMs: 1, maxRebroadcasts: 0 }, semanticVerifiers: { p9: {
            ...p9Verifier, async preflight() { if (++calls > 1) throw new AllEndpointsFailed('eth_simulateV1', [], 'every endpoint timed out'); },
        } } });
        const sent = await lane.submit(p9Action('crankBuy', A, [T], 'buy', { token: T }));
        if (sent.status !== 'submitted') throw Error('submit');
        chain.mempool.clear();
        clock.advance(1000);
        await lane.tick(); // previously: the replacement threw, reconcile deferred, and the lane stayed frozen with no alert
        const rows = rig.journal.byAction(sent.actionId);
        assert.equal(rows.length, 1, 'nothing new was signed: no replacement without its final-gas check');
        assert.ok(rows[0]!.broadcasts >= 2, 'the same signed raw was rebroadcast');
        assert.equal(calls, 2);
        const stuck = rig.store.db.get<{ severity: string; payload: string }>("SELECT severity,payload FROM alerts WHERE key LIKE 'stuck:%' AND state='firing'");
        assert.ok(stuck, 'stuck alert raised');
        assert.match(JSON.parse(stuck!.payload).why, /re-check unavailable/);
    } finally { rig.close(); }
});
test('KEEP-75: a module switched off in send.json does not wedge the shared lane: its pending row becomes a cancel, the lane then serves other modules', async () => {
    const { rig, chain, clock } = await sim();
    try {
        let p9On = true;
        const verifier = { ...p9Verifier, async preflight() { /* proves */ } };
        const lane = await rig.lane(0, { options: { dropMs: 1, maxRebroadcasts: 0 }, semanticVerifiers: { p9: verifier, ops: nativeTopupVerifier },
            gate: (m: string) => m !== 'p9' || p9On, cancelGate: () => true, switchedOff: (m: string) => m === 'p9' && !p9On });
        const sent = await lane.submit(p9Action('crankBuy', A, [T], 'buy', { token: T }));
        if (sent.status !== 'submitted') throw Error('submit');
        chain.mempool.clear();
        p9On = false; // the runbook's Portal 9 rollback
        clock.advance(1000);
        await lane.tick();
        const rows = rig.journal.byAction(sent.actionId);
        assert.equal(rows.length, 2, 'the switched-off work was not re-signed: its nonce got a cancel');
        assert.equal(rows[1]!.kind, 'cancel');
        assert.ok(rig.store.db.get("SELECT 1 FROM alerts WHERE key LIKE 'module-off-cancel:%'"), 'announced');
        chain.mine();
        clock.advance(1000);
        await lane.tick();
        const next = await lane.submit(nativeTopup(('0x' + '55'.repeat(20)) as Address, 1n));
        assert.equal(next.status, 'submitted', 'the lane serves the other modules again');
    } finally { rig.close(); }
});

test('KEEP-75: with no cancelGate (or global SEND off) a switched-off module\'s row still waits: nothing is signed', async () => {
    const { rig, chain, clock } = await sim();
    try {
        let p9On = true;
        const lane = await rig.lane(0, { options: { dropMs: 1, maxRebroadcasts: 0 }, semanticVerifiers: { p9: { ...p9Verifier, async preflight() {} } }, gate: (m: string) => m !== 'p9' || p9On });
        const sent = await lane.submit(p9Action('crankBuy', A, [T], 'buy', { token: T }));
        if (sent.status !== 'submitted') throw Error('submit');
        chain.mempool.clear();
        p9On = false;
        clock.advance(1000);
        await lane.tick();
        assert.equal(rig.journal.byAction(sent.actionId).length, 1);
    } finally { rig.close(); }
});

// ---- Audit round 2: R2-K-4, R2-K-5 (and R2-K-9: each KEEP-75 property, not just its path) ----
async function simCapped(maxGasPriceWei?: bigint) { const chain = new SimChain(), ep = new SimEndpoint('https://p9.sim', chain), clock = new FakeClock(); const rig = await Rig.open({ chainId: SIM_CHAIN_ID, transport: simNet(ep), urls: [{ url: ep.url, canSend: true }], now: clock.now, sleep: clock.sleep, ...(maxGasPriceWei ? { gas: { maxGasPriceWei } } : {}) }); return { chain, rig, clock }; }

test('R2-K-4 (audit proof inverted): a switched-off module\'s cancel, visible and fairly priced, is signed once; one bump only when stale, on the normal schedule', async () => {
    const { rig, chain, clock } = await simCapped();
    try {
        let p9On = true;
        const lane = await rig.lane(0, { options: { dropMs: 1000, maxRebroadcasts: 3 }, semanticVerifiers: { p9: { ...p9Verifier, async preflight() {} } },
            gate: (m: string) => m !== 'p9' || p9On, cancelGate: () => true, switchedOff: (m: string) => m === 'p9' && !p9On });
        const sent = await lane.submit(p9Action('crankBuy', A, [T], 'buy', { token: T }));
        if (sent.status !== 'submitted') throw Error('submit');
        p9On = false; // the crank tx is still in the mempool (visible, fairly priced)
        const cancels = () => rig.journal.byAction(sent.actionId).filter(r => r.kind === 'cancel');
        clock.advance(1100); await lane.tick();
        assert.equal(cancels().length, 1, 'one cancel for the switched-off nonce');
        const first = cancels()[0]!;
        // The cancel's own stale window is dropMs * (maxRebroadcasts + 2) = 5 s from its signing: nothing more inside it.
        for (let i = 0; i < 4; i++) { clock.advance(1100); await lane.tick(); }
        assert.equal(cancels().length, 1, 'no re-replacement every dropMs while it sits in the mempool fairly priced (was 3 in the audit)');
        // Past its stale window it follows the rule every transaction follows: bumps, each priced above the last.
        for (let i = 0; i < 3; i++) { clock.advance(1100); await lane.tick(); }
        const after = cancels();
        assert.ok(after.length >= 2, 'bumped once the cancel itself is stale');
        assert.ok(after[1]!.created_at - first.created_at >= 5000, 'the first bump comes only after the cancel\'s own stale window');
        for (let i = 1; i < after.length; i++) assert.ok(BigInt(after[i]!.gas_price) > BigInt(after[i - 1]!.gas_price));
        assert.equal(chain.mempool.size, 1, 'one transaction at the nonce');
        assert.equal(rig.store.db.get<{ n: number }>("SELECT count(*) n FROM alerts WHERE key LIKE 'module-off-cancel:%'")!.n, 1, 'announced once');
    } finally { rig.close(); }
});

test('R2-K-4: a switched-off module\'s cancel never bumps above the fee ceiling: it is stuck and the same raw rebroadcast', async () => {
    const { rig, clock } = await simCapped(35_000_000_000n); // the cancel (~31.6 gwei) fits; a +15% bump (~36.4 gwei) does not
    try {
        let p9On = true;
        const lane = await rig.lane(0, { options: { dropMs: 1000, maxRebroadcasts: 3 }, semanticVerifiers: { p9: { ...p9Verifier, async preflight() {} } },
            gate: (m: string) => m !== 'p9' || p9On, cancelGate: () => true, switchedOff: (m: string) => m === 'p9' && !p9On });
        const sent = await lane.submit(p9Action('crankBuy', A, [T], 'buy', { token: T }));
        if (sent.status !== 'submitted') throw Error('submit');
        p9On = false;
        for (let i = 0; i < 12; i++) { clock.advance(1100); await lane.tick(); }
        const cancels = rig.journal.byAction(sent.actionId).filter(r => r.kind === 'cancel');
        assert.equal(cancels.length, 1);
        assert.ok(cancels.every(r => BigInt(r.gas_price) <= 35_000_000_000n), 'nothing signed above the ceiling');
        assert.ok(rig.store.db.get("SELECT 1 FROM alerts WHERE key LIKE 'stuck:%' AND state='firing'"), 'stuck is raised instead of a bump over the ceiling');
    } finally { rig.close(); }
});

test('R2-K-5: a gate closed by anything but the operator\'s explicit OFF never cancels; an unreadable send.json alerts and leaves the row alone', async () => {
    const { rig, chain, clock } = await simCapped();
    try {
        let gateOpen = true, setting: boolean | null = false; // derived gate (e.g. p8LiveGate) vs the operator's switch
        const lane = await rig.lane(0, { options: { dropMs: 1, maxRebroadcasts: 0 }, semanticVerifiers: { p9: { ...p9Verifier, async preflight() {} } },
            gate: (m: string) => m !== 'p9' || gateOpen, cancelGate: () => true, switchedOff: (m: string) => m === 'p9' ? setting : false });
        const sent = await lane.submit(p9Action('crankBuy', A, [T], 'buy', { token: T }));
        if (sent.status !== 'submitted') throw Error('submit');
        chain.mempool.clear();
        gateOpen = false; // closed, but send.json does not say OFF (a derived gate: config fingerprint changed, a read failed)
        for (let i = 0; i < 5; i++) { clock.advance(1000); await lane.tick(); }
        assert.equal(rig.journal.byAction(sent.actionId).length, 1, 'derived gate: waits, as before KEEP-75');
        setting = null; // send.json unreadable (mid-edit, timeout)
        for (let i = 0; i < 5; i++) { clock.advance(1000); await lane.tick(); }
        assert.equal(rig.journal.byAction(sent.actionId).length, 1, 'a failed read is never a switch');
        const key = `module-switch-unread:${SIM_CHAIN_ID}:${lane.wallet}`;
        assert.equal(rig.store.db.get<{ severity: string; state: string }>('SELECT severity,state FROM alerts WHERE key=?', key)?.state, 'firing');
        assert.equal(rig.store.db.get("SELECT 1 FROM alerts WHERE key LIKE 'module-off-cancel:%'"), undefined);
        setting = true; // the operator's explicit OFF
        clock.advance(1000); await lane.tick();
        const rows = rig.journal.byAction(sent.actionId);
        assert.deepEqual(rows.map(r => r.kind), ['crankBuy', 'cancel'], 'only the explicit OFF cancels');
        assert.equal(rig.store.db.get<{ state: string }>('SELECT state FROM alerts WHERE key=?', key)!.state, 'resolved', 'a clean read settles the unread alert');
    } finally { rig.close(); }
});

test('R2-K-5: SendControl.switchedOff is true only for a literal false in a cleanly read send.json; a failed read is null', () => {
    const dir = mkdtempSync(join(tmpdir(), 'keeper-r2k5-')), file = join(dir, 'send.json');
    try {
        const c = new SendControl(file);
        assert.equal(c.switchedOff('p9'), null, 'missing file');
        writeFileSync(file, '{"send":true,"modules":{"p9":fal');
        assert.equal(c.switchedOff('p9'), null, 'partial write (mid-edit)');
        writeFileSync(file, '{"send":true}');
        assert.equal(c.switchedOff('p9'), null, 'no modules map');
        writeFileSync(file, JSON.stringify({ send: true, modules: { p9: false, p8: true, holders: true } }));
        assert.equal(c.switchedOff('p9'), true);
        assert.equal(c.switchedOff('p8'), false);
        assert.equal(c.switchedOff('p6p7'), false, 'absent is not an explicit OFF');
        assert.equal(c.switchedOff('holders', 'p9'), true, 'holder lane: the holders switch or the row\'s source module');
        assert.equal(c.switchedOff('holders', 'p8'), false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});
