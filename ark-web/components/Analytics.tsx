"use client";

import {usePathname, useSearchParams} from "next/navigation";
import {Suspense, useEffect} from "react";

/// Google Analytics measurement id for arguspad.io.
///
/// This is NOT the other Argus front end property (G-QPM05F3X2H). They are
/// separate sites with separate audiences and the user supplied this one
/// specifically for this build, so the two do not share a stream.
export const GA_ID = "G-H19SYPK54B";

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

/// 🔴 THIS EXISTS BECAUSE gtag's AUTOMATIC page_view FIRES ONCE AND THIS IS AN
/// SPA. The App Router navigates on the client, so after the first load every
/// route change is invisible to the tag: a visitor who lands on the board, opens
/// three token pages and reads the docs is recorded as ONE pageview of the
/// board. That is not a small distortion - it makes the token pages, which are
/// the whole product, look unvisited.
///
/// The other Argus front end carries the same snippet WITHOUT this, and its own
/// comment names the gap and leaves it open. Copying the snippet across would
/// have copied the gap, so this closes it here.
///
/// `send_page_view: false` on the config below is the other half. Without it the
/// initial load is counted twice: once by the tag's own automatic event and once
/// by this effect firing on mount.
function Track() {
  const pathname = usePathname();
  const params = useSearchParams();

  useEffect(() => {
    if (typeof window.gtag !== "function") return;
    // The query string is part of the identity of a page here - /token/0x... is
    // one route but ?range=7d is a different view of it - so it is included
    // rather than dropped.
    const qs = params.toString();
    window.gtag("event", "page_view", {
      page_path: qs ? `${pathname}?${qs}` : pathname,
      page_location: window.location.href,
      page_title: document.title,
    });
  }, [pathname, params]);

  return null;
}

/// 🔴 THE Suspense BOUNDARY IS REQUIRED, NOT DEFENSIVE. `useSearchParams` opts
/// its whole subtree into client-side rendering, and in the App Router an
/// unwrapped call bails the entire route out of static generation - `next build`
/// fails outright on any page that would otherwise prerender. The boundary
/// confines that to this component, which renders nothing anyway.
export function Analytics() {
  return (
    <Suspense fallback={null}>
      <Track />
    </Suspense>
  );
}

/// Send a custom event. Safe to call from anywhere, at any time.
///
/// 🔴 IT MUST NEVER THROW AND NEVER BLOCK, because every call site is a step in
/// something the user actually came here to do - connecting a wallet, launching
/// a token, sending a trade. An analytics failure that took a launch down with
/// it would be a self-inflicted outage on the one path that moves money. So a
/// missing `gtag` (blocked by an extension, offline, still loading, or running
/// server-side) is a silent no-op rather than a branch anybody has to handle.
///
/// WHAT NOT TO PUT IN `params`. No addresses, no amounts in a form that
/// identifies a person, no signatures, nothing from a wallet. GA is a
/// third party and this is a finance site: a wallet address is a durable
/// pseudonymous identifier, and pairing it with behaviour is exactly the join a
/// visitor has not agreed to. Token addresses are fine - they are public, they
/// identify an asset rather than a person, and knowing WHICH tokens get looked
/// at is most of the point. Trade sizes are sent BUCKETED for the same reason:
/// the distribution is the useful thing, and an exact figure alongside a
/// timestamp is close to an identifier.
export function track(event: string, params?: Record<string, string | number | boolean>) {
  try {
    if (typeof window === "undefined" || typeof window.gtag !== "function") return;
    window.gtag("event", event, params ?? {});
  } catch {
    // Deliberately swallowed. See above.
  }
}

/// Trade and dev-buy sizes as a bucket rather than a figure.
///
/// Order-of-magnitude bands answer every question worth asking of this data -
/// are people sending $10 or $10,000, is the dev buy typically small - without
/// the exact number that, next to a timestamp, narrows a trade to one wallet on
/// a public chain.
export function usdBucket(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "0";
  if (usd < 10) return "<10";
  if (usd < 100) return "10-100";
  if (usd < 1_000) return "100-1k";
  if (usd < 10_000) return "1k-10k";
  return "10k+";
}
