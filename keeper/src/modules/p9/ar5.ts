/**
 * Run B13 item 5 (Andrew's round-6 finding): AR-5, the spec's accepted risk (PRD v2.31 §15, risk register AR-5):
 * "Circle may blocklist any address. A blocked recipient's own payout reverts; nobody else's does." and (v2.20, R14
 * Q1) "A launch whose escrow its quote's issuer has blocklisted cannot pay any lane, so its executed cranks revert
 * inside `drawBudget` (not a skip). The keeper simulates every crank (§8.4) and never sends it." Arc's WETH checks
 * the USDC blocklist on every transfer too (v2.21, R18 Q2).
 *
 * The revert's shape: the escrow's `_pay` (and the router's withdraw) move the quote with OpenZeppelin SafeERC20, which
 * bubbles the token's revert data raw, so the Portal 9 call reverts with Circle's FiatToken `Error(string)`
 * ("Blacklistable: account is blacklisted") inside it: eth_simulateV1 answers `calls[0].error` = { code 3, message
 * "execution reverted: Blacklistable: account is blacklisted", data 0x08c379a0… }, which the P9 simulator keeps as
 * the receipt's `revert` text (simulation.ts revertText). `ar5Revert` decodes that data (or matches the message).
 *
 * The keeper's response: a named alert `p9:ar-5:<target>` (warn; the launch, the leg and the addresses the payment
 * moves between, and the ones the quote's `isBlacklisted` confirms when it answers), and a hold on that one target
 * for AR5_HOLD_BLOCKS (about an hour) before it is simulated again, so a blocklisted escrow or recipient costs one
 * simulation an hour, not one per pass (no retry storm). Nothing is ever sent for it (the simulation never proves).
 * The alert resolves when a later simulation of the target proves.
 */
import { decodeErrorResult, parseAbiItem } from 'viem';
import type { Address, Hex } from 'viem';
import type { Store } from '../../core/store/index.ts';
import type { Logger } from '../../core/log/index.ts';
import type { Action as SendAction } from '../../core/sender/index.ts';
import { raiseAlert, resolveAlert } from '../../core/alerts/index.ts';
import { getRuntime, setRuntime } from '../../core/api/observations.ts';
import type { Launch } from './read.ts';
import { unwrapRevert } from './abi.ts';

/** About one hour at Arc's 0.5 s blocks: how long a blocklisted target waits before its next simulation. */
export const AR5_HOLD_BLOCKS = 7200n;
export const AR5_ALERT_PREFIX = 'p9:ar-5:';
const ERROR_STRING = [parseAbiItem('error Error(string)')];
const ERROR_SELECTOR = /^0x08c379a0/i;
/**
 * Circle's FiatToken wording ("Blacklistable: account is blacklisted"); "blocklist" for a token that says so; and (run
 * B16 item 7, Andrew round 7) Arc's native USDC, whose ERC-20 interface reverts a transfer from or to a blocked
 * address with `Error("Blocked address")`.
 */
const BLOCKLIST = /blacklist|blocklist|blocked address/i;

/** The blocklist revert inside a Portal 9 call's simulation (`ReceiptLike.revert`), or undefined for any other revert. */
export function ar5Revert(revert: string | undefined): { message: string } | undefined {
    if (!revert) return undefined;
    let parsed: { error?: unknown; message?: unknown; data?: unknown } | undefined;
    try { parsed = JSON.parse(revert) as typeof parsed; } catch { parsed = undefined; }
    // Round 8 T8 (T16): inside a v4 settle the token's revert comes wrapped in WrappedError (0x90bfb865): unwrap it.
    // revertText also keeps the inner revert as `inner`, so a long WrappedError cut at its length limit still decodes.
    const raw = parsed && typeof parsed === 'object' ? parsed.data : undefined;
    const inner = parsed && typeof parsed === 'object' ? (parsed as { inner?: unknown }).inner : undefined;
    const data = typeof inner === 'string' && ERROR_SELECTOR.test(inner) ? inner : unwrapRevert(raw);
    if (typeof data === 'string' && ERROR_SELECTOR.test(data)) {
        try {
            const d = decodeErrorResult({ abi: ERROR_STRING, data: data as Hex });
            const message = String((d.args ?? [])[0] ?? '');
            if (BLOCKLIST.test(message)) return { message };
        } catch { /* not an Error(string) */ }
    }
    // A fallback receipt (eth_call) or an endpoint that strips data: the message text names the blocklist.
    for (const text of [parsed?.error, parsed?.message, parsed === undefined ? revert : undefined])
        if (typeof text === 'string' && BLOCKLIST.test(text)) return { message: text.replace(/^execution reverted:\s*/i, '') };
    return undefined;
}

export interface Ar5Parties { leg: string; from: Address; to: Address | null }
/** The leg a P9 action pays, the address it pays from (the escrow or the router) and the recipient when known. */
export function ar5Parties(action: SendAction, launch: Launch | undefined, router: Address): Ar5Parties {
    let match: Record<string, unknown> = {};
    try { match = (JSON.parse(action.proof[0]?.semantic ?? '{}') as { match?: Record<string, unknown> }).match ?? {}; } catch { /* no descriptor */ }
    const address = (x: unknown): Address | null => typeof x === 'string' && /^0x[0-9a-fA-F]{40}$/.test(x) ? x.toLowerCase() as Address : null;
    const escrow = launch?.escrow ?? (action.to as Address);
    switch (action.kind) {
        // The BUY group draws the burn lane, the LIQUIDITY group its own: escrow → lane executor (drawBudget).
        case 'crankBuy': return { leg: 'burn', from: escrow, to: action.to.toLowerCase() as Address };
        case 'crankLiquidity': return { leg: 'liquidity', from: escrow, to: action.to.toLowerCase() as Address };
        case 'claimDividendsFor': return { leg: 'dividend', from: escrow, to: address(match.holder) };
        case 'claimCreator': case 'claimCreatorEpoch': case 'claimCreatorLeg': return { leg: 'creator', from: escrow, to: address(match.payee) };
        case 'pushTreasury': return { leg: 'treasury', from: escrow, to: router.toLowerCase() as Address };
        case 'withdraw': return { leg: `router:${String(match.leg ?? '')}`, from: router.toLowerCase() as Address, to: null };
        case 'redeem': case 'distribute': case 'sweepNativeDust': return { leg: 'router', from: router.toLowerCase() as Address, to: null };
        default: return { leg: action.kind, from: action.to.toLowerCase() as Address, to: null };
    }
}

/** Targets keep their case: the kind in `<token>:crankBuy` is case-sensitive (the token part is lowercase already). */
const holdKey = (target: string) => `p9:ar5-hold:${target}`;
export interface Ar5Hold { untilBlock: string; since: number; leg: string; message: string }
/** True while the target's hold has not expired at `block`. */
export function ar5Held(store: Store, target: string, block: bigint): boolean {
    const hold = getRuntime<Ar5Hold>(store, holdKey(target));
    return hold !== undefined && BigInt(hold.untilBlock) > block;
}
/** The target's hold ends and its alert resolves: a later simulation of it proved. */
export function clearAr5(store: Store, target: string, now = Date.now()): void {
    if (getRuntime<Ar5Hold>(store, holdKey(target)) === undefined) return;
    store.db.run('DELETE FROM keeper_runtime WHERE key=?', holdKey(target));
    resolveAlert(store, AR5_ALERT_PREFIX + target, now);
}
/** Hold the target for AR5_HOLD_BLOCKS and raise (or re-raise) its alert with the token, the leg and the addresses. */
export function holdAr5(store: Store, log: Logger, input: { target: string; token: Address; parties: Ar5Parties; blocklisted: Address[] | null; message: string; revert: string | undefined; block: bigint }, now = Date.now()): Ar5Hold {
    const hold: Ar5Hold = { untilBlock: (input.block + AR5_HOLD_BLOCKS).toString(), since: now, leg: input.parties.leg, message: input.message };
    setRuntime(store, holdKey(input.target), hold, now);
    raiseAlert(store, log, AR5_ALERT_PREFIX + input.target, 'warn', {
        token: input.token.toLowerCase(), leg: input.parties.leg, target: input.target, from: input.parties.from, to: input.parties.to,
        blocklisted: input.blocklisted, revert: input.message, revertData: input.revert ?? null, block: input.block.toString(), retryBlock: hold.untilBlock,
        note: 'AR-5: the quote issuer (Circle) blocklisted the escrow or the recipient, so this payout reverts (nobody else\'s does). Nothing is sent for it; it is simulated again after retryBlock. `blocklisted` is what the quote\'s isBlacklisted answered for `from` and `to` (null when the quote has no such read).' }, now);
    return hold;
}
