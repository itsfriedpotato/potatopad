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
 *    the Safe gave (USDC's `bytes` form takes ERC-1271, src/libraries/ArgusV6LaunchMath.sol:50). Z2 says executed by the Safe,
 *    so the Safe's own `ExecutionSuccess` must follow the launch in the same transaction. A Safe that batches through
 *    MultiSend still calls the Portal as itself, so this doesn't require the Portal to be the Safe's direct target.
 *  - A Safe transaction with a nonzero safeTxGas can fail inside while the outer transaction succeeds, so a receipt's
 *    status alone isn't enough: `ExecutionFailure` is refused separately.
 */
import { decodeEventLog, encodeAbiParameters, getAddress, keccak256, parseAbi, toEventSelector, type Address, type Hex } from "viem";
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
  /** The migration's depositEnd. The launch spends what the withdrawal sold, so it can't come first. */
  depositEnd: bigint;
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
  from: Address;
  to: Address | null;
  openingBuy?: { recipient: Address; quoteIn: bigint; tokensOut: bigint };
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
  // Only a log after the launch can bracket it: the Safe logs ExecutionSuccess once its call has returned.
  if (!fromSafe.some((l) => l.topics[0] === SAFE_EXECUTION_SUCCESS_TOPIC && l.logIndex > log.logIndex)) throw new OwnLaunchRefused("NOT_EXECUTED_BY_SAFE", `the Launched event names the Safe, but the Safe logged no ExecutionSuccess after it in ${tx.hash}. That is a launchWithPermit relayed on the Safe's signature, or not a Safe at all, and Z2 requires the Safe's own execution`);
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
  if (tx.timestamp < i.depositEnd) throw new OwnLaunchRefused("LAUNCH_BEFORE_WITHDRAWAL", `the launch at ${tx.timestamp} is before depositEnd ${i.depositEnd}, so the withdrawn deposits didn't pay for it. This isn't this migration's launch`);

  const openingLog = tx.logs.find((l) => same(l.address, portal) && l.topics[0] === OPENING_BUY_TOPIC && l.topics[1] === log.topics[1]);
  let openingBuy: OwnLaunchEvidence["openingBuy"];
  if (openingLog) {
    const { args } = decodeEventLog({ abi: PORTAL_EVENTS, eventName: "OpeningBuy", topics: openingLog.topics as [Hex, ...Hex[]], data: openingLog.data, strict: true });
    openingBuy = { recipient: getAddress(args.recipient), quoteIn: args.quoteIn, tokensOut: args.tokensOut };
  }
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
