"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { Search, User, Wallet } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";
import { usePathname } from "next/navigation";
import { getAddress } from "viem";
import { useAccount } from "wagmi";
import { useSearch } from "@/components/SearchContext";
import { ChainLogo } from "@/components/ChainBadge";
import { SUPPORTED_CHAINS, isChainDeployed } from "@/lib/config";

// Show the chain switcher ONLY when more than one chain is actually deployed.
// The live product is Robinhood-only (Arc is gated off, see ENABLE_ARC in
// config), so this is false and the switcher never renders — no dead selector in
// dev or prod. Flip NEXT_PUBLIC_ENABLE_ARC=1 and it returns automatically.
const SHOW_CHAIN_SWITCHER =
  SUPPORTED_CHAINS.filter((c) => isChainDeployed(c.id)).length > 1;

export function Header() {
  const pathname = usePathname();
  const { query, setQuery } = useSearch();
  const { address: connected } = useAccount();
  // EVERY connected wallet has a profile now (auto-named until claimed, editable
  // there), so this no longer waits on the launch feed or requires having planted
  // a coin — that older gate left non-planters with no way to reach their profile.
  const myProfileHref = useMemo(() => {
    if (!connected) return null;
    try {
      return `/creator/${getAddress(connected)}`;
    } catch {
      return null;
    }
  }, [connected]);

  return (
    <header className="border-b border-white/[0.08] bg-[#0C0A09]/80 backdrop-blur-xl">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-4 px-4 sm:px-6">
        <Link href="/" className="flex shrink-0 items-center gap-2">
          <img src="/logo.png" alt="PotatoPad" className="h-11 w-auto" />
          <span className="flex flex-col leading-none">
            <span className="text-lg font-bold tracking-tight text-[#E8E1DF]">
              Potato <span className="text-[#F7BE1D]">Pad</span>
            </span>
            <span className="mt-1 whitespace-nowrap text-[9px] font-semibold uppercase tracking-[0.15em] text-[#78716C]">
              People&apos;s launchpad
            </span>
          </span>
        </Link>

        {/* Search — filters the Discover list client-side */}
        <div className="relative mx-auto hidden w-full max-w-md md:block">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#78716C]" />
          <input
            type="search"
            aria-label="Search coins by name or symbol"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search coins by name or symbol…"
            className="w-full rounded-full border border-white/[0.08] bg-[#221F1E] py-2 pl-9 pr-3 text-sm text-[#E8E1DF] placeholder-[#78716C] outline-none transition-colors focus:border-amber-500/60 focus:shadow-[0_0_10px_rgba(234,179,8,0.2)]"
          />
        </div>

        <nav className="ml-auto flex items-center gap-1 md:ml-0">
          <Link
            href="/"
            className={`rounded-lg px-3 py-1.5 text-sm transition-colors ${
              pathname === "/"
                ? "text-[#F7BE1D] border-b-2 border-[#F7BE1D] rounded-none pb-1"
                : "text-[#A8A29E] hover:text-[#E8E1DF]"
            }`}
          >
            Discover
          </Link>
          <Link
            href="/feedback"
            className={`rounded-lg px-3 py-1.5 text-sm transition-colors ${
              pathname === "/feedback"
                ? "text-[#F7BE1D] border-b-2 border-[#F7BE1D] rounded-none pb-1"
                : "text-[#A8A29E] hover:text-[#E8E1DF]"
            }`}
          >
            Feedback
          </Link>
          <Link
            href="/create"
            className={`whitespace-nowrap rounded-full bg-[#EAB308] px-4 py-2 text-sm font-bold text-[#0C0A09] shadow-[0_0_10px_rgba(234,179,8,0.2)] transition-colors hover:brightness-110 ${
              pathname === "/create" ? "" : ""
            }`}
          >
            Plant a Coin
          </Link>
        </nav>

        <ConnectButton.Custom>
          {({ account, chain, openAccountModal, openChainModal, openConnectModal, mounted }) => {
            const ready = mounted;
            const connected = ready && account && chain;
            return (
              <div
                className="shrink-0"
                {...(!ready && {
                  "aria-hidden": true,
                  style: { opacity: 0, pointerEvents: "none" as const, userSelect: "none" as const },
                })}
              >
                {!connected ? (
                  <button
                    type="button"
                    onClick={openConnectModal}
                    className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-3.5 py-2 text-sm font-semibold text-neutral-900 transition-colors hover:bg-amber-400"
                  >
                    <Wallet className="h-4 w-4" />
                    <span className="hidden sm:inline">Connect</span>
                  </button>
                ) : chain.unsupported ? (
                  <button
                    type="button"
                    onClick={openChainModal}
                    className="inline-flex items-center gap-2 rounded-lg bg-red-500/20 px-3.5 py-2 text-sm font-semibold text-red-400 ring-1 ring-inset ring-red-500/40 transition-colors hover:bg-red-500/30"
                  >
                    Wrong network
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    {myProfileHref && (
                      <Link
                        href={myProfileHref}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
                          pathname.toLowerCase() === myProfileHref.toLowerCase()
                            ? "text-[#F7BE1D]"
                            : "text-[#A8A29E] hover:text-[#E8E1DF]"
                        }`}
                        aria-label="My profile"
                      >
                        <User className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">My profile</span>
                      </Link>
                    )}
                    {SHOW_CHAIN_SWITCHER && (
                      <button
                        type="button"
                        onClick={openChainModal}
                        className="hidden items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#221F1E] py-2 pl-1.5 pr-2.5 text-xs font-medium text-[#A8A29E] transition-colors hover:border-amber-500/40 sm:inline-flex"
                      >
                        {/* Same mark the switcher modal uses, so the pill reads
                            as "which chain am I on" at a glance rather than
                            being a bare word. */}
                        <ChainLogo chainId={chain.id} className="h-4 w-4" />
                        {chain.name}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={openAccountModal}
                      className="inline-flex items-center gap-2 rounded-lg border border-amber-500/30 bg-[#221F1E] px-3 py-2 font-mono text-xs font-semibold text-[#E8E1DF] transition-colors hover:border-amber-500/50"
                    >
                      <Wallet className="h-3.5 w-3.5 text-[#F7BE1D]" />
                      {account.displayName}
                    </button>
                  </div>
                )}
              </div>
            );
          }}
        </ConnectButton.Custom>
      </div>
    </header>
  );
}
