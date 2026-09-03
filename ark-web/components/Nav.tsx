"use client";

import Image from "next/image";
import Link from "next/link";
import {usePathname} from "next/navigation";
import {ThemeToggle} from "@/components/ThemeToggle";
import {useWallet} from "@/lib/wallet";
import {useEffect, useId, useState} from "react";

/// The same slice app/token/[address]/CopyAddress.tsx uses. Deliberately
/// duplicated rather than imported: that component is a bordered pill sized for
/// a page header and dropping it into this row breaks the 44px control box the
/// theme toggle and the hamburger both hold. What is worth sharing is the
/// SHAPE of the address, which is four lines, not the styling.
const short = (a: string) => `${a.slice(0, 6)}...${a.slice(-4)}`;

/// 20x20 in the same viewBox at the same 1.6 stroke as the theme toggle and the
/// hamburger, so all three are interchangeable inside a fixed 44px box.
const WALLET_ICON = (
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <rect x="2.4" y="4.8" width="15.2" height="11" rx="2.2" stroke="currentColor" strokeWidth="1.6" />
    <path d="M2.4 8.6h15.2" stroke="currentColor" strokeWidth="1.6" />
    <circle cx="14" cy="12.2" r="1.15" fill="currentColor" />
  </svg>
);

/**
 * The nav's wallet control, and the reason the operator asked for any of this:
 * the authorisation lives in the extension and has always been global, so a
 * reader who connected in a trade panel should not meet a Connect button on the
 * next route. `useWallet` reads that one shared account.
 *
 * Two states in one box. Disconnected it prompts; connected it copies, because
 * copying the address is the only other thing a header chip is ever wanted for
 * and an injected wallet cannot be disconnected from our side anyway - the
 * permission is the extension's to revoke, not ours.
 *
 * Hydration: `account` and `hasWallet` both start at the server's values, so
 * the first client frame renders the same Connect affordance the server sent
 * and the address arrives afterwards from the effect in lib/wallet.tsx.
 *
 * Width, which is the mobile constraint: below `sm` this is a 44px square and
 * nothing else, the same trick the Launch button beside it already plays with
 * its label. An address chip at 390px costs about 110px that the logo, the
 * theme toggle, the Launch button and the hamburger have already spent, and
 * the hamburger is what falls off the end.
 */
function WalletControl() {
  const {account, hasWallet, onArc, connect} = useWallet();
  const [note, setNote] = useState<"copied" | "nowallet" | null>(null);

  async function act() {
    if (!account) {
      try {
        await connect();
      } catch {
        // No extension, a refused prompt, or the provider not yet mounted.
        // There is no room on this row for a sentence, so the button says it
        // briefly and the panels - which have an error line - say it properly.
        setNote("nowallet");
        window.setTimeout(() => setNote(null), 2400);
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(account);
      setNote("copied");
      window.setTimeout(() => setNote(null), 1600);
    } catch {
      // Clipboard is permission-gated and blocked outright in some embeds.
      // The full address is still on the title and in the accessible name.
    }
  }

  const label = account
    ? note === "copied"
      ? "Copied"
      : short(account)
    : note === "nowallet"
      ? "No wallet"
      : "Connect wallet";

  // The chain is read for one purpose: telling somebody their wallet is
  // pointed somewhere else. It is not a guard - `ensureArc` in lib/swap.ts is,
  // and it runs against the wallet at the moment of signing rather than against
  // this reading, which is stale the instant it is taken.
  const wrongChain = account !== null && !onArc;

  const title = account
    ? wrongChain
      ? `${account} - wallet is on another network. Argus is on Arc.`
      : `${account} - click to copy`
    : hasWallet
      ? "Connect your wallet"
      : "No browser wallet detected";

  const name = account
    ? `Wallet ${account}. Copy address.${wrongChain ? " Wallet is on another network." : ""}`
    : "Connect wallet";

  return (
    <button
      type="button"
      onClick={() => void act()}
      title={title}
      aria-label={name}
      // 44px square at every width for the touch target and so the row cannot
      // reflow, widening only from sm: where the address is shown. `relative`
      // is for the status dot below, which is corner-pinned rather than laid
      // out, so it costs the label no width on the phone.
      className={`relative grid h-11 w-11 shrink-0 place-items-center rounded-[6px] text-[12px] tabular-nums
        transition-colors sm:w-auto sm:px-3
        focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi
        ${
          account
            ? "border border-line text-muted hover:border-gold-lo hover:text-bone"
            : "text-muted hover:text-bone"
        }`}
    >
      {/* Below sm the glyph IS the control, so the address never gets a chance
          to widen the row. From sm up the glyph goes and the text carries it,
          which is also where the address becomes readable rather than a badge. */}
      <span className="sm:hidden">{WALLET_ICON}</span>
      <span className="hidden sm:inline">{label}</span>
      {/* Connected-state marker, and the only signal that survives to mobile,
          where the glyph alone would look identical either way: gold for
          connected on Arc, loss for connected to something else. Absent when
          disconnected, so the box saying "Connect wallet" is not also carrying
          a status light. */}
      {account && (
        <span
          aria-hidden
          className={`absolute right-[3px] top-[3px] h-[6px] w-[6px] rounded-full ${
            wrongChain ? "bg-loss" : "bg-gold"
          }`}
        />
      )}
    </button>
  );
}

/// Logo only, no wordmark: the mark carries it, as specified.
/// Launches is deliberately absent. It is a second view of what the Board
/// already shows, and two nav entries onto the same data make a reader stop and
/// work out the difference. The route still exists and the footer still links
/// it, so nothing is orphaned; it just stops competing for the top level.
const LINKS = [
  {href: "/", label: "Board"},
  {href: "/tokens", label: "Arc tokens"},
  {href: "/docs", label: "Docs"},
];

export function Nav() {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const menuId = useId();

  // Close on navigation. Without this the panel stays open over the page you
  // just moved to, because the route changes without the component unmounting.
  useEffect(() => setOpen(false), [pathname]);

  // Escape closes it, which is the one keyboard affordance a disclosure like
  // this is expected to have and the only way out for someone who opened it
  // without a pointer.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <header className="bg-nav border-b border-line">
      {/* The gutter steps: 40px is right beside a 1180px column and wrong on a
          390px phone, where it spends a fifth of the screen on nothing. */}
      {/* 76/92, up from 64/72. The mark went to 48/60 and left 6px of clearance
          in the old bar, which does not read as centred - it reads as clipped,
          because a circle touching a horizontal rule looks like it is being cut
          by it even when it is not. Growing the BAR rather than shrinking the
          mark keeps the logo the size it was asked to be. */}
      <div className="mx-auto flex h-[76px] max-w-[1180px] items-center gap-5 px-4 sm:h-[92px] sm:gap-10 sm:px-10">
        <Link href="/" aria-label="Argus" className="flex shrink-0 items-center">
          {/* The mark is SQUARE now, so the intrinsic size has to be too: these
              two numbers are next/image's aspect ratio, not a display size, and
              the old 132x72 reserves a letterbox a square mark cannot fill. */}
          {/* A positioned box, because the lid is absolutely placed inside it.
              Square and clipped to a circle: the mark IS a sphere, and the lid
              is a rectangle that would otherwise show its corners. */}
          {/* 48 / 60 in a 64 / 72 bar. The mark is a circle with no wordmark
              beside it, so it carries the brand alone and can afford the room;
              60 still leaves 6px above and below, which is what stops it reading
              as jammed against the rule. */}
          <span className="relative block h-[48px] w-[48px] shrink-0 overflow-hidden rounded-full sm:h-[60px] sm:w-[60px]">
            <Image
              src="/brand/ark-logo.png"
              alt="Argus"
              width={512}
              height={512}
              priority
              className="h-full w-full rounded-full object-contain"
            />
            <span
              aria-hidden
              className="argus-lid pointer-events-none absolute left-[20%] top-[26%] h-[38%] w-[60%] rounded-b-[50%]"
            />
          </span>
        </Link>

        {/* The four links plus the button need about 560px. Below that they wrap
            or overflow the header, so they move into a disclosure instead. */}
        <nav className="hidden items-center gap-9 text-[15px] text-muted md:flex">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} className="transition-colors hover:text-bone">
              {l.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-2">
          {/* Ahead of the button and outside the disclosure on purpose. This row
              is the only container on the bar that survives the md: breakpoint
              intact: the links are `hidden md:flex` and the hamburger is
              `md:hidden`, so anything put in either of those is missing at half
              the widths. Folding the theme control into the mobile panel would
              also mean a visitor on a phone has to open a menu to fix a page
              they cannot comfortably read, which is the wrong order. */}
          <ThemeToggle />

          {/* Beside the theme toggle, in the one row that survives the md:
              breakpoint intact, and for the same reason: a wallet buried in the
              hamburger is a wallet the reader is asked to connect again on the
              next card. It sits BEFORE Launch so the primary action keeps the
              end of the row. */}
          <WalletControl />

          {/* Kept at every width. It is the site's one action, and burying the
              thing the product exists to do inside a hamburger is how a launchpad
              gets no launches. The label shortens rather than the button going. */}
          <Link
            href="/create"
            className="inline-block rounded-[6px] bg-gold px-4 py-2.5 text-[13px] font-medium text-gold-on transition-colors hover:bg-gold-hi
              focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi
              sm:px-[22px] sm:py-[11px] sm:text-[14px]"
          >
            <span className="sm:hidden">Launch</span>
            <span className="hidden sm:inline">Launch a token</span>
          </Link>

          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls={menuId}
            aria-label={open ? "Close menu" : "Open menu"}
            // 44px square: the minimum comfortable touch target, and the reason
            // this is not sized to the 20px glyph inside it.
            className="grid h-11 w-11 shrink-0 place-items-center rounded-[6px] text-muted transition-colors hover:text-bone
              focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi md:hidden"
          >
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
              {open ? (
                <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              ) : (
                <path d="M3 6h14M3 10h14M3 14h14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              )}
            </svg>
          </button>
        </div>
      </div>

      {/* Rendered only when open rather than hidden with a class, so its links
          are not tab stops sitting invisibly in front of the page on desktop. */}
      {open && (
        <nav id={menuId} className="border-t border-line md:hidden">
          <ul className="mx-auto max-w-[1180px] px-4 py-2">
            {LINKS.map((l) => (
              <li key={l.href}>
                <Link
                  href={l.href}
                  aria-current={pathname === l.href ? "page" : undefined}
                  className={`block rounded-[6px] px-2 py-3 text-[15px] transition-colors
                    focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi
                    ${pathname === l.href ? "text-gold" : "text-muted hover:text-bone"}`}
                >
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </header>
  );
}
