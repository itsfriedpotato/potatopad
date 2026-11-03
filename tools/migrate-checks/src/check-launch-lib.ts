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
import { decodeFunctionData, encodeFunctionData, getAddress, isAddress, parseAbi, type Address, type Hex } from "viem";
import { LAUNCH_SELECTOR, LAUNCH_WITH_PERMIT_SELECTOR } from "./own-launch.js";
import { portalPinProblem } from "./migration-checks.js";
import { refundProblem, type SafeTx } from "./safe-tx.js";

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
  | "PLAN_FILE";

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
export const MAX_DEADLINE_WINDOW_SECONDS = 7n * 86_400n;

export interface LaunchPlan {
  name: string;
  symbol: string;
  payoutWallet: Address;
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
}

const PLAN_KEYS = ["name", "symbol", "payoutWallet", "migration", "migrationDeployTx", "safe", "portal", "saleTx", "slippageMarginBps", "alloc", "maxSeedQuoteRaw", "maxLaunchFeeRaw", "deadlineWindowSeconds", "snipeList"];

export function parsePlan(text: string): LaunchPlan {
  const no = (why: string): never => {
    throw new LaunchRefused("PLAN_FILE", why);
  };
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(text);
  } catch {
    return no("the plan isn't JSON");
  }
  if (typeof o !== "object" || o === null || Array.isArray(o)) return no("the plan isn't a JSON object");
  const stray = Object.keys(o).filter((k) => !PLAN_KEYS.includes(k));
  if (stray.length > 0) no(`the plan has fields this tool doesn't know: ${stray.join(", ")}`);
  const addr = (k: string): Address => (typeof o[k] === "string" && isAddress(o[k] as string, { strict: true }) ? getAddress(o[k] as string) : no(`${k} must be an address, with a valid checksum if it's mixed case`));
  const hash = (k: string): Hex => (typeof o[k] === "string" && /^0x[0-9a-fA-F]{64}$/.test(o[k] as string) ? ((o[k] as string).toLowerCase() as Hex) : no(`${k} must be a transaction hash`));
  const raw = (k: string): bigint => (typeof o[k] === "string" && /^\d+$/.test(o[k] as string) ? BigInt(o[k] as string) : no(`${k} must be whole base units, as a string of digits`));
  const text_ = (k: string): string => (typeof o[k] === "string" && (o[k] as string).length > 0 ? (o[k] as string) : no(`${k} must be a non-empty string`));
  const margin = o.slippageMarginBps;
  if (typeof margin !== "number" || !Number.isInteger(margin) || margin < 0 || margin > MAX_MARGIN_BPS) no(`slippageMarginBps must be a whole number from 0 to ${MAX_MARGIN_BPS}. The launch's pool doesn't exist until the launch, so nobody can move it first: a wide margin protects nothing and lets a wrong minTokensOut through`);
  const alloc = o.alloc;
  if (!Array.isArray(alloc) || alloc.length !== 4 || alloc.some((n) => !Number.isInteger(n) || n < 0 || n > 10_000)) no("alloc must be the four lanes: creator, burn, dividends, liquidity");
  const window = raw("deadlineWindowSeconds");
  if (window === 0n || window > MAX_DEADLINE_WINDOW_SECONDS) no(`deadlineWindowSeconds must be from 1 to ${MAX_DEADLINE_WINDOW_SECONDS}`);
  const snipes = o.snipeList ?? [];
  if (!Array.isArray(snipes) || snipes.some((a) => typeof a !== "string" || !isAddress(a, { strict: true }))) no("snipeList must be a list of addresses");
  const safe = addr("safe");
  const payoutWallet = addr("payoutWallet");
  if (payoutWallet === safe) no("payoutWallet is the Safe. Z1 says the KAIRO team's wallet is the creator of record");
  return {
    name: text_("name"),
    symbol: text_("symbol"),
    payoutWallet,
    migration: addr("migration"),
    migrationDeployTx: hash("migrationDeployTx"),
    safe,
    portal: addr("portal"),
    saleTx: hash("saleTx"),
    slippageMarginBps: margin as number,
    alloc: alloc as unknown as readonly [number, number, number, number],
    maxSeedQuoteRaw: raw("maxSeedQuoteRaw"),
    maxLaunchFeeRaw: raw("maxLaunchFeeRaw"),
    deadlineWindowSeconds: window,
    snipeList: (snipes as string[]).map((a) => getAddress(a)),
  };
}

// ---- the call itself

/** What can be judged from the transaction alone: where it goes, how, and that it decodes one way. Returns the launch's parameters. */
export function decodeLaunchCall(tx: SafeTx, i: { planPortal: Address; migrationPortal: Address; pin: Address | null; usdc: Address; safeNonce: bigint }): LaunchParams {
  const pinned = portalPinProblem(tx.to, i.pin);
  if (pinned) throw new LaunchRefused("PORTAL_NOT_PINNED", `the transaction's target ${tx.to} isn't Arc's Portal 9: ${pinned}`);
  if (tx.to !== getAddress(i.planPortal) || tx.to !== getAddress(i.migrationPortal)) throw new LaunchRefused("NOT_PORTAL", `the transaction goes to ${tx.to}. The plan's Portal is ${i.planPortal}, and the migration's is ${i.migrationPortal}`);
  if (tx.operation !== 0) throw new LaunchRefused("DELEGATECALL", `the operation is ${tx.operation}. It must be 0, CALL. A DELEGATECALL runs the target's code as the Safe, with all of the Safe's money`);
  if (tx.value !== 0n) throw new LaunchRefused("NONZERO_VALUE", `the value is ${tx.value}. It must be 0: on Arc the native value is USDC, and launch doesn't take any`);
  const refunds = refundProblem(tx);
  if (refunds) throw new LaunchRefused("REFUND_FIELDS", refunds);
  if (tx.safeTxGas !== 0n) throw new LaunchRefused("SAFE_TX_GAS", `safeTxGas is ${tx.safeTxGas}. It must be 0. Otherwise, once signed, anyone can execute it with too little gas: the launch fails inside, the outer transaction succeeds, and the nonce is used, so everyone signs again`);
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
  /** The Safe's USDC minus what the sale left after the 2.5%, stated by hand. Signed. */
  usdcVsSale?: bigint;
}

/** A difference from the sale smaller than this is rounding in how the fee was worked out. plan-step10's own dust. */
export const SALE_DUST_RAW = 1_000_000n;
export const FEE_BPS = 250n;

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
  if (left !== (stated.usdcLeft ?? 0n)) throw no("USDC_LEFT_OVER", `the Safe holds ${r.safeUsdc} raw USDC and the launch spends ${spent} (opening buy ${p.openingBuyQuote} + seed ${r.seed} + fee ${r.launchFee}), which leaves ${left}. Y3 and Y4 say none is left: openingBuyQuote should be ${r.safeUsdc - r.seed - r.launchFee}. If this is a stranger's dust sent to the Safe, state it exactly with --ack-usdc-left ${left}`);
  if (left > SALE_DUST_RAW) throw no("USDC_LEFT_OVER", `--ack-usdc-left ${left} is more than dust, ${SALE_DUST_RAW} raw. Y4 says no USDC is left over, and plan-step10 would refuse this launch for good`);
  const saleAfterFee = r.saleProceeds - (r.saleProceeds * FEE_BPS) / 10_000n;
  const saleDifference = r.safeUsdc - saleAfterFee;
  const abs = saleDifference < 0n ? -saleDifference : saleDifference;
  if (stated.usdcVsSale !== undefined ? stated.usdcVsSale !== saleDifference : abs > SALE_DUST_RAW) throw no("USDC_NOT_FROM_SALE", `the sale paid ${r.saleProceeds} raw USDC, which leaves ${saleAfterFee} after the 2.5% fee, and the Safe holds ${r.safeUsdc}: ${saleDifference} from that. Above it, the fee hasn't gone out (step 7), or the Safe holds other money, and the launch would sweep it all into the dev buy. Below it, some of the sale's money went elsewhere. Find out which. If this is really right, state it exactly with --ack-usdc-vs-sale=${saleDifference}`);
  if (r.allowance < spent) throw no("ALLOWANCE_SHORT", `the Safe has approved ${r.allowance} raw USDC to the Portal, and the launch pulls ${spent}. It would revert. Approve exactly ${spent} as its own Safe transaction first, then run this again`);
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

// ---- the simulation's result

export type LaunchSimCode = "SIM_REVERTED" | "SIM_SAFE_FAILED" | "SIM_LAUNCHER" | "SIM_RECIPIENT" | "SIM_OUTPUT" | "SIM_CURVE" | "SIM_USDC_LEFT" | "SIM_BONDED" | "SIM_HOLDINGS" | "SIM_NOT_ONE_LAUNCH" | "SIM_CREATOR";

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
