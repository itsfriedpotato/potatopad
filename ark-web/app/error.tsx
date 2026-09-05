"use client";

import Link from "next/link";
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
export default function Error({
  error,
  reset,
}: {
  error: Error & {digest?: string};
  reset: () => void;
}) {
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
        <button
          onClick={reset}
          className="rounded-[6px] bg-gold px-[22px] py-[11px] text-[14px] font-medium text-gold-on transition-colors hover:bg-gold-hi"
        >
          Try again
        </button>
        <Link
          href="/"
          className="rounded-[6px] border border-gold-lo px-[22px] py-[11px] text-[14px] text-bone transition-colors hover:border-gold hover:text-cream"
        >
          Back to the board
        </Link>
      </div>
    </main>
  );
}
