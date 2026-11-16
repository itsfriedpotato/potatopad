/**
 * AA3: the pre-sign check for runbook step 8. It decodes the exact Safe transaction, checks every term against the plan and the
 * read block, then runs it through the Safe's real execTransaction on a local fork. Read-only: every send goes to the local fork.
 *
 *   ARC_RPC_URL=... npx tsx src/check-launch.ts --tx launch.json --plan plan.json [--block N] [--ack-usdc-left <raw>] [--ack-usdc-vs-sale=<signed raw>] [--ack-sale-below-withdrawn <raw>] [--ack-safe-supply-bps N] [--json path]
 *
 * BB2, runbook step 7, before the launch: --fee-expected prints the exact transfer and, with --json, writes it as a flat Safe transaction. --step7 <file> checks a
 * proposed transfer against the plan's fee wallet and the sale's measured proceeds, and simulates it. The bundled sale's signers can't check this, because the
 * batch is signed before the sale measures anything: so it lives here, with the plan file and the sale's own reading. Once it has executed, its hash goes in the plan as feeTx.
 *
 *   ... src/check-launch.ts --fee-expected --plan plan.json [--json fee.json]
 *   ... src/check-launch.ts --step7 fee.json --plan plan.json [--block N] [--ack-usdc-left <raw>] [--ack-sale-below-withdrawn <raw>]
 *
 * --tx is a flat { to, value, data, operation, nonce } or a Safe transaction-builder export with one transaction. --plan is below in README.md.
 *
 * Exit codes: 0 every check passed; 1 bad input or RPC failure; 2 refused, with a named reason; 3 the simulation disagreed.
 * With no ARC_RPC_URL this exits 1: a missing check must not look like a pass.
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { TransactionReceiptNotFoundError, createPublicClient, decodeEventLog, encodeFunctionData, formatUnits, getAddress, http, keccak256, parseAbi, toBytes, type Address, type Hex, type PublicClient } from "viem";
import { execThroughSafe, ForkFailed, startFork, stopFork } from "./fork-sim.js";
import { safeMessage, withRetry } from "./lib.js";
import { openingBuyCurve } from "./launch-curve.js";
import { checkFeeCall, checkFeeTransfer, checkLaunchSimulation, checkLaunchTerms, checkUsdcBeforeFee, decodeLaunchCall, feeFor, feeTransferData, LaunchRefused, LaunchSimFailed, parsePlan, type LaunchPlan, type LaunchStated } from "./check-launch-lib.js";
import { ARC_PORTAL, migrationProblem, migrationSummary } from "./migration-checks.js";
import { modulesLines, ModulesRefused, requireStatedModules } from "./safe-modules.js";
import { checkDevBuySpend, checkOwnLaunch, checkSale, checkUnsoldHeld, LAUNCHED_TOPIC, OwnLaunchRefused, PORTAL_EVENTS, type LaunchLog, type LaunchRecord } from "./own-launch.js";
import { parseSafeTxFile, readSafeTxHash, SAFE_ABI, TxFileRefused } from "./safe-tx.js";
import { checkHoldingsComplete, MIN_SAFE_SUPPLY_BPS, PlanRefused } from "./step10-plan.js";

const MAX_HEAD_AGE_SECONDS = 600n;
/** --block may be this far behind the head: about a minute on Arc. */
const MAX_BLOCKS_BEHIND = 120n;
const PHASE_WITHDRAWN = 2;
const USDC = getAddress("0x3600000000000000000000000000000000000000");
const MIGRATION = parseAbi(["function phase() view returns (uint8)", "function portal() view returns (address)", "function quoteToken() view returns (address)", "function sourcePool() view returns (address)", "function oldToken() view returns (address)", "function withdrawnAmount() view returns (uint256)", "function totalDeposited() view returns (uint256)"]);
const PORTAL = parseAbi([
  "function previewTerms(address,uint16,uint16,uint16[4]) view returns (bytes32 hash, uint256 seedAmountNow, uint16 treasuryBps, uint256 launchFee, uint256 priceUsed)",
  "function predictToken(address,bytes32,string,string) view returns (address)",
  "function quoteRegistry() view returns (address)",
  "function launches(address token) view returns ((address hook, address escrow, address locker, address quote, bytes32 poolId, uint256 positionId, int24 tickStart, int24 tickBond, bool tokenIsToken0))",
]);
const REGISTRY = parseAbi(["function isQuoteSymbol(bytes32) view returns (bool)", "function decimals(address) view returns (uint8)"]);
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function allowance(address,address) view returns (uint256)", "function approve(address,uint256) returns (bool)", "function totalSupply() view returns (uint256)"]);
const HOOK = parseAbi(["function bonded() view returns (bool)"]);
const POOL_TOKEN0 = parseAbi(["function token0() view returns (address)"]);

const logsOf = (logs: ReadonlyArray<{ address: Address; topics: readonly Hex[]; data: Hex; logIndex: number }>): LaunchLog[] => logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data, logIndex: l.logIndex }));

/** The sale's own Swap log, read the way plan-step10 will read it at step 9. Returns what it paid the Safe, and where it sits on the chain. */
async function readSale(client: PublicClient, plan: LaunchPlan, block: bigint, sale: { sourcePool: Address; oldToken: Address; quoteToken: Address; withdrawn: bigint; deposited: bigint; ackSold?: bigint }): Promise<{ proceeds: bigint; blockNumber: bigint; transactionIndex: number }> {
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
async function readFeePaid(client: PublicClient, plan: LaunchPlan, block: bigint, fee: bigint, sale: { blockNumber: bigint; transactionIndex: number }): Promise<void> {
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
  checkFeeTransfer({ hash, status: receipt.status, blockNumber: receipt.blockNumber, transactionIndex: receipt.transactionIndex, logs: logsOf(receipt.logs) }, { safe: plan.safe, feeWallet: plan.feeWallet, usdc: USDC, fee, sale, readBlock: block });
}

async function main(): Promise<number> {
  // Before parsing, so that a refused flag can't leave an older pass behind.
  process.argv.forEach((arg, i) => {
    const path = arg === "--json" ? process.argv[i + 1] : arg.startsWith("--json=") ? arg.slice("--json=".length) : undefined;
    if (path) rmSync(path, { force: true });
  });
  const { values } = parseArgs({ options: { tx: { type: "string" }, step7: { type: "string" }, "fee-expected": { type: "boolean" }, plan: { type: "string" }, block: { type: "string" }, "ack-usdc-left": { type: "string" }, "ack-usdc-vs-sale": { type: "string" }, "ack-sale-below-withdrawn": { type: "string" }, "ack-safe-supply-bps": { type: "string" }, json: { type: "string" } } });
  const url = process.env.ARC_RPC_URL;
  if (!url) throw new Error("ARC_RPC_URL is not set, so nothing was checked. Do not sign");
  if (!values.plan) throw new Error("--plan is required");
  if ([values.tx !== undefined, values.step7 !== undefined, values["fee-expected"] === true].filter(Boolean).length !== 1) throw new Error("exactly one of --tx, --step7 and --fee-expected is required");
  if (values.block !== undefined && !/^\d+$/.test(values.block)) throw new Error("--block must be digits only");
  const leftText = values["ack-usdc-left"];
  if (leftText !== undefined && !/^\d+$/.test(leftText)) throw new Error("--ack-usdc-left must be whole raw USDC, digits only");
  const saleText = values["ack-usdc-vs-sale"];
  if (saleText !== undefined && !/^-?\d+$/.test(saleText)) throw new Error("--ack-usdc-vs-sale must be a whole signed number of raw USDC. Write a negative one as --ack-usdc-vs-sale=-5");
  for (const name of ["ack-sale-below-withdrawn", "ack-safe-supply-bps"] as const) if (values[name] !== undefined && !/^\d+$/.test(values[name]!)) throw new Error(`--${name} must be digits only`);
  const ackSold = values["ack-sale-below-withdrawn"] === undefined ? undefined : BigInt(values["ack-sale-below-withdrawn"]);
  const ackSupply = values["ack-safe-supply-bps"] === undefined ? undefined : BigInt(values["ack-safe-supply-bps"]);
  const stated: LaunchStated = { usdcLeft: leftText === undefined ? undefined : BigInt(leftText), usdcVsSale: saleText === undefined ? undefined : BigInt(saleText) };
  const plan = parsePlan(readFileSync(values.plan, "utf8"));

  const client = createPublicClient({ transport: http(url, { retryCount: 0, timeout: 60_000 }) }) as PublicClient;
  const chainId = await withRetry(() => client.getChainId());
  if (chainId !== 5042) throw new Error(`chain id ${chainId} is not Arc mainnet 5042`);
  const head = await withRetry(() => client.getBlock());
  const headAge = BigInt(Math.floor(Date.now() / 1000)) - head.timestamp;
  if (headAge > MAX_HEAD_AGE_SECONDS) throw new LaunchRefused("MIGRATION", `STALE_HEAD: the endpoint's head is ${headAge} seconds old, so this isn't the current block`);
  const block = values.block === undefined ? head.number : BigInt(values.block);
  if (block > head.number) throw new Error(`block ${block} is beyond the head ${head.number}`);
  if (head.number - block > MAX_BLOCKS_BEHIND) throw new LaunchRefused("MIGRATION", `STALE_READ: block ${block} is ${head.number - block} behind the head, and the limit is ${MAX_BLOCKS_BEHIND}`);
  const readBlock = block === head.number ? head : await withRetry(() => client.getBlock({ blockNumber: block }));

  const problem = await migrationProblem({ client, chainId, block, migration: plan.migration, deployTx: plan.migrationDeployTx, safe: plan.safe, portal: plan.portal });
  if (problem) throw new LaunchRefused("MIGRATION", problem);
  const m = <T>(functionName: string) => withRetry(() => client.readContract({ address: plan.migration, abi: MIGRATION, functionName: functionName as never, blockNumber: block }) as Promise<T>);
  const [phase, migrationPortal, quoteToken, sourcePool, oldToken, withdrawn, deposited] = await Promise.all([m<number>("phase"), m<Address>("portal"), m<Address>("quoteToken"), m<Address>("sourcePool"), m<Address>("oldToken"), m<bigint>("withdrawnAmount"), m<bigint>("totalDeposited")]);
  if (phase !== PHASE_WITHDRAWN) throw new LaunchRefused("WRONG_PHASE", `the migration is in phase ${phase}. The launch comes after the withdrawal and the sale, in Withdrawn (${PHASE_WITHDRAWN}), and plan-step10 would refuse an earlier one for good`);
  if (getAddress(quoteToken) !== USDC) throw new LaunchRefused("MIGRATION", `the migration's quote token is ${quoteToken}, not USDC`);

  const safeRead = async <T>(functionName: "getThreshold" | "nonce") => (await withRetry(() => client.readContract({ address: plan.safe, abi: SAFE_ABI, functionName, blockNumber: block }))) as T;
  const threshold = await safeRead<bigint>("getThreshold").catch(() => 0n);
  if (threshold === 0n) throw new LaunchRefused("NOT_A_SAFE", `${plan.safe} doesn't answer getThreshold, so it isn't a Safe`);
  const liveModules = await requireStatedModules(client, plan.safe, plan.allowedModules, block);
  for (const l of modulesLines(plan.safe, liveModules)) console.log(l);
  const safeNonce = await safeRead<bigint>("nonce");
  const usdcAt = (who: Address) => withRetry(() => client.readContract({ address: USDC, abi: ERC20, functionName: "balanceOf", args: [who], blockNumber: block }));

  // ---- step 7, before the launch
  if (values.tx === undefined) {
    if (plan.feeTx !== null) throw new LaunchRefused("FEE_TX_RECORDED", `the plan already names ${plan.feeTx} as the fee. Paying it twice would come out of the dev buy`);
    if (stated.usdcVsSale !== undefined || ackSupply !== undefined) throw new Error("--ack-usdc-vs-sale and --ack-safe-supply-bps are about the launch, not step 7");
    const sale = await readSale(client, plan, block, { sourcePool, oldToken, quoteToken, withdrawn, deposited, ackSold });
    const fee = feeFor(sale.proceeds);
    const expected = feeTransferData(plan.feeWallet, fee);
    const before = await usdcAt(plan.safe);
    checkUsdcBeforeFee({ safeUsdc: before, proceeds: sale.proceeds, usdcLeft: stated.usdcLeft });
    const money = (raw: bigint) => `${formatUnits(raw, 6)} USDC (${raw} raw)`;
    console.log(`CHECK-LAUNCH, STEP 7, chain ${chainId}, block ${block}${block === head.number ? " (head)" : ` (${head.number - block} blocks behind the head ${head.number})`}.`);
    for (const line of await migrationSummary({ client, chainId, block, migration: plan.migration })) console.log(line);
    console.log(`\nWHAT THE FEE MUST BE. Check the wallet against O3 yourself: this tool only compares it to the plan.`);
    console.log(`  1. The sale ${plan.saleTx} paid ${money(sale.proceeds)}.`);
    console.log(`  2. The fee is floor(proceeds * 250 / 10000) = ${money(fee)}, rounded down, so the rounding stays with the dev buy.`);
    console.log(`  3. It goes to the plan's fee wallet ${plan.feeWallet}, as USDC.transfer, from the Safe ${plan.safe}, with no native value.`);
    if (stated.usdcLeft !== undefined) console.log(`STATED BY HAND: --ack-usdc-left ${stated.usdcLeft}: the Safe holds that beyond the sale. Be sure of it.`);
    console.log(`\n  to ${USDC}, value 0, operation 0\n  data ${expected}`);
    if (values["fee-expected"]) {
      if (values.json) writeFileSync(values.json, `${JSON.stringify({ to: USDC, value: "0", data: expected, operation: 0, nonce: safeNonce.toString() }, null, 2)}\n`);
      console.log(`\nNOT CHECKED YET. Each signer runs --step7 on the transaction that will really be signed.`);
      return 0;
    }
    const tx = parseSafeTxFile(readFileSync(values.step7!, "utf8"), { chainId, safe: plan.safe });
    checkFeeCall(tx, { usdc: USDC, feeWallet: plan.feeWallet, fee, safeNonce });
    const fork = await startFork(url, block, chainId);
    const forkUsdc = (who: Address) => fork.client.readContract({ address: USDC, abi: ERC20, functionName: "balanceOf", args: [who] });
    const walletBefore = await forkUsdc(plan.feeWallet);
    const execution = await execThroughSafe(fork.rpc, fork.client, plan.safe, tx);
    if (execution.receipt.status !== "success") throw new LaunchSimFailed("SIM_REVERTED", `the transfer reverted on the fork, in the Safe's real execTransaction (gas used ${execution.receipt.gasUsed}). Do not sign`);
    try {
      checkFeeTransfer({ hash: execution.receipt.transactionHash, status: execution.receipt.status, blockNumber: execution.receipt.blockNumber, transactionIndex: execution.receipt.transactionIndex, logs: logsOf(execution.receipt.logs) }, { safe: plan.safe, feeWallet: plan.feeWallet, usdc: USDC, fee, sale, readBlock: execution.receipt.blockNumber });
    } catch (error) {
      throw new LaunchSimFailed("SIM_FEE", `the launch check would refuse this transaction as the fee: ${(error as Error).message}`);
    }
    const safeAfter = await forkUsdc(plan.safe);
    if (before - safeAfter !== fee) throw new LaunchSimFailed("SIM_FEE", `the Safe lost ${before - safeAfter} raw USDC, and the fee is ${fee}`);
    // An owner that sends the transaction pays gas in USDC on Arc, so its balance can't be compared on the fork. The Transfer log above still names it.
    const walletNote = execution.from === plan.feeWallet ? "the fee wallet is the owner sending this on the fork, so its balance isn't compared" : `the fee wallet gained exactly the fee`;
    if (execution.from !== plan.feeWallet && (await forkUsdc(plan.feeWallet)) - walletBefore !== fee) throw new LaunchSimFailed("SIM_FEE", `the fee wallet gained ${(await forkUsdc(plan.feeWallet)) - walletBefore} raw USDC, and the fee is ${fee}`);
    const safeTxHash = await readSafeTxHash(client, plan.safe, tx, tx.nonce ?? safeNonce, block);
    console.log(`\nSIMULATED through the Safe's real execTransaction on a local fork at block ${block}, ${execution.signers.length} of its owners approving, gas ${execution.receipt.gasUsed}:`);
    console.log(`  ok one USDC Transfer left the Safe, to the plan's fee wallet, for exactly ${fee} raw, and the Safe logged ExecutionSuccess`);
    console.log(`  ok the Safe lost exactly the fee, and ${walletNote}`);
    console.log(`  ok the Safe ends with ${safeAfter} raw USDC: the sale less the fee${stated.usdcLeft === undefined ? "" : ", plus what was stated"}`);
    console.log(`\nSAFE TRANSACTION. Nothing has been sent. It has its own nonce and its own signatures, so sign it privately. Once it's executed, put its hash in the plan as feeTx.`);
    console.log(`  safeTxHash ${safeTxHash} at nonce ${tx.nonce ?? safeNonce}. Compare this with what your wallet shows before you sign.`);
    if (values.json) writeFileSync(values.json, `${JSON.stringify({ ok: true, step: 7, readAt: new Date().toISOString(), chainId, block: block.toString(), safe: plan.safe, feeWallet: plan.feeWallet, proceeds: sale.proceeds.toString(), fee: fee.toString(), safeTxHash, nonce: (tx.nonce ?? safeNonce).toString(), statedByHand: { usdcLeft: leftText ?? null, saleBelowWithdrawn: ackSold?.toString() ?? null } }, null, 2)}\n`);
    console.log(`\nCHECK-LAUNCH STEP 7 OK.`);
    return 0;
  }

  const tx = parseSafeTxFile(readFileSync(values.tx, "utf8"), { chainId, safe: plan.safe });
  const p = decodeLaunchCall(tx, { planPortal: plan.portal, migrationPortal, pin: ARC_PORTAL, usdc: USDC, safeNonce });
  const portal = tx.to;
  const pr = <T>(functionName: string, args: readonly unknown[]) => withRetry(() => client.readContract({ address: portal, abi: PORTAL, functionName: functionName as never, args: args as never, blockNumber: block }) as Promise<T>);
  const usdcRead = <T>(functionName: string, args: readonly unknown[]) => withRetry(() => client.readContract({ address: USDC, abi: ERC20, functionName: functionName as never, args: args as never, blockNumber: block }) as Promise<T>);
  const [terms, safeUsdc, allowance, registry, token] = await Promise.all([pr<readonly [Hex, bigint, number, bigint, bigint]>("previewTerms", [p.quote, p.buyTaxBps, p.sellTaxBps, p.alloc]), usdcRead<bigint>("balanceOf", [plan.safe]), usdcRead<bigint>("allowance", [plan.safe, portal]), pr<Address>("quoteRegistry", []), pr<Address>("predictToken", [plan.safe, p.tokenSalt, p.name, p.symbol])]);
  const [termsHash, seed, treasuryBps, launchFee, priceUsed] = terms;
  const reg = <T>(functionName: string, args: readonly unknown[]) => withRetry(() => client.readContract({ address: registry, abi: REGISTRY, functionName: functionName as never, args: args as never, blockNumber: block }) as Promise<T>);
  const [isQuoteSymbol, decimals] = await Promise.all([reg<boolean>("isQuoteSymbol", [keccak256(toBytes(p.symbol))]), reg<number>("decimals", [USDC])]);
  const sale = await readSale(client, plan, block, { sourcePool, oldToken, quoteToken, withdrawn, deposited, ackSold });
  const saleProceeds = sale.proceeds;
  const feePaid = feeFor(saleProceeds);
  await readFeePaid(client, plan, block, feePaid, sale);

  const curve = openingBuyCurve({ token, quote: USDC, priceUsd: priceUsed, decimals, seed, openingBuy: p.openingBuyQuote, buyTaxBps: p.buyTaxBps });
  const math = checkLaunchTerms(p, plan, { safe: plan.safe, priceUsd: priceUsed, safeUsdc, allowance, seed, launchFee, termsHash, isQuoteSymbol, blockTimestamp: readBlock.timestamp, saleProceeds, curveTokensOut: curve.tokensOut, curveUnfilled: curve.unfilled }, stated);

  // ---- the exact transaction, from the Safe, at the read block
  const fork = await startFork(url, block, chainId);
  const execution = await execThroughSafe(fork.rpc, fork.client, plan.safe, tx);
  const { receipt } = execution;
  if (receipt.status !== "success") throw new LaunchSimFailed("SIM_REVERTED", `the launch reverted on the fork, in the Safe's real execTransaction (gas used ${receipt.gasUsed}). Do not sign`);
  const fromSafe = receipt.logs.filter((l) => getAddress(l.address) === plan.safe);
  const failure = fromSafe.find((l) => l.topics[0] === keccak256(toBytes("ExecutionFailure(bytes32,uint256)")));
  if (failure) throw new LaunchSimFailed("SIM_SAFE_FAILED", "the Safe logged ExecutionFailure: the outer call succeeded, and the launch inside it failed");
  const launchLogs = receipt.logs.filter((l) => getAddress(l.address) === portal && l.topics[0] === LAUNCHED_TOPIC);
  if (launchLogs.length !== 1) throw new LaunchSimFailed("SIM_NOT_ONE_LAUNCH", `the transaction emitted ${launchLogs.length} Launched events from the Portal`);
  const launched = decodeEventLog({ abi: PORTAL_EVENTS, eventName: "Launched", topics: launchLogs[0].topics as [Hex, ...Hex[]], data: launchLogs[0].data, strict: true }).args;
  const simToken = getAddress(launched.token);
  const record = await fork.client.readContract({ address: portal, abi: PORTAL, functionName: "launches", args: [simToken] });
  const simPhase = await fork.client.readContract({ address: plan.migration, abi: MIGRATION, functionName: "phase" });
  const mined = await fork.client.getBlock({ blockNumber: receipt.blockNumber });
  const evidence = checkOwnLaunch({ tx: { hash: receipt.transactionHash, status: receipt.status, blockNumber: receipt.blockNumber, timestamp: mined.timestamp, from: execution.from, to: plan.safe, input: execution.input, logs: logsOf(receipt.logs) }, owner: plan.safe, portal, quoteToken: USDC, newToken: simToken, record: record as LaunchRecord, phaseAtLaunchBlock: simPhase });
  if (simToken !== getAddress(token)) throw new LaunchSimFailed("SIM_HOLDINGS", `the launch created ${simToken}, and predictToken said ${token}`);
  const tok = <T>(functionName: string, args: readonly unknown[] = []) => fork.client.readContract({ address: simToken, abi: ERC20, functionName: functionName as never, args: args as never }) as Promise<T>;
  const [tokensHeld, supply, usdcAfter, bonded, allowanceAfter] = await Promise.all([tok<bigint>("balanceOf", [plan.safe]), tok<bigint>("totalSupply"), fork.client.readContract({ address: USDC, abi: ERC20, functionName: "balanceOf", args: [plan.safe] }), fork.client.readContract({ address: evidence.hook, abi: HOOK, functionName: "bonded" }), fork.client.readContract({ address: USDC, abi: ERC20, functionName: "allowance", args: [plan.safe, portal] })]);
  checkLaunchSimulation({ launcher: evidence.launcher, creator: evidence.creator, recipient: evidence.openingBuy.recipient, tokensOut: evidence.openingBuy.tokensOut, usdcAfter, tokensHeld, bonded }, { safe: plan.safe, payoutWallet: plan.payoutWallet, minTokensOut: p.minTokensOut, curveTokensOut: curve.tokensOut, dust: math.left });
  // What step 9 will hold this launch to, so that a pass here can't become a refusal there for good.
  if (stated.usdcVsSale === undefined) checkDevBuySpend(saleProceeds, evidence.spent, undefined);
  const shareBps = (tokensHeld * 10_000n) / supply;
  if (ackSupply === undefined && shareBps < MIN_SAFE_SUPPLY_BPS) throw new PlanRefused(`the Safe would hold ${shareBps} bps of the new token's supply, below ${MIN_SAFE_SUPPLY_BPS}. Low turnout does this honestly: PRD section 1 has no minimum. If this is really all of it, state it with --ack-safe-supply-bps ${shareBps}, here and at plan-step10`);
  const supplyBps = checkHoldingsComplete(tokensHeld, supply, ackSupply);
  const safeTxHash = await readSafeTxHash(client, plan.safe, tx, tx.nonce ?? safeNonce, block);

  // ---- the summary
  const usd = (raw: bigint) => `${formatUnits(raw, 6)} USDC`;
  const tokens = (raw: bigint) => `${formatUnits(raw, 18)} ${p.symbol}`;
  const hours = (s: bigint) => `${(Number(s) / 3600).toFixed(1)} hours`;
  console.log(`CHECK-LAUNCH, chain ${chainId}, block ${block}${block === head.number ? " (head)" : ` (${head.number - block} blocks behind the head ${head.number})`}, ${tx.form} file.`);
  for (const line of await migrationSummary({ client, chainId, block, migration: plan.migration })) console.log(line);
  console.log(`\nWHAT YOU ARE SIGNING. Read each line against the plan.`);
  console.log(`  1. The Safe ${plan.safe} calls launch on the Portal ${portal}, with a CALL and no native value. Safe nonce ${tx.nonce ?? `${safeNonce} (the file names none: this is the Safe's current one)`}. No gas refund.`);
  console.log(`  2. It creates a new token, ${JSON.stringify(p.name)}, symbol ${JSON.stringify(p.symbol)}, at ${simToken}. Quote: USDC ${USDC}.`);
  console.log(`  3. The whole buy goes in: ${usd(p.openingBuyQuote)} as the opening buy, ${usd(seed)} seed, ${usd(launchFee)} launch fee. That is ${usd(math.spent)} of the ${usd(safeUsdc)} the Safe holds, so ${usd(math.left)} is left.`);
  console.log(`     The sale paid ${usd(saleProceeds)}. After the 2.5% fee that's ${usd(math.saleAfterFee)}, and the launch spends ${math.saleDifference} raw from that, within $1 unless stated.`);
  console.log(`     The 2.5% left the Safe in ${plan.feeTx}: exactly ${usd(feePaid)} to the plan's fee wallet ${plan.feeWallet}. Check that wallet against O3 yourself.`);
  console.log(`  4. The tokens go to the Safe, the launcher and the opening buy's recipient: ${tokens(evidence.openingBuy.tokensOut)}, ${Number(supplyBps) / 100}% of supply. No dev lock.`);
  console.log(`  5. Protection: minTokensOut ${p.minTokensOut}. The math:`);
  console.log(`       pool opens at tick ${curve.tickStart} (bond tick ${curve.tickBond}), price from the Portal's $${formatUnits(priceUsed, 18)} per USDC; the seed buys ${curve.seedTokens} tokens`);
  console.log(`       opening buy ${p.openingBuyQuote} less ${p.buyTaxBps} bps buy tax ${curve.tax} = ${curve.netIn} into the curve, which pays ${curve.tokensOut} tokens`);
  console.log(`       least allowed = ceil(${curve.tokensOut} * (10000 - ${plan.slippageMarginBps}) / 10000) = ${math.minAllowed}. The real pool on the fork paid ${evidence.openingBuy.tokensOut}, the same to the raw unit.`);
  console.log(`  6. Taxes ${p.buyTaxBps} and ${p.sellTaxBps} bps. Lanes: creator ${p.alloc[0]}, burn ${p.alloc[1]}, dividends ${p.alloc[2]}, liquidity ${p.alloc[3]}. The treasury takes ${treasuryBps} bps of every fee first, frozen for this token by the launch.`);
  console.log(`  7. Creator of record and fee payout: ${p.payout.wallet}, the plan's KAIRO team wallet, for good (Z1). Check that address with the team yourself.`);
  console.log(`  8. Terms hash ${p.expectedTermsHash}, equal to previewTerms at this block. If any fee, share or price source changes before this lands, the launch reverts and nothing is lost.`);
  console.log(`  9. Limits: maxSeedQuote ${p.maxSeedQuote} (the seed is ${seed}), maxLaunchFee ${p.maxLaunchFee} (the fee is ${launchFee}). Deadline ${p.deadline}, ${hours(p.deadline - readBlock.timestamp)} after this block. It stays executable until then: don't leave it signed.`);
  console.log(` 10. Snipe list: ${p.snipeList.length === 0 ? "empty" : p.snipeList.join(", ")}.`);
  if (allowance !== math.spent) console.log(`     The Safe approved ${allowance} raw USDC, and ${allowanceAfter} stays approved to the Portal afterwards.`);
  if (stated.usdcLeft !== undefined) console.log(`STATED BY HAND: --ack-usdc-left ${stated.usdcLeft}. Be sure of it.`);
  if (stated.usdcVsSale !== undefined) console.log(`STATED BY HAND: --ack-usdc-vs-sale=${stated.usdcVsSale}. Be sure of it. plan-step10 may need its own statement at step 9.`);
  if (ackSold !== undefined) console.log(`STATED BY HAND: --ack-sale-below-withdrawn ${ackSold}: that much of the withdrawn KAIRO wasn't sold. plan-step10 needs the same at step 9.`);
  if (ackSupply !== undefined) console.log(`STATED BY HAND: --ack-safe-supply-bps ${ackSupply}: the Safe holds that share of the supply. plan-step10 needs the same at step 9.`);
  console.log(`\nSIMULATED through the Safe's real execTransaction on a local fork at block ${block}, ${execution.signers.length} of its owners approving, gas ${receipt.gasUsed}:`);
  console.log(`  ok launch succeeded, the Safe logged ExecutionSuccess`);
  console.log(`  ok Launched.launcher == the Safe, the creator is ${evidence.creator}`);
  console.log(`  ok OpeningBuy recipient == the Safe, output ${evidence.openingBuy.tokensOut} >= minTokensOut ${p.minTokensOut}, and equal to the curve's math`);
  console.log(`  ok the Safe ends with ${usdcAfter} raw USDC, which is the dust stated: ${math.left}`);
  console.log(`  ok the bonded flag isn't latched`);
  console.log(`  ok the own-launch check passes on this transaction, as plan-step10 will read it at step 9${stated.usdcVsSale === undefined ? ", and the dev buy matches the sale" : ". The dev buy wasn't compared to the sale: that was stated by hand"}`);
  console.log(`\nSAFE TRANSACTION. Nothing has been sent. Re-run this at the block you sign.`);
  console.log(`  to ${tx.to}, value 0, operation 0, safeTxGas ${tx.safeTxGas}`);
  console.log(`  data ${tx.data}`);
  console.log(`  safeTxHash ${safeTxHash} at nonce ${tx.nonce ?? safeNonce}. Compare this with what your wallet shows before you sign.`);
  if (values.json) writeFileSync(values.json, `${JSON.stringify({ ok: true, readAt: new Date().toISOString(), chainId, block: block.toString(), safe: plan.safe, portal, migration: plan.migration, token: simToken, safeTxHash, nonce: (tx.nonce ?? safeNonce).toString(), openingBuyQuote: p.openingBuyQuote.toString(), spent: math.spent.toString(), minTokensOut: p.minTokensOut.toString(), curveTokensOut: curve.tokensOut.toString(), simulatedTokensOut: evidence.openingBuy.tokensOut.toString(), feeWallet: plan.feeWallet, feeTx: plan.feeTx, fee: feePaid.toString(), statedByHand: { usdcLeft: leftText ?? null, usdcVsSale: saleText ?? null, saleBelowWithdrawn: ackSold?.toString() ?? null, safeSupplyBps: ackSupply?.toString() ?? null } }, null, 2)}\n`);
  console.log(`\nCHECK-LAUNCH OK.`);
  return 0;
}

main()
  .then(
    (code) => code,
    (error) => {
      if (error instanceof LaunchRefused || error instanceof ModulesRefused || error instanceof TxFileRefused || error instanceof PlanRefused) {
        console.error(`REFUSED: ${safeMessage(error)}`);
        return 2;
      }
      if (error instanceof LaunchSimFailed || error instanceof ForkFailed) {
        console.error(`SIMULATION: ${safeMessage(error)}`);
        return 3;
      }
      console.error(`ERROR: ${safeMessage(error)}`);
      return 1;
    },
  )
  .then((code) => {
    stopFork();
    process.exit(code);
  });
