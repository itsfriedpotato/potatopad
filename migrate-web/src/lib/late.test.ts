import { expect, test } from "vitest";
import { MAX_HEAD_AGE_SECONDS } from "@tools/late-quote-lib.js";
import * as late from "./late";

test("HH5: the late payout is the contract's latePayoutOf, to the raw unit: 75% of floor(amount * rate)", () => {
  // Rate 2: 100 old tokens draw 200 from the reserve, pay 150, keep 50 (ArgusMigration.late.t.sol's own figures).
  expect(late.latePayout(100n * 10n ** 18n, 2n * 10n ** 18n, 2_500)).toEqual({ gross: 200n * 10n ** 18n, payout: 150n * 10n ** 18n, penalty: 50n * 10n ** 18n });
  // Two floors, in the contract's order: gross first, then the 75%.
  expect(late.latePayout(3n, 10n ** 18n / 2n, 2_500)).toEqual({ gross: 1n, payout: 0n, penalty: 1n });
  expect(late.latePayout(2n, 10n ** 18n, 2_500)).toEqual({ gross: 2n, payout: 1n, penalty: 1n });
  // A fork's measured rate (Portal9Migration.fork.t.sol at 10% turnout), on carol's 10,000,000 KAIRO.
  const rate = 1025001261717850614n;
  const r = late.latePayout(10_000_000n * 10n ** 18n, rate, 2_500);
  expect(r.payout).toBe(((10_000_000n * 10n ** 18n * rate) / 10n ** 18n) * 7_500n / 10_000n);
});

test("HH5: the late share is 75% at the pinned penalty", () => {
  expect(late.lateShare(2_500)).toBe("75%");
  expect(late.lateShare(3_000)).toBe("70%");
  expect(late.lateShare(2_555)).toBe("74.45%");
});

test("HH5: a zero payout and a draw above the reserve left are refused before the wallet is asked", () => {
  const rate = 2n * 10n ** 18n;
  expect(late.payoutProblem(100n, rate, 2_500, 1_000n)).toBeNull();
  expect(late.payoutProblem(100n, rate, 2_500, 200n)).toBeNull();
  expect(late.payoutProblem(100n, rate, 2_500, 199n)).toMatch(/reserve has too little left/);
  expect(late.payoutProblem(0n, rate, 2_500, 1_000n)).toMatch(/pays nothing/);
  expect(late.payoutProblem(1n, 10n ** 18n, 2_500, 1_000n)).toMatch(/pays nothing/);
});

test("R9-11 / R10-04: nothing is sent on a head older (or newer) than the tools' limit; the sentence says how old", () => {
  expect(MAX_HEAD_AGE_SECONDS).toBe(60n);
  const now = 1_800_000_000_000;
  const head = BigInt(now / 1000);
  expect(late.staleDataSentence(5042, head - MAX_HEAD_AGE_SECONDS, now)).toBeNull();
  expect(late.staleDataSentence(5042, head - MAX_HEAD_AGE_SECONDS - 1n, now)).toMatch(/^The data is 61 seconds old, refresh\./);
  expect(late.staleDataSentence(5042, head - 3_600n, now)).toMatch(/data is 3600 seconds old, refresh/);
  expect(late.staleDataSentence(5042, head + MAX_HEAD_AGE_SECONDS, now)).toBeNull();
  expect(late.staleDataSentence(5042, head + MAX_HEAD_AGE_SECONDS + 1n, now)).toMatch(/^The data is 61 seconds ahead of this device's clock, refresh\./);
  for (const t of [head - 61n, head + 61n]) expect(late.staleDataSentence(5042, t, now)).toMatch(/Either the chain's RPC is behind or this device's clock is wrong/);
  expect(late.staleDataSentence(31337, head - 3_600n, now)).toBeNull();
  expect(late.headAgeSeconds(head - 5n, now)).toBe(5n);
});
