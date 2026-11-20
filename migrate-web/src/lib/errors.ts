/**
 * Every revert the holder's four calls can meet, as a plain sentence (PRD v1.9 §9.3). Sources:
 * - ArgusMigration: every custom error in its build's ABI (contracts-migrate/out/ArgusMigration.sol/ArgusMigration.json). A unit
 *   test holds this table to that ABI, so a new error without a sentence fails the build's tests.
 * - Portal 9 at da459cd1, the code a late claim's buy runs through: the launch's tax hook (src/interfaces/IArgusV6TaxHook.sol),
 *   its swap libraries (src/libraries/ArgusV6SwapCases.sol, ArgusV6SwapHandshake.sol, ArgusV6FeeMath.sol) and the launched token
 *   (src/ArgusV6Token.sol).
 * - Uniswap v4-core at the commit Portal 9 pins (59d3ecf5): the PoolManager errors, including WrappedError, which wraps a hook's
 *   or a token's own revert (round 8 T16: Arc USDC's Error("Blocked address") arrives that way, 0x90bfb865).
 * - OpenZeppelin v5's ERC-20 errors (draft-IERC6093), for KAIRO, USDC and the new token.
 * - String reverts: Uniswap V3's pool and router codes on the sell, and Arc USDC's own messages.
 */
import { BaseError, decodeErrorResult, parseAbi, type Abi, type Hex } from "viem";
import { MIGRATION_ABI } from "./abi";

/** ArgusMigration's errors, by name. */
export const MIGRATION_ERROR_SENTENCES: Record<string, string> = {
  AlreadyClaimed: "This wallet has already claimed.",
  AlreadyRefunded: "This wallet has already been refunded.",
  CancelGraceNotOver: "Anyone can cancel only once the grace period after the deposit window is over. It isn't yet.",
  ClaimWindowClosed: "The claim window has closed. What is left in the contract burns.",
  ClaimWindowStillOpen: "The claim window is still open, so nothing can be burned yet.",
  DeadlineExpired: "The transaction's deadline passed before it was mined. Get a fresh quote and send again.",
  DepositWindowClosed: "The deposit window has closed.",
  DepositWindowStillOpen: "The deposit window is still open, so this step can't run yet.",
  CheckpointBeforeSnapshot: "That balance check's block is before the snapshot block (owner step).",
  CheckpointNotPast: "That balance check's block hasn't been mined yet (owner step).",
  EligibilityProofCount: "The late claim needs one balance-check proof for each published balance check. Reload the page.",
  ExceedsEligibleBalance: "That is more than you can late-claim. You can late-claim up to the KAIRO you held through the migration sale, less what you already deposited.",
  ExceedsSnapshotBalance: "That would take you over your snapshot balance. You can deposit up to your snapshot balance, in total.",
  ExcessiveSurplus: "The new tokens deposited are more than 20% above what depositors are owed (owner step).",
  InsufficientCoverage: "The new tokens deposited don't cover what depositors are owed (owner step).",
  InvalidEligibilityProof: "Your balance-check proof doesn't match the migration's published balance check. The file may be wrong: nothing was sent.",
  InvalidNewToken: "That new token isn't allowed (owner step).",
  InvalidPortal: "The Portal address is invalid (deployment).",
  InvalidProof: "Your snapshot proof doesn't match the migration's root. The snapshot file may be wrong: nothing was sent.",
  InvalidRecipient: "The recipient is invalid (owner step).",
  InvalidSourcePool: "The source pool's tokens aren't the old token and USDC (deployment).",
  LaunchPoolMismatch: "The new token's pool isn't the one its Portal 9 launch recorded (owner step).",
  NewOutTooLow: "Prices moved: the new tokens you'd receive are below your minimum. Nothing was taken. Get a fresh quote.",
  NoEligibilityRoot: "Late claims open after the team publishes the pre-sale balance check.",
  NoSwapInFlight: "A swap callback arrived with no swap in progress. Nothing was taken.",
  NotAPortal9Launch: "That token isn't a Portal 9 launch (owner step).",
  NotPoolManager: "Only the v4 PoolManager may call this.",
  NotSourcePool: "Only the source pool may call this.",
  NothingToClaim: "This wallet has nothing to claim.",
  NothingToRefund: "This wallet has nothing to refund.",
  OwnableInvalidOwner: "That owner address is invalid (owner step).",
  OwnableUnauthorizedAccount: "Only the migration's owner, the Portal 9 admin Safe, can do this.",
  PartialBuy: "The new token's pool couldn't take the whole buy. Nothing was taken. Try a smaller amount.",
  PartialSell: "The old token's pool couldn't take the whole sale. Nothing was taken. Try a smaller amount.",
  PenaltyTooHigh: "The late penalty is above the allowed maximum (deployment).",
  ProtectedToken: "That token can't be rescued: it belongs to depositors (owner step).",
  ReentrancyGuardReentrantCall: "A call tried to re-enter the contract and was refused.",
  RenounceDisabled: "Ownership can't be renounced.",
  SafeCastOverflowedUintToInt: "An amount was too large to handle. Try a smaller amount.",
  SafeERC20FailedOperation: "A token transfer failed. Check your balance and approval.",
  TooManyEligibilityRoots: "The migration already has the most balance checks it allows (owner step).",
  TokensLeftBehind: "The late claim would have left tokens in the contract, so it was stopped. Nothing was taken.",
  UsdcOutTooLow: "Prices moved: the USDC from selling your old tokens is below your minimum. Nothing was taken. Get a fresh quote.",
  WrongLaunchQuote: "That launch isn't quoted in USDC (owner step).",
  WrongPhase: "The migration isn't in the phase this action needs. Reload the page.",
  ZeroAddress: "An address was zero.",
  ZeroAmount: "The amount is zero.",
  ZeroDuration: "A duration was zero (deployment).",
  ZeroPayout: "This amount pays nothing after the penalty. Try a larger amount.",
  ZeroRate: "The rate is zero (owner step).",
  ZeroRoot: "The snapshot root is zero (owner step).",
};

/** Portal 9 (hook, swap libraries, token), v4-core and OpenZeppelin ERC-20, as signatures, with their sentences. */
const EXTERNAL: ReadonlyArray<[string, string]> = [
  // Portal 9 tax hook and swap libraries (da459cd1)
  ["error PartialFill()", "The new token's pool couldn't fill the whole buy. Nothing was taken. Try a smaller amount."],
  ["error InvalidAmount()", "The new token's pool refused the amount."],
  ["error ExactOutputInSnipeWindow()", "The launch's opening window is still live. Wait a few seconds and try again."],
  ["error NotPortal()", "Only the Portal may do this."],
  ["error HookAddressNotValid(address self)", "The new token's hook isn't valid."],
  ["error TaxOutOfBounds(uint16 buyTaxBps, uint16 sellTaxBps)", "The launch's taxes are out of bounds."],
  ["error AlreadyBound()", "The new token's pool is already bound."],
  ["error NotBound()", "The new token's pool isn't bound yet."],
  ["error WrongPool(bytes32 got, bytes32 want)", "The swap reached the wrong pool for this token."],
  ["error PoolShapeRejected()", "The new token's pool refused this pool shape."],
  ["error QuoteNotInPair()", "The quote token isn't in this pool."],
  ["error AmountOverflow()", "An amount was too large for the pool. Try a smaller amount."],
  ["error BondMcapOutOfRange(uint256 bondMcapUsd)", "The launch's bond market cap is out of range."],
  ["error OutsideLiquidity(address sender, address msgSender)", "The new token's pool refused outside liquidity."],
  ["error DonationRefused()", "The new token's pool refused a donation."],
  ["error PendingSwapExists()", "Another swap is in progress in the new token's pool. Try again."],
  ["error PendingSwapMissing()", "The new token's pool lost track of the swap. Try again."],
  ["error HookDeltaOverflow()", "The new token's pool overflowed on the tax. Try a smaller amount."],
  ["error NotHook()", "Only the token's hook may do this."],
  ["error NotEscrow()", "Only the launch's escrow may do this."],
  ["error ExclusionsFrozen()", "The token's exclusions are frozen."],
  ["error AlreadyExcluded()", "That address is already excluded."],
  ["error PlumbingNotExcluded(address account)", "A launch address isn't excluded."],
  ["error NoCode(address account)", "An address has no code."],
  ["error BadFactoryReturn()", "A factory gave a bad answer."],
  ["error FactoryNotListed(address factory)", "That factory isn't listed."],
  ["error NotThisTokensPool()", "That isn't this token's pool."],
  ["error PoolNotConfirmed()", "The token's pool isn't confirmed."],
  // Uniswap v4-core PoolManager (59d3ecf5): what a swap can raise
  ["error WrappedError(address target, bytes4 selector, bytes reason, bytes details)", "A contract inside the new token's pool refused the swap."],
  ["error CurrencyNotSettled()", "The v4 swap didn't settle. Nothing was taken."],
  ["error PoolNotInitialized()", "The new token's pool doesn't exist."],
  // M1.10, R9-27: the late claim unlocks the PoolManager itself, so this means the call came from inside another v4 unlock, as a
  // holder contract that always calls from one would. Retrying from the same place reverts the same way every time.
  ["error AlreadyUnlocked()", "The v4 PoolManager was already unlocked: this call came from inside another Uniswap v4 operation (a contract or router that is itself in an unlock). Trying again from there won't help: send it straight from a wallet, not from inside a v4 call."],
  ["error ManagerLocked()", "The v4 PoolManager is locked. Try again."],
  ["error SwapAmountCannotBeZero()", "The swap amount is zero."],
  ["error NonzeroNativeValue()", "The swap was sent with value it shouldn't have."],
  ["error MustClearExactPositiveDelta()", "The v4 swap didn't settle exactly. Nothing was taken."],
  ["error PriceLimitAlreadyExceeded(uint160 sqrtPriceCurrentX96, uint160 sqrtPriceLimitX96)", "The new token's price is past the swap's limit. Get a fresh quote."],
  ["error PriceLimitOutOfBounds(uint160 sqrtPriceLimitX96)", "The swap's price limit is out of bounds."],
  ["error InvalidCaller()", "The v4 PoolManager refused the caller."],
  ["error HookCallFailed()", "The new token's hook failed."],
  ["error InvalidHookResponse()", "The new token's hook gave an invalid answer."],
  ["error HookDeltaExceedsSwapAmount()", "The new token's hook took more than the swap."],
  ["error InvalidFeeForExactOut()", "The pool's fee doesn't allow this swap."],
  ["error NoSwapOccurred()", "No swap happened."],
  ["error NotEnoughLiquidity()", "The new token's pool hasn't enough liquidity. Try a smaller amount."],
  ["error InvalidPrice()", "The pool's price is invalid."],
  ["error InvalidPriceOrLiquidity()", "The pool's price or liquidity is invalid."],
  ["error PriceOverflow()", "The pool's price overflowed. Try a smaller amount."],
  ["error SafeCastOverflow()", "An amount was too large for the pool. Try a smaller amount."],
  ["error ERC20TransferFailed()", "A token transfer inside the pool failed."],
  ["error NativeTransferFailed()", "A native transfer inside the pool failed."],
  ["error DelegateCallNotAllowed()", "The pool refused a delegate call."],
  // OpenZeppelin v5 ERC-20 (draft-IERC6093)
  ["error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)", "Your wallet doesn't hold enough of this token."],
  ["error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)", "The approval is less than the amount. Approve the exact amount first."],
  ["error ERC20InvalidSender(address sender)", "The token refused the sender."],
  ["error ERC20InvalidReceiver(address receiver)", "The token refused the receiver."],
  ["error ERC20InvalidApprover(address approver)", "The token refused the approval."],
  ["error ERC20InvalidSpender(address spender)", "The token refused the spender."],
];

export const EXTERNAL_ERROR_ABI = parseAbi(EXTERNAL.map(([sig]) => sig)) as Abi;
const EXTERNAL_SENTENCES: Record<string, string> = Object.fromEntries(EXTERNAL.map(([sig, s]) => [sig.slice("error ".length, sig.indexOf("(")), s]));

/** Every error the page decodes, the migration's first so its names win where one is shared (ZeroAddress, NotPoolManager). */
export const ALL_ERRORS_ABI = [...MIGRATION_ABI.filter((x) => x.type === "error"), ...(EXTERNAL_ERROR_ABI as Abi).filter((x) => x.type === "error" && !(x.name in MIGRATION_ERROR_SENTENCES))] as Abi;

/** Error(string) reverts: Uniswap V3's codes on the sale, Arc USDC's messages. */
const STRING_SENTENCES: ReadonlyArray<[RegExp, string]> = [
  [/^Blocked address$/i, "USDC refused a blocked address."],
  [/^SPL$/, "The old token's pool reached its price limit. Nothing was taken. Try a smaller amount."],
  [/^LOK$/, "The old token's pool is busy. Try again."],
  [/^AS$/, "The sale amount is zero."],
  [/^IIA$/, "The old token's pool wasn't paid in full. Nothing was taken."],
  [/^(STF|TF)$/, "A token transfer failed. Check your balance and approval."],
  [/transfer amount exceeds balance/i, "Your wallet doesn't hold enough of this token."],
  [/transfer amount exceeds allowance|insufficient allowance/i, "The approval is less than the amount. Approve the exact amount first."],
];

export function sentenceForString(message: string): string {
  for (const [re, s] of STRING_SENTENCES) if (re.test(message)) return s;
  return `The transaction was refused: "${message.replace(/[^\x20-\x7e]/g, "").slice(0, 120)}".`;
}

export function sentenceFor(errorName: string, args?: readonly unknown[]): string {
  if (errorName === "Error" && typeof args?.[0] === "string") return sentenceForString(args[0]);
  if (errorName === "Panic") return "The contract hit an internal check. Nothing was taken.";
  return MIGRATION_ERROR_SENTENCES[errorName] ?? EXTERNAL_SENTENCES[errorName] ?? `The transaction was refused (${errorName}).`;
}

/** Revert data, decoded to a sentence. WrappedError is unwrapped to the reason inside it, as the site spec's decoder does. */
export function decodeRevertData(data: Hex, depth = 0): string {
  if (data === "0x" || data.length < 10) return "The transaction was refused with no reason given.";
  try {
    const d = decodeErrorResult({ abi: ALL_ERRORS_ABI, data });
    if (d.errorName === "WrappedError" && depth < 3) {
      const reason = (d.args as readonly unknown[])[2] as Hex;
      if (reason && reason.length >= 10) return decodeRevertData(reason, depth + 1);
    }
    return sentenceFor(d.errorName, d.args as readonly unknown[]);
  } catch {
    return `The transaction was refused (unknown reason ${data.slice(0, 10)}).`;
  }
}

/** Finds revert data anywhere in a viem error's cause chain. */
function revertData(error: unknown): Hex | undefined {
  let e: unknown = error;
  for (let i = 0; i < 10 && e; i++) {
    const data = (e as { data?: unknown }).data;
    if (typeof data === "string" && /^0x[0-9a-fA-F]*$/.test(data)) return data as Hex;
    if (data && typeof data === "object" && typeof (data as { data?: unknown }).data === "string") return (data as { data: Hex }).data;
    const raw = (e as { raw?: unknown }).raw;
    if (typeof raw === "string" && /^0x[0-9a-fA-F]*$/.test(raw)) return raw as Hex;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

/** A plain sentence for any failure from a simulate or a send. Never shows a URL: viem's messages carry the RPC's. */
export function explainError(error: unknown): string {
  if (error instanceof BaseError) {
    const userRejected = error.walk((e) => (e as { code?: number }).code === 4001);
    if (userRejected) return "You rejected the request in your wallet. Nothing was sent.";
    const named = error.walk((e) => (e as { name?: string }).name === "ContractFunctionRevertedError") as { data?: { errorName: string; args?: readonly unknown[] }; reason?: string } | null;
    if (named?.data?.errorName) {
      if (named.data.errorName === "WrappedError") {
        const inner = revertData(error);
        if (inner) return decodeRevertData(inner);
      }
      return sentenceFor(named.data.errorName, named.data.args);
    }
    if (named?.reason) return sentenceForString(named.reason);
  }
  const data = revertData(error);
  if (data) return decodeRevertData(data);
  const msg = error instanceof BaseError ? error.shortMessage : error instanceof Error ? error.message : String(error);
  return `Something went wrong: ${msg.replace(/https?:\/\/\S+/g, "<rpc>").replace(/wss?:\/\/\S+/g, "<rpc>").slice(0, 200)}`;
}
