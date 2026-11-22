/**
 * The wallet, shared by the header's button and the card's buttons: v1's connect logic from views/Holder.tsx, moved as it was. Still the
 * single injected wallet (no relay, no SDK, no discovery), and a wallet whose chain this page does not configure is still asked for its
 * chain only so the page can say "Wrong network".
 *
 * "Switch to Arc" asks the wallet to switch and nothing more. It never falls back to adding the network: that would hand this page's RPC
 * address to the wallet. A wallet that does not know Arc gets one red sentence instead.
 */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { Address, WalletClient } from "viem";
import { useAccount, useConnect, useDisconnect, useWalletClient } from "wagmi";
import { ARC_CHAIN_ID } from "../lib/arc";
import { RED } from "../lib/copy";
import { explainError } from "../lib/errors";
import { chainProblem } from "../lib/safety";

export interface WalletApi {
  address: Address | null;
  isConnected: boolean;
  walletChainId: number | undefined;
  /** The chain of a wallet that could not connect because it is on another chain; null otherwise. */
  refusedChain: number | null;
  /** The wallet (connected, or refused for its chain) is not on Arc. */
  wrongNetwork: boolean;
  connecting: boolean;
  connectError: string | null;
  wallet: WalletClient | null;
  connect: () => void;
  disconnect: () => void;
  /** Asks the wallet to switch to Arc. Resolves to null, or to the one sentence to show. */
  switchToArc: () => Promise<string | null>;
}

const Ctx = createContext<WalletApi | null>(null);

type Provider = { request: (a: { method: string; params?: unknown[] }) => Promise<unknown> };

export function WalletProvider({ children }: { children: ReactNode }) {
  const { address, chainId: walletChainId, isConnected, connector: active } = useAccount();
  const { connectors, connect: wagmiConnect, error, isPending } = useConnect();
  // A wallet on a chain this page doesn't configure can fail to connect at all. Its chain is asked of the wallet only to say so.
  const [refusedChain, setRefusedChain] = useState<number | null>(null);
  const { disconnect } = useDisconnect();
  const { data: wallet } = useWalletClient();
  const first = connectors[0];

  const connect = useCallback(() => {
    if (!first) return;
    wagmiConnect(
      { connector: first },
      {
        onError: async () => {
          try {
            const provider = (await first.getProvider()) as Provider;
            setRefusedChain(Number.parseInt((await provider.request({ method: "eth_chainId" })) as string, 16));
          } catch {
            setRefusedChain(null);
          }
        },
        onSuccess: () => setRefusedChain(null),
      },
    );
  }, [first, wagmiConnect]);

  const switchToArc = useCallback(async (): Promise<string | null> => {
    const connector = active ?? first;
    if (!connector) return RED.addArc;
    try {
      const provider = (await connector.getProvider()) as Provider;
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: `0x${ARC_CHAIN_ID.toString(16)}` }] });
      if (!isConnected) {
        setRefusedChain(null);
        connect();
      }
      return null;
    } catch (e) {
      const code = (e as { code?: number } | null)?.code;
      return code === 4001 ? RED.rejected : RED.addArc;
    }
  }, [active, first, isConnected, connect]);

  const api = useMemo<WalletApi>(
    () => ({
      address: isConnected && address ? address : null,
      isConnected: isConnected && !!address,
      walletChainId,
      refusedChain,
      wrongNetwork: chainProblem(isConnected ? walletChainId : (refusedChain ?? undefined), ARC_CHAIN_ID) !== null,
      connecting: isPending,
      connectError: error ? explainError(error) : null,
      wallet: wallet ?? null,
      connect,
      disconnect: () => disconnect(),
      switchToArc,
    }),
    [address, isConnected, walletChainId, refusedChain, isPending, error, wallet, connect, disconnect, switchToArc],
  );
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

export function useWallet(): WalletApi {
  const api = useContext(Ctx);
  if (!api) throw new Error("useWallet needs WalletProvider");
  return api;
}
