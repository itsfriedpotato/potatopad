"use client";

import {useEffect} from "react";

/// Runtime error boundary. Must be a client component; that is Next's contract,
/// not a choice.
///
/// Deliberately soberer than the 404. A 404 is usually the reader's typo and a
/// joke costs them nothing; this one fires when something of OURS broke, and a
/// launchpad being playful about its own failure while someone's money is on
/// screen reads as not taking it seriously. The line is light, the offer to
/// retry is the loudest thing on the page, and nothing here claims funds are
/// safe, because this component cannot know that.
///
/// ---------------------------------------------------------------------------
/// 🔴 NEITHER CONTROL USES THE CLIENT ROUTER, AND THAT IS THE WHOLE POINT.
/// ---------------------------------------------------------------------------
/// A reader hit this page and reported that BOTH buttons did nothing. They got
/// home by clicking the logo. The old pair was `onClick={reset}` and a
/// `<Link href="/">`, and both go through the router that had just failed.
///
/// HOW THEY GOT HERE is what makes the fix obvious. They said "I don't know,
/// just came back to the browser and saw it". LiveRefresh calls
/// `router.refresh()` the instant a hidden tab becomes visible again, so a tab
/// left open across a deploy wakes up, asks for a payload built by a build id
/// that no longer exists, and throws. The client now holds a stale build for the
/// whole origin, and in that state:
///
///   reset()    re-renders the same segment through the same stale client, so it
///              re-throws at once and the page looks frozen.
///   <Link>     is a client navigation through that same router. It cannot fetch
///              a payload the server no longer builds.
///   the logo   is also a <Link>, and it worked because by then the router had
///              given up and fallen back to a document navigation. That fallback
///              is the thing that actually fixed it.
///
/// So both controls now do what that fallback did, directly. One document load
/// discards the stale build, the poisoned router and any wedged client state
/// together, and it is the only recovery that works for every cause this
/// boundary can catch rather than just the transient ones.
///
/// The cost is a page load on a page that is already broken, and there is no
/// client state here worth keeping: being on this screen is what that means.
/// An error page must not depend on the machinery that just failed.
export default function Error({error}: {error: Error & {digest?: string}; reset: () => void}) {
  useEffect(() => {
    // Kept so the digest reaches the browser console, where someone reporting a
    // problem can actually read it back to us. Swap for a real sink when one exists.
    console.error("[ark]", error);
  }, [error]);

  return (
    <main className="mx-auto flex max-w-[1180px] flex-col items-start px-4 sm:px-10 py-24">
      <p className="mb-3 text-[11px] uppercase tracking-[0.14em] text-gold">Something broke</p>

      {/* "Argus blinked", not "We sprang a leak". The old line was one of the
          ark's - a boat taking on water - and this product is an EYE. The
          replacement is on-brand without explaining itself, and it says the
          right thing about severity: a blink is momentary and involuntary, which
          is what a 500 usually is, where a leak implies the thing is sinking. */}
      <h1 className="max-w-[18ch] font-display text-[32px] leading-[1.05] tracking-[-0.01em] text-cream sm:text-[42px]">
        Argus blinked.
      </h1>

      <p className="mt-4 max-w-[52ch] text-[15px] leading-relaxed text-bone">
        This is on us, not on you. Nothing you were doing has been submitted, so trying
        again is safe.
      </p>

      {error.digest && (
        <p className="mt-5 text-[12px] text-muted">
          Reference <span className="text-bone">{error.digest}</span>, which helps us find it.
        </p>
      )}

      <div className="mt-8 flex flex-wrap gap-3">
        {/* A RELOAD, NOT reset(). reset() re-runs the same segment through the
            same broken client and re-throws, which is what made this button look
            dead. Reloading refetches the document, so a stale build id is
            replaced rather than retried. */}
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-[6px] bg-gold px-[22px] py-[11px] text-[14px] font-medium text-gold-on transition-colors hover:bg-gold-hi"
        >
          Try again
        </button>
        {/* A PLAIN ANCHOR, NOT <Link>. The browser navigates without asking the
            router, which is the one mechanism on this page guaranteed to still
            work. Client routing is exactly what is broken when a reader arrives
            here, and prefetching a route from a stale build cannot help. */}
        <a
          href="/"
          className="rounded-[6px] border border-gold-lo px-[22px] py-[11px] text-[14px] text-bone transition-colors hover:border-gold hover:text-cream"
        >
          Back to explore
        </a>
      </div>
    </main>
  );
}
