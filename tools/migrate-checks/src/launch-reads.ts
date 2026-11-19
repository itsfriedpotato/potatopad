/**
 * The chain reads runbook step 8 needs, shared by check-launch (--tx, --approve, --step7) and build-launch so both read the sale, the
 * fee and the symbols the same way. Read-only, at the read block. The rules themselves are in check-launch-lib.ts and own-launch.ts.
 */
import { TransactionReceiptNotFoundError, getAddress, parseAbi, parseAbiItem, type Address, type Hex, type PublicClient } from "viem";
import { checkFeeTransfer, LaunchRefused, type FeePlan } from "./check-launch-lib.js";
import { checkNoUsdcOut, feeOf, type StatedOut, type UsdcOutLog } from "./fee.js";
import { withRetry } from "./lib.js";
import { checkSale, checkUnsoldHeld, OwnLaunchRefused, type LaunchLog } from "./own-launch.js";
import { QUOTE_SYMBOLS } from "./token-text.js";

export const USDC: Address = getAddress("0x3600000000000000000000000000000000000000");
const MIGRATION = parseAbi(["function phase() view returns (uint8)"]);
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function symbol() view returns (string)", "function name() view returns (string)"]);
const POOL_TOKEN0 = parseAbi(["function token0() view returns (address)"]);

export const logsOf = (logs: ReadonlyArray<{ address: Address; topics: readonly Hex[]; data: Hex; logIndex: number }>): LaunchLog[] => logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data, logIndex: l.logIndex }));

/** The sale's own Swap log, read the way plan-step10 will read it at step 9. Returns what it paid the Safe, and where it sits on the chain. */
export async function readSale(client: PublicClient, plan: Pick<FeePlan, "saleTx" | "migration" | "safe">, block: bigint, sale: { sourcePool: Address; oldToken: Address; quoteToken: Address; withdrawn: bigint; deposited: bigint; ackSold?: bigint }): Promise<{ proceeds: bigint; blockNumber: bigint; transactionIndex: number }> {
  let receipt;
  try {
    receipt = await withRetry(() => client.getTransactionReceipt({ hash: plan.saleTx }));
  } catch (error) {
    if (error instanceof TransactionReceiptNotFoundError) throw new OwnLaunchRefused("SALE_TX", `the endpoint has no mined transaction ${plan.saleTx}`);
    throw error;
  }
  if (receipt.blockNumber > block) throw new OwnLaunchRefused("SALE_TX", `the sale's block ${receipt.blockNumber} is past the read block ${block}`);
  const poolToken0 = await withRetry(() => client.readContract({ address: sale.sourcePool, abi: POOL_TOKEN0, functionName: "token0", blockNumber: block }));
  const phaseAtSaleBlock = await withRetry(() => client.readContract({ address: plan.migration, abi: MIGRATION, functionName: "phase", blockNumber: receipt.blockNumber }));
  if (sale.ackSold !== undefined) checkUnsoldHeld(sale.ackSold, await withRetry(() => client.readContract({ address: sale.oldToken, abi: ERC20, functionName: "balanceOf", args: [plan.safe], blockNumber: receipt.blockNumber })), plan.saleTx);
  const proceeds = checkSale({ hash: plan.saleTx, status: receipt.status, blockNumber: receipt.blockNumber, transactionIndex: receipt.transactionIndex, logs: logsOf(receipt.logs), owner: plan.safe, sourcePool: sale.sourcePool, oldToken: sale.oldToken, quoteToken: sale.quoteToken, poolToken0, withdrawnAmount: sale.withdrawn, totalDeposited: sale.deposited, ackBelowWithdrawn: sale.ackSold, phaseAtSaleBlock, launch: { blockNumber: block + 1n, transactionIndex: 0 } });
  return { proceeds, blockNumber: receipt.blockNumber, transactionIndex: receipt.transactionIndex };
}

/** BB2: the fee is read from step 7's own receipt, so no balance can stand in for it, and nothing can state it away. */
export async function readFeePaid(client: PublicClient, plan: Pick<FeePlan, "feeTx" | "safe" | "feeWallet">, block: bigint, fee: bigint, sale: { blockNumber: bigint; transactionIndex: number }): Promise<void> {
  if (plan.feeWallet === null) throw new LaunchRefused("FEE_NOT_PAID", "the plan names no fee wallet");
  const feeWallet = plan.feeWallet;
  const notPaid = `Step 7 comes first: run --step7, have the Safe execute it, and put that hash in the plan as feeTx`;
  if (plan.feeTx === null) throw new LaunchRefused("FEE_NOT_PAID", `the plan has no feeTx. ${notPaid}`);
  const hash = plan.feeTx;
  let receipt;
  try {
    receipt = await withRetry(() => client.getTransactionReceipt({ hash }));
  } catch (error) {
    if (error instanceof TransactionReceiptNotFoundError) throw new LaunchRefused("FEE_NOT_PAID", `the endpoint has no mined transaction ${hash}. ${notPaid}`);
    throw error;
  }
  checkFeeTransfer({ hash, status: receipt.status, blockNumber: receipt.blockNumber, transactionIndex: receipt.transactionIndex, logs: logsOf(receipt.logs) }, { safe: plan.safe, feeWallet, usdc: USDC, fee, sale, readBlock: block });
}

const USDC_TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
/** Arc's endpoints cap a log query's range; the snapshot tool reads in chunks of the same size. */
const LOG_CHUNK = 10_000n;

/** Every Transfer of `token` (USDC on Arc) out of `safe` in blocks from..to, inclusive, in chunks. */
export async function readUsdcOut(client: PublicClient, token: Address, safe: Address, from: bigint, to: bigint): Promise<UsdcOutLog[]> {
  const out: UsdcOutLog[] = [];
  for (let a = from; a <= to; a += LOG_CHUNK) {
    const b = a + LOG_CHUNK - 1n < to ? a + LOG_CHUNK - 1n : to;
    const logs = await withRetry(() => client.getLogs({ address: token, event: USDC_TRANSFER, args: { from: safe }, fromBlock: a, toBlock: b, strict: false }));
    for (const l of logs) {
      if (l.blockNumber === null || l.transactionIndex === null || l.transactionHash === null) throw new Error(`a pending USDC log came back for blocks ${a}..${b}`);
      if (l.blockNumber < a || l.blockNumber > b) throw new Error(`the endpoint returned a USDC log at block ${l.blockNumber}, outside ${a}..${b}`);
      out.push({ address: l.address, topics: l.topics, data: l.data, blockNumber: l.blockNumber, transactionIndex: l.transactionIndex, transactionHash: l.transactionHash });
    }
  }
  return out;
}

/**
 * HH1: what step 7 left, read the same way by build-launch and check-launch --approve and --tx. A paid fee (feeBps > 0) is read
 * from step 7's own receipt, as before. A waived one (0) has no step 7: then no USDC Transfer may leave the Safe from the sale's
 * transaction through the read block (FEE_WAIVED_USDC_OUT). Returns the fee the launch is held to: feeOf(proceeds, feeBps).
 */
export async function readFeeSettled(client: PublicClient, plan: Pick<FeePlan, "feeBps" | "feeTx" | "safe" | "feeWallet">, block: bigint, sale: { proceeds: bigint; blockNumber: bigint; transactionIndex: number }, stated: readonly StatedOut[] = []): Promise<bigint> {
  const fee = feeOf(sale.proceeds, plan.feeBps);
  if (plan.feeBps > 0n) {
    if (stated.length > 0) throw new LaunchRefused("FEE_NOT_PAID", "--ack-usdc-out is for a waived fee only; a paid fee is read from feeTx");
    await readFeePaid(client, plan, block, fee, sale);
    return fee;
  }
  const logs = await readUsdcOut(client, USDC, plan.safe, sale.blockNumber, block);
  checkNoUsdcOut(logs, { safe: plan.safe, usdc: USDC, from: sale, until: { blockNumber: block + 1n, transactionIndex: 0 }, stated });
  return 0n;
}

/** R9-14: what a new symbol must not read as: the old token's symbol, and the module's quote symbols plus the quote's own, read on chain. */
export async function readSymbolContext(client: PublicClient, oldToken: Address, quote: Address, block: bigint): Promise<{ oldSymbol: string; oldName: string; quoteSymbols: string[] }> {
  const sym = (address: Address) => withRetry(() => client.readContract({ address, abi: ERC20, functionName: "symbol", blockNumber: block }));
  const [oldSymbol, oldName, quoteSymbol] = await Promise.all([sym(oldToken), withRetry(() => client.readContract({ address: oldToken, abi: ERC20, functionName: "name", blockNumber: block })), sym(quote)]);
  return { oldSymbol, oldName, quoteSymbols: [...QUOTE_SYMBOLS, quoteSymbol] };
}
