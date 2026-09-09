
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

/// 🔴 THE `PanelTabs` COMPONENT THAT LIVED HERE IS GONE, DELIBERATELY.
///
/// It rendered this bar as plain links, so every click was a server round trip
/// to reveal markup the server had already produced - which is what the owner
/// reported as "it takes time to load, why is it not smooth". {PanelSwitch}
/// renders the bar now and toggles panels that are already in the DOM.
///
/// It is DELETED rather than left unused, and that is what this note is for: it
/// carried `bg-gold-lo text-gold-hi` on the active pill, which measures 1.9:1 in
/// light mode - dark violet ink on a bright violet fill - and light is the
/// default theme. A dead component holding a contrast bug is a component
/// somebody copies. The live bar uses `bg-gold text-gold-on`, the pair this
/// codebase already uses for exactly this pill in `components/BoardControls.tsx`.
///
/// What survives here is what has more than one caller: {PANELS}, which
/// {PanelSwitch} maps over, and {panelFor}, which the server page uses to read
/// `?tab=` before the client has run at all.
