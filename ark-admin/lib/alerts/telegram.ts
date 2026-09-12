import type {Check, Level, Snapshot} from "../types";

/// Telegram alerts.
///
/// 🔴 IT FIRES ON CHANGES, NOT ON STATE, AND THAT IS THE WHOLE DESIGN. A monitor
/// that messages every five minutes while something is broken is a monitor that
/// gets muted before lunch, and a muted alerter is worse than none because it
/// reads as coverage. So a row has to CHANGE level to be worth a message: once
/// when it breaks, once when it recovers, and nothing in between however long it
/// stays broken.
///
/// The daily heartbeat exists for the same reason from the other direction. If
/// the bot only ever speaks when something is wrong, silence is ambiguous: it
/// means either all-clear or the alerter itself is dead. One message a day makes
/// silence mean something.

/* -------------------------------------------------------------- what sends -- */

/// 🔴 REVENUE IS NEVER ALERTED, BY INSTRUCTION AND BY SENSE. The operator asked
/// for alerts on "other stuff, not fee related", and it is the right call: money
/// arriving is information, not an incident, and a bot that pings about takings
/// teaches everyone to swipe the notification away - including the one that says
/// nobody can launch. Fees are on the panel, where you go to look. They are not
/// on the phone, which is for things that need a person.
const NEVER_ALERT = new Set(["revenue"]);

export function notifiable(c: Check): boolean {
  if (NEVER_ALERT.has(c.id)) return false;
  /// The group, too, so a fee row added later is silent by default rather than
  /// noisy until somebody remembers this list.
  return c.group !== "quotes" || c.id !== "revenue";
}

/// Only these levels are worth a phone buzzing. `warn` deliberately does not
/// send: it is the level for "thinner margin than it looks", which is a thing to
/// notice on the panel and not a thing to wake up for.
const LOUD: Level[] = ["alert", "unread"];

/* ------------------------------------------------------------------ state -- */

/// Last level seen per check id.
///
/// In memory, so a restart forgets. That is handled rather than ignored: see
/// {diff}, which treats a cold start as "report anything currently loud" instead
/// of either spamming everything or silently swallowing a live incident.
const lastLevel = new Map<string, Level>();
let started = false;
let lastHeartbeatMs = 0;

export function resetAlertState(): void {
  lastLevel.clear();
  started = false;
  lastHeartbeatMs = 0;
}

export type Change = {check: Check; from: Level | null; to: Level};

/// What changed since the previous run, filtered to things worth sending.
export function diff(snap: Snapshot): {broke: Change[]; fixed: Change[]} {
  const broke: Change[] = [];
  const fixed: Change[] = [];

  for (const c of snap.checks) {
    if (!notifiable(c)) continue;
    const prev = lastLevel.get(c.id) ?? null;
    lastLevel.set(c.id, c.level);

    const wasLoud = prev !== null && LOUD.includes(prev);
    const isLoud = LOUD.includes(c.level);

    /// 🔴 A COLD START REPORTS WHAT IS ALREADY BROKEN. With no previous level
    /// the naive rule is "no change, say nothing", which means a panel that
    /// restarts during an incident goes quiet for the rest of it. The first run
    /// therefore treats a loud row as news. It is the one case where the alerter
    /// repeats itself, and repeating an active incident after a restart is the
    /// right side to err on.
    if (!started) {
      if (isLoud) broke.push({check: c, from: null, to: c.level});
      continue;
    }

    if (isLoud && !wasLoud) broke.push({check: c, from: prev, to: c.level});
    else if (!isLoud && wasLoud) fixed.push({check: c, from: prev, to: c.level});
  }

  started = true;
  return {broke, fixed};
}

/// Whether a daily all-clear is due. Only sent when nothing is loud: a heartbeat
/// during an incident would just be noise on top of the alert that already went.
export function heartbeatDue(nowMs: number, anyLoud: boolean): boolean {
  if (anyLoud) return false;
  if (nowMs - lastHeartbeatMs < 24 * 60 * 60 * 1000) return false;
  lastHeartbeatMs = nowMs;
  return true;
}

/* ------------------------------------------------------------------- send -- */

const ICON: Record<Level, string> = {alert: "\u{1F534}", unread: "\u{1F7E3}", warn: "\u{1F7E1}", ok: "\u{1F7E2}"};

/// Telegram's HTML mode, so an address or a revert string cannot close a tag and
/// break the message. Only these five characters matter.
function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatBroke(changes: readonly Change[], panelUrl: string): string {
  const lines = changes.map(
    (c) =>
      `${ICON[c.to]} <b>${esc(c.check.label)}</b>${c.check.value ? ` — ${esc(c.check.value)}` : ""}\n${esc(
        c.check.detail
      )}`
  );
  return `<b>Argus</b>\n\n${lines.join("\n\n")}\n\n<a href="${esc(panelUrl)}">Open the panel</a>`;
}

export function formatFixed(changes: readonly Change[]): string {
  return `<b>Argus: recovered</b>\n\n${changes
    .map((c) => `${ICON[c.to]} <b>${esc(c.check.label)}</b>${c.check.value ? ` — ${esc(c.check.value)}` : ""}`)
    .join("\n")}`;
}

export type SendResult = {ok: boolean; why?: string};

/// Post to Telegram. Never throws: an alerter that crashes the snapshot it is
/// reporting on has made the outage worse.
export async function send(text: string): Promise<SendResult> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) return {ok: false, why: "TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is not set"};
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: {"content-type": "application/json"},
      body: JSON.stringify({
        chat_id: chat,
        text,
        parse_mode: "HTML",
        /// The panel link is the only link; a preview card of it adds nothing
        /// and pushes the actual alert off a phone screen.
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      return {ok: false, why: `Telegram answered ${res.status}: ${body.slice(0, 160)}`};
    }
    return {ok: true};
  } catch (e) {
    return {ok: false, why: (e as Error)?.message?.slice(0, 160) ?? "send failed"};
  }
}

/// One pass: diff, send what changed, and maybe a heartbeat.
export async function notify(snap: Snapshot, panelUrl: string): Promise<void> {
  const {broke, fixed} = diff(snap);
  const anyLoud = snap.checks.some((c) => notifiable(c) && LOUD.includes(c.level));

  if (broke.length > 0) await send(formatBroke(broke, panelUrl));
  if (fixed.length > 0) await send(formatFixed(fixed));
  if (heartbeatDue(Date.now(), anyLoud)) {
    await send(`\u{1F7E2} <b>Argus: all clear</b>\nEvery check passing. Daily heartbeat.`);
  }
}
