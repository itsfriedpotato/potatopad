"use client";

import {useState} from "react";
import Link from "next/link";

import {mergeParams, type TokenParams} from "@/lib/tokenParams";
import {PANELS, type PanelKey} from "./PanelTabs";

/**
 * THE THREE PANELS, SWITCHED IN THE BROWSER INSTEAD OF ON THE SERVER.
 *
 * 🔴 WHY THIS EXISTS, AND IT IS A CORRECTION. The tabs shipped as plain links,
 * on the same argument `ChartRange` makes: the trades walk is a multi-page
 * `eth_getLogs` decode and must not be sent to the browser. That argument is
 * still right about the WALK and was wrong about the PANELS. Every tab click was
 * a full server round trip - re-render, re-stream, a visible wait - to reveal
 * markup the server had already produced. The owner's words were "it takes time
 * to load, why is it not smooth", and they were describing the cost of a
 * decision made for a reason that did not apply.
 *
 * What ships to the browser now is the three panels' RENDERED HTML, which is
 * about eight table rows and two small cards. The walk itself still happens on
 * the server, once, and its results are what get rendered. Nothing about the
 * data path changed; only which side of the wire the reveal happens on.
 *
 * 🔴 IT DEGRADES TO THE OLD BEHAVIOUR RATHER THAN BREAKING. The tabs are real
 * `<Link>`s with real hrefs and the server still honours `?tab=`, so without
 * JavaScript a click navigates and the correct panel comes back - exactly what
 * happened before. `preventDefault` only fires when the handler is running,
 * which is to say when the instant path is actually available.
 *
 * THE INACTIVE PANELS USE THE `hidden` ATTRIBUTE, NOT `className="hidden"`.
 * With all three mounted at once the attribute is load-bearing rather than
 * cosmetic: it takes them out of the tab order and out of the accessibility
 * tree, so a keyboard user does not tab into a table nobody is looking at.
 *
 * AND `FeeClaimCard` IS NOW ALWAYS MOUNTED, which is a property the design
 * asked for and the link version could not give: it is a client component whose
 * wallet read is the thing that knows money is waiting, and unmounted it never
 * runs.
 *
 * THE URL IS KEPT IN STEP with `history.replaceState` rather than a router
 * push, so `?tab=fees` stays linkable and reloadable while the Back button still
 * means "the page I came from" rather than "the tab I was last on". Replace
 * rather than push is the same call `ChartRange` documents making in the other
 * direction, decided for the opposite reason: a range is worth a history entry
 * because it costs a walk to get back to, a tab is not because it costs nothing.
 */
export function PanelSwitch({
  initial,
  query,
  trades,
  taxes,
  fees,
}: {
  initial: PanelKey;
  query: TokenParams;
  trades: React.ReactNode;
  taxes: React.ReactNode;
  fees: React.ReactNode;
}) {
  const [tab, setTab] = useState<PanelKey>(initial);
  const bodies: Record<PanelKey, React.ReactNode> = {trades, taxes, fees};

  return (
    <>
      <div className="flex items-center border-b border-line px-6 py-5">
        <nav
          aria-label="Token panels"
          className="flex items-center gap-1 rounded-[6px] bg-[var(--surface-2)] p-1"
        >
          {PANELS.map((p) => {
            const on = p.key === tab;
            return (
              <Link
                key={p.key}
                // `page` is cleared on a tab change for the same reason it was
                // when this navigated: it is the trades slice, and carried into
                // Taxes it indexes nothing.
                href={mergeParams(query, {tab: p.key, page: null})}
                scroll={false}
                prefetch={false}
                aria-current={on ? "page" : undefined}
                onClick={(e) => {
                  // Let the browser do its own thing for a middle click or a
                  // modified click - "open this tab in a new window" is a real
                  // request and swallowing it would be the second time this
                  // component took something away from a link.
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  setTab(p.key);
                  window.history.replaceState(
                    null,
                    "",
                    mergeParams(query, {tab: p.key, page: null}),
                  );
                }}
                className={`rounded-[4px] px-3 py-1.5 text-[12px] uppercase tracking-[0.07em] transition-colors duration-150 ${
                  // 🔴 `bg-gold text-gold-on`, NOT `bg-gold-lo text-gold-hi`.
                  // The first version used the second pair and measured 1.9:1 in
                  // light mode - dark violet ink on a bright violet fill, which
                  // is the state the owner reported as "hard to see". The pair
                  // is legible in DARK, where `gold-hi` is a pale lavender, and
                  // light is the default theme, so it failed where almost every
                  // reader is. `gold-on` is the token that exists for ink on a
                  // gold fill: white on violet at 7.0:1 in light, near-black on
                  // pale violet in dark. It is also what `BoardControls` uses
                  // for this same pill, so the two now agree.
                  //
                  // 🔴 THE INACTIVE HALF WAS `text-muted`, AND IT MEASURED 4.6:1
                  // IN DARK. That passes, and the owner still reported it, which
                  // is the useful part: 4.6 is the floor for BODY text, and this
                  // is 12px uppercase with 0.07em tracking, which WCAG's formula
                  // does not model. Beside a filled 7.1:1 pill it read as
                  // disabled rather than as unselected. The FILL is what marks
                  // the active tab; dimming the others was doing the same job
                  // twice and doing it at the edge of legibility.
                  on ? "bg-gold text-gold-on" : "text-bone hover:opacity-70"
                }`}
              >
                {p.label}
              </Link>
            );
          })}
        </nav>
      </div>

      {PANELS.map((p) => (
        <div key={p.key} hidden={p.key !== tab}>
          {bodies[p.key]}
        </div>
      ))}
    </>
  );
}
