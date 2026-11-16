/**
 * AA2: the arithmetic and refusals of the bundled sale, with no I/O, so they can be unit tested. bundle-sell.ts reads the chain and
 * calls these. The sale's floor is sell-floor's own math (W3). The 5% limit stays (AA2).
 */
import { decodeFunctionData, encodeFunctionData, getAddress, parseAbi, type Address, type Hex } from "viem";
import { checkSale, decodeMultiSendLegs, type LaunchLog } from "./own-launch.js";
import { encodeMultiSend, MULTI_SEND_CODE, parseSafeTxFile, refundProblem, type SafeCall } from "./safe-tx.js";
import { repeatedJsonKey } from "./safe-modules.js";

export type BundleCode = "WRONG_PHASE" | "DEPOSIT_WINDOW_OPEN" | "NOTHING_TO_WITHDRAW" | "MULTISEND_NOT_CANONICAL" | "SAFE_HOLDS_KAIRO" | "NOT_A_SAFE" | "MIGRATION" | "POOL" | "STALE" | "LAUNCH_NOT_READY" | "VERIFY_MISMATCH" | "FLOOR_TOO_WIDE";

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
 * The floor: W3's output less 1%, or a tighter margin. Nothing widens it (BB1). A stranger who keeps reverting the sale by selling first costs only
 * time: the answer is signing privately and re-signing, and cancelStale after the grace period is the last resort. A wider floor costs depositors money.
 */
export const MAX_FLOOR_BPS = 100n;
export function floorBpsFrom(floorBps: bigint | undefined): bigint {
  if (floorBps !== undefined && floorBps > MAX_FLOOR_BPS) throw new BundleRefused("FLOOR_TOO_WIDE", `--floor-bps ${floorBps} is past W3's ${MAX_FLOOR_BPS} bps. It can only tighten the floor. If someone keeps reverting the sale by selling first, re-sign privately. cancelStale after the grace period is the last resort`);
  return floorBps ?? MAX_FLOOR_BPS;
}
/** Only --floor-bps touches the floor, so any other flag about it is someone trying to widen it. Refused by name, whatever it's called. */
export function refuseFloorFlags(argv: readonly string[]): void {
  for (const arg of argv) {
    const name = arg.split("=")[0];
    if (name.startsWith("--") && name !== "--floor-bps" && /floor|min-?out|slippage/i.test(name)) throw new BundleRefused("FLOOR_TOO_WIDE", `${name} isn't a flag here. Only --floor-bps sets the floor, and only tighter than W3's ${MAX_FLOOR_BPS} bps. If someone keeps reverting the sale by selling first, re-sign privately. cancelStale after the grace period is the last resort`);
  }
}
export function floorFor(output: bigint, floorBps: bigint): bigint {
  return (output * (10_000n - floorBps)) / 10_000n;
}

/**
 * A signed batch stays executable by anyone, even after it reverts once, so it expires: 15 minutes by default, and an hour at most
 * (M1.7 Q4, M 2026-11-04; it was a day). The wider the window, the longer a reverted batch can be replayed at a moment someone picks.
 */
export const DEFAULT_DEADLINE_SECONDS = 900n;
export const MAX_DEADLINE_SECONDS = 3_600n;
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

// ---- verifying someone else's batch

export interface GivenBundle {
  multiSend: Address | null;
  nonce: bigint | null;
  /** The file's own bytes, when it's a flat transaction: what would really be signed. */
  data: Hex | null;
  legs: ReadonlyArray<{ to: Address; data: Hex }>;
}

/** A proposed batch, read strictly: a flat Safe transaction, or a transaction-builder export of its three legs. */
export function parseGivenBundle(text: string, ctx: { chainId: number; safe: Address }): GivenBundle {
  const no = (why: string): never => {
    throw new BundleRefused("VERIFY_MISMATCH", why);
  };
  // Tools audit round 4, L-1: before JSON.parse, which would keep a repeated key's last value in a builder file's legs.
  const repeated = repeatedJsonKey(text);
  if (repeated !== null) no(`the proposed transaction states ${JSON.stringify(repeated)} more than once in one object`);
  let o: { transactions?: unknown[] } & Record<string, unknown>;
  try {
    o = JSON.parse(text);
  } catch {
    return no("the file isn't JSON");
  }
  if (Array.isArray(o.transactions)) {
    return { multiSend: null, nonce: null, data: null, legs: o.transactions.map((t) => {
      const one = parseSafeTxFile(JSON.stringify({ ...o, transactions: [t] }), ctx);
      if (one.operation !== 0 || one.value !== 0n) no("a builder leg isn't a CALL of no value");
      return { to: one.to, data: one.data };
    }) };
  }
  const t = parseSafeTxFile(text, ctx);
  if (t.operation !== 1) no(`the operation is ${t.operation}. A batch is a DELEGATECALL to the MultiSend`);
  if (t.value !== 0n) no(`the value is ${t.value}, and native value is USDC on Arc`);
  const refunds = refundProblem(t);
  if (refunds) no(refunds);
  if (t.safeTxGas !== 0n) no(`safeTxGas is ${t.safeTxGas}. It must be 0`);
  let packed: Hex;
  try {
    packed = decodeFunctionData({ abi: MULTI_SEND, data: t.data }).args[0];
  } catch {
    return no("the data isn't multiSend(bytes)");
  }
  const legs = decodeMultiSendLegs(packed);
  if (!legs || legs.some((l) => l.operation !== 0 || l.value !== 0n)) return no("the MultiSend's legs don't parse, or one isn't a CALL of no value");
  return { multiSend: t.to, nonce: t.nonce, data: t.data, legs };
}

/**
 * Reads the amount, the floor and the deadline out of a proposed batch, then rebuilds all of it from what this tool expects and compares the bytes, so nothing
 * else in it can differ: legs, order, recipient, router, pool fee, and the approval's amount against the sale's. Callers judge those three against the read block.
 */
export function decodeGivenBundle(legs: GivenBundle["legs"], expected: Omit<BundleParts, "amount" | "minOut" | "deadline">): { amount: bigint; minOut: bigint; deadline: bigint } {
  const no = (why: string) => new BundleRefused("VERIFY_MISMATCH", why);
  if (legs.length !== 3) throw no(`the batch has ${legs.length} legs, and this is three`);
  let amount: bigint;
  let minOut: bigint;
  let deadline: bigint;
  try {
    const call = decodeFunctionData({ abi: BUNDLE_ROUTER, data: legs[2].data });
    if (call.functionName !== "multicall") throw new Error("not multicall");
    const [d, inner] = call.args as readonly [bigint, readonly Hex[]];
    if (inner.length !== 1) throw new Error("not one call");
    const sale = decodeFunctionData({ abi: BUNDLE_ROUTER, data: inner[0] });
    if (sale.functionName !== "exactInputSingle") throw new Error("not exactInputSingle");
    const params = (sale.args as unknown as readonly [{ amountIn: bigint; amountOutMinimum: bigint }])[0];
    amount = params.amountIn;
    minOut = params.amountOutMinimum;
    deadline = d;
  } catch {
    throw no("the third leg isn't the router's multicall(deadline, [exactInputSingle])");
  }
  const want = bundleLegs({ ...expected, amount, minOut, deadline });
  want.forEach((l, i) => {
    if (l.to !== getAddress(legs[i].to) || l.data.toLowerCase() !== legs[i].data.toLowerCase()) throw no(`leg ${i + 1} isn't what this migration's sale must be. Expected ${l.what} to ${l.to}`);
  });
  return { amount, minOut, deadline };
}

/**
 * A stranger's KAIRO reaching the migration after the proposal doesn't change what the batch does to the depositors' money: withdrawDeposits takes the extra
 * too, and it stays in the Safe. So the batch can sell less than the balance, by exactly what's stated, as long as it sells everything depositors recorded.
 * Without this, a stranger's 1 wei a minute leaves signers unable to verify a batch that still works. The file carries no block, so nothing here can tell when the
 * extra arrived, and leaving much of it unsold costs the sale real proceeds. So this is for dust: at most 1 bp of what's sold, and past that the batch is rebuilt.
 */
export const MAX_SELLS_LESS_BPS = 1n;
export function checkGivenAmount(a: { amount: bigint; withdrawable: bigint; totalDeposited: bigint; stated: bigint | undefined }): void {
  const no = (why: string) => new BundleRefused("VERIFY_MISMATCH", why);
  if (a.amount > a.withdrawable) throw no(`the batch sells ${a.amount} KAIRO, and the migration holds ${a.withdrawable}. It would revert`);
  if (a.amount < a.totalDeposited) throw no(`the batch sells ${a.amount} KAIRO, and depositors recorded ${a.totalDeposited}. It must sell all of their KAIRO, and no statement changes that`);
  const unsold = a.withdrawable - a.amount;
  if (unsold === 0n && a.stated !== undefined) throw no("the batch sells all the migration holds, so nothing should be stated");
  if (unsold * 10_000n > a.amount * MAX_SELLS_LESS_BPS) throw no(`the batch sells ${a.amount} KAIRO, and the migration holds ${a.withdrawable}, so ${unsold} would stay unsold. That's over ${MAX_SELLS_LESS_BPS} bp of the sale, so no statement covers it. The Safe sells all it withdraws: have it rebuilt at this block`);
  if (unsold !== (a.stated ?? 0n)) throw no(`the batch sells ${a.amount} KAIRO, and the migration holds ${a.withdrawable}, so ${unsold} would stay unsold in the Safe. If someone sent it that dust after the proposal, the batch still works: state it with --ack-batch-sells-less ${unsold}. This tool can't tell when it arrived. If you aren't sure, have it rebuilt at this block`);
}

/**
 * W3's floor, judged at this block with no allowance for drift. If the pool has risen since the proposal, the batch's floor is wider than 1% now, so it's
 * rebuilt: that costs a re-proposal, and a drift allowance would let any proposed batch sit further below the pool than W3 allows.
 */
export function checkGivenTerms(a: { minOut: bigint; deadline: bigint; output: bigint; blockTimestamp: bigint }): void {
  const least = floorFor(a.output, MAX_FLOOR_BPS);
  if (a.minOut < least) throw new BundleRefused("FLOOR_TOO_WIDE", `the batch's minOut is ${a.minOut}. The pool pays ${a.output} at this block, so W3's floor is ${least}. Have it rebuilt at this block. Nothing widens the floor, and any buy since the proposal lands here, so a proposal built with --floor-bps 50 leaves room for small ones`);
  if (a.deadline <= a.blockTimestamp) throw new BundleRefused("VERIFY_MISMATCH", `the batch's deadline ${a.deadline} has passed: this block's time is ${a.blockTimestamp}`);
  if (a.deadline > a.blockTimestamp + MAX_DEADLINE_SECONDS) throw new BundleRefused("VERIFY_MISMATCH", `the batch's deadline ${a.deadline} is more than ${MAX_DEADLINE_SECONDS} s after this block`);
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
export function checkBundleEnd(e: BundleEnd, w: { amount: bigint; withdrawn?: bigint; minOut: bigint; expectedOut: bigint; safeKairoBefore: bigint }): void {
  const withdrawn = w.withdrawn ?? w.amount;
  if (e.phase !== 2) throw new BundleSimFailed("SIM_PHASE", `the phase is ${e.phase}, not Withdrawn`);
  if (e.withdrawnAmount !== withdrawn) throw new BundleSimFailed("SIM_PHASE", `withdrawnAmount is ${e.withdrawnAmount}, and the migration held ${withdrawn}`);
  if (e.safeKairo !== w.safeKairoBefore + withdrawn - w.amount) throw new BundleSimFailed("SIM_KAIRO", `the Safe ends with ${e.safeKairo} KAIRO, started with ${w.safeKairoBefore}, and the batch left ${withdrawn - w.amount} unsold. All the rest must be sold`);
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
export function checkBundleIsSale(a: { hash: Hex; blockNumber: bigint; logs: readonly LaunchLog[]; safe: Address; pool: Address; kairo: Address; usdc: Address; poolToken0: Address; amount: bigint; withdrawn?: bigint; deposited: bigint; phase: number }): bigint {
  try {
    return checkSale({ hash: a.hash, status: "success", blockNumber: a.blockNumber, transactionIndex: 0, logs: a.logs, owner: a.safe, sourcePool: a.pool, oldToken: a.kairo, quoteToken: a.usdc, poolToken0: a.poolToken0, withdrawnAmount: a.withdrawn ?? a.amount, totalDeposited: a.deposited, ackBelowWithdrawn: a.withdrawn !== undefined && a.withdrawn !== a.amount ? a.withdrawn - a.amount : undefined, phaseAtSaleBlock: a.phase, launch: { blockNumber: a.blockNumber + 1n, transactionIndex: 0 } });
  } catch (error) {
    throw new BundleSimFailed("SIM_SALE_LOG", `plan-step10 would refuse this as the sale: ${(error as Error).message}`);
  }
}
