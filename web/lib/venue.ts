// Venue-aware pool access.
//
// Robinhood Chain hosts BOTH of the AMMs this app launches into: Uniswap V3, and
// up.'s Slipstream engine. They are close enough that a wrong guess compiles and
// often even executes, and different enough that the result is wrong. This module
// is the one place that knows how they differ, so no call site has to.
//
// The differences that actually bite:
//
//   * A pool is keyed by FEE on Uniswap and by TICK SPACING on Slipstream. Both
//     are 3-byte ints in the same slot of a path, so they are trivially confused.
//     1% is 10000 (fee) on Uniswap and 2000 (spacing) on up.; 200 on up. is 0.3%.
//   * `slot0` returns 7 fields on Uniswap and 6 on Slipstream, which has no
//     `feeProtocol`. Decoding the wrong shape reverts, loudly.
//   * `ticks` returns 8 fields on Uniswap and 10 on Slipstream, moving the two
//     fee-growth words from indices 2,3 to 3,4. This one does NOT reliably
//     revert: a static tuple decode only needs returndata to be at least the
//     wanted size, so an 8-field read of a 10-field return succeeds and hands
//     back the wrong words whenever they happen to decode. Nothing in the
//     frontend reads `ticks` today, which is why the ABI below omits it rather
//     than offering a footgun.
//   * Uniswap's router here is SwapRouter02, whose `exactInputSingle` struct has
//     NO deadline; up. ships the original SwapRouter, which has one.
//   * up.'s swap fee is DYNAMIC, resolved per-swap from a replaceable module.
//     Never compute an expected output from a constant rate on that venue.
//
// Addresses, the pool key and per-venue settings live in lib/config.ts
// (`VenueConfig`, `venueFor`); this module holds only the ABIs.

// ---------------------------------------------------------------------------
// Slipstream ABIs (only the pieces the frontend touches)
// ---------------------------------------------------------------------------

/**
 * Slipstream CLPool, read-side only.
 *
 * `slot0` has SIX outputs where Uniswap has seven. That is the whole reason this
 * ABI exists separately: a pool read with the wrong one yields no result, and
 * under wagmi's `allowFailure` that surfaces as a missing price rather than an
 * error anyone would notice.
 */
export const clPoolAbi = [
  {
    inputs: [],
    name: "slot0",
    outputs: [
      { internalType: "uint160", name: "sqrtPriceX96", type: "uint160" },
      { internalType: "int24", name: "tick", type: "int24" },
      { internalType: "uint16", name: "observationIndex", type: "uint16" },
      { internalType: "uint16", name: "observationCardinality", type: "uint16" },
      { internalType: "uint16", name: "observationCardinalityNext", type: "uint16" },
      { internalType: "bool", name: "unlocked", type: "bool" },
    ],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [],
    name: "liquidity",
    outputs: [{ internalType: "uint128", name: "", type: "uint128" }],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [],
    name: "token0",
    outputs: [{ internalType: "address", name: "", type: "address" }],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [],
    name: "token1",
    outputs: [{ internalType: "address", name: "", type: "address" }],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [],
    name: "fee",
    outputs: [{ internalType: "uint24", name: "", type: "uint24" }],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [],
    name: "tickSpacing",
    outputs: [{ internalType: "int24", name: "", type: "int24" }],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [],
    name: "gauge",
    outputs: [{ internalType: "address", name: "", type: "address" }],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [],
    name: "unstakedFee",
    outputs: [{ internalType: "uint24", name: "", type: "uint24" }],
    stateMutability: "view",
    type: "function",
  },
] as const;

/**
 * up.'s SwapRouter (the ORIGINAL, not SwapRouter02): `deadline` is a struct
 * field, so a swap needs no `multicall(deadline, ...)` wrapper to be safe from
 * being held in the mempool and executed later.
 */
export const slipstreamSwapRouterAbi = [
  {
    inputs: [
      {
        components: [
          { internalType: "address", name: "tokenIn", type: "address" },
          { internalType: "address", name: "tokenOut", type: "address" },
          { internalType: "int24", name: "tickSpacing", type: "int24" },
          { internalType: "address", name: "recipient", type: "address" },
          { internalType: "uint256", name: "deadline", type: "uint256" },
          { internalType: "uint256", name: "amountIn", type: "uint256" },
          { internalType: "uint256", name: "amountOutMinimum", type: "uint256" },
          { internalType: "uint160", name: "sqrtPriceLimitX96", type: "uint160" },
        ],
        internalType: "struct ISwapRouter.ExactInputSingleParams",
        name: "params",
        type: "tuple",
      },
    ],
    name: "exactInputSingle",
    outputs: [{ internalType: "uint256", name: "amountOut", type: "uint256" }],
    stateMutability: "payable",
    type: "function",
  },
  {
    inputs: [
      { internalType: "uint256", name: "amountMinimum", type: "uint256" },
      { internalType: "address", name: "recipient", type: "address" },
    ],
    name: "unwrapWETH9",
    outputs: [],
    stateMutability: "payable",
    type: "function",
  },
  {
    inputs: [
      { internalType: "uint256", name: "amountMinimum", type: "uint256" },
      { internalType: "address", name: "recipient", type: "address" },
      { internalType: "uint256", name: "feeBips", type: "uint256" },
      { internalType: "address", name: "feeRecipient", type: "address" },
    ],
    name: "unwrapWETH9WithFee",
    outputs: [],
    stateMutability: "payable",
    type: "function",
  },
  {
    inputs: [{ internalType: "bytes[]", name: "data", type: "bytes[]" }],
    name: "multicall",
    outputs: [{ internalType: "bytes[]", name: "results", type: "bytes[]" }],
    stateMutability: "payable",
    type: "function",
  },
  {
    inputs: [],
    name: "refundETH",
    outputs: [],
    stateMutability: "payable",
    type: "function",
  },
] as const;

/**
 * up.'s QuoterV2. Same shape as Uniswap's except `fee` is `tickSpacing`.
 * Marked `view` so wagmi read hooks accept it; the deployed function is
 * non-payable but has no side effects worth preserving.
 */
export const slipstreamQuoterAbi = [
  {
    inputs: [
      {
        components: [
          { internalType: "address", name: "tokenIn", type: "address" },
          { internalType: "address", name: "tokenOut", type: "address" },
          { internalType: "uint256", name: "amountIn", type: "uint256" },
          { internalType: "int24", name: "tickSpacing", type: "int24" },
          { internalType: "uint160", name: "sqrtPriceLimitX96", type: "uint160" },
        ],
        internalType: "struct IQuoterV2.QuoteExactInputSingleParams",
        name: "params",
        type: "tuple",
      },
    ],
    name: "quoteExactInputSingle",
    outputs: [
      { internalType: "uint256", name: "amountOut", type: "uint256" },
      { internalType: "uint160", name: "sqrtPriceX96After", type: "uint160" },
      { internalType: "uint32", name: "initializedTicksCrossed", type: "uint32" },
      { internalType: "uint256", name: "gasEstimate", type: "uint256" },
    ],
    stateMutability: "view",
    type: "function",
  },
] as const;

/**
 * `slot0` reduced to the two fields every venue agrees on: the price and the tick.
 *
 * This ABI reads a Uniswap V3 pool AND an up. pool correctly, with no venue
 * branch. A static tuple decode only requires the returndata to be at least the
 * size it wants, so asking for two words of a seven-word or six-word return
 * succeeds either way and ignores the rest. `sqrtPriceX96` and `tick` occupy
 * slots 0 and 1 on both, so both values are right.
 *
 * Prefer this anywhere the caller only needs a PRICE. It removes the whole
 * "forgot to pass the venue" failure mode, which is worth more than the extra
 * fields, and those fields are unread here anyway. Verified live against
 * Uniswap's CHIP/WETH pool and up.'s ONLYUP/WETH pool.
 *
 * Do NOT extend this toward the full shape. Six fields is precisely what breaks:
 * against a Uniswap pool, slot 5 is `feeProtocol` (uint8) where Slipstream has
 * `unlocked` (bool), and the decode fails on any value that is not 0 or 1.
 */
export const poolPriceAbi = [
  {
    inputs: [],
    name: "slot0",
    outputs: [
      { internalType: "uint160", name: "sqrtPriceX96", type: "uint160" },
      { internalType: "int24", name: "tick", type: "int24" },
    ],
    stateMutability: "view",
    type: "function",
  },
] as const;

/**
 * The `recipient` value that means "keep the swap output inside the router", so a
 * follow-up call in the same multicall can unwrap it and pay out native ETH.
 *
 * The two router generations spell this differently, and the difference is silent
 * money:
 *
 *   SwapRouter02 (Uniswap here)  ->  address(2), its ADDRESS_THIS sentinel
 *   SwapRouter   (up. ships this) ->  address(0), per "allow swapping to the
 *                                     router address with address 0"
 *
 * Passing Uniswap's sentinel to up.'s router sends the WETH to 0x…02 instead of
 * holding it, and the subsequent `unwrapWETH9` reverts on a zero balance. That
 * fails closed rather than losing funds, but it breaks every in-app sell on up.
 * The inverse (address(0) to SwapRouter02) is worse: that router has no such
 * special case, so the output would go to the zero address and be gone.
 *
 * Verified against up.'s deployed router source, which contains no ADDRESS_THIS
 * and no address(2) anywhere.
 */
export function keepInRouterRecipient(dex: "univ3" | "slipstream"): `0x${string}` {
  return dex === "slipstream"
    ? "0x0000000000000000000000000000000000000000"
    : "0x0000000000000000000000000000000000000002";
}

/**
 * higher.fm's buy-side fee router. See contracts/contracts/HigherFeeRouter.sol.
 *
 * `previewFee` is the important one for callers: the fee comes off the input
 * BEFORE the swap, so a quote taken against the gross amount produces an
 * `amountOutMinimum` the swap can never reach and every buy reverts. Always quote
 * against the `swapIn` this returns.
 */
export const higherFeeRouterAbi = [
  {
    inputs: [
      { internalType: "address", name: "token", type: "address" },
      { internalType: "int24", name: "tickSpacing", type: "int24" },
      { internalType: "uint256", name: "amountOutMinimum", type: "uint256" },
      { internalType: "uint256", name: "deadline", type: "uint256" },
      { internalType: "address", name: "recipient", type: "address" },
    ],
    name: "buy",
    outputs: [{ internalType: "uint256", name: "amountOut", type: "uint256" }],
    stateMutability: "payable",
    type: "function",
  },
  {
    inputs: [{ internalType: "uint256", name: "ethIn", type: "uint256" }],
    name: "previewFee",
    outputs: [
      { internalType: "uint256", name: "fee", type: "uint256" },
      { internalType: "uint256", name: "swapIn", type: "uint256" },
    ],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [],
    name: "buyFeeBps",
    outputs: [{ internalType: "uint16", name: "", type: "uint16" }],
    stateMutability: "view",
    type: "function",
  },
] as const;
