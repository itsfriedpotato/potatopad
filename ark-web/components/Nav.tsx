"use client";

import Image from "next/image";
import Link from "next/link";
import {usePathname} from "next/navigation";
import {ThemeToggle} from "@/components/ThemeToggle";
import {useEffect, useId, useState} from "react";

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
