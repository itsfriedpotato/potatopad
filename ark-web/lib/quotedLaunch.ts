import {
  BaseError,
  UserRejectedRequestError,
  encodeFunctionData,
  parseAbi,
  type Address,
  type Hex,
} from "viem";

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

/// The three calls the approval step makes on the quote token.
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
  "function balanceOf(address account) view returns (uint256)",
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

/* ------------------------------------------------------------------------- *
 * One confirmation where the wallet can do it: EIP-5792.
 *
 * The owner's ruling: the contract stays approve-then-launch, and the SITE
 * bundles the two where the wallet supports it. A wallet that can send calls
 * atomically on Arc gets [approve, launch] as ONE `wallet_sendCalls`, confirmed
 * once, landing or failing together. Any other wallet gets two transactions.
 * Everything below is the pure half of that, so the choice can be tested
 * without a wallet; the create page does the asking and the sending.
 * ------------------------------------------------------------------------- */

/// What a wallet says about sending calls atomically on one chain.
///
///   supported    it can, now
///   ready        it can once the account is upgraded (EIP-7702), which the
///                wallet asks the creator about inside the same confirmation
///   unsupported  it cannot, it did not say, or it could not be asked
export type AtomicSupport = "supported" | "ready" | "unsupported";

/// Read atomic support for `chainId` out of a `wallet_getCapabilities` answer.
///
/// TAKES THE WHOLE ANSWER, NOT ONE CHAIN'S SLICE, because EIP-5792 lets a
/// wallet file capabilities that hold on every chain under `0x0`, and viem's
/// `getCapabilities` with a `chainId` returns only that chain's entry and
/// drops `0x0`. So the page makes the raw request and this reads both: the
/// chain's own entry wins, `0x0` fills in. Keys arrive as hex from the wallet
/// (`0x13b2`) or as decimal once viem has been through them (`5042`), and
/// `Number` reads both.
///
/// `atomicBatch: {supported: true}` is the capability's spelling before
/// EIP-5792 v2. Counted as supported ONLY because a refused batch falls back
/// to two transactions: viem sends `version: "2.0.0"`, which an old-draft
/// wallet may refuse, and that refusal lands in the fallback rather than in an
/// error. It is not a claim that old-draft wallets batch.
///
/// Anything unreadable is `unsupported`, the answer that costs a creator one
/// extra confirmation rather than a launch.
export function atomicSupportOn(capabilities: unknown, chainId: number): AtomicSupport {
  if (!capabilities || typeof capabilities !== "object") return "unsupported";
  let forChain: unknown;
  let forAll: unknown;
  for (const [key, value] of Object.entries(capabilities)) {
    // `Number("")` is 0, and an empty key is not the all-chain entry.
    const id = key.trim() === "" ? Number.NaN : Number(key);
    if (id === chainId) forChain = value;
    else if (id === 0) forAll = value;
  }
  const read = (caps: unknown): AtomicSupport | null => {
    if (!caps || typeof caps !== "object") return null;
    const c = caps as {atomic?: {status?: unknown}; atomicBatch?: {supported?: unknown}};
    const status = c.atomic?.status;
    if (status === "supported" || status === "ready" || status === "unsupported") return status;
    if (c.atomicBatch && typeof c.atomicBatch === "object") {
      return c.atomicBatch.supported === true ? "supported" : "unsupported";
    }
    return null;
  };
  return read(forChain) ?? read(forAll) ?? "unsupported";
}

/// How a #6 launch gets its dev buy approved.
///
///   launch               nothing to approve: no dev buy, or an allowance that
///                        already covers it. ONE confirmation.
///   batch                approve + launch as one atomic EIP-5792 batch. ONE.
///   approve-then-launch  two transactions. TWO.
export type DevBuyPath = "launch" | "batch" | "approve-then-launch";

/// THE PATH CHOICE, and the only place it is made. The allowance is looked at
/// before the wallet's capabilities, so a wallet that can batch is still not
/// sent an approval it does not need.
export function devBuyPath(input: {devBuy: bigint; allowance: bigint; atomic: AtomicSupport}): DevBuyPath {
  if (!approvalShortfall(input.allowance, input.devBuy)) return "launch";
  return input.atomic === "unsupported" ? "approve-then-launch" : "batch";
}

/// The `launch` fields the create page builds: #5's params, and the meta.
export type QuotedLaunchBase = {
  name: string;
  symbol: string;
  totalSupply: bigint;
  startFdvUsdc6: bigint;
  bondFdvUsdc6: bigint;
  buyTaxBps: number;
  sellTaxBps: number;
  creatorBps: number;
  burnBps: number;
  dividendBps: number;
  liquidityBps: number;
};
export type QuotedLaunchMeta = {
  imageURI: string;
  website: string;
  twitter: string;
  telegram: string;
  description: string;
};

/// The batch: approve, then launch, in that order, both from ONE amount.
///
/// 🔴 THE ORDER IS THE WHOLE BATCH. The launch's dev buy is a `transferFrom`
/// against the allowance the first call sets, so the other order reverts.
/// And the approval and the launch's `devBuyQuote` are built from the SAME
/// `devBuy` here, rather than by two call sites that could disagree: an
/// approval smaller than the dev buy is a batch that reverts, and a larger
/// one is the standing approval the owner ruled out. No `value` on either,
/// because #6 is not payable.
export function quotedLaunchBatch(input: {
  portal: Address;
  quote: Address;
  devBuy: bigint;
  params: QuotedLaunchBase;
  meta: QuotedLaunchMeta;
  salt: Hex;
  hookSalt: Hex;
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
        abi: quotedLaunchAbi,
        functionName: "launch",
        args: [
          quotedLaunchParams(input.params, input.devBuy, input.quote),
          input.meta,
          input.salt,
          input.hookSalt,
        ],
      }),
    },
  ];
}

/// A log as either kind of receipt carries it. A wallet's call receipt types
/// `topics` as a plain array rather than viem's receipt tuple, and this is the
/// shape both fit.
export type ReceiptLog = {address: Address; data: Hex; topics: readonly Hex[]};

/// What a finished batch means for the creator.
///
///   launched      200: every call landed. `hash` is the last receipt's, or
///                 null for a wallet that reports success with no receipts, and
///                 `logs` is every receipt's, for TokenCreated.
///   failed        4xx and 5xx: nothing was applied, so no approval either.
///   approvedOnly  6xx, a PARTIAL revert. `forceAtomic` should make it
///                 unreachable; for [approve, launch] it can only mean the
///                 approval landed and the launch did not.
///   unknown       no status at all (the wait timed out), still pending, a code
///                 outside EIP-5792, or a 200 whose own receipts say reverted.
///                 Nothing is claimed either way.
export type BatchOutcome =
  | {kind: "launched"; hash: Hex | null; logs: readonly ReceiptLog[]}
  | {kind: "failed"}
  | {kind: "approvedOnly"}
  | {kind: "unknown"};

/// Read the status `waitForCallsStatus` resolved with.
///
/// A FAILED BATCH ARRIVES AS A VALUE, NOT A THROW: viem's wait resolves on
/// `statusCode === 200 || statusCode >= 300` and `throwOnFailure` is off, so
/// the failures are here and only the timeout is not (the page passes null
/// for it). viem's own `status` string is not used: it calls 300 to 699
/// `failure` alike, and 6xx is the one failure where something DID land.
export function batchOutcome(
  status:
    | {
        statusCode?: number;
        receipts?: readonly {transactionHash: Hex; status?: string; logs?: readonly ReceiptLog[]}[];
      }
    | null
    | undefined
): BatchOutcome {
  const code = status?.statusCode;
  if (typeof code !== "number") return {kind: "unknown"};
  if (code >= 200 && code < 300) {
    const receipts = status?.receipts ?? [];
    // A wallet contradicting itself is not a launch to send a creator to.
    if (receipts.some((r) => r.status === "reverted")) return {kind: "unknown"};
    return {
      kind: "launched",
      hash: receipts.length > 0 ? receipts[receipts.length - 1].transactionHash : null,
      logs: receipts.flatMap((r) => r.logs ?? []),
    };
  }
  if (code >= 400 && code < 600) return {kind: "failed"};
  if (code >= 600 && code < 700) return {kind: "approvedOnly"};
  return {kind: "unknown"};
}

/// Whether an error is the creator saying no in their wallet: EIP-1193's 4001,
/// however deep viem wrapped it.
///
/// It is the ONE error that stops a batch from falling back to two
/// transactions. EIP-5792's own refusals are not it and do fall back: a wallet
/// that will not take the batch's shape, and `AtomicReadyWalletRejectedUpgrade`
/// (5750), a creator declining the account upgrade, which is a no to the
/// upgrade and not to the launch.
export function isRejection(err: unknown): boolean {
  const is4001 = (e: unknown) =>
    e instanceof UserRejectedRequestError ||
    (typeof e === "object" && e !== null && (e as {code?: unknown}).code === 4001);
  if (err instanceof BaseError) return err.walk(is4001) !== null;
  return is4001(err);
}
