/**
 * THE SECTIONS OF A PROFILE, AND WHICH ONE IS SHOWING.
 *
 * Pure, no React, no client boundary, so the server can pick a panel and the
 * browser can switch between them without two lists that drift. Same split
 * app/token/[address]/PanelTabs.tsx makes for the token page, and for the same
 * reason: the KEYS are a fact about the URL and belong somewhere both halves can
 * import.
 *
 * 🔴 TWO PANELS, NOT FOUR, AND THAT IS THE WHOLE DESIGN DECISION IN THIS FILE.
 * The reference this was modelled on carries Positions / History / Activity /
 * Launches. History and Activity need a ledger index that does not exist on Arc:
 * there is no indexer, and a log replay tops out around seven days. Shipping
 * them would mean two tabs that open onto nothing.
 *
 * An empty tab is worse than a missing one, and worse in a specific way rather
 * than just untidy. A missing tab says we do not offer that. An empty tab says
 * we looked and there is nothing, which is a claim about the reader's own
 * history that we are in no position to make: their trades are on chain, they
 * happened, and we simply cannot see them. The same argument the board makes by
 * saying "Traders" rather than "Holders", and the same one that keeps an
 * unreadable balance printing "Unread" instead of "$0.00".
 *
 * So the list grows when the data does. Adding an entry here is what puts a tab
 * on the page, and it should be added on the day something can be rendered
 * inside it and not before.
 */

/// The panels, in the order they are drawn.
///
/// `positions` is first because it is what the page is for: somebody arriving at
/// their own profile is asking what they hold. Launches is second because most
/// wallets have none and a tab that is usually empty should not be the landing
/// one.
export const PROFILE_PANELS = [
  {key: "positions", label: "Positions"},
  {key: "launches", label: "Launches"},
] as const;

export type ProfilePanelKey = (typeof PROFILE_PANELS)[number]["key"];

/// The query parameter that carries it. One word, because it sits in a URL a
/// person may paste to somebody else.
export const PANEL_PARAM = "tab";

/**
 * Which panel a URL is asking for.
 *
 * ANYTHING UNRECOGNISED READS AS `positions`, INCLUDING NOTHING AT ALL. A query
 * parameter is whatever a visitor typed, so this falls back rather than throwing
 * - the same rule `panelFor` follows on the token page. A profile URL with a
 * mangled `?tab=` still renders a profile.
 *
 * Arrays are refused rather than having their first entry taken. `?tab=a&tab=b`
 * is not a request for `a`; it is a malformed request, and guessing which half
 * was meant is how a caller ends up trusting the guess.
 */
export function profilePanelFor(raw: string | string[] | undefined): ProfilePanelKey {
  if (typeof raw !== "string") return "positions";
  return PROFILE_PANELS.some((p) => p.key === raw) ? (raw as ProfilePanelKey) : "positions";
}

/// The href for one panel, preserving nothing else.
///
/// 🔴 IT DROPS EVERY OTHER PARAMETER ON PURPOSE, AND THE ONE THAT MATTERS IS
/// `?x=`. That parameter is the X connect result and it is a ONE TIME message:
/// carrying it across a tab click would re-announce "X connected." every time
/// somebody changed panel, long after the round trip that earned it. A tab
/// change is a fresh view of the page, so the transient banner does not come
/// with it.
export function panelHref(handle: string, key: ProfilePanelKey): string {
  const base = `/u/${encodeURIComponent(handle)}`;
  return key === "positions" ? base : `${base}?${PANEL_PARAM}=${key}`;
}
