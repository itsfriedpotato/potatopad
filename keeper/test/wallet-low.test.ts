/** Day-one D1 item 5: wallet-low fires below the cost of one send at the gas ceiling, not a fixed $5. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/core/store/index.ts';
import { recordSnapshot, status } from '../src/core/api/status.ts';
import type { RuntimeSnapshot, WalletSnapshot } from '../src/core/api/status.ts';
import { evaluateAlerts } from '../src/core/alerts/engine.ts';
import { nullLogger } from '../src/core/log/index.ts';

const gwei = 1_000_000_000n;
// One send at the ceiling: 30M gas × 50 gwei = 1.5e18 wei.
const ONE_SEND = 30_000_000n * 50n * gwei;
const w = (address: string, balanceWei: string | null): WalletSnapshot => ({ address, role: 'crank', balanceWei, balanceUsd: null, gasFloorWei: '0' });
const snap = (oneSendWei: string | null, wallets: WalletSnapshot[]): RuntimeSnapshot => ({ portals: [], wallets, dailyBurnUsd: null, oneSendWei });
const state = (s: Store, key: string) => s.db.get<{ state: string; payload: string }>("SELECT state,payload FROM alerts WHERE key=?", key);

test('a lane wallet below one send alerts; at or above it does not; threshold tracks the ceiling', () => {
    const s = Store.open(':memory:'), now = 1000;
    recordSnapshot(s, snap(String(ONE_SEND), [
        w('poor', String(ONE_SEND - 1n)),      // one wei short of one send
        w('exact', String(ONE_SEND)),           // exactly one send
        w('rich', String(ONE_SEND * 10n)),
    ]), now);
    evaluateAlerts(s, nullLogger, status(s, [], now), now);
    assert.equal(state(s, 'wallet-low:poor')?.state, 'firing', 'cannot afford one send');
    assert.equal(JSON.parse(state(s, 'wallet-low:poor')!.payload).oneSendWei, String(ONE_SEND));
    assert.equal(state(s, 'wallet-low:exact'), undefined, 'exactly one send is enough');
    assert.equal(state(s, 'wallet-low:rich'), undefined);

    // A $5-equivalent balance (~0.0016 ETH) that would have passed the old fixed test now alerts, because it
    // is far below one 1.5-ETH send; and a 1-ETH balance that the old test would have alerted on stays quiet
    // only if it still clears the ceiling — here 1 ETH < 1.5 ETH, so it correctly alerts.
    const s2 = Store.open(':memory:');
    recordSnapshot(s2, snap(String(ONE_SEND), [w('oneEth', String(10n ** 18n))]), now);
    evaluateAlerts(s2, nullLogger, status(s2, [], now), now);
    assert.equal(state(s2, 'wallet-low:oneEth')?.state, 'firing', '1 ETH < 1.5 ETH one-send cost -> low');
    s.close(); s2.close();
});

test('with sending off (oneSendWei null) there is no send to afford, so no wallet-low alert', () => {
    const s = Store.open(':memory:'), now = 1000;
    recordSnapshot(s, snap(null, [w('any', '1')]), now);
    evaluateAlerts(s, nullLogger, status(s, [], now), now);
    assert.equal(state(s, 'wallet-low:any'), undefined);
    s.close();
});

test('AF-23: a lane funded between one send and floor + one send warns (wallet-underfunded), repeated like wallet-low', () => {
    const s = Store.open(':memory:'), now = 1000, FLOOR = 4n * gwei;
    const f = (address: string, balance: bigint): WalletSnapshot => ({ ...w(address, String(balance)), floorWei: String(FLOOR) });
    recordSnapshot(s, snap(String(ONE_SEND), [
        f('short', ONE_SEND - 1n),               // below one send: wallet-low, not this band
        f('oneSend', ONE_SEND),                  // the band's lower edge
        f('justUnder', ONE_SEND + FLOOR - 1n),   // one wei short of floor + one send
        f('enough', ONE_SEND + FLOOR),           // exactly floor + one send: the lane can send
    ]), now);
    evaluateAlerts(s, nullLogger, status(s, [], now), now);
    assert.equal(state(s, 'wallet-low:short')?.state, 'firing');
    assert.equal(state(s, 'wallet-underfunded:short'), undefined, 'under one send is wallet-low only');
    for (const k of ['oneSend', 'justUnder']) {
        const a = state(s, `wallet-underfunded:${k}`);
        assert.equal(a?.state, 'firing', `${k} is in the band`);
        assert.equal(JSON.parse(a!.payload).neededWei, String(ONE_SEND + FLOOR));
        assert.equal(state(s, `wallet-low:${k}`), undefined, `${k}: wallet-low stays quiet, which was the gap`);
    }
    assert.equal(state(s, 'wallet-underfunded:enough'), undefined);
    assert.equal(s.db.get<{ severity: string }>("SELECT severity FROM alerts WHERE key='wallet-underfunded:oneSend'")!.severity, 'warn');
    // Repeated like wallet-low: both are conditions on the same delivery schedule; funding it resolves it.
    recordSnapshot(s, snap(String(ONE_SEND), [f('oneSend', ONE_SEND + FLOOR)]), now + 1);
    evaluateAlerts(s, nullLogger, status(s, [], now + 1), now + 1);
    assert.equal(state(s, 'wallet-underfunded:oneSend')?.state, 'resolved');
    // Without a recorded effective floor the operations gasFloorWei is used; a zero floor has no band.
    const s2 = Store.open(':memory:');
    recordSnapshot(s2, snap(String(ONE_SEND), [{ ...w('ops', String(ONE_SEND + 1n)), gasFloorWei: '2' }, w('zero', String(ONE_SEND))]), now);
    evaluateAlerts(s2, nullLogger, status(s2, [], now), now);
    assert.equal(state(s2, 'wallet-underfunded:ops')?.state, 'firing');
    assert.equal(state(s2, 'wallet-underfunded:zero'), undefined);
    // Not sending: no send to afford, no band.
    const s3 = Store.open(':memory:');
    recordSnapshot(s3, snap(null, [f('idle', 1n)]), now);
    evaluateAlerts(s3, nullLogger, status(s3, [], now), now);
    assert.equal(state(s3, 'wallet-underfunded:idle'), undefined);
    s.close(); s2.close(); s3.close();
});

test('AF-23: wallet-underfunded is delivered on the same re-send schedule as wallet-low', () => {
    const s = Store.open(':memory:'), t0 = 1000;
    recordSnapshot(s, snap(String(ONE_SEND), [{ ...w('band', String(ONE_SEND)), floorWei: '5' }, w('low', '1')]), t0);
    evaluateAlerts(s, nullLogger, status(s, [], t0), t0);
    const row = (k: string) => s.db.get<Record<string, unknown>>('SELECT severity,state,first_at,count FROM alerts WHERE key=?', k);
    const band = row('wallet-underfunded:band'), low = row('wallet-low:low');
    assert.deepEqual({ ...band, first_at: 0 }, { ...low, first_at: 0 }, 'same severity, state and count: one condition class');
    s.close();
});
