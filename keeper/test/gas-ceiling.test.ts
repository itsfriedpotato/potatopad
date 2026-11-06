/** Day-one D1 item 8: gas price above the ceiling alerts after a bounded time, not only via 15-min send-idle. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/core/store/index.ts';
import { recordSnapshot, status } from '../src/core/api/status.ts';
import type { RuntimeSnapshot } from '../src/core/api/status.ts';
import { evaluateAlerts, GAS_OVER_CEILING_MS } from '../src/core/alerts/engine.ts';
import { nullLogger } from '../src/core/log/index.ts';

const gwei = 1_000_000_000n;
const snap = (gasPriceWei: string | null, gasCeilingWei: string | null): RuntimeSnapshot => ({ portals: [], wallets: [], dailyBurnUsd: null, gasPriceWei, gasCeilingWei });
const alert = (s: Store) => s.db.get<{ state: string; payload: string }>("SELECT state,payload FROM alerts WHERE key='gas-over-ceiling'");

test('gas above the ceiling fires only after the bounded sustained time, with no targets and no sends', () => {
    const s = Store.open(':memory:');
    const ceiling = String(50n * gwei);
    const over = () => { recordSnapshot(s, snap(String(80n * gwei), ceiling), t); evaluateAlerts(s, nullLogger, status(s, [], t), t); };
    let t = 1000; over();
    assert.notEqual(alert(s)?.state, 'firing', 'not fired before the bounded time elapses');
    t = 1000 + GAS_OVER_CEILING_MS - 1; over();
    assert.notEqual(alert(s)?.state, 'firing');
    t = 1000 + GAS_OVER_CEILING_MS; over();
    assert.equal(alert(s)!.state, 'firing', 'fires after the bounded sustained time, independent of send-idle');
    const p = JSON.parse(alert(s)!.payload);
    assert.equal(p.gasPriceWei, String(80n * gwei));
    assert.equal(p.gasCeilingWei, ceiling);
    s.close();
});

test('gas back at or below the ceiling resolves the alert', () => {
    const s = Store.open(':memory:');
    const ceiling = String(50n * gwei);
    let t = 1000;
    recordSnapshot(s, snap(String(80n * gwei), ceiling), t); evaluateAlerts(s, nullLogger, status(s, [], t), t);
    t = 1000 + GAS_OVER_CEILING_MS; recordSnapshot(s, snap(String(80n * gwei), ceiling), t); evaluateAlerts(s, nullLogger, status(s, [], t), t);
    assert.equal(alert(s)!.state, 'firing');
    t += 1; recordSnapshot(s, snap(String(50n * gwei), ceiling), t); evaluateAlerts(s, nullLogger, status(s, [], t), t);
    assert.equal(alert(s)!.state, 'resolved', 'at the ceiling is not over it');
    s.close();
});

test('a monitor-only keeper (no ceiling observed) raises no gas alert', () => {
    const s = Store.open(':memory:'), t = 1000;
    recordSnapshot(s, snap(null, null), t); evaluateAlerts(s, nullLogger, status(s, [], t), t);
    assert.equal(alert(s), undefined);
    s.close();
});
