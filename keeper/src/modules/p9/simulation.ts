import type { SemanticVerifier } from '../../core/sender/index.ts';
import { GasRefusal } from '../../core/gas/index.ts';
import { p9Verifier, verifyP9 } from './receipts.ts';
import type { Address } from 'viem';
import type { Action } from '../../core/sender/index.ts';
import type { ReceiptLike } from '../../core/verify/index.ts';
import type { ReadRpc } from './read.ts';
import type { ActionSimulator } from './planner.ts';
/** Official Geth eth_simulateV1 schema: https://geth.ethereum.org/docs/interacting-with-geth/rpc/ns-eth
 * Simulates one next block on the pinned parent. No balance/state overrides, signatures or broadcasts.
 * Endpoint support is required; no eth_call fallback because it discards proving logs.
 */
export class P9Simulator implements ActionSimulator {
    readonly rpc: ReadRpc;
    readonly maxGas: bigint;
    constructor(rpc: ReadRpc, maxGas: bigint) { if (maxGas <= 0n)
        throw Error('positive gas ceiling required'); this.rpc = rpc; this.maxGas = maxGas; }
    async simulate(action: Action, from: Address, parent: bigint): Promise<ReceiptLike> {
        if (parent < 0n || (action.value ?? 0n) !== 0n)
            throw Error('invalid P9 simulation');
        const response = await this.rpc.request<unknown>('eth_simulateV1', [{ blockStateCalls: [{ blockOverrides: { number: `0x${(parent + 1n).toString(16)}` }, calls: [{ from, to: action.to, data: action.data, value: '0x0', gas: `0x${this.maxGas.toString(16)}` }] }], validation: false, traceTransfers: false }, `0x${parent.toString(16)}`]);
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
        // Day-one D1 item 2: keep the reverting call's error so a repeated crank failure can report revert data.
        const revert = call.status === '0x0' && call.error !== undefined ? revertText(call.error) : undefined;
        return { status: call.status, blockNumber: block.number, logs: call.status === '0x1' ? call.logs! : [], ...(revert !== undefined ? { revert } : {}) };
    }
}

/** Day-one D1 item 2: a compact, bounded string for a simulation revert (code/message/data), for alert payloads. */
function revertText(error: unknown): string {
    const e = error as { code?: unknown; message?: unknown; data?: unknown };
    if (e && typeof e === 'object')
        return JSON.stringify({ code: e.code, message: e.message, data: e.data }).slice(0, 512);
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
