import {defineChain} from "viem";

/// Arc mainnet. Verified on-chain 2026-08-29, and several of these contradict
/// what the older potato.fm config assumes, so do not "correct" them from there.
///
/// The gas token IS USDC, at 18 decimals natively. It is also reachable as a
/// 6-decimal ERC-20 view at 0x3600..., and the two are ONE balance exactly 1e12
/// apart. Uniswap's pools quote against the 6-decimal view; there is no wrapped
/// native, and SwapRouter02's WETH9() is a stub that reverts on every call.
export const arc = defineChain({
  id: 5042,
  name: "Arc",
  nativeCurrency: {name: "USDC", symbol: "USDC", decimals: 18},
  rpcUrls: {default: {http: [process.env.NEXT_PUBLIC_ARC_RPC_URL || "https://rpc.arc-scan.org"]}},
  blockExplorers: {default: {name: "Arcscan", url: "https://arc-scan.org"}},
  contracts: {multicall3: {address: "0xcA11bde05977b3631167028862bE2a173976CA11"}},
});

export const ARC = {
  V3_FACTORY: "0xf0db7b58379503491d857dB50AC9ece64c653918",
  NPM: "0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377",
  SWAP_ROUTER_02: "0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77",
  UNIVERSAL_ROUTER: "0x49423aaE94f2daECA4fFc10F68b249160382e596",
  /// The quote token: an ERC-20 view onto the native USDC balance, 6 decimals.
  USDC: "0x3600000000000000000000000000000000000000",
  FEE_TIER: 10_000,
} as const;

/// Native (18dp) <-> the 6dp ERC-20 view. One balance, two scales.
export const USDC_SCALE = 1_000_000_000_000n; // 1e12
export const toUsdc6 = (native18: bigint) => native18 / USDC_SCALE;
export const toNative18 = (usdc6: bigint) => usdc6 * USDC_SCALE;

export function formatUsd(usdc6: bigint, dp = 2): string {
  const whole = usdc6 / 1_000_000n;
  const frac = (usdc6 % 1_000_000n).toString().padStart(6, "0").slice(0, dp);
  return `$${whole.toLocaleString("en-US")}${dp ? "." + frac : ""}`;
}

export function formatCompactUsd(usdc6: bigint): string {
  const n = Number(usdc6) / 1e6;
  if (n >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  // Below a dollar, two decimals is not enough resolution to be useful and
  // rounds a real value to $0.00, which reads as broken rather than small.
  if (n > 0 && n < 1) return `<$1`;
  // Whole dollars carry no cents: a market cap of $864.00 implies a precision
  // the number does not have.
  return `$${Math.round(n).toLocaleString("en-US")}`;
}
