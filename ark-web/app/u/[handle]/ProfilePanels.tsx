"use client";

import {useState} from "react";
import Link from "next/link";

import {PROFILE_PANELS, panelHref, type ProfilePanelKey} from "@/lib/profile/panels";

/**
 * THE TAB BAR, SWITCHING PANELS THAT ARE ALREADY IN THE DOM.
 *
 * 🔴 THIS IS THE CORRECTED SHAPE, AND THE CORRECTION WAS PAID FOR ONCE ALREADY.
 * The token page shipped its tabs as plain links, so every click was a full
 * server round trip to reveal markup the server had produced seconds earlier.
 * The owner's words were "it takes time to load, why is it not smooth". See the
 * docstring on app/token/[address]/PanelSwitch.tsx, which is where that lesson
 * is written down; this file is the same fix applied on the first attempt
 * rather than the second.
 *
 * The panels are rendered on the server, arrive as HTML, and this toggles which
 * one is visible. Nothing about the data path moves to the browser: the chain
 * reads, the fills index and the fold all happen server side exactly as before.
 *
 * 🔴 IT DEGRADES TO NAVIGATION RATHER THAN BREAKING. The tabs are real `<Link>`s
 * with real hrefs and the server still honours `?tab=`, so with JavaScript off
 * or not yet hydrated a click navigates and the right panel comes back.
 * `preventDefault` fires only inside the handler, which is to say only when the
 * instant path is actually available.
 *
 * THE HIDDEN PANEL USES THE `hidden` ATTRIBUTE, NOT `className="hidden"`. With
 * both mounted at once that is load-bearing rather than cosmetic: it takes the
 * inactive panel out of the tab order and out of the accessibility tree, so a
 * keyboard user does not tab through a table nobody is looking at.
 *
 * 🔴 `nav` + `aria-current`, NOT `role="tablist"`. A tablist promises the panel
 * swaps in place and that focus management follows the arrow keys. What happens
 * here is a link that usually swaps in place and sometimes navigates, and
 * announcing "tab, 1 of 2, selected" would describe an interaction this does not
 * implement. Same considered divergence PanelTabs documents.
 */
export function ProfilePanels({
  handle,
  initial,
  positions,
  launches,
}: {
  /// What the URL calls this profile, for the hrefs. The address or the claimed
  /// name, exactly as the visitor arrived by, so a tab click does not silently
  /// rewrite the address bar into the other form.
  handle: string;
  /// The panel the server rendered as visible. The browser starts here so the
  /// first paint and the first frame agree and nothing flashes.
  initial: ProfilePanelKey;
  positions: React.ReactNode;
  launches: React.ReactNode;
}) {
  const [active, setActive] = useState<ProfilePanelKey>(initial);

  return (
    <>
      <nav
        aria-label="Profile sections"
        className="mt-8 flex flex-wrap items-center gap-1 border-b border-line"
      >
        {PROFILE_PANELS.map((p) => {
          const on = p.key === active;
          return (
            <Link
              key={p.key}
              href={panelHref(handle, p.key)}
              scroll={false}
              prefetch={false}
              aria-current={on ? "page" : undefined}
              onClick={(e) => {
                // Modified clicks are the reader asking for a new tab or window,
                // and swallowing them would break a gesture every browser makes
                // a promise about.
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                setActive(p.key);
                // The URL is deliberately NOT rewritten. A history entry per tab
                // click turns Back into a walk through panels rather than a way
                // off the page, and the href is still right for a middle click
                // or a copied link.
              }}
              className={`-mb-px border-b-2 px-4 py-2.5 text-[13px] transition-colors
                focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi
                ${
                  on
                    ? "border-gold text-bone"
                    : "border-transparent text-muted hover:text-bone"
                }`}
            >
              {p.label}
            </Link>
          );
        })}
      </nav>

      <div hidden={active !== "positions"}>{positions}</div>
      <div hidden={active !== "launches"}>{launches}</div>
    </>
  );
}
