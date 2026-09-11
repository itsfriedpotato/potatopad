import {parseAbi, type Address} from "viem";

import {USDC_6} from "@/lib/v4";

/* ------------------------------------------------------------------------- *
 * Portal #6's launch, and the approval its dev buy needs.
 *
 * A MODULE OF ITS OWN rather than more of app/create/page.tsx, because this is
 * the part that has to be checked against the compiled Portal and the page is a
 * client component a test cannot import. `lib/portal6.test.ts` encodes a launch
 * through `quotedLaunchAbi` and through the forge artifact's ABI and requires
 * the two calldatas to be identical, byte for byte.
 *
 * Which Portal gets this encoding is decided by the Portal, not here: the create
 * page asks `LAUNCH_STRUCT_WORDS()` and uses this module only when the answer is
 * 11. See `recordShape` in lib/portals.ts.
 * ------------------------------------------------------------------------- */

/// The quote every #6 launch from this site names: Arc USDC's 6dp ERC-20
/// view, which Portal #6's constructor approves as its default and nothing can
/// revoke. One constant, so the day there is a quote picker there is one place
/// that stops being a constant.
export const LAUNCH_QUOTE: Address = USDC_6;

/// `launch` on `ArgusV4Portal6`, selector 0x67e33d78. Mirrors, in order,
/// `struct V4HookedLaunchParams` in ArgusV4Portal6.sol and `struct V4TokenMeta`
/// in types/ArgusV4Types.sol.
///
/// 🔴 #5's STRUCT WITH TWO FIELDS APPENDED, AND `launch` IS NOT PAYABLE.
///
///   devBuyQuote  the dev buy in the quote's OWN decimals, 6 for Arc USDC.
///                The Portal pulls it with `transferFrom`, so the creator
///                approves the Portal first. It replaces `msg.value`, which #6
///                does not accept at all.
///   quoteAsset   the quote this launch trades against. It must be on the
///                Portal's `quoteApproved` list or the launch reverts
///                `QuoteNotApproved`.
///
/// `startFdvUsdc6` and `bondFdvUsdc6` keep their names and are RAW UNITS OF
/// THE QUOTE: $2,500 and $45,000 are right in 6dp only because the quote is
/// USDC. The tuple is part of the selector, so #5's encoding sent to #6, or the
/// reverse, hits an unknown selector and reverts in simulation. It cannot
/// launch with its fields shifted by one.
export const QUOTED_LAUNCH_SIGNATURES = [
  "struct V4TokenMeta { string imageURI; string website; string twitter; string telegram; string description; }",
  "struct V4HookedLaunchParams { string name; string symbol; uint256 totalSupply; uint256 startFdvUsdc6; uint256 bondFdvUsdc6; uint16 buyTaxBps; uint16 sellTaxBps; uint16 creatorBps; uint16 burnBps; uint16 dividendBps; uint16 liquidityBps; uint256 devBuyQuote; address quoteAsset; }",
  "function launch(V4HookedLaunchParams p, V4TokenMeta meta, bytes32 salt, bytes32 hookSalt) returns (address token)",
] as const;

/// The reverts a #6 launch can raise that #5 cannot. The create page adds
/// these to the errors it already names, so viem decodes them to a name
/// instead of printing a selector.
export const QUOTED_LAUNCH_ERRORS = [
  "error QuoteNotApproved()",
  "error QuoteShape()",
  // 🔴 HAND-ADDED. Declared in `ArgusV4DevBuyERC20`, the library the Portal
  // DELEGATECALLs for the dev buy, so it is NOT in the Portal's compiled ABI -
  // and an ABI regenerated from that artifact alone would silently drop it.
  "error FeeOnTransferQuote()",
  // OpenZeppelin's, raised by the dev buy's `safeTransferFrom` and refund.
  "error SafeERC20FailedOperation(address token)",
  "error InsufficientBalance(uint256 balance, uint256 needed)",
] as const;

export const quotedLaunchAbi = parseAbi([...QUOTED_LAUNCH_SIGNATURES, ...QUOTED_LAUNCH_ERRORS]);

/// The two calls the approval step makes on the quote token.
///
/// `approve` DECLARES NO RETURN ON PURPOSE. The calldata is identical either
/// way, and nothing reads the bool, but viem's simulation DECODES whatever the
/// ABI declares - so a token that returns no data from `approve`, the USDT
/// shape, would fail the approval step on a decode rather than on anything the
/// token did. Arc USDC does return the bool (Portal6Fork.t.sol calls it through
/// `IERC20`, which reverts on a short return); leaving it undeclared keeps this
/// step from depending on that for the next quote.
export const quoteTokenAbi = parseAbi([
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount)",
]);

/// #5's params with #6's two fields appended. Keyed by name, so the ORDER
/// lives in the struct above and nowhere else.
export function quotedLaunchParams<P extends object>(
  base: P,
  devBuyQuote: bigint,
  quoteAsset: Address
): P & {devBuyQuote: bigint; quoteAsset: Address} {
  return {...base, devBuyQuote, quoteAsset};
}

/// Whether the Portal has to be approved before this launch can pull its dev
/// buy. No dev buy, no approval.
///
/// EXACT, NOT STANDING. The create page approves the dev buy and nothing more,
/// and the Portal's pull spends the whole allowance: the unspent part of the
/// buy comes back as a transfer, not as allowance. So a creator retrying a
/// launch that never landed still has the allowance and is not asked twice,
/// while a SECOND SUCCESSFUL launch with a dev buy asks again. Saving that
/// prompt would take a standing approval to an unaudited Portal, which is not
/// this screen's decision to make for a creator.
export function approvalShortfall(allowance: bigint, amount: bigint): boolean {
  return amount > 0n && allowance < amount;
}
