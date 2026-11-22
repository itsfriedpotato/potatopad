import { expect, test } from "vitest";
import { countdownParts, countdownTarget, reanchor, runningNow } from "./clock";

test("the running clock counts whole seconds from the chain's timestamp, by a monotonic clock only", () => {
  const a = { chainNow: 1_000n, at: 50_000 };
  expect(runningNow(a, 50_000)).toBe(1_000n);
  expect(runningNow(a, 50_999)).toBe(1_000n);
  expect(runningNow(a, 51_000)).toBe(1_001n);
  expect(runningNow(a, 65_400)).toBe(1_015n);
  // A monotonic clock never runs back; if it did, the display would not go below the read.
  expect(runningNow(a, 40_000)).toBe(1_000n);
});

test("a new read re-anchors, except when it would step the display back by 3 s or less", () => {
  const a = { chainNow: 1_000n, at: 0 };
  // 15 s later the running clock says 1,015. A block stamped 1,013 keeps the running clock.
  expect(reanchor(a, 1_013n, 15_000)).toBe(a);
  expect(reanchor(a, 1_012n, 15_000)).toBe(a);
  // Further back than 3 s is a real correction, and so is any step forward.
  expect(reanchor(a, 1_011n, 15_000)).toEqual({ chainNow: 1_011n, at: 15_000 });
  expect(reanchor(a, 1_015n, 15_000)).toEqual({ chainNow: 1_015n, at: 15_000 });
  expect(reanchor(a, 1_020n, 15_000)).toEqual({ chainNow: 1_020n, at: 15_000 });
  expect(reanchor(null, 7n, 3)).toEqual({ chainNow: 7n, at: 3 });
});

test("countdown parts: four zero-padded groups, and done at zero", () => {
  const left = 10n * 86_400n + 10n * 3_600n + 23n * 60n + 7n;
  expect(countdownParts(1_000n + left, 1_000n)).toEqual({ days: "10", hours: "10", minutes: "23", seconds: "07", done: false, left });
  expect(countdownParts(9n * 86_400n + 5n * 3_600n + 45n * 60n + 55n, 0n)).toMatchObject({ days: "09", hours: "05", minutes: "45", seconds: "55" });
  expect(countdownParts(100n, 100n)).toEqual({ days: "00", hours: "00", minutes: "00", seconds: "00", done: true, left: 0n });
  expect(countdownParts(100n, 500n).done).toBe(true);
  expect(countdownParts(120n * 86_400n, 0n).days).toBe("120");
});

test("the target: depositEnd while deposits are open, burnAt during claims, none otherwise", () => {
  const m = { depositEnd: 10n, burnAt: 20n };
  expect(countdownTarget("deposits", m)).toEqual({ target: 10n, label: "until deposits close" });
  expect(countdownTarget("claims", m)).toEqual({ target: 20n, label: "left to claim" });
  for (const s of ["created", "migrating", "ended", "cancelled"] as const) expect(countdownTarget(s, m)).toBeNull();
});
