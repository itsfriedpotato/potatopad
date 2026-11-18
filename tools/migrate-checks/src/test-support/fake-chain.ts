/**
 * A fake chain for unit tests (M1.10, R9-32 and R9-33): an EIP-1193 `request` behind viem's own `custom` transport, so the code under
 * test goes through viem's real encoding, decoding and formatting, exactly as it does against an RPC. Nothing here touches a network.
 *
 * A contract is an ABI plus a `read(functionName, args, block)` that returns the decoded value; the fake ABI-encodes it with that ABI
 * (use the real artifact's ABI where there is one, so a tool that reads a getter with the wrong type fails here too). Raw storage for
 * `extsload` is a map of slot to word. Transactions are mined once, at `blockNumber`.
 *
 * No node: imports, so the page's tests (migrate-web) can import it through @tools as well.
 */
import { createPublicClient, custom, decodeFunctionData, encodeFunctionResult, getAddress, numberToHex, parseAbi, toFunctionSelector, type Abi, type Address, type Hex, type PublicClient } from "viem";

export type BlockRef = bigint | "latest";

export interface FakeContract {
  abi: Abi;
  code?: Hex;
  /** The decoded return value of functionName at `block` ("latest" when the caller gave no block). Throw to make the call fail. */
  read?: (functionName: string, args: readonly unknown[], block: BlockRef) => unknown;
  /** Raw storage, for PoolManager.extsload(bytes32). Missing slots read as 0. */
  storage?: Map<bigint, bigint>;
}

export interface FakeTx {
  hash: Hex;
  from: Address;
  /** null: a contract creation. */
  to: Address | null;
  input: Hex;
  status: "success" | "reverted";
  blockNumber: bigint;
  contractAddress: Address | null;
}

export interface FakeChainSpec {
  chainId: number;
  head: bigint;
  /** Timestamp of every block, by number; default 1,000 + number. */
  timestamp?: (block: bigint) => bigint;
  contracts: Record<string, FakeContract>;
  txs?: FakeTx[];
  /** Fail every request with this method (an endpoint that is down). */
  failMethod?: string;
}

export interface FakeChain {
  client: PublicClient;
  /** Every request the code under test made, in order. */
  calls: Array<{ method: string; params: readonly unknown[] }>;
}

const EXTSLOAD = parseAbi(["function extsload(bytes32 slot) view returns (bytes32)"]);
const EXTSLOAD_SELECTOR = toFunctionSelector("function extsload(bytes32)");
const hex = (n: bigint) => numberToHex(n);
const word = (n: bigint) => `0x${n.toString(16).padStart(64, "0")}` as Hex;

export function fakeChain(spec: FakeChainSpec): FakeChain {
  const calls: FakeChain["calls"] = [];
  const contracts = new Map(Object.entries(spec.contracts).map(([a, c]) => [getAddress(a), c]));
  const txs = new Map((spec.txs ?? []).map((t) => [t.hash.toLowerCase(), t]));
  const ts = spec.timestamp ?? ((b: bigint) => 1_000n + b);
  const blockRef = (tag: unknown): BlockRef => (tag === undefined || tag === "latest" || tag === "pending" || tag === "safe" || tag === "finalized" ? "latest" : BigInt(tag as string));
  const blockNumberOf = (ref: BlockRef) => (ref === "latest" ? spec.head : ref);
  const block = (n: bigint) => ({ number: hex(n), hash: word(n + 1n), parentHash: word(n), timestamp: hex(ts(n)), nonce: "0x0000000000000000", difficulty: "0x0", gasLimit: hex(30_000_000n), gasUsed: "0x0", miner: `0x${"0".repeat(40)}`, extraData: "0x", baseFeePerGas: "0x1", logsBloom: `0x${"0".repeat(512)}`, transactions: [], uncles: [], size: "0x1", stateRoot: word(0n), receiptsRoot: word(0n), transactionsRoot: word(0n), sha3Uncles: word(0n), mixHash: word(0n), totalDifficulty: "0x0" });

  const request = async ({ method, params = [] }: { method: string; params?: readonly unknown[] }): Promise<unknown> => {
    calls.push({ method, params });
    if (spec.failMethod === method) throw new Error(`fake chain: ${method} is down`);
    switch (method) {
      case "eth_chainId":
        return hex(BigInt(spec.chainId));
      case "eth_blockNumber":
        return hex(spec.head);
      case "eth_getBlockByNumber": {
        const n = blockNumberOf(blockRef(params[0]));
        if (n > spec.head) return null;
        return block(n);
      }
      case "eth_getCode": {
        const ref = blockRef(params[1]);
        if (blockNumberOf(ref) > spec.head) throw new Error("fake chain: block is past the head");
        return contracts.get(getAddress(params[0] as string))?.code ?? "0x";
      }
      case "eth_call": {
        const { to, data } = params[0] as { to: Address; data: Hex };
        const ref = blockRef(params[1]);
        const c = contracts.get(getAddress(to));
        if (!c) return "0x"; // no code: viem reports "returned no data"
        if (c.storage && data.startsWith(EXTSLOAD_SELECTOR)) {
          const { args } = decodeFunctionData({ abi: EXTSLOAD, data });
          return word(c.storage.get(BigInt(args[0])) ?? 0n);
        }
        const { functionName, args } = decodeFunctionData({ abi: c.abi, data });
        const value = c.read?.(functionName, args ?? [], ref);
        if (value === undefined) throw new Error(`fake chain: ${to} has no answer for ${functionName}`);
        return encodeFunctionResult({ abi: c.abi, functionName, result: value } as never);
      }
      case "eth_getTransactionByHash": {
        const t = txs.get(String(params[0]).toLowerCase());
        if (!t) return null;
        return { hash: t.hash, from: t.from, to: t.to, input: t.input, blockNumber: hex(t.blockNumber), blockHash: word(t.blockNumber + 1n), transactionIndex: "0x0", nonce: "0x0", gas: hex(10_000_000n), gasPrice: "0x1", value: "0x0", type: "0x0", v: "0x1b", r: word(1n), s: word(1n), chainId: hex(BigInt(spec.chainId)) };
      }
      case "eth_getTransactionReceipt": {
        const t = txs.get(String(params[0]).toLowerCase());
        if (!t) return null;
        return { transactionHash: t.hash, from: t.from, to: t.to, contractAddress: t.contractAddress, status: t.status === "success" ? "0x1" : "0x0", blockNumber: hex(t.blockNumber), blockHash: word(t.blockNumber + 1n), transactionIndex: "0x0", cumulativeGasUsed: hex(1_000_000n), gasUsed: hex(1_000_000n), effectiveGasPrice: "0x1", logs: [], logsBloom: `0x${"0".repeat(512)}`, type: "0x0" };
      }
      default:
        throw new Error(`fake chain: ${method} is not modelled`);
    }
  };
  const client = createPublicClient({ transport: custom({ request } as never, { retryCount: 0 }) }) as PublicClient;
  return { client, calls };
}

/** The real runtime with each immutable written the way a deployment does: every reference of one immutable holds the same bytes. */
export function withImmutables(runtime: Hex, groups: ReadonlyArray<ReadonlyArray<{ start: number; length: number }>>): Hex {
  const bytes = runtime.slice(2).match(/../g)!;
  groups.forEach((group, g) => {
    for (const r of group) for (let i = 0; i < r.length; i++) bytes[r.start + i] = (0x11 * ((g % 15) + 1)).toString(16).padStart(2, "0");
  });
  return `0x${bytes.join("")}`;
}
