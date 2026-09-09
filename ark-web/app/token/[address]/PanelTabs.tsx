import Link from "next/link";
import {mergeParams, type TokenParams} from "@/lib/tokenParams";

/// The three panels under the chart, and the only thing that decides which is
/// rendered.
///
/// 🔴 WHY THESE ARE LINKS AND NOT A CLIENT TAB CONTROL. Same argument
/// `ChartRange` makes in its own header, for the same reason: the trades table
/// is a multi-page `eth_getLogs` walk over one pool's Swap logs, decoded with
/// the pool's address, its orientation and its decimals. Making the tabs client
/// state would mean shipping that walk - or its whole output - to the browser to
/// obtain a table the server can already render. As links the panel lives in the
/// URL, which makes `?tab=fees` shareable and reloadable, and lets the page
/// cache serve two visitors asking for the same panel.
///
/// 🔴 `nav` + `aria-current`, DELIBERATELY NOT `role="tablist"`. A tablist
/// promises the panel swaps in place; these navigate, and the page re-renders on
/// the server. Announcing "tab, 1 of 3, selected" would describe an interaction
/// that does not happen here. `<nav>` with `aria-current="page"` says "Trades,
/// current page", which is both informative and true. This is a considered
/// divergence from `ChartRange`'s radiogroup - that one really is one setting
/// with three values and never leaves the page - not an oversight.
///
/// `scroll={false}` because the panel sits mid-page: without it, choosing a tab
/// answers by throwing the reader back to the header they scrolled past.
///
/// `prefetch={false}` because hovering a tab must not speculatively fire a
/// twenty-page chain walk. Next prefetches on hover by default, which for an
/// ordinary route is free and here is a real cost paid on a gesture the reader
/// never completed.
export const PANELS = [
  {key: "trades", label: "Trades"},
  {key: "taxes", label: "Taxes"},
  {key: "fees", label: "Fees"},
] as const;

export type PanelKey = (typeof PANELS)[number]["key"];

/// Anything else in the URL reads as `trades`, including nothing at all. A URL
/// parameter's value is whatever a visitor typed, so this falls back rather than
/// throwing - the same rule `rangeFor` follows for `?range=`.
export function panelFor(raw: string | undefined): PanelKey {
  return PANELS.some((p) => p.key === raw) ? (raw as PanelKey) : "trades";
}

export function PanelTabs({current, query}: {current: PanelKey; query: TokenParams}) {
  return (
    <nav
      aria-label="Token panels"
      className="flex items-center gap-1 rounded-[6px] bg-[var(--surface-2)] p-1"
    >
      {PANELS.map((p) => {
        const on = p.key === current;
        return (
          <Link
            key={p.key}
            // 🔴 `page` IS CLEARED ON EVERY TAB CHANGE, and that is the whole
            // reason the patch type distinguishes null from undefined. It is the
            // trades slice; carried into Taxes it indexes nothing, and carried
            // BACK it lands the reader on page 3 of a table they last saw ten
            // minutes ago rather than on the newest trades they came for.
            href={mergeParams(query, {tab: p.key, page: null})}
            scroll={false}
            prefetch={false}
            aria-current={on ? "page" : undefined}
            className={`rounded-[4px] px-3 py-1.5 text-[12px] uppercase tracking-[0.07em] transition-colors duration-150 ${
              on
                ? "bg-gold-lo text-gold-hi"
                : "text-muted hover:text-bone"
            }`}
          >
            {p.label}
          </Link>
        );
      })}
    </nav>
  );
}
