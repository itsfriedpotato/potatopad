import { expect, test } from "vitest";
import { MAX_HEAD_AGE_SECONDS } from "@tools/late-quote-lib.js";
import { computeLateQuote } from "@tools/v4-math.js";
import * as late from "./late";

const Q96 = 1n << 96n;
// A deep pool at price 1 (sqrtPriceX96 = 2^96): no initialized tick in reach, so a small buy moves the price by almost nothing and the
// only gap between payout and minNewOut is the margin itself. Independent anchor: 1 - (1 - m)^2.
const deep = { sqrtPriceX96: Q96, tick: 0, tickSpacing: 200, liquidity: 10n ** 30n, ticks: [] };
const quoteAt = (slippageBps: number) => computeLateQuote({ usdcOut: 1_000_000_000n, pool: deep, quoteIsCurrency0: true, buyTaxBps: 100, surchargeBps: 0, latePenaltyBps: 2_500, slippageBps });

test("R9-13: the margin compounds over the two swaps, and the page says how far below the quote the minimum is", () => {
  // The finding: at the old page's maximum, 1,000 bps per swap, the claim may land 19% below the quote, not 10%.
  const wide = quoteAt(1_000);
  expect(Number(late.combinedFloorBps(wide))).toBeGreaterThanOrEqual(1_899);
  expect(Number(late.combinedFloorBps(wide))).toBeLessThanOrEqual(1_901);
  expect(late.floorPercent(1_000)).toBe("19.00%");
  // At the default 100 bps: 1 - 0.99^2 = 1.99%.
  const d = quoteAt(100);
  expect(Number(late.combinedFloorBps(d))).toBeGreaterThanOrEqual(198);
  expect(Number(late.combinedFloorBps(d))).toBeLessThanOrEqual(200);
  expect(late.floorPercent(100)).toBe("1.99%");
  expect(late.floorSentence({ payout: 1_000n, minNewOut: 810n }, (raw) => `${raw} NEW`)).toBe("as little as 810 NEW, 19.00% below this quote");
  // Rounded up, never smaller than it is.
  expect(late.combinedFloorBps({ payout: 3n, minNewOut: 2n })).toBe(3_334n);
  expect(late.combinedFloorBps({ payout: 0n, minNewOut: 0n })).toBe(0n);
});

test("R9-13: the margin is capped at 300 bps per swap", () => {
  expect(late.MAX_SLIPPAGE_BPS).toBe(300);
  expect(late.parseSlippage("300")).toEqual({ ok: true, bps: 300 });
  expect(late.parseSlippage("0")).toEqual({ ok: true, bps: 0 });
  expect(late.parseSlippage("100")).toEqual({ ok: true, bps: 100 });
  for (const bad of ["301", "1000", "-1", "1.5", "", "abc"]) expect(late.parseSlippage(bad).ok).toBe(false);
  const over = late.parseSlippage("301");
  expect(over.ok === false && over.problem).toMatch(/at most 300 bps per swap.*5\.91% less than the quote/);
});

test("R9-11: no quote, and no send, on a head older than the tools' limit; the sentence says how old", () => {
  // T3 sets the tools' limit to 60 s (R9-18); the page uses whatever the tools say.
  expect(MAX_HEAD_AGE_SECONDS).toBe(60n);
  const now = 1_800_000_000_000;
  const head = BigInt(now / 1000);
  expect(late.staleDataSentence(5042, head - MAX_HEAD_AGE_SECONDS, now)).toBeNull();
  expect(late.staleDataSentence(5042, head - MAX_HEAD_AGE_SECONDS - 1n, now)).toMatch(/^The data is 61 seconds old, refresh\./);
  expect(late.staleDataSentence(5042, head - 3_600n, now)).toMatch(/data is 3600 seconds old, refresh/);
  // R10-04: the absolute age. A head up to the limit ahead of the visitor's clock passes; one second more is refused, naming both causes.
  expect(late.staleDataSentence(5042, head + 30n, now)).toBeNull();
  expect(late.staleDataSentence(5042, head + MAX_HEAD_AGE_SECONDS, now)).toBeNull();
  expect(late.staleDataSentence(5042, head + MAX_HEAD_AGE_SECONDS + 1n, now)).toMatch(/^The data is 61 seconds ahead of this device's clock, refresh\./);
  for (const t of [head - 61n, head + 61n]) expect(late.staleDataSentence(5042, t, now)).toMatch(/Either the chain's RPC is behind or this device's clock is wrong/);
  // Only Arc is held to it, as in the tools (a local chain's output is not for sending).
  expect(late.staleDataSentence(31337, head - 3_600n, now)).toBeNull();
  expect(late.headAgeSeconds(head - 5n, now)).toBe(5n);
});

test("R9-18: a late claim pays 3/4 of doing the same two swaps by hand", () => {
  expect(late.byHandShare(2_500)).toBe("3/4");
  expect(late.byHandShare(3_000)).toBe("70.00%");
  // Anchor: the quote's payout is 3/4 of what the two swaps buy (newGross), to the raw unit.
  const q = quoteAt(100);
  expect(q.payout).toBe((q.newGross * 3n) / 4n);
});
