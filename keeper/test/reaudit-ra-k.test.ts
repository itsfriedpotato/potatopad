import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Address } from 'viem';
import { SimChain, SimEndpoint, simNet, SIM_CHAIN_ID } from './fakes/chain.ts';
import { Rig } from './fakes/rig.ts';
import { FakeClock } from './fakes/arc.ts';
import { p9Action, p9Verifier } from '../src/modules/p9/receipts.ts';
import { nativeTopup, nativeTopupVerifier } from '../src/core/topup/index.ts';
import { SendControl } from '../src/core/supervisor/send-control.ts';
import { holderGateReason } from '../src/modules/holders/control.ts';

// Re-audit of round 2's fixes (docs/portal9/audit/round2/REAUDIT_KEEPER_SITE.md), M's rulings of 2026-10-13.
const A = ('0x' + '11'.repeat(20)) as Address, T = ('0x' + '22'.repeat(20)) as Address;
async function sim() { const chain = new SimChain(), ep = new SimEndpoint('https://p9.sim', chain), clock = new FakeClock(); const rig = await Rig.open({ chainId: SIM_CHAIN_ID, transport: simNet(ep), urls: [{ url: ep.url, canSend: true }], now: clock.now, sleep: clock.sleep }); return { chain, rig, clock }; }
/** A real SendControl over a temporary send.json and modules dir (the crank's gate for a crank lane is `control.allowed(m)` for p9). */
function sendControl() {
    const dir = mkdtempSync(join(tmpdir(), 'keeper-ra-k1-')), file = join(dir, 'send.json'), modules = join(dir, 'modules');
    mkdirSync(modules);
    writeFileSync(join(modules, 'p9.yaml'), 'mode: CRANK\nsend: true\nparams: {}\n');
    const env = { KEEPER_DB_PATH: join(dir, 'state.sqlite'), KEEPER_RPC_URLS: 'https://rpc.example', KEEPER_SEND: '1', KEEPER_MODULES_DIR: modules };
    return { dir, file, modules, control: new SendControl(file, env), set: (v: unknown) => writeFileSync(file, typeof v === 'string' ? v : JSON.stringify(v)) };
}

test('RA-K-1 (re-audit proof inverted): p9 key REMOVED from send.json: the stranded nonce still waits (only an explicit false cancels) but is alerted per nonce, warn then critical at the stale window, naming chain, wallet, nonce, module and why; resolved when the nonce resolves', async () => {
    const { chain, rig, clock } = await sim(), sc = sendControl();
    try {
        sc.set({ send: true, modules: { p9: true, ops: true } });
        const { control } = sc;
        const dropMs = 1000, maxRebroadcasts = 0, window = dropMs * (maxRebroadcasts + 2);
        const lane = await rig.lane(0, { options: { dropMs, maxRebroadcasts }, semanticVerifiers: { p9: { ...p9Verifier, async preflight() {} }, ops: nativeTopupVerifier },
            gate: (m: string) => control.allowed(m), cancelGate: () => control.allowed(), switchedOff: (m: string) => control.switchedOff(m),
            gateReason: (m: string) => control.closedReason(m) ?? 'open' });
        const sent = await lane.submit(p9Action('crankBuy', A, [T], 'buy', { token: T }));
        if (sent.status !== 'submitted') throw Error('submit');
        chain.mempool.clear(); // the node dropped it
        sc.set({ send: true, modules: { ops: true } }); // the operator removes the p9 line
        assert.equal(control.switchedOff('p9'), false, 'a missing key is not an explicit OFF (R2-K-5 kept)');
        const key = `module-gated:${SIM_CHAIN_ID}:${lane.wallet}:0`;
        const row = () => rig.store.db.get<{ severity: string; state: string; payload: string }>('SELECT severity, state, payload FROM alerts WHERE key = ?', key);
        clock.advance(10); await lane.tick();
        assert.equal(row()?.state, 'firing', 'alerted on the first tick it waits (the audit: no alert names it)');
        assert.equal(row()!.severity, 'warn');
        const p = JSON.parse(row()!.payload);
        assert.equal(p.chain, SIM_CHAIN_ID); assert.equal(p.wallet, lane.wallet); assert.equal(p.nonce, 0); assert.equal(p.module, 'p9');
        assert.match(p.reason, /modules has no p9 key/);
        assert.equal(p.staleWindowMs, window);
        assert.equal((await lane.submit(nativeTopup(('0x' + '55'.repeat(20)) as Address, 1n))).status, 'refused', 'the lane still waits (ruling: cancel only on the explicit false)');
        for (let i = 0; i < 3; i++) { clock.advance(dropMs); await lane.tick(); chain.mine(); }
        assert.equal(row()!.severity, 'critical', 'critical once it has waited the lane\'s stale window');
        assert.deepEqual(rig.journal.byAction(sent.actionId).map(r => r.kind), ['crankBuy'], 'never re-sent, never cancelled');
        // A non-boolean value: the whole file is invalid; the reason says so.
        sc.set({ send: true, modules: { p9: 'false', ops: true } });
        clock.advance(dropMs); await lane.tick();
        assert.match(JSON.parse(row()!.payload).reason, /modules\.p9 is not a boolean/);
        // The p9 yaml no longer sends (MONITOR): a derived gate, named.
        sc.set({ send: true, modules: { p9: true, ops: true } });
        writeFileSync(join(sc.modules, 'p9.yaml'), 'mode: MONITOR\nsend: false\nparams: {}\n');
        clock.advance(dropMs); await lane.tick();
        assert.match(JSON.parse(row()!.payload).reason, /p9 module's config does not allow sending/);
        assert.equal(row()!.state, 'firing');
        // Re-open the gate: the same raw is re-sent, lands, and the alert ends with the nonce.
        writeFileSync(join(sc.modules, 'p9.yaml'), 'mode: CRANK\nsend: true\nparams: {}\n');
        clock.advance(dropMs); await lane.tick(); chain.mine(); clock.advance(dropMs); await lane.tick();
        assert.equal(chain.nonceOf(lane.wallet), 1);
        assert.equal(row()!.state, 'resolved', 'resolved when the nonce resolves');
    } finally { rig.close(); rmSync(sc.dir, { recursive: true, force: true }); }
});

test('RA-K-1: an explicit false still cancels (no module-gated alert); a cancel the lane decided on is never blocked by the module gate (it follows cancelGate only)', async () => {
    const { chain, rig, clock } = await sim();
    try {
        let gateOpen = true, off: boolean | null = false, cancelOpen = true;
        const lane = await rig.lane(0, { options: { dropMs: 1000, maxRebroadcasts: 0 }, semanticVerifiers: { p9: { ...p9Verifier, async preflight() {} } },
            gate: (m: string) => m !== 'p9' || gateOpen, cancelGate: () => cancelOpen, switchedOff: (m: string) => m === 'p9' ? off : false });
        const sent = await lane.submit(p9Action('crankBuy', A, [T], 'buy', { token: T }));
        if (sent.status !== 'submitted') throw Error('submit');
        gateOpen = false; off = true; // the operator's explicit OFF: KEEP-75 cancels
        clock.advance(1100); await lane.tick();
        assert.deepEqual(rig.journal.byAction(sent.actionId).map(r => r.kind), ['crankBuy', 'cancel']);
        assert.equal(rig.store.db.get("SELECT 1 FROM alerts WHERE key LIKE 'module-gated:%'"), undefined, 'an explicit OFF is not a wait');
        // The node drops the cancel, and the operator then removes the p9 line instead of leaving it false: the module
        // gate stays closed with no explicit OFF. Before the fix the decided cancel waited here forever (the audit's
        // "such a cancel is no longer rebroadcast or bumped").
        chain.mempool.clear(); off = false;
        cancelOpen = false;
        for (let i = 0; i < 3; i++) { clock.advance(1100); await lane.tick(); }
        assert.equal(chain.mempool.size, 0, 'with sending off globally (cancelGate closed) the cancel waits');
        cancelOpen = true;
        for (let i = 0; i < 3; i++) { clock.advance(1100); await lane.tick(); }
        assert.equal(chain.mempool.size, 1, 'the cancel is re-sent under cancelGate alone');
        chain.mine(); clock.advance(1100); await lane.tick();
        assert.equal(chain.nonceOf(lane.wallet), 1, 'the nonce is filled; the lane is free');
        assert.equal(rig.store.db.get("SELECT 1 FROM alerts WHERE key LIKE 'module-gated:%' AND state = 'firing'"), undefined);
    } finally { rig.close(); }
});

test('RA-K-1: SendControl.closedReason is null exactly when allowed() is true, and names the reason otherwise', () => {
    const sc = sendControl();
    try {
        const { control } = sc;
        const cases: [unknown, string, RegExp | null][] = [
            ['{"send":true,"modules":{"p9":tr', 'p9', /cannot be read or parsed/],
            [{ send: false, modules: { p9: true } }, 'p9', /send is not true/],
            [{ send: true }, 'p9', /modules is missing/],
            [{ send: true, modules: { p9: true }, typo: 1 }, 'p9', /only the keys/],
            [{ send: true, modules: { p9: true, typo: true } }, 'p9', /modules\.typo is not a known module/],
            [{ send: true, modules: { p9: 1 } }, 'p9', /modules\.p9 is not a boolean/],
            [{ send: true, modules: { ops: true } }, 'p9', /no p9 key/],
            [{ send: true, modules: { p9: false } }, 'p9', /modules\.p9 is false/],
            [{ send: true, modules: { p9: true } }, 'p9', null],
            [{ send: true, modules: { ops: true } }, 'ops', null],
            [{ send: true, modules: { p6p7: true } }, 'p6p7', /p6p7 module's config does not allow sending/],
        ];
        for (const [file, m, want] of cases) {
            sc.set(file);
            const r = control.closedReason(m);
            assert.equal(control.allowed(m), r === null, JSON.stringify(file));
            if (want === null) assert.equal(r, null); else assert.match(r ?? '', want, JSON.stringify(file));
        }
    } finally { rmSync(sc.dir, { recursive: true, force: true }); }
});

test('RA-K-1: the holder lane names why its gate is closed (holders switch, source module, policy, P8 live gate)', () => {
    const closed: Record<string, string | null> = { holders: null, p6p7: null, p9: null, p8: null };
    const control = { closedReason: (m: string) => closed[m] ?? null };
    assert.match(holderGateReason(control, true, () => undefined, 'p9'), /p9 gate is closed/);
    assert.match(holderGateReason(control, false, () => undefined, 'p9'), /policy\.p9 is false/);
    assert.match(holderGateReason(control, true, () => undefined, 'p8'), /policy\.p8 is false/);
    assert.match(holderGateReason(control, true, () => false, 'p8'), /P8 live gate is closed/);
    closed.p6p7 = 'send.json modules.p6p7 is false';
    assert.equal(holderGateReason(control, true, () => undefined, 'holders'), 'send.json modules.p6p7 is false');
    closed.holders = 'send.json modules has no holders key (a missing key is not a switch-off)';
    assert.match(holderGateReason(control, true, () => true, 'p9'), /no holders key/, 'the holders switch first');
});
