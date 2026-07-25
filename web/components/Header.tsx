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

// The chain switcher is a real product surface now that the app runs on more
// than one chain, so it ships in production too. It used to be dev-only, on the
// reasoning that "production builds serve one chain" — which stopped being true
// when Arc was added. It stays hidden while only one chain is actually launchable,
// so a single-chain deploy is not cluttered with a switcher that does nothing.
const SHOW_CHAIN_SWITCHER =
  process.env.NODE_ENV === "development" || SUPPORTED_CHAINS.filter((c) => isChainDeployed(c.id)).length > 1;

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
    <header className="border-b border-neutral-800 bg-neutral-950/80 backdrop-blur-md">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-4 px-4 sm:px-6">
        <Link href="/" className="flex shrink-0 items-center gap-2">
          <img src="/logo.png" alt="PotatoPad" className="h-11 w-auto" />
          <span className="flex flex-col leading-none">
            <span className="text-lg font-bold tracking-tight text-neutral-100">
              Potato <span className="text-amber-500">Pad</span>
            </span>
            <span className="mt-1 whitespace-nowrap text-[9px] font-semibold uppercase tracking-[0.15em] text-neutral-500">
              People&apos;s launchpad
            </span>
          </span>
        </Link>

        {/* Search — filters the Discover list client-side */}
        <div className="relative mx-auto hidden w-full max-w-md md:block">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-600" />
          <input
            type="search"
            aria-label="Search coins by name or symbol"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search coins by name or symbol…"
            className="w-full rounded-lg border border-neutral-800 bg-neutral-900 py-2 pl-9 pr-3 text-sm text-neutral-200 placeholder-neutral-600 outline-none transition-colors focus:border-amber-500/60"
          />
        </div>

        <nav className="ml-auto flex items-center gap-1 md:ml-0">
          <Link
            href="/"
            className={`rounded-lg px-3 py-1.5 text-sm transition-colors ${
              pathname === "/"
                ? "text-amber-500"
                : "text-neutral-400 hover:text-neutral-100"
            }`}
          >
            Discover
          </Link>
          <Link
            href="/feedback"
            className={`rounded-lg px-3 py-1.5 text-sm transition-colors ${
              pathname === "/feedback"
                ? "text-amber-500"
                : "text-neutral-400 hover:text-neutral-100"
            }`}
          >
            Feedback
          </Link>
          <Link
            href="/create"
            className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-bold transition-colors ${
              pathname === "/create"
                ? "text-amber-500"
                : "text-neutral-200 hover:text-amber-400"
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
                            ? "text-amber-500"
                            : "text-neutral-400 hover:text-neutral-100"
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
                        className="hidden items-center gap-1.5 rounded-lg border border-neutral-800 bg-neutral-900 py-2 pl-1.5 pr-2.5 text-xs font-medium text-neutral-300 transition-colors hover:border-amber-500/40 sm:inline-flex"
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
                      className="inline-flex items-center gap-2 rounded-lg border border-[#CCFF00]/40 bg-[#CCFF00]/10 px-3 py-2 font-mono text-xs font-semibold text-[#CCFF00] shadow-[0_0_12px_rgba(204,255,0,0.15)] transition-colors hover:bg-[#CCFF00]/15"
                    >
                      <Wallet className="h-3.5 w-3.5" />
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
