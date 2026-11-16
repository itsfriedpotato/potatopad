/**
 * Every transaction the page sends goes through here: the chain is checked again, the call is simulated against the configured
 * RPC (so a revert becomes a sentence before the wallet is asked), then sent through the wallet with viem's own chain assertion,
 * and the receipt is waited for on the configured RPC.
 */
import type { Abi, Address, Chain, PublicClient, WalletClient } from "viem";
import { ARC_CHAIN_ID } from "./arc";
import { explainError } from "./errors";

export interface SendArgs {
  read: PublicClient;
  wallet: WalletClient;
  chain: Chain;
  account: Address;
  address: Address;
  abi: Abi;
  functionName: string;
  args: readonly unknown[];
}

export type SendResult = { ok: true; hash: `0x${string}` } | { ok: false; message: string };

export async function sendChecked(a: SendArgs): Promise<SendResult> {
  try {
    const walletChain = await a.wallet.getChainId();
    if (walletChain !== ARC_CHAIN_ID) return { ok: false, message: `Your wallet is on chain ${walletChain}. Switch it to Arc (chain ${ARC_CHAIN_ID}). Nothing was sent.` };
    const { request } = await a.read.simulateContract({ address: a.address, abi: a.abi, functionName: a.functionName, args: a.args, account: a.account });
    const hash = await a.wallet.writeContract({ ...(request as object), account: a.account, chain: a.chain } as never);
    const receipt = await a.read.waitForTransactionReceipt({ hash, timeout: 180_000 });
    if (receipt.status !== "success") return { ok: false, message: "The transaction was mined but reverted. Nothing changed." };
    return { ok: true, hash };
  } catch (error) {
    return { ok: false, message: explainError(error) };
  }
}
