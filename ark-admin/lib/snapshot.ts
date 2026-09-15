import {networkGas, rpcHealth} from "./checks/chain";
import {keeperGas} from "./checks/keepers";
import {newListings} from "./checks/listings";
import {argusRevenue} from "./checks/revenue";
import {cloudflareActivity, frontEndLive, launchPath} from "./checks/site";
import {splitterHealth} from "./checks/splitters";
import {LEVEL_ORDER, type Check, type Snapshot} from "./types";

/// Run everything, and let no single check take the panel down with it.
///
/// 🔴 EVERY CHECK IS SETTLED INDEPENDENTLY. `Promise.all` rejects on the first
/// failure and would throw away six good answers because the seventh had a bad
/// minute - which is the opposite of what a monitor is for. `allSettled` keeps
/// the good ones and turns the broken one into an `unread` row, so a panel with
/// one failing probe still tells the operator about the other six.
///
/// They run CONCURRENTLY, and that is a deliberate exception to the site's rule
/// about not fanning out at rpc.arc-scan.org. There are under ten of them, they
/// are spread across different endpoints by the fallback, and a monitor that
/// takes forty seconds to answer is a monitor nobody opens.
export async function runChecks(): Promise<Snapshot> {
  const startedMs = Date.now();
  const at = startedMs;

  const tasks: Promise<Check | Check[]>[] = [
    rpcHealth(at),
    launchPath(at),
    frontEndLive(at),
    networkGas(at),
    keeperGas(at),
    splitterHealth(at),
    cloudflareActivity(at),
    argusRevenue(at),
    newListings(at),
  ];

  const settled = await Promise.allSettled(tasks);
  const checks: Check[] = [];
  for (const [i, s] of settled.entries()) {
    if (s.status === "fulfilled") {
      checks.push(...(Array.isArray(s.value) ? s.value : [s.value]));
      continue;
    }
    /// A check that threw is a bug in the check, not a healthy system. It is
    /// reported as unread with the reason rather than dropped, because a row
    /// that silently vanishes reads as a row that passed.
    checks.push({
      id: `failed-${i}`,
      label: "A check crashed",
      group: "chain",
      level: "unread",
      value: null,
      detail: `This check threw instead of answering: ${String(
        (s.reason as Error)?.message ?? s.reason
      ).slice(0, 200)}`,
      atMs: at,
    });
  }

  checks.sort(
    (a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || a.label.localeCompare(b.label)
  );

  return {checks, fatal: null, startedMs, finishedMs: Date.now()};
}

/// What the email digest leads with, and what the page title shows.
export function headline(s: Snapshot): string {
  const bad = s.checks.filter((c) => c.level === "alert");
  const unread = s.checks.filter((c) => c.level === "unread");
  const warn = s.checks.filter((c) => c.level === "warn");
  if (bad.length > 0) return `${bad.length} ALERT: ${bad.map((c) => c.label).join(", ")}`;
  if (unread.length > 0) return `${unread.length} unread: ${unread.map((c) => c.label).join(", ")}`;
  if (warn.length > 0) return `${warn.length} warning: ${warn.map((c) => c.label).join(", ")}`;
  return "All clear";
}
