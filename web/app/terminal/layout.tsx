"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useEffect, useState, type ReactNode } from "react";
import { useAccount } from "wagmi";

/**
 * Access gate for ALL /terminal/* routes. The LP terminal is a private beta —
 * only allowlisted wallets see it; everyone else gets a locked screen.
 *
 * This is a UI-level gate (the public /api/terminal/* data routes stay reachable,
 * but they only serve public CoinGecko + on-chain reads, and every LP/swap action
 * still requires the connected wallet's own signature). Not cryptographic access
 * control. The `mounted` guard avoids the hydration flash where useAccount reports
 * isConnected:false on first paint.
 */

const ALLOW = new Set([
  "0x5fc2c604156f700dda534eb2e85e6c9293dfcb9c",
  "0xd3358b1f39a6a71911c6e33717d185f99d43e80d",
]);

export default function TerminalLayout({ children }: { children: ReactNode }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const { address, isConnected } = useAccount();

  if (!mounted) return null; // wait for hydration before deciding

  const allowed = isConnected && !!address && ALLOW.has(address.toLowerCase());
  if (allowed) return <>{children}</>;

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#0C0A09] px-6 text-center">
      <div className="text-4xl" aria-hidden>🥔🔒</div>
      <h1 className="text-xl font-bold text-[#E8E1DF]">LP Terminal — private beta</h1>
      <p className="max-w-sm text-sm text-[#8A8079]">
        {isConnected
          ? "This wallet isn't on the access list. Connect an allowlisted wallet to continue."
          : "Connect an allowlisted wallet to access the terminal."}
      </p>
      <ConnectButton />
    </div>
  );
}
