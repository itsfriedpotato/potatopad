/**
 * Ruling Z2: the check that the token about to go into `depositNewToken` is the one the owner Safe launched. R-5 can only
 * prove "a Portal 9 launch quoted in USDC", and a stranger's look-alike passes that (M1.3 L-1). The deposit can't be undone.
 * No I/O here, so every refusal can be unit tested. plan-step10 reads the chain and calls this.
 *
 * Who launched, at the pinned Portal 9 (da459cd1):
 *  - `Launched.creator` proves nothing: a contract launcher's payout wallet is the creator, and it can name any address
 *    (src/ArgusV6Portal.sol:194, src/interfaces/IArgusV6Portal.sol:93).
 *  - `Launched.launcher` is the address key: `msg.sender` on `launch`, the signer on `launchWithPermit`
 *    (src/ArgusV6Portal.sol:192-208, src/libraries/ArgusV6LaunchMath.sol:406). It is the last, unindexed field.
 *  - So `launcher == owner` leaves two routes: the Safe called `launch`, or someone relayed `launchWithPermit` on a signature
 *    the Safe gave (USDC's `bytes` form takes ERC-1271, src/libraries/ArgusV6LaunchMath.sol:50). Z2 says executed by the Safe.
 *    Logs alone can't tell them apart: a stranger can bundle the relayed launch with any pending Safe transaction, and get an
 *    ExecutionSuccess after it. So the transaction's own input is decoded: it must be execTransaction on the owner, whose call
 *    is `launch` on the Portal, either directly or as the one Portal leg of a MultiSend. A transaction sent through a wrapper
 *    or a module is refused. That is deliberately narrow: step 8 is one Safe execution.
 *  - A Safe transaction with a nonzero safeTxGas can fail inside while the outer transaction succeeds, so a receipt's
 *    status alone isn't enough: `ExecutionFailure` is refused separately.
 */
import { decodeEventLog, decodeFunctionData, encodeAbiParameters, getAddress, keccak256, parseAbi, toEventSelector, toFunctionSelector, type Address, type Hex } from "viem";
import { PlanRefused } from "./step10-plan.js";

export const PORTAL_EVENTS = parseAbi([
  "event Launched(address indexed token, address indexed creator, address indexed quote, bytes32 poolId, address hook, address escrow, address locker, uint256 positionId, uint8 payoutMode, bytes32 payoutHash, bytes32 identityKey, uint16 buyTax, uint16 sellTax, uint16[4] alloc, uint16 treasuryBps, int24 tickStart, int24 tickBond, uint256 quotePriceUsd, uint256 launchFee, address launcher)",
  "event OpeningBuy(address indexed token, address indexed recipient, uint256 quoteIn, uint256 tokensOut)",
]);
export const LAUNCHED_TOPIC = toEventSelector(PORTAL_EVENTS[0]);
export const OPENING_BUY_TOPIC = toEventSelector(PORTAL_EVENTS[1]);
/** The same topic0 on Safe 1.3.0 (txHash unindexed) and 1.4.1 (indexed). Only the topic and the emitter are read. */
export const SAFE_EXECUTION_SUCCESS_TOPIC = toEventSelector("ExecutionSuccess(bytes32,uint256)");
export const SAFE_EXECUTION_FAILURE_TOPIC = toEventSelector("ExecutionFailure(bytes32,uint256)");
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
}

/** Phase.Withdrawn, in the contract's enum. */
const PHASE_WITHDRAWN = 2;
/** Runbook step 8: taxes 1%/1%, dividends lane 0, a wallet payout. `Lane.DIVIDENDS` is index 2 (src/types/ArgusV6Types.sol:21). */
const RUNBOOK_TAX_BPS = 100;
const DIVIDENDS_LANE = 2;
const PAYOUT_MODE_WALLET = 0;

/** The legs of a Safe MultiSend: operation(1) to(20) value(32) length(32) data. Null if it doesn't parse. */
export function decodeMultiSendLegs(transactions: Hex): Array<{ operation: number; to: Address; data: Hex }> | null {
  const b = Buffer.from(transactions.slice(2), "hex");
  const legs: Array<{ operation: number; to: Address; data: Hex }> = [];
  for (let i = 0; i < b.length; ) {
    if (i + 85 > b.length) return null;
    const length = BigInt(`0x${b.subarray(i + 53, i + 85).toString("hex")}`);
    if (length > BigInt(b.length - i - 85)) return null;
    const end = i + 85 + Number(length);
    legs.push({ operation: b[i], to: getAddress(`0x${b.subarray(i + 1, i + 21).toString("hex")}`), data: `0x${b.subarray(i + 85, end).toString("hex")}` });
    i = end;
  }
  return legs;
}

/** Throws unless the transaction's input is the owner Safe's execTransaction of `launch` on the Portal. */
function assertSafeExecutedLaunch(tx: LaunchTx, owner: Address, portal: Address): void {
  const no = (why: string) => new OwnLaunchRefused("NOT_EXECUTED_BY_SAFE", `${tx.hash} ${why}. Z2 requires the owner Safe's own execTransaction of launch on the Portal: a relayed launchWithPermit, a wrapper or a module doesn't qualify`);
  if (!tx.to || !same(tx.to, owner)) throw no(`was sent to ${tx.to}, not the owner Safe ${owner}`);
  let call;
  try {
    call = decodeFunctionData({ abi: SAFE_EXEC, data: tx.input });
  } catch {
    throw no("isn't an execTransaction");
  }
  const [to, , data, operation] = call.args;
  const isLaunch = (target: Address, payload: Hex, op: number) => same(target, portal) && op === 0 && payload.slice(0, 10).toLowerCase() === LAUNCH_SELECTOR;
  if (isLaunch(to, data, operation)) return;
  // A Safe batching approve and launch delegatecalls MultiSend, and each leg still reaches its target as the Safe.
  let legs: ReturnType<typeof decodeMultiSendLegs> = null;
  if (operation === 1) {
    try {
      const inner = decodeFunctionData({ abi: MULTI_SEND, data });
      legs = decodeMultiSendLegs(inner.args[0]);
    } catch {
      legs = null;
    }
  }
  if (!legs) throw no("doesn't call launch on the Portal, directly or through a MultiSend");
  const portalLegs = legs.filter((l) => same(l.to, portal));
  if (portalLegs.length !== 1 || !isLaunch(portalLegs[0].to, portalLegs[0].data, portalLegs[0].operation)) throw no("doesn't have exactly one MultiSend leg calling launch on the Portal");
}

const same = (a: Address, b: Address) => getAddress(a) === getAddress(b);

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
  if (fromSafe.some((l) => l.topics[0] === SAFE_EXECUTION_FAILURE_TOPIC)) throw new OwnLaunchRefused("SAFE_EXECUTION_FAILED", `the owner Safe ${owner} logged ExecutionFailure in ${tx.hash}: the outer transaction succeeded and the Safe's call failed`);

  const launchLogs = tx.logs.filter((l) => same(l.address, portal) && l.topics[0] === LAUNCHED_TOPIC);
  if (launchLogs.length === 0) throw new OwnLaunchRefused("NO_LAUNCH_EVENT", `${tx.hash} has no Launched event from the configured Portal ${portal}`);
  if (launchLogs.length > 1) throw new OwnLaunchRefused("MORE_THAN_ONE_LAUNCH", `${tx.hash} has ${launchLogs.length} Launched events from ${portal}, and the runbook has one launch`);
  const log = launchLogs[0];
  const { args: e } = decodeEventLog({ abi: PORTAL_EVENTS, eventName: "Launched", topics: log.topics as [Hex, ...Hex[]], data: log.data, strict: true });

  if (!same(e.token, newToken)) throw new OwnLaunchRefused("TOKEN_MISMATCH", `${tx.hash} launched ${getAddress(e.token)}, not --new-token ${newToken}`);
  if (!same(e.launcher, owner)) throw new OwnLaunchRefused("LAUNCHER_NOT_OWNER", `the launcher of ${newToken} is ${getAddress(e.launcher)}, not the owner Safe ${owner}. The event's creator was ${getAddress(e.creator)}, and that proves nothing: a contract launcher can name anyone`);
  assertSafeExecutedLaunch(tx, owner, portal);
  // The Safe logs ExecutionSuccess once its call has returned, so one must follow the launch.
  if (!fromSafe.some((l) => l.topics[0] === SAFE_EXECUTION_SUCCESS_TOPIC && l.logIndex > log.logIndex)) throw new OwnLaunchRefused("NOT_EXECUTED_BY_SAFE", `the owner Safe logged no ExecutionSuccess after the launch in ${tx.hash}`);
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
  if (e.buyTax !== RUNBOOK_TAX_BPS || e.sellTax !== RUNBOOK_TAX_BPS || e.alloc[DIVIDENDS_LANE] !== 0 || e.payoutMode !== PAYOUT_MODE_WALLET) throw new OwnLaunchRefused("TERMS_NOT_RUNBOOK", `the launch has buy tax ${e.buyTax}, sell tax ${e.sellTax}, alloc [${e.alloc.join(", ")}], payout mode ${e.payoutMode}. Runbook step 8 fixes 100, 100, dividends lane 0 and a wallet payout, and with a dividends lane on, dividends paid to the contract are stranded`);

  const openingLogs = tx.logs.filter((l) => same(l.address, portal) && l.topics[0] === OPENING_BUY_TOPIC && l.topics[1] === log.topics[1]);
  if (openingLogs.length !== 1) throw new OwnLaunchRefused("NO_DEV_BUY", `${tx.hash} has ${openingLogs.length} OpeningBuy events for ${newToken}, and Y3 has exactly one dev buy`);
  const { args } = decodeEventLog({ abi: PORTAL_EVENTS, eventName: "OpeningBuy", topics: openingLogs[0].topics as [Hex, ...Hex[]], data: openingLogs[0].data, strict: true });
  if (!same(args.recipient, owner)) throw new OwnLaunchRefused("DEV_BUY_NOT_TO_SAFE", `the dev buy went to ${getAddress(args.recipient)}, not the owner Safe ${owner} (Y3)`);
  const openingBuy = { recipient: getAddress(args.recipient), quoteIn: args.quoteIn, tokensOut: args.tokensOut };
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
