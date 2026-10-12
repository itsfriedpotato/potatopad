/**
 * KEEP-35 (Portal 9 audit 2026-10-07): ONE eth_simulateV1 request shape, used by the P9 simulator (production) and by the
 * pool's startup probe and recheck, so "the endpoint serves eth_simulateV1" is measured with the call the keeper makes.
 * Official Geth schema: https://geth.ethereum.org/docs/interacting-with-geth/rpc/ns-eth (one simulated block on the pinned
 * parent; no state overrides, signatures or broadcasts).
 *
 * The simulated block's timestamp is explicit: the parent's timestamp + 1 s, the earliest the next block can carry. Left
 * to the provider, geth defaults to parent + 12 s, which on Arc (~0.5 s blocks) runs time-based logic (bucket refill,
 * TWAP windows, vesting) 12 s in the future: a crank could prove there and skip on chain.
 */
export interface SimulatedCall {
  from: string;
  to: string;
  data: string;
  gas?: bigint;
}
const hex = (n: bigint | number) => `0x${n.toString(16)}`;

export function simulateV1Params(call: SimulatedCall, parent: bigint | number, parentTimestamp: bigint | number): unknown[] {
  return [{
    blockStateCalls: [{
      blockOverrides: { number: hex(BigInt(parent) + 1n), time: hex(BigInt(parentTimestamp) + 1n) },
      calls: [{ from: call.from, to: call.to, data: call.data, value: "0x0", ...(call.gas !== undefined ? { gas: hex(call.gas) } : {}) }],
    }],
    validation: false,
    traceTransfers: false,
  }, hex(parent)];
}

/** The timestamp of a block header (eth_getBlockByNumber result); throws on anything else. */
export function headerTimestamp(header: unknown): bigint {
  const t = (header as { timestamp?: unknown } | null)?.timestamp;
  if (typeof t !== "string" || !/^0x[0-9a-fA-F]{1,16}$/.test(t)) throw new Error("block header without a timestamp");
  return BigInt(t);
}
