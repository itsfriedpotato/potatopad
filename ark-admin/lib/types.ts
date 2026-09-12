/// What a monitor is allowed to say, and the one state most dashboards omit.
///
/// 🔴 THREE STATES, BECAUSE THE THIRD IS THE ONE THAT BIT US. On 2026-09-12 the
/// pad could not launch a token for 10.7 hours and nobody knew until a creator
/// sent a screenshot. The failure was quiet in a specific way: the primary RPC
/// was over quota and refusing `eth_call` while still answering cheap methods,
/// so every surface that asked it a cheap question looked healthy.
///
/// A monitor that renders a green light when it could not complete its check is
/// worse than no monitor, because it actively asserts the thing is fine. So a
/// check returns `unread` when it could not find out, and `unread` is an ALARM
/// on this panel rather than a blank. "I cannot see" is information.
///
/// This matters more here than it would elsewhere: this panel reads through the
/// SAME RPC configuration as the site, by choice. That means a shared quota wall
/// blinds the monitor at precisely the moment it is needed. It cannot be allowed
/// to go quiet when that happens, so it says so loudly instead.
export type Level = "ok" | "warn" | "alert" | "unread";

export type Check = {
  /// Stable machine name. Used as the React key and in the alert dedupe, so it
  /// must not change when the label is reworded.
  id: string;
  /// What a human calls this row.
  label: string;
  /// Which of the operator's concerns this belongs under, for grouping.
  group: "chain" | "keepers" | "splitters" | "site" | "quotes";
  level: Level;
  /// The headline value, already formatted. Never a bare zero for an unknown:
  /// see {Level}. Null renders as a dash.
  value: string | null;
  /// One sentence a person can act on. For `alert` this should say what to DO,
  /// not restate the level.
  detail: string;
  /// Filled ONLY when the panel has a concrete transaction for the operator to
  /// sign elsewhere. The panel holds no key and sends nothing: see lib/auth.ts.
  action?: PreparedAction;
  /// 🔴 SHOWN ON THE PANEL, NEVER SENT TO A PHONE. Some rows are `unread` for a
  /// reason that is not a failure: Cloudflare has no token yet, the gas baseline
  /// is still filling. Those are SETUP states. They belong on the board so the
  /// gap is visible, and they must never buzz, because an alert you cannot act
  /// on at 3am is the one that teaches you to ignore the next one.
  ///
  /// The distinction this draws is between "I tried and could not find out",
  /// which is an incident, and "you have not told me how to look", which is a
  /// task. The first alerts. The second waits on the panel.
  quiet?: boolean;
  /// When this check last completed, ms since epoch. A stale timestamp with a
  /// green light is its own tell, so the UI shows it.
  atMs: number;
};

/// A transaction the operator may want to send, prepared but NEVER sent.
///
/// 🔴 THE PANEL HOLDS NO PRIVATE KEY, AND THIS TYPE IS WHY IT DOES NOT NEED ONE.
/// Revoking a quote is `onlyAdmin` on the Portal and the admin is the Safe, so
/// the panel could not send it without a Safe signer anyway. Rather than reach
/// for one, it renders the exact calldata and the operator signs in the Safe.
/// A password-gated web panel that can de-list a quote is a panel whose password
/// can break every launch built on that quote.
///
/// Calldata is given as custom hex on purpose. An ABI form invites a UI to
/// re-encode it, and a re-encode is where an argument silently changes.
export type PreparedAction = {
  why: string;
  to: `0x${string}`;
  /// Always "0" here. Present so the operator can paste all three fields.
  value: string;
  data: `0x${string}`;
  /// A shell one-liner for the same thing, for an operator who would rather not
  /// use the Safe UI. Never contains a key.
  cli?: string;
};

/// The whole panel in one payload, so the UI has a single loading state and the
/// page cannot render half-fresh.
export type Snapshot = {
  checks: Check[];
  /// Set when the run itself could not be completed, as opposed to individual
  /// checks failing. The UI banners this rather than showing an empty board.
  fatal: string | null;
  startedMs: number;
  finishedMs: number;
};

/// Worst-first, so the rows that need a human sort to the top on their own.
export const LEVEL_ORDER: Record<Level, number> = {
  alert: 0,
  unread: 1,
  warn: 2,
  ok: 3,
};

export function worst(levels: readonly Level[]): Level {
  let out: Level = "ok";
  for (const l of levels) if (LEVEL_ORDER[l] < LEVEL_ORDER[out]) out = l;
  return out;
}
