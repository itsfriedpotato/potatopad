import { expect, test } from "vitest";
import { compact1, dateShort, dateTime, displayCount, figure, fullCount, rate4, shareFraction, shareOf, shortAddress, wholeDays } from "./format";

const E18 = 10n ** 18n;
const kairo = (whole: bigint, cents = 0n) => whole * E18 + cents * 10n ** 16n;

test("figure: separators and two decimals, rounded down, for any decimals", () => {
  expect(figure(kairo(421_112n, 9n), 18)).toBe("421,112.09");
  expect(figure(kairo(482_709n, 47n), 18)).toBe("482,709.47");
  expect(figure(kairo(350_000n), 18)).toBe("350,000.00");
  expect(figure(kairo(71_112n, 9n) + 9n * 10n ** 15n, 18)).toBe("71,112.09");
  expect(figure(0n, 18)).toBe("0.00");
  expect(figure(999n, 18)).toBe("0.00");
  expect(figure(22_976_280_000n, 6)).toBe("22,976.28");
  expect(figure(1_234_567n, 0)).toBe("1,234,567.00");
  expect(figure(15n, 1)).toBe("1.50");
});

test("compact1: one fixed decimal with a suffix, rounded to the nearest as the design prints totals", () => {
  expect(compact1(kairo(181_300_000n), 18)).toBe("181.3M");
  expect(compact1(kairo(785_000_000n), 18)).toBe("785.0M");
  expect(compact1(kairo(392_500_000n), 18)).toBe("392.5M");
  expect(compact1(kairo(181_349_999n), 18)).toBe("181.3M");
  expect(compact1(kairo(181_350_000n), 18)).toBe("181.4M");
  expect(compact1(22_976_280_000n, 6)).toBe("23.0K");
  expect(compact1(23_000_000_000n, 6)).toBe("23.0K");
  expect(compact1(kairo(999n, 90n), 18)).toBe("999.9");
  expect(compact1(kairo(999n, 99n), 18)).toBe("1.0K");
  expect(compact1(kairo(999_960n), 18)).toBe("1.0M");
  expect(compact1(kairo(1_341n), 18)).toBe("1.3K");
  expect(compact1(kairo(2_500_000_000n), 18)).toBe("2.5B");
  expect(compact1(0n, 18)).toBe("0.0");
});

test("displayCount: the site's token card format, used for the holder count", () => {
  expect(displayCount(1_341)).toBe("1.34K");
  expect(displayCount(999)).toBe("999");
  expect(displayCount(12_400)).toBe("12K");
  expect(displayCount(181_300_000)).toBe("181M");
  expect(displayCount(999_600)).toBe("1M");
  expect(displayCount(7)).toBe("7");
  expect(displayCount(0)).toBe("0");
  expect(displayCount(Number.NaN)).toBe("0");
  expect(fullCount(1_341)).toBe("1,341");
});

test("share: one decimal, to the nearest, never 100.0 before everything is in, never over the bar", () => {
  expect(shareOf(kairo(181_300_000n), kairo(785_000_000n))).toBe("23.1");
  expect(shareOf(kairo(180_900_000n), kairo(785_000_000n))).toBe("23.0");
  expect(shareOf(kairo(392_500_000n), kairo(785_000_000n))).toBe("50.0");
  expect(shareOf(1n, 0n)).toBe("0.0");
  expect(shareOf(999n, 1_000n)).toBe("99.9");
  expect(shareOf(9_996n, 10_000n)).toBe("99.9");
  expect(shareOf(10_000n, 10_000n)).toBe("100.0");
  expect(shareFraction(1n, 2n)).toBe(0.5);
  expect(shareFraction(3n, 2n)).toBe(1);
  expect(shareFraction(1n, 0n)).toBe(0);
});

test("rate: new whole tokens per old whole token, four decimals, without assuming 18 decimals", () => {
  expect(rate4(1_146_300_000_000_000_000n, 18, 18)).toBe("1.1463");
  expect(rate4(1_146_349_999_999_999_999n, 18, 18)).toBe("1.1463");
  expect(rate4(1_146_399_999_999_999_999n, 18, 18)).toBe("1.1464");
  // An old token with 6 decimals and a new one with 18: one old base unit buys 1.5e12 new base units, 1.5 whole per whole.
  expect(rate4(15n * 10n ** 29n, 6, 18)).toBe("1.5000");
  expect(rate4(0n, 18, 18)).toBe("0.0000");
});

test("dates are UTC, without a year; addresses are 6 + 4; lengths are whole days", () => {
  const dec15 = BigInt(Date.UTC(2026, 11, 15, 19, 0) / 1000);
  const mar17 = BigInt(Date.UTC(2027, 2, 17, 15, 0) / 1000);
  expect(dateShort(dec15)).toBe("Dec 15");
  expect(dateShort(mar17)).toBe("Mar 17");
  expect(dateTime(mar17)).toBe("Mar 17, 15:00 UTC");
  expect(dateTime(BigInt(Date.UTC(2027, 0, 14, 19, 0) / 1000))).toBe("Jan 14, 19:00 UTC");
  expect(dateTime(BigInt(Date.UTC(2026, 11, 1, 9, 5) / 1000))).toBe("Dec 1, 09:05 UTC");
  expect(shortAddress("0xDcAD33Fc4103C52e10c3c0258ee6f2550F5456F5")).toBe("0xDcAD...56F5");
  expect(wholeDays(7_776_000n)).toBe("90");
});
