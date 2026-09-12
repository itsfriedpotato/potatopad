import {getAddress, isAddress, parseAbi, parseUnits, type Address} from "viem";
import {ARC, ARGUS_TOKEN} from "./arc";

export type LaunchAsset = {address: Address; symbol: string; decimals: number};
// Display seeds, never approval grants. Every selection is checked on the active Portal.
export const INITIAL_LAUNCH_ASSETS: readonly LaunchAsset[] = [
  {address: ARC.USDC, symbol: "USDC", decimals: 6},
  {address: ARGUS_TOKEN, symbol: "ARGUS", decimals: 18},
];
export const launchAssetAbi = parseAbi([
  "function quoteApproved(address) view returns (bool)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function balanceOf(address) view returns (uint256)",
]);
export const sameAsset = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const isUsdcAsset = (a: LaunchAsset) => sameAsset(a.address, ARC.USDC);

/** Reject excess precision rather than silently rounding money. */
export function assetAmount(value: string, decimals: number): bigint {
  const raw = value.trim() || "0";
  const s = raw.startsWith(".") ? `0${raw}` : raw;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18 || !/^\d+(\.\d*)?$/.test(s)
      || (s.split(".")[1]?.length ?? 0) > decimals) throw new Error("Invalid amount or too many decimal places.");
  const amount = parseUnits(s, decimals);
  if (amount > (1n << 256n) - 1n) throw new Error("Amount exceeds the contract limit.");
  return amount;
}

export function savedAssetAddresses(value: unknown, limit = 32): Address[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((a): a is string => typeof a === "string" && isAddress(a))
    .map(a => getAddress(a)))].slice(0, limit);
}

// Valuations are denominated in the selected quote, NOT dollars for other assets.
export function launchValuations(asset: LaunchAsset) {
  return {startFdvUsdc6: assetAmount("2500", asset.decimals), bondFdvUsdc6: assetAmount("45000", asset.decimals)};
}
