/**
 * Ruling Z2: the check that the token about to go into `depositNewToken` is the one the owner Safe launched. R-5 can only
 * prove "a Portal 9 launch quoted in USDC", and a stranger's look-alike passes that (M1.3 L-1). The deposit can't be undone.
 * No I/O here, so every refusal can be unit tested. plan-step10 reads the chain and calls this.
 *
 * Who launched, at the pinned Portal 9 (da459cd1):
 *  - `Launched.creator` proves nothing: a contract launcher's payout wallet is the creator, and it can name any address
 *    (src/ArgusV6Portal.sol:194, src/interfaces/IArgusV6Portal.sol:93).
 *  - `Launched.launcher` is the address key: `msg.sender` on `launch`, the signer on `launchWithPermit`
 *    (src/ArgusV6Portal.sol:185-218, src/libraries/ArgusV6LaunchMath.sol:406). It is the last, unindexed field.
 *  - So `launcher == owner` leaves two routes: the Safe called `launch`, or someone relayed `launchWithPermit` on a signature
 *    the Safe gave (USDC's `bytes` form takes ERC-1271, src/libraries/ArgusV6LaunchMath.sol:50). Z2 says executed by the Safe.
 *    An ExecutionSuccess alone can't tell them apart: a stranger can bundle the relayed launch with any pending Safe transaction.
 *    So what the Safe executed is read, one of two ways: the transaction's input when it's sent straight to the Safe, or SafeL2's
 *    own SafeMultiSigTransaction log when it isn't (a nested owner, a batch executor, a relayer). A log from the Safe is the Safe's
 *    word, so a wrapper doesn't matter, and a stranger's bundle fails it: that log wouldn't be a launch. That call must be `launch`
 *    on the Portal, directly or through a canonical MultiSend of only the USDC approve and the launch. Anything else in the batch,
 *    a USDC transfer say, is refused, because the sale's money is what the launch must spend. A module's execution is refused.
 *  - execTransaction is permissionless once it's signed, so a stranger can wrap the Safe's signed launch or add noise beside it.
 *    So only launches naming the Safe count, and other launches in the transaction are ignored. A shape the check still can't
 *    read, on a launch that can't be repeated, has one way past: the transaction's hash, stated with --ack-launch-shape. It
 *    still needs launcher == owner, one launch naming the Safe, and the Safe's ExecutionSuccess after it.
 *  - A Safe transaction with a nonzero safeTxGas can fail inside while the outer transaction succeeds, so a receipt's
 *    status alone isn't enough: `ExecutionFailure` is refused separately.
 */
import { checkWaivedSpend, feeOf, feePercent } from "./fee.js";
import { decodeEventLog, decodeFunctionData, encodeAbiParameters, getAddress, keccak256, parseAbi, toEventSelector, toFunctionSelector, type Address, type Hex } from "viem";
import { PlanRefused } from "./step10-plan.js";

export const PORTAL_EVENTS = parseAbi([
  "event Launched(address indexed token, address indexed creator, address indexed quote, bytes32 poolId, address hook, address escrow, address locker, uint256 positionId, uint8 payoutMode, bytes32 payoutHash, bytes32 identityKey, uint16 buyTax, uint16 sellTax, uint16[4] alloc, uint16 treasuryBps, int24 tickStart, int24 tickBond, uint256 quotePriceUsd, uint256 launchFee, address launcher)",
  "event OpeningBuy(address indexed token, address indexed recipient, uint256 quoteIn, uint256 tokensOut)",
  "event SeedBurned(address indexed token, uint256 quoteIn, uint256 tokensBurned)",
]);
export const LAUNCHED_TOPIC = toEventSelector(PORTAL_EVENTS[0]);
export const OPENING_BUY_TOPIC = toEventSelector(PORTAL_EVENTS[1]);
export const SEED_BURNED_TOPIC = toEventSelector(PORTAL_EVENTS[2]);
/** The same topic0 on Safe 1.3.0 (txHash unindexed) and 1.4.1 (indexed). Only the topic and the emitter are read. */
export const SAFE_EXECUTION_SUCCESS_TOPIC = toEventSelector("ExecutionSuccess(bytes32,uint256)");
export const SAFE_EXECUTION_FAILURE_TOPIC = toEventSelector("ExecutionFailure(bytes32,uint256)");
/** SafeL2 logs this at the start of execTransaction, with the call it's about to make. Non-L2 Safes don't. */
const SAFE_L2_EVENTS = parseAbi(["event SafeMultiSigTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures, bytes additionalInfo)"]);
export const SAFE_MULTISIG_TOPIC = toEventSelector(SAFE_L2_EVENTS[0]);
const SWAP_EVENTS = parseAbi(["event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)"]);
export const V3_SWAP_TOPIC = toEventSelector(SWAP_EVENTS[0]);
const ERC20_TRANSFER_TOPIC = toEventSelector("Transfer(address,address,uint256)");
const ERC20_APPROVE_SELECTOR = "0x095ea7b3";
/** Safe's canonical MultiSend and MultiSendCallOnly: v1.3.0, v1.3.0 eip155, v1.4.1 and v1.5.0, each with code on Arc. A delegatecall to anything else can do anything. */
export const CANONICAL_MULTI_SENDS: ReadonlySet<string> = new Set(["0xA238CBeb142c10Ef7Ad8442C6D1f9E89e07e7761", "0x40A2aCCbd92BCA938b02010E17A5b8929b49130D", "0x38869bf66a61cF6bDB996A6aE40D5853Fd43B526", "0x9641d764fc13c8B624c04430C7356C1C7C8102e2", "0x998739BFdAAdde7C933B942a68053933098f9EDa", "0xA1dabEF33b3B82c7814B6D82A79e50F4AC44102B", "0x218543288004CD07832472D464648173c77D7eB7", "0xA83c336B20401Af773B6219BA5027174338D1836"]);
const LAUNCH_PARAMS = "(string,string,bytes32,bytes32,bytes32,uint16,uint16,uint16[4],address,(uint8,address,(address,uint16)[],bytes32,uint256),address[],uint256,address,uint256,(uint16,uint32,uint32,uint16),uint256,bytes32,uint256,uint256)";
export const LAUNCH_SELECTOR = toFunctionSelector(`launch(${LAUNCH_PARAMS})`);
export const LAUNCH_WITH_PERMIT_SELECTOR = toFunctionSelector(`launchWithPermit(${LAUNCH_PARAMS},(address,uint256,bytes))`);
const SAFE_EXEC = parseAbi(["function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures) payable returns (bool)"]);
const MULTI_SEND = parseAbi(["function multiSend(bytes transactions) payable"]);
/** The key R-5 rebuilds: dynamic-fee flag and spacing 200 (src/ArgusV6Portal.sol:464 at the pin). */
export const LAUNCH_POOL_FEE = 0x800000;
export const LAUNCH_POOL_TICK_SPACING = 200;

export type OwnLaunchCode =
  | "TX_NOT_FOUND"
  | "TX_FAILED"
  | "NOT_A_SAFE"
  | "SAFE_EXECUTION_FAILED"
  | "NO_LAUNCH_EVENT"
  | "MORE_THAN_ONE_LAUNCH"
  | "TOKEN_MISMATCH"
  | "LAUNCHER_NOT_OWNER"
  | "NOT_EXECUTED_BY_SAFE"
  | "QUOTE_NOT_USDC"
  | "RECORD_MISMATCH"
  | "LAUNCH_BEFORE_WITHDRAWAL"
  | "TERMS_NOT_RUNBOOK"
  | "NO_DEV_BUY"
  | "DEV_BUY_NOT_TO_SAFE"
  | "HOLDINGS_DIFFER_FROM_DEV_BUY"
  | "SALE_TX"
  | "SALE_BELOW_DEPOSITS"
  | "DEV_BUY_SHORT"
  | "PLANNED_TOKEN_MISMATCH";

export class OwnLaunchRefused extends PlanRefused {
  constructor(
    readonly code: OwnLaunchCode,
    message: string,
  ) {
    super(`Z2 ${code}: ${message}`);
  }
}

export interface LaunchLog {
  address: Address;
  topics: readonly Hex[];
  data: Hex;
  logIndex: number;
}
export interface LaunchTx {
  hash: Hex;
  status: "success" | "reverted";
  blockNumber: bigint;
  timestamp: bigint;
  from: Address;
  to: Address | null;
  /** The transaction's own calldata. */
  input: Hex;
  logs: readonly LaunchLog[];
}
export interface LaunchRecord {
  hook: Address;
  escrow: Address;
  locker: Address;
  quote: Address;
  poolId: Hex;
  positionId: bigint;
  tickStart: number;
  tickBond: number;
  tokenIsToken0: boolean;
}
export interface OwnLaunchInput {
  tx: LaunchTx;
  owner: Address;
  portal: Address;
  quoteToken: Address;
  newToken: Address;
  /** The Portal's launches(newToken), read by the caller. */
  record: LaunchRecord;
  /** The migration's phase at the launch's block. The launch spends what the withdrawal sold, so it can't come first. */
  phaseAtLaunchBlock: number;
  /** "buy,sell,dividends,mode", stated by hand, for a launch that already happened on other terms. */
  ackTerms?: string;
  /** This transaction's hash, stated by hand, for a Safe execution whose shape the check can't read. */
  ackShape?: Hex;
}
export interface OwnLaunchEvidence {
  txHash: Hex;
  block: bigint;
  safe: Address;
  portal: Address;
  /** The event's token topic, unchanged, for the byte-for-byte check on the planned calldata. */
  tokenTopic: Hex;
  token: Address;
  quote: Address;
  creator: Address;
  launcher: Address;
  poolId: Hex;
  hook: Address;
  buyTaxBps: number;
  sellTaxBps: number;
  alloc: readonly number[];
  payoutMode: number;
  from: Address;
  to: Address | null;
  openingBuy: { recipient: Address; quoteIn: bigint; tokensOut: bigint };
  /** Everything the launch spent: seed, dev buy and launch fee. */
  spent: bigint;
  /** True when --ack-launch-shape was what got this past the check of what the Safe executed. */
  shapeStated: boolean;
}

/** Phase.Withdrawn, in the contract's enum. */
const PHASE_WITHDRAWN = 2;
/** Runbook step 8: taxes 1%/1%, dividends lane 0, a wallet payout. `Lane.DIVIDENDS` is index 2 (src/types/ArgusV6Types.sol:21). */
const RUNBOOK_TAX_BPS = 100;
const DIVIDENDS_LANE = 2;
const PAYOUT_MODE_WALLET = 0;

/** The legs of a Safe MultiSend: operation(1) to(20) value(32) length(32) data. Null if it doesn't parse. */
export function decodeMultiSendLegs(transactions: Hex): Array<{ operation: number; to: Address; value: bigint; data: Hex }> | null {
  const b = Buffer.from(transactions.slice(2), "hex");
  const legs: Array<{ operation: number; to: Address; value: bigint; data: Hex }> = [];
  for (let i = 0; i < b.length; ) {
    if (i + 85 > b.length) return null;
    const length = BigInt(`0x${b.subarray(i + 53, i + 85).toString("hex")}`);
    if (length > BigInt(b.length - i - 85)) return null;
    const end = i + 85 + Number(length);
    legs.push({ operation: b[i], to: getAddress(`0x${b.subarray(i + 1, i + 21).toString("hex")}`), value: BigInt(`0x${b.subarray(i + 21, i + 53).toString("hex")}`), data: `0x${b.subarray(i + 85, end).toString("hex")}` });
    i = end;
  }
  return legs;
}

const same = (a: Address, b: Address) => getAddress(a) === getAddress(b);

/** Is this call, as the Safe made it, the launch? `launch` on the Portal, or a canonical MultiSend of only the USDC approve and it. */
function callIsLaunch(to: Address, data: Hex, operation: number, portal: Address, quote: Address): boolean {
  const isLaunch = (target: Address, payload: Hex, op: number) => same(target, portal) && op === 0 && payload.slice(0, 10).toLowerCase() === LAUNCH_SELECTOR;
  if (isLaunch(to, data, operation)) return true;
  if (operation !== 1 || !CANONICAL_MULTI_SENDS.has(getAddress(to))) return false;
  let legs: ReturnType<typeof decodeMultiSendLegs>;
  try {
    legs = decodeMultiSendLegs(decodeFunctionData({ abi: MULTI_SEND, data }).args[0]);
  } catch {
    return false;
  }
  if (!legs || legs.some((l) => l.value !== 0n) || legs.filter((l) => isLaunch(l.to, l.data, l.operation)).length !== 1) return false;
  return legs.every((l) => isLaunch(l.to, l.data, l.operation) || (same(l.to, quote) && l.operation === 0 && l.data.slice(0, 10).toLowerCase() === ERC20_APPROVE_SELECTOR && l.data.length === 2 + 136 && BigInt(`0x${l.data.slice(10, 74)}`) === BigInt(portal)));
}

/** Throws unless the owner Safe's own execution, as read from the input or from its own log, was the launch. */
function assertSafeExecutedLaunch(tx: LaunchTx, owner: Address, portal: Address, quote: Address, launchLogIndex: number): void {
  const no = (why: string) => new OwnLaunchRefused("NOT_EXECUTED_BY_SAFE", `${tx.hash} ${why}. Z2 requires the owner Safe's own execTransaction of launch on the Portal, alone or batched with only the USDC approve through a canonical MultiSend. A relayed launchWithPermit or a module doesn't qualify. If this really is the Safe's own execution, in a shape this can't read, say so by passing this transaction's hash as --ack-launch-shape`);
  const fromSafe = tx.logs.filter((l) => same(l.address, owner));
  // The nearest SafeL2 log before the launch is the execution the launch happened in.
  const announced = fromSafe.filter((l) => l.topics[0] === SAFE_MULTISIG_TOPIC && l.logIndex < launchLogIndex).sort((a, b) => b.logIndex - a.logIndex)[0];
  if (announced) {
    const { args } = decodeEventLog({ abi: SAFE_L2_EVENTS, eventName: "SafeMultiSigTransaction", topics: announced.topics as [Hex, ...Hex[]], data: announced.data, strict: true });
    if (!callIsLaunch(args.to, args.data, args.operation, portal, quote)) throw no("has a SafeMultiSigTransaction from the Safe before the launch that isn't the launch");
    return;
  }
  if (!tx.to || !same(tx.to, owner)) throw no(`was sent to ${tx.to}, not the owner Safe ${owner}, and the Safe logged no SafeMultiSigTransaction before the launch. Only a SafeL2 logs one: a non-L2 Safe must execute directly`);
  let call;
  try {
    call = decodeFunctionData({ abi: SAFE_EXEC, data: tx.input });
  } catch {
    throw no("isn't an execTransaction");
  }
  const [to, , data, operation] = call.args;
  if (!callIsLaunch(to, data, operation, portal, quote)) throw no("doesn't call launch on the Portal, directly or through a canonical MultiSend of only the approve and the launch");
}

/** keccak of the key R-5 rebuilds. It must equal the event's pool id, or the contract's own check would refuse. */
export function launchPoolId(token: Address, quote: Address, hook: Address): Hex {
  const quoteFirst = BigInt(quote) < BigInt(token);
  return keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
      [quoteFirst ? quote : token, quoteFirst ? token : quote, LAUNCH_POOL_FEE, LAUNCH_POOL_TICK_SPACING, hook],
    ),
  );
}

export function checkOwnLaunch(i: OwnLaunchInput): OwnLaunchEvidence {
  const { tx, owner, portal, quoteToken, newToken, record } = i;
  if (tx.status !== "success") throw new OwnLaunchRefused("TX_FAILED", `transaction ${tx.hash} reverted`);
  const fromSafe = tx.logs.filter((l) => same(l.address, owner));
  const launchLogs = tx.logs.filter((l) => same(l.address, portal) && l.topics[0] === LAUNCHED_TOPIC);
  // A launch that failed inside the Safe leaves no Launched. A failure elsewhere in the transaction belongs to some other Safe execution, which a stranger can bundle here.
  if (launchLogs.length === 0 && fromSafe.some((l) => l.topics[0] === SAFE_EXECUTION_FAILURE_TOPIC)) throw new OwnLaunchRefused("SAFE_EXECUTION_FAILED", `the owner Safe ${owner} logged ExecutionFailure in ${tx.hash}, and nothing launched: the outer transaction succeeded and the Safe's call failed`);
  if (launchLogs.length === 0) throw new OwnLaunchRefused("NO_LAUNCH_EVENT", `${tx.hash} has no Launched event from the configured Portal ${portal}`);
  const decoded = launchLogs.map((l) => ({ log: l, e: decodeEventLog({ abi: PORTAL_EVENTS, eventName: "Launched", topics: l.topics as [Hex, ...Hex[]], data: l.data, strict: true }).args }));
  // A stranger's own launch beside the Safe's signed one is noise. Two naming the Safe aren't the runbook's one launch.
  if (decoded.filter((d) => same(d.e.launcher, owner)).length > 1) throw new OwnLaunchRefused("MORE_THAN_ONE_LAUNCH", `${tx.hash} has ${decoded.filter((d) => same(d.e.launcher, owner)).length} Launched events naming the Safe, and the runbook has one launch`);
  const forToken = decoded.filter((d) => same(d.e.token, newToken));
  if (forToken.length !== 1) throw new OwnLaunchRefused("TOKEN_MISMATCH", `${tx.hash} launched ${decoded.map((d) => getAddress(d.e.token)).join(", ")}, not --new-token ${newToken}`);
  const { log, e } = forToken[0];

  if (!same(e.launcher, owner)) throw new OwnLaunchRefused("LAUNCHER_NOT_OWNER", `the launcher of ${newToken} is ${getAddress(e.launcher)}, not the owner Safe ${owner}. The event's creator was ${getAddress(e.creator)}, and that proves nothing: a contract launcher can name anyone`);
  const shapeStated = i.ackShape !== undefined;
  if (i.ackShape !== undefined && i.ackShape.toLowerCase() !== tx.hash.toLowerCase()) throw new OwnLaunchRefused("NOT_EXECUTED_BY_SAFE", `--ack-launch-shape ${i.ackShape} isn't this transaction ${tx.hash}`);
  if (!shapeStated) assertSafeExecutedLaunch(tx, owner, portal, quoteToken, log.logIndex);
  // The Safe logs how its execution ended once its call has returned, so the first such log after the launch is the launch's own.
  const ended = fromSafe.filter((l) => l.logIndex > log.logIndex && (l.topics[0] === SAFE_EXECUTION_SUCCESS_TOPIC || l.topics[0] === SAFE_EXECUTION_FAILURE_TOPIC)).sort((a, b) => a.logIndex - b.logIndex)[0];
  if (ended?.topics[0] === SAFE_EXECUTION_FAILURE_TOPIC) throw new OwnLaunchRefused("SAFE_EXECUTION_FAILED", `the owner Safe logged ExecutionFailure right after the launch in ${tx.hash}`);
  if (!ended) throw new OwnLaunchRefused("NOT_EXECUTED_BY_SAFE", `the owner Safe logged no ExecutionSuccess after the launch in ${tx.hash}`);
  if (!same(e.quote, quoteToken)) throw new OwnLaunchRefused("QUOTE_NOT_USDC", `the launch is quoted in ${getAddress(e.quote)}, not the migration's quote token ${quoteToken}`);

  const expectedPool = launchPoolId(newToken, quoteToken, e.hook);
  const mismatches = [
    !same(record.quote, quoteToken) && `record.quote ${record.quote}`,
    !same(record.hook, e.hook) && `record.hook ${record.hook}, event ${e.hook}`,
    record.poolId !== e.poolId && `record.poolId ${record.poolId}, event ${e.poolId}`,
    e.poolId !== expectedPool && `event poolId ${e.poolId}, rebuilt key ${expectedPool}`,
    record.tokenIsToken0 !== BigInt(newToken) < BigInt(quoteToken) && `record.tokenIsToken0 ${record.tokenIsToken0}`,
  ].filter(Boolean);
  if (mismatches.length > 0) throw new OwnLaunchRefused("RECORD_MISMATCH", `launches(${newToken}) doesn't match the event: ${mismatches.join("; ")}`);
  if (i.phaseAtLaunchBlock < PHASE_WITHDRAWN) throw new OwnLaunchRefused("LAUNCH_BEFORE_WITHDRAWAL", `at the launch's block ${tx.blockNumber} the migration was in phase ${i.phaseAtLaunchBlock}, before the withdrawal, so the sale didn't pay for it. This isn't this migration's launch`);
  const terms = `${e.buyTax},${e.sellTax},${e.alloc[DIVIDENDS_LANE]},${e.payoutMode}`;
  const runbookTerms = e.buyTax === RUNBOOK_TAX_BPS && e.sellTax === RUNBOOK_TAX_BPS && e.alloc[DIVIDENDS_LANE] === 0 && e.payoutMode === PAYOUT_MODE_WALLET;
  if (i.ackTerms !== undefined ? i.ackTerms !== terms : !runbookTerms) throw new OwnLaunchRefused("TERMS_NOT_RUNBOOK", `the launch has buy tax ${e.buyTax}, sell tax ${e.sellTax}, alloc [${e.alloc.join(", ")}], payout mode ${e.payoutMode}. Runbook step 8 fixes 100, 100, dividends lane 0 and a wallet payout, and with a dividends lane on, dividends paid to the contract are stranded. The launch can't be repeated, so if this really is what happened, state it as --ack-launch-terms buy,sell,dividends,mode`);

  const openingLogs = tx.logs.filter((l) => same(l.address, portal) && l.topics[0] === OPENING_BUY_TOPIC && l.topics[1] === log.topics[1]);
  if (openingLogs.length !== 1) throw new OwnLaunchRefused("NO_DEV_BUY", `${tx.hash} has ${openingLogs.length} OpeningBuy events for ${newToken}, and Y3 has exactly one dev buy`);
  const { args } = decodeEventLog({ abi: PORTAL_EVENTS, eventName: "OpeningBuy", topics: openingLogs[0].topics as [Hex, ...Hex[]], data: openingLogs[0].data, strict: true });
  if (!same(args.recipient, owner)) throw new OwnLaunchRefused("DEV_BUY_NOT_TO_SAFE", `the dev buy went to ${getAddress(args.recipient)}, not the owner Safe ${owner} (Y3)`);
  const openingBuy = { recipient: getAddress(args.recipient), quoteIn: args.quoteIn, tokensOut: args.tokensOut };
  const seedLogs = tx.logs.filter((l) => same(l.address, portal) && l.topics[0] === SEED_BURNED_TOPIC && l.topics[1] === log.topics[1]);
  if (seedLogs.length !== 1) throw new OwnLaunchRefused("NO_DEV_BUY", `${tx.hash} has ${seedLogs.length} SeedBurned events for ${newToken}`);
  const seed = decodeEventLog({ abi: PORTAL_EVENTS, eventName: "SeedBurned", topics: seedLogs[0].topics as [Hex, ...Hex[]], data: seedLogs[0].data, strict: true }).args.quoteIn;
  return {
    txHash: tx.hash,
    block: tx.blockNumber,
    safe: getAddress(owner),
    portal: getAddress(portal),
    tokenTopic: log.topics[1]!,
    token: getAddress(e.token),
    quote: getAddress(e.quote),
    creator: getAddress(e.creator),
    launcher: getAddress(e.launcher),
    poolId: e.poolId,
    hook: getAddress(e.hook),
    buyTaxBps: e.buyTax,
    sellTaxBps: e.sellTax,
    alloc: e.alloc,
    payoutMode: e.payoutMode,
    from: tx.from,
    to: tx.to,
    openingBuy,
    spent: seed + openingBuy.quoteIn + e.launchFee,
    shapeStated,
  };
}

/** The first argument of the printed depositNewToken, compared to the event's token topic as bytes. */
export function assertPlannedTokenIsLaunched(depositData: Hex, tokenTopic: Hex): void {
  const planned = depositData.slice(10, 74).toLowerCase();
  if (planned !== tokenTopic.slice(2).toLowerCase()) throw new OwnLaunchRefused("PLANNED_TOKEN_MISMATCH", `the planned depositNewToken names 0x${planned}, and the launch event names ${tokenTopic}`);
}

/**
 * The Safe should hold exactly what the dev buy delivered. Fewer means a dev lock or a transfer, and the rate would be too low for
 * good. More means someone added tokens. Either way the difference is stated by hand or the plan stops. The 70% floor can't see
 * a difference this small.
 */
export function checkHoldingsMatchDevBuy(held: bigint, tokensOut: bigint, ack: { below?: bigint; above?: bigint }): void {
  const below = tokensOut > held ? tokensOut - held : 0n;
  const above = held > tokensOut ? held - tokensOut : 0n;
  if ((ack.below ?? 0n) === below && (ack.above ?? 0n) === above) return;
  throw new OwnLaunchRefused("HOLDINGS_DIFFER_FROM_DEV_BUY", `the Safe holds ${held}, and the dev buy delivered ${tokensOut}. Below it, a dev lock or a transfer took tokens, and the rate would be too low for good: find them first. Above it, someone added tokens. If this is really right, state the exact difference with --ack-held-below-dev-buy or --ack-held-above-dev-buy`);
}

export interface SaleInput {
  hash: Hex;
  status: "success" | "reverted";
  blockNumber: bigint;
  transactionIndex: number;
  logs: readonly LaunchLog[];
  owner: Address;
  sourcePool: Address;
  /** The migration's old token and quote token, and the pool's token0. */
  oldToken: Address;
  quoteToken: Address;
  poolToken0: Address;
  withdrawnAmount: bigint;
  /** What depositors recorded: the migration's totalDeposited. M1.7 Q2: all of it must be sold, with no statement past it. */
  totalDeposited: bigint;
  /** The migration's phase at the sale's block. */
  phaseAtSaleBlock: number;
  /**
   * The KAIRO withdrawn but not sold, stated by hand. withdrawDeposits takes the contract's whole balance, and a bundled sale is fixed
   * before it runs, so someone sending the contract KAIRO between the read and the execution leaves that much unsold. Without this, 1 raw
   * unit from a stranger would stop step 9 for good.
   */
  ackBelowWithdrawn?: bigint;
  launch: { blockNumber: bigint; transactionIndex: number };
}

/** Step 6, read from the pool's own log: the Safe sold exactly what was withdrawn, in one swap, after the withdrawal and before the launch. Returns the USDC it got. */
export function checkSale(i: SaleInput): bigint {
  const no = (why: string) => new OwnLaunchRefused("SALE_TX", `${i.hash} ${why}`);
  if (i.status !== "success") throw no("reverted");
  const quoteIs0 = same(i.poolToken0, i.quoteToken);
  const sold = i.withdrawnAmount - (i.ackBelowWithdrawn ?? 0n);
  if (i.ackBelowWithdrawn !== undefined && sold <= 0n) throw no(`--ack-sale-below-withdrawn ${i.ackBelowWithdrawn} is all of the ${i.withdrawnAmount} withdrawn`);
  // M1.7 Q2 (M, 2026-11-04; R6-L-1): a sale below what depositors recorded is refused, and nothing states it away, as bundle-sell's
  // --verify-tx already refuses one. A statement can only cover KAIRO that reached the migration beyond the deposits: a stranger's.
  if (sold < i.totalDeposited) throw new OwnLaunchRefused("SALE_BELOW_DEPOSITS", `${i.hash} sells ${sold} raw of the old token, and depositors recorded ${i.totalDeposited}: ${i.totalDeposited - sold} raw of theirs sits unsold in the Safe, and the rate set at step 9 is for good. No flag gets past this (M1.7 Q2): stop before the launch, and settle with M how the rest is sold`);
  // Only the swap the Safe itself paid for, and that paid the Safe, is the sale. Recipient and size can be copied by a stranger who wraps the signed
  // batch, for the price of one swap. Paying can't: the pool collects inside its callback, so the old token's Transfer from the Safe to the
  // pool sits just before the Swap log, and only the Safe's own approval makes one.
  const ordered = [...i.logs].sort((a, b) => a.logIndex - b.logIndex);
  const swaps: Array<{ recipient: Address; oldDelta: bigint; quoteDelta: bigint; paidBySafe: boolean }> = [];
  let since = -1;
  for (const l of ordered) {
    if (!same(l.address, i.sourcePool) || l.topics[0] !== V3_SWAP_TOPIC) continue;
    const a = decodeEventLog({ abi: SWAP_EVENTS, eventName: "Swap", topics: l.topics as [Hex, ...Hex[]], data: l.data, strict: true }).args;
    const oldDelta = quoteIs0 ? a.amount1 : a.amount0;
    const word = (addr: Address) => `0x${addr.slice(2).toLowerCase().padStart(64, "0")}`;
    const paidBySafe = ordered.some((t) => t.logIndex > since && t.logIndex < l.logIndex && same(t.address, i.oldToken) && t.topics[0] === ERC20_TRANSFER_TOPIC && t.topics[1]?.toLowerCase() === word(i.owner) && t.topics[2]?.toLowerCase() === word(i.sourcePool) && BigInt(t.data) === oldDelta);
    swaps.push({ recipient: a.recipient, oldDelta, quoteDelta: quoteIs0 ? a.amount0 : a.amount1, paidBySafe });
    since = l.logIndex;
  }
  const matching = swaps.filter((a) => same(a.recipient, i.owner) && a.oldDelta === sold && a.paidBySafe);
  if (matching.length !== 1) throw no(`has ${matching.length} swaps on the source pool ${i.sourcePool} that the Safe ${i.owner} paid for, with exactly the ${sold} expected of the ${i.withdrawnAmount} withdrawn, and that paid the Safe, out of ${swaps.length} swaps. W3 has one sale in one transaction. If someone sent the migration KAIRO just before a bundled sale ran, so less was sold than withdrawn, state the exact difference with --ack-sale-below-withdrawn`);
  const { quoteDelta } = matching[0];
  if (quoteDelta >= 0n) throw no(`paid no quote token: its delta is ${quoteDelta}`);
  if (i.phaseAtSaleBlock < PHASE_WITHDRAWN) throw no(`came before the withdrawal: the migration was in phase ${i.phaseAtSaleBlock}`);
  if (i.blockNumber > i.launch.blockNumber || (i.blockNumber === i.launch.blockNumber && i.transactionIndex >= i.launch.transactionIndex)) throw no("came after the launch, so the launch didn't spend it");
  return -quoteDelta;
}

/** A statement that some of the withdrawal wasn't sold is only true if the Safe held at least that once the sale's block was done. */
export function checkUnsoldHeld(stated: bigint | undefined, heldAtSaleBlock: bigint, hash: Hex): void {
  if (stated !== undefined && heldAtSaleBlock < stated) throw new OwnLaunchRefused("SALE_TX", `--ack-sale-below-withdrawn ${stated} says that much of the withdrawn KAIRO wasn't sold, and the Safe held ${heldAtSaleBlock} at the block of ${hash}. It went somewhere else`);
}

/** Y3 and Y4: everything but the plan's fee goes into the launch (HH1: all of it when the fee is waived). Under by more than this, the rate is too low for good: the curve saturates, so half the money costs under 5% of the tokens. */
export const DEV_BUY_DUST_RAW = 1_000_000n;

/** Returns how far the launch's spend is below what the sale left after the plan's fee (src/fee.ts). More than dust stops the plan until stated exactly. */
export function checkDevBuySpend(proceeds: bigint, spent: bigint, ack: bigint | undefined, feeBps: bigint): bigint {
  // Tools audit round 1, M-1: with the fee waived the launch took all of the sale, or nothing is planned. No dust, no --ack-dev-buy-short.
  if (feeBps === 0n) checkWaivedSpend(spent, proceeds);
  const expected = proceeds - feeOf(proceeds, feeBps);
  const feeText = feeBps === 0n ? "with the fee waived (feeBps 0)" : `after the ${feePercent(feeBps)} fee (${feeBps} bps)`;
  const short = expected > spent ? expected - spent : 0n;
  if (ack !== undefined ? ack !== short : short > DEV_BUY_DUST_RAW) throw new OwnLaunchRefused("DEV_BUY_SHORT", `the sale paid ${proceeds} raw USDC, which leaves ${expected} ${feeText}, and the launch spent ${spent} on the seed, the dev buy and the fee. Y3 and Y4 say all of it goes in, and the rate this plan sets is permanent. If this really is right, state the exact shortfall with --ack-dev-buy-short`);
  return short;
}
