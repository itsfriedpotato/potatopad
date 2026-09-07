/// Reading a Uniswap v4 pool on Arc.
///
/// THE ONE THING THAT CHANGES EVERYTHING: A v4 POOL IS NOT A CONTRACT.
///
/// In v3 a pool is a deployed contract. It has an address, you call `slot0()`
/// on it, and you filter its `Swap` events by that address. Every price, chart,
/// holder table and trade feed in this app hangs off "the pool address".
///
/// In v4 there is no pool contract. A pool is a `bytes32` PoolId, the keccak of
/// five fields - the two currencies, the fee, the tick spacing and the hook
/// address. Every pool on the chain lives inside one shared PoolManager, and it
/// is read through a separate view contract, StateView. Events come from the
/// singleton and carry the PoolId as an indexed topic.
///
/// So anywhere this app holds a pool address and does something with it, that
/// concept becomes a PoolId plus a StateView call. This module is that seam and
/// nothing else: no formatting, no React, no pad-specific knowledge.
///
/// WHY THIS EXISTS BEFORE ANY v4 PAD IS DEPLOYED. Arc's v4 deployment is live
/// and carries real pools today, so every function here is verifiable against
/// the chain right now. What cannot be built yet is the part that needs OUR
/// Portal - which token maps to which PoolId, and what a launch's opening tick
/// was. Those are a lookup away once a Portal exists; the arithmetic below is
/// not, and getting it wrong is a factor of 1e12 rather than a rounding error.
///
/// TWO ARC-SPECIFIC TRAPS, BOTH ALREADY PAID FOR ONCE IN THIS REPOSITORY.
///
///   1. The gas token IS USDC, and it exists in two forms that are ONE balance:
///      a native form at 18 decimals, and an ERC-20 view at
///      `0x3600…0000` at 6 decimals, exactly 1e12 apart. v4 pools quote the
///      ERC-20 view. Anything that formats an amount has to carry WHICH form it
///      holds, not just a number.
///   2. A launched token sorts either side of `0x3600…0000` - measured at 40.2%
///      below over the whole history of v4 on Arc - so NOTHING here may assume
///      an ordering. Every function that could care takes the orientation
///      explicitly rather than deriving it from a guess.
import {encodeAbiParameters, keccak256, parseAbi, type Address, type Hex} from "viem";

/// Arc's v4 deployment. These are not the canonical mainnet addresses: probing
/// those alone gives the wrong answer, because they are empty on Arc.
export const ARC_V4 = {
    poolManager: "0x8366a39CC670B4001A1121B8F6A443A643e40951" as Address,
    positionManager: "0x6049c9a0e26405C0985f9E3685C87d0aE917f82B" as Address,
    stateView: "0xF3334192D15450CdD385c8B70e03f9A6bD9E673b" as Address,
} as const;

/// The 6-decimal ERC-20 view of Arc's gas token, which is what v4 pools quote.
export const USDC_6: Address = "0x3600000000000000000000000000000000000000";

/// The five fields that ARE the pool. Order is load-bearing: it is the order
/// they are hashed in, and `currency0` must sort below `currency1`.
export type PoolKey = {
    currency0: Address;
    currency1: Address;
    fee: number;
    tickSpacing: number;
    hooks: Address;
};

/// Sort two currencies the way v4 requires, and say which side the token landed
/// on. The boolean is returned rather than recomputed by callers because
/// recomputing it is exactly where an ordering assumption creeps back in.
export function orderCurrencies(
    token: Address,
    quote: Address = USDC_6,
): {currency0: Address; currency1: Address; tokenIsToken0: boolean} {
    const tokenIsToken0 = BigInt(token) < BigInt(quote);
    return tokenIsToken0
        ? {currency0: token, currency1: quote, tokenIsToken0}
        : {currency0: quote, currency1: token, tokenIsToken0};
}

/// v4's PoolId: `keccak256(abi.encode(key))` over the five-word struct.
///
/// Hashed in place as a struct, NOT as five loose values, and the difference is
/// not cosmetic - `abi.encode` of a struct pads each field to a word in
/// declaration order, so a hand-rolled concatenation that packs instead
/// produces a plausible-looking hash that names no pool.
export function poolId(key: PoolKey): Hex {
    return keccak256(
        encodeAbiParameters(
            [
                {
                    type: "tuple",
                    components: [
                        {name: "currency0", type: "address"},
                        {name: "currency1", type: "address"},
                        {name: "fee", type: "uint24"},
                        {name: "tickSpacing", type: "int24"},
                        {name: "hooks", type: "address"},
                    ],
                },
            ],
            [key],
        ),
    );
}

/// The PoolId for a token paired against Arc's 6-decimal USDC view.
export function poolIdFor(
    token: Address,
    opts: {fee: number; tickSpacing: number; hooks?: Address; quote?: Address},
): {id: Hex; key: PoolKey; tokenIsToken0: boolean} {
    const {currency0, currency1, tokenIsToken0} = orderCurrencies(token, opts.quote ?? USDC_6);
    const key: PoolKey = {
        currency0,
        currency1,
        fee: opts.fee,
        tickSpacing: opts.tickSpacing,
        // The zero address is a real, common value here - it means "no hook" -
        // so it is a default rather than a sentinel for "unset".
        hooks: opts.hooks ?? "0x0000000000000000000000000000000000000000",
    };
    return {id: poolId(key), key, tokenIsToken0};
}

export const stateViewAbi = parseAbi([
    "function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)",
    "function getLiquidity(bytes32 poolId) view returns (uint128)",
    "function poolManager() view returns (address)",
]);

/// The PoolManager's `Swap`, for replaying trades. `id` is indexed, which is
/// what makes filtering by pool possible at all now that every pool shares one
/// emitter.
export const poolManagerAbi = parseAbi([
    "event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)",
    "event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)",
]);

const Q96 = 2n ** 96n;
/// 1e18, the fixed point the rest of this app already prices in.
const WAD = 10n ** 18n;

/// A pool has never been initialized when its price reads zero.
///
/// This is a STATE read, not a code read, and that distinction is the whole
/// difference from v3: there is no pool contract whose absence could be
/// detected, so "does this pool exist" is `sqrtPriceX96 != 0` and nothing else.
export function poolExists(sqrtPriceX96: bigint): boolean {
    return sqrtPriceX96 !== 0n;
}

/// The price of one whole token, in whole units of the quote, as an 18-decimal
/// fixed point.
///
/// `sqrtPriceX96` is `sqrt(price of currency1 in terms of currency0) * 2**96`,
/// and it is expressed in the currencies' own base units. Two corrections turn
/// it into something a person can read, and BOTH are needed:
///
///   - ORIENTATION. If the token is currency0 the raw ratio is already
///     quote-per-token; if it is currency1 the ratio is the other way up and
///     has to be inverted. Assuming either way is wrong 40% of the time on Arc.
///   - DECIMALS. The raw ratio is base units per base unit. A token at 18
///     decimals against a quote at 6 is off by 1e12 before the shift, which is
///     the same factor that has already mispriced a pool in this project once.
///
/// Squaring before dividing keeps the precision: `(sqrt * sqrt)` first, then one
/// division, rather than dividing twice and truncating twice.
export function priceFromSqrtX96(
    sqrtPriceX96: bigint,
    tokenIsToken0: boolean,
    tokenDecimals = 18,
    quoteDecimals = 6,
): bigint {
    if (sqrtPriceX96 <= 0n) return 0n;

    // ratioX192 = (currency1 per currency0) * 2**192, in base units.
    const ratioX192 = sqrtPriceX96 * sqrtPriceX96;
    const X192 = Q96 * Q96;

    const tokenUnit = 10n ** BigInt(tokenDecimals);
    const quoteUnit = 10n ** BigInt(quoteDecimals);

    if (tokenIsToken0) {
        // quote per token = ratio, scaled from base units to whole units.
        return (ratioX192 * tokenUnit * WAD) / (X192 * quoteUnit);
    }
    // The token is currency1, so the ratio is token-per-quote and inverts.
    // Guarded because a pool at the very bottom of the domain can square to a
    // value that would otherwise divide by zero after the shift.
    const denom = ratioX192 * quoteUnit;
    if (denom === 0n) return 0n;
    return (X192 * tokenUnit * WAD) / denom;
}

/// Fully diluted valuation, in the quote's own 6-decimal units.
///
/// Takes the price this module produced rather than a sqrt, so a caller cannot
/// accidentally apply the decimal correction twice - which is the failure this
/// signature exists to make awkward.
export function fdvUsdc6(priceWad: bigint, totalSupply: bigint, tokenDecimals = 18): bigint {
    if (priceWad <= 0n || totalSupply <= 0n) return 0n;
    const tokenUnit = 10n ** BigInt(tokenDecimals);
    // price is quote-per-whole-token at 1e18; supply is in base units.
    return (priceWad * totalSupply * 1_000_000n) / (tokenUnit * WAD);
}

/// Which side of a v4 `Swap` the trader gave, from the pool's point of view.
///
/// v4 signs its amounts from the POOL's perspective: negative is leaving the
/// pool, positive is entering it. So a buy of the token is the leg where the
/// token amount is negative. Callers get the quote and token legs already
/// oriented, as unsigned magnitudes plus a direction, because every place this
/// app previously did that inline got the sign convention slightly different.
export function readSwapLegs(
    amount0: bigint,
    amount1: bigint,
    tokenIsToken0: boolean,
): {isBuy: boolean; tokenAmount: bigint; quoteAmount: bigint} {
    const tokenRaw = tokenIsToken0 ? amount0 : amount1;
    const quoteRaw = tokenIsToken0 ? amount1 : amount0;
    const abs = (x: bigint) => (x < 0n ? -x : x);
    return {
        // Tokens leaving the pool is somebody buying them.
        isBuy: tokenRaw < 0n,
        tokenAmount: abs(tokenRaw),
        quoteAmount: abs(quoteRaw),
    };
}
