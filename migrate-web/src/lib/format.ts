import { formatUnits, parseUnits } from "viem";

export const amount = (raw: bigint, decimals: number, symbol: string) => `${Number(formatUnits(raw, decimals)).toLocaleString("en-US", { maximumFractionDigits: 6 })} ${symbol}`;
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

/** A typed amount in whole tokens, or null if it isn't one. */
export function parseAmount(text: string, decimals: number): bigint | null {
  const t = text.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const frac = t.split(".")[1];
  if (frac && frac.length > decimals) return null;
  try {
    return parseUnits(t, decimals);
  } catch {
    return null;
  }
}

export const bps = (n: bigint | number) => `${(Number(n) / 100).toFixed(2)}%`;
