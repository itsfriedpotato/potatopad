/// Pricing a launch whose pool is NOT quoted in Arc USDC.
///
/// 🔴 WHAT THIS MODULE EXISTS TO STOP. Portal #6 records a quote per launch and
/// its governance can approve quotes other than USDC. It has done: BABYARGUS
/// (0xe4894ec0..., launch index 1) trades against ARGUS, and `quoteApproved`
/// on the Portal returns 1 for ARGUS, so it is a supported launch rather than a
/// mistake. Until this existed, the board dropped that row and the token page
/// refused to render it, because every dollar figure on this site reads a v3 or
/// v4 pool's ratio as USDC's 6dp view per token. For a pool quoted in ARGUS
/// that reading is not a price at all: it is the ARGUS amount with a dollar
/// sign painted on it, off by whatever ARGUS happens to be worth.
///
/// The answer is NOT to reinterpret the ratio. It is to price the QUOTE LEG and
/// multiply:
///
///     USD per BABYARGUS = (ARGUS per BABYARGUS) x (USD per ARGUS)
///
/// ARGUS is itself a launch on this pad, quoted in USDC, so the second factor
/// is the same arithmetic the board already runs on every other row. One price
/// path, applied twice, rather than a second one written for alt quotes.
///
/// 🔴 SPOT ONLY, AND THE DISTINCTION IS LOAD-BEARING. Composing two prices
/// read at the same moment is honest. Composing a HISTORY - a chart, a trades
/// tape - against today's quote price is not: the ARGUS price moved over that
/// window and nothing in the series knows it, so the line would be wrong in a
/// way no reader could detect. Callers that draw history withhold it instead;
/// see the notes in app/token/[address]/page.tsx.
import {isAddress, parseAbi, type Address, type Hex} from "viem";

import {ARGUS_PORTALS} from "@/lib/arc";
import {resolveLogo} from "@/lib/board";
import {resolveLaunch, type LaunchReader} from "@/lib/portals";
import {ARC_V4, poolIdFor, USDC_6, V4_POOL_FEE, V4_TICK_SPACING} from "@/lib/v4";

const Q96 = 1n << 96n;

/// QUOTE BASE UNITS per WHOLE token, scaled by 1e18.
///
/// 🔴 THERE IS NO QUOTE-DECIMAL TERM IN HERE, AND THAT IS NOT AN OVERSIGHT.
/// Uniswap's price is a ratio of RAW amounts, so `sqrtP^2 / 2**192` is already
/// quote base units per token base unit whichever assets the pool holds;
/// multiplying by `10**tokenDecimals` lifts the denominator to a whole token
/// and nothing else is needed. The 6dp-USDC assumption everywhere else on this
/// site lives in what callers DO with the answer, never in this expression -
/// which is why one function serves a USDC pool and an ARGUS pool alike, and
/// why the two copies of it that used to sit in lib/board.ts and in the token
/// page's chain.ts now both call this.
///
/// Which side the token sorted onto decides whether the ratio inverts, and
/// getting that backwards is wrong by the price SQUARED while still producing a
/// plausible-looking number. Roughly one Arc launch in five sorts below the
/// quote, so it is taken from the launch record rather than assumed.
///
/// Squaring before dividing keeps the precision: one division at the end rather
/// than two that each truncate.
export function quoteRawPerTokenX18(
  sqrtPriceX96: bigint,
  tokenIsToken0: boolean,
  tokenDecimals: number
): bigint {
  if (sqrtPriceX96 <= 0n) return 0n;
  const unit = 10n ** BigInt(tokenDecimals);
  return tokenIsToken0
    ? (sqrtPriceX96 * sqrtPriceX96 * unit * 10n ** 18n) / (Q96 * Q96)
    : (unit * 10n ** 18n * Q96 * Q96) / (sqrtPriceX96 * sqrtPriceX96);
}

/// What one whole unit of a quote asset is worth, and how many decimals it has.
///
/// Both fields are needed and neither can be assumed. The decimals convert the
/// raw ratio above into whole units of the quote, and ARGUS is an 18dp ERC-20
/// against USDC's 6dp view, so assuming 6 would be off by 1e12 - the same
/// factor that has already mispriced a pool in this repository once.
export type QuoteUsd = {
  address: Address;
  /// For copy. Null when the quote would not answer `symbol()`, which changes
  /// no figure: a price is still a price without a ticker beside it.
  symbol: string | null;
  decimals: number;
  /// USDC 6dp units per ONE WHOLE unit of the quote, scaled by 1e18. The same
  /// scale and meaning as `BoardEntry.priceUsdc6X18`, because for a USDC-quoted
  /// launch it IS that field.
  priceUsdc6X18: bigint;
  /// The quote's OWN art, resolved to something a browser can fetch, or null.
  ///
  /// 🔴 READ, NOT MATCHED AGAINST A LIST. The badge used to pick from a
  /// two-entry registry, so the day the Safe approved a third quote the board
  /// drew it as an anonymous disc. A quote asset is a token and it knows its own
  /// art, and this function has already resolved it as a launch, so the read
  /// rides in the multicall below for free: once per distinct quote per render,
  /// not once per launch.
  ///
  /// OPTIONAL, because no FIGURE depends on it. A caller that builds a QuoteUsd
  /// to compose a price should not have to invent art it will never draw, and
  /// every existing fixture predates this field.
  logo?: string | null;
};

/// Arc USDC priced in itself. `10**6 * 10**18` is one dollar in the scale
/// above, so {composeUsdc6X18} through this is the identity - which is what
/// makes "compose every row" and "compose only the alt-quote rows" the same
/// arithmetic and lets a test prove it rather than assert it.
export const USDC_QUOTE: QuoteUsd = {
  address: USDC_6,
  symbol: "USDC",
  // Arc USDC's 6dp view answers no `logo()`, and would not want a remote one in
  // the corner of every card if it did. Pinned, like the picker's.
  logo: "/quote/usdc.png",
  decimals: 6,
  priceUsdc6X18: 10n ** 24n,
};

/// Chain the two prices: quote-per-token times USD-per-quote.
///
/// `raw` is quote BASE units per whole token at 1e18, so it is divided by the
/// quote's own unit to become WHOLE quote units before the quote's dollar price
/// is applied, and by 1e18 to undo that price's own scale. The full numerator is
/// formed first: dividing early throws away every significant digit of a
/// sub-cent price, and BABYARGUS is a sub-cent price.
export function composeUsdc6X18(quoteRawPerTokenX18Value: bigint, quote: QuoteUsd): bigint {
  if (quoteRawPerTokenX18Value <= 0n || quote.priceUsdc6X18 <= 0n) return 0n;
  return (
    (quoteRawPerTokenX18Value * quote.priceUsdc6X18) /
    10n ** BigInt(quote.decimals) /
    10n ** 18n
  );
}

const erc20Abi = parseAbi([
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  // Not an ERC-20 method. A token without art reverts, which is ordinary:
  // about a third of Arc tokens expose none. `allowFailure` absorbs it.
  "function logo() view returns (string)",
]);

/// A v3 pool contract's price. The hookless line's pools are real contracts.
const poolAbi = parseAbi([
  "function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)",
]);

/// v4's price, read from the singleton by pool id. Same first two outputs as a
/// v3 `slot0()`, which is why the decode below is shared.
const stateViewAbi = parseAbi([
  "function getSlot0(bytes32) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)",
]);

const ZERO: Address = "0x0000000000000000000000000000000000000000";

/// The slice of a viem client this needs. Narrow on purpose, so a test can hand
/// it a Portal and a pool without a chain - which is the only way the failure
/// paths here are reachable at all while exactly one alt quote is approved.
export type QuoteReader = LaunchReader & {
  multicall(args: {allowFailure: true; contracts: readonly unknown[]}): Promise<
    readonly ({status: "success"; result: unknown} | {status: "failure"; error: unknown})[]
  >;
};

/// What one quote asset is worth in dollars, or null.
///
/// 🔴 NULL IS "WE CANNOT PRICE THIS QUOTE", AND IT MUST STAY A DISTINCT
/// ANSWER. Every caller's alternative to null is a figure, and a figure here
/// that is not a measurement is exactly the defect this whole module exists to
/// remove. So a quote that is not a launch, a quote whose own pool has never
/// been initialized, a quote whose launch record would not decode - all of them
/// come back null, and the launch quoted in it is reported as unpriced rather
/// than rendered at a number nobody measured.
///
/// ONE LEVEL OF COMPOSITION, DELIBERATELY. If the quote's OWN quote is not
/// USDC, this returns null instead of recursing. Two reasons, and the first is
/// enough: a chain of quotes is a chain of multiplied truncations, and by the
/// third link the dollar figure is dominated by rounding rather than by price.
/// The second is that nothing bounds the chain - A quoted in B quoted in A is a
/// pair of ordinary launches and would not terminate.
async function readOneQuoteUsd(
  pc: QuoteReader,
  quote: Address,
  portals: readonly Address[]
): Promise<QuoteUsd | null> {
  // The quote has to be a launch this site can already price, because "price it
  // the way the board prices it" is the whole idea. A third-party ERC-20 with a
  // pool somewhere is NOT accepted: nothing here would know which pool, at what
  // fee, against which quote, and picking one would be inventing a price source
  // rather than reusing ours.
  const found = await resolveLaunch(pc, quote, portals);
  if (found.kind !== "found") return null;

  // The v3 line pins USDC by construction, so only the hooked record can
  // disagree. See the one-level note above.
  if (found.hooked && found.hooked.quoteAsset.toLowerCase() !== USDC_6.toLowerCase()) {
    return null;
  }

  const launch = found.launch;
  const tokenIsToken0 = launch[3] as boolean;

  /// WHERE THE PRICE LIVES, WHICH DIFFERS BY LINE. A v3 launch has a pool
  /// CONTRACT, named in word 5 of its record. A v4 launch has no pool contract
  /// at all: the price is a row in the PoolManager singleton, addressed by the
  /// keccak of the five-field key, and the hook is one of those five. Reading
  /// the wrong one does not fail loudly, it reads zero.
  let priceCall;
  if (found.hooked) {
    const id: Hex = poolIdFor(quote, {
      fee: V4_POOL_FEE,
      tickSpacing: V4_TICK_SPACING,
      hooks: found.hooked.hook,
      quote: USDC_6,
    }).id;
    priceCall = {
      address: ARC_V4.stateView as Address,
      abi: stateViewAbi,
      functionName: "getSlot0" as const,
      args: [id] as const,
    };
  } else {
    const pool = launch[5] as Address;
    if (!isAddress(pool) || pool.toLowerCase() === ZERO) return null;
    priceCall = {address: pool, abi: poolAbi, functionName: "slot0" as const};
  }

  let answers;
  try {
    answers = await pc.multicall({
      allowFailure: true,
      contracts: [
        {address: quote, abi: erc20Abi, functionName: "decimals" as const},
        {address: quote, abi: erc20Abi, functionName: "symbol" as const},
        {address: quote, abi: erc20Abi, functionName: "logo" as const},
        priceCall,
      ],
    });
  } catch {
    return null;
  }

  const [decimalsR, symbolR, logoR, slotR] = answers;
  // READ, NEVER ASSUMED. ARGUS is 18dp and USDC's view is 6dp, and the whole
  // composition below turns on which.
  if (decimalsR?.status !== "success") return null;
  const decimals = Number(decimalsR.result);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) return null;
  if (slotR?.status !== "success") return null;

  const sqrt = (slotR.result as readonly [bigint, ...unknown[]])[0];
  // A pool that was never initialized reads zero here. That is a real state and
  // not a failure, and it still leaves nothing to price against.
  if (typeof sqrt !== "bigint" || sqrt === 0n) return null;

  const priceUsdc6X18 = quoteRawPerTokenX18(sqrt, tokenIsToken0, decimals);
  if (priceUsdc6X18 <= 0n) return null;

  return {
    address: quote,
    symbol: symbolR?.status === "success" ? String(symbolR.result) : null,
    decimals,
    priceUsdc6X18,
    logo: logoR?.status === "success" ? resolveLogo(String(logoR.result)) : null,
  };
}

/// Price several quote assets at once, keyed by LOWERCASED address.
///
/// USDC short-circuits to {USDC_QUOTE} and costs no read: it is the answer for
/// every launch on this pad but one, so a round trip to re-learn that a dollar
/// is a dollar would be paid by a board that refreshes itself three times a
/// minute per open tab.
///
/// Everything else costs two multicalls per DISTINCT quote - the Portal fan-out
/// and then decimals, symbol and the pool - and there is exactly one distinct
/// alt quote on the pad today. Deduplicated first, so a hundred launches
/// against ARGUS would still cost those two.
export async function readQuoteUsd(
  pc: QuoteReader,
  quotes: readonly Address[],
  portals: readonly Address[] = ARGUS_PORTALS
): Promise<Map<string, QuoteUsd | null>> {
  const out = new Map<string, QuoteUsd | null>();
  const wanted: Address[] = [];
  for (const q of quotes) {
    const key = q.toLowerCase();
    if (out.has(key)) continue;
    if (key === USDC_6.toLowerCase()) {
      out.set(key, USDC_QUOTE);
      continue;
    }
    out.set(key, null);
    wanted.push(q);
  }
  if (wanted.length === 0) return out;

  const priced = await Promise.all(
    // Never throws: each resolution catches its own way to null, because one
    // unreadable quote must not take the whole board's pricing with it.
    wanted.map((q) => readOneQuoteUsd(pc, q, portals).catch(() => null))
  );
  wanted.forEach((q, i) => out.set(q.toLowerCase(), priced[i]));
  return out;
}
