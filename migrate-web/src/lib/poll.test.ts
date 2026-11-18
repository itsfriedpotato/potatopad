import { expect, test } from "vitest";
import { HttpRequestError } from "viem";
import * as poll from "./poll";

test("R9-18: the tick backs off on HTTP 429, doubling to a cap, and comes back after a clean tick", () => {
  expect(poll.TICK_MS).toBe(15_000);
  let ms = poll.TICK_MS;
  const seen: number[] = [];
  for (let i = 0; i < 5; i++) seen.push((ms = poll.nextTickMs(ms, true)));
  expect(seen).toEqual([30_000, 60_000, 120_000, 120_000, 120_000]);
  expect(poll.nextTickMs(ms, false)).toBe(15_000);
});

test("R9-18: the full migration check runs once every VERIFY_EVERY_TICKS ticks, not on every tick", () => {
  const rounds = new Set(Array.from({ length: 8 }, (_, t) => poll.verifyRound(t)));
  expect(rounds.size).toBe(8 / poll.VERIFY_EVERY_TICKS);
  expect(poll.verifyRound(0)).toBe(poll.verifyRound(poll.VERIFY_EVERY_TICKS - 1));
  expect(poll.verifyRound(poll.VERIFY_EVERY_TICKS)).toBe(1);
});

test("R9-18: a 429 is recognised through viem's error chain", () => {
  const http = new HttpRequestError({ url: "http://127.0.0.1:1", status: 429, body: {} });
  expect(poll.isRateLimited(http)).toBe(true);
  expect(poll.isRateLimited(new Error("outer", { cause: http }))).toBe(true);
  expect(poll.isRateLimited(new Error("Request exceeds defined limit", { cause: { status: 429 } }))).toBe(true);
  expect(poll.isRateLimited(new HttpRequestError({ url: "http://127.0.0.1:1", status: 500, body: {} }))).toBe(false);
  expect(poll.isRateLimited(new Error("execution reverted"))).toBe(false);
  expect(poll.isRateLimited(undefined)).toBe(false);
});
