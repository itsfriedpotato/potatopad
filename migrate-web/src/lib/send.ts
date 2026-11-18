/**
 * Every transaction the page sends goes through here: the chain is checked again, the call is simulated against the configured
 * RPC (so a revert becomes a sentence before the wallet is asked), the wallet's chain and account are read again immediately before it
 * is asked, then it is sent through the wallet with viem's own chain assertion, and the receipt is waited for on the configured RPC.
 */
import { getAddress, type Abi, type Address, type Chain, type PublicClient, type WalletClient } from "viem";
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

/** `switched`: the wallet's account isn't the one the page read and simulated for (R9-18); nothing was sent. */
export type SendResult = { ok: true; hash: `0x${string}` } | { ok: false; message: string; pending?: `0x${string}`; switched?: true };

const wrongChain = (walletChain: number) => `Your wallet is on chain ${walletChain}. Switch it to Arc (chain ${ARC_CHAIN_ID}). Nothing was sent.`;

export async function sendChecked(a: SendArgs): Promise<SendResult> {
  try {
    const walletChain = await a.wallet.getChainId();
    if (walletChain !== ARC_CHAIN_ID) return { ok: false, message: wrongChain(walletChain) };
    const { request } = await a.read.simulateContract({ address: a.address, abi: a.abi, functionName: a.functionName, args: a.args, account: a.account });
    // R9-18: the account (and the chain) again, immediately before the wallet is asked. The page's view, and the simulation, were for
    // a.account; a wallet that switched since would send from another account, and the page would then tell that account about a
    // position, or an approval, that isn't its own.
    const [current] = await a.wallet.getAddresses();
    if (!current || getAddress(current) !== getAddress(a.account)) {
      return { ok: false, switched: true, message: `Your wallet's account is now ${current ? getAddress(current) : "none (locked)"}, not ${getAddress(a.account)}, the account this page read and checked. Nothing was sent. The page now reads the new account: check what it shows before sending.` };
    }
    const chainNow = await a.wallet.getChainId();
    if (chainNow !== ARC_CHAIN_ID) return { ok: false, message: wrongChain(chainNow) };
    const hash = await a.wallet.writeContract({ ...(request as object), account: a.account, chain: a.chain } as never);
    let receipt;
    let replaced: string | undefined;
    try {
      receipt = await a.read.waitForTransactionReceipt({ hash, timeout: 180_000, onReplaced: (r) => (replaced = r.reason) });
    } catch {
      // Page audit round 1, L-3: a slow receipt is not a failure. Say it may still land, and let the page lock its actions, so
      // nobody sends the same deposit or late claim twice.
      return { ok: false, pending: hash, message: `Sent as ${hash}, but not confirmed within 3 minutes. It may still land. Check this hash in your wallet before doing anything else, then reload the page. Nothing was sent again.` };
    }
    // Page audit round 2, L-2: a cancelled or replaced transaction is not the one asked for, even if its replacement succeeded.
    if (replaced !== undefined && replaced !== "repriced") return { ok: false, message: `Your wallet ${replaced === "cancelled" ? "cancelled" : "replaced"} this transaction, so it did not happen. Check your position before trying again.` };
    if (receipt.status !== "success") return { ok: false, message: `The transaction was mined but reverted, so it did nothing. Any approval ${getAddress(a.account)} sent before it still stands; only this migration can use it, and only when you send.` };
    return { ok: true, hash };
  } catch (error) {
    return { ok: false, message: explainError(error) };
  }
}
