"use client";

import {useLayoutEffect, useState} from "react";

/// Must match the key read by the inline script in app/layout.tsx. The two are
/// deliberately not shared through a module: the script is a string that has to
/// run before any bundle loads, so importing a constant into it would only move
/// the duplication somewhere less visible.
const KEY = "ark:theme";

/// Two states, and that is the whole vocabulary. There was a third, "system",
/// which followed prefers-color-scheme until an explicit choice was made; it is
/// gone on purpose. Dark is not this site's fallback, it is its design, and
/// handing the opening impression to the visitor's OS setting meant half of
/// them met a light-mode brand nobody had art-directed. Light is now something
/// you ask for.
type Pref = "light" | "dark";

const NEXT: Record<Pref, Pref> = {dark: "light", light: "dark"};

const LABEL: Record<Pref, string> = {light: "Light", dark: "Dark"};

/// 20x20 in the same viewBox at the same 1.6 stroke as the hamburger beside it,
/// so the two states are interchangeable inside a fixed 44px box and swapping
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
};

/// Every read is wrapped, and the wrap covers the property access rather than
/// just the call: Safari in private mode can throw on touching
/// window.localStorage at all. An unreadable store reads as "dark", which is
/// the same answer a first-time visitor gets, so a locked-down browser loses
/// the memory of the choice and nothing else.
/// 🔴 LIGHT IS THE DEFAULT, SO THE STORED VALUE THIS ASKS ABOUT IS "dark".
/// It reads the OPT-OUT, not the opt-in, and it has to match the inline script
/// in app/layout.tsx exactly - that script is what paints the first frame, and
/// a toggle that disagreed with it would show the moon while the page rendered
/// light. Both ask the same question of the same key.
function readPref(): Pref {
  try {
    return window.localStorage.getItem(KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

/// "dark" is WRITTEN rather than stored as an absent key. Nothing reads it —
/// the head script only asks whether the value is exactly "light" — but a
/// visitor who switches to light and back has made two explicit choices, and a
/// store that records the second one is easier to reason about from devtools
/// than one that erases it.
function writePref(p: Pref) {
  try {
    window.localStorage.setItem(KEY, p);
  } catch {
    // Storage refused the write. The theme still changes for this session; it
    // just will not survive a reload. A colour preference is never worth taking
    // the page down for.
  }
}

/// Writes the attribute the palette hangs off. Only ever ADDS data-theme="light"
/// or REMOVES the attribute: LIGHT is the absence of it, and stamping
/// data-theme="light" would quietly make the contract's "an unknown or missing
/// theme is light" a statement about a value that now exists.
///
/// 🔴 THE SIDES SWAPPED WHEN LIGHT BECAME THE DEFAULT, and the attribute has
/// to follow the CSS rather than the other way round: light is the bare `:root`
/// block because that is what the server paints before any script runs, so the
/// only thing worth stamping is the opt-out.
function paint(p: Pref) {
  if (p === "dark") document.documentElement.setAttribute("data-theme", "dark");
  else document.documentElement.removeAttribute("data-theme");
}

/**
 * Theme control, in the order the states arrive:
 *
 *   head script     reads storage and sets the attribute during HTML parsing,
 *                   so the ground is already the right colour at the first
 *                   paint. Nothing below runs that early.
 *   server render   pref is "dark", because that is the default and therefore
 *                   the most likely truth. The server cannot read localStorage,
 *                   so a lazy initialiser that did would be a mismatch.
 *   hydration       identical output to the server. No warning.
 *   layout effect   storage is read for the first time and the glyph settles,
 *                   before paint. A visitor with light stored sees the icon
 *                   correct itself; the PAGE never changes colour, which is the
 *                   flash that was worth preventing.
 */
export function ThemeToggle() {
  const [pref, setPref] = useState<Pref>("dark");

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
      // 20px glyph centred in it. Same box for both states means the row does
      // not reflow when the icon changes.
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
