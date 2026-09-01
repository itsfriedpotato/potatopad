"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  Copy,
  LogOut,
  Menu,
  Search,
  User,
  Wallet,
  X,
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
import { SITE_NAME } from "@/lib/siteBrand";

// Show the chain switcher ONLY when more than one chain is actually deployed.
// The live product is Robinhood-only (Arc is gated off, see ENABLE_ARC in
// config), so this is false and the switcher never renders — no dead selector in
// dev or prod. Flip NEXT_PUBLIC_ENABLE_ARC=1 and it returns automatically.
const SHOW_CHAIN_SWITCHER =
  SUPPORTED_CHAINS.filter((c) => isChainDeployed(c.id)).length > 1;

/** Row style for a link inside the mobile nav panel. Active gets the gold left rule. */
const mobileNavLink = (active: boolean) =>
  `flex min-h-[44px] items-center rounded-lg border-l-2 px-3 text-[15px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60 ${
    active
      ? "border-[#4F3A6B] bg-[#F4F6F8] text-[#4F3A6B]"
      : "border-transparent text-[#41464C] hover:bg-[#F4F6F8] hover:text-[#1B3158]"
  }`;

export function Header() {
  const pathname = usePathname();
  const { query, setQuery } = useSearch();
  const { address: connected } = useAccount();
  // Terminal is a private beta, so its nav link is shown only to allowlisted wallets.
  // Below `md` the nav links + Create collapse behind this. The wallet button stays
  // in the bar at every width, so connecting is always one tap.
  const [menuOpen, setMenuOpen] = useState(false);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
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

  // Close when the route changes — same pattern as the profile dropdown below.
  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  // While the overlay is up: Escape closes it, and the page behind it must not
  // scroll. Same body-overflow lock the other full-screen surfaces use
  // (DisclaimerGate, ApeInModal, CreatePoolCard) — one pattern, restored on close.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Rotating to a tablet/desktop width hides the panel via `md:hidden`; drop the
    // state too so the scroll lock can never outlive the menu that set it.
    const mq = window.matchMedia("(min-width: 768px)");
    const onWidth = () => {
      if (mq.matches) setMenuOpen(false);
    };
    onWidth();
    mq.addEventListener("change", onWidth);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      mq.removeEventListener("change", onWidth);
    };
  }, [menuOpen]);

  // Move focus into the panel on open and hand it back to the toggle on close, so
  // Escape never strands a keyboard user on <body> at the top of the document.
  useEffect(() => {
    if (menuOpen) panelRef.current?.focus();
    else if (wasOpen.current) menuBtnRef.current?.focus();
    wasOpen.current = menuOpen;
  }, [menuOpen]);

  return (
    <>
    <header className="relative z-50 border-b border-[#D5E0E7] bg-[#FFFFFF]/80 backdrop-blur-xl">
      <div className="mx-auto flex h-24 w-full max-w-6xl items-center gap-3 px-4 sm:px-8 md:gap-6">
        <Link href="/" className="flex shrink-0 items-center gap-2.5 md:gap-3">
          {/* The mark carries the whole brand, so it is never scaled below 28px, at
              which point the sphere of eyes is a dark smudge rather than a sphere of
              eyes. 64px from `md` inside a 96px bar, which is the proportion the
              sibling app strikes. It has grown twice: 44px read as type with a logo
              stuck on it beside the 34px carved wordmark, and 52px still had the
              wordmark leading. At 64px the mark leads and the name follows it. */}
          <span className="relative block h-12 w-12 shrink-0 overflow-hidden rounded-full md:h-16 md:w-16">
            <img src="/argus/logo.png" alt="" className="h-full w-full rounded-full" />
            {/* The lid is positioned as a fraction of the mark, not in pixels, so the
                two stay registered if the mark is ever resized again. The central
                eye's white sclera sits at roughly 22-78% across and 30-60% down the
                artwork; the lid is inset slightly inside that so it never clips the
                small eyes on either side of it, which must stay open. The animation
                itself, and why it is 6.6s, is in app/globals.css. */}
            <span
              aria-hidden
              className="argus-lid pointer-events-none absolute left-[24%] top-[29%] h-[32%] w-[52%] rounded-b-[50%]"
            />
          </span>
          <span className="flex flex-col leading-none">
            {/* The wordmark reads from SITE_NAME rather than being spelled out, so
                the higher.fm deployment stops introducing itself by this one's name.
                SITE_NAME is already capitalised, so these are real capitals rather
                than an `uppercase` transform on mixed case, and a screen reader
                announces the name instead of spelling out a styled string.

                34px because Caesar Dressing ships a single 400 weight and sets small
                for its point size: the presence a bold cut used to give the name has
                to come from size instead. The old wordmark was 18/20px Space
                Grotesk, which this face cannot survive being set at. */}
            <span className="font-wordmark text-[24px] leading-none tracking-[0.03em] text-[#1B3158] md:text-[34px]">
              {SITE_NAME}
            </span>
            {/* 10px, up from 9. The line under a 34px wordmark has to read as the
                second line of a lockup rather than as a caption that drifted in. */}
            <span className="mt-1.5 whitespace-nowrap text-[10px] font-medium uppercase tracking-[0.15em] text-[#41464C]">
              People&apos;s launchpad
            </span>
          </span>
        </Link>

        {/* Search — filters the Discover list client-side */}
        <div className="relative mx-auto hidden w-full max-w-md md:block">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#41464C]" />
          <input
            type="search"
            aria-label="Search coins by name or symbol"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search coins by name or symbol…"
            className="w-full rounded-full border border-[#D5E0E7] bg-[#FFFFFF] py-2.5 pl-9 pr-3 text-sm text-[#1B3158] placeholder-[#41464C] outline-none transition-colors focus:border-amber-500/60"
          />
        </div>

        <div className="ml-auto flex items-center gap-3 md:ml-0 md:gap-6">
          {/* Desktop nav. Hidden below `md`, where the same three destinations live
              in the slide-down panel at the bottom of this header. */}
          <nav className="hidden items-center gap-6 md:flex">
          <Link
            href="/"
            className={`rounded-lg px-3 py-1.5 text-sm transition-colors ${
              pathname === "/"
                ? "text-[#4F3A6B] border-b-2 border-[#4F3A6B] rounded-none pb-1"
                : "text-[#41464C] hover:text-[#1B3158]"
            }`}
          >
            Discover
          </Link>
          {/* Always visible. Access is a holdings check now, not an allowlist, and
              the gate screen explains the $20 rule and links out to buy — so pointing
              an ineligible visitor at it is the funnel, not a dead end. */}
          <Link
            href="/terminal"
            className={`rounded-lg px-3 py-1.5 text-sm transition-colors ${
              pathname.startsWith("/terminal")
                ? "text-[#4F3A6B] border-b-2 border-[#4F3A6B] rounded-none pb-1"
                : "text-[#41464C] hover:text-[#1B3158]"
            }`}
          >
            Pools
          </Link>
          <Link
            href="/create"
            className={`whitespace-nowrap rounded-full bg-[#664C88] px-4 py-2 text-sm font-bold text-[#FFFFFF] transition-colors hover:brightness-110 ${
              pathname === "/create" ? "" : ""
            }`}
          >
            Create +
          </Link>
          </nav>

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

          {/* Menu toggle — last in the DOM so it sits to the right of the wallet on a
              phone, and `md:hidden` so the desktop row is untouched. */}
          <button
            ref={menuBtnRef}
            type="button"
            onClick={() => setMenuOpen((o) => !o)}
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            aria-controls="mobile-nav"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#D5E0E7] bg-[#F4F6F8] text-[#41464C] transition-colors hover:border-amber-500/40 hover:text-[#1B3158] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60 md:hidden"
          >
            {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile nav panel. Kept mounted so it can animate; `invisible` while closed
          takes it out of the tab order and the accessibility tree, and lets the
          fade-out finish before it disappears. */}
      <div
        id="mobile-nav"
        ref={panelRef}
        tabIndex={-1}
        className={`absolute inset-x-0 top-full border-b border-[#D5E0E7] bg-[#FFFFFF] px-4 pb-4 pt-3 outline-none transition-[opacity,transform,visibility] duration-150 ease-out sm:px-8 md:hidden ${
          menuOpen ? "visible translate-y-0 opacity-100" : "invisible -translate-y-2 opacity-0"
        }`}
      >
        <nav aria-label="Main" className="flex flex-col gap-1">
          <Link
            href="/"
            onClick={() => setMenuOpen(false)}
            className={mobileNavLink(pathname === "/")}
          >
            Discover
          </Link>
          <Link
            href="/terminal"
            onClick={() => setMenuOpen(false)}
            className={mobileNavLink(pathname.startsWith("/terminal"))}
          >
            Pools
          </Link>
        </nav>
        <Link
          href="/create"
          onClick={() => setMenuOpen(false)}
          className="mt-3 flex min-h-[44px] items-center justify-center rounded-xl bg-[#664C88] px-4 text-sm font-bold text-[#FFFFFF] transition-[filter] hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[#FFFFFF]"
        >
          Create +
        </Link>
      </div>
    </header>

    {/* Scrim. Sibling of <header>, NOT a child: the header's backdrop-blur makes it
        a containing block for fixed descendants, which would pin this to the 80px
        bar instead of the viewport. z-40 keeps it under the header's z-50. */}
    <div
      aria-hidden
      onClick={() => setMenuOpen(false)}
      className={`fixed inset-0 z-40 bg-[#1B3158]/40 transition-[opacity,visibility] duration-150 md:hidden ${
        menuOpen ? "visible opacity-100" : "invisible opacity-0"
      }`}
    />
    </>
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
    "flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-[#1B3158] transition-colors hover:bg-[#F4F6F8]";

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="inline-flex items-center gap-2 rounded-lg border border-amber-500/30 bg-[#FFFFFF] py-1 pl-1 pr-2.5 text-sm font-semibold text-[#1B3158] transition-colors hover:border-amber-500/50"
      >
        <ProfileAvatar address={address} avatarUrl={profile?.avatarUrl} size="sm" />
        <span className="hidden max-w-[9rem] truncate sm:inline">{username}</span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[#41464C] transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full z-50 mt-2 w-56 overflow-hidden rounded border border-[#D5E0E7] bg-[#F4F6F8] py-1"
        >
          {myProfileHref && (
            <Link
              href={myProfileHref}
              role="menuitem"
              onClick={() => setOpen(false)}
              className={itemClass}
            >
              <User className="h-4 w-4 shrink-0 text-[#41464C]" />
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
              <ArrowLeftRight className="h-4 w-4 shrink-0 text-[#41464C]" />
              Switch network
            </button>
          )}
          <button type="button" role="menuitem" onClick={copyAddress} className={itemClass}>
            {copied ? (
              <Check className="h-4 w-4 shrink-0 text-emerald-400" />
            ) : (
              <Copy className="h-4 w-4 shrink-0 text-[#41464C]" />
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
            <Wallet className="h-4 w-4 shrink-0 text-[#41464C]" />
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
