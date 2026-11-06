import type { SemanticVerifier } from '../../core/sender/index.ts';
import { ARC_MAX_TX_GAS, GasRefusal } from '../../core/gas/index.ts';
import { p9Verifier, verifyP9 } from './receipts.ts';
import { WRAPPED_ERROR_SELECTOR, revertName, unwrapRevert } from './abi.ts';
import { headerTimestamp, simulateV1Params } from '../../core/rpc/simulate.ts';
import type { Address } from 'viem';
import type { Action } from '../../core/sender/index.ts';
import type { ReceiptLike } from '../../core/verify/index.ts';
import type { ReadRpc } from './read.ts';
import type { ActionSimulator } from './planner.ts';
import { DeterministicRpcError, ExecutionRevert } from '../../core/rpc/errors.ts';
import type { Store } from '../../core/store/index.ts';
import type { Logger } from '../../core/log/index.ts';
import { raiseAlert, resolveAlert } from '../../core/alerts/index.ts';
import { DEGRADED_SIMULATE_ALERT } from '../../core/alerts/engine.ts';
import { getRuntime, setRuntime } from '../../core/api/observations.ts';

/**
 * DR-K-13 (M, 2026-10-12, final; delivery per M 2026-10-13, decision 2, R2-K-6): the eth_call fallback is allowed ONLY as
 * a degraded mode with a CRITICAL alert, never as normal operation. Every fallback use refreshes the critical alert row at
 * that moment (`lastUsedAt`, count), from whichever process used it (crank planning, a lane's final-gas preflight, the
 * holder service), before the eth_call is made. Delivery (engine.ts `due`): a page at the FIRST use of an episode, then
 * hourly while uses continue; no page while nothing uses it. It resolves only when eth_simulateV1 is served again AND no
 * process has used the fallback for FALLBACK_SETTLE_MS; the return to normal is announced (`rpc:simulate-restored`,
 * info). The crank's alert job settles it in every process setup (holder-only P9 included); the holder settles it too.
 */
export const FALLBACK_SETTLE_MS = 5 * 60_000;
const FALLBACK_AT = 'rpc:simulate-fallback-at';
export type FallbackHook = (action: Action) => void;
export function markSimulateFallback(store: Store, log: Logger, kind: string, now = Date.now()): void {
    setRuntime(store, FALLBACK_AT, now, now);
    raiseAlert(store, log, DEGRADED_SIMULATE_ALERT, 'critical', { degraded: true, lastAction: kind, lastUsedAt: now,
        note: 'DEGRADED: eth_simulateV1 unavailable; P9 is using the eth_call fallback (spec §8.4, DR-K-13): sends are gated on a non-reverting eth_call, not on proven semantic logs. Restore an endpoint that serves eth_simulateV1.' }, now);
}
/** The crank's way back: called each pass while eth_simulateV1 is served. Returns true once normal (nothing firing). */
export function settleSimulateFallback(store: Store, log: Logger, now = Date.now()): boolean {
    const row = store.db.get<{ first_at: number }>("SELECT first_at FROM alerts WHERE key=? AND state='firing'", DEGRADED_SIMULATE_ALERT);
    if (!row) return true;
    const last = getRuntime<number>(store, FALLBACK_AT);
    if (last !== undefined && now - last < FALLBACK_SETTLE_MS) return false;
    resolveAlert(store, DEGRADED_SIMULATE_ALERT, now);
    raiseAlert(store, log, 'rpc:simulate-restored', 'info', { degradedSince: row.first_at, degradedMs: now - row.first_at, lastFallbackAt: last ?? null,
        note: 'eth_simulateV1 is served again and no process has used the eth_call fallback for 5 min: P9 is back to normal operation.' }, now, { event: true });
    return true;
}

/** R2-K-6: settle from any process that can probe eth_simulateV1 (served now, or served again on a re-probe). */
export async function settleSimulateFallbackIfServed(store: Store, log: Logger, rpc: { supports(method: string): boolean; recheckSimulate(): Promise<boolean> }, now = Date.now()): Promise<boolean> {
    if (!store.db.get("SELECT 1 FROM alerts WHERE key=? AND state='firing'", DEGRADED_SIMULATE_ALERT)) return true;
    if (!rpc.supports('eth_simulateV1') && !(await rpc.recheckSimulate())) return false;
    return settleSimulateFallback(store, log, now);
}

/** Day-one D1 item 6: classify the two errors that drive the eth_call fallback (robust to fake rpcs in tests). */
function unsupported(e: unknown): boolean {
    return e instanceof DeterministicRpcError ? e.kind === 'unsupported' : typeof e === 'object' && e !== null && (e as { kind?: unknown }).kind === 'unsupported';
}
function executionRevert(e: unknown): boolean {
    return e instanceof ExecutionRevert || (typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'ExecutionRevert');
}

/** Official Geth eth_simulateV1 schema: https://geth.ethereum.org/docs/interacting-with-geth/rpc/ns-eth
 * Simulates one next block on the pinned parent. No balance/state overrides, signatures or broadcasts.
 * Day-one D1 item 6: when no endpoint serves eth_simulateV1 (-32601 everywhere) the call falls back to
 * eth_call (spec §8.4), which cannot return proving logs — the result is marked `fallback` and accepted in
 * degraded mode, and the crank raises a CRITICAL alert. Any OTHER simulateV1 error still throws.
 */
export class P9Simulator implements ActionSimulator {
    readonly rpc: ReadRpc;
    readonly maxGas: bigint;
    /** Day-one D1 follow-up: true once this simulator has had to use the eth_call fallback; cleared when a
     * real eth_simulateV1 answers again. Read by the planner/module to guard against re-sending silent no-ops. */
    fallbackActive = false;
    /** DR-K-13: the degraded-mode alert sink. Without one the fallback is refused (the unsupported error is thrown). */
    readonly onFallback: FallbackHook | undefined;
    constructor(rpc: ReadRpc, maxGas: bigint, onFallback?: FallbackHook) {
        if (maxGas <= 0n) throw Error('positive gas ceiling required');
        // Run B13 item 4: a simulation above Arc's per-transaction cap proves nothing about a sendable transaction.
        if (maxGas > ARC_MAX_TX_GAS) throw Error(`P9 simulation gas ${maxGas} is above Arc's per-transaction gas cap ${ARC_MAX_TX_GAS}`);
        this.rpc = rpc; this.maxGas = maxGas; this.onFallback = onFallback;
    }
    async simulate(action: Action, from: Address, parent: bigint): Promise<ReceiptLike> {
        if (parent < 0n || (action.value ?? 0n) !== 0n)
            throw Error('invalid P9 simulation');
        let response: unknown;
        // KEEP-35: the shared request shape (core/rpc/simulate.ts) with an explicit timestamp, parent + 1 s.
        const params = simulateV1Params({ from, to: action.to, data: action.data, gas: this.maxGas }, parent, await this.#parentTime(parent));
        try {
            response = await this.rpc.request<unknown>('eth_simulateV1', params);
        } catch (error) {
            if (unsupported(error) && this.onFallback)
                return this.#viaCall(action, from, parent);
            throw error;
        }
        if (!Array.isArray(response) || response.length !== 1)
            throw Error('partial simulation block response');
        const block = response[0] as {
            number?: string;
            calls?: {
                status?: string;
                logs?: ReceiptLike['logs'];
                error?: unknown;
            }[];
        };
        if (block.number === undefined || BigInt(block.number) !== parent + 1n || block.calls?.length !== 1)
            throw Error('simulation block/call mismatch');
        const call = block.calls[0]!;
        if (call.status !== '0x0' && call.status !== '0x1')
            throw Error('missing simulation status');
        if (call.status === '0x1' && !Array.isArray(call.logs))
            throw Error('missing simulation logs');
        this.fallbackActive = false; // a real eth_simulateV1 answered: no longer degraded.
        // Day-one D1 item 2: keep the reverting call's error so a repeated crank failure can report revert data.
        const revert = call.status === '0x0' && call.error !== undefined ? revertText(call.error) : undefined;
        return { status: call.status, blockNumber: block.number, logs: call.status === '0x1' ? call.logs! : [], ...(revert !== undefined ? { revert } : {}) };
    }
    readonly #times = new Map<bigint, bigint>();
    /** KEEP-35: the pinned parent's timestamp (one header read per parent block, a few kept). */
    async #parentTime(parent: bigint): Promise<bigint> {
        const known = this.#times.get(parent);
        if (known !== undefined) return known;
        const t = headerTimestamp(await this.rpc.request<unknown>('eth_getBlockByNumber', [`0x${parent.toString(16)}`, false]));
        if (this.#times.size >= 8) this.#times.delete(this.#times.keys().next().value!);
        this.#times.set(parent, t);
        return t;
    }
    /**
     * Day-one D1 item 6: degraded fallback (spec §8.4). eth_call at the pinned parent block tells revert vs
     * success but returns no logs, so the receipt carries no proving events and is marked `fallback` for
     * verifyP9 to accept in degraded mode. A revert comes back as status 0x0 (not sent); any non-revert
     * error (endpoint down, bad body) throws so the launch is isolated like a normal RPC failure.
     */
    async #viaCall(action: Action, from: Address, parent: bigint): Promise<ReceiptLike> {
        this.fallbackActive = true; // degraded: eth_call cannot return proving logs (item 6 / no-op guard).
        this.onFallback!(action); // DR-K-13: the critical alert is raised before the degraded call, never after.
        const next = `0x${(parent + 1n).toString(16)}`;
        try {
            await this.rpc.request<unknown>('eth_call', [{ from, to: action.to, data: action.data, value: '0x0', gas: `0x${this.maxGas.toString(16)}` }, `0x${parent.toString(16)}`]);
            return { status: '0x1', blockNumber: next, logs: [], fallback: true };
        } catch (error) {
            if (executionRevert(error))
                return { status: '0x0', blockNumber: next, logs: [], fallback: true, revert: revertText(error) };
            throw error;
        }
    }
}

/**
 * Day-one D1 item 2: a compact, bounded string for a simulation revert (code/message/data), for alert payloads.
 * Keeper follow-up Part B: `error` names the line's custom error when the data decodes (abi.ts `revertName`).
 */
export function revertText(error: unknown): string {
    const e = error as { code?: unknown; message?: unknown; data?: unknown };
    if (e && typeof e === 'object') {
        // Round 8 T8 (T16): a v4 WrappedError keeps its innermost revert as `inner` (before `data`, which may be cut).
        const wrapped = typeof e.data === 'string' && e.data.toLowerCase().startsWith(WRAPPED_ERROR_SELECTOR) ? unwrapRevert(e.data) : undefined;
        const innerData = typeof wrapped === 'string' && wrapped !== e.data ? wrapped : undefined;
        const name = revertName(innerData ?? e.data);
        const body = { ...(name !== undefined ? { error: name } : {}), code: e.code, message: e.message, ...(innerData !== undefined ? { inner: innerData.slice(0, 330) } : {}), data: e.data };
        const text = JSON.stringify(body);
        if (text.length <= 512) return text;
        // Cut the raw data, not the JSON: the result stays parseable (ar5Revert and the alerts read it as JSON).
        const room = 512 - JSON.stringify({ ...body, data: '' }).length - 1;
        return room > 10 && typeof e.data === 'string' ? JSON.stringify({ ...body, data: `${e.data.slice(0, room)}…` }) : text.slice(0, 512);
    }
    return String(error).slice(0, 512);
}

/** Production sender plugin. Re-checks actual execution at the final signed gas. */
export function createP9Verifier(rpc: ReadRpc & { highWater?(): bigint }, onFallback?: FallbackHook): SemanticVerifier {
    return {
        ...p9Verifier,
        async preflight(action, wallet, gas) {
            // C-5: never below the highest block a P9 read was already answered at (a lagging endpoint's head).
            const head = BigInt(await rpc.request<string>('eth_blockNumber', []));
            const high = rpc.highWater?.() ?? 0n;
            const receipt = await new P9Simulator(rpc, gas, onFallback).simulate(action, wallet as Address, head > high ? head : high);
            if (verifyP9(receipt, action.proof, action.kind).verdict !== 'proved')
                throw new GasRefusal('simulated-revert', 'P9 final-gas simulation did not prove completed work');
        },
    };
}
