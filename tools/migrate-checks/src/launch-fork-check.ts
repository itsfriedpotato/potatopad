/**
 * Review 10, R10-16: the checks on step 8's launch that build-launch and check-launch --tx share, so "BUILD-LAUNCH OK" can't be followed
 * by a check-launch --tx refusal of the same launch at the same block. One copy, called by both:
 *  - readQuoteRegistry: the Portal's quote registry, its isQuoteSymbol for the plan's symbol (check-launch-lib's SYMBOL_IS_QUOTE) and
 *    USDC's decimals, read at the read block;
 *  - checkLaunchOnFork: after the launch ran through the Safe's real execTransaction on the fork: one Launched event from the Portal,
 *    the own-launch check plan-step10 runs at step 9, the token predictToken named, and checkLaunchOutcome on what the fork holds;
 *  - checkLaunchOutcome (pure): checkLaunchSimulation (creator, launcher, recipient, curve output, the USDC left, bonded, holdings),
 *    own-launch's checkDevBuySpend (unless --ack-usdc-vs-sale was stated), and the Safe's share of the new supply against step 9's
 *    MIN_SAFE_SUPPLY_BPS (70%), unless --ack-safe-supply-bps states it exactly.
 */
import { decodeEventLog, getAddress, keccak256, parseAbi, toBytes, type Address, type Hex, type PublicClient, type TransactionReceipt } from "viem";
import { checkLaunchSimulation, LaunchSimFailed, type LaunchSimResult } from "./check-launch-lib.js";
import { withRetry } from "./lib.js";
import { logsOf } from "./launch-reads.js";
import { checkDevBuySpend, checkOwnLaunch, LAUNCHED_TOPIC, PORTAL_EVENTS, type LaunchRecord, type OwnLaunchEvidence } from "./own-launch.js";
import { checkHoldingsComplete, MIN_SAFE_SUPPLY_BPS, PlanRefused } from "./step10-plan.js";

const PORTAL_READS = parseAbi([
  "function quoteRegistry() view returns (address)",
  "function launches(address token) view returns ((address hook, address escrow, address locker, address quote, bytes32 poolId, uint256 positionId, int24 tickStart, int24 tickBond, bool tokenIsToken0))",
]);
const REGISTRY = parseAbi(["function isQuoteSymbol(bytes32) view returns (bool)", "function decimals(address) view returns (uint8)"]);
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function allowance(address,address) view returns (uint256)", "function totalSupply() view returns (uint256)"]);
const HOOK = parseAbi(["function bonded() view returns (bool)"]);
const MIGRATION = parseAbi(["function phase() view returns (uint8)"]);

/** The Portal's quote registry at the read block: whether the plan's symbol is an admitted quote's (the Portal would revert), and the quote's decimals. */
export async function readQuoteRegistry(client: PublicClient, portal: Address, symbol: string, quote: Address, block: bigint): Promise<{ registry: Address; isQuoteSymbol: boolean; decimals: number }> {
  const registry = await withRetry(() => client.readContract({ address: portal, abi: PORTAL_READS, functionName: "quoteRegistry", blockNumber: block }));
  const [isQuoteSymbol, decimals] = await Promise.all([withRetry(() => client.readContract({ address: registry, abi: REGISTRY, functionName: "isQuoteSymbol", args: [keccak256(toBytes(symbol))], blockNumber: block })), withRetry(() => client.readContract({ address: registry, abi: REGISTRY, functionName: "decimals", args: [quote], blockNumber: block }))]);
  return { registry: getAddress(registry), isQuoteSymbol, decimals };
}

export interface LaunchOutcome {
  sim: LaunchSimResult;
  expected: { safe: Address; payoutWallet: Address; minTokensOut: bigint; curveTokensOut: bigint; dust: bigint };
  /** Everything the launch spent (own-launch's evidence) and what the sale paid. */
  spent: bigint;
  saleProceeds: bigint;
  feeBps: bigint;
  /** --ack-usdc-vs-sale: the dev buy isn't compared to the sale when the Safe's USDC was stated by hand. */
  usdcVsSale?: bigint;
  supply: bigint;
  /** --ack-safe-supply-bps. */
  ackSupply?: bigint;
}

/** What the fork must show, and what step 9 will hold the launch to. Returns the Safe's share of the supply, in bps. */
export function checkLaunchOutcome(o: LaunchOutcome): bigint {
  checkLaunchSimulation(o.sim, o.expected);
  // What step 9 will hold this launch to, so that a pass here can't become a refusal there for good.
  if (o.usdcVsSale === undefined) checkDevBuySpend(o.saleProceeds, o.spent, undefined, o.feeBps);
  if (o.supply <= 0n) throw new LaunchSimFailed("SIM_HOLDINGS", `the new token's supply is ${o.supply}`);
  const shareBps = (o.sim.tokensHeld * 10_000n) / o.supply;
  if (o.ackSupply === undefined && shareBps < MIN_SAFE_SUPPLY_BPS) throw new PlanRefused(`the Safe would hold ${shareBps} bps of the new token's supply, below ${MIN_SAFE_SUPPLY_BPS}. Low turnout does this honestly: PRD section 1 has no minimum. If this is really all of it, state it with --ack-safe-supply-bps ${shareBps}, here and at plan-step10`);
  return checkHoldingsComplete(o.sim.tokensHeld, o.supply, o.ackSupply);
}

export interface LaunchOnFork {
  /** The fork's client, after the launch ran on it. */
  client: PublicClient;
  receipt: TransactionReceipt;
  /** The execTransaction's sender and input on the fork. */
  from: Address;
  input: Hex;
  portal: Address;
  quote: Address;
  migration: Address;
  /** predictToken's answer at the read block (check-launch) or the salts file's (build-launch, checked against predictToken). */
  predictedToken: Address;
  outcome: Omit<LaunchOutcome, "sim" | "spent" | "supply">;
}

/** Reads the fork after the launch and runs every check above on it. The caller has already required the Safe's ExecutionSuccess. */
export async function checkLaunchOnFork(a: LaunchOnFork): Promise<{ evidence: OwnLaunchEvidence; token: Address; tokensHeld: bigint; supply: bigint; usdcAfter: bigint; allowanceAfter: bigint; supplyBps: bigint }> {
  const { client, receipt, portal } = a;
  const safe = a.outcome.expected.safe;
  const launchLogs = receipt.logs.filter((l) => getAddress(l.address) === getAddress(portal) && l.topics[0] === LAUNCHED_TOPIC);
  if (launchLogs.length !== 1) throw new LaunchSimFailed("SIM_NOT_ONE_LAUNCH", `the transaction emitted ${launchLogs.length} Launched events from the Portal`);
  const launched = decodeEventLog({ abi: PORTAL_EVENTS, eventName: "Launched", topics: launchLogs[0].topics as [Hex, ...Hex[]], data: launchLogs[0].data, strict: true }).args;
  const token = getAddress(launched.token);
  const record = await client.readContract({ address: portal, abi: PORTAL_READS, functionName: "launches", args: [token] });
  const phase = await client.readContract({ address: a.migration, abi: MIGRATION, functionName: "phase" });
  const mined = await client.getBlock({ blockNumber: receipt.blockNumber });
  const evidence = checkOwnLaunch({ tx: { hash: receipt.transactionHash, status: receipt.status, blockNumber: receipt.blockNumber, timestamp: mined.timestamp, from: a.from, to: safe, input: a.input, logs: logsOf(receipt.logs) }, owner: safe, portal, quoteToken: a.quote, newToken: token, record: record as LaunchRecord, phaseAtLaunchBlock: phase });
  if (token !== getAddress(a.predictedToken)) throw new LaunchSimFailed("SIM_HOLDINGS", `the launch created ${token}, and predictToken said ${a.predictedToken}`);
  const [tokensHeld, supply, usdcAfter, bonded, allowanceAfter] = await Promise.all([
    client.readContract({ address: token, abi: ERC20, functionName: "balanceOf", args: [safe] }),
    client.readContract({ address: token, abi: ERC20, functionName: "totalSupply" }),
    client.readContract({ address: a.quote, abi: ERC20, functionName: "balanceOf", args: [safe] }),
    client.readContract({ address: evidence.hook, abi: HOOK, functionName: "bonded" }),
    client.readContract({ address: a.quote, abi: ERC20, functionName: "allowance", args: [safe, portal] }),
  ]);
  const supplyBps = checkLaunchOutcome({ ...a.outcome, sim: { launcher: evidence.launcher, creator: evidence.creator, recipient: evidence.openingBuy.recipient, tokensOut: evidence.openingBuy.tokensOut, usdcAfter, tokensHeld, bonded }, spent: evidence.spent, supply });
  return { evidence, token, tokensHeld, supply, usdcAfter, allowanceAfter, supplyBps };
}
