// PotatoLPRouter — the terminal's LP fee router (money path; the USER signs).
//
// A thin, immutable, non-owning wrapper in front of the Uniswap v3
// NonfungiblePositionManager. It skims a bps fee to the treasury and then mints
// with `recipient = msg.sender`, so positions are always owned by the user and
// the router never takes custody beyond the transaction.
//
// WHAT IT FEES (deliberately narrow):
//   - ADD liquidity (single, increase, and the multi-position ladder): fee on the
//     ETH side (two-sided) or the token side (single-sided), skimmed BEFORE the mint.
//   - CLAIM earned fees (`collectFees`): fee on the WETH side of the FEES ONLY.
// WHAT IT NEVER FEES:
//   - Removing / closing a position. Principal is never taxed, so there is no
//     remove path here at all; the UI keeps routing decreaseLiquidity + collect
//     straight to the NPM.
//
// ACTIVATION: everything here is inert until NEXT_PUBLIC_LP_ROUTER is set to the
// deployed address. While unset, `hasLpRouter` is false and every call site falls
// back to talking to the NPM directly (exactly today's behavior), so this ships
// safely before the contract exists.
//
// NOTE for the claim path: `collectFees` requires the caller to have approved the
// router as an operator on the position NFT first (NPM.setApprovalForAll(router,
// true), or approve(router, tokenId)). It is owner-only and reverts NotWethPair
// on a pool with no WETH side, so non-WETH pairs must claim via the NPM.

import { parseAbi, type Address } from "viem";

/**
 * Deployed router, or "" while it does not exist yet.
 *
 * Both names are read: the chain-suffixed one the deploy script prints (matching
 * the NEXT_PUBLIC_PAD_ADDRESS_ROBINHOOD convention) takes precedence, with the
 * short name as a fallback. Next.js inlines process.env at build time only for
 * statically-written keys, so both must be spelled out literally here.
 */
export const LP_ROUTER_ADDRESS = (process.env.NEXT_PUBLIC_LP_ROUTER_ADDRESS_ROBINHOODMAINNET ||
  process.env.NEXT_PUBLIC_LP_ROUTER ||
  "") as string;

/** True once a real router address is configured. Every write path checks this. */
export const hasLpRouter = /^0x[0-9a-fA-F]{40}$/.test(LP_ROUTER_ADDRESS);

/** Router address, narrowed. Only read it when `hasLpRouter` is true. */
export const lpRouter = LP_ROUTER_ADDRESS as Address;

/** Fee the deployed router charges, in bps (100 = 1%). Display only; the
 *  contract's own immutable `feeBps()` is the source of truth on-chain. */
export const LP_ROUTER_FEE_BPS = Number(process.env.NEXT_PUBLIC_LP_ROUTER_FEE_BPS ?? "100");

/** Max positions a single ladder mint can create (contract constant). */
export const ROUTER_MAX_POSITIONS = 20;

/**
 * One sub-position for the multi-position (ladder / shape) mints. `amountEth` is
 * the WETH-side amount and `amountToken` the launched-token side, regardless of
 * on-chain token0/token1 ordering — the router maps them by address.
 */
export interface MintPos {
  tickLower: number;
  tickUpper: number;
  amountEth: bigint;
  amountToken: bigint;
  amountEthMin: bigint;
  amountTokenMin: bigint;
}

export const LP_ROUTER_ABI = parseAbi([
  "struct MintPos { int24 tickLower; int24 tickUpper; uint256 amountEth; uint256 amountToken; uint256 amountEthMin; uint256 amountTokenMin; }",
  // ADD — fee skimmed off the funded side before minting to msg.sender.
  "function addTwoSided(address token, uint24 fee, int24 tickLower, int24 tickUpper, uint256 tokenAmount, uint256 amountEthMin, uint256 amountTokenMin, uint256 deadline) payable returns (uint256 tokenId)",
  "function addSingleSided(address token, uint24 fee, int24 tickLower, int24 tickUpper, uint256 tokenAmount, uint256 amountTokenMin, uint256 deadline) returns (uint256 tokenId)",
  "function increaseTwoSided(uint256 tokenId, address token, uint256 tokenAmount, uint256 amountEthMin, uint256 amountTokenMin, uint256 deadline) payable returns (uint128 liquidity)",
  "function increaseSingleSided(uint256 tokenId, address token, uint256 tokenAmount, uint256 amountTokenMin, uint256 deadline) returns (uint128 liquidity)",
  // ADD MANY — fee skimmed ONCE off the total, then each position minted.
  "function addTwoSidedMany(address token, uint24 fee, MintPos[] positions, uint256 deadline) payable returns (uint256[] tokenIds)",
  "function addSingleSidedMany(address token, uint24 fee, uint256 tokenAmount, MintPos[] positions, uint256 deadline) returns (uint256[] tokenIds)",
  // CLAIM — 1% of the WETH side of EARNED fees. Needs NFT operator approval.
  "function collectFees(uint256 tokenId) returns (uint256 ethToUser, uint256 tokenToUser)",
  // CLAIM MANY — the same 1% per position, batched into one signature, so
  // "Collect all" is fee-taking too. Reverts BadPositionCount past MAX_POSITIONS
  // and NotWethPair if ANY id lacks a WETH side, so callers must pass only
  // router-routable positions.
  "function collectFeesMany(uint256[] tokenIds) returns (uint256 ethToUser)",
  // views
  "function npm() view returns (address)",
  "function weth() view returns (address)",
  "function treasury() view returns (address)",
  "function feeBps() view returns (uint16)",
]);

/** NPM operator-approval surface, needed before router-routed fee claims. */
export const NPM_APPROVAL_ABI = parseAbi([
  "function setApprovalForAll(address operator, bool approved)",
  "function isApprovedForAll(address owner, address operator) view returns (bool)",
  "function getApproved(uint256 tokenId) view returns (address)",
]);

/** Fee taken off a gross amount, and what is left to deploy. */
export function applyRouterFee(gross: bigint, feeBps = LP_ROUTER_FEE_BPS): { fee: bigint; net: bigint } {
  if (gross <= 0n || feeBps <= 0) return { fee: 0n, net: gross > 0n ? gross : 0n };
  const fee = (gross * BigInt(feeBps)) / 10_000n;
  return { fee, net: gross - fee };
}
