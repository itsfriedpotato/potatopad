"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  Copy,
  LogOut,
  Search,
  User,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { getAddress } from "viem";
import { useAccount, useDisconnect } from "wagmi";
import { useSearch } from "@/components/SearchContext";
import { SUPPORTED_CHAINS, isChainDeployed } from "@/lib/config";
import { ProfileAvatar } from "@/components/ProfileAvatar";
import { useProfile } from "@/lib/profile/useProfile";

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
    <header className="relative z-50 border-b border-[#352a1f] bg-[#0C0A09]/80 backdrop-blur-xl">
      <div className="mx-auto flex h-20 w-full max-w-6xl items-center gap-6 px-6 sm:px-8">
        <Link href="/" className="flex shrink-0 items-center gap-2">
          <img src="/logo.png" alt="PotatoPad" className="h-11 w-auto" />
          <span className="flex flex-col leading-none">
            <span className="text-lg font-bold tracking-tight text-[#E8E1DF]">
              Potato<span className="text-[#F7BE1D]">.fm</span>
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
            className="w-full rounded-full border border-[#352a1f] bg-[#221F1E] py-2.5 pl-9 pr-3 text-sm text-[#E8E1DF] placeholder-[#78716C] outline-none transition-colors focus:border-amber-500/60 focus:shadow-[0_0_10px_rgba(234,179,8,0.2)]"
          />
        </div>

        <div className="ml-auto flex items-center gap-6 md:ml-0">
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
            href="/terminal"
            className={`rounded-lg px-3 py-1.5 text-sm transition-colors ${
              pathname.startsWith("/terminal")
                ? "text-[#F7BE1D] border-b-2 border-[#F7BE1D] rounded-none pb-1"
                : "text-[#A8A29E] hover:text-[#E8E1DF]"
            }`}
          >
            Terminal
          </Link>
          <Link
            href="/create"
            className={`whitespace-nowrap rounded-full bg-[#EAB308] px-4 py-2 text-sm font-bold text-[#0C0A09] shadow-[0_0_10px_rgba(234,179,8,0.2)] transition-colors hover:brightness-110 ${
              pathname === "/create" ? "" : ""
            }`}
          >
            Create +
          </Link>

          <ConnectButton.Custom>
          {({ account, chain, openAccountModal, openChainModal, openConnectModal, mounted }) => {
            const ready = mounted;
            const isConnected = ready && account && chain;
            return (
              <div
                className="shrink-0"
                {...(!ready && {
                  "aria-hidden": true,
                  style: { opacity: 0, pointerEvents: "none" as const, userSelect: "none" as const },
                })}
              >
                {!isConnected ? (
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
                  connected && (
                    <ConnectedMenu
                      address={connected}
                      myProfileHref={myProfileHref}
                      displayName={account.displayName}
                      openAccountModal={openAccountModal}
                      openChainModal={openChainModal}
                    />
                  )
                )}
              </div>
            );
          }}
          </ConnectButton.Custom>
        </div>
      </div>
    </header>
  );
}

/**
 * The single connected-wallet control: an avatar + username button that toggles a
 * dropdown of account actions. Lives in its own component so the profile /
 * disconnect / open-state hooks run at the top level (the ConnectButton.Custom
 * render prop is a callback, not a component, so hooks can't live inside it).
 */
function ConnectedMenu({
  address,
  myProfileHref,
  displayName,
  openAccountModal,
  openChainModal,
}: {
  address: string;
  myProfileHref: string | null;
  displayName: string;
  openAccountModal: () => void;
  openChainModal: () => void;
}) {
  const pathname = usePathname();
  const { data: profile } = useProfile(address);
  const { disconnect } = useDisconnect();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Close on outside click + Escape — only wired up while the menu is open.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Close when the route changes (navigating away should never leave it open).
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // Don't fire the "Copied" reset onto an unmounted component.
  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );

  // Server always derives a name, so profile?.username is the truth once loaded;
  // fall back to RainbowKit's displayName only for the first paint.
  const username = profile?.username ?? displayName;

  const copyAddress = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked (insecure origin / denied) — nothing to recover.
    }
  };

  const itemClass =
    "flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-[#E8E1DF] transition-colors hover:bg-[#241c14]";

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="inline-flex items-center gap-2 rounded-lg border border-amber-500/30 bg-[#221F1E] py-1 pl-1 pr-2.5 text-sm font-semibold text-[#E8E1DF] transition-colors hover:border-amber-500/50"
      >
        <ProfileAvatar address={address} avatarUrl={profile?.avatarUrl} size="sm" />
        <span className="hidden max-w-[9rem] truncate sm:inline">{username}</span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[#A8A29E] transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full z-50 mt-2 w-56 overflow-hidden rounded-lg border border-[#352a1f] bg-[#1C1917] py-1 shadow-xl shadow-black/40"
        >
          {myProfileHref && (
            <Link
              href={myProfileHref}
              role="menuitem"
              onClick={() => setOpen(false)}
              className={itemClass}
            >
              <User className="h-4 w-4 shrink-0 text-[#A8A29E]" />
              My profile
            </Link>
          )}
          {SHOW_CHAIN_SWITCHER && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                openChainModal();
              }}
              className={itemClass}
            >
              <ArrowLeftRight className="h-4 w-4 shrink-0 text-[#A8A29E]" />
              Switch network
            </button>
          )}
          <button type="button" role="menuitem" onClick={copyAddress} className={itemClass}>
            {copied ? (
              <Check className="h-4 w-4 shrink-0 text-emerald-400" />
            ) : (
              <Copy className="h-4 w-4 shrink-0 text-[#A8A29E]" />
            )}
            {copied ? "Copied" : "Copy address"}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              openAccountModal();
            }}
            className={itemClass}
          >
            <Wallet className="h-4 w-4 shrink-0 text-[#A8A29E]" />
            Wallet details
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              disconnect();
            }}
            className={`${itemClass} text-red-400 hover:bg-red-500/10`}
          >
            <LogOut className="h-4 w-4 shrink-0" />
            Disconnect
          </button>
        </div>
      )}
    </div>
  );
}
