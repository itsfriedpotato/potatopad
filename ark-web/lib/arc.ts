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
  // Above a trillion the number is not a market cap, it is an artefact: a token
  // priced off a pool holding a few cents produces an arbitrarily large figure,
  // and `toFixed` starts returning exponential notation past 1e21, so the cell
  // rendered literally as "$1e+25B". Name it instead of printing it. The index
  // gates these out by pool depth before they reach here; this is the backstop
  // for the one that gets through, and it must not look like a real number.
  if (n >= 1e15) return `over $1,000T`;
  if (n >= 1e12) return `$${(n / 1e12).toFixed(1)}T`;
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

/// Render a price held as "USDC 6dp-units per whole token, scaled by 1e18",
/// which is what the Arc token index stores. Divide by 1e24 for dollars.
///
/// Fixed decimal places do not work across this range. The index carries both
/// tokens priced in dollars and memecoins priced around 1e-9 USD, and any dp
/// wide enough for the second is absurd for the first. So this switches on
/// magnitude: four significant digits BELOW a dollar, and fixed two decimal
/// places at or above one.
///
/// It used to say "four significant digits either way", which is false on the
/// whole-dollar branch: $1.23456 renders $1.23. Caught by a test that asserted
/// behaviour rather than repeating the comment. Two dp is right for a price
/// someone reads as money; the claim was just wrong.
export function formatTokenPrice(priceUsdc6X18: string): string {
  const p = BigInt(priceUsdc6X18);
  if (p === 0n) return "-";

  // 1e24 scale down to dollars, done in fixed point so a sub-cent price does
  // not lose its leading digits to float rounding on the way in.
  const DOLLARS = 10n ** 24n;
  const whole = p / DOLLARS;
  if (whole > 0n) {
    const cents = (p % DOLLARS) / 10n ** 22n; // two dp
    return `$${whole.toLocaleString("en-US")}.${cents.toString().padStart(2, "0")}`;
  }

  // Under a dollar: find the first significant digit and show four from there,
  // so 0.00000000123 reads as $0.000000001230 rather than $0.00.
  let lead = 0;
  let rest = p;
  while (rest < DOLLARS / 10n && lead < 18) {
    rest *= 10n;
    lead++;
  }
  const digits = ((rest * 10_000n) / DOLLARS).toString().padStart(4, "0").slice(0, 4);
  return `$0.${"0".repeat(lead)}${digits}`;
}

/// ArkPortal, live on Arc mainnet.
///
/// Hardcoded here beside the Uniswap addresses because it is the same kind of
/// fact: the Portal has no owner, no upgrade path and ten immutables with no
/// setters, so there is never a second one to point at without a deliberate
/// migration. The env var still overrides, which is what keeps a fork or a
/// testnet build possible.
///
/// It lives in this file rather than in a component for two reasons. Importing
/// it from components/FeeClaimCard.tsx pulled a 28KB "use client" module into
/// the graph of every page that needed only the address. And when the Portal is
/// redeployed, the edit should be one line in a constants file rather than a
/// hunt through a fee-claim card.
///
/// NEXT_PUBLIC_ is required: Next inlines only those, and without the prefix the
/// value reads as `undefined` in the browser and every page silently decides the
/// Portal is unconfigured.
export const ARK_PORTAL = (process.env.NEXT_PUBLIC_ARK_PORTAL ||
  "0x0F1C7Cb26D6cD36BD4189E41947658b39437587A") as `0x${string}`;
