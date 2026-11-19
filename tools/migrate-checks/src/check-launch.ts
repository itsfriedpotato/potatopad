/**
 * AA3: the pre-sign check for runbook step 8. It decodes the exact Safe transaction, checks every term against the plan and the
 * read block, then runs it through the Safe's real execTransaction on a local fork. Read-only: every send goes to the local fork.
 *
 *   ARC_RPC_URL=... npx tsx src/check-launch.ts --tx launch.json --plan plan.json [--block N] [--safe-tx-gas N] [--ack-old-symbol] [--ack-usdc-left <raw>] [--ack-usdc-vs-sale=<signed raw>] [--ack-sale-below-withdrawn <raw>] [--ack-safe-supply-bps N] [--json path]
 *
 * R9-03: build-launch writes launch.json. R9-09: the launch carries safeTxGas, about 1.2x the gas build-launch measured on a fork;
 * --tx re-measures on its own fork and refuses one under 1.1x that, or 0, or one that doesn't fit Arc's cap. A flat file carries it;
 * a transaction-builder export can't, so pass it as --safe-tx-gas (what the Safe app's advanced parameters must say). Once signed,
 * an ExecutionFailure receipt means the launch failed inside and used the nonce: everyone re-signs.
 *
 * R9-10, step 8's approval, its own Safe transaction just before the launch: --approve <file> requires USDC.approve(the Portal,
 * exactly what the launch will spend), checks it like the others and simulates it. --tx then refuses any other allowance.
 *
 *   ... src/check-launch.ts --approve approve.json --plan plan.json [--block N] [--ack-usdc-left <raw>] [--ack-usdc-vs-sale=<signed raw>] [--ack-sale-below-withdrawn <raw>]
 *
 * BB2, runbook step 7, before the launch: --fee-expected prints the exact transfer and, with --json, writes it as a flat Safe transaction. --step7 <file> checks a
 * proposed transfer against the plan's fee wallet and the sale's measured proceeds, and simulates it. The bundled sale's signers can't check this, because the
 * batch is signed before the sale measures anything: so it lives here, with the plan file and the sale's own reading. Once it has executed, its hash goes in the plan as feeTx.
 *
 *   ... src/check-launch.ts --fee-expected --plan plan.json [--json fee.json]
 *   ... src/check-launch.ts --step7 fee.json --plan plan.json [--block N] [--ack-usdc-left <raw>] [--ack-sale-below-withdrawn <raw>]
 *
 * --tx, --approve and --step7 take a flat { to, value, data, operation, nonce, safeTxGas } or a Safe transaction-builder export with one
 * transaction. --plan is below in README.md. R9-05: --fee-expected and --step7 accept a plan without name, symbol and payoutWallet;
 * --approve and --tx need all of it, and repeat the fee wallet's checks against the payout wallet.
 *
 * HH1 (PRD v2.1): the fee is the plan's required feeBps, 0 to 500 (src/fee.ts). Every mode prints it on its own line. With feeBps 0
 * the fee is waived: --fee-expected and --step7 refuse FEE_WAIVED (there is no step 7), and --approve and --tx refuse any USDC
 * Transfer out of the Safe from the sale's transaction through the read block (FEE_WAIVED_USDC_OUT); the launch spends all the sale paid.
 *
 * Exit codes: 0 every check passed; 1 bad input or RPC failure; 2 refused, with a named reason; 3 the simulation disagreed.
 * With no ARC_RPC_URL this exits 1: a missing check must not look like a pass.
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createPublicClient, decodeEventLog, formatUnits, getAddress, http, keccak256, parseAbi, toBytes, type Address, type Hex, type PublicClient } from "viem";
import { execThroughSafe, ForkFailed, measureThroughSafe, startFork, stopFork } from "./fork-sim.js";
import { safeMessage, withRetry } from "./lib.js";
import { openingBuyCurve } from "./launch-curve.js";
import { approveSpend, checkApproveCall, checkFeeCall, checkFeeTransfer, checkLaunchSimulation, checkLaunchSymbol, checkLaunchTerms, checkUsdcBeforeFee, decodeLaunchCall, feeTransferData, LaunchRefused, LaunchSimFailed, parseFeePlan, parsePlan, type FeePlan, type LaunchPlan, type LaunchStated } from "./check-launch-lib.js";
import { checkAnnouncedFee, FeeRefused, feeLine, feeOf, feePercent, parseUsdcOutAck, requirePaidFee, type StatedOut } from "./fee.js";
import { logsOf, readFeeSettled, readSale, readSymbolContext } from "./launch-reads.js";
import { ARC_PORTAL, migrationProblem, migrationSummary } from "./migration-checks.js";
import { modulesLines, ModulesRefused, requireStatedModules } from "./safe-modules.js";
import { checkDevBuySpend, checkOwnLaunch, LAUNCHED_TOPIC, OwnLaunchRefused, PORTAL_EVENTS, type LaunchRecord } from "./own-launch.js";
import { ARC_TX_GAS_CAP, parseSafeTxFile, readSafeTxHash, SAFE_ABI, safeExecutionOutcome, safeTxGasProblem, TxFileRefused, type SafeTx } from "./safe-tx.js";
import { checkHoldingsComplete, MIN_SAFE_SUPPLY_BPS, PlanRefused } from "./step10-plan.js";

/** R9-18: the head must be at most a minute old, as --block may lag it by about a minute. */
const MAX_HEAD_AGE_SECONDS = 60n;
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

async function main(): Promise<number> {
  // Before parsing, so that a refused flag can't leave an older pass behind.
  process.argv.forEach((arg, i) => {
    const path = arg === "--json" ? process.argv[i + 1] : arg.startsWith("--json=") ? arg.slice("--json=".length) : undefined;
    if (path) rmSync(path, { force: true });
  });
  const { values } = parseArgs({ options: { tx: { type: "string" }, approve: { type: "string" }, step7: { type: "string" }, "fee-expected": { type: "boolean" }, plan: { type: "string" }, block: { type: "string" }, "safe-tx-gas": { type: "string" }, "ack-old-symbol": { type: "boolean" }, "ack-usdc-left": { type: "string" }, "ack-usdc-vs-sale": { type: "string" }, "ack-sale-below-withdrawn": { type: "string" }, "ack-safe-supply-bps": { type: "string" }, json: { type: "string" }, "announced-fee-bps": { type: "string" }, "ack-usdc-out": { type: "string", multiple: true } } });
  const url = process.env.ARC_RPC_URL;
  if (!url) throw new Error("ARC_RPC_URL is not set, so nothing was checked. Do not sign");
  if (!values.plan) throw new Error("--plan is required");
  if ([values.tx !== undefined, values.approve !== undefined, values.step7 !== undefined, values["fee-expected"] === true].filter(Boolean).length !== 1) throw new Error("exactly one of --tx, --approve, --step7 and --fee-expected is required");
  if (values["ack-old-symbol"] && values.tx === undefined && values.approve === undefined) throw new Error("--ack-old-symbol is about step 8's symbol (--approve, --tx), not step 7");
  if (values["safe-tx-gas"] !== undefined && (values.tx === undefined || !/^\d+$/.test(values["safe-tx-gas"]))) throw new Error("--safe-tx-gas is the launch's (--tx), in digits: the fee and the approval keep 0");
  if (values.block !== undefined && !/^\d+$/.test(values.block)) throw new Error("--block must be digits only");
  const leftText = values["ack-usdc-left"];
  if (leftText !== undefined && !/^\d+$/.test(leftText)) throw new Error("--ack-usdc-left must be whole raw USDC, digits only");
  const saleText = values["ack-usdc-vs-sale"];
  if (saleText !== undefined && !/^-?\d+$/.test(saleText)) throw new Error("--ack-usdc-vs-sale must be a whole number of raw USDC: money in the Safe beyond the sale. A negative difference (money gone) is refused whatever is stated (M1.11 tools audit round 2, M-1)");
  for (const name of ["ack-sale-below-withdrawn", "ack-safe-supply-bps"] as const) if (values[name] !== undefined && !/^\d+$/.test(values[name]!)) throw new Error(`--${name} must be digits only`);
  const ackSold = values["ack-sale-below-withdrawn"] === undefined ? undefined : BigInt(values["ack-sale-below-withdrawn"]);
  const ackSupply = values["ack-safe-supply-bps"] === undefined ? undefined : BigInt(values["ack-safe-supply-bps"]);
  const stated: LaunchStated = { usdcLeft: leftText === undefined ? undefined : BigInt(leftText), usdcVsSale: saleText === undefined ? undefined : BigInt(saleText) };
  // R9-05: step 7 runs before the name, symbol and payout wallet need to be settled; step 8 needs them all.
  const step8 = values.tx !== undefined || values.approve !== undefined;
  const planText = readFileSync(values.plan, "utf8");
  const plan: FeePlan = step8 ? parsePlan(planText) : parseFeePlan(planText);
  // HH1: a waived fee has no step 7. Refused before anything is read.
  // Tools audit round 1, M-2: the fee holders were told, typed from the announcement, must be the plan's. Round 3 (Info): checked before
  // FEE_WAIVED, so a plan edited from a paid announcement to 0 is FEE_CHANGED, not "go to step 8".
  checkAnnouncedFee(plan.feeBps, values["announced-fee-bps"]);
  const paid = step8 ? null : requirePaidFee(plan);
  // Round 1, M-1: a waived fee's known USDC transfers out of the Safe, each stated exactly (the Safe must still hold the whole sale).
  const statedOut: StatedOut[] = (values["ack-usdc-out"] ?? []).map(parseUsdcOutAck);
  if (statedOut.length > 0 && (!step8 || plan.feeBps !== 0n)) throw new FeeRefused("FEE_WAIVED_USDC_OUT", "--ack-usdc-out states USDC that left the Safe under a waived fee (feeBps 0), at step 8 or 9 only. A paid fee is read from feeTx");
  for (const o of statedOut) console.log(`STATED BY HAND: --ack-usdc-out ${o.transactionHash}:${o.amount}: that USDC left the Safe after the sale, and the Safe must hold the whole sale again. Be sure of it.`);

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
  console.log(feeLine(plan));
  const safeNonce = await safeRead<bigint>("nonce");
  const usdcAt = (who: Address) => withRetry(() => client.readContract({ address: USDC, abi: ERC20, functionName: "balanceOf", args: [who], blockNumber: block }));

  // ---- step 7, before the launch
  if (paid !== null) {
    if (plan.feeTx !== null) throw new LaunchRefused("FEE_TX_RECORDED", `the plan already names ${plan.feeTx} as the fee. Paying it twice would come out of the dev buy`);
    if (stated.usdcVsSale !== undefined || ackSupply !== undefined) throw new Error("--ack-usdc-vs-sale and --ack-safe-supply-bps are about the launch, not step 7");
    const sale = await readSale(client, plan, block, { sourcePool, oldToken, quoteToken, withdrawn, deposited, ackSold });
    const fee = feeOf(sale.proceeds, paid.feeBps);
    const expected = feeTransferData(paid.feeWallet, fee);
    const before = await usdcAt(plan.safe);
    checkUsdcBeforeFee({ safeUsdc: before, proceeds: sale.proceeds, usdcLeft: stated.usdcLeft });
    const money = (raw: bigint) => `${formatUnits(raw, 6)} USDC (${raw} raw)`;
    console.log(`CHECK-LAUNCH, STEP 7, chain ${chainId}, block ${block}${block === head.number ? " (head)" : ` (${head.number - block} blocks behind the head ${head.number})`}.`);
    for (const line of await migrationSummary({ client, chainId, block, migration: plan.migration })) console.log(line);
    console.log(`\nWHAT THE FEE MUST BE. Check the wallet against O3 yourself: this tool only compares it to the plan.`);
    console.log(`  1. The sale ${plan.saleTx} paid ${money(sale.proceeds)}.`);
    console.log(`  2. The plan's fee is ${feePercent(paid.feeBps)} (${paid.feeBps} bps): floor(proceeds * ${paid.feeBps} / 10000) = ${money(fee)}, rounded down, so the rounding stays with the dev buy.`);
    console.log(`  3. It goes to the plan's fee wallet ${paid.feeWallet}, as USDC.transfer, from the Safe ${plan.safe}, with no native value.`);
    if (stated.usdcLeft !== undefined) console.log(`STATED BY HAND: --ack-usdc-left ${stated.usdcLeft}: the Safe holds that beyond the sale. Be sure of it.`);
    console.log(`\n  to ${USDC}, value 0, operation 0\n  data ${expected}`);
    if (values["fee-expected"]) {
      if (values.json) writeFileSync(values.json, `${JSON.stringify({ to: USDC, value: "0", data: expected, operation: 0, nonce: safeNonce.toString() }, null, 2)}\n`);
      console.log(`\nNOT CHECKED YET. Each signer runs --step7 on the transaction that will really be signed.`);
      return 0;
    }
    const tx = parseSafeTxFile(readFileSync(values.step7!, "utf8"), { chainId, safe: plan.safe });
    checkFeeCall(tx, { usdc: USDC, feeWallet: paid.feeWallet, fee, safeNonce });
    const fork = await startFork(url, block, chainId);
    const forkUsdc = (who: Address) => fork.client.readContract({ address: USDC, abi: ERC20, functionName: "balanceOf", args: [who] });
    const walletBefore = await forkUsdc(paid.feeWallet);
    const execution = await execThroughSafe(fork.rpc, fork.client, plan.safe, tx);
    if (execution.receipt.status !== "success") throw new LaunchSimFailed("SIM_REVERTED", `the transfer reverted on the fork, in the Safe's real execTransaction (gas used ${execution.receipt.gasUsed}). Do not sign`);
    try {
      checkFeeTransfer({ hash: execution.receipt.transactionHash, status: execution.receipt.status, blockNumber: execution.receipt.blockNumber, transactionIndex: execution.receipt.transactionIndex, logs: logsOf(execution.receipt.logs) }, { safe: plan.safe, feeWallet: paid.feeWallet, usdc: USDC, fee, sale, readBlock: execution.receipt.blockNumber });
    } catch (error) {
      throw new LaunchSimFailed("SIM_FEE", `the launch check would refuse this transaction as the fee: ${(error as Error).message}`);
    }
    const safeAfter = await forkUsdc(plan.safe);
    if (before - safeAfter !== fee) throw new LaunchSimFailed("SIM_FEE", `the Safe lost ${before - safeAfter} raw USDC, and the fee is ${fee}`);
    // An owner that sends the transaction pays gas in USDC on Arc, so its balance can't be compared on the fork. The Transfer log above still names it.
    const walletNote = execution.from === paid.feeWallet ? "the fee wallet is the owner sending this on the fork, so its balance isn't compared" : `the fee wallet gained exactly the fee`;
    if (execution.from !== paid.feeWallet && (await forkUsdc(paid.feeWallet)) - walletBefore !== fee) throw new LaunchSimFailed("SIM_FEE", `the fee wallet gained ${(await forkUsdc(paid.feeWallet)) - walletBefore} raw USDC, and the fee is ${fee}`);
    const safeTxHash = await readSafeTxHash(client, plan.safe, tx, tx.nonce ?? safeNonce, block);
    console.log(`\nSIMULATED through the Safe's real execTransaction on a local fork at block ${block}, ${execution.signers.length} of its owners approving, gas ${execution.receipt.gasUsed}:`);
    console.log(`  ok one USDC Transfer left the Safe, to the plan's fee wallet, for exactly ${fee} raw, and the Safe logged ExecutionSuccess`);
    console.log(`  ok the Safe lost exactly the fee, and ${walletNote}`);
    console.log(`  ok the Safe ends with ${safeAfter} raw USDC: the sale less the fee${stated.usdcLeft === undefined ? "" : ", plus what was stated"}`);
    console.log(`\nSAFE TRANSACTION. Nothing has been sent. It has its own nonce and its own signatures, so sign it privately. Once it's executed, put its hash in the plan as feeTx.`);
    console.log(`  safeTxHash ${safeTxHash} at nonce ${tx.nonce ?? safeNonce}. Compare this with what your wallet shows before you sign.`);
    if (values.json) writeFileSync(values.json, `${JSON.stringify({ ok: true, step: 7, readAt: new Date().toISOString(), chainId, block: block.toString(), safe: plan.safe, feeBps: paid.feeBps.toString(), feeWallet: paid.feeWallet, proceeds: sale.proceeds.toString(), fee: fee.toString(), safeTxHash, nonce: (tx.nonce ?? safeNonce).toString(), statedByHand: { usdcLeft: leftText ?? null, saleBelowWithdrawn: ackSold?.toString() ?? null } }, null, 2)}\n`);
    console.log(`\nCHECK-LAUNCH STEP 7 OK.`);
    return 0;
  }

  // ---- step 8: from here the plan is the full one
  const full = plan as LaunchPlan;
  if (portalOf(full, migrationPortal) !== null) throw new LaunchRefused("NOT_PORTAL", portalOf(full, migrationPortal)!);
  // R9-14: a symbol holders could misread is refused before anything is signed, the approval included.
  const { oldSymbolStated } = checkLaunchSymbol(full.symbol, { ...(await readSymbolContext(client, oldToken, USDC, block)), name: full.name, ackOldSymbol: values["ack-old-symbol"] });
  if (oldSymbolStated) console.log(`STATED BY HAND: --ack-old-symbol. The owner's R9-05 fallback: the new token launches under the old token's own name ${JSON.stringify(full.name)} and symbol ${JSON.stringify(full.symbol)}, so holders see two tokens that read alike. Only LOOKS_LIKE_OLD was waived. An open question for M.`);
  if (values.approve !== undefined && ackSupply !== undefined) throw new Error("--ack-safe-supply-bps is about the launch, not the approval");
  if (values.approve !== undefined) return approveMode(client, full, { chainId, block, head, safeNonce, url, sourcePool, oldToken, quoteToken, withdrawn, deposited, ackSold, stated, leftText, saleText, file: values.approve, json: values.json, statedOut });

  const tx = withStatedGas(parseSafeTxFile(readFileSync(values.tx!, "utf8"), { chainId, safe: plan.safe }), values["safe-tx-gas"]);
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
  // HH1: a paid fee is read from step 7's receipt; a waived one means no USDC left the Safe since the sale.
  const feePaid = await readFeeSettled(client, plan, block, sale, statedOut);

  const curve = openingBuyCurve({ token, quote: USDC, priceUsd: priceUsed, decimals, seed, openingBuy: p.openingBuyQuote, buyTaxBps: p.buyTaxBps });
  const math = checkLaunchTerms(p, full, { safe: plan.safe, priceUsd: priceUsed, safeUsdc, allowance, seed, launchFee, termsHash, isQuoteSymbol, blockTimestamp: readBlock.timestamp, saleProceeds, curveTokensOut: curve.tokensOut, curveUnfilled: curve.unfilled }, stated);

  // ---- the exact transaction, from the Safe, at the read block
  const fork = await startFork(url, block, chainId);
  // R9-09: this signer's own measurement, with safeTxGas 0 as build-launch measured, on a snapshot that's undone.
  const measured = await measureThroughSafe(fork.rpc, fork.client, plan.safe, tx);
  if (measured.outcome !== "success") throw new LaunchSimFailed("SIM_REVERTED", `the launch reverted on the fork, in the Safe's real execTransaction (measured with safeTxGas 0, gas used ${measured.gasUsed}). Do not sign`);
  const gasProblem = safeTxGasProblem(tx.safeTxGas, measured.gasUsed);
  if (gasProblem) throw new LaunchRefused("SAFE_TX_GAS", `${gasProblem}. Rebuild it with build-launch`);
  const execution = await execThroughSafe(fork.rpc, fork.client, plan.safe, tx);
  const { receipt } = execution;
  const outcome = safeExecutionOutcome(receipt, plan.safe);
  if (outcome === "reverted") throw new LaunchSimFailed("SIM_REVERTED", `the launch reverted on the fork, in the Safe's real execTransaction with safeTxGas ${tx.safeTxGas} (gas used ${receipt.gasUsed}). Do not sign`);
  if (outcome === "failed-inside") throw new LaunchSimFailed("SIM_SAFE_FAILED", `the Safe logged ExecutionFailure with safeTxGas ${tx.safeTxGas}: the outer call succeeded, the launch inside it failed, and the nonce would be used. Do not sign`);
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
  checkLaunchSimulation({ launcher: evidence.launcher, creator: evidence.creator, recipient: evidence.openingBuy.recipient, tokensOut: evidence.openingBuy.tokensOut, usdcAfter, tokensHeld, bonded }, { safe: plan.safe, payoutWallet: full.payoutWallet, minTokensOut: p.minTokensOut, curveTokensOut: curve.tokensOut, dust: math.left });
  // What step 9 will hold this launch to, so that a pass here can't become a refusal there for good.
  if (stated.usdcVsSale === undefined) checkDevBuySpend(saleProceeds, evidence.spent, undefined, plan.feeBps);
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
  console.log(`  1. The Safe ${plan.safe} calls launch on the Portal ${portal}, with a CALL and no native value. Safe nonce ${tx.nonce ?? `${safeNonce} (the file names none: this is the Safe's current one)`}. No gas refund. safeTxGas ${tx.safeTxGas}${tx.form === "tx-builder" ? " (stated with --safe-tx-gas: set exactly this in the Safe app's advanced parameters)" : ""}.`);
  console.log(`  2. It creates a new token, ${JSON.stringify(p.name)}, symbol ${JSON.stringify(p.symbol)}, at ${simToken}. Quote: USDC ${USDC}.`);
  console.log(`  3. The whole buy goes in: ${usd(p.openingBuyQuote)} as the opening buy, ${usd(seed)} seed, ${usd(launchFee)} launch fee. That is ${usd(math.spent)} of the ${usd(safeUsdc)} the Safe holds, so ${usd(math.left)} is left.`);
  console.log(`     The sale paid ${usd(saleProceeds)}. ${plan.feeBps === 0n ? "The fee is waived, so all of it goes in" : `After the ${feePercent(plan.feeBps)} fee that's ${usd(math.saleAfterFee)}`}, and the launch spends ${math.saleDifference} raw from that, within $1 unless stated.`);
  console.log(plan.feeBps === 0n ? `     ${feeLine(plan)}: there was no step 7, and no USDC left the Safe from the sale's transaction to this block.` : `     ${feeLine(plan)}. It left the Safe in ${plan.feeTx}: exactly ${usd(feePaid)} to the plan's fee wallet. Check that wallet against O3 yourself.`);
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
  console.log(`     The Safe approved exactly the ${allowance} raw USDC the launch pulls (R9-10), and ${allowanceAfter} stays approved to the Portal afterwards.`);
  if (stated.usdcLeft !== undefined) console.log(`STATED BY HAND: --ack-usdc-left ${stated.usdcLeft}. Be sure of it.`);
  if (stated.usdcVsSale !== undefined) console.log(`STATED BY HAND: --ack-usdc-vs-sale=${stated.usdcVsSale}. Be sure of it. plan-step10 may need its own statement at step 9.`);
  if (ackSold !== undefined) console.log(`STATED BY HAND: --ack-sale-below-withdrawn ${ackSold}: that much of the withdrawn KAIRO wasn't sold. plan-step10 needs the same at step 9.`);
  if (ackSupply !== undefined) console.log(`STATED BY HAND: --ack-safe-supply-bps ${ackSupply}: the Safe holds that share of the supply. plan-step10 needs the same at step 9.`);
  const share = (g: bigint) => `${(Number((g * 10_000n) / ARC_TX_GAS_CAP) / 100).toFixed(2)}% of Arc's ${ARC_TX_GAS_CAP} cap`;
  console.log(`\nSIMULATED through the Safe's real execTransaction on a local fork at block ${block}, ${execution.signers.length} of its owners approving, gas ${receipt.gasUsed} (${share(receipt.gasUsed)}):`);
  console.log(`  ok measured with safeTxGas 0: ${measured.gasUsed} gas (${share(measured.gasUsed)}). safeTxGas ${tx.safeTxGas} is ${(Number((tx.safeTxGas * 1000n) / measured.gasUsed) / 1000).toFixed(3)}x that, at least 1.1x and within the cap with the Safe's own headroom`);
  console.log(`  ok launch succeeded with safeTxGas ${tx.safeTxGas}, the Safe logged ExecutionSuccess`);
  console.log(`  ok Launched.launcher == the Safe, the creator is ${evidence.creator}`);
  console.log(`  ok OpeningBuy recipient == the Safe, output ${evidence.openingBuy.tokensOut} >= minTokensOut ${p.minTokensOut}, and equal to the curve's math`);
  console.log(`  ok the Safe ends with ${usdcAfter} raw USDC, which is the dust stated: ${math.left}`);
  console.log(`  ok the bonded flag isn't latched`);
  console.log(`  ok the own-launch check passes on this transaction, as plan-step10 will read it at step 9${stated.usdcVsSale === undefined ? ", and the dev buy matches the sale" : ". The dev buy wasn't compared to the sale: that was stated by hand"}`);
  console.log(`\nSAFE TRANSACTION. Nothing has been sent. Re-run this at the block you sign.`);
  console.log(`  to ${tx.to}, value 0, operation 0, safeTxGas ${tx.safeTxGas}`);
  console.log(`  data ${tx.data}`);
  console.log(`  safeTxHash ${safeTxHash} at nonce ${tx.nonce ?? safeNonce}. Compare this with what your wallet shows before you sign.`);
  console.log(`  Once executed: an ExecutionFailure receipt means the launch failed inside and the nonce is used. Nothing launched, and these signatures are spent: re-run build-launch and everyone re-signs. A reverted receipt leaves the nonce unused, so the signed launch stays executable until its deadline ${p.deadline}.`);
  if (values.json) writeFileSync(values.json, `${JSON.stringify({ ok: true, readAt: new Date().toISOString(), chainId, block: block.toString(), safe: plan.safe, portal, migration: plan.migration, token: simToken, safeTxHash, nonce: (tx.nonce ?? safeNonce).toString(), safeTxGas: tx.safeTxGas.toString(), measuredGas: measured.gasUsed.toString(), gasUsed: receipt.gasUsed.toString(), openingBuyQuote: p.openingBuyQuote.toString(), spent: math.spent.toString(), minTokensOut: p.minTokensOut.toString(), curveTokensOut: curve.tokensOut.toString(), simulatedTokensOut: evidence.openingBuy.tokensOut.toString(), feeBps: plan.feeBps.toString(), feeWallet: plan.feeWallet, feeTx: plan.feeTx, fee: feePaid.toString(), statedByHand: { usdcLeft: leftText ?? null, usdcVsSale: saleText ?? null, saleBelowWithdrawn: ackSold?.toString() ?? null, safeSupplyBps: ackSupply?.toString() ?? null } }, null, 2)}\n`);
  console.log(`\nCHECK-LAUNCH OK.`);
  return 0;
}

/** The plan's Portal must be the pin and the migration's. decodeLaunchCall holds the launch's target to the same; the approval's spender too. */
function portalOf(plan: LaunchPlan, migrationPortal: Address): string | null {
  if (getAddress(plan.portal) !== ARC_PORTAL) return `the plan's Portal ${plan.portal} isn't Arc's Portal 9 ${ARC_PORTAL}`;
  if (getAddress(migrationPortal) !== ARC_PORTAL) return `the migration's Portal ${migrationPortal} isn't Arc's Portal 9 ${ARC_PORTAL}`;
  return null;
}

/** A transaction-builder export can't carry safeTxGas, so --safe-tx-gas states it; a flat file states its own. */
function withStatedGas(tx: SafeTx, stated: string | undefined): SafeTx {
  if (stated === undefined) return tx;
  if (tx.form === "flat" && tx.safeTxGas !== BigInt(stated)) throw new TxFileRefused("TX_FILE", `the file states safeTxGas ${tx.safeTxGas}, and --safe-tx-gas says ${stated}. A flat file carries its own: drop the flag`);
  return { ...tx, safeTxGas: BigInt(stated) };
}

/** R9-10: step 8's approval. USDC.approve(the Portal, exactly what the launch will spend), checked, simulated, and its safeTxHash printed. */
async function approveMode(client: PublicClient, plan: LaunchPlan, c: { chainId: number; block: bigint; head: { number: bigint }; safeNonce: bigint; url: string; sourcePool: Address; oldToken: Address; quoteToken: Address; withdrawn: bigint; deposited: bigint; ackSold?: bigint; stated: LaunchStated; leftText?: string; saleText?: string; file: string; json?: string; statedOut: StatedOut[] }): Promise<number> {
  const { block, safeNonce } = c;
  const sale = await readSale(client, plan, block, { sourcePool: c.sourcePool, oldToken: c.oldToken, quoteToken: c.quoteToken, withdrawn: c.withdrawn, deposited: c.deposited, ackSold: c.ackSold });
  await readFeeSettled(client, plan, block, sale, c.statedOut);
  const safeUsdc = await withRetry(() => client.readContract({ address: USDC, abi: ERC20, functionName: "balanceOf", args: [plan.safe], blockNumber: block }));
  const { spend, saleAfterFee, saleDifference } = approveSpend({ safeUsdc, usdcLeft: c.stated.usdcLeft, saleProceeds: sale.proceeds, usdcVsSale: c.stated.usdcVsSale, feeBps: plan.feeBps });
  const tx = parseSafeTxFile(readFileSync(c.file, "utf8"), { chainId: c.chainId, safe: plan.safe });
  checkApproveCall(tx, { usdc: USDC, portal: ARC_PORTAL, spend, safeNonce });
  const fork = await startFork(c.url, block, c.chainId);
  const before = await fork.client.readContract({ address: USDC, abi: ERC20, functionName: "balanceOf", args: [plan.safe] });
  const execution = await execThroughSafe(fork.rpc, fork.client, plan.safe, tx);
  if (safeExecutionOutcome(execution.receipt, plan.safe) !== "success") throw new LaunchSimFailed("SIM_REVERTED", `the approval didn't execute on the fork, in the Safe's real execTransaction (gas used ${execution.receipt.gasUsed}). Do not sign`);
  const [allowanceAfter, after] = await Promise.all([fork.client.readContract({ address: USDC, abi: ERC20, functionName: "allowance", args: [plan.safe, ARC_PORTAL] }), fork.client.readContract({ address: USDC, abi: ERC20, functionName: "balanceOf", args: [plan.safe] })]);
  if (allowanceAfter !== spend) throw new LaunchSimFailed("SIM_HOLDINGS", `after the approval the Portal may pull ${allowanceAfter} raw USDC from the Safe, and the launch spends ${spend}`);
  if (after !== before) throw new LaunchSimFailed("SIM_HOLDINGS", `the approval moved USDC: the Safe held ${before} and holds ${after}`);
  const safeTxHash = await readSafeTxHash(client, plan.safe, tx, tx.nonce ?? safeNonce, block);
  const usd = (raw: bigint) => `${formatUnits(raw, 6)} USDC (${raw} raw)`;
  console.log(`CHECK-LAUNCH, STEP 8 APPROVAL, chain ${c.chainId}, block ${block}${block === c.head.number ? " (head)" : ` (${c.head.number - block} blocks behind the head ${c.head.number})`}.`);
  for (const line of await migrationSummary({ client, chainId: c.chainId, block, migration: plan.migration })) console.log(line);
  console.log(`\nWHAT YOU ARE SIGNING. Its own Safe transaction, just before the launch, never batched with it.`);
  console.log(`  1. The Safe ${plan.safe} calls approve on USDC ${USDC}, with a CALL, no native value, safeTxGas 0 and no gas refund. Safe nonce ${tx.nonce ?? `${safeNonce} (the file names none: this is the Safe's current one)`}.`);
  console.log(`  2. The spender is the Portal ${ARC_PORTAL}, pinned, and the plan's and the migration's.`);
  console.log(`  3. The amount is exactly what the launch spends: the Safe's ${usd(safeUsdc)}${c.stated.usdcLeft === undefined ? "" : ` less the ${c.stated.usdcLeft} raw stated`} = ${usd(spend)}. The sale paid ${usd(sale.proceeds)}, ${plan.feeBps === 0n ? `all of it with the fee waived (no step 7, and no USDC left the Safe since the sale)` : `${usd(saleAfterFee)} after the ${feePercent(plan.feeBps)} fee (paid in ${plan.feeTx})`}, so the spend is ${saleDifference} raw from that.`);
  console.log(`     ${feeLine(plan)}`);
  console.log(`  4. check-launch --tx refuses the launch unless the allowance is exactly this (R9-10).`);
  if (c.stated.usdcLeft !== undefined) console.log(`STATED BY HAND: --ack-usdc-left ${c.stated.usdcLeft}. Be sure of it.`);
  if (c.stated.usdcVsSale !== undefined) console.log(`STATED BY HAND: --ack-usdc-vs-sale=${c.stated.usdcVsSale}. Be sure of it.`);
  console.log(`\nSIMULATED through the Safe's real execTransaction on a local fork at block ${block}, ${execution.signers.length} of its owners approving, gas ${execution.receipt.gasUsed}:`);
  console.log(`  ok the Safe logged ExecutionSuccess, the Portal may pull exactly ${spend} raw, and no USDC moved`);
  console.log(`\nSAFE TRANSACTION. Nothing has been sent.`);
  console.log(`  to ${tx.to}, value 0, operation 0, safeTxGas 0`);
  console.log(`  data ${tx.data}`);
  console.log(`  safeTxHash ${safeTxHash} at nonce ${tx.nonce ?? safeNonce}. Compare this with what your wallet shows before you sign.`);
  if (c.json) writeFileSync(c.json, `${JSON.stringify({ ok: true, step: "8-approve", readAt: new Date().toISOString(), chainId: c.chainId, block: block.toString(), safe: plan.safe, portal: ARC_PORTAL, spend: spend.toString(), safeTxHash, nonce: (tx.nonce ?? safeNonce).toString(), statedByHand: { usdcLeft: c.leftText ?? null, usdcVsSale: c.saleText ?? null, saleBelowWithdrawn: c.ackSold?.toString() ?? null } }, null, 2)}\n`);
  console.log(`\nCHECK-LAUNCH APPROVE OK.`);
  return 0;
}

main()
  .then(
    (code) => code,
    (error) => {
      if (error instanceof LaunchRefused || error instanceof ModulesRefused || error instanceof TxFileRefused || error instanceof PlanRefused || error instanceof FeeRefused) {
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
  .then(async (code) => {
    await stopFork();
    process.exit(code);
  });
