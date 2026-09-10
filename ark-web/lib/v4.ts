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
///
/// `universalRouter` is the one that ACTUALLY CARRIES OUR POOLS' TRADES, and it
/// was chosen from live logs rather than from a document: every `Swap` on the
/// LOCK pool in the last 9,000 blocks names it in topic 2, and its
/// `poolManager()` returns the singleton above. `ARC.UNIVERSAL_ROUTER` in
/// lib/arc.ts is a DIFFERENT address that also answers `poolManager()` - there
/// are two v4 routers on this chain - and nothing in the app reads it. Do not
/// reconcile the two by picking the other one.
export const ARC_V4 = {
    poolManager: "0x8366a39CC670B4001A1121B8F6A443A643e40951" as Address,
    positionManager: "0x6049c9a0e26405C0985f9E3685C87d0aE917f82B" as Address,
    stateView: "0xF3334192D15450CdD385c8B70e03f9A6bD9E673b" as Address,
    universalRouter: "0x4fca4a51ab4f23a7447b3284fbd7d73289a89fb1" as Address,
    /// Canonical, and PRESENT on Arc - which contradicts `ARC_V4_NOTES.md`,
    /// written while it was still unlocated. Verified two ways: it holds code at
    /// the canonical address, and that address appears as an immutable inside
    /// `universalRouter`'s own runtime bytecode, so it is the Permit2 that
    /// router will actually consult.
    permit2: "0x000000000022D473030F116dDEE9F6B43aC78BA3" as Address,
} as const;

/// The pool every Argus v4 launch opens, as the Portal's own constants.
///
/// ONE COPY, because these are two thirds of a PoolId. They lived as a
/// module-local pair in the token page's chain.ts and as bare literals in
/// lib/board.ts, and a pool id built from a different spacing is not a wrong
/// number - it names a pool that does not exist, and every read against it
/// answers zero without failing.
export const V4_POOL_FEE = 10_000;
export const V4_TICK_SPACING = 200;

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

/// The two reads that make a v4 pool readable at all, as multicall entries.
///
/// 🔴 THIS IS WHAT `slot0()` AND `liquidity()` BECOME, and it is a
/// function rather than a note because getting there by hand is what broke the
/// trade panel: it called both of those on the address the page hands it, that
/// address is the singleton PoolManager, and the PoolManager has neither
/// getter. All three of its reads reverted, every quote on the v4 line read
/// "Could not read the pool", and nobody could buy or sell from the site.
///
/// Returned as descriptors rather than executed so that a caller batching other
/// reads at the same block - the token page reads a splitter's range in the
/// same call - can spread them into its own multicall instead of paying a
/// second round trip to keep one copy of the address and the ABI.
export function v4StateCalls(poolIdHex: Hex) {
    return [
        {
            address: ARC_V4.stateView,
            abi: stateViewAbi,
            functionName: "getSlot0",
            args: [poolIdHex],
        },
        {
            address: ARC_V4.stateView,
            abi: stateViewAbi,
            functionName: "getLiquidity",
            args: [poolIdHex],
        },
    ] as const;
}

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

/// Which side of a `Swap` the trader took, for either venue.
///
/// 🔴 THE TWO VENUES SIGN THEIR AMOUNTS FROM OPPOSITE SIDES, AND `venue` IS
/// REQUIRED BECAUSE OF IT. This function shipped with one convention for both
/// and was wrong about v4 for every hooked launch on the pad: the token page
/// labelled buys SELL, the tape did the same, and the PnL keeper wrote the
/// inverted word into `argus_fills.kind`, so cost basis was folded backwards.
///
///   v3  signs from the POOL's side.    A negative leg LEFT the pool.
///   v4  signs from the SWAPPER's side. A negative leg is what the SWAPPER PAID.
///
/// So a buy of the token is `tokenRaw < 0` on v3 and `tokenRaw > 0` on v4, and
/// the two are exact inverses - which is why nothing threw and nothing looked
/// broken until somebody read a price column next to a side column.
///
/// 🔴 MEASURED, NOT READ OFF A DOC. `sqrtPriceX96` is emitted INSIDE the swap
/// log, so the direction the pool actually moved is knowable from the logs
/// alone, with no opinion about which token is which. Liquidity changes do not
/// move it, so the change across two consecutive swaps in one pool is that
/// swap's own impact. Correlating `sign(amount0)` against that direction on Arc
/// mainnet:
///
///   v4  48 consecutive pairs over 13 pools:  48 swapper, 0 pool
///   v3 217 consecutive pairs over 67 pools:   0 swapper, 217 pool
///
/// Unanimous both ways, and `v4.test.ts` pins a real Arc pair so the claim is
/// re-checkable rather than a number in a comment. Do not "simplify" the
/// parameter away: it is the compiler's job to make a new call site answer this
/// question, because a default is exactly how the wrong answer survived.
///
/// Callers get the quote and token legs already oriented, as unsigned
/// magnitudes plus a direction, because every place this app previously did
/// that inline got the sign convention slightly different.
export function readSwapLegs(
    amount0: bigint,
    amount1: bigint,
    tokenIsToken0: boolean,
    venue: "v3" | "v4",
): {isBuy: boolean; tokenAmount: bigint; quoteAmount: bigint} {
    const tokenRaw = tokenIsToken0 ? amount0 : amount1;
    const quoteRaw = tokenIsToken0 ? amount1 : amount0;
    const abs = (x: bigint) => (x < 0n ? -x : x);
    return {
        // v3: tokens leaving the pool is somebody buying them.
        // v4: the swapper RECEIVING tokens is the same event, opposite sign.
        isBuy: venue === "v3" ? tokenRaw < 0n : tokenRaw > 0n,
        tokenAmount: abs(tokenRaw),
        quoteAmount: abs(quoteRaw),
    };
}

// ---------------------------------------------------------------------------
// Replaying trades
// ---------------------------------------------------------------------------

/// `Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)`.
///
/// Computed from the signature and pinned, then checked against a real Arc log
/// in `v4.test.ts`. Pinned rather than derived at runtime because it is a
/// constant of somebody else's contract: deriving it every call would spend
/// work to re-answer a question that cannot change, and hide a typo in the
/// signature behind a hash that looks fine.
export const V4_SWAP_TOPIC =
    "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f" as const;

/// `Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)`.
export const V4_INITIALIZE_TOPIC =
    "0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438" as const;

/// The `eth_getLogs` filter for one pool's swaps.
///
/// THE FILTER INVERTS FROM v3 AND IT INVERTS IN OUR FAVOUR. In v3 the address
/// selects the pool and the topic selects the event. In v4 the address is the
/// one PoolManager every pool shares and the POOL IS A TOPIC, so the node does
/// the filtering rather than handing back every swap on the chain for us to
/// sift. Sifting client-side is not merely slower, it is a different failure:
/// under Arc's block cap a chain-wide sweep returns a page of other pools'
/// swaps and silently truncates before reaching this pool's.
///
/// Arc caps `eth_getLogs` at 10,000 blocks on the REQUEST and refuses the whole
/// call rather than truncating, so callers must page. `BLOCK_SECONDS` on Arc is
/// 0.506, measured, so 10,000 blocks is about 84 minutes of chain.
/// ONE ID OR MANY. A topic slot holding an ARRAY is an OR across those values,
/// so several pools can be asked for in a single request - which is what lets a
/// caller sweeping the whole board pay one request per page rather than one per
/// pool. A single id still behaves exactly as it did; the array is an addition,
/// not a change.
///
/// Every pool in one request is only safe because the id comes back in the log:
/// `decodeSwapLog` reads `topics[1]`, so the answers can be bucketed by pool
/// afterwards. A filter that could not be un-mixed would be worse than several
/// requests, not better.
export function swapLogFilter(
    poolIdHex: Hex | readonly Hex[],
    fromBlock: bigint,
    toBlock: bigint,
) {
    return {
        fromBlock: `0x${fromBlock.toString(16)}` as Hex,
        toBlock: `0x${toBlock.toString(16)}` as Hex,
        address: ARC_V4.poolManager,
        topics: [V4_SWAP_TOPIC, poolIdHex] as [Hex, Hex | readonly Hex[]],
    };
}

/// One decoded `Swap`.
export type V4Swap = {
    poolId: Hex;
    sender: Address;
    amount0: bigint;
    amount1: bigint;
    sqrtPriceX96: bigint;
    liquidity: bigint;
    tick: number;
    fee: number;
};

/// Read a signed integer of `bits` out of one 32-byte ABI word.
///
/// The word is SIGN EXTENDED to 32 bytes, so an `int128` of -1 arrives as
/// sixty-four `f`s and reading it as unsigned gives a number near 2**256 rather
/// than a small negative. Getting this wrong does not throw; it produces a
/// swap of astronomical size that a chart will happily plot.
function signedFromWord(word: string, bits: number): bigint {
    const v = BigInt(`0x${word}`);
    const span = 1n << BigInt(bits);
    // The sign lives in the value's OWN width, not the word's, so mask first.
    const narrowed = v & (span - 1n);
    return narrowed >= span >> 1n ? narrowed - span : narrowed;
}

/// Decode a raw `Swap` log. Hand-decoded rather than routed through a full ABI
/// decoder because this runs over every swap in a chart's window and the shape
/// is fixed: two indexed topics and six words, in a known order.
///
/// Returns `null` for anything that is not this event, rather than throwing, so
/// one malformed log in a page cannot lose the page.
export function decodeSwapLog(log: {topics?: string[]; data?: string}): V4Swap | null {
    const topics = log.topics ?? [];
    if (topics.length < 3 || topics[0]?.toLowerCase() !== V4_SWAP_TOPIC) return null;
    const data = (log.data ?? "").replace(/^0x/, "");
    if (data.length < 64 * 6) return null;

    const word = (i: number) => data.slice(i * 64, (i + 1) * 64);
    return {
        poolId: topics[1] as Hex,
        // An indexed address is a 32-byte topic with the address in the low 20.
        sender: `0x${topics[2].slice(-40)}` as Address,
        amount0: signedFromWord(word(0), 128),
        amount1: signedFromWord(word(1), 128),
        sqrtPriceX96: BigInt(`0x${word(2)}`),
        liquidity: BigInt(`0x${word(3)}`),
        tick: Number(signedFromWord(word(4), 24)),
        fee: Number(BigInt(`0x${word(5)}`)),
    };
}
