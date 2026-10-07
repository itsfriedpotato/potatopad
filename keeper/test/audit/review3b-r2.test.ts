/** Keeper audit step 3b, adversarial review round 2: R2-1 repro (by the reviewer), kept as a regression test. */
// Review round 2 (step 3b), R2-1 repro: work already done (nothing owed) still "proves" in the final-gas preflight.
// The pinned contracts (contracts-portal9/out ASTs) emit the proving event with amount 0 instead of reverting:
//   Escrow._claimDividends: emit DividendClaimed(holder, msg.sender, owed)  (owed may be 0)
//   Escrow._claimLeg:       emit CreatorClaimed(token, i, payee, msg.sender, owed, ...)  (owed may be 0)
//   FeeRouter.withdraw:     if (amount == 0) { emit Withdrawn(leg, token, wallet, 0); return; }
//   FeeRouter.redeem:       emit Redeemed(quote, amount)  (amount may be 0)
//   FeeRouter._distribute:  if (balance <= alloc) { emit Distributed(token, 0, 0, 0, bps); return; }
//   Escrow.pushTreasury:    emit TreasuryPushed(tre, forfeit)  (both may be 0)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, encodeEventTopics } from 'viem';
import type { Address, Hex } from 'viem';
import { createP9Verifier } from '../../src/modules/p9/simulation.ts';
import { event } from '../../src/modules/p9/abi.ts';
import { p9Action, verifyP9 } from '../../src/modules/p9/receipts.ts';
import type { Log } from '../../src/modules/p9/read.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const W = a(99), TOKEN = a(1), ESC = a(2), ROUTER = a(10), QUOTE = a(6), PAYEE = a(20), HOLDER = a(30);
function log(contract: Parameters<typeof event>[0], name: string, args: Record<string, unknown>, address: Address): Log {
  const e = event(contract, name);
  return { address, topics: encodeEventTopics({ abi: [e], eventName: name, args } as never) as Hex[], data: encodeAbiParameters(e.inputs.filter(i => !i.indexed), e.inputs.filter(i => !i.indexed).map(i => args[i.name!])) };
}
// What the chain answers once the work is already done (owed 0), per the pinned contract bodies above.
const cases = [
  { action: p9Action('claimDividendsFor', ESC, [HOLDER], `${TOKEN}:dividend:${HOLDER}`, { holder: HOLDER, caller: W }),
    logs: [log('Escrow', 'DividendClaimed', { holder: HOLDER, caller: W, amount: 0n }, ESC)] },
  { action: p9Action('claimCreatorLeg', ESC, [3n, 0n], `${TOKEN}:creator:3:0`, { token: TOKEN, leg: 0n, payee: PAYEE, caller: W }),
    logs: [log('Escrow', 'CreatorClaimed', { token: TOKEN, leg: 0n, payee: PAYEE, caller: W, amount: 0n, selfActive: false, byCreatorOfRecord: false }, ESC)] },
  { action: p9Action('withdraw', ROUTER, [0, QUOTE], `router:withdraw:0:${QUOTE}`, { leg: 0, token: QUOTE }),
    logs: [log('FeeRouter', 'Withdrawn', { leg: 0, token: QUOTE, wallet: a(50), amount: 0n }, ROUTER)] },
  { action: p9Action('redeem', ROUTER, [QUOTE], `router:redeem:${QUOTE}`, { quote: QUOTE }),
    logs: [log('FeeRouter', 'Redeemed', { quote: QUOTE, amount: 0n }, ROUTER)] },
  { action: p9Action('distribute', ROUTER, [QUOTE], `router:distribute:${QUOTE}`, { token: QUOTE }),
    logs: [log('FeeRouter', 'Distributed', { token: QUOTE, amount: 0n, toBuyback: 0n, toTeam: 0n, buybackBps: 5000 }, ROUTER)] },
  { action: p9Action('pushTreasury', ESC, [], `${TOKEN}:treasury`, {}),
    logs: [log('Escrow', 'TreasuryPushed', { amount: 0n, poolForfeit: 0n }, ESC)] },
];

test('review R2-1: a final-gas preflight of work already done (a zero-amount proving event) refuses', async () => {
  const signed: string[] = [];
  for (const c of cases) {
    const rpc = { async request<T>(method: string, params: unknown[] = []): Promise<T> {
      if (method === 'eth_blockNumber') return '0x64' as T;
      const parent = BigInt(params[1] as string);
      return [{ number: '0x' + (parent + 1n).toString(16), calls: [{ status: '0x1', logs: c.logs }] }] as T;
    } };
    try { await createP9Verifier(rpc).preflight!(c.action, W, 3_000_000n); signed.push(c.action.kind); } catch { /* refused: correct */ }
  }
  assert.deepEqual(signed, [], `preflight proved already-done work for: ${signed.join(', ')}`);
});

test('review R2-1: an included zero-amount receipt is not "proved" (silent-noop fires)', () => {
  const proved = cases.filter(c => verifyP9({ status: '0x1', blockNumber: '0x65', logs: c.logs as never }, c.action.proof, c.action.kind).verdict === 'proved').map(c => c.action.kind);
  assert.deepEqual(proved, [], `zero-amount receipts verified as proved: ${proved.join(', ')}`);
});

test('review R2-1: a surplus-only treasury push (TreasuryPushed 0,0 plus DividendSurplusPushed) still proves; paid work still proves', () => {
  const push = p9Action('pushTreasury', ESC, [], `${TOKEN}:treasury`, {});
  const surplus = [log('Escrow', 'TreasuryPushed', { amount: 0n, poolForfeit: 0n }, ESC), log('Escrow', 'DividendSurplusPushed', { amount: 5n }, ESC)];
  assert.equal(verifyP9({ status: '0x1', blockNumber: '0x65', logs: surplus as never }, push.proof, push.kind).verdict, 'proved');
  const claim = cases[0]!.action, paidLogs = [log('Escrow', 'DividendClaimed', { holder: HOLDER, caller: W, amount: 7n }, ESC)];
  assert.equal(verifyP9({ status: '0x1', blockNumber: '0x65', logs: paidLogs as never }, claim.proof, claim.kind).verdict, 'proved');
});
