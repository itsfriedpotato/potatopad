import {decodeEventLog, encodeFunctionData, parseAbi, type Address, type Hex} from "viem";
import {ARC, ARGUS_TOKEN, ARGUS_LAUNCH_PORTAL} from "./arc";
import {launchAssetAbi, sameAsset, type LaunchAsset} from "./launchAssets";
import {encodeExactInputSingle, minOut, poolAbi, publicClient, quoteExactInput, SWAP_ROUTER} from "./swap";

// Routes are independent of admission. Add a reviewed route adapter here when a
// new venue/token family is supported; an approved asset without one can still
// be used from an existing quote balance. Never accept arbitrary router calldata.
export type FundingRoute = {kind: "v3"; fee: number; tax: "argus"};
export const FUNDING_ROUTES: Readonly<Record<string, FundingRoute>> = {
  [ARGUS_TOKEN.toLowerCase()]: {kind: "v3", fee: 10_000, tax: "argus"},
};
const venueAbi = parseAbi([
  "function getPool(address,address,uint24) view returns (address)",
  "function token1() view returns (address)",
  "function currentTaxes() view returns (uint16,uint16)",
]);
const deadlineAbi = parseAbi(["function multicall(uint256 deadline, bytes[] data) payable returns (bytes[])"]);
const transferAbi = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"]);
export const FUNDING_GAS_RESERVE = 2_000_000n; // USDC for approval, swap and subsequent launch.
export type FundingQuote = {
  asset: LaunchAsset; account: Address; amountIn: bigint; pool: Address; fee: number;
  gross: bigint; grossMinimum: bigint; net: bigint; netMinimum: bigint; buyTaxBps: number;
  deadline: bigint; sqrtPriceX96: bigint; usdcFirst: boolean;
};

export async function fundingQuote(pc: ReturnType<typeof publicClient>, asset: LaunchAsset, account: Address, amountIn: bigint): Promise<FundingQuote> {
  const route = FUNDING_ROUTES[asset.address.toLowerCase()];
  if (!route || amountIn <= 0n) throw new Error("USDC funding is not available for this asset.");
  const [approved, pool, taxes, block] = await Promise.all([
    pc.readContract({address: ARGUS_LAUNCH_PORTAL, abi: launchAssetAbi, functionName: "quoteApproved", args: [asset.address]}),
    pc.readContract({address: ARC.V3_FACTORY, abi: venueAbi, functionName: "getPool", args: [ARC.USDC, asset.address, route.fee]}),
    pc.readContract({address: asset.address, abi: venueAbi, functionName: "currentTaxes"}),
    pc.getBlock(),
  ]);
  if (!approved) throw new Error("This asset is not approved on the active Portal.");
  if (/^0x0{40}$/i.test(pool)) throw new Error("No supported USDC pool is available.");
  const [slot, liquidity, token0, token1] = await Promise.all([
    pc.readContract({address: pool, abi: poolAbi, functionName: "slot0"}),
    pc.readContract({address: pool, abi: poolAbi, functionName: "liquidity"}),
    pc.readContract({address: pool, abi: poolAbi, functionName: "token0"}),
    pc.readContract({address: pool, abi: venueAbi, functionName: "token1"}),
  ]);
  const usdcFirst = sameAsset(token0, ARC.USDC);
  if (!sameAsset(usdcFirst ? token1 : token0, asset.address) || !sameAsset(usdcFirst ? token0 : token1, ARC.USDC)) throw new Error("Pool currencies do not match.");
  if (taxes[0] >= 10_000 || taxes[1] >= 10_000 || liquidity === 0n) throw new Error("Pool cannot provide a usable quote.");
  const gross = quoteExactInput(amountIn, usdcFirst, slot[0], liquidity, route.fee).amountOut;
  const grossMinimum = minOut(gross);
  const afterTax = (n: bigint) => n * BigInt(10_000 - taxes[0]) / 10_000n;
  if (afterTax(grossMinimum) <= 0n) throw new Error("Amount is too small for a protected swap.");
  return {asset, account, amountIn, pool, fee: route.fee, gross, grossMinimum, net: afterTax(gross), netMinimum: afterTax(grossMinimum), buyTaxBps: taxes[0], deadline: block.timestamp + 180n, sqrtPriceX96: slot[0], usdcFirst};
}

export function fundingCall(q: FundingQuote) {
  return {to: SWAP_ROUTER, value: 0n, data: encodeFunctionData({abi: deadlineAbi, functionName: "multicall", args: [q.deadline, [encodeExactInputSingle({
    tokenIn: ARC.USDC, tokenOut: q.asset.address, fee: q.fee, recipient: q.account, amountIn: q.amountIn, amountOutMinimum: q.grossMinimum,
  })]]})};
}

export function fundingReceived(logs: readonly {address: Address; data: Hex; topics: readonly Hex[]}[], token: Address, recipient: Address): bigint {
  let received = 0n;
  for (const log of logs) {
    if (!sameAsset(log.address, token)) continue;
    try {
      const event = decodeEventLog({abi: transferAbi, data: log.data, topics: log.topics as [Hex, ...Hex[]]});
      if (sameAsset(event.args.to, recipient)) received += event.args.value;
      if (sameAsset(event.args.from, recipient)) received -= event.args.value;
    } catch { /* another event */ }
  }
  return received > 0n ? received : 0n;
}

export type FundingPending = {hash: Hex | null; account: Address; asset: LaunchAsset; stage: "approval" | "swap"};
export function pendingFunding(value: unknown): FundingPending | null {
  if (!value || typeof value !== "object") return null;
  const p = value as FundingPending;
  if ((p.hash !== null && !/^0x[0-9a-f]{64}$/i.test(p.hash)) || !/^0x[0-9a-f]{40}$/i.test(p.account) || !p.asset ||
      !/^0x[0-9a-f]{40}$/i.test(p.asset.address) || typeof p.asset.symbol !== "string" ||
      !Number.isInteger(p.asset.decimals) || p.asset.decimals < 0 || p.asset.decimals > 18 ||
      !["approval", "swap"].includes(p.stage)) return null;
  return p;
}

/** Convert dollar-denominated launch targets using the displayed pool spot price.
 * This is a launch configuration estimate, not an oracle or guaranteed dollar value. */
export function quoteUnitsForUsdc(usdc6: bigint, sqrtPriceX96: bigint, usdcFirst: boolean): bigint {
  if (usdc6 <= 0n || sqrtPriceX96 <= 0n) throw new Error("Invalid price");
  const square = sqrtPriceX96 * sqrtPriceX96, q192 = 1n << 192n;
  const n = usdcFirst ? usdc6 * square / q192 : usdc6 * q192 / square;
  if (n <= 0n) throw new Error("Price rounds to zero");
  return n;
}
