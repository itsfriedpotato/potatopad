"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useEffect, useState, type ReactNode } from "react";
import { useAccount } from "wagmi";

/**
 * Access gate for the LP terminal (private beta). Each /terminal page calls
 * useTerminalGate() at the top and early-returns { ready }/{ gate } before its own
 * render — only allowlisted wallets see the terminal; everyone else gets a locked
 * screen. Done as a hook (not an app/terminal/layout.tsx) on purpose: a nested
 * layout trips Next 16's typed-routes validator.
 *
 * UI-level gate only — the public /api/terminal/* data routes stay reachable, but
 * they serve public CoinGecko + on-chain reads, and every LP/swap action still
 * needs the connected wallet's signature. The `mounted` guard avoids the hydration
 * flash where useAccount reports isConnected:false on first paint.
 */

const ALLOW = new Set([
  "0x5fc2c604156f700dda534eb2e85e6c9293dfcb9c",
  "0xd3358b1f39a6a71911c6e33717d185f99d43e80d",
]);

function GateScreen({ isConnected }: { isConnected: boolean }) {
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

/**
 * Call at the TOP of a terminal page (before its other hooks), then:
 *   if (!ready) return null;   // not hydrated yet — render nothing (no flash)
 *   if (gate) return gate;     // not allowlisted — render the locked screen
 */
export function useTerminalGate(): { ready: boolean; gate: ReactNode } {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const { address, isConnected } = useAccount();

  if (!mounted) return { ready: false, gate: null };
  const allowed = isConnected && !!address && ALLOW.has(address.toLowerCase());
  return { ready: true, gate: allowed ? null : <GateScreen isConnected={isConnected} /> };
}
