import { decodeFunctionResult, encodeFunctionData, parseAbi } from "viem";
import type { Address, Hex } from "viem";
import { AllEndpointsFailed } from "./errors.ts";
import { ARC_MAX_TX_GAS } from "../gas/cap.ts";
export interface ReadRpc {
    request(method: string, params: unknown[]): Promise<unknown>;
}
export interface ReadCall {
    target: Address;
    data: Hex;
}
export interface ReadResult {
    success: boolean;
    data: Hex;
}
export const MULTICALL3: Address = "0xca11bde05977b3631167028862be2a173976ca11";
/** Run B13 item 4: a read batch's eth_call gas is Arc's per-transaction cap (was 30,000,000, above it). */
export const MULTICALL_READ_GAS = `0x${ARC_MAX_TX_GAS.toString(16)}` as const;
export const AGGREGATE3 = parseAbi(["function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[] returnData)"]);
/** Every request is eth_call, pinned, with an explicit caller. No transaction is sent.
 * Cheap reads cap at 400; collect simulations cap at 40. Failed subcalls remain
 * failures; short/malformed transport responses are retried then thrown. */
export class MulticallReader {
    readonly rpc: ReadRpc;
    readonly from: Address;
    readonly address: Address;
    constructor(rpc: ReadRpc, from: Address, address = MULTICALL3) { this.rpc = rpc; this.from = from; this.address = address; }
    async read(calls: ReadCall[], block: number, heavy = false): Promise<ReadResult[]> {
        if (!Number.isSafeInteger(block) || block < 0)
            throw new Error("a pinned block is required");
        const out: ReadResult[] = [];
        const cap = heavy ? 40 : 400;
        for (let i = 0; i < calls.length; i += cap) {
            const chunk = calls.slice(i, i + cap);
            let last: unknown;
            for (let attempt = 0; attempt < 3; attempt++) {
                try {
                    const data = encodeFunctionData({ abi: AGGREGATE3, functionName: "aggregate3", args: [chunk.map(c => ({ target: c.target, allowFailure: true, callData: c.data }))] });
                    const raw = await this.rpc.request("eth_call", [{ to: this.address, from: this.from, data, gas: MULTICALL_READ_GAS }, "0x" + block.toString(16)]);
                    if (typeof raw !== "string")
                        throw new Error("aggregate3 response missing");
                    const rows = decodeFunctionResult({ abi: AGGREGATE3, functionName: "aggregate3", data: raw as Hex });
                    if (rows.length !== chunk.length)
                        throw new Error(`partial aggregate3: ${rows.length}/${chunk.length}`);
                    out.push(...rows.map(r => ({ success: r.success, data: r.returnData })));
                    last = undefined;
                    break;
                }
                catch (e) {
                    // KEEP-36: the request's own failover already spent the RPC deadline; retrying would multiply
                    // it. Only a quick malformed or partial answer is retried.
                    if (e instanceof AllEndpointsFailed)
                        throw e;
                    last = e;
                }
            }
            if (last !== undefined)
                throw last;
        }
        return out;
    }
}
