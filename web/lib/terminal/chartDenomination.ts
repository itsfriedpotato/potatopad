/**
 * Denomination state for the TradingView pool chart.
 *
 * The chart can plot a token in USD *price* or USD *market cap*. That choice is
 * a tiny piece of module-level state (not React state) because the TradingView
 * datafeed and the axis price-formatter both live outside React's tree and need
 * to read the current mode synchronously. The setter persists to localStorage
 * and fires a CustomEvent so any interested view can react.
 *
 * `formatAxisValue` is wired into the widget via `custom_formatters
 * .priceFormatterFactory`; it sits in the render hot-path, so it never throws
 * and never returns "NaN".
 */

export type DenomMode = "price" | "mcap";

const STORAGE_KEY = "pp:terminal:denom";
/** Fired on `window` whenever the denomination mode changes. `detail` is the new DenomMode. */
export const DENOM_CHANGE_EVENT = "pp:denom-change";

function readInitial(): DenomMode {
  if (typeof window === "undefined") return "price";
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "mcap" ? "mcap" : "price";
  } catch {
    return "price";
  }
}

let mode: DenomMode = readInitial();

export function getDenomMode(): DenomMode {
  return mode;
}

export function setDenomMode(next: DenomMode): void {
  if (next === mode) return;
  mode = next;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* private mode / quota — mode still works in-memory for this session */
  }
  window.dispatchEvent(new CustomEvent<DenomMode>(DENOM_CHANGE_EVENT, { detail: next }));
}

const compactUsd = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 2,
});

/**
 * Format a numeric axis/crosshair value for the given mode.
 *
 *   - mcap  → compact, e.g. `$1.2M`, `$980K`.
 *   - price → magnitude-bracketed decimals so a $0.0000241 memecoin stays
 *     legible instead of collapsing to `$0.00`.
 *
 * `usd` says whether the plotted series is actually denominated in dollars. When
 * the pool has no USD figure the chart falls back to the RAW quote-per-base
 * ratio, and labelling that with a `$` is a lie — pass `usd: false` and the
 * numbers render unitless.
 *
 * Always returns a finite string; a non-finite input renders as `0`.
 */
export function formatAxisValue(m: DenomMode, n?: number, usd = true): string {
  const p = usd ? "$" : "";
  const v = Number(n);
  if (!Number.isFinite(v)) return `${p}0`;
  if (m === "mcap") return `${p}${compactUsd.format(v)}`;
  const a = Math.abs(v);
  let dp: number;
  if (a >= 1) dp = 2;
  else if (a >= 1e-2) dp = 6;
  else if (a >= 1e-4) dp = 8;
  else dp = 10;
  return `${p}${v.toFixed(dp)}`;
}
