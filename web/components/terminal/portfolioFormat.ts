import { formatUnits } from "viem";

/**
 * Display formatters shared by the Portfolio page and its cards. Copied from
 * PositionsPanel's local helpers (which are not exported and belong to the
 * per-pool panel) so the two views format money identically without the
 * Portfolio page reaching into a component it does not own.
 */

/** Case-insensitive address compare. */
export const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** Raw token amount -> readable decimal string. */
export function trim(raw: bigint, dec: number): string {
  const n = Number(formatUnits(raw, dec));
  return n === 0 ? "0" : n < 1e-6 ? n.toExponential(2) : n.toLocaleString(undefined, { maximumSignificantDigits: 6 });
}

/** USD value formatter: cents for dollars, more places for sub-cent prices. */
export function usd(v: number): string {
  if (!v || !isFinite(v)) return "$0";
  if (v >= 1000) return `$${v.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
  if (v >= 1) return `$${v.toFixed(2)}`;
  if (v >= 0.01) return `$${v.toFixed(4)}`;
  if (v >= 0.0001) return `$${v.toFixed(6)}`;
  return `$${v.toExponential(2)}`;
}

/** Bare price formatter (no $) for pools we cannot price in USD. */
export function fmtPrice(n: number): string {
  if (!n) return "0";
  if (n >= 1000) return n.toLocaleString(undefined, { maximumFractionDigits: 0 });
  if (n >= 1) return n.toFixed(3);
  if (n >= 0.0001) return n.toPrecision(3);
  return n.toExponential(2);
}

/** Fee tier (hundredths of a bip) -> "1%" / "0.30%". */
export function feeLabel(feeTier: number): string {
  return `${(feeTier / 10_000).toFixed(feeTier < 10_000 ? 2 : 0)}%`;
}

/**
 * A POOL's fee APR: its trailing-24h fees over its TVL, annualized. Same maths
 * as the screener's APR column (the portfolio fetches pool detail on the default
 * 24h window), so the two views agree on any pool they both show.
 *
 * This is a property of the POOL, not of the wallet's position in it: a
 * concentrated position earns a multiple of it while in range and nothing while
 * out. Returns null whenever it cannot be derived (no detail, dust TVL, no fees)
 * so the caller renders a dash instead of a made-up number — the portfolio has no
 * historical indexer and must never invent a return figure.
 */
export function poolAprPct(feesUsd24h?: number, tvlUsd?: number): string | null {
  if (feesUsd24h === undefined || tvlUsd === undefined) return null;
  if (!isFinite(feesUsd24h) || !isFinite(tvlUsd) || tvlUsd < 1 || feesUsd24h <= 0) return null;
  const apr = (feesUsd24h / tvlUsd) * 365 * 100;
  if (apr >= 1_000_000) return ">1M%";
  if (apr >= 1000) return `${Math.round(apr).toLocaleString()}%`;
  return `${apr.toFixed(1)}%`;
}
