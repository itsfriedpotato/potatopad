// Add-liquidity helpers for a token's Uniswap V3 pool (the ADD LP card).
//
// Users mint their OWN full-range position — an NFT they own: they earn the
// pool's fees and can collect them. This is separate from the locked pad/curve
// liquidity. Math ported from pond_rh's /liquidity direct-NPM path.

import { parseAbi } from "viem";

/** NonfungiblePositionManager surface used by the ADD LP card. */
export const NPM_ABI = parseAbi([
  "function mint((address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, address recipient, uint256 deadline) params) payable returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)",
  // Adds to an EXISTING position (grow the same NFT instead of minting a new
  // one). Payable and, like mint, wraps native ETH for the WETH side inside the
  // NPM via the periphery `pay()` path, so a `multicall([increaseLiquidity,
  // refundETH])` with a `value` needs only the launched token's ERC20 approval.
  "function increaseLiquidity((uint256 tokenId, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, uint256 deadline) params) payable returns (uint128 liquidity, uint256 amount0, uint256 amount1)",
  "function multicall(bytes[] data) payable returns (bytes[] results)",
  "function refundETH() payable",
  // Reading a wallet's positions.
  "function balanceOf(address owner) view returns (uint256)",
  "function tokenOfOwnerByIndex(address owner, uint256 index) view returns (uint256)",
  "function positions(uint256 tokenId) view returns (uint96 nonce, address operator, address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128, uint128 tokensOwed0, uint128 tokensOwed1)",
  // Claiming fees (a static call with MAX_UINT128 maxes is the live fee read).
  "function collect((uint256 tokenId, address recipient, uint128 amount0Max, uint128 amount1Max) params) payable returns (uint256 amount0, uint256 amount1)",
  // Withdrawing (closing) a position: decreaseLiquidity moves the principal into
  // tokensOwed, then `collect` sweeps principal + fees to the owner. Run as a
  // single `multicall([decreaseLiquidity, collect])` so one signature exits.
  // `burn` destroys the now-empty NFT (only after liquidity AND tokensOwed are 0).
  "function decreaseLiquidity((uint256 tokenId, uint128 liquidity, uint256 amount0Min, uint256 amount1Min, uint256 deadline) params) payable returns (uint256 amount0, uint256 amount1)",
  "function burn(uint256 tokenId) payable",
]);

export const MAX_UINT128 = 2n ** 128n - 1n;

/** Full range for the 1% fee tier (tick spacing 200): MIN/MAX usable ticks. */
export const FULL_RANGE = { tickLower: -887200, tickUpper: 887200 } as const;

const Q96 = 1n << 96n;
const Q192 = 2n ** 192n;

/**
 * sqrt(1.0001^tick) * 2^96. Float-derived — precise enough for display amounts
 * (mints/collects always use on-chain amounts, never these).
 */
export function sqrtRatioAtTick(tick: number): bigint {
  return BigInt(Math.round(Math.pow(1.0001, tick / 2) * 2 ** 96));
}

/**
 * Raw token amount needed to pair with a given WETH amount (wei) at the current
 * price, for a full-range position. `sqrtPriceX96` encodes sqrt(token1/token0)
 * over RAW amounts, so token decimals are baked into the ratio. Exact bigint.
 *
 *   - WETH is token0 → token is token1 → tokenRaw = weth·sqrt²/2^192
 *   - WETH is token1 → token is token0 → tokenRaw = weth·2^192/sqrt²
 */
export function tokenForWeth(
  wethWei: bigint,
  sqrtPriceX96: bigint,
  wethIsToken0: boolean,
): bigint {
  if (sqrtPriceX96 === 0n) return 0n;
  return wethIsToken0
    ? (wethWei * sqrtPriceX96 * sqrtPriceX96) / Q192
    : (wethWei * Q192) / (sqrtPriceX96 * sqrtPriceX96);
}

/**
 * Actual WETH/token amounts a position holds RIGHT NOW, given its band and the
 * current price (Uniswap getAmountsForLiquidity). Correct for out-of-range
 * positions: below the band it's 100% token0, above it 100% token1.
 */
export function positionAmounts(
  liquidity: bigint,
  sqrtCurrentX96: bigint,
  tickLower: number,
  tickUpper: number,
  wethIsToken0: boolean,
): { weth: bigint; token: bigint } {
  if (liquidity === 0n || sqrtCurrentX96 === 0n) return { weth: 0n, token: 0n };
  const sa = sqrtRatioAtTick(tickLower);
  const sb = sqrtRatioAtTick(tickUpper);
  let s = sqrtCurrentX96;
  if (s < sa) s = sa;
  if (s > sb) s = sb;
  // amount0 = L·(sb − s)·2^96 / (s·sb) ; amount1 = L·(s − sa) / 2^96
  const amount0 = sb > s ? (liquidity * (sb - s) * Q96) / (s * sb) : 0n;
  const amount1 = s > sa ? (liquidity * (s - sa)) / Q96 : 0n;
  return wethIsToken0
    ? { weth: amount0, token: amount1 }
    : { weth: amount1, token: amount0 };
}
