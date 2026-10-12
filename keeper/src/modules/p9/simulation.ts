import type { SemanticVerifier } from '../../core/sender/index.ts';
import { GasRefusal } from '../../core/gas/index.ts';
import { p9Verifier, verifyP9 } from './receipts.ts';
import { revertName } from './abi.ts';
import type { Address } from 'viem';
import type { Action } from '../../core/sender/index.ts';
import type { ReceiptLike } from '../../core/verify/index.ts';
import type { ReadRpc } from './read.ts';
import type { ActionSimulator } from './planner.ts';
import { DeterministicRpcError, ExecutionRevert } from '../../core/rpc/errors.ts';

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
    constructor(rpc: ReadRpc, maxGas: bigint) { if (maxGas <= 0n)
        throw Error('positive gas ceiling required'); this.rpc = rpc; this.maxGas = maxGas; }
    async simulate(action: Action, from: Address, parent: bigint): Promise<ReceiptLike> {
        if (parent < 0n || (action.value ?? 0n) !== 0n)
            throw Error('invalid P9 simulation');
        let response: unknown;
        try {
            response = await this.rpc.request<unknown>('eth_simulateV1', [{ blockStateCalls: [{ blockOverrides: { number: `0x${(parent + 1n).toString(16)}` }, calls: [{ from, to: action.to, data: action.data, value: '0x0', gas: `0x${this.maxGas.toString(16)}` }] }], validation: false, traceTransfers: false }, `0x${parent.toString(16)}`]);
        } catch (error) {
            if (unsupported(error))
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
    /**
     * Day-one D1 item 6: degraded fallback (spec §8.4). eth_call at the pinned parent block tells revert vs
     * success but returns no logs, so the receipt carries no proving events and is marked `fallback` for
     * verifyP9 to accept in degraded mode. A revert comes back as status 0x0 (not sent); any non-revert
     * error (endpoint down, bad body) throws so the launch is isolated like a normal RPC failure.
     */
    async #viaCall(action: Action, from: Address, parent: bigint): Promise<ReceiptLike> {
        this.fallbackActive = true; // degraded: eth_call cannot return proving logs (item 6 / no-op guard).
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
        const name = revertName(e.data);
        return JSON.stringify({ ...(name !== undefined ? { error: name } : {}), code: e.code, message: e.message, data: e.data }).slice(0, 512);
    }
    return String(error).slice(0, 512);
}

/** Production sender plugin. Re-checks actual execution at the final signed gas. */
export function createP9Verifier(rpc: ReadRpc & { highWater?(): bigint }): SemanticVerifier {
    return {
        ...p9Verifier,
        async preflight(action, wallet, gas) {
            // C-5: never below the highest block a P9 read was already answered at (a lagging endpoint's head).
            const head = BigInt(await rpc.request<string>('eth_blockNumber', []));
            const high = rpc.highWater?.() ?? 0n;
            const receipt = await new P9Simulator(rpc, gas).simulate(action, wallet as Address, head > high ? head : high);
            if (verifyP9(receipt, action.proof, action.kind).verdict !== 'proved')
                throw new GasRefusal('simulated-revert', 'P9 final-gas simulation did not prove completed work');
        },
    };
}
