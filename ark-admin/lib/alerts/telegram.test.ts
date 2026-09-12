/// Tests for what the bot is allowed to say and how often.
///
/// 🔴 THE POINT OF THESE IS RESTRAINT. Every failure mode here makes the bot
/// noisier, and a noisy alerter gets muted, and a muted alerter is worse than
/// none because it still looks like coverage. So the assertions are mostly about
/// staying quiet: not repeating a standing incident, not alerting on revenue,
/// not alerting on `warn`.
import assert from "node:assert/strict";
import {beforeEach, describe, it} from "node:test";

import {diff, formatBroke, heartbeatDue, isRepeat, notifiable, resetAlertState} from "./telegram";
import type {Check, Level, Snapshot} from "../types";

const check = (id: string, level: Level, extra: Partial<Check> = {}): Check => ({
  id,
  label: id,
  group: "chain",
  level,
  value: null,
  detail: "d",
  atMs: 0,
  ...extra,
});

const snap = (checks: Check[]): Snapshot => ({
  checks,
  fatal: null,
  startedMs: 0,
  finishedMs: 1,
});

beforeEach(() => resetAlertState());

describe("what is allowed to alert", () => {
  it("never alerts on revenue", () => {
    // The operator's instruction, and the right call: money arriving is not an
    // incident, and a bot that pings about takings trains everyone to swipe
    // away the one that says nobody can launch.
    assert.equal(notifiable(check("revenue", "alert", {group: "quotes"})), false);
  });

  it("does alert on everything else", () => {
    for (const id of ["launch-path", "rpc-health", "keeper-fee-keeper", "splitter-carry"]) {
      assert.equal(notifiable(check(id, "alert")), true, id);
    }
  });
});

describe("firing on change, not on state", () => {
  const loud = (id: string, n: number) => {
    let last = {broke: [] as ReturnType<typeof diff>["broke"], fixed: [] as ReturnType<typeof diff>["fixed"]};
    for (let i = 0; i < n; i++) last = diff(snap([check(id, "alert")]));
    return last;
  };

  it("needs TWO consecutive loud ticks before it says anything", () => {
    // 🔴 THE FLAP FIX. A single failed read is a blip, not an incident.
    // rpc.arc-scan.org returns an internal error under load often enough that a
    // check goes unread for one tick and recovers on the next, and the bot
    // announced BOTH halves - a break and a recovery for something that was
    // never wrong. Two ticks costs five minutes on a real outage and removes
    // the entire category.
    const first = diff(snap([check("launch-path", "alert")]));
    assert.equal(first.broke.length, 0, "one tick is a blip, not news");

    const second = diff(snap([check("launch-path", "alert")]));
    assert.equal(second.broke.length, 1, "two in a row is believable");
  });

  it("says nothing at all about a one-tick blip", () => {
    diff(snap([check("splitter-carry", "unread")]));
    const back = diff(snap([check("splitter-carry", "ok")]));
    assert.equal(back.broke.length, 0, "the blip was never announced");
    assert.equal(back.fixed.length, 0, "so there is no recovery to announce either");
  });

  it("stays quiet while a real incident persists", () => {
    loud("launch-path", 2);
    assert.equal(diff(snap([check("launch-path", "alert")])).broke.length, 0);
    assert.equal(diff(snap([check("launch-path", "alert")])).broke.length, 0, "ten hours later, still quiet");
  });

  it("reports the recovery, but only for a break it actually announced", () => {
    loud("launch-path", 2);
    const back = diff(snap([check("launch-path", "ok")]));
    assert.equal(back.fixed.length, 1);
    assert.equal(back.broke.length, 0);
  });

  it("treats unread as loud, because not being able to check is an incident", () => {
    diff(snap([check("rpc-health", "unread")]));
    const d = diff(snap([check("rpc-health", "unread")]));
    assert.equal(d.broke.length, 1);
  });

  it("does NOT alert on warn", () => {
    // warn means "thinner margin than it looks". That belongs on the panel, not
    // on a phone at 3am.
    diff(snap([check("network-gas", "warn")]));
    const d = diff(snap([check("network-gas", "warn")]));
    assert.equal(d.broke.length, 0);
  });

  it("does not treat warn-to-alert as a recovery", () => {
    diff(snap([check("x", "warn")]));
    diff(snap([check("x", "alert")]));
    const worse = diff(snap([check("x", "alert")]));
    assert.equal(worse.broke.length, 1, "escalating into alert is news, once it holds");
    assert.equal(worse.fixed.length, 0);
  });

  it("reports what is already broken after a restart, one tick later", () => {
    // A restart mid-incident must not go quiet for the rest of it. Damping
    // covers this case by the same rule rather than by an exception: the row is
    // loud on this tick and the next, so it reports five minutes later.
    assert.equal(diff(snap([check("launch-path", "alert"), check("fine", "ok")])).broke.length, 0);
    const d = diff(snap([check("launch-path", "alert"), check("fine", "ok")]));
    assert.equal(d.broke.length, 1);
  });
});

describe("the heartbeat", () => {
  it("is suppressed while anything is loud", () => {
    assert.equal(heartbeatDue(Date.now(), true), false);
  });

  it("sends at most once a day when all is well", () => {
    const t = Date.now();
    assert.equal(heartbeatDue(t, false), true, "the first one goes");
    assert.equal(heartbeatDue(t + 60_000, false), false, "a minute later it does not");
    assert.equal(heartbeatDue(t + 25 * 3_600_000, false), true, "a day later it does");
  });
});

describe("formatting", () => {
  it("escapes HTML so a revert string cannot break the message", () => {
    const text = formatBroke(
      [{check: check("x", "alert", {detail: 'reverted <b>"&\'', value: "1<2"}), from: "ok", to: "alert"}],
      "https://panel"
    );
    assert.ok(!text.includes('<b>"&\''), "raw markup must not survive");
    assert.match(text, /&lt;b&gt;/);
    assert.match(text, /&amp;/);
  });

  it("includes the panel link", () => {
    const text = formatBroke([{check: check("x", "alert"), from: "ok", to: "alert"}], "https://panel");
    assert.match(text, /https:\/\/panel/);
  });
});

/// 🔴 THE NOISE COMPLAINT, PINNED. The first live afternoon posted three rows
/// twice in four minutes. Two of the three were setup states that nobody can act
/// on, and the repeat was a redeploy resetting in-memory state.
describe("staying quiet", () => {
  it("never alerts a setup state, however loud its level", () => {
    // "Cloudflare has no token" and "gas baseline still filling" are both
    // `unread`. One is a task, the other fixes itself in an hour. Neither is
    // something to buzz a phone at 3am about.
    assert.equal(notifiable(check("cloudflare", "unread", {quiet: true})), false);
    assert.equal(notifiable(check("network-gas", "unread", {quiet: true})), false);
    // The control: an unread that IS a failed read must still alert.
    assert.equal(notifiable(check("rpc-health", "unread")), true);
  });

  it("keeps setup states out of the diff entirely", () => {
    const rows = [check("cloudflare", "unread", {quiet: true}), check("rpc-health", "alert")];
    diff(snap(rows));
    const d = diff(snap(rows));
    assert.equal(d.broke.length, 1, "only the real incident");
    assert.equal(d.broke[0].check.id, "rpc-health");
  });

  it("suppresses identical text inside the repeat window", () => {
    const t = Date.now();
    assert.equal(isRepeat("same", t), false, "the first one goes");
    assert.equal(isRepeat("same", t + 60_000), true, "a minute later it does not");
    assert.equal(isRepeat("same", t + 31 * 60_000), false, "past the window it does again");
  });

  it("lets DIFFERENT text through immediately", () => {
    const t = Date.now();
    assert.equal(isRepeat("first incident", t), false);
    assert.equal(isRepeat("a new and different incident", t + 1_000), false);
  });
});
