/**
 * AA3: what check-launch refuses, with no I/O, so every rule can be unit tested. check-launch.ts reads the chain and calls this.
 * The launch is the largest transaction in the flow and can't be repeated, so a term is only ever compared to what the plan states
 * or what the chain says at the read block.
 *
 * At the pinned Portal 9 (da459cd1):
 *  - launch, launchWithPermit and who's the creator: src/ArgusV6Portal.sol:185-218. Z1: a contract launcher's payout wallet is the creator of record.
 *  - terms hash: _terms, src/ArgusV6Portal.sol:264, previewTerms:309. It binds the fee, the treasury share, the taxes, the alloc and the quote's price source.
 *  - seed + fee + opening buy are pulled from msg.sender: src/ArgusV6Portal.sol:198 (fee), :506 (_buys), and _pull from the payer inside the swap's unlockCallback, :532.
 *  - dev lock: src/ArgusV6Portal.sol:518-521. The recipient gets only the liquid part, so the Safe's holdings wouldn't match the dev buy.
 *  - the Launched and OpeningBuy events: src/libraries/ArgusV6LaunchMath.sol:413, src/ArgusV6Portal.sol:522.
 */
import { checkWaivedSpend, feeOf, feePercent, feeTermsOf } from "./fee.js";
import { parseAllowedModules, repeatedJsonKey } from "./safe-modules.js";
import { decodeFunctionData, encodeFunctionData, getAddress, isAddress, parseAbi, toEventSelector, type Address, type Hex } from "viem";
import { LAUNCH_SELECTOR, LAUNCH_WITH_PERMIT_SELECTOR, SAFE_EXECUTION_FAILURE_TOPIC, SAFE_EXECUTION_SUCCESS_TOPIC, type LaunchLog } from "./own-launch.js";
import { portalPinProblem } from "./migration-checks.js";
import { refundProblem, safeTxGasProblem, type SafeTx } from "./safe-tx.js";
import { checkSymbol } from "./token-text.js";

export type LaunchCode =
  | "NOT_PORTAL"
  | "PORTAL_NOT_PINNED"
  | "LAUNCH_WITH_PERMIT"
  | "NOT_LAUNCH"
  | "NON_CANONICAL_CALLDATA"
  | "DELEGATECALL"
  | "NONZERO_VALUE"
  | "REFUND_FIELDS"
  | "SAFE_TX_GAS"
  | "STALE_NONCE"
  | "QUOTE_NOT_USDC"
  | "NO_DEV_BUY"
  | "USDC_LEFT_OVER"
  | "OVERSPEND"
  | "USDC_NOT_FROM_SALE"
  | "ALLOWANCE_SHORT"
  | "ALLOWANCE_NOT_SPEND"
  | "RECIPIENT_NOT_SAFE"
  | "MIN_OUT_TOO_LOW"
  | "MIN_OUT_ABOVE_CURVE"
  | "CURVE_CANNOT_FILL"
  | "TAXES_NOT_RUNBOOK"
  | "DIVIDENDS_LANE_NOT_ZERO"
  | "ALLOC_NOT_PLAN"
  | "PAYOUT_NOT_TEAM"
  | "NAME_NOT_PLAN"
  | "SYMBOL_NOT_PLAN"
  | "SYMBOL_IS_QUOTE"
  | "SYMBOL_FLAGGED"
  | "OLD_SYMBOL_ACK_MISMATCH"
  | "TERMS_HASH"
  | "SEED_BOUND"
  | "FEE_BOUND"
  | "DEADLINE_PAST"
  | "DEADLINE_TOO_FAR"
  | "SNIPE_LIST"
  | "DEV_LOCK"
  | "NOT_A_SAFE"
  | "WRONG_PHASE"
  | "MIGRATION"
  | "PRICE_NOT_ONE"
  | "PLAN_FILE"
  | "FEE_NOT_PAID"
  | "FEE_NOT_USDC"
  | "FEE_NOT_TRANSFER"
  | "FEE_WRONG_RECIPIENT"
  | "FEE_WRONG_AMOUNT"
  | "FEE_ORDER"
  | "FEE_EXECUTION"
  | "FEE_TX_RECORDED"
  | "SAFE_USDC_NOT_SALE"
  | "APPROVE_NOT_USDC"
  | "APPROVE_NOT_APPROVE"
  | "APPROVE_WRONG_SPENDER"
  | "APPROVE_WRONG_AMOUNT";

export class LaunchRefused extends Error {
  constructor(
    readonly code: LaunchCode,
    message: string,
  ) {
    super(`${code}: ${message}`);
  }
}

export const PORTAL_LAUNCH = parseAbi([
  "function launch((string name,string symbol,bytes32 tokenSalt,bytes32 hookSalt,bytes32 partsSalt,uint16 buyTaxBps,uint16 sellTaxBps,uint16[4] alloc,address quote,(uint8 mode,address wallet,(address wallet,uint16 bps)[] split,bytes32 provider,uint256 subject) payout,address[] snipeList,uint256 openingBuyQuote,address openingBuyRecipient,uint256 minTokensOut,(uint16 lockBps,uint32 firstUnlockAfter,uint32 interval,uint16 count) devLock,uint256 maxSeedQuote,bytes32 expectedTermsHash,uint256 deadline,uint256 maxLaunchFee) p) returns (address)",
]);
export type LaunchParams = ReturnType<typeof decodeLaunchParams>;

function decodeLaunchParams(data: Hex) {
  return decodeFunctionData({ abi: PORTAL_LAUNCH, data }).args[0];
}

// ---- the plan file

/** Runbook step 8's hard limits. Nothing in a plan file can widen them. */
export const MAX_MARGIN_BPS = 100;
/** R9-18: an hour, as the sale's own window. A signed launch stays executable until its deadline. */
export const MAX_DEADLINE_WINDOW_SECONDS = 3_600n;
const ARC_USDC = getAddress("0x3600000000000000000000000000000000000000");
const ZERO_ADDRESS = getAddress("0x0000000000000000000000000000000000000000");
const DEAD_ADDRESS = getAddress("0x000000000000000000000000000000000000dEaD");

export interface LaunchPlan {
  name: string;
  symbol: string;
  payoutWallet: Address;
  /** HH1 (PRD v2.1): the fee in basis points, 0 to 500 (src/fee.ts). 0 waives it: no step 7, no fee wallet, no fee transfer. */
  feeBps: bigint;
  /** BB2: where the fee goes (O3). Null exactly when the fee is waived. */
  feeWallet: Address | null;
  /** The hash of step 7's execution. Null until step 7 has run (check-launch's launch check refuses that, and its step-7 check needs it), and always when the fee is waived. */
  feeTx: Hex | null;
  migration: Address;
  migrationDeployTx: Hex;
  safe: Address;
  portal: Address;
  saleTx: Hex;
  slippageMarginBps: number;
  /** creator, burn, dividends, liquidity (src/types/ArgusV6Types.sol:21). */
  alloc: readonly [number, number, number, number];
  maxSeedQuoteRaw: bigint;
  maxLaunchFeeRaw: bigint;
  deadlineWindowSeconds: bigint;
  snipeList: readonly Address[];
  /** PRD v1.9 DD3: the owner Safe's enabled modules, exactly. Required; [] states none. */
  allowedModules: readonly Address[];
}

const PLAN_KEYS = ["name", "symbol", "payoutWallet", "feeBps", "feeWallet", "feeTx", "migration", "migrationDeployTx", "safe", "portal", "saleTx", "slippageMarginBps", "alloc", "maxSeedQuoteRaw", "maxLaunchFeeRaw", "deadlineWindowSeconds", "snipeList", "allowedModules"];

/**
 * R9-05: step 7 (--fee-expected, --step7) needs the fee wallet (O3) and not the new token's name, symbol or payout wallet, which may
 * not be settled before the sale. Step 8 (build-launch, check-launch --approve and --tx) needs all of them: `parsePlan`.
 */
export interface FeePlan extends Omit<LaunchPlan, "name" | "symbol" | "payoutWallet"> {
  name: string | null;
  symbol: string | null;
  payoutWallet: Address | null;
}

/** Step 8's plan: every field, and the fee wallet's and Z1's checks against the payout wallet. */
export function parsePlan(text: string): LaunchPlan {
  return readPlan(text, true) as LaunchPlan;
}

/** Step 7's plan: name, symbol and payoutWallet may be absent (or null). Whatever is stated is still checked. */
export function parseFeePlan(text: string): FeePlan {
  return readPlan(text, false);
}

function readPlan(text: string, launch: boolean): FeePlan {
  const no = (why: string): never => {
    throw new LaunchRefused("PLAN_FILE", why);
  };
  // Tools audit round 1, L-2: JSON.parse keeps a repeated key's last value, while a person reads the first.
  // Round 2, L-2: decoded keys, in every object, so a \u-escaped spelling of a key is caught too.
  const repeated = repeatedJsonKey(text);
  if (repeated !== null) no(`the plan states ${JSON.stringify(repeated)} more than once`);
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(text);
  } catch {
    return no("the plan isn't JSON");
  }
  if (typeof o !== "object" || o === null || Array.isArray(o)) return no("the plan isn't a JSON object");
  const stray = Object.keys(o).filter((k) => !PLAN_KEYS.includes(k));
  if (stray.length > 0) no(`the plan has fields this tool doesn't know: ${stray.join(", ")}`);
  const absent = (k: string) => o[k] === undefined || o[k] === null;
  const later = (k: string) => (launch ? no(`${k} is required at step 8 (R9-05: only step 7 may run without it)`) : null);
  const addr = (k: string): Address => (typeof o[k] === "string" && isAddress(o[k] as string, { strict: true }) ? getAddress(o[k] as string) : no(`${k} must be an address, with a valid checksum if it's mixed case`));
  const hash = (k: string): Hex => (typeof o[k] === "string" && /^0x[0-9a-fA-F]{64}$/.test(o[k] as string) ? ((o[k] as string).toLowerCase() as Hex) : no(`${k} must be a transaction hash`));
  const raw = (k: string): bigint => (typeof o[k] === "string" && /^\d+$/.test(o[k] as string) ? BigInt(o[k] as string) : no(`${k} must be whole base units, as a string of digits`));
  const text_ = (k: string): string => (typeof o[k] === "string" && (o[k] as string).length > 0 ? (o[k] as string) : no(`${k} must be a non-empty string`));
  const margin = o.slippageMarginBps;
  if (typeof margin !== "number" || !Number.isInteger(margin) || margin < 0 || margin > MAX_MARGIN_BPS) no(`slippageMarginBps must be a whole number from 0 to ${MAX_MARGIN_BPS}. The launch's pool doesn't exist until the launch, so nobody can move it first: a wide margin protects nothing and lets a wrong minTokensOut through`);
  const alloc = o.alloc;
  if (!Array.isArray(alloc) || alloc.length !== 4 || alloc.some((n) => !Number.isInteger(n) || n < 0 || n > 10_000)) no("alloc must be the four lanes: creator, burn, dividends, liquidity");
  const window = raw("deadlineWindowSeconds");
  if (window === 0n || window > MAX_DEADLINE_WINDOW_SECONDS) no(`deadlineWindowSeconds must be from 1 to ${MAX_DEADLINE_WINDOW_SECONDS} (R9-18: a signed launch stays executable until its deadline)`);
  const snipes = o.snipeList ?? [];
  if (!Array.isArray(snipes) || snipes.some((a) => typeof a !== "string" || !isAddress(a, { strict: true }))) no("snipeList must be a list of addresses, each with a valid checksum if it's mixed case");
  const safe = addr("safe");
  const payoutWallet = absent("payoutWallet") ? later("payoutWallet") : addr("payoutWallet");
  if (payoutWallet === safe) no("payoutWallet is the Safe. Z1 says the KAIRO team's wallet is the creator of record");
  const migration = addr("migration");
  const portal = addr("portal");
  // HH1 (src/fee.ts): feeBps is required; a paid fee needs feeWallet, a waived one must state neither feeWallet nor feeTx.
  // Y2 says a separate fee wallet. Any of these is a mistake that would pass every later check: the money would still leave the Safe to "the plan's" wallet.
  // R9-05: step 7 can run before the payout wallet is known, so step 8 repeats this check with it.
  const { feeBps, feeWallet, feeTx } = feeTermsOf(o, [["the Safe", safe], ["the KAIRO team's payout wallet", payoutWallet], ["the migration", migration], ["the Portal", portal], ["USDC", ARC_USDC], ["the zero address", ZERO_ADDRESS], ["the burn address", DEAD_ADDRESS]]);
  return {
    allowedModules: parseAllowedModules(o),
    name: absent("name") ? later("name") : text_("name"),
    symbol: absent("symbol") ? later("symbol") : text_("symbol"),
    payoutWallet,
    feeBps,
    feeWallet,
    feeTx,
    migration,
    migrationDeployTx: hash("migrationDeployTx"),
    safe,
    portal,
    saleTx: hash("saleTx"),
    slippageMarginBps: margin as number,
    alloc: alloc as unknown as readonly [number, number, number, number],
    maxSeedQuoteRaw: raw("maxSeedQuoteRaw"),
    maxLaunchFeeRaw: raw("maxLaunchFeeRaw"),
    deadlineWindowSeconds: window,
    snipeList: (snipes as string[]).map((a) => getAddress(a)),
  };
}

/**
 * R9-14: the plan's symbol, refused on any flag from token-text's checkSymbol. `oldSymbol`, `oldName` and the quote's symbol are read on
 * chain. R9-05's fallback (the owner's ruling: launch under KAIRO's current name and ticker) reads as the old token by design, so
 * `ackOldSymbol` (--ack-old-symbol) waives LOOKS_LIKE_OLD and nothing else, and only when the plan's name and symbol are exactly the
 * old token's name() and symbol(). The statement on any other plan is refused. An open question for M (M1.10).
 */
export function checkLaunchSymbol(symbol: string, o: { oldSymbol: string; oldName?: string; quoteSymbols: readonly string[]; name?: string; ackOldSymbol?: boolean }): { oldSymbolStated: boolean } {
  if (o.ackOldSymbol) {
    const sameBytes = (a: string, b: string | undefined) => b !== undefined && Buffer.from(a, "utf8").equals(Buffer.from(b, "utf8"));
    if (o.name === undefined || !sameBytes(symbol, o.oldSymbol) || !sameBytes(o.name, o.oldName)) throw new LaunchRefused("OLD_SYMBOL_ACK_MISMATCH", `--ack-old-symbol states R9-05's fallback, a launch under the old token's own name and symbol, and the plan's ${JSON.stringify(o.name)} / ${JSON.stringify(symbol)} aren't byte for byte the old token's ${JSON.stringify(o.oldName)} / ${JSON.stringify(o.oldSymbol)}. Drop the flag, or use exactly those`);
  }
  const all = checkSymbol(symbol, o);
  const flags = o.ackOldSymbol ? all.flags.filter((f) => f !== "LOOKS_LIKE_OLD") : all.flags;
  const reasons = all.reasons.filter((_, i) => flags.includes(all.flags[i]));
  if (flags.length > 0) throw new LaunchRefused("SYMBOL_FLAGGED", `the plan's symbol ${JSON.stringify(symbol)} is flagged ${flags.join(", ")}: ${reasons.join("; ")}. Portal 9's own guard is an exact byte match, so holders would see a symbol that isn't what it reads as. Choose another (R9-14)${all.flags.includes("LOOKS_LIKE_OLD") && !o.ackOldSymbol ? ". If this is R9-05's fallback, the old token's exact name and symbol, state it with --ack-old-symbol" : ""}`);
  return { oldSymbolStated: o.ackOldSymbol === true };
}

// ---- the call itself

/** What can be judged from the transaction alone: where it goes, how, and that it decodes one way. Returns the launch's parameters. */
export function decodeLaunchCall(tx: SafeTx, i: { planPortal: Address; migrationPortal: Address; pin: Address; usdc: Address; safeNonce: bigint }): LaunchParams {
  const pinned = portalPinProblem(tx.to, i.pin);
  if (pinned) throw new LaunchRefused("PORTAL_NOT_PINNED", `the transaction's target ${tx.to} isn't Arc's Portal 9: ${pinned}`);
  if (tx.to !== getAddress(i.planPortal) || tx.to !== getAddress(i.migrationPortal)) throw new LaunchRefused("NOT_PORTAL", `the transaction goes to ${tx.to}. The plan's Portal is ${i.planPortal}, and the migration's is ${i.migrationPortal}`);
  if (tx.operation !== 0) throw new LaunchRefused("DELEGATECALL", `the operation is ${tx.operation}. It must be 0, CALL. A DELEGATECALL runs the target's code as the Safe, with all of the Safe's money`);
  if (tx.value !== 0n) throw new LaunchRefused("NONZERO_VALUE", `the value is ${tx.value}. It must be 0: on Arc the native value is USDC, and launch doesn't take any`);
  const refunds = refundProblem(tx);
  if (refunds) throw new LaunchRefused("REFUND_FIELDS", refunds);
  // R9-09: the launch carries safeTxGas, about 1.2x what build-launch measured on a fork, so a failure inside uses the nonce instead of
  // leaving the signed launch replayable until its deadline. 0 is refused here; the simulation re-measures and holds the rest to 1.1x.
  const gas = safeTxGasProblem(tx.safeTxGas, 0n);
  if (gas) throw new LaunchRefused("SAFE_TX_GAS", `${gas}. build-launch sets it from its fork measurement`);
  if (tx.nonce !== null && tx.nonce !== i.safeNonce) throw new LaunchRefused("STALE_NONCE", `the transaction's Safe nonce is ${tx.nonce}, and the Safe is at ${i.safeNonce}. Anything queued before it would change what's checked here. Run this when it's next`);
  const selector = tx.data.slice(0, 10).toLowerCase();
  if (selector === LAUNCH_WITH_PERMIT_SELECTOR) throw new LaunchRefused("LAUNCH_WITH_PERMIT", `this is launchWithPermit. Z2 requires launch, with the Safe as msg.sender. A permit makes the Safe the launcher for whoever relays it`);
  if (selector !== LAUNCH_SELECTOR) throw new LaunchRefused("NOT_LAUNCH", `the selector is ${selector}, not launch ${LAUNCH_SELECTOR}`);
  let p: LaunchParams;
  try {
    p = decodeLaunchParams(tx.data);
  } catch {
    throw new LaunchRefused("NON_CANONICAL_CALLDATA", "the calldata doesn't decode as launch");
  }
  // Solidity and this decoder can read overlapping offsets or trailing bytes differently. Only one encoding means one thing.
  if (encodeFunctionData({ abi: PORTAL_LAUNCH, functionName: "launch", args: [p] }).toLowerCase() !== tx.data.toLowerCase()) throw new LaunchRefused("NON_CANONICAL_CALLDATA", "re-encoding the decoded launch doesn't give these exact bytes, so another decoder could read something else. Rebuild it with a standard encoder");
  if (getAddress(p.quote) !== getAddress(i.usdc)) throw new LaunchRefused("QUOTE_NOT_USDC", `the quote is ${p.quote}, not USDC ${i.usdc}`);
  return p;
}

export interface LaunchRead {
  safe: Address;
  /** previewTerms' price for the quote, 1e18 per whole USD. */
  priceUsd: bigint;
  /** The launcher's USDC at the read block. */
  safeUsdc: bigint;
  allowance: bigint;
  seed: bigint;
  launchFee: bigint;
  termsHash: Hex;
  isQuoteSymbol: boolean;
  blockTimestamp: bigint;
  /** Exact USDC the sale paid (from its own Swap log). */
  saleProceeds: bigint;
  curveTokensOut: bigint;
  curveUnfilled: bigint;
}

export interface LaunchStated {
  /** The exact USDC the launch leaves in the Safe, stated by hand. */
  usdcLeft?: bigint;
  /** The Safe's USDC minus what the sale left after the plan's fee, stated by hand. Signed. */
  usdcVsSale?: bigint;
}

/** A difference from the sale smaller than this is rounding in how the fee was worked out. plan-step10's own dust. */
export const SALE_DUST_RAW = 1_000_000n;

export interface LaunchMath {
  spent: bigint;
  left: bigint;
  saleAfterFee: bigint;
  saleDifference: bigint;
  minAllowed: bigint;
}

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;
const same = (a: Address, b: Address) => getAddress(a) === getAddress(b);

/** Every term against the plan and the read block, in the order of AA3's list. Returns the math it used, so the summary shows it. */
export function checkLaunchTerms(p: LaunchParams, plan: LaunchPlan, r: LaunchRead, stated: LaunchStated = {}): LaunchMath {
  const no = (code: LaunchCode, why: string) => new LaunchRefused(code, why);
  // The margin's limit rests on the curve being fixed before the launch. That holds for a $1 quote, and a reader's price could move.
  if (r.priceUsd !== 10n ** 18n) throw no("PRICE_NOT_ONE", `the Portal prices USDC at ${r.priceUsd}, not 1e18. The opening tick then follows a price reader, so the curve isn't fixed before the launch`);
  // Y3, Y4: everything goes in, minus exactly the seed and any fee.
  if (p.openingBuyQuote === 0n) throw no("NO_DEV_BUY", "the opening buy is 0, and Y3 says the whole buy is one dev buy");
  const spent = p.openingBuyQuote + r.seed + r.launchFee;
  if (spent > r.safeUsdc) throw no("OVERSPEND", `the launch needs ${spent} raw USDC (opening buy ${p.openingBuyQuote} + seed ${r.seed} + fee ${r.launchFee}), and the Safe holds ${r.safeUsdc} at the read block. It would revert`);
  const left = r.safeUsdc - spent;
  if (left !== (stated.usdcLeft ?? 0n)) throw no("USDC_LEFT_OVER", `the Safe holds ${r.safeUsdc} raw USDC and the launch spends ${spent} (opening buy ${p.openingBuyQuote} + seed ${r.seed} + fee ${r.launchFee}), which leaves ${left}. Y3 and Y4 say none is left: openingBuyQuote should be ${r.safeUsdc - r.seed - r.launchFee}. If this is a stranger's money sent to the Safe, it can stay there: state it exactly with --ack-usdc-left`);
  // What the sale left must go in. Anything the Safe holds beyond that is someone else's money, and it can stay, if stated.
  const { saleAfterFee, saleDifference } = saleDifferenceFor(spent, r.saleProceeds, stated.usdcVsSale, plan.feeBps);
  if (r.allowance < spent) throw no("ALLOWANCE_SHORT", `the Safe has approved ${r.allowance} raw USDC to the Portal, and the launch pulls ${spent}. It would revert. Approve exactly ${spent} as its own Safe transaction first (check-launch --approve), then run this again`);
  // R9-10: what the launch doesn't pull stays approved to the Portal afterwards, so the approval is the spend and nothing more.
  if (r.allowance > spent) throw no("ALLOWANCE_NOT_SPEND", `the Safe has approved ${r.allowance} raw USDC to the Portal, and the launch pulls ${spent}: ${r.allowance - spent} would stay approved after it. Approve exactly ${spent} (check-launch --approve), then run this again`);
  if (!same(p.openingBuyRecipient, r.safe)) throw no("RECIPIENT_NOT_SAFE", `openingBuyRecipient is ${p.openingBuyRecipient}, not the Safe ${r.safe}. The whole dev buy would go there, and the depositors' rate comes from what the Safe holds`);
  const count = p.devLock.count;
  if (count !== 0 || p.devLock.lockBps !== 0 || p.devLock.firstUnlockAfter !== 0 || p.devLock.interval !== 0) throw no("DEV_LOCK", `the dev lock is ${p.devLock.lockBps} bps over ${count} tranches. Runbook step 8 has none: locked tokens never reach the Safe, so they'd never reach depositors`);

  // The curve's output, less the margin, rounded up so the margin is never exceeded.
  if (r.curveUnfilled !== 0n) throw no("CURVE_CANNOT_FILL", `the new pool can't take ${r.curveUnfilled} of the opening buy`);
  const minAllowed = ceilDiv(r.curveTokensOut * (10_000n - BigInt(plan.slippageMarginBps)), 10_000n);
  if (p.minTokensOut < minAllowed) throw no("MIN_OUT_TOO_LOW", `minTokensOut is ${p.minTokensOut}. The curve pays ${r.curveTokensOut} for this buy at the read block, and with the plan's ${plan.slippageMarginBps} bps margin the least allowed is ceil(${r.curveTokensOut} * ${10_000 - plan.slippageMarginBps} / 10000) = ${minAllowed}`);
  if (p.minTokensOut > r.curveTokensOut) throw no("MIN_OUT_ABOVE_CURVE", `minTokensOut is ${p.minTokensOut}, above the curve's ${r.curveTokensOut} at the read block. The launch would revert on Slippage`);

  if (p.buyTaxBps !== 100 || p.sellTaxBps !== 100) throw no("TAXES_NOT_RUNBOOK", `the taxes are ${p.buyTaxBps} and ${p.sellTaxBps} bps. Step 8 says 100 and 100`);
  if (p.alloc[2] !== 0) throw no("DIVIDENDS_LANE_NOT_ZERO", `the dividends lane is ${p.alloc[2]}. Step 8 says 0: with a dividends lane on, dividends paid to the migration are stranded`);
  if (p.alloc.some((n, i) => n !== plan.alloc[i])) throw no("ALLOC_NOT_PLAN", `the alloc is [${p.alloc.join(", ")}], and the plan says [${plan.alloc.join(", ")}]`);
  // Z1: this wallet becomes the creator of record for good.
  if (p.payout.mode !== 0 || !same(p.payout.wallet, plan.payoutWallet) || p.payout.split.length !== 0 || /[^0x]/.test(p.payout.provider) || p.payout.subject !== 0n) throw no("PAYOUT_NOT_TEAM", `the payout is mode ${p.payout.mode}, wallet ${p.payout.wallet}, ${p.payout.split.length} split legs. Z1 says a wallet payout to the KAIRO team's ${plan.payoutWallet}, which becomes the creator of record`);
  if (p.name !== plan.name) throw no("NAME_NOT_PLAN", `the name is ${JSON.stringify(p.name)}, and the plan says ${JSON.stringify(plan.name)}. It can't be changed after the launch`);
  if (p.symbol !== plan.symbol) throw no("SYMBOL_NOT_PLAN", `the symbol is ${JSON.stringify(p.symbol)}, and the plan says ${JSON.stringify(plan.symbol)}. It can't be changed after the launch`);
  if (r.isQuoteSymbol) throw no("SYMBOL_IS_QUOTE", `${JSON.stringify(p.symbol)} is an admitted quote's symbol, so the Portal would revert (src/ArgusV6Portal.sol:375)`);
  if (p.expectedTermsHash.toLowerCase() !== r.termsHash.toLowerCase()) throw no("TERMS_HASH", `expectedTermsHash is ${p.expectedTermsHash}, and previewTerms says ${r.termsHash} at the read block for these taxes and this alloc. The terms changed, or the call was built for others`);
  if (p.maxSeedQuote < r.seed || p.maxSeedQuote > plan.maxSeedQuoteRaw) throw no("SEED_BOUND", `maxSeedQuote is ${p.maxSeedQuote}. It must be at least the seed ${r.seed}, and at most the plan's ${plan.maxSeedQuoteRaw}`);
  if (p.maxLaunchFee < r.launchFee || p.maxLaunchFee > plan.maxLaunchFeeRaw) throw no("FEE_BOUND", `maxLaunchFee is ${p.maxLaunchFee}. It must be at least the fee ${r.launchFee}, and at most the plan's ${plan.maxLaunchFeeRaw}`);
  if (p.deadline <= r.blockTimestamp) throw no("DEADLINE_PAST", `the deadline ${p.deadline} isn't after the read block's time ${r.blockTimestamp}`);
  if (p.deadline > r.blockTimestamp + plan.deadlineWindowSeconds) throw no("DEADLINE_TOO_FAR", `the deadline ${p.deadline} is ${p.deadline - r.blockTimestamp} s after the read block, past the plan's ${plan.deadlineWindowSeconds} s. A signed launch stays live until then`);
  const want = plan.snipeList.map((a) => a).sort();
  const got = p.snipeList.map((a) => getAddress(a)).sort();
  if (got.length !== want.length || got.some((a, i) => a !== want[i])) throw no("SNIPE_LIST", `the snipe list has ${got.length} entries (${got.join(", ") || "none"}), and the plan lists ${want.length}. Listed origins skip the launch window's surcharge`);
  return { spent, left, saleAfterFee, saleDifference, minAllowed };
}

/** The launch's spend against what the sale left after the plan's fee (HH1: all of it when the fee is waived): within dust, or exactly the stated difference. */
function saleDifferenceFor(spent: bigint, saleProceeds: bigint, usdcVsSale: bigint | undefined, feeBps: bigint): { saleAfterFee: bigint; saleDifference: bigint } {
  // Tools audit round 1, M-1 and L-1: a waived fee means the launch takes every raw unit the sale paid; no dust and no --ack-usdc-vs-sale below it.
  if (feeBps === 0n) checkWaivedSpend(spent, saleProceeds);
  const saleAfterFee = saleProceeds - feeOf(saleProceeds, feeBps);
  const feeText = feeBps === 0n ? "with the fee waived (feeBps 0)" : `after the ${feePercent(feeBps)} fee (${feeBps} bps)`;
  const saleDifference = spent - saleAfterFee;
  // Tools audit round 2, M-1 and L-1: the fee is locked (HH1), so the launch never takes less than the sale less exactly that fee. Below it,
  // more than the announced fee has left the Safe: no dust and no --ack-usdc-vs-sale gets past that. Above it is other money, stated as before.
  if (saleDifference < 0n) throw new LaunchRefused("USDC_NOT_FROM_SALE", `the sale paid ${saleProceeds} raw USDC, which leaves ${saleAfterFee} ${feeText}, and the launch would spend ${spent}: ${-saleDifference} short. More than the plan's fee has left the Safe since the sale. Nothing states this away: find it, and put it back before step 8`);
  const abs = saleDifference < 0n ? -saleDifference : saleDifference;
  if (usdcVsSale !== undefined ? usdcVsSale !== saleDifference : abs > SALE_DUST_RAW) throw new LaunchRefused("USDC_NOT_FROM_SALE", `the sale paid ${saleProceeds} raw USDC, which leaves ${saleAfterFee} ${feeText}, and the launch would spend ${spent}: ${saleDifference} from that. Above it, ${feeBps === 0n ? "" : "the fee hasn't gone out (step 7), or "}the Safe holds other money, and the launch would sweep it into the dev buy. Below it, some of the sale's money went elsewhere. Find out which. If this is really right, work out the exact difference and state it with --ack-usdc-vs-sale`);
  return { saleAfterFee, saleDifference };
}

// ---- R9-10: runbook step 8's approval, its own Safe transaction before the launch

const APPROVE_ERC20 = parseAbi(["function approve(address spender, uint256 amount) returns (bool)"]);
const APPROVE_SELECTOR = "0x095ea7b3";

export function approveData(portal: Address, amount: bigint): Hex {
  return encodeFunctionData({ abi: APPROVE_ERC20, functionName: "approve", args: [portal, amount] });
}

/** What the launch will spend: all the Safe's USDC but what's stated (Y3, Y4), held to what the sale left after the plan's fee. */
export function approveSpend(a: { safeUsdc: bigint; usdcLeft?: bigint; saleProceeds: bigint; usdcVsSale?: bigint; feeBps: bigint }): { spend: bigint; saleAfterFee: bigint; saleDifference: bigint } {
  const left = a.usdcLeft ?? 0n;
  if (left > a.safeUsdc) throw new LaunchRefused("USDC_LEFT_OVER", `--ack-usdc-left ${left} is more than the ${a.safeUsdc} raw USDC the Safe holds`);
  const spend = a.safeUsdc - left;
  return { spend, ...saleDifferenceFor(spend, a.saleProceeds, a.usdcVsSale, a.feeBps) };
}

/** The approval must be USDC.approve(the Portal, exactly the spend) from the Safe, a plain CALL with safeTxGas 0, and nothing else. */
export function checkApproveCall(tx: SafeTx, i: { usdc: Address; portal: Address; spend: bigint; safeNonce: bigint }): void {
  const no = (code: LaunchCode, why: string) => new LaunchRefused(code, why);
  if (tx.to !== getAddress(i.usdc)) throw no("APPROVE_NOT_USDC", `the transaction goes to ${tx.to}, not USDC ${i.usdc}`);
  if (tx.operation !== 0) throw no("DELEGATECALL", `the operation is ${tx.operation}. It must be 0, CALL`);
  if (tx.value !== 0n) throw no("NONZERO_VALUE", `the value is ${tx.value}. It must be 0: on Arc the native value is USDC`);
  const refunds = refundProblem(tx);
  if (refunds) throw no("REFUND_FIELDS", refunds);
  if (tx.safeTxGas !== 0n) throw no("SAFE_TX_GAS", `safeTxGas is ${tx.safeTxGas}. The approval keeps 0: a failed approval then reverts whole, and nothing is spent by it`);
  if (tx.nonce !== null && tx.nonce !== i.safeNonce) throw no("STALE_NONCE", `the transaction's Safe nonce is ${tx.nonce}, and the Safe is at ${i.safeNonce}. Run this when it's next`);
  if (tx.data.slice(0, 10).toLowerCase() !== APPROVE_SELECTOR) throw no("APPROVE_NOT_APPROVE", `the selector is ${tx.data.slice(0, 10)}, not approve(address,uint256) ${APPROVE_SELECTOR}`);
  let spender: Address;
  let amount: bigint;
  try {
    [spender, amount] = decodeFunctionData({ abi: APPROVE_ERC20, data: tx.data }).args;
  } catch {
    throw no("NON_CANONICAL_CALLDATA", "the calldata doesn't decode as approve(address,uint256)");
  }
  if (approveData(spender, amount).toLowerCase() !== tx.data.toLowerCase()) throw no("NON_CANONICAL_CALLDATA", "re-encoding the decoded approve doesn't give these exact bytes");
  if (getAddress(spender) !== getAddress(i.portal)) throw no("APPROVE_WRONG_SPENDER", `the approval is for ${getAddress(spender)}, not the Portal ${i.portal}`);
  if (amount !== i.spend) throw no("APPROVE_WRONG_AMOUNT", `the approval is ${amount} raw USDC, and the launch spends exactly ${i.spend}: ${amount > i.spend ? `${amount - i.spend} too much, which would stay approved to the Portal after the launch` : `${i.spend - amount} too little, so the launch would revert`}`);
}

// ---- BB2: runbook step 7, the plan's fee (HH1: only when feeBps > 0)

const FEE_ERC20 = parseAbi(["function transfer(address to, uint256 amount) returns (bool)"]);
const FEE_TRANSFER_SELECTOR = "0xa9059cbb";
const USDC_TRANSFER_TOPIC = toEventSelector("Transfer(address,address,uint256)");

export function feeTransferData(feeWallet: Address, fee: bigint): Hex {
  return encodeFunctionData({ abi: FEE_ERC20, functionName: "transfer", args: [feeWallet, fee] });
}

/** The pre-sign half: this file must be USDC.transfer(feeWallet, fee) from the Safe, a plain CALL, and nothing else. Nothing here can be stated away. */
export function checkFeeCall(tx: SafeTx, i: { usdc: Address; feeWallet: Address; fee: bigint; safeNonce: bigint }): void {
  const no = (code: LaunchCode, why: string) => new LaunchRefused(code, why);
  if (tx.to !== getAddress(i.usdc)) throw no("FEE_NOT_USDC", `the transaction goes to ${tx.to}, not USDC ${i.usdc}. The fee is paid in USDC`);
  if (tx.operation !== 0) throw no("DELEGATECALL", `the operation is ${tx.operation}. It must be 0, CALL`);
  if (tx.value !== 0n) throw no("NONZERO_VALUE", `the value is ${tx.value}. It must be 0: on Arc the native value is USDC, and the fee is the transfer itself`);
  const refunds = refundProblem(tx);
  if (refunds) throw no("REFUND_FIELDS", refunds);
  if (tx.safeTxGas !== 0n) throw no("SAFE_TX_GAS", `safeTxGas is ${tx.safeTxGas}. It must be 0: otherwise anyone can execute it with too little gas, and the transfer fails inside while the nonce is used`);
  if (tx.nonce !== null && tx.nonce !== i.safeNonce) throw no("STALE_NONCE", `the transaction's Safe nonce is ${tx.nonce}, and the Safe is at ${i.safeNonce}. Run this when it's next`);
  if (tx.data.slice(0, 10).toLowerCase() !== FEE_TRANSFER_SELECTOR) throw no("FEE_NOT_TRANSFER", `the selector is ${tx.data.slice(0, 10)}, not transfer(address,uint256) ${FEE_TRANSFER_SELECTOR}`);
  let to: Address;
  let amount: bigint;
  try {
    [to, amount] = decodeFunctionData({ abi: FEE_ERC20, data: tx.data }).args;
  } catch {
    throw no("NON_CANONICAL_CALLDATA", "the calldata doesn't decode as transfer(address,uint256)");
  }
  if (feeTransferData(to, amount).toLowerCase() !== tx.data.toLowerCase()) throw no("NON_CANONICAL_CALLDATA", "re-encoding the decoded transfer doesn't give these exact bytes");
  if (getAddress(to) !== getAddress(i.feeWallet)) throw no("FEE_WRONG_RECIPIENT", `the transfer goes to ${getAddress(to)}, and the plan's fee wallet is ${i.feeWallet}`);
  if (amount !== i.fee) throw no("FEE_WRONG_AMOUNT", `the transfer is ${amount} raw USDC, and the fee is exactly ${i.fee}, the plan's feeBps of the sale's measured proceeds rounded down: ${amount > i.fee ? `${amount - i.fee} too much` : `${i.fee - amount} too little`}`);
}

/** Before the fee goes out, the Safe holds what the sale paid, plus only money stated exactly. Less means the fee, or part of the sale, has already left. */
export function checkUsdcBeforeFee(a: { safeUsdc: bigint; proceeds: bigint; usdcLeft?: bigint }): void {
  const extra = a.safeUsdc - a.proceeds - (a.usdcLeft ?? 0n);
  if ((extra < 0n ? -extra : extra) > SALE_DUST_RAW) throw new LaunchRefused("SAFE_USDC_NOT_SALE", `the Safe holds ${a.safeUsdc} raw USDC, and the sale paid ${a.proceeds}${a.usdcLeft === undefined ? "" : `, with ${a.usdcLeft} stated`}. Below that, some of the sale's money has already left: if the fee has been paid, don't pay it twice. Above it, the Safe holds other money: state it exactly with --ack-usdc-left`);
}

export interface FeeReceipt {
  hash: Hex;
  status: "success" | "reverted";
  blockNumber: bigint;
  transactionIndex: number;
  logs: readonly LaunchLog[];
}

/**
 * The executed half, read from USDC's own logs: in this transaction exactly one USDC Transfer left the Safe, to exactly the plan's wallet, for exactly the fee,
 * inside an execution the Safe logged as a success, after the sale and at or before the read block. No flag gets past this.
 */
export function checkFeeTransfer(r: FeeReceipt, i: { safe: Address; feeWallet: Address; usdc: Address; fee: bigint; sale: { blockNumber: bigint; transactionIndex: number }; readBlock: bigint }): void {
  const no = (code: LaunchCode, why: string) => new LaunchRefused(code, `${r.hash} ${why}`);
  if (r.status !== "success") throw no("FEE_NOT_PAID", "reverted");
  if (r.blockNumber > i.readBlock) throw no("FEE_ORDER", `is at block ${r.blockNumber}, past the read block ${i.readBlock}`);
  if (r.blockNumber < i.sale.blockNumber || (r.blockNumber === i.sale.blockNumber && r.transactionIndex <= i.sale.transactionIndex)) throw no("FEE_ORDER", "doesn't come after the sale, so it can't be the plan's share of what the sale measured");
  const word = (a: Address) => `0x${a.slice(2).toLowerCase().padStart(64, "0")}`;
  const out = r.logs.filter((l) => getAddress(l.address) === getAddress(i.usdc) && l.topics[0] === USDC_TRANSFER_TOPIC && l.topics[1]?.toLowerCase() === word(i.safe));
  if (out.length === 0) throw no("FEE_NOT_PAID", `moved no USDC out of the Safe ${i.safe}. Step 7 pays the fee in USDC, from the Safe`);
  if (out.length > 1) throw no("FEE_WRONG_AMOUNT", `moved USDC out of the Safe ${out.length} times. The fee is one transfer`);
  const to = getAddress(`0x${out[0].topics[2]!.slice(26)}`);
  if (to !== getAddress(i.feeWallet)) throw no("FEE_WRONG_RECIPIENT", `paid ${to}, and the plan's fee wallet is ${i.feeWallet}`);
  const amount = BigInt(out[0].data);
  if (amount !== i.fee) throw no("FEE_WRONG_AMOUNT", `paid ${amount} raw USDC, and the fee is exactly ${i.fee}, the plan's feeBps of the sale's measured proceeds rounded down: ${amount > i.fee ? `${amount - i.fee} too much` : `${i.fee - amount} too little`}`);
  // The Safe logs how its execution ended once its call has returned, so the first such log after the transfer is the transfer's own. Someone spending an old allowance has none.
  const ended = r.logs.filter((l) => getAddress(l.address) === getAddress(i.safe) && l.logIndex > out[0].logIndex && (l.topics[0] === SAFE_EXECUTION_SUCCESS_TOPIC || l.topics[0] === SAFE_EXECUTION_FAILURE_TOPIC)).sort((a, b) => a.logIndex - b.logIndex)[0];
  if (ended?.topics[0] !== SAFE_EXECUTION_SUCCESS_TOPIC) throw no("FEE_EXECUTION", "isn't inside a Safe execution that logged success");
}

// ---- the simulation's result

export type LaunchSimCode = "SIM_REVERTED" | "SIM_SAFE_FAILED" | "SIM_LAUNCHER" | "SIM_RECIPIENT" | "SIM_OUTPUT" | "SIM_CURVE" | "SIM_USDC_LEFT" | "SIM_BONDED" | "SIM_HOLDINGS" | "SIM_NOT_ONE_LAUNCH" | "SIM_CREATOR" | "SIM_FEE";

export class LaunchSimFailed extends Error {
  constructor(
    readonly code: LaunchSimCode,
    message: string,
  ) {
    super(`${code}: ${message}`);
  }
}

export interface LaunchSimResult {
  launcher: Address;
  creator: Address;
  recipient: Address;
  tokensOut: bigint;
  usdcAfter: bigint;
  tokensHeld: bigint;
  bonded: boolean;
}

/** What the fork must show after the exact transaction ran from the Safe. `dust` is the USDC the plan left, stated or 0. */
export function checkLaunchSimulation(s: LaunchSimResult, a: { safe: Address; payoutWallet: Address; minTokensOut: bigint; curveTokensOut: bigint; dust: bigint }): void {
  if (!same(s.creator, a.payoutWallet)) throw new LaunchSimFailed("SIM_CREATOR", `the creator of record is ${s.creator}, and the plan says ${a.payoutWallet}`);
  if (!same(s.launcher, a.safe)) throw new LaunchSimFailed("SIM_LAUNCHER", `Launched.launcher is ${s.launcher}, not the Safe ${a.safe}`);
  if (!same(s.recipient, a.safe)) throw new LaunchSimFailed("SIM_RECIPIENT", `OpeningBuy's recipient is ${s.recipient}, not the Safe ${a.safe}`);
  if (s.tokensOut < a.minTokensOut) throw new LaunchSimFailed("SIM_OUTPUT", `the opening buy paid ${s.tokensOut}, below minTokensOut ${a.minTokensOut}`);
  if (s.tokensOut !== a.curveTokensOut) throw new LaunchSimFailed("SIM_CURVE", `the opening buy paid ${s.tokensOut}, and the curve's math said ${a.curveTokensOut}. minTokensOut was judged against a number that's wrong`);
  if (s.usdcAfter !== a.dust) throw new LaunchSimFailed("SIM_USDC_LEFT", `the Safe ends with ${s.usdcAfter} raw USDC, and the dust stated is ${a.dust}`);
  if (s.bonded) throw new LaunchSimFailed("SIM_BONDED", "the bonded flag latched. Y3 says the dev buy never sets it");
  if (s.tokensHeld !== s.tokensOut) throw new LaunchSimFailed("SIM_HOLDINGS", `the Safe holds ${s.tokensHeld} of the new token, and the dev buy delivered ${s.tokensOut}`);
}
