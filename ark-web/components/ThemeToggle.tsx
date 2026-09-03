"use client";

import {useEffect, useLayoutEffect, useState} from "react";

/// Must match the key read by the inline script in app/layout.tsx. The two are
/// deliberately not shared through a module: the script is a string that has to
/// run before any bundle loads, so importing a constant into it would only move
/// the duplication somewhere less visible.
const KEY = "ark:theme";

/// Three preferences, and the third is the absence of the other two. "system" is
/// stored by REMOVING the key rather than by writing the word, because the head
/// script treats missing, unknown and garbage identically as "follow the OS".
/// Keeping the stored vocabulary down to the two explicit choices means the
/// script and this component cannot drift over what a third value would mean.
type Pref = "light" | "dark" | "system";

/// The only place prefers-color-scheme is consulted. The theme contract forbids
/// it as a CSS selector, because dark has to work with no attribute at all for
/// the server's HTML to be correct before any script runs, so the OS preference
/// is resolved in JS and written back out as the attribute instead.
const SYSTEM_LIGHT = "(prefers-color-scheme: light)";

/// system -> light -> dark -> system. System sits at the end rather than between
/// the two explicit choices, so someone comparing light against dark does not
/// pass through a state whose answer is "whichever the OS says" on the way.
const NEXT: Record<Pref, Pref> = {system: "light", light: "dark", dark: "system"};

const LABEL: Record<Pref, string> = {system: "System", light: "Light", dark: "Dark"};

/// 20x20 in the same viewBox at the same 1.6 stroke as the hamburger beside it,
/// so the three states are interchangeable inside a fixed 44px box and swapping
/// one for another cannot move the nav by a pixel.
const ICON: Record<Pref, React.ReactElement> = {
  light: (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle cx="10" cy="10" r="3.4" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M10 1.6v2.2M10 16.2v2.2M18.4 10h-2.2M3.8 10H1.6M15.94 4.06l-1.56 1.56M5.62 14.38l-1.56 1.56M15.94 15.94l-1.56-1.56M5.62 5.62L4.06 4.06"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  ),
  dark: (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path
        d="M16.6 12.3A7 7 0 017.7 3.4a7 7 0 108.9 8.9z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  ),
  system: (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <rect x="2.2" y="3.4" width="15.6" height="10.2" rx="1.6" stroke="currentColor" strokeWidth="1.6" />
      <path d="M7 17h6M10 13.6V17" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  ),
};

/// Every read is wrapped, and the wrap covers the property access rather than
/// just the call: Safari in private mode can throw on touching
/// window.localStorage at all. An unreadable store reads as "system", which is
/// the same answer a first-time visitor gets, so a locked-down browser loses the
/// memory of the choice and nothing else.
function readPref(): Pref {
  try {
    const v = window.localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

function writePref(p: Pref) {
  try {
    if (p === "system") window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, p);
  } catch {
    // Storage refused the write. The theme still changes for this session; it
    // just will not survive a reload. A colour preference is never worth taking
    // the page down for.
  }
}

/// Writes the attribute the palette hangs off. Only ever ADDS data-theme="light"
/// or REMOVES the attribute: dark is the absence of it, and stamping
/// data-theme="dark" would quietly make the contract's "an unknown or missing
/// theme is dark" a statement about a value that now exists.
function paint(p: Pref) {
  const light = p === "light" || (p !== "dark" && window.matchMedia(SYSTEM_LIGHT).matches);
  if (light) document.documentElement.setAttribute("data-theme", "light");
  else document.documentElement.removeAttribute("data-theme");
}

/**
 * Theme control, in the order the states arrive:
 *
 *   head script     resolves stored-or-OS and sets the attribute during HTML
 *                   parsing, so the ground is already the right colour at the
 *                   first paint. Nothing below runs that early.
 *   server render   pref is "system", because that is the default and therefore
 *                   the most likely truth. The server cannot read localStorage,
 *                   so a lazy initialiser that did would be a mismatch.
 *   hydration       identical output to the server. No warning.
 *   layout effect   storage is read for the first time and the glyph settles,
 *                   before paint. A visitor with an explicit choice stored sees
 *                   the icon correct itself; the PAGE never changes colour,
 *                   which is the flash that was worth preventing.
 */
export function ThemeToggle() {
  const [pref, setPref] = useState<Pref>("system");

  useLayoutEffect(() => {
    const stored = readPref();
    setPref(stored);
    // Re-applied, not merely read. The head script set the attribute during
    // parsing, but React's Strict Mode remount in development resets <html> to
    // the attributes it manages from JSX and drops it, leaving the page dark
    // with "light" in storage. In production this writes what is already there.
    // useLayoutEffect rather than useEffect so the repair lands before a paint.
    paint(stored);
  }, []);

  // Live OS following, which only exists while nothing explicit is stored. The
  // subscription is torn down the moment a choice is made, so an OS flip can
  // never repaint over it.
  useEffect(() => {
    if (pref !== "system") return;
    const mq = window.matchMedia(SYSTEM_LIGHT);
    const onChange = () => paint("system");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [pref]);

  function cycle() {
    const next = NEXT[pref];
    setPref(next);
    writePref(next);
    paint(next);
  }

  return (
    <button
      type="button"
      onClick={cycle}
      title={`Theme: ${LABEL[pref]}`}
      aria-label={`Theme: ${LABEL[pref]}. Switch to ${LABEL[NEXT[pref]]}.`}
      // The hamburger's box, exactly: 44px square for the touch target, with the
      // 20px glyph centred in it. Same box for all three states means the row
      // does not reflow when the icon changes.
      className="grid h-11 w-11 shrink-0 place-items-center rounded-[6px] text-muted transition-colors hover:text-bone
        focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
    >
      {ICON[pref]}
      {/* The name on the button is only read out when focus arrives, and here the
          state changes under a focus that is already sitting on it. The live
          region is the part that actually says the new theme out loud at the
          moment of the press. aria-label wins the name computation, so this text
          is announced without also being spoken as part of the label. */}
      <span aria-live="polite" className="sr-only">{`Theme: ${LABEL[pref]}`}</span>
    </button>
  );
}
