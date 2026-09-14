import { RpcError } from "../lib/rpc.mjs";

/** Bounded cause inspection. Never export messages, stacks, URLs or RPC data. */
export function failureInfo(error) {
  const seen = new Set();
  for (let depth = 0; error && depth < 8 && !seen.has(error); depth++) {
    seen.add(error);
    if (error instanceof RpcError)
      return {
        failureKind: "rpc",
        rpcCode: Number.isSafeInteger(error.code) ? error.code : null,
        retriesExhausted: error.exhausted === true,
      };
    error = error.cause;
  }
  return { failureKind: "worker" };
}
