/**
 * R-RPC-3 error classes.
 *
 * Two kinds of outcome, and only two:
 *
 *  AN ANSWER   The EVM ran and refused: JSON-RPC error code 3, or an error that
 *              carries revert bytes in `data`. Thrown as ExecutionRevert, never
 *              retried on another endpoint, because every honest node gives the
 *              same answer. This is the ONLY outcome that means "the call failed".
 *
 *  A FAILURE   Everything else: HTTP 5xx and 530, HTTP 429, JSON-RPC -32005, a
 *              timeout, a network error, an HTML or unparseable body, an empty or
 *              short batch, any other JSON-RPC error. Thrown as EndpointFailure.
 *              It means "try the next endpoint", never "the call failed".
 *
 * NO MESSAGE TEXT IS READ to classify (lifted from the legacy keeper's
 * lib/rpc.mjs, where reading text once turned a rate limit into "this contract
 * has no tokenCount()" and a walk reported zero pads on a deployer with three).
 * Only HTTP status and JSON-RPC codes drive control flow. Text is carried for a
 * human.
 */

export type FailureClass =
  | "http-5xx" // includes Cloudflare 530
  | "http-429"
  | "http-4xx" // 400, 413, ...: for eth_getLogs, a range-suspect refusal (drpc free plan)
  | "rate-limit" // JSON-RPC -32005 (also thirdweb's getLogs range refusal: same code)
  | "timeout"
  | "network"
  | "bad-body" // not JSON, HTML error page, missing result, id mismatch
  | "empty-batch" // batch answered [] or with fewer items than asked
  | "rpc-error" // any other JSON-RPC error that is not an execution answer
  | "chain-mismatch"; // eth_chainId is not the configured chain

/** Back off this endpoint 1–2 s (R-RPC-3). */
export const RATE_LIMIT_CLASSES: ReadonlySet<FailureClass> = new Set(["http-429", "rate-limit"]);

/**
 * For eth_getLogs over more than one block, these may mean "range too large".
 * Measured: thirdweb -32005 above 1,000 blocks (HTTP 200); drpc free HTTP 400
 * "ranges over 10000"; rpc.mainnet.arc.io -32614 above 10,000 (legacy lib/rpc.mjs).
 * -32005 is also the rate-limit code, and the text that would separate them is
 * not read, so the window is halved either way. A one-block window that is still
 * refused is not a range problem and fails over like any other failure.
 */
export const RANGE_SUSPECT_CODES: ReadonlySet<number> = new Set([-32005, -32614, -32602, -32600]);

export class EndpointFailure extends Error {
  readonly cls: FailureClass;
  readonly endpoint: string;
  readonly httpStatus: number | undefined;
  readonly rpcCode: number | undefined;
  /** The JSON-RPC error text (≤ 160 chars). Read ONLY by the send classifier (pool.ts sendReply). */
  readonly rpcMessage: string | undefined;
  /** KEEP-34: the call was pinned to a block above this endpoint's last known head (it may simply lag). */
  readonly behind: boolean;
  constructor(cls: FailureClass, endpoint: string, detail: string, extra: { httpStatus?: number; rpcCode?: number; rpcMessage?: string; behind?: boolean } = {}) {
    super(`${cls} from ${endpoint}: ${detail}`);
    this.name = "EndpointFailure";
    this.cls = cls;
    this.endpoint = endpoint;
    this.httpStatus = extra.httpStatus;
    this.rpcCode = extra.rpcCode;
    this.rpcMessage = extra.rpcMessage;
    this.behind = extra.behind === true;
  }
  get rangeSuspect(): boolean {
    return this.cls === "http-4xx" || (this.rpcCode !== undefined && RANGE_SUSPECT_CODES.has(this.rpcCode));
  }
}

export class ExecutionRevert extends Error {
  readonly code: number;
  readonly data: string | undefined;
  readonly endpoint: string;
  constructor(endpoint: string, code: number, message: string, data: string | undefined) {
    super(`execution reverted (${code}) at ${endpoint}: ${message}`);
    this.name = "ExecutionRevert";
    this.code = code;
    this.data = data;
    this.endpoint = endpoint;
  }
}

export class AllEndpointsFailed extends Error {
  readonly attempts: { endpoint: string; cls: FailureClass; message: string }[];
  constructor(method: string, attempts: { endpoint: string; cls: FailureClass; message: string }[], why: string) {
    super(`${method}: ${why} after ${attempts.length} attempt(s): ${attempts.map((a) => `${a.endpoint}:${a.cls}`).join(", ")}`);
    this.name = "AllEndpointsFailed";
    this.attempts = attempts;
  }
}

/**
 * AUDIT D-3 (step 3b): an answer every honest endpoint gives identically for the same call. It is the
 * CALL's fault, not the endpoint's: it never counts against health, never sets a backoff, and never
 * starts another failover round. Classified by code and method only (no text is read):
 *  - "unsupported": -32601 method not found. Remembered per endpoint and method until the next probe.
 *  - "invalid": -32602 / -32600 on a call that is not eth_getLogs (there they mean "range too large").
 *  - "revert": a data-less -32000 from an execution method (geth answers a revert with no reason this way).
 *    KEEP-34: NOT when the call was pinned above that endpoint's known head (`behind`): a lagging node's "header not
 *    found" is the same data-less -32000, and it is the endpoint's state, so it fails over like any failure.
 */
export type DeterministicKind = "unsupported" | "invalid" | "revert";
export const EXECUTION_METHODS: ReadonlySet<string> = new Set(["eth_call", "eth_estimateGas", "eth_createAccessList", "eth_simulateV1"]);

export function deterministicKind(method: string, f: EndpointFailure): DeterministicKind | undefined {
  if (f.cls !== "rpc-error" || f.rpcCode === undefined || method === "eth_getLogs" || method === "batch") return undefined;
  if (f.rpcCode === -32601) return "unsupported";
  if (f.rpcCode === -32602 || f.rpcCode === -32600) return "invalid";
  if (f.rpcCode === -32000 && EXECUTION_METHODS.has(method)) return f.behind ? undefined : "revert";
  return undefined;
}

/**
 * Every endpoint that answered gave the same deterministic error. Extends AllEndpointsFailed so every
 * caller that already fails closed on unavailability keeps doing so; the class and `kind` let the crank
 * raise a specific alert (an unsupported eth_simulateV1 stops P9 sends with a critical alert).
 */
export class DeterministicRpcError extends AllEndpointsFailed {
  readonly kind: DeterministicKind;
  readonly method: string;
  readonly code: number;
  constructor(method: string, kind: DeterministicKind, code: number, attempts: { endpoint: string; cls: FailureClass; message: string }[]) {
    super(method, attempts, `every endpoint answered ${code} (${kind})`);
    this.name = kind === "unsupported" ? "MethodUnsupported" : "DeterministicRpcError";
    this.kind = kind;
    this.method = method;
    this.code = code;
  }
}

export class MethodNotAllowed extends Error {
  constructor(method: string) {
    super(`${method} is not on the RPC allowlist`);
    this.name = "MethodNotAllowed";
  }
}

export interface JsonRpcError {
  code: number;
  message?: string;
  data?: unknown;
}

/** Did the EVM run and refuse? Structural only: code 3, or hex revert data. */
export function isExecutionAnswer(e: JsonRpcError | undefined): boolean {
  if (!e) return false;
  if (e.code === 3) return true;
  return typeof e.data === "string" && /^0x([0-9a-fA-F]{2})*$/.test(e.data) && e.data.length >= 2;
}

/** KEEP-34: the block an execution call is pinned to (its second parameter, a hex quantity), else undefined. */
export function pinnedBlock(method: string, params: readonly unknown[]): number | undefined {
  if (!EXECUTION_METHODS.has(method)) return undefined;
  const b = params[1];
  return typeof b === "string" && /^0x[0-9a-fA-F]{1,15}$/.test(b) ? Number.parseInt(b, 16) : undefined;
}
