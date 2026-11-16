/**
 * The exact Safe transaction signers will sign, read strictly from a file, and the Safe's own hash of it. No I/O beyond the text
 * it's given, so every refusal can be unit tested. Two forms are accepted: a flat { to, value, data, operation, nonce } and the Safe
 * transaction-builder export. Anything that could make the file mean two things is refused: what's checked must be what's signed.
 *
 * On Arc, native value IS USDC (the gas token), so `value` and the Safe's gas refund fields can each move the sale's money.
 */
import { encodePacked, getAddress, isAddress, isHex, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { withRetry } from "./lib.js";
import { repeatedJsonKey } from "./safe-modules.js";

export class TxFileRefused extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(`${code}: ${message}`);
  }
}

const ZERO = "0x0000000000000000000000000000000000000000" as Address;

export interface SafeTx {
  to: Address;
  value: bigint;
  data: Hex;
  operation: number;
  /** Null when the file doesn't carry one. Then the Safe's current nonce is what the hash is printed for. */
  nonce: bigint | null;
  safeTxGas: bigint;
  baseGas: bigint;
  gasPrice: bigint;
  gasToken: Address;
  refundReceiver: Address;
  form: "flat" | "tx-builder";
}

const bad = (why: string): never => {
  throw new TxFileRefused("TX_FILE", why);
};

function whole(name: string, v: unknown): bigint {
  if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) return BigInt(v);
  if (typeof v === "string" && /^(\d+|0x[0-9a-fA-F]+)$/.test(v)) return BigInt(v);
  return bad(`${name} must be a whole number, as a string or a safe integer: got ${JSON.stringify(v)}`);
}
function address(name: string, v: unknown): Address {
  if (typeof v !== "string" || !isAddress(v, { strict: true })) return bad(`${name} must be an address, with a valid checksum if it's mixed case: got ${JSON.stringify(v)}`);
  return getAddress(v);
}
function hexData(name: string, v: unknown): Hex {
  if (typeof v !== "string" || !isHex(v, { strict: true }) || v.length % 2 !== 0) return bad(`${name} must be whole bytes of hex: got ${JSON.stringify(v)?.slice(0, 40)}`);
  return v.toLowerCase() as Hex;
}
function onlyKeys(what: string, o: object, allowed: readonly string[]): void {
  const stray = Object.keys(o).filter((k) => !allowed.includes(k));
  if (stray.length > 0) bad(`${what} has field${stray.length > 1 ? "s" : ""} this tool doesn't know: ${stray.join(", ")}. What's checked must be all of what's signed`);
}
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const FLAT_KEYS = ["to", "value", "data", "operation", "nonce", "safeTxGas", "baseGas", "gasPrice", "gasToken", "refundReceiver"] as const;
const BUILDER_KEYS = ["version", "chainId", "createdAt", "meta", "transactions"] as const;
const BUILDER_TX_KEYS = ["to", "value", "data", "operation", "contractMethod", "contractInputsValues"] as const;

/** Reads the file as the one Safe transaction it must be. `ctx` is what the file must agree with. */
export function parseSafeTxFile(text: string, ctx: { chainId: number; safe: Address }): SafeTx {
  // Tools audit round 3, L-1: JSON.parse keeps a repeated key's last value, while a person reads the first.
  const repeated = repeatedJsonKey(text);
  if (repeated !== null) bad(`it states ${JSON.stringify(repeated)} more than once in one object`);
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    return bad("it isn't JSON");
  }
  if (!isObject(o)) return bad("it isn't a JSON object");
  if ("transactions" in o) return parseBuilder(o, ctx);
  onlyKeys("the transaction", o, FLAT_KEYS);
  if (o.operation === undefined) bad("a flat transaction must state its operation: 0 for CALL, 1 for DELEGATECALL");
  return {
    to: address("to", o.to),
    value: whole("value", o.value ?? bad("a flat transaction must state its value")),
    data: hexData("data", o.data),
    operation: Number(whole("operation", o.operation)),
    nonce: o.nonce === undefined || o.nonce === null ? null : whole("nonce", o.nonce),
    safeTxGas: whole("safeTxGas", o.safeTxGas ?? 0),
    baseGas: whole("baseGas", o.baseGas ?? 0),
    gasPrice: whole("gasPrice", o.gasPrice ?? 0),
    gasToken: o.gasToken === undefined || o.gasToken === null ? ZERO : address("gasToken", o.gasToken),
    refundReceiver: o.refundReceiver === undefined || o.refundReceiver === null ? ZERO : address("refundReceiver", o.refundReceiver),
    form: "flat",
  };
}

function parseBuilder(o: Record<string, unknown>, ctx: { chainId: number; safe: Address }): SafeTx {
  onlyKeys("the transaction-builder file", o, BUILDER_KEYS);
  if (String(o.chainId) !== String(ctx.chainId)) bad(`the file is for chain ${JSON.stringify(o.chainId)}, and this is chain ${ctx.chainId}`);
  const created = isObject(o.meta) ? o.meta.createdFromSafeAddress : undefined;
  if (created !== undefined && created !== null && created !== "" && address("meta.createdFromSafeAddress", created) !== ctx.safe) bad(`the file was built for Safe ${String(created)}, not ${ctx.safe}`);
  if (!Array.isArray(o.transactions)) return bad("transactions must be an array");
  // More than one becomes a MultiSend of the Safe app's choosing, which isn't the transaction this tool would be checking.
  if (o.transactions.length !== 1) return bad(`the file has ${o.transactions.length} transactions, and this must be exactly one. Several would be batched into a MultiSend, a different transaction from the one checked`);
  const t: unknown = o.transactions[0];
  if (!isObject(t)) return bad("the transaction isn't an object");
  onlyKeys("the transaction", t, BUILDER_TX_KEYS);
  // The builder app re-encodes from these when they're set, so the app could sign something other than `data`.
  if ((t.contractMethod !== undefined && t.contractMethod !== null) || (t.contractInputsValues !== undefined && t.contractInputsValues !== null)) bad("contractMethod or contractInputsValues is set. The builder app encodes from those, so what's signed need not be `data`. Export the raw data, with both of them null");
  return {
    to: address("to", t.to),
    value: whole("value", t.value ?? bad("the transaction must state its value")),
    data: hexData("data", t.data),
    operation: t.operation === undefined || t.operation === null ? 0 : Number(whole("operation", t.operation)),
    nonce: null,
    safeTxGas: 0n,
    baseGas: 0n,
    gasPrice: 0n,
    gasToken: ZERO,
    refundReceiver: ZERO,
    form: "tx-builder",
  };
}

/** A refund pays the executor out of the Safe, in native USDC on Arc, or in any token named. The Safe's own gas fields stay off for this. */
export function refundProblem(t: Pick<SafeTx, "baseGas" | "gasPrice" | "gasToken" | "refundReceiver">): string | null {
  if (t.baseGas !== 0n || t.gasPrice !== 0n || t.gasToken !== ZERO || t.refundReceiver !== ZERO) return `baseGas ${t.baseGas}, gasPrice ${t.gasPrice}, gasToken ${t.gasToken}, refundReceiver ${t.refundReceiver}. A Safe refund pays the executor out of the Safe, in native USDC on Arc or in the named token, so all four must be zero`;
  return null;
}

export const SAFE_ABI = parseAbi([
  "function getThreshold() view returns (uint256)",
  "function getOwners() view returns (address[])",
  "function nonce() view returns (uint256)",
  "function VERSION() view returns (string)",
  "function domainSeparator() view returns (bytes32)",
  "function getTransactionHash(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, uint256 nonce) view returns (bytes32)",
  "function approveHash(bytes32 hashToApprove)",
  "function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures) payable returns (bool)",
]);

export type SafeCall = Pick<SafeTx, "to" | "value" | "data" | "operation" | "safeTxGas" | "baseGas" | "gasPrice" | "gasToken" | "refundReceiver">;

export const plainCall = (to: Address, data: Hex, operation: number): SafeCall => ({ to, value: 0n, data, operation, safeTxGas: 0n, baseGas: 0n, gasPrice: 0n, gasToken: ZERO, refundReceiver: ZERO });

/** The hash the owners sign, from the Safe itself at the read block. Signers compare it to what their wallet shows. */
export function readSafeTxHash(client: PublicClient, safe: Address, c: SafeCall, nonce: bigint, blockNumber?: bigint): Promise<Hex> {
  return withRetry(() => client.readContract({ address: safe, abi: SAFE_ABI, functionName: "getTransactionHash", args: [c.to, c.value, c.data, c.operation, c.safeTxGas, c.baseGas, c.gasPrice, c.gasToken, c.refundReceiver, nonce], blockNumber }));
}

// ---- MultiSend

/** One MultiSend leg's bytes: operation(1) to(20) value(32) length(32) data. */
export function encodeMultiSend(legs: ReadonlyArray<{ to: Address; data: Hex }>): Hex {
  const parts = legs.map((l) => encodePacked(["uint8", "address", "uint256", "uint256", "bytes"], [0, l.to, 0n, BigInt((l.data.length - 2) / 2), l.data]));
  return `0x${parts.map((p) => p.slice(2)).join("")}` as Hex;
}

/**
 * The transaction-builder export for a batch, with the raw data of each leg. The app chooses its own MultiSend address, for the Safe's
 * version. That's the address printed beside this only when the Safe's version maps to it.
 */
export function txBuilderJson(a: { chainId: number; safe: Address; name: string; description: string; legs: ReadonlyArray<{ to: Address; data: Hex }>; createdAt: number }): string {
  return `${JSON.stringify({ version: "1.0", chainId: String(a.chainId), createdAt: a.createdAt, meta: { name: a.name, description: a.description, createdFromSafeAddress: a.safe }, transactions: a.legs.map((l) => ({ to: l.to, value: "0", data: l.data, contractMethod: null, contractInputsValues: null })) }, null, 2)}\n`;
}

/**
 * Safe's canonical MultiSends on Arc, each read on-chain at block 29,355,197 (2026-11-03), 8 of 8 with code: the runtime's keccak.
 * A delegatecall runs this code as the Safe, so an address alone isn't enough, and the code is compared at the read block too.
 * The addresses are the ones `own-launch` accepts. CallOnly refuses a delegatecall leg, so it's what this tool uses.
 */
export const MULTI_SEND_CODE: Readonly<Record<string, { name: string; codeHash: Hex; callOnly: boolean }>> = {
  "0xA238CBeb142c10Ef7Ad8442C6D1f9E89e07e7761": { name: "MultiSend 1.3.0", codeHash: "0x0208282bd262360d0320862c5ac70f375f5ed3b9d89a83a615b4d398415bdc83", callOnly: false },
  "0x40A2aCCbd92BCA938b02010E17A5b8929b49130D": { name: "MultiSendCallOnly 1.3.0", codeHash: "0xa9865ac2d9c7a1591619b188c4d88167b50df6cc0c5327fcbd1c8c75f7c066ad", callOnly: true },
  "0x998739BFdAAdde7C933B942a68053933098f9EDa": { name: "MultiSend 1.3.0 eip155", codeHash: "0x81db0e4afdf5178583537b58c5ad403bd47a4ac7f9bde2442ef3e341d433126a", callOnly: false },
  "0xA1dabEF33b3B82c7814B6D82A79e50F4AC44102B": { name: "MultiSendCallOnly 1.3.0 eip155", codeHash: "0xa9865ac2d9c7a1591619b188c4d88167b50df6cc0c5327fcbd1c8c75f7c066ad", callOnly: true },
  "0x38869bf66a61cF6bDB996A6aE40D5853Fd43B526": { name: "MultiSend 1.4.1", codeHash: "0x0e4f7fc66550a322d1e7688e181b75e217e662a4f3f4d6a29b22bc61217c4b77", callOnly: false },
  "0x9641d764fc13c8B624c04430C7356C1C7C8102e2": { name: "MultiSendCallOnly 1.4.1", codeHash: "0xecd5bd14a08c5d2122379900b2f272bdf107a7e92423c10dd5fe3254386c9939", callOnly: true },
  "0x218543288004CD07832472D464648173c77D7eB7": { name: "MultiSend 1.5.0", codeHash: "0xca1147a12963172a93910c5cb2bfa5ad0e941c7f03fc7eb017dd06a8ea4e5604", callOnly: false },
  "0xA83c336B20401Af773B6219BA5027174338D1836": { name: "MultiSendCallOnly 1.5.0", codeHash: "0xcdbdcec38d2f1c7d961b0029ff8416b7e86e9974d6f0e9c9580c7d17fcfb6663", callOnly: true },
};

/** The CallOnly the Safe app would pick for this Safe's version. Null for a version without one here. */
export function callOnlyForVersion(version: string): Address | null {
  if (version.startsWith("1.3.0")) return getAddress("0x40A2aCCbd92BCA938b02010E17A5b8929b49130D");
  if (version.startsWith("1.4.1")) return getAddress("0x9641d764fc13c8B624c04430C7356C1C7C8102e2");
  if (version.startsWith("1.5.0")) return getAddress("0xA83c336B20401Af773B6219BA5027174338D1836");
  return null;
}
