import { formatUnits } from "viem";

/** The team view's amount: up to six decimals. An amount above zero is never printed as 0: under a millionth it is "<0.000001". */
export function amount(raw: bigint, decimals: number, symbol: string): string {
  const n = Number(formatUnits(raw, decimals));
  if (raw > 0n && n < 0.000001) return `<0.000001 ${symbol}`;
  return `${n.toLocaleString("en-US", { maximumFractionDigits: 6 })} ${symbol}`;
}
export const rawAmount = (raw: bigint, decimals: number) => formatUnits(raw, decimals);

export const utc = (seconds: bigint) => (seconds === 0n ? "not set" : `${new Date(Number(seconds) * 1000).toISOString().replace("T", " ").replace(".000Z", " UTC")}`);

/** Time from the chain's clock (the latest block), never the visitor's. */
export function countdown(target: bigint, now: bigint): string {
  if (target === 0n) return "not set";
  const d = target - now;
  if (d <= 0n) return `passed (${utc(target)})`;
  const days = d / 86_400n;
  const hours = (d % 86_400n) / 3_600n;
  const minutes = (d % 3_600n) / 60n;
  return `in ${days}d ${hours}h ${minutes}m (${utc(target)})`;
}

export const days = (seconds: bigint) => `${seconds} s (${Number(seconds) / 86_400} days)`;

export const bps = (n: bigint | number) => `${(Number(n) / 100).toFixed(2)}%`;

/*
 * The holder app's display formats (design section "Formats"). Display only: every send uses the raw bigint, never a formatted value.
 * All of them are integer math on the raw amount and round DOWN, so the page never shows more than the chain will move.
 * An amount above zero is never printed as zero: where rounding would leave only zeros it is "<0.01" ("<0.1", "<0.0001"), so no wallet
 * is shown "0.00" beside a live button. Only a true zero prints as zero.
 */
const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const pow10 = (n: number) => 10n ** BigInt(n);

/** What `figure` prints for an amount above zero and under a cent. */
export const UNDER_A_CENT = "<0.01";

/** "421,112.09": thousands separators and two decimals, rounded down. Above zero but under a cent: "<0.01". Only zero is "0.00". */
export function figure(raw: bigint, decimals: number): string {
  const cents = decimals >= 2 ? raw / pow10(decimals - 2) : raw * pow10(2 - decimals);
  if (raw > 0n && cents === 0n) return UNDER_A_CENT;
  return `${group((cents / 100n).toString())}.${(cents % 100n).toString().padStart(2, "0")}`;
}

/**
 * "0.004200000000000001": the whole amount, every decimal the token has, with thousands separators and no trailing zeros. For the one
 * place a rounded figure would not do: the amount a wallet is about to be asked to sign for.
 */
export function exact(raw: bigint, decimals: number): string {
  const [whole, fraction] = formatUnits(raw, decimals).split(".");
  return fraction ? `${group(whole)}.${fraction}` : group(whole);
}

/** The amount in a line that names what is being signed: `figure`, or the whole amount where `figure` could only say "<0.01". */
export function signedFigure(raw: bigint, decimals: number): string {
  const text = figure(raw, decimals);
  return text === UNDER_A_CENT ? exact(raw, decimals) : text;
}

const COMPACT_UNITS: ReadonlyArray<readonly [bigint, string]> = [[10n ** 12n, "T"], [10n ** 9n, "B"], [10n ** 6n, "M"], [10n ** 3n, "K"]];

const roundDiv = (a: bigint, b: bigint) => (a + b / 2n) / b;

/**
 * "181.3M", "785.0M", "23.0K": a total in compact form, always one decimal, rounded to the nearest (the design prints 22,976.28 as
 * 23.0K). Under a thousand: "999.9". For totals only: a wallet's own amount is always `figure`, which rounds down. A total above zero
 * that would round to "0.0" is "<0.1".
 */
export function compact1(raw: bigint, decimals: number): string {
  if (raw > 0n && roundDiv(raw * 10n, pow10(decimals)) === 0n) return "<0.1";
  // From the smallest unit up: the first one that reads below 1000.0 after rounding, so 999,960 is 1.0M rather than 1000.0K.
  const units: ReadonlyArray<readonly [bigint, string]> = [[1n, ""], ...[...COMPACT_UNITS].reverse()];
  for (let i = 0; i < units.length; i++) {
    const [size, suffix] = units[i];
    const tenths = roundDiv(raw * 10n, pow10(decimals) * size);
    if (tenths < 10_000n || i === units.length - 1) return `${group((tenths / 10n).toString())}.${tenths % 10n}${suffix}`;
  }
  return "0.0";
}

/**
 * The Argus site's token card number format (its formatDisplayAmount, ported): 1,341 shows as "1.34K", 999 as "999", 12,400 as "12K".
 * Used for the holder count only. The site prints a long dash for a value that isn't a number; here that case prints "0".
 */
export function displayCount(value: number, decimals = 2): string {
  if (!Number.isFinite(value) || value === 0) return "0";
  const fmt = (max: number) => new Intl.NumberFormat("en-US", { minimumFractionDigits: 0, maximumFractionDigits: max });
  const magnitude = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (magnitude >= 999.5e12) return `${sign}>999T`;
  for (const [size, suffix] of [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]] as const) {
    // Whole mantissas round 999.5K up to 1M, rather than displaying 1,000K.
    if (magnitude >= size || magnitude >= size - size / 2_000) {
      const scaled = magnitude / size;
      return `${sign}${fmt(scaled >= 10 ? 0 : decimals).format(scaled)}${suffix}`;
    }
  }
  const floor = 10 ** -decimals;
  if (magnitude < floor) return `${value < 0 ? ">-" : "<"}${fmt(decimals).format(floor)}`;
  return `${sign}${fmt(magnitude >= 10 ? 0 : decimals).format(magnitude)}`;
}

/** "1,341": a whole count in full. */
export const fullCount = (n: number) => group(Math.trunc(n).toString());

/**
 * "23.1": part over total as a percentage with one decimal, rounded to the nearest (the design prints 181.3M of 785.0M as 23.1%), but
 * never "100.0" before the whole total is in. No "%" sign, so callers place it. A zero total is "0.0".
 */
export function shareOf(part: bigint, total: bigint): string {
  if (total <= 0n) return "0.0";
  let tenths = roundDiv(part * 1_000n, total);
  if (tenths >= 1_000n && part < total) tenths = 999n;
  // Something is in: never "0.0".
  if (tenths === 0n && part > 0n) return "<0.1";
  return `${tenths / 10n}.${tenths % 10n}`;
}

/** The bar's fill, 0 to 1. */
export function shareFraction(part: bigint, total: bigint): number {
  if (total <= 0n) return 0;
  const f = Number((part * 10_000n) / total) / 10_000;
  return f > 1 ? 1 : f;
}

/**
 * "1.1463": new whole tokens per old whole token, four decimals, rounded to the nearest as the design prints it (1.14627 is 1.1463).
 * It is a description, never an amount: every figure a wallet is shown is still rounded down. rateWad is new base units per old base
 * unit times 1e18 (ArgusMigration.rateWad), so per whole token it is rateWad * 10^oldDecimals / 10^newDecimals / 1e18. Neither token is
 * assumed to have 18.
 */
export function rate4(rateWad: bigint, oldDecimals: number, newDecimals: number): string {
  const den = pow10(newDecimals) * 10n ** 18n;
  const scaled = (rateWad * pow10(oldDecimals) * 10_000n + den / 2n) / den;
  // A rate above zero is never printed as "0.0000".
  if (rateWad > 0n && scaled === 0n) return "<0.0001";
  return `${group((scaled / 10_000n).toString())}.${(scaled % 10_000n).toString().padStart(4, "0")}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** "Dec 15": month and day in UTC, no year. */
export function dateShort(seconds: bigint): string {
  const d = new Date(Number(seconds) * 1000);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** "Mar 17, 15:00 UTC". */
export function dateTime(seconds: bigint): string {
  const d = new Date(Number(seconds) * 1000);
  return `${dateShort(seconds)}, ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`;
}

/** "0xDcAD...56F5": six characters, three dots, four characters. */
export const shortAddress = (address: string) => `${address.slice(0, 6)}...${address.slice(-4)}`;

/** A length in whole days: 7,776,000 seconds is "90". */
export const wholeDays = (seconds: bigint) => (seconds / 86_400n).toString();
