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
