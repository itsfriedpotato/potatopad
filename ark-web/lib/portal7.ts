import {encodeFunctionData, parseAbi, type Address, type Hex} from "viem";

import {quoteTokenAbi, type QuotedLaunchBase, type QuotedLaunchMeta} from "@/lib/quotedLaunch";

/* ------------------------------------------------------------------------- *
 * Portal #7's launch, and the one field that is new.
 *
 * #7 IS #6 WITH USDC PAYOUTS FOR QUOTES THAT ARE NOT KEEP-LISTED. Everything
 * this module does not mention is #6 unchanged: the same eleven-word record,
 * the same non-payable approve-then-launch dev buy, the same mined hook salt,
 * and the same four hook-salt reads (`predictSplitter`, `hookInitCodeHash`,
 * `predictHook`, `hookCreate2Salt`), whose selectors are byte-identical on the
 * two Portals - which is why lib/hookSalt/portal-reads.mjs needs no #7 branch.
 *
 * WHAT IS NEW IS `expectConvert`, THE FOURTEENTH FIELD, and it exists because
 * the keep-list flip is INSTANT. Between the moment a creator reads "pays out in
 * USDC" on the page and the moment they sign, the Safe can flip the quote to
 * keep-listed and the launch would pay out in the quote instead - permanently,
 * with no setter anywhere to correct it. So the page sends what it SHOWED, and
 * the Portal refuses the launch (`PayoutAssetChanged`) rather than silently
 * paying out in something else.
 *
 * 🔴 WHICH MEANS THE VALUE MUST COME FROM THE READ THAT FED THE SCREEN, NOT
 * FROM A FRESH ONE AT SIGNING TIME. Re-reading `payoutAssetFor` in the submit
 * handler and deriving the field from that answer makes the check vacuous: the
 * two would agree by construction and the Portal could never refuse. See the
 * create page, which reads it in its load effect and threads the answer here.
 * ------------------------------------------------------------------------- */

/// `launch` on `ArgusV4Portal7`, selector 0x11b8f0f1. Mirrors, in order,
/// `struct V4HookedLaunchParams7` in ArgusV4Portal7.sol.
///
/// #6's THIRTEEN FIELDS WITH `expectConvert` APPENDED, and appending it MOVED
/// THE SELECTOR - #6's 0x67e33d78 is not this. That is the loud kind of break
/// rather than the silent one: #6's encoding sent to #7, or the reverse, hits an
/// unknown selector and reverts in simulation instead of launching with its
/// fields shifted by one.
export const PORTAL7_LAUNCH_SIGNATURES = [
  "struct V4TokenMeta { string imageURI; string website; string twitter; string telegram; string description; }",
  "struct V4HookedLaunchParams7 { string name; string symbol; uint256 totalSupply; uint256 startFdvUsdc6; uint256 bondFdvUsdc6; uint16 buyTaxBps; uint16 sellTaxBps; uint16 creatorBps; uint16 burnBps; uint16 dividendBps; uint16 liquidityBps; uint256 devBuyQuote; address quoteAsset; uint8 expectConvert; }",
  "function launch(V4HookedLaunchParams7 p, V4TokenMeta meta, bytes32 salt, bytes32 hookSalt) returns (address token)",
] as const;

/// The reverts only #7 can raise, from the three contracts a launch touches.
///
/// A LAUNCH INITIALIZES A TOKEN AND A SPLITTER INSIDE THE SAME CALL, so the
/// contract that refuses is often not the Portal. viem can only name a custom
/// revert whose selector is in the ABI it was handed, and without these a
/// creator sees a bare `0x…` for refusals that have exact causes: a quote whose
/// route has not been executed yet, a tier the Safe has not enabled, a keeper
/// that has not been set.
export const PORTAL7_LAUNCH_ERRORS = [
  // ArgusV4Portal7 itself.
  "error PayoutAssetChanged(address payoutAsset)",
  "error QuoteNotConvertible()",
  "error ExpectConvertOutOfRange()",
  "error SplitterRegistryMismatch()",
  // ArgusV4HookedSplitter7, from `initialize` during the launch.
  "error RegistryUnreadable()",
  "error NoRoute()",
  "error TierDisabled()",
  "error NoKeeper()",
  "error QuoteDividendCannotConvert()",
  "error PayoutAssetMismatch()",
  // ArgusV4LaunchToken7, from its own `initialize`. It refuses a payout asset
  // that is neither the launch's quote nor the default, which is the defence in
  // depth behind the Portal trusting the registry's answer.
  "error PayoutAssetNotAllowed()",
] as const;

export const portal7LaunchAbi = parseAbi([...PORTAL7_LAUNCH_SIGNATURES, ...PORTAL7_LAUNCH_ERRORS]);

/// THE DISCRIMINATOR. `LAUNCH_STRUCT_WORDS()` answers 11 on #6 AND on #7 - the
/// record did not change - so the width cannot tell them apart. `registry()` is
/// a #7 immutable and reverts on #6, which is the whole test. Used by the create
/// page to pick an encoding and by lib/portals.ts to mark a launch as #7's.
export const portal7ProbeAbi = parseAbi([
  "function registry() view returns (address)",
  /// Read beside it, because the Portal's own payout rule starts with it: a
  /// launch against the DEFAULT quote never reaches the registry at all
  /// (`_payoutAssetFor`), so a page that asked the registry about USDC would be
  /// asking a question the contract does not ask.
  "function defaultQuoteAsset() view returns (address)",
]);

/// The one registry read the create page makes, and it is the SAME call the
/// Portal makes inside `launch` (`_payoutAssetFor`). Asking a different question
/// than the contract asks is how a page comes to display one thing and send
/// another.
export const quoteRouteRegistryAbi = parseAbi([
  "function payoutAssetFor(address quote) view returns (address)",
]);

/// What `expectConvert` means on chain, named rather than left as loose numbers.
///
///   EITHER  0  no opinion: the launch takes whatever the registry says.
///   QUOTE   1  must pay out in the QUOTE (the default quote, or keep-listed).
///   USDC    2  must pay out in USDC (the quote converts).
///
/// 🔴 `USDC` IS "CONVERTED", NOT "PAYS DOLLARS", AND THE DIFFERENCE BITES ON
/// THE DEFAULT QUOTE. A USDC launch pays USDC and does not convert, so it takes
/// `QUOTE`; sending `USDC` there reverts `PayoutAssetChanged(0x3600)` - an error
/// naming USDC on a launch that pays USDC, which is exactly the shape of message
/// nobody would debug quickly. Portal #7 test `ArgusV4Portal7.t.sol:444` pins it.
export const EXPECT_CONVERT = {EITHER: 0, QUOTE: 1, USDC: 2} as const;
export type ExpectConvert = (typeof EXPECT_CONVERT)[keyof typeof EXPECT_CONVERT];

/// The value that says "pay out in what the page showed", from the payout asset
/// the page showed and the quote it is launching against.
///
/// NEVER 0 AND NEVER ABOVE 2. Zero opts out of the protection this field exists
/// for, and anything above 2 now reverts `ExpectConvertOutOfRange` - it used to
/// read as 0, which made an encoding slip disable the check in silence (review
/// A, N-1). Both legal answers are derived from one comparison, so the page
/// cannot send `QUOTE` while showing USDC.
export function expectConvertFor(input: {quote: Address; payoutAsset: Address}): ExpectConvert {
  return input.payoutAsset.toLowerCase() === input.quote.toLowerCase()
    ? EXPECT_CONVERT.QUOTE
    : EXPECT_CONVERT.USDC;
}

/// #6's params with `expectConvert` appended. Keyed by NAME, so the field ORDER
/// lives in the struct above and nowhere else - the same rule
/// {quotedLaunchParams} follows for #6.
export function portal7LaunchParams<P extends object>(
  base: P,
  devBuyQuote: bigint,
  quoteAsset: Address,
  expectConvert: ExpectConvert
): P & {devBuyQuote: bigint; quoteAsset: Address; expectConvert: ExpectConvert} {
  return {...base, devBuyQuote, quoteAsset, expectConvert};
}

/// [approve, launch] as one atomic EIP-5792 batch, the #7 encoding.
///
/// The same shape and the same reasoning as {quotedLaunchBatch}: the order is
/// load-bearing because the dev buy is a `transferFrom` against the allowance
/// the first call sets, both calls are built from ONE `devBuy` figure, and
/// neither carries a `value` because #7 is not payable.
export function portal7LaunchBatch(input: {
  portal: Address;
  quote: Address;
  devBuy: bigint;
  params: QuotedLaunchBase;
  meta: QuotedLaunchMeta;
  salt: Hex;
  hookSalt: Hex;
  expectConvert: ExpectConvert;
}): {to: Address; data: Hex}[] {
  return [
    {
      to: input.quote,
      data: encodeFunctionData({
        abi: quoteTokenAbi,
        functionName: "approve",
        args: [input.portal, input.devBuy],
      }),
    },
    {
      to: input.portal,
      data: encodeFunctionData({
        abi: portal7LaunchAbi,
        functionName: "launch",
        args: [
          portal7LaunchParams(input.params, input.devBuy, input.quote, input.expectConvert),
          input.meta,
          input.salt,
          input.hookSalt,
        ],
      }),
    },
  ];
}

/// What the create page tells a creator their launch will pay out in.
///
/// TWO FACTS IN ONE LINE, and the second is the one a creator cannot see
/// anywhere else: WHO is paid in it. The splitter pays the creator and the
/// treasury, and the tracker pays holders, in the same asset - so "pays out in
/// USDC" covers the creator's own fees AND their holders' dividends.
export function payoutNote(input: {quoteSymbol: string; payoutSymbol: string}): string {
  return input.payoutSymbol === input.quoteSymbol
    ? `Fees and dividends pay out in ${input.payoutSymbol}.`
    : `Fees and dividends convert to ${input.payoutSymbol} before they are paid.`;
}
