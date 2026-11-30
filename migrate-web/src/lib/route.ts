/**
 * The page's three routes, by a path test (no router library): "/" the start screen, "/m/<address>" one migration's page, "/team" the
 * read-only team view (kept, and linked from nowhere in the holder app). A path names only a migration this build was configured with:
 * an address from a URL is never read from the chain, it only picks an entry of the configured list. Anything else is the start screen.
 * A static host must serve index.html for /m/* and /team.
 */
import type { MigrationEntry } from "./migrations";

export type Route = { kind: "start" } | { kind: "migration"; entry: MigrationEntry } | { kind: "team" };

export function parseRoute(pathname: string, migrations: readonly MigrationEntry[]): Route {
  const path = pathname.replace(/\/+$/, "");
  if (path === "/team") return { kind: "team" };
  const m = /^\/m\/(0x[0-9a-fA-F]{40})$/.exec(path);
  if (m) {
    const wanted = m[1].toLowerCase();
    const entry = migrations.find((e) => e.address.toLowerCase() === wanted);
    if (entry) return { kind: "migration", entry };
  }
  return { kind: "start" };
}

/** The canonical path of a migration's page: its checksummed address. */
export const migrationPath = (entry: Pick<MigrationEntry, "address">) => `/m/${entry.address}`;
export const START_PATH = "/";

/**
 * A screen change made inside the page (a row opened, the back link) removes the link that held the keyboard's focus. The screen that
 * comes next asks once whether it was arrived at that way, and if so puts focus on its own heading, so Tab goes on from there and a
 * screen reader says where it is. A first load, a reload and a typed address are not arrivals: the browser places focus itself.
 */
let arrived = false;
export function markArrival(): void {
  arrived = true;
}
export function takeArrival(): boolean {
  const was = arrived;
  arrived = false;
  return was;
}

/** Go to a path of this page without a reload, and tell every listener. */
export function navigate(path: string): void {
  markArrival();
  if (window.location.pathname !== path) window.history.pushState(null, "", path);
  window.dispatchEvent(new Event("popstate"));
  window.scrollTo(0, 0);
}

/** Calls `listener` whenever the path changes (back, forward, or navigate). Returns the unsubscribe. */
export function onRouteChange(listener: () => void): () => void {
  window.addEventListener("popstate", listener);
  return () => window.removeEventListener("popstate", listener);
}
