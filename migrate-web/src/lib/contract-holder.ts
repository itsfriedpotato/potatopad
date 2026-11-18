/**
 * R9-16: holders the page can't send for. ArgusMigration binds every deposit to msg.sender, and the page's wallet is the injected
 * connector only, so a Safe, an ERC-4337 account or any other contract holder can't use its buttons. For them the page shows, read-only,
 * the leaf, the proof and the exact two calls (to, value 0, data) to submit through the contract's own wallet. It builds no transaction
 * and signs nothing. Pure, so it is unit-tested.
 */
import { encodeFunctionData, getAddress, type Address, type Hex } from "viem";
import { standardLeaf } from "@tools/open-check-lib.js";
import { ERC20_ABI, MIGRATION_ABI } from "./abi";

/** The warning, also used in the docs (PRD §5 step 4, R9-16). */
export const CONTRACT_HOLDER_WARNING =
  "If your KAIRO is held by a contract (a Safe, an ERC-4337 smart account, an escrow or any other contract), move it to a key-held address, an ordinary wallet whose key you hold, before the snapshot. This page can only send from a key-held wallet. A contract that holds KAIRO at the snapshot can still deposit, but only by submitting the two calls this page shows through its own wallet, during the deposit window.";

/** EIP-7702: a delegated EOA's code is 0xef0100 followed by the 20-byte delegate. It still has a key, so it isn't a contract holder. */
const EIP7702_PREFIX = "0xef0100";

export type HolderKind = "key-held" | "eip-7702" | "contract";

/** What an address's runtime code says about who can send for it. */
export function holderKind(code: Hex | undefined | null): HolderKind {
  if (!code || code === "0x") return "key-held";
  const c = code.toLowerCase();
  if (c.startsWith(EIP7702_PREFIX) && c.length === 2 + 23 * 2) return "eip-7702";
  return "contract";
}

/** True for any address with code that isn't an EIP-7702 delegated EOA. */
export const isContractHolder = (code: Hex | undefined | null) => holderKind(code) === "contract";

export interface PlainCall {
  to: Address;
  value: 0n;
  data: Hex;
}

export interface ContractHolderCalls {
  holder: Address;
  snapshotBalance: bigint;
  amount: bigint;
  leaf: Hex;
  proof: Hex[];
  /** 1. The old token: approve(migration, amount), exactly the amount, never more. */
  approve: PlainCall;
  /** 2. The migration: deposit(amount, snapshotBalance, proof). Sent by the holder itself: msg.sender is the leaf's address. */
  deposit: PlainCall;
}

/** The two calls for `holder` to deposit `amount` of its snapshot balance. Refuses an amount the contract would refuse. */
export function contractHolderCalls(a: { migration: Address; oldToken: Address; holder: Address; snapshotBalance: bigint; proof: readonly Hex[]; amount: bigint; alreadyDeposited?: bigint }): ContractHolderCalls {
  const room = a.snapshotBalance - (a.alreadyDeposited ?? 0n);
  if (a.amount <= 0n) throw new Error("the amount must be positive");
  if (a.amount > room) throw new Error(`the amount is more than this address can still deposit (${room} raw)`);
  const holder = getAddress(a.holder);
  const migration = getAddress(a.migration);
  return {
    holder,
    snapshotBalance: a.snapshotBalance,
    amount: a.amount,
    leaf: standardLeaf(holder, a.snapshotBalance),
    proof: [...a.proof],
    approve: { to: getAddress(a.oldToken), value: 0n, data: encodeFunctionData({ abi: ERC20_ABI, functionName: "approve", args: [migration, a.amount] }) },
    deposit: { to: migration, value: 0n, data: encodeFunctionData({ abi: MIGRATION_ABI, functionName: "deposit", args: [a.amount, a.snapshotBalance, [...a.proof]] }) },
  };
}
