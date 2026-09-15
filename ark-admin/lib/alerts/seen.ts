import {existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";

/// When this panel FIRST saw each listing, so it never announces one twice.
///
/// 🔴 IT STORES A TIME, NOT A FLAG, AND THAT IS WHAT MAKES IT WORK. A plain
/// "already seen" boolean cannot be written at the right moment. Write it on the
/// first observation and the row falls silent before the two-consecutive-ticks
/// damping in lib/alerts/telegram.ts has had its second tick, so the alert never
/// goes out at all. Write it only after a successful send and a person opening
/// the panel - which runs the same check - consumes the alert instead.
///
/// A first-seen TIMESTAMP has neither problem. The row stays loud for a short
/// announce period after first observation, which is long enough for the damping
/// to fire, and goes quiet afterwards. A restart that reloads the timestamp
/// finds the period already expired and stays quiet, which is precisely the
/// re-announcement this exists to prevent.
///
/// 🔴 TWO GUARDS, AND THE FIRST ONE IS THE IMPORTANT ONE. The primary defence is
/// NOT this file: it is the age window in lib/checks/listings.ts, which makes
/// anything older than 45 minutes of chain time permanently unalertable. That
/// holds whether or not anything here persists, and bounds a cold start to one
/// window rather than the whole chain.
///
/// 🔴 AND THIS DOES NOT CLOSE THE GAP BY ITSELF. Railway gives a service an
/// EPHEMERAL filesystem unless a volume is attached. With no volume this
/// survives a crash restart inside the same container
/// (`restartPolicyType: ON_FAILURE` in railway.json) and does NOT survive a
/// redeploy or a host move. With a volume mounted and `ALERT_STATE_DIR` pointed
/// at it, it survives both. {seenStatus} reports which of the two it is in, and
/// the panel prints that sentence, so the limitation is visible rather than
/// assumed away.

const MAX = 5_000;

type Row = {id: string; at: number};

/// Insertion-ordered, so trimming drops the oldest. Ids are pool identities,
/// which never recur, so the cap is a leak guard rather than a policy.
let rows: Row[] = [];
let index = new Map<string, number>();
let loaded = false;
let file: string | null = null;
let writable = false;
let why = "";

function load(): void {
  if (loaded) return;
  loaded = true;
  const dir = process.env.ALERT_STATE_DIR;
  if (!dir) {
    why =
      "ALERT_STATE_DIR is not set, so this is memory only and a redeploy forgets what it announced";
    return;
  }
  file = join(dir, "seen-listings.json");
  try {
    mkdirSync(dirname(file), {recursive: true});
    if (existsSync(file)) {
      const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
      if (Array.isArray(parsed)) {
        rows = parsed
          .filter(
            (v): v is Row =>
              !!v && typeof (v as Row).id === "string" && Number.isFinite((v as Row).at)
          )
          .slice(-MAX);
        index = new Map(rows.map((r) => [r.id, r.at]));
      }
    }
    /// Prove it is writable NOW rather than discovering at the first listing
    /// that the volume is read only. A store that silently cannot write is the
    /// same failure as no store, reported as success.
    writeFileSync(`${file}.probe`, "1");
    writable = true;
    why = `persisted at ${file}`;
  } catch (e) {
    writable = false;
    why = `could not use ${file}: ${(e as Error)?.message?.slice(0, 120)}`;
  }
}

function flush(): void {
  if (!file || !writable) return;
  try {
    /// Write then rename, so a crash mid-write cannot leave a truncated file
    /// that parses as empty and re-announces everything.
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(rows));
    renameSync(tmp, file);
  } catch {
    /// Never throw. Failing to remember is a reason to alert twice, not a reason
    /// to take the snapshot down.
    writable = false;
  }
}

/// Read the recorded first-seen times WITHOUT recording anything.
///
/// 🔴 NEEDED BECAUSE STARTING THE CLOCK IS A COMMITMENT. A listing whose clock
/// starts but which is never actually announced - because it fell outside the
/// per-tick announcement budget - expires unannounced and is lost forever. So
/// the caller has to be able to ask "which of these are already running" before
/// deciding which new ones it can afford to start this tick.
export function peekFirstSeen(ids: readonly string[]): Map<string, number> {
  load();
  const out = new Map<string, number>();
  for (const id of ids) {
    const at = index.get(id);
    if (at !== undefined) out.set(id, at);
  }
  return out;
}

/// Record any id not already known as first seen at `nowMs`, and return the
/// first-seen time of every id passed in.
export function noteFirstSeen(ids: readonly string[], nowMs: number): Map<string, number> {
  load();
  let added = false;
  const out = new Map<string, number>();
  for (const id of ids) {
    const known = index.get(id);
    if (known === undefined) {
      index.set(id, nowMs);
      rows.push({id, at: nowMs});
      added = true;
      out.set(id, nowMs);
    } else {
      out.set(id, known);
    }
  }
  if (added) {
    while (rows.length > MAX) {
      const dropped = rows.shift();
      if (dropped) index.delete(dropped.id);
    }
    flush();
  }
  return out;
}

/// One sentence for the panel about where this state lives, so an operator can
/// see from the page whether a redeploy will forget.
export function seenStatus(): {durable: boolean; why: string; count: number} {
  load();
  return {durable: writable, why, count: rows.length};
}

/// Tests only.
export function resetSeen(): void {
  rows = [];
  index = new Map();
  loaded = false;
  file = null;
  writable = false;
  why = "";
}
