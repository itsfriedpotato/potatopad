import type {KingToken, KingVerdict} from "@/components/KingOfTheHill";

import {cache} from "react";
import {isAddress, parseAbi, type Address} from "viem";

import {ARGUS_PORTALS, USDC_SCALE} from "@/lib/arc";
import {ARC_V4, poolIdFor, USDC_6, V4_POOL_FEE, V4_TICK_SPACING} from "@/lib/v4";
import {
  bondedLaunchesAbi,
  hookedLaunchesAbi,
  portalsAbi,
  quotedLaunchesAbi,
  recordShape,
  structWordsAbi,
} from "@/lib/portals";
import {
  composeUsdc6X18,
  quoteRawPerTokenX18,
  readQuoteUsd,
  type QuoteUsd,
} from "@/lib/quotePricing";
import {publicClient} from "@/lib/swap";
import {bondProgressBps, curveProgressBps} from "@/lib/v4Curve";

/// One card on the board, built ENTIRELY from chain reads.
///
/// What is not here is the point. There is no 24h change and no 24h volume,
/// because both need price history and Arc has none: no indexer, and
/// GeckoTerminal does not cover the chain. The board used to show both, from a
/// hardcoded array of ten invented tokens, with no disclosure anywhere in the
/// served HTML. Every card linked to a token page that then answered "not an
/// Argus launch", so the site contradicted itself in one click.
///
/// A field is absent here when it cannot be read. It is never estimated.
export type BoardEntry = {
  address: Address;
  name: string;
  symbol: string;
  /// WHO LAUNCHED IT, straight off the launch record this row was already built
  /// from. See {creatorOf} for why it is free and why it is nullable.
  ///
  /// It is here rather than behind its own read for the same reason `pool`,
  /// `poolId` and `decimals` are: the answer arrived with the record, and the
  /// alternative - a `launches` read per address on whatever page wants it - is
  /// a second answer to a question this function has already answered.
  ///
  /// Null is "the record's first word was not a usable address", which is a
  /// decode having drifted rather than a token with no creator. Every launch has
  /// one; a row that reaches here at all decoded a record; so null should be
  /// unreachable, and it is a distinct value precisely so that if it ever
  /// happens the page says "not known" instead of attributing the launch to the
  /// zero address.
  creator: Address | null;
  /// 6dp USDC as a decimal string: bigint cannot cross into a client component,
  /// and a market cap in 6dp units passes 2^53 around $9bn, so Number would lose
  /// ordering precision on exactly the rows that sort to the top.
  marketCapUsdc6: string;
  priceUsdc6X18: string;
  /// The token's own decimals, carried rather than assumed.
  ///
  /// It is already read to price the row and used to be thrown away. Anything
  /// converting a RAW base-unit amount of this token into dollars needs it -
  /// `pricedUsdc6` below is that conversion - and every alternative is worse:
  /// hardcoding 18 is a guess about a token we did not write, and re-reading it
  /// is an eth_call to re-learn something this function already knew.
  decimals: number;
  /// Curve progress in basis points, 0 to 10000, derived from where the pool's
  /// tick sits between the launch tick and the bond tick. Null when the launch
  /// recorded no bond tick to measure against.
  boardingBps: number | null;
  /// The launch's own bond milestone, in ticks, or null when it recorded none.
  ///
  /// 🔴 IT IS THE ONLY FIELD HERE THAT ANSWERS "CAN THIS LAUNCH BOND AT ALL",
  /// AND `boardingBps` ABOVE CANNOT STAND IN FOR IT. A hooked launch with no
  /// milestone still gets a percentage - `curveProgressBps` measures it against
  /// a product number rather than against a chain fact - so a non-null progress
  /// figure says nothing about whether there is an event at the top.
  ///
  /// Non-null on the v3 line, whose record always carries one, and on hooked
  /// Portals #4, #5 and #6, which record `tickBond` per launch. NULL ONLY on
  /// the FIRST hooked Portal, whose launches genuinely have no milestone
  /// anywhere on chain. {canBond} in lib/padVenues.ts is what reads it.
  bondTick: number | null;
  /// Whether this launch has bonded. A CHAIN FACT rather than an inference from
  /// the price, and it is read from a DIFFERENT PLACE on each line: the
  /// Portal's latched `bonded` word on the v3 line, and the launch's own HOOK
  /// on the hooked line, where the Portal's record has no slot for it and the
  /// hook latches inside the swap that crosses `bondTick`.
  ///
  /// 🔴 FALSE IS ALSO WHAT A HOOK THAT COULD NOT BE ASKED LOOKS LIKE - see the
  /// note above `hookBonded` below. This field degrades toward false, never
  /// toward null, so a count folded from it can only ever be short.
  graduated: boolean;
  /// The token's Uniswap pool, and which side of it the token sorted onto.
  ///
  /// Both are already read below to price the row, and both are exposed rather
  /// than re-derived by whoever needs them next: lib/padStats.ts sums swap
  /// volume and pool balances across every launch, and inferring the pool from
  /// the factory or the orientation from an address comparison would be a
  /// second answer to a question the launch record already answers.
  pool: Address;
  /// The v4 pool id, and NULL ON EVERY HOOKLESS LINE - which makes it the one
  /// field on this type that also answers "which venue is this row on".
  ///
  /// A v4 launch has no pool CONTRACT: the price lives in the PoolManager
  /// singleton and is addressed by a bytes32 id, so `pool` above is the zero
  /// address on those rows and cannot be used to reach anything. This is what
  /// stands in for it.
  ///
  /// EXPOSED RATHER THAN RE-DERIVED, for the same reason `pool` is. It is
  /// already computed above to read the row's price - the hook is part of the
  /// id, so the launch record answers it outright - and it was being thrown
  /// away, which left every consumer re-resolving the venue from the Portal
  /// itself (a probe, a `launches` read and a `poolIdFor`) purely to re-learn a
  /// bytes32 this function already held. That is a second answer to a question
  /// the launch record has already answered, and the two can disagree.
  ///
  /// It is deliberately NOT a boolean `hooked` flag. Anything that knows the
  /// venue wants the id next - to read StateView, or to filter v4 Swap logs by
  /// topic - so a flag would only be a smaller fact that forces the same work
  /// again.
  poolId: `0x${string}` | null;
  tokenIsToken0: boolean;
  /// A resolved https logo URL, or null. Null is the ordinary case: a creator
  /// may supply no art, and `logo()` is then the empty string.
  logo: string | null;
  /// The tax a trade pays RIGHT NOW, in basis points, or null when the token
  /// could not be asked. Null is not zero: a token from an older build has no
  /// `currentTaxes`, and printing 0% for it would be a claim about somebody
  /// else's token that this board cannot support.
  buyTaxBps: number | null;
  sellTaxBps: number | null;
  /// Where the tax GOES, as shares OF THE TAX, using the allocation the creator
  /// set at launch. A token taking 1% and sending all of it to its creator
  /// carries `creator: 10_000` here, and the card prints "Creator 100%".
  ///
  /// 🔴 THIS COMMENT SAID THE OPPOSITE UNTIL THE BEHAVIOUR CHANGED UNDER IT.
  /// It read "as shares of the trade rather than of the tax", which was true of
  /// the old {taxSplit} and false the moment that function stopped multiplying
  /// by the rate. It also claimed the three add up to `buyTaxBps`, which was
  /// wrong on its own terms even then: the allocation is FOUR-way, and
  /// `liquidityBps` is the part not carried here, so these three sum to 10,000
  /// only while the create form pins liquidity at zero.
  ///
  /// Null when the processor could not be read, which is the same rule the two
  /// rates above follow: a split this board did not read is not printed as
  /// zeros.
  taxSplitBps: {creator: number; dividends: number; burn: number} | null;
  /// What the launch trades against, off its own record: word 10 on Portal
  /// #6, USDC's 6dp view on every older line, which pins it.
  ///
  /// 🔴 THIS USED TO SAY "TODAY THIS IS ALWAYS USDC", BECAUSE ROWS QUOTED IN
  /// ANYTHING ELSE WERE DROPPED. They are not any more: an alt-quoted launch
  /// whose quote can itself be priced now builds a row, with its dollar figures
  /// composed through that quote. BABYARGUS is the first, and any consumer that
  /// read this field as decoration has a real second value to handle.
  ///
  /// 🔴 `marketCapUsdc6` AND `priceUsdc6X18` ARE STILL DOLLARS ON EVERY ROW.
  /// They are composed rather than raw, so nothing that formats them needs to
  /// know this field. What DOES need it is anything reading a raw QUOTE-LEG
  /// amount - a swap's quote side, a splitter's balance - because those are in
  /// this asset's own units and its own decimals.
  ///
  /// tools/pnl-keeper reads it for exactly that reason. It used to SKIP a launch
  /// quoted in anything but USDC rather than write ARGUS amounts into a `usdc6`
  /// column; it now COMPOSES that leg into dollars at a rate taken from the
  /// quote's own pool at the fill's own block, and stores the raw leg, the rate
  /// and the block the rate came from beside the result. Same rule as here -
  /// dollars everywhere a dollar figure is claimed - arrived at the same way.
  quoteAsset: Address;
  /// The QUOTE's own art, already resolved to a fetchable URL, or null.
  ///
  /// 🔴 CARRIED ON THE ROW BECAUSE A CARD CANNOT READ IT. The badge used to pick
  /// from a two-entry list, so the day the Safe approved a third quote the board
  /// drew it as an anonymous disc. {readQuoteUsd} resolves each distinct quote
  /// once for the whole board, so carrying the answer here costs nothing, where
  /// a per-card read would cost one call per card on a board of two hundred.
  /// Null is a quote with no art, which QuoteBadge draws as a tinted disc.
  ///
  /// OPTIONAL, because no FIGURE depends on it. A fixture that builds a row to
  /// assert a dollar total should not have to invent art it never draws.
  quoteLogo?: string | null;
};

/// `ipfs://CID` -> a gateway that a browser can actually fetch.
///
/// The token stores the BARE form on purpose: baking a gateway into a token's
/// storage would freeze one company into data that outlives every choice we make
/// today. The cost of that correctness is that something has to resolve it, and
/// on the board that something is here. Pinata is assumed because it is what we
/// pin to, so a fresh CID is servable immediately.
///
/// Anything already https passes through untouched, and anything else becomes
/// null rather than a broken <img>: TokenAvatar draws a monogram for null, which
/// is the honest rendering of "this token has no art we can show".
const IPFS_GATEWAY = "https://gateway.pinata.cloud/ipfs/";

export function resolveLogo(uri: string | null | undefined): string | null {
  const raw = (uri ?? "").trim();
  if (!raw) return null;
  if (raw.startsWith("ipfs://")) {
    const cid = raw.slice("ipfs://".length).replace(/^ipfs\//, "");
    return cid ? IPFS_GATEWAY + cid : null;
  }
  return raw.startsWith("https://") ? raw : null;
}

const erc20Abi = parseAbi([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function totalSupply() view returns (uint256)",
]);

/// Separate from erc20Abi because it is NOT an ERC-20 method. Explorers and our
/// own indexer discover art by STATICCALLing it, and a token that does not
/// implement it reverts rather than answering, which is why the read below is
/// allowed to fail on its own without taking the row with it.
const logoAbi = parseAbi(["function logo() view returns (string)"]);

/// The v4 line's bond flag. It lives on each launch's HOOK, which latches it
/// inside the swap that crosses `bondTick`; the Portal's record has no slot for
/// it. The first hooked Portal's hooks have no such getter and simply fail.
const hookBondedAbi = parseAbi(["function bonded() view returns (bool)"]);

/// The LIVE tax, not the configured one, and the distinction is the whole
/// reason this reads `currentTaxes` rather than `config`. A launch can set an
/// expiry, and `reduceTaxes` is down-only but reaches zero - so the number in
/// the config is what the creator asked for at launch, and this is what a buyer
/// will actually pay right now. A board printing the first would be quoting a
/// rate that may have been retired months ago.
const taxAbi = parseAbi(["function currentTaxes() view returns (uint16, uint16)"]);

/// The processor's allocation, which is fixed at launch and cannot be changed.
///
/// `creatorBps + burnBps + dividendBps == 10000` is enforced in the processor's
/// initializer, so these three ARE the allocation the create form collects, and
/// `taxSplit` below applies them to the whole tax. The processor's own arithmetic
/// takes the Argus fee off the top first; `taxSplit`'s header says why the card
/// reports the creator's split rather than that one.
const splitAbi = parseAbi([
  "function creatorBps() view returns (uint16)",
  "function dividendBps() view returns (uint16)",
  "function burnBps() view returns (uint16)",
]);

/// v4's price, read from the singleton by pool id. Same first two outputs as a
/// v3 pool's `slot0()`, which is why the decode downstream is shared.
const stateViewAbi = parseAbi([
  "function getSlot0(bytes32) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)",
]);

const ZERO_ADDRESS: Address = "0x0000000000000000000000000000000000000000";

/// WORD 0 OF A LAUNCH RECORD IS THE CREATOR, IN ALL THREE SHAPES, and this is
/// the one place that says so.
///
/// The legacy, hooked and bonded `launches` returns agree about almost nothing -
/// ten words against nine, `locker` at index 8 against index 3, `tickBond`
/// present or absent, and lib/portals.ts spends forty lines on what a positional
/// decode does when a shape drifts. The single field all three put in the same
/// slot is this one, which is why the board can carry it without knowing which
/// line a row came from, and why reading it belongs here rather than inside each
/// shape's branch where a fourth line would have to remember to add it.
///
/// 🔴 IT COSTS NO READ, AND THAT IS THE WHOLE POINT OF IT EXISTING. The
/// record is already fetched for every launch, in a multicall `readBoardWith`
/// was already making, and every branch destructured straight past word 0 with a
/// leading comma. This function is that comma, deleted. Adding an eth_call to
/// re-learn it would be paid on a board that refreshes itself every 20 seconds
/// per open tab, for a field the previous phase had already handed us.
///
/// NULL RATHER THAN THE ZERO ADDRESS. A Portal answers an all-zero struct for a
/// token it never launched, so a zero here does not name a creator - it says
/// "this Portal makes no claim about this token", which cannot be true of a row
/// that came out of that same Portal's `allTokens`. If it ever is, the decode
/// has drifted, and the honest report is that the creator is not known. The
/// alternative is worse than useless: a profile page filtering on it would
/// attribute every affected launch to 0x0 and print a confident, empty page.
export function creatorOf(record: readonly unknown[] | null | undefined): Address | null {
  const word0 = record?.[0];
  // `isAddress` and not a length check: word 0 of a MIS-DECODED record is
  // whatever type happened to land there - a bool, a tick - and the hooked
  // branch below already learned that lesson the expensive way, where an
  // address-shaped read of a bool threw inside a forEach over the whole board
  // and rendered an empty site.
  if (typeof word0 !== "string" || !isAddress(word0)) return null;
  return word0.toLowerCase() === ZERO_ADDRESS ? null : (word0 as Address);
}

/// The one call that tells the two lines apart. `splitterImpl()` exists on the
/// hooked Portal and on neither of the older ones, so it answers "which shape
/// does this Portal's `launches` speak" without guessing from a decode.
const hookedProbeAbi = parseAbi(["function splitterImpl() view returns (address)"]);

///  + RED +  THE SECOND HALF OF THE DISCRIMINATOR, and it is needed because the
/// bonded line's record is the SAME WIDTH as the legacy one. `splitterImpl()`
/// separates hooked from hookless; this separates the two hooked shapes. The
/// Portals that predate bonding revert on it.
///
/// `structWordsAbi` itself lives in lib/portals.ts beside the token lookup, so
/// the two readers ask one definition. Its ANSWER is read here, not merely its
/// success: the bonded Portals say 10 and Portal #6 says 11.

const poolAbi = parseAbi([
  "function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)",
]);

/// The row's price arithmetic used to live here as `usdcPerTokenX18`, and it
/// moved to lib/quotePricing.ts unchanged. It was never USDC-specific: the
/// expression has no quote-decimal term in it at all, so what it returns is
/// QUOTE BASE UNITS per whole token at 1e18, and calling that "USDC" was an
/// assumption held in the name rather than in the maths. Naming it honestly is
/// what let the same function serve a pool quoted in ARGUS, and it now has one
/// definition shared with the token page, which held a second copy of it.

/// The board, plus the Portals it could not ask.
///
/// `unreadable` is not diagnostics. A board is a LIST, and a short list is
/// honest only while it says it is short - which is the exact shape of a failure
/// this pad has already had in production, where the keeper pointed at a retired
/// pad and silently did nothing rather than erroring. So the count of Portals
/// that could not be read leaves this module with the rows, and the page states
/// it. A total cannot do the same thing, which is why lib/padStats.ts refuses a
/// partial board outright instead.
export type Board = {
  entries: BoardEntry[];
  /// Portals whose `tokenCount` could not be read. Their launches are missing
  /// from `entries` and there is no way to know how many that is.
  unreadable: readonly Address[];
  /// HOW MANY LAUNCHES THE READABLE PORTALS SAY THEY HAVE MADE, before a single
  /// row was built, a cap applied or a quote inspected.
  ///
  /// 🔴 IT IS THE ONLY HONEST ANSWER TO "HOW MANY COINS HAVE LAUNCHED", AND
  /// `entries.length` IS NOT THAT NUMBER. Three separate things shorten the row
  /// list below it - the row cap, a launch quoted in something this site cannot
  /// price, and a row whose own reads failed - and every one of them leaves a
  /// list that looks exactly like a complete one. Measured 2026-09-11: the
  /// Portals reported 55 launches and `entries` held 54.
  ///
  /// IT COSTS NOTHING. `tokenCount` is already read for every Portal in the
  /// first multicall, which is the call that decides which Portals are
  /// `unreadable` at all. This is the sum of the answers that came back.
  ///
  /// Portals in `unreadable` are NOT in it, deliberately: their count is the one
  /// thing that could not be read, so including a zero for them would be a
  /// smaller total wearing the confidence of a complete one. A caller stating
  /// this figure must therefore check `unreadable` is empty first - `/stats`
  /// declines as a whole in that case, and the board prints a dash.
  reported: number;
  /// Launches that are real, that the Portals report, and that have NO USD
  /// price here.
  ///
  /// 🔴 IT USED TO MEAN "QUOTED IN ANYTHING BUT ARC USDC", AND THAT IS NO
  /// LONGER THE TEST. A launch quoted in an asset this site can price - ARGUS
  /// is one, and 0xe4894e... trades against it - gets a composed dollar figure
  /// and a row like any other, so it is NOT in here. What remains is the
  /// narrower and still honest case: a quote whose own USD price could not be
  /// read at all, because it is not a launch on this pad, because its pool has
  /// never been initialized, or because it is itself quoted in something other
  /// than USDC. See lib/quotePricing.ts, whose null this list is made of.
  ///
  /// 🔴 A COUNT MUST INCLUDE THESE AND A PRICED TOTAL MUST NOT. That is the
  /// whole reason they are named rather than merely dropped. "Coins launched"
  /// is a count, so leaving one out is simply wrong; a market cap is a sum of
  /// dollars, and there are no dollars to add for these, so a total that
  /// excluded them silently would be right about the arithmetic and wrong about
  /// what it claimed to cover. Naming them lets the figure say which it did.
  ///
  /// They are NOT a failure. `omitted` below is the failure.
  unpriced: readonly Address[];
  /// Launches that should be in `entries` and are not: dropped by the row cap,
  /// or by a read of their own that failed.
  ///
  /// 🔴 EVERY PRICED TOTAL OVER `entries` IS SHORT BY EXACTLY THIS, SO A
  /// NON-ZERO VALUE HERE MUST NULL THE FIGURE RATHER THAN SHRINK IT. A market
  /// cap missing one launch is not approximately the market cap, it is a
  /// smaller number rendered with the confidence of a correct one, which is the
  /// thing this codebase refuses everywhere else.
  ///
  /// The two causes are folded into one number because a consumer does the same
  /// thing about both: it cannot state the figure. Which of the two it was is
  /// visible from the caller's own `maxRows` - an uncapped read can only ever
  /// have failed - so splitting them would add a field nothing branches on.
  omitted: number;
  /// WHAT EACH QUOTE ASSET ON THIS BOARD IS WORTH, keyed by LOWERCASED quote
  /// address. Exactly what {readQuoteUsd} returned, carried out instead of
  /// being consumed and dropped.
  ///
  /// 🔴 IT IS HERE BECAUSE A RAW QUOTE LEG IS NOT DOLLARS, AND SOMETHING OTHER
  /// THAN THIS FUNCTION HAS TO CONVERT ONE. `marketCapUsdc6` and
  /// `priceUsdc6X18` on every row are already composed, so a caller that only
  /// formats those needs nothing here. A caller that reads a SWAP - the live
  /// trade tape does, through lib/lastTrade.ts - holds an amount in the quote's
  /// own base units at the quote's own decimals, and the only honest way to put
  /// a dollar sign on it is `composeUsdc6X18(raw, quotes.get(quoteAsset))`.
  /// Printing the raw leg instead is a 1e12 overstatement on an 18dp quote, and
  /// it shipped: a $1,000 ARGUS-quoted trade rendered on the board as "over
  /// $1,000T".
  ///
  /// 🔴 IT COSTS NOTHING AND MUST NOT BECOME A SECOND READ. The map is already
  /// built above to price the rows, so carrying it is a field rather than a
  /// round trip. A caller that called `readQuoteUsd` again would pay two
  /// multicalls per distinct alt quote to re-learn an answer this object is
  /// holding, and the two copies could disagree inside one render - which is
  /// the whole reason there is one price path in lib/quotePricing.ts.
  ///
  /// 🔴 SPOT, AND ONLY SPOT. Every value in here was read during THIS render,
  /// so it may price something that happened moments ago and may never be
  /// applied to a series. See the header of lib/quotePricing.ts.
  ///
  /// A null value is a quote whose own dollar price could not be read. Those
  /// launches are in `unpriced` and never became rows, so a consumer walking
  /// `entries` will not meet one.
  quotes: ReadonlyMap<string, QuoteUsd | null>;
};

/// The slice of a viem public client the board needs. Narrow on purpose: it is
/// what lets a test hand this function a Portal that fails without a chain, and
/// the failure path is the half of this module that a live read cannot exercise
/// while only one Portal has ever been deployed.
export type BoardReader = Pick<ReturnType<typeof publicClient>, "multicall" | "readContract">;

/// The cap, across every Portal rather than per Portal. It is a real limit on a
/// real page, so it is applied where the rows are chosen and the caller states
/// it.
///
/// 🔴 IT IS A CAP ON A LIST, AND IT SILENTLY LOSES THE OLDEST LAUNCHES.
/// Rows are chosen newest Portal first and newest index first, so row 61 onward
/// is dropped with nothing said about it - which is fine for a board, where a
/// visitor is looking at what is happening now, and WRONG for any page that
/// asks a question about a particular address or a particular token. "What did
/// this address launch" answered off a 60-row board is not a short answer, it is
/// a false one, and it gets falser as the pad grows.
///
/// So it is exported: a caller that needs the whole set says so through
/// {BoardLimit}, and the number a board actually uses stays one number in one
/// place rather than a literal repeated at two call sites that drift.
export const MAX_ROWS = 60;

/// How many rows to build. One optional field, and it exists for the pages that
/// are NOT the board.
export type BoardLimit = {
  /// The row cap, across every Portal, newest-first. `null` means NO cap.
  ///
  /// 🔴 THE DEFAULT STAYS AT {MAX_ROWS} AND MUST NOT BE RAISED TO SUIT A
  /// SECOND PAGE. The board's cost is not one read per row - the phases are
  /// grouped by dependency, so the call COUNT does not move - but the payload of
  /// the last phase is ten reads per row, and the board re-reads itself every 20
  /// seconds in every open tab. Uncapping the thing that runs three times a
  /// minute per visitor, to serve a page somebody opens deliberately and once,
  /// is paying the wrong side.
  ///
  /// A profile passes `null` rather than a bigger number. A raised cap is the
  /// same silent loss moved further out, and it arrives back as a bug report on
  /// the day the pad crosses whatever the new number was.
  maxRows?: number | null;
};

/// Every token any Portal has launched.
///
/// Returns null only when NO Portal could be read, which is DIFFERENT from an
/// empty board. Empty means the Portals have launched nothing between them,
/// which is a fact worth stating. Null means we do not know, and the two must
/// not render the same way: "no launches yet" is a claim, and an RPC timeout is
/// not evidence for it. Between those sits the partial board, where some Portals
/// answered and some did not - see `Board.unreadable`.
///
/// ORDER. Portals newest-first, and within each Portal newest-first by launch
/// index. That is launch order inside a Portal and it is NOT a global
/// chronology: the older Portal keeps running after a newer one is deployed, so
/// it can launch a token later than one already on the new Portal, and nothing
/// short of a per-token block lookup could order the two. Stating the rule is
/// cheaper and more honest than a sort that looks chronological and is not.
///
/// COST. One multicall for every Portal's `tokenCount` - a single `eth_call`
/// whatever the Portal count, replacing the single `readContract` it used to be
/// - and then the same eight reads per TOKEN as before. Adding a Portal
/// therefore adds no reads at all until it launches something. `allowFailure` on
/// that one call is also what isolates a broken Portal from a working one.
/// `portals` is a TEST SEAM with a default, not a knob: the app always omits it.
/// TWO Portals are now deployed - the bonded hooked one shipped 2026-09-07 - so
/// a Portal that fails while another answers, the case this function was
/// reshaped for, is now reachable from the real list and no longer only from a
/// test double.
///
/// The third parameter is the one knob here that is NOT a test seam - see
/// {BoardLimit}. `maxRows` defaults to the board's own cap, so every existing
/// caller reads exactly the board it read before.
async function readBoardWith(
  pc: BoardReader,
  portals: readonly Address[] = ARGUS_PORTALS,
  {maxRows = MAX_ROWS}: BoardLimit = {}
): Promise<Board | null> {
  if (portals.length === 0) return null;

  let counts;
  try {
    // 🔴 TWO QUESTIONS PER PORTAL: how many tokens, and WHICH LINE IS IT.
    //
    // "Whichever shape decodes" is NOT a discriminator. The hooked `launches`
    // has nine static outputs and the hookless one has ten, so the nine-output
    // decode SUCCEEDS against a ten-output return by simply reading fewer
    // words - it returns the wrong FIELDS rather than an error. `bonded` landed
    // where `hook` belongs and the first symptom was `Address "true" is
    // invalid`. `splitterImpl()` exists only on the hooked Portal, so it answers
    // the question outright, and it rides a call that was already being made.
    //
    // The pairing is load-bearing: the consumer below indexes `counts[i * 2]`
    // and `counts[i * 2 + 1]`. When this was still a flat `map` and the consumer
    // had already been paired, every Portal past the first read its neighbour's
    // answer and the LAST one read `undefined` - which marked it unreadable and
    // silently dropped an entire Portal's tokens from the board.
    counts = await pc.multicall({
      allowFailure: true,
      contracts: portals.flatMap((address) => [
        {address, abi: portalsAbi, functionName: "tokenCount" as const},
        {address, abi: hookedProbeAbi, functionName: "splitterImpl" as const},
        {address, abi: structWordsAbi, functionName: "LAUNCH_STRUCT_WORDS" as const},
      ]),
    });
  } catch {
    // Nothing was asked, so nothing is known about any Portal.
    return null;
  }

  const unreadable: Address[] = [];
  /// One row of work: which Portal to ask, and which of its indices.
  const wanted: {portal: Address; index: bigint}[] = [];
  /// Which Portals speak the HOOKED shape - answered by the chain rather than by
  /// a list kept here, which would go stale the next time one is deployed.
  const hookedPortals = new Set<string>();
  /// Hooked Portals whose record carries `tickBond` - ten words, not nine.
  const bondedPortals = new Set<string>();
  /// Portal #6, which declares ELEVEN words: the bonded ten, then the launch's
  /// own `quoteAsset`. Told apart from `bondedPortals` by the discriminator's
  /// VALUE, because both answer it - and the ten-output decode of an
  /// eleven-word record succeeds with the quote dropped.
  const quotedPortals = new Set<string>();
  portals.forEach((portal, i) => {
    const countRes = counts[i * 3];
    const probeRes = counts[i * 3 + 1];
    const wordsRes = counts[i * 3 + 2];
    if (probeRes?.status === "success") hookedPortals.add(portal.toLowerCase());
    // Only the bonded lines answer this. The stride is 3 here and 3 in the
    // builder above; if you change one, change both - a mismatch reads a
    // neighbour's answer and the last Portal reads undefined, which is how an
    // entire Portal's tokens vanished from this board once already.
    const shape = recordShape(wordsRes?.status === "success" ? Number(wordsRes.result) : null);
    if (shape === "bonded") bondedPortals.add(portal.toLowerCase());
    if (shape === "quoted") quotedPortals.add(portal.toLowerCase());
    // 🔴 AN UNKNOWN WIDTH IS A PORTAL NEWER THAN THIS SITE, and it is NAMED
    // like one that did not answer rather than read with the nearest shape.
    // Its indices never reach `wanted`, so no row of it is decoded at all.
    if (countRes?.status !== "success" || shape === "unknown") {
      unreadable.push(portal);
      return;
    }
    const count = countRes.result as bigint;
    for (let k = 0n; k < count; k++) wanted.push({portal, index: count - 1n - k});
  });

  // Every Portal refused. That is the same "we could not reach the chain" the
  // single-Portal version reported, and it must not degrade into an empty board.
  if (unreadable.length === portals.length) return null;

  // Trimmed AFTER the Portals are interleaved in order, so the cap takes the
  // newest Portal's launches first rather than truncating a Portal at a time.
  //
  // `null` skips the trim outright rather than passing Infinity to `slice`: the
  // two behave identically today, and only one of them survives somebody later
  // reading `maxRows` for anything but this line.
  const take = maxRows === null ? wanted : wanted.slice(0, maxRows);

  // ── FOUR CALLS, NOT 1 + 9N ────────────────────────────────────────────────
  //
  // This loop used to be `Promise.all` over `take`, with nine `readContract`s
  // inside each iteration: allTokens, launches, then name, symbol, decimals,
  // totalSupply, slot0, logo and currentTaxes. Measured before the change, on
  // the live board with two launches: 19 eth_calls, 1,263 ms.
  //
  // It matters more than it did last week, for a reason that has nothing to do
  // with page load. The board now refreshes itself every 20 seconds, so that
  // figure is not paid once per visit any more - it is paid three times a
  // minute, per open tab, and `eth_call` is metered separately on Arc.
  //
  // So the reads are grouped by what they DEPEND on rather than by which token
  // they belong to. Each phase needs the previous phase's answer and nothing
  // else, which is why there are four and not one: an index cannot be resolved
  // to an address until the Portal is asked, a launch record cannot be fetched
  // without the address, and a pool cannot be read before the launch names it.
  // Within a phase there is no ordering at all, so every token goes in one
  // multicall and the count stops mattering.
  //
  // `allowFailure` throughout, and it is doing two different jobs. On `logo`
  // and `currentTaxes` a failure is ORDINARY - a token from an older build has
  // neither - and becomes null. On the rest a failure means the row cannot be
  // built, and the row is dropped. Both were true before; what changed is that
  // one token's revert can no longer reject a shared promise.
  // Each phase is SKIPPED when its input is empty, and that is not a
  // micro-optimisation: an empty board would otherwise cost four round trips to
  // ask three questions about nothing, and viem has no reason to treat a
  // zero-length `contracts` array as a no-op. A pad whose Portals have launched
  // nothing is the normal state of a new deployment.
  const addrs = take.length === 0 ? [] : await pc.multicall({
    allowFailure: true,
    contracts: take.map(({portal, index}) => ({
      address: portal,
      abi: portalsAbi,
      functionName: "allTokens" as const,
      args: [index] as const,
    })),
  });

  /// Rows whose address resolved. The Portal and the address travel together
  /// because `launches` is asked OF a Portal - a token found on the older
  /// Portal must be looked up there, not on whichever one happens to be first.
  const resolved = take
    .map((row, i) => {
      const r = addrs[i];
      return r?.status === "success" ? {portal: row.portal, address: r.result as Address} : null;
    })
    .filter((r): r is {portal: Address; address: Address} => r !== null);

  const launches = resolved.length === 0 ? [] : await pc.multicall({
    allowFailure: true,
    // ONE shape per Portal, chosen by the probe above rather than by trying
    // both and taking whichever decodes - see the note on `counts`.
    contracts: resolved.map(({portal, address}) => {
      const key = portal.toLowerCase();
      const abi = quotedPortals.has(key)
        ? quotedLaunchesAbi
        : bondedPortals.has(key)
          ? bondedLaunchesAbi
          : hookedPortals.has(key)
            ? hookedLaunchesAbi
            : portalsAbi;
      return {address: portal, abi, functionName: "launches" as const, args: [address] as const};
    }),
  });

  type Pending = {
    address: Address;
    /// Word 0 of the launch record, carried through unchanged. See {creatorOf}.
    creator: Address | null;
    tickStart: number;
    /// NULL on a line with no bonding curve. Not zero: zero is a real tick, and
    /// the boarding percentage below is computed whenever `tickBond` differs
    /// from `tickStart` - so a placeholder zero against a start of -405,400
    /// produces a confident percentage for a token that has no curve to be a
    /// percentage of.
    tickBond: number | null;
    tokenIsToken0: boolean;
    bonded: boolean;
    pool: Address;
    /// Index 6 of the launch tuple. Carried so the tax SPLIT can be read in the
    /// same call as everything else - it was being destructured past and thrown
    /// away, and re-reading the launch record to get it would be a second round
    /// trip for a field this one already returned.
    processor: Address;
    /// v4 HOOKED ONLY, null on the older lines. `poolId` stands in for `pool`,
    /// which does not exist on v4, and the two tax legs come out of the launch
    /// record itself - so the hooked path needs no extra call for either.
    poolId: `0x${string}` | null;
    /// v4 HOOKED ONLY. Asked for `bonded()`, because on this line the flag is
    /// the hook's and `bonded` above is always false.
    hook: Address | null;
    buyTaxBps: number | null;
    sellTaxBps: number | null;
    quoteAsset: Address;
  };
  /// Launches left out below because they have no USD price, NOT because
  /// anything failed. See `Board.unpriced`: they are real launches and a COUNT
  /// has to include them.
  ///
  /// 🔴 IT IS FILLED IN THE ROW BUILDER NOW, NOT IN THE DECODE ABOVE. It used
  /// to be "quoted in anything but USDC", which was decidable from the launch
  /// record alone. It is now "quoted in something whose own dollar price could
  /// not be read", which is decidable only after the quote has been looked up -
  /// so the push moved down to where that answer exists. Every address pushed
  /// there returns `null` from the same branch, so a launch lands in exactly one
  /// of `entries`, `unpriced` and the `omitted` subtraction at the end.
  const unpriced: Address[] = [];
  const pending: Pending[] = [];
  resolved.forEach(({portal, address}, i) => {
    const r = launches[i];
    if (r?.status !== "success") return;
    // BEFORE the shape branch, because word 0 is the one slot all three launch
    // shapes agree on and reading it per branch is how a fourth line would come
    // to be missing it. No read: `r` is the record this row was already built
    // from. See {creatorOf}.
    const creator = creatorOf(r.result as readonly unknown[]);
    const isHooked = hookedPortals.has(portal.toLowerCase());
    // Both hooked shapes share words 0-8, so the hooked branch below reads them
    // identically. Word 9 is `tickBond`, and it exists ONLY on the bonded shape.
    const isBonded = bondedPortals.has(portal.toLowerCase());
    // Words 0-9 of an eleven-word record ARE the bonded ten, so the branch
    // below reads them identically. Word 10 is the quote.
    const isQuoted = quotedPortals.has(portal.toLowerCase());
    const flat = isHooked ? undefined : r;
    const hooked = isHooked ? r : undefined;

    if (flat?.status === "success") {
      const [, tickStart, tickBond, tokenIsToken0, bonded, pool, processor] =
        flat.result as readonly [
          Address, number, number, boolean, boolean, Address, Address, ...unknown[],
        ];
      pending.push({
        address, creator, tickStart, tickBond, tokenIsToken0, bonded, pool, processor,
        poolId: null, hook: null, buyTaxBps: null, sellTaxBps: null, quoteAsset: USDC_6,
      });
      return;
    }

    if (hooked?.status === "success") {
      const [, tickStart, tokenIsToken0, , hook, splitter, buyTaxBps, sellTaxBps] =
        hooked.result as unknown as readonly [
          Address, number, boolean, Address, Address, Address, number, number, ...unknown[],
        ];

      // 🔴 THE DECODE IS CHECKED BEFORE IT IS TRUSTED, and one bad Portal
      // must not take the whole board down with it. Everything above is a
      // POSITIONAL read of nine words: if this Portal answered `splitterImpl()`
      // but speaks the other shape after all, `hook` is whatever word five
      // happened to hold - a bool, a tick - and `poolIdFor` throws on it. That
      // throw is inside a `forEach` over every launch on the site, so a single
      // mis-shaped Portal renders an empty page rather than one missing row.
      //
      // Dropping the row and carrying on is the right failure: the board is
      // explicitly built so an unreadable Portal is a gap, not a blank site.
      if (!isAddress(hook) || !isAddress(splitter)) return;

      // 🔴 ON #6 THE QUOTE IS THE LAUNCH'S OWN, and it is one of the five
      // fields of the pool key, so it goes into `poolIdFor` below: a wrong one
      // names a pool that does not exist and reads zero. Every older hooked
      // Portal pins USDC's 6dp view.
      const quote = isQuoted ? (hooked.result as unknown as readonly unknown[])[10] : USDC_6;
      if (typeof quote !== "string" || !isAddress(quote)) return;
      // 🔴 A NON-USDC QUOTE NO LONGER DROPS THE ROW HERE, AND THE GUARD THAT
      // DID IS GONE RATHER THAN LOOSENED. It read "the price, the market cap
      // and the curve fallback below all read the pool's ratio as 6dp USDC per
      // token", and that was true: the row was left out because there was no
      // honest dollar figure to print for it, not because the launch was
      // suspect.
      //
      // What makes removing it safe is that the dollar figure now exists.
      // `quoteRawPerTokenX18` never assumed USDC in the first place - it
      // returns quote BASE units per token - and lib/quotePricing.ts prices the
      // QUOTE asset itself out of the same path, so the row's USD price is
      // (quote per token) x (USD per quote), measured at one moment from two
      // pools. The composition happens once, below, where the price is formed.
      //
      // The refusal survives where it is still true: a quote whose own dollar
      // price cannot be read is UNPRICED further down, exactly as this branch
      // made it. Nothing is estimated to get a row onto the board.
      pending.push({
        address,
        creator,
        tickStart,
        // 🔴 NULL, NOT ZERO, AND THE DIFFERENCE IS VISIBLE ON THE CARD.
        // A zero here is not inert: the percentage below fires whenever
        // `tickBond !== tickStart`, so 0 against a start of -405,400 rendered
        // JOAN as "Boarding 1%" - a progress bar towards an event that could
        // not happen. Null routes it to `launchStage`'s "unknown", which the
        // card and the table already print as a dash.
        //
        // WHICH IT IS DEPENDS ON THE PORTAL, and that is why this reads the
        // probe rather than a constant. The FIRST hooked Portal had no bond
        // milestone anywhere on chain and null is the honest answer for it.
        // The bonded Portal records a real `tickBond` per launch and its hook
        // latches on that tick, so for those rows the milestone is a chain
        // fact and the progress below is a measurement rather than a product
        // number. Reading word 9 off the older shape would be reading past the
        // end of its return.
        tickBond: isBonded || isQuoted
          ? Number((hooked.result as unknown as readonly unknown[])[9] as number)
          : null,
        tokenIsToken0,
        bonded: false,
        // 🔴 v4 HAS NO POOL CONTRACT. The price lives in the singleton and
        // is read through StateView by pool id - and the HOOK is part of that
        // id, so the hooked and hookless lines do not collide on the same token
        // at the same fee.
        pool: ZERO_ADDRESS,
        processor: splitter,
        // The fee and spacing are the PORTAL's constants and they are two
        // thirds of this id, so they come from lib/v4.ts rather than being
        // typed here. A literal that drifts from the one the token page uses
        // does not produce a wrong price, it names a pool that does not exist
        // and reads zero.
        poolId: poolIdFor(address, {
          fee: V4_POOL_FEE,
          tickSpacing: V4_TICK_SPACING,
          hooks: hook,
          quote,
        }).id,
        hook,
        buyTaxBps,
        sellTaxBps,
        quoteAsset: quote,
      });
    }
  });

  /// Ten reads per token, all of them independent, in ONE call.
  ///
  /// The last four are the tax SPLIT, and they cost no extra round trip: the
  /// processor's address came back with the launch record above, so these ride
  /// in the multicall that was already being made. They are what lets the card
  /// answer "3% to whom" on hover instead of only "3%".
  const READS_PER_TOKEN = 10;

  // 🔴 THE v4 BOND FLAG, FROM THE HOOK. Every hooked row above carries
  // `bonded: false`, because the Portal's record has no slot for it, so a
  // launch the hook had latched (POTATO, Portal #4) showed as unbonded
  // forever: "Past the milestone" while above it, a bare percentage once the
  // price fell back. A SEPARATE multicall rather than an eleventh read per
  // token, so the ten-wide stride below is untouched, and STARTED before the
  // details call is awaited, so the board pays no extra round trip. A failure
  // leaves the row as it was: unbonded is what it showed before this existed.
  const hookRows = pending.flatMap((p, i) => (p.hook === null ? [] : [{i, hook: p.hook}]));
  const latchedP =
    hookRows.length === 0
      ? Promise.resolve(null)
      : pc
          .multicall({
            allowFailure: true,
            contracts: hookRows.map(({hook}) => ({
              address: hook,
              abi: hookBondedAbi,
              functionName: "bonded" as const,
            })),
          })
          .catch(() => null);

  /// WHAT EACH ROW'S QUOTE LEG IS WORTH IN DOLLARS.
  ///
  /// 🔴 IT COSTS NOTHING ON A BOARD OF USDC LAUNCHES, WHICH IS EVERY ROW BUT
  /// ONE. {readQuoteUsd} short-circuits Arc USDC to a constant, so a board with
  /// no alt-quoted row makes no call at all - which matters because this
  /// function re-runs every 20 seconds in every open tab. The one alt quote on
  /// the pad costs two multicalls, deduplicated across however many launches
  /// share it.
  ///
  /// STARTED BEFORE `details` IS AWAITED, beside the hook flags above and for
  /// the same reason: it depends on the launch records, which are already in
  /// hand, and not on the details, so waiting for them would buy a round trip
  /// nothing needs. A rejection settles to an empty map rather than taking the
  /// board down, and every alt-quoted row is then unpriced - short, and saying
  /// so, which is the failure this module always prefers.
  const quoteUsdP = readQuoteUsd(pc, pending.map((p) => p.quoteAsset), portals).catch(
    () => new Map<string, QuoteUsd | null>()
  );

  const details = pending.length === 0 ? [] : await pc.multicall({
    allowFailure: true,
    contracts: pending.flatMap(({address, pool, processor, poolId}) => [
      {address, abi: erc20Abi, functionName: "name" as const},
      {address, abi: erc20Abi, functionName: "symbol" as const},
      {address, abi: erc20Abi, functionName: "decimals" as const},
      {address, abi: erc20Abi, functionName: "totalSupply" as const},
      // The price, from whichever thing holds it on this line. A v3 pool is a
      // contract with `slot0()`; a v4 pool is a row in the singleton, read
      // through StateView by id. Both answer (sqrtPriceX96, tick, ...), so the
      // decode below is the same either way.
      poolId === null
        ? {address: pool, abi: poolAbi, functionName: "slot0" as const}
        : {
            address: ARC_V4.stateView as Address,
            abi: stateViewAbi,
            functionName: "getSlot0" as const,
            args: [poolId] as const,
          },
      {address, abi: logoAbi, functionName: "logo" as const},
      {address, abi: taxAbi, functionName: "currentTaxes" as const},
      {address: processor, abi: splitAbi, functionName: "creatorBps" as const},
      {address: processor, abi: splitAbi, functionName: "dividendBps" as const},
      {address: processor, abi: splitAbi, functionName: "burnBps" as const},
    ]),
  });

  const latched = await latchedP;
  /// 🔴 A HOOK THAT DID NOT ANSWER READS AS UNBONDED, AND THAT UNDERCOUNTS
  /// WITHOUT SAYING SO. Only `success` AND `true` puts a row in this set, so a
  /// hooked launch whose `bonded()` read blinked is reported as not graduated
  /// while still counting toward the bondable denominator on /stats. That is a
  /// smaller number wearing the confidence of a correct one, which is the thing
  /// this codebase refuses everywhere else.
  ///
  /// LEFT AS IT IS, DELIBERATELY. The honest alternative is a tri-state
  /// `graduated: boolean | null` threaded through `launchStage`, the card, the
  /// list row, `pickKing` and the token page, where every one of those surfaces
  /// would need a third rendering for "we could not ask". The read rides a
  /// multicall that fails as a unit and has not been observed failing alone.
  /// Stated here so the next person meets it rather than discovers it.
  const hookBonded = new Set<number>();
  hookRows.forEach(({i}, k) => {
    const r = latched?.[k];
    if (r?.status === "success" && r.result === true) hookBonded.add(i);
  });

  const quoteUsd = await quoteUsdP;

  const entries = pending.map((p, i): BoardEntry | null => {
    const at = i * READS_PER_TOKEN;
    const ok = <T,>(n: number): T | null => {
      const r = details[at + n];
      return r?.status === "success" ? (r.result as T) : null;
    };
    const name = ok<string>(0);
    const symbol = ok<string>(1);
    const decimals = ok<number>(2);
    const totalSupply = ok<bigint>(3);
    const slot0 = ok<readonly [bigint, number, ...unknown[]]>(4);
    // Ordinary absences, not failures. See the note above.
    const logoUri = ok<string>(5);
    // The launch record wins where it has the answer. On the hooked line the two
    // legs are immutables that arrived WITH the launch, so they are known
    // without a call - `currentTaxes()` does not exist on that token at all.
    const taxes: readonly [number, number] | null =
      p.buyTaxBps !== null && p.sellTaxBps !== null
        ? ([p.buyTaxBps, p.sellTaxBps] as const)
        : ok<readonly [number, number]>(6);
    const creatorBps = ok<number>(7);
    const dividendBps = ok<number>(8);
    const burnBps = ok<number>(9);

    // A row that cannot be priced is dropped rather than shown wrong, and the
    // caller is told the count it asked for against the count it got.
    if (name === null || symbol === null || decimals === null || totalSupply === null || !slot0) {
      return null;
    }

    const sqrtP = slot0[0];
    const tickNow = slot0[1];

    /// 🔴 THE POOL ANSWERS IN ITS QUOTE, AND THE BOARD REPORTS DOLLARS. For
    /// every launch but one those are the same thing and the step below is the
    /// identity. For BABYARGUS they are not: its pool quotes ARGUS, at 18
    /// decimals against USDC's 6dp view and at a fifth of a cent apiece, so
    /// reading the ratio as dollars would have priced it near $6.7bn a token
    /// instead of $0.000012.
    ///
    /// So the ratio is taken in the quote's own base units - which is all
    /// `quoteRawPerTokenX18` ever returned - and multiplied by what one whole
    /// unit of that quote is worth. Both readings are from this render, so the
    /// product is a SPOT price and nothing here may be used to build history.
    const quote = quoteUsd.get(p.quoteAsset.toLowerCase()) ?? null;
    /// 🔴 UNPRICED, AND PUSHED HERE RATHER THAN WHERE THE QUOTE WAS DECODED.
    /// A quote whose own dollar price could not be read leaves this row with no
    /// honest dollar figure, which is exactly the state `Board.unpriced` names:
    /// real launch, no dollars to contribute, and a COUNT must still include it.
    /// It is the only `return null` in this function that is not a failure, so
    /// it pushes first - the subtraction at the end puts everything else in
    /// `omitted`.
    if (quote === null) {
      console.error(
        `[board] ${p.address} trades against ${p.quoteAsset}, and that quote's own USD ` +
          `price could not be read. The row is left out of the dollar figures and counted unpriced.`
      );
      unpriced.push(p.address);
      return null;
    }
    const priceX18 = composeUsdc6X18(
      quoteRawPerTokenX18(sqrtP, p.tokenIsToken0, Number(decimals)),
      quote
    );
    const capUsdc6 = (totalSupply * priceX18) / 10n ** BigInt(decimals) / 10n ** 18n;

    // SIGNED, and dividing one signed span by the other is what makes it right
    // for both orderings without needing to know which this is.
    //
    // It was an absolute distance, and that is wrong in a way that only shows at
    // the edges: |tickNow - tickStart| grows whichever direction the price
    // moves, so a token that fell BELOW its opening price would climb back
    // toward 100% as it fell further. The pad's own liquidity starts at the
    // opening tick, which makes that look unreachable - until you remember third
    // parties can mint below it and on this chain demonstrably do: ARGUS's pool
    // took three mints and a burn from ordinary EOAs in its first 33 hours.
    //
    // Clamped at both ends. 10000 therefore means genuinely at or past the bond
    // tick, which is what lets a caller tell "ready" from "nearly".
    let boardingBps: number | null = null;
    // 🔴 THE TICK RATIO WINS WHENEVER THERE IS A REAL MILESTONE TO MEASURE
    // AGAINST, AND THE ORDER OF THESE BRANCHES IS THE WHOLE POINT.
    //
    // It used to test `poolId` first, which sent EVERY hooked row to the
    // market-cap figure. That was right when the only hooked Portal had no
    // bond tick anywhere on chain; it is wrong now, and silently so - the
    // bonded Portal publishes a real `tickBond` per launch and the row would
    // still have rendered a hardcoded 2,500 -> 45,000 guess over the top of it.
    //
    // So: a real `tickBond` is used wherever one exists, which is the v3 line
    // AND the bonded hooked line. The market-cap figure survives only for the
    // FIRST hooked Portal, whose launches genuinely have no milestone - there
    // the number is a product statement, not a chain fact.
    //
    // 🔴 THIS USED TO END "and `launchStage` still returns unknown for those
    // rows so nothing calls them bondable", AND THE REASON WAS WRONG.
    // `curveProgressBps` answers a number for any readable market cap, so a
    // first-Portal row arrives at `launchStage` with a NON-NULL percentage and
    // comes back "curve" or "curve-complete". Nothing calls those rows bondable,
    // which was the claim worth making, but it is the `poolId` branch that
    // stops it and never the percentage. The field that actually separates a
    // milestone-less launch from one with a milestone is `bondTick`, which is
    // null here and nowhere else.
    //
    // The ratio is direction-agnostic on purpose. `tickBond` sits ABOVE
    // `tickStart` when the token is currency0 and BELOW it when it is not, and
    // ArgusV4HookedPortal:1244 refuses a launch where they are not ordered that
    // way - so the numerator and denominator carry the same sign and the
    // fraction is positive as price moves toward the milestone either way.
    if (p.tickBond !== null && p.tickBond !== p.tickStart) {
      // Measured in MARKET CAP, not in ticks - see {bondProgressBps}. The
      // expression lives in one function so this card and the token page cannot
      // drift apart about the same token, which two copies of it would.
      boardingBps = bondProgressBps(tickNow, p.tickStart, p.tickBond);
    } else if (p.poolId !== null) {
      boardingBps = curveProgressBps(capUsdc6);
    }

    return {
      address: p.address,
      creator: p.creator,
      name,
      symbol,
      decimals: Number(decimals),
      marketCapUsdc6: capUsdc6.toString(),
      priceUsdc6X18: priceX18.toString(),
      poolId: p.poolId,
      boardingBps,
      // The milestone itself, carried rather than only its consequence. It was
      // already destructured above to compute `boardingBps` and then thrown
      // away, which left every consumer unable to tell a hooked launch that has
      // a milestone from one that never had one - the two produce identical
      // percentages. See the field on BoardEntry.
      bondTick: p.tickBond,
      graduated: p.bonded || hookBonded.has(i),
      pool: p.pool,
      tokenIsToken0: p.tokenIsToken0,
      logo: resolveLogo(logoUri),
      buyTaxBps: taxes ? Number(taxes[0]) : null,
      sellTaxBps: taxes ? Number(taxes[1]) : null,
      taxSplitBps: taxSplit(taxes ? Number(taxes[0]) : null, creatorBps, dividendBps, burnBps),
      quoteAsset: p.quoteAsset,
      quoteLogo: quoteUsd.get(p.quoteAsset.toLowerCase())?.logo ?? null,
    };
  });

  const built = entries.filter((e): e is BoardEntry => e !== null);
  // WHAT THE ROW LIST LEFT OUT, AS A NUMBER RATHER THAN AS A SILENCE.
  //
  // `wanted` is every launch the readable Portals reported, before the cap and
  // before any read of a row's own. So a launch is in exactly one of three
  // places: it built a row, it is `unpriced`, or it went missing - trimmed by
  // `maxRows`, or dropped by one of the failures on the way down (an address
  // that would not resolve, a record that would not decode, a `slot0` that did
  // not answer). Every one of those drops is silent at the point it happens,
  // which is precisely why the count is taken here, at the end, by subtraction:
  // there is no branch left for a new drop to be added to without changing this
  // number.
  return {
    entries: built,
    unreadable,
    reported: wanted.length,
    unpriced,
    omitted: wanted.length - unpriced.length - built.length,
    // Carried, not re-read. See the field on {Board} for why the trade tape
    // cannot be honest without it.
    quotes: quoteUsd,
  };
}

/// React-cached, so a request that renders the board and folds it into /stats
/// pays for the Portals once. Split from `readBoardWith` only so that a test can
/// supply its own reader: `cache()` and `publicClient()` are both baked in here,
/// and the multi-Portal failure paths are unreachable from a live read while
/// exactly one Portal has ever been deployed.
export const readBoard = cache(async (): Promise<Board | null> => readBoardWith(publicClient()));

/// Every launch there is, with NO row cap. The read a PROFILE is built on.
///
/// A profile answers "what did this address launch", and answering it off
/// `readBoard` is answering it off the newest 60 rows - see {MAX_ROWS}. Today
/// the pad has fewer launches than that and the two return the same thing, which
/// is exactly why this exists now rather than on the day the difference becomes
/// visible: on that day the board is still right and the profile has quietly
/// started omitting people's oldest coins, with nothing on screen to say so.
///
/// SEPARATELY CACHED FROM `readBoard`, deliberately. `cache()` keys on the
/// function, so a request that renders both pays for both - which is correct,
/// because they are different reads. Folding them into one would mean either the
/// board pays the profile's cost or the profile inherits the board's cap.
///
/// 🔴 IT CATCHES, AND `readBoard` DOES NOT. Only the first phase of
/// `readBoardWith` is inside a try, so a later phase that rejects throws out of
/// both. That is unchanged for the board and it is likelier here: the phases do
/// not multiply with rows but their PAYLOADS do, and an uncapped read is the one
/// that can hand a node more than it will answer. Rather than change the shared
/// path's failure semantics - which would alter the board this task must not
/// touch - the uncapped entry point converts that rejection into the same `null`
/// the first phase already returns, so a profile page has one thing to render
/// for "we could not read it" instead of two.
export const readAllLaunches = cache(async (): Promise<Board | null> => {
  try {
    return await readBoardWith(publicClient(), ARGUS_PORTALS, {maxRows: null});
  } catch {
    return null;
  }
});

export {readBoardWith};

/// The launches one address created, out of a board that has already been read.
///
/// PURE, and split from the read for the same reason {launchStage} is: a profile
/// page, a creator's fee card and anything else asking the same question must
/// not each write their own address comparison. The one here is
/// case-insensitive, because a launch record comes back checksummed and a URL
/// segment does not, and `"0xAb..." === "0xab..."` is false in a way that renders
/// as "this address has launched nothing".
///
/// ORDER IS THE BOARD'S ORDER, preserved rather than re-sorted: newest Portal
/// first, newest index first within a Portal. The board's own docstring is clear
/// that this is not a global chronology, and sorting it here would dress it up as
/// one.
///
/// AN EMPTY RESULT MEANS "NONE OF THESE ROWS", WHICH IS NOT "NONE". It is a
/// filter over rows the caller already holds, so it can only ever be as complete
/// as what it was handed - which is why {readAllLaunches} exists and why a page
/// must not feed this the capped board. "We could not read it" is upstream, and
/// it is the null this module returns rather than an empty array.
export function launchesBy(entries: readonly BoardEntry[], creator: string): BoardEntry[] {
  const who = creator.trim().toLowerCase();
  // A null creator never matches anything, including the zero address, which is
  // what {creatorOf} normalises an undecodable word 0 to. So a decode drift
  // yields an empty profile rather than attributing the whole pad to 0x0.
  return entries.filter((e) => e.creator !== null && e.creator.toLowerCase() === who);
}

/// Where a launch actually stands on its curve. FOUR STATES, and the third one
/// is why this function exists.
///
/// The board used to have two, and it was wrong. `boardingBps` CLAMPS at 10,000,
/// so a token whose price has crossed the bond tick reads exactly 100 - and the
/// card printed "BOARDING 100%" for it, which describes a token that has
/// finished the curve as still travelling it. Observed on ARCASH: current
/// Portal, tickStart -403,600, tickBond -372,200, price already past the bond
/// tick, and `launches(token).bonded` still false.
///
/// THAT MIDDLE STATE IS NOT A RACE THAT RESOLVES ITSELF. `bond()` is
/// permissionless and only latches a flag; it moves no funds, and nothing calls
/// it automatically unless a keeper happens to be running and scoped to include
/// the token. ARGUS sat there for a while for exactly that reason. So it can
/// last hours, and "100%" reads as "nearly there" when the truth is "done,
/// waiting for anyone at all to press the button".
///
/// `graduated` HERE IS THE LATCHED BOND FLAG, not the token's own
/// `graduated()` getter - see the field on BoardEntry. Two different things
/// wear that name in this codebase and only one of them is on this type.
///
/// 🔴 IT NO LONGER COMES FROM ONE PLACE, and the docstring said it did. On the
/// v3 line it is the Portal's `bonded` word out of the launch record; on the
/// hooked line the Portal has no slot for it and it is read off the launch's
/// own HOOK. `readBoardWith` fills the field from whichever applies, so this
/// function does not have to know which line it is looking at.
export type LaunchStage =
  /// Still travelling the curve. `boardingBps` is a real percentage.
  | "boarding"
  /// Price past the bond tick, flag not yet latched. Anyone may call `bond()`.
  | "bondable"
  /// The Portal's bond flag is set. The token trades on Uniswap now.
  | "bonded"
  /// 🔴 THE v4 HOOKED LINE, TRAVELLING. The percentage is real - the
  /// price is genuinely that far from the opening valuation toward the
  /// milestone - but there is no `bond()` and no `bondable()` anywhere on this
  /// line, so it must not be called "boarding" or "bondable". Those words
  /// promise a transaction somebody sends. This one names a position.
  ///
  /// 🔴 "THERE IS NO BOND TICK AND NO FLAG" IS WHAT THIS USED TO SAY, AND IT
  /// IS FALSE NOW. Portals #4, #5 and #6 record a `tickBond` per launch and
  /// their hooks latch a `bonded` flag inside the swap that crosses it. What
  /// has NOT changed is that nothing is left for a reader to do at the top: the
  /// latch is automatic, which is the whole reason these two states are not
  /// "bondable". A hooked launch that has latched is `graduated` and comes back
  /// "bonded" above, before this state is reachable.
  | "curve"
  /// The same line, past the milestone. Nothing happened on chain when it
  /// crossed, and the copy must not imply that anything did.
  | "curve-complete"
  /// The launch recorded no bond tick, so there is nothing to measure against
  /// and no honest percentage to print. Distinct from 0%.
  | "unknown";

/// Derived in ONE place so the card, the list row, the featured strip and the
/// hero's crown cannot end up disagreeing about which of the four a token is in.
/// Every one of those surfaces printed its own ternary over the same two fields
/// before this existed, which is how the same bug came to be in four places.
export function launchStage(e: {
  boardingBps: number | null;
  graduated: boolean;
  /// Non-null means the v4 hooked line. Present on `BoardEntry`; optional so a
  /// caller passing a bare shape still typechecks.
  poolId?: `0x${string}` | null;
}): LaunchStage {
  if (e.graduated) return "bonded";
  // 🔴 THE HOOKED LINE GETS ITS OWN TWO STATES, and the reason is a word
  // rather than a number. Its progress figure is REAL - the price really is
  // that far from the opening valuation toward the milestone - but there is
  // nothing for a reader to send: no `bond()` and no `bondable()` exist on this
  // line, the hook latches inside `afterSwap` by itself, and the token is
  // already a live pool with nowhere to migrate to. Returning "boarding" or
  // "bondable" here would put "ready to bond" on screen and promise a
  // transaction that will never appear.
  //
  // A LATCHED ROW NEVER REACHES THIS BRANCH: `graduated` is tested first, and
  // on this line it is the hook's own flag. So these two states describe a
  // hooked launch that has not bonded, whether or not it has a milestone at
  // all - which is a separate question, answered by `bondTick`.
  if (e.poolId != null) {
    if (e.boardingBps === null) return "unknown";
    return e.boardingBps >= 10_000 ? "curve-complete" : "curve";
  }
  if (e.boardingBps === null) return "unknown";
  return e.boardingBps >= 10_000 ? "bondable" : "boarding";
}

/// The board's headline figure, kept here so the page and the card cannot
/// disagree about what a market cap means: price times FULL supply, including
/// tokens still sitting in the curve position that have never been bought.
export const fullyDilutedUsdc6 = (e: BoardEntry) => BigInt(e.marketCapUsdc6);

/// Any RAW base-unit amount of a launch's token, in the same 6dp USDC units the
/// market cap is in.
///
/// Deliberately the same arithmetic as `capUsdc6` above, in the same order, and
/// that is the point of it existing rather than being written out at the call
/// site: `pricedUsdc6(e, totalSupply)` IS the market cap. A second amount of the
/// same token - the balance sitting at the burn address, say - therefore cannot
/// come out priced under a different convention from the cap it is compared to,
/// and floor division at each step means a share of the supply can never price
/// above the whole of it.
export const pricedUsdc6 = (e: BoardEntry, raw: bigint) =>
  (raw * BigInt(e.priceUsdc6X18)) / 10n ** BigInt(e.decimals) / 10n ** 18n;

export {USDC_SCALE};

/// The token whose FIRST crossing of $30,000 is the most recent.
///
/// $30,000 AGAINST A $45,000 BOND, so the bar sits two thirds of the way up the
/// curve. Both numbers are FULLY DILUTED and are the same measure, which is the
/// one thing here worth checking rather than assuming: `marketCapUsdc6` is price
/// times full supply and `BOND_FDV_USDC6` in app/create is an FDV target, so the
/// bar is not converting between two different ideas of what a token is worth.
///
/// 🔴 THIS REPLACES "THE BIGGEST TOKEN OVER THE BAR", WHICH COULD NOT MOVE. That
/// rule barred graduated tokens from contending, every Argus launch has
/// graduated, so the contender set was empty on every render and the crown fell
/// to a fallback that picked the largest token of all time. $ARGUS at $2.1M,
/// permanently, under the words "Largest on the board". The hero slot the owner
/// wanted pointed at launches just reaching $30,000 was pinned to the one token
/// that could never be dethroned.
///
/// 🔴 THE FALLBACK IS GONE AND ITS ARGUMENT IS ANSWERED RATHER THAN IGNORED. It
/// existed because "without it the hero has a fixed hole in it and an empty card
/// reads as broken", and it warned that letting graduates contend outright would
/// "pin it permanently on the biggest all-time graduate and make the $30,000 bar
/// unreachable by anything". Both were true OF A SIZE ORDERING and neither
/// survives a recency one:
///
///   Graduates now contend, and cannot pin anything. A first crossing is a fixed
///   instant, so the largest graduate holds the crown exactly until the next
///   token crosses $30,000 and not one render longer. The failure that rule was
///   written to avoid is structurally impossible here rather than guarded
///   against.
///
///   An empty card no longer reads as broken, because it is no longer empty. The
///   card renders the $30,000 bar itself with "First past $30K takes it", which
///   is an open race rather than a hole. See components/KingOfTheHill.tsx, which
///   carried the same "no card at all rather than an empty frame" rule and now
///   carries the replacement.
///
/// 🔴 "NEVER CROWN THE SAME TOKEN TWICE" IS THE ORDERING ITSELF, NOT A FLAG. A
/// token's first crossing never changes, so once a later token crosses, the
/// earlier one is permanently below it and can never return to the top. The
/// timestamp IS the "already kinged" mark. A separate stored flag would be a
/// second answer to the same question, and the two would disagree the first time
/// one of them was written by a keeper that died half way.
///
/// NOTHING PERSISTS THE KING, and nothing needs to. An unchanged index
/// recomputes to the same winner, which is what "the existing one stays when
/// there is no activity" means from the reader's side. Unlike the size rule, a
/// reigning king dumping back under $30,000 does NOT lose the crown: it crossed,
/// and that is a fact about the past that a later price cannot undo.
///
/// Ties break on address, so the crown cannot flicker between two tokens that
/// crossed in the same second across a re-render.
export const KING_FLOOR_USDC6 = 30_000n * 10n ** 6n;

/// What the fills index could tell us about first crossings.
///
/// A PLAIN VALUE RATHER THAN A READ, so `pickKing` stays pure and synchronous
/// and the whole crown rule is assertable from a literal. lib/board/crown.ts
/// builds it out of `argus_fills`; this module never learns that it exists.
export type Crossings = {
  /// Lowercase token address to the unix second of its FIRST fill at or above
  /// the price that makes it worth $30,000. Absent means one of two things and
  /// `unrankable` is what tells them apart.
  first: ReadonlyMap<string, number>;
  /// 🔴 LAUNCHES THE INDEX CANNOT SPEAK FOR AT ALL, lowercase, which is NOT the
  /// same as launches that have not crossed. It used to hold the ARGUS-quoted
  /// launches on Portal #6 permanently, because the PnL keeper would only index
  /// launches quoted in USDC; it now holds only launches the keeper has not
  /// WALKED yet, which the next pass clears. Carried so the card can say "not
  /// indexed" instead of "nothing has crossed yet", which would be a confident
  /// claim about tokens nothing has ever looked at.
  unrankable: readonly string[];
};

/// The crown, or which of the two reasons there is not one. Declared beside the
/// card in components/KingOfTheHill.tsx, with {KingToken}, because it is the
/// card's contract rather than the board's.
export function pickKing(entries: BoardEntry[], crossings: Crossings | null): KingVerdict {
  // A store that could not be read. Never the open-race card: see `KingVerdict`.
  if (crossings === null) return {state: "unknown"};

  let best: BoardEntry | null = null;
  let bestAt = -1;
  for (const t of entries) {
    const at = crossings.first.get(t.address.toLowerCase());
    if (at === undefined) continue;
    // Strictly later wins, so an equal timestamp falls through to the address
    // tiebreak and the LOWEST address holds it - the same direction the old sort
    // resolved ties in, kept so the crown cannot flicker across a re-render.
    if (at > bestAt || (at === bestAt && best !== null && t.address.toLowerCase() < best.address.toLowerCase())) {
      best = t;
      bestAt = at;
    }
  }

  if (best === null) {
    // 🔴 "NOBODY HAS CROSSED" IS ONLY HONEST IF SOMEBODY COULD HAVE. When every
    // launch on the board is unrankable there is no race to report as open, only
    // an index with nothing in it, and saying otherwise would put a confident
    // sentence over tokens nothing has ever indexed. An empty board lands here
    // too, and "unknown" is right for it: there is no race yet either.
    const rankable = entries.filter((t) => !crossings.unrankable.includes(t.address.toLowerCase()));
    return rankable.length > 0 ? {state: "open"} : {state: "unknown"};
  }

  return {
    state: "crowned",
    king: {
      address: best.address,
      name: best.name,
      ticker: best.symbol,
      // The crown is the most looked-at token on the page, so it is the most
      // conspicuous place to draw a monogram for a token that has art.
      imageUrl: best.logo,
      marketCapUsdc6: best.marketCapUsdc6,
      // 🔴 NULL IS "DRAW NO BAR", AND IT IS NOW REACHABLE RATHER THAN GUARDED
      // AGAINST. The old rule refused to crown a launch with no bond tick
      // BECAUSE the card could not draw its progress; under recency that would
      // mean refusing the crown to the newest crosser over a decoration. So the
      // bar became optional instead: a launch with no recorded bond tick, and a
      // launch that has left the curve entirely, both hand over null and the
      // card simply omits the row. A graduated token is not 100% boarded, it is
      // not boarding at all, and `?? (graduated ? 10_000 : 0)` is what had the
      // hero printing BOARDING 100% over a token that had finished.
      boardingBps: best.graduated ? null : best.boardingBps,
      crossedAtSec: bestAt,
    },
  };
}

/// The buy tax, split the way the CREATOR set it up.
///
/// THIS IS THE ALLOCATION FROM /create, NOT THE PROCESSOR'S INTERNAL ARITHMETIC,
/// and the difference is deliberate. `ArgusTaxProcessor._accrue` takes the Argus
/// fee off the top and splits the remainder three ways, so a 3% tax on a
/// creator-only token really does move 2.97% to the creator and 0.03% to Argus.
/// Reporting it that way is arithmetically true and answers a question nobody
/// asked: a creator who typed 3% into the create form, and a trader deciding
/// whether to buy, both want to know that the 3% is a CREATOR fee rather than a
/// dividend or a burn. "Creator 2.97%, Argus 0.03%" spends the card's smallest
/// surface on a platform fee two orders of magnitude below everything near it.
///
/// So the shares here are `creatorBps`, `dividendBps` and `burnBps` - exactly
/// the split the create form collects and enforces to sum to 10,000 - and the
/// Argus fee is not a row. It is not hidden either: it is a Portal immutable,
/// stated on /create where the decision is made and in the docs.
///
/// 🔴 THESE ARE SHARES OF THE TAX, NOT OF A TRADE, AND THEY USED TO BE THE
/// OTHER THING. This function multiplied each allocation by the tax rate, so a
/// token taking 1% and sending all of it to its creator reported `creator: 100`
/// and the card rendered "Creator 1%". Every number in that sentence is
/// arithmetically true and the panel still read wrong: beside a "1%/1%" tax
/// badge, "Creator 1%" invites the reading that the creator's share is one
/// percent OF THE TAX, when it is the whole of it. A 1% tax split evenly
/// between dividends and burn was worse - it printed "0.50%" twice, two numbers
/// that look like small independent fees rather than the two halves they are.
///
/// The rate already sits next to the panel, in the badge that opens it. So the
/// panel's job is the SPLIT, and a split is a proportion: "Creator 100%",
/// "Dividends 50%, Burn 50%". Multiplying back out to trade percentages
/// answered a question the badge had already answered, and lost the proportion
/// doing it.
///
/// `taxBps` is still taken and still gates the result, because a split with no
/// rate beside it is not renderable - the panel is only ever opened from the
/// badge - but it no longer scales the shares.
///
/// Returns null unless every part was read. A partial split would render as a
/// breakdown that does not add up.
export function taxSplit(
  taxBps: number | null,
  creatorBps: number | null,
  dividendBps: number | null,
  burnBps: number | null
): {creator: number; dividends: number; burn: number} | null {
  if (taxBps === null || creatorBps === null || dividendBps === null || burnBps === null) {
    return null;
  }
  return {creator: creatorBps, dividends: dividendBps, burn: burnBps};
}
