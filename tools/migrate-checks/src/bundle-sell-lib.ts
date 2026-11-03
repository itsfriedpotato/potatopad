/**
 * AA2: the arithmetic and refusals of the bundled sale, with no I/O, so they can be unit tested. bundle-sell.ts reads the chain and
 * calls these. The sale's floor is sell-floor's own math (W3). The 5% limit stays (AA2).
 */
import { encodeFunctionData, getAddress, parseAbi, type Address, type Hex } from "viem";
import { checkSale, type LaunchLog } from "./own-launch.js";
import { encodeMultiSend, MULTI_SEND_CODE, type SafeCall } from "./safe-tx.js";

export type BundleCode = "WRONG_PHASE" | "DEPOSIT_WINDOW_OPEN" | "NOTHING_TO_WITHDRAW" | "MULTISEND_NOT_CANONICAL" | "SAFE_HOLDS_KAIRO" | "NOT_A_SAFE" | "MIGRATION" | "POOL" | "STALE" | "LAUNCH_NOT_READY";

export class BundleRefused extends Error {
  constructor(
    readonly code: BundleCode,
    message: string,
  ) {
    super(`${code}: ${message}`);
  }
}

export const BUNDLE_MIGRATION = parseAbi(["function withdrawDeposits(address to)"]);
export const BUNDLE_ERC20 = parseAbi(["function approve(address spender, uint256 amount) returns (bool)"]);
export const BUNDLE_ROUTER = parseAbi(["function multicall(uint256 deadline, bytes[] data) payable returns (bytes[] results)", "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)"]);
const MULTI_SEND = parseAbi(["function multiSend(bytes transactions) payable"]);

export const PHASE_OPEN = 1;

/** R-3: withdrawDeposits needs Open and a window that's over (contracts-migrate/src/ArgusMigration.sol:285-286). */
export function checkWithdrawable(a: { phase: number; depositEnd: bigint; blockTimestamp: bigint; withdrawable: bigint; totalDeposited: bigint }): void {
  if (a.phase !== PHASE_OPEN) throw new BundleRefused("WRONG_PHASE", `the migration is in phase ${a.phase}. The bundle runs withdrawDeposits, which needs Open (${PHASE_OPEN}). If it's already Withdrawn, the KAIRO is in the Safe: use sell-floor`);
  if (a.blockTimestamp < a.depositEnd) throw new BundleRefused("DEPOSIT_WINDOW_OPEN", `the deposit window ends at ${a.depositEnd}, and this block's time is ${a.blockTimestamp}: ${a.depositEnd - a.blockTimestamp} s to go. withdrawDeposits would revert`);
  if (a.withdrawable === 0n || a.totalDeposited === 0n) throw new BundleRefused("NOTHING_TO_WITHDRAW", `the migration holds ${a.withdrawable} KAIRO and depositors recorded ${a.totalDeposited}. With no deposits there's no rate to set at step 9, and cancel() would be gone: this is the cancel path`);
}

/**
 * The floor: W3's output less 1%, or a tighter margin. A stranger's sell of about 1% reverts a signed batch for the price of a round trip,
 * and can repeat it at every re-sign, so a wider floor exists as a statement by hand, up to the same 5% as the reference limit. That departs from W3.
 */
export const MAX_FLOOR_BPS = 100n;
export const MAX_STATED_FLOOR_BPS = 500n;
export function floorBpsFrom(floorBps: bigint | undefined, statedWider: bigint | undefined): bigint {
  if (statedWider !== undefined) {
    if (floorBps !== undefined) throw new Error("--floor-bps and --ack-wider-floor-bps can't both be given");
    if (statedWider <= MAX_FLOOR_BPS || statedWider > MAX_STATED_FLOOR_BPS) throw new Error(`--ack-wider-floor-bps must be above ${MAX_FLOOR_BPS} and at most ${MAX_STATED_FLOOR_BPS}`);
    return statedWider;
  }
  if (floorBps !== undefined && floorBps > MAX_FLOOR_BPS) throw new Error(`--floor-bps must be from 0 to ${MAX_FLOOR_BPS}: W3's floor is 1%`);
  return floorBps ?? MAX_FLOOR_BPS;
}
export function floorFor(output: bigint, floorBps: bigint): bigint {
  return (output * (10_000n - floorBps)) / 10_000n;
}

/** A signed batch stays executable by anyone, so it expires: an hour by default, and a day at most. */
export const DEFAULT_DEADLINE_SECONDS = 3_600n;
export const MAX_DEADLINE_SECONDS = 86_400n;
export function checkDeadlineSeconds(seconds: bigint): void {
  if (seconds === 0n || seconds > MAX_DEADLINE_SECONDS) throw new Error(`--deadline-seconds must be from 1 to ${MAX_DEADLINE_SECONDS}`);
}

/** Cancel is gone once the batch runs, so the launch it pays for must be possible now (src/ArgusV6Portal.sol:221, at the pin). */
export function checkLaunchReady(a: { wired: boolean; launchesPaused: boolean }): void {
  if (!a.wired) throw new BundleRefused("LAUNCH_NOT_READY", "the Portal isn't wired, so no launch can happen, and cancel() would be gone once this runs");
  if (a.launchesPaused) throw new BundleRefused("LAUNCH_NOT_READY", "launches are paused on the Portal's LineControl. Depositors' USDC would sit in the Safe with no way to launch and no cancel(). Unpause first, or cancel");
}

/** A delegatecall runs this code as the Safe. Only Safe's own, with the code that was measured on Arc. */
export function checkMultiSend(address: Address, code: Hex | undefined, keccak: (c: Hex) => Hex): { name: string; callOnly: boolean } {
  const known = MULTI_SEND_CODE[getAddress(address)];
  if (!known) throw new BundleRefused("MULTISEND_NOT_CANONICAL", `${address} isn't one of Safe's canonical MultiSends on Arc. A delegatecall to anything else can do anything to the Safe`);
  if (!code || code === "0x") throw new BundleRefused("MULTISEND_NOT_CANONICAL", `${known.name} ${address} has no code at this block`);
  if (keccak(code) !== known.codeHash) throw new BundleRefused("MULTISEND_NOT_CANONICAL", `${known.name} ${address} has code ${keccak(code)}, and it was measured on Arc as ${known.codeHash}`);
  return known;
}

export interface BundleParts {
  migration: Address;
  safe: Address;
  kairo: Address;
  usdc: Address;
  router: Address;
  fee: number;
  amount: bigint;
  minOut: bigint;
  /** Past this the router reverts, and so does the whole batch. */
  deadline: bigint;
}

export interface BundleLeg {
  to: Address;
  data: Hex;
  what: string;
}

export function bundleLegs(p: BundleParts): BundleLeg[] {
  return [
    { to: p.migration, data: encodeFunctionData({ abi: BUNDLE_MIGRATION, functionName: "withdrawDeposits", args: [p.safe] }), what: `withdrawDeposits(to ${p.safe})` },
    { to: p.kairo, data: encodeFunctionData({ abi: BUNDLE_ERC20, functionName: "approve", args: [p.router, p.amount] }), what: `approve(spender ${p.router} SwapRouter02, amount ${p.amount})` },
    { to: p.router, data: encodeFunctionData({ abi: BUNDLE_ROUTER, functionName: "multicall", args: [p.deadline, [encodeFunctionData({ abi: BUNDLE_ROUTER, functionName: "exactInputSingle", args: [{ tokenIn: p.kairo, tokenOut: p.usdc, fee: p.fee, recipient: p.safe, amountIn: p.amount, amountOutMinimum: p.minOut, sqrtPriceLimitX96: 0n }] })]] }), what: `multicall(deadline ${p.deadline}, [exactInputSingle((tokenIn ${p.kairo}, tokenOut ${p.usdc}, fee ${p.fee}, recipient ${p.safe}, amountIn ${p.amount}, amountOutMinimum ${p.minOut}, sqrtPriceLimitX96 0))])` },
  ];
}

/** The one Safe transaction: a DELEGATECALL to the MultiSend, no value, no refund. */
export function bundleCall(multiSend: Address, legs: readonly BundleLeg[]): SafeCall {
  return { to: multiSend, value: 0n, data: encodeFunctionData({ abi: MULTI_SEND, functionName: "multiSend", args: [encodeMultiSend(legs)] }), operation: 1, safeTxGas: 0n, baseGas: 0n, gasPrice: 0n, gasToken: "0x0000000000000000000000000000000000000000", refundReceiver: "0x0000000000000000000000000000000000000000" };
}

// ---- the simulation

export type BundleSimCode = "SIM_REVERTED" | "SIM_PHASE" | "SIM_KAIRO" | "SIM_USDC" | "SIM_CONTRACT" | "SIM_ALLOWANCE" | "SIM_NOT_ATOMIC" | "SIM_SALE_LOG";

export class BundleSimFailed extends Error {
  constructor(
    readonly code: BundleSimCode,
    message: string,
  ) {
    super(`${code}: ${message}`);
  }
}

export interface BundleEnd {
  phase: number;
  withdrawnAmount: bigint;
  safeKairo: bigint;
  safeUsdcGain: bigint;
  contractKairo: bigint;
  allowanceLeft: bigint;
}

/** After the batch ran: Withdrawn, the Safe holds no KAIRO and the USDC, the contract holds none. Exact, because the math is. */
export function checkBundleEnd(e: BundleEnd, w: { amount: bigint; minOut: bigint; expectedOut: bigint; safeKairoBefore: bigint }): void {
  if (e.phase !== 2) throw new BundleSimFailed("SIM_PHASE", `the phase is ${e.phase}, not Withdrawn`);
  if (e.withdrawnAmount !== w.amount) throw new BundleSimFailed("SIM_PHASE", `withdrawnAmount is ${e.withdrawnAmount}, and the batch sold ${w.amount}`);
  if (e.safeKairo !== w.safeKairoBefore) throw new BundleSimFailed("SIM_KAIRO", `the Safe ends with ${e.safeKairo} KAIRO, and started with ${w.safeKairoBefore}. All that was withdrawn must be sold`);
  if (e.safeUsdcGain < w.minOut) throw new BundleSimFailed("SIM_USDC", `the Safe gained ${e.safeUsdcGain} raw USDC, below minOut ${w.minOut}`);
  if (e.safeUsdcGain !== w.expectedOut) throw new BundleSimFailed("SIM_USDC", `the Safe gained ${e.safeUsdcGain} raw USDC, and the V3 math said ${w.expectedOut}. minOut came from a wrong number`);
  if (e.contractKairo !== 0n) throw new BundleSimFailed("SIM_CONTRACT", `the migration still holds ${e.contractKairo} KAIRO`);
  if (e.allowanceLeft !== 0n) throw new BundleSimFailed("SIM_ALLOWANCE", `the router keeps an allowance of ${e.allowanceLeft} KAIRO`);
}

/** With the floor one raw unit above what the pool pays, the whole batch must revert, leaving everything as it was. */
export function checkAtomic(a: { reverted: boolean; phaseBefore: number; phaseAfter: number; contractBefore: bigint; contractAfter: bigint; safeUsdcBefore: bigint; safeUsdcAfter: bigint; safeKairoBefore: bigint; safeKairoAfter: bigint }): void {
  if (!a.reverted) throw new BundleSimFailed("SIM_NOT_ATOMIC", "with minOut above what the pool pays, the batch still succeeded");
  if (a.phaseAfter !== a.phaseBefore || a.contractAfter !== a.contractBefore || a.safeUsdcAfter !== a.safeUsdcBefore || a.safeKairoAfter !== a.safeKairoBefore) throw new BundleSimFailed("SIM_NOT_ATOMIC", `the batch reverted but moved something: phase ${a.phaseBefore} to ${a.phaseAfter}, contract ${a.contractBefore} to ${a.contractAfter}, Safe USDC ${a.safeUsdcBefore} to ${a.safeUsdcAfter}, Safe KAIRO ${a.safeKairoBefore} to ${a.safeKairoAfter}`);
}

/** The bundle's receipt must be what plan-step10 will accept as --sale-tx at step 9. Returns the USDC it paid. */
export function checkBundleIsSale(a: { hash: Hex; blockNumber: bigint; logs: readonly LaunchLog[]; safe: Address; pool: Address; kairo: Address; usdc: Address; poolToken0: Address; amount: bigint; phase: number }): bigint {
  try {
    return checkSale({ hash: a.hash, status: "success", blockNumber: a.blockNumber, transactionIndex: 0, logs: a.logs, owner: a.safe, sourcePool: a.pool, oldToken: a.kairo, quoteToken: a.usdc, poolToken0: a.poolToken0, withdrawnAmount: a.amount, phaseAtSaleBlock: a.phase, launch: { blockNumber: a.blockNumber + 1n, transactionIndex: 0 } });
  } catch (error) {
    throw new BundleSimFailed("SIM_SALE_LOG", `plan-step10 would refuse this as the sale: ${(error as Error).message}`);
  }
}
